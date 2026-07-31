// app.ts — DOM wiring for the Error-Budget Workbench.
// All domain logic lives in core.ts; this module only reads inputs, renders
// results, and persists tier configuration to sessionStorage.

import {
  BENCHMARKS,
  Benchmark,
  METALS,
  NINES_LADDER,
  PERIODS,
  PeriodId,
  REPLICATIONS,
  Replication,
  SECONDARY_SITES,
  SecondarySite,
  TICKETS,
  Tier,
  TicketPriority,
  Metal,
  availabilityFromDowntime,
  clampWeeklyHours,
  errorBudgetMinutes,
  formatAvailability,
  formatDuration,
  formatNines,
  formatObjective,
  ladderStopBelow,
  matchingTiers,
  ninesOf,
  parseTiers,
  periodById,
  serializeTiers,
  serviceLabel,
  uid,
  windowMinutes,
} from './core';
import { parseXlsxTiers } from './xlsx';

/** Base64 of assets/sla-tiers-template.xlsx, injected at build time. */
declare const __TEMPLATE_B64__: string;

const STORAGE_KEY = 'slacalc.v1.tiers';
const THEME_KEY = 'slacalc.theme';
const NINES_PRESETS = [99, 99.5, 99.9, 99.95, 99.99, 99.999];
const MONTH_HOURS = periodById('month').hours;

type Mode = 'forward' | 'reverse';

// ---------------------------------------------------------------------------
// Element access
// ---------------------------------------------------------------------------

function $<T extends Element>(sel: string): T {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
}

const el = {
  tabForward: $<HTMLButtonElement>('#tab-forward'),
  tabReverse: $<HTMLButtonElement>('#tab-reverse'),
  paneForward: $<HTMLFormElement>('#pane-forward'),
  paneReverse: $<HTMLFormElement>('#pane-reverse'),
  fAvailability: $<HTMLInputElement>('#f-availability'),
  fAvailabilityErr: $<HTMLElement>('#f-availability-err'),
  fNines: $<HTMLElement>('#f-nines'),
  fWindow: $<HTMLSelectElement>('#f-window'),
  fWindowCustomWrap: $<HTMLElement>('#f-window-custom-wrap'),
  fWindowCustom: $<HTMLInputElement>('#f-window-custom'),
  fWindowErr: $<HTMLElement>('#f-window-err'),
  rAmount: $<HTMLInputElement>('#r-amount'),
  rUnit: $<HTMLSelectElement>('#r-unit'),
  rPeriod: $<HTMLSelectElement>('#r-period'),
  rErr: $<HTMLElement>('#r-err'),
  rWindow: $<HTMLSelectElement>('#r-window'),
  rWindowCustomWrap: $<HTMLElement>('#r-window-custom-wrap'),
  rWindowCustom: $<HTMLInputElement>('#r-window-custom'),
  rWindowErr: $<HTMLElement>('#r-window-err'),
  results: $<HTMLElement>('#results'),
  tierBody: $<HTMLTableSectionElement>('#tier-body'),
  tierEmpty: $<HTMLElement>('#tier-empty'),
  tableWrap: $<HTMLElement>('.table-wrap'),
  benchGrid: $<HTMLElement>('#bench-grid'),
  btnTheme: $<HTMLButtonElement>('#btn-theme'),
  btnAddTier: $<HTMLButtonElement>('#btn-add-tier'),
  btnEmptyAdd: $<HTMLButtonElement>('#btn-empty-add'),
  btnEmptyUpload: $<HTMLButtonElement>('#btn-empty-upload'),
  btnTemplate: $<HTMLButtonElement>('#btn-template'),
  btnExport: $<HTMLButtonElement>('#btn-export'),
  btnImport: $<HTMLButtonElement>('#btn-import'),
  fileImport: $<HTMLInputElement>('#file-import'),
  btnReset: $<HTMLButtonElement>('#btn-reset'),
  status: $<HTMLElement>('#status'),
  converter: $<HTMLElement>('.converter'),
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let mode: Mode = 'forward';
let tiers: Tier[] = loadTiers();
let editingId: string | null = null;
let addingNew = false;
let armedDeleteId: string | null = null;
let disarmTimer = 0;
let resetArmed = false;
let resetTimer = 0;
let statusTimer = 0;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

const ESC_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESC_MAP[c] ?? c);
}

