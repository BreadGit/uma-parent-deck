// Fetches English event names for each Global support card from GameTora's per-card page JSON, and the full
// event data of each Global character from her page JSON (the static feed has neither names nor the grouping
// into story, choice, outing and secret events, nor the secret events' race conditions).
// One request per card and per character outfit, through the run's GameTora host, cached in data/raw/event-names.json,
// data/raw/char-events.json and data/raw/char-events-by-card.json. A page is fetched again when its card or its own
// static feed events change. `npm run fetch` calls fetchEventPages; run this file alone to refresh only the pages
// (--help lists the options).
import path from 'node:path';
import { GAMETORA, utf8Text, type Expect } from './source-request.ts';
import { runMain, withSourceRun } from './source-switch.ts';
import type { SourceHost } from './source-host.ts';
import { buildIdSegment, idSegment, openGameTora, requestGameTora, slugSegment } from './gametora-request.ts';
import { readJson, readJsonOr, writeJson } from './json-file.ts';
import { pageCacheMatches, pageRevision, pageInputs, pageEvents, PAGE_SOURCE_FILES, uniqueEffectText, UNLOCK_LINE, type PageCard, type PageRevision } from './page-cache.ts';
import { isCompoundUniqueEffect } from '../src/model/rules.ts';

// The rows of GameTora's static feed this script reads, and the validated event data of a page.
interface RawSupport { support_id: number; char_id: number; type: string; url_name: string; release_en?: string; unique?: { effects: { type: number }[] } }
interface RawCharacterCard { card_id: number; char_id: number; url_name: string; release_en?: string }
type PageEvents = ReturnType<typeof pageEvents>;

const BASE = GAMETORA.base;
const ROOT = path.resolve(import.meta.dirname, '..');
const RAW = path.join(ROOT, 'data', 'raw');
const OUT = path.join(RAW, 'event-names.json');
const REVISION_OUT = path.join(RAW, 'page-source-revisions.json');

/** A page's JSON payload, or its HTML. */
const json = (bytes: Buffer): any => JSON.parse(utf8Text(bytes));
const html = (bytes: Buffer) => utf8Text(bytes);

