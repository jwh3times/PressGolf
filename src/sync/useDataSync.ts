import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { Course } from '../domain/types';
import { followRemovals, type CourseRemoval } from './course-removals';
import { pullCourseRemovals, pullLibraryCourses, pullMoveNotices, pullSharedOutings, pushChanges, reconcile } from './remote';
import { deletesAnItem } from './diff';
import type { LastSynced } from './last-synced';
import { changesAnything, mergeShared } from './merge-shared';
import { carryingEdits, withRows } from './merge-synced';
import { applyFollowed, applyMoveNotices, followMoveNotices, keepingPhoneOnly, type MoveNotice } from './move-notices';
import { coursesUsed, emptySnapshot, fromRows, seenIn, toRows, type Documents, type SeenCells, type Snapshot } from './rows';
import { accountGone } from './supabase';

export interface SyncState {
  /**
   * off      — no server on this build, or nobody signed in, or demo data.
   * syncing  — a push or a pull is in flight.
   * synced   — the server has what this phone has.
   * pending  — there are edits the server has not been told about yet.
   * error    — the last attempt failed. The round carries on regardless.
   * account-deleted — the auth server says the account no longer exists, as
   *            after it was deleted on another phone (#486). Nothing more is
   *            sent until sync goes off; the phone's data is left as it is.
   */
  status: 'off' | 'syncing' | 'synced' | 'pending' | 'error' | 'account-deleted';
  at: number | null;
  message: string | null;
}

export interface DataSync extends SyncState {
  /**
   * Drops a push still waiting on the debounce and resolves once anything in
   * flight has finished. Deleting an account calls this so no push can land
   * during it; the caller turns sync off first.
   */
  settle(): Promise<void>;
}

const OFF: SyncState = { status: 'off', at: null, message: null };

const NOTHING_TAKEN = fromRows(emptySnapshot());

/** The courses the phone holds or uses, for the shared pull to fetch from the course library. */
const heldCourses = (held: Documents): string[] => coursesUsed(toRows(held));

/** The courses this account created: the ones it last pushed, which the shared merge leaves as the phone has them. */
const createdCourses = (own: Snapshot | null): ReadonlySet<string> => new Set((own?.courses ?? []).map((course) => course.id));

/**
 * The season a phone with nothing on it takes: the account's own rows, with the library's
 * courses its rounds and hole notes are on. A note on a course someone else added is in the
 * account's rows and its course only in the shared ones, so it's put with its course here.
 * Left behind, the next push would read it as cleared and delete it (#525).
 */
export function adoptedSeason(own: Snapshot, shared: Snapshot): Documents {
  const notes = [...own.course_hole_notes, ...shared.course_hole_notes];
  return mergeShared(fromRows(own), fromRows({ ...shared, course_hole_notes: notes }), createdCourses(own));
}

/** Whether the phone holds a course that's in neither what it pushed nor what it last pulled. */
function holdsUnseenCourse(held: Documents, server: Snapshot, shared: Snapshot): boolean {
  const seen = new Set([...server.courses, ...shared.courses].map((course) => course.id));
  return held.courses.some((course) => !seen.has(course.id));
}

/**
 * The state a failed push or pull leaves sync in.
 *
 * A write refused because the account was deleted on another phone reads like any
 * other refusal, so the error itself is never matched. Only the auth server can say
 * the account is gone (#486); it's asked, and anything short of that answer is the
 * plain error, with the failure's own message.
 */
export async function syncFailure(error: unknown): Promise<SyncState> {
  if (await accountGone()) return { status: 'account-deleted', at: Date.now(), message: null };
  return { status: 'error', at: Date.now(), message: error instanceof Error ? error.message : 'Could not reach the server.' };
}

/** Long enough that a hole's worth of taps goes up as one write. */
const PUSH_DELAY_MS = 2500;

/**
 * How long after first contact last went through that coming back to Press makes it again (#562).
 * It reads every table of the account's, dozens of requests, so not each time a golfer
 * unlocks their phone on the course.
 */
const CATCH_UP_AFTER_MS = 15 * 60_000;

