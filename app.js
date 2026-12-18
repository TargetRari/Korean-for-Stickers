import * as db from './db.js';
import {romanize,DICT,suggest,hasHangul,catOf} from './ko.js';
import {WORKER_URL} from './config.js';
import {loadImg,photoCard} from './sticker.js';

const $app=document.getElementById('app'),$view=document.getElementById('view'),$nav=document.getElementById('nav'),$toast=document.getElementById('toast');
const P_=(d)=>`<svg class="i" viewBox="0 0 24 24">${d}</svg>`;
const IC={
  cam:P_('<path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z" fill="currentColor" stroke="none"/>'),
  chat:P_('<path d="M4 12v0M8 8v8M12 4v16M16 8v8M20 12v0"/>'),
  rev:P_('<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11.5V16c3 2.5 9 2.5 12 0v-4.5"/>'),
  me:P_('<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 15-5 16 0"/>'),
  back:P_('<path d="M15 5l-7 7 7 7"/>'),more:P_('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
  x:P_('<path d="M6 6l12 12M18 6L6 18"/>'),ok:P_('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),undo:P_('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  spk:P_('<path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>'),
  stack:P_('<rect x="4" y="3" width="16" height="7" rx="2"/><rect x="4" y="14" width="16" height="7" rx="2"/>'),
  img:P_('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M4 18l5-5 4 4 3-3 4 4"/>'),
  mic:P_('<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  pen:P_('<path d="M4 20l1-4L16 5l3 3L8 19z"/>'),crop:P_('<path d="M7 3v14h14M3 7h14v14"/>'),
  shuf:P_('<path d="M3 6h4l10 12h4M3 18h4l3-4M14 10l3-4h4M18 3l3 3-3 3M18 15l3 3-3 3"/>'),
  chev:P_('<path d="M9 5l7 7-7 7"/>'),plus:P_('<path d="M12 5v14M5 12h14"/>'),
};
const NAV=[['home','拍摄','cam'],['chat','对话','chat'],['review','复习','rev'],['me','个人','me']];
const S={words:[],reviews:[],set:{nick:'学习者',rate:1,voice:'',cloud:true,cvoice:'Kore',theme:'auto',remindOn:false,remindTime:'20:00',revRemind:false},route:'home',arg:null,calOff:0};
const urls=new Map();
const wurl=w=>{if(!urls.has(w.id))urls.set(w.id,URL.createObjectURL(w.img));return urls.get(w.id)};
const dkey=t=>{const d=new Date(t);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const md=t=>{const d=new Date(t);return `${d.getMonth()+1}月${d.getDate()}日`};

function toast(m){$toast.textContent=m;$toast.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>$toast.classList.remove('show'),2200)}
function applyTheme(){document.documentElement.dataset.theme=S.set.theme}
async function load(){
  S.words=await db.all('words');S.reviews=await db.all('reviews');
  for(const w of S.words){if(!w.cat||w.cat==='其他'){const c=catOf(w.ko,w.zh);if(c!==w.cat){w.cat=c;db.put('words',w)}}}
  const s=await db.getKV('settings',null);if(s)Object.assign(S.set,s);applyTheme();loadTts();
}
const saveSet=()=>db.setKV('settings',S.set);

// ---------- 朗读 ----------
// ---------- 朗读 ----------
// 安卓上语音列表加载很晚:监听 voiceschanged,并在启动后多次重取
let VOICES=[];
function refreshVoices(){try{if(window.speechSynthesis){const v=speechSynthesis.getVoices();if(v&&v.length)VOICES=v}}catch{}}
function koVoices(){refreshVoices();return VOICES.filter(v=>/^ko([-_]|$)/i.test(v.lang||''))}
if(window.speechSynthesis){refreshVoices();speechSynthesis.addEventListener&&speechSynthesis.addEventListener('voiceschanged',refreshVoices);
  [500,1500,4000].forEach(t=>setTimeout(refreshVoices,t))}
function ttsHelp(why){
  sheet(`<h2>没有韩语语音</h2><div class="doc"><p>${why||'这台手机没有可用的韩语朗读语音。'}</p><p>请打开手机「设置」→「系统/无障碍」→「文字转语音输出」(不同品牌名称略有不同),安装或启用「Google 文字转语音」的韩语(한국어)语音数据,然后回来再点一次喇叭。</p></div>`);
}
// ---------- 云端语音(Gemini,经 Worker /tts) ----------
// 播放策略:1) 本地缓存里有 → 同步用已解锁的 Audio 播放(不会被手机拦);
// 2) 没缓存 → 立刻用系统朗读(不会沉默),同时后台去云端取并缓存,下次就是云端声音;
// 3) 云端失败/离线/没配置 key → 一直用系统朗读。试听按钮会等云端结果再播。
const CV=[['Kore','女声·沉稳'],['Sulafat','女声·温暖'],['Aoede','女声·轻快'],['Puck','男声·活泼'],['Charon','男声·低沉'],['Achird','男声·友好']];
const AU=new Audio();AU.preload='auto';
const SIL='data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
let auOK=false;
function unlockAudio(){if(auOK)return;auOK=true;AU.src=SIL;const p=AU.play();if(p&&p.catch)p.catch(()=>{auOK=false})}
['pointerdown','touchend','click'].forEach(e=>document.addEventListener(e,unlockAudio,{capture:true,passive:true}));
const TC=new Map(),INF=new Map();let cloudFail=0;
const tkey=(t,v)=>'tts:'+v+':'+t;
const cvoice=()=>S.set.cvoice||'Kore';
const cloudOn=()=>S.set.cloud!==false&&!!WORKER_URL;
// 免费额度每天按太平洋时间午夜重置:用完后到次日 UTC 08:05(覆盖夏令/冬令)前不再请求
const nextReset=()=>{const d=new Date();d.setUTCHours(8,5,0,0);if(d<=Date.now())d.setUTCDate(d.getUTCDate()+1);return +d};
const quotaOut=()=>(S.set.quotaUntil||0)>Date.now();
const todayN=()=>S.set.cachedToday&&S.set.cachedToday.d===dkey(Date.now())?S.set.cachedToday.n:0;
async function loadTts(){try{for(const r of await db.all('kv'))if(r.k.startsWith('tts:')&&r.v instanceof Blob)TC.set(r.k,URL.createObjectURL(r.v))}catch{}}
function cloudGet(t,v){
  const k=tkey(t,v);if(TC.has(k))return Promise.resolve(TC.get(k));if(INF.has(k))return INF.get(k);
  if(quotaOut())return Promise.reject(new Error('quota'));
  const ctl=new AbortController(),tm=setTimeout(()=>ctl.abort(),20000);
  const p=(async()=>{
    const r=await fetch(WORKER_URL.replace(/\/+$/,'')+'/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:t,voice:v}),signal:ctl.signal});
    if(r.status===429){const j=await r.json().catch(()=>null);if(j&&j.error==='quota'){S.set.quotaUntil=nextReset();saveSet();throw new Error('quota')}}
    if(!r.ok||!/audio/.test(r.headers.get('content-type')||''))throw new Error('tts '+r.status);
    const b=await r.blob();if(b.size<500)throw new Error('tts empty');
    await db.setKV(k,b);const u=URL.createObjectURL(b);TC.set(k,u);cloudFail=0;S.set.cachedToday={d:dkey(Date.now()),n:todayN()+1};saveSet();return u;
  })().catch(e=>{cloudFail=Date.now();throw e}).finally(()=>{clearTimeout(tm);INF.delete(k)});
  INF.set(k,p);return p;
}
function playUrl(u,t){
  try{window.speechSynthesis&&speechSynthesis.cancel()}catch{}
  AU.src=u;AU.playbackRate=S.set.rate||1;
  const p=AU.play();if(p&&p.catch)p.catch(()=>sysSpeak(t));return true;
}
// 必须在点击处理函数里同步调用(中间不能有 await),否则手机浏览器会拒绝播放
function speak(t,o={}){
  if(cloudOn()){
    const v=o.voice||cvoice(),u=TC.get(tkey(t,v));
    if(u)return playUrl(u,t);
    if(navigator.onLine!==false){
      if(o.wait&&!quotaOut()){toast('合成中…');cloudGet(t,v).then(u=>playUrl(u,t)).catch(e=>{toast(e.message==='quota'?'今日免费额度用完,改用系统朗读':'云端语音不可用,改用系统朗读');sysSpeak(t)});return}
      if(o.wait)toast('今日免费额度用完,改用系统朗读');
      else if(!quotaOut()&&Date.now()-cloudFail>60000)cloudGet(t,v).catch(()=>{});
    }
  }
  sysSpeak(t);
}
function sysSpeak(t){
  try{AU.pause()}catch{}
  const ss=window.speechSynthesis;
  if(!ss||!window.SpeechSynthesisUtterance)return ttsHelp('此浏览器不支持朗读。');
  const u=new SpeechSynthesisUtterance(t);u.lang='ko-KR';u.rate=S.set.rate||1;
  const kv=koVoices();const v=kv.find(v=>v.name===S.set.voice)||kv[0];if(v){u.voice=v;u.lang=v.lang||'ko-KR'}
  let started=false,failed=false;
  u.onstart=()=>{started=true};
  u.onerror=e=>{if(failed||started||e.error==='canceled'||e.error==='interrupted')return;failed=true;ttsHelp()};
  const go=()=>{ss.speak(u);if(ss.paused)ss.resume()};
  if(ss.speaking||ss.pending){ss.cancel();setTimeout(go,120)}else go();
  setTimeout(()=>{if(!started&&!failed&&!ss.speaking){failed=true;ttsHelp(kv.length?'朗读没有响应。':'')}},2500);
}
// 下载全部发音:限速(Worker 每分钟 20 次,这里约每 4.5 秒一个),连续失败 2 次就停
const DL={run:false,done:0,total:0,msg:''};
async function dlAll(upd){
  if(DL.run){DL.run=false;return}
  if(quotaOut()){DL.msg='今日免费额度用完,明天继续';upd();return}
  const v=cvoice();
  // 最新保存的词排最前(最先会看到);去重
  const seen=new Set(),todo=[...S.words].sort((a,b)=>(b.created||0)-(a.created||0)).map(w=>w.ko).filter(t=>t&&!seen.has(t)&&seen.add(t)&&!TC.has(tkey(t,v)));
  DL.run=true;DL.done=0;DL.total=todo.length;DL.msg='';upd();let bad=0;
  for(const t of todo){
    if(!DL.run)break;
    try{await cloudGet(t,v);bad=0;DL.done++}
    catch(e){if(e.message==='quota'){DL.msg='今日免费额度用完,明天继续';break}if(++bad>=2){DL.msg='云端暂时不可用,已停止';break}}
    upd();await new Promise(r=>setTimeout(r,4500));
  }
  if(!DL.msg&&DL.run)DL.msg=DL.total?'全部完成':'都已下载';DL.run=false;upd();
}

// ---------- 路由 ----------
function go(r,arg){stopCam();S.route=r;S.arg=arg;render()}
function render(){
  const full=['camera','cut','day','deck','org'].includes(S.route);
  const tab={home:'home',org:'home',day:S.dayFrom==='review'?'review':'home',camera:'home',cut:'home',chat:'chat',review:'review',result:'review',deck:'review',me:'me',sub:'me'}[S.route];
  $view.className=full?'full':'';$view.scrollTop=0;
  $nav.classList.toggle('hide',full||S.route==='result');
  $nav.innerHTML=NAV.map(([k,l,i])=>`<button data-act="tab" data-v="${k}" class="${tab===k?'on':''}">${IC[i]}<span>${l}</span></button>`).join('');
  const f=VIEWS[S.route];$view.innerHTML=f?f():'';
  (MOUNT[S.route]||(()=>{}))();
}

// ---------- 首页 ----------
function greet(){const h=new Date().getHours();return(h<5?'夜深了':h<11?'上午好':h<13?'中午好':h<18?'下午好':'晚上好')+' :-)'}
function eyes(){return '<div class="eyes"><i></i><i></i></div>'}
function groups(){
  const m=new Map();[...S.words].sort((a,b)=>b.created-a.created).forEach(w=>{const k=dkey(w.created);if(!m.has(k))m.set(k,[]);m.get(k).push(w)});return m;
}
function homeView(){
  const g=groups();const now=new Date();const tk=dkey(now);
  if(!g.has(tk))g.set(tk,[]);
  const ents=[...g].sort((x,y)=>x[0]<y[0]?1:-1);
  let list='';let lastM='';
  for(const [k,ws] of ents){const mm=+k.split('-')[1];const mlab=['','一','二','三','四','五','六','七','八','九','十','十一','十二'][mm]+'月';
    if(mlab!==lastM){list+=`<div class="month">${mlab}</div>`;lastM=mlab}
    const dl=ws.length?md(ws[0].created).replace('日',''):md(now).replace('日','');
    list+=`<button class="daycard" data-act="day" data-v="${k}"><b>${dl}</b>${ws.length?`<span class="n">${ws.length}个单词</span><div class="thumbs">${ws.slice(0,6).map(w=>`<img class="${pc(w)}" src="${wurl(w)}">`).join('')}</div>`:`<span class="n sub2">还没有拍摄任何单词呢~ 快看看身边有什么好玩的东西?</span>`}</button>`}
  const tip=S.tipClosed||localStorage.getItem('kfs-tip')?'':`<div class="tip">点击整理贴纸<span class="tx" data-act="closetip">${IC.x.replace('class="i"','class="i" style="width:14px;height:14px"')}</span></div>`;
  return `<div class="hd"><div style="width:44px"></div><div class="hello"><div class="d">${md(now).replace('日','')}</div><div class="g">${greet()}</div><p class="sub">用一个新单词,开启美好的一天</p></div><button class="stackbtn" data-act="organize">${IC.stack}</button>${tip}</div>
  <div class="shutterwrap"><button class="shutter" data-act="camera" aria-label="拍摄"><span class="ring"></span><span class="core"></span></button></div>${list}`;
}

// ---------- 相机 ----------
let stream=null;
function stopCam(){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}}
function camView(){
  return `<div class="cam"><video id="vid" playsinline muted autoplay></video><div class="vf"><i></i><i></i><i></i><i></i></div>
  <div class="camhint">照片会裁成正方形,请把物体放在框里</div>
  <div class="camctl"><button class="albtn" data-act="album" aria-label="从相册选择"><span class="albi">${IC.img}</span><b>相册</b></button><button class="shutter sm" data-act="snap" aria-label="拍照"><span class="ring"></span><span class="core"></span></button><button class="cbtn big" data-act="tab" data-v="home" aria-label="关闭">${IC.x}</button></div></div>
  <input type="file" id="file" class="fi" accept="image/*">`;
}
async function camMount(){
  document.getElementById('file').onchange=e=>{const f=[...e.target.files];e.target.value='';if(f.length)process(f[0],true)};
  try{
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920}},audio:false});
    const v=document.getElementById('vid');if(!v){stopCam();return}v.srcObject=stream;
  }catch(e){
    document.querySelector('.cam').insertAdjacentHTML('beforeend',`<div class="camerr"><div>无法使用相机<br><small>请允许相机权限,或从相册选择照片</small></div><button class="pill sm" data-act="album">${IC.img}从相册选择</button></div>`);
  }
}
function snap(){
  const v=document.getElementById('vid');if(!v||!v.videoWidth)return toast('相机还没准备好');
  const w=v.videoWidth,h=v.videoHeight,s=Math.min(w,h),o=Math.min(s,1280),c=document.createElement('canvas');c.width=c.height=o; // 取画面正中间的正方形,和取景框一致
  c.getContext('2d').drawImage(v,(w-s)/2,(h-s)/2,s,s,0,0,o,o);c.toBlob(b=>process(b),'image/jpeg',.92);
}

