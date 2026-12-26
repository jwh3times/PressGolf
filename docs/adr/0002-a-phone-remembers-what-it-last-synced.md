---
status: proposed
---

# A phone remembers what it last synced

One account can be signed in on two phones. At its first sync after starting, a phone that already
held data used to send all of it and delete whatever the account had that it lacked, so opening
Press on the phone that was behind deleted rounds posted on the other (#527). We decided that each
phone saves what it last synced, for the account that synced it, and compares both sides with that
record. That lets it tell something it deleted from something it never had, which neither the
phone nor the server could say before.

At first sync, per item:

| Since this phone last synced | What happens |
|---|---|
| Added on another phone | It comes to this phone |
| Deleted on this phone | It's deleted from the account |
| Deleted on another phone, unchanged here | It's removed from this phone |
| Changed on one phone only | The change stays |
| Changed on both | The phone that syncs last wins |
| Deleted on one phone, changed on the other | It's kept, with whatever it needs, as a round its group and players |

Scores, junk and Wolf picks are compared box by box. A round's set-up (its players, games, stakes,
sides and presses) is one item, because mixing two phones' sides could put a player on both teams,
and whether it's posted is another. An outing with its field and pots is one item. So is each
player, club, hole note and mark, and on a course its tees together, each green and each hazard.

## Considered options

- **Whichever phone is asking wins.** What we did, and dropped: it treats "never had it" as
  "deleted it", and loses real rounds without a word.
- **The newest edit wins.** Rejected: nothing records when an edit was made. The phone keeps no edit
  times and the server's `updated_at` doesn't move on an edit. It would also need the phones'
  clocks to agree.
- **Keep what the phone lacks on the server, and don't bring it down.** Rejected: it stops the loss,
  but the two phones stay different, and something deleted offline comes back.
- **Record deletions on the server.** Rejected for now: it needs a table, access rules, a migration
  and a step in account deletion, and all it adds is safety beside a phone on an older build. If
  this ships after the store launch, that reason no longer holds.

## Consequences

- **It has to ship before the store launch.** A phone on v1.6.0 still deletes what it lacks, and an
  updated phone then reads that as a deletion and removes its own copy. Press can't force an
  update, so testers with two phones update both before opening it.
- A phone with no record, as on its first sync after updating, deletes nothing on either side. Its
  copy wins where the two differ, except that a blank never replaces a score, and a round takes the
  account's set-up when that has all of this phone's players and more.
- An account that comes back with no groups, rounds, outings or hole notes removes nothing from a
  phone, and that phone sends its copy back up. Courses don't count, because **Erase my data**
  leaves the ones the account added in the library (#514). So erasing on one phone doesn't empty
  another; what it should do is #517's to decide.
- A phone that stays open checks the account before it deletes something, because the other phone
  may have changed it since. A round or group is deleted in one step, so that a sync cut short
  can't leave half of one, which would look like an edit.
- The app's saved data roughly doubles, by about 1.3 KB a round (measured December 2026).
- Cards shared between accounts keep their own rules. So does the course library: the newest version
  of a course wins, and a course never leaves it because a phone lacks it. Within one version, the
  greens, hole maps and names of a course the account added are compared with the record like
  anything else, since changing them doesn't make a new version.
