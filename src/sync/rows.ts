/**
 * Domain objects to database rows, and back.
 *
 * The phone thinks in documents — a Round carries its scores, its junk and its
 * presses inside it. The database thinks in rows, one per thing that can
 * change independently, because that is what lets two phones edit one card
 * without overwriting each other.
 *
 * This module is the whole of the translation, and it is deliberately free of
 * React, of Supabase and of any network: it takes plain data and returns plain
 * data, so the mapping can be tested by round-tripping it rather than by
 * watching a database.
 *
 * Every cell of a scorecard gets a row, including the empty ones. An unplayed
 * hole is not the same as a hole scored zero, and writing the empty rows is
 * what preserves the shape of the card — how many holes it has — when it comes
 * back down.
 */
import { isOwnNote } from '../domain/course-map';
import { currentVersion } from '../domain/course-version';
import { houseRulesOrDefault } from '../domain/formats';
import {
  FIELD_GAME_KEYS,
  GAME_KEYS,
  type Club,
  type Course,
  type UsualScore,
  type FieldGameConfig,
  type FieldGameKey,
  type FeatureKind,
  type FeatureSource,
  type GreenSource,
  type LatLng,
  type Mark,
  type GameOptions,
  type GamesConfig,
  type Group,
  type Outing,
  type Round,
  type MaxScoreRule,
  type StrokesMode,
  type RoundEntry,
  type RoundStatus,
  type Tee,
  type TeeFormat,
  type UnclaimedRule,
} from '../domain/types';

// ─── Row shapes, mirroring supabase/migrations ──────────────────────────────

export interface GroupRow {
  id: string;
  name: string;
  you_id: string | null;
  default_course_id: string | null;
  /** Absent on a server that predates the max-score migration; read as 'off'. */
  max_score?: MaxScoreRule;
  /** Absent on a server that predates the handicaps migration; read as off the low man at 100%. */
  strokes?: StrokesMode;
  allowance?: number;
  subtitle: string;
  created_at: number;
}

export interface PlayerRow {
  id: string;
  group_id: string;
  name: string;
  initials: string;
  color: string;
  /** Absent on a server that predates the handicaps migration; read as no index. */
  handicap_index?: number | null;
  handicap_updated_at?: number | null;
  sort_order: number;
}

export interface CourseRow {
  id: string;
  name: string;
  created_at: number;
  /** Where the course is: both or neither. */
  lat: number | null;
  lng: number | null;
  /** The course version it is on now (#377). Absent on a server that predates versions; read as 1. */
  version?: number;
  /** Who created it, on a row read from the server (#381). The phone never sends one: a push sets it. */
  owner_id?: string | null;
}

export interface TeeRow {
  id: string;
  course_id: string;
  name: string;
  slope: number | null;
  rating: number | null;
  sort_order: number;
}

/** A hole as one tee plays it. course_id rides along so outing guests can read the card. */
export interface TeeHoleRow {
  tee_id: string;
  course_id: string;
  number: number;
  par: number;
  stroke_index: number;
  yards: number;
}

/** Where one hole's green is. Per course, not per tee: every tee plays to the same green. */
export interface CourseGreenRow {
  course_id: string;
  number: number;
  middle_lat: number;
  middle_lng: number;
  front_lat: number | null;
  front_lng: number | null;
  back_lat: number | null;
  back_lng: number | null;
  source: GreenSource;
}

/**
 * One thing on a course's map (#125): a bunker, some water, the course's edge.
 * Its outline is one jsonb column, as `[lat, lng]` pairs: it is only ever read
 * and written whole, and a column per point would be a row per point.
 */
export interface CourseFeatureRow {
  course_id: string;
  id: string;
  kind: FeatureKind;
  hole: number | null;
  points: [number, number][];
  /** The holes an out-of-bounds line is limited to; null for every hole. */
  holes: number[] | null;
  source: FeatureSource;
}

/**
 * A golfer's note on one hole (#136), keyed by course and account (#380). The phone's own
 * rows leave the account off; a row the shared pull reads, an organiser's, carries it.
 */
export interface CourseHoleNoteRow {
  course_id: string;
  owner_id?: string;
  number: number;
  text: string;
}

/** A course's tees as they stood at one earlier version (#377), in one jsonb column: only ever read whole. */
export interface CourseVersionRow {
  course_id: string;
  version: number;
  tees: Tee[];
}

