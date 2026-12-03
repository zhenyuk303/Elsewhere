package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

import static com.elsewhere.ApiTestRequests.post;
import static com.elsewhere.ApiTestRequests.put;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:accountprofile;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
        "spring.datasource.username=sa", "spring.datasource.password=", "elsewhere.demo.enabled=false"
})
@AutoConfigureMockMvc
@Transactional
class AccountProfileFlowTest {
    @Autowired MockMvc mvc;
    @Autowired AuthService auth;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;

    @Test
    void countsOnlyTheSignedInAccountsVisibleRecordsAndCommunityActivity() throws Exception {
        Cookie owner = account("profile_owner");
        Cookie other = account("profile_other");
        long ownerId = auth.requireUser(owner.getValue()).id();
        long otherId = auth.requireUser(other.getValue()).id();
        Timestamp now = Timestamp.from(Instant.now());
        jdbc.update("""
                INSERT INTO footprints(id,user_id,province,city,note,themes,image_path,created_at,updated_at)
                VALUES (?,?,'Anhui','','','','/images/carousel/%E5%AE%89%E5%BE%BD.webp',?,?)
                """, "seed:" + ownerId + ":Anhui", ownerId, now, now);
        String png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1sAAAAASUVORK5CYII=";
        mvc.perform(write(post("/api/footprints"), owner, Map.of("province", "Anhui", "city", "Hefei", "date", "",
                "note", "My upload", "themes", List.of(), "image", Map.of("src", png)))).andExpect(status().isCreated());
        mvc.perform(write(put("/api/guides/owner-guide"), owner, guide("published"))).andExpect(status().isOk());
        mvc.perform(write(put("/api/guides/owner-draft"), owner, guide("draft"))).andExpect(status().isOk());
        String ownerPost = UUID.randomUUID().toString();
        String otherPost = UUID.randomUUID().toString();
        Map<String, Object> postFields = Map.of("title", "Post", "body", "A walk", "city", "", "province", "", "photos", List.of());
        mvc.perform(write(put("/api/community/posts/{id}", ownerPost), owner, postFields)).andExpect(status().isOk());
        mvc.perform(write(put("/api/community/posts/{id}", otherPost), other, postFields)).andExpect(status().isOk());
        mvc.perform(write(put("/api/community/drafts/{id}", UUID.randomUUID()), owner, postFields)).andExpect(status().isOk());
        mvc.perform(put("/api/community/posts/{id}/like", ownerPost).cookie(other)).andExpect(status().isNoContent());
        mvc.perform(put("/api/community/posts/{id}/like", otherPost).cookie(owner)).andExpect(status().isNoContent());
        mvc.perform(put("/api/community/posts/ne-summer-palace/like").cookie(owner)).andExpect(status().isNoContent());
        mvc.perform(put("/api/community/following/{id}", ownerId).cookie(other)).andExpect(status().isNoContent());
        mvc.perform(put("/api/community/following/{id}", otherId).cookie(owner)).andExpect(status().isNoContent());
        mvc.perform(put("/api/community/following/{id}", "sample:阿榆").cookie(owner)).andExpect(status().isNoContent());

        mvc.perform(get("/api/profile")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/profile").cookie(owner)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.username").value("profile_owner"))
                .andExpect(jsonPath("$.stats.footprints").value(1)).andExpect(jsonPath("$.stats.guides").value(1))
                .andExpect(jsonPath("$.stats.posts").value(1)).andExpect(jsonPath("$.stats.likesGiven").value(2))
                .andExpect(jsonPath("$.stats.followers").value(1)).andExpect(jsonPath("$.stats.following").value(2))
                .andExpect(jsonPath("$.stats.likesReceived").value(1));
        mvc.perform(get("/api/profile").cookie(other)).andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("profile_other"))
                .andExpect(jsonPath("$.stats.footprints").value(0)).andExpect(jsonPath("$.stats.guides").value(0))
                .andExpect(jsonPath("$.stats.posts").value(1)).andExpect(jsonPath("$.stats.likesGiven").value(1))
                .andExpect(jsonPath("$.stats.following").value(1));
    }

    @Test
    void changesTheLoginNameWithoutMovingDataOrInvalidatingTheCurrentSession() throws Exception {
        String password = "Aa1!" + UUID.randomUUID();
        var existing = auth.register("old_profile", password, null);
        Cookie owner = new Cookie(AuthController.COOKIE, existing.token());
        Cookie other = account("taken_profile");
        long ownerId = existing.user().id();
        String avatarPath = uploadAvatar(owner, jpeg(32, 32));
        mvc.perform(write(put("/api/guides/rename-guide"), owner, guide("published"))).andExpect(status().isOk());

        mvc.perform(put("/api/profile/username").contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"New.Traveler_2\"}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(write(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/profile/username"),
                owner, Map.of("username", "New.Traveler_2"))).andExpect(status().isForbidden());
        mvc.perform(write(put("/api/profile/username"), owner, Map.of("username", "bad name")))
                .andExpect(status().isBadRequest());
        mvc.perform(write(put("/api/profile/username"), owner, Map.of("username", "TAKEN_Profile")))
                .andExpect(status().isConflict());
        mvc.perform(get("/api/auth/me").cookie(owner)).andExpect(jsonPath("$.username").value("old_profile"));

        mvc.perform(write(put("/api/profile/username"), owner, Map.of("username", "  New.Traveler_2  ")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(ownerId))
                .andExpect(jsonPath("$.username").value("New.Traveler_2"));
        mvc.perform(get("/api/auth/me").cookie(owner)).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(ownerId)).andExpect(jsonPath("$.username").value("New.Traveler_2"));
        mvc.perform(get("/api/profile").cookie(owner)).andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").value(avatarPath)).andExpect(jsonPath("$.stats.guides").value(1));
        mvc.perform(get("/api/auth/me").cookie(other)).andExpect(jsonPath("$.username").value("taken_profile"));
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("username", "NEW.TRAVELER_2", "password", password))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(ownerId));
    }

    @Test
    void restoresTheSavedAvatarOnLoginAndSessionLookup() throws Exception {
        String username = "saved_avatar_owner";
        String password = "Aa1!" + UUID.randomUUID();
        Cookie owner = new Cookie(AuthController.COOKIE, auth.register(username, password, null).token());
        Cookie other = account("saved_avatar_other");
        byte[] image = jpeg(32, 32);
        String avatarPath = uploadAvatar(owner, image);

        mvc.perform(post("/api/auth/logout").cookie(owner)).andExpect(status().isNoContent());
        mvc.perform(get("/api/auth/me").cookie(owner)).andExpect(status().isUnauthorized());

        var login = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsBytes(Map.of("username", username, "password", password))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.avatarUrl").value(avatarPath)).andReturn();
        Cookie restored = login.getResponse().getCookie(AuthController.COOKIE);
        mvc.perform(get("/api/auth/me").cookie(restored)).andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").value(avatarPath));
        mvc.perform(get(avatarPath).cookie(restored)).andExpect(status().isOk()).andExpect(content().bytes(image));
        mvc.perform(get("/api/auth/me").cookie(other)).andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").doesNotHaveJsonPath());
        mvc.perform(get(avatarPath).cookie(other)).andExpect(status().isNotFound());
    }

    @Test
    void replacesOnlyTheOwnersAvatarAndRejectsInvalidImages() throws Exception {
        Cookie owner = account("avatar_owner");
        Cookie other = account("avatar_other");
        byte[] first = jpeg(32, 32);
        byte[] second = jpeg(64, 64);
        mvc.perform(get("/api/profile/avatar").cookie(owner)).andExpect(status().isNotFound());
        mvc.perform(put("/api/profile/avatar").contentType(MediaType.IMAGE_JPEG).content(first))
                .andExpect(status().isUnauthorized());
        String firstPath = uploadAvatar(owner, first);
        mvc.perform(get(firstPath).cookie(owner)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(content().contentType(MediaType.IMAGE_JPEG)).andExpect(content().bytes(first));
        mvc.perform(get(firstPath).cookie(other)).andExpect(status().isNotFound());
        mvc.perform(get(firstPath)).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/profile/avatar").cookie(owner).contentType(MediaType.IMAGE_JPEG).content(new byte[]{1, 2, 3}))
                .andExpect(status().isBadRequest());
        mvc.perform(put("/api/profile/avatar").cookie(owner).contentType(MediaType.IMAGE_JPEG).content(jpeg(513, 32)))
                .andExpect(status().isBadRequest());
        mvc.perform(put("/api/profile/avatar").cookie(owner).contentType(MediaType.IMAGE_JPEG).content(new byte[262145]))
                .andExpect(status().isPayloadTooLarge());
        mvc.perform(get("/api/profile").cookie(owner)).andExpect(jsonPath("$.avatarUrl").value(firstPath));

        String secondPath = uploadAvatar(owner, second);
        assertThat(secondPath).isNotEqualTo(firstPath);
        mvc.perform(get("/api/profile").cookie(owner)).andExpect(jsonPath("$.avatarUrl").value(secondPath));
        mvc.perform(get(secondPath).cookie(owner)).andExpect(content().bytes(second));
        mvc.perform(get("/api/profile").cookie(other)).andExpect(jsonPath("$.avatarUrl").isEmpty());
    }

    private Cookie account(String name) {
        return new Cookie(AuthController.COOKIE, auth.register(name, "Aa1!" + UUID.randomUUID(), null).token());
    }

    private MockHttpServletRequestBuilder write(MockHttpServletRequestBuilder request, Cookie owner, Object body) throws Exception {
        return request.cookie(owner).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(body));
    }

    private Map<String, Object> guide(String status) {
        return Map.of("title", "Hefei weekend", "province", "Anhui", "place", "Hefei", "body", "Three ideas",
                "status", status, "photos", List.of());
    }

    private String uploadAvatar(Cookie owner, byte[] jpeg) throws Exception {
        var result = mvc.perform(put("/api/profile/avatar").cookie(owner).contentType(MediaType.IMAGE_JPEG).content(jpeg))
                .andExpect(status().isOk()).andReturn();
        String path = json.readTree(result.getResponse().getContentAsString()).get("avatarUrl").asText();
        assertThat(path).startsWith("/api/profile/avatar?v=");
        return path;
    }

    private byte[] jpeg(int width, int height) throws Exception {
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), "JPEG", bytes);
        return bytes.toByteArray();
    }
}
