import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import JoinScreen from '../../app/join';
import OutingScreen from '../../app/outing';
import { makeCourse, makeOuting, makePlayer, makeRound } from '../../domain/factory';
import type { Course, Group, Outing, Round } from '../../domain/types';
import { pushSnapshot } from '../../sync/remote';
import { toRows } from '../../sync/rows';
import { accountGone } from '../../sync/supabase';
import { AppStoreProvider, useStore, type AppStore } from '../AppStore';
import { saveSettings } from '../persistence';
import { MemoryServer } from './memory-server';

/**
 * One account signed in on two phones (#531).
 *
 * Each phone is its own saved storage, and both share one server. The store, its saving and
 * loading, the sync hook and the push are the real ones, so each test is what a golfer does:
 * something on phone A, then phone B opened, then what each shows and what the account holds.
 */

const mockServer = new MemoryServer();

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
let mockAuth = { status: 'signed-in', email: 'ann@example.com', signOut: jest.fn() };
jest.mock('../../auth/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('../../sync/suggestions', () => ({ editCourse: jest.fn(), isAdmin: jest.fn(() => Promise.resolve(false)) }));
jest.mock('../../sync/supabase', () => ({
  accountGone: jest.fn(() => Promise.resolve(false)),
  deleteAccount: jest.fn(),
  isSupabaseConfigured: () => true,
  getSupabase: () => mockServer,
  requireUserId: () => Promise.resolve(mockServer.account),
  // As the server leaves things: sharing and joining each add the account to the outing's members.
  hostOuting: (outingId: string) => {
    mockJoin(outingId);
    return Promise.resolve({ outingId, joinCode: 'ABC123' });
  },
  joinOuting: () => {
    const outingId = mockServer.rows('outings')[0].id as string;
    mockJoin(outingId);
    return Promise.resolve({ outingId });
  },
}));
const mockJoin = (outingId: string) =>
  mockServer.set('outing_members', [...mockServer.rows('outing_members'), { outing_id: outingId, user_id: mockServer.account, owner_id: mockServer.account }]);

/** The screen that's open, for the tests that need one. */
let mockPath: string | null = null;
let mockGo: (path: string) => void = () => {};
const mockRouter = { replace: (path: string) => mockGo(path), setParams: () => mockGo(mockPath!.split('?')[0]), push: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => Object.fromEntries(new URLSearchParams(mockPath?.split('?')[1])),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));

let store: AppStore;

function Probe() {
  const value = useStore();
  React.useEffect(() => {
    store = value;
  }, [value]);
  return null;
}

/** The open screen, if a test has opened one. */
function OpenScreen() {
  const [path, setPath] = React.useState(mockPath);
  React.useEffect(() => {
    mockGo = (next) => {
      mockPath = next;
      setPath(next);
    };
  }, []);
  if (path === null) return null;
  return path.startsWith('/join') ? <JoinScreen /> : <OutingScreen />;
}

/** C is one nobody has signed in on yet. */
type Phone = 'A' | 'B' | 'C';
/** What each phone has saved. */
const saved = new Map<Phone, [string, string][]>();

/** In short steps, because what a sync hands the store is only rendered, and so saved, once an `act` ends. */
async function wait(ms: number) {
  for (let passed = 0; passed < ms; passed += 500) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(500);
    });
  }
}

/** Starts the app on this phone, on whatever it last saved. */
async function start(phone: Phone) {
  await AsyncStorage.clear();
  await saveSettings({ demoMode: false, activeGroupId: null, activeRoundId: null, activeOutingId: null });
  for (const [key, value] of saved.get(phone) ?? []) await AsyncStorage.setItem(key, value);
  await render(
    <AppStoreProvider>
      <Probe />
      <OpenScreen />
    </AppStoreProvider>,
  );
}

/** Closes the app: what it saved is all that's left of it. */
async function close(phone: Phone) {
  const keys = await AsyncStorage.getAllKeys();
  saved.set(phone, (await AsyncStorage.multiGet(keys)) as [string, string][]);
  await cleanup();
}

function syncedByNow() {
  if (store.sync.status !== 'synced') throw new Error(`Not synced: ${store.sync.status}, ${store.sync.message}`);
}

/** Opens Press on this phone, lets it sync, does something, lets that sync, and closes it. */
async function on(phone: Phone, change?: () => void) {
  await start(phone);
  await wait(10_000);
  syncedByNow();
  if (change) {
    await act(async () => change());
    await wait(10_000);
    syncedByNow();
  }
  await close(phone);
}

/** The same with no signal: saved on the phone, and closed before any of it could sync. */
async function offline(phone: Phone, change: () => void) {
  mockServer.goOffline();
  await start(phone);
  await wait(1000);
  await act(async () => change());
  await wait(1000);
  await close(phone);
  mockServer.goOnline();
}

/** Opens Press on this phone as it was before the other did its part, which the account has since. */
async function openSinceBefore(phone: Phone, partOnTheOther: () => Promise<void>) {
  const before = mockServer.copy();
  await partOnTheOther();
  const after = mockServer.copy();
  mockServer.restore(before);
  await start(phone);
  await wait(10_000);
  syncedByNow();
  mockServer.restore(after);
}

/** What React Native tells the app about going to the background and coming back. */
const appStateListeners = new Set<(state: AppStateStatus) => void>();

async function goThrough(...states: AppStateStatus[]) {
  for (const state of states) await act(async () => appStateListeners.forEach((listener) => listener(state)));
}

/** Leaves Press open in the background for this long, as iOS reports it. No timer runs meanwhile. */
async function leaveFor(minutes: number) {
  await goThrough('inactive', 'background');
  jest.setSystemTime(Date.now() + minutes * 60_000);
}

const comeBack = () => goThrough('inactive', 'active');

async function comeBackAfter(minutes: number) {
  await leaveFor(minutes);
  await comeBack();
}

/** The tables the server is asked for from now on, while it answers as ever. */
function whatIsAsked(): string[] {
  const asked: string[] = [];
  mockServer.goOffline((table) => {
    asked.push(table);
    return false;
  });
  return asked;
}

/** Does something on phone A, which has been open since before B did its part. */
async function onOpenA(partOnB: () => Promise<void>, change: () => void) {
  await openSinceBefore('A', partOnB);
  await act(async () => change());
  await wait(10_000);
  syncedByNow();
  await close('A');
}

/** Does something on this phone and closes it once the sync has failed, with every write to `table` refused. */
async function cutShort(phone: Phone, table: string, change: () => void) {
  await start(phone);
  await wait(10_000);
  mockServer.goOffline((asked, writing) => writing && asked === table);
  await act(async () => change());
  await wait(10_000);
  await close(phone);
  mockServer.goOnline();
}

/** What a phone holds, read without letting it sync. */
async function look<T>(phone: Phone, read: (store: AppStore) => T): Promise<T> {
  mockServer.goOffline();
  await start(phone);
  await wait(1000);
  const seen = read(store);
  await close(phone);
  mockServer.goOnline();
  return seen;
}

/** What a phone holds straight after its first sync, before the push that follows pulls anything shared. */
async function arriving<T>(phone: Phone, read: (store: AppStore) => T): Promise<T> {
  await start(phone);
  await wait(1000);
  syncedByNow();
  const seen = read(store);
  await close(phone);
  return seen;
}

/** The same thing read off each phone, to say what both show. */
const both = async <T,>(read: (store: AppStore) => T): Promise<[a: T, b: T]> => [await look('A', read), await look('B', read)];

/** Rewrites what a phone has saved, for a state only an older version or another account's doing leaves. */
function rewrite(phone: Phone, change: (blob: Record<string, unknown>) => void) {
  const entries = saved.get(phone)!;
  const at = entries.findIndex(([, value]) => value.includes('"rounds"'));
  const blob = JSON.parse(entries[at][1]);
  change(blob);
  entries[at][1] = JSON.stringify(blob);
}

const ids = (items: { id?: unknown }[]) => items.map((item) => item.id as string).sort();
const carries = (s: AppStore) => Object.fromEntries(s.clubs.map((c) => [c.name, c.carry]));
const roundsOnServer = () => ids(mockServer.rows('rounds'));

let course: Course;
let group: Group;
let first: Round;

const newRound = (playing: string[] = group.players.map((p) => p.id)) => makeRound(group, course, playing);

/** A group of four with one posted round, on both phones and on the account. */
beforeEach(async () => {
  jest.useFakeTimers();
  appStateListeners.clear();
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    const heard = listener as (state: AppStateStatus) => void;
    appStateListeners.add(heard);
    return { remove: () => appStateListeners.delete(heard) } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  mockServer.reset();
  mockAuth = { ...mockAuth, status: 'signed-in' };
  jest.mocked(accountGone).mockResolvedValue(false);
  saved.clear();
  mockPath = null;
  course = makeCourse('Pine Hollow');
  await on('A', () => {
    store.createCourse(course);
    const made = store.createGroup('Saturday Dogs');
    const players = ['Ann', 'Ben', 'Cal', 'Dee'].map((name, i) => makePlayer(name, i));
    players.forEach((player) => store.addPlayer(made.id, player));
    group = { ...made, players, youId: players[0].id };
    first = newRound();
    store.startRound(first);
    store.completeRound(first.id);
  });
  await on('B');
});

afterEach(() => {
  jest.useRealTimers();
});

const roundOf = (id: string) => (s: AppStore) => s.rounds.find((r) => r.id === id);
const playersOf = (s: AppStore) => s.groups.find((g) => g.id === group.id)?.players ?? [];

/** A round being played, open on both phones and on the account. */
async function liveOnBoth(): Promise<Round> {
  const live = newRound();
  await on('A', () => store.startRound(live));
  await on('B', () => store.setActiveRound(live.id));
  return live;
}

/** A shared outing's one card, open on both phones. */
async function sharedCard(): Promise<Round> {
  let outing!: Outing;
  let card!: Round;
  await on('A', () => {
    card = newRound();
    outing = makeOuting(group, course, { name: 'Society Saturday', field: card.playerIds, teeFormat: 'sequential' });
    card = { ...card, outingId: outing.id };
    store.startOuting({ ...outing, roundIds: [card.id] }, [card]);
  });
  mockServer.set('outing_members', [{ outing_id: outing.id, user_id: 'ann', owner_id: 'ann' }]);
  await on('B', () => store.setActiveRound(card.id));
  return card;
}

/** Another golfer's account enters a score on the card. The box stays the organiser's, as the server keeps it. */
function theyScore(card: Round, hole: number, strokes: number) {
  const box = mockServer.rows('scores').find((r) => r.round_id === card.id && r.player_id === card.playerIds[1] && r.hole === hole);
  if (!box) throw new Error('No box to score in');
  mockServer.set('scores', mockServer.rows('scores').map((r) => (r === box ? { ...r, strokes } : r)));
}
const onServer = (card: Round, hole: number) =>
  mockServer.rows('scores').find((r) => r.round_id === card.id && r.player_id === card.playerIds[1] && r.hole === hole)?.strokes;
const theirs = (card: Round, hole: number) => roundOf(card.id)(store)?.scores[card.playerIds[1]][hole] ?? null;

/** B open on the card, with its syncs at start done. */
async function watching(): Promise<Round> {
  const card = await sharedCard();
  await start('B');
  await wait(10_000);
  syncedByNow();
  return card;
}

