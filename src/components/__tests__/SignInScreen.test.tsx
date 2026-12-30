import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { useAuth } from '../../auth/AuthProvider';
import { buildDemoDataset } from '../../demo/seed';
import { AppStoreProvider, useStore, type AppStore } from '../../store/AppStore';
import {
  EMPTY_DATA,
  loadDataset,
  loadThemeChoice,
  saveDataset,
  saveSettings,
  saveThemeChoice,
} from '../../store/persistence';
import { useDataSync } from '../../sync/useDataSync';
import { SignInScreen } from '../SignInScreen';

/**
 * Erasing this phone's data from the sign-in screen (#485), over the real
 * persistence layer: storage is the in-memory AsyncStorage, so what the screen
 * reads and erases is what the store would.
 */

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('../../auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../../sync/supabase', () => ({
  deleteAccount: jest.fn(),
  isSupabaseConfigured: jest.fn(() => true),
  resendConfirmation: jest.fn(),
}));
jest.mock('../../sync/useDataSync', () => ({ useDataSync: jest.fn() }));
jest.mock('../../sync/suggestions', () => ({ editCourse: jest.fn(), isAdmin: jest.fn(() => Promise.resolve(false)) }));

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;
const mockUseDataSync = useDataSync as jest.MockedFunction<typeof useDataSync>;
const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(jest.fn());
const ERASE = 'Erase this phone’s data';
const REMEMBERED_EMAIL = 'press:auth:remembered-email';

/** A season of the golfer's own: the demo's example data, saved as live. */
function liveSeason() {
  const { activeGroupId, activeOutingId, ...rest } = buildDemoDataset(1_750_000_000_000);
  return { ...EMPTY_DATA, ...rest, activeGroupId, activeOutingId };
}

/** Renders the screen and lets its look at storage finish. */
async function open() {
  await render(<SignInScreen />);
  await act(async () => {});
}

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockUseDataSync.mockReturnValue({ status: 'off', at: null, message: null, settle: jest.fn(() => Promise.resolve()), syncNow: jest.fn() });
  mockUseAuth.mockReturnValue({
    status: 'signed-out',
    email: null,
    userId: null,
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

describe("Erase this phone's data", () => {
  it('shows when the phone holds live data of its own', async () => {
    await saveDataset(false, liveSeason());
    await open();
    expect(screen.getByRole('button', { name: ERASE })).toBeOnTheScreen();
  });

  it('does not show on a phone with nothing stored', async () => {
    await open();
    expect(screen.queryByRole('button', { name: ERASE })).not.toBeOnTheScreen();
  });

  it('does not show when only the demo has data', async () => {
    await saveDataset(true, liveSeason());
    await open();
    expect(screen.queryByRole('button', { name: ERASE })).not.toBeOnTheScreen();
  });

  it('does not show when the live dataset is stored but empty', async () => {
    await saveDataset(false, EMPTY_DATA);
    await open();
    expect(screen.queryByRole('button', { name: ERASE })).not.toBeOnTheScreen();
  });

  it('asks first, saying what goes and that it cannot be undone, and Cancel keeps it all', async () => {
    await saveDataset(false, liveSeason());
    const user = userEvent.setup();
    await open();
    await user.press(screen.getByRole('button', { name: ERASE }));

    expect(screen.getByText(/every group, course and round on this phone/i)).toBeOnTheScreen();
    expect(screen.getByText(/never reached the server/i)).toBeOnTheScreen();
    expect(screen.getByText(/can’t be undone/i)).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: ERASE })).toBeOnTheScreen();
    expect((await loadDataset(false)).groups).toEqual(liveSeason().groups);
  });

  it('says the question and its warning out loud', async () => {
    await saveDataset(false, liveSeason());
    await open();
    await userEvent.setup().press(screen.getByRole('button', { name: ERASE }));
    expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^Erase this phone’s data\? Every group, course and round/));
  });

  it('names the control and its confirmation, and lets their text wrap at any size', async () => {
    await saveDataset(false, liveSeason());
    await open();
    const named = () => screen.getAllByRole('button').forEach((control) => expect(control).toHaveAccessibleName());
    // No line limit, no cap on the system's text size, and a height that grows with the text.
    const wraps = (text: string) => {
      const label = screen.getByText(text);
      expect(label.props.numberOfLines).toBeUndefined();
      expect(label.props.maxFontSizeMultiplier).toBeUndefined();
      expect(label.props.allowFontScaling).not.toBe(false);
    };
    named();
    wraps(ERASE);
    expect(screen.getByRole('button', { name: ERASE })).not.toHaveStyle({ height: expect.anything() });

    await userEvent.setup().press(screen.getByRole('button', { name: ERASE }));
    named();
    expect(screen.getByRole('header', { name: 'Erase this phone’s data?' })).toBeOnTheScreen();
    wraps('Erase');
    wraps('Erase this phone’s data?');
    wraps(
      'Every group, course and round on this phone goes, including rounds that never reached the server. This can’t be undone.',
    );
  });
});

