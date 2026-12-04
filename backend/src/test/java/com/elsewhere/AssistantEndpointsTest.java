package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import jakarta.servlet.http.Cookie;
import jakarta.validation.Validator;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetSocketAddress;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;

import static com.elsewhere.ApiTestRequests.post;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest({AssistantController.class, AmapController.class, AmapItineraryController.class})
@Import(PrivateAiModels.class)
@TestPropertySource(properties = {
        "AMAP_JS_KEY=test-public-key", "AMAP_SECURITY_JS_CODE=test-server-code",
        "ELSEWHERE_PLANNER_MODEL_KEY=local-probe-test-key", "ELSEWHERE_SEARCH_MODEL_URL=",
        "DEEPSEEK_ELSE_API_KEY=test-fallback-key"
})
class AssistantEndpointsTest {
    private static final AtomicInteger PROBE_STATUS = new AtomicInteger(200);
    private static final AtomicReference<String> PROBE_REQUEST = new AtomicReference<>();
    private static HttpServer upstream;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired Validator validator;
    @MockitoBean AuthService auth;
    @MockitoBean PlannerAssistant assistant;
    @MockitoBean CommunitySearchAssistant search;
    @MockitoBean AmapItinerary itinerary;

    private final Cookie session = new Cookie(AuthController.COOKIE, "test-session");