describe('a round', () => {
  it('posted on one phone is still on the account after the other opens, and on both phones', async () => {
    const posted = newRound();
    await on('A', () => {
      store.startRound(posted);
      store.completeRound(posted.id);
    });

    await on('B');

    const all = [first.id, posted.id].sort();
    expect(roundsOnServer()).toEqual(all);
    await on('A');
    expect(await both((s) => ids(s.rounds))).toEqual([all, all]);
  });

  it('started on one phone can be carried on from the other', async () => {
    const live = newRound();
    await on('A', () => {
      store.startRound(live);
      store.setScore(live.playerIds[0], 0, 4);
    });

    await on('B', () => {
      expect(roundOf(live.id)(store)?.status).toBe('active');
      expect(store.round).toBeNull();
      store.setActiveRound(live.id);
    });
    await on('B', () => store.setScore(live.playerIds[0], 1, 5));

    await on('A');
    expect((await both(roundOf(live.id))).map((r) => r?.scores[live.playerIds[0]].slice(0, 2))).toEqual([[4, 5], [4, 5]]);
  });

  it('posted on one phone closes on the other, where it was open', async () => {
    const live = await liveOnBoth();
    expect(await look('B', (s) => s.activeRoundId)).toBe(live.id);
    await on('A', () => store.completeRound(live.id));

    await on('B');

    expect(await look('B', (s) => [s.activeRoundId, s.openRoundIds, roundOf(live.id)(s)?.status])).toEqual([null, [], 'completed']);
  });

  it('posted, and opened again to look at, stays open when something else has changed', async () => {
    await on('B', () => store.setActiveRound(first.id));
    await on('A', () => store.deleteRound(first.id));
    const posted = newRound();
    await on('A', () => {
      store.startRound(posted);
      store.completeRound(posted.id);
    });
    await on('B', () => store.setActiveRound(posted.id));
    await on('A', () => store.updateGroup(group.id, { name: 'The Dogs' }));
    await on('B');
    expect(await look('B', (s) => [s.openRoundIds, s.groups[0].name])).toEqual([[posted.id], 'The Dogs']);
  });

  it('posted on one phone stays posted when the other changed its stakes', async () => {
    const live = await liveOnBoth();
    await on('A', () => store.completeRound(live.id));
    await offline('B', () => store.setStake('skins', 700));

    await on('B');
    await on('A');

    expect((await both(roundOf(live.id))).map((r) => [r?.status, r?.games.skins.stake])).toEqual([['completed', 700], ['completed', 700]]);
  });

  it('deleted on one phone goes from the other', async () => {
    await on('A', () => store.deleteRound(first.id));
    await on('B');
    expect(roundsOnServer()).toEqual([]);
    expect(await both((s) => s.rounds)).toEqual([[], []]);
  });

  it.each<[string, Phone, Phone]>([
    ['the phone it was posted on', 'A', 'B'],
    ['the other phone', 'B', 'A'],
  ])('deleted with no signal on %s, before the app was closed, is deleted from the account at the next start', async (_name, phone, other) => {
    await offline(phone, () => store.deleteRound(first.id));
    expect(roundsOnServer()).toEqual([first.id]);
    await on(phone);
    expect(roundsOnServer()).toEqual([]);
    await on(other);
    expect(await both((s) => s.rounds)).toEqual([[], []]);
  });

  it.each<[string, Phone, Phone]>([
    ['deleted first, then scored on the phone that syncs last', 'A', 'B'],
    ['scored first, then deleted on the phone that syncs last', 'B', 'A'],
  ])('%s is kept on both', async (_name, deletes, scores) => {
    const live = await liveOnBoth();
    const ann = live.playerIds[0];
    const remove = () => store.deleteRound(live.id);
    const score = () => store.setScore(ann, 0, 4);
    await on('A', deletes === 'A' ? remove : score);
    await offline('B', scores === 'B' ? score : remove);

    await on('B');
    await on('A');

    expect((await both(roundOf(live.id))).map((r) => r?.scores[ann][0])).toEqual([4, 4]);
  });

  it.each<[string, (id: string) => void, (s: AppStore) => unknown, unknown]>([
    ['a junk claim', () => store.toggleJunk(0, group.players[0].id, 'sandie'), (s) => Object.keys(s.rounds[0].junk).length, 1],
    ['a Wolf pick', () => store.setWolfPick(0, group.players[0].id, null), (s) => s.rounds[0].wolfPicks.length, 1],
    ['a mark', (id) => store.markBall(id, 0, { position: { lat: 32.9, lng: -117.2 }, accuracy: 4 }, { kind: 'partial' }), (s) => s.marks.length, 1],
  ])('deleted on one phone is kept when all the other added was %s, whichever syncs last', async (_name, add, read, expected) => {
    for (const adds of ['A', 'B'] as const) {
      const live = await liveOnBoth();
      await on('A', () => (adds === 'A' ? add(live.id) : store.deleteRound(live.id)));
      await offline('B', () => (adds === 'B' ? add(live.id) : store.deleteRound(live.id)));
      await on('B');
      await on('A');
      const kept = (s: AppStore) => read({ ...s, rounds: s.rounds.filter((r) => r.id === live.id) });
      expect(await both(kept)).toEqual([expected, expected]);
      await on('A', () => store.deleteRound(live.id));
      await on('B');
    }
  });

  it('keeps the scores each phone entered on different holes, a cleared one too, and the last to sync where both changed one', async () => {
    const live = newRound();
    const [ann, ben] = live.playerIds;
    await on('A', () => {
      store.startRound(live);
      store.setScore(ann, 0, 4);
      store.setScore(ben, 0, 6);
    });
    await on('B', () => store.setActiveRound(live.id));
    await on('A', () => {
      store.setScore(ann, 1, 5);
      store.setScore(ann, 2, 3);
      store.setScore(ben, 0, null);
    });
    await offline('B', () => {
      store.setScore(ann, 2, 7);
      store.setScore(ann, 3, 6);
    });

    await on('B');
    await on('A');

    for (const round of await both(roundOf(live.id))) {
      expect(round?.scores[ann].slice(0, 4)).toEqual([4, 5, 7, 6]);
      expect(round?.scores[ben][0]).toBeNull();
    }
  });

  it('keeps junk and Wolf picks hole by hole the same way', async () => {
    const live = newRound();
    const [ann, ben] = live.playerIds;
    await on('A', () => {
      store.startRound(live);
      store.toggleJunk(0, ann, 'sandie');
      store.setWolfPick(0, ann, ben);
    });
    await on('B', () => store.setActiveRound(live.id));
    await on('A', () => {
      store.toggleJunk(0, ann, 'sandie');
      store.setWolfPick(1, ben, null);
    });
    await offline('B', () => {
      store.toggleJunk(1, ben, 'greenie');
      store.setWolfPick(0, ann, null);
    });

    await on('B');
    await on('A');

    for (const round of await both(roundOf(live.id))) {
      expect(Object.keys(round!.junk)).toEqual([`1:${ben}:greenie`]);
      expect([...round!.wolfPicks].sort((a, b) => a.hole - b.hole)).toEqual([
        expect.objectContaining({ hole: 0, wolf: ann, partner: null }),
        expect.objectContaining({ hole: 1, wolf: ben, partner: null }),
      ]);
    }
  });

  it('takes its players and games from one phone, never a mix', async () => {
    const live = await liveOnBoth();
    await on('A', () => store.setRoundPlayers(live.playerIds.slice(0, 3)));
    await offline('B', () => store.setStake('skins', 700));

    await on('B');
    await on('A');

    expect((await both(roundOf(live.id))).map((r) => [r?.playerIds, r?.games.skins.stake])).toEqual([[live.playerIds, 700], [live.playerIds, 700]]);
  });

  it.each<[string, () => string[]]>([
    ['added', () => group.players.map((p) => p.id)],
    ['swapped', () => [0, 1, 3].map((i) => group.players[i].id)],
  ])('keeps a player %s with no signal on the phone that then syncs', async (_name, players) => {
    const live = newRound(group.players.slice(0, 3).map((p) => p.id));
    await on('A', () => store.startRound(live));
    await on('B', () => store.setActiveRound(live.id));
    await offline('B', () => store.setRoundPlayers(players()));
    await on('B');
    await on('A');
    expect((await both(roundOf(live.id))).map((r) => r?.playerIds)).toEqual([players(), players()]);
  });

  it('has the scores of exactly the players in its set-up, whichever phone that came from', async () => {
    const [ann, , , dee] = group.players.map((p) => p.id);
    const three = group.players.slice(0, 3).map((p) => p.id);
    const deesScores = () => mockServer.rows('scores').filter((row) => row.player_id === dee && row.round_id !== first.id && row.strokes !== null);

    // Dee is dropped on A. B, whose set-up wins, still has her and her score.
    const dropped = newRound();
    await on('A', () => {
      store.startRound(dropped);
      store.setScore(dee, 0, 5);
    });
    await on('B', () => store.setActiveRound(dropped.id));
    await on('A', () => store.setRoundPlayers(three));
    await offline('B', () => store.setStake('skins', 700));
    await on('B');
    await on('A');
    expect((await both(roundOf(dropped.id))).map((r) => [r?.playerIds.length, r?.scores[dee]?.[0]])).toEqual([[4, 5], [4, 5]]);
    await on('A', () => store.deleteRound(dropped.id));
    await on('B');

    // Dee is added on A and scored. B, whose set-up wins, never had her.
    const added = newRound(three);
    await on('A', () => store.startRound(added));
    await on('B', () => store.setActiveRound(added.id));
    await on('A', () => {
      store.setRoundPlayers(group.players.map((p) => p.id));
      store.setScore(dee, 0, 5);
      store.setScore(ann, 0, 4);
    });
    await offline('B', () => store.setStake('skins', 700));
    await on('B');
    expect(deesScores()).toEqual([]);
    await on('A');
    expect((await both(roundOf(added.id))).map((r) => [r?.playerIds.length, r?.scores[ann][0], r?.scores[dee]])).toEqual([[3, 4, undefined], [3, 4, undefined]]);
    expect(deesScores()).toEqual([]);
  });

  it('being typed in from a card on one phone closes there when it is deleted on the other', async () => {
    const card = newRound();
    await on('B', () => store.startCard(card));
    await on('A', () => store.deleteRound(card.id));
    await on('B');
    expect(await look('B', (s) => [s.cardRoundId, ids(s.rounds)])).toEqual([null, [first.id]]);
  });

  it('keeps the marks made on both phones, and drops them with the round', async () => {
    const live = await liveOnBoth();
    const mark = (hole: number) => store.markBall(live.id, hole, { position: { lat: 32.9, lng: -117.2 }, accuracy: 4 }, { kind: 'partial' });
    await on('A', () => mark(0));
    await offline('B', () => mark(1));

    await on('B');
    await on('A');
    expect(await both((s) => s.marks.map((m) => m.hole).sort())).toEqual([[0, 1], [0, 1]]);

    await on('A', () => store.deleteRound(live.id));
    await on('B');
    expect(await both((s) => s.marks)).toEqual([[], []]);
    expect(mockServer.rows('marks')).toEqual([]);
  });

  it.each([
    ['this account added', undefined],
    ['someone else added', 'carl'],
  ])('brings the course it was played on, one %s, to a phone without it', async (_name, createdBy) => {
    const away = { ...makeCourse('Away Links'), ...(createdBy ? { createdBy } : {}) };
    if (createdBy) {
      mockServer.account = createdBy;
      await pushSnapshot(toRows({ groups: [], courses: [away], rounds: [], outings: [], clubs: [], marks: [] }));
      mockServer.account = 'ann';
    }
    const played = makeRound(group, away);
    await on('A', () => {
      if (createdBy) store.addLibraryCourse(away);
      else store.createCourse(away);
      store.startRound(played);
      store.completeRound(played.id);
    });

    await on('B');

    const onB = await look('B', (s) => ({ round: roundOf(played.id)(s), course: s.courses.find((c) => c.id === away.id) }));
    expect(onB.round?.courseId).toBe(away.id);
    expect(onB.course?.tees[0].holes).toHaveLength(18);
    expect(onB.course?.createdBy).toBe(createdBy);
  });
});

