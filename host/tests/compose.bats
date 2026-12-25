#!/usr/bin/env bats
# Published ports listen on localhost only (#135). Dev compose has the
# x-user-email header and committed fake secrets, so on 0.0.0.0 anyone on the
# same Wi-Fi is any seeded user. FE alone may opt in via FE_BIND for a phone.

ROOT_DIR="$BATS_TEST_DIRNAME/../.."

# Each published port entry (the list under a `ports:` key), quotes and
# leading "- " stripped.
port_entries() {
  awk '/^[[:space:]]*ports:[[:space:]]*$/ { p = 1; next }
       p && /^[[:space:]]*-[[:space:]]/ { print; next }
       { p = 0 }' "$1" | sed -E 's/^[[:space:]]*-[[:space:]]*//; s/"//g'
}

check_file() {
  local file="$1" min="$2" bad="" n=0 entry
  while IFS= read -r entry; do
    n=$((n + 1))
    case "$entry" in
      127.0.0.1:*) ;;
      '${FE_BIND:-127.0.0.1}:'*) ;;
      *) bad="$bad $entry" ;;
    esac
  done < <(port_entries "$file")
  [ "$n" -ge "$min" ] || { echo "expected at least $min port entries in $file, found $n"; return 1; }
  [ -z "$bad" ] || { echo "not bound to localhost in $file:$bad"; return 1; }
}

@test "dev compose binds every published port to localhost" {
  check_file "$ROOT_DIR/docker-compose.yml" 4
}

@test "only the FE may opt out, through FE_BIND" {
  run grep -cE '^ +- .*FE_BIND' "$ROOT_DIR/docker-compose.yml"
  [ "$output" = "1" ]
  grep -q '\${FE_BIND:-127.0.0.1}:\${FE_PORT_EXT:-5201}:4000' "$ROOT_DIR/docker-compose.yml"
}

# One setting for a phone (#181): the address the FE listens on is the one
# sign-in returns to and emailed links point at. Prod never reads it.
@test "FE_BIND also sets the FE's and mailer's public address" {
  run ruby -ryaml -e '
    svcs = (YAML.load_file(ARGV[0], aliases: true) rescue YAML.load_file(ARGV[0])).fetch("services")
    puts svcs["fe"]["environment"].values_at("AUTH_URL", "PUBLIC_HOSTNAME"), svcs["mailer"]["environment"]["PUBLIC_HOSTNAME"]
  ' "$ROOT_DIR/docker-compose.yml"
  [ "${lines[0]}" = 'http://${FE_BIND:-localhost}:${FE_PORT_EXT:-5201}' ]
  [ "${lines[1]}" = '${FE_BIND:-localhost}' ]
  [ "${lines[2]}" = '${FE_BIND:-localhost}' ]
  ! grep -q FE_BIND "$ROOT_DIR/compose.prod.yml"
}

@test "prod compose binds every published port to localhost" {
  check_file "$ROOT_DIR/compose.prod.yml" 1
}

# Container hardening (#136 part B). Ruby's bundled YAML reads the file on the
# macOS runner and in cloud sessions alike; each check prints what's missing.
prod_check() {
  ruby -ryaml -e '
    c = YAML.load_file(ARGV[0], aliases: true) rescue YAML.load_file(ARGV[0])
    svcs = c.fetch("services")
    bad = []
    case ARGV[1]
    when "hardened"
      svcs.each do |name, s|
        bad << "#{name}: read_only" unless s["read_only"] == true
        bad << "#{name}: cap_drop ALL" unless s["cap_drop"] == ["ALL"]
        bad << "#{name}: no-new-privileges" unless Array(s["security_opt"]).include?("no-new-privileges:true")
        bad << "#{name}: mem_limit" unless s["mem_limit"].to_s =~ /\A\d+m\z/
        bad << "#{name}: pids_limit" unless s["pids_limit"].is_a?(Integer)
        bad << "#{name}: tmpfs /tmp" unless Array(s["tmpfs"]).include?("/tmp")
      end
    when "caps"
      svcs.each do |name, s|
        next if name == "db"
        bad << "#{name}: cap_add #{s["cap_add"]}" if s["cap_add"]
      end
      want = %w[CHOWN DAC_OVERRIDE FOWNER SETGID SETUID]
      bad << "db: cap_add #{svcs["db"]["cap_add"]}" unless Array(svcs["db"]["cap_add"]).sort == want
    when "networks"
      nets = ->(n) { Array(svcs.dig(n, "networks")) }
      shared = nets.("fe") & nets.("db")
      bad << "fe and db share #{shared}" unless shared.empty?
      bad << "db must be only on data" unless nets.("db") == ["data"]
      bad << "data must be internal" unless c.dig("networks", "data", "internal") == true
      bad << "mailnet must be internal" unless c.dig("networks", "mailnet", "internal") == true
      bad << "fe must reach be" if (nets.("fe") & nets.("be")).empty?
      bad << "be must reach db" if (nets.("be") & nets.("db")).empty?
      bad << "migrate must reach db" if (nets.("migrate") & nets.("db")).empty?
    end
    abort(bad.join("\n")) unless bad.empty?
  ' "$ROOT_DIR/compose.prod.yml" "$1"
}

@test "every prod service is read-only, drops all caps, no-new-privileges, limited" {
  prod_check hardened
}

@test "only db adds back the caps its entrypoint needs to drop to postgres" {
  prod_check caps
}

@test "fe has no network path to db, and db has no internet" {
  prod_check networks
}
