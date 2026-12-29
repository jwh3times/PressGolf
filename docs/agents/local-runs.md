# Local runs

Checks, stacks and tools on a development machine, mostly the maintainer's Windows PC, and the
traps that have cost time there. The commands themselves are in
[Development and configuration](../development.md) and [Testing and CI](../testing-and-ci.md).

## After switching machines

Dependencies added on one machine aren't in the other's `node_modules` until `npm ci` runs there,
and the gate then fails with "Cannot find module" for reasons unrelated to the branch. After pulling,
if `git diff --name-only <old>..origin/main` includes `package-lock.json`, run `npm ci` first.

## Line endings on the Windows checkout

Tracked files are LF in the index and CRLF in the working tree (`git ls-files --eol` shows
`i/lf w/crlf`), so:

- a multi-line replace from a script fails to match unless it handles `\r\n`: read, turn `\r\n`
  into `\n`, edit, and write back with `\r\n` if the file had them;
- Git Bash `sed -i` silently rewrites a whole file to LF, and a pattern ending in `\r$` then matches
  nothing;
- a shell script built from a checked-out file carries CRLF: `bash -n` passes and shellcheck fails
  with SC1017. Run `tr -d '\r'` over it first;
- `npx prettier --check <file>.md` flags every Markdown file in the working tree, untouched ones too.
  For a docs-only change, trust `git diff --check` and `node scripts/check-docs.mjs`.

## Maestro script tests in Codex's sandbox

On the Windows PC, `npm run test:scripts` fails inside Codex's `workspace-write` sandbox: 7 of the
16 tests in `scripts/maestro-run.test.mjs` read `null` where a JUnit report should be, such as
`round attempt 3` in "a failure in the default pass still runs the large-text pass, and fails
overall". Git's `mkdir -p` walks down from `C:\Users\<user>`, which the sandbox denies, so the
report's folder under `%TEMP%` is never made. **Run the suite outside the sandbox**, by approving
the command.

