import { scoresFrom } from '../../../supabase/functions/read-scorecard/scores';

/**
 * The checks `read-scorecard` puts between the model and the phone in scores mode
 * (#462, spec #461): every handwritten stroke a reading gives is kept only when it
 * could be a score on its hole, and anything else is left empty rather than guessed.
 * The function itself runs in the integration suite.
 */

const strokes = (count: number, value: (i: number) => number | null) => Array.from({ length: count }, (_, i) => value(i));
const numbered = (count: number, from = 1) => strokes(count, (i) => from + i);

/** A row as the model reads one: no totals written, unless given. */
function row(name: string | null, read: (number | null)[], totals: { out?: number; in?: number; total?: number } = {}) {
  return { name, strokes: read, out: totals.out ?? null, in: totals.in ?? null, total: totals.total ?? null };
}

const written = (out: number | null, back: number | null, total: number | null) => ({ out, in: back, total });

describe('a reading of a finished card, checked into its scores', () => {
  it('keeps each row’s name as written and its strokes by printed hole number', () => {
    const scores = scoresFrom({
      holeNumbers: numbered(18),
      rows: [row('JH', strokes(18, (i) => 4 + (i % 3))), row('Dad', strokes(18, () => 5))],
    })!;
    expect(scores.rows).toHaveLength(2);
    expect(scores.rows[0].name).toBe('JH');
    expect(scores.rows[0].holes[0]).toEqual({ number: 1, strokes: 4 });
    expect(scores.rows[0].holes[17]).toEqual({ number: 18, strokes: 6 });
    expect(scores.rows[1]).toMatchObject({ name: 'Dad', written: written(null, null, null), disagree: [] });
    expect(scores.rows[1].holes).toHaveLength(18);
  });

  it('leaves a stroke empty when it couldn’t be a score: blank, under 1, over 15, a fraction or a word', () => {
    const scores = scoresFrom({
      holeNumbers: numbered(9),
      rows: [row('Ann', [null, 0, 16, 4.5, '5' as never, 1, 15, -3, 41])],
    })!;
    expect(scores.rows[0].holes).toEqual([
      { number: 6, strokes: 1 },
      { number: 7, strokes: 15 },
    ]);
  });

  it('gives a row’s holes in hole order, whichever photo was read first', () => {
    const holeNumbers = [...numbered(9, 10), ...numbered(9)];
    const scores = scoresFrom({ holeNumbers, rows: [row('Ann', [...strokes(9, () => 5), ...strokes(9, () => 4)])] })!;
    expect(scores.rows[0].holes.map((h) => h.number)).toEqual(numbered(18));
    expect(scores.rows[0].holes[0]).toEqual({ number: 1, strokes: 4 });
  });

  it('puts a back nine photographed alone on holes 10 to 18', () => {
    const scores = scoresFrom({ holeNumbers: numbered(9, 10), rows: [row('Ann', strokes(9, () => 5))] })!;
    expect(scores.rows[0].holes.map((h) => h.number)).toEqual(numbered(9, 10));
  });

  it('takes the columns in order from hole 1 when no hole number could be read', () => {
    // Nothing read, or nothing that could be a hole: the yards row read as numbers, or noughts.
    for (const holeNumbers of [strokes(9, () => null), [], undefined, strokes(9, (i) => 350 + i), strokes(9, () => 0)]) {
      const scores = scoresFrom({ holeNumbers, rows: [row('Ann', strokes(9, (i) => (i === 4 ? null : 4)))] })!;
      expect(scores.rows[0].holes.map((h) => h.number)).toEqual([1, 2, 3, 4, 6, 7, 8, 9]);
    }
    // No card has more than 18 holes: a 19th column is a misreading.
    const long = scoresFrom({ holeNumbers: [], rows: [row('Ann', strokes(20, () => 4))] })!;
    expect(long.rows[0].holes.map((h) => h.number)).toEqual(numbered(18));
  });

  it('drops a column whose hole number is unreadable or impossible', () => {
    const scores = scoresFrom({
      holeNumbers: [1, 2, null, 4, 0, 19, 7, 8, 9],
      rows: [row('Ann', strokes(9, () => 4))],
    })!;
    expect(scores.rows[0].holes.map((h) => h.number)).toEqual([1, 2, 4, 7, 8, 9]);
  });

  it('keeps a hole two columns share only where the row’s strokes agree, as when both photos show hole 9', () => {
    // Front nine, hole 9 again at the edge of the back-nine photo, then holes 10 to 18.
    const holeNumbers = [...numbered(9), 9, ...numbered(9, 10)];
    const agree = row('Ann', [...strokes(9, () => 4), 4, ...strokes(9, () => 5)]);
    const differ = row('Bo', [...strokes(9, () => 4), 6, ...strokes(9, () => 5)]);
    const halfRead = row('Cy', [...strokes(8, () => 4), null, 5, ...strokes(9, () => 5)]);
    const [ann, bo, cy] = scoresFrom({ holeNumbers, rows: [agree, differ, halfRead] })!.rows;
    expect(ann.holes.map((h) => h.number)).toEqual(numbered(18));
    expect(ann.holes[8]).toEqual({ number: 9, strokes: 4 });
    expect(bo.holes.map((h) => h.number)).not.toContain(9);
    expect(bo.holes).toHaveLength(17);
    expect(cy.holes[8]).toEqual({ number: 9, strokes: 5 });
  });

  it('drops a row with no stroke on it, and calls a reading with no row left unreadable', () => {
    const scores = scoresFrom({
      holeNumbers: numbered(9),
      rows: [row('Ann', strokes(9, () => 4)), row('Marker', strokes(9, () => null)), row(null, [])],
    })!;
    expect(scores.rows.map((r) => r.name)).toEqual(['Ann']);
    expect(scoresFrom({ holeNumbers: numbered(9), rows: [row('Ann', strokes(9, () => 0))] })).toBeNull();
    expect(scoresFrom({ holeNumbers: numbered(9), rows: [] })).toBeNull();
    expect(scoresFrom({ tees: [] })).toBeNull();
    expect(scoresFrom(null)).toBeNull();
    expect(scoresFrom('not a reading')).toBeNull();
  });

  it('keeps a name as written, trimmed and at most 40 characters, and none for a blank one', () => {
    const scores = scoresFrom({
      holeNumbers: numbered(9),
      rows: [
        row('  Jerry H. ', strokes(9, () => 4)),
        row('   ', strokes(9, () => 4)),
        row(7 as never, strokes(9, () => 4)),
        row('x'.repeat(41), strokes(9, () => 4)),
      ],
    })!;
    expect(scores.rows.map((r) => r.name)).toEqual(['Jerry H.', null, null, 'x'.repeat(40)]);
  });

  describe('the totals written on a row', () => {
    // Front nine 4,5,4,3,5,4,4,5,4 = 38; back nine all 5 = 45; 83 in all.
    const front = [4, 5, 4, 3, 5, 4, 4, 5, 4];
    const back = strokes(9, () => 5);

    it('agree when each adds up, and are kept as written', () => {
      const scores = scoresFrom({ holeNumbers: numbered(18), rows: [row('Ann', [...front, ...back], { out: 38, in: 45, total: 83 })] })!;
      expect(scores.rows[0]).toMatchObject({ written: written(38, 45, 83), disagree: [] });
    });

    it('disagree when a span’s holes add up to something else', () => {
      const scores = scoresFrom({ holeNumbers: numbered(18), rows: [row('Ann', [...front, ...back], { out: 39, in: 45, total: 84 })] })!;
      expect(scores.rows[0].disagree).toEqual(['out', 'total']);
    });

    it('are compared only when every hole of the span was read', () => {
      // Hole 5 is smudged: OUT and TOTAL can't be checked, IN still can.
      const smudged = [4, 5, 4, 3, null, 4, 4, 5, 4];
      const scores = scoresFrom({ holeNumbers: numbered(18), rows: [row('Ann', [...smudged, ...back], { out: 50, in: 40, total: 99 })] })!;
      expect(scores.rows[0]).toMatchObject({ written: written(50, 40, 99), disagree: ['in'] });
    });

    it('take a nine-hole card’s TOTAL over its nine holes', () => {
      expect(scoresFrom({ holeNumbers: numbered(9), rows: [row('Ann', front, { out: 38, total: 38 })] })!.rows[0].disagree).toEqual([]);
      expect(scoresFrom({ holeNumbers: numbered(9), rows: [row('Ann', front, { total: 40 })] })!.rows[0].disagree).toEqual(['total']);
    });

    it('take an eighteen-hole card’s TOTAL over 18 holes, even when its back nine’s numbers couldn’t be read', () => {
      const holeNumbers = [...numbered(9), ...strokes(9, () => null)];
      const scores = scoresFrom({ holeNumbers, rows: [row('Ann', [...front, ...back], { out: 38, total: 83 })] })!;
      expect(scores.rows[0].holes).toHaveLength(9);
      expect(scores.rows[0].disagree).toEqual([]);
      // One back-nine column is enough to make it an eighteen-hole card.
      const ten = scoresFrom({ holeNumbers: [...numbered(9), null], rows: [row('Ann', [...front, 5], { total: 83 })] })!;
      expect(ten.rows[0].disagree).toEqual([]);
    });

    it('leave a back nine photographed alone with its IN checked, and its TOTAL not', () => {
      const scores = scoresFrom({ holeNumbers: numbered(9, 10), rows: [row('Ann', back, { in: 46, total: 83 })] })!;
      expect(scores.rows[0].disagree).toEqual(['in']);
    });

    it('are left empty, and unchecked, when they couldn’t be a total', () => {
      const scores = scoresFrom({ holeNumbers: numbered(18), rows: [row('Ann', [...front, ...back], { out: 4.5, in: 300, total: 0 })] })!;
      expect(scores.rows[0]).toMatchObject({ written: written(null, null, null), disagree: [] });
    });
  });

  it('keeps at most 12 rows: past that is a misreading', () => {
    const names = Array.from({ length: 14 }, (_, i) => `P${i}`);
    const rows = names.map((name) => row(name, strokes(9, () => 4)));
    expect(scoresFrom({ holeNumbers: numbered(9), rows })!.rows.map((r) => r.name)).toEqual(names.slice(0, 12));
  });
});
