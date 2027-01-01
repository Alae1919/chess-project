package com.chess.security;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

/** Writes to the owner's Telegram, in the background. Without the two settings it does nothing. */
@Component
public class TelegramNotifier {

    private static final Logger log = LoggerFactory.getLogger(TelegramNotifier.class);

    private final String token;
    private final String chatId;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    public TelegramNotifier(@Value("${app.security.telegram-bot-token:}") String token,
                            @Value("${app.security.telegram-chat-id:}") String chatId) {
        this.token  = token.trim();
        this.chatId = chatId.trim();
    }

    public void send(String text) {
        if (token.isEmpty() || chatId.isEmpty()) return;
        try {
            var request = HttpRequest.newBuilder(URI.create("https://api.telegram.org/bot" + token + "/sendMessage"))
                .timeout(Duration.ofSeconds(10))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString("chat_id=" + encode(chatId) + "&text=" + encode(text)))
                .build();
            http.sendAsync(request, HttpResponse.BodyHandlers.discarding()).whenComplete((response, error) -> {
                // the error's name only: its message can hold the address, and so the bot token
                if (error != null) log.error("Security message not sent: {}", error.getClass().getSimpleName());
                else if (response.statusCode() != 200) {
                    log.error("Security message refused by Telegram: {}", response.statusCode());
                }
            });
        } catch (RuntimeException e) {
            log.error("Security message not sent: {}", e.getClass().getSimpleName());
        }
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
