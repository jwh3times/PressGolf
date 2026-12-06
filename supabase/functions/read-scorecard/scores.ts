// The checks a reading of a finished card's handwritten scores passes on its way to the
// phone, in `read-scorecard`'s scores mode (#462, spec #461). Plain TypeScript with no
// imports, so the app's Jest suite tests it as it is and Deno runs the same file.
//
// The model reads the card into the shape `SCORES_SCHEMA` describes: the printed hole
// numbers, then each handwritten row's name, its strokes in column order and the totals
// written on it. `scoresFrom` checks every value: a stroke of 1 to 15, a hole the card
// could have, a total a row could add up to. A value that fails is left out, never
// guessed, since a misread score settles money; the golfer types it.

/** A total written on a row: OUT for holes 1–9, IN for 10–18, TOTAL for the round. */
export type ScoreSpan = 'out' | 'in' | 'total';

/** One handwritten row of a finished card, as the checks left it. */
export interface ScoreRowDraft {
  /** The name as written ("JH", "Dad"), or null when there's none to read. */
  name: string | null;
  /** The holes this row has a stroke on, by hole number. */
  holes: { number: number; strokes: number }[];
  /** The totals written on the row: OUT for holes 1–9, IN for 10–18, TOTAL for the round. */
  written: Record<ScoreSpan, number | null>;
  /** The written totals that disagree with the holes read. */
  disagree: ScoreSpan[];
}

/** The rows a scan of a finished card read. */
export interface ScoresDraft {
  rows: ScoreRowDraft[];
}

/** The most strokes a hole's score can be: past it is a misreading (a smudge read as 41). */
const MAX_STROKES = 15;
/** No card has more holes than this. */
const MAX_HOLES = 18;
/** More rows than any card has room for: past it is a misreading. */
const MAX_ROWS = 12;
/** Longer than a name written on a card: the rest is a misreading. */
const MAX_NAME = 40;

interface Reading {
  holeNumbers?: unknown;
  rows?: unknown;
}

interface RowReading {
  name?: unknown;
  strokes?: unknown;
  out?: unknown;
  in?: unknown;
  total?: unknown;
}

/** The holes each written total covers. TOTAL's last hole is the card's: 9 or 18. */
const SPANS: Record<ScoreSpan, (lastHole: number) => [number, number]> = {
  out: () => [1, 9],
  in: () => [10, 18],
  total: (lastHole) => [1, lastHole],
};

const nullable = (type: 'integer' | 'string') => ({ anyOf: [{ type }, { type: 'null' }] });

/** The shape the model reads a finished card into. Ranges aren't in it: structured output can't hold them. */
export const SCORES_SCHEMA = {
  type: 'object',
  properties: {
    holeNumbers: { type: 'array', items: nullable('integer') },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: nullable('string'),
          strokes: { type: 'array', items: nullable('integer') },
          out: nullable('integer'),
          in: nullable('integer'),
          total: nullable('integer'),
        },
        required: ['name', 'strokes', 'out', 'in', 'total'],
        additionalProperties: false,
      },
    },
  },
  required: ['holeNumbers', 'rows'],
  additionalProperties: false,
} as const;

/** What the model is told. The checks below it are the function's, not the model's. */
export const SCORES_PROMPT = [
  'These photos are of one finished golf scorecard with scores written on it by hand: the front nine and back nine may be in separate photos.',
  'Read it into the schema. holeNumbers is the printed number of each hole column, in the order you read the columns; leave out the OUT, IN and TOTAL columns, and use null for a number you cannot read.',
  'Give one entry in rows for every row with handwritten scores, in the order the rows appear on the card, with the name or initials written at its start, as written. Leave out printed rows such as yards, par and handicap or stroke index.',
  "strokes is that row's gross score on each hole column, in the same order as holeNumbers. Read the number of strokes only: ignore dots or slashes marking handicap strokes, circles and squares drawn around a score, putts, net scores, and press or bet marks.",
  'out, in and total are the totals written on that row, where there are any.',
  'Use null for a box that is blank, holds a dash or an X, is crossed out, or that you cannot read clearly. Never estimate or fill a score in.',
].join(' ');

