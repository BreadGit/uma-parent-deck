import { FOCUSES, isPlainObject, RARITIES, STATS, type Focus, type Rarity } from './types.ts';
import { LABEL } from './ui/copy.ts';
import { BLUE_SPARK_INSPIRATION_RANGE_BY_STARS, GRANDMASTERS, isLimitBreak, OUR_GRAND_CONCERT, SUPPORTED_SCENARIOS, WHITE_GENERATION_BANDS, UE_RANK_MIN_SCORE } from './model/rules.ts';

/** Per rarity: null uses the inventory; a number assumes every card of that rarity is owned at that LB. */
export type InventoryOverrides = Record<Rarity, number | null>;

export interface Settings {
  goalTieTolerance: number;
  winThreshold: number;          // include a G1 when P(win) >= this
  focus: Focus;
  inventoryOverrides: InventoryOverrides;
  affinity: number;
  hintBase: number;
  hintScale: number;
  hintTurnsShare: number;
  chainRatesSSR: number[];
  chainRatesSR: number[];
  randomEventRate: number;
  palChainRate: number;
  groupOutingRate: number;
  groupFinaleRate: number;
  specialEventRate: number;
  scenarioPickRate: number;
  scenarioSongsRate: number;
  grandmastersRewardRate: number;
  concertGreatSuccessRate: number;
  charStoryEventRate: number;
  charOutingRate: number;
  charUndecodedEventRate: number;
  charConditionFallbackRate: number;
  scenarioId: number;
  goldRollStat: number;
  goldSparkRate: number;
  circleSparkRate: number;
  whiteSparkRate: number;
  pinkInspirationRates: number[];
  whiteStarsBelowB: number[];
  whiteStarsUE: number[];
  whiteSparkInheritRates: number[];
  lineageSparkMultiplier: number;
  blueInspirationGainMean: number[];
  raceScenarioSparkStats: number[];
  uniqueAprilBondRate: number;
  lossPenalty: number;
  skillScoreSd: number;
  skillRatingShare: number;      // of the best-case rating of bought skills
  totalTurnsOverride: number | null;
}

/**
 * Logged bought-skill rating over the best case the estimate buys with the SP it predicts for the run's setup, over the
 * user's Grandmasters runs that bought skills: their count, mean and range, rounded to whole percentages.
 * calibration.test.ts recomputes it.
 */
export const SKILL_RATING_SHARE_RECORD = { runs: 11, mean: 0.96, low: 0.86, high: 1.1 } as const;

export const SKILL_SCORE_SD_RECORD = { runs: 11, sd: 240 } as const;

export const GRANDMASTERS_SKILL_RATING_BY_RACES = { min: 12, max: 28, multiplierAtMin: 1.16155, multiplierPerRace: -0.01447 } as const;

export function skillRatingShareForRun(settings: Pick<Settings, 'scenarioId' | 'skillRatingShare'>, races: number): number {
  const { scenarioId, skillRatingShare } = settings;
  if (scenarioId !== GRANDMASTERS) return skillRatingShare;
  const { min, max, multiplierAtMin, multiplierPerRace } = GRANDMASTERS_SKILL_RATING_BY_RACES;
  const withinFit = Math.max(min, Math.min(max, races));
  return skillRatingShare * (multiplierAtMin + multiplierPerRace * (withinFit - min));
}

export const DEFAULT_SETTINGS: Settings = {
  goalTieTolerance: 0.02,
  winThreshold: 0.8,
  focus: 'stamina',
  inventoryOverrides: { R: 4, SR: null, SSR: null },
  affinity: 150,
  hintBase: 0.07,
  hintScale: 0.75,
  hintTurnsShare: 0.4,
  chainRatesSSR: [0.69, 0.36, 0.12],
  chainRatesSR: [0.74, 0.35],
  randomEventRate: 0.5,
  palChainRate: 0.97,
  groupOutingRate: 0.9,
  groupFinaleRate: 0.85,
  specialEventRate: 0,
  scenarioPickRate: 1,
  scenarioSongsRate: 0.9,
  grandmastersRewardRate: 1,
  concertGreatSuccessRate: 1,
  charStoryEventRate: 1,
  charOutingRate: 0.5,
  charUndecodedEventRate: 0.5,
  charConditionFallbackRate: 0.5,
  scenarioId: GRANDMASTERS,
  goldRollStat: 700,
  goldSparkRate: 0.4,
  circleSparkRate: 0.25,
  whiteSparkRate: 0.2,
  pinkInspirationRates: [0.01, 0.03, 0.05],
  whiteStarsBelowB: [0.9, 0.1, 0],
  whiteStarsUE: [0.175, 0.7, 0.125],
  whiteSparkInheritRates: [0.03, 0.06, 0.09],
  lineageSparkMultiplier: 1.1,
  blueInspirationGainMean: [5.5, 10.5, 18.5],
  raceScenarioSparkStats: [9, 2, 0, 11, 1],
  uniqueAprilBondRate: 1,
  lossPenalty: 0,
  skillScoreSd: SKILL_SCORE_SD_RECORD.sd,
  skillRatingShare: SKILL_RATING_SHARE_RECORD.mean,
  totalTurnsOverride: null,
};

