import { isGold, isNormal, type Card, type CardEvent, type Character, type Data, type EventCondition, type RaceRef, type Reward, type Skill, type TraineeEvent } from '../types.ts';
import type { Settings } from '../settings.ts';
import { EFFECT, passives } from './support-effects.ts';
import { raceWinKey, winAllChance, type RaceWins } from './races.ts';
import { GOLD_ROLL_BY_STAT, INSPIRATION_EVENTS, LINEAGE_MAX_PER_SIDE, LINEAGE_SLOTS, PARENTS, GRANDMASTERS, GRANDMASTERS_GODDESS_EVENT, GRANDMASTERS_REWARD_SKILLS, HINT_LEVEL_MAX, SCENARIO_COMPLETION_SKILLS, STARS_PER_SPARK_MAX, UMAS_PER_PARENT_SIDE } from './rules.ts';
import { affinityMultiplier } from './inherit.ts';

/** A target as the user picked it, resolved to its skill family. */
export interface Target {
  id: number;            // the white form's skill id when there is one
  name: string;
  white: Skill | null;   // may carry a ○ suffix
  circle: Skill | null;  // purchasable without a separate hint
  gold: Skill | null;
  familyIds: Set<number>;
}
export const hasWhiteSpark = (target: Target): boolean => !!target.white && !target.white.unreleasedEn && !isDebuff(target.white);

export const isCircle = (s: Skill) => isNormal(s) && s.name.includes('◎');
/** A × form or a negative event skill (Gatekept, Wallflower): GameTora's icon ids end in 4 for both. Only events give them. */
export const isDebuff = (s: Skill) => isNormal(s) && (s.name.includes('×') || (s.iconId ?? 0) % 10 === 4);
export const isWhite = (s: Skill) => isNormal(s) && !isCircle(s) && !isDebuff(s);

/** Build the family (white, ◎, gold) for any member skill id. */
export function resolveTarget(id: number, data: Data): Target | null {
  const s = data.skillById.get(id);
  if (!s) return null;
  // GameTora lists a debuff among the versions of its positive counterpart (Gatekept with Focus and Concentration).
  // It is its own family: nothing upgrades it, and it cannot supply or be supplied by the counterpart.
  if (isDebuff(s)) return { id: s.id, name: s.name, white: s, circle: null, gold: null, familyIds: new Set([s.id]) };
  const members = [s, ...s.versions.map((v) => data.skillById.get(v)).filter((x): x is Skill => !!x)];
  const gold = members.find(isGold) ?? null;
  const circle = members.find(isCircle) ?? null;
  const white = members.find(isWhite) ?? (isNormal(s) ? s : null);
  const base = white ?? circle ?? gold ?? s;
  const familyIds = new Set(members.filter((m) => !isDebuff(m) && (!isNormal(m) || m.id === white?.id || m.id === circle?.id)).map((m) => m.id));
  const name = base.unreleasedEn && gold && !gold.unreleasedEn ? gold.name : base.name;
  return { id: base.id, name: name.replace(/ ○$/, ''), white, circle, gold, familyIds };
}

export interface SkillForm { gold: boolean; circle: boolean }
export function formOf(id: number, data: Data): SkillForm {
  const s = data.skillById.get(id);
  return { gold: !!s && isGold(s), circle: !!s && isCircle(s) };
}

/** Sources sharing a key come from one event, of which one option is taken per run. */
/** `defaultIndex` is the option the run takes when no listed skill is on another; absent, it is the top option, 0. */
/** `option` describes the option, and is empty when the option makes no difference to the source's skill: the event has one choice, or every option gives the skill. */
export interface EventRef { key: string; label: string; option: string; optionIndex: number; defaultIndex?: number }
export const defaultOption = (e: EventRef) => e.defaultIndex ?? 0;
/** An earlier stage of a chain with an outcome that ends it: each option's share of outcomes that continue, and the option taken. */
export interface ChainExit { stage: number; eventKey: string; continues: number[]; option: number }
/**
 * A stage of a card's chain (or a Pal card's dates): reaching stage k means every earlier stage happened and continued.
 * `pReach` is the chance of reaching it when no earlier outcome ends the chain; `exits` are the earlier stages that can.
 * `continues` is each of its own options' share of outcomes that continue, when one of them can end the chain.
 */
export interface ChainRef { key: string; stage: number; pReach: number; exits?: ChainExit[]; continues?: number[] }
/** The chance of reaching a chain stage through the options taken at its earlier stages. */
export const chainReach = (chain: ChainRef): number => (chain.exits ?? []).reduce((p, exit) => p * (exit.continues[exit.option] ?? 1), chain.pReach);

interface SourceBase extends SkillForm {
  skillId: number;
  pObtain: number;       // chance this source yields the skill during a run
  hintLevels?: readonly number[]; // chance of each hint level from 0 to the cap when it yields the skill; absent: level 1
  detail: string;
  cardName?: string;     // absent for trainee sources
}
export interface PlainSource extends SourceBase { kind: 'hint' | 'innate' | 'awakening' | 'char-event' | 'lineage'; isChoice: false }
/** Choice-gated when the skill comes from one option among several. `note` says what its event and option leave out, such as how its outcomes split. */
export interface EventSource extends SourceBase { kind: CardEvent['kind'] | TraineeEvent['kind'] | 'scenario'; isChoice: boolean; event: EventRef; note?: string; linkedCharId?: number; chain?: ChainRef; roll?: EventRoll }
export interface SkillReward extends SkillForm { skillId: number; share: number; rolled: boolean; hintLevels?: readonly number[] }
/** Equally likely outcomes contain independent reward draws; skills within each draw are exclusive. `ends` marks the outcomes that end a chain. */
export interface EventRoll { pFire: number; outcomes: SkillReward[][][]; ends?: boolean[] }
export interface ResolvedEvent { event: EventRef; chain?: ChainRef; roll: EventRoll }
export type SkillSource = PlainSource | EventSource;
export const isChoiceSource = (s: SkillSource): s is EventSource & { isChoice: true } => s.isChoice;
export const isEventSource = (s: SkillSource): s is EventSource => 'event' in s;
export const eventKeyOf = (s: SkillSource): string | null => (isEventSource(s) ? s.event.key : null);

/** All the chance on one hint level, capped. */
export const atHintLevel = (level: number): number[] => Array.from({ length: HINT_LEVEL_MAX + 1 }, (_, l) => (l === Math.min(HINT_LEVEL_MAX, level) ? 1 : 0));
export const NO_HINT = atHintLevel(0);
export const sourceHintLevels = (s: SkillSource): readonly number[] => s.hintLevels ?? atHintLevel(1);

