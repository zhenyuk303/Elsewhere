package com.elsewhere;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/assistant")
class AssistantController {
    private final AuthService auth;
    private final PlannerAssistant planner;
    private final CommunitySearchAssistant search;
    private final PrivateAiModels models;

    AssistantController(AuthService auth, PlannerAssistant planner, CommunitySearchAssistant search, PrivateAiModels models) {
        this.auth = auth;
        this.planner = planner;
        this.search = search;
        this.models = models;
    }

    public record Message(@NotBlank @Pattern(regexp = "user|assistant") String role,
                          @NotBlank @Size(max = 2000) String content) {}
    public record Chat(@NotBlank @Pattern(regexp = "planner|community") String scope,
                       @Valid AssistantTravelPlan currentPlan,
                       @NotNull @Size(min = 1, max = 7) List<@NotNull @Valid Message> messages) {}
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Reply(@NotBlank @Size(max = 2000) String answer, @Valid AssistantTravelPlan plan,
                        CommunitySearchAssistant.SearchResult search) {
        public Reply(String answer, AssistantTravelPlan plan) { this(answer, plan, null); }
    }

    @GetMapping("/planner-status")
    PrivateAiModels.PlannerStatus plannerStatus(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        auth.requireUser(token);
        return models.plannerStatus();
    }

    @PostMapping("/chat")
    Reply chat(@CookieValue(name = AuthController.COOKIE, required = false) String token, @Valid @RequestBody Chat chat) {
        auth.requireUser(token);
        for (int index = 0; index < chat.messages.size(); index++) {
            if (!chat.messages.get(index).role().equals(index % 2 == 0 ? "user" : "assistant")) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid chat message order.");
            }
        }
        if (chat.messages.size() % 2 == 0 || (chat.currentPlan != null && !chat.scope.equals("planner"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Send a new user message to continue.");
        }
        return chat.scope.equals("planner") ? planner.answer(chat.currentPlan, chat.messages) : search.answer(chat.messages);
    }
}
