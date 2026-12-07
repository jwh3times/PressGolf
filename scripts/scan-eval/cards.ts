// The scan eval's cards (#403): a folder git ignores, one folder per card, each holding
// the card's photos (JPEG, PNG or WebP, sent in name order: name them 1-front.jpg,
// 2-back.jpg) and its answer.json (see answer.ts). A course card's answer has `tees` and is
// scanned in tee card mode; a finished card's has `rows` and is scanned in scores mode
// (#463). Photos of a scorecard are usually someone else's copyright, and a finished
// card's carry the players' names, so they never go in the repository.
//
// Everything is checked before anything is sent, so a mistake never spends a scan.
import fs from 'node:fs';
import path from 'node:path';
import type { ImageType } from '../../supabase/functions/read-scorecard/card.ts';
import { checkCardAnswer, type CardAnswer } from './answer.ts';

// The function's own limits, from read-scorecard/card.ts. They're copied rather than
// imported because Node would load that file as a module of unknown type, with a warning;
// the eval's Jest test fails when they differ.
/** Photos one scan takes. */
export const MAX_IMAGES = 4;
/** Scans an account gets a day. */
export const DAILY_SCANS = 10;

export interface Photo {
  file: string;
  mediaType: ImageType;
}

/** A card's folder: its photos, and the mode it's scanned in with its answer for that mode. */
export type Card = { name: string; photos: Photo[] } & CardAnswer;

export type LoadedCards = { ok: true; cards: Card[] } | { ok: false; problems: string[] };

export const MEDIA_TYPES: Record<string, ImageType> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

/** What the function takes for one photo, before base64. */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** The spec's estimate, from Haiku 5.5's published pricing on 2026-11-26. */
const COST_PER_PHOTO = 0.002;

const byName = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

function readAnswer(file: string): CardAnswer | string {
  if (!fs.existsSync(file)) return 'it has no answer.json.';
  let json: unknown;
  try {
    json = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return 'answer.json isn’t JSON.';
  }
  const checked = checkCardAnswer(json);
  if (!checked.ok) return checked.problems.join(' ');
  const { ok: _ok, ...answer } = checked;
  return answer;
}

/** Each card in the folder, or every reason the folder isn't ready. */
export function loadCards(root: string): LoadedCards {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return { ok: false, problems: [`There’s no cards folder at ${root}.`] };
  const folders = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(byName);
  if (folders.length === 0) {
    return { ok: false, problems: [`There are no cards in ${root}: each card is a folder of its photos and an answer.json.`] };
  }

  const cards: Card[] = [];
  const problems: string[] = [];
  for (const name of folders) {
    const dir = path.join(root, name);
    const files = fs.readdirSync(dir).sort(byName);
    const photos = files
      .filter((file) => MEDIA_TYPES[path.extname(file).toLowerCase()])
      .map((file) => ({ file: path.join(dir, file), mediaType: MEDIA_TYPES[path.extname(file).toLowerCase()] }));
    const before = problems.length;
    const answer = readAnswer(path.join(dir, 'answer.json'));
    if (typeof answer === 'string') problems.push(`${name}: ${answer}`);
    if (photos.length < 1 || photos.length > MAX_IMAGES) problems.push(`${name}: ${photos.length} photos; a scan takes 1 to ${MAX_IMAGES}.`);
    for (const photo of photos) {
      if (fs.statSync(photo.file).size > MAX_PHOTO_BYTES) {
        problems.push(`${name}: ${path.basename(photo.file)} is over 5 MB; a scan takes each photo under 5 MB.`);
      }
    }
    if (problems.length === before) cards.push({ name, photos, ...(answer as CardAnswer) });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, cards };
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What the run will cost and use, said before it starts; refused past a day's scans. */
export function planFor(cards: Card[]): { ok: boolean; text: string } {
  if (cards.length > DAILY_SCANS) {
    return { ok: false, text: `${count(cards.length, 'card')}, but the test account gets ${DAILY_SCANS} scans a day. Run ${DAILY_SCANS} or fewer at a time.` };
  }
  const photos = cards.reduce((sum, card) => sum + card.photos.length, 0);
  const cost = Number((photos * COST_PER_PHOTO).toFixed(3));
  return {
    ok: true,
    text:
      `${count(cards.length, 'card')}, ${count(photos, 'photo')}. At about $${COST_PER_PHOTO} a photo (2026-11-26 pricing) that costs ` +
      `about $${cost}, and it uses ${cards.length} of the test account’s ${DAILY_SCANS} scans today.`,
  };
}
