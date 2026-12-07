// Scores one scan against its card's answer for the scan eval (#403).
//
// Every value the card prints is right, blank or wrong in the draft `read-scorecard` gave
// back. A value read where the card prints nothing is wrong too: the golfer would have to
// spot it and clear it. Wrong is the number that matters, since a misread stroke index
// puts the pops on the wrong holes, where a blank only asks the golfer to type it.
//
// Tees are matched by name, case and spacing aside. A tee on the card the scan didn't
// give is all blanks; a tee the scan gave that the card doesn't print is all wrong.
//
// A finished card's scores (#463) are scored by `compareScores` and held to the bar
// spec #461 sets by `scoresAgainstBar`.
import type { TeesDraft } from '../../supabase/functions/_shared/tees.ts';
import type { ScoreRowDraft } from '../../supabase/functions/read-scorecard/scores.ts';
import { nameKey, type Answer, type AnswerTee, type Row, type ScoreAnswer } from './answer.ts';

export type Field = 'holeCount' | 'slope' | 'rating' | 'yards' | 'par' | 'strokeIndex';

/** A wrong value: `card` is null where the card prints nothing. */
export interface Wrong {
  tee: string | null;
  hole: number | null;
  field: Field;
  card: number | null;
  read: number | null;
}

export interface CardScore {
  right: number;
  blank: number;
  wrong: number;
  wrongs: Wrong[];
  teesMissing: string[];
  teesExtra: string[];
}

type DraftTee = TeesDraft['tees'][number];

/**
 * The card's stroke indexes as Press would show them, read perfectly at this hole count:
 * `strokeIndexes` in `_shared/tees.ts`, copied rather than imported because Node would
 * load that file as a module of unknown type, with a warning. The eval's Jest test fails
 * when the two differ. A nine-hole card printed on the eighteen-hole scale is ranked into
 * 1 to 9; an index Press can't show, out of range or shared, is one no scan can get right,
 * so it isn't counted.
 */
export function expectedIndexes(row: Row, holeCount: 9 | 18): Row {
  const index = (value: number | null | undefined, high: number) =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= high ? value : null;
  if (holeCount === 9) {
    const all = Array.from({ length: 9 }, (_, i) => index(row[i], 18)).filter((value): value is number => value !== null);
    if (new Set(all).size === 9) {
      const order = [...all].sort((a, b) => a - b);
      return all.map((value) => order.indexOf(value) + 1);
    }
  }
  const read = Array.from({ length: holeCount }, (_, i) => index(row[i], holeCount));
  const seen = new Map<number, number>();
  for (const value of read) if (value !== null) seen.set(value, (seen.get(value) ?? 0) + 1);
  return read.map((value) => (value !== null && seen.get(value) === 1 ? value : null));
}

export function compareCard(draft: TeesDraft | null, answer: Answer): CardScore {
  const score: CardScore = { right: 0, blank: 0, wrong: 0, wrongs: [], teesMissing: [], teesExtra: [] };

  const check = (tee: string | null, hole: number | null, field: Field, card: number | null, read: number | null) => {
    if (card === null && read === null) return;
    // Exact, ratings too: the function rounds a rating to one decimal, as a card prints it.
    if (card !== null && card === read) score.right += 1;
    else if (card !== null && read === null) score.blank += 1;
    else {
      score.wrong += 1;
      score.wrongs.push({ tee, hole, field, card, read });
    }
  };

  /** One tee, the card's against the scan's; either may be missing. */
  const compareTee = (name: string | null, card: AnswerTee | null, read: DraftTee | null) => {
    check(name, null, 'slope', card?.slope ?? null, read?.slope ?? null);
    check(name, null, 'rating', card?.rating ?? null, read?.rating ?? null);
    // Ranked at the hole count the scan gave, as Press ranks: a misread hole count is one wrong, not nine more.
    const indexes = card ? expectedIndexes(card.strokeIndex, draft?.holeCount ?? answer.holeCount) : [];
    const holes = Math.max(answer.holeCount, read?.holes.length ?? 0);
    for (let i = 0; i < holes; i += 1) {
      const hole = read?.holes[i];
      check(name, i + 1, 'yards', card?.yards[i] ?? null, hole?.yards ?? null);
      check(name, i + 1, 'par', card?.par[i] ?? null, hole?.par ?? null);
      check(name, i + 1, 'strokeIndex', indexes[i] ?? null, hole?.strokeIndex ?? null);
    }
  };

  check(null, null, 'holeCount', answer.holeCount, draft?.holeCount ?? null);

  const unmatched = (draft?.tees ?? []).map((tee, i) => ({ tee, label: tee.name ?? `Tee ${i + 1} (no name)` }));
  for (const tee of answer.tees) {
    const match = unmatched.findIndex(({ tee: read }) => read.name !== null && nameKey(read.name) === nameKey(tee.name));
    if (match === -1) score.teesMissing.push(tee.name);
    compareTee(tee.name, tee, match === -1 ? null : unmatched.splice(match, 1)[0].tee);
  }
  // A tee the card doesn't print, or one whose name didn't come back, so it can't be matched.
  for (const { tee, label } of unmatched) {
    score.teesExtra.push(label);
    compareTee(label, null, tee);
  }
  return score;
}

