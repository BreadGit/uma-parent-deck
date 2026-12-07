import type { WhiteTarget } from './goal-input.ts';
import { editedInput, type ListInput, type PanelAction, type PriorityList, type RunInput, type RunPlan } from './run.ts';
import { creditedSources, creditedTargets } from './skill-purchases.ts';
import { isEventSource, type SkillSource } from './sparks.ts';

/**
 * A saved run as an edit's effects compare it: what is saved, the list it leads to, every source the estimate credits,
 * the deck's cards and the parent goal chance, null while the goal inputs are incomplete.
 */
export interface EffectState { saved: ListInput; list: PriorityList; sources: Map<number, SkillSource[]>; deck: readonly number[]; chance: ChanceRange | null }
/** The parent goal chance as the page shows it: `low` to `high`, equal unless pink eligibility is uncertain. */
export interface ChanceRange { low: number; high: number }
/** A source the estimate credits: its skill, and the event and option it comes from, or for any other source its description. */
export interface SourceRef { skillId: number; event?: { key: string; label: string; optionIndex: number }; kind: SkillSource['kind']; detail: string }
/**
 * One thing an edit changes: a change to Parent goal's targets, to the deck's cards, to the parent goal chance, to the
 * list, to the extras the user added that the list leaves out, or to a source's chance, which is 0 before a source is
 * gained or after it is lost. `above` is the target a moved or added target now comes just before, or null at the end.
 */
export type Effect =
  | { kind: 'target-added'; id: number; role: WhiteTarget['role']; stars: number; priority: number; above: number | null }
  | { kind: 'target-role'; id: number; to: WhiteTarget['role']; stars: number }
  | { kind: 'target-moved'; id: number; above: number | null }
  | { kind: 'target-priority'; id: number; from: number; to: number }
  | { kind: 'deck'; added: number[]; removed: number[] }
  | { kind: 'goal-chance'; before: ChanceRange; after: ChanceRange }
  | { kind: 'extra-dropped'; key: number }
  | { kind: 'extra-waiting'; key: number }
  | { kind: 'listed'; key: number }
  | { kind: 'unlisted'; key: number }
  | { kind: 'list-order'; keys: number[] }
  | { kind: 'goal-order-kept' }
  | { kind: 'source'; source: SourceRef; before: number; after: number };
export type SourceEffect = Extract<Effect, { kind: 'source' }>;

const CHANCE_EPSILON = 1e-9;
/** The sources the estimate credits in two plans, each over the skills either can credit. */
export function estimateSources(before: RunPlan, after: RunPlan): [Map<number, SkillSource[]>, Map<number, SkillSource[]>] {
  const deck = (p: RunPlan) => p.deckResult.deck.map((e) => ({ card: e.card, lb: e.lb }));
  const all = [...creditedTargets(deck(before), before.ctx), ...creditedTargets(deck(after), after.ctx)];
  return [creditedSources(deck(before), before.ctx, all), creditedSources(deck(after), after.ctx, all)];
}
const refOf = (s: SkillSource): SourceRef => ({ skillId: s.skillId, kind: s.kind, detail: s.detail,
  ...(isEventSource(s) ? { event: { key: s.event.key, label: s.event.label, optionIndex: s.event.optionIndex } } : {}) });
const idOf = (r: SourceRef) => r.event ? `${r.skillId}|${r.event.key}|${r.event.optionIndex}` : `${r.skillId}|${r.kind}|${r.detail}`;
/** Each credited source by identity, with its chance; sources sharing one add up. */
function chances(sources: Map<number, SkillSource[]>) {
  const out = new Map<string, { ref: SourceRef; p: number }>();
  for (const list of sources.values()) for (const s of list) {
    const ref = refOf(s), id = idOf(ref), had = out.get(id);
    out.set(id, { ref, p: (had?.p ?? 0) + s.pObtain });
  }
  return out;
}

/** The skills an action is for, first in its list of effects: the extra it adds, removes or swaps in, then the one it swaps out, or the target family it edits. */
export function actionSkills(action: PanelAction, list: PriorityList): number[] {
  if (action.kind === 'swap') return [list.entries.get(action.key)?.skillId ?? action.key, list.entries.get(action.other)?.skillId ?? action.other];
  if (action.kind === 'goal') {
    const family = [...list.entries.values()].filter((w) => w.isTarget ? w.targetId === action.edit.id : w.key === action.key).map((w) => w.skillId);
    return [...new Set([list.entries.get(action.key)?.skillId ?? action.key, ...family])];
  }
  return [list.entries.get(action.key)?.skillId ?? action.key];
}

