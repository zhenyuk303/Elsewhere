package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AmapItineraryRetryTest {
    @Test
    void drawsTheWalkingRouteWhenTheFirstRequestTimesOut() throws Exception {
        var http = mock(HttpClient.class);
        var service = new AmapItinerary(new ObjectMapper(), "test", new ChinaGeography(), http);
        var square = ok("""
                {"status":"1","pois":[{"name":"天安门广场","adcode":"110101","location":"116.39747,39.90872"}]}
                """);
        var palace = ok("""
                {"status":"1","pois":[{"name":"故宫博物院","adcode":"110101","location":"116.39703,39.91816"}]}
                """);
        var route = ok("""
                {"status":"1","route":{"paths":[{"steps":[{"polyline":"116.39747,39.90872;116.39703,39.91816"}]}]}}
                """);
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<String>>any()))
                .thenReturn(square).thenReturn(palace)
                .thenThrow(new HttpTimeoutException("temporary timeout"))
                .thenReturn(route);
        var day = new AmapItineraryController.DayInput(List.of(
                new AmapItineraryController.StopInput("天安门广场", "天安门广场"),
                new AmapItineraryController.StopInput("故宫博物院", "故宫博物院")));

        var mapped = service.map(new AmapItineraryController.Request("北京", List.of(day), "Beijing", "北京市"));

        assertThat(mapped.status()).isEqualTo("ready");
        assertThat(mapped.days().getFirst().legs()).containsExactly(new AmapItinerary.Leg(1, 2, "walking", List.of(
                new AmapItinerary.Point(116.39747, 39.90872), new AmapItinerary.Point(116.39703, 39.91816))));
    }

    @Test
    void connectsLocatedStopsAroundAnUnlocatedBreak() throws Exception {
        var http = mock(HttpClient.class);
        var service = new AmapItinerary(new ObjectMapper(), "test", new ChinaGeography(), http);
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
                {"status":"1","route":{"paths":[{"steps":[{"polyline":"116.5599,40.4372;116.393,40.010"}]}]}}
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
        assertThat(mappedDay.legs()).containsExactly(new AmapItinerary.Leg(1, 3, "driving", List.of(
                new AmapItinerary.Point(116.5599, 40.4372), new AmapItinerary.Point(116.393, 40.010))));
    }

    @SuppressWarnings("unchecked")
    private static HttpResponse<String> ok(String body) {
        HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn(body);
        return response;
    }
}
