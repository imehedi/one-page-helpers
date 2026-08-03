// core.ts — pure domain logic for the Mermaid studio.
// No DOM and no Mermaid import here, so all of it is unit-testable in Node.

// ---------------------------------------------------------------------------
// Diagram kinds
// ---------------------------------------------------------------------------

export interface DiagramKind {
  id: string;
  label: string;
  /** Keywords that open a diagram of this kind. */
  openers: readonly string[];
}

export const DIAGRAM_KINDS: readonly DiagramKind[] = [
  { id: 'flowchart', label: 'Flowchart', openers: ['flowchart', 'graph'] },
  { id: 'sequence', label: 'Sequence', openers: ['sequencediagram'] },
  { id: 'class', label: 'Class', openers: ['classdiagram'] },
  { id: 'state', label: 'State', openers: ['statediagram', 'statediagram-v2'] },
  { id: 'er', label: 'Entity relationship', openers: ['erdiagram'] },
  { id: 'journey', label: 'User journey', openers: ['journey'] },
  { id: 'gantt', label: 'Gantt', openers: ['gantt'] },
  { id: 'pie', label: 'Pie', openers: ['pie'] },
  { id: 'mindmap', label: 'Mind map', openers: ['mindmap'] },
  { id: 'timeline', label: 'Timeline', openers: ['timeline'] },
  { id: 'quadrant', label: 'Quadrant', openers: ['quadrantchart'] },
  { id: 'sankey', label: 'Sankey', openers: ['sankey-beta', 'sankey'] },
  { id: 'block', label: 'Block', openers: ['block-beta', 'block'] },
];

/** Strip a `---` frontmatter block, returning the body only. */
export function stripFrontmatter(source: string): string {
  const text = source.replace(/^﻿/, '');
  if (!/^\s*---\s*\n/.test(text)) return text;
  const end = text.indexOf('\n---', text.indexOf('\n'));
  if (end === -1) return text;
  const after = text.indexOf('\n', end + 1);
  return after === -1 ? '' : text.slice(after + 1);
}

