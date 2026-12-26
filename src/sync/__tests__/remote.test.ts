import { emptySnapshot, fromRows, seenIn, TABLES, type SeenCells, type Snapshot } from '../rows';
import { getSupabase, requireUserId } from '../supabase';
import { pullCourseRemovals, pullMoveNotices, pullSharedOutings, pullSnapshot, pushChanges, pushSnapshot, reconcile } from '../remote';

jest.mock('../supabase', () => ({ getSupabase: jest.fn(), requireUserId: jest.fn() }));

const mockGetSupabase = getSupabase as jest.MockedFunction<typeof getSupabase>;
const mockRequireUserId = requireUserId as jest.MockedFunction<typeof requireUserId>;

type Result = { data?: unknown; error?: { message: string } | null };

/**
 * A chainable stand-in for a PostgREST query. Reads honour `.range()` and, like
 * the real server's `max_rows`, never return more than `cap` rows at once.
 */
function query(initial: Result = { data: [], error: null }, cap = 1000) {
  let result = initial;
  let range: [number, number] = [0, Infinity];
  const value: Record<string, jest.Mock> & { then?: Promise<Result>['then'] } = {};
  for (const method of ['select', 'eq', 'in', 'order']) value[method] = jest.fn(() => value);
  value.range = jest.fn((from: number, to: number) => {
    range = [from, to];
    return value;
  });
  value.upsert = jest.fn(() => {
    result = { error: null };
    return value;
  });
  value.delete = jest.fn(() => {
    result = { error: null };
    return value;
  });
  value.then = (resolve, reject) => {
    const [from, to] = range;
    const page = Array.isArray(result.data)
      ? { ...result, data: result.data.slice(from, Math.min(to + 1, from + cap)) }
      : result;
    return Promise.resolve(page).then(resolve, reject);
  };
  value.setResult = jest.fn((next: Result) => {
    result = next;
  });
  return value;
}

function snapshotWithGroup(): Snapshot {
  const snapshot = emptySnapshot();
  snapshot.groups.push({
    id: 'g1',
    name: 'Group',
    you_id: null,
    default_course_id: null,
    subtitle: '',
    created_at: 1,
    strokes: 'off_low',
    allowance: 100,
    max_score: 'off',
  });
  return snapshot;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRequireUserId.mockResolvedValue('owner-1');
});

describe('pullCourseRemovals (#382)', () => {
  const removals = [
    { removed: 'b', kept: 'c', kept_was: 7, removed_was: 4, removed_at: '2026-12-03 10:00:00+00' },
    { removed: 'a', kept: 'b', kept_was: 1, removed_was: 2, removed_at: '2026-12-02 10:00:00+00' },
    { removed: 'x', kept: 'held', kept_was: 3, removed_was: 1, removed_at: '2026-12-01 10:00:00+00' },
    { removed: 'junk', kept: null, kept_was: null, removed_was: null, removed_at: '2026-12-04 10:00:00+00' },
    { removed: 'elsewhere', kept: 'not-held', kept_was: 1, removed_was: 1, removed_at: '2026-12-05 10:00:00+00' },
  ];

  /** course_removals, read as PostgREST reads it: only the rows whose column is in the list. */
  function removalsTable() {
    return jest.fn(() => {
      let rows = removals;
      const value = query();
      value.in = jest.fn((column: 'removed' | 'kept', ids: string[]) => {
        rows = removals.filter((row) => ids.includes(row[column] as string));
        return value;
      });
      value.then = (resolve, reject) => {
        const [from] = value.range.mock.calls.at(-1) ?? [0];
        return Promise.resolve({ data: rows.slice(from), error: null }).then(resolve, reject);
      };
      return value;
    });
  }

  it('requires a configured server', async () => {
    mockGetSupabase.mockReturnValue(null);
    await expect(pullCourseRemovals(['a'])).rejects.toThrow('no server');
  });

  it('reads what was removed among the held courses and merged into them, follows a course merged again, and orders them as the server made them', async () => {
    const from = removalsTable();
    mockGetSupabase.mockReturnValue({ from } as never);
    const got = await pullCourseRemovals(['a', 'held', 'junk']);
    expect(got.map((r) => r.removed)).toEqual(['x', 'a', 'b', 'junk']);
    expect(got[2]).toEqual({ removed: 'b', kept: 'c', kept_was: 7, removed_was: 4 });
    expect(from).toHaveBeenCalledWith('course_removals');
  });

  it('asks nothing for a phone holding no course', async () => {
    const from = removalsTable();
    mockGetSupabase.mockReturnValue({ from } as never);
    await expect(pullCourseRemovals([])).resolves.toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });
});

describe('pullMoveNotices', () => {
  it('requires a configured server', async () => {
    mockGetSupabase.mockReturnValue(null);
    await expect(pullMoveNotices()).rejects.toThrow('no server');
  });

  it('reads every notice, however many pages they take', async () => {
    const notices = Array.from({ length: 1001 }, (_, i) => ({ kind: 'player', from_id: `p${i}`, to_id: `q${i}` }));
    const from = jest.fn(() => query({ data: notices, error: null }));
    mockGetSupabase.mockReturnValue({ from } as never);

    await expect(pullMoveNotices()).resolves.toEqual(notices);
    expect(from).toHaveBeenCalledWith('move_notices');
  });

  it('adds the table name to a failed read', async () => {
    mockGetSupabase.mockReturnValue({ from: jest.fn(() => query({ data: null, error: { message: 'down' } })) } as never);
    await expect(pullMoveNotices()).rejects.toThrow('move_notices: down');
  });
});

describe('pullSnapshot', () => {
  it('requires a configured server', async () => {
    mockGetSupabase.mockReturnValue(null);
    await expect(pullSnapshot()).rejects.toThrow('no server');
  });

  it('pulls every owned table and treats absent data as empty', async () => {
    const from = jest.fn((table: keyof Snapshot) =>
      query({
        data: table === 'groups' ? snapshotWithGroup().groups : table === 'players' ? null : [],
        error: null,
      }),
    );
    mockGetSupabase.mockReturnValue({ from } as never);

    const result = await pullSnapshot();

    expect(result.groups).toHaveLength(1);
    expect(result.players).toEqual([]);
    // One read per table, plus the empty page that ends the one table with rows.
    expect(from).toHaveBeenCalledTimes(TABLES.length + 1);
    expect(mockRequireUserId).toHaveBeenCalledTimes(1);
  });

  it('adds the table name to read failures', async () => {
    mockGetSupabase.mockReturnValue({
      from: jest.fn((table: string) => query({ data: null, error: table === 'tee_holes' ? { message: 'down' } : null })),
    } as never);
    await expect(pullSnapshot()).rejects.toThrow('tee_holes: down');
  });
});

