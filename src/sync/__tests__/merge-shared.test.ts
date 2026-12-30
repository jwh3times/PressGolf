import { buildDemoDataset } from '../../demo/seed';
import { makeTestCourse, makeTestGroup, makeTestRound } from '../../domain/__tests__/helpers';
import { changesAnything, mergeShared } from '../merge-shared';
import type { Documents } from '../rows';

function local(): Documents {
  const data = buildDemoDataset(1_700_000_000_000);
  return { groups: data.groups, courses: data.courses, rounds: data.rounds, outings: data.outings, clubs: data.clubs, marks: data.marks };
}

const NOTHING: Documents = { groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] };

describe('mergeShared', () => {
  it('leaves everything alone when nothing is shared', () => {
    const mine = local();
    expect(mergeShared(mine, NOTHING)).toBe(mine);
  });

  it('adopts the shared version of a round that both sides have', () => {
    const mine = local();
    const outing = mine.outings[0];
    const roundId = outing.roundIds[0];
    const theirs = {
      ...mine.rounds.find((r) => r.id === roundId)!,
      name: 'Group 1 (from the other phone)',
    };
    const merged = mergeShared(mine, { ...NOTHING, outings: [outing], rounds: [theirs] });
    expect(merged.rounds.find((r) => r.id === roundId)!.name).toBe(
      'Group 1 (from the other phone)',
    );
  });

  it('keeps a round that has nothing to do with the shared day', () => {
    const mine = local();
    const untouched = mine.rounds.find((r) => r.outingId === null)!;
    const merged = mergeShared(mine, { ...NOTHING, outings: [mine.outings[0]], rounds: [] });
    expect(merged.rounds).toContain(untouched);
  });

  it('keeps the bag on this phone: an outing brings none', () => {
    const clubs = [{ id: 'k1', name: 'Driver', carry: 240 }];
    const merged = mergeShared({ ...NOTHING, clubs }, { ...NOTHING, outings: [local().outings[0]], clubs: [{ id: 'k9', name: 'PW', carry: 1 }] });
    expect(merged.clubs).toBe(clubs);
  });

  it("keeps this phone's marks: an outing brings nobody's", () => {
    const marks = [{ id: 'm1', roundId: 'r1', hole: 1, position: { lat: 45.5, lng: -122.6 }, accuracy: 5, at: 1, kind: 'partial' as const, clubId: null }];
    const merged = mergeShared({ ...NOTHING, marks }, { ...NOTHING, outings: [local().outings[0]], marks: [{ ...marks[0], id: 'm9' }] });
    expect(merged.marks).toBe(marks);
  });

  it('adds a joined outing this phone has never seen', () => {
    const theirOuting = local().outings[0];
    const merged = mergeShared(NOTHING, { ...NOTHING, outings: [theirOuting] });
    expect(merged.outings).toEqual([theirOuting]);
  });

  it('adds the organiser’s group so the names have somewhere to live', () => {
    const theirs = local();
    const merged = mergeShared(
      { ...NOTHING, outings: [] },
      { ...NOTHING, outings: [theirs.outings[0]], groups: [theirs.groups[1]] },
    );
    expect(merged.groups).toEqual([theirs.groups[1]]);
  });

  it('never renames players in a group this phone already keeps', () => {
    const mine = local();
    const mineGroup = mine.groups[0];
    const renamed = {
      ...mineGroup,
      players: mineGroup.players.map((p) => ({ ...p, name: 'Wrong' })),
    };
    const merged = mergeShared(mine, {
      ...NOTHING,
      outings: [mine.outings[0]],
      groups: [renamed],
    });
    expect(merged.groups.find((g) => g.id === mineGroup.id)).toBe(mineGroup);
  });

  it('does not add a course it already has', () => {
    const mine = local();
    const merged = mergeShared(mine, {
      ...NOTHING,
      outings: [mine.outings[0]],
      courses: [makeTestCourse()],
    });
    expect(merged.courses).toHaveLength(mine.courses.length + 1);
    const again = mergeShared(merged, {
      ...NOTHING,
      outings: [mine.outings[0]],
      courses: [makeTestCourse()],
    });
    expect(again.courses).toHaveLength(merged.courses.length);
  });

  it('is stable: merging the same thing twice changes nothing the second time', () => {
    const mine = local();
    const outing = mine.outings[0];
    // Read afresh each time, as a pull is: the same day in new objects (#564).
    const pulled = (): Documents =>
      structuredClone({ ...NOTHING, outings: [outing], rounds: mine.rounds.filter((r) => r.outingId === outing.id), groups: [mine.groups[0]] });
    const once = mergeShared(mine, pulled());
    const twice = mergeShared(once, pulled());
    expect(twice).toEqual(once);
    expect(changesAnything(once, twice)).toBe(false);
  });
});