/** One club in the bag (#125). The bag's order is the clubs' `position`, longest first. */
export interface ClubRow {
  id: string;
  name: string;
  carry_yards: number | null;
  position: number;
}

/**
 * The bag's settings (#146), one row an account: for now, how its owner
 * usually scores. Keyed by its owner on the server; `id` is always 'bag', so
 * the phone, which holds no owner, can name the row.
 */
export interface BagSettingsRow {
  id: 'bag';
  usual_score: UsualScore;
}

/**
 * Where the bag's owner marked their ball (#295, #296): theirs alone, like the
 * bag. `round_id` isn't a foreign key: a guest's mark sits on the organiser's
 * round, and stays the guest's.
 */
export interface MarkRow {
  id: string;
  round_id: string;
  hole: number;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  marked_at: number;
  kind: Mark['kind'];
  club_id: string | null;
}

export interface RoundRow {
  id: string;
  group_id: string;
  course_id: string;
  outing_id: string | null;
  name: string;
  tee_time: string | null;
  status: RoundStatus;
  /** Absent on a server that predates the card-entry migration; read as 'live'. */
  entry?: RoundEntry;
  /** The round's tee. Null means the course's first. */
  tee_id: string | null;
  /** The course version it was started on (#377). Null on a round saved before versions. */
  course_version?: number | null;
  started_at: number;
  completed_at: number | null;
  /** Whose it is, on a row read from the server (#379): its organiser. The phone never sends one: a push sets it. */
  owner_id?: string | null;
}

export interface RoundPlayerRow {
  round_id: string;
  player_id: string;
  tee_order: number;
  pops: number;
  /** Set only when the player's tee differs from the round's. */
  tee_id: string | null;
  /** The tee their pops were last worked out from. Absent before the handicaps migration. */
  handicap_tee_id?: string | null;
}

export interface ScoreRow {
  round_id: string;
  player_id: string;
  hole: number;
  strokes: number | null;
  /** Absent on a server that predates the max-score migration. */
  picked_up?: boolean;
}

export interface JunkRow {
  round_id: string;
  hole: number;
  player_id: string;
  kind: string;
}

export interface PressRow {
  id: string;
  round_id: string;
  by_player: string;
  against_player: string;
  start_hole: number;
  end_hole: number;
  stake: number;
}

export interface WolfPickRow {
  round_id: string;
  hole: number;
  wolf: string;
  partner: string | null;
}

export interface RoundGameRow {
  round_id: string;
  key: string;
  enabled: boolean;
  stake: number;
}

export interface RoundOptionsRow {
  round_id: string;
  /** Absent on a server that predates the max-score migration; read as 'off'. */
  max_score?: MaxScoreRule;
  /** Absent on a server that predates the handicaps migration; read as off the low man at 100%. */
  strokes?: StrokesMode;
  allowance?: number;
  wolf_lone_multiplier: number;
  vegas_flip_on_birdie: boolean;
  stableford_eagle_or_better: number;
  stableford_birdie: number;
  stableford_par: number;
  stableford_bogey: number;
  stableford_worse: number;
}

export interface SideRow {
  round_id: string;
  slot: number;
  player_a: string;
  player_b: string;
}

export interface OutingRow {
  id: string;
  group_id: string;
  course_id: string;
  name: string;
  date: number;
  tee_format: TeeFormat;
  /** Absent on a server that predates the max-score migration; read as 'off'. */
  max_score?: MaxScoreRule;
  /** Absent on a server that predates the handicaps migration; read as off the low man at 100%. */
  strokes?: StrokesMode;
  allowance?: number;
  status: RoundStatus;
  started_at: number;
  completed_at: number | null;
}

export interface OutingFieldRow {
  outing_id: string;
  player_id: string;
  sort_order: number;
}

export interface OutingFieldGameRow {
  outing_id: string;
  key: string;
  enabled: boolean;
  buy_in: number;
  use_net: boolean;
  carry: boolean;
  unclaimed: UnclaimedRule;
}

export interface OutingFieldEntrantRow {
  outing_id: string;
  key: string;
  player_id: string;
}