describe('groups, players and outings', () => {
  it('added on one phone come to the other', async () => {
    let sunday!: Group;
    await on('A', () => {
      sunday = store.createGroup('Sunday Cats');
      store.addPlayer(group.id, makePlayer('Eve', 4));
    });
    await on('B');
    expect(ids(mockServer.rows('groups'))).toEqual([group.id, sunday.id].sort());
    expect(await look('B', (s) => [ids(s.groups), playersOf(s).map((p) => p.name)])).toEqual([
      [group.id, sunday.id].sort(),
      ['Ann', 'Ben', 'Cal', 'Dee', 'Eve'],
    ]);
  });

  it('keep a name changed on one phone and a handicap changed on the other', async () => {
    const [, ben, cal] = group.players;
    await on('A', () => {
      store.updatePlayer(group.id, ben.id, { name: 'Benny' });
      store.updateGroup(group.id, { name: 'The Dogs' });
    });
    await offline('B', () => store.updatePlayer(group.id, cal.id, { handicapIndex: 12.4 }));

    await on('B');
    await on('A');

    for (const [name, players] of await both((s) => [s.groups[0].name, playersOf(s)] as const)) {
      expect(name).toBe('The Dogs');
      expect(players.map((p) => p.name)).toEqual(['Ann', 'Benny', 'Cal', 'Dee']);
      expect(players[2].handicapIndex).toBe(12.4);
    }
  });

  it('removed on one phone go from the other', async () => {
    let sunday!: Group;
    await on('A', () => (sunday = store.createGroup('Sunday Cats')));
    await on('B', () => store.setActiveGroup(sunday.id));
    await on('A', () => {
      store.deleteGroup(sunday.id);
      store.removePlayer(group.id, group.players[3].id);
    });

    await on('B');

    expect(await both((s) => [ids(s.groups), playersOf(s).length, s.activeGroupId])).toEqual([
      [[group.id], 3, group.id],
      [[group.id], 3, group.id],
    ]);
  });

  it.each<[string, Phone]>([
    ['the phone that syncs first', 'A'],
    ['the phone that syncs last', 'B'],
  ])('brings a group deleted on %s back for a round played with it since, with only the players it needs', async (_name, deletes) => {
    const three = group.players.slice(0, 3).map((p) => p.id);
    // Another group, so the account isn't left looking erased.
    await on('A', () => store.createGroup('Sunday Cats'));
    await on('B');
    const since = newRound(three);
    const remove = () => store.deleteGroup(group.id);
    const play = () => {
      store.startRound(since);
      store.completeRound(since.id);
    };
    await on('A', deletes === 'A' ? remove : play);
    await offline('B', deletes === 'A' ? play : remove);

    await on('B');
    await on('A');

    expect(roundsOnServer()).toEqual([since.id]);
    expect(await both((s) => [ids(s.rounds), playersOf(s).map((p) => p.id)])).toEqual([
      [[since.id], three],
      [[since.id], three],
    ]);
  });

  it('keep a group deleted on one phone and renamed on the other', async () => {
    await on('A', () => store.createGroup('Sunday Cats'));
    await on('B');
    await on('A', () => store.deleteGroup(group.id));
    await offline('B', () => store.updateGroup(group.id, { name: 'The Dogs' }));
    await on('B');
    await on('A');
    expect(await both((s) => s.groups.find((g) => g.id === group.id)?.name)).toEqual(['The Dogs', 'The Dogs']);
  });

  it('make someone in it "you" when a group comes back for a round its owner sat out', async () => {
    const others = group.players.slice(1).map((p) => p.id);
    const since = newRound(others);
    await on('A', () => {
      store.createGroup('Sunday Cats');
      store.deleteGroup(group.id);
    });
    await offline('B', () => {
      store.startRound(since);
      store.completeRound(since.id);
    });
    await on('B');
    await on('A');
    expect(await both((s) => s.groups.find((g) => g.id === group.id)?.youId)).toEqual([others[0], others[0]]);
  });

  it('take a group away with its outing, deleted with no signal', async () => {
    await outingOnA();
    await on('B');
    await on('A', () => store.createGroup('Sunday Cats'));
    await offline('B', () => store.deleteGroup(group.id));
    await on('B');
    await on('A');
    expect([roundsOnServer(), mockServer.rows('outings')]).toEqual([[], []]);
    expect(await both((s) => [s.groups.map((g) => g.name), s.rounds, s.outings])).toEqual([
      [['Sunday Cats'], [], []],
      [['Sunday Cats'], [], []],
    ]);
  });

  it.each<[string, Phone]>([
    ['the phone that syncs first', 'A'],
    ['the phone that syncs last', 'B'],
  ])('bring back a whole day, deleted on %s, when one of its cards was scored since', async (_name, deletes) => {
    const outing = await outingOnA();
    const [, card] = await look('A', (s) => s.outings[0].roundIds);
    const cal = group.players[2].id;
    await on('B');
    await on('A', () => store.createGroup('Sunday Cats'));
    const remove = () => store.deleteGroup(group.id);
    const score = () => {
      store.setActiveRound(card);
      store.setScore(cal, 0, 4);
    };
    await on('A', deletes === 'A' ? remove : score);
    await offline('B', deletes === 'A' ? score : remove);

    await on('B');
    await on('A');

    for (const day of await both((s) => ({ outing: s.outings.find((o) => o.id === outing.id), rounds: ids(s.rounds), players: playersOf(s).length, score: roundOf(card)(s)?.scores[cal][0] }))) {
      expect(day.outing?.field).toHaveLength(4);
      expect(day.rounds).toEqual([...day.outing!.roundIds].sort());
      expect([day.rounds.length, day.players, day.score]).toEqual([2, 4, 4]);
    }
  });

  it('take one card of a day away when only that was deleted', async () => {
    await outingOnA();
    const [kept, gone] = await look('A', (s) => s.outings[0].roundIds);
    await on('B');
    await on('A', () => store.deleteRound(gone));
    await on('B');
    expect(await both((s) => [ids(s.rounds), s.outings.length])).toEqual([
      [[first.id, kept].sort(), 1],
      [[first.id, kept].sort(), 1],
    ]);
  });

  /** Hosts the outing, as sharing it does, so its cards keep the shared rules. */
  const host = (outing: Outing) => mockServer.set('outing_members', [{ outing_id: outing.id, user_id: 'ann', owner_id: 'ann' }]);

  it("take a shared day away for good, though a guest's score and junk are on it", async () => {
    const outing = await outingOnA();
    const [card] = await look('A', (s) => s.outings[0].roundIds);
    const ann = group.players[0].id;
    host(outing);
    // Ben, a guest, corrects a box of hers, which stays hers, and claims junk, which is his.
    mockServer.set('scores', mockServer.rows('scores').map((row) => (row.round_id === card && row.player_id === ann && row.hole === 0 ? { ...row, strokes: 6 } : row)));
    mockServer.set('junk', [{ round_id: card, hole: 0, player_id: ann, kind: 'sandie', owner_id: 'ben' }]);
    await on('A', () => store.createGroup('Sunday Cats'));
    expect(await look('A', (s) => [roundOf(card)(s)?.scores[ann][0], Object.keys(roundOf(card)(s)!.junk)])).toEqual([6, [`0:${ann}:sandie`]]);

    await offline('A', () => store.deleteGroup(group.id));
    await on('A');

    expect([roundsOnServer(), mockServer.rows('outings')]).toEqual([[], []]);
    expect(await look('A', (s) => [s.rounds, s.outings, s.groups.length])).toEqual([[], [], 1]);
  });

  it("take a shared day away for good when Press was closed as soon as a guest's score came in", async () => {
    const outing = await outingOnA();
    const [card] = await look('A', (s) => s.outings[0].roundIds);
    const ann = group.players[0].id;
    host(outing);
    await on('A', () => store.createGroup('Sunday Cats'));
    mockServer.set('scores', mockServer.rows('scores').map((row) => (row.round_id === card && row.player_id === ann && row.hole === 0 ? { ...row, strokes: 6 } : row)));
    await start('A');
    for (let i = 0; i < 20 && roundOf(card)(store)?.scores[ann][0] !== 6; i += 1) await wait(500);
    expect(roundOf(card)(store)?.scores[ann][0]).toBe(6);
    // Long enough to save it, not to sync again.
    await wait(500);
    await close('A');

    await offline('A', () => store.deleteGroup(group.id));
    await on('A');

    expect([roundsOnServer(), mockServer.rows('outings')]).toEqual([[], []]);
  });

  it("bring a player added to a shared card, and their score, to the organiser's other phone", async () => {
    const outing = await outingOnA();
    const [card] = await look('A', (s) => s.outings[0].roundIds);
    const [ann, ben, cal] = group.players.map((p) => p.id);
    host(outing);
    await on('B');
    await on('A', () => {
      store.setActiveRound(card);
      store.setRoundPlayers([ann, ben, cal]);
      store.setScore(cal, 0, 5);
    });
    expect(await arriving('B', (s) => [roundOf(card)(s)?.playerIds, roundOf(card)(s)?.scores[cal]?.[0]])).toEqual([[ann, ben, cal], 5]);
  });

  it('keep a handicap changed on one phone while the other played a round with them', async () => {
    const ben = group.players[1];
    const since = newRound();
    await on('A', () => {
      store.startRound(since);
      store.completeRound(since.id);
    });
    await offline('B', () => store.updatePlayer(group.id, ben.id, { handicapIndex: 9.1 }));
    await on('B');
    await on('A');
    expect(await both((s) => playersOf(s)[1].handicapIndex)).toEqual([9.1, 9.1]);
  });

  it('bring a removed player back for a live round whose set-up still has them', async () => {
    const dee = group.players[3].id;
    await liveOnBoth();
    await on('A', () => store.removePlayer(group.id, dee));
    await offline('B', () => store.setStake('skins', 700));
    await on('B');
    await on('A');
    expect(await both((s) => playersOf(s).length)).toEqual([4, 4]);
  });

  it('bring a removed player back for a round they played since', async () => {
    const dee = group.players[3];
    const since = newRound();
    await on('A', () => store.removePlayer(group.id, dee.id));
    await offline('B', () => {
      store.startRound(since);
      store.completeRound(since.id);
    });

    await on('B');
    await on('A');

    expect(await both((s) => playersOf(s).map((p) => p.name))).toEqual([
      ['Ann', 'Ben', 'Cal', 'Dee'],
      ['Ann', 'Ben', 'Cal', 'Dee'],
    ]);
  });

  /** An outing with two playing groups, set up on A. */
  async function outingOnA(): Promise<Outing> {
    const outing = makeOuting(group, course, { name: 'Member-Guest' });
    const [a, b, c, d] = group.players.map((p) => p.id);
    const cards = [[a, b], [c, d]].map((playing, i) => makeRound(group, course, playing, { outingId: outing.id, name: `Group ${i + 1}` }));
    await on('A', () => {
      store.startOuting({ ...outing, roundIds: cards.map((card) => card.id) }, cards);
      store.setFieldGame('fieldSkins', { on: true, buyIn: 2000 });
    });
    return outing;
  }

  it('bring an outing with its field, pots and playing groups', async () => {
    const outing = await outingOnA();
    await on('B');
    const [onA, onB] = await both((s) => s.outings.find((o) => o.id === outing.id));
    expect(onB?.field).toEqual(outing.field);
    expect(onB?.fieldGames.fieldSkins).toMatchObject({ on: true, buyIn: 2000 });
    expect(onB?.roundIds).toEqual(onA?.roundIds);
    expect(onB?.roundIds).toHaveLength(2);

    // Playing order isn't in a row, so what changes elsewhere leaves the phone's.
    await on('A', () => {
      store.setActiveOuting(outing.id);
      store.setOutingGroups([...store.outingRounds].reverse().map((r) => ({ roundId: r.id, name: r.name, teeTime: r.teeTime, playerIds: r.playerIds })));
    });
    const reversed = await look('A', (s) => s.outings[0].roundIds);
    await on('B', () => {
      store.setActiveOuting(outing.id);
      store.setFieldGame('fieldSkins', { buyIn: 3000 });
    });
    expect(await arriving('A', (s) => [s.outings[0].roundIds, s.outings[0].fieldGames.fieldSkins.buyIn])).toEqual([reversed, 3000]);
  });

  it('close an outing on the phone that had it open once it is finished on the other', async () => {
    const outing = await outingOnA();
    await on('B', () => store.setActiveOuting(outing.id));
    await on('A', () => store.completeOuting(outing.id));
    await on('B');
    expect(await look('B', (s) => [s.activeOutingId, s.outings[0].status])).toEqual([null, 'completed']);
  });

  it('leave a detached outing and a group kept only on the phone where they are', async () => {
    const outing = await outingOnA();
    await on('B');
    // What a move notice leaves once the organiser's account has gone.
    rewrite('B', (blob) => {
      const outings = blob.outings as Outing[];
      const groups = blob.groups as Group[];
      blob.outings = outings.map((o) => ({ ...o, detached: true }));
      blob.groups = [...groups, { ...group, id: 'phone-only', name: 'Theirs', players: [], youId: null, phoneOnly: true }];
      blob.lastSynced = null;
    });

    await on('B', () => store.updateGroup(group.id, { name: 'The Dogs' }));
    await on('B');

    expect(await look('B', (s) => [s.outings.map((o) => [o.id, o.detached]), s.groups.map((g) => [g.id, g.phoneOnly])])).toEqual([
      [[outing.id, true]],
      [[group.id, undefined], ['phone-only', true]],
    ]);
    expect(mockServer.rows('groups').map((row) => row.id)).not.toContain('phone-only');
  });
});