/** Settings edited on the main page, kept when the advanced panel is reset. */
export const MAIN_PAGE_SETTINGS = ['winThreshold', 'focus', 'scenarioId'] as const satisfies readonly (keyof Settings)[];

/** What each setting accepts. Values that fail the spec are rejected in favour of the current value. */
export type SettingSpec =
  | { kind: 'number'; min: number; max: number }
  | { kind: 'number-or-null'; min: number; max: number }
  | { kind: 'list'; length: number; min: number; max: number; sum?: number; nonIncreasing?: boolean; bounds?: readonly (readonly [number, number])[] } // bounds: each entry's own range, inside min..max
  | { kind: 'enum'; values: readonly (string | number)[] }   // the saved value must be one of these, same type included
  | { kind: 'inventory-overrides' };
const rate: SettingSpec = { kind: 'number', min: 0, max: 1 };
const odds: SettingSpec = { kind: 'list', length: 3, min: 0, max: 1 };
/** Chain stage reach chances: reaching a stage needs every stage before it. */
const chainReach = (length: number): SettingSpec => ({ kind: 'list', length, min: 0, max: 1, nonIncreasing: true });
/** A blue spark's inspiration roll range for 1, 2 and 3 stars. */
const BLUE_ROLL_RANGES = BLUE_SPARK_INSPIRATION_RANGE_BY_STARS.slice(1);
const starDistribution: SettingSpec = { ...odds, sum: 1 };
/** The race count the stat model was measured at; a total-turn override below it would scale card stats by zero or a negative number. */
export const RACES_REFERENCE = 28;
export const SETTING_SPEC: Record<keyof Settings, SettingSpec> = {
  winThreshold: rate,
  focus: { kind: 'enum', values: FOCUSES },
  inventoryOverrides: { kind: 'inventory-overrides' },
  affinity: { kind: 'number', min: 0, max: 1000 },
  hintBase: rate,
  hintScale: { kind: 'number', min: 0, max: 10 },
  hintTurnsShare: rate,
  chainRatesSSR: chainReach(3),
  chainRatesSR: chainReach(2),
  randomEventRate: rate,
  palChainRate: rate,
  groupOutingRate: rate,
  groupFinaleRate: rate,
  specialEventRate: rate,
  scenarioPickRate: rate,
  scenarioSongsRate: rate,
  grandmastersRewardRate: rate,
  concertGreatSuccessRate: rate,
  charStoryEventRate: rate,
  charOutingRate: rate,
  charUndecodedEventRate: rate,
  charConditionFallbackRate: rate,
  scenarioId: { kind: 'enum', values: SUPPORTED_SCENARIOS },
  goldRollStat: { kind: 'number', min: 0, max: 2500 },
  goalTieTolerance: rate,
  goldSparkRate: rate,
  circleSparkRate: rate,
  whiteSparkRate: rate,
  pinkInspirationRates: odds,
  whiteStarsBelowB: starDistribution,
  whiteStarsUE: starDistribution,
  whiteSparkInheritRates: odds,
  lineageSparkMultiplier: { kind: 'number', min: 0, max: 10 },
  blueInspirationGainMean: { kind: 'list', length: 3, min: Math.min(...BLUE_ROLL_RANGES.map(([low]) => low)), max: Math.max(...BLUE_ROLL_RANGES.map(([, high]) => high)), bounds: BLUE_ROLL_RANGES },
  raceScenarioSparkStats: { kind: 'list', length: STATS.length, min: 0, max: 200 },
  uniqueAprilBondRate: rate,
  lossPenalty: { kind: 'number', min: 0, max: 10000 },
  skillScoreSd: { kind: 'number', min: 0, max: 100000 },
  skillRatingShare: { kind: 'number', min: 0, max: 2 },
  totalTurnsOverride: { kind: 'number-or-null', min: RACES_REFERENCE + 1, max: 200 },
};

