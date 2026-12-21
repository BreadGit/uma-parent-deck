// Fetches Umamusume Global data from GameTora's static JSON feed and its page data, and normalizes it into data/*.json
// plus thumbnails under public/assets/. Every request of a run goes through one GameTora host (gametora-request.ts)
// within one source run (source-switch.ts). Run with --help for the options.

import fs from 'node:fs/promises';
import path from 'node:path';
import { GAMETORA, GAMETORA_MANIFEST } from './source-request.ts';
import { runMain, withSourceRun } from './source-switch.ts';
import { hashSegment, idSegment, jsonFile, openGameTora, pngFile, requestGameTora } from './gametora-request.ts';
import type { SourceHost } from './source-host.ts';
import type { Expect } from './source-request.ts';
import { fetchEventPages } from './fetch-event-names.ts';
import { exists, readJson, readJsonOr, writeFileAtomic, writeJson } from './json-file.ts';
import { normalizeSupportEffects, normalizeSupportMechanics, validateSupportCards } from './support-import.ts';
import { CHAR_PAGE_GROUPS, G1_GRADE, countBranchSkills, decodeRewards, eventOnGlobal, g1Runnings, goalRaceKeys, isOutcomeBreak, normalizeCondition, normalizeReward, skillBranchConditions, staticEventOnGlobal, validateGlobalPeriod, type ConditionRaces } from './event-import.ts';
import { reconcileSources, validatePageRevisions, validateSourceTables, type PageSources, type Row } from './source-validation.ts';
import { normalizeMissionCatalog } from './mission-import.ts';
import { isNormalOrGold, type CountBranches } from '../src/types.ts';
import { SLOT_COUNT } from '../src/model/rules.ts';

/** GameTora's static feed tables by key. Each has its own schema, so their rows stay untyped, as in source-validation.ts. */
type RawTables = Record<(typeof STATIC_KEYS)[number], any[]>;
type Reward = ReturnType<typeof normalizeReward>;

const BASE = GAMETORA.base;
const ROOT = path.resolve(import.meta.dirname, '..');
const RAW = path.join(ROOT, 'data', 'raw');
const OUT = path.join(ROOT, 'data');
const ASSETS = path.join(ROOT, 'public', 'assets');
const OPTIONS = ['--force', '--no-images', '--missions-only', '--offline', '--help'] as const;
const USAGE = `Usage: node scripts/fetch-gametora.ts [--force] [--no-images] [--missions-only] [--offline]
Downloads GameTora's data and images that changed and normalizes them into data/*.json and public/assets/.
--force          downloads the data files and images again even when they are already on disk.
--no-images      skips the images and the scanner references.
--missions-only  refreshes just the limited missions and their race calendar.
--offline        sends no request and only normalizes what is already in data/raw.`;

const STATIC_KEYS = [
  'support-cards', 'support_effects', 'skills', 'character-cards', 'characters',
  'races', 'ura-races', 'scenarios', 'en/db-files/single_mode_rank', 'en/db-files/support_card_level',
  'training_events/ssr', 'training_events/sr', 'training_events/friend', 'training_events/group',
  'training_events/shared', 'training_events/char', 'training_events/char_card', 'training_events/scenario', 'dict/evrew', 'status-effects', 'ura-objectives',
  'en/missions/limited',
] as const;

/** Saves a GameTora file whose content `check` accepts; returns false for a missing image. */
async function fetchTo(gametora: SourceHost, url: string, file: string, expect: Expect, check: (bytes: Buffer) => unknown, allowMissing = false) {
  const answer = await requestGameTora(gametora, url, expect, (bytes) => { check(bytes); return bytes; }, { allowMissing });
  if (!answer.found) return false;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeFileAtomic(file, answer.value);
  return true;
}
const rawName = (key: string) => path.join(RAW, key.replaceAll('/', '__') + '.json');

