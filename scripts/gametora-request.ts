// GameTora's requests under the GAMETORA policy, the checks on the files it serves, and the checks on what its files
// name before it goes into a path or URL.

import { inflateSync, crc32 } from 'node:zlib';
import { GAMETORA, requestOnce, utf8Text, type Clock, type Expect, type Transport } from './source-request.ts';
import { SourceHost } from './source-host.ts';
import type { SourceRun } from './source-switch.ts';
import { isGameId } from '../src/types.ts';

const onGameTora = (url: URL) => url.protocol === 'https:' && (url.hostname === 'gametora.com' || url.hostname.endsWith('.gametora.com'));

/** Where a redirect from `from` to `location` leads, when that is another path on the same host over https on the default port without credentials. */
export function sameHostRedirect(from: string, location: string): string | undefined {
  const source = new URL(from), next = URL.canParse(location, from) ? new URL(location, from) : undefined;
  return next && next.protocol === 'https:' && next.host === source.host && !next.port && !next.username && !next.password
    && next.pathname !== source.pathname ? next.href : undefined;
}

/**
 * Opens a run's GameTora requests: the --due check may make GAMETORA.dueRequests of them, and the fetch the rest of
 * GAMETORA.requestsPerRun, so a workflow run makes at most that many.
 */
export function openGameTora(run: SourceRun, { purpose, transport, now, clock }: { purpose: 'due' | 'fetch'; transport?: Transport; now?: () => number; clock?: Clock }): SourceHost {
  return new SourceHost(run, {
    name: 'GameTora', delayMs: GAMETORA.delayMs, now, clock,
    cap: purpose === 'due' ? GAMETORA.dueRequests : GAMETORA.requestsPerRun - GAMETORA.dueRequests,
    transport: transport ?? ((url, expect) => requestOnce(url, { ...GAMETORA, maxBytes: GAMETORA.maxBytes[expect] })),
  });
}

/**
 * Requests one GameTora file of the kind `expect` names and returns what `read` makes of it, following at most
 * GAMETORA.redirects redirects to another path on the same host (`sameHostRedirect`). Returns `{ found: false }` for a whole HTTP 404 when `allowMissing`.
 * Any other answer ends the run's requests and throws SourceStopped.
 */
export async function requestGameTora<T>(gametora: SourceHost, url: string, expect: Expect, read: (bytes: Buffer) => T, { allowMissing = false } = {}):
  Promise<{ found: true; value: T } | { found: false }> {
  let target = url;
  for (let redirects = 0; ; redirects++) {
    if (!URL.canParse(target) || !onGameTora(new URL(target))) throw new Error(`${target} is not a GameTora address`);
    const from = target;
    const follow = redirects < GAMETORA.redirects ? (location: string) => sameHostRedirect(from, location) : undefined;
    const sent = await gametora.send(target, { expect, allowMissing, follow }, (bytes, kind) => (kind === 'file' ? read(bytes) : undefined));
    if (sent.kind === 'follow') target = sent.to;
    else if (sent.kind === 'missing') return { found: false };
    else return { found: true, value: sent.value as T };
  }
}

