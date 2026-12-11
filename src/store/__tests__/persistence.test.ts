import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_VERSION } from '../../config/flags';
import { buildDemoDataset } from '../../demo/seed';
import {
  EMPTY_DATA,
  clearDataset,
  datasetHoldsData,
  loadDataset,
  loadScanNoticeSeen,
  loadSettings,
  loadThemeChoice,
  saveDataset,
  saveScanNoticeSeen,
  saveSettings,
  saveThemeChoice,
} from '../persistence';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
}));

const storage = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
const fallback = {
  demoMode: false,
  activeGroupId: 'fallback-group',
  activeRoundId: 'fallback-round',
  activeOutingId: 'fallback-outing',
};

beforeEach(() => jest.clearAllMocks());

describe('dataset persistence', () => {
  it.each([true, false])('returns an empty %s dataset when storage has nothing', async (demoMode) => {
    storage.getItem.mockResolvedValueOnce(null);
    await expect(loadDataset(demoMode)).resolves.toEqual(expect.objectContaining(EMPTY_DATA));
    expect(storage.getItem).toHaveBeenCalledWith(demoMode ? 'press:demo:data' : 'press:live:data');
  });

  it('migrates older and partial datasets into the current shape', async () => {
    const dataset = buildDemoDataset(123);
    const oldRound = { ...dataset.rounds[0] } as Record<string, unknown>;
    delete oldRound.outingId;
    delete oldRound.name;
    delete oldRound.teeTime;
    storage.getItem.mockResolvedValueOnce(
      JSON.stringify({ groups: dataset.groups, rounds: [oldRound], activeGroupId: undefined }),
    );

    const loaded = await loadDataset(true);

    expect(loaded.rounds[0]).toMatchObject({ outingId: null, name: 'Our group', teeTime: null });
    expect(loaded).toMatchObject({ courses: [], outings: [], activeGroupId: null, openRoundIds: [], activeOutingId: null });
  });

  it('keeps the one open round saved before each group had its own (#258)', async () => {
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ activeRoundId: 'r1', activeGroupId: 'g2' }));
    const loaded = await loadDataset(false);
    expect(loaded.openRoundIds).toEqual(['r1']);
    expect(loaded).not.toHaveProperty('activeRoundId');

    storage.getItem.mockResolvedValueOnce(JSON.stringify({ activeRoundId: 'r1', openRoundIds: ['r2', 'r3'] }));
    await expect(loadDataset(false)).resolves.toMatchObject({ openRoundIds: ['r2', 'r3'] });
  });

  it('gives data saved before max scores no max and no pick-ups', async () => {
    const dataset = buildDemoDataset(123);
    const strip = <T extends object>(value: T, key: string) => {
      const copy = { ...value } as Record<string, unknown>;
      delete copy[key];
      return copy;
    };
    const round = strip(dataset.rounds[0], 'pickups');
    round.options = strip(dataset.rounds[0].options, 'maxScore');
    storage.getItem.mockResolvedValueOnce(
      JSON.stringify({
        groups: [strip(dataset.groups[0], 'maxScore')],
        rounds: [round],
        outings: [strip(dataset.outings[0], 'maxScore')],
      }),
    );

    const loaded = await loadDataset(true);

    expect(loaded.groups[0].maxScore).toBe('off');
    expect(loaded.rounds[0].pickups).toEqual({});
    expect(loaded.rounds[0].options.maxScore).toBe('off');
    expect(loaded.outings[0].maxScore).toBe('off');
  });

  it('gives data saved before handicaps the off-the-low-man rule and keeps its pops', async () => {
    const dataset = buildDemoDataset(123);
    const strip = <T extends object>(value: T, ...keys: string[]) => {
      const copy = { ...value } as Record<string, unknown>;
      for (const key of keys) delete copy[key];
      return copy;
    };
    const group = strip(dataset.groups[0], 'strokes', 'allowance');
    group.players = dataset.groups[0].players.map((p) => strip(p, 'handicapIndex', 'handicapUpdatedAt'));
    const round = strip(dataset.rounds[0], 'handicapTees');
    round.options = strip(dataset.rounds[0].options, 'strokes', 'allowance');
    storage.getItem.mockResolvedValueOnce(
      JSON.stringify({ groups: [group], rounds: [round], outings: [strip(dataset.outings[0], 'strokes', 'allowance')] }),
    );

    const loaded = await loadDataset(true);

    expect(loaded.groups[0]).toMatchObject({ strokes: 'off_low', allowance: 100 });
    expect(loaded.groups[0].players.every((p) => p.handicapIndex === null && p.handicapUpdatedAt === null)).toBe(true);
    expect(loaded.rounds[0].options).toMatchObject({ strokes: 'off_low', allowance: 100 });
    expect(loaded.rounds[0].handicapTees).toEqual({});
    expect(loaded.rounds[0].pops).toEqual(dataset.rounds[0].pops);
    expect(loaded.outings[0]).toMatchObject({ strokes: 'off_low', allowance: 100 });
  });

  it('puts courses saved before tees onto a Default tee', async () => {
    const dataset = buildDemoDataset(123);
    const holes = dataset.courses[0].tees[0].holes;
    const oldCourse = { id: 'old', name: 'Old Course', holes, createdAt: 1 };
    const oldRound = { ...dataset.rounds[0] } as Record<string, unknown>;
    delete oldRound.teeId;
    delete oldRound.playerTees;
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ courses: [oldCourse], rounds: [oldRound] }));

    const loaded = await loadDataset(true);

    expect(loaded.courses[0]).toEqual({
      id: 'old',
      name: 'Old Course',
      tees: [{ id: 'old_default', name: 'Default', slope: null, rating: null, holes }],
      greens: [],
      features: [],
      notes: [],
      createdAt: 1,
    });
    expect(loaded.rounds[0]).toMatchObject({ teeId: null, playerTees: {} });
  });

  it('keeps a course\'s greens and map, and gives one saved before them none', async () => {
    const [course] = buildDemoDataset(123).courses;
    const green = { number: 1, middle: { lat: 45.5, lng: -122.6 }, front: null, back: null, source: 'marked' };
    const bunker = { id: 'osm:way/1', kind: 'bunker', hole: null, points: [{ lat: 45.5, lng: -122.6 }], source: 'osm' };
    const { greens: _greens, features: _features, ...before } = course;
    storage.getItem.mockResolvedValueOnce(
      JSON.stringify({ courses: [{ ...course, greens: [green], features: [bunker] }, { ...before, id: 'before' }] }),
    );

    const loaded = await loadDataset(true);

    expect(loaded.courses[0]).toMatchObject({ greens: [green], features: [bunker] });
    expect(loaded.courses[1]).toMatchObject({ greens: [], features: [] });
  });

  it('keeps the bag, and gives data saved before it none', async () => {
    const clubs = [{ id: 'k1', name: 'Driver', carry: 240 }];
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ clubs }));
    expect((await loadDataset(false)).clubs).toEqual(clubs);
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ groups: [] }));
    expect((await loadDataset(false)).clubs).toEqual([]);
  });

  it('keeps tournament-round marks and the remembered choice, and gives data saved before marks none', async () => {
    const tournament = { r1: { on: true, fromStart: false } };
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ version: STORAGE_VERSION, tournament, tournamentNext: true }));
    expect(await loadDataset(false)).toMatchObject({ tournament, tournamentNext: true });
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ groups: [] }));
    const none = await loadDataset(false);
    expect(none).toMatchObject({ tournament: {}, tournamentNext: false });
    expect(none).not.toHaveProperty('practice');
  });

  it('keeps what each round still going showed when practice rounds become tournament rounds (#410), and starts the next round with advice', async () => {
    const base = buildDemoDataset(123).rounds[0];
    const live = (id: string) => ({ ...base, id, status: 'active', entry: 'live' });
    storage.getItem.mockResolvedValueOnce(
      JSON.stringify({
        version: 3,
        rounds: [
          live('never'),
          live('now'),
          live('once'),
          // Out of its group's slot, waiting in History to be resumed.
          live('waiting'),
          { ...base, id: 'card', status: 'active', entry: 'card' },
          { ...base, id: 'closed', status: 'completed', entry: 'live' },
        ],
        openRoundIds: ['never', 'now', 'once'],
        cardRoundId: 'card',
        practice: {
          // Marked practice now, and practice once but not now.
          now: { on: true, ever: true },
          once: { on: false, ever: true },
          // Closed, once practice: its old tag goes.
          closed: { on: false, ever: true },
        },
      }),
    );

    const loaded = await loadDataset(false);

    expect(loaded.tournamentNext).toBe(false);
    expect(loaded.tournament).toEqual({
      // Never marked practice: they showed no advice from the start.
      never: { on: true, fromStart: true },
      waiting: { on: true, fromStart: true },
      once: { on: true, fromStart: false },
    });
    expect(loaded).not.toHaveProperty('practice');
  });

  it('keeps the marked ball positions (#295), and gives data saved before them none', async () => {
    const marks = [
      { id: 'm1', roundId: 'r1', hole: 4, position: { lat: 32.9, lng: -117.2 }, accuracy: 7, at: 5, kind: 'full', clubId: 'k7' },
      { id: 'm2', roundId: 'r1', hole: 4, position: { lat: 32.91, lng: -117.21 }, accuracy: null, at: 6, kind: 'green', clubId: null },
    ];
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ marks }));
    expect((await loadDataset(false)).marks).toEqual(marks);
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ groups: [] }));
    expect((await loadDataset(false)).marks).toEqual([]);
  });

  it('keeps the courses taken off the list (#383), and gives data saved before them none', async () => {
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ hiddenCourses: ['c1'] }));
    expect((await loadDataset(false)).hiddenCourses).toEqual(['c1']);
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ groups: [] }));
    expect((await loadDataset(false)).hiddenCourses).toEqual([]);
  });

  it('treats rounds saved before card entry as scored live', async () => {
    const dataset = buildDemoDataset(123);
    const round = { ...dataset.rounds[0] } as Record<string, unknown>;
    delete round.entry;
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ rounds: [round] }));

    expect((await loadDataset(true)).rounds[0].entry).toBe('live');
  });

  describe('the fresh start for the course library (#378)', () => {
    const before = () => {
      const dataset = buildDemoDataset(123);
      return {
        dataset,
        blob: JSON.stringify({
          version: 2,
          ...dataset,
          groups: dataset.groups.map((group) => ({ ...group, defaultCourseId: dataset.courses[0].id })),
          activeGroupId: dataset.groups[0].id,
          openRoundIds: [dataset.rounds[0].id],
          activeOutingId: 'o1',
          cardRoundId: dataset.rounds[0].id,
          practice: { [dataset.rounds[0].id]: { on: true, ever: true } },
          seenCells: { scores: {}, junk: {} },
          hiddenCourses: [dataset.courses[0].id],
        }),
      };
    };

    it('clears the courses and the days on them from a dataset that syncs, once, and keeps the groups and the bag', async () => {
      const { dataset, blob } = before();
      storage.getItem.mockResolvedValueOnce(blob);

      const loaded = await loadDataset(false, { syncs: true });

      expect(loaded).toMatchObject({
        courses: [],
        rounds: [],
        outings: [],
        marks: [],
        tournament: {},
        tournamentNext: false,
        openRoundIds: [],
        activeOutingId: null,
        cardRoundId: null,
        seenCells: null,
        hiddenCourses: [],
        activeGroupId: dataset.groups[0].id,
        clubs: dataset.clubs,
        usualScore: dataset.usualScore,
      });
      expect(dataset.courses.length).toBeGreaterThan(0);
      expect(loaded.groups.map((group) => group.id)).toEqual(dataset.groups.map((group) => group.id));
      expect(loaded.groups.map((group) => group.players)).toEqual(dataset.groups.map((group) => group.players));
      expect(loaded.groups.every((group) => group.defaultCourseId === null)).toBe(true);

      // Saved as the current version, it opens as it was the next time.
      await saveDataset(false, loaded);
      const saved = storage.setItem.mock.calls.at(-1)![1];
      storage.getItem.mockResolvedValueOnce(saved);
      const again = await loadDataset(false, { syncs: true });
      expect(again.groups).toEqual(loaded.groups);
      storage.getItem.mockResolvedValueOnce(JSON.stringify({ ...JSON.parse(saved), courses: dataset.courses }));
      expect((await loadDataset(false, { syncs: true })).courses).toEqual(dataset.courses);
    });

    it('starts afresh from a blob old enough to carry no version', async () => {
      const { blob } = before();
      const { version: _old, ...unversioned } = JSON.parse(blob);
      storage.getItem.mockResolvedValueOnce(JSON.stringify(unversioned));
      expect((await loadDataset(false, { syncs: true })).courses).toEqual([]);
    });

    it.each([
      ['the demo', true],
      ['a build with no server', false],
    ])('leaves %s as it was', async (_name, demoMode) => {
      const { dataset, blob } = before();
      storage.getItem.mockResolvedValueOnce(blob);

      const loaded = await loadDataset(demoMode, { syncs: false });

      expect(loaded.courses).toEqual(dataset.courses);
      expect(loaded.rounds.map((round) => round.id)).toEqual(dataset.rounds.map((round) => round.id));
      expect(loaded.groups[0].defaultCourseId).toBe(dataset.courses[0].id);
    });
  });

  describe('hole notes from before they were their author\'s (#380)', () => {
    /** A version 4 blob: a course this account created, and one from the library with the organiser's note, unmarked. */
    const before = () => {
      const dataset = buildDemoDataset(123);
      const [own, other] = dataset.courses;
      const courses = [
        { ...own, notes: [{ number: 2, text: 'Mine.' }] },
        { ...other, createdBy: 'organiser-account', notes: [{ number: 3, text: 'Blind tee shot.' }] },
      ];
      return { dataset, courses, blob: JSON.stringify({ ...dataset, version: 4, courses }) };
    };

    it("drops an unmarked note on a course someone else created, once, so it isn't sent as this golfer's own", async () => {
      const { courses, blob } = before();
      storage.getItem.mockResolvedValueOnce(blob);

      const loaded = await loadDataset(false, { syncs: true });

      expect(loaded.courses.map((course) => course.notes)).toEqual([courses[0].notes, []]);
      // Saved as the current version, a note this golfer writes there afterwards stays.
      const mine = { number: 3, text: 'Mine, since.' };
      await saveDataset(false, { ...loaded, courses: [loaded.courses[0], { ...loaded.courses[1], notes: [mine] }] });
      storage.getItem.mockResolvedValueOnce(storage.setItem.mock.calls.at(-1)![1]);
      expect((await loadDataset(false, { syncs: true })).courses[1].notes).toEqual([mine]);
    });

    it('leaves the demo and a build with no server as they were', async () => {
      const { courses, blob } = before();
      storage.getItem.mockResolvedValueOnce(blob);
      expect((await loadDataset(false, { syncs: false })).courses.map((course) => course.notes)).toEqual(courses.map((course) => course.notes));
    });
  });

  it.each(['null', '42', '{broken'])('treats corrupt payload %s as empty', async (raw) => {
    storage.getItem.mockResolvedValueOnce(raw);
    await expect(loadDataset(false)).resolves.toEqual(expect.objectContaining(EMPTY_DATA));
  });

  it('reads back the shared cells a phone has seen, and none from data saved before them', async () => {
    const seenCells = { scores: { r: { p: { 0: 5 } } }, junk: {} };
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ seenCells }));
    expect((await loadDataset(false)).seenCells).toEqual(seenCells);
    storage.getItem.mockResolvedValueOnce(JSON.stringify({}));
    expect((await loadDataset(false)).seenCells).toBeNull();
  });

  it('writes and clears the selected dataset namespace', async () => {
    const data = buildDemoDataset(123);
    await saveDataset(true, data);
    const saved = JSON.parse(storage.setItem.mock.calls[0][1]);
    expect(storage.setItem.mock.calls[0][0]).toBe('press:demo:data');
    expect(saved).toMatchObject({ version: expect.any(Number), groups: data.groups });

    await clearDataset(false);
    expect(storage.removeItem).toHaveBeenCalledWith('press:live:data');
  });
});

