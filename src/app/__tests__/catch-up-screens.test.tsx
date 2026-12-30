import React from 'react';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { useAuth } from '../../auth/AuthProvider';
import { STORAGE_VERSION } from '../../config/flags';
import { buildDemoDataset } from '../../demo/seed';
import type { Club, Player, Tee } from '../../domain/types';
import { AppStoreProvider, useStore, type AppStore } from '../../store/AppStore';
import { loadDataset, loadSettings } from '../../store/persistence';
import { emptySnapshot, type Documents } from '../../sync/rows';
import { useDataSync } from '../../sync/useDataSync';
import { makePlayer } from '../../domain/factory';
import BagScreen from '../bag';
import CourseScreen from '../course/[id]';
import NewOutingScreen from '../new-outing';
import NewRoundScreen from '../new-round';
import RosterScreen from '../roster';

/**
 * Screens left open while Press catches up with what another phone did (#562), on the real
 * store. Each change arrives as sync hands one over, with storage and the server faked.
 */

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), setParams: jest.fn() };

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ id: 'demo_course' }),
}));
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

/** The screen once the store has loaded, as the app shows none before. */
function Loaded({ Screen }: { Screen: React.ComponentType }) {
  const value = useStore();
  React.useEffect(() => {
    store = value;
  }, [value]);
  return value.ready ? <Screen /> : null;
}

const dataset = buildDemoDataset(1_750_000_000_000);
const [marcus] = dataset.groups[0].players;

async function open(Screen: React.ComponentType) {
  (loadSettings as jest.Mock).mockResolvedValueOnce({ demoMode: false, activeGroupId: null, activeRoundId: null, activeOutingId: null });
  (loadDataset as jest.Mock).mockResolvedValueOnce({
    version: STORAGE_VERSION,
    ...dataset,
    openRoundIds: [],
    rounds: [],
    outings: [],
    seenCells: null,
    hiddenCourses: [],
  });
  store = undefined as unknown as AppStore;
  await render(
    <AppStoreProvider>
      <Loaded Screen={Screen} />
    </AppStoreProvider>,
  );
  await waitFor(() => expect(store?.ready).toBe(true));
}

/** Another phone's change reaches this one. */
async function arrives(change: (now: Documents) => Documents) {
  const { onSynced } = jest.mocked(useDataSync).mock.calls.at(-1)![0];
  await act(async () => onSynced({ account: 'user-1', has: emptySnapshot() }, change));
}

const user = () => userEvent.setup();

beforeEach(() => {
  jest.clearAllMocks();
  (useAuth as jest.Mock).mockReturnValue({ status: 'signed-in', email: 'golfer@example.com', userId: 'user-1', signOut: jest.fn(), stopDemo: jest.fn() });
  (useDataSync as jest.Mock).mockReturnValue({ status: 'synced', at: null, message: null, settle: jest.fn() });
});