/** Identify the diagram kind from its opening keyword, or null. */
export function detectKind(source: string): DiagramKind | null {
  const body = stripFrontmatter(source);
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('%%')) continue;
    const word = (line.split(/[\s({[]/)[0] ?? '').toLowerCase();
    for (const kind of DIAGRAM_KINDS) {
      if (kind.openers.includes(word)) return kind;
    }
    return null; // first meaningful line decides
  }
  return null;
}

// ---------------------------------------------------------------------------
// Frontmatter title
// ---------------------------------------------------------------------------

/** Read the `title:` from a frontmatter block, or null. */
export function extractTitle(source: string): string | null {
  const m = /^\s*---\s*\n([\s\S]*?)\n---/.exec(source);
  if (!m || m[1] === undefined) return null;
  const line = /^title:\s*(.+)$/m.exec(m[1]);
  if (!line || line[1] === undefined) return null;
  return line[1].trim().replace(/^["']|["']$/g, '') || null;
}

/**
 * Set (or clear) the frontmatter title, preserving any other frontmatter keys
 * and the diagram body. An empty title removes a frontmatter block that holds
 * nothing else.
 */
export function applyTitle(source: string, title: string): string {
  const trimmed = title.trim();
  const fm = /^\s*---\s*\n([\s\S]*?)\n---\n?/.exec(source);

  if (!fm) {
    return trimmed === '' ? source : `---\ntitle: ${trimmed}\n---\n${source}`;
  }

  const inner = fm[1] ?? '';
  const body = source.slice(fm[0].length);
  const others = inner.split('\n').filter((l) => !/^title:\s*/.test(l.trim()));
  const kept = others.filter((l) => l.trim() !== '');

  if (trimmed === '') {
    return kept.length === 0 ? body : `---\n${kept.join('\n')}\n---\n${body}`;
  }
  return `---\ntitle: ${trimmed}\n${kept.length ? `${kept.join('\n')}\n` : ''}---\n${body}`;
}

// ---------------------------------------------------------------------------
// Validation and stats
// ---------------------------------------------------------------------------

export interface SourceIssue {
  message: string;
  hint?: string;
}

/**
 * Cheap pre-flight checks that give a better message than Mermaid's parser
 * for the two commonest mistakes: an empty document, and an unrecognised
 * opening keyword.
 */
export function preflight(source: string): SourceIssue | null {
  const body = stripFrontmatter(source).trim();
  if (body === '') {
    return { message: 'Nothing to render yet.', hint: 'Pick a starter below, or start typing.' };
  }
  if (detectKind(source) === null) {
    const first = body.split('\n')[0]?.trim().slice(0, 40) ?? '';
    return {
      message: `Unrecognised diagram type: "${first}"`,
      hint: `Start with one of: ${DIAGRAM_KINDS.map((k) => k.openers[0]).join(', ')}.`,
    };
  }
  return null;
}

export interface SourceStats {
  lines: number;
  characters: number;
  /** Non-empty, non-comment lines in the diagram body. */
  statements: number;
}

export function sourceStats(source: string): SourceStats {
  const body = stripFrontmatter(source);
  const lines = source === '' ? 0 : source.split('\n').length;
  const statements = body
    .split('\n')
    .filter((l) => l.trim() !== '' && !l.trim().startsWith('%%')).length;
  return { lines, characters: source.length, statements };
}

// ---------------------------------------------------------------------------
// Filenames
// ---------------------------------------------------------------------------

/** Filesystem-safe slug for downloads. Always returns something usable. */
export function sanitiseFilename(value: string, fallback = 'diagram'): string {
  const slug = value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip combining diacritics
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || fallback;
}

// ---------------------------------------------------------------------------
// Starter templates
// ---------------------------------------------------------------------------

export interface Starter {
  id: string;
  label: string;
  kind: string;
  blurb: string;
  code: string;
}

/**
 * Starters aimed at the conversations these tools exist for: architecture
 * reviews, incident write-ups, delivery planning. Deliberately free of theme
 * configuration — the app themes diagrams from its own palette instead.
 */
export const STARTERS: readonly Starter[] = [
  {
    id: 'context',
    label: 'System context',
    kind: 'Flowchart',
    blurb: 'Who talks to the system, and what it depends on. The first diagram of any review.',
    code: `---
title: System context
---
flowchart LR
    user([Customer])
    ops([Operations])

    subgraph platform [Our platform]
        api[Public API]
        core[Core service]
        store[(Primary store)]
    end

    billing[[Billing provider]]
    idp[[Identity provider]]

    user --> api --> core --> store
    ops --> core
    core --> billing
    api -.authenticates.-> idp`,
  },
  {
    id: 'sequence',
    label: 'Request sequence',
    kind: 'Sequence',
    blurb: 'The order things happen in, including the failure path people forget to draw.',
    code: `---
title: Checkout sequence
---
sequenceDiagram
    autonumber
    actor U as Customer
    participant A as API
    participant P as Payments
    participant L as Ledger

    U->>A: Submit order
    A->>P: Authorise payment
    alt authorised
        P-->>A: Approval code
        A->>L: Record entry
        A-->>U: Confirmation
    else declined
        P-->>A: Decline reason
        A-->>U: Retry prompt
    end`,
  },
  {
    id: 'state',
    label: 'Lifecycle states',
    kind: 'State',
    blurb: 'Legal states and the transitions between them. Useful when two teams disagree on "done".',
    code: `---
title: Incident lifecycle
---
stateDiagram-v2
    [*] --> Detected
    Detected --> Triaged: severity agreed
    Triaged --> Mitigating
    Mitigating --> Monitoring: impact stopped
    Monitoring --> Resolved: stable for 30m
    Monitoring --> Mitigating: recurrence
    Resolved --> Reviewed: PIR complete
    Reviewed --> [*]`,
  },
  {
    id: 'er',
    label: 'Data model',
    kind: 'Entity relationship',
    blurb: 'Entities and cardinality, before anyone writes a migration.',
    code: `---
title: Billing data model
---
erDiagram
    CUSTOMER ||--o{ SUBSCRIPTION : holds
    SUBSCRIPTION ||--|{ INVOICE : generates
    INVOICE ||--o{ PAYMENT : settled_by
    CUSTOMER {
        string id PK
        string name
        string segment
    }
    SUBSCRIPTION {
        string id PK
        string plan
        date started
    }
    INVOICE {
        string id PK
        decimal amount
        date due
    }`,
  },
  {
    id: 'journey',
    label: 'User journey',
    kind: 'Journey',
    blurb: 'Steps scored by how they feel, which is where the work usually hides.',
    code: `---
title: Onboarding journey
---
journey
    title Onboarding journey
    section Discover
        Find the docs: 4: Customer
        Compare options: 3: Customer
    section Sign up
        Create account: 5: Customer
        Verify identity: 2: Customer, Support
    section First value
        Import data: 3: Customer
        See first result: 5: Customer`,
  },
  {
    id: 'gantt',
    label: 'Delivery plan',
    kind: 'Gantt',
    blurb: 'Phases and dependencies. Honest about the sequencing, vague about the dates.',
    code: `---
title: Migration plan
---
gantt
    title Migration plan
    dateFormat YYYY-MM-DD
    axisFormat %b

    section Foundations
        Landing zone      :done,    f1, 2026-01-06, 30d
        Identity          :active,  f2, after f1, 21d
    section Migration
        Pilot workload    :         m1, after f2, 28d
        Bulk move         :         m2, after m1, 60d
    section Exit
        Decommission      :crit,    e1, after m2, 21d`,
  },
  {
    id: 'quadrant',
    label: 'Prioritisation grid',
    kind: 'Quadrant',
    blurb: 'Value against effort, for the conversation where everything is "critical".',
    code: `---
title: Value vs effort
---
quadrantChart
    title Value vs effort
    x-axis Low effort --> High effort
    y-axis Low value --> High value
    quadrant-1 Big bets
    quadrant-2 Quick wins
    quadrant-3 Fill-ins
    quadrant-4 Question marks

    Self-service onboarding: [0.35, 0.85]
    Legacy decommission: [0.80, 0.75]
    Search relevance: [0.30, 0.55]
    Theme customisation: [0.60, 0.25]
    Audit export: [0.20, 0.35]`,
  },
  {
    id: 'sankey',
    label: 'Flow volumes',
    kind: 'Sankey',
    blurb: 'Where quantity goes and how much is lost on the way. Built and tuned from the table below.',
    code: `---
title: Support demand
config:
  sankey:
    showValues: true
    linkColor: gradient
    nodeAlignment: justify
---
sankey-beta

Inbound contacts,Self-service,420
Inbound contacts,Assisted,580
Self-service,Resolved,360
Self-service,Assisted,60
Assisted,Resolved,520
Assisted,Escalated,120
Escalated,Resolved,95
Escalated,Open,25`,
  },
  {
    id: 'mindmap',
    label: 'Mind map',
    kind: 'Mind map',
    blurb: 'Branching structure for a whiteboard conversation you want to keep.',
    code: `---
title: Platform concerns
---
mindmap
  root((Platform))
    Reliability
      SLOs
      Error budgets
      Runbooks
    Security
      Identity
      Secrets
      Audit
    Delivery
      CI/CD
      Environments
      Release policy
    Cost
      Tagging
      Rightsizing
      Commitments`,
  },
];

export function starterById(id: string): Starter | null {
  return STARTERS.find((s) => s.id === id) ?? null;
}

// ---------------------------------------------------------------------------
// Layout nudging: SVG path warping
// ---------------------------------------------------------------------------

export interface Delta {
  dx: number;
  dy: number;
}

export const NO_DELTA: Delta = { dx: 0, dy: 0 };

interface PathCommand {
  cmd: string;
  nums: number[];
}

/** Number of leading numbers in a command that are NOT a trailing coordinate pair. */
const NON_COORD_PREFIX: Record<string, number> = { A: 5, a: 5 };

export function parsePath(d: string): PathCommand[] {
  const out: PathCommand[] = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d)) !== null) {
    const cmd = m[1] ?? '';
    const nums = (m[2] ?? '')
      .split(/[\s,]+/)
      .filter((s) => s !== '')
      .map(Number)
      .filter((n) => Number.isFinite(n));
    out.push({ cmd, nums });
  }
  return out;
}

function formatNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

export function serialisePath(parts: readonly PathCommand[]): string {
  return parts
    .map((p) => (p.nums.length === 0 ? p.cmd : `${p.cmd}${p.nums.map(formatNum).join(',')}`))
    .join('');
}

/**
 * Translate a path so its start follows `startDelta` and its end follows
 * `endDelta`, with everything in between interpolated. This keeps an edge
 * attached to both of its nodes when one of them is dragged, instead of the
 * edge detaching and the diagram looking broken.
 *
 * Absolute commands only, which is what Mermaid emits. Relative commands are
 * left untouched rather than being corrupted.
 */
export function warpPath(d: string, startDelta: Delta, endDelta: Delta): string {
  if (startDelta.dx === 0 && startDelta.dy === 0 && endDelta.dx === 0 && endDelta.dy === 0) {
    return d;
  }
  const parts = parsePath(d);
  const movable = parts.filter((p) => p.cmd !== 'Z' && p.cmd !== 'z' && p.nums.length > 0);
  const n = movable.length;
  if (n === 0) return d;

  let i = 0;
  for (const part of parts) {
    if (part.cmd === 'Z' || part.cmd === 'z' || part.nums.length === 0) continue;
    // A single-coordinate path is both ends at once, so it takes the mean.
    const t = n === 1 ? 0.5 : i / (n - 1);
    const dx = startDelta.dx * (1 - t) + endDelta.dx * t;
    const dy = startDelta.dy * (1 - t) + endDelta.dy * t;
    i += 1;

    const upper = part.cmd.toUpperCase();
    if (part.cmd !== upper) continue; // relative: deltas do not apply

    if (upper === 'H') {
      part.nums = part.nums.map((v) => v + dx);
      continue;
    }
    if (upper === 'V') {
      part.nums = part.nums.map((v) => v + dy);
      continue;
    }
    const skip = NON_COORD_PREFIX[upper] ?? 0;
    for (let k = skip; k + 1 < part.nums.length; k += 2) {
      part.nums[k] = (part.nums[k] ?? 0) + dx;
      part.nums[k + 1] = (part.nums[k + 1] ?? 0) + dy;
    }
  }
  return serialisePath(parts);
}

