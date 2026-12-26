import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_VERSION, storageNamespace } from '../config/flags';
import { houseRulesOrDefault } from '../domain/formats';
import type { AppData, AppSettings, Course, Hole } from '../domain/types';
import { fromStored, toStored, type LastSynced, type StoredLastSynced } from '../sync/last-synced';
import type { SeenCells } from '../sync/rows';
import { DEFAULT_THEME_CHOICE, THEME_ACCENTS, THEME_BASES, type ThemeChoice } from '../theme/themes';

/** Where the demo/live preference lives — outside both datasets, so it survives switching. */
const SETTINGS_KEY = 'press:settings';
/**
 * The theme has its own key: it is wanted before anyone has signed in, and the
 * store that writes the settings above only exists after.
 */
const THEME_KEY = 'press:theme';

interface StoredPayload {
  version: number;
  groups: AppData['groups'];
  courses: AppData['courses'];
  rounds: AppData['rounds'];
  outings: AppData['outings'];
  clubs: AppData['clubs'];
  usualScore: AppData['usualScore'];
  tournament: AppData['tournament'];
  tournamentNext: AppData['tournamentNext'];
  /** The practice marks from before the tournament round (#410). Read only, to migrate. */
  practice?: Record<string, { on: boolean; ever: boolean }>;
  marks: AppData['marks'];
  activeGroupId: string | null;
  /** Each group's open round (#258). */
  openRoundIds: string[];
  /** The one open round the whole phone had before #258. Read only, to migrate. */
  activeRoundId?: string | null;
  activeOutingId: string | null;
  cardRoundId: string | null;
  /** In the one blob with the documents, so a phone killed mid-save can't have one without the other. */
  seenCells?: SeenCells | null;
  /** Courses the golfer took off their list (#383), still on the phone and in the library. */
  hiddenCourses?: string[];
  /** In the one blob too: a record saved apart from the documents would read as something deleted, or never had. */
  lastSynced?: StoredLastSynced | null;
}

/** A dataset as the store holds it: the record as rows, ready to compare. */
export type StoredDataset = Omit<StoredPayload, 'lastSynced'> & { lastSynced: LastSynced | null };

export const EMPTY_DATA: Omit<AppData, 'settings'> & {
  activeGroupId: null;
  openRoundIds: string[];
  activeOutingId: null;
  cardRoundId: null;
  seenCells: null;
  hiddenCourses: string[];
  lastSynced: null;
} = {
  groups: [],
  courses: [],
  rounds: [],
  outings: [],
  clubs: [],
  usualScore: null,
  tournament: {},
  tournamentNext: false,
  marks: [],
  activeGroupId: null,
  openRoundIds: [],
  activeOutingId: null,
  cardRoundId: null,
  seenCells: null,
  hiddenCourses: [],
  lastSynced: null,
};

function dataKey(demoMode: boolean): string {
  return `${storageNamespace(demoMode)}:data`;
}

/**
 * Brings a stored blob up to the current shape.
 *
 * Version 1 had no outings, and every Round was implicitly a standalone group.
 * Those rounds are still perfectly good — they just need the fields that came
 * with outings, defaulted to "this was its own thing". Data saved before max
 * scores gets no max and no pick-ups, and data saved before handicaps plays off
 * the low man at 100% with its pops as typed, so nothing it already settled moves.
 * Courses saved before greens, the course map or hole notes know none, and data
 * saved before the bag has no clubs and no usual score, and none before
 * marking (#295) has marks. The one open round a phone had before each group
 * had its own stays open, for the group it belongs to. Data saved before the
 * tournament round (#410) has the older per-round advice marks instead: see
 * `tournamentFromPractice`.
 */
