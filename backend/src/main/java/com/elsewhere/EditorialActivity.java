package com.elsewhere;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class EditorialActivity {
    record LegacyComment(@NotNull UUID id, @NotBlank @Size(max = 36) String postId,
                         @NotBlank @Size(max = 2000) String body, @NotNull Instant createdAt) {}
    record LegacyMessage(@NotBlank @Size(max = 160) String contactId,
                         @NotNull @Pattern(regexp = "[a-fA-F0-9-]{1,36}") String id,
                         @NotBlank @Size(max = 4000) String text, @NotNull Long sentAt) {}
    record Legacy(long ownerId, @NotNull @Size(max = 200) List<@NotBlank @Size(max = 36) String> likedIds,
                  @NotNull @Size(max = 200) List<@NotBlank @Size(max = 160) String> followedIds,
                  @NotNull @Size(max = 100) List<@NotNull @Valid LegacyComment> comments,
                  @NotNull @Size(max = 100) List<@NotNull @Valid LegacyMessage> messages) {}
    record MessageWrite(@NotNull UUID id, @NotBlank @Size(max = 4000) String text) {}
    record Message(String id, String text, long sentAt) {}

    private final JdbcTemplate jdbc;
    private final EditorialCatalog catalog;

    EditorialActivity(JdbcTemplate jdbc, EditorialCatalog catalog) {
        this.jdbc = jdbc;
        this.catalog = catalog;
    }

    void like(long viewer, String id, boolean liked) {
        if (!catalog.hasPost(id)) throw TravelCommunity.missing();
        if (liked) insert("INSERT INTO community_editorial_likes(user_id,post_id) VALUES (?,?)", viewer, id);
        else jdbc.update("DELETE FROM community_editorial_likes WHERE user_id=? AND post_id=?", viewer, id);
    }

    List<TravelCommunity.Comment> comments(long viewer, String postId, int limit, String after) {
        if (!catalog.hasPost(postId)) throw TravelCommunity.missing();
        long cursor = after == null ? 0 : jdbc.query("""
                SELECT seq FROM community_editorial_comments WHERE id=? AND post_id=? AND (private_legacy=FALSE OR user_id=?)
                """, (rs, index) -> rs.getLong(1), after, postId, viewer).stream().findFirst().orElseThrow(TravelCommunity::missing);
        return jdbc.query("""
                SELECT c.id,c.user_id,u.username,c.body,c.created_at,c.private_legacy
                FROM community_editorial_comments c JOIN users u ON u.id=c.user_id
                WHERE c.post_id=? AND c.seq>? AND (c.private_legacy=FALSE OR c.user_id=?) ORDER BY c.seq LIMIT ?
                """, (rs, index) -> new TravelCommunity.Comment(rs.getString(1), rs.getLong(2), rs.getString(3),
                rs.getString(4), rs.getTimestamp(5).toInstant(), null, rs.getBoolean(6)), postId, cursor, viewer, limit);
    }

    TravelCommunity.Comment comment(AuthService.User user, String id, TravelCommunity.CommentWrite write) {
        if (!catalog.hasPost(id)) throw TravelCommunity.missing();
        if (write.replyTo() != null) throw TravelCommunity.invalid("Editorial posts have no member author to reply");
        String commentId = write.id().toString();
        boolean inserted = insert("""
                INSERT INTO community_editorial_comments(id,post_id,user_id,body,created_at) VALUES (?,?,?,?,?)
                """, commentId, id, user.id(), write.body().strip(), Timestamp.from(Instant.now()));
        return jdbc.query("""
                SELECT body,created_at FROM community_editorial_comments
                WHERE id=? AND post_id=? AND user_id=? AND private_legacy=FALSE FOR UPDATE
                """, (rs, index) -> new TravelCommunity.Comment(commentId, user.id(), user.username(), rs.getString(1),
                rs.getTimestamp(2).toInstant(), null), commentId, id, user.id())
                .stream().findFirst().orElseThrow(() -> inserted
                        ? new IllegalStateException("Saved editorial comment was not returned")
                        : TravelCommunity.conflict("Comment ID is in use"));
    }

    List<TravelCommunity.Contact> following(long owner) {
        return jdbc.query("""
                SELECT a.id,a.name,a.avatar FROM community_editorial_follows f
                JOIN community_editorial_authors a ON a.id=f.author_id WHERE f.user_id=? ORDER BY a.id
                """, (rs, index) -> {
            String name = rs.getString(2);
            String initials = name.substring(0, name.offsetByCodePoints(0, 1)).toUpperCase(Locale.ROOT);
            return new TravelCommunity.Contact(rs.getString(1), name, initials, rs.getString(3));
        }, owner);
    }

    void follow(long owner, String id, boolean following) {
        if (!hasAuthor(id)) throw TravelCommunity.missing();
        if (following) insert("INSERT INTO community_editorial_follows(user_id,author_id) VALUES (?,?)", owner, id);
        else jdbc.update("DELETE FROM community_editorial_follows WHERE user_id=? AND author_id=?", owner, id);
    }

    Map<String, List<Message>> messages(long owner) {
        return jdbc.query("""
                SELECT author_id,id,body,sent_at FROM community_editorial_messages WHERE user_id=? ORDER BY sent_at,id
                """, rows -> {
            Map<String, List<Message>> threads = new LinkedHashMap<>();
            while (rows.next()) {
                threads.computeIfAbsent(rows.getString(1), ignored -> new ArrayList<>()).add(
                        new Message(rows.getString(2), rows.getString(3), rows.getTimestamp(4).getTime()));
            }
            return threads;
        }, owner);
    }

    @Transactional
    public Message saveMessage(long owner, String contact, MessageWrite write) {
        if (jdbc.queryForList("SELECT author_id FROM community_editorial_follows WHERE user_id=? AND author_id=?",
                String.class, owner, contact).isEmpty()) throw TravelCommunity.missing();
        String id = write.id().toString();
        saveMessage(owner, contact, id, write.text().strip(), Instant.now().toEpochMilli());
        return jdbc.query("""
                SELECT body,sent_at FROM community_editorial_messages WHERE user_id=? AND author_id=? AND id=? FOR UPDATE
                """, (rs, index) -> new Message(id, rs.getString(1), rs.getTimestamp(2).getTime()), owner, contact, id).getFirst();
    }

    @Transactional
    public void importBrowser(long owner, Legacy data) {
        if (data.ownerId() != owner) throw TravelCommunity.invalid("Browser activity belongs to another account");
        for (String id : data.likedIds()) if (catalog.hasPost(id)) like(owner, id, true);
        for (String id : data.followedIds()) if (hasAuthor(id)) follow(owner, id, true);
        for (LegacyComment comment : data.comments()) {
            if (!catalog.hasPost(comment.postId())) continue;
            Instant timestamp = comment.createdAt();
            Instant now = Instant.now();
            if (timestamp.isAfter(now)) timestamp = now;
            if (timestamp.isBefore(Instant.ofEpochSecond(1))) timestamp = Instant.ofEpochSecond(1);
            insert("""
                    INSERT INTO community_editorial_comments(id,post_id,user_id,body,created_at,private_legacy)
                    VALUES (?,?,?,?,?,TRUE)
                    """, comment.id().toString(), comment.postId(), owner, comment.body().strip(),
                    Timestamp.from(timestamp));
        }
        for (LegacyMessage message : data.messages()) {
            if (hasAuthor(message.contactId())) saveMessage(owner, message.contactId(), message.id(), message.text(), message.sentAt());
        }
    }

    private boolean hasAuthor(String id) {
        return !jdbc.queryForList("SELECT id FROM community_editorial_authors WHERE id=?", String.class, id).isEmpty();
    }

    private void saveMessage(long owner, String contact, String id, String body, long sentAt) {
        insert("INSERT INTO community_editorial_messages(user_id,author_id,id,body,sent_at) VALUES (?,?,?,?,?)",
                owner, contact, id, body, Timestamp.from(legacyTime(sentAt)));
    }

    private static Instant legacyTime(long millis) {
        return Instant.ofEpochMilli(Math.max(1000, Math.min(millis, System.currentTimeMillis())));
    }

    private boolean insert(String sql, Object... args) {
        try { return jdbc.update(sql, args) > 0; }
        catch (DuplicateKeyException ignored) { return false; }
    }
}
