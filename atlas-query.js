import { unpack } from './packed.js';
// WGS84 selection, inclusive on all four edges as in the original viewer.
const atlas = new URL('./atlas/', import.meta.url);
let directory;
const loaded = new Map(); // All 320 binary cells together occupy 25.2 MB.

async function request(path, signal) {
  const response = await unpack(new URL(path, atlas), signal);
  if (!response.ok) throw new Error('Could not load atlas data: ' + path);
  return response;
}

function inside([west, south, east, north], x, y) {
  return x >= west && x <= east && y >= south && y <= north;
}

async function cells(box, signal) {
  signal?.throwIfAborted();
  if (!directory) directory = await (await request('index/cells.json', signal)).json();
  const [west, south, east, north] = box;
  return directory.filter(({ box: [w, s, e, n] }) => w <= east && s <= north && e >= west && n >= south);
}

async function binary(cell, signal) {
  signal?.throwIfAborted();
  if (loaded.has(cell.key)) return loaded.get(cell.key);
  const response = await request('index/' + cell.key + '.bin', signal);
  const data = new DataView(await response.arrayBuffer());
  const size = cell.count * 16 + cell.counts.reduce((sum, n) => sum + n, 0) * 12;
  if (data.byteLength !== size) throw new Error('Incomplete atlas cell: ' + cell.key);
  loaded.set(cell.key, data);
  return data;
}

// Divide the reconstructed integer, not its offset, to keep exact-edge matches.
const lon = (data, i) => (11400000000 + data.getInt32(i, true)) / 1e8;
const lat = (data, i) => (2200000000 + data.getInt32(i + 4, true)) / 1e8;

async function scanSources(candidates, box, signal, add) {
  for (let start = 0; start < candidates.length; start += 6) {
    const batch = candidates.slice(start, start + 6);
    const buffers = await Promise.all(batch.map(cell => binary(cell, signal)));
    for (const [k, data] of buffers.entries()) {
      const cell = batch[k];
      for (let i = cell.count * 16; i < data.byteLength; i += 12) {
        const x = lon(data, i), y = lat(data, i);
        if (inside(box, x, y)) {
          const code = data.getUint32(i + 8, true);
          add(code & 7, x, y, code >>> 3);
        }
      }
    }
  }
}

export async function queryBounds(box, signal) {
  const result = {count: 0, zero: 0, sum: 0, over: 0, counts: Array(6).fill(0)};
  const edges = [];
  for (const cell of await cells(box, signal)) {
    const [w, s, e, n] = cell.box;
    if (inside(box, w, s) && inside(box, e, n)) {
      for (const key of ['count', 'zero', 'sum', 'over']) result[key] += cell[key];
      cell.counts.forEach((n, k) => result.counts[k] += n);
    } else edges.push(cell);
  }
  await scanSources(edges, box, signal, type => result.counts[type]++);
  for (const cell of edges) {
    const data = loaded.get(cell.key);
    for (let i = 0; i < cell.count * 16; i += 16) {
      if (!inside(box, lon(data, i), lat(data, i))) continue;
      const lux = data.getFloat64(i + 8, true);
      result.count++;
      result.zero += Number(lux === 0);
      result.sum += lux;
      result.over += Number(lux > 25);
    }
  }
  signal?.throwIfAborted();
  return result;
}

export async function readSources(box, signal) {
  const selected = (await cells(box, signal)).filter(cell => cell.counts.some(n => n));
  const rows = [];
  await scanSources(selected, box, signal, (type, x, y, id) => rows.push([type, x, y, id]));
  rows.sort((a, b) => a[3] - b[3]);
  for (const row of rows) row.pop();
  return rows;
}

// Large exports can consume the generator without holding all original records.
export async function* windowBatches(box, signal) {
  const files = (await cells(box, signal)).flatMap(cell => cell.files);
  for (let i = 0; i < files.length; i += 4) {
    signal?.throwIfAborted();
    const batches = await Promise.all(files.slice(i, i + 4).map(async file => {
      const rows = await (await request(file, signal)).json();
      return rows.filter(row => inside(box, row[1], row[2]));
    }));
    for (const batch of batches) {
      signal?.throwIfAborted();
      if (batch.length) yield batch;
    }
  }
}

export async function readWindows(box, signal) {
  const rows = [];
  for await (const batch of windowBatches(box, signal)) {
    for (const row of batch) rows.push(row);
  }
  return rows;
}