describe('the bag, notes and courses', () => {
  it('keep a club added on one phone, a carry changed on the other, and a club removed', async () => {
    await on('A', () => {
      store.addClub('Driver');
      store.addClub('7 iron');
      store.addClub('Putter');
    });
    await on('B');
    const club = (name: string) => store.clubs.find((c) => c.name === name)!.id;
    await on('A', () => {
      store.addClub('3 wood');
      store.removeClub(club('Putter'));
    });
    await offline('B', () => store.setCarry(club('7 iron'), 155));

    await on('B');
    await on('A');

    expect(await both(carries)).toEqual([
      { Driver: null, '3 wood': null, '7 iron': 155 },
      { Driver: null, '3 wood': null, '7 iron': 155 },
    ]);
  });

  it.each<[string, Phone]>([
    ['the phone that syncs first', 'A'],
    ['the phone that syncs last', 'B'],
  ])('keep a club and a note, taken away on %s, that the other changed', async (_name, removes) => {
    await on('A', () => {
      store.addClub('7 iron');
      store.setNote(course.id, 1, 'Aim left.');
    });
    await on('B');
    const remove = () => {
      store.removeClub(store.clubs[0].id);
      store.setNote(course.id, 1, '');
    };
    const change = () => {
      store.setCarry(store.clubs[0].id, 155);
      store.setNote(course.id, 1, 'Aim right.');
    };
    await on('A', removes === 'A' ? remove : change);
    await offline('B', removes === 'A' ? change : remove);
    await on('B');
    await on('A');
    const kept = [{ '7 iron': 155 }, ['Aim right.']];
    expect(await both((s) => [carries(s), s.courses[0].notes.map((n) => n.text)])).toEqual([kept, kept]);
  });

  it('keep a carry changed on one phone when a club above it was removed on the other', async () => {
    const named = (name: string) => store.clubs.find((c) => c.name === name)!.id;
    await on('A', () => {
      store.addClub('Driver');
      store.addClub('7 iron');
    });
    await on('B');
    await on('A', () => store.setCarry(named('7 iron'), 155));
    await offline('B', () => store.removeClub(named('Driver')));
    await on('B');
    await on('A');
    expect(await both(carries)).toEqual([{ '7 iron': 155 }, { '7 iron': 155 }]);
  });

  it('bring back a removed club for a shot tracked with it since', async () => {
    await on('A', () => store.addClub('7 iron'));
    const live = await liveOnBoth();
    await on('A', () => store.removeClub(store.clubs[0].id));
    await offline('B', () => store.markBall(live.id, 0, { position: { lat: 32.9, lng: -117.2 }, accuracy: 4 }, { kind: 'full', clubId: store.clubs[0].id }));
    await on('B');
    await on('A');
    expect(await both((s) => [carries(s), s.marks[0].clubId === s.clubs[0]?.id])).toEqual([
      [{ '7 iron': null }, true],
      [{ '7 iron': null }, true],
    ]);
  });

  it('follow the usual score, whichever phone changed it', async () => {
    await on('A', () => store.setUsualScore('90s'));
    await on('B');
    await on('B', () => store.setUsualScore('80s'));
    await on('A');
    expect(await both((s) => s.usualScore)).toEqual(['80s', '80s']);
  });

  it('delete a hole note and a club deleted with no signal at the next start, and a note cleared on the other phone', async () => {
    await on('A', () => {
      store.setNote(course.id, 1, 'Aim left.');
      store.setNote(course.id, 2, 'Short of the creek.');
      store.addClub('Driver');
    });
    await on('B');
    const notes = (s: AppStore) => s.courses[0].notes.map((n) => n.text);
    expect(await look('B', notes)).toEqual(['Aim left.', 'Short of the creek.']);

    await on('A', () => store.setNote(course.id, 1, ''));
    await offline('B', () => {
      store.setNote(course.id, 2, '');
      store.setNote(course.id, 3, 'Two-tier green.');
      store.removeClub(store.clubs[0].id);
    });
    expect(mockServer.rows('clubs')).toHaveLength(1);

    await on('B');
    await on('A');

    expect(mockServer.rows('clubs')).toEqual([]);
    expect(await both((s) => [notes(s), s.clubs])).toEqual([
      [['Two-tier green.'], []],
      [['Two-tier green.'], []],
    ]);
  });

  const green = (number: number) => ({ number, middle: { lat: 32.9, lng: -117.2 }, front: null, back: null, source: 'map' as const });

  it("delete a hole note on someone else's course, cleared with no signal, at the next start", async () => {
    const carls = { ...makeCourse('Away Links'), createdBy: 'carl' };
    mockServer.account = 'carl';
    await pushSnapshot(toRows({ groups: [], courses: [carls], rounds: [], outings: [], clubs: [], marks: [] }));
    mockServer.account = 'ann';
    await on('A', () => {
      store.addLibraryCourse(carls);
      store.setNote(carls.id, 1, 'Aim left.');
      store.setNote(carls.id, 2, 'Short of the creek.');
    });
    await on('B');
    const notes = (s: AppStore) => s.courses.find((c) => c.id === carls.id)?.notes.map((n) => n.text);
    expect(await look('B', notes)).toEqual(['Aim left.', 'Short of the creek.']);

    await offline('B', () => store.setNote(carls.id, 1, ''));
    await on('B');
    // Still Carl's, with nothing from the library to say so yet.
    expect(await arriving('A', (s) => s.courses.find((c) => c.id === carls.id)?.createdBy)).toBe('carl');
    await on('A');

    expect(mockServer.rows('course_hole_notes').map((row) => row.text)).toEqual(['Short of the creek.']);
    expect(await both(notes)).toEqual([['Short of the creek.'], ['Short of the creek.']]);
  });

  it('keep greens mapped on each phone', async () => {
    await on('A', () => store.setGreen(course.id, green(1)));
    await offline('B', () => store.setGreen(course.id, green(2)));
    await on('B');
    await on('A');
    expect(mockServer.rows('course_greens')).toHaveLength(2);
    expect(await both((s) => s.courses[0].greens.map((g) => g.number))).toEqual([[1, 2], [1, 2]]);
  });

  it('keep the newest version of a course over an older copy', async () => {
    const tee = course.tees[0];
    await on('A', () => store.updateTee(course.id, tee.id, { slope: 131 }));
    await offline('B', () => store.updateCourse(course.id, { name: 'Pine Hollow GC' }));
    await on('B');
    await on('A');
    expect(await both((s) => [s.courses[0].version, s.courses[0].tees[0].slope])).toEqual([[2, 131], [2, 131]]);
  });

  it('keep a course added with no signal, with no round on it yet', async () => {
    const extra = makeCourse('Never Played');
    await offline('B', () => store.createCourse(extra));
    await on('B');
    expect(ids(mockServer.rows('courses'))).toEqual([course.id, extra.id].sort());
    expect(await look('B', (s) => ids(s.courses))).toEqual([course.id, extra.id].sort());
  });

  it('leave a course no round is on in the library, and off a phone that never had it', async () => {
    const extra = makeCourse('Never Played');
    await on('A', () => store.createCourse(extra));
    await on('B');
    expect(ids(mockServer.rows('courses'))).toEqual([course.id, extra.id].sort());
    expect(await look('B', (s) => ids(s.courses))).toEqual([course.id]);
  });
});

