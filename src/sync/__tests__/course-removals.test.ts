import { buildDemoDataset } from '../../demo/seed';
import { makeTestCourse, makeTestRound } from '../../domain/__tests__/helpers';
import type { Course, Round } from '../../domain/types';
import { followRemovals, type CourseRemoval } from '../course-removals';

const removed: Course = { ...makeTestCourse(), id: 'dup', name: 'Cedar Ridge GC', version: 2, createdBy: 'someone' };
const kept: Course = { ...makeTestCourse(), id: 'keep', name: 'Cedar Ridge', version: 4, createdBy: 'someone' };
// The kept course was on 1 and the duplicate on 2: the duplicate's versions are now 2 and 3, and the kept course is on 4.
const merged: CourseRemoval = { removed: 'dup', kept: 'keep', kept_was: 1, removed_was: 2 };

function round(id: string, courseId: string, status: Round['status'], courseVersion?: number): Round {
  return { ...makeTestRound({ scores: [], playerCount: 2 }), id, courseId, status, ...(courseVersion === undefined ? {} : { courseVersion }) };
}

const outing = { ...buildDemoDataset(1_700_000_000_000).outings[0], id: 'day', courseId: 'dup' };

describe('followRemovals (#382)', () => {
  it('swaps a merged course for the kept one, with every round and outing on it', () => {
    const held = {
      courses: [removed],
      rounds: [round('posted', 'dup', 'completed', 1), round('playing', 'dup', 'active', 2), round('old', 'dup', 'completed')],
      outings: [outing],
    };
    const after = followRemovals(held, [merged], [kept]);
    expect(after.courses).toEqual([kept]);
    expect(after.rounds.map((r) => [r.id, r.courseId, r.courseVersion])).toEqual([
      ['posted', 'keep', 2],
      ['playing', 'keep', 3],
      // From before versions: it played the duplicate as it stood.
      ['old', 'keep', 3],
    ]);
    expect(after.outings[0].courseId).toBe('keep');
  });

  it("moves the golfer's own notes onto the kept course and leaves the organiser's behind", () => {
    const notes = [{ number: 2, text: 'Wind off the lake.' }, { number: 2, text: 'Aim at the barn.', by: 'organiser' }];
    const after = followRemovals({ courses: [{ ...removed, notes }], rounds: [], outings: [] }, [merged], [kept]);
    expect(after.courses[0].notes).toEqual([{ number: 2, text: 'Wind off the lake.' }]);
  });

  it('on a course the phone already holds, joins two notes on one hole and moves its rounds being played up with it', () => {
    const own = { ...kept, version: 1, notes: [{ number: 1, text: 'Aim left.' }, { number: 3, text: 'Long.' }] };
    const held = {
      courses: [own, { ...removed, notes: [{ number: 1, text: 'Wind off the lake.' }, { number: 2, text: 'Blind.' }] }],
      rounds: [round('kept-posted', 'keep', 'completed', 1), round('kept-playing', 'keep', 'active', 1)],
      outings: [],
    };
    const after = followRemovals(held, [merged], [kept]);
    expect(after.courses).toHaveLength(1);
    // The phone's course stays on its version until the library's newer one comes with the next pull.
    expect(after.courses[0]).toMatchObject({ id: 'keep', version: 1 });
    expect(after.courses[0].notes).toEqual([
      { number: 1, text: 'Aim left.\nWind off the lake.' },
      { number: 2, text: 'Blind.' },
      { number: 3, text: 'Long.' },
    ]);
    expect(after.rounds.map((r) => r.courseVersion)).toEqual([1, 4]);
  });

  it('keeps one note when the golfer wrote the same on both', () => {
    const held = {
      courses: [{ ...kept, notes: [{ number: 1, text: 'Aim left.' }] }, { ...removed, notes: [{ number: 1, text: 'Aim left.' }] }],
      rounds: [],
      outings: [],
    };
    expect(followRemovals(held, [merged], []).courses[0].notes).toEqual([{ number: 1, text: 'Aim left.' }]);
  });

  it('moves up a round being played on the kept course on a phone that never held the other', () => {
    const held = { courses: [{ ...kept, version: 1 }], rounds: [round('kept-playing', 'keep', 'active', 1)], outings: [] };
    expect(followRemovals(held, [merged], []).rounds[0].courseVersion).toBe(4);
  });

  it('keeps the kept course\'s note when the two would not fit in one', () => {
    const long = 'x'.repeat(250);
    const held = {
      courses: [{ ...kept, notes: [{ number: 1, text: long }] }, { ...removed, notes: [{ number: 1, text: 'y'.repeat(40) }] }],
      rounds: [],
      outings: [],
    };
    expect(followRemovals(held, [merged], []).courses[0].notes).toEqual([{ number: 1, text: long }]);
  });

  it('follows a course merged twice, step by step, the golfer\'s notes with it', () => {
    const again: CourseRemoval = { removed: 'keep', kept: 'final', kept_was: 7, removed_was: 4 };
    const final = { ...makeTestCourse(), id: 'final', version: 12 };
    const noted = { ...removed, notes: [{ number: 5, text: 'Wind off the lake.' }] };
    const after = followRemovals({ courses: [noted], rounds: [round('posted', 'dup', 'completed', 1)], outings: [] }, [merged, again], [final]);
    expect(after.courses.map((c) => c.id)).toEqual(['final']);
    expect(after.courses[0].notes).toEqual([{ number: 5, text: 'Wind off the lake.' }]);
    // 1 on the duplicate, 2 on the course it was merged into, 9 on the last.
    expect(after.rounds[0]).toMatchObject({ courseId: 'final', courseVersion: 9 });
  });

  it('drops a deleted course nothing on the phone is on', () => {
    const after = followRemovals({ courses: [removed, kept], rounds: [], outings: [], hiddenCourses: ['dup'] }, [{ removed: 'dup', kept: null, kept_was: null, removed_was: null }], []);
    expect(after.courses).toEqual([kept]);
    expect(after.hiddenCourses).toEqual([]);
  });

  it('keeps a deleted course a round on the phone is on, marked removed, so the round still has its tees', () => {
    const held = { courses: [removed], rounds: [round('offline', 'dup', 'active', 2)], outings: [] };
    const deletion = [{ removed: 'dup', kept: null, kept_was: null, removed_was: null }];
    const after = followRemovals(held, deletion, []);
    expect(after.courses).toEqual([{ ...removed, removed: true }]);
    expect(after.rounds).toBe(held.rounds);
    expect(followRemovals(after, deletion, [])).toBe(after);
  });

  it('keeps a deleted course an outing on the phone is on, marked removed', () => {
    const held = { courses: [removed], rounds: [], outings: [outing] };
    expect(followRemovals(held, [{ removed: 'dup', kept: null, kept_was: null, removed_was: null }], []).courses).toEqual([{ ...removed, removed: true }]);
  });

  it('keeps the kept course off the list when the golfer had taken the removed one off theirs', () => {
    const hidden = followRemovals({ courses: [removed], rounds: [], outings: [], hiddenCourses: ['dup'] }, [merged], [kept]);
    expect(hidden.hiddenCourses).toEqual(['keep']);
    // Already on the list, it stays there.
    const listed = followRemovals({ courses: [removed, { ...kept, version: 1 }], rounds: [], outings: [], hiddenCourses: ['dup'] }, [merged], []);
    expect(listed.hiddenCourses).toEqual([]);
  });

  it('changes nothing for a deleted course the phone never held, and keeps no list it had none of', () => {
    const held = { courses: [kept], rounds: [], outings: [] };
    expect(followRemovals(held, [{ removed: 'dup', kept: null, kept_was: null, removed_was: null }], [])).toBe(held);
    const after = followRemovals({ courses: [removed, kept], rounds: [], outings: [] }, [{ removed: 'dup', kept: null, kept_was: null, removed_was: null }], []);
    expect(after).toEqual({ courses: [kept], rounds: [], outings: [] });
  });

  it('reads a merge with no versions recorded as both courses on their first', () => {
    const held = { courses: [removed, { ...kept, version: 1 }], rounds: [round('playing', 'dup', 'active'), round('kept-playing', 'keep', 'active', 1)], outings: [] };
    const after = followRemovals(held, [{ ...merged, kept_was: null, removed_was: null }], []);
    expect(after.rounds.map((r) => [r.id, r.courseVersion])).toEqual([
      ['playing', 2],
      ['kept-playing', 3],
    ]);
    expect(after).not.toHaveProperty('hiddenCourses');
  });

  it('moves rounds to a kept course neither the phone nor the library has yet', () => {
    const held = { courses: [], rounds: [round('offline', 'dup', 'completed', 1)], outings: [] };
    const after = followRemovals(held, [merged], []);
    expect(after.courses).toEqual([]);
    expect(after.rounds.map((r) => [r.courseId, r.courseVersion])).toEqual([['keep', 2]]);
  });

  it("puts the golfer's note before the organiser's on the same hole of the kept course", () => {
    const organisers = { number: 3, text: 'Lay up.', by: 'organiser' };
    const held = { courses: [{ ...kept, notes: [organisers] }, { ...removed, notes: [{ number: 3, text: 'Wind off the lake.' }] }], rounds: [], outings: [] };
    expect(followRemovals(held, [merged], []).courses[0].notes).toEqual([{ number: 3, text: 'Wind off the lake.' }, organisers]);
  });

  it('changes nothing the second time, or when nothing on the phone was removed', () => {
    const held = { courses: [removed], rounds: [round('playing', 'dup', 'active', 2)], outings: [outing] };
    const once = followRemovals(held, [merged], [kept]);
    expect(followRemovals(once, [merged], [kept])).toBe(once);
    const elsewhere = { courses: [makeTestCourse()], rounds: [], outings: [] };
    expect(followRemovals(elsewhere, [merged], [kept])).toBe(elsewhere);
  });
});
