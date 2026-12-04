package com.elsewhere;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
class AmapItinerary {
    record Point(double lng, double lat) {
        String parameter() { return String.format(Locale.ROOT, "%.6f,%.6f", lng, lat); }
    }
    record Stop(int order, String label, String name, Point position) {}
    record Leg(int from, int to, String mode, List<Point> path,
               @JsonInclude(JsonInclude.Include.NON_NULL) Integer distanceMeters,
               @JsonInclude(JsonInclude.Include.NON_NULL) Integer durationSeconds) {
        Leg(int from, int to, String mode, List<Point> path) { this(from, to, mode, path, null, null); }
    }
    record Day(int number, List<Stop> stops, List<Leg> legs) {}
    record Result(String status, List<Day> days, Point center) {
        Result(String status, List<Day> days) { this(status, days, null); }
    }
    record Place(String name, Point point) {}
    private record Route(List<Point> path, Integer distanceMeters, Integer durationSeconds) {}
    private record Cached<T>(T value, long expires) {}

    private static final Duration BUDGET = Duration.ofSeconds(28);
    private static final Duration EXTRA_DAY_BUDGET = Duration.ofSeconds(6);
    private static final long RETRY_DELAY = Duration.ofSeconds(1).toNanos();
    private static final long SPACING = TimeUnit.MILLISECONDS.toNanos(320);
    private static final Set<Integer> RETRYABLE_HTTP = Set.of(408, 429, 500, 502, 503, 504);
    private static final Set<String> RETRYABLE_AMAP = Set.of("10014", "10015", "10016", "10017", "10019", "10020", "10021", "10022", "10023");
    private static final Pattern COMPOUND = Pattern.compile("与|及|和(?=\\p{IsHan}{2})|、|/|\\s+(?:and|&)\\s+|[（(]", Pattern.CASE_INSENSITIVE);
    private static final Pattern LODGING_NAME = Pattern.compile("住宿|民宿|宾馆|酒店|旅馆|旅店|客栈|旅舍|招待所"
            + "|\\b(?:hotel|hostel|inn|motel|guesthouse|homestay|lodging|accommodation)\\b", Pattern.CASE_INSENSITIVE);
    private final HttpClient http;
    private final Semaphore capacity = new Semaphore(2);
    private final Map<String, Cached<Place>> positions = new LinkedHashMap<>();
    private final Map<String, Cached<Route>> routes = new LinkedHashMap<>();
    private final Map<String, Cached<Point>> centers = new LinkedHashMap<>();
    private long nextRequest;
    private final ObjectMapper json;
    private final String key;
    private final ChinaGeography geography;

    @Autowired
    AmapItinerary(ObjectMapper json, @Value("${AMAP_WEB_KEY:}") String key, ChinaGeography geography) {
        this(json, key, geography, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build());
    }

    AmapItinerary(ObjectMapper json, String key, ChinaGeography geography, HttpClient http) {
        this.json = json;
        this.key = key.strip();
        this.geography = geography;
        this.http = http;
    }

    Result map(AmapItineraryController.Request plan) {
        if (key.isEmpty()) return new Result("not_configured", List.of());
        var matches = geography.exactCities(plan.city(), plan.province());
        if (matches.size() > 1) {
            var hints = geography.exactCities(plan.mapCity(), plan.province());
            matches = matches.stream().filter(hints::contains).toList();
        }
        if (matches.size() != 1) return new Result("unsupported", List.of());
        var city = matches.getFirst();
        if (!capacity.tryAcquire()) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Map routes are busy. Try again shortly.");

        var result = new ArrayList<Day>();
        var budget = BUDGET.plus(EXTRA_DAY_BUDGET.multipliedBy(plan.days().size() - 1L));
        long deadline = System.nanoTime() + budget.toNanos();
        boolean partial = false;
        try {
            for (var day : plan.days()) {
                var stops = new ArrayList<Stop>();
                var legs = new ArrayList<Leg>();
                for (var input : day.stops()) {
                    var place = withinCity(city, input.query(), deadline);
                    if (place == null) partial = true;
                    stops.add(new Stop(stops.size() + 1, input.label(),
                            place == null ? null : place.name, place == null ? null : place.point));
                }
                Stop previous = null;
                for (var to : stops) {
                    if (to.position == null) continue;
                    var from = previous;
                    previous = to;
                    if (from == null || from.position.equals(to.position)) continue;
                    String mode = separationKm(from.position, to.position) <= 3.0 ? "walking" : "driving";
                    var route = directions(from.position, to.position, mode, deadline);
                    if (route.path().isEmpty()) partial = true;
                    else legs.add(new Leg(from.order(), to.order(), mode, route.path(), route.distanceMeters(), route.durationSeconds()));
                }
                result.add(new Day(result.size() + 1, stops, legs));
            }
            boolean hasMarkers = result.stream().flatMap(day -> day.stops().stream()).anyMatch(stop -> stop.position() != null);
            if (!hasMarkers) return new Result("unresolved", result, cityCenter(city, deadline));
            return new Result(partial ? "partial" : "ready", result);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } finally {
            capacity.release();
        }
    }

