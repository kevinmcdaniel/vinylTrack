#!/usr/bin/env bats
# backup.sh: the nightly encrypted backup to the USB drive (#136 part C).
# Sourced, not executed: `docker`, `age`, `mount`, `date` and `logger` are
# stubbed as functions, and ROOT points at a temp dir.

setup() {
  # shellcheck source=../libexec/backup.sh
  source "$BATS_TEST_DIRNAME/../libexec/backup.sh"
  ROOT="$BATS_TEST_TMPDIR/root"
  VOLUMES="$BATS_TEST_TMPDIR/Volumes"
  DRIVE="$VOLUMES/VinylBackup"
  VOLUMES_ROOT="$VOLUMES"   # /Volumes on the Mac
  mkdir -p "$ROOT/releases/v1.2.3" "$DRIVE"
  echo v1.2.3 > "$ROOT/current-version"
  echo "services: {}" > "$ROOT/releases/v1.2.3/compose.prod.yml"
  echo "age1testrecipient" > "$ROOT/backup.pub"
  echo "VINYLTRACK_BACKUP_DIR=$DRIVE/vinyltrack" > "$ROOT/.env"
  CALLS="$BATS_TEST_TMPDIR/calls"
  : > "$CALLS"
  MOUNTED="$DRIVE"          # what `mount` reports as mounted
  NOW="20261215T031700Z"    # `date -u +%Y%m%dT%H%M%SZ`
  DOW=2                     # `date -u +%u`: Tuesday
  DUMP_FAILS=""

  docker() {
    echo "docker $*" >> "$CALLS"
    case "$*" in
      *"pg_dump"*) [ -z "$DUMP_FAILS" ] || return 1; echo "-- plaintext dump" ;;
    esac
  }
  # Stands in for age: records its arguments and writes a marker plus the
  # (gzipped) stream to -o, so a test can tell the file went through it.
  age() {
    echo "age $*" >> "$CALLS"
    local out=""
    while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done
    { echo "AGE-ENCRYPTED"; cat; } > "$out"
  }
  mount() { echo "/dev/disk4s1 on $MOUNTED (apfs, local, nodev, nosuid, journaled)"; }
  date() {
    case "$*" in
      *%u*) echo "$DOW" ;;
      *) echo "$NOW" ;;
    esac
  }
  logger() { :; }
}

daily() { ls "$DRIVE/vinyltrack/daily" 2>/dev/null; }
weekly() { ls "$DRIVE/vinyltrack/weekly" 2>/dev/null; }

@test "dumps the running release's db through gzip and age onto the drive" {
  run run_backup
  [ "$status" -eq 0 ]
  [ "$(daily)" = "vinyltrack-20261215T031700Z.sql.gz.age" ]
  grep -q -- "-f $ROOT/releases/v1.2.3/compose.prod.yml exec -T db pg_dump -U vinyltrack -d vinyltrack" "$CALLS"
  grep -q -- "age -R $ROOT/backup.pub -o " "$CALLS"
  head -1 "$DRIVE/vinyltrack/daily/vinyltrack-20261215T031700Z.sql.gz.age" | grep -q AGE-ENCRYPTED
}

@test "nothing unencrypted is ever written, on the drive or anywhere under ROOT" {
  run run_backup
  [ "$status" -eq 0 ]
  ! grep -rq "plaintext dump" "$DRIVE" "$ROOT"
}

@test "only Sunday's backup is also kept as a weekly" {
  run run_backup
  [ -z "$(weekly)" ]
  DOW=7 NOW="20261220T031700Z"
  run run_backup
  [ "$(weekly)" = "vinyltrack-20261220T031700Z.sql.gz.age" ]
}

