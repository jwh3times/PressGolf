import type { CourseFeature, FeatureKind, HoleNote } from './types';

/**
 * The course map (#125): what is where on the ground, for the hole map and the
 * distances to trouble. Greens' yardage points live apart, in `geo.ts`.
 */

const byId = (a: CourseFeature, b: CourseFeature) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * An import from OpenStreetMap laid over the course's map. What was drawn in
 * the app is kept, as greens marked on the course are: someone put it there on
 * purpose. An earlier import is replaced whole, so a bunker since grassed over
 * goes. Kept in id order, as the server returns it.
 */
export function withImportedFeatures(existing: CourseFeature[], imported: CourseFeature[]): CourseFeature[] {
  const drawn = existing.filter((f) => f.source !== 'osm');
  const drawnIds = new Set(drawn.map((f) => f.id));
  return [...drawn, ...imported.filter((f) => !drawnIds.has(f.id))].sort(byId);
}

/** The map with `feature` added, or put in place of the one with its id. In id order. */
export function withFeature(features: CourseFeature[], feature: CourseFeature): CourseFeature[] {
  return [...features.filter((f) => f.id !== feature.id), feature].sort(byId);
}

/** A hole note's longest: room for a sentence or two on the hole map and in the course guide. */
export const MAX_NOTE = 280;

/** Whether this golfer wrote `note`, rather than an organiser (#380). */
export function isOwnNote(note: HoleNote): boolean {
  return note.by === undefined;
}

/** This golfer's own note on hole `number`, if they wrote one. */
export function noteFor(notes: HoleNote[], number: number): string | null {
  return notes.find((n) => n.number === number && isOwnNote(n))?.text ?? null;
}

/** The notes on hole `number` from organisers of outings this golfer is in (#380): theirs to change. */
export function organiserNotesFor(notes: HoleNote[], number: number): string[] {
  return notes.filter((n) => n.number === number && !isOwnNote(n)).map((n) => n.text);
}

/**
 * The notes with this golfer's on hole `number` set to `text`, trimmed to fit; a blank note
 * takes it away. An organiser's stays as it is. In hole order, this golfer's first on a hole.
 */
export function withNote(notes: HoleNote[], number: number, text: string): HoleNote[] {
  const kept = notes.filter((n) => n.number !== number || !isOwnNote(n));
  const trimmed = text.trim().slice(0, MAX_NOTE).trim();
  if (!trimmed) return kept;
  const at = kept.findIndex((n) => n.number >= number);
  const next = { number, text: trimmed };
  return at === -1 ? [...kept, next] : [...kept.slice(0, at), next, ...kept.slice(at)];
}

/** Kinds a player plays around, as against the ground they play on. */
export const HAZARD_KINDS: ReadonlySet<FeatureKind> = new Set(['bunker', 'water', 'lateralWater', 'outOfBounds']);

const NAMES: Partial<Record<FeatureKind, [string, string]>> = {
  bunker: ['bunker', 'bunkers'],
  water: ['water hazard', 'water hazards'],
  lateralWater: ['red penalty area', 'red penalty areas'],
  fairway: ['fairway', 'fairways'],
  green: ['green outline', 'green outlines'],
  tee: ['tee', 'tees'],
  holeLine: ['hole line', 'hole lines'],
  outOfBounds: ['out-of-bounds line', 'out-of-bounds lines'],
};

/** What a map holds, for a sentence: "82 bunkers, 1 water hazard, 18 fairways and the course edge". */
export function describeFeatures(features: CourseFeature[]): string {
  const counts = new Map<FeatureKind, number>();
  for (const f of features) counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1);
  const parts = (Object.keys(NAMES) as FeatureKind[])
    .filter((kind) => counts.has(kind))
    .map((kind) => {
      const n = counts.get(kind)!;
      return `${n} ${NAMES[kind]![n === 1 ? 0 : 1]}`;
    });
  if (counts.has('courseEdge')) parts.push('the course edge');
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
