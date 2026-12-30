import { act, renderHook } from '@testing-library/react-native';
import { withNote } from '../../domain/course-map';
import { KEYS } from '../diff';
import type { LastSynced } from '../last-synced';
import { emptySnapshot, TABLES, toRows, type Documents, type Snapshot } from '../rows';
import { getSupabase, requireUserId } from '../supabase';
import { adoptedSeason } from '../sync-outcome';
import { useDataSync } from '../useDataSync';
import { demoDocuments } from './fixtures';

/**
 * A phone's sync from sign-in on, against a server held in memory.
 *
 * `useDataSync`, `remote` and `merge-shared` are the real ones: what one pull leaves
 * out, the next push deletes, and only the three together show it (#525).
 */

jest.mock('../supabase', () => ({ getSupabase: jest.fn(), requireUserId: jest.fn(), accountGone: jest.fn(async () => false) }));

const BEN = 'ben';
const ANN = 'ann';

/** What a course is made of, which belongs to whoever added it. */
const COURSE_TABLES = new Set<string>(['courses', 'tees', 'tee_holes', 'course_greens', 'course_features', 'course_versions']);

type Row = Record<string, unknown>;

/** The tables, and as much of PostgREST as the sync asks for. A golfer reads his own rows and every course. */
function serverWith(rows: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let range: [number, number] = [0, Infinity];
    let deleting = false;
    const query = {
      select: () => query,
      order: () => query,
      eq: (column: string, value: unknown) => (filters.push((row) => row[column] === value), query),
      in: (column: string, values: unknown[]) => (filters.push((row) => values.includes(row[column])), query),
      range: (start: number, end: number) => ((range = [start, end]), query),
      delete: () => ((deleting = true), query),
      upsert: (sent: Row[]) => {
        const id = (row: Row) => JSON.stringify([...KEYS[table as keyof Snapshot], 'owner_id'].map((column) => row[column]));
        const ids = new Set(sent.map(id));
        rows[table] = [...(rows[table] ?? []).filter((row) => !ids.has(id(row))), ...sent];
        return Promise.resolve({ error: null });
      },
      then: (resolve: (result: { data: Row[]; error: null }) => unknown) => {
        const matched = (rows[table] ?? []).filter((row) => filters.every((keep) => keep(row)));
        if (deleting) rows[table] = (rows[table] ?? []).filter((row) => !matched.includes(row));
        return Promise.resolve({ data: matched.slice(range[0], range[1] + 1), error: null }).then(resolve);
      },
    };
    return query;
  };
  jest.mocked(getSupabase).mockReturnValue({ from } as never);
  jest.mocked(requireUserId).mockResolvedValue(BEN);
  return rows;
}

const NOTHING: Documents = { groups: [], courses: [], rounds: [], outings: [], clubs: [], marks: [] };

const NOTE = { number: 2, text: 'Blind tee shot, aim at the steeple.' };

/**
 * What the server has: one course, with a note of Ben's on it, and as much of his season as a
 * test names. The course is Ann's unless he added it.
 */
function noted({ addedBy = ANN, played = true, group = true }: { addedBy?: string; played?: boolean; group?: boolean } = {}) {
  const demo = demoDocuments();
  const round = demo.rounds.find((r) => !r.outingId)!;
  const course = { ...demo.courses.find((c) => c.id === round.courseId)!, notes: [NOTE] };
  const season: Documents = {
    ...NOTHING,
    groups: group ? demo.groups.filter((g) => g.id === round.groupId).map((g) => ({ ...g, defaultCourseId: null })) : [],
    courses: [course],
    rounds: played ? [round] : [],
  };
  const sent = toRows(season);
  const server = serverWith(
    Object.fromEntries(
      TABLES.map((table) => {
        const owner = COURSE_TABLES.has(table) ? addedBy : BEN;
        return [table, (sent[table] as unknown as Row[]).map((row) => ({ ...row, owner_id: owner }))];
      }),
    ),
  );
  return { course, notesOnServer: () => server.course_hole_notes.map((row) => row.text) };
}