    private Place withinCity(ChinaGeography.City city, String input, long deadline) throws InterruptedException {
        String query = input.strip();
        if (query.length() > 80) query = query.substring(0, 80);
        String cacheKey = city.adcode() + "|" + query;
        Place cached = cached(positions, cacheKey);
        if (cached != null) return cached;
        Place place = findPlace(city, query, deadline);
        if (place == null) {
            String[] parts = COMPOUND.split(query, 2);
            if (parts.length > 1 && parts[0].strip().length() >= 2) place = findPlace(city, parts[0].strip(), deadline);
        }
        if (place != null) remember(positions, cacheKey, place);
        return place;
    }

    private Place findPlace(ChinaGeography.City city, String query, long deadline) throws InterruptedException {
        var pois = get("/v5/place/text", Map.of("keywords", query, "region", city.adcode(), "city_limit", "true", "page_size", "5"),
                deadline).path("pois");
        return selectPlace(city, query, pois);
    }

    static Place selectPlace(ChinaGeography.City city, String query, JsonNode pois) {
        Place closest = null;
        String target = comparable(query);
        boolean lodgingRequested = LODGING_NAME.matcher(query).find();
        for (var poi : pois) {
            if (!belongsTo(city, poi)) continue;
            String name = poi.path("name").asText("");
            String candidate = comparable(name);
            Point position = readPoint(poi.path("location").asText(""));
            if (candidate.isEmpty() || position == null) continue;
            if (candidate.equals(target)) return new Place(name, position);
            if (closest == null && sameName(target, candidate) && (lodgingRequested || !isLodging(poi, name))) {
                closest = new Place(name, position);
            }
        }
        return closest;
    }

    private Route directions(Point from, Point to, String mode, long deadline) throws InterruptedException {
        String cacheKey = mode + ':' + from.parameter() + ':' + to.parameter();
        var cached = cached(routes, cacheKey);
        if (cached != null) return cached;
        var response = get("/v5/direction/" + mode,
                Map.of("origin", from.parameter(), "destination", to.parameter(), "show_fields", "cost,polyline"), deadline);
        var first = firstPath(response);
        var route = new Route(readPolyline(first), positiveInteger(first.path("distance")),
                positiveInteger(first.path("cost").path("duration")));
        if (!route.path().isEmpty()) remember(routes, cacheKey, route);
        return route;
    }

    private Point cityCenter(ChinaGeography.City city, long deadline) throws InterruptedException {
        var cached = cached(centers, city.adcode());
        if (cached != null) return cached;
        var response = get("/v3/config/district", Map.of("keywords", city.adcode(), "subdistrict", "0"), deadline);
        for (var district : response.path("districts")) {
            if (!city.adcode().equals(district.path("adcode").asText(""))) continue;
            var point = readPoint(district.path("center").asText(""));
            if (point != null) remember(centers, city.adcode(), point);
            return point;
        }
        return null;
    }

    private JsonNode get(String path, Map<String, String> arguments, long deadline) throws InterruptedException {
        var params = new StringBuilder("key=").append(encode(key));
        arguments.forEach((name, value) -> params.append('&').append(name).append('=').append(encode(value)));
        URI uri = URI.create("https://restapi.amap.com" + path + "?" + params);
        var first = fetchAmapResponse(uri, deadline);
        if (first != null) return first;
        if (deadline - System.nanoTime() <= RETRY_DELAY) return json.missingNode();
        TimeUnit.NANOSECONDS.sleep(RETRY_DELAY);
        var second = fetchAmapResponse(uri, deadline);
        return second == null ? json.missingNode() : second;
    }