const integer = (value: unknown, low: number, high: number): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high ? value : null;

/**
 * The hole each column of strokes is on, or null for a column to drop. When no printed
 * number could be a hole (none read, or the yards row read in their place), the columns
 * go in order from hole 1. Otherwise a column whose number can't be read or couldn't be
 * a hole is dropped: which hole its strokes belong to would be a guess.
 */
function holeOfColumn(holeNumbers: unknown): (column: number) => number | null {
  const numbers = (Array.isArray(holeNumbers) ? holeNumbers : []).map((value) => integer(value, 1, MAX_HOLES));
  if (numbers.every((number) => number === null)) return (column) => (column < MAX_HOLES ? column + 1 : null);
  return (column) => numbers[column] ?? null;
}

const strokesOf = (row: RowReading): unknown[] => (Array.isArray(row.strokes) ? row.strokes : []);

/**
 * A row's strokes by hole, in hole order. A hole two columns share, as when the front
 * and back photos both show hole 9, keeps its stroke only when every reading of it
 * agrees; readings that differ leave it out.
 */
function holesOf(row: RowReading, holeOf: (column: number) => number | null): ScoreRowDraft['holes'] {
  const readings = new Map<number, Set<number>>();
  strokesOf(row).forEach((value, column) => {
    const number = holeOf(column);
    const strokes = integer(value, 1, MAX_STROKES);
    if (number === null || strokes === null) return;
    readings.set(number, (readings.get(number) ?? new Set()).add(strokes));
  });
  return [...readings]
    .filter(([, strokes]) => strokes.size === 1)
    .map(([number, strokes]) => ({ number, strokes: [...strokes][0] }))
    .sort((a, b) => a.number - b.number);
}

/**
 * A row's name, strokes and written totals, checked. A written total is compared only
 * when every hole it covers was read, and a disagreement is flagged, never resolved:
 * which of the two is wrong is the golfer's to say.
 */
function rowFrom(row: RowReading, holeOf: (column: number) => number | null, lastHole: number): ScoreRowDraft {
  const name = typeof row.name === 'string' ? row.name.trim().slice(0, MAX_NAME) : '';
  const holes = holesOf(row, holeOf);
  const written: Record<ScoreSpan, number | null> = {
    out: integer(row.out, 9, 9 * MAX_STROKES),
    in: integer(row.in, 9, 9 * MAX_STROKES),
    total: integer(row.total, 9, MAX_HOLES * MAX_STROKES),
  };
  const byHole = new Map(holes.map((hole) => [hole.number, hole.strokes]));
  const disagree = (Object.keys(SPANS) as ScoreSpan[]).filter((span) => {
    const [first, last] = SPANS[span](lastHole);
    let sum = 0;
    for (let number = first; number <= last; number++) {
      const strokes = byHole.get(number);
      if (strokes === undefined) return false;
      sum += strokes;
    }
    return written[span] !== null && written[span] !== sum;
  });
  return { name: name || null, holes, written, disagree };
}

/** A reading checked into its scores, or null when it holds none. */
export function scoresFrom(reading: unknown): ScoresDraft | null {
  const { holeNumbers, rows } = (reading ?? {}) as Reading;
  const holeOf = holeOfColumn(holeNumbers);
  const readRows = (Array.isArray(rows) ? rows : []).map((row) => (row ?? {}) as RowReading);
  // A card with more than nine columns, or a hole past the ninth, is an eighteen-hole
  // card, whose TOTAL covers 18, even where its back nine's numbers couldn't be read.
  const columns = Math.max(Array.isArray(holeNumbers) ? holeNumbers.length : 0, ...readRows.map((row) => strokesOf(row).length));
  const pastNine = Array.from({ length: columns }, (_, column) => holeOf(column) ?? 0).some((number) => number > 9);
  const lastHole = columns > 9 || pastNine ? MAX_HOLES : 9;
  const kept = readRows
    .map((row) => rowFrom(row, holeOf, lastHole))
    .filter((row) => row.holes.length > 0)
    .slice(0, MAX_ROWS);
  return kept.length > 0 ? { rows: kept } : null;
}
