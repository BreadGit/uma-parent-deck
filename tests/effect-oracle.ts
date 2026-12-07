// What applying an action changes, worked out apart from src/model/edit-effects.ts, which builds the dialog's list: the
// effects the dialog must list, in its order, and which of them an action's label names.
import type { Effect, SourceRef } from '../src/model/edit-effects.ts';
import type { ListInput, PanelAction, PriorityList } from '../src/model/run.ts';
import { isEventSource, type SkillSource } from '../src/model/sparks.ts';

export interface OracleState { saved: ListInput; list: PriorityList; sources: Iterable<SkillSource[]>; deck: readonly number[]; chance: { low: number; high: number } | null }

function chances(sources: Iterable<SkillSource[]>) {
  const out = new Map<string, { source: SourceRef; p: number }>();
  for (const list of sources) for (const s of list) {
    const source: SourceRef = { skillId: s.skillId, kind: s.kind, detail: s.detail, ...(isEventSource(s) ? { event: { key: s.event.key, label: s.event.label, optionIndex: s.event.optionIndex } } : {}) };
    const key = isEventSource(s) ? `${s.skillId} ${s.event.key} ${s.event.optionIndex}` : `${s.skillId} ${s.kind} ${s.detail}`;
    out.set(key, { source, p: (out.get(key)?.p ?? 0) + s.pObtain });
  }
  return out;
}

export function expectedEffects(before: OracleState, after: OracleState, action: PanelAction): Effect[] {
  const a = chances(before.sources), b = chances(after.sources);
  const sources = [...new Set([...a.keys(), ...b.keys()])].flatMap((key) => {
    const p = a.get(key)?.p ?? 0, q = b.get(key)?.p ?? 0;
    return Math.abs(p - q) > 1e-9 ? [{ kind: 'source' as const, source: (b.get(key) ?? a.get(key))!.source, before: p, after: q }] : [];
  });
  const skillOf = (key: number) => before.list.entries.get(key)?.skillId ?? after.list.entries.get(key)?.skillId ?? key;
  const own = action.kind === 'swap' ? [skillOf(action.key), skillOf(action.other)]
    : action.kind === 'goal' ? [...new Set([skillOf(action.key), ...[...before.list.entries.values()].filter((w) => w.isTarget ? w.targetId === action.edit.id : w.key === action.key).map((w) => w.skillId)])]
    : [skillOf(action.key)];
  const losing = new Set(sources.filter((x) => x.after < x.before).map((x) => x.source.skillId));
  const group = (skill: number) => own.includes(skill) ? own.indexOf(skill) : own.length + (losing.has(skill) ? 0 : 1);
  sources.sort((x, y) => group(x.source.skillId) - group(y.source.skillId) || x.source.skillId - y.source.skillId
    || (x.source.event?.label ?? '').localeCompare(y.source.event?.label ?? '') || (x.source.event?.optionIndex ?? -1) - (y.source.event?.optionIndex ?? -1)
    || `${x.source.kind}|${x.source.detail}`.localeCompare(`${y.source.kind}|${y.source.detail}`));

  const out: Effect[] = [];
  const oldTargets = before.saved.targets, newTargets = after.saved.targets, newIds = newTargets.map((t) => t.id);
  for (const [i, t] of newTargets.entries()) {
    const old = oldTargets.find((o) => o.id === t.id), above = newTargets[i + 1]?.id ?? null;
    if (!old) { out.push({ kind: 'target-added', id: t.id, role: t.role, stars: t.stars, priority: t.priority, above }); continue; }
    if (old.role !== t.role) out.push({ kind: 'target-role', id: t.id, to: t.role, stars: t.stars });
    const oldOrder = oldTargets.map((o) => o.id).filter((x) => newIds.includes(x));
    if (action.kind === 'goal' && t.id === action.edit.id && (oldOrder[oldOrder.indexOf(t.id) + 1] ?? null) !== above) out.push({ kind: 'target-moved', id: t.id, above });
    if (old.priority !== t.priority && t.role === 'preferred') out.push({ kind: 'target-priority', id: t.id, from: old.priority, to: t.priority });
  }
  const joined = after.deck.filter((card) => !before.deck.includes(card)), left = before.deck.filter((card) => !after.deck.includes(card));
  if (joined.length + left.length > 0) out.push({ kind: 'deck', added: joined, removed: left });
  if (before.chance && after.chance && (Math.abs(after.chance.low - before.chance.low) > 1e-9 || Math.abs(after.chance.high - before.chance.high) > 1e-9)) out.push({ kind: 'goal-chance', before: before.chance, after: after.chance });
  const was = before.list.listed.map((w) => w.key), now = after.list.listed.map((w) => w.key);
  const listEffects: Effect[] = [...now.filter((k) => !was.includes(k)).map((key) => ({ kind: 'listed' as const, key })), ...was.filter((k) => !now.includes(k)).map((key) => ({ kind: 'unlisted' as const, key }))];
  const ownRank = (e: Effect) => { const i = 'key' in e ? own.indexOf(skillOf(e.key)) : -1; return i < 0 ? own.length : i; };
  out.push(...listEffects.map((e, i) => ({ e, i })).sort((x, y) => ownRank(x.e) - ownRank(y.e) || x.i - y.i).map((x) => x.e));
  if (was.filter((k) => now.includes(k)).join() !== now.filter((k) => was.includes(k)).join()) out.push({ kind: 'list-order', keys: now });
  for (const key of before.saved.addedExtras) if (!after.saved.addedExtras.includes(key) && !was.includes(key)) out.push({ kind: 'extra-dropped', key });
  for (const key of after.saved.addedExtras) if (!before.saved.addedExtras.includes(key) && !now.includes(key)) out.push({ kind: 'extra-waiting', key });
  if (after.list.goalOrderKept && !before.list.goalOrderKept) out.push({ kind: 'goal-order-kept' });
  return [...out, ...sources];
}

/** Whether every effect is one the action's label names. */
export function onlyNamed(effects: readonly Effect[], action: PanelAction, list: PriorityList) {
  const skill = (key: number) => list.entries.get(key)?.skillId ?? key;
  return effects.every((e) => {
    if (action.kind === 'add') return e.kind === 'listed' && e.key === action.key || e.kind === 'source' && e.source.skillId === skill(action.key) && e.after > e.before;
    if (action.kind === 'remove') return e.kind === 'unlisted' && e.key === action.key || e.kind === 'source' && e.source.skillId === skill(action.key) && e.after < e.before;
    if (action.kind === 'swap') return (e.kind === 'listed' && e.key === action.key && action.edit.add !== undefined) || (e.kind === 'unlisted' && e.key === action.other)
      || (e.kind === 'source' && (e.source.skillId === skill(action.key) ? e.after > e.before : e.source.skillId === skill(action.other) && e.after < e.before));
    const family = [...list.entries.values()].filter((w) => w.isTarget ? w.targetId === action.edit.id : w.key === action.key).map((w) => w.skillId);
    return (e.kind === 'target-added' || e.kind === 'target-role' || e.kind === 'target-moved') && e.id === action.edit.id
      || e.kind === 'listed' && family.includes(skill(e.key)) || e.kind === 'source' && family.includes(e.source.skillId) && e.after > e.before;
  });
}
