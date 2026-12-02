package com.elsewhere;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/assistant/planner-workspace")
class PlannerWorkspaceController {
    record Prompt(@NotNull UUID id, @NotBlank @Size(max = 2000) String content) {}
    private final AuthService auth;
    private final PlannerWorkspace workspace;

    PlannerWorkspaceController(AuthService auth, PlannerWorkspace workspace) {
        this.auth = auth;
        this.workspace = workspace;
    }

    @GetMapping
    PlannerWorkspace.View load(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return workspace.load(auth.requireUser(token).id());
    }

    @PostMapping("/messages")
    @ResponseStatus(HttpStatus.ACCEPTED)
    PlannerWorkspace.View submit(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                 @Valid @RequestBody Prompt prompt) {
        return workspace.submit(auth.requireUser(token).id(), prompt.id(), prompt.content());
    }

    @PostMapping("/undo")
    PlannerWorkspace.View undo(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return workspace.undo(auth.requireUser(token).id());
    }

    @PostMapping("/new")
    PlannerWorkspace.View reset(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return workspace.reset(auth.requireUser(token).id());
    }

    @PostMapping("/routes/retry")
    PlannerWorkspace.View routes(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return workspace.retryRoutes(auth.requireUser(token).id());
    }
}
