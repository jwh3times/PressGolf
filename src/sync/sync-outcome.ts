import { mergeShared } from './merge-shared';
import { fromRows, type Documents, type Snapshot } from './rows';
import { accountGone } from './supabase';

/**
 * What a sync leaves behind, apart from the hook that runs it. Nothing here touches React or
 * React Native, so the integration suite can run it in plain Node against a real server.
 */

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

/** The courses this account created: the ones it last pushed, which the shared merge leaves as the phone has them. */
export const createdCourses = (own: Snapshot | null): ReadonlySet<string> => new Set((own?.courses ?? []).map((course) => course.id));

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
