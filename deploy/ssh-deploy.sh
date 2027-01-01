#!/usr/bin/env bash
# Runs one deploy of commit $1 on the server over SSH and waits for it.
# Used by .github/workflows/deploy.yml, for the deploy itself and for the automatic rollback.
#
# Needs in the environment: DEPLOY_HOST, DEPLOY_USER, DEPLOY_SSH_KEY (private key), DEPLOY_HOST_KEY (the
# server's own public key, so the job never talks to an impostor), APP_DIR, PROXY (shared | own),
# IMAGE_REGISTRY, GHCR_USER, GHCR_TOKEN.
# Writes `previous_sha=<commit the server ran before>` to $GITHUB_OUTPUT, when it ran one.
set -euo pipefail

SHA=${1:?usage: ssh-deploy.sh <commit sha>}
# A value pasted into GitHub's settings often ends in an invisible line break: drop spaces around each one
for name in DEPLOY_HOST DEPLOY_USER DEPLOY_HOST_KEY APP_DIR PROXY; do
  value=${!name:-}
  value=${value#"${value%%[![:space:]]*}"}
  printf -v "$name" '%s' "${value%"${value##*[![:space:]]}"}"
done
missing=()
for name in DEPLOY_HOST DEPLOY_USER DEPLOY_SSH_KEY DEPLOY_HOST_KEY APP_DIR PROXY IMAGE_REGISTRY GHCR_USER GHCR_TOKEN; do
  [ -n "${!name:-}" ] || missing+=("$name")
done
if [ ${#missing[@]} -gt 0 ]; then
  echo "::error::Not set in the GitHub environment 'production': ${missing[*]} (docs/DEPLOY.md, Automatic deploys)"
  exit 1
fi
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::'$SHA' is not a full commit hash"; exit 1; }
[[ "$IMAGE_REGISTRY" =~ ^ghcr\.io/[a-z0-9._-]+$ ]] || { echo "::error::bad registry '$IMAGE_REGISTRY'"; exit 1; }
# Never guessed: `own` on a shared server would fight the other site for ports 80 and 443
[[ "$PROXY" =~ ^(shared|own)$ ]] || { echo "::error::PROXY must be 'shared' or 'own'"; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
(umask 077; printf '%s\n' "$DEPLOY_SSH_KEY" | tr -d '\r' > "$tmp/key")
# "ssh-ed25519 AAAA..." as printed by `cat /etc/ssh/ssh_host_ed25519_key.pub` on the server
printf '%s %s\n' "$DEPLOY_HOST" "$(cut -d' ' -f1,2 <<<"$DEPLOY_HOST_KEY")" > "$tmp/known_hosts"

echo "Deploying $SHA to $DEPLOY_HOST"
status=0
# The settings travel on stdin ahead of the script, so the token never shows in a process list.
{
  for name in SHA APP_DIR PROXY IMAGE_REGISTRY GHCR_USER GHCR_TOKEN; do
    printf '%s=%q\n' "$name" "${!name}"
  done
  cat "$(dirname "$0")/remote-deploy.sh"
} | ssh -i "$tmp/key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 \
      -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$tmp/known_hosts" \
      -o ServerAliveInterval=30 -o ServerAliveCountMax=6 \
      "$DEPLOY_USER@$DEPLOY_HOST" bash -s 2>&1 | tee "$tmp/log" || status=$?

previous=$(sed -n 's/^PREVIOUS_SHA=\([0-9a-f]\{40\}\)$/\1/p' "$tmp/log" | head -1)
if [ -n "$previous" ] && [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "previous_sha=$previous" >> "$GITHUB_OUTPUT"
fi
[ "$status" = 0 ] || { echo "::error::deploy of $SHA failed (exit $status)"; exit 1; }
