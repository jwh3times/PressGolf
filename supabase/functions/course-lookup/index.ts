// Looks a course up on GolfCourseAPI.com, one at a time when a golfer asks (#387, spec
// #376).
//
// The phone asks with nothing, to learn whether the lookup is on; with a name, for the
// courses it matches; or with the id of the one the golfer picked, for that course as a
// draft of its tees, checked by the scan's rules. It never copies more than the course
// asked for. Each search and each course is one request on the maintainer's
// GolfCourseAPI account.
//
// It is on only while the `golfcourseapi_lookup` switch in `server_switches` is on and
// the function has an API: `GOLFCOURSEAPI_KEY`, a function secret, or, on the local
// stack served over plain http with `GOLFCOURSEAPI_FAKE` on, the fake in `api.ts`, so a
// test never needs a key. Off, it answers "off" to everything, and the app hides
// **Look it up online**. A hosted project is served over https, so it never gets the
// fake.
//
// The version is pinned because every merge to main deploys this function. It moves
// with the app's: scripts/edge-function-pins.test.mjs fails when they differ.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { corsHeaders } from 'npm:@supabase/supabase-js@2.120.0/cors';
import { ApiDown, apiFor } from './api.ts';
import { checkRequest, lookedUp, matchesFrom, type LookedUp, type Match } from './course.ts';

type Reply =
  | { outcome: 'off' }
  | { outcome: 'on' }
  | { outcome: 'found'; matches: Match[] }
  | { outcome: 'course'; course: LookedUp }
  | { outcome: 'gone' }
  | { outcome: 'unusable' }
  | { outcome: 'bad-request'; reason: string }
  | { outcome: 'not-signed-in' }
  | { outcome: 'failed' };

function reply(body: Reply, status: number): Response {
  return Response.json(body, { status, headers: corsHeaders });
}

/** More than a name or an id could ever need. */
const MAX_BODY_CHARS = 2_000;

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return reply({ outcome: 'failed' }, 405);

  const token = request.headers.get('Authorization')?.replace(/^Bearer /i, '');
  if (!token) return reply({ outcome: 'not-signed-in' }, 401);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: verified, error: tokenError } = await admin.auth.getUser(token);
  if (tokenError || !verified.user) {
    if (tokenError && tokenError.status !== 401 && tokenError.status !== 403 && tokenError.code !== 'user_not_found') {
      console.error('course-lookup: reading the token failed', tokenError.code, tokenError.status);
      return reply({ outcome: 'failed' }, 500);
    }
    return reply({ outcome: 'not-signed-in' }, 401);
  }

  // Off, it answers "off" to everything, whatever was asked.
  const api = apiFor({
    url: Deno.env.get('SUPABASE_URL'),
    key: Deno.env.get('GOLFCOURSEAPI_KEY'),
    fake: Deno.env.get('GOLFCOURSEAPI_FAKE'),
  });
  if (!api) return reply({ outcome: 'off' }, 200);
  const { data: lookupSwitch, error: switchError } = await admin
    .from('server_switches')
    .select('enabled')
    .eq('name', 'golfcourseapi_lookup')
    .maybeSingle();
  if (switchError) {
    console.error('course-lookup: reading the switch failed', switchError.code);
    return reply({ outcome: 'failed' }, 500);
  }
  if (!lookupSwitch?.enabled) return reply({ outcome: 'off' }, 200);

  // Refused unread when it says it's longer than a name or an id could need, and
  // refused once read when it is.
  const tooLong = () => reply({ outcome: 'bad-request', reason: 'Ask for one course at a time.' }, 413);
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY_CHARS) return tooLong();
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) return tooLong();
  const checked = checkRequest(json(text));
  if (!checked.ok) return reply({ outcome: 'bad-request', reason: checked.reason }, 400);

  const { ask } = checked;
  if (ask.kind === 'status') return reply({ outcome: 'on' }, 200);
  try {
    if (ask.kind === 'search') return reply({ outcome: 'found', matches: matchesFrom(await api.search(ask.term)) }, 200);
    const found = await api.course(ask.id);
    if (found === null) return reply({ outcome: 'gone' }, 404);
    // A course the checks can't make a draft of: no tee, or not 9 or 18 holes.
    const course = lookedUp(found);
    return course ? reply({ outcome: 'course', course }, 200) : reply({ outcome: 'unusable' }, 422);
  } catch (error) {
    console.error('course-lookup: GolfCourseAPI failed', error instanceof ApiDown ? error.message : 'unknown');
    return reply({ outcome: 'failed' }, 502);
  }
});
