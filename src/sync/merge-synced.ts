/**
 * What two phones on one account each did, put together (#531, ADR 0002).
 *
 * At first contact a phone compares three things: what the account had when it last synced
 * (its last-synced record), what it holds now, and what the account holds now. That tells
 * something it deleted from something it never had, item by item:
 *
 * - changed on one side only, that change stays, a deletion included;
 * - changed on both, this phone's wins, since it's the one syncing last;
 * - deleted on one side and changed on the other, it's kept, with whatever it needs;
 * - with no record of it, nothing is deleted, and this phone's copy wins, except that a
 *   blank box never replaces a score.
 *
 * The rows are the server's, but the items are the golfer's: a box of the card is one, and so
 * is a round's whole set-up, because half of each phone's sides could put a player on both
 * teams. Everything here takes plain data and returns plain data.
 */
import { isOwnNote } from '../domain/course-map';
import type { Course, Outing } from '../domain/types';
import { identify } from './diff';
import { cellValue, coursesUsed, emptySnapshot, fromRows, toRows, type Documents, type ScoreRow, type SeenCells, type Snapshot } from './rows';

type Row = Record<string, unknown>;
type Table = keyof Snapshot;

interface Entry {
  table: Table;
  row: Row;
}
/** What's compared, and kept or dropped, as one: the rows that make up one item. */
type Piece = Entry[];
/** A round, group, outing or course: its pieces by name. */
type Unit = Map<string, Piece>;
type Units = Map<string, Unit>;

const rowsOf = (snapshot: Snapshot, table: Table): Row[] => snapshot[table] as unknown as Row[];
const nameOf = (table: Table, row: Row): string => `${table}|${identify(table, row)}`;

/** Where a row sits in its list. It moves when a neighbour does, so on its own it's no change. */
const PLACE: Partial<Record<Table, string>> = { players: 'sort_order', clubs: 'position' };

/** A value's JSON with its keys in order: the server hands a jsonb column's back in its own. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join()}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  const fields = Object.entries(value).filter(([, field]) => field !== undefined);
  return `{${fields.sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, field]) => `${JSON.stringify(key)}:${canonical(field)}`).join()}}`;
}

function samePiece(a: Piece, b: Piece): boolean {
  if (a.length !== b.length) return false;
  const others = new Map(b.map((entry) => [nameOf(entry.table, entry.row), entry.row]));
  return a.every(({ table, row }) => {
    const other = others.get(nameOf(table, row));
    return other !== undefined && Object.keys(row).every((column) => column === PLACE[table] || canonical(row[column]) === canonical(other[column]));
  });
}

const isBlank = (piece: Piece | undefined): boolean =>
  !piece || (piece[0].table === 'scores' && cellValue(piece[0].row as unknown as ScoreRow) === null);

/** Whether anything in it differs. A blank box is the same as none. */
function changed(from: Unit, to: Unit): boolean {
  return [...new Set([...from.keys(), ...to.keys()])].some((name) => {
    const [was, is] = [from.get(name), to.get(name)];
    return was && is ? !samePiece(was, is) : !isBlank(was ?? is);
  });
}

// ─── Rows to items ──────────────────────────────────────────────────────────

/** A round's own state, apart from its set-up: posting on one phone isn't undone by a stake changed on the other. */
const ROUND_STATE = ['id', 'status', 'completed_at', 'course_id', 'course_version'];
const ROUND_SETUP = ['round_players', 'round_games', 'round_options', 'round_teams', 'round_pairings', 'presses'] as const;
const ROUND_CELLS = ['scores', 'junk', 'wolf_picks'] as const;
const OUTING_PARTS = ['outing_field', 'outing_field_games', 'outing_field_entrants'] as const;
const COURSE_CARD = ['tees', 'tee_holes', 'course_versions'] as const;
const COURSE_MAP = ['course_greens', 'course_features'] as const;

/** A unit for each row of `parent`, its children added to the piece `piece` names, by default one each. */
function unitsFrom(
  snapshot: Snapshot,
  parent: Table,
  start: (row: Row) => Unit,
  children: { tables: readonly Table[]; column: string; piece?: string }[],
): Units {
  const units: Units = new Map(rowsOf(snapshot, parent).map((row) => [row.id as string, start(row)]));
  for (const { tables, column, piece } of children) {
    for (const table of tables) {
      for (const row of rowsOf(snapshot, table)) {
        const unit = units.get(row[column] as string);
        if (!unit) continue;
        const name = piece ?? nameOf(table, row);
        unit.set(name, [...(unit.get(name) ?? []), { table, row }]);
      }
    }
  }
  return units;
}

