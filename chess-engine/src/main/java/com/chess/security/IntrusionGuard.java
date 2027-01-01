package com.chess.security;

import com.chess.persistence.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.net.Inet6Address;
import java.net.InetAddress;
import java.time.Duration;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

/**
 * Counts what ordinary players do not do, blocks the address when it cannot be an accident, and tells
 * the owner on Telegram.
 *
 * Intent cannot be read, only behaviour, so a rule acts once its sign has come several times. Scanners
 * looking for .env or WordPress files reach every public site all day long: they are blocked without a
 * message and only counted in the daily summary, unless a signed-in account does it.
 *
 * Counts and blocks live in memory and expire by themselves, like {@link AuthRateLimitFilter}'s: a restart
 * forgets them. Telegram gets a shortened address and an account's id, never a full address, a name or
 * an email; the full address is only in the server's log.
 */
@Component
public class IntrusionGuard {

    /** A sign, how many different ones it takes, within how long, and whether the address is blocked. */
    public enum Sign {
        PROBE("cherche des fichiers sensibles (.env, WordPress...)", 5, 10, true, false),
        PAYLOAD("envoie du code d'attaque dans les adresses (SQL, script...)", 3, 10, true, true),
        MANY_ACCOUNTS("essaie de se connecter à beaucoup de comptes différents", 10, 60, true, true),
        ONE_ACCOUNT("quelqu'un essaie de deviner le mot de passe d'un compte", 10, 60, false, true),
        OTHERS_GAMES("essaie d'ouvrir les parties d'autres joueurs", 10, 10, false, true),
        FLOOD("dépasse sans arrêt les limites de connexion", 50, 10, false, true);

        final String label;
        final int threshold;
        final long windowMs;
        final boolean block;
        final boolean tell;

        Sign(String label, int threshold, int windowMinutes, boolean block, boolean tell) {
            this.label = label;
            this.threshold = threshold;
            this.windowMs = Duration.ofMinutes(windowMinutes).toMillis();
            this.block = block;
            this.tell = tell;
        }
    }

    /** Who did it: what to count by, how to name them in a message, their address, and whether they are signed in. */
    record Author(String subject, String name, String network, boolean signedIn) { }

    private record Key(Sign sign, String subject) { }

    private static final class Count {
        final long expiresAt;
        final Set<String> items = new HashSet<>();
        Count(long expiresAt) { this.expiresAt = expiresAt; }
    }

    private static final Logger log = LoggerFactory.getLogger(IntrusionGuard.class);

    static final long BLOCK_MS = Duration.ofHours(1).toMillis();
    private static final long MUTE_MS = Duration.ofHours(1).toMillis();
    static final int MAX_MESSAGES_PER_HOUR = 10;
    /** Past this many counters, new ones wait for the next sweep: an attack must not fill the memory. */
    private static final int MAX_TRACKED = 50_000;

    private final UserRepository users;
    private final TelegramNotifier telegram;
    private final Set<String> allowed;

    private final Map<Key, Count> counts  = new ConcurrentHashMap<>();
    private final Map<Key, Long>  muted   = new ConcurrentHashMap<>();
    private final Map<String, Long> blocked = new ConcurrentHashMap<>();
    private final Map<Sign, Integer> today = new EnumMap<>(Sign.class);
    private long hourStartedAt;
    private int messagesThisHour;

    public IntrusionGuard(UserRepository users, TelegramNotifier telegram,
                          @Value("${app.security.allowed-ips:}") List<String> allowed) {
        this.users = users;
        this.telegram = telegram;
        this.allowed = allowed.stream().map(String::trim).collect(Collectors.toSet());
    }

    /** One sign from {@code author}. Only different items count: reloading a page is not a second attempt. */
    void observe(Sign sign, Author author, String item) {
        if (strike(sign, author.subject(), item)) report(sign, author);
    }

    /** A wrong password: counted for the address (many accounts) and for the account (many attempts). */
    void failedLogin(Author author, String email) {
        String account = email.trim().toLowerCase();
        observe(Sign.MANY_ACCOUNTS, author, account);
        if (strike(Sign.ONE_ACCOUNT, account, null)) {
            // an address nobody registered cannot be broken into
            users.findByEmail(email).ifPresent(u ->
                report(Sign.ONE_ACCOUNT, new Author(account, "Compte " + u.getId(), null, false)));
        }
    }