/** Everything one account owns, as rows. The unit the sync layer moves. */
export interface Snapshot {
  groups: GroupRow[];
  players: PlayerRow[];
  courses: CourseRow[];
  tees: TeeRow[];
  tee_holes: TeeHoleRow[];
  course_greens: CourseGreenRow[];
  course_features: CourseFeatureRow[];
  course_hole_notes: CourseHoleNoteRow[];
  course_versions: CourseVersionRow[];
  rounds: RoundRow[];
  round_players: RoundPlayerRow[];
  scores: ScoreRow[];
  junk: JunkRow[];
  presses: PressRow[];
  wolf_picks: WolfPickRow[];
  round_games: RoundGameRow[];
  round_options: RoundOptionsRow[];
  round_teams: SideRow[];
  round_pairings: SideRow[];
  outings: OutingRow[];
  outing_field: OutingFieldRow[];
  outing_field_games: OutingFieldGameRow[];
  outing_field_entrants: OutingFieldEntrantRow[];
  clubs: ClubRow[];
  bag_settings: BagSettingsRow[];
  marks: MarkRow[];
}

/** The document-shaped data the app actually holds. */
export interface Documents {
  groups: Group[];
  courses: Course[];
  rounds: Round[];
  outings: Outing[];
  clubs: Club[];
  marks: Mark[];
  /** Set once the bag's owner has said how they usually score. */
  usualScore?: UsualScore;
}

export const TABLES: (keyof Snapshot)[] = [
  // Parents first: a child row cannot be inserted before the row it references.
  'groups',
  'players',
  'courses',
  'tees',
  'tee_holes',
  'course_greens',
  'course_features',
  'course_hole_notes',
  'course_versions',
  'outings',
  'outing_field',
  'outing_field_games',
  'outing_field_entrants',
  'rounds',
  'round_players',
  'scores',
  'junk',
  'presses',
  'wolf_picks',
  'round_games',
  'round_options',
  'round_teams',
  'round_pairings',
  // A mark names its round and club by id, with no foreign key to either.
  'clubs',
  'bag_settings',
  'marks',
];

/**
 * The cells of shared cards as this phone last took them from the server, so first
 * contact can tell what it changed from what it hasn't seen.
 *
 * Saved in one blob with the documents, so it's kept small: as rows, a season's worth
 * would be over a megabyte. A blank box has no entry, since it reads the same as one
 * this phone never saw.
 */
export interface SeenCells {
  /** By round, player and hole. */
  scores: Record<string, Record<string, Record<number, CellValue>>>;
  /** By round, as `junkKey` writes them. */
  junk: Record<string, string[]>;
}

/** What's in a box: the strokes, 'p' for a pick-up, or null for a blank. */
type CellValue = number | 'p' | null;

export function cellValue(cell: ScoreRow): CellValue {
  return cell.picked_up ? 'p' : cell.strokes;
}

function junkKey(row: JunkRow): string {
  return `${row.hole}:${row.player_id}:${row.kind}`;
}

export function seenIn(shared: Snapshot): SeenCells {
  const seen: SeenCells = { scores: {}, junk: {} };
  for (const cell of shared.scores) {
    const value = cellValue(cell);
    if (value === null) continue;
    const players = (seen.scores[cell.round_id] ??= {});
    (players[cell.player_id] ??= {})[cell.hole] = value;
  }
  for (const row of shared.junk) (seen.junk[row.round_id] ??= []).push(junkKey(row));
  return seen;
}

export function seenValue(seen: SeenCells | null, cell: ScoreRow): CellValue {
  return seen?.scores[cell.round_id]?.[cell.player_id]?.[cell.hole] ?? null;
}

export function sawJunk(seen: SeenCells | null, row: JunkRow): boolean {
  return seen?.junk[row.round_id]?.includes(junkKey(row)) ?? false;
}

export function emptySnapshot(): Snapshot {
  return {
    groups: [],
    players: [],
    courses: [],
    tees: [],
    tee_holes: [],
    course_greens: [],
    course_features: [],
    course_hole_notes: [],
    course_versions: [],
    rounds: [],
    round_players: [],
    scores: [],
    junk: [],
    presses: [],
    wolf_picks: [],
    round_games: [],
    round_options: [],
    round_teams: [],
    round_pairings: [],
    outings: [],
    outing_field: [],
    outing_field_games: [],
    outing_field_entrants: [],
    clubs: [],
    bag_settings: [],
    marks: [],
  };
}

/**
 * Every course these snapshots hold or point at: their courses, and the course
 * of each round, outing, group and hole note. What the shared pull fetches from the
 * course library, so a round or a note on a course someone else created always has
 * its course. A note whose course never came would be gone with the next push (#525).
 */