async function fetchStatic(gametora: SourceHost, { force, missionsOnly }: { force: boolean; missionsOnly: boolean }) {
  const keys: readonly string[] = missionsOnly ? ['en/missions/limited', 'races', 'ura-races'] : STATIC_KEYS;
  await fs.mkdir(RAW, { recursive: true });
  const manifestFile = path.join(RAW, 'manifest.json');
  console.log('manifest');
  await fetchTo(gametora, GAMETORA_MANIFEST, manifestFile, 'json', jsonFile('object'));
  const manifest = await readJson(manifestFile);
  for (const key of keys) hashSegment(manifest[key], `manifest hash for required source ${key}`);
  const hashesFile = path.join(RAW, 'hashes.json');
  const recorded: Record<string, string> = await readJsonOr(hashesFile, {});
  const hashes = Object.fromEntries(Object.entries(recorded).filter(([key]) => (STATIC_KEYS as readonly string[]).includes(key)));
  for (const key of keys) {
    const hash = manifest[key];
    const file = rawName(key);
    if (!force && hashes[key] === hash && (await exists(file))) continue;
    console.log('fetch', key, hash);
    await fetchTo(gametora, `${BASE}/data/umamusume/${key}.${hash}.json`, file, 'json', jsonFile('array'));
    hashes[key] = hash;
  }
  await writeJson(hashesFile, hashes);
  const meta = { fetchedAt: new Date().toISOString() };
  if (!missionsOnly) await writeJson(path.join(RAW, 'fetch-meta.json'), meta);
  await writeJson(path.join(RAW, 'missions-fetch-meta.json'), meta);
}

async function normalizeMissions() {
  const catalog = normalizeMissionCatalog({ races: await readJson(rawName('races')), calendar: await readJson(rawName('ura-races')),
    missions: await readJson(rawName('en/missions/limited')) }, (await readJson(path.join(RAW, 'missions-fetch-meta.json'))).fetchedAt);
  await writeJson(path.join(OUT, 'missions.json'), catalog);
  console.log(`mission sets ${catalog.events.length}, mission calendar entries ${catalog.races.length}`);
}

const RARITY: Record<number, string> = { 1: 'R', 2: 'SR', 3: 'SSR' };
/** GameTora's `cond_type` of a career objective to place in a race. */
const RACE_OBJECTIVE = 1;
const TYPE: Record<string, string> = { intelligence: 'wit', speed: 'speed', stamina: 'stamina', power: 'power', guts: 'guts', friend: 'pal', group: 'group' };

// Event entry: [nameId, choices, strId, ...history]. choices: [[choiceId, [rewardIds]]] or "no".
function decodeEvent(evrew: unknown[], entry: unknown[], kind: string, index: number) {
  entry = staticEventOnGlobal(entry);
  const choicesRaw = Array.isArray(entry[1]) ? entry[1] : [];
  const choices = choicesRaw.map((c) => {
    const rewardIds = Array.isArray(c) && Array.isArray(c[1]) ? c[1] : [];
    let outcome: Reward[] = [];
    const outcomes = [outcome];
    for (const rw of rewardIds.flatMap((rid) => decodeRewards(evrew, rid))) {
      if (isOutcomeBreak(rw)) { outcomes.push(outcome = []); continue; }
      outcome.push(rw);
    }
    return { outcomes };
  });
  return { kind, index, choices };
}

// Page-format event ({i, n, c: [{o, r: [{t, v, d}]}]}) -> normalized event with outcomes split at each outcome break.
function decodePageEvent(ev: Row, kind: string, index: number) {
  const choices = (ev.c ?? []).map((ch: Row) => {
    let outcome: Reward[] = [];
    const outcomes = [outcome];
    for (const r of ch.r ?? []) {
      if (isOutcomeBreak(r)) { outcomes.push(outcome = []); continue; }
      outcome.push(normalizeReward(r));
    }
    return { outcomes };
  });
  return { kind, index, name: ev.n, choices };
}

