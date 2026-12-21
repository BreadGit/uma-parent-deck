import { isPlainObject, type CountBranches, type EventCondition, type RaceRef } from '../src/types.ts';
import { OUR_GRAND_CONCERT, SLOTS_PER_YEAR } from '../src/model/rules.ts';
import { raceWinKey } from '../src/model/races.ts';

// Global's event rewards match JP's between its second and third anniversaries
// (docs/umamusume/refs/global-content-period.md). Later snapshots describe the older rewards still applicable to Global.
const PERIODS = ['pre_2021_12_27', 'pre_first_anni', 'pre_nar', 'pre_2nd_anni', 'pre_3rd_anni', 'pre_2024_wedding', 'pre_tracen_ken'];
const GLOBAL_INDEX = PERIODS.indexOf('pre_3rd_anni');

/** Source-backed release canaries make the assumed Global period an explicit update boundary. */
export function validateGlobalPeriod(scenarios: { id: number; start_en?: number }[], skills: { id: number; unreleased?: string[] }[]): void {
  const concert = scenarios.find((scenario) => scenario.id === OUR_GRAND_CONCERT);
  const masters = scenarios.find((scenario) => scenario.id === 5);
  const larc = scenarios.find((scenario) => scenario.id === 6);
  const straightCourse = skills.find((skill) => skill.id === 202992);
  if (!concert?.start_en || !masters?.start_en || !larc || larc.start_en || !straightCourse?.unreleased?.includes('en')) {
    throw new Error('Global content-period canary changed. Review event history selection against the updated scenario/skill releases before importing. An importer change reaches the live site only with a new release (docs/deployment.md).');
  }
}

function periodIndex(period: unknown): number {
  const index = PERIODS.indexOf(String(period));
  if (index < 0) throw new Error(`Unknown event history period ${String(period)}; select its Global applicability before importing.`);
  return index;
}

/** Select the earliest still-applicable historical snapshot, rather than current Japanese rewards. */
export function eventOnGlobal<T extends Record<string, unknown>>(event: T): Omit<T, 'history'> | null {
  if (event.did_not_exist && periodIndex(event.did_not_exist) >= GLOBAL_INDEX) return null;
  const history = event.history ?? [];
  if (!Array.isArray(history)) throw new Error('Event history must be an array.');
  for (const entry of history) if (!isPlainObject(entry) || typeof entry.period !== 'string' || !isPlainObject(entry.data)) throw new Error('Event history entry must contain a period and event data.');
  const applicable = history.filter((entry) => periodIndex(entry.period) >= GLOBAL_INDEX)
    .sort((a, b) => periodIndex(a.period) - periodIndex(b.period));
  return applicable[0]?.data ?? event;
}

export function staticEventOnGlobal(entry: unknown[]): unknown[] {
  const histories = entry.slice(3).filter((tag): tag is [number, [string, unknown[]][]] => Array.isArray(tag) && tag[0] === 9);
  const applicable = histories.flatMap((tag) => tag[1]).filter(([period]) => periodIndex(period) >= GLOBAL_INDEX)
    .sort(([a], [b]) => periodIndex(a) - periodIndex(b));
  return applicable[0]?.[1] ?? entry;
}

/** Reward markers that separate an event option's alternative outcomes. */
export const isOutcomeBreak = (reward: { t: string }) => reward.t === 'di' || reward.t === 'di_s';

export function normalizeReward(reward: unknown): { t: string; v?: unknown; d?: unknown; r?: boolean } {
  if (!isPlainObject(reward)) throw new Error('Event reward must be an object.');
  if (typeof reward.t !== 'string' || Object.keys(reward).some((key) => !['t', 'v', 'd', 'r'].includes(key))) throw new Error('Event reward has an unsupported structure.');
  if (reward.r != null && typeof reward.r !== 'boolean') throw new Error('Event reward r flag must be boolean.');
  const skillId = (value: unknown) => {
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric <= 0) throw new Error(`Event reward has invalid skill ID ${String(value)}.`);
    return numeric;
  };
  let data = reward.d;
  if (reward.t === 'sk') data = skillId(data);
  if (reward.t === 'sr') {
    if (!Array.isArray(data)) throw new Error('Random skill reward must contain an array.');
    data = data.map((entry) => {
      if (!isPlainObject(entry)) throw new Error('Random skill reward entry must be an object.');
      return { ...entry, d: skillId(entry.d) };
    });
  }
  return { t: reward.t, ...(reward.v != null ? { v: reward.v } : {}), ...(data != null ? { d: data } : {}), ...(reward.r != null ? { r: reward.r } : {}) };
}

