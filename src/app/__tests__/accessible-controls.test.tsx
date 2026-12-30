import React from 'react';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, Linking, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { AuthGate } from '../../auth/AuthGate';
import { useAuth } from '../../auth/AuthProvider';
import { SignInScreen } from '../../components/SignInScreen';
import { buildDemoDataset } from '../../demo/seed';
import { settleOuting, settleRound } from '../../domain/engine';
import { useStore, type AppStore } from '../../store/AppStore';
import {
  hostOuting,
  isSupabaseConfigured,
  joinOuting,
  resendConfirmation,
} from '../../sync/supabase';
import { useAccessibilityControlScale, useLargeText } from '../../hooks/useLargeText';
import FormatScreen from '../(tabs)/format';
import HomeScreen from '../(tabs)/index';
import ScoreScreen from '../(tabs)/score';
import SettleScreen from '../(tabs)/settle';
import BagScreen from '../bag';
import ClubShotsScreen from '../club-shots';
import CourseScreen from '../course/[id]';
import CourseGuideScreen from '../course-guide';
import CoursesScreen from '../courses';
import DeleteAccountScreen from '../delete-account';
import GreensScreen from '../greens';
import GreenMapScreen from '../green-map';
import HoleMapScreen from '../hole-map';
import { featuresFromOsm } from '../../osm/features';
import { greensFromOsm, type OsmElement } from '../../osm/greens';
import { frame } from '../../domain/hole-map';
import type { CourseFeature, LatLng } from '../../domain/types';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { fetchCourseFeatures, findCourses } from '../../osm/client';
import torrey from '../../osm/__tests__/torrey-south.json';
import FieldGamesScreen from '../field-games';
import GroupsScreen from '../groups';
import HistoryScreen from '../history';
import JoinScreen from '../join';
import NewOutingScreen from '../new-outing';
import NewRoundScreen from '../new-round';
import OutingScreen from '../outing';
import RosterScreen from '../roster';
import SettingsScreen from '../settings';
import SidesScreen from '../sides';
import { ThemeContext, ThemeSettingContext } from '../../theme/theme';
import { themeFor } from '../../theme/themes';

const mockRouter = {
  back: jest.fn(),
  push: jest.fn(),
  replace: jest.fn(),
  setParams: jest.fn(),
};

let mockCourseId = '';
let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: mockCourseId, ...mockParams }),
  useRouter: () => mockRouter,
}));

// The native picker is a platform control; here it is one button that picks Friday 18 September.
jest.mock('@react-native-community/datetimepicker', () => {
  const { Pressable } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: ({ onChange }: { onChange: (event: { type: string }, date?: Date) => void }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Pick Friday"
        onPress={() => onChange({ type: 'set' }, new Date(2026, 8, 18, 12))}
      />
    ),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('../../auth/AuthProvider', () => ({
  useAuth: jest.fn(),
}));

// The sign-in screen looks in storage for this phone's data (#485); here there is none.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('expo-location', () => ({
  Accuracy: { High: 4, Highest: 5 },
  requestForegroundPermissionsAsync: jest.fn(async () => ({ granted: true })),
  watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
  getCurrentPositionAsync: jest.fn(async () => ({ coords: { latitude: 45.5, longitude: -122.6, accuracy: 3 }, timestamp: 0 })),
}));

// The native map can't run here; this stands in with buttons for a tap and a drag.
jest.mock('../../components/GreenMap', () => {
  const { Pressable, Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    GreenMap: (props: {
      selected: number;
      focus: { lat: number; lng: number } | null;
      onTap: (at: { lat: number; lng: number }) => void;
      onDrag: (n: number, p: string, at: { lat: number; lng: number }) => void;
      lines?: { id: string }[];
      onPickLine?: (id: string) => void;
      editing?: unknown[] | null;
      onDragPoint?: (index: number, at: { lat: number; lng: number }) => void;
      label?: string;
    }) => (
      <View>
        <Text>{props.focus ? `focus ${props.focus.lat},${props.focus.lng}` : 'no focus'}</Text>
        {props.label ? <Text>{props.label}</Text> : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Tap the map" onPress={() => props.onTap({ lat: 1, lng: 2 })} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Drag hole 1's middle"
          onPress={() => props.onDrag(1, 'middle', { lat: 3, lng: 4 })}
        />
        {(props.lines ?? []).map((line) => (
          <Pressable key={line.id} accessibilityRole="button" accessibilityLabel={`Tap line ${line.id}`} onPress={() => props.onPickLine?.(line.id)} />
        ))}
        {props.editing?.length ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Drag the first point" onPress={() => props.onDragPoint?.(0, { lat: 5, lng: 6 })} />
        ) : null}
      </View>
    ),
  };
});

// The satellite map is native; this stands in with a tap that reports a point.
jest.mock('../../components/HoleSatellite', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    HoleSatellite: ({ onTarget, plan }: { onTarget: (at: { lat: number; lng: number }) => void; plan: { number: number } }) => (
      <Pressable accessibilityRole="button" accessibilityLabel={`Satellite map of hole ${plan.number}`} onPress={() => onTarget({ lat: 32.8985, lng: -117.2503 })}>
        <Text>satellite</Text>
      </Pressable>
    ),
  };
});

jest.mock('../../osm/client', () => ({
  findCourses: jest.fn(),
  fetchCourseFeatures: jest.fn(),
}));

jest.mock('../../store/AppStore', () => ({
  useStore: jest.fn(),
}));

jest.mock('../../hooks/useLargeText', () => ({
  ...jest.requireActual('../../hooks/useLargeText'),
  useLargeText: jest.fn(() => false),
  useAccessibilityControlScale: jest.fn(() => 1),
}));

jest.mock('../../sync/supabase', () => ({
  hostOuting: jest.fn(),
  isSupabaseConfigured: jest.fn(() => false),
  joinOuting: jest.fn(),
  resendConfirmation: jest.fn(),
}));

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;
const mockUseStore = useStore as jest.MockedFunction<typeof useStore>;
const mockUseLargeText = useLargeText as jest.MockedFunction<typeof useLargeText>;
const mockUseAccessibilityControlScale =
  useAccessibilityControlScale as jest.MockedFunction<typeof useAccessibilityControlScale>;
const mockResendConfirmation = resendConfirmation as jest.MockedFunction<typeof resendConfirmation>;
const mockHostOuting = hostOuting as jest.MockedFunction<typeof hostOuting>;
const mockJoinOuting = joinOuting as jest.MockedFunction<typeof joinOuting>;
const mockIsSupabaseConfigured =
  isSupabaseConfigured as jest.MockedFunction<typeof isSupabaseConfigured>;

const actions = {
  syncNow: jest.fn(),
  // Every course here is this phone's own (#381): edited directly, with no draft.
  ownsCourse: jest.fn(() => true),
  courseDraft: jest.fn(() => null),
  isAdmin: false,
  // The demo: courses typed in by hand, with no new course in progress (#383).
  libraryOpen: false,
  newCourse: null,
  startNewCourse: jest.fn(),
  startOuting: jest.fn(),
  setActiveOuting: jest.fn(),
  updateOuting: jest.fn(),
  setFieldGame: jest.fn(),
  toggleFieldEntrant: jest.fn(),
  setOutingGroups: jest.fn(),
  completeOuting: jest.fn(),
  setDemoMode: jest.fn(),
  resetDemoData: jest.fn(),
  eraseLiveData: jest.fn(),
  deleteAccount: jest.fn(),
  createGroup: jest.fn(),
  updateGroup: jest.fn(),
  deleteGroup: jest.fn(),
  setActiveGroup: jest.fn(),
  addPlayer: jest.fn(),
  updatePlayer: jest.fn(),
  removePlayer: jest.fn(),
  createCourse: jest.fn(),
  updateCourse: jest.fn(),
  updateHole: jest.fn(),
  addTee: jest.fn(),
  updateTee: jest.fn(),
  setGreen: jest.fn(),
  setGreens: jest.fn(),
  setFeatures: jest.fn(),
  setNote: jest.fn(),
  addClub: jest.fn(),
  fillBag: jest.fn(),
  setCarry: jest.fn(),
  takeTrackedCarry: jest.fn(),
  deleteTrackedShot: jest.fn(),
  removeClub: jest.fn(),
  markBall: jest.fn(),
  changeMark: jest.fn(),
  undoMark: jest.fn(),
  setUsualScore: jest.fn(),
  setTournament: jest.fn(),
  deleteTee: jest.fn(),
  setRoundTee: jest.fn(),
  setPlayerTee: jest.fn(),
  deleteCourse: jest.fn(),
  startRound: jest.fn(),
  setActiveRound: jest.fn(),
  completeRound: jest.fn(),
  abandonRound: jest.fn(),
  reopenRound: jest.fn(),
  deleteRound: jest.fn(),
  setScore: jest.fn(),
  bumpScore: jest.fn(),
  startCard: jest.fn(),
  saveCard: jest.fn(),
  discardCard: jest.fn(),
  setPickedUp: jest.fn(),
  setPops: jest.fn(),
  recalculatePops: jest.fn(),
  toggleJunk: jest.fn(),
  toggleGame: jest.fn(),
  setStake: jest.fn(),
  setOptions: jest.fn(),
  addPress: jest.fn(),
  removePress: jest.fn(),
  setWolfPick: jest.fn(),
  clearWolfPick: jest.fn(),
  setRoundPlayers: jest.fn(),
};

const dataset = buildDemoDataset(1_750_000_000_000);
const course = dataset.courses[0];
const group = dataset.groups.find((candidate) => candidate.id === dataset.activeGroupId)!;
const round = dataset.rounds.find((candidate) => candidate.id === dataset.openRoundIds[0])!;
const outing = dataset.outings[0];
const outingGroup = dataset.groups.find((candidate) => candidate.id === outing.groupId)!;
const outingRounds = outing.roundIds.map(
  (id) => dataset.rounds.find((candidate) => candidate.id === id)!,
);

const roundStore = {
  ...dataset,
  myCourses: dataset.courses,
  ...actions,
  ready: true,
  demoMode: true,
  sync: { status: 'off' as const, at: null, message: null },
  group,
  activeRoundId: round.id,
  roundGroup: group,
  course,
  round,
  settlement: settleRound(round, course, group.players),
  outing: null,
  outingCourse: null,
  outingGroup: null,
  outingRounds: [],
  outingSettlement: null,
} as unknown as AppStore;

const outingStore = {
  ...roundStore,
  activeGroupId: outing.groupId,
  activeRoundId: outingRounds[0].id,
  activeOutingId: outing.id,
  group: outingGroup,
  roundGroup: outingGroup,
  course,
  round: outingRounds[0],
  settlement: settleRound(outingRounds[0], course, outingGroup.players),
  outing,
  outingCourse: course,
  outingGroup,
  outingRounds,
  outingSettlement: settleOuting(outing, outingRounds, course, outingGroup.players),
} as AppStore;

type ScreenElement = ReturnType<typeof screen.getByRole>;

function expectNamedControls(controls: ScreenElement[]) {
  expect(controls.length).toBeGreaterThan(0);
  controls.forEach((control) => expect(control).toHaveAccessibleName());
}

function expectEveryControlToHaveAName() {
  expectNamedControls(screen.getAllByRole('button'));
  screen.queryAllByRole('switch').forEach((control) => expect(control).toHaveAccessibleName());
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCourseId = course.id;
  mockParams = {};
  mockUseStore.mockReturnValue(roundStore);
  mockUseLargeText.mockReturnValue(false);
  mockUseAccessibilityControlScale.mockReturnValue(1);
  mockIsSupabaseConfigured.mockReturnValue(false);
  mockHostOuting.mockResolvedValue({ outingId: outing.id, joinCode: 'ABC123' });
  mockJoinOuting.mockResolvedValue({ outingId: outing.id });
  mockUseAuth.mockReturnValue({
    status: 'signed-in',
    userId: 'golfer-1',
    email: 'golfer@example.com',
    unverified: false,
    signIn: jest.fn(),
    signUp: jest.fn(),
    requestPasswordReset: jest.fn(),
    signOut: jest.fn(),
    tryDemo: jest.fn(),
    stopDemo: jest.fn(),
    demoExitReason: null,
  });
});

/**
 * A group given here is the open round's group too, as it is in the store while
 * the round's own group is active. Pass `roundGroup` to tell them apart.
 */
function useStoreValue(overrides: Partial<AppStore>) {
  const roundGroup = 'group' in overrides ? overrides.group : roundStore.roundGroup;
  // Every course on the phone is on the golfer's list unless a test says otherwise (#383).
  const myCourses = overrides.courses ?? roundStore.courses;
  mockUseStore.mockReturnValue({ ...roundStore, roundGroup, myCourses, ...overrides } as AppStore);
}

describe('screen accessibility', () => {
  it.each([
    ['Home', HomeScreen],
    ['Score', ScoreScreen],
    ['Settle', SettleScreen],
    ['Format', FormatScreen],
    ['Settings', SettingsScreen],
    ['Roster', RosterScreen],
    ['Courses', CoursesScreen],
    ['Course', CourseScreen],
    ['Greens', GreensScreen],
    ['Green map', GreenMapScreen],
    ['New round', NewRoundScreen],
    ['Sides', SidesScreen],
    ['History', HistoryScreen],
    ['Join', JoinScreen],
    ['My bag', BagScreen],
    ['Delete account', DeleteAccountScreen],
  ])('%s gives every button an accessible name', async (_name, ScreenComponent) => {
    expect.hasAssertions();
    await render(<ScreenComponent />);
    expectEveryControlToHaveAName();
  });

  it.each([
    ['New outing', NewOutingScreen],
    ['Outing', OutingScreen],
    ['Field games', FieldGamesScreen],
    ['Groups', GroupsScreen],
  ])('%s gives every button an accessible name', async (_name, ScreenComponent) => {
    expect.hasAssertions();
    mockUseStore.mockReturnValue(outingStore);
    await render(<ScreenComponent />);
    expectEveryControlToHaveAName();
  });

  it('Sign in gives every button an accessible name', async () => {
    expect.hasAssertions();
    await render(<SignInScreen />);
    expectEveryControlToHaveAName();
  });
});

describe('a detached outing', () => {
  it('says why it no longer syncs, and offers no sharing', async () => {
    mockIsSupabaseConfigured.mockReturnValue(true);
    mockUseStore.mockReturnValue({ ...outingStore, outing: { ...outing, detached: true } } as AppStore);
    await render(<OutingScreen />);

    expect(screen.getByText('The organiser deleted this outing')).toBeOnTheScreen();
    expect(screen.getByText(/stays on your phone/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Share this outing' })).toBeNull();
    expect(screen.queryByText('Scoring on more than one phone')).toBeNull();
    expectEveryControlToHaveAName();
  });

  it('shows the notice with no server configured too', async () => {
    mockUseStore.mockReturnValue({ ...outingStore, outing: { ...outing, detached: true } } as AppStore);
    await render(<OutingScreen />);
    expect(screen.getByText('The organiser deleted this outing')).toBeOnTheScreen();
  });

  it('offers sharing on an outing that is still there', async () => {
    mockIsSupabaseConfigured.mockReturnValue(true);
    mockUseStore.mockReturnValue(outingStore);
    await render(<OutingScreen />);
    expect(screen.queryByText('The organiser deleted this outing')).toBeNull();
    expect(screen.getByRole('button', { name: 'Share this outing' })).toBeOnTheScreen();
  });
});

describe('home screen states', () => {
  it('shows loading and the no-group setup path', async () => {
    const view = await render(<HomeScreen />);
    useStoreValue({ ready: false });
    await view.rerender(<HomeScreen />);
    expect(screen.getByText('Loading…')).toBeOnTheScreen();

    useStoreValue({ group: null, activeGroupId: null });
    await view.rerender(<HomeScreen />);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Create a group' }));
    expect(mockRouter.push).toHaveBeenCalledWith('/roster');
    await userEvent.setup().press(screen.getByRole('button', { name: 'Settings' }));
    expect(mockRouter.push).toHaveBeenCalledWith('/settings');
  });

  it('offers the correct empty-round actions for empty and complete rosters', async () => {
    // One player is enough for a round (#349): only an empty roster is sent to add players.
    const nobody = { ...group, players: [] };
    useStoreValue({ group: nobody, round: null, course: null, settlement: null });
    const view = await render(<HomeScreen />);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Add players' }));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/roster');

    // A group of one starts a round, but has no field for an outing.
    useStoreValue({ group: { ...group, players: group.players.slice(0, 1) }, round: null, course: null, settlement: null });
    await view.rerender(<HomeScreen />);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Start a round' }));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/new-round');
    expect(screen.queryByRole('button', { name: 'More than one group? Set up an outing' })).toBeNull();

    useStoreValue({ round: null, course: null, settlement: null });
    await view.rerender(<HomeScreen />);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Start a round' }));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/new-round');
    await userEvent.setup().press(
      screen.getByRole('button', { name: 'More than one group? Set up an outing' }),
    );
    expect(mockRouter.push).toHaveBeenLastCalledWith('/new-outing');
  });

  it('opens an active outing and the round, format, settings, and ledger paths', async () => {
    mockUseStore.mockReturnValue(outingStore);
    const user = userEvent.setup();
    await render(<HomeScreen />);

    await user.press(screen.getByRole('button', { name: /outing on/i }));
    expect(actions.setActiveOuting).toHaveBeenCalledWith(outing.id);
    expect(mockRouter.push).toHaveBeenLastCalledWith('/outing');
    await user.press(screen.getByRole('button', { name: 'Enter scores' }));
    await user.press(screen.getByRole('button', { name: 'Edit the format' }));
    await user.press(screen.getByRole('button', { name: 'Settings' }));
    await user.press(screen.getByRole('button', { name: /rounds? ›/i }));
    expect(mockRouter.push).toHaveBeenCalledWith('/score');
    expect(mockRouter.push).toHaveBeenCalledWith('/format');
    expect(mockRouter.push).toHaveBeenCalledWith('/settings');
    expect(mockRouter.push).toHaveBeenCalledWith('/history');
  });

  it('renders large text, singular games, no games, blocked games, and an empty season', async () => {
    mockUseLargeText.mockReturnValue(true);
    mockUseAccessibilityControlScale.mockReturnValue(2.25);
    const singleGameSettlement = {
      ...roundStore.settlement!,
      games: [
        {
          ...roundStore.settlement!.games[0],
          blocked: true,
          blockedReason: 'Pick teams first',
        },
      ],
    };
    useStoreValue({ settlement: singleGameSettlement });
    const view = await render(<HomeScreen />);
    expect(screen.getByText('swinging across 1 game')).toBeOnTheScreen();
    expect(screen.getByText('Pick teams first')).toBeOnTheScreen();

    const emptySettlement = { ...singleGameSettlement, games: [] };
    useStoreValue({ settlement: emptySettlement, rounds: [] });
    await view.rerender(<HomeScreen />);
    expect(screen.getByText('Nothing switched on. Every hole is just golf.')).toBeOnTheScreen();
    expect(screen.getByText(/Nothing settled yet/)).toBeOnTheScreen();
  });
});

describe('sign-in interactions', () => {
  function credentials() {
    const inputs = screen.getAllByDisplayValue('');
    return { email: inputs[0], password: inputs[1] };
  }

  it('validates credentials before contacting the server', async () => {
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter your email address.')).toBeOnTheScreen();
    expect(mockUseAuth().signIn).not.toHaveBeenCalled();
  });

  it('signs in and surfaces server and non-error failures', async () => {
    const signIn = jest.fn().mockRejectedValueOnce(new Error('Email not confirmed'));
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), signIn });
    const user = userEvent.setup();
    await render(<SignInScreen />);
    const fields = credentials();
    await user.type(fields.email, 'golfer@example.com');
    await user.type(fields.password, 'password1');
    await user.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('That account still needs its email confirmed.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Send the confirmation email again' })).toBeOnTheScreen();

    signIn.mockRejectedValueOnce('offline');
    await user.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Something went wrong. Try again.')).toBeOnTheScreen();
  });

  it('creates a confirmed account and can switch modes both ways', async () => {
    const signUp = jest.fn().mockResolvedValue({ needsConfirmation: false });
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), signUp });
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.press(screen.getByRole('button', { name: 'No account yet? Create one' }));
    expect(screen.getByText('Create an account')).toBeOnTheScreen();
    const fields = credentials();
    await user.type(fields.email, 'NEW@EXAMPLE.COM');
    await user.type(fields.password, 'password1');
    await user.press(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(signUp).toHaveBeenCalledWith('NEW@EXAMPLE.COM', 'password1'));
    await user.press(screen.getByRole('button', { name: 'Already have an account? Sign in' }));
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeOnTheScreen();
  });

  it('creates an unconfirmed account and handles both resend outcomes', async () => {
    const signUp = jest.fn().mockResolvedValue({ needsConfirmation: true });
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), signUp });
    mockResendConfirmation
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Failed to fetch'));
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.press(screen.getByRole('button', { name: 'No account yet? Create one' }));
    const fields = credentials();
    await user.type(fields.email, 'new@example.com');
    await user.type(fields.password, 'password1');
    await user.press(screen.getByRole('button', { name: 'Create account' }));
    const resend = await screen.findByRole('button', {
      name: 'Send the confirmation email again',
    });
    await user.press(resend);
    expect(await screen.findByText('Sent again. It can take a minute to arrive.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Send the confirmation email again' }));
    expect(await screen.findByText('Could not reach the server. Check your signal and try again.')).toBeOnTheScreen();
  });

  it('says to tap the link, confirm on the page, then sign in', async () => {
    const signUp = jest.fn().mockResolvedValue({ needsConfirmation: true });
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), signUp });
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.press(screen.getByRole('button', { name: 'No account yet? Create one' }));
    const fields = credentials();
    await user.type(fields.email, 'new@example.com');
    await user.type(fields.password, 'password1');
    await user.press(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText(
        'Account created. Tap the link in the email we sent and press Confirm my email, then come back here and sign in.',
      ),
    ).toBeOnTheScreen();
  });

  // #476: the server refuses the confirmation email when the project's hourly cap is hit
  // (429) or the mail provider refuses it (500). Nothing is queued, and no account is kept.
  it.each([
    ['the hourly cap', 'Email rate limit exceeded'],
    ['the mail provider', 'Error sending confirmation email'],
  ])('says plainly when %s stops the confirmation email', async (_cause, raw) => {
    const signUp = jest.fn().mockRejectedValue(new Error(raw));
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), signUp });
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.press(screen.getByRole('button', { name: 'No account yet? Create one' }));
    const fields = credentials();
    await user.type(fields.email, 'new@example.com');
    await user.type(fields.password, 'password1');
    await user.press(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(signUp).toHaveBeenCalled());
    expect(screen.queryByText(raw)).toBeNull();
    expect(screen.queryByText(/send shortly/)).toBeNull();
    expect(screen.getByText(/could not send the confirmation email/)).toBeOnTheScreen();
    // The account wasn't kept, so the way to retry is Create account again.
    expect(screen.getByRole('button', { name: 'Create account' })).toBeOnTheScreen();
  });
});

