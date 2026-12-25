import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Course } from '../domain/types';
import { followRemovals, type CourseRemoval } from './course-removals';
import { pullCourseRemovals, pullLibraryCourses, pullMoveNotices, pullSharedOutings, pushChanges, reconcile } from './remote';
import { changesAnything, mergeShared } from './merge-shared';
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
 * Keeps one account's data on the server.
 *
 * Nothing here is on the path of an edit. The store has already saved to the
 * phone by the time this runs, and every failure leaves the app exactly as it
 * was — the status goes to `error`, the intent stays in the local data, and
 * the next change tries again. That is the whole point: the back nine has no
 * signal, and scoring cannot wait for a server.
 */
export function useDataSync(options: {
  enabled: boolean;
  documents: Documents;
  /** Takes the server's copy of what it names: everything, or only the bag. */
  onAdoptRemote: (documents: Partial<Documents>) => void;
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
  const { enabled, documents, onAdoptRemote, onSharedData, onMoveNotices, onCourseRemovals, seen, onSeen } = options;
  const [state, setState] = useState<SyncState>(OFF);

  // What we believe the server is holding. Later pushes diff against this to
  // work out what was deleted, rather than pulling the whole lot again.
  const serverHas = useRef<Snapshot | null>(null);
  // The shared outings as last pulled: which of the phone's rows are someone else's.
  const sharedHas = useRef<Snapshot>(emptySnapshot());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  // The work behind inFlight, for settle to wait on.
  const running = useRef<Promise<void>>(Promise.resolve());
  // Goes up each time sync goes off, so a push that outlives it knows to leave things alone.
  const session = useRef(0);
  // The account was deleted on another phone: every write would be refused, so none is tried.
  const gone = useRef(false);
  const adopt = useRef(onAdoptRemote);
  const shared = useRef(onSharedData);
  const moved = useRef(onMoveNotices);
  const removed = useRef(onCourseRemovals);
  const seenLast = useRef(seen);
  const caughtUp = useRef(onSeen);
  const latest = useRef(documents);

  useEffect(() => {
    adopt.current = onAdoptRemote;
    shared.current = onSharedData;
    moved.current = onMoveNotices;
    removed.current = onCourseRemovals;
    seenLast.current = seen;
    caughtUp.current = onSeen;
    latest.current = documents;
  }, [onAdoptRemote, onSharedData, onMoveNotices, onCourseRemovals, seen, onSeen, documents]);

  const fail = useCallback(async (error: unknown, stillOn: () => boolean) => {
    const failed = await syncFailure(error);
    // Asking takes a round trip, long enough for sync to go off and start again.
    if (!stillOn()) return;
    if (failed.status === 'account-deleted') gone.current = true;
    setState(failed);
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

  // Pull, and either adopt what is there or send ours up.
  const contact = useCallback(async (held: Documents, stillOn: () => boolean) => {
    const local = toRows(held);
    const outcome = await reconcile(local, seenLast.current);
    if (!stillOn()) return;
    sharedHas.current = outcome.shared;
    if (outcome.status === 'adopted-remote') {
      serverHas.current = outcome.snapshot;
      adopt.current(keepingPhoneOnly(held, adoptedSeason(outcome.snapshot, outcome.shared)));
    } else {
      serverHas.current = outcome.status === 'pushed' ? outcome.own : local;
      if (outcome.status === 'pushed' && outcome.newerCourses?.length) {
        // Its own courses the server has on a newer version, as approved (#381), merged into
        // what the store holds now, not what it held when this began.
        const ids = new Set(outcome.newerCourses);
        const newer = { ...NOTHING_TAKEN, courses: fromRows(outcome.own).courses.filter((course) => ids.has(course.id)) };
        const merged = mergeShared(latest.current, newer);
        if (changesAnything(latest.current, merged)) shared.current(merged);
      }
      if (outcome.status === 'pushed' && (outcome.clubs || outcome.bag_settings || outcome.marks)) {
        const taken = fromRows({
          ...emptySnapshot(),
          clubs: outcome.clubs ?? [],
          bag_settings: outcome.bag_settings ?? [],
          marks: outcome.marks ?? [],
        });
        adopt.current({
          ...(outcome.clubs ? { clubs: taken.clubs } : {}),
          ...(taken.usualScore ? { usualScore: taken.usualScore } : {}),
          ...(outcome.marks ? { marks: taken.marks } : {}),
        });
      }
    }
  }, []);

  // First contact: pull, and either adopt what is there or send ours up.
  // Signing out or switching to demo data drops the belief about the server,
  // so the next sign-in starts with a pull rather than a blind push.
  useEffect(() => {
    if (!enabled) {
      serverHas.current = null;
      session.current += 1;
      gone.current = false;
      return;
    }
    if (serverHas.current) return;

    let cancelled = false;
    running.current = (async () => {
      inFlight.current = true;
      setState({ status: 'syncing', at: null, message: null });
      try {
        // The documents as they are now, through the ref: this runs once per
        // session, and the effect below follows the data from then on.
        const read = await followServer(latest.current, () => !cancelled);
        if (!read) return;
        await contact(read.held, () => !cancelled);
        if (cancelled) return;
        setState({ status: 'synced', at: Date.now(), message: null });
      } catch (error) {
        if (!cancelled) await fail(error, () => !cancelled);
      } finally {
        inFlight.current = false;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled, fail, followServer, contact]);

  // Everything after that: push what changed, debounced.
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
      if (!serverHas.current) return;
      const server = serverHas.current;
      const started = session.current;
      inFlight.current = true;
      running.current = (async () => {
        setState((prev) => ({ ...prev, status: 'syncing' }));
        try {
          const stillOn = () => session.current === started;
          const read = await followServer(documents, stillOn);
          if (!read) return;
          const { held, notices, taken, removals, library } = read;
          if (held === documents) {
            // A course neither pull has seen, as one just added from the library (#383): the
            // shared pull says whose it is, so it isn't pushed as this account's own.
            if (holdsUnseenCourse(held, server, sharedHas.current)) {
              sharedHas.current = await pullSharedOutings(heldCourses(held));
              if (!stillOn()) return;
            }
            const pushed = await pushChanges(toRows(held), server, sharedHas.current);
            // Sync went off meanwhile. Writing this down would undo the reset, and
            // coming back on would then skip first contact, trusting a server that
            // a failed account deletion may have emptied.
            if (!stillOn()) return;
            serverHas.current = pushed;
          } else {
            // Every id it last pushed has moved, so a diff would read each cell as changed
            // and send a blank over a score it hasn't seen. First contact knows better.
            await contact(held, stillOn);
            if (!stillOn()) return;
          }
          // Only now, with this phone's edits safely up, is it safe to let the
          // server's copy of a shared day win.
          sharedHas.current = await pullSharedOutings(heldCourses(latest.current));
          if (session.current !== started) return;
          const incoming = fromRows(sharedHas.current);
          // The store may not have rendered the notices, or the removals, yet.
          const current = followRemovals(applyFollowed(latest.current, notices, taken), removals, library);
          const merged = mergeShared(current, incoming, createdCourses(serverHas.current));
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

    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(push, PUSH_DELAY_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [enabled, documents, fail, followServer, contact]);

  const settle = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    return running.current;
  }, []);

  // `off` is derived rather than stored, so it can never be left behind by a
  // sign-out that raced with a push.
  return useMemo(() => ({ ...(enabled ? state : OFF), settle }), [enabled, state, settle]);
}
