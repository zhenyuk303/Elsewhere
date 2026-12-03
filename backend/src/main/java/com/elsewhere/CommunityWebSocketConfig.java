package com.elsewhere;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration
@EnableWebSocket
class CommunityWebSocketConfig implements WebSocketConfigurer {
    private final CommunitySocket socket;

    CommunityWebSocketConfig(CommunitySocket socket) { this.socket = socket; }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(socket, "/api/community/realtime").addInterceptors(socket);
    }
}