const pick = (row: Row, keep: (column: string) => boolean): Row => Object.fromEntries(Object.entries(row).filter(([column]) => keep(column)));

const roundsIn = (snapshot: Snapshot): Units =>
  unitsFrom(
    snapshot,
    'rounds',
    (row) =>
      new Map([
        ['state', [{ table: 'rounds', row: pick(row, (column) => ROUND_STATE.includes(column)) }]],
        ['setup', [{ table: 'rounds', row: pick(row, (column) => column === 'id' || !ROUND_STATE.includes(column)) }]],
      ]),
    [
      { tables: ROUND_SETUP, column: 'round_id', piece: 'setup' },
      { tables: ROUND_CELLS, column: 'round_id' },
    ],
  );
const outingsIn = (snapshot: Snapshot): Units =>
  unitsFrom(snapshot, 'outings', (row) => new Map([['outing', [{ table: 'outings', row }]]]), [{ tables: OUTING_PARTS, column: 'outing_id', piece: 'outing' }]);
const groupsIn = (snapshot: Snapshot): Units =>
  unitsFrom(snapshot, 'groups', (row) => new Map([['group', [{ table: 'groups', row }]]]), [{ tables: ['players'], column: 'group_id' }]);
const coursesIn = (snapshot: Snapshot): Units =>
  unitsFrom(snapshot, 'courses', (row) => new Map([['course', [{ table: 'courses', row }]]]), [
    { tables: COURSE_CARD, column: 'course_id', piece: 'card' },
    { tables: COURSE_MAP, column: 'course_id' },
  ]);

const roundRow = (round: Unit): Row => round.get('setup')![0].row;
const outingRow = (outing: Unit): Row => outing.get('outing')![0].row;
const playersIn = (piece: Piece, table: Table): string[] => piece.filter((entry) => entry.table === table).map((entry) => entry.row.player_id as string);
const playing = (round: Unit): string[] => playersIn(round.get('setup')!, 'round_players');
const versionOf = (course: Unit): number => (course.get('course')![0].row.version as number | undefined) ?? 1;

/**
 * The record's rounds, with the shared cells this phone last took from the server, which are
 * the later word on them. Not a cell that's neither in the record nor on either `side`: it's
 * a guest's own, and would read as something this account changed.
 */
function withSeen(rounds: Units, seen: SeenCells | null, sides: Units[]): Units {
  const put = (roundId: string, table: 'scores' | 'junk', row: Row) => {
    const name = nameOf(table, row);
    if ([rounds, ...sides].some((side) => side.get(roundId)?.has(name))) rounds.get(roundId)?.set(name, [{ table, row }]);
  };
  for (const [roundId, players] of Object.entries(seen?.scores ?? {})) {
    for (const [playerId, boxes] of Object.entries(players)) {
      for (const [hole, value] of Object.entries(boxes)) {
        const row = { round_id: roundId, player_id: playerId, hole: Number(hole), strokes: value === 'p' ? null : value, picked_up: value === 'p' };
        put(roundId, 'scores', row);
      }
    }
  }
  for (const [roundId, claims] of Object.entries(seen?.junk ?? {})) {
    for (const claim of claims) {
      // `${hole}:${playerId}:${kind}`, and a player id may itself contain a colon, as in `toRows`.
      const [first, last] = [claim.indexOf(':'), claim.lastIndexOf(':')];
      const row = { round_id: roundId, hole: Number(claim.slice(0, first)), player_id: claim.slice(first + 1, last), kind: claim.slice(last + 1) };
      put(roundId, 'junk', row);
    }
  }
  return rounds;
}

// ─── The comparison ─────────────────────────────────────────────────────────

export interface Sides {
  /** What the account had when this phone last synced. Null when it has no record. */
  record: Snapshot | null;
  mine: Snapshot;
  theirs: Snapshot;
  /** The cells of shared cards as this phone last took them. */
  seen?: SeenCells | null;
  /** Rounds several accounts score. Their scores and junk keep the shared cards' own rules, so this phone's stand here. */
  sharedRounds?: ReadonlySet<string>;
  /** The account looks erased, so what it lacks says nothing about what this phone should drop. */
  erased?: boolean;
  /** Take every course added on the other side, not only the ones something here is on. */
  everyCourse?: boolean;
}

