package com.elsewhere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

import static com.elsewhere.ApiTestRequests.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
        "spring.datasource.url=${TEST_DB_URL:jdbc:h2:mem:travelcontent;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
        "spring.datasource.username=${TEST_DB_USERNAME:sa}", "spring.datasource.password=${TEST_DB_PASSWORD:}"
})
@AutoConfigureMockMvc
@Transactional
class TravelContentFlowTest {
    @Autowired MockMvc mvc;
    @Autowired AuthService auth;
    @Autowired ObjectMapper json;

    @Test
    void publishesAnOwnedGuideAcrossAccountsWithSearchCommentsLikesAndRetrySafety() throws Exception {
        Cookie author = account("travel_author");
        Cookie reader = account("travel_reader");
        Cookie outsider = account("travel_outsider");
        String guide = UUID.randomUUID().toString();
        String post = UUID.randomUUID().toString();
        var stop = Map.of("id", "stop-1", "start", "09:00", "end", "10:00", "place", "Museum",
                "notes", "Stone inscriptions", "tips", "Reserve tickets", "photos", List.of());
        var itinerary = List.of(Map.of("id", "day-1", "stops", List.of(stop)));

        mvc.perform(write(put("/api/guides/{id}", guide), author, guide("draft", itinerary)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("draft"));
        mvc.perform(get("/api/guides").cookie(reader)).andExpect(jsonPath("$").isEmpty());
        var share = postFields("Weekend route", Map.of("kind", "guide", "id", guide));
        mvc.perform(write(put("/api/community/posts/{id}", post), author, share)).andExpect(status().isNotFound());
        mvc.perform(write(put("/api/guides/{id}", guide), author, guide("published", itinerary)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.itinerary[0].stops[0].place").value("Museum"));

        mvc.perform(write(put("/api/community/drafts/{id}", post), author, share)).andExpect(status().isOk());
        mvc.perform(get("/api/community/drafts").cookie(author)).andExpect(jsonPath("$[0].id").value(post));
        mvc.perform(get("/api/community/drafts").cookie(reader)).andExpect(jsonPath("$").isEmpty());
        mvc.perform(get("/api/community/posts/{id}", post).cookie(reader)).andExpect(status().isNotFound());
        mvc.perform(write(put("/api/community/posts/{id}", post), reader, share)).andExpect(status().isNotFound());
        for (int i = 0; i < 2; i++) {
            mvc.perform(write(put("/api/community/posts/{id}", post), author, share))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(post))
                    .andExpect(jsonPath("$.author").value("travel_author"))
                    .andExpect(jsonPath("$.attachment.itinerary[0].stops[0].place").value("Museum"));
        }
        mvc.perform(get("/api/community/drafts").cookie(author)).andExpect(jsonPath("$").isEmpty());
        mvc.perform(get("/api/community/posts").param("q", "museum inscriptions").cookie(reader))
                .andExpect(jsonPath("$.posts.length()").value(1)).andExpect(jsonPath("$.posts[0].id").value(post));

        String comment = UUID.randomUUID().toString();
        for (int i = 0; i < 2; i++) {
            mvc.perform(write(post("/api/community/posts/{id}/comments", post), reader, Map.of("id", comment, "body", "Helpful route!")))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.author").value("travel_reader"));
            mvc.perform(put("/api/community/posts/{id}/like", post).cookie(reader)).andExpect(status().isNoContent());
        }
        var reply = Map.of("id", UUID.randomUUID().toString(), "body", "Thanks!", "replyTo", comment);
        mvc.perform(write(post("/api/community/posts/{id}/comments", post), outsider, reply)).andExpect(status().isBadRequest());
        mvc.perform(write(post("/api/community/posts/{id}/comments", post), author, reply)).andExpect(status().isOk());
        mvc.perform(get("/api/community/posts/{id}/comments", post).cookie(author))
                .andExpect(jsonPath("$.length()").value(2)).andExpect(jsonPath("$[1].replyTo").value(comment));
        mvc.perform(get("/api/community/posts").cookie(reader).param("section", "likes"))
                .andExpect(jsonPath("$.posts[0].likeCount").value(1)).andExpect(jsonPath("$.posts[0].liked").value(true));
        mvc.perform(delete("/api/community/posts/{id}/like", post).cookie(reader)).andExpect(status().isNoContent());
        mvc.perform(get("/api/community/posts/{id}", post).cookie(author)).andExpect(jsonPath("$.likeCount").value(0));

        long authorId = auth.requireUser(author.getValue()).id();
        mvc.perform(put("/api/community/following/{id}", authorId).cookie(reader)).andExpect(status().isNoContent());
        mvc.perform(get("/api/community/following").cookie(reader)).andExpect(jsonPath("$[0].id").value("account:" + authorId));
        mvc.perform(get("/api/community/following").cookie(outsider)).andExpect(jsonPath("$").isEmpty());
    }

    @Test
    void sharesOnlyAnExplicitSnapshotOfAnOwnedFootprint() throws Exception {
        Cookie author = account("footprint_author");
        Cookie reader = account("footprint_reader");
        byte[] png = tinyImage();
        String dataUrl = "data:image/png;base64," + Base64.getEncoder().encodeToString(png);
        var sourceRecord = Map.of("image", Map.of("src", dataUrl), "province", "Anhui", "city", "Hefei",
                "note", "Private note selected for sharing", "date", "", "themes", List.of("CITY"));
        JsonNode footprint = body(mvc.perform(write(post("/api/footprints"), author, sourceRecord)).andExpect(status().isCreated()));
        String source = footprint.path("id").asText();
        var share = postFields("From my trip", Map.of("kind", "footprint", "id", source));
        mvc.perform(write(put("/api/community/posts/{id}", UUID.randomUUID()), reader, share)).andExpect(status().isNotFound());

        String id = UUID.randomUUID().toString();
        JsonNode result = body(mvc.perform(write(put("/api/community/posts/{id}", id), author, share)).andExpect(status().isOk()));
        String media = result.path("attachment").path("photos").get(0).path("src").asText();
        assertThat(media).startsWith("/api/community/posts/" + id + "/media/");
        mvc.perform(get(footprint.path("image").path("src").asText()).cookie(reader)).andExpect(status().isNotFound());
        mvc.perform(get(media)).andExpect(status().isUnauthorized());
        mvc.perform(get(media).cookie(reader)).andExpect(content().bytes(png));
        mvc.perform(delete("/api/footprints/{id}", source).cookie(author)).andExpect(status().isNoContent());
        mvc.perform(get(media).cookie(reader)).andExpect(content().bytes(png));
    }

    @Test
    void reusesTheFramedImageProtocolWithOwnerAndPostScopedMediaAndCursorPagination() throws Exception {
        Cookie author = account("frame_author");
        Cookie reader = account("frame_reader");
        byte[] png = tinyImage();
        String checksum = FootprintUploads.sha256(png);
        JsonNode session = body(mvc.perform(write(post("/api/footprints/uploads"), author,
                Map.of("totalSize", png.length, "type", "image/png", "sha256", checksum))).andExpect(status().isCreated()));
        String upload = session.path("uploadId").asText();
        mvc.perform(put("/api/footprints/uploads/{id}/frames/0", upload).cookie(author).contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header("X-Frame-Offset", 0).header("X-Frame-Length", png.length).header("X-Upload-Size", png.length)
                .header("X-Frame-SHA256", checksum).content(png)).andExpect(status().isOk());
        mvc.perform(post("/api/travel-media/{id}", upload).cookie(reader)).andExpect(status().isNotFound());
        JsonNode saved = body(mvc.perform(post("/api/travel-media/{id}", upload).cookie(author)).andExpect(status().isOk()));
        String path = saved.path("src").asText();
        mvc.perform(post("/api/travel-media/{id}", upload).cookie(author)).andExpect(jsonPath("$.src").value(path));
        mvc.perform(get(path).cookie(reader)).andExpect(status().isNotFound());
        mvc.perform(write(put("/api/community/posts/{id}", UUID.randomUUID()), reader, photoPost(path))).andExpect(status().isNotFound());

        String first = UUID.randomUUID().toString();
        String second = UUID.randomUUID().toString();
        mvc.perform(write(put("/api/community/posts/{id}", first), author, photoPost(path))).andExpect(status().isOk());
        mvc.perform(write(put("/api/community/posts/{id}", second), author, postFields("Another Chinese trip", null))).andExpect(status().isOk());
        mvc.perform(get("/api/community/posts/{id}/media/{asset}", second, upload).cookie(reader)).andExpect(status().isNotFound());
        JsonNode page = body(mvc.perform(get("/api/community/posts").param("limit", "1").cookie(reader)).andExpect(status().isOk()));
        String cursor = page.path("nextCursor").asText();
        assertThat(cursor).isEqualTo(second);
        mvc.perform(get("/api/community/posts").param("limit", "1").param("after", cursor).cookie(reader))
                .andExpect(jsonPath("$.posts[0].id").value(first));
    }

    private Cookie account(String name) { return new Cookie(AuthController.COOKIE, auth.register(name, "Aa1!" + UUID.randomUUID(), null).token()); }

    private MockHttpServletRequestBuilder write(MockHttpServletRequestBuilder request, Cookie cookie, Object value) throws Exception {
        return request.cookie(cookie).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(value));
    }

    private JsonNode body(org.springframework.test.web.servlet.ResultActions response) throws Exception {
        return json.readTree(response.andReturn().getResponse().getContentAsByteArray());
    }

    private Map<String, Object> guide(String status, List<?> itinerary) {
        return Map.of("title", "Hefei weekend", "province", "Anhui", "place", "Hefei", "city", "Hefei",
                "body", "Three ideas", "status", status, "photos", List.of(), "itinerary", itinerary);
    }

    private Map<String, Object> postFields(String body, Map<String, String> attachment) {
        var fields = new java.util.HashMap<String, Object>(Map.of("title", body, "body", body, "province", "", "city", "", "photos", List.of()));
        if (attachment != null) fields.put("attachment", attachment);
        return fields;
    }

    private Map<String, Object> photoPost(String path) {
        return Map.of("title", "Photo post", "body", "From the road", "province", "", "city", "",
                "photos", List.of(Map.of("src", path, "alt", "Trail")));
    }

    private byte[] tinyImage() throws Exception {
        var bytes = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(2, 2, java.awt.image.BufferedImage.TYPE_INT_RGB), "PNG", bytes);
        return bytes.toByteArray();
    }
}
