import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { buildDemoDataset } from '../../demo/seed';
import { makeTestCourse } from '../../domain/__tests__/helpers';
import { changesAnything, mergeShared } from '../merge-shared';
import type { MoveNotice } from '../move-notices';
import { pullCourseRemovals, pullLibraryCourses, pullMoveNotices, pullSharedOutings, pushChanges, reconcile } from '../remote';
import { emptySnapshot, toRows, type Documents, type Snapshot } from '../rows';
import type { LastSynced } from '../last-synced';
import { useDataSync } from '../useDataSync';
import { accountGone } from '../supabase';
import type { SeenCells } from '../rows';

jest.mock('../remote', () => ({
  pullCourseRemovals: jest.fn(),
  pullLibraryCourses: jest.fn(),
  pullMoveNotices: jest.fn(),
  pullSharedOutings: jest.fn(),
  pushChanges: jest.fn(),
  reconcile: jest.fn(),
}));
jest.mock('../merge-shared', () => ({ changesAnything: jest.fn(), mergeShared: jest.fn() }));
jest.mock('../supabase', () => ({ accountGone: jest.fn() }));

const mockReconcile = reconcile as jest.MockedFunction<typeof reconcile>;
const mockPush = pushChanges as jest.MockedFunction<typeof pushChanges>;
const mockPullShared = pullSharedOutings as jest.MockedFunction<typeof pullSharedOutings>;
const mockPullNotices = pullMoveNotices as jest.MockedFunction<typeof pullMoveNotices>;
const mockPullRemovals = pullCourseRemovals as jest.MockedFunction<typeof pullCourseRemovals>;
const mockPullLibrary = pullLibraryCourses as jest.MockedFunction<typeof pullLibraryCourses>;
const mockMergeShared = mergeShared as jest.MockedFunction<typeof mergeShared>;
const mockChangesAnything = changesAnything as jest.MockedFunction<typeof changesAnything>;
const mockAccountGone = accountGone as jest.MockedFunction<typeof accountGone>;

const seeded = buildDemoDataset(1_750_000_000_000);
const documents = {
  groups: seeded.groups,
  courses: seeded.courses,
  rounds: seeded.rounds,
  outings: seeded.outings,
  clubs: seeded.clubs,
  marks: [],
};

/** The bag with a carry changed: an edit that deletes nothing. */
const rebagged = documents.clubs.map((club, i) => (i === 0 ? { ...club, carry: 1 } : club));

function options(enabled = true) {
  return {
    enabled,
    documents,
    onSynced: jest.fn(),
    onSharedData: jest.fn(),
    onMoveNotices: jest.fn(),
    onCourseRemovals: jest.fn(),
    seen: null as SeenCells | null,
    onSeen: jest.fn(),
  };
}

type SyncOptions = ReturnType<typeof options>;

/** The hook as the store runs it: each record it hands over comes back with the next render. */
function useSync(input: SyncOptions) {
  const [lastSynced, setLastSynced] = useState<LastSynced | null>(null);
  const onSynced = (record: LastSynced, change?: (now: Documents) => Documents) => {
    setLastSynced(record);
    input.onSynced(record, change);
  };
  return useDataSync({ ...input, lastSynced, onSynced });
}

const ACCOUNT = { account: 'ann' };

/** A first contact that left the account with `own`, and the phone to hold `phone`. */
const pushed = (own: Snapshot, phone = own, shared = emptySnapshot()) => ({ status: 'pushed' as const, ...ACCOUNT, upserted: 1, deleted: 0, own, phone, shared });

/** What first contact left the phone holding, had it held `now` by then. */
const leftWith = (input: SyncOptions, now: Documents = documents): Documents => input.onSynced.mock.calls[0][1](now);

