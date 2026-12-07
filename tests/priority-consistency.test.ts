// The panel's claims about each skill must match what the estimate credits for the same list, and each action it offers
// must do what its text says, no more and no less. Random event setups, fixed seed: a saved run holds targeted skills,
// required or preferred at mixed priorities down to the floor, some with a gold and a white form, and added extras. Every
// entry is offered by its events on one option, and pruneConflicts, given every entry as a family and the listed skills
// as the priority, is the ground truth for which options the run takes. Some setups make the first events stages of a
// card's chain, whose options other than the first may end it, and some targets come from chain events on every option;
// the chain reach that pruneConflicts gives each source decides whether it still yields, and how often. Each action is
// checked by making its edit to the saved run, arranging the list that run leads to the way the page does, and comparing
// the two lists' credited sources with what the action's text names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrangePriorities, CONTESTED_REQUIRED_MAX, derivePriority, editedInput, listOrders, type Action, type ArrangeOptions, type ListInput, type PriorityList } from '../src/model/run.ts';
import { chainReach, pruneConflicts, type ChainExit, type ChainRef, type EventSource } from '../src/model/sparks.ts';
import { DEFAULT_SETTINGS } from '../src/settings.ts';
import type { WishlistEntry, WishlistEvent } from '../src/model/deck.ts';
import type { WhiteTarget } from '../src/model/goal-input.ts';
import { actionText, type Names } from '../src/ui/priority-text.ts';

