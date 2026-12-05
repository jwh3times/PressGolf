import type { Course, Group, Outing, Round } from '../../domain/types';
import { applyMoveNotices, followMoveNotices, keepingPhoneOnly, type MoveNotice } from '../move-notices';
import { toRows, type Documents } from '../rows';
import { demoDocuments } from './fixtures';

const demo = demoDocuments();

const group: Group = {
  ...demo.groups[0],
  id: 'g1',
  players: [
    { ...demo.groups[0].players[0], id: 'p1' },
    { ...demo.groups[0].players[1], id: 'p:2' },
  ],
  youId: 'p1',
  defaultCourseId: 'c1',
};

const course: Course = {
  ...demo.courses[0],
  id: 'c1',
  tees: [
    { ...demo.courses[0].tees[0], id: 't1' },
    { ...demo.courses[0].tees[0], id: 't2' },
  ],
};

const round: Round = {
  ...demo.rounds[0],
  id: 'r1',
  groupId: 'g1',
  courseId: 'c1',
  outingId: 'o1',
  playerIds: ['p1', 'p:2'],
  teeId: 't1',
  playerTees: { 'p:2': 't2' },
  pops: { p1: 3, 'p:2': -1 },
  handicapTees: { p1: 't1', 'p:2': 't2' },
  scores: { p1: [4, null], 'p:2': [5, 6] },
  junk: { '0:p1:sandie': true, '1:p:2:greenie': true },
  pickups: { '1:p:2': true },
  presses: [{ id: 'press1', by: 'p1', against: 'p:2', startHole: 4, endHole: 8, stake: 500 }],
  wolfPicks: [
    { hole: 0, wolf: 'p1', partner: 'p:2' },
    { hole: 1, wolf: 'p:2', partner: null },
  ],
  options: { ...demo.rounds[0].options, teams: [['p1', 'p:2']], matchPairings: [['p:2', 'p1']] },
};

const outing: Outing = {
  ...demo.outings[0],
  id: 'o1',
  groupId: 'g1',
  courseId: 'c1',
  field: ['p1', 'p:2'],
  fieldGames: {
    fieldSkins: { ...demo.outings[0].fieldGames.fieldSkins, entrants: ['p1'] },
    scats: { ...demo.outings[0].fieldGames.scats, entrants: ['p:2', 'p1'] },
  },
  roundIds: ['r1'],
};

/** Someone else's day on this phone, and the guest's own bag and season beside it. */
const mine = demo.rounds.find((r) => r.id !== demo.rounds[0].id && r.outingId === null)!;
const held = {
  groups: [group, demo.groups[1]],
  courses: [course, demo.courses[1] ?? { ...demo.courses[0], id: 'c-mine' }],
  rounds: [round, mine],
  outings: [outing],
  clubs: demo.clubs,
  marks: [],
  activeGroupId: 'g1',
};

const notices: MoveNotice[] = [
  { kind: 'outing', from_id: 'o1', to_id: null },
  { kind: 'group', from_id: 'g1', to_id: 'G1' },
  { kind: 'player', from_id: 'p1', to_id: 'P1' },
  { kind: 'player', from_id: 'p:2', to_id: 'P:2' },
];

