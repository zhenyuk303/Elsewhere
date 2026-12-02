package com.elsewhere;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;

final class LocalMySqlStartup implements ApplicationContextInitializer<ConfigurableApplicationContext> {
    private static final Logger log = LoggerFactory.getLogger(LocalMySqlStartup.class);
    private static final String TASK = "Elsewhere Local MySQL";
    private static final String LOCAL_DATABASE = "jdbc:mysql://127.0.0.1:13306/elsewhere";
    private static final InetSocketAddress ADDRESS = new InetSocketAddress("127.0.0.1", 13306);
    private static final Duration WAIT = Duration.ofSeconds(40);

    @Override
    public void initialize(ConfigurableApplicationContext context) {
        var environment = context.getEnvironment();
        if (!environment.getProperty("ELSEWHERE_START_LOCAL_MYSQL", Boolean.class, false)) return;

        String url = environment.getProperty("spring.datasource.url", "");
        String windows = System.getenv("SystemRoot");
        if (windows == null || !System.getProperty("os.name", "").toLowerCase(Locale.ROOT).startsWith("windows")
                || !url.split("\\?", 2)[0].equals(LOCAL_DATABASE)) {
            log.warn("Local MySQL startup requires Windows and {}. Check ELSEWHERE_START_LOCAL_MYSQL.", LOCAL_DATABASE);
            return;
        }
        if (ready()) return;

        long deadline = System.nanoTime() + WAIT.toNanos();
        log.info("Starting or waiting for local MySQL task '{}'.", TASK);
        try {
            var task = new ProcessBuilder(Path.of(windows, "System32", "schtasks.exe").toString(),
                    "/Run", "/TN", TASK)
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .redirectError(ProcessBuilder.Redirect.DISCARD)
                    .start();
            if (!task.waitFor(5, TimeUnit.SECONDS)) {
                task.destroyForcibly();
                log.warn("Windows did not acknowledge the MySQL task start request in time.");
            } else if (task.exitValue() != 0) {
                log.warn("Windows returned exit code {} for the MySQL task start request.", task.exitValue());
            }
        } catch (IOException ex) {
            log.warn("Could not request the local MySQL task. Check '{}' in Task Scheduler.", TASK);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return;
        }

        while (System.nanoTime() < deadline) {
            if (ready()) {
                log.info("Local MySQL is ready on 127.0.0.1:13306.");
                return;
            }
            try {
                Thread.sleep(400);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                return;
            }
        }
        log.warn("Local MySQL did not become ready within {} seconds. Check task '{}' and its MySQL error log.",
                WAIT.toSeconds(), TASK);
    }

    private static boolean ready() {
        try (var socket = new Socket()) {
            socket.connect(ADDRESS, 250);
            socket.setSoTimeout(400);
            byte[] greeting = socket.getInputStream().readNBytes(5);
            // MySQL starts with packet sequence 0 and protocol version 10.
            return greeting.length == 5 && greeting[3] == 0 && greeting[4] == 10;
        } catch (IOException ex) {
            return false;
        }
    }
}
