package com.elsewhere;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Validator;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
class PlannerAssistant {
    private static final String PLANNER_INSTRUCTIONS = """
            You help people plan trips in Elsewhere. Respond in the user's language as a single JSON object.
            An ordinary travel question gets a direct answer and "plan": null. If a request for an itinerary
            lacks a clear destination or number of days, ask a focused follow-up and return "plan": null.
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
            per stop. Keep place in the user's language. The app looks up these POIs and routes afterward.
            Do not claim that a route lookup has already succeeded. Never claim to have checked live availability,
            opening hours, booking prices, or routes.
            """;
    private final ObjectMapper json;
    private final Validator validator;
    private final ChatModelProvider model;

    PlannerAssistant(ObjectMapper json, Validator validator, ChatModelProvider model) {
        this.json = json;
        this.validator = validator;
        this.model = model;
    }

    AssistantController.Reply answer(AssistantTravelPlan currentPlan, List<AssistantController.Message> history) {
        var messages = new ArrayList<ChatModelProvider.Message>();
        messages.add(new ChatModelProvider.Message("system", PLANNER_INSTRUCTIONS));
        try {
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
        var reply = model.complete(new ChatModelProvider.Request(messages, true, 4600, Duration.ofSeconds(45)));
        if (reply.truncated()) throw failure(HttpStatus.BAD_GATEWAY, "The itinerary was too long. Try asking for fewer days.");
        return readPlanReply(reply.content());
    }

    AssistantController.Reply readPlanReply(String answer) {
        try {
            AssistantController.Reply reply = json.readerFor(AssistantController.Reply.class)
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readValue(answer);
            if (reply != null && validator.validate(reply).isEmpty()) return reply;
        } catch (IOException ignored) {
            // Keep malformed provider output out of both the planner and its error messages.
        }
        throw failure(HttpStatus.BAD_GATEWAY, "The AI returned an invalid itinerary. Please try again.");
    }

    private static ResponseStatusException failure(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