async function advancePush() {
  await act(async () => {
    jest.advanceTimersByTime(2500);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockReconcile.mockResolvedValue({ status: 'nothing-to-do', ...ACCOUNT, shared: emptySnapshot() });
  mockPush.mockImplementation(async (local) => local);
  mockPullShared.mockResolvedValue(emptySnapshot());
  mockPullNotices.mockResolvedValue([]);
  mockPullRemovals.mockResolvedValue([]);
  mockPullLibrary.mockResolvedValue(emptySnapshot());
  mockMergeShared.mockImplementation((local) => local);
  mockChangesAnything.mockReturnValue(false);
  mockAccountGone.mockResolvedValue(false);
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

it('still merges when first contact outlasts the push timer, on a slow connection', async () => {
  let finish!: (outcome: Awaited<ReturnType<typeof reconcile>>) => void;
  mockReconcile.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const input = options();
  await renderHook(() => useSync(input));
  await advancePush();
  expect(mockPullShared).not.toHaveBeenCalled();

  await act(async () => finish({ status: 'nothing-to-do', ...ACCOUNT, shared: emptySnapshot() }));
  await advancePush();
  expect(mockPullShared).toHaveBeenCalled();
});

it('still pushes an edit whose timer fires during another push', async () => {
  const input = options();
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  await waitFor(() => expect(view.result.current.status).toBe('synced'));

  let finishPush!: (rows: ReturnType<typeof toRows>) => void;
  mockPush.mockImplementationOnce(() => new Promise((resolve) => (finishPush = resolve)));
  await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
  await advancePush();
  expect(mockPush).toHaveBeenCalledTimes(1);

  await view.rerender({ ...input, documents: { ...documents, courses: [] } });
  await advancePush();
  expect(mockPush).toHaveBeenCalledTimes(1);

  await act(async () => finishPush(emptySnapshot()));
  await advancePush();
  expect(mockPush).toHaveBeenCalledTimes(2);
});

it('tells first contact what the phone last saw, and only records a pull it has merged', async () => {
  const pulled = { ...emptySnapshot(), scores: [{ round_id: 'r', player_id: 'p', hole: 0, strokes: 5, picked_up: false }] } as never as ReturnType<typeof emptySnapshot>;
  const seen = { scores: {}, junk: {} };
  // First contact's pull isn't on the phone yet, so it isn't seen.
  mockReconcile.mockResolvedValueOnce({ status: 'nothing-to-do', ...ACCOUNT, shared: pulled });
  const input = { ...options(), seen };
  await renderHook(() => useSync(input));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(mockReconcile).toHaveBeenCalledWith(expect.anything(), seen, null);
  expect(input.onSeen).not.toHaveBeenCalled();

  // Recorded even when the merge changes nothing: this phone and the server now agree.
  mockPullShared.mockResolvedValueOnce(pulled);
  await advancePush();
  await waitFor(() => expect(input.onSeen).toHaveBeenCalledWith({ scores: { r: { p: { 0: 5 } } }, junk: {} }));
  expect(input.onSharedData).not.toHaveBeenCalled();
});

it('stays off and resets server state while disabled', async () => {
  const input = options(false);
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  expect(view.result.current).toMatchObject({ status: 'off', at: null, message: null });
  expect(mockReconcile).not.toHaveBeenCalled();
  await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
  expect(mockPush).not.toHaveBeenCalled();
});

describe('settling, before an account is deleted', () => {
  it('waits for a push already in flight', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    let finishPush!: (rows: ReturnType<typeof toRows>) => void;
    mockPush.mockImplementationOnce(() => new Promise((resolve) => (finishPush = resolve)));
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();
    expect(mockPush).toHaveBeenCalledTimes(1);

    let settled = false;
    void view.result.current.settle().then(() => (settled = true));
    await act(async () => {
      await Promise.resolve();
    });
    expect(settled).toBe(false);

    await act(async () => finishPush(emptySnapshot()));
    await waitFor(() => expect(settled).toBe(true));
  });

  it('waits for first contact still in flight', async () => {
    let finish!: (outcome: Awaited<ReturnType<typeof reconcile>>) => void;
    mockReconcile.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const view = await renderHook(() => useSync(options()));

    let settled = false;
    void view.result.current.settle().then(() => (settled = true));
    await act(async () => {
      await Promise.resolve();
    });
    expect(settled).toBe(false);

    await act(async () => finish({ status: 'nothing-to-do', ...ACCOUNT, shared: emptySnapshot() }));
    await waitFor(() => expect(settled).toBe(true));
  });

  it('drops a push still waiting on the debounce', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });

    await act(async () => view.result.current.settle());
    await advancePush();

    expect(mockPush).not.toHaveBeenCalled();
  });

  it('settles straight away with nothing going on, and keeps the same state object between renders', async () => {
    const input = options(false);
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await expect(view.result.current.settle()).resolves.toBeUndefined();
    const first = view.result.current;
    await view.rerender(input);
    expect(view.result.current).toBe(first);
  });

  it('starts from first contact after coming back on, even if a push was in flight as it went off', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    expect(mockReconcile).toHaveBeenCalledTimes(1);

    let finishPush!: (rows: ReturnType<typeof toRows>) => void;
    mockPush.mockImplementationOnce(() => new Promise((resolve) => (finishPush = resolve)));
    const edited = { ...input, documents: { ...documents, clubs: rebagged } };
    await view.rerender(edited);
    await advancePush();
    expect(mockPush).toHaveBeenCalledTimes(1);

    await view.rerender({ ...edited, enabled: false });
    await act(async () => finishPush(emptySnapshot()));
    await act(async () => view.result.current.settle());
    // A push that finished after sync went off has nothing more to bring down.
    expect(mockPullShared).not.toHaveBeenCalled();

    // What the push thought the server holds may no longer be so: a failed deletion can have cleared it.
    await view.rerender({ ...edited, enabled: true });
    await waitFor(() => expect(mockReconcile).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
  });

  describe('runs one first contact at a time when, during it, sync from before it went off (#561)', () => {
    const edited = { ...options(), documents: { ...documents, clubs: rebagged } };

    /** Makes the next first contact wait for the test to end it. */
    function holdContact() {
      let finish!: () => void;
      let refuse!: () => void;
      const outcome = new Promise<Awaited<ReturnType<typeof reconcile>>>((resolve, reject) => {
        finish = () => resolve({ status: 'nothing-to-do', ...ACCOUNT, shared: emptySnapshot() });
        refuse = () => reject(new Error('offline'));
      });
      mockReconcile.mockImplementationOnce(() => outcome);
      return { finish, refuse };
    }

    const open = () => renderHook((props: SyncOptions) => useSync(props), { initialProps: { ...edited, documents } });

    /** Turns sync off and on, ends what was under way before during the new first contact, and looks for a second one. */
    async function offAndOn(view: Awaited<ReturnType<typeof open>>, endOld: () => void) {
      await view.rerender({ ...edited, enabled: false });
      const { finish } = holdContact();
      await view.rerender(edited);
      const contacts = mockReconcile.mock.calls.length;
      await act(async () => endOld());
      await advancePush();
      await advancePush();
      expect(mockReconcile).toHaveBeenCalledTimes(contacts);

      await act(async () => finish());
      await waitFor(() => expect(view.result.current.status).toBe('synced'));
    }

    it('finishes a push', async () => {
      const view = await open();
      await waitFor(() => expect(view.result.current.status).toBe('synced'));
      let finishPush!: () => void;
      mockPush.mockImplementationOnce((local) => new Promise((resolve) => (finishPush = () => resolve(local))));
      await view.rerender(edited);
      await advancePush();
      expect(mockPush).toHaveBeenCalledTimes(1);

      await offAndOn(view, finishPush);
    });

    it('finishes a second try at first contact', async () => {
      mockReconcile.mockRejectedValueOnce(new Error('offline'));
      const view = await open();
      await waitFor(() => expect(view.result.current.status).toBe('error'));
      const again = holdContact();
      await view.rerender(edited);
      await advancePush();
      expect(mockReconcile).toHaveBeenCalledTimes(2);

      await offAndOn(view, again.finish);
    });

    it('fails its first contact', async () => {
      const old = holdContact();
      const view = await open();
      await waitFor(() => expect(mockReconcile).toHaveBeenCalledTimes(1));

      await offAndOn(view, old.refuse);
    });
  });

  it('starts again from first contact when sync comes back on, so edits made meanwhile go up', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    expect(mockReconcile).toHaveBeenCalledTimes(1);

    await view.rerender({ ...input, enabled: false });
    expect(view.result.current.status).toBe('off');
    await view.rerender({ ...input, enabled: true });

    await waitFor(() => expect(mockReconcile).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
  });
});

