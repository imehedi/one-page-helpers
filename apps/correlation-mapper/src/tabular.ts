// tabular.ts — read any CSV/TSV or .xlsx into a header row plus data rows.
//
// The .xlsx side reads the ZIP central directory and inflates entries with the
// platform's DecompressionStream, so there is no third-party dependency and
// the app still works with no network.

export interface Table {
  headers: string[];
  rows: string[][];
  /** Where the data came from, for the UI. */
  sheet?: string;
}

/* ── delimited text ────────────────────────────────────────────────────── */

/** Split one delimited line, honouring "quoted" fields and "" escapes. */
export function parseDelimitedLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      out.push(field.trim());
      field = '';
    } else field += ch;
  }
  out.push(field.trim());
  return out;
}

/** Pick the delimiter that yields the most consistent column count. */
export function sniffDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, 20);
  if (!sample.length) return ',';
  let best = ',';
  let bestScore = -1;
  for (const d of [',', '\t', ';', '|']) {
    const counts = sample.map((l) => parseDelimitedLine(l, d).length);
    const first = counts[0] ?? 1;
    if (first < 2) continue;
    const consistent = counts.filter((c) => c === first).length / counts.length;
    const score = consistent * 10 + first;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

export function parseDelimited(text: string): Table {
  const clean = text.replace(/^﻿/, '');
  const delimiter = sniffDelimiter(clean);
  const lines = clean.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (!lines.length) return { headers: [], rows: [] };
  const headers = parseDelimitedLine(lines[0] ?? '', delimiter);
  const rows = lines.slice(1).map((l) => parseDelimitedLine(l, delimiter));
  return { headers, rows };
}

/* ── xlsx ──────────────────────────────────────────────────────────────── */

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
  if (dv.getUint32(entry.headerOffset, true) !== LOCAL_SIG) throw new Error('corrupt local header');
  const nameLen = dv.getUint16(entry.headerOffset + 26, true);
  const extraLen = dv.getUint16(entry.headerOffset + 28, true);
  const start = entry.headerOffset + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) {
    const stream = new Blob([data.slice().buffer])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  throw new Error(`unsupported compression method ${entry.method}`);
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

function unescapeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&(?:amp|lt|gt|quot|apos);/g, (m) => ENTITIES[m] ?? m);
}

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
    if (type === 'inlineStr') value = textRuns(body);
    else {
      const v = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
      const rawV = v?.[1] !== undefined ? unescapeXml(v[1]) : '';
      value = type === 's' ? shared[Number(rawV)] ?? '' : rawV;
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
      const dense = new Array<string>(width).fill('');
      for (const [c, v] of cells) dense[c] = v;
      return dense;
    });
}

