// The scan eval (#403): how well the scan reads real scorecards. It sends each card's
// photos through the deployed `read-scorecard`, signed in as a test account, so it
// measures what a golfer gets, the server's checks included, and scores the draft that
// comes back against the card's answer, typed in by hand. Run by the maintainer, never
// by CI: against the hosted project each photo costs money, and each card is one of the
// test account's 10 scans a day. docs/development.md § The scan eval says how to run it.
// Each card is scanned in the mode its answer says: a course card's in tee card mode, a
// finished card's in scores mode (#463), so one run can hold both.
//
//   node --env-file=.env scripts/scan-eval/run.ts [--yes]
//
// - SCAN_EVAL_CARDS: the cards folder (cards.ts), by default `.scan-eval/` at the
//   repository's root, which git ignores.
// - EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY: the project, as the app has them.
// - SCAN_EVAL_EMAIL and SCAN_EVAL_PASSWORD: the test account's sign-in.
//
// It says what the run will cost before it sends anything, and goes ahead only on a yes,
// or with --yes.
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import type { TeesDraft } from '../../supabase/functions/_shared/tees.ts';
import type { ScoreRowDraft } from '../../supabase/functions/read-scorecard/scores.ts';
import { loadCards, planFor, type Card } from './cards.ts';
import { compareCard, compareScores } from './compare.ts';
import { reportOf, type CardResult } from './report.ts';

function refuse(text: string): never {
  console.error(text);
  process.exit(1);
}

const root = process.env.SCAN_EVAL_CARDS || path.resolve(import.meta.dirname, '../../.scan-eval');
const loaded = loadCards(root);
if (!loaded.ok) refuse(loaded.problems.join('\n'));
const plan = planFor(loaded.cards);
if (!plan.ok) refuse(plan.text);
console.log(plan.text);

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const email = process.env.SCAN_EVAL_EMAIL;
const password = process.env.SCAN_EVAL_PASSWORD;
if (!url || !anon) refuse('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY to the project, as the app has them.');
if (!email || !password) refuse('Set SCAN_EVAL_EMAIL and SCAN_EVAL_PASSWORD to the test account’s sign-in.');

if (!process.argv.includes('--yes')) {
  if (!process.stdin.isTTY) refuse('Run it again with --yes to send them.');
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question('Send them? [y/N] ');
  prompt.close();
  // Saying no is a choice, not a failure.
  if (!/^y(es)?$/i.test(answer.trim())) {
    console.log('Nothing sent.');
    process.exit(0);
  }
}

const signIn = await fetch(`${url}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: anon, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password }),
});
const session = (await signIn.json().catch(() => ({}))) as { access_token?: string };
if (!signIn.ok || !session.access_token) refuse(`Couldn’t sign in as ${email} (${signIn.status}).`);

interface Reply {
  outcome?: string;
  card?: TeesDraft;
  rows?: ScoreRowDraft[];
  scansLeft?: number;
  reason?: string;
}

async function scan(card: Card): Promise<Reply> {
  const images = card.photos.map((photo) => ({ mediaType: photo.mediaType, data: fs.readFileSync(photo.file).toString('base64') }));
  try {
    const response = await fetch(`${url}/functions/v1/read-scorecard`, {
      method: 'POST',
      headers: { apikey: anon!, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: card.mode, images }),
    });
    return (await response.json().catch(() => ({ outcome: `failed (${response.status})` }))) as Reply;
  } catch (error) {
    return { outcome: `failed (${error instanceof Error ? error.message : 'no reply'})` };
  }
}

/** The draft a read reply holds for the card's mode, or null when it holds none. */
const draftIn = (card: Card, reply: Reply) => (card.mode === 'scores' ? reply.rows : reply.card) ?? null;

/** A card scored against its answer: on the draft the scan read, or on nothing (`null`) when it read nothing. */
function scored(card: Card, outcome: string, reply: Reply | null): CardResult {
  if (card.mode === 'scores') return { name: card.name, outcome, mode: 'scores', score: compareScores(reply?.rows ?? null, card.answer) };
  return { name: card.name, outcome, mode: 'teeCard', score: compareCard(reply?.card ?? null, card.answer) };
}

/** A card listed but not scored: its scan failed, or it wasn't sent. */
const unscored = (card: Card, outcome: string): CardResult => ({ name: card.name, outcome, mode: card.mode, score: null });

const results: CardResult[] = [];
let scansLeft: number | undefined;
let limited = false;
for (const card of loaded.cards) {
  // Past the day's limit the rest would be refused too, so they aren't sent.
  if (limited) {
    results.push(unscored(card, 'not sent, as today’s scans ran out'));
    continue;
  }
  const reply = await scan(card);
  if (typeof reply.scansLeft === 'number') scansLeft = reply.scansLeft;
  if (reply.outcome === 'read' && draftIn(card, reply)) results.push(scored(card, 'read', reply));
  else if (reply.outcome === 'unreadable') results.push(scored(card, 'unreadable', null));
  else {
    results.push(unscored(card, [reply.outcome ?? 'failed', reply.reason].filter(Boolean).join(': ')));
    limited = reply.outcome === 'limit';
  }
}

console.log(`\n${reportOf(results)}`);
if (scansLeft !== undefined) console.log(`Scans left today: ${scansLeft}.`);
// A run that scored nothing measured nothing: the function or the account is the problem.
// Set, not exited: process.exit with fetch's connections still open crashes Node on Windows.
if (results.every((result) => result.score === null)) process.exitCode = 1;
