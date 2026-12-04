package com.elsewhere;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

final class AiServiceOffline extends ResponseStatusException {
    AiServiceOffline() {
        super(HttpStatus.SERVICE_UNAVAILABLE, "AI 暂时连不上。如果 GPU 实例未开机，请在开机后重试。");
    }
}
