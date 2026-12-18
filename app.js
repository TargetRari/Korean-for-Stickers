import * as db from './db.js';
import {romanize,DICT,suggest,hasHangul} from './ko.js';
import {WORKER_URL} from './config.js';
import {loadImg,fit,cutout,split,makeSticker,toBlob,preloadModel,refineRegion} from './sticker.js';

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
const S={words:[],reviews:[],set:{nick:'学习者',rate:1,voice:'',theme:'auto',remindOn:false,remindTime:'20:00',revRemind:false},route:'home',arg:null,calOff:0};
const urls=new Map();
const wurl=w=>{if(!urls.has(w.id))urls.set(w.id,URL.createObjectURL(w.img));return urls.get(w.id)};
const dkey=t=>{const d=new Date(t);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const md=t=>{const d=new Date(t);return `${d.getMonth()+1}月${d.getDate()}日`};

function toast(m){$toast.textContent=m;$toast.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>$toast.classList.remove('show'),2200)}
function applyTheme(){document.documentElement.dataset.theme=S.set.theme}
async function load(){
  S.words=await db.all('words');S.reviews=await db.all('reviews');
  const s=await db.getKV('settings',null);if(s)Object.assign(S.set,s);applyTheme();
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
// 必须在点击处理函数里同步调用(中间不能有 await),否则手机浏览器会拒绝播放
function speak(t){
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

// ---------- 路由 ----------
function go(r,arg){stopCam();S.route=r;S.arg=arg;render()}
function render(){
  const full=['camera','cut','day','deck'].includes(S.route);
  const tab={home:'home',day:'home',camera:'home',cut:'home',chat:'chat',review:'review',result:'review',deck:'review',me:'me',sub:'me'}[S.route];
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
    list+=`<button class="daycard" data-act="day" data-v="${k}"><b>${dl}</b>${ws.length?`<span class="n">${ws.length}个单词</span><div class="thumbs">${ws.slice(0,6).map(w=>`<img src="${wurl(w)}">`).join('')}</div>`:`<span class="n sub2">还没有拍摄任何单词呢~ 快看看身边有什么好玩的东西?</span>`}</button>`}
  const tip=S.tipClosed||localStorage.getItem('kfs-tip')?'':`<div class="tip">点击整理贴纸<span class="tx" data-act="closetip">${IC.x.replace('class="i"','class="i" style="width:14px;height:14px"')}</span></div>`;
  return `<div class="hd"><div style="width:44px"></div><div class="hello"><div class="d">${md(now).replace('日','')}</div><div class="g">${greet()}</div><p class="sub">用一个新单词,开启美好的一天</p></div><button class="stackbtn" data-act="organize">${IC.stack}</button>${tip}</div>
  <div class="shutterwrap"><button class="shutter" data-act="camera" aria-label="拍摄"><span class="ring"></span><span class="core"></span></button></div>${list}`;
}

// ---------- 相机 ----------
let stream=null,zoom=1,desk=false;
function stopCam(){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}}
function camView(){
  return `<div class="cam"><video id="vid" playsinline muted autoplay></video><div class="vf"><i></i><i></i><i></i><i></i></div>
  <div class="camhint">请将物体置于框内</div>
  <button class="desk ${desk?'on':''}" data-act="desk">${desk?'桌面模式已开':'试试桌面模式,一次拍下多个物体'}</button>
  <div class="zoom"><button class="zi ${desk?'on':''}" data-act="desk">${IC.desk||'⁂'}</button>${[1,2,4].map(z=>`<button class="${zoom===z?'on':''}" data-act="zoom" data-v="${z}">${z}${z===1?'x':''}</button>`).join('')}</div>
  <div class="camctl"><button class="cbtn big" data-act="tab" data-v="home">${IC.x}</button><button class="shutter sm" data-act="snap" aria-label="拍照"><span class="ring"></span><span class="core"></span></button><button class="cbtn big" data-act="album">${IC.img}</button></div></div>
  <input type="file" id="file" accept="image/*" multiple hidden>`;
}
async function camMount(){
  document.getElementById('file').onchange=e=>{const f=[...e.target.files];if(f.length)process(f[0])};
  try{
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920}},audio:false});
    const v=document.getElementById('vid');if(!v){stopCam();return}v.srcObject=stream;v.style.transform=`scale(${zoom})`;
  }catch(e){
    document.querySelector('.cam').insertAdjacentHTML('beforeend',`<div class="camerr"><div>无法使用相机<br><small>请允许相机权限,或从相册选择照片</small></div><button class="pill sm" data-act="album">从相册选择</button></div>`);
  }
}
function snap(){
  const v=document.getElementById('vid');if(!v||!v.videoWidth)return toast('相机还没准备好');
  const w=v.videoWidth,h=v.videoHeight,cw=w/zoom,ch=h/zoom,c=document.createElement('canvas');c.width=cw;c.height=ch;
  c.getContext('2d').drawImage(v,(w-cw)/2,(h-ch)/2,cw,ch,0,0,cw,ch);toBlob(c,'image/jpeg',.92).then(process);
}