/** Static event reward IDs start this far above their index in the reward dictionary. */
export const REWARD_ID_OFFSET = 36;
/** Missing references are data errors. */
export function decodeRewards(dictionary: unknown[], rewardId: number): ReturnType<typeof normalizeReward>[] {
  const reward = dictionary[rewardId - REWARD_ID_OFFSET];
  if (!Number.isInteger(rewardId) || !Array.isArray(reward) || reward.length > 4) {
    throw new Error(`Event reward ${rewardId} has no valid dictionary entry at index ${rewardId - REWARD_ID_OFFSET}.`);
  }
  const [t, v, d, flag] = reward;
  if (t == null && v == null && d == null && Array.isArray(flag)) return flag.map(normalizeReward);
  return [normalizeReward({ t, ...(v != null ? { v } : {}), ...(d != null ? { d } : {}), ...(flag != null ? { r: flag } : {}) })];
}

/** A character page's shared event groups in import order. `race` holds the events that play after a race; each outfit's own events are under `version`. */
export const CHAR_PAGE_GROUPS = ['nochoice', 'wchoice', 'outings', 'race'] as const;

/** GameTora's grade code of a G1 race, the only grade on the tool's calendar. */
export const G1_GRADE = 100;

/** Sets of races behind GameTora's crown shorthands, by Global race name and career year. */
const CROWNS: Record<string, [string, number][]> = {
  triple_crown: [['Satsuki Sho', 2], ['Tokyo Yushun (Japanese Derby)', 2], ['Kikuka Sho', 2]],
  triple_tiara: [['Oka Sho', 2], ['Japanese Oaks', 2], ['Shuka Sho', 2]],
  spring_triple_crown: [['Osaka Hai', 3], ['Tenno Sho (Spring)', 3], ['Takarazuka Kinen', 3]],
  autumn_triple_crown_senior: [['Tenno Sho (Autumn)', 3], ['Japan Cup', 3], ['Arima Kinen', 3]],
};

/**
 * What a condition's race references resolve against: raw race instances, calendar G1 race ids by name, the trainee's
 * goal races as race win keys, and every G1 running she can win, on the calendar or among her goals.
 */
export interface ConditionRaces { instances: Map<number, Record<string, any>>; raceIdByName: Map<string, number>; goalRaces: Set<string>; g1Runnings: RaceRef[] }

/** Each calendar G1 running and each G1 goal of the trainee, once per race and career year. */
export function g1Runnings(calendar: { raceId: number; year: number }[], goals: { slot: number; races: { raceId: number; grade: number }[] }[]): RaceRef[] {
  const goalRaces = goals.flatMap((g) => g.races.filter((r) => r.grade === G1_GRADE).map((r) => ({ raceId: r.raceId, year: Math.floor(g.slot / SLOTS_PER_YEAR) + 1 })));
  const runnings = [...calendar.map((r) => ({ raceId: r.raceId, year: r.year })), ...goalRaces];
  return [...new Map(runnings.map((r) => [raceWinKey(r.raceId, r.year), r])).values()];
}

/** Race win keys of a trainee's goals, for one year and for any year. */
export function goalRaceKeys(goals: { slot: number; races: { raceId: number }[] }[]): Set<string> {
  return new Set(goals.flatMap((g) => g.races.flatMap((r) => [raceWinKey(r.raceId, Math.floor(g.slot / SLOTS_PER_YEAR) + 1), raceWinKey(r.raceId)])));
}

/**
 * A page condition -> a form the model can evaluate against the agenda. Race references are instance ids with an
 * optional "|year"; they become { raceId, year? } via the raw races table. Anything else is kept verbatim as
 * { type: 'unknown', raw } so the model can apply its fallback rate.
 */
