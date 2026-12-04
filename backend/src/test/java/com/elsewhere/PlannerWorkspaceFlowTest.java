package com.elsewhere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import static com.elsewhere.ApiTestRequests.post;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
        "spring.datasource.url=${TEST_DB_URL:jdbc:h2:mem:planner-workspace;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
        "spring.datasource.username=${TEST_DB_USERNAME:sa}", "spring.datasource.password=${TEST_DB_PASSWORD:}"
})
@AutoConfigureMockMvc
class PlannerWorkspaceFlowTest {
    private static final String PATH = "/api/assistant/planner-workspace";
    private static final String PROMPT = "Plan one day in Hangzhou";
    private static final AssistantTravelPlan PLAN = new AssistantTravelPlan("A day in Hangzhou", "Hangzhou, China",
            "Zhejiang", "Hangzhou", "杭州市", "A lakeside walk.", List.of("Walk along West Lake"), "Longjing tea.",
            List.of(new AssistantTravelPlan.Day("Lakeside", List.of(new AssistantTravelPlan.Stop(
                    "West Lake", "西湖风景名胜区", "09:00", "11:00", "Walk along the shore.")))));

    @Autowired MockMvc mvc;
    @Autowired AuthService auth;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean PlannerAssistant assistant;
    @MockitoBean AmapItinerary maps;
    private final List<Long> accounts = new java.util.ArrayList<>();

    @AfterEach
    void cleanUpAccounts() {
        for (long id : accounts) jdbc.update("DELETE FROM users WHERE id=?", id);
    }

    @Test
    void savesTheJobBeforeRespondingAndRestoresConversationPlanAndRoutesAfterCompletion() throws Exception {
        var modelStarted = new CountDownLatch(1);
        var finishModel = new CountDownLatch(1);
        var mapStarted = new CountDownLatch(1);
        var finishMap = new CountDownLatch(1);
        when(assistant.answer(isNull(), anyList())).thenAnswer(call -> {
            modelStarted.countDown();
            if (!finishModel.await(6, TimeUnit.SECONDS)) throw new IllegalStateException("Model test did not release");
            return new AssistantController.Reply("Your plan is ready.", PLAN);
        });
        var routes = new AmapItinerary.Result("ready", List.of(new AmapItinerary.Day(1,
                List.of(new AmapItinerary.Stop(1, "West Lake", "西湖", new AmapItinerary.Point(120.15, 30.25))), List.of())));
        when(maps.map(any())).thenAnswer(call -> {
            mapStarted.countDown();
            if (!finishMap.await(6, TimeUnit.SECONDS)) throw new IllegalStateException("Map test did not release");
            return routes;
        });
        Cookie traveler = account();
        Cookie other = account();
        UUID submission = UUID.randomUUID();
        try {
            mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
            submit(traveler, submission);
            assertThat(modelStarted.await(4, TimeUnit.SECONDS)).isTrue();
            mvc.perform(get(PATH).cookie(traveler)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.phase").value("CHAT")).andExpect(jsonPath("$.prompt").value(PROMPT));
            mvc.perform(get(PATH).cookie(other)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.phase").isEmpty()).andExpect(jsonPath("$.messages").isEmpty());
            submit(traveler, submission);
            finishModel.countDown();

            assertThat(mapStarted.await(5, TimeUnit.SECONDS)).isTrue();
            mvc.perform(get(PATH).cookie(traveler)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.phase").value("MAP")).andExpect(jsonPath("$.plan.title").value(PLAN.title()));
            finishMap.countDown();
            var completed = waitFor(traveler, state -> state.path("routes").isObject());
            assertThat(completed.path("phase").isNull()).isTrue();
            assertThat(completed.path("messages").get(0).path("content").asText()).isEqualTo(PROMPT);
            assertThat(completed.path("messages").get(1).path("content").asText()).isEqualTo("Your plan is ready.");
            assertThat(completed.path("routes").path("days").get(0).path("stops").get(0).path("position").path("lng").asDouble())
                    .isEqualTo(120.15);
            assertThat(load(traveler)).isEqualTo(completed);
            verify(assistant, times(1)).answer(isNull(), anyList());
            verify(maps, times(1)).map(AmapItineraryController.Request.fromPlan(PLAN));
            mvc.perform(post(PATH + "/new").cookie(traveler)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.plan").isEmpty()).andExpect(jsonPath("$.messages").isEmpty());
        } finally {
            finishModel.countDown();
            finishMap.countDown();
        }
    }

    @Test
    void showsProviderOutageAndKeepsThePreviousPlanAndPrompt() throws Exception {
        when(assistant.answer(isNull(), anyList())).thenReturn(new AssistantController.Reply("Your plan is ready.", PLAN));
        when(assistant.answer(eq(PLAN), anyList())).thenThrow(new AiServiceOffline());
        when(maps.map(any())).thenReturn(new AmapItinerary.Result("ready", List.of()));
        Cookie traveler = account();
        submit(traveler, UUID.randomUUID());
        waitFor(traveler, state -> state.path("routes").isObject());
        submit(traveler, UUID.randomUUID());
        var state = waitFor(traveler, value -> value.path("error").isTextual());
        assertThat(state.path("error").asText()).contains("GPU 实例未开机");
        assertThat(state.path("plan").path("title").asText()).isEqualTo(PLAN.title());
        assertThat(state.path("prompt").asText()).isEqualTo(PROMPT);
        assertThat(state.path("routes").path("status").asText()).isEqualTo("ready");
    }

    @Test
    void resumesAJobWithAnExpiredWorkerLease() throws Exception {
        when(assistant.answer(isNull(), anyList())).thenReturn(new AssistantController.Reply("Recovered the reply.", null));
        Cookie traveler = account();
        long user = auth.requireUser(traveler.getValue()).id();
        String content = json.writeValueAsString(Map.of("messages", List.of(), "plans", List.of(), "prompt", PROMPT,
                "requestId", UUID.randomUUID()));
        var expired = java.sql.Timestamp.from(java.time.Instant.now().minusSeconds(10));
        jdbc.update("""
                INSERT INTO planner_workspaces(user_id,content,phase,task_id,claim_token,claim_until,updated_at)
                VALUES (?,?,'CHAT',?,?,?,?)
                """, user, content, UUID.randomUUID().toString(), UUID.randomUUID().toString(), expired, expired);
        JsonNode state = waitFor(traveler, value -> value.path("messages").size() == 2);
        assertThat(state.path("messages").get(1).path("content").asText()).isEqualTo("Recovered the reply.");
        assertThat(state.path("phase").isNull()).isTrue();
    }

    private Cookie account() {
        var signed = auth.register("planner_" + UUID.randomUUID().toString().substring(0, 12), "Aa1!" + UUID.randomUUID(), null);
        accounts.add(signed.user().id());
        return new Cookie(AuthController.COOKIE, signed.token());
    }

    private void submit(Cookie cookie, UUID id) throws Exception {
        mvc.perform(post(PATH + "/messages").cookie(cookie).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("id", id, "content", PROMPT)))).andExpect(status().isAccepted());
    }

    private JsonNode load(Cookie cookie) throws Exception {
        return json.readTree(mvc.perform(get(PATH).cookie(cookie)).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
    }

    private JsonNode waitFor(Cookie cookie, Predicate<JsonNode> test) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(6).toNanos();
        JsonNode state;
        do {
            state = load(cookie);
            if (test.test(state)) return state;
            Thread.sleep(75);
        } while (System.nanoTime() < deadline);
        throw new AssertionError("Planner processing did not finish. Last state: " + state);
    }
}