/**
 * Everything `action`'s edit changes, from the saved run and its estimate before and after: Parent goal's targets, then
 * the cards that join and leave the deck, then the parent goal chance unless `sameChance` finds the two equal, then the list, the action's own skills first, then entries it lists in their new order and entries leaving it in their old,
 * then whether the order changes, then the added extras it drops or saves unlisted, then the sources. Sources are listed
 * by skill: the action's own skills first, then skills that lose any source, then the rest, each by skill id, and within
 * a skill by event label and option, then kind and description.
 */
export function editEffects(before: EffectState, after: EffectState, action: PanelAction, sameChance = (a: number, b: number) => Math.abs(a - b) <= CHANCE_EPSILON): Effect[] {
  const out: Effect[] = [];
  const was = new Map(before.saved.targets.map((t) => [t.id, t])), ids = after.saved.targets.map((t) => t.id);
  const next = (order: readonly number[], id: number) => { const i = order.indexOf(id); return order[i + 1] ?? null; };
  const wasOrder = before.saved.targets.map((t) => t.id).filter((id) => ids.includes(id));
  for (const t of after.saved.targets) {
    const old = was.get(t.id), above = next(ids, t.id);
    if (!old) { out.push({ kind: 'target-added', id: t.id, role: t.role, stars: t.stars, priority: t.priority, above }); continue; }
    if (old.role !== t.role) out.push({ kind: 'target-role', id: t.id, to: t.role, stars: t.stars });
    if (next(wasOrder, t.id) !== above && t.id === (action.kind === 'goal' ? action.edit.id : null)) out.push({ kind: 'target-moved', id: t.id, above });
    if (old.priority !== t.priority && t.role === 'preferred') out.push({ kind: 'target-priority', id: t.id, from: old.priority, to: t.priority });
  }
  const added = after.deck.filter((id) => !before.deck.includes(id)), removed = before.deck.filter((id) => !after.deck.includes(id));
  if (added.length || removed.length) out.push({ kind: 'deck', added, removed });
  if (before.chance && after.chance && !(sameChance(before.chance.low, after.chance.low) && sameChance(before.chance.high, after.chance.high))) out.push({ kind: 'goal-chance', before: before.chance, after: after.chance });
  const listedBefore = before.list.listed.map((w) => w.key), listedAfter = after.list.listed.map((w) => w.key);
  const own = actionSkills(action, before.list), skillOf = (key: number) => before.list.entries.get(key)?.skillId ?? after.list.entries.get(key)?.skillId ?? key;
  const ownFirst = (es: Extract<Effect, { key: number }>[]) => es.map((e, i) => ({ e, i, o: own.indexOf(skillOf(e.key)) }))
    .sort((x, y) => (x.o < 0 ? own.length : x.o) - (y.o < 0 ? own.length : y.o) || x.i - y.i).map((x) => x.e);
  out.push(...ownFirst([...listedAfter.filter((k) => !listedBefore.includes(k)).map((key) => ({ kind: 'listed' as const, key })),
    ...listedBefore.filter((k) => !listedAfter.includes(k)).map((key) => ({ kind: 'unlisted' as const, key }))]));
  const common = (x: number[], y: number[]) => x.filter((k) => y.includes(k));
  if (common(listedBefore, listedAfter).join() !== common(listedAfter, listedBefore).join()) out.push({ kind: 'list-order', keys: listedAfter });
  for (const key of before.saved.addedExtras) if (!after.saved.addedExtras.includes(key) && !listedBefore.includes(key)) out.push({ kind: 'extra-dropped', key });
  for (const key of after.saved.addedExtras) if (!before.saved.addedExtras.includes(key) && !listedAfter.includes(key)) out.push({ kind: 'extra-waiting', key });
  if (after.list.goalOrderKept && !before.list.goalOrderKept) out.push({ kind: 'goal-order-kept' });

  const a = chances(before.sources), b = chances(after.sources);
  const changed: SourceEffect[] = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const p = a.get(id)?.p ?? 0, q = b.get(id)?.p ?? 0;
    if (Math.abs(p - q) > CHANCE_EPSILON) changed.push({ kind: 'source', source: (b.get(id) ?? a.get(id))!.ref, before: p, after: q });
  }
  const loses = new Set(changed.filter((c) => c.after < c.before).map((c) => c.source.skillId));
  const rank = (skillId: number) => { const i = own.indexOf(skillId); return i >= 0 ? i : own.length + (loses.has(skillId) ? 0 : 1); };
  changed.sort((x, y) => rank(x.source.skillId) - rank(y.source.skillId) || x.source.skillId - y.source.skillId
    || (x.source.event?.label ?? '').localeCompare(y.source.event?.label ?? '') || (x.source.event?.optionIndex ?? -1) - (y.source.event?.optionIndex ?? -1)
    || `${x.source.kind}|${x.source.detail}`.localeCompare(`${y.source.kind}|${y.source.detail}`));
  return [...out, ...changed];
}

