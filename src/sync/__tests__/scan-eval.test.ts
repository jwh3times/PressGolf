import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkAnswer, type Row } from '../../../scripts/scan-eval/answer';
import { DAILY_SCANS, loadCards, MAX_IMAGES, MAX_PHOTO_BYTES, MEDIA_TYPES, planFor } from '../../../scripts/scan-eval/cards';
import { compareCard, expectedIndexes } from '../../../scripts/scan-eval/compare';
import { draftFrom } from '../../../supabase/functions/_shared/tees';
import * as readScorecard from '../../../supabase/functions/read-scorecard/card';

/**
 * The scan eval (#403): the maintainer's script that sends real scorecard photos through
 * the deployed `read-scorecard` and scores what comes back against answers typed in by
 * hand. These test its parts that need no network: the answer file, the comparison, and
 * the cards folder with the plan it prints before spending anything.
 */

/** A row of nine values, as an answer file types a card's row. */
const nine = (value: (i: number) => number | null) => Array.from({ length: 9 }, (_, i) => value(i));

const blueTee = {
  name: 'Blue',
  slope: 128,
  rating: 35.6,
  yards: [380, 402, 165, 355, 410, 371, 520, 340, 395],
  par: [4, 4, 3, 4, 4, 4, 5, 4, 4],
  strokeIndex: [5, 1, 9, 7, 3, 6, 2, 8, 4],
};

describe('an answer file, typed in from a card', () => {
  it('is a hole count and each tee’s name, slope, rating and rows, with null for what the card doesn’t print', () => {
    const red = { name: 'Red', slope: null, rating: null, yards: nine(() => 300), par: nine(() => 4), strokeIndex: null };
    expect(checkAnswer({ holeCount: 9, tees: [blueTee, red] })).toEqual({
      ok: true,
      answer: { holeCount: 9, tees: [blueTee, { ...red, strokeIndex: nine(() => null) }] },
    });
  });

  it('says what’s wrong with one before a scan is spent on it', () => {
    const checked = checkAnswer({
      holeCount: 9,
      tees: [
        { ...blueTee, par: [4, 4, 3] },
        { ...blueTee, name: ' blue ', slope: 'x', yards: nine((i) => (i === 4 ? 4.5 : 300)) },
        { ...blueTee, name: '', rating: '35' },
      ],
    });
    expect(checked).toEqual({
      ok: false,
      problems: [
        'Tee 1 (Blue): par has 3 values; the card has 9 holes.',
        'Tee 2 (blue): its name is another tee’s; tees are matched by name.',
        'Tee 2 (blue): slope has to be a number or null.',
        'Tee 2 (blue): yards has to hold whole numbers or null.',
        'Tee 3: it needs a name, as the card prints it.',
        'Tee 3: rating has to be a number or null.',
      ],
    });
    // The committed example, made-up values, stays one the eval takes.
    const example = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../scripts/scan-eval/example/answer.json'), 'utf8'));
    expect(checkAnswer(example)).toMatchObject({ ok: true });
    expect(checkAnswer({ holeCount: 10, tees: [blueTee] })).toEqual({ ok: false, problems: ['holeCount has to be 9 or 18.'] });
    expect(checkAnswer({ holeCount: 18, tees: [] })).toEqual({ ok: false, problems: ['tees has to list at least one tee.'] });
    expect(checkAnswer(null)).toMatchObject({ ok: false });
  });
});

/** A draft as `read-scorecard` gives one back, from rows. */
function draftTee(name: string | null, slope: number | null, rating: number | null, rows: { yards: Row; par: Row; strokeIndex: Row }) {
  return {
    name,
    slope,
    rating,
    holes: rows.yards.map((yards, i) => ({ number: i + 1, yards, par: rows.par[i], strokeIndex: rows.strokeIndex[i] })),
  };
}

const answerOf = (tees: Record<string, unknown>[], holeCount: 9 | 18 = 9) => {
  const checked = checkAnswer({ holeCount, tees });
  if (!checked.ok) throw new Error(checked.problems.join(' '));
  return checked.answer;
};