/**
 * Keeps one account's data on the server.
 *
 * Nothing here is on the path of an edit. The store has already saved to the
 * phone by the time this runs, and every failure leaves the app exactly as it
 * was — the status goes to `error`, the intent stays in the local data, and
 * the next change, or coming back to Press, tries again. That is the whole
 * point: the back nine has no signal, and scoring cannot wait for a server.
 */
export function useDataSync(options: {
  enabled: boolean;
  documents: Documents;
  /** What the account had when this phone last synced, as the last `onSynced` gave it. In the same render as `documents`, always. */
  lastSynced: LastSynced | null;
  /**
   * A sync went through: the record to save with the documents. First contact also says what
   * the phone should hold now, as a change to whatever it holds by then. The two are one
   * update: a record ahead of the documents would read as something deleted here.
   */
  onSynced: (record: LastSynced, change?: (now: Documents) => Documents) => void;
  onSharedData: (documents: Documents) => void;
  /** An organiser's account went: applies these to what the store holds, then takes these days from the server. */
  onMoveNotices: (notices: MoveNotice[], taken: Documents) => void;
  /** The admin removed courses the phone holds (#382): applies these with `followRemovals` to what the store holds. */
  onCourseRemovals: (removals: CourseRemoval[], library: Course[]) => void;
  /** The shared cells as this phone last took them, saved from the last `onSeen`. */
  seen: SeenCells | null;
  /** The phone has caught up with a pull: to save with the documents. */
  onSeen: (cells: SeenCells) => void;
}): DataSync {
  const { enabled, documents, lastSynced, onSynced, onSharedData, onMoveNotices, onCourseRemovals, seen, onSeen } = options;
  const [state, setState] = useState<SyncState>(OFF);
  // Goes up to ask for a push when no document may change to bring one.
  const [another, setAnother] = useState(0);

  // What the account had after the last sync. Later pushes diff against this to work out
  // what was deleted, rather than pulling the whole lot again. It comes from the store, with
  // the documents it goes with, and `handedOver` is the last one this hook gave it: until
  // that's back, the two here are from before, and nothing is pushed. Null until this
  // session's first contact.
  const record = useRef(lastSynced);
  const handedOver = useRef<Snapshot | null>(null);
  // The shared outings as last pulled: which of the phone's rows are someone else's.
  const sharedHas = useRef<Snapshot>(emptySnapshot());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  // The work behind inFlight, for settle to wait on.
  const running = useRef<Promise<void>>(Promise.resolve());
  // Goes up each time sync goes off, so a push that outlives it knows to leave things alone.
  const session = useRef(0);
  // The last sync failed, as with no signal, rather than being still to finish.
  const failed = useRef(false);
  // When first contact last went through this session. A push doesn't count: it reads nothing of the account's.
  const lastContact = useRef<number | null>(null);
  // The golfer came back to Press long enough after that, so the next push is first contact again, until one goes through (#562).
  const due = useRef(false);
  // The push below, with the documents as last rendered.
  const pushNow = useRef<() => void>(() => {});
  // The account was deleted on another phone: every write would be refused, so none is tried.
  const gone = useRef(false);
  const synced = useRef(onSynced);
  const shared = useRef(onSharedData);
  const moved = useRef(onMoveNotices);
  const removed = useRef(onCourseRemovals);
  const seenLast = useRef(seen);
  const caughtUp = useRef(onSeen);
  const latest = useRef(documents);

  useEffect(() => {
    synced.current = onSynced;
    record.current = lastSynced;
    shared.current = onSharedData;
    moved.current = onMoveNotices;
    removed.current = onCourseRemovals;
    seenLast.current = seen;
    caughtUp.current = onSeen;
    latest.current = documents;
  }, [onSynced, lastSynced, onSharedData, onMoveNotices, onCourseRemovals, seen, onSeen, documents]);

  /** Writes down what a sync that began with `began` as the record left the account with. */
  const keep = useCallback((began: LastSynced | null, account: string, has: Snapshot, change?: (now: Documents) => Documents) => {
    handedOver.current = has;
    // Erased while the sync was running: this record isn't one to save either, and what the
    // account had goes with the rest at the next push rather than onto the phone.
    if (record.current?.erased && !began?.erased) synced.current({ account, has, erased: true });
    else synced.current({ account, has }, change);
  }, []);

  const fail = useCallback(async (error: unknown, stillOn: () => boolean) => {
    const failure = await syncFailure(error);
    // Asking takes a round trip, long enough for sync to go off and start again.
    if (!stillOn()) return;
    if (failure.status === 'account-deleted') gone.current = true;
    else failed.current = true;
    setState(failure);
  }, []);

  // Before every push, on both paths below. An organiser's day that's gone makes a
  // push throw, and it would never reach a pull that told it. It only pulls the shared
  // outings if the notices would change something. Null if sync went off meanwhile.
  // A course the admin removed (#382) goes first: the server refuses it back.
  const followServer = useCallback(async (start: Documents, stillOn: () => boolean) => {
    const removals = await pullCourseRemovals(heldCourses(start));
    if (!stillOn()) return null;
    const missing = [...new Set(removals.map((r) => r.kept))].filter((id): id is string => id !== null && !start.courses.some((c) => c.id === id));
    const library = missing.length > 0 ? fromRows(await pullLibraryCourses(missing)).courses : [];
    if (!stillOn()) return null;
    const held = followRemovals(start, removals, library);
    if (held !== start) removed.current(removals, library);
    const removing = { removals, library };

    const notices = await pullMoveNotices();
    if (!stillOn()) return null;
    const nothing = { held, notices: [] as MoveNotice[], taken: NOTHING_TAKEN, ...removing };
    if (applyMoveNotices(held, notices) === held) return nothing;
    const incoming = fromRows(await pullSharedOutings(heldCourses(held)));
    if (!stillOn()) return null;
    const followed = followMoveNotices(held, notices, incoming);
    if (followed.held !== held) moved.current(followed.notices, followed.taken);
    return { ...followed, ...removing };
  }, []);

  // Pull, and either adopt what is there or put it together with what the phone has. `began`
  // is the record as it was when `held` was read. Hands back this account's rows as they now
  // stand on the server, or null if sync went off.
  const contact = useCallback(async (held: Documents, began: LastSynced | null, stillOn: () => boolean): Promise<Snapshot | null> => {
    const local = toRows(held);
    const outcome = await reconcile(local, seenLast.current, began && !began.erased ? began : null);
    if (!stillOn()) return null;
    sharedHas.current = outcome.shared;
    lastContact.current = Date.now();
    due.current = false;
    const { account } = outcome;
    if (outcome.status === 'nothing-to-do') {
      keep(began, account, local);
      return local;
    }
    const [has, holds] =
      outcome.status === 'adopted-remote'
        ? [outcome.snapshot, keepingPhoneOnly(held, adoptedSeason(outcome.snapshot, outcome.shared))]
        : [outcome.own, withRows(held, outcome.phone)];
    keep(began, account, has, (now) => carryingEdits(held, now, holds));
    return has;
  }, [keep]);

  // First contact, when the app starts or someone signs in. Signing out or switching to demo
  // data ends it, so the next sign-in starts with a pull and not a blind push. The record
  // stays, for that pull to be compared with.
  useEffect(() => {
    if (!enabled) {
      handedOver.current = null;
      session.current += 1;
      gone.current = false;
      return;
    }
    if (handedOver.current) return;

    let cancelled = false;
    failed.current = false;
    running.current = (async () => {
      inFlight.current = true;
      setState({ status: 'syncing', at: null, message: null });
      try {
        // The documents as they are now, through the ref: this runs once per
        // session, and the effect below follows the data from then on.
        const began = record.current;
        const read = await followServer(latest.current, () => !cancelled);
        if (!read) return;
        await contact(read.held, began, () => !cancelled);
        if (cancelled) return;
        setState({ status: 'synced', at: Date.now(), message: null });
      } catch (error) {
        await fail(error, () => !cancelled);
      } finally {
        inFlight.current = false;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled, fail, followServer, contact]);

  // Everything after that: push what changed, debounced. If first contact failed, the next
  // change makes it again.
  useEffect(() => {
    if (!enabled) return;

    const push = () => {
      if (gone.current) return;
      // Still busy, as on a slow connection. Dropping this would leave an edit, or the
      // merge after first contact, waiting for the next edit.
      if (inFlight.current) {
        timer.current = setTimeout(push, PUSH_DELAY_MS);
        return;
      }
      const began = record.current;
      const server = handedOver.current;
      // Nothing says yet what the account has. If that's because first contact failed, this
      // makes it again (#561), never a push against a record from before.
      if (!server && !failed.current) return;
      if (server && began?.has !== server) {
        timer.current = setTimeout(push, PUSH_DELAY_MS);
        return;
      }
      const started = session.current;
      failed.current = false;
      inFlight.current = true;
      running.current = (async () => {
        setState((prev) => ({ ...prev, status: 'syncing' }));
        try {
          const stillOn = () => session.current === started;
          const read = await followServer(documents, stillOn);
          if (!read) return;
          const { held, notices, taken, removals, library } = read;
          let has: Snapshot | null;
          // The account's other phone may have scored in what this one just deleted, or played
          // a round with it, and only first contact looks. Erasing means all of it, so it doesn't,
          // even with a catch-up due, which would bring it all back.
          const looksFirst = !began || !server || held !== documents || (!began.erased && (due.current || deletesAnItem(server, toRows(held))));
          if (!looksFirst) {
            // A course neither pull has seen, as one just added from the library (#383): the
            // shared pull says whose it is, so it isn't pushed as this account's own.
            if (holdsUnseenCourse(held, server, sharedHas.current)) {
              sharedHas.current = await pullSharedOutings(heldCourses(held));
              if (!stillOn()) return;
            }
            has = await pushChanges(toRows(held), server, sharedHas.current);
            // Sync went off meanwhile. Writing this down would undo the reset, and
            // coming back on would then skip first contact, trusting a server that
            // a failed account deletion may have emptied.
            if (!stillOn()) return;
            keep(began, began.account, has);
          } else {
            // With move notices, every id it last pushed has moved, so a diff would read each cell
            // as changed and send a blank over a score it hasn't seen. First contact knows better.
            has = await contact(held, began, stillOn);
            if (!has) return;
          }
          // Only now, with this phone's edits safely up, is it safe to let the
          // server's copy of a shared day win.
          sharedHas.current = await pullSharedOutings(heldCourses(latest.current));
          if (session.current !== started) return;
          // What first contact brought isn't rendered yet, so a merge into `latest` would drop
          // it, and the next push would read that as deleted here. Another push merges instead,
          // asked for because a phone that only watches changes nothing to bring one (#562).
          if (looksFirst && record.current?.has !== has) {
            setAnother((n) => n + 1);
            setState({ status: 'synced', at: Date.now(), message: null });
            return;
          }
          const incoming = fromRows(sharedHas.current);
          // The store may not have rendered the notices, or the removals, yet.
          const current = followRemovals(applyFollowed(latest.current, notices, taken), removals, library);
          const merged = mergeShared(current, incoming, createdCourses(has));
          if (changesAnything(current, merged)) shared.current(merged);
          caughtUp.current(seenIn(sharedHas.current));
          setState({ status: 'synced', at: Date.now(), message: null });
        } catch (error) {
          await fail(error, () => session.current === started);
        } finally {
          inFlight.current = false;
        }
      })();
    };

    pushNow.current = push;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(push, PUSH_DELAY_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [enabled, documents, fail, followServer, contact, keep]);

  useEffect(() => {
    if (!enabled || another === 0) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => pushNow.current(), PUSH_DELAY_MS);
  }, [enabled, another]);

  // Coming back to Press (#562): try again what failed, and catch up if it's been a while.
  useEffect(() => {
    if (!enabled) return;

    let on = true;
    const cameBack = () => {
      if (!on) return;
      if (lastContact.current !== null && Date.now() - lastContact.current >= CATCH_UP_AFTER_MS) due.current = true;
      if (!due.current && !failed.current) return;
      if (timer.current) clearTimeout(timer.current);
      pushNow.current();
    };

    // Only from the background: pulling down the notifications on iOS is `inactive` and back.
    let away = false;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') away = true;
      if (next !== 'active' || !away) return;
      away = false;
      // A sync still running may be the catch-up that's due, or fail for having been left.
      void running.current.then(cameBack);
    });
    return () => {
      on = false;
      subscription.remove();
    };
  }, [enabled]);

  const settle = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    return running.current;
  }, []);

  // `off` is derived rather than stored, so it can never be left behind by a
  // sign-out that raced with a push.
  return useMemo(() => ({ ...(enabled ? state : OFF), settle }), [enabled, state, settle]);
}
