import { courseChanges } from '../course-changes';
import {
  canSave,
  courseField,
  describePlace,
  draftFromLookup,
  draftFromScan,
  draftWithTeeCard,
  edited,
  holeField,
  markOn,
  stillNeeded,
  teeField,
  withTeeCard,
  type TeeCardHole,
  type CourseDraft,
} from '../course-draft';
import { makeTestCourse, withTee } from './helpers';

const course = makeTestCourse();
const tee = course.tees[0];

/** A draft whose name, slope and first two holes' pars came from a scan. */
function scanned(): CourseDraft {
  return {
    course,
    marks: {
      [courseField('name')]: 'scan',
      [teeField(tee.id, 'slope')]: 'scan',
      [holeField(tee.id, 1, 'par')]: 'scan',
      [holeField(tee.id, 2, 'par')]: 'osm',
    },
  };
}

const withPar = (number: number, par: number) => ({
  ...course,
  tees: [{ ...tee, holes: tee.holes.map((h) => (h.number === number ? { ...h, par } : h)) }],
});

describe('a draft course (#383)', () => {
  it('confirms a value the golfer changes, and leaves the rest marked', () => {
    const after = edited(scanned(), withPar(1, 5));
    expect(after.course.tees[0].holes[0].par).toBe(5);
    expect(Object.keys(after.marks).sort()).toEqual(
      [courseField('name'), teeField(tee.id, 'slope'), holeField(tee.id, 2, 'par')].sort(),
    );
  });

  it('confirms a tee value and the name the same way', () => {
    const after = edited(scanned(), { ...course, name: 'Pine Hollow North', tees: [{ ...tee, slope: 131 }] });
    expect(after.marks).toEqual({ [holeField(tee.id, 1, 'par')]: 'scan', [holeField(tee.id, 2, 'par')]: 'osm' });
  });

  it('keeps every mark through a change no mark is on, such as a new tee', () => {
    const draft = scanned();
    const after = edited(draft, { ...course, tees: [...course.tees, { ...tee, id: 'red', name: 'Red' }] });
    expect(after.marks).toEqual(draft.marks);
  });

  it('names the first marked field among those asked about', () => {
    const { marks } = scanned();
    expect(markOn(marks, holeField(tee.id, 3, 'par'), holeField(tee.id, 2, 'par'))).toBe('osm');
    expect(markOn(marks, holeField(tee.id, 3, 'par'))).toBeNull();
  });

  it('says what a draft still needs before it saves, in order', () => {
    const at = { lat: 45.5, lng: -122.6 };
    const blank = { ...course, tees: [{ ...tee, name: ' ', holes: tee.holes.map((h, i) => (i === 0 ? { ...h, strokeIndex: 0 } : h)) }] };
    expect(stillNeeded({ course: { ...blank, name: '' }, marks: {} })).toEqual([
      'give it a name',
      'name every tee',
      'fill in every hole’s par and stroke index',
      'say where it is',
    ]);
    const parBlank = { ...course, location: at, tees: [{ ...tee, holes: tee.holes.map((h, i) => (i === 3 ? { ...h, par: 0 } : h)) }] };
    expect(stillNeeded({ course: parBlank, marks: {} })).toEqual(['fill in every hole’s par and stroke index']);
    expect(canSave({ course: parBlank, marks: {} })).toBe(false);
    expect(stillNeeded({ course: { ...course, location: at }, marks: {} })).toEqual([]);
  });

  it('won’t save a tee with one stroke index on two holes, and counts blanks as no index yet', () => {
    const at = { lat: 45.5, lng: -122.6 };
    const twice = { ...course, location: at, tees: [{ ...tee, holes: tee.holes.map((h, i) => (i === 1 ? { ...h, strokeIndex: tee.holes[0].strokeIndex } : h)) }] };
    expect(stillNeeded({ course: twice, marks: {} })).toEqual(['give each hole on a tee its own stroke index']);
    const blanks = { ...course, location: at, tees: [{ ...tee, holes: tee.holes.map((h, i) => (i < 2 ? { ...h, strokeIndex: 0 } : h)) }] };
    expect(stillNeeded({ course: blanks, marks: {} })).toEqual(['fill in every hole’s par and stroke index']);
  });

  it('saves only with a name and a location', () => {
    const at = { lat: 45.5, lng: -122.6 };
    expect(canSave({ course, marks: {} })).toBe(false);
    expect(canSave({ course: { ...course, location: at }, marks: {} })).toBe(true);
    expect(canSave({ course: { ...course, name: '  ', location: at }, marks: {} })).toBe(false);
  });

  it('makes a draft from a scan: what it read, marked, and blank where it read nothing (#385)', () => {
    const read = {
      holeCount: 9 as const,
      tees: [
        {
          name: 'White',
          slope: 120,
          rating: null,
          holes: [
            { number: 1, par: 4, strokeIndex: 3, yards: 380 },
            { number: 2, par: null, strokeIndex: null, yards: null },
          ],
        },
      ],
    };
    const { course: made, marks } = draftFromScan('Scanned Links', read, 5);
    const [white] = made.tees;
    expect(made).toMatchObject({ name: 'Scanned Links', greens: [], features: [], notes: [], createdAt: 5 });
    expect(white).toMatchObject({ name: 'White', slope: 120, rating: null });
    expect(white.holes).toHaveLength(9);
    expect(white.holes[0]).toEqual({ number: 1, par: 4, strokeIndex: 3, yards: 380 });
    // Read as nothing, or missing from the reading: blank.
    expect(white.holes[1]).toEqual({ number: 2, par: 0, strokeIndex: 0, yards: 0 });
    expect(white.holes[8]).toEqual({ number: 9, par: 0, strokeIndex: 0, yards: 0 });
    expect(marks).toEqual({
      [teeField(white.id, 'name')]: 'scan',
      [teeField(white.id, 'slope')]: 'scan',
      [holeField(white.id, 1, 'par')]: 'scan',
      [holeField(white.id, 1, 'strokeIndex')]: 'scan',
      [holeField(white.id, 1, 'yards')]: 'scan',
    });
    expect(stillNeeded({ course: made, marks })).toEqual(['fill in every hole’s par and stroke index', 'say where it is']);
  });

  it('gives a tee the scan couldn’t name no name, for the golfer to give', () => {
    const { course: made, marks } = draftFromScan('X', { holeCount: 9, tees: [{ name: null, slope: null, rating: null, holes: [] }] });
    expect(made.tees[0].name).toBe('');
    expect(marks).toEqual({});
    expect(made.id).not.toBe(draftFromScan('X', { holeCount: 9, tees: [] }).course.id);
  });

  it('says where a course is, to four places', () => {
    expect(describePlace(undefined)).toBe('No location yet.');
    expect(describePlace({ lat: 45.520012, lng: -122.68 })).toBe('At 45.5200, -122.6800.');
  });
});