export interface Box {
  cx: number;
  cy: number;
  hw: number;
  hh: number;
}

/**
 * Where a line from a box's centre towards `to` crosses the box border.
 * Used to re-route a connector so it stops at the node edge rather than
 * running into the middle of the shape.
 */
export function clipToBox(box: Box, to: { x: number; y: number }): { x: number; y: number } {
  const dx = to.x - box.cx;
  const dy = to.y - box.cy;
  if (dx === 0 && dy === 0) return { x: box.cx, y: box.cy };
  const sx = dx === 0 ? Infinity : box.hw / Math.abs(dx);
  const sy = dy === 0 ? Infinity : box.hh / Math.abs(dy);
  const s = Math.min(sx, sy);
  if (!Number.isFinite(s)) return { x: box.cx, y: box.cy };
  return { x: box.cx + dx * s, y: box.cy + dy * s };
}

/**
 * A clean connector between two boxes: a straight segment from border to
 * border. Re-routing beats warping the original curve, which distorts into
 * S-bends once a node moves any distance.
 */
export function connectorPath(from: Box, to: Box): string {
  const a = clipToBox(from, { x: to.cx, y: to.cy });
  const b = clipToBox(to, { x: from.cx, y: from.cy });
  const round = (n: number): number => Math.round(n * 100) / 100;
  return `M${round(a.x)},${round(a.y)}L${round(b.x)},${round(b.y)}`;
}

/** Union of boxes plus padding, as an SVG viewBox string. */
export function viewBoxFor(
  boxes: readonly Box[],
  base: { x: number; y: number; width: number; height: number },
  pad = 24,
): string {
  let minX = base.x;
  let minY = base.y;
  let maxX = base.x + base.width;
  let maxY = base.y + base.height;
  for (const b of boxes) {
    minX = Math.min(minX, b.cx - b.hw - pad);
    minY = Math.min(minY, b.cy - b.hh - pad);
    maxX = Math.max(maxX, b.cx + b.hw + pad);
    maxY = Math.max(maxY, b.cy + b.hh + pad);
  }
  const round = (n: number): number => Math.round(n * 100) / 100;
  return `${round(minX)} ${round(minY)} ${round(maxX - minX)} ${round(maxY - minY)}`;
}