function normalizeCards(raw: RawTables, eventNames: PageSources['eventNames'], palGroupEvents: PageSources['palGroupEvents'], uniqueTexts: Record<string, string> = {}) {
  validateSupportCards(raw['support-cards']);
  const evrew = raw['dict/evrew'];
  const randomNamesByChar = new Map<number, string[]>();
  for (const c of raw['support-cards']) {
    const n = eventNames[c.support_id];
    if (n?.random?.length && !randomNamesByChar.has(c.char_id)) randomNamesByChar.set(c.char_id, n.random);
  }
  const chainByCard = new Map<number, unknown[][]>();
  for (const file of ['training_events/ssr', 'training_events/sr', 'training_events/friend', 'training_events/group'] as const) {
    for (const [id, events] of raw[file]) chainByCard.set(id, events);
  }
  const randomByChar = new Map<number, unknown[][]>(raw['training_events/shared'].map(([id, ev]) => [id, ev]));
  const cards = [];
  for (const c of raw['support-cards']) {
    if (!c.release_en) continue;
    const rarity = RARITY[c.rarity];
    const mechanics = normalizeSupportMechanics(c, uniqueTexts[c.support_id]);
    const hintOthers = [];
    for (const h of c.hints?.hint_others ?? []) {
      if (h && typeof h === 'object' && 'hint_type' in h) hintOthers.push({ type: h.hint_type, value: h.hint_value });
    }
    const names = eventNames[c.support_id] ?? {};
    // Pal/Group cards have no chain events; the static feed lists their special events under that key without rewards.
    const chainEvents = palGroupEvents[c.support_id] ? [] : (chainByCard.get(c.support_id) ?? []).map((e, i) => ({ ...decodeEvent(evrew, e, 'chain', i + 1), ...(names.chain?.[i] ? { name: names.chain[i] } : {}) }));
    const rnames = randomNamesByChar.get(c.char_id) ?? [];
    let randomEvents = (randomByChar.get(c.char_id) ?? []).map((e, i) => ({ ...decodeEvent(evrew, e, 'random', i + 1), ...(rnames[i] ? { name: rnames[i] } : {}) }));
    // Pal and Group cards: outings (dates / member outings + finale) and special events come from the page data.
    let recreationEvents: ReturnType<typeof decodePageEvent>[] = [];
    let specialEvents: ReturnType<typeof decodePageEvent>[] = [];
    const pg = palGroupEvents[c.support_id];
    if (pg) {
      const pageEvents = (events: Row[] | undefined, kind: string) => (events ?? []).map(eventOnGlobal).filter((e) => e !== null).map((e, i) => decodePageEvent(e, kind, i + 1));
      recreationEvents = pageEvents(pg.dates ?? pg.dates_random, 'recreation');
      specialEvents = pageEvents(pg.special, 'special');
      randomEvents = pageEvents(pg.random, 'random');
    }
    cards.push({
      id: c.support_id,
      urlName: c.url_name,
      charId: c.char_id,
      charName: c.name_en_gl ?? c.char_name,
      title: c.title_en ?? '',
      name: `${c.title_en ?? ''} ${c.name_en_gl ?? c.char_name}`.trim(),
      rarity,
      type: TYPE[c.type] ?? c.type,
      releaseEn: c.release_en,
      obtained: c.obtained ?? null,
      ...mechanics,
      hintSkills: ids(c.hints?.hint_skills),
      eventSkills: ids(c.event_skills_en ?? c.event_skills),
      hintOthers,
      chainEvents,
      randomEvents,
      recreationEvents,
      specialEvents,
    });
  }
  return cards.sort((a, b) => a.id - b.id);
}

