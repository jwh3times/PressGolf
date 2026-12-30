/**
 * Moving the phone's data to Supabase and back.
 *
 * The phone stays the source of truth. This is not a request/response app:
 * every edit is already saved locally before anything here runs, and if the
 * push fails the round carries on exactly as it did before. Golf courses have
 * no signal on the back nine, and an app that needed the server to agree
 * before it would record a birdie would be useless on the holes that matter.
 *
 * What this gives you is durability — a phone in a lake stops being the end of
 * a season — and a second device.
 */
import { changedRows, conflictTarget, countDeletions, deletions, GUEST_WRITES, identify, isEmpty, splitByOwner, type Deletions } from './diff';
import type { CourseRemoval } from './course-removals';
import type { MoveNotice } from './move-notices';
import type { LastSynced } from './last-synced';
import { mergeSynced } from './merge-synced';
import { cellValue, countRows, coursesUsed, emptySnapshot, fromRows, sawJunk, seenValue, TABLES, toRows, type JunkRow, type ScoreRow, type SeenCells, type Snapshot } from './rows';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabase, requireUserId } from './supabase';

/** PostgREST will not take an unbounded insert; big cards go up in pieces. */
const CHUNK = 500;

/** Ids in one delete, which go in its URL. */
const DELETE_CHUNK = 100;

/** What the server deletes with everything that hangs from it. A course is too, but never goes this way. */
const WHOLE: readonly (keyof Snapshot)[] = ['groups', 'outings', 'rounds'];

function chunked<T>(rows: T[], size = CHUNK): T[][] {
  if (rows.length <= size) return rows.length ? [rows] : [];
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/**
 * Every row a read matches, however many there are.
 *
 * PostgREST caps a response at the project's `max_rows` (1000 by default) and
 * says nothing about the rest, so one request for a season's scores silently
 * came back short. Pages are ordered by the table's key so none is skipped or
 * repeated, and the loop stops on an empty page rather than a short one: a
 * project whose cap is lower than PAGE still gets everything.
 */
const PAGE = 1000;

async function selectAll(
  supabase: SupabaseClient,
  table: string,
  key: string,
  filter: (query: ReturnType<ReturnType<SupabaseClient['from']>['select']>) => typeof query,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (;;) {
    let query = filter(supabase.from(table).select('*'));
    for (const column of key.split(',')) query = query.order(column);
    const { data, error } = await query.range(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    const page = (data ?? []) as Record<string, unknown>[];
    if (page.length === 0) return rows;
    rows.push(...page);
  }
}

/** The tables whose rows the phone keeps with no account on its own: a row that names one is someone else's. */
const ACCOUNT_LEFT_OFF_ITS_OWN: ReadonlySet<keyof Snapshot> = new Set(['courses', 'rounds', 'course_hole_notes']);

/** Everything this account owns, as it currently stands on the server. */
export async function pullSnapshot(): Promise<Snapshot> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  const ownerId = await requireUserId();

  const snapshot = emptySnapshot();
  for (const table of TABLES) {
    // Scoped to rows we own, deliberately, even though policy would also let
    // a shared outing's rows through. This snapshot is what pruning diffs
    // against, and a guest's scores are owned by the guest — pulling them here
    // would let one phone delete another's card the moment it fell behind.
    const rows = await selectAll(supabase, table, conflictTarget(table), (query) => query.eq('owner_id', ownerId));
    // Its own, every one: the phone keeps no creator on a course of its own (#381), nor an
    // organiser on a round of its own (#379), nor an author on a note of its own (#380).
    // Copies, so the rows as read are left as they were.
    const kept = ACCOUNT_LEFT_OFF_ITS_OWN.has(table) ? rows.map(({ owner_id: _own, ...row }) => row) : rows;
    (snapshot[table] as unknown as Record<string, unknown>[]).push(...kept);
  }
  return snapshot;
}

/**
 * The days other people are sharing with this phone, the days this phone is
 * sharing with them, and the courses it holds, as the course library has them.
 *
 * Everything here is read-only as far as the local data is concerned: it is
 * what the other phones have written. The server is authoritative for a shared
 * card, which is only safe because this always runs after a push — anything
 * typed on this phone is already up there before any of it comes back down.
 * A course comes back whoever created it (#378), each row with its creator, so
 * the push can tell this account's own from the rest.
 */
export async function pullSharedOutings(heldCourses: readonly string[] = []): Promise<Snapshot> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  const ownerId = await requireUserId();

  const snapshot = emptySnapshot();
  const add = readerInto(supabase, snapshot);

  const { data: memberships, error: memberError } = await supabase
    .from('outing_members')
    .select('outing_id');
  if (memberError) throw new Error(`outing_members: ${memberError.message}`);
  const outingIds = (memberships ?? []).map((m) => m.outing_id as string);
  if (outingIds.length > 0) await addOutings(snapshot, add, outingIds);

  // The courses, from the library. A hole note is its author's (#380): the organiser's
  // come with a shared day's course. This account's own come with its own pull.
  await addCourses(add, [...new Set([...snapshot.outings.map((o) => o.course_id), ...heldCourses])]);
  await add('course_hole_notes', 'course_id', [...new Set(snapshot.outings.map((o) => o.course_id))]);
  snapshot.course_hole_notes = snapshot.course_hole_notes.filter((note) => note.owner_id !== ownerId);

  return snapshot;
}