describe('par and stroke index from OpenStreetMap (#386)', () => {
  /** A tee card for an 18-hole course with the first two holes mapped, the second with par alone. */
  const card: TeeCardHole[] = Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: null, strokeIndex: null }));
  card[0] = { number: 1, par: 5, strokeIndex: 11 };
  card[1] = { number: 2, par: 3, strokeIndex: null };
  const twoTees = withTee(course, 'red', (hole) => ({ strokeIndex: 19 - hole.strokeIndex }));

  it('puts what the map has on one tee, and leaves the rest, and every other tee, as they were', () => {
    const after = withTeeCard(twoTees, 'white', card);
    expect(after.tees[0].holes.slice(0, 3)).toEqual([
      { ...tee.holes[0], par: 5, strokeIndex: 11 },
      { ...tee.holes[1], par: 3 },
      tee.holes[2],
    ]);
    expect(after.tees[1]).toBe(twoTees.tees[1]);
  });

  it('gives the differences on an existing course as changes to suggest, and none where the map agrees', () => {
    const changes = courseChanges(twoTees, withTeeCard(twoTees, 'white', card));
    // The test course's first two holes are par 4, index 7 and par 5, index 1.
    expect(changes).toEqual([
      { kind: 'hole', tee: 'white', number: 1, field: 'par', from: 4, to: 5 },
      { kind: 'hole', tee: 'white', number: 1, field: 'strokeIndex', from: 7, to: 11 },
      { kind: 'hole', tee: 'white', number: 2, field: 'par', from: 5, to: 3 },
    ]);
    expect(courseChanges(course, withTeeCard(course, 'white', card.map((h) => ({ ...h, par: null, strokeIndex: null }))))).toEqual([]);
  });

  it('pre-fills a new course, marking each value it filled as from OpenStreetMap and keeping the other marks', () => {
    const draft = draftWithTeeCard(scanned(), tee.id, card);
    expect(draft.course.tees[0].holes[0]).toMatchObject({ par: 5, strokeIndex: 11 });
    // Hole 3 had 11, the index the map gives hole 1: it's blank for the golfer to type, unmarked.
    expect(draft.course.tees[0].holes[2].strokeIndex).toBe(0);
    expect(draft.course.tees[0].holes[3].strokeIndex).toBe(17);
    expect(draft.marks).toEqual({
      [courseField('name')]: 'scan',
      [teeField(tee.id, 'slope')]: 'scan',
      [holeField(tee.id, 1, 'par')]: 'osm',
      [holeField(tee.id, 1, 'strokeIndex')]: 'osm',
      [holeField(tee.id, 2, 'par')]: 'osm',
    });
    // A value the golfer then changes is theirs.
    expect(edited(draft, withTeeCard(draft.course, tee.id, [{ number: 1, par: 4, strokeIndex: null }])).marks).not.toHaveProperty(holeField(tee.id, 1, 'par'));
  });

  it('changes nothing for a tee the course hasn\'t', () => {
    const draft = scanned();
    expect(draftWithTeeCard(draft, 'gold', card)).toEqual(draft);
  });
});