describe('whether a dataset holds data of its own (#485)', () => {
  const demo = buildDemoDataset(123);
  const mark = {
    id: 'm1',
    roundId: demo.rounds[0].id,
    hole: 1,
    position: { lat: 32.9, lng: -117.25 },
    accuracy: null,
    at: 1,
    kind: 'full',
    clubId: null,
  };
  it.each([
    ['a group', { groups: demo.groups.slice(0, 1) }],
    ['a course', { courses: demo.courses.slice(0, 1) }],
    ['a round', { rounds: demo.rounds.slice(0, 1) }],
    ['an outing', { outings: demo.outings.slice(0, 1) }],
    ['a bag', { clubs: [{ id: 'c1', name: 'Driver', carry: 235 }] }],
    ['a usual score', { usualScore: '80s' }],
    ['a mark', { marks: [mark] }],
  ])('counts %s alone', async (_what, data) => {
    expect(Object.values(data)[0]).not.toEqual([]);
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ version: STORAGE_VERSION, ...data }));
    await expect(datasetHoldsData(false)).resolves.toBe(true);
    expect(storage.getItem).toHaveBeenCalledWith('press:live:data');
  });

  it.each([
    ['nothing stored', null],
    ['a blob saved empty', JSON.stringify({ version: STORAGE_VERSION, ...EMPTY_DATA })],
    ['an unreadable blob', '{not json'],
  ])('counts %s as nothing', async (_what, raw) => {
    storage.getItem.mockResolvedValueOnce(raw);
    await expect(datasetHoldsData(false)).resolves.toBe(false);
  });
});

