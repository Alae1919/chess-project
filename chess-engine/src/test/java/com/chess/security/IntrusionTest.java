package com.chess.security;

import com.chess.ChessApplication;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.ObjectMapper;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Malicious visitors: what is noticed, what is blocked, and what everybody else can still do. */
@SpringBootTest(classes = ChessApplication.class, properties = "app.rate-limit.auth-per-minute=1000")
@AutoConfigureMockMvc
@DisplayName("Malicious visitors")
class IntrusionTest {

    private static final String BAD = "203.0.114.7";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired IntrusionGuard guard;
    @MockitoBean TelegramNotifier telegram;

    @BeforeEach
    void startAfresh() { guard.forget(); }

    private static RequestPostProcessor from(String address) {
        return request -> { request.setRemoteAddr(address); return request; };
    }

    private void probe(int times, String address, String site) throws Exception {
        for (int i = 0; i < times; i++) {
            mvc.perform(get("/api/security/probe").with(from(address))
                .header("X-Original-URI", "/" + i + ".php").header("Sec-Fetch-Site", site));
        }
    }

    private int statusOf(MockHttpServletRequestBuilder request, String address) throws Exception {
        return mvc.perform(request.with(from(address))).andReturn().getResponse().getStatus();
    }

    /** A signed-out visitor normally gets a 401 here. */
    private boolean blocked(String address) throws Exception {
        return statusOf(get("/api/users/me"), address) == 403;
    }

    private int login(String email, String address) throws Exception {
        return statusOf(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
            .content("{\"email\":\"" + email + "\",\"password\":\"wrong-password\"}"), address);
    }

    private String register(String email) throws Exception {
        var body = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
            .content("{\"username\":\"i_" + UUID.randomUUID().toString().substring(0, 8) + "\",\"email\":\"" + email
                + "\",\"password\":\"secret123\"}")).andExpect(status().isCreated()).andReturn();
        return json.readTree(body.getResponse().getContentAsString()).get("accessToken").asText();
    }

    private static String email() { return "intr-" + UUID.randomUUID() + "@example.com"; }

    @Test
    @DisplayName("a scanner is blocked, without a message, and counted in the summary; a signed-in neighbour plays on")
    void scanner() throws Exception {
        String token = register(email());
        probe(4, BAD, "none");
        assertFalse(blocked(BAD));
        probe(5, BAD, "none");
        assertTrue(blocked(BAD));
        assertFalse(blocked("198.51.101.9"));
        assertEquals(200, statusOf(get("/api/users/me").header("Authorization", "Bearer " + token), BAD));
        assertEquals(403, login(email(), BAD));
        verifyNoInteractions(telegram);

        guard.sendSummary();
        guard.sendSummary();   // nothing new since
        verify(telegram, times(1)).send(contains("1 × cherche des fichiers"));
    }

    @Test
    @DisplayName("neither another site's page nor our own proxy gets anyone blocked")
    void nobodyElseIsBlocked() throws Exception {
        probe(8, BAD, "cross-site");
        assertFalse(blocked(BAD));
        probe(8, "172.18.0.5", "none");
        assertFalse(blocked("172.18.0.5"));
    }

    @Test
    @DisplayName("trying many accounts blocks the address; the message shortens it")
    void manyAccounts() throws Exception {
        for (int i = 0; i < 10; i++) assertEquals(400, login(email(), BAD));
        assertTrue(blocked(BAD));
        verify(telegram, times(1)).send(argThat(m -> m.contains("203.0.114.x") && !m.contains(BAD)));
    }

    @Test
    @DisplayName("guessing one account's password from many addresses is reported, by id and not by email")
    void oneAccount() throws Exception {
        String email = email();
        register(email);
        for (int i = 1; i <= 9; i++) login(email, "203.0.114." + i);
        verifyNoInteractions(telegram);
        login(email, "203.0.114.10");
        verify(telegram, times(1)).send(argThat(m -> m.contains("Compte ") && !m.contains(email)));
        assertFalse(blocked("203.0.114.10"));
    }

    @Test
    @DisplayName("attack code in the address blocks it")
    void payload() throws Exception {
        for (String q : new String[] {"1' OR '1'='1", "x UNION SELECT password", "../../etc/passwd"}) {
            statusOf(get("/api/users/me").queryParam("q", q), BAD);
        }
        assertTrue(blocked(BAD));
        for (String q : new String[] {"select", "trade union", "d'or", "/game/a?x=1"}) {
            assertFalse(IntrusionFilter.PAYLOAD.matcher(q).find(), q);
        }
    }

    @Test
    @DisplayName("opening other people's games is reported and blocks nobody")
    void othersGames() throws Exception {
        String owner = register(email());
        String thief = register(email());
        for (int i = 0; i < 10; i++) {
            var game = mvc.perform(post("/api/games").header("Authorization", "Bearer " + owner)
                .contentType(MediaType.APPLICATION_JSON).content("{\"mode\":\"local\",\"timeControl\":{\"type\":\"unlimited\",\"initialMs\":0,\"incrementMs\":0}}")).andReturn().getResponse();
            String id = json.readTree(game.getContentAsString()).get("id").asText();
            assertEquals(403, statusOf(get("/api/games/" + id).header("Authorization", "Bearer " + thief), BAD));
        }
        verify(telegram, times(1)).send(contains("parties d'autres joueurs"));
        assertFalse(blocked(BAD));
    }

    @Test
    @DisplayName("a wave of attackers cannot flood the phone")
    void messagesAreCapped() {
        for (int i = 0; i < 30; i++) {
            var author = new IntrusionGuard.Author("ip:" + i, "Visiteur", null, false);
            for (int n = 0; n < 50; n++) guard.observe(IntrusionGuard.Sign.FLOOD, author, null);
        }
        verify(telegram, times(IntrusionGuard.MAX_MESSAGES_PER_HOUR)).send(anyString());
    }

    @Test
    @DisplayName("IPv6 is counted per network, and what is not one public address is never blocked")
    void networks() {
        assertEquals(IntrusionGuard.networkOf("2a02:a03f:1:2::1"), IntrusionGuard.networkOf("2a02:a03f:1:2:ffff::9"));
        assertEquals("2a02:a03f:1:...", IntrusionGuard.shortened(IntrusionGuard.networkOf("2a02:a03f:1:2::1")));
        for (String a : new String[] {"127.0.0.1", "172.18.0.5", "::1", "fd00::1", "1.2.3.4, 10.0.0.1", "example.com", "", null}) {
            assertNull(IntrusionGuard.networkOf(a), a);
        }
    }
}
