import type { Grade, StatValues } from '../types.ts';

export const DECK_SIZE = 6;
export const BORROWED_SLOTS = 1;
export const MAX_LB = 4;
export const BORROWED_LB = MAX_LB;
export const isLimitBreak = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_LB;
export const LIMIT_BREAKS: readonly number[] = Array.from({ length: MAX_LB + 1 }, (_, lb) => lb);

export const PRIORITIZED_SKILLS_MAX = 10;    // Cygames: "Up to ten skills can be prioritized"

export const PARENTS = 2;
export const UMAS_PER_PARENT_SIDE = 3;       // the parent plus her two grandparents
export const STARS_PER_SPARK_MAX = 3;
export const isSparkStars = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= STARS_PER_SPARK_MAX;
export const SPARK_STARS: readonly number[] = Array.from({ length: STARS_PER_SPARK_MAX }, (_, i) => i + 1);
export const MAX_PARENT_STARS = UMAS_PER_PARENT_SIDE * STARS_PER_SPARK_MAX;
export const MAX_BLUE_STARS = PARENTS * MAX_PARENT_STARS;
export const LINEAGE_MAX_PER_SIDE = UMAS_PER_PARENT_SIDE;                     // copies of one white spark per side
export const LINEAGE_SLOTS = PARENTS * UMAS_PER_PARENT_SIDE;                  // umas that can carry a white spark
export const INSPIRATION_EVENTS = 2;         // early April of Classic and Senior year
/** Stat given by one blue spark at career start, by its stars. Fixed values; the legacy screen shows their sum per side. */
export const BLUE_SPARK_START_GAIN_BY_STARS = [0, 5, 12, 21];
/**
 * Stat a blue spark gives when it procs at an inspiration event, by stars: a random roll inside these bounds
 * (Crazyfellow's guide, corroborated by GameWith). The distribution is unknown; higher stars skew toward the top.
 * The expected value used by the tool is a setting (blueInspirationGainMean).
 */
export const BLUE_SPARK_INSPIRATION_RANGE_BY_STARS: [number, number][] = [[0, 0], [1, 10], [1, 16], [1, 28]];
/** Stat cap raised at career start by one blue spark, by stars (GameTora, Grand Live scenario page). */
export const BLUE_SPARK_START_UNCAP_BY_STARS = [0, 4, 9, 16];
/**
 * The levels a blue spark's inspiration roll lands on, up to the top of its star range: the stat the roll gives and how
 * far it raises that stat's cap (GameTora factor effects 1-5 and 61-65). Evidence that the second value is a cap
 * increase: docs/umamusume/refs/independent-training-scenarios.md, "Stat cap increases".
 */
export const BLUE_SPARK_ROLL_LEVELS: readonly { stat: number; uncap: number }[] =
  [1, 4, 7, 10, 13, 16, 19, 22, 25, 28].map((stat, i) => ({ stat, uncap: [1, 1, 1, 2, 2, 2, 3, 3, 3, 4][i]! }));
/** Chance a blue spark procs at an inspiration event at 0 affinity, by stars; scaled by (1 + individual affinity/100). */
export const BLUE_SPARK_INSPIRATION_PROC_BY_STARS = [0, 0.7, 0.8, 0.9];

export const OUR_GRAND_CONCERT = 3;
export const GRANDMASTERS = 5;
export const SUPPORTED_SCENARIOS = [OUR_GRAND_CONCERT, GRANDMASTERS];
export const SCENARIO_NAME: Record<number, string> = { [OUR_GRAND_CONCERT]: 'Our Grand Concert', [GRANDMASTERS]: 'Grandmasters' };
/** The character of each scenario's linked support card: Light Hello, and the Grandmasters goddesses' group card. */
export const SCENARIO_LINK_CHAR: Record<number, number> = { [OUR_GRAND_CONCERT]: 9008, [GRANDMASTERS]: 9040 };
/** Base stat caps per scenario (speed, stamina, power, guts, wit): 1200 plus the bonus in GameTora's scenario data. */
export const SCENARIO_STAT_CAPS: Record<number, StatValues> = { [OUR_GRAND_CONCERT]: [1600, 1300, 1300, 1500, 1300], [GRANDMASTERS]: [1500, 1400, 1500, 1300, 1300] };
/**
 * Grandmasters' goddess choice when the run ends. Which of an option's two forms is hinted depends on the goddesses'
 * wisdom levels; see refs/independent-training-scenarios.md.
 */