it('adopts a remote season on first contact', async () => {
  const input = options();
  const remote = toRows(documents);
  mockReconcile.mockResolvedValueOnce({ status: 'adopted-remote', ...ACCOUNT, rows: 1, snapshot: remote, shared: emptySnapshot() });
  const view = await renderHook(() => useSync(input));

  await waitFor(() => expect(view.result.current.status).toBe('synced'));
  expect(leftWith(input)).toEqual(documents);
  expect(input.onSynced.mock.calls[0][0]).toEqual({ account: 'ann', has: remote });
  expect(view.result.current.at).toEqual(expect.any(Number));
});

it('changes nothing on the phone when first contact finds it in step', async () => {
  const input = options();
  mockReconcile.mockResolvedValueOnce(pushed(toRows(documents)));
  const view = await renderHook(() => useSync(input));
  await waitFor(() => expect(view.result.current.status).toBe('synced'));
  const left = leftWith(input);
  for (const field of ['groups', 'courses', 'rounds', 'outings', 'clubs', 'marks'] as const) expect(left[field]).toBe(documents[field]);
});

it('keeps a record of an account with nothing in it, and nothing to change on the phone', async () => {
  const input = options();
  const view = await renderHook(() => useSync(input));
  await waitFor(() => expect(view.result.current.status).toBe('synced'));
  expect(input.onSynced).toHaveBeenCalledWith({ account: 'ann', has: toRows(documents) }, undefined);
});

it.each([
  [new Error('offline'), 'offline'],
  ['offline', 'Could not reach the server.'],
])('reports first-contact failures without blocking local data', async (failure, message) => {
  mockReconcile.mockRejectedValueOnce(failure);
  const view = await renderHook(() => useSync(options()));
  await waitFor(() => expect(view.result.current.status).toBe('error'));
  expect(view.result.current).toMatchObject({ message, at: expect.any(Number) });
});

it('debounces later changes, pushes them, and merges changed shared data', async () => {
  const input = options();
  const merged = { ...documents, groups: [] };
  mockMergeShared.mockReturnValueOnce(merged);
  mockChangesAnything.mockReturnValueOnce(true);
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  await waitFor(() => expect(view.result.current.status).toBe('synced'));

  const changed = { ...documents, clubs: rebagged };
  await view.rerender({ ...input, documents: changed });
  expect(mockPush).not.toHaveBeenCalled();
  await advancePush();
  await waitFor(() => expect(mockPush).toHaveBeenCalled());
  expect(input.onSharedData).toHaveBeenCalledWith(merged);
  expect(view.result.current.status).toBe('synced');
});

