package com.elsewhere;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

final class PlannerRouteConstraints {
    private static final Pattern DAY = Pattern.compile("(?i)第([一二两三四五六七1-7])[天日]|最后一天|\\bday\\s*([1-7])\\b|\\b(?:the )?last day\\b");
    private static final Pattern EDIT = Pattern.compile("(?i)改|换|调[整换]|重排|重新规划|规划一下|不一样|不同|不要|不想|不打算|不去|不再|别|排除|删掉|加上|安排|\\b(?:edit|change|swap|replace|revise|redo|replan|different|adjust|avoid|skip|exclude|remove|add|revisit|return)\\b");
    private static final Pattern WHOLE_TRIP = Pattern.compile("(?i)全程重|整个行程|全部重新|重新规划[一二两三四五六七1-7]天|\\b(?:whole|entire) (?:trip|itinerary)\\b");
    private static final Pattern DIFFERENT = Pattern.compile("(?i)不一样|不同|别一样|不要一样|不要和.+一样|换(?:个|成|一|点|掉|些)|重新(?:安排|规划)|重排|替换|\\b(?:different|instead|replace|redo|replan)\\b");
    private static final Pattern DAY_JOIN = Pattern.compile("(?i)\\s*(?:、|和|及|与|以及|and|,)\\s*");
    private static final String PLACE_TAIL = "([^，。！？；,.!?;\\n]+)";
    private static final Pattern EXCLUSION = Pattern.compile("(?i)(?:不要|不想|不打算|别|不(?=(?:再)?(?:去|安排|参观|游览))|"
            + "排除|删掉|去掉|\\b(?:avoid|skip|exclude|remove)\\s+|\\b(?:do not|don't|never)\\s+(?:go to|include|visit|return to)\\s+)"
            + "(?:\\s*(?:再|去|把|安排|参观|游览|逛|前往|看))*\\s*" + PLACE_TAIL);
    private static final Pattern RETURN = Pattern.compile("(?i)(?:再(?:次)?(?:去|逛|参观|游览|看|回到?)|重访|重回|二刷|"
            + "\\b(?:revisit|return to|go back to|visit again)\\s+)\\s*" + PLACE_TAIL);
    private static final Pattern POI_SUFFIX = Pattern.compile("(?:博物院|博物馆|风景名胜区|旅游景区|风景区|公园|景区)$");
    private static final Pattern UNSPECIFIED = Pattern.compile("(?i)(?:早[餐饭]|午[餐饭]|晚[餐饭]|午餐和休息|用餐|吃饭|休息|午休|自由活动|酒店|住处|住宿|入住(?:酒店)?|返回(?:酒店|住处)|转场|breakfast|lunch|dinner|meal|rest|freetime|hotel|checkin|hotelcheckin|returntohotel)");
    private static final Pattern SIDE_REFERENCE = Pattern.compile("(?i)^(?:和|跟|与|像|从|按照|按|重复|same as|like)\\s*(?:第[一二两三四五六七1-7][天日]|day\\s*[1-7])");

    private final AssistantTravelPlan original;
    private final Set<Integer> days;
    private final List<String> excluded;
    private final List<String> revisits;
    private final boolean different;

    PlannerRouteConstraints(AssistantTravelPlan original, String request) {
        this.original = original;
        days = affectedDays(original, request);
        excluded = places(EXCLUSION, request);
        revisits = places(RETURN, withoutExclusions(request));
        different = !days.isEmpty() && DIFFERENT.matcher(request).find();
    }

    boolean scoped() { return !days.isEmpty(); }

    static String withoutExclusions(String request) {
        return EXCLUSION.matcher(request).replaceAll(" ");
    }

    String instructions() {
        var instructions = new StringBuilder();
        if (scoped()) {
            String dayNumbers = days.stream().sorted().map(day -> Integer.toString(day + 1)).collect(Collectors.joining(", "));
            instructions.append("Revise only itinerary day(s) ").append(dayNumbers)
                    .append(". Return all ").append(original.days().size()).append(" days in their original positions. ")
                    .append("Keep the destination and non-selected days. Stops already assigned to other days: ")
                    .append(dayPlaces(false)).append(". Choose different stops from these unless the user explicitly asks to return. ");
            if (different) instructions.append("Include a new concrete place on each selected day. Current stops on the selected days: ")
                    .append(dayPlaces(true)).append(". ");
        }
        if (!excluded.isEmpty()) instructions.append("Exclude these places from the requested day(s), including aliases: ")
                .append(String.join(" / ", excluded)).append(". ");
        if (!revisits.isEmpty()) instructions.append("The user explicitly permits revisiting: ").append(String.join(" / ", revisits)).append(". ");
        return instructions.toString();
    }

    AssistantTravelPlan preserveDays(AssistantTravelPlan candidate) {
        if (!scoped() || candidate == null || candidate.days().size() != original.days().size()) return candidate;
        var merged = new ArrayList<>(original.days());
        for (int day : days) merged.set(day, candidate.days().get(day));
        return new AssistantTravelPlan(original.title(), original.destination(), original.province(), original.city(),
                original.mapCity(), candidate.snapshot(), candidate.experiences(), candidate.localFlavors(), List.copyOf(merged));
    }

