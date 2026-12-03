package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.net.http.WebSocketHandshakeException;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;

import static com.elsewhere.ApiTestRequests.post;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.datasource.url=jdbc:h2:mem:direct-messages;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
        "spring.datasource.username=sa", "spring.datasource.password=", "spring.data.redis.port=1"
})
@AutoConfigureMockMvc
class DirectMessagesFlowTest {
    private static final String ROOT = "/api/community/direct";
    @LocalServerPort int port;
    @Autowired MockMvc mvc;
    @Autowired AuthService auth;
    @Autowired DirectMessages messages;
    @Autowired TransactionTemplate transaction;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;

    @Test
    void restrictsHistoryAndSocketPushesToParticipantsAndDoesNotRepeatRetries() throws Exception {
        var a = account();
        var b = account();
        var outsider = account();
        long peer = b.user().id();
        UUID client = UUID.randomUUID();
        var received = new SocketFrames();
        var unrelated = new SocketFrames();
        var receiver = connect(b, received);
        var third = connect(outsider, unrelated);
        try {
            Instant begin = Instant.now().minusSeconds(1);
            var reply = json.readTree(send(a, peer, client, "Hello from the database").andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsByteArray());
            String id = reply.path("id").asText();
            assertThat(Instant.parse(reply.path("sentAt").asText())).isBetween(begin, Instant.now().plusSeconds(1));
            var pushed = json.readTree(received.frames.poll(4, TimeUnit.SECONDS));
            assertThat(pushed.path("type").asText()).isEqualTo("message");
            assertThat(pushed.path("message")).isEqualTo(reply);
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM community_direct_messages WHERE seq=?", Integer.class, Long.parseLong(id)))
                    .isEqualTo(1);

            send(a, peer, client, "Hello from the database").andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id));
            send(a, peer, client, "Different text").andExpect(status().isConflict());
            send(a, outsider.user().id(), client, "Hello from the database").andExpect(status().isConflict());
            assertThat(received.frames.poll(300, TimeUnit.MILLISECONDS)).isNull();
            assertThat(unrelated.frames.poll(300, TimeUnit.MILLISECONDS)).isNull();
            mvc.perform(get(ROOT + "/{peer}/messages", peer).cookie(cookie(outsider)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.messages.length()").value(0));
            mvc.perform(get(ROOT + "/{peer}/messages", a.user().id()).cookie(cookie(b)).param("after", "0"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.messages.length()").value(1))
                    .andExpect(jsonPath("$.messages[0].id").value(id));
            mvc.perform(get(ROOT + "/{peer}/messages", a.user().id()).cookie(cookie(b)).param("after", id))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.messages.length()").value(0));
            mvc.perform(get(ROOT + "/{peer}/presence", peer).cookie(cookie(a)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("unknown"));

            transaction.executeWithoutResult(status -> {
                messages.send(a.user().id(), peer, new DirectMessages.Send(UUID.randomUUID(), "Rolled back"));
                status.setRollbackOnly();
            });
            assertThat(received.frames.poll(300, TimeUnit.MILLISECONDS)).isNull();
            assertThat(messages.history(a.user().id(), peer, null, null).messages()).hasSize(1);
        } finally {
            receiver.abort();
            third.abort();
        }
    }

    @Test
    void rejectsAnonymousSocketsCrossOriginSocketsAndEditorialRecipients() throws Exception {
        var actor = account();
        assertThatThrownBy(() -> builder(origin()).buildAsync(wsUrl(), new SocketFrames()).join())
                .hasCauseInstanceOf(WebSocketHandshakeException.class);
        assertThatThrownBy(() -> builder("https://other.invalid").header("Cookie", AuthController.COOKIE + "=" + actor.token())
                .buildAsync(wsUrl(), new SocketFrames()).join()).hasCauseInstanceOf(WebSocketHandshakeException.class);
        long artist = jdbc.queryForObject("SELECT MIN(user_id) FROM community_editorial_author_accounts", Long.class);
        send(actor, artist, UUID.randomUUID(), "A note").andExpect(status().isNotFound());
        mvc.perform(get(ROOT + "/{peer}/messages", artist).cookie(cookie(actor))).andExpect(status().isNotFound());
        mvc.perform(get(ROOT + "/{peer}/presence", artist).cookie(cookie(actor))).andExpect(status().isNotFound());
        mvc.perform(get(ROOT)).andExpect(status().isUnauthorized());
    }

    private AuthService.SignedIn account() {
        return auth.register("chat_" + UUID.randomUUID().toString().substring(0, 12), "Aa1!" + UUID.randomUUID(), null);
    }

    private Cookie cookie(AuthService.SignedIn user) { return new Cookie(AuthController.COOKIE, user.token()); }

    private ResultActions send(AuthService.SignedIn sender, long peer, UUID client, String text) throws Exception {
        return mvc.perform(post(ROOT + "/{peer}/messages", peer).cookie(cookie(sender)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("clientId", client, "text", text))));
    }

    private String origin() { return "http://127.0.0.1:" + port; }
    private URI wsUrl() { return URI.create("ws://127.0.0.1:" + port + "/api/community/realtime"); }
    private WebSocket.Builder builder(String origin) { return HttpClient.newHttpClient().newWebSocketBuilder().header("Origin", origin); }
    private WebSocket connect(AuthService.SignedIn user, SocketFrames listener) throws Exception {
        return builder(origin()).header("Cookie", AuthController.COOKIE + "=" + user.token())
                .buildAsync(wsUrl(), listener).get(4, TimeUnit.SECONDS);
    }

    private static final class SocketFrames implements WebSocket.Listener {
        final LinkedBlockingQueue<String> frames = new LinkedBlockingQueue<>();
        final StringBuilder pending = new StringBuilder();
        @Override public java.util.concurrent.CompletionStage<?> onText(WebSocket socket, CharSequence data, boolean last) {
            pending.append(data);
            if (last) {
                frames.add(pending.toString());
                pending.setLength(0);
            }
            socket.request(1);
            return null;
        }
    }
}
