package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PrivateAiClientTest {
    @Test
    void reportsTheClosedModelPortAsAnAiOutage() throws Exception {
        int port;
        try (var socket = new ServerSocket()) {
            socket.bind(new InetSocketAddress("127.0.0.1", 0));
            port = socket.getLocalPort();
        }
        var client = new PrivateAiClient(new ObjectMapper(), "http://127.0.0.1:" + port + "/v1/chat/completions",
                "test-token", "test-model");
        var request = new ChatModelProvider.Request(
                List.of(new ChatModelProvider.Message("user", "Plan a trip to Xiamen.")), true, 600, Duration.ofSeconds(5));
        assertThatThrownBy(() -> client.complete(request)).isInstanceOf(AiServiceOffline.class)
                .hasMessageContaining("GPU 实例未开机");
    }

    @Test
    void forwardsTheConversationAndReadsThePlannerReply() throws Exception {
        var json = new ObjectMapper();
        var requestBody = new AtomicReference<String>();
        var auth = new AtomicReference<String>();
        var upstream = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        upstream.createContext("/v1/chat/completions", exchange -> {
            try (exchange) {
                auth.set(exchange.getRequestHeaders().getFirst("Authorization"));
                requestBody.set(new String(exchange.getRequestBody().readAllBytes(), UTF_8));
                byte[] body = json.writeValueAsBytes(java.util.Map.of("choices", List.of(java.util.Map.of(
                        "message", java.util.Map.of("content", "{\"answer\":\"你计划在北京玩几天？\",\"plan\":null}"),
                        "finish_reason", "stop"))));
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        upstream.start();
        try {
            var client = new PrivateAiClient(json, "http://127.0.0.1:" + upstream.getAddress().getPort()
                    + "/v1/chat/completions", "test-token", "geo-test");
            var reply = client.complete(new ChatModelProvider.Request(
                    List.of(new ChatModelProvider.Message("user", "去北京规划一下呢")), true, 600, Duration.ofSeconds(10)));
            assertThat(auth.get()).isEqualTo("Bearer test-token");
            var body = json.readTree(requestBody.get());
            assertThat(body.path("model").asText()).isEqualTo("geo-test");
            assertThat(body.path("messages").get(0).path("content").asText()).isEqualTo("去北京规划一下呢");
            assertThat(json.readTree(reply.content()).path("plan").isNull()).isTrue();
            assertThat(reply.truncated()).isFalse();
        } finally {
            upstream.stop(0);
        }
    }
}