describe('paging past the server row cap', () => {
  // Seven cells of a card against a server that hands out three rows at a time.
  const cells = Array.from({ length: 7 }, (_, hole) => ({ round_id: 'r1', player_id: 'p1', hole, strokes: 4 }));

  it('pulls every row of an owned table, however many requests it takes', async () => {
    const from = jest.fn((table: keyof Snapshot) => query({ data: table === 'scores' ? cells : [], error: null }, 3));
    mockGetSupabase.mockReturnValue({ from } as never);
    expect((await pullSnapshot()).scores).toEqual(cells);
  });

  it("pulls every row of a shared outing's tables too", async () => {
    const rows: Partial<Record<keyof Snapshot | 'outing_members', unknown[]>> = {
      outing_members: [{ outing_id: 'o1' }],
      outings: [{ id: 'o1', group_id: 'g1', course_id: 'c1' }],
      rounds: [{ id: 'r1', outing_id: 'o1' }],
      scores: cells,
    };
    const from = jest.fn((table: keyof Snapshot | 'outing_members') => query({ data: rows[table] ?? [], error: null }, 3));
    mockGetSupabase.mockReturnValue({ from } as never);
    expect((await pullSharedOutings()).scores).toEqual(cells);
  });
});

describe('pullSharedOutings', () => {
  it('requires configuration and membership', async () => {
    mockGetSupabase.mockReturnValue(null);
    await expect(pullSharedOutings()).rejects.toThrow('no server');

    mockGetSupabase.mockReturnValue({
      from: jest.fn(() => query({ error: { message: 'members failed' } })),
    } as never);
    await expect(pullSharedOutings()).rejects.toThrow('outing_members: members failed');
  });

  it('returns empty when the account has no shared outings', async () => {
    mockGetSupabase.mockReturnValue({ from: jest.fn(() => query({ data: null, error: null })) } as never);
    await expect(pullSharedOutings()).resolves.toEqual(emptySnapshot());
  });

  it('pulls the shared graph and skips queries whose foreign-key list is empty', async () => {
    const rows: Partial<Record<keyof Snapshot | 'outing_members', unknown[]>> = {
      outing_members: [{ outing_id: 'o1' }],
      outings: [{ id: 'o1', group_id: 'g1', course_id: 'c1' }],
      outing_field: [{ outing_id: 'o1', player_id: 'p1' }],
      rounds: [{ id: 'r1', outing_id: 'o1' }],
      players: [{ id: 'p1' }],
      groups: [{ id: 'g1' }],
      courses: [{ id: 'c1' }],
      tees: [{ id: 't1', course_id: 'c1' }],
      tee_holes: [{ tee_id: 't1', course_id: 'c1' }],
    };
    const from = jest.fn((table: keyof Snapshot | 'outing_members') => query({ data: rows[table] ?? [], error: null }));
    mockGetSupabase.mockReturnValue({ from } as never);

    const result = await pullSharedOutings();

    expect(result).toMatchObject({
      outings: [expect.objectContaining({ id: 'o1' })],
      rounds: [expect.objectContaining({ id: 'r1' })],
      players: [expect.objectContaining({ id: 'p1' })],
      tees: [expect.objectContaining({ id: 't1' })],
      tee_holes: [expect.objectContaining({ tee_id: 't1' })],
    });

    rows.outing_field = [];
    rows.outings = [];
    rows.rounds = [];
    from.mockClear();
    await pullSharedOutings();
    expect(from).not.toHaveBeenCalledWith('players');
    expect(from).not.toHaveBeenCalledWith('groups');
    expect(from).not.toHaveBeenCalledWith('courses');
  });

  it('pulls the courses the phone holds from the course library, with no shared day, and no hole notes with them (#378)', async () => {
    const asked: Record<string, ReturnType<typeof query>> = {};
    const from = jest.fn((table: string) => {
      asked[table] = query({ data: table === 'outing_members' ? [] : [{ id: 'c9', course_id: 'c9', tee_id: 't9' }], error: null });
      return asked[table];
    });
    mockGetSupabase.mockReturnValue({ from } as never);

    const result = await pullSharedOutings(['c9', 'c9']);

    for (const table of ['courses', 'tees', 'tee_holes', 'course_greens', 'course_features']) {
      expect(asked[table]?.in).toHaveBeenCalledWith(table === 'courses' ? 'id' : 'course_id', ['c9']);
    }
    expect(result.courses).toEqual([expect.objectContaining({ id: 'c9' })]);
    expect(from).not.toHaveBeenCalledWith('course_hole_notes');
    expect(from).not.toHaveBeenCalledWith('outings');
  });

  it("adds a shared day's course to the ones the phone holds, and its hole notes", async () => {
    const asked: Record<string, ReturnType<typeof query>> = {};
    const rows: Record<string, unknown[]> = {
      outing_members: [{ outing_id: 'o1' }],
      outings: [{ id: 'o1', group_id: 'g1', course_id: 'c1' }],
    };
    const from = jest.fn((table: string) => {
      asked[table] = query({ data: rows[table] ?? [], error: null });
      return asked[table];
    });
    mockGetSupabase.mockReturnValue({ from } as never);

    await pullSharedOutings(['c9']);

    expect(asked.courses.in).toHaveBeenCalledWith('id', ['c1', 'c9']);
    expect(asked.course_hole_notes.in).toHaveBeenCalledWith('course_id', ['c1']);
  });

  it("brings the organiser's hole notes on a shared day's course, and none of this account's own (#380)", async () => {
    const organisers = { course_id: 'c1', owner_id: 'organiser', number: 3, text: 'Blind tee shot.' };
    const rows: Record<string, unknown[]> = {
      outing_members: [{ outing_id: 'o1' }],
      outings: [{ id: 'o1', group_id: 'g1', course_id: 'c1' }],
      course_hole_notes: [{ course_id: 'c1', owner_id: 'owner-1', number: 3, text: 'Mine.' }, organisers],
    };
    mockGetSupabase.mockReturnValue({ from: jest.fn((table: string) => query({ data: rows[table] ?? [], error: null })) } as never);

    const result = await pullSharedOutings();

    expect(result.course_hole_notes).toEqual([organisers]);
  });

  it('names the shared table that failed', async () => {
    const from = jest.fn((table: string) =>
      query({
        data: table === 'outing_members' ? [{ outing_id: 'o1' }] : [],
        error: table === 'outing_field' ? { message: 'read failed' } : null,
      }),
    );
    mockGetSupabase.mockReturnValue({ from } as never);
    await expect(pullSharedOutings()).rejects.toThrow('outing_field: read failed');
  });
});

