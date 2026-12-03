package com.elsewhere;

import java.util.List;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

@Component
class CommunityPresence {
    private static final long TTL = 90_000;
    private static final DefaultRedisScript<Long> TOUCH = new DefaultRedisScript<>("""
            redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
            redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
            return redis.call('PEXPIRE', KEYS[1], ARGV[4])
            """, Long.class);
    private final StringRedisTemplate redis;

    CommunityPresence(StringRedisTemplate redis) {
        this.redis = redis;
    }

    void touch(long user, String connection) {
        long now = System.currentTimeMillis();
        try {
            redis.execute(TOUCH, List.of(key(user)), Long.toString(now), Long.toString(now + TTL), connection, Long.toString(TTL));
        } catch (DataAccessException ignored) { /* Presence is optional. */ }
    }

    void remove(long user, String connection) {
        try { redis.opsForZSet().remove(key(user), connection); }
        catch (DataAccessException ignored) { /* The connection's lease will expire. */ }
    }

    String status(long user) {
        try {
            Long count = redis.opsForZSet().count(key(user), System.currentTimeMillis() + 1, Double.POSITIVE_INFINITY);
            if (count != null) return count > 0 ? "online" : "offline";
        } catch (DataAccessException ignored) { /* The UI reports unknown. */ }
        return "unknown";
    }

    private String key(long user) { return "elsewhere:presence:v1:" + user; }
}
