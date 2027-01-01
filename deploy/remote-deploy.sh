# shellcheck shell=bash
# The part of a deploy that runs on the server. deploy/ssh-deploy.sh sends it to `bash -s` with its
# settings (SHA, APP_DIR, PROXY, IMAGE_REGISTRY, GHCR_USER, GHCR_TOKEN) in front.
# Everything is in one function, called on the last line: bash has then read the whole script before
# it starts, and a command that reads stdin cannot swallow the rest of it.
# shellcheck disable=SC2153  # set by ssh-deploy.sh
main() {
  set -euo pipefail
  cd "$APP_DIR"
  [ -f .env ] || { echo "::error::$APP_DIR/.env is missing on the server (docs/DEPLOY.md, step 2)"; return 1; }
  if [ "$PROXY" = shared ] && ! docker network inspect edge >/dev/null 2>&1; then
    echo "::error::The Docker network 'edge' does not exist: deploy RecruitAI's proxy change first (docs/DEPLOY.md)"
    return 1
  fi

  # What runs until now, from the running container rather than the checkout: on a first deploy there
  # is nothing to go back to, whatever commit the clone happens to be on
  local image previous=''
  image=$(docker inspect --format '{{.Config.Image}}' chess_backend 2>/dev/null || true)
  if [[ "$image" =~ /rexchess-backend:([0-9a-f]{40})$ ]]; then
    previous=${BASH_REMATCH[1]}
    echo "PREVIOUS_SHA=$previous"
  fi

  # .env is git-ignored and stays; the checkout only brings the compose files and the Caddy and Alloy
  # configs. It stops here, before any container is touched, if a tracked file was edited on the server.
  local checkout
  checkout=$(git rev-parse HEAD)
  git fetch --quiet --prune origin
  git checkout --quiet --detach "$SHA"

  local files=(-f docker-compose.prod.yml -f docker-compose.images.yml)
  if [ "$PROXY" = shared ]; then files+=(-f docker-compose.shared.yml); fi
  export IMAGE_TAG=$SHA IMAGE_REGISTRY
  compose() { docker compose "${files[@]}" "$@"; }

  # This job's token, which GitHub revokes when the job ends, in a config of its own: the login
  # RecruitAI's deploys use on the same server is never touched
  DOCKER_CONFIG_DIR=$(mktemp -d)
  trap 'rm -rf "$DOCKER_CONFIG_DIR"' EXIT
  docker --config "$DOCKER_CONFIG_DIR" login ghcr.io -u "$GHCR_USER" --password-stdin <<<"$GHCR_TOKEN"
  local service
  for service in backend frontend; do
    if ! docker --config "$DOCKER_CONFIG_DIR" pull --quiet "$IMAGE_REGISTRY/rexchess-$service:$SHA"; then
      # nothing was restarted: the containers still run the previous commit, so put its files back too
      git checkout --quiet --detach "$checkout"
      return 1
    fi
  done

  # Returns once every service is healthy, and fails if one is not
  compose up -d --no-build --remove-orphans --wait --wait-timeout 420
  # `up` leaves a container running when only a mounted file changed, and git replaces the file:
  # restart what reads one
  compose restart caddy
  if [ -n "$(compose ps -q alloy 2>/dev/null)" ]; then compose restart alloy; fi
  compose ps
  # old versions of this app only, and never the one a rollback would need
  docker images --format '{{.Repository}}:{{.Tag}}' |
    grep -E "^$IMAGE_REGISTRY/rexchess-(backend|frontend):" |
    grep -vE ":($SHA|${previous:-$SHA})$" |
    xargs -r docker rmi >/dev/null || true
}
main </dev/null
