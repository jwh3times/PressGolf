/**
 * A server held in memory, for tests that run the real store, sync hook and push.
 *
 * It answers as much of PostgREST as sync asks for: reads filter and page, writes upsert and
 * delete. The foreign keys are the schema's (supabase/migrations), so a row whose parent has
 * gone is refused, and deleting a parent takes what hangs from it.
 */

export type Row = Record<string, unknown>;

type Result = { data: Row[] | null; error: { message: string } | null };

/** Child tables by parent, with the column that names it. Rounds and outings only point at a course. */
const CASCADES: Record<string, [table: string, column: string][]> = {
  groups: [['players', 'group_id'], ['rounds', 'group_id'], ['outings', 'group_id']],
  courses: ['tees', 'tee_holes', 'course_greens', 'course_features', 'course_hole_notes', 'course_versions'].map((t) => [t, 'course_id']),
  tees: [['tee_holes', 'tee_id']],
  rounds: ['round_players', 'scores', 'junk', 'presses', 'wolf_picks', 'round_games', 'round_options', 'round_teams', 'round_pairings'].map((t) => [t, 'round_id']),
  outings: ['outing_field', 'outing_field_games', 'outing_field_entrants', 'outing_members'].map((t) => [t, 'outing_id']),
};
const POINTS_AT_A_COURSE = ['rounds', 'outings'];

/** A value as a jsonb column gives it back: an object's keys come shortest first, whatever order they went up in. */
function asJsonb(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(asJsonb);
  if (value === null || typeof value !== 'object') return value;
  const keys = Object.keys(value).sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  return Object.fromEntries(keys.map((key) => [key, asJsonb((value as Row)[key])]));
}

/** The tables the schema stamps with `updated_at`, which every read brings back. */
const STAMPED = new Set(['groups', 'players', 'courses', 'rounds', 'scores', 'outings']);

export class MemoryServer {
  private tables = new Map<string, Row[]>();
  private refused: ((table: string, writing: boolean) => boolean) | null = null;
  private answering: Promise<void> = Promise.resolve();
  private takes = 0;
  /** Who is signed in. */
  account = 'ann';

  rows(table: string): Row[] {
    return this.tables.get(table) ?? [];
  }

  set(table: string, rows: Row[]): void {
    this.tables.set(table, rows);
  }

  /** Everything it holds now, for `restore` to put back. */
  copy(): Map<string, Row[]> {
    return structuredClone(this.tables);
  }

  restore(tables: Map<string, Row[]>): void {
    this.tables = structuredClone(tables);
  }

  reset(): void {
    this.tables.clear();
    this.refused = null;
    this.answering = Promise.resolve();
    this.takes = 0;
    this.account = 'ann';
  }

  /** Refuses the calls `when` picks out, as no signal does; all of them by default. */
  goOffline(when: (table: string, writing: boolean) => boolean = () => true): void {
    this.refused = when;
  }

  goOnline(): void {
    this.refused = null;
  }

  /** Takes this long over each answer, as a phone network does. None by default. */
  takeOver(ms: number): void {
    this.takes = ms;
  }

  /** Answers nothing until the function it returns is called, as a slow connection does. */
  hold(): () => void {
    let release = () => {};
    this.answering = new Promise((resolve) => (release = resolve));
    return release;
  }

  private remove(table: string, gone: Row[]): string | null {
    if (table === 'courses' && POINTS_AT_A_COURSE.some((t) => this.rows(t).some((row) => gone.some((c) => c.id === row.course_id)))) {
      return 'violates foreign key constraint';
    }
    this.set(table, this.rows(table).filter((row) => !gone.includes(row)));
    for (const [child, column] of CASCADES[table] ?? []) {
      this.remove(child, this.rows(child).filter((row) => gone.some((parent) => parent.id === row[column])));
    }
    return null;
  }

  private upsert(table: string, incoming: Row[], key: string[]): string | null {
    const parents = Object.entries(CASCADES).flatMap(([parent, children]) => children.filter(([t]) => t === table).map(([, column]) => [parent, column] as const));
    if (POINTS_AT_A_COURSE.includes(table)) parents.push(['courses', 'course_id']);
    for (const [parent, column] of parents) {
      const held = new Set(this.rows(parent).map((row) => row.id));
      if (incoming.some((row) => !held.has(row[column]))) return 'violates foreign key constraint';
    }
    const idOf = (row: Row) => JSON.stringify(key.map((column) => row[column]));
    const next = new Map(this.rows(table).map((row) => [idOf(row), row]));
    // PostgREST writes every column any row of the batch names, so a row without one loses it.
    const columns = [...new Set(incoming.flatMap((row) => Object.keys(row)))];
    for (const row of incoming) {
      const sent = Object.fromEntries(columns.map((column) => [column, row[column] ?? null]));
      const was = next.get(idOf(row));
      if (columns.includes('updated_at') && sent.updated_at === null) return 'null value in column "updated_at"';
      next.set(idOf(row), { owner_id: this.account, ...(STAMPED.has(table) ? { updated_at: '2026-12-01T00:00:00+00:00' } : {}), ...was, ...sent });
    }
    this.set(table, [...next.values()]);
    return null;
  }

  /** The Supabase client, as far as sync goes. */
  from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let range: [number, number] = [0, Infinity];
    let write: (() => string | null) | null = null;
    const matched = () => this.rows(table).filter((row) => filters.every((keep) => keep(row)));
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
        write = () => this.upsert(table, incoming, onConflict.split(','));
        return query;
      },
      delete: () => {
        write = () => this.remove(table, matched());
        return query;
      },
      then: (resolve: (result: Result) => unknown) => {
        const answer = (): Result => {
          if (this.refused?.(table, write !== null)) return { data: null, error: { message: 'Network request failed' } };
          if (write) {
            const message = write();
            return { data: null, error: message ? { message } : null };
          }
          // Copies, as a response is.
          return { data: matched().slice(range[0], range[1] + 1).map((row) => Object.fromEntries(Object.entries(row).map(([column, value]) => [column, asJsonb(value)]))), error: null };
        };
        const arrives = this.takes > 0 ? new Promise<void>((done) => setTimeout(done, this.takes)) : this.answering;
        return arrives.then(answer).then(resolve);
      },
    };
    return query;
  }
}
