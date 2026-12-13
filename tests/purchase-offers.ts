import { HINT_LEVEL_MAX } from '../src/model/rules.ts';
import { chainPaths, isEventSource, resolveEventSources, sourceHintLevels, type EventSource, type SkillSource, type SkillReward } from '../src/model/sparks.ts';

type Hint = [id: number, level: number];
interface Outcome { p: number; hints: Hint[] }
type Block = { key: string; outcomes: Outcome[] };
const none = (p = 1): Outcome => ({ p, hints: [] });
const hinted = (id: number, levels: readonly number[], chance: number): Outcome[] =>
  levels.flatMap((p, level) => p * chance > 0 ? [{ p: p * chance, hints: [[id, level] as Hint] }] : []);

function combine(parts: Outcome[][]): Outcome[] {
  let outcomes = [none()];
  for (const part of parts) {
    if (part.length * outcomes.length > 16384) throw new RangeError('Too many linked reward outcomes for exact enumeration');
    outcomes = outcomes.flatMap((a) => part.map((b) => ({ p: a.p * b.p, hints: [...a.hints, ...b.hints] })));
  }
  return outcomes;
}

function events(group: EventSource[]): Outcome[] {
  const levels = new Map<SkillReward, readonly number[]>();
  const resolved = resolveEventSources(group);
  for (const { event, roll } of resolved) for (const reward of roll.outcomes.flat(2)) {
    const source = group.find((s) => s.event.key === event.key && s.event.optionIndex === event.optionIndex && s.skillId === reward.skillId)!;
    levels.set(reward, source.kind === 'scenario' ? sourceHintLevels(source) : reward.hintLevels ?? sourceHintLevels(source));
  }
  const draw = (rewards: SkillReward[]) => {
    const choices = rewards.flatMap((r) => hinted(r.skillId, levels.get(r)!, r.share));
    const miss = 1 - rewards.reduce((sum, r) => sum + r.share, 0);
    if (miss > 0) choices.push(none(miss));
    return choices;
  };
  const first = resolved[0]!;
  const paths = first.chain ? chainPaths(resolved.map(({ chain, roll }) => ({ chain: chain!, roll })))
    : [{ p: 1 - first.roll.pFire, rolls: [] }, { p: first.roll.pFire, rolls: [first.roll] }];
  return paths.filter(({ p }) => p > 0).flatMap(({ p, rolls }) => combine(rolls.map(({ outcomes }) =>
    outcomes.length ? outcomes.flatMap((o) => combine(o.map(draw)).map((x) => ({ ...x, p: x.p / outcomes.length }))) : [none()]))
    .map((x) => ({ ...x, p: x.p * p })));
}

function blocks(sources: SkillSource[]) {
  const grouped = new Map<string, EventSource[]>(), result: Block[] = [];
  const repeats = new Map<string, number>();
  for (const s of sources) {
    if (isEventSource(s)) {
      const key = s.chain ? `chain:${s.chain.key}` : `event:${s.event.key}#${s.event.optionIndex}`;
      const group = grouped.get(key) ?? [];
      group.push(s);
      grouped.set(key, group);
    } else {
      const key = JSON.stringify([s.kind, s.cardName, s.skillId]);
      const n = repeats.get(key) ?? 0;
      repeats.set(key, n + 1);
      const outcomes = hinted(s.skillId, sourceHintLevels(s), s.pObtain);
      if (s.pObtain < 1) outcomes.push(none(1 - s.pObtain));
      result.push({ key: key + n, outcomes });
    }
  }
  for (const [key, group] of grouped) result.push({ key, outcomes: events(group) });
  return result.sort((a, b) => a.key.localeCompare(b.key));
}

function seed(key: string) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return hash;
}

function sample(block: Block) {
  const key = seed(block.key);
  return (trial: number) => {
    let x = key + Math.imul(trial + 1, 0x9e3779b9);
    x = Math.imul(x ^ x >>> 16, 0x21f0aaad);
    x = Math.imul(x ^ x >>> 15, 0x735a2d97);
    let u = ((x ^ x >>> 15) >>> 0) / 2 ** 32;
    for (const o of block.outcomes) if ((u -= o.p) <= 0) return o;
    return block.outcomes.at(-1)!;
  };
}

function add(offers: Map<number, number>, outcome: Outcome) {
  for (const [id, level] of outcome.hints) offers.set(id, Math.min(HINT_LEVEL_MAX, level + (offers.get(id) ?? 0)));
}

export function offerDistribution(coverage: Map<number, SkillSource[]>, required: number[] = []) {
  const groups = blocks([...coverage.values()].flat());
  const linked = new Set(required.flatMap((id) => (coverage.get(id) ?? []).map((s) => s.skillId)));
  const size = groups.reduce((n, g) => n * g.outcomes.length, 1);
  const exact = size <= 128;
  const strata: Outcome[][] = [], samples: ReturnType<typeof sample>[] = [];
  let count = 1;
  for (const group of groups) {
    const { outcomes } = group;
    const rare = outcomes.some((o) => o.p < .01 && o.hints.some(([id]) => linked.has(id)));
    if (exact || outcomes.length === 1 || (rare && count * outcomes.length <= 16)) {
      strata.push(outcomes);
      count *= outcomes.length;
    } else samples.push(sample(group));
  }
  const strataOutcomes = combine(strata);
  function each(draws: number, visit: (offers: Map<number, number>, weight: number, trial: number) => void) {
    if (!Number.isInteger(draws) || draws < count && !exact || draws < 1) throw new RangeError('Insufficient purchase draws');
    let trial = 0;
    for (const [i, outcome] of strataOutcomes.entries()) {
      const n = exact ? 1 : Math.floor(draws / count) + Number(i < draws % count);
      for (let j = 0; j < n; j++) {
        const offers = new Map<number, number>();
        add(offers, outcome);
        for (const draw of samples) add(offers, draw(trial));
        visit(offers, outcome.p / n, trial++);
      }
    }
  }
  return { exact, each };
}