/** Hint levels from a Poisson count of training pickups with this mean, given at least one, each adding `perPickup` levels. */
export function pickupHintLevels(mean: number, perPickup: number): number[] {
  const out = atHintLevel(0).fill(0);
  const pAny = -Math.expm1(-mean);
  if (pAny <= 0) return atHintLevel(perPickup);
  let term = Math.exp(-mean), below = 0;
  for (let k = 1; k * perPickup < HINT_LEVEL_MAX; k++) {
    term *= mean / k;
    out[k * perPickup]! += term / pAny;
    below += term / pAny;
  }
  out[HINT_LEVEL_MAX]! += 1 - below;
  return out;
}

/**
 * Hint levels given that the skill drops: each reward weighted by its chance of dropping it, with GameTora's level such as
 * "+1"; "+1/+3" gives either level with even chance, and a reward without a level gives 1.
 */
export function rewardHintLevels(rewards: { v?: string; weight: number }[]): number[] {
  const out = atHintLevel(0).fill(0);
  const total = rewards.reduce((a, r) => a + r.weight, 0);
  if (total <= 0) return atHintLevel(1);
  for (const { v, weight } of rewards) {
    const levels = (v?.match(/\d+/g) ?? ['1']).map(Number);
    for (const level of levels) out[Math.min(HINT_LEVEL_MAX, level)]! += weight / total / levels.length;
  }
  return out;
}

export function expectedHints(card: Card, lb: number, races: number, totalTurns: number, settings: Settings): number {
  const hf = passives(card, lb)[EFFECT.hintFreq] ?? 0;
  const turns = Math.max(0, totalTurns - races) * settings.hintTurnsShare;
  return turns * settings.hintBase * (1 + hf / 100) * settings.hintScale;
}

export function goldRollChance(stat: number): number {
  return (GOLD_ROLL_BY_STAT.find(([min]) => stat >= min) ?? GOLD_ROLL_BY_STAT[GOLD_ROLL_BY_STAT.length - 1])![1];
}

/**
 * A skill listed several times in one outcome (GameTora writes conditional branches into one list) counts once. A
 * "random skill" reward of a gold skill and its own white form is the stat-gated gold roll; any other splits evenly.
 */
export function outcomeSkillShares(outcome: Reward[], data: Data, settings: Settings): Map<number, { share: number; rolled: boolean }> {
  const out = new Map<number, { share: number; rolled: boolean }>();
  const put = (id: number, share: number, rolled: boolean) => { const cur = out.get(id); if (!cur || cur.share < share) out.set(id, { share, rolled: rolled || !!cur?.rolled }); };
  for (const r of outcome) {
    if (r.t === 'sk' && typeof r.d === 'number') put(r.d, 1, false);
    if (r.t === 'sr' && Array.isArray(r.d)) {
      const ids = r.d.map((x) => x.d);
      const skills = ids.map((id) => data.skillById.get(id));
      const gi = skills.findIndex((s) => !!s && isGold(s));
      const pair = ids.length === 2 && gi >= 0 && !!skills[gi] && skills[gi]!.versions.includes(ids[1 - gi]!);
      if (pair) {
        const g = goldRollChance(settings.goldRollStat);
        put(ids[gi]!, g, true);
        put(ids[1 - gi]!, 1 - g, true);
      } else for (const id of ids) put(id, 1 / ids.length, false);
    }
  }
  return out;
}

/** An outcome's skill draws: reward rows with the same skills at the same shares are one draw. */
function outcomeDraws(outcome: Reward[], data: Data, settings: Settings): { shares: [number, { share: number; rolled: boolean }][]; rows: Reward[] }[] {
  const draws = new Map<string, { shares: [number, { share: number; rolled: boolean }][]; rows: Reward[] }>();
  for (const reward of outcome) {
    const shares = [...outcomeSkillShares([reward], data, settings)].sort(([a], [b]) => a - b);
    if (!shares.length) continue;
    const key = JSON.stringify(shares);
    draws.set(key, { shares, rows: [...(draws.get(key)?.rows ?? []), reward] });
  }
  return [...draws.values()];
}

/** GameTora's reward for an outcome after which the card's chain stops (docs/umamusume/refs/support-chain-events.md). */
export const endsChain = (outcome: Reward[]): boolean => outcome.some((reward) => reward.t === 'ee');
/** A chain event option's share of outcomes that let the chain go on. */
const continuingShare = (outcomes: Reward[][]): number => outcomes.length ? outcomes.filter((o) => !endsChain(o)).length / outcomes.length : 1;

/** Duplicate reward draws count once. */
export function decodeEventRoll(raw: { pFire: number; outcomes: Reward[][] }, data: Data, settings: Settings): EventRoll {
  const ends = raw.outcomes.map(endsChain);
  return { pFire: raw.pFire, outcomes: raw.outcomes.map((outcome) => outcomeDraws(outcome, data, settings)
    .map(({ shares, rows }) => shares.map(([skillId, chance]) => ({
      skillId, ...chance, ...formOf(skillId, data), hintLevels: rewardHintLevels(rows.map((r) => ({ v: rewardLevel(r, skillId), weight: 1 }))),
    })))), ...(ends.some(Boolean) ? { ends } : {}) };
}

const rewardLevel = (reward: Reward, id: number) => reward.t === 'sk' ? reward.v : reward.t === 'sr' && Array.isArray(reward.d) ? reward.d.find((skill) => skill.d === id)?.v : undefined;

/** A skill's hint level from an option's outcomes: each draw weighs by its share of the skill, its rows equally within it. */
export function optionHintLevels(outcomes: Reward[][], id: number, data: Data, settings: Settings): number[] {
  return rewardHintLevels(outcomes.flatMap((outcome) => outcomeDraws(outcome, data, settings).flatMap(({ shares, rows }) => {
    const share = shares.find(([skillId]) => skillId === id)?.[1].share ?? 0;
    return share > 0 ? rows.map((reward) => ({ v: rewardLevel(reward, id), weight: share / rows.length })) : [];
  })));
}

/** Conditional chance of any matching skill, retaining both shared outcomes and independent draws. */
function rollChance(roll: EventRoll, matches: (reward: SkillReward) => boolean): number {
  return roll.outcomes.reduce((p, outcome) => p + (1 - outcome.reduce((miss, draw) =>
    miss * (1 - Math.min(1, draw.reduce((sum, reward) => sum + (matches(reward) ? reward.share : 0), 0))), 1)) / roll.outcomes.length, 0);
}

/** Removing a reward leaves its probability as no skill; the remaining shares never renormalize. */
export function resolveEventSources(sources: EventSource[]): ResolvedEvent[] {
  const groups = new Map<string, EventSource[]>();
  for (const source of sources) {
    const key = `${source.event.key}#${source.event.optionIndex}`;
    const group = groups.get(key) ?? [];
    group.push(source); groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const first = group[0]!, allowed = new Set(group.map((s) => s.skillId));
    let roll: EventRoll;
    if (first.roll) roll = { ...first.roll,
      outcomes: first.roll.outcomes.map((outcome) => outcome.map((draw) => draw.filter((reward) => allowed.has(reward.skillId)))) };
    else {
      // Completion rewards and undecoded events retain their existing exclusive marginal rates.
      const unique = [...new Map(group.map((s) => [s.skillId, s])).values()];
      const pFire = first.chain?.pReach ?? Math.min(1, unique.reduce((p, s) => p + s.pObtain, 0));
      roll = { pFire, outcomes: [[unique.map((s) => ({ skillId: s.skillId, gold: s.gold, circle: s.circle, rolled: false, share: pFire ? s.pObtain / pFire : 0 }))]] };
    }
    return { event: first.event, chain: first.chain, roll };
  });
}