it("gives the phone the account's bag, marks and usual score, and leaves the rest as it was", async () => {
  const input = options();
  const clubs = [{ id: 'k9', name: 'Driver', carry: 250 }];
  const marks = [
    { id: 'm9', roundId: seeded.rounds[0].id, hole: 2, position: { lat: 45.5, lng: -122.6 }, accuracy: 6, at: 1, kind: 'green' as const, clubId: null },
  ];
  mockReconcile.mockResolvedValueOnce(pushed(toRows({ ...documents, clubs, marks, usualScore: '70s' })));
  const view = await renderHook(() => useSync(input));
  await waitFor(() => expect(view.result.current.status).toBe('synced'));
  expect(leftWith(input)).toEqual({ ...documents, clubs, marks, usualScore: '70s' });
});

it('pushes against what the server holds and the last shared pull, and keeps what each push returns', async () => {
  const input = options();
  const own = toRows({ ...documents, outings: [] });
  const shared = toRows({ groups: [], courses: [], rounds: [], outings: documents.outings, clubs: [], marks: [] });
  mockReconcile.mockResolvedValueOnce(pushed(own, toRows(documents), shared));
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  await waitFor(() => expect(view.result.current.status).toBe('synced'));

  const renamed = { ...documents, groups: [{ ...documents.groups[0], name: 'Renamed' }, ...documents.groups.slice(1)] };
  const afterFirst = toRows({ ...renamed, outings: [] });
  mockPush.mockResolvedValueOnce(afterFirst);
  const pulled = toRows({ groups: [], courses: [], rounds: [], outings: documents.outings.slice(0, 1), clubs: [], marks: [] });
  mockPullShared.mockResolvedValueOnce(pulled);
  await view.rerender({ ...input, documents: renamed });
  await advancePush();
  await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
  expect(mockPush).toHaveBeenLastCalledWith(toRows(renamed), own, shared);

  // The next push diffs against what the last one returned, and the shared day as last pulled.
  await view.rerender({ ...input, documents: { ...renamed, clubs: rebagged } });
  await advancePush();
  await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(2));
  expect(mockPush.mock.calls[1][1]).toBe(afterFirst);
  expect(mockPush.mock.calls[1][2]).toBe(pulled);
});

it("reads whose a course is before pushing one neither pull has seen, as one just added from the library (#383)", async () => {
  const input = options();
  const own = toRows({ ...documents, outings: [] });
  mockReconcile.mockResolvedValueOnce(pushed(own, toRows(documents)));
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  await waitFor(() => expect(view.result.current.status).toBe('synced'));

  // A course the server and the last pull both hold isn't read again.
  await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
  await advancePush();
  await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
  expect(mockPullShared).toHaveBeenCalledTimes(1);

  const added = { ...makeTestCourse(), id: 'library-course', createdBy: 'someone-else' };
  const withIt = { ...documents, clubs: rebagged, courses: [...documents.courses, added] };
  const library = toRows({ groups: [], courses: [added], rounds: [], outings: [], clubs: [], marks: [] });
  mockPullShared.mockResolvedValueOnce(library);
  await view.rerender({ ...input, documents: withIt });
  await advancePush();
  await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(2));
  expect(mockPullShared.mock.calls[1][0]).toContain('library-course');
  expect(mockPush.mock.calls[1][2]).toEqual(library);
});

it('pushes nothing once sync has gone off while it read whose a course is', async () => {
  const input = options();
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  await waitFor(() => expect(view.result.current.status).toBe('synced'));

  let finish!: () => void;
  mockPullShared.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(emptySnapshot()))));
  const added = { ...makeTestCourse(), id: 'library-course' };
  const withIt = { ...input, documents: { ...documents, courses: [...documents.courses, added] } };
  await view.rerender(withIt);
  await advancePush();
  await waitFor(() => expect(mockPullShared).toHaveBeenCalledTimes(1));
  await view.rerender({ ...withIt, enabled: false });
  await act(async () => finish());
  await act(async () => view.result.current.settle());

  expect(mockPush).not.toHaveBeenCalled();
});

it('records what this push added when a merge comes with it (#567)', async () => {
  const input = options();
  const without = { ...documents, clubs: documents.clubs.slice(1) };
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: { ...input, documents: without } });
  await waitFor(() => expect(view.result.current.status).toBe('synced'));

  mockChangesAnything.mockReturnValue(true);
  await view.rerender(input);
  await advancePush();
  await waitFor(() => expect(input.onSharedData).toHaveBeenCalledTimes(1));

  expect(input.onSynced.mock.calls.at(-1)![0].has.clubs).toEqual(toRows(documents).clubs);
});

