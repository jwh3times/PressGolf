import { buildDemoDataset } from '../../demo/seed';
import { changedRows, countDeletions, deletions, GUEST_WRITES, identify, isEmpty, KEYS, splitByOwner } from '../diff';
import { mergeSynced } from '../merge-synced';
import { emptySnapshot, toRows, TABLES, type Documents, type Snapshot } from '../rows';

function demoRows(): Snapshot {
  const data = buildDemoDataset(1_700_000_000_000);
  const documents: Documents = {
    groups: data.groups,
    courses: data.courses,
    rounds: data.rounds,
    outings: data.outings,
    clubs: data.clubs,
    marks: data.marks,
  };
  return toRows(documents);
}

describe('KEYS', () => {
  it('names a key for every table', () => {
    for (const table of TABLES) {
      expect({ table, keyed: (KEYS[table]?.length ?? 0) > 0 }).toEqual({ table, keyed: true });
    }
  });
});

describe('identify', () => {
  it('separates rows that differ only in which column holds the value', () => {
    // Without length-prefixing, {round_id:'a', player_id:'bc'} and
    // {round_id:'ab', player_id:'c'} would collapse to the same identity and
    // one of them would be silently dropped from a delete.
    const one = identify('round_players', { round_id: 'a', player_id: 'bc' });
    const two = identify('round_players', { round_id: 'ab', player_id: 'c' });
    expect(one).not.toBe(two);
  });

  it('is stable for the same row', () => {
    const row = { round_id: 'r', player_id: 'p', hole: 4 };
    expect(identify('scores', row)).toBe(identify('scores', { ...row }));
  });

  it('ignores columns that are not part of the key', () => {
    expect(identify('scores', { round_id: 'r', player_id: 'p', hole: 4, strokes: 4 })).toBe(
      identify('scores', { round_id: 'r', player_id: 'p', hole: 4, strokes: 9 }),
    );
  });
});

describe('putting a phone and its account together', () => {
  it.each(['mine', 'theirs'] as const)("keeps a row of every table that only `%s` has", (side) => {
    // Every column any table is named or held by, so the row belongs to the parent of the same id.
    const row = { id: 'x', group_id: 'x', course_id: 'x', tee_id: 'x', outing_id: 'x', round_id: 'x', player_id: 'x', club_id: 'x', hole: 0, number: 1, version: 1, slot: 0, key: 'k', kind: 'k' };
    const rows = Object.fromEntries(TABLES.map((table) => [table, [{ ...row }]])) as unknown as Snapshot;
    const out = mergeSynced({ record: null, mine: emptySnapshot(), theirs: emptySnapshot(), [side]: rows });
    expect(TABLES.filter((table) => out[table].length !== 1)).toEqual([]);
  });
});

describe('deletions', () => {
  it('finds nothing when both sides match', () => {
    const rows = demoRows();
    expect(countDeletions(deletions(rows, rows))).toBe(0);
  });

  it("finds everything but the library's courses when the phone has been emptied (#514)", () => {
    const rows = demoRows();
    const course_id = rows.courses[0].id;
    rows.course_hole_notes.push({ course_id, number: 3, text: 'Mine, so it goes.' });
    rows.course_greens.push({ course_id, number: 1, middle_lat: 1, middle_lng: 2, front_lat: null, front_lng: null, back_lat: null, back_lng: null, source: 'map' });
    rows.course_features.push({ course_id, id: 'pond', kind: 'water', hole: 1, points: [[1, 2], [1, 3], [2, 3]], holes: null, source: 'map' });
    rows.course_versions.push({ course_id, version: 1, tees: [] });
    const all = deletions(rows, emptySnapshot());
    const library: (keyof Snapshot)[] = ['courses', 'tees', 'tee_holes', 'course_greens', 'course_features', 'course_versions'];
    for (const table of TABLES) {
      expect({ table, found: all[table].length }).toEqual({ table, found: library.includes(table) ? 0 : rows[table].length });
    }
    for (const table of library) expect({ table, rows: rows[table].length > 0 }).toEqual({ table, rows: true });
  });

  it('leaves a course the phone no longer holds whole, and still finds a tee removed from one it does (#514)', () => {
    const remote = demoRows();
    const [held] = remote.courses;
    const card = remote.tees.find((tee) => tee.course_id === held.id)!;
    const gone = { ...held, id: 'gone' };
    const goneTee = { ...card, id: 'gone-tee', course_id: gone.id };
    remote.courses.push(gone);
    remote.tees.push(goneTee);
    remote.tee_holes.push({ ...remote.tee_holes[0], tee_id: goneTee.id, course_id: gone.id });
    const local = demoRows();
    local.tees = local.tees.filter((tee) => tee.id !== card.id);

    const found = deletions(remote, local);
    expect(found.tees).toEqual([{ id: card.id }]);
    expect(countDeletions(found)).toBe(1);
  });

  it('finds nothing to remove when the phone has more than the server', () => {
    expect(countDeletions(deletions(emptySnapshot(), demoRows()))).toBe(0);
  });

  it('spots a single player dropped from a roster', () => {
    const remote = demoRows();
    const local = demoRows();
    const dropped = local.players.pop()!;
    const found = deletions(remote, local);
    expect(found.players).toEqual([{ id: dropped.id }]);
    expect(countDeletions(found)).toBe(1);
  });

  it('spots a score cleared from one box, and names only its key', () => {
    const remote = demoRows();
    const local = demoRows();
    const removed = local.scores.splice(10, 1)[0];
    const found = deletions(remote, local);
    expect(found.scores).toEqual([
      { round_id: removed.round_id, player_id: removed.player_id, hole: removed.hole },
    ]);
  });

  it('does not confuse a changed value for a deleted row', () => {
    const remote = demoRows();
    const local = demoRows();
    local.scores[0] = { ...local.scores[0], strokes: 11 };
    expect(countDeletions(deletions(remote, local))).toBe(0);
  });
});

