/**
 * What a phone does when the admin has deleted or merged a library course (#382).
 *
 * The server moves everything on a merged course to the kept one in one go, and a
 * deleted course had nothing on it. A phone still holding the removed course would
 * show it, and push it back, which the server refuses. So before every push the phone
 * reads `course_removals` for the courses it holds, and this applies them: the kept
 * course takes the removed one's place, its rounds and outings with it, renumbered as
 * the server renumbered them, and the golfer's own hole notes too. The organiser's
 * notes come back with the next shared pull. A deleted course is dropped, unless a
 * round on this phone is on it: then it stays, marked `removed`, for that round, which
 * the server can no longer take, and `toRows` leaves them both out.
 *
 * Kept pure, like `move-notices`, and safe to apply again: once applied, a removal
 * matches nothing this phone holds.
 */
import { isOwnNote, MAX_NOTE } from '../domain/course-map';
import type { Course, HoleNote } from '../domain/types';
import type { Documents } from './rows';

/** A row of `course_removals`. */
export interface CourseRemoval {
  removed: string;
  /** Null when the course was deleted. */
  kept: string | null;
  /** The versions the two courses were on at the merge. */
  kept_was: number | null;
  removed_was: number | null;
}

type Held = Pick<Documents, 'courses' | 'rounds' | 'outings'> & { hiddenCourses?: string[] };

/**
 * `held` with `removals` applied, in the order the server made them. `library` has
 * each kept course the phone doesn't hold yet, from the library. The same object when
 * nothing applies.
 */
export function followRemovals<T extends Held>(held: T, removals: readonly CourseRemoval[], library: readonly Course[]): T {
  // Notes on a course merged into one that was itself merged later, on their way to the last.
  const carrying = new Map<string, HoleNote[]>();
  return removals.reduce((next, removal) => (removal.kept === null ? deleted(next, removal.removed) : mergedInto(next, removal, removal.kept, library, carrying)), held);
}

function isOn(held: Held, courseId: string): boolean {
  return held.rounds.some((r) => r.courseId === courseId) || held.outings.some((o) => o.courseId === courseId);
}

function deleted<T extends Held>(held: T, removed: string): T {
  const course = held.courses.find((c) => c.id === removed);
  if (!course || course.removed) return held;
  if (isOn(held, removed)) return { ...held, courses: held.courses.map((c) => (c.id === removed ? { ...c, removed: true as const } : c)) };
  return {
    ...held,
    courses: held.courses.filter((c) => c.id !== removed),
    ...(held.hiddenCourses ? { hiddenCourses: held.hiddenCourses.filter((id) => id !== removed) } : {}),
  };
}

function mergedInto<T extends Held>(held: T, removal: CourseRemoval, kept: string, library: readonly Course[], carrying: Map<string, HoleNote[]>): T {
  const { removed } = removal;
  const keptWas = removal.kept_was ?? 1;
  const removedWas = removal.removed_was ?? 1;
  const from = held.courses.find((c) => c.id === removed);
  const holdsKept = held.courses.some((c) => c.id === kept);
  // The kept course's rounds being played on the version it had move up with it.
  const bumps = held.rounds.some((r) => r.courseId === kept && r.status === 'active' && r.courseVersion === keptWas);
  const passing = carrying.get(removed) ?? [];
  if (!from && !isOn(held, removed) && !bumps && passing.length === 0) return held;

  const rounds = held.rounds.map((r) => {
    if (r.courseId === kept && r.status === 'active' && r.courseVersion === keptWas) return { ...r, courseVersion: keptWas + removedWas + 1 };
    if (r.courseId === removed) return { ...r, courseId: kept, courseVersion: keptWas + (r.courseVersion ?? removedWas) };
    return r;
  });
  const outings = held.outings.map((o) => (o.courseId === removed ? { ...o, courseId: kept } : o));

  const carried = [...(from?.notes ?? []).filter(isOwnNote), ...passing];
  carrying.delete(removed);
  const target = held.courses.find((c) => c.id === kept) ?? library.find((c) => c.id === kept);
  const lands = holdsKept || from !== undefined || isOn(held, removed) || passing.length > 0;
  // A kept course that was itself removed later isn't in the library: its notes wait for the next step.
  if (!target && lands && carried.length > 0) carrying.set(kept, carried);
  const courses = [
    ...held.courses.flatMap((c) => (c.id === removed ? [] : c.id === kept ? [withNotes(c, carried)] : [c])),
    ...(!holdsKept && target && lands ? [withNotes(target, carried)] : []),
  ];

  const hidden = held.hiddenCourses;
  const hiddenCourses = hidden && (holdsKept ? hidden.filter((id) => id !== removed) : hidden.map((id) => (id === removed ? kept : id)));

  return { ...held, rounds, outings, courses, ...(hiddenCourses ? { hiddenCourses } : {}) };
}

/** `course` with `carried` added to its own notes, as the server merged them. */
function withNotes(course: Course, carried: HoleNote[]): Course {
  if (carried.length === 0) return course;
  const notes = course.notes.map((note) => {
    const other = isOwnNote(note) ? carried.find((c) => c.number === note.number) : undefined;
    if (!other || other.text === note.text || note.text.length + 1 + other.text.length > MAX_NOTE) return note;
    return { ...note, text: `${note.text}\n${other.text}` };
  });
  const added = carried.filter((c) => !course.notes.some((n) => isOwnNote(n) && n.number === c.number));
  // By hole, the golfer's own note first, as the phone keeps them.
  const all = [...notes, ...added].sort((a, b) => a.number - b.number || Number(!isOwnNote(a)) - Number(!isOwnNote(b)));
  return { ...course, notes: all };
}
