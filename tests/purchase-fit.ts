export interface PurchaseSample {
  races: number;
  logged: number;
  predicted: number;
  variance: number;
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

export function fitPurchaseResidual(training: PurchaseSample[]) {
  const x = mean(training.map((r) => r.races));
  const y = mean(training.map((r) => r.logged - r.predicted));
  const variance = mean(training.map((r) => (r.races - x) ** 2));
  const slope = variance ? mean(training.map((r) => (r.races - x) * (r.logged - r.predicted - y))) / variance : 0;
  const min = Math.min(...training.map((r) => r.races)), max = Math.max(...training.map((r) => r.races));
  const correction = (races: number) => y + slope * (Math.min(max, Math.max(min, races)) - x);
  const squared = training.map((r) => (r.logged - r.predicted - correction(r.races)) ** 2);
  const df = training.length - (variance ? 2 : 1);
  if (df <= 0) throw new Error('Insufficient training rows for residual fit');
  const sd = Math.sqrt(Math.max(0, mean(squared) * training.length / df - mean(training.map((r) => r.variance))));
  return { correction, sd };
}
