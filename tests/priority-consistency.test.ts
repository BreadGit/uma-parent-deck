// The panel's claims about each skill must match what the estimate credits for the same list, and the confirmation each
// action it offers would show must list exactly what applying it changes. Random event setups, fixed seed: a saved run holds targeted skills,
// required or preferred at mixed priorities down to the floor, some with a gold and a white form, and added extras. Every
// entry is offered by its events on one option, and pruneConflicts, given every entry as a family and the listed skills
// as the priority, is the ground truth for which options the run takes. Some setups make the first events stages of a
// card's chain, whose options other than the first may end it, and some targets come from chain events on every option;
// the chain reach that pruneConflicts gives each source decides whether it still yields, and how often. Each action is
// checked by making its edit to the saved run, arranging the list that run leads to the way the page does, and reading
// its label and dialog text against the two lists, the saved targets and extras, and the sources each list credits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionId, arrangePriorities, CONTESTED_REQUIRED_MAX, derivePriority, editedInput, listOrders, panelActions, type ArrangeOptions, type ListInput, type PriorityList } from '../src/model/run.ts';
import { actionSkills, editEffects, gainsOwnSkill, sideEffects } from '../src/model/edit-effects.ts';
import { chainReach, pruneConflicts, type ChainExit, type ChainRef, type EventSource, type SkillSource } from '../src/model/sparks.ts';
import { DEFAULT_SETTINGS } from '../src/settings.ts';
import type { WishlistEntry, WishlistEvent } from '../src/model/deck.ts';
import type { WhiteTarget } from '../src/model/goal-input.ts';
import { actionLabel, confirmText, entryName, panelNames, type TextContext } from '../src/ui/priority-text.ts';
import { sourceChance } from '../src/ui/source-text.ts';
import { checkSeen, type PageView } from './dialog-reader.ts';

