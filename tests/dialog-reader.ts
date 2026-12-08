// Reads a prioritized skills action as the user sees it, its label and its dialog's text or none, and checks it against
// what the page shows before and after Apply. It knows the sentence forms the panel writes and nothing of how
// src/model/edit-effects.ts works the effects out: every claim must hold on the page after, and every difference the
// page shows must be claimed, by the label for a silent apply or by the dialog.
import assert from 'node:assert/strict';
import { probability } from '../src/ui/chance-text.ts';

/** What the page shows that an action can change. `sources` maps a skill's name to the chance of each place it is credited from. */
export interface PageView {
  list: string[];
  extras: string[];
  /** Null where the setup cannot name the targets as the panel does, such as the browser. */
  targets: { name: string; role: 'required' | 'preferred'; stars: number; priority: number }[] | null;
  /** Each card as `Name (owned at LB4)` or `Name (borrowed at LB4)`; null where the setup has no deck. */
  deck: string[] | null;
  /** The parent goal headline, null while incomplete. */
  chance: string | null;
  orderKept?: boolean;
  /** Null where the setup cannot read sources, such as the browser. */
  sources: Map<string, Map<string, number>> | null;
}
export interface DialogText { title: string; intro: readonly string[]; items: readonly string[]; more: { line: string; items: readonly string[] } | null; note: string | null }
/**
 * The action as the user sees it: its label, its dialog or null for one that applies at once, the names of the skills it is
 * for, and `featured`, every form of the Parent goal targets and listed skills before and after, whose lines the dialog
 * must show above Show all.
 */
export interface Seen { label: string; dialog: DialogText | null; own: readonly string[]; featured?: readonly string[] }

const GOAL = 'Parent goal';
const CHANCE = String.raw`(?:<0\.001%|>99\.9%|\d+(?:\.\d+)?%)`;
/** A list written with `Intl.ListFormat` whose items each end in `end`. */
function items(text: string, end: string): RegExpExecArray[] {
  const re = new RegExp(String.raw`(.+?)${end}(?:, and |, | and |$)`, 'gy');
  const out: RegExpExecArray[] = [];
  let m: RegExpExecArray | null;
  while (re.lastIndex < text.length && (m = re.exec(text))) out.push(m);
  assert.equal(out.reduce((n, m) => n + m[0].length, 0), text.length, `read every item of "${text}"`);
  return out;
}
const percentOf = (text: string) => text === '<0.001%' ? 0.000005 : text === '>99.9%' ? 0.9995 : Number(text.slice(0, -1)) / 100;
/** Whether `p` shows as `text` at that text's precision. */
export function shownAs(p: number, text: string) {
  if (text === '0%') return p <= 1e-9;
  if (text === '<0.001%') return p > 0 && p < 0.00001;
  if (text === '>99.9%') return p > 0.999;
  const digits = text.includes('.') ? text.split('.')[1]!.length - 1 : 0;
  return Math.abs(p * 100 - Number(text.slice(0, -1))) <= 0.5 * 10 ** -digits + 1e-9;
}
/** Whether a chance that moves from `a` to `b` reads differently on the page. */
const visible = (a: number, b: number) => probability(a) !== probability(b);
/** The skill a list entry's name is for: an entry for one form of a targeted skill reads `Skill (for Target)`. */
const skillOf = (entry: string) => entry.replace(/ \(for .+\)$/, '');

