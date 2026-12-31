# Architecture and game rules

Press separates settlement rules, local persistence, server synchronization,
and React Native screens so the money math remains deterministic and testable.

```text
Expo Router screens
        │
        ▼
AppStore ───────────────► AsyncStorage (authoritative local dataset)
   │
   ├──► domain engine ──► settlement and season ledger
   │
   └──► useDataSync ────► Supabase snapshot tables and RLS
```

## Domain engine

`src/domain/` is plain TypeScript with no React dependency. The main entry
points accept ordinary data structures and return settlement data:

- `settleRound(round, course, roster)` settles a playing group's games.
- `settleOuting(...)` combines group settlements with field-wide pots.
- `season.ts` rebuilds standings from completed rounds; the ledger is not a
  stored running total.
- `ledger.ts` reduces balances to a small transfer set.

All money is integer cents. Splits preserve the original total, and odd cents
are distributed deterministically rather than lost to floating-point rounding.

## Formats

| Format | Settlement rule |
|---|---|
| Nassau | Front, back, and total for every pair; a press runs to the end of the nine where it started |
| Skins | Low net wins; ties carry; unresolved carry at the end is reported but not paid |
| Junk | Birdies, eagles, albatrosses, greenies, sandies, chip-ins, and polies |
| Stableford | Highest net points wins the pot; an unbroken tie pushes |
| Four-ball | Best ball of two in match play between configured sides |
| Wolf | Per-hole wolf side against the field, including lone-wolf handling |
| Vegas | Paired net scores form a number; the difference is multiplied by the stake. A net below 1 reads as a 1 |
| Match play | Head-to-head net match play; round robin or selected rivals |
| Stroke play | Lowest complete net total |

Pops continue above 18: a 20-handicap player gets one stroke on every hole and
a second on stroke-index holes 1 and 2. Negative pops are a plus handicap and
give strokes back from the easiest hole: −2 gives one back on stroke-index
holes 18 and 17.

### Courses and tees

A course has one or more tees. Each tee has a name, a slope and a course
rating (both optional until entered), and its own card: par, stroke index and
yards for every hole. Every tee on a course has the same number of holes.
Forward tees often play a hole at a different par or stroke index, which is why
the card belongs to the tee.

A round records its tee (`teeId`), and a player can play a different one
(`playerTees`). Anyone without a tee plays the round's tee, and a round without
one plays the course's first tee. New rounds and outings start on the tee the
group last played at that course.