const inRange = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

export function isValidSetting(key: keyof Settings, value: unknown): boolean {
  const spec = SETTING_SPEC[key];
  switch (spec.kind) {
    case 'number': return inRange(value, spec.min, spec.max);
    case 'number-or-null': return value === null || inRange(value, spec.min, spec.max);
    case 'list': return Array.isArray(value) && value.length === spec.length && value.every((v) => inRange(v, spec.min, spec.max))
      && (spec.sum === undefined || Math.abs(value.reduce((sum, p) => sum + p, 0) - spec.sum) < 1e-9)
      && (!spec.nonIncreasing || value.every((v, i) => i === 0 || v <= value[i - 1]!))
      && (!spec.bounds || value.every((v, i) => inRange(v, spec.bounds![i]![0], spec.bounds![i]![1])));
    case 'enum': return (typeof value === 'string' || typeof value === 'number') && spec.values.includes(value);
    case 'inventory-overrides': return isPlainObject(value) && RARITIES.every((r) => value[r] === null || isLimitBreak(value[r]));
  }
}

/** Undefined when the value fails the spec. */
export function parseSetting(key: keyof Settings, raw: string): Settings[keyof Settings] | undefined {
  const spec = SETTING_SPEC[key];
  let value: unknown;
  switch (spec.kind) {
    case 'enum': value = spec.values.find((v) => String(v) === raw); break; // the spec's own value, so a numeric enum parses to a number
    case 'number-or-null': value = raw === '' ? null : Number(raw); break;
    case 'number': value = raw.trim() === '' ? NaN : Number(raw); break;
    case 'list': value = raw.split(/[,\s]+/).filter(Boolean).map(Number); break;
    case 'inventory-overrides': return undefined; // each rarity has its own select
  }
  return isValidSetting(key, value) ? (value as Settings[keyof Settings]) : undefined;
}

export function sanitizeSettings(saved: Partial<Record<keyof Settings, unknown>>): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const v = saved[key];
    if (v !== undefined && isValidSetting(key, v)) (out as unknown as Record<string, unknown>)[key] = v;
  }
  return structuredClone(out);
}

const blueRolls = BLUE_ROLL_RANGES.map(([low, high]) => `${low} and ${high}`);
const blueRollPhrase = `${blueRolls.slice(0, -1).join(', ')}, and ${blueRolls.at(-1)}`;

/** Text for each supported scenario, keyed by scenario id. */
type PerScenario = Record<number, string>;
const groupMeasured = (event: string) => `The only measurement is Progenitors and Guides in Grandmasters, where 5 of 5 logged runs gave ${event}.`;
const concertUnmeasured = 'Nobody has measured it in Our Grand Concert.';
const totalTurns = (scaled: string, sp: string) => `Total career turns used to scale ${scaled} by races run, as (T - races) / (T - ${RACES_REFERENCE}).${sp} Blank uses the value fitted from the 28-race and 23-race measurements. Values of ${RACES_REFERENCE} or less are rejected because they would divide by zero or flip the sign.`;
const aprilBond = (fansCounted: string, evidence: string) => `The unique skill gains a level at three fan checks: Senior early February (60,000 fans), early April (70,000 fans and a green bond with the chairperson) and late December (120,000 fans); dirt-oriented trainees need 40,000 / 60,000 / 80,000. Fans include ${fansCounted}. Finales arrive too late for these checks. The April bond check is not predicted, so this is the chance it passes: it passed in ${evidence} whose rating shows the unique skill level (docs/umamusume/refs/independent-training-scenarios.md).`;

