// Share formats are independent of saved-state versions and the installed game dataset.
import type { AppState } from './state.ts';
import type { RunInput } from './model/run.ts';
import type { Settings } from './settings.ts';
import { SUPPORTED_SCENARIOS } from './model/rules.ts';
import { FOCUSES, isCalendarId, isGameId, isPlainObject, type AptKey, type Grade, type Stat } from './types.ts';
import { lineageFromSides, type Lineage } from './model/sparks.ts';

export interface SharedChoices {
  // Older formats leave schedule overrides on the receiving device unchanged.
  run: Omit<RunInput, 'raceOverrides'> & Partial<Pick<RunInput, 'raceOverrides'>>;
  // Formats before 7 leave the receiving device's scenario unchanged.
  settings: Pick<Settings, 'focus' | 'winThreshold'> & Partial<Pick<Settings, 'scenarioId'>>;
}
/** The choices a new share encodes: every field of the current format. */
export type CurrentChoices = SharedChoices & { settings: Pick<Settings, 'scenarioId'> };

/** The format new shares use. docs/sharing.md describes every format the decoder reads. */
const FORMAT = 7;
// These tables and defaults are part of every format. Never reorder or derive them from live data.
const STATS: readonly Stat[] = ['speed', 'stamina', 'power', 'guts', 'wit'];
const APTITUDES: readonly AptKey[] = ['turf', 'dirt', 'sprint', 'mile', 'medium', 'long', 'front', 'pace', 'late', 'end'];
const GRADES: readonly Grade[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
const DEFAULTS: SharedChoices = {
  run: {
    traineeCardId: null, traineeStars: 3,
    goal: { blueStats: ['speed', 'stamina', 'power', 'guts', 'wit'], blueStars: 2, pink: [{ aptitude: 'any', stars: 1 }] },
    targets: [], targetLineage: {}, parentSparks: [[null, null, null], [null, null, null]],
    pinkLineage: [null, null, null, null, null, null], aptOverrides: {}, pinnedIds: [], borrowFromAll: false,
    addedExtras: [], raceOverrides: {}, ignoredIds: [], borrowIgnored: false,
  },
  settings: { focus: 'stamina', winThreshold: 0.8, scenarioId: 5 },
};
const MAX_CODE_LENGTH = 16000;
const MAX_JSON_BYTES = 100000;

export class ShareCodeError extends Error {
  readonly reason: 'invalid' | 'version' | 'size';
  constructor(reason: ShareCodeError['reason'] = 'invalid') { super(`Share code: ${reason}`); this.reason = reason; }
}
const invalid = (): never => { throw new ShareCodeError(); };
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : invalid();
const tuple = (v: unknown, length: number): unknown[] => { const a = list(v); return a.length === length ? a : invalid(); };
const integer = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max ? v : invalid();
/** The saved state's ID rule; a share code with an invalid ID is rejected rather than repaired. */
const id = (v: unknown): number => isGameId(v) ? v : invalid();
/** The saved state's schedule-override key rule, applied the same way. */
const calendarId = (v: unknown): string => typeof v === 'string' && isCalendarId(v) ? v : invalid();
/** Calendar IDs by entry, then by the year suffix, so equal override sets pack the same way. */
const calendarOrder = (a: string, b: string) => {
  const [entryA = 0, yearA = 0] = a.split('_').map(Number), [entryB = 0, yearB = 0] = b.split('_').map(Number);
  return entryA - entryB || yearA - yearB;
};
const stars = (v: unknown) => integer(v, 1, 3);
const choice = <T>(v: unknown, options: readonly T[]): T => options[integer(v, 0, options.length - 1)]!;
const unique = <T>(values: T[], key: (v: T) => unknown = (v) => v): T[] =>
  new Set(values.map(key)).size === values.length ? values : invalid();
const ids = (v: unknown) => unique(list(v).map(id));
const sortedEntries = <T>(v: Record<string, T>) => Object.entries(v).sort(([a], [b]) => Number(a) - Number(b));
const canonical = (v: unknown): string => JSON.stringify(v, (_, value: unknown) => isPlainObject(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);

/** Explicitly select the share scope. New RunInput fields require a decision here and in the format. */
export function sharedChoices(state: AppState): CurrentChoices {
  const r = state.run;
  return structuredClone({
    run: { traineeCardId: r.traineeCardId, traineeStars: r.traineeStars, goal: r.goal, targets: r.targets,
      targetLineage: r.targetLineage, parentSparks: r.parentSparks, pinkLineage: r.pinkLineage,
      aptOverrides: r.aptOverrides, pinnedIds: r.pinnedIds, borrowFromAll: r.borrowFromAll,
      addedExtras: r.addedExtras, raceOverrides: r.raceOverrides, ignoredIds: r.ignoredIds, borrowIgnored: r.borrowIgnored },
    settings: { focus: state.settings.focus, winThreshold: state.settings.winThreshold, scenarioId: state.settings.scenarioId },
  });
}

/** Formats up to 4 stored a lineage as copies and star totals per parent side; format 1 payloads still carry that shape. */
interface SidedLineage { k1: number; k2: number; p1: number; p2: number }
const packLineage = (l: Lineage | SidedLineage, version: number) => Array.isArray(l) ? (version >= 5 ? l : invalid()) : [l.k1, l.k2, l.p1, l.p2];

// Slots are documented in docs/sharing.md. Numeric IDs are always the game IDs, never data indexes. Slot 14 is always
// written in format 6's form; the only older format packed is the prototype check's, which drops that slot.
function pack({ run: r, settings: s }: SharedChoices, version = FORMAT): unknown[] {
  return [r.traineeCardId, r.traineeStars,
    [r.goal.blueStats.reduce((mask, stat) => mask | 1 << STATS.indexOf(stat), 0), r.goal.blueStars,
      r.goal.pink.map((p) => [p.aptitude === 'any' ? 0 : APTITUDES.indexOf(p.aptitude) + 1, p.stars])],
    r.targets.map((t) => [t.id, t.role === 'required' ? 0 : 1, t.stars, t.priority]),
    sortedEntries(r.targetLineage).map(([key, l]) => [Number(key), ...packLineage(l, version)]),
    r.parentSparks.map((side) => side.map((p) => p === null ? 0 : STATS.indexOf(p.stat) * 3 + p.stars)),
    r.pinkLineage.map((p) => p === null ? 0 : [APTITUDES.indexOf(p.aptitude), p.stars, p.inferred ? 1 : 0]),
    APTITUDES.flatMap((apt, i) => r.aptOverrides[apt] === undefined ? [] : [[i, GRADES.indexOf(r.aptOverrides[apt]!)]]),
    r.pinnedIds, r.borrowFromAll ? 1 : 0, r.addedExtras, [], FOCUSES.indexOf(s.focus), s.winThreshold,
    Object.entries(r.raceOverrides ?? {}).sort(([a], [b]) => calendarOrder(a, b))
      .map(([key, included]) => [calendarId(key), typeof included === 'boolean' ? Number(included) : invalid()]),
    r.ignoredIds, r.borrowIgnored ? 1 : 0, s.scenarioId ?? DEFAULTS.settings.scenarioId];
}
const SLOT_COUNT_BY_FORMAT: Record<number, number> = { 2: 14, 3: 15, 4: 17, 5: 17, 6: 17, 7: 18 };
const PACKED_DEFAULTS = pack(DEFAULTS);

function unpack(raw: unknown, version = FORMAT): SharedChoices {
  const entries = list(raw);
  if (entries.length > (SLOT_COUNT_BY_FORMAT[version] ?? invalid())) invalid();
  const a = PACKED_DEFAULTS.map((fallback, i) => entries[i] === undefined || entries[i] === null ? structuredClone(fallback) : entries[i]);
  const goal = tuple(a[2], 3), mask = integer(goal[0], 0, 31);
  const pink = unique(list(goal[2]).map((v) => {
    const p = tuple(v, 2);
    return { aptitude: choice(p[0], ['any' as const, ...APTITUDES]), stars: stars(p[1]) };
  }), (p) => p.aptitude);
  if (!pink.length || (pink.length > 1 && pink.some((p) => p.aptitude === 'any'))) invalid();
  const targets = unique(list(a[3]).map((v) => {
    const t = tuple(v, 4);
    return { id: id(t[0]), role: choice(t[1], ['required', 'preferred'] as const), stars: stars(t[2]), priority: integer(t[3]) };
  }), (t) => t.id);
  const lineage = unique(list(a[4]).map((v) => {
    if (version >= 5) { const l = tuple(v, 7); return { id: id(l[0]), value: l.slice(1).map((s) => integer(s, 0, 3)) }; }
    // A partial save could leave the total unentered.
    const l = tuple(v, 5);
    return { id: id(l[0]), value: lineageFromSides(integer(l[1], 0, 3), integer(l[3], 0, 9), integer(l[2], 0, 3), integer(l[4], 0, 9)) };
  }), (l) => l.id);
  const parentSparks = tuple(a[5], 2).map((v) => tuple(v, 3).map((v) => {
    const n = integer(v, 0, 15);
    return n === 0 ? null : { stat: STATS[Math.floor((n - 1) / 3)]!, stars: (n - 1) % 3 + 1 };
  }));
  const pinkLineage = tuple(a[6], 6).map((v) => {
    if (v === 0) return null;
    const p = tuple(v, 3);
    return { aptitude: choice(p[0], APTITUDES), stars: stars(p[1]), ...(integer(p[2], 0, 1) ? { inferred: true as const } : {}) };
  });
  const overrides = unique(list(a[7]).map((v) => {
    const p = tuple(v, 2); return { aptitude: choice(p[0], APTITUDES), grade: choice(p[1], GRADES) };
  }), (p) => p.aptitude);
  const races = unique(list(a[14]).map((value) => {
    if (version >= 6) { const r = tuple(value, 2); return [calendarId(r[0]), !!integer(r[1], 0, 1)] as const; }
    // Formats 3 to 5 signed a whole-number calendar ID, so they could not carry a later year's suffix.
    const signed = integer(value, -Number.MAX_SAFE_INTEGER);
    return [String(id(Math.abs(signed))), signed > 0] as const;
  }), ([key]) => key);
  const scenarioId = version >= 7 ? integer(a[17]) : undefined;
  if (scenarioId !== undefined && !SUPPORTED_SCENARIOS.includes(scenarioId)) invalid();
  const threshold = a[13];
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) invalid();
  const pinnedIds = ids(a[8]), ignoredIds = ids(a[15]);
  ids(a[11]); // read and ignored, as docs/sharing.md describes
  if (ignoredIds.some((id) => pinnedIds.includes(id))) invalid();
  return {
    run: {
      traineeCardId: a[0] === null ? null : id(a[0]), traineeStars: integer(a[1], 1, 5),
      goal: { blueStats: STATS.filter((_, i) => mask & 1 << i), blueStars: stars(goal[1]), pink }, targets,
      targetLineage: Object.fromEntries(lineage.map((l) => [l.id, l.value])), parentSparks, pinkLineage,
      aptOverrides: Object.fromEntries(overrides.map((p) => [p.aptitude, p.grade])), pinnedIds,
      ...(version === 2 ? {} : { raceOverrides: Object.fromEntries(races) }),
      borrowFromAll: !!integer(a[9], 0, 1), addedExtras: ids(a[10]), ignoredIds, borrowIgnored: !!integer(a[16], 0, 1),
    },
    settings: { focus: choice(a[12], FOCUSES), winThreshold: threshold as number, ...(scenarioId === undefined ? {} : { scenarioId }) },
  };
}

/** Canonical scope key, also used to avoid encoding on inventory, theme, and advanced-setting changes. */
export const shareKey = (choices: SharedChoices): string => JSON.stringify(pack(choices));

function decodePrototype(raw: unknown): SharedChoices {
  const a = list(raw);
  if (a[0] !== 20) throw new ShareCodeError('version');
  const fields = ['traineeCardId', 'traineeStars', 'goal', 'targets', 'targetLineage', 'parentSparks',
    'pinkLineage', 'aptOverrides', 'pinnedIds', 'borrowFromAll', 'addedExtras'] as const;
  if (a.length > 15) invalid();
  ids(a[12] ?? []);
  const run = { ...structuredClone(DEFAULTS.run), ...Object.fromEntries(fields.map((key, i) => [key, a[i + 1] ?? structuredClone(DEFAULTS.run[key])])) };
  delete run.raceOverrides;
  const original = { run, settings: { focus: a[13] ?? DEFAULTS.settings.focus, winThreshold: a[14] ?? DEFAULTS.settings.winThreshold } } as SharedChoices;
  const decoded = unpack(pack(original, 2).slice(0, 14), 2);
  const sided = { ...original, run: { ...original.run, targetLineage: Object.fromEntries(Object.entries(original.run.targetLineage as unknown as Record<string, SidedLineage>).map(([key, l]) => [key, lineageFromSides(l.k1, l.p1, l.k2, l.p2)])) } };
  if (canonical(decoded) !== canonical(sided)) invalid();
  return decoded;
}

const base64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export async function encodeShare(choices: CurrentChoices): Promise<string> {
  const packed = pack(choices);
  // Verify the public encoder never emits choices the decoder would silently alter or reject.
  if (canonical(unpack(packed)) !== canonical({ ...choices, run: { ...choices.run, raceOverrides: choices.run.raceOverrides ?? {} } })) invalid();
  const entries = packed.map((value, i) => canonical(value) === canonical(PACKED_DEFAULTS[i]) ? null : value);
  while (entries.at(-1) === null) entries.pop();
  const bytes = new TextEncoder().encode(JSON.stringify(entries));
  if (bytes.length > MAX_JSON_BYTES) throw new ShareCodeError('size');
  const compressed = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const code = compressed.length < bytes.length ? `${FORMAT}d${base64(compressed)}` : `${FORMAT}j${base64(bytes)}`;
  if (code.length > MAX_CODE_LENGTH) throw new ShareCodeError('size');
  return code;
}

/** Validate the complete payload without depending on today's game data or mutating application state. */
export async function decodeShare(code: string): Promise<SharedChoices> {
  try {
    if (code.length > MAX_CODE_LENGTH) throw new ShareCodeError('size');
    if (!/^[0-9][dj][A-Za-z0-9_-]+$/.test(code)) invalid();
    const version = Number(code[0]);
    if (version < 1 || version > FORMAT) throw new ShareCodeError('version');
    const bytes = Uint8Array.from(atob(code.slice(2).replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    if (base64(bytes) !== code.slice(2)) invalid();
    const source = new Blob([bytes]).stream();
    const stream = code[1] === 'd' ? source.pipeThrough(new DecompressionStream('deflate-raw')) : source;
    const reader = stream.getReader();
    const chunks: BlobPart[] = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > MAX_JSON_BYTES) { await reader.cancel(); throw new ShareCodeError('size'); }
        chunks.push(value as Uint8Array<ArrayBuffer>);
      }
    } finally { reader.releaseLock(); }
    const raw: unknown = JSON.parse(await new Blob(chunks).text());
    return version === 1 ? decodePrototype(raw) : unpack(raw, version);
  } catch (error) { throw error instanceof ShareCodeError ? error : new ShareCodeError(); }
}

// A code lives in the URL fragment as `run=<code>`, beside any other fragment text. Browsers never send the fragment to
// the server, so reloading or opening a link does not put the user's choices in a request. Links made before the
// fragment format carry the code in the `run` query parameter; they still load, and the next write moves the code.
const RUN = 'run=';
const fragmentParts = (url: URL) => url.hash.slice(1).split('&').filter((part) => part !== '');

/** The address with this share code, or with none; other query parameters and fragment text are kept. */
export function shareUrl(href: string, code: string | null): string {
  const url = new URL(href);
  url.searchParams.delete('run');
  const parts = fragmentParts(url).filter((part) => !part.startsWith(RUN));
  if (code !== null) parts.push(RUN + code);
  url.hash = parts.join('&');
  return url.href;
}
export function shareCode(href: string): string | null {
  const url = new URL(href);
  return fragmentParts(url).find((part) => part.startsWith(RUN))?.slice(RUN.length) ?? url.searchParams.get('run');
}
