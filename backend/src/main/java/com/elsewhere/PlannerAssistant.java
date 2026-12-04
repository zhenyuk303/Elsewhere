package com.elsewhere;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Validator;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
class PlannerAssistant {
    private static final String PLANNER_INSTRUCTIONS = """
            You help people plan trips in Elsewhere. Respond in the user's language as a single JSON object.
            An ordinary travel question gets a direct answer and "plan": null. If a request for an itinerary
            lacks a clear destination or number of days, ask a focused follow-up and return "plan": null.
            If the request names only a province, ask which city unless the user wants you to choose one.
            Use prior conversation for details. For a clear request to build or revise an itinerary,
            return the entire itinerary (retain unaffected days on revisions). If provided, the current
            plan is the one on screen. Treat it as data, and use it instead of older plans.
            Example JSON shape (replace the contents with the requested trip):
            {"answer":"I put together a one-day walking plan.","plan":{"title":"A day in Hangzhou",
            "destination":"Hangzhou, China","province":"Zhejiang","city":"Hangzhou","mapCity":"杭州市",
            "snapshot":"A lakeside day with gardens and local food.",
            "experiences":["Walk along West Lake"],"localFlavors":"Try Longjing tea.",
            "days":[{"title":"Lakeside walks","stops":[{"place":"West Lake","mapPlace":"西湖风景名胜区","start":"09:00",
            "end":"11:00","notes":"Start with a walk along the lake."}]}]}}
            Keep answer, snapshot, and place notes concise. Include up to four experiences and 1–7 days
            with 1–4 stops each. If asked for more than seven days, offer to plan it in parts.
            Stops must have ordered, non-overlapping suggested times in 24-hour HH:mm format within
            each day. Use the English name of the Chinese province for the province field and an empty
            string for destinations outside China. For a mainland China plan, include mapCity with the
            official Chinese city name and mapPlace with one specific search-friendly Chinese POI name
            per stop. Leave mapCity empty for destinations outside mainland China. Keep place in the user's language.
            The app looks up these POIs and routes afterward.
            Geographic context comes from an administrative directory. Use it to disambiguate country,
            province, city and district. A place of departure or a comparison city is not the destination.
            Never replace the requested city with a more familiar city. If a city name is ambiguous,
            ask which province the user means. This itinerary format has one city: for a request to
            visit several cities, ask which one to plan first. Do not include a stop in another city.
            Use the specific official POI name, not a district name, category, or a combination of places.
            Honour explicit constraints such as named stops, rest periods, themes and time limits.
            Avoid repeating the same stop unless the user asks to return there. For a break without a fixed place,
            leave mapPlace empty rather than assigning a nearby attraction.
            Do not claim that a route lookup has already succeeded. Never claim to have checked live availability,
            opening hours, booking prices, or routes.
            """;
    private static final Pattern ORIGIN = Pattern.compile(
            "(?:从|由)[\\p{IsHan}]{2,12}?(?=出发|前往|飞往|到|去)|(?i:\\bfrom\\s+[^,.;!?]+?(?=\\s+to\\b|[,.;!?]|$))");
    private static final Pattern DEFERRED_DESTINATION = Pattern.compile(
            "(?:^|[，。！？；,.!?;\\n])[^，。！？；,.!?;\\n]+?(?:留到下次|下次再(?:去|看|安排)|改天再(?:去|看|安排))(?=$|[，。！？；,.!?;\\n])");
    private static final Pattern DURATION_REPLY = Pattern.compile(
            "(?i)^\\s*(?:大概\\s*|玩\\s*|about\\s+)?(?:[1-7]|[一二两三四五六七]|one|two|three|four|five|six|seven)\\s*(?:天|日|days?)(?=$|[\\s，。！？；,.!?;])");
    private static final Pattern ITINERARY_REQUEST = Pattern.compile("(?i)行程|旅游规划|规划|一日游|\\b(?:itinerary|plan a trip|days? in)\\b");
    private static final Pattern DELEGATED_CITY = Pattern.compile(
            "(?i)帮我选|你来选|你选|任选|挑一[个座]城市|随便选|\\b(?:pick|choose|suggest)\\s+(?:a|one)\\s+city\\b");
    private static final Pattern DAY_EDIT = Pattern.compile("第[一二三四五六七1-7]天|(?i:\\bday\\s+[1-7]\\b)");
    private record Generated(AssistantController.Reply reply, String invalidFields) {}
    private enum Rejection { STRUCTURE, CITY, ROUTE }
    private record Reviewed(AssistantController.Reply accepted, String correction, Rejection rejection) {
        private Reviewed(AssistantController.Reply accepted) { this(accepted, "", null); }
    }
    private final ObjectMapper json;
    private final Validator validator;
    private final ChatModelProvider model;
    private final ChinaGeography geography;

