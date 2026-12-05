/**
 * Core domain model for Press.
 *
 * Money is stored as integer cents everywhere inside the engine. Floating point
 * dollars drift once you start halving team stakes and multiplying Vegas points,
 * and a golf bet that is off by a penny is an argument in the parking lot.
 */

export type PlayerId = string;
export type CourseId = string;
export type GroupId = string;
export type RoundId = string;

/** Integer cents. Always. */
export type Cents = number;

export interface Player {
  id: PlayerId;
  name: string;
  /** 2-3 characters shown in the avatar bubble. Derived from name if left blank. */
  initials: string;
  /** Hex colour used for the avatar ring and money figures. */
  color: string;
  /** WHS Handicap Index; a plus index is negative. Null when the player has none. */
  handicapIndex: number | null;
  /** When the index was last entered, shown beside it. */
  handicapUpdatedAt: number | null;
}

/**
 * The group's house rules. A group sets them as its default, each new round and
 * outing copies them, and an outing locks them for every group in it.
 */
export interface HouseRules {
  maxScore: MaxScoreRule;
  /** How pops are taken from handicaps. */
  strokes: StrokesMode;
  /** Percentage of each course handicap played off, e.g. 100. */
  allowance: number;
}

export interface Group extends HouseRules {
  id: GroupId;
  name: string;
  players: Player[];
  /** Whose phone this is. Drives "you" framing, press buttons and the settle headline. */
  youId: PlayerId | null;
  /** Default home course for new rounds. */
  defaultCourseId: CourseId | null;
  /** Free text shown under the group name on Home, e.g. "Pine Hollow · 7:40 tee". */
  subtitle: string;
  createdAt: number;
  /** A copy kept after its organiser's account went. Goes to the server only while something of this account's uses it. */
  phoneOnly?: true;
}

export interface Hole {
  /** 1-based hole number. */
  number: number;
  par: number;
  /** Stroke index, 1 = hardest. Drives where pops land. */
  strokeIndex: number;
  yards: number;
}

export type TeeId = string;

/**
 * One set of tees. Par and stroke index can differ between tees — forward tees
 * often play a par 5 as a par 4 — so each tee carries its own card. Every tee
 * on a course has the same number of holes.
 */
export interface Tee {
  id: TeeId;
  name: string;
  /** Slope rating, 55–155. Null until someone enters it. */
  slope: number | null;
  /** Course rating, e.g. 71.2. Null until someone enters it. */
  rating: number | null;
  holes: Hole[];
}

/** A point on the ground, in WGS84 degrees as GPS reports them. */
export interface LatLng {
  lat: number;
  lng: number;
}

/** Where a green's position came from: marked standing on it, placed on a map, or OpenStreetMap. */
export type GreenSource = 'marked' | 'map' | 'osm';

/**
 * Where one hole's green is. Kept per course rather than per tee: the green is
 * the same whichever tee you play from. Front and back are optional, because a
 * green marked by standing on it has only a middle.
 */
export interface Green {
  /** 1-based hole number, matching `Hole.number`. */
  number: number;
  middle: LatLng;
  front: LatLng | null;
  back: LatLng | null;
  source: GreenSource;
}

/**
 * What a feature on the course map is (#125). Water is a penalty area: `water`
 * is yellow-staked, `lateralWater` red. `courseEdge` is the mapped boundary,
 * outside which is likely out of bounds; `outOfBounds` is a line the course's
 * owner drew where the stakes are. `holeLine` runs tee to green for one hole.
 */
export type FeatureKind =
  | 'bunker'
  | 'water'
  | 'lateralWater'
  | 'fairway'
  | 'green'
  | 'tee'
  | 'courseEdge'
  | 'outOfBounds'
  | 'holeLine';

/**
 * Where a feature came from: OpenStreetMap, or drawn on a map in the app. An
 * imported line the owner changes becomes `map` and keeps its id, so a later
 * import leaves it as they left it.
 */
export type FeatureSource = 'osm' | 'map';

/**
 * One thing on the course map. An area's outline is a ring, stored without
 * repeating its first point; a `holeLine` or `outOfBounds` is a line, in order.
 */
