/* =============================================================================
 * analysis.ts — pure graph analytics over any directed weighted graph.
 *
 * Lenses:
 *   1. Structural cut points — Tarjan articulation points plus a composite
 *      criticality score (cut point 35%, fan-in 25%, betweenness 25%,
 *      inbound weight 15%).
 *   2. Heaviest paths — entry→sink chains ranked by their weakest link, since
 *      the narrowest edge caps the whole chain.
 *   3. Cycles and reciprocal pairs — Tarjan SCC (size > 1) and A⇄B pairs.
 *   4. Group boundary — cross- vs within-group split, when names carry a group.
 *   5. Concentration — Gini over edge weights, top-share, and the heaviest
 *      pairs above the p95 edge weight.
 *   6. Depth, blast radius and isolates — BFS depth from entry nodes,
 *      transitive dependent sets, and nodes unreachable from any entry.
 *
 * Pure module: no DOM. All O(V·E) or better.
 * ========================================================================== */

import type { Edge, Graph, Node } from './graph';

export interface HeavyPath {
  nodes: string[];
  edges: { from: string; to: string; w: number }[];
  /** The narrowest edge on the path — what actually limits it. */
  bottleneck: number;
  total: number;
}

export interface CriticalRow {
  id: string;
  group: string;
  cut: boolean;
  fanIn: number;
  fanOut: number;
  btw: number;
  inW: number;
  outW: number;
  score: number;
}

export interface ReciprocalPair {
  a: string;
  b: string;
  ab: number;
  ba: number;
}

export interface HeavyEdge {
  source: string;
  target: string;
  w: number;
  sharePct: number;
}

export interface GroupBoundary {
  crossWeight: number;
  withinWeight: number;
  crossPct: number;
  topCrossFlows: { from: string; to: string; w: number }[];
  groups: number;
}

export interface BlastRow {
  id: string;
  dependents: number;
  dependentsPct: number;
  /** Inbound weight of everything that would be affected. */
  affectedWeight: number;
}

export interface Analysis {
  cutPoints: Set<string>;
  betweenness: Map<string, number>;
  maxBetweenness: number;
  entries: string[];
  paths: HeavyPath[];
  critical: CriticalRow[];
  cycles: string[][];
  reciprocal: ReciprocalPair[];
  boundary: GroupBoundary | null;
  gini: number;
  top5SharePct: number;
  heavy: HeavyEdge[];
  heavyThreshold: number;
  depth: Map<string, number>;
  maxDepth: number;
  isolates: string[];
  /** Connected fragments, largest first. More than one means split data. */
  components: string[][];
  blast: BlastRow[];
}

/* ── shared adjacency ──────────────────────────────────────────────────── */

function adjacency(g: Graph) {
  const out = new Map<string, { to: string; w: number }[]>();
  const und = new Map<string, Set<string>>();
  for (const n of g.nodes) {
    out.set(n.id, []);
    und.set(n.id, new Set());
  }
  for (const e of g.edges) {
    out.get(e.source)?.push({ to: e.target, w: e.w });
    und.get(e.source)?.add(e.target);
    und.get(e.target)?.add(e.source);
  }
  return { out, und };
}

/* ── 1. articulation points (Tarjan, on the undirected shadow) ─────────── */

/**
 * Nodes whose removal disconnects the graph. Iterative DFS, so a deep graph
 * cannot blow the stack.
 */