const EVENT_LABEL: Record<CardEvent['kind'], string> = { chain: 'Chain event', random: 'Random event', recreation: 'Outing', special: 'Special event' };

/** Settings are edited in place, so the cache key must reflect their current values. */
const eventSettingsKeys = new WeakMap<Settings, { parts: (number | number[])[]; key: string }>();
function eventSettingsKey(s: Settings): string {
  const parts = [s.chainRatesSSR, s.chainRatesSR, s.randomEventRate, s.palChainRate, s.groupOutingRate, s.groupFinaleRate, s.specialEventRate, s.goldRollStat,
    s.charStoryEventRate, s.charOutingRate, s.charUndecodedEventRate, s.charConditionFallbackRate];
  const previous = eventSettingsKeys.get(s);
  if (previous && parts.every((part, i) => {
    const old = previous.parts[i];
    return Array.isArray(part) ? Array.isArray(old) && part.length === old.length && part.every((v, j) => v === old[j]) : part === old;
  })) return previous.key;
  const key = parts.flat().join(',');
  eventSettingsKeys.set(s, { parts: parts.map((part) => Array.isArray(part) ? [...part] : part), key });
  return key;
}
const eventSourceCache = new WeakMap<Card, { key: string; value: EventSource[] }>();

/** Form flags are left false; callers apply `formOf`. */
export function eventSources(card: Card, settings: Settings, data: Data): EventSource[] {
  const key = eventSettingsKey(settings);
  const hit = eventSourceCache.get(card);
  if (hit && hit.key === key) return hit.value;
  const value = computeEventSources(card, settings, data);
  eventSourceCache.set(card, { key, value });
  return value;
}

/**
 * One source per skill per option. Outcomes are assumed equally likely, since the game does not publish their odds.
 * The stat rewards of the options not taken are not modelled. `skillShare` scales a skill's share of every outcome, for
 * a skill the event gives only in some of the cases it fires in, with a note on when it is given.
 */
function scanEvent(ev: CardEvent | TraineeEvent, pFire: number, label: string, owner: string, keyPrefix: string, settings: Settings, data: Data, extra: Partial<EventSource> = {},
  skillShare?: (skillId: number) => { share: number; note: string } | null): EventSource[] {
  const out: EventSource[] = [];
  const nChoices = ev.choices.length;
  const name = `${label} ${ev.index}${ev.name ? ` "${ev.name}"` : ''}`;
  const perChoice = ev.choices.map((choice) => {
    const nOut = choice.outcomes.length;
    const decoded = decodeEventRoll({ pFire, outcomes: choice.outcomes }, data, settings);
    const roll = skillShare ? { ...decoded, outcomes: decoded.outcomes.map((outcome) => outcome.map((draw) => draw.map((reward) =>
      ({ ...reward, share: reward.share * (skillShare(reward.skillId)?.share ?? 1) })))) } : decoded;
    const perSkill = new Map<number, { p: number; rolled: boolean }>();
    for (const reward of roll.outcomes.flat(2)) {
      const cur = perSkill.get(reward.skillId);
      perSkill.set(reward.skillId, { p: cur?.p ?? rollChance(roll, (r) => r.skillId === reward.skillId), rolled: reward.rolled || !!cur?.rolled });
    }
    const levels = (id: number) => optionHintLevels(choice.outcomes, id, data, settings);
    const flagged = choice.outcomes.flat().filter((reward) => reward.r).flatMap((reward) =>
      reward.t === 'sk' && typeof reward.d === 'number' ? [reward.d] : reward.t === 'sr' && Array.isArray(reward.d) ? reward.d.map((skill) => skill.d) : []);
    return { nOut, perSkill, roll, flagged, levels };
  });
  perChoice.forEach(({ nOut, perSkill, roll, flagged, levels }, ci) => {
    for (const [id, { p, rolled }] of perSkill) {
      if (skillShare?.(id)?.share === 0) continue;
      const inAll = perChoice.every((c) => c.perSkill.has(id)), giving = roll.outcomes.filter((outcome) => outcome.some((draw) => draw.some((r) => r.skillId === id))).length;
      const how = [giving < nOut ? `${['one', 'two', 'three'][giving - 1] ?? giving} of ${nOut} outcomes` : '', skillShare?.(id)?.note ?? '', rolled ? 'gold rolled against the white form' : '', flagged.includes(id) ? 'source reward flag not evaluated' : '',
        extra.chain?.exits?.length ? 'an earlier stage can end the chain' : ''].filter(Boolean).join(', ');
      out.push({ kind: ev.kind, skillId: id, gold: false, circle: false, pObtain: pFire * p, hintLevels: levels(id), isChoice: nChoices > 1 && !inAll,
        event: { key: `${keyPrefix}:${ev.kind}:${ev.index}`, label: `${owner}'s ${name.charAt(0).toLowerCase()}${name.slice(1)}`, option: nChoices > 1 && !inAll ? `option ${ci + 1}` : '', optionIndex: ci },
        detail: `${name}${how ? ` (${how})` : ''}`, ...(how ? { note: how } : {}), roll, ...extra });
    }
  });
  return out;
}

function computeEventSources(card: Card, settings: Settings, data: Data): EventSource[] {
  const out: EventSource[] = [];
  const chainRates = card.rarity === 'SSR' ? settings.chainRatesSSR : card.rarity === 'SR' ? settings.chainRatesSR : [];
  const scan = (ev: CardEvent, pFire: number, label: string, chain?: ChainRef) => out.push(...scanEvent(ev, pFire, label, card.name, String(card.id), settings, data, { cardName: card.name, ...(chain ? { chain } : {}) }));
  const exits: ChainExit[] = card.chainEvents.map((ev) => ({ stage: ev.index, eventKey: `${card.id}:chain:${ev.index}`, continues: ev.choices.map((c) => continuingShare(c.outcomes)), option: 0 }))
    .filter((exit) => exit.continues.some((c) => c < 1));
  card.chainEvents.forEach((ev) => {
    const before = exits.filter((exit) => exit.stage < ev.index), own = exits.find((exit) => exit.stage === ev.index);
    const chain: ChainRef = { key: `${card.id}:chain`, stage: ev.index, pReach: chainRates[ev.index - 1] ?? 0, ...(before.length ? { exits: before } : {}), ...(own ? { continues: own.continues } : {}) };
    scan(ev, chainReach(chain), EVENT_LABEL.chain, chain);
  });
  const randomScale = Math.min(1, 2 / Math.max(1, card.randomEvents.length));
  card.randomEvents.forEach((ev) => scan(ev, settings.randomEventRate * randomScale, EVENT_LABEL.random));
  const nRec = card.recreationEvents.length;
  card.recreationEvents.forEach((ev) => {
    if (card.type === 'pal') { scan(ev, settings.palChainRate, 'Date', { key: `${card.id}:date`, stage: ev.index, pReach: settings.palChainRate }); return; }
    scan(ev, ev.index === nRec ? settings.groupFinaleRate : settings.groupOutingRate, ev.index === nRec ? 'Group finale' : 'Member outing');
  });
  card.specialEvents.forEach((ev) => scan(ev, settings.specialEventRate, EVENT_LABEL.special));
  return out;
}

