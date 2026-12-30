import { unpack } from './packed.js';
import {readWindows,readSources} from './atlas-query.js';

export const land=[113.8,22.13,114.5,22.58];
export const names={tst:'Tsim Sha Tsui',jordan:'Jordan',wanchai:'Wan Chai',cwb:'Causeway Bay'};
export const kinds=['Streetlights','Externally lit signs','Self-luminous signs','Video screens','Storefronts','Unclassified signs'];
export const colours=['#5b9cf0','#eda54c','#f07050','#ad85dd','#2fac95','#919aaa'];
const luxStops=['#17283d','#245675','#168ba0','#35aa91','#c4ce89','#f0d58b','#efac79','#f5dfbd'];
const rgb=luxStops.map(s=>s.slice(1).match(/../g).map(n=>parseInt(n,16)));
const ramp=Array.from({length:256},(_,i)=>{
  const pos=i*7/255,a=Math.min(6,Math.floor(pos));
  return 'rgb('+rgb[a].map((v,k)=>Math.round(v+(rgb[a+1][k]-v)*(pos-a))).join(',')+')';
});
const luxColour=x=>ramp[Math.min(255,Math.round(Math.log1p(Math.max(0,x))/Math.log(26)*255))];
const labels=[
  ['HONG KONG ISLAND',114.173,22.249],['LANTAU ISLAND',113.945,22.254],['NEW TERRITORIES',114.11,22.431],['KOWLOON',114.175,22.325],
  ['Sha Tin',114.196,22.382],['Yuen Long',114.025,22.448],['Tuen Mun',113.973,22.39],['Sai Kung',114.272,22.381],
  ['North',114.149,22.51],['Tai Po',114.168,22.451],['Tsuen Wan',114.11,22.374],['Kwai Tsing',114.105,22.345],
  ['Sham Shui Po',114.16,22.333],['Kowloon City',114.192,22.325],['Wong Tai Sin',114.199,22.345],
  ['Kwun Tong',114.227,22.311],['Yau Tsim Mong',114.167,22.315],['Central & Western',114.145,22.28],
  ['Eastern',114.221,22.281],['Southern',114.186,22.232],['Wan Chai',114.173,22.277],['Islands',113.98,22.228],
  ['Victoria Harbour',114.174,22.288],['Chek Lap Kok',113.924,22.308],['Mong Kok',114.1695,22.3193],
  ['Tung Chung',113.942,22.29],['Aberdeen',114.154,22.247],['Sheung Shui',114.126,22.502]
];
export const inside=([w,s,e,n],x,y)=>x>=w&&x<=e&&y>=s&&y<=n;
export const intersects=([w,s,e,n],[l,b,r,t])=>e>=l&&w<=r&&n>=b&&s<=t;
export function extent(points){
  const x=points.map(p=>p[0]),y=points.map(p=>p[1]);
  return [Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)];
}
export async function getJSON(path,signal){
  const response=await unpack('./atlas/'+path,signal);
  if(!response.ok)throw Error('Missing map data: '+path);
  return response.json();
}
const $=id=>document.getElementById(id);
const dx=103020,dy=110730;
function path(lines){
  const p=new Path2D();
  for(const v of lines){
    p.moveTo(v[0],v[1]);
    for(let i=2;i<v.length;i+=2)p.lineTo(v[i],v[i+1]);
  }
  return p;
}