    @DynamicPropertySource
    static void provider(DynamicPropertyRegistry registry) {
        try {
            upstream = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
        upstream.createContext("/gateway/v1/models", exchange -> {
            try (exchange) {
                PROBE_REQUEST.set(exchange.getRequestMethod() + " " + exchange.getRequestURI()
                        + " " + exchange.getRequestHeaders().getFirst("Authorization"));
                exchange.sendResponseHeaders(PROBE_STATUS.get(), -1);
            }
        });
        upstream.start();
        registry.add("ELSEWHERE_PLANNER_MODEL_URL", () -> "http://127.0.0.1:" + upstream.getAddress().getPort()
                + "/gateway/v1/chat/completions");
    }

    @AfterAll
    static void stopProvider() {
        if (upstream != null) upstream.stop(0);
    }

    @BeforeEach
    void accounts() {
        when(auth.requireUser("test-session")).thenReturn(new AuthService.User(1L, "reader"));
        when(auth.requireUser(isNull())).thenThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Please sign in"));
    }

    @Test
    void plannerStatusRequiresSessionAndProbesTheConfiguredModelsUrl() throws Exception {
        PROBE_STATUS.set(200);
        PROBE_REQUEST.set(null);
        mvc.perform(get("/api/assistant/planner-status")).andExpect(status().isUnauthorized());
        assertThat(PROBE_REQUEST.get()).isNull();
        mvc.perform(get("/api/assistant/planner-status").cookie(session))
                .andExpect(status().isOk())
                .andExpect(content().json("""
                        {"provider":"private","status":"online"}
                        """, JsonCompareMode.STRICT));
        assertThat(PROBE_REQUEST.get()).isEqualTo("GET /gateway/v1/models Bearer local-probe-test-key");
    }

    @Test
    void plannerStatusReportsRejectedPrivateProbeWithoutSwitchingProviders() throws Exception {
        PROBE_STATUS.set(401);
        mvc.perform(get("/api/assistant/planner-status").cookie(session))
                .andExpect(status().isOk())
                .andExpect(content().json("""
                        {"provider":"private","status":"offline"}
                        """, JsonCompareMode.STRICT));
    }

    @ParameterizedTest
    @CsvSource({"test-fallback-key,deepseek,configured", "' ',none,unconfigured"})
    void plannerStatusUsesFallbackKeyPresenceWhenPrivateModelIsAbsent(String key, String provider, String status) {
        var models = new PrivateAiModels(json, new MockEnvironment().withProperty("DEEPSEEK_ELSE_API_KEY", key));
        var response = models.plannerStatus();
        assertThat(response.provider()).isEqualTo(provider);
        assertThat(response.status()).isEqualTo(status);
    }

    @Test
    void chatRequiresSessionAndReturnsOnlyTheAnswer() throws Exception {
        String payload = "{\"scope\":\"planner\",\"messages\":[{\"role\":\"user\",\"content\":\"What can I see in the morning?\"}]}";
        mvc.perform(post("/api/assistant/chat").contentType(MediaType.APPLICATION_JSON).content(payload))
                .andExpect(status().isUnauthorized());
        when(assistant.answer(isNull(), anyList()))
                .thenReturn(new AssistantController.Reply("Visit the Temple of Heaven.", null));
        mvc.perform(post("/api/assistant/chat").cookie(session).contentType(MediaType.APPLICATION_JSON).content(payload))
                .andExpect(status().isOk()).andExpect(content().json("{\"answer\":\"Visit the Temple of Heaven.\"}"));
        mvc.perform(post("/api/assistant/chat").cookie(session).contentType(MediaType.APPLICATION_JSON)
                        .content(payload.replace("\"role\":\"user\"", "\"role\":\"assistant\"")))
                .andExpect(status().isBadRequest());
        verify(assistant, times(1)).answer(isNull(), anyList());
    }

    @Test
    void plannerValidatesTheProviderItineraryAndReturnsItToTheClient() throws Exception {
        var provider = new PlannerAssistant(json, validator, mock(ChatModelProvider.class), new ChinaGeography());
        String generated = """
                {"answer":"Here is your plan.","plan":{"title":"One day in Hangzhou",
                "destination":"Hangzhou, China","city":"Hangzhou","province":"Zhejiang",
                "snapshot":"A lakeside day.","experiences":["West Lake"],"localFlavors":"Try Longjing tea.",
                "days":[{"title":"Lakeside","stops":[{"place":"West Lake","start":"09:00",
                "end":"11:00","notes":"Walk along the shore."}]}]}}
                """;
        var reply = provider.readPlanReply(generated);
        assertThatThrownBy(() -> provider.readPlanReply(generated.replace("11:00", "08:00")))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> provider.readPlanReply("null"))
                .isInstanceOf(ResponseStatusException.class);
        when(assistant.answer(isNull(), anyList())).thenReturn(reply);
        mvc.perform(post("/api/assistant/chat").cookie(session).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"scope\":\"planner\",\"messages\":[{\"role\":\"user\",\"content\":\"Plan one day in Hangzhou.\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.plan.title").value("One day in Hangzhou"))
                .andExpect(jsonPath("$.plan.days[0].stops[0].place").value("West Lake"));
    }

    @Test
    void sourceAndModelFailuresDoNotHideIndependentlyRetrievedPosts() throws Exception {
        var posts = mock(TravelCommunity.class);
        var web = mock(CommunityWebSearch.class);
        var model = mock(ChatModelProvider.class);
        var catalog = mock(EditorialCatalog.class);
        when(catalog.entries()).thenReturn(List.of(new EditorialCatalog.Entry("ne-temple-heaven", "北京天坛", "祈年殿",
                "北京", "北京", "Nana看海", "Temple of Heaven", List.of())));
        var assistant = new CommunitySearchAssistant(posts, catalog, web, new ChinaGeography(), model, json);
        when(posts.publishedSearchDocuments(anyList())).thenThrow(new DataAccessResourceFailureException("unavailable"));
        when(web.search(anyString())).thenReturn(new CommunityWebSearch.Result("unavailable", List.of()));
        when(model.complete(any())).thenThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY));
        var reply = assistant.answer(List.of(new AssistantController.Message("user", "结合社区帖子和网上信息，推荐北京天坛。")));
        var result = reply.search();
        assertThat(reply.answer()).startsWith("找到 1 篇相关社区精选帖");
        assertThat(result.communityStatus()).isEqualTo("found");
        assertThat(result.publishedStatus()).isEqualTo("unavailable");
        assertThat(result.webStatus()).isEqualTo("unavailable");
        assertThat(result.modelStatus()).isEqualTo("unavailable");
        assertThat(result.posts()).extracting(CommunitySearchAssistant.RelatedPost::id).contains("ne-temple-heaven");
        assertThat(result.sources()).isEmpty();

        doThrow(new AiServiceOffline()).when(model).complete(any());
        var offline = assistant.answer(List.of(new AssistantController.Message("user", "结合社区帖子和网上信息，推荐北京天坛。"))).search();
        assertThat(offline.modelStatus()).isEqualTo("offline");
        assertThat(offline.posts()).isEqualTo(result.posts());
    }

    @Test
    void editorialRecommendationsAndChatOpeningUseTheSameSearchResults() throws Exception {
        var catalog = mock(EditorialCatalog.class);
        var model = mock(ChatModelProvider.class);
        var web = mock(CommunityWebSearch.class);
        when(catalog.entries()).thenReturn(List.of(new EditorialCatalog.Entry("ne-temple-heaven", "北京天坛", "祈年殿",
                "北京", "北京", "Nana看海", "Temple of Heaven", List.of())));
        var searchAssistant = new CommunitySearchAssistant(mock(TravelCommunity.class), catalog, web, new ChinaGeography(), model, json);
        var recommendation = new AssistantController.Message("user", "北京的帖子推荐几个呢");

        var reply = searchAssistant.answer(List.of(recommendation));
        assertThat(reply.answer()).isEqualTo("找到 1 篇相关社区精选帖，点开下方卡片可以查看原帖。");
        assertThat(reply.search().communityStatus()).isEqualTo("found");
        assertThat(reply.search().publishedStatus()).isEqualTo("empty");
        assertThat(reply.search().posts()).extracting(CommunitySearchAssistant.RelatedPost::id).containsExactly("ne-temple-heaven");
        verifyNoInteractions(model, web);

        when(model.complete(any())).thenReturn(new ChatModelProvider.Result("天坛的祈年殿值得看 [P1]。", false));
        var followUp = searchAssistant.answer(List.of(recommendation,
                new AssistantController.Message("assistant", "没有帖子 [publishedStatus: empty]。"),
                new AssistantController.Message("user", "这些帖子里哪里适合看古建筑？")));
        assertThat(followUp.answer()).startsWith(reply.answer()).endsWith("天坛的祈年殿值得看 [P1]。");
        var request = org.mockito.ArgumentCaptor.forClass(ChatModelProvider.Request.class);
        verify(model).complete(request.capture());
        assertThat(request.getValue().messages()).hasSize(2);
        var evidence = json.readTree(request.getValue().messages().getLast().content());
        assertThat(evidence.path("priorTopic").asText()).isEqualTo(recommendation.content());
        assertThat(evidence.path("evidence").get(0).path("title").asText()).isEqualTo("北京天坛");
        assertThat(evidence.has("publishedStatus")).isFalse();
    }

    @Test
    void routesRequireAuthenticationAndKeepOnlyRealProviderGeometry() throws Exception {
        String plan = "{\"city\":\"北京\",\"days\":[{\"stops\":[{\"label\":\"故宫\",\"query\":\"故宫博物院\"}]}]}";
        mvc.perform(post("/api/amap/itinerary").contentType(MediaType.APPLICATION_JSON).content(plan))
                .andExpect(status().isUnauthorized());
        when(itinerary.map(any())).thenReturn(new AmapItinerary.Result("unresolved", List.of()));
        mvc.perform(post("/api/amap/itinerary").cookie(session).contentType(MediaType.APPLICATION_JSON).content(plan))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("unresolved"));
        mvc.perform(post("/api/amap/itinerary").cookie(session).contentType(MediaType.APPLICATION_JSON)
                        .content(plan.replace("{\"label\":\"故宫\",\"query\":\"故宫博物院\"}", "")))
                .andExpect(status().isBadRequest());
        var data = json.readTree("""
                {"route":{"paths":[{"steps":[{"polyline":"116.4,39.9;116.41,39.91"},
                 {"polyline":"116.41,39.91;999,999;116.42,39.92"}]}]}}
                """);
        assertThat(AmapItinerary.readPath(data)).containsExactly(new AmapItinerary.Point(116.4, 39.9),
                new AmapItinerary.Point(116.41, 39.91), new AmapItinerary.Point(116.42, 39.92));
        assertThat(AmapItinerary.readPath(json.createObjectNode())).isEmpty();
    }

    @Test
    void mapConfigExposesOnlyThePublicKeyAndLimitsProxyPaths() throws Exception {
        mvc.perform(get("/api/amap/config")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/amap/config").cookie(session))
                .andExpect(status().isOk()).andExpect(content().string("{\"key\":\"test-public-key\"}"));
        mvc.perform(get("/_AMapService/v3/geocode/geo").cookie(session))
                .andExpect(status().isNotFound());
        var target = AmapController.target("/v3/log/init", Map.of("callback", new String[]{"mapReady"}), "test-public-key", "server-only");
        assertThat(target.getHost()).isEqualTo("restapi.amap.com");
        assertThat(target.getRawQuery()).contains("callback=mapReady", "key=test-public-key", "jscode=server-only");
        assertThatThrownBy(() -> AmapController.target("/v4/map/styles", Map.of("key", new String[]{"another-key"}), "expected", "server-only"))
                .isInstanceOf(ResponseStatusException.class);
    }
}
