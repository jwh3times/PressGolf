import React from 'react';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { useAuth } from '../../auth/AuthProvider';
import { STORAGE_VERSION } from '../../config/flags';
import { buildDemoDataset } from '../../demo/seed';
import { settleRound } from '../../domain/engine';
import type { Course, Round } from '../../domain/types';
import { AppStoreProvider, useStore, type AppStore } from '../../store/AppStore';
import { loadDataset, loadSettings } from '../../store/persistence';
import { useDataSync } from '../../sync/useDataSync';
import FormatScreen from '../(tabs)/format';

/**
 * Moving a round that hasn't been posted onto its course's newest version (#379),
 * on the real store: the Format tab, with storage and the server faked underneath.
 */

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('../../auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../../sync/useDataSync', () => ({ useDataSync: jest.fn() }));
jest.mock('../../sync/supabase', () => ({ deleteAccount: jest.fn(), isSupabaseConfigured: jest.fn(() => true) }));
jest.mock('../../store/persistence', () => ({
  clearDataset: jest.fn(),
  loadDataset: jest.fn(),
  loadSettings: jest.fn(),
  saveDataset: jest.fn(() => Promise.resolve()),
  saveSettings: jest.fn(() => Promise.resolve()),
  loadScanNoticeSeen: jest.fn(() => Promise.resolve(true)),
  saveScanNoticeSeen: jest.fn(() => Promise.resolve()),
}));

let store: AppStore;

function Probe() {
  const value = useStore();
  React.useEffect(() => {
    store = value;
  }, [value]);
  return null;
}

function Ready({ children }: { children: React.ReactNode }) {
  return useStore().ready ? <>{children}</> : null;
}

const ME = 'user-1';
const dataset = buildDemoDataset(1_750_000_000_000);
const demoRound = dataset.rounds.find((r) => dataset.openRoundIds.includes(r.id))!;
const demoCourse = dataset.courses.find((c) => c.id === demoRound.courseId)!;

/**
 * The demo course on version 2. Version 1 had every stroke index the other way
 * round and a softer slope on the Blue tees, until a fix was approved mid-round.
 */
const course: Course = {
  ...demoCourse,
  version: 2,
  versions: [
    {
      version: 1,
      tees: demoCourse.tees.map((tee) => ({
        ...tee,
        slope: tee.slope == null ? tee.slope : tee.slope - 10,
        holes: tee.holes.map((hole) => ({ ...hole, strokeIndex: tee.holes.length + 1 - hole.strokeIndex })),
      })),
    },
  ],
};
const onVersion1: Round = { ...demoRound, courseVersion: 1 };

/**
 * The Format tab for a phone holding `round` as the demo's open round, on `course`
 * (the one above by default), with any `more` rounds beside the demo's.
 */
async function open(round: Round, { more = [], on = course }: { more?: Round[]; on?: Course } = {}) {
  (loadSettings as jest.Mock).mockResolvedValueOnce({
    demoMode: false,
    activeGroupId: dataset.activeGroupId,
    activeRoundId: round.id,
    activeOutingId: null,
  });
  (loadDataset as jest.Mock).mockResolvedValueOnce({
    version: STORAGE_VERSION,
    ...dataset,
    courses: dataset.courses.map((c) => (c.id === on.id ? on : c)),
    rounds: [...dataset.rounds.map((r) => (r.id === round.id ? round : r)), ...more],
    openRoundIds: round.status === 'active' ? [round.id] : [],
    seenCells: null,
    hiddenCourses: [],
  });
  store = undefined as unknown as AppStore;
  await render(
    <AppStoreProvider>
      <Probe />
      <Ready>
        <FormatScreen />
      </Ready>
    </AppStoreProvider>,
  );
  await waitFor(() => expect(store?.ready).toBe(true));
}

const CHANGED = 'The course has changed since this round started: it’s on version 2, and this round plays version 1.';
const MOVE = { name: 'Move to version 2' };
const version = (id: string) => store.rounds.find((r) => r.id === id)!.courseVersion;

beforeEach(() => {
  jest.clearAllMocks();
  (loadSettings as jest.Mock).mockReset();
  (loadDataset as jest.Mock).mockReset();
  (useAuth as jest.Mock).mockReturnValue({ status: 'signed-in', email: 'golfer@example.com', userId: ME, signOut: jest.fn(), stopDemo: jest.fn() });
  (useDataSync as jest.Mock).mockReturnValue({ status: 'synced', at: null, message: null, settle: jest.fn() });
});

