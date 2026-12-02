package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Semaphore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
class CommunityWebSearch {
    record Source(String title, String url, String excerpt, String host, String publishedAt) {}
    record Result(String status, List<Source> sources) {}

    private static final URI ENDPOINT = URI.create("https://api.tavily.com/search");
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final Semaphore capacity = new Semaphore(3);
    private final ObjectMapper json;
    private final String key;

    CommunityWebSearch(ObjectMapper json, @Value("${ELSEWHERE_WEB_SEARCH_API_KEY:}") String key,
                       @Value("${TAVILY_API_KEY:}") String tavilyKey) {
        this.json = json;
        this.key = (key.isBlank() ? tavilyKey : key).strip();
    }

    Result search(String query) {
        if (key.isEmpty()) return new Result("not_configured", List.of());
        if (!capacity.tryAcquire()) return new Result("unavailable", List.of());
        try {
            var payload = Map.of("query", query.substring(0, Math.min(query.length(), 400)), "max_results", 5,
                    "search_depth", "basic", "include_answer", false, "include_raw_content", false,
                    "include_published_date", true);
            var request = HttpRequest.newBuilder(ENDPOINT).timeout(Duration.ofSeconds(8))
                    .header("Authorization", "Bearer " + key)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload))).build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200 || response.body().length() > 500_000) return new Result("unavailable", List.of());
            var rows = json.readTree(response.body()).path("results");
            if (!rows.isArray()) return new Result("unavailable", List.of());
            var sources = new LinkedHashMap<String, Source>();
            for (var row : rows) {
                String url = row.path("url").asText("");
                String host = publicHost(url);
                String title = CommunitySearchAssistant.excerpt(row.path("title").asText(""), 200);
                String excerpt = CommunitySearchAssistant.excerpt(row.path("content").asText(""), 750);
                if (host == null || title.isEmpty() || excerpt.isEmpty()) continue;
                String date = CommunitySearchAssistant.excerpt(row.path("published_date").asText(""), 90);
                sources.putIfAbsent(url, new Source(title, url, excerpt, host, date));
                if (sources.size() == 5) break;
            }
            if (sources.isEmpty() && !rows.isEmpty()) return new Result("unavailable", List.of());
            return new Result(sources.isEmpty() ? "empty" : "found", List.copyOf(sources.values()));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return new Result("unavailable", List.of());
        } catch (IOException ex) {
            return new Result("unavailable", List.of());
        } finally {
            capacity.release();
        }
    }

    static String publicHost(String url) {
        if (url.length() > 2048) return null;
        try {
            URI uri = URI.create(url);
            if (!("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))
                    || uri.getUserInfo() != null || uri.getHost() == null) return null;
            return uri.getHost();
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }
}
