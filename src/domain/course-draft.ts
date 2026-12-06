/**
 * A draft course (#383): a new course in the course editor before the golfer saves it.
 *
 * Every way of creating a course ends here: typing it in, a scan of the scorecard
 * (#385), OpenStreetMap's par and stroke index (#386), and the online lookup (#387). A
 * value one of those filled carries a mark of where it came from until the golfer confirms it, by changing it or
 * by saying the lot is right. A value a source couldn't give stays blank: a draft's
 * par, stroke index or yards of 0 is a blank, and so is an empty tee name. Nothing in a
 * draft reaches the course library until it's saved, and it can't be saved with a
 * blank par or stroke index, a tee with no name, or no location.
 */
import { courseChanges, type CourseChange } from './course-changes';
import { makeId } from './factory';
import type { Course, LatLng, Tee } from './types';

export type CourseSource = 'scan' | 'osm' | 'lookup';

export const SOURCE_NAMES: Record<CourseSource, string> = {
  scan: 'the scorecard photo',
  osm: 'OpenStreetMap',
  lookup: 'the online lookup',
};

/** Where a draft's values came from, by field, until the golfer confirms them. */
export type SourceMarks = Record<string, CourseSource>;

export interface CourseDraft {
  course: Course;
  marks: SourceMarks;
}

export const courseField = (field: 'name' | 'location') => `course:${field}`;
export const teeField = (tee: string, field: 'name' | 'slope' | 'rating') => `tee:${tee}:${field}`;
export const holeField = (tee: string, number: number, field: 'par' | 'strokeIndex' | 'yards') => `hole:${tee}:${number}:${field}`;

/** The field a change is to, as a mark names it; null for one no mark is on. */
function fieldOf(change: CourseChange): string | null {
  switch (change.kind) {
    case 'course':
      return courseField(change.field);
    case 'tee':
      return teeField(change.tee, change.field);
    case 'hole':
      return holeField(change.tee, change.number, change.field);
    default:
      return null;
  }
}

/** The draft with `course` in it: a value the golfer changed is theirs now, so its mark goes. */
export function edited(draft: CourseDraft, course: Course): CourseDraft {
  const changed = new Set(courseChanges(draft.course, course).map(fieldOf));
  const marks = Object.fromEntries(Object.entries(draft.marks).filter(([field]) => !changed.has(field)));
  return { course, marks };
}

/** The source of the first marked field among `fields`, if any is. */
export function markOn(marks: SourceMarks, ...fields: string[]): CourseSource | null {
  for (const field of fields) if (marks[field]) return marks[field];
  return null;
}

/** What the draft still needs before it can be saved, in words, in the order to do it; none when it's ready. */
export function stillNeeded(draft: CourseDraft): string[] {
  const { course } = draft;
  const needs: string[] = [];
  if (course.name.trim() === '') needs.push('give it a name');
  if (course.tees.some((tee) => tee.name.trim() === '')) needs.push('name every tee');
  if (course.tees.some((tee) => tee.holes.some((hole) => !hole.par || !hole.strokeIndex))) {
    needs.push('fill in every hole’s par and stroke index');
  }
  // Two holes with one index put the pops on the wrong holes: a new course doesn't start that way.
  if (course.tees.some((tee) => repeatsAnIndex(tee))) needs.push('give each hole on a tee its own stroke index');
  if (!course.location) needs.push('say where it is');
  return needs;
}

/** Whether two holes on the tee have one stroke index. Blanks aren't an index yet. */
function repeatsAnIndex(tee: Tee): boolean {
  const indexes = tee.holes.map((hole) => hole.strokeIndex).filter((index) => index > 0);
  return new Set(indexes).size !== indexes.length;
}

/** Whether the draft has everything saving needs. */
export function canSave(draft: CourseDraft): boolean {
  return stillNeeded(draft).length === 0;
}

/** A course's location as the editor says it. */
export function describePlace(location: LatLng | null | undefined): string {
  if (!location) return 'No location yet.';
  return `At ${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}.`;
}

/** One hole as a source gives it: null where it has nothing (#386). */
export interface TeeCardHole {
  number: number;
  par: number | null;
  strokeIndex: number | null;
}

/** The fields of the tee `teeId` that a tee card has a value for. */
function teeCardFields(teeId: string, card: TeeCardHole[]): string[] {
  return card.flatMap((hole) => [
    ...(hole.par === null ? [] : [holeField(teeId, hole.number, 'par')]),
    ...(hole.strokeIndex === null ? [] : [holeField(teeId, hole.number, 'strokeIndex')]),
  ]);
}

/**
 * `course` with a card's par and stroke index on one tee (#386). OpenStreetMap has one
 * of each per hole, not per tee, so the golfer says which tee it is. A hole the card
 * has nothing for stays as it was, and so does every other tee.
 */
