import { test } from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';
import { loadData } from '../src/data.ts';
import scenariosJson from '../data/scenarios.json' with { type: 'json' };
import { DEFAULT_SETTINGS } from '../src/settings.ts';
import { GRANDMASTERS, GRANDMASTERS_GODDESS_EVENT, GRANDMASTERS_REWARD_SKILLS, OUR_GRAND_CONCERT, SCENARIO_CARD_SCALE, SCENARIO_FINALE_FANS, SCENARIO_LINK_CHAR, SCENARIO_NAME, SCENARIO_STAT_CAPS, SUPPORTED_SCENARIOS } from '../src/model/rules.ts';
import { predictDeck } from '../src/model/stats.ts';
import { defaultOption, resolveTarget, scenarioCompletionSources, scenarioOptions, scenarioSources } from '../src/model/sparks.ts';
import { defaultPins, scenarioLinkCardIds } from '../src/state.ts';

const data = loadData();
const scenarios = scenariosJson as { id: number; linkedChars: { charId: number }[] }[];
const concert = { ...DEFAULT_SETTINGS, scenarioId: OUR_GRAND_CONCERT };
const masters = { ...DEFAULT_SETTINGS, scenarioId: GRANDMASTERS };

test('every supported scenario has a name, stat caps, its own races, a card scale and a linked card in the data', () => {
  for (const id of SUPPORTED_SCENARIOS) {
    assert.ok(SCENARIO_NAME[id], `name of scenario ${id}`);
    assert.equal(SCENARIO_STAT_CAPS[id]?.length, 5);
    assert.ok(SCENARIO_FINALE_FANS[id]);
    assert.ok(SCENARIO_CARD_SCALE[id]);
    assert.ok(must(scenarios.find((s) => s.id === id)).linkedChars.some((c) => c.charId === SCENARIO_LINK_CHAR[id]), `linked character of scenario ${id}`);
    assert.ok(scenarioLinkCardIds(data, id).length > 0, `a linked card for scenario ${id}`);
  }
  assert.deepEqual(defaultPins(data), [scenarioLinkCardIds(data, DEFAULT_SETTINGS.scenarioId)[0]]);
  assert.equal(must(data.cardById.get(scenarioLinkCardIds(data, GRANDMASTERS)[0]!)).type, 'group');
});

test('Grandmasters keeps the fitted card stats and scales card skill points', () => {
  const deck = data.cards.filter((c) => c.rarity === 'SSR').slice(0, 6).map((card) => ({ card, lb: 4 }));
  const a = predictDeck(deck, null, 28, 'balanced', 0, data.model, concert);
  const b = predictDeck(deck, null, 28, 'balanced', 0, data.model, masters);
  assert.deepEqual(b.cardStats, a.cardStats);
  assert.ok(Math.abs(b.cardSp - a.cardSp * SCENARIO_CARD_SCALE[GRANDMASTERS]!.sp) < 1e-9);
  assert.ok(b.cardSp < a.cardSp);
  assert.deepEqual(b.eventStats, a.eventStats, 'career rewards reuse the Our Grand Concert baseline');
});

test('the goddess choice offers each goddess blessing and takes the top option unless another is listed', () => {
  const options = scenarioOptions(data, masters, new Set());
  assert.deepEqual(options.map((o) => o.skillId), GRANDMASTERS_GODDESS_EVENT.options.map((o) => o.white));
  assert.deepEqual(options.map((o) => o.event.optionIndex), [0, 1, 2]);
  assert.ok(options.every((o) => o.event.key === options[0]!.event.key && defaultOption(o.event) === 0));
  for (const o of GRANDMASTERS_GODDESS_EVENT.options) {
    const gold = must(data.skillById.get(o.gold)), white = must(data.skillById.get(o.white));
    assert.ok(gold.versions.includes(o.white) && white.versions.includes(o.gold), `${gold.name} and ${white.name} are one family`);
  }
  const sun = must(resolveTarget(GRANDMASTERS_GODDESS_EVENT.options[0]!.white, data));
  const [source] = scenarioSources(sun, options, data, { ...masters, scenarioPickRate: 0.75 });
  assert.equal(must(source).pObtain, 0.75);
  assert.equal(scenarioSources(sun, scenarioOptions(data, concert, new Set()), data, concert).length, 0, 'not offered in Our Grand Concert');
});

test('Grandmasters hints its two conditional rewards at the reward rate, and Our Grand Concert does not', () => {
  for (const skillId of Object.values(GRANDMASTERS_REWARD_SKILLS)) {
    const target = must(resolveTarget(skillId, data));
    const sources = scenarioCompletionSources(target, data, { ...masters, grandmastersRewardRate: 0.6 });
    assert.deepEqual(sources.map((s) => [s.skillId, s.pObtain, s.isChoice]), [[skillId, 0.6, false]]);
    assert.equal(scenarioCompletionSources(target, data, concert).length, 0);
  }
});
