// The scan eval's report (#403): each card's right, blank and wrong, every wrong value
// with what the card says, and the totals. No photo or card data beyond the values that
// were wrong, so the totals can go in an issue comment as they are.
import type { CardScore, Field, Wrong } from './compare.ts';

/** How a card's scan went: scored when read or unreadable, otherwise only reported. */
export interface CardResult {
  name: string;
  outcome: string;
  score: CardScore | null;
}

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

export function reportOf(results: CardResult[]): string {
  const lines: string[] = [];
  const total = { right: 0, blank: 0, wrong: 0 };
  for (const { name, outcome, score } of results) {
    if (!score) {
      lines.push(`${name}: ${outcome}, so not scored.`);
      continue;
    }
    lines.push(`${name}: ${outcome}. ${score.right} right, ${score.blank} blank, ${score.wrong} wrong.`);
    for (const tee of score.teesMissing) lines.push(`  ${tee}: not in the scan, so its values count as blank`);
    for (const tee of score.teesExtra) lines.push(`  ${tee}: not on the card, so its values count as wrong`);
    for (const wrong of score.wrongs) lines.push(wrongLine(wrong));
    total.right += score.right;
    total.blank += score.blank;
    total.wrong += score.wrong;
  }
  const all = total.right + total.blank + total.wrong;
  lines.push(
    '',
    all === 0
      ? 'Total: nothing scored.'
      : `Total: ${total.right} right (${share(total.right, all)}), ${total.blank} blank (${share(total.blank, all)}), ` +
          `${total.wrong} wrong (${share(total.wrong, all)}), of ${all} values.`,
  );
  return lines.join('\n');
}