/** These courses as the library has them, each row with its creator: a match the golfer adds (#383). */
export async function pullLibraryCourses(courseIds: readonly string[]): Promise<Snapshot> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  await requireUserId();
  const snapshot = emptySnapshot();
  await addCourses(readerInto(supabase, snapshot), [...courseIds]);
  return snapshot;
}

/** Reads into `snapshot` a table's rows whose `column` is one of `values`. */
type Add = (table: keyof Snapshot, column: string, values: string[]) => Promise<void>;

function readerInto(supabase: SupabaseClient, snapshot: Snapshot): Add {
  // The table name is the snapshot key in every case, so one argument does.
  return async (table, column, values) => {
    if (values.length === 0) return;
    const rows = await selectAll(supabase, table, conflictTarget(table), (query) => query.in(column, values));
    (snapshot[table] as unknown as Record<string, unknown>[]).push(...rows);
  };
}

/** A course's rows from the library: the course, its tees and cards, greens, map and versions. */
async function addCourses(add: Add, courseIds: string[]): Promise<void> {
  await add('courses', 'id', courseIds);
  await add('tees', 'course_id', courseIds);
  await add('tee_holes', 'course_id', courseIds);
  await add('course_greens', 'course_id', courseIds);
  await add('course_features', 'course_id', courseIds);
  // The versions a round may be on (#377).
  await add('course_versions', 'course_id', courseIds);
}

/** The shared days themselves, and everything on them, into `snapshot`. */
async function addOutings(
  snapshot: Snapshot,
  add: Add,
  outingIds: string[],
): Promise<void> {
  await add('outings', 'id', outingIds);
  // The group has to come too: fromRows hangs players off it, and a player
  // with no group would be dropped on the way back into the app.
  await add('outing_field', 'outing_id', outingIds);
  await add('outing_field_games', 'outing_id', outingIds);
  await add('outing_field_entrants', 'outing_id', outingIds);
  await add('rounds', 'outing_id', outingIds);

  const roundIds = snapshot.rounds.map((r) => r.id);
  for (const table of [
    'round_players',
    'scores',
    'junk',
    'presses',
    'wolf_picks',
    'round_games',
    'round_options',
    'round_teams',
    'round_pairings',
  ] as (keyof Snapshot)[]) {
    await add(table, 'round_id', roundIds);
  }

  // The names to put against the scores, and a card to play them on.
  await add('players', 'id', [...new Set(snapshot.outing_field.map((f) => f.player_id))]);
  await add('groups', 'id', [...new Set(snapshot.outings.map((o) => o.group_id))]);
}

