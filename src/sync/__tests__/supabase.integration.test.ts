import { createClient } from '@supabase/supabase-js';
import { withNote } from '../../domain/course-map';
import { withScoringChange } from '../../domain/course-version';
import { makeCourse } from '../../domain/factory';
import { followRemovals } from '../course-removals';
import { fromStored, toStored } from '../last-synced';
import { deleteLibraryCourse, fetchLibraryCourse, mergeLibraryCourses, searchLibrary } from '../library';
import { mergeShared } from '../merge-shared';
import { withRows } from '../merge-synced';
import { approveSuggestion, editCourse, isAdmin, mySuggestions, waitingSuggestions } from '../suggestions';
import { pullCourseRemovals, pullLibraryCourses, pullSharedOutings, pullSnapshot, pushChanges, pushSnapshot, reconcile } from '../remote';
import { coursesUsed, emptySnapshot, fromRows, seenIn, toRows, type Documents } from '../rows';
import {
  getSupabase,
  hostOuting,
  joinOuting,
  requireUserId,
  signInWithPassword,
  signOut,
  signUpWithPassword,
  SupabaseTransport,
} from '../supabase';
import type { Mutation, RemoteChanges } from '../types';
import { adoptedSeason } from '../sync-outcome';
import { demoDocuments } from './fixtures';

/**
 * Sync against a real local Supabase stack: auth, PostgREST, row-level security
 * as the API enforces it, the join_outing function and realtime.
 *
 * The unit tests prove the row mapping and the merge logic against a fake
 * transport. These prove the server agrees: that what goes up comes back, and
 * that one account can neither see nor touch another's money.
 *
 * Every run signs up fresh accounts and prefixes every id, so runs never
 * collide on a stack that is left running. Run with `npm run test:integration`.
 */

const RUN = `t${Date.now().toString(36)}`;
const PASSWORD = 'correct-horse-battery-staple';

interface Account {
  email: string;
  id: string;
}

let accounts = 0;

/** A new account, signed in on the app's client. */
async function signUp(name: string): Promise<Account> {
  await signOut();
  const email = `${name}-${RUN}-${++accounts}@example.com`;
  const { needsConfirmation } = await signUpWithPassword(email, PASSWORD);
  expect(needsConfirmation).toBe(false);
  return { email, id: await requireUserId() };
}

/** Switches the app's client to this account, as signing in on a phone does. */
async function signInAs(account: Account): Promise<void> {
  await signOut();
  await signInWithPassword(account.email, PASSWORD);
}

/** An account's season, pushed to the server. Returns what was pushed. */
async function pushSeason(prefix: string): Promise<Documents> {
  const documents = demoDocuments(`${RUN}${prefix}`);
  await pushSnapshot(toRows(documents));
  return documents;
}

