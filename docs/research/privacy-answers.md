# What Press's privacy answers have to say

Research for [#152](https://github.com/jwh3times/PressGolf/issues/152), read from the code at
`2c0be86` (main, 2026-10-17) and from each provider's own documentation, fetched 2026-10-17.
These are draft answers. Every judgement call is marked **JC**, and the store forms are filled
in by the developer, not by this note.

## Headline

- Press sends data to four places: the project's Supabase (account and everything typed in), the
  OpenStreetMap servers (course-name searches and course-map downloads), the map SDK (Apple Maps
  on iOS, Google Maps on Android), and nothing else. There are no ads, no analytics, no crash
  reporter and no purchases. `package.json` has no such dependency, `expo-updates` is not
  installed, and the lockfile has no `expo-updates`, `expo-insights`, Sentry or Firebase.
- Everything stored on the server is linked to the account. None of it is used for tracking.
- A precise location does leave the phone. When a user marks a green by standing on it, that GPS
  fix is saved as the green's middle (`source = 'marked'`) and synced to Supabase.
- Names and handicaps of other people that the user types in are synced to the account, and
  guests of a shared outing can see the ones in that outing's field.
- Account deletion doesn't exist yet. Both stores require it: Apple in the app, Google in the app
  and on the web. Signing out clears only this phone's session.

## 1. Data inventory

"Synced" means upserted to Supabase while signed in with demo data off
(`syncEnabled = state.ready && !state.demoMode && auth.status === 'signed-in'`,
`src/store/AppStore.tsx`). When the build has a server configured, signing in is required
(`src/auth/AuthGate.tsx`), so syncing is the normal case, not an opt-in. Data typed in before
signing in goes up at the first sync (`reconcile`, `src/sync/remote.ts`).

| Data | Goes to | Why | Linked to account | Visible to other users | Kept | User can delete today |
|---|---|---|---|---|---|---|
| Email address and password | Supabase Auth (`signUp`/`signInWithPassword`, `src/sync/supabase.ts`). Email also kept on the phone under `press:auth:remembered-email` (`src/auth/AuthProvider.tsx`) | Sign-in, backup, sharing | Yes, it is the account | No | Until the account is deleted, which no app path does | No. Sign-out is `scope: 'local'` and clears only the phone (`src/sync/supabase.ts`) |
| Supabase user ID (UUID) | Supabase: `owner_id` / `user_id` on every row (`supabase/migrations/20260921000000_initial_schema.sql`) | Ownership and access control | Yes | Outing members can read each other's `outing_members` rows (`"read your memberships"` policy) | As for the account | No |
| IP address, user agent, sign-in events | Supabase platform: auth audit log and API logs, captured automatically ([audit logs](https://supabase.com/docs/guides/auth/audit-logs)). Each request carries an `X-Client-Info` SDK header | Operating the service | Auth audit entries carry the user ID | No | Depends on the Supabase plan: 1 hour of auth audit logs and 1 day of API logs on Free, up to 28 days on Team ([pricing](https://supabase.com/pricing)). Also in `auth.audit_log_entries` unless that is switched off | No |
| Groups, rosters: player **names**, initials, colour, **handicap index** and when it was entered | Supabase `groups`, `players` (`…initial_schema.sql`, `20260929000000_handicaps.sql`) | Scoring, pops | Yes, owned by the user | Players in a shared outing's field, and that outing's group row, are readable by its members (`shared_player`, `shared_group`) | Until deleted | Remove a player (`src/app/roster.tsx`). A group can't be deleted in the UI (`deleteGroup` exists in the store, no screen calls it) |
| Rounds and cards: scores, pick-ups, junk, presses and **stake amounts** (cents), Wolf picks, games, sides, tee choices | Supabase `rounds`, `round_players`, `scores`, `junk`, `presses`, `wolf_picks`, `round_games`, `round_options`, `round_teams`, `round_pairings` | Scoring and settling | Yes | Rounds in a shared outing, and everything hanging off them, are readable by members. Members write scores and junk on the shared card, owned by the writer (`"guests score shared"`) | Until deleted | Delete a round (`src/app/history.tsx`). Local deletions are pruned from the server at the next sync (`pushSnapshot` prune, `src/sync/remote.ts`) |
| Outings: name, date, field, field games, join code, membership, and a guest's **display name** (their own player's name, sent on join, `src/app/join.tsx`) | Supabase `outings`, `outing_field*`, `outing_members` (`join_outing`) | Several groups playing one day | Yes | Members of that outing | Until deleted | No outing-delete or leave-outing in the UI. `outing_members` has no delete policy |
| Courses: name, tees, slope/rating, hole cards | Supabase `courses`, `tees`, `tee_holes` (`20260928000000_tee_sets.sql`) | Scoring | Yes | Members of an outing on that course | Until deleted | Delete a course (`src/app/courses.tsx`) |
| Greens: middle/front/back coordinates. A `marked` green is **the phone's precise GPS fix**, taken at 3 m or better while standing on it (`src/components/GreenYardage.tsx`, `src/hooks/useLiveLocation.ts`). Others are tapped on a map or imported from OSM | Supabase `course_greens` (`20261015000000_course_greens.sql`) | Distance to the green | Yes | Members of an outing on that course | Until deleted | Re-mark it, or delete the course |
| Course map: outlines, hole lines, out-of-bounds lines (OSM or drawn), hole notes (up to 280 characters of free text) | Supabase `course_features`, `course_hole_notes` (`20261015120000_course_features.sql`, `20261016120000_course_hole_notes.sql`) | Hole map, hazards, advice | Yes | Members of an outing on that course | Until deleted | Delete the course |
| Bag: club names and carries, usual score | Supabase `clubs`, `bag_settings` (`20261015180000_clubs.sql`, `20261017120000_bag_settings.sql`) | Club suggestions | Yes | No, there is no guest policy | Until deleted | Remove a club (`src/app/bag.tsx`) |
| Live location (foreground, when-in-use only; the permission text is in `app.json`) | Stays on the phone for yardage (`useLiveLocation`, which runs for 60 s per tap). The map's blue dot (`showsUserLocation` in `src/components/GreenMap.tsx`, `src/components/HoleSatellite.tsx`) is drawn by the map SDK | Distance to the green | — | No | Not stored, except as a marked green | — |
| Course-name search text | OSM Nominatim, `nominatim.openstreetmap.org/search` (`findCourses`, `src/osm/client.ts`), one request per tap, with a `PressGolf/1.0` User-Agent | Finding the course | No identifier is sent. The servers see the IP address | No | OSMF keeps network access data such as IP addresses "temporarily" ([OSMF privacy policy](https://osmfoundation.org/wiki/Privacy_Policy)) | — |
| The chosen course's OSM id (an Overpass query, not the user's location) | One of three public Overpass servers, tried in turn: `overpass-api.de` (FOSSGIS), `maps.mail.ru`, `overpass.private.coffee` (`OVERPASS_URLS`, `src/osm/client.ts`) | Downloading the course map | No identifier is sent. The servers see the IP address | No | Set by each operator. No published retention found ([Overpass API wiki](https://wiki.openstreetmap.org/wiki/Overpass_API)) | — |
| Map viewport and tile requests; on Android, SDK telemetry | Apple Maps (iOS) or Google Maps SDK for Android, through `react-native-maps` (`app.config.js`) | Satellite maps | See §2 | No | Set by Apple or Google | — |
| Local copy of all of the above, plus settings and theme | Phone only: AsyncStorage `press:live` / `press:demo`, `press:settings`, `press:theme` (`src/store/persistence.ts`, `src/config/flags.ts`) | Works offline | — | No | Until the app is uninstalled. Sign-out leaves rounds on the phone (`src/app/settings.tsx`) | Uninstall |

Not collected: contacts, photos, payment details, advertising IDs, device IDs. The per-install
`deviceId` (`src/sync/engine.ts`) belongs to the `mutations` log, and only tests use that log
today. No screen sends it, so the `mutations` table is empty in practice. Fonts are bundled
(`@expo-google-fonts/*`, `src/app/_layout.tsx`), not fetched. The only outbound links open
`openstreetmap.org/copyright`.

> **Amended 2026-11-09:** the live-location row is no longer the whole story.
> [#295](https://github.com/jwh3times/PressGolf/issues/295) stores a fix when the bag's owner
> marks their ball in a round: position, accuracy, time, round, hole and what was hit
> (`AppData.marks`, `src/store/AppStore.tsx`). The marks are saved on the phone only and are not
> synced, so nothing new leaves it. Deleting the round, or removing the club a mark names, deletes
> them. See `docs/architecture.md` § Local data and demo isolation.

> **Amended 2026-11-09, again:** [#296](https://github.com/jwh3times/PressGolf/issues/296) syncs
> those marks with the account, to an owner-only Supabase table (`marks`,
> `20261110033336_marks.sql`), so a ball mark is now the user's precise GPS fix leaving the phone.
> It isn't shared: there is no guest policy, so the people in a shared outing never see it, even
> on the organiser's round. It's deleted with the round, the club it names, or the account,
> including a guest's mark on someone else's round. Rechecked against the store answers below:
> **none change.** Precise Location is already declared as collected for App Functionality,
> linked to the account and optional. A ball mark takes away the judgement call in the
> Precise Location rows, since it describes only where the user stood. The iOS prompt now names
> marking a green and marking the ball (`app.json`, from #295), which answers the prompt question
> in the Maps terms row.

> **Amended 2026-11-27:** [#383](https://github.com/jwh3times/PressGolf/issues/383) adds two
> more ways a position leaves the phone. A signed-in course search sends the phone's position
> with the name to the server's `search_courses` (`src/sync/library.ts`), to sort the matches
> nearest first; the function stores nothing. The position is the phone's last known fix, or a
> balanced-accuracy one, rounded to two decimal places (about a kilometre) before it goes
> (`roughPosition`, `src/hooks/position.ts`). And a new course saved with **Use where I’m
> standing** stores the phone's fix, not rounded, as the course's location (`courses.lat`, `courses.lng`), which every signed-in account
> reads in the course library; a location picked on a map isn't the user's. Not rechecked against
> the store answers below: Precise Location is already declared as collected for App
> Functionality, linked to the account and optional, but the search's position is processed and
> not kept, and the iOS prompt now names both uses (`app.json`).

> **Amended 2026-11-27, again:** [#385](https://github.com/jwh3times/PressGolf/issues/385) sends
> **photos** off the phone, so the "Not collected: photos" line above and the "Photos" entry in
> the Apple table's last row no longer hold, and both store answers change. A signed-in golfer
> can scan a course's scorecard: the phone's own document scanner (VisionKit on iOS, the ML Kit
> scanner in Google Play services on Android, through `expo-camera`, `src/hooks/scanner.ts`)
> takes up to 4 photos of one card. The app reads them as base64, deletes them from the phone
> straight away, and sends them with the account's bearer token to Press's `read-scorecard` Edge
> Function (`src/sync/scorecard.ts`). The function passes them to Anthropic's API to be read by
> Claude, with no account details, and never stores or logs them; what it writes is a per-account
> count of the day's scans (`scorecard_scans`, which goes with the account), for the 10-a-day
> limit (`docs/architecture.md` § Reading a scorecard). What the golfer saves from the reading is
> an ordinary course, already declared. Anthropic deletes API inputs and outputs within 30 days by
> default ([data retention](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data),
> updated 2026-07-01, read 2026-11-27) and "may not train models on Customer Content"
> ([Commercial Terms](https://www.anthropic.com/legal/commercial-terms) § B, read 2026-11-27). The
> app shows a notice saying where the photos go before the first scan on a phone, and the
> privacy policy says it (`site/public/privacy/`, `#scorecards`).
>
> - **Apple.** Declare **User Content → Photos or Videos: collected**, purpose App
>   Functionality, not used for tracking. Apple's "collect" counts data "you and/or your
>   third-party partners" can access for longer than it takes to serve the request in real time,
>   and Anthropic can hold the photos up to 30 days ([App Privacy
>   Details](https://developer.apple.com/app-store/app-privacy-details/), read 2026-11-27). The
>   optional-disclosure exemption doesn't apply: it needs the user's name shown in the submission
>   form, which the scan doesn't. **Not Linked**, settled by the maintainer on 2026-11-27
>   ([#405](https://github.com/jwh3times/PressGolf/issues/405)). Neither Press nor Anthropic keeps
>   the photos with the account, and Anthropic receives no account details. The request carries
>   the account's token, which is counted against the account, but the server drops it before the
>   photos leave.
> - **Google Play.** Declare **Photos and videos → Photos: collected**, not shared (Anthropic
>   processes them on Press's behalf, a service provider), optional, purpose App functionality,
>   and **processed ephemerally: No**, settled by the maintainer on 2026-11-27 (#405). Play
>   counts anything transmitted off the phone, ephemeral or not, and "irrespective of whether data
>   is transmitted to you or a third-party server" ([Data safety](https://support.google.com/googleplay/android-developer/answer/10787469),
>   read 2026-11-27). Press's own handling is in memory only, but Anthropic's retention of up to
>   30 days doesn't meet Play's "ephemeral".
> - **The scan count** is a number of scans per account and day, kept with the account and used
>   only for the limit. **Declared**, settled by the maintainer on 2026-11-27 (#405). On Apple
>   it's **Usage Data → Product Interaction: collected**, Linked, App Functionality, which changes
>   the "Usage Data: No" in the Apple table below. On Play it adds App functionality to the
>   **App activity → App interactions** row already there for the Maps SDK; Press's count isn't
>   shared.
> - **The camera** is not a data type on either form. On iOS the purpose string is
>   `cameraPermission` on the `expo-camera` plugin in `app.json`, and there is no microphone
>   string; on Android `CAMERA` is declared and `RECORD_AUDIO` blocked
>   (`docs/development.md` § Android permissions). The privacy policy's "Not collected" line now
>   says "your photo library" rather than "photos".

> **Amended 2026-12-05:** [#380](https://github.com/jwh3times/PressGolf/issues/380) changes who
> reads a **hole note**, so the course-map row above no longer holds for notes. A note is its
> author's, not the course's: any signed-in golfer writes their own on any course, and it is read
> by its author and by the guests of an outing its author organises on that course, nobody else
> (`20261205120000_hole_notes_stay_with_their_author.sql`). It is deleted when its author deletes
> it or deletes their account; deleting a course on the phone doesn't delete the library's.
> Nothing new is collected, so neither store answer changes.

> **Amended 2026-12-22:** the last row of the table above and the Retention row in §4 give
> uninstalling as the only way to delete the local copy. It isn't, and wasn't when this was
> written. The phone's own data stays until the app is uninstalled or the data is erased in the
> app, which can be done three ways, each clearing the live dataset, `press:live` (`clearDataset`,
> `src/store/persistence.ts`):
>
> - Settings' **Erase my data**, shown while demo data is off (`src/app/settings.tsx`), which
>   predates this note. With sync on, the next push also deletes the account's own rows from the
>   server, since the phone no longer holds them (`deletions`, `src/sync/diff.ts`): groups, rounds,
>   outings, bag, ball marks and hole notes. It also deletes the courses the account added to the
>   course library, which is a bug ([#514](https://github.com/jwh3times/PressGolf/issues/514)). A
>   phone that hasn't synced since the app was opened sends no such push, and takes the account's
>   copy back when it next syncs.
> - The sign-in screen's **Erase this phone's data**, once signed out
>   ([#485](https://github.com/jwh3times/PressGolf/issues/485), `src/components/EraseThisPhone.tsx`).
>   It leaves the server's copy alone.
> - Deleting the account from that phone (`docs/architecture.md` § Deleting an account).
>
> The demo data and the theme stay with all three. Nothing new is collected, so neither store
> answer changes.

> **Amended 2026-12-22, again:** later changes have overtaken these parts of the Headline, the
> table above, §3b, §4 and the open judgement calls:
>
> - **Account deletion exists** ([#206](https://github.com/jwh3times/PressGolf/issues/206)).
>   Settings' **Delete account** (`src/app/delete-account.tsx`) deletes the account and what it
>   owns from the server at once, through the `delete-account` Edge Function, and
>   `pressgolf.cc/delete-account/` gives that path and an email request. Courses the account added
>   stay in the course library without its ID, and scores it typed on someone else's card stay with
>   that card's owner. This is the deletion path §3b waits for before "Users can request deletion"
>   can be Yes, and it answers open call 6. The app still has no control to delete a group or an
>   outing, or to leave one.
> - **The policy, terms and contact addresses exist**
>   ([#158](https://github.com/jwh3times/PressGolf/issues/158)), on `pressgolf.cc` (`site/public/`).
>   Settings and the sign-in screen link to the policy and the support page
>   (`src/components/SiteLinks.tsx`); `app.json` still sets no `privacyPolicy`. The policy covers
>   other people's names, and gives the retention: account data for as long as the account exists,
>   server backups and service logs for 7 days at most.
> - **Courses are everyone's** ([#378](https://github.com/jwh3times/PressGolf/issues/378)). Every
>   signed-in account can read a course's tees, card, greens and map, not only an outing's members.
>   Signed in, a golfer takes a course off their list, which leaves it in the library
>   (`src/app/courses.tsx`). A change suggested to someone else's course is stored with the
>   suggester's account ID, readable by them and the admin (`course_suggestions`).
> - **There are more recipients.** Resend sends the account emails, and Cloudflare serves the
>   password-reset and email-confirmation pages. GolfCourseAPI.com gets a course name, or the ID of
>   the course picked, from Press's server and with no account details, while the online lookup is
>   switched on (`supabase/functions/course-lookup/`,
>   [#387](https://github.com/jwh3times/PressGolf/issues/387)). **JC**, still open: whether the
>   lookup, or the server's own course search, changes either store's search-history answer.
> - **Open calls 1 to 5 are settled** as drafted (#158, 2026-10-20). The Maps SDK's collection is
>   Shared on Play, with the purpose Analytics.

> **Amended 2026-12-22, a third time:** the bug the first of today's amendments names is fixed
> ([#514](https://github.com/jwh3times/PressGolf/issues/514)). **Erase my data** no longer deletes
> the courses the account added: a push leaves alone any course the phone doesn't hold
> (`deletions`, `src/sync/diff.ts`), so they stay in the course library, as they do when the
> account is deleted. A build from before the fix still deletes them. What else the erase deletes
> from the server, and when, is as that amendment says, and the privacy policy now says it too.
> Neither store answer changes.

> **Amended 2026-12-24:** the table above and the Deletion row in §4 give removing a player as a
> way to delete them from the server. That is only partly so, and the privacy and
> account-deletion pages now say what stays
> ([#521](https://github.com/jwh3times/PressGolf/issues/521)):
>
> - **A removed player** (`removePlayer`, `src/store/AppStore.tsx`) leaves the group, so the
>   next sync deletes their `players` row: name, initials, colour and handicap. A round still being
>   played drops their scores and pops but keeps their junk. Rounds already posted or abandoned
>   keep all three, under the player's ID. If the player was the user, an outing joined
>   by code keeps the name sent on joining (`outing_members.display_name`).
> - **Hole notes on a course taken off the list** stay with their author's account, since the
>   course stays on the phone with them (`removeFromMyCourses`, `src/store/AppStore.tsx`).
>   Clearing the note, **Erase my data** (as the first 2026-12-22 amendment describes) or deleting
>   the account deletes them.
>
> What the app deletes is unchanged and nothing new is collected, so neither store answer changes.

> **Amended 2026-12-26:** a deletion no longer always reaches the server at the next sync when an
> account is on more than one phone ([#531](https://github.com/jwh3times/PressGolf/issues/531),
> `mergeSynced` in `src/sync/merge-synced.ts`). A round, club, player, hole note or mark deleted on
> one phone is kept if another changed or used it since the two were last in step; deleting it
> again removes it. The privacy and account-deletion pages now say so. The phone's local copy also
> holds a record of what the account had at the last sync (`src/sync/last-synced.ts`), which each
> of the erases above clears with the rest. Nothing new is collected, so neither store answer
> changes.

## 2. What the third-party SDKs and services collect themselves

| Party | What it says it collects | Role | Source |
|---|---|---|---|
| Google Maps SDK for Android | Always: OS version and device make, model and form factor; SDK version; an "Internal Usage Attribution Identifier"; stack traces and crash metrics; IP address; "a Maps SDK-specific pseudonymous identifier" for counting daily users. When the camera APIs are used (they are: `setCamera`, `fitToCoordinates`, `animateToRegion` in `src/components/HoleSatellite.tsx` and `GreenMap.tsx`), pan and zoom events. Purpose: "maintain and improve Google services". The developer is "solely responsible" for the Data safety answers | Google is an independent controller under the Controller-Controller Data Protection Terms (Terms §4.4(b)). It receives "search terms, IP addresses, and latitude/longitude coordinates" (§4.4(a)) | [Play data disclosure](https://developers.google.com/maps/documentation/android-sdk/play-data-disclosure) (updated 2026-10-15); [Maps Platform Terms](https://cloud.google.com/maps-platform/terms) |
| Apple MapKit | Apple Maps uses a rotating identifier "not tied to your Apple Account" and fuzzes precise locations within 24 hours. The developer is "not responsible for disclosing data collected by Apple" | Apple | [App Privacy Details](https://developer.apple.com/app-store/app-privacy-details/); [Apple Maps privacy](https://www.apple.com/legal/privacy/data/en/apple-maps/) |
| Supabase (supabase-js 2.117) | No client telemetry: the installed source sends requests only to the project URL, and OpenTelemetry headers are opt-in, "disabled by default". The server keeps the auth user record (email, created and last-sign-in times), and auth audit entries with IP address and user agent | Processor ("primarily as a processor"), with a DPA. Data is stored in the region chosen for the project | `node_modules/@supabase`; [SupabaseClientOptions](https://jsr.io/@supabase/supabase-js@2.108.2/doc/~/SupabaseClientOptions); [users](https://supabase.com/docs/guides/auth/users); [privacy](https://supabase.com/privacy); [DPA](https://supabase.com/legal/customer-resources/data-processing-addendum); [regions](https://supabase.com/docs/guides/platform/regions) |
| OSM Nominatim (OSMF) | Network access data such as IP addresses, kept temporarily. Queries may be analysed to find missing addresses. Hosted in the UK and the Netherlands. The usage policy says "do not submit personal data" | Independent third party | [Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/); [OSMF privacy](https://osmfoundation.org/wiki/Privacy_Policy) |
| Overpass servers | No privacy statement on the wiki or on overpass-api.de. The other two instances are run by other operators | Independent third parties | [Overpass API wiki](https://wiki.openstreetmap.org/wiki/Overpass_API) |
| Expo | Nothing at runtime today: no `expo-updates` (the `channel` entries in `eas.json` have no effect without it). If EAS Update is added, each update check sends the OS, project and runtime IDs, a random `EAS-Client-ID`, and the last fatal launch error (`Expo-Fatal-Error`), and Expo sees the IP address | Service provider | [Expo privacy explained](https://expo.dev/privacy-explained); [expo-updates spec](https://docs.expo.dev/technical-specs/expo-updates-1/); [FileDownloader.kt (SDK 57)](https://raw.githubusercontent.com/expo/expo/sdk-57/packages/expo-updates/android/src/main/java/expo/modules/updates/loader/FileDownloader.kt) |

## 3a. Draft Apple App Privacy label

Definitions are from [App Privacy Details](https://developer.apple.com/app-store/app-privacy-details/).
"Collect" means sent off the phone and kept longer than it takes to serve the request. Data
processed only on the phone is not collected, and data Apple collects is not the developer's to
declare.

**Tracking: No.** Press links nothing with third-party data for advertising and shares nothing
with data brokers.

| Data type | Collected | Linked | Purpose | Notes |
|---|---|---|---|---|
| Contact Info → Email Address | Yes | Yes | App Functionality | The account |
| Contact Info → Name | Yes | Yes | App Functionality | **JC**: player names are mostly *other* people's, and a guest's display name is their own. Declaring Name is the safe reading |
| Location → Precise Location | Yes | Yes | App Functionality | **JC**: only a *marked* green stores the fix, and it describes the green, but it is where the user stood, and it is synced. Live yardage stays on the phone. Leaving it out would be defensible only if marking by GPS were removed |
| User Content → Other User Content | Yes | Yes | App Functionality | Scores, courses, greens tapped on a map, course features, hole notes, bag |
| Identifiers → User ID | Yes | Yes | App Functionality | The Supabase account UUID |
| Search History | **JC**: No | — | — | The course name goes to Nominatim, which Press doesn't control and has no partnership with, and serves the request in real time. OSMF keeps IP addresses briefly and may analyse queries. If you want to be conservative: Yes, Not Linked, App Functionality |
| Health & Fitness → Fitness | **JC**: No | — | — | A handicap index is golf performance, not exercise data in Apple's sense. Some golf apps do declare it |
| Financial Info → Other Financial Info | **JC**: No | — | — | Stakes and settlements are amounts in a side game between friends, not the user's finances. Declare them under Other User Content |
| Diagnostics, Usage Data, Device ID, Purchases, Contacts, Photos, Browsing | No | — | — | No crash reporter or analytics. MapKit is Apple's |

The optional-disclosure exemption doesn't apply to any of these. They are part of the app's main
function, and location is collected after a permission prompt.

## 3b. Draft Google Play Data safety form

Definitions are from [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469).
"Collected" means sent off the phone, to you or to any third-party server, and that includes SDK
code such as the Maps SDK. "Shared" means transferred to a third party. Transfers to a service
provider (Supabase) and transfers the user starts and expects are not sharing.

**Security section**
- Collects or shares data: **Yes**.
- Encrypted in transit: **Yes**. The Supabase URL, Nominatim, Overpass and the Maps SDK all use
  HTTPS (`src/osm/client.ts`). Confirm the production `EXPO_PUBLIC_SUPABASE_URL` is `https`.
- Users can request deletion: **only once a deletion path exists** (§4). Until then the answer
  is No.
- Account creation: the form asks for the in-app deletion path and a web deletion URL
  ([account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111)).

| Data type | Collected | Shared | Required or optional | Purposes | Notes |
|---|---|---|---|---|---|
| Personal info → Email address | Yes | No | Required | Account management, App functionality | |
| Personal info → Name | Yes | No | Optional | App functionality | **JC**, as on Apple |
| Personal info → User IDs | Yes | No | Required | Account management, App functionality | |
| Location → Precise | Yes | **JC**: No | Optional | App functionality | A marked green goes to Supabase, a service provider. Google's terms say the Maps SDK receives coordinates, which Google keeps as controller. Treating that as sharing is the conservative answer |
| Location → Approximate | **JC**: No | — | — | — | Only implied by the IP address the Maps SDK sends. Its disclosure page doesn't list location |
| App activity → Other user-generated content | Yes | No | Required (a signed-in user's cards always sync) | App functionality | Scores, courses, notes, bag, stakes |
| App activity → In-app search history | **JC**: Yes | No (the user starts it and expects it) | Optional | App functionality | Course names sent to Nominatim. Collection on Play covers third-party servers, and OSMF's logs are not purely in memory |
| App activity → App interactions | **JC**: Yes | **JC** | Required on Android | Analytics (Google's) | The Maps SDK's pan and zoom events. Its purpose is "maintain and improve Google services" |
| App info and performance → Crash logs, Diagnostics | Yes (Maps SDK) | **JC** | Required on Android | Analytics | The Maps SDK's stack traces, crash metrics and device metadata. Press itself collects none |
| Device or other IDs | Yes (Maps SDK) | **JC** | Required on Android | Analytics | The SDK's pseudonymous identifier |
| Financial info, Health and fitness | **JC**: No | — | — | — | As on Apple |

**JC on Maps SDK "shared":** Google acts as an independent controller (Terms §4.4(b)), so it is
not a service provider. It still collects through SDK code in the app, and Google's page leaves
the answer to the developer. The conservative answer is to mark the Maps SDK rows Shared, with
purpose Analytics. Check Google's disclosure page again on each `react-native-maps` update.

## 4. What the privacy policy must state

| Topic | What to say | Where the app has no answer yet |
|---|---|---|
| Who and how to reach them | The developer's name and a contact email ([5.1.1(i)](https://developer.apple.com/app-store/review/guidelines/), Play's privacy policy field) | No policy URL or contact address exists, and no `privacyPolicy` is set in `app.json` |
| What is collected | The table in §1: account email, user ID, names and handicaps of the players the user enters, scores and stakes, courses, greens (including GPS-marked ones), maps, notes, bag; service logs including IP addresses | — |
| Other people's data | Users type in other players' names and handicaps. Members of a shared outing see the field's names, scores and the course | Nothing tells users this, and there is no way for a named non-user to ask for removal other than contacting the developer |
| Location | Foreground only, on request. Used on the phone for distances. Saved only when the user marks a green, and then synced and visible to outing members on that course. Required by Maps Terms §4.4(c)(iii): tell users in advance, and obtain "express, prior, revocable consent" | The permission prompt says only "distance to the green". It doesn't mention marking (`app.json`). **JC**: whether to say so in the prompt or before marking |
| Purposes | Running the app: sign-in, backup across devices, shared outings, maps. No ads, analytics, tracking or sale | — |
| Third parties | Supabase (hosting, processor, region to name); OpenStreetMap Foundation (Nominatim) and the Overpass operators (course searches); Google (Maps on Android); Apple (Maps on iOS). Maps Terms §3.2.2(a)(i) requires the terms to say the app includes Google Maps and is subject to the [Google Maps Additional Terms](https://maps.google.com/help/terms_maps/) and the [Google Privacy Policy](https://policies.google.com/privacy) | No terms of service exist |
| Retention | Account data is kept until the user deletes it or the account. Service logs follow the Supabase plan. Local data is kept until uninstall | No retention period has been chosen, and nothing deletes inactive accounts. Play also wants retention stated on the deletion page |
| Deletion | How to delete rounds, courses, players and clubs (synced deletions remove them from the server), and how to delete the account and everything it owns | **No account deletion.** Apple requires it in the app ([5.1.1(v)](https://developer.apple.com/app-store/review/guidelines/), [offering account deletion](https://developer.apple.com/support/offering-account-deletion-in-your-app/)). Google requires an in-app path and a web page ([answer 13327111](https://support.google.com/googleplay/android-developer/answer/13327111)). Also missing: deleting a group or an outing, leaving an outing, and deciding what happens to a guest's scores in someone else's outing when either account is deleted |
| Security | Encrypted in transit. Access is limited to the owner and to members of an outing they joined | — |
| Children | Not aimed at children under 13, and no knowing collection from them. Pick the stores' age ratings to match. **JC**: whether stake amounts call for a higher age rating, which is an age-rating question rather than a privacy one | — |
| Region | US only. US state privacy laws (e.g. California's) may still ask for a "do not sell or share" statement. Press sells nothing, so the policy says that | **JC**: whether to name state-law rights explicitly |
| Changes | How users are told the policy has changed | — |

## Open judgement calls

1. Whether a GPS-marked green counts as the user's precise location. This draft says yes, on
   both stores.
2. Whether player names count as Name. This draft says yes.
3. Whether handicaps count as fitness data, and stakes as financial data. This draft says no to
   both and puts them under user content.
4. Whether course-name searches to Nominatim count as search history. This draft says no for
   Apple and yes for Play.
5. Whether the Maps SDK telemetry on Android counts as Shared, and with which purpose.
6. How account deletion will work: in the app, on a web page, what it removes (including a
   guest's scores on someone else's card), and how long it takes.
7. Whether to add expo-updates later, which would put Expo on both forms.
