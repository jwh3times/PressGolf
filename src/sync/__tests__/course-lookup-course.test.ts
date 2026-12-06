import { apiFor, fakeApi } from '../../../supabase/functions/course-lookup/api';
import { checkRequest, lookedUp, matchesFrom } from '../../../supabase/functions/course-lookup/course';

/**
 * What `course-lookup` makes of a course GolfCourseAPI.com gives it (#387): the
 * course's name and location, and its tees as a draft, checked by the same rules as a
 * scan's. The shapes here follow the API's OpenAPI spec (v1.4.0): tees come in a
 * `male` list and a `female` one, each hole with its par, yardage and handicap.
 */

/** A hole of a tee, as the API gives one. */
const hole = (par: number, yardage: number, handicap: number) => ({ par, yardage, handicap });

/** Nine holes: par 4 but for a par 3 at the 3rd and a par 5 at the 7th. */
const NINE = [
  hole(4, 380, 5),
  hole(4, 402, 1),
  hole(3, 165, 9),
  hole(4, 355, 7),
  hole(4, 410, 3),
  hole(4, 371, 6),
  hole(5, 520, 2),
  hole(4, 340, 8),
  hole(4, 395, 4),
];

const blue = {
  tee_name: 'Blue',
  course_rating: 35.8,
  slope_rating: 131,
  total_yards: 3338,
  number_of_holes: 9,
  par_total: 36,
  holes: NINE,
};

function course(overrides: Record<string, unknown> = {}) {
  return {
    id: '7k2m9qb4',
    club_name: 'Pine Hollow Golf Club',
    course_name: 'Pine Hollow',
    location: { address: '1 Fairway Dr', city: 'Asheboro', state: 'NC', country: 'United States', latitude: 35.7, longitude: -79.8 },
    tees: { male: [blue], female: [] },
    ...overrides,
  };
}

describe('a course from GolfCourseAPI.com, as a draft', () => {
  it('gives the club’s name, where it is, and each tee with its slope, rating and holes', () => {
    expect(lookedUp(course())).toEqual({
      name: 'Pine Hollow Golf Club',
      location: { lat: 35.7, lng: -79.8 },
      card: {
        holeCount: 9,
        tees: [
          {
            name: 'Blue',
            slope: 131,
            rating: 35.8,
            holes: [
              { number: 1, par: 4, strokeIndex: 5, yards: 380 },
              { number: 2, par: 4, strokeIndex: 1, yards: 402 },
              { number: 3, par: 3, strokeIndex: 9, yards: 165 },
              { number: 4, par: 4, strokeIndex: 7, yards: 355 },
              { number: 5, par: 4, strokeIndex: 3, yards: 410 },
              { number: 6, par: 4, strokeIndex: 6, yards: 371 },
              { number: 7, par: 5, strokeIndex: 2, yards: 520 },
              { number: 8, par: 4, strokeIndex: 8, yards: 340 },
              { number: 9, par: 4, strokeIndex: 4, yards: 395 },
            ],
          },
        ],
      },
    });
  });

  it('keeps the women’s tees too, after the men’s, each named as the women’s', () => {
    const red = { ...blue, tee_name: 'Red', course_rating: 34.1, slope_rating: 118 };
    const found = lookedUp(course({ tees: { male: [blue, { ...red, course_rating: 33.2, slope_rating: 112 }], female: [red] } }));
    expect(found?.card.tees.map(({ name, slope, rating }) => ({ name, slope, rating }))).toEqual([
      { name: 'Blue', slope: 131, rating: 35.8 },
      { name: 'Red', slope: 112, rating: 33.2 },
      { name: 'Red (women’s)', slope: 118, rating: 34.1 },
    ]);
  });

  it('keeps the women’s tees however many men’s there are, and a course with only women’s', () => {
    const men = Array.from({ length: 13 }, (_, i) => ({ ...blue, tee_name: `Men ${i + 1}` }));
    const red = { ...blue, tee_name: 'Red' };
    expect(lookedUp(course({ tees: { male: men, female: [red] } }))?.card.tees.at(-1)?.name).toBe('Red (women’s)');
    expect(lookedUp(course({ tees: { female: [red] } }))?.card).toMatchObject({ holeCount: 9, tees: [{ name: 'Red (women’s)' }] });
  });

  it('holds the women’s tees to the men’s hole count, as one course has one', () => {
    const eighteen = { ...blue, tee_name: 'Red', number_of_holes: 18, holes: [...NINE, ...NINE] };
    const card = lookedUp(course({ tees: { male: [blue], female: [eighteen] } }))!.card;
    expect(card.holeCount).toBe(9);
    expect(card.tees.map((tee) => tee.holes.length)).toEqual([9, 9]);
  });

  it('names a club’s course by both when the club’s name doesn’t hold it', () => {
    expect(lookedUp(course({ club_name: 'Pinehurst Resort', course_name: 'No. 2' }))?.name).toBe('Pinehurst Resort, No. 2');
    expect(lookedUp(course({ club_name: 'Augusta National Golf Club', course_name: 'augusta national' }))?.name).toBe('Augusta National Golf Club');
    expect(lookedUp(course({ club_name: ' ', course_name: 'Pine Hollow' }))?.name).toBe('Pine Hollow');
    expect(lookedUp(course({ club_name: null, course_name: undefined }))?.name).toBeNull();
  });

  it('has no location for a course the API has no coordinates for, or ones off the globe', () => {
    expect(lookedUp(course({ location: { city: 'Asheboro', state: 'NC' } }))?.location).toBeNull();
    expect(lookedUp(course({ location: { latitude: 95, longitude: -79.8 } }))?.location).toBeNull();
    expect(lookedUp(course({ location: { latitude: 35.7, longitude: '-79.8' } }))?.location).toBeNull();
    expect(lookedUp(course({ location: null }))?.location).toBeNull();
  });

  it('leaves blank what the scan’s checks refuse: a par past 6, a shared index, a slope past 155', () => {
    const holes = NINE.map((h, i) => (i === 0 ? { ...h, par: 8 } : i === 8 ? { ...h, handicap: 5 } : h));
    const tee = lookedUp(course({ tees: { male: [{ ...blue, slope_rating: 200, holes }] } }))!.card.tees[0];
    expect(tee.slope).toBeNull();
    expect(tee.holes[0]).toEqual({ number: 1, par: null, strokeIndex: null, yards: 380 });
    expect(tee.holes[8]).toEqual({ number: 9, par: 4, strokeIndex: null, yards: 395 });
  });

  it('makes nothing of a course with no tees', () => {
    expect(lookedUp(course({ tees: { male: [], female: [] } }))).toBeNull();
    expect(lookedUp(course({ tees: undefined }))).toBeNull();
    expect(lookedUp(null)).toBeNull();
  });
});

