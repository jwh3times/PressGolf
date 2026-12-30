# Testing and CI

## Local checks

Run these before opening a pull request:

```bash
npm run test:coverage
npm run typecheck
npm run lint
npx expo-doctor
```

When a change touches `scripts/`, `.maestro/`, `.github/workflows/`, `app.json`, `supabase/config.toml`, `supabase/functions/`, `@supabase/supabase-js`'s version, `skills-lock.json`, `.agents/skills/`, `.claude/agents/` or the guard hooks in `.claude/settings.json` or `.codex/hooks.json`, also run:

```bash
npm run test:scripts        # node:test suites for the repository scripts, the generated native config, supabase/config.toml (including that `supabase secrets set` pushes only what it's given) and the Edge Functions' supabase-js pin
npm run sync:agents:check   # agent mirrors, shared AGENTS.md blocks and guard hooks are current
node scripts/check-skills.mjs # installed skills match skills-lock.json and the shared install commands
npm run lint:agents         # agent and skill sources read correctly from their mirrored copies
```

When a change touches a Markdown document, or adds or removes one, also run:

```bash
node scripts/check-docs.mjs   # local links and anchors resolve, and the doc map lists every document
```

When a change touches `site/cloudflare.config.ts`, `site/vite.config.ts` or the site's
packages, which the commands above leave out, also run, in `site/`:

```bash
npm ci
npm run check               # builds the Worker and dry-runs its deploy; sends nothing
```

`scripts/scan-eval/` is TypeScript that Node runs as it is, so `test:scripts` doesn't cover
it: its Jest tests run with `npm run test:coverage`, and the integration tests below run it
against the local stack.