export interface CourseFeature {
  /** Stable across imports: `osm:way/123`, or an id made when drawn. */
  id: string;
  kind: FeatureKind;
  /** The hole a `holeLine` belongs to; null for everything else. */
  hole: number | null;
  points: LatLng[];
  /**
   * An out-of-bounds line that applies only to these holes, such as internal
   * out of bounds between two holes (#136). Missing or empty: every hole.
   */
  holes?: number[];
  source: FeatureSource;
}

export interface Course {
  id: CourseId;
  name: string;
  /**
   * The admin took it out of the library while a round on this phone was on it (#382).
   * It stays here for that round, and neither it nor anything on it syncs again.
   */
  removed?: true;
  /** Never empty. The first tee is the fallback for anyone without one. */
  tees: Tee[];
  /** Holes whose green is known, in hole order. Most courses start with none. */
  greens: Green[];
  /** Hazards, fairways and the like, for the hole map. Most courses start with none. */
  features: CourseFeature[];
  /**
   * Hole notes on it (#136), in hole order: this account's, and those of an organiser whose
   * outing on it this account is in (#380). Not part of the course everyone shares. Most
   * courses have none.
   */
  notes: HoleNote[];
  createdAt: number;
  /** Where the course is, to tell two of the same name apart in the course library (#378). Absent until someone sets it. */
  location?: LatLng;
  /**
   * The course version it is on now (#377), from 1. Absent means 1. Any change to
   * its tees, their slope, rating or tee cards moves it to the next.
   */
  version?: number;
  /** The tees as they stood at each earlier version, oldest first, so a round keeps the course it was played on. */
  versions?: CourseVersion[];
  /**
   * The account that created it, as the server has it (#381). Absent on a course only
   * this phone has, which is its own; null once that account has gone. Only its creator
   * changes it directly: anyone else sends changes, which may wait for the admin.
   */
  createdBy?: string | null;
}

/** A course's scoring state as it stood at one version: its tees, with their slope, rating and tee cards. */
export interface CourseVersion {
  version: number;
  tees: Tee[];
}

/**
 * What a golfer wants their group to know about a hole: "Blind tee shot, aim at the steeple."
 * It's its author's (#380), and shows to them and to the guests of outings they organise.
 */
export interface HoleNote {
  number: number;
  /** Plain text, 1 to 280 characters. */
  text: string;
  /** The account that wrote it, when that isn't this phone's: an organiser's, read only. Absent on this account's own. */
  by?: string;
}

// ─── The bag ────────────────────────────────────────────────────────────────

/**
 * One club in the bag (#125): how far its owner carries it, as they typed it.
 * The bag belongs to whoever uses this phone, not to a group's player, and it
 * is never shared with an outing. The id is stable, so shots tracked later can
 * say which club hit them.
 */
export interface Club {
  id: string;
  name: string;
  /** Average carry in yards, in the air, on a full swing; null until typed. */
  carry: number | null;
}

/**
 * How the bag's owner usually scores (#146), which sets how widely the club
 * suggestions spread their shots: the decade of a usual 18-hole score.
 */
export type UsualScore = '70s' | '80s' | '90s' | '100s';

/**
 * What a mark says was hit from it (#295): a full swing with a club from the
 * bag, a swing that wasn't full (a chip, punch-out or lay-up), or nothing at
 * all, because the ball is on the green. The last two only finish a shot.
 */
export type MarkHit = { kind: 'full'; clubId: string } | { kind: 'partial' } | { kind: 'green' };

/**
 * Where the bag's owner's ball lay when they stood at it in a round (#295):
 * the glossary's **Mark**. It's the owner's alone, so it names no player.
 * What was hit is held flat, as `kind` and `clubId`, the way the `marks` table
 * #296 syncs it to has its columns; `hitOf` reads it back as a `MarkHit`.
 */
export interface Mark {
  id: string;
  roundId: RoundId;
  /** The hole the Score screen was showing, numbered from 1. */
  hole: number;
  position: LatLng;
  /** Metres, as the fix gave it; null where the platform didn't say. */
  accuracy: number | null;
  /** When it was marked, in ms since the epoch: marks pair up in this order. */
  at: number;
  kind: MarkHit['kind'];
  /** The club hit from it, for a full swing; null otherwise. */
  clubId: string | null;
}

/**
 * A round this phone has made a tournament round (#410): one played under the
 * Rules, where no club suggestions and not where to aim are shown. Kept on the
 * phone only: each phone chooses for itself, and it never syncs.
 */