/** Guarded: scrollIntoView is absent in some non-browser DOM implementations. */
function scrollToConverter(): void {
  if (typeof el.converter.scrollIntoView === 'function') {
    el.converter.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function status(msg: string, isError = false): void {
  el.status.textContent = msg;
  el.status.classList.toggle('error', isError);
  el.status.classList.add('show');
  window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => el.status.classList.remove('show'), 3200);
}

function loadTiers(): Tier[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = parseTiers(raw);
      if (parsed) return parsed;
    }
  } catch {
    /* storage unavailable (private mode etc.) — fall through */
  }
  // Deliberately empty by default: users bring their own tiers, by hand or
  // via the Excel template.
  return [];
}

function saveTiers(): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, serializeTiers(tiers));
  } catch {
    status('Storage unavailable: changes will not survive a reload', true);
  }
}

interface WindowRefs {
  select: HTMLSelectElement;
  customWrap: HTMLElement;
  custom: HTMLInputElement;
  err: HTMLElement;
}

function readWeekly(refs: WindowRefs): number | null {
  refs.err.hidden = true;
  if (refs.select.value !== 'custom') return Number(refs.select.value);
  const raw = refs.custom.value.trim();
  const n = Number(raw);
  if (raw === '' || !Number.isFinite(n) || n < 1 || n > 168) {
    refs.err.textContent = 'Enter between 1 and 168 hours per week.';
    refs.err.hidden = false;
    return null;
  }
  return n;
}

const fWindowRefs: WindowRefs = {
  select: el.fWindow,
  customWrap: el.fWindowCustomWrap,
  custom: el.fWindowCustom,
  err: el.fWindowErr,
};

const rWindowRefs: WindowRefs = {
  select: el.rWindow,
  customWrap: el.rWindowCustomWrap,
  custom: el.rWindowCustom,
  err: el.rWindowErr,
};

// ---------------------------------------------------------------------------
// Converter rendering
// ---------------------------------------------------------------------------

/**
 * Vertical ladder: most stringent target at the top, so climbing means adding
 * a nine. Bar length is log-scaled — on a linear scale five nines would be an
 * invisible sliver next to 90%.
 */
function ladderHtml(weekly: number, currentStop: number | null): string {
  const rows = [...NINES_LADDER]
    .sort((a, b) => b - a)
    .map((stop) => ({ stop, budget: errorBudgetMinutes(stop, MONTH_HOURS, weekly) }));

  const logs = rows.map((r) => Math.log10(Math.max(r.budget, 1 / 60)));
  const lo = Math.min(...logs);
  const hi = Math.max(...logs);
  const span = hi - lo || 1;

  const rungs = rows
    .map((r, i) => {
      const width = 4 + (((logs[i] ?? lo) - lo) / span) * 96;
      const current = currentStop !== null && Math.abs(r.stop - currentStop) < 1e-9;
      return `<div class="rung${current ? ' is-current' : ''}">
        <span class="rung-pct">${r.stop}%</span>
        <span class="rung-bar"><i style="width:${width.toFixed(1)}%"></i></span>
        <span class="rung-bud">${formatDuration(r.budget)}</span>
      </div>`;
    })
    .join('');

  return `<p class="ladder-k">Nines ladder</p>
    <p class="ladder-sub">Downtime budget per month at this service window; bar length is log-scaled.</p>
    <div class="ladder">${rungs}</div>`;
}

function periodTableHtml(
  caption: string,
  rows: Array<{ label: string; win: string; value: string; focus: boolean }>,
): string {
  const body = rows
    .map(
      (r) =>
        `<tr${r.focus ? ' class="is-focus"' : ''}><td>${r.label}</td>` +
        `<td class="num dim">${r.win}</td><td class="num">${r.value}</td></tr>`,
    )
    .join('');
  return `<table class="mini"><caption>${caption}</caption><tbody>${body}</tbody></table>`;
}

function renderForward(): void {
  const raw = el.fAvailability.value.trim();
  const pct = Number(raw);
  const valid = raw !== '' && Number.isFinite(pct) && pct > 0 && pct < 100;

  el.fAvailabilityErr.hidden = valid || raw === '';
  if (!el.fAvailabilityErr.hidden) {
    el.fAvailabilityErr.textContent = 'Enter a percentage above 0 and below 100.';
  }

  const weekly = readWeekly(fWindowRefs);

  // Highlight matching preset chip.
  el.fNines.querySelectorAll<HTMLButtonElement>('.chip').forEach((chip) => {
    chip.classList.toggle('is-active', valid && Number(chip.dataset.pct) === pct);
  });

  if (!valid || weekly === null) {
    el.results.innerHTML =
      '<p class="placeholder">Enter an availability target to see the downtime it budgets.</p>';
    return;
  }

  const budgetMonth = errorBudgetMinutes(pct, MONTH_HOURS, weekly);
  const rows = PERIODS.map((p) => ({
    label: p.label,
    win: `${formatDuration(windowMinutes(p.hours, weekly))} window`,
    value: formatDuration(errorBudgetMinutes(pct, p.hours, weekly)),
    focus: p.id === 'month',
  }));

  el.results.innerHTML = `
    <div class="headline">
      <p class="k">Error budget per month</p>
      <p class="big">${formatDuration(budgetMonth)}</p>
      <p class="meta"><b>${formatAvailability(pct)}%</b> availability &middot;
        ${formatNines(ninesOf(pct))} nines &middot; ${serviceLabel(weekly)} window</p>
    </div>
    ${periodTableHtml('Budget by period', rows)}
    ${ladderHtml(weekly, ladderStopBelow(pct))}`;
}