// ---------- 照片处理与确认 ----------
let P=null;
const phc=b=>b&&b.type==='image/jpeg'?' ph':''; // 新卡片是照片(JPEG,加白边圆角);旧贴纸是透明 PNG,保持原样
const pc=w=>phc(w&&w.img).trim();
async function process(blob,ask){
  stopCam();P={step:'busy',msg:'正在处理照片…'};go('cut');
  try{
    const img=await loadImg(blob);
    if(ask){const iw=img.naturalWidth,ih=img.naturalHeight;P={step:'crop',img,z:1,cx:iw/2,cy:ih/2};render();return} // 相册图:先让用户框出正方形
    await finishPhoto(img,null);
  }catch(e){console.error(e);toast('这张图片无法处理');go('home')}
}
async function finishPhoto(img,crop){
  P={step:'busy',msg:'正在处理照片…'};render();
  try{
    const st=await photoCard(img,crop);
    P.cur={blob:st.blob,color:st.color,url:URL.createObjectURL(st.blob),ko:'',zh:''};P.step='B';render();autoName(P.cur,st.canvas);
  }catch(e){console.error(e);toast('这张图片无法处理');go('home')}
}
function cropView(){
  return `<div class="stage"><div class="croptip">拖动移动,双指或滑块缩放</div><div class="cropbox"><canvas id="cc"></canvas><div class="vf"><i></i><i></i><i></i><i></i></div></div>
  <div class="czw"><input type="range" id="cz" min="1" max="4" step="0.01" value="${P.z}"></div>
  <div class="stctl" style="bottom:calc(env(safe-area-inset-bottom) + 70px)"><button class="cbtn big" data-act="retake" aria-label="重选">${IC.undo}</button><button class="cbtn acc" data-act="cropok" aria-label="确定">${IC.ok}</button><button class="cbtn big" data-act="tab" data-v="home" aria-label="取消">${IC.x}</button></div></div>`;
}
function cropMount(){
  const cv=document.getElementById('cc');if(!cv||!P||P.step!=='crop')return;
  const B=cv.getBoundingClientRect().width||340;cv.width=cv.height=Math.round(B*2);
  const g=cv.getContext('2d'),img=P.img,iw=img.naturalWidth,ih=img.naturalHeight,m=Math.min(iw,ih),zs=document.getElementById('cz');
  const draw=()=>{const s=m/P.z;P.cx=Math.min(iw-s/2,Math.max(s/2,P.cx));P.cy=Math.min(ih-s/2,Math.max(s/2,P.cy));
    g.drawImage(img,P.cx-s/2,P.cy-s/2,s,s,0,0,cv.width,cv.height);P.crop={sx:P.cx-s/2,sy:P.cy-s/2,s}};
  const zoom=z=>{P.z=Math.min(4,Math.max(1,z));zs.value=P.z;draw()};
  draw();zs.oninput=()=>{P.z=+zs.value;draw()};
  const pts=new Map();let d0=0;const dist=()=>{const [a,b]=[...pts.values()];return Math.hypot(a[0]-b[0],a[1]-b[1])||1};
  cv.onpointerdown=e=>{try{cv.setPointerCapture(e.pointerId)}catch{}pts.set(e.pointerId,[e.clientX,e.clientY]);if(pts.size===2)d0=dist()};
  cv.onpointermove=e=>{const p=pts.get(e.pointerId);if(!p)return;const dx=e.clientX-p[0],dy=e.clientY-p[1];pts.set(e.pointerId,[e.clientX,e.clientY]);
    if(pts.size===2){const d=dist();zoom(P.z*d/d0);d0=d;return}
    const s=m/P.z;P.cx-=dx*s/B;P.cy-=dy*s/B;draw()};
  cv.onpointerup=cv.onpointercancel=e=>{pts.delete(e.pointerId);d0=0};
  cv.onwheel=e=>{e.preventDefault();zoom(P.z*Math.exp(-e.deltaY*.002))};
}