describe('mergeShared, for the course library (#378)', () => {
  const library = makeTestCourse();

  it("takes the library's copy of a course someone else created, with no shared day at all", () => {
    const mine = { ...local(), courses: [...local().courses, library] };
    const renamed = { ...library, name: 'Renamed by its creator' };
    const merged = mergeShared(mine, { ...NOTHING, courses: [renamed] });
    expect(merged.courses.find((c) => c.id === library.id)).toBe(renamed);
    expect(merged.courses).toHaveLength(mine.courses.length);
    expect(merged.rounds).toBe(mine.rounds);
    expect(changesAnything(mine, merged)).toBe(true);
  });

  it('adds a course the phone holds from the library, with no shared day', () => {
    const mine = local();
    const merged = mergeShared(mine, { ...NOTHING, courses: [library] });
    expect(merged.courses).toEqual([...mine.courses, library]);
  });

  it('leaves the courses this account created as the phone has them', () => {
    const mine = local();
    const own = mine.courses[0];
    const merged = mergeShared(mine, { ...NOTHING, courses: [{ ...own, name: 'Older, on the server' }] }, new Set([own.id]));
    expect(merged).toBe(mine);
  });

  it("takes the library's copy of a course this account created when it's on a newer version, as after an approval (#381)", () => {
    const mine = local();
    const own = mine.courses[0];
    const approved = { ...own, name: 'Approved name', version: (own.version ?? 1) + 1 };
    const merged = mergeShared(mine, { ...NOTHING, courses: [approved] }, new Set([own.id]));
    expect(merged.courses[0]).toBe(approved);
    // The same version or older stays as the phone has it.
    expect(mergeShared(mine, { ...NOTHING, courses: [{ ...approved, version: own.version }] }, new Set([own.id]))).toBe(mine);
  });

  it('changes nothing when the library has the course as the phone does, so nothing renders', () => {
    const mine = { ...local(), courses: [...local().courses, library] };
    const merged = mergeShared(mine, { ...NOTHING, courses: [JSON.parse(JSON.stringify(library))] });
    expect(merged).toBe(mine);
    expect(changesAnything(mine, merged)).toBe(false);
  });
});

describe('mergeShared, for hole notes (#380)', () => {
  const library = makeTestCourse();
  const mineNote = { number: 3, text: 'Lay up short of the creek.' };
  const organisers = { number: 3, text: 'Blind tee shot, aim at the steeple.', by: 'organiser-account' };
  const notesOn = (documents: Documents, id: string) => documents.courses.find((c) => c.id === id)!.notes;

  it("keeps this account's notes on a course someone else created when the library's copy comes in", () => {
    const mine = { ...local(), courses: [...local().courses, { ...library, notes: [mineNote] }] };
    const merged = mergeShared(mine, { ...NOTHING, courses: [{ ...library, name: 'Renamed by its creator', notes: [organisers] }] });
    expect(notesOn(merged, library.id)).toEqual([mineNote, organisers]);
    expect(merged.courses.find((c) => c.id === library.id)!.name).toBe('Renamed by its creator');
  });

  it("takes an organiser's notes on a course this account created, and leaves the rest as the phone has it", () => {
    const mine = local();
    const own = { ...mine.courses[0], notes: [mineNote] };
    const holding = { ...mine, courses: [own, ...mine.courses.slice(1)] };
    const merged = mergeShared(holding, { ...NOTHING, courses: [{ ...own, name: 'Older, on the server', notes: [organisers] }] }, new Set([own.id]));
    expect(merged.courses[0]).toEqual({ ...own, notes: [mineNote, organisers] });
    expect(changesAnything(holding, merged)).toBe(true);
  });

  it("drops an organiser's note the shared pull no longer has, as once the day is over", () => {
    const mine = { ...local(), courses: [...local().courses, { ...library, notes: [mineNote, organisers] }] };
    const merged = mergeShared(mine, { ...NOTHING, courses: [library] });
    expect(notesOn(merged, library.id)).toEqual([mineNote]);
  });

  it('changes nothing when the notes are as the phone has them', () => {
    const mine = { ...local(), courses: [...local().courses, { ...library, notes: [mineNote, organisers] }] };
    expect(mergeShared(mine, { ...NOTHING, courses: [{ ...library, notes: [organisers] }] })).toBe(mine);
  });
});

describe('changesAnything', () => {
  it('is false when the merge was a no-op', () => {
    const mine = local();
    expect(changesAnything(mine, mergeShared(mine, NOTHING))).toBe(false);
  });

  it('is true once a shared round has replaced one of ours', () => {
    const mine = local();
    const roundId = mine.outings[0].roundIds[0];
    const theirs = { ...mine.rounds.find((r) => r.id === roundId)!, name: 'Changed' };
    const merged = mergeShared(mine, {
      ...NOTHING,
      outings: [mine.outings[0]],
      rounds: [theirs],
    });
    expect(changesAnything(mine, merged)).toBe(true);
  });

  it('is true when a new outing arrives', () => {
    const merged = mergeShared(NOTHING, { ...NOTHING, outings: [local().outings[0]] });
    expect(changesAnything(NOTHING, merged)).toBe(true);
  });

  it('is true when a group is added but nothing else moved', () => {
    const theirs = local();
    const base: Documents = { ...NOTHING, outings: [theirs.outings[0]] };
    const merged = mergeShared(base, {
      ...NOTHING,
      outings: [theirs.outings[0]],
      groups: [makeTestGroup(4)],
    });
    expect(changesAnything(base, merged)).toBe(true);
  });

  it('notices a round replaced in place, not just counted', () => {
    const round = makeTestRound({ scores: [], playerCount: 4 });
    const base: Documents = { ...NOTHING, rounds: [round] };
    const merged: Documents = { ...base, rounds: [{ ...round, name: 'Other' }] };
    expect(changesAnything(base, merged)).toBe(true);
  });
});
