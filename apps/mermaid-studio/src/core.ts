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