// ---------- 抠图与确认 ----------
let P=null;
async function process(blob){
  stopCam();P={step:'busy',whole:false,parts:[],idx:0,msg:'正在抠图…'};go('cut');
  try{const img=await loadImg(blob);P.photo=fit(img,1024);P.photoUrl=URL.createObjectURL(await toBlob(P.photo,'image/jpeg',.8))}
  catch(e){console.error(e);toast('这张图片无法处理');go('home');return}
  await runCut(false);
}
async function runCut(fresh){
  P.step='busy';P.msg='正在抠图…';render();
  try{
    const r=await cutout(P.photo,p=>{P.msg=`正在抠图… ${Math.round(p*100)}%`;const e=document.getElementById('bmsg');if(e)e.textContent=P.msg},fresh);
    P.cut=r.canvas;P.hist=[];P.brush=null;P.edited=false;P.dirty=false;P.maskE=P.maskR=null;P.z=1;P.tx=P.ty=0;P.method=r.method;P.reason=r.reason;P.parts=desk?split(r.canvas):[r.canvas];P.idx=0;
    P.step='A';render();
  }catch(e){console.error(e);toast('这张图片无法处理');go('home')}
}
function cutView(){
  if(!P)return '';
  if(P.step==='busy')return `<div class="stage"><div class="busy"><div class="spin"></div><div id="bmsg">${P.msg}</div></div></div>`;
  if(P.step==='A')return `<div class="stage"><div class="bgp" style="background-image:url(${P.photoUrl});top:80px;bottom:${P.brush?250:200}px;background-size:contain;background-repeat:no-repeat;filter:brightness(.62) sepia(.55) saturate(.9)"></div>
    <div class="top" style="justify-content:flex-end"><button class="cbtn" data-act="whole" title="识别整张图" style="${P.whole?'color:var(--acc)':''}">${IC.crop}</button></div><div class="tip tipA">点击识别整张图片</div>${P.method==='simple'?`<div class="note"><span>高精度抠图模型没加载成功,用了简易抠图</span><button data-act="retrycut">重试</button></div>`:''}
    <div id="slot" style="position:absolute;left:0;right:0;top:80px;bottom:${P.brush?250:200}px;overflow:hidden"></div>${!P.whole?`<div class="btools" style="bottom:calc(env(safe-area-inset-bottom) + ${P.brush?190:142}px)"><button class="${P.brush==='erase'?'on':''}" data-act="brush" data-v="erase">擦除</button><button class="${P.brush==='restore'?'on':''}" data-act="brush" data-v="restore">恢复</button>${P.brush?`<button class="${P.brush==='move'?'on':''}" data-act="brush" data-v="move">移动</button><button data-act="bundo" ${P.hist&&P.hist.length?'':'disabled'}>撤销</button>`:''}</div>${P.brush?`<div class="btools" style="bottom:calc(env(safe-area-inset-bottom) + 142px)"><input type="range" id="bsz" min="6" max="60" value="${P.bsize||24}" aria-label="笔刷大小"><button data-act="zbtn" data-v="out" aria-label="缩小">−</button><button data-act="zbtn" data-v="in" aria-label="放大">+</button><button data-act="zbtn" data-v="reset" id="zl" style="min-width:52px">${(P.z||1).toFixed(1)}x</button></div>`:''}`:''}
    <div class="stctl" style="bottom:calc(env(safe-area-inset-bottom) + 60px)"><button class="cbtn big" data-act="retake">${IC.undo}</button><button class="cbtn acc" data-act="toB">${IC.ok.replace('width:24px','')}</button><button class="cbtn big" data-act="whole">${IC.crop}</button></div></div>`;
  const w=P.cur;
  return `<div class="stage"><div class="glow"></div><img class="stk" src="${w.url}">
    <div class="lab" style="top:62%">${w.rec==='loading'?'<div class="ko rec"><span class="spin sm"></span>识别中…</div>':''}<div class="ko" ${w.rec==='loading'?'hidden':''}>${esc(w.ko)||'?'}<button data-act="spk" data-v="${esc(w.ko)}" aria-label="发音" style="width:28px;height:28px;display:inline-flex;vertical-align:middle;margin-left:4px">${IC.spk}</button></div>${w.zh&&w.rec!=='loading'?`<div class="zh">${esc(w.zh)}</div>`:''}${w.exk&&w.rec!=='loading'?`<div class="exm">${esc(w.exk)}<br>${esc(w.exz||'')}</div>`:''}</div>
    <div class="stctl" style="bottom:calc(env(safe-area-inset-bottom) + 130px)"><button class="cbtn big" data-act="backA">${IC.undo}</button><button class="cbtn acc" data-act="saveW" ${w.rec==='loading'?'disabled':''}>${IC.ok}</button><button class="cbtn big" data-act="tab" data-v="home">${IC.x}</button></div>
    ${w.cands&&w.cands.length>1&&w.rec!=='loading'?`<div class="alts">${w.cands.map((c,i)=>c.ko===w.ko?'':`<button data-act="alt" data-v="${i}">${esc(c.ko)} · ${esc(c.zh)}</button>`).join('')}</div>`:''}
    <button class="rename" data-act="rename">${IC.pen.replace('class="i"','class="i" style="width:16px;height:16px"')}和你知道的物品名称不一样?点击调整</button>${P.parts.length>1?`<div class="prog" style="position:absolute;top:calc(env(safe-area-inset-top) + 16px);left:50%;transform:translateX(-50%)">${P.idx+1} / ${P.parts.length}</div>`:''}</div>`;
}
function cutMount(){
  if(P&&P.step==='A'){const slot=document.getElementById('slot');if(!slot)return;
    if(P.brush&&!P.whole)return brushMount(slot);
    const src=P.whole?P.photo:P.cut;const c=document.createElement('canvas');c.width=src.width;c.height=src.height;c.getContext('2d').drawImage(src,0,0);
    c.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:contain;max-width:none;max-height:none;filter:drop-shadow(0 0 3px #fff) drop-shadow(0 0 14px #fffa);'+(P.whole?'border-radius:18px':'');slot.appendChild(c);slot.appendChild(outlineCanvas(src,P.whole))}
  if(P&&P.step==='B'&&!P.cur.ko&&!P.cur.asked&&!WORKER_URL){P.cur.asked=true;setTimeout(()=>openName(),350)}
}

// ---------- 手动擦除/恢复笔刷(带缩放/平移) ----------
// 模式 P.brush:'erase' 擦除 | 'restore' 恢复 | 'move' 移动。两根手指永远只缩放/平移,不画。
// P.maskE/P.maskR 记录擦除/恢复过的像素(图像尺寸),供 ✓ 后的边缘精修使用。
const blankLike=c=>{const k=document.createElement('canvas');k.width=c.width;k.height=c.height;return k};
function ensureMasks(){if(!P.maskR)P.maskR=blankLike(P.cut);if(!P.maskE)P.maskE=blankLike(P.cut)}
const snapOf=()=>{const s={};for(const [k,src] of [['c',P.cut],['r',P.maskR],['e',P.maskE]]){const t=blankLike(src);t.getContext('2d').drawImage(src,0,0);s[k]=t}return s};
function putSnap(s){for(const [k,dst] of [['c',P.cut],['r',P.maskR],['e',P.maskE]]){const x=dst.getContext('2d');x.clearRect(0,0,dst.width,dst.height);x.drawImage(s[k],0,0)}}
function brushMount(slot){
  ensureMasks();
  const c=P.cut;c.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:contain;max-width:none;max-height:none';
  const wrap=document.createElement('div');wrap.className='zwrap';wrap.appendChild(c);slot.appendChild(wrap);slot.style.touchAction='none';
  const ring=document.createElement('div');ring.className='bring';ring.hidden=true;slot.appendChild(ring);
  P.z=P.z||1;P.tx=P.tx||0;P.ty=P.ty||0;
  const bs=document.getElementById('bsz');if(bs)bs.oninput=e=>{P.bsize=+e.target.value};
  const apply=()=>{const r=slot.getBoundingClientRect();P.z=Math.min(6,Math.max(1,P.z));
    P.tx=Math.min(0,Math.max(r.width*(1-P.z),P.tx));P.ty=Math.min(0,Math.max(r.height*(1-P.z),P.ty));
    wrap.style.transform=`translate(${P.tx}px,${P.ty}px) scale(${P.z})`;const zl=document.getElementById('zl');if(zl)zl.textContent=P.z.toFixed(1)+'x'};
  // 以屏幕点 (cx,cy)(相对 slot)为中心缩放
  const zoomAt=(cx,cy,f)=>{const z0=P.z;P.z=Math.min(6,Math.max(1,P.z*f));const k=P.z/z0;P.tx=cx-(cx-P.tx)*k;P.ty=cy-(cy-P.ty)*k;apply()};
  P.zoomBtn=v=>{const r=slot.getBoundingClientRect();if(v==='reset'){P.z=1;P.tx=P.ty=0;apply()}else zoomAt(r.width/2,r.height/2,v==='in'?1.5:1/1.5)};
  apply();
  const map=e=>{const r=slot.getBoundingClientRect(),k=Math.min(r.width/c.width,r.height/c.height);
    const px=e.clientX-r.left,py=e.clientY-r.top,wx=(px-P.tx)/P.z,wy=(py-P.ty)/P.z;
    const ox=(r.width-c.width*k)/2,oy=(r.height-c.height*k)/2;return {x:(wx-ox)/k,y:(wy-oy)/k,k:k*P.z,px,py}};
  const path=(x,p,q,rad)=>{x.lineCap=x.lineJoin='round';x.lineWidth=rad*2;x.strokeStyle=x.fillStyle='#fff';x.beginPath();x.moveTo(q.x,q.y);x.lineTo(p.x,p.y);x.stroke();x.beginPath();x.arc(p.x,p.y,rad,0,7);x.fill()};
  const stroke=(p,q)=>{
    const rad=(P.bsize||24)/p.k/2,x=c.getContext('2d'),mr=P.maskR.getContext('2d'),me=P.maskE.getContext('2d');
    if(P.brush==='erase'){x.save();x.globalCompositeOperation='destination-out';path(x,p,q,rad);x.restore();
      path(me,p,q,rad);mr.save();mr.globalCompositeOperation='destination-out';path(mr,p,q,rad);mr.restore()}
    else{const t=blankLike(c),tx=t.getContext('2d');path(tx,p,q,rad);tx.globalCompositeOperation='source-in';tx.drawImage(P.photo,0,0,c.width,c.height);x.drawImage(t,0,0);
      path(mr,p,q,rad);me.save();me.globalCompositeOperation='destination-out';path(me,p,q,rad);me.restore()}
  };
  const showRing=p=>{if(P.brush==='move'){ring.hidden=true;return}const d=P.bsize||24;ring.hidden=false;ring.style.cssText=`width:${d}px;height:${d}px;left:${p.px}px;top:${p.py}px`};
  const ptr=new Map();let painting=null,last=null,pinch=null,ignore=false;
  const lp=e=>{const r=slot.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top}};
  let pe=false,pd=false;
  const cancelStroke=()=>{if(!painting)return;putSnap(painting);P.edited=pe;P.dirty=pd;P.hist.pop();painting=null;last=null;const u=document.querySelector('[data-act=bundo]');if(u)u.disabled=!P.hist.length};
  slot.onpointerdown=e=>{e.preventDefault();try{slot.setPointerCapture(e.pointerId)}catch{}
    ptr.set(e.pointerId,lp(e));
    if(ptr.size>=2){cancelStroke();ignore=true;const [a,b]=[...ptr.values()];pinch={cx:(a.x+b.x)/2,cy:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)||1};ring.hidden=true;return}
    if(ignore)return;
    if(P.brush==='move')return;
    pe=!!P.edited;pd=!!P.dirty;const s=snapOf();(P.hist=P.hist||[]).push(s);if(P.hist.length>12)P.hist.shift();painting=s;P.edited=P.dirty=true;
    const p=map(e);last=p;stroke(p,p);showRing(p);const u=document.querySelector('[data-act=bundo]');if(u)u.disabled=false};
  slot.onpointermove=e=>{
    const prev=ptr.get(e.pointerId),cur=lp(e);if(prev)ptr.set(e.pointerId,cur);
    if(ptr.size>=2&&pinch){const [a,b]=[...ptr.values()];const cx=(a.x+b.x)/2,cy=(a.y+b.y)/2,d=Math.hypot(a.x-b.x,a.y-b.y)||1;
      const z0=P.z;P.z=Math.min(6,Math.max(1,P.z*d/pinch.d));const k=P.z/z0;P.tx=cx-(pinch.cx-P.tx)*k;P.ty=cy-(pinch.cy-P.ty)*k;apply();pinch={cx,cy,d};return}
    if(P.brush==='move'){if(prev&&ptr.size===1){P.tx+=cur.x-prev.x;P.ty+=cur.y-prev.y;apply()}return}
    const p=map(e);showRing(p);if(!painting||ignore)return;stroke(p,last);last=p};
  const up=e=>{ptr.delete(e.pointerId);painting=null;last=null;if(ptr.size<2)pinch=null;if(ptr.size===0)ignore=false};
  slot.onpointerup=up;slot.onpointercancel=up;slot.onpointerleave=()=>{ring.hidden=true};
  slot.onwheel=e=>{e.preventDefault();const r=slot.getBoundingClientRect();zoomAt(e.clientX-r.left,e.clientY-r.top,e.deltaY<0?1.15:1/1.15)};
}
// 轮廓线:从透明度求边缘,用锥形遮罩从一端“画”一圈(见 style.css .outl)
function outlineCanvas(src,whole){
  const s=Math.min(1,600/Math.max(src.width,src.height)),w=Math.max(2,Math.round(src.width*s)),h=Math.max(2,Math.round(src.height*s));
  const c=document.createElement('canvas');c.width=w;c.height=h;c.className='outl';const x=c.getContext('2d');
  if(whole){x.strokeStyle='#fff';x.lineWidth=4;x.beginPath();x.roundRect?x.roundRect(2,2,w-4,h-4,18):x.rect(2,2,w-4,h-4);x.stroke();return c}
  const t=document.createElement('canvas');t.width=w;t.height=h;const tx=t.getContext('2d');tx.drawImage(src,0,0,w,h);
  const d=tx.getImageData(0,0,w,h).data,o=x.createImageData(w,h),R=2;
  const al=(i,j)=>(i<0||j<0||i>=w||j>=h)?0:d[(j*w+i)*4+3];
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    if(al(i,j)<128)continue;
    if(al(i-R,j)<128||al(i+R,j)<128||al(i,j-R)<128||al(i,j+R)<128){const k=(j*w+i)*4;o.data[k]=o.data[k+1]=o.data[k+2]=255;o.data[k+3]=255}
  }
  x.putImageData(o,0,0);return c;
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
async function enterB(){
  const src=P.whole?P.photo:P.parts[P.idx];const st=await makeSticker(src,{whole:P.whole});
  const prev=P.cur;P.cur={blob:st.blob,color:st.color,url:URL.createObjectURL(st.blob),ko:'',zh:''};P.step='B';render();autoName(P.cur,st.canvas||src);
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
  <div class="sug" id="sug"></div><button class="pill" style="width:100%" id="nok">确定</button>`,el=>{
    const h=el.querySelector('#nh'),sg=el.querySelector('#sug'),ok=el.querySelector('#nok');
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
  const d=DICT.find(d=>d[1]===w.ko||d[0]===w.zh);
  const rec={ko:w.ko,zh:w.zh,rom:w.rom||romanize(w.ko),exk:w.exk||'',exz:w.exz||'',img:w.blob,color:w.color,created:Date.now(),cat:d?d[2]:'其他',mastered:false};
  rec.id=await db.put('words',rec);S.words.push(rec);toast('已保存 '+w.ko);
  if(P.idx<P.parts.length-1&&!P.whole){P.idx++;await enterB()}else{P=null;go('day',dkey(Date.now()))}
}

// ---------- 日页面 ----------
function dayView(){
  const ws=S.words.filter(w=>dkey(w.created)===S.arg);const t=ws[0]?md(ws[0].created):(S.arg?md(new Date(S.arg+'T00:00:00')):'');
  return `<div style="padding:calc(env(safe-area-inset-top) + 16px) 20px 0"><div class="top"><button class="cbtn" data-act="tab" data-v="home">${IC.back}</button><span class="ttl">${t} · ${ws.length}个单词</span><button class="cbtn" data-act="relayout">${IC.shuf}</button></div></div>
  <div class="canvas" id="cv">${ws.length?'':`<div class="empty" style="padding-top:120px">${eyes()}还没有拍摄任何单词呢~<br>快看看身边有什么好玩的东西?</div>`}${ws.map((w,i)=>{
    if(w.x==null){w.x=25+(i%2)*50+(Math.random()*8-4);w.y=14+Math.floor(i/2)*26+(Math.random()*6-3);db.put('words',w)}
    return `<div class="dw" data-id="${w.id}" style="left:${w.x}%;top:${w.y}%;transform:translate(-50%,-50%) rotate(${(w.id%7)-3}deg)"><img src="${wurl(w)}"><span class="t">${esc(w.ko)}</span></div>`}).join('')}</div>`;
}
function dayMount(){
  const cv=document.getElementById('cv');if(!cv)return;let cur=null,sx,sy,ox,oy,moved;
  cv.onpointerdown=e=>{const el=e.target.closest('.dw');if(!el)return;cur=el;try{cv.setPointerCapture(e.pointerId)}catch{}sx=e.clientX;sy=e.clientY;
    const w=S.words.find(w=>w.id==el.dataset.id);ox=w.x;oy=w.y;moved=false;el.style.zIndex=5};
  cv.onpointermove=e=>{if(!cur)return;const dx=e.clientX-sx,dy=e.clientY-sy;if(Math.hypot(dx,dy)>12)moved=true;if(!moved)return;
    const r=cv.getBoundingClientRect();cur.style.left=(ox+dx/r.width*100)+'%';cur.style.top=(oy+dy/r.height*100)+'%'};
  cv.onpointercancel=()=>{if(cur){cur.style.zIndex='';cur=null;render()}};
  cv.onpointerup=async e=>{if(!cur)return;const el=cur;cur=null;const w=S.words.find(w=>w.id==el.dataset.id);
    if(moved){w.x=parseFloat(el.style.left);w.y=parseFloat(el.style.top);await db.put('words',w)}else openDetail(w)};
}
function openDetail(w){
  sheet(`<div class="dtl"><img src="${wurl(w)}"><div style="font-size:34px;font-weight:900;margin-top:8px">${esc(w.ko)}</div><div style="color:var(--mut)">/${esc(w.rom)}/</div><div style="font-size:20px;margin-top:4px">${esc(w.zh)}</div>
  ${w.exk?`<div style="margin-top:12px;padding:10px 14px;background:#ffffff12;border-radius:14px;text-align:left"><div style="font-weight:700">${esc(w.exk)}</div><div style="color:var(--mut);font-size:13px;margin-top:2px">${esc(w.exz||'')}</div></div>`:''}
  <div class="acts"><button class="cbtn big" id="ds">${IC.spk}</button><button class="cbtn big" id="dr">${IC.pen}</button><button class="cbtn big" id="dd" style="color:#ff6b6b">${IC.x}</button></div></div>`,el=>{
    el.querySelector('#ds').onclick=()=>speak(w.ko);
    el.querySelector('#dr').onclick=()=>{closeSheet();renameWord(w)};
    el.querySelector('#dd').onclick=()=>{closeSheet();confirmDlg('删除这个单词?','删除后无法恢复。','删除','取消',async()=>{await db.del('words',w.id);S.words=S.words.filter(x=>x.id!==w.id);if(S.route==='day'&&!S.words.some(x=>dkey(x.created)===S.arg))go('home');else render()})};
  });
}
function renameWord(w){
  sheet(`<h2>改名</h2><input class="in" id="nk" value="${esc(w.ko)}"><input class="in" id="nz" value="${esc(w.zh)}"><button class="pill" style="width:100%" id="nok">保存</button>`,el=>{
    el.querySelector('#nok').onclick=async()=>{const k=el.querySelector('#nk').value.trim();if(!k)return toast('韩语不能为空');w.ko=k;w.zh=el.querySelector('#nz').value.trim();w.rom=romanize(k);await db.put('words',w);closeSheet();render()}});
}

// ---------- 对话 ----------
function chatView(){
  const m=new Map();S.words.forEach(w=>{if(!m.has(w.cat))m.set(w.cat,[]);m.get(w.cat).push(w)});
  const cats=[...m].map(([c,ws])=>{const w=ws[ws.length-1];return `<button class="cat" style="background:${w.color}" data-act="soon" data-v="聊聊「${esc(c)}」需要接入大模型(第二阶段)"><div><b>${esc(c)}</b><small>${ws.length}个单词</small></div><img src="${wurl(w)}"></button>`}).join('');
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
  const first=new Date(y,m,1).getDay(),days=new Date(y,m+1,0).getDate();const rv=new Set(S.reviews.map(r=>dkey(r.time)));const today=dkey(Date.now());
  let cells='';for(let i=0;i<first;i++)cells+='<span></span>';
  for(let d=1;d<=days;d++){const k=`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;cells+=`<div class="dd ${rv.has(k)?'rv':''} ${k===today?'td':''}">${d}</div>`}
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
  const card=(w,cls)=>`<div class="fc ${cls}" data-id="${w.id}"><div class="face front" style="background-color:${w.color}"><img src="${wurl(w)}"><div class="k">${esc(w.ko)}</div><div class="r">/${esc(w.rom)}/ <button data-act="spk" data-v="${esc(w.ko)}" style="width:22px;height:22px">${IC.spk}</button></div></div>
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
    if(!moved){el.classList.toggle('flip');return}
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
  const li=l=>l.map(r=>`<div class="wi"><img src="${wurl(r.w)}"><div><b>${esc(r.w.ko)}</b><small>${esc(r.w.zh)}</small></div></div>`).join('');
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
  <button class="row" data-act="voices"><span>发音声音</span><span class="v">${esc(S.set.voice||'系统默认')} · ${S.set.rate.toFixed(1)}x ${IC.chev.replace('class="i"','class="i" style="width:16px;height:16px"')}</span></button>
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
  faq:['常见问题',[['识别错了怎么办?','在贴纸确认页点“和你知道的物品名称不一样”,或在日页面点贴纸后改名。'],['数据存在哪里?','只存在这台设备的浏览器里(IndexedDB),不会上传。清理浏览器数据会丢失单词,请留意。'],['抠图很慢?','首次使用会下载 AI 模型,之后会缓存。离线或下载失败时会自动改用简易抠图。'],['没有声音?','朗读使用系统的韩语语音。请在系统里安装韩语语音包。']]],
  contact:['联系与支持','这是自用应用,没有客服渠道。'],idea:['功能建议','把想法记在 SPEC.md 的“阶段”部分即可。'],
  about:['关于','HUHU Stickers v0.1(第一阶段:纯本地)。\n拍下身边的物品,抠成贴纸,学会它的韩语名字。'],
  privacy:['隐私政策','所有照片、单词和设置都只保存在你的设备上。AI 抠图模型从公共 CDN 下载,抠图在本机完成。自动识别单词时,会把抠好的贴纸缩小后发送到识别服务(经 Cloudflare 转给 Anthropic 的模型),仅用于识别,应用不保存。'],terms:['使用条款','仅供个人学习使用,不提供任何担保。']};
function docSheet(k){
  const d=DOCS[k];
  if(k==='faq')sheet(`<h2>${d[0]}</h2>${d[1].map(([q,a])=>`<div class="faq"><b>${q}</b><p>${a}</p></div>`).join('')}`);
  else sheet(`<h2>${d[0]}</h2><div class="doc"><p>${esc(d[1]).replace(/\n/g,'<br>')}</p></div>`);
}
function voiceSheet(){
  const vs=koVoices();const cols=['#f9b6c8','#b9d4ff','#a8e0c0','#f6e27a','#d6b8f5'];
  const list=[{name:'',label:'系统默认'},...vs.map(v=>({name:v.name,label:v.name}))];
  sheet(`<h2>发音声音</h2>${list.map((v,i)=>`<button class="vrow ${S.set.voice===v.name?'on':''}" data-v="${esc(v.name)}"><span class="c" style="background:${cols[i%5]}"></span><b>${esc(v.label)}</b><span class="rd"></span></button>`).join('')}
  ${vs.length?'':'<p class="sub center">此设备没有韩语语音,将使用系统默认</p>'}<div style="margin-top:14px">语速 <b id="rv">${S.set.rate.toFixed(1)}x</b></div><input type="range" id="rate" min="0.5" max="1.5" step="0.1" value="${S.set.rate}">`,el=>{
    el.querySelectorAll('.vrow').forEach(b=>b.onclick=()=>{S.set.voice=b.dataset.v;saveSet();speak('안녕하세요');el.querySelectorAll('.vrow').forEach(x=>x.classList.toggle('on',x===b))});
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
  const t0=performance.now();m.onclick=e=>{if(e.target===m&&performance.now()-t0>400){closeSheet();m.dispatchEvent(new Event('close'))}};$app.appendChild(m);mount&&mount(m.querySelector('.sheet'));return m;
}
function closeSheet(){document.querySelectorAll('.mask').forEach(m=>m.remove())}
function confirmDlg(t,body,okL,noL,fn){
  sheet(`<h2>${t}</h2><p class="sub center" style="margin-bottom:18px">${body}</p><div class="acts"><button class="pill sm" style="background:var(--card2);color:var(--fg)" id="n">${noL}</button><button class="pill sm" id="y">${okL}</button></div>`,el=>{
    el.querySelector('#n').onclick=closeSheet;el.querySelector('#y').onclick=()=>{closeSheet();fn()}},true);
}
function organize(){
  if(!S.words.length)return toast('还没有贴纸');
  const ws=[...S.words].sort((a,b)=>b.created-a.created);
  sheet(`<h2>整理贴纸 · ${ws.length}</h2><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">${ws.map(w=>`<button data-id="${w.id}" style="background:${w.color};border-radius:18px;padding:8px;color:#111"><img src="${wurl(w)}" style="width:100%;height:80px;object-fit:contain"><div style="font-weight:800;font-size:13px">${esc(w.ko)}</div></button>`).join('')}</div>`,el=>{
    el.onclick=e=>{const b=e.target.closest('[data-id]');if(b){const w=S.words.find(w=>w.id==b.dataset.id);openDetail(w)}}});
}