export function cardSourcesForTarget(card: Card, lb: number, target: Target, races: number, totalTurns: number, data: Data, settings: Settings): SkillSource[] {
  const out: SkillSource[] = [];
  const hintsInFamily = card.hintSkills.filter((id) => target.familyIds.has(id));
  if (hintsInFamily.length) {
    const eh = expectedHints(card, lb, races, totalTurns, settings);
    const pool = Math.max(1, card.hintSkills.length);
    // Poisson pickup counts split uniformly across skills. The mean is not a fixed number of draws.
    const pEach = -Math.expm1(-eh / pool);
    const hintLevels = pickupHintLevels(eh / pool, 1 + (passives(card, lb)[EFFECT.hintLevels] ?? 0));
    for (const id of hintsInFamily) out.push({ kind: 'hint', skillId: id, ...formOf(id, data), pObtain: pEach, hintLevels, isChoice: false, detail: `Hint (${eh.toFixed(1)} hints/run over ${pool} skills)`, cardName: card.name });
  }
  for (const src of eventSources(card, settings, data)) {
    if (target.familyIds.has(src.skillId)) out.push({ ...src, ...formOf(src.skillId, data) });
  }
  return out;
}

const winOf = (r: RaceRef, wins: RaceWins) => wins.get(raceWinKey(r.raceId, r.year)) ?? 0;
const scheduled = (r: RaceRef, wins: RaceWins) => wins.has(raceWinKey(r.raceId, r.year));
/** P(at least n of independent events with chances ps). */
function atLeast(n: number, ps: number[]): number {
  let dist = [1]; // dist[k] = P(exactly k so far)
  for (const p of ps) { const next = Array<number>(dist.length + 1).fill(0); dist.forEach((d, k) => { next[k]! += d * (1 - p); next[k + 1]! += d * p; }); dist = next; }
  return dist.slice(n).reduce((a, b) => a + b, 0);
}
export function conditionChance(c: EventCondition, wins: RaceWins, settings: Settings): number {
  switch (c.type) {
    case 'win':
    case 'win_all': return winAllChance(c.races, wins);
    case 'win_any': return 1 - c.races.reduce((a, r) => a * (1 - winOf(r, wins)), 1);
    case 'win_n_of': return atLeast(c.n, c.races.map((r) => winOf(r, wins)));
    case 'participate': return scheduled(c.race, wins) ? 1 : 0;
    case 'do_not_participate': return scheduled(c.race, wins) ? 0 : 1;
    case 'date': return 1;
    case 'unknown': return settings.charConditionFallbackRate;
  }
}
const TRAINEE_EVENT_LABEL: Record<TraineeEvent['kind'], string> = { story: 'Story event', choice: 'Choice event', outing: 'Outing', secret: 'Secret event' };
/**
 * For a skill a secret event gives only for some counts of one of its conditions, the chance of those counts once the
 * event fires: Oath needs 7 G1 wins and gives its second skill from 9, so that skill's share is P(9+) / P(7+).
 */
function countShare(ev: TraineeEvent, wins: RaceWins, settings: Settings): ((skillId: number) => { share: number; note: string } | null) | undefined {
  const branches = ev.countBranches, counted = branches && ev.conditions?.[branches.condition];
  if (!branches || counted?.type !== 'win_n_of') return undefined;
  const atLeast = (n: number) => conditionChance({ ...counted, n }, wins, settings);
  const fired = atLeast(counted.n);
  const shares = new Map(Object.entries(branches.skills).map(([id, range]) => {
    const p = atLeast(range.min) - (range.max === undefined ? 0 : atLeast(range.max + 1));
    return [Number(id), { share: fired > 0 ? p / fired : 0, note: `only with ${range.min}${range.max === undefined ? ' or more' : ` to ${range.max}`} wins` }];
  }));
  return (skillId) => shares.get(skillId) ?? null;
}
function traineeEventRate(ev: TraineeEvent, wins: RaceWins, settings: Settings): number {
  if (ev.kind === 'secret') return (ev.conditions ?? []).reduce((a, c) => a * conditionChance(c, wins, settings), 1);
  return ev.kind === 'outing' ? settings.charOutingRate : settings.charStoryEventRate;
}
const traineeSourceCache = new WeakMap<Character, { wins: RaceWins; key: string; value: EventSource[] }>();
/** Memoized because a deck build evaluates the run state thousands of times. Form flags are left false. */
export function traineeEventSources(trainee: Character, wins: RaceWins, settings: Settings, data: Data): EventSource[] {
  const key = eventSettingsKey(settings);
  const hit = traineeSourceCache.get(trainee);
  if (hit && hit.wins === wins && hit.key === key) return hit.value;
  const value = computeTraineeEventSources(trainee, wins, settings, data);
  traineeSourceCache.set(trainee, { wins, key, value });
  return value;
}
function computeTraineeEventSources(trainee: Character, wins: RaceWins, settings: Settings, data: Data): EventSource[] {
  const out: EventSource[] = [];
  const offered = new Set<number>(); // every skill some event gives, whether or not it can fire under this agenda
  for (const ev of trainee.events) {
    for (const c of ev.choices) for (const o of c.outcomes) for (const id of outcomeSkillShares(o, data, settings).keys()) offered.add(id);
    const rate = traineeEventRate(ev, wins, settings);
    if (rate <= 0) continue;
    out.push(...scanEvent(ev, rate, ev.afterRace ? 'Race event' : TRAINEE_EVENT_LABEL[ev.kind], trainee.name, 'trainee', settings, data, {}, countShare(ev, wins, settings)));
  }
  // Skills GameTora lists for her events that no decoded event gives: usually an alternate outfit's events, whose
  // page is not fetched, so a placeholder rate applies.
  for (const id of trainee.eventSkills) if (!offered.has(id)) out.push({ kind: 'story', skillId: id, gold: false, circle: false, pObtain: settings.charUndecodedEventRate, isChoice: false, event: { key: `trainee:flat:${id}`, label: `${trainee.name}'s event`, option: '', optionIndex: 0 }, detail: 'Character event not decoded (listed for her events, trigger unknown)', note: 'not decoded: listed for her events, trigger unknown' });
  return out;
}

