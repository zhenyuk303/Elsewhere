package com.elsewhere;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.UUID;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class AccountProfile {
    static final int MAX_AVATAR_BYTES = 256 * 1024;
    private static final int MAX_AVATAR_EDGE = 512;

    record Stats(long footprints, long guides, long posts, long likesGiven,
                 long followers, long following, long likesReceived) {}
    record Profile(String username, String avatarUrl, Stats stats) {}

    private final JdbcTemplate jdbc;
    private final FootprintService footprints;

    AccountProfile(JdbcTemplate jdbc, FootprintService footprints) {
        this.jdbc = jdbc;
        this.footprints = footprints;
    }

    @Transactional(readOnly = true)
    public Profile get(AuthService.User user) {
        int footprintCount = footprints.list(user.id()).size();
        return jdbc.queryForObject("""
                SELECT a.version,
                       (SELECT COUNT(*) FROM travel_guides g WHERE g.user_id=u.id AND g.published=TRUE) AS guides,
                       (SELECT COUNT(*) FROM community_posts p WHERE p.user_id=u.id AND p.published_at IS NOT NULL) AS posts,
                       (SELECT COUNT(*) FROM community_likes l WHERE l.user_id=u.id)
                         + (SELECT COUNT(*) FROM community_editorial_likes l WHERE l.user_id=u.id) AS likes_given,
                       (SELECT COUNT(*) FROM community_follows f WHERE f.followed_id=u.id) AS followers,
                       (SELECT COUNT(*) FROM community_follows f WHERE f.user_id=u.id)
                         + (SELECT COUNT(*) FROM community_editorial_follows f WHERE f.user_id=u.id) AS following,
                       (SELECT COUNT(*) FROM community_likes l JOIN community_posts p ON p.id=l.post_id
                        WHERE p.user_id=u.id AND p.published_at IS NOT NULL) AS likes_received
                FROM users u LEFT JOIN user_profile_avatars a ON a.user_id=u.id
                WHERE u.id=?
                """, (rs, row) -> new Profile(user.username(), avatarPath(rs.getString("version")),
                new Stats(footprintCount, rs.getLong("guides"), rs.getLong("posts"), rs.getLong("likes_given"),
                        rs.getLong("followers"), rs.getLong("following"), rs.getLong("likes_received"))), user.id());
    }

    byte[] avatar(long owner) {
        return jdbc.query("SELECT image_data FROM user_profile_avatars WHERE user_id=?",
                (rs, row) -> rs.getBytes(1), owner).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Avatar not found"));
    }

    @Transactional
    public String replaceAvatar(long owner, byte[] jpeg) {
        if (jpeg.length > MAX_AVATAR_BYTES) throw avatarTooLarge();
        if (!validAvatar(jpeg)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a valid JPEG avatar up to 512 by 512 pixels");
        }
        jdbc.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE", Long.class, owner);
        String version = UUID.randomUUID().toString();
        if (jdbc.update("UPDATE user_profile_avatars SET version=?,image_data=? WHERE user_id=?", version, jpeg, owner) == 0) {
            jdbc.update("INSERT INTO user_profile_avatars(user_id,version,image_data) VALUES (?,?,?)", owner, version, jpeg);
        }
        return avatarPath(version);
    }

    private static boolean validAvatar(byte[] jpeg) {
        try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(jpeg))) {
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) return false;
            var reader = readers.next();
            try {
                if (!"JPEG".equalsIgnoreCase(reader.getFormatName())) return false;
                reader.setInput(input, true, true);
                int width = reader.getWidth(0);
                int height = reader.getHeight(0);
                return width > 0 && height > 0 && width <= MAX_AVATAR_EDGE && height <= MAX_AVATAR_EDGE && reader.read(0) != null;
            } finally {
                reader.dispose();
            }
        } catch (IOException ex) {
            return false;
        }
    }

    static ResponseStatusException avatarTooLarge() {
        return new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "The avatar is larger than 256 KB");
    }

    static String avatarPath(String version) {
        return version == null ? null : "/api/profile/avatar?v=" + version;
    }
}
