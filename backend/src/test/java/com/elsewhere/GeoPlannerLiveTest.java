package com.elsewhere;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static com.elsewhere.ApiTestRequests.post;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@EnabledIfEnvironmentVariable(named = "ELSEWHERE_GEO_LIVE_TEST", matches = "1")
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:geo-planner-live;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
        "spring.datasource.username=sa", "spring.datasource.password=", "ELSEWHERE_START_LOCAL_MYSQL=false"
})
@AutoConfigureMockMvc
class GeoPlannerLiveTest {
    private static final String PATH = "/api/assistant/planner-workspace";
    @Autowired MockMvc mvc;
    @Autowired AuthService auth;
    @Autowired ObjectMapper json;
    @Autowired ChatModelProvider fallback;
    @Autowired PrivateAiModels privateModels;

    @Test
    void clarifiesTheTripThenCompletesItInTheSameWorkspace() throws Exception {
        assertThat(privateModels.planner(fallback)).isInstanceOf(PrivateAiClient.class);
        var user = account();
        var first = submit(user, "去北京规划一下呢");
        assertThat(first.path("plan").isNull()).isTrue();
        assertThat(first.path("messages").get(1).path("content").asText()).containsPattern("几天|天数|多少天|多久");
        var second = submit(user, "一天，上午去天坛，下午去景山公园。");
        assertThat(second.path("plan").path("mapCity").asText()).isEqualTo("北京市");
        assertThat(second.path("plan").path("days").size()).isEqualTo(1);
        assertThat(second.path("messages").size()).isEqualTo(4);
    }

    @Test
    void resolvesXiamenStopsAndRetrievesARoadRouteWithAmap() throws Exception {
        assertThat(privateModels.planner(fallback)).isInstanceOf(PrivateAiClient.class);
        var user = account();
        var result = submit(user, "厦门只玩一天，上午安排厦门园林植物园，下午去南普陀寺。不要把福州的上下杭安排进来。");
        var plan = result.path("plan");
        assertThat(plan.path("mapCity").asText()).isEqualTo("厦门市");
        var stops = plan.path("days").get(0).path("stops");
        assertThat(stops.size()).isEqualTo(2);
        assertThat(stops.get(0).path("mapPlace").asText()).contains("植物园");
        assertThat(stops.get(1).path("mapPlace").asText()).contains("南普陀寺");
        var route = result.path("routes");
        assertThat(route.path("status").asText()).isEqualTo("ready");
        var day = route.path("days").get(0);
        assertThat(day.path("stops").get(0).path("position").isObject()).isTrue();
        assertThat(day.path("stops").get(1).path("position").isObject()).isTrue();
        assertThat(day.path("legs").get(0).path("path").size()).isGreaterThan(1);
        mvc.perform(post(PATH + "/undo").cookie(user)).andExpect(status().isOk());
    }

    @Test
    void answersACommunityQuestionFromRetrievedEvidenceWithThePrivateSearchModel() throws Exception {
        assertThat(privateModels.search(fallback)).isInstanceOf(PrivateAiClient.class);
        var prompt = new AssistantController.Message("user", "参考社区帖子，说说北京天坛适合看什么？");
        var result = mvc.perform(post("/api/assistant/chat").cookie(account()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("scope", "community", "messages", List.of(prompt)))))
                .andExpect(status().isOk()).andReturn();
        var response = json.readTree(result.getResponse().getContentAsByteArray());
        assertThat(response.path("search").path("modelStatus").asText()).isEqualTo("ok");
        assertThat(response.path("search").path("posts").size()).isPositive();
    }

    private Cookie account() {
        var signed = auth.register("geo_" + UUID.randomUUID().toString().substring(0, 12),
                "Aa1!" + UUID.randomUUID(), null);
        return new Cookie(AuthController.COOKIE, signed.token());
    }

    private JsonNode submit(Cookie user, String prompt) throws Exception {
        mvc.perform(post(PATH + "/messages").cookie(user).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("id", UUID.randomUUID(), "content", prompt))))
                .andExpect(status().isAccepted());
        var deadline = Instant.now().plus(Duration.ofSeconds(110));
        while (Instant.now().isBefore(deadline)) {
            var result = mvc.perform(get(PATH).cookie(user)).andExpect(status().isOk()).andReturn();
            var state = json.readTree(result.getResponse().getContentAsByteArray());
            if (state.path("phase").isNull()) {
                assertThat(state.path("error").asText("")).isEmpty();
                return state;
            }
            Thread.sleep(350);
        }
        throw new AssertionError("The planner workspace did not complete.");
    }
}
