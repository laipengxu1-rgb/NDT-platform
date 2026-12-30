import { unpack } from './packed.js';
import { baseline, simulate, validPlan } from './model.js';
import { scenario } from './scenarios.js';
import { city } from './city.js';
import { readPlan, savePlan } from './board.js';
import { compare } from './report.js';
import { boundsFrom, readSelection, prepareSelection, writeLevels, groupLevel, limitPlan, selectionTable, storedPlan, compatibleSelection } from './selection.js';

const $ = id => document.getElementById(id);
const paths = {
 download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 location:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 down:'M6 9l6 6 6-6',
 expand:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
 cube:'m12 2 9 5v10l-9 5-9-5V7Zm0 20V12m9-5-9 5-9-5',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10v.4',
 people:'M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3.5 3.5 0 0 1 0 7m1 3a5 5 0 0 1 5 5v1',
 compare:'M3 5h7v14H3zM14 5h7v14h-7z',
 home:'M3 11 12 3l9 8v10h-6v-7H9v7H3z',
 plus:'M4 12h16M12 4v16',minus:'M4 12h16',
 play:'M7 4 20 12 7 20Z',pause:'M8 5v14M16 5v14',
 settings:'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h2m4 0h12M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M9 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 arrow:'M4 12h16m-6-6 6 6-6 6',undo:'M9 5 3 11l6 6M4 11h10a6 6 0 0 1 6 6v2',
 reset:'M4 4v6h6M4 10a8.5 8.5 0 1 1 1 7',
 run:'M16 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0M5 12l3-4 5-1 3 5h4m-7-5-3 7 5 2 1 5m-6-7-3 5H3',
 shops:'M4 11v10h16V11M4 4h16l2 6a3.4 3.4 0 0 1-6.7 0 3.3 3.3 0 0 1-6.6 0A3.4 3.4 0 0 1 2 10ZM9 21v-6h6v6',
 balance:'M12 3v18m-5 0h10M4 6h16M5 6l-3 8h6ZM19 6l-3 8h6Z',
 energy:'M14 2 4 14h7l-1 8 10-12h-7Z',
 base:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
};
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
const titles = ['Streetlights','External signs','Luminous signs','Video screens','Storefronts','Infill lights'];
const colors = ['#efb454','#fe9861','#ee7862','#b08be6','#44c5b0','#8dbc3d'];
const periods = ['18:00–22:00','22:00–00:00','00:00–06:00'];
const presets = {
 base:['Baseline','base','Keep all existing lights at full output.'],
 balance:['Balanced','balance','Fill dark gaps and reduce light at homes.'],
 run:['Active routes','run','Light paths used by walkers and runners.'],
 quiet:['Quiet homes','home','Dim lights that reach residential windows.'],
 shops:['Shopfronts','shops','Keep shopfronts brighter in the evening.'],
 energy:['Energy saver','energy','Turn off advertising after midnight.']
};
const escapeHTML = value => String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const fmt = (v,n=1) => v==null?'—':v.toLocaleString('en-GB',{minimumFractionDigits:n,maximumFractionDigits:n});
const dot = color => '<i class="typeDot" style="--color:'+color+'"></i>';
const clone = value => structuredClone(value);
const isHome = tag => tag===1 || tag===2;
let data,plan,now,original,period=0,key='balance',name='Balanced',layer='night',view='proposal',selected=null,add=false;
let filter='all', xray=false;
const transparency={night:25,analysis:80};
const glassMode=()=>layer==='night'?'night':'analysis';
const valueKey = kind => kind==='route'?'routes':kind==='inferred'?'inferred':'windows';
let timer,map,request=0, undo=[], drafts=new Map(), tipTimer,stage=0;
const choices = $('choices');
for(const [id,[title,glyph]] of Object.entries(presets)){
  const btn=document.createElement('button');
  btn.innerHTML=icon(glyph)+'<span>'+title+'<small>'+presets[id][2]+'</small></span><i></i>';
  btn.dataset.key=id;
  btn.onclick=()=>choose(id);
  choices.append(btn);
}
function note(text){
  clearTimeout(tipTimer);
  $('tip').textContent=text;$('tip').hidden=false;
  tipTimer=setTimeout(()=>$('tip').hidden=true,3800);
}
function snapshot(){
  return {plan:clone(plan),key,name};
}
function remember(){
  undo.push(snapshot());
  if(undo.length>60)undo.shift();
}
function apply(next){
  ({plan,key,name}=next);
  delete plan.selection;
  if(data.scope)plan=limitPlan(data,plan);
  selected=null;add=false;view=data.scope&&key==='base'?'base':'proposal';
  controls();render();
}
function reference(){
  const p=baseline(data.area);
  for(const field of ['target','upper','limit','watts','price'])p[field]=clone(plan[field]);
  return p;
}
function choose(id){
  if(!data)return;
  remember();
  apply({plan:id==='base'?reference():scenario(data,plan,id),key:id,name:presets[id][0]});
}
function openCopy(other,title,id){
  if(!validPlan(data,other)||!compatibleSelection(data,other))return;
  if(Number.isSafeInteger(id))other.parent=id;
  const copy={plan:clone(other),key:'copy',name:title};
  if(other.selection){
    const {bounds,period:t}=other.selection;
    if(data.scope?.bounds.join(',')!==bounds.join(',')){
      query.set('studio','');query.set('area',data.area);query.set('bbox',bounds.join(','));
      history.replaceState(null,'','?'+query);
      loadArea(data.area,{...copy,period:t});
      return;
    }
    period=t;
  }
  remember();
  apply(copy);
  setStage(1);
  note('Editing a copy of '+title+(data.scope?' within the selection.':''));
}
function showCompare(other=null){
  stop();
  compare({data,plan,period,name,other,onLoad:openCopy});
  if(data.scope)document.querySelector('.nr-area').textContent=data.title+' · Whole scene · Copies apply within selection';
}
function planFiles(){
  modal('Plan files',
    '<h3>Save a copy</h3><p>Export the lighting settings, time period and any selection as JSON. Data-use restrictions apply to exports. Share only with authorised recipients.</p>'+
    '<button id="savePlan" class="solid">Save plan</button>'+
    '<h3>Open a saved plan</h3><p>Choose a JSON plan for this study area. Files are read on this device. Comparisons use your current scenario assumptions.</p>'+
    '<input type="file" id="planFile" accept=".json,application/json" aria-label="Choose a plan file" style="max-width:100%">'+
    '<p id="planStatus" role="status"></p><div id="planActions" hidden style="display:flex;gap:8px;flex-wrap:wrap">'+
    '<button id="editPlan" class="solid">Open a copy</button><button id="comparePlan" class="solid">Compare</button></div>');
  $('savePlan').onclick=()=>savePlan(data,plan,period);
  const input=$('planFile'),actions=$('planActions'),status=$('planStatus');
  input.onchange=async()=>{
    actions.hidden=true;status.textContent='';
    if(!input.files.length)return;
    input.disabled=true;
    try{
      const saved=await readPlan(data,input.files[0]);
      const p=saved.plan,title='Imported plan';
      status.textContent=data.title+' · '+periods[saved.period]+(p.selection?' · Selected area':' · Whole area');
      $('editPlan').onclick=()=>{$('modal').close();setTime(saved.period);openCopy(p,title)};
      $('comparePlan').onclick=()=>{$('modal').close();showCompare({plan:p,name:title})};
      actions.hidden=false;
    }catch(e){status.textContent=e.message}
    finally{input.disabled=false}
  };
}
function active(selector,field,value){
  for(const btn of document.querySelectorAll(selector)){
    const on=btn.dataset[field]===String(value);
    btn.classList.toggle('on',on);
    btn.setAttribute('aria-pressed',String(on));
  }
}
function metric(title,value,base,unit,n,sign=1){
  const delta=value==null||base==null?null:value-base;
  const better=delta*sign;
  const status=Math.abs(delta)<.5*10**-n?'':better>0?'gain':better<0?'loss':'';
  const suffix=unit==='%'?' pp':'';
  const change=delta==null?'No data':status?(delta>0?'+':'')+fmt(delta,n)+suffix:'—';
  return '<div class="metric"><span>'+title+'</span><strong>'+fmt(value,n)+(value==null?'':unit)+'</strong><small class="'+status+'">'+change+'</small></div>';
}
function homeStats(res){
  let sum=0,over=0;
  for(const index of data.homeIds){
    sum+=res.windows[index];
    if(res.windows[index]>plan.limit)over++;
  }
  return [sum/data.homeIds.length,over];
}
function stats(){
  const s=view==='base'?original:now;
  const [mean,over]=homeStats(s),[oldMean,oldOver]=homeStats(original);
  $('timeLabel').textContent=(view==='base'?'Baseline':name+' vs baseline')+' · '+periods[period];
  if(key==='midnight'&&view!=='base'){
    const count=data.scope?data.scope.groups[3].length:data.sources.filter(s=>s[0]===3&&s[6]===1).length;
    const message=!count?'No video screens in this selection.':period===2?
      count+' video screen'+(count===1?'':'s')+' off. Other lights at baseline.':'Screens stay at baseline until midnight.';
    $('timeLabel').textContent=periods[period]+' · '+message;
  }
  const totals=data.activityLength;
  $('sample').textContent=(totals[period]?'Leisure activity recorded on '+fmt(totals[period],0)+' m of '+fmt(totals[3]/1000,2)+' km.':'No activity weights for this period. Coverage is based on route length.')+' The target range is a scenario assumption.';
  const bands=[['Below','#768efb',100*s.dark/totals[3]],['In range','#42cda0',s.coverage],['Above','#ff8d58',100*s.excess/totals[3]]];
  const change=s.coverage-original.coverage;
  const delta=Math.abs(change)<.05?'':'<em class="'+(change>0?'up':'down')+'">'+(change>0?'+':'')+fmt(change)+' pp</em>';
  $('distribution').innerHTML='<strong>'+fmt(s.coverage)+'%</strong>'+delta+'<div class="caption">of route length within '+plan.target+'–'+plan.upper+' lx</div>'+
    '<div class="track">'+bands.map(([,c,v])=>'<span style="flex:'+v+';background:'+c+'"></span>').join('')+'</div>'+
    '<div class="breakdown">'+bands.map(([k,c,v])=>'<span>'+dot(c)+k+' '+fmt(v,0)+'%</span>').join('')+'</div>';
  const quick=(title,value,unit,mode)=>'<button data-inspect="'+mode+'"><span>'+title+'</span><b>'+value+'<small>'+unit+'</small></b></button>';
  $('quickStats').innerHTML='<div class="figures">'+
    quick('Routes in '+plan.target+'–'+plan.upper+' lx',fmt(s.coverage),'%','routes')+
    quick('Likely home windows',fmt(mean,2),' lx','homes')+'</div>'+
    '<p><b>'+fmt(s.kwh,0)+' kWh / night</b><span>'+(view==='base'||s.kwh===original.kwh?'Baseline':(s.kwh>original.kwh?'+':'')+fmt(100*(s.kwh/original.kwh-1))+'% vs baseline')+'</span></p>';
  $('metrics').innerHTML=[
    s.pa==null?'':metric('Activity weighted',s.pa,original.pa,'%',1),
    metric('Likely home windows',mean,oldMean,' lx',2,-1),
    metric('Home windows > '+plan.limit+' lx',over,oldOver,'',0,-1),
    metric('Shop & sign light',s.commerce,original.commerce,'%',1),
    metric('Energy / night',s.kwh,original.kwh,' kWh',0,-1),
    metric('Cost / night (HK$)',s.cost,original.cost,'',0,-1),
  ].join('');
  $('override').textContent=fmt(Object.keys(plan.edits).filter(i=>data.sources[i][0]!==5).length,0)+' individual overrides · '+now.added+' infill sites';
  $('localEdits').hidden=!Object.keys(plan.edits).length;
  if(data.scope)scopeStats(s);
}
function legend(){
  const row=(c,t)=>'<div class="key">'+dot(c)+t+'</div>';
  const ramp='<div class="scale"></div><div class="range"><span>0</span><span>10</span><span>25</span><span>45+ lx</span></div>';
  let label='<strong>Route & window illuminance</strong>'+ramp;
  if(layer==='routes')label='<strong>Route illuminance</strong>'+row('#768efb','Below '+plan.target+' lx')+row('#5af5c1',plan.target+'–'+plan.upper+' lx')+row('#ff8d58','Above '+plan.upper+' lx')+(now.pa==null?'':row('#ffffff','Recorded activity'));
  if(layer==='sources')label='<strong>Light sources</strong>'+titles.map((title,i)=>row(colors[i],title)).join('');
  if(view==='delta')label='<strong>'+(layer==='sources'?'Output':'Illuminance')+' change</strong>'+row('#ffb652','Brighter')+row('#5cb9ff','Dimmer')+row('#465464','No change');
  if(add)label='<strong>Choose an infill site</strong>'+row('#76d7ff','Available')+row('#dcff7b','On this period');
  const showWindows=layer==='homes'&&!add;
  $('windowTools').hidden=!showWindows;
  active('[data-filter]','filter',filter);
  $('xray').setAttribute('aria-pressed',String(xray));
  if(showWindows){
    const number=filter==='homes'?data.homeIds.length:filter==='inferred'?data.inferred.windows.length:data.windows.length;
    const title=filter==='homes'?'Likely home windows':filter==='inferred'?'Estimated windows':'NDT windows';
    const subtitle=filter==='inferred'?'Excluded from totals':filter==='homes'?'Residential use proxy':'';
    label='<strong>'+fmt(number,0)+' '+title+'</strong>'+(view==='delta'?label:ramp.replace('class="scale"','class="scale windowScale"'))+
      (subtitle?'<span class="subtle">'+subtitle+'</span>':'');
  }
  $('legend').innerHTML=label;
  if(!add&&view!=='delta'&&['routes','homes'].includes(layer)){
    const home=layer==='homes';
    const result=view==='base'?original:now;
    const find=(title,ids)=>{
      if(!ids.length)return;
      const btn=document.createElement('button');
      btn.innerHTML=title+icon('arrow');
      btn.onclick=()=>{
        const i=ids[(ids.indexOf(selected?.i)+1)%ids.length];
        const item={kind:home?(filter==='inferred'?'inferred':'window'):'route',i};
        if(home&&$('flat').classList.contains('on'))perspective(false);
        map.locate(item);select(item);
      };
      $('legend').append(btn);
    };
    if(home){
      if(key==='midnight'&&period===2&&view==='proposal'&&filter!=='inferred'){
        const drop=i=>original.windows[i]-now.windows[i];
        const homes=data.homeIds.filter(i=>drop(i)>=.01).sort((a,b)=>drop(b)-drop(a));
        if(homes.length)return find('Find affected homes',homes);
      }
      const lux=filter==='inferred'?result.inferred:result.windows;
      const ids=filter==='homes'?data.homeIds.slice():Array.from(lux.keys());
      return find('Find bright windows',ids.sort((a,b)=>lux[b]-lux[a]));
    }
    const ids=data.segments.map((_,i)=>i);
    find('Find dark routes',ids.filter(i=>result.routes[i]<plan.target).sort((a,b)=>{
      const priority=i=>(plan.target-result.routes[i])*(1+100*(data.segments[i][period+4]??0));
      return priority(b)-priority(a);
    }));
    find('Find overlit routes',ids.filter(i=>result.routes[i]>plan.upper).sort((a,b)=>result.routes[b]-result.routes[a]));
  }
}
function render(keepInput=false){
  original=simulate(data,reference(),period);
  now=simulate(data,plan,period);
  stats();legend();
  active('[data-key]','key',key);
  active('[data-time]','time',period);
  active('[data-layer]','layer',layer);
  active('[data-view]','view',view);
  $('editing').textContent=name;
  $('description').textContent=data.scope?'Group controls affect the selected lights only.':'Adjust output for '+periods[period]+'. Select a light on the map to give it a separate schedule.';
  if(clockPeriod!==period)showClock(0);
  $('undo').disabled=!undo.length;
  $('add').classList.toggle('on',add);
  $('add').querySelector('span').textContent=add?'Done placing':'Place a light';
  $('add').setAttribute('aria-label',$('add').querySelector('span').textContent);
  if(!keepInput)selection();
  const percent=transparency[glassMode()];
  $('glass').value=percent;
  $('glassValue').value=percent+'%';
  map.update({layer,view,now,original,plan,period,selected,add,filter,xray,transparency:percent/100});
}
function slider(label,level,tint,change){
  const el=document.createElement('label');el.className='slider';
  el.innerHTML='<span>'+dot(tint)+label+'</span><input type="range" min="0" max="150" step="5" value="'+level+'"><output>'+level+'%</output>';
  const input=el.querySelector('input');
  input.style.setProperty('--fill',level/1.5+'%');
  let started=false;
  input.oninput=()=>{
    if(timer)stop();
    if(!started){remember();started=true}
    input.style.setProperty('--fill',input.value/1.5+'%');
    el.querySelector('output').value=input.value+'%';
    change(Number(input.value));key='custom';name='Custom plan';view='proposal';render(true);
    if(selected)selectionValues();
  };
  input.onchange=()=>{started=false};
  return el;
}
function controls(){
  if(data.scope){
    const make=(ids,title,color)=>{
      const level=groupLevel(plan,ids,period);
      const input=slider(title,level??100,color,value=>{
        writeLevels(plan,ids,period,value);
        if(selected?.kind==='source')selection();
      });
      input.querySelector('input').disabled=!ids.length;
      return input;
    };
    $('scopeAdjust').replaceChildren(make(data.scope.existing,'Selected lights', '#058372'));
    $('scopeAdjust').querySelector('input').id='scopeOutput';
    $('sliders').replaceChildren(...data.scope.groups.map((ids,i)=>make(ids,titles[i],colors[i])));
    return;
  }
  $('sliders').replaceChildren(...plan.levels[period].map((v,i)=>slider(titles[i],v,colors[i],value=>{
    plan.levels[period][i]=value;
    if(selected?.kind==='source'&&!plan.edits[selected.i])selection();
  })));
}
function select(item){
  if(item&&$('work').classList.contains('exploring'))explore(false);
  if(item&&stage!==1)setStage(1);
  if(add&&item?.kind==='source'){
    const i=item.i;
    remember();
    const levels=plan.edits[i]??=[0,0,0];
    levels[period]=levels[period]?0:100;
    if(levels.every(x=>x===0)) delete plan.edits[i];
    key='custom';name='Custom plan';view='proposal';
  }
  selected=item;render();
  if(item){
    $('panelScroll').scrollTop=0;
    if(innerWidth<=900&&!add)$('selection').scrollIntoView({block:'nearest',behavior:'smooth'});
  }
}
function selectionValues(){
  const {i,kind}=selected;
  const s=view==='base'?original:now;
  const values=$('selectedValues');
  if(kind==='source'){
    const row=data.sources[i], type=row[0], n=[0,5].includes(type)?1:row[4];
    const output=plan.watts[type]*n*s.factors[i];
    const affected=links=>{
      let count=0;
      for(let j=1;j<links.length;j+=3)if(links[j]===i)count++;
      return count;
    };
    values.textContent=fmt(output,1)+' W · Links to '+affected(data.routeLinks)+' route segments and '+affected(data.windowLinks)+' windows.';
    if(selected.via){
      const {kind,i}=selected.via;
      const k=valueKey(kind);
      $('receiverValue').textContent=(kind==='route'?'Selected route':kind==='inferred'?'Estimated window':'Selected window')+' · '+fmt(original[k][i],2)+' → '+fmt(now[k][i],2)+' lx';
    }
  }else{
    const k=valueKey(kind);
    values.textContent='Baseline '+fmt(original[k][i],2)+' lx → Proposal '+fmt(now[k][i],2)+' lx';
  }
}
function selection(){
  const el=$('selection');
  el.hidden=!selected;
  if(!selected)return;
  const {kind,i}=selected;
  const source=data.sources[i], segment=data.segments[i], win=data.windows[i];
  let title,body;
  if(kind==='source'){
    title=titles[source[0]];
    body=source[5]+' · '+periods[period];
  }else if(kind==='window'){
    title=['Unclassified window','Residential land proxy','Residential building','Other building'][data.res[i]];
    const offset=data.alignment[i];
    body=win[0]+' · '+(offset==null?'Original geometry':'Façade aligned · '+(offset>0?'+':'')+fmt(offset,2)+' m');
  }else if(kind==='inferred'){
    const info=data.inferred.provenance[i];
    title='Estimated upper window';
    body=data.inferred.windows[i][0]+' · '+info.sourceIds.length+' source windows · '+fmt(info.pitchM,2)+' m spacing. Excluded from totals.';
  }else{
    title=segment[7];
    body=segment[period+4]==null?'No recorded activity data for this period.':segment[period+4]>0?'Recorded leisure activity route.':'Zero leisure trips in the matched records.';
  }
  el.innerHTML='<div class="rowhead"><h3>'+escapeHTML(title)+'</h3><button id="deselect" aria-label="Close selection">×</button></div><p>'+escapeHTML(body)+'</p><p id="selectedValues"></p>';
  $('deselect').onclick=()=>select(null);
  if(kind==='source'){
    const type=source[0];
    const defaults=plan.levels.map(r=>r[type]??0);
    if(selected.via){
      const back=document.createElement('button');
      back.id='receiverValue';
      back.onclick=()=>{
        const item=selected.via;
        layer=item.kind==='route'?'routes':'homes';map.locate(item);select(item);
      };
      el.append(back);
    }
    if(data.scope&&!data.scope.sources[i]){
      el.insertAdjacentHTML('beforeend','<p>Outside the selection · fixed at baseline.</p>');
      selectionValues();
      return;
    }
    el.append(slider('Output',(plan.edits[i]??defaults)[period],colors[type],value=>{
      plan.edits[i]??=[...defaults];plan.edits[i][period]=value;
      if(type===5&&plan.edits[i].every(v=>v===0))delete plan.edits[i];
    }));
    const reset=document.createElement('button');
    reset.textContent=type===5?'Remove from all periods':data.scope?'Reset to baseline for all periods':'Use group schedule';
    reset.onclick=()=>{remember();delete plan.edits[i];key='custom';name='Custom plan';view='proposal';render()};
    el.append(reset);
  }else{
    const links=kind==='route'?data.routeLinks:kind==='inferred'?data.inferred.links:data.windowLinks;
    const ranked=[],infill=[];
    for(let j=0;j<links.length;j+=3){
      const id=links[j+1];
      if(links[j]!==i||!data.sources[id][6]||(data.scope&&!data.scope.sources[id]))continue;
      if(data.sources[id][0]===5)infill.push([id,links[j+2]]);
      else ranked.push([id,links[j+2]]);
    }
    const link=(id,title)=>{
      const btn=document.createElement('button');
      btn.textContent=title;
      btn.onclick=()=>{layer='sources';const item={kind:'source',i:id,via:{kind,i}};map.locate(item);select(item)};
      el.append(btn);
    };
    if(ranked.length){
      const [id]=ranked.sort((a,b)=>b[1]-a[1])[0];
      const screen=kind==='window'&&ranked.find(([j])=>data.sources[j][0]===3);
      if(key!=='midnight'||screen?.[0]!==id)link(id,'Edit top local baseline source · '+titles[data.sources[id][0]]);
      if(screen&&(key==='midnight'||screen[0]!==id))link(screen[0],'Trace video screen · '+fmt(screen[1],2)+' lx at baseline');
    }
    if(kind!=='route'&&!ranked.length){
      const hint=document.createElement('p');
      hint.textContent=data.scope?'No selected existing light is linked to this window.':'No adjustable existing source is linked to this window.';
      el.append(hint);
    }
    if(kind==='route'&&infill.length&&now.routes[i]<plan.target){
      const [id,lux]=infill.sort((a,b)=>b[1]-a[1])[0];
      link(id,'Try infill '+data.sources[id][5]+' · '+fmt(lux,1)+' lx at full output');
    }
  }
  selectionValues();
}
function inspect(item,x,y){
  const box=$('reading');
  box.hidden=!item;
  if(!item)return;
  const {kind,i}=item;
  let title,unit,before,after;
  if(kind==='source'){
    const src=data.sources[i];
    title=titles[src[0]]+' · '+src[5];
    unit='%';before=100*original.factors[i];after=100*now.factors[i];
  }else{
    const route=kind==='route',values=valueKey(kind);
    title=route?data.segments[i][7]:kind==='inferred'?'Estimated upper window':isHome(data.res[i])?'Likely home window':'Window';
    unit=' lx';before=original[values][i];after=now[values][i];
  }
  const number=n=>fmt(n,kind==='source'?0:2)+unit;
  const delta=after-before;
  const values=view==='base'?'Baseline <strong>'+number(before)+'</strong>':
    view==='delta'?'Change <strong>'+(delta>0?'+':'')+number(delta)+'</strong>':
    number(before)+' → <strong>'+number(after)+'</strong>';
  box.innerHTML='<b>'+escapeHTML(title)+'</b>'+values+'<small>'+periods[period]+' · Click to '+(add?'toggle':'inspect')+'</small>';
  box.style.left=Math.max(6,x+box.offsetWidth+21>$('map').clientWidth?x-box.offsetWidth-13:x+15)+'px';
  box.style.top=Math.max(6,Math.min(y+15,$('map').clientHeight-box.offsetHeight-6))+'px';
}
function switchLayer(mode){
  layer=mode;selected=null;add=false;
  render();
  if(mode==='homes'){$('tip').hidden=true;return}
  note(({routes:'Select a route segment to inspect its lighting.',homes:'Select a window to inspect its exposure.',sources:'Select an individual light to change its output.',night:'Drag to orbit · Right-drag to pan · Scroll to zoom'})[mode]);
}
// Playback moves the clock continuously. Only crossing a schedule boundary changes the model.
const hours=[18,22,24,30],msPerHour=1500,reduced=matchMedia('(prefers-reduced-motion: reduce)');
const duration=t=>(hours[t+1]-hours[t])*msPerHour;
let clockPeriod,elapsed=0,lastTick;
function showClock(ms){
  elapsed=ms;clockPeriod=period;
  const minutes=Math.floor(ms*60/msPerHour);
  const hh=(hours[period]+Math.floor(minutes/60))%24;
  const text=String(hh).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
  if($('clock').textContent!==text)$('clock').textContent=text;
  const progress=reduced.matches?0:ms/duration(period);
  $('periods').style.setProperty('--position',(period+progress)/3*100+'%');
}
function setTime(t,ms=0){
  const changed=t!==period;
  period=t;showClock(ms);
  if(!changed)return;
  controls();render();
  if(!reduced.matches){
    const ids=stage===2?['distribution','metrics']:['quickStats'];
    if(data.scope&&stage!==0)ids.push('scopeResults');
    for(const id of ids)$(id).animate({opacity:[.62,1]},{duration:360,easing:'ease-out'});
  }
}
function advance(time){
  let ms=elapsed+Math.max(0,time-lastTick),t=period;
  lastTick=time;
  while(ms>=duration(t)){ms-=duration(t);t=(t+1)%3}
  setTime(t,ms);
  timer=requestAnimationFrame(advance);
}
function stop(){
  cancelAnimationFrame(timer);timer=null;
  $('periods').classList.remove('playing');
  $('play').innerHTML=icon('play');
  $('play').setAttribute('aria-label',$('play').title='Play time periods');
}
function togglePlay(){
  if(timer)return stop();
  $('play').innerHTML=icon('pause');
  $('play').setAttribute('aria-label',$('play').title='Pause time periods');
  $('periods').classList.add('playing');
  lastTick=performance.now();
  timer=requestAnimationFrame(advance);
}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&timer)stop()});
document.querySelector('.panel').addEventListener('pointerdown',e=>{
  if(timer&&e.target.matches('input[type=range]'))stop();
});
function modal(title,html){
  stop();
  $('modal').querySelector('h2').textContent=title;
  $('modalBody').innerHTML=html;
  $('modal').showModal();$('modal').scrollTop=0;
}
function settings(){
  const fields=[['target','Route minimum · lx',1,50],['upper','Route maximum · lx',1,200],['limit','Window reference · lx',0,200],['price','Electricity · HK$/kWh',0,20]];
  const input=(k,label,min,max,value)=>'<label class="field">'+label+'<input required type="number" step="any" name="'+k+'" min="'+min+'" max="'+max+'" value="'+value+'"></label>';
  modal('Scenario assumptions','<form id="params"><h3>Discussion targets</h3><p>Use the same assumptions for every plan in the comparison.</p>'+
    fields.map(([k,label,min,max])=>input(k,label,min,max,plan[k])).join('')+
    '<h3>Reference power</h3><p>These editable estimates affect energy and cost. Light output is adjusted in the main panel.</p>'+
    titles.map((label,i)=>input('w'+i,label+([0,5].includes(i)?' · W / light':' · W / m²'),1,1000,plan.watts[i])).join('')+
    '<button class="solid">Apply assumptions</button><p id="paramError"></p></form>');
  $('params').onsubmit=e=>{
    e.preventDefault();
    const fieldsData=new FormData(e.target);
    const config=clone(plan);
    for(const [k] of fields)config[k]=Number(fieldsData.get(k));
    config.watts=config.watts.map((_,i)=>Number(fieldsData.get('w'+i)));
    if(!validPlan(data,config)){$('paramError').textContent='Set the maximum at or above the minimum.';return}
    remember();plan=config;
    if(presets[key]&&key!=='base'){
      plan=scenario(data,config,key);
      if(data.scope)plan=limitPlan(data,plan);
    }
    $('modal').close();controls();render();
  };
}
function method(){
  const counts=data.sources.filter(r=>r[6]&&r[0]!==5).length;
  const residential=data.res.filter(r=>r===2).length;
  const paMetres=data.segments.reduce((sum,s)=>sum+(s[period+4]>0?Math.hypot(s[2]-s[0],s[3]-s[1]):0),0);
  modal('Methods & data',`
    <h3>${data.title} · 460 × 460 m</h3>
    <p>${fmt(counts,0)} existing lights and emitting surfaces, ${fmt(data.windows.length,0)} modelled windows and ${fmt(data.segments.length,0)} route segments. Select a layer to inspect individual objects. Drag to orbit, right-drag to pan, scroll to zoom. Use two fingers on touchscreens.</p>
    <h3>How does changing a light affect a window?</h3>
    <p>The November 2026 NDT-Full results anchor each window at its original total. Spatial checks suggest that the three exposure components represent signs, streetlights and shops. Individual light contributions use estimated emission, surface orientation, inverse-square falloff and visibility rays against the HK building mesh. ${fmt(data.attributed*100)}% of total baseline window illuminance was assigned to nearby emitters. The remainder is held fixed. Nearby sources outside the study square stay on.</p>
    <p>Route lighting is a new direct-light estimate at segment midpoints. We assume a flat ground level, 8 m streetlights at 8,000 lm and 4.5 m infill lights at 2,400 lm, with downward Lambertian output. External signs use equivalent reflected luminance. Reference luminances for external signs, luminous signs, screens and storefronts are 40, 100, 220 and 35 cd/m². Candidate sites follow the mapped routes. Installation requires site review.</p>
    <h3>Window coverage and map transparency</h3>
    <p>${fmt(data.alignment.filter(v=>v!=null).length,0)} NDT windows were aligned to matching façades. Other detections retain their input coordinates. All NDT includes every modelled receiver. Homes uses the residential proxies below. Estimated shows ${fmt(data.inferred.windows.length,0)} extrapolated upper windows using repeating rows verified against the same façade. Their direct light estimates are separate from NDT statistics.</p>
    <p>Blue marks low or zero illuminance on the window layer. Unmarked walls lack a modelled receiver. X-ray shows windows through buildings. Transparency affects the display only. Surrounding buildings are simplified, with some heights estimated from nearby buildings. They do not extend the analysis area.</p>
    <h3>Activity and residential exposure</h3>
    <p>We prioritise poorly lit routes and test local dimming above a user-set range. The range is a workshop assumption. Activity coverage weights route length by recorded October 2023 leisure trips per metre for running, walking and hiking together. For ${periods[period]}, ${fmt(paMetres,0)} m have positive weight. A dash indicates no positive weights. All sampled routes enter the length-based metric. These measures describe lighting conditions. Safety and changes in participation require separate evidence.</p>
    <p>${fmt(residential,0)} windows match a residential building tag and ${fmt(data.homeIds.length-residential,0)} more match residential land. Home metrics cover that subset. Individual floors and occupancy are uncertain. The ${plan.limit} lx reference applies to exterior window illuminance.</p>
    <h3>Energy, trade and time</h3>
    <p>Baseline uses reference output throughout 18:00–06:00. Power scales with output and area. Presets set three schedules. Individual overrides take priority. Commerce measures retained shop and sign output, weighted by luminance × area. Excess light is the share of route lux-metres above the chosen ceiling. Efficiency is in-range metre-hours per kWh. Energy, tariff and commercial activity proxies use estimated inputs.</p>
    <p>The clock previews one night in Hong Kong time. Lighting fades between three schedules. Statistics and exports use the selected period, with no minute-by-minute estimates. Select Compare for all periods, source breakdowns and CSV files.</p>
    <h3>Data use</h3><p><a href="./terms.html" target="_blank" rel="noopener">NTL data reuse requires prior written permission from the NDT project team.</a></p><h3>Sources</h3><p>NDT-Full · HK Lands Department building mesh · Hong Kong leisure road records · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>. Interaction inspired by <a href="https://jiajiajiang91-design.github.io/remediscape/" target="_blank" rel="noopener">RemediScape</a>.</p>`);
}
function edits(){
  modal('Individual schedules','<p class="hint">Output (%) · Evening / Late night / Overnight</p>');
  for(const [id,levels] of Object.entries(plan.edits)){
    const s=data.sources[id],btn=document.createElement('button');btn.className='editRow';
    btn.innerHTML='<span>'+titles[s[0]]+' · '+escapeHTML(s[5])+'</span><small>'+levels.join(' / ')+'</small>';
    btn.onclick=()=>{$('modal').close();add=false;layer='sources';const item={kind:'source',i:Number(id)};map.locate(item);select(item)};
    $('modalBody').append(btn);
  }
}
function perspective(flat){
  $('flat').classList.toggle('on',flat);$('three').classList.toggle('on',!flat);
  map.reset(flat);
}
function setStage(index){
  stage=index;
  active('[data-step]','step',stage);
  $('stepTitle').textContent=['Choose a plan','Adjust lighting','Review impact'][stage];
  if(data?.scope){
    $('scopeAdjust').hidden=stage!==1;
    $('scopeStats').hidden=stage===0;
    $('stepTitle').textContent=['Plan for selection','Selected area','Review impact'][stage];
  }
  ['chooseStage','editStage','outcomes'].forEach((id,i)=>$(id).hidden=i!==stage);
  $('quickStats').hidden=stage===2;
  $('next').hidden=stage===2;
  $('publish').hidden=stage!==2;
  $('next').innerHTML=(stage===0?'Adjust lighting':'Review impact')+icon('arrow');
  if(stage!==1&&(selected||add)){
    selected=null;add=false;render();
  }
  $('panelScroll').scrollTop=0;
  if(innerWidth<=900&&$('steps').getBoundingClientRect().top<0)$('steps').scrollIntoView({block:'start'});
}
function explore(on){
  $('work').classList.toggle('exploring',on);
  if(innerWidth<=900)window.scrollTo(0,0);
}
function intro(){
  stop();
  $('cover').classList.remove('closed');
  $('cover').inert=false;$('work').inert=true;
  $('start').focus({preventScroll:true});
  window.scrollTo(0,0);
}
function enter(browse){
  const fromCover=$('cover').contains(document.activeElement);
  explore(browse);
  areaMenu.setAttribute('aria-expanded','false');
  $('cover').classList.add('closed');
  $('cover').inert=true;$('work').inert=false;
  if(fromCover)$('backHome').focus({preventScroll:true});
  window.scrollTo(0,0);
}
function areaChoice(area){
  $('area').value=area;
  active('[data-area]','area',area);
  $('pickedArea').textContent=$('area').selectedOptions[0].textContent;
  if(data?.area!==area||!$('loading').hidden)loadArea(area);
}
function saveSelection(){
  if(!data?.scope||!plan||!now)return;
  const {storageKey,bounds,coordinates}=data.scope;
  try{
    sessionStorage.setItem(storageKey,JSON.stringify({plan:storedPlan(data,plan,period),key,name,period}));
    const windows=coordinates.map(([x,y],i)=>[x,y,original.windows[i],now.windows[i],data.windows[i][0]]);
    sessionStorage.setItem('ndt.atlas.impact',JSON.stringify({area:data.area,bbox:bounds,period,windows}));
  }catch{
    note('This browser cannot save the selection. Export your plan before leaving.');
  }
}
function scopeStats(result){
  const {existing,groups,windows}=data.scope;
  const levels=[existing,...groups];
  document.querySelectorAll('#scopeAdjust .slider,#sliders .slider').forEach((label,i)=>{
    const ids=levels[i],value=groupLevel(plan,ids,period);
    const input=label.querySelector('input');
    input.value=value??100;
    input.style.setProperty('--fill',(value??0)/1.5+'%');
    label.querySelector('output').value=!ids.length?'—':value==null?'Mixed':value+'%';
    input.setAttribute('aria-valuetext',label.querySelector('output').value);
  });
  $('scopeCount').textContent=fmt(existing.length,0)+' existing lights · '+periods[period];
  $('scopeResults').innerHTML=selectionTable(windows,original.windows,result.windows);
  $('scopeCaption').textContent='All original windows · '+(view==='base'?'Baseline':'Proposal');
  $('scopeTotal').textContent=data.title+' only · '+fmt(result.kwh,0)+' kWh / night';
}
function setupScope(){
  $('midnight').disabled=!!data.scope&&!data.scope.groups[3].length;
  $('midnight').firstChild.textContent=$('midnight').disabled?'No video screens in this selection':data.scope?'Switch off screens in the selection ':'Try switching off video screens ';
  $('scopePanel')?.remove();
  $('scopeNav')?.remove();
  $('chooseStage').querySelector('.intro').textContent=data.scope?
    'Only lights inside the box change. Compare windows on both sides of the boundary.':'Choose a plan for streets, homes or shops. Adjust individual lights, then compare the trade-offs.';
  if(!data.scope)return;
  $('steps').insertAdjacentHTML('beforebegin','<div id="scopeNav"><a href="./atlas.html?bbox='+data.scope.bounds.join(',')+'">← Back to atlas</a><button id="scopeExit">Exit selection ×</button></div>');
  $('scopeNav').querySelector('a').onclick=saveSelection;
  $('scopeExit').onclick=()=>{
    saveSelection();
    query.delete('bbox');
    history.replaceState(null,'','?'+query);
    data.scope=null;
    setupScope();
    map.load(data);
    perspective(false);
    apply({plan,key:'custom',name:'Custom plan'});
    setStage(1);
    note('Editing the whole scene. Selected light changes are retained.');
  };
  $('selection').insertAdjacentHTML('beforebegin',`<section id="scopePanel">
    <div id="scopeCount"></div><div id="scopeAdjust"></div>
    <div id="scopeStats"><table>
      <caption id="scopeCaption"></caption>
      <thead><tr><th>Area</th><th>Windows</th><th>Mean lx</th><th>&gt;25 lx</th><th>Changed</th></tr></thead>
      <tbody id="scopeResults"></tbody>
    </table>
    <p>Changes are relative to baseline within this scene. No estimates beyond its boundary.</p>
    <strong id="scopeTotal"></strong></div>
  </section>`);
}
async function loadArea(area,copy){
  const token=++request;
  stop();
  if(data){
    saveSelection();
    drafts.set(data.scope?.storageKey??data.area,{...snapshot(),undo,period});
  }
  $('tip').hidden=true;
  $('midnight').disabled=true;
  $('loading').hidden=false;$('loading').textContent='Building the night map…';
  document.querySelectorAll('.panel,.timebar,.mapTop>div:not(.site),.cam,.mapFoot,#windowTools').forEach(el=>el.inert=true);
  try{
    const file=async (suffix,binary=false)=>{
      const r=await unpack('./data/'+area+suffix);
      if(!r.ok)throw new Error('Missing dataset '+suffix);
      if(!binary)return r.json();
      const buffer=await r.arrayBuffer();
      return suffix==='-context.bin'?new Int16Array(buffer):new Float32Array(buffer);
    };
    const ground=new Image();
    ground.src='./data/'+area+'-ground.png';
    const bbox=area===query.get('area')&&boundsFrom(query);
    const [meta,buildings,windowLinks,routeLinks,res,context,inferred,,scope]=await Promise.all([
      file('.json'),file('-buildings.bin',true),file('-windows.bin',true),file('-routes.bin',true),
      file('-res.json'),file('-context.bin',true),file('-inferred.json'),ground.decode(),
      bbox?readSelection(area,bbox):null
    ]);
    if(token!==request)return;
    data={...meta,buildings,windowLinks,routeLinks,res,context,inferred,ground,scope,homeIds:res.flatMap((tag,i)=>isHome(tag)?[i]:[])};
    if(scope)prepareSelection(data);
    setupScope();
    data.activityLength=[0,1,2,3].map(t=>data.segments.reduce((sum,s)=>
      t===3||s[t+4]>0?sum+Math.hypot(s[2]-s[0],s[3]-s[1]):sum,0));
    if(!map)map=city($('scene'),select,inspect);
    map.load(data);
    $('flat').classList.remove('on');$('three').classList.add('on');
    let draft=copy??drafts.get(scope?.storageKey??area);
    if(scope&&!draft){
      try{
        const saved=JSON.parse(sessionStorage.getItem(scope.storageKey));
        if(validPlan(data,saved?.plan)&&compatibleSelection(data,saved.plan)&&[0,1,2].includes(saved.period))draft=saved;
      }catch{}
    }
    undo=draft?.undo??[];
    layer=layer==='homes'||(query.has('windows')&&token===1)?'homes':'night';period=0;
    if(scope){
      period=draft?.period??0;
      filter='all';
      layer='homes';
      apply(draft??{plan:baseline(area),name:'Baseline',key:'base'});
      perspective(true);
    }else apply(draft??{plan:scenario(data,baseline(area),'balance'),name:'Balanced',key:'balance'});
    showClock(0);setStage(scope?1:0);$('loading').hidden=true;
  }catch(error){
    console.error(error);
    if(token===request){
      $('loading').textContent='Could not load this view. '+error.message;
      if(query.has('bbox')){
        const back=document.createElement('a');
        back.href='./atlas.html?bbox='+encodeURIComponent(query.get('bbox'));
        back.textContent='← Back to atlas';
        $('loading').append(back);
      }
    }
  }finally{
    if(token===request&&$('loading').hidden)document.querySelectorAll('.panel,.timebar,.mapTop>div:not(.site),.cam,.mapFoot,#windowTools').forEach(el=>el.inert=false);
  }
}
$('area').onchange=e=>areaChoice(e.target.value);
const areaMenu=document.querySelector('.areaHead');
areaMenu.onclick=()=>areaMenu.setAttribute('aria-expanded',String(areaMenu.getAttribute('aria-expanded')!=='true'));
for(const btn of document.querySelectorAll('[data-area]'))btn.onclick=()=>{
  areaChoice(btn.dataset.area);areaMenu.setAttribute('aria-expanded','false');
};
$('cover').addEventListener('click',e=>{
  if(!e.target.closest('#districtMap'))areaMenu.setAttribute('aria-expanded','false');
});
for(const btn of document.querySelectorAll('[data-step]'))btn.onclick=()=>setStage(Number(btn.dataset.step));
$('next').onclick=()=>setStage(Math.min(stage+1,2));
$('quickStats').onclick=e=>{
  const btn=e.target.closest('[data-inspect]');
  if(!btn)return;
  if(btn.dataset.inspect==='homes')filter='homes';
  switchLayer(btn.dataset.inspect);
  if(innerWidth<=900)window.scrollTo({top:0,behavior:'smooth'});
};
$('glass').oninput=e=>{
  transparency[glassMode()]=Number(e.target.value);
  $('glassValue').value=e.target.value+'%';
  map.glass(Number(e.target.value)/100);
};
$('xray').onclick=()=>{xray=!xray;render()};
for(const button of document.querySelectorAll('[data-filter]'))button.onclick=()=>{
  filter=button.dataset.filter;selected=null;render();
};
$('about').onclick=()=>modal('Hong Kong after dark',
  '<h3>Which lights should stay on after midnight?</h3><p>A restaurant serves its last customers. Across the street, someone draws the curtains against a bright screen. Could the restaurant stay lit while less light reaches the homes opposite?</p>'+
  '<h3>Try one change</h3><p>Choose a study area on the cover and switch off its video screens from 00:00 to 06:00. Other lights stay at baseline. Choose Find affected homes to inspect a window, then Trace video screen to see its strongest linked screen. Change the output and watch the window reading. Compare route lighting, commercial light output and estimated energy use under Impact.</p>'+
  '<h3>Follow the light across a boundary</h3><p>The <a href="./atlas.html">Hong Kong atlas</a> maps 1,406,413 window readings and 226,567 sources across 18 districts. Draw a box in one of four 460 × 460 m study areas. Change lights inside it and check which windows outside it are affected.</p>'+
  '<h3>What the model can tell us</h3><p>The cover is an imagined Hong Kong street illustrated with AI. The simulation uses the study area you select. The Nighttime Digital Twin estimates illuminance at exterior windows and along routes. It cannot tell us how well someone sleeps, whether a route is safe or how sales change. See Methods for the assumptions.</p><p><a href="./terms.html" target="_blank" rel="noopener">NTL data permissions and credits</a></p>');
