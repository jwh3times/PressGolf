# Press

Press is an offline-first golf game and settlement tracker for iOS and Android.
Set the format, enter one scorecard, and the app calculates the fewest cash
hand-offs needed at the end of the round.

It supports Nassau with presses, skins, junk, Stableford, four-ball, Wolf,
Vegas, match play, and stroke play. Pops come from each player's Handicap Index
and tee, in full or off the low man, or are typed in by hand. Outings can split
a larger field into playing groups while settling field-wide skins or scats
alongside each group's games. One player can also play a
[solo round](docs/architecture.md#solo-rounds): no games or money, just the
card and its score to par, posted to the season ledger like any other round.
On the course, a tap gives the yardage to the
green, from greens found on OpenStreetMap, placed on a satellite map, or marked
standing on them. Courses imported from OpenStreetMap also get a drawn map of
each hole, with the yards to the green, to a target, and to and over every
bunker and penalty area in play. Each mapped hole also says how it plays:
which misses run into out of bounds, water or bunkers, around the green, off
the tee and on a par 5's lay-up, hole by hole or in a course guide. Where to
aim is shown when looking a course over and in a round, unless the phone has
made it a tournament round, since the Rules of Golf don't allow it in a round
played under them. Each new round starts the way the phone last left that
switch. Courses
belong to one [course library](docs/architecture.md#the-course-library) that
every signed-in account reads, and a round can be played on any of them.
Adding a course starts with a search of the library, nearest first, and one
that isn't there is typed in, or on a phone read from a scan of its scorecard
for the golfer to check, with where it is. Where the server has it switched on,
it can be looked up online on GolfCourseAPI.com instead, its tees opening for the
golfer to check in the same way. Par and stroke index can also come
from OpenStreetMap where they're mapped, filling in a course being typed in or
correcting one already in the library (as a suggestion, on someone else's). The
account that added a course changes it and draws its out-of-bounds lines. Any
golfer can leave a note of their own on each hole, which the guests of days they
organise there read too. Anyone else can fill a value nobody set or add a
tee, which goes straight in, and suggest any other change, which waits for the
[admin](docs/architecture.md#suggestions) to approve or decline. The admin also
[deletes courses and merges duplicates](docs/architecture.md#deleting-and-merging-courses),
and a round on a merged course keeps the tees it was played on. A
player's bag keeps how far they carry each club and how they usually score,
typed in once and backed up with their account. In a round that isn't a
tournament round, or looking a course over, the app suggests a club, where to aim and when to lay
up, by simulating each club's spread of shots from where the player stands.
In a live round, the bag's owner can mark where their ball lies and what they
hit from it, backed up with their account and seen by nobody else. Once a
round has closed, those tracked shots give each club a tracked carry beside
the typed one, which **Use** copies into the bag. From ten, they say how far
its carries stray, which the suggestions use in place of the usual score's.
Each club lists its tracked shots, saying why one doesn't count towards its
club when it doesn't, so one marked with the wrong club can be deleted.

## Quick start

Press currently targets [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/),
which requires Node.js 22.13 or newer on the 22 line, 24.3 or newer on the 24
line, or 26 and later. Install
[Expo Go](https://expo.dev/go) on a phone, then run:

```bash
git clone https://github.com/jwh3times/PressGolf.git
cd PressGolf
npm ci
npm start
```

Scan the QR code with the iOS Camera app or Expo Go on Android. The computer
and phone normally need to be on the same network; if LAN discovery fails, run
`npm start -- --tunnel`.

Without Supabase variables, the app is intentionally local-only and opens with
the Saturday Dogs demo data. The current dependency set works in Expo Go. If a
future change adds native code that Expo Go does not bundle, use a
[development build](https://docs.expo.dev/develop/development-builds/introduction/)
instead.

For a build that works away from the development computer:

```bash
npx eas-cli@latest login
npx eas-cli@latest build --profile preview --platform android
npx eas-cli@latest build --profile preview --platform ios
```

The project is already linked to EAS; do not run `eas build:configure`. The
preview profile produces an installable Android APK or an internally
distributed iOS build. iOS device distribution requires an Apple Developer
account and registered devices. Native projects are generated through
Continuous Native Generation, so `ios/` and `android/` are not committed or
edited by hand.

## Project guides

- [Development and configuration](docs/development.md) — prerequisites,
  commands, Supabase setup, migrations, and EAS profiles.
- [Architecture and game rules](docs/architecture.md) — domain engine, storage,
  sync boundaries, repository layout, and settlement behavior.
- [Testing and CI](docs/testing-and-ci.md) — local checks, coverage gates,
  protected-branch checks, native smoke tests, and deployment controls.
- [Accessibility](docs/accessibility.md) — automated guarantees, iOS and Android
  device validation, and the manual regression pass.
- [Account deletion on real phones](docs/account-deletion-device-check.md) — two-phone
  walkthrough and results sheet for checking deletion and shared outings.
- [Contributing](CONTRIBUTING.md) and [security policy](SECURITY.md).
- [Changelog](CHANGELOG.md) — what each release changed, from `1.0.0`;
  [releases](docs/agents/releases.md) says how one is cut with the Prepare
  release workflow, and how CI tags it, publishes its GitHub Release and builds
  it for TestFlight and Play's closed track.
- [Agent guide](AGENTS.md) — the rules Claude Code and Codex follow here, their
  shared MCP servers, the development flow, and the agent skills and their
  settings in `docs/agents/`.
- [pressgolf.cc](https://pressgolf.cc) — support, privacy policy, terms,
  account deletion, and the password-reset and email-confirmation pages the
  account emails link to, served by a Cloudflare Worker from `site/`.

## Demo and live data

`EXPO_PUBLIC_DEMO_MODE` controls the build-time default. Preview and native
smoke-test builds enable it; production builds disable it. The user can switch
datasets later under **Settings → Demo data**. A build with a server opens on
the sign-in screen, where **Try the demo** opens the demo data with no account
and nothing is uploaded. Sharing or joining an outing, or switching to your own
data, needs an account and goes back to the sign-in screen
([details](docs/architecture.md#local-data-and-demo-isolation)).

Demo and live data use separate AsyncStorage namespaces (`press:demo:*` and
`press:live:*`). Demo data is never uploaded. With demo mode off and no
Supabase configuration, Press remains a fully usable single-device app.

## Current validation

On 2026-12-06, `npm run test:coverage` passed 70 Jest suites and 1,367 tests,
including property-based settlement checks. Repository coverage was 96.57%
statements, 92.46% branches, 94.52% functions, and 97.3% lines; enforced
thresholds live in `package.json`.

As of October 2026:

- Every pull request checks each main screen of the web build against committed
  screenshots and accessibility trees, at phone width and 320 px, and runs axe
  (WCAG 2.1 A and AA).
- Every pull request syncs a full season and a shared outing through a local
  Supabase stack (real auth, API, row-level security, realtime, and the
  `delete-account`, `read-scorecard` and `course-lookup` Edge Functions) with
  two accounts that must stay apart (December 2026).
- CI exports production Metro bundles for Android and iOS and verifies every
  database migration plus 209 row-level-security assertions against Postgres 16
  (December 2026).
- A scheduled and manually runnable Maestro workflow builds release apps for
  both platforms and completes a demo round through scoring, settlement, and
  posting to the ledger on an Android emulator and iOS simulator.
- Maximum Dynamic Type and a complete VoiceOver flow were validated on iOS
  hardware: sign in, start a round, enter scores, settle, and post to the
  ledger.
- The same pass at maximum font size and with TalkBack was completed on an
  Android phone (November 2026), as was card entry with both screen readers.

## Known limits

- The active app uses locally persisted snapshots for backup and shared outing
  sync. It pushes after local changes and then pulls shared data, and does the same at
  once after joining or sharing an outing
  ([#568](https://github.com/jwh3times/PressGolf/issues/568)). There is no live
  feed: a phone isn't sent another golfer's score as it's entered. While Press is on
  screen and a shared outing isn't finished, it checks for new scores once a minute, so
  a phone that's only watching can be about a minute behind. Opened with no signal, it
  starts checking only once a sync gets through, after a change, joining or sharing an
  outing, or coming back to Press
  ([#564](https://github.com/jwh3times/PressGolf/issues/564)). The mutation
  queue and realtime transport exist in `src/sync/`, but are not connected to
  `AppStore` yet.
- Joining and row-level-security boundaries are automated, but a full round
  scored concurrently by multiple physical phones has not been field-tested.
- Any account can delete itself from Settings. A guest can leave, and the
  organiser keeps the scores they typed. An organiser can leave too: the day goes
  from the server, and each guest keeps a copy on their phone that no longer syncs.
  A guest's own rounds and outings on the organiser's group move to a copy of their
  own and keep syncing, on the same course, which stays in the course library, for
  anyone else in those outings too, though a third phone's unsent edits on that
  card are lost. Another phone still signed in to the deleted account says so in
  Settings and sends nothing more until it's signed out, keeping what it holds
  ([#486](https://github.com/jwh3times/PressGolf/issues/486)). Deletion
  has been checked in Jest, against a local stack and on the web build, not on a
  phone, and that other phone's case in Jest and against a local stack only
  ([#215](https://github.com/jwh3times/PressGolf/issues/215)). A guest's
  phone on an older build doesn't know to keep that copy to itself, and can be left
  with a sync error. So can a fresh install of a guest with a round of their own on
  a group someone else owns, after an organiser leaves an outing on that group,
  until the phone holding that round pushes it.
- Until a phone on this build has merged a shared card once, it has no record of
  what it last saw there. Its first sync can still send an old score over a newer
  one, and a score or junk claim cleared there while the app was closed comes back.
- Two phones on one account each keep what the other added or changed
  ([#531](https://github.com/jwh3times/PressGolf/issues/531)), but a phone catches up
  when Press starts, at sign-in, and on coming back to Press 15 minutes or more after it
  last did. While it stays open on screen, only a shared outing that isn't finished
  updates by itself ([#562](https://github.com/jwh3times/PressGolf/issues/562)). A sync
  that failed, as with no signal, is tried again at the next change or on coming back, or
  at the next of a shared outing's checks. Where both changed the same thing, the one that
  syncs last wins. **Update both phones
  before opening either:** one still on v1.6.0 or earlier deletes whatever it lacks from
  the account, and an updated phone then removes it too. The first sync after updating
  deletes nothing, but where the two phones differ the one syncing keeps its own copy, so
  a round posted on the other can reopen once, and if each added a different player to the
  same round, one is dropped from it. This has been checked in Jest and against
  a local stack, and catching up on coming back in Jest only, not on two phones.
- Remote pruning after local deletion and adopting an existing season on a
  fresh physical device are covered by tests, not by a live-device pass.
- Searching the course library
  ([#383](https://github.com/jwh3times/PressGolf/issues/383)) needs signal and
  an account; the demo and a build with no server type their courses in, on the
  phone only. The list of the golfer's courses is kept on the phone, not with the
  account: a course added, with no round or hole note on it yet, isn't on it on
  another phone or after a reinstall, and one taken off it can still show there
  ([#398](https://github.com/jwh3times/PressGolf/issues/398)). That a new course
  has a location is checked by the phone, not the server, and picking it on a map
  works on phones only. A phone on an older build, erased or not yet
  holding a course its account added on another phone, still deletes that course
  from the library ([#514](https://github.com/jwh3times/PressGolf/issues/514)),
  and it goes back up from anyone else's phone holding it as their own.
  The search, adding and typing in a course have been checked in Jest and against
  a local stack, not on a phone. A round or outing a phone holds on a course the
  admin deletes before it first syncs stays on that phone and never syncs
  ([#382](https://github.com/jwh3times/PressGolf/issues/382)). A phone on an
  older build doesn't follow the admin's deletions and merges, and can be left
  with a sync error while it holds a removed course. Deleting and merging have
  been checked in Jest and against a local stack, not on a phone. Scanning a scorecard
  ([#385](https://github.com/jwh3times/PressGolf/issues/385)) needs signal, an
  account and a phone (the web build has none), allows each account 10 scans a
  day, and takes up to 4 photos of one card; the photos are read by Claude, from
  Anthropic, and not kept. It uses `expo-camera`, a native module, so an older
  development build has to be rebuilt for it
  ([development](docs/development.md#adding-or-updating-dependencies)). It has
  been checked in Jest, not with a phone's scanner. Changes to a course
  someone else added ([#381](https://github.com/jwh3times/PressGolf/issues/381))
  are held on the phone only until the app closes, need signal to send, and can't
  take a tee off it. Suggestions and the admin's review have been checked in Jest
  and against a local stack, not on a phone. Par and stroke index from
  OpenStreetMap ([#386](https://github.com/jwh3times/PressGolf/issues/386)) are
  there only where mappers tagged a hole's `par` and `handicap`, one of each per
  hole for whichever tee the golfer picks, and need signal like the rest of the
  import. They have been checked in Jest, not on a phone. Looking a course up
  online ([#387](https://github.com/jwh3times/PressGolf/issues/387)) is off,
  and not offered, until the server has a GolfCourseAPI.com key and its switch is
  turned on ([development](docs/development.md#the-online-course-lookup)). It
  needs signal and an account, sends GolfCourseAPI.com the name typed and the id
  of the course picked, from Press's server, and has no per-account daily
  limit. It has been checked in Jest and against a local stack with a fake
  GolfCourseAPI, not against the real one or on a phone.
  A round keeps the course version it started on, so a par or slope corrected
  mid-round reaches it only when its organiser moves it to the newest version from
  the Format tab, with every group of its outing still being played, or chooses a
  tee added since ([#379](https://github.com/jwh3times/PressGolf/issues/379)). A
  day can't move once one of its groups is posted, and pops stay as they were
  until recalculated. The course library and its versions have been checked in
  Jest and against a local stack, not on a phone.
- Web is a preview target. Native `Alert` confirmations do not provide the full
  workflow in a browser, and the native date picker for a card's Played-on
  date does not render there, so a card entered on web is dated today.
- Yardage needs a course's greens: found on OpenStreetMap from the course
  editor, which covers about half of courses, placed on a map, or marked by
  standing on each. The map has no web version. An Android store build takes
  its Google Maps key from EAS (Expo Go needs none), and hasn't yet been
  checked on an Android phone.
  Importing them, with the course's bunkers, water and fairways for the hole
  map ([#125](https://github.com/jwh3times/PressGolf/issues/125)), sends
  the course name to OpenStreetMap's public services. It has
  been tested in Jest and on the web build, not on a phone on a course. Web
  cannot mark a green, because marking confirms through a native alert.
- The hole map has been checked in Jest and in the web build on Torrey Pines
  South's real map, not yet on a phone. It is drawn from the saved map, so it
  works without signal; its satellite switch, on phones only, needs signal.
  An organiser's hole notes reach a guest's phone with the day, at its next sync
  ([#380](https://github.com/jwh3times/PressGolf/issues/380)); that has been
  checked in Jest and against a local stack, not on a phone.
- The bag (Settings → My bag) is typed in by hand, and a club's tracked carry
  changes it only when **Use** is pressed. Checked on an iPhone, except at the
  largest text size and on a second device.
- Marking the ball ([#295](https://github.com/jwh3times/PressGolf/issues/295))
  is checked in Jest, and its sync with the account
  ([#296](https://github.com/jwh3times/PressGolf/issues/296)) against a local
  Supabase stack, but not yet on a phone on a course
  ([#301](https://github.com/jwh3times/PressGolf/issues/301)).
- A club's tracked carry ([#297](https://github.com/jwh3times/PressGolf/issues/297)),
  its list of tracked shots
  ([#298](https://github.com/jwh3times/PressGolf/issues/298)) and its measured
  spread ([#299](https://github.com/jwh3times/PressGolf/issues/299)) are checked in
  Jest, not yet on a phone
  ([#301](https://github.com/jwh3times/PressGolf/issues/301)). GPS can't tell
  roll from carry, so the tracked carry takes off the shot model's estimated
  roll, and the counting rules are judgement calls, not published figures
  ([architecture](docs/architecture.md#local-data-and-demo-isolation)).
- Club suggestions ([#146](https://github.com/jwh3times/PressGolf/issues/146))
  rest on published shot patterns by usual score, the bag's typed carries and
  the course map; from ten counting tracked shots, a club's carries spread as
  its own have ([#299](https://github.com/jwh3times/PressGolf/issues/299)).
  Trees, wind, slope and pin positions aren't known, and roll after landing is
  an estimate. They have been checked in Jest and on the web
  build, not yet on a phone on a course.
- How each hole plays ([#136](https://github.com/jwh3times/PressGolf/issues/136))
  is only as good as the course's map: a side is called clear only where
  something nearby is mapped, and the course edge counts as likely out of
  bounds until the owner draws lines. The tournament-round choice stays on the
  phone that made it. Out-of-bounds lines are drawn on the satellite map, on a
  phone only. Checked in Jest and the web build, not yet on a phone.
- Handicap indexes are typed in by hand. Keeping them in step with GHIN is
  tracked in [issue #44](https://github.com/jwh3times/PressGolf/issues/44).
- Themes: dark (the default, made for daylight), light, and a high-contrast
  version of each, with a choice of four accents (Settings → Appearance). The
  splash screen stays dark whichever is chosen. Checked on an iPhone; not yet
  on Android.

Track planned work and additional limitations in the
[issue tracker](https://github.com/jwh3times/PressGolf/issues).

## License

MIT — see [LICENSE](LICENSE).
