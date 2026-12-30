# Press

Press scores and settles golf side games. These are the words that matter in a round's life, in a
player's bag, and when several accounts share a day.

## Language

**Posted**:
A round closed and counted in the season ledger.

**Abandoned**:
A round closed without being posted, so it never counts in the season ledger.
_Avoid_: cancelled, discarded (discarding a card deletes it)

**Tournament round**:
A round this phone has marked as played under the Rules, a competition or a round for a handicap, where Press shows no club suggestions and not where to aim. Each phone chooses for itself, so the same round can be a tournament round on one phone and not on another; any other round shows them. Not the same as counting in the season ledger, which only a posted round does.
_Avoid_: counted round, practice round, real round, competitive round

**Solo round**:
A round with one player, and so no games: it keeps the card and posts like any other round, adding a round played and nothing won or lost to the season ledger.
_Avoid_: practice round, single round

**Mark**:
Where a player's ball lay when they stood at it during a round, with the club they were about to hit, or that it wasn't a full swing, or that the ball was on the green.
_Avoid_: pin, waypoint

**Tracked shot**:
One of a player's own full swings, from its mark to their next mark on the same hole, with the club they picked. Only the bag's owner tracks, and only their own shots.
_Avoid_: shot (on its own, a stroke on the scorecard)

**Carry**:
How far a club sends the ball in the air on a full swing, before it rolls. A tracked shot measures where the ball stopped, so its carry is inferred.
_Avoid_: distance (ambiguous between carry and where the ball stopped)

**Typed carry**:
The carry a player entered for a club in their bag: the one the club suggestions use.
_Avoid_: bag distance, manual carry

**Counting tracked shot**:
A tracked shot that counts towards its club: from a round that has closed, clean enough to trust, and among the club's latest. A club's tracked carry and measured spread come from these alone.
_Avoid_: valid shot, a bare "counts" (a posted round counts in the season ledger)

**Tracked carry**:
The middle carry of a club's counting tracked shots, shown beside its typed carry. It becomes the typed carry only when the player chooses to use it.
_Avoid_: real carry, average carry, actual distance

**Measured spread**:
How far a club's carries stray, measured from its counting tracked shots. The club suggestions use it for that club in place of the usual score's.
_Avoid_: dispersion, consistency, distance spread

**Usual score**:
How a player usually scores over 18 holes, in bands from the 70s to 100s or more, which sets how widely the club suggestions spread their shots.
_Avoid_: handicap (the index it may start from), skill level

**Course**:
One real golf course: a single record in Press that every account playing it uses, owned by no account.
_Avoid_: my course, a copy of a course

**Course library**:
Every course in Press, which any golfer can search to find the one they are playing.
_Avoid_: shared course database, catalogue, directory, published courses

**Course version**:
A course as it stood between two changes to it. A round is played on one course version and keeps it when the course changes; older versions are kept in an archive. Its organiser can move a round that hasn't been posted onto the newest version; a posted round's version never changes.
_Avoid_: snapshot, copy, revision

**Suggestion**:
A set of changes to a course someone else created, from one golfer, that waits for the admin to approve or decline. A gap filled or a tee added isn't one: it goes straight in.
_Avoid_: edit request, proposal, pending change

**Admin**:
The account that approves or declines suggestions, and deletes courses from the course library or merges two entries for the same course into one. There is one, the maintainer's.
_Avoid_: moderator, keeper

**Tee card**:
One tee's hole-by-hole par, stroke index and yards. Slope and rating belong to the tee, not to its tee card.
_Avoid_: card (a round's scorecard), scorecard

**Read score**:
A score filled in from a photo of a round's card, which the golfer hasn't yet changed or vouched for by saving the card. Once the card is saved, it's a score like any other.
_Avoid_: scanned score, OCR score, unverified score

**Hole note**:
A golfer's sentence or two about one hole of a course, for their own group. It's its author's, not part of the course: they alone change it, and the guests of an outing they organise read it on that outing's course only, never on the organiser's other courses.
_Avoid_: course note, yardage note

**Organiser**:
The account that created an outing and shares it by its code; owns the outing's group and rounds, but not its course. Of a round with no outing, the account that started it.
_Avoid_: host, owner (owner is any row's account)

**Guest**:
An account that joined someone else's outing with its code; may score on its cards but owns none of the organiser's rows.
_Avoid_: member (a membership is the row; the organiser has one too), player (a player is a name on a roster)

**Catch-up**:
A phone and its account comparing what each changed since they last agreed, so both end up with the same season. It happens when Press starts, at sign-in, and on coming back to the app after a while. Not the same as a backup, which only sends this phone's changes.
_Avoid_: refresh, first contact, full sync

**Detached**:
Of an outing on a guest's phone: its organiser deleted their account, so it's gone from the server, and this copy stays readable and no longer syncs.
_Avoid_: orphaned, archived

**Move notice**:
What an account's deletion leaves anyone holding its day or group: an outing that has gone, or a new id for a group or player they hold. Where the guest's own rows stay on that group, the server has a copy under the same new id. Courses never move: no account owns one.
