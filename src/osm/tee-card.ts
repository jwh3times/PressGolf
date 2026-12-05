import type { TeeCardHole } from '../domain/course-draft';
import { holeNumber, type OsmElement } from './greens';

/**
 * Par and stroke index out of OpenStreetMap (#386).
 *
 * A mapped hole (`golf=hole`, numbered by `ref`) can carry its par in `par` and its
 * stroke index in `handicap`. The map has one of each per hole, not per tee. A tag
 * that is missing, isn't a whole number, or is out of range leaves the value blank:
 * the golfer types it, and nothing is guessed. So does a hole mapped more than once.
 */
export interface OsmTeeCard {
  /** Every hole of the course, in order, with null where the map has nothing usable. */
  holes: TeeCardHole[];
  /** How many values the map gave, pars and stroke indexes together. */
  valuesFound: number;
}

/** A tag as a whole number from `min` to `max`, or null. */
function whole(value: string | undefined, min: number, max: number): number | null {
  const text = value?.trim() ?? '';
  if (!/^\d{1,2}$/.test(text)) return null;
  const n = Number(text);
  return n >= min && n <= max ? n : null;
}

/** The par and stroke index of every hole of a `holeCount`-hole course the map tags. */
export function teeCardFromOsm(elements: OsmElement[], holeCount: number): OsmTeeCard {
  const tagged = new Map<number, Record<string, string>[]>();
  for (const element of elements) {
    if (element.tags?.golf !== 'hole' || element.type !== 'way') continue;
    const number = holeNumber(element);
    if (number == null || number < 1 || number > holeCount) continue;
    tagged.set(number, [...(tagged.get(number) ?? []), element.tags]);
  }
  let valuesFound = 0;
  const holes = Array.from({ length: holeCount }, (_, i) => {
    const number = i + 1;
    const tags = tagged.get(number);
    // Mapped twice, as at a 27-hole club: which is this course's isn't known.
    const only = tags?.length === 1 ? tags[0] : undefined;
    // Par runs 3 to 6, as the scorecard scan checks it.
    const par = whole(only?.par, 3, 6);
    const strokeIndex = whole(only?.handicap, 1, holeCount);
    valuesFound += (par === null ? 0 : 1) + (strokeIndex === null ? 0 : 1);
    return { number, par, strokeIndex };
  });
  return { holes, valuesFound };
}
