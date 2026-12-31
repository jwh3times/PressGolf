import React from 'react';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { useAuth } from '../../auth/AuthProvider';
import { STORAGE_VERSION } from '../../config/flags';
import { buildDemoDataset } from '../../demo/seed';
import { AppStoreProvider, useStore, type AppStore } from '../../store/AppStore';
import { loadDataset, loadSettings } from '../../store/persistence';
import { mergeShared } from '../../sync/merge-shared';
import { emptySnapshot, fromRows, toRows, type Documents } from '../../sync/rows';
import { useDataSync } from '../../sync/useDataSync';
import CourseGuideScreen from '../course-guide';
import HoleMapScreen from '../hole-map';

/**
 * Hole notes are their author's (#380), on the real store: an organiser's note comes
 * down with a shared day, and the hole map and course guide show it beside the
 * golfer's own, which is the only one they change and the only one that goes up.
 */

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), setParams: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('expo-location', () => ({
  Accuracy: { High: 4, Highest: 5 },
  requestForegroundPermissionsAsync: jest.fn(async () => ({ granted: true })),
  watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
  getCurrentPositionAsync: jest.fn(async () => ({ coords: { latitude: 45.5, longitude: -122.6, accuracy: 3 }, timestamp: 0 })),
}));
// The native map can't run here.
jest.mock('../../components/HoleSatellite', () => ({ HoleSatellite: () => null }));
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

const dataset = buildDemoDataset(1_750_000_000_000);
/** A course someone else created, on this golfer's phone from the library, with a note of their own on hole 3. */
const course = { ...dataset.courses[0], createdBy: 'creator-account', notes: [{ number: 3, text: 'Lay up short of the creek.' }] };

/** The phone's documents as the store hands them to sync. */
const documents = (): Documents => (jest.mocked(useDataSync).mock.lastCall![0] as { documents: Documents }).documents;

async function open(screenToShow: React.ReactNode) {
  jest.mocked(loadSettings).mockResolvedValueOnce({ demoMode: false, activeGroupId: dataset.activeGroupId, activeRoundId: null, activeOutingId: null });
  jest.mocked(loadDataset).mockResolvedValueOnce({
    version: STORAGE_VERSION,
    ...dataset,
    courses: [course, ...dataset.courses.slice(1)],
    seenCells: null,
    hiddenCourses: [],
    lastSynced: null,
  });
  const view = await render(
    <AppStoreProvider>
      <Probe />
      <Ready>{screenToShow}</Ready>
    </AppStoreProvider>,
  );
  await waitFor(() => expect(store?.ready).toBe(true));
  // The shared pull brings the course from the library, with the organiser's note on it and
  // none of the golfer's own, as the server's rows.
  const pulled = { ...emptySnapshot(), ...toRows({ groups: [], courses: [course], rounds: [], outings: [], clubs: [], marks: [] }) };
  pulled.courses = pulled.courses.map((row) => ({ ...row, owner_id: 'creator-account' }));
  pulled.course_hole_notes = [{ course_id: course.id, owner_id: 'organiser-account', number: 3, text: 'Aim at the steeple.' }];
  const { onSharedData } = jest.mocked(useDataSync).mock.lastCall![0];
  await act(async () => onSharedData(mergeShared(documents(), fromRows(pulled))));
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useAuth).mockReturnValue({ status: 'signed-in', email: 'golfer@example.com', userId: 'user-1', signOut: jest.fn(), stopDemo: jest.fn() } as never);
  jest.mocked(useDataSync).mockReturnValue({ status: 'synced', at: null, message: null, settle: jest.fn(), syncNow: jest.fn() });
});

describe("hole notes are their author's (#380)", () => {
  it("shows the organiser's note on the hole map beside the golfer's own, and changes only the golfer's", async () => {
    mockParams = { course: course.id, hole: '3' };
    await open(<HoleMapScreen />);

    expect(screen.getByText('From the organiser')).toBeOnTheScreen();
    expect(screen.getByText('Aim at the steeple.')).toBeOnTheScreen();
    expect(screen.getByText('Lay up short of the creek.')).toBeOnTheScreen();

    const user = userEvent.setup();
    await user.press(screen.getByRole('button', { name: 'Edit the note' }));
    await user.clear(screen.getByLabelText('Note on hole 3'));
    await user.type(screen.getByLabelText('Note on hole 3'), 'Driver off the deck.');
    await user.press(screen.getByRole('button', { name: 'Save the note' }));

    expect(screen.getByText('Driver off the deck.')).toBeOnTheScreen();
    expect(screen.getByText('Aim at the steeple.')).toBeOnTheScreen();
    // Only the golfer's own goes up.
    expect(toRows(documents()).course_hole_notes.filter((row) => row.course_id === course.id)).toEqual([
      { course_id: course.id, number: 3, text: 'Driver off the deck.' },
    ]);
  });

  it("reads both in the course guide's hole", async () => {
    mockParams = { course: course.id };
    await open(<CourseGuideScreen />);
    expect(
      await screen.findByRole('button', { name: /^Hole 3 PAR .* Note: Lay up short of the creek\. From the organiser: Aim at the steeple\.$/ }),
    ).toBeOnTheScreen();
  });
});