export function normalizeCondition(cond: unknown[], races: ConditionRaces): EventCondition {
  // Only the trainee's goal races and calendar G1s can be on the agenda; a condition naming another race stays unknown.
  // A G1 held at another venue runs as the calendar race of its name unless it is the trainee's goal.
  const ref = (v: unknown): RaceRef | null => {
    const [id, y] = String(v).split('|');
    const race = races.instances.get(Number(id));
    if (!race) return null;
    const year = y ? Number(y) : undefined;
    const at = (raceId: number): RaceRef => year != null ? { raceId, year } : { raceId };
    if (races.goalRaces.has(raceWinKey(race.race_id, year))) return at(race.race_id);
    const calendarId = race.grade === G1_GRADE ? races.raceIdByName.get(race.name_en) : undefined;
    return calendarId == null ? null : at(calendarId);
  };
  const refs = (list: unknown[]) => { const out = list.map(ref); return out.every((r) => r !== null) ? out as RaceRef[] : null; };
  const unknown: EventCondition = { type: 'unknown', raw: cond };
  const [type, ...args] = cond;
  switch (type) {
    case 'win': case 'obj_win': case 'pick_and_win': { const r = ref(args[0]); return r ? { type: 'win', races: [r] } : unknown; }
    // The model has only win chances, so a finish in a range that includes first place is scored as a win.
    case 'race_place': case 'obj_race_place': {
      const r = Array.isArray(args[1]) && args[1][0] === 1 ? ref(args[0]) : null;
      return r ? { type: 'win', races: [r] } : unknown;
    }
    case 'participate': case 'obj_participate': { const r = ref(args[0]); return r ? { type: 'participate', race: r } : unknown; }
    case 'do_not_participate': { const r = ref(args[0]); return r ? { type: 'do_not_participate', race: r } : unknown; }
    case 'win_or': { const r = refs(args); return r ? { type: 'win_any', races: r } : unknown; }
    case 'win_all': { const r = refs((args[0] ?? []) as unknown[]); return r ? { type: 'win_all', races: r } : unknown; }
    // n = 0 counts wins for the event's branches, which the model cannot tell apart.
    case 'win_n_of': { const n = Number(args[0]), r = n >= 1 ? refs((args[1] ?? []) as unknown[]) : null; return r ? { type: 'win_n_of', n, races: r } : unknown; }
    case 'gn_race_w': { const n = Number(args[1]); return args[0] === G1_GRADE && n >= 1 && n <= races.g1Runnings.length ? { type: 'win_n_of', n, races: races.g1Runnings } : unknown; }
    case 'date': case 'date_range': return { type: 'date' }; // a timing condition: always satisfiable
    case 'between_dates': return args[2] == null || (Array.isArray(args[2]) && args[2].at(-1) === '0+') ? { type: 'date' } : unknown;
    default: {
      const crown = CROWNS[String(type)];
      if (crown) {
        const set = crown.flatMap(([name, year]): RaceRef[] => { const raceId = races.raceIdByName.get(name); return raceId == null ? [] : [{ raceId, year }]; });
        if (set.length === crown.length) return { type: 'win_all', races: set };
      }
      return unknown;
    }
  }
}

type PageReward = { t: string; d?: unknown };

/** Page conditions that normalizeCondition scores as a win of their race. */
const scoredAsWin = (c: unknown[]) => ['win', 'obj_win', 'pick_and_win'].includes(String(c[0]))
  || (['race_place', 'obj_race_place'].includes(String(c[0])) && Array.isArray(c[2]) && c[2][0] === 1);
/** Page conditions whose first argument is the race the event follows. */
const RACE_CONDITIONS = new Set(['beat_rival', 'lose_to_rival', 'rival_wins', 'rival_draw', 'participate', 'obj_participate', 'race_place', 'obj_race_place']);

/** The count a branch condition needs when it is an event condition with the same or a higher final count, else null. */
function gateCount(condition: unknown[], gate: unknown[]): number | null {
  const [need, have] = [condition.at(-1), gate.at(-1)];
  return condition.length === gate.length && typeof need === 'number' && typeof have === 'number' && have >= need
    && JSON.stringify(condition.slice(0, -1)) === JSON.stringify(gate.slice(0, -1)) ? have : null;
}
const coversGate = (condition: unknown[], gate: unknown[]) => JSON.stringify(condition) === JSON.stringify(gate) || gateCount(condition, gate) !== null;

/** An event option's rewards split at `nl` into branches. */
function optionBranches(choice: { r?: PageReward[] }): PageReward[][] {
  const branches: PageReward[][] = [[]];
  for (const r of choice.r ?? []) if (r.t === 'nl') branches.push([]); else branches.at(-1)!.push(r);
  return branches;
}
const branchSkills = (branch: PageReward[]) =>
  branch.flatMap((r) => r.t === 'sk' ? [Number(r.d)] : r.t === 'sr' && Array.isArray(r.d) ? r.d.map((x: { d: unknown }) => Number(x.d)) : []);
/** A branch's conditions: `sc` carries one, `result_*` a race result. */
const branchGates = (branch: PageReward[]) => branch.filter((r) => r.t === 'sc' || r.t.startsWith('result_')).map((r) => r.t === 'sc' ? r.d : [r.t]);

/**
 * When an event's branches need rising counts of one of its own conditions (Oath: 7 G1 wins, and 9 for a second skill),
 * the range of counts its one count-dependent skill needs. A branch applies from its count up to the next branch's,
 * whether or not it gives a skill, and an option without count branches gives its skills at every count. Undefined when
 * no skill depends on a count. The model draws each skill on its own, so more than one count-dependent skill, a random
 * skill or alternative outcomes beside count branches, a raised count beside other conditions, a gap in a skill's
 * counts, or options that disagree stop the import.
 */