export function atlasMap(scenes,base,callbacks){
  const canvas=$('canvas'),ctx=canvas.getContext('2d',{alpha:false}),host=$('map');
  const coast=path(base.islands.flat()),borders=path(base.borders),roads=path(base.roads);
  const paths=new Map(),tiles=new Set(base.tiles);
  const outlines=Object.entries(scenes).map(([id,s])=>[id,path([s.outline.flat()]),extent(s.outline)]);
  const enabled=Object.fromEntries([...document.querySelectorAll('[data-layer]')].map(el=>[el.dataset.layer,true]));
  const night=new Image(),overviewLights=document.createElement('canvas');
  night.onload=()=>{
    // Enhance the small overview once. At street scale retain the original raster.
    overviewLights.width=Math.ceil(night.naturalWidth/4);
    overviewLights.height=Math.ceil(night.naturalHeight/4);
    const c=overviewLights.getContext('2d');
    c.filter='brightness(220%) saturate(150%)';
    c.drawImage(night,0,0,overviewLights.width,overviewLights.height);
    redraw();
  };
  night.onerror=()=>callbacks.note('The nightlight raster could not be loaded.');
  night.src='./atlas/ntl10m/hong_kong_ntl_10m_hk_masked.png';
  let w=0,h=0,dpr=1, cx,cy,m,overview, frame,mode=false,box,drag,pinch;
  let current=[],lights=[],shown=[],labelsOnMap=[],overlay,hover=[],preview,refresh,request;
  const pointers=new Map();
  const position=([x,y])=>[(x-cx)*dx/m+w/2,(cy-y)*dy/m+h/2];
  const at=([x,y])=>[(x-w/2)*m/dx+cx,cy-(y-h/2)*m/dy];
  const viewport=(extra=0)=>[...at([-extra,h+extra]),...at([w+extra,-extra])];
  const rect=(a,b)=>extent([at(a),at(b)]);
  const center=area=>[(area[0]+area[2])/2,(area[1]+area[3])/2];
  const point=e=>{const r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]};
  function resize(){
    const first=!w,wasFull=m===overview;
    w=host.clientWidth;h=host.clientHeight;dpr=Math.min(2,window.devicePixelRatio||1);
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    overview=Math.max(69200/w,51000/h);
    if(first||wasFull)fit();else changed();
  }
  function fit(bounds){
    if(bounds){
      [cx,cy]=center(bounds);
      m=Math.min(overview,Math.max(.23,(bounds[2]-bounds[0])*dx/(w*.70),(bounds[3]-bounds[1])*dy/(h*.63)));
    }else{cx=114.138;cy=22.36;m=overview}
    changed();
  }
  function zoom(factor,p=[w/2,h/2],anchor=at(p)){
    m=Math.max(.12,Math.min(overview,m*factor));
    cx=anchor[0]-(p[0]-w/2)*m/dx;
    cy=anchor[1]+(p[1]-h/2)*m/dy;
    if(m===overview)fit();else changed();
  }
  function changed(){
    cx=Math.max(land[0],Math.min(land[2],cx));cy=Math.max(land[1],Math.min(land[3],cy));
    $('tooltip').hidden=true;
    clearTimeout(refresh);request?.abort();
    redraw();
    refresh=setTimeout(detail,140);
  }
  function redraw(){if(!frame)frame=requestAnimationFrame(draw)}
  async function detail(){
    request=new AbortController();
    const {signal}=request,view=viewport(40);
    if(m>8){shown=[];current=[];lights=[];redraw();return}
    const keys=[];
    for(let x=Math.floor(view[0]*50)-1;x<=Math.floor(view[2]*50)+1;x++)
      for(let y=Math.floor(view[1]*50)-1;y<=Math.floor(view[3]*50)+1;y++){
        const key=x+'_'+y;
        if(tiles.has(key))keys.push(key);
      }
    try{
      const map=Promise.all(keys.map(async key=>{
        if(!paths.has(key)){
          const [buildings,links,green]=await getJSON('map/'+key+'.json',signal);
          if(signal.aborted)return;
          const street=[0,1,2].map(kind=>path(links.filter(r=>r[0]===kind).map(r=>r[2])));
          const names=links.filter(([type,name,coords])=>type&&name&&coords.length>=4);
          paths.set(key,{street,names,blocks:path(buildings.flat()),parks:path(green.flat())});
        }
        return paths.get(key);
      }));
      const points=m<2.6;
      const [background,win,src]=await Promise.all([map,points&&enabled.windows?readWindows(view,signal):[],
        points&&(enabled.lamps||enabled.signs||enabled.shops)?readSources(view,signal):[]]);
      if(signal.aborted)return;
      shown=background;current=win;lights=src;
      for(const k of paths.keys())if(paths.size>48&&!keys.includes(k))paths.delete(k);
      redraw();
    }catch(e){if(!signal.aborted)callbacks.note('Some map detail is unavailable. Pan or zoom to retry.')}
  }
  function words(text,x,y,size,colour,weight=560){
    ctx.font=weight+' '+size+'px Inter, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    const width=ctx.measureText(text).width;
    if(x<width/2+5||x>w-width/2-5||y<12||y>h-13||labelsOnMap.some(([a,b,l])=>Math.abs(a-x)<(width+l)/2+10&&Math.abs(b-y)<size+9))return;
    labelsOnMap.push([x,y,width]);
    ctx.lineJoin='round';ctx.lineWidth=3.5;ctx.strokeStyle='#04101cbb';ctx.strokeText(text,x,y);
    ctx.fillStyle=colour;ctx.fillText(text,x,y);
  }
  function stroke(p,colour,width){ctx.lineWidth=width*m/dx;ctx.strokeStyle=colour;ctx.stroke(p)}
  function draw(){
    frame=0;labelsOnMap=[];hover=[];
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.fillStyle='#081827';ctx.fillRect(0,0,w,h);
    ctx.save();ctx.translate(w/2,h/2);ctx.scale(dx/m,-dy/m);ctx.translate(-cx,-cy);
    ctx.fillStyle='#172c3d';ctx.fill(coast,'evenodd');stroke(coast,'#516379',.7);
    if(m<=8&&shown.length){
      for(const tile of shown){
        ctx.fillStyle='#15373a';ctx.fill(tile.parks,'evenodd');
        if(enabled.footprints){ctx.fillStyle='#304458';ctx.fill(tile.blocks,'evenodd');stroke(tile.blocks,'#4e6172',.5)}
        tile.street.forEach((p,i)=>stroke(p,['#263e51','#385169','#4e6376'][i],Math.max(.8,[1.6,4.5,7.5][i]/m)));
      }
    }else stroke(roads,'#6e7a8e66',m>30?.55:1.2);
    if(enabled.districts)stroke(borders,'#99b6cb79',.85);
    ctx.restore();
    if(enabled.night&&night.naturalWidth){
      const [l,t]=position([land[0],land[3]]),[r,b]=position([land[2],land[1]]);
      ctx.globalCompositeOperation=m>8?'lighter':'screen';
      ctx.globalAlpha=Number($('alpha').value)/100;
      const image=m>8?overviewLights:night;
      ctx.drawImage(image,l,t,r-l,b-t);
      if(m>8)ctx.drawImage(image,l,t,r-l,b-t);
      ctx.globalCompositeOperation='source-over';ctx.globalAlpha=1;
    }
    const visible=viewport();
    if(enabled.areas){
      ctx.save();ctx.translate(w/2,h/2);ctx.scale(dx/m,-dy/m);ctx.translate(-cx,-cy);
      for(const [,p] of outlines){ctx.fillStyle='#fc713714';ctx.fill(p);stroke(p,'#ff8a52',1.6)}
      ctx.restore();
    }
    const radius=m<.65?3:m<1.6?2.1:1.4;
    if(m<2.6)for(const r of lights){
      if(!enabled[r[0]===0?'lamps':r[0]===4?'shops':'signs']||!inside(visible,r[1],r[2]))continue;
      const [x,y]=position([r[1],r[2]]),size=radius*1.5;
      ctx.fillStyle=colours[r[0]];ctx.fillRect(x-size/2,y-size/2,size,size);
      hover.push([x,y,kinds[r[0]],r[1].toFixed(6)+', '+r[2].toFixed(6)]);
    }
    if(overlay||m<2.6&&enabled.windows){
      const points=overlay?.windows??current,rad=overlay?Math.max(2.4,radius):radius;
      for(const r of points){
        const [lon,lat]=overlay?r:[r[1],r[2]];
        if(!inside(visible,lon,lat))continue;
        const [x,y]=position([lon,lat]);
        const v=overlay?r[3]-r[2]:r[7];
        if(overlay&&Math.abs(v)<1e-9)continue;
        ctx.fillStyle=overlay?(v<0?'#40d5e4':'#ff8259'):luxColour(v);
        ctx.fillRect(x-rad,y-rad,rad*2,rad*2);
        hover.push([x,y,(v>0&&overlay?'+':'')+v.toFixed(3)+' lx',overlay?r[2].toFixed(2)+' → '+r[3].toFixed(2)+' lx':r[0]]);
      }
    }
    if(enabled.areas&&m<25)for(const [id,,bounds] of outlines){
      const [x,y]=position(center(bounds));
      words(names[id],x,y,12,'#ffdebe',680);
    }
    if(enabled.labels){
      for(const [i,[name,lon,lat]] of labels.entries()){
        const major=i<4;
        if((major&&m<15)||(!major&&m>125&&i>9))continue;
        const [x,y]=position([lon,lat]);
        if(y<72&&x<422||y>h-123&&x<235)continue;
        words(name,x,y,major?12:11.5,major?'#fff':'#e1e8ee',major?720:510);
      }
      if(m<=3){
        const seen=new Set();
        for(const tile of shown)for(const [type,name,c] of tile.names){
          if(seen.has(name)||c.length<4||m>1.6&&type<2)continue;
          const a=position([c[0],c[1]]),b=position(c.slice(-2));
          if(Math.hypot(a[0]-b[0],a[1]-b[1])<63)continue;
          const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;
          if(x<10||x>w-10||y<70||y>h-45)continue;
          seen.add(name);words(name,x,y,10.8,'#eff5fb');
        }
      }
    }
    const selected=preview||box;
    if(selected){
      const [l,b]=position(selected),[r,t]=position(selected.slice(2));
      ctx.fillStyle='#34dcec10';ctx.strokeStyle='#75f1f6';ctx.lineWidth=1.8;
      ctx.fillRect(l,t,r-l,b-t);ctx.strokeRect(l,t,r-l,b-t);
      for(const x of [l,r])for(const y of [b,t]){ctx.fillStyle='#e3ffff';ctx.fillRect(x-2.5,y-2.5,5,5)}
    }
    const dist=[1,2,5,10,20,50,100,200,500,1000,2000,5000,10000,20000,50000].filter(d=>d<105*m).pop()||1;
    $('scale').style.width=dist/m+'px';$('scale').dataset.text=dist>=1000?dist/1000+' km':dist+' m';
    const lux=m<2.6&&enabled.windows;
    $('legend').hidden=!overlay&&!lux&&!enabled.night;
    $('keyText').textContent=overlay?'Window change · lx':lux?'Window illuminance · lx':'Satellite nightlight';
    $('gradient').style.background=overlay?'linear-gradient(90deg,#40d5e4 50%,#ff8259 50%)':lux?'linear-gradient(90deg,'+luxStops.join(',')+')':'';
    $('ticks').innerHTML=overlay?'<span>Lower</span><span>Higher</span>':lux?'<span>0</span><span>2</span><span>8</span><span>25+</span>':'<span>Dimmer</span><span>Brighter</span>';
  }
  function select(on){
    mode=on;preview=null;drag=null;
    $('tooltip').hidden=true;
    for(const btn of [$('draw'),$('move')]){
      const active=on===(btn.id==='draw');btn.classList.toggle('active',active);btn.setAttribute('aria-pressed',String(active));
    }
    canvas.className=mode?'selecting':'';
    $('layers').hidden=true;$('toggle').setAttribute('aria-expanded','false');
    callbacks.note(on?'Drag a box on the map. Press Esc to cancel.':'',on);
    redraw();
  }
  $('home').onclick=()=>fit();
  $('plus').onclick=()=>zoom(.55);
  $('minus').onclick=()=>zoom(1/.55);
  $('move').onclick=()=>select(false);
  $('draw').onclick=()=>select(!mode);
  $('toggle').onclick=()=>{
    const open=$('layers').hidden;
    if(mode)select(false);
    $('layers').hidden=!open;$('toggle').setAttribute('aria-expanded',String(open));
  };
  $('alpha').oninput=()=>{$('percent').value=$('alpha').value+'%';redraw()};
  for(const el of document.querySelectorAll('[data-layer]'))el.onchange=()=>{enabled[el.dataset.layer]=el.checked;changed()};
  canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(Math.max(-.5,Math.min(.5,e.deltaY*.002))),point(e))};
  const pinchState=()=>{
    const [a,b]=pointers.values();
    return {mid:[(a[0]+b[0])/2,(a[1]+b[1])/2],distance:Math.max(1,Math.hypot(a[1]-b[1],a[0]-b[0]))};
  };
  canvas.onpointerdown=e=>{
    if(e.button!==0)return;
    $('layers').hidden=true;$('toggle').setAttribute('aria-expanded','false');$('tooltip').hidden=true;
    canvas.setPointerCapture(e.pointerId);
    const p=point(e);pointers.set(e.pointerId,p);
    if(pointers.size>1){
      drag=null;preview=null;
      const {mid,distance}=pinchState();pinch={m,distance,anchor:at(mid)};redraw();return;
    }
    drag={start:p,cx,cy,box:mode||e.shiftKey};
  };
  function inspect(p){
    let closest=null,best=64;
    for(const row of hover){const d=(p[0]-row[0])**2+(p[1]-row[1])**2;if(d<=best){best=d;closest=row}}
    const tip=$('tooltip');tip.hidden=!closest;
    canvas.classList.toggle('point',!!closest);
    if(!closest)return;
    tip.innerHTML='<strong></strong><span></span>';
    tip.firstChild.textContent=closest[2];tip.lastChild.textContent=closest[3];
    tip.style.left=Math.max(4,Math.min(w-tip.offsetWidth-8,p[0]+14))+'px';
    tip.style.top=Math.max(4,Math.min(h-tip.offsetHeight-10,p[1]+14))+'px';
  }
  canvas.onpointermove=e=>{
    const p=point(e);
    if(pointers.has(e.pointerId))pointers.set(e.pointerId,p);
    if(pinch&&pointers.size===2){const {mid,distance}=pinchState();zoom(pinch.m*pinch.distance/distance/m,mid,pinch.anchor);return}
    if(!drag){if(!mode)inspect(p);return}
    if(drag.box){preview=rect(drag.start,p);redraw();return}
    cx=drag.cx+(drag.start[0]-p[0])*m/dx;cy=drag.cy+(p[1]-drag.start[1])*m/dy;
    changed();
  };
  canvas.onpointerleave=()=>{$('tooltip').hidden=true};
  canvas.onpointerup=e=>{
    pointers.delete(e.pointerId);pinch=null;
    if(!drag)return;
    const p=point(e),{start,box:drawBox}=drag;
    drag=null;preview=null;
    if(drawBox){select(false);callbacks.select(rect(start,p));return}
    if(Math.hypot(start[0]-p[0],start[1]-p[1])<5)inspect(p);
  };
  canvas.onpointercancel=()=>{pointers.clear();pinch=null;select(false)};
  document.addEventListener('keydown',e=>{if(e.key==='Escape')select(false)});
  canvas.onkeydown=e=>{
    if(e.key==='+'||e.key==='=')zoom(.55);
    if(e.key==='-')zoom(1/.55);
    if(e.key.startsWith('Arrow')){
      e.preventDefault();
      cx+=({ArrowLeft:-1,ArrowRight:1}[e.key]||0)*m*w*.2/dx;
      cy+=({ArrowUp:1,ArrowDown:-1}[e.key]||0)*m*h*.2/dy;changed();
    }
  };
  resize();
  new ResizeObserver(resize).observe(host);
  return {
    fit,select,mark(bounds){box=bounds;redraw()},
    impact(data){overlay=data;redraw()},
    state(){return {cx,cy,m,enabled,alpha:$('alpha').value}},
    restore(state){
      if(!state?.m||![state.cx,state.cy,state.m].every(Number.isFinite))return;
      cx=state.cx;cy=state.cy;m=Math.min(overview,Math.max(.12,state.m));
      $('alpha').value=state.alpha;$('percent').value=state.alpha+'%';
      for(const el of document.querySelectorAll('[data-layer]'))el.checked=enabled[el.dataset.layer]=state.enabled[el.dataset.layer];
      changed();
    }
  };
}
