import { buildDemoDataset } from '../../demo/seed';
import { recordAfterMerge, withScores } from '../baseline';
import { emptySnapshot, toRows, type Snapshot } from '../rows';

const { groups, courses, rounds, outings, clubs, marks } = buildDemoDataset(1_700_000_000_000);
const season = toRows({ groups, courses, rounds, outings, clubs, marks });

/** Rows as a pull brings them, with their account. */
const pulledFrom = (snapshot: Snapshot, owner: string): Snapshot =>
  Object.fromEntries(Object.entries(snapshot).map(([table, rows]) => [table, (rows as object[]).map((row) => ({ ...row, owner_id: owner }))])) as unknown as Snapshot;

describe('recordAfterMerge (#567)', () => {
  const [score, other] = season.scores;

  it('takes the values the merge brought', () => {
    const corrected = { ...score, strokes: 9 };
    const merged = { ...season, scores: [corrected, ...season.scores.slice(1)] };
    const record = recordAfterMerge(season, merged, pulledFrom({ ...emptySnapshot(), scores: [corrected] }, 'ann'), 'ann');
    expect(record.scores).toEqual(merged.scores);
  });

  it("leaves out a row that's in neither the last push nor the pull, so it still goes up", () => {
    const pushed = { ...season, scores: season.scores.filter((row) => row !== other) };
    const record = recordAfterMerge(pushed, season, emptySnapshot(), 'ann');
    expect(record).toEqual(pushed);
  });

  it("leaves out another account's rows", () => {
    const record = recordAfterMerge(season, season, pulledFrom({ ...emptySnapshot(), scores: [score] }, 'ben'), 'ann');
    expect(record.scores).toEqual(season.scores.filter((row) => row !== score));
  });
});

describe('withScores (#567)', () => {
  it('puts these values in the boxes it has, whose owner stays, and adds none', () => {
    const [score, other] = season.scores;
    const shared = pulledFrom({ ...emptySnapshot(), scores: [score] }, 'ann');
    expect(withScores(shared, [{ ...score, strokes: 9 }, other]).scores).toEqual([{ ...score, strokes: 9, owner_id: 'ann' }]);
  });
});
