package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Validation;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class PlannerRouteConstraintsTest {
    private final ObjectMapper json = new ObjectMapper();
    private final ChinaGeography geography = new ChinaGeography();

    @ParameterizedTest
    @MethodSource("repeatedStops")
    void retriesDayThreeWhenTheModelRepeatsAnEarlierStop(AssistantTravelPlan.Stop dayTwo,
                                                       AssistantTravelPlan.Stop repeatedDayThree) throws Exception {
        var first = day("宫城", stop("故宫博物院", "故宫博物院"));
        var second = day("老城", dayTwo);
        var previousThird = day("园林", stop("颐和园", "颐和园"));
        var current = plan(first, second, previousThird);
        var replacement = day("北京中轴线", stop("天坛", "天坛公园"));
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(
                output(plan(first, second, day("胡同漫步", repeatedDayThree))),
                output(plan(first, second, replacement)));

        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var planner = new PlannerAssistant(json, validation.getValidator(), model, geography);
            var reply = planner.answer(current, user("第三天规划一下不一样的呢"));
            assertThat(reply.plan().days()).containsExactly(first, second, replacement);
        }
        verify(model, times(2)).complete(any());
    }

    private static Stream<Arguments> repeatedStops() {
        return Stream.of(
                Arguments.of(stop("北京胡同", "南锣鼓巷"), stop("北京胡同", "什刹海")),
                Arguments.of(stop("鼓楼边的老街", "南锣鼓巷"), stop("Nanluoguxiang", " 南锣鼓巷 ")));
    }

    @Test
    void preservesTheOtherDaysWhenReplacingOnlyDayThree() throws Exception {
        var first = day("宫城", stop("故宫博物院", "故宫博物院"));
        var second = day("老城", stop("南锣鼓巷", "南锣鼓巷"));
        var current = plan(first, second, day("园林", stop("颐和园", "颐和园")));
        var replacement = day("北京中轴线", stop("天坛", "天坛公园"));
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(plan(
                day("改写的第一天", stop("景山公园", "景山公园")),
                day("改写的第二天", stop("北海公园", "北海公园")),
                replacement)), output(plan(first, second, replacement)));

        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var planner = new PlannerAssistant(json, validation.getValidator(), model, geography);
            var reply = planner.answer(current, user("第三天换成天坛，其他不用调整。"));
            assertThat(reply.plan().days()).containsExactly(first, second, replacement);
        }
    }

    @Test
    void retriesAnUnchangedDayAfterTheUserAsksForADifferentRoute() throws Exception {
        var first = day("宫城", stop("故宫博物院", "故宫博物院"));
        var second = day("老城", stop("南锣鼓巷", "南锣鼓巷"));
        var current = plan(first, second, day("园林", stop("颐和园", "颐和园")));
        var replacement = day("北京中轴线", stop("天坛", "天坛公园"));
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(current), output(plan(first, second, replacement)));

        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var planner = new PlannerAssistant(json, validation.getValidator(), model, geography);
            var reply = planner.answer(current, user("第三天规划一下不一样的呢"));
            assertThat(reply.plan().days()).containsExactly(first, second, replacement);
        }
        verify(model, times(2)).complete(any());
    }

    @Test
    void treatsDayTwoAsAComparisonWhenOnlyDayThreeShouldChange() throws Exception {
        var first = day("宫城", stop("故宫博物院", "故宫博物院"));
        var second = day("老城", stop("南锣鼓巷", "南锣鼓巷"));
        var current = plan(first, second, day("园林", stop("颐和园", "颐和园")));
        var replacement = day("北京中轴线", stop("天坛", "天坛公园"));
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(plan(first,
                day("改写的第二天", stop("北海公园", "北海公园")),
                day("又逛老城", stop("鼓楼边的老街", "南锣鼓巷")))),
                output(plan(first, second, replacement)));

        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var planner = new PlannerAssistant(json, validation.getValidator(), model, geography);
            var reply = planner.answer(current, user("第三天不要和第二天一样"));
            assertThat(reply.plan().days()).containsExactly(first, second, replacement);
        }
        verify(model, times(2)).complete(any());
    }

    @Test
    void keepsTheSavedPlanWhenBothRepliesIncludeAnExplicitlyExcludedStop() throws Exception {
        var original = plan(
                day("宫城", stop("故宫博物院", "故宫博物院")),
                day("园林", stop("颐和园", "颐和园")),
                day("北京中轴线", stop("天坛", "天坛公园")));
        var rejected = plan(original.days().get(0), original.days().get(1),
                day("老城", stop("北京胡同", "南锣鼓巷")));
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(original), output(rejected), output(rejected));
        var maps = mock(AmapItinerary.class);
        var originalRoutes = new AmapItinerary.Result("ready", List.of());
        when(maps.map(any())).thenReturn(originalRoutes);
        var dataSource = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID()
                + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE", "sa", "");
        try (var database = dataSource.getConnection(); var validation = Validation.buildDefaultValidatorFactory()) {
            new ResourceDatabasePopulator(new ClassPathResource("schema.sql")).execute(dataSource);
            var jdbc = new JdbcTemplate(dataSource);
            jdbc.update("INSERT INTO users(id, username, username_key, password_hash, created_at) "
                    + "VALUES (1, 'planner', 'planner', 'unused', CURRENT_TIMESTAMP)");
            var workspace = new PlannerWorkspace(jdbc, json,
                    new PlannerAssistant(json, validation.getValidator(), model, geography), maps);
            try {
                workspace.submit(1, UUID.randomUUID(), "北京三日游");
                var saved = await(workspace, view -> view.phase() == null && view.routes() != null);
                assertThat(saved.plan()).isEqualTo(original);

                String edit = "第三天我不要再去北京胡同";
                workspace.submit(1, UUID.randomUUID(), edit);
                var result = await(workspace, view -> view.phase() == null);
                assertThat(result.error()).isNotBlank();
                assertThat(result.plan()).isEqualTo(saved.plan());
                assertThat(result.routes()).isEqualTo(saved.routes());
                assertThat(result.prompt()).isEqualTo(edit);
                assertThat(result.messages()).isEqualTo(saved.messages());
            } finally {
                workspace.stop();
            }
        }
        verify(model, times(3)).complete(any());
        verify(maps).map(any());
    }

    @Test
    void allowsReturningToTheSameStopWhenTheUserExplicitlyRequestsIt() throws Exception {
        var earlier = day("老城", stop("南锣鼓巷", "南锣鼓巷"));
        var second = day("宫城", stop("故宫博物院", "故宫博物院"));
        var current = plan(earlier, second, day("园林", stop("颐和园", "颐和园")));
        var revisit = day("再次逛胡同", stop("南锣鼓巷", "南锣鼓巷"));
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(plan(earlier, second, revisit)));

        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var planner = new PlannerAssistant(json, validation.getValidator(), model, geography);
            var reply = planner.answer(current, user("第三天我想再去一次南锣鼓巷。"));
            assertThat(reply.plan().days()).containsExactly(earlier, second, revisit);
        }
        verify(model).complete(any());
    }

    private static PlannerWorkspace.View await(PlannerWorkspace workspace, Predicate<PlannerWorkspace.View> ready)
            throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        PlannerWorkspace.View current;
        do {
            workspace.dispatch();
            current = workspace.load(1);
            if (ready.test(current)) return current;
            Thread.sleep(25);
        } while (System.nanoTime() < deadline);
        throw new AssertionError("Planner workspace did not finish: " + current);
    }

    private static List<AssistantController.Message> user(String text) {
        return List.of(new AssistantController.Message("user", text));
    }

    private ChatModelProvider.Result output(AssistantTravelPlan plan) throws Exception {
        return new ChatModelProvider.Result(json.writeValueAsString(new AssistantController.Reply("行程已整理。", plan)), false);
    }

    private static AssistantTravelPlan plan(AssistantTravelPlan.Day... days) {
        return new AssistantTravelPlan("北京三日游", "北京", "Beijing", "北京", "北京市", "分三天游览北京。",
                List.of("游览北京"), "尝尝北京小吃。", List.of(days));
    }

    private static AssistantTravelPlan.Day day(String title, AssistantTravelPlan.Stop stop) {
        return new AssistantTravelPlan.Day(title, List.of(stop));
    }

    private static AssistantTravelPlan.Stop stop(String place, String mapPlace) {
        return new AssistantTravelPlan.Stop(place, mapPlace, "09:00", "11:00", "游览景点。");
    }
}