describe('settings persistence', () => {
  it('uses the fallback for missing, invalid, and unreadable settings', async () => {
    storage.getItem.mockResolvedValueOnce(null);
    await expect(loadSettings(fallback)).resolves.toBe(fallback);
    storage.getItem.mockResolvedValueOnce('{broken');
    await expect(loadSettings(fallback)).resolves.toBe(fallback);
    storage.getItem.mockRejectedValueOnce(new Error('disk'));
    await expect(loadSettings(fallback)).resolves.toBe(fallback);
  });

  it('validates the mode and defaults absent pointers', async () => {
    storage.getItem.mockResolvedValueOnce(
      JSON.stringify({ demoMode: 'yes', activeGroupId: 'g', activeRoundId: undefined, activeOutingId: 'o' }),
    );
    await expect(loadSettings(fallback)).resolves.toEqual({
      demoMode: false,
      activeGroupId: 'g',
      activeRoundId: null,
      activeOutingId: 'o',
    });

    storage.getItem.mockResolvedValueOnce(JSON.stringify({ demoMode: true }));
    await expect(loadSettings(fallback)).resolves.toEqual({
      demoMode: true,
      activeGroupId: null,
      activeRoundId: null,
      activeOutingId: null,
    });
  });

  it('writes settings', async () => {
    await saveSettings(fallback);
    expect(storage.setItem).toHaveBeenCalledWith('press:settings', JSON.stringify(fallback));
  });
});

