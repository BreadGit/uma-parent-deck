import { isGold, type Skill } from '../src/types.ts';
import type { ResolvedGoal } from '../src/model/goal-input.ts';
import type { Aptitudes } from '../src/model/races.ts';
import { skillScore, TAG_APTITUDE, APT_GROUP } from '../src/model/rank.ts';
import { hintPrice, isPurchasable } from '../src/model/skill-purchases.ts';
import { isCircle, type Target } from '../src/model/sparks.ts';

type Goals = Pick<ResolvedGoal, 'required' | 'preferred'>;
interface Offer { id: number; skill: Skill; cost: number; useful: boolean }
const byPrice = (a: Offer, b: Offer) => a.cost - b.cost || a.id - b.id;

function useful(skill: Skill, apt: Aptitudes | null) {
  if (!skill.tags.some((t) => t === 'cor' || t === 'str')) return false;
  if (!apt) return true;
  const tags = skill.tags.map((t) => TAG_APTITUDE[t]).filter((k) => k !== undefined);
  return tags.every((k) => tags.some((other) => APT_GROUP[k] === APT_GROUP[other] && ['S', 'A', 'B'].includes(apt[other]!)));
}

export function purchasePolicy(targets: Target[], goal: Goals, apt: Aptitudes | null) {
  const required = new Set(goal.required.map((r) => r.id));
  const preferred = [...goal.preferred].sort((a, b) => a.priority - b.priority);
  const families = [...new Map(targets.map((t) => [t.id, t])).values()].map((t) => ({
    t, forms: [t.white, t.circle, t.gold].filter(isPurchasable), useful: !!t.white && useful(t.white, apt),
  }));
  return (hints: Map<number, number>, budget: number) => {
    const available = new Set<number>(), unknown = new Set<number>(), bought = new Map<number, Offer>();
    const bases = new Map<number, Offer>(), gold: Offer[] = [], upgrades: Offer[] = [];
    let left = Math.floor(Math.max(0, budget));
    for (const { t, forms, useful } of families) {
      if (!forms.some((s) => hints.has(s.id))) continue;
      available.add(t.id);
      const whiteLevel = hints.get(t.white?.id ?? -1) ?? hints.get(t.circle?.id ?? -1) ?? 0;
      let cost = 0;
      for (const skill of forms) {
        if (isGold(skill) && !hints.has(skill.id)) continue;
        if (skill.cost == null) { unknown.add(skill.id); break; }
        cost += hintPrice(skill.cost, isGold(skill) ? hints.get(skill.id)! : whiteLevel);
        const offer = { id: t.id, skill, cost, useful };
        if (!bases.has(t.id)) bases.set(t.id, offer);
        if (isGold(skill)) gold.push(offer);
        else if (isCircle(skill)) upgrades.push(offer);
      }
    }
    const remaining = (o: Offer) => o.cost - (bought.get(o.id)?.cost ?? 0);
    const buy = (offer: Offer) => {
      const charge = remaining(offer);
      if (charge > left || charge < 0) return;
      left -= charge;
      bought.set(offer.id, offer);
    };
    const ordered = [...bases.values()].sort(byPrice);
    for (const o of ordered) if (required.has(o.id)) buy(o);
    for (const o of gold.sort((a, b) => remaining(a) - remaining(b) || a.id - b.id)) buy(o);
    for (const { id } of preferred) {
      const offer = bases.get(id);
      if (offer && !bought.has(id)) buy(offer);
    }
    for (const o of ordered.sort((a, b) => Number(b.useful) - Number(a.useful))) if (!bought.has(o.id)) buy(o);
    for (const o of upgrades.sort((a, b) => remaining(a) - remaining(b) || a.id - b.id)) {
      const base = bought.get(o.id);
      if (base && !isGold(base.skill)) buy(o);
    }
    let rating = 0, goldCount = 0, circles = 0;
    for (const { skill } of bought.values()) {
      rating += skillScore(skill, apt);
      goldCount += Number(isGold(skill));
      circles += Number(isCircle(skill));
    }
    return { available, bought, unknown, left, rating, goldCount, circles };
  };
}
export type Purchase = ReturnType<ReturnType<typeof purchasePolicy>>;