describe('trying the demo', () => {
  function inDemo() {
    const stopDemo = jest.fn();
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), status: 'demo', email: null, userId: null, stopDemo });
    return stopDemo;
  }

  it('is offered on the sign-in screen in both modes', async () => {
    const tryDemo = jest.fn();
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), status: 'signed-out', tryDemo });
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.press(screen.getByRole('button', { name: 'Try the demo' }));
    await user.press(screen.getByRole('button', { name: 'No account yet? Create one' }));
    await user.press(screen.getByRole('button', { name: 'Try the demo' }));
    expect(tryDemo).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['ownData', 'Your own groups and rounds need an account. Sign in or create one; the demo stays here for later.'],
    ['share', 'Sharing an outing needs an account, so the other phones know whose card is whose.'],
    ['join', 'Joining an outing needs an account.'],
  ] as const)('says on the sign-in screen, and out loud, why the demo sent someone there: %s', async (reason, text) => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(jest.fn());
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), status: 'signed-out', demoExitReason: reason });
    await render(<SignInScreen />);
    expect(screen.getByText(text)).toBeOnTheScreen();
    expect(announce).toHaveBeenCalledWith(text);
  });

  it("gives the admin, and no one else, the course suggestions and the course library (#381, #382)", async () => {
    useStoreValue({ isAdmin: true });
    const user = userEvent.setup();
    const view = await render(<SettingsScreen />);
    await user.press(screen.getByRole('button', { name: /^Course suggestions/ }));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/suggestions');
    await user.press(screen.getByRole('button', { name: /^Course library/ }));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/course-library');

    useStoreValue({ isAdmin: false });
    await view.rerender(<SettingsScreen />);
    expect(screen.queryByRole('button', { name: /^Course library/ })).toBeNull();
  });

  it('sends someone who switches Demo data off straight to sign in, with no promise of a switch', async () => {
    inDemo();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const user = userEvent.setup();
    await render(<SettingsScreen />);
    await user.press(screen.getByRole('switch', { name: 'Demo data' }));
    expect(alert).not.toHaveBeenCalled();
    expect(actions.setDemoMode).toHaveBeenCalledWith(false);
  });

  it('sends a link straight to joining an outing to sign in', async () => {
    const stopDemo = inDemo();
    await render(<JoinScreen />);
    expect(stopDemo).toHaveBeenCalledWith('join');
  });

  it('shows Sign in in Settings instead of the account, with no way to sign out or delete', async () => {
    const stopDemo = inDemo();
    const user = userEvent.setup();
    await render(<SettingsScreen />);
    expect(screen.getByText('Trying the demo')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete account' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(stopDemo).toHaveBeenCalledWith();
  });

  it('sends someone who wants to join an outing to sign in', async () => {
    const stopDemo = inDemo();
    const user = userEvent.setup();
    await render(<SettingsScreen />);
    await user.press(screen.getByRole('button', { name: /Join an outing by code/ }));
    expect(stopDemo).toHaveBeenCalledWith('join');
    expect(mockRouter.push).not.toHaveBeenCalledWith('/join');
  });

  it('sends someone who wants to share an outing to sign in, without asking the server', async () => {
    const stopDemo = inDemo();
    mockIsSupabaseConfigured.mockReturnValue(true);
    mockUseStore.mockReturnValue(outingStore);
    const user = userEvent.setup();
    await render(<OutingScreen />);
    await user.press(screen.getByRole('button', { name: 'Share this outing' }));
    expect(stopDemo).toHaveBeenCalledWith('share');
    expect(mockHostOuting).not.toHaveBeenCalled();
  });
});

describe('forgot password', () => {
  const SENT = "If there's an account for that address, we've emailed a link to it. The link works for an hour.";

  function emailField() {
    return screen.getAllByDisplayValue('')[0];
  }

  it('asks for the email first, and checks it before anything is sent', async () => {
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.press(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(screen.getByText('Enter your email address.')).toBeOnTheScreen();
    await user.type(emailField(), 'not-an-address');
    await user.press(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(screen.getByText('That does not look like an email address.')).toBeOnTheScreen();
    expect(mockUseAuth().requestPasswordReset).not.toHaveBeenCalled();
  });

  it('sends the reset to the address typed for sign-in, and never says whether it has an account', async () => {
    const requestPasswordReset = jest.fn().mockResolvedValue('sent');
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), requestPasswordReset });
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.type(emailField(), 'Golfer@Example.com');
    await user.press(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(await screen.findByText(SENT)).toBeOnTheScreen();
    expect(requestPasswordReset).toHaveBeenCalledWith('Golfer@Example.com');
  });

  it('answers the same way when the server holds the email back', async () => {
    const requestPasswordReset = jest.fn().mockResolvedValue('held-back');
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), requestPasswordReset });
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.type(emailField(), 'golfer@example.com');
    await user.press(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(await screen.findByText(SENT)).toBeOnTheScreen();
  });

  it.each([
    ['no-signal', 'Could not reach the server. Check your signal and try again.'],
    ['failed', 'The server could not send the email. Try again in a moment.'],
  ])('says so when the request is %s', async (result, message) => {
    const requestPasswordReset = jest.fn().mockResolvedValue(result);
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), requestPasswordReset });
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.type(emailField(), 'golfer@example.com');
    await user.press(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(screen.queryByText(SENT)).not.toBeOnTheScreen();
  });

  it('stays on screen but does nothing while the request is in flight', async () => {
    let finish: (result: string) => void = () => {};
    const requestPasswordReset = jest.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), requestPasswordReset } as ReturnType<typeof useAuth>);
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.type(emailField(), 'golfer@example.com');
    await user.press(screen.getByRole('button', { name: 'Forgot password?' }));
    const button = screen.getByRole('button', { name: 'Forgot password?' });
    expect(button).toBeDisabled();
    await user.press(button);
    expect(requestPasswordReset).toHaveBeenCalledTimes(1);
    await act(async () => finish('sent'));
    expect(await screen.findByText(SENT)).toBeOnTheScreen();
  });

  it('is offered only when signing in', async () => {
    const user = userEvent.setup();
    await render(<SignInScreen />);
    await user.press(screen.getByRole('button', { name: 'No account yet? Create one' }));
    expect(screen.queryByRole('button', { name: 'Forgot password?' })).not.toBeOnTheScreen();
  });
});

describe('high-branch screen state matrices', () => {
  it('covers empty and configured format states', async () => {
    useStoreValue({ round: null, course: null, group: null });
    let view = await render(<FormatScreen />);
    expect(screen.getByText('No round to configure')).toBeOnTheScreen();
    await view.unmount();

    mockUseLargeText.mockReturnValue(true);
    const ids = group.players.map((player) => player.id);
    const games = Object.fromEntries(
      Object.entries(round.games).map(([key, config], index) => [
        key,
        { ...config, on: true, stake: index % 3 === 0 ? 100 : index % 3 === 1 ? 2000 : 5000 },
      ]),
    );
    const configured = {
      ...round,
      games,
      pops: { [ids[0]]: 0, [ids[1]]: 18, [ids[2]]: 20, [ids[3]]: 3 },
      wolfPicks: [],
      options: { ...round.options, teams: [], matchPairings: [] },
    };
    useStoreValue({ round: configured as unknown as typeof round });
    view = await render(<FormatScreen />);
    expect(screen.getByText('scratch in this group')).toBeOnTheScreen();
    expect(screen.getByText('a stroke on every hole')).toBeOnTheScreen();
    expect(screen.getByText('a stroke everywhere, two on SI 1–2')).toBeOnTheScreen();
    expect(screen.getByText('strokes on SI 1–3')).toBeOnTheScreen();
    expect(screen.getByText(/Pick the Wolf/)).toBeOnTheScreen();
    expect(screen.getByText(/Everyone against everyone/)).toBeOnTheScreen();
    await view.unmount();

    useStoreValue({
      round: {
        ...configured,
        wolfPicks: [
          { hole: 0, wolf: ids[0], partner: ids[1] },
          { hole: 1, wolf: ids[1], partner: null },
        ],
        options: {
          ...configured.options,
          teams: [[ids[0], ids[1]], [ids[2], 'missing-player']],
          matchPairings: [[ids[0], ids[1]]],
        },
      } as unknown as typeof round,
    });
    view = await render(<FormatScreen />);
    expect(screen.getByText(/2 holes picked/)).toBeOnTheScreen();
    expect(screen.getAllByText(/\?\?/).length).toBeGreaterThan(0);
    await view.unmount();

    useStoreValue({
      round: {
        ...configured,
        wolfPicks: [{ hole: 0, wolf: ids[0], partner: ids[1] }],
      } as unknown as typeof round,
    });
    view = await render(<FormatScreen />);
    expect(screen.getByText(/1 hole picked/)).toBeOnTheScreen();
  });

  it('covers settlement headlines, empty sections, transfers, and line tones', async () => {
    useStoreValue({ round: null, course: null, group: null, settlement: null });
    let view = await render(<SettleScreen />);
    expect(screen.getByText('Nothing to settle')).toBeOnTheScreen();
    await view.unmount();

    const ids = group.players.map((player) => player.id);
    const base = roundStore.settlement!;
    const empty = { ...base, transfers: [], games: [], net: { [ids[0]]: 0 } };
    useStoreValue({ settlement: empty });
    view = await render(<SettleScreen />);
    expect(screen.getByText('You’re dead even')).toBeOnTheScreen();
    expect(screen.getByText(/Nobody owes anybody/)).toBeOnTheScreen();
    expect(screen.getByText(/No games switched on/)).toBeOnTheScreen();
    await view.unmount();

    mockUseLargeText.mockReturnValue(true);
    const game = base.games[0];
    const rich = {
      ...base,
      net: { ...base.net, [ids[0]]: 500, [ids[1]]: -500 },
      transfers: [
        { from: ids[1], to: ids[0], amount: 500 },
        { from: 'missing', to: ids[0], amount: 100 },
      ],
      games: [
        { ...game, lines: [] },
        {
          ...game,
          key: 'junk',
          lines: [
            { text: 'Won line', amount: '$5', tone: 'won' },
            { text: 'Pending line', amount: '—', tone: 'pending' },
          ],
        },
      ],
    };
    useStoreValue({ settlement: rich as typeof base });
    view = await render(<SettleScreen />);
    expect(screen.getByText('You’re up $5')).toBeOnTheScreen();
    expect(screen.getByText('Nothing banked yet.')).toBeOnTheScreen();
    expect(screen.getByText('Won line')).toBeOnTheScreen();
    await view.unmount();

    useStoreValue({ settlement: { ...rich, net: { ...rich.net, [ids[0]]: -300 } } as typeof base });
    view = await render(<SettleScreen />);
    expect(screen.getByText('You’re down $3')).toBeOnTheScreen();
    await view.unmount();

    useStoreValue({
      group: { ...group, youId: null },
      settlement: { ...rich, transfers: [rich.transfers[0]] } as typeof base,
    });
    view = await render(<SettleScreen />);
    expect(screen.getByText('1 hand-off')).toBeOnTheScreen();
  });

  it('covers score empty, large-text, played-hole, Wolf, press, and result branches', async () => {
    useStoreValue({ round: null, course: null, group: null, settlement: null });
    let view = await render(<ScoreScreen />);
    expect(screen.getByText('Nothing to score')).toBeOnTheScreen();
    await view.unmount();

    mockUseLargeText.mockReturnValue(true);
    mockUseAccessibilityControlScale.mockReturnValue(2.25);
    const ids = group.players.map((player) => player.id);
    const scores = Object.fromEntries(
      ids.map((id, index) => [id, [index + 1, ...Array(course.tees[0].holes.length - 1).fill(null)]]),
    );
    const games = Object.fromEntries(
      Object.entries(round.games).map(([key, config]) => [key, { ...config, on: true }]),
    );
    const playedRound = {
      ...round,
      scores,
      games,
      pops: { ...round.pops, [ids[0]]: 0, [ids[1]]: 1, [ids[2]]: 20 },
      wolfPicks: [{ hole: 0, wolf: ids[0], partner: ids[1] }],
      presses: [
        { id: 'press-1', by: ids[0], against: ids[1], startHole: 0, endHole: 8, stake: 500 },
        { id: 'press-2', by: ids[1], against: ids[0], startHole: 0, endHole: 8, stake: 500 },
      ],
    };
    const scoreSettlement = {
      ...roundStore.settlement!,
      games: roundStore.settlement!.games.map((game) =>
        game.key === 'skins' ? { ...game, carry: 3 } : game,
      ),
    };
    useStoreValue({ round: playedRound as unknown as typeof round, settlement: scoreSettlement });
    view = await render(<ScoreScreen />);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Go to hole 1' }));
    expect(screen.getByText(/takes the skin|Skin halved/)).toBeOnTheScreen();
    expect(screen.getByText(/albatross/)).toBeOnTheScreen();
    expect(screen.getByText(/eagle/)).toBeOnTheScreen();
    expect(screen.getByText(/birdie/)).toBeOnTheScreen();
    expect(screen.getAllByText(/against the rest/).length).toBeGreaterThan(0);
    await view.unmount();

    const tiedScores = Object.fromEntries(
      ids.map((id) => [id, [4, ...Array(course.tees[0].holes.length - 1).fill(null)]]),
    );
    useStoreValue({
      round: {
        ...playedRound,
        scores: tiedScores,
        wolfPicks: [{ hole: 0, wolf: ids[0], partner: null }],
      } as unknown as typeof round,
      settlement: {
        ...scoreSettlement,
        games: scoreSettlement.games.map((game) =>
          game.key === 'skins' ? { ...game, carry: 2 } : game,
        ),
      },
    });
    view = await render(<ScoreScreen />);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Go to hole 1' }));
    expect(screen.getByText(/Skin halved/)).toBeOnTheScreen();
    expect(screen.getByText(/went alone/)).toBeOnTheScreen();
    await view.unmount();

    useStoreValue({
      round: { ...playedRound, scores: tiedScores, wolfPicks: [] } as unknown as typeof round,
      settlement: scoreSettlement,
    });
    view = await render(<ScoreScreen />);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Go to hole 1' }));
    expect(screen.getByText(/no pick recorded/)).toBeOnTheScreen();
  });

  it('offers par as one tap on a blank score, and says where the first − or + lands', async () => {
    const haptic = jest.spyOn(Haptics, 'selectionAsync').mockResolvedValue(undefined);
    const [blank, scored, pickedUp] = group.players;
    const holes = course.tees[0].holes;
    const par = holes[0].par;
    const empty = () => Array(holes.length).fill(null);
    const setScore = jest.fn();
    const bumpScore = jest.fn();
    useStoreValue({
      round: {
        ...round,
        courseId: course.id,
        teeId: course.tees[0].id,
        playerTees: {},
        scores: { ...round.scores, [blank.id]: empty(), [scored.id]: [5, ...empty().slice(1)], [pickedUp.id]: empty() },
        pickups: { [`0:${pickedUp.id}`]: true },
      },
      setScore,
      bumpScore,
    });
    await render(<ScoreScreen />);
    const user = userEvent.setup();
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));

    // A blank score: par to tap, a line that says so, and hints on where − and + start.
    expect(screen.getByText(`tap ${par} for par`)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: `Decrease score for ${blank.name}` })).toHaveProp(
      'accessibilityHint',
      'Starts at a birdie',
    );
    expect(screen.getByRole('button', { name: `Increase score for ${blank.name}` })).toHaveProp(
      'accessibilityHint',
      'Starts at a bogey',
    );
    await user.press(screen.getByRole('button', { name: `Enter par, ${par}, for ${blank.name}` }));
    expect(setScore).toHaveBeenCalledWith(blank.id, 0, par);
    await user.press(screen.getByRole('button', { name: `Decrease score for ${blank.name}` }));
    expect(bumpScore).toHaveBeenCalledWith(blank.id, 0, -1);
    await user.press(screen.getByRole('button', { name: `Increase score for ${blank.name}` }));
    expect(bumpScore).toHaveBeenCalledWith(blank.id, 0, 1);
    expect(haptic).toHaveBeenCalledTimes(3);

    // A scored player: no par to tap, and no hints.
    expect(screen.queryByRole('button', { name: `Enter par, ${par}, for ${scored.name}` })).toBeNull();
    expect(screen.getByRole('button', { name: `Increase score for ${scored.name}` })).not.toHaveProp(
      'accessibilityHint',
      expect.anything(),
    );

    // A pick-up keeps its dash: nothing to tap for par, and only one blank line offers it.
    // Its − and + still start off par, so they still say where.
    expect(screen.queryByRole('button', { name: `Enter par, ${par}, for ${pickedUp.name}` })).toBeNull();
    expect(screen.getAllByText(`tap ${par} for par`)).toHaveLength(1);
    expect(screen.getByText('picked up · sits out')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: `Increase score for ${pickedUp.name}` })).toHaveProp(
      'accessibilityHint',
      'Starts at a bogey',
    );
  });

  it('covers sides without a round and with selected, unselected, and missing players', async () => {
    useStoreValue({ round: null, course: null, group: null });
    let view = await render(<SidesScreen />);
    expect(screen.getByText('No round')).toBeOnTheScreen();
    await view.unmount();

    const ids = group.players.map((player) => player.id);
    useStoreValue({
      round: {
        ...round,
        playerIds: [...ids, 'missing-player'],
        options: {
          ...round.options,
          teams: [[ids[0], ids[1]], [ids[2]]],
          matchPairings: [[ids[1], ids[0]]],
          wolfLoneMultiplier: 1,
          vegasFlipOnBirdie: false,
        },
      } as unknown as typeof round,
    });
    view = await render(<SidesScreen />);
    expect(screen.getAllByText('2/2').length).toBeGreaterThan(0);
    expect(screen.getAllByText('✓').length).toBeGreaterThan(0);
    expect(screen.getByText(/not on a side/)).toBeOnTheScreen();
  });

  it('scores, settles and sides the open round with its own players while another group is active', async () => {
    const other = dataset.groups.find((candidate) => candidate.id !== round.groupId)!;
    const first = group.players.find((player) => player.id === round.playerIds[0])!;
    useStoreValue({ group: other, activeGroupId: other.id, roundGroup: group });

    let view = await render(<ScoreScreen />);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Whole card' }));
    expect(screen.getByText(new RegExp(`^${first.name} · hole 1 · par`))).toBeOnTheScreen();
    await view.unmount();

    view = await render(<SettleScreen />);
    expect(screen.getAllByText(first.name).length).toBeGreaterThan(0);
    await view.unmount();

    await render(<SidesScreen />);
    expect(screen.getAllByText(first.name).length).toBeGreaterThan(0);
  });
});

