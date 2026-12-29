# Dependabot

What reviewing a Dependabot pull request takes here, read by the `dependabot` skill in a session
and in the scheduled review. These facts apply to this repository only.

## Stack

An Expo SDK 58 React Native app (`expo` 58.1, `"main": "expo-router/entry"`, react-native
0.88.2, react 19.3.0, react-native-reanimated 4.7.1 with react-native-worklets 0.13.3, and
react-native-web for the web export), installed with npm from the root `package-lock.json`.
AsyncStorage is the authoritative local store, and `src/sync/` syncs it to Supabase snapshot tables
under row-level security through @supabase/supabase-js (`docs/architecture.md`). `src/domain/` is
the plain-TypeScript settlement engine. The schema is in `supabase/migrations/`, and there are three
Edge Functions, `supabase/functions/delete-account/`, `supabase/functions/read-scorecard/` and
`supabase/functions/course-lookup/`. The
support site is a Cloudflare Worker in
`site/`, deployed by Cloudflare's Workers Builds, not by this repository's workflows, with its
build tools in its own `site/package.json` and `site/package-lock.json`. Types are
checked with TypeScript 7 (`tsc --noEmit`), lint is oxlint (`.oxlintrc.json`), and tests are Jest
with the jest-expo preset, plus a Playwright web suite for screenshots and accessibility.

`.github/workflows/ci.yml`, on every pull request:

- **Tests, types, lint:** `npm ci`, `npm run test:coverage`, patch coverage of at least 90% against
  the merge base (`scripts/check-patch-coverage.mjs`), `npx tsc --noEmit`, `npx oxlint`,
  `npm run test:scripts`, the changelog check, the agent, skill and docs checks, and "Expo SDK
  agrees with itself", `npx expo-doctor`.
- **Expo production bundle:** `npx expo export --platform all`.
- **UI regression and accessibility:** runs in `mcr.microsoft.com/playwright:v1.66.1-noble`, checks
  that the installed `@playwright/test` is 1.66.1 ("Playwright matches its container"), exports
  the web build, and runs `npx playwright test`.
- **Migrations and row-level security:** a `postgres:16` service, the migrations applied with
  `psql`, then `supabase/ci/rls-test.sql`.