describe('a search on GolfCourseAPI.com, as matches to pick from', () => {
  const summary = (overrides: Record<string, unknown> = {}) => ({
    id: '7k2m9qb4',
    club_name: 'Pine Hollow Golf Club',
    course_name: 'Pine Hollow',
    location: { city: 'Asheboro', state: 'NC', country: 'United States' },
    tees: { male: 4, female: 2 },
    ...overrides,
  });

  it('gives each course its id, name and town, in the order the API ranks them', () => {
    const second = summary({ id: '3hq8vmwz', club_name: 'Pinehurst Resort', course_name: 'No. 2', location: { city: 'Pinehurst', state: 'NC' } });
    expect(matchesFrom({ courses: [summary(), second] })).toEqual([
      { id: '7k2m9qb4', name: 'Pine Hollow Golf Club', place: 'Asheboro, NC' },
      { id: '3hq8vmwz', name: 'Pinehurst Resort, No. 2', place: 'Pinehurst, NC' },
    ]);
  });

  it('skips a course with no id to fetch it by or no name, and keeps the first 10', () => {
    const many = Array.from({ length: 12 }, (_, i) => summary({ id: `abcdefg${i.toString(36)}` }));
    expect(matchesFrom({ courses: [summary({ id: 'nope' }), summary({ club_name: '', course_name: '' }), ...many] })).toHaveLength(10);
    expect(matchesFrom({ courses: [summary({ club_name: '', course_name: '' })] })).toEqual([]);
    expect(matchesFrom({ courses: [summary({ location: {} })] })[0].place).toBe('');
    expect(matchesFrom({})).toEqual([]);
    expect(matchesFrom(null)).toEqual([]);
  });
});

describe('what the phone asks course-lookup', () => {
  it('asks whether the lookup is on, searches a name, or fetches a course it picked', () => {
    expect(checkRequest({})).toEqual({ ok: true, ask: { kind: 'status' } });
    expect(checkRequest({ search: '  Pine Hollow ' })).toEqual({ ok: true, ask: { kind: 'search', term: 'Pine Hollow' } });
    expect(checkRequest({ course: '7K2M9QB4' })).toEqual({ ok: true, ask: { kind: 'course', id: '7k2m9qb4' } });
  });

  it('refuses a name too short to search or too long, an id the API couldn’t have given, and both at once', () => {
    expect(checkRequest({ search: 'P' })).toMatchObject({ ok: false });
    expect(checkRequest({ search: 'x'.repeat(81) })).toMatchObject({ ok: false });
    expect(checkRequest({ course: '7k2m9qb' })).toMatchObject({ ok: false });
    expect(checkRequest({ course: '7k2m9qbi' })).toMatchObject({ ok: false });
    expect(checkRequest({ search: 'Pine Hollow', course: '7k2m9qb4' })).toMatchObject({ ok: false });
    expect(checkRequest(null)).toEqual({ ok: true, ask: { kind: 'status' } });
  });
});

describe('which GolfCourseAPI course-lookup calls', () => {
  const hosted = 'https://abcd.supabase.co';
  const local = 'http://127.0.0.1:54351';

  it('has none, so the lookup is off, without a key: on the local stack too, unless the fake is on', () => {
    expect(apiFor({ url: hosted, key: undefined, fake: undefined })).toBeNull();
    expect(apiFor({ url: hosted, key: '', fake: 'on' })).toBeNull();
    expect(apiFor({ url: local, key: undefined, fake: 'off' })).toBeNull();
    expect(apiFor({ url: undefined, key: undefined, fake: 'on' })).toBeNull();
  });

  it('calls the fake only on the local stack with it on, and the real API with a key', () => {
    expect(apiFor({ url: local, key: undefined, fake: 'on' })).toBe(fakeApi);
    expect(apiFor({ url: local, key: 'key', fake: 'on' })).toBe(fakeApi);
    const real = apiFor({ url: hosted, key: 'key', fake: 'on' });
    expect(real).not.toBeNull();
    expect(real).not.toBe(fakeApi);
  });
});