describe('applying move notices', () => {
  const moved = applyMoveNotices(held, notices);

  it("rewrites a group's ids, and marks it as only on this phone", () => {
    expect(moved.groups[0]).toEqual({
      ...group,
      id: 'G1',
      players: [
        { ...group.players[0], id: 'P1' },
        { ...group.players[1], id: 'P:2' },
      ],
      youId: 'P1',
      defaultCourseId: 'c1',
      phoneOnly: true,
    });
  });

  it('leaves every course where it is, since the course library keeps it (#378)', () => {
    expect(moved.courses).toBe(held.courses);
  });

  it('rewrites every id in a round, including those held in keys', () => {
    expect(moved.rounds[0]).toEqual({
      ...round,
      groupId: 'G1',
      courseId: 'c1',
      playerIds: ['P1', 'P:2'],
      teeId: 't1',
      playerTees: { 'P:2': 't2' },
      pops: { P1: 3, 'P:2': -1 },
      handicapTees: { P1: 't1', 'P:2': 't2' },
      scores: { P1: [4, null], 'P:2': [5, 6] },
      junk: { '0:P1:sandie': true, '1:P:2:greenie': true },
      pickups: { '1:P:2': true },
      presses: [{ id: 'press1', by: 'P1', against: 'P:2', startHole: 4, endHole: 8, stake: 500 }],
      wolfPicks: [
        { hole: 0, wolf: 'P1', partner: 'P:2' },
        { hole: 1, wolf: 'P:2', partner: null },
      ],
      options: { ...round.options, teams: [['P1', 'P:2']], matchPairings: [['P:2', 'P1']] },
    });
  });

  it('rewrites every id in an outing, and marks it detached', () => {
    expect(moved.outings[0]).toEqual({
      ...outing,
      groupId: 'G1',
      courseId: 'c1',
      field: ['P1', 'P:2'],
      fieldGames: {
        fieldSkins: { ...outing.fieldGames.fieldSkins, entrants: ['P1'] },
        scats: { ...outing.fieldGames.scats, entrants: ['P:2', 'P1'] },
      },
      detached: true,
    });
  });

  it('follows the active group', () => {
    expect(moved.activeGroupId).toBe('G1');
  });

  it('leaves everything else exactly as it was', () => {
    expect(moved.groups[1]).toBe(held.groups[1]);
    expect(moved.courses[1]).toBe(held.courses[1]);
    expect(moved.rounds[1]).toBe(mine);
    expect(moved.clubs).toBe(held.clubs);
    expect(applyMoveNotices({ ...held, activeGroupId: 'elsewhere' }, notices).activeGroupId).toBe('elsewhere');
  });

  it('changes nothing the second time', () => {
    expect(applyMoveNotices(moved, notices)).toBe(moved);
  });

  it('changes nothing with no notices, or none about what this phone holds', () => {
    expect(applyMoveNotices(held, [])).toBe(held);
    const elsewhere: MoveNotice[] = [
      { kind: 'outing', from_id: 'not-here', to_id: null },
      { kind: 'group', from_id: 'not-here', to_id: 'x' },
      { kind: 'player', from_id: 'not-here', to_id: 'x' },
    ];
    expect(applyMoveNotices(held, elsewhere)).toBe(held);
  });

  it('keeps the kinds of id apart, when two share a value', () => {
    const shared = { ...held, groups: [group], courses: [{ ...course, id: 'g1' }], rounds: [], outings: [] };
    const after = applyMoveNotices(shared, [{ kind: 'group', from_id: 'g1', to_id: 'G1' }]);
    expect(after.groups[0].id).toBe('G1');
    expect(after.courses[0].id).toBe('g1');
  });

  it("gives a player the phone holds on a moved group an id of this guest's own, with no notice for it, and leaves the tee", () => {
    const after = applyMoveNotices(
      {
        ...held,
        groups: [{ ...group, players: [...group.players, { ...group.players[0], id: 'removed' }] }],
        courses: [{ ...course, tees: [...course.tees, { ...course.tees[0], id: 'c1_default' }] }],
        rounds: [{ ...round, playerIds: [...round.playerIds, 'removed'], teeId: 'c1_default', playerTees: {}, handicapTees: {} }],
      },
      notices,
    );
    const player = after.groups[0].players[after.groups[0].players.length - 1].id;
    expect(player).toBe('G1:removed');
    expect(after.rounds[0].playerIds).toContain(player);
    expect(after.rounds[0].teeId).toBe('c1_default');
    expect(after.courses[0].tees.map((tee) => tee.id)).toEqual(['t1', 't2', 'c1_default']);
    expect(applyMoveNotices(after, notices)).toBe(after);
  });

  it('leaves a null tee, you and default course null', () => {
    const after = applyMoveNotices(
      {
        ...held,
        groups: [{ ...group, youId: null, defaultCourseId: null }],
        rounds: [{ ...round, teeId: null }],
      },
      notices,
    );
    expect(after.groups[0]).toMatchObject({ youId: null, defaultCourseId: null });
    expect(after.rounds[0].teeId).toBeNull();
  });
});

describe('what goes to the server', () => {
  const moved: Documents = applyMoveNotices(held, notices);

  it('leaves out a detached outing, its rounds, and a moved group nothing else uses, and sends the course as it is', () => {
    const rows = toRows(moved);
    expect(rows.outings).toEqual([]);
    expect(rows.outing_field).toEqual([]);
    expect(rows.outing_field_games).toEqual([]);
    expect(rows.outing_field_entrants).toEqual([]);
    expect(rows.rounds.map((r) => r.id)).toEqual([mine.id]);
    expect(rows.scores.every((s) => s.round_id === mine.id)).toBe(true);
    expect(rows.groups.map((g) => g.id)).not.toContain('G1');
    expect(rows.players.map((p) => p.id)).not.toContain('P1');
    expect(rows.courses.map((c) => c.id)).toContain('c1');
    expect(rows.tees.map((t) => t.id)).toEqual(expect.arrayContaining(['t1', 't2']));
  });

  it('sends a moved group up, under its new ids, once a round of its own uses it', () => {
    const rematch: Round = { ...moved.rounds[1], id: 'rematch', groupId: 'G1', courseId: 'c1', outingId: null };
    const rows = toRows({ ...moved, rounds: [...moved.rounds, rematch] });
    expect(rows.groups.map((g) => g.id)).toContain('G1');
    expect(rows.players.map((p) => p.id)).toEqual(expect.arrayContaining(['P1', 'P:2']));
    expect(rows.rounds.map((r) => r.id)).toContain('rematch');
    // The day itself still stays.
    expect(rows.rounds.map((r) => r.id)).not.toContain('r1');
    expect(rows.outings).toEqual([]);
  });

  it('keeps an outing of its own syncing, on the moved group', () => {
    const own: Outing = { ...held.outings[0], id: 'own', roundIds: [] };
    const after = applyMoveNotices({ ...held, outings: [...held.outings, own] }, notices);
    const kept = after.outings.find((o) => o.id === 'own')!;
    expect(kept.detached).toBeUndefined();
    expect(kept).toMatchObject({ groupId: 'G1', courseId: 'c1' });
    expect(toRows(after).outings.map((o) => o.id)).toEqual(['own']);
  });

  it('sends them up for an outing of its own too', () => {
    const own: Outing = { ...moved.outings[0], id: 'own', detached: undefined };
    const rows = toRows({ ...moved, outings: [...moved.outings, own] });
    expect(rows.outings.map((o) => o.id)).toEqual(['own']);
    expect(rows.groups.map((g) => g.id)).toContain('G1');
  });
});

