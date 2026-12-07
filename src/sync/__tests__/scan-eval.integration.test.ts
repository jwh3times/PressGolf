import { createClient } from '@supabase/supabase-js';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * The scan eval (#403) run end to end against a local Supabase stack: the script signs in
 * as a test account, sends each card's photos through the real `read-scorecard`, and
 * scores what comes back. The local stack reads with the function's fake model, so each
 * "photo" here is the reading the model is to give, as JSON, in place of the image's
 * bytes, and nothing costs money. The real run, against the hosted project's model, is
 * the maintainer's: docs/development.md § The scan eval.
 */

const RUN = `e${Date.now().toString(36)}`;
const PASSWORD = 'correct-horse-battery-staple';
const URL = process.env.SUPABASE_TEST_URL!;
const ANON = process.env.SUPABASE_TEST_ANON_KEY!;
const ROOT = path.resolve(__dirname, '../../..');

let accounts = 0;

/** A new test account's email. */
async function signUp(): Promise<string> {
  const email = `scan-eval-${RUN}-${++accounts}@example.com`;
  const client = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await client.auth.signUp({ email, password: PASSWORD });
  if (error) throw new Error(`sign-up failed: ${error.message}`);
  return email;
}

const blue = {
  name: 'Blue',
  slope: 128,
  rating: null,
  yards: [380, 402, 165, 355, 410, 371, 520, 340, 395],
  par: [4, 4, 3, 4, 4, 4, 5, 4, 4],
  strokeIndex: [5, 1, 9, 7, 3, 6, 2, 8, 4],
};

let cards: string;
beforeEach(() => {
  cards = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-eval-cards-'));
});
afterEach(() => fs.rmSync(cards, { recursive: true, force: true }));

/** A card's folder: its one "photo", which the fake reads as given, and its answer. */
function card(name: string, photo: string, answer: unknown) {
  fs.mkdirSync(path.join(cards, name));
  fs.writeFileSync(path.join(cards, name, '1.jpg'), photo);
  fs.writeFileSync(path.join(cards, name, 'answer.json'), JSON.stringify(answer));
}

/** Runs the script as the maintainer would, with only the environment given: no stdin, so no question asked. */
function evalRun(env: Record<string, string | undefined>, args = ['--yes']) {
  const given: NodeJS.ProcessEnv = {
    NODE_ENV: process.env.NODE_ENV,
    PATH: process.env.PATH,
    SYSTEMROOT: process.env.SYSTEMROOT,
    SCAN_EVAL_CARDS: cards,
    EXPO_PUBLIC_SUPABASE_URL: URL,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: ANON,
    ...env,
  };
  const run = spawnSync(process.execPath, ['scripts/scan-eval/run.ts', ...args], { cwd: ROOT, encoding: 'utf8', input: '', env: given });
  return { status: run.status, out: run.stdout, err: run.stderr };
}

describe('the scan eval against a local Supabase stack (#403)', () => {
  it('scans each card as the test account and scores it against its answer, card by card and in total', async () => {
    const email = await signUp();
    // The scan reads 185 for the 3rd's 165, misses the 7th's par and the slope, and reads a rating the card doesn't print.
    const reading = {
      holeCount: 9,
      tees: [{ ...blue, slope: null, rating: 36.1, yards: blue.yards.map((y, i) => (i === 2 ? 185 : y)), par: blue.par.map((p, i) => (i === 6 ? null : p)) }],
    };
    card('a-misread', JSON.stringify(reading), { holeCount: 9, tees: [blue] });
    card('b-no-card', 'not a card', { holeCount: 9, tees: [{ ...blue, slope: null }] });
    // A finished card, scanned in scores mode (#463): the scan reads JH's 6 on the 5th as an 8.
    const strokes = [4, 5, 3, 4, 6, 4, 5, 4, 4];
    const scores = { holeNumbers: strokes.map((_, i) => i + 1), rows: [{ name: 'JH', strokes: strokes.map((s, i) => (i === 4 ? 8 : s)), out: null, in: null, total: null }] };
    card('c-finished', JSON.stringify(scores), { holeCount: 9, rows: [{ name: 'JH', strokes }] });

    const run = evalRun({ SCAN_EVAL_EMAIL: email, SCAN_EVAL_PASSWORD: PASSWORD });
    expect(run.err).toBe('');
    expect(run.status).toBe(0);
    expect(run.out).toContain('3 cards, 3 photos. At about $0.002 a photo (2026-11-26 pricing) that costs about $0.006, and it uses 3 of the test account’s 10 scans today.');
    expect(run.out).toContain('a-misread: read. 26 right, 2 blank, 2 wrong.\n  Blue, rating: the card prints none, the scan read 36.1\n  Blue, hole 3, yards: the card says 165, the scan read 185\n');
    expect(run.out).toContain('b-no-card: unreadable. 0 right, 28 blank, 0 wrong.\n  Blue: not in the scan, so its values count as blank\n');
    expect(run.out).toContain(
      'c-finished: read. 8 right, 0 blank, 1 wrong. 1 of 9 filled boxes wrong (11.1%), missing the bar of 1 in 100; ' +
        '9 of 9 scores filled (100.0%), meeting the bar of 85%.\n  JH, hole 5: the card says 6, the scan read 8\n',
    );
    expect(run.out).toContain('Course cards in total: 26 right (45%), 30 blank (52%), 2 wrong (3%), of 58 values.');
    expect(run.out).toContain('Finished cards in total: 1 of 9 filled boxes wrong (11.1%)');
    expect(run.out).toContain('Scans left today: 7.');
  });

  it('refuses, sending nothing, without its folder, without a sign-in, and without being told to go ahead', async () => {
    const email = await signUp();
    const nothing = evalRun({ SCAN_EVAL_CARDS: path.join(cards, 'nowhere'), SCAN_EVAL_EMAIL: email, SCAN_EVAL_PASSWORD: PASSWORD });
    expect(nothing).toMatchObject({ status: 1, out: '' });
    expect(nothing.err).toContain('There’s no cards folder at');

    card('one', JSON.stringify({ holeCount: 9, tees: [blue] }), { holeCount: 9, tees: [blue] });
    const unsigned = evalRun({});
    expect(unsigned.status).toBe(1);
    expect(unsigned.err).toContain('Set SCAN_EVAL_EMAIL and SCAN_EVAL_PASSWORD');
    const wrongPassword = evalRun({ SCAN_EVAL_EMAIL: email, SCAN_EVAL_PASSWORD: 'not-the-password' });
    expect(wrongPassword.status).toBe(1);
    expect(wrongPassword.err).toContain('Couldn’t sign in as');
    const unasked = evalRun({ SCAN_EVAL_EMAIL: email, SCAN_EVAL_PASSWORD: PASSWORD }, []);
    expect(unasked.status).toBe(1);
    expect(unasked.err).toContain('Run it again with --yes');

    // None of those spent a scan.
    const run = evalRun({ SCAN_EVAL_EMAIL: email, SCAN_EVAL_PASSWORD: PASSWORD });
    expect(run.status).toBe(0);
    expect(run.out).toContain('one: read. 29 right, 0 blank, 0 wrong.');
    expect(run.out).toContain('Scans left today: 9.');
  });

  it('stops at the day’s limit, says which cards it didn’t send, and fails a run that scored nothing', async () => {
    const email = await signUp();
    const signIn = await fetch(`${URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    const { access_token: token } = (await signIn.json()) as { access_token: string };
    const photo = { mediaType: 'image/jpeg', data: Buffer.from(JSON.stringify({ holeCount: 9, tees: [blue] })).toString('base64') };
    for (let n = 0; n < 10; n++) {
      const used = await fetch(`${URL}/functions/v1/read-scorecard`, {
        method: 'POST',
        headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'teeCard', images: [photo] }),
      });
      expect(used.status).toBe(200);
    }
    card('first', JSON.stringify({ holeCount: 9, tees: [blue] }), { holeCount: 9, tees: [blue] });
    card('second', JSON.stringify({ holeCount: 9, tees: [blue] }), { holeCount: 9, tees: [blue] });

    const run = evalRun({ SCAN_EVAL_EMAIL: email, SCAN_EVAL_PASSWORD: PASSWORD });
    expect(run.status).toBe(1);
    expect(run.out).toContain('first: limit: That’s today’s 10 scans used. Type the course in, or scan again tomorrow., so not scored.');
    expect(run.out).toContain('second: not sent, as today’s scans ran out, so not scored.');
    expect(run.out).toContain('Total: nothing scored.');
  });
});