/** `mine` and `theirs` as one, by what each changed since `record`. */
export function mergeSynced({ record, mine, theirs, seen = null, sharedRounds = new Set(), erased = false, everyCourse = false }: Sides): Snapshot {
  const base = record ?? emptySnapshot();

  const settle = (was: Piece | undefined, here: Piece | undefined, there: Piece | undefined): Piece | undefined => {
    if (!here && !there) return undefined;
    if (!was) return here && !(there && isBlank(here)) ? here : there;
    if (!here) return samePiece(was, there!) ? undefined : there;
    if (!there) return erased || !samePiece(was, here) ? here : undefined;
    return samePiece(was, here) ? there : here;
  };
  const settleAll = (was: Unit | undefined, here: Unit, there: Unit): Unit => {
    const out: Unit = new Map();
    for (const name of new Set([...here.keys(), ...there.keys()])) {
      const piece = settle(was?.get(name), here.get(name), there.get(name));
      if (piece) out.set(name, piece);
    }
    return out;
  };

  /** Settles what both sides hold with `both`, and keeps what one side lacks unless that side deleted it and `touched` says nothing happened to it since. */
  const settleUnits = (
    [was, here, there]: [Units, Units, Units],
    both: (id: string, was: Unit | undefined, here: Unit, there: Unit) => Unit,
    touched: (id: string, was: Unit, is: Unit, side: Snapshot) => boolean,
  ): Units => {
    const kept: Units = new Map();
    for (const id of new Set([...here.keys(), ...there.keys()])) {
      const [w, h, t] = [was.get(id), here.get(id), there.get(id)];
      if (h && t) kept.set(id, both(id, w, h, t));
      else if (!w || (h && erased) || touched(id, w, (h ?? t)!, h ? mine : theirs)) kept.set(id, (h ?? t)!);
    }
    return kept;
  };

  // The rounds, box by box. A mark made in one counts as something happening to it.
  const played: [Units, Units] = [roundsIn(mine), roundsIn(theirs)];
  const rounds: [Units, Units, Units] = [withSeen(roundsIn(base), seen, played), ...played];
  const marksBefore = new Map(base.marks.map((mark) => [mark.id, mark]));
  const changedMarks = (side: Snapshot) => side.marks.filter((mark) => canonical(marksBefore.get(mark.id)) !== canonical(mark));
  const keptRounds = settleUnits(
    rounds,
    (id, was, here, there) => {
      const out = settleAll(was, here, there);
      // With no record, a player only the account's set-up has may have been added on the other phone.
      const [mineIn, theirsIn] = [playing(here), new Set(playing(there))];
      if (!was && theirsIn.size > mineIn.length && mineIn.every((player) => theirsIn.has(player))) out.set('setup', there.get('setup')!);
      for (const table of ['scores', 'junk'] as const) {
        for (const name of new Set([...here.keys(), ...there.keys()])) {
          if (!name.startsWith(`${table}|`)) continue;
          const [h, t] = [here.get(name), there.get(name)];
          const playerId = (h ?? t)![0].row.player_id as string;
          // A side the player isn't in has no boxes of theirs to have cleared.
          const alone = (!h && !playing(here).includes(playerId)) || (!t && !playing(there).includes(playerId));
          if (!alone && !sharedRounds.has(id)) continue;
          const cell = alone ? h ?? t : h;
          if (cell) out.set(name, cell);
          else out.delete(name);
        }
      }
      const players = new Set(playing(out));
      for (const [name, piece] of out) if (name.startsWith('scores|') && !players.has(piece[0].row.player_id as string)) out.delete(name);
      return out;
    },
    (id, was, is, side) => changed(was, is) || changedMarks(side).some((mark) => mark.round_id === id),
  );

  // The outings. One that's kept needs the rest of its day to settle.
  const outings: [Units, Units, Units] = [outingsIn(base), outingsIn(mine), outingsIn(theirs)];
  const keptOutings = settleUnits(
    outings,
    (_id, was, here, there) => settleAll(was, here, there),
    (id, was, is) => changed(was, is) || [...keptRounds.values()].some((round) => roundRow(round).outing_id === id),
  );
  for (const side of [1, 2] as const) {
    for (const [id, round] of rounds[side]) {
      const day = roundRow(round).outing_id as string | null;
      const deletedOnce = day !== null && keptOutings.has(day) && outings[side].has(day) && !outings[side === 1 ? 2 : 1].has(day);
      if (deletedOnce && !keptRounds.has(id)) keptRounds.set(id, round);
    }
  }

  // The groups, then whoever a kept round or outing can't be shown without.
  const groups: [Units, Units, Units] = [groupsIn(base), groupsIn(mine), groupsIn(theirs)];
  const keptGroups = settleUnits(groups, (_id, was, here, there) => settleAll(was, here, there), (_id, was, is) => changed(was, is));
  const broughtBack = new Set<string>();
  const bringBack = (from: Units, groupId: string, players: string[]) => {
    const source = from.get(groupId);
    if (!source) return;
    const group = keptGroups.get(groupId) ?? new Map([['group', source.get('group')!]]);
    for (const playerId of players) {
      const name = nameOf('players', { id: playerId });
      if (!group.has(name) && source.has(name)) group.set(name, source.get(name)!);
    }
    keptGroups.set(groupId, group);
  };
  const days = [
    ...[...keptRounds].map(([id, round]) => ({ id, on: rounds, groupId: roundRow(round).group_id as string, players: playing(round) })),
    ...[...keptOutings].map(([id, outing]) => ({ id, on: outings, groupId: outingRow(outing).group_id as string, players: playersIn(outing.get('outing')!, 'outing_field') })),
  ];
  for (const { id, on, groupId, players } of days) {
    if (!keptGroups.has(groupId) || broughtBack.has(groupId)) {
      const from = [groups[1], groups[2], groups[0]].find((side) => side.has(groupId));
      if (!from) continue;
      broughtBack.add(groupId);
      bringBack(from, groupId, players);
      continue;
    }
    // A round nothing happened to stays as it was played without a removed player, as on one phone.
    for (const side of [1, 2] as const) {
      const [was, is] = [on[0].get(id), on[side].get(id)];
      if (is && (!was || changed(was, is))) bringBack(groups[side], groupId, players);
    }
  }

  const out = emptySnapshot();
  const put = (units: Iterable<Unit>) => {
    for (const unit of units) {
      const whole = new Map<string, Entry>();
      for (const { table, row } of [...unit.values()].flat()) {
        const name = nameOf(table, row);
        whole.set(name, { table, row: { ...whole.get(name)?.row, ...row } });
      }
      for (const { table, row } of whole.values()) rowsOf(out, table).push(row);
    }
  };
  put(keptRounds.values());
  put(keptOutings.values());
  for (const [id, group] of keptGroups) {
    const inOrder = (side: Snapshot) => side.players.filter((p) => p.group_id === id).sort((a, b) => a.sort_order - b.sort_order).map((p) => nameOf('players', { id: p.id }));
    const players = inTurn([...group.keys()].filter((name) => name !== 'group'), inOrder(mine), inOrder(theirs)).map((name) => group.get(name)![0].row);
    const row = group.get('group')![0].row;
    const you = players.some((player) => player.id === row.you_id) ? row.you_id : players[0]?.id ?? null;
    rowsOf(out, 'groups').push({ ...row, you_id: you });
    players.forEach((player, index) => rowsOf(out, 'players').push({ ...player, sort_order: index }));
  }

  // What stands on its own: a note, a club, the usual score, a mark.
  const loose = (table: Table): Unit => {
    const named = (side: Snapshot): Unit => new Map(rowsOf(side, table).map((row) => [nameOf(table, row), [{ table, row }]]));
    return settleAll(named(base), named(mine), named(theirs));
  };
  put([loose('course_hole_notes'), loose('bag_settings')]);

  // A round's marks go with it. A mark on a round this account doesn't own says nothing about the round.
  const known = new Set(rounds.flatMap((side) => [...side.keys()]));
  const marks = [...loose('marks').values()].flat().filter(({ row }) => !known.has(row.round_id as string) || keptRounds.has(row.round_id as string));
  marks.forEach(({ row }) => rowsOf(out, 'marks').push(row));

  // A club comes back for a shot tracked with it since.
  const clubs = loose('clubs');
  for (const side of [mine, theirs]) {
    const hitSince = new Set(changedMarks(side).map((mark) => mark.club_id));
    for (const club of side.clubs) if (hitSince.has(club.id)) clubs.set(nameOf('clubs', { ...club }), clubs.get(nameOf('clubs', { ...club })) ?? [{ table: 'clubs', row: { ...club } }]);
  }
  const bag = (side: Snapshot) => [...side.clubs].sort((a, b) => a.position - b.position).map((club) => nameOf('clubs', { ...club }));
  inTurn([...clubs.keys()], bag(mine), bag(theirs)).forEach((name, position) => rowsOf(out, 'clubs').push({ ...clubs.get(name)![0].row, position }));

  // The courses. The newest version wins whole. One this phone doesn't hold stays in the library, and
  // comes here only if something here is on it.
  const [wasCourses, myCourses, theirCourses] = [coursesIn(base), coursesIn(mine), coursesIn(theirs)];
  const used = new Set(coursesUsed(out));
  for (const id of new Set([...myCourses.keys(), ...theirCourses.keys()])) {
    const [h, t] = [myCourses.get(id), theirCourses.get(id)];
    if (h && t) put([versionOf(h) === versionOf(t) ? settleAll(wasCourses.get(id), h, t) : versionOf(h) > versionOf(t) ? h : t]);
    else if (h || used.has(id) || (everyCourse && !wasCourses.has(id))) put([(h ?? t)!]);
  }

  // Cells typed on someone else's card: the round isn't among this account's, and the shared cards' rules settle them.
  for (const table of ['scores', 'junk'] as const) {
    for (const row of rowsOf(mine, table)) if (!rounds[1].has(row.round_id as string)) rowsOf(out, table).push(row);
  }
  return out;
}

