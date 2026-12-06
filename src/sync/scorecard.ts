/**
 * Reading a photographed scorecard, through the server's `read-scorecard` (#384, #385).
 *
 * Online only, like the library search. The photos go up as base64 with a mode, and come
 * back read: in tee card mode as a draft of the card's tees, every value the photos gave
 * and the server's checks passed, the rest null; in scores mode as the handwritten rows
 * of a finished card, each stroke the checks passed by hole number (#462). Each account
 * gets 10 scans a day across both modes, counted on the server, which says how many are
 * left with each reading.
 */
import type { ReadTees } from '../domain/course-draft';
import { getSupabase } from './supabase';

export interface ScanPhoto {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  /** Base64, no data: prefix. */
  data: string;
}

/** A total written on a row of a finished card: OUT for holes 1–9, IN for 10–18, TOTAL for the round. */
export type ScoreSpan = 'out' | 'in' | 'total';

/** One handwritten row of a finished card, as the server checked it (#462). */
export interface ReadScoreRow {
  /** The name as written ("JH", "Dad"), or null. */
  name: string | null;
  /** The holes the row has a stroke on; a hole left out couldn't be read. */
  holes: { number: number; strokes: number }[];
  written: Record<ScoreSpan, number | null>;
  /** The written totals that disagree with the holes read. */
  disagree: ScoreSpan[];
}

/** What a reading holds in each mode. */
interface Readings {
  teeCard: { card: ReadTees };
  scores: { rows: ReadScoreRow[] };
}

export type ScanMode = keyof Readings;

export type ScanOutcome<M extends ScanMode = ScanMode> =
  | ({ outcome: 'read'; scansLeft: number } & Readings[M])
  /** The photos held no card the server could read. It still counts as a scan. */
  | { outcome: 'unreadable'; reason: string; scansLeft: number }
  /** Today's scans are used up. */
  | { outcome: 'limit'; reason: string }
  /** Anything else: no signal, the server down, or the scan switched off. Worth typing it in. */
  | { outcome: 'failed'; reason: string };

/** What the golfer types in when a scan can't help. */
const TYPE_IN: Record<ScanMode, string> = { teeCard: 'the course', scores: 'the scores' };

const noSignal = (mode: ScanMode) => `Couldn’t reach Press to read the card. Check your signal, or type ${TYPE_IN[mode]} in.`;
const failed = (mode: ScanMode) => `Couldn’t read the card just now. Try again later, or type ${TYPE_IN[mode]} in.`;

/** Sends one card's photos to be read in a mode. Never throws: every way it can go is an outcome. */
export async function readScorecard<M extends ScanMode>(mode: M, photos: ScanPhoto[]): Promise<ScanOutcome<M>> {
  const supabase = getSupabase();
  if (!supabase) return { outcome: 'failed', reason: failed(mode) };
  const { data, error } = await supabase.functions.invoke('read-scorecard', { body: { mode, images: photos } });
  if (!error) return data as ScanOutcome<M>;
  if (error.name === 'FunctionsFetchError') return { outcome: 'failed', reason: noSignal(mode) };
  try {
    const reply = (await (error.context as Response).json()) as { outcome?: string; reason?: string; scansLeft?: number };
    if (reply.outcome === 'unreadable' && typeof reply.scansLeft === 'number') {
      return { outcome: 'unreadable', reason: reply.reason ?? failed(mode), scansLeft: reply.scansLeft };
    }
    if (reply.outcome === 'limit') return { outcome: 'limit', reason: reply.reason ?? failed(mode) };
    return { outcome: 'failed', reason: reply.outcome === 'bad-request' && reply.reason ? reply.reason : failed(mode) };
  } catch {
    return { outcome: 'failed', reason: failed(mode) };
  }
}