export function articulationPoints(g: Graph): Set<string> {
  const { und } = adjacency(g);
  const disc = new Map<string, number>();
  const low = new Map<string, number>();
  const cut = new Set<string>();
  let t = 0;

  for (const start of g.nodes.map((n) => n.id)) {
    if (disc.has(start)) continue;
    interface Frame {
      u: string;
      parent: string | null;
      it: Iterator<string>;
      children: number;
    }
    const mk = (u: string, parent: string | null): Frame => ({
      u,
      parent,
      it: (und.get(u) ?? new Set<string>()).values(),
      children: 0,
    });
    disc.set(start, ++t);
    low.set(start, t);
    const stack: Frame[] = [mk(start, null)];
    while (stack.length) {
      const f = stack[stack.length - 1];
      if (!f) break;
      const step = f.it.next();
      if (step.done) {
        stack.pop();
        const p = stack[stack.length - 1];
        if (p) {
          low.set(p.u, Math.min(low.get(p.u) ?? 0, low.get(f.u) ?? 0));
          if (p.parent !== null && (low.get(f.u) ?? 0) >= (disc.get(p.u) ?? 0)) cut.add(p.u);
        }
        if (f.parent === null && f.children > 1) cut.add(f.u);
        continue;
      }
      const v = step.value as string;
      if (!disc.has(v)) {
        f.children += 1;
        disc.set(v, ++t);
        low.set(v, t);
        stack.push(mk(v, f.u));
      } else if (v !== f.parent) {
        low.set(f.u, Math.min(low.get(f.u) ?? 0, disc.get(v) ?? 0));
      }
    }
  }
  return cut;
}

/* ── 2. betweenness centrality (Brandes, directed, unweighted) ─────────── */

export function betweennessCentrality(g: Graph): Map<string, number> {
  const { out } = adjacency(g);
  const ids = g.nodes.map((n) => n.id);
  const CB = new Map<string, number>(ids.map((id) => [id, 0]));

  for (const s of ids) {
    const S: string[] = [];
    const P = new Map<string, string[]>(ids.map((id) => [id, []]));
    const sigma = new Map<string, number>(ids.map((id) => [id, 0]));
    sigma.set(s, 1);
    const dist = new Map<string, number>(ids.map((id) => [id, -1]));
    dist.set(s, 0);
    const Q = [s];
    let qi = 0;
    while (qi < Q.length) {
      const v = Q[qi];
      qi += 1;
      if (v === undefined) break;
      S.push(v);
      for (const { to: w } of out.get(v) ?? []) {
        if ((dist.get(w) ?? -1) < 0) {
          dist.set(w, (dist.get(v) ?? 0) + 1);
          Q.push(w);
        }
        if (dist.get(w) === (dist.get(v) ?? 0) + 1) {
          sigma.set(w, (sigma.get(w) ?? 0) + (sigma.get(v) ?? 0));
          P.get(w)?.push(v);
        }
      }
    }
    const delta = new Map<string, number>(ids.map((id) => [id, 0]));
    for (let i = S.length - 1; i >= 0; i -= 1) {
      const w = S[i];
      if (w === undefined) continue;
      for (const v of P.get(w) ?? []) {
        delta.set(
          v,
          (delta.get(v) ?? 0) + ((sigma.get(v) ?? 0) / (sigma.get(w) || 1)) * (1 + (delta.get(w) ?? 0)),
        );
      }
      if (w !== s) CB.set(w, (CB.get(w) ?? 0) + (delta.get(w) ?? 0));
    }
  }
  return CB;
}

/* ── entry detection ───────────────────────────────────────────────────── */

/** Nodes nothing points at; falls back to the heaviest senders. */
export function detectEntries(g: Graph): string[] {
  const entries = g.nodes
    .filter((n) => n.inDeg === 0)
    .sort((a, b) => b.outW - a.outW)
    .map((n) => n.id);
  if (entries.length) return entries;
  return g.nodes
    .slice()
    .sort((a, b) => b.outW - a.outW)
    .slice(0, 3)
    .map((n) => n.id);
}

/* ── 3. heaviest paths ─────────────────────────────────────────────────── */