function cutView(){
  if(!P)return '';
  if(P.step==='crop')return cropView();
  if(P.step==='busy')return `<div class="stage"><div class="busy"><div class="spin"></div><div id="bmsg">${P.msg}</div></div></div>`;
  const w=P.cur;
  return `<div class="stage"><div class="glow"></div><img class="stk${phc(w.blob)}" src="${w.url}">
    <div class="lab" style="top:${phc(w.blob)?'64%':'62%'}">${w.rec==='loading'?'<div class="ko rec"><span class="spin sm"></span>识别中…</div>':''}<div class="ko" ${w.rec==='loading'?'hidden':''}>${esc(w.ko)||'?'}<button data-act="spk" data-v="${esc(w.ko)}" aria-label="发音" style="width:28px;height:28px;display:inline-flex;vertical-align:middle;margin-left:4px">${IC.spk}</button></div>${w.zh&&w.rec!=='loading'?`<div class="zh">${esc(w.zh)}</div>`:''}${w.exk&&w.rec!=='loading'?`<div class="exm">${esc(w.exk)}<br>${esc(w.exz||'')}</div>`:''}</div>
    <div class="stctl" style="bottom:calc(env(safe-area-inset-bottom) + 130px)"><button class="cbtn big" data-act="retake">${IC.undo}</button><button class="cbtn acc" data-act="saveW" ${w.rec==='loading'?'disabled':''}>${IC.ok}</button><button class="cbtn big" data-act="tab" data-v="home">${IC.x}</button></div>
    ${w.cands&&w.cands.length>1&&w.rec!=='loading'?`<div class="alts">${w.cands.map((c,i)=>c.ko===w.ko?'':`<button data-act="alt" data-v="${i}">${esc(c.ko)} · ${esc(c.zh)}</button>`).join('')}</div>`:''}
    <button class="rename" data-act="rename">${IC.pen.replace('class="i"','class="i" style="width:16px;height:16px"')}和你知道的物品名称不一样?点击调整</button></div>`;
}
function cutMount(){
  if(P&&P.step==='crop')return cropMount();
  if(P&&P.step==='B'&&!P.cur.ko&&!P.cur.asked&&!WORKER_URL){P.cur.asked=true;setTimeout(()=>openName(),350)}
}
async function recognize(canvas){
  const c=document.createElement('canvas');const s=Math.min(1,512/Math.max(canvas.width,canvas.height));c.width=Math.max(1,Math.round(canvas.width*s));c.height=Math.max(1,Math.round(canvas.height*s));
  const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(canvas,0,0,c.width,c.height);
  const b64=c.toDataURL('image/jpeg',.8).split(',')[1];
  const ctl=new AbortController();const to=setTimeout(()=>ctl.abort(),20000);
  try{
    const r=await fetch(WORKER_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({image:b64}),signal:ctl.signal});
    if(r.status===429)throw new Error('忙不过来了,请稍后再试');
    if(r.status===422)throw new Error('没认出来这是什么');
    if(!r.ok)throw new Error('识别服务暂时不可用');
    const j=await r.json();if(!j.ko)throw new Error('没认出来这是什么');return j;
  }catch(e){
    if(!navigator.onLine||e.name==='TypeError')throw new Error('网络不可用,请手动命名');
    if(e.name==='AbortError')throw new Error('识别超时,请手动命名');
    throw e;
  }finally{clearTimeout(to)}
}
async function autoName(cur,src){
  if(!WORKER_URL)return;cur.rec='loading';if(P&&P.cur===cur)render();
  try{
    const j=await recognize(src);
    if(!cur.ko){cur.ko=j.ko;cur.zh=j.zh||''}cur.rom=j.romanization||'';cur.exk=j.example_ko||'';cur.exz=j.example_zh||'';cur.rec='done';
    // 备选词:第 0 项是主答案,其余是 alt;点 chip 即整套替换(词、读音、中文、例句)
    cur.cands=[{ko:j.ko,zh:j.zh||'',rom:j.romanization||'',exk:j.example_ko||'',exz:j.example_zh||''},...(Array.isArray(j.alt)?j.alt:[]).filter(x=>x&&x.ko).slice(0,2).map(x=>({ko:x.ko,zh:x.zh||'',rom:x.romanization||'',exk:x.example_ko||'',exz:x.example_zh||''}))];
  }catch(e){cur.rec='fail';if(P&&P.cur===cur)toast((e.message||'识别失败')+'');}
  if(P&&P.cur===cur&&S.route==='cut'){render();if(cur.rec==='fail'&&!cur.asked){cur.asked=true;setTimeout(()=>openName(),350)}}
}
// 手动纠正:输入物体实际是什么(中文/韩语/英文),向 Worker 要对应的韩语、读音、例句(不发图片,更省)
async function hintLookup(hint){
  const ctl=new AbortController();const to=setTimeout(()=>ctl.abort(),15000);
  try{
    const r=await fetch(WORKER_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hint}),signal:ctl.signal});
    if(r.status===429)throw new Error('忙不过来了,请稍后再试');
    if(!r.ok)throw new Error('识别服务暂时不可用');
    const j=await r.json();if(!j.ko)throw new Error('没查到这个词');return j;
  }catch(e){
    if(!navigator.onLine||e.name==='TypeError')throw new Error('网络不可用');
    if(e.name==='AbortError')throw new Error('请求超时');
    throw e;
  }finally{clearTimeout(to)}
}
function openName(){
  const w=P.cur;
  sheet(`<h2>它其实是什么?</h2><input class="in" id="nh" placeholder="中文、韩语、英文都行,例如 电视机" value="${esc(w.hint||'')}" autocomplete="off">
  <div class="sug" id="sug"></div><div class="acts stick"><button class="pill sm" style="background:var(--card2);color:var(--fg)" id="ncancel">取消</button><button class="pill sm" id="nok">确定</button></div>`,el=>{
    const h=el.querySelector('#nh'),sg=el.querySelector('#sug'),ok=el.querySelector('#nok');el.querySelector('#ncancel').onclick=closeSheet;
    const draw=()=>{sg.innerHTML=h.value.trim()?suggest(h.value.trim()).map(d=>`<button data-k="${d[1]}" data-z="${d[0]}">${d[1]} · ${d[0]}</button>`).join(''):''};
    draw();h.oninput=draw;
    sg.onclick=e=>{const b=e.target.closest('button');if(!b)return;h.value=b.dataset.z;draw()};
    ok.onclick=async()=>{
      const q=h.value.trim();if(!q)return toast('请输入它是什么');
      const dict=DICT.find(d=>d[0]===q||d[1]===q);
      const apply=o=>{Object.assign(w,o,{rec:'done',hint:q});closeSheet();if(P&&P.cur===w&&S.route==='cut')render()};
      if(!WORKER_URL){ // 没有识别服务:只能用内置词典/翻译
        let kk=hasHangul(q)?q:dict?dict[1]:'',zz=hasHangul(q)?(dict?dict[0]:''):q;
        if(!kk&&'Translator' in self){try{const t=await Translator.create({sourceLanguage:'zh',targetLanguage:'ko'});kk=(await t.translate(q)).trim()}catch{}}
        if(!kk)toast('没有识别服务,已把「'+q+'」存为中文名,韩语请稍后补上');
        return apply({ko:kk,zh:zz,rom:kk?romanize(kk):'',exk:'',exz:''});
      }
      ok.disabled=true;ok.textContent='查询中…';
      try{
        const j=await hintLookup(q);
        apply({ko:hasHangul(q)?q:j.ko,zh:hasHangul(q)?(j.zh||(dict?dict[0]:'')):(j.zh||q),rom:j.romanization||romanize(j.ko),exk:j.example_ko||'',exz:j.example_zh||''});
      }catch(e){
        // 失败/离线:输入的字当作中文名保留;输入是韩语则当作韩语名。词典里有就顺便补上
        const kk=hasHangul(q)?q:dict?dict[1]:'',zz=hasHangul(q)?(dict?dict[0]:''):q;
        toast((e.message||'请求失败')+',已把「'+q+'」先存为'+(hasHangul(q)?'韩语':'中文')+'名称'+(kk?'':',韩语请联网后再点一次'));
        apply({ko:kk,zh:zz,rom:kk?romanize(kk):'',exk:'',exz:''});
      }
    };
    setTimeout(()=>h.focus(),350);
  });
}
async function saveWord(){
  const w=P.cur;if(!w.ko)return openName();
  speak(w.ko); // 保存时自动读一次;必须在 await 之前同步调用,手机才允许播放
  const rec={ko:w.ko,zh:w.zh,rom:w.rom||romanize(w.ko),exk:w.exk||'',exz:w.exz||'',img:w.blob,color:w.color,created:Date.now(),cat:catOf(w.ko,w.zh),mastered:false};
  rec.id=await db.put('words',rec);S.words.push(rec);toast('已保存 '+w.ko);
  P=null;go('day',dkey(Date.now()))
}

