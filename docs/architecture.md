# Architecture

## Repo layout

- `be/` — Express API with Prisma ORM (`@prisma/adapter-pg`)
- `fe/` — Next.js 16 App Router frontend
- `mailer/` — a small Express service that sends the sign-in email (see [Mailer](#mailer))
- `bruno/` — the [Bruno](https://www.usebruno.com) API collection, one folder per resource (see [process](process.md))
- `design/` — UX wireframes (`design/wireframes/`), the source of truth for the look; the rules are in [Design system](design-system.md)
- `docker-compose.yml` — local dev orchestration: `be`, `fe`, `mailer`, `db`, `studio`, plus one-shot `migrate`/`seed` jobs
- `compose.prod.yml` — the production stack, attached to each GitHub Release (see [Releasing and deploying](hosting-deploy.md))
- `dev-secrets/` — committed fake secrets for dev (see [Config and secrets](#config-and-secrets))
- `host/` — the scripts that run on the home server for deploys, with their bats tests
- `CLAUDE.md` — operating instructions for Claude Code sessions working in this repo (commands, conventions, strict TypeScript flags)

## Backend

- `be/src/server.ts` — Express entry point
- `be/src/app.ts` — middleware + route mounting
- `be/src/config.ts` — the only place the BE reads its environment (see [Config and secrets](#config-and-secrets))
- `be/src/database.ts` — Prisma client singleton (via `@prisma/adapter-pg`, not Prisma's default driver)
- `be/src/route/` — routers, mounted under `/api/*` from `route/index.ts`
- `be/src/controller/` — request/response handling, one file per resource
- `be/src/service/` — queries and business rules, one file per resource
- `be/src/common/` — shared middleware: error handling, `authorize.ts` (who the caller is), `policy.ts` (what they may touch)
- `be/src/prisma/` — schema, migrations, seed script

Each resource is a route → controller → service vertical; `artist` is the reference implementation. Every response uses the same envelope, and the error classes in `common/errorHandler.ts` map to status codes (`ValidationError` 406, `ConflictError` 409, `NotFoundError` 404, `AuthError` 401, `UpstreamError` 503).

`authorize.ts` resolves the caller from a short-lived bearer token the FE signs (see [Sign-in and access](#sign-in-and-access-73-74)); the `x-user-email` dev header still works in `development`/`test` only, for the BE tests and Bruno. `policy.ts` scopes collection-owned resources to the collections you own or have been shared. A resource in a collection you cannot reach reads as 404 rather than 403, so the answer doesn't reveal that it exists. See [issue #26](https://github.com/kevinmcdaniel/vinylTrack/issues/26) and the matrix comment at the top of `policy.ts`.

### The domain schema

The models live in `be/src/prisma/collection.prisma`, **not** in `schema.prisma` — that file carries only the generator and datasource, and `prisma.config.ts` points `schema` at the *directory* so both load. An empty-looking `schema.prisma` does not mean there are no models.

- `user` — someone with an account: pending, active, or declined, and maybe an admin ([#73](https://github.com/kevinmcdaniel/vinylTrack/issues/73)).
- `collection` — a named collection with an owning user, shared with other people through `collection_share`.
- `artist`, `album`, `album_artist` — the catalog. Artists are global; an album belongs to one collection.
- `label`, `label_abbreviation` — record labels, one list for the whole family, each with the abbreviations its catalog numbers start with (Columbia: CL, CS). An album's label and its catalog number are two separate fields: the abbreviations only suggest a label for a typed or scanned number, never decide it ([#164](https://github.com/kevinmcdaniel/vinylTrack/issues/164)).
- `location` — where a copy sits: nested (Room → Shelf) for physical storage, or a path for digital. Belongs to a collection.
- `owner` — who a copy belongs to.
- `copy` — one physical or digital instance, tying together an album, a location, and an owner.
- `source` — where a copy came from (person, store, other). Only stores can be added so far, each with an optional city and state; one list for the whole family ([#151](https://github.com/kevinmcdaniel/vinylTrack/issues/151)).
- `want_item` — an album-level or artist-level want.
- `track` — one track on an album, in order: disc, side, position as printed (`A1`), title, length. Deleted with its album. The whole list is written at once, as part of an album write ([#167](https://github.com/kevinmcdaniel/vinylTrack/issues/167)), matching each track to the one it was (by title and position) so its credits survive an edit, even when tracks are added above it.
- `credit` — who did what on an album or one of its tracks: an artist, a role (performer, producer, engineer, composer, lyricist, arranger, conductor, other), and a detail such as the instrument. It points at `artist`, so a sideman and a leader are the same row and the artist page can list both. Deleted with its album or track; a credited artist can't be deleted. Written whole with the album, like tracks ([#168](https://github.com/kevinmcdaniel/vinylTrack/issues/168)).
- `artist_member` — one person's time in a group: the group, their name, the years, and the instrument. It links to the member's `artist` row when we have one and stands on its own when we don't, so a band can list everyone without each of them becoming an artist. Deleted with the group; deleting a member's artist only unlinks it. Written whole with the artist ([#170](https://github.com/kevinmcdaniel/vinylTrack/issues/170)).

Two things to know before reading it. **A copy carries its own owner** rather than inheriting one from wherever it sits, which is what lets a lent record keep its attribution when it moves. And **an owner is not a user**: `owner.userId` is nullable, so a grandparent or a kid too young to sign in can own records without an account.

Landed in [issue #2](https://github.com/kevinmcdaniel/vinylTrack/issues/2) and reshaped by [issue #53](https://github.com/kevinmcdaniel/vinylTrack/issues/53). An album also keeps the MusicBrainz release a lookup matched (`musicbrainzReleaseId`) and its barcode as printed ([#16](https://github.com/kevinmcdaniel/vinylTrack/issues/16)). Album art ([#15](https://github.com/kevinmcdaniel/vinylTrack/issues/15)) and external metadata ([#16](https://github.com/kevinmcdaniel/vinylTrack/issues/16)) extend it further.

### Looking albums up on MusicBrainz (#16) and Discogs (#169)

The BE is the only caller of MusicBrainz (`be/src/common/musicbrainz.ts`), through the client it shares with Discogs (`be/src/common/upstream.ts`): one queue per process spaces calls 1.1 s apart, sends a User-Agent naming the app and this repo, and turns a failure into a 503 for our caller. MusicBrainz's limit for all its users refills every 2 seconds and often runs out before the next refill, so a busy or failed answer or a dropped connection is tried again for up to 15 s ([#187](https://github.com/kevinmcdaniel/vinylTrack/issues/187)). Good answers are kept in memory for 10 minutes, so applying a match doesn't have to ask again. Log lines carry the status or error name, never the query. `GET /api/lookup/musicbrainz/search` tries label + catalog number, then barcode, then artist + title, and answers `{ searchedBy, candidates }`; `GET /api/lookup/musicbrainz/release/:id` maps one release to album fields, with the label and artists of ours it matches by name. Both only read: the FE's confirm screen writes the ticked fields through the ordinary album update. Tests never go out; `be/src/tests/fixtures/musicbrainz/` holds trimmed real responses (MusicBrainz core data is CC0). Cover thumbnails load straight from the Cover Art Archive, which `img-src` in `fe/next.config.ts` allows. Add-copy's New album has a second entry: a collection's lookup picks a release, adds any ticked label or artist we lack, then hands only the release id to add-copy (`?mbid=`), which reads the release again and fills in the form. The album is written with the copy, by the ordinary `POST /api/copy`. The release read also brings its track list ([#167](https://github.com/kevinmcdaniel/vinylTrack/issues/167)); applying it replaces the album's tracks in the same write as the fields. It brings the personnel too ([#168](https://github.com/kevinmcdaniel/vinylTrack/issues/168)): who played, produced, engineered and wrote each song, each person matched to our artist by MusicBrainz id. A same-name artist without one is offered on the confirm screen, never assumed, and anyone else is added with their id, so the next import finds them by id. `GET /api/lookup/musicbrainz/artist/:id` reads a group's members ([#170](https://github.com/kevinmcdaniel/vinylTrack/issues/170)) for a confirm screen of its own, opened from the group's page. Using them replaces the group's whole list and adds no artists: a member we lack keeps their name and MusicBrainz id, and links when an artist gets that id.

Discogs ([#169](https://github.com/kevinmcdaniel/vinylTrack/issues/169)) is the second source, better on pressings. It refuses every request without a token, so it is on only when the `discogs_token` secret has one; `GET /api/lookup/sources` says so and the FE hides it otherwise. `be/src/common/discogs.ts` has its own queue (Discogs allows 60 requests a minute) and `be/src/service/discogs.ts` maps its releases to the same shapes, so the search and confirm screens are the same ones: `GET /api/lookup/discogs/search` and `/release/:id`. A Discogs id is a number and a MusicBrainz one a uuid, so the FE tells them apart by the id. The album keeps `discogsReleaseId`; what's etched in the run-out belongs to one disc, so it is `copy.matrixRunout`, and Discogs' version is only offered, with a box to tick per line. Under Discogs' [API terms](https://support.discogs.com/hc/en-us/articles/360009334593-API-Terms-of-Use) its catalogue facts are CC0 and kept once confirmed; its images are not, so none is fetched, shown or stored. "Data provided by Discogs.", linking the release, stands beside the data on the lookup screens and on any album with a `discogsReleaseId`. Who played on it comes from the release's `extraartists` (`be/src/service/discogsCredits.ts`): each line's roles map to ours, its `tracks` text (`A1 to A3, B2`) becomes tracks, and people match by `artist.discogsId`, then by a name the user confirms. A credit naming a track the release doesn't list is left off that track and counted on the confirm screen, never spread to the whole album.

Most MusicBrainz releases link the same pressing on Discogs. The release read passes that on as `linkedDiscogsId` (only with a token, and only for exactly one link to a release; a master stands for every pressing, so it is ignored), and the FE reads both. The confirm screen then offers one value where they agree or only one has it, and a radio starting on neither where they differ; tracks and personnel each come whole from one source. The album keeps both ids. If Discogs can't answer, the screen says so and goes on with MusicBrainz alone. **Search both** runs the two searches side by side, each with its own results.

## Frontend

- `fe/src/app/` — Next.js App Router; the browse UI lives under the `(app)` route group
- `fe/src/lib/` — `types.ts` (BE response shapes), `filters.ts` (pure helpers), plus the files below
- `fe/src/ui/` — shared components
- `fe/src/app/docs/` — this docs viewer (reads markdown from repo-root `docs/`; admins only)
- `fe/src/app/(app)/help/` — user help (reads `docs/user/` only; any approved user)
- `fe/src/app/(app)/admin/` — the admin back office: action items, workload health, runbook links ([#90](https://github.com/kevinmcdaniel/vinylTrack/issues/90))
- `fe/src/lib/config.ts` — the FE's config reader, checked at boot by `fe/src/instrumentation.ts`
- `fe/src/auth.ts` — Auth.js (JWT sessions; Google, an emailed magic link, plus a dev-only seeded-user sign-in). Every sign-in is decided by the BE (`POST /api/auth/sign-in`)
- `fe/src/proxy.ts` — answers a request with no session cookie with a `307` to `/sign-in` before any rendering ([#94](https://github.com/kevinmcdaniel/vinylTrack/issues/94)). It's a cheap first pass, not the access check
- `fe/src/lib/session.ts` — where pages check access (signed in? approved? admin?), right next to the data they fetch
- `fe/src/lib/api.ts` — server-side BE client; signs a short-lived token for the current user on every call
- `fe/src/app/(app)/collection/[collectionId]/copy/new/` — add a copy with an album already in the collection or a new one, saved together in one request ([#123](https://github.com/kevinmcdaniel/vinylTrack/issues/123)). There's no page that makes an album on its own: an album with no copy is a want, made from the want list

## Sign-in and access (#73, #74)

1. A visitor signs in with Google, or asks for a sign-in link by email (or, in dev, signs in as a seeded user). A Cloudflare Turnstile check rides along; the **BE** validates it. The emailed link is good for 15 minutes, once.
2. The BE finds or creates the `user`. The very first user ever becomes the admin; everyone after that starts **pending**.
3. A pending user sees "waiting for approval". An admin approves (optionally linking an existing `owner`) or denies at `/admin/requests`; a declined user can ask again.
4. Admins work from `/admin` ([#90](https://github.com/kevinmcdaniel/vinylTrack/issues/90)): pending requests and owners with no linked account as counts (`GET /api/admin/summary`, which also feeds the pending badge in the account menu), and fe/be/db/mailer health with versions (`GET /api/admin/health`, which reports a failing workload as `down` rather than erroring). A down mailer links its re-authorize runbook, since it blocks releases. `/admin/requests` lists pending accounts only; `/admin/users` lists every account by email ([#124](https://github.com/kevinmcdaniel/vinylTrack/issues/124)), since two accounts can share a name.
5. Every FE→BE call carries a token signed with a secret only the FE and BE share. The BE re-reads the user's status on every request, so approving or denying takes effect at once.

The FE never touches the database. Sessions are JWTs, and the only things Auth.js stores — magic-link tokens, hashed — go through the BE.

## Mailer

`mailer/` ([#62](https://github.com/kevinmcdaniel/vinylTrack/issues/62)) sends exactly one email, the sign-in link, through the family Workspace's Gmail API as a dedicated sender. Only the BE can reach it (`mailnet` is an internal network holding just the two), with a bearer token, and it rate-limits per recipient and overall. In dev it runs in log mode and prints links instead of sending. Its health reflects whether the Gmail grant still works, and a deploy requires every service healthy, so **a revoked Gmail grant blocks releases** until it is re-authorised; see [Mailer token](hosting-maintenance.md#mailer-token).

## Config and secrets

Config and secrets are kept apart ([#65](https://github.com/kevinmcdaniel/vinylTrack/issues/65)):

| kind | examples | dev | prod |
|---|---|---|---|
| config | ports, `BE_URL`, `APP_ENV`, DB host/name/user | literal values in `docker-compose.yml` | literal values in `compose.prod.yml` (#60) |
| host config | public domain | not needed | `/Users/_vinyltrack/.env`, compose interpolation only |
| secrets | `db_password` | committed fakes in `dev-secrets/` | `/Users/_vinyltrack/secrets/<name>`, `600`, owner `_vinyltrack` |

- Every secret is a **Docker secret file**, mounted at `/run/secrets/<name>` only into the services that list it. No service uses `env_file`, so `fe` never sees the DB password.
- Secret `<name>` is read from the path in `<NAME>_FILE` (`db_password` → `DB_PASSWORD_FILE`). Outside production, a plain `<NAME>` variable also works, for CI and host-run tooling. Naming convention: lowercase `snake_case`, owner first, no extension.
- `be/src/config.ts` builds the DB URL from config parts plus the password, validates everything at startup, and reports every problem at once. `APP_ENV` is required. With `APP_ENV=production` (or a misspelt value) it refuses plain-variable secrets, the automation bypass (`AUTOMATION_KEY`/`TURNSTILE_TEST_SECRET_KEY`), Cloudflare's test Turnstile secrets, and the `x-user-email` header. The FE applies the same rule.
- Dev never holds a real credential: anything that needs one uses the dev/automation workaround instead.

All BE data is fetched server-side. `be/src/app.ts` mounts no CORS middleware, so a browser-direct call to `:5202` would fail; Server Components fetch over the Docker network instead, which also keeps the signed tokens off the client. Browse filters live in the URL rather than component state, so a filtered view is shareable and the back button works.

## Local dev

`docker compose up` brings up the full stack: FE on 5201, BE on 5202, Prisma Studio on 5203, Postgres on 5204. Containers are prefixed `vinyl.*` and use the `vinylnet` docker network (`10.18.0.0/24`) — deliberately distinct from squaretrack's `square.*`/`squarenet` so both stacks can run on the same machine at once.

There's nothing to set up first: config is in the compose file and the dev DB password is a committed fake (`dev-secrets/db_password`). `.env` is optional and only overrides host ports. Every published port is bound to `127.0.0.1` (#135): dev runs the `x-user-email` header and committed fake secrets, so on `0.0.0.0` anyone on the same network would be any seeded user. Only the FE can opt out, with `FE_BIND=0.0.0.0` (plus `AUTH_URL` set to the LAN address) for phone testing; `host/tests/compose.bats` holds the rest to localhost. A dev volume created before #65 needs its password changed once; see `dev-secrets/README.md`.

CI (`.github/workflows/ci.yml`) runs on every push/PR to `main`: typecheck + lint + test for each package (BE, FE, mailer), the Bruno API collection against a booted, seeded API, the host scripts (bats under bash 3.2 on Linux, + shellcheck), and a build of the production images. The host scripts' tests also run on a Mac (`host-macos.yml`) when they change; that is a separate workflow so a release never waits for a free Mac. See [process](process.md) for what each layer catches.
