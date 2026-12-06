import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCards } from '../../../scripts/scan-eval/cards';
import { checkCardAnswer, checkScoreAnswer, type ScoreAnswerRow } from '../../../scripts/scan-eval/answer';
import { compareScores, scoresAgainstBar } from '../../../scripts/scan-eval/compare';
import { reportOf } from '../../../scripts/scan-eval/report';

/**
 * The scan eval's finished cards (#463, spec #461): a finished card's handwritten scores,
 * typed in by hand, scored against what `read-scorecard` reads in scores mode. These
 * test the parts that need no network: the answer file and the scoring against the bar.
 */

const strokes = (count: number, value: (i: number) => number | null) => Array.from({ length: count }, (_, i) => value(i));

describe('a finished card’s answer file', () => {
  it('is a hole count and each row’s name and strokes, with null where the card has no score', () => {
    const rows = [
      { name: 'JH', strokes: strokes(9, () => 4) },
      { name: 'Dad', strokes: strokes(9, (i) => (i === 4 ? null : 5)) },
    ];
    expect(checkCardAnswer({ holeCount: 9, rows })).toEqual({ ok: true, mode: 'scores', answer: { holeCount: 9, rows } });
  });

  it('takes an eighteen-hole card’s strokes', () => {
    const rows = [{ name: 'JH', strokes: strokes(18, (i) => (i === 17 ? null : 4)) }];
    expect(checkCardAnswer({ holeCount: 18, rows })).toEqual({ ok: true, mode: 'scores', answer: { holeCount: 18, rows } });
  });

  it('is told from a course card’s answer by its rows', () => {
    const tee = { name: 'Blue', slope: null, rating: null, yards: null, par: strokes(9, () => 4), strokeIndex: null };
    expect(checkCardAnswer({ holeCount: 9, tees: [tee] })).toMatchObject({ ok: true, mode: 'teeCard', answer: { holeCount: 9 } });
    expect(checkCardAnswer({ holeCount: 9, tees: [tee], rows: [{ name: 'JH', strokes: strokes(9, () => 4) }] })).toEqual({
      ok: false,
      problems: ['An answer is either a course card’s tees or a finished card’s rows, not both.'],
    });
  });

  it('says what’s wrong with one before a scan is spent on it', () => {
    expect(
      checkCardAnswer({
        holeCount: 9,
        rows: [
          { name: 'JH', strokes: strokes(8, () => 4) },
          { name: ' ', strokes: strokes(9, (i) => (i === 2 ? 4.5 : 4)) },
          { name: 'Bo', strokes: strokes(9, (i) => (i === 0 ? 0 : 4)) },
          { name: 'Marker', strokes: strokes(9, () => null) },
        ],
      }),
    ).toEqual({
      ok: false,
      problems: [
        'Row 1 (JH): strokes has 8 values; the card has 9 holes.',
        'Row 2: it needs the name written on the card.',
        'Row 2: strokes has to hold whole numbers from 1, or null.',
        'Row 3 (Bo): strokes has to hold whole numbers from 1, or null.',
        'Row 4 (Marker): it has no score; leave out a row with none.',
      ],
    });
    expect(checkCardAnswer({ holeCount: 9, rows: [] })).toEqual({ ok: false, problems: ['rows has to list at least one row.'] });
    expect(checkCardAnswer({ holeCount: 12, rows: [{ name: 'JH', strokes: strokes(9, () => 4) }] })).toEqual({
      ok: false,
      problems: ['holeCount has to be 9 or 18.'],
    });
  });

  it('takes the committed example, whose values are made up', () => {
    const example = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../scripts/scan-eval/example/scores-answer.json'), 'utf8'));
    expect(checkCardAnswer(example)).toMatchObject({ ok: true, mode: 'scores' });
  });

  it('makes its card folder one the eval scans in scores mode, beside course cards', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-eval-scores-'));
    try {
      const folder = (name: string, answer: unknown) => {
        fs.mkdirSync(path.join(root, name));
        fs.writeFileSync(path.join(root, name, '1.jpg'), 'photo');
        fs.writeFileSync(path.join(root, name, 'answer.json'), JSON.stringify(answer));
      };
      folder('finished', { holeCount: 9, rows: [{ name: 'JH', strokes: strokes(9, () => 4) }] });
      folder('tees', { holeCount: 9, tees: [{ name: 'Blue', par: strokes(9, () => 4) }] });
      folder('half-typed', { holeCount: 9, rows: [{ name: 'JH', strokes: strokes(3, () => 4) }] });
      expect(loadCards(root)).toEqual({ ok: false, problems: ['half-typed: Row 1 (JH): strokes has 3 values; the card has 9 holes.'] });
      fs.rmSync(path.join(root, 'half-typed'), { recursive: true });
      const loaded = loadCards(root);
      expect(loaded.ok && loaded.cards.map((card) => [card.name, card.mode])).toEqual([
        ['finished', 'scores'],
        ['tees', 'teeCard'],
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

/** A finished card's answer, checked. */
function answerOf(rows: ScoreAnswerRow[], holeCount: 9 | 18 = 9) {
  const checked = checkScoreAnswer({ holeCount, rows });
  if (!checked.ok) throw new Error(checked.problems.join(' '));
  return checked.answer;
}

/** A row as `read-scorecard` gives one back in scores mode: a stroke for each hole that isn't null. */
function readRow(name: string | null, read: (number | null)[], from = 1) {
  return {
    name,
    holes: read.flatMap((value, i) => (value === null ? [] : [{ number: from + i, strokes: value }])),
    written: { out: null, in: null, total: null },
    disagree: [],
  };
}

const jh = { name: 'JH', strokes: [4, 5, 3, 4, 6, 4, 5, 4, 4] };
const dad = { name: 'Dad', strokes: [5, 5, 4, 5, null, 5, 6, 4, 5] };

describe('a scores scan scored against its card’s answer', () => {
  it('counts each score on the card as right when the scan reads it so', () => {
    expect(compareScores([readRow('JH', jh.strokes), readRow('Dad', dad.strokes)], answerOf([jh, dad]))).toEqual({
      right: 17,
      blank: 0,
      wrong: 0,
      wrongs: [],
      rowsMissing: [],
      rowsExtra: [],
    });
  });

  it('counts a score left empty as blank, and a wrong one, or one read where the card has none, as wrong', () => {
    // JH's 3rd left empty, his 5th read as 8; Dad's 5th, blank on the card, read as 5.
    const read = [readRow('JH', jh.strokes.map((s, i) => (i === 2 ? null : i === 4 ? 8 : s))), readRow('Dad', dad.strokes.map((s, i) => (i === 4 ? 5 : s)))];
    expect(compareScores(read, answerOf([jh, dad]))).toEqual({
      right: 15,
      blank: 1,
      wrong: 2,
      wrongs: [
        { row: 'JH', hole: 5, card: 6, read: 8 },
        { row: 'Dad', hole: 5, card: null, read: 5 },
      ],
      rowsMissing: [],
      rowsExtra: [],
    });
  });

  it('pairs rows in the card’s order, whatever names the scan read, and counts a hole the card doesn’t have as wrong', () => {
    // The scan read JH as "Jerry", and a 10th hole on a nine-hole card.
    const read = [{ ...readRow('Jerry', jh.strokes), holes: [...readRow('Jerry', jh.strokes).holes, { number: 10, strokes: 4 }] }];
    expect(compareScores(read, answerOf([jh]))).toMatchObject({ right: 9, wrong: 1, wrongs: [{ row: 'JH', hole: 10, card: null, read: 4 }] });
  });

  it('counts a row the scan missed as blank, and one it invented as wrong', () => {
    const missed = compareScores([readRow('JH', jh.strokes)], answerOf([jh, dad]));
    expect(missed).toMatchObject({ right: 9, blank: 8, wrong: 0, rowsMissing: ['Dad'], rowsExtra: [] });
    const invented = compareScores([readRow('JH', jh.strokes), readRow('Par', [4, 4, 3])], answerOf([jh]));
    expect(invented).toMatchObject({ right: 9, blank: 0, wrong: 3, rowsMissing: [], rowsExtra: ['Row 2 (Par)'] });
    expect(invented.wrongs[0]).toEqual({ row: 'Row 2 (Par)', hole: 1, card: null, read: 4 });
    // A row read with no name is labelled by its place.
    expect(compareScores([readRow('JH', jh.strokes), readRow(null, [4])], answerOf([jh])).rowsExtra).toEqual(['Row 2 (no name)']);
  });

  it('counts every score as blank when nothing was read', () => {
    expect(compareScores(null, answerOf([jh, dad]))).toEqual({ right: 0, blank: 17, wrong: 0, wrongs: [], rowsMissing: ['JH', 'Dad'], rowsExtra: [] });
  });
});

describe('finished cards against the bar spec #461 sets', () => {
  /** A score with these counts: `misread` of the wrong ones are scores the card has. */
  const scored = (right: number, blank: number, misread: number, invented = 0) => ({
    right,
    blank,
    wrong: misread + invented,
    wrongs: [
      ...Array.from({ length: misread }, () => ({ row: 'JH', hole: 1, card: 4, read: 5 })),
      ...Array.from({ length: invented }, () => ({ row: 'JH', hole: 1, card: null, read: 5 })),
    ],
    rowsMissing: [],
    rowsExtra: [],
  });

  it('meets it with at most 1 filled box in 100 wrong, and at least 85% of the scores filled, over every card', () => {
    expect(scoresAgainstBar([scored(60, 0, 1), scored(39, 0, 0)])).toEqual({
      filled: 100,
      wrong: 1,
      scores: 100,
      filledScores: 100,
      wrongMet: true,
      filledMet: true,
    });
    expect(scoresAgainstBar([scored(98, 0, 1, 1)])).toMatchObject({ filled: 100, wrong: 2, wrongMet: false });
    // 85 of 100 scores filled meets it; 84 doesn't.
    expect(scoresAgainstBar([scored(85, 15, 0)])).toMatchObject({ scores: 100, filledScores: 85, filledMet: true });
    expect(scoresAgainstBar([scored(84, 16, 0)])).toMatchObject({ filledScores: 84, filledMet: false });
  });

  it('counts a misread score as filled, and a score read where the card has none as filled but not as a score', () => {
    expect(scoresAgainstBar([scored(84, 15, 1, 1)])).toEqual({ filled: 86, wrong: 2, scores: 100, filledScores: 85, wrongMet: false, filledMet: true });
  });

  it('fails a run that filled nothing, or scored no finished card', () => {
    expect(scoresAgainstBar([scored(0, 17, 0)])).toMatchObject({ filled: 0, wrong: 0, wrongMet: false, filledMet: false });
    expect(scoresAgainstBar([])).toMatchObject({ scores: 0, wrongMet: false, filledMet: false });
  });

  it('leaves the finished cards’ total out of a run of course cards alone', () => {
    const tees = { right: 29, blank: 0, wrong: 0, wrongs: [], teesMissing: [], teesExtra: [] };
    expect(reportOf([{ name: 'tees', outcome: 'read', mode: 'teeCard', score: tees }])).toBe(
      ['tees: read. 29 right, 0 blank, 0 wrong.', '', 'Course cards in total: 29 right (100%), 0 blank (0%), 0 wrong (0%), of 29 values.'].join('\n'),
    );
  });

  it('is reported per card and in total, beside the course cards, with each wrong score and each row the scan missed', () => {
    const misread = [readRow('JH', jh.strokes.map((s, i) => (i === 2 ? null : i === 4 ? 8 : s))), readRow('Dad', dad.strokes.map((s, i) => (i === 4 ? 5 : s)))];
    const report = reportOf([
      { name: 'finished', outcome: 'read', mode: 'scores', score: compareScores(misread, answerOf([jh, dad])) },
      { name: 'missed', outcome: 'unreadable', mode: 'scores', score: compareScores(null, answerOf([jh])) },
      { name: 'tees', outcome: 'failed (500)', mode: 'teeCard', score: null },
    ]);
    expect(report).toBe(
      [
        'finished: read. 15 right, 1 blank, 2 wrong. 2 of 17 filled boxes wrong (11.8%), missing the bar of 1 in 100; ' +
          '16 of 17 scores filled (94.1%), meeting the bar of 85%.',
        '  JH, hole 5: the card says 6, the scan read 8',
        '  Dad, hole 5: the card has no score, the scan read 5',
        'missed: unreadable. 0 right, 9 blank, 0 wrong. Nothing filled, missing the bar of 1 in 100; 0 of 9 scores filled (0.0%), missing the bar of 85%.',
        '  JH: not in the scan, so its scores count as blank',
        'tees: failed (500), so not scored.',
        '',
        'Finished cards in total: 2 of 17 filled boxes wrong (11.8%), missing the bar of 1 in 100; 16 of 26 scores filled (61.5%), missing the bar of 85%.',
      ].join('\n'),
    );
  });

  it('reports the bar’s edges as met, and a rate just past one as missed, never rounded onto it', () => {
    const line = (score: ReturnType<typeof scored>) => reportOf([{ name: 'c', outcome: 'read', mode: 'scores', score }]).split('\n').at(-1);
    expect(line(scored(99, 0, 1))).toBe('Finished cards in total: 1 of 100 filled boxes wrong (1.0%), meeting the bar of 1 in 100; 100 of 100 scores filled (100.0%), meeting the bar of 85%.');
    expect(line(scored(85, 15, 0))).toContain('85 of 100 scores filled (85.0%), meeting the bar of 85%.');
    // Away from the bar a rate is rounded to the nearest, whether it meets the bar or not:
    // 1 in 9 is 11.11%, 2 of 3 is 66.67%, 1 in 300 is 0.33%, 16 of 18 is 88.89%.
    expect(line(scored(8, 0, 1))).toContain('1 of 9 filled boxes wrong (11.1%)');
    expect(line(scored(2, 1, 0))).toContain('2 of 3 scores filled (66.7%)');
    expect(line(scored(299, 0, 1))).toContain('1 of 300 filled boxes wrong (0.3%), meeting');
    expect(line(scored(16, 2, 0))).toContain('16 of 18 scores filled (88.9%), meeting');
    // 1 in 99 is 1.01%, and 1699 of 1999 is 84.99%: each is shown rounded away from the bar, never onto it.
    expect(line(scored(98, 0, 1))).toContain('1 of 99 filled boxes wrong (1.1%), missing the bar of 1 in 100');
    expect(line(scored(1699, 300, 0))).toContain('1699 of 1999 scores filled (84.9%), missing the bar of 85%.');
  });
});
