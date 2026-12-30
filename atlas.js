import {atlasMap,land,names,kinds,colours,inside,extent,intersects,getJSON} from './atlas-map.js';
import {queryBounds,windowBatches,readSources} from './atlas-query.js';

const $=id=>document.getElementById(id);
const icons={
 arrow:'M4 12h16m-6-6 6 6-6 6',
 move:'M3 12h18M12 3v18M6 9l-3 3 3 3m12 0 3-3-3-3M9 6l3-3 3 3m0 12-3 3-3-3',
 select:'M8 3H3v5m0 8v5h5m8 0h5v-5m0-8V3h-5M11 3h2M3 11v2m8 8h2m8-10v2',
 layers:'M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
 close:'M5 5l14 14m0-14L5 19',home:'M3 10l9-8 9 8v11h-6v-8H9v8H3Z',
 plus:'M12 4v16M4 12h16',minus:'M4 12h16',fit:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
 download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5'
};
const icon=name=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+icons[name]+'"/></svg>';
document.querySelectorAll('[data-icon]').forEach(i=>i.innerHTML=icon(i.dataset.icon));
const num=n=>n.toLocaleString('en-GB');
const sum=counts=>counts.reduce((a,b)=>a+b,0);
const sample={tst:[114.171,22.296,114.174,22.300],jordan:[114.169,22.3035,114.172,22.3065],
 wanchai:[114.1715,22.2753,114.1745,22.2783],cwb:[114.1825,22.2785,114.1855,22.2815]};
