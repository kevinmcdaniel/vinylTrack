#!/bin/bash
# backup.sh: nightly encrypted database backup to the USB drive (#136), run as
# _vinyltrack by the com.vinyltrack.backup LaunchDaemon.
#
#   <drive>/vinyltrack/daily/vinyltrack-<utc>.sql.gz.age    newest 14 kept
#   <drive>/vinyltrack/weekly/vinyltrack-<utc>.sql.gz.age   Sunday's, newest 8 kept
#
# The drive is VINYLTRACK_BACKUP_DIR in /Users/_vinyltrack/.env, e.g.
# /Volumes/VinylBackup/vinyltrack. The dump streams out of the db container
# (pg_dump | gzip | age, see dump_encrypted in deploy.sh): no container mounts
# the drive, and nothing unencrypted is written anywhere. Old backups are
# pruned only after a good one, so a failing night never costs a good copy.
# Written for macOS /bin/bash 3.2.

# shellcheck source-path=SCRIPTDIR source=deploy.sh
. "$(dirname "${BASH_SOURCE[0]}")/deploy.sh"

DAILY_KEEP=14
WEEKLY_KEEP=8

blog() {
  echo "backup: $*"
  logger -t vinyltrack-backup "$*"
}

run_backup() {
  local dir volume name file
  dir="$(backup_dir)"
  [ -n "$dir" ] || { blog "FAILED: VINYLTRACK_BACKUP_DIR is not set in $ROOT/.env"; return 1; }
  volume="$(backup_volume "$dir")"
  [ -n "$volume" ] || { blog "FAILED: VINYLTRACK_BACKUP_DIR must be on an external drive (under /Volumes): $dir"; return 1; }
  drive_mounted "$volume" || { blog "FAILED: backup drive $volume is not mounted; nothing written"; return 1; }
  current_version > /dev/null || { blog "FAILED: nothing deployed, nothing to back up"; return 1; }
  # compose.prod.yml needs the running release's tag to interpolate.
  VINYLTRACK_VERSION="$(current_version)"
  export VINYLTRACK_VERSION
  [ -s "$ROOT/backup.pub" ] || { blog "FAILED: no backup key at $ROOT/backup.pub"; return 1; }

  mkdir -p "$dir/daily" "$dir/weekly" || { blog "FAILED: cannot create $dir"; return 1; }
  name="vinyltrack-$(date -u +%Y%m%dT%H%M%SZ).sql.gz.age"
  file="$dir/daily/$name"
  dump_encrypted "$file" || { blog "FAILED: dump to $file"; return 1; }
  if [ "$(date -u +%u)" = 7 ]; then
    cp "$file" "$dir/weekly/$name" || { blog "FAILED: weekly copy"; return 1; }
  fi
  keep_newest "$dir/daily" 'vinyltrack-*.sql.gz.age' "$DAILY_KEEP"
  keep_newest "$dir/weekly" 'vinyltrack-*.sql.gz.age' "$WEEKLY_KEEP"
  blog "wrote $file"
}

backup_main() {
  export HOME="$ROOT"
  export PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin
  set -o pipefail
  run_backup
}

# Run only when executed; when sourced (tests), just define the functions.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  backup_main
  exit $?
fi