function normalizeSkills(raw: RawTables) {
  const out = [];
  for (const s of raw.skills) {
    const en = s.loc?.en ?? {};
    out.push({
      id: s.id,
      name: s.name_en ?? s.enname ?? s.jpname,   // official Global name when known
      altName: s.enname && s.enname !== s.name_en ? s.enname : null,
      nameJp: s.jpname ?? null,
      rarity: s.rarity,
      cost: en.cost ?? s.cost ?? null,
      iconId: en.iconid ?? s.iconid ?? null,
      versions: s.versions ?? [],
      tags: en.type ?? s.type ?? [],
      unreleasedEn: Array.isArray(s.unreleased) && s.unreleased.includes('en'),
      hintCards: (en.sup_hint ?? []).flat(),
      eventCards: (en.sup_e ?? []).flat(),
      innateChars: en.char ?? [],
      eventChars: en.char_e ?? [],
      desc: s.desc_en ?? s.endesc ?? '',
    });
  }
  return out.sort((a, b) => a.id - b.id);
}

const APT_KEYS = ['turf', 'dirt', 'sprint', 'mile', 'medium', 'long', 'front', 'pace', 'late', 'end'];
// The feed occasionally carries a skill id as a string (Super Creek's event skill 201352); ids are numbers here.
const ids = (list: unknown[] | undefined) => (list ?? []).map(Number);

type CharEventKind = 'story' | 'choice' | 'outing' | 'secret';
const GROUP_KIND: Record<(typeof CHAR_PAGE_GROUPS)[number], CharEventKind> = { nochoice: 'story', wchoice: 'choice', outings: 'outing', race: 'story' };

/**
 * A character's events on Global, grouped by kind, with skill rewards decoded like card events. An event with
 * conditions is a secret event, whatever its page group. The character's page carries the events every outfit
 * shares; each outfit's own page carries that outfit's events under `version` (a story or choice event by its
 * option count), so those come from `outfitPage`.
 */
function normalizeCharEvents(pageEvents: Row | undefined, outfitPage: Row | undefined, races: ConditionRaces) {
  const out: (ReturnType<typeof decodePageEvent> & { conditions?: Row[]; countBranches?: CountBranches; afterRace?: true })[] = [];
  const counters = { story: 0, choice: 0, outing: 0, secret: 0 };
  const push = (raw: Row | null | undefined, groupKind: CharEventKind, afterRace: boolean) => {
    if (!raw || typeof raw !== 'object') return;
    const ev = eventOnGlobal(raw);
    if (!ev) return;
    // A history snapshot may omit the conditions, which then stay those of the current event.
    const own: unknown[][] = ev.conditions ?? raw.conditions ?? [];
    const listed = [...own, ...skillBranchConditions(ev, own)];
    const conditions = listed.length ? listed.map((c: unknown[]) => normalizeCondition(c, races)) : null;
    const countBranches = countBranchSkills(ev, own);
    if (countBranches && conditions?.[countBranches.condition]?.type !== 'win_n_of') {
      throw new Error(`event ${String(ev.n)}: its skill branches need counts of a condition the model cannot count; decide how to score it before importing`);
    }
    const kind = conditions ? 'secret' : groupKind;
    const event = decodePageEvent(ev, kind, ++counters[kind]);
    out.push({
      ...event,
      ...(afterRace ? { afterRace: true as const } : {}),
      ...(conditions ? { conditions } : {}),
      ...(countBranches ? { countBranches } : {}),
    });
  };
  for (const group of CHAR_PAGE_GROUPS) for (const raw of pageEvents?.[group] ?? []) push(raw, GROUP_KIND[group], group === 'race');
  for (const raw of outfitPage?.version ?? []) push(raw, Array.isArray(raw?.c) && raw.c.length > 1 ? 'choice' : 'story', false);
  return out;
}