function skillScoreSdHelp(): PerScenario {
  const what = 'Uncertainty (standard deviation) of the skill part of the rank score, added to the spread of the stat score.';
  const measured = (logged: string) => `The default, ${SKILL_SCORE_SD_RECORD.sd}, makes the rating misses of ${SKILL_SCORE_SD_RECORD.runs} of the user's logged ${logged} that bought skills one predicted standard deviation on average. It covers both run-to-run variation and the model's error for a setup it has not seen.`;
  return {
    [OUR_GRAND_CONCERT]: `${what} ${measured('runs in another scenario')} ${concertUnmeasured}`,
    [GRANDMASTERS]: `${what} ${measured('Grandmasters runs')} Each run's setup is left out of the race-count fit when its miss is measured.`,
  };
}

function skillRatingShareHelp(): PerScenario {
  const { runs, mean, low, high } = SKILL_RATING_SHARE_RECORD;
  const percent = (share: number) => `${Math.round(share * 100)}%`;
  const what = 'Scales the modeled rating from purchased skills. The model spends estimated SP on the best value it finds, and actual hints, prices and purchases vary. The unique skill is scored separately.';
  const measured = (logged: string) => `The default, ${mean}, is the mean over ${runs} of the user's logged ${logged} that bought skills, which got ${percent(low)} to ${percent(high)} of the best case for their setup.`;
  return {
    [OUR_GRAND_CONCERT]: `${what} ${measured('runs in another scenario')} ${concertUnmeasured}`,
    [GRANDMASTERS]: `${what} ${measured('Grandmasters runs')} The final share also varies with total races, including finales. The adjustment uses replays of the same runs with white-spark lineage blank and holds at the nearest measured count outside ${GRANDMASTERS_SKILL_RATING_BY_RACES.min} to ${GRANDMASTERS_SKILL_RATING_BY_RACES.max} races.`,
  };
}

/**
 * User-facing note per advanced setting: what it does and where the default comes from. A setting whose meaning or
 * evidence differs by scenario has one note per scenario; read notes through settingHelp().
 */
