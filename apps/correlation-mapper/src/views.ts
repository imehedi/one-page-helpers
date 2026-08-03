// views.ts — the five D3 renderings. Each takes an SVG element, the graph and
// a palette, and draws. No framework: the D3 calls are the same ones a React
// effect would make, just without the wrapper.

import * as d3 from 'd3';
import type { Analysis, SunburstDir } from './analysis';
import { sunburstHierarchy } from './analysis';
import type { Edge, Graph } from './graph';

export interface Palette {
  ink: string;
  inkSoft: string;
  line: string;
  accent: string;
  accentSoft: string;
  bg: string;
  warm: string;
  cool: string;
}

export interface ViewContext {
  svg: SVGSVGElement;
  graph: Graph;
  analysis: Analysis;
  palette: Palette;
  /** Called when the user picks a node, so the page can show detail. */
  onSelect?: (id: string | null) => void;
  selected?: string | null;
}

const MAX_CHORD = 40;
const MAX_BUNDLE = 120;

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 8;

function clear(svg: SVGSVGElement): d3.Selection<SVGSVGElement, unknown, null, undefined> {
  const sel = d3.select(svg);
  sel.selectAll('*').remove();
  return sel;
}

function size(svg: SVGSVGElement): { w: number; h: number } {
  const rect = svg.getBoundingClientRect();
  return { w: Math.max(320, rect.width || 900), h: Math.max(280, rect.height || 600) };
}

/** Zoom and pan handle shared by every chart view. */
export interface ZoomApi {
  in(): void;
  out(): void;
  reset(): void;
  /** Scale and centre the drawn content to fill the canvas. */
  fit(): void;
  scale(): number;
  onChange(cb: (scale: number) => void): void;
}

/**
 * Create the zoom container and wire drag-to-pan plus wheel zoom.
 *
 * Every view draws into the returned group rather than into the SVG directly,
 * so one behaviour covers all of them: dragging the background pans, the wheel
 * zooms, and the buttons drive the same transform.
 */