export interface TournamentState {
  on: boolean;
  /** True while it has been a tournament round since it started, never turned off: History tags those. */
  fromStart: boolean;
}

// ─── Games ──────────────────────────────────────────────────────────────────

export type GameKey =
  | 'nassau'
  | 'skins'
  | 'junk'
  | 'stableford'
  | 'bestball'
  | 'wolf'
  | 'vegas'
  | 'match'
  | 'stroke';

export const GAME_KEYS: GameKey[] = [
  'nassau',
  'skins',
  'junk',
  'stableford',
  'bestball',
  'wolf',
  'vegas',
  'match',
  'stroke',
];

/** A two-player side. Four-ball and Vegas both run off these. */
export type Team = [PlayerId, PlayerId];

/** A single 1v1 match play pairing. */
export type Pairing = [PlayerId, PlayerId];

export interface GameConfig {
  on: boolean;
  /** Stake in cents. Meaning is per-game — see FORMATS[key].stakeLabel. */
  stake: Cents;
}

export interface GamesConfig {
  nassau: GameConfig;
  skins: GameConfig;
  junk: GameConfig;
  stableford: GameConfig;
  bestball: GameConfig;
  wolf: GameConfig;
  vegas: GameConfig;
  match: GameConfig;
  stroke: GameConfig;
}

/**
 * The most a player can take on a hole. `double_bogey` is par + 2;
 * `net_double_bogey` is the WHS rule, par + 2 + the strokes received there.
 */
export type MaxScoreRule = 'off' | 'double_bogey' | 'net_double_bogey';

/** Full handicaps, or everyone off the lowest in the round (or the whole field in an outing). */
export type StrokesMode = 'full' | 'off_low';

/** The round's copy of the house rules, plus extra settings that only some formats need. */
export interface GameOptions extends HouseRules {
  /** Sides for four-ball and Vegas. Empty until the group sets them. */
  teams: Team[];
  /** 1v1 match play pairings. Defaults to every pair (round robin). */
  matchPairings: Pairing[];
  /** What a lone wolf wins or loses per opponent, as a multiple of the stake. */
  wolfLoneMultiplier: number;
  /** Vegas: flip the opposing team's number when someone makes birdie or better. */
  vegasFlipOnBirdie: boolean;
  /** Stableford points by score-to-par, worst to best. */
  stablefordPoints: { eagleOrBetter: number; birdie: number; par: number; bogey: number; worse: number };
}

// ─── Round state ────────────────────────────────────────────────────────────

/** Junk a player can claim on a hole. Birdies and eagles are detected, not tapped. */
export type JunkKind = 'greenie' | 'sandie' | 'chipIn' | 'polie';

export type AutoJunkKind = 'birdie' | 'eagle';

/** Key format: `${holeIndex}:${playerId}:${kind}` */
export type JunkMap = Record<string, true>;

/** Holes a player picked up on. Key format: `${holeIndex}:${playerId}` */
export type PickupMap = Record<string, true>;

export interface Press {
  id: string;
  /** The player who fired the press. */
  by: PlayerId;
  /** Their opponent. */
  against: PlayerId;
  /** 0-based hole the press starts on. */
  startHole: number;
  /** 0-based hole the press runs through — the end of the nine it started on. */
  endHole: number;
  stake: Cents;
}

/** Who the Wolf took on a given hole. */
export interface WolfPick {
  /** 0-based hole index. */
  hole: number;
  /** The wolf for this hole — derived from tee order, but stored so order changes don't rewrite history. */
  wolf: PlayerId;
  /** null means lone wolf. */
  partner: PlayerId | null;
}

/**
 * A round is played while `active`. It closes as `completed` when it's posted to
 * the season ledger, or as `abandoned` when it's kept without counting. Either
 * can be reopened.
 */
export type RoundStatus = 'active' | 'completed' | 'abandoned';

/** How the scores arrived: hole by hole on the course, or typed from a finished paper card. */
export type RoundEntry = 'live' | 'card';

export type OutingId = string;

