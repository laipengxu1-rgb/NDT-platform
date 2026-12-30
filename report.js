import { baseline, simulate, validPlan } from './model.js';
import { scenario } from './scenarios.js';

const sheet = document.createElement('link');
sheet.rel = 'stylesheet';
sheet.href = new URL('./report.css', import.meta.url).href;
document.head.append(sheet);

const presets = {
  run: 'Active routes', quiet: 'Quiet homes', shops: 'Shopfronts',
  balance: 'Balanced', energy: 'Energy saver',
};
const periods = ['18:00–22:00', '22:00–00:00', '00:00–06:00'];
const hours = [4, 2, 6];
const types = ['streetlight', 'external_sign', 'luminous_sign', 'video_screen', 'storefront', 'infill'];
const labels = ['Streetlights', 'External signs', 'Luminous signs', 'Video screens', 'Storefronts', 'Infill'];
const metricSets = {
  Outcomes: [
    ['coverage', 'Route in range', '% of length', 1], ['pa', 'Activity in range', 'weighted %', 1],
    ['homeMean', 'Likely home windows', 'mean lx', 2], ['homeOver', 'Above reference', 'likely home windows', 0],
    ['commerce', 'Shop & sign output retained', '%', 1], ['kwh', 'Nightly energy', 'kWh', 1],
  ],
  'Energy & cost': [
    ['spill', 'Excess light', '%', 1], ['kw', 'Power', 'kW', 1],
    ['kwh', 'Nightly energy', 'kWh', 1], ['cost', 'Nightly cost', 'HKD', 1],
    ['efficiency', 'Night efficiency', 'm·h/kWh', 2], ['value', 'In range per HK$', 'm·h/HK$', 2],
    ['added', 'Infill sites', 'lights', 0],
  ],
  'By source': [
    ...labels.map((label, i) => ['energy' + i, label, 'kWh/night', 1]),
    ['commercial', 'Commercial total', 'kWh/night', 1], ['ratio', 'Commercial / lamps', 'ratio (×)', 2],
  ],
};

function sameLighting(data, a, b) {
  if (a.name !== b.name) return false;
  // Check actual settings so that a redundant per-source override still matches.
  return data.sources.every(([type, , , , , , active], i) => !active || periods.every((_, t) => {
    const level = p => p.edits[i]?.[t] ?? p.levels[t][type] ?? 0;
    return level(a.plan) === level(b.plan);
  }));
}

function prepare(data, plan, name, other) {
  const { target, upper, limit, price, watts } = plan;
  const assumptions = { target, upper, limit, price, watts };
  const current = { key: 'current', name: name || 'Current plan', plan, current: true };
  const base = { key: 'baseline', name: 'Baseline', plan: baseline(data.area) };
  const rows = [current];
  if (sameLighting(data, current, base)) current.key = 'baseline';
  else rows.unshift(base);
  if (other && validPlan(data, other.plan)) {
    const match = rows.find(row => sameLighting(data, row, other));
    if (match) match.id = other.id;
    else rows.push({ key: 'proposal', name: other.name, id: other.id, plan: other.plan });
  }
  for (const [key, label] of Object.entries(presets)) {
    const preset = { key, name: label, plan: scenario(data, assumptions, key) };
    const match = rows.find(row => sameLighting(data, row, preset));
    if (match) match.key = key;
    else rows.push(preset);
  }
  const homes = [];
  data.res?.forEach((type, i) => {
    if (type === 1 || type === 2) homes.push(i);
  });
  for (const row of rows) {
    row.plan = structuredClone({ ...row.plan, ...assumptions });
    row.results = periods.map((_, t) => {
      const result = simulate(data, row.plan, t);
      let sum = 0, count = 0;
      for (const i of homes) {
        const lux = result.windows[i];
        sum += lux;
        if (lux > limit) count++;
      }
      result.homeMean = homes.length ? sum / homes.length : null;
      result.homeOver = homes.length ? count : null;
      result.energy.forEach((value, i) => { result['energy' + i] = value; });
      result.advertising = result.energy[1] + result.energy[2] + result.energy[3];
      result.commercial = result.advertising + result.energy[4];
      result.lamps = result.energy[0] + result.energy[5];
      result.ratio = result.lamps > 0 ? result.commercial / result.lamps : null;
      result.value = result.cost > 0 ? result.efficiency / price : null;
      return result;
    });
  }
  let length = 0;
  const recorded = [0, 0, 0];
  for (const s of data.segments) {
    const m = Math.hypot(s[2] - s[0], s[3] - s[1]);
    length += m;
    for (let t = 0; t < 3; t++) if (s[t + 4] > 0) recorded[t] += m;
  }
  return { data, rows, homeCount: homes.length, length, recorded };
}