export function coursesUsed(...snapshots: Snapshot[]): string[] {
  const ids = new Set<string>();
  for (const snapshot of snapshots) {
    for (const course of snapshot.courses) ids.add(course.id);
    for (const on of [...snapshot.rounds, ...snapshot.outings, ...snapshot.course_hole_notes]) ids.add(on.course_id);
    for (const group of snapshot.groups) if (group.default_course_id) ids.add(group.default_course_id);
  }
  return [...ids];
}

// ─── Down: documents to rows ────────────────────────────────────────────────

export function toRows(documents: Documents): Snapshot {
  const out = emptySnapshot();

  // What `move-notices` marked stays on the phone: a detached day, and a moved
  // group unless a round or outing still syncing uses it. A course never moves:
  // it stays in the course library for everyone (#378).
  // So does a course the admin deleted while a round here was on it, with what's on it (#382).
  const removed = new Set(documents.courses.filter((course) => course.removed).map((course) => course.id));
  const outings = documents.outings.filter((outing) => !outing.detached && !removed.has(outing.courseId));
  const detached = new Set(documents.outings.filter((outing) => outing.detached).map((outing) => outing.id));
  const rounds = documents.rounds.filter(
    (round) => (round.outingId === null || !detached.has(round.outingId)) && !removed.has(round.courseId),
  );
  const usedGroups = new Set([...rounds, ...outings].map((day) => day.groupId));
  const groups = documents.groups.filter((group) => !group.phoneOnly || usedGroups.has(group.id));

  for (const group of groups) {
    out.groups.push({
      id: group.id,
      name: group.name,
      you_id: group.youId,
      default_course_id: group.defaultCourseId,
      max_score: group.maxScore,
      strokes: group.strokes,
      allowance: group.allowance,
      subtitle: group.subtitle,
      created_at: group.createdAt,
    });
    group.players.forEach((player, index) => {
      out.players.push({
        id: player.id,
        group_id: group.id,
        name: player.name,
        initials: player.initials,
        color: player.color,
        handicap_index: player.handicapIndex,
        handicap_updated_at: player.handicapUpdatedAt,
        sort_order: index,
      });
    });
  }

  for (const course of documents.courses.filter((c) => !removed.has(c.id))) {
    out.courses.push({
      id: course.id,
      name: course.name,
      created_at: course.createdAt,
      lat: course.location?.lat ?? null,
      lng: course.location?.lng ?? null,
      version: currentVersion(course),
    });
    for (const archived of course.versions ?? []) {
      out.course_versions.push({ course_id: course.id, version: archived.version, tees: archived.tees });
    }
    course.tees.forEach((tee, index) => {
      out.tees.push({
        id: tee.id,
        course_id: course.id,
        name: tee.name,
        slope: tee.slope,
        rating: tee.rating,
        sort_order: index,
      });
      for (const hole of tee.holes) {
        out.tee_holes.push({
          tee_id: tee.id,
          course_id: course.id,
          number: hole.number,
          par: hole.par,
          stroke_index: hole.strokeIndex,
          yards: hole.yards,
        });
      }
    });
    for (const green of course.greens) {
      out.course_greens.push({
        course_id: course.id,
        number: green.number,
        middle_lat: green.middle.lat,
        middle_lng: green.middle.lng,
        front_lat: green.front?.lat ?? null,
        front_lng: green.front?.lng ?? null,
        back_lat: green.back?.lat ?? null,
        back_lng: green.back?.lng ?? null,
        source: green.source,
      });
    }
    for (const feature of course.features) {
      out.course_features.push({
        course_id: course.id,
        id: feature.id,
        kind: feature.kind,
        hole: feature.hole,
        points: feature.points.map(({ lat, lng }) => [lat, lng]),
        holes: feature.holes?.length ? feature.holes : null,
        source: feature.source,
      });
    }
    // Only this account's: an organiser's note is theirs to write (#380).
    for (const note of course.notes) {
      if (isOwnNote(note)) out.course_hole_notes.push({ course_id: course.id, number: note.number, text: note.text });
    }
  }

  for (const round of rounds) {
    out.rounds.push({
      id: round.id,
      group_id: round.groupId,
      course_id: round.courseId,
      outing_id: round.outingId,
      name: round.name,
      tee_time: round.teeTime,
      status: round.status,
      entry: round.entry,
      tee_id: round.teeId,
      course_version: round.courseVersion ?? null,
      started_at: round.startedAt,
      completed_at: round.completedAt,
    });

    round.playerIds.forEach((playerId, index) => {
      out.round_players.push({
        round_id: round.id,
        player_id: playerId,
        tee_order: index,
        pops: round.pops[playerId] ?? 0,
        tee_id: round.playerTees[playerId] ?? null,
        handicap_tee_id: round.handicapTees[playerId] ?? null,
      });
      const card = round.scores[playerId] ?? [];
      card.forEach((strokes, hole) => {
        out.scores.push({
          round_id: round.id,
          player_id: playerId,
          hole,
          strokes,
          picked_up: round.pickups[`${hole}:${playerId}`] === true,
        });
      });
    });

    for (const key of Object.keys(round.junk)) {
      // `${holeIndex}:${playerId}:${kind}`, and a player id may itself contain
      // a colon, so the ends are taken first and the middle is whatever is left.
      const first = key.indexOf(':');
      const last = key.lastIndexOf(':');
      if (first < 1 || last <= first) continue;
      out.junk.push({
        round_id: round.id,
        hole: Number(key.slice(0, first)),
        player_id: key.slice(first + 1, last),
        kind: key.slice(last + 1),
      });
    }

    for (const press of round.presses) {
      out.presses.push({
        id: press.id,
        round_id: round.id,
        by_player: press.by,
        against_player: press.against,
        start_hole: press.startHole,
        end_hole: press.endHole,
        stake: press.stake,
      });
    }

    for (const pick of round.wolfPicks) {
      out.wolf_picks.push({
        round_id: round.id,
        hole: pick.hole,
        wolf: pick.wolf,
        partner: pick.partner,
      });
    }

    for (const key of GAME_KEYS) {
      const game = round.games[key];
      out.round_games.push({
        round_id: round.id,
        key,
        enabled: game.on,
        stake: game.stake,
      });
    }

    const options = round.options;
    out.round_options.push({
      round_id: round.id,
      max_score: options.maxScore,
      strokes: options.strokes,
      allowance: options.allowance,
      wolf_lone_multiplier: options.wolfLoneMultiplier,
      vegas_flip_on_birdie: options.vegasFlipOnBirdie,
      stableford_eagle_or_better: options.stablefordPoints.eagleOrBetter,
      stableford_birdie: options.stablefordPoints.birdie,
      stableford_par: options.stablefordPoints.par,
      stableford_bogey: options.stablefordPoints.bogey,
      stableford_worse: options.stablefordPoints.worse,
    });

    options.teams.forEach(([a, b], slot) => {
      out.round_teams.push({ round_id: round.id, slot, player_a: a, player_b: b });
    });
    options.matchPairings.forEach(([a, b], slot) => {
      out.round_pairings.push({ round_id: round.id, slot, player_a: a, player_b: b });
    });
  }

  for (const outing of outings) {
    out.outings.push({
      id: outing.id,
      group_id: outing.groupId,
      course_id: outing.courseId,
      name: outing.name,
      date: outing.date,
      tee_format: outing.teeFormat,
      max_score: outing.maxScore,
      strokes: outing.strokes,
      allowance: outing.allowance,
      status: outing.status,
      started_at: outing.startedAt,
      completed_at: outing.completedAt,
    });
    outing.field.forEach((playerId, index) => {
      out.outing_field.push({ outing_id: outing.id, player_id: playerId, sort_order: index });
    });
    for (const key of FIELD_GAME_KEYS) {
      const game = outing.fieldGames[key];
      out.outing_field_games.push({
        outing_id: outing.id,
        key,
        enabled: game.on,
        buy_in: game.buyIn,
        use_net: game.useNet,
        carry: game.carry,
        unclaimed: game.unclaimed,
      });
      for (const playerId of game.entrants) {
        out.outing_field_entrants.push({ outing_id: outing.id, key, player_id: playerId });
      }
    }
  }

  documents.clubs.forEach((club, position) => {
    out.clubs.push({ id: club.id, name: club.name, carry_yards: club.carry, position });
  });
  if (documents.usualScore) out.bag_settings.push({ id: 'bag', usual_score: documents.usualScore });

  // A detached day's marks stay on the phone with it. Every other mark goes,
  // even one whose round this phone doesn't hold yet: a shared day's rounds
  // arrive after the marks a fresh install takes.
  const synced = new Set(rounds.map((round) => round.id));
  const leftOut = new Set(documents.rounds.filter((round) => !synced.has(round.id)).map((round) => round.id));
  for (const mark of documents.marks) {
    if (leftOut.has(mark.roundId)) continue;
    out.marks.push({
      id: mark.id,
      round_id: mark.roundId,
      hole: mark.hole,
      lat: mark.position.lat,
      lng: mark.position.lng,
      accuracy_m: mark.accuracy,
      marked_at: mark.at,
      kind: mark.kind,
      club_id: mark.clubId,
    });
  }

  return out;
}

