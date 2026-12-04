package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.validation.Validation;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.function.Predicate;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class PlannerDescriptionTest {
    private static final String TEMPLATE = "体验当地的自然风光与人文风情，拍照留念。";
    private static final String PALACE_NOTE = "从午门进入，沿中轴线看太和殿的屋脊，再到御花园辨认古柏和叠石。";
    private static final String TEMPLE_NOTE = "先绕祈年殿看蓝色琉璃瓦，再走丹陛桥，比较南北两端台基的高度。";
    private static final String SUMMARY = "上午沿宫城中轴线看宫殿，下午到天坛比较两处礼仪建筑的形制。";
    private static final String TEMPLE_TIPS = "丹陛桥遮阴少，可以带水，从祈年殿附近安排歇脚。";
    private final ObjectMapper json = new ObjectMapper();
    private final ChinaGeography geography = new ChinaGeography();

    @Test
    void retriesGenericDuplicateNotesAndAcceptsPlaceSpecificDescriptions() throws Exception {
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(
                output(itinerary(TEMPLATE, TEMPLATE)),
                output(detailedItinerary()));

        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var planner = new PlannerAssistant(json, validation.getValidator(), model, geography);
            var reply = planner.answer(null, user("规划北京一日游，景点介绍具体一点。"));
            var day = json.valueToTree(reply.plan()).path("days").path(0);
            var stops = day.path("stops");
            assertThat(stops.path(0).path("notes").asText()).isEqualTo(PALACE_NOTE);
            assertThat(stops.path(1).path("notes").asText()).isEqualTo(TEMPLE_NOTE);
            assertThat(day.path("summary").asText()).isEqualTo(SUMMARY);
            assertThat(stops.path(1).path("tips").asText()).isEqualTo(TEMPLE_TIPS);
        }
        verify(model, times(2)).complete(any());
    }

    @Test
    void readsExistingItineraryPayloadWithoutTheNewDescriptionFields() throws Exception {
        var existing = itinerary(PALACE_NOTE, TEMPLE_NOTE);
        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var planner = new PlannerAssistant(json, validation.getValidator(), mock(ChatModelProvider.class), geography);
            var plan = planner.readPlanReply(existing.toString()).plan();
            assertThat(plan.days().getFirst().stops()).extracting(AssistantTravelPlan.Stop::notes)
                    .containsExactly(PALACE_NOTE, TEMPLE_NOTE);
            assertThat(plan.days().getFirst().stops()).extracting(AssistantTravelPlan.Stop::start)
                    .containsExactly("09:00", "13:00");
        }
    }

    @Test
    void keepsPlacesAndTimesWhenTheUserOnlyAsksForBetterDescriptions() throws Exception {
        var existing = json.treeToValue(itinerary("参观宫殿。", "参观天坛。").path("plan"), AssistantTravelPlan.class);
        var enriched = itinerary(PALACE_NOTE, TEMPLE_NOTE);
        var changedTime = enriched.deepCopy();
        var first = (ObjectNode) changedTime.path("plan").path("days").path(0).path("stops").path(0);
        first.put("start", "08:30");
        first.put("end", "10:30");
        var model = mock(ChatModelProvider.class);
        when(model.complete(any())).thenReturn(output(changedTime), output(enriched));

        try (var validation = Validation.buildDefaultValidatorFactory()) {
            var planner = new PlannerAssistant(json, validation.getValidator(), model, geography);
            var reply = planner.answer(existing, user("只把景点介绍写得具体一点，景点、顺序和游览时间不要改。"));
            assertThat(reply.plan().days().getFirst().stops()).extracting(
                            AssistantTravelPlan.Stop::place, AssistantTravelPlan.Stop::mapPlace,
                            AssistantTravelPlan.Stop::start, AssistantTravelPlan.Stop::end,
                            AssistantTravelPlan.Stop::notes)
                    .containsExactly(
                            tuple("故宫博物院", "故宫博物院", "09:00", "11:00", PALACE_NOTE),
                            tuple("天坛", "天坛公园", "13:00", "15:00", TEMPLE_NOTE));
        }
    }

    @Test
    void keepsTheSavedItineraryWhenTheRetriedDescriptionsAreStillDuplicated() throws Exception {
        var model = mock(ChatModelProvider.class);
        var bad = output(itinerary(TEMPLATE, TEMPLATE));
        when(model.complete(any())).thenReturn(output(itinerary(PALACE_NOTE, TEMPLE_NOTE)), bad, bad);
        var maps = mock(AmapItinerary.class);
        when(maps.map(any())).thenReturn(new AmapItinerary.Result("ready", List.of()));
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
                workspace.submit(1, UUID.randomUUID(), "规划北京一日游。");
                var saved = await(workspace, view -> view.phase() == null && view.routes() != null);
                assertThat(saved.plan().days().getFirst().stops()).extracting(AssistantTravelPlan.Stop::notes)
                        .containsExactly(PALACE_NOTE, TEMPLE_NOTE);

                String edit = "请把现有行程的景点介绍写得具体一点。";
                workspace.submit(1, UUID.randomUUID(), edit);
                var result = await(workspace, view -> view.phase() == null);
                assertThat(result.error()).isNotBlank();
                assertThat(result.plan()).isEqualTo(saved.plan());
                assertThat(result.routes()).isEqualTo(saved.routes());
                assertThat(result.messages()).isEqualTo(saved.messages());
                assertThat(result.prompt()).isEqualTo(edit);
            } finally {
                workspace.stop();
            }
        }
        verify(model, times(3)).complete(any());
        verify(maps).map(any());
    }

    private ObjectNode detailedItinerary() throws Exception {
        var response = itinerary(PALACE_NOTE, TEMPLE_NOTE);
        var day = (ObjectNode) response.path("plan").path("days").path(0);
        day.put("summary", SUMMARY);
        ((ObjectNode) day.path("stops").path(1)).put("tips", TEMPLE_TIPS);
        return response;
    }

    private ObjectNode itinerary(String firstNote, String secondNote) throws Exception {
        var response = (ObjectNode) json.readTree("""
                {
                  "answer": "行程已整理。",
                  "plan": {
                    "title": "北京一日游", "destination": "北京", "province": "Beijing",
                    "city": "北京", "mapCity": "北京市", "snapshot": "在北京看两处礼仪建筑。",
                    "experiences": ["从午门进入宫城", "沿丹陛桥走到天坛"], "localFlavors": "尝尝北京小吃。",
                    "days": [{
                      "title": "北京中轴线",
                      "stops": [
                        {"place": "故宫博物院", "mapPlace": "故宫博物院", "start": "09:00", "end": "11:00"},
                        {"place": "天坛", "mapPlace": "天坛公园", "start": "13:00", "end": "15:00"}
                      ]
                    }]
                  }
                }
                """);
        var stops = response.path("plan").path("days").path(0).path("stops");
        ((ObjectNode) stops.path(0)).put("notes", firstNote);
        ((ObjectNode) stops.path(1)).put("notes", secondNote);
        return response;
    }

    private static ChatModelProvider.Result output(ObjectNode reply) {
        return new ChatModelProvider.Result(reply.toString(), false);
    }

    private static List<AssistantController.Message> user(String message) {
        return List.of(new AssistantController.Message("user", message));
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
}