/** `names` in this phone's order, with the ones only the other side has put after whoever they follow there. */
function inTurn(names: string[], mine: string[], theirs: string[]): string[] {
  const wanted = new Set(names);
  const out = mine.filter((name) => wanted.has(name));
  let at = 0;
  for (const name of theirs) {
    if (!wanted.has(name)) continue;
    const held = out.indexOf(name);
    if (held < 0) out.splice(at, 0, name);
    at = (held < 0 ? at : held) + 1;
  }
  return [...out, ...names.filter((name) => !out.includes(name))];
}

// ─── Back onto the phone ────────────────────────────────────────────────────

/** What a document holds that no row does, from the copy the phone has or is being given. */
type Blend<T> = (next: T, had: T | undefined) => T;

const blendCourse: Blend<Course> = (next, had) => {
  if (!had) return next;
  const notes = [...next.notes, ...had.notes.filter((note) => !isOwnNote(note))].sort(
    (a, b) => a.number - b.number || Number(!isOwnNote(a)) - Number(!isOwnNote(b)),
  );
  return { ...next, notes, ...(had.createdBy !== undefined ? { createdBy: had.createdBy } : {}) };
};

/** Its groups in the order the phone has them, which isn't kept in a row. */
const blendOuting: Blend<Outing> = (next, had) => {
  const held = (had?.roundIds ?? []).filter((id) => next.roundIds.includes(id));
  return { ...next, roundIds: [...held, ...next.roundIds.filter((id) => !held.includes(id))] };
};