// ---------- 日页面 ----------
// 日页:2 列方形格子,每个单词占一格(w.cell),拖动后和目标格交换,永不重叠。旧的自由坐标词按创建顺序自动排进格子
function dayWords(){
  const o=S.words.filter(w=>dkey(w.created)===S.arg).sort((a,b)=>(a.cell==null?1e9:a.cell)-(b.cell==null?1e9:b.cell)||a.created-b.created||a.id-b.id);
  o.forEach((w,i)=>{if(w.cell!==i){w.cell=i;db.put('words',w)}});return o;
}
// 一格:外层 .dw 只负责位置(拖动/让位用 transform),里层 .in 负责抖动,所以两者不冲突
const tile=(w,i)=>`<div class="dw" data-id="${w.id}" style="--j:${(i%5)*.07}s"><div class="dwi"><div class="pic"><img class="${pc(w)}" src="${wurl(w)}"></div><span class="t">${esc(w.ko)}</span></div><i class="ck"></i></div>`;
function dayView(){
  const ws=dayWords();const t=ws[0]?md(ws[0].created):(S.arg?md(new Date(S.arg+'T00:00:00')):'');
  return `<div style="padding:calc(env(safe-area-inset-top) + 16px) 20px 0"><div class="top"><button class="cbtn" data-act="tab" data-v="${S.dayFrom||'home'}">${IC.back}</button><span class="ttl">${t} · ${ws.length}个单词</span><button class="cbtn" data-act="relayout">${IC.shuf}</button></div></div>
  <div class="canvas" id="cv">${ws.length?'<div class="gr">'+ws.map(tile).join('')+'</div>':`<div class="empty" style="padding-top:120px">${eyes()}还没有拍摄任何单词呢~<br>快看看身边有什么好玩的东西?</div>`}</div>`;
}
// 保存一天里的顺序(cell),日页和整理页共用同一份数据
async function saveOrder(ids){for(let i=0;i<ids.length;i++){const w=S.words.find(w=>w.id==ids[i]);if(w&&w.cell!==i){w.cell=i;await db.put('words',w)}}}
// 重画但保持滚动位置
function keepScroll(){const c=document.getElementById('cv'),y=c?c.scrollTop:0;render();const n=document.getElementById('cv');if(n)n.scrollTop=y}
// 通用拖动网格:按住后拖动,别的格子 200ms 滑动让位(transform),松手滑进格子;永远不重叠
// o: {edit(), drag(), onLong(el), onTap(el), onOrder(ids)}
function dragGrid(gr,o){
  let cur=null,sx,sy,timer=0,drag=false,tiles,slots,order,idx,from,pid;
  const stop=()=>{clearTimeout(timer);timer=0};
  const clear=()=>{gr.classList.remove('dragging');(tiles||[]).forEach(t=>{t.style.transform='';t.classList.remove('drag','drop')});tiles=null};
  gr.oncontextmenu=e=>e.preventDefault();
  gr.addEventListener('touchmove',e=>{if(drag)e.preventDefault()},{passive:false});
  const place=()=>{order.forEach((t,i)=>{if(t===cur)return;const f=tiles.indexOf(t);t.style.transform=`translate(${slots[i].x-slots[f].x}px,${slots[i].y-slots[f].y}px)`})};
  gr.onpointerdown=e=>{const el=e.target.closest('.dw');if(!el||drag)return;cur=el;sx=e.clientX;sy=e.clientY;pid=e.pointerId;stop();
    const ed=o.edit(),mouse=e.pointerType==='mouse',canDrag=o.drag();
    const long=!ed&&o.onLong;if(!long&&!canDrag)return;
    timer=setTimeout(()=>{timer=0;if(!cur)return;
      if(long){const t=cur;cur=null;o.onLong(t);return}
      drag=true;tiles=[...gr.querySelectorAll('.dw')];slots=tiles.map(t=>({x:t.offsetLeft,y:t.offsetTop,w:t.offsetWidth,h:t.offsetHeight}));
      order=[...tiles];from=idx=tiles.indexOf(cur);gr.classList.add('dragging');cur.classList.add('drag');
      try{gr.setPointerCapture(pid)}catch{}navigator.vibrate&&navigator.vibrate(12)},
      long?450:(mouse?0:(ed?150:240)))};
  gr.onpointermove=e=>{if(!cur)return;const dx=e.clientX-sx,dy=e.clientY-sy;
    if(!drag){if(Math.hypot(dx,dy)>10){stop();cur=null}return} // 还没按够时间就移动 = 在滚动
    cur.style.transform=`translate(${dx}px,${dy}px) scale(1.06)`;
    const r=gr.getBoundingClientRect(),px=e.clientX-r.left,py=e.clientY-r.top;
    let b=idx,bd=1e12;slots.forEach((s,i)=>{const d=(px-s.x-s.w/2)**2+(py-s.y-s.h/2)**2;if(d<bd){bd=d;b=i}});
    if(b!==idx){order.splice(idx,1);order.splice(b,0,cur);idx=b;place()}};
  gr.onpointercancel=()=>{stop();if(drag){clear()}cur=null;drag=false};
  gr.onpointerup=e=>{const el=cur;stop();if(!el)return;cur=null;
    if(!drag){if(Math.hypot(e.clientX-sx,e.clientY-sy)<10)o.onTap(el);return}
    drag=false;el.classList.remove('drag');el.classList.add('drop');
    el.style.transform=`translate(${slots[idx].x-slots[from].x}px,${slots[idx].y-slots[from].y}px)`;
    const ids=order.map(t=>+t.dataset.id),changed=idx!==from;
    setTimeout(async()=>{clear();if(changed){await o.onOrder(ids)}},210)};
}
function dayMount(){
  const gr=document.querySelector('#cv .gr');if(!gr)return;
  dragGrid(gr,{edit:()=>false,drag:()=>true,onTap:el=>openDetail(S.words.find(w=>w.id==el.dataset.id)),onOrder:async ids=>{await saveOrder(ids);keepScroll()}});
}
function openDetail(w){
  sheet(`<div class="dtl"><img class="${pc(w)}" src="${wurl(w)}"><div style="font-size:34px;font-weight:900;margin-top:8px">${esc(w.ko)}</div><div style="color:var(--mut)">/${esc(w.rom)}/</div><div style="font-size:20px;margin-top:4px">${esc(w.zh)}</div>
  ${w.exk?`<div style="margin-top:12px;padding:10px 14px;background:#ffffff12;border-radius:14px;text-align:left"><div style="font-weight:700">${esc(w.exk)}</div><div style="color:var(--mut);font-size:13px;margin-top:2px">${esc(w.exz||'')}</div></div>`:''}
  <div class="acts"><button class="cbtn big" id="ds">${IC.spk}</button><button class="cbtn big" id="dr">${IC.pen}</button><button class="cbtn big" id="dd" style="color:#ff6b6b">${IC.x}</button></div></div>`,el=>{
    el.querySelector('#ds').onclick=()=>speak(w.ko);
    el.querySelector('#dr').onclick=()=>{closeSheet();renameWord(w)};
    el.querySelector('#dd').onclick=()=>{closeSheet();confirmDlg('删除这个单词?','会同时删除它的复习记录,无法恢复。','删除','取消',()=>deleteWords([w.id]))};
  });
}
// 改名:只改中文 → 用中文问 Worker,韩语跟着变;只改韩语 → 韩语照原样,中文和例句补上;两个都改 → 都照输入,例句只在对得上时保留
async function syncWord(w,k,z){
  const kc=k!==w.ko,zc=z!==w.zh;
  const r={ko:k,zh:z,rom:romanize(k),exk:w.exk||'',exz:w.exz||'',msg:''};
  if(!kc&&!zc)return r;
  const use=j=>{ // 例句只在里面真的出现这个韩语词时才用
    if(j.example_ko&&j.example_ko.includes(r.ko)){r.exk=j.example_ko;r.exz=j.example_zh||''}else{r.exk='';r.exz=''}
    if(j.ko===r.ko&&j.romanization)r.rom=j.romanization;
  };
  const offline=e=>(e&&e.message?e.message:'没连上识别服务');
  if(!WORKER_URL){
    const d=zc&&!kc?DICT.find(d=>d[0]===z):DICT.find(d=>d[1]===k);
    if(zc&&!kc){if(d){r.ko=d[1];r.rom=romanize(d[1]);r.exk='';r.exz=''}else{r.ko=w.ko;r.rom=w.rom;r.msg='没有识别服务,中文已改,韩语还是「'+w.ko+'」'}}
    else{r.exk='';r.exz='';if(!zc&&d)r.zh=d[0]}
    return r;
  }
  try{
    const j=await hintLookup(zc&&!kc?z:k);
    if(zc&&!kc){r.ko=j.ko;r.rom=romanize(j.ko);use(j)}
    else if(kc&&!zc){r.zh=j.zh||w.zh;use(j)}
    else use(j);
  }catch(e){
    if(zc&&!kc){r.ko=w.ko;r.rom=w.rom;r.msg=offline(e)+',中文已改成「'+z+'」,韩语暂时还是「'+w.ko+'」,联网后再保存一次就会同步'}
    else if(kc&&!zc){r.exk='';r.exz='';r.msg=offline(e)+',韩语已改成「'+k+'」,中文和例句暂时没更新'}
    else{r.exk='';r.exz='';r.msg=offline(e)+',中文和韩语已按你输入的保存,例句已清空'}
  }
  return r;
}
function renameWord(w){
  sheet(`<h2>改名</h2><input class="in" id="nk" value="${esc(w.ko)}" placeholder="韩语"><input class="in" id="nz" value="${esc(w.zh)}" placeholder="中文"><div class="sub" style="font-size:12px;margin:-2px 0 12px">只改中文:韩语会自动跟着变。只改韩语:中文和例句会自动补上。</div><div class="acts stick"><button class="pill sm" style="background:var(--card2);color:var(--fg)" id="ncancel">取消</button><button class="pill sm" id="nok">保存</button></div>`,el=>{
    const ok=el.querySelector('#nok');el.querySelector('#ncancel').onclick=closeSheet;
    ok.onclick=async()=>{const k=el.querySelector('#nk').value.trim(),z=el.querySelector('#nz').value.trim();if(!k)return toast('韩语不能为空');
      if(k===w.ko&&z===w.zh){closeSheet();return}
      ok.disabled=true;ok.textContent='同步中…';
      const r=await syncWord(w,k,z);
      Object.assign(w,{ko:r.ko,zh:r.zh,rom:r.rom,exk:r.exk,exz:r.exz});w.cat=catOf(w.ko,w.zh);
      await db.put('words',w);closeSheet();render();toast(r.msg||'已保存「'+w.ko+' · '+w.zh+'」')}});
}