describe('adopting what the server has', () => {
  const moved = applyMoveNotices(held, notices);
  const remote: Documents = { groups: [demo.groups[1]], courses: [], rounds: [mine], outings: [], clubs: demo.clubs, marks: [] };

  it('keeps the detached day and the moved group, which the server never had', () => {
    const adopted = keepingPhoneOnly(moved, remote);
    expect(adopted.outings).toEqual([moved.outings[0]]);
    expect(adopted.rounds).toEqual([mine, moved.rounds[0]]);
    expect(adopted.groups).toEqual([demo.groups[1], moved.groups[0]]);
    // A course comes from the library, with the shared pull: the server's word stands here.
    expect(adopted.courses).toEqual(remote.courses);
    expect(adopted.clubs).toBe(demo.clubs);
  });

  it("keeps the detached day's marks, and takes the account's for the rest (#296)", () => {
    const mark = (id: string, roundId: string) => ({
      id, roundId, hole: 1, position: { lat: 45.5, lng: -122.6 }, accuracy: 5, at: 1, kind: 'partial' as const, clubId: null,
    });
    const onDay = mark('on-day', moved.rounds[0].id);
    const accounts = mark('account', mine.id);
    const adopted = keepingPhoneOnly({ ...moved, marks: [onDay, mark('stale', mine.id)] }, { ...remote, marks: [accounts] });
    expect(adopted.marks).toEqual([accounts, onDay]);
  });

  it('keeps a course the admin deleted, with the round on it that never went up (#382)', () => {
    const gone = { ...course, id: 'gone', removed: true as const };
    const offline: Round = { ...mine, id: 'offline', courseId: gone.id, outingId: null };
    const day: Outing = { ...held.outings[0], id: 'offline-day', courseId: gone.id, detached: undefined };
    const adopted = keepingPhoneOnly({ ...held, courses: [gone], rounds: [offline], outings: [day] }, remote);
    expect(adopted.courses).toEqual([gone]);
    expect(adopted.rounds).toEqual([mine, offline]);
    expect(adopted.outings).toEqual([day]);
  });

  it('takes the server at its word for anything else', () => {
    expect(keepingPhoneOnly(held, remote)).toEqual(remote);
  });

  it("takes the server's copy of a group or course it has as well", () => {
    const copy = { ...moved.groups[0], name: 'From the server', phoneOnly: undefined };
    const adopted = keepingPhoneOnly(moved, { ...remote, groups: [copy] });
    expect(adopted.groups).toEqual([copy]);
  });
});