export function traineeSources(trainee: Character, target: Target, data: Data, settings: Settings, wins: RaceWins): SkillSource[] {
  const out: SkillSource[] = [];
  for (const id of trainee.innateSkills) if (target.familyIds.has(id)) out.push({ kind: 'innate', skillId: id, ...formOf(id, data), pObtain: 1, hintLevels: NO_HINT, isChoice: false, detail: 'Innate skill' });
  for (const id of trainee.awakeningSkills) if (target.familyIds.has(id)) out.push({ kind: 'awakening', skillId: id, ...formOf(id, data), pObtain: 1, hintLevels: NO_HINT, isChoice: false, detail: 'Awakening skill' });
  for (const src of traineeEventSources(trainee, wins, settings, data)) if (target.familyIds.has(src.skillId)) out.push({ ...src, ...formOf(src.skillId, data) });
  return out;
}

/** Stars of a target white spark on each of the six umas, 0 for none. Slots 0 to 2 are parent 1 and her grandparents. */
export type Lineage = number[];
export const emptyLineage = (): Lineage => Array<number>(LINEAGE_SLOTS).fill(0);
export const lineageCount = (l: Lineage) => l.filter((s) => s > 0).length;
export const lineageStars = (l: Lineage) => l.reduce((a, s) => a + s, 0);
export const lineageSparks = (l: Lineage): number[] => l.filter((s) => s > 0);
export const lineageSide = (l: Lineage, side: 0 | 1): Lineage => l.slice(side * UMAS_PER_PARENT_SIDE, (side + 1) * UMAS_PER_PARENT_SIDE);
/** Totals fill the two parents first, then the grandparents, alternating sides, so an odd count leans on parent 1. */
const FILL_ORDER = Array.from({ length: LINEAGE_SLOTS }, (_, i) => (i % PARENTS) * UMAS_PER_PARENT_SIDE + Math.floor(i / PARENTS));
/** A copy count applied to entered umas: new copies start at 3★ in fill order, and only the last-filled ones leave. */
export function withLineageCopies(l: Lineage, copies: number): Lineage {
  const out = [...l];
  const n = Math.max(0, Math.min(LINEAGE_SLOTS, Math.round(copies)));
  for (const i of FILL_ORDER) if (lineageCount(out) < n && !out[i]) out[i] = STARS_PER_SPARK_MAX;
  for (const i of [...FILL_ORDER].reverse()) if (lineageCount(out) > n && out[i]) out[i] = 0;
  return out;
}
/** A star total applied to entered umas: one star at a time, raising the lowest copy or lowering the highest. */
export function withLineageStars(l: Lineage, stars: number): Lineage {
  const out = [...l];
  const n = lineageCount(out);
  const target = Math.max(n, Math.min(STARS_PER_SPARK_MAX * n, Math.round(stars)));
  const filled = FILL_ORDER.filter((i) => out[i]! > 0);
  while (lineageStars(out) < target) out[filled.filter((i) => out[i]! < STARS_PER_SPARK_MAX).reduce((a, i) => (out[i]! < out[a]! ? i : a))]! += 1;
  while (lineageStars(out) > target) out[[...filled].reverse().filter((i) => out[i]! > 1).reduce((a, i) => (out[i]! > out[a]! ? i : a))]! -= 1;
  return out;
}
export const lineageFromTotals = (copies: number, stars: number): Lineage => withLineageStars(withLineageCopies(emptyLineage(), copies), stars);
/** The older saved shape: copies and a star total on each parent side. */
export function lineageFromSides(k1: number, p1: number, k2: number, p2: number): Lineage {
  const fill = (k: number, p: number): Lineage => {
    const n = Math.max(0, Math.min(LINEAGE_MAX_PER_SIDE, Math.round(k)));
    const out = Array<number>(LINEAGE_SLOTS).fill(0);
    for (let i = 0; i < n; i++) out[i] = STARS_PER_SPARK_MAX;
    return lineageSide(withLineageStars(out, p), 0);
  };
  return [...fill(k1, p1), ...fill(k2, p2)];
}
export function sanitizeLineage(v: unknown): Lineage | null {
  if (!Array.isArray(v) || v.length !== LINEAGE_SLOTS) return null;
  const out = v.map((s) => (typeof s === 'number' && Number.isInteger(s) && s >= 0 && s <= STARS_PER_SPARK_MAX ? s : null));
  return out.every((s): s is number => s !== null) ? out : null;
}

/** Inherited white sparks roll at each of the two inspiration events, at the assumed affinity, and hand over the white hint. */
export function lineageSources(target: Target, lineage: Lineage | undefined, settings: Settings): SkillSource[] {
  if (!hasWhiteSpark(target) || !lineage || lineageCount(lineage) <= 0) return [];
  let miss = 1;
  const parts: string[] = [];
  for (const stars of lineageSparks(lineage)) {
    const rate = settings.whiteSparkInheritRates[stars - 1] ?? 0;
    const pOnce = Math.min(1, rate * affinityMultiplier(settings));
    miss *= Math.pow(1 - pOnce, INSPIRATION_EVENTS);
    parts.push(`${stars}★ ${(pOnce * 100).toFixed(0)}%/event`);
  }
  return [{ kind: 'lineage', skillId: target.white?.id ?? target.id, gold: false, circle: false, pObtain: 1 - miss, isChoice: false,
    detail: `Lineage: ${lineageCount(lineage)} spark${lineageCount(lineage) === 1 ? '' : 's'} (${parts.join(', ')}) over two inspiration events` }];
}

const SCENARIO_EVENT_LABEL = "Our Grand Concert's scenario skill event (Senior November)";
const GODDESS_EVENT_LABEL = "Grandmasters' goddess choice (run completion)";
const GODDESS_NAMES = ['Darley Arabian', 'Godolphin Barb', 'Byerley Turk'];
/**
 * An option of Our Grand Concert's Senior November live. A character-linked option yields its gold skill when that
 * character is in the run (the trainee or any deck card) and its normal version otherwise; the unaffiliated option
 * yields its rare hint. A Grandmasters goddess option hints `hintedTogether`, her gold skill and its white form, at once.
 */
export interface ScenarioOption { skillId: number; event: EventRef; detail: string; note: string; linkedCharId?: number; hintedTogether?: number[]; hintLevel?: number }

const scenarioOptionCache = new WeakMap<Data, { linked: Map<number, Set<number>>; options: Map<string, ScenarioOption[]> }>();