/** A JSON file's content: valid UTF-8 holding the array or object it must be. */
export function jsonFile(shape: 'array' | 'object') {
  return (bytes: Buffer): unknown => {
    const value: unknown = JSON.parse(utf8Text(bytes));
    if (shape === 'array' ? !Array.isArray(value) : (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error(`the file is not a JSON ${shape}`);
    return value;
  };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Channels per pixel by PNG colour type, with the bit depths each allows. */
const COLOUR_TYPES: Record<number, { channels: number; depths: number[] }> = {
  0: { channels: 1, depths: [1, 2, 4, 8, 16] }, 2: { channels: 3, depths: [8, 16] }, 3: { channels: 1, depths: [1, 2, 4, 8] },
  4: { channels: 2, depths: [8, 16] }, 6: { channels: 4, depths: [8, 16] },
};
/** The most pixel bytes an image may decode to. */
export const MAX_PNG_PIXEL_BYTES = 16 * 1024 * 1024;
/** Bytes of filtered image data a PNG of this size and format holds: each row, or each Adam7 pass's rows, with a filter byte. */
function filteredSize(width: number, height: number, bitsPerPixel: number, interlaced: boolean): number {
  const rows = (w: number, h: number) => (w && h ? h * (1 + Math.ceil((w * bitsPerPixel) / 8)) : 0);
  if (!interlaced) return rows(width, height);
  const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
  return passes.reduce((sum, [x, y, dx, dy]) => sum + rows(Math.ceil((width - x!) / dx!), Math.ceil((height - y!) / dy!)), 0);
}
/**
 * An image's bytes, once they are a whole PNG file: the signature, chunks with matching checksums, a valid IHDR first,
 * a palette where the colour type needs one, image data that inflates to exactly the size the header gives, IEND last
 * and nothing after it.
 */
export function pngFile(bytes: Buffer): Buffer {
  const fail = (why: string): never => { throw new Error(`the file is not a whole PNG image: ${why}`); };
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) fail('no PNG signature');
  const data: Buffer[] = [];
  let header: { width: number; height: number; bitsPerPixel: number; interlaced: boolean; palette: boolean } | undefined, palette = false, ended = false;
  for (let at = 8; at < bytes.length;) {
    if (ended) fail('bytes after IEND');
    if (at + 12 > bytes.length) fail('a chunk is cut short');
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (length > 0x7fffffff || at + 12 + length > bytes.length) fail(`chunk ${JSON.stringify(type)} is cut short`);
    if (!/^[A-Za-z]{4}$/.test(type)) fail('a chunk type is not four letters');
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (crc32(bytes.subarray(at + 4, at + 8 + length)) !== bytes.readUInt32BE(at + 8 + length)) fail(`chunk ${type} has a wrong checksum`);
    if (!header && type !== 'IHDR') fail('the first chunk is not IHDR');
    if (type === 'IHDR') {
      if (header || length !== 13) fail('a second or malformed IHDR');
      const width = body.readUInt32BE(0), height = body.readUInt32BE(4), depth = body[8]!, colour = COLOUR_TYPES[body[9]!];
      if (!width || !height || width > 0x7fffffff || height > 0x7fffffff) fail('an image size of zero or too large');
      if (!colour || !colour.depths.includes(depth) || body[10] !== 0 || body[11] !== 0 || body[12]! > 1) fail('an unknown pixel format');
      header = { width, height, bitsPerPixel: colour!.channels * depth, interlaced: body[12] === 1, palette: body[9] === 3 };
    } else if (type === 'PLTE') palette = true;
    else if (type === 'IDAT') data.push(body);
    else if (type === 'IEND') ended = true;
    at += 12 + length;
  }
  if (!header || !ended) fail('no IHDR or no IEND');
  if (header!.palette && !palette) fail('a palette image without a palette');
  const expected = filteredSize(header!.width, header!.height, header!.bitsPerPixel, header!.interlaced);
  if (expected > MAX_PNG_PIXEL_BYTES) fail(`the image would decode to more than ${MAX_PNG_PIXEL_BYTES} bytes`);
  let pixels: Buffer;
  try { pixels = inflateSync(Buffer.concat(data), { maxOutputLength: expected + 1 }); }
  catch { return fail('the image data does not inflate'); }
  if (pixels.length !== expected) fail(`the image data holds ${pixels.length} bytes where the header gives ${expected}`);
  return bytes;
}

/** An id GameTora's data gives, as a path or URL segment: a positive whole number, or an error naming `what`. */
export function idSegment(value: unknown, what: string): string {
  if (!isGameId(value)) throw new Error(`${what} ${JSON.stringify(value)} is not a positive whole number`);
  return String(value);
}
/** A name GameTora's data gives, as a URL segment: lower-case words of letters and digits joined by hyphens. */
export function slugSegment(value: unknown, what: string): string {
  if (typeof value !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) throw new Error(`${what} ${JSON.stringify(value)} is not a page name`);
  return value;
}
/** A manifest hash as a file name part: eight lower-case hexadecimal digits. */
export function hashSegment(value: unknown, what: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}$/.test(value)) throw new Error(`${what} ${JSON.stringify(value)} is not a manifest hash`);
  return value;
}
/** A Next.js build id as a URL segment. */
export function buildIdSegment(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error(`build id ${JSON.stringify(value)} is not a build id`);
  return value;
}
