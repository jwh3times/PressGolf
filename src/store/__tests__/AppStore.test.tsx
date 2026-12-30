import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { useAuth } from '../../auth/AuthProvider';
import { buildDemoDataset } from '../../demo/seed';
import { settleRound } from '../../domain/engine';
import { makeCourse, makeOuting, makePlayer, makeRound } from '../../domain/factory';
import { frame } from '../../domain/hole-map';
import { trackedShots } from '../../domain/tracked-shots';
import type { Mark, Round } from '../../domain/types';
import { deleteAccount, isSupabaseConfigured } from '../../sync/supabase';
import { editCourse, isAdmin as readIsAdmin } from '../../sync/suggestions';
import { emptySnapshot, type Documents } from '../../sync/rows';
import { useDataSync } from '../../sync/useDataSync';
import {
  clearDataset,
  loadDataset,
  loadScanNoticeSeen,
  loadSettings,
  saveDataset,
  saveScanNoticeSeen,
  saveSettings,
} from '../persistence';
import { AppStoreProvider, useStore, type AppStore } from '../AppStore';
import { teesChanged } from '../../domain/handicap';
import { buildSeason } from '../../domain/season';

jest.mock('../../auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../../sync/useDataSync', () => ({ useDataSync: jest.fn() }));
jest.mock('../persistence', () => ({
  clearDataset: jest.fn(),
  loadDataset: jest.fn(),
  loadSettings: jest.fn(),
  saveDataset: jest.fn(),
  saveSettings: jest.fn(),
  loadScanNoticeSeen: jest.fn(() => Promise.resolve(false)),
  saveScanNoticeSeen: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../sync/suggestions', () => ({ editCourse: jest.fn(), isAdmin: jest.fn(() => Promise.resolve(false)) }));
// A build with a server, so the live dataset is the one that syncs.
jest.mock('../../sync/supabase', () => ({ deleteAccount: jest.fn(), isSupabaseConfigured: jest.fn(() => true) }));

const mockDeleteAccount = deleteAccount as jest.MockedFunction<typeof deleteAccount>;
const mockIsConfigured = isSupabaseConfigured as jest.MockedFunction<typeof isSupabaseConfigured>;
const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;
const mockUseDataSync = useDataSync as jest.MockedFunction<typeof useDataSync>;
const mockLoadDataset = loadDataset as jest.MockedFunction<typeof loadDataset>;
const mockLoadSettings = loadSettings as jest.MockedFunction<typeof loadSettings>;
const mockSaveDataset = saveDataset as jest.MockedFunction<typeof saveDataset>;
const mockSaveSettings = saveSettings as jest.MockedFunction<typeof saveSettings>;
const mockClearDataset = clearDataset as jest.MockedFunction<typeof clearDataset>;
const mockSettle = jest.fn<Promise<void>, []>();

let store: AppStore;

function Probe() {
  const value = useStore();
  React.useEffect(() => {
    store = value;
  }, [value]);
  return null;
}

type SeededDataset = ReturnType<typeof buildDemoDataset>;
type Dataset = Omit<SeededDataset, 'activeGroupId' | 'activeOutingId'> & {
  activeGroupId: string | null;
  activeOutingId: string | null;
};

function stored(data: Dataset) {
  return {
    version: 2,
    groups: data.groups,
    courses: data.courses,
    rounds: data.rounds,
    outings: data.outings,
    clubs: data.clubs,
    usualScore: data.usualScore,
    tournament: data.tournament,
    tournamentNext: data.tournamentNext,
    marks: data.marks,
    activeGroupId: data.activeGroupId,
    openRoundIds: data.openRoundIds,
    activeOutingId: data.activeOutingId,
    cardRoundId: data.cardRoundId,
    lastSynced: null,
  };
}

/** Hands the store what a sync worked out, as first contact does. */
const takes = (documents: Partial<Documents>) =>
  mockUseDataSync.mock.calls.at(-1)?.[0].onSynced({ account: 'ann', has: emptySnapshot() }, (now) => ({ ...now, ...documents }));

async function mount(data: Dataset = buildDemoDataset(1_750_000_000_000), demoMode = true) {
  mockLoadSettings.mockResolvedValueOnce({
    demoMode,
    activeGroupId: data.activeGroupId,
    activeRoundId: data.openRoundIds[0] ?? null,
    activeOutingId: data.activeOutingId,
  });
  mockLoadDataset.mockResolvedValueOnce(stored(data));
  const view = await render(
    <AppStoreProvider>
      <Probe />
    </AppStoreProvider>,
  );
  await waitFor(() => expect(store.ready).toBe(true));
  return view;
}

async function change(run: () => void) {
  await act(async () => run());
}

/**
 * Starts a round on a par-72 course rated 72.0 / 113, so each course handicap is
 * the index itself: Ann 10.0, Bob 4.0, Cal no index. Returns their ids.
 */
async function startIndexedRound(): Promise<string[]> {
  await mount();
  const course = makeCourse('Handicap Links');
  await change(() => store.createCourse(course));
  await change(() => store.updateTee(course.id, course.tees[0].id, { slope: 113, rating: 72 }));
  let group!: ReturnType<AppStore['createGroup']>;
  await change(() => {
    group = store.createGroup('Index men');
  });
  const players = [
    makePlayer('Ann', 0, { handicapIndex: 10.0 }),
    makePlayer('Bob', 1, { handicapIndex: 4.0 }),
    makePlayer('Cal', 2, { handicapIndex: null }),
  ];
  for (const p of players) await change(() => store.addPlayer(group.id, p));
  const withPlayers = store.groups.find((g) => g.id === group.id)!;
  const saved = store.courses.find((c) => c.id === course.id)!;
  await change(() => store.startRound(makeRound(withPlayers, saved)));
  return players.map((p) => p.id);
}

beforeEach(() => {
  jest.clearAllMocks();
  // A dataset queued for a load that never came would otherwise open the next test.
  mockLoadDataset.mockReset();
  mockUseAuth.mockReturnValue({
    status: 'signed-in',
    email: 'golfer@example.com',
    userId: 'user-1',
    unverified: false,
    signIn: jest.fn(),
    signUp: jest.fn(),
    requestPasswordReset: jest.fn(),
    signOut: jest.fn(),
    tryDemo: jest.fn(),
    stopDemo: jest.fn(),
    demoExitReason: null,
  });
  mockSettle.mockResolvedValue();
  mockUseDataSync.mockReturnValue({ status: 'off', at: null, message: null, settle: mockSettle, syncNow: jest.fn() });
  mockDeleteAccount.mockResolvedValue();
  mockSaveDataset.mockResolvedValue();
  mockSaveSettings.mockResolvedValue();
  mockClearDataset.mockResolvedValue();
});

describe('trying the demo without an account', () => {
  const syncEnabled = () => mockUseDataSync.mock.calls.at(-1)?.[0].enabled;

  function authAs(status: 'demo' | 'signed-in', stopDemo = jest.fn()) {
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      status,
      email: status === 'demo' ? null : 'golfer@example.com',
      userId: status === 'demo' ? null : 'user-1',
      stopDemo,
    });
    return stopDemo;
  }

  it('opens the demo data even when this phone last used its own, and never reads or syncs the own data', async () => {
    authAs('demo');
    await mount(buildDemoDataset(1_750_000_000_000), false);
    expect(store.demoMode).toBe(true);
    expect(mockLoadDataset).toHaveBeenCalledWith(true, { syncs: false });
    expect(mockLoadDataset.mock.calls.map(([demoMode]) => demoMode)).not.toContain(false);
    expect(syncEnabled()).toBe(false);
  });

  it('sends someone who switches Demo data off to sign in, and stays on the demo', async () => {
    const stopDemo = authAs('demo');
    await mount();
    await change(() => store.setDemoMode(false));
    expect(stopDemo).toHaveBeenCalledWith('ownData');
    expect(store.demoMode).toBe(true);
    expect(mockLoadDataset.mock.calls.map(([demoMode]) => demoMode)).not.toContain(false);
  });

  it('keeps the live data of a build with no server as it is: only a dataset that syncs starts afresh (#378)', async () => {
    authAs('signed-in');
    mockIsConfigured.mockReturnValueOnce(false);
    await mount(buildDemoDataset(1_750_000_000_000), false);
    expect(mockLoadDataset).toHaveBeenLastCalledWith(false, { syncs: false });
  });

  it('opens their own data once they sign in, and leaves the demo data where it is', async () => {
    // Sign in ends the demo first, which takes the store off screen; signing in
    // then opens a fresh one, which reads the preference saved while in the demo.
    authAs('demo');
    const view = await mount(buildDemoDataset(1_750_000_000_000), true);
    const saved = mockSaveSettings.mock.calls.at(-1)?.[0];
    expect(saved?.demoMode).toBe(false);
    await view.unmount();

    authAs('signed-in');
    const own = { ...buildDemoDataset(1_750_000_000_000), groups: [], rounds: [], outings: [], openRoundIds: [] };
    mockLoadSettings.mockResolvedValueOnce(saved!);
    mockLoadDataset.mockResolvedValueOnce(stored({ ...own, activeGroupId: null, activeOutingId: null }));
    await render(
      <AppStoreProvider>
        <Probe />
      </AppStoreProvider>,
    );
    await waitFor(() => expect(store.ready).toBe(true));
    expect(store.demoMode).toBe(false);
    expect(mockLoadDataset).toHaveBeenLastCalledWith(false, { syncs: true });
    expect(store.groups).toEqual([]);
    expect(mockClearDataset).not.toHaveBeenCalled();
  });

  it('opens their own data when a session arrives during the demo', async () => {
    authAs('demo');
    const view = await mount();
    const own = { ...buildDemoDataset(1_750_000_000_000), groups: [], rounds: [], outings: [], openRoundIds: [] };
    mockLoadDataset.mockResolvedValueOnce(stored({ ...own, activeGroupId: null, activeOutingId: null }));
    authAs('signed-in');
    await view.rerender(
      <AppStoreProvider>
        <Probe />
      </AppStoreProvider>,
    );
    await waitFor(() => expect(store.demoMode).toBe(false));
    expect(mockLoadDataset).toHaveBeenLastCalledWith(false, { syncs: true });
  });
});

describe('deleting the account', () => {
  const syncEnabled = () => mockUseDataSync.mock.calls.at(-1)?.[0].enabled;
  const signOut = () => mockUseAuth.mock.results.at(-1)?.value.signOut as jest.Mock;

  it('stops sync and lets a push finish before it calls the server', async () => {
    await mount(buildDemoDataset(1_750_000_000_000), false);
    expect(syncEnabled()).toBe(true);

    let finishPush!: () => void;
    mockSettle.mockImplementationOnce(() => new Promise<void>((resolve) => (finishPush = resolve)));
    let deleting!: Promise<void>;
    await act(async () => {
      deleting = store.deleteAccount('hunter22');
    });

    expect(syncEnabled()).toBe(false);
    expect(mockDeleteAccount).not.toHaveBeenCalled();

    await act(async () => {
      finishPush();
      await deleting;
    });
    expect(mockDeleteAccount).toHaveBeenCalledWith('hunter22');
  });

  it('erases the live dataset and signs out, leaving the demo dataset and the preference alone', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    const mark = { id: 'm1', roundId: data.openRoundIds[0], hole: 1, position: { lat: 1, lng: 2 }, accuracy: 5, at: 1, kind: 'green' as const, clubId: null };
    await mount({ ...data, marks: [mark] }, false);
    expect(store.groups.length).toBeGreaterThan(0);
    expect(store.marks).toEqual([mark]);

    await act(async () => store.deleteAccount('hunter22'));

    expect(mockClearDataset).toHaveBeenCalledTimes(1);
    expect(mockClearDataset).toHaveBeenCalledWith(false);
    expect(signOut()).toHaveBeenCalledTimes(1);
    expect(store).toMatchObject({
      demoMode: false,
      groups: [],
      courses: [],
      rounds: [],
      outings: [],
      clubs: [],
      usualScore: null,
      tournament: {},
      tournamentNext: false,
      marks: [],
      activeGroupId: null,
      openRoundIds: [],
      activeOutingId: null,
      cardRoundId: null,
    });
    // Sync stays off: the store is about to go with the sign-out, and nothing may push an empty season.
    expect(syncEnabled()).toBe(false);
  });

  it('erases before it signs out, since signing out takes the store away', async () => {
    await mount(buildDemoDataset(1_750_000_000_000), false);
    const order: string[] = [];
    mockClearDataset.mockImplementationOnce(async () => {
      order.push('erase');
    });
    mockUseAuth.mockReturnValue({
      ...mockUseAuth(),
      signOut: jest.fn(async () => {
        order.push('sign out');
      }),
    });
    await change(() => store.setActiveGroup(store.groups[0].id));

    await act(async () => store.deleteAccount('hunter22'));

    expect(order).toEqual(['erase', 'sign out']);
  });

  it('does not let a save still waiting on its debounce put the erased dataset back', async () => {
    await mount(buildDemoDataset(1_750_000_000_000), false);
    await change(() => store.createCourse(makeCourse('Saved a moment ago', 9)));
    mockSaveDataset.mockClear();

    await act(async () => store.deleteAccount('hunter22'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 275));
    });

    expect(mockSaveDataset).not.toHaveBeenCalledWith(false, expect.anything());
  });

  it('in demo mode erases the live dataset behind it and keeps the demo data on screen', async () => {
    await mount();
    const groups = store.groups;

    await act(async () => store.deleteAccount('hunter22'));

    expect(mockClearDataset).toHaveBeenCalledWith(false);
    expect(mockClearDataset).not.toHaveBeenCalledWith(true);
    expect(signOut()).toHaveBeenCalledTimes(1);
    expect(store).toMatchObject({ demoMode: true });
    expect(store.groups).toBe(groups);
  });

  it('still signs out when the phone could not erase, because the account has gone either way', async () => {
    await mount(buildDemoDataset(1_750_000_000_000), false);
    mockClearDataset.mockRejectedValueOnce(new Error('disk full'));

    await act(async () => store.deleteAccount('hunter22'));

    expect(signOut()).toHaveBeenCalledTimes(1);
  });

  it('on failure leaves the phone as it was, passes the message on, and turns sync back on', async () => {
    await mount(buildDemoDataset(1_750_000_000_000), false);
    const groups = store.groups;
    mockDeleteAccount.mockRejectedValueOnce(new Error('That password is not right.'));

    await act(async () => {
      await expect(store.deleteAccount('nope')).rejects.toThrow('That password is not right.');
    });

    expect(mockClearDataset).not.toHaveBeenCalled();
    expect(signOut()).not.toHaveBeenCalled();
    expect(store.groups).toBe(groups);
    expect(syncEnabled()).toBe(true);
  });

  it('allows another try after a failure', async () => {
    await mount(buildDemoDataset(1_750_000_000_000), false);
    mockDeleteAccount.mockRejectedValueOnce(new Error('The server could not finish.'));
    await act(async () => {
      await expect(store.deleteAccount('hunter22')).rejects.toThrow('could not finish');
    });

    await act(async () => store.deleteAccount('hunter22'));

    expect(mockDeleteAccount).toHaveBeenCalledTimes(2);
    expect(mockClearDataset).toHaveBeenCalledWith(false);
    expect(store.groups).toEqual([]);
  });
});

