import * as T from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';

const point = (x, y, z) => new T.Vector3(x, z, -y);
const color = value => new T.Color(value);
const sourceColors = ['#ffdb8b','#ffad69','#ff9479','#c9a1ff','#5ae7d6','#d6ff78'];
function makeMaterial(options = {}) {
  return new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide, ...options });
}
function makeMesh(scene, coords, mat = makeMaterial()) {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(coords, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(coords.length), 3));
  const mesh = new T.Mesh(g, mat);
  scene.add(mesh);
  return mesh;
}
function paint(mesh, index, value, size = 6) {
  const colors = mesh.geometry.attributes.color;
  for (let i = index * size; i < (index + 1) * size; i++) colors.setXYZ(i, value.r, value.g, value.b);
}
function quad(coords, data, start, offset = 0) {
  for (const i of [0,1,2,0,2,3]) {
    const j = start + i*3;
    coords.push(data[j], data[j+2]+offset, -data[j+1]);
  }
}
function strip(coords, x, y, a, b, width, z) {
  const divisor = Math.max(.001, Math.hypot(b-y,a-x));
  const dx = (y-b)*width/2/divisor, dy = (a-x)*width/2/divisor;
  quad(coords, [x-dx,y-dy,z,x+dx,y+dy,z,a+dx,b+dy,z,a-dx,b-dy,z], 0);
}
// An orthographic height buffer provides local roof edges and sky occlusion.
// Render it once per district. It has no role in the exposure calculation.
function shadeBuildings(scene, raw, renderer, wash, motion) {
  const coords = raw.slice();
  for (let i = 0; i < coords.length; i += 3) {
    coords[i+1] = raw[i+2]; coords[i+2] = -raw[i+1];
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(coords,3));
  g.computeVertexNormals();
  const mat = new T.MeshBasicMaterial({side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
  const mesh = new T.Mesh(g,mat);
  scene.add(mesh);
  const atlas = new T.WebGLRenderTarget(1536,1536);
  atlas.depthTexture = new T.DepthTexture(1536,1536);
  const overhead = new T.OrthographicCamera(-450,450,450,-450,1,461);
  overhead.position.set(0,420,0);
  overhead.up.set(0,0,-1);
  overhead.lookAt(0,0,0);
  renderer.setRenderTarget(atlas);
  renderer.render(scene,overhead);
  renderer.setRenderTarget(null);
  mat.addEventListener('dispose',()=>atlas.dispose());
  mat.onBeforeCompile = shader => {
    shader.uniforms.moving = motion;
    shader.uniforms.heights = {value:atlas.depthTexture};
    wash.bind(shader);
    const varyings = 'varying vec3 worldPos, facadeNormal;\n';
    shader.vertexShader = varyings + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nworldPos=position; facadeNormal=normal;');
    shader.fragmentShader = varyings + `
      uniform sampler2D heights;
      uniform bool moving;
      float altitude(vec2 p) {
        return 419. - 460. * texture2D(heights, p/900. + .5).r;
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      vec3 n = normalize(facadeNormal) * (gl_FrontFacing ? 1. : -1.);
      float roof = smoothstep(.62,.96,abs(n.y));
      float h = max(0.,worldPos.y);
      vec2 p = vec2(worldPos.x,-worldPos.z);
      vec2 surface = p + vec2(n.x,-n.z) * .75;
      float shade = 0., rim = 0.;
      if (!moving) for (int i=0; i<6; i++) {
        float a = float(i)*1.047198 + .28;
        vec2 dir = vec2(cos(a),sin(a));
        float closeHeight = altitude(surface + dir*.96) - h;
        float farHeight = altitude(surface + dir*6.) - h;
        shade += .6*smoothstep(.2,2.,closeHeight) + .4*smoothstep(1.,11.,farHeight);
        rim += smoothstep(.8,3.,-closeHeight);
      }
      float ao = moving ? .72 : 1. - .88*clamp(shade/4.1,0.,1.);
      float sky = smoothstep(0.,110.,h);
      float key = .5+.5*dot(n,normalize(vec3(-.78,.65,.52)));
      vec3 wall = mix(vec3(.004,.008,.023),vec3(.034,.067,.14),key*key);
      wall *= .6 + .72*sky;
      // Neutral glazing and mullions, without synthetic lit windows.
      vec2 panel = vec2(abs(n.x)>.65 ? p.y : p.x,h+.28) / vec2(2.15,3.3);
      vec2 aa = clamp(fwidth(panel)*.5,vec2(.015),vec2(.45));
      vec2 pane = 1.-smoothstep(vec2(.418,.325)-aa,vec2(.418,.325)+aa,abs(fract(panel)-.5));
      float detail = 1.-smoothstep(.43,1.3,max(aa.x,aa.y)*2.);
      wall *= 1. - detail*(.37*pane.x*pane.y+.12*pane.y);
      wall += vec3(.003,.006,.013)*sky*detail*(1.-pane.x);
      vec3 deck = mix(vec3(.014,.027,.065),vec3(.063,.107,.186),.18+.75*sky);
      vec2 joints = abs(fract(p/4.)-.5);
      deck *= .93+.07*smoothstep(.01,.19,min(joints.x,joints.y));
      deck += vec3(.043,.079,.128)*smoothstep(.15,3.5,rim);
      vec3 base = mix(wall,deck,roof)*ao;
      float border = smoothstep(220.,365.,max(abs(p.x),abs(p.y)));
      base *= 1.-border*.52;
      float glow = streetGlow(p/640.+.5);
      base += vec3(.37,.133,.044)*glow*exp(-h*.069)*(.72+.28*ao);
      diffuseColor.rgb = base * (1. + (1.-opacity)*3.6);
    `);
  };
  mat.needsUpdate=true;
  return mesh;
}

// A single compact batch for the surrounding city, in local decimetres.
function contextMesh(scene, packed) {
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.BufferAttribute(packed,3));
  const material=new T.ShaderMaterial({
    side:T.DoubleSide,
    vertexShader:`
      varying vec3 p;
      void main(){
        p=vec3(position.x,position.z,-position.y)*.1;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec3 p;
      void main(){
        vec3 n=normalize(cross(dFdx(p),dFdy(p)));
        float key=dot(n,normalize(vec3(-.78,.65,.52)))*.5+.5;
        float roof=smoothstep(.55,.96,abs(n.y));
        float h=clamp(p.y/110.,0.,1.);
        vec3 wall=mix(vec3(.004,.008,.022),vec3(.023,.043,.088),key*key)*(.69+.65*h);
        vec2 panel=vec2(abs(n.x)>.65?p.z:p.x,p.y)/vec2(2.6,3.4);
        vec2 aa=clamp(fwidth(panel)*.5,vec2(.015),vec2(.45));
        vec2 pane=1.-smoothstep(vec2(.39,.31)-aa,vec2(.39,.31)+aa,abs(fract(panel)-.5));
        wall*=1.-.37*pane.x*pane.y;
        vec3 base=mix(wall,vec3(.028,.049,.092)*(.55+.55*h),roof);
        float edge=smoothstep(320.,1150.,max(abs(p.x),abs(p.z)));
        gl_FragColor=vec4(mix(base,vec3(.016,.034,.081),edge*.79),1.);
        #include <colorspace_fragment>
      }`
  });
  const mesh=new T.Mesh(geometry,material);
  mesh.frustumCulled=false;
  scene.add(mesh);
  return mesh;
}