describe('pushSnapshot', () => {
  it('requires configuration and pushes parents before children', async () => {
    mockGetSupabase.mockReturnValue(null);
    await expect(pushSnapshot(emptySnapshot())).rejects.toThrow('no server');

    const writes = new Map<string, ReturnType<typeof query>>();
    const from = jest.fn((table: string) => {
      const builder = query();
      writes.set(table, builder);
      return builder;
    });
    mockGetSupabase.mockReturnValue({ from } as never);
    const local = snapshotWithGroup();
    await expect(pushSnapshot(local)).resolves.toEqual({ upserted: 1, deleted: 0 });
    expect(from).toHaveBeenCalledTimes(1);
    expect(writes.get('groups')?.upsert).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'g1', owner_id: 'owner-1' })],
      expect.any(Object),
    );
  });

  it('chunks large tables and reports table-specific write failures', async () => {
    const builders: ReturnType<typeof query>[] = [];
    mockGetSupabase.mockReturnValue({
      from: jest.fn(() => {
        const builder = query();
        builders.push(builder);
        return builder;
      }),
    } as never);
    const local = emptySnapshot();
    local.scores = Array.from({ length: 501 }, (_, index) => ({
      round_id: 'r',
      player_id: 'p',
      hole: index,
      strokes: null,
    }));
    await pushSnapshot(local);
    expect(builders).toHaveLength(2);
    expect(builders[0].upsert.mock.calls[0][0]).toHaveLength(500);
    expect(builders[1].upsert.mock.calls[0][0]).toHaveLength(1);

    const failed = query();
    failed.upsert.mockImplementation(() => {
      failed.setResult({ error: { message: 'write failed' } });
      return failed;
    });
    mockGetSupabase.mockReturnValue({ from: jest.fn(() => failed) } as never);
    await expect(pushSnapshot(snapshotWithGroup())).rejects.toThrow('groups: write failed');
  });

  it('prunes a round whole, counts deletions, and reports failures', async () => {
    const builders: ReturnType<typeof query>[] = [];
    mockGetSupabase.mockReturnValue({
      from: jest.fn(() => {
        const builder = query();
        builders.push(builder);
        return builder;
      }),
    } as never);
    const prune = Object.fromEntries(TABLES.map((table) => [table, []])) as unknown as Record<keyof Snapshot, Record<string, unknown>[]>;
    prune.groups = [{ id: 'g1' }];
    prune.rounds = [{ id: 'gone' }, { id: 'too' }];
    prune.scores = [{ round_id: 'r1', player_id: 'p1', hole: 0 }, { round_id: 'gone', player_id: 'p1', hole: 0 }];
    await expect(pushSnapshot(emptySnapshot(), { prune })).resolves.toEqual({ upserted: 0, deleted: 5 });
    // A group or round in one request, which takes its rows with it; a box on its own by its key.
    expect(builders.map((builder) => [builder.delete.mock.calls.length, builder.in.mock.calls, builder.eq.mock.calls.length])).toEqual([
      [1, [['id', ['g1']]], 0],
      [1, [['id', ['gone', 'too']]], 0],
      [1, [], 3],
    ]);

    const failed = query();
    failed.delete.mockImplementation(() => {
      failed.setResult({ error: { message: 'delete failed' } });
      return failed;
    });
    mockGetSupabase.mockReturnValue({ from: jest.fn(() => failed) } as never);
    await expect(pushSnapshot(emptySnapshot(), { prune })).rejects.toThrow('groups: delete failed');
    prune.groups = [];
    prune.rounds = [];
    await expect(pushSnapshot(emptySnapshot(), { prune })).rejects.toThrow('scores: delete failed');
  });

  it("prunes a hole note of this account's only, never the organiser's on the same hole (#380)", async () => {
    const builder = query();
    mockGetSupabase.mockReturnValue({ from: jest.fn(() => builder) } as never);
    const prune = Object.fromEntries(TABLES.map((table) => [table, []])) as unknown as Record<keyof Snapshot, Record<string, unknown>[]>;
    prune.course_hole_notes = [{ course_id: 'c1', owner_id: undefined, number: 3 }];
    await pushSnapshot(emptySnapshot(), { prune });
    expect(builder.eq.mock.calls).toEqual([
      ['course_id', 'c1'],
      ['owner_id', 'owner-1'],
      ['number', 3],
    ]);
  });

  it("sends this account's hole notes under its own account", async () => {
    const builder = query();
    mockGetSupabase.mockReturnValue({ from: jest.fn(() => builder) } as never);
    const local = emptySnapshot();
    local.course_hole_notes.push({ course_id: 'c1', number: 3, text: 'Mine.' });
    await pushSnapshot(local);
    expect(builder.upsert).toHaveBeenCalledWith([{ course_id: 'c1', number: 3, text: 'Mine.', owner_id: 'owner-1' }], {
      onConflict: 'course_id,owner_id,number',
    });
  });
});

/** p1's place in a round, as a row. */
const playing = (round_id: string) => ({ round_id, player_id: 'p1', tee_order: 0, pops: 0, tee_id: null });
/** A 4 on the first. */
const typed = (round_id: string) => ({ round_id, player_id: 'p1', hole: 0, strokes: 4, picked_up: false });
const press = { id: 'press', round_id: 'mine', segment: 'front', side: 'a', start_hole: 3, created_at: 1 } as never as Snapshot['presses'][number];

/** What `owner-1`'s phone kept of its last sync. */
const last = (has: Snapshot) => ({ account: 'owner-1', has });