let map,scenes,selection,summary,request,exporting,timer;
function note(text,stay=false){
  clearTimeout(timer);$('tip').textContent=text;$('tip').hidden=!text;
  if(!stay)timer=setTimeout(()=>$('tip').hidden=true,4100);
}
function getStored(key){
  try{return JSON.parse(sessionStorage.getItem(key))}catch{return null}
}
function memory(){
  try{sessionStorage.setItem('ndt.atlas.view',JSON.stringify({bbox:selection,state:map.state()}))}catch{}
}
function requestedBox(){
  const raw=new URLSearchParams(location.search).get('bbox')?.split(',');
  if(!raw)return null;
  const b=raw.map(Number);
  if(b.length===4&&raw.every(v=>v.trim())&&b.every(Number.isFinite)&&b[0]>=-180&&b[2]<=180&&b[1]>=-90&&b[3]<=90&&b[0]<b[2]&&b[1]<b[3]&&intersects(land,b))return b;
  note('Invalid area. Showing Hong Kong.');return null;
}
function overlaps(bounds,outline){
  if(!intersects(bounds,extent(outline)))return false;
  const [w,s,e,n]=bounds,vertices=[[w,s],[w,n],[e,n],[e,s]];
  // The scene polygon is counterclockwise. Reject disjoint corner slivers.
  return outline.slice(0,4).every(([x,y],i)=>{
    const [a,b]=outline[i+1];
    return vertices.some(([u,v])=>(a-x)*(v-y)>(b-y)*(u-x));
  });
}
function containsBox(bounds,outline){
  const [w,s,e,n]=bounds;
  return outline.slice(0,4).every(([x,y],i)=>{
    const [a,b]=outline[i+1];
    return [[w,s],[w,n],[e,n],[e,s]].every(([u,v])=>(a-x)*(v-y)>=(b-y)*(u-x));
  });
}
function actions(box){
  const group=$('sites'),title=$('choices').querySelector('h2'),text=$('choices').querySelector('p');
  group.replaceChildren();
  const areas=Object.keys(names).filter(id=>box&&overlaps(box,scenes[id].outline));
  const studio=$('studio'),single=areas.length===1;
  const link=id=>'./?studio&area='+id+'&bbox='+box.join(',');
  studio.href=single?link(areas[0]):areas.length?'#choices':'./?studio';
  studio.innerHTML=(single?'Open selection':areas.length?'Choose area':'3D simulation')+icon('arrow');
  studio.title=single?'Simulate the overlap with '+names[areas[0]]:areas.length?'Choose one of the overlapping study areas':'Explore the four study areas in 3D';
  const full=areas.length===1&&containsBox(box,scenes[areas[0]].outline);
  title.textContent=!box?'From the city to the street':full?'Simulate this selection':areas.length?'Partial simulation coverage':'Baseline only';
  text.textContent=!box?'Choose a neighbourhood to test a lighting change, or draw a box to inspect local readings.':full?
    'Adjust lights in the box. Which windows beyond it also change?':areas.length?
    'The box extends beyond the model. Choose an overlap to adjust only that part.':
    'This area has no local lighting model. Explore a prepared area to test a change.';
  if(areas.length){
    for(const id of areas){
      const a=document.createElement('a');
      const w=scenes[id].windows.filter(([x,y])=>inside(box,x,y)).length;
      a.href=link(id);
      a.innerHTML=(full?'Simulate selection':names[id]+' · '+num(w)+' windows')+icon('arrow');
      a.title=names[id]+' · '+num(w)+' modelled windows inside the selection';
      group.append(a);
    }
  }else{
    for(const [id,name] of Object.entries(names)){
      const button=document.createElement('button');button.dataset.area=id;
      button.innerHTML=name+icon('fit');button.onclick=()=>load(sample[id],true);
      group.append(button);
    }
  }
}
function showImpact(){
  const data=getStored('ndt.atlas.impact');
  const section=$('changes');
  map.impact(null);section.hidden=true;section.replaceChildren();
  if(!selection||!data||data.bbox?.join(',')!==selection.join(',')||!scenes[data.area])return;
  const changed=data.windows.filter(r=>Math.abs(r[3]-r[2])>1e-9);
  if(!changed.length)return;
  const within=changed.filter(([x,y])=>inside(selection,x,y)).length;
  const slot=['18–22','22–00','00–06'][data.period];
  section.hidden=false;
  section.innerHTML='<h2>Last proposal · '+slot+'</h2><p>'+names[data.area]+': '+num(within)+' windows changed inside the box and '+num(changed.length-within)+' outside it, within this scene. Statistics above stay at baseline.</p><button type="button">Show original readings</button>';
  map.impact(data);
  const b=section.querySelector('button');let on=true;
  b.onclick=()=>{on=!on;map.impact(on?data:null);b.textContent=on?'Show original readings':'Show window changes'};
  if(data.windows[0]?.[4]){
    const csv=document.createElement('button');
    csv.textContent='Export inside & outside windows';
    csv.onclick=()=>{
      const rows=data.windows.map(([x,y,a,b,id])=>[id,x,y,inside(selection,x,y)?'inside':'outside',slot,a,b,b-a].join(','));
      saveCSV(['\ufeffwindow_id,longitude,latitude,selection,period_hkt,baseline_lx,proposal_lx,change_lx\r\n',rows.join('\r\n')],'NDT-'+data.area+'-impact.csv');
    };
    section.append(csv);
  }
}
function display(result){
  const {count,sum:total,over,counts,zero}=result,n=sum(counts);
  $('mean').innerHTML=count?(total/count).toFixed(2)+'<small> lx</small>':'—';
  $('over').innerHTML=count?(over/count*100).toFixed(1)+'<small>%</small>':'—';
  $('baseNote').textContent=count?num(count)+' windows · '+num(over)+' above 25 lx':'No model records in this area.';
  $('baseNote').title=num(zero)+' zero-lux readings included';
  $('total').textContent=num(n);$('bar').replaceChildren();$('rows').replaceChildren();
  counts.forEach((value,i)=>{
    if(i===5&&!value)return;
    const share=n?value/n*100:0;
    const bar=document.createElement('span');bar.style.background=colours[i];bar.style.width=share+'%';$('bar').append(bar);
    const row=document.createElement('div');
    row.innerHTML='<i style="background:'+colours[i]+'"></i><span>'+kinds[i]+'</span><strong>'+num(value)+'</strong><span>'+(n?share.toFixed(2)+'%':'—')+'</span>';
    $('rows').append(row);
  });
}
async function load(box,focus=false){
  request?.abort();exporting?.abort();map.select(false);map.mark(box);
  request=new AbortController();
  const {signal}=request;
  selection=box;summary=null;
  const query=box?'?bbox='+box.join(','):'';
  history.replaceState(null,'',location.pathname+query);
  $('reset').hidden=$('fit').hidden=!box;
  if(focus)map.fit(box);
  const matches=box?Object.keys(names).filter(k=>containsBox(box,scenes[k].outline)):[];
  $('location').textContent=box?names[matches[0]]||'Selected area':'Hong Kong';
  $('scope').textContent=box?'Area baseline':'Citywide baseline';
  $('caption').textContent=box?num(Math.round((box[2]-box[0])*111320*Math.cos((box[1]+box[3])*Math.PI/360)))+' × '+num(Math.round((box[3]-box[1])*110730))+' m · Modelled window illuminance':'18 districts · Modelled window illuminance';
  $('caption').title=box?box.join(', '):'';
  $('mean').textContent=$('over').textContent=$('total').textContent='–';
  $('bar').replaceChildren();$('rows').replaceChildren();
  $('baseNote').textContent='Reading the area…';$('baseNote').title='';
  $('csv').disabled=true;$('progress').hidden=true;
  $('results').scrollTop=0;
  actions(box);showImpact();
  try{
    const data=await queryBounds(box||land,signal);
    if(signal.aborted)return;
    summary=data;display(data);$('csv').disabled=false;
  }catch(e){
    if(signal.aborted)return;
    $('baseNote').textContent='Incomplete data. Check the atlas files and try again.';
    const retry=document.createElement('button');retry.textContent='Retry';retry.onclick=()=>load(box);
    $('baseNote').append(' ',retry);
  }
}
function select(box){
  const [w,s,e,n]=box;
  if(e-w<.00001||n-s<.00001){note('Drag a larger area to select.');return}
  if(!intersects(land,box)){note('Select an area within Hong Kong.');return}
  const area=(e-w)*(n-s)*111.32**2*Math.cos((n+s)*Math.PI/360);
  if(area>1){
    const dialog=$('large');
    $('warning').textContent='This box covers about '+area.toFixed(2)+' km². Statistics cover the whole box. Large exports can take longer.';
    dialog.returnValue='cancel';dialog.onclose=()=>dialog.returnValue==='ok'?load(box):map.select(true);
    dialog.showModal();
  }else load(box);
}
function saveCSV(parts,name){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(parts,{type:'text/csv;charset=utf-8;'}));
  link.download=name;
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
async function download(){
  if(exporting){exporting.abort();return}
  if(!summary)return;
  const task=exporting=new AbortController(),{signal}=task;
  const type=$('format').value,bounds=selection||land,data=summary;
  $('csv').textContent='Cancel';$('progress').hidden=false;$('progress').textContent='Preparing download…';
  const parts=['\ufeff'];
  try{
    if(type==='summary'){
      parts.push('west,south,east,north,windows,zero_lx,mean_lx,above_25_count,above_25_pct,sources,streetlights,external_signs,self_luminous_signs,video_screens,storefronts,unclassified_signs\r\n');
      parts.push([...bounds,data.count,data.zero,data.count?data.sum/data.count:'',data.over,data.count?data.over/data.count*100:'',sum(data.counts),...data.counts].join(',')+'\r\n');
    }else if(type==='windows'){
      parts.push('window_id,longitude,latitude,z_m,component_1_lx,component_2_lx,component_3_lx,total_lx\r\n');
      let total=0;
      for await(const rows of windowBatches(bounds,signal)){
        parts.push(rows.map(r=>r.join(',')).join('\r\n')+'\r\n');
        total+=rows.length;$('progress').textContent=num(total)+' of '+num(data.count)+' windows';
      }
      if(total!==data.count)throw Error('Missing records');
    }else{
      parts.push('type_code,source_type,longitude,latitude\r\n');
      const rows=await readSources(bounds,signal);
      if(rows.length!==sum(data.counts))throw Error('Missing records');
      parts.push(rows.map(([i,x,y])=>[i,kinds[i],x,y].join(',')).join('\r\n'));
    }
    if(signal.aborted)return;
    const name='NDT-'+(selection?'selection':'Hong-Kong')+'-'+type+'.csv';
    saveCSV(parts,name);
    $('progress').textContent='CSV ready · '+name;
  }catch(e){
    $('progress').textContent=signal.aborted?'Export cancelled.':'Export incomplete. Check the data and retry.';
  }finally{
    exporting=null;$('csv').innerHTML=icon('download')+'Export CSV';
  }
}
async function init(){
  try{
    const [models,base]=await Promise.all([getJSON('index/scenes.json'),getJSON('map/hong-kong.json')]);
    scenes=models;map=atlasMap(scenes,base,{note,select});
    const bbox=requestedBox(),previous=getStored('ndt.atlas.view');
    const restore=bbox&&previous?.bbox?.join(',')===bbox.join(',');
    if(restore)map.restore(previous.state);
    $('fit').onclick=()=>map.fit(selection);
    $('reset').onclick=()=>load(null);
    $('csv').onclick=download;
    window.addEventListener('pagehide',memory);
    window.addEventListener('pageshow',e=>{if(e.persisted)showImpact()});
    await load(bbox,!!bbox&&!restore);
  }catch(e){
    console.error(e);note('Atlas data unavailable. Check the extracted files and reload.',true);
    $('baseNote').textContent='The local atlas could not be opened.';$('csv').disabled=true;
  }
}
init();
