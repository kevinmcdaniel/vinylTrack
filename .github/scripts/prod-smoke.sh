#!/bin/bash
# Prod smoke test (#136 part B), run by CI's arm64 `images` job right after it
# builds the production images. Starts compose.prod.yml as deploy.sh would
# (db, then migrate, then the rest) with throwaway secrets, and proves the
# hardening doesn't break startup:
#   - db, be and fe turn healthy; mailer runs (it can't pass its Gmail check
#     without a real grant, so it is never healthy here)
#   - every container is read-only, drops all caps, has no-new-privileges and a
#     memory limit
#   - fe can't reach db, be can; db can't reach the internet
#   - the FE serves its pages (Next writes its cache into the tmpfs)
set -uo pipefail

PROJECT=vtsmoke
secrets_dir="$(mktemp -d)"
failures=0

compose() { docker compose -p "$PROJECT" -f compose.prod.yml --profile migrate "$@"; }
fail() { echo "::error::$*"; failures=$((failures + 1)); }
cid() { compose ps -q "$1"; }

cleanup() {
  if [ "$failures" -gt 0 ]; then compose logs --no-color --tail 60 || true; fi
  compose down -v --remove-orphans > /dev/null 2>&1 || true
  rm -rf "$secrets_dir"
}
trap cleanup EXIT

# Random values long enough for every config check (#65) and never one of
# Cloudflare's test keys, which production refuses.
for name in db_password internal_api_secret turnstile_secret_key auth_secret \
  google_oauth_client_secret mailer_token discogs_token gmail_client_secret gmail_refresh_token; do
  head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48 > "$secrets_dir/$name"
done
export VINYLTRACK_VERSION=ci VINYLTRACK_SECRETS_DIR="$secrets_dir" FE_PORT_EXT=5201 \
  PUBLIC_HOSTNAME=vinyl.example.com MAILER_FROM=vinyl@example.com \
  GOOGLE_OAUTH_CLIENT_ID=ci-smoke.apps.googleusercontent.com GMAIL_CLIENT_ID=ci-smoke.apps.googleusercontent.com \
  TURNSTILE_SITE_KEY=0x4AAAAAAACISMOKE0000000

# The images the job just built, under the names compose.prod.yml pulls.
for image in be fe mailer migrate; do
  docker tag "vinyltrack-$image:ci" "ghcr.io/kevinmcdaniel/vinyltrack-$image:ci" || exit 1
done

wait_healthy() {
  local service="$1" status=""
  for _ in $(seq 1 60); do
    status="$(docker inspect -f '{{.State.Health.Status}}' "$(cid "$service")" 2> /dev/null)"
    [ "$status" = healthy ] && return 0
    sleep 2
  done
  fail "$service never turned healthy (last: ${status:-no container})"
  return 1
}

compose up -d db || { fail "db did not start"; exit 1; }
wait_healthy db || exit 1
compose run --rm migrate || { fail "migrate failed under the hardened settings"; exit 1; }
compose up -d be fe mailer || { fail "the stack did not start"; exit 1; }
wait_healthy be
wait_healthy fe
[ "$(docker inspect -f '{{.State.Running}}' "$(cid mailer)")" = true ] || fail "mailer is not running"

for service in db be fe mailer; do
  id="$(cid "$service")"
  [ "$(docker inspect -f '{{.HostConfig.ReadonlyRootfs}}' "$id")" = true ] || fail "$service: root filesystem is writable"
  [[ "$(docker inspect -f '{{json .HostConfig.CapDrop}}' "$id")" == *'"ALL"'* ]] || fail "$service: capabilities not dropped"
  [[ "$(docker inspect -f '{{json .HostConfig.SecurityOpt}}' "$id")" == *no-new-privileges* ]] || fail "$service: no-new-privileges missing"
  [ "$(docker inspect -f '{{.HostConfig.Memory}}' "$id")" -gt 0 ] || fail "$service: no memory limit"
done

# Distroless images have no shell or nc: node's net module does the probing.
# Exit 0 = connected, 3 = refused, unresolvable or timed out. Anything else
# means the probe itself couldn't run, so a "can't reach" check only counts on 3.
probe() {
  compose exec -T "$1" /nodejs/bin/node -e "
    const s = require('net').connect($3, '$2');
    s.on('connect', () => process.exit(0));
    s.on('error', () => process.exit(3));
    setTimeout(() => process.exit(3), 3000);"
}
expect_blocked() {
  probe "$1" "$2" "$3"
  local code=$?
  [ "$code" -eq 3 ] || fail "$1 -> $2:$3 should be blocked (probe exited $code)"
}
# Positive controls first: each probe works and each container is up.
probe be db 5432 || fail "be cannot reach db"
probe fe be 3000 || fail "fe cannot reach be"
expect_blocked fe db 5432
# Postgres's image has busybox wget. Check it is there, then that nothing answers
# outside the internal network: on a timeout or no route wget prints an error
# and exits 1; any reply at all (even an HTTP error) would mean db got out.
if ! compose exec -T db sh -c 'command -v wget' > /dev/null 2>&1; then
  fail "db: wget unavailable, internet check could not run"
elif compose exec -T db wget -q -T 5 -O /dev/null http://1.1.1.1/ 2> /dev/null; then
  fail "db can reach the internet"
fi

for path in /api/health /sign-in; do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:5201$path")"
  [ "$code" = 200 ] || fail "GET $path answered $code"
done

if [ "$failures" -gt 0 ]; then
  echo "prod smoke: $failures failure(s)"
  exit 1
fi
echo "prod smoke: hardened stack healthy; fe isolated from db; db has no internet"