function renderReverse(): void {
  const raw = el.rAmount.value.trim();
  const amount = Number(raw);
  const unitFactor = Number(el.rUnit.value);
  const period = periodById(el.rPeriod.value as PeriodId);
  const weekly = readWeekly(rWindowRefs);

  el.rErr.hidden = true;

  const amountValid = raw !== '' && Number.isFinite(amount) && amount >= 0;
  if (!amountValid && raw !== '') {
    el.rErr.textContent = 'Enter zero or a positive amount of downtime.';
    el.rErr.hidden = false;
  }

  if (!amountValid || weekly === null) {
    el.results.innerHTML =
      '<p class="placeholder">Describe the downtime the business can absorb to see the SLA it implies.</p>';
    return;
  }

  const downtime = amount * unitFactor;
  const win = windowMinutes(period.hours, weekly);
  if (downtime > win) {
    el.rErr.textContent = `That exceeds the ${formatDuration(win)} service window in a ${period.label.toLowerCase()}.`;
    el.rErr.hidden = false;
    el.results.innerHTML =
      '<p class="placeholder">The tolerated downtime is longer than the service window itself.</p>';
    return;
  }

  const pct = availabilityFromDowntime(downtime, period.hours, weekly);
  const fraction = win > 0 ? downtime / win : 0;
  const rows = PERIODS.map((p) => ({
    label: p.label,
    win: `${formatDuration(windowMinutes(p.hours, weekly))} window`,
    value: formatDuration(windowMinutes(p.hours, weekly) * fraction),
    focus: p.id === period.id,
  }));

  const hits = matchingTiers(pct, weekly, tiers);
  const hitsHtml =
    hits.length > 0
      ? `<div class="hit-list">${hits
          .map(
            (t) =>
              `<span class="hit"><span class="metal m-${t.metal.toLowerCase()}">${t.metal}</span>${esc(t.name)}</span>`,
          )
          .join('')}</div>`
      : tiers.length === 0
        ? `<p class="none-note">No tiers defined yet. Add your organisation's SLA classes in the table below, by hand or from the Excel template.</p>`
        : `<p class="none-note">No configured tier commits at or below this availability within this window.</p>`;

  el.results.innerHTML = `
    <div class="headline">
      <p class="k">Implied availability</p>
      <p class="big">${formatAvailability(pct)}%</p>
      <p class="meta"><b>${formatNines(ninesOf(pct))}</b> nines &middot;
        ${formatDuration(downtime)} per ${period.label.toLowerCase()} &middot;
        ${serviceLabel(weekly)} window</p>
    </div>
    <div class="tier-hits">
      <p class="k">Supportable tiers</p>
      ${hitsHtml}
    </div>
    ${periodTableHtml('Same tolerance across periods', rows)}
    ${ladderHtml(weekly, ladderStopBelow(pct))}`;
}

function renderResults(): void {
  if (mode === 'forward') renderForward();
  else renderReverse();
}

function renderModeUI(): void {
  const fwd = mode === 'forward';
  el.tabForward.setAttribute('aria-selected', String(fwd));
  el.tabReverse.setAttribute('aria-selected', String(!fwd));
  el.tabForward.tabIndex = fwd ? 0 : -1;
  el.tabReverse.tabIndex = fwd ? -1 : 0;
  el.paneForward.hidden = !fwd;
  el.paneReverse.hidden = fwd;
  renderResults();
}

// ---------------------------------------------------------------------------
// Tier table rendering
// ---------------------------------------------------------------------------

const REPL_LABEL: Record<Replication, string> = {
  None: 'No replication',
  Async: 'Async replication',
  Sync: 'Sync replication',
  'Sync + mirror': 'Sync + mirror',
};

const SITE_LABEL: Record<SecondarySite, string> = {
  None: 'No standby',
  Cold: 'Cold standby',
  Warm: 'Warm standby',
  Hot: 'Hot standby',
};

