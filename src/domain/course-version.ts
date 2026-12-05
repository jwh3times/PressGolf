/**
 * Course versions (#377, ADR 0001).
 *
 * A course is one record in the course library, and anything that scores a round
 * can change on it: a tee added, a par or stroke index corrected, a slope or
 * rating filled in. So that a posted round never changes when its course does,
 * a round records the version of its course current when it started, and every
 * change to the scoring state archives the state it replaces under the version
 * it had. Settlement, the season ledger and course handicaps read a round's
 * course through `asPlayed`, so they see the tees it was played on. Nothing
 * copies a course or a tee card into a round.
 *
 * The scoring state is the tees: which tees there are, each one's name, slope and
 * rating, and its tee card (par, stroke index and yards). The course's own name, its
 * location, greens, map and notes change in place.
 */
import type { Course, CourseVersion, Round, Tee } from './types';

/** The version a course is on now. A course saved before versions is on its first. */
export function currentVersion(course: Course): number {
  return course.version ?? 1;
}

/** The version a round is played on. One saved before versions plays the course as it is now. */
export function roundVersion(round: Round, course: Course): number {
  return round.courseVersion ?? currentVersion(course);
}

/**
 * The course as `round` played it: its tees as they stood at the round's version.
 * The course itself when the round is on the current version, or its version
 * isn't on this phone.
 */
export function asPlayed(course: Course, round: Round): Course {
  const version = roundVersion(round, course);
  if (version === currentVersion(course)) return course;
  const archived = course.versions?.find((v) => v.version === version);
  return archived ? { ...course, tees: archived.tees } : course;
}

/**
 * `round`, ready to be put on `teeId`. A tee its course version doesn't have, but the
 * course has now (one added since the round started), moves the round onto the current
 * version: choosing it is choosing the course as it is now, with every change made
 * since. A posted or abandoned round never moves.
 */
export function forTee(round: Round, course: Course, teeId: string): Round {
  if (round.status !== 'active') return round;
  const played = asPlayed(course, round).tees.some((t) => t.id === teeId);
  if (played || !course.tees.some((t) => t.id === teeId)) return round;
  return { ...round, courseVersion: currentVersion(course) };
}

/** Whether `round` is being played on an earlier version of its course than the current one (#379). */
function playsEarlierVersion(round: Round, course: Course): boolean {
  return round.status === 'active' && roundVersion(round, course) < currentVersion(course);
}

/**
 * Why a round playing an earlier version can't move onto the newest (#379): a tee one
 * of its day's groups plays from has gone from the course, or a group of its day was
 * posted on an earlier version, whose pots would then read two cards.
 */
export type StuckReason = 'tee gone' | 'group posted';

/** Moving a round, with the rest of its day, onto the newest version of its course. */
export type VersionMove = { version: number; rounds: Round[] } | { stuck: StuckReason };

/**
 * `rounds` with `round` on its course's current version (#379), and every other group
 * of its outing too, so the day's pots read one card. Pops stay as they are until
 * someone recalculates them. Null when `round` isn't playing an earlier version; a
 * posted or abandoned round never moves.
 */
export function toNewestVersion(rounds: Round[], round: Round, course: Course): VersionMove | null {
  if (!playsEarlierVersion(round, course)) return null;
  const day = round.outingId == null ? [round] : rounds.filter((r) => r.outingId === round.outingId);
  const version = currentVersion(course);
  if (day.some((r) => r.status !== 'active' && roundVersion(r, course) < version)) return { stuck: 'group posted' };
  const moving = new Set(day.filter((r) => playsEarlierVersion(r, course)).map((r) => r.id));
  const used = day
    .filter((r) => moving.has(r.id))
    .flatMap((r) => [r.teeId, ...Object.values(r.playerTees)])
    .filter((id): id is string => id != null);
  if (!used.every((id) => course.tees.some((t) => t.id === id))) return { stuck: 'tee gone' };
  return { version, rounds: rounds.map((r) => (moving.has(r.id) ? { ...r, courseVersion: version } : r)) };
}

/** What a round's score reads from the course, comparable as one value. */
function scoringState(tees: Tee[]): string {
  return JSON.stringify(
    tees.map((tee) => ({
      id: tee.id,
      name: tee.name,
      slope: tee.slope,
      rating: tee.rating,
      holes: tee.holes.map((h) => ({ number: h.number, par: h.par, strokeIndex: h.strokeIndex, yards: h.yards })),
    })),
  );
}

/**
 * `after`, a change to `before`, as the course should keep it. A change that scores
 * a round archives `before`'s tees under its version and moves the course to the
 * next one. Any other change is made in place. Hands back `after` itself when the
 * scoring state is the same.
 */
export function withScoringChange(before: Course, after: Course): Course {
  if (scoringState(before.tees) === scoringState(after.tees)) return after;
  const replaced: CourseVersion = { version: currentVersion(before), tees: before.tees };
  return {
    ...after,
    version: currentVersion(before) + 1,
    versions: [...(before.versions ?? []), replaced],
  };
}