// ---------- 对话 ----------
function chatView(){
  const m=new Map();S.words.forEach(w=>{if(!m.has(w.cat))m.set(w.cat,[]);m.get(w.cat).push(w)});
  const cats=[...m].map(([c,ws])=>{const w=ws[ws.length-1];return `<button class="cat" style="background:${w.color}" data-act="soon" data-v="聊聊「${esc(c)}」需要接入大模型(第二阶段)"><div><b>${esc(c)}</b><small>${ws.length}个单词</small></div><img class="${pc(w)}" src="${wurl(w)}"></button>`}).join('');
  return `<div class="center"><div class="d sub">${md(Date.now())}</div><div class="sub" style="margin-top:2px">${greet()}</div><h1 class="h1" style="margin:6px 0 10px">聊聊你的一天</h1>
  <div class="mascot">${mascot()}</div><div class="bubble">今天看到了什么有趣的东西?</div><br>
  <button class="pill" data-act="soon" data-v="语音对话属于第二阶段,需要你提供 API Key">开聊 ✦</button><div class="sub" style="margin:14px 0">或者</div>
  <button class="pill sm" style="background:var(--card);color:var(--fg)" data-act="soon" data-v="场景练习属于第二阶段">场景练习</button></div>
  <h3 class="sec">聊聊:</h3>${cats?`<div class="cats">${cats}</div>`:'<div class="empty">拍几个单词后,这里会出现分类卡片</div>'}`;
}
function mascot(){return `<img src="cat-shark.png" alt="戴鲨鱼帽的橘白猫" width="118" height="121" style="display:block">`}

