// The scan eval's report (#403): each card's right, blank and wrong, every wrong value
// with what the card says, and the totals. No photo or card data beyond the values that
// were wrong, so the totals can go in an issue comment as they are. A finished card's
// scores (#463) are reported with their rates against the bar spec #461 sets.
import { scoresAgainstBar, type CardScore, type Field, type ScoreCardScore, type ScoresVerdict, type Wrong } from './compare.ts';

/** How a card's scan went: scored when read or unreadable, otherwise only reported. */
export type CardResult =
  | { name: string; outcome: string; mode: 'teeCard'; score: CardScore | null }
  | { name: string; outcome: string; mode: 'scores'; score: ScoreCardScore | null };

const LABELS: Record<Field, string> = {
  holeCount: 'hole count',
  slope: 'slope',
  rating: 'rating',
  yards: 'yards',
  par: 'par',
  strokeIndex: 'stroke index',
};

function wrongLine({ tee, hole, field, card, read }: Wrong): string {
  const where = [tee, hole === null ? null : `hole ${hole}`, LABELS[field]].filter(Boolean).join(', ');
  return `  ${where}: ${card === null ? 'the card prints none' : `the card says ${card}`}, the scan read ${read}`;
}

const share = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;

/** A rate to one decimal, rounded up or down, so a rate shown beside a bar never rounds onto it. */
const rate = (part: number, whole: number, round: (n: number) => number) => `${(round((part * 1000) / whole) / 10).toFixed(1)}%`;

/** The scores' two rates, each with whether it meets the bar. */
function barText(verdict: ScoresVerdict): string {
  const { filled, wrong, scores, filledScores } = verdict;
  const met = (yes: boolean) => (yes ? 'meeting' : 'missing');
  const wrongs = filled === 0 ? 'Nothing filled' : `${wrong} of ${filled} filled boxes wrong (${rate(wrong, filled, Math.ceil)})`;
  const filledText = scores === 0 ? 'no scores on the card' : `${filledScores} of ${scores} scores filled (${rate(filledScores, scores, Math.floor)})`;
  return `${wrongs}, ${met(verdict.wrongMet)} the bar of 1 in 100; ${filledText}, ${met(verdict.filledMet)} the bar of 85%.`;
}

export function reportOf(results: CardResult[]): string {
  const lines: string[] = [];
  const total = { right: 0, blank: 0, wrong: 0 };
  const scoreCards: ScoreCardScore[] = [];
  for (const result of results) {
    const { name, outcome } = result;
    if (!result.score) {
      lines.push(`${name}: ${outcome}, so not scored.`);
      continue;
    }
    const { right, blank, wrong } = result.score;
    const counts = `${name}: ${outcome}. ${right} right, ${blank} blank, ${wrong} wrong.`;
    if (result.mode === 'scores') {
      const score = result.score;
      scoreCards.push(score);
      lines.push(`${counts} ${barText(scoresAgainstBar([score]))}`);
      for (const row of score.rowsMissing) lines.push(`  ${row}: not in the scan, so its scores count as blank`);
      for (const row of score.rowsExtra) lines.push(`  ${row}: not on the card, so its scores count as wrong`);
      for (const w of score.wrongs) {
        lines.push(`  ${w.row}, hole ${w.hole}: ${w.card === null ? 'the card has no score' : `the card says ${w.card}`}, the scan read ${w.read}`);
      }
      continue;
    }
    const score = result.score;
    lines.push(counts);
    for (const tee of score.teesMissing) lines.push(`  ${tee}: not in the scan, so its values count as blank`);
    for (const tee of score.teesExtra) lines.push(`  ${tee}: not on the card, so its values count as wrong`);
    for (const w of score.wrongs) lines.push(wrongLine(w));
    total.right += right;
    total.blank += blank;
    total.wrong += wrong;
  }
  const all = total.right + total.blank + total.wrong;
  lines.push('');
  if (all > 0) {
    lines.push(
      `Tee cards in total: ${total.right} right (${share(total.right, all)}), ${total.blank} blank (${share(total.blank, all)}), ` +
        `${total.wrong} wrong (${share(total.wrong, all)}), of ${all} values.`,
    );
  }
  if (scoreCards.length > 0) lines.push(`Score cards in total: ${barText(scoresAgainstBar(scoreCards))}`);
  if (all === 0 && scoreCards.length === 0) lines.push('Total: nothing scored.');
  return lines.join('\n');
}