/** A wrong score: `card` is null where the card has no score. */
export interface ScoreWrong {
  row: string;
  hole: number;
  card: number | null;
  read: number;
}

export interface FinishedCardScore {
  right: number;
  blank: number;
  wrong: number;
  wrongs: ScoreWrong[];
  rowsMissing: string[];
  rowsExtra: string[];
}

/**
 * A scores scan against its finished card's answer. Rows are paired in order: which row
 * is whose is the golfer's to say in the app, so the reader isn't measured on it. Each
 * score on the card is right, blank (left empty) or wrong; a stroke read where the card
 * has none, on a hole it hasn't, or on a row it doesn't have is wrong too, since the
 * golfer would have to spot it and clear it.
 */
export function compareScores(rows: ScoreRowDraft[] | null, answer: ScoreAnswer): FinishedCardScore {
  const score: FinishedCardScore = { right: 0, blank: 0, wrong: 0, wrongs: [], rowsMissing: [], rowsExtra: [] };
  const read = rows ?? [];
  const count = Math.max(read.length, answer.rows.length);
  for (let i = 0; i < count; i += 1) {
    const card = answer.rows[i];
    const scan = read[i];
    const label = card?.name ?? `Row ${i + 1} (${scan?.name ?? 'no name'})`;
    if (!scan) score.rowsMissing.push(label);
    if (!card) score.rowsExtra.push(label);
    const byHole = new Map((scan?.holes ?? []).map((hole) => [hole.number, hole.strokes]));
    const holes = new Set([...Array.from({ length: answer.holeCount }, (_, h) => h + 1), ...byHole.keys()]);
    for (const hole of [...holes].sort((a, b) => a - b)) {
      const want = card?.strokes[hole - 1] ?? null;
      const got = byHole.get(hole) ?? null;
      if (want !== null && got === want) score.right += 1;
      else if (want !== null && got === null) score.blank += 1;
      else if (got !== null) {
        score.wrong += 1;
        score.wrongs.push({ row: label, hole, card: want, read: got });
      }
    }
  }
  return score;
}

/** How the finished cards did against the bar, over every card scored. */
export interface ScoresVerdict {
  /** Boxes the scan filled: right, misread, or read where the card has none. */
  filled: number;
  /** Of those, the wrong ones. */
  wrong: number;
  /** Scores on the cards. */
  scores: number;
  /** Of those, the ones the scan filled, rightly or not. */
  filledScores: number;
  /** At most 1 filled box in 100 wrong: the bar that blocks. */
  wrongMet: boolean;
  /** At least 85% of the scores filled. */
  filledMet: boolean;
}

/** The finished cards against spec #461's bar, in whole numbers so an edge is never a rounding call. */
export function scoresAgainstBar(cards: FinishedCardScore[]): ScoresVerdict {
  let right = 0;
  let blank = 0;
  let wrong = 0;
  let misread = 0;
  for (const card of cards) {
    right += card.right;
    blank += card.blank;
    wrong += card.wrong;
    misread += card.wrongs.filter((w) => w.card !== null).length;
  }
  const filled = right + wrong;
  const scores = right + blank + misread;
  const filledScores = right + misread;
  return {
    filled,
    wrong,
    scores,
    filledScores,
    wrongMet: filled > 0 && wrong * 100 <= filled,
    filledMet: scores > 0 && filledScores * 100 >= scores * 85,
  };
}