// ---------- 复习 ----------
function streak(){
  const ks=new Set(S.reviews.map(r=>dkey(r.time)));let d=new Date();if(!ks.has(dkey(d)))d.setDate(d.getDate()-1);let n=0;
  while(ks.has(dkey(d))){n++;d.setDate(d.getDate()-1)}return n;
}
function calendar(){
  const base=new Date();base.setDate(1);base.setMonth(base.getMonth()+S.calOff);const y=base.getFullYear(),m=base.getMonth();
  const first=new Date(y,m,1).getDay(),days=new Date(y,m+1,0).getDate();const rv=new Set(S.reviews.map(r=>dkey(r.time)));const today=dkey(Date.now());const wk=new Set(S.words.map(w=>dkey(w.created)));
  let cells='';for(let i=0;i<first;i++)cells+='<span></span>';
  for(let d=1;d<=days;d++){const k=`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;const hw=wk.has(k);cells+=`<div class="dd ${rv.has(k)?'rv':''} ${k===today?'td':''} ${hw?'hw':''}" data-act="${hw?'calday':'soon'}" data-v="${hw?k:'这天没有单词'}">${d}</div>`}
  return `<div class="cal"><div class="hdr"><button class="cbtn" style="width:34px;height:34px" data-act="cal" data-v="-1">${IC.back}</button><span>${y}年${m+1}月</span><button class="cbtn" style="width:34px;height:34px" data-act="cal" data-v="1">${IC.chev}</button></div><div class="grid">${'日一二三四五六'.split('').map(c=>`<div class="w">${c}</div>`).join('')}${cells}</div></div>`;
}
function reviewView(){
  const st=streak();
  if(!S.reviews.length)return `<h1 class="h1">复习</h1><div class="streak" style="margin-top:30px">${badge()}<div style="font-size:20px;font-weight:700;margin-top:26px">还没有复习呢</div><p class="sub">先完成一组,连续复习就会从今天开始。</p>
    <button class="pill" style="margin-top:20px" data-act="start" data-v="new">开始复习</button><button class="ghost" data-act="start" data-v="rand">${IC.shuf.replace('class="i"','class="i" style="width:16px;height:16px"')} 随机练习</button></div>${calendar()}`;
  const learned=new Set(S.reviews.map(r=>r.wordId)).size,rs=S.reviews.filter(r=>dkey(r.time)===dkey(Date.now())),acc=rs.length?Math.round(rs.filter(r=>r.ok).length/rs.length*100):0;
  const mast=S.words.filter(w=>w.mastered).length,todo=S.words.length-mast;
  return `<div class="center"><canvas class="confetti" id="cf"></canvas><div class="big" style="margin-top:20px">${st}</div><div style="font-size:20px;font-weight:700">连续天数</div>
  <div class="chips" style="margin-top:20px">你学习了 <span class="chip" style="background:#b9d4ff">${learned} 个单词</span></div>
  <div class="chips">正确率 <span class="chip" style="background:#f6e27a">${acc}%</span></div>
  <div class="chips"><span class="chip" style="background:#bff0c8">${mast} 个已掌握</span>&amp;<span class="chip" style="background:#f9c9d6">${todo} 个待复习</span></div>
  <div style="margin-top:18px"><button class="pill" data-act="start" data-v="new">再次复习</button></div><button class="ghost" data-act="start" data-v="rand">${IC.shuf.replace('class="i"','class="i" style="width:16px;height:16px"')} 随机练习</button></div>${calendar()}`;
}
function badge(){return `<div class="badge">STREAK</div>`}
function reviewMount(){if(S.reviews.length&&!S.noConf){confetti();S.noConf=1}}
function confetti(){
  const c=document.getElementById('cf');if(!c)return;const r=c.getBoundingClientRect();c.width=r.width;c.height=r.height;const x=c.getContext('2d');
  const cols=['#f9b6c8','#f6e27a','#a8e0c0','#b9d4ff','#fdb07a','#c6b6ee'];
  // 按时间运动(不依赖帧率):约 6 秒,彩色椭圆片从上往下落
  const ps=Array.from({length:90},()=>({x:Math.random()*c.width,y:-Math.random()*c.height*.5,vx:(Math.random()*2-1)*30,vy:190+Math.random()*190,r:Math.random()*6,vr:3+Math.random()*4,c:cols[Math.random()*6|0],w:4+Math.random()*6}));
  const t0=performance.now();let last=t0;
  (function t(now){const dt=Math.min(.25,(now-last)/1000);last=now;x.clearRect(0,0,c.width,c.height);
    ps.forEach(p=>{p.x+=p.vx*dt;p.y+=p.vy*dt;p.r+=p.vr*dt;x.save();x.translate(p.x,p.y);x.rotate(p.r);x.fillStyle=p.c;x.beginPath();x.ellipse(0,0,p.w,3.5,0,0,7);x.fill();x.restore()});
    if(now-t0<6000&&document.getElementById('cf'))requestAnimationFrame(t);else x.clearRect(0,0,c.width,c.height)})(t0);
}
function startSheet(mode){
  if(!S.words.length)return toast('先去拍几个单词吧');
  sheet(`<h2>${mode==='rand'?'随机练习':'开始复习'} · 选择数量</h2><div class="list">${[5,10,15,20,30].map(n=>`<button class="row" data-n="${n}"><span>${n} 个单词</span></button>`).join('')}</div>`,el=>{
    el.onclick=e=>{const b=e.target.closest('[data-n]');if(!b)return;closeSheet();startDeck(mode,+b.dataset.n)}});
}
let D=null;
function shuffle(a){a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a}
function startDeck(mode,n){
  let pool=mode==='rand'?shuffle(S.words):[...shuffle(S.words.filter(w=>!w.mastered)),...shuffle(S.words.filter(w=>w.mastered))];
  D={cards:pool.slice(0,n),i:0,res:[],listening:false};go('deck');
}
function deckView(){
  const cs=D.cards;const w=cs[D.i];
  const card=(w,cls)=>`<div class="fc ${cls}" data-id="${w.id}"><div class="face front" style="background-color:${w.color}"><img class="${pc(w)}" src="${wurl(w)}"><div class="k">${esc(w.ko)}</div><div class="r">/${esc(w.rom)}/ <button data-act="spk" data-v="${esc(w.ko)}" style="width:22px;height:22px">${IC.spk}</button></div></div>
    <div class="face back"><div style="text-align:center"><div class="k">${esc(w.ko)}</div><div class="r" style="justify-content:center;color:#bbb">/${esc(w.rom)}/ <button data-act="spk" data-v="${esc(w.ko)}" style="width:22px;height:22px">${IC.spk}</button></div></div><div class="line"></div><div class="z">${esc(w.zh)||'(未填写中文)'}</div></div></div>`;
  return `<div class="deck"><div class="top"><button class="cbtn" data-act="tab" data-v="review">${IC.back}</button><div class="prog">${D.i+1} / ${cs.length}</div><button class="cbtn" data-act="deckmenu">${IC.more}</button></div>
  <div class="stackarea" id="sa">${cs[D.i+2]?card(cs[D.i+2],'under2'):''}${cs[D.i+1]?card(cs[D.i+1],'under'):''}${card(w,'ctop')}</div>
  <div style="position:absolute;left:0;right:0;bottom:150px;text-align:center;font-size:12px;color:var(--mut)">← 再看看 · 轻点翻面 · 记住 →</div>
  <div class="mic"><span id="mh">点击以启用语音模式</span><button class="micbtn" id="mb" data-act="voice">${IC.mic}</button></div></div>`;
}
function deckMount(){
  const sa=document.getElementById('sa'),el=sa&&sa.querySelector('.ctop');if(!el)return;let sx,sy,dx=0,moved=false,down=false;
  el.onpointerdown=e=>{if(e.target.closest('[data-act]'))return;down=true;moved=false;sx=e.clientX;sy=e.clientY;el.classList.add('drag');el.setPointerCapture(e.pointerId)};
  el.onpointermove=e=>{if(!down)return;dx=e.clientX-sx;const dy=e.clientY-sy;if(Math.abs(dx)+Math.abs(dy)>6)moved=true;el.style.transform=`translate(${dx}px,${dy*.4}px) rotate(${dx/18}deg)`};
  el.onpointerup=e=>{if(!down)return;down=false;el.classList.remove('drag');
    if(!moved){if(el.classList.toggle('flip')){const w=D.cards[D.i];if(w&&w.ko)speak(w.ko)}return} // 翻到背面时同步朗读一次(必须在任何 await 之前,Android 才算用户手势)
    if(Math.abs(dx)>90)swipe(dx>0);else el.style.transform=''};
}
function swipe(ok){
  const el=document.querySelector('#sa .ctop');if(!el)return;const dir=ok?1:-1;
  el.style.transform=`translate(${dir*600}px,-40px) rotate(${dir*25}deg)`;el.style.opacity='0';
  const w=D.cards[D.i];D.res.push({w,ok});w.mastered=ok;db.put('words',w);
  db.put('reviews',{wordId:w.id,time:Date.now(),ok});S.reviews.push({wordId:w.id,time:Date.now(),ok});S.noConf=0;
  setTimeout(()=>{D.i++;if(D.i>=D.cards.length)go('result');else render()},230);
}
function voice(){
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;const h=document.getElementById('mh'),b=document.getElementById('mb');
  if(!SR)return toast('此浏览器不支持语音识别');
  if(D.rec){D.rec.abort();D.rec=null;h.textContent='点击以启用语音模式';b.classList.remove('on');return}
  const r=new SR();r.lang='ko-KR';D.rec=r;h.textContent='正在连接,点击可取消';b.classList.add('on');
  r.onaudiostart=()=>h.textContent='正在识别,自然读完单词即可';
  r.onresult=e=>{const t=e.results[0][0].transcript;const norm=s=>s.replace(/[\s.,!?~]/g,'');D.rec=null;
    if(norm(t)===norm(D.cards[D.i].ko)){toast('发音正确 ✓');swipe(true)}else{h.textContent=`听到:${t},再试一次`;b.classList.remove('on')}};
  r.onerror=e=>{D.rec=null;b.classList.remove('on');h.textContent=e.error==='not-allowed'?'麦克风权限被拒绝':'没听清,点击重试'};
  r.onend=()=>{if(D.rec){D.rec=null;b.classList.remove('on')}};
  try{r.start()}catch{}
}
function resultView(){
  const ok=D.res.filter(r=>r.ok),no=D.res.filter(r=>!r.ok);const pc=D.res.length?Math.round(ok.length/D.res.length*100):0;
  const txt=`Congratulations · ${md(Date.now())} · Congratulations · ${md(Date.now())} · `;
  const li=l=>l.map(r=>`<div class="wi"><img class="${pc(r.w)}" src="${wurl(r.w)}"><div><b>${esc(r.w.ko)}</b><small>${esc(r.w.zh)}</small></div></div>`).join('');
  return `<div class="center" style="padding-top:20px"><div class="ringtxt"><svg viewBox="0 0 240 240"><defs><path id="rp" d="M120 120m-100 0a100 100 0 1 1 200 0a100 100 0 1 1-200 0"/></defs><text font-size="15" font-weight="800" fill="#9a9a9a" letter-spacing="2"><textPath href="#rp" textLength="620">${txt}</textPath></text></svg><div class="pc">${pc}%</div></div>
  <h2 style="margin:18px 0 4px">${pc===100?'太棒了!这些单词全部记住啦':pc>=50?'不错!继续加油':'没关系,多看几遍就会了'}</h2></div>
  ${ok.length?`<h3 class="sec">学会了!</h3><div class="wlist">${li(ok)}</div>`:''}${no.length?`<h3 class="sec">再看看</h3><div class="wlist">${li(no)}</div>`:''}
  <div class="center" style="margin-top:24px"><button class="pill" data-act="tab" data-v="review">完成</button></div>`;
}
function resultMount(){document.getElementById('view').insertAdjacentHTML('afterbegin','<canvas class="confetti" id="cf" style="position:fixed"></canvas>');confetti()}

// ---------- 个人 ----------
const rowSw=(k,l,on)=>`<div class="row"><span>${l}</span><button class="sw ${on?'on':''}" data-act="sw" data-v="${k}"></button></div>`;
function meView(){
  const sz=S.cacheSize||'—';
  return `<div class="center"><div class="avatar">${esc(S.set.nick.slice(0,1))}</div><input class="nick" id="nick" value="${esc(S.set.nick)}" maxlength="12"><span class="lang">韩语 🇰🇷</span></div>
  <h3 class="sec">学习设置</h3><div class="list">
  <button class="row" data-act="time"><span>学习提醒</span><span class="v">${S.set.remindOn?S.set.remindTime:'未开启'} ${IC.chev.replace('class="i"','class="i" style="width:16px;height:16px"')}</span></button>
  ${rowSw('rev','复习提醒',S.set.revRemind)}
  <button class="row" data-act="voices"><span>发音声音</span><span class="v">${cloudOn()?'云端·'+esc((CV.find(c=>c[0]===cvoice())||CV[0])[1]):esc(S.set.voice||'系统默认')} · ${S.set.rate.toFixed(1)}x ${IC.chev.replace('class="i"','class="i" style="width:16px;height:16px"')}</span></button>
  <div class="row" style="opacity:.5"><span>桌面小组件</span><span class="v">后续</span></div></div>
  <h3 class="sec">应用与账户</h3><div class="list">
  <button class="row" data-act="theme"><span>外观</span><span class="v">${{auto:'跟随系统',light:'浅色',dark:'深色'}[S.set.theme]}</span></button>
  <div class="row"><span>界面语言</span><span class="v">简体中文</span></div>
  <button class="row" data-act="clear"><span>清理缓存</span><span class="v">${sz}</span></button>
  <button class="row" data-act="soon" data-v="账号与同步属于第二阶段"><span>登录或注册</span><span class="v">第二阶段</span></button></div>
  <h3 class="sec">帮助与关于</h3><div class="list">${[['faq','常见问题 FAQs'],['contact','联系与支持'],['idea','功能建议'],['about','关于'],['privacy','隐私政策'],['terms','使用条款']].map(([k,l])=>`<button class="row" data-act="doc" data-v="${k}"><span>${l}</span>${IC.chev.replace('class="i"','class="i" style="width:16px;height:16px;color:var(--mut)"')}</button>`).join('')}</div>`;
}
function meMount(){
  const n=document.getElementById('nick');if(n)n.onchange=()=>{S.set.nick=n.value.trim()||'学习者';saveSet();render()};
  cacheSize().then(s=>{if(S.cacheSize!==s){S.cacheSize=s;if(S.route==='me'){const e=[...document.querySelectorAll('[data-act=clear] .v')][0];if(e)e.textContent=s}}});
}
async function cacheSize(){
  try{let t=0;for(const k of await caches.keys()){const c=await caches.open(k);for(const r of await c.keys()){const rs=await c.match(r);if(rs&&rs.type!=='opaque'){t+=(await rs.clone().blob()).size}}}
    return t>1e6?(t/1e6).toFixed(1)+' MB':Math.round(t/1e3)+' KB'}catch{return '0 KB'}
}
const DOCS={
  faq:['常见问题',[['识别错了怎么办?','在单词确认页点“和你知道的物品名称不一样”,或在日页面点贴纸后改名。'],['数据存在哪里?','只存在这台设备的浏览器里(IndexedDB),不会上传。清理浏览器数据会丢失单词,请留意。'],['没有声音?','朗读使用系统的韩语语音。请在系统里安装韩语语音包。']]],
  contact:['联系与支持','这是自用应用,没有客服渠道。'],idea:['功能建议','把想法记在 SPEC.md 的“阶段”部分即可。'],
  about:['关于','HUHU Stickers v0.1(第一阶段:纯本地)。\n拍下身边的物品,抠成贴纸,学会它的韩语名字。'],
  privacy:['隐私政策','所有照片、单词和设置都只保存在你的设备上。自动识别单词时,会把缩小后的照片发送到识别服务(经 Cloudflare 转给 Anthropic 的模型),仅用于识别,应用不保存。'],terms:['使用条款','仅供个人学习使用,不提供任何担保。']};
function docSheet(k){
  const d=DOCS[k];
  if(k==='faq')sheet(`<h2>${d[0]}</h2>${d[1].map(([q,a])=>`<div class="faq"><b>${q}</b><p>${a}</p></div>`).join('')}`);
  else sheet(`<h2>${d[0]}</h2><div class="doc"><p>${esc(d[1]).replace(/\n/g,'<br>')}</p></div>`);
}
function dlText(){
  const n=`今日已缓存 ${todayN()} 个`;
  if(DL.run)return `下载中 ${DL.done}/${DL.total} · ${n}`;
  if(DL.msg)return `${DL.msg}(本次 ${DL.done}/${DL.total}) · ${n}`;
  return quotaOut()?`今日免费额度用完,明天继续 · ${n}`:`把所有单词的发音存到本机,离线也能听 · ${n}`;
}
function voiceSheet(){
  const vs=koVoices();const cols=['#f9b6c8','#b9d4ff','#a8e0c0','#f6e27a','#d6b8f5','#ffcf9e'];
  const list=[{name:'',label:'系统默认'},...vs.map(v=>({name:v.name,label:v.name}))];
  const cloudRows=CV.map(([id,lab],i)=>`<div class="vrow ${cvoice()===id?'on':''}" data-cv="${id}"><span class="c" style="background:${cols[i]}"></span><b>${lab}</b><button class="try" data-try="${id}">试听</button><span class="rd"></span></div>`).join('');
  sheet(`<h2>发音声音</h2>
  <div class="row" style="padding:6px 0"><span>云端自然语音</span><button class="sw ${cloudOn()?'on':''}" id="cvsw"></button></div>
  <p class="sub" style="margin:0 0 6px">需联网;没缓存的词会先用系统声音,后台下载后下次起用云端声音。失败或离线时自动用系统声音。</p>
  ${cloudRows}
  <div class="row" style="padding:10px 0 2px"><span id="dlt" class="sub">${dlText()}</span><button class="try" id="dlb">${DL.run?'停止':'下载全部发音'}</button></div>
  <h3 class="sec" style="margin-top:14px">备用:系统声音</h3>
  ${list.map((v,i)=>`<button class="vrow ${S.set.voice===v.name?'on':''}" data-v="${esc(v.name)}"><span class="c" style="background:${cols[i%6]}"></span><b>${esc(v.label)}</b><span class="rd"></span></button>`).join('')}
  ${vs.length?'':'<p class="sub center">此设备没有韩语语音,将使用系统默认</p>'}<div style="margin-top:14px">语速 <b id="rv">${S.set.rate.toFixed(1)}x</b></div><input type="range" id="rate" min="0.5" max="1.5" step="0.1" value="${S.set.rate}">`,el=>{
    el.querySelector('#cvsw').onclick=e=>{S.set.cloud=!cloudOn();saveSet();e.currentTarget.classList.toggle('on',S.set.cloud)};
    el.querySelectorAll('.vrow[data-cv]').forEach(r=>r.onclick=e=>{
      const id=r.dataset.cv;
      if(e.target.closest('.try')){speak('안녕하세요',{voice:id,wait:true});return}
      S.set.cvoice=id;S.set.cloud=true;saveSet();el.querySelector('#cvsw').classList.add('on');
      el.querySelectorAll('.vrow[data-cv]').forEach(x=>x.classList.toggle('on',x===r));speak('안녕하세요',{voice:id,wait:true})});
    const upd=()=>{const t=el.querySelector('#dlt'),b=el.querySelector('#dlb');if(!t||!el.isConnected)return;
      t.textContent=dlText();b.textContent=DL.run?'停止':'下载全部发音'};
    el.querySelector('#dlb').onclick=()=>{if(!cloudOn()){toast('请先打开云端自然语音');return}dlAll(upd);setTimeout(upd,0)};
    el.querySelectorAll('.vrow[data-v]').forEach(b=>b.onclick=()=>{S.set.voice=b.dataset.v;S.set.cloud=false;saveSet();el.querySelector('#cvsw').classList.remove('on');sysSpeak('안녕하세요');el.querySelectorAll('.vrow[data-v]').forEach(x=>x.classList.toggle('on',x===b))});
    el.querySelector('#rate').oninput=e=>{S.set.rate=+e.target.value;el.querySelector('#rv').textContent=S.set.rate.toFixed(1)+'x'};
    el.querySelector('#rate').onchange=()=>{saveSet();speak('안녕하세요')};
  });
  const m=document.querySelector('.mask');m.addEventListener('close',()=>render());
}
function timeSheet(){
  const [h0,m0]=S.set.remindTime.split(':').map(Number);const col=(n,v)=>`<div class="wheel">${Array.from({length:n},(_,i)=>`<div data-v="${i}">${String(i).padStart(2,'0')}</div>`).join('')}</div>`;
  sheet(`<h2>学习提醒</h2><div class="wheels">${col(24)}${col(60)}</div><p class="sub center" style="margin:14px 0">提醒只在应用打开或已添加到主屏幕并运行时触发。</p><div class="acts"><button class="pill sm" id="toff" style="background:var(--card2);color:var(--fg)">关闭提醒</button><button class="pill sm" id="tok">确定</button></div>`,el=>{
    const w=el.querySelectorAll('.wheel');w[0].scrollTop=h0*44;w[1].scrollTop=m0*44;
    el.querySelector('#tok').onclick=async()=>{const h=Math.round(w[0].scrollTop/44),m=Math.round(w[1].scrollTop/44);S.set.remindTime=`${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;S.set.remindOn=true;
      if('Notification' in window&&Notification.permission==='default')await Notification.requestPermission();saveSet();closeSheet();render();};
    el.querySelector('#toff').onclick=()=>{S.set.remindOn=false;saveSet();closeSheet();render()};
  });
}
setInterval(async()=>{
  if(!S.set.remindOn||!('Notification' in window)||Notification.permission!=='granted')return;
  const n=new Date(),hm=`${String(n.getHours()).padStart(2,'0')}:${String(n.getMinutes()).padStart(2,'0')}`;
  if(hm===S.set.remindTime&&S.lastRemind!==dkey(n)){S.lastRemind=dkey(n);const r=await navigator.serviceWorker?.ready;(r?r.showNotification('该学韩语啦','拍一个新单词,或复习一下吧'):new Notification('该学韩语啦'))}
},30000);