describe("someone else's course (#381)", () => {
  // Two tees, so the last-tee rule can't be what refuses a delete.
  const theirs = () => {
    const course = makeCourse('Their Links');
    return { ...course, tees: [...course.tees, { ...course.tees[0], id: 't-red', name: 'Red' }], createdBy: 'someone-else' };
  };

  it('takes edits into a draft, leaves the course as it is, and sends them together', async () => {
    await mount();
    const course = theirs();
    await change(() => store.createCourse(course));
    expect(store.ownsCourse(course.id)).toBe(false);

    await change(() => store.updateHole(course.id, course.tees[0].id, 0, { par: 3 }));
    await change(() => store.updateTee(course.id, course.tees[0].id, { slope: 125 }));
    expect(store.courses.find((c) => c.id === course.id)).toEqual(course);
    expect(store.courseDraft(course.id)?.tees[0]).toMatchObject({ slope: 125 });
    expect(store.courseDraft(course.id)?.tees[0].holes[0].par).toBe(3);
    // Not a change anyone can send.
    let deleted = true;
    await change(() => {
      deleted = store.deleteTee(course.id, course.tees[0].id);
    });
    expect(deleted).toBe(false);

    (editCourse as jest.Mock).mockResolvedValue({ applied: 1, suggestion: 's1' });
    await act(async () => {
      await store.sendCourseDraft(course.id);
    });
    expect(editCourse).toHaveBeenCalledWith(course.id, [
      { kind: 'tee', tee: course.tees[0].id, field: 'slope', from: null, to: 125 },
      { kind: 'hole', tee: course.tees[0].id, number: 1, field: 'par', from: course.tees[0].holes[0].par, to: 3 },
    ]);
    expect(store.courseDraft(course.id)).toBeNull();
  });

  it('puts a green placed on it in the draft, and sends nothing for a draft that changes nothing', async () => {
    await mount();
    const course = theirs();
    await change(() => store.createCourse(course));
    const green = { number: 1, middle: { lat: 1, lng: 2 }, front: null, back: null, source: 'map' as const };
    await change(() => store.setGreen(course.id, green));
    await change(() => store.setGreens(course.id, [green]));
    expect(store.courseDraft(course.id)?.greens).toEqual([green]);
    expect(store.courses.find((c) => c.id === course.id)?.greens).toEqual([]);

    await change(() => store.discardCourseDraft(course.id));
    await act(async () => {
      await expect(store.sendCourseDraft(course.id)).resolves.toEqual({ applied: 0, suggestion: null });
    });
    expect(editCourse).not.toHaveBeenCalled();
  });

  it('keeps the draft when it can’t be sent', async () => {
    await mount();
    const course = theirs();
    await change(() => store.createCourse(course));
    await change(() => store.updateCourse(course.id, { name: 'Renamed' }));
    (editCourse as jest.Mock).mockRejectedValue(new Error('offline'));
    await act(async () => {
      await expect(store.sendCourseDraft(course.id)).rejects.toThrow('offline');
    });
    expect(store.courseDraft(course.id)?.name).toBe('Renamed');
    await change(() => store.discardCourseDraft(course.id));
    expect(store.courseDraft(course.id)).toBeNull();
  });

  it("edits the golfer's own course directly, one only on this phone included", async () => {
    await mount();
    const own = makeCourse('Own Links');
    await change(() => store.createCourse(own));
    expect(store.ownsCourse(own.id)).toBe(true);
    await change(() => store.updateCourse(own.id, { name: 'Renamed' }));
    expect(store.courses.find((c) => c.id === own.id)?.name).toBe('Renamed');
    expect(store.courseDraft(own.id)).toBeNull();
  });

  it('says whether the account is the admin, once signed in with sync, and stops saying so once signed out', async () => {
    (readIsAdmin as jest.Mock).mockResolvedValue(true);
    const view = await mount(buildDemoDataset(1_750_000_000_000), false);
    await waitFor(() => expect(store.isAdmin).toBe(true));

    mockUseAuth.mockReturnValue({ ...mockUseAuth(), status: 'signed-out', userId: null });
    await view.rerender(
      <AppStoreProvider>
        <Probe />
      </AppStoreProvider>,
    );
    expect(store.isAdmin).toBe(false);
    (readIsAdmin as jest.Mock).mockResolvedValue(false);
  });

  it('is never the admin in the demo', async () => {
    (readIsAdmin as jest.Mock).mockResolvedValue(true);
    await mount();
    expect(store.isAdmin).toBe(false);
  });
});