// ─── Up: rows to documents ──────────────────────────────────────────────────

function groupBy<T, K extends string>(rows: T[], key: (row: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}

const byOrder = <T extends { sort_order: number }>(a: T, b: T) => a.sort_order - b.sort_order;
const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A course's tees in order, each with its card. A course always has one: an empty Default if the server has none. */
function courseTees(courseId: string, rows: TeeRow[], holesByTee: Map<string, TeeHoleRow[]>): Tee[] {
  if (rows.length === 0) {
    return [{ id: `${courseId}_default`, name: 'Default', slope: null, rating: null, holes: [] }];
  }
  return rows
    .slice()
    .sort(byOrder)
    .map((tee) => ({
      id: tee.id,
      name: tee.name,
      slope: tee.slope,
      rating: tee.rating,
      holes: (holesByTee.get(tee.id) ?? [])
        .slice()
        .sort((x, y) => x.number - y.number)
        .map((h) => ({ number: h.number, par: h.par, strokeIndex: h.stroke_index, yards: h.yards })),
    }));
}

/** A point from two nullable columns: both or neither. */
function point(lat: number | null, lng: number | null): LatLng | null {
  return lat == null || lng == null ? null : { lat, lng };
}

/** A course's location, left off when it has none, as the phone keeps it. Older rows have no columns for it. */
function locationOf(row: CourseRow): Pick<Course, 'location'> {
  const location = point(row.lat ?? null, row.lng ?? null);
  return location ? { location } : {};
}

/**
 * A course's version and its archive, left off on a course still on its first with
 * nothing archived, as the phone keeps one (#377). Archived versions in order.
 */
function versionsOf(row: CourseRow, archived: CourseVersionRow[]): Pick<Course, 'version' | 'versions'> {
  const version = row.version ?? 1;
  const versions = archived
    .slice()
    .sort((a, b) => a.version - b.version)
    .map((v) => ({ version: v.version, tees: v.tees }));
  return { ...(version > 1 ? { version } : {}), ...(versions.length > 0 ? { versions } : {}) };
}

export function fromRows(snapshot: Snapshot): Documents {
  const playersByGroup = groupBy(snapshot.players, (r) => r.group_id);
  const teesByCourse = groupBy(snapshot.tees, (r) => r.course_id);
  const holesByTee = groupBy(snapshot.tee_holes, (r) => r.tee_id);
  const greensByCourse = groupBy(snapshot.course_greens, (r) => r.course_id);
  const featuresByCourse = groupBy(snapshot.course_features, (r) => r.course_id);
  const notesByCourse = groupBy(snapshot.course_hole_notes, (r) => r.course_id);
  const versionsByCourse = groupBy(snapshot.course_versions ?? [], (r) => r.course_id);
  const roundPlayers = groupBy(snapshot.round_players, (r) => r.round_id);
  const scores = groupBy(snapshot.scores, (r) => r.round_id);
  const junk = groupBy(snapshot.junk, (r) => r.round_id);
  const presses = groupBy(snapshot.presses, (r) => r.round_id);
  const picks = groupBy(snapshot.wolf_picks, (r) => r.round_id);
  const games = groupBy(snapshot.round_games, (r) => r.round_id);
  const teams = groupBy(snapshot.round_teams, (r) => r.round_id);
  const pairings = groupBy(snapshot.round_pairings, (r) => r.round_id);
  const optionsByRound = new Map(snapshot.round_options.map((r) => [r.round_id, r]));
  const field = groupBy(snapshot.outing_field, (r) => r.outing_id);
  const fieldGames = groupBy(snapshot.outing_field_games, (r) => r.outing_id);
  const entrants = groupBy(snapshot.outing_field_entrants, (r) => r.outing_id);

  const groups: Group[] = snapshot.groups.map((row) => ({
    id: row.id,
    name: row.name,
    players: (playersByGroup.get(row.id) ?? []).slice().sort(byOrder).map((p) => ({
      id: p.id,
      name: p.name,
      initials: p.initials,
      color: p.color,
      handicapIndex: p.handicap_index ?? null,
      handicapUpdatedAt: p.handicap_updated_at ?? null,
    })),
    youId: row.you_id,
    defaultCourseId: row.default_course_id,
    ...houseRulesOrDefault({ maxScore: row.max_score, strokes: row.strokes, allowance: row.allowance }),
    subtitle: row.subtitle,
    createdAt: row.created_at,
  }));

  const courses: Course[] = snapshot.courses.map((row) => ({
    id: row.id,
    name: row.name,
    tees: courseTees(row.id, teesByCourse.get(row.id) ?? [], holesByTee),
    greens: (greensByCourse.get(row.id) ?? [])
      .slice()
      .sort((a, b) => a.number - b.number)
      .map((g) => ({
        number: g.number,
        middle: { lat: g.middle_lat, lng: g.middle_lng },
        front: point(g.front_lat, g.front_lng),
        back: point(g.back_lat, g.back_lng),
        source: g.source,
      })),
    // In id order, so a course reads back the same whichever order the server sent it.
    features: (featuresByCourse.get(row.id) ?? [])
      .slice()
      .sort(byId)
      .map((f) => ({
        id: f.id,
        kind: f.kind,
        hole: f.hole,
        points: f.points.map(([lat, lng]) => ({ lat, lng })),
        ...(f.holes?.length ? { holes: f.holes } : {}),
        source: f.source,
      })),
    // In hole order, this account's before an organiser's on the same hole.
    notes: (notesByCourse.get(row.id) ?? [])
      .slice()
      .sort((a, b) => a.number - b.number || Number(a.owner_id !== undefined) - Number(b.owner_id !== undefined))
      .map((n) => ({ number: n.number, text: n.text, ...(n.owner_id !== undefined ? { by: n.owner_id } : {}) })),
    createdAt: row.created_at,
    ...locationOf(row),
    ...versionsOf(row, versionsByCourse.get(row.id) ?? []),
    ...(row.owner_id !== undefined ? { createdBy: row.owner_id } : {}),
  }));

  const rounds: Round[] = snapshot.rounds.map((row) => {
    const entries = (roundPlayers.get(row.id) ?? []).slice().sort((a, b) => a.tee_order - b.tee_order);
    const playerIds = entries.map((e) => e.player_id);

    const pops: Record<string, number> = {};
    const playerTees: Record<string, string> = {};
    const handicapTees: Record<string, string> = {};
    for (const entry of entries) {
      pops[entry.player_id] = entry.pops;
      if (entry.tee_id) playerTees[entry.player_id] = entry.tee_id;
      if (entry.handicap_tee_id) handicapTees[entry.player_id] = entry.handicap_tee_id;
    }

    // Rebuild each card at the length the rows imply, so an all-empty card
    // still comes back eighteen boxes wide rather than as an empty array.
    const card: Record<string, (number | null)[]> = {};
    const pickups: Record<string, true> = {};
    for (const playerId of playerIds) card[playerId] = [];
    for (const score of scores.get(row.id) ?? []) {
      const list = (card[score.player_id] ??= []);
      while (list.length <= score.hole) list.push(null);
      list[score.hole] = score.strokes;
      if (score.picked_up) pickups[`${score.hole}:${score.player_id}`] = true;
    }

    const junkMap: Record<string, true> = {};
    for (const j of junk.get(row.id) ?? []) {
      junkMap[`${j.hole}:${j.player_id}:${j.kind}`] = true;
    }

    const gameRows = new Map((games.get(row.id) ?? []).map((g) => [g.key, g]));
    const gamesConfig = Object.fromEntries(
      GAME_KEYS.map((key) => {
        const g = gameRows.get(key);
        return [key, { on: g?.enabled ?? false, stake: g?.stake ?? 0 }];
      }),
    ) as unknown as GamesConfig;

    const opt = optionsByRound.get(row.id);
    const options: GameOptions = {
      ...houseRulesOrDefault({ maxScore: opt?.max_score, strokes: opt?.strokes, allowance: opt?.allowance }),
      teams: (teams.get(row.id) ?? [])
        .slice()
        .sort((a, b) => a.slot - b.slot)
        .map((t) => [t.player_a, t.player_b] as [string, string]),
      matchPairings: (pairings.get(row.id) ?? [])
        .slice()
        .sort((a, b) => a.slot - b.slot)
        .map((t) => [t.player_a, t.player_b] as [string, string]),
      wolfLoneMultiplier: opt?.wolf_lone_multiplier ?? 1,
      vegasFlipOnBirdie: opt?.vegas_flip_on_birdie ?? true,
      stablefordPoints: {
        eagleOrBetter: opt?.stableford_eagle_or_better ?? 4,
        birdie: opt?.stableford_birdie ?? 3,
        par: opt?.stableford_par ?? 2,
        bogey: opt?.stableford_bogey ?? 1,
        worse: opt?.stableford_worse ?? 0,
      },
    };

    return {
      id: row.id,
      groupId: row.group_id,
      courseId: row.course_id,
      outingId: row.outing_id,
      name: row.name,
      teeTime: row.tee_time,
      playerIds,
      pops,
      handicapTees,
      scores: card,
      junk: junkMap,
      pickups,
      presses: (presses.get(row.id) ?? []).map((p) => ({
        id: p.id,
        by: p.by_player,
        against: p.against_player,
        startHole: p.start_hole,
        endHole: p.end_hole,
        stake: p.stake,
      })),
      wolfPicks: (picks.get(row.id) ?? [])
        .slice()
        .sort((a, b) => a.hole - b.hole)
        .map((p) => ({ hole: p.hole, wolf: p.wolf, partner: p.partner })),
      games: gamesConfig,
      options,
      status: row.status,
      entry: row.entry ?? 'live',
      teeId: row.tee_id ?? null,
      ...(row.course_version != null ? { courseVersion: row.course_version } : {}),
      ...(row.owner_id !== undefined ? { organiser: row.owner_id } : {}),
      playerTees,
      startedAt: row.started_at,
      completedAt: row.completed_at,
    };
  });

  const outings: Outing[] = snapshot.outings.map((row) => {
    const gameRows = new Map((fieldGames.get(row.id) ?? []).map((g) => [g.key, g]));
    const entrantRows = groupBy(entrants.get(row.id) ?? [], (r) => r.key);
    const config = (key: FieldGameKey): FieldGameConfig => {
      const g = gameRows.get(key);
      return {
        on: g?.enabled ?? false,
        buyIn: g?.buy_in ?? 0,
        entrants: (entrantRows.get(key) ?? []).map((e) => e.player_id),
        useNet: g?.use_net ?? key === 'fieldSkins',
        carry: g?.carry ?? true,
        unclaimed: g?.unclaimed ?? 'splitAmongWinners',
      };
    };
    return {
      id: row.id,
      groupId: row.group_id,
      courseId: row.course_id,
      name: row.name,
      date: row.date,
      teeFormat: row.tee_format,
      ...houseRulesOrDefault({ maxScore: row.max_score, strokes: row.strokes, allowance: row.allowance }),
      field: (field.get(row.id) ?? []).slice().sort(byOrder).map((f) => f.player_id),
      fieldGames: { fieldSkins: config('fieldSkins'), scats: config('scats') },
      roundIds: [],
      status: row.status,
      startedAt: row.started_at,
      completedAt: row.completed_at,
    };
  });

  // An outing's groups are the rounds that point at it, in tee order. Derived
  // rather than stored, so the two can never disagree about who is out.
  const orderOf = new Map(rounds.map((round, index) => [round.id, index]));
  for (const outing of outings) {
    outing.roundIds = rounds
      .filter((round) => round.outingId === outing.id)
      .sort((a, b) => (orderOf.get(a.id) ?? 0) - (orderOf.get(b.id) ?? 0))
      .map((round) => round.id);
  }

  const clubs: Club[] = snapshot.clubs
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((row) => ({ id: row.id, name: row.name, carry: row.carry_yards }));

  // In the order they were made, which is the order shots pair up in.
  const marks: Mark[] = snapshot.marks
    .slice()
    .sort((a, b) => a.marked_at - b.marked_at || byId(a, b))
    .map((row) => ({
      id: row.id,
      roundId: row.round_id,
      hole: row.hole,
      position: { lat: row.lat, lng: row.lng },
      accuracy: row.accuracy_m,
      at: row.marked_at,
      kind: row.kind,
      clubId: row.club_id,
    }));

  const settings = snapshot.bag_settings[0];
  return { groups, courses, rounds, outings, clubs, marks, ...(settings ? { usualScore: settings.usual_score } : {}) };
}

/** Rows in a snapshot, for logs and for deciding whether a push is worth making. */
export function countRows(snapshot: Snapshot): number {
  return TABLES.reduce((total, table) => total + snapshot[table].length, 0);
}