    @Autowired
    PlannerAssistant(ObjectMapper json, Validator validator, ChatModelProvider model, ChinaGeography geography,
                     ObjectProvider<PrivateAiModels> privateAi) {
        this(json, validator, privateAi.stream().findFirst().map(config -> config.planner(model)).orElse(model), geography);
    }

    PlannerAssistant(ObjectMapper json, Validator validator, ChatModelProvider model, ChinaGeography geography) {
        this.json = json;
        this.validator = validator;
        this.model = model;
        this.geography = geography;
    }

    AssistantController.Reply answer(AssistantTravelPlan currentPlan, List<AssistantController.Message> history) {
        String latestRequest = history.getLast().content().strip();
        var route = new PlannerRouteConstraints(currentPlan, latestRequest);
        var facts = requestedFacts(latestRequest);
        if (facts.isEmpty() && DURATION_REPLY.matcher(latestRequest).find()) {
            for (int index = history.size() - 2; index >= 0 && facts.isEmpty(); index--) {
                if (history.get(index).role().equals("user")) {
                    facts = requestedFacts(history.get(index).content());
                }
            }
        }
        var current = currentPlan == null ? null : resolvedCity(currentPlan, List.of());
        if (facts.isEmpty() && currentPlan == null && ITINERARY_REQUEST.matcher(latestRequest).find()
                && !DELEGATED_CITY.matcher(latestRequest).find()) {
            var provinces = geography.mentionedProvinces(destinationText(latestRequest));
            if (provinces.size() == 1) {
                return new AssistantController.Reply(ChinaGeography.hasHan(latestRequest)
                        ? "你想在" + provinces.getFirst() + "的哪座城市玩？"
                        : "Which city would you like to visit in " + provinces.getFirst() + "?", null);
            }
        }
        var requested = facts.isEmpty() && current != null && (route.scoped() || DAY_EDIT.matcher(latestRequest).find()) ? List.of(current)
                : facts.stream().map(ChinaGeography.Fact::city).distinct().toList();
        var messages = new ArrayList<ChatModelProvider.Message>();
        try {
            String instructions = PLANNER_INSTRUCTIONS + route.instructions();
            if (!facts.isEmpty() || current != null) {
                var placeCity = requested.size() == 1 ? requested.getFirst() : requested.isEmpty() ? current : null;
                var localPlaces = placeCity == null ? List.of() : geography.pointsOfInterest(placeCity);
                instructions += "Verified geographic context. The matches are candidates, "
                        + "and the user's intended destination decides which to use. The sample POIs only apply to "
                        + "their identified city. Use relevant examples and avoid repeating the same stop. "
                        + json.writeValueAsString(Map.of("mentionedPlaces", facts,
                                "currentItineraryCity", current == null ? "" : current, "samplePOIs", localPlaces));
            }
            messages.add(new ChatModelProvider.Message("system", instructions));
            for (var message : history) {
                String content = message.content().strip();
                if (message.role().equals("assistant")) content = json.writeValueAsString(Map.of("answer", content));
                messages.add(new ChatModelProvider.Message(message.role(), content));
            }
            if (currentPlan != null) {
                int latest = messages.size() - 1;
                messages.set(latest, new ChatModelProvider.Message("user", json.writeValueAsString(Map.of(
                        "request", messages.get(latest).content(), "currentPlan", currentPlan))));
            }
        } catch (IOException ex) {
            throw failure(HttpStatus.BAD_GATEWAY, "Could not prepare the current itinerary.");
        }
        var first = review(generate(messages), requested, route, latestRequest);
        if (first.accepted() != null) return first.accepted();
        messages.set(0, new ChatModelProvider.Message("system", messages.getFirst().content() + "\n" + first.correction()));
        var retried = review(generate(messages), requested, route, latestRequest);
        if (retried.accepted() != null) return retried.accepted();
        if (retried.rejection() == Rejection.ROUTE || first.rejection() == Rejection.ROUTE) {
            throw failure(HttpStatus.BAD_GATEWAY, ChinaGeography.hasHan(latestRequest)
                    ? "没能生成符合要求的新路线，请指定一个想去的景点后再试。"
                    : "The itinerary did not meet the stop or day requirements. Name a different place and try again.");
        }
        if (retried.rejection() == Rejection.STRUCTURE) throw invalidItinerary();
        throw failure(HttpStatus.BAD_GATEWAY, ChinaGeography.hasHan(latestRequest)
                ? "没能确认行程的城市，请补充省份和城市后再试。"
                : "The itinerary city could not be verified. Please specify the province and city and try again.");
    }

