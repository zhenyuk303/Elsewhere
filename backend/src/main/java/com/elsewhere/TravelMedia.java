package com.elsewhere;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
class TravelMedia {
    private static final String PATH = "/api/travel-media/";
    private static final Pattern BUNDLED = Pattern.compile("/images/(?:carousel|footprint-thumbs)/[\\p{L}\\p{N}%_.-]+\\.webp");
    private final JdbcTemplate jdbc;

    TravelMedia(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    static String path(String id) { return PATH + id; }

    static String idFromPath(String value) {
        if (!value.startsWith(PATH)) return null;
        String id = value.substring(PATH.length());
        try { return UUID.fromString(id).toString().equals(id) ? id : null; }
        catch (IllegalArgumentException ex) { return null; }
    }

    void store(long owner, String id, FootprintService.BinaryImage image) {
        if (!FootprintService.validUploadedImage(image)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Upload a valid photo");
        insert(owner, id, image, Timestamp.from(Instant.now().plus(24, ChronoUnit.HOURS)));
    }

    String copyFootprint(long owner, FootprintService.BinaryImage image) {
        String id = UUID.randomUUID().toString();
        insert(owner, id, image, null);
        return path(id);
    }

    private void insert(long owner, String id, FootprintService.BinaryImage image, Timestamp expiry) {
        jdbc.update("INSERT INTO travel_media(id,user_id,media_type,payload,expires_at) VALUES (?,?,?,?,?)",
                id, owner, image.type(), image.data(), expiry);
    }

    void attach(long owner, String value) {
        if (BUNDLED.matcher(value).matches()) return;
        String id = idFromPath(value);
        if (id == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Upload or choose a supported photo");
        requireOwner(owner, id, true);
        jdbc.update("UPDATE travel_media SET expires_at=NULL WHERE id=? AND user_id=? AND expires_at IS NOT NULL", id, owner);
    }

    void requireOwner(long owner, String id, boolean lock) {
        if (jdbc.queryForList("SELECT id FROM travel_media WHERE id=? AND user_id=? AND (expires_at IS NULL OR expires_at>?)"
                + (lock ? " FOR UPDATE" : ""), String.class, id, owner, Timestamp.from(Instant.now())).isEmpty()) throw missing();
    }

    FootprintService.BinaryImage get(long owner, String id) {
        return jdbc.query("SELECT payload,media_type FROM travel_media WHERE id=? AND user_id=? AND (expires_at IS NULL OR expires_at>?)",
                (rs, row) -> new FootprintService.BinaryImage(rs.getBytes(1), rs.getString(2)), id, owner, Timestamp.from(Instant.now()))
                .stream().findFirst().orElseThrow(TravelMedia::missing);
    }

    @Scheduled(fixedDelay = 600_000)
    public void cleanup() { jdbc.update("DELETE FROM travel_media WHERE expires_at<=?", Timestamp.from(Instant.now())); }

    private static ResponseStatusException missing() { return new ResponseStatusException(HttpStatus.NOT_FOUND, "Photo not found"); }
}
