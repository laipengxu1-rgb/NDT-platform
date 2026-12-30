import { baseline, simulate } from './model.js';

// Existing lamps, externally lit signs, luminous signs, video, storefronts.
const schedules = {
  run:     [[100, 90, 90, 80, 95], [100, 75, 70, 55, 80], [80, 35, 30, 15, 40]],
  quiet:   [[90, 70, 65, 50, 75], [80, 40, 30, 15, 45], [70, 10, 10, 0, 15]],
  shops:   [[100, 100, 105, 100, 115], [100, 90, 95, 90, 105], [80, 40, 40, 30, 55]],
  balance: [[100, 85, 80, 70, 90], [95, 60, 55, 35, 70], [80, 25, 20, 10, 30]],
  energy:  [[75, 55, 50, 35, 65], [60, 25, 20, 10, 30], [50, 0, 0, 0, 10]],
};

function linksBySource(data, links) {
  const indices = data.sources.map(() => []);
  for (let j = 0; j < links.length; j += 3) {
    const source = links[j + 1];
    if (data.sources[source][6] === 1) indices[source].push(j);
  }
  return indices;
}

function routeWeights(segments, period, boost) {
  const lengths = segments.map(s => Math.hypot(s[2] - s[0], s[3] - s[1]));
  let recordedLength = 0, use = 0;
  segments.forEach((s, i) => {
    if (s[4 + period] > 0) {
      recordedLength += lengths[i];
      use += lengths[i] * s[4 + period];
    }
  });
  if (!use) return lengths;
  const average = use / recordedLength;
  return lengths.map((length, i) => {
    const activity = segments[i][4 + period] ?? 0;
    return length * (1 + boost * Math.min(3, activity / average));
  });
}

function update(values, links, offsets, change) {
  for (const j of offsets) values[links[j]] += change * links[j + 2];
}

function setLevel(ctx, state, source, level) {
  const { data, plan, windows, routes } = ctx;
  const type = data.sources[source][0];
  const levels = plan.edits[source] ??= plan.levels.map(row => row[type] ?? 0);
  const change = (level - levels[state.period]) / 100;
  levels[state.period] = level;
  update(state.windows, data.windowLinks, windows[source], change);
  update(state.routes, data.routeLinks, routes[source], change);
}

// Compare a local change in weighted route metres. Penalize spill even on
// segments already above the upper bound, and deeper deficits on dark routes.
function routeGain(ctx, state, source, change) {
  const { target, upper } = ctx.plan;
  const links = ctx.data.routeLinks;
  let gain = 0;
  for (const j of ctx.routes[source]) {
    const index = links[j], before = state.routes[index];
    const after = before + change * links[j + 2];
    const crossing = Number(after >= target && after <= upper) - Number(before >= target && before <= upper);
    const spill = (Math.max(0, after - upper) - Math.max(0, before - upper)) / upper;
    const deficit = (Math.max(0, target - after) - Math.max(0, target - before)) / target;
    gain += state.weights[index] * (crossing - 0.25 * spill - 0.15 * deficit);
  }
  return gain;
}

function windowCost(ctx, state, source, change) {
  const links = ctx.data.windowLinks;
  let cost = 0;
  for (const j of ctx.windows[source]) {
    const index = links[j], before = state.windows[index];
    const delta = change * links[j + 2];
    const extra = Math.max(0, before + delta - ctx.plan.limit) - Math.max(0, before - ctx.plan.limit);
    cost += ctx.sensitivity[index] * (0.1 * delta + extra);
  }
  return cost;
}

function dimHotspots(ctx, state, key) {
  const budget = { run: 16, quiet: 40, balance: 24 }[key];
  const penalty = { run: 0, quiet: 1, balance: 0.4 }[key];
  const candidates = [];
  for (let i = 0; i < ctx.data.sources.length; i++) {
    const [type] = ctx.data.sources[i];
    if (type === 5 || !ctx.data.sources[i][6]) continue;
    const current = ctx.plan.levels[state.period][type];
    const level = Math.max(type === 0 ? 50 : 0, current - (key === 'quiet' ? 40 : 25));
    if (level >= current) continue;
    const change = (level - current) / 100;
    const gain = routeGain(ctx, state, i, change);
    const impact = penalty * windowCost(ctx, state, i, change);
    if (key === 'quiet' && impact >= 0) continue;
    if (gain - impact > 0) candidates.push({ i, level, change, score: gain - impact });
  }
  candidates.sort((a, b) => b.score - a.score);
  let count = 0;
  for (const { i, level, change } of candidates) {
    // Check again after earlier dimming on overlapping streets.
    if (routeGain(ctx, state, i, change) - penalty * windowCost(ctx, state, i, change) <= 0) continue;
    setLevel(ctx, state, i, level);
    if (++count === budget) break;
  }
}

function addLights(ctx, states, key) {
  const budget = key === 'run' ? 24 : 12;
  const penalty = key === 'run' ? 0.3 : 1;
  const available = new Set();
  ctx.data.sources.forEach((s, i) => {
    if (s[0] === 5 && s[6] && ctx.routes[i].length) available.add(i);
  });
  for (let n = 0; n < budget; n++) {
    let best = null;
    for (const i of available) {
      const levels = [0, 0];
      let score = 0;
      for (const state of states) {
        let gain = 0;
        for (const level of [25, 50, 75, 100]) {
          const q = level / 100;
          const value = routeGain(ctx, state, i, q) - penalty * windowCost(ctx, state, i, q);
          if (value > gain) {
            gain = value;
            levels[state.period] = level;
          }
        }
        score += gain * (state.period === 0 ? 4 : 2);
      }
      if (score > (best?.score ?? 0)) best = { i, levels, score };
    }
    if (!best) break;
    available.delete(best.i);
    for (const state of states) setLevel(ctx, state, best.i, best.levels[state.period]);
  }
}

export function scenario(data, config, key) {
  const plan = baseline(data.area);
  for (const param of ['target', 'upper', 'limit', 'price']) plan[param] = config[param] ?? plan[param];
  if (config.watts) plan.watts = [...config.watts];
  plan.levels = schedules[key].map(row => [...row]);
  if (key === 'shops' || key === 'energy') return plan;

  const ctx = {
    data, plan,
    routes: linksBySource(data, data.routeLinks),
    windows: linksBySource(data, data.windowLinks),
    sensitivity: data.windows.map((_, i) => [1, 2, 3, 0.25][data.res?.[i]] ?? 1),
  };
  const states = [];
  const periods = key === 'run' ? 2 : 3;
  for (let t = 0; t < periods; t++) {
    const { routes, windows } = simulate(data, plan, t);
    const weights = routeWeights(data.segments, t, key === 'run' ? 6 : 3);
    const state = { routes, windows, weights, period: t };
    dimHotspots(ctx, state, key);
    if (t < 2) states.push(state);
  }
  if (key !== 'quiet') addLights(ctx, states, key);
  return plan;
}
