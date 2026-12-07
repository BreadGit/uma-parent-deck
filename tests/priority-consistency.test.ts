// The panel's claims about each skill must match what the estimate credits for the same list. Random event setups,
// fixed seed: every entry is offered by its events on one option, and pruneConflicts, given every entry as a family and
// the listed skills as the priority, is the ground truth for which options the run takes. Some setups make the first
// events stages of a card's chain, whose options other than the first may end it, and some targets come from chain
// events on every option; the chain reach that pruneConflicts gives each source decides whether it still yields. Each
// action the panel offers is replayed: a swap, an add and a reorder in Parent goal must do what the panel says and no more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrangePriorities, derivePriority, type Advice, type PriorityList } from '../src/model/run.ts';
import { chainReach, pruneConflicts, type ChainExit, type ChainRef, type EventSource } from '../src/model/sparks.ts';
import { DEFAULT_SETTINGS } from '../src/settings.ts';
import type { WishlistEntry, WishlistEvent } from '../src/model/deck.ts';

function random(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

interface Case { ordered: WishlistEntry[]; added: number[]; max: number; options: Map<string, number> }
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
  const entry = (key: number, isTarget: boolean): WishlistEntry => {
    const picked = [...new Set(Array.from({ length: 1 + int(2) }, () => int(events.length)))].map((i) => events[i]!);
    const reached = isTarget && reachable.length && rand() < 0.3 ? [reachable[int(reachable.length)]!].map((e) => ref(e, 0)) : [];
    return { key, skillId: key, name: `s${key}`, form: null, gated: true, isTarget, role: isTarget ? 'preferred' : 'extra', targetId: isTarget ? key : null, reason: '', weight: 1, owner: '',
      events: isTarget && reached.length && rand() < 0.5 ? [] : picked.map((e) => ref(e, int(e.options))), ...(reached.length ? { reached } : {}) };
  };
  const targets = Array.from({ length: 1 + int(rand() < 0.2 ? 13 : 6) }, (_, i) => entry(i + 1, true));
  const extras = Array.from({ length: int(6) }, (_, i) => entry(i + 101, false));
  const added = extras.filter(() => rand() < 0.5).map((w) => w.key).sort(() => rand() - 0.5);
  return { ordered: [...targets, ...extras], added, max: 2 + int(9), options: new Map(events.map((e) => [e.key, e.options])) };
}

/**
 * The events each entry is credited with when `list` is entered, by the estimate's own rule: its own options, then the
 * chain events that give it on every option. Those are probed under a family nobody lists, so they steer nothing.
 */
function credited(c: Case, list: PriorityList): Map<number, { events: Set<string>; reached: Set<string> }> {
  const PROBE = 1000;
  const source = (skillId: number, e: WishlistEvent, isChoice = true): EventSource => ({ kind: 'chain', skillId, gold: false, circle: false, pObtain: 0.5, isChoice, detail: '', event: e, ...(e.chain ? { chain: e.chain } : {}) });
  const map = new Map(c.ordered.map((w) => [w.key, w.events.map((e) => source(w.skillId, e))]));
  for (const w of c.ordered) if (w.reached) map.set(PROBE + w.key, w.reached.flatMap((e) => Array.from({ length: c.options.get(e.key)! }, (_, o) => source(PROBE + w.skillId, { ...e, optionIndex: o }, false))));
  const kept = pruneConflicts(map, derivePriority(list.listed), [], DEFAULT_SETTINGS, []).map;
  const yields = (key: number) => new Set((kept.get(key) ?? []).filter((s) => !(s as EventSource).chain || chainReach((s as EventSource).chain!) > 0).map((s) => (s as EventSource).event.key));
  return new Map(c.ordered.map((w) => [w.key, { events: yields(w.key), reached: yields(PROBE + w.key) }]));
}

const describe = (c: Case, list: PriorityList) => JSON.stringify({ max: c.max, added: c.added,
  chain: [...new Map(c.ordered.flatMap((w) => [...w.events, ...(w.reached ?? [])]).flatMap((e) => (e.chain?.exits ?? []).map((x) => [x.eventKey, x.continues.join('/')] as const)))],
  entries: c.ordered.map((w) => [w.key, w.events.map((e) => `${e.key}@${e.optionIndex}${e.defaultIndex ? `/d${e.defaultIndex}` : ''}`), ...(w.reached ? [`reached ${w.reached.map((e) => e.key).join(',')}`] : [])]),
  listed: list.listed.map((w) => w.key), overflow: list.overflow.map((w) => w.key), unlisted: list.unlisted.map((u) => `${u.entry.key}:${u.reason}`), extras: list.extras.map((x) => `${x.entry.key}:${x.status.kind}`) });