describe('the record it hands the store (#531)', () => {
  /** The hook with a store that hands each record back only when the test says so. */
  async function withStore(lastSynced: LastSynced | null = null) {
    const input = { ...options(), lastSynced };
    const view = await renderHook((props: typeof input) => useDataSync(props), { initialProps: input });
    const given = (): LastSynced => input.onSynced.mock.calls.at(-1)![0];
    return { input, view, given };
  }

  it.each([
    ['none', null],
    ['the one from the last time Press was open', { account: 'ann', has: emptySnapshot() }],
  ])('pushes nothing until the record is back with the documents it goes with, while the store still has %s', async (_name, saved) => {
    const { input, view, given } = await withStore(saved);
    await waitFor(() => expect(input.onSynced).toHaveBeenCalledTimes(1));
    const edited = { ...input, documents: { ...documents, clubs: rebagged } };
    await view.rerender(edited);
    await advancePush();
    expect(mockPush).not.toHaveBeenCalled();

    const lastSynced = given();
    await view.rerender({ ...edited, lastSynced });
    await advancePush();
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(toRows(edited.documents), lastSynced.has, emptySnapshot()));
  });

  it("merges no shared outing into documents from before a first contact the store hasn't rendered", async () => {
    const { input, view, given } = await withStore();
    await waitFor(() => expect(input.onSynced).toHaveBeenCalledTimes(1));
    mockPullNotices.mockResolvedValue([{ kind: 'outing', from_id: documents.outings[0].id, to_id: null }]);
    mockReconcile.mockResolvedValueOnce(pushed(toRows(documents)));
    mockChangesAnything.mockReturnValue(true);
    await view.rerender({ ...input, lastSynced: given(), documents: { ...documents, clubs: rebagged } });
    await advancePush();
    await waitFor(() => expect(input.onSynced).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    expect(mockPullShared).toHaveBeenCalled();
    expect(input.onSharedData).not.toHaveBeenCalled();
  });

  it('compares with no record on a phone erased before its first contact', async () => {
    const input = { ...options(), lastSynced: { account: 'ann', has: toRows(documents), erased: true as const } };
    await renderHook(() => useDataSync(input));
    await waitFor(() => expect(mockReconcile).toHaveBeenCalled());
    expect(mockReconcile.mock.calls[0][2]).toBeNull();
  });
});

describe('coming back to Press after 15 minutes (#562)', () => {
  let tell: (state: AppStateStatus) => void;
  const remove = jest.fn();

  beforeEach(() => {
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      tell = listener as (state: AppStateStatus) => void;
      return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
  });

  async function comeBack() {
    await act(async () => tell('background'));
    jest.setSystemTime(Date.now() + 15 * 60_000);
    await act(async () => tell('active'));
  }

  it("brings a watching phone another account's scores, though it has nothing of its own to send", async () => {
    const input = options();
    const view = await renderHook(() => useSync(input));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    await advancePush();
    expect(input.onSharedData).not.toHaveBeenCalled();

    const theirs = { ...emptySnapshot(), scores: [{ round_id: 'r', player_id: 'p', hole: 0, strokes: 5, picked_up: false }] } as never as Snapshot;
    const watched = { ...documents, rounds: [] };
    mockPullShared.mockResolvedValue(theirs);
    mockMergeShared.mockReturnValue(watched);
    mockChangesAnything.mockReturnValue(true);
    await comeBack();
    await advancePush();

    await waitFor(() => expect(input.onSharedData).toHaveBeenCalledWith(watched));
    expect(input.onSeen).toHaveBeenLastCalledWith({ scores: { r: { p: { 0: 5 } } }, junk: {} });
    expect(view.result.current.status).toBe('synced');
  });

  it('asks the server for nothing once signed out, though the last sync failed', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    await advancePush();
    await comeBack();
    await advancePush();
    mockPush.mockRejectedValueOnce(new Error('offline'));
    const edited = { ...input, documents: { ...documents, clubs: rebagged } };
    await view.rerender(edited);
    await advancePush();
    await waitFor(() => expect(view.result.current.status).toBe('error'));

    await view.rerender({ ...edited, enabled: false });
    expect(remove).toHaveBeenCalledTimes(1);
    mockPullRemovals.mockClear();
    await advancePush();
    expect(mockPullRemovals).not.toHaveBeenCalled();
  });
});

it('does not publish an unchanged shared merge', async () => {
  const input = options();
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  await waitFor(() => expect(view.result.current.status).toBe('synced'));
  await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
  await advancePush();
  await waitFor(() => expect(mockPullShared).toHaveBeenCalled());
  expect(input.onSharedData).not.toHaveBeenCalled();
});

it('reports a refused first contact and leaves the phone as it was', async () => {
  mockReconcile.mockRejectedValueOnce(new Error('groups: violates foreign key constraint'));
  const input = options();
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });

  await waitFor(() => expect(view.result.current.status).toBe('error'));

  expect(view.result.current.message).toBe('groups: violates foreign key constraint');
  expect(input.onSynced).not.toHaveBeenCalled();
  expect(input.onSharedData).not.toHaveBeenCalled();
});

it('tries first contact again, and never a push, for an edit made while it was failing (#561)', async () => {
  let refuse!: (error: Error) => void;
  mockReconcile.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
  const input = options();
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
  await advancePush();
  expect(mockReconcile).toHaveBeenCalledTimes(1);
  await act(async () => refuse(new Error('offline')));
  await waitFor(() => expect(view.result.current.status).toBe('error'));

  await advancePush();
  await waitFor(() => expect(view.result.current.status).toBe('synced'));
  expect(mockReconcile).toHaveBeenCalledTimes(2);
  expect(mockReconcile.mock.calls[1][0]).toEqual(toRows({ ...documents, clubs: rebagged }));
  expect(mockPush).not.toHaveBeenCalled();
});

