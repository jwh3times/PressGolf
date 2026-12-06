// The port between `course-lookup` and GolfCourseAPI.com (#387).
//
// In production it is the API itself, with the function's `GOLFCOURSEAPI_KEY`. On the
// local stack it's `fakeApi`, which needs no key and spends nothing: its answers are
// below, shaped by the API's OpenAPI spec (v1.4.0), so the integration suite can see
// the function's checks applied. Either way the function checks what comes back
// (`matchesFrom`, `lookedUp`).

/** What the function asks GolfCourseAPI: a search by name, and one course by its id. */
export interface CourseApi {
  /** The API's search answer, unchecked. */
  search(term: string): Promise<unknown>;
  /** The API's course, unchecked; null when it has no course with that id. */
  course(id: string): Promise<unknown>;
}

/** The API couldn't be reached, turned the key away, or answered with an error. */
export class ApiDown extends Error {}

const BASE = 'https://api.golfcourseapi.com/v1';

/** How long the golfer waits on the API before Press says it failed. */
const TIMEOUT_MS = 10_000;

export function golfCourseApi(key: string): CourseApi {
  const get = async (path: string): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetch(`${BASE}${path}`, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new ApiDown(error instanceof Error ? error.name : 'no connection');
    }
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ApiDown(`status ${response.status}`);
    }
    try {
      return await response.json();
    } catch {
      throw new ApiDown('not JSON');
    }
  };
  return {
    search: (term) => get(`/search?search_query=${encodeURIComponent(term)}`),
    course: (id) => get(`/courses/${encodeURIComponent(id)}`),
  };
}

/** What decides which API a deployment has: its own URL, and two of its secrets. */
export interface ApiSettings {
  /** `SUPABASE_URL`: plain http only on the local stack. */
  url: string | undefined;
  /** `GOLFCOURSEAPI_KEY`. */
  key: string | undefined;
  /** `GOLFCOURSEAPI_FAKE`. */
  fake: string | undefined;
}

/**
 * The API this deployment has, or none, which keeps the lookup off. The fake, only on
 * the local stack with `GOLFCOURSEAPI_FAKE` on: a hosted project is served over https,
 * so it never gets it. Anywhere else, the real API, once it has a key.
 */
export function apiFor({ url, key, fake }: ApiSettings): CourseApi | null {
  const local = URL.canParse(url ?? '') && new URL(url!).protocol === 'http:';
  if (local && fake === 'on') return fakeApi;
  return key ? golfCourseApi(key) : null;
}

const hole = (par: number, yardage: number, handicap: number) => ({ par, yardage, handicap });

const PINE_HOLLOW_SUMMARY = {
  id: '7k2m9qb4',
  club_name: 'Pine Hollow Golf Club',
  course_name: 'Pine Hollow',
  location: { address: '1 Fairway Dr', city: 'Asheboro', state: 'NC', country: 'United States', latitude: 35.7, longitude: -79.8 },
  tees: { male: 1, female: 1 },
};

/** Pine Hollow's nine, as the fake gives it: its Blue tee misprints a slope and an index. */
const PINE_HOLLOW = {
  ...PINE_HOLLOW_SUMMARY,
  tees: {
    male: [
      {
        tee_name: 'Blue',
        course_rating: 35.8,
        slope_rating: 200,
        total_yards: 3338,
        number_of_holes: 9,
        par_total: 36,
        holes: [
          hole(4, 380, 5),
          hole(4, 402, 1),
          hole(3, 165, 9),
          hole(4, 355, 7),
          hole(4, 410, 3),
          hole(4, 371, 6),
          hole(5, 520, 2),
          hole(4, 340, 4),
          hole(4, 395, 4),
        ],
      },
    ],
    female: [
      {
        tee_name: 'Red',
        course_rating: 34.1,
        slope_rating: 118,
        total_yards: 2790,
        number_of_holes: 9,
        par_total: 36,
        holes: [
          hole(4, 320, 5),
          hole(4, 335, 1),
          hole(3, 120, 9),
          hole(4, 300, 7),
          hole(4, 340, 3),
          hole(4, 310, 6),
          hole(5, 430, 2),
          hole(4, 290, 8),
          hole(4, 330, 4),
        ],
      },
    ],
  },
};

const NO_2_SUMMARY = {
  id: '3hq8vmwz',
  club_name: 'Pinehurst Resort',
  course_name: 'No. 2',
  location: { city: 'Pinehurst', state: 'NC', country: 'United States' },
  tees: { male: 5, female: 2 },
};

/** The local stack's GolfCourseAPI: the answers the integration suite expects. */
export const fakeApi: CourseApi = {
  search: async (term) => {
    if (/down/i.test(term)) throw new ApiDown('the fake is down');
    return { courses: /pine/i.test(term) ? [PINE_HOLLOW_SUMMARY, NO_2_SUMMARY] : [] };
  },
  course: async (id) => {
    if (id === 'dddddddd') throw new ApiDown('the fake is down');
    // A course with no tees to make a draft of.
    if (id === 'nnnnnnnn') return { ...PINE_HOLLOW, id, tees: { male: [], female: [] } };
    return id === PINE_HOLLOW.id ? PINE_HOLLOW : null;
  },
};