describe('updating, accounts and erasing', () => {
  it('delete nothing on either side at the first sync after updating, and never put a blank over a score', async () => {
    const live = await liveOnBoth();
    const [ann, ben] = live.playerIds;
    const posted = newRound();
    const onlyB = newRound();
    await on('A', () => {
      store.setScore(ann, 0, 4);
      store.setScore(ben, 0, 5);
    });
    await on('A', () => {
      store.completeRound(live.id);
      store.startRound(posted);
      store.completeRound(posted.id);
    });
    await offline('B', () => {
      store.setScore(ben, 0, 6);
      store.deleteRound(first.id);
    });
    await offline('B', () => {
      store.startRound(onlyB);
      store.completeRound(onlyB.id);
    });
    rewrite('B', (blob) => delete blob.lastSynced);

    await on('B');
    await on('A');

    const all = ids([first, live, posted, onlyB]);
    expect(roundsOnServer()).toEqual(all);
    expect(await both((s) => ids(s.rounds))).toEqual([all, all]);
    for (const round of await both(roundOf(live.id))) expect([round?.scores[ann][0], round?.scores[ben][0]]).toEqual([4, 6]);
  });

  it('keep a player the other phone added to a live round, and their score, at the first sync after updating', async () => {
    const dee = group.players[3].id;
    const live = newRound(group.players.slice(0, 3).map((p) => p.id));
    await on('A', () => store.startRound(live));
    await on('B', () => store.setActiveRound(live.id));
    await on('A', () => {
      store.setRoundPlayers(group.players.map((p) => p.id));
      store.setScore(dee, 0, 5);
    });
    rewrite('B', (blob) => delete blob.lastSynced);
    await on('B');
    await on('A');
    expect((await both(roundOf(live.id))).map((r) => [r?.playerIds.length, r?.scores[dee]?.[0]])).toEqual([[4, 5], [4, 5]]);
  });

  it("don't delete another account's data because of what the first one had", async () => {
    // Everything Ann had is deleted with no signal, then Bob signs in on her phone. His
    // account has just what hers had, so her record would read all of it as deleted here.
    await offline('B', () => {
      store.deleteGroup(group.id);
      store.deleteCourse(course.id);
    });
    mockServer.account = 'bob';
    for (const table of ['groups', 'players', 'courses', 'tees', 'tee_holes', 'course_versions', 'rounds', 'round_players', 'round_games', 'round_options', 'scores']) {
      mockServer.set(table, mockServer.rows(table).map((row) => ({ ...row, owner_id: 'bob' })));
    }

    await on('B');

    expect(roundsOnServer()).toEqual([first.id]);
    expect(await look('B', (s) => [ids(s.groups), ids(s.rounds)])).toEqual([[group.id], [first.id]]);
  });

  it("don't empty the other phone when one is erased", async () => {
    await on('A', () => {
      store.addClub('Driver');
      store.setUsualScore('90s');
      store.setNote(course.id, 1, 'Aim left.');
    });
    await on('B');
    await on('A', () => store.eraseLiveData());
    expect([roundsOnServer(), mockServer.rows('clubs')]).toEqual([[], []]);
    expect(ids(mockServer.rows('courses'))).toEqual([course.id]);
    // Opened again, it takes back the one thing left, as a new phone would.
    await on('A');
    expect(await look('A', (s) => [ids(s.courses), s.groups])).toEqual([[course.id], []]);

    await on('B');

    expect(await look('B', (s) => [ids(s.rounds), s.clubs.length, s.usualScore, s.courses[0].notes.length])).toEqual([[first.id], 1, '90s', 1]);
    expect(roundsOnServer()).toEqual([first.id]);
    // The erased phone starts again, with the account's season.
    await on('A');
    expect(await look('A', (s) => ids(s.rounds))).toEqual([first.id]);
  });

  it('empty the other phone of a group deleted for good, while a hole note says the account is in use', async () => {
    await on('A', () => store.setNote(course.id, 1, 'Aim left.'));
    await on('B');
    await on('A', () => store.deleteGroup(group.id));
    await on('B');
    expect(await look('B', (s) => [s.groups, s.rounds])).toEqual([[], []]);
  });

  it('go on deleting once a phone that was erased has something new on it', async () => {
    const fresh = makePlayer('Ann', 0);
    let sunday!: Group;
    await start('B');
    await wait(10_000);
    await act(async () => store.eraseLiveData());
    await wait(10_000);
    await act(async () => {
      sunday = store.createGroup('Sunday Cats');
      store.addPlayer(sunday.id, fresh);
    });
    await wait(10_000);
    await close('B');
    await on('C');
    await on('C', () => store.createGroup('Monday Mice'));
    await on('C', () => store.deleteGroup(sunday.id));
    await on('B');
    expect(await look('B', (s) => s.groups.map((g) => g.name))).toEqual(['Monday Mice']);
  });

  it('bring the season back to a phone erased before it could sync', async () => {
    await offline('B', () => store.eraseLiveData());
    await on('B');
    expect(roundsOnServer()).toEqual([first.id]);
    expect(await look('B', (s) => [ids(s.groups), ids(s.rounds)])).toEqual([[group.id], [first.id]]);
  });

  it('keep the last group deleted when it was deleted with no signal, on a phone left with nothing', async () => {
    await offline('B', () => {
      store.deleteGroup(group.id);
      store.deleteCourse(course.id);
    });
    await on('B');
    expect(roundsOnServer()).toEqual([]);
    expect(mockServer.rows('groups')).toEqual([]);
    expect(await look('B', (s) => [s.groups, s.rounds])).toEqual([[], []]);
  });
});

/** Every table a deleted round or group has rows in, and the ones an erase empties besides. */
const EMPTIED = ['scores', 'round_players', 'round_games', 'rounds', 'players', 'groups'];

describe('a sync cut short', () => {
  it.each(EMPTIED)('at %s never brings back a deleted round without its scores, nor a deleted group without its players', async (table) => {
    await on('A', () => store.createGroup('Sunday Cats'));
    const other = newRound();
    await on('A', () => {
      store.startRound(other);
      store.setScore(other.playerIds[0], 0, 4);
      store.completeRound(other.id);
    });
    await on('B');

    await cutShort('A', table, () => store.deleteRound(other.id));
    await on('A');
    expect(await look('A', (s) => ids(s.rounds))).toEqual([first.id]);

    await cutShort('A', table, () => store.deleteGroup(group.id));
    await on('A');
    await on('B');
    expect(roundsOnServer()).toEqual([]);
    expect(await both((s) => s.groups.map((g) => g.name))).toEqual([['Sunday Cats'], ['Sunday Cats']]);
  });

  it.each([...EMPTIED, 'course_hole_notes', 'clubs', 'marks'])("at %s while erasing takes no round, score or club from the other phone", async (table) => {
    await on('A', () => {
      store.addClub('Driver');
      store.setNote(course.id, 1, 'Aim left.');
      store.setActiveRound(first.id);
      store.setScore(first.playerIds[0], 0, 4);
    });
    await on('B');
    await cutShort('A', table, () => store.eraseLiveData());
    await on('B');
    expect(await look('B', (s) => [ids(s.rounds), roundOf(first.id)(s)?.scores[first.playerIds[0]][0], playersOf(s).length, s.clubs.length])).toEqual([[first.id], 4, 4, 1]);
  });
});

describe('a phone left open', () => {
  it('keeps a round the other played since, and its group, when it deletes the group', async () => {
    await on('A', () => store.createGroup('Sunday Cats'));
    await on('B');
    const since = newRound();
    const partOnB = () => on('B', () => {
      store.startRound(since);
      store.completeRound(since.id);
    });
    await onOpenA(partOnB, () => store.deleteGroup(group.id));
    await on('B');
    expect(roundsOnServer()).toEqual([since.id]);
    expect(await both((s) => [ids(s.rounds), s.groups.length])).toEqual([
      [[since.id], 2],
      [[since.id], 2],
    ]);
  });

  it('keeps a round it deletes that the other has scored in since', async () => {
    const live = await liveOnBoth();
    await onOpenA(() => on('B', () => store.setScore(live.playerIds[0], 0, 4)), () => store.deleteRound(live.id));
    await on('B');
    expect((await both(roundOf(live.id))).map((r) => r?.scores[live.playerIds[0]][0])).toEqual([4, 4]);
  });

  it('keeps a club and a note it takes away that the other has changed since', async () => {
    await on('A', () => {
      store.addClub('7 iron');
      store.setNote(course.id, 1, 'Aim left.');
    });
    await on('B');
    const partOnB = () => on('B', () => {
      store.setCarry(store.clubs[0].id, 155);
      store.setNote(course.id, 1, 'Aim right.');
    });
    await onOpenA(partOnB, () => {
      store.removeClub(store.clubs[0].id);
      store.setNote(course.id, 1, '');
    });
    await on('B');
    const kept = [{ '7 iron': 155 }, ['Aim right.']];
    expect(await both((s) => [carries(s), s.courses[0].notes.map((n) => n.text)])).toEqual([kept, kept]);
  });

  it('keeps a player it removes whose handicap the other has changed since', async () => {
    const dee = group.players[3].id;
    await onOpenA(
      () => on('B', () => store.updatePlayer(group.id, dee, { handicapIndex: 9.1 })),
      () => store.removePlayer(group.id, dee),
    );
    await on('B');
    expect(await both((s) => playersOf(s).find((p) => p.id === dee)?.handicapIndex)).toEqual([9.1, 9.1]);
  });

  it('keeps a mark it takes back that the other has said more about since', async () => {
    const live = await liveOnBoth();
    await on('A', () => store.markBall(live.id, 0, { position: { lat: 32.9, lng: -117.2 }, accuracy: 4 }, { kind: 'partial' }));
    await on('B');
    await onOpenA(
      () => on('B', () => store.changeMark(store.marks[0].id, { kind: 'green' })),
      () => store.undoMark(store.marks[0].id),
    );
    await on('B');
    expect(await both((s) => s.marks.map((m) => m.kind))).toEqual([['green'], ['green']]);
  });

  it('still takes everything off the account when it erases, whatever the other did since', async () => {
    const since = newRound();
    await onOpenA(() => on('B', () => store.startRound(since)), () => store.eraseLiveData());
    expect(roundsOnServer()).toEqual([]);
  });
});

