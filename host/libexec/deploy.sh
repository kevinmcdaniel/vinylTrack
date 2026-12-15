#!/bin/bash
# deploy.sh: deploys vinylTrack on the home server, as _vinyltrack (#60).
# Called by deploy-shell through one sudoers rule; never by hand over SSH,
# though an admin can run it with `sudo -u _vinyltrack -H`.
#
#   deploy.sh deploy <tag>     fetch, back up, pull, migrate, up, wait for health
#   deploy.sh rollback <tag>   same, minus migrate (migrations are forward-only)
#   deploy.sh status           current version + health; non-zero if unhealthy
#
# Each release's compose.prod.yml comes from that tag's GitHub Release assets,
# so the compose file always matches the images. Written for macOS /bin/bash 3.2.

ROOT=/Users/_vinyltrack
REPO=kevinmcdaniel/vinylTrack
PROJECT=vinyltrack
HEALTH_TRIES=60       # × 2s
VOLUMES_ROOT=/Volumes # where macOS mounts external drives
PRE_DEPLOY_KEEP=5     # pre-deploy dumps kept in $ROOT/backups
TAG_RE='^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$'

log() {
  echo "deploy: $*"
  logger -t vinyltrack-deploy "$*"
}

fail() {
  log "FAILED: $*"
  return 1
}

compose_file() { echo "$ROOT/releases/$1/compose.prod.yml"; }

current_version() { [ -f "$ROOT/current-version" ] && cat "$ROOT/current-version"; }

compose() {
  local file="$1"; shift
  local args=(compose -p "$PROJECT")
  [ -f "$ROOT/.env" ] && args+=(--env-file "$ROOT/.env")
  docker "${args[@]}" -f "$file" "$@"
}

fetch_release() {
  local tag="$1" dir="$ROOT/releases/$1"
  mkdir -p "$dir" || return 1
  curl -fsSL -o "$dir/compose.prod.yml.tmp" \
    "https://github.com/$REPO/releases/download/$tag/compose.prod.yml" || { rm -f "$dir/compose.prod.yml.tmp"; return 1; }
  mv "$dir/compose.prod.yml.tmp" "$dir/compose.prod.yml"
}

# ── backups (#136) ───────────────────────────────────────────────────────
# Every dump is streamed pg_dump | gzip | age to the public key in
# $ROOT/backup.pub; the private key lives off the Mac and is only needed to
# restore. Nothing unencrypted touches a disk, and a dump only gets its final
# name once complete. Shared by the pre-deploy dump and backup.sh (nightly).

dump_encrypted() {
  local file="$1" current key="$ROOT/backup.pub"
  current="$(current_version)" || { log "nothing deployed: nothing to back up"; return 1; }
  [ -s "$key" ] || { log "no backup key at $key (docs/hosting-maintenance.md, Backups)"; return 1; }
  # pipefail here, not left to the caller: without it a failed pg_dump hides
  # behind gzip and age succeeding, and an empty "backup" looks good. The
  # caller has VINYLTRACK_VERSION set (compose.prod.yml requires it).
  if ! ( set -o pipefail
         compose "$(compose_file "$current")" exec -T db pg_dump -U vinyltrack -d vinyltrack | gzip | age -R "$key" -o "$file.part" ); then
    rm -f "$file.part"
    return 1
  fi
  mv "$file.part" "$file"
}

# Deletes all but the newest $3 files in $1 named like $2 (timestamped names
# sort by age).
keep_newest() {
  local dir="$1" pattern="$2" keep="$3" old
  find "$dir" -maxdepth 1 -type f -name "$pattern" | sort -r | tail -n +"$((keep + 1))" |
    while IFS= read -r old; do rm -f "$old"; done
}

# VINYLTRACK_BACKUP_DIR from $ROOT/.env: the nightly backup's folder on the USB drive.
backup_dir() {
  [ -f "$ROOT/.env" ] && sed -n 's/^VINYLTRACK_BACKUP_DIR=//p' "$ROOT/.env" | tail -1
}

# The drive a backup dir sits on: $VOLUMES_ROOT/<name>, or nothing.
backup_volume() {
  case "$1" in
    "$VOLUMES_ROOT"/?*) echo "$VOLUMES_ROOT/$(echo "${1#"$VOLUMES_ROOT"/}" | cut -d/ -f1)" ;;
  esac
}

# macOS leaves an empty folder behind when a drive is unplugged, so the folder
# existing proves nothing: the volume must show up in `mount`.
drive_mounted() {
  mount | grep -qF " on $1 ("
}

