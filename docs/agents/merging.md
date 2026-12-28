# Merging

From a finished branch to a merged pull request. What the `Protect main` ruleset requires is in
[Testing and CI](../testing-and-ci.md#repository-protections); this file holds the steps around it
and what has gone wrong.

## Before `/open-pr`

- **New or reshaped UI gets a device check before shipping.** The web suite proves names, roles and
  logic, and the native nightly runs only after a merge, on simulators, so a device is the only
  native visual check before a merge. End a UI build with "worth a device check before shipping:
  <screens>". The ask is a prompt, not a gate: if the maintainer says "ship it" without one, ship,
  say in the PR body that no device validation was done and list the screens, and track the check
  in a `ready-for-human` issue.
- **After an SDK upgrade, run `native-e2e.yml` on the branch before merging**
  ([Native smoke workflow](../testing-and-ci.md#native-smoke-workflow)): Expo Go, Jest and the web
  suite can't see a release-build crash (#250).

## Merging

- **Merge only when asked, and only the PR the request names.** "Merge it" or "merge the PR" covers
  the PR under discussion; a later PR needs its own request. Open the PR, report it, and wait.
- **Confirm `gh pr checks <n>` is green, then `gh pr merge <n> --merge --delete-branch`.** Merge
  commits are the only method allowed.
- **A branch behind `main` can't merge.** Run `gh pr update-branch <n>`, wait for the checks to rerun,
  then merge. Auto-merge is off for the repository, so `--auto` is refused; wait yourself. Merging two
  PRs back to back puts the second behind.
- **"The base branch policy prohibits the merge" on a clean, green PR** comes from the ruleset's extra
  approval for unattributed changes. Don't retry or reach for `--admin`: hand the merge to the
  maintainer, who merges it in the web interface.
- **A high CodeQL alert blocks the merge even when it is in a test file.** CodeQL scans test files
  and Jest helpers too, and the ruleset blocks the merge on the alert
  ([Repository protections](../testing-and-ci.md#repository-protections)). It is a real failure:
  fix the code on the branch and push. Don't dismiss the alert or reach for `--admin`; dismissing
  one is the maintainer's call. Seen once, on #470, 2026-12-07: `js/incomplete-sanitization` on a
  `RegExp` built from a player's name escaping only `.`. Escape every metacharacter:
  `new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))`.
- **"Sync against a local Supabase stack" red at its "Start a local Supabase stack" step**, with
  `failed to start docker container "supabase_db_PressGolf"` ending `failed to bind host port
  0.0.0.0:54352/tcp: address already in use`, is the hosted runner, not the code. Seen on #418
  (2026-11-28, on Supabase's default port 54322, before the stack had its own block) and on #498
  (2026-12-14, CLI 3.6.0), where it failed on both attempts, on two fresh runners, then passed on
  the next two pushes with the same CLI; a fresh local `supabase start` of 3.6.0 started cleanly.
  Re-run the failed jobs (`gh run rerun <id> --failed`); it can fail again on the re-run, and on
  #498 the next push cleared it. Another error in that step is not this red.
- **"UI regression and accessibility" red on a screenshot diff is not a flake.** Runner hardware
  that draws a few anti-aliased edge pixels one step apart is absorbed by `maxDiffPixels: 5` in
  `playwright.config.ts` (#500: 4 pixels on `sign-in-erase-confirm.png`'s button corners, failing
  on some runners and not others). A diff above that is a real failure: read the
  `playwright-report` artifact, and never re-run it in the hope it passes. On `main`,
  **Tag the release** waits on this job.
- **A merge updates production through CI's "Apply migrations to Supabase" job**, which `land`
  watches ([Deploys](#deploys)). After a merge made some other way, check that it succeeded. No
  manual `db:push` is needed.

## Changes only the maintainer makes

- **Repository rulesets.** An agent can't edit `Protect main` or `Protect Release Tags`. When a PR adds
  a CI job that should be required, give the maintainer the job's exact `name:` and the UI path
  (Settings → Rules → Rulesets), verify afterwards with `gh api repos/jwh3times/PressGolf/rulesets`,
  and update the required-check count in `docs/testing-and-ci.md` in the same PR.
- **Writing to an existing issue the maintainer didn't name** during a skill run: put the exact text
  in the report and ask. Filing new follow-up issues and setting board fields is fine.
- **Never run a release script's `main()` to try it out.** `scripts/release-tag.mjs` tags and pushes;
  test it only through `node --test scripts/release-tag.test.mjs`.

## Dependency pull requests

- **Merge a batch one at a time.** Each merge puts the rest behind: update one, wait for its CI
  (about ten minutes), merge, then the next. Dependabot may rebase a waiting PR itself after a merge,
  so `land`'s check wait returns `head-moved` (#425, twice in about ten minutes, 2026-12-03).
  Confirm the new head is Dependabot's own single commit with the same diff
  (`gh api repos/jwh3times/PressGolf/pulls/<n>/commits` and `.../files`) before waiting on its
  checks again. A PR it doesn't rebase (#424) is caught up with `gh pr update-branch <n>`.
- **A red Dependabot PR can be stale.** After an update, Dependabot may pull a newer patch that clears
  the failure (oxlint 1.92.0 dropped a false positive). Read the rebased run before writing a fix.
- **A `@playwright/test` bump also moves `ci.yml`'s container image and version-check pin**
  ([UI regression and accessibility](../testing-and-ci.md#ui-regression-and-accessibility-web)).
  The first run on a new image can spend the job's 15-minute `timeout-minutes` pulling it: the
  "UI regression and accessibility" job is cancelled while still in "Initialize containers", before
  any repository step. That is the runner, not the bump; re-run the failed jobs
  (`gh run rerun <id> --failed`; #498, v1.66.0-noble, run 49368485536, 2026-12-14, passed on the
  re-run). A failure in a later step is not this red.
- **`expo-doctor` patch drift reddens every branch** when Expo ships patches, even a PR that touches
  no dependency: the only failing check is "Tests, types, lint", and its log lists "Patch version
  mismatches". On its own branch from `main`, run `npx expo install --fix` (it can exit 1 the first
  time and succeed on a second), confirm `npx expo-doctor` passes, run `npm run test:web` (a patch
  can change web behavior: expo-router 58.0.31 made unfocused screens `inert`), open a `deps:` PR,
  merge it, then merge `main` into the blocked branch. Dependabot doesn't open these.
- **A lone `expo-router` major** (the router moves a major while `expo` stays, and every install fails
  `npm ci` with `ERESOLVE`) can't be repaired by rebasing. Close it and point at the next SDK upgrade
  issue, filing one if none exists.
- **Don't dismiss a Dependabot alert unasked.** Work out the dependency path (`npm ls <package>`),
  whether it reaches the app bundle, and whether a patch exists, then recommend. Alerts with no
  patch that reach only developer tooling stay open, so Dependabot opens the fix PR when a patch is
  published. Keep alert detail out of public issues.
- **Dependabot's update job can fail on `main` with `security_update_not_possible`.** A patched
  version exists, but another package's version range prevents Dependabot from installing it.
  This job runs separately from CI. If the version range was already in place, the merge
  that triggered the job didn't cause the failure.
  Rerunning the job won't help. The update can proceed once the blocking package allows the
  patched version.

## Store builds

- **Only expo.dev shows whether a submission succeeded.** `eas-cli` has no `submission:view`, and
  `eas build:view --json` has no submission field. Report a submission as unconfirmed, with the
  links the build printed, until someone has looked; never say it reached testers because the build
  finished.
- **A new Play closed-test tester** whose install fails with "Something went wrong on our end" should
  wait and retry before any troubleshooting: access propagates with a delay.

## Deploys

- `check: Apply migrations to Supabase`, on the merge commit: CI's `migrate` job, which runs on a
  push to `main` once the jobs it needs pass, pushes pending migrations and deploys the Edge
  Functions ([Testing and CI](../testing-and-ci.md#pull-request-ci)). The check appears only once
  `main`'s other CI jobs pass, about ten minutes after the merge, and `land.mjs runs --wait` treats
  an absent check as pending for its first two minutes only, then answers `waiting`. `waiting` is
  not a result: find the merge's CI run (`gh run list --commit <merge sha>`) and poll it until it
  completes, then read the job (seen on #481, 2026-12-09).
- On a merge that changes `site/`, the `Workers Builds: pressgolf-site` check on the merge commit
  (`land.mjs runs --check "Workers Builds: pressgolf-site"`): on `main`, Cloudflare's Workers Builds
  deploys the support site and reports the check only when the push touches its build watch path,
  `site/*` ([Support and privacy site](../testing-and-ci.md#support-and-privacy-site)). On any other
  branch, every push reports the same check for a Preview, even if it leaves `site/` untouched.
  A green check on the PR head confirms only that the Preview built. A merge that
  leaves `site/` alone deploys nothing there, so there is nothing to wait for.
