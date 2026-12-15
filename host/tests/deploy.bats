#!/usr/bin/env bats
# deploy.sh runs as _vinyltrack and does the actual deploy (#60). Sourced, not
# executed: `docker`, `curl`, `sleep` and `logger` are stubbed as functions
# that record their calls, and ROOT points at a temp dir.

setup() {
  # shellcheck source=../libexec/deploy.sh
  source "$BATS_TEST_DIRNAME/../libexec/deploy.sh"
  ROOT="$BATS_TEST_TMPDIR/root"
  mkdir -p "$ROOT"
  CALLS="$BATS_TEST_TMPDIR/calls"
  : > "$CALLS"
  HEALTH="healthy"        # what `docker inspect` reports for every service
  UNHEALTHY_SERVICE=""    # one service that reports unhealthy regardless
  COMPOSE_SERVICES="db be fe mailer"   # what `compose config --services` lists
  FAIL_ON=""              # a docker subcommand (e.g. "migrate") that should fail
  FETCH_FAILS=""

  docker() {
    echo "VERSION=${VINYLTRACK_VERSION:-} docker $*" >> "$CALLS"
    local last="${!#}"
    case "$*" in
      *" config --services"*) printf '%s\n' $COMPOSE_SERVICES migrate ;;
      inspect*) if [ -n "$UNHEALTHY_SERVICE" ] && [ "$last" = "id-$UNHEALTHY_SERVICE" ]; then echo unhealthy; else echo "$HEALTH"; fi ;;
      *" ps -q "*) echo "id-$last" ;;
      *"exec -T db pg_dump"*) echo "-- dump" ;;
    esac
    if [ -n "$FAIL_ON" ] && [[ "$*" == *"$FAIL_ON"* ]]; then return 1; fi
    return 0
  }
  curl() {
    echo "curl $*" >> "$CALLS"
    [ -z "$FETCH_FAILS" ] || return 22
    local out=""
    while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done
    echo "services: {}" > "$out"
  }
  # Stands in for age (#136): writes a marker plus the stream to -o.
  age() {
    echo "age $*" >> "$CALLS"
    local out=""
    while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done
    { echo "AGE-ENCRYPTED"; cat; } > "$out"
  }
  echo "age1testrecipient" > "$ROOT/backup.pub"
  sleep() { :; }
  logger() { :; }
}

deployed() { echo "$1" > "$ROOT/current-version"; mkdir -p "$ROOT/releases/$1"; echo "services: {}" > "$ROOT/releases/$1/compose.prod.yml"; }
line_of() { grep -n -- "$1" "$CALLS" | head -1 | cut -d: -f1; }

# ── deploy ───────────────────────────────────────────────────────────────

@test "deploy fetches compose.prod.yml from the tag's GitHub Release" {
  run main deploy v1.2.3
  [ "$status" -eq 0 ]
  grep -q "curl .*https://github.com/kevinmcdaniel/vinylTrack/releases/download/v1.2.3/compose.prod.yml" "$CALLS"
  [ -f "$ROOT/releases/v1.2.3/compose.prod.yml" ]
}

@test "deploy runs pull, migrate, up in order, as project vinyltrack, with the tag as VINYLTRACK_VERSION" {
  run main deploy v1.2.3
  [ "$status" -eq 0 ]
  local pull migrate up
  pull=$(line_of "compose .* pull")
  migrate=$(line_of "run --rm migrate")
  up=$(line_of "up -d")
  [ -n "$pull" ] && [ -n "$migrate" ] && [ -n "$up" ]
  [ "$pull" -lt "$migrate" ] && [ "$migrate" -lt "$up" ]
  ! grep "docker compose" "$CALLS" | grep -v -- "-p vinyltrack" | grep -q .
  ! grep "docker compose" "$CALLS" | grep -v "^VERSION=v1.2.3 " | grep -q .
}

@test "deploy pulls the migrate image up front too (it sits in a compose profile)" {
  run main deploy v1.2.3
  [ "$status" -eq 0 ]
  grep -q -- "--profile migrate pull" "$CALLS"
}

@test "deploy reads host config from ROOT/.env when it exists" {
  touch "$ROOT/.env"
  run main deploy v1.2.3
  grep -q -- "--env-file $ROOT/.env" "$CALLS"
}

@test "first deploy skips the backup (nothing running yet)" {
  run main deploy v1.2.3
  [ "$status" -eq 0 ]
  ! grep -q "pg_dump" "$CALLS"
}