describe('setup and outing state matrices', () => {
  it('covers new-round empty states, selections, and starting', async () => {
    useStoreValue({ group: null });
    let view = await render(<NewRoundScreen />);
    expect(screen.getByText('No group yet')).toBeOnTheScreen();
    await view.unmount();

    useStoreValue({ courses: [], course: null });
    view = await render(<NewRoundScreen />);
    expect(screen.getByText('No courses saved. You need one with a real par and stroke index per hole before pops mean anything.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Pick a course' })).toBeDisabled();
    await view.unmount();

    mockUseStore.mockReturnValue(roundStore);
    const user = userEvent.setup();
    view = await render(<NewRoundScreen />);
    expect(screen.getByText(/already a round going/)).toBeOnTheScreen();
    for (const player of group.players) {
      await user.press(screen.getByRole('button', { name: new RegExp(player.name) }));
    }
    expect(screen.getByRole('button', { name: 'Pick a player' })).toBeDisabled();
    for (const player of group.players.slice(0, 2)) {
      await user.press(screen.getByRole('button', { name: new RegExp(player.name) }));
    }
    await user.press(screen.getByRole('button', { name: /Start · 2 players/ }));
    expect(actions.startRound).toHaveBeenCalledWith(expect.objectContaining({ courseId: course.id }), { tournament: false, remember: false });
    expect(mockRouter.replace).toHaveBeenCalledWith('/format');
  });

  it('starts a tournament round with no asking, and offers none for a finished card', async () => {
    const user = userEvent.setup();
    const view = await render(<NewRoundScreen />);
    expect(screen.getByText(/^Playing under the Rules\? Turn on Tournament round/)).toBeOnTheScreen();
    await user.press(screen.getByRole('switch', { name: 'Tournament round' }));
    expect(screen.queryByText(/Rule 4\.3a\)\. The first time/)).toBeNull();
    expect(screen.queryByText(/^Playing under the Rules\?/)).toBeNull();
    expect(screen.getByRole('switch', { name: 'Tournament round' })).toBeChecked();
    expectEveryControlToHaveAName();
    await user.press(screen.getByRole('button', { name: /^Start · / }));
    expect(actions.startRound).toHaveBeenCalledWith(expect.anything(), { tournament: true, remember: true });
    await view.unmount();

    mockParams = { mode: 'card' };
    await render(<NewRoundScreen />);
    expect(screen.queryByRole('switch', { name: 'Tournament round' })).toBeNull();
  });

  it('starts New round with the switch as this phone last left it', async () => {
    useStoreValue({ tournamentNext: true });
    await render(<NewRoundScreen />);
    expect(screen.getByRole('switch', { name: 'Tournament round' })).toBeChecked();
  });

  it('tags in History a round that was a tournament round from start to finish on this phone', async () => {
    const closed = dataset.rounds.filter((candidate) => candidate.status === 'completed');
    useStoreValue({
      tournament: {
        [closed[0].id]: { on: true, fromStart: true },
        // Turned off and on again part-way: no tag.
        [closed[1].id]: { on: true, fromStart: false },
        // Still going: no tag until it closes.
        [round.id]: { on: true, fromStart: true },
      },
    });
    await render(<HistoryScreen />);
    expect(screen.getAllByText('TOURNAMENT')).toHaveLength(1);
  });

  it('covers outing sharing, group summaries, pots, standings, and closing', async () => {
    useStoreValue({ outing: null, outingCourse: null, outingGroup: null, outingSettlement: null });
    let view = await render(<OutingScreen />);
    expect(screen.getByText('No outing on')).toBeOnTheScreen();
    await view.unmount();

    mockUseLargeText.mockReturnValue(true);
    mockIsSupabaseConfigured.mockReturnValue(true);
    const base = outingStore.outingSettlement!;
    const ids = outing.field;
    const firstGame = base.fieldGames[0];
    const secondGame = base.fieldGames[1] ?? { ...firstGame, key: 'scats', name: 'Scats' };
    const settlement = {
      ...base,
      net: { ...base.net, [ids[0]]: 500, [ids[1]]: -300 },
      fieldGames: [
        {
          ...firstGame,
          entrants: ids.slice(0, 2),
          payouts: {},
          unclaimedPot: 400,
          blocked: true,
          blockedReason: 'Waiting for cards',
          pendingHoles: 1,
          holes: [{ hole: 0, complete: true }],
        },
        {
          ...secondGame,
          entrants: ids.slice(0, 3),
          payouts: { [ids[0]]: 500, missing: 200 },
          unclaimedPot: 0,
          blocked: false,
          pendingHoles: 2,
          holes: [{ hole: 0, complete: false }],
        },
      ],
      groups: base.groups.slice(0, 1).map((summary) => ({ ...summary, games: [{}] })),
    };
    const rounds = outingRounds.map((candidate, index) => ({
      ...candidate,
      teeTime: index === 0 ? '8:00' : null,
      playerIds: index === 0 ? [...candidate.playerIds, 'missing'] : candidate.playerIds,
    }));
    mockUseStore.mockReturnValue({
      ...outingStore,
      outing: { ...outing, field: [...outing.field, 'missing'] },
      outingRounds: rounds,
      outingSettlement: settlement,
    } as AppStore);
    mockHostOuting.mockResolvedValueOnce({ outingId: outing.id, joinCode: 'TEE123' });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const user = userEvent.setup();
    view = await render(<OutingScreen />);
    expect(screen.getByText('Waiting for cards')).toBeOnTheScreen();
    expect(screen.getByText('Nothing won yet.')).toBeOnTheScreen();
    expect(screen.getByText(/1 hole waiting/)).toBeOnTheScreen();
    expect(screen.getByText(/2 holes waiting/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Share this outing' }));
    expect(await screen.findByText('TEE123')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Close the outing' }));
    const buttons = alert.mock.calls.at(-1)?.[2];
    buttons?.[1]?.onPress?.();
    expect(actions.completeOuting).toHaveBeenCalledWith(outing.id);
    await view.unmount();

    mockHostOuting.mockRejectedValueOnce(new Error('No signal'));
    mockUseStore.mockReturnValue(outingStore);
    view = await render(<OutingScreen />);
    await user.press(screen.getByRole('button', { name: 'Share this outing' }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not share this outing', 'No signal'));
    await view.unmount();

    mockHostOuting.mockRejectedValueOnce('offline');
    view = await render(<OutingScreen />);
    await user.press(screen.getByRole('button', { name: 'Share this outing' }));
    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith('Could not share this outing', 'Try again in a moment.'),
    );
    alert.mockRestore();
  });

  it('says a pot nobody won is handed back rather than won', async () => {
    const base = outingStore.outingSettlement!;
    const ids = outing.field;
    const refunded = {
      ...base.fieldGames[0],
      entrants: ids.slice(0, 2),
      pot: 4000,
      buyIn: 2000,
      payouts: {},
      refunds: { [ids[0]]: 2000, [ids[1]]: 2000 },
      unclaimedPot: 0,
      blocked: false,
      pendingHoles: 0,
    };
    mockUseStore.mockReturnValue({
      ...outingStore,
      outingSettlement: { ...base, fieldGames: [refunded] },
    } as AppStore);
    const view = await render(<OutingScreen />);
    expect(screen.getByText(/\$40 handed back/)).toBeOnTheScreen();
    expect(screen.getByText('Nobody won a hole, so every buy-in goes back.')).toBeOnTheScreen();
    expect(screen.queryByText('Nothing won yet.')).toBeNull();
    await view.unmount();
  });

  it('covers new-outing empty states, field sizes, tee formats, and both start modes', async () => {
    useStoreValue({ group: null });
    let view = await render(<NewOutingScreen />);
    expect(screen.getByText('No group yet')).toBeOnTheScreen();
    await view.unmount();

    useStoreValue({ courses: [], course: null });
    view = await render(<NewOutingScreen />);
    expect(screen.getByText('No courses saved yet.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Pick a course' })).toBeDisabled();
    await view.unmount();

    const fifth = { ...group.players[0], id: 'fifth-player', name: 'Fifth Player', initials: 'FP' };
    const sixth = { ...group.players[1], id: 'sixth-player', name: 'Sixth Player', initials: 'SP' };
    const largeGroup = { ...group, players: [...group.players, fifth, sixth] };
    useStoreValue({ group: largeGroup });
    const user = userEvent.setup();
    view = await render(<NewOutingScreen />);
    expect(screen.getByText('6 in · 2 groups')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Nobody' }));
    expect(screen.getByRole('button', { name: 'Pick at least two players' })).toBeDisabled();
    await user.press(screen.getByRole('button', { name: 'Everyone' }));
    await user.press(screen.getByRole('button', { name: /Shotgun/ }));
    await user.press(screen.getByRole('button', { name: /Start · 6 out in 2 groups/ }));
    expect(actions.startOuting).toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledWith('/outing');
    await view.unmount();

    useStoreValue({ group: largeGroup });
    view = await render(<NewOutingScreen />);
    await user.press(screen.getByRole('button', { name: /Start · 6 out in 2 groups/ }));
    expect(actions.startOuting).toHaveBeenCalledTimes(2);
  });

  it('covers field-pot configuration combinations', async () => {
    useStoreValue({ outing: null, outingGroup: null });
    let view = await render(<FieldGamesScreen />);
    expect(screen.getByText('No outing on')).toBeOnTheScreen();
    await view.unmount();

    const ids = outing.field;
    const configuredOuting = {
      ...outing,
      field: [...ids, 'missing-player'],
      fieldGames: {
        fieldSkins: {
          ...outing.fieldGames.fieldSkins,
          on: true,
          buyIn: 100,
          entrants: [ids[0]],
          useNet: true,
          carry: false,
          unclaimed: 'splitAmongWinners',
        },
        scats: {
          ...outing.fieldGames.scats,
          on: true,
          buyIn: 5000,
          entrants: ids.slice(0, 3),
          useNet: false,
          carry: true,
          unclaimed: 'carry',
        },
      },
    };
    mockUseStore.mockReturnValue({ ...outingStore, outing: configuredOuting } as AppStore);
    view = await render(<FieldGamesScreen />);
    expect(screen.getByText('Decided on net')).toBeOnTheScreen();
    expect(screen.getByText('Decided on gross')).toBeOnTheScreen();
    expect(screen.getByText('Ties just push')).toBeOnTheScreen();
    expect(screen.getByText('Ties carry (rabbit)')).toBeOnTheScreen();
    expect(screen.getByText('Leftovers split among winners')).toBeOnTheScreen();
    expect(screen.getByText('Leftovers carry to next time')).toBeOnTheScreen();
    expect(screen.getByText(/Needs at least two/)).toBeOnTheScreen();
  });

  it('covers group assignment states and edits', async () => {
    useStoreValue({ outing: null, outingGroup: null, outingRounds: [] });
    let view = await render(<GroupsScreen />);
    expect(screen.getByText('No outing on')).toBeOnTheScreen();
    await view.unmount();

    const ids = outingGroup.players.map((player) => player.id);
    const rounds = [
      { ...outingRounds[0], teeTime: '8:10', playerIds: ids.slice(0, 1) },
      { ...outingRounds[1], teeTime: null, playerIds: [] },
      { ...outingRounds[0], id: 'crowded-round', name: 'Crowded', playerIds: ids.slice(0, 5) },
    ];
    mockUseStore.mockReturnValue({ ...outingStore, outingRounds: rounds } as AppStore);
    const user = userEvent.setup();
    view = await render(<GroupsScreen />);
    expect(screen.getByText('Empty — it will be dropped when you save.')).toBeOnTheScreen();
    expect(screen.getByText(/Five or more in a group/)).toBeOnTheScreen();
    const assigned = new Set(rounds.flatMap((candidate) => candidate.playerIds));
    const unassigned = outingGroup.players.find((player) => !assigned.has(player.id))!;
    await user.press(screen.getByRole('button', { name: unassigned.name }));
    expect(screen.getByText(/tap a group below/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: `Move into ${rounds[1].name}` }));
    expect(screen.getByRole('button', { name: 'Save the groups' })).toBeEnabled();
    await user.press(screen.getByRole('button', { name: 'Add another group' }));
    expect(screen.getByText('Group 4')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Save the groups' }));
    expect(actions.setOutingGroups).toHaveBeenCalled();
  });

  it('covers joining success and both error shapes', async () => {
    mockIsSupabaseConfigured.mockReturnValue(true);
    mockJoinOuting
      .mockResolvedValueOnce({ outingId: 'outing-joined' } as never)
      .mockRejectedValueOnce(new Error('Code expired'))
      .mockRejectedValueOnce('offline');
    const user = userEvent.setup();

    let view = await render(<JoinScreen />);
    await user.type(screen.getByPlaceholderText('ABC123'), 'abc1237');
    await user.press(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/outing?joined=outing-joined'));
    await view.unmount();

    view = await render(<JoinScreen />);
    await user.type(screen.getByPlaceholderText('ABC123'), 'bad111');
    await user.press(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByText('Code expired')).toBeOnTheScreen();
    await view.unmount();

    view = await render(<JoinScreen />);
    await user.type(screen.getByPlaceholderText('ABC123'), 'bad222');
    await user.press(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByText('Could not join that outing.')).toBeOnTheScreen();
  });
});

describe('management screen state matrices', () => {
  it('covers roster onboarding, an empty roster, editing, adding, and removing', async () => {
    useStoreValue({ group: null });
    const user = userEvent.setup();
    let view = await render(<RosterScreen />);
    await user.type(screen.getByPlaceholderText('Saturday Dogs'), 'New Group');
    await user.press(screen.getByRole('button', { name: 'Create group' }));
    expect(actions.createGroup).toHaveBeenCalledWith('New Group');
    await view.unmount();

    useStoreValue({ group: { ...group, players: [], youId: null } });
    view = await render(<RosterScreen />);
    expect(screen.getByText(/Nobody yet/)).toBeOnTheScreen();
    await view.unmount();

    mockUseStore.mockReturnValue(roundStore);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    view = await render(<RosterScreen />);
    const me = group.players.find((player) => player.id === group.youId)!;
    const other = group.players.find((player) => player.id !== group.youId)!;
    await user.press(screen.getByRole('button', { name: new RegExp(me.name) }));
    expect(screen.getByText('tap to close')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: new RegExp(me.name) }));
    await user.press(screen.getByRole('button', { name: new RegExp(other.name) }));
    await user.press(screen.getByRole('button', { name: 'This is me' }));
    await user.press(screen.getByRole('button', { name: 'Remove' }));
    alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.();
    expect(actions.removePlayer).toHaveBeenCalledWith(group.id, other.id);
    await user.type(screen.getByPlaceholderText('Name'), 'New Golfer');
    await user.press(screen.getByRole('button', { name: 'Add' }));
    expect(actions.addPlayer).toHaveBeenCalled();
    alert.mockRestore();
  });

  it('abandons a solo round from Settle: kept in History, or deleted after a second confirm', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const choose = (text: string) => alert.mock.calls.at(-1)?.[2]?.find((b) => b.text === text)?.onPress?.();
    const user = userEvent.setup();
    let view = await render(<SettleScreen />);

    await user.press(screen.getByRole('button', { name: 'Abandon round' }));
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Abandon this round?');
    expect(alert.mock.calls.at(-1)?.[2]?.map((b) => b.text)).toEqual(['Not yet', 'Delete round', 'Keep in History']);
    choose('Keep in History');
    expect(actions.abandonRound).toHaveBeenCalledWith(round.id);
    expect(mockRouter.replace).toHaveBeenCalledWith('/');

    await user.press(screen.getByRole('button', { name: 'Abandon round' }));
    choose('Delete round');
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Delete this round?');
    expect(actions.deleteRound).not.toHaveBeenCalled();
    choose('Delete');
    expect(actions.deleteRound).toHaveBeenCalledWith(round.id);
    await view.unmount();

    // A round in an outing ends with the outing.
    mockUseStore.mockReturnValue(outingStore);
    view = await render(<SettleScreen />);
    expect(screen.queryByRole('button', { name: 'Abandon round' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Post to the season ledger' })).toBeOnTheScreen();
    await view.unmount();

    // A card being typed in has Discard card on Score instead.
    useStoreValue({ round: { ...round, entry: 'card' } });
    view = await render(<SettleScreen />);
    expect(screen.queryByRole('button', { name: 'Abandon round' })).toBeNull();
    alert.mockRestore();
  });

  it('offers Abandon on a solo open round in History, and shows an abandoned round without money', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const last = () => alert.mock.calls.at(-1)!;
    const choose = (text: string) => last()[2]?.find((b) => b.text === text)?.onPress?.();
    const user = userEvent.setup();
    const label = new RegExp(course.name);

    useStoreValue({ rounds: [round], courses: [course] });
    let view = await render(<HistoryScreen />);
    expect(screen.getByRole('button', { name: label })).not.toHaveAccessibleName(/ABANDONED/);
    await user.press(screen.getByRole('button', { name: label }));
    expect(last()[1]).toBe('This round is still going.');
    expect(last()[2]?.map((b) => b.text)).toEqual(['Cancel', 'Abandon round', 'Resume']);
    choose('Resume');
    expect(actions.setActiveRound).toHaveBeenCalledWith(round.id);
    expect(mockRouter.replace).toHaveBeenCalledWith('/score');

    await user.press(screen.getByRole('button', { name: label }));
    choose('Abandon round');
    expect(last()[0]).toBe('Abandon this round?');
    choose('Keep in History');
    expect(actions.abandonRound).toHaveBeenCalledWith(round.id);
    expect(mockRouter.replace).toHaveBeenLastCalledWith('/');

    await user.press(screen.getByRole('button', { name: label }));
    choose('Abandon round');
    choose('Delete round');
    choose('Delete');
    expect(actions.deleteRound).toHaveBeenCalledWith(round.id);
    await view.unmount();

    // A round in an outing ends with the outing.
    useStoreValue({ rounds: [{ ...round, outingId: outing.id }], courses: [course] });
    view = await render(<HistoryScreen />);
    await user.press(screen.getByRole('button', { name: label }));
    expect(last()[2]?.map((b) => b.text)).toEqual(['Cancel', 'Resume']);
    await view.unmount();

    // Nor does a card being typed in, which has Discard card.
    useStoreValue({ rounds: [{ ...round, entry: 'card' }], courses: [course] });
    view = await render(<HistoryScreen />);
    await user.press(screen.getByRole('button', { name: label }));
    expect(last()[2]?.map((b) => b.text)).toEqual(['Cancel', 'Resume']);
    await view.unmount();

    // An abandoned round is tagged, shows no money, and can be reopened or deleted.
    const abandoned = { ...round, status: 'abandoned' as const, completedAt: round.startedAt + 1 };
    useStoreValue({ rounds: [abandoned], courses: [course] });
    view = await render(<HistoryScreen />);
    expect(screen.getByText('ABANDONED')).toBeOnTheScreen();
    // The row is one button named by its text, so a screen reader hears the tag with the course.
    expect(screen.getByRole('button', { name: label })).toHaveAccessibleName(
      new RegExp(`^${course.name}\\s+ABANDONED\\b`),
    );
    expect(screen.queryByText(/^([+−]\$\d|even)/)).toBeNull();
    // It's the only round, and it doesn't count, so there are no season totals.
    expect(screen.queryByText(/Season totals/)).toBeNull();
    await user.press(screen.getByRole('button', { name: label }));
    expect(last()[1]).toBe('This round was abandoned. It doesn’t count in the season ledger.');
    expect(last()[2]?.map((b) => b.text)).toEqual(['Cancel', 'Delete', 'Reopen']);
    choose('Reopen');
    expect(actions.reopenRound).toHaveBeenCalledWith(round.id);
    alert.mockRestore();
  });

  it('covers history without a group, without rounds, and active/completed actions', async () => {
    useStoreValue({ group: null });
    let view = await render(<HistoryScreen />);
    expect(screen.getByText('History')).toBeOnTheScreen();
    await view.unmount();

    useStoreValue({ rounds: [] });
    view = await render(<HistoryScreen />);
    expect(screen.getByText('Nothing played yet.')).toBeOnTheScreen();
    await view.unmount();

    mockUseStore.mockReturnValue(roundStore);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const user = userEvent.setup();
    view = await render(<HistoryScreen />);
    const roundButtons = screen.getAllByRole('button').filter((button) =>
      button.props.accessibilityState == null,
    );
    const live = roundButtons.find((button) => /LIVE/.test(button.props.accessibilityLabel ?? ''));
    if (live) await user.press(live);
    else {
      const liveText = screen.getByText('LIVE');
      await user.press(liveText);
    }
    // An open round asks first, then resumes.
    expect(actions.setActiveRound).not.toHaveBeenCalled();
    alert.mock.calls.at(-1)?.[2]?.find((b) => b.text === 'Resume')?.onPress?.();
    expect(actions.setActiveRound).toHaveBeenCalled();

    await view.unmount();
    useStoreValue({
      rounds: [{ ...round, status: 'completed', completedAt: round.startedAt + 1 }],
      courses: [course],
    });
    view = await render(<HistoryScreen />);
    // Only an abandoned round carries the tag in its name.
    expect(screen.getByRole('button', { name: new RegExp(course.name) })).not.toHaveAccessibleName(/ABANDONED/);
    await user.press(screen.getByRole('button', { name: new RegExp(course.name) }));
    const firstDialog = alert.mock.calls.at(-1)?.[2];
    firstDialog?.[2]?.onPress?.();
    expect(actions.reopenRound).toHaveBeenCalled();
    firstDialog?.[1]?.onPress?.();
    alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.();
    expect(actions.deleteRound).toHaveBeenCalled();
    alert.mockRestore();
  });

  it('keeps a history row usable when its course and local player identity are gone', async () => {
    useStoreValue({
      group: { ...group, youId: null },
      rounds: [{ ...round, courseId: 'deleted-course', status: 'active' }],
      courses: [],
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const user = userEvent.setup();
    await render(<HistoryScreen />);
    expect(screen.getByText('Unknown course')).toBeOnTheScreen();
    expect(screen.getByText(/thru 0/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /Unknown course/ }));
    alert.mock.calls.at(-1)?.[2]?.find((b) => b.text === 'Resume')?.onPress?.();
    expect(actions.setActiveRound).toHaveBeenCalledWith(round.id);
    alert.mockRestore();
  });

  it('says plainly that the account was deleted on another phone, and points to signing out (#486)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    mockUseStore.mockReturnValue({
      ...roundStore,
      demoMode: false,
      // A message never comes with this state; one here shows it would stay unshown.
      sync: { status: 'account-deleted', at: 1, message: 'groups: violates foreign key constraint' },
    } as AppStore);
    await render(<SettingsScreen />);

    expect(screen.getByText('Account deleted')).toBeOnTheScreen();
    expect(screen.getByText(/This account was deleted on another phone/)).toBeOnTheScreen();
    expect(screen.getByText(/Nothing on this phone will be backed up/)).toBeOnTheScreen();
    expect(screen.getByText(/stays on this phone/)).toBeOnTheScreen();
    expect(screen.getByText(/Sign out below/)).toBeOnTheScreen();
    expect(screen.getByText(/erase it/)).toBeOnTheScreen();
    expect(screen.queryByText(/will go up when it can/)).not.toBeOnTheScreen();
    expect(screen.queryByText(/foreign key|Could not reach the server/)).not.toBeOnTheScreen();

    await userEvent.setup().press(screen.getByRole('button', { name: 'Sign out' }));
    alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.();
    expect(mockUseAuth().signOut).toHaveBeenCalled();
    alert.mockRestore();
  });

  it('covers live settings, demo settings, group switching, sync errors, and auth variants', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const user = userEvent.setup();
    const extraGroup = { ...group, id: 'extra-group', name: 'Solo Group', players: group.players.slice(0, 1) };
    mockUseStore.mockReturnValue({
      ...roundStore,
      groups: [group, extraGroup],
      outings: [{ ...outing, groupId: extraGroup.id, name: 'Live Day' }],
      sync: { status: 'error', at: null, message: null },
    } as AppStore);
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), unverified: true, email: null });
    let view = await render(<SettingsScreen />);
    expect(screen.getByText('Signed in')).toBeOnTheScreen();
    expect(screen.getByText(/Could not reach the server/)).toBeOnTheScreen();
    expect(screen.getByText(/1 player · Live Day on now/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Solo Group, 1 player, Live Day on now' }));
    expect(actions.setActiveGroup).toHaveBeenCalledWith(extraGroup.id);
    await user.press(screen.getByRole('switch', { name: 'Demo data' }));
    alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.();
    expect(actions.setDemoMode).toHaveBeenCalledWith(false);
    await user.press(screen.getByRole('button', { name: 'Reset demo data' }));
    alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.();
    expect(actions.resetDemoData).toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Sign out' }));
    alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.();
    expect(mockUseAuth().signOut).toHaveBeenCalled();
    await view.unmount();

    mockUseStore.mockReturnValue({ ...roundStore, demoMode: false, groups: [group] } as AppStore);
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), status: 'signed-out' });
    view = await render(<SettingsScreen />);
    await user.press(screen.getByRole('switch', { name: 'Demo data' }));
    expect(actions.setDemoMode).toHaveBeenCalledWith(true);
    await user.press(screen.getByRole('button', { name: 'Erase my data' }));
    expect(alert.mock.calls.at(-1)?.[1]).toMatch(/^Deletes every group, course and round/);
    alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.();
    expect(actions.eraseLiveData).toHaveBeenCalled();
    expect(screen.queryByText('Account')).not.toBeOnTheScreen();
    await view.unmount();

    // With the course library, the courses stay in it (#514).
    mockUseStore.mockReturnValue({ ...roundStore, demoMode: false, libraryOpen: true, groups: [group] } as AppStore);
    await render(<SettingsScreen />);
    await user.press(screen.getByRole('button', { name: 'Erase my data' }));
    expect(alert.mock.calls.at(-1)?.[1]).toMatch(/^Deletes every group and round .* Courses you added .* stay in Press for everyone/);
    alert.mockRestore();
  });

  it('chooses how the bag\'s owner usually scores, starting from their handicap or a guess', async () => {
    const user = userEvent.setup();
    useStoreValue({ usualScore: '80s' });
    let view = await render(<BagScreen />);
    expect(screen.getByRole('radio', { name: '80s' })).toBeChecked();
    expect(screen.getByText(/^Over 18 holes\. Club suggestions/)).toBeTruthy();
    await user.press(screen.getByRole('radio', { name: '100s or more' }));
    expect(actions.setUsualScore).toHaveBeenCalledWith('100s');
    await view.unmount();

    useStoreValue({ usualScore: null, groups: [] });
    view = await render(<BagScreen />);
    expect(screen.getByRole('radio', { name: '90s' })).toBeChecked();
    expect(screen.getByText(/^Over 18 holes \(a starting guess\)\./)).toBeTruthy();
    await view.unmount();

    const yours = { ...roundStore.groups[0], youId: roundStore.groups[0].players[0].id };
    yours.players = yours.players.map((p, i) => (i === 0 ? { ...p, handicapIndex: 4 } : p));
    useStoreValue({ usualScore: null, groups: [yours] });
    await render(<BagScreen />);
    expect(screen.getByRole('radio', { name: '70s' })).toBeChecked();
    expect(screen.getByText(/^Over 18 holes \(from your handicap\)\./)).toBeTruthy();
  });

  it('offers Delete account only when signed in, including in demo mode', async () => {
    const user = userEvent.setup();
    let view = await render(<SettingsScreen />);
    expect(roundStore.demoMode).toBe(true);
    await user.press(screen.getByRole('button', { name: 'Delete account' }));
    expect(mockRouter.push).toHaveBeenCalledWith('/delete-account');
    await view.unmount();

    useStoreValue({ demoMode: false });
    view = await render(<SettingsScreen />);
    expect(screen.getByRole('button', { name: 'Delete account' })).toBeOnTheScreen();
    await view.unmount();

    for (const status of ['signed-out', 'disabled'] as const) {
      mockUseAuth.mockReturnValue({ ...mockUseAuth(), status });
      view = await render(<SettingsScreen />);
      expect(screen.queryByRole('button', { name: 'Delete account' })).not.toBeOnTheScreen();
      await view.unmount();
    }
  });

  it('links to the privacy policy and support page whatever the sign-in state', async () => {
    const user = userEvent.setup();
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const screens = [
      ['signed-in', 'About'],
      ['disabled', 'About'],
      ['signed-out', 'Once you are in'],
    ] as const;
    for (const [status, showing] of screens) {
      mockUseAuth.mockReturnValue({ ...mockUseAuth(), status });
      const view = await render(<AuthGate><SettingsScreen /></AuthGate>);
      expect(screen.getByText(showing)).toBeOnTheScreen();
      await user.press(screen.getByRole('link', { name: 'Privacy policy' }));
      expect(openURL).toHaveBeenLastCalledWith('https://pressgolf.cc/privacy/');
      await user.press(screen.getByRole('link', { name: 'Support' }));
      expect(openURL).toHaveBeenLastCalledWith('https://pressgolf.cc/');
      await view.unmount();
    }
    openURL.mockRestore();
  });

  it('opens the bag from Settings', async () => {
    const user = userEvent.setup();
    await render(<SettingsScreen />);
    await user.press(screen.getByRole('button', { name: /^My bag/ }));
    expect(mockRouter.push).toHaveBeenCalledWith('/bag');
  });

  it('starts an empty bag from a full set', async () => {
    const user = userEvent.setup();
    useStoreValue({ clubs: [], marks: [] });
    await render(<BagScreen />);
    expect(screen.getByText('No clubs yet')).toBeTruthy();
    await user.press(screen.getByRole('button', { name: 'Start with a full set' }));
    expect(actions.fillBag).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ name: 'Driver', carry: null })]));
    expect(actions.fillBag.mock.calls[0][0]).toHaveLength(13);
  });

  it('types carries, flags one out of order or out of range, and adds and removes clubs', async () => {
    const user = userEvent.setup();
    const clubs = [
      { id: 'k6', name: '6 iron', carry: 165 },
      { id: 'k7', name: '7 iron', carry: 175 },
      { id: 'k8', name: '8 iron', carry: null },
    ];
    useStoreValue({ clubs });
    await render(<BagScreen />);
    expect(screen.getByText('3 clubs')).toBeTruthy();
    expect(screen.getByText('Carries further than your 6 iron.')).toBeTruthy();

    const eight = screen.getByLabelText('8 iron carry, in yards');
    await user.type(eight, '145');
    expect(actions.setCarry).toHaveBeenLastCalledWith('k8', 145);
    await user.clear(eight);
    await user.type(eight, '600');
    expect(actions.setCarry).toHaveBeenLastCalledWith('k8', null);
    expect(screen.getByText('A carry is 1 to 450 yards.')).toBeTruthy();

    await user.press(screen.getByRole('button', { name: 'Remove 7 iron' }));
    expect(actions.removeClub).toHaveBeenCalledWith('k7');

    await user.press(screen.getByRole('button', { name: 'Add a club' }));
    expect(screen.queryByRole('button', { name: 'Add 6 iron' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Add Driver' }));
    expect(actions.addClub).toHaveBeenCalledWith('Driver');
    await user.type(screen.getByLabelText('Another club'), '60° wedge');
    await user.press(screen.getByRole('button', { name: 'Add' }));
    expect(actions.addClub).toHaveBeenLastCalledWith('60° wedge');
    expect(screen.getByLabelText('Another club').props.value).toBe('');
    await user.press(screen.getByRole('button', { name: 'Done adding' }));
    expect(screen.getByRole('button', { name: 'Add a club' })).toBeTruthy();
  });

  it('says how many tracked shots go with a club it removes, and asks nothing for a club with none (#295)', async () => {
    const user = userEvent.setup();
    const alert = jest.spyOn(Alert, 'alert');
    const clubs = [
      { id: 'k6', name: '6 iron', carry: 165 },
      { id: 'k7', name: '7 iron', carry: 155 },
      { id: 'k8', name: '8 iron', carry: 145 },
    ];
    const mark = (id: string, clubId: string | null, kind: 'full' | 'green' = 'full') => ({
      id,
      roundId: round.id,
      hole: 1,
      position: { lat: 45.5, lng: -122.6 },
      accuracy: 5,
      at: 1,
      kind,
      clubId,
    });
    useStoreValue({ clubs, marks: [mark('m1', 'k7'), mark('m2', 'k7'), mark('m3', 'k8'), mark('m4', null, 'green')] });
    await render(<BagScreen />);

    await user.press(screen.getByRole('button', { name: 'Remove 6 iron' }));
    expect(alert).not.toHaveBeenCalled();
    expect(actions.removeClub).toHaveBeenLastCalledWith('k6');

    await user.press(screen.getByRole('button', { name: 'Remove 7 iron' }));
    expect(alert).toHaveBeenLastCalledWith('Remove 7 iron?', 'Its 2 tracked shots go with it.', expect.any(Array));
    expect(actions.removeClub).toHaveBeenCalledTimes(1);
    const buttons = alert.mock.lastCall?.[2] as { text: string; onPress?: () => void }[];
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Remove']);
    await act(async () => buttons.find((b) => b.text === 'Remove')?.onPress?.());
    expect(actions.removeClub).toHaveBeenLastCalledWith('k7');

    await user.press(screen.getByRole('button', { name: 'Remove 8 iron' }));
    expect(alert).toHaveBeenLastCalledWith('Remove 8 iron?', 'Its 1 tracked shot goes with it.', expect.any(Array));
    alert.mockRestore();
  });

  it('shows a club\'s tracked carry from five counting shots, and Use types it in (#297)', async () => {
    const user = userEvent.setup();
    const clubs = [
      { id: 'k7', name: '7 iron', carry: 155 },
      { id: 'k8', name: '8 iron', carry: 145 },
      { id: 'k9', name: '9 iron', carry: 135 },
    ];
    // Due north on hole 1 of a posted round, where the demo's courses have no map: every lie reads rough.
    const north = frame({ lat: 45.5, lng: -122.6 }, 0);
    let at = 1;
    const shot = (clubId: string, yards: number) => [
      { id: `m${at}`, roundId: round.id, hole: 1, position: north.toLatLng([0, 0]), accuracy: 4, at: at++, kind: 'full' as const, clubId },
      { id: `m${at}`, roundId: round.id, hole: 1, position: north.toLatLng([0, yards * 0.9144]), accuracy: 4, at: at++, kind: 'partial' as const, clubId: null },
    ];
    const times = (n: number, clubId: string, yards: number) => Array.from({ length: n }, () => shot(clubId, yards)).flat();
    // 152.25 yards, less a short iron's roll in rough (1.5%), is a 150-yard carry; the 9 iron's 137 is a 135 it already has.
    const marks = [...times(5, 'k7', 152.25), ...times(4, 'k8', 142), ...times(6, 'k9', 137)];
    useStoreValue({ clubs, marks, rounds: [{ ...round, status: 'completed' }] });
    await render(<BagScreen />);

    expect(screen.getByText('Tracked 150 yd, from 5 tracked shots')).toBeTruthy();
    expect(screen.queryByText(/^Tracked .* from 4 tracked shots/)).toBeNull();
    expect(screen.getByText('Tracked 135 yd, from 6 tracked shots')).toBeTruthy();
    // Nothing to use where the typed carry is already the tracked one.
    expect(screen.queryByRole('button', { name: 'Use 135 yards for 9 iron' })).toBeNull();

    await user.press(screen.getByRole('button', { name: 'Use 150 yards for 7 iron' }));
    expect(actions.takeTrackedCarry).toHaveBeenCalledWith('k7');
    expect(screen.getByLabelText('7 iron carry, in yards').props.value).toBe('150');
  });

  it('shows a club\'s measured spread from ten counting shots (#299)', async () => {
    const clubs = [
      { id: 'k7', name: '7 iron', carry: 150 },
      { id: 'k8', name: '8 iron', carry: 140 },
    ];
    // Due north on hole 1 of a posted round, where the demo's courses have no map: every lie reads rough, a 1.5% roll.
    const north = frame({ lat: 45.5, lng: -122.6 }, 0);
    let at = 1;
    const shot = (clubId: string, yards: number) => [
      { id: `m${at}`, roundId: round.id, hole: 1, position: north.toLatLng([0, 0]), accuracy: 4, at: at++, kind: 'full' as const, clubId },
      { id: `m${at}`, roundId: round.id, hole: 1, position: north.toLatLng([0, yards * 0.9144]), accuracy: 4, at: at++, kind: 'partial' as const, clubId: null },
    ];
    // The 7 iron goes 145 to 154 yards: a 2.23% spread of its 147-yard tracked carry, 3 yards. Nine 8 irons aren't enough.
    const marks = [
      ...[145, 146, 147, 148, 149, 150, 151, 152, 153, 154].flatMap((yards) => shot('k7', yards)),
      ...Array.from({ length: 9 }, (_, i) => shot('k8', 135 + i)).flat(),
    ];
    useStoreValue({ clubs, marks, rounds: [{ ...round, status: 'completed' }] });
    await render(<BagScreen />);

    expect(screen.getByText('Tracked 147 yd, from 10 tracked shots. Two in three within 3 yd.')).toBeTruthy();
    // 139 yards in the middle, less the roll: 137.
    expect(screen.getByText('Tracked 137 yd, from 9 tracked shots')).toBeTruthy();
  });

  it('opens a club\'s tracked shots from its name (#298)', async () => {
    const user = userEvent.setup();
    useStoreValue({ clubs: [{ id: 'k7', name: '7 iron', carry: 150 }] });
    await render(<BagScreen />);
    await user.press(screen.getByRole('button', { name: 'Tracked shots with 7 iron' }));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/club-shots', params: { club: 'k7' } });
  });

  it('lists a club\'s tracked shots newest first, says why one doesn\'t count, and deletes one (#298)', async () => {
    const user = userEvent.setup();
    const alert = jest.spyOn(Alert, 'alert');
    const courseName = dataset.courses.find((c) => c.id === round.courseId)!.name;
    // Due north on hole 1 of a posted round, on 15 June 2025, where the demo's courses have no map: every lie reads rough.
    const north = frame({ lat: 45.5, lng: -122.6 }, 0);
    let at = 1_750_000_000_000;
    const mark = (yards: number, kind: 'full' | 'partial', accuracy = 4) => ({
      id: `m${at}`,
      roundId: round.id,
      hole: 1,
      position: north.toLatLng([0, yards * 0.9144]),
      accuracy,
      at: (at += 60_000),
      kind,
      clubId: kind === 'full' ? 'k7' : null,
    });
    // 152.25 yards, less a short iron's roll in rough (1.5%), is a 150-yard carry.
    const marks = [mark(0, 'full'), mark(152.25, 'partial'), mark(0, 'full', 30), mark(160, 'partial'), mark(0, 'full')];
    useStoreValue({ clubs: [{ id: 'k7', name: '7 iron', carry: 150 }], marks, rounds: [{ ...round, status: 'completed' }] });
    mockParams = { club: 'k7' };
    await render(<ClubShotsScreen />);

    expect(screen.getAllByText(`Jun 15, 2025 · ${courseName} · Hole 1`)).toHaveLength(3);
    expect(screen.getByText('152 yd measured · 150 yd carry')).toBeTruthy();
    expect(screen.getByText('160 yd measured · 158 yd carry')).toBeTruthy();
    const reasons = screen.getAllByText(/^Doesn’t count: /).map((t) => t.props.children);
    expect(reasons).toEqual(['Doesn’t count: no finish', 'Doesn’t count: GPS too rough']);

    // Named apart, though all three are on the same hole the same day.
    expect(screen.getByRole('button', { name: 'Delete the 7 iron tracked shot on hole 1, Jun 15, 2025, no finish' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete the 7 iron tracked shot on hole 1, Jun 15, 2025, 160 yards' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete the 7 iron tracked shot on hole 1, Jun 15, 2025, 152 yards' })).toBeTruthy();
    await user.press(screen.getByRole('button', { name: 'Delete the 7 iron tracked shot on hole 1, Jun 15, 2025, 152 yards' }));
    expect(alert).toHaveBeenLastCalledWith('Delete this tracked shot?', 'It won’t count for 7 iron again.', expect.any(Array));
    const buttons = alert.mock.lastCall?.[2] as { text: string; onPress?: () => void }[];
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Delete']);
    await act(async () => buttons.find((b) => b.text === 'Delete')?.onPress?.());
    expect(actions.deleteTrackedShot).toHaveBeenLastCalledWith(marks[0].id);
    alert.mockRestore();
  });

  it('says plainly when a club has no tracked shots (#298)', async () => {
    useStoreValue({ clubs: [{ id: 'k7', name: '7 iron', carry: 150 }], marks: [] });
    mockParams = { club: 'k7' };
    await render(<ClubShotsScreen />);
    expect(screen.getByText('No tracked shots yet')).toBeTruthy();
    expectEveryControlToHaveAName();
  });

  it('says a full bag holds no more', async () => {
    useStoreValue({ clubs: Array.from({ length: 20 }, (_, i) => ({ id: `k${i}`, name: `Club ${i}`, carry: null })) });
    await render(<BagScreen />);
    expect(screen.getByText('20 clubs is as many as a bag holds here.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a club' })).toBeNull();
  });

  it('offers the four themes and four accents, and says which is chosen', async () => {
    const user = userEvent.setup();
    mockUseStore.mockReturnValue({ ...roundStore, groups: [group] } as AppStore);
    const setting = { choice: { base: 'light', accent: 'violet' } as const, setBase: jest.fn(), setAccent: jest.fn() };
    await render(
      <ThemeSettingContext.Provider value={setting}>
        <ThemeContext.Provider value={themeFor(setting.choice)}>
          <SettingsScreen />
        </ThemeContext.Provider>
      </ThemeSettingContext.Provider>,
    );

    const themes = screen.getAllByRole('radio', { name: / theme$/ });
    expect(themes.map((r) => r.props.accessibilityLabel)).toEqual([
      'Dark theme',
      'Dark, high contrast theme',
      'Light theme',
      'Light, high contrast theme',
    ]);
    expect(screen.getByRole('radio', { name: 'Light theme' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Dark theme' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Violet accent' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Green accent' })).not.toBeChecked();

    await user.press(screen.getByRole('radio', { name: 'Dark, high contrast theme' }));
    expect(setting.setBase).toHaveBeenCalledWith('darkContrast');
    await user.press(screen.getByRole('radio', { name: 'Gold accent' }));
    expect(setting.setAccent).toHaveBeenCalledWith('gold');
  });

  it('finds a course\'s greens on OpenStreetMap, keeps the ones marked on the course, and saves the rest', async () => {
    const user = userEvent.setup();
    const match = { osmType: 'way' as const, osmId: 35679036, name: 'Torrey Pines South Course', place: 'San Diego, California', center: null };
    jest.mocked(findCourses).mockResolvedValue([match]);
    jest.mocked(fetchCourseFeatures).mockResolvedValue(torrey.elements as never);
    const marked = { number: 3, middle: { lat: 32.8977, lng: -117.2507 }, front: null, back: null, source: 'marked' as const };
    const drawn = { id: 'map:ob-1', kind: 'outOfBounds' as const, hole: null, points: [{ lat: 32.9, lng: -117.25 }, { lat: 32.91, lng: -117.25 }], source: 'map' as const };
    useStoreValue({ courses: [{ ...course, greens: [marked], features: [drawn] }] });
    await render(<GreensScreen />);

    expect(screen.getByDisplayValue(course.name)).toBeOnTheScreen();
    await user.clear(screen.getByDisplayValue(course.name));
    await user.type(screen.getByLabelText('Course name on OpenStreetMap'), 'Torrey Pines South');
    await user.press(screen.getByRole('button', { name: 'Search' }));
    expect(findCourses).toHaveBeenCalledWith('Torrey Pines South');

    await user.press(screen.getByRole('button', { name: 'Torrey Pines South Course · San Diego, California' }));
    expect(fetchCourseFeatures).toHaveBeenCalledWith(match, expect.objectContaining({ onRetry: expect.any(Function) }));
    expect(screen.getByText(`Greens for 2 of ${course.tees[0].holes.length} holes`)).toBeOnTheScreen();
    expect(screen.getByText(/Not mapped: holes 1, 2, 4/)).toBeOnTheScreen();
    expect(screen.getByText('Hole 3 keeps the green you marked.')).toBeOnTheScreen();
    expect(screen.getByText(/^Course map: \d+ bunkers, .* and the course edge\.$/)).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Save 1 green and the course map' }));
    const [courseId, greens] = jest.mocked(actions.setGreens).mock.lastCall!;
    expect(courseId).toBe(course.id);
    expect(greens.map((g: { number: number; source: string }) => [g.number, g.source])).toEqual([[3, 'marked'], [8, 'osm']]);
    const [mapCourseId, features] = jest.mocked(actions.setFeatures).mock.lastCall!;
    expect(mapCourseId).toBe(course.id);
    expect(features).toContainEqual(drawn);
    expect(features.filter((f: { kind: string }) => f.kind === 'holeLine')).toHaveLength(2);
    expect(mockRouter.back).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: /OpenStreetMap contributors/ })).toBeOnTheScreen();
  });

  it('says when OpenStreetMap has no such course, has no greens for it, or can\'t be reached', async () => {
    const user = userEvent.setup();
    const match = { osmType: 'relation' as const, osmId: 1, name: 'Goat Track', place: '', center: null };
    jest.mocked(findCourses).mockResolvedValueOnce([]).mockResolvedValueOnce([match]).mockRejectedValueOnce(new Error('OpenStreetMap is busy. Try again in a minute.'));
    jest.mocked(fetchCourseFeatures).mockResolvedValue([]);
    await render(<GreensScreen />);

    await user.press(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByText('No golf course by that name')).toBeOnTheScreen();

    await act(async () => screen.getByLabelText('Course name on OpenStreetMap').props.onSubmitEditing?.());
    await user.press(screen.getByRole('button', { name: 'Goat Track' }));
    expect(screen.getByText('This course has no greens mapped yet.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();

    await user.press(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByText('OpenStreetMap is busy. Try again in a minute.')).toBeOnTheScreen();
  });

  it('says it is still trying while OpenStreetMap is slow', async () => {
    const user = userEvent.setup();
    const match = { osmType: 'relation' as const, osmId: 1, name: 'Goat Track', place: '', center: null };
    jest.mocked(findCourses).mockResolvedValue([match]);
    jest.mocked(fetchCourseFeatures).mockImplementationOnce((_match, options) => {
      options?.onRetry?.();
      return new Promise(() => {});
    });
    await render(<GreensScreen />);

    await user.press(screen.getByRole('button', { name: 'Search' }));
    await user.press(screen.getByRole('button', { name: 'Goat Track' }));
    expect(screen.getByText('OpenStreetMap is slow right now. Still trying…')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
  });

  describe('par and stroke index from OpenStreetMap (#386)', () => {
    const match = { osmType: 'way' as const, osmId: 35679036, name: 'Torrey Pines South Course', place: 'San Diego, California', center: null };
    // The recorded holes 3 and 8 carry par 3; a mapper with the tee card added their stroke indexes.
    const mapped = torrey.elements.map((element) =>
      element.tags?.golf === 'hole' ? { ...element, tags: { ...element.tags, handicap: element.tags.ref === '3' ? '15' : '7' } } : element,
    );
    const holesOf = (strokeIndex: (number: number) => number) =>
      course.tees[0].holes.map((h) => ({ ...h, par: 4, strokeIndex: strokeIndex(h.number) }));
    const twoTees = {
      ...course,
      tees: [
        { id: 'white', name: 'White', slope: null, rating: null, holes: holesOf((n) => n) },
        // The ladies' row has its own indexes; hole 3 is already 15 there.
        { id: 'red', name: 'Red', slope: null, rating: null, holes: holesOf((n) => (n === 3 ? 15 : n === 15 ? 3 : n)) },
      ],
    };

    // A test that makes the course someone else's, or gives it unsent changes, ends with them gone.
    afterEach(() => {
      jest.mocked(actions.ownsCourse).mockReturnValue(true);
      jest.mocked(actions.courseDraft).mockReturnValue(null);
    });

    async function importFor(elements: unknown[] = mapped) {
      const user = userEvent.setup();
      jest.mocked(findCourses).mockResolvedValue([match]);
      jest.mocked(fetchCourseFeatures).mockResolvedValue(elements as never);
      await render(<GreensScreen />);
      await user.press(screen.getByRole('button', { name: 'Search' }));
      await user.press(screen.getByRole('button', { name: 'Torrey Pines South Course · San Diego, California' }));
      return user;
    }

    it('shows where another golfer\'s course differs on the tee picked, and puts the differences in the changes to send', async () => {
      useStoreValue({ courses: [twoTees] });
      jest.mocked(actions.ownsCourse).mockReturnValue(false);
      const user = await importFor();

      expect(screen.getByText('Par and stroke index')).toBeOnTheScreen();
      expect(screen.getByText('White tee, hole 3 par: 4 → 3')).toBeOnTheScreen();
      expect(screen.getByText('White tee, hole 3 stroke index: 3 → 15')).toBeOnTheScreen();
      expect(screen.getByText('White tee, hole 8 par: 4 → 3')).toBeOnTheScreen();
      expect(screen.getByText('White tee, hole 8 stroke index: 8 → 7')).toBeOnTheScreen();

      await user.press(screen.getByRole('button', { name: 'Red tee' }));
      expect(screen.queryByText(/White tee, hole/)).toBeNull();
      expect(screen.queryByText('Red tee, hole 3 stroke index: 15 → 15')).toBeNull();
      expect(screen.getByText('Red tee, hole 3 par: 4 → 3')).toBeOnTheScreen();

      await user.press(screen.getByRole('button', { name: 'White tee' }));
      await user.press(screen.getByRole('button', { name: 'Suggest these 4 changes' }));
      const [courseId, patch] = jest.mocked(actions.updateCourse).mock.lastCall!;
      expect(courseId).toBe(course.id);
      expect(patch.tees?.[0].holes[2]).toMatchObject({ par: 3, strokeIndex: 15 });
      expect(patch.tees?.[0].holes[7]).toMatchObject({ par: 3, strokeIndex: 7 });
      expect(patch.tees?.[1]).toEqual(twoTees.tees[1]);
      expect(mockRouter.back).toHaveBeenCalled();
    });

    it('compares against the changes not sent yet, and lets the golfer who added the course use the map\'s values', async () => {
      const unsent = { ...twoTees, tees: [{ ...twoTees.tees[0], holes: twoTees.tees[0].holes.map((h) => (h.number === 8 ? { ...h, par: 3, strokeIndex: 7 } : h)) }] };
      useStoreValue({ courses: [twoTees] });
      jest.mocked(actions.courseDraft).mockReturnValue(unsent as never);
      const user = await importFor();
      expect(screen.queryByText(/hole 8/)).toBeNull();
      await user.press(screen.getByRole('button', { name: 'Use these 2 changes' }));
      expect(jest.mocked(actions.updateCourse).mock.lastCall![1].tees?.[0].holes[7]).toMatchObject({ par: 3, strokeIndex: 7 });
    });

    it('says when the tee already matches the map, or the map has no par or stroke index', async () => {
      const agrees = {
        ...twoTees,
        tees: [{ ...twoTees.tees[0], holes: twoTees.tees[0].holes.map((h) => (h.number === 3 ? { ...h, par: 3, strokeIndex: 15 } : h.number === 8 ? { ...h, par: 3, strokeIndex: 7 } : h)) }],
      };
      useStoreValue({ courses: [agrees] });
      const view = await importFor();
      expect(screen.getByText('The White tee’s par and stroke index match OpenStreetMap.')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: /changes?$/ })).toBeNull();
      await view.press(screen.getByRole('button', { name: 'Search' }));

      jest.mocked(fetchCourseFeatures).mockResolvedValue([] as never);
      await view.press(screen.getByRole('button', { name: 'Torrey Pines South Course · San Diego, California' }));
      expect(screen.getByText('OpenStreetMap has no par or stroke index for this course.')).toBeOnTheScreen();
    });

    it('pre-fills a course being typed in, each value marked as from OpenStreetMap, and leaves its greens for after it\'s saved', async () => {
      const typed = { ...twoTees, id: 'typed', tees: [twoTees.tees[0]] };
      mockCourseId = typed.id;
      useStoreValue({ courses: [], newCourse: { course: typed, marks: {} } });
      const user = await importFor();

      expect(screen.getByText('OpenStreetMap has par for 2 holes and stroke index for 2.')).toBeOnTheScreen();
      // One tee: nothing to pick.
      expect(screen.queryByRole('button', { name: 'White tee' })).toBeNull();
      expect(screen.getByText('White tee, hole 3 stroke index: 3 → 15')).toBeOnTheScreen();
      // The typed course's own 15 and 7 would repeat the map's: blank, for the golfer to type.
      expect(screen.getByText('White tee, hole 15 stroke index: 15 → blank')).toBeOnTheScreen();
      expect(screen.getByText('White tee, hole 7 stroke index: 7 → blank')).toBeOnTheScreen();
      expect(screen.queryByText(/^Greens for/)).toBeNull();
      expect(screen.getByText('Greens and the course map come once the course is saved.')).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Fill them in' }));

      const [filled, marks] = jest.mocked(actions.startNewCourse).mock.lastCall!;
      expect(filled.tees[0].holes[2]).toMatchObject({ par: 3, strokeIndex: 15 });
      expect(filled.tees[0].holes[0]).toEqual(typed.tees[0].holes[0]);
      expect(filled.tees[0].holes[14].strokeIndex).toBe(0);
      expect(marks).toEqual({ 'hole:white:3:par': 'osm', 'hole:white:3:strokeIndex': 'osm', 'hole:white:8:par': 'osm', 'hole:white:8:strokeIndex': 'osm' });
      expect(mockRouter.back).toHaveBeenCalled();
    });

    it('offers the import on a course being typed in', async () => {
      const typed = { ...twoTees, id: 'typed', tees: [twoTees.tees[0]] };
      mockCourseId = typed.id;
      useStoreValue({ courses: [], newCourse: { course: typed, marks: {} } });
      await render(<CourseScreen />);
      await userEvent.setup().press(screen.getByRole('button', { name: 'Fill par and stroke index from OpenStreetMap' }));
      expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/greens', params: { id: typed.id } });
    });
  });

  it('shows the greens and map a course has in the editor, and opens the OpenStreetMap import', async () => {
    const user = userEvent.setup();
    const green = { number: 1, middle: { lat: 1, lng: 1 }, front: null, back: null, source: 'osm' as const };
    const bunker = { id: 'osm:way/1', kind: 'bunker' as const, hole: null, points: [{ lat: 1, lng: 1 }], source: 'osm' as const };
    useStoreValue({ courses: [{ ...course, greens: [green], features: [bunker] }] });
    await render(<CourseScreen />);
    expect(
      screen.getByText(`1 of ${course.tees[0].holes.length} greens saved, for yardage on the Score screen. The map has 1 bunker.`),
    ).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Import from OpenStreetMap' }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/greens', params: { id: course.id } });
    await user.press(screen.getByRole('button', { name: 'Place greens on a map' }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/green-map', params: { id: course.id } });
  });

  it('says a missing course is not found on the greens screens', async () => {
    mockCourseId = 'missing';
    const view = await render(<GreensScreen />);
    expect(screen.getByText('Course not found')).toBeOnTheScreen();
    await view.unmount();
    await render(<GreenMapScreen />);
    expect(screen.getByText('Course not found')).toBeOnTheScreen();
  });

  it('draws an out-of-bounds line along the stakes, limits it to a hole, and saves it as the owner\'s', async () => {
    const user = userEvent.setup();
    const bunker = { id: 'osm:way/1', kind: 'bunker' as const, hole: null, points: [{ lat: 0, lng: 0 }], source: 'osm' as const };
    useStoreValue({ courses: [{ ...course, features: [bunker] }] });
    await render(<GreenMapScreen />);
    await user.press(screen.getByRole('button', { name: 'Draw out of bounds' }));
    expect(screen.getByText('Out of bounds')).toBeOnTheScreen();
    expect(screen.getByText('No out-of-bounds lines yet')).toBeOnTheScreen();
    expect(screen.getByText('Satellite map of the course’s out-of-bounds lines. Tap one to change it.')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Draw a new line' }));
    expect(screen.getByRole('button', { name: 'Save the line' })).toBeDisabled();
    await user.press(screen.getByRole('button', { name: 'Tap the map' }));
    await user.press(screen.getByRole('button', { name: 'Tap the map' }));
    await user.press(screen.getByRole('button', { name: 'Tap the map' }));
    expect(screen.getByText('3 POINTS')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Undo the last point' }));
    await user.press(screen.getByRole('button', { name: 'Drag the first point' }));
    await user.press(screen.getByRole('button', { name: 'Hole 3 only' }));
    await user.press(screen.getByRole('button', { name: 'Hole 4 only' }));
    await user.press(screen.getByRole('button', { name: 'Hole 4 only' }));
    expect(screen.getByRole('button', { name: 'Every hole', selected: false })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Save the line' }));
    const [courseId, saved] = jest.mocked(actions.setFeatures).mock.calls[0];
    expect(courseId).toBe(course.id);
    expect(saved).toEqual([
      expect.objectContaining({ kind: 'outOfBounds', hole: null, points: [{ lat: 5, lng: 6 }, { lat: 1, lng: 2 }], holes: [3], source: 'map' }),
      bunker,
    ]);
    expect(saved[0].id).toMatch(/^map:ob-/);
  });

  it('changes an imported out-of-bounds line into the owner\'s, and deletes one', async () => {
    const user = userEvent.setup();
    const imported = { id: 'osm:way/5', kind: 'outOfBounds' as const, hole: null, points: [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }], source: 'osm' as const };
    const limited = { ...imported, id: 'map:ob-x', holes: [7, 2], source: 'map' as const };
    useStoreValue({ courses: [{ ...course, features: [imported, limited] }] });
    mockParams = { mode: 'bounds' };
    await render(<GreenMapScreen />);
    expect(screen.getByRole('button', { name: 'Line 1 · every hole · from OpenStreetMap' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Line 2 · holes 2, 7' })).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Tap line osm:way/5' }));
    expect(screen.getByText('Line 1')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Hole 9 only' }));
    await user.press(screen.getByRole('button', { name: 'Every hole' }));
    await user.press(screen.getByRole('button', { name: 'Save the line' }));
    expect(actions.setFeatures).toHaveBeenLastCalledWith(course.id, [limited, { ...imported, source: 'map' }]);

    await user.press(screen.getByRole('button', { name: 'Line 2 · holes 2, 7' }));
    await user.press(screen.getByRole('button', { name: 'Cancel' }));
    await user.press(screen.getByRole('button', { name: 'Line 2 · holes 2, 7' }));
    await user.press(screen.getByRole('button', { name: 'Delete the line' }));
    expect(actions.setFeatures).toHaveBeenLastCalledWith(course.id, [imported]);

    // Back on greens, the map places greens again.
    await user.press(screen.getByRole('button', { name: 'Place greens' }));
    expect(screen.getByText('Greens on a map')).toBeOnTheScreen();
  });

  it('places greens on the map hole after hole, then front and back, and drags a pin', async () => {
    const user = userEvent.setup();
    let greens: Parameters<AppStore['setGreen']>[1][] = [];
    jest.mocked(actions.setGreen).mockImplementation((_id, green) => {
      greens = [...greens.filter((g) => g.number !== green.number), green];
    });
    const show = () => useStoreValue({ courses: [{ ...course, greens }] });
    show();
    const view = await render(<GreenMapScreen />);

    expect(screen.getByRole('button', { name: 'Place the front' })).toBeDisabled();
    expect(screen.getByText('Tap the map where the middle of hole 1’s green is.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Tap the map' }));
    expect(actions.setGreen).toHaveBeenLastCalledWith(course.id, { number: 1, middle: { lat: 1, lng: 2 }, front: null, back: null, source: 'map' });
    show();
    await view.rerender(<GreenMapScreen />);
    // A new middle moves on to the next hole.
    expect(screen.getByRole('button', { name: 'Hole 2', selected: true })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Hole 1, green placed' })).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Hole 1, green placed' }));
    await user.press(screen.getByRole('button', { name: 'Place the front' }));
    expect(screen.getByText('Tap the map to put hole 1’s front there, or drag its pin.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Tap the map' }));
    expect(actions.setGreen).toHaveBeenLastCalledWith(course.id, expect.objectContaining({ number: 1, front: { lat: 1, lng: 2 } }));
    show();
    await view.rerender(<GreenMapScreen />);
    // Moving a point of a green already there stays on its hole.
    expect(screen.getByRole('button', { name: 'Hole 1, green placed', selected: true })).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: "Drag hole 1's middle" }));
    expect(actions.setGreen).toHaveBeenLastCalledWith(course.id, expect.objectContaining({ number: 1, middle: { lat: 3, lng: 4 } }));
  });

  it('finds the course on the map by name, and says when it can\'t', async () => {
    const user = userEvent.setup();
    jest
      .mocked(findCourses)
      .mockResolvedValueOnce([{ osmType: 'way', osmId: 1, name: 'Chambers Bay', place: '', center: { lat: 47.2, lng: -122.57 } }])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('OpenStreetMap is busy. Try again in a minute.'));
    await render(<GreenMapScreen />);

    await user.press(screen.getByRole('button', { name: 'Go' }));
    expect(findCourses).toHaveBeenCalledWith(course.name);
    expect(screen.getByText('focus 47.2,-122.57')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Go' }));
    expect(screen.getByText(/doesn’t know a golf course by that name/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Go' }));
    expect(screen.getByText('OpenStreetMap is busy. Try again in a minute.')).toBeOnTheScreen();
  });

  it('covers missing and duplicate-index course editor states', async () => {
    mockCourseId = 'missing';
    let view = await render(<CourseScreen />);
    expect(screen.getByText('Course not found')).toBeOnTheScreen();
    await view.unmount();

    const duplicate = {
      ...course,
      tees: [
        {
          ...course.tees[0],
          holes: course.tees[0].holes.map((hole, index) => ({
            ...hole,
            strokeIndex: index < 2 ? 1 : hole.strokeIndex,
            yards: index === 0 ? 0 : hole.yards,
          })),
        },
      ],
    };
    mockCourseId = duplicate.id;
    useStoreValue({ courses: [duplicate] });
    view = await render(<CourseScreen />);
    expect(screen.getByText(/share a stroke index/)).toBeOnTheScreen();
    const user = userEvent.setup();
    await user.clear(screen.getByDisplayValue(duplicate.name));
    await user.type(screen.getByDisplayValue(''), 'Renamed');
    await user.clear(screen.getByLabelText('Stroke index for hole 1'));
    await user.type(screen.getByLabelText('Stroke index for hole 1'), '999');
    await user.type(screen.getByLabelText('Yards for hole 1'), '350');
    await act(async () => {
      screen.getByLabelText('Stroke index for hole 2').props.onChangeText?.('9'.repeat(400));
      screen.getByLabelText('Yards for hole 2').props.onChangeText?.('9'.repeat(400));
    });
    expect(actions.updateCourse).toHaveBeenCalled();
    expect(actions.updateHole).toHaveBeenCalled();
  });

  it('covers course-list empty, index warning, hole choices, and creation', async () => {
    useStoreValue({ courses: [] });
    const user = userEvent.setup();
    let view = await render(<CoursesScreen />);
    expect(screen.getByText(/None yet/)).toBeOnTheScreen();
    await user.type(screen.getByPlaceholderText('Pine Hollow'), 'Nine Hole');
    await user.press(screen.getByRole('button', { name: '9 holes' }));
    await user.press(screen.getByRole('button', { name: 'Create course' }));
    expect(actions.createCourse).toHaveBeenCalled();
    await view.unmount();

    const defaultIndexes = {
      ...course,
      id: 'default-indexes',
      name: 'Default Index Course',
      tees: [{ ...course.tees[0], holes: course.tees[0].holes.map((hole, index) => ({ ...hole, strokeIndex: index + 1 })) }],
    };
    const realIndexes = {
      ...course,
      name: 'Real Index Course',
      tees: [{ ...course.tees[0], holes: course.tees[0].holes.map((hole) => ({ ...hole, strokeIndex: 19 - hole.number })) }],
    };
    useStoreValue({ courses: [defaultIndexes, realIndexes] });
    view = await render(<CoursesScreen />);
    expect(screen.getByText(/stroke index not set/)).toBeOnTheScreen();
    expect(screen.getAllByRole('button').length).toBeGreaterThan(3);

    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const courseButtons = [
      screen.getByRole('button', { name: /Default Index Course/ }),
      screen.getByRole('button', { name: /Real Index Course/ }),
    ];
    for (const button of courseButtons) {
      await act(async () => {
        button.props.onLongPress?.();
      });
    }
    alert.mockRestore();
  });

  it('exercises team assignment and both pairing toggle directions', async () => {
    const ids = group.players.map((player) => player.id);
    useStoreValue({ round: { ...round, options: { ...round.options, teams: [], matchPairings: [] } } });
    const user = userEvent.setup();
    let view = await render(<SidesScreen />);
    const playerButtons = screen.getAllByRole('button').filter((button) =>
      new RegExp(group.players[0].name).test(button.props.accessibilityLabel ?? ''),
    );
    if (playerButtons[0]) await user.press(playerButtons[0]);
    const pairing = screen.getByRole('button', { name: new RegExp(`${group.players[0].name} v ${group.players[1].name}`) });
    await user.press(pairing);
    expect(actions.setOptions).toHaveBeenCalled();
    await view.unmount();

    useStoreValue({
      round: {
        ...round,
        options: { ...round.options, teams: [[ids[0], ids[1]], [ids[2], ids[3]]], matchPairings: [[ids[1], ids[0]]] },
      },
    });
    view = await render(<SidesScreen />);
    await user.press(screen.getByRole('button', { name: new RegExp(`${group.players[0].name} v ${group.players[1].name}`) }));
    await user.press(screen.getByRole('button', { name: 'Pair by tee order' }));
    await user.press(screen.getByRole('button', { name: 'Clear' }));
    await user.press(screen.getByRole('switch', { name: 'Flip on a birdie' }));
    expect(actions.setOptions).toHaveBeenCalled();
  });
});

