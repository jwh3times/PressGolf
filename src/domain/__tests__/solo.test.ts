import { makeRound } from '../factory';
import { withHandicapPops } from '../handicap';
import type { GameKey } from '../types';
import { buildSeason } from '../season';
import { cardSummary, cardText, isSolo, toParSpoken, toParText } from '../solo';
import { flat, makeTestCourse, makeTestGroup, makeTestPlayers, makeTestRound } from './helpers';

/** The solo round (#349): one player, and so no games. */

describe('a solo round', () => {
  const course = makeTestCourse();
  const group = makeTestGroup(4);

  test('is a round made for one player, with every game off', () => {
    const round = makeRound(group, course, ['b']);

    expect(isSolo(round)).toBe(true);
    for (const key of Object.keys(round.games) as GameKey[]) expect(round.games[key].on).toBe(false);
  });

  test('two players make an ordinary round, with the usual games on', () => {
    const round = makeRound(group, course, ['a', 'b']);

    expect(isSolo(round)).toBe(false);
    expect(round.games.nassau.on).toBe(true);
    expect(round.games.skins.on).toBe(true);
  });

  test('takes no pops, whatever the handicaps and the house rule', () => {
    const indexed = {
      ...group,
      players: group.players.map((p) => ({ ...p, handicapIndex: 18 })),
    };
    const round = makeRound(indexed, course, ['b']);
    const full = { ...round, options: { ...round.options, strokes: 'full' as const } };

    const [after] = withHandicapPops([full], course, indexed.players);

    expect(after.pops).toEqual({ b: 0 });
  });

  test('a group of one in an outing is not a solo round: outings play as they always have', () => {
    const round = makeRound(group, course, ['c'], { outingId: 'o1' });

    expect(isSolo(round)).toBe(false);
    expect(round.games.nassau.on).toBe(true);
  });
});

describe("a solo round's card summary", () => {
  const players = makeTestPlayers(1);

  test('totals the strokes and the score to par of the holes played, by nine', () => {
    // The front nine all in 5 (par 36), then 4, 4, 3 on the back's first three (par 4, 4, 3).
    const round = makeTestRound({ scores: [[...flat(5, 9), 4, 4, 3]] });

    expect(cardSummary(round, makeTestCourse(), players)).toEqual({
      total: { strokes: 56, toPar: 9, played: 12, holes: 18 },
      front: { strokes: 45, toPar: 9, played: 9, holes: 9 },
      back: { strokes: 11, toPar: 0, played: 3, holes: 9 },
    });
  });

  test('a nine-hole card has no back nine', () => {
    const round = makeTestRound({ scores: [[3, 4]], holeCount: 9 });

    expect(cardSummary(round, makeTestCourse(9), players)).toEqual({
      total: { strokes: 7, toPar: -2, played: 2, holes: 9 },
      front: { strokes: 7, toPar: -2, played: 2, holes: 9 },
      back: null,
    });
  });

  test('a hole picked up under a max-score rule counts at the most the rule allows', () => {
    // Hole 2 is a par 5: picked up under double bogey, it counts as a 7.
    const round = makeTestRound({
      scores: [[4, null]],
      pickups: { '1:a': true },
      options: { maxScore: 'double_bogey' },
    });

    expect(cardSummary(round, makeTestCourse(), players).total).toEqual({ strokes: 11, toPar: 2, played: 2, holes: 18 });
  });
});

describe('the score to par, written out', () => {
  test.each([
    [0, 'E', 'even'],
    [12, '+12', '12 over'],
    [-2, '-2', '2 under'],
  ])('%i reads %s, and is spoken as "%s"', (toPar, text, spoken) => {
    expect(toParText(toPar)).toBe(text);
    expect(toParSpoken(toPar)).toBe(spoken);
  });

  test('a card total reads strokes and to par, or a dash before any hole is played', () => {
    expect(cardText({ strokes: 84, toPar: 12, played: 18, holes: 18 })).toBe('84 · +12');
    expect(cardText({ strokes: 0, toPar: 0, played: 0, holes: 18 })).toBe('–');
  });
});

describe('the season ledger', () => {
  test('counts a posted solo round as a round played, with nothing won or lost', () => {
    const group = makeTestGroup(2);
    const round = { ...makeTestRound({ scores: [flat(4)] }), status: 'completed' as const };

    const season = buildSeason(group, [round], [makeTestCourse()]);

    expect(season.roundsCounted).toBe(1);
    expect(season.entries).toContainEqual({ playerId: 'a', net: 0, roundsPlayed: 1 });
    expect(season.entries).toContainEqual({ playerId: 'b', net: 0, roundsPlayed: 0 });
  });
});