/** Requests and caches the event pages of every Global support card and character outfit whose cache is not current. */
export async function fetchEventPages(gametora: SourceHost, { force = false }: { force?: boolean } = {}) {
  const revisions: Record<string, PageRevision> = await readJsonOr(REVISION_OUT, {});
  const inputFor = pageInputs(Object.fromEntries(await Promise.all(PAGE_SOURCE_FILES.map(async (key) => [key, await readJson(path.join(RAW, `${key}.json`))]))));
  const current = (key: string, card: PageCard, payload: unknown) => !force && pageCacheMatches(revisions[key], inputFor(key, card), payload);
  const remember = (key: string, card: PageCard, payload: unknown) => { revisions[key] = pageRevision(inputFor(key, card), payload); };

  async function fetchPage<T>(url: string, expect: Expect, read: (bytes: Buffer) => T): Promise<T> {
    const answer = await requestGameTora(gametora, url, expect, read);
    if (!answer.found) throw new Error(`no page at ${url}`);
    return answer.value;
  }

  const buildId = () => fetchPage(`${BASE}/umamusume/supports`, 'html', (bytes) => {
    const m = html(bytes).match(/"buildId":"([^"]+)"/);
    if (!m) throw new Error('buildId not found');
    return buildIdSegment(m[1]);
  });

  const FULL = path.join(RAW, 'event-data-friend-group.json'); // full event data for Pal and Group cards (their outings are not in the static feed)
  const supports: RawSupport[] = await readJson(path.join(RAW, 'support-cards.json'));
  const cards = supports.filter((c) => c.release_en).map((c) => (idSegment(c.support_id, 'support card id'), idSegment(c.char_id, 'character id'), slugSegment(c.url_name, 'support card page name'), c));
  const names: Record<number, { chain: string[]; random: string[]; special: string[]; dates: string[] }> = await readJsonOr(OUT, {});
  const full: Record<number, PageEvents> = await readJsonOr(FULL, {});
  const isPalGroup = (c: RawSupport) => c.type === 'friend' || c.type === 'group';
  const supportPayload = (c: RawSupport) => ({ names: names[c.support_id], ...(isPalGroup(c) ? { full: full[c.support_id] } : {}) });
  const todo = cards.filter((c) => !names[c.support_id] || (isPalGroup(c) && !full[c.support_id]) || !current(`support:${c.support_id}`, c, supportPayload(c)));
  async function saveSupports() { await writeJson(OUT, names); await writeJson(FULL, full); await writeJson(REVISION_OUT, revisions); }
  console.log(`${todo.length} cards to fetch (${cards.length - todo.length} cached)`);
  if (todo.length) {
    const id = await buildId();
    let n = 0;
    for (const c of todo) {
      const en = await fetchPage(`${BASE}/_next/data/${id}/umamusume/supports/${c.url_name}.json`, 'json', (bytes) => pageEvents(json(bytes).pageProps?.eventData?.en, 'support', `support ${c.support_id}`));
      // pageEvents has checked that every event group is a list of named events.
      const pick = (events: unknown) => ((events ?? []) as { n: string }[]).map((e) => e.n);
      // Group cards keep their chain events under "special" instead of "arrows".
      const chain = pick(en.arrows).length ? pick(en.arrows) : pick(en.special);
      names[c.support_id] = { chain, random: pick(en.random), special: pick(en.special), dates: pick(en.dates) };
      if (isPalGroup(c)) full[c.support_id] = en;
      remember(`support:${c.support_id}`, c, supportPayload(c));
      if (++n % 20 === 0) { await saveSupports(); console.log(`${n}/${todo.length}`); }
    }
    await saveSupports();
  }
  console.log('done', Object.keys(names).length);

  // Characters: one page per character (the first Global outfit's page carries the character's events).
  const CHAR_OUT = path.join(RAW, 'char-events.json');
  const characterCards: RawCharacterCard[] = await readJson(path.join(RAW, 'character-cards.json'));
  const charCards = characterCards.filter((c) => c.release_en)
    .map((c) => (idSegment(c.card_id, 'character card id'), idSegment(c.char_id, 'character id'), slugSegment(c.url_name, 'character page name'), c))
    .sort((a, b) => a.card_id - b.card_id);
  const firstOutfit = new Map<number, RawCharacterCard>();
  for (const c of charCards) if (!firstOutfit.has(c.char_id)) firstOutfit.set(c.char_id, c);
  const charEvents: Record<number, PageEvents> = await readJsonOr(CHAR_OUT, {});
  const charTodo = [...firstOutfit.values()].filter((c) => !current(`character:${c.char_id}`, c, charEvents[c.char_id]));
  console.log(`${charTodo.length} characters to fetch (${firstOutfit.size - charTodo.length} cached)`);
  if (charTodo.length) {
    const id = await buildId();
    let n = 0;
    for (const c of charTodo) {
      const en = await fetchPage(`${BASE}/_next/data/${id}/umamusume/characters/${c.url_name}.json`, 'json', (bytes) => pageEvents(json(bytes).pageProps?.eventData?.en, 'character', `character ${c.char_id}`));
      charEvents[c.char_id] = en;
      remember(`character:${c.char_id}`, c, en);
      if (++n % 20 === 0) { await writeJson(CHAR_OUT, charEvents); await writeJson(REVISION_OUT, revisions); console.log(`${n}/${charTodo.length}`); }
    }
    await writeJson(CHAR_OUT, charEvents);
    await writeJson(REVISION_OUT, revisions);
  }
  console.log('characters done', Object.keys(charEvents).length);

  // Alternate outfits: their own page carries the outfit's events, which the base page lacks. Keyed by card id.
  const CARD_OUT = path.join(RAW, 'char-events-by-card.json');
  const byCard: Record<number, PageEvents> = await readJsonOr(CARD_OUT, {});
  const altTodo = charCards.filter((c) => firstOutfit.get(c.char_id) !== c && !current(`outfit:${c.card_id}`, c, byCard[c.card_id]));
  console.log(`${altTodo.length} alternate outfits to fetch (${charCards.length - firstOutfit.size - altTodo.length} cached)`);
  if (altTodo.length) {
    const id = await buildId();
    let n = 0;
    for (const c of altTodo) {
      const en = await fetchPage(`${BASE}/_next/data/${id}/umamusume/characters/${c.url_name}.json`, 'json', (bytes) => pageEvents(json(bytes).pageProps?.eventData?.en, 'character', `outfit ${c.card_id}`));
      byCard[c.card_id] = en;
      remember(`outfit:${c.card_id}`, c, en);
      if (++n % 10 === 0) { await writeJson(CARD_OUT, byCard); await writeJson(REVISION_OUT, revisions); console.log(`${n}/${altTodo.length}`); }
    }
    await writeJson(CARD_OUT, byCard);
    await writeJson(REVISION_OUT, revisions);
  }
  console.log('outfits done', Object.keys(byCard).length);

  // Compound unique effects (types 100 and up) have no definition in the static feed; GameTora renders their text
  // on the card page from the same payload. Keep that rendered text per card so the tool can show and decode it.
  const UNIQUE_OUT = path.join(RAW, 'unique-effect-texts.json');
  const uniqueTexts: Record<number, string> = await readJsonOr(UNIQUE_OUT, {});
  // Older caches can hold only the UNLOCK_LINE as the text; refetch those.
  const compound = cards.filter((c) => {
    const text = uniqueTexts[c.support_id];
    return c.release_en && c.unique?.effects.some((u) => isCompoundUniqueEffect(u.type)) && (!text || UNLOCK_LINE.test(text) || !current(`unique:${c.support_id}`, c, text));
  });
  console.log(`${compound.length} compound unique effects to fetch (${Object.keys(uniqueTexts).length} cached)`);
  for (const c of compound) {
    uniqueTexts[c.support_id] = await fetchPage(`${BASE}/umamusume/supports/${c.url_name}`, 'html', (bytes) => uniqueEffectText(html(bytes)));
    remember(`unique:${c.support_id}`, c, uniqueTexts[c.support_id]);
  }
  await writeJson(UNIQUE_OUT, uniqueTexts);
  await writeJson(REVISION_OUT, revisions);
  console.log('unique texts done', Object.keys(uniqueTexts).length);
}

const USAGE = `Usage: node scripts/fetch-event-names.ts [--force]
Downloads the GameTora event pages of support cards and character outfits whose cached copy is not current.
--force  downloads every page again.`;

if (import.meta.main) {
  await runMain(async () => {
    const args = process.argv.slice(2);
    const unknown = args.find((a) => a !== '--force' && a !== '--help');
    if (unknown) throw new Error(`Unknown option ${unknown}. Run with --help for the options.`);
    if (args.includes('--help')) { console.log(USAGE); return; }
    await withSourceRun(async (run) => {
      const gametora = openGameTora(run, { purpose: 'fetch' });
      try { await fetchEventPages(gametora, { force: args.includes('--force') }); }
      finally { console.log(`GameTora requests made: ${gametora.requests}`); }
    });
  });
}
