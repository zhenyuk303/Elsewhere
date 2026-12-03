package com.elsewhere;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;
import org.springframework.web.util.WebUtils;

@Component
class CommunitySocket extends TextWebSocketHandler implements HandshakeInterceptor {
    private record Identity(long id, String token) {}
    private record Connection(Identity user, String lease, WebSocketSession socket) {}
    private static final String IDENTITY = CommunitySocket.class.getName();
    private final Map<String, Connection> connections = new ConcurrentHashMap<>();
    private final AuthService auth;
    private final CommunityPresence presence;
    private final ObjectMapper json;

    CommunitySocket(AuthService auth, CommunityPresence presence, ObjectMapper json) {
        this.auth = auth;
        this.presence = presence;
        this.json = json;
    }

    @Override
    public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response,
                                   WebSocketHandler handler, Map<String, Object> attributes) {
        if (!(request instanceof ServletServerHttpRequest servlet) || request.getHeaders().getOrigin() == null
                || "cross-site".equals(request.getHeaders().getFirst("Sec-Fetch-Site"))) {
            response.setStatusCode(HttpStatus.FORBIDDEN);
            return false;
        }
        var cookie = WebUtils.getCookie(servlet.getServletRequest(), AuthController.COOKIE);
        try {
            if (cookie == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
            attributes.put(IDENTITY, new Identity(auth.requireUser(cookie.getValue()).id(), cookie.getValue()));
            return true;
        } catch (ResponseStatusException ex) {
            response.setStatusCode(ex.getStatusCode());
            return false;
        }
    }

    @Override
    public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response, WebSocketHandler handler, Exception failure) {}

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        session.setTextMessageSizeLimit(128);
        var user = (Identity) session.getAttributes().get(IDENTITY);
        var connection = new Connection(user, UUID.randomUUID().toString(),
                new ConcurrentWebSocketSessionDecorator(session, 3_000, 32_768));
        connections.put(session.getId(), connection);
        renew(connection);
    }

    @Override
    protected void handleTextMessage(WebSocketSession socket, TextMessage text) throws IOException {
        var connection = connections.get(socket.getId());
        if (connection == null) return;
        if (!"heartbeat".equals(text.getPayload())) {
            socket.close(CloseStatus.POLICY_VIOLATION);
            return;
        }
        if (!isAuthenticated(connection)) {
            close(connection);
            return;
        }
        renew(connection);
        push(connection, new TextMessage("{\"type\":\"heartbeat\"}"));
    }

    @Override
    public void afterConnectionClosed(WebSocketSession socket, CloseStatus status) {
        var connection = connections.remove(socket.getId());
        if (connection != null) {
            synchronized (connection) {
                presence.remove(connection.user.id, connection.lease);
            }
        }
    }

    @Override
    public void handleTransportError(WebSocketSession socket, Throwable failure) {
        var connection = connections.get(socket.getId());
        if (connection != null) close(connection);
    }

    private void renew(Connection connection) {
        synchronized (connection) {
            if (connections.get(connection.socket.getId()) == connection) presence.touch(connection.user.id, connection.lease);
        }
    }

    private boolean isAuthenticated(Connection connection) {
        try { return auth.requireUser(connection.user.token).id() == connection.user.id; }
        catch (RuntimeException ex) { return false; }
    }

    @TransactionalEventListener
    public void committed(DirectMessages.Committed event) {
        var message = event.message();
        TextMessage frame;
        try { frame = new TextMessage(json.writeValueAsString(Map.of("type", "message", "message", message))); }
        catch (JsonProcessingException ex) { return; }
        for (Connection connection : connections.values()) {
            long user = connection.user.id;
            if (user != message.senderId() && user != message.recipientId()) continue;
            if (isAuthenticated(connection)) push(connection, frame);
            else close(connection);
        }
    }

    private void push(Connection connection, TextMessage frame) {
        try {
            if (connection.socket.isOpen()) connection.socket.sendMessage(frame);
        } catch (IOException | RuntimeException ex) {
            close(connection);
        }
    }

    private void close(Connection connection) {
        try { connection.socket.close(CloseStatus.POLICY_VIOLATION); }
        catch (IOException | RuntimeException ignored) { /* The connection lease still expires. */ }
        afterConnectionClosed(connection.socket, CloseStatus.POLICY_VIOLATION);
    }
}