describe('controls that say what they act on', () => {
  const ids = group.players.map((player) => player.id);
  const names = group.players.map((player) => player.name);
  const allOn = Object.fromEntries(
    Object.entries(round.games).map(([key, config]) => [key, { ...config, on: true, stake: 500 }]),
  );

  it('offers to mark a hole\'s green on Score, saves it on the course, and gives yardage where one is saved', async () => {
    const user = userEvent.setup();
    const alert = jest.spyOn(Alert, 'alert');
    useStoreValue({ course: { ...course, greens: [] } });
    const view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    await user.press(screen.getByRole('button', { name: 'Mark this green, hole 1' }));
    const buttons = alert.mock.lastCall?.[2] as { text: string; onPress?: () => void }[];
    await act(async () => buttons.find((b) => b.text === 'Mark')?.onPress?.());
    expect(actions.setGreen).toHaveBeenCalledWith(course.id, {
      number: 1,
      middle: { lat: 45.5, lng: -122.6 },
      front: null,
      back: null,
      source: 'marked',
    });
    await view.unmount();

    const green = { number: 1, middle: { lat: 45.5, lng: -122.6 }, front: null, back: null, source: 'marked' as const };
    useStoreValue({ course: { ...course, greens: [green] } });
    await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    expect(screen.getByRole('button', { name: '⌖ YARDS TO GREEN' })).toBeOnTheScreen();
    alert.mockRestore();
  });

  it('marks the ball on Score in a live round and an outing, and offers no Mark ball on a card being typed in (#295)', async () => {
    const user = userEvent.setup();
    const [driver] = dataset.clubs;
    const seven = dataset.clubs.find((club) => club.name === '7 iron')!;
    let send!: (location: Location.LocationObject) => void;
    jest.mocked(Location.watchPositionAsync).mockImplementationOnce(async (_options, callback) => {
      send = callback;
      return { remove: jest.fn() };
    });
    let view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    await user.press(screen.getByRole('button', { name: 'Mark ball, hole 1' }));
    expect(screen.getByRole('button', { name: 'Finding where your ball is' })).toBeOnTheScreen();
    await act(async () => send({ coords: { latitude: 45.5, longitude: -122.6, accuracy: 5 }, timestamp: 0 } as Location.LocationObject));

    // The bag longest first, as it is, with nothing chosen; then the two that only finish a shot.
    const options = [...dataset.clubs.map((club) => club.name), 'Not a full swing', 'On the green'];
    const listed = screen
      .getAllByRole('button')
      .map((button) => button.props.accessibilityLabel as string)
      .filter((name) => options.includes(name));
    expect(listed).toEqual(options);
    screen.getAllByRole('button').forEach((button) => expect(button).toHaveAccessibleName());
    for (const name of options) expect(screen.getByRole('button', { name })).not.toBeSelected();
    await user.press(screen.getByRole('button', { name: '7 iron' }));
    expect(actions.markBall).toHaveBeenCalledWith(
      round.id,
      1,
      { position: { lat: 45.5, lng: -122.6 }, accuracy: 5 },
      { kind: 'full', clubId: seven.id },
    );
    await view.unmount();

    // The card confirms the last mark on the hole it shows, and nothing else.
    const mark = (id: string, hole: number, at: number, clubId: string | null, kind: 'full' | 'green' = 'full') => ({
      id,
      roundId: round.id,
      hole,
      position: { lat: 45.5, lng: -122.6 },
      accuracy: 5,
      at,
      kind,
      clubId,
    });
    useStoreValue({ marks: [mark('m0', 1, 1, driver.id), mark('m1', 1, 2, seven.id), mark('m2', 2, 3, null, 'green')] });
    view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    expect(screen.getByRole('button', { name: 'Marked: 7 iron' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Marked: 7 iron' }));
    await user.press(screen.getByRole('button', { name: driver.name }));
    expect(actions.changeMark).toHaveBeenCalledWith('m1', { kind: 'full', clubId: driver.id });
    await user.press(screen.getByRole('button', { name: 'Marked: 7 iron' }));
    await user.press(screen.getByRole('button', { name: 'Undo the mark' }));
    expect(actions.undoMark).toHaveBeenCalledWith('m1');
    await user.press(screen.getByRole('button', { name: 'Go to hole 2' }));
    expect(screen.getByRole('button', { name: 'Marked: On the green' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Go to hole 3' }));
    expect(screen.queryByRole('button', { name: /^Marked:/ })).toBeNull();
    await view.unmount();

    // An outing's group marks the same way.
    mockUseStore.mockReturnValue(outingStore);
    view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    expect(screen.getByRole('button', { name: 'Mark ball, hole 1' })).toBeOnTheScreen();
    await view.unmount();

    // Nobody stood at the ball for a card typed in afterwards.
    useStoreValue({ round: { ...round, entry: 'card' } as typeof round });
    await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Hole by hole' }));
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    expect(screen.getByRole('button', { name: /Mark this green|Re-mark/ })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Mark ball, hole/ })).toBeNull();
  });

  it('names each junk chip, pick-up and clear on Score for its player', async () => {
    const user = userEvent.setup();
    const scores = Object.fromEntries(
      ids.map((id) => [id, [4, ...Array(course.tees[0].holes.length - 1).fill(null)]]),
    );
    useStoreValue({ round: { ...round, scores } as typeof round });
    await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));

    for (const junk of ['Greenie', 'Sandie', 'Chip-in', 'Polie']) {
      for (const name of names) {
        expect(screen.getByRole('button', { name: `${junk} for ${name}` })).toBeOnTheScreen();
      }
    }
    await user.press(screen.getByRole('button', { name: `Chip-in for ${names[2]}` }));
    expect(actions.toggleJunk).toHaveBeenCalledWith(0, ids[2], 'chipIn');
    await user.press(screen.getByRole('button', { name: `Clear score for ${names[1]}` }));
    expect(actions.setScore).toHaveBeenCalledWith(ids[1], 0, null);
    for (const shared of ['GREENIE', 'SANDIE', 'CHIP-IN', 'POLIE', 'PICK UP', 'CLEAR']) {
      expect(screen.queryByRole('button', { name: shared })).toBeNull();
    }
  });

  it('names each press for its opponent, and each birdie or eagle for its player', async () => {
    const user = userEvent.setup();
    const youId = group.youId!;
    const others = group.players.filter((player) => player.id !== youId);
    const par = course.tees[0].holes[0].par;
    const rest = Array(course.tees[0].holes.length - 1).fill(null);
    const scratch = {
      ...round,
      games: { ...round.games, nassau: { ...round.games.nassau, on: true } },
      pops: Object.fromEntries(ids.map((id) => [id, 0])),
      playerTees: {},
      presses: [],
    };
    const scores = {
      [youId]: [par + 2, ...rest],
      [others[0].id]: [par - 1, ...rest],
      [others[1].id]: [par - 2, ...rest],
      [others[2].id]: [par, ...rest],
    };
    useStoreValue({ round: { ...scratch, scores } as typeof round });
    let view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));

    // A result is a fact about the hole, not something to tap, so it is not a button.
    expect(screen.getByRole('text', { name: `Birdie for ${others[0].name}` })).toBeOnTheScreen();
    expect(screen.getByRole('text', { name: `Eagle for ${others[1].name}` })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^(Birdie|Eagle) for / })).toBeNull();
    for (const opponent of others) {
      expect(screen.getByRole('button', { name: `Press ${opponent.name}` })).toBeEnabled();
    }
    await user.press(screen.getByRole('button', { name: `Press ${others[1].name}` }));
    expect(actions.addPress).toHaveBeenCalledWith(youId, others[1].id, 0);
    for (const shared of ['Press', 'BIRDIE', 'EAGLE']) {
      expect(screen.queryByRole('button', { name: shared })).toBeNull();
    }
    await view.unmount();

    // All square: nothing to press, but each button still says whose match it is.
    const level = Object.fromEntries(ids.map((id) => [id, [par, ...rest]]));
    useStoreValue({ round: { ...scratch, scores: level } as typeof round });
    view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    for (const opponent of others) {
      expect(screen.getByRole('button', { name: `Press ${opponent.name}` })).toBeDisabled();
    }
    expect(screen.queryByRole('button', { name: '—' })).toBeNull();
  });

  it('names each stake and pops stepper on Format for its game or player', async () => {
    const user = userEvent.setup();
    useStoreValue({ round: { ...round, games: allOn } as unknown as typeof round });
    await render(<FormatScreen />);

    await user.press(screen.getByRole('button', { name: 'Increase the Skins stake' }));
    expect(actions.setStake).toHaveBeenCalledWith('skins', 600);
    await user.press(screen.getByRole('button', { name: 'Decrease the Nassau stake' }));
    expect(actions.setStake).toHaveBeenCalledWith('nassau', 400);
    const pops = round.pops[ids[3]] ?? 0;
    await user.press(screen.getByRole('button', { name: `Increase pops for ${names[3]}` }));
    expect(actions.setPops).toHaveBeenCalledWith(ids[3], pops + 1);
    expect(screen.getByRole('button', { name: `Decrease pops for ${names[0]}` })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'increase' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'decrease' })).toBeNull();
  });

  it('names each buy-in stepper on Field pots for its pot', async () => {
    const user = userEvent.setup();
    const fieldGames = Object.fromEntries(
      Object.entries(outing.fieldGames).map(([key, config]) => [key, { ...config, on: true, buyIn: 500 }]),
    );
    mockUseStore.mockReturnValue({ ...outingStore, outing: { ...outing, fieldGames } } as AppStore);
    await render(<FieldGamesScreen />);

    await user.press(screen.getByRole('button', { name: 'Increase the Scats buy-in' }));
    expect(actions.setFieldGame).toHaveBeenCalledWith('scats', { buyIn: 600 });
    expect(screen.getByRole('button', { name: 'Decrease the Field skins buy-in' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'increase' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'decrease' })).toBeNull();
  });
});

