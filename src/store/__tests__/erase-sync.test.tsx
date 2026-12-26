import React from 'react';
import { act, cleanup, render } from '@testing-library/react-native';
import { makeCourse } from '../../domain/factory';
import { AppStoreProvider, useStore, type AppStore } from '../AppStore';
import { saveSettings } from '../persistence';
import { MemoryServer, type Row } from './memory-server';

/**
 * Erasing, all the way to the server (#514): the store, the sync hook and the push are
 * the real ones, and only the server is a stand-in, so these see what an erase leaves
 * in the course library.
 */

const mockServer = new MemoryServer();
const rowsOf = (table: string): Row[] => mockServer.rows(table);

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../../auth/AuthProvider', () => {
  const auth = { status: 'signed-in', email: 'ann@example.com', signOut: jest.fn() };
  return { useAuth: () => auth };
});
jest.mock('../../sync/suggestions', () => ({ editCourse: jest.fn(), isAdmin: jest.fn(() => Promise.resolve(false)) }));
jest.mock('../../sync/supabase', () => ({
  accountGone: jest.fn(() => Promise.resolve(false)),
  deleteAccount: jest.fn(),
  isSupabaseConfigured: () => true,
  getSupabase: () => mockServer,
  requireUserId: () => Promise.resolve(mockServer.account),
}));

let store: AppStore;

function Probe() {
  const value = useStore();
  React.useEffect(() => {
    store = value;
  }, [value]);
  return null;
}

/** Opens the app on this phone, on whatever it last saved, and lets it sync. */
async function open() {
  await render(
    <AppStoreProvider>
      <Probe />
    </AppStoreProvider>,
  );
  await settle();
}

/** Long enough for a save, a push and the pull after it. */
async function settle() {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(10_000);
  });
}

beforeEach(async () => {
  jest.useFakeTimers();
  mockServer.reset();
  await saveSettings({ demoMode: false, activeGroupId: null, activeRoundId: null, activeOutingId: null });
});

afterEach(() => {
  jest.useRealTimers();
});

it('leaves the courses this account added in the course library when its data is erased (#514)', async () => {
  await open();
  const course = makeCourse('Pine Hollow');
  await act(async () => {
    store.createCourse(course);
    store.createGroup('Saturday Dogs');
  });
  await settle();
  expect(rowsOf('courses')).toEqual([expect.objectContaining({ id: course.id, owner_id: 'ann' })]);
  expect(rowsOf('groups')).toHaveLength(1);
  const card = rowsOf('tee_holes');
  expect(card.length).toBeGreaterThan(0);

  await act(async () => store.eraseLiveData());
  await settle();

  expect(store.sync.status).toBe('synced');
  expect(store.courses).toEqual([]);
  expect(rowsOf('groups')).toEqual([]);
  expect(rowsOf('courses').map((row) => row.id)).toEqual([course.id]);
  expect(rowsOf('tee_holes')).toEqual(card);

  // Opened again, the phone takes the account's courses back, and keeps them off the golfer's list.
  await cleanup();
  await open();
  expect(store.sync.status).toBe('synced');
  expect(store.groups).toEqual([]);
  expect(store.courses.map((c) => c.id)).toEqual([course.id]);
  expect(store.myCourses).toEqual([]);
});

it('leaves a course added on another of the account’s phones in the library at first contact (#514)', async () => {
  await open();
  const course = makeCourse('Pine Hollow');
  await act(async () => {
    store.createCourse(course);
    store.createGroup('Saturday Dogs');
  });
  await settle();
  await cleanup();
  mockServer.set('courses', [...rowsOf('courses'), { ...rowsOf('courses')[0], id: 'from-the-other-phone' }]);

  await open();

  expect(store.sync.status).toBe('synced');
  expect(rowsOf('courses').map((row) => row.id)).toEqual(expect.arrayContaining([course.id, 'from-the-other-phone']));
});