/** The extras and list entries the label itself names. */
function fromLabel(label: string) {
  let m: RegExpMatchArray | null;
  if ((m = label.match(/^Add (.+) to the list$/))) return { kind: 'add' as const, adds: m[1]!, lists: [m[1]!], unlists: [] as string[], removes: [] as string[], rises: [m[1]!], falls: [] as string[] };
  if ((m = label.match(/^Remove (.+) from the list$/))) return { kind: 'remove' as const, removes: [m[1]!], unlists: [m[1]!], lists: [] as string[], rises: [] as string[], falls: [m[1]!] };
  if ((m = label.match(/^List (.+) instead of (.+)$/))) return { kind: 'swap' as const, adds: m[1]!, at: m[2]!, removes: [m[2]!], lists: [m[1]!], unlists: [m[2]!], rises: [m[1]!], falls: [m[2]!] };
  if ((m = label.match(/^Remove (.+) to get (.+)$/))) return { kind: 'swap' as const, removes: [m[1]!], unlists: [m[1]!], lists: [] as string[], rises: [m[2]!], falls: [m[1]!] };
  if ((m = label.match(/^Make (.+) required$/))) return { kind: 'goal' as const, family: m[1]!, role: 'required' as const, made: true };
  if ((m = label.match(/^Add (.+) as a required target$/))) return { kind: 'goal' as const, family: m[1]!, role: 'required' as const };
  if ((m = label.match(new RegExp(`^Move (.+?)(?: above (.+))? in ${GOAL}$`)))) return { kind: 'goal' as const, family: m[1]!, role: 'preferred' as const, above: m[2] ?? null, moved: true };
  if ((m = label.match(new RegExp(`^Add (.+?) to ${GOAL}(?: above (.+))?$`)))) return { kind: 'goal' as const, family: m[1]!, role: 'preferred' as const, above: m[2] ?? null };
  throw new Error(`an action label the reader knows: ${label}`);
}

/** The saved extras the label leads to, before any line the dialog adds. */
function labelExtras(label: ReturnType<typeof fromLabel>, extras: readonly string[]) {
  if (label.kind === 'goal') return [...extras];
  if (label.kind === 'swap' && 'at' in label && label.adds) return extras.flatMap((x) => x === label.at ? [label.adds] : x === label.adds ? [] : [x]);
  return [...extras.filter((x) => !label.removes.includes(x)), ...(label.kind === 'add' ? [label.adds] : [])];
}
/** The source places each skill's line claims, with the chances before and after it states. */
function readSourceLine(line: string) {
  const m = line.match(/^(.+?): (?=gets |loses |[^;]+ (?:drops|rises) from )(.+)\.$/);
  assert.ok(m, `a source line: ${line}`);
  const claims: { place: string; before: string | null; after: string | null }[] = [];
  for (const part of m[2]!.split('; ')) {
    let p: RegExpMatchArray | null;
    if ((p = part.match(/^(gets|loses) (.+)$/))) {
      for (const it of items(p[2]!, String.raw` \((${CHANCE}) chance\)`)) claims.push(p[1] === 'gets' ? { place: it[1]!, before: null, after: it[2]! } : { place: it[1]!, before: it[2]!, after: null });
    } else if ((p = part.match(new RegExp(`^(.+) (drops|rises) from (${CHANCE}) to (${CHANCE}) chance$`)))) {
      assert.equal(p[2] === 'rises', percentOf(p[4]!) > percentOf(p[3]!), `"${part}" says which way it moves`);
      claims.push({ place: p[1]!, before: p[3]!, after: p[4]! });
    } else assert.fail(`a source change the reader knows: ${part} in ${line}`);
  }
  return { skill: m[1]!, claims };
}
const cardsIn = (text: string) => items(text, String.raw` \(((?:owned|borrowed) at LB\d)\)`).map((m) => `${m[1]} (${m[2]})`);
/** The goal chance as the headline writes it, from the dialog's `x` or `between x and y`. */
const headline = (text: string) => { const m = text.match(new RegExp(`^between (${CHANCE}) and (${CHANCE})$`)); return m ? `${m[1]} to ${m[2]}` : text; };

/**
 * Checks what the user saw for an action against the page before and after Apply. `where` describes the setup for
 * failure messages. Returns which way the action went, for coverage counts.
 */
