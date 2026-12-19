# Runbook

What to do when an alert fires. Each section is named after its alert (`monitoring/alerts.yml`), and the alert links to it.
Commands run on the server, through Session Manager (EC2, Connect), unless they say Grafana.

## The first minute

Whatever fired, start here. It says which part is broken before you guess.

```bash
cd ~/chess-project
docker compose -f docker-compose.prod.yml ps          # who is up, who is "unhealthy" or restarting
docker compose -f docker-compose.prod.yml logs --tail=100 backend
df -h /; free -m; uptime                              # disk, memory, load
SITE=https://$(grep ^SITE_ADDRESS .env | cut -d= -f2)
curl -s -o /dev/null -w '/ %{http_code}\n' $SITE/
curl -s -o /dev/null -w '/api/showcase %{http_code}\n' $SITE/api/showcase
```

How to read the two `curl` lines:

| `/` | `/api/showcase` | Broken |
|---|---|---|
| fails or times out | fails | Caddy, DNS, the certificate, the security group or the server itself |
| 200 | 502 | the backend (nginx is up, the backend is not) |
| 200 | 503 | the engine is still searching after a start: wait a minute and ask again |
| 200 | 200 | the site is up: the problem is slowness, one endpoint or the browser |

| Alert | Severity | Fires when | Time to fire |
|---|---|---|---|
| [ProbeFailedExecutionsTooHigh](#probefailedexecutionstoohigh) | | a synthetic check keeps failing | about 5-10 min |
| [BackendDown](#backenddown) | critical | Alloy cannot scrape the backend | 2 min |
| [PostgresDown](#postgresdown) | critical | the database refuses connections | 2 min |
| [MetricsMissing](#metricsmissing) | critical | no metrics at all | 5 min, about 10 after Alloy stops |
| [ServerErrors](#servererrors) | critical | over 1% of API calls are 5xx | 10 min |
| [HostMemoryLow](#hostmemorylow) | critical | under 10% of memory free | 10 min |
| [DatabasePoolWaiting](#databasepoolwaiting) | warning | requests wait for a database connection (silent while PostgresDown fires) | 5 min |
| [MoveSlow](#moveslow) | warning | moves over 300 ms at p95 | 10 min |
| [AiReplySlow](#aireplyslow) | warning | levels 1-5 over 500 ms at p95 | 15 min |
| [HostCpuStolen](#hostcpustolen) | warning | the instance is out of CPU credits | 15 min |
| [DiskFilling](#diskfilling) | warning | the disk is over 85% full | 30 min |
| [LcpSlow](#lcpslow) | warning | pages paint slowly for a quarter of visits | 1 h |
| [CspViolations](#cspviolations) | warning | a browser refused something under the CSP | at once |

Two things the alerts cannot see: a failure that never reaches the server (the visitor's own network), and anything
while Alloy is stopped, except the synthetic checks, which run from outside. After an incident, write
[a postmortem](postmortems/TEMPLATE.md).

## ProbeFailedExecutionsTooHigh

Grafana's own alert for a Synthetic Monitoring check (it has no runbook link: Grafana creates it). The check's name
says what failed: `rexchess-home` is `/`, `rexchess-showcase` is `/api/showcase`.

- **Only the showcase check fails**: the backend. Go to [BackendDown](#backenddown).
- **Both fail**: the site is unreachable from outside. Run the `curl` lines above from the server. If they pass there,
  the problem is between the internet and the server: the security group (80 and 443), the Elastic IP, DNS, or the
  certificate (`docker compose -f docker-compose.prod.yml logs --tail=50 caddy`, look for ACME errors).
- **A TLS check fails but the page works**: the certificate is about to expire or has. Caddy renews on its own, so
  look for why it could not: port 80 closed, or DNS no longer pointing here.
- **One location only**: probably that probe's network, not you. Wait for the next run.

## BackendDown

Players see the page but cannot log in or play; games in progress are interrupted.

```bash
docker compose -f docker-compose.prod.yml ps backend
docker inspect chess_backend --format 'exit={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}'
docker compose -f docker-compose.prod.yml logs --tail=200 backend
```

- `oom=true`: the container hit its 1 GB limit. Look at what the AI was doing (`chess_ai_searches_active`, the number of
  live games, `chess_games_live`) before restarting.
- It stays stopped after a `docker compose stop`: `restart: unless-stopped` only restarts crashes. Start it with
  `docker compose -f docker-compose.prod.yml up -d backend`.
- It restarts in a loop: the log's last error says why. Common ones: the database is not up ([PostgresDown](#postgresdown)),
  a bad value in `.env`, or a migration that failed after a deploy (see **Roll back** in [DEPLOY.md](../DEPLOY.md#roll-back)).
- A start takes up to 90 s before it is healthy. `ps` shows `(health: starting)` until then.

## PostgresDown

```bash
docker compose -f docker-compose.prod.yml ps db
docker exec chess_db pg_isready -U chess_user -d chess_db
docker compose -f docker-compose.prod.yml logs --tail=100 db
df -h /
```

- A full disk is the usual cause: see [DiskFilling](#diskfilling). Postgres refuses writes, then stops.
- Stopped by hand: `docker compose -f docker-compose.prod.yml up -d db`.
- The backend reconnects by itself when the database is back. If requests still fail a minute later,
  `docker compose -f docker-compose.prod.yml restart backend`.
- Data is in the `postgres_data` volume, so a restart loses nothing. For a restore, see [Backups](../DEPLOY.md#backups).

## MetricsMissing

Not "the backend is down" ([BackendDown](#backenddown) says that). There is no `up` series at all: Alloy stopped, or the
whole server is gone. Until it is back, none of the other alerts can fire; the synthetic checks still can.

```bash
docker compose -f docker-compose.prod.yml ps alloy
docker compose -f docker-compose.prod.yml logs --tail=50 alloy
grep -E '^(COMPOSE_PROFILES|GRAFANA_CLOUD_PROM)' .env
```

- `alloy` is not listed: `COMPOSE_PROFILES=monitoring` is missing from `.env`, or the stack was started without it.
- The log shows `401`/`403`: the token expired or lost its `metrics:write` scope. Make a new one in Grafana and update
  `.env`. Never paste the token into a chat or a ticket.
- The log shows `404`: the URL must end in `/push` (`.../api/prom/push`).
- The log shows a Postgres error: the DSN built from `POSTGRES_PASSWORD`; see the note in `monitoring/alloy/config.alloy`.
- Neither the synthetic checks nor the site respond: the server is down. EC2 console: instance state and status checks.

## ServerErrors

More than 1% of API calls fail with a 5xx for 10 minutes. First find out which endpoint, in Grafana Explore:

```promql
sum by (uri, status) (rate(http_server_requests_seconds_count{status=~"5.."}[5m]))
```

Then read the errors around it: `{app="rexchess", container="chess_backend"} |= "ERROR"` in Loki, or on the server
`docker compose -f docker-compose.prod.yml logs --since=15m backend | grep -i error`. Each line has the request's `requestId`;
nginx's access log has the same value as `rid=`.

- All endpoints, and the database is slow or down: [PostgresDown](#postgresdown), [DatabasePoolWaiting](#databasepoolwaiting).
- One endpoint, right after a deploy: roll back (see **Roll back** in [DEPLOY.md](../DEPLOY.md#roll-back)).
- 503 from the AI endpoints: the engine is saturated; see [AiReplySlow](#aireplyslow).

## HostMemoryLow

The box has 2 GB shared by five containers and some swap.

```bash
free -m; swapon --show
docker stats --no-stream
```

- The backend near its 1 GB limit: too many live games or analysis caches. `chess_games_live` shows how many.
- Swapping heavily and the box crawls: restart the biggest container (`docker compose -f docker-compose.prod.yml restart backend`),
  then decide if the instance needs to be a `t3.medium`.
- A build running (a deploy) uses a lot of memory for a few minutes. The alert waits 10 minutes for that.

## DatabasePoolWaiting

Requests queue for a database connection (the pool is `hikaricp_connections_max`).

It stays silent while [PostgresDown](#postgresdown) fires: a stopped database makes every request wait, and that
alert already says why.

```bash
docker exec chess_db psql -U chess_user -d chess_db -c "select pid, state, now() - query_start as age, left(query, 80) as query from pg_stat_activity where state <> 'idle' order by age desc"
```

- One query running for minutes: a lock or a slow query. Note it, then `select pg_cancel_backend(<pid>)` if it blocks everyone.
- Many short queries: look for a slow disk (the `node_disk_*` metrics) or the CPU being stolen ([HostCpuStolen](#hostcpustolen)).
- `chess_move_persist_seconds` in Grafana tells whether saving a move is the slow part.

## MoveSlow

A player's move takes over 300 ms at p95. Work down the chain, in Grafana Explore:

1. `chess_move_persist_seconds` (the database: a move is saved inside the game's turn lock).
2. `hikaricp_connections_pending` ([DatabasePoolWaiting](#databasepoolwaiting)).
3. `rate(node_cpu_seconds_total{mode="steal"}[5m])` ([HostCpuStolen](#hostcpustolen)).
4. `chess_engine_wait_seconds`: the move waits for a free core behind AI searches.

## AiReplySlow

Levels 1-5 search a fixed number of nodes, so a slow reply means the box is short of CPU.

- `chess_ai_searches_active` and `chess_engine_wait_seconds` (by `kind`): several level-6 games (2 s of CPU each move) hold
  the cores while everyone else waits.
- [HostCpuStolen](#hostcpustolen): the instance may have run out of credits. EC2 console, Monitoring, `CPUCreditBalance`.
- Level 6 is not limited per player yet: `EngineCpuGate` only lets one search run per core, so the others wait. Limits come
  after the load test shows where the box breaks.

## HostCpuStolen

A `t3` instance that runs out of CPU credits is throttled to its baseline, and the AI feels it first. EC2 console,
Monitoring, `CPUCreditBalance` near zero confirms it.

- Wait: credits come back at the baseline rate when the load drops.
- Switch the instance to **unlimited** credits (EC2, Actions, Instance settings, Change T2/T3 instance credit specification)
  to stop the throttling. Past
  the baseline you pay for the extra CPU: set a billing alarm first.
- If it keeps happening, the instance is too small for the load: a `t3.medium`, or fewer simultaneous AI searches.

## DiskFilling

```bash
df -h /
docker system df
sudo du -xh /var/lib/docker --max-depth=1 | sort -h | tail
du -sh ~/backups
```

- Old images and build cache: `docker image prune -f` and `docker builder prune -f` (a deploy runs the first).
- Backups: the nightly dump is kept for 14 days (see [Backups](../DEPLOY.md#backups)); copy them off the box.
- Container logs are capped (10 MB x 3 files per container), so they are not the cause unless that was removed.
- The database itself growing: `docker exec chess_db psql -U chess_user -d chess_db -c "select pg_size_pretty(pg_database_size('chess_db'))"`.
  If the disk is a small EBS volume, grow it in the console, then the filesystem (`sudo growpart`, `sudo resize2fs`).

## LcpSlow

A quarter of visits paint their main content in over 2.5 s. The cause is usually delivery, not the server.

```bash
tools/ci/check-delivery.sh $SITE        # caching and compression: anything FAIL is a regression
```

- Which route and which device: the dashboard's "Web Vitals p75 by route" panel (`rum_vital_milliseconds{name="LCP"}`).
- A new deploy made a bundle bigger: the CI size budgets warn about it; compare with the numbers in [performance.md](../performance.md).
- Only far-away visitors are slow: the synthetic checks from distant locations show it, and it is the case for a CDN
  (CloudFront in front of Caddy). Not set up yet.

## CspViolations

The browser refused something the page asked for. `ng serve` sends no CSP, so it only ever shows in production.

- The dashboard's "Refused by the CSP" panel names the rule (`rum_timing_milliseconds{name="csp.violation"}`, `variant`).
- Compare it with `frontend/nginx-snippets/security-headers.conf` and what the page loads. The desk's props once lost their
  colours because `connect-src` lacked `blob:`.
- If it started with a deploy and the fix is not quick, roll back (see **Roll back** in [DEPLOY.md](../DEPLOY.md#roll-back)).
