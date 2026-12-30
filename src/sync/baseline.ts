/**
 * What a push compares the phone with, to tell what was changed here (#567).
 *
 * There are two: the last-synced record, for this account's own rows, and the last pull of
 * the shared outings, for the boxes and junk on someone else's card. Either has to say what
 * the phone last had from the server, no older and no newer. Behind the phone, a score that
 * came from the server reads as typed here, and goes back over a correction. Ahead of it, a
 * score the phone hasn't shown yet reads as cleared here, and is blanked.
 */
import { identify, splitByOwner } from './diff';
import { TABLES, type ScoreRow, type Snapshot } from './rows';

const rowsOf = (snapshot: Snapshot, table: keyof Snapshot) => snapshot[table] as unknown as Record<string, unknown>[];

/**
 * The last-synced record once the phone has taken a shared pull: this account's own rows as
 * `merged` has them. `has` is the record from the push before it. A row that's in neither
 * that nor the pull isn't known to be on the server, so it's left out, and still goes up.
 */
export function recordAfterMerge(has: Snapshot, merged: Snapshot, shared: Snapshot, account: string): Snapshot {
  const { own } = splitByOwner(merged, shared, account);
  const out = { ...own };
  for (const table of TABLES) {
    const pulled = rowsOf(shared, table).filter((row) => row.owner_id === account);
    const there = new Set([...rowsOf(has, table), ...pulled].map((row) => identify(table, row)));
    (out as Record<keyof Snapshot, unknown>)[table] = rowsOf(own, table).filter((row) => there.has(identify(table, row)));
  }
  return out;
}

/** `shared` with these values in the boxes it has. */
export function withScores(shared: Snapshot, scores: readonly ScoreRow[]): Snapshot {
  const values = new Map(scores.map((row) => [identify('scores', { ...row }), row]));
  return { ...shared, scores: shared.scores.map((cell) => ({ ...cell, ...values.get(identify('scores', { ...cell })) })) };
}