export function checkSeen(seen: Seen, shownBefore: PageView, shownAfter: PageView, where: string): 'dialog' | 'direct' {
  // Parent goal shows its required targets, then its preferred ones, each group in saved order.
  const grouped = (v: PageView): PageView => ({ ...v, targets: v.targets && [...v.targets.filter((t) => t.role === 'required'), ...v.targets.filter((t) => t.role === 'preferred')] });
  const before = grouped(shownBefore), after = grouped(shownAfter);
  const label = fromLabel(seen.label), d = seen.dialog;
  const say = (what: string) => `${seen.label}${d ? ` (dialog)` : ' (applied at once)'}: ${what}; ${where}\n${d ? [d.title, ...d.intro, ...d.items, ...(d.more ? [d.more.line, ...d.more.items] : []), d.note ?? ''].join('\n') : ''}`;
  const ownRises = !before.sources || !after.sources || seen.own.some((skill) => {
    const a = before.sources!.get(skill) ?? new Map(), b = after.sources!.get(skill) ?? new Map();
    return [...b].some(([place, p]) => p > (a.get(place) ?? 0) + 1e-9);
  });

  // Claims start from the label: the extras it saves and the list entries and sources it names.
  let extras = labelExtras(label, before.extras);
  const lists = new Set(label.kind === 'goal' ? [] : label.lists), unlists = new Set(label.kind === 'goal' ? [] : label.unlists);
  const knowsTargets = !!before.targets && !!after.targets;
  type Target = NonNullable<PageView['targets']>[number];
  let listReads: string[] | null = null, targets: Target[] = (before.targets ?? []).map((t) => ({ ...t })), deck = before.deck ? [...before.deck] : null, chance = before.chance, orderKept = before.orderKept;
  const sourceClaims = new Map<string, Map<string, { before: string | null; after: string | null }>>();

  if (!d) {
    // Applied at once: only what the label names changes.
    if (label.kind === 'goal' && before.targets && after.targets) {
      const at = before.targets.findIndex((t) => t.name === label.family);
      if (at >= 0) targets[at] = { ...targets[at]!, role: label.role };
      const moved = after.targets.find((t) => t.name === label.family);
      assert.ok(moved && moved.role === label.role, say(`${label.family} is a ${label.role} target after`));
      targets = after.targets.map((t) => t.name === label.family ? { ...t } : targets.find((x) => x.name === t.name) ?? t);
      if (at >= 0) assert.equal(moved.stars, before.targets[at]!.stars, say('the target keeps its stars'));
      if (at >= 0 && 'moved' in label) assert.equal(moved.priority, before.targets[at]!.priority, say('a move that applies at once keeps the priority'));
      assert.deepEqual(after.targets.filter((t) => t.name !== label.family), before.targets.filter((t) => t.name !== label.family), say('other targets stay as they were'));
      const placed = after.targets.findIndex((t) => t.name === label.family);
      if ('above' in label && label.above) assert.equal(after.targets[placed + 1]?.name, label.above, say(`${label.family} comes just above ${label.above}`));
    }
    if (label.kind !== 'remove') assert.ok(ownRises, say('it gets its skill a credited source, or it would ask first'));
  } else {
    assert.equal(d.title, `${seen.label}?`, say('the dialog names the action'));
    const intro = [...d.intro];
    if (intro[0] === 'The saved run changed since the panel was drawn, so this is worked out for the run as saved now.') intro.shift();
    const none = intro[0]?.match(/^This gets (.+?) no new source( with these cards)?\.$/);
    if (none) intro.shift();
    if (label.kind !== 'remove' && before.sources) assert.equal(!none, ownRises, say(none ? 'its skill gains no source, as it says' : 'its skill gains a source, or the dialog says it gains none'));
    const lead = intro.shift();
    assert.ok(lead === 'It changes:' || lead === 'With these cards, it changes:' || lead === 'It changes nothing else in the estimate.', say(`a known lead-in: ${lead}`));
    assert.equal(intro.length, 0, say('no further intro'));
    if (lead === 'It changes nothing else in the estimate.') assert.ok(!d.items.length && !d.more, say('nothing listed after "nothing else"'));
    if (lead === 'With these cards, it changes:' || none?.[2]) assert.deepEqual(sameDeck(after.deck), sameDeck(before.deck), say('the cards stay, as it says'));

    const lines = [...d.items];
    if (d.more) {
      const n = d.more.line.match(/^(\d+) other (skill gains or loses|skills gain or lose) hints or events\.$/);
      assert.ok(n && Number(n[1]) === d.more.items.length && d.more.items.length > 0, say('the count line counts the lines Show all lists'));
      assert.equal(n[2] === 'skill gains or loses', n[1] === '1', say('the count line agrees with its count'));
      for (const line of d.more.items) {
        const { skill } = readSourceLine(line);
        assert.ok(!seen.own.includes(skill), say(`the action's own skill ${skill} is listed, not only under Show all`));
        assert.ok(!seen.featured?.includes(skill), say(`${skill}, a form of a targeted or listed skill, is listed, not only under Show all`));
      }
      lines.push(...d.more.items);
    }
    for (const line of lines) {
      let m: RegExpMatchArray | null;
      if ((m = line.match(/^Lists (.+)\.$/))) lists.add(m[1]!);
      else if ((m = line.match(/^Takes (.+) off the list\.$/))) unlists.add(m[1]!);
      else if ((m = line.match(/^The list then reads: (.+)\.$/))) listReads = m[1]!.split(', ');
      else if ((m = line.match(/^Removes (.+) from the extras you added(; the list leaves it out now)?\.$/))) {
        assert.ok(extras.includes(m[1]!), say(`${m[1]} was among the extras`));
        if (m[2]) assert.ok(!before.list.includes(m[1]!) && !after.list.includes(m[1]!), say(`the list leaves ${m[1]} out`));
        extras = extras.filter((x) => x !== m![1]);
      }
      else if ((m = line.match(/^Saves (.+) among the extras you added, though the list leaves it out\.$/))) { assert.ok(extras.includes(m[1]!), say(`${m[1]} is saved by the label`)); assert.ok(!after.list.includes(m[1]!), say(`${m[1]} is left out of the list`)); }
      else if ((m = line.match(new RegExp(`^Adds (.+) to ${GOAL} as a (required) target at (\\d)★\\+, (.+)\\.$|^Adds (.+) to ${GOAL} as a (preferred) target at priority (\\d+), (.+)\\.$`)))) {
        const name = m[1] ?? m[5]!, role = (m[2] ?? m[6]) as 'required' | 'preferred', place = m[4] ?? m[8]!;
        const t = { name, role, stars: m[3] ? Number(m[3]) : NaN, priority: m[7] ? Number(m[7]) : NaN };
        if (knowsTargets) targets = placeAt(targets, t, place, say);
      } else if ((m = line.match(new RegExp(`^Makes (.+) a (required) target at (\\d)★\\+ in ${GOAL}, (.+)\\.$|^Makes (.+) a (preferred) target in ${GOAL}, (.+)\\.$`)))) {
        const name = m[1] ?? m[5]!, t = targets.find((x) => x.name === name);
        if (knowsTargets) assert.ok(t, say(`${name} is a target`));
        if (t) targets = placeAt(targets, { ...t, role: (m[2] ?? m[6]) as 'required' | 'preferred', ...(m[3] ? { stars: Number(m[3]) } : {}) }, m[4] ?? m[7]!, say);
      }
      else if ((m = line.match(new RegExp(`^Moves (.+?) to (.+) in ${GOAL}\\.$`)))) { const t = targets.find((x) => x.name === m![1]); if (knowsTargets) assert.ok(t, say(`${m[1]} is a target`)); if (t) targets = placeAt(targets, t, m[2]!, say); }
      else if ((m = line.match(/^Sets (.+)'s priority to (\d+) instead of (\d+)\.$/))) targets = targets.map((t) => { if (t.name !== m![1]) return t; if (knowsTargets) assert.equal(t.priority, Number(m![3]), say(`${t.name} was at priority ${m![3]}`)); return { ...t, priority: Number(m![2]) }; });
      else if ((m = line.match(/^The deck (gains|loses|then uses|then has) (.+)\.$/))) deck = readDeck(deck, m[1]!, m[2]!, say);
      else if ((m = line.match(new RegExp(`^The parent goal chance (drops|rises|changes) from (between ${CHANCE} and ${CHANCE}|${CHANCE}) to (between ${CHANCE} and ${CHANCE}|${CHANCE})\\.$`)))) {
        assert.equal(headline(m[2]!), before.chance, say('the chance it starts from is the one the page showed'));
        chance = headline(m[3]!);
      } else if (/^More than \d+ required targets then compete for events, so the tool keeps them in Parent goal's order\.$/.test(line)) { assert.ok(!before.orderKept, say('the order was not kept before')); orderKept = true; }
      else {
        const { skill, claims } = readSourceLine(line);
        assert.ok(!sourceClaims.has(skill), say(`one line for ${skill}`));
        for (const c of claims) assert.equal(claims.filter((x) => x.place === c.place).length, 1, say(`${skill}'s line names ${c.place} once`));
        sourceClaims.set(skill, new Map(claims.map((c) => [c.place, c])));
      }
    }
  }

  // The page after must be exactly what the label and dialog say.
  assert.deepEqual(after.extras, extras, say('the saved extras are what it says'));
  if (knowsTargets) {
    // A target the dialog adds without its stars or priority takes them from the page.
    const shown = (t: Target) => after.targets!.find((x) => x.name === t.name);
    const filled = targets.map((t) => ({ ...t, stars: Number.isNaN(t.stars) ? shown(t)?.stars ?? t.stars : t.stars, priority: Number.isNaN(t.priority) ? shown(t)?.priority ?? t.priority : t.priority }));
    if (d) assert.deepEqual(after.targets, grouped({ ...after, targets: filled }).targets, say('Parent goal\'s targets are what it says'));
    else if (label.kind !== 'goal') assert.deepEqual(after.targets, before.targets, say('Parent goal is unchanged'));
    else assert.deepEqual(after.targets, grouped({ ...after, targets }).targets, say('Parent goal changes only as the label says'));
  }
  assert.deepEqual(sameDeck(after.deck), sameDeck(deck), say('the deck is what it says, with limit breaks and the borrowed card'));
  assert.equal(after.chance, chance, say('the parent goal chance shows as it says'));
  if (before.orderKept !== undefined) assert.equal(!!after.orderKept, !!orderKept, say('the targets keep Parent goal\'s order exactly when it says'));

  // The list: entries it names join or leave; the rest keep their order.
  if (listReads) assert.deepEqual(after.list, listReads, say('the list reads as it says'));
  const goalFamily = label.kind === 'goal' && !d ? new Set([...after.list].filter((x) => !before.list.includes(x))) : null;
  for (const x of after.list) if (!before.list.includes(x)) assert.ok(lists.has(x) || goalFamily?.has(x), say(`${x} joins the list, as it says`));
  for (const x of before.list) if (!after.list.includes(x)) assert.ok(unlists.has(x), say(`${x} leaves the list, as it says`));
  for (const x of lists) assert.ok(after.list.includes(x) || !d && label.kind === 'swap', say(`${x} is listed after`));
  for (const x of unlists) assert.ok(!after.list.includes(x), say(`${x} is not listed after`));
  const kept = (l: string[], other: string[]) => l.filter((x) => other.includes(x));
  if (!listReads) assert.deepEqual(kept(after.list, before.list), kept(before.list, after.list), say('entries listed before and after keep their order, unless it gives the new order'));
  if (goalFamily) for (const x of goalFamily) assert.ok(seen.own.some((n) => x === n || x.startsWith(`${n} (for `)), say(`${x}, listed at once, is the target's own skill`));

  // Sources: every change the estimate makes is claimed at the chance it states.
  if (before.sources && after.sources) {
    const skills = new Set([...before.sources.keys(), ...after.sources.keys(), ...sourceClaims.keys()]);
    for (const skill of skills) {
      const a: Map<string, number> = before.sources.get(skill) ?? new Map(), b: Map<string, number> = after.sources.get(skill) ?? new Map();
      const claims = new Map([...sourceClaims.get(skill) ?? []].map(([place, c]) => [pagePlace(place, new Set([...a.keys(), ...b.keys()]), say), c]));
      for (const place of new Set([...a.keys(), ...b.keys(), ...claims.keys()])) {
        const p = a.get(place) ?? 0, q = b.get(place) ?? 0, c = claims.get(place);
        if (!d) {
          if (!visible(p, q)) continue;
          const named = (names: string[]) => names.map(skillOf).includes(skill);
          const allowed = label.kind === 'goal' ? seen.own.includes(skill) && q > p : named(label.rises) && q > p || named(label.falls) && q < p;
          assert.ok(allowed, say(`${skill} at ${place} moves from ${p} to ${q}, which the label does not name`));
          continue;
        }
        if (!c) { assert.ok(!visible(p, q), say(`${skill} at ${place} moves from ${p} to ${q}, which the dialog does not list`)); continue; }
        assert.ok(c.before === null ? p <= 1e-9 : p > 1e-9 && shownAs(p, c.before), say(`${skill} at ${place} was at ${p}, as it says (${c.before ?? 'none'})`));
        assert.ok(c.after === null ? q <= 1e-9 : q > 1e-9 && shownAs(q, c.after), say(`${skill} at ${place} is at ${q}, as it says (${c.after ?? 'none'})`));
      }
    }
  }
  return d ? 'dialog' : 'direct';
}

/**
 * The page's place for a source the dialog writes at `place`: the page names a card event with the card's title, which the
 * dialog may leave out only where no other source the page shows reads the same without it.
 */
function pagePlace(place: string, shown: Set<string>, say: (s: string) => string): string {
  if (shown.has(place)) return place;
  const matches = [...shown].filter((p) => p.replace(/^(.+?) \[[^\]]*\]'s /, "$1's ") === place);
  assert.ok(matches.length <= 1, say(`${place} names one of ${matches.join(' and ')}`));
  return matches[0] ?? place;
}
/** Puts target `t` where `place` says: just above another target, or at the end of its role's group. */
function placeAt<T extends { name: string; role: string }>(targets: T[], t: T, place: string, say: (s: string) => string): T[] {
  const rest = targets.filter((x) => x.name !== t.name);
  const m = place.match(/^just above (.+)$/), end = place.match(new RegExp(`^at the end of ${GOAL}'s (required|preferred) targets$`));
  if (m) { const i = rest.findIndex((x) => x.name === m[1]); assert.ok(i >= 0 && rest[i]!.role === t.role, say(`${m[1]} is a ${t.role} target`)); return [...rest.slice(0, i), t, ...rest.slice(i)]; }
  assert.ok(end, say(`a place the reader knows: ${place}`));
  const last = rest.map((x) => x.role).lastIndexOf(end[1]!);
  const at = last >= 0 ? last + 1 : end[1] === 'required' ? 0 : rest.length;
  return [...rest.slice(0, at), t, ...rest.slice(at)];
}
function readDeck(deck: string[] | null, verb: string, text: string, say: (s: string) => string): string[] {
  assert.ok(deck, say('a setup with a deck'));
  let out = [...deck];
  const [swap, held] = verb === 'then has' ? ['', text] : text.split(/, and has (?=.+ (?:owned|borrowed) at LB\d instead of)/) as [string, string?];
  if (verb === 'gains') out.push(...cardsIn(swap));
  if (verb === 'loses') for (const c of cardsIn(swap)) { assert.ok(out.includes(c), say(`${c} was in the deck`)); out = out.filter((x) => x !== c); }
  if (verb === 'then uses') {
    const [added, removed] = swap.split(' in place of ') as [string, string];
    for (const c of cardsIn(removed)) { assert.ok(out.includes(c), say(`${c} was in the deck`)); out = out.filter((x) => x !== c); }
    out.push(...cardsIn(added));
  }
  if (held) for (const m of items(held, String.raw` ((?:owned|borrowed) at LB\d) instead of ((?:owned|borrowed) at LB\d)`)) {
    const was = `${m[1]} (${m[3]})`;
    assert.ok(out.includes(was), say(`${was} was in the deck`));
    out = out.map((x) => x === was ? `${m[1]} (${m[2]})` : x);
  }
  return out;
}
/** Two decks as the same set of cards. */
export const sameDeck = (a: readonly string[] | null) => a ? [...a].sort() : null;
