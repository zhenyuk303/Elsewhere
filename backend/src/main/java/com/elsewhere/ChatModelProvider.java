package com.elsewhere;

import java.time.Duration;
import java.util.List;

interface ChatModelProvider {
    record Message(String role, String content) {}
    record Request(List<Message> messages, boolean jsonOutput, int maxTokens, Duration timeout) {}
    record Result(String content, boolean truncated) {}

    Result complete(Request request);
}
