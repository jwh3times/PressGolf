# Accessibility

Accessibility is tested at the component, screen, theme, layout, and physical
device levels. Automated checks prevent known regressions, but they do not
substitute for assistive-technology use on both platforms.

For [#215](https://github.com/jwh3times/PressGolf/issues/215), use the
[account deletion walkthrough and results sheet](account-deletion-device-check.md)
to check VoiceOver, TalkBack and maximum text size during the two-phone test.

## Automated guarantees

- Every rendered button in the mounted screen suite has an accessible name.
  Primitive tests also verify button, switch, selection, disabled, and state
  semantics.
- Controls repeated per player, game or pot say which one they act on: the
  junk, birdie, eagle, pick-up and clear chips on Score ("Greenie for Marcus",
  "Birdie for Dev"), the press buttons on Score ("Press Marcus"), the stake and
  pops steppers on Format ("Increase the Skins stake"), and the buy-in steppers
  on Field pots. A birdie or eagle is a fact about the hole and not a control,
  so it is exposed as text ("Birdie for Dev") and not as a disabled button.
- A blank score on Score's hole by hole view
  ([#254](https://github.com/jwh3times/PressGolf/issues/254)) offers par as
  its own tap: a button named for the par it shows ("Enter par, 4, for
  Marcus") between "Decrease score for Marcus" and "Increase score for
  Marcus", and the line under the name says "tap 4 for par". While nothing is
  written for the hole, a pick-up included, − and + carry the hints "Starts at
  a birdie" and "Starts at a bogey", since that's where their first tap lands.
  A picked-up player keeps the dash and has no par button. Jest covers the
  names, the hints, their absence once a score is written, and the pick-up;
  the web suite records the par buttons in Score's accessibility tree at both
  widths and runs axe on them. In November 2026 the maintainer checked it on
  an iPhone with VoiceOver, its haptics and the largest text size, and with
  TalkBack on the Android emulator, where the taps, the tap area, the
  largest font size and the haptic (from the system's vibration log) were
  also checked ([#334](https://github.com/jwh3times/PressGolf/issues/334)).
- Delete account's password field and buttons are named, and its errors are
  announced: an `alert` that's also a live region, and
  `announceForAccessibility` on the phones, since iOS has no live regions and
  TalkBack can miss one that has only just appeared. Its screen scrolls and its
  text wraps. It hasn't been tried yet with VoiceOver or TalkBack
  or at the largest text size on a phone
  ([#215](https://github.com/jwh3times/PressGolf/issues/215)).
- Privacy policy and Support are links on Settings and the sign-in screen, named
  without their chevron. The web suite checks both screens' accessibility trees
  and runs axe on them (the sign-in screen in `tests/web/demo.spec.ts`), and a
  Jest test covers both screens. They haven't been tried yet
  with VoiceOver or TalkBack or at the largest text size on a phone
  ([#215](https://github.com/jwh3times/PressGolf/issues/215)).
- **Forgot password?** on the sign-in screen is a named button that reads as
  disabled while its request is in flight; a Jest test covers that, since the
  web suite never presses it. The reset and confirmation pages on pressgolf.cc label
  their fields, and an error there is an `alert` that the password field points
  at with `aria-describedby`. The maintainer checked all of it in November 2026
  with VoiceOver on an iPhone and TalkBack on an Android phone, and at the
  largest text size on both, opening the pages from real reset and confirmation
  emails ([#265](https://github.com/jwh3times/PressGolf/issues/265)).
- **Try the demo** ([#275](https://github.com/jwh3times/PressGolf/issues/275)) on the sign-in screen is a named button, in both sign-in
  and create-account modes, that reads as disabled while a request is in
  flight. When something in the demo needed an account, the sign-in screen
  shows why in its notice and reads it out with `announceForAccessibility`,
  since a screen reader starts at the top of the screen. Settings' **Sign in**
  while trying the demo is a named button. Jest covers the names and the
  announcement; the web suite records the sign-in screen and Settings in the
  demo (`sign-in`, `settings-demo`) at both widths and runs axe on them. The
  maintainer checked it on a phone with a screen reader and at the largest text
  size on 2026-11-06, before the change merged.
- **Erase this phone's data** ([#485](https://github.com/jwh3times/PressGolf/issues/485))
  on the sign-in screen is a named button. Its confirmation is on the screen,
  not an Alert: a header, the warning, and named **Erase** and **Cancel**
  buttons. `announceForAccessibility` reads out the question and its warning
  when it opens, and the outcome after an erase; the outcome is also a live
  region, and a failure is an `alert`. None of its text has a line limit or a
  cap on the text size, and its buttons grow with their text. Jest covers the
  names, the announcements and the wrapping; the web suite records the control
  and its confirmation (`sign-in-erase`, `sign-in-erase-confirm`) at both
  widths and runs axe on them. It hasn't been tried yet with VoiceOver or
  TalkBack or at the largest text size on a phone
  ([#215](https://github.com/jwh3times/PressGolf/issues/215)).
- **Account deleted** ([#486](https://github.com/jwh3times/PressGolf/issues/486))
  is Settings' sync card on a phone whose account was deleted on another phone:
  its label and a note in plain words, in the card's existing text, with no new
  control. It points to the **Sign out** button below it. The note has no line
  limit or cap on the text size. Jest covers the wording and that the button is
  there; it isn't in the web suite, which can't delete an account under a
  signed-in phone, and it hasn't been tried with VoiceOver or TalkBack or at the
  largest text size on a phone (step 7 of
  [#215](https://github.com/jwh3times/PressGolf/issues/215)).
- **Abandon round** ([#259](https://github.com/jwh3times/PressGolf/issues/259))
  is a named button on Settle, under **Post to the season ledger**, and a choice
  in History's prompt for a round that's still going (**Cancel**, **Abandon
  round**, **Resume**). Either way a system alert offers **Not yet**, **Delete
  round** and **Keep in History**, and **Delete round** asks a second time. A
  round in an outing, or a card being typed in, has no Abandon. An abandoned
  round's History row is one button whose name is the text it shows, so its
  ABANDONED tag is read as part of the name, and the row shows no money. Jest
  covers the names, each alert's choices, that the row's name carries the tag
  after the course (and a completed or live round's has none), and that outing
  rounds and cards being typed in have no Abandon. The web suite records
  Settle's accessibility tree with the button at both widths and runs axe on
  it. The maintainer checked it in November 2026, before
  [#292](https://github.com/jwh3times/PressGolf/pull/292) merged, with
  VoiceOver on an iPhone and TalkBack on an Android phone, and at the largest
  text size on both.
- A [solo round](architecture.md#solo-rounds)'s Settle
  ([#349](https://github.com/jwh3times/PressGolf/issues/349)) reads each part
  of its card (Front nine, Back nine, Total) as one element, its score to par
  spoken in words: "Front nine: 9 of 9 holes, 2 over, 38 strokes", or "no
  scores" before a hole of it is played. Jest finds the parts by those names.
  It hasn't been tried yet with VoiceOver or TalkBack or at the largest text
  size on a phone.
- A control's name contains the words it shows, in order (WCAG 2.5.3, Label
  in Name), so a voice-control user can say what they see. axe enforces this
  from 4.14 (October 2026). Chips that show initials say them after the name
  ("Pressed by Dev, DP"), and the 10+ key is "10 or more". react-native-web
  puts no space between neighbouring text elements, so where a written name
  covers several of them, each left-aligned one ends in a space; a card whose
  text sits flush right instead takes its name from what it shows.
- All static source font sizes are at least `MIN_FONT_SIZE` (10). The test scans
  direct `fontSize` declarations, conditional literal sizes, and the shared
  display/mono primitives.
- Theme ink tokens meet WCAG AA contrast on every supported surface. The test
  measures alpha compositing and relative luminance rather than comparing
  hard-coded color strings.
- So does every other theme: the light base and all four accents at AA (4.5:1),
  and both high-contrast bases at AAA (7:1), for every ink level, the accent,
  the money colours, players' and games' colours, and text on the accent. The
  high-contrast bases also give control outlines 3:1. Only the default palette
  is written out; the others are derived from these floors in
  `src/theme/themes.ts`, and `src/theme/__tests__/themes.test.ts` holds all 16
  combinations to them. The one exception is `ink.quiet` on the gradient
  cards (live round, hole, outing pots) in the dark base, which those cards
  don't use. axe checks four of them on the web build.
- The themes were checked by hand on an iPhone in Expo Go on 2026-10-14
  (#114): each base with several accents, readability across the main
  screens, money colours, a light keyboard, alerts and status bar in the
  light themes, the tab bar's blur, and the Appearance section at the largest
  text size. Not checked on Android.
- Money won is green and money lost is clay in every theme, whichever accent
  is chosen, so the accent never changes what a figure means.
- Dense screens switch to large-text layouts at a font scale of 1.8. Fixed
  controls can grow up to the shared 2.25 control scale while surrounding
  layouts reflow.
- The whole-card grid on Score is one such control: its labels, hole numbers
  and scores stop growing at the control scale, and its label column and
  boxes widen by the same factor. The mounted screen test checks the cap and
  the widths; that "HOLE" then stays on one line is shown by the native
  large-text screenshots, not asserted.
- The tab bar's icons (#192) are decorative: each tab is named by its label,
  and its icon is hidden from screen readers, so the web suite's accessibility
  tree shows each tab as its name alone. The icons grow with the text size
  only to 1.5x, not the control scale, so the bar keeps the height
  `tabBarHeight` gives it (`src/components/__tests__/TabBar.test.tsx`).
- Shared text primitives control both font size and line height to prevent
  custom-font clipping at accessibility sizes.
- The drawn hole map (#125) is one image to a screen reader, named with the
  hole, the yards to the green and how many hazards are in play. Everything
  it shows is also text below it: the yards to the green and to the target,
  and each hazard's side, front, carry and far end, each read as one sentence.
  Tapping the map to measure is pointer-only; the same targets (the green,
  the line of play, 100, 150 and 200 out) are buttons. The Satellite switch
  is a switch, with its state, and the satellite map is named for its hole.
  The preview under the Score screen's yardage is one button, "Map of hole
  N, distances", as its caption reads, with a hint that it opens the map with distances; the drawing inside
  it is hidden from screen readers. Red and yellow penalty
  areas differ in outline and in their names, not in colour alone. The map's
  hazards, edges and lines reach 3:1 (4.5:1 on the high-contrast bases)
  against both the rough and the fairway in every theme
  (`src/theme/__tests__/course-colors.test.ts`).
- Marking the ball (#295) in the Score screen's yardage card is all named
  buttons: **Mark ball** is "Mark ball, hole N", and reads as disabled,
  named "Finding where your ball is", while it waits for GPS. The picker's
  options are named for what they show: each club by its name, then "Not a full
  swing" and "On the green". None reads as selected when marking, and the
  current one does when changing a mark. "Marked: 7 iron" is a button whose name
  is the line it shows, with a hint that it changes what was hit or undoes the
  mark, and **Undo**, **Keep** and **Cancel** are "Undo the mark", "Keep the
  mark as it is" and "Cancel the mark". When GPS stays rough the picker says how
  rough in text. The picker's chips wrap at any text size, and the "Marked"
  line wraps beside **Mark ball**. Removing a club that has tracked shots asks
  first in a system alert that says how many. Jest covers the names, the
  picker's order and selection, and the alert's text, and the web suite's Score
  baselines show **Mark ball** in the live round. It hasn't been tried yet
  with VoiceOver or TalkBack or at the largest text size on a phone: that's
  the device check in #301.
- A club's tracked carry (#297) is a line of text under its carry on the Bag
  screen ("Tracked 150 yd, from 5 tracked shots"). While it differs from the
  typed carry, a **Use** chip follows it, named "Use 150 yards for 7 iron", and
  the line wraps with the chip at any text size. Jest covers the line, the
  chip's name, its absence when the carries match, and what **Use** types in.
  From ten counting tracked shots the same line ends with the club's measured
  spread (#299), in words: "Two in three within 3 yd.", which Jest covers too.
  The demo has no tracked shots, so the web suite's Bag baselines don't show
  the line. It hasn't been tried with VoiceOver or TalkBack or at the largest
  text size on a phone: that's step 12 of the device check in #301.
- Each club's name in the bag is a button, "Tracked shots with 7 iron", that
  opens the club's tracked shots (#298). Each shot is text: its date, course
  and hole, its measured distance and carry, and, for one that doesn't count,
  why ("Doesn’t count: GPS too rough"), in words, not only in colour. Its
  **Delete** chip is named for the shot ("Delete the 7 iron tracked shot on
  hole 1, Jun 15, 2025, 152 yards") and asks first in a system alert. Each
  row wraps its chip below the text when there isn't room beside it, and a club
  with none says "No tracked shots yet". Jest covers the names, the reasons,
  the alert and the empty list; the web suite's Bag baselines show the name
  buttons. The list hasn't been tried with VoiceOver or TalkBack or at the
  largest text size on a phone: that's step 13 of the device check in #301.
- How each hole plays (#136) is text: each side of each zone is read as one
  sentence ("Right: bad. Water, 260–290 off the tee."), and the grade's colour
  only backs up its name, which is always written. axe checks the grades'
  colours in every base theme on the web build. Each hole in the course guide
  is one button named by what it shows: its par, yards, summary, aiming advice,
  the golfer's note and any from the organiser of a day they're in (#380). The
  hole map shows the organiser's under "From the organiser", above the golfer's
  own. The tournament-round switch (#410) shows its saved state. Turning it
  on needs no confirming; in a round it stays on while the Rule is explained,
  until "Show advice in this round" is pressed. On New round, its reminder is
  text under the switch while it's off.
- Club suggestions (#146) are text: the Score screen's line is one button whose
  name reads the club, the aim and the odds, and the hole map's card says the
  same in sentences. The button has a minimum height of 48 even when it says
  only **Mark the green for suggestions**. Jest checks that minimum on Score
  (#541). The shot-pattern oval is decorative. The lie and the usual
  score are radio groups, read as checked or not.
- Drawing out-of-bounds lines is pointer-only: the points go where the map is
  tapped, and there is no other way to place them. Choosing, limiting and
  deleting a line are buttons, and the map is named for what a tap will do.
- Changes to someone else's course (#381) are text: the course editor says how
  they go, and lists each unsent change, and each of the golfer's suggestions,
  as a line saying from what to what, with whether it goes straight in and
  where a suggestion stands in words. **Send changes** and **Discard changes**
  are named buttons, and what sending did is announced (a polite live region).
  On the admin's **Course suggestions** screen, **Approve** and **Decline** are
  named buttons, the decline reason is a labelled field ("Reason, to decline"),
  and a conflict or a missing reason is announced the same way. Jest covers the
  names and the text (`src/app/__tests__/course-suggestions.test.tsx`). The web
  suite doesn't show either, since the demo has no one else's course and no
  admin, and neither has been tried with VoiceOver or TalkBack or at the largest
  text size.
- The admin's **Course library** screen (#382) is text, labelled fields and named
  buttons. Each match's **Delete**, **Merge** and **Keep** is named with the
  course and its tees ("Delete Pine Hollow, White, Blue"), so two entries with one
  name are told apart by ear. The search is a labelled field ("Course name", then
  "Course to keep" in a merge), each confirm card says in words what will happen
  to which course, and its buttons name it ("Delete Pine Hollow", "Merge into
  Pine Hollow"). A refusal, a failed search and what was done are announced
  (polite live regions). Jest covers the names and the text
  (`src/app/__tests__/admin-course-library.test.tsx`). The web suite doesn't show
  it, since the demo has no admin, and it hasn't been tried with VoiceOver or
  TalkBack or at the largest text size.
- Adding a course from the course library (#383) is text and named buttons.
  Each match's **Add** is named with its distance and tees ("Add Pine Hollow,
  1.0 mi, White, Blue"), so two courses with one name are told apart by ear, and
  one already on the list says so in words. A failed search, a refused location
  and a map pick OpenStreetMap can't place are announced (polite live regions).
  A course in the list says in its hint that a long press takes it off. In a new
  course, a value a source filled is marked in words, not only in gold: a
  field's hint names the source ("From the scorecard photo. Check it against the
  card."), and a hole with a gold dot and border is named for it ("Hole 1 came
  from the scorecard photo: check it"). The map pick is pointer-only, and **Use where I’m
  standing** is the other way to give a location. Jest covers the names and the
  messages (`src/app/__tests__/course-library.test.tsx`). The web suite doesn't
  show the search, since the demo types its courses in, and none of it has been
  tried with VoiceOver or TalkBack or at the largest text size.
- Scanning a scorecard (#385) is a named button, **Scan the scorecard**, which
  is renamed **Reading the card…** and reads as disabled (`GhostButton`'s
  `disabled`, faded) while the photos are read. The notice before a first scan
  is a system alert with **Not now** and **Scan**. What went wrong (too many
  photos, an unreadable card, the day's limit, no signal, a scanner that won't
  open) is shown and announced with `announceForAccessibility`, since iOS has no
  live regions, and polite on Android; the scans left, at 3 or fewer, are text.
  In the draft it opens, a blank par is shown as `—` and a blank stroke index
  or yards field has `—` as its placeholder, each field still named by its hole,
  and an unnamed tee's chip says "Unnamed" and is named "Unnamed tee". The hint under **Save the course**
  says in words what's left. Jest covers the names, the disabled state, the
  announcement and the messages (`src/app/__tests__/course-library.test.tsx`).
  The scanner itself is the phone's own (VisionKit, or Google's on Android).
  The web build offers no scan, and none of it has been tried with VoiceOver or
  TalkBack or at the largest text size.
- Par and stroke index from OpenStreetMap (#386) are text and named buttons. On
  the import screen, what the map has and each change it would make are lines of
  text saying from what to what ("White tee, hole 3 par: 4 → 3"), a stroke index
  left for the golfer reading "→ blank". A course with more than one tee shows
  its tees as chips named for the tee ("Red tee"), read as selected or not (the course
  editor's chips, now one `TeeChips` component). **Fill them in**, **Suggest
  these 2 changes** and **Use these 2 changes** name what they do, and the
  new-course editor's way in is a named button, **Fill par and stroke index
  from OpenStreetMap**. A value it filled is marked in words like a scan's
  ("From OpenStreetMap. Check it against the card."). Jest covers the names and
  the text (`src/app/__tests__/accessible-controls.test.tsx`). The web suite
  passes the screen on its way to the course map without checking it, and none
  of it has been tried with VoiceOver or TalkBack or at the largest text size.
- Looking a course up online (#387) is a named button, **Look it up online**,
  offered only while the server has the lookup on, and the card's sentence says
  so in words ("Scan its scorecard, look it up online or type it in"). While it
  searches it is renamed **Looking it up…** and reads as disabled. The matches,
  under "From GolfCourseAPI.com", are text with a **Use** chip each, named with
  the course and its town ("Use Pine Hollow Golf Club, Asheboro, NC") so two
  courses with one name are told apart by ear, and renamed "Opening …" and
  disabled while that course is fetched. Finding nothing, no signal, a lookup
  turned off, a course gone or unusable, and a failure are shown and announced
  with `announceForAccessibility`, and polite on Android. In the draft it opens,
  a value it filled is marked in words like a scan's ("From the online lookup.
  Check it against the card.", "Hole 1 came from the online lookup: check it").
  Jest covers the names, the disabled states and the messages
  (`src/app/__tests__/course-library.test.tsx`). The web suite doesn't show it,
  since the demo types its courses in and the lookup is off, and none of it has
  been tried with VoiceOver or TalkBack or at the largest text size.
- Joining an outing (#568) opens the Outing screen on "Getting the outing…", which becomes
  "Couldn’t get the outing" with a **Try again** button, or the outing itself. Each change
  is announced with `announceForAccessibility`, and the two messages are polite on
  Android. Jest covers the announcements and the button
  (`src/store/__tests__/two-phones.test.tsx`). The web suite doesn't show it, since the
  demo doesn't sync, and it hasn't been tried with VoiceOver or TalkBack or at the largest
  text size.

Relevant tests and helpers:

- `src/app/__tests__/accessible-controls.test.tsx`
- `src/components/__tests__/primitives.test.tsx`
- `src/components/__tests__/TabBar.test.tsx`
- `src/theme/__tests__/contrast.test.ts`
- `src/theme/__tests__/themes.test.ts`
- `src/theme/__tests__/course-colors.test.ts`
- `src/theme/__tests__/type-scale.test.ts`
- `src/hooks/__tests__/useLargeText.test.ts`

The web preview is not the accessibility authority for this native app:
React Native Testing Library mounts the components that ship on iOS and
Android. The web suite (`tests/web`, see
[testing-and-ci.md](testing-and-ci.md#ui-regression-and-accessibility-web))
complements it on every pull request. axe checks each main screen against WCAG
2.1 A and AA, and the screen's accessibility tree (roles, names, states) is
committed as a text snapshot, so a renamed or unnamed control shows up as a
diff.

When it was introduced (October 2026), the web suite found:

- **Text fields had no accessible name.** `Field` showed its label as visible
  text only, so VoiceOver and TalkBack announced "text field" with no name.
  The label is now the input's accessible name, on native as well as web.
- **The tab bar wasn't a tab list,** so screen readers couldn't say "tab 2 of
  4". The bar is now `tablist`, and the current tab is marked selected.
- **Switches and disabled buttons had no state on web.** react-native-web
  ignores `accessibilityState`. Switches now use `aria-checked`, and disabled
  buttons use `Pressable`'s `disabled` prop. Both work on native too.
- **The Round live card overflowed at 320 px.** Its row now wraps, so the
  Enter scores button drops inside the card
  ([issue #72](https://github.com/jwh3times/PressGolf/issues/72); checked on an
  iPhone at a narrow display setting, October 2026).

Selected state on chips and option buttons is still exposed through
`accessibilityState` only. Native screen readers announce it, but web doesn't,
because ARIA doesn't allow `aria-selected` on a button and React Native has no
`aria-pressed`.

## Completed iOS validation

In September 2026, the app was tested in Expo Go on iOS with Larger
Accessibility Sizes enabled and the slider at maximum. Home, Format, Score,
Settle, Settings, and Outing were checked after fixing clipped labels, values,
ranks, buttons, status text, and undersized fixed controls.

A full VoiceOver flow was then completed on iOS hardware using swipe navigation:

1. Sign in.
2. Start a round.
3. Enter scores for several holes.
4. Read and complete settlement.
5. Post the result to the season ledger.

No blocking iOS screen-reader issue remained at the close of
[issue #10](https://github.com/jwh3times/PressGolf/issues/10).

Later features had the same iOS pass at maximum text size and with VoiceOver:

- Handicaps ([issue #57](https://github.com/jwh3times/PressGolf/issues/57),
  October 2026): iPhone 16 Pro, iOS 27.0. The Format tab's Handicaps card and
  pops rows, recalculating after a tee change, the roster's index field, and
  the outing's field pots. The Android half moved to issue #22.
- Card entry of presses and Wolf picks
  ([issue #39](https://github.com/jwh3times/PressGolf/issues/39), October 2026):
  the card grid's Wolf row and picker, including RESET, and adding and removing
  a press. Also switching Wolf on for a card from the Format tab.
- Card entry and the max-score controls
  ([issue #40](https://github.com/jwh3times/PressGolf/issues/40), November
  2026): entering a finished card in the Whole card grid and saving it, the
  keypad (10+ and its stepper, Pick up, Clear box), the Save card and Discard
  card prompts, Hole by hole's PICK UP chip, the max-score picker on Format,
  the roster and Field pots, and New round's Played-on date. The Android half
  is below.

## Completed Android validation

In November 2026 the maintainer repeated the device pass on an Android phone
([issue #22](https://github.com/jwh3times/PressGolf/issues/22)), and found
nothing to fix:

- At the maximum Android font size, Home, Format, Score, Settle, Settings, and
  Outing stayed usable, with no clipped or missing names, ranks, values, or
  money figures.
- With TalkBack and swipe navigation, a full flow completed: sign in, start a
  round, enter scores, settle, and post to the ledger. No control was unnamed,
  announced twice, skipped, or a trap, and the tab bar read each tab by name.
- The card entry and max-score checks above
  ([issue #40](https://github.com/jwh3times/PressGolf/issues/40)) passed with
  TalkBack and at the maximum font size, including New round's Played-on date,
  which on Android opens a dialog the tests don't cover.

The Android emulator run in the native nightly proves the journeys, not
TalkBack or how a physical screen renders, so a change to these screens still
needs the regression checklist below.

## Automated large-text pass

The native nightly ([testing-and-ci.md](testing-and-ci.md#native-smoke-workflow))
runs every journey flow (round, card entry, outing, handicaps) a second time at
the largest text size: iOS Dynamic Type `accessibility-extra-extra-extra-large`
on a simulator, and Android `font_scale` 2.0 on an emulator.

What it automates: each control a journey uses must still be found by its
accessible name, scrolled to, and tapped at maximum text size, and each value
it checks must still be on screen. A control that large text pushes
off-screen, under the tab bar, or out of reach fails the flow.

What still needs a device:

- **Screen readers.** Maestro reads the accessibility tree but does not drive
  VoiceOver or TalkBack, so announcement order, double announcements, and
  focus traps stay manual: the [regression checklist](#regression-checklist).
- **Physical rendering.** A label clipped mid-word or overlapping its
  neighbour can still be found and tapped, so it passes the flow. Truncation,
  safe areas, and how the screen reads at arm's length need a look on real
  hardware.
- **Screens no flow visits**, such as sign-in and the course editor.

## Native accessibility tree lint

Jest checks accessible names on the React tree, not what VoiceOver and
TalkBack are given. The native nightly's report job
([testing-and-ci.md](testing-and-ci.md#native-nightly-report)) reads the view
hierarchy Maestro captures at eight screens, on both platforms and at both
text sizes, and `scripts/a11y-lint.mjs` reports:

- **unlabelled:** a tappable control with no accessible text of its own or
  below it;
- **small-target:** a tap target under 44×44 pt on iOS or 48×48 dp on Android;
- **ambiguous:** two or more tappable controls on one screen sharing a name.

It is report-only and never fails the nightly. Accepted exceptions go in
`.maestro/a11y-allowlist.json`, a list of entries with a `rule`, a `label`
pattern, an optional `platform` and `screen` (`flow/checkpoint`) pattern, and
a `reason`, which is required.

Its limits:

- **It does not replace a screen-reader pass.** It reads names and sizes, not
  announcement order, focus, or whether a name makes sense.
- **iOS dumps carry no roles.** Maestro's iOS hierarchy has labels, bounds and
  states but nothing that says a node is a button. A label counts as a control
  on iOS when Android marks the same label tappable at the same screen and
  text size. So unlabelled controls are found on Android only, ambiguity is
  reported from Android, and a label iOS also shows as plain text (a player's
  initials as both row text and a chip) is skipped there.
- **Sizes are the drawn bounds.** `hitSlop` widens what a finger can hit
  without changing the bounds, so a control reported as small may still be
  comfortable to tap. Say so in the allowlist entry's reason if you accept it.
  Steppers, game switches, the hole dots and the header text links are accepted
  this way: each sets a `hitSlop` that brings its touch area to
  `MIN_TAP_TARGET` (48, in `src/theme/tokens.ts`). The tap for par on a blank
  score (#254) is accepted short of that: its slop makes it 48 high, but the
  steppers either side leave it only about 34 wide. The slop is honoured where
  it reaches past the control's parent on iOS: checked by hand on an iPhone on
  2026-10-13, along with the chips, whose tap boxes overlap the space around
  their pills. On Android, only the tap for par's slop has been checked, on
  the emulator in November 2026 (#334): taps just above and below the number
  entered par. The chips haven't been checked on Android.
- **Controls cut off by the screen edge are skipped**, since their visible
  size says nothing.
- **Only the eight checkpoint screens are covered**, in the state the flow
  reaches them.

## Regression checklist

For a control, typography, or layout change:

1. Run `npm run test:coverage`.
2. Set the platform text size to its maximum accessibility setting.
3. Check Home, Format, Score (both Hole by hole and Whole card), Settle,
   Settings, and Outing in portrait.
4. Confirm important text reflows rather than truncates, score entry remains
   possible, settlement amounts remain readable, and the tab bar does not cover
   content.
5. Navigate the changed flow with VoiceOver or TalkBack using swipe navigation,
   not direct taps.
6. Record the platform, OS version, device, build type, and result in the pull
   request or issue.

Use font-growth caps only for genuinely fixed controls or dense score-grid
elements. Prefer reflowing or stacking content so body copy can honor the
user's chosen text size.