backup_status() {
  local dir volume newest
  dir="$(backup_dir)"
  if [ -z "$dir" ]; then echo "backup: not configured (VINYLTRACK_BACKUP_DIR)"; return; fi
  volume="$(backup_volume "$dir")"
  if [ -z "$volume" ] || ! drive_mounted "$volume"; then echo "backup: drive not mounted ($dir)"; return; fi
  newest="$(find "$dir/daily" -maxdepth 1 -type f -name 'vinyltrack-*.sql.gz.age' 2>/dev/null | sort -r | head -1)"
  if [ -n "$newest" ]; then echo "backup: newest $(basename "$newest")"; else echo "backup: newest none yet"; fi
}

backup() {
  local tag="$1" file
  current_version > /dev/null || return 0   # first deploy: nothing to back up
  mkdir -p "$ROOT/backups" || return 1
  file="$ROOT/backups/pre-$tag-$(date -u +%Y%m%dT%H%M%SZ).sql.gz.age"
  log "backing up database (running $(current_version)) to $file"
  dump_encrypted "$file" || return 1
  keep_newest "$ROOT/backups" 'pre-*.sql.gz.age' "$PRE_DEPLOY_KEEP"
}

# Every long-running service in *that release's* compose file must be healthy
# for a deploy to count: from #62 on that includes the mailer (a revoked Gmail
# grant fails releases), while a rollback to an older release checks only what
# it has. `migrate` is a one-shot, never health-checked.
release_services() {
  local file="$1" list svc out=""
  list="$(compose "$file" config --services)" || return 1
  for svc in $list; do
    [ "$svc" = migrate ] || out="$out $svc"
  done
  [ -n "$out" ] || return 1
  echo "$out"
}

wait_healthy() {
  local file="$1" tries="$2" i svc id state all report services
  services="$(release_services "$file")" || { log "could not read the services in $file"; return 1; }
  for ((i = 0; i < tries; i++)); do
    all=1 report=""
    for svc in $services; do
      id="$(compose "$file" ps -q "$svc")"
      state="$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null)" || state="missing"
      [ -n "$state" ] || state="missing"
      report="$report $svc=$state"
      [ "$state" = "healthy" ] || all=0
    done
    if [ "$all" = 1 ]; then
      log "healthy:$report"
      return 0
    fi
    [ $((i + 1)) -lt "$tries" ] && sleep 2
  done
  log "not healthy:$report"
  return 1
}

do_deploy() {
  local action="$1" tag="$2" file previous
  file="$(compose_file "$tag")"
  previous="$(current_version)" || previous=""
  export VINYLTRACK_VERSION="$tag"

  log "$action $tag (currently ${previous:-nothing})"
  fetch_release "$tag"                       || { fail "could not fetch compose.prod.yml for $tag"; return; }
  backup "$tag"                              || { fail "database backup failed"; return; }
  # --profile migrate: the migrate service sits in a profile, so a plain pull skips it.
  compose "$file" --profile migrate pull     || { fail "image pull failed"; return; }
  if [ "$action" = deploy ]; then
    compose "$file" run --rm migrate         || { fail "migration failed; nothing restarted"; return; }
  else
    log "rollback: migrations are not reversed. To undo schema changes, restore the pre-${previous:-<tag>} dump in $ROOT/backups"
  fi
  compose "$file" up -d --remove-orphans     || { fail "compose up failed"; return; }
  wait_healthy "$file" "$HEALTH_TRIES"       || { fail "services not healthy after $((HEALTH_TRIES * 2))s; still recorded as ${previous:-nothing}"; return; }

  echo "$tag" > "$ROOT/current-version"
  log "$action $tag done"
}

do_status() {
  local current
  current="$(current_version)" || { echo "deploy: nothing deployed yet"; return 1; }
  echo "deploy: current version $current"
  backup_status
  export VINYLTRACK_VERSION="$current"
  compose "$(compose_file "$current")" ps
  wait_healthy "$(compose_file "$current")" 1
}

main() {
  export HOME="$ROOT"
  export PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin
  set -f
  set -o pipefail

  local action="${1:-}" tag="${2:-}"
  case "$action" in
    deploy|rollback)
      if [ $# -ne 2 ] || ! [[ "$tag" =~ $TAG_RE ]]; then
        echo "deploy: invalid tag '$tag'" >&2
        return 2
      fi
      ;;
    status)
      [ $# -eq 1 ] || { echo "deploy: status takes no arguments" >&2; return 2; }
      ;;
    *)
      echo "usage: deploy.sh deploy <tag> | rollback <tag> | status" >&2
      return 2
      ;;
  esac

  if [ "$action" = status ]; then
    do_status
    return
  fi

  if ! mkdir -p "$ROOT" || ! mkdir "$ROOT/.deploy.lock" 2>/dev/null; then
    echo "deploy: another deploy is running (remove $ROOT/.deploy.lock if it isn't)" >&2
    return 1
  fi
  trap 'rmdir "$ROOT/.deploy.lock" 2>/dev/null' EXIT
  do_deploy "$action" "$tag"
}

# Run only when executed; when sourced (tests), just define the functions.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
  exit $?
fi