it('reports a later push failure and retries on the next edit', async () => {
  const input = options();
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  await waitFor(() => expect(view.result.current.status).toBe('synced'));
  mockPush.mockRejectedValueOnce(new Error('push failed'));
  await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
  await advancePush();
  await waitFor(() => expect(view.result.current.status).toBe('error'));

  await view.rerender({ ...input, documents: { ...documents, courses: [] } });
  await advancePush();
  await waitFor(() => expect(view.result.current.status).toBe('synced'));
  expect(mockPush).toHaveBeenCalledTimes(2);
});

describe('an account deleted on another phone (#486)', () => {
  it('says so when first contact is refused, rather than passing on the refusal, and leaves the phone as it was', async () => {
    mockReconcile.mockRejectedValueOnce(new Error('groups: violates foreign key constraint'));
    mockAccountGone.mockResolvedValue(true);
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });

    await waitFor(() => expect(view.result.current.status).toBe('account-deleted'));

    expect(view.result.current.message).toBeNull();
    expect(input.onSynced).not.toHaveBeenCalled();
    expect(input.onSharedData).not.toHaveBeenCalled();

    // An edit doesn't try again, as it does after any other failed first contact (#561).
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();
    await advancePush();
    expect(mockReconcile).toHaveBeenCalledTimes(1);
    expect(mockPullRemovals).toHaveBeenCalledTimes(1);
    expect(view.result.current.status).toBe('account-deleted');
  });

  it('says so when a later push is refused, and sends nothing more that session', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    mockPush.mockRejectedValueOnce(new Error('rounds: violates foreign key constraint'));
    mockAccountGone.mockResolvedValue(true);
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();
    await waitFor(() => expect(view.result.current.status).toBe('account-deleted'));
    const pulls = mockPullRemovals.mock.calls.length;

    await view.rerender({ ...input, documents: { ...documents, courses: [] } });
    await advancePush();
    await advancePush();

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPullRemovals).toHaveBeenCalledTimes(pulls);
    expect(view.result.current.status).toBe('account-deleted');
    expect(input.onSharedData).not.toHaveBeenCalled();
  });

  it('keeps the plain error, and keeps trying, when the account is still there', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    mockPush.mockRejectedValueOnce(new Error('push failed'));
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();

    await waitFor(() => expect(view.result.current.status).toBe('error'));
    expect(view.result.current.message).toBe('push failed');
    expect(mockAccountGone).toHaveBeenCalled();

    await view.rerender({ ...input, documents: { ...documents, courses: [] } });
    await advancePush();
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    expect(mockPush).toHaveBeenCalledTimes(2);
  });

  it("doesn't leave a failure behind for a later session when sync went off while it asked", async () => {
    let answer!: (gone: boolean) => void;
    mockReconcile.mockRejectedValueOnce(new Error('offline'));
    mockAccountGone.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(mockAccountGone).toHaveBeenCalled());

    await view.rerender({ ...input, enabled: false });
    await view.rerender(input);
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    await act(async () => answer(false));

    expect(view.result.current.status).toBe('synced');
  });

  it("doesn't stop a later session's pushes when sync went off while a refused push asked", async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    let answer!: (gone: boolean) => void;
    mockPush.mockRejectedValueOnce(new Error('rounds: violates foreign key constraint'));
    mockAccountGone.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();
    await waitFor(() => expect(mockAccountGone).toHaveBeenCalled());

    await view.rerender({ ...input, enabled: false });
    await view.rerender(input);
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    await act(async () => answer(true));
    expect(view.result.current.status).toBe('synced');

    await view.rerender({ ...input, documents: { ...documents, courses: [] } });
    await advancePush();
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(2));
  });

  it('starts again from first contact after signing out and back in', async () => {
    mockReconcile.mockRejectedValueOnce(new Error('groups: violates foreign key constraint'));
    mockAccountGone.mockResolvedValueOnce(true);
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('account-deleted'));

    await view.rerender({ ...input, enabled: false });
    expect(view.result.current.status).toBe('off');
    await view.rerender(input);

    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    expect(mockReconcile).toHaveBeenCalledTimes(2);
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
  });
});

it('does not push while first contact is in flight and ignores completion after unmount', async () => {
  let finish: ((value: Awaited<ReturnType<typeof reconcile>>) => void) | undefined;
  mockReconcile.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  const input = options();
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
  await advancePush();
  expect(mockPush).not.toHaveBeenCalled();
  await view.unmount();
  await act(async () => finish?.({ status: 'nothing-to-do', ...ACCOUNT, shared: emptySnapshot() }));
  expect(input.onSynced).not.toHaveBeenCalled();
});

