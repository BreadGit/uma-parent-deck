// Chances as the page shows them. No DOM.

/** Every chance but race wins: one decimal above 1%, more below, and a floor for the vanishingly small. */
export const probability = (p: number) => p === 0 ? '0%' : p > .999 && p < 1 - 1e-12 ? '>99.9%' : p < 0.00001 ? '<0.001%' : `${(p * 100).toFixed(p < 0.001 ? 3 : p < 0.01 ? 2 : 1)}%`;
/** The parent goal chance as its headline shows it: one chance, or `low to high` while pink eligibility is uncertain. */
export const chanceRange = (low: number, high: number) => low === high ? probability(low) : `${probability(low)} to ${probability(high)}`;
