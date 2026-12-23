import React from 'react';
import { act, cleanup, render } from '@testing-library/react-native';
import { makeCourse } from '../../domain/factory';
import { AppStoreProvider, useStore, type AppStore } from '../AppStore';
import { saveSettings } from '../persistence';

/**
 * Erasing, all the way to the server (#514): the store, the sync hook and the push are
 * the real ones, and only the server is a stand-in, so these see what an erase leaves
 * in the course library.
 */

type Row = Record<string, unknown>;

/** What the server holds, by table. Enough of PostgREST for sync: reads filter and page, writes upsert and delete. */
const mockTables = new Map<string, Row[]>();
const rowsOf = (table: string): Row[] => mockTables.get(table) ?? [];

function mockQuery(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  let range: [number, number] = [0, Infinity];
  let write: (() => { message: string } | null) | null = null;
  const rows = () => mockTables.get(table) ?? [];
  const matches = (row: Row) => filters.every((f) => f(row));
  const query = {
    select: () => query,
    order: () => query,
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return query;
    },
    in: (column: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[column]));
      return query;
    },
    range: (from: number, to: number) => {
      range = [from, to];
      return query;
    },
    upsert: (incoming: Row[], { onConflict }: { onConflict: string }) => {
      write = () => {
        const key = onConflict.split(',');
        const same = (a: Row, b: Row) => key.every((column) => a[column] === b[column]);
        mockTables.set(table, [...rows().filter((row) => !incoming.some((next) => same(row, next))), ...incoming]);
        return null;
      };
      return query;
    },
    delete: () => {
      write = () => {
        // As the foreign keys from rounds and outings do, which don't cascade.
        const played = (id: unknown) => ['rounds', 'outings'].some((t) => (mockTables.get(t) ?? []).some((row) => row.course_id === id));
        if (table === 'courses' && rows().some((row) => matches(row) && played(row.id))) return { message: 'violates foreign key constraint' };
        mockTables.set(table, rows().filter((row) => !matches(row)));
        return null;
      };
      return query;
    },
    then: (resolve: (result: { data: Row[] | null; error: { message: string } | null }) => unknown) => {
      if (write) return Promise.resolve({ data: null, error: write() }).then(resolve);
      return Promise.resolve({ data: rows().filter(matches).slice(range[0], range[1] + 1), error: null }).then(resolve);
    },
  };
  return query;
}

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
  getSupabase: () => ({ from: (table: string) => mockQuery(table) }),
  requireUserId: () => Promise.resolve('ann'),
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
  mockTables.clear();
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
  mockTables.set('courses', [...rowsOf('courses'), { ...rowsOf('courses')[0], id: 'from-the-other-phone' }]);

  await open();

  expect(store.sync.status).toBe('synced');
  expect(rowsOf('courses').map((row) => row.id)).toEqual(expect.arrayContaining([course.id, 'from-the-other-phone']));
});