When a change touches `src/sync/`, `scripts/scan-eval/`, `supabase/migrations/`,
`supabase/functions/`, `supabase/templates/`, the auth settings in
`supabase/config.toml`, or the site's reset and confirmation pages
(`site/worker.ts`, `site/link-pages.ts`), run the integration tests against a
local Supabase stack (Docker required; see
[development.md](development.md#sync-integration-tests)):

```bash
printf 'READ_SCORECARD_FAKE_MODEL=on\nGOLFCOURSEAPI_FAKE=on\n' > supabase/functions/.env   # once per checkout, before the stack starts
npm run test:integration    # needs `npx supabase start` first
```

The first line switches on `read-scorecard`'s fake model and `course-lookup`'s fake
GolfCourseAPI for the local stack, so the scorecard and lookup tests need no key; without it they
fail with `unavailable` and `off`. The file is gitignored, and `supabase start` loads it, so
restart a running stack after writing it. Don't put the switches under `[edge_runtime.secrets]` in
`supabase/config.toml`: `supabase secrets set` pushes that section to the hosted project (#402).

`/open-pr` runs this suite among its fast checks for a branch that touches those paths,
when Docker is running ([`docs/agents/open-pr.md`](agents/open-pr.md)); without Docker it
leaves the suite to CI's **Sync against a local Supabase stack**, which runs on every pull
request.

When a change touches `supabase/functions/`, or a supabase-js bump moves the functions' pins,
type-check each function with Deno 2, which CI doesn't do: the commands are in
[development.md § Edge Functions](development.md#edge-functions).

When a change touches what a screen shows or how it is labelled, run the web
UI suite (Docker required):

```bash
npm run test:web            # screenshots, accessibility tree and axe
npm run test:web:update     # accept intended changes: rewrites the baselines that fail
```

`npm run sync:agents` regenerates the mirrors, shared blocks and guard hooks. See
[AGENTS.md § Agent skills](../AGENTS.md#agent-skills) for which tree is authored.
The installed `deliver.mjs` and its mirror have an Oxlint override for
`no-shadow` and `no-useless-escape`. Remove it when the upstream script
passes both rules. The skill lock and mirror checks cover both copies.

`npm test` runs Jest without collecting coverage. `npm run test:coverage` is the
CI-equivalent suite and enforces the global thresholds in `package.json`:

| Metric | Minimum |
|---|---:|
| Branches | 90% |
| Functions | 87% |
| Lines | 94% |
| Statements | 93% |

On pull requests, `scripts/check-patch-coverage.mjs` also requires at least 90%
line coverage on executable lines added or changed relative to the merge base.
That prevents a well-tested legacy codebase from hiding untested new behavior.
The script diffs `origin/main...HEAD`, so it can't see uncommitted changes: run
before a commit, it reports the previous commit's lines against current coverage.
To run it locally, commit first:

```bash
npm run test:coverage && node scripts/check-patch-coverage.mjs origin/main 90
```

`src/domain/__tests__/properties.test.ts` checks settlement invariants over
generated rounds and outings rather than worked examples. The generators in
`arbitraries.ts` draw 2–6 players on 9 or 18 holes, any mix of games and
options, pops, pick-ups, presses and Wolf picks. Every round must:

- net to zero, with transfers that repay it exactly;
- settle the same as a card as it does live; and
- never count a score higher than was written.

An outing must keep every cent either with a player or still in a pot. Once the
field is in, only a pot whose leftovers carry may keep anything, and a refund
only ever hands back a buy-in. The outing generator also produces fields where
every card is finished, and fields level on every hole where nobody wins, so
the end of the day is actually exercised. Transfers never need more than one
fewer than the players with money to move, and every Handicap Index reads back as written. The suite uses a fixed seed (in
`PROPERTY_RUNS`), so a CI failure reproduces locally, and fast-check prints the
shrunk counter-example.

The September 2026 audit baseline is 22 suites, 310 tests, 90.19% branch
coverage, and 94.22% line coverage. Thresholds, rather than these point-in-time
figures, are authoritative.

## Pull-request CI

`.github/workflows/ci.yml` runs on every pull request and every push to `main`.

| Check | What it proves |
|---|---|
| **Tests, types, lint** | Jest coverage, 90% patch coverage on PRs, TypeScript, Oxlint, repository-script tests, on PRs a `CHANGELOG.md` entry for a change to the app, the site's deployed files, the schema or an Edge Function (`docs/agents/releases.md`), generated agent mirrors, shared `AGENTS.md` blocks and guard hooks are current, installed skills match `skills-lock.json` (`check-skills.mjs`), agent and skill sources are tool-neutral, local doc links and anchors resolve and the doc map lists every document (`check-docs.mjs`), and Expo dependency/config compatibility |
| **Expo production bundle** | Metro, Babel, assets, and production transforms can export Android and iOS bundles |
| **UI regression and accessibility** | Each main screen of the web build matches its committed screenshot and accessibility tree, at phone width and at 320 px, and passes axe's WCAG 2.1 A and AA rules |
| **Sync against a local Supabase stack** | A full season round-trips through the real API. Two accounts can't read or write each other's data through it. A guest joins a shared outing by code and sees that day and nothing else. Members' edits reach each other through the log and live over realtime, and a stranger's don't. An account deletes itself through the real Edge Function, leaving nothing behind; a wrong password, a missing token or another account deletes nothing, and the clean-up function refuses everyone but the service role. A phone that's behind on a shared card doesn't overwrite what another phone typed, and a score typed while away still goes up. A guest deletes their account and the organiser keeps the scores they typed, including on a phone that hadn't seen them, but not the guest's ball marks, which nobody else ever reads. An organiser deletes theirs and nothing of the day remains on the server, while two guests' phones keep it and go on syncing, in a running session, after a restart and after being offline. A guest with a round or outing of their own on that group keeps it on a copy nobody else can see, on which the server and the phone agree about every id, and a third account in that outing keeps syncing on it; the course stays in the course library. An erased phone's push takes its account's season off the server and leaves the courses it added in the library, whole, for a golfer with a round on one. A golfer plays a course someone else created, their push leaves it alone, and its creator's change reaches their phone. Another golfer's filled gap on it goes straight in and their changed par waits as a suggestion, which only an account the service role made admin approves, and the creator's next first contact takes the newer version. A guest's hole note on the organiser's course stays his: his own pull has his note alone, the shared pull hers alone, marked as hers, and neither she nor a golfer in no day of theirs reads his. A golfer's note on a course someone else added, with no round of his there, comes to a fresh phone with its course and is still on the server after that phone's next push; erasing his data takes it off and leaves the course in the library. An account's second phone, opened behind the first, keeps the round posted on the first, takes the first's deletion, and has its own deletion go up; one already in step sends and deletes nothing. A search of the course library finds courses by part of their name, nearest first or by name, with their tees, treats a typed wildcard as a letter, and a course added from it reaches the phone still its creator's. A course's earlier versions, and the version each round started on, come back from the server, and another account reads them with the course. Only an account the service role made admin deletes or merges a library course; a course a round is on can't be deleted, and a phone holding a deleted one drops it and can't push it back. A merge moves the duplicate's rounds onto the kept course's version holding their tees, with its outing and notes, and the phones of both its organiser and a golfer who held it with a note of his own follow it and push cleanly. The real `read-scorecard` function, with its fake model, reads a signed-in golfer's photos into a draft tee card, blank where the card or a check says so, and a finished card's handwritten scores, leaving out a stroke that couldn't be one and flagging a written total that doesn't add up; it refuses no photos, five, no one signed in and a body larger than 4 photos can be; a reading with no card or no scores counts as a scan, one the model never received is given back, and the 11th scan of the day, in either mode, is refused while another account keeps its own 10; no client can read the count or call the functions that keep it. The real `course-lookup` function, with its fake GolfCourseAPI, answers "off" to everything while its switch is off; switched on, it finds the courses a name matches and gives the one picked as a draft with every tee, the women's too, blank where a check says so; it says so when a course has gone or has nothing to make a draft of, fails without saying why when the API can't be reached, refuses a body too long for a name or an id, a question it can't answer and anyone not signed in, and no client can read or turn on its switch. The scan eval (`scripts/scan-eval/run.ts`), run against the local stack as a test account, scores each card against its typed answer, a course card read in tee card mode and a finished card's scores in scores mode in the same run, card by card and in total, with the scores' wrong and filled rates against their bar, and says how many scans are left; with no cards folder, no sign-in, a wrong password or no `--yes` it refuses and spends no scan; at the day's limit it says which cards it didn't send and fails a run that scored nothing. A deleted account's still-valid token can't write, the auth server then says the account is gone and the app's sync names that rather than the refusal, while a refusal on a live account stays a plain error, and an auth user who still has rows can't be deleted. The site's reset and confirmation pages, driven with links the admin API makes: opening a link leaves it usable, a reset makes the new password the one that signs in and signs out every phone, a mismatched or refused password can be retried without spending the link, a used link is refused, and confirming confirms the address |
| **Migrations and row-level security** | Every migration applies to Postgres 16, the baseline is repeatable, and 209 account-isolation and write-boundary assertions pass (December 2026). Read from the catalog, every `owner_id` and `user_id` has a foreign key to `auth.users` and leads an index, and every column `delete_account_data` rewrites onto a guest's copy leads an index too |
| **Dependency review** | A pull request does not introduce a dependency with a known high-or-critical vulnerability |

On a push to `main`, another job applies pending migrations to the linked
Supabase project, then deploys the `delete-account`, `read-scorecard` and
`course-lookup` Edge Functions, in that order because the functions call what the
migrations create. `read-scorecard` reads with Claude only once its
`ANTHROPIC_API_KEY` function secret is set on the project, which CI doesn't do;
until then it answers `unavailable` ([Edge Functions](development.md#edge-functions)).
`course-lookup` answers `off` until its `GOLFCOURSEAPI_KEY` secret is set and its
switch in `server_switches` is turned on, neither of which CI does
([The online course lookup](development.md#the-online-course-lookup)). It runs only after the
tests, the bundle, the throwaway database and the sync integration tests have
all passed. It uses `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, and
`SUPABASE_DB_PASSWORD` from the protected GitHub `production` environment.
`supabase db push --remote` is safe to run when there are no pending migrations,
and the functions are deployed on every merge.

On a push to `main`, **Tag the release** runs `scripts/release-tag.mjs` once
every other job, migrations included, has passed (#311). When
`package.json`'s version has no `v<version>` tag yet, which happens only on the
merge of a release PR, it creates the annotated tag "Release v<version>" on that
commit; on any other merge it does nothing. It fails, tagging nothing, when
`app.json`'s `expo.version` differs from `package.json`'s. On a release it also
publishes the GitHub Release, with the version's `CHANGELOG.md` section as the
notes (#323), and reports `released` for the job after it; a rerun on the
release commit finds its own tag and Release and adds neither again. It is the
only job with `contents: write`, and it isn't a required check, since it never
runs on a pull request. `scripts/release-tag.test.mjs` checks the decision and
that the job waits for every other job that runs on `main`. If a release's run
fails, or a later merge cancels it while it waits, re-run it before merging
anything else: the next run to pass tags whatever commit it is on, and a later
merge still carries the release's version.

After a release's tag, **Store build** runs `eas build --profile production
--platform all --auto-submit --non-interactive` in the `production` environment,
the only job that reads `EXPO_TOKEN`. EAS builds both platforms and submits them
to TestFlight and Play's closed (alpha) track; the job waits for the builds, so
a failed build fails the run, and **Re-run failed jobs** retries it alone.
Submission results show only on expo.dev. `scripts/release-tag.test.mjs` checks
that it follows only a release, waits for the builds and pins `eas-cli`.

## Prepare release

`.github/workflows/prepare-release.yml` runs only by hand, from **Actions →
Prepare release** on `main`. It opens the release PR: it cuts `Unreleased` into
a dated section and sets the version (`scripts/prepare-release.mjs`), refreshes
the web baselines in Playwright's container (`scripts/test-web.mjs
--update-snapshots`), pushes `release/v<version>` and opens the PR with the
release App's token, so pull-request CI runs on it, then starts **Native smoke
tests** on the branch. It refuses an empty `Unreleased` or a second open release
PR, and never merges. `scripts/prepare-release.test.mjs` checks the release
rules and the workflow's shape. How a release is cut, and the App's secrets:
[releases](agents/releases.md).

## Support and privacy site

`site/` is a Cloudflare Worker that serves [pressgolf.cc](https://pressgolf.cc):
four static pages in `site/public/`, and the two pages the account emails link
to, which the Worker renders. Cloudflare's `cf` CLI deploys it, and Vite bundles the
TypeScript Worker and copies `site/public/` as it is. The Worker is configured in
`site/cloudflare.config.ts`, and Vite in `site/vite.config.ts`. The site has its own
`package.json`, and its `package-lock.json` pins the versions of both tools. Workers
Builds installs them; the root `npm ci` doesn't, so the root `npm run typecheck`
leaves out those two files. It still covers the Worker's own source.

| URL | Page |
|---|---|
| `https://pressgolf.cc/` | Support, the support URL both stores are given |
| `https://pressgolf.cc/privacy/` | Privacy policy |
| `https://pressgolf.cc/terms/` | Terms of use, which carry the notice Google's Maps terms require |
| `https://pressgolf.cc/delete-account/` | How to delete an account, the URL Google Play's Data safety form asks for |
| `https://pressgolf.cc/reset/` | Sets a new password, from the link in a reset email (rendered by the Worker) |
| `https://pressgolf.cc/confirm/` | Confirms a new account's address, from the link in a confirmation email (rendered by the Worker) |

The app links to the first two from Settings' About section and the sign-in screen
(`src/components/SiteLinks.tsx`), so a phone keeps opening those URLs until its build
is replaced.

Cloudflare's Workers Builds deploys it on a push to `main`, not this repo's CI.
The Worker is `pressgolf-site` (the `name` in `site/cloudflare.config.ts` must
match it), its root directory is `site`, and its build watch path is `site/*`. Pushes to
other branches build a Preview even when no files in that path changed.
`pressgolf.cc` and `www.pressgolf.cc` are the Worker's custom domains.

The commands are scripts in `site/package.json`, so a pull request can change what
they run. The maintainer sets two values in the Cloudflare dashboard, under the
Worker's **Settings → Build**, and leaves the build command empty:

| Dashboard setting | Value | Runs |
|---|---|---|
| Deploy command | `npm run deploy` | `cf deploy`, on `main` |
| Preview command | `npm run preview` | `cf previews deploy`, on every other branch |

A branch cut before the scripts existed (#558) fails its Preview build until it is
updated from `main`; that check isn't required for merging.

`cf deploy` can stop a deploy of `main` instead of overwriting a change made
elsewhere; the site then keeps serving its previous version. If the Worker was last
changed in the Cloudflare dashboard, it stops when `site/cloudflare.config.ts` and the
live settings differ, and its log lists the differences: bring the file in line. If the
Worker was last changed through Cloudflare's API, it stops without comparing them:
check the live settings, then add `--force` to the `deploy` script for one deploy.

`site/worker.ts` sends `www` to the bare domain, answers `/reset/` and
`/confirm/` (`site/link-pages.ts`), and serves everything else from
`site/public/`. To try it locally, run `npm ci` and then `npm run dev` in `site/`,
which serves it on `http://localhost:5773`. `cf` needs Node.js 22.19 or later, newer
than the app's own minimum. `npm run check` there bundles the Worker as a deploy
would and sends nothing.

The reset and confirmation pages call the Supabase Auth API with two Worker
secrets, `SUPABASE_URL` and `SUPABASE_ANON_KEY`, set in the Cloudflare dashboard
and never in the repository or `site/cloudflare.config.ts`. A Workers Builds deploy
keeps them. Without them, as in a Preview or a local `npm run dev`, both pages
say to try again later. How the pages use a link's token is in
[architecture.md](architecture.md#password-reset-and-email-confirmation).

`npm test` runs the Worker's suites in `site/__tests__/`: `worker.test.ts` drives
every page's branches with the network stubbed, and `email-templates.test.ts`
checks that each email in `supabase/templates/` links to the page that serves
it. Coverage is collected from `src/` only, so `site/` is outside the coverage
floors and the patch-coverage check. The real exchange with Supabase is
`link-pages.integration.test.ts`, in the integration suite.

The pages describe what the app does today. A change that alters what the app
collects, where data goes, or how an account is deleted updates them, and the
date at the top of the policy or terms, in the same pull request.

## UI regression and accessibility (web)

`tests/web/screens.spec.ts` opens the web export (`npx expo export --platform
web`, demo data, clock frozen at 2026-09-26) in Playwright. It visits Home,
Format, Score (hole by hole and whole card), Settle, Roster, Settings' Account
section, Delete account, History and Outing, with an outing detached too, by
tapping through the app, as a user would. On each screen it checks three things:

1. **Screenshot.** It must match `tests/web/__snapshots__/<project>/<screen>.png`
   with no per-pixel tolerance (`threshold: 0`), so even a one-step change to a
   colour token fails. Up to 5 differing pixels pass (`maxDiffPixels` in
   `playwright.config.ts`): on different runner hardware the same container can
   draw a few anti-aliased edge pixels one step apart (#500). A diff above that
   is a real change, never a flake to re-run. Before the capture,
   `expectScreen` redraws every `backdrop-filter` (the tab bar's glass): after
   a tab switch Chromium can otherwise keep the glass's corners as drawn over
   the previous tab, which failed about one run in four. After a tap on a
   scrolling screen, align a known element with the bottom of the viewport
   using `scrollIntoView({ block: 'end' })` before capture, as in
   `tests/web/erase.spec.ts`, since `scrollIntoViewIfNeeded()` can leave an
   already visible element at a different height on each run.
2. **Accessibility tree.** It must match `<screen>.aria.yml`: every role, name
   and state, as a screen reader reads it. Playwright lets extra elements through,
   so a new control passes without being recorded, and plain `--update-snapshots`
   leaves that baseline alone. Record it with
   `node scripts/test-web.mjs --update-snapshots=all -g "<test>"`. Expo Router
   makes unfocused screens `inert`, which browsers leave out of the tree but
   Playwright's snapshot reads, so `expectAriaSnapshot` hides inert subtrees
   for the comparison. Without that, the text of the screen underneath merges
   into the focused one's.
3. **axe.** It finds no WCAG 2.1 A or AA violation, such as a missing name, an
   invalid role or poor colour contrast.

It runs twice: as `phone` (390×844) and as `reflow-320` (320×640, the WCAG
1.4.10 reflow width).

The export names a Supabase server that isn't there (`http://127.0.0.1:9`, set
in `scripts/test-web.mjs` and in the job in `ci.yml`), and `openApp` seeds a
remembered sign-in, so the suite sees what a signed-in build shows. Demo data
never syncs, so nothing tries to reach the server until the Delete account test
presses its button, which is how that test sees the no-signal message. A bare
`npx expo export --platform web` names no server, so it has no Account section
and doesn't match the baselines.

`tests/web/demo.spec.ts` (#275) is a signed-out phone with nothing stored. It
seeds nothing, so the web build opens on the sign-in screen (`sign-in`); it taps
**Try the demo**, lands on the demo data, and checks Settings' "Trying the
demo" card with **Sign in** and no Sign out (`settings-demo`). It also checks
that a reload stays in the demo and that **Sign in** returns to the sign-in
screen.

`tests/web/erase.spec.ts` (#485) is a signed-out phone that still holds live
data: it puts a bag in the live dataset's storage before the app opens, so the
sign-in screen shows **Erase this phone's data** (`sign-in-erase`) and, once
tapped, its confirmation (`sign-in-erase-confirm`). It checks that Cancel keeps
the data, that Erase removes the control, and that a reload still shows none.

`tests/web/themes.spec.ts` does the same for the themes other than the
default: Home, Score (hole by hole) and Settle in dark high contrast, light,
light high contrast, and light with the violet accent, each opened from a saved
choice. It also chooses a theme in Settings and checks it is used and kept
across a reload. The default theme is the one `screens.spec.ts` covers.

`tests/web/course-map.spec.ts` imports a course map the way a player would, with
OpenStreetMap's answers replaced by the recorded Torrey Pines South (holes 3 and
8 mapped). It covers the course guide, how hole 3 plays (in every base theme,
for the grades' colours), the Score screen's summary line, a hole note, making
a round a tournament round and back, and club suggestions. On the hole map it
captures the club suggestion card on its own and checks the lie choice and
planning from a tapped point.

On Score, `score, a mapped hole` captures only the hole preview and the
yardage line, each in its own screenshot. `score, hole by hole` already covers
the rest of the screen, and the edges of the Next button and Course guide chip
varied slightly between runs. The separate `club suggestion, on Score in a round`
test captures the club suggestion button as `score-club-suggestion.png` in
both `phone` and `reflow-320`.

Baselines only compare cleanly against the renderer that made them, so the CI
job runs inside `mcr.microsoft.com/playwright:v<version>-noble`.
`npm run test:web` runs the same image locally through Docker. Don't run a bare
`npx playwright test` on Windows or macOS: their fonts render differently and
every screenshot fails. The image tag in `ci.yml` must equal the pinned
`@playwright/test` version, and a CI step fails if they drift. Update both
together.

When a change to a screen is intended, run `npm run test:web:update`, review
the changed PNG and `.aria.yml` files in the diff, and commit them with the
change. A new control needs `--update-snapshots=all`, as check 2 above says. On
failure, CI uploads a `playwright-report` artifact with the expected, actual and
diff images and a trace.

Limits:

- **Web is a preview target.** Native `Alert`s and the date picker don't behave
  as they do on a phone, so the suite checks screens rather than full flows.
- **Large text isn't emulated.** React Native's font scale is fixed at 1 on the
  web, so maximum text size is covered by the native nightly's large-text
  pass instead (see [Native smoke workflow](#native-smoke-workflow)). The 320 px
  project checks reflow.
- **This is not a screen-reader pass.** See [accessibility.md](accessibility.md).

## Native smoke workflow

`.github/workflows/native-e2e.yml` runs nightly at 06:47 UTC and can be started
manually from GitHub Actions. [Prepare release](#prepare-release) also starts it
on each release branch. It is intentionally separate from the fast PR gate.

- Android: generates the native project, builds a release APK, boots an API 34
  Pixel 6 emulator with KVM acceleration, and runs Maestro.
- iOS: builds a release simulator app on macOS, boots an available iPhone
  simulator, and runs the same Maestro flows.

There is one flow per journey in `.maestro/flows/`, each starting from a fresh
install of the demo data through `.maestro/subflows/launch.yml`:

| Flow | Journey |
| --- | --- |
| `round.yml` | Enter a score on the live round, settle, and post to the season ledger. |
| `card-entry.yml` | Enter a finished card: switch Wolf on, record a lone-wolf pick and a press, save the card, and find it in History. |
| `outing.yml` | Switch to the demo society, open its outing, and check both field pots and the standings. |
| `handicaps.yml` | Change a player's index on the roster, see Format offer to recalculate, recalculate, and check the pops row. |

`.maestro/passes.sh` runs every flow twice: at the default text size, then at
the largest the platform offers (iOS Dynamic Type
`accessibility-extra-extra-extra-large` through `xcrun simctl ui`, Android
`font_scale` 2.0 through `adb`). A control pushed off-screen or out of reach at
large text fails its flow. The large-text pass runs even when the default pass
failed, and the text size is reset afterwards. The job fails if either pass
does, but the workflow is nightly and report-only: it never gates a PR.

`.maestro/run.sh` runs each flow, and runs that flow once more if its first
attempt fails. A hosted simulator can stall Maestro's own driver (seen as
"Timed out while requesting screenshot"), which fails a run for reasons
unrelated to the app. A real regression fails both attempts, and a
first-attempt failure is still reported as a warning naming the flow. A flow
that fails twice fails the run, but the flows after it still run.

After a failed attempt, `run.sh` stops any iOS driver process left behind.
When the driver isn't up in time, Maestro 2.10.0 exits without stopping the
`xcodebuild` it started, which can then take the simulator from the retry (#538).
[An upstream issue](https://github.com/mobile-dev-inc/Maestro/issues/3633) shows
the same leftover after the driver is killed mid-flow.

Maestro gives its driver a startup window, set by `MAESTRO_DRIVER_STARTUP_TIMEOUT`
in the workflow: 5 minutes on Android and 15 on iOS. In 12 iOS runs timed between 10 and 27
December 2026, the first XCTest start took two to five minutes in eight and more
than ten in four.

Every Maestro run starts its own driver, so with four flows at two text sizes
the jobs allow 90 minutes on Android and 120 on iOS.

Each attempt keeps its own output under `default/` or `large-text/`, then the
flow's name: a screenshot and log for each step under `attempt-N/`, and its own
JUnit report, `junit-attempt-N.xml`. A failed attempt
sets `MAESTRO_ATTEMPT_FAILED=true` for the rest of the job. The job uploads the
output as a `maestro-android` or `maestro-ios` artifact on every run, kept for
14 days: the report job reads it, and a first attempt that fails before a
passing retry still leaves its evidence. `npm run test:scripts`
covers `run.sh` and `passes.sh` against stand-ins for Maestro, `xcrun`, `adb`
and `pkill`.

The flows wait on what is on screen rather than on timing, and check results by
scrolling to them rather than by asserting on whatever happens to be showing.
Every tap goes through `.maestro/subflows/tap.yml`, which first scrolls the
control to the middle of the screen in the direction given. At the largest
text size most controls start off-screen, and a control left at the bottom
edge can sit under the floating tab bar, or on Android over the system
navigation bar, where Maestro still counts it as visible and the tap lands on
the bar (an early run tapped Android's Home button this way).

The flows wait for native alerts (Post it, Mark and save) before tapping them.
They find controls by their accessibility labels; the one exception is a
game's switch on Format, whose label repeats the title beside it, so the
shared `Switch` carries a `switch-<label>` test ID. iOS reads a button with no
label of its own as its children's text joined together, while Android keeps
each text separate, so a flow that matches such a row uses a pattern open at
both ends. Maestro matches a step's text as a regular expression against the
whole label, so a step names a control's full accessible name, or matches it up
to a comma and ends in `.*` where the name goes on past the words the step needs
(`'Pressed by Dev,.*'` for the chip named "Pressed by Dev, DP").

Two Android behaviours shape the shared steps:

- **Launching.** Clearing the app's state removes its task, and the system's
  delayed kill of that old task can land on the process a launch has just
  started, leaving the splash screen over a dead process. `launch.yml` stops,
  clears, pauses and then launches, and launches once more if the home screen
  hasn't appeared after 90 seconds.
- **The keyboard.** Maestro sees the soft keyboard's keys. A flow that types
  and then taps a button named Done must hide the keyboard first, or it taps
  the keyboard's own Done key.

The workflow catches native compilation, installation, startup, navigation,
the four journeys, and controls that large text pushes out of reach. It does
not replace physical-device checks for safe areas, outdoor touch use,
VoiceOver, or TalkBack; see [accessibility.md](accessibility.md).

### Native nightly report

The flows pass through eight checkpoints: Home, Score hole by hole, Settle,
Score as a whole card, History, Outing, Format and Roster. A checkpoint is a
step that waits half a second for the text `__checkpoint <name>__`, which
never appears, as an optional step: Maestro saves a failing step's screenshot
and view hierarchy, and an optional failure doesn't fail the flow. The step is
written out in each flow, not shared, because Maestro names the saved files
from the step's text before it substitutes variables. A checkpoint comes
right after arriving on a screen, once its transition has settled and before
any scrolling: a scroll doesn't land on the same pixel twice, and a capture
taken after one differs from its baseline by a pixel or two all over. Each checkpoint
is captured on both platforms at both text sizes.

A third job, `report`, runs after both platform jobs, whatever their result.
It downloads their output and runs two scripts:

- **`scripts/native-screens.mjs`** compares each screenshot with its baseline
  in `.maestro/baselines/<platform>/<text size>/<flow>--<checkpoint>.png`. A
  screen is reported when more than 0.02% of its pixels differ, when it has no
  baseline, or when its size changed. Text that changes by itself, because the
  demo data is seeded relative to today, is masked using its bounds in the
  hierarchy captured with the screenshot: any label holding a date ("Sep 21")
  or the month the season started in ("since June"; masked a little wider than
  the text, since month names differ in width). A new kind of dated text needs
  its own pattern beside `DATED` and `SEASON` in the script, or it drifts under
  the allowance until a longer month name tips it over. A region that legitimately varies
  can be left out in `.maestro/baselines/ignore.json`, each entry with a
  reason; the one entry skips the strip above Roster's sheet on iOS, which
  shows the screen behind it. A screen that a system notification banner
  covered (iOS showed "Ready for Apple Intelligence" once, #112) is reported
  as not compared, and recording baselines skips it with a warning. The banner
  is outside the app's hierarchy, so it is found by its pixels: a light-grey
  slab spanning the screen near the top, with the app's dark background above
  and below. That relies on the default dark theme and on the iOS simulator
  being in light mode, which `.maestro/pin-status-bar.sh` sets.
- **`scripts/a11y-lint.mjs`** lints each hierarchy; see
  [accessibility.md](accessibility.md#native-accessibility-tree-lint).

Both are **report-only**: a finding never fails the run. The report goes to
the run's summary and a `native-report` artifact, which holds the expected,
actual and diff image of every screen that differs. The scheduled nightly also
writes it to one open issue titled "Native nightly report", replacing the
previous night's. When none is open, it opens one with the `report` label,
which keeps it out of triage and the work queue.

Screenshots only compare when the renders are pinned, so the workflow:

- boots a named simulator, iPhone 17 Pro on iOS 26.4 (`IOS_DEVICE` and
  `IOS_RUNTIME` in the workflow), and warns and falls back to the newest
  iPhone when the runner image no longer has it;
- keeps the fixed Pixel 6, API 34 emulator; and
- pins the status bar to 9:41, full battery and full signal
  (`.maestro/pin-status-bar.sh`: the simulator's status bar override on iOS,
  System UI demo mode on Android), and keeps the iOS simulator in light mode
  so a notification banner is recognisable. On Android `passes.sh` pins it a second
  time after changing the font scale, because the new scale rebuilds the
  status bar and drops demo mode. It waits three seconds for the rebuild
  first (`TEXT_SIZE_SETTLE_SECONDS`, which the script tests set to 0). The bar
  it comes back with shows wifi and battery but no mobile signal icon, unlike
  the default-size pass; that is the same every run, so it compares.

To read a difference, download `native-report` and open the three images for
the screen. An intended change needs new baselines:

1. Run the workflow by hand from the branch (Actions → Native smoke tests →
   Run workflow) with **Record this run's screenshots** ticked.
2. The report job commits the run's screenshots to a `baselines/run-<id>`
   branch and links to it from the run summary. GitHub Actions may not open
   pull requests in this repository, so open the PR from that link.
3. Review the images in the PR as you would any other change.

The baselines also need recording again when the runner image changes the
simulator, the emulator image, or the OS fonts. The 0.02% allowance
(`DEFAULT_MAX_DIFF_RATIO`) was set on 2026-10-13, with the move to pixelmatch 8,
from three nightlies of an unchanged app, whose largest difference was 0.009%,
and from a run with the accent colour changed, where the least-affected screen
moved 0.027%. pixelmatch 8 counts fewer differing pixels than 7 did (the same
screen measured 0.054%), so figures from reports before that date are not
comparable. Each
report prints the largest difference among the screens that matched, which is
the figure to tune it from.

`npm run test:scripts` covers both scripts and `pin-status-bar.sh`.

## Repository protections

The active `Protect main` ruleset applies to the default branch. It:

- requires pull requests and resolved review threads;
- requires the six PR checks above against the latest `main`;
- allows merge commits only (`allowed_merge_methods: ["merge"]`);
- requires extra approval for unattributed changes
  (`require_extra_approval_for_unattributed_changes: true`);
- blocks force pushes and branch deletion; and
- blocks merge on CodeQL errors or high-or-higher security alerts.

Because of the extra approval, `gh pr merge` can refuse a clean PR whose required
checks have all passed, with "the base branch policy prohibits the merge". A PR
refused this way is merged in the GitHub web interface.

The active `Protect Release Tags` ruleset applies to tags matching `v*` (#312).
It blocks updates, deletions and force pushes, so a release tag stays on the
commit it was made on. It leaves creation open, so **Tag the release** can
still make the next one. With no bypass list, fixing a wrong tag means setting
the ruleset's enforcement to Disabled, fixing the tag and setting it back to
Active.

GitHub secret scanning and push protection are enabled. Dependabot checks the app's
npm packages and GitHub Actions daily at 05:00 America/New_York, and the support
site's npm packages on Mondays. Workflow actions are pinned
to full commit SHAs; Dependabot groups their updates so the pin can move through
normal review.

Expo-owned dependencies are constrained to SDK-compatible updates. Major SDK
changes are deliberate upgrades followed by `npx expo install --fix` and
`npx expo-doctor`, not isolated React Native version bumps.

## Manual validation status

The completed iOS and Android accessibility passes, and the device checks of
later features, are recorded in [accessibility.md](accessibility.md). Current product-level gaps are kept in the
root README and GitHub issues rather than implied by a green automated run.

When changing a user flow, update the matching flow in `.maestro/flows/` if the
accessible names or navigation path it relies on change. That includes a name
changed only for the web suite's axe checks: the native flows run nightly, not
on pull requests, so a renamed control a flow taps fails only the next night
(#200). When changing a control or dense layout, add
or update a React Native Testing Library assertion and repeat the relevant
manual accessibility pass.