function tierRowHtml(t: Tier): string {
  const armed = armedDeleteId === t.id;
  const continuity = [
    t.drTest ? `${esc(t.drTest)} DR test` : 'No DR test',
    REPL_LABEL[t.replication],
    SITE_LABEL[t.secondarySite],
  ].join(' &middot; ');
  return `<tr data-id="${t.id}">
    <td class="t-name">
      <span class="metal m-${t.metal.toLowerCase()}">${t.metal}</span>
      <strong>${esc(t.name)}</strong>
      ${t.summary ? `<span class="t-sum">${esc(t.summary)}</span>` : ''}
    </td>
    <td class="t-win">${serviceLabel(t.weeklyServiceHours)}</td>
    <td class="num">${formatAvailability(t.availability)}%
      <span class="cell-sub">${formatNines(ninesOf(t.availability))} nines</span></td>
    <td class="num">${formatDuration(errorBudgetMinutes(t.availability, MONTH_HOURS, t.weeklyServiceHours))}</td>
    <td class="num">${formatObjective(t.rtoMinutes, 'None')}</td>
    <td class="num">${formatObjective(t.rpoMinutes, 'Last backup')}</td>
    <td class="t-cont">${continuity}</td>
    <td><span class="ticket">${t.maxTicket}</span></td>
    <td class="t-actions">
      <button type="button" class="link" data-act="use" data-id="${t.id}">Use</button>
      <button type="button" class="link" data-act="edit" data-id="${t.id}">Edit</button>
      <button type="button" class="link danger${armed ? ' armed' : ''}" data-act="delete" data-id="${t.id}">${armed ? 'Confirm' : 'Delete'}</button>
    </td>
  </tr>`;
}

function objectiveEditorState(minutes: number | null): { value: string; unit: string } {
  if (minutes === null || minutes === 0) return { value: String(minutes ?? ''), unit: '60' };
  if (minutes % 1440 === 0) return { value: String(minutes / 1440), unit: '1440' };
  if (minutes % 60 === 0) return { value: String(minutes / 60), unit: '60' };
  return { value: String(minutes), unit: '1' };
}