/** What an organiser's deletion left for this account, for `applyMoveNotices`. Only its own, by policy. */
export async function pullMoveNotices(): Promise<MoveNotice[]> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  await requireUserId();
  return (await selectAll(supabase, 'move_notices', 'kind,from_id', (query) => query)) as unknown as MoveNotice[];
}

/**
 * What the admin removed from the library among `courseIds` (#382), and the merges into
 * them, whose rounds being played move up with the kept course. A course merged into one
 * that was merged again brings each later step too. In the order the server made them,
 * for `followRemovals`.
 */
export async function pullCourseRemovals(courseIds: readonly string[]): Promise<CourseRemoval[]> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  await requireUserId();
  const found = new Map<string, Record<string, unknown>>();
  const read = async (column: 'removed' | 'kept', ids: string[]) => {
    if (ids.length === 0) return;
    for (const row of await selectAll(supabase, 'course_removals', 'removed', (query) => query.in(column, ids))) found.set(row.removed as string, row);
  };
  const asked = new Set(courseIds);
  await read('removed', [...asked]);
  await read('kept', [...asked]);
  for (;;) {
    const next = [...new Set([...found.values()].map((row) => row.kept as string | null))].filter((id): id is string => id !== null && !asked.has(id));
    if (next.length === 0) break;
    next.forEach((id) => asked.add(id));
    await read('removed', next);
  }
  return [...found.values()]
    .sort((a, b) => String(a.removed_at).localeCompare(String(b.removed_at)))
    .map((row) => ({ removed: row.removed as string, kept: row.kept as string | null, kept_was: row.kept_was as number | null, removed_was: row.removed_was as number | null }));
}

export interface PushResult {
  upserted: number;
  deleted: number;
}

/**
 * Writes the phone's state up.
 *
 * `local` goes up as this account's own. `guest` is cells of someone else's
 * shared card that this phone changed: they go up without an owner, so an
 * edit leaves the row with whoever owns it, and a new one takes the column's
 * default, this account. `prune` removes rows the server still has and the
 * phone no longer does. Nothing here refuses it for an empty phone, which an
 * erased one is: `reconcile` adopts the account's season instead of pushing
 * from a phone that has not pulled yet.
 */
export async function pushSnapshot(
  local: Snapshot,
  options: { prune?: Deletions; guest?: Snapshot } = {},
): Promise<PushResult> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('This build has no server configured.');
  const ownerId = await requireUserId();

  const upsert = async (table: keyof Snapshot, rows: Record<string, unknown>[]) => {
    for (const batch of chunked(rows)) {
      const { error } = await supabase.from(table).upsert(batch, { onConflict: conflictTarget(table) });
      if (error) throw new Error(`${table}: ${error.message}`);
    }
  };
  // Parents before children, so a foreign key always has something to point at.
  for (const table of TABLES) {
    await upsert(table, snapshotRows(local, table).map((row) => ({ ...row, owner_id: ownerId })));
  }
  // Someone else's card is already up there, parents and all.
  if (options.guest) {
    for (const table of TABLES) await upsert(table, snapshotRows(options.guest, table));
  }

  let deleted = 0;
  if (options.prune) {
    // A group, outing or round goes in one request, and the server takes what hangs from it
    // along. Row by row, a push cut short would leave a round with half its scores, which
    // reads as an edit from another phone (#531). Hole notes go before them, since an account
    // with none of these left looks erased, and one with only notes doesn't (`looksErased`).
    const gone = new Set<unknown>([...options.prune.rounds, ...options.prune.outings].map((key) => key.id));
    const first: (keyof Snapshot)[] = ['course_hole_notes', ...WHOLE];
    for (const table of [...first, ...TABLES.filter((t) => !first.includes(t)).reverse()]) {
      if (WHOLE.includes(table)) {
        for (const batch of chunked(options.prune[table], DELETE_CHUNK)) {
          const { error } = await supabase.from(table).delete().in('id', batch.map((key) => key.id as string));
          if (error) throw new Error(`${table}: ${error.message}`);
          deleted += batch.length;
        }
        continue;
      }
      for (const key of options.prune[table]) {
        if (gone.has(key.round_id) || gone.has(key.outing_id)) {
          deleted += 1;
          continue;
        }
        let query = supabase.from(table).delete();
        for (const [column, value] of Object.entries(key)) {
          // A row the phone holds as its own names no account (#380): it's this one.
          query = query.eq(column, column === 'owner_id' ? ownerId : (value as string | number));
        }
        const { error } = await query;
        if (error) throw new Error(`${table}: ${error.message}`);
        deleted += 1;
      }
    }
  }

  return { upserted: countRows(local) + (options.guest ? countRows(options.guest) : 0), deleted };
}