describe('theme choice persistence', () => {
  it('is the default when nothing is saved or the blob is unreadable', async () => {
    storage.getItem.mockResolvedValueOnce(null);
    await expect(loadThemeChoice()).resolves.toEqual({ base: 'dark', accent: 'green' });
    storage.getItem.mockResolvedValueOnce('{not json');
    await expect(loadThemeChoice()).resolves.toEqual({ base: 'dark', accent: 'green' });
    storage.getItem.mockResolvedValueOnce('null');
    await expect(loadThemeChoice()).resolves.toEqual({ base: 'dark', accent: 'green' });
  });

  it('reads a saved choice back, and replaces an unknown part with the default', async () => {
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ base: 'lightContrast', accent: 'violet' }));
    await expect(loadThemeChoice()).resolves.toEqual({ base: 'lightContrast', accent: 'violet' });
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ base: 'sepia', accent: 'gold' }));
    await expect(loadThemeChoice()).resolves.toEqual({ base: 'dark', accent: 'gold' });
    expect(storage.getItem).toHaveBeenCalledWith('press:theme');
  });

  it('writes the choice under its own key', async () => {
    await saveThemeChoice({ base: 'light', accent: 'blue' });
    expect(storage.setItem).toHaveBeenCalledWith('press:theme', JSON.stringify({ base: 'light', accent: 'blue' }));
  });
});

describe('the notice before a first scan (#385)', () => {
  it('is seen once it is saved, and not before, or when storage can’t say', async () => {
    storage.getItem.mockResolvedValueOnce(null);
    await expect(loadScanNoticeSeen()).resolves.toBe(false);
    await saveScanNoticeSeen();
    expect(storage.setItem).toHaveBeenCalledWith('press:scan-notice', 'seen');
    storage.getItem.mockResolvedValueOnce('seen');
    await expect(loadScanNoticeSeen()).resolves.toBe(true);
    storage.getItem.mockRejectedValueOnce(new Error('storage is unavailable'));
    await expect(loadScanNoticeSeen()).resolves.toBe(false);
  });
});
