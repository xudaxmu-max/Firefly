'use strict';
// Only the SVG viewBox changes during a gesture. No workstation commands are exposed.
const tankOrder=['CHEM4','CHEM5','CHEM6','TR1','TR2','S_WATER','CHAMBER4','CHAMBER5','WASTE_L','WASTE_R'];
const sections=[
 ['全图',896,332,1816,688],['进水',402,251,820,500],['过滤',682,300,852,404],
 ['培养',1364,215,864,436],['注射',1090,530,1330,275]
];
const mediaColors={sea:'#109bce',fix:'#e11d48',wash:'#d97706',water:'#3661e0',tr1:'#9055dc',tr2:'#d73e88',culture:'#239d8a',waste:'#788393'};
let scene=null;
function exitFlowZoom(){
 if(!document.body.classList.contains('flow-wide'))return;
 document.body.classList.remove('flow-wide');
 const b=$('#route [data-expand]');if(b){b.setAttribute('aria-label','展开流路图');b.setAttribute('aria-pressed','false');b.innerHTML=icon('expand')}
}
function releaseScene(){
 exitFlowZoom();scene?.observer?.disconnect();scene=null
}
document.addEventListener('keydown',e=>{if(e.key==='Escape')exitFlowZoom()});
function createScene(){
 const panel=$('#route');
 panel.innerHTML='<div class="flow-toolbar"><div class="switch">'+sections.map(([label],i)=>'<button data-area="'+i+'">'+label+'</button>').join('')+
 '</div><button data-expand aria-label="展开流路图" aria-pressed="false">'+icon('expand')+'</button></div>'+
 '<div class="flow-board" tabindex="0" aria-label="流路图，可双指缩放或拖动查看">'+stationArt.markup+'</div>'+
 '<div class="flow-note"><div class="flow-zoom"><button data-scale="-1" aria-label="缩小">−</button><button data-scale="0" aria-label="还原全图">复位</button><button data-scale="1" aria-label="放大">+</button></div><span id="routeState"></span>'+(stage==='demo'?'<button class="demoToggle" id="animate">预览流向动效</button>':'')+'</div>';
 const svg=panel.querySelector('.station-svg'),board=panel.querySelector('.flow-board');
 const light=svg.querySelector('[data-device="CHAMBER4"] .wd-name');
 if(light)light.textContent=light.textContent.replace('明室','亮室');
 let zoom=1,cx=896,cy=332,area=0,scale=1,fit=1;
 const contacts=new Map();
 function update(){
  const w=board.clientWidth,h=board.clientHeight;
  if(!w||!h)return;
  fit=Math.min(w/1816,h/688);
  if(area>=0){
   const [,x,y,ww,hh]=sections[area];cx=x;cy=y;zoom=Math.min(w/ww,h/hh)/fit
  }
  zoom=clamp(zoom,1,12);scale=fit*zoom;
  const vw=w/scale,vh=h/scale;
  cx=vw>=1816?896:clamp(cx,vw/2-12,1804-vw/2);
  cy=vh>=688?332:clamp(cy,vh/2-12,676-vh/2);
  svg.setAttribute('viewBox',[cx-vw/2,cy-vh/2,vw,vh].join(' '));
  panel.querySelectorAll('[data-area]').forEach(el=>el.setAttribute('aria-pressed',String(+el.dataset.area===area)));
  panel.querySelector('[data-scale="-1"]').disabled=zoom<=1.001;
  panel.querySelector('[data-scale="1"]').disabled=zoom>=11.99;
  board.dataset.zoomed=String(zoom>1.001)
 }
 function coord(e){
  const box=board.getBoundingClientRect();
  const rotated=document.body.classList.contains('flow-wide')&&matchMedia('(orientation:portrait)').matches;
  return rotated?[e.clientY-box.top-board.clientWidth/2,box.right-e.clientX-board.clientHeight/2]:
    [e.clientX-box.left-board.clientWidth/2,e.clientY-box.top-board.clientHeight/2]
 }
 function shift(factor,from=[0,0],to=from){
  const next=clamp(zoom*factor,1,12);area=next<=1.001?0:-1;
  cx+=from[0]/scale-to[0]/(fit*next);cy+=from[1]/scale-to[1]/(fit*next);
  zoom=next;update()
 }
 function transform(){
  const [a,b]=contacts.values();
  return b?{center:[(a[0]+b[0])/2,(a[1]+b[1])/2],distance:Math.max(2,Math.hypot(a[0]-b[0],a[1]-b[1]))}:{center:a,distance:1}
 }
 panel.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.hasAttribute('data-area')){area=+b.dataset.area;update()}
  if(b.hasAttribute('data-scale')){const delta=+b.dataset.scale;shift(delta?1.6**delta:0)}
  if(b.hasAttribute('data-expand')){
   if(document.body.classList.contains('flow-wide'))exitFlowZoom();
   else{document.body.classList.add('flow-wide');b.innerHTML=icon('x');b.setAttribute('aria-pressed','true');b.setAttribute('aria-label','收起流路图')}
   update()
  }
 };
 // A pinch can suppress the browser's synthesized click on the next tap.
 // Accept a short, stationary touch release and cancel its duplicate click.
 let tap=null;
 panel.ontouchstart=e=>{
  const b=e.target.closest('button[data-scale],button[data-area],button[data-expand]');
  const t=e.touches[0];
  tap=b&&!b.disabled&&e.touches.length===1?[b,t.clientX,t.clientY,t.identifier]:null
 };
 panel.ontouchcancel=()=>{tap=null};
 panel.ontouchend=e=>{
  const start=tap,t=e.changedTouches[0];tap=null;
  if(!start||!t||!e.cancelable||e.touches.length||start[3]!==t.identifier)return;
  if(Math.hypot(t.clientX-start[1],t.clientY-start[2])>10)return;
  e.preventDefault();start[0].click()
 };
 board.onpointerdown=e=>{
  if(e.target.closest('button')||e.button!==0||contacts.size>=2)return;
  contacts.set(e.pointerId,coord(e));board.setPointerCapture(e.pointerId)
 };
 board.onpointermove=e=>{
  if(!contacts.has(e.pointerId))return;
  if(e.pointerType==='touch'&&contacts.size===1&&zoom<=1.001)return;
  const a=transform();contacts.set(e.pointerId,coord(e));const b=transform();
  shift(b.distance/a.distance,a.center,b.center)
 };
 board.onpointerup=board.onpointercancel=board.onlostpointercapture=e=>contacts.delete(e.pointerId);
 board.ondblclick=e=>{if(!e.target.closest('button'))shift(zoom>1.01?0:2.8,coord(e),[0,0])};
 board.onwheel=e=>{if(e.ctrlKey||e.metaKey||zoom>1){e.preventDefault();shift(Math.exp(-e.deltaY/430),coord(e))}};
 board.onkeydown=e=>{
  if(e.target!==board)return;
  const p={ArrowLeft:[65,0],ArrowRight:[-65,0],ArrowUp:[0,65],ArrowDown:[0,-65]}[e.key];
  if(p){e.preventDefault();shift(1,[0,0],p)}
  if(['+','=','-','0'].includes(e.key))shift(e.key==='0'?0:e.key==='-'?0.625:1.6)
 };
 const observer=new ResizeObserver(()=>{contacts.clear();update()});observer.observe(board);update();
 const nodes=Object.fromEntries([...svg.querySelectorAll('.wd-node')].map(e=>[e.dataset.device,e]));
 const strokes={};
 function trace(name,path){
  const ns='http://www.w3.org/2000/svg',g=document.createElementNS(ns,'g');
  g.setAttribute('class','line-motion');g.setAttribute('fill','none');
  for(const width of [6.5,3.1]){
   const p=document.createElementNS(ns,'path');p.setAttribute('d',path.getAttribute('d'));
   p.setAttribute('stroke-width',width);p.setAttribute('stroke-linecap','round');g.append(p)
  }
  path.after(g);strokes[name]=g
 }
 svg.querySelectorAll('[data-edge]').forEach(e=>trace(e.dataset.edge,e.querySelector('.tube-core')));
 svg.querySelectorAll('[data-rack-port]').forEach(e=>trace('slot'+e.dataset.rackPort,e.querySelector('.rack-route-line')));
 trace('pump',svg.querySelector('[data-pump-hose] .tube-core'));
 return {svg,nodes,strokes,observer}
}
// Traverse the original station ports from the active actuator. A partial route
// or ambiguous selection never gets a flow indication.
function traceRoute(valves,port,drive,stroke,source){
 if(!drive&&!stroke || drive&&stroke || drive&&!(port>=0&&port<=8&&Number.isInteger(port)))return null;
 const edges=new Map();
 function pair(a,b,id){
  for(const [from,to,reverse] of [[a,b,false],[b,a,true]]){
   if(!edges.has(from))edges.set(from,[]);
   edges.get(from).push({to,reverse,id})
  }
 }
 for(const [a,b] of stationArt.edges)pair(a,b,a+'~'+b);
 for(const [id,k] of Object.entries(valves))if(k)pair(id+(id.startsWith('TV')?'C':'PP'),id+k);
 pair('R1P1','SYRINGE_OUT');
 if(drive)pair('SV1C','SV2C','slot'+port);
 function chain(point){
  let previous='',path=[];
  for(let step=0;step<35;step++){
   const options=(edges.get(point)||[]).filter(q=>q.to!==previous);
   if(!options.length)return Object.hasOwn(stationArt.fluids,point)?{point,path}:null;
   if(options.length!==1)return null;
   const {to,reverse,id}=options[0];
   if(id)path.push([id,reverse]);previous=point;point=to
  }
  return null
 }
 const flip=path=>[...path].reverse().map(([id,b])=>[id,!b]);
 const left=drive?chain('PUMP_L'):{point:'BARREL',path:[]},right=chain(drive?'PUMP_R':'BARREL');
 if(!left||!right||left.point===right.point||drive&&!left.path.some(([key])=>key==='slot'+port))return null;
 const rev=drive?drive===2:stroke>0;
 const path=[...flip(left.path),...(drive?[['pump',false]]:[]),...right.path];
 const origin=rev?right.point:left.point;
 const media=origin==='BARREL'?({2:'tr1',3:'tr2',4:'water'})[source]:stationArt.fluids[origin];
 return {path:rev?flip(path):path,from:origin,to:rev?left.point:right.point,color:mediaColors[media]||'#787885'}
}

