import React, { useState } from 'react';
import { act, render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { useAuth } from '../../auth/AuthProvider';
import { STORAGE_VERSION } from '../../config/flags';
import { buildDemoDataset } from '../../demo/seed';
import { isSolo, toParText } from '../../domain/solo';
import type { GameKey } from '../../domain/types';
import { AppStoreProvider, useStore, type AppStore } from '../../store/AppStore';
import { loadDataset, loadSettings } from '../../store/persistence';
import { useDataSync } from '../../sync/useDataSync';
import FormatScreen from '../(tabs)/format';
import HomeScreen from '../(tabs)/index';
import ScoreScreen from '../(tabs)/score';
import SettleScreen from '../(tabs)/settle';
import HistoryScreen from '../history';
import NewRoundScreen from '../new-round';

/**
 * The solo round (#349), on the real store: one player picked on New round, then
 * the score screen, Format, Settle, History and Home, with storage and the server
 * faked underneath.
 */

type Place = { path: string; params: Record<string, string> };
let mockStack: Place[] = [];
let mockRender = () => {};
const go = (place: Place) => {
  mockStack = [...mockStack, place];
  mockRender();
};
const mockRouter = {
  push: jest.fn((to: string | { pathname: string; params?: Record<string, string> }) =>
    go(typeof to === 'string' ? { path: to, params: {} } : { path: to.pathname, params: to.params ?? {} }),
  ),
  replace: jest.fn((to: string) => {
    mockStack = [...mockStack.slice(0, -1), { path: to, params: {} }];
    mockRender();
  }),
  back: jest.fn(() => {
    mockStack = mockStack.slice(0, -1);
    mockRender();
  }),
};

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockStack.at(-1)?.params ?? {},
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('expo-location', () => ({
  Accuracy: { High: 4, Highest: 5 },
  requestForegroundPermissionsAsync: jest.fn(async () => ({ granted: false })),
  watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
  getCurrentPositionAsync: jest.fn(async () => ({ coords: { latitude: 45.5, longitude: -122.6, accuracy: 3 }, timestamp: 0 })),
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

/** The stack's top screen, once the store has loaded, as the app shows none before. */
function Routes() {
  const [, setTick] = useState(0);
  const { ready } = useStore();
  React.useEffect(() => {
    mockRender = () => setTick((tick) => tick + 1);
  }, []);
  if (!ready) return null;
  switch (mockStack.at(-1)?.path) {
    case '/':
      return <HomeScreen />;
    case '/new-round':
      return <NewRoundScreen />;
    case '/format':
      return <FormatScreen />;
    case '/score':
      return <ScoreScreen />;
    case '/settle':
      return <SettleScreen />;
    case '/history':
      return <HistoryScreen />;
    default:
      return null;
  }
}

const dataset = buildDemoDataset(1_750_000_000_000);
const [marcus] = dataset.groups[0].players;

/** The app at `place`, for a phone whose stored data is the demo's, changed by `stored`. */
async function open(place: Place, stored: Record<string, unknown> = {}) {
  (loadSettings as jest.Mock).mockResolvedValueOnce({ demoMode: false, activeGroupId: null, activeRoundId: null, activeOutingId: null });
  (loadDataset as jest.Mock).mockResolvedValueOnce({
    version: STORAGE_VERSION,
    ...dataset,
    // Past rounds only: no round going, so New round starts the next one.
    openRoundIds: [],
    rounds: dataset.rounds.filter((r) => !dataset.openRoundIds.includes(r.id)),
    seenCells: null,
    hiddenCourses: [],
    ...stored,
  });
  mockStack = [place];
  store = undefined as unknown as AppStore;
  await render(
    <AppStoreProvider>
      <Probe />
      <Routes />
    </AppStoreProvider>,
  );
  await waitFor(() => expect(store?.ready).toBe(true));
}

const user = () => userEvent.setup();
const goTo = async (path: string) => act(async () => go({ path, params: {} }));

/** A pattern matching `text` literally: every character a regular expression treats specially is escaped. */
const literally = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

/** Leaves only Marcus picked on New round. */
async function pickOnlyMarcus() {
  for (const player of dataset.groups[0].players.slice(1)) {
    await user().press(screen.getByRole('button', { name: literally(player.name) }));
  }
}

/** Marcus's first three holes, in 5, 4 and 4. */
async function scoreThreeHoles() {
  await act(async () => {
    store.setScore(marcus.id, 0, 5);
    store.setScore(marcus.id, 1, 4);
    store.setScore(marcus.id, 2, 4);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  (loadSettings as jest.Mock).mockReset();
  (loadDataset as jest.Mock).mockReset();
  (useAuth as jest.Mock).mockReturnValue({ status: 'signed-in', email: 'golfer@example.com', userId: 'user-1', signOut: jest.fn(), stopDemo: jest.fn() });
  (useDataSync as jest.Mock).mockReturnValue({ status: 'synced', at: null, message: null, settle: jest.fn() });
});

describe('a solo round (#349)', () => {
  it('starts from New round with one player picked, with no games, and opens on the score screen', async () => {
    await open({ path: '/new-round', params: {} });
    await pickOnlyMarcus();

    await user().press(screen.getByRole('button', { name: /^Start · 1 player at / }));

    expect(mockRouter.replace).toHaveBeenCalledWith('/score');
    const round = store.round!;
    expect(round.playerIds).toEqual([marcus.id]);
    expect(isSolo(round)).toBe(true);
    for (const key of Object.keys(round.games) as GameKey[]) expect(round.games[key].on).toBe(false);

    // Nobody to play against, so no game can be turned on.
    await act(async () => store.toggleGame('stroke'));
    expect(store.round!.games.stroke.on).toBe(false);
  });

  it('needs a player picked before it starts', async () => {
    await open({ path: '/new-round', params: {} });
    await pickOnlyMarcus();
    await user().press(screen.getByRole('button', { name: /Marcus/ }));

    expect(screen.getByRole('button', { name: 'Pick a player' })).toBeDisabled();
  });

  it('enters a finished card for one player', async () => {
    await open({ path: '/new-round', params: { mode: 'card' } });
    await pickOnlyMarcus();

    await user().press(screen.getByRole('button', { name: /^Enter the card · 1 player at / }));

    const card = store.rounds.find((r) => r.id === store.cardRoundId)!;
    expect(isSolo(card)).toBe(true);

    // Its Format has none of a card's game notes: no junk to leave off, no presses to add.
    await goTo('/format');
    expect(screen.getByText('A solo round')).toBeOnTheScreen();
    expect(screen.queryByText('Entering a finished card')).toBeNull();
  });

  it('plays without game text: Format keeps the tees, the score screen keeps the card', async () => {
    await open({ path: '/new-round', params: {} });
    await pickOnlyMarcus();
    await user().press(screen.getByRole('button', { name: /^Start · 1 player at / }));

    // The score screen: scoring and picking up, no junk, no hole's money, no presses.
    expect(screen.getByRole('button', { name: 'Increase score for Marcus' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Pick up for Marcus' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Greenie for Marcus' })).toBeNull();
    expect(screen.queryByText('What this hole did')).toBeNull();
    expect(screen.queryByText(/to settle this hole/)).toBeNull();
    expect(screen.queryByText(/damage/)).toBeNull();
    expect(screen.getByRole('button', { name: 'See the card so far →' })).toBeOnTheScreen();
    // Gross only: a scored hole reads against par, never as a net score.
    await act(async () => store.setScore(marcus.id, 0, 5));
    expect(screen.queryByText(/\bnet\b/)).toBeNull();
    expect(screen.getByText(/^(par|[+-]\d+)$/)).toBeOnTheScreen();

    await goTo('/format');
    expect(screen.queryByRole('switch', { name: 'Nassau' })).toBeNull();
    expect(screen.queryByText('What are we playing?')).toBeNull();
    expect(screen.queryByText('Pops')).toBeNull();
    expect(screen.queryByText(/max exposure/)).toBeNull();
    expect(screen.getByText('Tees')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit the roster' })).toBeOnTheScreen();
    await user().press(screen.getByRole('button', { name: 'Go to the card' }));
    expect(mockStack.at(-1)?.path).toBe('/score');
  });

  it("settles as the card's summary, posts like any round, and shows its score in History", async () => {
    const alert = jest.spyOn(Alert, 'alert');
    await open({ path: '/new-round', params: {} });
    await pickOnlyMarcus();
    await user().press(screen.getByRole('button', { name: /^Start · 1 player at / }));
    await scoreThreeHoles();
    const roundId = store.round!.id;
    const par = store.course!.tees[0].holes.slice(0, 3).reduce((sum, hole) => sum + hole.par, 0);
    const toPar = toParText(13 - par);

    await goTo('/settle');
    expect(screen.getByText(`13 · ${toPar}`)).toBeOnTheScreen();
    expect(screen.getByText('3 of 18 holes')).toBeOnTheScreen();
    expect(within(screen.getByLabelText(/^Front nine/)).getByText('13')).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Back nine/)).toBeOnTheScreen();
    expect(screen.queryByText('Hand it over')).toBeNull();
    expect(screen.queryByText('Net position')).toBeNull();
    expect(screen.getByRole('button', { name: 'Abandon round' })).toBeOnTheScreen();

    await user().press(screen.getByRole('button', { name: 'Post to the season ledger' }));
    const buttons = alert.mock.calls.at(-1)![2]!;
    await act(async () => buttons.find((b) => b.text === 'Post it')!.onPress!());
    expect(store.rounds.find((r) => r.id === roundId)!.status).toBe('completed');

    await goTo('/history');
    expect(screen.getByText(`13 · ${toPar}`)).toBeOnTheScreen();
    expect(screen.getByText(/ · 1 player · thru 3$/)).toBeOnTheScreen();
    alert.mockRestore();
  });

  it('shows an abandoned solo round in History with no score, as any abandoned round shows no money', async () => {
    await open({ path: '/new-round', params: {} });
    await pickOnlyMarcus();
    await user().press(screen.getByRole('button', { name: /^Start · 1 player at / }));
    await scoreThreeHoles();
    await act(async () => store.abandonRound(store.round!.id));

    await goTo('/history');
    expect(screen.getByText(/ · 1 player · thru 3$/)).toBeOnTheScreen();
    expect(screen.queryByText(/^13 · /)).toBeNull();
  });

  it("shows a live solo round on Home by its score, not by money", async () => {
    await open({ path: '/new-round', params: {} });
    await pickOnlyMarcus();
    await user().press(screen.getByRole('button', { name: /^Start · 1 player at / }));
    await scoreThreeHoles();

    await goTo('/');
    expect(screen.getByText('Round live')).toBeOnTheScreen();
    expect(screen.getByText('13 strokes')).toBeOnTheScreen();
    expect(screen.queryByText(/swinging across/)).toBeNull();
    expect(screen.queryByText('Today’s games')).toBeNull();
  });

  it('can be started from Home by a group of one, live or as a finished card', async () => {
    const group = { ...dataset.groups[0], players: [marcus] };
    await open({ path: '/', params: {} }, { groups: [group], rounds: [] });

    expect(screen.queryByText(/at least two/)).toBeNull();
    await user().press(screen.getByRole('button', { name: 'Start a round' }));
    expect(mockStack.at(-1)?.path).toBe('/new-round');
    await user().press(screen.getByRole('button', { name: /^Start · 1 player at / }));
    const live = store.round!;
    expect(live.playerIds).toEqual([marcus.id]);
    expect(isSolo(live)).toBe(true);

    // A finished card goes in beside the live round.
    await goTo('/');
    await user().press(screen.getByRole('button', { name: 'Enter a finished card' }));
    await user().press(screen.getByRole('button', { name: /^Enter the card · 1 player at / }));
    const card = store.rounds.find((r) => r.id === store.cardRoundId)!;
    expect(card.id).not.toBe(live.id);
    expect(isSolo(card)).toBe(true);
  });

  it('can be a tournament round, as any round can', async () => {
    await open({ path: '/new-round', params: {} });
    await pickOnlyMarcus();
    await user().press(screen.getByRole('switch', { name: 'Tournament round' }));

    await user().press(screen.getByRole('button', { name: /^Start · 1 player at / }));

    expect(store.tournament[store.round!.id]).toEqual({ on: true, fromStart: true });
    expect(screen.getByRole('button', { name: 'Increase score for Marcus' })).toBeOnTheScreen();
  });
});
