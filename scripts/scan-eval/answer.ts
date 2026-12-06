// A card's answer file for the scan eval (#403): what the card holds, typed in by hand
// from the card itself. The eval scores what `read-scorecard` reads against it. A course
// card's answer (below), its tees' rows, is scanned in tee card mode; a finished card's, with `rows` in
// place of `tees`, in scores mode (#463; see `checkScoreAnswer`).
//
// The rows are laid out as the card prints them, in the shape the model is asked for:
//
//   {
//     "holeCount": 9,
//     "tees": [
//       { "name": "Blue", "slope": 128, "rating": 35.6,
//         "yards": [380, 402, ...], "par": [4, 4, ...], "strokeIndex": [5, 1, ...] }
//     ]
//   }
//
// `null` says the card doesn't print a value: one hole's, or a whole row's (`"slope": null`,
// `"strokeIndex": null`). Each tee carries the par and stroke index rows that apply to it,
// so a row the card prints once is typed into every tee it covers, and a ladies' row only
// into the tees it's for. Stroke indexes are typed as printed, even a nine-hole card's on
// the eighteen-hole scale. Tees are matched to the scan by name, so each name is the one
// the card prints, and no two are the same.

import type { Mode } from '../../supabase/functions/read-scorecard/card.ts';

export type Row = (number | null)[];

/** An answer file that isn't ready, with every reason. */
export type Problems = { ok: false; problems: string[] };

export interface AnswerTee {
  name: string;
  slope: number | null;
  rating: number | null;
  yards: Row;
  par: Row;
  strokeIndex: Row;
}

export interface Answer {
  holeCount: 9 | 18;
  tees: AnswerTee[];
}

export type CheckedAnswer = { ok: true; answer: Answer } | Problems;

const ROWS = ['yards', 'par', 'strokeIndex'] as const;

/** A tee's name as matching reads it: case and spacing aside, and cut at 40 characters, as Press cuts a scanned name. */
export const nameKey = (name: string) => name.trim().slice(0, 40).replace(/\s+/g, ' ').toLowerCase();

/** An answer file's contents, checked, with every problem named so it's fixed before a scan is spent. */
export function checkAnswer(json: unknown): CheckedAnswer {
  const file = (json ?? {}) as { holeCount?: unknown; tees?: unknown };
  if (file.holeCount !== 9 && file.holeCount !== 18) return { ok: false, problems: ['holeCount has to be 9 or 18.'] };
  const holeCount = file.holeCount;
  if (!Array.isArray(file.tees) || file.tees.length === 0) return { ok: false, problems: ['tees has to list at least one tee.'] };

  const problems: string[] = [];
  const names = new Set<string>();
  const tees = (file.tees as Record<string, unknown>[]).map((tee, i): AnswerTee => {
    const name = typeof tee?.name === 'string' ? tee.name.trim() : '';
    const problem = (text: string) => problems.push(`Tee ${i + 1}${name ? ` (${name})` : ''}: ${text}`);
    if (!name) problem('it needs a name, as the card prints it.');
    else if (names.has(nameKey(name))) problem('its name is another tee’s; tees are matched by name.');
    names.add(nameKey(name));

    const slope = tee?.slope ?? null;
    if (slope !== null && typeof slope !== 'number') problem('slope has to be a number or null.');
    const rating = tee?.rating ?? null;
    if (rating !== null && typeof rating !== 'number') problem('rating has to be a number or null.');

    const rows = {} as Record<(typeof ROWS)[number], Row>;
    for (const key of ROWS) {
      const row = tee?.[key] ?? null;
      if (row === null) {
        rows[key] = Array.from({ length: holeCount }, () => null);
        continue;
      }
      if (!Array.isArray(row) || row.length !== holeCount) {
        problem(`${key} has ${Array.isArray(row) ? row.length : 'no'} values; the card has ${holeCount} holes.`);
      } else if (!row.every((value) => value === null || (typeof value === 'number' && Number.isInteger(value)))) {
        problem(`${key} has to hold whole numbers or null.`);
      }
      rows[key] = Array.isArray(row) ? (row as Row) : [];
    }
    return { name, slope: slope as number | null, rating: rating as number | null, ...rows };
  });

  return problems.length > 0 ? { ok: false, problems } : { ok: true, answer: { holeCount, tees } };
}

/**
 * A finished card's answer (#463): each row with handwritten scores, in the order the
 * rows appear on the card, with the name written on it and its gross strokes in hole
 * order, `null` where the card has no score:
 *
 *   {
 *     "holeCount": 18,
 *     "rows": [
 *       { "name": "JH", "strokes": [4, 5, 3, null, ...] }
 *     ]
 *   }
 *
 * The eval pairs the scan's rows with these in order: which row is whose is the
 * golfer's to say in the app, not the reader's, so it isn't measured here.
 */
export interface ScoreAnswerRow {
  name: string;
  strokes: Row;
}

export interface ScoreAnswer {
  holeCount: 9 | 18;
  rows: ScoreAnswerRow[];
}

export type CheckedScoreAnswer = { ok: true; answer: ScoreAnswer } | Problems;

/** A finished card's answer file, checked, with every problem named. */
export function checkScoreAnswer(json: unknown): CheckedScoreAnswer {
  const file = (json ?? {}) as { holeCount?: unknown; rows?: unknown };
  if (file.holeCount !== 9 && file.holeCount !== 18) return { ok: false, problems: ['holeCount has to be 9 or 18.'] };
  const holeCount = file.holeCount;
  if (!Array.isArray(file.rows) || file.rows.length === 0) return { ok: false, problems: ['rows has to list at least one row.'] };

  const problems: string[] = [];
  const rows = (file.rows as Record<string, unknown>[]).map((row, i): ScoreAnswerRow => {
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    const problem = (text: string) => problems.push(`Row ${i + 1}${name ? ` (${name})` : ''}: ${text}`);
    if (!name) problem('it needs the name written on the card.');
    const strokes = row?.strokes;
    if (!Array.isArray(strokes) || strokes.length !== holeCount) {
      problem(`strokes has ${Array.isArray(strokes) ? strokes.length : 'no'} values; the card has ${holeCount} holes.`);
    } else if (!strokes.every((value) => value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 1))) {
      problem('strokes has to hold whole numbers from 1, or null.');
    } else if (strokes.every((value) => value === null)) {
      problem('it has no score; leave out a row with none.');
    }
    return { name, strokes: Array.isArray(strokes) ? (strokes as Row) : [] };
  });

  return problems.length > 0 ? { ok: false, problems } : { ok: true, answer: { holeCount, rows } };
}

/** The mode a card is scanned in, and its answer for that mode. */
export type CardAnswer = { mode: Extract<Mode, 'teeCard'>; answer: Answer } | { mode: Extract<Mode, 'scores'>; answer: ScoreAnswer };

export type CheckedCardAnswer = ({ ok: true } & CardAnswer) | Problems;

/** Either kind of answer file, checked: a finished card's has `rows`, a course card's `tees`. */
export function checkCardAnswer(json: unknown): CheckedCardAnswer {
  const file = (json ?? {}) as { tees?: unknown; rows?: unknown };
  if (file.rows !== undefined && file.tees !== undefined) {
    return { ok: false, problems: ['An answer is either a course card’s tees or a finished card’s rows, not both.'] };
  }
  if (file.rows !== undefined) {
    const checked = checkScoreAnswer(json);
    return checked.ok ? { ok: true, mode: 'scores', answer: checked.answer } : checked;
  }
  const checked = checkAnswer(json);
  return checked.ok ? { ok: true, mode: 'teeCard', answer: checked.answer } : checked;
}