export function scenarioOptions(data: Data, settings: Settings, present: Set<number>): ScenarioOption[] {
  let perData = scenarioOptionCache.get(data);
  if (!perData) { perData = { linked: new Map(), options: new Map() }; scenarioOptionCache.set(data, perData); }
  let linked = perData.linked.get(settings.scenarioId);
  if (!linked) {
    linked = new Set(data.scenarioEvents.filter((ev) => ev.scenarioId === settings.scenarioId).flatMap((ev) => ev.choices.flatMap((ch) => ch.linkedCharId == null ? [] : [ch.linkedCharId])));
    perData.linked.set(settings.scenarioId, linked);
  }
  const key = `${settings.scenarioId}|${[...present].filter((id) => linked.has(id)).sort((a, b) => a - b).join(',')}`;
  const hit = perData.options.get(key);
  if (hit) return hit;
  const value = computeScenarioOptions(data, settings, present);
  perData.options.set(key, value);
  return value;
}

function computeScenarioOptions(data: Data, settings: Settings, present: Set<number>): ScenarioOption[] {
  const out: ScenarioOption[] = [];
  const charName = (id: number) => data.charById.get(id)?.name ?? 'linked character';
  if (settings.scenarioId === GRANDMASTERS) {
    const key = `scenario:${GRANDMASTERS_GODDESS_EVENT.eventId}`;
    GRANDMASTERS_GODDESS_EVENT.options.forEach((o, optionIndex) => {
      const goddess = GODDESS_NAMES[optionIndex]!;
      const event = { key, label: GODDESS_EVENT_LABEL, option: `${goddess}'s option`, optionIndex };
      const hintedTogether = [o.gold, o.white];
      for (const skillId of hintedTogether) {
        const other = data.skillById.get(skillId === o.gold ? o.white : o.gold)?.name ?? 'its other form';
        const hintLevel = skillId === o.gold ? GRANDMASTERS_GODDESS_EVENT.hintLevels.gold : GRANDMASTERS_GODDESS_EVENT.hintLevels.white;
        out.push({ skillId, event, hintedTogether, hintLevel, detail: `Goddess choice, ${goddess}'s option (also hints ${other})`, note: `${goddess}'s option, also hints ${other}` });
      }
    });
    return out;
  }
  for (const ev of data.scenarioEvents) {
    if (ev.scenarioId !== settings.scenarioId) continue;
    const key = `scenario:${ev.eventId}`;
    // An unsteered run takes the unaffiliated option (docs/umamusume/refs/independent-training-prioritized-skills.md).
    const unaffiliated = ev.choices.findIndex((ch) => ch.linkedCharId == null);
    const defaults = unaffiliated >= 0 ? { defaultIndex: unaffiliated } : {};
    ev.choices.forEach((ch, optionIndex) => {
      if (ch.linkedCharId == null) {
        if (ch.skill != null) out.push({ skillId: ch.skill, event: { key, label: SCENARIO_EVENT_LABEL, option: 'unaffiliated option', optionIndex, ...defaults }, detail: 'Scenario skill event, unaffiliated option', note: 'unaffiliated option' });
        return;
      }
      const here = present.has(ch.linkedCharId);
      const skill = here ? ch.goldSkill : ch.whiteSkill;
      if (skill == null) return;
      const name = charName(ch.linkedCharId);
      out.push({ skillId: skill, linkedCharId: ch.linkedCharId,
        event: { key, label: SCENARIO_EVENT_LABEL, option: here ? `${name}'s option, gold version because she is in the run` : `${name}'s option, normal version because she is not in the run`, optionIndex, ...defaults },
        detail: here ? `Scenario skill event, ${name}'s option (she is in the run)` : `Scenario skill event, ${name}'s option (she is not in the run)`,
        note: here ? `${name}'s option, gold version because she is in the run` : `${name}'s option, normal version because she is not in the run` });
    });
  }
  return out;
}

export function scenarioSources(target: Target, options: ScenarioOption[], data: Data, settings: Settings): SkillSource[] {
  return options.filter((o) => target.familyIds.has(o.skillId))
    .map((o) => ({ kind: 'scenario' as const, skillId: o.skillId, ...formOf(o.skillId, data), pObtain: settings.scenarioPickRate, hintLevels: atHintLevel(o.hintLevel ?? 1), isChoice: true, event: o.event, detail: o.detail, note: o.note, roll: decodeEventRoll({ pFire: settings.scenarioPickRate, outcomes: [(o.hintedTogether ?? [o.skillId]).map((d) => ({ t: 'sk', d }))] }, data, settings), ...(o.linkedCharId != null ? { linkedCharId: o.linkedCharId } : {}) }));
}

/** The gold and white completion rewards are one outcome roll, not two independent sources. */
export function scenarioCompletionSources(target: Target, data: Data, settings: Settings): SkillSource[] {
  if (settings.scenarioId === GRANDMASTERS) {
    const rewards = [
      { skillId: GRANDMASTERS_REWARD_SKILLS.allRacesWon, key: 'all-races', label: "Grandmasters' reward for winning all three of its races", detail: 'Scenario reward (all three Grandmasters races won)' },
      { skillId: GRANDMASTERS_REWARD_SKILLS.allWisdom, key: 'all-wisdom', label: "Grandmasters' reward for every goddess at wisdom level 3", detail: 'Scenario reward (every goddess at wisdom level 3)' },
    ];
    return rewards.filter((r) => target.familyIds.has(r.skillId) && data.skillById.has(r.skillId)).map((r) => ({
      kind: 'scenario', skillId: r.skillId, ...formOf(r.skillId, data), pObtain: settings.grandmastersRewardRate, isChoice: false,
      event: { key: `scenario:${GRANDMASTERS}:${r.key}`, label: r.label, option: '', optionIndex: 0 }, detail: r.detail,
    }));
  }
  const spec = SCENARIO_COMPLETION_SKILLS[settings.scenarioId];
  if (!spec) return [];
  const event: EventRef = { key: `scenario:${settings.scenarioId}:completion`, label: "Our Grand Concert's completion reward", option: '', optionIndex: 0 };
  const out: SkillSource[] = [];
  const p = settings.scenarioSongsRate;
  if (target.familyIds.has(spec.gold) && data.skillById.has(spec.gold)) out.push({ kind: 'scenario', skillId: spec.gold, ...formOf(spec.gold, data), pObtain: p, hintLevels: atHintLevel(spec.hintLevels.gold), isChoice: false, event, detail: `Scenario completion (${spec.songsForGold} or more songs learned)`, note: `${spec.songsForGold} or more songs learned` });
  if (target.familyIds.has(spec.white) && data.skillById.has(spec.white)) out.push({ kind: 'scenario', skillId: spec.white, ...formOf(spec.white, data), pObtain: 1 - p, hintLevels: atHintLevel(spec.hintLevels.white), isChoice: false, event, detail: `Scenario completion (fewer than ${spec.songsForGold} songs learned)`, note: `fewer than ${spec.songsForGold} songs learned` });
  return out;
}

export interface ConflictOption { skillId: number; option: string; target: number | null }
export interface Conflict { eventKey: string; label: string; taken: ConflictOption; dropped: ConflictOption[] }
/** A non-target option in the prioritized list: ranked above the targets sharing its event, it takes the event. */
export interface Blocker { skillId: number; event: EventRef }