function migrate(parsed: Partial<StoredPayload>): StoredDataset {
  const rounds = (parsed.rounds ?? []).map((round) => ({
    ...round,
    outingId: round.outingId ?? null,
    name: round.name ?? 'Our group',
    teeTime: round.teeTime ?? null,
    pickups: round.pickups ?? {},
    entry: round.entry ?? 'live',
    teeId: round.teeId ?? null,
    playerTees: round.playerTees ?? {},
    handicapTees: round.handicapTees ?? {},
    options: { ...round.options, ...houseRulesOrDefault(round.options) },
  }));
  const openRoundIds = parsed.openRoundIds ?? (parsed.activeRoundId ? [parsed.activeRoundId] : []);
  return {
    version: STORAGE_VERSION,
    groups: (parsed.groups ?? []).map((group) => ({
      ...group,
      ...houseRulesOrDefault(group),
      players: (group.players ?? []).map((p) => ({
        ...p,
        handicapIndex: p.handicapIndex ?? null,
        handicapUpdatedAt: p.handicapUpdatedAt ?? null,
      })),
    })),
    courses: (parsed.courses ?? []).map((course) => ({
      ...withTees(course),
      greens: course.greens ?? [],
      features: course.features ?? [],
      notes: course.notes ?? [],
    })),
    rounds,
    outings: (parsed.outings ?? []).map((outing) => ({ ...outing, ...houseRulesOrDefault(outing) })),
    clubs: parsed.clubs ?? [],
    usualScore: parsed.usualScore ?? null,
    ...tournamentFromPractice(parsed, rounds),
    marks: parsed.marks ?? [],
    activeGroupId: parsed.activeGroupId ?? null,
    openRoundIds,
    activeOutingId: parsed.activeOutingId ?? null,
    cardRoundId: parsed.cardRoundId ?? null,
    seenCells: parsed.seenCells ?? null,
    hiddenCourses: parsed.hiddenCourses ?? [],
    lastSynced: fromStored(parsed.lastSynced),
  };
}

/**
 * The tournament rounds for a blob from before the tournament round (#410),
 * when a round showed advice only once this phone marked it practice. The next
 * new round shows advice. A live round still going at the update keeps what
 * it showed, whether it holds its group's open slot or waits in History to be
 * resumed: one never marked practice is a tournament round from its start, one
 * marked practice now isn't one, and one marked practice once but not now is
 * one, but not from its start. Closed rounds and cards get none, so History
 * tags none of them.
 */
function tournamentFromPractice(
  parsed: Partial<StoredPayload>,
  rounds: StoredPayload['rounds'],
): Pick<StoredPayload, 'tournament' | 'tournamentNext'> {
  if (parsed.tournament) return { tournament: parsed.tournament, tournamentNext: parsed.tournamentNext ?? false };
  const practice = parsed.practice ?? {};
  const tournament: StoredPayload['tournament'] = {};
  for (const round of rounds) {
    if (round.status !== 'active' || round.entry !== 'live') continue;
    const was = practice[round.id];
    if (was?.on) continue;
    tournament[round.id] = { on: true, fromStart: !was?.ever };
  }
  return { tournament, tournamentNext: false };
}

/** A course saved before tees had one card; it becomes the course's Default tee. */
function withTees(course: Course & { holes?: Hole[] }): Course {
  if (course.tees?.length) return course;
  const { holes = [], ...rest } = course;
  return { ...rest, tees: [{ id: `${course.id}_default`, name: 'Default', slope: null, rating: null, holes }] };
}

/** The first version whose courses are the course library's (#378). */
const LIBRARY_VERSION = 3;

/**
 * A blob from before the course library, once its server started afresh: its
 * courses, and the outings, rounds and marks on them, go, as they went on the
 * server, so the next push doesn't send them back. The account, its groups and
 * rosters, and the bag stay. A group's default course went with the courses.
 */
function startAfresh(payload: StoredDataset): StoredDataset {
  return {
    ...payload,
    groups: payload.groups.map((group) => ({ ...group, defaultCourseId: null })),
    courses: [],
    rounds: [],
    outings: [],
    tournament: {},
    tournamentNext: false,
    marks: [],
    openRoundIds: [],
    activeOutingId: null,
    cardRoundId: null,
    seenCells: null,
    hiddenCourses: [],
    lastSynced: null,
  };
}

/** The first version whose hole notes say whose they are (#380). */
const AUTHOR_VERSION = 5;

/**
 * A blob from before hole notes were their author's. A note it holds on a course
 * someone else created came from the shared pull, so it was someone else's, though
 * nothing on it says so; one this golfer typed there never left the phone. Each
 * goes, so the next push doesn't send it as this golfer's own, and the next shared
 * pull brings the organiser's back, marked.
 */
function unmarkedNotesGo(payload: StoredDataset): StoredDataset {
  return {
    ...payload,
    courses: payload.courses.map((course) => (course.createdBy === undefined || course.notes.length === 0 ? course : { ...course, notes: [] })),
  };
}