it('cancels a pending debounce when disabled', async () => {
  const input = options();
  const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
  await waitFor(() => expect(view.result.current.status).toBe('synced'));
  await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
  await view.rerender({ ...input, enabled: false });
  await advancePush();
  expect(mockPush).not.toHaveBeenCalled();
  expect(view.result.current.status).toBe('off');
});

describe('move notices, after an organiser deletes their account', () => {
  const day = documents.outings[0];
  const gone: MoveNotice[] = [{ kind: 'outing', from_id: day.id, to_id: null }];
  const dayRounds = new Set(documents.rounds.filter((r) => r.outingId === day.id).map((r) => r.id));
  const sent = (rows: ReturnType<typeof toRows>) => ({
    outings: rows.outings.map((o) => o.id),
    dayRounds: rows.rounds.filter((r) => dayRounds.has(r.id)).length,
  });

  it('stores them and leaves the day out, before first contact', async () => {
    mockPullNotices.mockResolvedValue(gone);
    const input = options();
    const view = await renderHook(() => useSync(input));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    expect(input.onMoveNotices).toHaveBeenCalledWith(gone, expect.anything());
    expect(sent(mockReconcile.mock.calls[0][0])).toEqual({ outings: [], dayRounds: 0 });
    expect(mockPullNotices.mock.invocationCallOrder[0]).toBeLessThan(mockReconcile.mock.invocationCallOrder[0]);
  });

  it('stores them and leaves the day out, before a push in a running session', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    expect(input.onMoveNotices).not.toHaveBeenCalled();

    mockPullNotices.mockResolvedValue(gone);
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();
    await waitFor(() => expect(mockReconcile).toHaveBeenCalledTimes(2));

    expect(mockPush).not.toHaveBeenCalled();
    expect(input.onMoveNotices).toHaveBeenCalledWith(gone, expect.anything());
    expect(sent(mockReconcile.mock.calls[1][0])).toEqual({ outings: [], dayRounds: 0 });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    // Nothing is merged into the documents from before the move: the push after it does that, from the store's.
    expect(mockMergeShared).not.toHaveBeenCalled();
  });

  it('reads the shared pull first when they change something, and goes through first contact, since every id it pushed has moved', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    mockPullShared.mockClear();

    mockPullNotices.mockResolvedValue(gone);
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();
    await waitFor(() => expect(mockReconcile).toHaveBeenCalledTimes(2));

    expect(mockPullNotices.mock.invocationCallOrder.at(-1)).toBeLessThan(mockPullShared.mock.invocationCallOrder[0]);
    expect(mockPullShared.mock.invocationCallOrder[0]).toBeLessThan(mockReconcile.mock.invocationCallOrder[1]);
    expect(mockPush).not.toHaveBeenCalled();
    expect(input.onMoveNotices).toHaveBeenCalledWith(gone, expect.objectContaining({ outings: [] }));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    // Moved now, so the next change is an ordinary push.
    mockPullNotices.mockResolvedValue([]);
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged, groups: [...documents.groups] } });
    await advancePush();
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    expect(mockReconcile).toHaveBeenCalledTimes(2);
  });

  it("doesn't pull anything extra when they change nothing here", async () => {
    mockPullNotices.mockResolvedValue([{ kind: 'outing', from_id: 'not-on-this-phone', to_id: null }]);
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    mockPullShared.mockClear();
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    // Only the pull after the push.
    expect(mockPullShared).toHaveBeenCalledTimes(1);
    expect(mockPush.mock.invocationCallOrder[0]).toBeLessThan(mockPullShared.mock.invocationCallOrder[0]);
  });

  it("leaves a day the server still shows, and stores nothing, so it doesn't go round again", async () => {
    const stillShared = toRows({ ...documents, clubs: [] });
    mockPullShared.mockResolvedValue(stillShared);
    mockPullNotices.mockResolvedValue(gone);
    const input = options();
    const view = await renderHook(() => useSync(input));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    expect(input.onMoveNotices).not.toHaveBeenCalled();
    expect(mockReconcile.mock.calls[0][0].outings.map((o: { id: string }) => o.id)).toContain(day.id);
  });

  it("doesn't store anything when they change nothing here", async () => {
    mockPullNotices.mockResolvedValue([{ kind: 'outing', from_id: 'not-on-this-phone', to_id: null }]);
    const input = options();
    const view = await renderHook(() => useSync(input));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    expect(input.onMoveNotices).not.toHaveBeenCalled();
  });

  it('reports a failed read like any other failure, and pushes nothing', async () => {
    mockPullNotices.mockRejectedValue(new Error('move_notices: no signal'));
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('error'));
    expect(view.result.current.message).toBe('move_notices: no signal');
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it('reports a failed read in a running session, and tries again on the next edit', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    mockPullNotices.mockRejectedValueOnce(new Error('move_notices: no signal'));
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();
    await waitFor(() => expect(view.result.current.status).toBe('error'));
    expect(mockPush).not.toHaveBeenCalled();

    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged, groups: [...documents.groups] } });
    await advancePush();
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
  });

  it.each([
    ['just told it is gone', gone, false],
    ['already detached', [], true],
  ])("keeps a day %s when a phone with nothing else adopts the account's season", async (_name, notices, detached) => {
    const onlyTheDay = {
      ...documents,
      rounds: documents.rounds.filter((r) => dayRounds.has(r.id)),
      outings: detached ? [{ ...day, detached: true as const }] : documents.outings,
    };
    mockPullNotices.mockResolvedValue(notices);
    mockReconcile.mockResolvedValueOnce({
      status: 'adopted-remote',
      ...ACCOUNT,
      rows: 0,
      snapshot: emptySnapshot(),
      shared: emptySnapshot(),
    });
    const input = { ...options(), documents: onlyTheDay };
    const view = await renderHook(() => useSync(input));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    const adopted = leftWith(input, onlyTheDay);
    expect(adopted.outings.map((o: { id: string }) => o.id)).toEqual([day.id]);
    expect(adopted.rounds).toHaveLength(dayRounds.size);
  });

  it("doesn't carry on with first contact or a push once sync has gone off during the read", async () => {
    let finish!: (notices: MoveNotice[]) => void;
    mockPullNotices.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await view.rerender({ ...input, enabled: false });
    await act(async () => finish(gone));
    expect(mockReconcile).not.toHaveBeenCalled();

    await view.rerender(input);
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    mockPullNotices.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const edited = { ...input, documents: { ...documents, clubs: rebagged } };
    await view.rerender(edited);
    await advancePush();
    await view.rerender({ ...edited, enabled: false });
    await act(async () => finish(gone));
    expect(mockPush).not.toHaveBeenCalled();
    expect(input.onMoveNotices).not.toHaveBeenCalled();
  });
});