describe('the course library (#383)', () => {
  const library = () => ({ ...makeCourse('Library Links'), createdBy: 'someone-else', location: { lat: 45.5, lng: -122.6 } });

  it('is open signed in with sync, and closed in the demo', async () => {
    await mount(buildDemoDataset(1_750_000_000_000), false);
    expect(store.libraryOpen).toBe(true);
  });

  it('puts a library course on the list and the phone, takes it off the list only, and puts it back', async () => {
    await mount();
    expect(store.libraryOpen).toBe(false);
    const course = library();
    const group = store.groups[0];
    await change(() => store.addLibraryCourse(course));
    expect(store.myCourses.map((c) => c.id)).toContain(course.id);
    await change(() => store.updateGroup(group.id, { defaultCourseId: course.id }));

    await change(() => store.removeFromMyCourses(course.id));
    expect(store.myCourses.map((c) => c.id)).not.toContain(course.id);
    expect(store.courses.find((c) => c.id === course.id)).toEqual(course);
    // A group that started there starts nowhere now.
    expect(store.groups.find((g) => g.id === group.id)?.defaultCourseId).toBeNull();
    await waitFor(() => expect(mockSaveDataset).toHaveBeenLastCalledWith(true, expect.objectContaining({ hiddenCourses: [course.id] })));
    const before = store.groups;
    await change(() => store.removeFromMyCourses(course.id));
    expect(store.groups).toBe(before);

    await change(() => store.addLibraryCourse(course));
    expect(store.myCourses.filter((c) => c.id === course.id)).toHaveLength(1);
    expect(store.courses.filter((c) => c.id === course.id)).toHaveLength(1);
  });

  it('keeps a course off the list through a restart', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    mockLoadSettings.mockResolvedValueOnce({ demoMode: true, activeGroupId: data.activeGroupId, activeRoundId: null, activeOutingId: null });
    mockLoadDataset.mockResolvedValueOnce({ ...stored(data), hiddenCourses: [data.courses[0].id] });
    await render(
      <AppStoreProvider>
        <Probe />
      </AppStoreProvider>,
    );
    await waitFor(() => expect(store.ready).toBe(true));
    expect(store.myCourses.map((c) => c.id)).not.toContain(data.courses[0].id);
    expect(store.courses.map((c) => c.id)).toContain(data.courses[0].id);
  });

  it('holds a new course as a draft, edits it there, and saves it only with a location', async () => {
    await mount();
    const draft = makeCourse('Draft Links');
    const tee = draft.tees[0];
    await change(() => store.startNewCourse(draft, { [`hole:${tee.id}:1:par`]: 'scan', [`tee:${tee.id}:slope`]: 'scan' }));
    expect(store.newCourse?.course).toEqual(draft);
    expect(store.courses.map((c) => c.id)).not.toContain(draft.id);

    // Edits go to the draft, and a value the golfer changes is no longer marked.
    await change(() => store.updateHole(draft.id, tee.id, 0, { par: 5 }));
    let copy: ReturnType<AppStore['addTee']> = null;
    await change(() => {
      copy = store.addTee(draft.id, tee.id, 'Red');
    });
    expect(copy).not.toBeNull();
    let removed = false;
    await change(() => {
      removed = store.deleteTee(draft.id, copy!.id);
    });
    expect(removed).toBe(true);
    expect(store.newCourse?.course.tees[0].holes[0].par).toBe(5);
    expect(store.newCourse?.course.tees).toHaveLength(1);
    expect(store.newCourse?.marks).toEqual({ [`tee:${tee.id}:slope`]: 'scan' });
    // No version for a course nobody has played.
    expect(store.newCourse?.course.versions).toBeUndefined();

    let saved = true;
    await change(() => {
      saved = store.saveNewCourse();
    });
    expect(saved).toBe(false);
    expect(store.courses.map((c) => c.id)).not.toContain(draft.id);

    await change(() => store.confirmNewCourse());
    expect(store.newCourse?.marks).toEqual({});
    await change(() => store.updateCourse(draft.id, { name: '  Draft Links  ', location: { lat: 45.5, lng: -122.6 } }));
    await change(() => {
      saved = store.saveNewCourse();
    });
    expect(saved).toBe(true);
    expect(store.newCourse).toBeNull();
    expect(store.courses.find((c) => c.id === draft.id)).toMatchObject({ name: 'Draft Links', location: { lat: 45.5, lng: -122.6 } });
  });

  it('remembers the notice before a first scan, once the golfer goes ahead (#385)', async () => {
    await mount();
    expect(store.scanNoticeSeen).toBe(false);
    await change(() => store.noteScanNotice());
    expect(store.scanNoticeSeen).toBe(true);
    expect(saveScanNoticeSeen).toHaveBeenCalled();

    // The next start reads it back.
    (loadScanNoticeSeen as jest.Mock).mockResolvedValueOnce(true);
    await mount();
    await waitFor(() => expect(store.scanNoticeSeen).toBe(true));
  });

  it('makes nothing for a draft that is discarded, or saved with none', async () => {
    await mount();
    const count = store.courses.length;
    let saved = true;
    await change(() => {
      saved = store.saveNewCourse();
    });
    expect(saved).toBe(false);
    await change(() => store.startNewCourse(makeCourse('Gone Links')));
    await change(() => store.confirmNewCourse());
    await change(() => store.discardNewCourse());
    expect(store.newCourse).toBeNull();
    await change(() => store.confirmNewCourse());
    expect(store.newCourse).toBeNull();
    expect(store.courses).toHaveLength(count);
  });
});