@test "keeps the newest 14 dailies and 8 weeklies" {
  mkdir -p "$DRIVE/vinyltrack/daily" "$DRIVE/vinyltrack/weekly"
  for d in 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16; do
    echo x > "$DRIVE/vinyltrack/daily/vinyltrack-202611${d}T031700Z.sql.gz.age"
  done
  for w in 01 02 03 04 05 06 07 08 09 10; do
    echo x > "$DRIVE/vinyltrack/weekly/vinyltrack-202610${w}T031700Z.sql.gz.age"
  done
  DOW=7
  run run_backup
  [ "$status" -eq 0 ]
  [ "$(daily | wc -l | tr -d ' ')" -eq 14 ]
  [ "$(weekly | wc -l | tr -d ' ')" -eq 8 ]
  daily | grep -q "vinyltrack-20261215T031700Z"     # tonight's is kept
  ! daily | grep -q "vinyltrack-20261101T"          # the oldest go first
  ! weekly | grep -q "vinyltrack-20261001T"
}

@test "a failed dump fails, keeps no partial file and prunes nothing" {
  mkdir -p "$DRIVE/vinyltrack/daily"
  for d in 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16; do
    echo x > "$DRIVE/vinyltrack/daily/vinyltrack-202611${d}T031700Z.sql.gz.age"
  done
  DUMP_FAILS=1
  run run_backup
  [ "$status" -ne 0 ]
  [ "$(daily | wc -l | tr -d ' ')" -eq 16 ]
  ! ls "$DRIVE/vinyltrack/daily" | grep -q "20261215\|\.part"
}

# macOS leaves an empty folder under /Volumes when a drive is unplugged: writing
# there would silently fill the boot disk instead of the drive.
@test "refuses to write when the drive isn't mounted" {
  MOUNTED="$VOLUMES/SomethingElse"
  run run_backup
  [ "$status" -ne 0 ]
  [[ "$output" == *"not mounted"* ]]
  [ ! -e "$DRIVE/vinyltrack" ]
  ! grep -q pg_dump "$CALLS"
}

@test "refuses a backup dir that isn't on a drive under /Volumes" {
  echo "VINYLTRACK_BACKUP_DIR=$ROOT/backups-local" > "$ROOT/.env"
  run run_backup
  [ "$status" -ne 0 ]
  [[ "$output" == *"/Volumes"* ]]
}

@test "says so when no backup dir is configured" {
  : > "$ROOT/.env"
  run run_backup
  [ "$status" -ne 0 ]
  [[ "$output" == *"VINYLTRACK_BACKUP_DIR"* ]]
}

@test "refuses to run without the public key" {
  rm "$ROOT/backup.pub"
  run run_backup
  [ "$status" -ne 0 ]
  [[ "$output" == *"backup.pub"* ]]
  ! grep -q pg_dump "$CALLS"
}

@test "with nothing deployed there is nothing to back up" {
  rm "$ROOT/current-version"
  run run_backup
  [ "$status" -ne 0 ]
  [[ "$output" == *"nothing deployed"* ]]
}

@test "the LaunchDaemon runs the installed backup.sh nightly as _vinyltrack" {
  python3 - "$BATS_TEST_DIRNAME/../launchd/com.vinyltrack.backup.plist" <<'PY'
import plistlib, sys
p = plistlib.load(open(sys.argv[1], 'rb'))
assert p['Label'] == 'com.vinyltrack.backup', p['Label']
# The launcher, not bash: Full Disk Access goes to it alone (#162).
assert p['ProgramArguments'] == ['/usr/local/libexec/vinyltrack/vinyltrack-backup'], p['ProgramArguments']
assert p['UserName'] == '_vinyltrack'
# No GroupName: there is no _vinyltrack group (its primary group is staff), and
# an unknown group makes launchd fail with EX_CONFIG before the script starts.
assert 'GroupName' not in p, 'GroupName must be unset (launchd uses the user\'s primary group)'
assert set(p['StartCalendarInterval']) == {'Hour', 'Minute'}, p['StartCalendarInterval']
assert not p.get('RunAtLoad') and not p.get('KeepAlive'), 'a one-shot nightly job'
PY
}
