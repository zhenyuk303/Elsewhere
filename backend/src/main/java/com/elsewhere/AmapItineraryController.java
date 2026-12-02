package com.elsewhere;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
class AmapItineraryController {
    record Request(@NotBlank @Size(max = 100) String city,
                   @NotNull @Size(min = 1, max = 7) List<@NotNull @Valid DayInput> days) {}
    record DayInput(@NotNull @Size(min = 1, max = 4) List<@NotNull @Valid StopInput> stops) {}
    record StopInput(@NotBlank @Size(max = 100) String label, @NotBlank @Size(max = 100) String query) {}

    private final AuthService auth;
    private final AmapItinerary service;

    AmapItineraryController(AuthService auth, AmapItinerary service) {
        this.auth = auth;
        this.service = service;
    }

    @PostMapping("/api/amap/itinerary")
    AmapItinerary.Result map(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                             @RequestBody @Valid Request itinerary) {
        auth.requireUser(token);
        return service.map(itinerary);
    }
}