/**
 * `held` as `rows` have it. A document whose rows are the same stays the very object it was,
 * and one that `toRows` leaves out, such as a detached day, isn't in question and stays.
 * `source` is where a document new to the phone comes from, for what its rows don't say.
 */
export function withRows(held: Documents, rows: Snapshot, source?: Documents): Documents {
  const before = fromRows(toRows(held));
  const after = fromRows(rows);
  const list = <T extends { id: string }>(of: (documents: Documents) => T[], blend: Blend<T>): T[] => {
    const was = new Map(of(before).map((item) => [item.id, item]));
    const next = new Map(of(after).map((item) => [item.id, item]));
    const had = new Set(of(held).map((item) => item.id));
    const from = new Map((source ? of(source) : []).map((item) => [item.id, item]));
    let same = true;
    const stays = of(held).flatMap((item) => {
      const [w, n] = [was.get(item.id), next.get(item.id)];
      if (!w || (n && canonical(w) === canonical(n))) return [item];
      same = false;
      return n ? [blend(n, item)] : [];
    });
    const comes = of(after).filter((item) => !had.has(item.id));
    return same && comes.length === 0 ? of(held) : [...stays, ...comes.map((item) => blend(item, from.get(item.id)))];
  };

  const inRows = new Set(before.marks.map((mark) => mark.id));
  const usualScore = after.usualScore;
  return {
    groups: list((d) => d.groups, (next, had) => (had?.phoneOnly ? { ...next, phoneOnly: true } : next)),
    courses: list((d) => d.courses, blendCourse),
    rounds: list((d) => d.rounds, (next, had) => (had?.organiser !== undefined ? { ...next, organiser: had.organiser } : next)),
    outings: list((d) => d.outings, blendOuting),
    clubs: canonical(before.clubs) === canonical(after.clubs) ? held.clubs : after.clubs,
    marks: canonical(before.marks) === canonical(after.marks) ? held.marks : [...held.marks.filter((mark) => !inRows.has(mark.id)), ...after.marks],
    ...(usualScore ? { usualScore } : {}),
  };
}

/**
 * `to`, which was worked out from `from`, with what the golfer has done since: they may be
 * scoring while first contact runs.
 */
export function carryingEdits(from: Documents, now: Documents, to: Documents): Documents {
  const fields = ['groups', 'courses', 'rounds', 'outings', 'clubs', 'marks', 'usualScore'] as const;
  if (fields.every((field) => from[field] === now[field])) return to;
  return withRows(now, mergeSynced({ record: toRows(from), mine: toRows(now), theirs: toRows(to), everyCourse: true }), to);
}