<a id="course-versions"></a>**Course versions** (#377, `src/domain/course-version.ts`).
A course is one record everyone plays, so a round also records the version of its
course current when it started (`Round.courseVersion`). A change to anything that
scores a round (adding or removing a tee, or changing a tee's name, slope, rating or
tee card) archives the tees it replaces under the course's version and moves the course
to the next (`withScoringChange`, which every course edit in `AppStore` goes
through). The course keeps its archive in `Course.versions`, synced as
`course_versions` (one row a version, its tees in one jsonb column). `RoundContext`
and `playerTee` read a round's course through `asPlayed`, the course with its tees
at the round's version, so settlement, the season ledger and course handicaps see
the tees a round was played on, and a posted round never changes when its course
does, and an outing's field pots play the version its groups started on. Nothing
copies a course into a round. A round saved before versions, or one whose version
isn't on the phone, plays the course as it is. The course's own name, location,
greens and map change in place, as do the hole notes on it. Choosing a tee added since a round started
moves that round, if it hasn't been posted, to the course's current version
(`forTee`), with every change made since.

<a id="moving-a-round-to-the-newest-version"></a>**Moving a round to the newest version** (#379).
The Format tab tells the organiser of a round being played on an earlier version
that the course has changed, and offers to move it, as when a stroke-index fix is
approved mid-round. `toNewestVersion` moves the round, and every other group of its
outing still being played, since an outing's field pots read one version for the
whole day. It refuses when a group of the day was posted on an earlier version, or a
tee the day plays from has left the course, and the tab says which. Pops stay as
stored until the organiser recalculates them. Whose a round is comes from its row's
`owner_id` (`Round.organiser`, absent on a round of this account's own, as
`Course.createdBy` is), so a guest's
phone shows only which version the round plays. A posted or abandoned round never
moves, and the server refuses changing a posted round's `course_version`
(`posted_round_keeps_its_version`). Reopening one from History makes it a round being
played again, which can move.

<a id="suggestions"></a>**Changes to someone else's course** (#381). Only a course's
creator writes its rows. On anyone else's phone the course editor collects edits in
a draft (`courseDraft` in `AppStore`), not kept between launches, and sends it
whole: `courseChanges` (`src/domain/course-changes.ts`) turns the draft into the
change list the server's `edit_course` takes, each change with the value it
replaces. The server puts a filled gap (an empty slope, rating, location or green)
and an added tee straight in, and keeps the rest as one **suggestion** in
`course_suggestions`, for the admin (a row in `admins`) to approve whole with
`approve_suggestion` or decline with a reason. An approval whose old value no longer
holds is refused and keeps waiting, with the conflict. Suggestions are online only
(`src/sync/suggestions.ts`): they need signal to send, and the phone reads their
status back. They aren't in the snapshot. Anything the server changes moves the course
to a new version first, a rename included, and **the highest version wins**:
`mergeShared` takes the library's copy of a course whose version is newer, the
account's own included, and first contact takes the server's rows for its own courses
on a newer version before it pushes (`mergeSynced`). On a tie, `mergeShared` keeps the
phone's, and first contact compares each side's greens, map and names with what the
phone last synced. A green placed on someone else's course goes in the draft too, and so does a tee
added there, while a tee can't be removed from one. The server stores the versions the phone
makes, as it stores every id; it doesn't make them itself. Every change makes a
version, however small, since the phone can't know whether another account has a
round on the one it replaces.

`RoundContext.par(hole, playerId)` and `strokeIndex(hole, playerId)` read the
player's own tee. Pops allocation, the max score, Stableford, birdie detection,
Vegas's birdie flip and field pots all go through them, so players on different
tees are scored against their own card. Without a player, they read the round's
tee, which is what the hole header and the card grid show.

A tee that a saved round was played from cannot be deleted, and neither can a
course's last tee.

### Greens and yardage

A course can know where each hole's green is (`Course.greens`, synced as
`course_greens`). Greens belong to the course, not a tee, because every tee
plays to the same green. Each has a middle, and optionally a front and back,
which are always set as a pair. `source` records where the points came from:
`marked` standing on the green, placed on a `map`, or `osm` (OpenStreetMap).

On the Score screen's hole-by-hole view, `GreenYardage` shows the distance from
the phone to the green. GPS runs only when asked: a tap watches the position
for a minute (`useLiveLocation`, `LIVE_FOR_MS`), then stops and leaves the last
reading on screen until the next tap or a change of hole. The phone is also
the scorecard, so four hours of continuous GPS is not an option. Distances are
great-circle yards rounded to whole yards (`src/domain/geo.ts`), shown with the
fix's accuracy, because consumer GPS is good to a few metres and nothing finer
would be honest.

A hole with no green offers to mark it. Marking takes one fix at the best
accuracy available and refuses one worse than 15 m (`MARK_ACCURACY_M`), which
would put the middle on the fringe. Marking again replaces the hole's green and
keeps only the middle. The course owner's marks sync, and every signed-in account
reads them from the [course library](#the-course-library), as it reads the card.

The course editor's **Import from OpenStreetMap** (`src/app/greens.tsx`)
fills in the greens and the course map from OpenStreetMap, and offers its
[par and stroke index](#par-and-stroke-index-from-openstreetmap). About half of US courses are mapped well enough
(checked 2026-10-14: 85 of 194 in Oregon, 199 of 445 in North Carolina, had at
least nine numbered holes and nine greens). Two public OpenStreetMap services
are called, only when someone taps (`src/osm/client.ts`):

- **Nominatim** finds the course by name. When a name alone finds no golf
  course (it can match a road instead), it searches once more with "golf
  course" added, a second later, as the usage policy's one-request-a-second
  limit asks.
- **Overpass** returns the course's own outline and every hole line, green,
  bunker, penalty area, fairway, tee and pond inside it. The query ends
  `out geom`, not `out geom tags`: the tags form leaves out a relation's
  members, and a third of fairways worldwide are multipolygon relations. Its public servers are volunteer-run and often loaded
  (on 2026-10-15 overpass-api.de took 20–45 s for a one-node query, or gave an
  instant 502), so the import tries each server in `OVERPASS_URLS` in turn,
  two seconds apart, gives each a minute, and keeps going for two minutes
  before saying OpenStreetMap is busy. A 200 whose remark says the query was
  cut short counts as busy, not as a course with fewer greens. A 4xx stops at
  once. On the web the app sends no `User-Agent`: the browser names itself,
  and the header would make each request a cross-origin preflight that
  maps.mail.ru refuses.

`greensFromOsm` (`src/osm/greens.ts`) matches each hole's line, by its `ref`
number, to the green it ends in, or the nearest within 30 m. The middle is the
outline's centre; front and back are where the line of play, carried on through
the middle, crosses the outline. A hole two lines claim, as at a 27-hole club,
is left out rather than guessed. The import keeps greens marked on the course
and replaces an earlier import (`withImported`). OpenStreetMap's licence asks
for credit wherever its data shows, so the search screen says "© OpenStreetMap
contributors" and links to its copyright page, and a yardage read from an
imported green says "© OpenStreetMap", the short form its attribution
guidelines accept, as a link to the same page.

<a id="par-and-stroke-index-from-openstreetmap"></a>**Par and stroke index**
(#386). `teeCardFromOsm` (`src/osm/tee-card.ts`) reads them from the same
Overpass reply: a hole line's `par` tag (3 to 6) and its `handicap` tag, the
stroke index (1 to the hole count). A tag that is missing, not a whole number
or out of range leaves that value blank, and so does a hole two lines claim.
The map has one of each per hole, not per tee, so the import screen lists what
would change on the tee the golfer picks (`withTeeCard`,
`src/domain/course-draft.ts`), and says so when the map has none. It never
overwrites an existing course: on someone else's course **Suggest these
changes** adds the differences to the editor's unsent changes, sent as one
[suggestion](#suggestions), and on a course the golfer added **Use these
changes** applies them. On [a new course](#a-new-course) the import is the
editor's **Fill par and stroke index from OpenStreetMap**, and takes only these:
**Fill them in** puts them in the draft (`draftWithTeeCard`), each value marked
as from OpenStreetMap, and blanks a hole's stroke index that the map gave
another hole. Its greens and course map come once it's saved.

### Course map

A course can also carry a map for the hole map and distances to trouble
(#125): `Course.features`, synced as `course_features`, one row per feature,
its outline a jsonb array of `[lat, lng]` pairs. Kinds are `bunker`, `water`
(a yellow penalty area) and `lateralWater` (red), `fairway`, `green`, `tee`,
`courseEdge` (the mapped boundary, outside which is likely out of bounds),
`outOfBounds` (a line drawn in the app where the stakes are) and `holeLine`
(tee to green, carrying its hole number). Areas are rings stored without
repeating the first point; lines run in order.

`featuresFromOsm` (`src/osm/features.ts`) reads them from the same Overpass
reply as the greens: `golf=bunker`, `golf=water_hazard`,
`golf=lateral_water_hazard`, `golf=penalty_area`, untagged `natural=water`,
`golf=fairway`, `golf=green`, `golf=tee`, `golf=out_of_bounds`, `golf=hole` and
the course's `leisure=golf_course` outline. A multipolygon's outer rings are
joined from its member ways, each becoming its own feature; a ring that never
closes is dropped. Outlines are simplified to half a metre (`SIMPLIFY_M`),
harder if one would pass the database's 5,000 points, and rounded to six
decimal places: Torrey Pines South keeps 2,962 points, about 71 KB. Ids such as
`osm:way/123` are stable, and an import replaces the earlier one whole while
keeping anything drawn in the app (`withImportedFeatures`).

Measured 2026-10-15 across the 88 Oregon courses with at least nine holes and
greens mapped: 81% have at least nine bunkers, 87% at least nine fairways, 85%
a tagged water hazard, and 2% any `golf=out_of_bounds`. Out of bounds therefore
comes from the course edge and from lines the owner draws.

### Hole map

**Map of hole N** on the Score screen, and **View the hole map** in the course
editor, open `src/app/hole-map.tsx` for a course and hole, both carried in the
URL. On the Score screen a course with a map shows the hole itself under the
yardage (`HoleMapPreview`): the drawing, turned to play left to right across
the card, with no distances of its own, as one button that opens the full
map. A hole with only a green shows the button alone, and an unmapped hole
nothing. Both entries appear once a hole has a green or the course has a map. A course
whose greens were imported before the course map existed has no hazards, so
the hole map offers to import it again; greens marked on the course are kept. `holePlan` (`src/domain/hole-map.ts`) gathers the hole's line, its green,
everything within 60 m of the line (`CORRIDOR_M`), and the course's edge.
`HoleDiagram` draws them with `react-native-svg`, turned so the hole plays up
the screen, from the saved map alone: it needs no signal on the course, no map
provider and no API key, and it works on the web. The map's colours come from
the theme (`src/theme/course-colors.ts`).

Distances are from the phone when it is within 1 km of the hole
(`ON_HOLE_M`); from the Score screen GPS starts for a minute, as the yardage
card's does. Anywhere else they are from the tee, so a hole can be looked over
beforehand. The target is the next bend in the hole's line, as mappers draw
it through the landing area (`defaultTarget`), or the green. A lay-up button
measures to a point 100, 150 or 200 yards short of the green along the line
(`pointShort`), and a tap on the map measures to that point.

On a phone, a **Satellite** switch swaps the drawing for `HoleSatellite`:
`react-native-maps` imagery (Apple Maps on iOS, Google Maps on Android) with
the same target, yards and taps, and only the trouble outlined (bunkers,
water by stake colour, the course edge, out of bounds), since the picture
shows the grass. Apple's camera takes an altitude and Google's a zoom, and
neither documents how much ground a value shows, so the map first frames the
hole's corners north-up (`fitToCoordinates`), then `turnedCamera` turns it to
the hole's heading and comes in by the ratio of the two boxes, which scales
either value on any screen. It needs signal for the imagery, and an Android
store build needs the Google Maps key (see `docs/development.md`). The web has
no switch.

`hazardsBetween` lists each bunker and penalty area within 40 m of the line to
the target and short of 30 m past it, nearest first: its side, the yards to
its front and to its far end, and for one across the line, the carry.
`aroundGreen` adds those within 35 m of the green when the target is short of
it, and `edgesNear` says how close the course's edge or an out-of-bounds line
comes to the target. These are all distances between two points, which
Rule 4.3a allows a device to show during a round; nothing here suggests a
club.

For a course nobody has mapped and nobody is standing on, **Place greens on a
map** (`src/app/green-map.tsx`) shows a satellite map (`react-native-maps`:
Apple Maps on iOS, Google Maps on Android). Pick a hole and tap where its
green's middle is; placing a new middle moves on to the next hole. Front and
back can be placed once the middle is down, and any pin of the chosen hole can
be dragged (`placePoint`). The map opens over the course's greens, or where the
phone last was if location is already allowed, and the course name can be
searched (Nominatim) to move the map there. `react-native-maps` has no web
version, so `GreenMap.web.tsx` says to use the OpenStreetMap search instead.

### How each hole plays

`holeStrategy` (`src/domain/hole-strategy.ts`, #136) reads a mapped hole the
same way for everyone, from the course map alone, like a yardage book, which
is what lets the Rules of Golf allow it in a tournament round. It reads up to
three zones:

- **Around the green**: short, long, left and right, along the line of
  approach from the hole line's last bend. A bunker or penalty area within
  35 m of the middle (`GREENSIDE_M`) takes the side its nearest point is on;
  out of bounds counts within 55 m (`EDGE_NOTICE_M`).
- **The tee shot**, on par 4s and 5s: left, right and across the line, 180 to
  280 yards from the tee being played (`TEE_SHOT_YARDS`), stopping 40 yards
  short of the green. The map's line starts at the back of the tees, so the
  zone and every yard in it move forward by the longest tee's yards less the
  played tee's. Outside a round it reads from the course's first tee.
- **The second shot**, on par 5s: 80 to 200 yards short of the green
  (`SECOND_SHOT_YARDS`), in yards to the green, for laying up.

Each side is graded `worst` (an out-of-bounds line, or the course edge as
likely out of bounds), `bad` (water of either colour), `someTrouble`
(bunkers) or `clear`, with every cause and its yards. A zone with no hazard or
fairway mapped in it says `nothingMapped` rather than claim a side is clear,
and a hole with none at all has no strategy. Out-of-bounds lines count on the
holes they're limited to (`CourseFeature.holes`, every hole when missing), and
once the owner has drawn one that counts for a hole (`source: 'map'`), the
course edge stops counting there.

It shows as **How the hole plays** on the hole map, and in the **course
guide** (`src/app/course-guide.tsx`), which lists every hole with its drawing,
par, yards, one summary line per zone (`zoneSummary`), the golfer's note and any
from an organiser (`organiserNotesFor`).
Under the Score screen's preview, one line follows the shot the player faces
(`facingZone`): the tee shot until 100 yards from the tee, then on a par 5 the
second shot while 200 yards or more from the green, then the green. It never
steps back during a hole, so a jumpy fix can't flick it, and with no fix it
stays put. Position only picks which fixed reading to show, and it comes from
the yardage card: until the player taps for yardage on a hole, the line stays
on the tee shot.

**Where to aim** (`Aim`, `aimSentence`) comes from the grades: away from the
worse side, or the middle when both are alike, and around the green whether
long or short is the safer miss. That is line-of-play advice, which Rule 4.3a
doesn't allow from a device in a round played under the Rules. So it shows
when looking a course over outside a round, and in a round unless this phone
has made it a **tournament round** (#410, `AppData.tournament`, by round id).
The switch is on New round, the hole map and the course guide. Turning it on
needs no asking; turning it off in a round explains the Rule and its penalty
first. New round starts it as this phone last left it (`tournamentNext`), off
on a phone's first round, and shows a reminder under it while it's off.
`startRound` records New round's choice, setting `tournamentNext` only when
the golfer changed the switch there, and `setTournament` records a change in
the round and always sets it. Card entry has no switch. The choice is kept on
the phone and never synced, since each phone chooses for itself; `fromStart`
stays set while the round has been a tournament round from its start, for
History's "Tournament". It changes nothing about scores, games or money. Data
saved before #410 (storage version 3 or older) had practice marks instead: a
live round still going at the update keeps what it showed, and the next new
round shows advice (`tournamentFromPractice` in `src/store/persistence.ts`).

Any golfer can leave a **note** on each hole of any course (`Course.notes`, synced
as `course_hole_notes`): plain text up to 280 characters (`MAX_NOTE`), written on
the hole map and shown there and in the course guide, in any round, as a
yardage book would be. A note is its author's, not the course's (#380): the server
keys it by course, account and hole, and only its author writes it. The guests of an
outing its author organises on that course read it too (`organiser_shares_notes`),
and nobody else does. On the phone a note from someone else carries its author as
`by`. The hole map shows it read only, under "From the organiser", above the
golfer's own. `toRows` never sends it, and `mergeShared` keeps the golfer's own notes
as the phone has them while it takes an organiser's from the shared pull. Nothing
marked whose a note was before this (storage version 4 or older), so a syncing phone
drops, once, the notes it holds on courses someone else created: an organiser's came
from the shared pull, which brings them back marked, and one the golfer typed there
had never reached the server (`unmarkedNotesGo` in `src/store/persistence.ts`).

**Draw out of bounds**, on the course editor's satellite map
(`src/app/green-map.tsx`), draws a line along the stakes: taps add points,
points can be dragged, and a line can be limited to chosen holes, for internal
out of bounds. The side away from the hole is out. Saving makes a line the
owner's (`source: 'map'`): an imported line keeps its OpenStreetMap id, and a
later import leaves it as the owner left it (`withImportedFeatures`). Deleting
an imported line doesn't stick, since nothing records the deletion and the
next import brings it back; the editor says so, and limiting the line to a
hole it doesn't touch takes it out of play instead. The web
has no satellite map, so lines are drawn on a phone and read everywhere.

### The bag

**My bag** (Settings, `src/app/bag.tsx`) keeps how far the phone's owner
carries each club, in the air on a full swing, in whole yards (#125):
`AppData.clubs`, synced as `clubs`. A bag belongs to the account, not to a
group's player, because the same golfer plays in several groups; no outing
shares it, so the table has owner policies only. Its order is the bag's,
longest first, stored as each club's `position`. A club's id is stable so that
shots tracked later can name the club that hit them.

An empty bag starts from thirteen clubs with no carries (`starterBag`), and
named clubs go in where a bag holds them (`withClub`); any other name goes at
the end. A carry is 1–450 yards (`parseCarry`). A club typed as carrying
further than a longer club above it is flagged (`outOfOrder`), since that is
usually a slip; two clubs carrying the same is not.

A chart of your own distances, made before the round, is allowed in a round
played under the Rules (Rule 4.3a), so the bag is plain information and is
always on, in a tournament round too.

The bag also keeps how its owner usually scores (`AppData.usualScore`: the
70s, 80s, 90s or 100s or more), which sets how widely club suggestions spread
their shots (a club's measured spread replaces it for carry, see
[Club suggestions](#club-suggestions)). Until they choose, it is about 72 plus the handicap index of their
player in their first group, or a starting guess of the 90s (`usualScoreFor`).
It syncs as `bag_settings`, one owner-only row an account, keyed by its owner
and an `id` that is always `bag`, since the phone's rows carry no owner.

### Club suggestions

In a round that isn't a tournament round, or looking a course over outside a round, the app
suggests a club, where to aim and, when it is close, a second way to play the
shot (#146). `suggestShot` (`src/domain/club-suggestion.ts`) is pure: given
the course, the hole, where the shot is from (the tee when it isn't known),
the lie, the bag, the usual score, any clubs' measured spreads and a seed, it
returns the suggestion.

- **The shot pattern** (`src/domain/shot-model.ts`) follows Broadie and Ko
  (WSC 2009): direction error is normal, its standard deviation by usual score
  from Broadie's Golfmetrics paper (Science and Golf V, 2008, Table 1); the
  distance error is a share of the shot, fitted so the median leave from 125
  yards matches that paper's Table 2; and a share of mishits, from its awful
  shots a round (eq. 2), fly 40–80% of the carry. Rough and sand widen it.
- **A club's own spread** (#299): from 10 counting tracked shots, a club's
  spread of carry is its own, measured, in place of the usual score's, for
  its draws and the length of its shot-pattern oval (`spreads` in the
  suggestion input, by club id). It is the interquartile
  range of the counting shots' inferred carries ÷ 1.35, the standard deviation
  of a normal spread that one wild shot barely moves, as a share of their
  median (`spread` from `trackedShots`). The Bag screen shows it as "two in
  three within N yd" of the tracked carry. Direction, mishits, the rough and
  putting stay the usual score's: a mark says where the ball went, not where
  it was aimed. Rough and sand still widen a measured spread, since it is
  measured from the tee, fairway and rough alike. Only closed rounds' shots
  count, so nothing marked in the round being played changes a suggestion.
  The 10 is a judgement call from the #293 design session, not a published
  figure.
- **Each finish** is read from the map (out of bounds, water, sand, the green,
  fairway; anything else rough) and scored by strokes to hole out: Broadie's
  PGA Tour table (Interfaces 42(2), 2012, Table B.1) plus what a golfer of the
  usual score adds, from the published tee regressions, and putting through
  the paper's half-holed and two-putt distances. Out of bounds is stroke and
  distance; water is a penalty stroke and a drop back on the line, or beside
  where it crossed for red water.
- **Choosing**: every club with a carry, aimed at five points across the green,
  the fairway, or the line where neither is mapped, with the same 400 draws
  for each. The fewest expected strokes wins; among options within a tenth of
  a stroke, one that leaves a full swing next; and the middlemost of a club's
  aims that are level. A second option of another approach (going for the
  green against laying up, or the driver against less off the tee of a hole no
  club reaches) shows within a third of a stroke, and never as a lay-up to a
  part-swing.
- **Roll** after landing is a share of carry by kind of club: estimates.
  Tracked shots can't replace them: GPS measures where the ball stopped, and
  can't tell roll from carry, so a tracked carry takes these off instead.

The tests check the model against Broadie's figures: the median leave for each
group from 125 yards, and a 90s golfer's share of greens from 150 (about 35%).
A suggestion takes tens of milliseconds on a desktop; the per-shot code
indexes its pairs rather than destructuring them, which Babel compiles to a
helper call.

On screen (`src/components/ClubSuggestion.tsx`), the start point holds until
the player moves five yards, and the seed comes from the five-yard square, so
the same spot gives the same answer on every screen. A lie the player picks is
kept for that square, shared between the hole map and the Score screen. The
Score screen shows a line under the hole's summary; the hole map, a card, the
oval where about two in three shots finish, and "Plan from here" on a tapped
point; the course guide, the club off each hole's tee, worked out after the
first paint. Where a suggestion shows, its aim replaces the hole strategy's for
the shot it is for.

### Max score and pick-ups

A round carries a max-score rule in its options:

| Rule | Most a player can take on a hole |
|---|---|
| Off | No limit |
| Double bogey | Par + 2 |
| Net double bogey | Par + 2 + the pops received on that hole (the WHS rule) |

The card stores scores as written. `RoundContext.gross()` applies the cap when
the engine reads a score, so changing the rule or the pops re-settles
correctly. A pick-up is a flag on its box (`Round.pickups`, keyed
`${hole}:${playerId}`). With a max, a pick-up counts as the max and the hole
settles. With no max, it is treated like an empty box: the player sits out the
hole, and games that need every score wait.

A group's rule is its default: new rounds and outings copy it. After that,
each round's own copy governs. Changing the group default never rewrites a
settled round.

### Handicaps

A player can carry a WHS Handicap Index (`Player.handicapIndex`, with the date
it was entered). A plus index is stored negative and typed with its plus sign,
e.g. +1.4; a typed minus sign is read as plus too. `src/domain/handicap.ts` works pops out from it in the order the
2024 Rules of Handicapping set:

1. **Course handicap** from the player's own tee: Index × (Slope ÷ 113) +
   (Rating − Par). On a 9-hole tee the index is halved and rounded to the
   nearest tenth first (Rule 6.1b). An unrated tee counts as slope 113 and a
   rating equal to par.
2. **Playing handicap**: the allowance applied to the *unrounded* course
   handicap, then rounded once, .5 upwards (Rule 6.2a). A plus handicap
   therefore moves towards zero.
3. **Off the low man**, when that is the rule: everyone's playing handicap less
   the lowest. In an outing the low man is the lowest in the whole field.

How pops are taken is a strokes mode (`full` or `off_low`) and an allowance
(a percentage, one number for every game). They follow the max-score pattern:
the group sets a default, each new round and outing copies it, the Format tab
edits a round's copy, and an outing locks both for every group in it.

Pops are worked out once, when a round, a card or an outing starts (never for a
[solo round](#solo-rounds), which takes none). After that
the stepper overrides them, and **Recalculate from handicaps** works them out
again. A player with no index keeps the pops typed in, is flagged "no index",
and is left out when finding the low man. The round remembers the tee each
player's pops came from (`Round.handicapTees`). A later tee change never
recalculates by itself; the pops row says "tee changed · recalculate?"
instead. Whenever a player's pops differ from what their handicap now gives
(an override, or an index or rule changed since), the row says so, e.g.
"handicaps give 12 · recalculate?". Each pops row shows its working, e.g. "12.4 · Blue 128/71.2 → 15 · 3
off the low man".

Data saved before handicaps plays off the low man at 100%, as the Format tab
always said, and keeps its pops, so nothing already settled moves. Every demo
player carries an index. The Saturday Dogs' indexes work out to the demo
round's stored pops, and the demo outing's pops are worked out from the
society's indexes across the whole field, so neither asks for a recalculation.

### Card entry

A round's `entry` is `live` (scored hole by hole on the course) or `card`
(typed in afterwards from a finished paper card). A card round is dated the
day it was played: `startedAt` and `completedAt` are both the Played-on date.

A card starts with the same games as a live round and settles the same way.
Under the card grid, a Wolf row takes each hole's partner (or a lone wolf),
and a Presses section records who pressed whom from the hole under the
cursor. `addPress` runs every press, live or card, to the end of the nine it
started on, at the Nassau stake. Junk still pays birdies and eagles, which come
from the scores on the card. Greenies, sandies, chip-ins and polies are tapped
live, so they are not offered.

Saving a card with empty boxes can mark them as pick-ups. With no max score, a
pick-up sits out the hole, so the app warns that stroke play and Stableford
will undercount.

### Solo rounds

One picked player is enough to start a round, live or a card (#349); an outing
still needs two or more. A [solo round](../CONTEXT.md) is one player with no
outing (`isSolo` in `src/domain/solo.ts`); a group of one inside an outing is
not one. `makeRound` starts it with every game off, the store's `toggleGame`
refuses to turn one on, and `withHandicapPops` leaves its pops alone, so its
score is gross. New round goes straight to the Score screen, past Format, which
for a solo round offers no games, stakes, pops or max exposure, but keeps the
tees, the course version and the max-score rule. In place of money, Home's
round card, Settle and History show `cardSummary`: strokes and the score to par
over the holes played, and on Settle each nine too. It posts and abandons like
any round, and a posted one counts in the season ledger as a round played at
$0.

## Outings and field pots

An outing is one field divided into playing groups. Each group can choose its
own games while field skins and scats cover everyone who buys in.

Field games are buy-in pots rather than per-opponent bets:

| | Field skins | Scats |
|---|---|---|
| Winning score | Unique low score | Unique low score |
| Default basis | Net | Gross |
| Tied hole | No winner | Carries as the rabbit |
| Distribution | Pot split by skins won | Pot split into per-hole shares |

An outing has one max-score rule, set on the Field pots screen. Every group in
the outing follows it, and the Format tab shows it as locked, so field pots
compare like with like.

A field hole remains unresolved until every entrant has posted a score for that
hole, and under a max a pick-up counts as a posted score. Contributions are shown immediately, so standings can be temporarily
negative or fail to sum to zero while part of a pot is still unresolved.

Once the whole field is in, money still in a pot follows the pot's leftovers
rule:

- **Split among winners** (the default): the leftovers are shared between
  everyone who won a hole. If nobody won one, every buy-in is handed back. A
  refund goes in `FieldGameResult.refunds`, never in `payouts`, so it never
  reads as winnings.
- **Carry to next time:** the money stays in `unclaimedPot`, and the field's nets
  sum to minus that amount. The pot card shows it as still riding, and no
  transfer moves it: whoever runs the outing carries it forward by hand. This
  is the decided rule (#70); the domain has no organiser player to hand it to.

## Local data and demo isolation

`AppStore` writes the active dataset to AsyncStorage and renders from local
state. Each group has its own open round (#258): the dataset keeps the open
rounds as `openRoundIds`, at most one per group, and `store.round` is the one
whose `groupId` is the active group's (`store.group`). Switching groups in
Settings shows the new group's open round on Home, Score, Settle and Format, or
Start a round when it has none; the other group's round stays open for the
switch back. Starting or opening a round, from History or an outing, makes its
group the active one, and completing an outing closes only that day's rounds.
Open rounds are kept as round ids because a move notice can change a
group's id but never a round's. A dataset saved with the single phone-wide
`activeRoundId` from before keeps that round open, for its own group.

A round is `active` while it's played, and it ends in one of three ways.
**Post to the season ledger** on Settle closes it as `completed`, and only
completed rounds count in the season ledger. **Abandon round** (#259), on Settle
or in the prompt History shows for an open round, either deletes it after a
second confirm or closes it as `abandoned`. An abandoned round stays in History,
tagged and with no money, and never counts. History reopens a completed or
abandoned round to `active`. Only a live round outside an outing can be
abandoned: closing an outing completes the day's rounds, and a card being typed in
has **Discard card**. The server keeps `rounds.status` as free text,
so `abandoned` needed no migration, and an older build shows an abandoned round
as finished and leaves it out of the ledger.

**Marks** (#295, part of tracked shots, #293). In a live round, an outing's
included, **Mark ball** in the Score screen's yardage card records where the
bag's owner's ball lies and what they're about to hit from it: `AppData.marks`.
A `Mark` holds its round, the hole the Score screen is showing, the position,
the fix's accuracy in metres (or null where the platform doesn't say), the time,
and its `kind`: a `full` swing with a `clubId` from the bag, `partial` (not a
full swing), or `green` (on the green). It names no player: only the bag's
owner marks, and only their own ball. Marking runs the yardage card's watch
(`useLiveLocation().fixWithin`) and waits up to 20 s (`MARK_WAIT_MS`) for a fix
within 10 m (`MARK_GOOD_WITHIN_M`), keeping the closest fix so far when the time
runs out, or saying so when none came. The wait counts from when GPS is running,
so a permission prompt doesn't use it up. Both limits are judgement calls from
#293, not published figures (`src/domain/marks.ts`). The club picker lists the
bag in its own order with nothing chosen, so it never suggests a club in a
tournament round. Afterwards the
card says "Marked: <club>" for the hole's last mark, and a tap on it changes
what was hit or undoes the mark. Nothing else on the Score screen or the hole
map reads marks.

The store refuses a mark for a round it doesn't have, for a card being typed in
(nobody stood at the ball), and for a club that isn't in the bag. Deleting a
round, or the group that holds it, deletes its marks. Posting, abandoning and
reopening leave them. Removing a club deletes the marks that name it, and the
Bag screen asks first when there are any, saying how many tracked shots go. Marks
are saved on the phone with the rest of the dataset, the demo's included. A
signed-in account's marks sync with it, and nobody else's phone sees them
([Active server synchronization](#active-server-synchronization), #296). The
demo's never leave the phone.

**Tracked shots** (#297). `trackedShots` (`src/domain/tracked-shots.ts`) is
pure, and the one place the counting rules and figures live. From the owner's
marks, the rounds, the courses' maps and the bag, it pairs each full-swing mark
with the next mark by time on the same hole of the same round (*Not a full
swing* and *On the green* marks only finish a shot), and gives every shot its
measured yards, its finish lie (fairway, rough or green; green for an *On the
green* mark), its inferred carry (the yards ÷ (1 + the shot model's roll for
the club and the finish lie)) and a status. A tracked shot counts towards its
club unless, in this order: its round is still active (a reopened round's
tracked shots stop counting until it closes again), it has no finish, the map
says it was hit from anywhere but a tee, fairway or rough, either fix is worse
than 10 m, it went under 40% of the club's typed carry (skipped with none
typed), or it isn't among the club's latest 20 that pass the rest. Lies are
read with `surfaceAt`
(`src/domain/club-suggestion.ts`), the suggestions' own map reading; a hole
with nothing mapped reads as rough. From 5 counting tracked shots a club has a
**tracked carry**, their median inferred carry to the yard, which the Bag
screen shows beside the typed one with its shot count, and **Use** sets the
typed carry to it (`takeTrackedCarry`). Press never changes a carry on its own,
and club suggestions use only the typed carry. From 10, the club's measured
spread goes to the suggestions on its own (see
[Club suggestions](#club-suggestions)). The 5, 20, 40% and 10 m are judgement
calls from the #293 design session, not published figures.

A club's name in the bag opens its tracked shots (`src/app/club-shots.tsx`,
#298), newest first, each with `whyNot`'s reason when it doesn't count
towards its club. Deleting one (`deleteTrackedShot`) turns its start mark into
*Not a full swing* rather than removing it, so the mark still ends the tracked
shot hit before it on the hole, and that tracked shot is still measured to it.

A card being typed in lives in its own slot (`cardRoundId`) beside its group's
live round. While it is open and its group is active, `store.round` is the
card and edits land on it. The live round is untouched, and returns when the
card is saved or discarded. The round scores and settles with its own group's
players (`store.roundGroup`, found by the round's `groupId`, #249), which is
always the active group, since a group shows only its own round. Server availability
is never on the path of score entry. Demo and live datasets have separate
namespaces and demo data is excluded from sync.

The demo seed contains an in-progress Saturday Dogs round and prior completed
rounds generated from a fixed seed. Its Pine Hollow course has two tees: Blue,
and a forward Red tee that plays one par 4 as a par 5 and swaps the two
hardest stroke indexes. Its season ledger is calculated by the same
engine as live data.

**Trying the demo** (#275). On a build with a server, the sign-in screen
offers **Try the demo**, which opens the demo dataset with nobody signed in.
`AuthProvider` adds the `'demo'` status beside `'signed-out'` and
`'signed-in'`: there is no email and no user id, so nothing that needs an
identity treats the phone as signed in, and sync stays off. `AuthGate` renders
the sign-in screen only for `'signed-out'`. The choice is kept under
`press:auth:trying-demo`, so the app reopens on the demo; a stored session or a
remembered sign-in always wins over it, and adopting a session clears it.
While trying the demo the store opens the demo dataset whatever the saved
preference says, never reads the live one, and saves `demoMode: false`, so
whoever signs in next opens their own data; the demo dataset stays in its
namespace. What needs an account ends the demo with a reason from
`src/auth/demo.ts`, which the sign-in screen shows: switching **Demo data**
off, **Share this outing**, and **Join an outing by code** (a link to `/join`
too). In Settings, a "Trying the demo" card with **Sign in** takes the place of
the account section, so there is no Sign out or Delete account. A build with no
server has no sign-in screen and is unchanged.

## Active server synchronization

When the two Supabase public variables are present and a user is signed in,
`useDataSync` is the active synchronization path:

0. Before every push, on first contact and on the debounced path (`followServer`),
   it reads the [course removals](#deleting-and-merging-courses) for the courses the
   phone holds and applies them, then reads the account's move notices and applies
   them ([below](#deleting-an-account)). If either read fails, sync reports an error
   like any other, and the phone carries on.
1. On first contact, the code's name for a [catch-up](../CONTEXT.md), it pulls the
   signed-in account's 26 snapshot tables (its own rows only), the outings shared with
   it, and every course the phone or those rows hold or point at (`coursesUsed`), from the
   [course library](#the-course-library). It's made when Press starts and at sign-in, and
   again later in a session after a deletion, when step 0 changed something, or by step 6.
2. A fresh phone, with no data and no [last-synced record](#the-last-synced-record),
   adopts the account's; a record of nothing, as an erased phone's last push leaves,
   counts as none. What it adopts (`adoptedSeason`) holds every course the account
   has a hole note on, with the note, whoever added the course and even with no round
   there: the next push would read a note left behind as cleared and delete it (#525).
   It keeps clubs typed before signing in when the account has none, and the usual score
   (`bag_settings`) and the marks (`marks`, #296) the same way, each apart from the
   others (`ON_THEIR_OWN` in `src/sync/remote.ts`). A phone holding only a bag
   still counts as fresh, so it can never prune a season. Any other phone puts its data
   and the account's together, by what each changed since the record, and sends only what
   the account then lacks. On a shared card, first
   contact sends only what this phone changed. A phone that's behind looks just like
   one that edited a cell, so it compares with `seenCells`, the shared scores and
   junk as it last merged them, saved in one blob with its documents so that a phone
   killed mid-save can't have one without the other, and kept compact since that blob
   is read whole. A box still as it was seen isn't sent, a junk claim someone has since
   removed doesn't come back, and they arrive with the next merge. On its own round it
   doesn't prune a score or junk row it never saw, as when a guest who deleted their
   account left them to the organiser, nor one its account typed on someone else's card
   from another phone. With no record
   of a box, as the first time a phone gets here, a blank doesn't go up over a score
   and a typed score does. If both sides changed a box, this phone's wins.
3. Later local changes are debounced for 2.5 seconds, persisted locally first,
   then upserted in parent-before-child order. Only rows that differ from the
   last-synced record go up (`changedRows`), so an edit sends one
   score, not the season.
4. Rows deleted locally are pruned after comparison with the last-synced record:
   hole notes first, then groups, outings and rounds, each whole, then the rest
   child-first. A course the phone doesn't hold is left alone, with what belongs
   to it ([below](#searching-the-library)). A hole note is its author's, not the
   course's, so it's pruned whether or not the phone holds its course.
5. After a successful push, shared outings and the phone's library courses are
   pulled and merged into local data, and `seenCells` is saved. If the phone's data has
   changed since the push began, as with a score entered meanwhile, that merge is left to
   the next push, once the change is up, and the pull is dropped: the next push still
   compares with the one before it, with the scores this push sent written in
   (`withScores`, `src/sync/baseline.ts`), because the phone hasn't got what's in the new
   one (#567). First contact's own pull isn't merged either:
   another push follows it and does that, and the hook asks for that push itself, because a
   phone that only watches has no edit to bring one (#562). A timer that fires while another
   sync is in flight tries again rather than being dropped. When a sync fails, the next
   local change, coming back to Press, step 7's timer or step 8's `syncNow` tries again; if
   first contact failed, as with no signal, that's first contact again and never a push (#561).
6. Coming back to Press from the background (`AppState`) makes first contact again if the
   last one went through 15 minutes ago or more (`CATCH_UP_AFTER_MS`), and tries a failed
   sync again at once, however recent (#562). A sync still running is waited for first. The
   time is held in memory only, and a push doesn't reset it, since a push doesn't read what
   the account's other phones changed. A catch-up that's due stays due until one goes
   through, so if it fails, the next edit makes it too. An interruption that never puts
   Press in the background, such as pulling down the notifications, isn't a return.
7. A shared merge keeps the phone's own copy of anything that comes back unchanged, because a
   new object reads as a change and would set off another push, without end (#564). A phone
   that's only watching has no change of its own to bring a push, so while the last shared
   pull has an outing that isn't finished, another follows a minute after each sync
   (`WATCH_EVERY_MS`), a failed one included, unless Press is in the background. If the
   first contact at start fails, there's no shared pull to go by, so the timer waits for an
   edit, coming back to Press or step 8 to get one through.
8. Joining an outing and sharing one change only the server, so each asks for a sync itself
   (`syncNow`, #568). After a join, the Outing screen says it's getting the outing until a
   merge brings it, then makes it the open one; if the sync fails it says so and offers
   another try. After sharing, that sync is what starts step 7's timer.

What a sync brings can change a screen that's open. A number box (a club's carry, a handicap
index, a tee's slope and rating) takes the new value unless it has focus (`useNumberBox` in
`src/hooks/useNumberBox.ts`), and New round and New outing count only the ticked players who
are still in the group.

<a id="the-last-synced-record"></a>**The last-synced record** (#531,
[ADR 0002](adr/0002-a-phone-remembers-what-it-last-synced.md)). One account can be on two
phones, so at first contact something the account has and the phone lacks was either
deleted here or never here. `lastSynced` (`src/sync/last-synced.ts`) tells them apart. It's
the account's own rows as the last sync left them, and whose they are, saved as documents
in the dataset's one blob, and it moves in the same store update as the documents it goes
with. While the app runs, later pushes diff against it too. One that deletes a group, player,
outing, round, club, note or mark goes through first contact instead, since the other phone may
have changed it since (`deletesAnItem`); erasing doesn't, as it means all of it.

A shared merge that changes the phone moves the record with it (`recordAfterMerge`,
`src/sync/baseline.ts`, #567). Left behind, it would make a score another golfer entered on
this account's card read as typed here, and the next push would send it back over a
correction. A row that neither the record nor the pull has isn't known to be on the server,
so it's left out of the record and still goes up.

`mergeSynced` (`src/sync/merge-synced.ts`) compares the record, the phone and the account
item by item. A change made on one side stays, a deletion included; if both sides changed
an item, this phone's wins; and one deleted on one side and changed on the other is kept,
with the group, players, outing and course it needs. A score box, a junk claim, a Wolf
pick, a round's status and a round's whole set-up are each one item, as is a player, a
club, a note, a mark, or an outing with its field and pots. The phone's data is replaced
item by item, over whatever the golfer has done since it was read (`carryingEdits`).

- With no record, as on the first sync after updating or for another account, nothing is
  deleted on either side. The phone's copy wins, except that a blank box never replaces a
  score, and a round takes the account's set-up when that has every player the phone's
  has and more. If each phone added a different player to one round, this phone's set-up
  wins, and the other player's scores in it go.
- An account with no groups, rounds, outings or hole notes looks erased, so nothing leaves
  the phone and its copy goes back up. One emptied an item at a time looks the same.
- A course is brought down only when something on the phone needs it, and never leaves the
  library because a phone lacks it.
- A group, outing or round is deleted in one request, and the server's cascades take its rows,
  so a push cut short never leaves a round without its scores, which would read as an edit.
- Erasing the phone's data stops the record being saved, but the running session keeps it
  to take that data off the server.

<a id="the-course-library"></a>**The course library** (#378, ADR 0001). A course
belongs to no account: every signed-in account reads every course, with its tees,
cards, greens and map, and a round or outing may be played on any of them. Writing a
course's rows stays with the account that created it, which each row records as its
`owner_id` (null once that account has gone, and read onto the phone as
`Course.createdBy`). Anyone else changes it through the server, by
[suggestion](#suggestions). Hole notes are their author's, read only by them and the guests of the days they organise on that course (#380).
The phone never mirrors the library: the shared pull fetches the courses it holds or
its rounds, outings, groups and hole notes point at (`coursesUsed`), and `mergeShared` takes the
server's copy of each one someone else created, so its creator's change reaches every
phone that holds it. That merge leaves the courses this account created as the phone has
them, unless the server's copy is on a newer version; first contact is what brings
another of the account's phones' greens and map
([the last-synced record](#the-last-synced-record)). A phone's edit to someone else's
course is never pushed as rows. Courses
carry an optional location (`Course.location`; `lat` and `lng`, both or neither).

<a id="searching-the-library"></a>**Searching the library** (#383). Signed in on a
build with a server (`libraryOpen`), the Courses screen adds a course from the library
(`src/components/LibrarySearch.tsx`). The name being typed, from two letters and after
a 400 ms pause, goes to the server's `search_courses` (`src/sync/library.ts`) with the
phone's rough position when location is allowed (`roughPosition`,
`src/hooks/position.ts`). Up to 25 courses whose names contain it come back, a typed
`%` or `_` matching only itself: nearest first by great-circle distance when both ends
have a location, otherwise by name, each with its tee names. The function runs as the
caller (`security invoker`), so the library's read policy decides what it returns, and
only a signed-in account may run it. **Add** reads that course's rows onto the phone
with their creator (`pullLibraryCourses`, the course half of the shared pull). The
golfer's courses (`myCourses`, which the Courses screen and the new round and outing
pickers list) are every course on the phone but those taken off the list: a long press
adds the course to `hiddenCourses`, saved in the dataset's one blob, and clears it as
any group's default course. It stays on the phone for the rounds on it, and in the
library. A push never deletes a course the phone doesn't hold, or its tees, cards, greens,
map and versions (`deletions`, `src/sync/diff.ts`), so a phone that was erased, or hasn't
seen a course added on another of the account's phones, leaves it there (#514). Settings'
"Erase my data" puts the courses on `hiddenCourses` too, or the account's own would be back
on the list at the next first contact. The list is the phone's alone (#398). Before a push,
a course on the phone that neither the last-synced record nor the last shared pull has
seen, as one just added, sets off a shared pull first, so `splitByOwner` knows whose it is and it
isn't pushed as this account's own. That pull's scores and junk aren't used, since the phone
hasn't taken them, and the push would blank a score that's new in it (#567). The demo and a
build with no server keep the hand-typed **Create course**, on the phone only.

<a id="deleting-and-merging-courses"></a>**Deleting and merging courses** (#382). The
admin keeps the library clean from **Course library** (`src/app/course-library.tsx`),
which Settings shows only to them: a search by name, then **Delete** or **Merge**, each
on a card that names the course and its tees before anything happens (a merge searches
again for the course to keep and names both). They call the server's `delete_course`
and `merge_courses` (`deleteLibraryCourse` and `mergeLibraryCourses` in
`src/sync/library.ts`), `security definer` functions that refuse anyone but the admin.
`delete_course` refuses a course a round or outing is on; otherwise the course goes
with its tees, versions, greens, map, hole notes and suggestions. `merge_courses`
moves everything on the removed course to the kept one in one transaction. With the kept
course on version K and the removed one on M, the kept course archives its tees as
version K, takes the removed course's versions as K+1 to K+M, and moves to K+M+1 with
its tees unchanged. A round on the removed course moves to version K+v of the kept one,
v being the version it was played on (K+M for a round from before versions), so it
keeps its tees, a posted round too (`posted_round_keeps_its_version` lets a merge move
one, and only a move `course_removals` records). The kept course's rounds being played
on K move up to K+M+1 with it. Outings move. A golfer's hole notes move, and where they
wrote on the same hole of both, the two join with a line break when they fit in 280
characters, or the kept course's note stays. Greens and map features move where the
kept course has none for that hole or feature, and suggestions waiting on the removed
course go with it.

Each removal leaves a row in `course_removals` (`removed`, `kept`, the versions both
were on, `removed_at`; `kept` null for a deletion), which every signed-in account reads
and only those functions write, and a trigger refuses a course with a removed id ever
being inserted again. Before every push, `pullCourseRemovals` (`src/sync/remote.ts`)
reads the rows for the courses the phone holds, the merges into them, and each later
step of a course merged again, and `followRemovals` (`src/sync/course-removals.ts`)
applies them in order, as the store does too (`onCourseRemovals`). A merged course
gives way to the kept one, fetched from the library when the phone lacks it, with its
rounds and outings renumbered as the server renumbered them and the golfer's own hole
notes joined as the server joined them; an organiser's notes come back with the shared
pull. A deleted course leaves the phone, unless a round or outing there is on it: then
it stays, marked `removed`, and `toRows` leaves it, and every round and outing on it,
out of every push, since the server can no longer take them. Adopting the account's
season keeps them (`keepingPhoneOnly`). Applying the same removals again changes
nothing.

<a id="a-new-course"></a>**A new course** (#383, `src/domain/course-draft.ts`).
**Type it in**, offered after a search and after a failed one, opens a draft course
in the course editor (`newCourse` in `AppStore`), kept in memory only: **Cancel**
discards it, and nothing of it reaches the library until **Save the course**. Saving
needs a name, a name on every tee, a par and a stroke index on every hole, no stroke
index twice on one tee, and a location, either where the golfer is standing
(`positionHere`) or a pick on a map (`src/app/course-location.tsx` with
`src/components/PlaceMap.tsx`, which opens on the course OpenStreetMap finds by that
name; the web build has no map). `stillNeeded` lists what's missing, in the order to do
it, and the hint under **Save the course** says it; `canSave` is that list being empty.
In a draft a par, stroke index or yards of 0, or an empty tee name, is a blank: the
editor shows a blank par and stroke index as `—` and an unnamed tee's chip as
`Unnamed`, and either par button turns a blank par into 4. Only the phone checks these;
the server doesn't. A value a source filled (a scorecard scan, OpenStreetMap or an
online lookup) carries a source mark, by field (`SourceMarks`), until the golfer
changes it (`edited`) or says they're all right, and saving counts as checking them.
The scan, OpenStreetMap's
[par and stroke index](#par-and-stroke-index-from-openstreetmap) and the
[online lookup](#look-it-up-online) fill a draft. Greens and the course map come once the course is
saved.

<a id="scanning-a-scorecard"></a>**Scanning a scorecard** (#385). On a phone, the
card offered after a search also has **Scan the scorecard**
(`src/components/ScanScorecard.tsx`); the web build has none and offers only **Type it
in**. Before the first scan on a phone, an alert says where the photos go (Press's
server, read by Claude from Anthropic, no copy kept, not used for training, 10 scans a
day); going ahead sets `press:scan-notice`, an AsyncStorage key of its own like
`press:theme`, outside either dataset, so it's asked once per phone. The phone's own
document scanner (`scanScorecard`, `src/hooks/scanner.ts`: expo-camera's
`CameraView.scanDocumentAsync`, VisionKit on iOS and the Google Play services (ML Kit)
scanner on Android) takes up to 4 photos of one card (`MAX_PHOTOS`); more are refused
with a prompt to scan again with fewer. Each page is read as base64 and every page is
deleted from the app's cache straight after, whatever happens next.
`readScorecard` (`src/sync/scorecard.ts`) sends them to
[`read-scorecard`](#reading-a-scorecard) in `teeCard` mode and never throws: `read`,
`unreadable` and `limit` come back as they are, a bad request's reason is kept, no
signal says so, and anything else is a failure worth typing the course in for.
`draftFromScan` turns a reading into a draft course named by the search term, with its
hole count from the card, marking every value the photos gave as from the scan and
leaving every null blank, never filled in; it opens in the course editor like **Type it
in**. The server's `scansLeft` is kept in memory (`scansLeft` in `AppStore`) and shown
at 3 or fewer (`SCANS_LOW`).

<a id="look-it-up-online"></a>**Look it up online** (#387). While the server has the
[online lookup](#looking-a-course-up-online) on, the card offered after a search also
has **Look it up online** (`src/components/LookItUp.tsx`), on phones and the web build
alike. `useLookupOn` asks `course-lookup` once, as the search opens, and offers it only
when the answer is `on`: no signal or any other answer leaves it hidden, and the card's
sentence names only the ways on offer ("Scan its scorecard, look it up online or type
it in"). A press sends the search term (`searchOnline`, `src/sync/lookup.ts`); nothing
searches as the golfer types. The matches are listed under "From GolfCourseAPI.com",
each with its town and a **Use** chip, in the row the library's matches use
(`src/components/MatchRow.tsx`). **Use** fetches that one course (`fetchOnline`), and
`draftFromLookup` opens it in the course editor like **Type it in**: its name and
location, where the lookup has them, and every tee, the women's named "Red (women’s)",
each value marked as from the online lookup and every null left blank. Neither call
throws: no signal, a lookup turned off, a course gone from the API or with no tees
Press can use, and a failure each come back as a reason, which **Look it up online**
shows. Changing the search term starts it afresh, and nothing reaches the library
until the course is saved.

The switch started from a clean server: the migration that made the library wiped
courses, outings, rounds and everything on them, keeping accounts, groups, rosters
and the bag. The live dataset on a build with a server clears its courses, outings,
rounds and marks once, the first time it opens on storage version 3
(`loadDataset(…, { syncs: true })`), so they aren't pushed back. The demo and a
build with no server keep theirs.

A guest's phone holds the organiser's group and rounds once it has merged a shared
outing, and the server refuses to let it write them. Every
push therefore splits the phone's rows by owner first (`splitByOwner`), using
the last pull of the shared outings, which carries each row's `owner_id`.
Rows the account owns, or is adding, go up as its own. Of someone else's
outing, only the tables a guest may write (`GUEST_WRITES`: scores and junk) go
up, only where the phone changed them since the pull it last took (step 5 above), and without an
`owner_id`, so an edited cell stays the organiser's; a new junk claim takes the
column's default and is the guest's. The rest of the organiser's day isn't
pushed, nor is what the phone added under it beyond cells and junk: a player
on her roster, a tee on her course, a press in her round, a round in her
outing. Those stay on the phone. A round or outing of the guest's own may
still be on her group, and on any course. Before this (#127), a guest's every push
after joining failed on the organiser's group.

Marks are their owner's alone, like the bag. The `marks` table has owner
policies and no guest policy, so a guest's mark on the organiser's round is the
guest's, and the organiser never reads it. Its `round_id` and `club_id` aren't
foreign keys, since that round can be someone else's and a club can leave the bag
on another phone first. The shared pull never asks for marks, and a merge keeps
the phone's. `toRows` leaves a detached day's marks on the phone with the day, and
`keepingPhoneOnly` keeps them when the phone adopts the account's season. A
mark whose round the phone doesn't hold yet still goes up, since a fresh install
takes the account's marks before the shared outings' rounds arrive.

The schema has 34 application tables: 26 snapshot tables plus
`outing_members`, `mutations`, `move_notices`, `admins`, `course_suggestions`,
`course_removals`, `scorecard_scans` and `server_switches`. Row-level security limits private data to its
owner and grants outing members only the shared reads and score/junk writes
they need, apart from the course library and `course_removals`, which every signed-in
account reads.
Every owner write also checks the row it hangs from (`owns_group`,
`owns_course`, `owns_outing`, `owns_round`): a player goes on the writer's own
roster, a green on their own course, a press in their own round. A round or
outing may be on a group shared with the writer, and on any course. An organiser adds
their own membership directly when sharing; a guest joins only through
`join_outing`, with the code.

This path provides local-first scoring, account backup, and shared snapshots.
It is not currently an instant, conflict-free multi-device feed. A phone catches up with
the account's other phones when Press starts, at sign-in and on coming back to it (step 6
above), not by itself while it stays open on screen. Shared outings are pulled only as part
of a sync, which an unfinished one brings about once a minute (step 7) and joining or
sharing one asks for at once (step 8); nothing tells a phone that another account has scored.

## Password reset and email confirmation

The account emails link to web pages on pressgolf.cc, not into the app, so a
link works on any device and in a mail app that won't open a `press://` link.
The app passes no redirect URL when it signs up, resends a confirmation or asks
for a reset; the texts in `supabase/templates/` build the links from the
project's Site URL: `/confirm/?token_hash=…` and `/reset/?token_hash=…`. Both
work for an hour, once. The app adds no deep-link handling, and
`detectSessionInUrl` stays off.

**Asking for a reset.** **Forgot password?** on the sign-in screen
(`src/components/SignInScreen.tsx`) checks the typed address as sign-in does,
then calls `requestPasswordReset` (the auth context, then `src/sync/supabase.ts`).
That returns a `PasswordResetResult` (`src/auth/validate.ts`): `sent`,
`held-back`, `no-signal` or `failed`. An address with no account is `sent`, and
`held-back` (the server declining to send again so soon, or at its hourly cap,
which happens only for an address with an account) reads exactly like it, so
the screen never says whether an account exists.

**Signing up.** When the server can't send a sign-up's confirmation email,
because the project has sent all it can this hour (429
`over_email_send_rate_limit`) or the mail provider refused the send (500 "Error
sending confirmation email"), Supabase Auth rolls the sign-up back and keeps no
unconfirmed account (#476). `authErrorMessage` (`src/auth/validate.ts`) then
says the confirmation email wasn't sent, that nothing has changed, and to try
again later. The retry is **Create account** again, which stays on screen. A
refused send still counts toward the hourly cap. **Send the confirmation email
again** (`resendConfirmation` in `src/sync/supabase.ts`) is for an account that
does exist, whose email went astray or whose link expired: it appears after a
sign-up that wants confirming, or a sign-in refused for an unconfirmed email.

**The pages** are `site/link-pages.ts`, served by the site's Worker. They are
server-rendered forms that run no script. Opening a link only shows the form,
with the token in a hidden field; the token is spent when the form is sent, so a
mail scanner that opens the link first uses nothing. The Worker calls the
Supabase Auth REST API itself, with the project's URL and anon key from two
Worker secrets ([testing-and-ci.md](testing-and-ci.md#support-and-privacy-site)).

- **`/reset/`** checks the two passwords first (they match, and have at least
  8 characters), so a typo never spends the link. Then it verifies the token as
  `recovery`, sets the password with the session that buys, and signs out with
  `global` scope, which ends every session on the account, this one included.
  When the server refuses the password (leaked, too weak, or the current one),
  the form comes back carrying that short-lived session instead of the spent
  token, so the person can try again.
- **`/confirm/`** verifies the token as `email`, then signs out that session
  with `local` scope.

Neither page leaves anyone signed in, there or anywhere else: the person opens
Press and signs in. A phone signed out by a reset keeps its local data, and
syncs again once its owner signs in with the new password. A used or expired
link gets a page saying how to get a new one. Every response from these pages
sends `Referrer-Policy: no-referrer`, `Cache-Control: no-store` and a
Content-Security-Policy that allows no script. A changed password also sends the
password-changed email.

## Deleting an account

**Settings → Account → Delete account** opens `src/app/delete-account.tsx`,
shown only when signed in, in demo mode too. It says what goes and what stays,
and takes the password. Deletion needs signal and takes effect at once, with no
grace period.

The server side has two parts, and the app reaches them only through the first:

- **The `delete-account` Edge Function** (`supabase/functions/delete-account/`).
  It takes the account from the verified token, never from the request, whose
  body carries only the password. It checks the password itself by signing in on
  a separate client that keeps no session, so a stolen token isn't enough. Then
  it runs the clean-up function and `auth.admin.deleteUser`. It answers with an
  outcome (`deleted`, `not-signed-in`, `wrong-password`, `failed`)
  that `deleteAccount` in `src/sync/supabase.ts` words for the person holding the
  phone.
- **`delete_account_data(target)`**, a `security definer` SQL function that only
  the service role may execute. Scores and junk the account typed on someone
  else's round become that round's owner's, so the day's money still adds up. Its
  marks on someone else's round don't: the hand-over skips the `marks` table, and
  they go with the account (#296). It
  leaves [move notices](#move-notices) for the guests of any outing the account
  organised, for anyone with rows that stay on its groups or courses, and for anyone
  else in an outing on them. Those rows move to
  [a copy of that person's own](#a-guests-own-rows). Then it deletes
  every row the account owns, every round in those outings whoever owns it, and
  its memberships, edit-log entries and notices, in one transaction. Cascades take
  guests' cells, memberships and edit-log entries on those outings. It finds the
  tables from the catalog, so a new table with an `owner_id` is covered without
  changing it. The columns naming a moved id are listed by hand, in the function
  and in `applyMoveNotices`: a new one has to go in both, and needs an index that
  starts with it. Every lookup the function makes, by owner or by a moved id, uses
  an index, so it stays inside the API's statement timeout; without them it read
  whole tables and timed out on 1.5 million scores (#242).

Calling again is safe. If `deleteUser` fails after the clean-up committed, the
next call finds nothing to clean and retries it. If the account has already gone
(the reply was lost), the function says `deleted` without asking for the password,
which it could no longer check, so the phone can finish. That can only erase a
phone whose account no longer exists, which "Erase my data" does with no password.

**Every new row must belong to an account that exists.** Each `owner_id`, and
`user_id` on `outing_members`, `mutations` and `move_notices`, has a foreign key
to `auth.users` with `on delete no action`. Those added to tables that already
held rows are `not valid`, so a row orphaned before they were added stays where it
is, but all of them apply to every new row and every deletion of a user. They do
two jobs:

- **A deleted account's token can't write.** An access token stays valid for up
  to an hour, and the policies only compare a row with the token. A forgotten
  second phone, or a phone that lost the reply and read it as no signal, would
  otherwise upload the whole season again on first contact. The write is refused,
  and that phone keeps its data. A refused write reads like any other refusal, so
  on any failed push or pull `useDataSync` asks the auth server for the signed-in
  user (`accountGone` in `src/sync/supabase.ts`), never matching the error's text.
  Only its `user_not_found` answer puts sync in the `account-deleted` state; no
  signal or any other answer leaves the plain error. In that state Settings' sync
  card says the account was deleted on another phone, that nothing on this phone
  will be backed up and that its data stays here, and points to **Sign out**, and
  sync sends nothing more until it goes off (#486). In `auth-js`, `getUser`
  clears the session on `session_not_found` but keeps it on `user_not_found`.
  The phone stays signed in until the golfer signs out or the server refuses
  a token refresh. The data then stays on the phone behind the sign-in
  screen, which offers to erase it: see
  [Erasing a signed-out phone](#erasing-a-signed-out-phone). A phone that lost the
  reply can also finish by trying again.
- **The clean-up can't be skipped.** Supabase refuses to delete an auth user who
  still has rows, from the dashboard too. If a second phone writes between the
  clean-up and `deleteUser`, `deleteUser` fails and the next call clears that row.

A new table with one of these columns needs its own key, and an index that starts
with the column; `rls-test.sql` reads the catalog and fails until it has both.

**A guest can delete their account.** A membership in someone else's outing
doesn't stop it, and the outing no longer lists them. A round or outing of their
own on someone else's group goes with them, and that group stays its owner's.

**Courses stay.** A deleted account's courses stay in the course library for
everyone, with their earlier [versions](#course-versions), their `owner_id` cleared
before anything else runs, and its hole
notes go with it. No notice names a course or tee, and none is copied.

**An organiser can delete their account.** The whole day leaves the server, under
every account, and each guest keeps the copy on their phone.

<a id="move-notices"></a>**Move notices** are how a guest's phone finds out. Without
them it would read those rows as its own, once the shared pull stopped showing
them, and upload them. That re-creates deleted data, and the next guest's upload
is refused for good. The `move_notices` table holds, per guest (and anyone else
with a round in the outing), one row for the outing, with no `to_id`, and one each
for the group and its players, with a new id minted for that guest, so two guests'
copies can never collide. Someone whose only tie is
[rows of their own](#a-guests-own-rows) on the group gets the notices for it, with
none for an outing. A guest reads only their own, nothing can
write one from the client, and they stay until that guest's account goes.

`applyMoveNotices` in `src/sync/move-notices.ts` applies them to the phone's
documents. It rewrites every moved id, including those in score and junk keys and
the active group, marks the outing `detached` and the group `phoneOnly`, and
changes nothing the second time. Both marks are optional fields that persist with
the documents. `toRows` then leaves out a detached outing and its rounds, and a
phone-only group unless a round or outing still syncing uses it, in which case it
goes up as the guest's own under its new id. A phone holding only a
detached day looks like a fresh install, so adopting the account's season keeps
what only the phone has (`keepingPhoneOnly`). The Outing screen shows a notice on a
detached outing and hides sharing. A guest's phone on an older build ignores notices
and can hit the upload problem above.

<a id="a-guests-own-rows"></a>**A guest's own rows stay.** A round or outing of
theirs on the departed account's group moves to a copy of that group, under the ids
in their notices, and carries on syncing to their other devices and to a reinstall.
Its course stays where it is, in the library. Only someone with such rows gets a
copy, and each gets their own. A group's copy holds only the players they could
already read or that their rows name, so the rest of the roster goes with the
account. The clean-up then rewrites every column
naming a moved id, as `applyMoveNotices` does on the phone, so the two agree. Each
copied row is the original with its ids and owner swapped, so a column added later
comes too.

A phone can hold a player the organiser removed before leaving, since a merge only
adds a group it doesn't have, and no notice names one. Player ids are global on the
server, so `applyMoveNotices` builds each a new one from that guest's new group. A
tee she removed is gone from the library's copy of the course, which replaces the
phone's; a round that named it still plays it from its
[course version](#course-versions), unless it was saved before versions or its
version isn't on the phone.

A phone that applied the notices may hold a copy the server doesn't have, or the
other way round. `toRows` settles it either way: a phone-only group goes up once a
real round uses it, and the push prunes it again when that round goes. A copy a fresh
install adopted carries no such mark, so it's an ordinary group of theirs from then
on, and stays.

**A third account in a guest's outing keeps playing.** That outing moves to the
guest's copy, and a round in it follows, whoever owns the round. The third account
gets notices of its own, which have nothing to do with the guest's ids, and a copy
only if rows of its own stay. Its phone can't work out the guest's ids from those, so
when notices would change anything it pulls the shared outings first
(`followMoveNotices`). It applies the notices, and then, for a day where it and the
server now disagree about the group, the server's copy replaces its own. An
edit to that card that hadn't gone up is lost, which needs an organiser deleting while
a third phone holds unsent cells on that one card. Every other day keeps what's on the
phone, and the guest's own card keeps its unsent scores. Since every id it last pushed
has moved, that push goes through first contact, which won't send a blank over a score
the phone hasn't seen.

**An organiser's outing on someone else's group goes with them.** Its guests keep a
detached copy, and notices move that group on their phones as well, apart from for
whoever owns it. Those notices stay, and the guest may hold the same group again
through a later outing, so `followMoveNotices` leaves anything the shared pull still
shows, with its players. A guest's own round on that group stays
on the server under the old id until their phone next pushes it under the new one. A
fresh install before that adopts a round it can't push: nothing can read that group,
so its sync stays in error until the phone holding it pushes first.

**Rows from older builds.** The policies refuse these now. A row of the departing
account's under someone else's round, outing or group becomes theirs, like a score on
their card (a mark or a hole note excepted), so a press outlives it, and their phone,
which never held it, takes it at first contact like one added on their other phone. Its
own round in someone else's outing goes with it. A row of someone else's under the departing account's group goes in their
copy if they get one, and with the parent if they don't; one on its course stays theirs,
with the course.

On the phone, `deleteAccount` in `AppStore` turns sync off and waits out any
push in flight (`settle` from `useDataSync`), then calls the server. On failure
it turns sync back on, which starts again from first contact, and the phone is
unchanged. On success it erases the live dataset, which includes the bag and
tournament-round state, and then signs out, which forgets the remembered email and
unmounts the store, so the phone is back at first run. The demo dataset, the
demo/live preference and the theme stay.

If the app is killed after the server finishes and before the phone erases, it
reopens signed in until its token runs out. **Delete account** or "Erase my data"
finishes the job in that time, so there's no persisted resume flag. After that
it's like any other phone on a deleted account.

A maintainer handles an emailed request with the same clean-up function; see
[Deleting an account by hand](development.md#deleting-an-account-by-hand).

### Erasing a signed-out phone

A signed-out phone keeps the live dataset, whether it signed out itself (Settings
says so), a [password reset](#password-reset-and-email-confirmation) signed it
out, or its account was deleted on another phone; the app can't tell these apart.
The sign-in screen shows **Erase this phone's data**
(`src/components/EraseThisPhone.tsx`, #485) only while that dataset holds
something: a group, course, round, outing, club, usual score or mark. A phone
with nothing stored, a blob saved empty, or only the demo's dataset shows nothing.
It asks on the screen, not in an Alert, which the web build can't show, and says
that every group, course and round goes, including rounds that never reached the
server, and that it can't be undone. Confirming erases what Settings' "Erase my
data" erases, the live dataset, and leaves the demo dataset, the demo/live
preference, the theme and the remembered sign-in email alone. The control then
goes, and the next sign-in starts with no data of its own, pulling only what the
server holds for that account.

This erase leaves the server alone; Settings', with sync on, reaches it. The next push
prunes the account's groups, rounds, outings, bag, marks and hole notes, and leaves its
courses in the [library](#searching-the-library) (#514). If first contact is still
running, the push after it does that, and what first contact found doesn't reach the
phone (#531). If that push fails, the next retry (step 5 of
[Active server synchronization](#active-server-synchronization)) finishes the erase, even
with a catch-up due (#562). If first contact has failed and none has gone through this
session, nothing is pushed: the erase, or coming back to Press, makes it again, and
once it goes through it adopts the account's data back (#561). So it does when the app closes
before that push. The account's other phones don't empty: the next to make first contact
sends its own copy back up ([the last-synced record](#the-last-synced-record)).

The sign-in screen renders before the store exists, so it asks
`datasetHoldsData(false)` and calls `clearDataset(false)` in
`src/store/persistence.ts`, the functions the store uses, and never names a
storage key itself.

## Reading a scorecard

The `read-scorecard` Edge Function (`supabase/functions/read-scorecard/`, #384)
reads photos of a scorecard in one of two modes. In `teeCard` mode it reads a
course's printed card into a draft of its tees: the app calls it when a golfer
[scans a scorecard](#scanning-a-scorecard), and its reading fills
[a new course](#a-new-course). In `scores` mode (#462, spec #461) it reads the
handwritten scores on a finished card, for filling a card round; no screen
calls it yet, until the scan eval shows it reads handwriting well enough (#464).

- **The request.** A `POST` with the golfer's bearer token and
  `{ mode: 'teeCard' | 'scores', images: [{ mediaType, data }] }`: 1 to 4 photos of one
  card, JPEG, PNG or WebP, as base64, each under 5 MB. The body is capped while
  it's read, so an oversized one is refused (`413`) however it's sent. The
  function verifies the token itself (`verify_jwt = false`), like
  `delete-account`.
- **The reply.** An `outcome`: `read` (`200`, with `scansLeft` and, by mode,
  `card` or `rows`), `unreadable` (`422`, with `scansLeft`), `limit` (`429`, with
  a reason), `bad-request` (`400` or `413`), `not-signed-in` (`401`), `unavailable`
  (`503`, no reader configured) or `failed` (`502` or `500`). `card` is
  `{ holeCount: 9 | 18, tees: [{ name, slope, rating, holes: [{ number, par, strokeIndex, yards }] }] }`;
  `rows` is `[{ name, holes: [{ number, strokes }], written: { out, in, total }, disagree }]`.
  Each mode words its own `unreadable` and `limit` reasons; the `limit` reason
  names what to type in instead: the course, or the scores.
- **The model.** Each mode names its own (`MODELS` in `model.ts`, the port); both
  are Claude Haiku 5.5 (`claude-haiku-5-5`) for now, and the scores mode alone may
  move to a larger Claude model on the scan eval's evidence (#464). It's called
  through the Anthropic SDK with the function's `ANTHROPIC_API_KEY`, asked for a
  JSON-schema structured output in the mode's schema. Structured output can't hold a value to a
  range, so `draftFrom` (`supabase/functions/_shared/tees.ts`, which `card.ts`
  re-exports and [`course-lookup`](#looking-a-course-up-online) shares) checks
  every one itself and leaves a value null rather than
  guessing: par 3–6, slope 55–155, rating 55–85 for 18 holes and 27–43 for 9,
  yards 40–750, and a stroke index from 1 to the hole count. An index repeated on
  a tee is nulled on both holes, and a nine-hole card's indexes printed on the
  18-hole scale are ranked into 1–9. A missing hole count is inferred from the
  hole rows; at most 12 tees are kept. A reading with no tee, or no way to tell 9
  holes from 18, is `unreadable`.
- **The scores mode's checks.** The model reads the printed hole numbers, then
  each handwritten row's name as written, its gross strokes in column order and
  its written OUT, IN and TOTAL; it's told to ignore stroke dots, circles, putts,
  nets and press marks, and to give null for a blank, a dash, an X, a crossing-out
  or anything unclear. `scoresFrom` (`scores.ts`) never guesses a score, since a
  misread one settles money: a stroke outside 1–15 is left out, and so is a
  column whose hole number can't be read or couldn't be a hole. When no printed
  number could be a hole (none read, or the yards row read in their place), the
  columns go in order from hole 1. A hole two columns share, as when both photos
  show hole 9, keeps its stroke only where a row's readings agree. A row with no
  stroke left is dropped, a name is cut to 40 characters, at most 12 rows are
  kept, and a reading with none is `unreadable`. A written OUT or IN outside
  9–135, or TOTAL outside 9–270, is left out. A written total is compared with
  the holes it covers (OUT 1–9, IN 10–18, TOTAL 1–18 on a card with more than
  nine columns, 1–9 otherwise) only when every one of
  them was read, and a disagreement is flagged in `disagree`, never resolved:
  which is wrong is the golfer's to say.
- **The daily limit.** Each account gets 10 scans a UTC day, one scan however
  many photos, in either mode, counted in `scorecard_scans (account, day, scans)`. The table has row-level security on and no
  policy, and is revoked from every client role; only the service role executes
  its two `security definer` functions. `take_scorecard_scan(target)` takes one
  atomically before the call and returns the scans left, or null when they're used
  up. `give_back_scorecard_scan(target)` returns the latest day's one, only when
  the model was never reached (no connection, or Anthropic turned the request away
  with 400, 401, 403, 404, 413, 429 or 529). A timeout or a server error may have
  been billed, so that scan stands, and so does a reading that holds no card.
  `account` cascades when the account is deleted, like `admins`: no client writes
  a row, and a count has nothing to hand on.
- **Nothing of a photo is kept.** The photos go to the model and nowhere else;
  the function never stores or logs them. The count is the only thing written.
- **The fake model.** On the local stack (`SUPABASE_URL` over plain http) with
  `READ_SCORECARD_FAKE_MODEL=on` in `supabase/functions/.env`, which only the local
  stack loads (#402), the function reads with a fake that needs no
  key, in either mode: each "photo" is the reading itself, as JSON, and `{"readerDown": true}`
  stands for a model that can't be reached. A hosted project is served over https,
  so it never gets the fake; with neither the fake nor a key, the function answers
  `unavailable`. Setup is in [Edge Functions](development.md#edge-functions).

## Looking a course up online

The `course-lookup` Edge Function (`supabase/functions/course-lookup/`, #387) looks a
course up on GolfCourseAPI.com when a golfer [asks](#look-it-up-online), and gives it
back as a draft of its tees for [a new course](#a-new-course). It looks up one course
at a time, on a golfer's ask, and never more than was asked for: the API's terms
forbid bulk extraction.

- **On or off.** It answers `off` (`200`) to everything, whatever was asked, until
  it has an API and its switch is on. The API is GolfCourseAPI.com's
  (`https://api.golfcourseapi.com/v1`, `api.ts` is the port) with the function's
  `GOLFCOURSEAPI_KEY`, or the fake below. The switch is the `golfcourseapi_lookup`
  row of `server_switches (name, enabled)`, the server's switches, which turn a
  server feature on or off without an app build. The table has row-level security
  on and no policy, so no client reads or changes it; the function reads it with the
  service role. Its migration adds the row, off. Turning it on is in
  [The online course lookup](development.md#the-online-course-lookup).
- **The request.** A `POST` with the golfer's bearer token, which the function
  verifies itself (`verify_jwt = false`), like `read-scorecard`. The body is `{}`, to
  ask whether the lookup is on; `{ search }`, 2 to 80 characters of a course's name;
  or `{ course }`, the 8-character id of a course a search found. A body over 2,000
  characters is refused (`413`).
- **The reply.** An `outcome`: `on`; `found` (`200`, with up to 10 `matches` of
  `{ id, name, place }` in the API's order, the name the club's with the course's
  after it when the club's doesn't hold it, as "Pinehurst Resort, No. 2", and the
  place its town and state);
  `course` (`200`, with `course: { name, location, card }`, `card` shaped as
  `read-scorecard`'s); `gone` (`404`, the API has no such course); `unusable`
  (`422`, no tee, or no way to tell 9 holes from 18); `bad-request` (`400` or
  `413`, with a reason); `not-signed-in` (`401`); or `failed` (`502` when the API
  can't be reached in 10 seconds, turns the key away or answers with an error, and
  `500` when the token or the switch can't be read).
- **The checks.** `course.ts` puts the API's `male` and `female` tees into the
  shape a scan reads a card into, a hole's `handicap` as its stroke index, and
  `draftFrom` (`supabase/functions/_shared/tees.ts`) checks them by
  [the scan's rules](#reading-a-scorecard), leaving a value that fails null. Each
  list is checked on its own, so the cap of 12 tees can't cut the women's off, and
  the women's are held to the men's hole count and named "Red (women’s)". A
  location is kept only when the API's coordinates are on the globe.
- **What it sends and keeps.** Only the typed name, or the id of the course picked,
  goes to GolfCourseAPI.com, from the server: nothing of the account, and not the
  phone's address. Each search and each course is one request on Press's account.
  The function stores nothing, and has no per-account daily limit.
- **The fake API.** On the local stack (`SUPABASE_URL` over plain http) with
  `GOLFCOURSEAPI_FAKE=on` in `supabase/functions/.env`, the function asks
  `fakeApi` in `api.ts`, which needs no key: its answers, shaped by the API's
  OpenAPI spec (v1.4.0), are what the integration suite expects. A hosted project
  is served over https, so it never gets the fake. Setup is in
  [The online course lookup](development.md#the-online-course-lookup).

## Staged mutation transport

`src/sync/engine.ts` and `SupabaseTransport` implement and test a more granular
model: durable mutations, idempotent retries, per-cell ordering, backoff, and a
Supabase Realtime subscription. They are not instantiated by `AppStore` today.
Treat them as staged infrastructure, not a guarantee of current app behavior.

Connecting that path requires an explicit integration change with device tests
for concurrent scoring, process termination, replay, and conflict handling.

## Themes

Every colour belongs to a theme (`src/theme/themes.ts`): a base (dark, light,
or either at high contrast) and an accent (green, blue, violet or gold).
Components read it with `useTheme()`, and style sheets are built per theme by
`makeStyles()` (`src/theme/theme.tsx`); nothing imports a colour from a module.
Only the default, dark with green, is written out. The other bases name their
surfaces and ink, and the ink levels, accents, money colours and outlines are
derived from the contrast floor the base sets (4.5:1, or 7:1 at high
contrast). Colours that come with the data, a player's or a game's, pass
through `theme.tint()`, which darkens or lightens them only as far as the floor
needs. Money won uses `colors.up`, which stays green whatever the accent.

The choice is saved under its own AsyncStorage key, `press:theme`, apart from
`press:settings`, because it is needed before sign-in and the store that writes
the settings only exists after. `ChosenThemeProvider` (`src/theme/ChosenTheme.tsx`)
reads it before drawing anything, while the splash screen is still up, and sets
the system's colour scheme (keyboard, alerts, status bar) and root background
to match. The splash screen and `app.json` stay dark for every theme.

## Repository layout

```text
src/
  app/              Expo Router routes and layouts
  auth/             session state, validation, and the authentication gate
  components/       reusable controls, screen chrome, and the tab bar
  config/           build-time feature flags
  demo/             deterministic sample data
  domain/           types, constructors, formats, and settlement engine
  hooks/            hooks screens share: large text, live location, one-off
                    positions, the abandon-round prompt, the document scanner,
                    and number boxes
  osm/              OpenStreetMap course search, and the import of greens, the
                    course map, and par and stroke index
  store/            application state and AsyncStorage persistence
  sync/             row translation, snapshot sync, and staged mutation sync
  theme/            themes (every colour), the provider and hooks that read them,
                    type and size tokens, and contrast calculations
supabase/
  migrations/       versioned production schema
  functions/        Edge Functions (Deno), deployed by CI
  templates/        the account emails' texts (applied to production by hand)
  ci/               Postgres stand-ins and RLS assertions
site/
  worker.ts         the pressgolf.cc Worker, deployed by Cloudflare Workers Builds
  link-pages.ts     the reset and confirmation pages the account emails link to
  public/           the static support, privacy, terms and account-deletion pages
  cloudflare.config.ts  the Worker's configuration, for the cf CLI
  vite.config.ts    the Worker's bundler configuration
  package.json      the Worker's build tools and its check, deploy, preview and dev scripts
scripts/
  check-patch-coverage.mjs
  generate-icons.py
  store-listing.mjs       renders the Play listing's icon, feature graphic and screenshots
  native-screens.mjs      compares the native nightly's screenshots with baselines
  a11y-lint.mjs           lints the native accessibility tree the nightly captures
  maestro-output.mjs      reads Maestro's output tree for the two scripts above
  sync-agents.mjs         generates agent mirrors, shared AGENTS.md blocks and guard hooks
  lint-agent-neutrality.mjs checks agent and skill sources read correctly from their mirrors
  check-docs.mjs          checks local doc links and anchors, and that the doc map lists every document
  check-skills.mjs        checks installed skills against skills-lock.json and the shared install commands
  guard.mjs               checks commands and edits in Claude Code and Codex using shared rules and docs/agents/guard.md
  check-changelog.mjs     checks CHANGELOG.md for the merge a branch will make (with next-version.mjs)
  next-version.mjs        reads the release line from the version file; shared with check-changelog.mjs
  set-version.mjs         sets a release's version in package.json and app.json's expo.version
  release-tag.mjs         tags v<version> on main once a release's merge passes CI, and reports whether this commit is the release (the Tag the release job)
  prepare-release.mjs     cuts Unreleased into a release and sets its version (Prepare release); prints a version's notes for its GitHub Release
  test-integration.mjs    runs the sync integration tests against the local Supabase stack
  scan-eval/              scores the deployed scan against real scorecards' typed answers, run by hand (development.md § The scan eval)
  test-web.mjs            builds the web export and runs the Playwright suite in CI's container (Docker)
.agents/skills/     authored agent skills (Claude Code and Codex)
.claude/skills/     generated copy for Claude Code; do not edit
.maestro/
  flows/            one native flow per journey (round, card entry, outing, handicaps)
  subflows/         steps the flows share: a fresh launch, scroll-then-tap
  baselines/        native screenshot baselines, by platform and text size
  run.sh            runs every flow, retrying each once
  passes.sh         runs the flows at default and maximum text size
  pin-status-bar.sh fixes the status bar's time, battery and signal for screenshots
  a11y-allowlist.json the accessibility-tree lint's accepted exceptions, each with its reason
```

Expo Router screens belong in `src/app/`; non-route components and logic do not.
The generated native directories are build artifacts, not source directories.

## App artwork

`scripts/generate-icons.py` derives the iOS icon, splash image, Android adaptive
layers, and favicon from the same flagstick mark and theme colors. After a mark
or palette change, install Pillow and rerun the script:

```bash
python -m pip install Pillow
python scripts/generate-icons.py
```

`scripts/store-listing.mjs` renders the Play store listing graphics: the 512 px
icon, the 1024×500 feature graphic, and six captioned 1080×1920 phone
screenshots. It drives the web export's demo data as `tests/web/` does, with a
frozen clock and a mocked OpenStreetMap course for the hole map, and sets each
screen under a headline in the theme's colours. They are provisional listing art
for the closed test; store assets from phone builds replace them before public
submission. Run it by hand from the repository root; the files land in
`dist/store-listing/`:

```bash
npx expo export --platform web
node scripts/store-listing.mjs
```
