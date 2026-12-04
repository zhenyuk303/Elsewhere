package com.elsewhere;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;

record AssistantTravelPlan(
        @NotBlank @Size(max = 100) String title,
        @NotBlank @Size(max = 120) String destination,
        @Size(max = 80) String province,
        @NotBlank @Size(max = 100) String city,
        @Size(max = 60) String mapCity,
        @NotBlank @Size(max = 420) String snapshot,
        @NotNull @Size(min = 1, max = 4) List<@NotBlank @Size(max = 180) String> experiences,
        @NotBlank @Size(max = 280) String localFlavors,
        @NotNull @Size(min = 1, max = 7) List<@NotNull @Valid Day> days) {
    record Day(@NotBlank @Size(max = 100) String title,
               @NotNull @Size(min = 1, max = 4) List<@NotNull @Valid Stop> stops,
               @JsonInclude(JsonInclude.Include.NON_EMPTY) @Size(max = 220) String summary) {
        Day(String title, List<Stop> stops) {
            this(title, stops, null);
        }

        @AssertTrue
        @JsonIgnore
        public boolean isOrdered() {
            if (stops == null) return true;
            String previousEnd = "";
            for (Stop stop : stops) {
                if (stop == null || stop.start == null || stop.end == null) continue;
                if (previousEnd.compareTo(stop.start) > 0 || stop.start.compareTo(stop.end) >= 0) return false;
                previousEnd = stop.end;
            }
            return true;
        }
    }

    record Stop(@NotBlank @Size(max = 100) String place,
                @Size(max = 80) String mapPlace,
                @NotNull @Pattern(regexp = "(?:[01][0-9]|2[0-3]):[0-5][0-9]") String start,
                @NotNull @Pattern(regexp = "(?:[01][0-9]|2[0-3]):[0-5][0-9]") String end,
                @NotBlank @Size(max = 360) String notes,
                @JsonInclude(JsonInclude.Include.NON_EMPTY) @Size(max = 200) String tips) {
        Stop(String place, String mapPlace, String start, String end, String notes) {
            this(place, mapPlace, start, end, notes, null);
        }
    }
}