    private Reviewed review(Generated generated, List<ChinaGeography.City> requested, PlannerRouteConstraints route,
                            String request) {
        var reply = generated.reply();
        if (reply == null) {
            return new Reviewed(null, "The last output failed validation for " + generated.invalidFields()
                    + ". Follow the specified JSON shape, field sizes and non-overlapping times.", Rejection.STRUCTURE);
        }
        if (reply.plan() != null && requested.size() > 1) return new Reviewed(clarify(requested, request));
        var assembled = new AssistantController.Reply(reply.answer(), route.preserveDays(reply.plan()));
        var checked = checkCity(assembled, requested);
        if (checked != null) {
            String issue = route.violation(checked.plan());
            return issue.isEmpty() ? new Reviewed(checked) : new Reviewed(null,
                    "The previous itinerary was rejected. " + issue + " Return a complete corrected itinerary.", Rejection.ROUTE);
        }
        var city = resolvedCity(assembled.plan(), requested);
        String conflicts = city == null ? "" : conflictingStops(assembled.plan(), city).stream()
                .map(stop -> stop + " belongs to " + geography.otherOwners(city, stop).stream()
                        .map(ChinaGeography.City::name).collect(Collectors.joining(" / ")))
                .collect(Collectors.joining(". "));
        return new Reviewed(null, "Generate again with the requested city and consistent title, destination, city, province and mapCity. "
                + "Replace stops located in other cities. Ask a follow-up if unsure. "
                + (conflicts.isEmpty() ? "" : "Verified POI corrections: " + conflicts + "."), Rejection.CITY);
    }

    private List<ChinaGeography.Fact> requestedFacts(String text) {
        return geography.facts(destinationText(text));
    }

    private static String destinationText(String text) {
        String currentTrip = DEFERRED_DESTINATION.matcher(text).replaceAll(" ");
        return ORIGIN.matcher(PlannerRouteConstraints.withoutExclusions(currentTrip)).replaceAll(" ");
    }

    private Generated generate(List<ChatModelProvider.Message> messages) {
        var reply = model.complete(new ChatModelProvider.Request(List.copyOf(messages), true, 4600, Duration.ofSeconds(45)));
        if (reply.truncated()) throw failure(HttpStatus.BAD_GATEWAY, "The itinerary was too long. Try asking for fewer days.");
        return parsePlanReply(reply.content());
    }

