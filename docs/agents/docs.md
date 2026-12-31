# Docs

## Doc map

- `AGENTS.md` — the canonical operating guide for every agent: Expo version discipline, commands,
  routing, EAS, MCP servers, rules, documentation rules, the development flow gate, agent skills,
  issue tracker, triage labels, domain docs, machine handoff. **When:**
  - a command or `package.json` script changes: `## Commands`;
  - a server is added to or removed from `.mcp.json` / `.codex/config.toml`, or its purpose or
    guarded tools change: `## MCP servers`;
  - the gate, its exemptions or the phase skills change: `## Development flow` (with
    `docs/agents/dev-flow.md`);
  - a skill is added, removed or replaced (`.agents/skills/`, `skills-lock.json`),
    or a shared script changes (`scripts/sync-agents.mjs`, `scripts/lint-agent-neutrality.mjs`,
    `scripts/check-docs.mjs`, `scripts/check-skills.mjs`, `scripts/guard.mjs`,
    `scripts/next-version.mjs`, `scripts/check-changelog.mjs`):
    `## Agent skills`;
  - the handoff transport or machine config changes: `### Machine handoff`.
- `CLAUDE.md` — `@AGENTS.md` only. **When:** never for operating context.
- `README.md` — product overview, quick start, project guides index, demo and live data, dated
  "Current validation" figures, "Known limits". **When:** a user-visible feature lands or a
  limitation is resolved or added (`src/app/`, `src/domain/`, `src/sync/`); a quick-start command
  changes; a guide is added; validation figures are refreshed (date them).
- `docs/development.md` — prerequisites, running the app, local ports, dependencies, environment
  variables, Supabase setup, migrations, sync integration tests, Edge Functions (their pins,
  local type-check, secrets and deploy), EAS build profiles, the Android
  Maps key, Android permissions, App Store and Play submission, MCP servers, troubleshooting.
  **When:** a host port is added or moved (`--port` in `package.json` scripts, a port in
  `supabase/config.toml`, `tests/web/serve.mjs`, `scripts/store-listing.mjs`,
  `site/vite.config.ts`: § Local ports);
  `.mcp.json`, `.codex/config.toml`, the `permissions.ask` or `permissions.allow` list or the
  hooks in `.claude/settings.json` or `.codex/hooks.json`, or what `scripts/guard.mjs` stops, changes
  (§ MCP servers); `package.json` scripts or the Expo SDK change; `app.json`'s `android.blockedPermissions` or a plugin's
  permissions change; an env var changes (`.env.op`, `app.config.js`, `EXPO_PUBLIC_` reads in `src/`,
  `process.env` reads in `scripts/`, `Deno.env.get` reads in `supabase/functions/`);
  `eas.json` build or submit profiles change; `supabase/config.toml` or the migration workflow
  changes; an Edge Function is added or removed, or its secrets or deploy command change
  (`supabase/functions/`: § Edge Functions).
- `docs/architecture.md` — domain engine, formats and game rules, local data and demo isolation,
  sync, themes, repository layout, app artwork. **When:** `src/domain/`, `src/store/`,
  `src/sync/`, `src/theme/`, `src/hooks/` or the data model (`supabase/migrations/`) changes; what the
  `delete-account` Edge Function does changes (`supabase/functions/`: § Deleting an account), or
  what `read-scorecard` takes, answers or checks (§ Reading a scorecard), or what
  `course-lookup` takes, answers or checks (§ Looking a course up online); a
  top-level `src/` directory, a `scripts/` file or a `.maestro/` file is added or removed
  (§ Repository layout).