const bestSource = (ss: EventSource[]) => ss.slice().sort((a, b) => Number(b.gold) - Number(a.gold) || b.pObtain - a.pObtain)[0]!;
/** Values options by combined spark chance, so gold with a white fallback beats gold alone. */
export function bestOption(ss: EventSource[], settings: Settings, target?: Target): EventSource {
  const byOption = new Map<number, EventSource[]>();
  for (const s of ss) byOption.set(s.event.optionIndex, [...(byOption.get(s.event.optionIndex) ?? []), s]);
  let best: { value: number; source: EventSource } | null = null;
  for (const [, sources] of [...byOption].sort((a, b) => a[0] - b[0])) {
    const hints = combineSources(sources);
    const value = sparkChance(target ? purchasedOwnership(target, hints) : hints, settings);
    if (!best || value > best.value + 1e-12) best = { value, source: bestSource(sources) };
  }
  return best!.source;
}

/** A skill one of an event's options gives. */
export interface Offer { skillId: number; optionIndex: number }
/**
 * The game's rule for one event: the run takes the option giving the highest listed skill it offers, and its default
 * option, usually the top one, when it offers no listed skill
 * (docs/umamusume/refs/independent-training-prioritized-skills.md). `rank` orders listed skills, lower first, Infinity
 * for the rest; `pick` chooses among several options giving the same skill. `steeredBy` is the offers of that skill.
 */
export function chooseOption<T extends Offer>(offers: readonly T[], rank: (skillId: number) => number, defaultIndex: number,
  pick: (steered: T[]) => number = (steered) => steered[0]!.optionIndex): { option: number; steeredBy: T[] } {
  const top = Math.min(Infinity, ...offers.map((o) => rank(o.skillId)));
  if (top === Infinity) return { option: defaultIndex, steeredBy: [] };
  const steeredBy = offers.filter((o) => rank(o.skillId) === top);
  return { option: pick(steeredBy), steeredBy };
}

/**
 * One event yields one option, chosen by `chooseOption` from the targets' sources and the blockers. A target's skill that
 * several options give takes the option worth most to it. A null `priority` lists every target: each event goes to its
 * lowest target id, at its best option. A later chain stage's reach follows the options taken at the stages before it.
 */
export function pruneConflicts(map: Map<number, SkillSource[]>, priority: number[] | null, blockers: Blocker[], settings: Settings, targets: Target[]): { map: Map<number, SkillSource[]>; conflicts: Conflict[] } {
  const byEvent = new Map<string, Set<number>>();
  for (const [tid, sources] of map) for (const s of sources) if (isEventSource(s)) {
    const tids = byEvent.get(s.event.key);
    if (tids) tids.add(tid); else byEvent.set(s.event.key, new Set([tid]));
  }
  const rankOf = new Map((priority ?? []).map((id, i) => [id, i] as const));
  const rank = (skillId: number) => rankOf.get(skillId) ?? Infinity;
  const taken = new Map<string, number>();
  const conflicts: Conflict[] = [];
  for (const [key, tids] of byEvent) {
    const sourcesFor = (tid: number) => (map.get(tid) ?? []).filter((s): s is EventSource => isEventSource(s) && s.event.key === key);
    const offers: (Offer & { source?: EventSource; tid?: number; blocker?: Blocker })[] = [
      ...[...tids].flatMap((tid) => sourcesFor(tid).map((source) => ({ skillId: source.skillId, optionIndex: source.event.optionIndex, source, tid }))),
      ...blockers.filter((b) => b.event.key === key).map((blocker) => ({ skillId: blocker.skillId, optionIndex: blocker.event.optionIndex, blocker })),
    ];
    const pickBest = (steered: typeof offers) => steered[0]!.blocker ? steered[0]!.optionIndex
      : bestOption(steered.map((o) => o.source!), settings, targets.find((t) => t.id === steered[0]!.tid)).event.optionIndex;
    const first = Math.min(...tids);
    const rankAt = (tid: number) => Math.min(Infinity, ...sourcesFor(tid).map((s) => rank(s.skillId)));
    const ordered = [...tids].sort((a, b) => rankAt(a) - rankAt(b) || a - b);
    const { option: chosen, steeredBy } = priority === null
      ? { option: pickBest(offers.filter((o) => o.tid === first)), steeredBy: offers.filter((o) => o.tid === first) }
      : chooseOption(offers, rank, defaultOption(offers[0]!.source!.event), pickBest);
    taken.set(key, chosen);
    const atChosen = steeredBy.filter((o) => o.optionIndex === chosen);
    if (!atChosen.length) continue;
    const blocker = atChosen[0]!.blocker;
    const won = blocker ? null : bestSource(atChosen.map((o) => o.source!));
    const takenOption: ConflictOption = blocker ? { skillId: blocker.skillId, option: blocker.event.option, target: null } : { skillId: won!.skillId, option: won!.event.option, target: atChosen[0]!.tid! };
    const dropped = ordered.filter((tid) => !sourcesFor(tid).some((s) => s.event.optionIndex === chosen))
      .map((tid) => { const s = bestSource(sourcesFor(tid)); return { skillId: s.skillId, option: s.event.option, target: tid }; });
    if (blocker || dropped.length) conflicts.push({ eventKey: key, label: blocker?.event.label || sourcesFor(ordered[0]!)[0]!.event.label, taken: takenOption, dropped });
  }
  const untargeted = (key: string) => {
    const offers = blockers.filter((b) => b.event.key === key).map((b) => ({ skillId: b.skillId, optionIndex: b.event.optionIndex, event: b.event }));
    return priority === null || !offers.length ? null : chooseOption(offers, rank, defaultOption(offers[0]!.event)).option;
  };
  const throughTaken = (s: SkillSource): SkillSource => {
    if (!isEventSource(s) || !s.chain?.exits) return s;
    const exits = s.chain.exits.map((exit) => ({ ...exit, option: taken.get(exit.eventKey) ?? untargeted(exit.eventKey) ?? exit.option }));
    if (exits.every((exit, i) => exit.option === s.chain!.exits![i]!.option)) return s;
    const chain = { ...s.chain, exits }, pFire = chainReach(chain);
    return s.roll ? { ...s, chain, pObtain: pFire * rollChance(s.roll, (r) => r.skillId === s.skillId), roll: { ...s.roll, pFire } } : { ...s, chain };
  };
  const out = new Map<number, SkillSource[]>();
  for (const [tid, sources] of map) out.set(tid, sources.filter((s) => !isEventSource(s) || taken.get(s.event.key) === s.event.optionIndex).map(throughTaken));
  return { map: out, conflicts };
}

