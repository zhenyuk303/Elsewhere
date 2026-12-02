package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
class AmapController {
    private static final Map<String, String> MAP_ENDPOINTS = Map.of(
            "/v3/log/init", "restapi.amap.com",
            "/v4/map/styles", "webapi.amap.com",
            "/v4/map/styles2", "webapi.amap.com");
    private static final int MAX_RESPONSE_BYTES = 1_048_576;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final ObjectMapper json;
    private final AuthService auth;
    private final String key;
    private final String securityCode;

    AmapController(ObjectMapper json, AuthService auth,
                   @Value("${AMAP_JS_KEY:${VITE_AMAP_KEY:}}") String key,
                   @Value("${AMAP_SECURITY_JS_CODE:${AMAP_JS_SECURITY_CODE:}}") String securityCode) {
        this.json = json;
        this.auth = auth;
        this.key = key.strip();
        this.securityCode = securityCode.strip();
    }

    @GetMapping("/api/amap/config")
    Map<String, String> config(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        auth.requireUser(token);
        requireConfiguration();
        return Map.of("key", key);
    }

    @GetMapping("/_AMapService/{*path}")
    ResponseEntity<String> forward(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                   @PathVariable String path, HttpServletRequest request) {
        auth.requireUser(token);
        requireConfiguration();
        Map<String, String[]> parameters = request.getParameterMap();
        URI upstream = target(path, parameters, key, securityCode);
        String callback = request.getParameter("callback");
        var builder = HttpRequest.newBuilder(upstream).timeout(Duration.ofSeconds(10)).GET();
        String referer = sameOriginReferer(request);
        if (referer != null) builder.header("Referer", referer);

        try {
            var response = http.send(builder.build(), HttpResponse.BodyHandlers.ofInputStream());
            try (var input = response.body()) {
                if (response.statusCode() != 200) throw providerFailure();
                byte[] payload = input.readNBytes(MAX_RESPONSE_BYTES + 1);
                if (payload.length > MAX_RESPONSE_BYTES) throw providerFailure();
                String text = new String(payload, StandardCharsets.UTF_8).strip();
                if (text.contains(securityCode)) throw providerFailure();
                String data = checkedBody(text, callback);
                var type = callback == null ? MediaType.APPLICATION_JSON : MediaType.parseMediaType("application/javascript");
                return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(type).body(data);
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw providerFailure();
        } catch (IOException ex) {
            throw providerFailure();
        }
    }

    private String checkedBody(String text, String callback) throws IOException {
        if (callback != null) {
            String prefix = callback + "(";
            if (text.startsWith("/**/")) text = text.substring(4).strip();
            if (text.endsWith(";")) text = text.substring(0, text.length() - 1).stripTrailing();
            if (!text.startsWith(prefix) || !text.endsWith(")")) throw providerFailure();
            text = text.substring(prefix.length(), text.length() - 1);
        }
        var node = json.reader().with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(text);
        if (node == null || (!node.isObject() && !node.isArray())) throw providerFailure();
        String value = json.writeValueAsString(node);
        if (value.contains(securityCode)) throw providerFailure();
        return callback == null ? value : callback + "(" + value + ");";
    }

    static URI target(String path, Map<String, String[]> incoming, String key, String securityCode) {
        String host = MAP_ENDPOINTS.get(path);
        if (host == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unsupported map request.");
        var pairs = new ArrayList<String>();
        var reserved = java.util.Set.of("key", "jscode", "sig");
        if (incoming.size() > 24) throw invalid();
        incoming.forEach((name, values) -> {
            if (!name.matches("[A-Za-z_][A-Za-z0-9_-]{0,39}") || values.length != 1 || values[0].length() > 400) throw invalid();
            if ("key".equals(name) && key.equals(values[0])) return;
            if (reserved.contains(name.toLowerCase(java.util.Locale.ROOT))) throw invalid();
            if ("callback".equals(name) && !values[0].matches("[A-Za-z_$][A-Za-z0-9_$]{0,95}")) throw invalid();
            pairs.add(name + "=" + encode(values[0]));
        });
        pairs.add("key=" + encode(key));
        pairs.add("jscode=" + encode(securityCode));
        return URI.create("https://" + host + path + "?" + String.join("&", pairs));
    }

    private static String sameOriginReferer(HttpServletRequest request) {
        String value = request.getHeader("Referer");
        if (value == null || value.length() > 512) return null;
        try {
            URI uri = URI.create(value);
            if (uri.getUserInfo() != null || !("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))
                    || !request.getServerName().equalsIgnoreCase(uri.getHost())) return null;
            return uri.getScheme() + "://" + uri.getRawAuthority() + "/";
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    private void requireConfiguration() {
        if (key.isEmpty() || securityCode.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "The map is not configured.");
        }
    }

    private static String encode(String value) { return URLEncoder.encode(value, StandardCharsets.UTF_8); }
    private static ResponseStatusException invalid() { return new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid map request."); }
    private static ResponseStatusException providerFailure() {
        return new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The map provider is temporarily unavailable.");
    }
}