describe('courses the admin removed (#382)', () => {
  const course = documents.courses[0];
  const kept = { ...course, id: 'kept-course', name: 'The one kept' };
  const merged = [{ removed: course.id, kept: kept.id, kept_was: 1, removed_was: 1 }];
  const library = toRows({ ...documents, groups: [], rounds: [], outings: [], clubs: [], courses: [kept] });

  it('swaps a merged course for the kept one before first contact', async () => {
    mockPullRemovals.mockResolvedValue(merged);
    mockPullLibrary.mockResolvedValue(library);
    const input = options();
    const view = await renderHook(() => useSync(input));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    expect(mockPullRemovals.mock.calls[0][0]).toContain(course.id);
    expect(mockPullLibrary).toHaveBeenCalledWith([kept.id]);
    expect(input.onCourseRemovals).toHaveBeenCalledWith(merged, [expect.objectContaining({ id: kept.id })]);
    const sent = mockReconcile.mock.calls[0][0];
    expect(sent.courses.map((c) => c.id)).not.toContain(course.id);
    expect(sent.rounds.every((r) => r.course_id !== course.id)).toBe(true);
    expect(mockPullRemovals.mock.invocationCallOrder[0]).toBeLessThan(mockReconcile.mock.invocationCallOrder[0]);
  });

  it('before a push in a running session, and merges nothing into the documents from before the swap', async () => {
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    expect(input.onCourseRemovals).not.toHaveBeenCalled();

    mockPullRemovals.mockResolvedValue(merged);
    mockPullLibrary.mockResolvedValue(library);
    await view.rerender({ ...input, documents: { ...documents, clubs: rebagged } });
    await advancePush();
    await waitFor(() => expect(mockReconcile).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));

    expect(input.onCourseRemovals).toHaveBeenCalledWith(merged, expect.anything());
    expect(mockMergeShared).not.toHaveBeenCalled();
  });

  it("doesn't carry on once sync has gone off while it read the removals or the kept course", async () => {
    let read!: (removals: typeof merged) => void;
    mockPullRemovals.mockImplementationOnce(() => new Promise((resolve) => (read = resolve)));
    const input = options();
    const view = await renderHook((props: SyncOptions) => useSync(props), { initialProps: input });
    await view.rerender({ ...input, enabled: false });
    await act(async () => read(merged));
    expect(mockPullLibrary).not.toHaveBeenCalled();

    let pulled!: (rows: typeof library) => void;
    mockPullRemovals.mockResolvedValue(merged);
    mockPullLibrary.mockImplementationOnce(() => new Promise((resolve) => (pulled = resolve)));
    await view.rerender(input);
    await waitFor(() => expect(mockPullLibrary).toHaveBeenCalled());
    await view.rerender({ ...input, enabled: false });
    await act(async () => pulled(library));
    expect(input.onCourseRemovals).not.toHaveBeenCalled();
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it('pulls nothing from the library when the phone already holds the kept course, and leaves a phone nothing was removed from alone', async () => {
    mockPullRemovals.mockResolvedValue([{ removed: 'not-on-this-phone', kept: course.id, kept_was: 9, removed_was: 1 }]);
    const input = options();
    const view = await renderHook(() => useSync(input));
    await waitFor(() => expect(view.result.current.status).toBe('synced'));
    expect(mockPullLibrary).not.toHaveBeenCalled();
    expect(input.onCourseRemovals).not.toHaveBeenCalled();
  });
});
