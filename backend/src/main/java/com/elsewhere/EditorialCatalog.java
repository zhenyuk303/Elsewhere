package com.elsewhere;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@DependsOnDatabaseInitialization
class EditorialCatalog {
    private record Seed(String id, String title, String body, String city, String province, String author, String wiki) {}
    private record SeedPhoto(String file, String alt) {}
    private record Author(String id, String name) {}
    private record Account(long id, String key, String authorId) {}
    record Entry(String id, String title, String body, String city, String province, String author, String wiki,
                 List<TravelCommunity.Photo> photos) {}

    private static final TypeReference<List<TravelCommunity.Photo>> PHOTO_LIST = new TypeReference<>() {};
    private static final String SELECT = """
            SELECT p.*, a.name, a.avatar, account.user_id, (u.username_key NOT LIKE 'editorial:%') AS account_enabled,
                (SELECT COUNT(*) FROM community_editorial_likes l WHERE l.post_id=p.id) AS likes,
                EXISTS(SELECT 1 FROM community_editorial_likes l WHERE l.post_id=p.id AND l.user_id=?) AS liked
            FROM community_editorial_posts p JOIN community_editorial_authors a ON p.author_id=a.id
            JOIN community_editorial_author_accounts account ON account.author_id=a.id
            JOIN users u ON u.id=account.user_id
            """;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final AuthService auth;

    EditorialCatalog(JdbcTemplate jdbc, ObjectMapper json, TransactionTemplate transaction, AuthService auth) throws IOException {
        this.jdbc = jdbc;
        this.json = json;
        this.auth = auth;
        var batches = new ArrayList<List<Seed>>();
        for (String region : List.of("north-east", "world", "south-west", "south-east"))
            batches.add(readSeed("editorial-" + region, new TypeReference<>() {}));
        var ordered = new ArrayList<Seed>();
        int largestBatch = batches.stream().mapToInt(List::size).max().orElse(0);
        for (int index = 0; index < largestBatch; index++) {
            for (var batch : batches) if (index < batch.size()) ordered.add(batch.get(index));
        }
        Map<String, List<SeedPhoto>> photos = readSeed("editorial-photos", new TypeReference<>() {});
        Map<String, String> avatars = readSeed("community-avatars", new TypeReference<>() {});
        transaction.executeWithoutResult(status -> {
            seed(ordered, photos, avatars);
            linkAuthorAccounts(auth);
        });
    }

    private <T> T readSeed(String name, TypeReference<T> type) throws IOException {
        try (var resource = new ClassPathResource("community/" + name + ".json").getInputStream()) {
            return json.readerFor(type).without(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).readValue(resource);
        }
    }

    private void seed(List<Seed> ordered, Map<String, List<SeedPhoto>> manifest, Map<String, String> avatars) {
        var posts = new HashSet<>(jdbc.queryForList("SELECT id FROM community_editorial_posts", String.class));
        var authors = new HashSet<>(jdbc.queryForList("SELECT id FROM community_editorial_authors", String.class));
        for (int index = 0; index < ordered.size(); index++) {
            var row = ordered.get(index);
            if (posts.contains(row.id)) continue;
            String author = "sample:" + CommunitySearchTerms.normalize(row.author.strip());
            if (authors.add(author)) {
                String file = avatars.get(author);
                insertMissing("INSERT INTO community_editorial_authors(id,name,avatar) VALUES (?,?,?)",
                        author, row.author, file == null ? null : "/images/avatars/" + file);
            }
            var photos = manifest.getOrDefault(row.id, List.of()).stream()
                    .map(photo -> new TravelCommunity.Photo("/images/community/" + photo.file, photo.alt)).toList();
            String search = CommunitySearchTerms.normalize(String.join(" ", row.title, row.body, row.city, row.province, row.wiki, row.author));
            insertMissing("""
                    INSERT INTO community_editorial_posts(id,author_id,feed_order,title,body,city,province,subject,photos,search_text)
                    VALUES (?,?,?,?,?,?,?,?,?,?)
                    """, row.id, author, index + 1, row.title, row.body, row.city, row.province, row.wiki, encode(photos), search);
        }
    }

    private void insertMissing(String sql, Object... args) {
        try { jdbc.update(sql, args); }
        catch (DuplicateKeyException ignored) { /* Another application instance seeded the same ID. */ }
    }

    private void linkAuthorAccounts(AuthService auth) {
        var authors = jdbc.query("""
                SELECT a.id,a.name FROM community_editorial_authors a
                WHERE NOT EXISTS (SELECT 1 FROM community_editorial_author_accounts account WHERE account.author_id=a.id)
                ORDER BY a.id FOR UPDATE
                """, (rs, index) -> new Author(rs.getString(1), rs.getString(2)));
        for (var author : authors) {
            if (!jdbc.queryForList("""
                    SELECT user_id FROM community_editorial_author_accounts WHERE author_id=? FOR UPDATE
                    """, Long.class, author.id()).isEmpty()) continue;
            long user = auth.createEditorialUser(author.id(), author.name());
            jdbc.update("INSERT INTO community_editorial_author_accounts(author_id,user_id) VALUES (?,?)", author.id(), user);
        }
    }