describe('max score and pick-ups', () => {
  const ids = group.players.map((player) => player.id);
  const par = course.tees[0].holes[0].par;
  const cappedRound = (maxScore: 'off' | 'double_bogey') =>
    ({
      ...round,
      options: { ...round.options, maxScore },
      scores: Object.fromEntries(
        ids.map((id, index) => [
          id,
          [index === 0 ? par + 4 : index === 1 ? null : par, ...Array(course.tees[0].holes.length - 1).fill(null)],
        ]),
      ),
      pickups: { [`0:${ids[1]}`]: true },
    }) as typeof round;

  it('shows the counted score at the max, what a pick-up counts, and marks pick-ups', async () => {
    const user = userEvent.setup();
    useStoreValue({ round: cappedRound('double_bogey') });
    let view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    expect(screen.getByText(/max/)).toBeOnTheScreen();
    expect(screen.getByText(new RegExp(`picked up · counts ${par + 2}`))).toBeOnTheScreen();
    const pickUp = (index: number) =>
      screen.getByRole('button', { name: `Pick up for ${group.players[index].name}` });
    expect(pickUp(1)).toBeSelected();
    await user.press(pickUp(1));
    expect(actions.setPickedUp).toHaveBeenCalledWith(ids[1], 0, false);
    await user.press(pickUp(2));
    expect(actions.setPickedUp).toHaveBeenCalledWith(ids[2], 0, true);
    await view.unmount();

    useStoreValue({ round: cappedRound('off') });
    view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    expect(screen.getByText(/picked up · sits out/)).toBeOnTheScreen();
  });

  it('sets the rule for a round, for the group, and once for a whole outing', async () => {
    const user = userEvent.setup();
    let view = await render(<FormatScreen />);
    await user.press(screen.getByRole('button', { name: 'Double bogey' }));
    expect(actions.setOptions).toHaveBeenCalledWith({ maxScore: 'double_bogey' });
    await view.unmount();

    mockUseStore.mockReturnValue(outingStore);
    view = await render(<FormatScreen />);
    expect(screen.getByText(/Set for the whole outing.*every group plays one rule/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Net double bogey' })).toBeDisabled();
    await view.unmount();

    view = await render(<FieldGamesScreen />);
    await user.press(screen.getByRole('button', { name: 'Net double bogey' }));
    expect(actions.updateOuting).toHaveBeenCalledWith({ maxScore: 'net_double_bogey' });
    await view.unmount();

    mockUseStore.mockReturnValue(roundStore);
    view = await render(<RosterScreen />);
    await user.press(screen.getByRole('button', { name: 'Double bogey' }));
    expect(actions.updateGroup).toHaveBeenCalledWith(group.id, { maxScore: 'double_bogey' });
  });
});

describe('entering a finished card', () => {
  it('starts from Home, dates the card, and leaves the live round alone', async () => {
    const user = userEvent.setup();
    let view = await render(<HomeScreen />);
    await user.press(screen.getByRole('button', { name: 'Enter a finished card' }));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/new-round', params: { mode: 'card' } });
    await view.unmount();

    mockParams = { mode: 'card' };
    view = await render(<NewRoundScreen />);
    expect(screen.getByText('Enter a finished card')).toBeOnTheScreen();
    expect(screen.queryByText(/already a round going/)).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Pick Friday' }));
    await user.press(screen.getByRole('button', { name: /Enter the card · 4 players/ }));
    expect(actions.startRound).not.toHaveBeenCalled();
    const card = (actions.startCard as jest.Mock).mock.calls[0][0];
    expect(card).toMatchObject({ entry: 'card', startedAt: new Date(2026, 8, 18, 12).getTime() });
    expect(mockRouter.replace).toHaveBeenCalledWith('/format');
  });

  it('lets a card switch Wolf on, says which picks are missing, and explains that only tapped junk is off', async () => {
    const user = userEvent.setup();
    useStoreValue({ round: { ...round, entry: 'card' } as typeof round });
    let view = await render(<FormatScreen />);
    expect(screen.getByText(/Entering a finished card/)).toBeOnTheScreen();
    expect(screen.queryByText(/Wolf partners are picked on the tee/)).toBeNull();
    expect(screen.getByText(/birdies and eagles off the card/i)).toBeOnTheScreen();
    await user.press(screen.getByRole('switch', { name: 'Wolf' }));
    expect(actions.toggleGame).toHaveBeenLastCalledWith('wolf');
    await view.unmount();

    const games = { ...round.games, wolf: { ...round.games.wolf, on: true } };
    useStoreValue({ round: { ...round, entry: 'card', games, wolfPicks: [] } as typeof round });
    view = await render(<FormatScreen />);
    expect(screen.getByText(/Pick the Wolf/)).toBeOnTheScreen();
    await view.unmount();
  });

  it('records Wolf partners on the card, hole by hole', async () => {
    const user = userEvent.setup();
    const ids = round.playerIds;
    const player = (id: string) => group.players.find((p) => p.id === id)!;
    const card = {
      ...round,
      entry: 'card',
      games: { ...round.games, wolf: { ...round.games.wolf, on: true }, nassau: { ...round.games.nassau, on: false } },
      wolfPicks: [
        { hole: 0, wolf: ids[0], partner: ids[1] },
        { hole: 1, wolf: ids[1], partner: null },
      ],
    } as unknown as typeof round;
    useStoreValue({ round: card });
    await render(<ScoreScreen />);

    expect(screen.getByRole('button', { name: `Wolf, hole 1, ${player(ids[0]).name} with ${player(ids[1]).name}` })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: `Wolf, hole 2, ${player(ids[1]).name} alone` })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: `Wolf, hole 3, ${player(ids[2]).name}, no pick` }));
    expect(screen.getByText('Wolf · hole 3')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: player(ids[0]).initials }));
    expect(actions.setWolfPick).toHaveBeenLastCalledWith(2, ids[2], ids[0]);
    await user.press(screen.getByRole('button', { name: /LONE WOLF/ }));
    expect(actions.setWolfPick).toHaveBeenLastCalledWith(2, ids[2], null);

    // Resetting clears the pick; it must not record a lone wolf (#59).
    await user.press(screen.getByRole('button', { name: `Wolf, hole 1, ${player(ids[0]).name} with ${player(ids[1]).name}` }));
    const picks = (actions.setWolfPick as jest.Mock).mock.calls.length;
    await user.press(screen.getByRole('button', { name: 'Reset the Wolf pick on hole 1' }));
    expect(actions.clearWolfPick).toHaveBeenLastCalledWith(0);
    expect(actions.setWolfPick).toHaveBeenCalledTimes(picks);
  });

  it('records presses on the card from the hole under the cursor, and removes a mistyped one', async () => {
    const user = userEvent.setup();
    const ids = round.playerIds;
    const name = (id: string) => group.players.find((p) => p.id === id)!.name;
    const initials = (id: string) => group.players.find((p) => p.id === id)!.initials;
    const card = {
      ...round,
      entry: 'card',
      games: { ...round.games, wolf: { ...round.games.wolf, on: false }, nassau: { ...round.games.nassau, on: true } },
      presses: [{ id: 'press-1', by: ids[0], against: ids[1], startHole: 13, endHole: 17, stake: 500 }],
    } as unknown as typeof round;
    useStoreValue({ round: card });
    await render(<ScoreScreen />);

    expect(screen.getByText(`${name(ids[0])} pressed ${name(ids[1])} · 14 to 18 · $5`)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: `Remove press: ${name(ids[0])} pressed ${name(ids[1])} from 14` }));
    expect(actions.removePress).toHaveBeenLastCalledWith('press-1');

    await user.press(screen.getByRole('button', { name: new RegExp(`^Hole 12, ${name(ids[0])},`) }));
    const add = screen.getByRole('button', { name: 'Add a press from hole 12' });
    expect(add).toBeDisabled();
    await user.press(screen.getByRole('button', { name: `Pressed by ${name(ids[2])}, ${initials(ids[2])}` }));
    expect(screen.queryByRole('button', { name: `Against ${name(ids[2])}, ${initials(ids[2])}` })).toBeNull();
    await user.press(screen.getByRole('button', { name: `Against ${name(ids[0])}, ${initials(ids[0])}` }));
    await user.press(add);
    expect(actions.addPress).toHaveBeenLastCalledWith(ids[2], ids[0], 11);
  });

  it('fills the card box by box, flags pick-ups, and saves with a prompt for empty boxes', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const user = userEvent.setup();
    const ids = round.playerIds;
    const names = ids.map((id) => group.players.find((p) => p.id === id)!.name);
    const par = course.tees[0].holes[0].par;
    const card = {
      ...round,
      entry: 'card',
      options: { ...round.options, maxScore: 'double_bogey' },
      scores: Object.fromEntries(
        ids.map((id, i) => [id, [i === 0 ? par + 4 : null, ...Array(course.tees[0].holes.length - 1).fill(null)]]),
      ),
      pickups: { [`0:${ids[1]}`]: true },
    } as unknown as typeof round;
    useStoreValue({ round: card });
    await render(<ScoreScreen />);

    expect(screen.getByRole('button', { name: `Hole 1, ${names[0]}, ${par + 4}, counts ${par + 2}` })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: `Hole 1, ${names[1]}, picked up` })).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: `Hole 1, ${names[2]}, empty` }));
    await user.press(screen.getByRole('button', { name: 'Enter 5' }));
    expect(actions.setScore).toHaveBeenLastCalledWith(ids[2], 0, 5);
    expect(screen.getByRole('button', { name: `Hole 2, ${names[2]}, empty` })).toBeSelected();

    await user.press(screen.getByRole('button', { name: '10 or more' }));
    expect(actions.setScore).toHaveBeenLastCalledWith(ids[2], 1, 10);
    await user.press(screen.getByRole('button', { name: 'One more' }));
    expect(actions.setScore).toHaveBeenLastCalledWith(ids[2], 1, 11);
    await user.press(screen.getByRole('button', { name: 'Next box' }));
    await user.press(screen.getByRole('button', { name: 'Pick up' }));
    expect(actions.setPickedUp).toHaveBeenLastCalledWith(ids[2], 2, true);

    const empty = ids.length * course.tees[0].holes.length - 2;
    await user.press(screen.getByRole('button', { name: 'Save card' }));
    expect(alert).toHaveBeenLastCalledWith(
      'Empty boxes',
      expect.stringContaining(`Mark ${empty} empty boxes as picked up?`),
      expect.any(Array),
    );
    const saveButtons = alert.mock.calls.at(-1)![2]!;
    saveButtons.find((b) => b.text === 'Mark and save')!.onPress!();
    expect(actions.saveCard).toHaveBeenCalledWith(true);
    expect(mockRouter.replace).toHaveBeenCalledWith('/history');

    await user.press(screen.getByRole('button', { name: 'Discard card' }));
    alert.mock.calls.at(-1)![2]!.find((b) => b.text === 'Discard')!.onPress!();
    expect(actions.discardCard).toHaveBeenCalled();
    alert.mockRestore();
  });

  it('warns that pick-ups undercount with no max, saves a full card straight away, and gives live rounds the grid too', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const user = userEvent.setup();
    const blankCard = {
      ...round,
      entry: 'card',
      options: { ...round.options, maxScore: 'off' },
      scores: Object.fromEntries(round.playerIds.map((id) => [id, Array(course.tees[0].holes.length).fill(null)])),
      pickups: {},
    } as unknown as typeof round;
    useStoreValue({ round: blankCard });
    let view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Save card' }));
    expect(alert.mock.calls.at(-1)![1]).toMatch(/stroke play and Stableford will undercount/);
    await view.unmount();

    const fullCard = {
      ...blankCard,
      scores: Object.fromEntries(round.playerIds.map((id) => [id, Array(course.tees[0].holes.length).fill(4)])),
    } as unknown as typeof round;
    useStoreValue({ round: fullCard });
    view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Save card' }));
    expect(actions.saveCard).toHaveBeenCalledWith(false);
    await view.unmount();

    useStoreValue({});
    await render(<ScoreScreen />);
    expect(screen.queryByRole('button', { name: 'Save card' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Whole card' }));
    expect(screen.getAllByRole('button', { name: /^Hole 1, / }).length).toBe(round.playerIds.length);
    await user.press(screen.getByRole('button', { name: 'Hole by hole' }));
    expect(screen.getByRole('button', { name: 'Go to hole 1' })).toBeOnTheScreen();
    alert.mockRestore();
  });

  it('keeps the view switch and the card grid readable at the largest text size', async () => {
    const user = userEvent.setup();
    mockUseAccessibilityControlScale.mockReturnValue(2.25);
    await render(<ScoreScreen />);
    // The two chips are wider than a phone at this size, so the second drops to its own line.
    expect(screen.getByTestId('score-view-switch')).toHaveStyle({ flexWrap: 'wrap' });
    await user.press(screen.getByRole('button', { name: 'Whole card' }));

    // The grid's text stops growing at the control scale, and its columns grow with it,
    // so "HOLE" stays on one line and a two-digit hole number fits its box.
    for (const label of ['HOLE', 'PAR', group.players[0].initials, '18']) {
      expect(screen.getAllByText(label)[0].props.maxFontSizeMultiplier).toBe(2.25);
    }
    expect(screen.getByText('HOLE')).toHaveStyle({ width: 40 * 2.25 });
    expect(screen.getAllByRole('button', { name: /^Hole 1, / })[0]).toHaveStyle({
      width: 34 * 2.25,
      minHeight: 34 * 2.25,
    });
  });
});

