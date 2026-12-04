package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.ArgumentMatchers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AmapItineraryRetryTest {
    @Test
    void drawsTheWalkingRouteWhenTheFirstRequestTimesOut() throws Exception {
        var http = mock(HttpClient.class);
        var json = new ObjectMapper();
        var service = new AmapItinerary(json, "test", new ChinaGeography(), http);
        var square = ok("""
                {"status":"1","pois":[{"name":"天安门广场","adcode":"110101","location":"116.39747,39.90872"}]}
                """);
        var palace = ok("""
                {"status":"1","pois":[{"name":"故宫博物院","adcode":"110101","location":"116.39703,39.91816"}]}
                """);
        var route = ok("""
                {"status":"1","route":{"paths":[{"distance":"1850","cost":{"duration":"1440"},
                    "steps":[{"polyline":"116.39747,39.90872;116.39703,39.91816"}]}]}}
                """);
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<String>>any()))
                .thenReturn(square).thenReturn(palace)
                .thenThrow(new HttpTimeoutException("temporary timeout"))
                .thenReturn(route);
        var day = new AmapItineraryController.DayInput(List.of(
                new AmapItineraryController.StopInput("天安门广场", "天安门广场"),
                new AmapItineraryController.StopInput("故宫博物院", "故宫博物院")));

        var request = new AmapItineraryController.Request("北京", List.of(day), "Beijing", "北京市");
        var mapped = service.map(request);

        assertThat(mapped.status()).isEqualTo("ready");
        var leg = mapped.days().getFirst().legs().getFirst();
        assertThat(leg.mode()).isEqualTo("walking");
        assertThat(leg.path()).containsExactly(new AmapItinerary.Point(116.39747, 39.90872),
                new AmapItinerary.Point(116.39703, 39.91816));
        var serialized = json.valueToTree(leg);
        assertThat(serialized.path("distanceMeters").intValue()).isEqualTo(1850);
        assertThat(serialized.path("durationSeconds").intValue()).isEqualTo(1440);

        assertThat(service.map(request)).isEqualTo(mapped);
        var requests = ArgumentCaptor.forClass(HttpRequest.class);
        verify(http, times(4)).send(requests.capture(), ArgumentMatchers.<HttpResponse.BodyHandler<String>>any());
        var directions = requests.getAllValues().getLast().uri();
        assertThat(directions.getPath()).isEqualTo("/v5/direction/walking");
        assertThat(directions.getQuery()).contains("show_fields=cost,polyline");
    }

    @Test
    void connectsLocatedStopsAroundAnUnlocatedBreak() throws Exception {
        var http = mock(HttpClient.class);
        var json = new ObjectMapper();
        var service = new AmapItinerary(json, "test", new ChinaGeography(), http);
        var wall = ok("""
                {"status":"1","pois":[{"name":"慕田峪长城","adcode":"110116","location":"116.5599,40.4372"}]}
                """);
        var lunch = ok("""
                {"status":"1","pois":[]}
                """);
        var park = ok("""
                {"status":"1","pois":[{"name":"北京奥林匹克公园","adcode":"110105","location":"116.393,40.010"}]}
                """);
        var route = ok("""
                {"status":"1","route":{"paths":[{"distance":"-13","cost":{"duration":3100},
                    "steps":[{"polyline":"116.5599,40.4372;116.393,40.010"}]}]}}
                """);
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<String>>any()))
                .thenReturn(wall).thenReturn(lunch).thenReturn(park).thenReturn(route);
        var day = new AmapItineraryController.DayInput(List.of(
                new AmapItineraryController.StopInput("慕田峪长城", "慕田峪长城"),
                new AmapItineraryController.StopInput("午餐休息", "午餐休息"),
                new AmapItineraryController.StopInput("奥林匹克公园", "奥林匹克公园")));

        var mapped = service.map(new AmapItineraryController.Request("北京", List.of(day), "Beijing", "北京市"));

        assertThat(mapped.status()).isEqualTo("partial");
        var mappedDay = mapped.days().getFirst();
        assertThat(mappedDay.stops().get(1).position()).isNull();
        var leg = mappedDay.legs().getFirst();
        assertThat(leg.from()).isEqualTo(1);
        assertThat(leg.to()).isEqualTo(3);
        assertThat(leg.mode()).isEqualTo("driving");
        assertThat(leg.path()).containsExactly(new AmapItinerary.Point(116.5599, 40.4372),
                new AmapItinerary.Point(116.393, 40.010));
        var serialized = json.valueToTree(leg);
        assertThat(serialized.has("distanceMeters")).isFalse();
        assertThat(serialized.path("durationSeconds").intValue()).isEqualTo(3100);
    }

    @Test
    void readsSavedLegsWithoutRouteMetrics() throws Exception {
        var json = new ObjectMapper();
        var saved = json.readTree("""
                {"from":1,"to":2,"mode":"walking","path":[{"lng":116.4,"lat":39.9},{"lng":116.4,"lat":39.91}]}
                """);

        var leg = json.treeToValue(saved, AmapItinerary.Leg.class);

        assertThat(leg).isEqualTo(new AmapItinerary.Leg(1, 2, "walking", List.of(
                new AmapItinerary.Point(116.4, 39.9), new AmapItinerary.Point(116.4, 39.91))));
        var serialized = json.valueToTree(leg);
        assertThat(serialized).isEqualTo(saved);
    }

    @SuppressWarnings("unchecked")
    private static HttpResponse<String> ok(String body) {
        HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn(body);
        return response;
    }
}