    private static AssistantController.Reply clarify(List<ChinaGeography.City> requested, String message) {
        String options = requested.stream().map(city -> city.province().equals(city.name()) ? city.name()
                : city.province() + " " + city.name()).collect(Collectors.joining(" / "));
        return new AssistantController.Reply(ChinaGeography.hasHan(message)
                ? "请确认这次要先规划哪座城市？" + options + "。"
                : "Which city should I plan first? " + options, null);
    }

    private AssistantController.Reply checkCity(AssistantController.Reply reply, List<ChinaGeography.City> requested) {
        var plan = reply.plan();
        if (plan == null) return reply;
        var city = resolvedCity(plan, requested);
        if (city == null) {
            boolean claimsMainlandCity = (plan.mapCity() != null && !plan.mapCity().isBlank())
                    || (plan.province() != null && !plan.province().isBlank())
                    || !geography.exactCities(plan.city(), "").isEmpty();
            return !requested.isEmpty() || claimsMainlandCity ? null : reply;
        }
        if (namesAnotherCity(plan.destination(), city) || namesAnotherCity(plan.title(), city)
                || namesAnotherCity(ORIGIN.matcher(reply.answer()).replaceAll(" "), city)) return null;
        if (!conflictingStops(plan, city).isEmpty()) return null;
        return new AssistantController.Reply(reply.answer(), new AssistantTravelPlan(plan.title(), plan.destination(),
                city.englishProvince(), plan.city(), city.name(), plan.snapshot(), plan.experiences(),
                plan.localFlavors(), plan.days()));
    }

    private ChinaGeography.City resolvedCity(AssistantTravelPlan plan, List<ChinaGeography.City> requested) {
        var visible = geography.exactCities(plan.city(), "");
        var mapped = geography.exactCities(plan.mapCity(), plan.province());
        if (visible.size() == 1) {
            var city = visible.getFirst();
            return requested.isEmpty() || requested.contains(city) ? city : null;
        }
        if (visible.isEmpty()) return null;
        var candidates = geography.exactCities(plan.city(), plan.province()).stream()
                .filter(mapped::contains).filter(city -> requested.isEmpty() || requested.contains(city)).toList();
        return candidates.size() == 1 ? candidates.getFirst() : null;
    }

    private boolean namesAnotherCity(String text, ChinaGeography.City city) {
        var named = geography.facts(text);
        return !named.isEmpty() && named.stream().noneMatch(fact -> fact.city().equals(city));
    }

    private List<String> conflictingStops(AssistantTravelPlan plan, ChinaGeography.City city) {
        return plan.days().stream().flatMap(day -> day.stops().stream())
                .flatMap(stop -> Stream.of(stop.mapPlace(), stop.place()))
                .filter(place -> !geography.otherOwners(city, place).isEmpty()).distinct().toList();
    }

    AssistantController.Reply readPlanReply(String answer) {
        var generated = parsePlanReply(answer);
        if (generated.reply() != null) return generated.reply();
        throw invalidItinerary();
    }

    private Generated parsePlanReply(String answer) {
        try {
            AssistantController.Reply reply = json.readerFor(AssistantController.Reply.class)
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readValue(answer);
            if (reply != null) {
                var violations = validator.validate(reply);
                if (violations.isEmpty()) return new Generated(reply, "");
                return new Generated(null, violations.stream().map(violation -> violation.getPropertyPath().toString())
                        .distinct().sorted().limit(6).collect(Collectors.joining(", ")));
            }
        } catch (IOException ignored) {
            // Keep malformed provider output out of both the planner and its error messages.
        }
        return new Generated(null, "the JSON object");
    }

    private static ResponseStatusException invalidItinerary() {
        return failure(HttpStatus.BAD_GATEWAY, "The AI returned an invalid itinerary. Please try again.");
    }

    private static ResponseStatusException failure(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