function flow(z,r,sim){
 if(!scene)scene=createScene();
 const {svg,nodes,strokes}=scene, pv=previewFlow&&stage==='demo';
 const frame=pv?{...z,tv:[0,1,1,0,1],sel:[1,4,6],port:1,pump:1,drive:1}:z;
 const tv=frame?.tv||[],sv=frame?.sel||[];
 const port=Number.isInteger(frame?.port)&&frame.port>=0&&frame.port<=49?frame.port:null;
 const portLabel=port===null?'未知':'P'+pad(port);
 const drive=frame?.pump===1&&[1,2].includes(frame.drive)?frame.drive:0;
 const stroke=[1,-1].includes(frame?.stroke)?frame.stroke:0;
 const dose=ok(frame?.dose)&&frame.dose>=0&&frame.dose<=2500?frame.dose:null;
 const levels=stage==='demo'?[50,50,50,100,100,50,38,22,8,4]:Array.isArray(frame?.levels)?frame.levels:[];
 const attr=(e,k,v)=>{if(e.getAttribute(k)!==String(v))e.setAttribute(k,v)};
 const text=(e,v)=>{if(e.textContent!==v)e.textContent=v};
 const show=(e,b)=>attr(e,'visibility',b?'visible':'hidden');
 const valves={};
 for(const [id,paths] of Object.entries(stationArt.passages)){
  const node=nodes[id],isRack=id.startsWith('SV'),i=Number(id.slice(-1))-1;
  const k=isRack?portLabel:id.startsWith('TV')?([0,1].includes(tv[i])?['NC','NO'][tv[i]]:null):Number.isInteger(sv[i])?'P'+sv[i]:null;
  const known=Object.hasOwn(paths,k);
  if(!isRack)valves[id]=known?k:null;
  const p=node.querySelector('[data-valve-passage]');
  show(p,known);
  const mark=node.querySelector('.unknown-state');
  show(mark,!known);
  if(isRack)text(mark,known?'':port===null?'?':portLabel);
  if(known){
   const [d,x,y]=paths[k];
   attr(p.querySelector('path'),'d',d);
   const dot=p.querySelector('circle');attr(dot,'cx',x);attr(dot,'cy',y)
  }
  node.querySelectorAll('[data-slot]').forEach(e=>e.classList.toggle('port-selected',known&&e.dataset.slot===k));
  node.querySelectorAll('[data-socket]').forEach(e=>e.classList.toggle('port-selected',known&&+e.dataset.socket===port))
 }
 svg.querySelectorAll('[data-rack-port]').forEach(g=>{
  const n=+g.dataset.rackPort,on=n===port;
  g.classList.toggle('arrived',on);
  const w=(n?32:76)+(on?16:0),label=g.querySelector('.rack-code'),bg=g.querySelector('.rack-code-bg');
  text(label,(on?'✓ ':'')+'P'+pad(n)+(n?'':' 主管路'));attr(bg,'width',w);attr(bg,'x',+label.getAttribute('x')-w/2)
 });
 tankOrder.forEach((id,i)=>{
  const node=nodes[id],value=levels[i],valid=ok(value)&&value>=0&&value<=100;
  const meniscus=node.querySelector('.meniscus');
  show(meniscus,valid);
  if(valid)attr(meniscus,'transform','translate(0 '+(i<3||i===6||i===7?25:20)*(1-value/50)+')');
  text(node.querySelector('.tank-percent'),valid?Math.round(value)+'%':missing);
  node.classList.toggle('empty-level',!valid)
  node.style.setProperty('--vessel-color',mediaColors[stationArt.fluids[id]])
 });
 text(svg.querySelector('[data-reading=dp]'),fmt(r[6],1)+' kPa');
 text(svg.querySelector('[data-reading=flow]'),fmt(r[7],1)+' mL/min');
 const active=frame?.pump===1, rotor=svg.querySelector('[data-pump-rotor]');
 rotor.classList.toggle('rotating',!!drive);
 rotor.classList.toggle('backward',drive===2);
 const pumpText=drive===1?'正向运行':drive===2?'反向运行':active?'运行中':frame?.pump===0?'停止':'未知';
 text(nodes.PUMP.querySelector('.wd-read'),active?pumpText:'');
 const plunger=nodes.SYRINGE.querySelector('.barrel-rod'),fluid=nodes.SYRINGE.querySelector('.barrel-level');
 show(plunger,dose!==null);show(fluid,dose!==null);
 if(dose!==null){
  const len=dose*98/2500;
  attr(plunger,'transform','translate('+(-len)+' 0)');attr(fluid,'width',len);attr(fluid,'x',111-len);
  attr(fluid,'fill',({2:mediaColors.tr1,3:mediaColors.tr2,4:mediaColors.water})[frame.source]||'#949da8')
 }
 text(nodes.SYRINGE.querySelector('.wd-syringe-volume'),(dose===null?missing:String(dose))+' µL');
 const route=traceRoute(valves,port,drive,stroke,frame?.source);
 const lit=new Map(route?.path||[]);
 for(const [key,g] of Object.entries(strokes)){
  g.classList.toggle('flowing',lit.has(key));g.classList.toggle('backward',!!lit.get(key))
 }
 if(route)svg.style.setProperty('--liquid',route.color);
 const name=id=>id==='BARREL'?'注射泵':nodes[id]?.querySelector('.wd-name')?.textContent||'';
 const state=route?(pv?'演示 · ':'')+name(route.from)+' → '+name(route.to):!frame?'等待同步':active||stroke?'流向待确认':'50 通阀 '+portLabel+' · 海水泵'+pumpText;
 text($('#routeState'),state);
 if(stage==='demo')text($('#animate'),pv?'结束演示':'预览流向动效');
 const rotary=idx=>valves['R'+idx]||missing;
 if(tab!==2)return;
 $('#parts').innerHTML='<h2>部件状态 <span class="small">'+(levels.some(ok)?'液位为估算值':'液位未同步')+'</span></h2>'+row('50 通阀反馈',portLabel)+row('海水蠕动泵',pumpText)+row('压差 DP1',fmt(r[6])+' kPa')+row('流量 F1',fmt(r[7],1)+' mL/min')+
 row('切换阀 2 / 3 指令',rotary(2)+' / '+rotary(3))+row('示踪剂选择阀指令',rotary(1))+row('注射泵目标位置',fmt(dose,0)+' µL')+row('TV1–TV5 指令',Array.from({length:5},(_,i)=>valves['TV'+(i+1)]||'?').join(' · '))
}