function optionsHtml(values: readonly string[], selected: string): string {
  return values
    .map((v) => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(v)}</option>`)
    .join('');
}

function editorRowHtml(t: Tier, isNew: boolean): string {
  const std = [168, 60, 40].includes(t.weeklyServiceHours);
  const rto = objectiveEditorState(t.rtoMinutes);
  const rpo = objectiveEditorState(t.rpoMinutes);
  return `<tr class="editor-row"><td colspan="9">
  <form id="tier-editor" class="editor" data-new="${isNew ? '1' : ''}" data-id="${t.id}" novalidate>
    <div class="ed-grid">
      <div class="field">
        <label for="ed-name">Name</label>
        <input id="ed-name" type="text" maxlength="60" value="${esc(t.name)}" required>
      </div>
      <div class="field">
        <label for="ed-metal">Metal</label>
        <select id="ed-metal">${optionsHtml(METALS, t.metal)}</select>
      </div>
      <div class="field span2">
        <label for="ed-summary">Summary</label>
        <input id="ed-summary" type="text" maxlength="160" value="${esc(t.summary)}">
      </div>
      <div class="field">
        <label for="ed-window">Service window</label>
        <select id="ed-window">
          <option value="168"${t.weeklyServiceHours === 168 ? ' selected' : ''}>24 &times; 365</option>
          <option value="60"${t.weeklyServiceHours === 60 ? ' selected' : ''}>Weekdays 07:00&ndash;19:00</option>
          <option value="40"${t.weeklyServiceHours === 40 ? ' selected' : ''}>Weekdays 09:00&ndash;17:00</option>
          <option value="custom"${std ? '' : ' selected'}>Custom&hellip;</option>
        </select>
      </div>
      <div class="field" id="ed-window-custom-wrap"${std ? ' hidden' : ''}>
        <label for="ed-window-custom">Hours / week</label>
        <input id="ed-window-custom" type="number" min="1" max="168" step="any" value="${t.weeklyServiceHours}">
      </div>
      <div class="field">
        <label for="ed-availability">Availability %</label>
        <input id="ed-availability" type="number" min="0" max="100" step="any" value="${t.availability}">
      </div>
      <div class="field">
        <label for="ed-ticket">Highest ticket</label>
        <select id="ed-ticket">${optionsHtml(TICKETS, t.maxTicket)}</select>
      </div>
      <div class="field">
        <label for="ed-rto">RTO</label>
        <div class="row">
          <input id="ed-rto" type="number" min="0" step="any" value="${rto.value}"${t.rtoMinutes === null ? ' disabled' : ''}>
          <select id="ed-rto-unit" aria-label="RTO unit"${t.rtoMinutes === null ? ' disabled' : ''}>
            <option value="1"${rto.unit === '1' ? ' selected' : ''}>min</option>
            <option value="60"${rto.unit === '60' ? ' selected' : ''}>hours</option>
            <option value="1440"${rto.unit === '1440' ? ' selected' : ''}>days</option>
          </select>
        </div>
        <label class="check"><input type="checkbox" id="ed-rto-none"${t.rtoMinutes === null ? ' checked' : ''}> No commitment</label>
      </div>
      <div class="field">
        <label for="ed-rpo">RPO</label>
        <div class="row">
          <input id="ed-rpo" type="number" min="0" step="any" value="${rpo.value}"${t.rpoMinutes === null ? ' disabled' : ''}>
          <select id="ed-rpo-unit" aria-label="RPO unit"${t.rpoMinutes === null ? ' disabled' : ''}>
            <option value="1"${rpo.unit === '1' ? ' selected' : ''}>min</option>
            <option value="60"${rpo.unit === '60' ? ' selected' : ''}>hours</option>
            <option value="1440"${rpo.unit === '1440' ? ' selected' : ''}>days</option>
          </select>
        </div>
        <label class="check"><input type="checkbox" id="ed-rpo-none"${t.rpoMinutes === null ? ' checked' : ''}> Last backup</label>
      </div>
      <div class="field">
        <label for="ed-drtest">DR test cadence</label>
        <input id="ed-drtest" type="text" maxlength="60" value="${esc(t.drTest)}" placeholder="e.g. Annual">
      </div>
      <div class="field">
        <label for="ed-repl">Replication</label>
        <select id="ed-repl">${optionsHtml(REPLICATIONS, t.replication)}</select>
      </div>
      <div class="field">
        <label for="ed-site">Standby site</label>
        <select id="ed-site">${optionsHtml(SECONDARY_SITES, t.secondarySite)}</select>
      </div>
    </div>
    <p class="err" id="ed-err" hidden></p>
    <div class="ed-actions">
      <button type="submit" class="btn btn-primary">Save tier</button>
      <button type="button" class="btn" data-act="cancel">Cancel</button>
    </div>
  </form>
  </td></tr>`;
}

function blankTier(): Tier {
  return {
    id: uid(),
    name: '',
    metal: 'Silver',
    summary: '',
    weeklyServiceHours: 168,
    availability: 99.5,
    rtoMinutes: 8 * 60,
    rpoMinutes: 60,
    drTest: 'Annual',
    replication: 'Async',
    secondarySite: 'Warm',
    maxTicket: 'P2',
  };
}

function renderTiers(): void {
  const parts: string[] = [];
  for (const t of tiers) {
    if (editingId === t.id) parts.push(editorRowHtml(t, false));
    else parts.push(tierRowHtml(t));
  }
  if (addingNew) parts.push(editorRowHtml(blankTier(), true));

  el.tierBody.innerHTML = parts.join('');
  const empty = tiers.length === 0 && !addingNew;
  el.tableWrap.hidden = empty;
  el.tierEmpty.hidden = !empty;

  if (editingId !== null || addingNew) {
    const name = document.querySelector<HTMLInputElement>('#ed-name');
    name?.focus();
  }

  // Reverse-mode results list matching tiers, so keep them in sync.
  if (mode === 'reverse') renderResults();
}

// ---------------------------------------------------------------------------
// Tier actions
// ---------------------------------------------------------------------------

function disarmDelete(): void {
  if (armedDeleteId !== null) {
    armedDeleteId = null;
    renderTiers();
  }
}

function handleUse(t: Tier): void {
  mode = 'forward';
  el.fAvailability.value = String(t.availability);
  if ([168, 60, 40].includes(t.weeklyServiceHours)) {
    el.fWindow.value = String(t.weeklyServiceHours);
    el.fWindowCustomWrap.hidden = true;
  } else {
    el.fWindow.value = 'custom';
    el.fWindowCustom.value = String(t.weeklyServiceHours);
    el.fWindowCustomWrap.hidden = false;
  }
  renderModeUI();
  scrollToConverter();
  status(`Loaded "${t.name}" into the converter`);
}

function handleDelete(id: string): void {
  if (armedDeleteId === id) {
    const t = tiers.find((x) => x.id === id);
    tiers = tiers.filter((x) => x.id !== id);
    armedDeleteId = null;
    window.clearTimeout(disarmTimer);
    saveTiers();
    renderTiers();
    status(t ? `Deleted "${t.name}" from this session` : 'Tier deleted');
  } else {
    armedDeleteId = id;
    renderTiers();
    window.clearTimeout(disarmTimer);
    disarmTimer = window.setTimeout(disarmDelete, 3500);
  }
}

function readEditor(form: HTMLFormElement): { tier: Tier | null; error: string | null } {
  const get = <T extends HTMLElement>(sel: string): T => {
    const found = form.querySelector(sel);
    if (!found) throw new Error(`Missing editor field: ${sel}`);
    return found as unknown as T;
  };

  const name = get<HTMLInputElement>('#ed-name').value.trim();
  if (!name) return { tier: null, error: 'Give the tier a name.' };

  const availability = Number(get<HTMLInputElement>('#ed-availability').value);
  if (!Number.isFinite(availability) || availability <= 0 || availability >= 100) {
    return { tier: null, error: 'Availability must be above 0 and below 100 percent.' };
  }

  const windowSel = get<HTMLSelectElement>('#ed-window').value;
  let weekly: number;
  if (windowSel === 'custom') {
    weekly = Number(get<HTMLInputElement>('#ed-window-custom').value);
    if (!Number.isFinite(weekly) || weekly < 1 || weekly > 168) {
      return { tier: null, error: 'Custom service window must be 1 to 168 hours per week.' };
    }
  } else {
    weekly = Number(windowSel);
  }

  const readObjective = (
    inputSel: string,
    unitSel: string,
    noneSel: string,
  ): number | null | undefined => {
    if (get<HTMLInputElement>(noneSel).checked) return null;
    const v = Number(get<HTMLInputElement>(inputSel).value);
    const u = Number(get<HTMLSelectElement>(unitSel).value);
    if (!Number.isFinite(v) || v < 0) return undefined;
    return v * u;
  };

  const rtoMinutes = readObjective('#ed-rto', '#ed-rto-unit', '#ed-rto-none');
  if (rtoMinutes === undefined) return { tier: null, error: 'RTO must be zero or positive.' };
  const rpoMinutes = readObjective('#ed-rpo', '#ed-rpo-unit', '#ed-rpo-none');
  if (rpoMinutes === undefined) return { tier: null, error: 'RPO must be zero or positive.' };

  const tier: Tier = {
    id: form.dataset.id || uid(),
    name: name.slice(0, 60),
    metal: get<HTMLSelectElement>('#ed-metal').value as Metal,
    summary: get<HTMLInputElement>('#ed-summary').value.trim().slice(0, 160),
    weeklyServiceHours: clampWeeklyHours(weekly),
    availability,
    rtoMinutes,
    rpoMinutes,
    drTest: get<HTMLInputElement>('#ed-drtest').value.trim().slice(0, 60),
    replication: get<HTMLSelectElement>('#ed-repl').value as Replication,
    secondarySite: get<HTMLSelectElement>('#ed-site').value as SecondarySite,
    maxTicket: get<HTMLSelectElement>('#ed-ticket').value as TicketPriority,
  };
  return { tier, error: null };
}

function handleEditorSubmit(form: HTMLFormElement): void {
  const { tier, error } = readEditor(form);
  const errEl = form.querySelector<HTMLElement>('#ed-err');
  if (!tier) {
    if (errEl) {
      errEl.textContent = error ?? 'Check the highlighted fields.';
      errEl.hidden = false;
    }
    return;
  }
  if (form.dataset.new === '1') {
    tiers.push(tier);
    addingNew = false;
  } else {
    tiers = tiers.map((t) => (t.id === tier.id ? tier : t));
    editingId = null;
  }
  saveTiers();
  renderTiers();
  renderResults();
  status(`Saved "${tier.name}" to this session`);
}

// ---------------------------------------------------------------------------
// Benchmarks
// ---------------------------------------------------------------------------

function benchmarkHtml(b: Benchmark): string {
  const figure = b.availability === null ? (b.display ?? '—') : `${formatAvailability(b.availability)}%`;
  const budget =
    b.availability === null
      ? 'durability, not uptime'
      : b.availability >= 100
        ? 'zero budget, by definition'
        : `${formatDuration(errorBudgetMinutes(b.availability, MONTH_HOURS, b.weeklyServiceHours))} / month`;
  const nines = b.availability === null ? '11 nines' : `${formatNines(ninesOf(b.availability))} nines`;
  const clickable = b.availability !== null && b.availability < 100;
  const tag = clickable ? 'button' : 'div';
  const attrs = clickable
    ? ` type="button" data-bench="${b.id}"`
    : ' aria-disabled="true"';

  return `<${tag} class="bench${clickable ? '' : ' is-static'}"${attrs}>
    <span class="bench-fig">${figure}</span>
    <span class="bench-meta">${nines} &middot; ${budget}</span>
    <span class="bench-name">${esc(b.label)}</span>
    <span class="bench-org">${esc(b.org)}${b.weeklyServiceHours !== 168 ? ` &middot; ${serviceLabel(b.weeklyServiceHours)}` : ''}</span>
    <span class="bench-note">${esc(b.note)}</span>
  </${tag}>`;
}

function renderBenchmarks(): void {
  el.benchGrid.innerHTML = BENCHMARKS.map(benchmarkHtml).join('');
}

function loadBenchmark(b: Benchmark): void {
  if (b.availability === null) return;
  mode = 'forward';
  el.fAvailability.value = String(b.availability);
  if ([168, 60, 40].includes(b.weeklyServiceHours)) {
    el.fWindow.value = String(b.weeklyServiceHours);
    el.fWindowCustomWrap.hidden = true;
  } else {
    el.fWindow.value = 'custom';
    el.fWindowCustom.value = String(b.weeklyServiceHours);
    el.fWindowCustomWrap.hidden = false;
  }
  renderModeUI();
  scrollToConverter();
  status(`Loaded ${b.label} (${formatAvailability(b.availability)}%) into the converter`);
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function isDark(): boolean {
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

function syncThemeButton(): void {
  const dark = isDark();
  const next = dark ? 'light' : 'dark';
  el.btnTheme.setAttribute('aria-label', `Switch to ${next} theme`);
  el.btnTheme.setAttribute('aria-pressed', String(dark));
}

function toggleTheme(): void {
  const dark = !isDark();
  if (dark) document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
  try {
    localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
  } catch {
    /* storage blocked; the choice simply will not persist */
  }
  syncThemeButton();
}

// ---------------------------------------------------------------------------
// Header actions
// ---------------------------------------------------------------------------

function exportTiers(): void {
  const blob = new Blob([serializeTiers(tiers)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'sla-tiers.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  status(`Exported ${tiers.length} tier${tiers.length === 1 ? '' : 's'}`);
}

function applyImported(imported: Tier[], skipped: number): void {
  tiers = imported;
  editingId = null;
  addingNew = false;
  saveTiers();
  renderTiers();
  renderResults();
  const base = `Imported ${imported.length} tier${imported.length === 1 ? '' : 's'}`;
  status(skipped > 0 ? `${base} (${skipped} row${skipped === 1 ? '' : 's'} skipped)` : base);
}

async function importFile(file: File): Promise<void> {
  try {
    const buffer = await file.arrayBuffer();
    const head = new Uint8Array(buffer.slice(0, 2));
    const isZip = head[0] === 0x50 && head[1] === 0x4b;

    if (isZip) {
      const result = await parseXlsxTiers(buffer);
      if (result.tiers.length === 0) {
        status(
          result.skipped.length > 0
            ? `Import failed: ${result.skipped[0] ?? 'no usable rows'}`
            : 'Import failed: the Tiers sheet has no data rows',
          true,
        );
        return;
      }
      applyImported(result.tiers, result.skipped.length);
      return;
    }

    const parsed = parseTiers(new TextDecoder().decode(buffer));
    if (!parsed) {
      status('Import failed: expected the Excel template or exported JSON', true);
      return;
    }
    applyImported(parsed, 0);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'could not read the file';
    status(`Import failed: ${detail}`, true);
  }
}

function downloadTemplate(): void {
  const bytes = Uint8Array.from(atob(__TEMPLATE_B64__), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'sla-tiers-template.xlsx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  status('Template downloaded. Fill in the Tiers sheet, then upload it back.');
}

function clearTiers(): void {
  if (!resetArmed) {
    resetArmed = true;
    el.btnReset.textContent = 'Confirm clear';
    el.btnReset.classList.add('armed');
    window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      resetArmed = false;
      el.btnReset.textContent = 'Clear';
      el.btnReset.classList.remove('armed');
    }, 3500);
    return;
  }
  window.clearTimeout(resetTimer);
  resetArmed = false;
  el.btnReset.textContent = 'Clear';
  el.btnReset.classList.remove('armed');
  tiers = [];
  editingId = null;
  addingNew = false;
  saveTiers();
  renderTiers();
  renderResults();
  status('Cleared all tiers from this session');
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

function buildNinesChips(): void {
  el.fNines.innerHTML = NINES_PRESETS.map(
    (p) => `<button type="button" class="chip" data-pct="${p}">${p}%</button>`,
  ).join('');
}

function wireEvents(): void {
  // Mode tabs, with left/right arrow support.
  el.tabForward.addEventListener('click', () => {
    mode = 'forward';
    renderModeUI();
  });
  el.tabReverse.addEventListener('click', () => {
    mode = 'reverse';
    renderModeUI();
  });
  $<HTMLElement>('#mode-tabs').addEventListener('keydown', (e: Event) => {
    const key = (e as KeyboardEvent).key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
    mode = mode === 'forward' ? 'reverse' : 'forward';
    renderModeUI();
    (mode === 'forward' ? el.tabForward : el.tabReverse).focus();
  });

  // Forward inputs.
  el.fAvailability.addEventListener('input', renderResults);
  el.fNines.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLButtonElement>('.chip');
    if (!chip) return;
    el.fAvailability.value = chip.dataset.pct ?? '';
    renderResults();
  });
  el.fWindow.addEventListener('change', () => {
    el.fWindowCustomWrap.hidden = el.fWindow.value !== 'custom';
    renderResults();
  });
  el.fWindowCustom.addEventListener('input', renderResults);
  el.paneForward.addEventListener('submit', (e) => e.preventDefault());

  // Reverse inputs.
  el.rAmount.addEventListener('input', renderResults);
  el.rUnit.addEventListener('change', renderResults);
  el.rPeriod.addEventListener('change', renderResults);
  el.rWindow.addEventListener('change', () => {
    el.rWindowCustomWrap.hidden = el.rWindow.value !== 'custom';
    renderResults();
  });
  el.rWindowCustom.addEventListener('input', renderResults);
  el.paneReverse.addEventListener('submit', (e) => e.preventDefault());

  // Tier table: click delegation.
  el.tierBody.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'cancel') {
      editingId = null;
      addingNew = false;
      renderTiers();
      return;
    }
    const id = btn.dataset.id;
    if (!id) return;
    const tier = tiers.find((t) => t.id === id);
    if (act === 'use' && tier) handleUse(tier);
    else if (act === 'edit' && tier) {
      editingId = id;
      addingNew = false;
      armedDeleteId = null;
      renderTiers();
    } else if (act === 'delete') handleDelete(id);
  });

  // Tier editor: submit + control behaviour, delegated (the form is re-rendered).
  el.tierBody.addEventListener('submit', (e) => {
    const form = e.target as HTMLFormElement;
    if (form.id !== 'tier-editor') return;
    e.preventDefault();
    handleEditorSubmit(form);
  });
  el.tierBody.addEventListener('change', (e) => {
    const t = e.target as HTMLElement;
    if (t.id === 'ed-window') {
      const wrap = document.querySelector<HTMLElement>('#ed-window-custom-wrap');
      if (wrap) wrap.hidden = (t as HTMLSelectElement).value !== 'custom';
    }
    if (t.id === 'ed-rto-none' || t.id === 'ed-rpo-none') {
      const prefix = t.id === 'ed-rto-none' ? '#ed-rto' : '#ed-rpo';
      const checked = (t as HTMLInputElement).checked;
      const input = document.querySelector<HTMLInputElement>(prefix);
      const unit = document.querySelector<HTMLSelectElement>(`${prefix}-unit`);
      if (input) input.disabled = checked;
      if (unit) unit.disabled = checked;
    }
  });

  const startAdding = (): void => {
    addingNew = true;
    editingId = null;
    armedDeleteId = null;
    renderTiers();
  };
  el.btnAddTier.addEventListener('click', startAdding);
  el.btnEmptyAdd.addEventListener('click', startAdding);
  el.btnEmptyUpload.addEventListener('click', () => el.fileImport.click());
  el.btnTemplate.addEventListener('click', downloadTemplate);

  // Header actions.
  el.btnExport.addEventListener('click', exportTiers);
  el.btnImport.addEventListener('click', () => el.fileImport.click());
  el.fileImport.addEventListener('change', () => {
    const file = el.fileImport.files?.[0];
    if (file) void importFile(file);
    el.fileImport.value = '';
  });
  el.btnReset.addEventListener('click', clearTiers);
  el.btnTheme.addEventListener('click', toggleTheme);

  el.benchGrid.addEventListener('click', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-bench]');
    if (!card) return;
    const b = BENCHMARKS.find((x) => x.id === card.dataset.bench);
    if (b) loadBenchmark(b);
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

buildNinesChips();
renderBenchmarks();
syncThemeButton();
wireEvents();
renderModeUI();
renderTiers();
