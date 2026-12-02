package com.elsewhere;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@DependsOnDatabaseInitialization
class PlannerWorkspace {
    enum Phase { CHAT, MAP }
    record Message(String role, String content, AssistantTravelPlan plan) {}
    record View(List<Message> messages, AssistantTravelPlan plan, boolean canUndo, AmapItinerary.Result routes,
                Phase phase, String prompt, String error, String routeError, long revision) {}

    private record Saved(List<Message> messages, List<AssistantTravelPlan> plans, AmapItinerary.Result routes,
                         String prompt, UUID requestId, String error, String routeError) {
        AssistantTravelPlan plan() { return plans.isEmpty() ? null : plans.getLast(); }
    }
    private record Workspace(Saved saved, Phase phase, long revision) {
        View view() {
            return new View(saved.messages, saved.plan(), saved.plans.size() > 1, saved.routes,
                    phase, saved.prompt, saved.error, saved.routeError, revision);
        }
    }
    private record Work(long owner, Saved saved, Phase phase, String taskId) {}
    private static final Saved EMPTY = new Saved(List.of(), List.of(), null, null, null, null, null);
    private static final int CONCURRENCY = 2;
    private final ExecutorService workers = Executors.newFixedThreadPool(CONCURRENCY);
    private final Semaphore slots = new Semaphore(CONCURRENCY);
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final PlannerAssistant assistant;
    private final AmapItinerary maps;

    PlannerWorkspace(JdbcTemplate jdbc, ObjectMapper json, PlannerAssistant assistant, AmapItinerary maps) {
        this.jdbc = jdbc;
        this.json = json;
        this.assistant = assistant;
        this.maps = maps;
    }

    View load(long owner) {
        return read(owner, false).view();
    }

    @Transactional
    public View submit(long owner, UUID requestId, String prompt) {
        var current = read(owner, true);
        var saved = current.saved;
        if (requestId.equals(saved.requestId)) return current.view();
        if (current.phase == Phase.CHAT) throw new ResponseStatusException(HttpStatus.CONFLICT, "The assistant is already working on this plan.");
        return save(owner, new Saved(saved.messages, saved.plans, saved.routes, prompt.strip(), requestId, null, saved.routeError), Phase.CHAT);
    }

    @Transactional
    public View undo(long owner) {
        var current = read(owner, true);
        var saved = current.saved;
        if (current.phase == Phase.CHAT || saved.plans.size() < 2) return current.view();
        var previous = saved.plans.subList(0, saved.plans.size() - 1);
        return save(owner, new Saved(saved.messages, previous, null, saved.prompt, saved.requestId, saved.error, null), Phase.MAP);
    }

    @Transactional
    public View reset(long owner) {
        read(owner, true);
        return save(owner, EMPTY, null);
    }

    @Transactional
    public View retryRoutes(long owner) {
        var current = read(owner, true);
        var saved = current.saved;
        if (current.phase != null || saved.plan() == null) return current.view();
        return save(owner, new Saved(saved.messages, saved.plans, saved.routes, saved.prompt, saved.requestId, saved.error, null), Phase.MAP);
    }

    private Workspace read(long owner, boolean lock) {
        if (lock) jdbc.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE", Long.class, owner);
        return jdbc.query("SELECT content,phase,updated_at FROM planner_workspaces WHERE user_id=?" + (lock ? " FOR UPDATE" : ""),
                (rows, index) -> new Workspace(decode(rows.getString("content")), phase(rows.getString("phase")),
                        rows.getTimestamp("updated_at").getTime()), owner)
                .stream().findFirst().orElse(new Workspace(EMPTY, null, 0));
    }

    private View save(long owner, Saved saved, Phase phase) {
        String content = encode(saved);
        String name = phase == null ? null : phase.name();
        String taskId = phase == null ? null : UUID.randomUUID().toString();
        Timestamp updated = new Timestamp(System.currentTimeMillis());
        jdbc.update("""
                INSERT INTO planner_workspaces(user_id,content,phase,task_id,updated_at) VALUES (?,?,?,?,?)
                ON DUPLICATE KEY UPDATE content=?,phase=?,task_id=?,claim_token=NULL,claim_until=NULL,updated_at=?
                """, owner, content, name, taskId, updated, content, name, taskId, updated);
        return new Workspace(saved, phase, updated.getTime()).view();
    }