/**
 * A push after first contact: what changed since `server`, this account's own
 * as it stood after the last push, and the cells of shared cards changed since
 * `shared`, the last pull of the shared outings. Returns this account's own
 * rows, whole, for the next push to diff against.
 */
export async function pushChanges(local: Snapshot, server: Snapshot, shared: Snapshot): Promise<Snapshot> {
  const { own, guest } = splitByOwner(local, shared, await requireUserId());
  await pushSnapshot(changedRows(server, own), { prune: deletions(server, own), guest });
  return own;
}

function snapshotRows(snapshot: Snapshot, table: keyof Snapshot): Record<string, unknown>[] {
  return snapshot[table] as unknown as Record<string, unknown>[];
}

/**
 * First contact's deletions, less the cells this phone may simply not have seen.
 *
 * A guest who deletes their account leaves what they typed on this account's card
 * to this account, so those cells arrive in its own pull. A phone that was behind
 * would read them as cleared and delete them. The shared pull shows them, and they
 * reach the phone with the next merge. Nor may this phone have the day at all, when the
 * golfer joined it and scored on another one. A cell this phone has seen, or had when it
 * last synced, was cleared here, so it goes.
 */
function keepUnseenCells(prune: Deletions, remote: Snapshot, shared: Snapshot, seen: SeenCells | null, record: Snapshot | null): Deletions {
  const sharedRounds = new Set(shared.rounds.map((round) => round.id));
  const ownRounds = new Set(remote.rounds.map((round) => round.id));
  const remaining = { ...prune };
  for (const table of GUEST_WRITES) {
    const had = new Set((record ? snapshotRows(record, table) : []).map((cell) => identify(table, cell)));
    const onSharedCard = (key: Record<string, unknown>) => sharedRounds.has(key.round_id as string) || !ownRounds.has(key.round_id as string);
    const saw = (key: Record<string, unknown>) =>
      table === 'scores' ? seenValue(seen, key as unknown as ScoreRow) !== null : sawJunk(seen, key as unknown as JunkRow);
    remaining[table] = prune[table].filter((key) => !onSharedCard(key) || had.has(identify(table, key)) || saw(key));
  }
  return remaining;
}

/** The scores and junk first contact holds back. */
type Held = Pick<Snapshot, 'scores' | 'junk'>;

/**
 * The cells first contact holds back: where the phone and the shared pull disagree
 * because the phone is behind, not because it changed anything. They reach the phone
 * with the next merge.
 *
 * A box still as this phone last saw it is out of date, and so is a junk claim it saw
 * that has since been removed. With no record of a box, which is every box the first
 * time a phone gets here, that makes a blank one out of date and a typed score an edit.
 */