/**
 * Reads the dataset for the given mode. A corrupt blob is treated as empty, not fatal.
 *
 * `syncs` says this dataset goes to a server: the live one, on a build with one. Only
 * then does a blob from before the course library start afresh; the demo and a build
 * with no server keep their courses.
 */
export async function loadDataset(demoMode: boolean, { syncs = false }: { syncs?: boolean } = {}): Promise<StoredDataset> {
  try {
    const raw = await AsyncStorage.getItem(dataKey(demoMode));
    if (!raw) return { version: STORAGE_VERSION, ...EMPTY_DATA };
    const parsed = JSON.parse(raw) as Partial<StoredPayload>;
    if (typeof parsed !== 'object' || parsed == null) throw new Error('not an object');
    const migrated = migrate(parsed);
    const version = parsed.version ?? 1;
    if (!syncs) return migrated;
    if (version < LIBRARY_VERSION) return startAfresh(migrated);
    return version < AUTHOR_VERSION ? unmarkedNotesGo(migrated) : migrated;
  } catch {
    // Losing a round hurts, but refusing to open at all hurts more.
    return { version: STORAGE_VERSION, ...EMPTY_DATA };
  }
}

export async function saveDataset(demoMode: boolean, data: Omit<StoredDataset, 'version' | 'lastSynced'> & Partial<Pick<StoredDataset, 'lastSynced'>>): Promise<void> {
  const payload: StoredPayload = { version: STORAGE_VERSION, ...data, lastSynced: toStored(data.lastSynced ?? null) };
  await AsyncStorage.setItem(dataKey(demoMode), JSON.stringify(payload));
}

export async function loadSettings(fallback: AppSettings): Promise<AppSettings> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      demoMode: typeof parsed.demoMode === 'boolean' ? parsed.demoMode : fallback.demoMode,
      activeGroupId: parsed.activeGroupId ?? null,
      activeRoundId: parsed.activeRoundId ?? null,
      activeOutingId: parsed.activeOutingId ?? null,
    };
  } catch {
    return fallback;
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

/** The chosen theme. Anything unreadable or unknown falls back to the default, part by part. */
export async function loadThemeChoice(): Promise<ThemeChoice> {
  try {
    const raw = await AsyncStorage.getItem(THEME_KEY);
    if (!raw) return DEFAULT_THEME_CHOICE;
    const parsed = JSON.parse(raw) as Partial<ThemeChoice> | null;
    return {
      base: THEME_BASES.find((b) => b.id === parsed?.base)?.id ?? DEFAULT_THEME_CHOICE.base,
      accent: THEME_ACCENTS.find((a) => a.id === parsed?.accent)?.id ?? DEFAULT_THEME_CHOICE.accent,
    };
  } catch {
    return DEFAULT_THEME_CHOICE;
  }
}

export async function saveThemeChoice(choice: ThemeChoice): Promise<void> {
  await AsyncStorage.setItem(THEME_KEY, JSON.stringify(choice));
}

/** Whether the golfer has been told, before a first scan, where its photos go (#385). Phone-wide, like the theme. */
const SCAN_NOTICE_KEY = 'press:scan-notice';

export async function loadScanNoticeSeen(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(SCAN_NOTICE_KEY)) === 'seen';
  } catch {
    return false;
  }
}

export async function saveScanNoticeSeen(): Promise<void> {
  await AsyncStorage.setItem(SCAN_NOTICE_KEY, 'seen');
}

/**
 * Whether a dataset holds anything of the golfer's own: a group, course, round,
 * outing, club, usual score or mark. A blob saved empty holds nothing. The rest
 * of a blob hangs off these: a hidden course is still among the courses, and the
 * tournament rounds, seen cells and open ids name groups and rounds. The sign-in
 * screen asks this of the live dataset before the store exists, and offers to
 * erase it only when it does (#485).
 */
export async function datasetHoldsData(demoMode: boolean): Promise<boolean> {
  const data = await loadDataset(demoMode);
  return (
    data.groups.length > 0 ||
    data.courses.length > 0 ||
    data.rounds.length > 0 ||
    data.outings.length > 0 ||
    data.clubs.length > 0 ||
    data.usualScore != null ||
    data.marks.length > 0
  );
}

/** Wipes one dataset. Used by "reset demo data", "erase everything" and the sign-in screen's erase. */
export async function clearDataset(demoMode: boolean): Promise<void> {
  await AsyncStorage.removeItem(dataKey(demoMode));
}