export const GRANDMASTERS_GODDESS_EVENT = {
  eventId: 6840,
  options: [{ charId: 9040, gold: 210261, white: 210262 }, { charId: 9041, gold: 210271, white: 210272 }, { charId: 9042, gold: 210281, white: 210282 }],
  hintLevels: { gold: 3, white: 1 },
};
/** Grandmasters hints for winning all three of its races, and for every goddess at wisdom level 3 or higher. */
export const GRANDMASTERS_REWARD_SKILLS = { allRacesWon: 200511, allWisdom: 200154 };
/** Our Grand Concert's completion reward: `songsForGold` songs learned by late December of the Senior year give the gold skill. */
export const SCENARIO_COMPLETION_SKILLS: Record<number, { gold: number; white: number; songsForGold: number; hintLevels: { gold: number; white: number } }> = {
  [OUR_GRAND_CONCERT]: { gold: 210071 /* I Wanna Win with You */, white: 210072 /* On the Way to Our Dream */, songsForGold: 18, hintLevels: { gold: 3, white: 1 } },
};
/**
 * SP discount in percent at hint levels 0 to 5; the discounted price is rounded down. Hint levels from several sources
 * add up to the cap. See refs/skill-evaluation.md for these and the levels each source gives.
 */
export const HINT_DISCOUNT_PERCENT = [0, 10, 20, 30, 35, 40];
export const HINT_LEVEL_MAX = HINT_DISCOUNT_PERCENT.length - 1;

/** Combined support bond a "per N total bond" unique effect (type 109) tops out at: 20% at 600 for Ikuno Dictus. */
export const UNIQUE_TOTAL_BOND_CAP = 600;
/** Highest facility level, where a "per facility level" unique effect (type 111) is at full strength. */
export const FACILITY_LEVEL_MAX = 5;

export const SLOTS_PER_YEAR = 24;           // 12 months x 2 halves
export const SLOT_COUNT = 3 * SLOTS_PER_YEAR; // turn 1 = Junior early January

/**
 * Win chance starts at 110% for A/A (Cygames) and loses these amounts per aptitude grade; S counts as A. Independent
 * training race odds from Shoppo_ura's July 2026 data, linked from Crazyfellow's guide.
 */
export const RACE_WIN_BASE = 1.1;
export const SURFACE_PENALTY: Record<Grade, number> = { S: 0, A: 0, B: 0.1, C: 0.2, D: 0.3, E: 0.5, F: 0.6, G: 0.9 };
export const DISTANCE_PENALTY: Record<Grade, number> = { S: 0, A: 0, B: 0.1, C: 0.2, D: 0.3, E: 0.4, F: 0.6, G: 0.9 };
/** Penalty by position in a streak of consecutive races (index = races in a row); the last entry applies to longer streaks. */
export const STREAK_PENALTY = [0, 0, 0, 0.05, 0.2, 0.3, 0.5];

/** Fan payouts relative to a win, indexed by finishing place. See refs/fan-rewards.md. */
export const FAN_PAYOUT_BY_PLACE = [0, 1, 0.4, 0.25, 0.15, 0.1];
/** Race fans in independent training, as a multiple of base fans × (1 + Fan Bonus). Measured in logged runs; see refs/fan-rewards.md. */
export const RACE_FAN_INCREASE = 1.09;
/** Shoppo's loss places for 18 runners, indexed by win chance in five percentage point steps. */
export const LOSS_PLACE_BY_WIN_CHANCE = [18, 17, 15, 14, 12, 11, 10, 9, 8, 7, 6, 5, 4, 4, 3, 3, 2, 2, 2, 2, 1];
/**
 * Fans from the scenario's own races on a completed run, separate from the 72-slot training agenda. Grandmasters' total
 * is measured in logged runs and split evenly here (refs/fan-rewards.md).
 */
export const SCENARIO_FINALE_FANS: Record<number, readonly number[]> = { [OUR_GRAND_CONCERT]: [7000, 10000, 30000], [GRANDMASTERS]: [21000, 21000, 21000] };
/** Concert rewards arrive after these turns, before the following calendar slot. Manual JP measurements. */
export const CONCERT_FANS = [
  { slot: 23, success: 100, great: 1000 },
  { slot: 35, success: 200, great: 2000 },
  { slot: 47, success: 550, great: 5500 },
  { slot: 59, success: 650, great: 6500 },
];
export const GRAND_CONCERT_FANS = { slot: 71, success: 200, great: 2000, special: 9000 };