function random(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A skill of the setup: its family, and its events as a choice entry, with chain events on every option for a family's first form. */
interface Form { skillId: number; family: number; events: WishlistEvent[]; reached: WishlistEvent[]; weight: number }
interface Case { forms: Form[]; run: ListInput; max: number; options: Map<string, number> }
const familyName = (id: number) => `f${id}`;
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
  const ref = (e: typeof events[number], optionIndex: number): WishlistEvent => ({ key: e.key, label: e.key, option: '', optionIndex, ...(e.defaultIndex ? { defaultIndex: e.defaultIndex } : {}), ...(e.chain ? { chain: e.chain } : {}) });
  const reachable = events.filter((e) => e.chain?.exits);
  const picked = (not: readonly WishlistEvent[] = []) => [...new Set(Array.from({ length: 1 + int(2) }, () => int(events.length)))].map((i) => events[i]!).filter((e) => !not.some((r) => r.key === e.key));
  const families = 2 + int(rand() < 0.2 ? 14 : 8);
  const forms: Form[] = [];
  for (let f = 1; f <= families; f++) {
    const reached = reachable.length && rand() < 0.3 ? [ref(reachable[int(reachable.length)]!, 0)] : [];
    forms.push({ skillId: f * 10 + 1, family: f, events: reached.length && rand() < 0.5 ? [] : picked(reached).map((e) => ref(e, int(e.options))), reached, weight: 1 + int(4) });
    if (rand() < 0.3) forms.push({ skillId: f * 10 + 2, family: f, events: picked().map((e) => ref(e, int(e.options))), reached: [], weight: 1 + int(4) });
  }
  const targets: WhiteTarget[] = [...Array(families).keys()].map((i) => i + 1).filter(() => rand() < 0.6).sort(() => rand() - 0.5)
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
function listFor(c: Case, run: ListInput, withExtras: boolean, exact = true): { list: PriorityList; contested: number } | null {
  const { orders, contested } = listOrders(candidates(c, run.targets), run.targets);
  const score = (order: WishlistEntry[]) => {
    const list = arrangePriorities(order, [], c.max, false), gets = (w: WishlistEntry) => (list.got.get(w.key)?.length ?? 0) > 0;
    const weight = (role: string) => run.targets.filter((t) => t.role === role && list.entries.size && [...list.entries.values()].some((w) => w.targetId === t.id && gets(w)))
      .reduce((s, t) => s + (role === 'required' ? 1 : 2 ** -t.priority), 0);
    return [weight('required'), weight('preferred')];
  };
  if (orders.length > 1 && !exact) return null;
  const scores = orders.map(score);
  const best = scores.reduce((b, s, i) => s[0]! > scores[b]![0]! || (s[0] === scores[b]![0] && s[1]! > scores[b]![1]!) ? i : b, 0);
  const options: ArrangeOptions = { decided: orders.length > 1 ? contested : [], input: run, familyOf: (skillId) => c.forms.find((f) => f.skillId === skillId)?.family ?? null,
    replan: (next, exact) => listFor(c, next, false, exact) };
  return { list: arrangePriorities(orders[best]!, run.addedExtras, c.max, withExtras, options), contested: contested.length };
}

interface Credit { events: Map<string, number> }
/**
 * The events each entry is credited with when `list` is entered, by the estimate's own rule, and how often each is reached:
 * its own options, then the chain events that give it on every option. Those are probed under a family nobody lists, so
 * they steer nothing.
 */
function credited(c: Case, list: PriorityList): Map<number, Credit> {
  const PROBE = 100000, entries = [...list.entries.values()];
  const source = (skillId: number, e: WishlistEvent, isChoice = true): EventSource => ({ kind: 'chain', skillId, gold: false, circle: false, pObtain: 0.5, isChoice, detail: '', event: e, ...(e.chain ? { chain: structuredClone(e.chain) } : {}) });
  const map = new Map(entries.map((w) => [w.key, w.events.map((e) => source(w.skillId, e))]));
  for (const w of entries) if (w.reached) map.set(PROBE + w.key, w.reached.flatMap((e) => Array.from({ length: c.options.get(e.key)! }, (_, o) => source(PROBE + w.skillId, { ...e, optionIndex: o }, false))));
  const kept = pruneConflicts(map, derivePriority(list.listed), [], DEFAULT_SETTINGS, []).map;
  const yields = (key: number) => new Map((kept.get(key) ?? []).flatMap((s) => { const e = s as EventSource, reach = e.chain ? chainReach(e.chain) : 1; return reach > 0 ? [[e.event.key, reach] as const] : []; }));
  return new Map(entries.map((w) => [w.key, { events: new Map([...yields(w.key), ...yields(PROBE + w.key)]) }]));
}

const describe = (c: Case, list: PriorityList) => JSON.stringify({ max: c.max, run: c.run,
  chain: [...new Map(c.forms.flatMap((f) => [...f.events, ...f.reached]).flatMap((e) => (e.chain?.exits ?? []).map((x) => [x.eventKey, x.continues.join('/')] as const)))],
  forms: c.forms.map((f) => [f.skillId, f.events.map((e) => `${e.key}@${e.optionIndex}${e.defaultIndex ? `/d${e.defaultIndex}` : ''}`), ...(f.reached.length ? [`reached ${f.reached.map((e) => e.key).join(',')}`] : [])]),
  listed: list.listed.map((w) => w.key), overflow: list.overflow.map((w) => w.key), unlisted: list.unlisted.map((u) => `${u.entry.key}:${u.reason}`), extras: list.extras.map((x) => `${x.entry.key}:${x.status.kind}`) });

const EPSILON = 1e-9;
const NAME = /\b[sf]\d+\b/g;

/** The list an action's text says it leads to, from its lead sentence and its lines on entries listed or leaving the list. */
function claimedList(before: string[], text: string): string[] {
  const out = new Set(before), names = (t: string) => t.split(/, and | and |, /);
  for (const line of text.split('\n')) {
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^Replaces (.+) with (.+?) in the list(?: and removes (.+))?\.$/))) { out.delete(m[1]!); out.add(m[2]!); if (m[3]) names(m[3]).forEach((n) => out.delete(n)); }
    else if ((m = line.match(/^Adds (.+?) to the list(?: and removes (.+))?\.$/))) { out.add(m[1]!); if (m[2]) names(m[2]).forEach((n) => out.delete(n)); }
    else if ((m = line.match(/^Removes (.+) from the list\.$/))) names(m[1]!).forEach((n) => out.delete(n));
    else if ((m = line.match(/^(?:Also lists|Lists) (.+)\.$/))) names(m[1]!).forEach((n) => out.add(n));
    else if ((m = line.match(/^(.+) leaves? the list\.$/))) names(m[1]!).forEach((n) => out.delete(n));
  }
  return [...out].sort();
}