/**
 * The effects besides those `action`'s label names. A label names the list entries it adds, removes or swaps, the gain or
 * loss of their own sources, and for a Parent goal edit, the target's role and place and its family's listing and gains.
 */
export function sideEffects(effects: readonly Effect[], action: PanelAction, list: PriorityList): Effect[] {
  const skill = (key: number) => list.entries.get(key)?.skillId ?? key;
  const up = (e: SourceEffect) => e.after > e.before;
  const named = (e: Effect): boolean => {
    switch (action.kind) {
      case 'add': return e.kind === 'listed' && e.key === action.key || e.kind === 'source' && e.source.skillId === skill(action.key) && up(e);
      case 'remove': return e.kind === 'unlisted' && e.key === action.key || e.kind === 'source' && e.source.skillId === skill(action.key) && !up(e);
      case 'swap': return e.kind === 'listed' && e.key === action.key && action.edit.add !== undefined || e.kind === 'unlisted' && e.key === action.other
        || e.kind === 'source' && (e.source.skillId === skill(action.key) && up(e) || e.source.skillId === skill(action.other) && !up(e));
      case 'goal': {
        const family = actionSkills(action, list);
        return (e.kind === 'target-added' || e.kind === 'target-role' || e.kind === 'target-moved') && e.id === action.edit.id
          || e.kind === 'listed' && family.includes(skill(e.key)) || e.kind === 'source' && family.includes(e.source.skillId) && up(e);
      }
    }
  };
  return effects.filter((e) => !named(e));
}

/** Whether the effects give the action's own skill a source or a listing it lacked. */
export const gainsOwnSkill = (effects: readonly Effect[], action: PanelAction, list: PriorityList) => {
  const own = action.kind === 'goal' ? actionSkills(action, list) : [list.entries.get(action.key)?.skillId ?? action.key];
  return effects.some((e) => e.kind === 'source' && own.includes(e.source.skillId) && e.after > e.before || e.kind === 'listed' && own.includes(list.entries.get(e.key)?.skillId ?? e.key));
};

/** A plan's parent goal chance as the page shows it, null while the goal inputs are incomplete. */
export const chanceOf = ({ goalEstimate: { probability: low, upperProbability: high } }: RunPlan): ChanceRange | null => low === null ? null : { low, high: high ?? low };
/** The card ids of a plan's deck, in its order. */
export const deckIds = (plan: RunPlan) => plan.deckResult.deck.map((e) => e.card.id);
/**
 * What `action` would do to saved run `run`, whose plan is `before`, when `replan` gives the plan the page shows for a
 * run: the plan after its edit, everything that changes, the part its label does not name, whether its own skill gains,
 * and whether to ask before applying: when something besides the label changes, or when an add, swap or Parent goal edit
 * gets its own skill nothing. `sameChance` decides when two parent goal chances count as unchanged.
 */
export function actionOutcome(before: RunPlan, run: RunInput, action: PanelAction, replan: (run: RunInput) => RunPlan, sameChance?: (a: number, b: number) => boolean) {
  const saved: ListInput = { targets: run.targets, addedExtras: run.addedExtras }, edited = editedInput(saved, action.edit);
  const after = replan({ ...run, ...edited });
  const [was, is] = estimateSources(before, after);
  const state = (plan: RunPlan, list: ListInput, sources: Map<number, SkillSource[]>): EffectState =>
    ({ saved: list, list: plan.priorities, sources, deck: deckIds(plan), chance: chanceOf(plan) });
  const effects = editEffects(state(before, saved, was), state(after, edited, is), action, sameChance);
  const side = sideEffects(effects, action, before.priorities), gains = gainsOwnSkill(effects, action, before.priorities);
  return { after, edited, effects, side, gains, asks: side.length > 0 || !gains && action.kind !== 'remove' };
}