/** Chance a final chain event hands over the gold skill instead of its white form, by the stat of the card's type at the time (mechanics document). */
export const GOLD_ROLL_BY_STAT: [number, number][] = [[1000, 0.9], [800, 0.8], [700, 0.75], [600, 0.65], [400, 0.6], [0, 0.3]];

/** Rating points per unique-skill level: 120 for a 1★ or 2★ trainee, 170 from 3★ (docs/umamusume/refs/umatools-rating-tables.md). */
export const UNIQUE_SKILL_SCORE_PER_LEVEL = { lowStar: 120, highStar: 170 };
/** Initial unique level by trainee stars. At 3★ the upgraded unique starts at Lv1 (docs/umamusume/refs/umatools-rating-tables.md#unique-skill). */
export const UNIQUE_SKILL_START_LEVEL_BY_STARS = [0, 1, 2, 1, 2, 3];
export const UNIQUE_SKILL_LEVEL_MAX = 6;
/**
 * The three in-career unique-skill level-ups (URA rule, unchanged in Grand Live): fans needed before the slot (the
 * check fires at the start of that turn, so races in earlier slots count), with the lower thresholds for
 * dirt-oriented trainees; the April one also needs a green bond with the chairperson
 * (docs/umamusume/refs/umatools-rating-tables.md#unique-skill).
 */
export const UNIQUE_LEVEL_CHECKS: { slot: number; fans: number; dirtFans: number; bond: boolean }[] = [
  { slot: 50, fans: 60000, dirtFans: 40000, bond: false },   // Senior early February
  { slot: 54, fans: 70000, dirtFans: 60000, bond: true },    // Senior early April
  { slot: 71, fans: 120000, dirtFans: 80000, bond: false },  // Senior late December, before that turn's race
];
/** Representative skill-rating estimates by rarity, before the aptitude bucket. Actual per-skill scores vary. */
export const SKILL_SCORE = { white: 217, circle: 262, gold: 508 };

// Generation defaults and evidence: docs/umamusume/refs/hakuraku-spark-generation.md.
export const BLUE_GENERATION_BANDS = [
  { min: 0, rates: [0.9, 0.1, 0] },
  { min: 600, rates: [0.5, 0.45, 0.05] },
  { min: 1100, rates: [0.2, 0.7, 0.1] },
] as const;
export const PINK_GENERATION_RATES = [0.2, 0.7, 0.1] as const;
// Minimum total lineage stars for zero through four starting aptitude increases.
// Source: docs/umamusume/refs/umaguide-sparks.md, Starting Aptitude table. Starting grades cap at A.
export const PINK_SPARK_START_STARS: readonly number[] = [0, 1, 4, 7, 10];
// Hidden points a pink spark can add when it activates at an inspiration event. One event's points raise the grade by
// the thresholds above. Source: docs/umamusume/refs/aptitude-inheritance.md, Activation versus final grade.
export const PINK_ACTIVATION_POINTS: readonly number[] = [1, 2, 3, 4, 5];
export const WHITE_GENERATION_BANDS = [
  { min: 6500, rates: [0.5, 0.45, 0.05], approximate: false },
  { min: 17500, rates: [0.2, 0.7, 0.1], approximate: false },
] as const;
/** The rank score where UE begins (data/ranks.json); white stars from there on use an advanced setting. */
export const UE_RANK_MIN_SCORE = 28800;
/** GameTora numbers compound unique effects from 100; the static feed has no definition for them, only the card page's text. */
export const isCompoundUniqueEffect = (type: number) => type >= 100;
/** Rating multiplier by the trainee's aptitude for a skill's condition, in the buckets S/A, B/C, D/E/F and G (docs/umamusume/refs/umatools-rating-tables.md). */
export const APTITUDE_BUCKET_MULTIPLIER = { good: 1.1, average: 0.9, bad: 0.8, terrible: 0.7 };

/** Highest displayed stat represented by the evaluation table. */
export const MAX_STAT_VALUE = 2500;
/** Above this raw stat, every two raw points display as one. */
export const STAT_HALVING_START = 1200;