describe('handicaps', () => {
  const [blue, red] = course.tees;
  const ids = round.playerIds;
  const indexes: Record<string, number | null> = { [ids[0]]: 12.4, [ids[1]]: 4.0, [ids[2]]: null, [ids[3]]: -1.4 };
  const indexed = {
    ...group,
    players: group.players.map((p) => ({ ...p, handicapIndex: indexes[p.id] ?? null, handicapUpdatedAt: null })),
  };
  const nameOf = (id: string) => group.players.find((p) => p.id === id)!.name;

  it('shows each player’s working, flags no index and a changed tee, and recalculates', async () => {
    const user = userEvent.setup();
    useStoreValue({
      group: indexed,
      round: {
        ...round,
        options: { ...round.options, strokes: 'off_low', allowance: 100 },
        // Worked out from Blue, but the second player has since moved to Red.
        handicapTees: { [ids[0]]: blue.id, [ids[1]]: blue.id, [ids[3]]: blue.id },
        playerTees: { [ids[1]]: red.id },
      } as typeof round,
    });
    await render(<FormatScreen />);

    // 12.4 × 131 / 113 + (71.8 − par) on Blue, off the +1.4 low man.
    expect(screen.getByText(/^12\.4 · Blue 131\/71\.8 → \d+ · \+\d off the low man$/)).toBeOnTheScreen();
    expect(screen.getByText(/^\+1\.4 · Blue 131\/71\.8 → \+\d · the low man$/)).toBeOnTheScreen();
    expect(screen.getByText(/^no index/)).toBeOnTheScreen();
    expect(screen.getByText(/tee changed · recalculate\?/)).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Recalculate from handicaps' }));
    expect(actions.recalculatePops).toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Full handicaps' }));
    expect(actions.setOptions).toHaveBeenCalledWith({ strokes: 'full' });
    await user.press(screen.getByRole('button', { name: 'Lower the allowance' }));
    expect(actions.setOptions).toHaveBeenCalledWith({ allowance: 95 });
    expectEveryControlToHaveAName();
  });

  it('says what the handicaps give when the pops no longer match them', async () => {
    // The demo indexes give exactly the demo round's pops, so nothing is flagged.
    let view = await render(<FormatScreen />);
    expect(screen.queryByText(/handicaps give/)).toBeNull();
    await view.unmount();

    // An override on the stepper, or an index or rule changed since.
    useStoreValue({ round: { ...round, pops: { ...round.pops, [ids[0]]: 5 } } as typeof round });
    view = await render(<FormatScreen />);
    expect(screen.getByText(`handicaps give ${round.pops[ids[0]]} · recalculate?`)).toBeOnTheScreen();
    expect(screen.getAllByText(/handicaps give/)).toHaveLength(1);
    await view.unmount();
  });

  it('offers no recalculation when nobody has an index', async () => {
    useStoreValue({ group: { ...group, players: group.players.map((p) => ({ ...p, handicapIndex: null })) } });
    await render(<FormatScreen />);
    expect(screen.queryByRole('button', { name: 'Recalculate from handicaps' })).toBeNull();
  });

  it('shows each index with the date it was entered', async () => {
    const dated = {
      ...group,
      players: group.players.map((p, i) => ({
        ...p,
        handicapIndex: i === 0 ? -1.4 : p.handicapIndex,
        handicapUpdatedAt: new Date(2026, 8, 1, 12).getTime(),
      })),
    };
    useStoreValue({ group: dated });
    await render(<RosterScreen />);
    expect(screen.getByText(/^index \+1\.4 · Sep 1, 2026 · tap to edit$/)).toBeOnTheScreen();
  });

  it('enters an index on the roster, a plus one with a plus sign', async () => {
    const user = userEvent.setup();
    useStoreValue({ group: indexed });
    await render(<RosterScreen />);
    await user.press(screen.getByRole('button', { name: new RegExp(nameOf(ids[2])) }));
    const field = screen.getByLabelText(`Handicap index for ${nameOf(ids[2])}`);
    await user.type(field, '+2.1');
    expect(actions.updatePlayer).toHaveBeenLastCalledWith(group.id, ids[2], {
      handicapIndex: -2.1,
      handicapUpdatedAt: expect.any(Number),
    });
    await user.clear(field);
    expect(actions.updatePlayer).toHaveBeenLastCalledWith(group.id, ids[2], {
      handicapIndex: null,
      handicapUpdatedAt: null,
    });
  });

  it('sets the handicap rule for the group, and once for a whole outing', async () => {
    const user = userEvent.setup();
    let view = await render(<RosterScreen />);
    await user.press(screen.getByRole('button', { name: 'Full handicaps' }));
    expect(actions.updateGroup).toHaveBeenCalledWith(group.id, { strokes: 'full' });
    await user.press(screen.getByRole('button', { name: 'Lower the allowance' }));
    expect(actions.updateGroup).toHaveBeenCalledWith(group.id, { allowance: 95 });
    await view.unmount();

    mockUseStore.mockReturnValue(outingStore);
    view = await render(<FormatScreen />);
    expect(screen.getByText(/Set for the whole outing.*lowest in the whole field/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Full handicaps' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Raise the allowance' })).toBeDisabled();
    await view.unmount();

    view = await render(<FieldGamesScreen />);
    await user.press(screen.getByRole('button', { name: 'Full handicaps' }));
    expect(actions.updateOuting).toHaveBeenCalledWith({ strokes: 'full' });
    await view.unmount();
  });
});