    String violation(AssistantTravelPlan plan) {
        if (scoped() && (plan == null || plan.days().size() != original.days().size())) {
            return "Return the full itinerary with the same number of days, updating only the requested day(s).";
        }
        if (plan == null) return "";
        String city = plan.mapCity() == null || plan.mapCity().isBlank() ? plan.city() : plan.mapCity();
        record PlannedStop(int day, AssistantTravelPlan.Stop stop) {}
        var visited = new ArrayList<PlannedStop>();
        for (int day = 0; day < plan.days().size(); day++) {
            boolean edited = !scoped() || days.contains(day);
            var stops = plan.days().get(day).stops();
            if (edited && different) {
                var previousStops = original.days().get(day).stops();
                if (stops.stream().filter(PlannerRouteConstraints::concrete)
                        .noneMatch(stop -> previousStops.stream().noneMatch(old -> same(stop, old, city)))) {
                    return "Day " + (day + 1) + " still has no new place. Choose a different concrete POI.";
                }
            }
            for (var stop : stops) {
                if (edited && excluded.stream().anyMatch(place -> excluded(stop, place, city))) {
                    return "Day " + (day + 1) + " includes the excluded stop " + stop.place() + ". Replace it with a different place.";
                }
                if (!concrete(stop)) continue;
                for (var previous : visited) {
                    if (!edited && !days.contains(previous.day())) continue;
                    if (same(stop, previous.stop(), city) && !matches(stop, revisits, city)) {
                        return "Day " + (day + 1) + " and day " + (previous.day() + 1) + " repeat the stop " + stop.place()
                                + ". Replace the repeated stop on the requested day with an unused place.";
                    }
                }
                visited.add(new PlannedStop(day, stop));
            }
        }
        return "";
    }

    private String dayPlaces(boolean selected) {
        var places = new LinkedHashSet<String>();
        for (int i = 0; i < original.days().size(); i++) {
            if (days.contains(i) != selected) continue;
            for (var stop : original.days().get(i).stops()) {
                if (concrete(stop)) places.add(stop.place());
            }
        }
        return places.isEmpty() ? "none" : String.join(" / ", places);
    }

    private static Set<Integer> affectedDays(AssistantTravelPlan current, String request) {
        if (current == null || !EDIT.matcher(request).find() || WHOLE_TRIP.matcher(request).find()) return Set.of();
        var matcher = DAY.matcher(request);
        var selected = new LinkedHashSet<Integer>();
        int previousEnd = -1;
        while (matcher.find()) {
            if (previousEnd >= 0 && !DAY_JOIN.matcher(request.substring(previousEnd, matcher.start())).matches()) break;
            int index = dayIndex(matcher.group(1), matcher.group(2), current.days().size());
            if (index >= current.days().size()) return Set.of();
            selected.add(index);
            previousEnd = matcher.end();
        }
        return selected;
    }

    private static int dayIndex(String chinese, String english, int count) {
        if (chinese == null) return english == null ? count - 1 : Integer.parseInt(english) - 1;
        if (chinese.charAt(0) <= '7') return Integer.parseInt(chinese) - 1;
        return "一二三四五六七".indexOf(chinese.equals("两") ? "二" : chinese);
    }

    private static List<String> places(Pattern pattern, String request) {
        return pattern.matcher(request).results().map(result -> result.group(1).strip())
                .filter(place -> !SIDE_REFERENCE.matcher(place).find())
                .flatMap(place -> Stream.of(place.split("(?i)、|以及|或者|\\s+(?:and|or)\\s+")))
                .map(place -> place.strip().replaceFirst("^(?:一次|一趟|一回)\\s*", "")
                        .replaceFirst("(?i)(?:了|吧|呢|也行|也不要|\\s+again)$", ""))
                .filter(place -> place.length() >= 2).distinct().toList();
    }

    private static boolean concrete(AssistantTravelPlan.Stop stop) {
        String map = key(stop.mapPlace(), "");
        return (!map.isEmpty() && !UNSPECIFIED.matcher(map).matches()) || !UNSPECIFIED.matcher(key(stop.place(), "")).matches();
    }

    private static boolean matches(AssistantTravelPlan.Stop stop, List<String> places, String city) {
        return places.stream().anyMatch(place -> aliases(key(place, city), key(stop.place(), city))
                || aliases(key(place, city), key(stop.mapPlace(), city)));
    }

    private static boolean excluded(AssistantTravelPlan.Stop stop, String place, String city) {
        String name = key(place, city);
        return Stream.of(stop.place(), stop.mapPlace()).map(label -> key(label, city))
                .anyMatch(label -> aliases(name, label) || (name.equals("胡同") && label.contains(name)));
    }

    private static boolean same(AssistantTravelPlan.Stop first, AssistantTravelPlan.Stop second, String city) {
        return Stream.of(first.place(), first.mapPlace()).anyMatch(name -> aliases(key(name, city), key(second.place(), city))
                || aliases(key(name, city), key(second.mapPlace(), city)));
    }

    private static boolean aliases(String one, String two) {
        return !one.isEmpty() && !two.isEmpty() && (one.equals(two)
                || (one.length() >= 2 && one.equals(POI_SUFFIX.matcher(two).replaceFirst("")))
                || (two.length() >= 2 && two.equals(POI_SUFFIX.matcher(one).replaceFirst(""))));
    }

    private static String key(String name, String city) {
        if (name == null) return "";
        String value = Normalizer.normalize(name, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}]", "");
        String prefix = city == null || city.isBlank() ? "" : city.replaceFirst("市$", "");
        if (ChinaGeography.hasHan(prefix) && value.startsWith(prefix) && value.length() - prefix.length() >= 2) {
            value = value.substring(prefix.length()).replaceFirst("^市", "");
        }
        return value;
    }
}
