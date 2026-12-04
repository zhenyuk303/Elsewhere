package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Validation;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class PlannerGeographyTest {
    private final ObjectMapper json = new ObjectMapper();
    private final ChinaGeography geography = new ChinaGeography();

    @Test
    void resolvesPrefecturesDistrictsMunicipalitiesAndHomonyms() {
        assertThat(geography.exactCities("Kunming", "")).extracting(ChinaGeography.City::adcode).containsExactly("530100");
        assertThat(geography.exactCities("集美区", "")).extracting(ChinaGeography.City::adcode).containsExactly("350200");
        assertThat(geography.exactCities("重庆市", "").getFirst().contains("500240")).isTrue();
        assertThat(geography.exactCities("济源市", "").getFirst().contains("419001")).isTrue();
        assertThat(geography.exactCities("济源市", "").getFirst().contains("419002")).isFalse();
        assertThat(geography.exactCities("Taizhou", "")).extracting(ChinaGeography.City::name)
                .containsExactlyInAnyOrder("泰州市", "台州市");
        assertThat(geography.facts("Plan one day in Suzhou, Jiangsu.")).extracting(fact -> fact.city().name())
                .containsExactly("苏州市");
        assertThat(geography.facts("安徽宿州一天，想看看博物馆")).extracting(fact -> fact.city().name())
                .containsExactly("宿州市");
        assertThat(geography.exactCities("Fujian", "")).isEmpty();
    }

    @Test
    void suppliesVerifiedXianVisitHintsWithoutClaimingGenericPlaceNames() {
        var xian = geography.exactCities("西安", "陕西").getFirst();
        var beijing = geography.exactCities("北京", "").getFirst();
        var pois = geography.pointsOfInterest(xian);

        assertThat(pois).extracting(ChinaGeography.PointOfInterest::name).containsExactly(
                "西安钟楼", "西安回民街", "陕西历史博物馆", "大雁塔", "大明宫国家遗址公园", "大唐不夜城");
        assertThat(pois).allSatisfy(poi -> {
            assertThat(poi.source()).startsWith("https://");
            var serialized = json.valueToTree(poi);
            assertThat(serialized.path("visitHint").asText()).isNotBlank();
        });
        assertThat(geography.otherOwners(beijing, "Xi'an Bell Tower")).containsExactly(xian);
        assertThat(geography.otherOwners(beijing, "本地钟楼与回民街")).isEmpty();
        assertThat(geography.otherOwners(xian, "大明宫遗址公园")).isEmpty();

        var xiamen = geography.exactCities("厦门", "").getFirst();
        var legacyPoi = json.valueToTree(geography.pointsOfInterest(xiamen).getFirst());
        assertThat(legacyPoi.path("name").asText()).isEqualTo("鼓浪屿");
        assertThat(legacyPoi.has("visitHint")).isFalse();
    }

    @Test
    void sendsVerifiedKunmingFactsAndCorrectsStaleMapAndProvinceFields() throws Exception {
        var kunming = plan("昆明", "昆明", "福建", "厦门市", "云南省博物馆");
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(kunming));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var result = new PlannerAssistant(json, validation.getValidator(), model, geography)
                    .answer(null, user("昆明一日游，想看博物馆与美术，12:15–14:00 留给午餐和休息"));
            assertThat(result.plan().province()).isEqualTo("Yunnan");
            assertThat(result.plan().mapCity()).isEqualTo("昆明市");
            assertThat(result.plan().days()).isEqualTo(kunming.days());
        }
        var call = ArgumentCaptor.forClass(ChatModelProvider.Request.class);
        verify(model).complete(call.capture());
        assertThat(call.getValue().messages().getFirst().content()).contains("昆明市", "云南省博物馆", "云南美术馆")
                .doesNotContain("厦门园林植物园");
        assertThat(call.getValue().messages().getLast().content()).contains("12:15–14:00");
    }

    @Test
    void retriesOtherCitiesAndKnownOutOfCityStopsAndRejectsPersistentConflicts() throws Exception {
        var model = mock(ChatModelProvider.class);
        var xiamen = output(plan("厦门", "Xiamen", "Fujian", "厦门市", "集美学村"));
        var badCity = output(plan("昆明", "Kunming", "Yunnan", "昆明市", "翠湖公园"));
        var badStop = output(plan("厦门", "Xiamen", "Fujian", "厦门市", "云南省博物馆"));
        when(model.complete(any())).thenReturn(badCity, xiamen, badStop, badStop);
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, geography);
            assertThat(assistant.answer(null, user("从昆明出发去厦门，规划一天")).plan().mapCity()).isEqualTo("厦门市");
            assertThatThrownBy(() -> assistant.answer(null, user("厦门一日游")))
                    .hasMessageContaining("没能确认行程的城市");
        }
        verify(model, times(4)).complete(any());
    }

    @Test
    void keepsGeographyInFollowUpsAndAllowsNonMainlandPlans() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(plan("厦门", "Xiamen", "Fujian", "厦门市", "集美学村")),
                output(plan("Paris", "Paris", "", "", "Musée d’Orsay")));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, geography);
            var history = List.of(new AssistantController.Message("user", "我想去厦门"),
                    new AssistantController.Message("assistant", "打算去几天？"),
                    new AssistantController.Message("user", "1天，想看有特色的建筑"));
            var first = assistant.answer(null, history).plan();
            assertThat(first.mapCity()).isEqualTo("厦门市");
            assertThat(assistant.answer(first, user("Plan one day in Paris instead")).plan().city()).isEqualTo("Paris");
        }
        var sent = ArgumentCaptor.forClass(ChatModelProvider.Request.class);
        verify(model, times(2)).complete(sent.capture());
        assertThat(sent.getAllValues().getFirst().messages().getFirst().content()).contains("厦门市", "集美学村");
    }

    @Test
    void doesNotTreatAnExcludedCityAsAnAdditionalDestination() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(plan("昆明", "Kunming", "Yunnan", "昆明市", "云南省博物馆")));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, geography);
            var reply = assistant.answer(null, user("安排昆明一天，不要把丽江的东巴文化博物馆排进去。"));
            assertThat(reply.plan().mapCity()).isEqualTo("昆明市");
        }
        var request = ArgumentCaptor.forClass(ChatModelProvider.Request.class);
        verify(model).complete(request.capture());
        assertThat(request.getValue().messages().getFirst().content())
                .contains("昆明市", "云南省博物馆").doesNotContain("丽江市");
        assertThat(request.getValue().messages().getLast().content()).contains("东巴文化博物馆");
    }

    @Test
    void keepsPlacesDeferredToAnotherTripOutOfTheDestinationCandidates() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(plan("潮州", "Chaozhou", "Guangdong", "潮州市", "潮州广济桥")));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var planner = new PlannerAssistant(json, validation.getValidator(), model, geography);
            var reply = planner.answer(null, user("安排潮州一天，广州陈家祠留到下次，今天只在潮州。"));
            assertThat(reply.plan().mapCity()).isEqualTo("潮州市");
        }
        verify(model).complete(any());
    }

    @Test
    void asksForCityBeforeGeneratingAProvinceOnlyItinerary() {
        var model = mock(ChatModelProvider.class);
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var planner = new PlannerAssistant(json, validation.getValidator(), model, geography);
            for (String province : List.of("福建省", "广东省", "云南省", "吉林省")) {
                var reply = planner.answer(null, user("去" + province + "玩两天，帮我规划。"));
                assertThat(reply.answer()).contains(province, "哪座城市");
                assertThat(reply.plan()).isNull();
            }
        }
        verifyNoInteractions(model);
    }

    @Test
    void asksWhichSuzhouWithoutAcceptingAnUnrequestedProvince() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(plan("苏州", "Suzhou", "Jiangsu", "苏州市", "拙政园")));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var result = new PlannerAssistant(json, validation.getValidator(), model, geography)
                    .answer(null, user("Plan a day in Suzhou."));
            assertThat(result.plan()).isNull();
            assertThat(result.answer()).contains("江苏省 苏州市", "安徽省 宿州市");
        }
    }

    @Test
    void fixesTheRecordedXiamenItineraryThatIncludedFuzhouShangxiahang() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(
                output(plan("Xiamen", "Xiamen", "Fujian", "厦门市", "Shangxiahang historical district")),
                output(plan("Xiamen", "Xiamen", "Fujian", "厦门市", "沙坡尾")));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var reply = new PlannerAssistant(json, validation.getValidator(), model, geography)
                    .answer(null, user("Plan a day of historic streets in Xiamen."));
            assertThat(reply.plan().days().getFirst().stops().getFirst().place()).isEqualTo("沙坡尾");
        }
        var sent = ArgumentCaptor.forClass(ChatModelProvider.Request.class);
        verify(model, times(2)).complete(sent.capture());
        assertThat(sent.getValue().messages().getFirst().content())
                .contains("Shangxiahang historical district belongs to 福州市");
        assertThat(geography.otherOwners(geography.exactCities("厦门", "").getFirst(), "上下杭"))
                .extracting(ChinaGeography.City::name).containsExactly("福州市");
    }

    @Test
    void retriesInvalidProviderTimesWithTheFieldAndGeographyContext() throws Exception {
        var model = mock(ChatModelProvider.class);
        var valid = output(plan("厦门", "Xiamen", "Fujian", "厦门市", "沙坡尾"));
        when(model.complete(any())).thenReturn(new ChatModelProvider.Result(valid.content().replace("12:00", "08:00"), false), valid);
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            assertThat(new PlannerAssistant(json, validation.getValidator(), model, geography)
                    .answer(null, user("厦门一日游")).plan().mapCity()).isEqualTo("厦门市");
        }
        var sent = ArgumentCaptor.forClass(ChatModelProvider.Request.class);
        verify(model, times(2)).complete(sent.capture());
        assertThat(sent.getAllValues().getLast().messages().getFirst().content()).contains("ordered", "厦门市");
    }

    @Test
    void verifiesAmapMatchesByAreaAndDoesNotPickAnUnrelatedEnglishResult() throws Exception {
        var city = geography.exactCities("Xiamen", "").getFirst();
        var pois = json.readTree("""
                [{"name":"植物园","cityname":"厦门市","adcode":"530111","location":"102.70,25.00"},
                 {"name":"植物园","cityname":"厦门市","location":"118.09,24.44"},
                 {"name":"厦门园林植物园","adcode":"350203","location":"118.10,24.45"}]
                """);
        assertThat(AmapItinerary.selectPlace(city, "植物园", pois).name()).isEqualTo("厦门园林植物园");
        assertThat(AmapItinerary.selectPlace(city, "Extinct Attraction", pois)).isNull();
    }

    private static List<AssistantController.Message> user(String message) {
        return List.of(new AssistantController.Message("user", message));
    }

    private ChatModelProvider.Result output(AssistantTravelPlan plan) throws Exception {
        return new ChatModelProvider.Result(json.writeValueAsString(new AssistantController.Reply("The itinerary is ready.", plan)), false);
    }

    private static AssistantTravelPlan plan(String destination, String city, String province, String mapCity, String poi) {
        return new AssistantTravelPlan(destination + "一日游", destination, province, city, mapCity, "A short visit.",
                List.of("Explore"), "Local food", List.of(new AssistantTravelPlan.Day("Day one",
                List.of(new AssistantTravelPlan.Stop(poi, poi, "10:00", "12:00", "Visit this place.")))));
    }
}