export function heaviestPaths(g: Graph, sources: readonly string[], limit = 12): HeavyPath[] {
  const { out } = adjacency(g);
  const paths: HeavyPath[] = [];
  let budget = 40000;

  const dfs = (
    node: string,
    visited: Set<string>,
    acc: HeavyPath['edges'],
    minW: number,
    total: number,
  ): void => {
    budget -= 1;
    if (budget < 0) return;
    const outs = (out.get(node) ?? []).filter((e) => !visited.has(e.to));
    if (!outs.length || acc.length >= 10) {
      if (acc.length >= 2) {
        paths.push({ nodes: [...visited], edges: acc.slice(), bottleneck: minW, total });
      }
      return;
    }
    outs.sort((a, b) => b.w - a.w);
    for (const e of outs.slice(0, 6)) {
      visited.add(e.to);
      acc.push({ from: node, to: e.to, w: e.w });
      dfs(e.to, visited, acc, Math.min(minW, e.w), total + e.w);
      acc.pop();
      visited.delete(e.to);
    }
  };

  for (const s of sources) dfs(s, new Set([s]), [], Infinity, 0);

  const seen = new Set<string>();
  const unique: HeavyPath[] = [];
  const push = (p: HeavyPath): void => {
    const k = p.nodes.join('→');
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(p);
    }
  };
  paths.slice().sort((a, b) => b.bottleneck - a.bottleneck).slice(0, 10).forEach(push);
  paths.slice().sort((a, b) => b.total - a.total).slice(0, 6).forEach(push);
  unique.sort((a, b) => b.bottleneck - a.bottleneck);
  return unique.slice(0, limit);
}

/* ── 4. cycles (Tarjan SCC) and reciprocal pairs ───────────────────────── */

export function stronglyConnectedComponents(g: Graph): string[][] {
  const { out } = adjacency(g);
  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];
  let counter = 0;

  for (const start of g.nodes.map((n) => n.id)) {
    if (index.has(start)) continue;
    interface Frame {
      v: string;
      it: Iterator<{ to: string; w: number }>;
    }
    const frames: Frame[] = [];
    const open = (v: string): void => {
      index.set(v, counter);
      lowlink.set(v, counter);
      counter += 1;
      stack.push(v);
      onStack.add(v);
      frames.push({ v, it: (out.get(v) ?? [])[Symbol.iterator]() });
    };
    open(start);
    while (frames.length) {
      const f = frames[frames.length - 1];
      if (!f) break;
      const step = f.it.next();
      if (step.done) {
        frames.pop();
        if (lowlink.get(f.v) === index.get(f.v)) {
          const comp: string[] = [];
          for (;;) {
            const w = stack.pop();
            if (w === undefined) break;
            onStack.delete(w);
            comp.push(w);
            if (w === f.v) break;
          }
          if (comp.length > 1) sccs.push(comp.reverse());
        }
        const p = frames[frames.length - 1];
        if (p) lowlink.set(p.v, Math.min(lowlink.get(p.v) ?? 0, lowlink.get(f.v) ?? 0));
        continue;
      }
      const w = step.value.to;
      if (!index.has(w)) open(w);
      else if (onStack.has(w)) lowlink.set(f.v, Math.min(lowlink.get(f.v) ?? 0, index.get(w) ?? 0));
    }
  }
  return sccs.sort((a, b) => b.length - a.length);
}

export function reciprocalPairs(g: Graph): ReciprocalPair[] {
  const wOf = new Map<string, number>();
  for (const e of g.edges) wOf.set(`${e.source} ${e.target}`, e.w);
  const seen = new Set<string>();
  const out: ReciprocalPair[] = [];
  for (const e of g.edges) {
    if (wOf.get(`${e.target} ${e.source}`) === undefined) continue;
    const key = [e.source, e.target].sort().join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    const [a, b] = e.source < e.target ? [e.source, e.target] : [e.target, e.source];
    out.push({
      a: a ?? '',
      b: b ?? '',
      ab: wOf.get(`${a} ${b}`) ?? 0,
      ba: wOf.get(`${b} ${a}`) ?? 0,
    });
  }
  return out.sort((x, y) => y.ab + y.ba - (x.ab + x.ba));
}

/* ── 5. group boundary ─────────────────────────────────────────────────── */