function normalizeCharacters(raw: RawTables, charEvents: PageSources['charEvents'], charEventsByCard: PageSources['charEventsByCard'], races: { name: string; raceId: number; year: number }[]) {
  const instances = new Map(raw.races.map((r) => [r.id, r]));
  const raceIdByName = new Map(races.map((r) => [r.name, r.raceId]));
  const goalsByChar = new Map();
  for (const entry of raw['ura-objectives'] ?? []) {
    const goals: { slot: number; required: number; races: Row[] }[] = [];
    for (const o of (entry.objectives ?? []) as Row[]) {
      if (o.cond_type !== RACE_OBJECTIVE || !o.races?.length || o.turn > SLOT_COUNT) continue;
      goals.push({ slot: o.turn - 1, required: Number(o.cond_value ?? 0), races: o.races.map((r: Row) => ({ raceId: r.id, name: r.name_en, distance: r.distance, surface: r.terrain === 2 ? 'dirt' : 'turf', grade: r.grade, fansNeeded: r.fans_needed ?? 0, fansGain: r.fans_gained ?? 0 })) });
    }
    // Route variants may repeat the same objective. Preserve distinct race choices, count repeated races once.
    const seen = new Set();
    const uniqueGoals = goals.map((g) => ({ ...g, races: g.races.filter((r) => {
      const key = `${g.slot}:${r.raceId}`;
      if (seen.has(key)) return false;
      seen.add(key); return true;
    }) })).filter((g) => g.races.length);
    goalsByChar.set(entry.char_id, uniqueGoals);
  }
  const out = [];
  for (const c of raw['character-cards']) {
    if (!c.release_en) continue;
    const aptitudes: Record<string, string> = {};
    APT_KEYS.forEach((k, i) => (aptitudes[k] = c.aptitude[i]));
    out.push({
      cardId: c.card_id,
      charId: c.char_id,
      name: c.name_en,
      title: c.title_en_gl ?? c.title ?? '',
      rarity: c.rarity,
      releaseEn: c.release_en,
      aptitudes,
      growth: c.stat_bonus,
      baseStats: c.base_stats,
      twoStarStats: c.two_star_stats ?? null,
      threeStarStats: c.three_star_stats ?? null,
      fourStarStats: c.four_star_stats ?? null,
      fiveStarStats: c.five_star_stats ?? null,
      innateSkills: ids(c.skills_innate),
      awakeningSkills: ids(c.skills_awakening_en ?? c.skills_awakening),
      eventSkills: ids(c.skills_event),
      uniqueSkills: ids(c.skills_unique),
      // shared events from the character's page; the outfit's own events from its page (the base outfit's page is the character's)
      events: normalizeCharEvents(charEvents[c.char_id], charEventsByCard[c.card_id] ?? charEvents[c.char_id],
        { instances, raceIdByName, goalRaces: goalRaceKeys(goalsByChar.get(c.char_id) ?? []), g1Runnings: g1Runnings(races, goalsByChar.get(c.char_id) ?? []) }),
      goals: goalsByChar.get(c.char_id) ?? [],
    });
  }
  return out.sort((a, b) => a.cardId - b.cardId);
}

const distanceCategory = (m: number) => (m <= 1400 ? 'sprint' : m <= 1800 ? 'mile' : m <= 2400 ? 'medium' : 'long');
/** Fans a first place gives, by race id, from the objectives data (the calendar's own fans_gain is an index into a fan table, not a count). */
function fansByRace(raw: RawTables) {
  const byId = new Map(), byIndex = new Map();
  for (const entry of raw['ura-objectives'] ?? []) for (const o of entry.objectives ?? []) for (const r of o.races ?? []) if (r.fans_gained) byId.set(r.id, r.fans_gained);
  const races = new Map(raw.races.map((r) => [r.id, r]));
  for (const cal of raw['ura-races'] ?? []) { const r = races.get(cal.instance); if (r && byId.has(r.race_id)) byIndex.set(cal.fans_gain, byId.get(r.race_id)); }
  return { byId, byIndex };
}
function normalizeRaces(raw: RawTables) {
  const races = new Map(raw.races.map((r) => [r.id, r]));
  const fans = fansByRace(raw);
  const out = [];
  for (const cal of raw['ura-races']) {
    const r = races.get(cal.instance);
    if (!r || r.grade !== G1_GRADE) continue;
    out.push({
      calendarId: cal.id,
      raceInstanceId: r.id,
      raceId: r.race_id,
      name: r.name_en,
      distance: r.distance,
      category: distanceCategory(r.distance),
      surface: r.terrain === 2 ? 'dirt' : 'turf',
      year: cal.year,
      month: cal.month,
      half: cal.half,
      fansNeeded: cal.fans_needed,
      // fans for a win: the objectives' count for this race, else the count of a race sharing the same fan-set index
      fansGain: fans.byId.get(r.race_id) ?? fans.byIndex.get(cal.fans_gain) ?? 0,
      unreleasedEn: Array.isArray(r.unreleased_servers) && r.unreleased_servers.includes('en'),
    });
  }
  return out.sort((a, b) => a.year - b.year || a.month - b.month || a.half - b.half || a.name.localeCompare(b.name));
}

