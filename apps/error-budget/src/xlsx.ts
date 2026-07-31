// xlsx.ts — minimal, dependency-free .xlsx reader for tier imports.
//
// An .xlsx file is a ZIP archive of XML parts. This module reads the central
// directory, inflates entries with the platform's DecompressionStream
// ('deflate-raw'), and extracts cell text from the first worksheet with a
// tolerant regex scan (no DOMParser, so it runs in browsers and Node alike).
// It deliberately supports only what tier imports need: shared strings,
// inline strings, and plain values.

import { RecordKey, Tier, normaliseHeader, tierFromRecord } from './core';

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  headerOffset: number;
}

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

function readCentralDirectory(buf: Uint8Array): ZipEntry[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65535; i -= 1) {
    if (dv.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip archive');

  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();

  for (let n = 0; n < count; n += 1) {
    if (dv.getUint32(p, true) !== CENTRAL_SIG) throw new Error('corrupt central directory');
    const method = dv.getUint16(p + 10, true);
    const compressedSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const headerOffset = dv.getUint32(p + 42, true);
    const name = decoder.decode(buf.subarray(p + 46, p + 46 + nameLen));
    entries.push({ name, method, compressedSize, headerOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function extractEntry(buf: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(entry.headerOffset, true) !== LOCAL_SIG) {
    throw new Error('corrupt local header');
  }
  const nameLen = dv.getUint16(entry.headerOffset + 26, true);
  const extraLen = dv.getUint16(entry.headerOffset + 28, true);
  const start = entry.headerOffset + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + entry.compressedSize);

  if (entry.method === 0) return data;
  if (entry.method === 8) {
    const stream = new Blob([data.slice().buffer]).stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  throw new Error(`unsupported compression method ${entry.method}`);
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'",
};

function unescapeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&(?:amp|lt|gt|quot|apos);/g, (m) => ENTITIES[m] ?? m);
}

/** All <t> runs inside a fragment, concatenated (handles rich-text runs). */
function textRuns(fragment: string): string {
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fragment)) !== null) out += unescapeXml(m[1] ?? '');
  return out;
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const re = /<si>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) out.push(textRuns(m[1] ?? ''));
  return out;
}

function colIndex(ref: string): number {
  let idx = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    idx = idx * 26 + (c - 64);
  }
  return idx - 1;
}

/** Sparse sheet -> dense rows of trimmed cell text. */
function parseSheetRows(xml: string, shared: string[]): string[][] {
  const rows = new Map<number, Map<number, string>>();
  const cellRe = /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m: RegExpExecArray | null;

  while ((m = cellRe.exec(xml)) !== null) {
    const attrs = m[1] ?? '';
    const body = m[2] ?? '';
    const refMatch = attrs.match(/r="([A-Z]+)(\d+)"/);
    if (!refMatch || refMatch[1] === undefined || refMatch[2] === undefined) continue;
    const col = colIndex(refMatch[1]);
    const rowNum = Number(refMatch[2]);
    const type = attrs.match(/t="([^"]+)"/)?.[1] ?? 'n';

    let value = '';
    if (type === 'inlineStr') {
      value = textRuns(body);
    } else {
      const v = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
      const rawV = v?.[1] !== undefined ? unescapeXml(v[1]) : '';
      value = type === 's' ? (shared[Number(rawV)] ?? '') : rawV;
    }
    if (value === '') continue;
    let row = rows.get(rowNum);
    if (!row) {
      row = new Map();
      rows.set(rowNum, row);
    }
    row.set(col, value.trim());
  }

  return [...rows.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, cells]) => {
      const width = Math.max(...cells.keys()) + 1;
      const dense: string[] = new Array<string>(width).fill('');
      for (const [c, v] of cells) dense[c] = v;
      return dense;
    });
}

export interface XlsxImportResult {
  tiers: Tier[];
  /** Human-readable notes for rows that could not be imported. */
  skipped: string[];
}

/**
 * Parse an .xlsx ArrayBuffer into tiers. Reads the first worksheet, maps its
 * header row tolerantly, and reports per-row problems. Throws on files that
 * are not readable xlsx archives.
 */
export async function parseXlsxTiers(buffer: ArrayBuffer): Promise<XlsxImportResult> {
  const buf = new Uint8Array(buffer);
  const entries = readCentralDirectory(buf);
  const byName = new Map(entries.map((e) => [e.name, e]));

  const sheetEntry =
    byName.get('xl/worksheets/sheet1.xml') ??
    entries
      .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))
      .sort((a, b) => a.name.localeCompare(b.name))[0];
  if (!sheetEntry) throw new Error('no worksheet found');

  const decoder = new TextDecoder();
  const sharedEntry = byName.get('xl/sharedStrings.xml');
  const shared = sharedEntry
    ? parseSharedStrings(decoder.decode(await extractEntry(buf, sharedEntry)))
    : [];
  const rows = parseSheetRows(decoder.decode(await extractEntry(buf, sheetEntry)), shared);

  const headerIdx = rows.findIndex((r) => r.filter((c) => c !== '').length >= 2);
  if (headerIdx < 0) return { tiers: [], skipped: [] };

  const headerRow = rows[headerIdx] ?? [];
  const columns: Array<RecordKey | null> = headerRow.map((h) => normaliseHeader(h));
  if (!columns.includes('name') || !columns.includes('availability')) {
    throw new Error('header row must include Name and Availability columns');
  }

  const tiers: Tier[] = [];
  const skipped: string[] = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    if (row.every((c) => c === '')) continue;
    const rec: Partial<Record<RecordKey, string>> = {};
    columns.forEach((key, c) => {
      if (key && row[c] !== undefined && row[c] !== '') rec[key] = row[c];
    });
    // Rows touching fewer than two mapped columns are notes, not data.
    if (Object.keys(rec).length < 2) continue;
    const { tier, error } = tierFromRecord(rec);
    if (tier) tiers.push(tier);
    else skipped.push(`row ${i + 1}: ${error ?? 'invalid'}`);
  }
  return { tiers, skipped };
}