export function withTeeCard(course: Course, teeId: string, card: TeeCardHole[]): Course {
  return {
    ...course,
    tees: course.tees.map((tee) => {
      if (tee.id !== teeId) return tee;
      const holes = tee.holes.map((hole) => {
        const given = card.find((h) => h.number === hole.number);
        if (!given) return hole;
        return { ...hole, par: given.par ?? hole.par, strokeIndex: given.strokeIndex ?? hole.strokeIndex };
      });
      return { ...tee, holes };
    }),
  };
}

/**
 * A new course with a card's par and stroke index on one tee, each value it gave marked
 * as from OpenStreetMap until the golfer confirms it (#386). A typed-in course starts
 * with a guess for every hole, so the card replaces what it has a value for; the marks
 * show the golfer which values those are.
 */
export function draftWithTeeCard(draft: CourseDraft, teeId: string, card: TeeCardHole[]): CourseDraft {
  if (!draft.course.tees.some((tee) => tee.id === teeId)) return draft;
  const marks = { ...draft.marks };
  for (const field of teeCardFields(teeId, card)) marks[field] = 'osm';
  // A hole the map has no index for keeps its own, unless the map gave that index to
  // another hole: then it's blank, for the golfer to type, rather than a repeat.
  const given = new Set(card.flatMap((hole) => (hole.strokeIndex === null ? [] : [hole.strokeIndex])));
  const filled = withTeeCard(draft.course, teeId, card);
  const course = {
    ...filled,
    tees: filled.tees.map((tee) => {
      if (tee.id !== teeId) return tee;
      const holes = tee.holes.map((hole) => {
        const mapped = card.some((h) => h.number === hole.number && h.strokeIndex !== null);
        return !mapped && given.has(hole.strokeIndex) ? { ...hole, strokeIndex: 0 } : hole;
      });
      return { ...tee, holes };
    }),
  };
  return { course, marks };
}

/** The tees a scorecard scan read, as the server checked them (#384): null for anything it couldn't read. */
export interface ReadTees {
  holeCount: 9 | 18;
  tees: {
    name: string | null;
    slope: number | null;
    rating: number | null;
    holes: { number: number; par: number | null; strokeIndex: number | null; yards: number | null }[];
  }[];
}

/**
 * A new course from what a scan of its scorecard read (#385). Every value the photos
 * gave is marked as read from them until the golfer confirms it; everything else is
 * blank, for the golfer to type, never filled in for them.
 */
export function draftFromScan(name: string, read: ReadTees, now: number = Date.now()): CourseDraft {
  return draftFromRead(name, read, 'scan', now);
}

/** A course the online lookup found (#387): its tees as GolfCourseAPI.com gave them, checked like a scan's. */
export interface LookedUpCourse {
  name: string | null;
  location: LatLng | null;
  card: ReadTees;
}

/**
 * A new course from the online lookup (#387): its name, location and tees, each value
 * marked as from the lookup until the golfer confirms it. A name or location the
 * lookup hadn't is left for the golfer to give, like every other blank.
 */
export function draftFromLookup(found: LookedUpCourse, now: number = Date.now()): CourseDraft {
  const draft = draftFromRead(found.name ?? '', found.card, 'lookup', now);
  const marks = { ...draft.marks };
  if (found.name) marks[courseField('name')] = 'lookup';
  if (found.location) marks[courseField('location')] = 'lookup';
  const course = found.location ? { ...draft.course, location: found.location } : draft.course;
  return { course, marks };
}

/** A new course from tees a source read, every value it gave marked as from it. */
function draftFromRead(name: string, read: ReadTees, source: CourseSource, now: number): CourseDraft {
  const marks: SourceMarks = {};
  const mark = (field: string, value: unknown) => {
    if (value !== null && value !== undefined) marks[field] = source;
  };
  const tees = read.tees.map((scanned): Tee => {
    const id = makeId('t');
    mark(teeField(id, 'name'), scanned.name);
    mark(teeField(id, 'slope'), scanned.slope);
    mark(teeField(id, 'rating'), scanned.rating);
    const holes = Array.from({ length: read.holeCount }, (_, i) => {
      const hole = scanned.holes.find((h) => h.number === i + 1);
      mark(holeField(id, i + 1, 'par'), hole?.par);
      mark(holeField(id, i + 1, 'strokeIndex'), hole?.strokeIndex);
      mark(holeField(id, i + 1, 'yards'), hole?.yards);
      return { number: i + 1, par: hole?.par ?? 0, strokeIndex: hole?.strokeIndex ?? 0, yards: hole?.yards ?? 0 };
    });
    return { id, name: scanned.name ?? '', slope: scanned.slope, rating: scanned.rating, holes };
  });
  return {
    course: { id: makeId('c'), name, tees, greens: [], features: [], notes: [], createdAt: now },
    marks,
  };
}