/** First and last coordinate pair of a path, or null when it has none. */
export function pathEndpoints(d: string): { start: { x: number; y: number }; end: { x: number; y: number } } | null {
  const pairs: Array<{ x: number; y: number }> = [];
  for (const part of parsePath(d)) {
    const upper = part.cmd.toUpperCase();
    if (upper === 'Z' || part.nums.length < 2) continue;
    const skip = NON_COORD_PREFIX[upper] ?? 0;
    for (let k = skip; k + 1 < part.nums.length; k += 2) {
      const x = part.nums[k];
      const y = part.nums[k + 1];
      if (x !== undefined && y !== undefined) pairs.push({ x, y });
    }
  }
  const start = pairs[0];
  const end = pairs[pairs.length - 1];
  if (!start || !end) return null;
  return { start, end };
}

/** Read `translate(x, y)` out of a transform attribute. */
export function parseTranslate(transform: string | null): { x: number; y: number } | null {
  if (!transform) return null;
  const m = /translate\(\s*(-?[\d.]+)\s*[, ]\s*(-?[\d.]+)?\s*\)/.exec(transform);
  if (!m || m[1] === undefined) return null;
  return { x: Number(m[1]), y: Number(m[2] ?? 0) };
}

/**
 * Mermaid prefixes every element id with the render id, which changes on each
 * render. Strip it so a nudged node keeps its position across re-renders.
 */
export function stableKey(id: string | null, renderId: string): string | null {
  if (!id) return null;
  return id.startsWith(`${renderId}-`) ? id.slice(renderId.length + 1) : id;
}

export function serialiseOffsets(offsets: ReadonlyMap<string, Delta>): string {
  return JSON.stringify(Object.fromEntries(offsets));
}

export function parseOffsets(json: string): Map<string, Delta> {
  const out = new Map<string, Delta>();
  try {
    const data: unknown = JSON.parse(json);
    if (typeof data !== 'object' || data === null) return out;
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (typeof value !== 'object' || value === null) continue;
      const { dx, dy } = value as { dx?: unknown; dy?: unknown };
      if (typeof dx === 'number' && typeof dy === 'number' && Number.isFinite(dx) && Number.isFinite(dy)) {
        out.set(key, { dx, dy });
      }
    }
  } catch {
    /* unusable payload; start with no offsets */
  }
  return out;
}

// ---------------------------------------------------------------------------
// Zoom
// ---------------------------------------------------------------------------

export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 4;
const ZOOM_STEPS = [0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

/** Next stop up or down the zoom ladder, so clicks feel even rather than linear. */
export function stepZoom(current: number, direction: 1 | -1): number {
  const z = clampZoom(current);
  if (direction === 1) {
    for (const stop of ZOOM_STEPS) if (stop > z + 1e-6) return stop;
    return MAX_ZOOM;
  }
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i -= 1) {
    const stop = ZOOM_STEPS[i];
    if (stop !== undefined && stop < z - 1e-6) return stop;
  }
  return MIN_ZOOM;
}

/** Scale that fits `content` inside `viewport`, never magnifying past 1. */
export function fitZoom(
  content: { width: number; height: number },
  viewport: { width: number; height: number },
): number {
  if (content.width <= 0 || content.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return 1;
  }
  return clampZoom(Math.min(viewport.width / content.width, viewport.height / content.height, 1));
}

export function formatZoom(z: number): string {
  return `${Math.round(clampZoom(z) * 100)}%`;
}

// ---------------------------------------------------------------------------
// Free-form dragging for diagrams Mermaid does not build from nodes
// ---------------------------------------------------------------------------

/**
 * A structural key for an element, so a free-form move can be re-applied to
 * the same element after a re-render. Sequence, journey, gantt and pie charts
 * carry no ids, so position in the tree is the only stable handle available.
 */
export function structuralKey(
  path: ReadonlyArray<{ tag: string; index: number }>,
): string {
  return path.map((p) => `${p.tag}:${p.index}`).join('/');
}

