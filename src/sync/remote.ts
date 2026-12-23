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
import { cellValue, countRows, coursesUsed, emptySnapshot, sawJunk, seenValue, TABLES, type JunkRow, type ScoreRow, type SeenCells, type Snapshot } from './rows';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabase, requireUserId } from './supabase';

/** PostgREST will not take an unbounded insert; big cards go up in pieces. */
const CHUNK = 500;

function chunked<T>(rows: T[]): T[][] {
  if (rows.length <= CHUNK) return rows.length ? [rows] : [];
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK) out.push(rows.slice(i, i + CHUNK));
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
    // Children before parents on the way out, which is the mirror image.
    for (const table of [...TABLES].reverse()) {
      for (const key of options.prune[table]) {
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

/** The rows of a table the shared pull shows on this account's own rounds. */
function onOwnRounds(shared: Snapshot, table: keyof Snapshot, ownerId: string): Record<string, unknown>[] {
  const ownRounds = new Set(snapshotRows(shared, 'rounds').filter((round) => round.owner_id === ownerId).map((round) => round.id));
  return snapshotRows(shared, table).filter((cell) => ownRounds.has(cell.round_id));
}

/**
 * First contact's deletions, less the cells this phone may simply not have seen.
 *
 * A guest who deletes their account leaves what they typed on this account's card
 * to this account, so those cells arrive in its own pull. A phone that was behind
 * would read them as cleared and delete them. The shared pull shows them, and they
 * reach the phone with the next merge. A cell this phone has seen was cleared here,
 * so it goes.
 */
function keepUnseenCells(prune: Deletions, shared: Snapshot, ownerId: string, seen: SeenCells | null): Deletions {
  const remaining = { ...prune };
  for (const table of GUEST_WRITES) {
    const onOwnCard = new Set(onOwnRounds(shared, table, ownerId).map((cell) => identify(table, cell)));
    const saw = (key: Record<string, unknown>) =>
      table === 'scores' ? seenValue(seen, key as unknown as ScoreRow) !== null : sawJunk(seen, key as unknown as JunkRow);
    remaining[table] = prune[table].filter((key) => !onOwnCard.has(identify(table, key)) || saw(key));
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

/** The tables that hang from a course, by the column naming it. A hole note doesn't: it's its author's (#380). */
const COURSE_CHILDREN = ['tees', 'tee_holes', 'course_greens', 'course_features', 'course_versions'] as const;

/**
 * `local` with the server's rows for each of this account's courses the server has on
 * a newer version, as after an approved suggestion or a gap someone filled (#381): the
 * highest version wins, so the push can't put the old values back. Hands back the ids.
 */
function takeNewerCourses(local: Snapshot, remote: Snapshot): { snapshot: Snapshot; ids: string[] } {
  const held = new Map(local.courses.map((c) => [c.id, c.version ?? 1]));
  const ids = remote.courses.filter((c) => held.has(c.id) && (c.version ?? 1) > held.get(c.id)!).map((c) => c.id);
  if (ids.length === 0) return { snapshot: local, ids };
  const newer = new Set(ids);
  const snapshot = { ...local, courses: [...local.courses.filter((c) => !newer.has(c.id)), ...remote.courses.filter((c) => newer.has(c.id))] };
  for (const table of COURSE_CHILDREN) {
    const rows = snapshotRows(remote, table).filter((row) => newer.has(row.course_id as string));
    (snapshot as Record<string, unknown>)[table] = [...snapshotRows(local, table).filter((row) => !newer.has(row.course_id as string)), ...rows];
  }
  return { snapshot, ids };
}

/** Every outcome carries the shared outings for the next push to split by, reading a cell held back as unchanged. */
export type SyncOutcome = { shared: Snapshot } & (
  | { status: 'adopted-remote'; rows: number; snapshot: Snapshot }
  /**
   * `own` is this account's rows as pushed, whole. `clubs` is set when the
   * phone had no bag and took the account's, for the app to take too, and
   * `bag_settings` and `marks` likewise.
   */
  | ({
      status: 'pushed';
      upserted: number;
      deleted: number;
      own: Snapshot;
      /** This account's courses the server had on a newer version, now in `own`, for the phone to take. */
      newerCourses?: string[];
    } & Partial<Pick<Snapshot, OnTheirOwn>>)
  | { status: 'nothing-to-do' }
);

/**
 * The rows that are their owner's alone and are settled apart from the season:
 * the bag, its settings, and the marks made with it (#296).
 */
const ON_THEIR_OWN = ['clubs', 'bag_settings', 'marks'] as const;
type OnTheirOwn = (typeof ON_THEIR_OWN)[number];

/**
 * Reconciles one account's data, once.
 *
 * The only genuinely awkward case is a phone with data meeting a server with
 * different data, and this resolves it the blunt way: whichever side is asking
 * wins. That is honest for a single person's own season across their own
 * devices, and it is why the pull happens first — a fresh install adopts what
 * is already there rather than flattening it.
 *
 * The bag is settled on its own, because a phone often has a season and no
 * bag: one that synced before the bag existed, or a second device. A phone
 * with no clubs takes the account's; one with clubs is the side asking, and
 * wins. A fresh install that adopts the account's season keeps clubs typed on
 * it before signing in when the account has none. The bag's settings (#146)
 * and the marks (#296) are settled the same way, each apart from the others.
 */
export async function reconcile(local: Snapshot, seen: SeenCells | null = null): Promise<SyncOutcome> {
  const remote = await pullSnapshot();
  // Before pushing, so a phone that already holds someone else's day, saved
  // from an earlier session, or a course someone else created, knows which of
  // its rows are theirs.
  const shared = await pullSharedOutings(coursesUsed(local, remote));

  // Each of these that the phone has none of and the account has some of.
  const takes: Partial<Pick<Snapshot, OnTheirOwn>> = Object.fromEntries(
    ON_THEIR_OWN.filter((table) => local[table].length === 0 && remote[table].length > 0).map((table) => [table, remote[table]]),
  );
  if (isEmpty(local) && (!isEmpty(remote) || Object.keys(takes).length > 0)) {
    // The account's when it has them; otherwise what this phone has, sent up.
    const kept = emptySnapshot();
    const snapshot = { ...remote };
    for (const table of ON_THEIR_OWN) {
      const theirs = remote[table].length > 0;
      (kept as Record<OnTheirOwn, unknown[]>)[table] = theirs ? [] : local[table];
      (snapshot as Record<OnTheirOwn, unknown[]>)[table] = theirs ? remote[table] : local[table];
    }
    if (countRows(kept) > 0) await pushSnapshot(kept);
    return { status: 'adopted-remote', rows: countRows(snapshot), snapshot, shared };
  }
  if (isEmpty(local) && isEmpty(remote) && ON_THEIR_OWN.every((table) => local[table].length === 0)) {
    return { status: 'nothing-to-do', shared };
  }

  const { snapshot: current, ids: newerCourses } = takeNewerCourses(local, remote);
  const mine = { ...current, ...takes };
  const ownerId = await requireUserId();
  const { own, guest } = splitByOwner(mine, shared, ownerId);
  const prune = keepUnseenCells(deletions(remote, own), shared, ownerId, seen);
  const held = behindShared(mine, seen, shared);
  const result = await pushSnapshot(sendable(own, held), { prune, guest: sendable(guest, held) });
  // `own` still has what was held back, so the push after this doesn't send it, and nor
  // should the shared pull read it as changed. A merge replaces both.
  const heldCells = new Map(held.scores.map((row) => [identify('scores', { ...row }), row]));
  return {
    status: 'pushed',
    upserted: result.upserted,
    deleted: countDeletions(prune),
    own,
    ...(newerCourses.length > 0 ? { newerCourses } : {}),
    shared: {
      ...shared,
      scores: shared.scores.map((cell) => ({ ...cell, ...heldCells.get(identify('scores', { ...cell })) })),
    },
    ...takes,
  };
}