// A blurred copy of the current route values is used only for the ambient wash.
function streetWash(fade) {
  const surface = document.createElement('canvas');
  surface.width=surface.height=640;
  const lines=surface.getContext('2d');
  const soft=surface.cloneNode().getContext('2d');
  const previous=surface.cloneNode().getContext('2d');
  const texture=new T.CanvasTexture(soft.canvas), before=new T.CanvasTexture(previous.canvas);
  for(const map of [texture,before]){
    map.generateMipmaps=false;
    map.minFilter=T.LinearFilter;
  }
  let shown=false;
  lines.lineWidth=8; lines.lineCap='round'; lines.strokeStyle='white';
  soft.filter='blur(6px)';
  return {bind(shader){
    shader.uniforms.streetLight={value:texture};
    shader.uniforms.beforeLight={value:before};
    shader.uniforms.periodMix=fade;
    shader.fragmentShader=`
      uniform sampler2D streetLight, beforeLight;
      uniform float periodMix;
      float streetGlow(vec2 uv) {
        return mix(texture2D(beforeLight,uv).a,texture2D(streetLight,uv).a,periodMix);
      }
    `+shader.fragmentShader;
  }, snapshot(){
    // A second click mid-fade starts from the currently visible wash.
    previous.globalAlpha=fade.value;
    previous.globalCompositeOperation='destination-out';
    previous.fillRect(0,0,640,640);
    previous.globalCompositeOperation='lighter';
    previous.drawImage(soft.canvas,0,0);
    before.needsUpdate=true;
  }, update(data,result,enabled){
    if(!enabled&&!shown)return;
    shown=enabled;
    soft.clearRect(0,0,640,640);
    if(enabled){
      lines.clearRect(0,0,640,640);
      data.segments.forEach(([x,y,a,b],i)=>{
        lines.globalAlpha=Math.min(.86,.68*Math.sqrt(result.routes[i]/24));
        lines.beginPath();lines.moveTo(320+x,320-y);lines.lineTo(320+a,320-b);lines.stroke();
      });
      soft.drawImage(surface,0,0);
    }
    texture.needsUpdate=true;
  }};
}
function paving(material,wash) {
  material.onBeforeCompile=shader=>{
    wash.bind(shader);
    shader.vertexShader='varying vec2 ground;\n'+shader.vertexShader.replace('#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvec3 site=(modelMatrix*vec4(position,1.)).xyz; ground=vec2(site.x,-site.z);');
    shader.fragmentShader='varying vec2 ground;\n'+shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\ndiffuseColor.rgb+=vec3(.31,.089,.027)*streetGlow(ground/640.+.5);');
  };
  return material;
}
function litStrip(mesh) {
  // The section centre retains the lux colour. Feather only the night-view edges.
  const across = new Float32Array(mesh.geometry.attributes.position.count);
  for (let j=0; j<across.length;j+=6) across.set([-1,1,1,-1,1,-1],j);
  mesh.geometry.setAttribute('across',new T.BufferAttribute(across,1));
  mesh.material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute float across; varying float edge;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>','#include <begin_vertex>\nedge=across;');
    shader.fragmentShader='varying float edge;\n'+shader.fragmentShader.replace(
      '#include <color_fragment>','#include <color_fragment>\ndiffuseColor.a*=exp(-edge*edge*8.);');
  };
}
function pointCloud(scene, coords, opts) {
  const g = new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(coords,3));
  g.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(coords.length),3));
  const m = new T.PointsMaterial({ vertexColors:true, transparent:true, sizeAttenuation:false, depthWrite:false, ...opts });
  const obj = new T.Points(g,m);
  scene.add(obj);
  return obj;
}
function radialTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const ctx = cv.getContext('2d'), g = ctx.createRadialGradient(32,32,0,32,32,32);
  for (const [p, alpha] of [[0,1],[.1,.8],[.3,.34],[.65,.08],[1,0]]) g.addColorStop(p,'rgba(255,255,255,'+alpha+')');
  ctx.fillStyle=g; ctx.fillRect(0,0,64,64);
  return new T.CanvasTexture(cv);
}
const diffColor = (delta, scale) => color('#465464').lerp(color(delta > 0 ? '#ffb652' : '#5cb9ff'),Math.min(1,Math.sqrt(Math.abs(delta)/scale)));
const luxColor = lx => color('#284463').lerp(color('#ffe6a3'),Math.min(.98,Math.sqrt(lx/25))).lerp(color('#ff764f'),Math.min(1,Math.max(0,(lx-18)/30)));
const windowColor = lx => lx<10?color('#6883bc').lerp(color('#30d7dd'),lx/10):
  lx<25?color('#30d7dd').lerp(color('#ffe694'),(lx-10)/15):color('#ffe694').lerp(color('#ff6944'),Math.min(1,(lx-25)/20));
