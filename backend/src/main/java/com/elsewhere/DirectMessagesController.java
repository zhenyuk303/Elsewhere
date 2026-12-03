package com.elsewhere;

import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/community/direct")
class DirectMessagesController {
    private final AuthService auth;
    private final DirectMessages messages;
    private final CommunityPresence presence;

    DirectMessagesController(AuthService auth, DirectMessages messages, CommunityPresence presence) {
        this.auth = auth;
        this.messages = messages;
        this.presence = presence;
    }

    @GetMapping
    List<DirectMessages.Contact> contacts(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return messages.contacts(auth.requireUser(token).id());
    }

    @GetMapping("/{peer}/presence")
    Map<String, String> presence(@CookieValue(name = AuthController.COOKIE, required = false) String token, @PathVariable long peer) {
        messages.requirePeer(auth.requireUser(token).id(), peer);
        return Map.of("status", presence.status(peer));
    }

    @GetMapping("/{peer}/messages")
    DirectMessages.Page history(@CookieValue(name = AuthController.COOKIE, required = false) String token, @PathVariable long peer,
                                @RequestParam(required = false) Long after, @RequestParam(required = false) Long before) {
        return messages.history(auth.requireUser(token).id(), peer, after, before);
    }

    @PostMapping("/{peer}/messages")
    DirectMessages.Message send(@CookieValue(name = AuthController.COOKIE, required = false) String token, @PathVariable long peer,
                                @Valid @RequestBody DirectMessages.Send request) {
        return messages.send(auth.requireUser(token).id(), peer, request);
    }
}