const flush = async (ms: number) => {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms / 4);
    });
  }
};

/** Signs Ben in on a phone with nothing on it, and keeps what the sync hands it as the store does. */
async function signIn() {
  let held = NOTHING;
  let lastSynced: LastSynced | null = null;
  const take = (documents: Partial<Documents>) => (held = { ...held, ...documents });
  const onSynced = (record: LastSynced, change?: (now: Documents) => Documents) => {
    lastSynced = record;
    if (change) held = change(held);
  };
  const callbacks = { onSynced, onSharedData: take, onMoveNotices: jest.fn(), onCourseRemovals: jest.fn(), onSeen: jest.fn() };
  const view = await renderHook((documents: Documents) => useDataSync({ enabled: true, documents, lastSynced, seen: null, ...callbacks }), { initialProps: held });
  const sync = async () => {
    await view.rerender(held);
    await flush(4000);
    await view.rerender(held);
    await flush(4000);
    expect(view.result.current).toMatchObject({ status: 'synced' });
  };
  await flush(1000);
  await sync();
  return {
    holds: () => held,
    edit: async (change: (documents: Documents) => Documents) => {
      held = change(held);
      await sync();
    },
  };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const notesOn = (documents: Documents, courseId: string) => documents.courses.find((course) => course.id === courseId)?.notes;

describe('the season a phone with nothing on it takes', () => {
  const course = { ...demoDocuments().courses[0], notes: [] };
  const library = toRows({ ...NOTHING, courses: [course] });

  it("has the organiser's note on a shared day's course as well as the golfer's own (#525)", () => {
    const own = { ...emptySnapshot(), course_hole_notes: [{ course_id: course.id, ...NOTE }] };
    const hers = { number: NOTE.number, text: 'Lay up short of the creek.' };
    const shared = { ...library, course_hole_notes: [{ course_id: course.id, ...hers, owner_id: ANN }] };
    expect(notesOn(adoptedSeason(own, shared), course.id)).toEqual([NOTE, { ...hers, by: ANN }]);
  });

  it("has the account's own copy of a course it added, not the library's of the same version", () => {
    const own = { ...library, courses: library.courses.map((row) => ({ ...row, name: 'As he has it' })) };
    expect(adoptedSeason(own, library).courses.map((c) => c.name)).toEqual(['As he has it']);
  });
});

describe("a golfer's hole note, on a phone with nothing on it (#525)", () => {
  it.each([
    ['a course of his own', { addedBy: BEN }],
    ['a course someone else added, with a round on it', {}],
    ['a course someone else added, with no round on it', { played: false }],
    ['a course someone else added, when his notes are all his account has', { played: false, group: false }],
  ])('comes with %s, and stays on the server through the next push', async (_name, having) => {
    const { course, notesOnServer } = noted(having);
    const phone = await signIn();
    await phone.edit((documents) => ({ ...documents, clubs: demoDocuments().clubs }));

    expect({ phone: notesOn(phone.holds(), course.id), server: notesOnServer() }).toEqual({ phone: [NOTE], server: [NOTE.text] });
  });

  it('goes from the server once he clears it', async () => {
    const { course, notesOnServer } = noted();
    const phone = await signIn();
    expect(notesOnServer()).toEqual([NOTE.text]);
    await phone.edit((documents) => ({ ...documents, courses: documents.courses.map((c) => (c.id === course.id ? { ...c, notes: withNote(c.notes, NOTE.number, '') } : c)) }));
    expect(notesOnServer()).toEqual([]);
  });

  it('goes from the server when he erases his data, on a course he has no round on too', async () => {
    const { notesOnServer } = noted({ played: false });
    const phone = await signIn();
    expect(notesOnServer()).toEqual([NOTE.text]);
    await phone.edit(() => NOTHING);
    expect(notesOnServer()).toEqual([]);
  });
});
