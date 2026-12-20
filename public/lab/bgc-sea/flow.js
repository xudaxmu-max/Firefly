'use strict';
function flow(z,r,sim){
 const pv=previewFlow&&stage==='demo', port=ok(z?.port)?'P'+pad(z.port):'未知';
 const markers=(a,b,label)=>'<g transform="translate('+a+','+b+')"><circle r="13" fill="white" stroke="#555" stroke-width="1.4"/><text y="4">'+label+'</text></g>';
 const tank=(x,label,c)=>'<g transform="translate('+x+',26)"><rect width="52" height="50" x="-26" y="0" rx="9" stroke="#69696f" fill="#fff"/><path d="M-22 21 Q-13 17 0 21T22 20V40 Q22 46 15 46H-15Q-22 46-22 40Z" fill="'+c+'"/><rect x="-23" y="-3" width="46" height="6" rx="3" fill="#dedede" stroke="#69696f"/><text y="-12">'+label+'</text></g>';
 const line='M22 220H90H166H232H301V155H230V76';
 const path='<path d="M22 220H301V155H84V76M230 155V76 M301 155V111H332M301 220V292H163 M90 220V290H21 M167 220V120H86 M166 292V338H242 M166 338H87"/>';
 const svg='<svg class="diagram" role="img" aria-label="流路简图" viewBox="0 0 342 373" font-family="Microsoft YaHei, sans-serif" text-anchor="middle" font-size="12" fill="#19191c"><g fill="none" stroke-linejoin="round" stroke-linecap="round"><g stroke="#adadb1" stroke-width="7">'+path+'</g><g stroke="#e9e9eb" stroke-width="4">'+path+'</g>'+
 (pv?'<path d="'+line+'" stroke="#7950db" stroke-width="6"/><path class="runFlow" d="'+line+'" stroke="#eadbff" stroke-width="3" stroke-dasharray="7 17"/>':'')+'</g>'+
 tank(84,'明室 P4','#ffcc8a')+tank(230,'暗室 P5','#cbb5ff')+
 markers(301,155,'V2')+markers(166,292,'V1')+markers(90,290,'TV')+markers(166,120,'DP')+markers(232,220,'F1')+
 '<text x="171" y="100">'+fmt(r[6],3)+' kPa</text><text x="233" y="252">'+fmt(r[7],1)+' mL/min</text><text x="312" y="97">外海</text>'+
 '<text x="25" y="201">海水</text><circle cx="22" cy="220" r="7" fill="#7c6cc6"/><text x="28" y="311">废液</text><text x="165" y="181">海水泵</text>'+
 '<circle cx="166" cy="220" r="26" fill="white" stroke="#57575f" stroke-width="2"/><g stroke="#585861" fill="#d5d5db">'+
 (pv||z?.pump?'<animateTransform attributeName="transform" type="rotate" from="0 166 220" to="360 166 220" dur="2s" repeatCount="indefinite"/>':'')+
 '<path d="M166 207L155 227H177Z"/><circle cx="166" cy="207" r="5"/><circle cx="155" cy="227" r="5"/><circle cx="177" cy="227" r="5"/></g>'+
 '<circle cx="90" cy="220" r="22" fill="white" stroke="#54545a"/><text x="90" y="224">'+port+'</text><text x="90" y="187">50 通阀</text><text x="84" y="359">示踪剂 1</text><text x="243" y="359">示踪剂 2</text><text x="211" y="283">注射泵</text><circle cx="87" cy="338" r="8" fill="#ac83ed"/><circle cx="242" cy="338" r="8" fill="#ed78ad"/></svg>';
 let mode=[pv,port,r[6],r[7],z?.pump,stage].join('/');
 if($('#route').dataset.render!==mode){$('#route').dataset.render=mode;
 $('#route').innerHTML='<div class="spread"><h2>流路示意</h2>'+(stage==='demo'?'<button class="demoToggle" id="animate">'+(pv?'结束演示':'预览流向动效')+'</button>':'')+'</div>'+svg+'<div class="sub">'+(pv?'仅演示流向，设备读数保持不变。':'示意图仅展示主要部件，阀位以状态列表为准。')+'</div>'}
 const sv=z?.sel||[],tv=z?.tv||[];
 $('#parts').innerHTML='<h2>部件状态</h2>'+row('50 通阀反馈',port)+row('海水泵',!ok(z?.pump)?'未知':z.pump?'运行中':'停止')+row('切换阀 2 / 3 指令',[1,2].map(j=>ok(sv[j])?'P'+sv[j]:missing).join(' / '))+row('示踪剂选择阀指令',ok(sv[0])?'P'+sv[0]:missing)+row('压差 DP1',fmt(r[6])+' kPa')+row('流量 F1',fmt(r[7],1)+' mL/min')+row('TV1–TV5 指令',Array.from({length:5},(_,i)=>!ok(tv[i])?'?':tv[i]?'NO':'NC').join(' · '))
}