/** Cross-group vs within-group split. Null when the names carry no grouping. */
export function groupBoundary(g: Graph): GroupBoundary | null {
  const groupOf = new Map(g.nodes.map((n) => [n.id, n.group]));
  const groups = new Set(groupOf.values());
  if (groups.size < 2 || groups.size === g.nodes.length) return null;

  let crossWeight = 0;
  let withinWeight = 0;
  const crossAgg = new Map<string, number>();
  for (const e of g.edges) {
    const from = groupOf.get(e.source) ?? '';
    const to = groupOf.get(e.target) ?? '';
    if (from === to) withinWeight += e.w;
    else {
      crossWeight += e.w;
      const k = `${from}→${to}`;
      crossAgg.set(k, (crossAgg.get(k) ?? 0) + e.w);
    }
  }
  const denom = crossWeight + withinWeight || 1;
  const topCrossFlows = [...crossAgg.entries()]
    .map(([k, w]) => {
      const [from = '', to = ''] = k.split('→');
      return { from, to, w };
    })
    .sort((a, b) => b.w - a.w)
    .slice(0, 8);

  return {
    crossWeight,
    withinWeight,
    crossPct: (100 * crossWeight) / denom,
    topCrossFlows,
    groups: groups.size,
  };
}

/* ── 6. concentration ──────────────────────────────────────────────────── */

/** Gini over edge weights: 0 = perfectly even, 1 = one edge is everything. */
export function weightGini(g: Graph): number {
  const ws = g.edges.map((e) => e.w).sort((a, b) => a - b);
  const n = ws.length;
  if (n < 2) return 0;
  const sum = ws.reduce((a, b) => a + b, 0);
  if (!sum) return 0;
  let cum = 0;
  for (let i = 0; i < n; i += 1) cum += (i + 1) * (ws[i] ?? 0);
  return (2 * cum) / (n * sum) - (n + 1) / n;
}

export function heavyEdges(g: Graph): { heavy: HeavyEdge[]; threshold: number } {
  const total = g.edges.reduce((a, e) => a + e.w, 0) || 1;
  const ws = g.edges.map((e) => e.w).sort((a, b) => a - b);
  if (!ws.length) return { heavy: [], threshold: 0 };
  const p95 = ws[Math.min(ws.length - 1, Math.floor(0.95 * ws.length))] ?? 0;
  const heavy = g.edges
    .filter((e) => e.w >= p95)
    .map((e) => ({ source: e.source, target: e.target, w: e.w, sharePct: (100 * e.w) / total }))
    .sort((a, b) => b.w - a.w);
  return { heavy, threshold: p95 };
}

/* ── 7. depth, blast radius, isolates ──────────────────────────────────── */

/** BFS hop-depth from the entry set. Unreached nodes are absent. */
export function depthFrom(g: Graph, entries: readonly string[]): Map<string, number> {
  const { out } = adjacency(g);
  const depth = new Map<string, number>();
  const q: string[] = [];
  for (const id of entries) {
    if (out.has(id) && !depth.has(id)) {
      depth.set(id, 0);
      q.push(id);
    }
  }
  let qi = 0;
  while (qi < q.length) {
    const v = q[qi];
    qi += 1;
    if (v === undefined) break;
    for (const { to } of out.get(v) ?? []) {
      if (!depth.has(to)) {
        depth.set(to, (depth.get(v) ?? 0) + 1);
        q.push(to);
      }
    }
  }
  return depth;
}

/**
 * Weakly connected components, largest first. Ignores edge direction.
 *
 * The original tool defined "orphans" as anything unreachable from a named
 * gateway. With arbitrary data there is no such privileged set — every
 * in-degree-zero node is an entry — so that test would always come back empty.
 * Disconnected fragments are the useful generic equivalent: they tell you the
 * data is really several unrelated graphs.
 */
