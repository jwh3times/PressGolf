// The checks a reading of a finished card's handwritten scores passes on its way to the
// phone, in `read-scorecard`'s scores mode (#462, spec #461). Plain TypeScript with no
// imports, so the app's Jest suite tests it as it is and Deno runs the same file.
//
// The model reads the card into the shape `SCORES_SCHEMA` describes: the printed hole
// numbers, then each handwritten row's name, its strokes in column order and the totals
// written on it. `scoresFrom` checks every value: a stroke of 1 to 15, a hole the card
// could have. A stroke that fails is left empty, never guessed, since a misread score
// settles money; the golfer types it.

export type Span = 'out' | 'in' | 'total';

/** One handwritten row of a finished card, as the checks left it. */
export interface ScoreRowDraft {
  /** The name as written ("JH", "Dad"), or null when there's none to read. */
  name: string | null;
  /** The holes this row has a stroke on, by hole number. */
  holes: { number: number; strokes: number }[];
  /** The totals written on the row: OUT for holes 1–9, IN for 10–18, TOTAL for the round. */
  written: Record<Span, number | null>;
  /** The written totals that disagree with the holes read. */
  disagree: Span[];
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
const SPANS: Record<Span, (lastHole: number) => [number, number]> = {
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
 * The hole each column of strokes is on, or null for a column to drop. With no hole
 * number read at all, the columns go in order from hole 1. With some read, a column
 * whose number can't be read, couldn't be a hole, or is another column's too is dropped:
 * which hole its strokes belong to would be a guess.
 */
function holeOfColumn(holeNumbers: unknown): (column: number) => number | null {
  const printed: unknown[] = Array.isArray(holeNumbers) ? holeNumbers : [];
  if (printed.every((value) => value === null || value === undefined)) {
    return (column) => (column < MAX_HOLES ? column + 1 : null);
  }
  const read = printed.map((value) => integer(value, 1, MAX_HOLES));
  const count = new Map<number, number>();
  for (const number of read) if (number !== null) count.set(number, (count.get(number) ?? 0) + 1);
  return (column) => {
    const number = read[column] ?? null;
    return number !== null && count.get(number) === 1 ? number : null;
  };
}

const strokesOf = (row: RowReading): unknown[] => (Array.isArray(row.strokes) ? row.strokes : []);

/**
 * A row's name, strokes and written totals, checked. A written total is compared only
 * when every hole it covers was read, and a disagreement is flagged, never resolved:
 * which of the two is wrong is the golfer's to say.
 */
function rowFrom(row: RowReading, holeOf: (column: number) => number | null, lastHole: number): ScoreRowDraft {
  const name = typeof row.name === 'string' ? row.name.trim() : '';
  const holes = strokesOf(row).flatMap((value, column) => {
    const strokes = integer(value, 1, MAX_STROKES);
    const number = holeOf(column);
    return strokes === null || number === null ? [] : [{ number, strokes }];
  });
  const written: Record<Span, number | null> = {
    out: integer(row.out, 9, 9 * MAX_STROKES),
    in: integer(row.in, 9, 9 * MAX_STROKES),
    total: integer(row.total, 9, MAX_HOLES * MAX_STROKES),
  };
  const byHole = new Map(holes.map((hole) => [hole.number, hole.strokes]));
  const disagree = (Object.keys(SPANS) as Span[]).filter((span) => {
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
  const read = (Array.isArray(rows) ? rows : []).map((row) => (row ?? {}) as RowReading);
  // A card with any hole past the ninth is an eighteen-hole card, whose TOTAL covers 18.
  const lastHole = read.some((row) => strokesOf(row).some((_, column) => (holeOf(column) ?? 0) > 9)) ? MAX_HOLES : 9;
  const kept = read
    .map((row) => rowFrom(row, holeOf, lastHole))
    .filter((row) => row.holes.length > 0)
    .slice(0, MAX_ROWS);
  return kept.length > 0 ? { rows: kept } : null;
}