describe('a scan scored against its card’s answer', () => {
  it('counts every value the card prints, and its hole count, as right when the scan reads it so', () => {
    const draft = { holeCount: 9 as const, tees: [draftTee('Blue', 128, 35.6, blueTee)] };
    expect(compareCard(draft, answerOf([blueTee]))).toEqual({ right: 30, blank: 0, wrong: 0, wrongs: [], teesMissing: [], teesExtra: [] });
  });

  it('counts a blank where the scan read nothing, and lists each wrong value with what the card says', () => {
    const read = {
      yards: blueTee.yards.map((y, i) => (i === 2 ? 185 : y)),
      par: blueTee.par.map((p, i) => (i === 6 ? null : p)),
      strokeIndex: blueTee.strokeIndex,
    };
    // The card prints no rating for Blue, but the scan read one.
    const draft = { holeCount: 9 as const, tees: [draftTee('Blue', null, 36.1, read)] };
    expect(compareCard(draft, answerOf([{ ...blueTee, rating: null }]))).toEqual({
      right: 26,
      blank: 2,
      wrong: 2,
      wrongs: [
        { tee: 'Blue', hole: null, field: 'rating', card: null, read: 36.1 },
        { tee: 'Blue', hole: 3, field: 'yards', card: 165, read: 185 },
      ],
      teesMissing: [],
      teesExtra: [],
    });
  });

  it('matches tees by name, not by order: a tee the scan missed is blank, one it invented is wrong', () => {
    const white = { ...blueTee, name: 'White', yards: nine(() => 300) };
    const draft = {
      holeCount: 9 as const,
      tees: [draftTee('white ', 128, 35.6, white), draftTee('Gold', null, null, { yards: nine(() => null), par: nine((i) => (i < 2 ? 4 : null)), strokeIndex: nine(() => null) })],
    };
    const score = compareCard(draft, answerOf([blueTee, white]));
    expect(score).toMatchObject({ right: 30, blank: 29, wrong: 2, teesMissing: ['Blue'], teesExtra: ['Gold'] });
    expect(score.wrongs).toEqual([
      { tee: 'Gold', hole: 1, field: 'par', card: null, read: 4 },
      { tee: 'Gold', hole: 2, field: 'par', card: null, read: 4 },
    ]);
  });

  it('matches a name past 40 characters as Press cuts it, and labels a tee read with no name', () => {
    const long = { ...blueTee, name: 'Championship tees from the back of the 18th green' };
    const unnamed = draftTee(null, null, null, { yards: nine(() => null), par: nine(() => null), strokeIndex: nine((i) => (i === 0 ? 1 : null)) });
    const draft = { holeCount: 9 as const, tees: [draftTee(long.name.slice(0, 40), 128, 35.6, long), unnamed] };
    const score = compareCard(draft, answerOf([long]));
    expect(score).toMatchObject({ right: 30, wrong: 1, teesMissing: [], teesExtra: ['Tee 2 (no name)'] });
    expect(score.wrongs).toEqual([{ tee: 'Tee 2 (no name)', hole: 1, field: 'strokeIndex', card: null, read: 1 }]);
  });

  it('scores a ladies’ row against the tee it’s printed for, not the men’s', () => {
    const red = { ...blueTee, name: 'Red', par: blueTee.par.map((p, i) => (i === 3 ? 5 : p)), strokeIndex: [6, 2, 9, 1, 3, 5, 4, 8, 7] };
    // The scan gave Red the men's par and stroke index rows.
    const draft = { holeCount: 9 as const, tees: [draftTee('Blue', 128, 35.6, blueTee), draftTee('Red', 128, 35.6, { ...red, par: blueTee.par, strokeIndex: blueTee.strokeIndex })] };
    const score = compareCard(draft, answerOf([blueTee, red]));
    // Red's 29 values: hole 4's par, and six of its nine stroke indexes, differ from the men's.
    expect(score).toMatchObject({ right: 30 + 22, blank: 0, wrong: 7 });
    expect(score.wrongs.filter((wrong) => wrong.field === 'par')).toEqual([{ tee: 'Red', hole: 4, field: 'par', card: 5, read: 4 }]);
  });

  it('ranks a nine-hole card’s eighteen-hole stroke indexes, as Press does, before comparing them', () => {
    const printed = [9, 1, 17, 13, 5, 11, 3, 15, 7];
    const draft = { holeCount: 9 as const, tees: [draftTee('Blue', 128, 35.6, { ...blueTee, strokeIndex: [5, 1, 9, 7, 3, 6, 2, 8, 4] })] };
    expect(compareCard(draft, answerOf([{ ...blueTee, strokeIndex: printed }]))).toMatchObject({ right: 30, wrong: 0 });
  });

  it('ranks the card’s stroke indexes exactly as Press’s own checks do', () => {
    const rows: Row[] = [
      [9, 1, 17, 13, 5, 11, 3, 15, 7],
      [9, 1, 17, 13, 5, 11, 3, 15, null],
      [5, 1, 9, 7, 3, 6, 2, 8, 4],
      [5, 5, 9, 7, 3, 6, 2, 8, 4],
      [10, 2, 18, 14, 6, 12, 4, 16, 8, 1, 3, 5, 7, 9, 11, 13, 15, 17],
      [10, 2, 18, 14, 6, 12, 4, 16, 8, 1, 3, 5, 7, 9, 11, 13, 15, 19],
    ];
    for (const row of rows) {
      for (const holeCount of [9, 18] as const) {
        const press = draftFrom({ holeCount, tees: [{ name: 'Blue', strokeIndex: row }] })!.tees[0].holes.map((hole) => hole.strokeIndex);
        expect(expectedIndexes(row, holeCount)).toEqual(press);
      }
    }
  });

  it('counts every value, and the hole count, as blank when nothing was read', () => {
    expect(compareCard(null, answerOf([{ ...blueTee, slope: null }]))).toEqual({
      right: 0,
      blank: 29,
      wrong: 0,
      wrongs: [],
      teesMissing: ['Blue'],
      teesExtra: [],
    });
  });

  it('counts a misread hole count as one wrong, the card’s stroke indexes ranked at the hole count the scan gave', () => {
    const printed = [9, 1, 17, 13, 5, 11, 3, 15, 7];
    // Holes 10 to 18 aren't on the card: the one value read there is wrong too.
    const eighteen = { yards: [...blueTee.yards, 400, ...Array(8).fill(null)], par: [...blueTee.par, ...nine(() => null)], strokeIndex: [...printed, ...nine(() => null)] };
    const score = compareCard({ holeCount: 18, tees: [draftTee('Blue', 128, 35.6, eighteen)] }, answerOf([{ ...blueTee, strokeIndex: printed }]));
    expect(score).toMatchObject({ right: 29, blank: 0, wrong: 2 });
    expect(score.wrongs).toEqual([
      { tee: null, hole: null, field: 'holeCount', card: 9, read: 18 },
      { tee: 'Blue', hole: 10, field: 'yards', card: null, read: 400 },
    ]);
  });
});

