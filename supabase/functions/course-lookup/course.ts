// What `course-lookup` makes of a course from GolfCourseAPI.com (#387, spec #376).
//
// The API gives a course's tees in a `male` list and a `female` one, each tee with its
// ratings and its holes' par, yardage and handicap (the stroke index). This puts them in
// the shape the scorecard scan reads a card into, so `draftFrom` checks them by the
// same rules: a value out of range, or a stroke index two holes share, comes back null,
// for the golfer to type. Plain TypeScript, so the app's Jest suite tests it as it is
// and Deno runs the same file.
import { draftFrom, type TeesDraft } from '../_shared/tees.ts';

/** A course as the lookup gives it to the phone, to open as a draft. */
export interface LookedUp {
  name: string | null;
  location: { lat: number; lng: number } | null;
  card: TeesDraft;
}

type Fields = Record<string, unknown>;

const list = (value: unknown): Fields[] => (Array.isArray(value) ? (value as Fields[]) : []);

/** A tee from the API, in the shape a scan reads one into: a women's tee named as one. */
function reading(tee: Fields, women: boolean) {
  const holes = list(tee.holes);
  return {
    name: women && typeof tee.tee_name === 'string' ? `${tee.tee_name.trim()} (women’s)` : tee.tee_name,
    slope: tee.slope_rating,
    rating: tee.course_rating,
    yards: holes.map((hole) => hole?.yardage),
    par: holes.map((hole) => hole?.par),
    strokeIndex: holes.map((hole) => hole?.handicap),
  };
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * The club's name, with the course's after it when the club's doesn't already hold it,
 * as "Pinehurst Resort, No. 2"; null when the API gives neither.
 */
function nameOf(found: Fields): string | null {
  const club = text(found.club_name);
  const course = text(found.course_name);
  if (!club || !course) return club || course || null;
  return club.toLowerCase().includes(course.toLowerCase()) ? club : `${club}, ${course}`;
}

const degrees = (value: unknown, limit: number): number | null =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit ? value : null;

/** Where the course is, when the API has coordinates for it on the globe. */
function placeOf(found: Fields): LookedUp['location'] {
  const location = (found.location ?? {}) as Fields;
  const lat = degrees(location.latitude, 90);
  const lng = degrees(location.longitude, 180);
  return lat === null || lng === null ? null : { lat, lng };
}

/** A course a search found, for the golfer to pick. */
export interface Match {
  id: string;
  name: string;
  /** Its town and state, as "Asheboro, NC"; empty when the API has neither. */
  place: string;
}

/** The most matches a search gives the phone: past it, the golfer adds to the name. */
const MAX_MATCHES = 10;

/** An id as the API writes one: 8 of its letters and digits, in lower case. */
const COURSE_ID = /^[0-9abcdefghjkmnpqrstvwxyz]{8}$/;

/** A search's courses, as the API ranks them, each one that has an id and a name. */
export function matchesFrom(search: unknown): Match[] {
  const courses = list(((search ?? {}) as Fields).courses);
  const matches: Match[] = [];
  for (const found of courses) {
    const id = text(found?.id);
    const name = nameOf(found ?? {});
    if (!COURSE_ID.test(id) || !name) continue;
    const location = (found.location ?? {}) as Fields;
    matches.push({ id, name, place: [text(location.city), text(location.state)].filter(Boolean).join(', ') });
    if (matches.length === MAX_MATCHES) break;
  }
  return matches;
}

/** Fewer letters than the library search takes, or more than a course's name has. */
const SEARCH_LENGTH = [2, 80] as const;

export type Ask = { kind: 'status' } | { kind: 'search'; term: string } | { kind: 'course'; id: string };

/**
 * What the phone asks, checked: nothing, to learn whether the lookup is on; a name to
 * search for; or the id of the course it picked from a search.
 */
export function checkRequest(body: unknown): { ok: true; ask: Ask } | { ok: false; reason: string } {
  const request = (body ?? {}) as Fields;
  if (request.search !== undefined && request.course !== undefined) return { ok: false, reason: 'Search, or fetch a course: not both.' };
  if (request.search !== undefined) {
    const term = text(request.search);
    if (term.length < SEARCH_LENGTH[0] || term.length > SEARCH_LENGTH[1]) {
      return { ok: false, reason: `Search with ${SEARCH_LENGTH[0]} to ${SEARCH_LENGTH[1]} letters of the course’s name.` };
    }
    return { ok: true, ask: { kind: 'search', term } };
  }
  if (request.course !== undefined) {
    const id = text(request.course).toLowerCase();
    return COURSE_ID.test(id) ? { ok: true, ask: { kind: 'course', id } } : { ok: false, reason: 'That isn’t a course the lookup found.' };
  }
  return { ok: true, ask: { kind: 'status' } };
}

/** The course as a draft, checked; null when it has no tee to make one from. */
export function lookedUp(course: unknown): LookedUp | null {
  const found = (course ?? {}) as Fields;
  const tees = (found.tees ?? {}) as Fields;
  // Each list on its own, so the checks' cap on tees can't cut the women's off the end;
  // the women's are held to the men's hole count, as one course has one.
  const men = draftFrom({ holeCount: null, tees: list(tees.male).map((tee) => reading(tee, false)) });
  const women = draftFrom({ holeCount: men?.holeCount ?? null, tees: list(tees.female).map((tee) => reading(tee, true)) });
  const holeCount = men?.holeCount ?? women?.holeCount;
  if (!holeCount) return null;
  const card = { holeCount, tees: [...(men?.tees ?? []), ...(women?.tees ?? [])] };
  return { name: nameOf(found), location: placeOf(found), card };
}