describe('moving a round onto the newest course version (#379)', () => {
  it('offers the organiser the move, which settles the round from the newest version and keeps its pops', async () => {
    await open(onVersion1);
    const players = store.roundGroup!.players;
    const before = store.settlement;
    expect(screen.getByText(CHANGED)).toBeOnTheScreen();

    await userEvent.setup().press(screen.getByRole('button', MOVE));

    expect(store.round!.courseVersion).toBe(2);
    expect(store.round!.pops).toEqual(demoRound.pops);
    // As though it had started on the course as it is now: version 1's stroke indexes put the pops elsewhere.
    expect(store.settlement).toEqual(settleRound({ ...onVersion1, courseVersion: 2 }, course, players));
    expect(store.settlement).not.toEqual(before);
    expect(screen.queryByText(CHANGED)).toBeNull();
    expect(screen.queryByRole('button', MOVE)).toBeNull();
  });

  it('shows a guest which version the round plays, with no offer, and moves nothing for them', async () => {
    await open({ ...onVersion1, organiser: 'the-organiser' });
    expect(
      screen.getByText('This round plays version 1 of the course. The course is on version 2 now, and only the organiser can move the round to it.'),
    ).toBeOnTheScreen();
    expect(screen.queryByText(CHANGED)).toBeNull();
    expect(screen.queryByRole('button', MOVE)).toBeNull();

    await act(async () => store.moveToNewestVersion(onVersion1.id));
    expect(version(onVersion1.id)).toBe(1);
  });

  it('offers nothing on a round already on the newest version', async () => {
    await open({ ...demoRound, courseVersion: 2 });
    expect(screen.queryByText(/version/)).toBeNull();
  });

  // A closed round is in History, never on the Format tab: the store is what could move it.
  it.each(['completed', 'abandoned'] as const)('never moves a %s round', async (status) => {
    await open({ ...onVersion1, status, completedAt: 1_750_000_100_000 });
    await act(async () => store.moveToNewestVersion(onVersion1.id));
    expect(version(onVersion1.id)).toBe(1);
  });

  it("moves every group of an outing still being played, so the day's pots read one card", async () => {
    const day = { ...onVersion1, outingId: 'the-day' };
    const otherGroup: Round = { ...day, id: 'group-2', name: 'Group 2' };
    const anotherDay: Round = { ...day, id: 'other-day', outingId: 'another-day', name: 'Another day' };
    await open(day, { more: [otherGroup, anotherDay] });
    expect(screen.getByText(/^Moving scores every group of the day/)).toBeOnTheScreen();

    await userEvent.setup().press(screen.getByRole('button', MOVE));

    expect(version(day.id)).toBe(2);
    expect(version(otherGroup.id)).toBe(2);
    expect(version(anotherDay.id)).toBe(1);
  });

  it('says why a day with a group posted on the earlier version stays on it', async () => {
    const day = { ...onVersion1, outingId: 'the-day' };
    const posted: Round = { ...day, id: 'group-2', name: 'Group 2', status: 'completed', completedAt: 1_750_000_100_000 };
    await open(day, { more: [posted] });
    expect(screen.getByText(CHANGED)).toBeOnTheScreen();
    expect(screen.getByText('It can’t move: a group of the day was posted on version 1, and the day’s pots read one card.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', MOVE)).toBeNull();

    await act(async () => store.moveToNewestVersion(day.id));
    expect(version(day.id)).toBe(1);
    expect(version(posted.id)).toBe(1);
  });

  it('says why a round played from a tee since taken off the course stays where it is', async () => {
    const gold = { ...course.tees[0], id: 'gold', name: 'Gold' };
    const withGold: Course = { ...course, versions: [{ version: 1, tees: [...course.versions![0].tees, gold] }] };
    await open({ ...onVersion1, teeId: 'gold' }, { on: withGold });
    expect(screen.getByText('It can’t move: a tee the day is played from is no longer on the course.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', MOVE)).toBeNull();

    await act(async () => store.moveToNewestVersion(onVersion1.id));
    expect(version(onVersion1.id)).toBe(1);
  });

  it('offers the move on a round the server says is this account’s, as every round is once synced', async () => {
    await open({ ...onVersion1, organiser: ME });
    await userEvent.setup().press(screen.getByRole('button', MOVE));
    expect(version(onVersion1.id)).toBe(2);
  });

  it('moves a day one of whose groups was posted on the newest version already', async () => {
    const day = { ...onVersion1, outingId: 'the-day' };
    const postedOnNewest: Round = { ...day, id: 'group-2', name: 'Group 2', courseVersion: 2, status: 'completed', completedAt: 1_750_000_100_000 };
    await open(day, { more: [postedOnNewest] });
    await userEvent.setup().press(screen.getByRole('button', MOVE));
    expect(version(day.id)).toBe(2);
  });

  it("says why a round with a player on a tee since taken off the course stays where it is", async () => {
    const gold = { ...course.tees[0], id: 'gold', name: 'Gold' };
    const withGold: Course = { ...course, versions: [{ version: 1, tees: [...course.versions![0].tees, gold] }] };
    const player = demoRound.playerIds[0];
    await open({ ...onVersion1, playerTees: { [player]: 'gold' } }, { on: withGold });
    expect(screen.getByText('It can’t move: a tee the day is played from is no longer on the course.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', MOVE)).toBeNull();
  });
});