describe('tee sets', () => {
  const [blue, red] = course.tees;

  it('edits each tee’s card, slope and rating, adds a copy, and refuses a tee in use', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const user = userEvent.setup();
    await render(<CourseScreen />);

    expect(screen.getByRole('button', { name: 'Blue tee' })).toBeSelected();
    await user.press(screen.getByRole('button', { name: 'Red tee' }));
    expect(screen.getByRole('button', { name: 'Red tee' })).toBeSelected();
    await user.type(screen.getByLabelText('Yards for hole 1'), '5');
    expect(actions.updateHole).toHaveBeenLastCalledWith(course.id, red.id, 0, expect.any(Object));
    await user.press(screen.getByRole('button', { name: 'Raise par on hole 1' }));
    expect(actions.updateHole).toHaveBeenLastCalledWith(course.id, red.id, 0, { par: Math.min(6, red.holes[0].par + 1) });

    await user.clear(screen.getByLabelText('Slope'));
    await user.type(screen.getByLabelText('Slope'), '120');
    expect(actions.updateTee).toHaveBeenLastCalledWith(course.id, red.id, { slope: 120 });
    await user.clear(screen.getByLabelText('Course rating'));
    await user.type(screen.getByLabelText('Course rating'), '69.8');
    expect(actions.updateTee).toHaveBeenLastCalledWith(course.id, red.id, { rating: 69.8 });
    await user.clear(screen.getByLabelText('Tee name'));
    await user.type(screen.getByLabelText('Tee name'), 'Forward');
    expect(actions.updateTee).toHaveBeenCalledWith(course.id, red.id, { name: expect.any(String) });

    (actions.addTee as jest.Mock).mockReturnValueOnce({ ...red, id: 'gold', name: 'Red copy' });
    await user.press(screen.getByRole('button', { name: 'New tee from Red' }));
    expect(actions.addTee).toHaveBeenCalledWith(course.id, red.id, 'Red copy');

    // The editor moves to a new tee once it exists; this store mock never adds it, so pick Red again.
    await user.press(screen.getByRole('button', { name: 'Red tee' }));
    (actions.deleteTee as jest.Mock).mockReturnValueOnce(false);
    await user.press(screen.getByRole('button', { name: 'Delete the Red tee' }));
    alert.mock.calls.at(-1)![2]!.find((b) => b.text === 'Delete')!.onPress!();
    expect(actions.deleteTee).toHaveBeenCalledWith(course.id, red.id);
    expect(alert).toHaveBeenLastCalledWith('Can’t delete this tee', expect.stringMatching(/round/));
    alert.mockRestore();
  });

  it('starts a round on the tee the group last played, and lets it be changed', async () => {
    const user = userEvent.setup();
    const lastOnRed = { ...round, id: 'last', teeId: red.id, startedAt: Date.now() };
    useStoreValue({ rounds: [...dataset.rounds, lastOnRed] });
    await render(<NewRoundScreen />);
    expect(screen.getByRole('button', { name: 'Red tee' })).toBeSelected();
    await user.press(screen.getByRole('button', { name: 'Blue tee' }));
    await user.press(screen.getByRole('button', { name: /Start · 4 players/ }));
    expect((actions.startRound as jest.Mock).mock.calls[0][0].teeId).toBe(blue.id);
  });

  it('puts one player on another tee from the Format tab, and shows their own par on Score', async () => {
    const user = userEvent.setup();
    const ids = round.playerIds;
    const name = group.players.find((p) => p.id === ids[1])!.name;
    await render(<FormatScreen />);
    await user.press(screen.getByRole('button', { name: `${name} plays Red` }));
    expect(actions.setPlayerTee).toHaveBeenCalledWith(ids[1], red.id);
    await user.press(screen.getAllByRole('button', { name: 'Round tee Red' })[0]);
    expect(actions.setRoundTee).toHaveBeenCalledWith(red.id);

    // The hole where Red plays a different par from Blue.
    const hole = red.holes.findIndex((h, i) => h.par !== blue.holes[i].par);
    useStoreValue({ round: { ...round, playerTees: { [ids[1]]: red.id } } as typeof round });
    const view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: `Go to hole ${hole + 1}` }));
    expect(screen.getByText(`RED · PAR ${red.holes[hole].par} · SI ${red.holes[hole].strokeIndex}`)).toBeOnTheScreen();
    await view.unmount();
  });
});


// The platform minimums are 44 pt on iOS and 48 dp on Android; 48 covers both.
describe('tap targets', () => {
  const names = group.players.map((player) => player.name);
  const allOn = Object.fromEntries(
    Object.entries(round.games).map(([key, config]) => [key, { ...config, on: true, stake: 500 }]),
  );
  const flat = (element: { props: { style?: unknown } }) =>
    StyleSheet.flatten(element.props.style as StyleProp<ViewStyle>) ?? {};

  it('gives the mark-the-green button a tap target at least 48 high (#541)', async () => {
    await render(<ScoreScreen />);
    const button = screen.getByRole('button', { name: 'Club suggestion: Mark the green for suggestions.' });
    expect(flat(button).minHeight).toBeGreaterThanOrEqual(48);
  });

  it('widens each stepper’s touch area to 48, whatever size it is drawn', async () => {
    let view = await render(<ScoreScreen />);
    expect(screen.getByRole('button', { name: `Increase score for ${names[0]}` }).props.hitSlop).toBe(7);
    await view.unmount();

    useStoreValue({ round: { ...round, games: allOn } as unknown as typeof round });
    view = await render(<FormatScreen />);
    expect(screen.getByRole('button', { name: 'Increase the Skins stake' }).props.hitSlop).toBe(8);
    await view.unmount();

    view = await render(<RosterScreen />);
    expect(screen.getByRole('button', { name: 'Lower the allowance' }).props.hitSlop).toBe(9);
    await view.unmount();

    // Drawn larger at the largest text size, a stepper keeps the slop a glove needs.
    mockUseAccessibilityControlScale.mockReturnValue(2.25);
    await render(<RosterScreen />);
    expect(screen.getByRole('button', { name: 'Lower the allowance' }).props.hitSlop).toBe(6);
  });

  it('widens a game switch, the hole dots and the two text links to 48 high', async () => {
    useStoreValue({ round: { ...round, games: allOn } as unknown as typeof round });
    let view = await render(<FormatScreen />);
    expect(screen.getAllByRole('switch')[0].props.hitSlop).toEqual({ top: 11, bottom: 11, left: 8, right: 8 });
    await view.unmount();

    view = await render(<ScoreScreen />);
    expect(screen.getByRole('button', { name: 'Go to hole 1' }).props.hitSlop).toEqual({ top: 22, bottom: 22 });
    await view.unmount();

    view = await render(<HomeScreen />);
    expect(screen.getByRole('button', { name: /rounds? ·.* ›$/ }).props.hitSlop).toEqual({
      top: 18,
      bottom: 18,
      left: 8,
      right: 8,
    });
    await view.unmount();

    mockUseStore.mockReturnValue(outingStore);
    await render(<OutingScreen />);
    const rearrange = screen.getByRole('button', { name: 'REARRANGE ›' });
    expect(rearrange.props.hitSlop).toEqual({ top: 16, bottom: 16, left: 8, right: 8 });
    await userEvent.setup().press(rearrange);
    expect(mockRouter.push).toHaveBeenLastCalledWith('/groups');
  });

  it('makes the whole of a Roster card the target for opening it', async () => {
    const user = userEvent.setup();
    await render(<RosterScreen />);
    const row = () => screen.getByRole('button', { name: new RegExp(`${names[1]}.*tap to`) });
    expect(flat(row())).toMatchObject({ padding: 13 });
    await user.press(row());
    // Open, the card's editor sits below the row at the spacing it had before.
    expect(flat(row())).toMatchObject({ padding: 13, paddingBottom: 12 });
  });

  it('draws text fields and outlined and filled buttons at least 48 high', async () => {
    let view = await render(<RosterScreen />);
    expect(flat(screen.getByLabelText('Group name'))).toMatchObject({ minHeight: 48 });
    await view.unmount();

    view = await render(<HomeScreen />);
    expect(flat(screen.getByRole('button', { name: 'Edit the format' }))).toMatchObject({ minHeight: 48 });
    expect(flat(screen.getByRole('button', { name: 'Enter scores' }))).toMatchObject({ minHeight: 48 });
    await view.unmount();
  });
});