CRLF isn't the cause: Git for Windows' `sh` accepts CRLF scripts. On 2026-12-29 (`4f72be4`) the
same 7 tests failed in the sandbox on CRLF and LF checkouts alike, and all 16 passed on both outside
it (#556). A failure outside the sandbox, or one that isn't a missing report, is something else. To
rule line endings out, run the file on LF copies of the same commit. It needs no `node_modules`:

```bash
git -c core.autocrlf=false worktree add --detach ../PressGolf-lf HEAD   # an unused path
(cd ../PressGolf-lf && git ls-files --eol '.maestro/*.sh' && node --test scripts/maestro-run.test.mjs)   # expect w/lf
git worktree remove ../PressGolf-lf
```

## Checking a migration before CI

Docker runs on the Windows PC, so a migration and the RLS assertions can be proven before pushing.
This mirrors CI's "Migrations and row-level security" job:

```bash
export MSYS_NO_PATHCONV=1   # Git Bash otherwise rewrites -w /work
docker run -d --name pg-check -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=press \
  -v "$(pwd -W)/supabase:/work/supabase:ro" postgres:16
until docker exec pg-check pg_isready -h localhost -U postgres -q; do sleep 1; done
P="docker exec -w /work pg-check psql -U postgres -d press -v ON_ERROR_STOP=1"
base=supabase/migrations/20260921000000_initial_schema.sql
$P -q -f supabase/ci/stubs.sql
$P -q -f "$base"; $P -q -f "$base"   # CI applies the baseline twice, before the rest
for f in supabase/migrations/*.sql; do [ "$f" = "$base" ] || $P -q -f "$f"; done
$P -f supabase/ci/rls-test.sql 2>&1 | grep -c "NOTICE:  ok:"   # psql prints notices on stderr
docker rm -f pg-check
```

`rls-test.sql` can't rerun on the same database (duplicate keys), so recreate it between runs. To
test a data-moving migration, apply the migrations before it, insert rows as the superuser with an
explicit `owner_id`, then apply it.

## The local Supabase stack

- **Ports:** this stack has its own block, 54350–54359, and Metro uses 8086
  ([Local ports](../development.md#local-ports)); use no port outside that allocation. A Windows
  reserved port range can still hold one of them ([Sync integration
  tests](../development.md#sync-integration-tests) has the overrides). Never stop another
  project's containers to make room.
- **Rows pile up across test runs**, and nothing removes them. Never clear them with
  `npx supabase db reset`. A `57014` statement timeout on a large local stack is worth
  investigating, not rerunning: missing indexes made account deletion take over eight seconds (#242).
  To time one deletion without losing data, as `supabase_admin`
  (`psql -U supabase_admin -d postgres`; supautils blocks `auto_explain` for `postgres`):

  ```sql
  begin; set local statement_timeout = '8s'; select delete_account_data('<uuid>'); rollback;
  ```

  Add `auto_explain` with `log_nested_statements` and `log_level = notice` to see each statement's
  plan. PostgREST's `authenticator` role carries the 8-second timeout `delete-account` runs under.
- **`[edge_runtime.secrets]` in `supabase/config.toml` is not local only.** `supabase secrets set`
  pushes the whole section to the hosted project along with what it's given (#402). Local-only
  function settings go in the gitignored `supabase/functions/.env`. To see what a CLI command would
  send without reaching a hosted project, point it at a stub with `--profile <file>` (a YAML file
  with `name`, `api_url`, `dashboard_url` and `project_host`), as
  `scripts/supabase-secrets-push.test.mjs` does: `SUPABASE_API_URL` alone doesn't redirect
  `secrets set`.
- **The edge runtime can serve an old copy of a module a function imports** (#387): an edit to a
  file such as `supabase/functions/_shared/tees.ts` may not reach a running function, and the
  integration tests then fail against code that is no longer there. Restart this project's runtime
  container alone, `docker restart supabase_edge_runtime_PressGolf`, before blaming the change;
  never another project's containers.
- **To make an auth email fail locally** (#476), turn confirmations on and send through the mail
  catcher (Mailpit, `[local_smtp]`, whose container keeps the name `supabase_inbucket_PressGolf`).
  In `supabase/config.toml`, temporarily set `enable_confirmations = true` under `[auth.email]`,
  and add an `[auth.email.smtp]` block with `enabled = true`,
  `host = "supabase_inbucket_PressGolf"`, `port = 1025` and placeholder `user`, `pass`,
  `admin_email` and `sender_name`. `[auth.rate_limit] email_sent` applies only once that block is
  on, so the sends past it in an hour get the 429. Restart the stack to load the change:
  `npx supabase stop`, then `npx supabase start` without `-x mailpit`, or the host won't resolve
  and every send fails as a 500. `docker stop supabase_inbucket_PressGolf` makes the provider
  refuse. Revert both edits and restart the stack before running the integration tests, which
  need confirmations off ([Configuring Supabase](../development.md#configuring-supabase)).
- **To reproduce CI's fresh-stack `npx supabase start` without touching the local data** (#498),
  `npx supabase stop` this stack, then start one in a scratch `git worktree` of the branch whose
  `supabase/config.toml` sets `project_id` to a scratch name: fresh volumes, same port block. For a
  Linux host's port binding rather than Docker Desktop's, run the Linux CLI from a `node:22`
  container with `--network host` and the Docker socket mounted, and mount the worktree at its
  Docker Desktop VM path (`/run/desktop/mnt/host/c/...`) so the CLI's bind mounts resolve. The
  guard refuses `npx supabase stop --no-backup`, so the scratch volumes
  (`supabase_*_<scratch name>`) stay until the maintainer removes them.

## Linting workflows and scripts

There is no local `actionlint` or `shellcheck`; run their Docker images:

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W):/repo" -w /repo rhysd/actionlint:latest -no-color -oneline .github/workflows/<file>.yml
MSYS_NO_PATHCONV=1 docker run --rm -v "$(cygpath -w <dir>):/mnt" koalaman/shellcheck:stable /mnt/<script>.sh
```

actionlint takes `-no-color` (`-color=never` is a parse error), and its image includes shellcheck
for `run:` blocks.

## Screenshot diffs in the web suite

- **A local run can't reproduce a diff that comes from runner hardware.** On #500 the same
  Playwright 1.66.0 container drew `sign-in-erase-confirm.png` byte-identically on the Windows PC
  and a few pixels differently on some GitHub runners, so a local pass proves nothing about such a
  diff. Work from CI's images instead: `gh run download <run> -n playwright-report -D <dir>` holds
  `test-results/<test>/<name>-expected.png`, `-actual.png` and `-diff.png`.
- **For a sub-second loop, run Playwright's own PNG comparator on two images** rather than the whole
  suite. It is an internal API, so check it still exists after a Playwright bump:

  ```js
  const compare = require('playwright-core/lib/coreBundle').utils.getComparator('image/png');
  compare(actualBuffer, expectedBuffer, { threshold: 0, maxDiffPixels: 5 }); // null on a match, else { errorMessage, diff }
  ```

  Pass the options `playwright.config.ts` sets for `toHaveScreenshot`.

## Native flows

There is no Maestro or iOS simulator on the Windows PC, so `.maestro/` flows are proven only by
`gh workflow run native-e2e.yml --ref <branch>` (add `-f record_baselines=true` to record
baselines). A run takes about an hour, so make each one count:

- Logs and artifacts are unreadable until the whole run finishes, even when one job is done.
- A failing step saves `screenshots/` and `screen-hierarchy/`; the hierarchy JSON shows exactly what
  Maestro could see. Read it before guessing.
- Maestro validates enum fields (`direction`) and names output files before substituting
  `${VARS}`, so neither can come from a subflow's env.
- Parse every flow as YAML locally first (`js-yaml` is in `node_modules`): a parse error fails every
  flow and leaves no artifacts.
- When a run's captures are fine but misnamed, unprocessed, or its `report` job wasn't acquired by a
  runner, process the artifacts locally instead of spending another run:
  `gh run download <id> -p 'maestro-*' -D <dir>`, then
  `node scripts/native-screens.mjs compare <dir> --report <out> --markdown <out.md>`.
- Check both platforms' behavior in the code before dispatching: a tall `lineHeight` centers text on
  iOS but not on Android; use a centered box.
- Screenshots capture the viewport only, so nothing below the fold is ever in a baseline.
- When only some screens should change, take each PNG from the `baselines/run-<id>` branch onto its
  own PR after diffing it against `main`'s baseline, rather than fast-forwarding the whole branch.

## The Android emulator on Windows

Orca's own boot of the AVD (`Medium_Phone_API_37.0`) has failed. What works:

1. Stop any `emulator` or `qemu-system-x86_64*` processes and delete the stale `*.lock` files in
   `%USERPROFILE%\.android\avd\Medium_Phone.avd`.
2. Boot in the background:
   `emulator -avd Medium_Phone_API_37.0 -no-snapshot-load -gpu swiftshader_indirect -no-boot-anim -no-audio`.
3. The AVD is a Play Store image, so `adb devices` shows `unauthorized` until someone ticks "Always
   allow" and clicks Allow in the emulator window.
4. `orca emulator attach emulator-5554 --focus`, then `CI=1 npx expo start --android --port 8086 -c`.

`adb` isn't on Git Bash's `PATH` (use `$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe`) and needs
`MSYS_NO_PATHCONV=1` for `/sdcard/...` paths. `uiautomator dump` gives labels and bounds, not hints;
`settings put system font_scale 2.0` sets the largest text size. TalkBack works, but `adb input`
taps bypass its touch exploration, so hearing labels needs a person in the window. Stop it with
`adb -s emulator-5554 emu kill`.

## Expo SDK upgrades

`npx expo install expo@~<n>` then `npx expo install --fix` can fail with `ERESOLVE` on the new
router's optional peers after writing `package.json` but not the lockfile, and deleting
`node_modules` alone doesn't help, because npm resolves from the old lockfile. What worked:

1. Delete from `package-lock.json` every `node_modules/<direct dependency>` entry whose version no
   longer satisfies `package.json`, then `npm install` (about 15 minutes, so run it in the
   background).
2. Delete the lock entries nested under another package (`x/node_modules/y`) that have no root
   `node_modules/y`, and reinstall clean.
3. Re-run `npx expo install --fix` for the dev packages (`jest-expo`, `babel-preset-expo`).

Then: diff the new `expo-template-bare-minimum`'s Android build files against the old ones (a
template default turned R8 on, #250); compare a web flake against `main` in a separate worktree
before blaming the machine; and after a local `npx expo prebuild`, `npx expo install` rewrites the
`android`/`ios` scripts in `package.json` to `expo run:*`, so revert them and delete the generated
`android/` before committing.

## Sources that refuse automated fetches

usga.org answers 403 to automated fetches, its rules PDF included. The full 2024 Rules of
Handicapping downloads from GolfRSA:
<https://www.golfrsa.com/wp-content/uploads/2024/01/WHS_Rules_of_Handicapping_2024.pdf>
(`pdftotext -layout` extracts it).