@test "a later deploy dumps the database before pulling anything" {
  deployed v1.2.2
  run main deploy v1.2.3
  [ "$status" -eq 0 ]
  [ "$(line_of pg_dump)" -lt "$(line_of "compose .* pull")" ]
  grep -q -- "-f $ROOT/releases/v1.2.2/compose.prod.yml exec -T db pg_dump" "$CALLS"
  ls "$ROOT"/backups/pre-v1.2.3-*.sql.gz.age >/dev/null
}

# #136: the pre-deploy dump is encrypted like the nightly one, never plaintext.
@test "the pre-deploy dump goes through age, and nothing unencrypted is left" {
  deployed v1.2.2
  run main deploy v1.2.3
  [ "$status" -eq 0 ]
  grep -q -- "age -R $ROOT/backup.pub -o " "$CALLS"
  head -1 "$ROOT"/backups/pre-v1.2.3-*.sql.gz.age | grep -q AGE-ENCRYPTED
  ! ls "$ROOT"/backups/*.sql.gz 2>/dev/null
  ! ls "$ROOT"/backups/*.part 2>/dev/null
}

@test "keeps only the newest 5 pre-deploy dumps" {
  deployed v1.2.2
  mkdir -p "$ROOT/backups"
  for t in 01 02 03 04 05 06; do echo x > "$ROOT/backups/pre-v1.0.$t-202601${t}T000000Z.sql.gz.age"; done
  run main deploy v1.2.3
  [ "$status" -eq 0 ]
  [ "$(ls "$ROOT"/backups/pre-*.sql.gz.age | wc -l | tr -d ' ')" -eq 5 ]
  ls "$ROOT"/backups/pre-v1.2.3-*.sql.gz.age >/dev/null
  ! ls "$ROOT"/backups/pre-v1.0.01-* 2>/dev/null
}

@test "without the backup key the deploy stops before pulling anything" {
  deployed v1.2.2
  rm "$ROOT/backup.pub"
  run main deploy v1.2.3
  [ "$status" -ne 0 ]
  [[ "$output" == *"backup.pub"* ]]
  ! grep -q " pull" "$CALLS"
}

@test "success records the new version" {
  deployed v1.2.2
  run main deploy v1.2.3
  [ "$status" -eq 0 ]
  [ "$(cat "$ROOT/current-version")" = "v1.2.3" ]
}

@test "unhealthy after deploy fails the run and keeps the old version recorded" {
  deployed v1.2.2
  HEALTH="unhealthy"
  run main deploy v1.2.3
  [ "$status" -ne 0 ]
  [[ "$output" == *"healthy"* ]]
  [ "$(cat "$ROOT/current-version")" = "v1.2.2" ]
}

@test "a failed fetch stops before docker is touched" {
  FETCH_FAILS=1
  run main deploy v1.2.3
  [ "$status" -ne 0 ]
  ! grep -q "docker" "$CALLS"
}

@test "a failed migration stops before up" {
  FAIL_ON="run --rm migrate"
  run main deploy v1.2.3
  [ "$status" -ne 0 ]
  ! grep -q "up -d" "$CALLS"
}

@test "a failed backup stops the deploy" {
  deployed v1.2.2
  FAIL_ON="pg_dump"
  run main deploy v1.2.3
  [ "$status" -ne 0 ]
  ! grep -q "compose .* pull" "$CALLS"
}

@test "deploy health-checks db, be, fe and the mailer" {
  run main deploy v1.2.3
  [ "$status" -eq 0 ]
  for svc in db be fe mailer; do grep -q " ps -q $svc$" "$CALLS" || { echo "no health check for $svc"; return 1; }; done
}

@test "health-checks exactly the target release's own services, never migrate" {
  COMPOSE_SERVICES="db be fe mailer"
  run main deploy v1.2.3
  [ "$status" -eq 0 ]
  ! grep -q " ps -q migrate$" "$CALLS"
}

@test "rolls back to a release from before the mailer (its compose has no mailer)" {
  deployed v1.3.0
  COMPOSE_SERVICES="db be fe"
  UNHEALTHY_SERVICE=mailer   # would fail if mailer were checked at all
  run main rollback v1.2.0
  [ "$status" -eq 0 ]
  ! grep -q " ps -q mailer$" "$CALLS"
  [ "$(cat "$ROOT/current-version")" = "v1.2.0" ]
}

@test "fails if the release's service list can't be read" {
  FAIL_ON="config --services"
  run main deploy v1.2.3
  [ "$status" -ne 0 ]
}

@test "an unhealthy mailer fails the deploy (#62: a revoked Gmail token blocks releases)" {
  deployed v1.2.2
  UNHEALTHY_SERVICE=mailer
  run main deploy v1.2.3
  [ "$status" -ne 0 ]
  [[ "$output" == *"mailer=unhealthy"* ]]
  [ "$(cat "$ROOT/current-version")" = "v1.2.2" ]
}

# ── rollback ─────────────────────────────────────────────────────────────

@test "rollback deploys the older tag without running migrations" {
  deployed v1.2.3
  run main rollback v1.2.2
  [ "$status" -eq 0 ]
  ! grep -q "migrate" "$CALLS"
  grep -q "up -d" "$CALLS"
  [ "$(cat "$ROOT/current-version")" = "v1.2.2" ]
  [[ "$output" == *"pre-v1.2.3"* || "$output" == *"backups"* ]]
}

# ── status ───────────────────────────────────────────────────────────────

@test "status reports the current version and succeeds when healthy" {
  deployed v1.2.3
  run main status
  [ "$status" -eq 0 ]
  [[ "$output" == *"v1.2.3"* ]]
}

@test "status fails when a service is unhealthy" {
  deployed v1.2.3
  HEALTH="unhealthy"
  run main status
  [ "$status" -ne 0 ]
}

# #136: a stopped nightly job shows up in every status check.
@test "status names the newest nightly backup" {
  deployed v1.2.3
  VOLUMES_ROOT="$BATS_TEST_TMPDIR/Volumes"
  mkdir -p "$VOLUMES_ROOT/VinylBackup/vinyltrack/daily"
  echo "VINYLTRACK_BACKUP_DIR=$VOLUMES_ROOT/VinylBackup/vinyltrack" > "$ROOT/.env"
  touch "$VOLUMES_ROOT/VinylBackup/vinyltrack/daily/vinyltrack-20261214T031700Z.sql.gz.age" \
        "$VOLUMES_ROOT/VinylBackup/vinyltrack/daily/vinyltrack-20261215T031700Z.sql.gz.age"
  mount() { echo "/dev/disk4s1 on $VOLUMES_ROOT/VinylBackup (apfs, local)"; }
  run main status
  [ "$status" -eq 0 ]
  grep -qx "backup: newest vinyltrack-20261215T031700Z.sql.gz.age" <<< "$output"
}

@test "status says when the backup drive isn't mounted, without failing" {
  deployed v1.2.3
  VOLUMES_ROOT="$BATS_TEST_TMPDIR/Volumes"
  echo "VINYLTRACK_BACKUP_DIR=$VOLUMES_ROOT/VinylBackup/vinyltrack" > "$ROOT/.env"
  mount() { echo "/dev/disk1s1 on / (apfs, local)"; }
  run main status
  [ "$status" -eq 0 ]
  [[ "$output" == *"backup: drive not mounted"* ]]
}

@test "status says when the drive holds no backup yet" {
  deployed v1.2.3
  VOLUMES_ROOT="$BATS_TEST_TMPDIR/Volumes"
  mkdir -p "$VOLUMES_ROOT/VinylBackup/vinyltrack"
  echo "VINYLTRACK_BACKUP_DIR=$VOLUMES_ROOT/VinylBackup/vinyltrack" > "$ROOT/.env"
  mount() { echo "/dev/disk4s1 on $VOLUMES_ROOT/VinylBackup (apfs, local)"; }
  run main status
  grep -qx "backup: newest none yet" <<< "$output"
}

@test "status says when no backup is configured" {
  deployed v1.2.3
  run main status
  [[ "$output" == *"backup: not configured"* ]]
}

@test "status with nothing deployed says so" {
  run main status
  [ "$status" -ne 0 ]
  [[ "$output" == *"nothing deployed"* ]]
}

# ── guards ───────────────────────────────────────────────────────────────

@test "re-validates the tag even though deploy-shell already did" {
  for tag in "latest" "v1.2" 'v1.2.3;id' "../v1.2.3"; do
    : > "$CALLS"
    run main deploy "$tag"
    [ "$status" -eq 2 ] || { echo "accepted: $tag"; return 1; }
    ! grep -q . "$CALLS"
  done
}

@test "refuses unknown actions" {
  run main restart
  [ "$status" -eq 2 ]
}

@test "refuses to run while another deploy holds the lock" {
  mkdir "$ROOT/.deploy.lock"
  run main deploy v1.2.3
  [ "$status" -ne 0 ]
  [[ "$output" == *"another deploy"* ]]
  ! grep -q "docker" "$CALLS"
}

@test "releases the lock afterwards, on success and on failure" {
  run main deploy v1.2.3
  [ ! -d "$ROOT/.deploy.lock" ]
  FAIL_ON="run --rm migrate"
  run main deploy v1.2.4
  [ ! -d "$ROOT/.deploy.lock" ]
}