    // A null response denotes a transient failure. A missing node means the provider has no usable result.
    private JsonNode fetchAmapResponse(URI uri, long deadline) throws InterruptedException {
        long delay = reserveDelay(deadline);
        if (delay < 0) return json.missingNode();
        if (delay > 0) TimeUnit.NANOSECONDS.sleep(delay);
        long remaining = deadline - System.nanoTime();
        if (remaining <= 0) return json.missingNode();
        try {
            var request = HttpRequest.newBuilder(uri)
                    .timeout(Duration.ofNanos(Math.min(remaining, Duration.ofSeconds(5).toNanos()))).GET().build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (RETRYABLE_HTTP.contains(response.statusCode())) return null;
            if (response.statusCode() != 200 || response.body().length() > 1_000_000) return json.missingNode();
            var result = json.readTree(response.body());
            if (result == null) return json.missingNode();
            if ("1".equals(result.path("status").asText())) return result;
            String code = result.path("infocode").asText();
            if (RETRYABLE_AMAP.contains(code)) return null;
            if (List.of("10001", "10002", "10003", "10004", "10005", "10009", "10013").contains(code)) {
                throw unavailable();
            }
            return json.missingNode();
        } catch (IOException ex) {
            return null;
        }
    }

    static List<Point> readPath(JsonNode response) {
        return readPolyline(firstPath(response));
    }

    private static JsonNode firstPath(JsonNode response) {
        return response.path("route").path("paths").path(0);
    }

    private static List<Point> readPolyline(JsonNode path) {
        var points = new ArrayList<Point>();
        for (var step : path.path("steps")) {
            for (String coordinate : step.path("polyline").asText("").split(";")) {
                Point point = readPoint(coordinate);
                if (point != null && (points.isEmpty() || !point.equals(points.getLast()))) points.add(point);
            }
        }
        if (points.size() < 2) return List.of();
        int stride = Math.max(1, (points.size() - 1) / 1499 + 1);
        if (stride == 1) return points;
        var reduced = new ArrayList<Point>();
        for (int i = 0; i < points.size() - 1; i += stride) reduced.add(points.get(i));
        reduced.add(points.getLast());
        return reduced;
    }

    private static Integer positiveInteger(JsonNode value) {
        if (!value.isIntegralNumber() && !value.isTextual()) return null;
        try {
            int number = Integer.parseInt(value.asText());
            return number > 0 ? number : null;
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private static Point readPoint(String text) {
        String[] parts = text.split(",", -1);
        if (parts.length != 2) return null;
        try {
            double lng = Double.parseDouble(parts[0]);
            double lat = Double.parseDouble(parts[1]);
            return Math.abs(lng) <= 180 && Math.abs(lat) <= 90 ? new Point(lng, lat) : null;
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private synchronized long reserveDelay(long deadline) {
        long now = System.nanoTime();
        long delay = Math.max(0, nextRequest - now);
        if (now + delay >= deadline) return -1;
        nextRequest = now + delay + SPACING;
        return delay;
    }

    private synchronized <T> T cached(Map<String, Cached<T>> cache, String id) {
        var item = cache.get(id);
        return item != null && item.expires() > System.nanoTime() ? item.value() : null;
    }

    private synchronized <T> void remember(Map<String, Cached<T>> cache, String id, T value) {
        if (cache.size() >= 300 && !cache.containsKey(id)) cache.remove(cache.keySet().iterator().next());
        cache.put(id, new Cached<>(value, System.nanoTime() + Duration.ofMinutes(10).toNanos()));
    }

    private static String comparable(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]", "");
    }

    private static boolean sameName(String first, String second) {
        return first.length() >= 2 && (second.startsWith(first) || second.endsWith(first));
    }

    private static boolean isLodging(JsonNode poi, String name) {
        return poi.path("typecode").asText("").startsWith("10")
                || LODGING_NAME.matcher(poi.path("type").asText("")).find()
                || LODGING_NAME.matcher(name).find();
    }

    private static boolean belongsTo(ChinaGeography.City city, JsonNode poi) {
        return city.contains(poi.path("adcode").asText(""));
    }

    private static double separationKm(Point from, Point to) {
        double latitude = (from.lat + to.lat) / 2;
        return 111.2 * Math.hypot(from.lat - to.lat, Math.cos(Math.toRadians(latitude)) * (from.lng - to.lng));
    }

    private static String encode(String value) { return URLEncoder.encode(value, StandardCharsets.UTF_8); }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Amap route services are temporarily unavailable. Try again shortly.");
    }
}
