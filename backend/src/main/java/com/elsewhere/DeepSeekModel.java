package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Semaphore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
class DeepSeekModel implements ChatModelProvider {
    private static final URI CHAT_URL = URI.create("https://api.deepseek.com/chat/completions");
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final ObjectMapper json;
    private final String apiKey;
    private final String model;
    private final Semaphore capacity = new Semaphore(3);

    DeepSeekModel(ObjectMapper json, @Value("${DEEPSEEK_ELSE_API_KEY:}") String apiKey,
                  @Value("${ELSEWHERE_DEEPSEEK_MODEL:deepseek-flash}") String model) {
        this.json = json;
        this.apiKey = apiKey.strip();
        this.model = model;
    }

    @Override
    public Result complete(Request request) {
        if (apiKey.isEmpty()) throw failure(HttpStatus.SERVICE_UNAVAILABLE, "The AI assistant is not configured.");
        if (!capacity.tryAcquire()) throw failure(HttpStatus.TOO_MANY_REQUESTS, "The AI assistant is busy. Try again shortly.");
        try {
            var payload = new HashMap<String, Object>(Map.of(
                    "model", model, "messages", request.messages(), "max_tokens", request.maxTokens(),
                    "thinking", Map.of("type", "disabled"), "stream", false));
            if (request.jsonOutput()) payload.put("response_format", Map.of("type", "json_object"));
            var outgoing = HttpRequest.newBuilder(CHAT_URL)
                    .header("Authorization", "Bearer " + apiKey)
                    .header("Content-Type", "application/json")
                    .timeout(request.timeout())
                    .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload)))
                    .build();
            var response = http.send(outgoing, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 429) throw failure(HttpStatus.TOO_MANY_REQUESTS, "The AI provider is busy. Try again shortly.");
            if (response.statusCode() == 402) throw failure(HttpStatus.SERVICE_UNAVAILABLE, "The AI provider has no available balance.");
            if (response.statusCode() == 401 || response.statusCode() == 403) {
                throw failure(HttpStatus.BAD_GATEWAY, "The AI provider rejected the configured credentials.");
            }
            if (response.statusCode() != 200) throw failure(HttpStatus.BAD_GATEWAY, "The AI provider is temporarily unavailable.");
            var choice = json.readTree(response.body()).path("choices").path(0);
            String text = choice.path("message").path("content").asText("").strip();
            boolean truncated = choice.path("finish_reason").asText().equals("length");
            if (text.isEmpty() && !truncated) throw failure(HttpStatus.BAD_GATEWAY, "The AI provider returned an empty reply. Try again.");
            return new Result(text, truncated);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw failure(HttpStatus.SERVICE_UNAVAILABLE, "The AI request was interrupted. Try again.");
        } catch (IOException ex) {
            throw failure(HttpStatus.BAD_GATEWAY, "Could not reach the AI provider. Try again.");
        } finally {
            capacity.release();
        }
    }

    private static ResponseStatusException failure(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
