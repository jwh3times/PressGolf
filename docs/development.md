# Development and configuration

## Prerequisites

- Node.js 22.13 or newer on the 22 line, 24.3 or newer on the 24 line, or 26
  and later (`engines` in `expo`'s `package.json`); 23 and 25 are not
  supported. Expo SDK 58 targets
  React Native 0.88 and React 19.3.0; see the
  [versioned SDK reference](https://docs.expo.dev/versions/v58.0.0/).
- npm, using the committed `package-lock.json`.
- Expo Go for the quickest device loop, or native build tools/a development
  build when a dependency contains custom native code.
- Docker, for `npm run test:web`, which runs the web UI suite in Playwright's
  Linux container so screenshots match CI's.
- Optional: the separately installed 1Password CLI for the maintainer
  configuration. The Supabase CLI used for database work is already a local
  development dependency and is invoked through `npx` or npm scripts.

Install exactly what the lockfile records:

```bash
npm ci
```

## Running the app

| Command | Purpose |
|---|---|
| `npm start` | Start Metro on port 8086 and show the Expo QR code |
| `npm run ios` | Start Metro and open the iOS target |
| `npm run android` | Start Metro and open the Android target |
| `npm run web` | Open the preview-only web target at `http://localhost:8086` |
| `npm start -- --tunnel` | Use a tunnel when phone and computer cannot communicate over LAN |

Every script passes `--port 8086` ([Local ports](#local-ports)), so a bare
`npx expo start` or `npx expo run:android|ios` falls back to Expo's 8081;
add `--port 8086` when running one directly.

Without server variables, Press runs local-only. Demo mode defaults on in a
plain development session and can be changed under **Settings → Demo data**.

The current dependencies run in Expo Go. Expo Go can only load native modules
included in its own runtime. After adding a package with custom native code,
install `expo-dev-client` with `npx expo install expo-dev-client` and use a
[development build](https://docs.expo.dev/develop/development-builds/introduction/).

## Local ports

The maintainer's machine runs several projects at once, so each one has its own
host ports. On that machine the shared map is `C:\dev\PORTS.md`; this section is
what Press owns, and stands without it. Press has slot 6, Supabase block
54350–54359 and private block 41600–41699. A new port takes the lowest unused
number from the private block and is added here.

| Port | Service | Set in |
| --- | --- | --- |
| 8086 | Metro (Expo dev server, native and web) | `--port 8086` in the `package.json` scripts |
| 8099 | Static web build for the Playwright suite | `tests/web/serve.mjs`, `playwright.config.ts` |
| 8098 | Store-listing renderer | `scripts/store-listing.mjs` |
| 5773 | The support site's local Worker (`npm run dev` in `site/`) | `site/vite.config.ts` |
| 54350 | Supabase shadow database (`db diff`) | `supabase/config.toml` |
| 54351 | Supabase API gateway: REST, Auth, Storage, `/mcp` | `supabase/config.toml`, `.mcp.json`, `.codex/config.toml` |
| 54352 | Supabase Postgres | `supabase/config.toml` |
| 54353 | Supabase Studio | `supabase/config.toml` |
| 54354 / 54355 / 54356 | Mailpit web UI / SMTP / POP3 | `supabase/config.toml` `[local_smtp]` |
| 54357 | Supabase analytics | `supabase/config.toml` |
| 54358 | Edge runtime inspector | `supabase/config.toml` `[edge_runtime]` |
| 54359 | Supabase pooler (off) | `supabase/config.toml` `[db.pooler]` |

The slot's other ports (Vite preview 4773, Postgres 6032–6034, pgAdmin
5650) are reserved and unused, and nothing in the private block is taken yet.
Expo fails rather than drifting when 8086 is busy in a non-interactive run, and
asks before taking another port in a terminal: answer no, because the local
Auth `site_url` is `http://127.0.0.1:8086`. The stack's ports change only after
`npx supabase stop` and `npx supabase start`.

## Adding or updating dependencies

Use Expo's installer for Expo or React Native packages so versions remain
compatible with SDK 58:

```bash
npx expo install <package>
npx expo install --fix
npx expo-doctor
```

Do not install a different React, React Native, or Expo package version merely
because npm reports a newer release. An SDK upgrade is a deliberate change and
must follow the matching Expo upgrade guide.

Jest's major is SDK-owned as well: `jest-expo` 58 is a Jest 30 preset, so a
new major of `jest` or `@types/jest` waits for the `jest-expo` of a later SDK.
Minor and patch releases still come through Dependabot.

`app.json` turns off Expo Router's async routes (`"asyncRoutes": false` on the
`expo-router` plugin). SDK 58 made them the web default, which splits each
route into its own bundle; under that split, the hole map opened from the
course guide mounted nothing on the web export. Native builds never used async
routes, so this keeps the web preview on the single bundle it used before
SDK 58. The cause inside Expo Router was not found, so the setting stays until
the web suite's course-map tests pass without it.

As of 2026-11-03, `npm ci` still reports deprecation warnings, all from test
tooling the SDK pins: `glob@7` and `inflight` through `@react-native/jest-preset`
→ `babel-jest@29`, `glob@10` through Jest 30's `test-exclude`, and
`whatwg-encoding` through jsdom 26. Never run `npm audit fix --force`; it
proposes downgrading Expo.

This project uses Continuous Native Generation. Configure native behavior in
`app.json` or a config plugin. Generated `ios/` and `android/` folders are
ignored and must not be committed or edited as source.

Android release builds are not minified. Expo SDK 58's native template turns R8
on for them, and under R8 the WorkManager library that `react-native-maps`
brings in can't create its database, so the app crashed on launch (#250). The
`expo-build-properties` plugin in `app.json` sets
`android.enableMinifyInReleaseBuilds` to `false`, as SDK 57 had it, and
`scripts/app-config.test.mjs` fails if that goes. Turning R8 on means adding keep
rules (`extraProguardRules`) for every library that needs them, then proving the
release build in the native smoke run.

Location (for yardage to the green, marking a green and marking the ball) is
foreground-only. The `expo-location` plugin in `app.json` sets the one iOS
prompt, "when in use", and turns off the plugin's default "always" prompt, which
the app never asks for. Its motion
purpose string stays, worded to say Press doesn't use motion: `expo-location`
compiles motion code into every iOS build, and App Store Connect rejects an
upload that references it without the string (ITMS-90683, #188). Press never
asks for motion access, so iOS never shows it. `scripts/app-config.test.mjs`
checks the generated `Info.plist` for both. Android gets coarse and fine
location and no background location.

The camera is for scanning a scorecard only (#385), through `expo-camera`'s
document scanner (`CameraView.scanDocumentAsync`: VisionKit on iOS, the ML Kit
document scanner from Google Play services on Android). The `expo-camera` plugin
in `app.json` sets the iOS camera purpose string, and `microphonePermission:
false` leaves out the microphone string, since Press never records sound.
`recordAudioAndroid: false` keeps the plugin from adding `RECORD_AUDIO`, and
the plugin declares `CAMERA` in the app's manifest. `expo-camera` is a native
module: a development build made before it was added doesn't have it and has to
be rebuilt. The SDK 58 reference lists `expo-camera` as included in Expo Go but
doesn't say whether `scanDocumentAsync` runs there, so try the scan on a
development build. The web build offers no scan.

The greens map uses `react-native-maps`, which is in Expo Go and needs no key
there. A store or development build for Android needs a Google Maps API key.
`app.config.js` passes `GOOGLE_MAPS_ANDROID_API_KEY` to the `react-native-maps`
config plugin as `androidGoogleMapsApiKey`, and the plugin writes it into the
Android manifest. A build without the variable has no key, and its map stays
blank on Android. iOS uses Apple Maps and needs no key. Where the key lives and
how it is restricted is under [Google Maps key](#google-maps-key-android).

The hole map is drawn with `react-native-svg`, which is also in Expo Go, from
the course map saved on the phone. It needs no key and no signal. Its
Satellite switch uses `react-native-maps`, so the Android key above applies
to it too.

## Environment variables

The app recognizes three public build-time variables:

| Variable | Purpose |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Supabase publishable/legacy anon key |
| `EXPO_PUBLIC_DEMO_MODE` | Default dataset; anything except `false` enables demo mode |

Expo embeds every `EXPO_PUBLIC_` value in the app bundle. Never put a Supabase
service-role key, database password, or any other secret in one of these
variables.

One more build-time variable, `GOOGLE_MAPS_ANDROID_API_KEY`, is read by
`app.config.js` for the Android map, not by the app's code. See
[Google Maps key](#google-maps-key-android).

The scan eval, a script the maintainer runs by hand, reads three of its own,
`SCAN_EVAL_EMAIL`, `SCAN_EVAL_PASSWORD` and `SCAN_EVAL_CARDS`; see
[The scan eval](#the-scan-eval).

For a personal Supabase project, place the URL and client key in an ignored
`.env.local` file:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_CLIENT_KEY
```

Maintainers can instead resolve the committed references in `.env.op`:

```bash
npm run start:op
```

`start:op` uses `eval`, `grep`, and `sed`, so it needs npm to run scripts in a
POSIX shell: it works on macOS, Linux and WSL. On Windows, npm runs scripts
through `cmd.exe` whatever terminal started it, so `npm run start:op` fails with
`'eval' is not recognized`, in Git Bash too. In Git Bash, run the command
yourself instead:

```bash
eval "$(op inject -i .env.op | grep -v '^#' | grep . | sed 's/^/export /')" && npx expo start --port 8086
```

In native PowerShell, inject the two values into the current process without
writing them to disk:

```powershell
$env:EXPO_PUBLIC_SUPABASE_URL = op read 'op://PressGolf/Supabase Project/url'
$env:EXPO_PUBLIC_SUPABASE_ANON_KEY = op read 'op://PressGolf/Supabase Project/anon_key'
npm start
```

## Configuring Supabase

Press remains usable without Supabase; accounts, backup, and shared outings are
then disabled.

To configure a project:

1. Create a Supabase project and leave email/password authentication enabled.
2. Keep anonymous sign-ins disabled; Press attributes remote writes to signed-in
   users.
3. Deploy the site in `site/` with its two Worker secrets, `SUPABASE_URL` and
   `SUPABASE_ANON_KEY`, set in the Cloudflare dashboard; see
   [Support and privacy site](testing-and-ci.md#support-and-privacy-site). Its
   `/reset/` and `/confirm/` pages are where the account emails link. Do this
   before the next two steps, so no email links to a page that can't yet use
   its token.
4. Under **Authentication → URL Configuration**, set the Site URL to the site
   that serves those pages (`https://pressgolf.cc` for Press), and make the
   redirect allow-list hold only its `/reset/` and `/confirm/` pages. The app
   passes no redirect URL and nothing links into it, so it needs no `press://`
   or `exp://` entry.
5. Apply the email texts in `supabase/templates/`: `confirmation.html` (Confirm
   signup), `recovery.html` (Reset password) and `password_changed.html` (the
   password-changed notification, which must be turned on), with the subjects
   `supabase/config.toml` gives them. They link to `{{ .SiteURL }}/confirm/` and
   `{{ .SiteURL }}/reset/`. The dashboard doesn't read `config.toml`, so a change
   to a template is applied there by hand.
6. In the Email sign-in provider's settings, keep **Confirm email** on, turn on
   leaked-password protection, and set the minimum password length to 8, the
   app's `MIN_PASSWORD_LENGTH`.
7. Use a custom SMTP provider before onboarding a group, with the project's
   email rate limit at 30 an hour, checked against the provider's own daily
   cap. Supabase's built-in sender is intended for testing and has restrictive,
   changeable rate limits. See the
   [SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp) and
   [production checklist](https://supabase.com/docs/guides/deployment/going-into-prod).
8. Link and migrate the project:

   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>
   npm run db:push
   ```

9. Deploy the Edge Functions, or **Delete account** can't reach a server, and
   set `read-scorecard`'s `ANTHROPIC_API_KEY` secret; see
   [Edge Functions](#edge-functions). The online course lookup stays off until
   `course-lookup` has its own key and its switch is on
   ([The online course lookup](#the-online-course-lookup)).

How the reset and confirmation links work is in
[architecture.md](architecture.md#password-reset-and-email-confirmation).

The local stack sends the same texts: `supabase/config.toml` points
`[auth.email.template.confirmation]`, `[auth.email.template.recovery]` and
`[auth.email.notification.password_changed]` at `supabase/templates/`. Local
`enable_confirmations` stays `false`, unlike production, because the integration
tests sign up throwaway accounts and sign straight in. The email provider is on
and the phone provider off (`enabled` under `[auth.email]` and `[auth.sms]`,
which switch sign-up and sign-in together). `scripts/supabase-config.test.mjs`
fails when the installed Supabase CLI warns that a `config.toml` key is
deprecated, so the next CLI major can't quietly drop a setting.

## Database migrations

The repository is the schema source of truth. Do not make unrecorded production
changes in the SQL editor.

```bash
npm run db:new add_descriptive_change
npm run db:status
npm run db:lint
npm run db:push
```

`db:status`, `db:lint` and `db:push` act on the linked project through
`--remote`. Since Supabase CLI v3, the same commands with no target act on the
local stack, so a bare `npx supabase db push` never reaches production.
`db:push` asks before it changes the project.

The initial migration is intentionally safe to reapply because it adopted a
schema that existed before migration history. New migrations should be normal,
single-application migrations and must not imitate that baseline unless there
is a specific reason. Because CI re-applies the baseline to prove it is
repeatable, tables a later migration dropped (such as `holes`, replaced by
`tees` and `tee_holes`) reappear, empty, in that throwaway database only.

CI applies every migration to Postgres 16 and runs the RLS assertions before a
merge can reach production. On `main`, the migration job uses secrets from the
GitHub `production` environment.

### Sync integration tests

`npm run test:integration` runs every `*.integration.test.ts` against a local
Supabase stack (Docker required): the sync suites in `src/sync/`, the scan eval
([The scan eval](#the-scan-eval)), and the site's
reset and confirmation pages (`site/__tests__/link-pages.integration.test.ts`),
through real auth, PostgREST, row-level security, realtime and the Edge
Functions, with every migration applied. `read-scorecard` reads with its fake
model there, and `course-lookup` asks a fake GolfCourseAPI, so the suite needs no
Anthropic or GolfCourseAPI key and spends nothing. The switches for the fakes go
in `supabase/functions/.env`, which is gitignored: `supabase start` loads it, and
`supabase secrets set` never pushes it. They don't go under
`[edge_runtime.secrets]` in `supabase/config.toml`, because `secrets set` pushes
that section to the hosted project with whatever it's given (#402). Write the
switches once, then start the stack with only the services the app uses:

```bash
printf 'READ_SCORECARD_FAKE_MODEL=on\nGOLFCOURSEAPI_FAKE=on\n' > supabase/functions/.env
npx supabase start -x studio,imgproxy,storage-api,logflare,vector,mailpit,postgres-meta,supavisor
npm run test:integration
npx supabase stop            # when you're done
```

The runner reads the stack's URL, anon key and service-role key from
`supabase status`. The account-deletion tests use the service role to read what
a deleted account has left behind, and to try deleting an auth user who still
has rows. The scorecard tests use it to read an account's daily scan count, and
the lookup tests to turn the lookup's switch on and off; they leave it off.
The link-page tests use it to make the token a reset or confirmation
email would carry (`generateLink`), so no mail service is needed and Mailpit
can stay off. Every run signs up fresh accounts and prefixes every id, so it can be
repeated against a stack that stays up. It refuses any host but `localhost` or
`127.0.0.1`.

The suites run in plain Node (`jest.integration.config.js`), so no `src/sync/` file they
import may import `react-native`, directly or through another file, or they fail to start.
Keep that code in the hook (`useDataSync.ts`), and what the suites need in a file without
it, as `sync-outcome.ts` is (#562).

`supabase stop` keeps the database, so a later `start` restores it as it was and
doesn't apply migrations added since. A missing table in the tests usually means
this: run `npx supabase migration up --local --include-all`. The edge runtime
lists functions and loads `supabase/functions/.env` as it starts, so restart the
stack after adding a function or changing that file. Without the switches, the
scorecard tests fail with `unavailable` and the lookup tests with `off`.

The stack runs on this project's own block, 54350–54359
([Local ports](#local-ports)), so another project's stack on Supabase's
defaults (54321 and up) doesn't collide with it. If something else still holds
one of its ports, such as a Windows reserved range
(`netsh int ipv4 show excludedportrange protocol=tcp`), move the stack for one
start and point the runner at it:

```bash
SUPABASE_API_PORT=<api> SUPABASE_DB_PORT=<db> SUPABASE_DB_SHADOW_PORT=<shadow> SUPABASE_STUDIO_PORT=<studio> SUPABASE_LOCAL_SMTP_PORT=<mailpit> SUPABASE_ANALYTICS_PORT=<analytics> SUPABASE_DB_POOLER_PORT=<pooler> npx supabase start -x studio,imgproxy,storage-api,logflare,vector,mailpit,postgres-meta,supavisor
SUPABASE_TEST_URL=http://127.0.0.1:<api> SUPABASE_TEST_ANON_KEY=<ANON_KEY from status> SUPABASE_TEST_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY from status> npm run test:integration
```

Copy both keys from `npx supabase status -o env`. Run it with the same port
variables as the start.

### Edge Functions

There are three Edge Functions in `supabase/functions/`:
`delete-account` ([Deleting an account](architecture.md#deleting-an-account)),
`read-scorecard` ([Reading a scorecard](architecture.md#reading-a-scorecard))
and `course-lookup` ([Looking a course up online](architecture.md#looking-a-course-up-online)).
They run on Deno, so `tsconfig.json` leaves `supabase/functions` out and
`oxlint` ignores `supabase`. `read-scorecard/card.ts`, `course-lookup/course.ts`
and the tee checks they share, `_shared/tees.ts`, are plain TypeScript that Jest
tests too, and so is `read-scorecard/scores.ts`, the scores mode's checks; `npm run typecheck` follows them from those tests, and
`allowImportingTsExtensions` in `tsconfig.json` lets it read their `.ts` imports,
which Deno needs. Their imports are pinned in the source, because every merge to
`main` deploys them; move the pins by hand. `scripts/edge-function-pins.test.mjs`
(in `npm run test:scripts`) fails until every `supabase-js` pin matches the
version `package-lock.json` resolves for the app, so a supabase-js bump,
Dependabot's included, moves them on the same branch. That change is under
`supabase/functions/`, so it also needs an `Unreleased` entry in `CHANGELOG.md`
([Changelog check](agents/releases.md#changelog-check)). Nothing checks or moves
`read-scorecard`'s `npm:@anthropic-ai/sdk` pin: Dependabot reads only the root
`package.json` and `site/package.json`.

Type-check a function when its pins move, a supabase-js bump's included, or when
its code changes. It needs Deno 2 locally; CI doesn't run it:

```bash
deno check --no-config --node-modules-dir=none supabase/functions/delete-account/index.ts
deno check --no-config --node-modules-dir=none supabase/functions/read-scorecard/index.ts
deno check --no-config --node-modules-dir=none supabase/functions/course-lookup/index.ts
```

A plain `deno check` fails here with `Could not find "@supabase/supabase-js" in a
node_modules folder`: it reads the root `package.json` and looks in the app's
`node_modules/`. `--no-config` stops that, so Deno fetches each `npm:` pin at its
own version and writes no `deno.lock` into the repository.

The functions use Supabase's default secrets (`SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`). `read-scorecard` also needs one of its own,
`ANTHROPIC_API_KEY`, the Anthropic API key it reads with; without it the function
answers `unavailable`. Set it as a function secret on the project, never in the
app or an `EXPO_PUBLIC_` variable:

```bash
npx supabase secrets set ANTHROPIC_API_KEY=<key> --remote=<project-ref>
```

or on the dashboard's Edge Function Secrets page. `secrets set` also pushes
every entry under `[edge_runtime.secrets]` in `supabase/config.toml`, so that
section stays empty; `scripts/supabase-secrets-push.test.mjs` (in
`npm run test:scripts`) fails if a push carries anything it wasn't given (#402).
The local stack needs no key: `READ_SCORECARD_FAKE_MODEL=on` in the gitignored
`supabase/functions/.env` ([Sync integration tests](#sync-integration-tests))
gives it the fake model, which the function uses only when served over plain
http. `course-lookup` has a key of its own too, `GOLFCOURSEAPI_KEY`, and a fake
in the same way ([The online course lookup](#the-online-course-lookup)).

CI's `migrate` job deploys all three. To deploy them to a personal project:

```bash
npx supabase functions deploy delete-account --remote=<project-ref> --use-api
npx supabase functions deploy read-scorecard --remote=<project-ref> --use-api
npx supabase functions deploy course-lookup --remote=<project-ref> --use-api
```

`supabase/config.toml` turns off the platform's token check for each
(`verify_jwt = false`), because each function checks the token itself.

### The online course lookup

`course-lookup` looks a course up on GolfCourseAPI.com when a golfer asks
([how](architecture.md#looking-a-course-up-online)). It is off, and the app
doesn't offer **Look it up online**, until both of these hold:

1. The function has an API: the `GOLFCOURSEAPI_KEY` function secret, the key of
   Press's GolfCourseAPI.com account, set like `ANTHROPIC_API_KEY`
   ([Edge Functions](#edge-functions)) and never in the app:

   ```bash
   npx supabase secrets set GOLFCOURSEAPI_KEY=<key> --remote=<project-ref>
   ```

2. Its switch is on. Switches are rows in `server_switches`, which no client can
   read or write; the migration adds `golfcourseapi_lookup`, off. Turn it on in the
   Supabase dashboard's SQL editor, which runs as the service role:

   ```sql
   update server_switches set enabled = true where name = 'golfcourseapi_lookup';
   ```

   Set `enabled = false` to turn it off again; no app build or deploy is needed
   either way. The app asks once, as the library search opens, so an open search
   learns of the change the next time it opens; one still offering the lookup
   after it's turned off says the lookup is off.

On the local stack, `GOLFCOURSEAPI_FAKE=on` in the gitignored
`supabase/functions/.env` ([Sync integration tests](#sync-integration-tests))
gives the function a fake GolfCourseAPI with no key, used only when the function is
served over plain http, so a hosted project never gets it. The integration tests
turn the switch on and leave it off; to try the lookup in the app against the
local stack, run the same `update` on the local database.

### The scan eval

`scripts/scan-eval/run.ts` measures how well the scan reads real scorecards
(#403). It sends each card's photos through the deployed `read-scorecard`, signed in
as a test account, so it measures what a golfer gets, the function's checks
included. Then it scores the draft that comes back against the card's answer,
typed in by hand. A course card, printed with its tees, is sent in `teeCard` mode and a finished card, with
handwritten scores, in `scores` mode (#463); one run can hold both. It's run by hand,
never by CI.

**It costs money.** Each photo is a paid call to the model, and each card also uses
one of the test account's 10 scans a day. Before it sends anything, the script says
what the run will cost, from the spec's dated estimate per photo in
`scripts/scan-eval/cards.ts`, and how many scans it will use, then waits for a yes. It
refuses more than 10 cards at a time.

**The cards** live in `.scan-eval/` at the repository's root, which git ignores, or
in the folder `SCAN_EVAL_CARDS` names. A photo of a scorecard is usually someone
else's copyright, and a finished card's carries the players' names, so never commit
one. Each card is a folder of its own:

```text
.scan-eval/
  pinehurst-8/
    1-front.jpg      photos, sent in name order: 1 to 4 JPEG, PNG or WebP, each under 5 MB
    2-back.jpg
    answer.json      what the card prints, or the scores written on it
```

`answer.json` follows `scripts/scan-eval/example/answer.json`, whose values are made
up. It gives the hole count (9 or 18), then each tee the card prints:
- its name, as printed;
- its slope and rating;
- its `yards`, `par` and `strokeIndex` rows in hole order, as the card prints them.

Use `null` for a value the card doesn't print, or for a whole row. A par or stroke
index row the card prints once goes into every tee it covers, and a ladies' row into
the tees it's for. Type stroke indexes as printed, even a nine-hole card's on the
eighteen-hole scale: the eval ranks them as Press does. `scripts/scan-eval/answer.ts`
says the same.

A finished card's `answer.json` follows `scripts/scan-eval/example/scores-answer.json`,
also made up. It gives the hole count, then `rows` in place of `tees`: each row with
scores, in the order the rows appear on the card, with the name written on it and its
gross `strokes` in hole order. Use `null` for a hole with no number written. Leave out
a row with no score. The eval pairs the
scan's rows with these in order, whatever names it read: which row is whose is the
golfer's to say in the app.

The script checks every answer, and that each card has 1 to 4 photos, before it sends
anything.

**To run it**, have a test account on the project, made by signing up in the app
like any golfer. Put its sign-in in `.env` at the repository's root, which git
ignores, with the project's URL and client key, the values `.env.op` refers to
([Environment variables](#environment-variables)):

```bash
EXPO_PUBLIC_SUPABASE_URL=<the project's URL>
EXPO_PUBLIC_SUPABASE_ANON_KEY=<its client key>
SCAN_EVAL_EMAIL=<the test account's email>
SCAN_EVAL_PASSWORD=<its password>
```

Expo reads `.env` too, so `npm start` then uses that project. Only `EXPO_PUBLIC_`
values go into the app bundle, so the test account's sign-in stays out of it.

Then run:

```bash
node --env-file=.env scripts/scan-eval/run.ts
```

Add `--yes` to skip the script's question. Node runs the TypeScript directly
and needs version 22.18 or later. The scan eval is an [Ask command](agents/guard.md#ask-commands).
Claude Code's guard still prompts with `--yes`. Codex lets the command
through, so use `--yes` only when the maintainer has requested the run.

**What it reports:** for each course card, how many of the values it prints came back right,
how many blank and how many wrong, its hole count included. Every wrong value is
listed (tee, hole, field, what the card says and what came back), then the course
cards' totals.
Wrong also counts:
- a value read where the card prints none;
- every value of a tee the card doesn't print;
- every value of a tee the scan gave without a name, since tees are matched by name.

A tee the scan missed counts as blank, and so does every value of a card the scan
answered it couldn't read. A card whose scan failed, or that a day's limit stopped, is
listed but not scored, and a run that scores no card exits with an error.

Stroke indexes are compared as Press would show them, so a nine-hole card's
eighteen-hole indexes are ranked first. A misread index can then shift the rank of
others, and count as more than one wrong, as the golfer would see it.

Wrong is the number that matters: a misread stroke index puts the pops on the wrong
holes, where a blank only asks the golfer to type it. The report holds no photo, and
only the wrong values from the cards, so its totals can go in an issue comment.

A finished card is reported per card and then over every finished card in the run,
against the bar the scores reading has to meet (spec #461): at most 1 filled box in
100 wrong, and at least 85% of the scores on the cards filled. Each rate is shown to
one decimal with whether it meets its bar; a rate that misses its bar is rounded away
from it, so one just short never shows as on it. A filled box is one the scan put a
stroke in: right, misread, or where the card has no score, which also counts as wrong.
A score left empty is blank. Every wrong score is listed (row, hole, what the card says
and what came back). A row the scan missed counts as blank, and every stroke on a row
the card doesn't have as wrong. These lines name each row as its answer or the scan has
it, so they carry the players' names; the totals don't.

`npm run test:integration` runs the script against the local stack's fake model
([Sync integration tests](#sync-integration-tests)), which costs nothing.

### The admin

The admin approves or declines golfers' suggested changes to courses (#381) on the
**Course suggestions** screen, and deletes courses from the library or merges
duplicates (#382) on the **Course library** screen
([how](architecture.md#deleting-and-merging-courses)). Settings shows both only to
them. The role is a row in
`admins`, which no client can write. Grant it in the Supabase dashboard's SQL editor,
which runs as the service role, with the account's id from **Authentication → Users**:

```sql
insert into admins (account) values ('<the account''s uuid>');
```

Take it away with `delete from admins where account = '<uuid>';`. Deleting the
account removes the role with it. The app reads the role when a session starts, so
it shows after the next sign-in or app start.

### Deleting an account by hand

The deletion page offers an email request to anyone without the app or who can't
sign in, answered within 30 days. Handle one the way the app does: clean up first,
then delete the auth user. Check first that the request came from the account's
own address.

1. In the Supabase SQL editor, find the account and clear its rows:

   ```sql
   select id from auth.users where email = '<address>';
   select delete_account_data('<id>');
   ```

2. Under **Authentication → Users**, delete that user.

Step 2 fails if step 1 was skipped, or if the account's phone has written since:
Supabase refuses to delete a user who still has rows. Run step 1 again.

For an organiser, step 1 also takes every outing they organised off the server,
with everyone's rounds and scores in it, and leaves the guests their
[move notices](architecture.md#move-notices). Anyone with a round or outing of
their own on the account's group keeps it, on
[a copy of their own](architecture.md#a-guests-own-rows). The account's courses
stay in the [course library](architecture.md#the-course-library), no longer
marked as its own. It can't be undone.

## EAS build profiles

Run the EAS CLI through `npx`; a global installation is not required.

| Profile | Intended use | Demo default |
|---|---|---|
| `development` | Internal development client | inherited |
| `preview` | Installable internal build; Android APK, physical-device iOS | on |
| `e2e-test` | Credential-free Android APK or iOS simulator build | on |
| `production` | Store build with remote version auto-increment | off |

Examples:

```bash
npx eas-cli@latest login
npx eas-cli@latest build --profile preview --platform android
npx eas-cli@latest build --profile preview --platform ios
npx eas-cli@latest build --profile production --platform all
npx eas-cli@latest submit --profile production --platform ios
npx eas-cli@latest submit --profile production --platform android
```

The project ID and owner are already set in `app.json`; do not rerun the initial
EAS configuration flow.

A release's `production` builds and their submissions run in CI, in the **Store
build** job after the release is tagged ([releases](agents/releases.md)). Build
`production` by hand only to recover from something that job can't do; use
`preview` and `development` for everything else.

The app identifier is `cc.pressgolf.app` on both platforms (the iOS bundle ID
and the Android package). `com.press.golf` was already held by another
developer on Google Play, and Play's package name can't change once an app is
created. Store builds are iPhone-only (`supportsTablet` is off) and declare no
non-exempt encryption (`ios.config.usesNonExemptEncryption`), since Press uses
only the system's HTTPS.

The EAS `production` environment holds the two Supabase public values,
`EXPO_PUBLIC_SUPABASE_URL` (plain text) and `EXPO_PUBLIC_SUPABASE_ANON_KEY`
(sensitive), so production builds talk to the live project. Set or rotate them
from 1Password without printing them:

```bash
npx eas-cli@latest env:set --name EXPO_PUBLIC_SUPABASE_URL \
  --value "$(op read 'op://PressGolf/Supabase Project/url')" \
  --environment production --visibility plaintext --non-interactive
npx eas-cli@latest env:set --name EXPO_PUBLIC_SUPABASE_ANON_KEY \
  --value "$(op read 'op://PressGolf/Supabase Project/anon_key')" \
  --environment production --visibility sensitive --non-interactive
```

Preview builds stay without them, so they open on demo data. Add them to
`preview` too if a preview build ever needs the server.

### Google Maps key (Android)

The key is `Press Android` in the PressGolf Google Cloud project. It is in
1Password at `op://PressGolf/Google Maps/android_api_key`, and in EAS as
`GOOGLE_MAPS_ANDROID_API_KEY` in the `development`, `preview` and `production`
environments. It is a *sensitive* variable, not a *secret* one,
because EAS doesn't give secret variables to `app.config.js`. The key is
readable by anyone holding an APK anyway, so its protection is its restriction
in Google Cloud, not its secrecy:

- **Application restriction:** Android apps, package `cc.pressgolf.app`, with
  the SHA-1 fingerprint of every certificate that signs a build. For EAS builds
  that's the keystore under the project's **Credentials** on expo.dev. For a
  Play Store install it's also the app signing key in the Play Console
  (**Protected with Play → Play Store protection → Manage Play app signing**).
  Both fingerprints are recorded on
  [#162](https://github.com/jwh3times/PressGolf/issues/162). A local debug
  build signs with its own key, so it shows a blank map.
- **API restriction:** Maps SDK for Android only.

To set or rotate it in EAS without printing the value:

```bash
npx eas-cli@latest env:set --name GOOGLE_MAPS_ANDROID_API_KEY \
  --value "$(op read 'op://PressGolf/Google Maps/android_api_key')" \
  --environment development --environment preview --environment production \
  --visibility sensitive --non-interactive
```

For a local `npx expo run:android`, set the variable for that one command:
`GOOGLE_MAPS_ANDROID_API_KEY="$(op read 'op://PressGolf/Google Maps/android_api_key')" npx expo run:android --port 8086`.

### Android permissions

A store build should declare only what Press uses, so the Play listing and the
Data safety form explain nothing the app never does. The app's own manifest
declares fine and coarse location (`expo-location`, for yardage, marking
greens and marking the ball), internet and vibrate, and `expo-camera` adds the
camera (for scanning a scorecard). Libraries add network
state, and a dependency's background work library adds wake lock, boot
completed and foreground service for its own work; those are merged in at build
time.

`android.blockedPermissions` in `app.json` removes these from the merged
manifest, which marks each one `tools:node="remove"`:

- `SYSTEM_ALERT_WINDOW`, `READ_EXTERNAL_STORAGE` and `WRITE_EXTERNAL_STORAGE`,
  which Expo's default Android template declares and Press doesn't use. They
  were in the first production build (#162) and were still in the SDK 58
  prebuild on 2026-11-06.
- `com.google.android.gms.permission.AD_ID`, which nothing declares today. It is
  blocked so that a future library can't add it, because the Data safety form
  says Press doesn't use the advertising ID.
- `RECORD_AUDIO`, which `expo-camera` adds for video with sound unless
  `recordAudioAndroid` is `false`. The app records no sound, so it is blocked
  as well, in case another path adds it.

`scripts/app-config.test.mjs` reads the manifest prebuild would write
(`expo config --type introspect`). It fails if one of these stops being
removed, or if location, internet, vibrate or the camera stops being declared;
for iOS, if the camera purpose string goes or a microphone string appears. To
read that manifest
yourself without a cloud build, run `npx expo prebuild --platform android
--clean --no-install`, open `android/app/src/main/AndroidManifest.xml`, then
delete `android/` and revert the `scripts` that prebuild rewrites in
`package.json`. Neither shows what libraries merge in. So check a production
`.aab`, downloaded from its build on expo.dev, with
[bundletool](https://developer.android.com/tools/bundletool):
`bundletool dump manifest --bundle=<file>.aab | grep uses-permission`. A
release's **Store build** submits its `.aab` to the closed track as soon as it
is built, so the check comes after that, before the release goes to review or
production.

### App Store submission (iOS)

The `production` submit profile sends iOS builds to TestFlight. Its only
setting is `ascAppId`, the App Store Connect Apple ID of **Press Golf: Score &
Settle** (also in 1Password at `op://PressGolf/App Store Connect API/asc_app_id`).
It identifies the app record and is not a secret.

EAS Submit authenticates with an App Store Connect API key: the Admin team key
`EAS`. Its Key ID and Issuer ID are in the 1Password item **App Store Connect
API**, with the `.p8` attached. The key is held on EAS and assigned to the app,
so `eas.json` names no key file. Assign it once, or again after the key is
rotated, from Git Bash:

```bash
KEY="$(mktemp -d)/AuthKey.p8"
op read "op://PressGolf/App Store Connect API/AuthKey_<key_id>.p8" --out-file "$KEY"
npx eas-cli@latest credentials --platform ios
rm -r "$(dirname "$KEY")"
```

In the prompts, choose the `production` profile, sign in with the Apple
Developer account, then **App Store Connect: Manage your API Key** → **Set up
your project to use an API Key for EAS Submit**, and give the path in `$KEY`
with the Key ID and Issuer ID from 1Password. Without an assigned key,
`eas submit --non-interactive` fails.

Build and submit in one step:

```bash
npx eas-cli@latest build --platform ios --profile production --auto-submit
```

The first iOS production build asks for the Apple Developer sign-in so EAS can
create the distribution certificate and provisioning profile, which it keeps
under the project's **Credentials** on expo.dev. A submitted build goes to
TestFlight, not to App Store review; external testers get it only after Beta
App Review.

### Play submission (Android)

The `production` submit profile sends Android builds to Play's closed testing
track: `track` `alpha` is the track Play Console shows as **Closed testing -
Alpha**, and `releaseStatus` `completed` releases the build to opted-in testers
once Play has reviewed it. Google required the first `.aab` to be uploaded by
hand; later builds go through EAS Submit.

EAS Submit signs in as the Google Cloud service account `eas-submit` in the
PressGolf project, which has the Google Play Android Developer API enabled. In
Play Console (**Users and permissions**) it has app permissions for Press only:
view app information, edit draft apps, release to production and testing
tracks, manage testing tracks, and manage store presence. Its JSON key is
attached to the 1Password item **Google Play Service Account** and assigned on
EAS, so `eas.json` names no key file. Assign it again after the key is rotated,
from Git Bash:

```bash
KEY="$(mktemp -d)/play-service-account.json"
op read "op://PressGolf/Google Play Service Account/service_account_key" --out-file "$KEY"
npx eas-cli@latest credentials --platform android
rm -r "$(dirname "$KEY")"
```

In the prompts, choose the `production` profile, then **Google Service
Account** → **Manage your Google Service Account Key for Play Store
Submissions** → **Set up a Google Service Account Key for Play Store
Submissions**, and give the path in `$KEY`.

Build and submit in one step:

```bash
npx eas-cli@latest build --platform android --profile production --auto-submit
```

## MCP servers

Agents share four MCP servers. Claude Code reads them from `.mcp.json`, and
Codex from `.codex/config.toml`. Personal servers (GitHub, mail, browser
extensions) stay in your own user config.

| Server | Connects to | Sign-in |
| --- | --- | --- |
| `expo` | `https://mcp.expo.dev/mcp`: EAS builds, workflows, submissions, store crashes and reviews | Expo account (OAuth) |
| `context7` | `https://mcp.context7.com/mcp`: library docs | none; an API key raises the rate limit |
| `playwright` | a local browser through `@playwright/mcp` 0.0.83, headless, with a fresh profile each run | none |
| `supabase` | `http://127.0.0.1:54351/mcp`: the local stack only, through its API gateway to Studio | none |

**Claude Code.** The first session in the repository asks you to approve the
project servers. Then run `/mcp`, pick `expo`, and sign in with the Expo
account. `claude mcp reset-project-choices` brings the approval prompt back.

**Codex.** Codex reads `.codex/config.toml` only in a trusted project. Trust
the project, then run `codex mcp login expo`.

**Prompted tools.** Some Expo tools spend money or act in public: running or
cancelling builds, submissions and workflows, cloud sandboxes and simulators,
store review replies, and usage budgets. Both harnesses ask before each one:
the `permissions.ask` list in `.claude/settings.json`, and the
`approval_mode = "prompt"` tables in `.codex/config.toml`. Keep the two lists
the same.

**Allowed without a prompt.** The `permissions.allow` list in
`.claude/settings.json` lets Claude Code run frequent read-only commands
without asking: board, field and label listings (`gh project item-list`,
`field-list`, `view`; `gh label list`), the exact `npm run lint`,
`npm run typecheck`, `npm run lint:agents` and `npm run sync:agents:check`
(with or without `-s`), `npx tsc --noEmit`, `nslookup`, and the two
`context7` tools. Add a rule only for a command that changes nothing, and name
a script exactly, never `npm run *` or another wildcard that can run arbitrary
code. Codex has no counterpart list.

**The guard hook.** `npm run sync:agents` registers `scripts/guard.mjs` in
`.claude/settings.json` and `.codex/hooks.json`. Before a shell command or edit,
the guard checks for risky Git and `gh` operations, edits to generated or
installed skills, and [project-specific commands and paths](agents/guard.md).
Both tools block denials such as force-pushes. For an `ask` rule, such as a
push to this project's `main`, Claude Code prompts and Codex lets the call
through. During a delivery run the guard turns each `ask` into a denial.

- **Codex** runs the guard with `--codex` before `Bash` and `apply_patch`.
  In the trusted project, open `/hooks`, review the command and script, trust
  the entry and start a fresh session. Repeat when the entry changes.
  Codex skips untrusted hooks, silently under `codex exec`.
- **Claude Code** runs the guard before `Bash`, `PowerShell`, `Edit`, `Write`,
  `MultiEdit` and `NotebookEdit`. It also runs it with `--post` after `Write`,
  `Edit` and `MultiEdit` to warn about NUL bytes. Follow the fix in the guard's
  message. Adding a permission rule cannot override a denial.

**`supabase` needs the local stack, with Studio.** It shows as failed until
`npx supabase start` is up. Reconnect it from `/mcp` in Claude Code, or start a
new Codex session. It points at the stack's `MCP_URL` in
`npx supabase status -o env`: the API gateway's `/mcp` route. Don't rely on
what `start` itself prints, which varies with who runs it: in the CLI 3.5.0
source (read 2026-12-08), a coding agent gets JSON, not the table. The gateway
hands the route to Studio, so a start that excludes `studio` (as the
integration-test command above does) leaves it unreachable: the route answers
`503`. On Supabase CLI 3.4.0 the route answers an MCP `initialize` and lists
the server's tools (checked 2026-11-28); on 3.0.0 it returned `400 Bad Request`,
and both files pointed at Studio's own endpoint, `/api/mcp` on the Studio port
(now `http://127.0.0.1:54353/api/mcp`), which serves the same server.

**Per-machine overrides.** In Claude Code, a local-scope server with the same
name replaces the project entry on that machine only. Remove it with
`claude mcp remove <name> -s local`.

- The local stack on other ports (the gateway on `SUPABASE_API_PORT`):
  `claude mcp add -s local --transport http supabase http://127.0.0.1:<api-port>/mcp`.
- A Context7 API key:
  `claude mcp add -s local --transport http context7 https://mcp.context7.com/mcp --header "Authorization: Bearer <key>"`.
  Never commit the key.
- Native Windows, if `playwright` fails to start through `npx`:
  `claude mcp add -s local playwright -- cmd /c npx -y @playwright/mcp@0.0.83 --headless --isolated`.

Codex ranks the project file above `~/.codex/config.toml`, so override a value
for one run with `-c`, for example
`codex -c 'mcp_servers.supabase.url="http://127.0.0.1:<api-port>/mcp"'`.

**Upgrading `@playwright/mcp`.** Its version is pinned in both files, and
Dependabot does not read them. Bump both together.

## Troubleshooting

- Run `npx expo-doctor` first for dependency or app-config problems.
- If `expo-modules-core` reports missing source files or Metro cannot resolve a
  package after an interrupted install, stop Metro, remove only the local
  `node_modules` directory, run `npm ci`, and restart with a cleared cache:
  `npm start -- --clear`.
- If browser-based Expo login cannot open a browser on Windows, copy the URL
  printed by the CLI into a browser manually while the command remains running.
- Do not use Node releases below the SDK 58 minimum or untested bleeding-edge
  releases merely to work around an install problem.
