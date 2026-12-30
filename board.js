import { validPlan } from './model.js';
import { boundsFrom, readSelection, storedPlan } from './selection.js';

const version = 'NDT-HK-20261228/1';
const fields = ['area','levels','edits','target','upper','limit','price','watts'];
const settings = plan => Object.fromEntries(fields.map(k => [k,plan[k]]));

export function savePlan(data,plan,period) {
  const file = {version,period,bounds:data.scope?.bounds,plan:settings(plan)};
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(file)],{type:'application/json'}));
  a.download = 'NDT-'+data.area+'-plan.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

export async function readPlan(data,file) {
  if (file.size > 1024*1024) throw Error('Choose an NDT plan smaller than 1 MB.');
  let entry;
  try { entry = JSON.parse(await file.text()); }
  catch { throw Error('Choose a valid JSON plan.'); }
  if (entry?.version!==version || ![0,1,2].includes(entry.period) || !entry.plan)
    throw Error('Choose a plan exported from this version of NDT.');
  const p=settings(entry.plan), t=entry.period;
  if (p.area!==data.area) throw Error('Open the study area used to create this plan first.');
  if (!validPlan(data,p)) throw Error('Invalid light settings or scenario assumptions.');
  if (entry.bounds===undefined) {
    if (data.scope) throw Error('Exit the selection before importing a whole-area plan.');
    return {plan:p,period:t};
  }
  const b=entry.bounds;
  if (!Array.isArray(b) || b.length!==4 || !b.every(Number.isFinite) ||
      !boundsFrom(new URLSearchParams({bbox:b.join(',')}))) throw Error('Invalid selection.');
  const scope=await readSelection(data.area,b);
  if (!p.levels.flat().every(x=>x===100) || Object.keys(p.edits).some(i=>!scope.sources[i]))
    throw Error('Some settings would affect lights outside the selection.');
  return {plan:storedPlan({scope,sources:data.sources},p,t),period:t};
}