// ---------- 通用弹层 ----------
function sheet(html,mount,dlg){
  closeSheet();const m=document.createElement('div');m.className='mask'+(dlg?' dlg':'');m.innerHTML=`<div class="sheet">${html}</div>`;
  const t0=performance.now();m.onclick=e=>{if(e.target===m&&performance.now()-t0>400){closeSheet();m.dispatchEvent(new Event('close'))}};$app.appendChild(m);
  // 键盘弹出时把弹层缩到键盘上方,输入框滚进可见区,按钮不被挡住
  const vv=window.visualViewport;
  if(vv){const fit=()=>{m.style.bottom=Math.max(0,window.innerHeight-vv.height-vv.offsetTop)+'px'};fit();vv.addEventListener('resize',fit);vv.addEventListener('scroll',fit);new MutationObserver(()=>{if(!m.isConnected){vv.removeEventListener('resize',fit);vv.removeEventListener('scroll',fit)}}).observe($app,{childList:true})}
  m.addEventListener('focusin',e=>{if(e.target.matches('input,textarea'))setTimeout(()=>e.target.scrollIntoView({block:'center',behavior:'smooth'}),300)});
  mount&&mount(m.querySelector('.sheet'));return m;
}
function closeSheet(){document.querySelectorAll('.mask').forEach(m=>m.remove())}
function confirmDlg(t,body,okL,noL,fn){
  sheet(`<h2>${t}</h2><p class="sub center" style="margin-bottom:18px">${body}</p><div class="acts"><button class="pill sm" style="background:var(--card2);color:var(--fg)" id="n">${noL}</button><button class="pill sm" id="y">${okL}</button></div>`,el=>{
    el.querySelector('#n').onclick=closeSheet;el.querySelector('#y').onclick=()=>{closeSheet();fn()}},true);
}
let O={tab:'all',cat:null,edit:false,sel:new Set()};
const CATCOL={'电子产品':'#b9d4ff','饮食':'#f9c9a6','厨房餐具':'#f6e27a','文具学习':'#bff0c8','家居':'#d6b8f5','衣物配饰':'#f9b6c8','自然动物':'#a8e0c0','玩具':'#ffd1a3','出行':'#c8e3f0','其他':'#d9d9d9'};
function organize(){
  if(!S.words.length)return toast('还没有贴纸');
  O={tab:'all',cat:null,edit:false,sel:new Set()};go('org');
}
function catGroups(){
  const m=new Map();S.words.forEach(w=>{const c=w.cat||'其他';if(!m.has(c))m.set(c,[]);m.get(c).push(w)});
  return [...m].map(([c,ws])=>[c,ws.sort((x,y)=>y.created-x.created)]).sort((x,y)=>y[1].length-x[1].length);
}
function orgView(){
  const ed=O.edit;let title,body='';
  if(O.tab==='albums'&&!O.cat){
    const cg=catGroups();title=`相册 · ${cg.length}`;
    body=`<div class="cats albums">${cg.map(([c,ws])=>{const w=ws[0];return `<button class="cat" style="background:${CATCOL[c]||w.color}" data-act="orgcat" data-v="${esc(c)}"><div><b>${esc(c)}</b><small>${ws.length}个单词</small></div><img class="${pc(w)}" src="${wurl(w)}"></button>`}).join('')}</div>`;
  }else if(O.tab==='albums'){
    const ws=S.words.filter(w=>(w.cat||'其他')===O.cat).sort((x,y)=>y.created-x.created);title=`${O.cat} · ${ws.length}`;
    body=`<div class="gr c3" data-fixed="1">${ws.map(tile).join('')}</div>`;
  }else{
    const g=groups();title=`整理贴纸 · ${S.words.length}`;
    body=[...g].sort((x,y)=>x[0]<y[0]?1:-1).map(([k,ws])=>{const o=[...ws].sort((a,b)=>(a.cell==null?1e9:a.cell)-(b.cell==null?1e9:b.cell)||a.created-b.created||a.id-b.id);
      return `<div class="dh">${md(ws[0].created)} · ${ws.length}</div><div class="gr c3" data-day="${k}">${o.map(tile).join('')}</div>`}).join('');
  }
  const back=`<button class="cbtn" data-act="orgback">${IC.back}</button>`;
  const right=ed?`<button class="donebtn" data-act="orgdone">完成</button>`:`<div style="width:44px"></div>`;
  const seg=O.cat?'':`<div class="seg"><button class="${O.tab==='all'?'on':''}" data-act="orgtab" data-v="all">全部</button><button class="${O.tab==='albums'?'on':''}" data-act="orgtab" data-v="albums">相册</button></div>`;
  const bar=ed?`<div class="selbar"><button data-act="orgall">${orgAll()?'取消全选':'全选'}</button><button class="del" data-act="orgdel" ${O.sel.size?'':'disabled'}>删除(${O.sel.size})</button></div>`:'';
  return `<div style="padding:calc(env(safe-area-inset-top) + 16px) 20px 0"><div class="top">${back}<span class="ttl">${title}</span>${right}</div>${seg}</div>
  <div class="canvas org ${ed?'edit':''} ${O.cat?'':'hasseg'}" id="cv">${body}</div>${bar}`;
}
const orgVisible=()=>[...document.querySelectorAll('#cv .dw')].map(e=>+e.dataset.id);
function orgAll(){const v=orgVisible();return v.length>0&&v.every(id=>O.sel.has(id))}
function orgUpdate(){
  document.querySelectorAll('#cv .dw').forEach(e=>e.classList.toggle('sel',O.sel.has(+e.dataset.id)));
  const b=document.querySelector('.selbar');if(b){b.children[0].textContent=orgAll()?'取消全选':'全选';const d=b.children[1];d.textContent=`删除(${O.sel.size})`;d.disabled=!O.sel.size}
}
function orgMount(){
  document.querySelectorAll('#cv .gr').forEach(gr=>{
    const fixed=!!gr.dataset.fixed;
    dragGrid(gr,{edit:()=>O.edit,drag:()=>O.edit&&!fixed,
      onLong:el=>{O.edit=true;O.sel=new Set([+el.dataset.id]);keepScroll();navigator.vibrate&&navigator.vibrate(15)},
      onTap:el=>{const id=+el.dataset.id;if(O.edit){O.sel.has(id)?O.sel.delete(id):O.sel.add(id);orgUpdate()}else openDetail(S.words.find(w=>w.id===id))},
      onOrder:async ids=>{await saveOrder(ids);keepScroll()}});
  });
  orgUpdate();
}
// 删除:单个和批量走同一条路,保证不留残渣
async function deleteWords(ids){
  const set=new Set(ids.map(Number)),gone=S.words.filter(w=>set.has(w.id));if(!gone.length)return;
  const days=new Set(gone.map(w=>dkey(w.created)));
  for(const w of gone)await db.del('words',w.id);
  for(const r of await db.all('reviews'))if(set.has(r.wordId))await db.del('reviews',r.id); // 复习记录
  S.words=S.words.filter(w=>!set.has(w.id));S.reviews=S.reviews.filter(r=>!set.has(r.wordId));
  gone.forEach(w=>{const u=urls.get(w.id);if(u){URL.revokeObjectURL(u);urls.delete(w.id)}}); // 图片地址
  if(D){D.cards=D.cards.filter(w=>!set.has(w.id));D.res=D.res.filter(x=>!set.has(x.w.id));D.i=Math.min(D.i,D.cards.length);if(!D.cards.length)D=null}
  for(const k of days)await saveOrder(S.words.filter(w=>dkey(w.created)===k).sort((a,b)=>(a.cell==null?1e9:a.cell)-(b.cell==null?1e9:b.cell)||a.created-b.created||a.id-b.id).map(w=>w.id)); // 重新编号,不留空洞
  O.sel=new Set([...O.sel].filter(id=>!set.has(id)));
  if(S.route==='day'&&!S.words.some(x=>dkey(x.created)===S.arg))return go('home');
  if(S.route==='org'){
    if(!S.words.length)return go('home');
    if(O.cat&&!S.words.some(w=>(w.cat||'其他')===O.cat)){O.cat=null;O.edit=false}
  }
  keepScroll();
}