- `docs/testing-and-ci.md` — local checks, coverage floors, CI jobs, the support site's deploy,
  web UI and native smoke suites, repository protections, manual validation status. **When:**
  `.github/workflows/`, `.oxlintrc.json`, a test or check script in `package.json`, `coverageThreshold`,
  `scripts/check-patch-coverage.mjs`, `playwright.config.ts`, `tests/web/`, `.maestro/`,
  `site/cloudflare.config.ts`, `site/vite.config.ts`, `site/package.json`, or a repository ruleset
  (`Protect main`, `Protect Release Tags`) changes;
  a change starts or stops needing a local check (§ Local checks, the list people follow;
  `/open-pr` runs its own copy, `docs/agents/open-pr.md` § Fast checks, so a change to which
  paths call for the integration tests or the site's check goes in both).
- `docs/account-deletion-device-check.md` — two-phone walkthrough and results sheet for #215.
  **When:** account deletion, signed-out erase, shared outings, sync or the controls used
  to check them change.
- `docs/accessibility.md` — automated guarantees, completed iOS and Android
  validation, the large-text pass, the native accessibility-tree lint, the regression checklist.
  **When:** accessible names, roles or layout branches change (`src/app/`, `src/components/`),
  `.maestro/a11y-allowlist.json` or `scripts/a11y-lint.mjs` changes, or a manual pass completes.
- `docs/research/*.md` — dated research notes for an issue (#151–#153), each with its sources and
  the date they were read. `amend-only`. **When:** amend
  `docs/research/privacy-answers.md` when what the app collects, sends or keeps
  changes, or when the way a golfer deletes that data changes.
- `SECURITY.md` — reporting route, supported version, security model (RLS, demo isolation, public
  client config), repository controls. **When:** RLS policies or their assertion count
  (`supabase/ci/rls-test.sql`), auth or secret handling, `EXPO_PUBLIC_` configuration, a
  repository ruleset (`Protect main`, `Protect Release Tags`), or the repository's security
  settings change.
- `CONTRIBUTING.md` — the local gate, coverage gates, Expo and native rules, database rules, PR
  expectations. It links to `docs/testing-and-ci.md` § Local checks for the checks a change adds
  and keeps no copy of that list. **When:** a gate, coverage floor, or the Expo or migration
  workflow changes.
- `.github/PULL_REQUEST_TEMPLATE.md` — the issue-link slot, verification and impact checklists.
  **When:** the linking rule or the local gate changes.
- `docs/agents/dev-flow.md` — what this repository adds to the shared development flow: paths,
  the `deps` branch type, bump and release details. **When:** one of those changes.
- `docs/agents/merging.md`, `docs/agents/local-runs.md` — from a finished branch to a merged PR,
  including Dependabot and store builds, and the deploys `land` watches after a merge
  (`## Deploys`); checks, stacks and tools on a development machine. **When:** a lesson is learned
  that no script or test enforces, or a command or check they quote changes; a merge starts a
  deploy or stops starting one (a job, a workflow or an outside service such as Cloudflare's
  Workers Builds that runs on a push to `main`: `## Deploys`).
- `docs/agents/dependabot.md` — what reviewing a Dependabot PR takes here, for the `dependabot`
  skill: the groups and ignores, the install, the gates, and the fixes that have worked. **When:**
  `.github/dependabot.yml`, a workflow's toolchain pin, job or `with:` inputs, the Expo SDK, or a
  pin that moves with a dependency (the Playwright container) changes, or a Dependabot PR needs a
  new fix.
- `docs/agents/guard.md` — the commands `scripts/guard.mjs` denies here, the commands it asks
  about before they run, and the paths it protects, on top of its universal rules. **When:** a
  **Never run** command or a never-remove path in `docs/agents/workspace.md` changes; a release
  script or hosted-project command changes; or a command is added that an agent should be asked
  about before it runs, because it costs money or uses the hosted project (§ Ask commands).
- `docs/agents/*.md` (others) — the issue tracker, triage labels, domain-doc layout, and the
  skills' settings. **When:** a convention, label, route or setting changes.
- `site/public/**/index.html` — the public support, privacy, terms and account-deletion pages at
  pressgolf.cc. **When:** what the app collects, where data goes, or how an account is deleted
  changes — update the page in the same change, and on the privacy and terms pages the
  "Effective" date at its top (the support and account-deletion pages carry no date).
- `CHANGELOG.md` — release notes, Keep a Changelog and SemVer: `Unreleased` collects each change,
  and a release PR cuts a dated section (`docs/agents/releases.md`). `ship-owned`.
- `CONTEXT.md` — the domain glossary, kept by `/domain-modeling`.
- `docs/adr/*.md` — architecture decision records, created by `/domain-modeling`. An accepted ADR is
  `frozen`: report a contradiction instead of editing it.
- `.agents/skills/*/**` — skills, mirrored to `.claude/skills/`. The `mattpocock/skills` set in
  `skills-lock.json` and the skills from `jwh3times/skills` that the `shared-skills` block in
  `AGENTS.md` installs: `frozen` here. **When:** a skill is added, removed or replaced: `AGENTS.md`
  § Agent skills.
- `LICENSE` — `owner-only`.
- `THIRD_PARTY_NOTICES.md` — the license notices of third-party files kept here. `owner-only`: report
  the change when a skill's source changes.

**Never in public docs:** secrets, service-role keys, database passwords, tokens or resolved
1Password values; the Supabase project ref; unpatched vulnerability or data-isolation detail;
volatile service prices or quotas outside a dated research note.

## Drift probes

- npm scripts: `scripts` in `package.json`
- Expo SDK: `expo` in `package.json`; the `v58.0.0` doc links in `README.md` and
  `docs/development.md`
- Node: `node-version` in `.github/workflows/*.yml` against "Node.js 22.13 or newer" in
  `docs/development.md`
- Coverage floors: `coverageThreshold` in `package.json`; the patch target in the
  `check-patch-coverage.mjs` step of `.github/workflows/ci.yml`
- CI jobs: the keys under `jobs:` in `.github/workflows/ci.yml`, `native-e2e.yml` and
  `prepare-release.yml`, then each
  one's `name:`
- Required checks and rulesets: `gh api repos/jwh3times/PressGolf/rules/branches/main` for
  `main`; `gh api repos/jwh3times/PressGolf/rulesets`, then `rulesets/<id>` for each, for every
  ruleset (`Protect Release Tags` on `refs/tags/v*`: its rules, enforcement and bypass list)
- Security settings: `gh api repos/jwh3times/PressGolf/private-vulnerability-reporting`
- RLS assertion count ("209" in `README.md`, `SECURITY.md`, `docs/testing-and-ci.md`):
  `grep -cE "select (expect|refused|refused_by_key)\(|raise notice 'ok: [^%]" supabase/ci/rls-test.sql`
- Migrations: `supabase/migrations/*.sql`
- EAS profiles: the `build` and `submit` keys in `eas.json`
- Env vars: `.env.op`; `process.env` in `app.config.js`, `src/` and `scripts/`; `Deno.env.get`
  in `supabase/functions/`. A variable the platform sets needs no entry: the Actions runner's
  `GITHUB_` ones, the shell's `PATH`, Windows' `SYSTEMROOT`, the bundler's and Jest's `NODE_ENV`,
  the Edge runtime's `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`
- Routes: `src/app/**/*.tsx`
- Native flows: `.maestro/flows/*.yml`
- Repository layout: `src/*/`, `scripts/*`, `.maestro/*` against `docs/architecture.md`
  § Repository layout
- Jest suites (dated in `README.md`): `npx jest --listTests`
- Site pages: `site/public/**/index.html`; the Worker `name` in `site/cloudflare.config.ts`
