package com.elsewhere;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class DirectMessages {
    record Send(@NotNull UUID clientId, @NotBlank @Size(max = 4000) String text) {}
    record Message(String id, long senderId, long recipientId, String text, Instant sentAt) {}
    record Page(List<Message> messages, boolean hasMore) {}
    record Contact(long id, String name) {}
    record Committed(Message message) {}

    private static final int PAGE_SIZE = 50;
    private static final String SELECT = "SELECT seq,sender_id,recipient_id,body,sent_at FROM community_direct_messages";
    private static final RowMapper<Message> ROW = (r, n) -> new Message(r.getString("seq"), r.getLong("sender_id"),
            r.getLong("recipient_id"), r.getString("body"), r.getTimestamp("sent_at").toInstant());
    private final JdbcTemplate jdbc;
    private final ApplicationEventPublisher events;

    DirectMessages(JdbcTemplate jdbc, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.events = events;
    }

    void requirePeer(long owner, long peer) {
        if (owner == peer || jdbc.queryForList("""
                SELECT id FROM users u WHERE id=? AND NOT EXISTS
                    (SELECT 1 FROM community_editorial_author_accounts a WHERE a.user_id=u.id)
                """, Long.class, peer).isEmpty()) throw missing();
    }

    List<Contact> contacts(long owner) {
        return jdbc.query("""
                SELECT u.id,u.username FROM users u JOIN (
                  SELECT peer,MAX(seq) as latest FROM (
                    SELECT recipient_id AS peer,seq FROM community_direct_messages WHERE sender_id=?
                    UNION ALL
                    SELECT sender_id AS peer,seq FROM community_direct_messages WHERE recipient_id=?
                  ) edges GROUP BY peer
                ) threads ON threads.peer=u.id ORDER BY threads.latest DESC
                """, (r, n) -> new Contact(r.getLong(1), r.getString(2)), owner, owner);
    }

    Page history(long owner, long peer, Long after, Long before) {
        requirePeer(owner, peer);
        if ((after != null && before != null) || after != null && after < 0 || before != null && before < 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid message cursor.");
        }
        String thread = " WHERE ((sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?))";
        List<Message> rows;
        if (after != null) rows = jdbc.query(SELECT + thread + " AND seq>? ORDER BY seq LIMIT ?", ROW,
                owner, peer, peer, owner, after, PAGE_SIZE + 1);
        else if (before != null) rows = jdbc.query(SELECT + thread + " AND seq<? ORDER BY seq DESC LIMIT ?", ROW,
                owner, peer, peer, owner, before, PAGE_SIZE + 1);
        else rows = jdbc.query(SELECT + thread + " ORDER BY seq DESC LIMIT ?", ROW, owner, peer, peer, owner, PAGE_SIZE + 1);
        var page = rows.subList(0, Math.min(rows.size(), PAGE_SIZE));
        return new Page(after == null ? List.copyOf(page.reversed()) : List.copyOf(page), rows.size() > PAGE_SIZE);
    }

    @Transactional
    public Message send(long sender, long peer, Send input) {
        requirePeer(sender, peer);
        // Serialize sends for the pair so sequence order also reflects commit order during catch-up.
        jdbc.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE", Long.class, Math.min(sender, peer));
        String text = input.text().strip();
        boolean inserted = true;
        String key = input.clientId().toString();
        try {
            jdbc.update("INSERT INTO community_direct_messages(sender_id,recipient_id,client_id,body,sent_at) VALUES (?,?,?,?,?)",
                    sender, peer, key, text, Timestamp.from(Instant.now()));
        } catch (DuplicateKeyException ignored) {
            inserted = false;
        }
        var saved = jdbc.queryForObject(SELECT + " WHERE sender_id=? AND client_id=? FOR UPDATE", ROW, sender, key);
        if (saved.recipientId != peer || !saved.text.equals(text)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Message ID already belongs to another submission.");
        }
        if (inserted) events.publishEvent(new Committed(saved));
        return saved;
    }

    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "Community member not found.");
    }
}