function csvCell(value) {
  if (value == null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const text = String(value);
  const safe = /^[\t\r\n]|^\s*[=+@\-＝＋＠－]/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function parameters(row) {
  const p = row.plan;
  const fields = {
    area: p.area, plan_key: row.key, plan_name: row.name, is_current: Number(!!row.current), proposal_id: row.id ?? p.parent,
    route_min_lx: p.target, route_max_lx: p.upper, window_reference_lx: p.limit,
    hkd_per_kwh: p.price, group_levels_pct_json: JSON.stringify(p.levels),
  };
  types.forEach((type, i) => {
    fields[type + (i === 0 || i === 5 ? '_w' : '_w_per_m2')] = p.watts[i];
  });
  return fields;
}

function* summaryRows({ rows, homeCount, length, recorded }) {
  for (const row of rows) {
    const fields = parameters(row);
    for (const [t, s] of row.results.entries()) {
      const base = rows[0].results[t];
      const metrics = {
        coverage: 'route_in_range_pct', pa: 'activity_weighted_pct', dark: 'below_m', excess: 'above_m',
        homeMean: 'home_mean_lx', homeOver: 'home_above_count', mean: 'all_mean_lx', over: 'all_above_count',
        commerce: 'commerce_retained_pct', spill: 'excess_light_pct', kw: 'power_kw',
        kwh: 'night_kwh', cost: 'night_hkd', efficiency: 'night_m_h_per_kwh', added: 'infill_sites',
        value: 'night_m_h_per_hkd', advertising: 'night_advertising_kwh', commercial: 'night_commercial_kwh',
        lamps: 'night_lamps_kwh', ratio: 'commercial_to_lamps_ratio',
      };
      const out = {
        ...fields, edits_pct_json: JSON.stringify(row.plan.edits), period_hkt: periods[t],
        hours: hours[t], period_kwh: s.kw * hours[t], home_windows: homeCount, all_windows: s.windows.length,
        route_length_m: length, positive_activity_length_m: recorded[t],
      };
      for (const [key, column] of Object.entries(metrics)) {
        out[column] = s[key];
        out['delta_' + column.replace(/_pct$/, '_pp')] =
          s[key] == null || base[key] == null ? null : s[key] - base[key];
      }
      types.forEach((type, i) => { out['night_' + type + '_kwh'] = s.energy[i]; });
      yield out;
    }
  }
}

function* detailRows({ data, rows }, kind) {
  const base = rows[0], current = rows.find(row => row.current);
  const common = parameters(current);
  const [east, north, ground] = data.origin;
  const records = kind === 'routes' ? data.segments : kind === 'inferred' ? data.inferred.windows : data[kind];
  for (const [i, r] of records.entries()) {
    const out = { ...common, horizontal_crs: 'EPSG:2326' };
    if (kind === 'windows') {
      Object.assign(out, {
        window_id: r[0], e_m: east + r[1], n_m: north + r[2], z_m: ground + r[3],
        use_proxy: ['unknown', 'residential_land', 'residential_building', 'non_residential'][data.res?.[i] ?? 0],
        geometry_status: data.alignment[i] == null ? 'original' : 'facade_aligned', normal_shift_m: data.alignment[i],
        ndt_sign_est_lx: r[4], ndt_streetlight_est_lx: r[5], ndt_storefront_est_lx: r[6], ndt_total_lx: r[7],
      });
    } else if (kind === 'inferred') {
      const p = data.inferred.provenance[i];
      Object.assign(out, {
        window_id: r[0], e_m: east + r[1], n_m: north + r[2], z_m: ground + r[3],
        geometry_status: 'estimated_upper', included_in_totals: 0, building: p.building,
        support_ids: p.sourceIds.join('|'), adjacent_id: p.adjacentBayId, pitch_m: p.pitchM,
        extension_steps: p.steps, fit_error_m: p.fitErrorM,
      });
    } else if (kind === 'routes') {
      Object.assign(out, {
        segment_id: data.area + '-segment-' + i, street: r[7], start_e_m: east + r[0], start_n_m: north + r[1],
        end_e_m: east + r[2], end_n_m: north + r[3], length_m: Math.hypot(r[2] - r[0], r[3] - r[1]),
      });
    } else {
      const type = r[0], pole = type === 0 || type === 5;
      Object.assign(out, {
        source_index: i, source_id: r[5], type: types[type], adjustable: r[6],
        e_m: east + r[1], n_m: north + r[2], z_m: ground + r[3], area_m2: pole ? null : r[4],
        full_load_w: current.plan.watts[type] * (pole ? 1 : r[4]), night_kwh: 0,
      });
    }
    for (const [t, s] of current.results.entries()) {
      const prefix = ['h18_22_', 'h22_00_', 'h00_06_'][t];
      if (kind === 'sources') {
        out[prefix + 'baseline_pct'] = base.results[t].factors[i] * 100;
        out[prefix + 'output_pct'] = s.factors[i] * 100;
        const watts = r[6] * out.full_load_w * s.factors[i];
        out[prefix + 'in_scope_w'] = watts;
        out.night_kwh += watts * hours[t] / 1000;
      } else {
        const lux = s[kind][i], original = base.results[t][kind][i];
        out[prefix + 'baseline_lx'] = original;
        out[prefix + 'plan_lx'] = lux;
        out[prefix + 'delta_lx'] = lux - original;
        if (kind === 'routes') {
          out[prefix + 'leisure_per_m'] = r[4 + t];
          out[prefix + 'status'] = lux < current.plan.target ? 'below' : lux > current.plan.upper ? 'above' : 'in range';
        } else {
          out[prefix + 'above_reference'] = Number(lux > current.plan.limit);
        }
      }
    }
    yield out;
  }
}

function download(report, kind) {
  const records = kind === 'summary' ? summaryRows(report) : detailRows(report, kind);
  const lines = [];
  for (const record of records) {
    if (!lines.length) lines.push(Object.keys(record).join(','));
    lines.push(Object.values(record).map(csvCell).join(','));
  }
  const blob = new Blob(['\uFEFF', lines.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'NDT-' + report.data.area + '-' + kind + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function metricCell(row, value, base, unit, digits) {
  const cell = row.insertCell();
  if (value == null) {
    cell.textContent = '—';
    return;
  }
  const format = n => n.toLocaleString('en-HK', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  cell.textContent = format(value) + (unit.includes('%') ? '%' : '');
  if (base == null) return;
  const delta = document.createElement('small');
  const difference = +(value - base).toFixed(digits);
  delta.textContent = (difference > 0 ? '+' : '') + format(difference || 0) + (unit.includes('%') ? ' pp' : '');
  cell.append(delta);
}

function drawTable(table, rows, view, period, onOpen) {
  table.replaceChildren();
  const columns = metricSets[view];
  table.classList.toggle('nr-breakdown', view === 'By source');
  const heading = table.createTHead().insertRow();
  for (const [, label, unit] of [['', 'Plan', 'Open a copy'], ...columns]) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = label;
    const hint = document.createElement('small');
    hint.textContent = unit;
    cell.append(hint);
    heading.append(cell);
  }
  const body = table.createTBody();
  for (const item of rows) {
    const tr = body.insertRow();
    const cell = document.createElement('th');
    cell.scope = 'row';
    const button = document.createElement('button');
    button.textContent = item.name;
    button.title = 'Open a copy of ' + item.name;
    button.onclick = () => onOpen(item);
    cell.append(button);
    if (item.current || item.id != null) {
      tr.className = item.current ? 'nr-current' : 'nr-proposal';
      const tag = document.createElement('small');
      tag.textContent = [item.current && 'Current', item.id != null && 'Proposal #' + item.id].filter(Boolean).join(' · ');
      cell.append(tag);
    }
    tr.append(cell);
    for (const [key, , unit, digits] of columns) {
      const base = item.key === 'baseline' ? null : rows[0].results[period][key];
      metricCell(tr, item.results[period][key], base, unit, digits);
    }
  }
}

// Keep the data anchors fixed. Only numbered labels move when points coincide.
function arrangeMarkers(plot) {
  const placed = [];
  for (const anchor of plot.children) {
    const x = anchor.offsetLeft, y = anchor.offsetTop;
    let dx = 0, dy = 0;
    const near = placed.find(([u, v]) => Math.hypot(x - u, y - v) < 30);
    const away = near ? Math.atan2(y - near[1], x - near[0]) : 0;
    for (let j = 0; j < 49; j++) {
      const r = 32 * Math.ceil(j / 8);
      const angle = away + (j - 1) * Math.PI / 4;
      dx = r * Math.cos(angle);
      dy = r * Math.sin(angle);
      const a = x + dx, b = y + dy;
      if (a < 0 || a > plot.clientWidth || b < 0 || b > plot.clientHeight) continue;
      if (!placed.some(([u, v]) => Math.hypot(a - u, b - v) < 30)) break;
    }
    placed.push([x + dx, y + dy]);
    const line = anchor.firstChild;
    line.style.width = Math.hypot(dx, dy) + 'px';
    line.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)';
    anchor.lastChild.style.translate = dx + 'px ' + dy + 'px';
  }
}

function drawTrades(box, report, t, selected, onSelect, onOpen) {
  const { rows, recorded, length, homeCount } = report;
  const key = recorded[t] ? 'pa' : 'coverage';
  const format = (v, n, unit = '') => v == null ? '—' : v.toLocaleString('en-HK',
    { minimumFractionDigits: n, maximumFractionDigits: n }) + unit;
  box.innerHTML = `
    <div class="nr-chart">
      <strong>Likely home windows · mean lx ↓</strong>
      <div class="nr-frame"><div class="nr-plot"></div></div>
      <strong class="nr-x"></strong>
      <div class="nr-picked"><b aria-live="polite"></b><button>Open a copy</button></div>
    </div>
    <div class="nr-list">
      <div class="nr-captions"><span>Plan</span><span>In range</span><span>Home lx</span><span>kWh/night</span><span>Shop & sign<br>retained</span></div>
    </div>`;
  const find = selector => box.querySelector(selector);
  const plot = find('.nr-plot'), frame = find('.nr-frame');
  const valid = length > 0 && homeCount > 0;
  find('.nr-x').textContent = (key === 'pa' ? 'Activity-weighted share' : 'Route length') + ' in range (%) →';
  if (!valid) {
    frame.textContent = !length ? 'No route length to compare.' : 'No likely home windows identified. See route results in the list.';
    find('.nr-x').hidden = true;
    find('strong').hidden = true;
  }
  const results = rows.map(row => row.results[t]);
  function scale(metric, max, minimumSpan, side) {
    const values = results.map(s => s[metric]);
    const low = Math.min(...values), high = Math.max(...values);
    const pad = Math.max((high - low) * 0.12, minimumSpan / 2);
    const lo = Math.max(0, low - pad), hi = Math.min(max, high + pad);
    for (let i = 0; i <= 4; i++) {
      const tick = document.createElement('span');
      tick.className = 'nr-tick nr-' + side;
      tick.textContent = format(lo + (hi - lo) * i / 4, hi - lo >= 10 ? 0 : 1);
      tick.style[side] = i * 25 + '%';
      frame.append(tick);
    }
    return v => 100 * (v - lo) / (hi - lo) + '%';
  }
  const x = valid && scale(key, 100, 8, 'left');
  const y = valid && scale('homeMean', Infinity, 0.8, 'bottom');
  function select(index) {
    onSelect(index);
    for (const button of box.querySelectorAll('[data-index]')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.index) === index));
    }
    const row = rows[index], s = results[index];
    find('.nr-picked b').textContent = (index + 1) + ' · ' + row.name + '  —  ' +
      format(s[key], 1, '%') + ' in range · ' + format(s.homeMean, 2, ' lx');
    find('.nr-picked button').onclick = () => onOpen(row);
  }
  rows.forEach((row, i) => {
    const s = results[i];
    const values = [format(s[key], 1, '%'), format(s.homeMean, 2), format(s.kwh, 1), format(s.commerce, 1, '%')];
    const choice = document.createElement('button');
    choice.className = 'nr-choice';
    choice.innerHTML = '<span><i></i><b></b></span><span></span><span></span><span></span><span></span>';
    choice.querySelector('i').textContent = i + 1;
    choice.querySelector('b').textContent = row.name;
    const tags = [row.current && 'Current', row.id != null && 'Proposal #' + row.id].filter(Boolean);
    if (tags.length) choice.querySelector('b').appendChild(document.createElement('small')).textContent = tags.join(' · ');
    values.forEach((v, k) => { choice.children[k + 1].textContent = v; });
    find('.nr-list').append(choice);
    const buttons = [choice];
    if (valid) {
      const anchor = document.createElement('div');
      anchor.style.left = x(s[key]);
      anchor.style.bottom = y(s.homeMean);
      anchor.innerHTML = '<i></i><button></button>';
      const point = anchor.lastChild;
      point.textContent = i + 1;
      point.title = row.name + ' · ' + values[0] + ' in range · ' + values[1] + ' lx';
      point.setAttribute('aria-label', point.title);
      buttons.push(point);
      plot.append(anchor);
    }
    for (const button of buttons) {
      button.dataset.index = i;
      button.onclick = () => select(i);
    }
  });
  select(selected);
  if (!valid) return;
  const observer = new ResizeObserver(() => arrangeMarkers(plot));
  observer.observe(plot);
  return observer;
}

export function compare({ data, plan, period, name, other, onLoad }) {
  const report = prepare(data, plan, name, other);
  const dialog = document.createElement('dialog');
  dialog.className = 'nr-dialog';
  dialog.setAttribute('aria-labelledby', 'nr-heading');
  dialog.innerHTML = `
    <div class="nr-head">
      <div><div class="nr-area"></div><h2 id="nr-heading">Compare plans</h2></div>
      <button class="nr-close" aria-label="Close comparison" autofocus>×</button>
    </div>
    <div class="nr-controls">
      <div class="nr-tabs" role="group" aria-label="Metrics"></div>
      <select class="nr-period" aria-label="Time in Hong Kong"></select>
    </div>
    <div class="nr-context"></div>
    <div class="nr-scroll" tabindex="0" role="region" aria-label="Plan results">
      <table aria-label="Results and changes from baseline"></table>
      <div class="nr-trades" hidden></div>
    </div>
    <div class="nr-foot">
      <p></p>
      <div class="nr-download">
        <select class="nr-file" aria-label="CSV contents">
          <option value="summary">All plans · Summary</option>
          <option value="windows">Current · Windows</option>
            <option value="inferred">Current · Estimated windows</option>
          <option value="routes">Current · Routes</option>
          <option value="sources">Current · Light sources</option>
        </select>
        <button class="nr-primary">Export CSV</button>
      </div>
    </div>`;
  const find = selector => dialog.querySelector(selector);
  const periodSelect = find('.nr-period');
  periods.forEach((label, i) => periodSelect.add(new Option(label + ' HKT', i)));
  periodSelect.value = String(period);
  find('.nr-area').textContent = data.title;
  find('.nr-close').onclick = () => dialog.close();
  find('.nr-primary').onclick = () => download(report, find('.nr-file').value);
  let observer, selected = report.rows.findIndex(row => row.current);
  dialog.onclose = () => { observer?.disconnect(); dialog.remove(); };
  const open = item => {
    dialog.close();
    onLoad(structuredClone(item.plan), item.name, item.id);
  };
  let view = 'Outcomes';
  function render() {
    const t = Number(periodSelect.value);
    const bySource = view === 'By source';
    periodSelect.disabled = bySource;
    const note = find('.nr-context');
    const targets = 'Routes ' + plan.target + '–' + plan.upper + ' lx · ';
    const trades = view === 'Trade-offs';
    if (view === 'Outcomes' || trades) {
      const metres = m => Math.round(m).toLocaleString('en-HK') + ' m';
      note.textContent = targets + report.homeCount.toLocaleString('en-HK') + ' likely home windows · Reference ' + plan.limit
        + ' lx · Recorded leisure activity on ' + metres(report.recorded[t]) + ' of ' + metres(report.length) + ' analysed this period.'
        + (report.recorded[t] ? '' : trades ? ' Using route length instead.' : ' Activity weighting unavailable.');
    } else if (bySource) {
      note.textContent = '18:00–06:00 · Commercial includes all signs, screens and storefronts. Lamps include streetlights and infill. A dash indicates zero lamp energy.';
    } else {
      note.textContent = targets + 'HK$' + plan.price + '/kWh · Power and excess light use the selected period. Efficiency counts in-range metre-hours over 18:00–06:00.';
    }
    for (const tab of dialog.querySelectorAll('.nr-tabs button')) {
      tab.setAttribute('aria-pressed', String(view === tab.textContent));
    }
    observer?.disconnect();
    find('table').hidden = trades;
    find('.nr-trades').hidden = !trades;
    if (trades) {
      const guide = report.homeCount && report.length
        ? 'Select a point or plan. Lower right means higher in-range scores and less light at likely home windows.'
        : 'Select a plan to inspect the available results. A dash indicates missing data.';
      find('.nr-foot p').textContent = guide + ' CSV details use the current plan.';
      observer = drawTrades(find('.nr-trades'), report, t, selected, i => { selected = i; }, open);
    } else {
      find('.nr-foot p').textContent = 'Changes below each value are relative to baseline. Percentage changes are in percentage points (pp).';
      drawTable(find('table'), report.rows, view, t, open);
    }
  }
  for (const label of ['Outcomes', 'Trade-offs', 'Energy & cost', 'By source']) {
    const tab = document.createElement('button');
    tab.textContent = label;
    tab.onclick = () => {
      view = label;
      find('.nr-scroll').scrollTo(0, 0);
      render();
    };
    find('.nr-tabs').append(tab);
  }
  periodSelect.onchange = render;
  render();
  document.body.append(dialog);
  dialog.showModal();
}