describe('following notices, with the shared pull in hand', () => {
  /** What the guest's outing looks like from the server now: on the guest's copy, under the guest's ids. */
  const copy: Group = { ...group, id: 'GB', players: group.players.map((player) => ({ ...player, id: `${player.id}B` })) };
  const sharedOuting: Outing = { ...held.outings[0], id: 'theirs', groupId: 'GB', courseId: 'c1', field: copy.players.map((p) => p.id), fieldGames: { fieldSkins: { ...held.outings[0].fieldGames.fieldSkins, entrants: [] }, scats: { ...held.outings[0].fieldGames.scats, entrants: [] } }, roundIds: ['r-theirs'] };
  const sharedRound: Round = { ...round, id: 'r-theirs', outingId: 'theirs', groupId: 'GB', courseId: 'c1', playerIds: copy.players.map((p) => p.id), options: { ...round.options, teams: [], matchPairings: [] }, presses: [], wolfPicks: [], scores: {}, junk: {}, pickups: {}, pops: {}, playerTees: {}, handicapTees: {}, teeId: 't1' };
  const shared: Documents = { groups: [copy], courses: [course], rounds: [sharedRound], outings: [sharedOuting], clubs: [], marks: [] };
  const noticesLessOuting = notices.filter((n) => n.kind !== 'outing');
  const phone = {
    ...held,
    outings: [{ ...sharedOuting, groupId: 'g1', courseId: 'c1', field: ['p1'] }],
    rounds: [{ ...round, id: 'r-theirs', outingId: 'theirs', scores: { p1: [99] } }, mine],
  };

  it("keeps its own day when the server has it on the same ids, with one copy of the group and any unsent score", () => {
    const own: Outing = { ...sharedOuting, groupId: 'G1' };
    const onCopy: Documents = {
      ...shared,
      groups: [{ ...group, id: 'G1', players: [] }],
      outings: [own],
      rounds: [{ ...sharedRound, groupId: 'G1' }],
    };
    const { held: after } = followMoveNotices(phone, noticesLessOuting, onCopy);
    expect(after.groups.filter((g) => g.id === 'G1')).toHaveLength(1);
    expect(after.courses.filter((c) => c.id === 'c1')).toHaveLength(1);
    expect(after.rounds.find((r) => r.id === 'r-theirs')?.scores).toEqual({ P1: [99] });
  });

  it("leaves a day it shares that has nothing to do with what moved, unsent scores and all", () => {
    const elsewhere: Outing = { ...sharedOuting, id: 'elsewhere', groupId: 'other', courseId: 'other', field: [], roundIds: ['r-elsewhere'] };
    const unsent: Round = { ...sharedRound, id: 'r-elsewhere', outingId: 'elsewhere', groupId: 'other', courseId: 'other', playerIds: [], scores: { someone: [99] } };
    const { held: after } = followMoveNotices(
      { ...phone, outings: [...phone.outings, elsewhere], rounds: [...phone.rounds, unsent] },
      noticesLessOuting,
      { ...shared, outings: [...shared.outings, elsewhere], rounds: [...shared.rounds, { ...unsent, scores: {} }] },
    );
    expect(after.rounds.find((r) => r.id === 'r-elsewhere')?.scores).toEqual({ someone: [99] });
  });

  it("takes the server's copy of a day it still shares, rather than rewriting its own", () => {
    const { held: after } = followMoveNotices(phone, noticesLessOuting, shared);
    expect(after.outings).toEqual([sharedOuting]);
    expect(after.rounds.find((r) => r.id === 'r-theirs')).toEqual(sharedRound);
    expect(after.groups.map((g) => g.id).sort()).toEqual(['G1', 'GB', ...held.groups.filter((g) => g.id !== 'g1').map((g) => g.id)].sort());
  });

  it('moves what it holds apart from that day', () => {
    const { held: after, notices: followed } = followMoveNotices(phone, noticesLessOuting, shared);
    expect(after.rounds.find((r) => r.id === mine.id)).toEqual(applyMoveNotices(phone, noticesLessOuting).rounds.find((r) => r.id === mine.id));
    expect(after.groups.find((g) => g.id === 'G1')?.phoneOnly).toBe(true);
    expect(followed).toEqual(noticesLessOuting);
  });

  it('leaves a group the shared pull still shows, with its players', () => {
    const shown: Documents = {
      groups: [{ ...group, players: [group.players[0]] }],
      courses: [{ ...course, tees: [course.tees[0]] }],
      rounds: [],
      outings: [{ ...held.outings[0], id: 'still-shared', roundIds: [] }],
      clubs: [],
      marks: [],
    };
    const { held: after, notices: followed } = followMoveNotices({ ...held, outings: [], rounds: [mine] }, noticesLessOuting, shown);
    expect(followed).toEqual([]);
    expect(after.groups.find((g) => g.id === 'g1')).toBeDefined();
    expect(after.groups.find((g) => g.id === 'g1')?.phoneOnly).toBeUndefined();
    expect(after.courses.find((c) => c.id === 'c1')).toBeDefined();
    expect(after.rounds.find((r) => r.id === mine.id)).toEqual(mine);
  });

  it('hands back what it was given when nothing is left to follow, so nothing renders and nothing loops', () => {
    const shown: Documents = { groups: [group], courses: [course], rounds: [], outings: [{ ...held.outings[0], id: 'still-shared', roundIds: [] }], clubs: [], marks: [] };
    const start = { ...held, outings: [], rounds: [mine] };
    expect(followMoveNotices(start, noticesLessOuting, shown).held).toBe(start);
  });

  it('marks a day the server no longer shows as detached, as before', () => {
    const { held: after } = followMoveNotices(held, notices, { groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] });
    expect(after).toEqual(applyMoveNotices(held, notices));
  });
});
