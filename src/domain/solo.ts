import { RoundContext } from './engine/context';
import type { Course, Player, Round } from './types';

/**
 * A solo round (#349): one player, and so no games. It keeps the card and posts
 * like any other round. A group of one inside an outing is not one: an outing's
 * groups can be rearranged down to a single player, and outings play as before.
 */
export function isSolo(round: Pick<Round, 'playerIds' | 'outingId'>): boolean {
  return round.playerIds.length === 1 && round.outingId == null;
}

/** Strokes and the score to par over the holes played of a run of holes. */
export interface CardTotal {
  strokes: number;
  toPar: number;
  played: number;
  /** How many holes the run has, played or not. */
  holes: number;
}

/** A solo round's card in numbers: in place of the money, which it has none of. */
export interface CardSummary {
  total: CardTotal;
  front: CardTotal;
  /** Null on a nine-hole card. */
  back: CardTotal | null;
}

/**
 * The card summary of the round's first player, gross: a hole counts once it has
 * a score, a picked-up hole at the most the round's max-score rule allows.
 */
export function cardSummary(round: Round, course: Course, roster: Player[]): CardSummary {
  const ctx = new RoundContext(round, course, roster);
  const id = round.playerIds[0];
  const over = ([from, to]: [number, number]): CardTotal => {
    const total: CardTotal = { strokes: 0, toPar: 0, played: 0, holes: to - from + 1 };
    for (let hole = from; hole <= to; hole++) {
      const gross = ctx.gross(id, hole);
      if (gross == null) continue;
      total.strokes += gross;
      total.toPar += gross - ctx.par(hole, id);
      total.played += 1;
    }
    return total;
  };
  const back = ctx.backRange;
  return { total: over([0, ctx.holeCount - 1]), front: over(ctx.frontRange), back: back ? over(back) : null };
}

/** "E", "+12" or "-2". */
export function toParText(toPar: number): string {
  return toPar === 0 ? 'E' : toPar > 0 ? `+${toPar}` : `${toPar}`;
}

/** The score to par as a screen reader should say it: "even", "12 over", "2 under". */
export function toParSpoken(toPar: number): string {
  return toPar === 0 ? 'even' : toPar > 0 ? `${toPar} over` : `${-toPar} under`;
}

/** "84 · +12", or a dash before any hole of it is played. */
export function cardText(total: CardTotal): string {
  return total.played === 0 ? '–' : `${total.strokes} · ${toParText(total.toPar)}`;
}
