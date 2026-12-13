export const axes = ['deck', 'agenda', 'focus', 'priorities'] as const;
type Axis = typeof axes[number];
interface Observation {
  id: string;
  actual: number;
  forecast: number;
  fixed: unknown[];
  deck: { id: number; lb: number; borrowed?: boolean }[];
  agenda: unknown[];
  focus: string;
  priorities: string[];
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function matchedDecisions(rows: Observation[], axis: Axis) {
  const groups = new Map<string, Map<string, Observation[]>>();
  for (const row of rows) {
    const fields = { ...row, deck: [...row.deck].sort((a, b) => a.id - b.id).map((c) => [c.id, c.lb, !!c.borrowed]) };
    const key = JSON.stringify([row.fixed, ...axes.filter((a) => a !== axis).map((a) => fields[a])]);
    const choice = JSON.stringify(fields[axis]);
    const group = groups.get(key) ?? new Map<string, Observation[]>();
    groups.set(key, group);
    const observations = group.get(choice) ?? [];
    observations.push(row);
    group.set(choice, observations);
  }
  const comparisons = [...groups.values()].filter((g) => g.size > 1).map((g) => {
    const choices = [...g.values()].map((rs) => ({
      ids: rs.map((r) => r.id), forecast: mean(rs.map((r) => r.forecast)), actual: mean(rs.map((r) => r.actual)),
    }));
    const best = Math.max(...choices.map((c) => c.forecast));
    const regret = Math.max(...choices.map((c) => c.actual)) - mean(choices.filter((c) => c.forecast === best).map((c) => c.actual));
    const pairs = choices.flatMap((a, i) => choices.slice(i + 1).map((b) => {
      const forecast = a.forecast - b.forecast, actual = a.actual - b.actual;
      const direction = !forecast || !actual ? 'tie' : forecast * actual > 0 ? 'agree' : 'reversed';
      return { left: a.ids, right: b.ids, forecast, actual, direction };
    }));
    return { pairs, regret, gapError: mean(pairs.map((p) => Math.abs(p.forecast - p.actual))) };
  });
  if (!comparisons.length) return null;
  return { comparisons, regret: mean(comparisons.map((c) => c.regret)), gapError: mean(comparisons.map((c) => c.gapError)) };
}