// ---------- 动作分发 ----------
const A={
  tab:v=>go(v),camera:()=>go('camera'),album:()=>document.getElementById('file')?.click(),
  desk:()=>{desk=!desk;const e=document.querySelector('.desk');e.classList.toggle('on',desk);e.textContent=desk?'桌面模式已开':'试试桌面模式,一次拍下多个物体';document.querySelector('.zi').classList.toggle('on',desk)},
  zoom:v=>{zoom=+v;document.querySelectorAll('.zoom button').forEach(b=>b.classList.toggle('on',b.dataset.v==v));const e=document.getElementById('vid');if(e)e.style.transform=`scale(${zoom})`},
  snap,day:v=>go('day',v),closetip:()=>{S.tipClosed=1;localStorage.setItem('kfs-tip','1');render()},organize,
  retake:()=>go('camera'),whole:()=>{P.whole=!P.whole;render()},toB:async()=>{
    if(P.dirty&&!P.whole){ // 用户画过:按范围重新精修边缘
      const sv=P.step;P.step='busy';P.msg='正在优化边缘…';render();
      try{const r=await refineRegion(P.photo,P.cut,{me:P.maskE,mr:P.maskR,onProgress:p=>{const e=document.getElementById('bmsg');if(e)e.textContent=`正在优化边缘… ${Math.round(p*100)}%`}});
        P.cut=r.canvas;P.refine=r;if(r.mode==='fallback')toast('边缘没能优化,保留你画的范围')}
      catch(e){console.error(e)}
      P.dirty=false;P.hist=[];P.edited=true;P.z=1;P.tx=P.ty=0;
    }
    if(P.edited){P.parts=desk?split(P.cut):[P.cut];P.idx=0;P.edited=false}P.brush=null;enterB()},
  brush:v=>{P.brush=P.brush===v?null:v;if(!P.brush&&P.edited){P.parts=desk?split(P.cut):[P.cut];P.idx=0;P.edited=false}render()},
  zbtn:v=>P.zoomBtn&&P.zoomBtn(v),
  bundo:()=>{const h=P.hist&&P.hist.pop();if(!h)return;putSnap(h);P.edited=P.dirty=true;const u=document.querySelector('[data-act=bundo]');if(u)u.disabled=!P.hist.length},
  backA:()=>{P.step='A';render()},saveW:saveWord,alt:v=>{const c=P.cur.cands&&P.cur.cands[+v];if(!c)return;Object.assign(P.cur,{ko:c.ko,zh:c.zh,rom:c.rom,exk:c.exk,exz:c.exz});render()},rename:openName,
  relayout:()=>{S.words.filter(w=>dkey(w.created)===S.arg).forEach(w=>{w.x=null});render()},
  retrycut:()=>{if(P)runCut(true)},soon:v=>toast(v),cal:v=>{S.calOff+=+v;render()},start:v=>startSheet(v),spk:v=>speak(v),voice,
  deckmenu:()=>sheet(`<div class="list"><button class="row" data-m="1"><span>重新洗牌</span></button><button class="row" data-m="2"><span>退出复习</span></button></div>`,el=>{
    el.onclick=e=>{const b=e.target.closest('[data-m]');if(!b)return;closeSheet();if(b.dataset.m==='2')go('review');else{D.cards=shuffle(D.cards);D.i=0;D.res=[];render()}}}),
  sw:v=>{if(v==='rev'){S.set.revRemind=!S.set.revRemind;if(S.set.revRemind&&'Notification' in window&&Notification.permission==='default')Notification.requestPermission()}saveSet();render()},
  time:timeSheet,voices:voiceSheet,
  theme:()=>sheet(`<h2>外观</h2><div class="list">${[['auto','跟随系统'],['light','浅色'],['dark','深色']].map(([k,l])=>`<button class="row" data-t="${k}"><span>${l}</span><span style="color:var(--acc)">${S.set.theme===k?'✓':''}</span></button>`).join('')}</div>`,el=>{
    el.onclick=e=>{const b=e.target.closest('[data-t]');if(!b)return;S.set.theme=b.dataset.t;saveSet();applyTheme();closeSheet();render()}}),
  clear:()=>confirmDlg('清理缓存?',`将清除离线缓存(约 ${S.cacheSize||'0 KB'}),包括 AI 模型。你的单词和贴纸不会被删除。`,'清理','以后再说',async()=>{for(const k of await caches.keys())await caches.delete(k);S.cacheSize='0 KB';toast('已清理');render()}),
  doc:docSheet,
};
$app.addEventListener('click',e=>{const b=e.target.closest('[data-act]');if(!b)return;e.stopPropagation();const f=A[b.dataset.act];f&&f(b.dataset.v)});

const VIEWS={home:homeView,camera:camView,cut:cutView,day:dayView,chat:chatView,review:reviewView,deck:()=>D?deckView():'',result:resultView,me:meView};
const MOUNT={camera:camMount,cut:cutMount,day:dayMount,deck:deckMount,result:resultMount,review:reviewMount,me:meMount};

window.__app={S,go,process,db,render,get P(){return P}};
await load();render();
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
// 联网且不是流量/省流模式时,空闲后预下载抠图模型,Service Worker 会缓存它
setTimeout(()=>{const c=navigator.connection;if(navigator.onLine&&!(c&&(c.saveData||c.type==='cellular')))preloadModel()},6000);
