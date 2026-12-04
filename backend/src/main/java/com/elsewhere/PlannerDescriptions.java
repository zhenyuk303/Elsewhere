package com.elsewhere;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.regex.Pattern;

final class PlannerDescriptions {
    private static final Pattern SUBJECT = Pattern.compile("(?i)说明|介绍|描述|攻略|玩法|走法|提示|解说|详情|路线细节|\\b(?:notes?|descriptions?|tips|write.up|wording)\\b");
    private static final Pattern ENRICH = Pattern.compile("(?i)写|补充|加[强细]|细[化讲]|具体|完善|展开|优化|改|丰富|详细|\\b(?:expand|improve|add|describe|rewrite|elaborate|detail)\\b");
    private static final Pattern REROUTE = Pattern.compile("(?i)换(?:成|掉|个)|删掉|加上|改去|改成|重(?:新)?(?:安排|规划)|重排|换个路线|\\b(?:replace|swap|reorder|replan|reschedule)\\b");
    private static final Pattern GENERIC_VISIT = Pattern.compile("^(?:按开放区域慢慢走留意建筑细节和现场说明|体验当地的自然风光与人文风情拍照留念|游览本地景点|exploretheareaandenjoythelocalsights|takeawalkandenjoythescenery)$");

    private final AssistantTravelPlan original;
    private final boolean descriptionsOnly;

    PlannerDescriptions(AssistantTravelPlan original, String request) {
        this.original = original;
        descriptionsOnly = original != null && SUBJECT.matcher(request).find()
                && ENRICH.matcher(request).find() && !REROUTE.matcher(request).find();
    }

    boolean descriptionsOnly() { return descriptionsOnly; }

    String instructions() {
        return descriptionsOnly ? "This edit is only about the itinerary descriptions. Keep every stop's place, mapPlace, order, and times exactly as supplied. Return the full plan with rewritten notes and useful tips.\n" : "";
    }

    AssistantTravelPlan keepSchedule(AssistantTravelPlan plan) {
        if (!descriptionsOnly) return plan;
        if (plan == null || plan.days().size() != original.days().size()) return null;
        var days = new ArrayList<AssistantTravelPlan.Day>();
        for (int i = 0; i < original.days().size(); i++) {
            var before = original.days().get(i);
            var after = plan.days().get(i);
            if (before.stops().size() != after.stops().size()) return null;
            var stops = new ArrayList<AssistantTravelPlan.Stop>();
            for (int j = 0; j < before.stops().size(); j++) {
                var oldStop = before.stops().get(j);
                var newStop = after.stops().get(j);
                if (!samePlace(oldStop, newStop)) return null;
                stops.add(new AssistantTravelPlan.Stop(oldStop.place(), oldStop.mapPlace(), oldStop.start(), oldStop.end(),
                        newStop.notes(), withPrevious(newStop.tips(), oldStop.tips())));
            }
            days.add(new AssistantTravelPlan.Day(after.title(), List.copyOf(stops), withPrevious(after.summary(), before.summary())));
        }
        return new AssistantTravelPlan(original.title(), original.destination(), original.province(), original.city(),
                original.mapCity(), plan.snapshot(), plan.experiences(), plan.localFlavors(), List.copyOf(days));
    }

    String violation(AssistantTravelPlan plan) {
        if (plan == null) return "";
        var seen = new HashMap<String, Note>();
        boolean rewritten = false;
        for (int i = 0; i < plan.days().size(); i++) {
            var stops = plan.days().get(i).stops();
            for (int j = 0; j < stops.size(); j++) {
                var stop = stops.get(j);
                boolean changed = newNotes(i, j, stop);
                rewritten |= changed;
                String notes = key(stop.notes());
                if (changed && GENERIC_VISIT.matcher(notes).matches()) {
                    return "Day " + (i + 1) + ", " + stop.place() + " has a generic note.";
                }
                if (notes.length() < 16) continue;
                var earlier = seen.putIfAbsent(notes, new Note(stop, changed));
                if (earlier != null && (changed || earlier.changed()) && !samePlace(earlier.stop(), stop)) {
                    return "The same note was used for " + earlier.stop().place() + " and " + stop.place() + ".";
                }
            }
        }
        return descriptionsOnly && !rewritten ? "The requested stop descriptions stayed the same." : "";
    }

    private boolean newNotes(int day, int index, AssistantTravelPlan.Stop stop) {
        if (original == null || day >= original.days().size()) return true;
        var previous = original.days().get(day).stops();
        return index >= previous.size() || !samePlace(previous.get(index), stop)
                || !Objects.equals(previous.get(index).notes(), stop.notes());
    }

    private record Note(AssistantTravelPlan.Stop stop, boolean changed) {}

    private static boolean samePlace(AssistantTravelPlan.Stop first, AssistantTravelPlan.Stop second) {
        String firstMap = key(first.mapPlace());
        String secondMap = key(second.mapPlace());
        return !firstMap.isEmpty() && !secondMap.isEmpty()
                ? firstMap.equals(secondMap) || key(first.place()).equals(key(second.place()))
                : key(first.place()).equals(key(second.place()));
    }

    private static String withPrevious(String value, String previous) {
        return value == null || value.isBlank() ? previous : value;
    }

    private static String key(String value) {
        return value == null ? "" : Normalizer.normalize(value, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}]", "");
    }
}