- **Sync against a local Supabase stack:** "Switch on the local fakes" writes the switches for
  `read-scorecard`'s fake model and `course-lookup`'s fake GolfCourseAPI to
  `supabase/functions/.env`, then `npx supabase start`, then `npm run test:integration`
  ([development § Sync integration tests](../development.md#sync-integration-tests)).
- **Dependency review:** `actions/dependency-review-action` with `fail-on-severity: high`.

On `main` only, `ci.yml` also runs "Apply migrations to Supabase" (the Supabase CLI's `db push` and
`functions deploy` against production), "Tag the release" and "Store build"
(`npx eas-cli@27.1.0`, pinned by hand). `prepare-release.yml` (manual) opens a release PR, and
`native-e2e.yml` is the nightly Maestro run on Android and iOS; neither is a PR check. PRs also
show Cloudflare's "Workers Builds: pressgolf-site" check. Every action is pinned by commit SHA
with a version comment.

`.github/dependabot.yml` opens updates daily for the root npm manifest and for GitHub Actions, and
on Mondays for the site's npm manifest; one review covers a grouped PR:

- **`expo-sdk`:** every Expo-pinned package: `expo`, `expo-*`, `@expo/*`, `@expo-google-fonts/*`,
  `babel-preset-expo`, `jest-expo`, `eslint-config-expo`, `react`, `react-dom`, `react-native`,
  `react-native-*`, `@react-native-async-storage/*`, `@react-native-community/datetimepicker` and
  `@types/react`.
- **`tooling`:** development dependencies outside that set, minor and patch only. A development
  major (the `supabase` CLI, `typescript`) and every production dependency outside `expo-sdk`
  (`@supabase/supabase-js`) arrive as their own PR.
- **`site`:** the support site's build tools (`site/package.json`), minor and patch only. A major
  arrives as its own PR.
- **`actions`:** every GitHub Action, majors included.

## Review triggers

- **A bump of a package `.github/dependabot.yml` ignores, at an ignored update type.** Any bump of
  react, react-dom, react-native, `@react-native-async-storage/*`,
  `@react-native-community/datetimepicker`, react-native-svg, react-native-maps,
  react-native-reanimated or react-native-worklets; a minor or major of `react-native-*` or
  `@types/react`; a major of jest, `@types/jest`, expo, `expo-*`, `@expo/*`,
  `@expo-google-fonts/*`, babel-preset-expo or jest-expo. Such a PR comes from outside the version
  updates' rules, as #197 did: to remove a transitive dependency it moved expo-router from 57.0.29
  to 58.0.28 with `expo` left on 57. Investigate it on any bump.
- **Supabase CLI (`supabase`), any bump mentioning `db push`, `functions deploy` or `start`
  in the release notes.** Check the notes even for patches and minors (#537).
- **`@playwright/test`, any bump.** It is pinned exactly, and CI's UI job is red until `ci.yml`
  moves with it (Playbook; #169, #343).
- **`@supabase/supabase-js`, any bump.** The Edge Functions pin it too, and `npm run test:scripts`
  is red until their imports move with it (Playbook; #363, #429).
- **`@axe-core/playwright`, a minor.** axe-core 4.14 enforced a new rule
  (`label-content-name-mismatch`) and failed the UI job on controls the app already had (#169).

## Resolution

- **Toolchain.** Node 22: no `.nvmrc` or `engines` names it; every `actions/setup-node` step in
  `.github/workflows/` pins `node-version: '22'`. npm is the one Node 22 ships with.
- **npm** (`package.json`, `package-lock.json`), from the repository root: `npm ci`.
- **npm, the site** (`site/package.json`, `site/package-lock.json`), from `site/`: `npm ci`.
  Workers Builds installs it with its own build image's Node and npm (Node 24 and npm 10.9.2 on
  2026-12-29), not the workflows'.

## Where to look

- `app.json`, `app.config.js`, `babel.config.js` and `eas.json`, for an Expo or React Native bump.
- `src/app/` (Expo Router routes), `src/domain/`, `src/store/`, `src/sync/` (the Supabase client
  and the sync calls) and `src/components/`.
- The `jest` block of `package.json`, `jest.integration.config.js`, `playwright.config.ts`,
  `tests/web/`, `.oxlintrc.json` and `tsconfig.json`.
- `supabase/config.toml`, the `migrate` job in `ci.yml` and the `db:*` scripts in `package.json`,
  for a Supabase CLI bump.
- `supabase/functions/delete-account/index.ts`, `supabase/functions/read-scorecard/index.ts` and
  `supabase/functions/course-lookup/index.ts`, which import `npm:@supabase/supabase-js@<version>`: more pins of supabase-js that Dependabot does
  not update (`.github/dependabot.yml` covers only the root and `site/` npm manifests and the
  workflows).
  `scripts/edge-function-pins.test.mjs` fails the `test:scripts` step until every one matches the
  version `package-lock.json` resolves, so every supabase-js bump, a patch or minor included, needs
  the pins moved on its branch and the functions type-checked (Playbook; #363, #429). Moving them
  changes `supabase/functions`, a `--source` of the changelog step, so the same commit adds an
  entry under `## [Unreleased]` in `CHANGELOG.md` (the cut-on-line scheme,
  `docs/agents/releases.md`; this repository has no `changelog.d/` fragments).
  `supabase/functions/read-scorecard/model.ts` pins
  `npm:@anthropic-ai/sdk@<version>`, which nothing checks or moves: no Dependabot PR touches it, and
  it moves by hand (#384).
- The `uses:` comments and `with:` inputs in `ci.yml`, `native-e2e.yml` and `prepare-release.yml`.

## Grounding facts

- **Expo owns the versions of react, react-dom, react-native and the Expo-pinned packages.** The
  only correct way to move them is `npx expo install --fix` as part of an SDK upgrade
  (`.github/dependabot.yml`, `docs/development.md`). A bump that leaves the set disagreeing fails
  `npx expo-doctor` even when every unit test passes: react-native-svg 15.15.4 to 15.15.5 (#142)
  and `@react-native-community/datetimepicker` 9.1.0 to 9.2.1 (#45) both did. For an `expo-sdk`
  PR or an Expo-pinned package, expo-doctor decides: when it reports a mismatch, the verdict is
  NEEDS EFFORT, quoting it.
- **An Expo SDK major is always NEEDS EFFORT.** `.github/dependabot.yml` ignores it: it is a
  deliberate upgrade done with `npx expo install --fix` after reading the SDK's changelog and
  upgrade guide (`docs/development.md`), followed by a `native-e2e.yml` run on the branch before
  merging (`docs/agents/merging.md`). Ground the steps in the SDK release notes and in `app.json`,
  `app.config.js` and the native config.
- **A lone expo-router major cannot be repaired by rebasing.** The router moves a major while
  `expo` stays, and `npm ci` fails with `ERESOLVE` (`docs/agents/merging.md`; #197, closed for the
  next SDK upgrade). NEEDS EFFORT: it cannot be taken until that upgrade.
- **jest-expo 58 is a Jest 30 preset.** The lockfile's `jest-expo` 58.0.18 depends on babel-jest,
  jest-environment-jsdom, jest-snapshot and `@jest/globals` at `^30.0.0`. A jest major is NEEDS
  EFFORT until the jest-expo of a later SDK needs it; cite jest-expo's ranges from
  `package-lock.json`.
- **`@playwright/test` is pinned to exactly 1.66.1, and the UI job runs in
  `mcr.microsoft.com/playwright:v1.66.1-noble`.** A bump that does not also change that image tag
  and the version in the "Playwright matches its container" step fails that step by design
  (`docs/testing-and-ci.md`). `scripts/test-web.mjs` derives its image from the installed version,
  so only `ci.yml` needs the edit.
- **A green PR does not run the Supabase CLI's production commands.** On a pull request the CLI
  only runs `npx supabase start` in the sync job; `db push` and `functions deploy` run in the
  `migrate` job, on `main` only. CLI v3 changed both commands' flags, which CI could not see before
  the merge (#276).
- **The `postgres:16` service in the database job is a throwaway CI database**, and
  `.github/dependabot.yml` has no docker ecosystem, so a Postgres data-directory hazard does not
  apply here. Production is the hosted Supabase project, migrated by the `migrate` job.
- **Changelog and patch coverage check fixes pushed to the branch.** Dependabot itself changes
  only the manifests, lockfile or workflows. A fix under `src/`, the site's
  deployed files, `supabase/migrations/` or `supabase/functions/` (the `--source` paths in
  `ci.yml`) also needs an entry under
  `## [Unreleased]` in `CHANGELOG.md`. That includes the supabase-js pin fix (#429) and the
  fast-check 5 test edits under `src/` (#509). Patch coverage uses `collectCoverageFrom` in
  `package.json`, which excludes `__tests__/` from `src/`, so a test-only fix adds no lines
  to measure.
- **`native-e2e.yml`'s iOS job runs on `macos-latest`**; every other job runs on `ubuntu-latest`.

## Playbook

- **Any npm bump in the root manifest**, the gates after `npm ci`: `npx expo-doctor`, `npm run test:coverage`,
  `npx tsc --noEmit`, `npx oxlint`, and, for anything that reaches the bundle,
  `CI=true EXPO_NO_TELEMETRY=1 EXPO_PUBLIC_DEMO_MODE=true npx expo export --platform all
  --output-dir <a scratch directory>`. If expo-doctor cannot reach Expo's servers from this
  machine, say so and let CI's "Expo SDK agrees with itself" step decide. `npm run test:web` runs
  the UI suite locally only through Docker, and the database and sync jobs are CI's gates. A
  local reproduction of the sync job writes the fakes' switches first, as that job does (Stack):
  without them `read-scorecard`'s tests fail with `unavailable` and `course-lookup`'s with `off`,
  whatever the bump.
- **`expo-sdk` group, a patch or minor within SDK 58:** VERIFIED LOW-RISK only when expo-doctor
  passes (this machine's run, or CI's step) and every gate is green. A patch can change web
  behavior (expo-router 58.0.31 made unfocused screens `inert`), so the UI job is a gate too.
- **Expo SDK major:** NEEDS EFFORT (Grounding facts). List the SDK's breaking changes that reach
  this repository's config and code, and give the upgrade steps: `npx expo install --fix`,
  `npx expo-doctor`, the export, the tests, and `native-e2e.yml` on the branch.
- **`expo-doctor` red on every branch** with "Patch version mismatches" in "Tests, types, lint",
  on PRs that touch no dependency too: that is `main`'s red, from Expo shipping patches. The fix,
  on its own branch from `main`: `npx expo install --fix` (it can exit 1 the first time and succeed
  on a second), `npx expo-doctor`, `npm run test:web`, then a `deps:` PR; once it merges, catch the
  blocked branches up (`docs/agents/merging.md`). Dependabot does not open these.
- **A `site/` bump** (the `site` group): CI installs only the root packages, so its green checks
  don't cover the bump. In `site/`, run `npm ci` and `npm run check`, which bundles
  the Worker and sends nothing, and read the PR's `Workers Builds: pressgolf-site` check, which
  builds a Preview with the new version. It isn't a required check, so a red one doesn't block the
  merge, but the merge deploys pressgolf.cc with that version: red is NEEDS EFFORT.
- **`@playwright/test` bump:** replace `1.66.1` with the new version in both places in
  `ci.yml`. Update the UI job's `container.image` tag and the expected version in
  "Playwright matches its container" together (#169, #343).
- **`@axe-core/playwright` bump:** a new axe rule fails the UI job on existing controls. The fix is
  in the app's accessible names and the web baselines (`npm run test:web:update`), so it is a code
  change for the user to review, not a mechanical one (#169).
- **A development dependency goes ESM-only in a major release.** If `npm run test:coverage`
  fails with `Must use import to load ES Module`, add the package to the `transformIgnorePatterns`
  allow-list in the `jest` block of `package.json`. `jest.integration.config.js` reuses it.
  Then check the migration guide for API changes. In fast-check 5 (#509), `fc.assert` always
  returns a promise. Await each call in an `async` test or a broken property can crash the
  Jest worker without naming the test. Break one invariant deliberately, confirm the expected
  test fails by name, then restore the invariant and rerun the test.
- **Before pushing any fix to a Dependabot branch**, run the Changelog step from `ci.yml`
  alongside the gates above.
- **TypeScript or oxlint major:** run `npx tsc --noEmit` and `npx oxlint`, and cite the compiler
  flag or rule change against `tsconfig.json` or `.oxlintrc.json`. A red oxlint run on a Dependabot
  PR can be stale: Dependabot may pull a newer patch that clears it, as oxlint 1.92.0 dropped a
  false positive, so read the rebased run first (`docs/agents/merging.md`).
- **@supabase/supabase-js, any bump:** the Edge Functions' own
  `npm:@supabase/supabase-js@<version>` pins do not move with it, and `npm run test:scripts` stays
  red until they do. The fix, one commit on the Dependabot branch: move both imports in each of
  `supabase/functions/delete-account/index.ts`, `supabase/functions/read-scorecard/index.ts` and
  `supabase/functions/course-lookup/index.ts` to the lockfile's version, and add a `### Changed` entry under `## [Unreleased]` in `CHANGELOG.md`
  naming the new version (the changelog step reads `supabase/functions`; Grounding facts). A patch
  or minor needs it too (#363, #429). The fix's gate, run before it is pushed: type-check each
  function with Deno 2, using the commands in
  [development § Edge Functions](../development.md#edge-functions). It catches a function's use of
  a supabase-js API the new version changed, which the pin test cannot see, and CI does not run it;
  without Deno 2 on this machine, the push report says it did not run. For a major, also read the
  migration guide, check `src/sync/` (the client and the sync calls), and run
  `npm run test:coverage`; the integration tests run in CI's sync job.
- **Supabase CLI (`supabase`):** check the release notes on every bump. For a major or any release
  that mentions `db push`, `functions deploy` or `start`, compare the changes with the flags in
  `migrate` (`db push --yes --remote=…` and `functions deploy "$function" --yes --remote=… --use-api`),
  the sync job (`supabase start -x …`) and the `db:*` scripts. Check `supabase/config.toml` keys
  and the local environment variables in `docs/development.md` too. PR checks exercise the CLI only
  against a local stack.
  Name the first `migrate` run on `main` after the merge as the check for the production commands
  (#276, #537).
- **GitHub Actions (`actions` group):** each action is pinned by SHA, so read the release notes for
  the version in the comment. NEEDS EFFORT only when a removed or renamed input, or a changed
  default, reaches a `with:` input; name the step. The inputs in use: `actions/checkout`
  (`fetch-depth: 0`, `token`), `actions/setup-node` (`node-version: '22'`, `cache: npm`),
  `actions/upload-artifact` (`name`, `path`, `if-no-files-found: ignore`, `retention-days: 14`) and
  `actions/dependency-review-action` (`fail-on-severity: high`). These run only in
  `native-e2e.yml` and `prepare-release.yml`, which no PR runs, so CI green does not cover them:
  `actions/download-artifact` (`pattern`, `path`), `actions/create-github-app-token` (`client-id`,
  `private-key`), `actions/setup-java` (`distribution: temurin`, `java-version: '17'`) and
  `reactivecircus/android-emulator-runner` (`api-level: 34`, `arch: x86_64`, `profile: pixel_6`,
  `disable-animations: true`, `script`).