export function city(host, onSelect, onInspect) {
  const scene = new T.Scene();
  scene.background = color('#0a1327');
  const haze = new T.Fog('#253963',723,1290);
  const fade={value:1}, wash=streetWash(fade);
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  let fadeStart;
  const hideAfterFade=[];
  const motion={value:false};
  const renderer = new T.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.75));
  const canvas=renderer.domElement;
  host.append(canvas);
  const camera = new T.OrthographicCamera(-300,300,300,-300,1,2300);
  const controls = new OrbitControls(camera,canvas);
  controls.maxPolarAngle=1.36;
  controls.maxTargetRadius=690;
  controls.minZoom=.58; controls.maxZoom=10;
  controls.mouseButtons={LEFT:T.MOUSE.ROTATE,MIDDLE:T.MOUSE.DOLLY,RIGHT:T.MOUSE.PAN};
  controls.screenSpacePanning=false;
  const tex=radialTexture();
  let data, layer='night', view='proposal', result, now, original, plan, period, top=false, pending=false;
  let transparency=.25, filter='all', xray=false, receiverRows, receiverIds, still;
  let windows, building, depthShell, context, roads, signs, focus, lamps, bloom, routeGlow, outlines, roadIds, signIds, sourceIds, windowDots, windowGlow;
  let selected=null, anchors=[], add=false, activity, ribbons, poles, cores, poleIds;
  const labels = document.createElement('div');
  labels.className='labels';
  host.append(labels);
  const compass=document.getElementById('north');
  const draw=()=>{
    if(pending)return;
    pending=true;
    requestAnimationFrame(time=>{
      pending=false;
      if(fade.value<1){
        const t=reducedMotion.matches?1:T.MathUtils.clamp((time-fadeStart)/700,0,1);
        fade.value=t*t*(3-2*t);
        if(t<1)draw();
        else{
          for(const [pos,i,y] of hideAfterFade){pos.setY(i,y);pos.needsUpdate=true}
          hideAfterFade.length=0;
        }
      }
      if(windowDots){
        windowDots.material.size=top?6:Math.min(7,Math.max(2.5,host.clientHeight*camera.zoom/140));
        windowDots.material.opacity=xray||top?.88:.55;
      }
      renderer.render(scene,camera);
      compass.style.transform='rotate('+controls.getAzimuthalAngle()+'rad)';
      const used=[];
      for(const item of anchors){
        const v=item.position.clone().project(camera);
        const x=(1+v.x)*host.clientWidth/2, y=(1-v.y)*host.clientHeight/2;
        const show=x>75 && x<host.clientWidth-75 && y>(layer==='homes'?142:78) && y<host.clientHeight-85 &&
          !(x<280&&y>host.clientHeight-245) &&
          !used.some(([u,w])=>Math.abs(u-x)<152 && Math.abs(w-y)<58);
        item.el.hidden=!show;
        if(show){
          item.el.style.transform='translate(-50%,-50%) translate('+x+'px,'+y+'px)';
          used.push([x,y]);
        }
      }
    });
  };
  controls.addEventListener('change',()=>{
    motion.value=true;
    clearTimeout(still);
    still=setTimeout(()=>{motion.value=false;draw()},145);
    draw();
  });
  function resize(){
    const w=host.clientWidth,h=host.clientHeight;
    if (!w || !h)return;
    renderer.setSize(w,h);
    const half=Math.max(216,226*h/w);
    camera.left=-half*w/h;camera.right=half*w/h;
    camera.top=half;camera.bottom=-half;camera.updateProjectionMatrix();
    draw();
  }
  new ResizeObserver(resize).observe(host);
  let flight;
  function stopFlight(){cancelAnimationFrame(flight)}
  controls.addEventListener('start',stopFlight);
  function reset(overhead=false){
    stopFlight();
    top=overhead;
    // Look up Nathan Road on the Kowloon side and along Hennessy Road on the island.
    const angles={tst:.255,jordan:.10,cwb:1.30,wanchai:1.48};
    const angle=angles[data.area]??.35;
    const island=data.area==='cwb'||data.area==='wanchai';
    const depth=top?0:island?-16:-7;
    controls.target.set(0,top?12:23,depth);
    camera.position.set(...(top?[0,860,.002]:[610*Math.sin(angle),island?690:607,610*Math.cos(angle)+depth]));
    controls.enableRotate=!top;
    controls.mouseButtons.LEFT=top?T.MOUSE.PAN:T.MOUSE.ROTATE;
    controls.touches.ONE=top?T.TOUCH.PAN:T.TOUCH.ROTATE;
    camera.zoom=top?.88:island?1.07:1.13;
    if(top&&data.scope){
      const xs=data.scope.perimeter.map(p=>p[0]),ys=data.scope.perimeter.map(p=>p[1]);
      const [w,e,s,n]=[Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)];
      controls.target.set((w+e)/2,12,-(s+n)/2);
      camera.position.set(controls.target.x,860,controls.target.z+.002);
      camera.zoom=Math.min(3,318/Math.max(e-w,n-s));
    }
    camera.updateProjectionMatrix();controls.update();resize();
  }
  function dispose(){
    for (const obj of [...scene.children]){
      if(obj.material?.map&&obj.material.map!==tex)obj.material.map.dispose();
      if(obj!==depthShell)obj.geometry?.dispose();
      obj.material?.dispose();scene.remove(obj);
    }
    labels.replaceChildren();anchors=[];
  }
  function load(next){
    dispose();
    period=undefined;fade.value=1;hideAfterFade.length=0;
    data=next;
    building=shadeBuildings(scene,data.buildings,renderer,wash,motion);
    // Only blend the nearest wall. Multiple translucent floors obscure the data.
    depthShell=new T.Mesh(building.geometry,new T.MeshBasicMaterial({
      side:T.DoubleSide,colorWrite:false,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1
    }));
    depthShell.renderOrder=3;
    scene.add(depthShell);
    context=contextMesh(scene,data.context);
    receiverRows=null;
    shadeBase();
    const sc=[],lc=[],rc=[],gc=[],ac=[],pc=[],heads=[];
    poleIds=[];
    signIds=[];sourceIds=[];roadIds=[];
    const receivers=data.windows.flatMap(w=>[w[1],w[3],-w[2]]);
    windowGlow=pointCloud(scene,receivers,{map:tex,size:15,opacity:.32,fog:false,blending:T.AdditiveBlending});
    data.sources.forEach((s,i)=>{
      if(!s[6])return;
      if(s[0]!==0&&s[0]!==5){quad(sc,s,7,.12);signIds.push(i)}
      else {
        poleIds.push(i);
        pc.push(s[1],0,-s[2],s[1],s[3],-s[2]);
        heads.push(s[1],s[3],-s[2]);
      }
      lc.push(s[1],s[3]+.35,-s[2]);sourceIds.push(i);
    });
    signs=makeMesh(scene,sc,makeMaterial({polygonOffset:true,polygonOffsetFactor:-2}));
    lamps=pointCloud(scene,lc,{map:tex,size:8,fog:false,blending:T.AdditiveBlending});
    bloom=pointCloud(scene,lc,{map:tex,size:24,opacity:.34,fog:false,blending:T.AdditiveBlending});
    const poleGeometry=new T.BufferGeometry();
    poleGeometry.setAttribute('position',new T.Float32BufferAttribute(pc,3));
    poles=new T.LineSegments(poleGeometry,new T.LineBasicMaterial({color:'#253549',transparent:true,opacity:.74}));
    scene.add(poles);
    cores=pointCloud(scene,heads,{map:tex,size:9,fog:false,blending:T.AdditiveBlending});
    cores.renderOrder=6;
    data.segments.forEach((s,i)=>{
      strip(rc,...s.slice(0,4),2.7,.22);
      strip(gc,...s.slice(0,4),8,.18);
      const [x,y,a,b]=s;
      strip(ac,x+.16*(a-x),y+.16*(b-y),x+.84*(a-x),y+.84*(b-y),.82,.33);
      roadIds.push(i);
    });
    roads=makeMesh(scene,rc);
    activity=makeMesh(scene,ac,makeMaterial({transparent:true,depthTest:false,depthWrite:false,blending:T.AdditiveBlending}));
    activity.renderOrder=4;
    routeGlow=makeMesh(scene,gc,makeMaterial({transparent:true,opacity:.19,depthWrite:false,blending:T.AdditiveBlending}));
    routeGlow.geometry.setAttribute('color',roads.geometry.attributes.color);
    ribbons=makeMesh(scene,gc,makeMaterial({transparent:true,depthWrite:false,fog:false,forceSinglePass:true}));
    ribbons.geometry.setAttribute('color',roads.geometry.attributes.color);
    litStrip(ribbons);
    for(const mesh of [signs,lamps,bloom,cores,windowGlow,activity,roads])fadeColors(mesh);
    for(const mesh of [routeGlow,ribbons])fadeColors(mesh,roads.geometry.attributes.beforeColor);
    focus=new T.Mesh(new T.RingGeometry(4.8,5.6,40),new T.MeshBasicMaterial({color:'#ffffff',side:T.DoubleSide,depthTest:false,transparent:true}));
    focus.renderOrder=20;focus.visible=false;scene.add(focus);
    const perimeter=[[-230,-230],[230,-230],[230,230],[-230,230],[-230,-230]].map(a=>point(...a,.55));
    outlines = new T.Line(new T.BufferGeometry().setFromPoints(perimeter),new T.LineDashedMaterial({color:0x8cabb5,dashSize:4,gapSize:3,opacity:.48,transparent:true}));
    outlines.computeLineDistances();scene.add(outlines);
    if(data.scope){
      const path=data.scope.perimeter;
      const frame=[];
      path.forEach((a,i)=>strip(frame,...a,...path[(i+1)%path.length],1.65,.60));
      const border=makeMesh(scene,frame,new T.MeshBasicMaterial({
        color:'#79fcdc',depthTest:false,depthWrite:false,transparent:true,
        opacity:.95,side:T.DoubleSide,forceSinglePass:true,fog:false
      }));
      border.renderOrder=12;
    }
    paintAnchors();
    reset(false);
  }
  function windowGeometry(mode){
    const rows=mode==='inferred'?data.inferred.windows:data.windows;
    const ids=mode==='homes'?data.homeIds:null;
    if(receiverRows===rows&&receiverIds===ids)return;
    if(receiverRows)for(const obj of [windows,windowDots]){
      scene.remove(obj);obj.geometry.dispose();obj.material.dispose();
    }
    receiverRows=rows;receiverIds=ids;
    const corners=[],points=[];
    for(let j=0;j<(ids?.length??rows.length);j++){
      const row=rows[ids?ids[j]:j];
      quad(corners,row,8);
      points.push(row[1],row[3],-row[2]);
    }
    windows=makeMesh(scene,corners,makeMaterial({polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,fog:false}));
    windowDots=pointCloud(scene,points,{map:tex,size:7,depthTest:false,opacity:.75});
    windowDots.renderOrder=5;
    fadeColors(windows);fadeColors(windowDots);
  }
  function glass(value){
    transparency=value;
    const seeThrough=layer==='homes'&&xray;
    const translucent=value>0&&value<1;
    building.visible=value<1;
    building.material.transparent=translucent;
    building.material.opacity=1-value;
    building.material.depthWrite=!translucent;
    building.material.forceSinglePass=true;
    building.renderOrder=-1;
    depthShell.visible=translucent;
    context.visible=value<1;
    windows.material.depthTest=!seeThrough;
    windows.material.depthWrite=!seeThrough;
    windows.material.transparent=seeThrough;
    windows.renderOrder=seeThrough?4:1;
    windowDots.material.depthTest=!seeThrough&&value===0;
    draw();
  }
  function shadeBase(){
    const ground=new T.Texture(data.ground);
    ground.colorSpace=T.SRGBColorSpace;
    ground.needsUpdate=true;
    const floor=new T.Mesh(new T.PlaneGeometry(3072,3072),paving(new T.MeshBasicMaterial({map:ground}),wash));
    floor.rotation.x=-Math.PI/2;floor.position.y=-.16;scene.add(floor);
    const coords=[],curbs=[];
    for (const [,width,points] of data.roads){
      for(let j=1;j<points.length;j++){
        strip(curbs,...points[j-1],...points[j],width*1.12+.64,0);
        strip(coords,...points[j-1],...points[j],width*1.12,.015);
      }
    }
    makeMesh(scene,curbs,paving(new T.MeshBasicMaterial({color:'#344666',side:T.DoubleSide}),wash));
    makeMesh(scene,coords,paving(new T.MeshBasicMaterial({color:'#15223b',side:T.DoubleSide}),wash));
  }
  function paintAnchors(){
    labels.replaceChildren(); anchors=[];
    const names=new Map();
    for(const [name,width,path] of data.roads) {
      const title=name.replace(/^[^a-zA-Z]*/,'');
      if(!title||width<5)continue;
      const length=path.slice(1).reduce((n,p,j)=>n+Math.hypot(p[0]-path[j][0],p[1]-path[j][1]),0);
      const mid=path[Math.floor(path.length/2)];
      if(length<65||Math.max(...mid.map(Math.abs))>202||names.get(title)?.length>length)continue;
      names.set(title,{title,length,mid,width});
    }
    for(const {title,mid} of [...names.values()].sort((a,b)=>b.width-a.width||b.length-a.length).slice(0,5)){
      const el=document.createElement('span');el.textContent=title;labels.append(el);
      anchors.push({position:point(...mid,9),el});
    }
  }
  // Blend display colours on the GPU. The model and picked values stay at the selected period.
  function fadeColors({geometry,material},before=geometry.attributes.color.clone()){
    geometry.setAttribute('beforeColor',before);
    const prepare=material.onBeforeCompile, key=material.customProgramCacheKey();
    material.customProgramCacheKey=()=>key+'-period';
    material.onBeforeCompile=(shader,renderer)=>{
      prepare.call(material,shader,renderer);
      shader.uniforms.periodMix=fade;
      shader.vertexShader='attribute vec3 beforeColor; uniform float periodMix;\n'+shader.vertexShader.replace(
        '#include <color_vertex>','#include <color_vertex>\nvColor.rgb=mix(beforeColor,vColor.rgb,periodMix);');
    };
  }
  function snapshotColors(){
    for(const mesh of [windows,windowDots,signs,lamps,bloom,cores,windowGlow,activity,roads]){
      const {beforeColor,color}=mesh.geometry.attributes;
      const a=beforeColor.array,b=color.array;
      if(fade.value===1)a.set(b);
      else for(let i=0;i<a.length;i++)a[i]+=(b[i]-a[i])*fade.value;
      beforeColor.needsUpdate=true;
    }
    if(ribbons.visible)wash.snapshot();
  }
  function update(state){
    clearReading();
    const animate=period!==undefined&&period!==state.period&&!reducedMotion.matches&&
      layer===state.layer&&view===state.view&&filter===state.filter&&add===state.add;
    hideAfterFade.length=0;
    if(animate)snapshotColors();
    fade.value=animate?0:1;
    ({layer,view,now,original,plan,period,selected,add,filter,xray,transparency}=state);
    if(!data)return;
    result=view==='base'?original:now;
    const delta=view==='delta', routesMode=layer==='routes', sourceMode=layer==='sources';
    const homeMode=layer==='homes';
    const groundMode=routesMode||sourceMode||add;
    windowGeometry(homeMode?filter:'all');
    const night=layer==='night'&&!delta&&!add;
    scene.fog=night?haze:null;
    wash.update(data,result,night);
    outlines.visible=!night;
    windowGlow.visible=cores.visible=poles.visible=ribbons.visible=night;
    glass(transparency);
    windows.visible=!groundMode;
    windowDots.visible=homeMode;
    signs.visible=!groundMode&&!homeMode;
    lamps.visible=!homeMode&&(!routesMode||add);
    bloom.visible=night;
    activity.visible=routesMode&&!add&&!delta;
    roads.visible=routeGlow.visible=!homeMode&&!night;
    roads.material.depthTest=!groundMode; roads.renderOrder=groundMode?2:0;
    roads.material.depthWrite=!groundMode;
    routeGlow.material.opacity=routesMode?.13:.22;
    lamps.renderOrder=5;lamps.material.depthTest=!groundMode;
    lamps.material.size=add?18:sourceMode?11:night?6:8;
    lamps.material.blending=groundMode?T.NormalBlending:T.AdditiveBlending;
    lamps.material.alphaTest=groundMode?.13:0;
    bloom.material.size=night?28:21;
    bloom.material.opacity=night?.23:.34;
    if(night){
      poleIds.forEach((i,j)=>{
        const s=data.sources[i], level=result.factors[i];
        const p=poles.geometry.attributes.position;
        if(animate&&!level&&p.getY(2*j+1)>0)hideAfterFade.push([p,2*j+1,0]);
        else p.setY(2*j+1,level>0?s[3]:0);
        paint(cores,j,color(s[0]===0?'#fff9d4':'#dcff83').multiplyScalar(2.5*level),1);
      });
      poles.geometry.attributes.position.needsUpdate=true;
      cores.geometry.attributes.color.needsUpdate=true;
    }
    const column=homeMode&&filter==='inferred'?'inferred':'windows';
    if(!groundMode)for(let j=0;j<(receiverIds?.length??receiverRows.length);j++){
      const i=receiverIds?receiverIds[j]:j;
      const lx=result[column][i];
      const c=delta?diffColor(lx-original[column][i],3):homeMode?windowColor(lx):luxColor(lx);
      paint(windows,j,c);
      if(night)paint(windowGlow,i,c.clone().multiplyScalar(Math.min(1,lx/10)),1);
      if(homeMode)paint(windowDots,j,c,1);
    }
    for(const [j,i] of signIds.entries()){
      const f=result.factors[i];
      paint(signs,j,delta?diffColor(f-1,.55):color('#ffbf78').multiplyScalar(.65*f));
    }
    for(const [j,i] of sourceIds.entries()){
      const type=data.sources[i][0], f=result.factors[i];
      const c=delta?diffColor(f-original.factors[i],.6):
        color(sourceMode||type===5?sourceColors[type]:type===0?'#ffe197':'#ffb671').multiplyScalar(f);
      if(add){
        c.set(type!==5?'#000000':f>0?'#dcff7b':'#76d7ff');
      }else if(type===5&&f===0)c.set(0);
      else if(sourceMode&&f===0)c.set('#485467');
      const pos=lamps.geometry.attributes.position;
      const source=data.sources[i];
      const visible=add?type===5&&(!data.scope||data.scope.sources[i]):type!==5||f>0;
      if(sourceMode&&data.scope&&!data.scope.sources[i]&&!delta)c.multiplyScalar(.24);
      if(animate&&!visible&&pos.getY(j)>-5000)hideAfterFade.push([pos,j,-5000]);
      else pos.setY(j,visible?source[3]+.35:-5000);
      paint(lamps,j,c,1);paint(bloom,j,c,1);
    }
    data.segments.forEach((s,i)=>{
      const lx=result.routes[i];
      let c=delta?diffColor(lx-original.routes[i],6):routesMode?
        color(lx<plan.target?'#768efb':lx>plan.upper?'#ff8d58':'#5af5c1'):luxColor(lx);
      if(activity.visible)paint(activity,i,color(s[4+period]>0?'#ffffff':'#000000'));
      if(sourceMode)c.multiplyScalar(.25);
      if(add)c.multiplyScalar(.48);
      paint(roads,i,c);
    });
    lamps.geometry.attributes.position.needsUpdate=true;
    for(const item of [lamps,bloom,roads,signs,windows,activity,windowDots,windowGlow])item.geometry.attributes.color.needsUpdate=true;
    focus.visible=!!selected;
    if(selected){
      focus.position.copy(location(selected));
      focus.quaternion.copy(camera.quaternion);
    }
    if(animate)fadeStart=performance.now();
    draw();
  }
  function location({kind,i}){
    if(kind==='route'){
      const [x,y,a,b]=data.segments[i];return point((x+a)/2,(y+b)/2,.35);
    }
    const s=kind==='window'?data.windows[i]:kind==='inferred'?data.inferred.windows[i]:data.sources[i];
    return point(s[1],s[2],s[3]);
  }
  function pick(event,hover=false){
    const box=canvas.getBoundingClientRect();
    const x=event.clientX-box.left,y=event.clientY-box.top;
    let best=hover?10:event.pointerType==='touch'?26:17, target=null;
    function consider(kind,i){
      const v=location({kind,i}).project(camera);
      const distance=Math.hypot(x-(v.x+1)*box.width/2,y-(1-v.y)*box.height/2);
      if(distance<best){best=distance;target={kind,i}}
    }
    if(add||layer==='sources'||layer==='night'){
      for(const i of sourceIds){
        const candidate=data.sources[i][0]===5;
        if(add?candidate&&(!data.scope||data.scope.sources[i]):!candidate||result.factors[i]>0)consider('source',i);
      }
    }
    if(!add&&layer==='homes'){
      const ray=new T.Raycaster();
      ray.setFromCamera(new T.Vector2(2*x/box.width-1,1-2*y/box.height),camera);
      const hit=ray.intersectObject(windows,false)[0];
      const kind=filter==='inferred'?'inferred':'window';
      if(hit){
        const j=Math.floor(hit.faceIndex/2);
        target={kind,i:receiverIds?receiverIds[j]:j};
      }else if(receiverIds)receiverIds.forEach(i=>consider(kind,i));
      else receiverRows.forEach((_,i)=>consider(kind,i));
      if(target&&!xray&&transparency===0){
        const centre=location(target);
        if(!hit){
          const projected=centre.clone().project(camera);
          ray.setFromCamera(new T.Vector2(projected.x,projected.y),camera);
        }
        ray.far=(hit?.distance??centre.distanceTo(ray.ray.origin))-.03;
        if(ray.intersectObject(building,false).length)target=null;
      }
    }
    if(!add&&layer==='routes')roadIds.forEach(i=>consider('route',i));
    if(hover){
      canvas.classList.toggle('hovering',!!target);
      onInspect(target,x,y);
    }else onSelect(target);
  }
  let down,hoverFrame;
  function clearReading(){
    cancelAnimationFrame(hoverFrame);
    hoverFrame=0;
    canvas.classList.remove('hovering');
    onInspect(null);
  }
  canvas.addEventListener('pointermove',e=>{
    if(down||e.buttons||e.pointerType!=='mouse'||!result||layer==='night')return;
    cancelAnimationFrame(hoverFrame);
    hoverFrame=requestAnimationFrame(()=>pick(e,true));
  });
  canvas.addEventListener('pointerleave',clearReading);
  canvas.addEventListener('pointercancel',()=>{down=null;clearReading()});
  canvas.addEventListener('pointerdown',e=>{clearReading();down=[e.clientX,e.clientY]});
  canvas.addEventListener('pointerup',e=>{
    if(down&&e.button===0&&Math.hypot(e.clientX-down[0],e.clientY-down[1])<5&&data&&result)pick(e);
    down=null;
  });
  controls.addEventListener('change',()=>{clearReading();if(focus)focus.quaternion.copy(camera.quaternion)});
  return {load,update,reset,glass,locate(item){
    stopFlight();
    const from=controls.target.clone(),to=location(item);
    const offset=camera.position.clone().sub(from),zoom=camera.zoom;
    const start=performance.now(),instant=matchMedia('(prefers-reduced-motion: reduce)').matches;
    function fly(time){
      const t=instant?1:Math.min(1,Math.max(0,(time-start)/480));
      const eased=t*t*(3-2*t);
      controls.target.lerpVectors(from,to,eased);
      camera.position.copy(controls.target).add(offset);
      camera.zoom=T.MathUtils.lerp(zoom,Math.max(zoom,2.4),eased);
      camera.updateProjectionMatrix();controls.update();draw();
      if(t<1)flight=requestAnimationFrame(fly);
    }
    fly(start);
  },zoom(factor){
    stopFlight();
    camera.zoom=T.MathUtils.clamp(camera.zoom*factor,.58,10);
    camera.updateProjectionMatrix();controls.update();draw();
  }};
}