export function weaklyConnectedComponents(g: Graph): string[][] {
  const { und } = adjacency(g);
  const seen = new Set<string>();
  const comps: string[][] = [];
  for (const n of g.nodes) {
    if (seen.has(n.id)) continue;
    const comp: string[] = [];
    const q = [n.id];
    seen.add(n.id);
    let qi = 0;
    while (qi < q.length) {
      const v = q[qi];
      qi += 1;
      if (v === undefined) break;
      comp.push(v);
      for (const w of und.get(v) ?? []) {
        if (!seen.has(w)) {
          seen.add(w);
          q.push(w);
        }
      }
    }
    comps.push(comp);
  }
  return comps.sort((a, b) => b.length - a.length);
}

/** Transitive upstream dependents per node — who is affected if it fails. */
export function blastRadius(g: Graph): BlastRow[] {
  const rin = new Map<string, string[]>();
  for (const n of g.nodes) rin.set(n.id, []);
  for (const e of g.edges) rin.get(e.target)?.push(e.source);
  const inWOf = new Map(g.nodes.map((n) => [n.id, n.inW]));
  const nTotal = Math.max(1, g.nodes.length - 1);

  return g.nodes
    .map((n) => {
      const seen = new Set<string>([n.id]);
      const q = [n.id];
      let qi = 0;
      while (qi < q.length) {
        const v = q[qi];
        qi += 1;
        if (v === undefined) break;
        for (const up of rin.get(v) ?? []) {
          if (!seen.has(up)) {
            seen.add(up);
            q.push(up);
          }
        }
      }
      seen.delete(n.id);
      let affectedWeight = 0;
      for (const id of seen) affectedWeight += inWOf.get(id) ?? 0;
      return {
        id: n.id,
        dependents: seen.size,
        dependentsPct: (100 * seen.size) / nTotal,
        affectedWeight,
      };
    })
    .sort((a, b) => b.dependents - a.dependents || b.affectedWeight - a.affectedWeight);
}

/* ── composite ─────────────────────────────────────────────────────────── */

export function analyse(g: Graph): Analysis {
  const cutPoints = articulationPoints(g);
  const betweenness = betweennessCentrality(g);
  const maxBetweenness = Math.max(1, ...betweenness.values());
  const entries = detectEntries(g);
  const paths = heaviestPaths(g, entries);

  const maxFanIn = Math.max(1, ...g.nodes.map((n) => n.deps.size));
  const maxInW = Math.max(1, ...g.nodes.map((n) => n.inW));
  const critical: CriticalRow[] = g.nodes
    .map((n: Node) => ({
      id: n.id,
      group: n.group,
      cut: cutPoints.has(n.id),
      fanIn: n.deps.size,
      fanOut: n.feeds.size,
      btw: betweenness.get(n.id) ?? 0,
      inW: n.inW,
      outW: n.outW,
      score:
        0.35 * (cutPoints.has(n.id) ? 1 : 0) +
        0.25 * (n.deps.size / maxFanIn) +
        0.25 * ((betweenness.get(n.id) ?? 0) / maxBetweenness) +
        0.15 * (n.inW / maxInW),
    }))
    .sort((a, b) => b.score - a.score);

  const cycles = stronglyConnectedComponents(g);
  const reciprocal = reciprocalPairs(g);
  const boundary = groupBoundary(g);
  const gini = weightGini(g);
  const totalW = g.edges.reduce((a, e) => a + e.w, 0) || 1;
  const top5SharePct =
    (100 *
      g.edges
        .map((e) => e.w)
        .sort((a, b) => b - a)
        .slice(0, 5)
        .reduce((a, b) => a + b, 0)) /
    totalW;
  const { heavy, threshold: heavyThreshold } = heavyEdges(g);

  const depth = depthFrom(g, entries);
  const maxDepth = Math.max(0, ...depth.values());
  // Everything outside the largest connected fragment.
  const components = weaklyConnectedComponents(g);
  const isolates = components
    .slice(1)
    .flat()
    .sort();
  const blast = blastRadius(g);

  return {
    cutPoints,
    betweenness,
    maxBetweenness,
    entries,
    paths,
    critical,
    cycles,
    reciprocal,
    boundary,
    gini,
    top5SharePct,
    heavy,
    heavyThreshold,
    depth,
    maxDepth,
    isolates,
    components,
    blast,
  };
}

