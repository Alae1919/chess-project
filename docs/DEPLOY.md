# Deploying to Oracle Cloud

REXCHESS runs on one Oracle Cloud ARM server (Ampere A1), which it shares with
[RecruitAI](https://github.com/Alae1919/RecruitAI). When CI passes on `main`, GitHub builds the images and deploys them.

```
                    RecruitAI's Caddy               this stack (docker-compose.prod.yml + .shared.yml)
 browser ──https──► ports 80, 443, certificates ─┬─► Caddy ──► nginx ──┬──► Spring Boot ──► Postgres
                                                 │  "rexchess"  (the app │   (REST + 2         (a volume on
                                                 │               + proxy) └─ /api, /ws WebSockets)  the disk)
                                                 └─► RecruitAI
```

Only one program can own ports 80 and 443. That is RecruitAI's Caddy: it gets the certificates of both sites and
forwards `chessmind.eu` to this stack over the Docker network `edge`, which RecruitAI's stack creates. Nothing of this
stack is reachable from the internet directly. The limits in
[`docker-compose.shared.yml`](../docker-compose.shared.yml) keep the chess engine to one core and the whole stack under
2 GB, so a game against the AI cannot slow RecruitAI down. A server of its own works too:
see [On a server of its own](#on-a-server-of-its-own).

**Why one server and not several containers behind a load balancer?** The live games, the matchmaking
queue and the WebSocket connections are kept in the backend's memory. Two backends would each know about
different games, and two players matched on different ones could never meet. One server is the right size for a
portfolio demo; scaling out would first mean moving that state into Redis or the database.

## First setup

In this order.

### 1. Point the domain at the server

Where the domain's DNS is managed, set the **A records** of `chessmind.eu` and `www.chessmind.eu` to the server's public
IP address (the same as `recruitai.be`). Caddy can only get a certificate once this works. Do it first: a name that
still points at an address you gave back can end up on someone else's server.

### 2. Deploy RecruitAI's side

RecruitAI's `Caddyfile` must have the `chessmind.eu` block and its `docker-compose.https.yml` the `edge` network. Once
that is merged and deployed there, `docker network ls` on the server lists `edge` and `https://chessmind.eu` answers
`502`. Do not create the network by hand: Compose refuses one it did not create.

### 3. Prepare the server

Connect over SSH as the user who runs Docker (`opc` on Oracle Linux), then:

```bash
git clone https://github.com/Alae1919/chess-project.git ~/chess-project
cd ~/chess-project

# the settings: generated here, never shown
umask 077
cat > .env <<EOF
SITE_ADDRESS=chessmind.eu
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -base64 48 | tr -d '\n')
EOF

# a key for GitHub's deploys only, never your own
ssh-keygen -t ed25519 -N "" -C rexchess-deploy -f ~/rexchess-deploy
cat ~/rexchess-deploy.pub >> ~/.ssh/authorized_keys
cat ~/rexchess-deploy            # goes into GitHub in step 4
```

Changing `JWT_SECRET` later logs everyone out; changing `POSTGRES_PASSWORD` after the first start does **not** change the
password inside the existing database. `.env.example` lists the optional settings, monitoring included.

### 4. Tell GitHub where to deploy

In this repository: Settings, Environments, `production`.

| Kind | Name | Value |
|---|---|---|
| Secret | `DEPLOY_SSH_KEY` | everything the last command of step 3 printed, `BEGIN` and `END` lines included |
| Variable | `DEPLOY_HOST` | the server's IP address |
| Variable | `DEPLOY_HOST_KEY` | the output of `cat /etc/ssh/ssh_host_ed25519_key.pub` on the server |

On the same server as RecruitAI, the two variables have the same values as in RecruitAI's `production` environment. Then
delete the key files from the server: `rm ~/rexchess-deploy ~/rexchess-deploy.pub`.

These variables have defaults, so add them only to change something:

| Variable | Default | |
|---|---|---|
| `DEPLOY_USER` | `opc` | `ubuntu` on an Ubuntu image |
| `APP_DIR` | `/home/opc/chess-project` | the clone on the server |
| `PROXY` | `shared` | `own` when this stack has the server to itself |
| `SITE_URL` | `https://chessmind.eu` | what the check after a deploy visits |

Whoever holds `DEPLOY_SSH_KEY` can run anything as that user on the server, RecruitAI included. Add yourself as a required
reviewer on the environment to approve each deploy.

### 5. Deploy

Merge into `main`, or start **Actions, Deploy, Run workflow**. The first start creates an empty database.

## Automatic deploys

[`deploy.yml`](../.github/workflows/deploy.yml) runs when CI passes on `main`:

1. It builds the backend and frontend images on GitHub's runners, for x86 and ARM, and pushes them to ghcr.io tagged
   with the commit. The server never builds.
2. Over SSH ([`deploy/ssh-deploy.sh`](../deploy/ssh-deploy.sh), [`deploy/remote-deploy.sh`](../deploy/remote-deploy.sh)) the
   server checks out that commit, pulls its images with the job's own short-lived token, and restarts the stack. The step
   fails if a container does not become healthy.
3. [`tools/ci/check-delivery.sh`](../tools/ci/check-delivery.sh) checks the live site from outside: caching, compression, a
   missing asset a 404, and a `200` from `/api/showcase`, so the whole chain must work. You can run it by hand against any
   deployment.
4. If step 2 or 3 fails, the version that ran before is put back. The run still goes red, with a note in its summary.

A file edited on the server stops the deploy before anything is restarted. Look with `git status` there.

An update briefly interrupts games in progress: players reconnect, and unfinished games are reloaded from the database.
A RecruitAI deploy restarts the shared Caddy, which drops the game sockets for a moment too.

## Day to day, on the server

```bash
cd ~/chess-project
docker compose -f docker-compose.prod.yml ps                       # db, backend, frontend, caddy
docker compose -f docker-compose.prod.yml logs -f --tail=100       # add a service name to see one
docker compose -f docker-compose.prod.yml restart backend
```

Do not run `up` with `docker-compose.prod.yml` alone on the shared server: without the two other files it would build on
the server and try to take ports 80 and 443. To apply a change made in `.env`, run the Deploy workflow again. The
containers restart by themselves after a crash or a reboot.

## Roll back

A failed deploy rolls itself back. For a version that deployed fine but turns out bad ([runbook](ops/runbook.md)):

* **Now:** Actions, Deploy, Run workflow, with the full hash of the last good commit. It must be one this workflow has
  already deployed or can build.
* **For good:** `git revert <bad-commit>` on `main` (a merge needs `-m 1`), or the next merge ships the bad commit again.

**Database migrations do not roll back.** Flyway only moves forward (`V9__...` and later). Rolling the code back after a
migration ran leaves the old code on the new schema. That works for an added index or an added column the old code
ignores; it does not for a dropped or renamed column. For a migration like that, fix forward, or restore a
[backup](#backups) (which loses what happened since the dump).

## Backups

The database lives in a Docker volume on the server's disk. If the server is deleted, the games and accounts go
with it, so back it up.

**Nightly dump**, kept for two weeks. Run `crontab -e` and add (one line):

```
0 3 * * * mkdir -p $HOME/backups && docker exec chess_db pg_dump -U chess_user chess_db | gzip > $HOME/backups/chess_$(date +\%F).sql.gz && find $HOME/backups -name 'chess_*.sql.gz' -mtime +14 -delete
```

**Restore** a dump into the running stack (this replaces the current data, so stop the backend first):

```bash
docker stop chess_backend
docker exec chess_db psql -U chess_user -d postgres -c 'DROP DATABASE chess_db' -c 'CREATE DATABASE chess_db OWNER chess_user'
gunzip -c ~/backups/chess_2026-10-06.sql.gz | docker exec -i chess_db psql -U chess_user chess_db
docker start chess_backend
```

The dumps are on the same disk as the database, so they do not protect against losing the server. Get them off it: copy `~/backups` to your computer from time to time
(`scp`), or attach a backup policy to the boot volume in the Oracle console (Block Storage, Boot Volumes).

## On a server of its own

The same workflow, with the variable `PROXY` set to `own`: this stack's Caddy then takes ports 80 and 443 and gets the
certificate itself. Skip step 2, open TCP 80 and 443 and UDP 443 (HTTP/3) in Oracle's security list and in the system's
firewall, and install Docker with Compose 2.24 or later. Oracle's free allowance is 2 OCPUs and 12 GB in total for all
ARM servers of an account ([Oracle](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm)).

To try the production stack on your own machine, set `SITE_ADDRESS=localhost` in `.env` and run
`docker compose -f docker-compose.prod.yml up -d --build`.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| The deploy says the network `edge` does not exist | RecruitAI's proxy change is not deployed yet (step 2) |
| The deploy says `Permission denied (publickey)` | `DEPLOY_SSH_KEY` is incomplete, or its public half is not in `~/.ssh/authorized_keys` |
| The deploy says `Host key verification failed` | `DEPLOY_HOST_KEY` is not this server's key |
| The certificate is not issued (`docker logs recruitai-caddy-1` shows ACME errors) | the DNS record does not point at the server yet. Caddy retries by itself, less and less often: `docker restart recruitai-caddy-1` makes it try at once (RecruitAI blinks for a second) |
| Login says "forbidden" or the page loads but nothing works | `SITE_ADDRESS` in `.env` is not the address in the browser |
| `502 Bad Gateway` | this stack is stopped, or its backend is not healthy: `docker compose -f docker-compose.prod.yml logs backend` |
| `required variable ... is missing a value` | a variable in `.env` is empty or misspelled |
| Games stop mid-move for everyone | the backend restarted (see its logs); `restart: unless-stopped` brings it back on its own |

[monitoring.md](monitoring.md) sets up Grafana Cloud's free tier (metrics, logs, a latency dashboard, alerts and an uptime
check) with one more container on this server.