const RANK_NAMES = ['G', 'G+', 'F', 'F+', 'E', 'E+', 'D', 'D+', 'C', 'C+', 'B', 'B+', 'A', 'A+', 'S', 'S+', 'SS', 'SS+'];
function normalizeRanks(raw: RawTables) {
  return raw['en/db-files/single_mode_rank'].map((r, i) => {
    let name;
    if (i < RANK_NAMES.length) name = RANK_NAMES[i];
    else {
      const j = i - RANK_NAMES.length; // UG, UG1..UG9, UF, UF1..UF9, ...
      const letter = 'GFEDCBAS'[Math.floor(j / 10)] ?? '?';
      const n = j % 10;
      name = `U${letter}${n === 0 ? '' : n}`;
    }
    return { id: r.id, name, min: r.min_value, max: r.max_value };
  });
}

// Scenario events whose options are tied to a character: pick a linked option while training that character or
// carrying one of her cards and the gold skill is hinted; otherwise the normal version. Codes: sl = linked
// character id, nl/nsl = the not-linked branch.
function normalizeScenarioEvents(raw: RawTables) {
  const evrew = raw['dict/evrew'];
  const out = [];
  for (const entry of raw['training_events/scenario']) {
    const scenarioId = entry[0];
    for (const group of entry.slice(1)) {
      for (const e of group) {
        if (!Array.isArray(e) || !Array.isArray(e[1])) continue;
        const choices = [];
        for (const ch of e[1]) {
          if (!Array.isArray(ch) || !Array.isArray(ch[1])) continue;
          const rw = ch[1].flatMap((id) => decodeRewards(evrew, id));
          const linked = rw.find((r) => r.t === 'sl');
          const skills = rw.filter((r) => r.t === 'sk').map((r) => r.d);
          if (linked && skills.length >= 2) choices.push({ linkedCharId: linked.d, goldSkill: skills[0], whiteSkill: skills[1] });
          else if (!linked && skills.length === 1 && e[1].some((c) => Array.isArray(c) && Array.isArray(c[1]) && c[1].flatMap((id) => decodeRewards(evrew, id)).some((r) => r.t === 'sl'))) choices.push({ linkedCharId: null, skill: skills[0] });
        }
        if (choices.some((c) => c.linkedCharId != null)) out.push({ scenarioId, eventId: e[0], strId: String(e[2]), choices });
      }
    }
  }
  return out;
}

function normalizeScenarios(raw: RawTables) {
  return raw.scenarios.filter((s) => s.start_en).map((s) => ({
    id: s.id, name: s.name_en, fullName: s.name_en_full ?? s.name_en, urlName: s.url_name,
    linkedChars: (s.scenario_linked_characters ?? []).map((c: Row) => ({ charId: c.char_id, name: c.name_en })),
    startEn: s.start_en,
  }));
}