/* ── sunburst hierarchy ────────────────────────────────────────────────── */

export type SunburstDir = 'in' | 'out';

export interface SunburstNode {
  name: string;
  kind: 'root' | 'group' | 'node' | 'partner';
  /** Set on partner leaves only — the edge weight. */
  value?: number;
  children?: SunburstNode[];
}

/**
 * Fold the graph into three rings: group → anchor node → partner leaves, with
 * arc size the edge weight. Every edge appears exactly once, so ring areas are
 * true shares of the total. "in" anchors on targets (who feeds this), "out"
 * anchors on sources (what this feeds).
 */
export function sunburstHierarchy(g: Graph, dir: SunburstDir): SunburstNode {
  const nodeOf = new Map(g.nodes.map((n) => [n.id, n]));
  const byGroup = new Map<string, SunburstNode>();
  const byNode = new Map<string, SunburstNode>();
  const root: SunburstNode = { name: 'root', kind: 'root', children: [] };

  for (const e of g.edges) {
    const anchor = dir === 'in' ? e.target : e.source;
    const partner = dir === 'in' ? e.source : e.target;
    const groupName = nodeOf.get(anchor)?.group ?? 'other';
    let grp = byGroup.get(groupName);
    if (!grp) {
      grp = { name: groupName, kind: 'group', children: [] };
      byGroup.set(groupName, grp);
      root.children?.push(grp);
    }
    let anchorNode = byNode.get(anchor);
    if (!anchorNode) {
      anchorNode = { name: anchor, kind: 'node', children: [] };
      byNode.set(anchor, anchorNode);
      grp.children?.push(anchorNode);
    }
    anchorNode.children?.push({ name: partner, kind: 'partner', value: e.w });
  }
  return root;
}

/* ── CSV export ────────────────────────────────────────────────────────── */

const q = (s: string | number): string => {
  const v = String(s);
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};

/** The analysis as a CSV workbook-ish block, for pasting into a report. */
export function analysisToCSV(g: Graph, a: Analysis): string {
  const L: string[] = [];
  L.push('# Correlation analysis');
  L.push(`# ${g.nodes.length} nodes, ${g.edges.length} links, total weight ${g.total}`);
  L.push('');

  L.push('## Criticality');
  L.push('node,group,cut point,fan in,fan out,betweenness,weight in,weight out,score');
  for (const r of a.critical.slice(0, 40)) {
    L.push(
      [
        q(r.id),
        q(r.group),
        r.cut ? 'yes' : 'no',
        r.fanIn,
        r.fanOut,
        r.btw.toFixed(2),
        r.inW,
        r.outW,
        r.score.toFixed(4),
      ].join(','),
    );
  }
  L.push('');

  L.push('## Blast radius');
  L.push('node,dependents,dependents %,affected weight');
  for (const r of a.blast.slice(0, 40)) {
    L.push([q(r.id), r.dependents, r.dependentsPct.toFixed(1), r.affectedWeight].join(','));
  }
  L.push('');

  L.push('## Heaviest links');
  L.push('source,target,weight,share %');
  for (const e of a.heavy.slice(0, 40)) {
    L.push([q(e.source), q(e.target), e.w, e.sharePct.toFixed(2)].join(','));
  }
  L.push('');

  L.push('## Concentration');
  L.push(`gini,${a.gini.toFixed(4)}`);
  L.push(`top 5 link share %,${a.top5SharePct.toFixed(2)}`);
  L.push(`cycles,${a.cycles.length}`);
  L.push(`reciprocal pairs,${a.reciprocal.length}`);
  L.push(`isolates,${a.isolates.length}`);
  L.push(`connected fragments,${a.components.length}`);
  if (a.boundary) {
    L.push(`groups,${a.boundary.groups}`);
    L.push(`cross-group share %,${a.boundary.crossPct.toFixed(2)}`);
  }
  return L.join('\n');
}

export type { Edge, Graph, Node };