describe('changedRows', () => {
  it('sends nothing when the server already holds every row', () => {
    const rows = demoRows();
    const changed = changedRows(structuredClone(rows), rows);
    expect(TABLES.filter((table) => changed[table].length > 0)).toEqual([]);
  });

  it('sends the one score that changed and nothing else', () => {
    const server = demoRows();
    const local = structuredClone(server);
    const edited = local.scores.findIndex((row) => row.strokes == null);
    local.scores[edited] = { ...local.scores[edited], strokes: 5 };

    const changed = changedRows(server, local);
    expect(changed.scores).toEqual([local.scores[edited]]);
    expect(TABLES.filter((table) => changed[table].length > 0)).toEqual(['scores']);
  });

  it('sends rows the server lacks, and a row whose nested value changed', () => {
    const server = demoRows();
    const local = structuredClone(server);
    const added = { ...local.players[0], id: 'new-player' };
    local.players.push(added);
    local.course_greens.push({ course_id: local.courses[0].id, number: 1, middle_lat: 1, middle_lng: 2, front_lat: null, front_lng: null, back_lat: null, back_lng: null, source: 'map' });
    server.course_greens.push({ ...local.course_greens.at(-1)!, middle_lat: 0 });

    const changed = changedRows(server, local);
    expect(changed.players).toEqual([added]);
    expect(changed.course_greens).toEqual([local.course_greens.at(-1)]);
  });

  it('ignores columns only the server has', () => {
    const local = demoRows();
    const server = structuredClone(local);
    server.groups = server.groups.map((row) => ({ ...row, owner_id: 'someone' }));
    expect(changedRows(server, local).groups).toEqual([]);
  });
});

