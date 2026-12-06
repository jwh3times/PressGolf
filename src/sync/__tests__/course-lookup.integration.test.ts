import { createClient } from '@supabase/supabase-js';

/**
 * Looking a course up on GolfCourseAPI.com through the real `course-lookup` Edge
 * Function (#387), on a local Supabase stack: real auth, the real switch in
 * `server_switches`, and the function's own checks on what the API gives back.
 *
 * The local stack calls a fake GolfCourseAPI (`GOLFCOURSEAPI_FAKE=on` in the gitignored
 * supabase/functions/.env), which needs no key and spends nothing. Its searches find
 * Pine Hollow and Pinehurst's No. 2 for any name with "pine" in it, nothing for
 * "nowhere", and can't be reached for "down"; its course `7k2m9qb4` is Pine Hollow,
 * with a misprinted hole or two, `nnnnnnnn` has no tees, `zzzzzzzz` isn't one it has,
 * and `dddddddd` can't be reached.
 */

const RUN = `l${Date.now().toString(36)}`;
const PASSWORD = 'correct-horse-battery-staple';
const URL = process.env.SUPABASE_TEST_URL!;
const ANON = process.env.SUPABASE_TEST_ANON_KEY!;
const SWITCH = 'golfcourseapi_lookup';

const admin = createClient(URL, process.env.SUPABASE_TEST_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

let accounts = 0;

/** A new account's access token. */
async function signUp(name: string): Promise<string> {
  const client = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signUp({ email: `${name}-${RUN}-${++accounts}@example.com`, password: PASSWORD });
  if (error || !data.session) throw new Error(`sign-up failed: ${error?.message ?? 'no session'}`);
  return data.session.access_token;
}

async function lookUp(token: string | null, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${URL}/functions/v1/course-lookup`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function turn(enabled: boolean) {
  const { error } = await admin.from('server_switches').update({ enabled }).eq('name', SWITCH);
  if (error) throw new Error(`couldn't turn the lookup ${enabled ? 'on' : 'off'}: ${error.message}`);
}

afterAll(async () => {
  await turn(false);
  await admin.auth.stopAutoRefresh();
});

describe('course-lookup against a local Supabase stack (#387)', () => {
  let token: string;
  beforeAll(async () => {
    token = await signUp('lookup');
  });

  describe('while its switch is off', () => {
    beforeAll(() => turn(false));

    it('answers "off" to every question, so the app hides Look it up online', async () => {
      expect(await lookUp(token, {})).toEqual({ status: 200, body: { outcome: 'off' } });
      expect(await lookUp(token, { search: 'Pine Hollow' })).toEqual({ status: 200, body: { outcome: 'off' } });
      expect(await lookUp(token, { course: '7k2m9qb4' })).toEqual({ status: 200, body: { outcome: 'off' } });
      expect(await lookUp(token, { search: 'P' })).toEqual({ status: 200, body: { outcome: 'off' } });
    });
  });

  describe('with its switch on', () => {
    beforeAll(() => turn(true));

    it('says it is on', async () => {
      expect(await lookUp(token, {})).toEqual({ status: 200, body: { outcome: 'on' } });
    });

    it('finds the courses a name matches, for the golfer to pick', async () => {
      expect(await lookUp(token, { search: 'Pine' })).toEqual({
        status: 200,
        body: {
          outcome: 'found',
          matches: [
            { id: '7k2m9qb4', name: 'Pine Hollow Golf Club', place: 'Asheboro, NC' },
            { id: '3hq8vmwz', name: 'Pinehurst Resort, No. 2', place: 'Pinehurst, NC' },
          ],
        },
      });
      expect(await lookUp(token, { search: 'nowhere' })).toEqual({ status: 200, body: { outcome: 'found', matches: [] } });
    });

    it('gives the course picked as a draft: every tee, women’s too, blank where a check says so', async () => {
      const { status, body } = await lookUp(token, { course: '7K2M9QB4' });
      expect(status).toBe(200);
      expect(body.outcome).toBe('course');
      const course = body.course as {
        name: string;
        location: unknown;
        card: { holeCount: number; tees: { name: string; slope: number | null; holes: { par: number | null; strokeIndex: number | null }[] }[] };
      };
      expect(course.name).toBe('Pine Hollow Golf Club');
      expect(course.location).toEqual({ lat: 35.7, lng: -79.8 });
      expect(course.card.holeCount).toBe(9);
      expect(course.card.tees.map((tee) => tee.name)).toEqual(['Blue', 'Red (women’s)']);
      // The fake's Blue tee prints a slope of 200 and gives holes 8 and 9 one index.
      expect(course.card.tees[0].slope).toBeNull();
      expect(course.card.tees[0].holes.map((hole) => hole.strokeIndex)).toEqual([5, 1, 9, 7, 3, 6, 2, null, null]);
      expect(course.card.tees[1].holes.map((hole) => hole.par)).toEqual([4, 4, 3, 4, 4, 4, 5, 4, 4]);
    });

    it('says so when the course has gone from GolfCourseAPI, or has nothing to make a draft of', async () => {
      expect(await lookUp(token, { course: 'zzzzzzzz' })).toEqual({ status: 404, body: { outcome: 'gone' } });
      expect(await lookUp(token, { course: 'nnnnnnnn' })).toEqual({ status: 422, body: { outcome: 'unusable' } });
    });

    it('refuses a body longer than a name or an id could need', async () => {
      expect(await lookUp(token, { search: 'Pine', padding: 'x'.repeat(3_000) })).toMatchObject({ status: 413, body: { outcome: 'bad-request' } });
    });

    it('fails, saying nothing of why, when GolfCourseAPI can’t be reached', async () => {
      expect(await lookUp(token, { search: 'down' })).toEqual({ status: 502, body: { outcome: 'failed' } });
      expect(await lookUp(token, { course: 'dddddddd' })).toEqual({ status: 502, body: { outcome: 'failed' } });
    });

    it('refuses a question it can’t answer, with a reason', async () => {
      const { status, body } = await lookUp(token, { search: 'P' });
      expect(status).toBe(400);
      expect(body).toMatchObject({ outcome: 'bad-request', reason: expect.any(String) });
    });
  });

  it('refuses anyone not signed in, whether the switch is on or off', async () => {
    expect(await lookUp(null, {})).toEqual({ status: 401, body: { outcome: 'not-signed-in' } });
    expect(await lookUp('not-a-token', { search: 'Pine' })).toEqual({ status: 401, body: { outcome: 'not-signed-in' } });
  });

  it('keeps the switch out of every client’s reach', async () => {
    await turn(false);
    const golfer = createClient(URL, ANON, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: seen } = await golfer.from('server_switches').select('*');
    expect(seen ?? []).toEqual([]);
    await golfer.from('server_switches').update({ enabled: true }).eq('name', SWITCH);
    const { data: still } = await admin.from('server_switches').select('enabled').eq('name', SWITCH).single();
    expect(still?.enabled).toBe(false);
  });
});
