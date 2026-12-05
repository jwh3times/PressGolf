import type { OsmElement } from '../greens';
import { teeCardFromOsm } from '../tee-card';
// Holes 3 and 8 of Torrey Pines South and their greens, from OpenStreetMap
// (© OpenStreetMap contributors, ODbL). Both carry `par=3`; neither has a `handicap` tag.
import torrey from './torrey-south.json';

const recorded = torrey.elements as unknown as OsmElement[];

/** The recorded holes with stroke indexes added, as a mapper who had the card would tag them. */
const withIndexes = recorded.map((element) =>
  element.tags?.golf === 'hole' ? { ...element, tags: { ...element.tags, handicap: element.tags.ref === '3' ? '15' : '7' } } : element,
);

function hole(id: number, tags: Record<string, string>): OsmElement {
  return { type: 'way', id, tags: { golf: 'hole', ...tags }, geometry: [{ lat: 0, lon: 0 }, { lat: 0.001, lon: 0 }] };
}

describe('par and stroke index from OpenStreetMap (#386)', () => {
  it('reads each mapped hole\'s par and stroke index, and leaves the holes nobody mapped blank', () => {
    const card = teeCardFromOsm(withIndexes, 18);
    expect(card.holes).toHaveLength(18);
    expect(card.holes[2]).toEqual({ number: 3, par: 3, strokeIndex: 15 });
    expect(card.holes[7]).toEqual({ number: 8, par: 3, strokeIndex: 7 });
    expect(card.holes[0]).toEqual({ number: 1, par: null, strokeIndex: null });
    expect(card.valuesFound).toBe(4);
  });

  it('reads par alone where the map has no stroke index, as the recorded course does', () => {
    const card = teeCardFromOsm(recorded, 18);
    expect(card.holes[2]).toEqual({ number: 3, par: 3, strokeIndex: null });
    expect(card.valuesFound).toBe(2);
  });

  it('leaves a malformed or impossible tag blank rather than guessing', () => {
    const card = teeCardFromOsm(
      [
        hole(1, { ref: '1', par: 'four', handicap: '1.5' }),
        hole(2, { ref: '2', par: '2', handicap: '0' }),
        hole(3, { ref: '3', par: '7', handicap: '10' }),
        hole(4, { ref: '4', par: ' 5 ', handicap: ' 3 ' }),
      ],
      9,
    );
    expect(card.holes.slice(0, 4)).toEqual([
      { number: 1, par: null, strokeIndex: null },
      { number: 2, par: null, strokeIndex: null },
      // A stroke index past the course's hole count isn't one of its holes.
      { number: 3, par: null, strokeIndex: null },
      { number: 4, par: 5, strokeIndex: 3 },
    ]);
  });

  it('reads the last hole and the top of each range, and ignores a hole mapped as a point', () => {
    const card = teeCardFromOsm(
      [
        { type: 'node', id: 1, tags: { golf: 'hole', ref: '1', par: '4', handicap: '1' } },
        hole(2, { ref: '9', par: '6', handicap: '9' }),
      ],
      9,
    );
    expect(card.holes[0]).toEqual({ number: 1, par: null, strokeIndex: null });
    expect(card.holes[8]).toEqual({ number: 9, par: 6, strokeIndex: 9 });
    expect(card.valuesFound).toBe(2);
  });

  it('leaves a hole mapped twice blank, and ignores holes beyond the course and other features', () => {
    const card = teeCardFromOsm(
      [
        hole(1, { ref: '1', par: '4', handicap: '5' }),
        hole(2, { ref: '1', par: '5', handicap: '6' }),
        hole(3, { ref: '19', par: '4', handicap: '1' }),
        { type: 'way', id: 4, tags: { golf: 'green', ref: '2', par: '4' } },
      ],
      18,
    );
    expect(card.holes[0]).toEqual({ number: 1, par: null, strokeIndex: null });
    expect(card.holes[1]).toEqual({ number: 2, par: null, strokeIndex: null });
    expect(card.valuesFound).toBe(0);
  });
});
