// What `read-scorecard` takes and gives back, and the tee card mode's checks between the
// model and the phone (#384); the scores mode's are in `scores.ts` (#462). Plain
// TypeScript, importing only `_shared/tees.ts`, so the app's Jest suite tests it as it
// is and Deno runs the same file.
//
// In tee card mode the model reads the card into the shape `CARD_SCHEMA` describes. Structured output
// guarantees that shape but not the numbers in it, so `draftFrom` (in `_shared/tees.ts`,
// which `course-lookup` shares) checks every value itself: a par of 3 to 6, a stroke
// index that is one of the holes and not repeated on its tee, a slope of 55 to 155, a
// rating plausible for the hole count, yards a hole could be. A value that fails is
// null, never a guess, and the golfer types it.

export const MAX_IMAGES = 4;
/** Scans each account gets a day. The server's `take_scorecard_scan` holds the count; this is for the words. */
export const DAILY_SCANS = 10;
/** A photo, as base64, of at most about 5 MB: what the model takes for one image. */
export const MAX_IMAGE_BASE64 = 7_000_000;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export interface CardImage {
  mediaType: ImageType;
  /** Base64, no data: prefix. */
  data: string;
}

/**
 * The modes `read-scorecard` reads in: a card's printed tees, to set up a course (#384),
 * or the handwritten scores on a finished card, to fill a card round (#462, spec #461).
 */
export const MODES = ['teeCard', 'scores'] as const;
export type Mode = (typeof MODES)[number];

export type Checked = { ok: true; mode: Mode; images: CardImage[] } | { ok: false; reason: string };

/** The request body, checked: a mode and one to 4 photos of one card. */
export function checkRequest(body: unknown): Checked {
  const request = (body ?? {}) as { mode?: unknown; images?: unknown };
  if (!MODES.includes(request.mode as Mode)) return { ok: false, reason: `Say which mode to read in: ${MODES.join(' or ')}.` };
  const images = Array.isArray(request.images) ? request.images : [];
  if (images.length < 1 || images.length > MAX_IMAGES) {
    return { ok: false, reason: `Send one to ${MAX_IMAGES} photos of one card.` };
  }
  const checked: CardImage[] = [];
  for (const image of images as { mediaType?: unknown; data?: unknown }[]) {
    if (!IMAGE_TYPES.includes(image?.mediaType as ImageType)) {
      return { ok: false, reason: 'A photo has to be a JPEG, PNG or WebP image.' };
    }
    // The pattern needs one character at least, so an empty photo fails it too.
    if (typeof image.data !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(image.data)) {
      return { ok: false, reason: 'A photo has to be sent as base64.' };
    }
    if (image.data.length > MAX_IMAGE_BASE64) return { ok: false, reason: 'A photo is too large: keep each under 5 MB.' };
    checked.push({ mediaType: image.mediaType as ImageType, data: image.data });
  }
  return { ok: true, mode: request.mode as Mode, images: checked };
}

const nullable = (type: 'integer' | 'number' | 'string') => ({ anyOf: [{ type }, { type: 'null' }] });
const perHole = { type: 'array', items: nullable('integer') } as const;

/** The shape the model reads a card into. Ranges aren't in it: structured output can't hold them. */
export const CARD_SCHEMA = {
  type: 'object',
  properties: {
    holeCount: nullable('integer'),
    tees: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: nullable('string'),
          slope: nullable('integer'),
          rating: nullable('number'),
          yards: perHole,
          par: perHole,
          strokeIndex: perHole,
        },
        required: ['name', 'slope', 'rating', 'yards', 'par', 'strokeIndex'],
        additionalProperties: false,
      },
    },
  },
  required: ['holeCount', 'tees'],
  additionalProperties: false,
} as const;

/** What the model is told. The checks above it are the function's, not the model's. */
export const TEE_CARD_PROMPT = [
  'These photos are of one golf scorecard: the front nine and back nine, or both sides, may be in separate photos.',
  'Read it into the schema. holeCount is the number of holes the card has, 9 or 18.',
  'Give one entry in tees for every tee row the card prints (Black, Blue, White, Red, and the like), with its name as printed and its yards for each hole, in hole order.',
  "Give each tee the par and stroke index (often labelled HCP or Handicap) rows that apply to it: a ladies' row belongs to the tees it is printed for, and a row printed once applies to every tee.",
  'Give each tee its slope and course rating where the card prints them, often as "71.2/128".',
  'Use null for anything you cannot read clearly, or that the card does not print. Never estimate or fill a value in.',
].join(' ');

/** The checks themselves are shared with `course-lookup` (#387). */
export { draftFrom, type HoleDraft, type TeeDraft, type TeesDraft } from '../_shared/tees.ts';
