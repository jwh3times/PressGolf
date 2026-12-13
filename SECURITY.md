# Security policy

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability or data-isolation
failure. Use GitHub's
[private vulnerability reporting](https://github.com/jwh3times/PressGolf/security/advisories/new)
and include:

- the affected commit, screen, API, table, or policy;
- reproduction steps and the expected boundary;
- impact and any data that may have been exposed; and
- a suggested fix, if known.

Avoid including real credentials, access tokens, database passwords, or user
data. The maintainer will acknowledge the report, investigate it privately,
and coordinate disclosure after a fix is available.

## Supported version

Security fixes target the current `main` branch. This repository does not
maintain parallel release branches yet.

## Security model

- The phone is the source of truth for active scoring. Live data is stored in
  AsyncStorage and optionally copied to Supabase.
- Supabase row-level security separates owners and grants outing members only
  the shared access required to join and score. Courses are the exception: every
  signed-in account reads the course library (tees, cards, greens and maps), and
  only a course's creator writes it. A hole note is its author's: only they write
  it, and only they and the guests of an outing they organise on that course
  read it. Anyone else changes a
  course only through the `edit_course` function, which fills gaps and keeps the
  rest as a suggestion that only the admin (a row in `admins`, written by the
  service role alone) approves or declines. Only the admin deletes a course or
  merges one into another, through the `delete_course` and `merge_courses`
  functions; the record of what was removed (`course_removals`) holds course ids
  and versions only, and every signed-in account reads it. CI exercises 209
  isolation and write-boundary assertions against Postgres 16 (December 2026).
- Demo and live data use different storage namespaces, and demo data is never
  uploaded.
- `EXPO_PUBLIC_SUPABASE_URL` and the Supabase publishable/legacy anon key are
  public client configuration. Authorization depends on RLS, not on hiding
  those values.
- A Supabase service-role/secret key, database password, GitHub token, or
  1Password token must never be included in a client build or committed file.
- The service role is used at run time only in the three Edge Functions,
  `delete-account`, `read-scorecard` and `course-lookup`, each of which verifies
  the caller's token itself and acts on no account but the one in it.
- Deleting an account goes through `delete-account`. It deletes only the account
  in the verified token, with what that account organised, and re-checks the
  password itself. The SQL function it calls can be executed only by the service
  role, and the integration suite checks that a signed-in or anonymous call is
  refused.
- The move notices that function leaves hold opaque ids and no personal
  data. An account reads only its own, and nothing can write one from the client.
  Where a guest's own rows stay on the departed account's group, their copy of it
  holds only the players they could already read or that those rows name.
- `read-scorecard` sends a scorecard's photos to Anthropic's API with a key that
  is a function secret (`ANTHROPIC_API_KEY`), never in the app or an
  `EXPO_PUBLIC_` variable. It never stores or logs the photos; it writes only a
  daily scan count, which no client can read or change, and whose two SQL
  functions only the service role can execute. A local stack reads with a fake
  model, which a hosted project, served over https, never gets. See
  [architecture.md](docs/architecture.md#reading-a-scorecard).
- `course-lookup` sends GolfCourseAPI.com only the course name a golfer typed, or
  the id of the course they picked, with a key that is a function secret
  (`GOLFCOURSEAPI_KEY`), never in the app. It stores nothing. It answers only
  while its switch in `server_switches` is on; that table has row-level security
  on and no policy, so no client can read a switch or turn one on, and CI asserts
  it starts off. A local stack asks a fake API, which a hosted project never
  gets. See
  [architecture.md](docs/architecture.md#looking-a-course-up-online).
- Asking for a password reset never reveals whether an address has an account.
  The reset and confirmation links open pages on pressgolf.cc that spend the
  link's token only when the person presses the button, run no script, send no
  referrer, and can't be cached. A reset signs out every session on the
  account and leaves none behind; the site's Worker holds only the public URL
  and anon key, as Worker secrets outside the repository. See
  [architecture.md](docs/architecture.md#password-reset-and-email-confirmation).
- Every new row must name an account that exists, through foreign keys to
  `auth.users`, so a deleted account's token, which stays valid for up to an hour,
  can't write. The same keys stop an auth user being deleted while they still have
  rows.

## Repository controls

The default branch requires pull requests, current CI checks, dependency
review, and CodeQL. Force pushes and deletion are blocked. Dependabot security
updates, secret scanning, and push protection are enabled, and workflow actions
are pinned to full commit SHAs. Release tags (`v*`) have their own ruleset,
Protect Release Tags: while it is active, a tag can't be moved, deleted or
force-pushed once made, so it stays on the commit it was made on
([repository protections](docs/testing-and-ci.md#repository-protections)).

Release credentials are scoped to the jobs that use them
([releases](docs/agents/releases.md)). The Expo robot user's `EXPO_TOKEN` is in
the `production` environment, read only by the Store build job, which pins
`eas-cli`; the App Store Connect and Play submission keys stay on EAS. The
release GitHub App, installed on this repository only with contents and
pull-request access, is used only by the hand-started Prepare release workflow,
and its private key is a secret of the `release` environment, whose branch
policy admits only `main`.

Production migration credentials are scoped to the GitHub `production`
environment. Local `.env` files are ignored; `.env.op` contains unresolved
1Password references only.

If a secret is committed or appears in logs, revoke or rotate it immediately,
then remove it from current files. Rewriting history does not make an already
exposed credential safe again.
