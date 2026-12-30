import { unpack } from './packed.js';
// Work in original WGS84 coordinates for membership. The calibrated model
// positions are only used to draw objects and compute their response.
const sheet=document.createElement('link');
sheet.rel='stylesheet';
sheet.href=new URL('./selection.css',import.meta.url).href;
document.head.append(sheet);

export function boundsFrom(query){
  const values=query.get('bbox')?.split(',');
  if(values?.length!==4||values.some(v=>!v.trim()||!Number.isFinite(Number(v))))return;
  const [w,s,e,n]=values.map(Number);
  if(w>=-180&&e<=180&&s>=-90&&n<=90&&w<e&&s<n)return [w,s,e,n];
}

// Clip the scene perimeter to the selection and interpolate local metres
// along each edge. Partial overlaps must not outline non-modelled ground.
function clip(outline,bounds){
  const corners=[[-230,-230],[230,-230],[230,230],[-230,230]];
  let points=corners.map((xy,i)=>[...outline[i],...xy]);
  bounds.forEach((edge,k)=>{
    const j=k%2,inside=p=>k<2?p[j]>=edge:p[j]<=edge;
    const input=points;
    points=[];
    input.forEach((a,i)=>{
      const b=input[(i+1)%input.length];
      if(inside(a))points.push(a);
      if(inside(a)!==inside(b)){
        const f=(edge-a[j])/(b[j]-a[j]);
        points.push(a.map((v,h)=>v+(b[h]-v)*f));
      }
    });
  });
  return points.map(p=>p.slice(2));
}

export async function readSelection(area,bounds){
  const r=await unpack('./atlas/index/scenes.json');
  if(!r.ok)throw new Error('The atlas coordinate index could not be loaded.');
  const coords=(await r.json())[area];
  const [w,s,e,n]=bounds;
  const inside=([x,y])=>w<=x&&x<=e&&s<=y&&y<=n;
  const perimeter=clip(coords.outline,bounds);
  if(perimeter.length<3)throw new Error('The selected rectangle is outside this scene.');
  return {bounds,perimeter,coordinates:coords.windows,windows:coords.windows.map(inside),sources:coords.sources.map(inside)};
}

export function prepareSelection(data){
  const scope=data.scope;
  if(scope.sources.length!==data.sources.length||scope.windows.length!==data.windows.length)
    throw new Error('The atlas and simulation datasets do not match.');
  scope.sources=scope.sources.map((inside,i)=>inside&&data.sources[i][6]===1);
  scope.groups=Array.from({length:5},()=>[]);
  for(const [i,s] of data.sources.entries())if(scope.sources[i]&&s[0]!==5)scope.groups[s[0]].push(i);
  scope.existing=scope.groups.flat();
  scope.storageKey='ndt.selection.v1:'+location.pathname+':'+data.area+':'+scope.bounds.join(',');
}

// Workshop copies retain the legacy schedule format. Guard every edited
// index with a source identity, including the site coordinates for infills.
const sceneVersion='NDT-Full-2026-11-v1';
function sourceKey([type,x,y,z,,id]){
  return [type,id,x,y,z].join('/');
}
export function storedPlan(data,plan,period){
  if(!data.scope)return plan;
  const keys=Object.fromEntries(Object.keys(plan.edits).map(i=>[i,sourceKey(data.sources[i])]));
  return {...plan,selection:{version:sceneVersion,bounds:data.scope.bounds,period,keys}};
}
export function compatibleSelection(data,plan){
  const s=plan.selection;
  if(s===undefined)return true;
  return s?.version===sceneVersion&&[0,1,2].includes(s.period)&&
    Array.isArray(s.bounds)&&s.bounds.every(Number.isFinite)&&
    !!boundsFrom(new URLSearchParams({bbox:s.bounds.join(',')}))&&
    Object.keys(plan.edits).every(i=>s.keys?.[i]===sourceKey(data.sources[i]));
}

export function writeLevels(plan,ids,t,value){
  for(const i of ids){
    const levels=plan.edits[i]??=[100,100,100];
    levels[t]=value;
    if(levels.every(x=>x===100))delete plan.edits[i];
  }
}

export function groupLevel(plan,ids,t){
  const value=plan.edits[ids[0]]?.[t]??100;
  return ids.every(i=>(plan.edits[i]?.[t]??100)===value)?value:null;
}

// Store selected group changes as standard per-light overrides. The complete
// scene, including the other lights and receivers, stays in the solver.
export function limitPlan(data,plan){
  const edits={};
  data.sources.forEach(([type],i)=>{
    if(!data.scope.sources[i])return;
    const defaultLevel=type===5?0:100;
    const levels=plan.edits[i]??plan.levels.map(row=>row[type]??0);
    if(levels.some(v=>v!==defaultLevel))edits[i]=levels;
  });
  return {...plan,levels:plan.levels.map(row=>row.map(()=>100)),edits};
}

export function selectionTable(inside,base,current){
  const rows=[{count:0,lux:0,over:0,changed:0},{count:0,lux:0,over:0,changed:0}];
  for(let i=0;i<inside.length;i++){
    const row=rows[inside[i]?0:1],v=current[i];
    row.count++;row.lux+=v;
    if(v>25)row.over++;
    if(Math.abs(v-base[i])>1e-9)row.changed++;
  }
  const number=x=>x.toLocaleString('en-GB');
  return rows.map((r,i)=>'<tr><th>'+(i?'Outside':'Inside')+'</th><td>'+number(r.count)+'</td>'+
    '<td>'+(r.count?(r.lux/r.count).toFixed(2):'—')+'</td><td>'+number(r.over)+'</td><td>'+number(r.changed)+'</td></tr>').join('');
}
