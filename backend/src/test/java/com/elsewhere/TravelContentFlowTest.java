package com.elsewhere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import static com.elsewhere.ApiTestRequests.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
        "spring.datasource.url=${TEST_DB_URL:jdbc:h2:mem:travelcontent;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
        "spring.datasource.username=${TEST_DB_USERNAME:sa}", "spring.datasource.password=${TEST_DB_PASSWORD:}",
        "ELSEWHERE_SEARCH_MODEL_URL="
})
@AutoConfigureMockMvc
@Transactional
class TravelContentFlowTest {
    @Autowired MockMvc mvc;
    @Autowired AuthService auth;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired EditorialCatalog editorialCatalog;
    @MockitoBean ChatModelProvider model;

    @Test
    void servesEditorialFeedPagesAndPersistsAccountActivityWithLegacyPrivacy() throws Exception {
        String first = "ne-summer-palace";
        String contact = "sample:阿榆";
        String legacy = UUID.randomUUID().toString();
        Cookie reader = account("editorial_reader");
        Cookie outsider = account("editorial_outsider");
        long author = jdbc.queryForObject("""
                SELECT a.user_id FROM community_editorial_posts p
                JOIN community_editorial_author_accounts a ON a.author_id=p.author_id WHERE p.id=?
                """, Long.class, first);
        mvc.perform(get("/api/community/posts/{id}", first)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/community/posts").param("limit", "1").cookie(reader))
                .andExpect(status().isOk()).andExpect(jsonPath("$.posts[0].id").value(first))
                .andExpect(jsonPath("$.nextCursor").value(first));
        mvc.perform(get("/api/community/posts").param("limit", "1").param("after", first).cookie(reader))
                .andExpect(status().isOk()).andExpect(jsonPath("$.posts[0].id").value("wr-rio"));
        mvc.perform(get("/api/community/posts").param("q", "天坛").cookie(reader))
                .andExpect(status().isOk()).andExpect(jsonPath("$.posts[0].id").value("ne-temple-heaven"));
        mvc.perform(get("/api/community/editorial/authors/{id}/posts", contact).cookie(reader))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value(first))
                .andExpect(jsonPath("$[0].ownerId").value(author));
        mvc.perform(get("/api/community/posts/{id}", first).cookie(reader))
                .andExpect(status().isOk()).andExpect(jsonPath("$.ownerId").value(author))
                .andExpect(jsonPath("$.editorial.authorId").value(contact))
                .andExpect(jsonPath("$.photos[0].alt").isNotEmpty()).andExpect(jsonPath("$.editorial.avatar").isNotEmpty());

        var savedLocally = Map.of("ownerId", auth.requireUser(reader.getValue()).id(), "likedIds", List.of(first), "followedIds", List.of(contact),
                "comments", List.of(Map.of("id", legacy, "postId", first, "body", "Previously private browser comment",
                        "createdAt", "2026-12-01T10:00:00Z")),
                "messages", List.of(Map.of("id", UUID.randomUUID().toString(), "contactId", contact, "text", "Old note",
                        "sentAt", 1_790_000_000_000L)));
        mvc.perform(write(post("/api/community/editorial/browser-import"), outsider, savedLocally)).andExpect(status().isBadRequest());
        for (int attempt = 0; attempt < 2; attempt++) {
            mvc.perform(write(post("/api/community/editorial/browser-import"), reader, savedLocally)).andExpect(status().isNoContent());
        }
        mvc.perform(get("/api/community/posts").param("section", "likes").cookie(reader))
                .andExpect(jsonPath("$.posts.length()").value(1)).andExpect(jsonPath("$.posts[0].likeCount").value(1));
        mvc.perform(put("/api/community/following/{id}", author).cookie(reader)).andExpect(status().isNoContent());
        mvc.perform(get("/api/community/following").cookie(reader))
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].name").value("阿榆"));
        mvc.perform(get("/api/community/posts/{id}/comments", first).cookie(reader))
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].privateLegacy").value(true));
        mvc.perform(get("/api/community/posts/{id}/comments", first).cookie(outsider)).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(write(post("/api/community/posts/{id}/comments", first), reader,
                Map.of("id", UUID.randomUUID(), "body", "New shared comment"))).andExpect(status().isOk());
        mvc.perform(get("/api/community/posts/{id}/comments", first).cookie(outsider))
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].body").value("New shared comment"));
        mvc.perform(write(post("/api/community/editorial/messages/{id}", contact), reader, Map.of("id", UUID.randomUUID(), "text", "New note")))
                .andExpect(status().isOk());
        mvc.perform(get("/api/community/editorial/messages").cookie(reader))
                .andExpect(jsonPath("$['" + contact + "'].length()").value(2));
        mvc.perform(get("/api/community/editorial/messages").cookie(outsider)).andExpect(content().json("{}"));
        mvc.perform(delete("/api/community/posts/{id}/like", first).cookie(reader)).andExpect(status().isNoContent());
        mvc.perform(delete("/api/community/following/{id}", contact).cookie(reader)).andExpect(status().isNoContent());
        mvc.perform(get("/api/community/posts").param("section", "likes").cookie(reader)).andExpect(jsonPath("$.posts.length()").value(0));
        mvc.perform(get("/api/community/following").cookie(reader)).andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void editorialAuthorAccountsOwnPostsButCannotAuthenticate() throws Exception {
        var editorial = jdbc.queryForMap("""
                SELECT u.id,u.username_key,u.password_hash FROM users u
                JOIN community_editorial_author_accounts a ON a.user_id=u.id WHERE a.author_id=?
                """, "sample:阿榆");
        long userId = ((Number) editorial.get("id")).longValue();
        String usernameKey = (String) editorial.get("username_key");
        assertThat((String) editorial.get("password_hash")).startsWith("$2a$10$");
        String password = "Aa1!" + UUID.randomUUID();
        jdbc.update("UPDATE users SET password_hash=? WHERE id=?", new BCryptPasswordEncoder(10).encode(password), userId);
        assertThatThrownBy(() -> auth.login(usernameKey, password, null)).isInstanceOfSatisfying(
                ResponseStatusException.class, ex -> assertThat(ex.getStatusCode().value()).isEqualTo(401));

        jdbc.update("INSERT INTO oauth_identities(provider,app_id,provider_user_id,user_id,created_at) VALUES (?,?,?,?,?)",
                "github", "editorial-test", "author", userId, Timestamp.from(Instant.now()));
        assertThatThrownBy(() -> auth.loginExternal("github", "editorial-test", "author", null)).isInstanceOfSatisfying(
                ResponseStatusException.class, ex -> assertThat(ex.getStatusCode().value()).isEqualTo(401));

        Cookie reader = account("editorial_session_reader");
        long readerId = auth.requireUser(reader.getValue()).id();
        jdbc.update("UPDATE auth_sessions SET user_id=? WHERE user_id=?", userId, readerId);
        mvc.perform(get("/api/auth/me").cookie(reader)).andExpect(status().isUnauthorized());
    }

    @Test
    void promotedEditorialAuthorCanSignInAndReceiveDirectMessagesWithoutChangingPostOwnership() throws Exception {
        long authorId = jdbc.queryForObject("SELECT user_id FROM community_editorial_author_accounts WHERE author_id=?",
                Long.class, "sample:阿榆");
        String password = "Aa1!" + UUID.randomUUID();
        Cookie oldSession = account("provisioned_mart_fixture");
        long existingId = auth.requireUser(oldSession.getValue()).id();
        assertThat(editorialCatalog.provisionDesktopAccounts(password, true)).isEqualTo(91);
        assertThat(auth.login("provisioned_mart_fixture", password, null).user().id()).isEqualTo(existingId);
        mvc.perform(get("/api/auth/me").cookie(oldSession)).andExpect(status().isUnauthorized());

        var signedIn = auth.login("ayu", password, null);
        assertThat(auth.requireUser(signedIn.token()).id()).isEqualTo(authorId);
        Cookie reader = account("promoted_editorial_reader");
        mvc.perform(get("/api/community/posts/ne-summer-palace").cookie(reader))
                .andExpect(status().isOk()).andExpect(jsonPath("$.ownerId").value(authorId))
                .andExpect(jsonPath("$.editorial.accountEnabled").value(true));
        mvc.perform(get("/api/community/direct/{peer}/messages", authorId).cookie(reader)).andExpect(status().isOk());
    }

    @Test
    void searchesExistingEditorialPostsAndPublishedPostsButNeverDrafts() throws Exception {
        when(model.complete(any())).thenReturn(new ChatModelProvider.Result("See the evidence [P1].", false));
        Cookie author = account("search_writer");
        Cookie reader = account("search_reader");
        String published = UUID.randomUUID().toString();
        String draft = UUID.randomUUID().toString();
        mvc.perform(write(put("/api/community/posts/{id}", published), author, postFields("翡翠码头散步", null)))
                .andExpect(status().isOk());
        mvc.perform(write(put("/api/community/drafts/{id}", draft), author, postFields("翡翠码头保密草稿", null)))
                .andExpect(status().isOk());

        mvc.perform(search(reader, "Elsewhere 里有没有其他用户发布北京天坛的帖子？"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.search.posts[0].id").value("ne-temple-heaven"))
                .andExpect(jsonPath("$.search.posts[0].source").value("editorial"));
        mvc.perform(search(reader, "北京的帖子推荐几个呢"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.answer").value("找到 5 篇相关社区精选帖，点开下方卡片可以查看原帖。"))
                .andExpect(jsonPath("$.search.posts.length()").value(5))
                .andExpect(jsonPath("$.search.communityStatus").value("found"));
        mvc.perform(search(reader, "我想去北京旅行，其他用户有哪些经验值得参考？"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.search.communityStatus").value("found"));
        mvc.perform(search(reader, "现在 Community 有什么 Post？"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.search.posts[0].id").value(published));
        mvc.perform(search(reader, "有没有关于翡翠码头的帖子？"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.search.posts.length()").value(1))
                .andExpect(jsonPath("$.search.posts[0].id").value(published))
                .andExpect(jsonPath("$.search.posts[0].source").value("published"));
        mvc.perform(get("/api/community/posts/{id}", published).cookie(reader)).andExpect(status().isOk());
        mvc.perform(search(reader, "有没有关于火星红砂谷不存在地点的帖子？"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.search.communityStatus").value("empty"));
    }

    private MockHttpServletRequestBuilder search(Cookie reader, String question) throws Exception {
        return search(reader, new AssistantController.Message("user", question));
    }

    private MockHttpServletRequestBuilder search(Cookie reader, AssistantController.Message... messages) throws Exception {
        return write(post("/api/assistant/chat"), reader, Map.of("scope", "community", "messages", List.of(messages)));
    }

    @Test
    void communitySearchUsesTheNewDestinationThenCarriesItIntoTheNextFollowUp() throws Exception {
        when(model.complete(any())).thenReturn(new ChatModelProvider.Result("请参考帖子 [P1]。", false));
        Cookie reader = account("destination_switch_reader");
        String published = UUID.randomUUID().toString();
        var xianPost = postFields("城墙附近的面馆", null);
        xianPost.put("city", "西安");
        xianPost.put("province", "陕西");
        mvc.perform(write(put("/api/community/posts/{id}", published), reader, xianPost)).andExpect(status().isOk());

        var beijing = new AssistantController.Message("user", "北京的帖子推荐一下");
        var beijingReply = assistantReply(reader, beijing);
        assertThat(beijingReply.at("/search/posts/0/location").asText()).isEqualTo("北京");

        var xian = new AssistantController.Message("user", "西安的呢，根据这些帖子你有什么建议吗");
        var xianReply = assistantReply(reader, beijing, answerMessage(beijingReply), xian);
        assertThat(StreamSupport.stream(xianReply.at("/search/posts").spliterator(), false)
                .map(post -> post.path("id").asText()))
                .containsExactlyInAnyOrder("sw-terracotta", "sw-xianwall", "sw-wildgoose", published);

        var destinationAfterReference = new AssistantController.Message("user", "根据这些帖子，西安市有什么建议吗");
        var reorderedReply = assistantReply(reader, beijing, answerMessage(beijingReply), destinationAfterReference);
        assertThat(reorderedReply.at("/search/posts")).isEqualTo(xianReply.at("/search/posts"));

        var followUp = new AssistantController.Message("user", "这些帖子里哪里适合拍照？");
        var followUpReply = assistantReply(reader, beijing, answerMessage(beijingReply), xian, answerMessage(xianReply), followUp);
        assertThat(followUpReply.at("/search/posts")).isEqualTo(xianReply.at("/search/posts"));

        var noMatch = assistantReply(reader, beijing, answerMessage(beijingReply), xian, answerMessage(xianReply),
                new AssistantController.Message("user", "火星红砂谷的呢，根据这些帖子你有什么建议吗"));
        assertThat(noMatch.at("/search/communityStatus").asText()).isEqualTo("empty");
        assertThat(noMatch.at("/search/posts").isEmpty()).isTrue();

        var prompts = ArgumentCaptor.forClass(ChatModelProvider.Request.class);
        verify(model, times(4)).complete(prompts.capture());
        var xianPrompt = json.readTree(prompts.getAllValues().get(1).messages().getLast().content());
        assertThat(xianPrompt.path("priorTopic").asText()).isEmpty();
        assertThat(xianPrompt.path("evidence").toString()).contains("西安城墙").doesNotContain("北京");
    }

    private JsonNode assistantReply(Cookie reader, AssistantController.Message... messages) throws Exception {
        String body = mvc.perform(search(reader, messages)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(body);
    }

    private static AssistantController.Message answerMessage(JsonNode reply) {
        return new AssistantController.Message("assistant", reply.path("answer").asText());
    }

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
                .andExpect(jsonPath("$.posts[0].id").value(first)).andExpect(jsonPath("$.nextCursor").value(first));
        mvc.perform(get("/api/community/posts").param("limit", "1").param("after", first).cookie(reader))
                .andExpect(jsonPath("$.posts[0].id").value("ne-summer-palace"));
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
