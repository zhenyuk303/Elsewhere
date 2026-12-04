package com.elsewhere;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Semaphore;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class PrivateAiClient implements ChatModelProvider {
    private static final Set<String> LOOPBACK = Set.of("127.0.0.1", "localhost", "[::1]");
    private static final Duration PROBE_TIMEOUT = Duration.ofSeconds(2);
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final Semaphore capacity = new Semaphore(1);
    private final ObjectMapper json;
    private final URI endpoint;
    private final String apiKey;
    private final String model;

    PrivateAiClient(ObjectMapper json, String url, String apiKey, String model) {
        this.json = json;
        this.apiKey = apiKey.strip();
        this.model = model.strip();
        endpoint = url.isBlank() ? null : URI.create(url.strip());
        boolean loopback = endpoint != null && endpoint.getHost() != null
                && LOOPBACK.contains(endpoint.getHost().toLowerCase(Locale.ROOT));
        if (endpoint != null && (endpoint.getHost() == null || endpoint.getUserInfo() != null
                || endpoint.getQuery() != null || endpoint.getFragment() != null
                || !(endpoint.getScheme().equals("https") || (endpoint.getScheme().equals("http")
                && loopback)))) {
            throw new IllegalArgumentException("The private AI URL must use HTTPS or loopback HTTP.");
        }
        if (endpoint != null && this.model.isBlank()) {
            throw new IllegalArgumentException("The private AI model requires a model ID.");
        }
        if (endpoint != null && !loopback && this.apiKey.isBlank()) {
            throw new IllegalArgumentException("The remote private AI model requires an API key.");
        }
    }

    boolean enabled() {
        return endpoint != null;
    }

    boolean online() {
        if (!enabled()) return false;
        var path = endpoint.getRawPath();
        URI models;
        if (path.endsWith("/chat/completions")) {
            models = endpoint.resolve("../models");
        } else if (path.endsWith("/chat/completions/")) {
            models = endpoint.resolve("../../models");
        } else {
            return false;
        }
        try {
            var request = requestTo(models).timeout(PROBE_TIMEOUT).GET().build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
            try (var body = response.body()) {
                return response.statusCode() >= 200 && response.statusCode() < 300;
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return false;
        } catch (IOException | IllegalArgumentException ex) {
            return false;
        }
    }

    @Override
    public Result complete(Request request) {
        if (!capacity.tryAcquire()) {
            throw failure(HttpStatus.TOO_MANY_REQUESTS, "The AI model is busy. Try again shortly.");
        }
        try {
            var payload = Map.of("model", model, "messages", request.messages(), "max_tokens", request.maxTokens(),
                    "temperature", 0, "stream", false);
            var outgoing = requestTo(endpoint)
                    .header("Content-Type", "application/json")
                    .timeout(request.timeout())
                    .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload)))
                    .build();
            var response = http.send(outgoing, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 429) {
                throw failure(HttpStatus.TOO_MANY_REQUESTS, "The AI model is busy. Try again shortly.");
            }
            if (response.statusCode() == 502 || response.statusCode() == 503 || response.statusCode() == 504) {
                throw new AiServiceOffline();
            }
            if (response.statusCode() != 200) {
                throw failure(HttpStatus.BAD_GATEWAY, "The AI model rejected the request.");
            }
            var choice = json.readTree(response.body()).path("choices").path(0);
            boolean truncated = "length".equals(choice.path("finish_reason").asText());
            String content = choice.path("message").path("content").asText("").strip();
            if (content.isEmpty() && !truncated) {
                throw failure(HttpStatus.BAD_GATEWAY, "The AI model returned an empty reply.");
            }
            return new Result(content, truncated);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw failure(HttpStatus.SERVICE_UNAVAILABLE, "The AI model request was interrupted.");
        } catch (HttpConnectTimeoutException ex) {
            throw new AiServiceOffline();
        } catch (HttpTimeoutException ex) {
            throw failure(HttpStatus.GATEWAY_TIMEOUT, "The AI response timed out. Try again shortly.");
        } catch (JsonProcessingException ex) {
            throw failure(HttpStatus.BAD_GATEWAY, "Could not read the AI model response.");
        } catch (IOException ex) {
            throw new AiServiceOffline();
        } finally {
            capacity.release();
        }
    }

    private HttpRequest.Builder requestTo(URI uri) {
        var request = HttpRequest.newBuilder(uri);
        if (!apiKey.isBlank()) request.header("Authorization", "Bearer " + apiKey);
        return request;
    }

    private static ResponseStatusException failure(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