/** Compose a base transform with a translation, keeping the base intact. */
export function withTranslate(base: string | null, dx: number, dy: number): string {
  const round = (n: number): number => Math.round(n * 100) / 100;
  const move = `translate(${round(dx)}, ${round(dy)})`;
  const trimmed = (base ?? '').trim();
  return trimmed === '' ? move : `${move} ${trimmed}`;
}

// ---------------------------------------------------------------------------
// Quadrant charts: the one diagram type whose syntax carries coordinates
// ---------------------------------------------------------------------------

export interface QuadrantPoint {
  label: string;
  x: number;
  y: number;
  /** Index of the source line holding this point. */
  line: number;
}

const QUADRANT_POINT = /^(\s*)(.+?):\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]\s*$/;

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/** Points declared in a quadrantChart source, in document order. */
export function parseQuadrantPoints(source: string): QuadrantPoint[] {
  const out: QuadrantPoint[] = [];
  source.split('\n').forEach((raw, line) => {
    const m = QUADRANT_POINT.exec(raw);
    if (!m || m[2] === undefined || m[3] === undefined || m[4] === undefined) return;
    const label = m[2].trim();
    // Axis and quadrant declarations are not data points.
    if (/^(x-axis|y-axis|quadrant-[1-4]|title|classDef|class)\b/i.test(label)) return;
    out.push({ label, x: Number(m[3]), y: Number(m[4]), line });
  });
  return out;
}

/**
 * Rewrite one point's coordinates in a quadrantChart source, preserving the
 * label, indentation and every other line. Values are clamped to Mermaid's
 * documented 0–1 range and written to two decimals.
 */
export function setQuadrantPoint(source: string, label: string, x: number, y: number): string {
  const lines = source.split('\n');
  const target = parseQuadrantPoints(source).find((p) => p.label === label);
  if (!target) return source;
  const raw = lines[target.line];
  if (raw === undefined) return source;
  const m = QUADRANT_POINT.exec(raw);
  if (!m) return source;
  const indent = m[1] ?? '';
  lines[target.line] = `${indent}${label}: [${clamp01(x).toFixed(2)}, ${clamp01(y).toFixed(2)}]`;
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Sankey diagrams: headerless CSV of source,target,value
// ---------------------------------------------------------------------------

export interface SankeyFlow {
  source: string;
  target: string;
  value: number;
}

/** Split one CSV line, honouring "quoted" fields and "" escapes. */
export function parseCsvLine(line: string): string[] {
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
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(field.trim());
      field = '';
    } else {
      field += ch;
    }
  }
  out.push(field.trim());
  return out;
}

/** Quote a field only when it needs it, as Mermaid's own examples do. */
export function csvField(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * Read the flows out of a sankey source. Rows that are not three columns with
 * a numeric value are skipped rather than guessed at.
 */
export function parseSankeyFlows(source: string): SankeyFlow[] {
  const body = stripFrontmatter(source);
  const out: SankeyFlow[] = [];
  let seenOpener = false;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('%%')) continue;
    if (!seenOpener) {
      if (/^sankey(-beta)?\b/i.test(line)) {
        seenOpener = true;
        continue;
      }
      // Tolerate sources where the opener is missing.
      seenOpener = true;
    }
    const fields = parseCsvLine(line);
    if (fields.length < 3) continue;
    const value = Number(fields[2]);
    const src = fields[0] ?? '';
    const tgt = fields[1] ?? '';
    if (src === '' || tgt === '' || !Number.isFinite(value)) continue;
    out.push({ source: src, target: tgt, value });
  }
  return out;
}

function formatFlowValue(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

export function serialiseSankeyFlows(flows: readonly SankeyFlow[]): string {
  return flows
    .map((f) => `${csvField(f.source)},${csvField(f.target)},${formatFlowValue(f.value)}`)
    .join('\n');
}

/**
 * Replace the flow rows while keeping frontmatter, the `sankey-beta` opener
 * and any comment lines that precede the data.
 */
export function setSankeyFlows(source: string, flows: readonly SankeyFlow[]): string {
  const fmMatch = /^\s*---\s*\n[\s\S]*?\n---\n?/.exec(source);
  const frontmatter = fmMatch ? fmMatch[0] : '';
  const body = fmMatch ? source.slice(fmMatch[0].length) : source;

  const preamble: string[] = [];
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('%%') || /^sankey(-beta)?\b/i.test(line)) {
      preamble.push(raw);
      if (/^sankey(-beta)?\b/i.test(line)) break;
    } else {
      break;
    }
  }
  if (!preamble.some((l) => /^sankey(-beta)?\b/i.test(l.trim()))) preamble.push('sankey-beta');

  const rows = serialiseSankeyFlows(flows);
  return `${frontmatter}${preamble.join('\n')}\n\n${rows}${rows === '' ? '' : '\n'}`;
}