describe('splitByOwner', () => {
  const me = 'owner-me';
  const ann = 'owner-ann';
  /** The guest's phone after merging Ann's day: its own season, and her outing with one cell changed. */
  function phone() {
    const own = demoRows();
    const hers = demoRows();
    // Ann's rows, as the shared pull returns them: with her as owner, under ids of her own.
    const shared = emptySnapshot();
    shared.groups = hers.groups.slice(0, 1).map((row) => ({ ...row, id: `ann-${row.id}`, owner_id: ann }));
    shared.rounds = hers.rounds.slice(0, 1).map((row) => ({ ...row, id: 'ann-round', owner_id: ann }));
    shared.scores = hers.scores
      .filter((row) => row.round_id === hers.rounds[0].id)
      .slice(0, 3)
      .map((row) => ({ ...row, round_id: 'ann-round', owner_id: ann }));
    /** As the phone holds them: rows carry no owner. */
    const strip = <T,>(rows: T[]): T[] =>
      rows.map((row) => {
        const { owner_id: _owner, ...rest } = row as T & { owner_id?: unknown };
        return rest as T;
      });
    const local = structuredClone(own);
    local.groups.push(...strip(shared.groups));
    local.rounds.push(...strip(shared.rounds));
    const cells = strip(shared.scores);
    cells[0] = { ...cells[0], strokes: 9 };
    local.scores.push(...cells);
    return { own, shared, local, changed: cells[0] };
  }

  it('keeps every row this account owns or is adding, and none of someone else\'s day', () => {
    const { own, shared, local } = phone();
    const split = splitByOwner(local, shared, me);
    expect(split.own).toEqual(own);
  });

  it('sends only the cells of their card this phone changed, and only from the tables a guest may write', () => {
    const { shared, local, changed } = phone();
    const { guest } = splitByOwner(local, shared, me);
    expect(guest.scores).toEqual([changed]);
    expect(TABLES.filter((t) => guest[t].length > 0)).toEqual(['scores']);
    expect([...GUEST_WRITES]).toEqual(['scores', 'junk']);
  });

  it('holds back what the phone added under their day, but not a junk claim on their card', () => {
    const { own, shared, local } = phone();
    const group = shared.groups[0].id;
    const press = { ...local.presses[0], id: 'press-mine', round_id: 'ann-round' };
    const pick = { ...local.wolf_picks[0], round_id: 'ann-round', hole: 17 };
    const player = { ...local.players[0], id: 'p-mine', group_id: group };
    const junk = { ...local.junk[0], round_id: 'ann-round', hole: 17 };
    local.presses.push(press);
    local.wolf_picks.push(pick);
    local.players.push(player);
    local.junk.push(junk);
    const split = splitByOwner(local, shared, me);
    expect(split.own.presses).toEqual(own.presses);
    expect(split.own.wolf_picks).toEqual(own.wolf_picks);
    expect(split.own.players).toEqual(own.players);
    expect(split.own.junk).toEqual([...own.junk, junk]);
  });

  it('holds back a tee or green added to their course, and keeps a round of its own played there', () => {
    const { own, shared, local } = phone();
    shared.courses = local.courses.slice(0, 1).map((row) => ({ ...row, id: 'ann-course', owner_id: ann }));
    local.courses.push({ ...local.courses[0], id: 'ann-course' });
    local.tees.push({ ...local.tees[0], id: 'tee-mine', course_id: 'ann-course' });
    local.course_greens.push({ ...local.course_greens[0], course_id: 'ann-course' });
    const round = { ...local.rounds[0], id: 'round-mine', course_id: 'ann-course', group_id: shared.groups[0].id, outing_id: null };
    local.rounds.push(round);
    const split = splitByOwner(local, shared, me);
    expect(split.own.courses).toEqual(own.courses);
    expect(split.own.tees).toEqual(own.tees);
    expect(split.own.course_greens).toEqual(own.course_greens);
    expect(split.own.rounds).toEqual([...own.rounds, round]);
  });

  it("sends this account's hole note on their course, even on a hole the organiser noted too (#380)", () => {
    const { own, shared, local } = phone();
    shared.courses = local.courses.slice(0, 1).map((row) => ({ ...row, id: 'ann-course', owner_id: ann }));
    shared.course_hole_notes = [{ course_id: 'ann-course', owner_id: ann, number: 1, text: 'Hers.' }];
    local.courses.push({ ...local.courses[0], id: 'ann-course' });
    const mine = { course_id: 'ann-course', number: 1, text: 'Mine.' };
    local.course_hole_notes.push(mine);
    const split = splitByOwner(local, shared, me);
    expect(split.own.course_hole_notes).toEqual([...own.course_hole_notes, mine]);
    expect(split.guest.course_hole_notes).toEqual([]);
  });

  it('holds back a round added to their outing, and everything on it, its card included', () => {
    const { own, shared, local } = phone();
    shared.outings = local.outings.slice(0, 1).map((row) => ({ ...row, id: 'ann-outing', owner_id: ann }));
    local.outings.push({ ...local.outings[0], id: 'ann-outing' });
    local.rounds.push({ ...local.rounds[0], id: 'round-in-hers', outing_id: 'ann-outing' });
    local.scores.push({ ...local.scores[0], round_id: 'round-in-hers' });
    local.round_games.push({ ...local.round_games[0], round_id: 'round-in-hers' });
    const split = splitByOwner(local, shared, me);
    expect(split.own.outings).toEqual(own.outings);
    expect(split.own.rounds).toEqual(own.rounds);
    expect(split.own.scores).toEqual(own.scores);
    expect(split.own.round_games).toEqual(own.round_games);
    expect(split.guest.scores.some((row) => row.round_id === 'round-in-hers')).toBe(false);
  });

  it('treats rows the shared pull says are this account\'s own as its own: the organiser\'s own day', () => {
    const { shared, local } = phone();
    const mine = { ...shared, groups: shared.groups.map((row) => ({ ...row, owner_id: me })) };
    expect(splitByOwner(local, mine, me).own.groups.map((g) => g.id)).toContain(shared.groups[0].id);
  });
});

describe('isEmpty', () => {
  it('is true for a fresh install', () => {
    expect(isEmpty(emptySnapshot())).toBe(true);
  });

  it('is false once there is anything worth keeping', () => {
    expect(isEmpty(demoRows())).toBe(false);
  });

  it('is true for a phone holding only a bag, which must not prune a season', () => {
    expect(isEmpty({ ...emptySnapshot(), clubs: [{ id: 'k1', name: 'Driver', carry_yards: 240, position: 0 }] })).toBe(true);
  });

  it('is false for an account holding only a hole note, on a course someone else added (#525)', () => {
    expect(isEmpty({ ...emptySnapshot(), course_hole_notes: [{ course_id: 'theirs', number: 2, text: 'Aim left.' }] })).toBe(false);
  });

  it('is false for a phone holding only an outing', () => {
    expect(isEmpty({ ...emptySnapshot(), outings: demoRows().outings.slice(0, 1) })).toBe(false);
  });

  it('is false for a phone holding only a course', () => {
    const snapshot = emptySnapshot();
    snapshot.courses.push({ id: 'c', name: 'Pine Hollow', created_at: 1, lat: null, lng: null });
    expect(isEmpty(snapshot)).toBe(false);
  });
});