/** Chance of owning the skill at run end in each form; only the highest form counts. */
export interface Ownership { pGold: number; pCircle: number; pWhite: number; pAny: number }
/** Only families with a released ◎ member can upgrade without a separate hint. */
export function purchasedOwnership(target: Target, hints: Ownership): Ownership {
  if (!target.circle || target.circle.unreleasedEn) return { ...hints };
  return { ...hints, pCircle: hints.pCircle + hints.pWhite, pWhite: 0 };
}
interface Mass { any: number; goldOrCircle: number; gold: number }
const massOf = (s: SkillSource, p: number): Mass => ({ any: p, goldOrCircle: s.gold || s.circle ? p : 0, gold: s.gold ? p : 0 });

/** Reach chances of chain stages in order, made non-increasing: a later stage cannot be reached more often than an earlier one. */
export function nestedReaches(reaches: number[]): number[] {
  const nested: number[] = [];
  reaches.forEach((p, i) => nested.push(Math.min(Math.max(0, Math.min(1, p)), i ? nested[i - 1]! : 1)));
  return nested;
}

/** One way a chain plays out: its chance and the rolls of the stages it reached, each narrowed to the outcome it took. */
export interface ChainPath { p: number; rolls: EventRoll[] }
/**
 * The ways one chain plays out, from the rolls of its taken options; the chances add up to 1. Without ending outcomes a
 * run reaches each stage at its nested `pReach`. An outcome marked in `ends` stops the chain there, and an earlier stage
 * without rolls lets it go on at its taken option's share in `exits`. Several rolls at one stage are options left unpruned:
 * they yield independently and go on at the `exits` share.
 */
export function chainPaths(events: { chain: ChainRef; roll: EventRoll }[]): ChainPath[] {
  const byStage = new Map<number, { pReach: number; rolls: EventRoll[] }>();
  const exitShare = new Map<number, number>();
  for (const { chain, roll } of events) {
    const stage = byStage.get(chain.stage);
    if (stage) stage.rolls.push(roll); else byStage.set(chain.stage, { pReach: chain.pReach, rolls: [roll] });
    for (const exit of chain.exits ?? []) if (!exitShare.has(exit.stage)) exitShare.set(exit.stage, exit.continues[exit.option] ?? 1);
  }
  const stages = [...byStage].sort((a, b) => a[0] - b[0]);
  const reach = nestedReaches(stages.map(([, stage]) => stage.pReach));
  /** Continuing past the stages strictly between two that have rolls. */
  const between = (from: number, to: number) => { let c = 1; for (let k = from + 1; k < to; k++) c *= exitShare.get(k) ?? 1; return c; };
  const paths: ChainPath[] = [];
  // `carry` is the chance of having continued through every earlier stage, so stage i is reached at reach[i] * carry.
  const visit = (i: number, carry: number, rolls: EventRoll[]) => {
    const [stage, { rolls: here }] = stages[i]!;
    const branches: { share: number; continues: number; rolls: EventRoll[] }[] = [];
    const only = here.length === 1 ? here[0]! : null;
    if (only?.ends && only.ends.some(Boolean) && !only.ends.every(Boolean)) {
      only.outcomes.forEach((outcome, o) => branches.push({ share: 1 / only.outcomes.length, continues: only.ends![o] ? 0 : 1,
        rolls: [...rolls, { pFire: only.pFire, outcomes: [outcome], ends: [only.ends![o]!] }] }));
    } else branches.push({ share: 1, continues: only ? (only.ends?.every(Boolean) ? 0 : 1) : exitShare.get(stage) ?? 1, rolls: [...rolls, ...here] });
    for (const branch of branches) {
      const reached = reach[i]! * carry * branch.share;
      const onward = i + 1 < stages.length ? carry * branch.share * branch.continues * between(stage, stages[i + 1]![0]) : 0;
      paths.push({ p: reached - (onward ? reach[i + 1]! * onward : 0), rolls: branch.rolls });
      if (onward) visit(i + 1, onward, branch.rolls);
    }
  };
  const first = stages.length ? between(0, stages[0]![0]) : 0;
  paths.push({ p: 1 - (stages.length ? reach[0]! * first : 0), rolls: [] });
  if (first) visit(0, first, []);
  return paths;
}

/**
 * A skill offered by several chain stages counts once per run. Callers prune each event to its taken option first
 * (`pruneConflicts`); options left unpruned combine as independent groups.
 */
export function combineSources(sources: SkillSource[]): Ownership {
  const groups = new Map<string, Mass>();
  const chains = new Map<string, { chain: ChainRef; roll: EventRoll }[]>();
  let n = 0;
  for (const s of sources) if (!isEventSource(s)) groups.set(`plain:${n++}`, massOf(s, s.pObtain));
  const masses = new Map<EventRoll, Mass>();
  const massOfRoll = (roll: EventRoll): Mass => {
    let q = masses.get(roll);
    if (!q) masses.set(roll, q = { any: rollChance(roll, () => true), goldOrCircle: rollChance(roll, (s) => s.gold || s.circle), gold: rollChance(roll, (s) => s.gold) });
    return q;
  };
  for (const { event, chain, roll } of resolveEventSources(sources.filter(isEventSource))) {
    if (chain) chains.set(chain.key, [...(chains.get(chain.key) ?? []), { chain, roll }]);
    else { const q = massOfRoll(roll); groups.set(`${event.key}#${event.optionIndex}`, { any: roll.pFire * q.any, goldOrCircle: roll.pFire * q.goldOrCircle, gold: roll.pFire * q.gold }); }
  }
  for (const [key, events] of chains) {
    const total: Mass = { any: 0, goldOrCircle: 0, gold: 0 };
    for (const { p, rolls } of chainPaths(events)) {
      const miss = { any: 1, goldOrCircle: 1, gold: 1 };
      for (const roll of rolls) { const q = massOfRoll(roll); miss.any *= 1 - q.any; miss.goldOrCircle *= 1 - q.goldOrCircle; miss.gold *= 1 - q.gold; }
      total.any += p * (1 - miss.any); total.goldOrCircle += p * (1 - miss.goldOrCircle); total.gold += p * (1 - miss.gold);
    }
    groups.set(`chain:${key}`, total);
  }
  let noAny = 1, noGoldOrCircle = 1, noGold = 1;
  for (const g of groups.values()) { noAny *= 1 - g.any; noGoldOrCircle *= 1 - g.goldOrCircle; noGold *= 1 - g.gold; }
  const pAny = 1 - noAny, pGold = 1 - noGold, pGoldOrCircle = 1 - noGoldOrCircle;
  return { pGold, pCircle: Math.max(0, pGoldOrCircle - pGold), pWhite: Math.max(0, pAny - pGoldOrCircle), pAny };
}

/** Each lineage occurrence multiplies the chance by `lineageSparkMultiplier`. */
export function sparkChance(own: { pGold: number; pCircle?: number; pWhite: number }, settings: Settings, lineageN = 0): number {
  const mult = Math.pow(settings.lineageSparkMultiplier, Math.max(0, lineageN));
  return Math.min(1, (own.pGold * settings.goldSparkRate + (own.pCircle ?? 0) * settings.circleSparkRate + own.pWhite * settings.whiteSparkRate) * mult);
}