    @Transactional
    int provisionDesktopAccounts(String password, boolean resetExistingPasswords) throws IOException {
        Map<String, String> names = readSeed("editorial-usernames", new TypeReference<>() {});
        var accounts = jdbc.query("""
                SELECT u.id,u.username_key,a.author_id FROM users u
                LEFT JOIN community_editorial_author_accounts a ON a.user_id=u.id ORDER BY u.id FOR UPDATE
                """, (row, index) -> new Account(row.getLong(1), row.getString(2), row.getString(3)));
        var claimed = new HashSet<>(accounts.stream().map(Account::key).toList());
        var placeholders = accounts.stream().filter(account -> account.key.startsWith("editorial:")).toList();
        for (var account : placeholders) {
            String name = names.get(account.authorId);
            if (name == null || !name.matches(AuthService.USERNAME_PATTERN) || !claimed.add(name)) {
                throw new IllegalStateException("Missing or conflicting username for editorial author " + account.authorId);
            }
        }
        for (var account : accounts) {
            boolean promote = account.key.startsWith("editorial:");
            if (!promote && !resetExistingPasswords) continue;
            String hash = auth.hashNewPassword(password);
            if (promote) {
                String name = names.get(account.authorId);
                jdbc.update("UPDATE users SET username=?,username_key=?,password_hash=? WHERE id=?", name, name, hash, account.id);
            } else {
                jdbc.update("UPDATE users SET password_hash=? WHERE id=?", hash, account.id);
            }
            jdbc.update("DELETE FROM auth_sessions WHERE user_id=?", account.id);
        }
        return placeholders.size();
    }

    List<Entry> entries() {
        return jdbc.query("""
                SELECT p.id,p.title,p.body,p.city,p.province,a.name,p.subject,p.photos
                FROM community_editorial_posts p JOIN community_editorial_authors a ON a.id=p.author_id
                ORDER BY p.feed_order,p.id
                """, (rs, index) -> new Entry(rs.getString("id"), rs.getString("title"), rs.getString("body"),
                rs.getString("city"), rs.getString("province"), rs.getString("name"), rs.getString("subject"),
                photos(rs.getString("photos"))));
    }

    List<TravelCommunity.Post> feed(long viewer, String section, String query, String cursor, int limit) {
        var sql = new StringBuilder(SELECT).append(" WHERE 1=1");
        var args = new ArrayList<Object>();
        args.add(viewer);
        if (section.equals("likes")) {
            sql.append(" AND EXISTS(SELECT 1 FROM community_editorial_likes l WHERE l.post_id=p.id AND l.user_id=?)");
            args.add(viewer);
        }
        if (cursor != null) {
            int order = jdbc.query("SELECT feed_order FROM community_editorial_posts WHERE id=?", (rs, row) -> rs.getInt(1), cursor)
                    .stream().findFirst().orElseThrow(TravelCommunity::missing);
            sql.append(" AND (p.feed_order>? OR (p.feed_order=? AND p.id>?))");
            args.add(order);
            args.add(order);
            args.add(cursor);
        }
        if (!query.isBlank()) {
            for (String term : CommunitySearchTerms.normalize(query).strip().split("\\s+")) {
                sql.append(" AND p.search_text LIKE ? ESCAPE '!'");
                args.add(TravelCommunity.searchPattern(term));
            }
        }
        sql.append(" ORDER BY p.feed_order,p.id LIMIT ?");
        args.add(limit);
        return jdbc.query(sql.toString(), postMapper, args.toArray());
    }

    TravelCommunity.Post post(long viewer, String id) {
        return jdbc.query(SELECT + " WHERE p.id=?", postMapper, viewer, id)
                .stream().findFirst().orElseThrow(TravelCommunity::missing);
    }

    List<TravelCommunity.Post> authorPosts(long viewer, String id) {
        return jdbc.query(SELECT + " WHERE p.author_id=? ORDER BY p.feed_order,p.id", postMapper, viewer, id);
    }

    boolean hasPost(String id) {
        return !jdbc.queryForList("SELECT id FROM community_editorial_posts WHERE id=?", String.class, id).isEmpty();
    }

    private final RowMapper<TravelCommunity.Post> postMapper = (row, index) -> {
        var content = new TravelCommunity.Content(row.getString("title"), row.getString("body"), row.getString("city"),
                row.getString("province"), photos(row.getString("photos")), null);
        return new TravelCommunity.Post(row.getString("id"), row.getLong("user_id"), row.getString("name"), null, row.getInt("likes"),
                row.getBoolean("liked"), content,
                new TravelCommunity.Editorial(row.getString("subject"), row.getString("avatar"),
                        row.getString("author_id"), row.getBoolean("account_enabled")));
    };

    private String encode(List<TravelCommunity.Photo> photos) {
        try { return json.writeValueAsString(photos); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Could not encode editorial images", ex); }
    }

    private List<TravelCommunity.Photo> photos(String value) {
        try { return json.readValue(value, PHOTO_LIST); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Could not read editorial images", ex); }
    }
}
