package com.elsewhere;

import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.DriverManager;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.event.EventListener;
import org.springframework.core.Ordered;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "elsewhere.desktop.runtime", havingValue = "true")
class DesktopRuntime {
    @Bean
    ApplicationRunner provisionDesktopAccounts(EditorialCatalog catalog) {
        return args -> {
            String password = System.getenv("ELSEWHERE_LOCAL_ACCOUNTS_PASSWORD");
            if (password == null) return;
            boolean reset = Boolean.parseBoolean(System.getenv("ELSEWHERE_LOCAL_ACCOUNTS_RESET_PASSWORDS"));
            int activated = catalog.provisionDesktopAccounts(password, reset);
            System.out.println("Elsewhere local editorial accounts activated: " + activated);
        };
    }

    @Bean
    FilterRegistrationBean<Filter> desktopAccess(@Value("${ELSEWHERE_DESKTOP_BACKEND_KEY}") String secret) {
        byte[] expected = secret.getBytes(StandardCharsets.UTF_8);
        Filter filter = (request, response, chain) -> {
            String provided = ((HttpServletRequest) request).getHeader("X-Elsewhere-Desktop-Backend");
            if (provided == null || !MessageDigest.isEqual(expected, provided.getBytes(StandardCharsets.UTF_8))) {
                ((HttpServletResponse) response).setStatus(403);
                return;
            }
            chain.doFilter(request, response);
        };
        var registration = new FilterRegistrationBean<>(filter);
        registration.setOrder(Ordered.HIGHEST_PRECEDENCE);
        registration.addUrlPatterns("/*");
        return registration;
    }

    @EventListener
    void ready(ApplicationReadyEvent event) {
        var context = (ServletWebServerApplicationContext) event.getApplicationContext();
        Thread.ofPlatform().name("elsewhere-desktop-parent").start(() -> {
            try {
                System.in.read();
            } catch (java.io.IOException ignored) {
                // A broken pipe also means the desktop launcher is gone.
            }
            try {
                context.close();
            } finally {
                stopDatabase();
            }
        });
        System.out.println("ELSEWHERE_DESKTOP_READY " + context.getWebServer().getPort());
    }

    private static void stopDatabase() {
        String url = System.getenv("DB_URL");
        String password = System.getenv("ELSEWHERE_DESKTOP_MYSQL_SHUTDOWN");
        if (password == null || url == null) return;
        // The shutdown account is limited to a dedicated instance and cannot select a database.
        String adminUrl = url.replace("/elsewhere?", "/?");
        try (var connection = DriverManager.getConnection(adminUrl, "elsewhere_shutdown", password);
                var statement = connection.createStatement()) {
            statement.execute("SHUTDOWN");
        } catch (java.sql.SQLException ex) {
            System.err.println("Elsewhere MySQL shutdown: " + ex.getSQLState());
        }
    }
}