// ---------- 动作分发 ----------
const A={
  tab:v=>go(v),camera:()=>go('camera'),album:()=>document.getElementById('file')?.click(),
  snap,cropok:()=>{if(P&&P.step==='crop')finishPhoto(P.img,P.crop)},day:v=>{S.dayFrom='home';go('day',v)},calday:v=>{S.dayFrom='review';go('day',v)},closetip:()=>{S.tipClosed=1;localStorage.setItem('kfs-tip','1');render()},organize,
  retake:()=>go('camera'),saveW:saveWord,alt:v=>{const c=P.cur.cands&&P.cur.cands[+v];if(!c)return;Object.assign(P.cur,{ko:c.ko,zh:c.zh,rom:c.rom,exk:c.exk,exz:c.exz});render()},rename:openName,
  relayout:async()=>{await saveOrder(shuffle(S.words.filter(w=>dkey(w.created)===S.arg)).map(w=>w.id));render()},
  orgtab:v=>{O.tab=v;O.cat=null;O.edit=false;O.sel=new Set();render()},orgcat:v=>{O.cat=v;O.edit=false;O.sel=new Set();render()},
  orgback:()=>{if(O.cat){O.cat=null;O.edit=false;O.sel=new Set();render()}else go('home')},
  orgdone:()=>{O.edit=false;O.sel=new Set();keepScroll()},
  orgall:()=>{if(orgAll())O.sel=new Set();else orgVisible().forEach(id=>O.sel.add(id));orgUpdate()},
  orgdel:()=>{const n=O.sel.size;if(!n)return;confirmDlg(`删除 ${n} 个单词?`,'会同时删除它们的复习记录,无法恢复。','删除','取消',async()=>{await deleteWords([...O.sel]);toast(`已删除 ${n} 个单词`)})},
  soon:v=>toast(v),cal:v=>{S.calOff+=+v;render()},start:v=>startSheet(v),spk:v=>speak(v),voice,
  deckmenu:()=>sheet(`<div class="list"><button class="row" data-m="1"><span>重新洗牌</span></button><button class="row" data-m="2"><span>退出复习</span></button></div>`,el=>{
    el.onclick=e=>{const b=e.target.closest('[data-m]');if(!b)return;closeSheet();if(b.dataset.m==='2')go('review');else{D.cards=shuffle(D.cards);D.i=0;D.res=[];render()}}}),
  sw:v=>{if(v==='rev'){S.set.revRemind=!S.set.revRemind;if(S.set.revRemind&&'Notification' in window&&Notification.permission==='default')Notification.requestPermission()}saveSet();render()},
  time:timeSheet,voices:voiceSheet,
  theme:()=>sheet(`<h2>外观</h2><div class="list">${[['auto','跟随系统'],['light','浅色'],['dark','深色']].map(([k,l])=>`<button class="row" data-t="${k}"><span>${l}</span><span style="color:var(--acc)">${S.set.theme===k?'✓':''}</span></button>`).join('')}</div>`,el=>{
    el.onclick=e=>{const b=e.target.closest('[data-t]');if(!b)return;S.set.theme=b.dataset.t;saveSet();applyTheme();closeSheet();render()}}),
  clear:()=>confirmDlg('清理缓存?',`将清除离线缓存(约 ${S.cacheSize||'0 KB'}),你的单词和照片不会被删除。`,'清理','以后再说',async()=>{for(const k of await caches.keys())await caches.delete(k);S.cacheSize='0 KB';toast('已清理');render()}),
  doc:docSheet,
};
$app.addEventListener('click',e=>{const b=e.target.closest('[data-act]');if(!b)return;e.stopPropagation();const f=A[b.dataset.act];f&&f(b.dataset.v)});

const VIEWS={org:orgView,home:homeView,camera:camView,cut:cutView,day:dayView,chat:chatView,review:reviewView,deck:()=>D?deckView():'',result:resultView,me:meView};
const MOUNT={org:orgMount,camera:camMount,cut:cutMount,day:dayMount,deck:deckMount,result:resultMount,review:reviewMount,me:meMount};

window.__app={S,go,process,db,render,get P(){return P}};
await load();render();
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