describe('reconcile', () => {
  function reconciliationClient(remote: Snapshot) {
    return {
      from: jest.fn((table: keyof Snapshot) => query({ data: remote[table], error: null })),
    };
  }

  it('does nothing when both sides are empty', async () => {
    mockGetSupabase.mockReturnValue(reconciliationClient(emptySnapshot()) as never);
    await expect(reconcile(emptySnapshot())).resolves.toEqual({ status: 'nothing-to-do', shared: emptySnapshot(), account: 'owner-1' });
  });

  it('adopts a non-empty remote on an empty phone', async () => {
    const remote = snapshotWithGroup();
    mockGetSupabase.mockReturnValue(reconciliationClient(remote) as never);
    await expect(reconcile(emptySnapshot())).resolves.toMatchObject({ status: 'adopted-remote', rows: 1, snapshot: remote });
  });

  it('sends nothing the account has already, and prunes what this phone deleted since it last synced', async () => {
    const remote = snapshotWithGroup();
    remote.groups.push({ ...remote.groups[0], id: 'remove-me' });
    const local = snapshotWithGroup();
    // A column the phone doesn't have, as the server's stamps are, is no difference.
    (remote.groups[0] as unknown as Record<string, unknown>).updated_at = '2026-12-01T00:00:00+00:00';
    const fake = reconciliationClient(remote);
    mockGetSupabase.mockReturnValue(fake as never);
    await expect(reconcile(local, null, last(remote))).resolves.toEqual({ status: 'pushed', account: 'owner-1', upserted: 0, deleted: 1, own: local, phone: local, shared: emptySnapshot() });
  });

  it('writes a round changed on both sides with none of the columns only the server has', async () => {
    const round = { id: 'r1', group_id: 'g1', course_id: 'c1', status: 'active', started_at: 1, completed_at: null };
    const holding = (row: object) => {
      const snapshot = snapshotWithGroup();
      snapshot.rounds.push(row as Snapshot['rounds'][number]);
      return snapshot;
    };
    const fake = reconciliationClient(holding({ ...round, started_at: 2, updated_at: '2026-12-01T00:00:00+00:00', owner_id: 'owner-1' }));
    mockGetSupabase.mockReturnValue(fake as never);

    await reconcile(holding({ ...round, status: 'completed', completed_at: 5 }), null, last(holding(round)));

    const sent = fake.from.mock.results.flatMap(({ value }, call) => (fake.from.mock.calls[call][0] === 'rounds' ? value.upsert.mock.calls.flatMap(([rows]: [Record<string, unknown>[]]) => rows) : []));
    expect(sent).toEqual([expect.objectContaining({ id: 'r1', status: 'completed', started_at: 2 })]);
    expect(Object.keys(sent[0])).not.toEqual(expect.arrayContaining(['updated_at']));
  });

  it.each([
    ['no record of a sync', null],
    ["another account's record", { account: 'owner-2', has: snapshotWithGroup() }],
  ])('deletes nothing with %s, and brings what the phone lacks', async (_name, record) => {
    const remote = snapshotWithGroup();
    remote.groups.push({ ...remote.groups[0], id: 'from-another-phone' });
    mockGetSupabase.mockReturnValue(reconciliationClient(remote) as never);
    const outcome = await reconcile(snapshotWithGroup(), null, record);
    expect(outcome).toMatchObject({ status: 'pushed', deleted: 0, phone: { groups: [{ id: 'g1' }, { id: 'from-another-phone' }] } });
  });

  it('takes the server’s copy of its own course on a newer version before it pushes, so an approval stays (#381)', async () => {
    const course = { id: 'c1', name: 'Old name', created_at: 1, lat: null, lng: null, version: 1 };
    const tee = { id: 't1', course_id: 'c1', name: 'Blue', slope: 120, rating: null, sort_order: 0 };
    const local = snapshotWithGroup();
    local.courses.push(course);
    local.tees.push(tee);
    const remote = snapshotWithGroup();
    // As the server sends them, each with its creator: this account.
    remote.courses.push({ ...course, name: 'Approved name', version: 2, owner_id: 'owner-1' });
    remote.tees.push({ ...tee, slope: 131, owner_id: 'owner-1' } as typeof tee);
    remote.course_versions.push({ course_id: 'c1', version: 1, tees: [], owner_id: 'owner-1' } as Snapshot['course_versions'][number]);
    const fake = reconciliationClient(remote);
    mockGetSupabase.mockReturnValue(fake as never);

    const outcome = await reconcile(local);

    if (outcome.status !== 'pushed') throw new Error(outcome.status);
    expect(outcome.phone.courses.map((c) => c.version)).toEqual([2]);
    expect(outcome.own.courses).toEqual([expect.objectContaining({ name: 'Approved name', version: 2 })]);
    expect(outcome.own.tees).toEqual([expect.objectContaining({ slope: 131 })]);
    expect(outcome.own.course_versions).toHaveLength(1);
    // What went up is the server's copy, not the phone's older one.
    const pushed = fake.from.mock.results
      .map((r) => r.value as ReturnType<typeof query>)
      .flatMap((q) => q.upsert.mock.calls.map(([rows]) => rows as Record<string, unknown>[]))
      .flat();
    expect(pushed.some((row) => row.name === 'Old name')).toBe(false);
  });

  it("keeps a hole note typed since the last push when it takes the server's newer copy of the course (#380)", async () => {
    const course = { id: 'c1', name: 'Old name', created_at: 1, lat: null, lng: null, version: 1 };
    const note = { course_id: 'c1', number: 2, text: 'Typed since.' };
    const local = snapshotWithGroup();
    local.courses.push(course);
    local.course_hole_notes.push(note);
    const remote = snapshotWithGroup();
    remote.courses.push({ ...course, name: 'Approved name', version: 2, owner_id: 'owner-1' });
    mockGetSupabase.mockReturnValue(reconciliationClient(remote) as never);

    const outcome = await reconcile(local);

    if (outcome.status !== 'pushed') throw new Error(outcome.status);
    expect(outcome.own.courses[0].version).toBe(2);
    expect(outcome.own.course_hole_notes).toEqual([note]);
  });

  it('keeps its own copy of its own course when the server has it on the same version, and pushes it (#381)', async () => {
    const course = { id: 'c1', name: 'Renamed on this phone', created_at: 1, lat: null, lng: null, version: 2 };
    const local = snapshotWithGroup();
    local.courses.push(course);
    const remote = snapshotWithGroup();
    remote.courses.push({ ...course, name: 'Older name', owner_id: 'owner-1' });
    const fake = reconciliationClient(remote);
    mockGetSupabase.mockReturnValue(fake as never);

    const outcome = await reconcile(local);

    if (outcome.status !== 'pushed') throw new Error(outcome.status);
    expect(outcome.own.courses).toEqual([course]);
    const pushed = fake.from.mock.results
      .map((r) => r.value as ReturnType<typeof query>)
      .flatMap((q) => q.upsert.mock.calls.map(([rows]) => rows as Record<string, unknown>[]))
      .flat();
    expect(pushed.some((row) => row.name === 'Renamed on this phone')).toBe(true);
  });

  it("pulls this account's own courses with no creator on them: absent means its own (#381)", async () => {
    const remote = emptySnapshot();
    remote.courses.push({ id: 'c1', name: 'Mine', created_at: 1, lat: null, lng: null, owner_id: 'owner-1' });
    mockGetSupabase.mockReturnValue(reconciliationClient(remote) as never);
    const pulled = await pullSnapshot();
    expect(pulled.courses).toEqual([{ id: 'c1', name: 'Mine', created_at: 1, lat: null, lng: null }]);
    // The rows as read are left as they were.
    expect(remote.courses[0].owner_id).toBe('owner-1');
  });

  it("pulls this account's own hole notes with no author on them: absent means its own (#380)", async () => {
    const remote = emptySnapshot();
    remote.course_hole_notes.push({ course_id: 'c1', owner_id: 'owner-1', number: 3, text: 'Mine.' });
    mockGetSupabase.mockReturnValue(reconciliationClient(remote) as never);
    const pulled = await pullSnapshot();
    expect(pulled.course_hole_notes).toEqual([{ course_id: 'c1', number: 3, text: 'Mine.' }]);
    expect(remote.course_hole_notes[0].owner_id).toBe('owner-1');
  });

  it("pulls this account's own rounds with no organiser on them: absent means its own (#379)", async () => {
    const remote = emptySnapshot();
    const round = { id: 'r1', group_id: 'g1', course_id: 'c1', outing_id: null, name: 'Mine', tee_time: null, status: 'active' as const, tee_id: null, started_at: 1, completed_at: null };
    remote.rounds.push({ ...round, owner_id: 'owner-1' });
    mockGetSupabase.mockReturnValue(reconciliationClient(remote) as never);
    const pulled = await pullSnapshot();
    expect(pulled.rounds).toEqual([round]);
    expect(fromRows(pulled).rounds[0]).not.toHaveProperty('organiser');
    expect(remote.rounds[0].owner_id).toBe('owner-1');
  });

  it("knows a shared day's rows before pushing: sends the guest's card edit, and none of the organiser's day", async () => {
    // Ann's day, as the shared pull returns it, with owners.
    const ann = 'owner-ann';
    const tables: Partial<Record<keyof Snapshot | 'outing_members', Record<string, unknown>[]>> = {
      outing_members: [{ outing_id: 'o1' }],
      outings: [{ id: 'o1', group_id: 'g9', course_id: 'c9', owner_id: ann }],
      groups: [{ id: 'g9', name: 'Ann', owner_id: ann }],
      rounds: [{ id: 'r1', outing_id: 'o1', owner_id: ann }],
      scores: [
        { round_id: 'r1', player_id: 'p1', hole: 0, strokes: null, picked_up: false, owner_id: ann },
        { round_id: 'r1', player_id: 'p1', hole: 1, strokes: 4, picked_up: false, owner_id: ann },
      ],
    };
    const writes = new Map<string, ReturnType<typeof query>>();
    mockGetSupabase.mockReturnValue({
      from: jest.fn((table: keyof Snapshot | 'outing_members') => {
        const builder = query({ data: tables[table] ?? [], error: null });
        // The guest's own pull asks for its own rows, and Ann's day is none of them.
        builder.eq.mockImplementation((column: string, value: unknown) => {
          if (column === 'owner_id' && value !== ann) builder.setResult({ data: [], error: null });
          return builder;
        });
        // Pushes follow pulls, so a table's last builder is the one that wrote, if any did.
        writes.set(table, builder);
        return builder;
      }),
    } as never);

    // The guest's phone: its own group, Ann's day merged in, and one cell typed on her card.
    const local = snapshotWithGroup();
    local.outings.push({ id: 'o1', group_id: 'g9', course_id: 'c9' } as never);
    local.groups.push({ id: 'g9', name: 'Ann' } as never);
    local.rounds.push({ id: 'r1', outing_id: 'o1' } as never);
    local.scores.push(
      { round_id: 'r1', player_id: 'p1', hole: 0, strokes: 5, picked_up: false },
      { round_id: 'r1', player_id: 'p1', hole: 1, strokes: 4, picked_up: false },
    );

    const outcome = await reconcile(local);
    expect(outcome).toMatchObject({ status: 'pushed', upserted: 2 });
    expect(writes.get('groups')?.upsert).toHaveBeenCalledWith([expect.objectContaining({ id: 'g1', owner_id: 'owner-1' })], expect.any(Object));
    expect(writes.get('groups')?.upsert).toHaveBeenCalledTimes(1);
    expect(writes.get('outings')?.upsert).not.toHaveBeenCalled();
    expect(writes.get('rounds')?.upsert).not.toHaveBeenCalled();
    // The changed cell, with no owner: it stays Ann's. The unchanged one isn't sent.
    expect(writes.get('scores')?.upsert).toHaveBeenCalledWith(
      [{ round_id: 'r1', player_id: 'p1', hole: 0, strokes: 5, picked_up: false }],
      expect.any(Object),
    );
    expect(outcome.status === 'pushed' && outcome.own.groups.map((g) => g.id)).toEqual(['g1']);
    // Her day isn't this account's, and stays on the phone.
    expect(outcome.status === 'pushed' && outcome.phone.rounds.map((r) => r.id)).toEqual(['r1']);
  });

  /** A server holding these rows, filtering reads as the real one does. Returns every query made of it. */
  function serverHolding(tables: Partial<Record<keyof Snapshot | 'outing_members', Record<string, unknown>[]>>) {
    const builders: { table: string; builder: ReturnType<typeof query> }[] = [];
    mockGetSupabase.mockReturnValue({
      from: jest.fn((table: keyof Snapshot | 'outing_members') => {
        const builder = query({ data: tables[table] ?? [], error: null });
        builder.eq.mockImplementation((column: string, value: unknown) => {
          if (column === 'owner_id') builder.setResult({ data: (tables[table] ?? []).filter((row) => row.owner_id === value), error: null });
          return builder;
        });
        builder.in.mockImplementation((column: string, values: unknown[]) => {
          builder.setResult({ data: (tables[table] ?? []).filter((row) => values.includes(row[column])), error: null });
          return builder;
        });
        builders.push({ table, builder });
        return builder;
      }),
    } as never);
    return builders;
  }

  it("doesn't send a blank box over a score on its own shared round, and believes the server has the blank", async () => {
    const me = 'owner-1';
    const cell = (round_id: string, hole: number, strokes: number | null, picked_up = false) => ({ round_id, player_id: 'p1', hole, strokes, picked_up });
    const builders = serverHolding({
      outing_members: [{ outing_id: 'o1' }],
      outings: [{ id: 'o1', group_id: 'g1', course_id: 'c1', owner_id: me }],
      rounds: [
        { id: 'mine', outing_id: 'o1', owner_id: me },
        { id: 'solo', outing_id: null, owner_id: me },
      ],
      scores: [
        { ...cell('mine', 0, 5), owner_id: me },
        { ...cell('mine', 1, null, true), owner_id: me },
        { ...cell('mine', 2, null), owner_id: me },
        { ...cell('mine', 3, 5), owner_id: me },
        { ...cell('solo', 0, 5), owner_id: me },
      ],
      round_players: [playing('mine'), playing('solo')].map((row) => ({ ...row, owner_id: me })),
    });
    const local = emptySnapshot();
    local.groups.push({ id: 'g1' } as never);
    local.outings.push({ id: 'o1', group_id: 'g1', course_id: 'c1' } as never);
    local.rounds.push({ id: 'mine', outing_id: 'o1' } as never, { id: 'solo', outing_id: null } as never);
    local.round_players.push(playing('mine'), playing('solo'));
    // Only the round nobody shares was on the phone, with its 5, when it last synced.
    const record = { ...emptySnapshot(), rounds: [{ id: 'solo', outing_id: null } as never], round_players: [playing('solo')], scores: [cell('solo', 0, 5)] };
    local.scores.push(cell('mine', 0, null), cell('mine', 1, null), cell('mine', 2, null), cell('mine', 3, 4), cell('solo', 0, null));

    const outcome = await reconcile(local, null, last(record));

    const sent = builders.filter(({ table, builder }) => table === 'scores' && builder.upsert.mock.calls.length > 0);
    // A typed score over a score, and a score cleared on a round nobody shares.
    expect(sent[0].builder.upsert.mock.calls[0][0]).toEqual([
      { ...cell('mine', 3, 4), owner_id: me },
      { ...cell('solo', 0, null), owner_id: me },
    ]);
    expect(outcome.status === 'pushed' && outcome.own.scores).toEqual(local.scores);
  });

  describe('a phone behind on a shared card', () => {
    const me = 'owner-1';
    const ben = 'owner-ben';
    const cell = (hole: number, strokes: number | null) => ({ round_id: 'hers', player_id: 'p1', hole, strokes, picked_up: false });
    const sandie = { round_id: 'hers', hole: 0, player_id: 'p1', kind: 'sandie' } as never;
    const seenOf = (scores: ReturnType<typeof cell>[], junk: never[] = []) => seenIn({ ...emptySnapshot(), scores, junk });

    /** One account's phone at first contact, on a card Ann owns. Returns what went up, by table. */
    const firstContact = async (
      server: { scores?: ReturnType<typeof cell>[]; junk?: never[]; owner?: string },
      phone: { scores?: ReturnType<typeof cell>[]; junk?: never[] },
      seen: SeenCells | null = null,
    ) => {
      const owner = server.owner ?? ben;
      const builders = serverHolding({
        outing_members: [{ outing_id: 'o1' }],
        outings: [{ id: 'o1', group_id: 'g1', course_id: 'c1', owner_id: 'owner-ann' }],
        rounds: [{ id: 'hers', outing_id: 'o1', owner_id: 'owner-ann' }],
        scores: (server.scores ?? []).map((row) => ({ ...row, owner_id: owner })),
        junk: ((server.junk ?? []) as Record<string, unknown>[]).map((row) => ({ ...row, owner_id: owner })),
      });
      const local = emptySnapshot();
      local.outings.push({ id: 'o1', group_id: 'g1', course_id: 'c1' } as never);
      local.rounds.push({ id: 'hers', outing_id: 'o1' } as never);
      local.scores.push(...(phone.scores ?? []));
      local.junk.push(...(phone.junk ?? []));
      const outcome = await reconcile(local, seen);
      const sent = (table: keyof Snapshot, from = 0) =>
        builders.slice(from).filter((b) => b.table === table).flatMap(({ builder }) => builder.upsert.mock.calls.flatMap((call) => call[0]));
      return { outcome, local, builders, sent };
    };

    it("doesn't send a blank box over a score someone else typed, even with no record of what it saw", async () => {
      const { sent } = await firstContact({ scores: [cell(0, 5)] }, { scores: [cell(0, null)] });
      expect(sent('scores')).toEqual([]);
    });

    it("doesn't send an old score over a newer one", async () => {
      const { sent } = await firstContact({ scores: [cell(0, 5)] }, { scores: [cell(0, 4)] }, seenOf([cell(0, 4)]));
      expect(sent('scores')).toEqual([]);
    });

    it("doesn't send a score its own account corrected on another phone", async () => {
      const { sent } = await firstContact({ scores: [cell(0, 5)], owner: me }, { scores: [cell(0, 4)] }, seenOf([cell(0, 4)]));
      expect(sent('scores')).toEqual([]);
    });

    it("doesn't send an old score over a newer one on its own round either", async () => {
      const builders = serverHolding({
        outing_members: [{ outing_id: 'o1' }],
        outings: [{ id: 'o1', group_id: 'g1', course_id: 'c1', owner_id: me }],
        rounds: [{ id: 'hers', outing_id: 'o1', owner_id: me }],
        scores: [{ ...cell(0, 5), owner_id: me }],
        round_players: [{ ...playing('hers'), owner_id: me }],
      });
      const local = emptySnapshot();
      local.outings.push({ id: 'o1', group_id: 'g1', course_id: 'c1' } as never);
      local.rounds.push({ id: 'hers', outing_id: 'o1' } as never);
      local.round_players.push(playing('hers'));
      local.scores.push(cell(0, 4));
      const outcome = await reconcile(local, seenOf([cell(0, 4)]));
      expect(builders.filter((b) => b.table === 'scores').flatMap(({ builder }) => builder.upsert.mock.calls)).toEqual([]);
      expect(outcome.status === 'pushed' && outcome.own.scores).toEqual(local.scores);
    });

    it('still sends what this phone changed while it was away, a cleared box too', async () => {
      const { sent } = await firstContact(
        { scores: [cell(0, 5), cell(1, 5), cell(2, null)] },
        { scores: [cell(0, 6), cell(1, null), cell(2, 3)] },
        seenOf([cell(0, 5), cell(1, 5), cell(2, null)]),
      );
      expect(sent('scores')).toEqual([cell(0, 6), cell(1, null), cell(2, 3)]);
    });

    it('sends a typed score when it has no record of what it saw', async () => {
      const { sent } = await firstContact({ scores: [cell(0, 5), cell(1, null)] }, { scores: [cell(0, 4), cell(1, 3)] });
      expect(sent('scores')).toEqual([cell(0, 4), cell(1, 3)]);
    });

    it("doesn't bring back a junk claim someone removed, but sends one this phone added", async () => {
      const removed = await firstContact({}, { junk: [sandie] }, seenOf([], [sandie]));
      expect(removed.sent('junk')).toEqual([]);
      const added = await firstContact({}, { junk: [sandie] }, seenOf([]));
      expect(added.sent('junk')).toEqual([expect.objectContaining({ kind: 'sandie' })]);
    });

    it('removes a junk claim this phone saw and cleared on its own round, but not one it never saw', async () => {
      const claim = { round_id: 'hers', hole: 0, player_id: 'p1', kind: 'sandie' };
      const firstContactOnOwnRound = async (seen: SeenCells) => {
        const builders = serverHolding({
          outing_members: [{ outing_id: 'o1' }],
          outings: [{ id: 'o1', group_id: 'g1', course_id: 'c1', owner_id: me }],
          rounds: [{ id: 'hers', outing_id: 'o1', owner_id: me }],
          junk: [{ ...claim, owner_id: me }],
          round_players: [{ ...playing('hers'), owner_id: me }],
        });
        const local = emptySnapshot();
        local.outings.push({ id: 'o1', group_id: 'g1', course_id: 'c1' } as never);
        local.rounds.push({ id: 'hers', outing_id: 'o1' } as never);
        local.round_players.push(playing('hers'));
        await reconcile(local, seen);
        return builders.filter((b) => b.table === 'junk').flatMap(({ builder }) => builder.delete.mock.calls).length;
      };
      expect(await firstContactOnOwnRound(seenOf([], [claim as never]))).toBe(1);
      expect(await firstContactOnOwnRound(seenOf([]))).toBe(0);
    });

    it('holds a cell back from the push after first contact too, and sends it once it changes', async () => {
      const { outcome, local, builders, sent } = await firstContact({ scores: [cell(0, 5)] }, { scores: [cell(0, 4)] }, seenOf([cell(0, 4)]));
      if (outcome.status !== 'pushed') throw new Error('expected a push');
      let from = builders.length;
      await pushChanges(local, outcome.own, outcome.shared);
      expect(sent('scores', from)).toEqual([]);

      from = builders.length;
      const edited = { ...local, scores: [cell(0, 3)] };
      await pushChanges(edited, outcome.own, outcome.shared);
      expect(sent('scores', from)).toEqual([cell(0, 3)]);
    });
  });

  it.each([
    ['prunes only what this phone had when it last synced on a shared card, and not a cell it may not have seen', true, 3],
    ['prunes nothing with no record of a sync, a cell this account typed on another phone included', false, 0],
  ])('%s', async (_name, synced, gone) => {
    const me = 'owner-1';
    const builders = serverHolding({
      outing_members: [{ outing_id: 'o1' }, { outing_id: 'o2' }],
      outings: [
        { id: 'o1', group_id: 'g1', course_id: 'c1', owner_id: me },
        { id: 'o2', group_id: 'g2', course_id: 'c2', owner_id: 'owner-ann' },
      ],
      rounds: [
        { id: 'mine', outing_id: 'o1', owner_id: me },
        { id: 'hers', outing_id: 'o2', owner_id: 'owner-ann' },
        { id: 'solo', outing_id: null, owner_id: me },
      ],
      scores: [
        { ...typed('mine'), owner_id: me },
        { ...typed('hers'), owner_id: me },
        { ...typed('solo'), owner_id: me },
        // On a round neither pull has, such as one from an outing since left.
        { ...typed('left'), owner_id: me },
      ],
      round_players: [playing('mine'), playing('solo')].map((row) => ({ ...row, owner_id: me })),
      junk: [{ round_id: 'mine', hole: 0, player_id: 'p1', kind: 'sandie', owner_id: me }],
      presses: [{ ...press, owner_id: me }],
    });
    const local = emptySnapshot();
    local.groups.push({ id: 'g1' } as never);
    local.outings.push({ id: 'o1', group_id: 'g1', course_id: 'c1' } as never);
    local.rounds.push({ id: 'mine', outing_id: 'o1' } as never, { id: 'solo', outing_id: null } as never);
    local.round_players.push(playing('mine'), playing('solo'));
    const record = { ...local, scores: [typed('hers'), typed('solo')], presses: [press] };
    // With no record a round's set-up is this phone's, whole, so the press is only in question with one.
    if (!synced) local.presses.push(press);

    const outcome = await reconcile(local, null, synced ? last(record) : null);

    const deleted = (name: string) =>
      builders
        .filter(({ table, builder }) => table === name && builder.delete.mock.calls.length > 0)
        .map(({ builder }) => Object.fromEntries(builder.eq.mock.calls));
    // Their own cell on her card, and a cell cleared on a round nobody shares: both still go.
    expect(deleted('scores')).toEqual(
      synced
        ? [
            { round_id: 'hers', player_id: 'p1', hole: 0 },
            { round_id: 'solo', player_id: 'p1', hole: 0 },
          ]
        : [],
    );
    expect(deleted('junk')).toEqual([]);
    // Only a cell is kept: a press withdrawn from a shared round still goes.
    expect(deleted('presses')).toEqual(synced ? [{ id: 'press' }] : []);
    expect(outcome).toMatchObject({ status: 'pushed', deleted: gone });
  });
});