export const SETTING_HELP: Partial<Record<keyof Settings, string | PerScenario>> = {
  inventoryOverrides: 'Use inventory keeps imported or individually entered ownership and limit breaks. An override assumes every card of that rarity is owned at the chosen LB, even cards marked not owned. Stored inventory values stay intact and return when the override is disabled.',
  concertGreatSuccessRate: 'Assumed chance of great success for each promotional concert and an ordinary final concert. Independent-training rates are unmeasured. Fan rewards use mee1080/umasim manual JP observations, without a deck Fan Bonus on concerts. The 18-song setting approximates the chance of the special final concert (9,000 fans); the source also requires two new songs in the final period.',
  goalTieTolerance: 'How much required-goal chance you will trade for more preferred sparks on successful parents. A fraction, not percentage points: for example, 0.02 allows a 2% relative difference. If the best chance found is 10%, decks at 9.8% or above can win on preferred extras. Zero allows only exact ties. Larger values give preferred sparks more influence. This is a preference, not a measure of model accuracy.',
  affinity: "Individual affinity score assumed for each of the six umas in the lineage (two parents, four grandparents). A blue or white spark procs at an inspiration event at its base chance times (1 + score/100), so 150 makes every blue spark proc. The game never shows individual scores, only their sum as ◎ (over 150), ○ (over 50) or △, and a ◎ made of six weak links procs far less than 150 each would; a compatibility calculator (GameTora, umaishow) gives the individual values. The per-uma value is an assumption, not an observed score.",
  hintBase: 'Chance per turn that a card standing on a facility shows a hint, before Hint Frequency. Based on a 1,024-turn manual-play sample (GameWith measured 6 to 9%). Nobody has measured hint pickup in independent training, so the whole hint model is an estimate. Availability allows zero or repeated pickups using a Poisson count model, with each pickup choosing uniformly from the card\'s hint skills.',
  hintScale: 'Multiplier on the whole hint model for independent training, where hint pickup is unmeasured. The initial scale was chosen to approximate the 8 hints per deck fujikiseki measured in manual runs. Prioritized skills are assumed not to change which training hints the run takes. uma.guide says the game "targets those Skill Hints", but the game and its guides also call event rewards and card effects hints, no other reference repeats the claim, and nobody has measured it.',
  hintTurnsShare: 'Fraction of training turns a given card is on the facility being trained. The initial estimate blended the ~18% appearance rate with the AI favouring facilities where cards are. Unmeasured in independent training.',
  chainRatesSSR: 'Chance that an SSR card reaches chain event 1, 2 and 3 in an independent-training run. Each stage needs the one before it, so a skill offered by two stages is counted once. An earlier outcome that GameTora marks as ending the chain stops the later stages, so the option the run takes there lowers their chance further. Based on 102 Loopacord runs with one 23-race deck, whose cards have no such outcome. Applying those rates to other decks and schedules is an assumption.',
  chainRatesSR: 'Chance that an SR card reaches chain event 1 and 2 when no earlier outcome ends the chain, as for SSR cards. Based on 102 Loopacord runs with one 23-race deck. The second-stage rate averages two cards without a separate success roll. Applying those rates to other decks and schedules is an assumption.',
  randomEventRate: 'Chance a given random event fires during a run. Nobody has measured this, so the rate is a placeholder. Cards with more than two random events are scaled so two fire on average.',
  palChainRate: 'Chance a Pal card runs its whole date chain, which hands over the finale skill. The rate is an assumption; Loopacord recorded 102 completions in 102 runs with one 23-race deck.',
  groupOutingRate: {
    [OUR_GRAND_CONCERT]: `Chance a Group card member outing happens. Assumed from the Pal chain behaviour. ${concertUnmeasured}`,
    [GRANDMASTERS]: `Chance a Group card member outing happens. Assumed from the Pal chain behaviour. ${groupMeasured('the hints of every member outing')}`,
  },
  groupFinaleRate: {
    [OUR_GRAND_CONCERT]: `Chance the Group finale (the gold skill) happens. The rate is a guess; the finale needs every member outing first. ${concertUnmeasured}`,
    [GRANDMASTERS]: `Chance the Group finale (the gold skill) happens. The rate is a guess; the finale needs every member outing first. ${groupMeasured('its finale hint, Divine Speed')}`,
  },
  specialEventRate: 'Assumed chance of Pal/Group unlock and New Year events. Loopacord recorded the Pal dating-before-Classic event in 0 of 102 runs. Extending that observation to every event in this group is a modeling assumption.',
  scenarioPickRate: {
    [OUR_GRAND_CONCERT]: 'Our Grand Concert has a Senior November live event with one option per linked character (Smart Falcon, Mihono Bourbon, Silence Suzuka, Agnes Tachyon) plus an unaffiliated one. Bringing that character or one of her cards upgrades her option to the gold skill. Loopacord logged the scenario pick at 100% in independent training.',
    [GRANDMASTERS]: 'Grandmasters has a goddess choice when the run ends, and the option taken hints that goddess\'s gold skill and its white form. Darley Arabian, the top option, was taken in 8 of 8 logged runs with no goddess skill listed, and each run got Wisdom of the Sun and Sun\'s Blessing. Which form an option hints depends on the goddesses\' wisdom levels, and no logged run took Godolphin Barb\'s or Byerley Turk\'s option, so both of their forms are an assumption.',
  },
  scenarioSongsRate: 'Chance the run learns 18 or more of the 22 lesson songs by late December of the Senior year, which turns the scenario completion reward into I Wanna Win with You instead of On the Way to Our Dream. Not measured; the initial estimate was based on the 16-song November event firing in every logged run.',
  grandmastersRewardRate: 'Chance a Grandmasters run earns each of its two conditional hints: In Body and Mind for winning all three Grandmasters races, and Firm Course Menace for every goddess at wisdom level 3 or higher. Both appeared in 8 of 8 logged runs, from 9 to 53 races and with or without Progenitors and Guides in the deck.',
  charStoryEventRate: "Chance a given one of the trainee's own no-choice or choice events plays during an independent-training run. GameTora's page groups fixed career events and random character events together and the tool cannot tell them apart, so this one rate covers both. The rate is unmeasured.",
  charOutingRate: "Chance a given one of the trainee's own outing events happens. It needs the run to take her out at the right time, which nobody has counted in independent training, so the rate is a placeholder.",
  charUndecodedEventRate: "Chance the run obtains a skill GameTora lists for the trainee's events when none of her decoded events (shared or outfit-specific) gives it, so the trigger is unknown and the rate is a placeholder.",
  charConditionFallbackRate: "Secret and race events fire once their conditions are met. Race wins and participation are scored from the agenda, and a finish in a range that includes first place counts as a win; conditions the tool cannot evaluate (beating a named rival, win streaks, strategy used) get this chance instead. The rate is a placeholder.",
  goldRollStat: "Some final chain events hand over the gold skill or its white form depending on the stat of the card's type when the event fires: 30% gold below 400, 60% from 400, 65% from 600, 75% from 700, 80% from 800, 90% from 1000 (mechanics document). The tool cannot predict the stat at that moment, so this is the value it assumes.",
  goldSparkRate: 'Chance a skill you own as gold becomes a white spark at run end. Based on the mechanics document.',
  circleSparkRate: 'Chance a skill you own in its ◎ form becomes a white spark at run end. Based on Crazyfellow\'s guide.',
  whiteSparkRate: 'Chance a skill you own as white becomes a white spark at run end. Based on the mechanics document.',
  pinkInspirationRates: 'Activation chance per inspiration event for 1/2/3-star pink sparks at zero individual affinity. Based on Crazyfellow and the inspected uma.moe model in docs/umamusume/refs/aptitude-inheritance.md. Hidden aptitude-point rolls below B remain unmeasured.',
  whiteStarsBelowB: 'Approximate 1/2/3-star white spark distribution below rank B. Based on Crazyfellow, as recorded in docs/umamusume/refs/hakuraku-spark-generation.md. Values must sum to one.',
  whiteStarsUE: 'Approximate 1/2/3-star white spark distribution at rank UE and above. Based on Crazyfellow, as recorded in docs/umamusume/refs/hakuraku-spark-generation.md. Values must sum to one.',
  whiteSparkInheritRates: 'Chance, per inspiration event, that a 1/2/3★ white spark already in the lineage gives you its hint, at 0 affinity; scaled by (1 + individual affinity/100) of the uma carrying it. Based on Polaris\'s zero-affinity data via Crazyfellow\'s guide.',
  lineageSparkMultiplier: 'Each time the same white spark already appears in the lineage, the chance of generating it again is multiplied by this. Based on uma.guide, supported by a 26.5-million-trainee dataset.',
  blueInspirationGainMean: `Assumed average stat gain when a 1★ / 2★ / 3★ blue spark procs at an inspiration event. The game rolls a random value between ${blueRollPhrase} respectively, and the distribution is not published. The 2★ and 3★ defaults are the averages of 40 and 20 rolls in five of the user's logged runs with one lineage, after taking out the stats its race and scenario sparks gave; both are above the midpoints of their ranges, 8.5 and 14.5. No 1★ roll has been logged, so its default is the midpoint of its range, an assumption.`,
  raceScenarioSparkStats: 'Stat points added for the race and scenario sparks of the lineage, which give stats when they activate at an inspiration event, in the order speed, stamina, power, guts, wit. The tool has no field for these sparks, so every plan gets the same average: what they gave per run over five of the user\'s logged runs with one lineage, 9 to 46 points a run, mostly from one scenario spark (speed and guts). A lineage with other race and scenario sparks gets other stats.',
  uniqueAprilBondRate: {
    [OUR_GRAND_CONCERT]: aprilBond('earlier calendar placing rewards with the deck Fan Bonus and earlier concerts', 'the one logged run'),
    [GRANDMASTERS]: aprilBond('earlier calendar placing rewards with the deck Fan Bonus', 'all eight logged runs'),
  },
  lossPenalty: 'Total stat points removed per expected race loss, spread over the five stats. The effect of losses and conditions like Skin Outbreak has not been measured.',
  skillScoreSd: skillScoreSdHelp(),
  skillRatingShare: skillRatingShareHelp(),
  totalTurnsOverride: {
    [OUR_GRAND_CONCERT]: totalTurns('card stats and SP', ''),
    [GRANDMASTERS]: totalTurns('card stats', ' Card SP follows the Grandmasters measurements by race count instead.'),
  },
};

