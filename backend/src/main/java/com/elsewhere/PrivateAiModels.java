package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

@Component
class PrivateAiModels {
    private final PrivateAiClient planner;
    private final PrivateAiClient search;

    PrivateAiModels(ObjectMapper json, Environment env) {
        planner = client(json, env, "ELSEWHERE_PLANNER_MODEL_", "qwen3-14b-guidance-geo-v2");
        search = client(json, env, "ELSEWHERE_SEARCH_MODEL_", "qwen3-14b-elsewhere-search");
        LoggerFactory.getLogger(PrivateAiModels.class).info("Private AI provider enabled for Guidance={}, Search={}",
                planner.enabled(), search.enabled());
    }

    ChatModelProvider planner(ChatModelProvider fallback) {
        return planner.enabled() ? planner : fallback;
    }

    ChatModelProvider search(ChatModelProvider fallback) {
        return search.enabled() ? search : fallback;
    }

    private static PrivateAiClient client(ObjectMapper json, Environment env, String prefix, String defaultModel) {
        String key = env.getProperty(prefix + "KEY", "");
        if (key.isBlank()) key = env.getProperty("ELSEWHERE_PRIVATE_AI_KEY", "");
        return new PrivateAiClient(json, env.getProperty(prefix + "URL", ""),
                key, env.getProperty(prefix + "ID", defaultModel));
    }
}