export function countBranchSkills(event: { n?: unknown; c?: { r?: PageReward[] }[] }, conditions: unknown[][]): CountBranches | undefined {
  const fail = (why: string) => { throw new Error(`event ${String(event.n)}: ${why}; decide how to score it before importing`); };
  const options = (event.c ?? []).map((choice) => optionBranches(choice).map((branch) => {
    const gates = branchGates(branch);
    const counts = gates.flatMap((gate) => !Array.isArray(gate) ? [] : conditions.flatMap((c, i) => {
      const n = gateCount(c, gate);
      return n === null ? [] : [{ i, n, raised: n > Number(c.at(-1)) }];
    }));
    return { skills: branchSkills(branch), gates, counts, drawn: branch.some((r) => r.t === 'sr' || isOutcomeBreak(r)) };
  }));
  const raised = options.flat().flatMap((b) => b.counts.filter((c) => c.raised));
  if (!raised.length) return undefined;
  const condition = raised[0]!.i, own = Number(conditions[condition]!.at(-1));
  const ranges = new Map<number, { min: number; max?: number }>();
  const put = (id: number, range: { min: number; max?: number }) => {
    const seen = ranges.get(id);
    if (seen && (seen.min !== range.min || seen.max !== range.max)) fail(`skill ${id} needs different counts in different options`);
    ranges.set(id, range);
  };
  for (const branches of options) {
    const used = branches.filter((b) => b.skills.length || b.gates.length);
    if (!used.some((b) => b.counts.some((c) => c.raised))) { for (const id of used.flatMap((b) => b.skills)) put(id, { min: own }); continue; }
    if (branches.some((b) => b.drawn)) fail('an option with count branches has a random skill or alternative outcomes');
    if (used.some((b) => b.gates.length !== 1 || b.counts.length !== 1 || b.counts[0]!.i !== condition)) fail('a raised count sits beside other conditions');
    const counts = [...new Set(used.map((b) => b.counts[0]!.n))].sort((a, b) => a - b);
    for (const id of new Set(used.flatMap((b) => b.skills))) {
      const given = counts.map((n) => used.some((b) => b.counts[0]!.n === n && b.skills.includes(id)));
      const first = given.indexOf(true), last = given.lastIndexOf(true);
      if (given.slice(first, last + 1).includes(false)) fail(`skill ${id} is given for counts with a gap between them`);
      put(id, { min: counts[first]!, ...(last < counts.length - 1 ? { max: counts[last + 1]! - 1 } : {}) });
    }
  }
  const limited = [...ranges].filter(([, r]) => r.min > own || r.max !== undefined);
  if (limited.length > 1) fail('more than one skill depends on the count');
  return limited.length ? { condition, skills: Object.fromEntries(limited) } : undefined;
}

/**
 * The conditions under which a page event gives its skills, beyond the event's own `conditions`. An option's rewards
 * split at `nl` into branches; markers in a branch say when it applies: `sc` carries a condition, `result_*` a race
 * result, and `pl` the finishing places. A first-place branch needs a win of the race the event follows, unless the
 * event's conditions are already scored as one. A branch condition the event already has adds nothing, and one that
 * raises the count of an event condition (9 G1 wins where the event needs 7) is scored per skill by countBranchSkills.
 * Skill branches that still need different things, a later place, or a first place with no race named stop the import.
 */
export function skillBranchConditions(event: { n?: unknown; c?: { r?: PageReward[] }[] }, conditions: unknown[][]): unknown[][] {
  const fail = (why: string) => { throw new Error(`event ${String(event.n)}: ${why}; decide how to score it before importing`); };
  let found: unknown[][] | null = null;
  for (const choice of event.c ?? []) {
    for (const branch of optionBranches(choice)) {
      if (!branchSkills(branch).length) continue;
      const places = branch.find((r) => r.t === 'pl');
      if (places && JSON.stringify(places.d) !== '[1]') fail(`skill reward on the ${JSON.stringify(places.d)} place branch`);
      const gates = branchGates(branch);
      if (!gates.every(Array.isArray)) fail('a branch condition is not a list');
      const open = (gates as unknown[][]).filter((gate) => !conditions.some((c) => coversGate(c, gate)));
      if (places && !conditions.some(scoredAsWin)) {
        const race = conditions.find((c) => RACE_CONDITIONS.has(String(c[0])))?.[1];
        if (race == null) fail('first-place skill reward with no race named');
        open.push(['win', race]);
      }
      if (found && JSON.stringify(found) !== JSON.stringify(open)) fail('skill branches have different conditions');
      found = open;
    }
  }
  return found ?? [];
}