describe('confirming the erase', () => {
  let store: AppStore;
  function Probe() {
    const value = useStore();
    React.useEffect(() => {
      store = value;
    }, [value]);
    return null;
  }

  it('erases the live dataset only, says so, and hides the control', async () => {
    const demo = liveSeason();
    await saveDataset(false, liveSeason());
    await saveDataset(true, demo);
    await saveThemeChoice({ base: 'light', accent: 'violet' });
    await AsyncStorage.setItem(REMEMBERED_EMAIL, 'golfer@example.com');
    const user = userEvent.setup();
    await open();
    await user.press(screen.getByRole('button', { name: ERASE }));
    await user.press(screen.getByRole('button', { name: 'Erase' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: ERASE })).not.toBeOnTheScreen());
    expect(screen.queryByRole('button', { name: 'Erase' })).not.toBeOnTheScreen();
    expect(screen.getByText('This phone’s data is erased.')).toBeOnTheScreen();
    expect(announce).toHaveBeenLastCalledWith('This phone’s data is erased.');

    expect(await loadDataset(false)).toEqual(expect.objectContaining(EMPTY_DATA));
    expect((await loadDataset(true)).groups).toEqual(demo.groups);
    expect(await loadThemeChoice()).toEqual({ base: 'light', accent: 'violet' });
    expect(await AsyncStorage.getItem(REMEMBERED_EMAIL)).toBe('golfer@example.com');
  });

  it('leaves the next sign-in starting from a phone with no data of its own', async () => {
    await saveDataset(false, liveSeason());
    await saveSettings({ demoMode: false, activeGroupId: null, activeRoundId: null, activeOutingId: null });
    const user = userEvent.setup();
    const view = await render(<SignInScreen />);
    await user.press(await screen.findByRole('button', { name: ERASE }));
    await user.press(screen.getByRole('button', { name: 'Erase' }));
    await screen.findByText('This phone’s data is erased.');
    await view.unmount();

    // Signing in: the gate swaps the sign-in screen for the store.
    mockUseAuth.mockReturnValue({ ...mockUseAuth(), status: 'signed-in', email: 'golfer@example.com', userId: 'user-1' });
    await render(
      <AppStoreProvider>
        <Probe />
      </AppStoreProvider>,
    );
    await waitFor(() => expect(store.ready).toBe(true));
    expect(store.demoMode).toBe(false);
    expect(store.groups).toEqual([]);
    expect(store.courses).toEqual([]);
    expect(store.rounds).toEqual([]);
    expect(store.outings).toEqual([]);
    expect(store.clubs).toEqual([]);
  });

  it('keeps the data and says so when the phone could not erase it', async () => {
    await saveDataset(false, liveSeason());
    const user = userEvent.setup();
    await open();
    await user.press(screen.getByRole('button', { name: ERASE }));
    (AsyncStorage.removeItem as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    await user.press(screen.getByRole('button', { name: 'Erase' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t erase this phone’s data. Try again.');
    expect(announce).toHaveBeenLastCalledWith('Couldn’t erase this phone’s data. Try again.');
    expect(screen.getByRole('button', { name: 'Erase' })).toBeOnTheScreen();
    expect((await loadDataset(false)).groups).toEqual(liveSeason().groups);
  });
});