describe('while the first sync runs', () => {
  it('leaves the phone and the account erased when it has only just updated, and has no record', async () => {
    const posted = newRound();
    await on('A', () => {
      store.startRound(posted);
      store.completeRound(posted.id);
    });
    rewrite('B', (blob) => delete blob.lastSynced);
    const release = mockServer.hold();
    await start('B');
    await wait(1000);
    await act(async () => store.eraseLiveData());
    release();
    await wait(10_000);
    syncedByNow();
    expect([store.groups, store.rounds, roundsOnServer(), mockServer.rows('groups')]).toEqual([[], [], [], []]);
    await close('B');
  });


  it('keeps a score entered meanwhile, beside what the sync brings', async () => {
    const live = await liveOnBoth();
    const [ann, ben] = live.playerIds;
    const posted = newRound();
    await on('A', () => {
      store.setScore(ann, 0, 4);
      store.updateGroup(group.id, { name: 'The Dogs' });
    });
    await on('A', () => {
      store.startCard(posted);
      store.saveCard(true);
    });

    const release = mockServer.hold();
    await start('B');
    await wait(1000);
    expect(store.sync.status).toBe('syncing');
    await act(async () => store.setScore(ben, 0, 5));
    release();
    await wait(10_000);
    expect(store.sync.status).toBe('synced');
    await close('B');
    await on('A');

    for (const s of await both((phone) => ({ round: roundOf(live.id)(phone), rounds: ids(phone.rounds), name: phone.groups[0].name }))) {
      expect([s.round?.scores[ann][0], s.round?.scores[ben][0]]).toEqual([4, 5]);
      expect(s.rounds).toEqual(ids([first, live, posted]));
      expect(s.name).toBe('The Dogs');
    }
  });

  it('keeps a group added meanwhile on a new phone, and brings every course the account has', async () => {
    const extra = makeCourse('Never Played');
    await on('A', () => store.createCourse(extra));

    const release = mockServer.hold();
    await start('C');
    await wait(1000);
    await act(async () => void store.createGroup('Sunday Cats'));
    release();
    await wait(10_000);
    syncedByNow();
    expect([ids(store.courses), store.groups.map((g) => g.name).sort(), ids(store.rounds)]).toEqual([
      [course.id, extra.id].sort(),
      ['Saturday Dogs', 'Sunday Cats'],
      [first.id],
    ]);
    await close('C');
  });

  it("doesn't bring back a course deleted meanwhile", async () => {
    const extra = makeCourse('Never Played');
    await on('B', () => store.createCourse(extra));
    const release = mockServer.hold();
    await start('B');
    await wait(1000);
    await act(async () => store.deleteCourse(extra.id));
    release();
    await wait(10_000);
    syncedByNow();
    expect(ids(store.courses)).toEqual([course.id]);
    await close('B');
  });

  it('brings the season back when the data is erased meanwhile and Press closed before the account could be emptied', async () => {
    const release = mockServer.hold();
    await start('B');
    await wait(500);
    await act(async () => store.eraseLiveData());
    release();
    await wait(1000);
    await close('B');
    expect(roundsOnServer()).toEqual([first.id]);
    await on('B');
    expect(roundsOnServer()).toEqual([first.id]);
    expect(await look('B', (s) => ids(s.rounds))).toEqual([first.id]);
  });

  it('leaves the phone erased, and the account too, when the data is erased meanwhile', async () => {
    const posted = newRound();
    await on('A', () => {
      store.startRound(posted);
      store.completeRound(posted.id);
    });

    const release = mockServer.hold();
    await start('B');
    await wait(1000);
    await act(async () => store.eraseLiveData());
    release();
    await wait(10_000);
    expect(store.rounds).toEqual([]);
    expect(roundsOnServer()).toEqual([]);
    await close('B');
    await on('B');
    expect(await look('B', (s) => [s.groups, s.rounds])).toEqual([[], []]);
  });

  it.each([
    ['writing', (table: string, writing: boolean) => writing && table === 'scores'],
    ['deleting', (table: string, writing: boolean) => writing && table === 'clubs'],
  ])('loses nothing when it fails half-way through %s, and finishes at the next start', async (_name, when) => {
    await on('A', () => store.addClub('Driver'));
    await on('B');
    const posted = newRound();
    const mine = newRound();
    await on('A', () => {
      store.startRound(posted);
      store.completeRound(posted.id);
    });
    await offline('B', () => {
      store.removeClub(store.clubs[0].id);
      store.deleteRound(first.id);
      store.startRound(mine);
      store.setScore(mine.playerIds[0], 0, 4);
      store.completeRound(mine.id);
    });

    mockServer.goOffline(when);
    await start('B');
    await wait(10_000);
    expect(store.sync.status).toBe('error');
    expect(ids(store.rounds)).toEqual([mine.id]);
    await close('B');
    mockServer.goOnline();

    await on('B');
    await on('A');

    const all = ids([posted, mine]);
    expect(roundsOnServer()).toEqual(all);
    expect(await both((s) => [ids(s.rounds), s.clubs, roundOf(mine.id)(s)?.scores[mine.playerIds[0]][0]])).toEqual([
      [all, [], 4],
      [all, [], 4],
    ]);
  });
});

describe('coming back to Press (#562)', () => {
  /** A posts a round while B is open. */
  async function postedOnA(): Promise<Round> {
    const posted = newRound();
    await openSinceBefore('B', () =>
      on('A', () => {
        store.startRound(posted);
        store.completeRound(posted.id);
      }),
    );
    return posted;
  }

  it('shows a round the other phone posted, after 15 minutes', async () => {
    const posted = await postedOnA();
    expect(ids(store.rounds)).toEqual([first.id]);

    await comeBackAfter(15);
    await wait(10_000);

    syncedByNow();
    expect(ids(store.rounds)).toEqual(ids([first, posted]));
    expect(roundsOnServer()).toEqual(ids([first, posted]));
    await close('B');
  });

  it('asks the server for nothing when it caught up less than 15 minutes ago', async () => {
    await postedOnA();
    const asked = whatIsAsked();

    await comeBackAfter(14);
    await wait(10_000);

    expect(asked).toEqual([]);
    expect(ids(store.rounds)).toEqual([first.id]);
    await close('B');
  });

  it('catches up once 15 minutes have passed since it last did, however short each time away', async () => {
    const posted = await postedOnA();

    await comeBackAfter(8);
    await wait(10_000);
    expect(ids(store.rounds)).toEqual([first.id]);
    await comeBackAfter(8);
    await wait(10_000);

    expect(ids(store.rounds)).toEqual(ids([first, posted]));
    await close('B');
  });

  it("isn't put off by this phone's own changes going up", async () => {
    const posted = await postedOnA();

    await comeBackAfter(8);
    await act(async () => store.addClub('Driver'));
    await wait(10_000);
    expect(mockServer.rows('clubs')).toHaveLength(1);
    await comeBackAfter(8);
    await wait(10_000);

    expect(ids(store.rounds)).toEqual(ids([first, posted]));
    await close('B');
  });

  it('does nothing when the notifications were pulled down, however long ago it caught up', async () => {
    await postedOnA();
    // Having been away once doesn't make this a return.
    await comeBackAfter(1);
    jest.setSystemTime(Date.now() + 60 * 60_000);
    const asked = whatIsAsked();

    await goThrough('inactive', 'active');
    await wait(10_000);

    expect(asked).toEqual([]);
    await close('B');
  });

  it('sends what failed to go up, however soon, with no further change', async () => {
    const mine = newRound();
    await start('B');
    await wait(10_000);
    mockServer.goOffline();
    await act(async () => store.startRound(mine));
    await wait(10_000);
    expect(store.sync.status).toBe('error');
    mockServer.goOnline();

    await comeBackAfter(1);
    await wait(10_000);

    syncedByNow();
    expect(roundsOnServer()).toEqual(ids([first, mine]));
    const asked = whatIsAsked();
    await comeBackAfter(1);
    await wait(10_000);
    expect(asked).toEqual([]);
    await close('B');
  });

  it('catches up, however soon, when Press was opened with no signal', async () => {
    const [posted, mine] = [newRound(), newRound()];
    await on('A', () => {
      store.startRound(posted);
      store.completeRound(posted.id);
    });
    mockServer.goOffline();
    await start('B');
    await wait(1000);
    await act(async () => store.startRound(mine));
    await wait(10_000);
    expect(store.sync.status).toBe('error');
    mockServer.goOnline();

    await comeBackAfter(1);
    await wait(10_000);

    syncedByNow();
    const all = ids([first, posted, mine]);
    expect(roundsOnServer()).toEqual(all);
    expect(ids(store.rounds)).toEqual(all);
    await close('B');
  });

  it('takes away a round the other phone deleted, and keeps one scored in here since', async () => {
    const live = await liveOnBoth();
    await openSinceBefore('B', () =>
      on('A', () => {
        store.deleteRound(first.id);
        store.deleteRound(live.id);
      }),
    );

    await leaveFor(15);
    await act(async () => store.setScore(live.playerIds[0], 0, 4));
    await comeBack();
    await wait(10_000);

    syncedByNow();
    expect(ids(store.rounds)).toEqual([live.id]);
    expect(roundsOnServer()).toEqual([live.id]);
    await close('B');
    await on('A');
    expect((await both(roundOf(live.id))).map((r) => r?.scores[live.playerIds[0]][0])).toEqual([4, 4]);
  });

  it("puts both phones' scores in a round open on both, and keeps this phone's where they differ", async () => {
    const live = await liveOnBoth();
    const [ann, ben] = live.playerIds;
    await openSinceBefore('B', () =>
      on('A', () => {
        store.setScore(ann, 0, 4);
        store.setScore(ben, 0, 6);
      }),
    );

    await leaveFor(15);
    await comeBack();
    await act(async () => {
      store.setScore(ann, 1, 5);
      store.setScore(ben, 0, 7);
    });
    await wait(10_000);

    syncedByNow();
    const shown = [[4, 5], 7];
    const read = (s: AppStore) => [roundOf(live.id)(s)?.scores[ann].slice(0, 2), roundOf(live.id)(s)?.scores[ben][0]];
    expect(read(store)).toEqual(shown);
    expect(store.round?.id).toBe(live.id);
    await close('B');
    await on('A');
    expect(await both(read)).toEqual([shown, shown]);
  });

  it('keeps a score entered while it runs', async () => {
    const live = await liveOnBoth();
    const [ann] = live.playerIds;
    await openSinceBefore('B', () => on('A', () => store.setScore(ann, 0, 4)));

    const release = mockServer.hold();
    await comeBackAfter(15);
    await wait(1000);
    expect(store.sync.status).toBe('syncing');
    await act(async () => store.setScore(ann, 1, 5));
    release();
    await wait(10_000);

    syncedByNow();
    expect(roundOf(live.id)(store)?.scores[ann].slice(0, 2)).toEqual([4, 5]);
    await close('B');
    await on('A');
    expect((await both(roundOf(live.id))).map((r) => r?.scores[ann].slice(0, 2))).toEqual([[4, 5], [4, 5]]);
  });

  it('closes an open round the other phone posted', async () => {
    const live = await liveOnBoth();
    await openSinceBefore('B', () => on('A', () => store.completeRound(live.id)));
    expect(store.round?.id).toBe(live.id);

    await comeBackAfter(15);
    await wait(10_000);

    expect([store.round, store.openRoundIds, roundOf(live.id)(store)?.status]).toEqual([null, [], 'completed']);
    await close('B');
  });

  it.each([
    ['reading', (table: string, writing: boolean) => !writing && table === 'rounds'],
    ['writing', (table: string, writing: boolean) => writing && table === 'scores'],
  ])('loses nothing when it fails half-way, %s, and finishes the next time', async (_doing, refused) => {
    const posted = await postedOnA();
    const mine = newRound();

    await leaveFor(15);
    mockServer.goOffline(refused);
    await act(async () => store.startRound(mine));
    await comeBack();
    await wait(10_000);
    expect(store.sync.status).toBe('error');
    expect(ids(store.rounds)).toEqual(expect.arrayContaining(ids([first, mine])));
    expect(roundsOnServer()).toEqual(expect.arrayContaining(ids([first, posted])));

    mockServer.goOnline();
    await comeBackAfter(1);
    await wait(10_000);

    syncedByNow();
    const all = ids([first, posted, mine]);
    expect(ids(store.rounds)).toEqual(all);
    expect(roundsOnServer()).toEqual(all);
    await close('B');
  });

  it("is still owed at the next edit when it failed, without leaving again", async () => {
    const posted = await postedOnA();
    mockServer.goOffline();
    await comeBackAfter(15);
    await wait(10_000);
    expect(store.sync.status).toBe('error');
    mockServer.goOnline();

    await act(async () => store.addClub('Driver'));
    await wait(10_000);

    syncedByNow();
    expect(ids(store.rounds)).toEqual(ids([first, posted]));
    await close('B');
  });

  it.each([
    ['a catch-up', () => comeBackAfter(15)],
    [
      'an ordinary backup',
      async () => {
        await act(async () => store.addClub('Driver'));
        await wait(2500);
        expect(store.sync.status).toBe('syncing');
      },
    ],
  ])('keeps every score entered on a shared card while %s runs', async (_what, begin) => {
    const card = await sharedCard();
    const [ann, ben] = card.playerIds;
    await openSinceBefore('B', () => on('A', () => store.setScore(ben, 0, 6)));

    mockServer.takeOver(100);
    await begin();
    for (let hole = 0; hole < 12; hole += 1) {
      await wait(1000);
      await act(async () => store.setScore(ann, hole, 4));
    }
    await wait(30_000);

    const fours = Array(12).fill(4);
    expect(roundOf(card.id)(store)?.scores[ann].slice(0, 12)).toEqual(fours);
    expect(roundOf(card.id)(store)?.scores[ben][0]).toBe(6);
    const sent = mockServer.rows('scores').filter((row) => row.player_id === ann && row.round_id === card.id && row.strokes === 4);
    expect(sent).toHaveLength(12);
    await close('B');
  });

  it("doesn't take a shared score it hasn't shown for one cleared here, when closed before it could", async () => {
    const card = await sharedCard();
    const [ann, ben] = card.playerIds;
    await openSinceBefore('B', () => on('A', () => store.setScore(ben, 0, 6)));

    mockServer.takeOver(20);
    await act(async () => store.addClub('Driver'));
    await wait(2500);
    expect(store.sync.status).toBe('syncing');
    await act(async () => store.setScore(ann, 0, 4));
    await wait(2000);
    expect(store.sync.status).toBe('synced');
    expect(roundOf(card.id)(store)?.scores[ben][0]).toBeNull();
    await close('B');
    mockServer.takeOver(0);
    await on('B');

    expect(mockServer.rows('scores').filter((row) => row.player_id === ben && row.hole === 0 && row.round_id === card.id).map((row) => row.strokes)).toEqual([6]);
    expect((await look('B', roundOf(card.id)))?.scores[ben][0]).toBe(6);
  });

  it('syncs once more after a catch-up, to merge shared outings, and then stops', async () => {
    await postedOnA();
    const asked = whatIsAsked();

    await comeBackAfter(15);
    await wait(20_000);

    // Every sync starts by reading these, in two requests: the catch-up, and the push after it.
    expect(asked.filter((table) => table === 'course_removals')).toHaveLength(4);
    await close('B');
  });

  it('tries again when Press was left before its first sync had even begun', async () => {
    const posted = await postedOnA();
    await close('B');
    mockServer.goOffline();
    AppState.currentState = 'background';
    await start('B');
    await wait(10_000);
    expect(store.sync.status).toBe('error');
    mockServer.goOnline();

    await goThrough('active');
    await wait(10_000);

    syncedByNow();
    expect(ids(store.rounds)).toEqual(ids([first, posted]));
    await close('B');
  });

  it('finishes an erase that failed to go up, rather than bringing the season back', async () => {
    await start('B');
    await wait(10_000);
    mockServer.goOffline();
    await act(async () => store.eraseLiveData());
    await wait(10_000);
    expect(store.sync.status).toBe('error');
    mockServer.goOnline();

    await comeBackAfter(15);
    await wait(10_000);

    syncedByNow();
    expect(store.rounds).toEqual([]);
    expect(roundsOnServer()).toEqual([]);
    await close('B');
  });

  it('starts no second one while a sync is running', async () => {
    const posted = await postedOnA();
    const release = mockServer.hold();
    await comeBackAfter(15);
    await wait(1000);
    expect(store.sync.status).toBe('syncing');

    await comeBackAfter(1);
    await wait(10_000);
    const asked = whatIsAsked();
    release();
    await wait(10_000);

    syncedByNow();
    expect(ids(store.rounds)).toEqual(ids([first, posted]));
    // One catch-up reads them twice.
    expect(asked.filter((table) => table === 'rounds')).toHaveLength(2);
    await close('B');
  });

  it('tries again when the sync it came back to was cut off by leaving', async () => {
    const mine = newRound();
    await start('B');
    await wait(10_000);
    const release = mockServer.hold();
    await act(async () => store.startRound(mine));
    await wait(5000);
    expect(store.sync.status).toBe('syncing');

    await comeBackAfter(1);
    let dropped = false;
    mockServer.goOffline(() => {
      const drops = !dropped;
      dropped = true;
      return drops;
    });
    release();
    await wait(10_000);

    expect(dropped).toBe(true);
    syncedByNow();
    expect(roundsOnServer()).toEqual(ids([first, mine]));
    await close('B');
  });

  it.each<[string, () => Promise<void>]>([
    [
      'signed out',
      async () => {
        mockAuth = { ...mockAuth, status: 'signed-out' };
        await act(async () => store.addClub('Putter'));
      },
    ],
    ['on demo data', () => act(async () => store.setDemoMode(true))],
    [
      'the account was deleted on another phone',
      async () => {
        jest.mocked(accountGone).mockResolvedValue(true);
        await act(async () => store.addClub('Putter'));
        await wait(10_000);
        expect(store.sync.status).toBe('account-deleted');
      },
    ],
  ])('sends and reads nothing when %s, though the last sync failed', async (_when, stop) => {
    await start('B');
    await wait(10_000);
    mockServer.goOffline();
    await act(async () => store.addClub('Driver'));
    await wait(10_000);
    expect(store.sync.status).toBe('error');
    await stop();
    await wait(10_000);
    const asked = whatIsAsked();

    await comeBackAfter(60);
    await wait(10_000);

    expect(asked).toEqual([]);
    await close('B');
  });
});

