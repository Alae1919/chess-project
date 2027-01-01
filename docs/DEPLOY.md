# Deploying to Oracle Cloud

REXCHESS runs on an Oracle Cloud ARM instance of its own (Ampere A1), with HTTPS from a free Let's Encrypt certificate.
When CI passes on `main`, GitHub builds the images and deploys them.

```
 browser ──https──► Caddy ──► nginx ──┬──► Spring Boot backend ──► Postgres
          (443)     (HTTPS)   (the app │   (REST + 2 WebSockets)    (a volume on
                              + proxy)  └─ /api, /ws                   the server's disk)
```

Only Caddy is reachable from the internet (ports 80 and 443, and 443 over UDP for HTTP/3). Everything else lives on
Docker's internal network.

**Why one server and not several containers behind a load balancer?** The live games, the matchmaking
queue and the WebSocket connections are kept in the backend's memory. Two backends would each know about
different games, and two players matched on different ones could never meet. One server is the right size for a
portfolio demo; scaling out would first mean moving that state into Redis or the database.

## First setup

In this order.

### 1. Create the instance

Oracle console, **Compute, Instances, Create instance**, in the account's home region:

| Setting | Value |
|---|---|
| Image | Canonical Ubuntu 24.04 (the `aarch64` build, picked by itself with the shape below) |
| Shape | Ampere, `VM.Standard.A1.Flex`, **1 OCPU, 6 GB** |
| Network | a public subnet, with a public IPv4 address |
| SSH keys | your own public key: the only way in |
| Boot volume | the default size |

The free allowance is 2 OCPUs and 12 GB **in total** for all A1 instances of the account, and 200 GB of disk
([Oracle](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm)). Two instances both fit only when each
has 1 OCPU, and their memory adds up to 12 GB or less. The chess engine searches one position per core, so
one OCPU means one AI search at a time; the others wait their turn.

"Out of host capacity" means the region has no free ARM machine right now: try another availability domain, or later.

Oracle may take back an Always Free instance whose CPU, network **and** memory all stay under 20% for 7 days. The
containers use about 0.5 GB after a start, under that line even with 6 GB, so a quiet site can be taken back: keep
[backups](#backups) off the server.

### 2. Open the ports

On the instance's page, follow its subnet to the **security list** and add ingress rules from `0.0.0.0/0`: TCP **80**, TCP
**443** and UDP **443** (HTTP/3). Port 22 must stay open to GitHub's runners, whose addresses change; Ubuntu's image only
accepts keys on it. Do not open 5432 (Postgres) or 8080 (the backend).

### 3. Point the domain at it

Where the domain's DNS is managed, set the **A record** of `chessmind.eu` to the instance's public IP address. Caddy can
only get a certificate once this works. This stack only answers on `SITE_ADDRESS`, so either delete an old `www` record
or make it a redirect at the DNS provider. Never leave a name on an address you gave back: it can end up on someone
else's server.

### 4. Prepare the server

Connect (`ssh ubuntu@<ip-address>`), then:

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu          # then log out and back in
```

```bash
git clone https://github.com/Alae1919/chess-project.git ~/chess-project
cd ~/chess-project

# the settings: generated here, never shown
(umask 077; cat > .env <<EOF
SITE_ADDRESS=chessmind.eu
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -base64 48 | tr -d '\n')
EOF
)

# a key for GitHub's deploys only, never your own
ssh-keygen -t ed25519 -N "" -C rexchess-deploy -f ~/rexchess-deploy
cat ~/rexchess-deploy.pub >> ~/.ssh/authorized_keys
cat /etc/ssh/ssh_host_ed25519_key.pub   # DEPLOY_HOST_KEY in step 5
cat ~/rexchess-deploy                   # DEPLOY_SSH_KEY in step 5
```

Changing `JWT_SECRET` later logs everyone out; changing `POSTGRES_PASSWORD` after the first start does **not** change the
password inside the existing database. `.env.example` lists the optional settings, monitoring included.

### 5. Tell GitHub where to deploy

In this repository: Settings, Environments, `production`.

| Kind | Name | Value |
|---|---|---|
| Secret | `DEPLOY_SSH_KEY` | everything the last command of step 4 printed, `BEGIN` and `END` lines included |
| Variable | `DEPLOY_HOST` | the instance's public IP address |
| Variable | `DEPLOY_HOST_KEY` | the line starting with `ssh-ed25519` that the command before it printed |
| Variable | `DEPLOY_USER` | the user you connect as: `ubuntu` on an Ubuntu image, `opc` on Oracle Linux |
| Variable | `APP_DIR` | the clone on the server, as a full path: `/home/ubuntu/chess-project` |
| Variable | `SITE_URL` | `https://chessmind.eu`: what the check after a deploy visits |

All of them are required: a deploy stops before touching the server when one is missing. Then delete the key files from
the server: `rm ~/rexchess-deploy ~/rexchess-deploy.pub`.

Whoever holds `DEPLOY_SSH_KEY` can run anything on the server. Add yourself as a required reviewer on the environment to
approve each deploy.

### 6. Deploy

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

## Day to day, on the server

```bash
cd ~/chess-project
docker compose -f docker-compose.prod.yml ps                       # db, backend, frontend, caddy
docker compose -f docker-compose.prod.yml logs -f --tail=100       # add a service name to see one
docker compose -f docker-compose.prod.yml restart backend
```

Do not run `up` with `docker-compose.prod.yml` alone on the server: without `docker-compose.images.yml` it would build
there. To apply a change made in `.env`, run the Deploy workflow again. The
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

## Trying it on your own machine

Set `SITE_ADDRESS=localhost` in `.env` and run `docker compose -f docker-compose.prod.yml up -d --build`.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| The browser or the deploy times out | the security list does not allow the port (22, 80, 443), or `DEPLOY_HOST` is not the instance's address |
| The deploy says `Permission denied (publickey)` | `DEPLOY_SSH_KEY` is incomplete, or its public half is not in `~/.ssh/authorized_keys` |
| The deploy says `Host key verification failed` | `DEPLOY_HOST_KEY` is not this server's key |
| The certificate is not issued (`docker logs chess_caddy` shows ACME errors) | the DNS record does not point at the server yet, or port 80 is closed. Caddy retries by itself, less and less often: `docker restart chess_caddy` makes it try at once |
| Login says "forbidden" or the page loads but nothing works | `SITE_ADDRESS` in `.env` is not the address in the browser |
| `502 Bad Gateway` | this stack is stopped, or its backend is not healthy: `docker compose -f docker-compose.prod.yml logs backend` |
| `required variable ... is missing a value` | a variable in `.env` is empty or misspelled |
| Games stop mid-move for everyone | the backend restarted (see its logs); `restart: unless-stopped` brings it back on its own |

[monitoring.md](monitoring.md) sets up Grafana Cloud's free tier (metrics, logs, a latency dashboard, alerts and an uptime
check) with one more container on this server.
