#!/usr/bin/env bats
# vinyltrack-backup, the launcher launchd runs for the nightly backup (#162).
# Built here against a stub script instead of the installed backup.sh.

setup() {
  STUB="$BATS_TEST_TMPDIR/backup.sh"
  OUT="$BATS_TEST_TMPDIR/out"
  cat > "$STUB" <<'SH'
echo "args=$#" > "$OUT_FILE"
echo "ppid=$PPID" >> "$OUT_FILE"
exit "${STUB_EXIT:-0}"
SH
  BIN="$BATS_TEST_TMPDIR/vinyltrack-backup"
  cc -Wall -Wextra -Werror -O2 -DBACKUP_SCRIPT="\"$STUB\"" \
    -o "$BIN" "$BATS_TEST_DIRNAME/../launcher/vinyltrack-backup.c"
  export OUT_FILE="$OUT"
}

@test "runs the backup script with no arguments" {
  run "$BIN"
  [ "$status" -eq 0 ]
  grep -qx "args=0" "$OUT"
}

@test "passes the script's exit code through" {
  STUB_EXIT=3 run "$BIN"
  [ "$status" -eq 3 ]
}

# Full Disk Access belongs to the process launchd starts. If the launcher
# exec'd itself into bash, that process would be bash and lose the grant: the
# script must run as the launcher's child.
@test "runs the script as its child, not by replacing itself" {
  "$BIN" &
  local launcher=$!
  wait "$launcher"
  grep -qx "ppid=$launcher" "$OUT"
}

# It carries Full Disk Access, so it must never become a way to run anything else.
@test "refuses any argument and runs nothing" {
  run "$BIN" /bin/sh -c "echo hi"
  [ "$status" -eq 64 ]
  [ ! -e "$OUT" ]
}

@test "the installed build runs the installed backup.sh with /bin/bash" {
  grep -q '"/usr/local/libexec/vinyltrack/backup.sh"' "$BATS_TEST_DIRNAME/../launcher/vinyltrack-backup.c"
  grep -q '"/bin/bash"' "$BATS_TEST_DIRNAME/../launcher/vinyltrack-backup.c"
}