describe('AppStoreProvider', () => {
  it('requires consumers to be inside the provider', async () => {
    await expect(render(<Probe />)).rejects.toThrow('useStore must be used inside AppStoreProvider');
  });

  it('saves the shared cells a phone has seen with its documents, hands them back, and erases them with the rest', async () => {
    const cells = { scores: { r: { p: { 0: 5 } } }, junk: {} };
    await mount(buildDemoDataset(1_750_000_000_000), false);
    expect(mockUseDataSync.mock.lastCall?.[0].seen).toBeNull();

    await change(() => mockUseDataSync.mock.lastCall?.[0].onSeen(cells));
    expect(mockUseDataSync.mock.lastCall?.[0].seen).toEqual(cells);
    await waitFor(() => expect(mockSaveDataset).toHaveBeenCalledWith(false, expect.objectContaining({ seenCells: cells })));

    // The same again isn't worth a write.
    const before = mockUseDataSync.mock.lastCall?.[0].seen;
    await change(() => mockUseDataSync.mock.lastCall?.[0].onSeen(JSON.parse(JSON.stringify(cells))));
    expect(mockUseDataSync.mock.lastCall?.[0].seen).toBe(before);

    await act(async () => store.eraseLiveData());
    await waitFor(() => expect(mockUseDataSync.mock.lastCall?.[0].seen).toBeNull());
  });

  it('hydrates demo data, derives active documents, persists edits, and adopts sync updates', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    await mount(data);

    expect(store).toMatchObject({
      ready: true,
      demoMode: true,
      group: expect.objectContaining({ id: data.activeGroupId }),
      round: expect.objectContaining({ id: data.openRoundIds[0] }),
      course: expect.any(Object),
      settlement: expect.any(Object),
      outing: expect.any(Object),
      outingSettlement: expect.any(Object),
    });
    expect(store.outingRounds).toEqual(expect.any(Array));
    expect(mockUseDataSync).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));

    const syncOptions = mockUseDataSync.mock.calls.at(-1)?.[0];
    const replacement = { groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] };
    await change(() => takes(replacement));
    expect(store.groups).toEqual([]);
    await change(() => syncOptions?.onSharedData({ ...replacement, groups: data.groups }));
    expect(store.groups).toEqual(data.groups);

    await change(() => store.createCourse(makeCourse('Persist me', 9)));
    await new Promise((resolve) => setTimeout(resolve, 275));
    expect(mockSaveDataset).toHaveBeenCalled();
    expect(mockSaveSettings).toHaveBeenCalled();
  });

  it('seeds an empty demo dataset but leaves an empty live dataset empty', async () => {
    const empty: Dataset = {
      groups: [],
      courses: [],
      rounds: [],
      outings: [],
      clubs: [],
      usualScore: null,
      tournament: {},
      tournamentNext: false,
      marks: [],
      activeGroupId: null,
      openRoundIds: [],
      activeOutingId: null,
      cardRoundId: null,
    };
    await mount(empty, true);
    expect(store.groups.length).toBeGreaterThan(0);
    expect(mockSaveDataset).toHaveBeenCalledWith(true, expect.objectContaining({ groups: expect.any(Array) }));

    await mount(empty, false);
    expect(store).toMatchObject({ groups: [], group: null, round: null, course: null, outing: null });
    expect(mockUseDataSync).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true }));
  });

  it('switches datasets, resets demo data, and erases live data only in the matching mode', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    await mount(data);

    mockLoadDataset.mockResolvedValueOnce(stored(data));
    await change(() => store.setDemoMode(false));
    await waitFor(() => expect(store.demoMode).toBe(false));
    expect(mockSaveSettings).toHaveBeenCalledWith(expect.objectContaining({ demoMode: false }));

    mockLoadDataset.mockResolvedValueOnce(stored(data));
    await change(() => store.resetDemoData());
    await waitFor(() => expect(mockClearDataset).toHaveBeenCalledWith(true));
    expect(mockLoadDataset).toHaveBeenCalledTimes(2);

    await change(() => store.eraseLiveData());
    await waitFor(() => expect(store.groups).toEqual([]));
    expect(mockClearDataset).toHaveBeenCalledWith(false);

    mockLoadDataset.mockResolvedValueOnce(stored(data));
    await change(() => store.setDemoMode(true));
    await waitFor(() => expect(store.demoMode).toBe(true));
    const groups = store.groups;
    await change(() => store.eraseLiveData());
    await waitFor(() => expect(mockClearDataset).toHaveBeenLastCalledWith(false));
    expect(store.groups).toBe(groups);

    mockLoadDataset.mockResolvedValueOnce(stored(data));
    await change(() => store.resetDemoData());
    await waitFor(() => expect(mockClearDataset).toHaveBeenLastCalledWith(true));
    expect(store.groups.length).toBeGreaterThan(0);
  });

  it('gives each group its own open round, both ways across a switch', async () => {
    await mount();
    const dogs = store.group!;
    const dogsRound = store.round!;
    const dogsSettlement = store.settlement!;
    expect(dogsRound.groupId).toBe(dogs.id);
    const society = store.groups.find((g) => g.id !== dogs.id)!;

    // The society has no open round of its own on the phone: it offers Start a round.
    await change(() => store.setActiveGroup(society.id));
    expect(store.group?.id).toBe(society.id);
    expect(store.round).toBeNull();
    expect(store.settlement).toBeNull();

    // It can start one while the Dogs' round stays open.
    const societyRound = makeRound(society, store.courses[0]);
    await change(() => store.startRound(societyRound));
    expect(store.round?.id).toBe(societyRound.id);
    expect(store.roundGroup?.id).toBe(society.id);
    await change(() => store.setScore(society.players[0].id, 0, 5));
    expect(store.rounds.find((r) => r.id === dogsRound.id)?.status).toBe('active');

    // Back to the Dogs: their round, with its scores, untouched.
    await change(() => store.setActiveGroup(dogs.id));
    expect(store.round?.id).toBe(dogsRound.id);
    expect(store.round?.scores).toEqual(dogsRound.scores);
    expect(store.settlement).toEqual(dogsSettlement);
    expect(store.roundGroup?.id).toBe(dogs.id);

    // And the society's round is still there when it comes back.
    await change(() => store.setActiveGroup(society.id));
    expect(store.round?.id).toBe(societyRound.id);
    expect(store.round?.scores[society.players[0].id]?.[0]).toBe(5);
  });

  it("keeps a card and an outing's rounds with their own group", async () => {
    await mount();
    const dogs = store.group!;
    const dogsRoundId = store.activeRoundId!;
    const society = store.groups.find((g) => g.id !== dogs.id)!;
    const ids = dogs.players.slice(0, 2).map((p) => p.id);
    const card = makeRound(dogs, store.courses[0], ids, { entry: 'card' });
    await change(() => store.startCard(card));

    // The Dogs' card waits behind a switch, and nothing typed in the society lands on it.
    await change(() => store.setActiveGroup(society.id));
    expect(store.round).toBeNull();
    await change(() => store.setScore(ids[0], 0, 9));
    expect(store.rounds.find((r) => r.id === card.id)?.scores[ids[0]]?.[0]).not.toBe(9);

    // Opening one of the society's outing rounds makes it the society's open round.
    const outing = store.outings.find((o) => o.groupId === society.id)!;
    await change(() => store.setActiveGroup(dogs.id));
    expect(store.round?.id).toBe(card.id);
    await change(() => store.setActiveRound(outing.roundIds[1]));
    expect(store.group?.id).toBe(society.id);
    expect(store.round?.id).toBe(outing.roundIds[1]);
    await change(() => store.setActiveRound(outing.roundIds[0]));
    expect(store.openRoundIds).toEqual([dogsRoundId, outing.roundIds[0]]);

    // Finishing the society's day closes its round only.
    await change(() => store.completeOuting(outing.id));
    expect(store.round).toBeNull();
    expect(store.openRoundIds).toEqual([dogsRoundId]);
    await change(() => store.setActiveGroup(dogs.id));
    expect(store.round?.id).toBe(card.id);
    await change(() => store.discardCard());
    expect(store.round?.id).toBe(dogsRoundId);

    // No round closes the active group's open round; with none open, nothing changes.
    await change(() => store.setActiveRound(null));
    expect(store.round).toBeNull();
    expect(store.openRoundIds).toEqual([]);
    const before = store.openRoundIds;
    await change(() => store.setActiveRound(null));
    expect(store.openRoundIds).toBe(before);
  });

  it('covers group, player, course, and round lifecycle branches', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    await mount(data);
    const originalGroup = store.group!;
    const originalCourse = store.course!;
    const originalRound = store.round!;

    let createdGroup = null as ReturnType<AppStore['createGroup']> | null;
    await change(() => {
      createdGroup = store.createGroup('New group');
    });
    expect(createdGroup?.players).toEqual([]);
    await change(() => store.updateGroup(createdGroup!.id, { subtitle: 'Updated' }));
    await change(() => store.updateGroup('missing', { subtitle: 'Ignored' }));
    await change(() => store.setActiveGroup(originalGroup.id));

    const added = makePlayer('Added Player', 5);
    await change(() => store.addPlayer(createdGroup!.id, added));
    expect(store.groups.find((g) => g.id === createdGroup!.id)?.youId).toBe(added.id);
    await change(() => store.addPlayer(createdGroup!.id, makePlayer('Second', 6)));
    await change(() => store.addPlayer('missing', makePlayer('Ignored', 7)));
    await change(() => store.updatePlayer(createdGroup!.id, added.id, { name: 'Renamed' }));
    await change(() => store.updatePlayer(createdGroup!.id, 'missing', { name: 'Ignored' }));
    await change(() => store.updatePlayer('missing', added.id, { name: 'Ignored' }));
    await change(() => store.removePlayer(createdGroup!.id, added.id));
    await change(() => store.removePlayer('missing', added.id));

    const createdCourse = makeCourse('Created', 9);
    await change(() => store.createCourse(createdCourse));
    await change(() => store.updateCourse(createdCourse.id, { name: 'Renamed course' }));
    await change(() => store.updateCourse('missing', { name: 'Ignored' }));
    await change(() => store.updateHole(createdCourse.id, createdCourse.tees[0].id, 0, { par: 5 }));
    await change(() => store.updateHole('missing', 'missing', 0, { par: 3 }));
    await change(() => store.deleteCourse(createdCourse.id));
    await change(() => store.deleteCourse('missing'));

    const createdRound = makeRound(originalGroup, originalCourse);
    await change(() => store.startRound(createdRound));
    await change(() => store.completeRound('missing'));
    await change(() => store.completeRound(createdRound.id));
    expect(store.activeRoundId).toBeNull();
    await change(() => store.reopenRound(createdRound.id));
    await change(() => store.deleteRound('missing'));
    await change(() => store.deleteRound(createdRound.id));
    expect(store.activeRoundId).toBeNull();
    await change(() => store.setActiveRound(originalRound.id));

    await change(() => store.deleteGroup(createdGroup!.id));
    await change(() => store.deleteGroup(originalGroup.id));
    expect(store.groups.every((group) => group.id !== originalGroup.id)).toBe(true);
  });

  it('edits scores and every game option, including no-op and boundary branches', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    await mount(data);
    const round = store.round!;
    const playerId = round.playerIds[0];

    await change(() => store.setActiveRound(null));
    await change(() => store.setScore(playerId, 0, 4));
    await change(() => store.setActiveRound('missing'));
    await change(() => store.setScore(playerId, 0, 4));
    await change(() => store.setActiveRound(round.id));

    await change(() => store.setScore('new-player', 0, 4));
    await change(() => store.setScore(playerId, 0, null));
    await change(() => store.bumpScore(playerId, 0, 1));
    await change(() => store.bumpScore(playerId, 0, -10));
    await change(() => store.bumpScore(playerId, 0, 100));
    await change(() => store.setPops(playerId, -2));
    await change(() => store.setPops(playerId, 99.7));

    await change(() => store.toggleJunk(0, playerId, 'greenie'));
    await change(() => store.toggleJunk(0, playerId, 'greenie'));
    await change(() => store.toggleGame('skins'));
    await change(() => store.setOptions({ teams: [] }));
    await change(() => store.toggleGame('bestball'));
    await change(() => store.toggleGame('bestball'));
    await change(() => store.toggleGame('vegas'));
    await change(() => store.setStake('skins', -4.2));
    await change(() => store.setOptions({ vegasFlipOnBirdie: true }));
    await change(() => store.addPress(playerId, round.playerIds[1], 0));
    const pressId = store.round!.presses[0].id;
    await change(() => store.removePress('missing'));
    await change(() => store.removePress(pressId));
    await change(() => store.setWolfPick(2, playerId, null));
    await change(() => store.setWolfPick(1, playerId, round.playerIds[1]));
    await change(() => store.setWolfPick(2, playerId, round.playerIds[1]));
    await change(() => store.setRoundPlayers([playerId]));

    expect(store.round).toMatchObject({ playerIds: [playerId] });
  });

  it('manages outings, field entrants, playing groups, and completion branches', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    await mount(data);
    const group = store.group!;
    const course = store.course!;

    await change(() => store.setActiveOuting(null));
    await change(() => store.updateOuting({ name: 'Ignored' }));
    await change(() => store.setActiveOuting('missing'));
    await change(() => store.updateOuting({ name: 'Ignored' }));

    const outing = makeOuting(group, course, { name: 'New outing' });
    const includesYou = makeRound(group, course, [group.youId!], { outingId: outing.id, name: 'You' });
    const other = makeRound(group, course, [group.players[1].id], { outingId: outing.id, name: 'Other' });
    outing.roundIds = [other.id, includesYou.id];
    await change(() => store.startOuting(outing, [other, includesYou]));
    expect(store.activeRoundId).toBe(includesYou.id);
    await change(() => store.updateOuting({ name: 'Renamed outing' }));
    await change(() => store.setFieldGame('fieldSkins', { on: true, buyIn: 200 }));
    await change(() => store.toggleFieldEntrant('fieldSkins', group.players[0].id));
    await change(() => store.toggleFieldEntrant('fieldSkins', group.players[0].id));

    await change(() =>
      store.setOutingGroups([
        { roundId: other.id, name: 'First', teeTime: '08:00', playerIds: [group.players[1].id] },
        { roundId: includesYou.id, name: 'Second', teeTime: null, playerIds: [group.players[0].id] },
      ]),
    );
    await change(() =>
      store.setOutingGroups([{ roundId: 'missing', name: 'Missing', teeTime: null, playerIds: [] }]),
    );
    await change(() => store.completeOuting('missing'));
    await change(() => store.completeOuting(outing.id));
    expect(store.activeOutingId).toBeNull();

    const noYou = makeOuting(group, course);
    const onlyOther = makeRound(group, course, [group.players[1].id], { outingId: noYou.id });
    await change(() => store.startOuting(noYou, [onlyOther]));
    expect(store.activeRoundId).toBe(onlyOther.id);
    const empty = makeOuting(group, course);
    // An outing with no rounds leaves the group's open round as it was.
    await change(() => store.startOuting(empty, []));
    expect(store.activeRoundId).toBe(onlyOther.id);
  });

  it('abandons a round: out of the ledger, closed here, kept as played, and reopenable', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    const group = data.groups.find((candidate) => candidate.id === data.activeGroupId)!;
    const active = data.rounds.find((round) => round.id === data.openRoundIds[0])!;
    const player = active.playerIds[0];
    await mount(data);
    const counted = buildSeason(group, store.rounds, store.courses).roundsCounted;

    await change(() => store.abandonRound('missing'));
    await change(() => store.abandonRound(active.id));
    const abandoned = store.rounds.find((round) => round.id === active.id)!;
    expect(abandoned.status).toBe('abandoned');
    expect(abandoned.completedAt).toEqual(expect.any(Number));
    expect(abandoned.scores).toEqual(active.scores);
    expect(store.activeRoundId).not.toBe(active.id);
    expect(buildSeason(group, store.rounds, store.courses).roundsCounted).toBe(counted);

    // A kept round stays as it was played, like a posted one.
    await change(() => store.removePlayer(group.id, player));
    expect(store.rounds.find((round) => round.id === active.id)?.playerIds).toContain(player);

    await change(() => store.reopenRound(active.id));
    const reopened = store.rounds.find((round) => round.id === active.id)!;
    expect(reopened.status).toBe('active');
    expect(reopened.completedAt).toBeNull();
    expect(store.activeRoundId).toBe(active.id);

    // A round abandoned while it fills the card slot leaves the slot, as posting does.
    const card = makeRound(store.group!, store.courses[0], store.group!.players.slice(0, 2).map((p) => p.id), {
      entry: 'card',
    });
    await change(() => store.startCard(card));
    expect(store.cardRoundId).toBe(card.id);
    await change(() => store.abandonRound(card.id));
    expect(store.cardRoundId).toBeNull();
  });

  it('reconciles a removed player only from active rounds and supports course fallbacks', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    const group = data.groups.find((candidate) => candidate.id === data.activeGroupId)!;
    const player = group.players[0];
    const active = data.rounds.find((round) => round.id === data.openRoundIds[0])!;
    const completed: Round = { ...active, id: 'completed', status: 'completed', completedAt: 1 };
    const otherGroup = { ...active, id: 'other-group', groupId: 'elsewhere' };
    const absent = { ...active, id: 'absent', playerIds: active.playerIds.filter((id) => id !== player.id) };
    await mount(data);

    await change(() => store.startRound(completed));
    await change(() => store.startRound(otherGroup));
    await change(() => store.startRound(absent));
    await change(() => store.setActiveRound(active.id));

    await change(() => store.removePlayer(group.id, player.id));
    expect(store.rounds.find((round) => round.id === active.id)?.playerIds).not.toContain(player.id);
    expect(store.rounds.find((round) => round.id === completed.id)?.playerIds).toContain(player.id);

    const noCourse = { ...store.rounds[0], id: 'no-course', courseId: 'missing' };
    await change(() => store.startRound(noCourse));
    await change(() => store.bumpScore(noCourse.playerIds[0], 0, 1));
    await change(() => store.setRoundPlayers(noCourse.playerIds));
    expect(store.course).toBeNull();
  });

  it('moves a blank score off par on the first tap: a bogey up, a birdie down', async () => {
    await mount();
    const [ann, bob] = store.round!.playerIds;
    const par = store.course!.tees[0].holes[0].par;
    await change(() => store.setScore(ann, 0, null));
    await change(() => store.setScore(bob, 0, null));
    // The tightest max there is, double bogey, still leaves the first + its bogey.
    await change(() => store.setOptions({ maxScore: 'double_bogey' }));

    await change(() => store.bumpScore(ann, 0, 1));
    await change(() => store.bumpScore(bob, 0, -1));

    expect(store.round!.scores[ann][0]).toBe(par + 1);
    expect(store.round!.scores[bob][0]).toBe(par - 1);
  });

  it("moves off the par of a player's own tee, and never below 1", async () => {
    await mount();
    const course = store.course!;
    const [ann, bob] = store.round!.playerIds;
    expect(course.tees[0].holes[0].par).not.toBe(3);
    let gold: ReturnType<AppStore['addTee']> = null;
    await change(() => {
      gold = store.addTee(course.id, course.tees[0].id, 'Gold');
    });
    await change(() => store.updateHole(course.id, gold!.id, 0, { par: 3 }));
    await change(() => store.updateHole(course.id, gold!.id, 1, { par: 1 }));
    await change(() => store.setPlayerTee(ann, gold!.id));
    await change(() => store.setScore(ann, 0, null));
    await change(() => store.setScore(ann, 1, null));
    await change(() => store.setScore(bob, 0, null));

    await change(() => store.bumpScore(ann, 0, 1));
    await change(() => store.bumpScore(ann, 1, -1));
    await change(() => store.bumpScore(bob, 0, 1));

    expect(store.round!.scores[ann][0]).toBe(4);
    expect(store.round!.scores[ann][1]).toBe(1);
    expect(store.round!.scores[bob][0]).toBe(course.tees[0].holes[0].par + 1);
  });

  it('holds the stepper at the max, records pick-ups, and keeps an outing on one rule', async () => {
    await mount();
    const round = store.round!;
    const playerId = round.playerIds[0];
    const par = store.course!.tees[0].holes[0].par;

    await change(() => store.setOptions({ maxScore: 'double_bogey' }));
    await change(() => store.setScore(playerId, 0, par + 1));
    await change(() => store.bumpScore(playerId, 0, 1));
    await change(() => store.bumpScore(playerId, 0, 1));
    expect(store.round!.scores[playerId][0]).toBe(par + 2);

    await change(() => store.setPickedUp(playerId, 0, true));
    expect(store.round!.pickups[`0:${playerId}`]).toBe(true);
    expect(store.round!.scores[playerId][0]).toBeNull();
    await change(() => store.setScore(playerId, 0, par));
    expect(store.round!.pickups[`0:${playerId}`]).toBeUndefined();
    await change(() => store.setPickedUp(playerId, 0, true));
    // A tap on the stepper from a pick-up moves off par, like a blank box, and ends the pick-up.
    await change(() => store.bumpScore(playerId, 0, -1));
    expect(store.round!.pickups[`0:${playerId}`]).toBeUndefined();
    expect(store.round!.scores[playerId][0]).toBe(par - 1);
    await change(() => store.setPickedUp(playerId, 0, false));
    expect(store.round!.scores[playerId][0]).toBe(par - 1);

    await change(() => store.setActiveOuting(store.outings[0].id));
    const outing = store.outing!;
    await change(() => store.updateOuting({ maxScore: 'net_double_bogey' }));
    const inOuting = store.rounds.filter((r) => r.outingId === outing.id);
    expect(inOuting.length).toBeGreaterThan(0);
    expect(inOuting.every((r) => r.options.maxScore === 'net_double_bogey')).toBe(true);
  });

  it('runs a press to the end of the nine it was fired on, at the Nassau stake', async () => {
    await mount();
    expect(store.course!.tees[0].holes).toHaveLength(18);
    const [a, b] = store.round!.playerIds;
    await change(() => store.setStake('nassau', 700));
    await change(() => store.addPress(a, b, 2));
    await change(() => store.addPress(b, a, 11));
    expect(store.round!.presses.slice(-2)).toEqual([
      expect.objectContaining({ by: a, against: b, startHole: 2, endHole: 8, stake: 700 }),
      expect.objectContaining({ by: b, against: a, startHole: 11, endHole: 17, stake: 700 }),
    ]);
  });

  it('clears a hole’s Wolf pick rather than leaving a lone wolf behind', async () => {
    await mount();
    const [a, b] = store.round!.playerIds;
    await change(() => store.setWolfPick(0, a, b));
    await change(() => store.setWolfPick(1, b, null));
    await change(() => store.clearWolfPick(0));
    expect(store.round!.wolfPicks).toEqual([{ hole: 1, wolf: b, partner: null }]);
  });

  it('settles a card with presses and Wolf picks exactly as the same round played live', async () => {
    await mount();
    const group = store.group!;
    const course = store.courses[0];
    const ids = group.players.slice(0, 3).map((p) => p.id);
    const holes = course.tees[0].holes.length;
    const play = async () => {
      for (const key of ['nassau', 'wolf'] as const) {
        if (!store.round!.games[key].on) await change(() => store.toggleGame(key));
      }
      for (const [i, id] of ids.entries()) {
        for (let h = 0; h < holes; h++) await change(() => store.setScore(id, h, 3 + ((h + i) % 3)));
      }
      await change(() => store.addPress(ids[0], ids[1], 3));
      await change(() => store.addPress(ids[2], ids[0], 12));
      for (let h = 0; h < holes; h++) {
        await change(() => store.setWolfPick(h, ids[h % 3], h % 4 === 0 ? null : ids[(h + 1) % 3]));
      }
    };

    await change(() => store.startRound(makeRound(group, course, ids)));
    await play();
    const live = store.settlement!;

    const card = makeRound(group, course, ids, { entry: 'card', playedOn: new Date(2026, 8, 19, 12).getTime() });
    await change(() => store.startCard(card));
    await play();
    expect(store.round!.id).toBe(card.id);
    const settled = store.settlement!;
    const lines = (key: string) => settled.games.find((g) => g.key === key)!.lines.map((l) => l.text);
    expect(lines('nassau').filter((t) => t.startsWith('Press from'))).toHaveLength(2);
    expect(lines('wolf').filter((t) => t.startsWith('Hole '))).not.toHaveLength(0);
    expect(settled).toEqual(live);
  });

  it('enters a finished card beside the live round, then saves or discards it', async () => {
    await mount();
    const liveId = store.activeRoundId!;
    const group = store.group!;
    const course = store.courses[0];
    const saturday = new Date(2026, 8, 19, 12).getTime();
    const ids = group.players.slice(0, 2).map((p) => p.id);
    const card = makeRound(group, course, ids, { entry: 'card', playedOn: saturday });

    await change(() => store.startCard(card));
    expect(store.round!.id).toBe(card.id);
    expect(store.activeRoundId).toBe(liveId);

    await change(() => store.setScore(ids[0], 0, 5));
    await change(() => store.addPress(ids[0], ids[1], 0));
    await change(() => store.setWolfPick(0, ids[0], null));
    expect(store.round!.presses).toEqual([expect.objectContaining({ by: ids[0], against: ids[1], startHole: 0 })]);
    expect(store.round!.wolfPicks).toEqual([{ hole: 0, wolf: ids[0], partner: null }]);
    expect(store.rounds.find((r) => r.id === liveId)!.scores[ids[0]]?.[0]).not.toBe(5);

    await change(() => store.saveCard(true));
    const saved = store.rounds.find((r) => r.id === card.id)!;
    expect(saved).toMatchObject({ status: 'completed', completedAt: saturday });
    expect(saved.pickups[`0:${ids[1]}`]).toBe(true);
    expect(saved.pickups[`0:${ids[0]}`]).toBeUndefined();
    expect(Object.keys(saved.pickups)).toHaveLength(course.tees[0].holes.length * 2 - 1);
    expect(store.cardRoundId).toBeNull();
    expect(store.round!.id).toBe(liveId);

    const second = makeRound(group, course, ids, { entry: 'card', playedOn: saturday });
    await change(() => store.startCard(second));
    await change(() => store.setActiveRound(liveId));
    await change(() => store.setActiveRound(second.id));
    expect(store.cardRoundId).toBe(second.id);
    expect(store.activeRoundId).toBe(liveId);
    await change(() => store.saveCard(false));
    expect(store.rounds.find((r) => r.id === second.id)!.pickups).toEqual({});

    const third = makeRound(group, course, ids, { entry: 'card', playedOn: saturday });
    await change(() => store.startCard(third));
    await change(() => store.completeRound(third.id));
    expect(store.rounds.find((r) => r.id === third.id)!.completedAt).toBe(saturday);
    expect(store.cardRoundId).toBeNull();

    const fourth = makeRound(group, course, ids, { entry: 'card', playedOn: saturday });
    await change(() => store.startCard(fourth));
    await change(() => store.discardCard());
    expect(store.rounds.some((r) => r.id === fourth.id)).toBe(false);
    expect(store.round!.id).toBe(liveId);
    await change(() => store.saveCard(true));
    await change(() => store.discardCard());
    await waitFor(() =>
      expect(mockSaveDataset).toHaveBeenLastCalledWith(true, expect.objectContaining({ cardRoundId: null })),
    );
  });

  it('calculates pops from handicap indexes when a round starts', async () => {
    const [ann, bob, cal] = await startIndexedRound();
    // Off the low man: Ann 10 − 4, Bob is the low man, Cal has no index and keeps 0.
    expect(store.round!.pops).toEqual({ [ann]: 6, [bob]: 0, [cal]: 0 });
  });

  it('calculates pops for a finished card as well', async () => {
    const [ann, bob, cal] = await startIndexedRound();
    const card = makeRound(store.group!, store.course!, undefined, { entry: 'card', playedOn: 1_700_000_000_000 });
    await change(() => store.startCard(card));
    const saved = store.rounds.find((r) => r.id === card.id)!;
    expect(saved.pops).toEqual({ [ann]: 6, [bob]: 0, [cal]: 0 });
  });

  it('keeps typed pops until the round is recalculated from handicaps', async () => {
    const [ann, bob, cal] = await startIndexedRound();
    await change(() => store.setPops(ann, 9));
    await change(() => store.setPops(cal, 3));
    await change(() => store.setOptions({ strokes: 'full' }));
    expect(store.round!.pops).toEqual({ [ann]: 9, [bob]: 0, [cal]: 3 });

    await change(() => store.recalculatePops());
    // Full handicaps; Cal has no index and keeps the 3 typed in.
    expect(store.round!.pops).toEqual({ [ann]: 10, [bob]: 4, [cal]: 3 });
  });

  it('lets typed pops go below zero only on full handicaps', async () => {
    const [ann] = await startIndexedRound();
    await change(() => store.setPops(ann, -2));
    expect(store.round!.pops[ann]).toBe(0);
    await change(() => store.setOptions({ strokes: 'full' }));
    await change(() => store.setPops(ann, -2));
    expect(store.round!.pops[ann]).toBe(-2);
  });

  it('gives the demo players indexes that recalculate to the pops the demo round already has', async () => {
    await mount();
    const everyone = store.groups.flatMap((g) => g.players);
    expect(everyone.every((p) => p.handicapIndex != null && p.handicapUpdatedAt != null)).toBe(true);
    const before = { ...store.round!.pops };
    await change(() => store.recalculatePops());
    expect(store.round!.pops).toEqual(before);

    // The demo outing's groups are off the low man in the whole field.
    const outing = store.outings[0];
    await change(() => store.setActiveOuting(outing.id));
    await change(() => store.setActiveRound(outing.roundIds[2]));
    const inOuting = { ...store.round!.pops };
    await change(() => store.recalculatePops());
    expect(store.round!.pops).toEqual(inOuting);
  });

  it('keeps a round on the course version it started on while the course changes, and moves it to a tee added since (#377)', async () => {
    await startIndexedRound();
    const course = store.course!;
    const round = store.round!;
    expect(round.courseVersion).toBe(course.version ?? 1);
    const startedOn = round.courseVersion!;
    const before = settleRound(round, course, store.roundGroup!.players);

    // A par and a stroke index change: the course moves on, and the round doesn't.
    await change(() => store.updateHole(course.id, course.tees[0].id, 0, { par: 3, strokeIndex: 18 }));
    const changed = store.course!;
    expect(changed.version).toBe(startedOn + 1);
    expect(changed.versions?.at(-1)).toEqual({ version: startedOn, tees: course.tees });
    expect(store.round!.courseVersion).toBe(startedOn);
    expect(settleRound(store.round!, changed, store.roundGroup!.players)).toEqual(before);

    // A rename is no version.
    await change(() => store.updateCourse(course.id, { name: 'Renamed Links' }));
    expect(store.course!.version).toBe(startedOn + 1);

    // A tee added since the round started puts the round on the course as it is now,
    // whether it's a player's tee or the round's.
    let red!: ReturnType<AppStore['addTee']>;
    await change(() => {
      red = store.addTee(course.id, course.tees[0].id, 'Red');
    });
    await change(() => store.setPlayerTee(store.round!.playerIds[0], red!.id));
    expect(store.round!.courseVersion).toBe(store.course!.version);
    let gold!: ReturnType<AppStore['addTee']>;
    await change(() => {
      gold = store.addTee(course.id, course.tees[0].id, 'Gold');
    });
    await change(() => store.setRoundTee(gold!.id));
    expect(store.round!.courseVersion).toBe(store.course!.version);
  });

  it("takes a player's own tee as the round's, at the round's version, even after the course's first tee has gone (#377)", async () => {
    const [ann] = await startIndexedRound();
    const course = store.course!;
    const first = course.tees[0];
    expect(store.round!.teeId).toBeNull();
    // A second tee, then the first one deleted: the course's first tee is now another one,
    // while the round still plays its own version, whose first tee is the old one.
    await change(() => {
      store.addTee(course.id, first.id, 'Red');
    });
    await change(() => {
      expect(store.deleteTee(course.id, first.id)).toBe(true);
    });
    expect(store.course!.tees[0].id).not.toBe(first.id);

    await change(() => store.setPlayerTee(ann, first.id));
    expect(store.round!.playerTees[ann]).toBeUndefined();
  });

  it('flags a tee change instead of recalculating, until recalculated', async () => {
    const [ann, bob] = await startIndexedRound();
    const course = store.course!;
    let red!: ReturnType<AppStore['addTee']>;
    await change(() => {
      red = store.addTee(course.id, course.tees[0].id, 'Red');
    });
    await change(() => store.updateTee(course.id, red!.id, { slope: 113, rating: 70 }));
    expect(teesChanged(store.round!, store.course!)).toEqual([]);

    await change(() => store.setPlayerTee(ann, red!.id));
    expect(store.round!.pops[ann]).toBe(6);
    expect(teesChanged(store.round!, store.course!)).toEqual([ann]);

    await change(() => store.recalculatePops());
    // Red plays two shots easier: Ann 10 − 2 = 8, less Bob's 4.
    expect(store.round!.pops).toMatchObject({ [ann]: 4, [bob]: 0 });
    expect(teesChanged(store.round!, store.course!)).toEqual([]);
  });

  it('takes an outing off the low man in the whole field, and locks its handicap rules', async () => {
    await mount();
    const course = makeCourse('Handicap Links');
    await change(() => store.createCourse(course));
    await change(() => store.updateTee(course.id, course.tees[0].id, { slope: 113, rating: 72 }));
    let group!: ReturnType<AppStore['createGroup']>;
    await change(() => {
      group = store.createGroup('Society');
    });
    const players = [
      makePlayer('Ann', 0, { handicapIndex: 10.0 }),
      makePlayer('Bob', 1, { handicapIndex: 4.0 }),
      makePlayer('Cal', 2, { handicapIndex: null }),
      makePlayer('Dee', 3, { handicapIndex: 2.0 }),
    ];
    for (const p of players) await change(() => store.addPlayer(group.id, p));
    const [ann, bob, cal, dee] = players.map((p) => p.id);
    const withPlayers = store.groups.find((g) => g.id === group.id)!;
    const saved = store.courses.find((c) => c.id === course.id)!;
    const outing = makeOuting(withPlayers, saved);
    const first = makeRound(withPlayers, saved, [ann, cal], { outingId: outing.id });
    const second = makeRound(withPlayers, saved, [bob, dee], { outingId: outing.id });
    outing.roundIds = [first.id, second.id];

    await change(() => store.startOuting(outing, [first, second]));
    // Dee's 2 is the lowest in the field, so Ann gets 8 even though she is the low man in her own group.
    const pops = () => Object.assign({}, ...store.rounds.filter((r) => r.outingId === outing.id).map((r) => r.pops));
    expect(pops()).toEqual({ [ann]: 8, [cal]: 0, [bob]: 2, [dee]: 0 });

    await change(() => store.setActiveOuting(outing.id));
    await change(() => store.updateOuting({ allowance: 90 }));
    const inOuting = store.rounds.filter((r) => r.outingId === outing.id);
    expect(inOuting.every((r) => r.options.allowance === 90)).toBe(true);
    // Changing the rule never recalculates by itself.
    expect(pops()[ann]).toBe(8);

    // Ann's group recalculates against the field: 90% of 10 is 9, less Dee's 90% of 2 (1.8 → 2).
    expect(store.round!.id).toBe(first.id);
    await change(() => store.recalculatePops());
    expect(store.round!.pops).toEqual({ [ann]: 7, [cal]: 0 });
  });

  it('adds, edits and deletes tees, and puts the round and a player on one', async () => {
    await mount();
    const course = store.course!;
    const blue = course.tees[0];
    const red = course.tees[1];

    let copy: ReturnType<AppStore['addTee']> = null;
    await change(() => {
      copy = store.addTee(course.id, blue.id, 'Gold');
    });
    const gold = store.courses.find((c) => c.id === course.id)!.tees.find((t) => t.name === 'Gold')!;
    expect(copy).toEqual(gold);
    expect(gold.id).not.toBe(blue.id);
    expect(gold.holes).toEqual(blue.holes);
    expect(store.addTee('missing', blue.id, 'X')).toBeNull();

    await change(() => store.updateTee(course.id, gold.id, { slope: 140, rating: 73.4 }));
    await change(() => store.updateHole(course.id, gold.id, 0, { par: 5 }));
    const edited = store.courses.find((c) => c.id === course.id)!.tees.find((t) => t.id === gold.id)!;
    expect(edited).toMatchObject({ slope: 140, rating: 73.4 });
    expect(edited.holes[0].par).toBe(5);
    expect(store.courses.find((c) => c.id === course.id)!.tees[0].holes[0].par).toBe(blue.holes[0].par);

    const playerId = store.round!.playerIds[0];
    await change(() => store.setRoundTee(red.id));
    await change(() => store.setPlayerTee(playerId, gold.id));
    expect(store.round).toMatchObject({ teeId: red.id, playerTees: { [playerId]: gold.id } });
    await change(() => store.setPlayerTee(playerId, red.id));
    expect(store.round!.playerTees).toEqual({});

    // A tee a saved round plays from cannot go; neither can a course's last tee.
    expect(store.deleteTee(course.id, red.id)).toBe(false);
    let deleted = false;
    await change(() => {
      deleted = store.deleteTee(course.id, gold.id);
    });
    expect(deleted).toBe(true);
    expect(store.courses.find((c) => c.id === course.id)!.tees.map((t) => t.id)).toEqual([blue.id, red.id]);
    const solo = makeCourse('Solo');
    await change(() => store.createCourse(solo));
    expect(store.deleteTee(solo.id, solo.tees[0].id)).toBe(false);
  });

  it('saves a hole\'s green on its course, replacing an earlier one', async () => {
    await mount();
    const course = store.course!;
    const other = makeCourse('Elsewhere');
    await change(() => store.createCourse(other));
    const green = { number: 3, middle: { lat: 45.5, lng: -122.6 }, front: null, back: null, source: 'marked' as const };
    await change(() => store.setGreen(course.id, green));
    expect(store.course!.greens).toEqual([green]);

    const moved = { ...green, middle: { lat: 45.6, lng: -122.7 } };
    await change(() => store.setGreen(course.id, moved));
    expect(store.course!.greens).toEqual([moved]);
    expect(store.courses.find((c) => c.id === other.id)!.greens).toEqual([]);

    await change(() => store.setGreens(course.id, []));
    expect(store.course!.greens).toEqual([]);

    const bunker = { id: 'osm:way/1', kind: 'bunker' as const, hole: null, points: [{ lat: 45.5, lng: -122.6 }], source: 'osm' as const };
    await change(() => store.setFeatures(course.id, [bunker]));
    expect(store.course!.features).toEqual([bunker]);
    expect(store.courses.find((c) => c.id === other.id)!.features).toEqual([]);
  });

  it('keeps the owner\'s note on a hole, trimmed to fit, in hole order, and takes a blank one away', async () => {
    await mount();
    const course = store.course!;
    await change(() => store.setNote(course.id, 7, '  Blind tee shot, aim at the steeple.  '));
    await change(() => store.setNote(course.id, 2, 'x'.repeat(300)));
    expect(store.course!.notes.map((n) => n.number)).toEqual([2, 7]);
    expect(store.course!.notes[1].text).toBe('Blind tee shot, aim at the steeple.');
    expect(store.course!.notes[0].text).toHaveLength(280);
    await change(() => store.setNote(course.id, 7, 'Driver off the deck.'));
    expect(store.course!.notes.find((n) => n.number === 7)!.text).toBe('Driver off the deck.');
    await change(() => store.setNote(course.id, 2, '   '));
    expect(store.course!.notes.map((n) => n.number)).toEqual([7]);
  });

  it("leaves the organiser's note on a hole alone when this golfer writes or removes their own (#380)", async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    const organisers = { number: 7, text: 'Blind tee shot, aim at the steeple.', by: 'organiser-account' };
    await mount({ ...data, courses: data.courses.map((c, i) => (i === 0 ? { ...c, notes: [organisers] } : c)) });
    const course = store.course!;
    await change(() => store.setNote(course.id, 7, 'Driver off the deck.'));
    expect(store.course!.notes).toEqual([{ number: 7, text: 'Driver off the deck.' }, organisers]);
    await change(() => store.setNote(course.id, 7, ''));
    expect(store.course!.notes).toEqual([organisers]);
  });

  it('fills an empty bag, adds clubs in their place, types carries and takes clubs out', async () => {
    await mount({ ...buildDemoDataset(1_750_000_000_000), clubs: [], marks: [] });
    const set = [
      { id: 'k1', name: 'Driver', carry: null },
      { id: 'k2', name: '9 iron', carry: null },
    ];
    await change(() => store.fillBag(set));
    expect(store.clubs).toEqual(set);
    // A full bag is not replaced by another.
    await change(() => store.fillBag([{ id: 'k9', name: 'PW', carry: null }]));
    expect(store.clubs).toEqual(set);

    await change(() => store.addClub('7 iron'));
    expect(store.clubs.map((c) => c.name)).toEqual(['Driver', '7 iron', '9 iron']);
    await change(() => store.setCarry('k1', 245));
    expect(store.clubs[0].carry).toBe(245);
    await change(() => store.removeClub('k2'));
    expect(store.clubs.map((c) => c.name)).toEqual(['Driver', '7 iron']);
  });

  describe('marking the ball (#295)', () => {
    const TEE = { lat: 32.899236, lng: -117.249958 };
    const FAIRWAY = { lat: 32.8985, lng: -117.2503 };

    it("hands its marks to sync, takes the account's, and keeps them when a shared outing comes in (#296)", async () => {
      const data = buildDemoDataset(1_750_000_000_000);
      await mount(data);
      const live = data.openRoundIds[0];
      await change(() => store.markBall(live, 3, { position: TEE, accuracy: 4 }, { kind: 'partial' }));
      const syncOptions = () => mockUseDataSync.mock.calls.at(-1)?.[0];
      expect(syncOptions()?.documents.marks).toBe(store.marks);

      const accounts: Mark = { id: 'm-account', roundId: live, hole: 2, position: FAIRWAY, accuracy: 6, at: 1, kind: 'green', clubId: null };
      await change(() => takes({ marks: [accounts] }));
      expect(store.marks).toEqual([accounts]);

      const documents = syncOptions()!.documents;
      await change(() => syncOptions()?.onSharedData({ ...documents, rounds: [...documents.rounds], marks: [] }));
      expect(store.marks).toEqual([accounts]);
      await waitFor(() => expect(mockSaveDataset).toHaveBeenLastCalledWith(true, expect.objectContaining({ marks: [accounts] })));
    });

    it('marks the ball with the club about to be hit, changes it, and undoes it', async () => {
      const data = buildDemoDataset(1_750_000_000_000);
      await mount(data);
      const live = data.openRoundIds[0];
      const driver = data.clubs[0];
      const seven = data.clubs.find((c) => c.name === '7 iron')!;
      expect(store.marks).toEqual([]);

      await change(() => store.markBall(live, 3, { position: TEE, accuracy: 4 }, { kind: 'full', clubId: driver.id }));
      expect(store.marks).toEqual([
        {
          id: expect.any(String),
          roundId: live,
          hole: 3,
          position: TEE,
          accuracy: 4,
          at: expect.any(Number),
          kind: 'full',
          clubId: driver.id,
        },
      ]);
      // No player id: only the bag's owner marks, and only their own ball.
      expect(store.marks[0]).not.toHaveProperty('playerId');

      await change(() => store.markBall(live, 3, { position: FAIRWAY, accuracy: null }, { kind: 'partial' }));
      const [first, second] = store.marks;
      expect(second).toMatchObject({ hole: 3, accuracy: null, kind: 'partial', clubId: null });

      await change(() => store.changeMark(second.id, { kind: 'full', clubId: seven.id }));
      expect(store.marks[1]).toMatchObject({ id: second.id, kind: 'full', clubId: seven.id, position: FAIRWAY });
      await change(() => store.changeMark(second.id, { kind: 'green' }));
      expect(store.marks[1]).toMatchObject({ kind: 'green', clubId: null });

      await change(() => store.undoMark(second.id));
      expect(store.marks).toEqual([first]);
      await waitFor(() => expect(mockSaveDataset).toHaveBeenLastCalledWith(true, expect.objectContaining({ marks: [first] })));
    });

    it('refuses a mark with no round, for a card being typed in, or with a club not in the bag', async () => {
      const data = buildDemoDataset(1_750_000_000_000);
      await mount(data);
      const fix = { position: TEE, accuracy: 4 };
      const driver = { kind: 'full' as const, clubId: data.clubs[0].id };

      let made: boolean | undefined;
      await change(() => {
        made = store.markBall('missing', 1, fix, driver);
      });
      expect(made).toBe(false);

      const card = makeRound(store.group!, store.courses[0], store.group!.players.slice(0, 2).map((p) => p.id), {
        entry: 'card',
      });
      await change(() => store.startCard(card));
      await change(() => {
        made = store.markBall(card.id, 1, fix, driver);
      });
      expect(made).toBe(false);
      await change(() => {
        made = store.markBall(data.openRoundIds[0], 1, fix, { kind: 'full', clubId: 'not-in-the-bag' });
      });
      expect(made).toBe(false);
      expect(store.marks).toEqual([]);
    });

    it('takes a round\'s marks when it is deleted, and a club\'s when it leaves the bag, and leaves them otherwise', async () => {
      const data = buildDemoDataset(1_750_000_000_000);
      await mount(data);
      const live = data.openRoundIds[0];
      const [driver, three] = data.clubs;
      const fix = { position: TEE, accuracy: 4 };
      await change(() => store.markBall(live, 1, fix, { kind: 'full', clubId: driver.id }));
      await change(() => store.markBall(live, 1, fix, { kind: 'full', clubId: three.id }));
      await change(() => store.markBall(live, 1, fix, { kind: 'green' }));
      expect(store.marks).toHaveLength(3);

      // Posting, abandoning and reopening keep them: the swings were real.
      await change(() => store.completeRound(live));
      await change(() => store.reopenRound(live));
      await change(() => store.abandonRound(live));
      expect(store.marks).toHaveLength(3);

      await change(() => store.removeClub(driver.id));
      expect(store.marks.map((m) => m.clubId)).toEqual([three.id, null]);

      await change(() => store.deleteRound(live));
      expect(store.marks).toEqual([]);
    });

    it('uses a club\'s tracked carry once it has five counting shots, and not before (#297)', async () => {
      const data = buildDemoDataset(1_750_000_000_000);
      const posted = data.rounds.find((r) => r.status === 'completed')!;
      const seven = data.clubs.find((c) => c.name === '7 iron')!;
      const eight = data.clubs.find((c) => c.name === '8 iron')!;
      // Due north from the tee: the demo's courses have no map, so every lie reads as rough.
      const north = frame(TEE, 0);
      const fix = (yards: number) => north.toLatLng([0, yards * 0.9144]);
      let at = 1;
      const shot = (clubId: string, yards: number): Mark[] => [
        { id: `m${at}`, roundId: posted.id, hole: 1, position: fix(0), accuracy: 4, at: at++, kind: 'full', clubId },
        { id: `m${at}`, roundId: posted.id, hole: 1, position: fix(yards), accuracy: 4, at: at++, kind: 'partial', clubId: null },
      ];
      // 152.25 yards, less a short iron's roll in rough (1.5%), is a 150-yard carry. Four 8 irons aren't enough.
      const marks = [...Array.from({ length: 5 }, () => shot(seven.id, 152.25)), ...Array.from({ length: 4 }, () => shot(eight.id, 142))].flat();
      await mount({ ...data, marks });

      await change(() => store.takeTrackedCarry(eight.id));
      expect(store.clubs.find((c) => c.id === eight.id)!.carry).toBe(eight.carry);
      await change(() => store.takeTrackedCarry(seven.id));
      expect(store.clubs.find((c) => c.id === seven.id)!.carry).toBe(150);
      await waitFor(() =>
        expect(mockSaveDataset).toHaveBeenLastCalledWith(true, expect.objectContaining({ clubs: expect.arrayContaining([{ ...seven, carry: 150 }]) })),
      );
    });

    it('deletes a tracked shot, keeping its mark as the end of the shot before it (#298)', async () => {
      const data = buildDemoDataset(1_750_000_000_000);
      const posted = data.rounds.find((r) => r.status === 'completed')!;
      const seven = data.clubs.find((c) => c.name === '7 iron')!;
      const driver = data.clubs.find((c) => c.name === 'Driver')!;
      const north = frame(TEE, 0);
      const fix = (yards: number) => north.toLatLng([0, yards * 0.9144]);
      let at = 1;
      const markAt = (hole: number, yards: number, kind: Mark['kind'], clubId: string | null = null): Mark => ({
        id: `m${at}`,
        roundId: posted.id,
        hole,
        position: fix(yards),
        accuracy: 4,
        at: at++,
        kind,
        clubId,
      });
      // Hole 1: a 250-yard drive, then a 150-yard 7 iron to the green. Four more 7 irons on hole 2 make five.
      const drive = markAt(1, 0, 'full', driver.id);
      const approach = markAt(1, 250, 'full', seven.id);
      const marks = [drive, approach, markAt(1, 400, 'green')];
      for (let i = 0; i < 4; i++) marks.push(markAt(2, 0, 'full', seven.id), markAt(2, 152.25, 'partial'));
      await mount({ ...data, marks });
      const tracked = () => trackedShots(store);
      expect(tracked()[seven.id].trackedCarry).toBe(150);

      await change(() => store.deleteTrackedShot(approach.id));
      expect(tracked()[seven.id]).toMatchObject({ counting: 4, trackedCarry: null });
      expect(tracked()[seven.id].shots.map((s) => s.start.id)).not.toContain(approach.id);
      expect(tracked()[driver.id].shots[0]).toMatchObject({ yards: expect.closeTo(250, 0), finish: { id: approach.id, kind: 'partial', clubId: null } });
    });

    it('takes the marks of a deleted group\'s rounds', async () => {
      const data = buildDemoDataset(1_750_000_000_000);
      await mount(data);
      await change(() =>
        store.markBall(data.openRoundIds[0], 1, { position: TEE, accuracy: 4 }, { kind: 'full', clubId: data.clubs[0].id }),
      );
      await change(() => store.deleteGroup(data.activeGroupId));
      expect(store.marks).toEqual([]);
    });

    it('opens with the marks saved on the phone', async () => {
      const data = buildDemoDataset(1_750_000_000_000);
      const saved = {
        id: 'm1',
        roundId: data.openRoundIds[0],
        hole: 2,
        position: TEE,
        accuracy: 6,
        at: 1,
        kind: 'full' as const,
        clubId: data.clubs[0].id,
      };
      await mount({ ...data, marks: [saved] });
      expect(store.marks).toEqual([saved]);
    });
  });

  it('sets how the bag\'s owner usually scores, saves it and syncs it with the bag, and takes the account\'s', async () => {
    await mount({ ...buildDemoDataset(1_750_000_000_000), usualScore: null });
    expect(store.usualScore).toBeNull();
    expect(mockUseDataSync.mock.calls.at(-1)?.[0].documents.usualScore).toBeUndefined();
    await change(() => store.setUsualScore('100s'));
    expect(store.usualScore).toBe('100s');
    expect(mockUseDataSync.mock.calls.at(-1)?.[0].documents.usualScore).toBe('100s');
    await waitFor(() => expect(mockSaveDataset).toHaveBeenLastCalledWith(true, expect.objectContaining({ usualScore: '100s' })));
    await change(() => takes({ usualScore: '70s' }));
    expect(store.usualScore).toBe('70s');
  });

  it('applies move notices to what it holds, saves them, and follows the active group', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    const outing = data.outings[0];
    await mount({ ...data, activeGroupId: outing.groupId, activeOutingId: outing.id });

    await change(() =>
      mockUseDataSync.mock.calls.at(-1)?.[0].onMoveNotices(
        [
          { kind: 'outing', from_id: outing.id, to_id: null },
          { kind: 'group', from_id: outing.groupId, to_id: 'my-copy' },
        ],
        { groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] },
      ),
    );

    expect(store.outing?.detached).toBe(true);
    expect(store.outing?.groupId).toBe('my-copy');
    expect(store.activeGroupId).toBe('my-copy');
    expect(store.group?.phoneOnly).toBe(true);
    expect(mockUseDataSync.mock.calls.at(-1)?.[0].documents.outings.find((o) => o.id === outing.id)?.detached).toBe(true);
    await waitFor(() =>
      expect(mockSaveDataset).toHaveBeenLastCalledWith(true, expect.objectContaining({ activeGroupId: 'my-copy' })),
    );
  });

  it('swaps a course the admin merged for the kept one, with the rounds on it (#382)', async () => {
    const data = buildDemoDataset(1_750_000_000_000);
    const gone = data.courses[0];
    const keep = { ...gone, id: 'kept-course', name: 'The one kept' };
    const onIt = data.rounds.filter((r) => r.courseId === gone.id).map((r) => r.id);
    await mount(data);

    await change(() =>
      mockUseDataSync.mock.calls.at(-1)?.[0].onCourseRemovals([{ removed: gone.id, kept: keep.id, kept_was: 1, removed_was: 1 }], [keep]),
    );

    expect(store.courses.map((c) => c.id)).not.toContain(gone.id);
    expect(store.courses.map((c) => c.id)).toContain(keep.id);
    expect(store.rounds.filter((r) => onIt.includes(r.id)).every((r) => r.courseId === keep.id)).toBe(true);
  });

  it('starts the demo with a bag, and takes only a bag from the server when that is all it sends', async () => {
    await mount();
    expect(store.clubs.length).toBeGreaterThan(0);
    const groups = store.groups;
    const syncOptions = mockUseDataSync.mock.calls.at(-1)?.[0];
    expect(syncOptions?.documents.clubs).toBe(store.clubs);
    const clubs = [{ id: 'k1', name: 'Driver', carry: 250 }];
    await change(() => takes({ clubs }));
    expect(store.clubs).toEqual(clubs);
    expect(store.groups).toBe(groups);
  });

  it('makes a round a tournament round on this phone, remembers the choice, saves both, and never syncs them', async () => {
    await mount();
    const id = store.round!.id;
    expect(store.tournament[id]).toBeUndefined();
    // Turned on part-way: a tournament round now, but not from its start.
    await change(() => store.setTournament(id, true));
    expect(store.tournament[id]).toEqual({ on: true, fromStart: false });
    expect(store.tournamentNext).toBe(true);
    await change(() => store.setTournament(id, false));
    expect(store.tournament[id]).toEqual({ on: false, fromStart: false });
    expect(store.tournamentNext).toBe(false);
    const unchanged = store.tournament;
    await change(() => store.setTournament(id, false));
    expect(store.tournament).toBe(unchanged);

    await new Promise((resolve) => setTimeout(resolve, 275));
    expect(mockSaveDataset).toHaveBeenLastCalledWith(
      true,
      expect.objectContaining({ tournament: { [id]: { on: false, fromStart: false } }, tournamentNext: false }),
    );
    const syncOptions = mockUseDataSync.mock.calls.at(-1)?.[0];
    expect(Object.keys(syncOptions!.documents)).not.toContain('tournament');
    expect(Object.keys(syncOptions!.documents)).not.toContain('tournamentNext');
  });
});