    @Scheduled(fixedDelay = 500)
    void dispatch() {
        while (slots.tryAcquire()) {
            boolean handedOff = false;
            try {
                var work = jdbc.query("""
                        SELECT user_id,content,phase,task_id FROM planner_workspaces
                        WHERE phase IS NOT NULL AND (claim_until IS NULL OR claim_until<=?)
                        ORDER BY updated_at,user_id LIMIT 1
                        """, (rows, index) -> new Work(rows.getLong("user_id"), decode(rows.getString("content")),
                        phase(rows.getString("phase")), rows.getString("task_id")), now()).stream().findFirst().orElse(null);
                if (work == null) return;
                String claim = UUID.randomUUID().toString();
                // Both providers have request budgets below this lease.
                if (jdbc.update("""
                        UPDATE planner_workspaces SET claim_token=?,claim_until=? WHERE user_id=? AND task_id=?
                        AND (claim_until IS NULL OR claim_until<=?)
                        """, claim, Timestamp.from(Instant.now().plusSeconds(120)), work.owner, work.taskId, now()) == 0) return;
                workers.execute(() -> {
                    try { run(work, claim); }
                    finally { slots.release(); }
                });
                handedOff = true;
            } finally {
                if (!handedOff) slots.release();
            }
        }
    }

    private void run(Work work, String claim) {
        var saved = work.saved;
        Saved result;
        Phase next = null;
        try {
            if (work.phase == Phase.CHAT) {
                result = answer(saved);
                if (result.plan() != null && result.routes == null && result.routeError == null) next = Phase.MAP;
            } else {
                var routes = maps.map(AmapItineraryController.Request.fromPlan(saved.plan()));
                result = new Saved(saved.messages, saved.plans, routes, saved.prompt, saved.requestId, saved.error, null);
            }
        } catch (RuntimeException failure) {
            if (Thread.currentThread().isInterrupted()) {
                release(work, claim);
                return;
            }
            if (work.phase == Phase.CHAT) {
                var reason = failure instanceof ResponseStatusException response ? response.getReason() : null;
                result = new Saved(saved.messages, saved.plans, saved.routes, saved.prompt, saved.requestId,
                        reason != null ? reason : "The assistant could not finish. Try again.", saved.routeError);
                if (saved.plan() != null && saved.routes == null && saved.routeError == null) next = Phase.MAP;
            } else {
                result = new Saved(saved.messages, saved.plans, saved.routes, saved.prompt, saved.requestId, saved.error,
                        "Could not load routes. Try again.");
            }
        }
        jdbc.update("""
                UPDATE planner_workspaces SET content=?,phase=?,task_id=?,claim_token=NULL,claim_until=NULL,updated_at=?
                WHERE user_id=? AND task_id=? AND claim_token=?
                """, encode(result), next == null ? null : next.name(), next == null ? null : UUID.randomUUID().toString(),
                now(), work.owner, work.taskId, claim);
    }

    private void release(Work work, String claim) {
        Thread.interrupted();
        try {
            jdbc.update("UPDATE planner_workspaces SET claim_token=NULL, claim_until=NULL WHERE user_id=? AND task_id=? AND claim_token=?",
                    work.owner, work.taskId, claim);
        } finally {
            Thread.currentThread().interrupt();
        }
    }

    private Saved answer(Saved saved) {
        var history = new ArrayList<AssistantController.Message>();
        for (int index = Math.max(0, saved.messages.size() - 6); index < saved.messages.size(); index++) {
            var message = saved.messages.get(index);
            history.add(new AssistantController.Message(message.role, message.content));
        }
        history.add(new AssistantController.Message("user", saved.prompt));
        var reply = assistant.answer(saved.plan(), history);
        var messages = new ArrayList<>(saved.messages);
        messages.add(new Message("user", saved.prompt, null));
        messages.add(new Message("assistant", reply.answer(), reply.plan()));
        var plans = new ArrayList<>(saved.plans);
        if (reply.plan() != null) plans.add(reply.plan());
        return new Saved(messages, plans, reply.plan() == null ? saved.routes : null, null, saved.requestId, null,
                reply.plan() == null ? saved.routeError : null);
    }

    private String encode(Saved value) {
        try { return json.writeValueAsString(value); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Could not save the planner workspace", ex); }
    }

    private Saved decode(String value) {
        try { return json.readValue(value, Saved.class); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Could not read the planner workspace", ex); }
    }

    private static Phase phase(String value) { return value == null ? null : Phase.valueOf(value); }
    private static Timestamp now() { return Timestamp.from(Instant.now()); }

    @PreDestroy
    void stop() { workers.shutdownNow(); }
}