describe('reconcile, the bag', () => {
  const club = (id: string, position = 0) => ({ id, name: '7 iron', carry_yards: 150, position });

  /** The account as the server holds it, and every write and delete the phone sends. */
  function recording(remote: Snapshot) {
    const writes: { table: string; rows: Record<string, unknown>[] }[] = [];
    const deletes: string[] = [];
    mockGetSupabase.mockReturnValue({
      from: jest.fn((table: keyof Snapshot) => {
        const builder = query({ data: remote[table], error: null });
        builder.upsert.mockImplementation((rows: Record<string, unknown>[]) => {
          writes.push({ table, rows });
          return builder;
        });
        builder.delete.mockImplementation(() => {
          deletes.push(table);
          return builder;
        });
        return builder;
      }),
    } as never);
    return { writes, deletes };
  }

  it('keeps clubs typed on a fresh install that adopts a season with no bag', async () => {
    const remote = snapshotWithGroup();
    const local = { ...emptySnapshot(), clubs: [club('k1')] };
    const { writes, deletes } = recording(remote);
    const outcome = await reconcile(local);
    expect(writes).toEqual([{ table: 'clubs', rows: [{ ...club('k1'), owner_id: 'owner-1' }] }]);
    expect(deletes).toEqual([]);
    expect(outcome).toMatchObject({ status: 'adopted-remote', rows: 2, snapshot: { groups: remote.groups, clubs: [club('k1')] } });
  });

  it("takes the account's bag on a fresh install, over any typed on it", async () => {
    const remote = { ...snapshotWithGroup(), clubs: [club('k9')] };
    const { writes } = recording(remote);
    await expect(reconcile({ ...emptySnapshot(), clubs: [club('k1')] })).resolves.toMatchObject({ status: 'adopted-remote', snapshot: remote });
    expect(writes).toEqual([]);
  });

  it('takes a bag when the account holds nothing else', async () => {
    const remote = { ...emptySnapshot(), clubs: [club('k9')] };
    recording(remote);
    await expect(reconcile(emptySnapshot())).resolves.toMatchObject({ status: 'adopted-remote', rows: 1, snapshot: remote });
  });

  it("takes the account's bag on a phone with a season and no clubs, rather than deleting it", async () => {
    const remote = { ...snapshotWithGroup(), clubs: [club('k9')] };
    const { deletes } = recording(remote);
    const outcome = await reconcile(snapshotWithGroup());
    expect(deletes).toEqual([]);
    expect(outcome).toMatchObject({ status: 'pushed', deleted: 0, own: { clubs: remote.clubs }, phone: { clubs: remote.clubs } });
  });

  it("keeps a phone's own clubs beside the account's, and sends a bag with no season", async () => {
    const remote = { ...snapshotWithGroup(), clubs: [club('k9')] };
    const { deletes } = recording(remote);
    const outcome = await reconcile({ ...snapshotWithGroup(), clubs: [club('k1')] });
    expect(deletes).toEqual([]);
    expect(outcome).toMatchObject({ status: 'pushed', deleted: 0, phone: { clubs: [club('k9'), club('k1', 1)] } });

    const { writes } = recording(emptySnapshot());
    await expect(reconcile({ ...emptySnapshot(), clubs: [club('k1')] })).resolves.toMatchObject({ status: 'pushed' });
    expect(writes).toEqual([{ table: 'clubs', rows: [{ ...club('k1'), owner_id: 'owner-1' }] }]);
  });

  const settings = (usual_score: '70s' | '90s') => [{ id: 'bag' as const, usual_score }];

  it('keeps a usual score set on a fresh install that adopts a season without one', async () => {
    const remote = snapshotWithGroup();
    const { writes } = recording(remote);
    const outcome = await reconcile({ ...emptySnapshot(), bag_settings: settings('70s') });
    expect(writes).toEqual([{ table: 'bag_settings', rows: [{ id: 'bag', usual_score: '70s', owner_id: 'owner-1' }] }]);
    expect(outcome).toMatchObject({ status: 'adopted-remote', snapshot: { groups: remote.groups, bag_settings: settings('70s') } });
  });

  it("takes the account's usual score on a phone with a season and none, rather than deleting it", async () => {
    const remote = { ...snapshotWithGroup(), bag_settings: settings('90s') };
    const { deletes } = recording(remote);
    const outcome = await reconcile(snapshotWithGroup());
    expect(deletes).toEqual([]);
    expect(outcome).toMatchObject({ status: 'pushed', deleted: 0, phone: { bag_settings: settings('90s') } });
  });

  it('has nothing to do only when the phone has no usual score either', async () => {
    recording(emptySnapshot());
    await expect(reconcile({ ...emptySnapshot(), bag_settings: settings('70s') })).resolves.toMatchObject({ status: 'pushed' });
  });

  const mark = (id: string): Snapshot['marks'][number] => ({
    id,
    round_id: 'r1',
    hole: 1,
    lat: 45.5,
    lng: -122.6,
    accuracy_m: 5,
    marked_at: 1_700_000_000_000,
    kind: 'full',
    club_id: 'k1',
  });

  it("brings the account's marks to a fresh install with its season", async () => {
    const remote = { ...snapshotWithGroup(), marks: [mark('m9')] };
    const { writes } = recording(remote);
    await expect(reconcile(emptySnapshot())).resolves.toMatchObject({ status: 'adopted-remote', snapshot: { marks: [mark('m9')] } });
    expect(writes).toEqual([]);
  });

  it("takes the account's marks on a phone with a season and none, rather than deleting them", async () => {
    const remote = { ...snapshotWithGroup(), marks: [mark('m9')] };
    const { deletes } = recording(remote);
    const outcome = await reconcile(snapshotWithGroup());
    expect(deletes).toEqual([]);
    expect(outcome).toMatchObject({ status: 'pushed', deleted: 0, own: { marks: [mark('m9')] }, phone: { marks: [mark('m9')] } });
  });

  it("keeps a phone's own marks beside the account's", async () => {
    const remote = { ...snapshotWithGroup(), marks: [mark('m9')] };
    const { writes, deletes } = recording(remote);
    const outcome = await reconcile({ ...snapshotWithGroup(), marks: [mark('m1')] });
    expect(deletes).toEqual([]);
    expect(writes).toContainEqual({ table: 'marks', rows: [{ ...mark('m1'), owner_id: 'owner-1' }] });
    expect(outcome).toMatchObject({ status: 'pushed', deleted: 0, phone: { marks: [mark('m1'), mark('m9')] } });
  });
});

describe('pushChanges', () => {
  it('sends what changed since the last push, prunes what went, and returns the own rows whole', async () => {
    const writes: { table: string; rows: unknown }[] = [];
    const deletes: string[] = [];
    mockGetSupabase.mockReturnValue({
      from: jest.fn((table: string) => {
        const builder = query();
        builder.upsert.mockImplementation((rows: unknown) => {
          writes.push({ table, rows });
          return builder;
        });
        builder.delete.mockImplementation(() => {
          deletes.push(table);
          return builder;
        });
        return builder;
      }),
    } as never);
    const server = snapshotWithGroup();
    server.groups.push({ ...server.groups[0], id: 'gone' });
    const local = snapshotWithGroup();
    local.groups.push({ ...local.groups[0], id: 'new' });

    const own = await pushChanges(local, server, emptySnapshot());
    expect(writes).toEqual([{ table: 'groups', rows: [expect.objectContaining({ id: 'new', owner_id: 'owner-1' })] }]);
    expect(deletes).toEqual(['groups']);
    expect(own).toEqual(local);
  });
});