export interface Round {
  id: RoundId;
  groupId: GroupId;
  courseId: CourseId;
  /**
   * The outing this foursome belongs to, or null for a standalone round.
   *
   * A Round is one playing group — usually a foursome. On a normal Saturday
   * that is the whole story. For a twenty-man outing, several Rounds share an
   * Outing, which carries the field-wide games on top of them.
   */
  outingId: OutingId | null;
  /** Shown when there is more than one group out, e.g. "Group 3". */
  name: string;
  /** Free text, e.g. "8:10". Display only — ordering comes from the outing. */
  teeTime: string | null;
  /** Snapshot of who actually teed it up, in tee order. Wolf rotates through this. */
  playerIds: PlayerId[];
  /** The round's tee: what the hole header and card show. Null means the course's first tee. */
  teeId: TeeId | null;
  /**
   * The course version the round was started on (#377), whose tees it is scored
   * from. Absent on a round saved before versions, which plays the course as it is.
   */
  courseVersion?: number;
  /**
   * The account that owns it, as the server has it (#379): the organiser, the only one
   * who changes it. Absent on a round of this account's own, as a course's creator is: the
   * pull of its own rows leaves it off. A guest's phone holds the organiser's, with it on.
   * Null once that account has gone.
   */
  organiser?: string | null;
  /** Each player's tee when it differs from the round's. */
  playerTees: Record<PlayerId, TeeId>;
  /** Pops (strokes received) per player, applied to the lowest stroke indexes first. */
  pops: Record<PlayerId, number>;
  /** The tee each player's pops were last worked out from, so a tee change can ask for a recalculation. */
  handicapTees: Record<PlayerId, TeeId>;
  /** `scores[playerId][holeIndex]`, null when not yet entered. */
  scores: Record<PlayerId, (number | null)[]>;
  junk: JunkMap;
  /** A pick-up counts as the max score, or sits the player out when there is none. */
  pickups: PickupMap;
  presses: Press[];
  wolfPicks: WolfPick[];
  games: GamesConfig;
  options: GameOptions;
  status: RoundStatus;
  /** A card round has no presses, Wolf or tapped junk — those are called live. */
  entry: RoundEntry;
  startedAt: number;
  completedAt: number | null;
}

// ─── Outings: one field, several foursomes ──────────────────────────────────

/**
 * Games played across the whole field rather than inside one foursome.
 *
 * These are pot games: everyone who opts in puts up the same buy-in, and the
 * pot is shared out among the winners. That is how big fields actually run —
 * the per-man model the foursome games use would have one skin collecting from
 * nineteen people.
 */
export type FieldGameKey = 'fieldSkins' | 'scats';

export const FIELD_GAME_KEYS: FieldGameKey[] = ['fieldSkins', 'scats'];

/** What happens to hole money nobody ever claimed. */
export type UnclaimedRule = 'splitAmongWinners' | 'carry';

export interface FieldGameConfig {
  on: boolean;
  /** What each entrant puts in, in cents. */
  buyIn: Cents;
  /** Who opted in. Not everybody in the field plays every pot. */
  entrants: PlayerId[];
  /**
   * Decide the hole on net scores (pops applied) or raw gross.
   *
   * Scats default to gross — "only one guy made par" is a gross statement, and
   * the group treats it as an extension of junk. Field skins default to net,
   * matching the foursome skins game. Neither is universal, so both are here.
   */
  useNet: boolean;
  /**
   * Ties push the hole's money forward to the next one.
   *
   * This is the "rabbit": five blank holes then a scat on the sixth means that
   * player takes all six holes' worth.
   */
  carry: boolean;
  /** What to do with money still unclaimed when the last card is in. */
  unclaimed: UnclaimedRule;
}

export interface FieldGames {
  fieldSkins: FieldGameConfig;
  scats: FieldGameConfig;
}

export type TeeFormat = 'sequential' | 'shotgun';

/**
 * A day out: one course, one field, several playing groups.
 *
 * A normal foursome round does not need one of these — a Round with a null
 * outingId stands on its own. An Outing exists when field-wide money is in
 * play, or when more than one group is out at once.
 *
 * It has one set of house rules for the whole day, so field pots compare like
 * with like: every round in it inherits them, and off the low man means the
 * lowest in the whole field.
 */
export interface Outing extends HouseRules {
  id: OutingId;
  groupId: GroupId;
  courseId: CourseId;
  name: string;
  date: number;
  teeFormat: TeeFormat;
  /** Everybody playing today, whether or not they are in a pot. */
  field: PlayerId[];
  fieldGames: FieldGames;
  /** The playing groups, in tee order. Each is a Round. */
  roundIds: RoundId[];
  status: RoundStatus;
  startedAt: number;
  completedAt: number | null;
  /** Its organiser's account went: this copy stays on the phone, and it and its rounds no longer sync. */
  detached?: true;
}