$('backHome').onclick=intro;
$('start').onclick=()=>enter(false);
$('midnight').onclick=()=>{
  const p=reference();
  p.levels[2][3]=0;
  remember();
  period=2;layer='homes';filter='all';
  if($('flat').classList.contains('on'))perspective(false);
  apply({plan:p,key:'midnight',name:'Midnight switch-off'});
  showClock(0);
  enter(false);setStage(2);
};
$('explore').onclick=()=>enter(true);
$('expand').onclick=()=>explore(true);
$('design').onclick=()=>explore(false);
$('board').onclick=planFiles;
$('publish').onclick=planFiles;
$('details').onclick=$('compare').onclick=()=>showCompare();
$('method').onclick=method;$('settings').onclick=settings;$('close').onclick=()=>$('modal').close();
$('reset').onclick=()=>choose('base');
$('localEdits').onclick=edits;
$('undo').onclick=()=>{if(undo.length)apply(undo.pop())};
$('in').onclick=()=>map.zoom(1.28);$('out').onclick=()=>map.zoom(1/1.28);
$('home').onclick=()=>perspective($('flat').classList.contains('on'));
$('flat').onclick=()=>perspective(true);$('three').onclick=()=>perspective(false);
$('play').onclick=togglePlay;
$('add').onclick=()=>{
  if($('work').classList.contains('exploring'))explore(false);
  setStage(1);
  add=!add;selected=null;view='proposal';
  if(add){layer='routes';perspective(true);note('Tap a blue site to switch a light on or off for this period.')}
  render();
};
for(const btn of document.querySelectorAll('[data-layer]'))btn.onclick=()=>switchLayer(btn.dataset.layer);
for(const btn of document.querySelectorAll('[data-time]'))btn.onclick=()=>{stop();setTime(Number(btn.dataset.time))};
for(const btn of document.querySelectorAll('[data-view]'))btn.onclick=()=>{view=btn.dataset.view;add=false;render()};

document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&$('work').inert)areaMenu.setAttribute('aria-expanded','false');
  if(e.key==='Escape'&&data&&!$('work').inert&&!document.querySelector('dialog[open]')){
    if($('work').classList.contains('exploring'))explore(false);
    else{add=false;selected=null;render()}
  }
});
const query=new URLSearchParams(location.search);
window.addEventListener('pagehide',saveSelection);
if(query.has('studio')||query.has('windows'))enter(false);
areaChoice([...$('area').options].some(o=>o.value===query.get('area'))?query.get('area'):$('area').value);
