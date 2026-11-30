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
import java.time.Instant;
import java.util.List;
import java.util.stream.Stream;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class TravelGuides {
    public record Stop(@NotBlank @Size(max = 128) String id,
                       @NotNull @Pattern(regexp = "(?:[01][0-9]|2[0-3]):[0-5][0-9]|") String start,
                       @NotNull @Pattern(regexp = "(?:[01][0-9]|2[0-3]):[0-5][0-9]|") String end,
                       @NotNull @Size(max = 120) String place,
                       @NotNull @Size(max = 4000) String notes,
                       @NotNull @Size(max = 4000) String tips,
                       @NotNull @Size(max = 8) List<@NotBlank @Size(max = 512) String> photos) {}
    public record Day(@NotBlank @Size(max = 128) String id,
                      @NotNull @Size(max = 40) List<@NotNull @Valid Stop> stops) {}
    public record Draft(@NotNull @Size(max = 120) String title, @NotNull @Size(max = 80) String province,
                        @NotNull @Size(max = 120) String place, @NotNull @Size(max = 12000) String body,
                        @Size(max = 512) String cover, @NotNull @Size(max = 8) List<@NotBlank @Size(max = 512) String> photos,
                        @Size(max = 120) String city, @Size(max = 12) List<@NotBlank @Size(max = 60) String> tags,
                        @Size(max = 30) List<@NotNull @Valid Day> itinerary,
                        @Pattern(regexp = "generated") String itinerarySource,
                        @Pattern(regexp = "draft|published") String status) {
        boolean published() { return "published".equals(status); }

        Stream<String> imagePaths() {
            Stream<String> covers = cover == null || cover.isBlank() ? Stream.empty() : Stream.of(cover);
            return Stream.concat(Stream.concat(covers, photos.stream()), days().stream()
                    .flatMap(day -> day.stops.stream()).flatMap(stop -> stop.photos.stream()));
        }

        List<Day> days() { return itinerary == null ? List.of() : itinerary; }
    }
    public record Guide(String id, @JsonUnwrapped Draft draft) {}

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final TravelMedia media;

    TravelGuides(JdbcTemplate jdbc, ObjectMapper json, TravelMedia media) {
        this.jdbc = jdbc;
        this.json = json;
        this.media = media;
    }

    List<Guide> list(long owner) {
        return jdbc.query("SELECT id,content FROM travel_guides WHERE user_id=? ORDER BY updated_at DESC,id",
                (rs, row) -> new Guide(rs.getString("id"), decode(rs.getString("content"))), owner);
    }

    Guide published(long owner, String id) {
        return jdbc.query("SELECT content FROM travel_guides WHERE user_id=? AND id=? AND published=TRUE",
                (rs, row) -> new Guide(id, decode(rs.getString("content"))), owner, id)
                .stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Published guide not found"));
    }

    @Transactional
    public Guide save(long owner, String id, Draft draft) {
        if (!id.matches("[A-Za-z0-9_-]{1,128}")) throw invalid("Invalid guide ID");
        if (draft.published() && (draft.title.isBlank() || draft.province.isBlank() || draft.place.isBlank()
                || (draft.body.isBlank() && draft.days().stream().flatMap(day -> day.stops.stream()).noneMatch(stop -> !stop.place.isBlank())))) {
            throw invalid("Enter the title, location and guide content before publishing");
        }
        List<String> images = draft.imagePaths().distinct().sorted().toList();
        if (images.size() > 64) throw invalid("A guide can use up to 64 photos");
        jdbc.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE", Long.class, owner);
        images.forEach(path -> media.attach(owner, path));
        String encoded;
        try { encoded = json.writeValueAsString(draft); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Could not encode guide", ex); }
        var now = Timestamp.from(Instant.now());
        if (jdbc.update("UPDATE travel_guides SET content=?,published=?,updated_at=? WHERE user_id=? AND id=?",
                encoded, draft.published(), now, owner, id) == 0
                && jdbc.queryForList("SELECT id FROM travel_guides WHERE user_id=? AND id=?", String.class, owner, id).isEmpty()) {
            jdbc.update("INSERT INTO travel_guides(user_id,id,content,published,updated_at) VALUES (?,?,?,?,?)",
                    owner, id, encoded, draft.published(), now);
        }
        return new Guide(id, draft);
    }

    private Draft decode(String value) {
        try { return json.readValue(value, Draft.class); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Could not read guide", ex); }
    }

    private static ResponseStatusException invalid(String message) { return new ResponseStatusException(HttpStatus.BAD_REQUEST, message); }
}
