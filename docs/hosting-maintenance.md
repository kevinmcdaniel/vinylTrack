# Home server update schedule

What gets updated on the M1 Pro home server, how often, and how. This is the maintenance half of the host runbook ([#59](https://github.com/kevinmcdaniel/vinylTrack/issues/59)); how the machine is set up in the first place lands in `hosting.md` with that issue.

The server runs **lights-out**, so every step here is done remotely from the daily-use computer. The only exception is the quarterly battery check.

```bash
ssh vinyl-admin          # Cloudflare Access SSH; setup in hosting-remote-access.md
```

If the Cloudflare path is down, use the break-glass path: UniFi Teleport, then `ssh vinyl-lan`. See [hosting-remote-access.md](hosting-remote-access.md).

Paths below (`/Users/_vinyltrack/…`, `/usr/local/libexec/vinyltrack/…`, daemon labels) follow the #59 plan. Correct them here once the host is actually built. The `cloudflared` daemon is built and its paths are real; see [`cloudflared` daemon](#cloudflared-daemon).

## Schedule at a glance

| what | cadence | when | downtime |
|---|---|---|---|
| macOS security responses | automatic | as Apple ships them | none, or one unattended reboot |
| macOS point releases (e.g. 26.x) | monthly | maintenance window, within 30 days of release | one reboot (a few minutes) |
| macOS major versions | deliberate | wait for the `.1` or `.2`, typically 2–3 months after release | one reboot plus re-verification |
| Homebrew packages (`colima`, `docker`, `cloudflared`, …) | monthly | maintenance window | about 1 minute per restarted service |
| UniFi gateway firmware (UniFi OS / Network) | monthly check | maintenance window, *after* the Mac is verified | the gateway reboots, so the whole home network drops briefly |
| Security advisory for `cloudflared` / Docker / macOS / UniFi | out of cycle | **within 72 hours** | as above |
| App images (`be`, `fe`, `mailer`, base images `node:24-alpine`, `postgres:17-alpine`) | every release, and **at least monthly** | tag a release (#60) | seconds (rolling `up -d`) |
| Postgres **minor** version (17.x) | with app images | automatically with the next image pull | seconds |
| Postgres / Node **major** version | planned | its own issue (Node: #31) | planned window |
| npm dependencies / Dependabot alerts | weekly review | with the next code change | none (ships in a release) |
| Backup restore test | quarterly | maintenance window | none (scratch DB) |
| Battery and hardware check | quarterly | in person, the only physical step | none |
| Credential rotation | per credential | see [Rotation](#rotation) | none to seconds |
| Domain renewal / Cloudflare account check | yearly | a month before the domain expires | none |

**Maintenance window:** first Sunday of the month, morning (low family use). Move it freely; the point is that there is one, so updates don't pile up.

## Monthly window: in order

Order matters: back up first, reboot last.

1. **Check the starting state.** Everything should be healthy *before* anything changes, so a problem afterwards is clearly caused by the update:
   ```bash
   sudo -u _vinyltrack -H /usr/local/libexec/vinyltrack/deploy.sh status
   ```
   It prints the running release and `ps`, and exits non-zero unless `db`, `be` and `fe` are all healthy.
   Also check that the tunnel shows **Healthy** in Zero Trust → Networks → Tunnels.
2. **Take a backup now,** not last night's: run the nightly job by hand. It writes an encrypted dump to the USB drive ([Backups](#backups)):
   ```bash
   sudo -u _vinyltrack -H /usr/local/libexec/vinyltrack/backup.sh
   ```
   Every deploy also takes one automatically (`backups/pre-<tag>-*.sql.gz.age`, [hosting-deploy.md](hosting-deploy.md)).
3. **Homebrew:**
   ```bash
   brew update
   brew outdated            # read this before upgrading
   brew upgrade
   brew cleanup
   ```
4. **Restart only the services whose binaries changed.**
   - `colima`: the new binary is used only once the VM restarts, and restarting the VM stops vinylTrack for about a minute: `sudo launchctl kickstart -k system/com.vinyltrack.colima`. The stack returns via `restart: unless-stopped`.
   - Inside the VM, the Docker engine is updated with `colima update` if the installed Colima has it (`colima --help`). **Never `colima delete`.** The Postgres volume lives inside the VM's disk, and deleting the VM deletes the database.
   - **`cloudflared`: last, and not over the tunnel.** Restarting `cloudflared` cuts the `ssh vinyl-admin` session you'd be using, and briefly takes the app offline. Do this step over **Teleport** (`ssh vinyl-lan`), so a `cloudflared` that fails to come back is still fixable:
     ```bash
     sudo launchctl kickstart -k system/com.cloudflare.cloudflared
     ps -axo user,pid,command | grep '[c]loudflared'   # one line, user _cloudflared
     ```
     Then confirm the tunnel is **Healthy** in the dashboard, and that `ssh vinyl-admin` works again from a second terminal *before* you close the LAN session. If `ps` shows `root`, or two lines, an upgrade has rewritten the plist or `brew services` started a second copy. Fix it as described in [`cloudflared` daemon](#cloudflared-daemon).
5. **macOS:**
   ```bash
   softwareupdate -l
   sudo softwareupdate -i -a -R
   ```
   `-R` reboots when needed. The Mac comes back unattended (FileVault is off, and every service, `cloudflared` included, is a LaunchDaemon). On Apple silicon, `softwareupdate` can ask for a volume owner's credentials (`--user <admin> --stdinpass`). Note what it actually asks for the first time, and update this step.
6. **Verify:** reconnect, then repeat step 1. Also check that:
   - the public hostname loads,
   - the uptime monitor is green,
   - the tunnel shows **Healthy** in Zero Trust → Networks → Tunnels.
7. **UniFi gateway firmware, only after everything above is verified.** UniFi Network → Settings → Control Plane → Updates. The gateway reboot drops the whole home network, including Teleport and the tunnel, for a few minutes. Don't do it while connected *through* Teleport, and don't do it in the same step as a Mac change, so any breakage has only one cause.

**If something breaks:**
- **Homebrew package:** `brew` keeps no old versions after `cleanup`. Skip `cleanup` until verification passes if a rollback might be needed, or reinstall a specific version from its bottle.
- **macOS:** point releases can't be rolled back. That's why majors wait for `.1` or `.2`, and why the backup comes first.

## `cloudflared` daemon

One LaunchDaemon, running as the `_cloudflared` role account:

| what | where |
|---|---|
| plist | `/Library/LaunchDaemons/com.cloudflare.cloudflared.plist`, `root:wheel` `644` |
| label | `com.cloudflare.cloudflared` |
| user / group | `UserName` `_cloudflared`, and `GroupName` set to that account's own group, **not** `staff` |
| restart | `KeepAlive` **`true`** (the installer writes `SuccessfulExit` `false`, which leaves it down if it ever exits cleanly), `ThrottleInterval` 5 |
| tunnel token | `/Library/Application Support/com.cloudflare.cloudflared/token` (`--token-file`). Directory `700` and file `600`, both owned by `_cloudflared`. There's no `/etc/cloudflared` or config file |
| logs | `/Library/Logs/com.cloudflare.cloudflared.{out,err}.log`, owned by `_cloudflared` |

- **Never `brew services start cloudflared`.** It installs its own job (`sh.brew.cloudflared`) running as **root**, next to this one. If one appears, stop it with `brew services stop cloudflared` (as the admin, not with `sudo`).
- **Killing the process doesn't stop it.** `KeepAlive` restarts it whenever it exits. Stop it with `sudo launchctl bootout system/com.cloudflare.cloudflared`, and start it with `sudo launchctl bootstrap system /Library/LaunchDaemons/com.cloudflare.cloudflared.plist`.
- **Changes to the plist only take effect on `bootout` + `bootstrap`.** `kickstart` restarts the process with the plist launchd already has loaded.
- **Healthy:** `ps` shows exactly one `cloudflared`, user `_cloudflared`, and the error log shows `Registered tunnel connection` lines.
- **`network is unreachable` in the log** means the Mac itself is offline (usually Wi-Fi not rejoining after a sleep or blip), not a Cloudflare problem. `cloudflared` reconnects on its own once the network is back. Ethernet avoids it.
- **Cloudflare error 1033 / HTTP 530** for a hostname means no tunnel connection is live: check the tunnel's status in Zero Trust, then the log above.
- **Get told when it drops:** Zero Trust → Notifications → Add → *Tunnel Health Alert* emails you when the tunnel goes unhealthy, so an outage doesn't first show up as a failed deploy.

## Power and sleep

The server is a closed-lid MacBook with no external display, so it would normally sleep when the lid shuts. `pmset sleep 0` doesn't prevent that; `disablesleep` does:

```bash
sudo pmset -a disablesleep 1
sudo pmset -c sleep 0 disksleep 0 displaysleep 5 womp 1 autorestart 1 tcpkeepalive 1 powernap 0
pmset -g | grep -iE 'SleepDisabled|^ sleep|autorestart|womp'   # SleepDisabled 1, sleep 0
```

- `autorestart 1` brings the Mac back after a power cut, which everything above relies on.
- If it still sleeps, `pmset -g log | grep -iE 'Sleep|Wake' | tail -10` names the cause.
- Re-check `pmset -g` after macOS updates; a major version can reset power settings.
- Keep it on a hard surface (it vents through the base), and set a charge limit if System Settings → Battery offers one (see the battery check under [Quarterly](#quarterly)).

## Colima daemon

One LaunchDaemon runs vinylTrack's Colima VM as `_vinyltrack`, so it starts at boot with nobody logged in:

| what | where |
|---|---|
| plist | `/Library/LaunchDaemons/com.vinyltrack.colima.plist`, `root:wheel` `644` |
| label | `com.vinyltrack.colima` |
| runs | `/opt/homebrew/bin/colima start --foreground`, `UserName` `_vinyltrack`, `GroupName` its own group |
| environment | `HOME=/Users/_vinyltrack`, `PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin` (launchd gives a daemon neither; Colima needs `limactl` and `docker`) |
| launchd keys | `RunAtLoad`, `KeepAlive`, `ThrottleInterval` 30, `ExitTimeOut` 120 (time for the VM, and Postgres in it, to shut down cleanly at reboot) |
| VM settings | `~/.colima/default/colima.yaml`, created by the first manual start: `colima start --vm-type vz --cpu 2 --memory 4 --disk 40`. The disk can grow later but never shrink |
| logs | `/Library/Logs/com.vinyltrack.colima.{out,err}.log`, owned by `_vinyltrack` |

- **`--foreground` is required.** Without it `colima start` exits once the VM is up, and `KeepAlive` restarts it in a loop.
- **Never `brew services start colima`.** It starts a second VM as the admin.
- **Stop it with `sudo launchctl bootout system/com.vinyltrack.colima`**, not `colima stop`: `KeepAlive` brings it straight back.
- **Healthy:** `ps -axo user,pid,command | grep -E '[c]olima|[l]imactl'` shows only `_vinyltrack`, `sudo -u _vinyltrack -H docker info` answers, and the Docker socket under `/Users/_vinyltrack/.colima` isn't reachable from the admin account without `sudo`.

## macOS versions

- **Security responses** (Apple's out-of-band security fixes): System Settings → General → Software Update → Automatic Updates → *Install Security Responses and system files* **on**. They install without a full update, and occasionally reboot. The Mac comes back by itself.
- **Automatic downloads on, automatic install of macOS updates off.** Point releases install in the monthly window, so an update never reboots the server at a random time.
- **Major versions (e.g. 26 → 27)** wait for the `.1` or `.2` release. Before upgrading, check release notes and issue trackers for the four things that must keep working: `cloudflared`, Colima (its virtualization framework), `sshd` with the `sshd_config.d` drop-in, and LaunchDaemons running as role accounts. Do it in a window with time to spare.
- Firmware updates come bundled with macOS on Apple silicon; there's no separate step.

## App images and base images

The app is updated only by **tagging a release** ([#60](https://github.com/kevinmcdaniel/vinylTrack/issues/60)); nobody pulls images by hand on the host.

- Each release rebuilds `be`, `fe`, and `mailer` from `node:24-alpine`, and pulls the current `postgres:17-alpine`. That means base-image security fixes arrive only when a release is cut.
- **If 30 days pass without a release, cut a patch release anyway** (`vX.Y.Z+1`, no code changes needed), just to pick up base-image fixes.
- **Postgres minor versions** (17.x) are drop-in: a new image on the same data directory. **Major versions** (17 → 18) need a dump and restore, or `pg_upgrade`, so they get their own issue and a planned window.
- **Node major versions** follow #31 (26, once it's LTS), not this schedule.

## Security advisories (out of cycle)

Don't wait for the monthly window when there's a security fix for anything exposed to the network. Apply within **72 hours**:

| component | where advisories appear |
|---|---|
| macOS | Apple security releases (support.apple.com/100100) |
| UniFi Cloud Gateway (Teleport) | UniFi security advisory bulletins (community.ui.com → Releases / Security) |
| `cloudflared` | GitHub releases for `cloudflare/cloudflared` (watch → releases) |
| Colima / Docker engine | GitHub releases for `abiosoft/colima`, plus Docker security announcements |
| npm dependencies | Dependabot alerts on this repo |

Same steps as the monthly window, for just the affected piece.

## Quarterly

- **Restore test:** the [restore drill](#restore-drill) below. A backup that has never been restored doesn't count.
- **Battery and hardware:** the one physical step. A laptop that's always charging can end up with a **swollen battery**, which is a fire and hardware risk. Look for a lifted trackpad, a case that rocks on a flat surface, or a gap at the seams. Remotely, check the condition and cycle count:
  ```bash
  system_profiler SPPowerDataType | grep -E 'Cycle Count|Condition|Maximum Capacity'
  ```
  If the condition isn't `Normal`, or there's any sign of swelling, power the Mac down and get the battery serviced.
- **Disk space:**
  ```bash
  df -h /
  sudo -u _vinyltrack -H colima ssh -- df -h
  ```
  The nightly job prunes the drive itself (14 daily, 8 weekly) and each deploy keeps its last 5 dumps. Check the drive too: `df -h /Volumes/<drive>`.

## Backups

The database lives inside Colima's VM disk, so losing the VM loses the data. Two kinds of backup, both encrypted with [`age`](https://github.com/FiloSottile/age) to a key whose private half is **never on the Mac** (FileVault is off by design, for unattended reboots):

| what | where | kept | taken by |
|---|---|---|---|
| nightly | `<drive>/vinyltrack/daily/vinyltrack-<utc>.sql.gz.age`, Sunday's also in `weekly/` | 14 daily, 8 weekly | `backup.sh`, LaunchDaemon `com.vinyltrack.backup`, 03:17 |
| pre-deploy | `/Users/_vinyltrack/backups/pre-<tag>-<utc>.sql.gz.age` | last 5 | `deploy.sh`, before every deploy or rollback |

Both stream `pg_dump | gzip | age` out of the `db` container: no container mounts the drive, and nothing unencrypted is written anywhere. The drive is the USB drive plugged into the Mac. It survives a dead VM or a dead internal disk, but not fire or theft of the whole desk: it is **not off-site**.

- **Status:** `deploy.sh status` prints `backup: newest vinyltrack-<utc>.sql.gz.age`, or `backup: drive not mounted` or `not configured`. A date that isn't last night means the job stopped; its log is `/Library/Logs/com.vinyltrack.backup.{out,err}.log`, and failures also go to `log show --predicate 'senderImagePath CONTAINS "logger"' --last 1d | grep vinyltrack-backup`.
- **Drive unplugged:** the job checks the drive is really mounted (macOS leaves an empty `/Volumes/<name>` folder behind), writes nothing, prunes nothing and exits non-zero. Plug it back in; the next night catches up.
- **A failed night never deletes a good backup:** pruning only runs after a dump succeeds.
- **`launchctl print system/com.vinyltrack.backup` shows `last exit code = 78: EX_CONFIG` and the logs are empty:** launchd couldn't start the job at all, so `backup.sh` never ran. That usually means a `UserName` or `GroupName` it can't resolve. The plist sets no `GroupName`, because `_vinyltrack` has no group of its own (#160). If running the script by hand as `_vinyltrack` works, look at the plist, not the script.
- **The log says `operation not permitted` writing to the drive:** macOS privacy protection, not file permissions (an external volume with `Owners: Disabled` lets everyone write). `vinyltrack-backup` is missing from Full Disk Access, its switch is off, or it was rebuilt since it was granted (step 5).

### One-time setup

Do this **before** reinstalling the host scripts from #136: the new `deploy.sh` refuses to deploy without the key, so a deploy without it stops at its backup step, before anything changes.

1. **The key, on your laptop** (never on the Mac):
   ```bash
   brew install age
   age-keygen -o vinyltrack-backup.key       # prints "Public key: age1..."
   ```
   Put `vinyltrack-backup.key` in your password manager (as a file or secure note), then delete it from disk. **Without it no backup can ever be restored.**
2. **The public key, on the Mac:**
   ```bash
   brew install age
   echo 'age1...' | sudo tee /Users/_vinyltrack/backup.pub >/dev/null      # the "Public key:" line
   sudo chown _vinyltrack /Users/_vinyltrack/backup.pub && sudo chmod 644 /Users/_vinyltrack/backup.pub
   ```
3. **The drive:** format it APFS (Disk Utility), give it a name without spaces (e.g. `VinylBackup`), and let `_vinyltrack` write to it:
   ```bash
   sudo mkdir -p /Volumes/VinylBackup/vinyltrack && sudo chown _vinyltrack /Volumes/VinylBackup/vinyltrack
   ```
   If the folder shows as owned by your user, the volume ignores ownership; that works too. Then add the path to `/Users/_vinyltrack/.env`:
   ```bash
   echo 'VINYLTRACK_BACKUP_DIR=/Volumes/VinylBackup/vinyltrack' | sudo tee -a /Users/_vinyltrack/.env >/dev/null
   ```
4. **The scripts:** reinstall `host/libexec/` ([hosting-deploy.md](hosting-deploy.md#one-time-setup) step 1, which now includes `backup.sh`).
5. **The launcher and its disk access** (#162). macOS blocks background jobs from writing to a USB drive (`operation not permitted`) unless the program launchd starts holds Full Disk Access. That program is `vinyltrack-backup`, a few lines of C that run `backup.sh` as their child, so only it gets the access, not `/bin/bash`. Build it on the Mac (the compiler comes with Homebrew's Command Line Tools):
   ```bash
   # from the repo first: scp host/launcher/vinyltrack-backup.c vinyl.admin:
   cc -Wall -Wextra -Werror -O2 -o vinyltrack-backup vinyltrack-backup.c
   sudo install -o root -g wheel -m 755 vinyltrack-backup /usr/local/libexec/vinyltrack/ && rm vinyltrack-backup vinyltrack-backup.c
   ```
   Then **System Settings → Privacy & Security → Full Disk Access → +**, press **Cmd-Shift-G**, enter `/usr/local/libexec/vinyltrack/vinyltrack-backup`, add it and make sure its switch is on. Rebuilding the launcher changes the binary: remove the old entry and add it again.
6. **The LaunchDaemon:**
   ```bash
   sudo install -o root -g wheel -m 644 com.vinyltrack.backup.plist /Library/LaunchDaemons/
   sudo touch /Library/Logs/com.vinyltrack.backup.{out,err}.log && sudo chown _vinyltrack /Library/Logs/com.vinyltrack.backup.{out,err}.log
   sudo launchctl bootstrap system /Library/LaunchDaemons/com.vinyltrack.backup.plist
   ```
   (`scp host/launchd/com.vinyltrack.backup.plist vinyl.admin:` from the repo first.)
   If the plist was already loaded, `sudo launchctl bootout system/com.vinyltrack.backup` first, so launchd reads the new one.
7. **Run it once now,** then check status shows it:
   ```bash
   sudo launchctl kickstart -k system/com.vinyltrack.backup
   sleep 30; cat /Library/Logs/com.vinyltrack.backup.out.log
   sudo launchctl print system/com.vinyltrack.backup | grep -E 'runs|last exit'     # last exit code = 0
   sudo -u _vinyltrack -H /usr/local/libexec/vinyltrack/deploy.sh status | grep backup
   ```
8. **Old plaintext dumps:** deploys before #136 left unencrypted `pre-*.sql.gz` files. Once the first nightly backup exists, delete them: `sudo rm /Users/_vinyltrack/backups/pre-*.sql.gz`.
9. **Run the [restore drill](#restore-drill) once.**

### Restore drill

On your laptop, which has Docker and the key. Nothing on the Mac changes.

```bash
scp vinyl.admin:/Volumes/VinylBackup/vinyltrack/daily/<newest>.sql.gz.age .
# key from the password manager into a file for the drill, deleted at the end
docker run -d --rm --name vt-restore -e POSTGRES_PASSWORD=drill postgres:17-alpine
sleep 5
age -d -i vinyltrack-backup.key <newest>.sql.gz.age | gunzip | docker exec -i vt-restore psql -q -U postgres
docker exec vt-restore psql -U postgres -c 'select (select count(*) from "user") users, (select count(*) from album) albums, (select count(*) from copy) copies'
docker stop vt-restore && rm vinyltrack-backup.key <newest>.sql.gz.age
```

Compare the counts with the app (Collections page, admin Users page). Record the date in the quarterly checklist.

### Restoring production

Only for real data loss. **Stop `fe` first and keep it stopped until the restore is done:** while the database is empty, the first person to sign in becomes admin.

```bash
# on the Mac, as the admin
v=$(cat /Users/_vinyltrack/current-version)
dc() { sudo -u _vinyltrack -H sh -c "cd && VINYLTRACK_VERSION=$v docker compose -p vinyltrack --env-file .env -f releases/$v/compose.prod.yml $*"; }
dc stop fe
dc exec -T db psql -U vinyltrack -d vinyltrack -c "'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'"
```
Then from your laptop, streaming the decrypted dump straight into `psql` so it never lands on the Mac's disk:
```bash
age -d -i vinyltrack-backup.key <file>.sql.gz.age | gunzip | ssh vinyl.admin "sudo -u _vinyltrack -H sh -c 'cd && VINYLTRACK_VERSION=$v docker compose -p vinyltrack --env-file .env -f releases/$v/compose.prod.yml exec -T db psql -q -U vinyltrack -d vinyltrack'"
```
Check `deploy.sh status`, then `dc start fe` and sign in as the admin straight away. A dump from an older release than the one running is fine: its `_prisma_migrations` table comes with it, and the next deploy runs any migrations it lacks.

## Rotation

| credential | cadence | how |
|---|---|---|
| Mailer Gmail refresh token + `mailer_token` | every 6 months, or on suspected leak | see [Mailer token](#mailer-token) below. **A revoked or expired grant fails every deploy** (mailer unhealthy) until replaced |
| Cloudflare Access service token `vinyltrack-ci` (`CF_ACCESS_CLIENT_*`) | yearly, **before its 1-year expiry** | create a new token → add it to the `ssh.<family-domain>` CI policy → update the GitHub `production` secrets → test a `status` deploy → delete the old token |
| CI deploy SSH key (`DEPLOY_SSH_KEY`) | yearly, alongside the service token | new ed25519 key → public half into `_vinyldeploy`'s `authorized_keys` (with `restrict`) → GitHub secret → test → remove the old public key |
| Admin SSH key (`id_ed25519_vinyl_admin`) | on a new laptop, or on suspected leak | new key → add the public half on the Mac → test `ssh vinyl-admin` → remove the old one |
| Cloudflare Tunnel token | on suspected leak | rotate the tunnel's token in the Cloudflare Zero Trust dashboard → write it to the token file (owner `_cloudflared`, mode `600`; see [`cloudflared` daemon](#cloudflared-daemon)) → `kickstart -k` the daemon |
| Turnstile secret | on suspected leak | rotate in the Cloudflare dashboard → `secrets/turnstile_secret_key` → restart `be` |
| Discogs token | on suspected leak, or when lookups say Discogs refused it | generate a new one in Discogs' Developer Settings → `secrets/discogs_token` → recreate `be` with `--force-recreate` (command below, `be` in place of `mailer`) |
| Production DB password | on suspected leak | `ALTER USER` in Postgres and `secrets/db_password` together, then restart `be`. Postgres reads the file only when it first creates the database, so changing the file alone does nothing |

### Mailer token

The mailer's Gmail grant (#62) is a refresh token for the sender user, `gmail.send` only.

1. Run `npm run authorize -- --out <new path>` as the sender user ([hosting-deploy.md](hosting-deploy.md#one-time-setup), step 7) → a new token file.
2. Replace `/Users/_vinyltrack/secrets/gmail_refresh_token` (as `_vinyltrack`), then restart the mailer: `sudo -u _vinyltrack -H sh -c 'cd && v=$(cat current-version) && VINYLTRACK_VERSION=$v docker compose -p vinyltrack --env-file .env -f releases/$v/compose.prod.yml up -d --force-recreate mailer'`. **`--force-recreate` is required:** a changed secret file doesn't change the compose config, so a plain `up -d` leaves the old container running with the old token in memory. Check `deploy.sh status` shows it healthy **before** step 3, or step 3 revokes the token the mailer is still using.
3. Revoke the old grant: the sender's Google Account → Security → Third-party connections, or Admin console → Security → API controls.
4. Rotate `mailer_token` alongside it: new random value in `secrets/mailer_token`, then recreate **both** in one go: `up -d --force-recreate be mailer` (same command shape as step 2). Without `--force-recreate` neither restarts, and the old (possibly leaked) token keeps working.

**Emergency stop: change the sender user's password.** Google revokes every refresh token carrying Gmail scopes on a password change. Expect the mailer to go unhealthy, and deploys to fail, until step 1–2 are redone.

**Known gap:** the mailer's `egress` network can reach any host, not only Google's APIs. Docker/Colima can't restrict destinations without a filtering proxy. The fixed template, link allowlist, bearer token and rate limits (3 per recipient, 30 overall, per 15 min) are what bound misuse.

**Emergency revoke:** deleting the `vinyltrack-ci` service token in Zero Trust cuts CI off at the edge immediately. Removing a key from `authorized_keys` cuts that key off at the Mac. Either alone is enough.

## Yearly

- The domain's auto-renew is on at Cloudflare Registrar, and the payment method is current. Check a month before expiry.
- Review who has access: the Access policy emails on `ssh.<family-domain>` (and on `vinyl.<family-domain>` until #11), UniFi Teleport invites, and the keys in `authorized_keys` for `<admin>` and `_vinyldeploy`.
- Review this schedule: remove what no longer applies, add anything new that runs on the host.