test('across random event setups, what the panel says each skill gets matches what the estimate credits', () => {
  const rand = random(20261104);
  for (let n = 0; n < 10000; n++) {
    const c = makeCase(rand);
    const list = arrangePriorities(c.ordered, c.added, c.max);
    const got = credited(c, list);
    // A skill gets its own options' events; one with none gets the chain events that give it on every option.
    const gets = (key: number) => { const g = got.get(key)!; return g.events.size > 0 || (!list.entries.get(key)!.events.length && g.reached.size > 0); };
    const getsAny = (key: number) => got.get(key)!.events.size > 0 || got.get(key)!.reached.size > 0;
    const where = () => `case ${n}: ${describe(c, list)}`;
    assert.ok(list.listed.length <= c.max, `the list fits the game's limit; ${where()}`);
    for (const w of list.listed) assert.ok(gets(w.key), `listed ${w.key} gets one of its events; ${where()}`);
    const named = (key: number | null) => key === null || list.entries.has(key);
    const all = (g: { events: Set<string>; reached: Set<string> }) => new Set([...g.events, ...g.reached]);
    /** Raising `w` above the targeted skills the advice names gets it what the advice says, at the cost it says. */
    const checkAdvice = (w: WishlistEntry, advice: Advice | undefined) => {
      if (advice?.kind !== 'raise') return;
      const self: WishlistEntry = w.isTarget ? w : { ...w, isTarget: true, role: 'preferred', targetId: w.key };
      const rest = c.ordered.filter((o) => o !== w), first = Math.min(...advice.above.map((k) => rest.findIndex((o) => o.key === k)));
      const order = [...rest.slice(0, first), self, ...rest.slice(first)], raised = arrangePriorities(order, c.added, c.max, false);
      const gotRaised = credited({ ...c, ordered: order }, raised);
      if (advice.then === 'listed') assert.ok(raised.listed.some((l) => l.key === w.key), `raising ${w.key} lists it; ${where()}`);
      if (advice.then === 'default') assert.ok(!raised.listed.some((l) => l.key === w.key) && all(gotRaised.get(w.key)!).size > 0, `raising ${w.key} gets it an event without a listing; ${where()}`);
      if (advice.then === 'full') assert.ok(raised.overflow.some((l) => l.key === w.key), `raising ${w.key} needs room past the limit; ${where()}`);
      const losing = [...got].filter(([key, g]) => key < 100 && key !== w.key && [...all(g)].some((e) => !all(gotRaised.get(key)!).has(e))).map(([key]) => key);
      assert.deepEqual([advice.costs, advice.partly], [losing.filter((k) => !all(gotRaised.get(k)!).size), losing.filter((k) => all(gotRaised.get(k)!).size)], `raising ${w.key} costs what it says; ${where()}`);
    };
    for (const u of list.unlisted) {
      if (u.reason === 'first' || u.reason === 'along') assert.ok(gets(u.entry.key), `${u.entry.key} (${u.reason}) gets an event without a listing; ${where()}`);
      if (u.reason === 'lost') {
        const g = got.get(u.entry.key)!;
        assert.ok(!gets(u.entry.key), `${u.entry.key} (lost) gets none of its events; ${where()}`);
        const missed = [...u.entry.events.filter((e) => !g.events.has(e.key)), ...(u.entry.reached ?? []).filter((e) => !g.reached.has(e.key))];
        assert.deepEqual(u.lost!.map((e) => e.event.key), missed.map((e) => e.key), `${u.entry.key} (lost) names the events it loses; ${where()}`);
        for (const l of u.lost!) if (l.by !== null) assert.ok(named(l.by) && getsAny(l.by), `${u.entry.key} (lost) blames ${l.event.key} on a skill that gets an event; ${where()}`);
        assert.equal(u.still?.length ?? 0, g.reached.size, `${u.entry.key} (lost) names the chain events it still gets; ${where()}`);
        checkAdvice(u.entry, u.advice);
      }
      if (u.reason === 'lost' || u.reason === 'along') assert.ok(u.by !== null && named(u.by) && getsAny(u.by), `${u.entry.key} (${u.reason}) names a holder that gets the event; ${where()}`);
      const by = u.by === null ? undefined : list.entries.get(u.by);
      if (u.reason === 'lost' && by?.isTarget) assert.ok(c.ordered.indexOf(by) < c.ordered.indexOf(u.entry), `${u.entry.key} (lost) names a higher targeted skill; ${where()}`);
      if (u.reason === 'hints') assert.ok(!u.entry.reached?.length || getsAny(u.entry.key), `${u.entry.key} (hints) still gets a chain event; ${where()}`);
    }
    for (const [event, holder] of list.holders) assert.ok(got.get(holder)!.events.has(event), `the holder of ${event} gets it; ${where()}`);
    for (const x of list.extras) {
      if (x.status.kind === 'anyway') assert.ok(gets(x.entry.key), `extra ${x.entry.key} (anyway) gets an event without a listing; ${where()}`);
      if (x.status.kind === 'blocked' || x.status.kind === 'swap') assert.ok(!gets(x.entry.key), `extra ${x.entry.key} (${x.status.kind}) gets none of its events; ${where()}`);
      if (x.status.kind === 'blocked') checkAdvice(x.entry, x.status.advice);
      if (x.status.kind === 'swap') {
        const { with: listedWith, added, removes, taken, givesUp } = x.status, key = x.entry.key;
        const swapped = arrangePriorities(c.ordered, added, c.max), gotSwap = credited(c, swapped);
        assert.deepEqual(swapped.listed.filter((w) => w.key !== key && !list.listed.includes(w)).map((w) => w.key), x.status.joins, `the swap lists what it says besides ${key}; ${where()}`);
        assert.ok(gotSwap.get(key)!.events.size > 0, `swapping ${key} in for ${listedWith} gets it an event, listed or by default; ${where()}`);
        assert.deepEqual(new Set([...c.added.filter((k) => k !== listedWith && k !== key && !added.includes(k))]), new Set(removes), `the swap removes what it says; ${where()}`);
        for (const [other, g] of got) {
          if (other === key || other === listedWith || removes.includes(other)) continue;
          const after = all(gotSwap.get(other)!), listedExtra = list.listed.some((w) => w.key === other && !w.isTarget);
          if (other < 100 || listedExtra) for (const e of all(g)) assert.ok(after.has(e), `swapping ${key} in for ${listedWith} keeps ${other}'s event ${e}; ${where()}`);
          else assert.equal(all(g).size > 0 && !after.size, givesUp.includes(other), `swapping ${key} in for ${listedWith} gives up ${other} only as it says; ${where()}`);
          if (listedExtra) assert.ok(swapped.listed.some((w) => w.key === other), `swapping ${key} in for ${listedWith} keeps listed extra ${other}; ${where()}`);
        }
        // Each extra the swap removes would take the event back, so that the incoming skill gets none, or is listed now and would not be.
        const base = c.added.flatMap((k) => k === listedWith ? [key] : k === key ? [] : [k]);
        for (const r of removes) {
          const kept = arrangePriorities(c.ordered, base.filter((k) => added.includes(k) || k === r), c.max);
          if (taken.includes(r)) assert.ok(list.listed.some((w) => w.key === r) && !kept.listed.some((w) => w.key === r), `the swap removes ${r} because ${key} takes an event from it; ${where()}`);
          else assert.equal(credited(c, kept).get(key)!.events.size, 0, `the swap removes ${r} only because it would take ${key}'s event back; ${where()}`);
        }
      }
      if (x.status.kind === 'full') assert.ok(list.listed.length + 1 + x.status.lists.length > c.max, `${x.entry.key} (full) and the targeted skills it brings do not fit; ${where()}`);
      if (x.status.kind !== 'add') continue;
      const after = arrangePriorities(c.ordered, [...c.added, x.entry.key], c.max);
      const gotAfter = credited(c, after);
      assert.ok(after.listed.some((w) => w.key === x.entry.key) && gotAfter.get(x.entry.key)!.events.size > 0, `adding ${x.entry.key} lists it and it gets an event; ${where()}`);
      for (const key of x.status.lists) assert.ok(after.listed.some((w) => w.key === key), `adding ${x.entry.key} lists ${key} as it said; ${where()}`);
      for (const [key, g] of got) if (key < 100 && (g.events.size || g.reached.size) && !gotAfter.get(key)!.events.size && !gotAfter.get(key)!.reached.size) assert.fail(`adding ${x.entry.key} takes every event of targeted skill ${key}; ${where()}`);
      for (const w of list.listed) if (!w.isTarget && !gotAfter.get(w.key)!.events.size) assert.fail(`adding ${x.entry.key} takes every event of listed extra ${w.key}; ${where()}`);
      const named = new Set(x.status.steers.flatMap((s) => [...s.lost, ...s.cuts.flatMap((cut) => cut.lost)]));
      for (const [key, g] of got) if (key !== x.entry.key && all(g).size && !all(gotAfter.get(key)!).size) assert.ok(named.has(key), `adding ${x.entry.key} gives up ${key} only as it says; ${where()}`);
    }
  }
});