export interface SettingField { key: keyof Settings; label: string; kind: 'number' | 'list' | 'inventory-overrides' }
export interface SettingGroup { title: string; fields: SettingField[] }
const n = (key: keyof Settings, label: string): SettingField => ({ key, label, kind: 'number' });
const list = (key: keyof Settings, label: string): SettingField => ({ key, label, kind: 'list' });
/**
 * The advanced settings, grouped by the part of the model they feed. Every setting that is not on the main page
 * appears here exactly once (state.test.ts checks).
 */
const ADVANCED_SETTING_GROUPS: SettingGroup[] = [
  { title: 'Card inventory', fields: [{ key: 'inventoryOverrides', label: 'Rarity overrides', kind: 'inventory-overrides' }] },
  { title: 'Deck search', fields: [n('goalTieTolerance', 'Required-goal tie tolerance (relative)')] },
  { title: 'Lineage', fields: [n('affinity', 'Affinity per uma'), list('whiteSparkInheritRates', 'White spark hint rate, 1/2/3★'), list('pinkInspirationRates', 'Pink activation rate, 1/2/3★'), n('lineageSparkMultiplier', 'Spark chance × per lineage copy'), list('blueInspirationGainMean', 'Blue spark mean roll, 1/2/3★'), list('raceScenarioSparkStats', 'Race and scenario spark stats, per stat')] },
  { title: 'Hints', fields: [n('hintBase', 'Hint chance per card-turn'), n('hintScale', 'Hint model scale'), n('hintTurnsShare', 'Turns a card is on its facility')] },
  { title: 'Card events', fields: [list('chainRatesSSR', 'SSR chain reaches 1/2/3'), list('chainRatesSR', 'SR chain reaches 1/2'), n('randomEventRate', 'Random event fires'), n('palChainRate', 'Pal date chain completes'), n('groupOutingRate', 'Group member outing happens'), n('groupFinaleRate', 'Group finale happens'), n('specialEventRate', 'Unlock and New Year events'), n('goldRollStat', 'Stat at the gold-or-white roll')] },
  { title: 'Trainee events', fields: [n('charStoryEventRate', 'Story and choice events play'), n('charOutingRate', 'Outing event happens'), n('charUndecodedEventRate', 'Undecoded event skill obtained'), n('charConditionFallbackRate', 'Event condition not scorable')] },
  { title: 'Scenario', fields: [n('scenarioPickRate', 'Skill event option taken'), n('scenarioSongsRate', '18 or more songs learned'), n('concertGreatSuccessRate', 'Concert great success'), n('grandmastersRewardRate', 'Race and wisdom rewards earned'), n('uniqueAprilBondRate', 'April bond check passes')] },
  { title: 'Spark chance at run end', fields: [n('goldSparkRate', 'Gold skill owned'), n('circleSparkRate', '◎ form owned'), n('whiteSparkRate', 'White skill owned'), list('whiteStarsBelowB', 'White stars below B, 1/2/3★'), list('whiteStarsUE', 'White stars at UE+, 1/2/3★')] },
  { title: LABEL.rankScore, fields: [n('skillRatingShare', LABEL.skillRatingShare), n('skillScoreSd', 'Skill score spread')] },
  { title: 'Stat model', fields: [n('lossPenalty', 'Stat lost per expected race loss'), n('totalTurnsOverride', 'Total career turns')] },
];

