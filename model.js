const hours = [4, 2, 6];
const luminance = [0, 40, 100, 220, 35, 0];
const newLight = 5;

export function baseline(area) {
  return {
    area,
    levels: hours.map(() => [100, 100, 100, 100, 100]),
    edits: {},
    target: 10,
    upper: 30,
    limit: 25,
    price: 1.5,
    watts: [80, 8, 16, 100, 12, 24],
  };
}

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function numericList(list, length, min, max) {
  if (!Array.isArray(list) || list.length !== length) return false;
  for (const value of list) {
    if (!inRange(value, min, max)) return false;
  }
  return true;
}

export function validPlan(data, p) {
  if (!p || p.area !== data.area || !Array.isArray(p.levels) || p.levels.length !== hours.length) return false;
  for (const levels of p.levels) {
    if (!numericList(levels, 5, 0, 150)) return false;
  }
  if (!p.edits || typeof p.edits !== 'object' || Array.isArray(p.edits)) return false;
  for (const [id, levels] of Object.entries(p.edits)) {
    if (!/^(0|[1-9]\d*)$/.test(id) || data.sources[id]?.[6] !== 1) return false;
    if (!numericList(levels, hours.length, 0, 150)) return false;
  }
  return inRange(p.target, 1, 50) && inRange(p.upper, p.target, 200)
    && inRange(p.limit, 0, 200) && inRange(p.price, 0, 20)
    && numericList(p.watts, 6, 1, 1000);
}

export function simulate(data, plan, period) {
  const { sources, segments, windowLinks, routeLinks } = data;
  const schedule = hours.map(() => new Float64Array(sources.length));
  const factors = schedule[period];
  const energy = Array(6).fill(0);
  let added = 0, kw = 0, commercialBase = 0, commercialOutput = 0;

  for (let i = 0; i < sources.length; i++) {
    const source = sources[i];
    const type = source[0];
    const active = source[6] === 1;
    const candidate = type === newLight;
    const edit = plan.edits[i];
    const area = source[4];
    const unitKW = plan.watts[type] * (type === 0 || candidate ? 1 : area) / 1000;
    let equivalentHours = 0;
    for (let t = 0; t < hours.length; t++) {
      const defaultLevel = candidate ? 0 : plan.levels[t][type];
      const factor = active ? (edit?.[t] ?? defaultLevel) / 100 : 1;
      schedule[t][i] = factor;
      equivalentHours += factor * hours[t];
    }
    if (!active) continue;
    if (candidate && equivalentHours > 0) added++;
    energy[type] += unitKW * equivalentHours;
    kw += unitKW * factors[i];
    if (luminance[type] > 0) {
      const output = luminance[type] * area;
      commercialBase += output;
      commercialOutput += output * factors[i];
    }
  }

  // Preserve all NDT contributions that have no individually attributed link.
  const windows = Float64Array.from(data.windows, row => row[7]);
  for (let j = 0; j < windowLinks.length; j += 3) {
    const source = windowLinks[j + 1];
    const original = sources[source][0] === newLight ? 0 : 1;
    windows[windowLinks[j]] += (factors[source] - original) * windowLinks[j + 2];
  }
  // Estimated upper rows have no NDT measurement. Keep their direct light separate.
  const inferred = new Float64Array(data.inferred?.windows.length ?? 0);
  if (data.inferred) {
    const links = data.inferred.links;
    for (let j = 0; j < links.length; j += 3) {
      inferred[links[j]] += factors[links[j + 1]] * links[j + 2];
    }
  }
  let windowSum = 0, over = 0;
  for (let i = 0; i < windows.length; i++) {
    windows[i] = Math.max(0, windows[i]);
    windowSum += windows[i];
    if (windows[i] > plan.limit) over++;
  }

  // Evaluate every period for the nightly efficiency, even when viewing only one.
  const byPeriod = hours.map(() => new Float64Array(segments.length));
  for (let j = 0; j < routeLinks.length; j += 3) {
    const segment = routeLinks[j], source = routeLinks[j + 1], lux = routeLinks[j + 2];
    for (let t = 0; t < hours.length; t++) {
      byPeriod[t][segment] += schedule[t][source] * lux;
    }
  }
  const routes = byPeriod[period];
  let length = 0, suitable = 0, dark = 0, excess = 0, metreHours = 0;
  let totalUse = 0, suitableUse = 0, totalLuxMetres = 0, excessLuxMetres = 0;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const metres = Math.hypot(segment[2] - segment[0], segment[3] - segment[1]);
    const use = (segment[period + 4] ?? 0) * metres;
    const lux = routes[i];
    length += metres;
    totalUse += use;
    totalLuxMetres += lux * metres;
    excessLuxMetres += Math.max(0, lux - plan.upper) * metres;
    if (lux < plan.target) dark += metres;
    else if (lux > plan.upper) excess += metres;
    else {
      suitable += metres;
      suitableUse += use;
    }
    for (let t = 0; t < hours.length; t++) {
      const level = byPeriod[t][i];
      if (level >= plan.target && level <= plan.upper) metreHours += metres * hours[t];
    }
  }

  const kwh = energy.reduce((sum, value) => sum + value, 0);
  return {
    windows, inferred, routes, factors, energy, added, kw, kwh, cost: kwh * plan.price,
    pa: totalUse > 0 ? 100 * (suitableUse / totalUse) : null,
    coverage: length > 0 ? 100 * (suitable / length) : null,
    dark, excess, over,
    mean: windows.length > 0 ? windowSum / windows.length : null,
    commerce: commercialBase > 0 ? 100 * (commercialOutput / commercialBase) : null,
    efficiency: kwh > 0 ? metreHours / kwh : null,
    spill: totalLuxMetres > 0 ? 100 * (excessLuxMetres / totalLuxMetres) : 0,
  };
}