/** Resolves once the app's client has joined this realtime channel. */
async function joined(topic: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const channel = getSupabase()!.getChannels().find((c) => c.topic === `realtime:${topic}`);
    if (channel?.state === 'joined') return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Realtime channel ${topic} did not join within ${timeoutMs / 1000} s`);
}

function byId(documents: Documents): Documents {
  const sorted = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id));
  return {
    groups: sorted(documents.groups),
    courses: sorted(documents.courses),
    rounds: sorted(documents.rounds),
    outings: sorted(documents.outings),
    clubs: documents.clubs,
    marks: documents.marks,
    usualScore: documents.usualScore,
  };
}

function mutation(outingId: string, roundId: string, n: number): Mutation {
  return {
    id: `${RUN}-m${n}`,
    kind: 'score',
    roundId,
    outingId,
    key: `score:${roundId}:${n}`,
    value: 4,
    at: 1_750_000_000_000 + n,
    deviceId: `${RUN}-device`,
    authorId: null,
  };
}

afterAll(async () => {
  await signOut();
  // The app's client refreshes tokens on a timer, which would keep Jest alive.
  await getSupabase()?.auth.stopAutoRefresh();
  getSupabase()?.realtime.disconnect();
});

describe('sync against a local Supabase stack', () => {
  it('brings back exactly the season that went up', async () => {
    await signUp('ann');
    const documents = await pushSeason('rt');
    const remote = await pullSnapshot();
    // The server keeps no order between groups, courses, rounds or outings,
    // so compare those as sets. Order inside each one (roster, tee order,
    // holes) is stored and must survive as is.
    expect(byId(fromRows(remote))).toEqual(byId(documents));
  });

  it("keeps one account's season out of another's reach", async () => {
    const ann = await signUp('ann');
    const season = await pushSeason('iso');
    const group = season.groups[0];
    const round = season.rounds[0];

    const ben = await signUp('ben');
    const supabase = getSupabase()!;
    // Nothing of Ann's comes back to Ben, through the app or by asking directly.
    expect(fromRows(await pullSnapshot()).groups).toEqual([]);
    const { data: seen } = await supabase.from('groups').select('id').eq('id', group.id);
    expect(seen).toEqual([]);

    // Writing over her rows by id fails, and deleting them does nothing.
    const { error: overwrite } = await supabase
      .from('groups')
      .upsert({ id: group.id, name: 'Taken', owner_id: ben.id }, { onConflict: 'id' });
    expect(overwrite).not.toBeNull();
    await supabase.from('rounds').delete().eq('id', round.id);

    await signInAs(ann);
    const after = fromRows(await pullSnapshot());
    expect(after.groups.find((g) => g.id === group.id)?.name).toBe(group.name);
    expect(after.rounds.some((r) => r.id === round.id)).toBe(true);
  });

  it("puts a golfer's gap straight in, keeps the rest for the admin, and brings the approval to the creator's phone (#381)", async () => {
    const ann = await signUp('ann');
    const season = demoDocuments(`${RUN}suggest`);
    const course = { ...season.courses[0], tees: season.courses[0].tees.map((t) => ({ ...t, slope: null })) };
    const phone: Documents = { ...season, courses: season.courses.map((c) => (c.id === course.id ? course : c)) };
    const first = await reconcile(toRows(phone));
    if (first.status !== 'pushed') throw new Error(first.status);

    // Ben fills an empty slope, which goes straight in, and changes a par, which waits.
    await signUp('ben');
    const tee = course.tees[0];
    const result = await editCourse(course.id, [
      { kind: 'tee', tee: tee.id, field: 'slope', from: null, to: 128 },
      { kind: 'hole', tee: tee.id, number: 1, field: 'par', from: tee.holes[0].par, to: tee.holes[0].par + 1 },
    ]);
    expect(result.applied).toBe(1);
    expect(await mySuggestions(course.id)).toEqual([expect.objectContaining({ id: result.suggestion, status: 'waiting' })]);
    expect(await isAdmin()).toBe(false);
    await expect(approveSuggestion(result.suggestion!)).rejects.toThrow('only the admin approves a suggestion');

    // Cal holds the admin role, granted as the service role grants it, and approves.
    const cal = await signUp('cal');
    const service = createClient(process.env.SUPABASE_TEST_URL!, process.env.SUPABASE_TEST_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false },
    });
    const { error: grantError } = await service.from('admins').insert({ account: cal.id });
    expect(grantError).toBeNull();
    expect(await isAdmin()).toBe(true);
    expect((await waitingSuggestions()).map((s) => s.id)).toContain(result.suggestion);
    expect(await approveSuggestion(result.suggestion!)).toBe('approved');

    // Ann's phone still has the old card. Her next first contact takes the newer version.
    await signInAs(ann);
    const contact = await reconcile(toRows(phone));
    if (contact.status !== 'pushed') throw new Error(contact.status);
    expect(contact.phone.courses.find((c) => c.id === course.id)?.version).toBe(3);
    const kept = fromRows(await pullSnapshot()).courses.find((c) => c.id === course.id)!;
    expect(kept.tees[0].slope).toBe(128);
    expect(kept.tees[0].holes[0].par).toBe(tee.holes[0].par + 1);
    expect(kept.version).toBe(3);
  });

  it("keeps a course's earlier versions, and the version each round is on, through the server (#377)", async () => {
    await signUp('ann');
    const season = demoDocuments(`${RUN}versions`);
    const course = season.courses[0];
    const changed = withScoringChange(course, { ...course, tees: course.tees.map((tee) => ({ ...tee, slope: 140 })) });
    const round = { ...season.rounds.find((r) => r.courseId === course.id)!, courseVersion: 1 };
    const phone: Documents = {
      ...season,
      courses: season.courses.map((c) => (c.id === course.id ? changed : c)),
      rounds: season.rounds.map((r) => (r.id === round.id ? round : r)),
    };
    await pushSnapshot(toRows(phone));

    const back = fromRows(await pullSnapshot());
    const kept = back.courses.find((c) => c.id === course.id)!;
    expect(kept.version).toBe(2);
    expect(kept.versions).toEqual([{ version: 1, tees: course.tees }]);
    expect(back.rounds.find((r) => r.id === round.id)?.courseVersion).toBe(1);

    // Another account reads the archive with the course, from the library.
    await signUp('ben');
    const library = fromRows(await pullSharedOutings([course.id]));
    expect(library.courses[0].versions).toEqual(kept.versions);
  });

  it("lets a golfer play a course someone else created, and brings its creator's change to that phone (#378)", async () => {
    const ann = await signUp('ann');
    const season = await pushSeason('library');
    const course = season.courses[0];

    // Ben's own group, and a round of his own on her course. Nothing of hers is shared with him.
    const ben = await signUp('ben');
    const his = demoDocuments(`${RUN}library-ben`);
    const solo = his.rounds.find((r) => r.outingId === null)!;
    const group = his.groups.find((g) => g.id === solo.groupId)!;
    const round = { ...solo, courseId: course.id, teeId: course.tees[0].id, playerTees: {}, handicapTees: {} };
    const phone: Documents = { groups: [group], courses: [course], rounds: [round], outings: [], clubs: [], marks: [] };
    const contact = await reconcile(toRows(phone));
    if (contact.status !== 'pushed') throw new Error(contact.status);
    expect(contact.own.courses).toEqual([]);
    const { data: library } = await getSupabase()!.from('courses').select('owner_id').eq('id', course.id).single();
    expect(library).toEqual({ owner_id: ann.id });

    await signInAs(ann);
    const renamed = { ...course, name: 'Renamed by its creator' };
    await pushSnapshot(toRows({ ...season, courses: season.courses.map((c) => (c.id === course.id ? renamed : c)) }));

    await signInAs(ben);
    const shared = await pullSharedOutings(coursesUsed(toRows(phone)));
    const merged = mergeShared(phone, fromRows(shared), new Set(contact.own.courses.map((c) => c.id)));
    expect(merged.courses.map((c) => c.name)).toEqual(['Renamed by its creator']);
    // And his next push leaves her course alone.
    await expect(pushChanges(toRows(merged), contact.own, shared)).resolves.toBeDefined();
  });

  it('leaves the courses an account added in the library, whole, when its phone is erased, for whoever plays them (#514)', async () => {
    const ann = await signUp('ann');
    const season = await pushSeason('erase');
    const server = await pullSnapshot();
    const before = await pullLibraryCourses(season.courses.map((c) => c.id));
    expect(before.tee_holes.length).toBeGreaterThan(0);

    // Ben has a round on one of them, which the server won't let go.
    await signUp('ben');
    const his = demoDocuments(`${RUN}erase-ben`);
    const solo = his.rounds.find((r) => r.outingId === null)!;
    const [course] = season.courses;
    const round = { ...solo, courseId: course.id, teeId: course.tees[0].id, playerTees: {}, handicapTees: {} };
    const contact = await reconcile(
      toRows({ groups: his.groups, courses: [course], rounds: [round], outings: [], clubs: [], marks: [] }),
    );
    expect(contact.status).toBe('pushed');

    await signInAs(ann);
    await pushChanges(emptySnapshot(), server, emptySnapshot());

    const left = await pullSnapshot();
    expect([left.groups, left.rounds, left.outings, left.clubs]).toEqual([[], [], [], []]);
    expect(await pullLibraryCourses(season.courses.map((c) => c.id))).toEqual(before);
  });

  it('finds library courses by name, nearest first, and adds one to a phone without making it its own (#383)', async () => {
    const ann = await signUp('ann');
    // Two courses with one name, a long way apart, and a third that doesn't match.
    const name = `${RUN} Pine Hollow`;
    const portland = { ...makeCourse(name), location: { lat: 45.52, lng: -122.68 } };
    const seattle = {
      ...makeCourse(name),
      location: { lat: 47.61, lng: -122.33 },
      tees: [
        { ...makeCourse(name).tees[0], id: `${RUN}-white`, name: 'White' },
        { ...makeCourse(name).tees[0], id: `${RUN}-blue`, name: 'Blue' },
      ],
    };
    const other = { ...makeCourse(`${RUN} Elsewhere`), location: { lat: 45.5, lng: -122.6 } };
    const NONE: Documents = { groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] };
    await pushSnapshot(toRows({ ...NONE, courses: [portland, seattle, other] }));

    const ben = await signUp('ben');
    const near = await searchLibrary(`${RUN} pine`, { lat: 47.6, lng: -122.3 });
    expect(near.map((m) => m.id)).toEqual([seattle.id, portland.id]);
    expect(near[0]).toEqual({ id: seattle.id, name, location: seattle.location, km: expect.any(Number), tees: ['White', 'Blue'] });
    expect(near[0].km!).toBeLessThan(5);
    expect(near[1].km!).toBeGreaterThan(200);

    // Without a position, by name alone, with no distance.
    const byName = await searchLibrary(`${RUN} PINE`, null);
    expect(byName.map((m) => m.id).sort()).toEqual([portland.id, seattle.id].sort());
    expect(byName.every((m) => m.km === null)).toBe(true);
    // A typed wildcard is a letter, and one letter is too few to search.
    expect(await searchLibrary(`${RUN}%Hollow`, null)).toEqual([]);
    expect(await searchLibrary('P', null)).toEqual([]);

    // Adding a match brings the course whole, as its creator's, and Ben's push leaves it alone.
    const added = await fetchLibraryCourse(seattle.id);
    expect(added).toMatchObject({ id: seattle.id, createdBy: ann.id, location: seattle.location });
    expect(added!.tees.map((t) => t.name)).toEqual(['White', 'Blue']);
    const contact = await reconcile(toRows({ ...NONE, courses: [added!] }));
    if (contact.status !== 'pushed') throw new Error(contact.status);
    expect(contact.own.courses).toEqual([]);
    expect(ben.id).not.toEqual(ann.id);

    // Signed out, nothing.
    await signOut();
    await expect(searchLibrary(`${RUN} pine`, null)).rejects.toThrow('permission denied');
  });

  it("keeps a bag its owner's: a guest of her day never sees it, and her second phone takes it", async () => {
    const ann = await signUp('ann');
    const season = await pushSeason('bag');
    expect(season.clubs.length).toBeGreaterThan(0);
    expect(season.usualScore).toBeDefined();
    const { joinCode } = await hostOuting(season.outings[0].id);

    const ben = await signUp('ben');
    await joinOuting(joinCode, null, 'Ben');
    expect((await pullSharedOutings()).clubs).toEqual([]);
    expect((await pullSharedOutings()).bag_settings).toEqual([]);
    expect(season.marks.length).toBeGreaterThan(0);
    expect((await pullSharedOutings()).marks).toEqual([]);
    const supabase = getSupabase()!;
    const { data: marks } = await supabase.from('marks').select('id');
    expect(marks).toEqual([]);
    const { data: seen } = await supabase.from('clubs').select('id').eq('id', season.clubs[0].id);
    expect(seen).toEqual([]);
    const { data: scores } = await supabase.from('bag_settings').select('usual_score');
    expect(scores).toEqual([]);
    const { error: overwrite } = await supabase
      .from('clubs')
      .upsert({ id: season.clubs[0].id, name: 'Taken', position: 0, owner_id: ben.id }, { onConflict: 'id' });
    expect(overwrite).not.toBeNull();

    // A phone holding her season from before the bag, meeting the server for the first time.
    await signInAs(ann);
    const { usualScore: _none, ...before } = season;
    const outcome = await reconcile(toRows({ ...before, clubs: [] }));
    expect(outcome).toMatchObject({ status: 'pushed', deleted: 0 });
    expect(outcome.status === 'pushed' && fromRows({ ...outcome.own }).clubs).toEqual(season.clubs);
    expect(outcome.status === 'pushed' && fromRows(outcome.phone)).toMatchObject({ clubs: season.clubs, usualScore: season.usualScore });
    expect(fromRows(await pullSnapshot()).clubs).toEqual(season.clubs);

    // And a change to it goes up over the one there: one row an account.
    const server = await pullSnapshot();
    await pushChanges(toRows({ ...season, usualScore: '100s' }), server, emptySnapshot());
    expect((await pullSnapshot()).bag_settings).toEqual([expect.objectContaining({ id: 'bag', usual_score: '100s' })]);
  });

  it('lets a guest into a shared outing by code, and into nothing else', async () => {
    const ann = await signUp('ann');
    const season = await pushSeason('join');
    const outing = season.outings[0];
    const { joinCode } = await hostOuting(outing.id);
    // Sharing again hands back the same code rather than stranding the first.
    expect((await hostOuting(outing.id)).joinCode).toBe(joinCode);

    await signUp('ben');
    await expect(joinOuting('ZZZZZZ', null, 'Ben')).rejects.toThrow('No outing with that code');
    expect(await joinOuting(joinCode.toLowerCase(), null, 'Ben')).toEqual({ outingId: outing.id });

    const shared = fromRows(await pullSharedOutings());
    expect(shared.outings.map((o) => o.id)).toEqual([outing.id]);
    expect(shared.rounds.map((r) => r.id).sort()).toEqual([...outing.roundIds].sort());
    // Ann's own rounds outside the outing stay hers alone.
    const outside = season.rounds.filter((r) => !outing.roundIds.includes(r.id));
    expect(outside.length).toBeGreaterThan(0);
    expect(shared.rounds.some((r) => outside.some((o) => o.id === r.id))).toBe(false);
    // Joining makes Ben a reader of the day, not an owner of anything.
    expect(fromRows(await pullSnapshot()).groups).toEqual([]);

    // He reads the organiser's hole notes, as hers, and the map, out of bounds limited to its holes and all.
    const course = season.courses.find((c) => c.id === outing.courseId)!;
    expect(course.notes.length).toBeGreaterThan(0);
    expect(course.features.some((f) => f.holes?.length)).toBe(true);
    const theirs = shared.courses.find((c) => c.id === course.id)!;
    expect(theirs.notes).toEqual(course.notes.map((note) => ({ ...note, by: ann.id })));
    expect(theirs.features).toEqual(course.features);
  });

  it("keeps each golfer's hole notes their own: a guest reads the organiser's, and nobody reads the guest's (#380)", async () => {
    const ann = await signUp('ann');
    const season = await pushSeason('notes');
    const outing = season.outings[0];
    const { joinCode } = await hostOuting(outing.id);
    const course = season.courses.find((c) => c.id === outing.courseId)!;
    const hole = course.notes[0].number;

    // Ben joins her day and notes the same hole she did, from his phone, on her course.
    const ben = await signUp('ben');
    await joinOuting(joinCode, null, 'Ben');
    const nothing: Documents = { groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] };
    const held = mergeShared(nothing, fromRows(await pullSharedOutings()));
    const noted = { ...held, courses: held.courses.map((c) => (c.id === course.id ? { ...c, notes: withNote(c.notes, hole, 'Lay up short of the creek.') } : c)) };
    expect(await reconcile(toRows(noted))).toMatchObject({ status: 'pushed' });

    // His own pull has his note alone; the shared pull, hers alone.
    expect((await pullSnapshot()).course_hole_notes).toEqual([{ course_id: course.id, number: hole, text: 'Lay up short of the creek.' }]);
    const sharedNotes = fromRows(await pullSharedOutings()).courses.find((c) => c.id === course.id)!.notes;
    expect(sharedNotes).toEqual(course.notes.map((note) => ({ ...note, by: ann.id })));

    // Ann, on the same course, reads only her own: she's in no day of his.
    await signInAs(ann);
    expect((await pullSnapshot()).course_hole_notes.filter((note) => note.course_id === course.id)).toEqual(toRows(season).course_hole_notes.filter((note) => note.course_id === course.id));
    expect((await pullSharedOutings()).course_hole_notes).toEqual([]);
    const { data: his } = await getSupabase()!.from('course_hole_notes').select('text').eq('owner_id', ben.id);
    expect(his).toEqual([]);

    // A golfer in no day of either reads neither.
    await signUp('cal');
    const { data: seen } = await getSupabase()!.from('course_hole_notes').select('text').eq('course_id', course.id);
    expect(seen).toEqual([]);
  });

  it("brings a golfer's note on someone else's course to a fresh phone, and keeps it through the next push (#525)", async () => {
    await signUp('ann');
    const season = await pushSeason('fresh');
    const course = season.courses.find((c) => c.notes.length > 0)!;

    // Ben takes her course from the library and notes a hole of it. He has a group, and no round there.
    await signUp('ben');
    const [taken] = fromRows(await pullLibraryCourses([course.id])).courses;
    const note = { number: 3, text: 'Lay up short of the creek.' };
    const group = { ...demoDocuments(`${RUN}freshben`).groups[0], defaultCourseId: null };
    const phone: Documents = { groups: [group], courses: [{ ...taken, notes: [note] }], rounds: [], outings: [], clubs: [], marks: [] };
    expect(await reconcile(toRows(phone))).toMatchObject({ status: 'pushed' });

    const nothing: Documents = { groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] };
    const contact = await reconcile(toRows(nothing));
    if (contact.status !== 'adopted-remote') throw new Error(contact.status);
    const fresh = adoptedSeason(contact.snapshot, contact.shared);
    expect(fresh.courses.map((c) => [c.id, c.notes])).toEqual([[course.id, [note]]]);

    const renamed = { ...fresh, groups: fresh.groups.map((g) => ({ ...g, name: 'Renamed' })) };
    const own = await pushChanges(toRows(renamed), contact.snapshot, contact.shared);
    expect((await pullSnapshot()).course_hole_notes).toEqual([{ course_id: course.id, ...note }]);

    // Erasing his data still takes it off the server, and leaves her course.
    await pushChanges(toRows(nothing), own, contact.shared);
    expect((await pullSnapshot()).course_hole_notes).toEqual([]);
    expect(fromRows(await pullLibraryCourses([course.id])).courses).toHaveLength(1);
  });

  it("keeps a round posted on one phone when the account's other phone, behind, opens and deletes a different one (#531)", async () => {
    const { id: account } = await signUp('ann');
    const nothing: Documents = { groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] };
    const phoneA = demoDocuments(`${RUN}two`);
    const setUp = await reconcile(toRows(phoneA));
    if (setUp.status !== 'pushed') throw new Error(setUp.status);
    const arrived = await reconcile(toRows(nothing));
    if (arrived.status !== 'adopted-remote') throw new Error(arrived.status);
    const phoneB = adoptedSeason(arrived.snapshot, arrived.shared);
    // Saved and loaded, as it is when Press is closed and opened again.
    const record = fromStored(JSON.parse(JSON.stringify(toStored({ account, has: arrived.snapshot }))));

    // A phone that's in step has nothing to send, delete or change.
    const inStep = await reconcile(toRows(phoneB), null, record);
    expect(inStep).toMatchObject({ status: 'pushed', upserted: 0, deleted: 0 });

    const [goneFromA, goneFromB, played] = phoneA.rounds.filter((r) => r.outingId === null && r.status === 'completed');
    const posted = { ...played, id: `${RUN}two-posted`, presses: [] };
    const without = (documents: Documents, id: string): Documents => ({
      ...documents,
      rounds: documents.rounds.filter((r) => r.id !== id),
      marks: documents.marks.filter((m) => m.roundId !== id),
    });
    const afterA = without({ ...phoneA, rounds: [...phoneA.rounds, posted] }, goneFromA.id);
    await pushChanges(toRows(afterA), setUp.own, setUp.shared);

    const behind = without(phoneB, goneFromB.id);
    const contact = await reconcile(toRows(behind), null, record);
    if (contact.status !== 'pushed') throw new Error(contact.status);

    const expected = without(afterA, goneFromB.id);
    expect(byId(fromRows(await pullSnapshot()))).toEqual(byId(expected));
    expect(byId(withRows(behind, contact.phone))).toEqual(byId(expected));
  });

  it("lets a guest push after joining: the guest's score goes up, the organiser's rows stay hers", async () => {
    const ann = await signUp('ann');
    const season = await pushSeason('gp');
    const outing = season.outings[0];
    const { joinCode } = await hostOuting(outing.id);

    // Ben keeps a group of his own, then joins Ann's day and merges it in, as his phone does.
    await signUp('ben');
    const own = demoDocuments(`${RUN}gpben`);
    const mine: Documents = { groups: own.groups.slice(0, 1), courses: [], rounds: [], outings: [], clubs: [], marks: [] };
    await pushSnapshot(toRows(mine));
    await joinOuting(joinCode, null, 'Ben');
    const sharedRows = await pullSharedOutings();
    const merged = mergeShared(mine, fromRows(sharedRows));
    const shared = merged.rounds.find((r) => r.outingId === outing.id)!;
    const scorer = shared.playerIds[0];
    const claim = `0:${scorer}:sandie`;
    const card = {
      ...shared,
      scores: { ...shared.scores, [scorer]: [7, ...shared.scores[scorer].slice(1)] },
      junk: { ...shared.junk, [claim]: true as const },
    };
    const edited: Documents = { ...merged, rounds: merged.rounds.map((r) => (r.id === card.id ? card : r)) };
    const renamed = { ...mine.groups[0], name: 'Ben after joining' };
    const local = toRows({ ...edited, groups: edited.groups.map((g) => (g.id === renamed.id ? renamed : g)) });

    // A push after first contact, as useDataSync makes it.
    await pushChanges(local, await pullSnapshot(), sharedRows);
    // And first contact again, as after the app restarts.
    await expect(reconcile(local)).resolves.toMatchObject({ status: 'pushed' });

    expect(fromRows(await pullSnapshot()).groups.find((g) => g.id === renamed.id)?.name).toBe('Ben after joining');
    await signInAs(ann);
    const back = fromRows(await pullSnapshot());
    // Ben's score reached Ann's card and the cell is still hers (her pull reads only her own rows),
    // and none of her day moved to Ben.
    expect(back.rounds.find((r) => r.id === card.id)?.scores[scorer][0]).toBe(7);
    // The junk he claimed is a new row, his own, and reaches her with the shared day.
    expect(fromRows(await pullSharedOutings()).rounds.find((r) => r.id === card.id)?.junk[claim]).toBe(true);
    expect(byId(back).groups.map((g) => g.id)).toEqual(byId(season).groups.map((g) => g.id));
  });

  it("doesn't let a phone that's behind on a shared card overwrite what another phone typed", async () => {
    const empty: Documents = { groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] };
    await signUp('ann');
    const season = await pushSeason('fc');
    const outing = season.outings[0];
    const { joinCode } = await hostOuting(outing.id);
    const round = season.rounds.find((r) => r.outingId === outing.id)!;
    const scorer = round.playerIds[0];
    const blanks = round.scores[scorer].flatMap((value, hole) => (value === null ? [hole] : []));
    const [hole, other] = blanks;
    const scoreOn = async () => fromRows(await pullSharedOutings()).rounds.find((r) => r.id === round.id)!.scores[scorer];
    const typed = (documents: Documents, at: number, strokes: number | null) => ({
      ...documents,
      rounds: documents.rounds.map((r) => {
        if (r.id !== round.id) return r;
        return { ...r, scores: { ...r.scores, [scorer]: r.scores[scorer].map((value, i) => (i === at ? strokes : value)) } };
      }),
    });

    // Cy joins and takes the day, with both boxes blank, then closes the app.
    const cy = await signUp('cy');
    await joinOuting(joinCode, null, 'Cy');
    const cyFirst = await pullSharedOutings();
    let cyPhone = mergeShared(empty, fromRows(cyFirst));
    let cySeen = seenIn(cyFirst);

    // Ben types a 5 while Cy's away.
    const ben = await signUp('ben');
    await joinOuting(joinCode, null, 'Ben');
    const benFirst = await pullSharedOutings();
    const benPhone = mergeShared(empty, fromRows(benFirst));
    await pushChanges(toRows(typed(benPhone, hole, 5)), await pullSnapshot(), benFirst);

    // Cy's blank doesn't go over it at first contact, or on the push after. A score Cy
    // typed while away, on another box, does.
    await signInAs(cy);
    cyPhone = typed(cyPhone, other, 3);
    const outcome = await reconcile(toRows(cyPhone), cySeen);
    if (outcome.status !== 'pushed') throw new Error(`expected a push, got ${outcome.status}`);
    await pushChanges(toRows(cyPhone), outcome.own, outcome.shared);
    expect((await scoreOn())[hole]).toBe(5);
    expect((await scoreOn())[other]).toBe(3);

    // Cy takes that, as the next merge does. Ben corrects it while Cy's away again.
    const cyCaughtUp = await pullSharedOutings();
    cyPhone = mergeShared(cyPhone, fromRows(cyCaughtUp));
    cySeen = seenIn(cyCaughtUp);
    await signInAs(ben);
    const benNext = await pullSharedOutings();
    await pushChanges(toRows(typed(mergeShared(benPhone, fromRows(benNext)), hole, 6)), await pullSnapshot(), benNext);

    // Cy's old 5 doesn't go back over Ben's 6.
    await signInAs(cy);
    await reconcile(toRows(cyPhone), cySeen);
    expect((await scoreOn())[hole]).toBe(6);
  });

  it("keeps a press a guest adds to the organiser's round on his phone, and lets him play her course again", async () => {
    const ann = await signUp('ann');
    const season = await pushSeason('gx');
    const outing = season.outings[0];
    const { joinCode } = await hostOuting(outing.id);

    await signUp('ben');
    await joinOuting(joinCode, null, 'Ben');
    const sharedRows = await pullSharedOutings();
    const merged = mergeShared({ groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] }, fromRows(sharedRows));
    const theirs = merged.rounds.find((r) => r.outingId === outing.id)!;
    const [by, against] = theirs.playerIds;
    const press = { id: `${RUN}gx-press`, by, against, startHole: 9, endHole: 17, stake: 100 };
    // A round of his own on her group and course, as he'd play them again another day.
    const rematch = { ...theirs, id: `${RUN}gx-rematch`, outingId: null, presses: [] };
    const local = toRows({
      ...merged,
      rounds: [...merged.rounds.map((r) => (r.id === theirs.id ? { ...r, presses: [...r.presses, press] } : r)), rematch],
    });

    await expect(pushChanges(local, await pullSnapshot(), sharedRows)).resolves.toBeDefined();
    expect(fromRows(await pullSnapshot()).rounds.map((r) => r.id)).toEqual([rematch.id]);

    await signInAs(ann);
    const day = fromRows(await pullSharedOutings()).rounds.find((r) => r.id === theirs.id)!;
    expect(day.presses.map((p) => p.id)).not.toContain(press.id);
  });

  it("carries one member's edits to the others, and none to a stranger", async () => {
    const ann = await signUp('ann');
    const season = await pushSeason('log');
    const outing = season.outings[0];
    const roundId = outing.roundIds[0];
    const { joinCode } = await hostOuting(outing.id);
    const transport = new SupabaseTransport();

    await signUp('ben');
    await joinOuting(joinCode, null, 'Ben');
    const edits = [mutation(outing.id, roundId, 1), mutation(outing.id, roundId, 2)];
    await transport.push(outing.id, edits);
    // A retry after a timeout the server already handled is not a second edit.
    await transport.push(outing.id, edits);

    await signInAs(ann);
    const pulled = await transport.pull(outing.id, null);
    expect(pulled.mutations.map((m) => m.id)).toEqual(edits.map((m) => m.id));
    expect(pulled.mutations[0]).toMatchObject({ key: edits[0].key, value: 4, at: edits[0].at });
    // Nothing new after the cursor.
    expect((await transport.pull(outing.id, pulled.cursor)).mutations).toEqual([]);

    await signUp('cal');
    expect((await transport.pull(outing.id, null)).mutations).toEqual([]);
    await expect(transport.push(outing.id, [mutation(outing.id, roundId, 3)])).rejects.toBeTruthy();
  });

  it("delivers another member's edit live to a subscribed phone", async () => {
    await signUp('ann');
    const season = await pushSeason('live');
    const outing = season.outings[0];
    const roundId = outing.roundIds[0];
    const { joinCode } = await hostOuting(outing.id);

    // Ben is the other phone: his own client, signed in separately.
    const ben = createClient(process.env.SUPABASE_TEST_URL!, process.env.SUPABASE_TEST_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const benEmail = `ben-${RUN}-live@example.com`;
    await ben.auth.signUp({ email: benEmail, password: PASSWORD });
    await ben.rpc('join_outing', { code: joinCode, as_player: null, display: 'Ben' });

    let delivered: RemoteChanges | null = null;
    // Read through a function: the subscription callback sets it, not the loops.
    const arrived = () => delivered !== null;
    const unsubscribe = new SupabaseTransport().subscribe(outing.id, (changes) => {
      delivered ??= changes;
    });
    await joined(`outing:${outing.id}`);

    // A channel reports joined before a cold server's change feed is ready,
    // and an edit written in that gap is never delivered live. The app does
    // not depend on it (every phone also catches up from the log by cursor,
    // as the test above proves), so this proves what realtime does promise:
    // once the feed is up, another member's edit arrives on its own. Ben
    // keeps scoring every two seconds until one does.
    const written: string[] = [];
    const deadline = Date.now() + 60_000;
    while (!arrived() && Date.now() < deadline) {
      const edit = mutation(outing.id, roundId, 100 + written.length);
      const { error } = await ben.from('mutations').insert({
        id: edit.id,
        outing_id: outing.id,
        round_id: roundId,
        kind: edit.kind,
        key: edit.key,
        value: edit.value,
        at: edit.at,
        device_id: 'bens-phone',
        author_id: null,
      });
      expect(error).toBeNull();
      written.push(edit.id);
      for (let waited = 0; !arrived() && waited < 2000; waited += 100) await new Promise((r) => setTimeout(r, 100));
    }
    unsubscribe();

    expect(delivered).not.toBeNull();
    const [change] = delivered!.mutations;
    expect(written).toContain(change.id);
    expect(change).toMatchObject({ deviceId: 'bens-phone', outingId: outing.id, value: 4 });
    ben.realtime.disconnect();
  }, 90_000);
});

describe('the admin keeps the course library clean (#382)', () => {
  /** A new account holding the admin role, granted as the service role grants it. */
  async function signUpAdmin(): Promise<Account> {
    const admin = await signUp('cal');
    const service = createClient(process.env.SUPABASE_TEST_URL!, process.env.SUPABASE_TEST_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false },
    });
    const { error } = await service.from('admins').insert({ account: admin.id });
    expect(error).toBeNull();
    return admin;
  }

  /** A phone's documents with the admin's removals applied, as the sync applies them before a push. */
  async function followed(phone: Documents): Promise<Documents> {
    const removals = await pullCourseRemovals(coursesUsed(toRows(phone)));
    const kept = removals.flatMap((r) => (r.kept ? [r.kept] : []));
    return followRemovals(phone, removals, fromRows(await pullLibraryCourses(kept)).courses);
  }

  it("deletes a course nobody plays, refuses one a round is on, and refuses anyone but the admin; a phone holding it drops it, and can't put it back", async () => {
    const ann = await signUp('ann');
    const season = demoDocuments(`${RUN}delete`);
    const played = season.courses[0];
    const junk = makeCourse(`Junk ${RUN}`, 9);
    const phone = { ...season, courses: [...season.courses, junk] };
    await pushSnapshot(toRows(phone));
    await expect(deleteLibraryCourse(junk.id)).rejects.toThrow('Only the admin deletes a course.');

    await signUpAdmin();
    await expect(deleteLibraryCourse(played.id)).rejects.toThrow("Rounds are played on this course, so it can't be deleted.");
    await deleteLibraryCourse(junk.id);
    expect(await fetchLibraryCourse(junk.id)).toBeNull();
    expect(await fetchLibraryCourse(played.id)).not.toBeNull();

    await signInAs(ann);
    expect((await followed(phone)).courses.map((c) => c.id)).toEqual(season.courses.map((c) => c.id));
    await expect(pushSnapshot(toRows(phone))).rejects.toThrow('This course was removed from the library.');
  });

  it('merges a duplicate: its rounds keep their card on the kept course, its outing and notes move, and a phone holding it ends up with the kept one', async () => {
    const ann = await signUp('ann');
    const season = demoDocuments(`${RUN}merge`);
    const duplicate = season.courses.find((c) => c.id === season.outings[0].courseId)!;
    const kept = makeCourse(`${duplicate.name} ${RUN}`);
    const phone = { ...season, courses: [...season.courses, kept] };
    await pushSnapshot(toRows(phone));
    const onDuplicate = season.rounds.filter((r) => r.courseId === duplicate.id);
    expect(onDuplicate.length).toBeGreaterThan(0);

    // Ben holds the duplicate from the library, with a note of his own on it.
    const ben = await signUp('ben');
    const library = await fetchLibraryCourse(duplicate.id);
    const bens: Documents = { groups: [], rounds: [], outings: [], clubs: [], marks: [], courses: [{ ...library!, notes: withNote([], 2, 'Two-tier green.') }] };
    expect(await reconcile(toRows(bens))).toMatchObject({ status: 'pushed' });

    await expect(mergeLibraryCourses(duplicate.id, kept.id)).rejects.toThrow('Only the admin merges courses.');
    await signUpAdmin();
    await mergeLibraryCourses(duplicate.id, kept.id);
    expect(await fetchLibraryCourse(duplicate.id)).toBeNull();
    const after = (await fetchLibraryCourse(kept.id))!;
    // Both were on their first version: the kept course's tees, then the duplicate's, then the kept course again.
    expect(after.version).toBe(3);
    expect(after.versions?.find((v) => v.version === 2)?.tees).toEqual(duplicate.tees);

    // Ann's rounds and outing moved, each round to the kept course's version holding the tees it was played on.
    await signInAs(ann);
    const hers = fromRows(await pullSnapshot());
    for (const round of onDuplicate) expect(hers.rounds.find((r) => r.id === round.id)).toMatchObject({ courseId: kept.id, courseVersion: 2 });
    expect(hers.outings.find((o) => o.id === season.outings[0].id)?.courseId).toBe(kept.id);
    expect(hers.courses.find((c) => c.id === kept.id)?.notes).toEqual(duplicate.notes);
    // Her phone, still holding the duplicate, follows the merge to what the server has, and pushes cleanly.
    const annFollows = await followed(phone);
    expect(annFollows.courses.map((c) => c.id)).not.toContain(duplicate.id);
    expect(byId(annFollows).rounds.map((r) => [r.id, r.courseId, r.courseVersion])).toEqual(byId(hers).rounds.map((r) => [r.id, r.courseId, r.courseVersion]));
    expect(await reconcile(toRows(annFollows))).toMatchObject({ status: 'pushed' });

    // Ben's phone swaps the duplicate for the kept course, his note with it.
    await signInAs(ben);
    const benFollows = await followed(bens);
    expect(benFollows.courses.map((c) => c.id)).toEqual([kept.id]);
    expect(benFollows.courses[0].notes).toEqual([{ number: 2, text: 'Two-tier green.' }]);
    expect(await reconcile(toRows(benFollows))).toMatchObject({ status: 'pushed' });
    expect((await pullSnapshot()).course_hole_notes).toEqual([{ course_id: kept.id, number: 2, text: 'Two-tier green.' }]);
  });
});