export interface SankeyBalanceRow {
  node: string;
  inflow: number;
  outflow: number;
  /** outflow − inflow; non-zero on an intermediate node means a leak. */
  net: number;
  kind: 'source' | 'sink' | 'through';
}

/**
 * Per-node totals. A through-node whose inflow and outflow differ is usually a
 * mistake in the data, and is the single most useful thing to surface while
 * building one of these.
 */
export function sankeyBalance(flows: readonly SankeyFlow[]): SankeyBalanceRow[] {
  const inflow = new Map<string, number>();
  const outflow = new Map<string, number>();
  const order: string[] = [];
  const note = (name: string): void => {
    if (!order.includes(name)) order.push(name);
  };
  for (const f of flows) {
    note(f.source);
    note(f.target);
    outflow.set(f.source, (outflow.get(f.source) ?? 0) + f.value);
    inflow.set(f.target, (inflow.get(f.target) ?? 0) + f.value);
  }
  return order.map((node) => {
    const i = inflow.get(node) ?? 0;
    const o = outflow.get(node) ?? 0;
    const kind: SankeyBalanceRow['kind'] = i === 0 ? 'source' : o === 0 ? 'sink' : 'through';
    return { node, inflow: i, outflow: o, net: Math.round((o - i) * 1000) / 1000, kind };
  });
}

// ---------------------------------------------------------------------------
// Sankey configuration, held in frontmatter
// ---------------------------------------------------------------------------

export type SankeyLinkColor = 'source' | 'target' | 'gradient';
export type SankeyNodeAlignment = 'justify' | 'center' | 'left' | 'right';

export interface SankeyConfig {
  showValues?: boolean;
  linkColor?: SankeyLinkColor;
  nodeAlignment?: SankeyNodeAlignment;
  /** Mermaid's own canvas size for the diagram; defaults are 600 × 400. */
  width?: number;
  height?: number;
}

export const SANKEY_DEFAULT_WIDTH = 600;
export const SANKEY_DEFAULT_HEIGHT = 400;
export const SANKEY_MIN_SIZE = 200;
export const SANKEY_MAX_SIZE = 4000;

export function clampSankeySize(n: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(SANKEY_MAX_SIZE, Math.max(SANKEY_MIN_SIZE, n)));
}

export const SANKEY_LINK_COLORS: readonly SankeyLinkColor[] = ['source', 'target', 'gradient'];
export const SANKEY_ALIGNMENTS: readonly SankeyNodeAlignment[] = ['justify', 'center', 'left', 'right'];