describe('the hole map', () => {
  const elements = torrey.elements as unknown as OsmElement[];
  // Pine Hollow's card, with Torrey Pines South's map: holes 3 and 8 have lines and greens.
  const mapped = { ...course, features: featuresFromOsm(elements, 18), greens: greensFromOsm(elements, 18).greens };
  const open = async (params: Record<string, string>, overrides: Partial<AppStore> = {}) => {
    useStoreValue({ courses: [mapped], course: mapped, ...overrides });
    mockParams = { course: mapped.id, ...params };
    return render(<HoleMapScreen />);
  };
  const drawing = () => screen.getByRole('image', { name: /^Drawn map of hole/ });
  const layOut = async () => {
    await act(async () => drawing().props.onLayout({ nativeEvent: { layout: { width: 360, height: 440 } } }));
  };

  it('measures from the tee away from the course: to the green, and to and over what is in play', async () => {
    await open({ hole: '3' });
    expectEveryControlToHaveAName();
    expect(screen.getByText('FROM THE TEE')).toBeOnTheScreen();
    expect(screen.getByText('TO THE MIDDLE')).toBeOnTheScreen();
    expect(drawing()).toHaveAccessibleName(/^Drawn map of hole 3, tee at the bottom, green at the top\. \d+ yards to the middle of the green\./);
    expect(screen.getByLabelText(/^Bunker, across the line: \d+ yards to the front, \d+ to carry it\.$/)).toBeOnTheScreen();
    expect(screen.getByRole('link', { name: /OpenStreetMap contributors/ })).toBeOnTheScreen();
  });

  it('measures to a lay-up short of the green, to a tapped point, and back to the green', async () => {
    await open({ hole: '8' });
    await layOut();
    const user = userEvent.setup();
    await user.press(screen.getByRole('button', { name: 'Measure to 100 yards short of the green' }));
    expect(screen.getByText(/^\d+ to the target, then 100 to the green\.$/)).toBeOnTheScreen();

    await act(async () => {
      drawing().props.onResponderGrant({ nativeEvent: { locationX: 150, locationY: 200 } });
      drawing().props.onResponderRelease({ nativeEvent: { locationX: 152, locationY: 201 } });
    });
    await user.press(screen.getByRole('button', { name: 'Clear the point you tapped' }));
    expect(screen.queryByRole('button', { name: 'Clear the point you tapped' })).toBeNull();

    // A drag is a scroll, not a tap.
    await act(async () => {
      drawing().props.onResponderGrant({ nativeEvent: { locationX: 150, locationY: 200 } });
      drawing().props.onResponderRelease({ nativeEvent: { locationX: 150, locationY: 300 } });
      drawing().props.onResponderGrant({ nativeEvent: { locationX: 150, locationY: 200 } });
      drawing().props.onResponderTerminate();
    });
    expect(screen.queryByRole('button', { name: 'Clear the point you tapped' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Measure to the middle of the green' })).toBeOnTheScreen();
  });

  it('switches to satellite imagery and back, keeping the target and the distances', async () => {
    await open({ hole: '3' });
    const user = userEvent.setup();
    const satellite = screen.getByRole('switch', { name: 'Satellite' });
    expect(satellite).not.toBeChecked();
    await user.press(satellite);
    expect(screen.getByRole('switch', { name: 'Satellite' })).toBeChecked();
    expect(screen.queryByRole('image', { name: /^Drawn map/ })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Satellite map of hole 3' }));
    expect(screen.getByRole('button', { name: 'Clear the point you tapped' })).toBeOnTheScreen();
    expect(screen.getByText('TO THE MIDDLE')).toBeOnTheScreen();
    await user.press(screen.getByRole('switch', { name: 'Satellite' }));
    expect(drawing()).toBeOnTheScreen();
  });

  it('moves between holes through the URL', async () => {
    await open({ hole: '3' });
    const user = userEvent.setup();
    await user.press(screen.getByRole('button', { name: 'Next hole' }));
    expect(mockRouter.setParams).toHaveBeenCalledWith({ hole: '4' });
    await user.press(screen.getByRole('button', { name: 'Previous hole' }));
    expect(mockRouter.setParams).toHaveBeenCalledWith({ hole: '2' });
  });

  it('measures from the phone when it is on the hole, started from the Score screen', async () => {
    const plan = mapped.features.find((f) => f.kind === 'holeLine' && f.hole === 3)!;
    jest.mocked(Location.watchPositionAsync).mockImplementationOnce(async (_options, callback) => {
      callback({ coords: { latitude: plan.points[0].lat - 0.0003, longitude: plan.points[0].lng, accuracy: 4 }, timestamp: 0 } as never);
      return { remove: jest.fn() };
    });
    await open({ hole: '3', live: '1' });
    await waitFor(() => expect(screen.getByText('FROM YOU · LIVE · ±4 M')).toBeOnTheScreen());
  });

  it('says so for a hole with no map, and for a course that isn\'t there', async () => {
    const view = await open({ hole: '1' });
    expect(screen.getByText(/This hole isn’t mapped yet/)).toBeOnTheScreen();
    await view.unmount();
    mockParams = { course: 'missing', hole: '1' };
    await render(<HoleMapScreen />);
    expect(screen.getByText('Course not found')).toBeOnTheScreen();
  });

  it('opens from the course editor, and from the Score screen measuring from the phone', async () => {
    useStoreValue({ courses: [mapped] });
    const view = await render(<CourseScreen />);
    const user = userEvent.setup();
    await user.press(screen.getByRole('button', { name: 'View the hole map' }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/hole-map', params: { course: mapped.id, hole: '1' } });
    await view.unmount();

    useStoreValue({ course: mapped });
    await render(<ScoreScreen />);
    // A hole the map can't draw shows nothing; one it can shows the hole, which opens the full map.
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    expect(screen.queryByRole('button', { name: 'Map of hole 1, distances' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Go to hole 3' }));
    const preview = screen.getByRole('button', { name: 'Map of hole 3, distances' });
    expect(preview).toHaveProp('accessibilityHint', 'Opens the hole map, with distances to the green and to the hazards');
    expect(screen.getByText('MAP OF HOLE 3')).toBeOnTheScreen();
    await user.press(preview);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/hole-map', params: { course: mapped.id, hole: '3', live: '1', tee: mapped.tees[0].id, round: round.id } });
  });

  it('reads trouble around a player on a hole with no line: in a bunker, over red water, beside out of bounds', async () => {
    // Laid out round where the location mock puts the phone, which stands in a bunker.
    const flat = frame({ lat: 45.5, lng: -122.6 }, 0);
    const at = (north: number, east = 0) => flat.toLatLng([east, north]);
    const box = (south: number, north: number, west: number, east: number) => [at(south, west), at(south, east), at(north, east), at(north, west)];
    const feature = (id: string, kind: CourseFeature['kind'], points: LatLng[], source: 'osm' | 'map' = 'map'): CourseFeature => ({
      id,
      kind,
      hole: null,
      points,
      source,
    });
    const onFoot = {
      ...course,
      greens: [{ number: 2, middle: at(150), front: at(140), back: at(160), source: 'marked' as const }],
      features: [
        feature('b', 'bunker', box(-5, 5, -5, 5)),
        feature('r', 'lateralWater', box(80, 95, -60, 60), 'osm'),
        feature('y', 'water', box(130, 140, 20, 40)),
        feature('ob', 'outOfBounds', [at(0, 25), at(200, 25)]),
        feature('edge', 'courseEdge', box(-300, 300, -30, 300)),
      ],
    };
    useStoreValue({ courses: [onFoot], course: onFoot });
    mockParams = { course: onFoot.id, hole: '2' };
    await render(<HoleMapScreen />);
    expect(screen.getByText(/This hole has no line from tee to green/)).toBeOnTheScreen();

    jest.mocked(Location.watchPositionAsync).mockImplementationOnce(async (_options, callback) => {
      callback({ coords: { latitude: 45.5, longitude: -122.6, accuracy: 4 }, timestamp: 0 } as never);
      return { remove: jest.fn() };
    });
    await userEvent.setup().press(screen.getByRole('button', { name: '⌖ MEASURE FROM ME' }));
    await waitFor(() => expect(screen.getByText('FROM YOU · LIVE · ±4 M')).toBeOnTheScreen());
    expect(screen.getByText('THE GREEN')).toBeOnTheScreen();
    expect(screen.getByLabelText(/^You are in a bunker\. \d+ yards to get past it\.$/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Red penalty area, across the line: \d+ yards to the front, \d+ to carry it\.$/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Water, right: \d+ yards to the front, \d+ to get past it\.$/)).toBeOnTheScreen();
    expect(screen.getByText(/^Out of bounds, \d+ yards right of the target\.$/)).toBeOnTheScreen();
    expect(screen.getByText(/^Course edge, \d+ yards left of the target\.$/)).toBeOnTheScreen();
    expect(screen.getByText(/the white stakes are what count/)).toBeOnTheScreen();
    expect(screen.getByText(/^\d+ FRONT · \d+ BACK$/)).toBeOnTheScreen();
    expect(screen.getByRole('link', { name: /OpenStreetMap contributors/ })).toBeOnTheScreen();
  });

  it('maps a hole whose course has only its greens, and offers to import the rest', async () => {
    const greensOnly = { ...mapped, features: [] };
    useStoreValue({ course: greensOnly, courses: [greensOnly] });
    const view = await render(<ScoreScreen />);
    const user = userEvent.setup();
    await user.press(screen.getByRole('button', { name: 'Go to hole 4' }));
    expect(screen.queryByRole('button', { name: 'Map of hole 4' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Go to hole 3' }));
    await user.press(screen.getByRole('button', { name: 'Map of hole 3' }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/hole-map', params: { course: greensOnly.id, hole: '3', live: '1', tee: greensOnly.tees[0].id, round: round.id } });
    await view.unmount();

    mockParams = { course: greensOnly.id, hole: '3' };
    await render(<HoleMapScreen />);
    expect(screen.getByText(/This course has its greens but not its bunkers, water and fairways/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Import the course map from OpenStreetMap' }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/greens', params: { id: greensOnly.id } });
  });

  it('says how the hole plays, side by side around the green', async () => {
    await open({ hole: '3' });
    expect(screen.getByText('How the hole plays')).toBeOnTheScreen();
    expect(screen.getByLabelText('Short: some trouble. Bunker.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Long: worst. Likely out of bounds (the course edge).')).toBeOnTheScreen();
    expect(screen.getByLabelText('Left: clear.')).toBeOnTheScreen();
    expect(screen.getByText(/allowed in a tournament round/)).toBeOnTheScreen();
  });

  it('suggests a club on Score in a round, opening the hole map, and none in a tournament round', async () => {
    useStoreValue({ course: mapped, courses: [mapped] });
    let view = await render(<ScoreScreen />);
    const user = userEvent.setup();
    await user.press(screen.getByRole('button', { name: 'Go to hole 1' }));
    // Hole 1 has no green on the map, so there is nothing to aim at yet.
    expect(screen.getByRole('button', { name: 'Club suggestion: Mark the green for suggestions.' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Go to hole 3' }));
    const line = screen.getByRole('button', { name: /^Club suggestion: .+ · aim .+\./ });
    await user.press(line);
    expect(mockRouter.push).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/hole-map', params: expect.objectContaining({ hole: '3', round: round.id }) }));
    await view.unmount();

    useStoreValue({ course: mapped, courses: [mapped], tournament: { [round.id]: { on: true, fromStart: true } } });
    view = await render(<ScoreScreen />);
    await user.press(screen.getByRole('button', { name: 'Go to hole 3' }));
    expect(screen.queryByRole('button', { name: /^Club suggestion/ })).toBeNull();
  });

  it('sums up the hole under the preview on Score, and opens the course guide from the tee being played', async () => {
    useStoreValue({ course: mapped, courses: [mapped] });
    await render(<ScoreScreen />);
    const user = userEvent.setup();
    await user.press(screen.getByRole('button', { name: 'Go to hole 3' }));
    expect(screen.getByText('Green: likely OB long · bunker short · clear left, right')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Open the course guide' }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/course-guide', params: { course: mapped.id, tee: mapped.tees[0].id, round: round.id } });
  });

  it('lists every hole in the course guide, and opens each one\'s map', async () => {
    // No carries, so no club to suggest: the hole strategy's aim is the advice.
    useStoreValue({ courses: [mapped], clubs: [], marks: [] });
    mockParams = { course: mapped.id };
    const view = await render(<CourseGuideScreen />);
    expectEveryControlToHaveAName();
    const three = screen.getByRole('button', {
      name: /^Hole 3 PAR \d · \d+ YARDS Green: likely OB long · bunker short · clear left, right Aim: Aim at the middle of the green\. Short is safer than long\.$/,
    });
    expect(screen.getByRole('button', { name: /^Hole 1 PAR \d · \d+ YARDS Not mapped yet$/ })).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: /^Hole \d+ PAR \d/ })).toHaveLength(mapped.tees[0].holes.length);
    await userEvent.setup().press(three);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/hole-map', params: { course: mapped.id, hole: '3', tee: mapped.tees[0].id } });
    await view.unmount();

    mockParams = { course: 'missing' };
    await render(<CourseGuideScreen />);
    expect(screen.getByText('Course not found')).toBeOnTheScreen();
  });

  it('says where to aim when looking a course over and in a round, but not in a tournament round', async () => {
    // With no carries in the bag there is no club to suggest, so the hole strategy's aim stands.
    let view = await open({ hole: '3' }, { clubs: [], marks: [] });
    expect(screen.getByLabelText('Aim: Aim at the middle of the green. Short is safer than long.')).toBeOnTheScreen();
    expect(screen.queryByRole('switch', { name: 'Tournament round' })).toBeNull();
    await view.unmount();

    view = await open({ hole: '3', round: round.id }, { clubs: [], marks: [] });
    expect(screen.getByLabelText('Aim: Aim at the middle of the green. Short is safer than long.')).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: 'Tournament round' })).not.toBeChecked();
    await view.unmount();

    await open({ hole: '3', round: round.id }, { clubs: [], marks: [], tournament: { [round.id]: { on: true, fromStart: true } } });
    expect(screen.queryByLabelText(/^Aim:/)).toBeNull();
    expect(screen.getByRole('switch', { name: 'Tournament round' })).toBeChecked();
  });

  it('makes a round a tournament round at once, and explains the Rule before showing advice in one', async () => {
    let view = await open({ hole: '3', round: round.id });
    const user = userEvent.setup();
    await user.press(screen.getByRole('switch', { name: 'Tournament round' }));
    expect(actions.setTournament).toHaveBeenCalledWith(round.id, true);
    expect(screen.queryByText(/Rule 4\.3a\)\. The first time/)).toBeNull();
    await view.unmount();

    actions.setTournament.mockClear();
    view = await open({ hole: '3', round: round.id }, { tournament: { [round.id]: { on: true, fromStart: true } } });
    // On or off, the switch says who it's for.
    expect(screen.getByText(/^For any round under the Rules, a competition or one for your handicap: hides club suggestions and where to aim, on this phone only\. Scores, games and money work the same\.$/)).toBeOnTheScreen();
    await user.press(screen.getByRole('switch', { name: 'Tournament round' }));
    expect(screen.getByText(/Rule 4\.3a\)\. The first time costs two strokes/)).toBeOnTheScreen();
    expectEveryControlToHaveAName();
    await user.press(screen.getByRole('button', { name: 'Keep it a tournament round' }));
    expect(screen.queryByText(/Rule 4\.3/)).toBeNull();
    expect(actions.setTournament).not.toHaveBeenCalled();
    await user.press(screen.getByRole('switch', { name: 'Tournament round' }));
    await user.press(screen.getByRole('button', { name: 'Show advice in this round' }));
    expect(actions.setTournament).toHaveBeenCalledWith(round.id, false);
  });

  it('suggests a club in a round in place of the aim for that shot, and none in a tournament round', async () => {
    const view = await open({ hole: '3', round: round.id });
    expect(screen.getByText('Club suggestion')).toBeOnTheScreen();
    expect(screen.getByText(/^Aim (at the .+ of the (green|fairway)|down the line|\d+ yards (left|right) of the line)\.$/)).toBeOnTheScreen();
    expect(screen.getByText(/^Based on published shot patterns for golfers who usually shoot in the 80s, and your bag’s carries\.$/)).toBeOnTheScreen();
    expect(screen.getByText('Trees aren’t on the map.')).toBeOnTheScreen();
    // The suggestion's aim is the one aim given for the shot from the tee.
    expect(screen.queryByLabelText(/^Aim: /)).toBeNull();
    expectEveryControlToHaveAName();
    await view.unmount();

    await open({ hole: '3', round: round.id }, { tournament: { [round.id]: { on: true, fromStart: true } } });
    expect(screen.queryByText('Club suggestion')).toBeNull();
  });

  it('lets the player change the lie, and plan from a point they tap and back', async () => {
    await open({ hole: '8' });
    await layOut();
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'Lie: Tee, read from the map. Change it' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Lie: Tee, read from the map. Change it' }));
    await user.press(screen.getByRole('radio', { name: 'Sand' }));
    expect(screen.getByRole('button', { name: 'Lie: Sand. Change it' })).toBeOnTheScreen();

    await act(async () => {
      drawing().props.onResponderGrant({ nativeEvent: { locationX: 180, locationY: 200 } });
      drawing().props.onResponderRelease({ nativeEvent: { locationX: 180, locationY: 200 } });
    });
    await user.press(screen.getByRole('button', { name: 'Plan the next shot from the point you tapped' }));
    expect(screen.getByText('From the point you tapped.')).toBeOnTheScreen();
    expect(screen.getByText('FROM THE POINT YOU TAPPED')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Plan from the tee again' }));
    expect(screen.queryByText('From the point you tapped.')).toBeNull();
    expect(screen.getByText('FROM THE TEE')).toBeOnTheScreen();
  });

  it('says the club off the tee in the course guide, in place of the aim for the tee shot', async () => {
    useStoreValue({ courses: [mapped] });
    mockParams = { course: mapped.id };
    await render(<CourseGuideScreen />);
    const three = await screen.findByRole('button', { name: /^Hole 3 PAR .*Off the tee: .+, aim \S/ });
    expect(three).not.toHaveAccessibleName(/Aim: Aim at/);
    // Each mapped hole's comes in its own turn.
    expect(await screen.findByRole('button', { name: /^Hole 8 PAR .*Off the tee: / })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Hole 1 PAR \d · \d+ YARDS Not mapped yet$/ })).toBeOnTheScreen();
  });

  it('gives the course guide aiming advice outside a round, and in one unless it is a tournament round', async () => {
    // No carries, so no club to suggest: the hole strategy's aim is the advice.
    useStoreValue({ courses: [mapped], clubs: [], marks: [] });
    mockParams = { course: mapped.id };
    let view = await render(<CourseGuideScreen />);
    expect(screen.getByRole('button', { name: /^Hole 3 PAR .*Aim: Aim at the middle of the green\./ })).toBeOnTheScreen();
    await view.unmount();

    useStoreValue({ courses: [mapped], clubs: [], marks: [], tournament: { [round.id]: { on: true, fromStart: true } } });
    mockParams = { course: mapped.id, round: round.id };
    view = await render(<CourseGuideScreen />);
    expect(screen.queryByRole('button', { name: /Aim:/ })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Tournament round' })).toBeChecked();
    await userEvent.setup().press(screen.getByRole('button', { name: /^Hole 3 PAR/ }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/hole-map', params: { course: mapped.id, hole: '3', tee: mapped.tees[0].id, round: round.id } });
    await view.unmount();

    useStoreValue({ courses: [mapped], clubs: [], marks: [] });
    await render(<CourseGuideScreen />);
    expect(screen.getByRole('button', { name: /^Hole 3 PAR .*Aim: / })).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: 'Tournament round' })).not.toBeChecked();
  });

  it('lets the course owner write, change and remove a note on a hole, and shows it in the guide', async () => {
    const user = userEvent.setup();
    let view = await open({ hole: '1' });
    await user.press(screen.getByRole('button', { name: 'Add a note on this hole' }));
    expect(screen.getByRole('button', { name: 'Save the note' })).toBeDisabled();
    await user.type(screen.getByLabelText('Note on hole 1'), 'Blind tee shot.');
    expect(screen.getByText(/^15 of 280 characters\./)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Save the note' }));
    expect(actions.setNote).toHaveBeenCalledWith(mapped.id, 1, 'Blind tee shot.');
    await view.unmount();

    const noted = { ...mapped, notes: [{ number: 3, text: 'Aim at the steeple.' }] };
    useStoreValue({ courses: [noted], course: noted });
    mockParams = { course: noted.id, hole: '3' };
    view = await render(<HoleMapScreen />);
    expect(screen.getByText('Aim at the steeple.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Edit the note' }));
    await user.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(actions.setNote).toHaveBeenCalledTimes(1);
    await user.press(screen.getByRole('button', { name: 'Edit the note' }));
    await user.clear(screen.getByLabelText('Note on hole 3'));
    await user.press(screen.getByRole('button', { name: 'Remove the note' }));
    expect(actions.setNote).toHaveBeenLastCalledWith(noted.id, 3, '');
    await view.unmount();

    mockParams = { course: noted.id };
    await render(<CourseGuideScreen />);
    expect(await screen.findByRole('button', { name: /^Hole 3 PAR .*Off the tee: .* Note: Aim at the steeple\.$/ })).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: /^Hole 8 PAR .*Off the tee: / })).toBeOnTheScreen();
  });

  it("shows a guest the organiser's note beside their own, and lets them change only theirs (#380)", async () => {
    const user = userEvent.setup();
    const noted = {
      ...mapped,
      notes: [
        { number: 3, text: 'Lay up short of the creek.' },
        { number: 3, text: 'Aim at the steeple.', by: 'organiser-account' },
      ],
    };
    useStoreValue({ courses: [noted], course: noted });
    mockParams = { course: noted.id, hole: '3' };
    let view = await render(<HoleMapScreen />);
    expect(screen.getByText('From the organiser')).toBeOnTheScreen();
    expect(screen.getByText('Aim at the steeple.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Edit the note' }));
    expect(screen.getByLabelText('Note on hole 3')).toHaveDisplayValue('Lay up short of the creek.');
    await user.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getAllByRole('button', { name: 'Edit the note' })).toHaveLength(1);
    await view.unmount();

    // With only the organiser's, the golfer can still add their own.
    const theirs = { ...mapped, notes: [noted.notes[1]] };
    useStoreValue({ courses: [theirs], course: theirs });
    view = await render(<HoleMapScreen />);
    expect(screen.getByText('Aim at the steeple.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add a note on this hole' })).toBeOnTheScreen();
    await view.unmount();

    useStoreValue({ courses: [noted], course: noted });
    mockParams = { course: noted.id };
    await render(<CourseGuideScreen />);
    expect(
      await screen.findByRole('button', { name: /^Hole 3 PAR .* Note: Lay up short of the creek\. From the organiser: Aim at the steeple\.$/ }),
    ).toBeOnTheScreen();
  });

  it('opens the course guide from the course editor', async () => {
    useStoreValue({ courses: [mapped] });
    await render(<CourseScreen />);
    await userEvent.setup().press(screen.getByRole('button', { name: 'Course guide' }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/course-guide', params: { course: mapped.id } });
  });

  it('measures from the tee when the phone may not say where it is', async () => {
    jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce({ granted: false } as never);
    await open({ hole: '3', live: '1' });
    await waitFor(() => expect(screen.getByText('Press can’t see your location, so it measures from the tee.')).toBeOnTheScreen());
    expect(screen.getByText('FROM THE TEE')).toBeOnTheScreen();
  });
});
