import { fetchOnline, lookupIsOn, searchOnline } from '../lookup';
import { getSupabase } from '../supabase';

jest.mock('../supabase', () => ({ getSupabase: jest.fn() }));

const mockGetSupabase = getSupabase as jest.MockedFunction<typeof getSupabase>;

/** A client whose function call answers as given; a non-2xx reply carries its body in `context`, as supabase-js does. */
function client(answer: { data?: unknown; error?: { name: string; context?: unknown } | null }) {
  const invoke = jest.fn(() => Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null }));
  mockGetSupabase.mockReturnValue({ functions: { invoke } } as never);
  return invoke;
}

const httpError = (body: unknown) => ({ name: 'FunctionsHttpError', context: { json: () => Promise.resolve(body) } });
const noSignal = { name: 'FunctionsFetchError' };

const match = { id: '7k2m9qb4', name: 'Pine Hollow Golf Club', place: 'Asheboro, NC' };
const course = { name: 'Pine Hollow Golf Club', location: { lat: 35.7, lng: -79.8 }, card: { holeCount: 9, tees: [] } };

beforeEach(() => jest.clearAllMocks());

describe('whether the online lookup is on (#387)', () => {
  it('asks the server with nothing, and is on only when it says so', async () => {
    const invoke = client({ data: { outcome: 'on' } });
    await expect(lookupIsOn()).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith('course-lookup', { body: {} });
    client({ data: { outcome: 'off' } });
    await expect(lookupIsOn()).resolves.toBe(false);
    client({ error: httpError({ outcome: 'not-signed-in' }) });
    await expect(lookupIsOn()).resolves.toBe(false);
    mockGetSupabase.mockReturnValue(null);
    await expect(lookupIsOn()).resolves.toBe(false);
  });

  it('throws when the server can’t be reached, which the app takes as off', async () => {
    client({ error: noSignal });
    await expect(lookupIsOn()).rejects.toThrow('Check your signal');
  });
});

describe('looking a course up online (#387)', () => {
  it('searches a name, and fetches the course picked by its id', async () => {
    const invoke = client({ data: { outcome: 'found', matches: [match] } });
    await expect(searchOnline('Pine Hollow')).resolves.toEqual({ outcome: 'found', matches: [match] });
    expect(invoke).toHaveBeenCalledWith('course-lookup', { body: { search: 'Pine Hollow' } });
    const fetching = client({ data: { outcome: 'course', course } });
    await expect(fetchOnline('7k2m9qb4')).resolves.toEqual({ outcome: 'course', course });
    expect(fetching).toHaveBeenCalledWith('course-lookup', { body: { course: '7k2m9qb4' } });
  });

  it('says why when it can’t: no signal, switched off since, the course gone, or a bad request’s own reason', async () => {
    client({ error: noSignal });
    await expect(searchOnline('Pine Hollow')).resolves.toEqual({ outcome: 'failed', reason: expect.stringContaining('Check your signal') });
    client({ data: { outcome: 'off' } });
    await expect(searchOnline('Pine Hollow')).resolves.toEqual({ outcome: 'failed', reason: expect.stringContaining('The online lookup is off') });
    client({ error: httpError({ outcome: 'gone' }) });
    await expect(fetchOnline('zzzzzzzz')).resolves.toEqual({ outcome: 'failed', reason: expect.stringContaining('has gone from the online lookup') });
    client({ error: httpError({ outcome: 'unusable' }) });
    await expect(fetchOnline('nnnnnnnn')).resolves.toEqual({ outcome: 'failed', reason: expect.stringContaining('hasn’t that course’s tees') });
    client({ error: httpError({ outcome: 'bad-request', reason: 'Search with 2 to 80 letters of the course’s name.' }) });
    await expect(searchOnline('P')).resolves.toEqual({ outcome: 'failed', reason: 'Search with 2 to 80 letters of the course’s name.' });
  });

  it('turns anything else into a failure worth typing the course in for', async () => {
    const later = { outcome: 'failed', reason: expect.stringContaining('Try again later') };
    for (const body of [{ outcome: 'failed' }, { outcome: 'not-signed-in' }, { outcome: 'bad-request' }, { outcome: 'failed', reason: 'GolfCourseAPI said 500' }]) {
      client({ error: httpError(body) });
      await expect(searchOnline('Pine Hollow')).resolves.toEqual(later);
    }
    // An answer that isn't the one asked for, such as a search's to a course.
    client({ data: { outcome: 'found', matches: [match] } });
    await expect(fetchOnline('7k2m9qb4')).resolves.toEqual(later);
    client({ data: { outcome: 'course', course } });
    await expect(searchOnline('Pine Hollow')).resolves.toEqual(later);
    client({ error: { name: 'FunctionsHttpError', context: { json: () => Promise.reject(new Error('not JSON')) } } });
    await expect(fetchOnline('7k2m9qb4')).resolves.toEqual(later);
    mockGetSupabase.mockReturnValue(null);
    await expect(searchOnline('Pine Hollow')).resolves.toEqual(later);
  });
});