async function normalize() {
  const raw = {} as RawTables;
  for (const key of STATIC_KEYS) raw[key] = await readJson(rawName(key));
  const eventNames = await readJsonOr(path.join(RAW, 'event-names.json'), {});
  const palGroupEvents = await readJsonOr(path.join(RAW, 'event-data-friend-group.json'), {});
  const uniqueTexts = await readJsonOr(path.join(RAW, 'unique-effect-texts.json'), {});
  const charEvents = await readJsonOr(path.join(RAW, 'char-events.json'), {});
  const charEventsByCard = await readJsonOr(path.join(RAW, 'char-events-by-card.json'), {});
  const pages = { eventNames, palGroupEvents, charEvents, charEventsByCard };
  validatePageRevisions(raw, pages, uniqueTexts, await readJsonOr(path.join(RAW, 'page-source-revisions.json'), undefined));
  validateGlobalPeriod(raw.scenarios, raw.skills);
  validateSourceTables(raw, pages);
  const cards = normalizeCards(raw, eventNames, palGroupEvents, uniqueTexts);
  const kita = cards.find((c) => c.id === 30028);
  const kitaLast = kita?.chainEvents[2]?.choices[0]?.outcomes.flat().some((r) => r.t === 'sk' && r.d === 200331);
  if (!kitaLast) throw new Error('event reward decoding self-check failed (Kitasan Black chain 3 should hint 200331)');
  const skills = normalizeSkills(raw);
  const races = normalizeRaces(raw);
  const characters = normalizeCharacters(raw, charEvents, charEventsByCard, races);
  const sw = characters.find((c) => c.charId === 1001);
  if (!sw?.events.some((e) => e.kind === 'secret' && e.conditions?.some((c) => c.type === 'win'))) throw new Error('character event decoding self-check failed (Special Week should have a secret event with a win condition)');
  const ranks = normalizeRanks(raw);
  const effects = normalizeSupportEffects(raw.support_effects);
  const scenarios = normalizeScenarios(raw);
  const scenarioEvents = normalizeScenarioEvents(raw);
  reconcileSources(raw, pages, { cards, skills, characters, races, ranks, effects, scenarios, scenarioEvents });
  await writeJson(path.join(OUT, 'scenario-events.json'), scenarioEvents);
  await writeJson(path.join(OUT, 'cards.json'), cards);
  await writeJson(path.join(OUT, 'skills.json'), skills);
  await writeJson(path.join(OUT, 'characters.json'), characters);
  await writeJson(path.join(OUT, 'races.json'), races);
  await writeJson(path.join(OUT, 'ranks.json'), ranks);
  await writeJson(path.join(OUT, 'effects.json'), effects);
  await writeJson(path.join(OUT, 'scenarios.json'), scenarios);
  const fetchMeta = path.join(RAW, 'fetch-meta.json');
  const previousMeta = path.join(OUT, 'meta.json');
  const fetchedAt = (await exists(fetchMeta)) ? (await readJson(fetchMeta)).fetchedAt : (await exists(previousMeta)) ? (await readJson(previousMeta)).fetchedAt : null;
  await writeJson(previousMeta, { fetchedAt, source: BASE, cards: cards.length, skills: skills.length, characters: characters.length, races: races.length });
  console.log(`cards ${cards.length}, skills ${skills.length}, characters ${characters.length}, G1 calendar entries ${races.length}`);
  return { cards, skills, characters };
}