function behindShared(phone: Snapshot, seen: SeenCells | null, shared: Snapshot): Held {
  const onServer = new Set(shared.scores.map((cell) => identify('scores', { ...cell })));
  const sharedRounds = new Set(shared.rounds.map((round) => round.id));
  const disagree = changedRows(shared, { ...emptySnapshot(), scores: phone.scores, junk: phone.junk });
  return {
    scores: disagree.scores.filter((row) => onServer.has(identify('scores', { ...row })) && cellValue(row) === seenValue(seen, row)),
    junk: disagree.junk.filter((row) => sharedRounds.has(row.round_id) && sawJunk(seen, row)),
  };
}

/** These rows, less the cells in `held`. */
function sendable(rows: Snapshot, held: Held): Snapshot {
  const heldScores = new Set(held.scores.map((row) => identify('scores', { ...row })));
  const heldJunk = new Set(held.junk.map((row) => identify('junk', { ...row })));
  return {
    ...rows,
    scores: rows.scores.filter((row) => !heldScores.has(identify('scores', { ...row }))),
    junk: rows.junk.filter((row) => !heldJunk.has(identify('junk', { ...row }))),
  };
}

/** The tables a course is made of. A hole note isn't one: it's its author's (#380). */
const COURSE_TABLES = ['courses', 'tees', 'tee_holes', 'course_greens', 'course_features', 'course_versions'] as const;

/**
 * The account's rows as this phone writes them, to compare with its own: the columns the
 * phone knows, each with its default. The cells and notes are read straight across, since
 * their round or course may be someone else's, and a box another account owns isn't blank.
 */
function asPhoneRows(remote: Snapshot): Snapshot {
  return {
    ...toRows(fromRows({ ...remote, scores: [], junk: [], course_hole_notes: [] })),
    scores: remote.scores.map(({ round_id, player_id, hole, strokes, picked_up }) => ({ round_id, player_id, hole, strokes, picked_up: picked_up ?? false })),
    junk: remote.junk.map(({ round_id, hole, player_id, kind }) => ({ round_id, hole, player_id, kind })),
    course_hole_notes: remote.course_hole_notes.map(({ course_id, number, text }) => ({ course_id, number, text })),
  };
}

/**
 * Whether the account looks erased. Courses don't count: erasing leaves the ones it added in
 * the library (#514). What such an account lacks says nothing about what a phone should drop.
 */
function looksErased(remote: Snapshot): boolean {
  return remote.groups.length === 0 && remote.rounds.length === 0 && remote.outings.length === 0 && remote.course_hole_notes.length === 0;
}

/**
 * Everything the phone should hold: this account's rows, the rest of what's on the phone,
 * and the library's copy of any course those are on that the phone hasn't got.
 */
function forPhone(own: Snapshot, local: Snapshot, localOwn: Snapshot, shared: Snapshot): Snapshot {
  const out = emptySnapshot();
  for (const table of TABLES) {
    const mine = new Set(snapshotRows(localOwn, table).map((row) => identify(table, row)));
    snapshotRows(out, table).push(...snapshotRows(own, table), ...snapshotRows(local, table).filter((row) => !mine.has(identify(table, row))));
  }
  const held = new Set(out.courses.map((course) => course.id));
  const missing = new Set(coursesUsed(out).filter((id) => !held.has(id)));
  for (const table of COURSE_TABLES) {
    snapshotRows(out, table).push(...snapshotRows(shared, table).filter((row) => missing.has((table === 'courses' ? row.id : row.course_id) as string)));
  }
  return out;
}

/**
 * Every outcome carries the shared outings for the next push to split by, reading a cell held
 * back as unchanged, and whose account it was.
 */
export type SyncOutcome = { shared: Snapshot; account: string } & (
  | { status: 'adopted-remote'; rows: number; snapshot: Snapshot }
  | {
      status: 'pushed';
      upserted: number;
      deleted: number;
      /** This account's rows as they now stand on the server, whole. */
      own: Snapshot;
      /** What the phone should hold now: `own`, with the rest of what was on it. */
      phone: Snapshot;
    }
  | { status: 'nothing-to-do' }
);