describe('the cards folder, read before anything is sent', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-eval-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  /** A card's folder: its photos, named as given, and its answer (null for none). */
  function card(name: string, photos: string[], answer: unknown = { holeCount: 9, tees: [blueTee] }) {
    fs.mkdirSync(path.join(root, name));
    for (const photo of photos) fs.writeFileSync(path.join(root, name, photo), 'photo');
    if (answer !== null) fs.writeFileSync(path.join(root, name, 'answer.json'), typeof answer === 'string' ? answer : JSON.stringify(answer));
  }

  it('gives each card its photos in name order and its answer, and the plan says the cost and the scans before any is sent', () => {
    card('pinehurst-8', ['2-back.jpg', '1-front.JPEG']);
    card('nine-holer', ['card.png', 'notes.txt']);
    const loaded = loadCards(root);
    expect(loaded).toEqual({
      ok: true,
      cards: [
        {
          name: 'nine-holer',
          photos: [{ file: path.join(root, 'nine-holer', 'card.png'), mediaType: 'image/png' }],
          mode: 'teeCard',
          answer: expect.objectContaining({ holeCount: 9 }),
        },
        {
          name: 'pinehurst-8',
          mode: 'teeCard',
          photos: [
            { file: path.join(root, 'pinehurst-8', '1-front.JPEG'), mediaType: 'image/jpeg' },
            { file: path.join(root, 'pinehurst-8', '2-back.jpg'), mediaType: 'image/jpeg' },
          ],
          answer: expect.objectContaining({ holeCount: 9 }),
        },
      ],
    });
    expect(planFor(loaded.ok ? loaded.cards : [])).toEqual({
      ok: true,
      text: '2 cards, 3 photos. At about $0.002 a photo (2026-11-26 pricing) that costs about $0.006, and it uses 2 of the test account’s 10 scans today.',
    });
  });

  it('refuses a folder that isn’t there or holds no cards, and names each card that isn’t ready', () => {
    expect(loadCards(path.join(root, 'nowhere'))).toEqual({ ok: false, problems: [`There’s no cards folder at ${path.join(root, 'nowhere')}.`] });
    expect(loadCards(root)).toEqual({ ok: false, problems: [`There are no cards in ${root}: each card is a folder of its photos and an answer.json.`] });
    card('no-photos', []);
    card('no-answer', ['1.jpg'], null);
    card('bad-answer', ['1.jpg'], '{ holeCount: 9');
    card('wrong-answer', ['1.jpg'], { holeCount: 9, tees: [] });
    card('five-photos', ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg']);
    expect(loadCards(root)).toEqual({
      ok: false,
      problems: [
        'bad-answer: answer.json isn’t JSON.',
        'five-photos: 5 photos; a scan takes 1 to 4.',
        'no-answer: it has no answer.json.',
        'no-photos: 0 photos; a scan takes 1 to 4.',
        'wrong-answer: tees has to list at least one tee.',
      ],
    });
  });

  it('holds the same limits as read-scorecard', () => {
    expect({ MAX_IMAGES, DAILY_SCANS }).toEqual({ MAX_IMAGES: readScorecard.MAX_IMAGES, DAILY_SCANS: readScorecard.DAILY_SCANS });
    expect(new Set(Object.values(MEDIA_TYPES))).toEqual(new Set(readScorecard.IMAGE_TYPES));
    // The largest photo it lets through is one the function takes once it's base64.
    expect(Math.ceil(MAX_PHOTO_BYTES / 3) * 4).toBeLessThanOrEqual(readScorecard.MAX_IMAGE_BASE64);
  });

  it('refuses a photo too large to send, and more cards than a day’s scans', () => {
    card('huge', ['1.jpg']);
    fs.writeFileSync(path.join(root, 'huge', '1.jpg'), Buffer.alloc(5 * 1024 * 1024 + 1));
    card('just-fits', ['1.jpg']);
    fs.writeFileSync(path.join(root, 'just-fits', '1.jpg'), Buffer.alloc(5 * 1024 * 1024));
    expect(loadCards(root)).toEqual({ ok: false, problems: ['huge: 1.jpg is over 5 MB; a scan takes each photo under 5 MB.'] });
    const cards = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `card-${i}`, photos: [{ file: 'x.jpg', mediaType: 'image/jpeg' as const }], mode: 'teeCard' as const, answer: answerOf([blueTee]) }));
    expect(planFor(cards(10))).toMatchObject({ ok: true });
    expect(planFor(cards(11))).toEqual({ ok: false, text: '11 cards, but the test account gets 10 scans a day. Run 10 or fewer at a time.' });
  });
});
