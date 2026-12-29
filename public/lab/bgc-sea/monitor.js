'use strict';
const $=s=>document.querySelector(s), $$=s=>document.querySelectorAll(s);
const paths={
 lock:'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
 down:'M5 9l7 7 7-7', right:'M9 5l7 7-7 7',
 monitor:'M4 3h16q2 0 2 2v11q0 2-2 2H4q-2 0-2-2V5q0-2 2-2 M8 21h8 M5 11h4l2-4 3 7 1.5-3H19',
 trend:'M3 3v17h18 M6 15l4-5 4 2 6-8',
 route:'M5 3a3 3 0 1 0 .001 6A3 3 0 0 0 5 3 M19 15a3 3 0 1 0 .001 6A3 3 0 0 0 19 15 M8 6h9a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h9',
 steps:'M3 5l1.8 1.9L8 3.4M11 5h10M3 12l1.8 1.9L8 10.4M11 12h10 M3 19h4M11 19h10',
 expand:'M9 4H4v5M15 20h5v-5M15 4h5v5M9 20H4v-5',
 sun:'M12 7a5 5 0 1 0 .001 10A5 5 0 0 0 12 7 M12 1v2M12 21v2 M1 12h2 M21 12h2 M4 4l1.5 1.5 M18.5 18.5L20 20 M4 20l1.5-1.5 M18.5 5.5L20 4',
 moon:'M21 14A9.5 9.5 0 1 1 10 3a8 8 0 0 0 11 11Z',
 x:'M6 6l12 12 M6 18L18 6',check:'M5 12l5 5 9-10',
 clock:'M12 2a10 10 0 1 0 .001 20A10 10 0 0 0 12 2 M12 6v6l4 2'
};
function icon(name){return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="'+paths[name]+'"/></svg>'}
$$('[data-icon]').forEach(a=>a.innerHTML=icon(a.dataset.icon));
const pad=n=>String(n).padStart(2,'0');
const clock=(ms,secs=true)=>{const a=new Date(ms);return pad(a.getHours())+':'+pad(a.getMinutes())+(secs?':'+pad(a.getSeconds()):'')};
const missing='– – –',ok=Number.isFinite,clamp=(v,l,h)=>Math.min(h,Math.max(l,v));
const fmt=(n,d=3)=>ok(n)?n.toFixed(d).replace('-','−'):missing;
const safe=v=>String(v??'').replace(/[<>&"']/g,c=>'&#'+c.charCodeAt(0)+';');
const timer=n=>ok(n)?[Math.floor(n/3600),Math.floor(n/60)%60,Math.floor(n)%60].map(pad).join(':'):missing;
const ranges=[60,1800,7200,21600,43200], rangeTags=['1 min','30 min','2 h','6 h','12 h'];
const metrics=[['溶解氧','μmol L⁻¹',0,1],['饱和度','%',2,3],['温度','°C',4,5],['压差','kPa',6],['流量','mL min⁻¹',7]];
// Chamber order follows the P4/P5 readings in every paired metric.
const chambers=[
 {label:'亮室',port:'P4',color:'#d74e00',dash:[7,3.5],hollow:true},
 {label:'暗室',port:'P5',color:'#000000',dash:[],hollow:false}
];
const singleSeries={color:'#19191b',dash:[],hollow:false};
const plan=['培养舱预清洗','海水取样过滤','培养舱注水','示踪剂加注','双舱培养','培养后取样','管路清洗','结束归位'];
let tab=0,m=0,span=1,focusT=0,stage='demo',msg=null,receive=0,statusText='',client=null,device='sea01',historyMap=new Map(),previewFlow=false;
let previousRender='',lastSource='',drawQueued=0,windowEnd=0,cloudName='';
const url=new URL(location.href);
const tls=location.protocol==='https:'||location.hostname==='127.0.0.1'||location.hostname==='localhost';
const production=document.documentElement.hasAttribute('data-cloud');
const mode=production?'cloud':url.searchParams.get('mode'),originTime=Math.floor(Date.now()/2000)*2000;
let runPlan=null;
const historySamples=new Set();
const liveTimeout=10500;
let receiveTick=null,clockProbe=null,clockDelta=0;
// Advance the instrument time axis by local elapsed time. Never rewrite a sample timestamp.
function elapsed(){
 return Math.max(0,Date.now()-receive,receiveTick===null?0:performance.now()-receiveTick)
}
function instrumentNow(){
 return stage!=='demo'&&msg?msg.t+Math.floor(elapsed()):Date.now()
}
let demoOrigin=originTime;
function prune(){
 const now=instrumentNow();
 for(const t of historyMap.keys())if(t<now-43230000||msg&&t>now+4000||(t<now-3600000&&t%30000!==0&&stage==='demo'))historyMap.delete(t);
 while(historyMap.size>25500)historyMap.delete(historyMap.keys().next().value)
 for(const t of historySamples)if(!historyMap.has(t))historySamples.delete(t);
}
function live(){return stage==='demo'||(stage==='online'&&!!msg&&elapsed()<liveTimeout)}
function readings(){return live()&&msg&&ok(msg.a)&&Math.abs(msg.t-msg.a)<=4000&&Math.abs(instrumentNow()-msg.a)<12000?msg.r:Array(8).fill(null)}
function row(a,b){return '<div class="row"><span>'+a+'</span><strong>'+b+'</strong></div>'}
function tableData(el,list){el.innerHTML=list.map((label,i)=>'<button data-key="'+i+'" aria-pressed="'+(i===(el.id==='ranges'?span:m))+'">'+label+'</button>').join('')}
function switchPage(i){
 if(i!==2)exitFlowZoom();
 tab=i;document.body.dataset.page=tab;focusT=0;if(tab===0&&m>2)m=0;
 if(tab!==2)previewFlow=false;
 $$('nav button').forEach((el,j)=>j===i?el.setAttribute('aria-current','page'):el.removeAttribute('aria-current'));
 const vis={summary:[0,3],progress:[0,3],chambers:[0],graph:[0,1],stats:[1],route:[0,2],parts:[2],steps:[3],events:[3]};
 Object.entries(vis).forEach(([id,tabs])=>$('#'+id).hidden=!tabs.includes(i));
 tableData($('#metrics'),metrics.slice(0,tab===0?3:5).map(q=>q[0]));
 tableData($('#ranges'),rangeTags);previousRender='';render();window.scrollTo(0,0)
}
function render(){
 const now=instrumentNow(),demo=stage==='demo',valid=live(),z=valid?msg:null,r=readings();
 const sim=demo||z?.sim;
 const changed=[tab,valid,msg?.t,stage,m,span,previewFlow,statusText,z?.a,r.some(ok),runPlan?.key].join(':');
 const hide=!valid||!ok(z?.left)||z.left<0;
 $('#source').className=valid?(sim?'':'online'):'offline';
 $('#badge').textContent=demo?'模拟数据':valid?(z.sim?'云端模拟':'EMQX 在线'):stage==='connecting'?'连接中':'未同步';
 let offline=!valid?(statusText||'超过 10 秒未更新，实时读数已隐藏。'):'';
 if(valid&&!demo)offline=!z.link?.[0]?'主控未连接 · 暂无实时测量':!r.some(ok)?'传感器缺测 · 等待新的测量值':!z.link?.[1]?'50 通阀未连接':'';
 if(valid&&!demo&&Math.abs(clockDelta)>4000){
  const note='按仪器时间显示，时间戳比本机'+(clockDelta>0?'早':'晚')+'约 '+Math.round(Math.abs(clockDelta)/1000)+' 秒（含传输延迟）';
  offline=offline?offline+'。'+note:note
 }
 const bar=$('#offline');bar.textContent=offline;bar.hidden=!offline;bar.className=valid?'warn':'';
 const runLabel=!valid?'等待数据':z.run?(z.name||'实验进行中'):(z.name||'仪器待机');
 const heading=[runLabel,'传感器曲线','流路监测','实验进度'][tab];
 const split=tab===0?heading.indexOf(' · '):-1;
 if(split>0&&split<16&&split+3<heading.length){
  $('#title').innerHTML='<span class="step-scope">'+safe(heading.slice(0,split))+'<span> · </span></span>'+safe(heading.slice(split+3));
 }else $('#title').textContent=heading;
 $('#time').innerHTML=(valid?'<span class="led"></span>':'')+(msg?(valid?'更新 ':'最后 ')+clock(msg.t):'尚未更新');
 const left=hide?null:Math.max(0,Math.ceil(z.left-(now-z.t)/1e3));
 const n=z?.n??0,idx=z?.i??0,prog=left!==null&&z?.dur>0?clamp(1-left/z.dur,0,1):null;
 const percent=prog===null?null:Math.floor(prog*100+1e-8);
 if(previousRender===changed){
  const cnt=$('#countdown'),track=$('#progress .track');
  if(cnt)cnt.textContent=timer(left);
  if(track&&percent!==null){
   track.setAttribute('aria-valuenow',percent);
   track.firstElementChild.style.width=prog*100+'%';
   $('#percent').firstChild.nodeValue=String(percent)
  }
  return
 }
 previousRender=changed;
 const title=tab===3?runLabel:(z?.mode||'实验流程');
 const step=z?.run&&ok(idx)&&ok(n)&&idx>0&&n>0?'第 '+idx+' / '+n+' 步':'';
 const note=!valid?'等待同步':!z.run?'当前无实验':z.wait?'等待现场确认':hide?'等待设备反馈':'本步进度';
 $('#progress').innerHTML='<div class="phase-head"><strong>'+safe(title)+'</strong>'+(step?'<span>'+step+'</span>':'')+'</div>'+
  '<div class="phase-values"><div><span>'+note+'</span>'+(percent===null?'':'<b id="percent">'+percent+'<small>%</small></b>')+'</div>'+
  (hide?'':'<div><span><i>'+icon('clock')+'</i>本步剩余</span><b id="countdown">'+timer(left)+'</b></div>')+'</div>'+
  (percent===null?'':'<div class="track" role="progressbar" aria-label="本步进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+percent+'"><b style="width:'+prog*100+'%"></b></div>');
 $('#chambers').innerHTML=chambers.map(({label,port,color},k)=>'<article class="chamber"><div class="chamberHead" title="'+port+'"><i style="color:'+color+'">'+icon(k?'moon':'sun')+'</i>'+label+'<span class="port">'+safe(z?.wire?.[k]||(sim?(k?'U4':'U2'):''))+'</span></div>'+
 '<div class="reading">'+fmt(r[k])+'</div><div class="caption">溶解氧 (μmol L⁻¹)</div><div class="duo"><div>饱和度<b>'+fmt(r[2+k],2)+' %</b></div><div>温度<b>'+fmt(r[4+k],3)+' °C</b></div></div></article>').join('');
 if(tab===0||tab===2)flow(z,r,sim);
 if(tab===3){
 const items=sim&&z?.n===8?plan:(z?.key && runPlan?.key===z.key && idx<=runPlan.items.length?runPlan.items:(z?.plan||[]));
  $('#steps').innerHTML='<h2>实验步骤</h2>'+(items.length?items.map((s,k)=>'<div class="step '+(k+1===idx?'active':k+1<idx?'done':'')+'"><span class="index">'+(k+1<idx?'<i>'+icon('check')+'</i>':k+1)+'</span><span>'+safe(s)+'</span><span class="small">'+(k+1<idx?'已完成':k+1===idx?'进行中':'未开始')+'</span></div>').join(''):'<p class="sub">'+(step?step+' · '+safe(runLabel):'暂无运行中的实验')+'</p>');
  $('#events').innerHTML='<h2>设备状态</h2>'+row('主控串口',connected(z,0))+row('50 通阀串口',connected(z,1))+row('传感器',r.some(ok)?'有数据':'缺测')+row('最近同步',msg?clock(msg.t):missing)+row('现场确认',valid?(z.wait?'等待确认':'无需确认'):missing);
 }
 if(tab<2)queueDraw()
}
function connected(z,k){return !z?missing:z.link?.[k]?'已连接':'未连接'}
function queueDraw(){if(!drawQueued)drawQueued=requestAnimationFrame(()=>{drawQueued=0;if(tab<2)drawChart()})}
function symbol({color,dash,hollow}){
 return '<svg aria-hidden="true" width="32" height="12" viewBox="0 0 32 12"><path d="M1 6h30" stroke="'+color+'" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="'+(dash.join(' ')||'none')+'"/><circle cx="16" cy="6" r="2.65" stroke="'+color+'" stroke-width="1.45" fill="'+(hollow?'white':color)+'"/></svg>'
}
function drawChart(){
 const metric=metrics[m],ids=metric.slice(2),end=instrumentNow(),start=end-ranges[span]*1e3;
 const series=m<3?chambers:[singleSeries];
 const entries=Array.from(historyMap).filter(([t])=>t>=start&&t<=end+100).sort((a,b)=>a[0]-b[0]);
 const canvas=$('#plot canvas')||$('#plot').appendChild(document.createElement('canvas'));
 const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
 const scale=Math.min(devicePixelRatio||1,3);
 canvas.width=Math.ceil(w*scale);canvas.height=Math.ceil(h*scale);
 const g=canvas.getContext('2d');g.scale(scale,scale);
 let lo=Infinity,hi=-Infinity;
 ids.forEach(j=>{for(const [,v] of entries)if(ok(v[j])){lo=Math.min(lo,v[j]);hi=Math.max(hi,v[j])}});
 const empty=!ok(lo);
 if(empty){lo=0;hi=1}
 const delta=hi-lo,mid=(lo+hi)/2,padded=Math.max(delta*1.14,[.12,.07,.014,.15,.4][m]);
 const untidy=padded/(h>260?6:4.7),mag=10**Math.floor(Math.log10(untidy));
 const dy=[1,2,2.5,5,10].find(k=>k*mag>=untidy)*mag||mag*10;
 const base=Math.floor((mid-padded/2)/dy),top=Math.ceil((mid+padded/2)/dy);
 const decimals=Math.min(4,Math.max(0,Math.ceil(-Math.log10(dy)+1e-9-1e-8))+(Math.abs(dy/mag-2.5)<.01&&mag<=1?1:0));
 const yf=v=>fmt(Math.abs(v)<1e-8?0:v,decimals);
 g.font='14px "Times New Roman",serif';
 const l=empty?21:Math.max(...[base,top].map(n=>g.measureText(yf(n*dy)).width))+11,rt=w-9,u=30,b=h-43;
 const X=t=>l+(rt-l)*(t-start)/(end-start),Y=v=>b-(b-u)*(v/dy-base)/(top-base);
 const line=(x,y,xx,yy,c='#d0cfcc',th=.7,dashes=[3,3])=>{g.beginPath();g.setLineDash(dashes);g.strokeStyle=c;g.lineWidth=th;g.moveTo(x,y);g.lineTo(xx,yy);g.stroke()};
 g.fillStyle='#161619';g.textAlign='left';
 g.font='14px "Times New Roman","Microsoft YaHei",sans-serif';
 g.fillText((m===1?'氧饱和度':metric[0])+' ('+metric[1]+')',3,15);
 g.textAlign='right';g.font='14px "Times New Roman",serif';
 if(!empty)for(let n=base;n<=top;n++){
  const y=Y(n*dy);line(l,y,rt,y);line(l-3,y,l,y,'#161619',.8,[]);g.fillText(yf(n*dy),l-6,y+4)
 }
 const secs=span===0;
 const step=(w<500?[15,600,1800,7200,14400]:[10,300,1200,3600,7200])[span]*1e3;
 g.textAlign='center';
 const tz=new Date().getTimezoneOffset()*60000;
 let last=-1e4;
 for(let tick=Math.ceil((start-tz)/step)*step+tz;tick<=end;tick+=step){
  let x=X(tick);const label=clock(tick,secs),pad=g.measureText(label).width/2;
  line(x,u,x,b);line(x,b,x,b+3,'#161619',.8,[]);
  const pos=clamp(x,pad+1,w-pad-1);if(pos-pad>last+4){g.fillText(label,pos,b+17);last=pos+pad}
 }
 line(l,u,l,b,'#161619',1,[]);line(l,b,rt,b,'#161619',1,[]);
 g.font='13px "Times New Roman","Microsoft YaHei",sans-serif';
 g.fillText('采样时间 ('+(secs?'HH:mm:ss':'HH:mm')+')',(rt+l)/2,h-4);
 let chosen=focusT&&entries.length?entries.reduce((a,q)=>Math.abs(q[0]-focusT)<Math.abs(a[0]-focusT)?q:a):null;
 if(focusT&&focusT<start){focusT=0;chosen=null}
 if(chosen)line(X(chosen[0]),u,X(chosen[0]),b,'#606068',1,[2,2]);
 if(empty)g.fillText('暂无有效读数',(l+rt)/2,(u+b)/2);
 ids.forEach((j,k)=>{
  const {color,dash,hollow}=series[k],pts=[];
  let prev=0,segment=[],lastMark=-99;
  function finish(){if(segment.length){if(segment.length===1)pts.push(segment[0]);segment=[]}}
  g.save();g.beginPath();g.rect(l-4,u-4,rt-l+8,b-u+8);g.clip();
  g.strokeStyle=color;g.lineWidth=1.75;g.setLineDash(dash);g.lineCap='round';g.lineJoin='round';g.beginPath();
  for(const [t,v] of entries){
   if(!ok(v[j])){finish();continue}
   if(t-prev>(stage==='demo'?(prev<end-3600000?45000:6500):historySamples.has(t)&&historySamples.has(prev)?42000:8500))finish();
   let x=X(t),y=Y(v[j]);prev=t;
   if(!segment.length)g.moveTo(x,y);else g.lineTo(x,y);segment.push([x,y]);
   if(x-lastMark>Math.max((rt-l)/8,30)||t===chosen?.[0]){lastMark=x;pts.push([x,y])}
  }
  finish();g.stroke();g.setLineDash([]);g.lineWidth=1.45;
  pts.forEach(([x,y])=>{g.beginPath();g.fillStyle=hollow?'#fff':color;g.arc(x,y,2.55,0,Math.PI*2);g.fill();g.stroke()});g.restore()
 });
 const labels=ids.map((j,k)=>'<span>'+symbol(series[k])+(m<3?series[k].label:m===3?'DP1':'F1')+(chosen?' '+fmt(chosen[1][j],m===1?2:3):'')+'</span>');
 $('#legend').innerHTML=(chosen?'<span class="timeTag">'+clock(chosen[0])+'</span>':'')+labels.join('');
 canvas.setAttribute('aria-label',metric[0]+(m<3?' · 亮室和暗室':'')+', '+rangeTags[span]+'，'+entries.length+' 个时间点');
 if(tab===1){
  let html='<h2>区间统计 <span class="small">'+metric[1]+'</span></h2><div class="row"><span>指标</span>'+ids.map((_,k)=>'<strong>'+(m<3?series[k].label:metric[0])+'</strong>').join('')+'</div>';
  const lists=ids.map(id=>entries.map(x=>x[1][id]).filter(ok));
  for(const [k,fn] of [['最低值',x=>Math.min(...x)],['最高值',x=>Math.max(...x)],['平均值',x=>x.reduce((a,b)=>a+b,0)/x.length],['有效点数',x=>x.length]]){
   html+='<div class="row"><span>'+k+'</span>'+lists.map(list=>'<strong>'+(k==='有效点数'?list.length:!list.length?missing:fmt(fn(list)))+'</strong>').join('')+'</div>'
  }
  $('#stats').innerHTML=html
 }
 windowEnd=end;
 const lookup=x=>{focusT=start+clamp((x-canvas.getBoundingClientRect().left-l)/(rt-l),0,1)*(end-start);queueDraw()};
 canvas.onpointerdown=e=>{lookup(e.clientX);canvas.setPointerCapture(e.pointerId)};
 canvas.onpointermove=e=>{if(canvas.hasPointerCapture(e.pointerId))lookup(e.clientX)};
 $('#plot').onkeydown=e=>{if(e.key==='Escape'){focusT=0;queueDraw()}if(entries.length&&['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();let idx=chosen?entries.indexOf(chosen):entries.length-1;focusT=entries[clamp(idx+(e.key==='ArrowRight'?1:-1),0,entries.length-1)][0];queueDraw()}}
}
