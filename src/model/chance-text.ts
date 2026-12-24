// Chances as the page shows them. No DOM.
import type { ChanceBounds } from './goal.ts';

/** Every chance but race wins: one decimal above 1%, more below, and a floor for the vanishingly small. `extra` adds decimals to tell close chances apart. */
export const probability = (p: number, extra = 0) => p === 0 ? '0%' : extra === 0 && p > .999 && p < 1 - 1e-12 ? '>99.9%' : p < 0.00001 ? '<0.001%' : `${(p * 100).toFixed((p < 0.001 ? 3 : p < 0.01 ? 2 : 1) + extra)}%`;
/** The parent goal chance: the estimate, and its range while pink eligibility is uncertain, unless both ends read the same, as 1.00% and 1.0% do. */
export function chanceParts(chance: ChanceBounds, extra = 0): { estimate: string; range: string | null } {
  const [from, to, text] = [chance.lowerProbability, chance.upperProbability, chance.probability].map((p) => probability(p, extra)) as [string, string, string];
  if (from === to || parseFloat(from) === parseFloat(to)) return { estimate: text, range: null };
  return { estimate: /^[<>]/.test(text) ? text : `~${text}`, range: `(${from} – ${to})` };
}
export function chanceRange(chance: ChanceBounds, extra = 0): string {
  const { estimate, range } = chanceParts(chance, extra);
  return range ? `${estimate} ${range}` : estimate;
}
