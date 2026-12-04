package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

class PrivateAiClientTest {
    @Test
    void marksAProbeOfflineWhenTheProviderDoesNotSendHeaders() throws Exception {
        var received = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var upstream = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        upstream.createContext("/v1/models", exchange -> {
            try (exchange) {
                received.countDown();
                if (release.await(10, TimeUnit.SECONDS)) exchange.sendResponseHeaders(200, -1);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            }
        });
        upstream.start();
        try {
            var client = new PrivateAiClient(new ObjectMapper(), "http://127.0.0.1:" + upstream.getAddress().getPort()
                    + "/v1/chat/completions", "probe-token", "test-model");
            assertTimeoutPreemptively(Duration.ofSeconds(4), () -> assertThat(client.online()).isFalse());
            assertThat(received.getCount()).isZero();
        } finally {
            release.countDown();
            upstream.stop(0);
        }
    }

    @Test
    void sendsKeylessLoopbackCompletionWithoutAuthorization() throws Exception {
        var receivedAuthorization = new AtomicReference<String>("request not received");
        var probeAuthorization = new AtomicReference<String>("request not received");
        var upstream = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        upstream.createContext("/v1/models", exchange -> {
            try (exchange) {
                probeAuthorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
                exchange.sendResponseHeaders(200, -1);
            }
        });
        upstream.createContext("/v1/chat/completions", exchange -> {
            try (exchange) {
                receivedAuthorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
                byte[] body = """
                        {"choices":[{"message":{"content":"Try the lake."},"finish_reason":"stop"}]}
                        """.getBytes(UTF_8);
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        upstream.start();
        try {
            var client = new PrivateAiClient(new ObjectMapper(), "http://127.0.0.1:" + upstream.getAddress().getPort()
                    + "/v1/chat/completions", " ", "test-model");
            assertThat(client.online()).isTrue();
            assertThat(probeAuthorization.get()).isNull();
            var reply = client.complete(new ChatModelProvider.Request(
                    List.of(new ChatModelProvider.Message("user", "Where should I go?")), true, 600, Duration.ofSeconds(5)));
            assertThat(reply.content()).isEqualTo("Try the lake.");
            assertThat(receivedAuthorization.get()).isNull();
        } finally {
            upstream.stop(0);
        }
    }

    @Test
    void stillRequiresCredentialsForRemotePrivateModel() {
        assertThatThrownBy(() -> new PrivateAiClient(new ObjectMapper(),
                "https://provider.example/v1/chat/completions", "", "test-model"))
                .isInstanceOf(IllegalArgumentException.class);
    }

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