/**
 * The rows that are their owner's alone and are settled apart from the season:
 * the bag, its settings, and the marks made with it (#296).
 */
const ON_THEIR_OWN = ['clubs', 'bag_settings', 'marks'] as const;
type OnTheirOwn = (typeof ON_THEIR_OWN)[number];

/**
 * Reconciles one account's data: first contact when the app starts or someone signs in, and
 * again when a later sync has to look at what the account has, as on coming back to Press (#562).
 *
 * A phone with nothing on it and no record takes the account's season. Any other compares
 * its data and the account's with `lastSynced`, what the account had when this phone last
 * synced, so each side keeps what the other never had and a deletion still counts
 * (`mergeSynced`, ADR 0002). With no record, as on the first sync after updating, nothing
 * is deleted on either side.
 *
 * On a phone with nothing else on it, clubs typed before signing in give way to the
 * account's, and go up when it has none; the bag's settings (#146) and the marks (#296)
 * the same, each apart from the others.
 */
export async function reconcile(local: Snapshot, seen: SeenCells | null = null, lastSynced: LastSynced | null = null): Promise<SyncOutcome> {
  const remote = await pullSnapshot();
  // Before pushing, so a phone that already holds someone else's day, saved
  // from an earlier session, or a course someone else created, knows which of
  // its rows are theirs.
  const shared = await pullSharedOutings(coursesUsed(local, remote));
  const account = await requireUserId();
  // Another account's record says nothing about this one.
  const record = lastSynced?.account === account ? lastSynced.has : null;
  // A record of nothing is what an erased phone's last push leaves: it starts again.
  const fresh = isEmpty(local) && (record === null || countRows(record) === 0);

  if (fresh && (!isEmpty(remote) || ON_THEIR_OWN.some((table) => local[table].length === 0 && remote[table].length > 0))) {
    // The account's when it has them; otherwise what this phone has, sent up.
    const kept = emptySnapshot();
    const snapshot = { ...remote };
    for (const table of ON_THEIR_OWN) {
      const theirs = remote[table].length > 0;
      (kept as Record<OnTheirOwn, unknown[]>)[table] = theirs ? [] : local[table];
      (snapshot as Record<OnTheirOwn, unknown[]>)[table] = theirs ? remote[table] : local[table];
    }
    if (countRows(kept) > 0) await pushSnapshot(kept);
    return { status: 'adopted-remote', rows: countRows(snapshot), snapshot, shared, account };
  }
  if (fresh && isEmpty(remote) && ON_THEIR_OWN.every((table) => local[table].length === 0)) {
    return { status: 'nothing-to-do', shared, account };
  }

  const { own: localOwn, guest } = splitByOwner(local, shared, account);
  // Deleting a group takes its outings on the server, though the phone still lists them.
  const groups = new Set(local.groups.map((group) => group.id));
  const own = mergeSynced({
    record,
    mine: { ...localOwn, outings: localOwn.outings.filter((outing) => groups.has(outing.group_id)) },
    theirs: asPhoneRows(remote),
    seen,
    sharedRounds: new Set(shared.rounds.map((round) => round.id)),
    erased: looksErased(remote),
  });
  const prune = keepUnseenCells(deletions(remote, own), remote, shared, seen, record);
  const held = behindShared(local, seen, shared);
  const result = await pushSnapshot(sendable(changedRows(remote, own), held), { prune, guest: sendable(guest, held) });
  // `own` still has what was held back, so the push after this doesn't send it, and nor
  // should the shared pull read it as changed. A merge replaces both.
  const heldCells = new Map(held.scores.map((row) => [identify('scores', { ...row }), row]));
  return {
    status: 'pushed',
    upserted: result.upserted,
    deleted: countDeletions(prune),
    own,
    phone: forPhone(own, local, localOwn, shared),
    account,
    shared: {
      ...shared,
      scores: shared.scores.map((cell) => ({ ...cell, ...heldCells.get(identify('scores', { ...cell })) })),
    },
  };
}