function mountCanvas(
  sel: d3.Selection<SVGSVGElement, unknown, null, undefined>,
  w: number,
  h: number,
): { root: d3.Selection<SVGGElement, unknown, null, undefined>; zoom: ZoomApi } {
  const root = sel.append('g').attr('class', 'cm-zoom-root');
  let listener: ((scale: number) => void) | null = null;

  const behaviour = d3
    .zoom<SVGSVGElement, unknown>()
    .scaleExtent([MIN_ZOOM, MAX_ZOOM])
    .on('zoom', (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
      root.attr('transform', event.transform.toString());
      listener?.(event.transform.k);
    });

  sel.call(behaviour);
  // Double-click zooming fights fit-to-view; the buttons are clearer.
  sel.on('dblclick.zoom', null);
  sel.style('cursor', 'grab');
  sel.on('pointerdown.cursor', () => sel.style('cursor', 'grabbing'));
  sel.on('pointerup.cursor pointerleave.cursor', () => sel.style('cursor', 'grab'));

  const by = (factor: number): void => {
    sel.transition().duration(180).call(behaviour.scaleBy, factor);
  };

  const fit = (): void => {
    const node = root.node();
    if (!node) return;
    let box: { x: number; y: number; width: number; height: number };
    try {
      box = node.getBBox();
    } catch {
      return; // no layout engine (headless): leave the transform alone
    }
    if (!box.width || !box.height) return;
    const pad = 24;
    const k = Math.min((w - pad * 2) / box.width, (h - pad * 2) / box.height, MAX_ZOOM);
    const scale = Math.max(MIN_ZOOM, k);
    const tx = w / 2 - scale * (box.x + box.width / 2);
    const ty = h / 2 - scale * (box.y + box.height / 2);
    sel
      .transition()
      .duration(220)
      .call(behaviour.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
  };

  return {
    root,
    zoom: {
      in: () => by(1.3),
      out: () => by(1 / 1.3),
      reset: () => {
        sel.transition().duration(200).call(behaviour.transform, d3.zoomIdentity);
      },
      fit,
      scale: () => d3.zoomTransform(sel.node() as SVGSVGElement).k,
      onChange: (cb) => {
        listener = cb;
      },
    },
  };
}

/** A view that has been drawn: stop it, and drive its zoom. */
export interface ViewHandle {
  destroy(): void;
  zoom: ZoomApi;
}

const NO_ZOOM: ZoomApi = {
  in: () => undefined,
  out: () => undefined,
  reset: () => undefined,
  fit: () => undefined,
  scale: () => 1,
  onChange: () => undefined,
};

export { NO_ZOOM };

/** Ten-step ramp from the app's own accent, so views match the page. */
export function groupColour(palette: Palette, groups: readonly string[]): (g: string) => string {
  const scale = d3
    .scaleOrdinal<string, string>()
    .domain(groups)
    .range(
      d3.quantize(
        d3.interpolateHslLong(palette.accent, palette.warm),
        Math.max(3, Math.min(12, groups.length)),
      ),
    );
  return (g: string) => scale(g);
}

/* ── 1. network ────────────────────────────────────────────────────────── */

interface SimNode extends d3.SimulationNodeDatum {
  id: string;
  group: string;
  r: number;
  cut: boolean;
}
interface SimLink extends d3.SimulationLinkDatum<SimNode> {
  source: string | SimNode;
  target: string | SimNode;
  w: number;
}

export function renderNetwork(ctx: ViewContext): ViewHandle {
  const { svg, graph, analysis, palette } = ctx;
  const sel = clear(svg);
  const { w, h } = size(svg);
  sel.attr('viewBox', `0 0 ${w} ${h}`);
  const { root, zoom } = mountCanvas(sel, w, h);

  const maxW = d3.max(graph.edges, (e) => e.w) ?? 1;
  const maxDeg = d3.max(graph.nodes, (n) => n.inW + n.outW) ?? 1;
  const colour = groupColour(palette, [...new Set(graph.nodes.map((n) => n.group))]);

  const nodes: SimNode[] = graph.nodes.map((n) => ({
    id: n.id,
    group: n.group,
    r: 4 + 10 * Math.sqrt((n.inW + n.outW) / maxDeg),
    cut: analysis.cutPoints.has(n.id),
  }));
  const links: SimLink[] = graph.edges.map((e) => ({ source: e.source, target: e.target, w: e.w }));

  // Arrowhead, tinted to the line colour.
  sel
    .append('defs')
    .append('marker')
    .attr('id', 'cm-arrow')
    .attr('viewBox', '0 -5 10 10')
    .attr('refX', 22)
    .attr('markerWidth', 5)
    .attr('markerHeight', 5)
    .attr('orient', 'auto')
    .append('path')
    .attr('d', 'M0,-4L9,0L0,4')
    .attr('fill', palette.line);

  const link = root
    .append('g')
    .selectAll('line')
    .data(links)
    .join('line')
    .attr('stroke', palette.line)
    .attr('stroke-opacity', 0.75)
    .attr('stroke-width', (d) => 0.6 + 3.4 * Math.sqrt(d.w / maxW))
    .attr('marker-end', 'url(#cm-arrow)');

  const node = root
    .append('g')
    .selectAll<SVGGElement, SimNode>('g')
    .data(nodes)
    .join('g')
    .attr('class', 'cm-node')
    .style('cursor', 'grab');

  node
    .append('circle')
    .attr('r', (d) => d.r)
    .attr('fill', (d) => colour(d.group))
    .attr('stroke', (d) => (d.cut ? palette.warm : palette.bg))
    .attr('stroke-width', (d) => (d.cut ? 2.5 : 1.5))
    .attr('stroke-dasharray', (d) => (d.cut ? '3 2' : null));

  node
    .append('title')
    .text((d) => `${d.id}${d.cut ? ' · cut point' : ''}`);

  node
    .append('text')
    .text((d) => d.id)
    .attr('x', (d) => d.r + 4)
    .attr('y', 4)
    .attr('font-size', 11)
    .attr('fill', palette.inkSoft)
    .style('pointer-events', 'none');

  node.on('click', (_event, d) => ctx.onSelect?.(d.id));

  const sim = d3
    .forceSimulation<SimNode>(nodes)
    .force(
      'link',
      d3
        .forceLink<SimNode, SimLink>(links)
        .id((d) => d.id)
        .distance((d) => 60 + 60 * (1 - d.w / maxW))
        .strength(0.4),
    )
    .force('charge', d3.forceManyBody().strength(-260))
    .force('center', d3.forceCenter(w / 2, h / 2))
    .force(
      'collide',
      d3.forceCollide<SimNode>().radius((d) => d.r + 12),
    )
    .on('tick', () => {
      link
        .attr('x1', (d) => (d.source as SimNode).x ?? 0)
        .attr('y1', (d) => (d.source as SimNode).y ?? 0)
        .attr('x2', (d) => (d.target as SimNode).x ?? 0)
        .attr('y2', (d) => (d.target as SimNode).y ?? 0);
      node.attr('transform', (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
    });

  node.call(
    d3
      .drag<SVGGElement, SimNode>()
      .on('start', (event, d) => {
        if (!event.active) sim.alphaTarget(0.25).restart();
        d.fx = d.x;
        d.fy = d.y;
      })
      .on('drag', (event, d) => {
        d.fx = event.x;
        d.fy = event.y;
      })
      .on('end', (event, d) => {
        if (!event.active) sim.alphaTarget(0);
        // Stay pinned where dropped — the point of dragging is to arrange.
        d.fx = event.x;
        d.fy = event.y;
      }),
  );

  return { destroy: () => sim.stop(), zoom };
}

/* ── 2. chord ──────────────────────────────────────────────────────────── */

export function renderChord(ctx: ViewContext): ViewHandle {
  const { svg, graph, palette } = ctx;
  const sel = clear(svg);
  const { w, h } = size(svg);
  sel.attr('viewBox', `0 0 ${w} ${h}`);
  const { root: canvas, zoom } = mountCanvas(sel, w, h);

  const top = graph.nodes.slice(0, MAX_CHORD).map((n) => n.id);
  const index = new Map(top.map((id, i) => [id, i]));
  const M: number[][] = top.map(() => new Array<number>(top.length).fill(0));
  for (const e of graph.edges) {
    const i = index.get(e.source);
    const j = index.get(e.target);
    if (i === undefined || j === undefined) continue;
    const row = M[i];
    if (row) row[j] = (row[j] ?? 0) + e.w;
  }

  const radius = Math.max(60, Math.min(w, h) / 2 - 110);
  const root = canvas.append('g').attr('transform', `translate(${w / 2},${h / 2})`);
  const chord = d3.chordDirected().padAngle(0.035).sortSubgroups(d3.descending)(M);
  const colour = groupColour(palette, top);

  const arc = d3.arc<d3.ChordGroup>().innerRadius(radius).outerRadius(radius + 12);
  const ribbon = d3.ribbonArrow<d3.Chord, d3.ChordSubgroup>().radius(radius - 2);

  root
    .append('g')
    .selectAll('path')
    .data(chord)
    .join('path')
    .attr('d', (d) => ribbon(d) ?? '')
    .attr('fill', (d) => colour(top[d.source.index] ?? ''))
    .attr('fill-opacity', 0.55)
    .attr('stroke', palette.bg)
    .attr('stroke-width', 0.4)
    .append('title')
    .text((d) => `${top[d.source.index]} → ${top[d.target.index]}: ${d.source.value}`);

  const groups = root.append('g').selectAll('g').data(chord.groups).join('g');
  groups
    .append('path')
    .attr('d', (d) => arc(d) ?? '')
    .attr('fill', (d) => colour(top[d.index] ?? ''))
    .style('cursor', 'pointer')
    .on('click', (_e, d) => ctx.onSelect?.(top[d.index] ?? null));

  groups
    .append('text')
    .attr('dy', '0.35em')
    .attr('transform', (d) => {
      const angle = ((d.startAngle + d.endAngle) / 2) * (180 / Math.PI) - 90;
      const flip = angle > 90 ? 'rotate(180)' : '';
      return `rotate(${angle}) translate(${radius + 18}) ${flip}`;
    })
    .attr('text-anchor', (d) => ((d.startAngle + d.endAngle) / 2 > Math.PI ? 'end' : 'start'))
    .attr('font-size', 10)
    .attr('fill', palette.inkSoft)
    .text((d) => top[d.index] ?? '');

  return { destroy: () => undefined, zoom };
}

/* ── 3. bundle (hierarchical edge bundling) ────────────────────────────── */

interface BundleDatum {
  name: string;
  /** Present on leaves only. */
  id?: string;
  group?: string;
  children?: BundleDatum[];
}

export function renderBundle(ctx: ViewContext): ViewHandle {
  const { svg, graph, palette } = ctx;
  const sel = clear(svg);
  const { w, h } = size(svg);
  sel.attr('viewBox', `0 0 ${w} ${h}`);
  const { root: canvas, zoom } = mountCanvas(sel, w, h);

  const keep = new Set(graph.nodes.slice(0, MAX_BUNDLE).map((n) => n.id));
  const leaves: BundleDatum[] = graph.nodes
    .filter((n) => keep.has(n.id))
    .map((n) => ({ name: n.id, id: n.id, group: n.group }));

  // Group → leaf hierarchy.
  const byGroup = d3.group(leaves, (d) => d.group ?? '');
  const hierarchy: BundleDatum = {
    name: 'root',
    children: [...byGroup.entries()].map(([group, items]) => ({ name: group, children: items })),
  };

  const radius = Math.max(60, Math.min(w, h) / 2 - 120);
  const rootNode = d3
    .cluster<BundleDatum>()
    .size([2 * Math.PI, radius])(
      d3.hierarchy<BundleDatum>(hierarchy).sort((a, b) => d3.ascending(a.data.name, b.data.name)),
    );

  const nodeById = new Map<string, d3.HierarchyPointNode<BundleDatum>>();
  rootNode.each((d) => {
    if (d.data.id) nodeById.set(d.data.id, d);
  });

  const root = canvas.append('g').attr('transform', `translate(${w / 2},${h / 2})`);
  const line = d3
    .lineRadial<d3.HierarchyPointNode<BundleDatum>>()
    .curve(d3.curveBundle.beta(0.85))
    .radius((d) => d.y)
    .angle((d) => d.x);

  const colour = groupColour(palette, [...byGroup.keys()]);

  const paths = graph.edges
    .filter((e) => nodeById.has(e.source) && nodeById.has(e.target))
    .map((e) => {
      const a = nodeById.get(e.source);
      const b = nodeById.get(e.target);
      if (!a || !b) return null;
      return { edge: e, path: a.path(b) as d3.HierarchyPointNode<BundleDatum>[] };
    })
    .filter(
      (p): p is { edge: Edge; path: d3.HierarchyPointNode<BundleDatum>[] } => p !== null,
    );

  const maxW = d3.max(graph.edges, (e) => e.w) ?? 1;
  root
    .append('g')
    .attr('fill', 'none')
    .selectAll('path')
    .data(paths)
    .join('path')
    .attr('d', (d) => line(d.path))
    .attr('stroke', palette.line)
    .attr('stroke-opacity', 0.6)
    .attr('stroke-width', (d) => 0.5 + 2 * Math.sqrt(d.edge.w / maxW))
    .append('title')
    .text((d) => `${d.edge.source} → ${d.edge.target}: ${d.edge.w}`);

  root
    .append('g')
    .selectAll('text')
    .data(rootNode.leaves())
    .join('text')
    .attr('transform', (d) => {
      const angle = (d.x * 180) / Math.PI - 90;
      return `rotate(${angle}) translate(${d.y + 8},0)${d.x >= Math.PI ? ' rotate(180)' : ''}`;
    })
    .attr('dy', '0.31em')
    .attr('text-anchor', (d) => (d.x < Math.PI ? 'start' : 'end'))
    .attr('font-size', 10)
    .attr('fill', (d) => colour(d.data.group ?? ''))
    .style('cursor', 'pointer')
    .text((d) => d.data.name)
    .on('click', (_e, d) => ctx.onSelect?.(d.data.id ?? null));

  return { destroy: () => undefined, zoom };
}

/* ── 4. sunburst ───────────────────────────────────────────────────────── */

export function renderSunburst(ctx: ViewContext, dir: SunburstDir): ViewHandle {
  const { svg, graph, palette } = ctx;
  const sel = clear(svg);
  const { w, h } = size(svg);
  sel.attr('viewBox', `0 0 ${w} ${h}`);
  const { root: canvas, zoom } = mountCanvas(sel, w, h);

  const data = sunburstHierarchy(graph, dir);
  const radius = Math.max(60, Math.min(w, h) / 2 - 20);
  const root = d3
    .hierarchy(data as never)
    .sum((d) => (d as { value?: number }).value ?? 0)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

  d3.partition<never>().size([2 * Math.PI, radius])(root);

  const groups = [...new Set(graph.nodes.map((n) => n.group))];
  const colour = groupColour(palette, groups);

  const arc = d3
    .arc<d3.HierarchyRectangularNode<never>>()
    .startAngle((d) => d.x0)
    .endAngle((d) => d.x1)
    .padAngle(0.004)
    .innerRadius((d) => d.y0)
    .outerRadius((d) => d.y1 - 1);

  const g = canvas.append('g').attr('transform', `translate(${w / 2},${h / 2})`);
  const nodes = (root.descendants() as d3.HierarchyRectangularNode<never>[]).filter((d) => d.depth > 0);

  g.append('g')
    .selectAll('path')
    .data(nodes)
    .join('path')
    .attr('d', (d) => arc(d) ?? '')
    .attr('fill', (d) => {
      const top = d.ancestors().find((a) => a.depth === 1);
      const name = (top?.data as { name?: string } | undefined)?.name ?? '';
      return colour(name);
    })
    .attr('fill-opacity', (d) => (d.depth === 1 ? 0.95 : d.depth === 2 ? 0.7 : 0.45))
    .attr('stroke', palette.bg)
    .attr('stroke-width', 0.5)
    .style('cursor', 'pointer')
    .on('click', (_e, d) => {
      const kind = (d.data as { kind?: string }).kind;
      const name = (d.data as { name?: string }).name;
      ctx.onSelect?.(kind === 'node' ? name ?? null : null);
    })
    .append('title')
    .text((d) => `${(d.data as { name?: string }).name ?? ''}: ${d.value ?? 0}`);

  // Label only the arcs with room for text.
  g.append('g')
    .selectAll('text')
    .data(nodes.filter((d) => d.x1 - d.x0 > 0.06 && d.y1 - d.y0 > 14))
    .join('text')
    .attr('transform', (d) => {
      const angle = (((d.x0 + d.x1) / 2) * 180) / Math.PI - 90;
      const r = (d.y0 + d.y1) / 2;
      return `rotate(${angle}) translate(${r},0)${angle > 90 ? ' rotate(180)' : ''}`;
    })
    .attr('dy', '0.34em')
    .attr('text-anchor', 'middle')
    .attr('font-size', 9.5)
    .attr('fill', palette.ink)
    .style('pointer-events', 'none')
    .text((d) => {
      const name = (d.data as { name?: string }).name ?? '';
      return name.length > 18 ? `${name.slice(0, 17)}…` : name;
    });

  return { destroy: () => undefined, zoom };
}