export async function parseXlsx(buffer: ArrayBuffer): Promise<Table> {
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
  const grid = parseSheetRows(decoder.decode(await extractEntry(buf, sheetEntry)), shared);

  const headerIdx = grid.findIndex((r) => r.filter((c) => c !== '').length >= 2);
  if (headerIdx < 0) return { headers: [], rows: [] };
  return {
    headers: grid[headerIdx] ?? [],
    rows: grid.slice(headerIdx + 1).filter((r) => r.some((c) => c !== '')),
    sheet: sheetEntry.name.replace(/^xl\/worksheets\//, '').replace(/\.xml$/, ''),
  };
}

/** Read whichever format the file is. */
export async function readTable(file: {
  name: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}): Promise<Table> {
  const buffer = await file.arrayBuffer();
  const head = new Uint8Array(buffer.slice(0, 2));
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  if (isZip) return parseXlsx(buffer);
  return parseDelimited(new TextDecoder().decode(buffer));
}

/* ── column choosing ───────────────────────────────────────────────────── */

export interface ColumnChoice {
  source: number;
  target: number;
  value: number;
}

const SOURCE_HINTS = ['source', 'from', 'src', 'caller', 'origin', 'parent', 'a', 'left'];
const TARGET_HINTS = ['target', 'to', 'dst', 'dest', 'callee', 'destination', 'child', 'b', 'right'];
const VALUE_HINTS = ['value', 'count', 'weight', 'total', 'calls', 'amount', 'qty', 'volume', 'sum', 'n'];

function scoreHeader(header: string, hints: readonly string[]): number {
  const h = header.toLowerCase().replace(/[^a-z]/g, '');
  if (h === '') return 0;
  for (let i = 0; i < hints.length; i += 1) {
    const hint = hints[i] ?? '';
    if (h === hint) return 100 - i;
    if (h.includes(hint)) return 60 - i;
  }
  return 0;
}

/** True when most non-empty cells in a column parse as numbers. */
export function isNumericColumn(rows: readonly string[][], index: number): boolean {
  let seen = 0;
  let numeric = 0;
  for (const row of rows.slice(0, 200)) {
    const cell = row[index];
    if (cell === undefined || cell === '') continue;
    seen += 1;
    if (Number.isFinite(Number(cell.replace(/[, ]/g, '')))) numeric += 1;
  }
  return seen > 0 && numeric / seen >= 0.8;
}

export interface ColumnStat {
  index: number;
  header: string;
  /** How many rows have something in this column. */
  filled: number;
  distinct: number;
  numeric: boolean;
  /** A couple of real values, to show the user what they are choosing. */
  sample: string[];
}

/** Profile every column so the chooser can show what each one holds. */
export function columnStats(table: Table): ColumnStat[] {
  const { headers, rows } = table;
  return headers.map((header, index) => {
    const values = new Set<string>();
    const sample: string[] = [];
    let filled = 0;
    for (const row of rows) {
      const cell = row[index];
      if (cell === undefined || cell === '') continue;
      filled += 1;
      if (values.size < 5000) values.add(cell);
      if (sample.length < 2 && !sample.includes(cell)) sample.push(cell);
    }
    return {
      index,
      header: header || `Column ${index + 1}`,
      filled,
      distinct: values.size,
      numeric: isNumericColumn(rows, index),
      sample,
    };
  });
}

export interface MappingProblem {
  message: string;
  /** False when the mapping is unusable, true when it is merely unusual. */
  warningOnly: boolean;
}

/** Check a mapping before building anything, so the user gets a real reason. */
export function validateChoice(table: Table, choice: ColumnChoice): MappingProblem | null {
  const stats = columnStats(table);
  const source = stats[choice.source];
  const target = stats[choice.target];
  const value = stats[choice.value];

  if (!source || !target || !value) return { message: 'Choose all three columns.', warningOnly: false };
  if (choice.source === choice.target) {
    return { message: 'Source and destination must be different columns.', warningOnly: false };
  }
  if (!value.numeric) {
    return {
      message: `"${value.header}" does not look like numbers — pick the column holding the connection count.`,
      warningOnly: false,
    };
  }
  if (choice.value === choice.source || choice.value === choice.target) {
    return {
      message: 'The count column must be different from the two ends of the pair.',
      warningOnly: false,
    };
  }
  if (source.filled === 0 || target.filled === 0) {
    return { message: 'One of the chosen columns is empty.', warningOnly: false };
  }
  if (source.distinct === 1 && target.distinct === 1) {
    return { message: 'Both ends hold a single repeated value, so there is nothing to map.', warningOnly: false };
  }
  if (source.numeric || target.numeric) {
    return {
      message: 'One end of the pair looks numeric. That is allowed, but check it is really a name and not a measure.',
      warningOnly: true,
    };
  }
  return null;
}

/**
 * Guess which columns are source, target and value. Header names win; failing
 * that, the first numeric column is the value and the first two text columns
 * are the endpoints.
 */
export function guessColumns(table: Table): ColumnChoice | null {
  const { headers, rows } = table;
  if (headers.length < 3) return null;

  const numeric = headers.map((_, i) => isNumericColumn(rows, i));
  const byHint = (hints: readonly string[], wantNumeric: boolean): number => {
    let best = -1;
    let bestScore = 0;
    headers.forEach((h, i) => {
      if (numeric[i] !== wantNumeric) return;
      const s = scoreHeader(h, hints);
      if (s > bestScore) {
        bestScore = s;
        best = i;
      }
    });
    return best;
  };

  let source = byHint(SOURCE_HINTS, false);
  let target = byHint(TARGET_HINTS, false);
  let value = byHint(VALUE_HINTS, true);

  const textCols = headers.map((_, i) => i).filter((i) => !numeric[i]);
  const numCols = headers.map((_, i) => i).filter((i) => numeric[i]);

  if (value < 0) value = numCols[0] ?? -1;
  if (source < 0) source = textCols.find((i) => i !== target) ?? -1;
  if (target < 0) target = textCols.find((i) => i !== source) ?? -1;
  if (source < 0 || target < 0 || value < 0 || source === target) return null;
  return { source, target, value };
}

/** Turn a table plus a column choice into rows the graph builder understands. */
export function toRows(
  table: Table,
  choice: ColumnChoice,
): { rows: { source: string; target: string; value: number }[]; skipped: number } {
  const out: { source: string; target: string; value: number }[] = [];
  let skipped = 0;
  for (const row of table.rows) {
    const source = (row[choice.source] ?? '').trim();
    const target = (row[choice.target] ?? '').trim();
    const raw = (row[choice.value] ?? '').replace(/[, ]/g, '');
    const value = Number(raw);
    if (source === '' || target === '' || !Number.isFinite(value)) {
      skipped += 1;
      continue;
    }
    out.push({ source, target, value });
  }
  return { rows: out, skipped };
}
