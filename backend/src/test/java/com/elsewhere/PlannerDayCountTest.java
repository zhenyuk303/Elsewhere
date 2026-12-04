package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Validation;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class PlannerDayCountTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void retriesAnEnglishThreeDayRequestWhenOnlyOneDayWasReturned() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(reply(plan(1)), reply(plan(3)));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, new ChinaGeography());
            var result = assistant.answer(null, List.of(user("Plan a 3-day itinerary for Xi'an.")));
            assertThat(result.plan().days()).hasSize(3);
        }
        var sent = ArgumentCaptor.forClass(ChatModelProvider.Request.class);
        verify(model, times(2)).complete(sent.capture());
        assertThat(sent.getAllValues().getLast().messages().getFirst().content()).contains("exactly 3 days");
    }

    @Test
    void rejectsBothIncompleteRepliesToTheXianClarification() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(reply(plan(1)), reply(plan(2)));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, new ChinaGeography());
            assertThatThrownBy(() -> assistant.answer(null, List.of(user("西安你规划一下呢"),
                    new AssistantController.Message("assistant", "你打算在西安停留几天？"), user("3"))))
                    .isInstanceOfSatisfying(ResponseStatusException.class, error -> {
                        assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_GATEWAY);
                        assertThat(error.getReason()).contains("3 天行程");
                    });
        }
        verify(model, times(2)).complete(any());
    }

    @Test
    void resolvesTheConfirmedTripAndPersistsTheOriginalDurationReply() throws Exception {
        var model = mock(ChatModelProvider.class);
        var question = new ChatModelProvider.Result(
                "{\"answer\":\"你打算在西安停留几天？\",\"plan\":null}", false);
        when(model.complete(any())).thenReturn(question, reply(plan(3)));
        var jdbc = new JdbcTemplate(new DriverManagerDataSource(
                "jdbc:h2:mem:duration-confirmation;MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", ""));
        jdbc.execute("CREATE TABLE users (id BIGINT PRIMARY KEY)");
        jdbc.execute("""
                CREATE TABLE planner_workspaces (
                    user_id BIGINT PRIMARY KEY, content LONGTEXT NOT NULL, phase VARCHAR(8), task_id CHAR(36),
                    claim_token CHAR(36), claim_until TIMESTAMP(3), updated_at TIMESTAMP(3) NOT NULL
                )
                """);
        jdbc.update("INSERT INTO users VALUES (1)");
        String request = "西安你规划一下呢";
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, new ChinaGeography());
            var workspace = new PlannerWorkspace(jdbc, json, assistant, mock(AmapItinerary.class));
            try {
                workspace.submit(1, UUID.randomUUID(), request);
                workspace.dispatch();
                var first = waitForChat(workspace);
                assertThat(first.plan()).isNull();
                assertThat(first.messages().getLast().content()).contains("几天");
                verifyNoInteractions(model);

                workspace.submit(1, UUID.randomUUID(), "3");
                workspace.dispatch();
                var confirmed = waitForChat(workspace);
                assertThat(confirmed.plan()).isNotNull();
                assertThat(confirmed.plan().days()).hasSize(3);
                assertThat(confirmed.plan().mapCity()).isEqualTo("西安市");
                assertThat(confirmed.messages()).filteredOn(message -> message.role().equals("user"))
                        .extracting(PlannerWorkspace.Message::content).containsExactly(request, "3");
            } finally {
                workspace.stop();
            }
        }
        var sent = ArgumentCaptor.forClass(ChatModelProvider.Request.class);
        verify(model, times(2)).complete(sent.capture());
        var confirmation = sent.getAllValues().getFirst().messages();
        assertThat(confirmation.get(1).content()).isEqualTo(request);
        assertThat(confirmation.getLast().content()).contains("西安市", "3 天", "行程");
        assertThat(sent.getAllValues().getLast().messages().getLast()).isEqualTo(confirmation.getLast());
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "12月 3日，帮我规划西安旅游行程。",
            "帮我规划西安游玩行程，09:30 到 12:00。",
            "帮我规划周六的西安行程。",
            "西安一日游，怎么规划？"
    })
    void leavesAlreadyTimedRequestsToTheModel(String request) throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(reply(plan(1)));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, new ChinaGeography());
            assertThat(assistant.answer(null, List.of(user(request))).plan().days()).hasSize(1);
        }
        verify(model).complete(any());
    }

    @Test
    void leavesTravelQuestionsAndChangesToAnExistingTripToTheModel() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(new ChatModelProvider.Result(
                "{\"answer\":\"可以从钟楼了解西安老城格局。\",\"plan\":null}", false), reply(plan(3)));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, new ChinaGeography());
            assertThat(assistant.answer(null, List.of(user("西安的城市规划有什么特点？"))).answer())
                    .contains("老城格局");
            assertThat(assistant.answer(plan(3), List.of(user("西安你规划一下呢"))).plan().days()).hasSize(3);
        }
        verify(model, times(2)).complete(any());
    }

    @Test
    void keepsTheCityQuestionWhenTheDurationAloneDoesNotResolveTheDestination() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(new ChatModelProvider.Result(
                "{\"answer\":\"Which city would you like to visit?\",\"plan\":null}", false));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, new ChinaGeography());
            var result = assistant.answer(null, List.of(user("Plan a trip with a focus on historic architecture."),
                    new AssistantController.Message("assistant", "How many days do you have?"), user("3")));
            assertThat(result.plan()).isNull();
            assertThat(result.answer()).contains("Which city");
        }
        verify(model).complete(any());
    }

    @Test
    void acceptsAClarificationInsteadOfRequiringAnItineraryBeforeTheCityIsKnown() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(new ChatModelProvider.Result(
                "{\"answer\":\"Which city would you like to visit?\",\"plan\":null}", false));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, new ChinaGeography());
            assertThat(assistant.answer(null, List.of(user("Plan a three-day trip."))).plan()).isNull();
        }
        verify(model).complete(any());
    }

    @Test
    void doesNotInterpretAnUnrelatedNumericAnswerAsADuration() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(reply(plan(1)));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, new ChinaGeography());
            var result = assistant.answer(null, List.of(user("西安你规划一下呢"),
                    new AssistantController.Message("assistant", "同行几个人？"), user("3")));
            assertThat(result.plan().days()).hasSize(1);
        }
        verify(model).complete(any());
    }

    @Test
    void retriesAnEditThatDropsDaysAndRetainsTheUntouchedDays() throws Exception {
        var original = plan(3);
        var proposed = new AssistantTravelPlan(original.title(), original.destination(), original.province(),
                original.city(), original.mapCity(), original.snapshot(), original.experiences(), original.localFlavors(),
                List.of(original.days().get(0), original.days().get(1),
                        day("大唐芙蓉园", "看园内的楼阁和水面，沿岸边散步。")));
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(reply(plan(1)), reply(proposed));
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var assistant = new PlannerAssistant(json, validation.getValidator(), model, new ChinaGeography());
            var result = assistant.answer(original, List.of(user("第三天重新安排，不要和原来一样。")));
            assertThat(result.plan().days()).hasSize(3);
            assertThat(result.plan().days().subList(0, 2)).isEqualTo(original.days().subList(0, 2));
            assertThat(result.plan().days().get(2).stops().getFirst().mapPlace()).isEqualTo("大唐芙蓉园");
        }
        verify(model, times(2)).complete(any());
    }

    private ChatModelProvider.Result reply(AssistantTravelPlan plan) throws Exception {
        return new ChatModelProvider.Result(json.writeValueAsString(
                new AssistantController.Reply("为你整理了三天行程。", plan)), false);
    }

    private static PlannerWorkspace.View waitForChat(PlannerWorkspace workspace) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            var state = workspace.load(1);
            if (state.phase() != PlannerWorkspace.Phase.CHAT) return state;
            Thread.sleep(20);
        }
        throw new AssertionError("Planner chat did not finish");
    }

    private static AssistantController.Message user(String content) {
        return new AssistantController.Message("user", content);
    }

    private static AssistantTravelPlan plan(int days) {
        var itinerary = List.of(day("西安钟楼", "看楼体和外墙，留意屋顶的层次。"),
                day("西安城墙", "沿城墙步行，看看城门与街道的关系。"),
                day("大雁塔", "在广场上看塔身，留意楼层逐渐收窄的轮廓。"));
        return new AssistantTravelPlan("西安三日行程", "西安", "Shaanxi", "西安", "西安市",
                "走访古城，观察建筑和街巷。", List.of("看古建筑"), "品尝陕西面食。", itinerary.subList(0, days));
    }

    private static AssistantTravelPlan.Day day(String place, String note) {
        return new AssistantTravelPlan.Day(place, List.of(new AssistantTravelPlan.Stop(
                place, place, "09:00", "11:00", note)));
    }
}