/** One hole's worth of a pot game, for display and for the settlement lines. */
export interface FieldHoleResult {
  hole: number;
  /** Null when the hole was tied or is not yet complete. */
  winner: PlayerId | null;
  /** The winning score, gross or net depending on the game. */
  score: number | null;
  /** Every entrant has a score on this hole. */
  complete: boolean;
  /** How many holes' worth of money this one paid, counting the rabbit. */
  holesClaimed: number;
  /** Entrants who have not reached this hole yet. */
  waitingOn: PlayerId[];
}

export interface FieldGameResult {
  key: FieldGameKey;
  name: string;
  detail: string;
  color: string;
  /** Total money in the pot, in cents. */
  pot: Cents;
  buyIn: Cents;
  entrants: PlayerId[];
  /** What each winner actually collects, keyed by player. */
  payouts: Record<PlayerId, Cents>;
  /**
   * Buy-ins handed back, keyed by player: a finished pot nobody won a hole in,
   * when its leftovers are not set to carry. Never counted as winnings.
   */
  refunds: Record<PlayerId, Cents>;
  holes: FieldHoleResult[];
  lines: SettlementLine[];
  /** Holes still unresolved because somebody has not played them. */
  pendingHoles: number;
  /** Money that nobody has claimed yet. */
  unclaimedPot: Cents;
  blocked?: boolean;
  blockedReason?: string;
}

export interface OutingSettlement {
  /** Net across the whole day: foursome games plus field pots. */
  net: Record<PlayerId, Cents>;
  transfers: Transfer[];
  /** One entry per playing group, in tee order. */
  groups: { roundId: RoundId; name: string; games: GameResult[]; thru: number }[];
  fieldGames: FieldGameResult[];
  /** Holes the whole field has finished. */
  fieldThru: number;
}

// ─── Engine output ──────────────────────────────────────────────────────────

export interface SettlementLine {
  text: string;
  /** Display amount, already formatted. Empty string renders nothing. */
  amount: string;
  /** 'won' highlights in green, 'pending' greys it out. */
  tone: 'won' | 'pending';
}

export interface GameResult {
  key: GameKey;
  name: string;
  detail: string;
  stakeLabel: string;
  color: string;
  lines: SettlementLine[];
  /** Skins only: how many skins are riding into the next hole. */
  carry?: number;
  /** True when the format is on but cannot settle yet (e.g. Wolf with no picks made). */
  blocked?: boolean;
  blockedReason?: string;
}

export interface Transfer {
  from: PlayerId;
  to: PlayerId;
  amount: Cents;
}

export interface Settlement {
  /** matrix[from][to] = cents owed. */
  matrix: Record<PlayerId, Record<PlayerId, Cents>>;
  /** Positive = up for the round. */
  net: Record<PlayerId, Cents>;
  games: GameResult[];
  transfers: Transfer[];
  /** Holes with a complete set of scores. */
  thru: number;
}

// ─── Season ─────────────────────────────────────────────────────────────────

export interface SeasonEntry {
  playerId: PlayerId;
  net: Cents;
  roundsPlayed: number;
}

export interface AppSettings {
  /** When true the app reads and writes the demo dataset instead of live data. */
  demoMode: boolean;
  activeGroupId: GroupId | null;
  activeRoundId: RoundId | null;
  /** Set when the active round is one group inside a bigger day. */
  activeOutingId: OutingId | null;
}

export interface AppData {
  groups: Group[];
  courses: Course[];
  rounds: Round[];
  outings: Outing[];
  /** The phone's owner's clubs, longest first as they carry them. */
  clubs: Club[];
  /** How the bag's owner usually scores, once they've said; synced with the bag. */
  usualScore: UsualScore | null;
  /** This phone's tournament-round marks, by round. Never synced. */
  tournament: Record<RoundId, TournamentState>;
  /** Whether this phone's next new round starts as a tournament round: the switch as last left. Never synced. */
  tournamentNext: boolean;
  /** The bag's owner's marks (#295), backed up with their account (#296). */
  marks: Mark[];
  settings: AppSettings;
}
