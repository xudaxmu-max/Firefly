'use strict';
const modal=$('#settings');
let verifiedHost='';
async function matchesBroker(host) {
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(host));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')==='62634b5d3e5f5bbfc2119cb1ac9d004d4a789030784d8c4aa67896fb4359c2e4'
}
function openSource(){
 $('#note').textContent=tls?'只订阅仪器状态和历史读数。请输入设备只读账号，切勿使用云平台登录密码。':'当前为同一 Wi-Fi 下的模拟预览，数据由手机生成。请在 HTTPS 版网页中连接 EMQX。';
 $('#toDemo').textContent=stage==='demo'?'继续预览':'断开并返回模拟演示';
 $('#login').hidden=!tls;$('#issue').textContent='';
 if(production){
  $('#labBrand').hidden=false;$('#dialogTitle').textContent='仪器只读监测';
  $('#note').textContent=client?'断开后将清空本页的读数和曲线。':'用工作台「手机监测」中的二维码填入地址。请输入 bgc_view 的只读密码。';
  $('#login').hidden=!tls||!!client;
  $('#toDemo').hidden=!client;$('#toDemo').textContent='断开并清空读数';
  $('#viewer').parentElement.hidden=true;$('#device').parentElement.hidden=true;
  if(!tls)$('#note').textContent='请通过 HTTPS 打开仪器监测。';
  if(verifiedHost){$('#host').value=verifiedHost;$('#host').readOnly=true}
 }
 modal.showModal();
 if(production){$('#dialogTitle').tabIndex=-1;$('#dialogTitle').focus({preventScroll:true})}
}
function resetLink(next){
 releaseScene();
 const old=client;client=null;if(old)old.end(true);
 msg=null;runPlan=null;historyMap.clear();receive=0;stage=next;focusT=0;previewFlow=false;previousRender='';lastSource='';
 for(const id of ['route','parts','steps','events','stats'])$('#'+id).replaceChildren();
 delete $('#route').dataset.render;
 statusText='';$('#pass').value=''
}
function goDemo(){resetLink('demo');demoTick();switchPage(0)}
function ingest(topic,data,root){
 if(data.length>32000)return;
 let p;try{p=JSON.parse(new TextDecoder().decode(data))}catch{return}
 if(!p||p.v!==1||![0,1].includes(p.sim))return;
 const now=Date.now(),good=v=>Array.isArray(v)&&v.length===8&&v.every(y=>y===null||ok(y)&&Math.abs(y)<1e9);
 if(topic===root+'live'){
  if(!ok(p.t)||p.t>now+5000||!good(p.r)||p.t<=(msg?.t??0)||typeof p.name!=='string'||p.name.length>80)return;
  if(!Array.isArray(p.link)||p.link.length!==2||!Array.isArray(p.tv)||!Array.isArray(p.sel))return;
  if(p.wire&&!Array.isArray(p.wire)||p.plan&&!Array.isArray(p.plan)||!Number.isInteger(p.n)||!Number.isInteger(p.i)||p.i<0||p.i>p.n||p.n>10000)return;
  if(p.t<now-12000){statusText='上位机数据已过期，等待新数据';render();return}
  if(msg&&msg.sim!==p.sim)historyMap.clear();
  receive=now;msg=p;stage='online';statusText='';
  historyMap.set(p.t,readings());prune();render()
 }else if(topic===root+'plan'&&typeof p.key==='string'&&Array.isArray(p.items)&&p.items.length<=100&&p.items.every(x=>typeof x==='string'&&x.length<=80)){
  runPlan=p;render()
 }else if(topic.startsWith(root+'h/')&&msg&&p.sim===msg.sim&&Array.isArray(p.rows)&&p.rows.length<=12){
  for(const q of p.rows){
   if(!Array.isArray(q)||!ok(q[0])||q[0]<now-43200000||q[0]>now||!good(q.slice(1)))continue;
   historySamples.add(q[0]);historyMap.set(q[0],q.slice(1))
  }
  if(tab<2)queueDraw()
 }
}
async function login(e){
 e.preventDefault();if(!tls)return;
 const host=$('#host').value.trim().toLowerCase().replace(/^wss:\/\//,'').replace(/(:8084)?(\/mqtt)?\/?$/,'');
 const username=$('#viewer').value.trim(),password=$('#pass').value;
 if(!/^[a-z0-9][a-z0-9.-]*\.(emqxsl\.(cn|com|net)|emqxcloud\.(cn|com)|emqx\.(cn|com|io))$/.test(host)||host.includes('..')){
  $('#issue').textContent='请核对 EMQX Serverless 控制台的连接地址。';return
 }
 if(!username||username==='bgc_send'){ $('#issue').textContent='请使用单独的只读账号';return }
 if(production){
  if(!await matchesBroker(host)){$('#issue').textContent='部署地址与这台仪器不匹配，请用工作台二维码重新打开。';return}
  verifiedHost=host;
 }
 if(!window.mqtt){
  try{await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='mqtt.min.js';s.onload=resolve;s.onerror=reject;document.head.appendChild(s)})}
  catch{$('#issue').textContent='MQTT 模块加载失败，请重试';return}
 }
 if(!modal.open)return;
 modal.close();resetLink('connecting');device=production?'sea01':$('#device').value;statusText='正在连接 EMQX…';switchPage(0);
 const root='bgc/'+device+'/';
 let conn;
 try{conn=window.mqtt.connect('wss://'+host+':8084/mqtt',{protocolVersion:4,username,password,clean:true,timerVariant:'native',keepalive:30,reconnectPeriod:5000,connectTimeout:9000,resubscribe:false,clientId:'view-'+Array.from(crypto.getRandomValues(new Uint8Array(8)),v=>v.toString(16).padStart(2,'0')).join('')})}
 catch{stage='error';statusText='连接失败，请点右上角检查地址';render();return}
 client=conn;
 const current=fn=>(...args)=>{if(client===conn)fn(...args)};
 let subscribed=false;
 const failure=()=>{stage='error';statusText='认证或订阅失败，请检查只读账号和权限';client=null;conn.end(true);render()};
 conn.on('connect',current(()=>{
  subscribed=false;stage='waiting';statusText='已连接 EMQX，等待上位机数据';render();
  conn.subscribe(root+'live',{qos:0},current((err,g)=>{if(err||g?.some(x=>x.qos===128))failure()}))
 }));
 conn.on('message',current((topic,buf)=>{
  ingest(topic,buf,root);
  if(!subscribed&&stage==='online'){subscribed=true;conn.subscribe([root+'h/+',root+'plan'],{qos:0},current((err,g)=>{if(err||g?.some(x=>x.qos===128)){$('#stamp').textContent='历史订阅未获授权'}}))}
 }));
 conn.on('error',current(err=>{if([4,5,134,135].includes(err.code))failure()}));
 conn.on('close',current(()=>{stage='connecting';statusText='网络已断开，正在重连…';render()}))
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.hasAttribute('data-tab'))return switchPage(+b.dataset.tab);
 if(b.id==='source')openSource();
 if(b.id==='close')modal.close();
 if(b.id==='toDemo'){modal.close();if(production){resetLink('waiting');statusText='请连接只读账号';switchPage(0);openSource()}else if(stage!=='demo')goDemo()}
 if(b.id==='animate'&&stage==='demo'){previewFlow=!previewFlow;render()}
 if(b.id==='expand')switchPage(1);
 if(b.hasAttribute('data-key')){
  if(b.parentNode.id==='metrics')m=+b.dataset.key;else span=+b.dataset.key;
  for(const el of b.parentNode.children)el.setAttribute('aria-pressed',String(el===b));
  focusT=0;render()
 }
});
$('#login').onsubmit=login;
modal.addEventListener('close',()=>{$('#pass').value=''});
function cycle(){if(stage==='demo')demoTick();prune();render()}
window.addEventListener('resize',queueDraw);
if(window.ResizeObserver)new ResizeObserver(queueDraw).observe($('#plot'));
document.addEventListener('visibilitychange',()=>{if(!document.hidden){cycle();queueDraw()}});
setInterval(cycle,1000);
if(production||mode==='cloud'&&tls){
 resetLink('waiting');statusText='请连接只读账号';switchPage(0);
 const server=new URLSearchParams(location.hash.slice(1)).get('server');
 if(production&&tls&&server){matchesBroker(server).then(verified=>{if(verified){verifiedHost=server;$('#host').value=server;$('#host').readOnly=true}})}
 openSource()
}
else goDemo();
