package com.elsewhere;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.sql.Timestamp;
import java.text.Normalizer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.stream.Stream;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class TravelCommunity {
    public record Photo(@NotBlank @Size(max = 512) String src, @NotNull @Size(max = 120) String alt) {}
    public record Source(@NotBlank @Pattern(regexp = "guide|footprint") String kind, @NotBlank @Size(max = 128) String id) {}
    public record Write(@NotNull @Size(max = 120) String title, @NotNull @Size(max = 12000) String body,
                        @NotNull @Size(max = 120) String city, @NotNull @Size(max = 80) String province,
                        @NotNull @Size(max = 9) List<@NotNull @Valid Photo> photos, @Valid Source attachment) {}
    public record Attachment(String id, String kind, String title, String body, String city, String province,
                             List<Photo> photos, List<TravelGuides.Day> itinerary, String itinerarySource) {}
    public record Content(String title, String body, String city, String province, List<Photo> photos, Attachment attachment) {}
    public record Draft(String id, Instant updatedAt, @JsonUnwrapped Content content) {}
    public record Post(String id, long ownerId, String author, Instant publishedAt, int likeCount, boolean liked,
                       @JsonUnwrapped Content content) {}
    public record Feed(List<Post> posts, String nextCursor) {}
    public record CommentWrite(@NotNull UUID id, @NotBlank @Size(max = 2000) String body, UUID replyTo) {}
    public record Comment(String id, long ownerId, String author, String body, Instant createdAt, String replyTo) {}
    public record Contact(String id, String name, String initials) {}
    private record Stored(String id, long owner, Content content, Timestamp published, long sequence) {}

    private static final String SELECT_POST = """
            SELECT p.id,p.user_id,p.content,p.published_at,u.username,
              (SELECT COUNT(*) FROM community_likes l WHERE l.post_id=p.id) AS likes,
              EXISTS(SELECT 1 FROM community_likes l WHERE l.post_id=p.id AND l.user_id=?) AS liked
            FROM community_posts p JOIN users u ON u.id=p.user_id
            """;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final TravelGuides guides;
    private final FootprintService footprints;
    private final TravelMedia media;

    TravelCommunity(JdbcTemplate jdbc, ObjectMapper json, TravelGuides guides, FootprintService footprints, TravelMedia media) {
        this.jdbc = jdbc;
        this.json = json;
        this.guides = guides;
        this.footprints = footprints;
        this.media = media;
    }

    Feed feed(long viewer, String section, String query, String cursor, int limit) {
        if (query.length() > 160 || limit < 1 || limit > 50) throw invalid("Invalid feed filters");
        var sql = new StringBuilder(SELECT_POST).append(" WHERE p.published_at IS NOT NULL");
        var params = new ArrayList<Object>();
        params.add(viewer);
        switch (section) {
            case "feed" -> {}
            case "mine" -> { sql.append(" AND p.user_id=?"); params.add(viewer); }
            case "likes" -> {
                sql.append(" AND EXISTS(SELECT 1 FROM community_likes l WHERE l.post_id=p.id AND l.user_id=?)");
                params.add(viewer);
            }
            default -> throw invalid("Invalid feed section");
        }
        if (!query.isBlank()) {
            for (String word : normalize(query).strip().split("\\s+")) {
                sql.append(" AND (p.search_text LIKE ? ESCAPE '!' OR LOWER(u.username) LIKE ? ESCAPE '!')");
                String pattern = "%" + word.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
                params.add(pattern);
                params.add(pattern);
            }
        }
        if (cursor != null) {
            Stored after = requirePublished(cursor);
            sql.append(" AND (p.published_at<? OR (p.published_at=? AND p.seq<?))");
            params.add(after.published);
            params.add(after.published);
            params.add(after.sequence);
        }
        sql.append(" ORDER BY p.published_at DESC,p.seq DESC LIMIT ?");
        params.add(limit + 1);
        List<Post> result = jdbc.query(sql.toString(), (rs, row) -> {
            String id = rs.getString("id");
            return new Post(id, rs.getLong("user_id"), rs.getString("username"), rs.getTimestamp("published_at").toInstant(),
                    rs.getInt("likes"), rs.getBoolean("liked"), publicContent(id, decode(rs.getString("content"))));
        }, params.toArray());
        return result.size() > limit ? new Feed(result.subList(0, limit), result.get(limit - 1).id) : new Feed(result, null);
    }

    List<Draft> drafts(long owner) {
        return jdbc.query("SELECT id,content,updated_at FROM community_posts WHERE user_id=? AND published_at IS NULL ORDER BY updated_at DESC",
                (rs, row) -> new Draft(rs.getString("id"), rs.getTimestamp("updated_at").toInstant(), decode(rs.getString("content"))), owner);
    }

    @Transactional
    public Draft saveDraft(long owner, String id, Write write) {
        lockAccount(owner);
        Stored stored = find(id);
        if (stored != null && stored.owner != owner) throw missing();
        if (stored != null && stored.published != null) throw conflict("The post has already been published");
        Content content = content(owner, write, false);
        Timestamp now = Timestamp.from(Instant.now());
        if (stored == null) insert(id, owner, content, now, null);
        else jdbc.update("UPDATE community_posts SET content=?,updated_at=? WHERE id=?", encode(content), now, id);
        return new Draft(id, now.toInstant(), content);
    }

    @Transactional
    public Post publish(AuthService.User user, String id, Write write) {
        long owner = user.id();
        lockAccount(owner);
        Stored stored = find(id);
        if (stored != null && stored.owner != owner) throw missing();
        if (stored != null && stored.published != null) return post(owner, id);
        Content content = content(owner, write, true);
        Timestamp now = Timestamp.from(Instant.now());
        if (stored == null) insert(id, owner, content, now, now);
        else jdbc.update("UPDATE community_posts SET content=?,search_text=?,updated_at=?,published_at=? WHERE id=?",
                encode(content), searchText(content), now, now, id);
        return new Post(id, owner, user.username(), now.toInstant(), 0, false, publicContent(id, content));
    }

    Post post(long viewer, String id) {
        return jdbc.query(SELECT_POST + " WHERE p.id=? AND p.published_at IS NOT NULL", (rs, row) ->
                new Post(id, rs.getLong("user_id"), rs.getString("username"), rs.getTimestamp("published_at").toInstant(),
                        rs.getInt("likes"), rs.getBoolean("liked"), publicContent(id, decode(rs.getString("content")))), viewer, id)
                .stream().findFirst().orElseThrow(TravelCommunity::missing);
    }

    FootprintService.BinaryImage image(String postId, String imageId) {
        Stored post = requirePublished(postId);
        if (imagePaths(post.content).map(TravelMedia::idFromPath).noneMatch(imageId::equals)) throw missing();
        return media.get(post.owner, imageId);
    }

    List<Comment> comments(String postId, int limit, String after) {
        requirePublished(postId);
        if (limit < 1 || limit > 100) throw invalid("Invalid comment page size");
        long cursor = 0;
        if (after != null) cursor = jdbc.query("SELECT seq FROM community_comments WHERE id=? AND post_id=?",
                (rs, row) -> rs.getLong(1), after, postId).stream().findFirst().orElseThrow(TravelCommunity::missing);
        return jdbc.query("""
                SELECT c.id,c.user_id,u.username,c.body,c.created_at,c.reply_to
                FROM community_comments c JOIN users u ON u.id=c.user_id
                WHERE c.post_id=? AND c.seq>? ORDER BY c.seq LIMIT ?
                """, (rs, row) -> new Comment(rs.getString(1), rs.getLong(2), rs.getString(3), rs.getString(4),
                rs.getTimestamp(5).toInstant(), rs.getString(6)), postId, cursor, limit);
    }

    @Transactional
    public Comment comment(AuthService.User user, String postId, CommentWrite write) {
        Stored post = requirePublished(postId);
        String replyTo = write.replyTo == null ? null : write.replyTo.toString();
        if (replyTo != null && (post.owner != user.id() || jdbc.queryForList(
                "SELECT id FROM community_comments WHERE post_id=? AND id=? AND reply_to IS NULL", String.class, postId, replyTo).isEmpty())) {
            throw invalid("Only the post author can reply to a top-level comment on this post");
        }
        String id = write.id.toString();
        Instant now = Instant.now();
        try {
            jdbc.update("INSERT INTO community_comments(id,post_id,user_id,reply_to,body,created_at) VALUES (?,?,?,?,?,?)",
                    id, postId, user.id(), replyTo, write.body.strip(), Timestamp.from(now));
        } catch (DuplicateKeyException ex) {
            return jdbc.query("SELECT body,created_at,reply_to FROM community_comments WHERE id=? AND post_id=? AND user_id=? FOR UPDATE",
                    (rs, row) -> new Comment(id, user.id(), user.username(), rs.getString(1), rs.getTimestamp(2).toInstant(), rs.getString(3)),
                    id, postId, user.id()).stream().findFirst().orElseThrow(() -> conflict("Comment ID is in use"));
        }
        return new Comment(id, user.id(), user.username(), write.body.strip(), now, replyTo);
    }

    void like(long owner, String id, boolean liked) {
        requirePublished(id);
        if (!liked) jdbc.update("DELETE FROM community_likes WHERE user_id=? AND post_id=?", owner, id);
        else {
            try { jdbc.update("INSERT INTO community_likes(user_id,post_id) VALUES (?,?)", owner, id); }
            catch (DuplicateKeyException ignored) { /* The requested like already exists. */ }
        }
    }

    List<Contact> following(long owner) {
        return jdbc.query("SELECT u.id,u.username FROM community_follows f JOIN users u ON u.id=f.followed_id WHERE f.user_id=? ORDER BY u.id",
                (rs, row) -> new Contact("account:" + rs.getLong(1), rs.getString(2),
                        rs.getString(2).substring(0, rs.getString(2).offsetByCodePoints(0, 1)).toUpperCase(Locale.ROOT)), owner);
    }

    void follow(long owner, long other, boolean following) {
        if (owner == other || jdbc.queryForList("SELECT id FROM users WHERE id=?", Long.class, other).isEmpty()) throw missing();
        if (!following) jdbc.update("DELETE FROM community_follows WHERE user_id=? AND followed_id=?", owner, other);
        else {
            try { jdbc.update("INSERT INTO community_follows(user_id,followed_id) VALUES (?,?)", owner, other); }
            catch (DuplicateKeyException ignored) { /* The requested follow already exists. */ }
        }
    }

    private Content content(long owner, Write write, boolean publishing) {
        if (write.attachment == null) {
            if (publishing && (write.title.isBlank() || write.body.isBlank())) throw invalid("Enter a title and body before publishing");
            write.photos.stream().map(Photo::src).distinct().sorted().forEach(path -> media.attach(owner, path));
            return new Content(write.title.strip(), write.body.strip(), write.city.strip(), write.province.strip(), write.photos, null);
        }
        Source source = write.attachment;
        Attachment attachment;
        if (source.kind.equals("guide")) {
            TravelGuides.Draft guide = guides.published(owner, source.id).draft();
            var covers = guide.cover() == null || guide.cover().isBlank() ? Stream.<String>empty() : Stream.of(guide.cover());
            List<Photo> photos = Stream.concat(covers, guide.photos().stream()).distinct().map(path -> new Photo(path, guide.title())).toList();
            attachment = new Attachment(source.id, source.kind, guide.title(), guide.body(), guide.city() == null ? "" : guide.city(),
                    guide.province(), photos, guide.days(), guide.itinerarySource());
        } else {
            FootprintService.Photo footprint = footprints.get(owner, source.id);
            String path = footprint.image().src();
            if (publishing && path.startsWith("/api/")) path = media.copyFootprint(owner, footprints.photo(owner, source.id));
            String title = footprint.city().isBlank() ? footprint.province() : footprint.city();
            attachment = new Attachment(source.id, source.kind, title, footprint.note(), footprint.city(), footprint.province(),
                    List.of(new Photo(path, title)), null, null);
        }
        if (write.body.length() > 4000) throw invalid("Keep the sharing caption within 4000 characters");
        return new Content(attachment.title, write.body.strip(), attachment.city, attachment.province, List.of(), attachment);
    }

    private static Content publicContent(String postId, Content content) {
        var convert = (java.util.function.Function<String, String>) path -> {
            String asset = TravelMedia.idFromPath(path);
            return asset == null ? path : "/api/community/posts/" + postId + "/media/" + asset;
        };
        List<Photo> photos = content.photos.stream().map(p -> new Photo(convert.apply(p.src), p.alt)).toList();
        Attachment attach = content.attachment;
        if (attach != null) {
            List<TravelGuides.Day> itinerary = attach.itinerary == null ? null : attach.itinerary.stream().map(day ->
                    new TravelGuides.Day(day.id(), day.stops().stream().map(stop -> new TravelGuides.Stop(stop.id(), stop.start(), stop.end(),
                            stop.place(), stop.notes(), stop.tips(), stop.photos().stream().map(convert).toList())).toList())).toList();
            attach = new Attachment(attach.id, attach.kind, attach.title, attach.body, attach.city, attach.province,
                    attach.photos.stream().map(p -> new Photo(convert.apply(p.src), p.alt)).toList(), itinerary, attach.itinerarySource);
        }
        return new Content(content.title, content.body, content.city, content.province, photos, attach);
    }

    private static Stream<String> imagePaths(Content content) {
        Stream<String> paths = content.photos.stream().map(Photo::src);
        Attachment attach = content.attachment;
        if (attach == null) return paths;
        Stream<String> shared = attach.photos.stream().map(Photo::src);
        if (attach.itinerary != null) shared = Stream.concat(shared, attach.itinerary.stream()
                .flatMap(day -> day.stops().stream()).flatMap(stop -> stop.photos().stream()));
        return Stream.concat(paths, shared);
    }

    private void lockAccount(long owner) { jdbc.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE", Long.class, owner); }

    private void insert(String id, long owner, Content content, Timestamp updated, Timestamp published) {
        try {
            jdbc.update("INSERT INTO community_posts(id,user_id,content,search_text,updated_at,published_at) VALUES (?,?,?,?,?,?)",
                    id, owner, encode(content), published == null ? "" : searchText(content), updated, published);
        } catch (DuplicateKeyException ex) { throw conflict("Post ID is in use"); }
    }

    private Stored find(String id) {
        return jdbc.query("SELECT id,user_id,content,published_at,seq FROM community_posts WHERE id=?",
                (rs, row) -> new Stored(rs.getString(1), rs.getLong(2), decode(rs.getString(3)), rs.getTimestamp(4), rs.getLong(5)), id)
                .stream().findFirst().orElse(null);
    }

    private Stored requirePublished(String id) {
        Stored post = find(id);
        if (post == null || post.published == null) throw missing();
        return post;
    }

    private static String searchText(Content content) {
        var terms = new ArrayList<>(List.of(content.title, content.body, content.city, content.province));
        if (content.attachment != null) {
            terms.add(content.attachment.body);
            if (content.attachment.itinerary != null) {
                content.attachment.itinerary.stream().flatMap(day -> day.stops().stream()).forEach(stop ->
                        terms.addAll(Arrays.asList(stop.place(), stop.notes(), stop.tips())));
            }
        }
        return normalize(String.join(" ", terms));
    }

    private static String normalize(String value) { return Normalizer.normalize(value, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT); }
    private String encode(Content value) {
        try { return json.writeValueAsString(value); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Could not encode community post", ex); }
    }
    private Content decode(String value) {
        try { return json.readValue(value, Content.class); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Could not read community post", ex); }
    }
    private static ResponseStatusException missing() { return new ResponseStatusException(HttpStatus.NOT_FOUND, "Community record not found"); }
    private static ResponseStatusException invalid(String message) { return new ResponseStatusException(HttpStatus.BAD_REQUEST, message); }
    private static ResponseStatusException conflict(String message) { return new ResponseStatusException(HttpStatus.CONFLICT, message); }
}
