package com.elsewhere;

import java.net.ConnectException;
import java.sql.SQLException;
import java.util.regex.Pattern;
import org.springframework.boot.diagnostics.AbstractFailureAnalyzer;
import org.springframework.boot.diagnostics.FailureAnalysis;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.datasource.init.ScriptException;

final class DatabaseStartupFailureAnalyzer extends AbstractFailureAnalyzer<SQLException> {
    private static final Pattern SIMPLE_TARGET = Pattern.compile(
            "^jdbc:mysql://([a-zA-Z0-9.-]+|\\[[a-fA-F0-9:]+\\])(?::([0-9]{1,5}))?/([a-zA-Z0-9_-]+)(?:\\?.*)?$");

    private final Environment environment;

    DatabaseStartupFailureAnalyzer(Environment environment) {
        this.environment = environment;
    }

    @Override
    protected FailureAnalysis analyze(Throwable failure, SQLException exception) {
        String url = environment.getProperty("spring.datasource.url", "");
        if (!url.startsWith("jdbc:mysql:")) return null;
        var match = SIMPLE_TARGET.matcher(url);
        String target = match.matches()
                ? match.group(1) + ":" + (match.group(2) == null ? "3306" : match.group(2)) + "/" + match.group(3)
                : "the target configured in DB_URL";

        int code = exception.getErrorCode();
        String state = exception.getSQLState();
        if (findCause(exception, ConnectException.class) != null) {
            return analysis(target, "TCP connection refused.",
                    "Start the MySQL instance for this host and port, then test its TCP listener before rerunning ElsewhereApplication.",
                    failure);
        }
        if (code == 1049) {
            return analysis(target, "The configured database does not exist on this MySQL instance.",
                    "Confirm the server and schema in DB_URL. Use the project's setup SQL only for a new database.",
                    failure);
        }
        if (code == 1044 || code == 1142 || code == 1227) {
            return analysis(target, "The authenticated account lacks database or statement privileges.",
                    "Ask the MySQL administrator to check grants for the account and target schema defined in README.",
                    failure);
        }
        if (code == 1045 || "28000".equals(state)) {
            return analysis(target, "MySQL rejected the account credentials.",
                    "Check DB_USERNAME, DB_PASSWORD and the account's matching MySQL host. Fill in backend/.env or supply the values to the backend process.",
                    failure);
        }
        if (state != null && state.startsWith("08")) {
            return analysis(target, "The JDBC connection could not be established.",
                    "Check the configured host, port and MySQL listener. If the port is reachable, check MySQL's TLS and network settings.",
                    failure);
        }
        if (findCause(failure, ScriptException.class) != null) {
            return analysis(target, "Schema initialization failed (MySQL error code " + code + ").",
                    "Check schema.sql, the existing table definitions and DDL grants. Run with debug logging to see the failing statement.",
                    failure);
        }
        return null;
    }

    private static FailureAnalysis analysis(String target, String problem, String action, Throwable cause) {
        return new FailureAnalysis("MySQL at " + target + ": " + problem, action, cause);
    }
}