    boolean isBlocked(String network) {
        if (network == null) return false;
        Long until = blocked.get(network);
        return until != null && until > System.currentTimeMillis();
    }

    private boolean strike(Sign sign, String subject, String item) {
        long now = System.currentTimeMillis();
        Key key = new Key(sign, subject);
        if (counts.size() >= MAX_TRACKED && !counts.containsKey(key)) return false;
        Count count = counts.compute(key, (k, c) -> c == null || c.expiresAt <= now ? new Count(now + sign.windowMs) : c);
        synchronized (count) {
            if (count.items.size() < sign.threshold) {
                // no item: every time counts
                count.items.add(item == null ? "#" + count.items.size() : Integer.toHexString(item.hashCode()));
            }
            return count.items.size() >= sign.threshold;
        }
    }

    private synchronized void report(Sign sign, Author author) {
        long now = System.currentTimeMillis();
        boolean block = sign.block && author.network() != null && !allowed.contains(author.network());
        if (block) blocked.put(author.network(), now + BLOCK_MS);

        Key key = new Key(sign, author.subject());
        Long mutedUntil = muted.get(key);
        if (mutedUntil != null && mutedUntil > now) return;
        muted.put(key, now + MUTE_MS);
        today.merge(sign, 1, Integer::sum);
        log.warn("security event={} by={} address={} blocked={}", sign, author.name(), author.network(), block);

        if (!sign.tell && !author.signedIn()) return;
        if (now - hourStartedAt >= MUTE_MS) {
            hourStartedAt = now;
            messagesThisHour = 0;
        }
        if (++messagesThisHour > MAX_MESSAGES_PER_HOUR) return;   // the rest is in the daily summary
        telegram.send("🚨 REXCHESS\n" + author.name() + " : " + sign.label + ".\n"
            + (block ? "Adresse bloquée pendant 1 heure." : "Rien de bloqué : à vérifier."));
    }

    /** What was noticed since the last summary, every morning; nothing on a quiet day. */
    @Scheduled(cron = "0 0 7 * * *", zone = "UTC")
    synchronized void sendSummary() {
        if (today.isEmpty()) return;
        telegram.send("🛡️ REXCHESS, résumé des dernières 24 h\n" + today.entrySet().stream()
            .map(e -> "• " + e.getValue() + " × " + e.getKey().label)
            .collect(Collectors.joining("\n")));
        today.clear();
    }

    @Scheduled(fixedDelay = 60_000)
    void sweep() {
        long now = System.currentTimeMillis();
        counts.values().removeIf(c -> c.expiresAt <= now);
        muted.values().removeIf(until -> until <= now);
        blocked.values().removeIf(until -> until <= now);
    }

    /** Back to a fresh start, for the tests. */
    synchronized void forget() {
        counts.clear();
        muted.clear();
        blocked.clear();
        today.clear();
        messagesThisHour = 0;
    }

    /**
     * The address to count and block: an IPv4 address, or an IPv6 /64 (one home or office). Null for
     * anything that is not one public address, such as our own proxy's: blocking that would shut everybody out.
     */
    static String networkOf(String address) {
        if (address == null || !address.matches("[0-9a-fA-F:.]+")) return null;  // a literal: no lookup happens
        try {
            InetAddress ip = InetAddress.getByName(address);
            if (ip.isLoopbackAddress() || ip.isSiteLocalAddress() || ip.isLinkLocalAddress() || ip.isAnyLocalAddress()) {
                return null;
            }
            if (!(ip instanceof Inet6Address)) return ip.getHostAddress();
            byte[] b = ip.getAddress();
            if ((b[0] & 0xfe) == 0xfc) return null;   // fc00::/7, private
            return String.format("%x:%x:%x:%x::/64", (b[0] & 0xff) << 8 | b[1] & 0xff, (b[2] & 0xff) << 8 | b[3] & 0xff,
                (b[4] & 0xff) << 8 | b[5] & 0xff, (b[6] & 0xff) << 8 | b[7] & 0xff);
        } catch (Exception e) {
            return null;
        }
    }

    /** 203.0.114.x, 2a02:a03f:1:...: enough to recognise a visitor, not to identify one. */
    static String shortened(String network) {
        if (network == null) return "adresse inconnue";
        if (!network.contains(":")) return network.substring(0, network.lastIndexOf('.')) + ".x";
        String[] groups = network.split(":");
        return groups[0] + ":" + groups[1] + ":" + groups[2] + ":...";
    }
}