test('across random saved runs, what the panel says each skill gets matches what the estimate credits, and every action does exactly what its text says', () => {
  const rand = random(20261206);
  const seen = { add: 0, swap: 0, raise: 0, required: 0, comparison: 0, family: 0, contested: 0, floor: 0 };
  for (let n = 0; n < 4000; n++) {
    const c = makeCase(rand);
    const { list } = listFor(c, c.run, true)!;
    const got = credited(c, list);
    const where = () => `case ${n}: ${describe(c, list)}`;
    const keys = (ws: readonly WishlistEntry[]) => ws.map((w) => w.key).sort((a, b) => a - b);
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

    const actions: { subject: WishlistEntry; action: Action; kind: keyof typeof seen; then?: string; rival?: number; order?: boolean }[] = [];
    for (const x of list.extras) {
      if (x.status.kind === 'add' || x.status.kind === 'swap') actions.push({ subject: x.entry, action: x.status.action, kind: x.status.kind });
      if (x.status.kind === 'blocked') {
        const a = x.status.advice;
        if (a?.kind === 'raise') actions.push({ subject: x.entry, action: a.action, kind: 'raise', then: a.then });
        if (a?.kind === 'required' && a.action) actions.push({ subject: x.entry, action: a.action, kind: 'required', rival: a.by, order: !!a.order });
      }
    }
    for (const u of list.unlisted) {
      const a = u.advice;
      if (a?.kind === 'raise') actions.push({ subject: u.entry, action: a.action, kind: 'raise', then: a.then });
      if (a?.kind === 'required' && a.action) actions.push({ subject: u.entry, action: a.action, kind: 'required', rival: a.by, order: !!a.order });
      // Only a required target loses to another required target, and no order is offered for them.
      if (a?.kind === 'decided' || a?.kind === 'order') assert.ok(u.entry.role === 'required' && list.entries.get(u.by!)?.role === 'required', `${u.entry.key} (${a.kind}) and its holder are both required; ${where()}`);
    }
    for (const { subject, action, kind, then, rival, order } of actions) {
      const what = `${kind} of ${subject.key} (${JSON.stringify(action.edit)})`;
      const next = editedInput(c.run, action.edit);
      const after = listFor(c, next, false)!.list, gotAfter = credited(c, after);
      seen[kind]++;
      const edited = action.edit;
      if (edited.kind === 'target' && c.forms.some((f) => f.family === edited.id && f.skillId % 10 === 2)) seen.family++;
      if (listOrders(candidates(c, next.targets), next.targets).orders.length > 1) seen.contested++;
      if (action.edit.kind === 'target' && action.edit.role === 'preferred' && c.run.targets.find((t) => t.id === (action.edit as { before?: number }).before)?.priority === 0) seen.floor++;
      const listedAfter = after.listed.some((w) => w.key === subject.key), getsAfter = (gotAfter.get(subject.key)?.events.size ?? 0) > 0;
      // The stated outcome.
      if (kind === 'add') assert.ok(listedAfter, `${what} lists it; ${where()}`);
      if (kind === 'swap') assert.ok(action.edit.kind === 'extras' && (action.edit.add !== undefined ? listedAfter : getsAfter && !listedAfter), `${what} lists it, or gets it without a listing when it adds nothing; ${where()}`);
      if (kind === 'raise' && then === 'listed') assert.ok(listedAfter, `${what} lists it; ${where()}`);
      if (kind === 'raise' && then === 'default') assert.ok(getsAfter && !listedAfter, `${what} gets it an event without a listing; ${where()}`);
      if (kind === 'raise' && then === 'full') assert.ok(after.overflow.some((w) => w.key === subject.key), `${what} needs room past the limit; ${where()}`);
      if (kind === 'required') {
        const edit = action.edit;
        assert.ok(edit.kind === 'target' && next.targets.find((t) => t.id === edit.id)?.role === 'required', `${what} makes it required; ${where()}`);
        if (action.change) assert.ok(getsAfter, `${what} gets it its event; ${where()}`);
        else { seen.comparison++; assert.equal(listFor(c, next, false, false), null, `${what} leaves the outcome to the goal chance comparison only when there is one; ${where()}`); }
        if (order) assert.ok(listOrders(candidates(c, next.targets), next.targets).contested.length > CONTESTED_REQUIRED_MAX, `${what} says the goal's order is kept only when too many compete; ${where()}`);
      }
      if (action.edit.kind === 'extras') assert.deepEqual(next.targets, c.run.targets, `${what} leaves Parent goal alone; ${where()}`);
      else assert.deepEqual(next.addedExtras, c.run.addedExtras, `${what} leaves the extras alone; ${where()}`);
      const change = action.change;
      if (!change) continue;
      // The stated changes are the actual difference between the two lists, nothing missing and nothing extra.
      const before = new Set(list.listed.map((w) => w.key)), now = new Set(after.listed.map((w) => w.key));
      assert.deepEqual(keys(change.listed), [...now].filter((k) => !before.has(k)).sort((a, b) => a - b), `${what} names what it lists; ${where()}`);
      assert.deepEqual(keys(change.unlisted), [...before].filter((k) => !now.has(k)).sort((a, b) => a - b), `${what} names what leaves the list; ${where()}`);
      const truth = new Map<number, { lost: string[]; gained: string[]; less: string[]; more: string[] }>();
      for (const key of new Set([...got.keys(), ...gotAfter.keys()])) {
        const was = got.get(key)?.events ?? new Map<string, number>(), is = gotAfter.get(key)?.events ?? new Map<string, number>();
        const d = { lost: [...was.keys()].filter((e) => !is.has(e)), gained: [...is.keys()].filter((e) => !was.has(e)),
          less: [...is].filter(([e, r]) => was.has(e) && r < was.get(e)! - EPSILON).map(([e]) => e), more: [...is].filter(([e, r]) => was.has(e) && r > was.get(e)! + EPSILON).map(([e]) => e) };
        if (d.lost.length || d.gained.length || d.less.length || d.more.length) truth.set(key, d);
      }
      const stated = new Map(change.sources.map((s) => [s.entry.key, { lost: s.lost.map((e) => e.key), gained: s.gained.map((e) => e.key), less: s.less.map((g) => g.event.key), more: s.more.map((g) => g.event.key) }]));
      const sorted = (m: typeof truth) => [...m].sort(([a], [b]) => a - b).map(([k, d]) => [k, d.lost.sort(), d.gained.sort(), d.less.sort(), d.more.sort()]);
      assert.deepEqual(sorted(stated), sorted(truth), `${what} names every source it changes, and only those; ${where()}`);
      // The text names every one of those changes, and no other skill.
      const labelOf = (w: WishlistEntry) => w.form ? `${skillName(w.key)} (for ${w.form})` : skillName(w.key);
      const names: Names = { entry: (k) => { const w = list.entries.get(k) ?? after.entries.get(k); return w ? labelOf(w) : skillName(k); }, skill: skillName, family: familyName, target: (id) => c.run.targets.find((t) => t.id === id) };
      const text = actionText(action, subject, names, { ...(rival !== undefined ? { rival: skillName(rival) } : {}), order });
      const lines = text.split('\n');
      for (const [key, d] of truth) {
        const w = after.entries.get(key) ?? list.entries.get(key)!, label = w.form ? `${skillName(key)} (for ${w.form})` : skillName(key);
        const line = lines.find((l) => l.startsWith(`${label}: `));
        assert.ok(line, `${what}'s text has a line for ${key}; ${where()}\n${text}`);
        for (const e of [...d.lost, ...d.gained, ...d.less, ...d.more]) assert.match(line, new RegExp(`\\b${e}\\b`), `${what}'s text names ${e} for ${key}; ${where()}\n${text}`);
        if (d.lost.length) assert.match(line, /loses/, `${what}'s text says ${key} loses an event; ${where()}\n${text}`);
      }
      assert.deepEqual(claimedList(list.listed.map(labelOf), text), after.listed.map(labelOf).sort(), `${what}'s text describes the list it leads to; ${where()}\n${text}`);
      const edit = action.edit, named = (w: WishlistEntry) => [skillName(w.key), ...(w.form ? [w.form] : [])];
      const mentioned = new Set([...named(subject), ...[...change.listed, ...change.unlisted, ...change.removed, ...change.sources.map((x) => x.entry)].flatMap(named),
        ...(edit.kind === 'extras' ? [...edit.remove, ...(edit.add === undefined ? [] : [edit.add])].map(skillName) : [familyName(edit.id), ...(edit.before === undefined ? [] : [familyName(edit.before)])]),
        ...(rival !== undefined ? named(list.entries.get(rival)!) : [])]);
      for (const name of text.match(NAME) ?? []) assert.ok(mentioned.has(name), `${what}'s text names ${name}, which it does not change; ${where()}\n${text}`);
    }
  }
  if (process.env.SHOW_SEEN) console.log(seen);
  for (const [kind, count] of Object.entries(seen)) assert.ok(count > 20, `the setups exercise ${kind} (${count})`);
});