/** Settings that only one scenario's model reads, keyed to that scenario. */
export const SCENARIO_ONLY_SETTINGS: Partial<Record<keyof Settings, number>> = {
  scenarioSongsRate: OUR_GRAND_CONCERT,
  concertGreatSuccessRate: OUR_GRAND_CONCERT,
  grandmastersRewardRate: GRANDMASTERS,
};

/** Every advanced setting, including those another scenario hides. */
export const ALL_ADVANCED_SETTINGS = ADVANCED_SETTING_GROUPS.flatMap((g) => g.fields);

/** The advanced settings shown while `scenarioId` is selected. Hidden settings keep their saved values. */
export function advancedSettingGroups(scenarioId: number): SettingGroup[] {
  return ADVANCED_SETTING_GROUPS
    .map((g) => ({ ...g, fields: g.fields.filter((f) => (SCENARIO_ONLY_SETTINGS[f.key] ?? scenarioId) === scenarioId) }))
    .filter((g) => g.fields.length);
}

export function settingHelp(key: keyof Settings, scenarioId: number): string {
  const help = SETTING_HELP[key];
  return typeof help === 'object' ? help[scenarioId] ?? '' : help ?? '';
}

/** Measured middle bands plus the tunable community estimates at either end. */
export function whiteGenerationBands(settings: Settings) {
  return [
    { min: 0, rates: settings.whiteStarsBelowB, approximate: true },
    ...WHITE_GENERATION_BANDS,
    { min: UE_RANK_MIN_SCORE, rates: settings.whiteStarsUE, approximate: true },
  ];
}