describe('a phone opened with no signal', () => {
  /** Opens Press on B with no signal, for its first sync to fail, and then brings the signal back. */
  async function openWithNoSignal(meanwhile: () => void = () => {}) {
    mockServer.goOffline();
    await start('B');
    await wait(10_000);
    await act(async () => meanwhile());
    await wait(10_000);
    expect(store.sync.status).toBe('error');
    mockServer.goOnline();
  }

  it('backs up at the next edit once the signal is back, with no restart (#561)', async () => {
    const mine = newRound();
    await openWithNoSignal(() => store.startRound(mine));

    await act(async () => store.setScore(mine.playerIds[0], 0, 4));
    await wait(10_000);

    syncedByNow();
    expect(roundsOnServer()).toEqual(ids([first, mine]));
    expect(mockServer.rows('scores').filter((row) => row.round_id === mine.id && row.strokes === 4)).toHaveLength(1);
    await close('B');
  });

  it('brings down what the other phone added at that edit, though it deleted nothing itself (#561)', async () => {
    const posted = newRound();
    await on('A', () => {
      store.startRound(posted);
      store.completeRound(posted.id);
    });
    const mine = newRound();
    await openWithNoSignal();

    await act(async () => store.startRound(mine));
    await wait(10_000);

    syncedByNow();
    const all = ids([first, posted, mine]);
    expect(roundsOnServer()).toEqual(all);
    expect(ids(store.rounds)).toEqual(all);
    await close('B');
  });

  it('keeps and brings down what the other phone added, and still sends its own deletion, at that edit (#561)', async () => {
    const posted = newRound();
    await on('A', () => {
      store.startRound(posted);
      store.completeRound(posted.id);
    });
    const mine = newRound();
    await openWithNoSignal(() => store.deleteRound(first.id));

    await act(async () => store.startRound(mine));
    await wait(10_000);

    syncedByNow();
    const all = ids([posted, mine]);
    expect(roundsOnServer()).toEqual(all);
    expect(ids(store.rounds)).toEqual(all);
    await close('B');
  });
});

describe('a phone in a shared outing, left open (#564)', () => {
  /** Every sync starts by reading these, in two requests. */
  const syncsIn = (asked: string[]) => asked.filter((table) => table === 'course_removals').length / 2;

  it('asks the server for nothing once it has synced, until a minute has passed', async () => {
    await watching();
    const asked = whatIsAsked();

    await wait(45_000);

    expect(asked).toEqual([]);
    await close('B');
  });

  it("shows another golfer's score within about a minute, with nobody touching it, and goes on doing so", async () => {
    const card = await watching();
    const asked = whatIsAsked();

    theyScore(card, 0, 6);
    await wait(70_000);
    expect(theirs(card, 0)).toBe(6);
    theyScore(card, 1, 7);
    await wait(70_000);
    expect(theirs(card, 1)).toBe(7);

    // Two refreshes, each followed by a push for the score it brought.
    expect(syncsIn(asked)).toBe(4);
    await close('B');
  });

  it('syncs once a minute when nothing changes', async () => {
    await watching();
    const asked = whatIsAsked();

    await wait(5 * 60_000);

    expect(syncsIn(asked)).toBe(4);
    await close('B');
  });

  it.each([
    ['its next change goes up', async () => act(async () => store.addClub('Driver'))],
    ['it catches up on coming back', () => comeBackAfter(15)],
  ])("shows another golfer's score when %s", async (_when, sync) => {
    const card = await watching();
    theyScore(card, 0, 6);

    await sync();
    await wait(10_000);

    syncedByNow();
    expect(theirs(card, 0)).toBe(6);
    await close('B');
  });

  it('stops once the outing is finished', async () => {
    const card = await watching();
    mockServer.set('outings', mockServer.rows('outings').map((row) => (row.id === card.outingId ? { ...row, status: 'completed' } : row)));
    await wait(70_000);
    const asked = whatIsAsked();

    await wait(5 * 60_000);

    expect(asked).toEqual([]);
    await close('B');
  });

  it('leaves a phone with an outing nobody has joined alone', async () => {
    await sharedCard();
    mockServer.set('outing_members', []);
    await start('B');
    await wait(10_000);
    const asked = whatIsAsked();

    await wait(5 * 60_000);

    expect(asked).toEqual([]);
    await close('B');
  });

  it('asks for nothing in the background, and goes on once Press is back on screen', async () => {
    const card = await watching();
    AppState.currentState = 'background';
    await goThrough('inactive', 'background');
    const asked = whatIsAsked();
    await wait(5 * 60_000);
    expect(asked).toEqual([]);

    theyScore(card, 0, 6);
    AppState.currentState = 'active';
    await comeBack();
    await wait(70_000);

    expect(theirs(card, 0)).toBe(6);
    await close('B');
  });

  it('goes on while the notifications are pulled down', async () => {
    const card = await watching();
    AppState.currentState = 'inactive';
    theyScore(card, 0, 6);

    await wait(70_000);

    expect(theirs(card, 0)).toBe(6);
    await close('B');
  });

  it('stops for demo data, even after a sync that failed', async () => {
    await watching();
    mockServer.goOffline();
    await wait(70_000);
    expect(store.sync.status).toBe('error');
    await act(async () => store.setDemoMode(true));
    const asked = whatIsAsked();

    await wait(5 * 60_000);

    expect(store.demoMode).toBe(true);
    expect(asked).toEqual([]);
    await close('B');
  });

  it('goes on after a refresh with no signal', async () => {
    const card = await watching();
    mockServer.goOffline();
    await wait(70_000);
    expect(store.sync.status).toBe('error');
    mockServer.goOnline();
    theyScore(card, 0, 6);

    await wait(70_000);

    syncedByNow();
    expect(theirs(card, 0)).toBe(6);
    await close('B');
  });
});

