/**
 * Looking a course up on GolfCourseAPI.com, through the server's `course-lookup` (#387).
 *
 * Online only, like the library search, and only while the server has the lookup
 * switched on: until then the app doesn't offer it. A search gives the courses a name
 * matches, and the one the golfer picks comes back as a draft of its tees, checked by
 * the same rules as a scan's. Each is one request on Press's GolfCourseAPI account, so
 * nothing here searches as the golfer types.
 */
import type { LookedUpCourse } from '../domain/course-draft';
import { getSupabase } from './supabase';

/** A course the lookup found, for the golfer to pick. */
export interface LookupMatch {
  id: string;
  name: string;
  /** Its town and state; empty when GolfCourseAPI has neither. */
  place: string;
}

export type LookupSearch = { outcome: 'found'; matches: LookupMatch[] } | { outcome: 'failed'; reason: string };
export type LookupCourse = { outcome: 'course'; course: LookedUpCourse } | { outcome: 'failed'; reason: string };

const NO_SIGNAL = 'Couldn’t reach Press to look it up. Check your signal, or type the course in.';
const FAILED = 'Couldn’t look it up just now. Try again later, or type the course in.';
const OFF = 'The online lookup is off just now. Type the course in instead.';
const GONE = 'That course has gone from the online lookup. Pick another, or type it in.';
const UNUSABLE = 'The online lookup hasn’t that course’s tees in a form Press can use. Pick another, or type it in.';

type Reply = { outcome?: string; reason?: string; matches?: LookupMatch[]; course?: LookedUpCourse };

/** Asks `course-lookup`, and reads its answer whether it came as a success or an error. */
async function ask(body: Record<string, string>): Promise<Reply | 'no-signal'> {
  const supabase = getSupabase();
  if (!supabase) return { outcome: 'failed' };
  const { data, error } = await supabase.functions.invoke('course-lookup', { body });
  if (!error) return data as Reply;
  if (error.name === 'FunctionsFetchError') return 'no-signal';
  try {
    return (await (error.context as Response).json()) as Reply;
  } catch {
    return { outcome: 'failed' };
  }
}

/** The reason to give for an answer that wasn't what was asked for. */
function reasonFor(reply: Reply | 'no-signal'): string {
  if (reply === 'no-signal') return NO_SIGNAL;
  if (reply.outcome === 'off') return OFF;
  if (reply.outcome === 'gone') return GONE;
  if (reply.outcome === 'unusable') return UNUSABLE;
  return reply.outcome === 'bad-request' && reply.reason ? reply.reason : FAILED;
}

/** Whether the server has the lookup on. Throws when it can't be asked, which the app takes as off. */
export async function lookupIsOn(): Promise<boolean> {
  const reply = await ask({});
  if (reply === 'no-signal') throw new Error(NO_SIGNAL);
  return reply.outcome === 'on';
}

/** The courses GolfCourseAPI has by this name. Never throws. */
export async function searchOnline(term: string): Promise<LookupSearch> {
  const reply = await ask({ search: term });
  if (reply !== 'no-signal' && reply.outcome === 'found' && Array.isArray(reply.matches)) return { outcome: 'found', matches: reply.matches };
  return { outcome: 'failed', reason: reasonFor(reply) };
}

/** The course the golfer picked, as a draft of its tees. Never throws. */
export async function fetchOnline(id: string): Promise<LookupCourse> {
  const reply = await ask({ course: id });
  if (reply !== 'no-signal' && reply.outcome === 'course' && reply.course) return { outcome: 'course', course: reply.course };
  return { outcome: 'failed', reason: reasonFor(reply) };
}