describe('a course looked up online (#387)', () => {
  const found = {
    name: 'Pinehurst Resort, No. 2',
    location: { lat: 35.19, lng: -79.47 },
    card: {
      holeCount: 9 as const,
      tees: [
        {
          name: 'Red (women’s)',
          slope: 118,
          rating: null,
          holes: [
            { number: 1, par: 4, strokeIndex: 5, yards: 320 },
            { number: 2, par: null, strokeIndex: null, yards: 335 },
          ],
        },
      ],
    },
  };

  it('opens as a draft with its name, location and tees, each marked as from the lookup, and blank where it had nothing', () => {
    const { course: made, marks } = draftFromLookup(found, 7);
    const [red] = made.tees;
    expect(made).toMatchObject({ name: 'Pinehurst Resort, No. 2', location: { lat: 35.19, lng: -79.47 }, createdAt: 7, greens: [] });
    expect(red).toMatchObject({ name: 'Red (women’s)', slope: 118, rating: null });
    expect(red.holes).toHaveLength(9);
    expect(red.holes[0]).toEqual({ number: 1, par: 4, strokeIndex: 5, yards: 320 });
    expect(red.holes[1]).toEqual({ number: 2, par: 0, strokeIndex: 0, yards: 335 });
    expect(marks).toEqual({
      [courseField('name')]: 'lookup',
      [courseField('location')]: 'lookup',
      [teeField(red.id, 'name')]: 'lookup',
      [teeField(red.id, 'slope')]: 'lookup',
      [holeField(red.id, 1, 'par')]: 'lookup',
      [holeField(red.id, 1, 'strokeIndex')]: 'lookup',
      [holeField(red.id, 1, 'yards')]: 'lookup',
      [holeField(red.id, 2, 'yards')]: 'lookup',
    });
  });

  it('leaves the name and location blank, unmarked, when the lookup had none, for the golfer to give', () => {
    const { course: made, marks } = draftFromLookup({ ...found, name: null, location: null });
    expect(made.name).toBe('');
    expect(made.location).toBeUndefined();
    expect(marks[courseField('name')]).toBeUndefined();
    expect(marks[courseField('location')]).toBeUndefined();
    expect(stillNeeded({ course: made, marks })).toEqual(expect.arrayContaining(['give it a name', 'say where it is']));
  });
});
