# Changelog

Every notable change to Press is recorded here, in the form of
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). A change to the app, the support site,
the schema or the Edge Function adds its entries under `Unreleased`. A release, opened by the
Prepare release workflow, moves them into a dated section and sets `package.json` and `app.json`'s
`expo.version` to the new version; once it has merged and passed CI on `main`, CI tags
`v<version>`, publishes its GitHub Release and builds it for the stores (`docs/agents/releases.md`).

## [Unreleased]

### Changed

- Press now catches up with your account when you come back to it, not only when it starts. If
  it's been 15 minutes or more since it last did, rounds, scores and changes from your other
  phone appear, and shared outings refresh. If the last sync failed, it's tried again as soon as
  you're back. Nothing you've entered on this phone is undone, and there's nothing to tap (#562).
- A club's carry, a handicap index, and a tee's slope and rating change on screen when they change
  on your other phone, unless you're typing in the box. **New round** and **New outing** count only
  the ticked players still in the group, so a round can't start with nobody in it (#562).
- The app, account deletion, scorecard reading and course lookup now use supabase-js 2.121.0 (#530).
- Contributors using Codex can now review and trust the repository guard in `/hooks` to block
  risky commands and edits to generated files. The new `/deliver` skill stays off until the
  maintainer opts in.
- The support site at pressgolf.cc is now built with Vite and deployed with Cloudflare's `cf`
  command-line tool instead of Wrangler. Its pages are unchanged (#532).

### Fixed

- Opening Press with no signal no longer stops backup until the app restarts. Once the signal
  is back, the next change you make backs up everything on the phone, and brings down what your
  other phone added meanwhile (#561).
- A score entered on a shared outing's card while a sync was running could disappear from the
  phone without reaching the account. It's now kept and sent (#562).
- A phone in a shared outing no longer syncs non-stop while Press is open, which used battery and
  mobile data all through the round. Until the outing is finished, it checks for the other
  golfers' scores once a minute while Press is on screen, so a phone that's only watching can be
  about a minute behind (#564).
- On a shared outing's card, a phone no longer undoes what another golfer has just entered. The
  organiser's phone could put back a score seconds after someone corrected it, or a junk claim
  after it was taken off. The phone of a golfer who had just added a course could blank a new
  score for everyone (#567).
- Joining an outing with a code now brings it to the phone and opens it straight away. The screen
  used to say **No outing on** until something else made the phone sync, and even then the outing
  didn't open by itself. If it can't be fetched, the screen says so and offers **Try again**. After
  sharing an outing, the organiser's phone starts looking for the others' scores at once, not after
  its next change (#568).
- On Score, **Mark the green for suggestions** is easier to tap. The club suggestion button
  now meets Android's 48 dp minimum height (#541).

## [1.7.0] - 2026-12-27

### Added

- When a course changes while a round is being played on it, as when a stroke-index fix is
  approved mid-round, the Format tab says so, and the round's organiser can move it onto the
  course as it is now. The round then settles from the new card; pops stay as they were until
  recalculated. In an outing every group still playing moves together, so the day's pots read
  one card, and the tab says why when the day can't move. A guest sees which version the round
  plays. A posted round never moves, and the server refuses to change the version it was posted
  on (#379).
- Any golfer can leave a note of their own on each hole of any course in the library, not only
  on courses they added (#380).
- The admin keeps the course library clean from a new **Course library** screen in Settings
  (#382). Deleting a course is refused while any round or outing is on it. Merging two entries
  for the same real course moves every round, outing and hole note on one to the other, each
  round still settling from the tees it was played on, and its greens and map fill what the
  kept course hadn't placed. A golfer's phone swaps the removed course for the kept one at its
  next sync. A deleted course a round on that phone was still on stays there for the round,
  which no longer syncs.
- **Import from OpenStreetMap** now reads each mapped hole's par and stroke index too, for the
  tee you pick, and lists what would change before anything does (#386). A course you're typing
  in gets a **Fill par and stroke index from OpenStreetMap** button: the values it fills are
  marked as from OpenStreetMap until you check them, and a hole whose index the map gives to
  another hole is left blank for you to type. On a course already in the library nothing is
  overwritten: on one someone else added, the differences join the changes you send as one
  suggestion; on one you added, you can use them. A tag that's missing or out of range is left
  blank, never guessed.
- Press can look a course up on GolfCourseAPI.com (#387), switched off on the server until the
  maintainer goes live. While it's on, a search with no match in the library offers
  **Look it up online**. It lists that site's courses by the name you typed, each with its town,
  and the one you pick opens in the editor as a new course. That course has every tee, women's
  ones named as such, with slope, rating, par, stroke index and yards, each marked as from the
  online lookup until you check it. A value outside the scan's checks is left blank. Nothing
  reaches the library until you save. Only the name you typed, and then the course you picked, go
  to GolfCourseAPI.com, one lookup at a time. While it's off, the button isn't shown.
- The scorecard-reading service can now read the scores written by hand on a finished card (#462),
  the first step toward filling a card round from a photo (#255). It reads each row's name as
  written and its strokes by hole, and a score it can't trust (blank, crossed out, or not a
  possible score) is left out, never guessed. A total written on the card that doesn't match the
  holes is flagged for the golfer to check. It shares the 10 scans a day with the tee card scan.
  No screen asks it yet: **Scan scores** comes once the scan is measured on real handwritten
  cards.
- A round can be played by one player (#349): a **solo round**, for the yardages, club
  suggestions, marked shots and a kept score when nobody else is out. Pick just yourself on
  **New round**, live or for a finished card, from a group of any size, including a group of one;
  outings still need two or more. A solo round has no games and no pops: it opens straight on
  the card, Format keeps only the tees, the course version and the max-score rule, and the score
  screen shows each hole against par with no junk, no money and no net. **Settle** shows the
  card instead of the money (strokes, the score to par, holes played and each nine), the home
  screen's live round shows the score to par, and **History** shows the score. It posts like any
  round, adding a round played and nothing won or lost to the season ledger, and a tournament
  round works the same.
- A signed-out phone that still holds its own data can erase it from the sign-in screen (#485).
  **Erase this phone's data** shows only while the phone holds groups, courses, rounds, a bag or
  other data of its own, whether it was signed out from Settings or its account was deleted on
  another phone. It asks first, saying every group, course and round on the phone goes, including
  rounds that never reached the server, and that it can't be undone. Erasing leaves the demo data,
  the theme and the remembered sign-in email, and the next sign-in starts with only what the server
  holds for that account.

### Changed

- A phone still signed in to an account that was deleted on another phone now says so (#486).
  Settings shows **Account deleted**: nothing on this phone will be backed up, what's on it stays
  on it, and **Sign out** leads to the sign-in screen, which can then erase it. Before, it showed
  the server's refusal and said the rounds would go up when it could, which they never would. The
  phone stops trying to back up until it signs out, and nothing on it changes. Every other sync
  failure, no signal included, reads as it did.
- Hole notes are now each golfer's own, not part of the course everyone shares (#380). Only you,
  and the guests of an outing you organise on that course, read yours. A guest sees the
  organiser's notes on the hole map, under "From the organiser" and read only, above their own,
  and the course guide reads both. Nobody else playing the course sees either. A note the
  organiser wrote that a phone already holds from an earlier version is cleared once and comes
  back with the next sync, marked as the organiser's. Signing in on a new or erased phone brings
  back every note you've written, with its course, whoever added the course and whether or not
  you've played a round there (#525).
- Account deletion and scorecard reading moved to supabase-js 2.120.0 with the app (#429).
- The app, account deletion, scorecard reading and course lookup now use supabase-js 2.120.1 (#507).
- A maintainer's script measures how well the scorecard scan reads real cards (#403). It sends each
  card's photos through the same scan a golfer uses, as a test account, and scores what comes back
  against the card typed in by hand: right, blank and wrong, with every wrong value listed. Nothing
  in the app changes. The photos and their answers stay off the repository.
- That script now measures the reading of a finished card's handwritten scores too (#463), in the
  same run as course cards. For each finished card, and over them all, it reports how many of the
  boxes it filled are wrong and what share of the card's scores it filled, each against the bar
  **Scan scores** has to meet before it's built: at most 1 filled box in 100 wrong, and at least
  85% of the scores filled. Every wrong score is listed with its row and hole. Nothing in the app
  changes.
- The settlement property tests now run on fast-check 5 and wait for each check to finish, so a
  broken rule fails the test that names it. The app itself is unchanged (#509).

### Fixed

- Expo Doctor flagged five outdated packages on every pull request. The app and its test
  preset now use the patches required by Expo SDK 58.1.5.
- Creating an account when the server can't send the confirmation email now says so plainly
  (#476). When the server had sent all the emails it may that hour, the message said yours would
  "send shortly", though nothing waits to be sent; when the mail service refused it, the server's
  own "Error sending confirmation email" showed. Both now say the email wasn't sent, that nothing
  has changed, and to try again later: no account is kept, so **Create account** again is the way
  to retry. Sending the confirmation email again says the same when it's refused.
- Courses you added no longer disappear from the course library for everyone (#514). Backing up
  removed any of them that wasn't on the phone, so opening Press on a second phone could delete a
  course added on the first, and **Erase my data** in Settings deleted them all. If someone else
  had a round on the course, it lost its tees, hole cards, greens and map instead, and the phone's
  backup stopped with an error. Now a course stays in the library, whole, whatever the phone
  holds. **Erase my data** takes your courses off your list and says that they stay in Press.
- The privacy and account-deletion pages no longer say that deleting a course in the app removes it
  from the server (#515). Taking a course off your list leaves it in the course library for
  everyone, and both pages now say so.
- The privacy and account-deletion pages now say what stays on the server when you remove less than
  your account (#521). A player you remove leaves your group, with their handicap, but rounds
  already posted or abandoned keep their scores, pops and junk, and if the player was you, an
  outing you joined keeps the name you joined with. Taking a course off your list doesn't remove
  your hole notes on it: clearing them, **Erase my data** or deleting your account does. What the
  app deletes is unchanged. The privacy policy is effective 24 December 2026.
- Two phones signed in to one account now keep each other's rounds and changes (#531). Opening
  Press on a phone that was behind deleted from the account whatever that phone didn't have, so a
  round posted on one phone could be lost by opening the other. Now each phone remembers what it
  last synced and gets what the other added.
  - A change made on one phone stays. Where both changed the same thing, the phone that syncs last
    wins. Scores are compared box by box, so each phone can fill in different holes of one round.
  - Something deleted on one phone goes from both, even if it was deleted with no signal. If the
    other phone has changed or used it since, as by adding a score to that round, it's kept, and
    deleting it again removes it. The privacy and account-deletion pages say so, and the privacy
    policy is effective 26 December 2026.
  - **Update every phone on the account before opening Press on any of them.** One still on 1.6.0
    or earlier deletes what it lacks, as before. The first sync after updating deletes nothing,
    though a round posted on the other phone can show as live again, once.
  - A connection lost while a deletion or **Erase my data** is syncing no longer leaves a round on
    the account without its scores.

## [1.6.0] - 2026-11-28

### Changed

- A round now shows club suggestions and where to aim unless the phone makes it a **tournament
  round**, which replaces the practice round (#410). The switch is on New round, the hole map and
  the course guide. It's for any round under the Rules, a competition or one for your handicap,
  where Rule 4.3a doesn't allow a device to give that advice. Distances, hazards, hole notes and
  the bag show in every round, as before, and scores, games and money work the same either way.
  - Each new round starts the way the phone last left the switch. A phone's first round starts
    with it off. While it's off, New round reminds you that a round under the Rules needs it.
  - Turning it on takes effect at once. Turning it off in a round explains Rule 4.3a and its
    penalty first, and **Keep it a tournament round** backs out.
  - History tags a round "TOURNAMENT" when it was one from start to finish. The old "PRACTICE"
    tags are gone.
  - Updating keeps what a round still going showed: one that wasn't marked practice stays without
    advice, as a tournament round. The next new round starts with advice.
  - On a course with no greens mapped, the Score screen says "Mark the green for suggestions" in
    a round, where before it said so only in a practice round.
  - The terms of use say so, effective 27 November 2026, and the account-deletion page now names
    tournament rounds among what a phone erases.
- The search a new course's map starts with, and the first sync after signing in, are rewritten
  to pass oxlint 1.95.0's React checks, which no longer accept the comments that silenced them
  (#407). Both work as before.

### Fixed

- Setting a secret on the hosted project with `supabase secrets set` no longer also sends the
  local stack's switch for the scorecard reader's fake model (#402). The switch had sat in
  `supabase/config.toml`'s `[edge_runtime.secrets]`, which the command pushes with whatever it's
  given; it now lives in the gitignored `supabase/functions/.env`, which only the local stack
  reads. A new check fails if a push ever carries more than it was given. Scanning a scorecard in
  the app is unchanged: production never used the fake, which needs plain http.

## [1.5.0] - 2026-11-27

### Added

- Courses are shared in a course library. Every signed-in golfer can read every course: its
  tees, cards, ratings, greens and hole map. A round or outing can be played on a course someone
  else added. For now only whoever added a course can change it, and their change reaches every
  phone that holds the course the next time it syncs. Hole notes are still their writer's
  (#378).
- A round keeps the course it was played on. Correcting a par, stroke index, yards, slope or
  rating, or adding or removing a tee, makes a new version of the course. Rounds already
  started stay on the version they began with, so a posted round's result, its field pots and
  the season standings never change when its course does. Rounds started later play the new
  card. Picking a tee added after a round started moves that round, if it isn't posted yet, to
  the course as it is now (#377).
- Any signed-in golfer can improve a course someone else added. Edits made in the course editor
  collect as changes, which send together and need a connection. A gap filled (an empty slope,
  rating, location or green) or a tee added goes straight in. Changing a value someone already
  set becomes a suggestion for the admin. The editor shows each change and how it will be taken,
  and your suggestions as waiting, approved, or declined with the reason. The admin reviews them
  on a new Course suggestions screen in Settings. Approving applies a suggestion whole, and is
  refused if a value it changes has changed since. The course's creator still edits it directly.
  A course the server has changed, for example by an approval, reaches every phone on its newer
  version, the creator's included (#381).
- Adding a course starts with the course library, so nobody types in a course Press already has.
  Signed in, type part of its name on the Courses screen and Press lists the courses golfers
  have already set up: nearest first when location is allowed, by name when it isn't, each with
  its distance and tee names. **Add** puts one on your courses. A long press takes a course off
  your list, which leaves it in the library and on any round played there; for now the list is
  kept on the phone. Not there, or no signal? **Type it in** opens a new course in the course
  editor, marked as not saved: nothing of it reaches the library until you save it, and leaving
  saves nothing. A new course needs a location, from where you're standing or a pin on a map.
  Values a later source fills, such as a scorecard scan, will be marked until you check them.
  The demo, and a build with no server, add courses by hand as before. The privacy policy now
  says a course search sends a rough position, which isn't kept, and that a new course's
  location is shared in the library (#383).
- The server can read a photographed scorecard, ready for scanning one when creating a course
  (the app's side comes next). A new `read-scorecard` function takes one to 4 photos of one card
  and returns its tees: the hole count, and each tee's name, slope, rating, and yards, par and
  stroke index for every hole. Anything the card doesn't show, or that can't be right (a stroke
  index used twice on a tee, a slope of 160), comes back blank for the golfer to fill in, never
  guessed. Each account gets 10 scans a day. The photos are read and discarded, never kept
  (#384).
- A course the library doesn't have can be set up by scanning its scorecard. After a search,
  **Scan the scorecard** opens the phone's own document scanner for up to 4 photos of one card.
  What Press reads opens as a new course in the course editor, not saved yet, with every value
  it read marked until you check it and anything it couldn't read left blank. The course can't
  be saved with a tee unnamed, a par or stroke index blank, or one stroke index on two holes of a
  tee, and the hint under **Save the course** says what's left. Before the first scan on a phone, a notice
  says the photos go to Press's server and are read by Claude, from Anthropic, and that Press
  keeps no copy. Scans left today show once 3 or fewer remain. Over the limit, with no signal,
  or when the scanner won't open, Press says why, and **Type it in** is right below. Press
  deletes the photos from the phone as soon as it has them ready to send. The web app has no scan. On iPhone, Press now
  asks to use the camera when you first scan; on Android the scanner in Google Play services
  uses it. Press never uses the microphone. The privacy policy covers scorecard photos,
  Anthropic, and the scanner Android uses (#385).

### Changed

- This version starts the course library afresh. The server's courses, outings, rounds, scores
  and ball marks have been cleared once. A phone that syncs clears its own copy the first time
  it opens on this version, so the old ones aren't sent back. The account, groups, rosters and
  bag all stay. The demo, and a build with no server, keep their courses and rounds (#378).
- Deleting an account no longer deletes the courses it added. They stay in the course library
  for everyone, no longer marked as that account's, and its hole notes go with the account. A
  guest's own rounds on its group still move to a copy of the group, on the same course. The
  privacy policy and the account-deletion page say so (#378).

- On the Score screen's hole-by-hole view, the first tap on a blank score moves off par: **+**
  enters a bogey and **−** a birdie, where both used to enter par. Par is its own tap: a blank
  score shows the player's par, faded, between the buttons, and the line under their name says
  "tap 4 for par". **−** now gives the same tick as **+**, and so does the tap for par. A screen
  reader hears "Enter par, 4, for" the player, and **−** and **+** say where they start until a
  score is in. A player who picked up keeps the dash. The whole card's keypad is unchanged.
- The tests now hold that a screen reader hears an abandoned round's ABANDONED tag in its History
  row, right after the course name, and doesn't hear it on a live or completed round. The app
  itself is unchanged.

### Fixed

- The account-deletion service now runs the same supabase-js version as the app, 2.119.2, where
  it was still on 2.118.0. Dependabot moves only the app's copy, so a new check fails until the
  service's pinned copy moves with it, and fails on an import of it with no version. Deleting an
  account works as before (#363).

## [1.4.0] - 2026-11-10

### Added

- A club's name in the bag opens its **tracked shots**, newest first: the date, course and hole,
  how far each went and carried, and for one that doesn't count, why ("round still open", "no
  finish", "from sand", "from a penalty area", "GPS too rough", "under 40% of carry" or "older than
  the latest 20"). **Delete** takes one marked with the wrong club out of the list, after asking,
  and the club's tracked carry follows. Its mark stays as where the tracked shot before it
  finished, so that one keeps its length. A club with none says "No tracked shots yet".

### Changed

- Once ten of a club's tracked shots count, the club suggestions in a practice round, or looking a
  course over, spread that club's carries the way yours have gone, in place of the figure for your
  usual score. The Bag screen says how far: "Two in three within 4 yd." Which way your shots go,
  mishits, the rough and putting still follow your usual score. Only rounds that have closed
  count, so nothing you mark in the round you're playing changes a suggestion.

## [1.3.0] - 2026-11-10

### Added

- **Try the demo** on the sign-in screen opens Press with an example group, without an account.
  Nothing is sent to Press's server, and the phone reopens on the demo until you sign in. Settings
  shows **Sign in** in place of the account section. Switching **Demo data** off, **Join an outing
  by code** and **Share this outing** need an account, so each one takes you to sign in and the
  sign-in screen says why, out loud to a screen reader too. Signing in opens your own groups and
  rounds, and the demo stays on the phone.
- **Abandon round** closes a round without posting it to the season ledger. It sits under **Post to
  the season ledger** on Settle, and in History's prompt for a round that's still going. **Keep in
  History** keeps the round, marked ABANDONED and showing no money; it never counts in the season
  ledger, and **Reopen** brings it back. **Delete round** removes it after a second confirmation. A
  round in an outing, or a scorecard being typed in (which has **Discard card**), has no Abandon.
  On an older build, an abandoned round shows as finished.
- **Mark ball** in the Score screen's yardage card, in a live round, an outing or the demo, saves
  where your ball lies and what you're about to hit. It waits up to 20 seconds for a close GPS
  fix, keeping the closest it got and saying how rough it is when none is close. Then you pick a
  club from your bag, **Not a full swing** or **On the green**, and the card says "Marked: 7
  iron". A tap on that changes what was hit, or **Undo** removes the mark. Deleting a round
  deletes its marks, and removing a club from the bag deletes the marks that name it, after the Bag
  screen says how many tracked shots go. A scorecard being typed in has no Mark ball.
- Ball marks are backed up with your account, like your bag, and reach your other phones. Nobody
  else sees them, not even someone in the same outing. A phone with no marks of its own takes the
  account's when it first syncs, and one that has marks keeps its own. Marks made on an outing
  whose organiser has deleted their account stay on the phone with that day. **Delete account**
  deletes your marks too, including those on someone else's round.
- The Bag screen shows a club's **tracked carry** once five of your marked shots with it count:
  "Tracked 152 yd, from 7 tracked shots". A tracked shot runs from a full swing you marked to the
  next mark on the same hole. It counts once its round is posted or abandoned, if it was hit from
  the tee, fairway or rough, both GPS fixes were good to 10 m, and it went at least 40% of the
  club's carry, and only a club's latest 20 count. The tracked carry is the middle of their
  carries, after taking off the roll the club suggestions allow for where the ball stopped. **Use**
  copies it into the club's carry. Press never changes a carry on its own, and club suggestions
  use only the carry in your bag.

### Changed

- The iPhone's location prompt says Press also uses your location to save where your ball lies
  when you mark it. The privacy policy says what a ball mark keeps, and that it is backed up with
  your account and seen by nobody else. The account-deletion page lists ball marks among what goes.
- The support page's "Do I need an account?" answer points to **Try the demo**.

### Removed

- The Android app no longer declares the permissions to draw over other apps and to read and write
  shared storage. They came from Expo's default Android template, and Press uses neither. The
  advertising ID permission is blocked too, so a library can't add it: Press doesn't read it, as
  the Play Store's Data safety section says.

### Fixed

- **Delete account** no longer fails once Press's server holds a lot of rounds. Deleting an account
  that had organised an outing someone else joined took longer as everyone's scores added up, and
  past about 1.5 million score rows the server gave up and Press said it couldn't delete the
  account. It now takes a fraction of a second at that size.

## [1.2.0] - 2026-11-04

### Added

- **Forgot password?** on the sign-in screen. It emails a link to the address typed there, and
  Press answers the same way whether or not that address has an account. The link opens a page on
  pressgolf.cc, on any phone or computer, where you type the new password twice and press **Set
  password**. Then you sign in to Press with it. Every phone signed in to the account is signed
  out, with its scores kept, and an email says the password was changed. Links work for an hour
  and only once.

### Changed

- The link in the email that confirms a new account opens a page on pressgolf.cc, where **Confirm
  my email** confirms it; then you sign in to Press. It no longer tries to open the app, which many
  mail apps wouldn't do, and it works from a computer too. Opening either link does nothing until
  its button is pressed, so a mail scanner that opens it first doesn't use it up.
- The support page's "I can't sign in" answer starts with **Forgot password?**, and the privacy
  policy names Cloudflare, which runs those pages, and the reset and password-changed emails.

### Fixed

- Each group has its own round going. Switching groups in Settings shows that group's round on
  Home, Score, Settle and Format, or Start a round when it has none, instead of the other group's.
  The other group's round stays open, with its scores, and is back when you switch back. Finishing
  an outing closes only that day's rounds. A round left going before this update stays open for
  the group it belongs to.

## [1.1.1] - 2026-11-03

### Fixed

- The Android app opens again. Since the move to Expo SDK 58, an Android store or preview build
  closed as soon as it was launched, before showing a screen; iPhone builds were not affected.
- Switching groups in Settings during a round no longer breaks it. The round keeps its own players:
  Score's whole card no longer crashes, and Settle still settles it.

## [1.1.0] - 2026-11-03

### Changed

- Press runs on Expo SDK 58, with React Native 0.88 and React 19.3. The screens and what they do
  are unchanged, but this version needs a new store build: it can't reach installed copies over
  the air.

### Security

- Opening a link into the app no longer goes through a URL-decoding package with a published
  advisory against it.

## [1.0.0] - 2026-11-03

### Added

- The first release recorded here. `1.0.0` is the version the app has shipped to the stores under
  so far; the changes that built it are described in their pull requests, which predate this
  changelog.
