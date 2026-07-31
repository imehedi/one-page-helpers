// core.ts — pure domain logic for the SLA / error-budget workbench.
// No DOM access in this module; everything here is unit-testable in Node.

export const WEEK_HOURS = 168;

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

export type PeriodId = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface Period {
  id: PeriodId;
  label: string;
  /** Wall-clock hours in the period. Year = 365 days; month = year / 12. */
  hours: number;
}

export const PERIODS: readonly Period[] = [
  { id: 'day', label: 'Day', hours: 24 },
  { id: 'week', label: 'Week', hours: 168 },
  { id: 'month', label: 'Month', hours: 8760 / 12 },
  { id: 'quarter', label: 'Quarter', hours: 8760 / 4 },
  { id: 'year', label: 'Year', hours: 8760 },
];

export function periodById(id: PeriodId): Period {
  const p = PERIODS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown period: ${id}`);
  return p;
}

/** Standard availability stops, in ascending stringency. */
export const NINES_LADDER: readonly number[] = [
  90, 95, 99, 99.5, 99.9, 99.95, 99.99, 99.995, 99.999,
];

// ---------------------------------------------------------------------------
// Availability mathematics
// ---------------------------------------------------------------------------

export function clampWeeklyHours(h: number): number {
  if (!Number.isFinite(h)) return WEEK_HOURS;
  return Math.min(WEEK_HOURS, Math.max(1, h));
}

/**
 * Minutes inside the service window for a given period.
 * A 40 h/week window over a 730 h month yields 730 * (40/168) hours.
 */
export function windowMinutes(periodHours: number, weeklyServiceHours: number): number {
  const weekly = clampWeeklyHours(weeklyServiceHours);
  return periodHours * 60 * (weekly / WEEK_HOURS);
}

/** Permitted downtime (minutes) for an availability target over a period. */
export function errorBudgetMinutes(
  availabilityPct: number,
  periodHours: number,
  weeklyServiceHours: number,
): number {
  return windowMinutes(periodHours, weeklyServiceHours) * (1 - availabilityPct / 100);
}

/** Reverse calculation: availability implied by a tolerated downtime. */
export function availabilityFromDowntime(
  downtimeMinutes: number,
  periodHours: number,
  weeklyServiceHours: number,
): number {
  const win = windowMinutes(periodHours, weeklyServiceHours);
  if (win <= 0) return 0;
  return (1 - downtimeMinutes / win) * 100;
}

/** Count of nines, e.g. 99.9 -> 3.0, 99.95 -> 3.3. Infinity at 100. */
export function ninesOf(availabilityPct: number): number {
  if (availabilityPct >= 100) return Infinity;
  if (availabilityPct <= 0) return 0;
  return -Math.log10(1 - availabilityPct / 100);
}

/** Nearest ladder stop at or below the given availability, or null. */
export function ladderStopBelow(availabilityPct: number): number | null {
  let best: number | null = null;
  for (const stop of NINES_LADDER) {
    if (stop <= availabilityPct + 1e-9) best = stop;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** Human duration from minutes: "43m 48s", "21h 54m", "18d 6h", "864 ms". */
export function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 0) return '—';
  const sec = minutes * 60;
  if (sec === 0) return '0s';
  if (sec < 1) return `${Math.max(1, Math.round(sec * 1000))} ms`;
  if (sec < 90) {
    const v = sec < 10 ? sec.toFixed(1).replace(/\.0$/, '') : String(Math.round(sec));
    return `${v}s`;
  }
  let total = Math.round(sec);
  const d = Math.floor(total / 86400);
  total -= d * 86400;
  const h = Math.floor(total / 3600);
  total -= h * 3600;
  const m = Math.floor(total / 60);
  const s = total - m * 60;

  const parts: Array<[number, string]> = [
    [d, 'd'],
    [h, 'h'],
    [m, 'm'],
    [s, 's'],
  ];
  const firstIdx = parts.findIndex(([v]) => v > 0);
  const chosen = parts.slice(firstIdx, firstIdx + 2).filter(([v]) => v > 0);
  if (chosen.length === 0) return '0s';
  return chosen.map(([v, u]) => `${v}${u}`).join(' ');
}

/** Availability percentage trimmed to at most 4 decimals. */
export function formatAvailability(pct: number): string {
  if (!Number.isFinite(pct)) return '—';
  if (pct >= 100) return '100';
  if (pct <= 0) return '0';
  const s = pct.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

/** Nines count trimmed: 3 -> "3", 2.301 -> "2.3". */
export function formatNines(n: number): string {
  if (!Number.isFinite(n)) return '∞';
  const s = n.toFixed(1).replace(/\.0$/, '');
  return s;
}

/** RTO / RPO objectives. Zero is meaningful (instant failover / no data loss). */
export function formatObjective(minutes: number | null, nullLabel: string): string {
  if (minutes === null) return nullLabel;
  if (minutes === 0) return 'Zero';
  return formatDuration(minutes);
}

/** Descriptive label for a weekly service window. */
export function serviceLabel(weeklyHours: number): string {
  const w = clampWeeklyHours(weeklyHours);
  if (w === 168) return '24 × 365';
  if (w === 60) return '07:00–19:00, Mon–Fri';
  if (w === 40) return '09:00–17:00, Mon–Fri';
  return `${w} h / week`;
}

// ---------------------------------------------------------------------------
// SLA tiers
// ---------------------------------------------------------------------------

export type Metal = 'Bronze' | 'Silver' | 'Gold' | 'Platinum';
export type Replication = 'None' | 'Async' | 'Sync' | 'Sync + mirror';
export type SecondarySite = 'None' | 'Cold' | 'Warm' | 'Hot';
export type TicketPriority = 'P1' | 'P2' | 'P3' | 'P4';

export const METALS: readonly Metal[] = ['Bronze', 'Silver', 'Gold', 'Platinum'];
export const REPLICATIONS: readonly Replication[] = ['None', 'Async', 'Sync', 'Sync + mirror'];
export const SECONDARY_SITES: readonly SecondarySite[] = ['None', 'Cold', 'Warm', 'Hot'];
export const TICKETS: readonly TicketPriority[] = ['P1', 'P2', 'P3', 'P4'];

export interface Tier {
  id: string;
  name: string;
  metal: Metal;
  summary: string;
  /** Weekly service-window hours, 1..168. */
  weeklyServiceHours: number;
  /** Availability commitment, percent, exclusive (0, 100). */
  availability: number;
  /** Recovery time objective in minutes; null = no commitment. */
  rtoMinutes: number | null;
  /** Recovery point objective in minutes; null = last backup. */
  rpoMinutes: number | null;
  /** DR / continuity test cadence, free text. */
  drTest: string;
  replication: Replication;
  secondarySite: SecondarySite;
  maxTicket: TicketPriority;
}

export function uid(): string {
  return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function defaultTiers(): Tier[] {
  return [
    {
      id: 'tier-deferrable',
      name: 'Deferrable',
      metal: 'Bronze',
      summary: 'Internal tooling and batch reporting; disruption is absorbable.',
      weeklyServiceHours: 40,
      availability: 97.5,
      rtoMinutes: 5 * 24 * 60,
      rpoMinutes: null,
      drTest: 'Every 3 years',
      replication: 'None',
      secondarySite: 'None',
      maxTicket: 'P4',
    },
    {
      id: 'tier-core',
      name: 'Core operations',
      metal: 'Silver',
      summary: 'Supports day-to-day delivery of a core business process.',
      weeklyServiceHours: 60,
      availability: 99,
      rtoMinutes: 48 * 60,
      rpoMinutes: 24 * 60,
      drTest: 'Every 2 years',
      replication: 'Async',
      secondarySite: 'Cold',
      maxTicket: 'P3',
    },
    {
      id: 'tier-critical',
      name: 'Business critical',
      metal: 'Gold',
      summary: 'Direct revenue or customer impact within the hour.',
      weeklyServiceHours: 168,
      availability: 99.5,
      rtoMinutes: 8 * 60,
      rpoMinutes: 15,
      drTest: 'Annual',
      replication: 'Async',
      secondarySite: 'Warm',
      maxTicket: 'P2',
    },
    {
      id: 'tier-ops-critical',
      name: 'Operationally critical',
      metal: 'Platinum',
      summary: 'Real-time operations; an outage halts the business.',
      weeklyServiceHours: 168,
      availability: 99.9,
      rtoMinutes: 60,
      rpoMinutes: 0,
      drTest: 'Twice a year',
      replication: 'Sync',
      secondarySite: 'Hot',
      maxTicket: 'P1',
    },
    {
      id: 'tier-cni',
      name: 'National infrastructure',
      metal: 'Platinum',
      summary: 'Safety of supply; regulator-visible obligations.',
      weeklyServiceHours: 168,
      availability: 99.95,
      rtoMinutes: 0,
      rpoMinutes: 0,
      drTest: 'Quarterly',
      replication: 'Sync + mirror',
      secondarySite: 'Hot',
      maxTicket: 'P1',
    },
  ];
}

/** Tiers whose commitments are satisfied by the given availability and window. */
export function matchingTiers(
  availabilityPct: number,
  weeklyServiceHours: number,
  tiers: readonly Tier[],
): Tier[] {
  return tiers.filter(
    (t) =>
      t.availability <= availabilityPct + 1e-9 &&
      t.weeklyServiceHours <= clampWeeklyHours(weeklyServiceHours) + 1e-9,
  );
}

// ---------------------------------------------------------------------------
// Serialisation (sessionStorage / import / export)
// ---------------------------------------------------------------------------

export function serializeTiers(tiers: readonly Tier[]): string {
  return JSON.stringify({ version: 1, tiers }, null, 2);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function pickEnum<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v)
    ? (v as T)
    : fallback;
}

function pickMinutes(v: unknown): number | null {
  if (v === null) return null;
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
  return null;
}

// ---------------------------------------------------------------------------
// Reference benchmarks
// ---------------------------------------------------------------------------

export interface Benchmark {
  id: string;
  label: string;
  org: string;
  /** Availability percent, or null when the figure is not an uptime number. */
  availability: number | null;
  /** What to print when availability is null (e.g. a durability figure). */
  display?: string;
  weeklyServiceHours: number;
  /** The insight — why the number is interesting, or quietly funny. */
  note: string;
}

/**
 * Published figures and industry folklore, for calibration. Vendor numbers were
 * checked against the providers' own SLA pages; the cultural entries are
 * labelled as such rather than dressed up as commitments.
 */
export const BENCHMARKS: readonly Benchmark[] = [
  {
    id: 'bm-s3-durability',
    label: 'S3 durability — eleven nines',
    org: 'Amazon S3',
    availability: null,
    display: '99.999999999%',
    weeklyServiceHours: WEEK_HOURS,
    note: 'Durability, not uptime — it describes objects surviving, not the service answering. Store 10 million objects and you might lose one every 10,000 years. Quoting it as an availability target is the most common mix-up in the business.',
  },
  {
    id: 'bm-s3-availability',
    label: 'S3 Standard availability',
    org: 'Amazon S3',
    availability: 99.99,
    weeklyServiceHours: WEEK_HOURS,
    note: 'The same service is designed for four nines of availability. Eleven nines keeps your data; four nines answers the phone.',
  },
  {
    id: 'bm-ec2-multi-az',
    label: 'EC2 across two or more AZs',
    org: 'AWS Compute SLA',
    availability: 99.99,
    weeklyServiceHours: WEEK_HOURS,
    note: 'The headline number is conditional: you only get it if instances actually run in separate availability zones. The SLA pays for architecture, not intent.',
  },
  {
    id: 'bm-ec2-single',
    label: 'A single EC2 instance',
    org: 'AWS Compute SLA',
    availability: 99.5,
    weeklyServiceHours: WEEK_HOURS,
    note: 'The same cloud, one instance. The gap between this and the line above is the entire business case for redundancy, expressed in hours per month.',
  },
  {
    id: 'bm-azure-zones',
    label: 'Azure VMs across zones',
    org: 'Microsoft Azure',
    availability: 99.99,
    weeklyServiceHours: WEEK_HOURS,
    note: 'Two or more instances across two or more zones. A single VM on premium SSD is promised 99.9% — a factor of ten in budget for one architectural decision.',
  },
  {
    id: 'bm-gcs-multi',
    label: 'Cloud Storage, multi-region',
    org: 'Google Cloud',
    availability: 99.95,
    weeklyServiceHours: WEEK_HOURS,
    note: 'Note the shape of these numbers: storage tends to promise less availability than compute, because getting data back later matters more than getting it back now.',
  },
  {
    id: 'bm-five-nines',
    label: 'Carrier grade — five nines',
    org: 'Telecoms folklore',
    availability: 99.999,
    weeklyServiceHours: WEEK_HOURS,
    note: 'The classic benchmark, usually credited to telephone switch design — a claim nobody can actually source. Measured carrier uptime has often been considerably lower. Five nines is a culture, not a receipt.',
  },
  {
    id: 'bm-hundred',
    label: 'One hundred percent',
    org: 'Google SRE',
    availability: 100,
    weeklyServiceHours: WEEK_HOURS,
    note: '"100% is the wrong reliability target for basically everything (pacemakers and anti-lock brakes being notable exceptions)." Your users reach you through a laptop, a router and an ISP that are nowhere near five nines, so the last decimal is invisible to them and ruinous to you.',
  },
  {
    id: 'bm-three-nines',
    label: 'The SaaS handshake',
    org: 'Industry default',
    availability: 99.9,
    weeklyServiceHours: WEEK_HOURS,
    note: 'Three nines is what lands in most contracts because it sounds serious and costs little. Long enough to notice, short enough to blame the network.',
  },
  {
    id: 'bm-two-nines',
    label: 'Two nines and a shrug',
    org: 'Internal tooling',
    availability: 99,
    weeklyServiceHours: 40,
    note: 'Priced inside business hours, where most internal tools quietly live. Everyone calls these systems critical right up until someone asks who is on call at 3am.',
  },
];

// ---------------------------------------------------------------------------
// Spreadsheet import (header mapping and cell-text parsing)
// ---------------------------------------------------------------------------

export type RecordKey =
  | 'name' | 'metal' | 'summary' | 'window' | 'availability'
  | 'rto' | 'rpo' | 'drtest' | 'replication' | 'standby' | 'ticket';

/** Map a spreadsheet column header onto a tier field, tolerantly. */
export function normaliseHeader(header: string): RecordKey | null {
  const k = header.toLowerCase().replace(/[^a-z]/g, '');
  if (k.startsWith('name') || k === 'tier') return 'name';
  if (k.startsWith('metal')) return 'metal';
  if (k.startsWith('summary') || k.startsWith('description') || k.startsWith('definition')) return 'summary';
  if (k.includes('window') || k.includes('hours') || k.includes('hweek')) return 'window';
  if (k.includes('availability') || k === 'sla' || k.includes('target')) return 'availability';
  if (k === 'rto' || k.includes('recoverytime')) return 'rto';
  if (k === 'rpo' || k.includes('recoverypoint')) return 'rpo';
  if (k.includes('drtest') || k.includes('test') || k.includes('continuity')) return 'drtest';
  if (k.includes('replication') || k === 'repl') return 'replication';
  if (k.includes('standby') || k.includes('secondary') || k.includes('site') || k.includes('dc')) return 'standby';
  if (k.includes('ticket') || k.includes('priority')) return 'ticket';
  return null;
}

/**
 * Parse an RTO/RPO cell. Accepts "30m", "8h", "5d", bare minutes, "zero"/"0",
 * and the null spellings ("none", and for RPO "last backup").
 * Returns minutes, null (no commitment / last backup), or undefined (invalid).
 */
export function parseObjectiveText(raw: string, kind: 'rto' | 'rpo'): number | null | undefined {
  const s = raw.trim().toLowerCase();
  if (s === '' || s === 'none' || s === 'n/a' || s === 'na' || s === '-' || s === 'no commitment') {
    return null;
  }
  if (kind === 'rpo' && (s === 'last backup' || s === 'backup')) return null;
  if (s === '0' || s === 'zero' || s === 'instant') return 0;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)?$/);
  if (!m || m[1] === undefined) return undefined;
  const unit = m[2] ?? 'min';
  const factor = unit.startsWith('d') ? 1440 : unit.startsWith('h') ? 60 : 1;
  return Number(m[1]) * factor;
}

/** Parse a service-window cell: hours 1..168 or keywords. Null when invalid. */
export function parseWindowText(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (s === '') return null;
  const n = Number(s);
  if (Number.isFinite(n) && s !== '') return n >= 1 && n <= 168 ? n : null;
  if (/24\s*[x×\/]\s*(7|365)|always|full/.test(s)) return 168;
  if (/extended|7\s*[-–]\s*7|07.*19/.test(s)) return 60;
  if (/business|9\s*[-–]\s*5|09.*17/.test(s)) return 40;
  return null;
}

function matchEnum<T extends string>(raw: string, allowed: readonly T[], fallback: T): T {
  const s = raw.trim().toLowerCase();
  for (const a of allowed) if (a.toLowerCase() === s) return a;
  return fallback;
}

/** Assemble a Tier from one spreadsheet row. */
export function tierFromRecord(
  rec: Partial<Record<RecordKey, string>>,
): { tier?: Tier; error?: string } {
  const name = (rec.name ?? '').trim();
  if (!name) return { error: 'missing a name' };

  const availability = Number((rec.availability ?? '').replace('%', '').trim());
  if (!Number.isFinite(availability) || availability <= 0 || availability >= 100) {
    return { error: 'availability must be above 0 and below 100' };
  }

  const windowRaw = (rec.window ?? '').trim();
  const weekly = windowRaw === '' ? WEEK_HOURS : parseWindowText(windowRaw);
  if (weekly === null) return { error: `unrecognised service window "${windowRaw}"` };

  const rtoMinutes = parseObjectiveText(rec.rto ?? '', 'rto');
  if (rtoMinutes === undefined) return { error: `unrecognised RTO "${rec.rto ?? ''}"` };
  const rpoMinutes = parseObjectiveText(rec.rpo ?? '', 'rpo');
  if (rpoMinutes === undefined) return { error: `unrecognised RPO "${rec.rpo ?? ''}"` };

  const replRaw = (rec.replication ?? '').trim().toLowerCase();
  const replication: Replication = replRaw.includes('mirror')
    ? 'Sync + mirror'
    : replRaw.startsWith('async')
      ? 'Async'
      : replRaw.startsWith('sync')
        ? 'Sync'
        : 'None';

  const ticketRaw = (rec.ticket ?? '').trim().toUpperCase();
  const maxTicket: TicketPriority = (TICKETS as readonly string[]).includes(ticketRaw)
    ? (ticketRaw as TicketPriority)
    : 'P3';

  return {
    tier: {
      id: uid(),
      name: name.slice(0, 60),
      metal: matchEnum(rec.metal ?? '', METALS, 'Bronze'),
      summary: (rec.summary ?? '').trim().slice(0, 160),
      weeklyServiceHours: clampWeeklyHours(weekly),
      availability,
      rtoMinutes,
      rpoMinutes,
      drTest: (rec.drtest ?? '').trim().slice(0, 60),
      replication,
      secondarySite: matchEnum(rec.standby ?? '', SECONDARY_SITES, 'None'),
      maxTicket,
    },
  };
}

/**
 * Parse a serialised tier set. Accepts either the versioned envelope or a bare
 * array. Returns null when the payload is structurally unusable.
 */
export function parseTiers(json: string): Tier[] | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const arr: unknown = isRecord(data) && Array.isArray(data.tiers) ? data.tiers : data;
  if (!Array.isArray(arr)) return null;

  const out: Tier[] = [];
  for (const item of arr) {
    if (!isRecord(item)) continue;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const availability =
      typeof item.availability === 'number' &&
      Number.isFinite(item.availability) &&
      item.availability > 0 &&
      item.availability < 100
        ? item.availability
        : null;
    if (!name || availability === null) continue;

    out.push({
      id: typeof item.id === 'string' && item.id ? item.id : uid(),
      name: name.slice(0, 60),
      metal: pickEnum(item.metal, METALS, 'Bronze'),
      summary: typeof item.summary === 'string' ? item.summary.slice(0, 160) : '',
      weeklyServiceHours: clampWeeklyHours(
        typeof item.weeklyServiceHours === 'number' ? item.weeklyServiceHours : WEEK_HOURS,
      ),
      availability,
      rtoMinutes: pickMinutes(item.rtoMinutes),
      rpoMinutes: pickMinutes(item.rpoMinutes),
      drTest: typeof item.drTest === 'string' ? item.drTest.slice(0, 60) : '',
      replication: pickEnum(item.replication, REPLICATIONS, 'None'),
      secondarySite: pickEnum(item.secondarySite, SECONDARY_SITES, 'None'),
      maxTicket: pickEnum(item.maxTicket, TICKETS, 'P3'),
    });
  }
  return out.length > 0 ? out : null;
}
