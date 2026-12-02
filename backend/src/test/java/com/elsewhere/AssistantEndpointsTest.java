package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import jakarta.validation.Validator;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;

import static com.elsewhere.ApiTestRequests.post;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest({AssistantController.class, AmapController.class})
@TestPropertySource(properties = {"AMAP_JS_KEY=test-public-key", "AMAP_SECURITY_JS_CODE=test-server-code"})
class AssistantEndpointsTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired Validator validator;
    @MockitoBean AuthService auth;
    @MockitoBean DeepSeekAssistant assistant;

    private final Cookie session = new Cookie(AuthController.COOKIE, "test-session");

    @BeforeEach
    void accounts() {
        when(auth.requireUser("test-session")).thenReturn(new AuthService.User(1L, "reader"));
        when(auth.requireUser(isNull())).thenThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Please sign in"));
    }

    @Test
    void chatRequiresSessionAndReturnsOnlyTheAnswer() throws Exception {
        String payload = "{\"scope\":\"planner\",\"messages\":[{\"role\":\"user\",\"content\":\"What can I see in the morning?\"}]}";
        mvc.perform(post("/api/assistant/chat").contentType(MediaType.APPLICATION_JSON).content(payload))
                .andExpect(status().isUnauthorized());
        when(assistant.answer(eq("planner"), isNull(), anyList()))
                .thenReturn(new AssistantController.Reply("Visit the Temple of Heaven.", null));
        mvc.perform(post("/api/assistant/chat").cookie(session).contentType(MediaType.APPLICATION_JSON).content(payload))
                .andExpect(status().isOk()).andExpect(content().json("{\"answer\":\"Visit the Temple of Heaven.\"}"));
        mvc.perform(post("/api/assistant/chat").cookie(session).contentType(MediaType.APPLICATION_JSON)
                        .content(payload.replace("\"role\":\"user\"", "\"role\":\"assistant\"")))
                .andExpect(status().isBadRequest());
        verify(assistant, times(1)).answer(anyString(), isNull(), anyList());
    }

    @Test
    void plannerValidatesTheProviderItineraryAndReturnsItToTheClient() throws Exception {
        var provider = new DeepSeekAssistant(json, validator, "");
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
        when(assistant.answer(eq("planner"), isNull(), anyList())).thenReturn(reply);
        mvc.perform(post("/api/assistant/chat").cookie(session).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"scope\":\"planner\",\"messages\":[{\"role\":\"user\",\"content\":\"Plan one day in Hangzhou.\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.plan.title").value("One day in Hangzhou"))
                .andExpect(jsonPath("$.plan.days[0].stops[0].place").value("West Lake"));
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
