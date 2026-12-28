#!/usr/bin/env bats
# Third-party actions are pinned to a full commit SHA with the version as a
# comment (#135): a moved tag can't run new code in a job holding
# `packages: write` or the deploy secrets. Dependabot bumps both together.

WORKFLOWS="$BATS_TEST_DIRNAME/../../.github/workflows"

# Every `uses:` value, one per line, as "file:line: value".
uses_lines() {
  grep -n -E '^[[:space:]]*(-[[:space:]]+)?uses:' "$WORKFLOWS"/*.yml
}

@test "there are actions to check" {
  [ "$(uses_lines | wc -l)" -gt 10 ]
}

@test "every action is a local workflow or pinned to a 40-char SHA with its version" {
  local bad="" line value
  while IFS= read -r line; do
    value="${line#*uses:}"
    value="${value# }"
    if [[ "$value" =~ ^\./\.github/workflows/[A-Za-z0-9._-]+\.yml$ ]]; then continue; fi
    if [[ "$value" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+@[0-9a-f]{40}\ \#\ v[0-9]+(\.[0-9]+)*$ ]]; then continue; fi
    bad="$bad"$'\n'"$line"
  done < <(uses_lines)
  if [ -n "$bad" ]; then
    echo "not pinned to <sha> # v<version>:$bad"
    return 1
  fi
}

# The home server runs these scripts under macOS's /bin/bash 3.2. A release
# waits for all of ci.yml, and GitHub often has no Mac free (#183, #194), so
# there the tests run on Linux, in a pinned bash 3.2 image.
@test "CI runs the host-script tests on Linux, under a pinned bash 3.2, and needs no Mac" {
  run ruby -ryaml -e '
    jobs = YAML.load_file(ARGV[0]).fetch("jobs").values
    puts jobs.select { |j| Array(j["steps"]).any? { |s| s["run"].to_s == "./.github/scripts/host-tests-linux.sh" } }.map { |j| j["runs-on"] }
  ' "$WORKFLOWS/ci.yml"
  [ "$status" -eq 0 ]
  [ "$output" = "ubuntu-latest" ]
  run grep -E 'runs-on:.*macos' "$WORKFLOWS/ci.yml" "$WORKFLOWS/release.yml" "$WORKFLOWS/deploy.yml"
  [ "$status" -eq 1 ]
  grep -qE '^IMAGE="bash:3\.2@sha256:[0-9a-f]{64}"$' "$WORKFLOWS/../scripts/host-tests-linux.sh"
}

# What only macOS's own commands show. Its own workflow, never called by
# another, so a missing Mac can't hold up a release.
@test "the host-script tests also run on a Mac, outside CI and releases" {
  run ruby -ryaml -e '
    file = YAML.load_file(ARGV[0])
    puts file.fetch("jobs").values.map { |j| j["runs-on"] }
    # YAML 1.1 reads a bare `on` as true.
    puts file.fetch(true).keys.sort.join(" ")
  ' "$WORKFLOWS/host-macos.yml"
  [ "$status" -eq 0 ]
  [[ "${lines[0]}" =~ ^macos-[0-9]+-intel$ ]]
  [ "${lines[1]}" = "pull_request push workflow_dispatch" ]
  run grep -E 'uses:.*host-macos' "$WORKFLOWS/ci.yml" "$WORKFLOWS/release.yml"
  [ "$status" -eq 1 ]
}