describe('a number box open during a catch-up', () => {
  const driver = (patch: Partial<Club>) => (now: Documents) => ({
    ...now,
    clubs: now.clubs.map((club) => (club.name === 'Driver' ? { ...club, ...patch } : club)),
  });
  const ofMarcus = (patch: Partial<Player>) => (now: Documents) => ({
    ...now,
    groups: now.groups.map((g) => ({ ...g, players: g.players.map((p) => (p.id === marcus.id ? { ...p, ...patch } : p)) })),
  });
  const blueTee = (patch: Partial<Tee>) => (now: Documents) => ({
    ...now,
    courses: now.courses.map((c) => ({ ...c, tees: c.tees.map((t) => (t.name === 'Blue' ? { ...t, ...patch } : t)) })),
  });
  const openMarcus = async () => {
    await open(RosterScreen);
    await user().press(screen.getByRole('button', { name: /Marcus/ }));
  };

  const boxes = [
    {
      name: 'a carry',
      show: () => open(BagScreen),
      box: () => screen.getByLabelText('Driver carry, in yards'),
      change: driver({ carry: 240 }),
      was: '235',
      becomes: '240',
      half: '0',
      typed: '150',
      stored: () => store.clubs.find((club) => club.name === 'Driver')?.carry,
      storesAs: 150,
    },
    {
      name: 'a handicap index',
      show: openMarcus,
      box: () => screen.getByLabelText('Handicap index for Marcus'),
      change: ofMarcus({ handicapIndex: -3.5 }),
      was: '2.1',
      becomes: '+3.5',
      half: '+',
      typed: '+1.4',
      stored: () => store.groups[0].players[0].handicapIndex,
      storesAs: -1.4,
    },
    {
      name: 'a slope',
      show: () => open(CourseScreen),
      box: () => screen.getAllByLabelText('Slope')[0],
      change: blueTee({ slope: 128 }),
      was: '131',
      becomes: '128',
      half: '1',
      typed: '125',
      stored: () => store.courses[0].tees[0].slope,
      storesAs: 125,
    },
    {
      name: 'a course rating',
      show: () => open(CourseScreen),
      box: () => screen.getAllByLabelText('Course rating')[0],
      change: blueTee({ rating: 70.5 }),
      was: '71.8',
      becomes: '70.5',
      half: '69.',
      typed: '69.4',
      stored: () => store.courses[0].tees[0].rating,
      storesAs: 69.4,
    },
  ];

  it.each(boxes)('takes $name another phone changed', async ({ show, box, change, was, becomes }) => {
    await show();
    expect(box()).toHaveDisplayValue(was);

    await arrives(change);

    expect(box()).toHaveDisplayValue(becomes);
  });

  it.each(boxes)("leaves $name alone while it's being typed, and what's typed wins", async ({ show, box, change, half, typed, stored, storesAs }) => {
    await show();
    await fireEvent(box(), 'focus');
    await fireEvent.changeText(box(), half);

    await arrives(change);
    expect(box()).toHaveDisplayValue(half);

    await fireEvent.changeText(box(), typed);
    await fireEvent(box(), 'blur');
    expect(box()).toHaveDisplayValue(typed);
    expect(stored()).toBe(storesAs);
  });

  it.each(boxes)('keeps $name half-typed after leaving the box, when nothing else changed it', async ({ show, box, half }) => {
    await show();
    await fireEvent(box(), 'focus');
    await fireEvent.changeText(box(), half);
    await fireEvent(box(), 'blur');

    expect(box()).toHaveDisplayValue(half);
  });

  it.each(boxes)('takes $name changed while it was being looked at, once left', async ({ show, box, change, becomes }) => {
    await show();
    await fireEvent(box(), 'focus');
    await arrives(change);
    await fireEvent(box(), 'blur');

    expect(box()).toHaveDisplayValue(becomes);
  });
});

describe('a set-up screen open during a catch-up', () => {
  const newcomer = makePlayer('Newcomer', 5);
  /** The other phone leaves only these of the group's four in it, and adds a fifth. */
  const leaves = (...names: string[]) => (now: Documents) => ({
    ...now,
    groups: now.groups.map((g, i) => (i === 0 ? { ...g, players: [...g.players.filter((p) => names.includes(p.name)), newcomer] } : g)),
  });

  const screens = [
    {
      name: 'New round',
      Screen: NewRoundScreen,
      ready: (count: number) => new RegExp(`^Start · ${count} players at `),
      tooFew: [],
      off: 'Pick a player',
      started: () => store.round?.playerIds,
    },
    {
      name: 'New outing',
      Screen: NewOutingScreen,
      ready: (count: number) => new RegExp(`^Start · ${count} out in 1 group$`),
      tooFew: ['Marcus'],
      off: 'Pick at least two players',
      started: () => store.outing?.field,
    },
  ];

  it.each(screens)('$name counts and starts with the ticked players still in the group, and shows one just added unticked', async ({ Screen, ready, started }) => {
    await open(Screen);
    expect(screen.getByRole('button', { name: ready(4) })).toBeEnabled();

    await arrives(leaves('Marcus', 'Dev', 'T.J.'));

    expect(screen.getByRole('button', { name: /Newcomer/ })).not.toBeSelected();
    await user().press(screen.getByRole('button', { name: ready(3) }));
    expect(started()).toEqual(dataset.groups[0].players.slice(0, 3).map((p) => p.id));
  });

  it.each(screens)("$name can't start once too few of the ticked players are left", async ({ Screen, tooFew, off }) => {
    await open(Screen);

    await arrives(leaves(...tooFew));

    expect(screen.getByRole('button', { name: off })).toBeDisabled();
  });
});