/** Read `config: sankey:` values out of the frontmatter block. */
export function parseSankeyConfig(source: string): SankeyConfig {
  const fm = /^\s*---\s*\n([\s\S]*?)\n---/.exec(source);
  if (!fm || fm[1] === undefined) return {};
  const block = /(^|\n)\s*sankey:\s*\n([\s\S]*?)(\n\s*\S+:\s*(\n|$)|$)/.exec(fm[1]);
  const text = block?.[2] ?? '';
  const out: SankeyConfig = {};
  const show = /^\s*showValues:\s*(true|false)\s*$/m.exec(text);
  if (show) out.showValues = show[1] === 'true';
  const link = /^\s*linkColor:\s*['"]?(\w+)['"]?\s*$/m.exec(text);
  if (link && (SANKEY_LINK_COLORS as readonly string[]).includes(link[1] ?? '')) {
    out.linkColor = link[1] as SankeyLinkColor;
  }
  const align = /^\s*nodeAlignment:\s*['"]?(\w+)['"]?\s*$/m.exec(text);
  if (align && (SANKEY_ALIGNMENTS as readonly string[]).includes(align[1] ?? '')) {
    out.nodeAlignment = align[1] as SankeyNodeAlignment;
  }
  const width = /^\s*width:\s*(\d+(?:\.\d+)?)\s*$/m.exec(text);
  if (width) out.width = Number(width[1]);
  const height = /^\s*height:\s*(\d+(?:\.\d+)?)\s*$/m.exec(text);
  if (height) out.height = Number(height[1]);
  return out;
}

/**
 * Write sankey config back into frontmatter, preserving the title and
 * rebuilding only the block this app owns.
 *
 * The patch is merged over whatever is already there, so setting one key can
 * never silently drop the others.
 */
export function setSankeyConfig(source: string, patch: SankeyConfig): string {
  const config: SankeyConfig = { ...parseSankeyConfig(source), ...patch };
  const title = extractTitle(source);
  const fmMatch = /^\s*---\s*\n([\s\S]*?)\n---\n?/.exec(source);
  const body = fmMatch ? source.slice(fmMatch[0].length) : source;

  const lines: string[] = [];
  if (title) lines.push(`title: ${title}`);

  const entries: string[] = [];
  if (config.showValues !== undefined) entries.push(`    showValues: ${config.showValues}`);
  if (config.linkColor !== undefined) entries.push(`    linkColor: ${config.linkColor}`);
  if (config.nodeAlignment !== undefined) entries.push(`    nodeAlignment: ${config.nodeAlignment}`);
  if (config.width !== undefined) entries.push(`    width: ${clampSankeySize(config.width, SANKEY_DEFAULT_WIDTH)}`);
  if (config.height !== undefined) entries.push(`    height: ${clampSankeySize(config.height, SANKEY_DEFAULT_HEIGHT)}`);
  if (entries.length > 0) lines.push('config:', '  sankey:', ...entries);

  if (lines.length === 0) return body;
  return `---\n${lines.join('\n')}\n---\n${body}`;
}

// ---------------------------------------------------------------------------
// Mermaid theming from the app's own palette
// ---------------------------------------------------------------------------

export interface Palette {
  bg: string;
  surface: string;
  ink: string;
  inkSoft: string;
  line: string;
  accent: string;
  accentSoft: string;
}

export const LIGHT_PALETTE: Palette = {
  bg: '#ffffff',
  surface: '#edf2fa',
  ink: '#0d1f3c',
  inkSoft: '#4a5a74',
  line: '#c4d0e8',
  accent: '#2952a8',
  accentSoft: '#dce6f7',
};

export const DARK_PALETTE: Palette = {
  bg: '#0b1729',
  surface: '#1a2d4a',
  ink: '#e9eff8',
  inkSoft: '#adc0da',
  line: '#2b4468',
  accent: '#7aa6e6',
  accentSoft: '#17293f',
};

/**
 * Mermaid themeVariables derived from the app palette, so diagrams belong to
 * the page rather than arriving from a different design system.
 */
export function themeVariables(p: Palette): Record<string, string> {
  return {
    background: p.bg,
    primaryColor: p.surface,
    primaryTextColor: p.ink,
    primaryBorderColor: p.accent,
    secondaryColor: p.accentSoft,
    tertiaryColor: p.bg,
    mainBkg: p.surface,
    secondBkg: p.accentSoft,
    lineColor: p.accent,
    textColor: p.ink,
    border1: p.line,
    border2: p.accent,
    nodeBorder: p.accent,
    clusterBkg: p.accentSoft,
    clusterBorder: p.line,
    titleColor: p.ink,
    edgeLabelBackground: p.bg,
    actorBkg: p.surface,
    actorBorder: p.accent,
    actorTextColor: p.ink,
    signalColor: p.inkSoft,
    signalTextColor: p.ink,
    labelBoxBkgColor: p.surface,
    labelBoxBorderColor: p.accent,
    labelTextColor: p.ink,
    loopTextColor: p.ink,
    noteBkgColor: p.accentSoft,
    noteBorderColor: p.line,
    noteTextColor: p.ink,
    fontFamily: 'Ubuntu, system-ui, sans-serif',
    fontSize: '15px',
  };
}