function random(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A skill of the setup: its family, and its events as a choice entry, with chain events on every option for a family's first form. */
interface Form { skillId: number; family: number; events: WishlistEvent[]; reached: WishlistEvent[]; weight: number }
interface Case { forms: Form[]; run: ListInput; max: number; options: Map<string, number> }
/** A family's id is its first form's skill id, as a targeted skill's id is its family's, and it is named after it. */
const familyName = (id: number) => `s${id}`;
const skillName = (id: number) => `s${id}`;

function makeCase(rand: () => number): Case {
  const int = (n: number) => Math.floor(rand() * n);
  const events = Array.from({ length: 1 + int(rand() < 0.3 ? 8 : 5) }, (_, i) => ({ key: `e${i}`, options: 2 + int(3), defaultIndex: rand() < 0.2 ? 1 : 0, chain: undefined as ChainRef | undefined }));
  // An unsteered run goes on through every chain: no card's first option ends its chain (see data.test.ts).
  const chain = (key: string, stages: typeof events) => {
    const exits: ChainExit[] = [];
    stages.forEach((ev, i) => {
      ev.defaultIndex = 0;
      ev.chain = { key, stage: i + 1, pReach: 1, ...(exits.length ? { exits: [...exits] } : {}) };
      const continues = Array.from({ length: ev.options }, (_, o) => o === 0 ? (rand() < 0.2 ? 0.5 : 1) : [0, 0, 0.5, 1][int(4)]!);
      if (continues.some((c) => c < 1)) exits.push({ stage: i + 1, eventKey: ev.key, continues, option: 0 });
    });
  };
  const first = rand() < 0.5 ? 2 + int(Math.max(0, events.length - 1)) : 0, second = first && rand() < 0.4 ? int(events.length - first + 1) : 0;
  chain('a', events.slice(0, first));
  if (second >= 2) chain('b', events.slice(first, first + second));
  const ref = (e: typeof events[number], optionIndex: number): WishlistEvent => ({ key: e.key, label: e.key, option: `option ${optionIndex + 1}`, optionIndex, ...(e.defaultIndex ? { defaultIndex: e.defaultIndex } : {}), ...(e.chain ? { chain: e.chain } : {}) });
  const reachable = events.filter((e) => e.chain?.exits);
  const picked = (not: readonly WishlistEvent[] = []) => [...new Set(Array.from({ length: 1 + int(2) }, () => int(events.length)))].map((i) => events[i]!).filter((e) => !not.some((r) => r.key === e.key));
  const families = 2 + int(rand() < 0.2 ? 14 : 8);
  const forms: Form[] = [];
  for (let f = 1; f <= families; f++) {
    const reached = reachable.length && rand() < 0.3 ? [ref(reachable[int(reachable.length)]!, 0)] : [];
    forms.push({ skillId: f * 10 + 1, family: f * 10 + 1, events: reached.length && rand() < 0.5 ? [] : picked(reached).map((e) => ref(e, int(e.options))), reached, weight: 1 + int(4) });
    if (rand() < 0.3) forms.push({ skillId: f * 10 + 2, family: f * 10 + 1, events: picked().map((e) => ref(e, int(e.options))), reached: [], weight: 1 + int(4) });
  }
  const targets: WhiteTarget[] = [...Array(families).keys()].map((i) => i * 10 + 11).filter(() => rand() < 0.6).sort(() => rand() - 0.5)
    .map((id) => ({ id, role: rand() < 0.3 ? 'required' : 'preferred', stars: 2, priority: [0, 0, 0, 1, 2][int(5)]! }));
  const extras = forms.filter((f) => !targets.some((t) => t.id === f.family));
  const addedExtras = extras.filter(() => rand() < 0.5).map((f) => f.skillId).sort(() => rand() - 0.5);
  return { forms, run: { targets, addedExtras }, max: 2 + int(9), options: new Map(events.map((e) => [e.key, e.options])) };
}

/** The entries the page builds for saved targets `targets`: each targeted family's forms in Parent goal's order, then every other skill as an extra. */
function candidates(c: Case, targets: readonly WhiteTarget[]): WishlistEntry[] {
  const entry = (f: Form, t: WhiteTarget | undefined): WishlistEntry => ({ key: f.skillId, skillId: f.skillId, name: skillName(f.skillId), form: f.skillId % 10 === 2 ? familyName(f.family) : null, gated: !!f.events.length,
    isTarget: !!t, role: t?.role ?? 'extra', targetId: t ? f.family : null, reason: '', weight: f.weight, owner: '', events: f.events,
    ...(t && f.reached.length ? { reached: f.reached } : {}), ...(t && f.skillId % 2 ? { hints: true as const } : {}) });
  return [...targets.flatMap((t) => c.forms.filter((f) => f.family === t.id && (f.events.length || f.reached.length)).map((f) => entry(f, t))),
    ...c.forms.filter((f) => f.events.length && !targets.some((t) => t.id === f.family)).map((f) => entry(f, undefined))];
}
/**
 * The list a saved run leads to, as the page arranges it: the stand-in for the parent goal chance keeps, among the orders
 * of competing required targets, the one whose list of targeted skills gets more required targets an event, then more
 * preferred weight. Like the page, it leaves that comparison out unless `exact` asks for it.
 */
function listFor(c: Case, run: ListInput, withExtras: boolean): { list: PriorityList; contested: number } {
  const { orders, contested } = listOrders(candidates(c, run.targets), run.targets);
  const score = (order: WishlistEntry[]) => {
    const list = arrangePriorities(order, [], c.max, false), gets = (w: WishlistEntry) => (list.got.get(w.key)?.length ?? 0) > 0;
    const weight = (role: string) => run.targets.filter((t) => t.role === role && list.entries.size && [...list.entries.values()].some((w) => w.targetId === t.id && gets(w)))
      .reduce((s, t) => s + (role === 'required' ? 1 : 2 ** -t.priority), 0);
    return [weight('required'), weight('preferred')];
  };
  const scores = orders.map(score);
  const best = scores.reduce((b, s, i) => s[0]! > scores[b]![0]! || (s[0] === scores[b]![0] && s[1]! > scores[b]![1]!) ? i : b, 0);
  const options: ArrangeOptions = { decided: orders.length > 1 ? contested : [], familyOf: (skillId) => c.forms.find((f) => f.skillId === skillId)?.family ?? null };
  const list = arrangePriorities(orders[best]!, run.addedExtras, c.max, withExtras, options);
  if (contested.length > CONTESTED_REQUIRED_MAX) list.goalOrderKept = true;
  return { list, contested: contested.length };
}

interface Credit { events: Map<string, number> }
/** The events each entry is credited with when `list` is entered, and the share of runs that reach each. */
function credited(c: Case, list: PriorityList): Map<number, Credit> {
  return new Map([...prunedFor(c, list)].map(([key, sources]) => [key, { events: new Map(sources.map((s) => [(s as EventSource).event.key, s.pObtain / CHANCE])) }]));
}
const CHANCE = 0.5;
/**
 * The sources the estimate credits each entry when `list` is entered, by its own rule: each source at its event's chance
 * times the share of runs that reach it, and none when none do.
 */
function prunedFor(c: Case, list: PriorityList): Map<number, SkillSource[]> {
  // The chain events that give an entry on every option are probed under a family nobody lists, so they steer nothing.
  const PROBE = 100000, entries = [...list.entries.values()];
  const source = (skillId: number, e: WishlistEvent, isChoice = true): EventSource => ({ kind: 'chain', skillId, gold: false, circle: false, pObtain: CHANCE, isChoice, detail: '', event: e, ...(e.chain ? { chain: structuredClone(e.chain) } : {}) });
  const map = new Map(entries.map((w) => [w.key, w.events.map((e) => source(w.skillId, e))]));
  for (const w of entries) if (w.reached) map.set(PROBE + w.key, w.reached.flatMap((e) => Array.from({ length: c.options.get(e.key)! }, (_, o) => source(PROBE + w.skillId, { ...e, optionIndex: o }, false))));
  const kept = pruneConflicts(map, derivePriority(list.listed), [], DEFAULT_SETTINGS, []).map;
  const yields = (key: number, skillId: number) => (kept.get(key) ?? []).flatMap((s): SkillSource[] => { const e = s as EventSource, reach = e.chain ? chainReach(e.chain) : 1; return reach > 0 ? [{ ...e, skillId, pObtain: CHANCE * reach }] : []; });
  return new Map(entries.map((w) => [w.key, [...yields(w.key, w.skillId), ...yields(PROBE + w.key, w.skillId)]]));
}

const describe = (c: Case, list: PriorityList) => JSON.stringify({ max: c.max, run: c.run,
  chain: [...new Map(c.forms.flatMap((f) => [...f.events, ...f.reached]).flatMap((e) => (e.chain?.exits ?? []).map((x) => [x.eventKey, x.continues.join('/')] as const)))],
  forms: c.forms.map((f) => [f.skillId, f.events.map((e) => `${e.key}@${e.optionIndex}${e.defaultIndex ? `/d${e.defaultIndex}` : ''}`), ...(f.reached.length ? [`reached ${f.reached.map((e) => e.key).join(',')}`] : [])]),
  listed: list.listed.map((w) => w.key), overflow: list.overflow.map((w) => w.key), unlisted: list.unlisted.map((u) => `${u.entry.key}:${u.reason}`), extras: list.extras.map((x) => `${x.entry.key}:${x.status.kind}`) });

const EPSILON = 1e-9;

test('across random saved runs, what the panel says each skill gets matches what the estimate credits, and the dialog of every action lists exactly what applying it changes', () => {
  const rand = random(20261206);
  const seen = { add: 0, remove: 0, swap: 0, goal: 0, family: 0, contested: 0, floor: 0, order: 0, direct: 0, dialog: 0 };
  for (let n = 0; n < 4000; n++) {
    const c = makeCase(rand);
    const { list } = listFor(c, c.run, true)!;
    const got = credited(c, list);
    const where = () => `case ${n}: ${describe(c, list)}`;
    assert.ok(list.listed.length <= c.max, `the list fits the game's limit; ${where()}`);
    // What the panel says each entry gets, and how often, is what the estimate credits.
    for (const w of list.entries.values()) {
      const panel = new Map((list.got.get(w.key) ?? []).map((g) => [g.event.key, g.reach])), truth = got.get(w.key)!.events;
      assert.deepEqual([...panel.keys()].sort(), [...truth.keys()].sort(), `${w.key} gets the events the estimate credits; ${where()}`);
      for (const [e, reach] of panel) assert.ok(Math.abs(reach - truth.get(e)!) < EPSILON, `${w.key} reaches ${e} as often as the estimate says; ${where()}`);
    }
    const gets = (key: number) => got.get(key)!.events.size > 0;
    for (const w of list.listed) assert.ok(gets(w.key), `listed ${w.key} gets one of its events; ${where()}`);
    for (const u of list.unlisted) {
      if (u.reason === 'first' || u.reason === 'along') assert.ok(gets(u.entry.key), `${u.entry.key} (${u.reason}) gets an event without a listing; ${where()}`);
      if (u.reason === 'lost') {
        assert.ok(!u.entry.events.some((e) => got.get(u.entry.key)!.events.has(e.key)), `${u.entry.key} (lost) gets none of its choice events; ${where()}`);
        if (u.by !== null) assert.ok(list.entries.has(u.by) && gets(u.by), `${u.entry.key} (lost) names a holder that gets an event; ${where()}`);
      }
    }
    for (const [event, holder] of list.holders) assert.ok(got.get(holder)!.events.has(event), `the holder of ${event} gets it; ${where()}`);
    if (list.extras.some((x) => x.status.kind === 'full')) for (const x of list.extras) if (x.status.kind === 'full') {
      assert.equal(x.status.free, Math.max(0, c.max - list.listed.length), `${x.entry.key} (full) names the room left; ${where()}`);
      assert.ok(list.listed.length + 1 + x.status.lists.length > c.max, `${x.entry.key} (full) and the targeted skills it brings do not fit; ${where()}`);
    }

    for (const u of list.unlisted) {
      const a = u.advice;
      // Only a required target loses to another required target, and no order is offered for them.
      if (a?.kind === 'decided' || a?.kind === 'order' || a?.kind === 'tied') assert.ok(u.entry.role === 'required' && list.entries.get(u.by!)?.role === 'required', `${u.entry.key} (${a.kind}) and its holder are both required; ${where()}`);
    }
    const names: Omit<TextContext['names'], 'entry'> = { skill: skillName, family: familyName, card: String, target: (id) => c.run.targets.find((t) => t.id === id) };
    for (const action of panelActions(list)) {
      const what = `${actionId(action)} (${JSON.stringify(action.edit)})`;
      const next = editedInput(c.run, action.edit);
      const after = listFor(c, next, false).list;
      seen[action.kind]++;
      if (action.kind === 'goal' && c.forms.some((f) => f.family === action.edit.id && f.skillId % 10 === 2)) seen.family++;
      if (listOrders(candidates(c, next.targets), next.targets).orders.length > 1) seen.contested++;
      if (action.kind === 'goal' && action.edit.role === 'preferred' && c.run.targets.find((t) => t.id === action.edit.before)?.priority === 0) seen.floor++;
      if (action.kind === 'goal' && action.edit.role === 'required' && after.goalOrderKept && !list.goalOrderKept) seen.order++;
      if (action.edit.kind === 'extras') assert.deepEqual(next.targets, c.run.targets, `${what} leaves Parent goal alone; ${where()}`);
      else assert.deepEqual(next.addedExtras, c.run.addedExtras, `${what} leaves the extras alone; ${where()}`);
      if (action.kind === 'swap' || action.kind === 'add') assert.ok(after.listed.some((w) => w.key === action.key) || action.kind === 'swap' && action.edit.add === undefined
        && credited(c, after).get(action.key)!.events.size > 0, `${what} lists the extra, or gets it without a listing when it adds nothing; ${where()}`);
      const was = prunedFor(c, list), is = prunedFor(c, after);
      const family = action.kind === 'goal' ? c.forms.filter((f) => f.family === action.edit.id).map((f) => f.skillId) : [];
      const effects = editEffects({ saved: c.run, list, sources: was, deck: [], chance: null }, { saved: next, list: after, sources: is, deck: [], chance: null }, action, { chance: String, source: sourceChance }, family);
      const gains = gainsOwnSkill(effects, action, list, after, family), asks = sideEffects(effects, action, list, after, family).length > 0 || !gains && action.kind !== 'remove';
      const before = { list, names: panelNames(list, names), grandmasters: true }, both = { list, names: panelNames({ ...list, entries: new Map([...after.entries, ...list.entries]) }, names), namesAfter: panelNames({ ...after, entries: new Map([...list.entries, ...after.entries]) }, names), grandmasters: true };
      const view = (l: PriorityList, run: ListInput, sources: Map<number, SkillSource[]>): PageView => {
        const bySkill = new Map<string, Map<string, number>>();
        for (const list of sources.values()) for (const src of list) {
          const places = bySkill.get(skillName(src.skillId)) ?? new Map<string, number>(), place = `${(src as EventSource).event.label}, option ${(src as EventSource).event.optionIndex + 1}`;
          places.set(place, (places.get(place) ?? 0) + src.pObtain);
          bySkill.set(skillName(src.skillId), places);
        }
        return { list: l.listed.map(entryName), extras: run.addedExtras.map((key) => (l === after ? both.namesAfter : both.names).entry(key)), deck: null, chance: null, orderKept: !!l.goalOrderKept, sources: bySkill,
          targets: run.targets.map((t) => ({ name: both.names.family(t.id), role: t.role, stars: t.stars, priority: t.priority })) };
      };
      const own = action.kind === 'goal' ? c.forms.filter((f) => f.family === action.edit.id).map((f) => skillName(f.skillId))
        : [skillName(action.key), ...(action.kind === 'swap' ? [skillName(action.other)] : [])];
      const dialog = asks ? confirmText(both, action, effects, { own: actionSkills(action, list, after, family), forms: [], gains, relabeled: false, search: false }) : null;
      seen[checkSeen({ label: actionLabel(before, action), dialog, own }, view(list, c.run, was), view(after, next, is), `${what} in case ${n}: ${describe(c, list)}`)]++;
    }
  }
  for (const [kind, count] of Object.entries(seen)) assert.ok(count > 20, `the setups exercise ${kind} (${count})`);
});
