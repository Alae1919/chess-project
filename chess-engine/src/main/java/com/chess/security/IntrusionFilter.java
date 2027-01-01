package com.chess.security;

import com.chess.security.IntrusionGuard.Author;
import com.chess.security.IntrusionGuard.Sign;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Shows every request to {@link IntrusionGuard}, and refuses those from a blocked address. People already
 * signed in on the same network keep playing (an office or a school shares one address).
 *
 * Runs after {@link JwtAuthFilter}, which says who is signed in. Like {@link AuthRateLimitFilter}, not a
 * {@code @Component}: it is added to the security chain by hand.
 */
public class IntrusionFilter extends OncePerRequestFilter {

    /** nginx sends requests for files that scanners look for (.env, *.php, wp-admin...) here. */
    static final String PROBE_PATH = "/api/security/probe";

    private static final Logger log = LoggerFactory.getLogger(IntrusionFilter.class);

    /** In the address of a request, never in what people write in the chat. */
    static final Pattern PAYLOAD = Pattern.compile(
        "<script|\\bunion\\b.{1,40}\\bselect\\b|information_schema|(?:\\.\\./){2}|/etc/passwd|\\$\\{jndi:"
            + "|'\\s*or\\s+'?\\w+'?\\s*=|\\b(?:pg_)?sleep\\(\\s*\\d",
        Pattern.CASE_INSENSITIVE | Pattern.DOTALL);

    private static final Pattern GAME_ID = Pattern.compile("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");

    private final IntrusionGuard guard;

    public IntrusionFilter(IntrusionGuard guard) {
        this.guard = guard;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        Author author = authorOf(request);
        String path = request.getRequestURI();

        if (guard.isBlocked(author.network()) && (!author.signedIn() || path.startsWith("/api/auth/log")
                                                  || path.equals("/api/auth/register"))) {
            response.setStatus(403);
            response.setHeader("Retry-After", String.valueOf(IntrusionGuard.BLOCK_MS / 1000));
            response.setContentType("application/problem+json");
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            response.getWriter().write("{\"type\":\"https://chess-engine/errors/temporarily-blocked\","
                + "\"title\":\"Temporarily Blocked\",\"status\":403,"
                + "\"detail\":\"Unusual activity came from your network. Try again in an hour.\"}");
            return;
        }
        if (path.equals(PROBE_PATH)) {
            if (!fromAnotherSite(request)) observe(Sign.PROBE, author, String.valueOf(request.getHeader("X-Original-URI")));
            response.setStatus(404);
            return;
        }

        chain.doFilter(request, response);

        if (fromAnotherSite(request)) return;
        String address = decoded(path + "?" + (request.getQueryString() == null ? "" : request.getQueryString()));
        if (PAYLOAD.matcher(address).find()) observe(Sign.PAYLOAD, author, address);
        if (response.getStatus() == 429) {
            observe(Sign.FLOOD, author, null);
        } else if (response.getStatus() == 403 && author.signedIn()) {
            Matcher game = GAME_ID.matcher(path);
            if (game.find()) observe(Sign.OTHERS_GAMES, author, game.group());
        }
    }

    /** A wrong password at login, told by the controller: the filter cannot read the request's body. */
    public static void failedLogin(IntrusionGuard guard, HttpServletRequest request, String email) {
        try {
            guard.failedLogin(authorOf(request), email);
        } catch (RuntimeException e) {
            log.warn("Intrusion detection failed", e);
        }
    }

    /** Watching must never break a request that was already answered. */
    private void observe(Sign sign, Author author, String item) {
        try {
            guard.observe(sign, author, item);
        } catch (RuntimeException e) {
            log.warn("Intrusion detection failed", e);
        }
    }

    static Author authorOf(HttpServletRequest request) {
        String address = AuthRateLimitFilter.clientAddress(request);
        String network = IntrusionGuard.networkOf(address);
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof AuthUser user) {
            return new Author("user:" + user.id(), "Compte " + user.id(), network, true);
        }
        return new Author("ip:" + (network != null ? network : address),
            "Visiteur " + IntrusionGuard.shortened(network), network, false);
    }

    /**
     * A page elsewhere made this browser ask (an image, a link): its owner did nothing wrong. Only trusted on
     * GET, where it keeps someone else's page from getting our visitors blocked.
     */
    private static boolean fromAnotherSite(HttpServletRequest request) {
        return "GET".equals(request.getMethod()) && "cross-site".equals(request.getHeader("Sec-Fetch-Site"));
    }

    private static String decoded(String address) {
        try {
            return URLDecoder.decode(address, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            return address;
        }
    }
}
