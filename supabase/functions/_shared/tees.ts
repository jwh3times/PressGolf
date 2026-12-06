// The checks a draft of a course's tees passes on its way to the phone, shared by
// `read-scorecard` (#384) and `course-lookup` (#387). Plain TypeScript with no imports, so
// the app's Jest suite tests it as it is and Deno runs the same file.
//
// What comes in, from a model reading a photo or from GolfCourseAPI.com, is in the shape
// `read-scorecard`'s `CARD_SCHEMA` describes: per tee, a name, slope and rating, and its
// yards, par and stroke index as rows in hole order. `draftFrom` checks every value: a par
// of 3 to 6, a stroke index that is one of the holes and not repeated on its tee, a slope
// of 55 to 155, a rating plausible for the hole count, yards a hole could be. A value that
// fails is null, never a guess, and the golfer types it.

export interface HoleDraft {
  number: number;
  par: number | null;
  strokeIndex: number | null;
  yards: number | null;
}

export interface TeeDraft {
  name: string | null;
  slope: number | null;
  rating: number | null;
  holes: HoleDraft[];
}

/**
 * The tees a scan read, for the golfer to check: each with its name, slope and rating
 * and its tee card, every value the photos gave and the checks passed, the rest null.
 */
export interface TeesDraft {
  holeCount: 9 | 18;
  tees: TeeDraft[];
}

/** More tee rows than any scorecard prints: past it is a misreading. */
const MAX_TEES = 12;

const integer = (value: unknown, low: number, high: number): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high ? value : null;

/** Course rating to one decimal: about 55 to 85 for 18 holes, half that for 9. */
function rating(value: unknown, holeCount: 9 | 18): number | null {
  const [low, high] = holeCount === 18 ? [55, 85] : [27, 43];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high) return null;
  return Math.round(value * 10) / 10;
}

function name(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 40);
  return trimmed === '' ? null : trimmed;
}

/**
 * Each hole's stroke index, null where it's out of range or another hole on the tee has
 * it too. A nine-hole card often prints its indexes on the eighteen-hole scale (the odd
 * numbers, or the evens for the other nine): when every hole has one, all different and
 * all within 1 to 18, they're ranked into 1 to 9, which keeps their order.
 */
function strokeIndexes(values: unknown[], holeCount: 9 | 18): (number | null)[] {
  if (holeCount === 9) {
    const wide = Array.from({ length: 9 }, (_, i) => integer(values[i], 1, 18));
    const all = wide.filter((index): index is number => index !== null);
    // Nine different ones means every hole has one. Ones already within 1 to 9 rank to themselves.
    if (new Set(all).size === 9) {
      const order = [...all].sort((a, b) => a - b);
      return all.map((index) => order.indexOf(index) + 1);
    }
  }
  const read = Array.from({ length: holeCount }, (_, i) => integer(values[i], 1, holeCount));
  const seen = new Map<number, number>();
  for (const index of read) if (index !== null) seen.set(index, (seen.get(index) ?? 0) + 1);
  return read.map((index) => (index !== null && seen.get(index) === 1 ? index : null));
}

/** The card's hole count: as the model read it, or else the length of its hole rows, when that is 9 or 18. */
function holeCountOf(card: { holeCount?: unknown; tees?: unknown }): 9 | 18 | null {
  if (card.holeCount === 9 || card.holeCount === 18) return card.holeCount;
  const lengths = (Array.isArray(card.tees) ? (card.tees as Record<string, unknown>[]) : []).flatMap((tee) =>
    ['par', 'strokeIndex', 'yards'].map((key) => (Array.isArray(tee?.[key]) ? (tee[key] as unknown[]).length : 0)),
  );
  const longest = Math.max(0, ...lengths);
  return longest === 9 || longest === 18 ? longest : null;
}

/**
 * The model's reading as a draft of the card's tees, checked. Null when it isn't a
 * scorecard at all: no tee, or no way to tell 9 holes from 18.
 */
export function draftFrom(reading: unknown): TeesDraft | null {
  const card = (reading ?? {}) as { holeCount?: unknown; tees?: unknown };
  const holeCount = holeCountOf(card);
  if (holeCount === null || !Array.isArray(card.tees) || card.tees.length === 0) return null;
  const tees = (card.tees as Record<string, unknown>[]).slice(0, MAX_TEES).map((tee): TeeDraft => {
    const perHoleValues = (key: string) => (Array.isArray(tee?.[key]) ? (tee[key] as unknown[]) : []);
    const indexes = strokeIndexes(perHoleValues('strokeIndex'), holeCount);
    return {
      name: name(tee?.name),
      slope: integer(tee?.slope, 55, 155),
      rating: rating(tee?.rating, holeCount),
      holes: Array.from({ length: holeCount }, (_, i) => ({
        number: i + 1,
        par: integer(perHoleValues('par')[i], 3, 6),
        strokeIndex: indexes[i],
        yards: integer(perHoleValues('yards')[i], 40, 750),
      })),
    };
  });
  return { holeCount, tees };
}