describe("a score another golfer entered on a shared card (#567)", () => {
  /** A phone of the guest's own, open on the card. */
  async function guestOnTheCard(): Promise<Round> {
    const card = await sharedCard();
    mockServer.set('outing_members', [...mockServer.rows('outing_members'), { outing_id: card.outingId, user_id: 'ben', owner_id: 'ben' }]);
    mockServer.account = 'ben';
    await start('C');
    await act(async () => store.addClub('Driver'));
    await wait(20_000);
    syncedByNow();
    await act(async () => store.setActiveRound(card.id));
    await wait(5000);
    return card;
  }

  /** Waits for the phone to take this score. */
  async function taken(card: Round, hole: number, strokes: number) {
    for (let tries = 0; theirs(card, hole) !== strokes && tries < 200; tries += 1) await wait(500);
    expect(theirs(card, hole)).toBe(strokes);
  }

  it("keeps another golfer's correction made just after the organiser's phone took the first score", async () => {
    const card = await watching();
    theyScore(card, 0, 5);
    await taken(card, 0, 5);

    theyScore(card, 0, 6);
    await wait(70_000);

    expect([onServer(card, 0), theirs(card, 0)]).toEqual([6, 6]);
    await close('B');
  });

  it('is changed by one the organiser types over it', async () => {
    const card = await watching();
    theyScore(card, 0, 5);
    await taken(card, 0, 5);

    await act(async () => store.setScore(card.playerIds[1], 0, 4));
    await wait(10_000);

    expect([onServer(card, 0), theirs(card, 0)]).toEqual([4, 4]);
    await close('B');
  });

  it("isn't claimed again after the other phone takes its junk back", async () => {
    const card = await sharedCard();
    const claim = { round_id: card.id, hole: 0, player_id: card.playerIds[1], kind: 'sandie', owner_id: 'ann' };
    const claimed = () => Object.keys(roundOf(card.id)(store)?.junk ?? {});
    await start('B');
    await wait(10_000);
    mockServer.set('junk', [claim]);
    for (let tries = 0; claimed().length === 0 && tries < 200; tries += 1) await wait(500);
    expect(claimed()).toHaveLength(1);

    mockServer.set('junk', []);
    await wait(70_000);

    expect([mockServer.rows('junk'), claimed()]).toEqual([[], []]);
    await close('B');
  });

  it.each([
    ['a guest', guestOnTheCard],
    ['the organiser', async () => {
      const card = await watching();
      await act(async () => store.setActiveRound(card.id));
      await wait(5000);
      return card;
    }],
  ])("isn't blanked when %s enters one while it's on its way", async (_who, open) => {
    const card = await open();
    const asked = whatIsAsked();
    mockServer.takeOver(100);
    await act(async () => store.setScore(card.playerIds[0], 0, 4));
    await wait(1000);
    theyScore(card, 5, 7);
    // The pull has read the card's scores once it's on to the junk, and still has tables to go.
    for (let tries = 0; !asked.includes('junk') && tries < 200; tries += 1) await wait(100);
    expect([store.sync.status, theirs(card, 5)]).toEqual(['syncing', null]);
    await act(async () => store.setScore(card.playerIds[0], 1, 4));

    await wait(30_000);

    expect([onServer(card, 5), theirs(card, 5)]).toEqual([7, 7]);
    expect(roundOf(card.id)(store)?.scores[card.playerIds[0]].slice(0, 2)).toEqual([4, 4]);
    await cleanup();
  });

  it("isn't blanked by a guest who has just added a course", async () => {
    const card = await guestOnTheCard();
    theyScore(card, 5, 7);

    await act(async () => store.createCourse(makeCourse('Another Hollow')));
    await wait(10_000);

    syncedByNow();
    expect([onServer(card, 5), theirs(card, 5)]).toEqual([7, 7]);
    await close('C');
  });

  it("isn't claimed again by a guest who has just added a course, after the organiser takes the junk back", async () => {
    const card = await guestOnTheCard();
    const claimed = () => Object.keys(roundOf(card.id)(store)?.junk ?? {});
    mockServer.set('junk', [{ round_id: card.id, hole: 0, player_id: card.playerIds[1], kind: 'sandie', owner_id: 'ann' }]);
    for (let tries = 0; claimed().length === 0 && tries < 200; tries += 1) await wait(500);
    await wait(5000);
    expect(claimed()).toHaveLength(1);

    mockServer.set('junk', []);
    await act(async () => store.createCourse(makeCourse('Another Hollow')));
    await wait(10_000);

    expect([mockServer.rows('junk'), claimed()]).toEqual([[], []]);
    await close('C');
  });

  it("isn't lost when a guest types it while the one before is going up", async () => {
    const card = await guestOnTheCard();
    const asked = whatIsAsked();
    mockServer.takeOver(100);
    await act(async () => store.setScore(card.playerIds[1], 0, 5));
    // The server logs a request as it answers: after this one, the scores are on their way.
    for (let tries = 0; !asked.includes('move_notices') && tries < 200; tries += 1) await act(async () => { await jest.advanceTimersByTimeAsync(20); });
    expect([store.sync.status, onServer(card, 0)]).toEqual(['syncing', null]);

    await act(async () => store.setScore(card.playerIds[1], 1, 4));
    await wait(30_000);

    expect([onServer(card, 0), onServer(card, 1), theirs(card, 0), theirs(card, 1)]).toEqual([5, 4, 5, 4]);
    await close('C');
  });

  it("isn't put back by the guest who first typed it, once the organiser has corrected it", async () => {
    const card = await guestOnTheCard();
    const asked = whatIsAsked();
    mockServer.takeOver(100);
    await act(async () => store.setScore(card.playerIds[1], 0, 5));
    for (let tries = 0; !asked.includes('junk') && tries < 200; tries += 1) await wait(100);
    expect([store.sync.status, onServer(card, 0)]).toEqual(['syncing', 5]);

    theyScore(card, 0, 6);
    await act(async () => store.setScore(card.playerIds[0], 1, 4));
    await wait(30_000);

    expect([onServer(card, 0), theirs(card, 0)]).toEqual([6, 6]);
    await close('C');
  });
});

describe('joining and sharing an outing (#568)', () => {
  const press = (name: string) => act(async () => fireEvent.press(screen.getByRole('button', { name })));

  /** The organiser's outing, up on the server, with nobody in it yet. */
  async function outingToShare(): Promise<Round> {
    let card!: Round;
    await on('A', () => {
      card = newRound();
      const outing = makeOuting(group, course, { name: 'Society Saturday', field: card.playerIds, teeFormat: 'sequential' });
      card = { ...card, outingId: outing.id };
      store.startOuting({ ...outing, roundIds: [card.id] }, [card]);
    });
    return card;
  }

  /** A guest's phone, synced and left alone, that then joins with the code. */
  async function join(phone: Phone = 'C') {
    await start(phone);
    await wait(10_000);
    syncedByNow();
    await joinHere();
  }

  async function joinHere() {
    await act(async () => mockGo('/join'));
    await act(async () => fireEvent.changeText(screen.getByLabelText('Join code'), 'ABC123'));
    await press('Join');
  }

  it('brings the outing to the phone and opens it, with nothing else touched', async () => {
    await outingToShare();
    mockServer.account = 'ben';

    await join();
    await wait(5000);

    expect(screen.queryByText('No outing on')).toBeNull();
    expect(screen.getByText('Society Saturday')).toBeOnTheScreen();
    await close('C');
  });

  it('says so when the outing could not be fetched, and gets it on another try', async () => {
    await outingToShare();
    mockServer.account = 'ben';
    await start('C');
    await wait(10_000);
    mockServer.goOffline();
    await joinHere();
    await wait(5000);

    expect(screen.getByText('Couldn’t get the outing')).toBeOnTheScreen();
    expect(screen.queryByText('No outing on')).toBeNull();

    mockServer.goOnline();
    await press('Try again');
    await wait(5000);

    expect(screen.getByText('Society Saturday')).toBeOnTheScreen();
    await close('C');
  });

  it('opens it when joined while a sync is running, in place of an outing already open', async () => {
    await outingToShare();
    mockServer.account = 'ben';
    await start('C');
    await wait(10_000);
    await act(async () => {
      store.createCourse(makeCourse('Home Course'));
      store.createGroup('Regulars');
    });
    await act(async () => store.startOuting(makeOuting(store.groups[0], store.courses[0], { name: 'My own day', field: [], teeFormat: 'sequential' }), []));
    await act(async () => mockGo('/outing'));
    expect(screen.getByText('My own day')).toBeOnTheScreen();
    const release = mockServer.hold();
    await wait(3000);
    expect(store.sync.status).toBe('syncing');
    await joinHere();
    await wait(5000);
    expect(screen.getByText('Getting the outing…')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();

    release();
    await wait(10_000);

    expect(screen.getByText('Society Saturday')).toBeOnTheScreen();
    await close('C');
  });

  it('tells a screen reader how it went, each time it changes', async () => {
    await outingToShare();
    mockServer.account = 'ben';
    await start('C');
    await wait(10_000);
    // Jest's setup already mocks it, so it holds what earlier tests said.
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    mockServer.goOffline();
    await joinHere();
    await wait(5000);
    mockServer.goOnline();
    await press('Try again');
    await wait(5000);

    const said = announce.mock.calls.map(([text]) => text);
    expect(said).toEqual(['Getting the outing…', 'Couldn’t get the outing', 'Getting the outing…', 'Society Saturday is open']);
    await close('C');
  });

  it('opens it once it has arrived, though the route is slow to drop the parameter', async () => {
    await outingToShare();
    mockServer.account = 'ben';
    let asked = 0;
    // Dropped at once after ten, so opening it over and over fails here rather than never ending.
    const setParams = jest.spyOn(mockRouter, 'setParams').mockImplementation(() => {
      asked += 1;
      if (asked > 10) mockGo('/outing');
      else setTimeout(() => mockGo('/outing'), 60_000);
    });
    await join();
    await wait(5000);
    setParams.mockRestore();

    expect(screen.getByText('Society Saturday')).toBeOnTheScreen();
    expect(asked).toBeLessThan(10);
    await close('C');
  });

  it("doesn't open it again once it's closed", async () => {
    await outingToShare();
    mockServer.account = 'ben';
    await join();
    await wait(5000);
    expect(store.outing?.name).toBe('Society Saturday');

    await act(async () => store.completeOuting(store.activeOutingId!));

    expect(store.outing).toBeNull();
    await cleanup();
  });

  it('waits for nothing, and asks for nothing, when sync is off, even after one that failed', async () => {
    mockServer.goOffline();
    await start('B');
    await wait(10_000);
    expect(store.sync.status).toBe('error');
    await act(async () => store.setDemoMode(true));
    await wait(1000);
    const asked = whatIsAsked();

    await act(async () => mockGo('/outing?joined=an-outing'));
    await wait(10_000);

    expect(screen.queryByText('Getting the outing…')).toBeNull();
    expect(asked).toEqual([]);
    await cleanup();
  });

  it("starts the organiser's phone checking for the others' scores, with nothing changed on it", async () => {
    const card = await outingToShare();
    await start('A');
    await wait(10_000);
    await act(async () => mockGo('/outing'));

    await press('Share this outing');
    await wait(5000);
    theyScore(card, 0, 6);
    await wait(70_000);

    expect(theirs(card, 0)).toBe(6);
    await close('A');
  });
});