/** Each image to download as [address, file under public/assets or an absolute path]; every id is checked before it names one. */
export function imageJobs({ cards, skills, characters }: Pick<Awaited<ReturnType<typeof normalize>>, 'cards' | 'skills' | 'characters'>): [string, string][] {
  const jobs: [string, string][] = [];
  const card = (id: unknown) => idSegment(id, 'support card id');
  for (const c of cards) jobs.push([`/images/umamusume/supports/support_card_s_${card(c.id)}.png`, `supports/${card(c.id)}.png`]);
  for (const c of cards.filter(c => c.rarity !== 'R')) jobs.push([`https://media.gametora.com/umamusume/supports/full/small/${card(c.id)}.png`, path.join(RAW, 'scanner-artwork', `${card(c.id)}.png`)]);
  for (const c of characters) {
    const charId = idSegment(c.charId, 'character id'), cardId = idSegment(c.cardId, 'character card id');
    jobs.push([`/images/umamusume/characters/thumb/chara_stand_${charId}_${cardId}.png`, `characters/${cardId}.png`]);
  }
  for (const r of [1, 2, 3]) jobs.push([`/images/umamusume/icons/utx_txt_rarity_0${r}.png`, `icons/rarity_${r}.png`]);
  jobs.push(['/images/umamusume/icons/hint.png', 'icons/hint.png']);
  for (const [i, t] of ['speed', 'stamina', 'power', 'guts', 'wit', 'pal', 'group'].entries()) jobs.push([`/images/umamusume/icons/utx_ico_obtain_0${i}.png`, `icons/type_${t}.png`]);
  jobs.push(['/images/umamusume/ui/sp.png', 'icons/sp.png']);
  // Skill icons only for skills that some Global card or character can give.
  const usedIcons = new Set<unknown>();
  const skillById = new Map(skills.map((s) => [s.id, s]));
  const add = (id: number) => { const s = skillById.get(id); if (s?.iconId) usedIcons.add(s.iconId); };
  for (const c of cards) { c.hintSkills.forEach(add); c.eventSkills.forEach(add); }
  for (const c of characters) { c.innateSkills.forEach(add); c.awakeningSkills.forEach(add); c.eventSkills.forEach(add); }
  for (const s of skills) if (!s.unreleasedEn && s.iconId && isNormalOrGold(s)) usedIcons.add(s.iconId);
  for (const ic of usedIcons) { const icon = idSegment(ic, 'skill icon id'); jobs.push([`/images/umamusume/skill_icons/utx_ico_skill_${icon}.png`, `skills/${icon}.png`]); }
  return jobs;
}

async function fetchImages(gametora: SourceHost, norm: Awaited<ReturnType<typeof normalize>>, force: boolean) {
  let done = 0, skipped = 0, missing = 0;
  for (const [src, dst] of imageJobs(norm)) {
    const file = path.resolve(ASSETS, dst);
    if (!force && (await exists(file))) { skipped++; continue; }
    if (await fetchTo(gametora, src.startsWith('https://') ? src : BASE + src, file, 'png', pngFile, true)) done++;
    else { missing++; console.warn('missing', src); }
  }
  console.log(`images: downloaded ${done}, already present ${skipped}, missing ${missing}`);
}

if (import.meta.main) {
  await runMain(async () => {
    const args = process.argv.slice(2);
    const unknown = args.find((a) => !(OPTIONS as readonly string[]).includes(a));
    if (unknown) throw new Error(`Unknown option ${unknown}. Run with --help for the options.`);
    if (args.includes('--help')) { console.log(USAGE); return; }
    const force = args.includes('--force'), missionsOnly = args.includes('--missions-only');
    if (args.includes('--offline')) {
      await normalizeMissions();
      if (!missionsOnly) await normalize();
      return;
    }
    await withSourceRun(async (run) => {
      const gametora = openGameTora(run, { purpose: 'fetch' });
      let images = false;
      try {
        await fetchStatic(gametora, { force, missionsOnly });
        if (!missionsOnly) await fetchEventPages(gametora, { force });
        await normalizeMissions();
        if (!missionsOnly) {
          const norm = await normalize();
          if (!args.includes('--no-images')) { await fetchImages(gametora, norm, force); images = true; }
        }
      } finally {
        console.log(`GameTora requests made: ${gametora.requests}`);
      }
      if (images) {
        const { buildScannerArtwork } = await import('./scanner-artwork.ts');
        await buildScannerArtwork(ROOT);
      }
    });
  });
}

export { normalizeCards, normalizeSkills, normalizeCharacters, normalizeRaces, normalizeRanks, normalizeScenarios, normalizeScenarioEvents };
