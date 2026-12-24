// Chances as the page shows them. No DOM.
import type { ChanceBounds } from '../model/goal.ts';

/** Every chance but race wins: one decimal above 1%, more below, and a floor for the vanishingly small. */
export const probability = (p: number) => p === 0 ? '0%' : p > .999 && p < 1 - 1e-12 ? '>99.9%' : p < 0.00001 ? '<0.001%' : `${(p * 100).toFixed(p < 0.001 ? 3 : p < 0.01 ? 2 : 1)}%`;
/** The parent goal chance: the estimate, and its range while pink eligibility is uncertain, unless both ends read the same. */
export function chanceParts(chance: ChanceBounds): { estimate: string; range: string | null } {
  const [from, to] = [probability(chance.lowerProbability), probability(chance.upperProbability)], text = probability(chance.probability);
  return from === to ? { estimate: text, range: null } : { estimate: /^[<>]/.test(text) ? text : `~${text}`, range: `(${from} – ${to})` };
}
export function chanceRange(chance: ChanceBounds): string {
  const { estimate, range } = chanceParts(chance);
  return range ? `${estimate} ${range}` : estimate;
}
