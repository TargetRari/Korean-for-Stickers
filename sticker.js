// 图像处理：抠图、拆分多物体、加白边、取色
export const loadImg=blob=>new Promise((res,rej)=>{const u=URL.createObjectURL(blob);const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=u});
export const toBlob=(c,t='image/png',q)=>new Promise(r=>c.toBlob(r,t,q));
export function fit(src,max){
  const w=src.naturalWidth||src.width,h=src.naturalHeight||src.height,k=Math.min(1,max/Math.max(w,h));
  const c=document.createElement('canvas');c.width=Math.round(w*k);c.height=Math.round(h*k);
  c.getContext('2d').drawImage(src,0,0,c.width,c.height);return c;
}
let lib;
const LIBURL='https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.5.5/+esm';
async function imgly(fresh){if(fresh)lib=null;return lib||(lib=import(LIBURL).catch(e=>{lib=null;throw e}))}
const lim=(p,ms,tag)=>Promise.race([p,new Promise((_,j)=>setTimeout(()=>j(new Error(tag)),ms))]);
// 后台预下载模型(约 40MB),让 Service Worker 提前缓存;失败不提示
export async function preloadModel(){
  try{const m=await lim(imgly(),30000,'lib-timeout');if(m.preload)await lim(m.preload(),300000,'model-timeout')}catch(e){console.warn('模型预下载失败',e)}
}
// 返回 {canvas, method:'ai'|'simple', reason}。reason:lib=脚本库没加载,model=模型下载/运行失败或超时,empty=没抠掉东西
export async function cutout(photo,onProgress,fresh){
  let reason='';
  try{
    let m;try{m=await lim(imgly(fresh),30000,'lib-timeout')}catch(e){reason='lib';throw e}
    const blob=await toBlob(photo);
    let out;try{
      out=await lim(m.removeBackground(blob,{progress:(k,a,b)=>onProgress&&onProgress(a/b)}),240000,'model-timeout');
    }catch(e){reason='model';throw e}
    const img=await loadImg(out);const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
    c.getContext('2d').drawImage(img,0,0);
    if(opaqueRatio(c)>0.97){reason='empty';throw new Error('nothing removed')}
    const rf=refineAlpha(c);
    return {canvas:rf.canvas,method:'ai',reason:'',stats:rf.stats};
  }catch(e){console.warn('AI 抠图失败,改用简易抠图',reason,e);return {canvas:simpleCut(photo),method:'simple',reason:reason||'model',err:String(e&&e.message||e)}}
}

// ---- 抠图结果的透明度后处理 ----
// a) 对比度曲线:smoothstep(0.35,0.65),让半透明的灰雾变成 0 或 1
// b) 去掉面积很小的连通块(边缘杂点)
// c) 被物体包住的“洞”(如耳机内圈):若洞内平均透明度 <0.6,整块变全透明
// 返回 {canvas, stats:{before,after}},stats 为 {opaque,semi,clear} 像素数
export function alphaStats(c){
  const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let o=0,s=0,t=0;
  for(let i=3;i<d.length;i+=4){const a=d[i];if(a>=230)o++;else if(a<=25)t++;else s++}
  return {opaque:o,semi:s,clear:t};
}
export function refineAlpha(src,{lo=0.35,hi=0.65,holeMax=0.6,minBlob=0.01}={}){
  const W=src.width,H=src.height,N=W*H;
  const out=document.createElement('canvas');out.width=W;out.height=H;const x=out.getContext('2d');x.drawImage(src,0,0);
  const im=x.getImageData(0,0,W,H),d=im.data;
  const before=alphaStats(src);
  const raw=new Float32Array(N),a=new Float32Array(N);
  for(let i=0;i<N;i++){const v=d[i*4+3]/255;raw[i]=v;const t=Math.min(1,Math.max(0,(v-lo)/(hi-lo)));a[i]=t*t*(3-2*t)}
  // 连通域标注(4 邻域),on(i) 决定哪些像素参与
  const label=(on)=>{const L=new Int32Array(N),sizes=[0];let n=0;const st=[];
    for(let i=0;i<N;i++){if(L[i]||!on(i))continue;n++;L[i]=n;st.push(i);let c=0;
      while(st.length){const p=st.pop();c++;const px=p%W;
        if(px>0&&!L[p-1]&&on(p-1)){L[p-1]=n;st.push(p-1)}
        if(px<W-1&&!L[p+1]&&on(p+1)){L[p+1]=n;st.push(p+1)}
        if(p>=W&&!L[p-W]&&on(p-W)){L[p-W]=n;st.push(p-W)}
        if(p<N-W&&!L[p+W]&&on(p+W)){L[p+W]=n;st.push(p+W)}}
      sizes.push(c)}
    return {L,sizes,n}};
  // c) 洞:原始透明度 <0.85 的像素成块,不碰图像边缘的块是“被包住的”
  {const {L,sizes,n}=label(i=>raw[i]<0.85);const sum=new Float64Array(n+1),edge=new Uint8Array(n+1);
    for(let i=0;i<N;i++){const l=L[i];if(!l)continue;sum[l]+=raw[i];const px=i%W,py=(i/W)|0;if(px===0||py===0||px===W-1||py===H-1)edge[l]=1}
    for(let i=0;i<N;i++){const l=L[i];if(l&&!edge[l]&&sum[l]/sizes[l]<holeMax)a[i]=0}}
  // b) 小块:按处理后透明度>0.5 成块,面积 < minBlob*总不透明面积 的清掉
  {const {L,sizes,n}=label(i=>a[i]>0.02);let tot=0;for(let l=1;l<=n;l++)tot+=sizes[l];
    const big=Math.max(...sizes.slice(1),0);const lim=Math.max(30,Math.min(minBlob*tot,big*0.5));
    const rs=new Float64Array(n+1);for(let i=0;i<N;i++)if(L[i])rs[L[i]]+=raw[i];
    // 小块,或者“整体偏透明”(平均原始透明度<0.6)的块,一并清掉;最大的块不动
    for(let i=0;i<N;i++){const l=L[i];if(l&&sizes[l]<big&&(sizes[l]<lim||rs[l]/sizes[l]<holeMax))a[i]=0}}
  for(let i=0;i<N;i++)d[i*4+3]=Math.round(a[i]*255);
  x.putImageData(im,0,0);
  return {canvas:out,stats:{before,after:alphaStats(out)}};
}

// ---- 按用户范围重新精修边缘 ----
// cut:用户当前的抠图(含手动擦除/恢复);me/mr:擦除/恢复过的像素(白=是)。
// 1) 用户范围(cut 不透明处)外扩 ~8% 物体大小 → ROI;2) 裁出 ROI 外接框(+边距)重跑抠图模型;
// 3) 模型透明度 → refineAlpha → 与 ROI 相交;4) 模型在范围内几乎全空/全满 → 退回用户范围+轻微羽化;
// 5) 擦除像素硬写 0,恢复像素硬写 1。颜色一律取原图,输出尺寸不变。
// opts.matte(blob)->Promise<canvas>:测试时可注入;默认走 imgly。
export async function refineRegion(photo,cut,{me,mr,dil=0.08,matte,onProgress}={}){
  const W=cut.width,H=cut.height,N=W*H;
  const cd=cut.getContext('2d').getImageData(0,0,W,H).data;
  const ua=new Float32Array(N);let x0=W,y0=H,x1=-1,y1=-1,cnt=0;
  for(let i=0;i<N;i++){const v=cd[i*4+3]/255;ua[i]=v;if(v>0.5){cnt++;const px=i%W,py=(i/W)|0;if(px<x0)x0=px;if(px>x1)x1=px;if(py<y0)y0=py;if(py>y1)y1=py}}
  const before=alphaStats(cut);
  if(cnt<50)return {canvas:cut,stats:{before,after:before},mode:'empty'};
  const size=Math.max(x1-x0,y1-y0)+1,r=Math.max(2,Math.round(size*dil));
  // ROI:缩小到 ≤256 上做圆形膨胀,再放大成软遮罩
  const k=Math.min(1,256/Math.max(W,H)),w=Math.max(1,Math.round(W*k)),h=Math.max(1,Math.round(H*k)),rr=Math.max(1,Math.round(r*k));
  const sm=document.createElement('canvas');sm.width=w;sm.height=h;const sx=sm.getContext('2d');sx.drawImage(cut,0,0,w,h);
  const sd=sx.getImageData(0,0,w,h).data;let m=new Uint8Array(w*h);for(let i=0;i<w*h;i++)m[i]=sd[i*4+3]>127?1:0;
  const offs=[];for(let dy=-rr;dy<=rr;dy++){const dx=Math.floor(Math.sqrt(rr*rr-dy*dy));offs.push([dy,dx])}
  const dm=new Uint8Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(!m[y*w+x])continue;for(const [dy,dx] of offs){const yy=y+dy;if(yy<0||yy>=h)continue;const a=Math.max(0,x-dx),b=Math.min(w-1,x+dx);for(let xx=a;xx<=b;xx++)dm[yy*w+xx]=1}}
  const rm=document.createElement('canvas');rm.width=w;rm.height=h;{const rx=rm.getContext('2d'),im=rx.createImageData(w,h);for(let i=0;i<w*h;i++){im.data[i*4+3]=dm[i]?255:0}rx.putImageData(im,0,0)}
  const rb=document.createElement('canvas');rb.width=W;rb.height=H;const rbx=rb.getContext('2d');rbx.filter='blur(1.5px)';rbx.drawImage(rm,0,0,W,H);rbx.filter='none';
  const rd=rbx.getImageData(0,0,W,H).data;const roi=new Float32Array(N);for(let i=0;i<N;i++)roi[i]=rd[i*4+3]/255;
  // 裁剪框
  const mg=Math.round(size*0.04);let bx0=W,by0=H,bx1=-1,by1=-1;
  for(let i=0;i<N;i++)if(roi[i]>0.5){const px=i%W,py=(i/W)|0;if(px<bx0)bx0=px;if(px>bx1)bx1=px;if(py<by0)by0=py;if(py>by1)by1=py}
  bx0=Math.max(0,bx0-mg);by0=Math.max(0,by0-mg);bx1=Math.min(W-1,bx1+mg);by1=Math.min(H-1,by1+mg);
  const cw=bx1-bx0+1,ch=by1-by0+1;
  const crop=document.createElement('canvas');crop.width=cw;crop.height=ch;crop.getContext('2d').drawImage(photo,bx0,by0,cw,ch,0,0,cw,ch);
  let mat=null,note='';
  try{
    if(matte)mat=await matte(await toBlob(crop));
    else{const m=await lim(imgly(),30000,'lib-timeout');const o=await lim(m.removeBackground(await toBlob(crop),{progress:(q,a,b)=>onProgress&&onProgress(a/b)}),240000,'model-timeout');const im=await loadImg(o);mat=document.createElement('canvas');mat.width=im.naturalWidth;mat.height=im.naturalHeight;mat.getContext('2d').drawImage(im,0,0)}
  }catch(e){console.warn('区域精修失败',e);note=String(e&&e.message||e)}
  const out=document.createElement('canvas');out.width=W;out.height=H;const ox=out.getContext('2d');ox.drawImage(photo,0,0,W,H);
  const od=ox.getImageData(0,0,W,H),d=od.data;
  const ea=me?me.getContext('2d').getImageData(0,0,W,H).data:null,ra=mr?mr.getContext('2d').getImageData(0,0,W,H).data:null;
  // 模型 alpha(裁剪坐标 → 整图坐标)
  let ma=null,mode='fallback';
  if(mat){
    const mc=document.createElement('canvas');mc.width=cw;mc.height=ch;mc.getContext('2d').drawImage(mat,0,0,cw,ch);
    const rf=refineAlpha(mc).canvas.getContext('2d').getImageData(0,0,cw,ch).data;
    ma=new Float32Array(N);let inR=0,inM=0;
    for(let y=0;y<ch;y++)for(let x=0;x<cw;x++){const i=(y+by0)*W+x+bx0,v=rf[(y*cw+x)*4+3]/255;ma[i]=v;if(ua[i]>0.5){inR++;if(v>0.5)inM++}}
    const frac=inR?inM/inR:0;note=`model/user=${frac.toFixed(2)}`;
    if(frac>=0.08&&frac<=0.97)mode='refined';
  }
  // 兜底用的用户范围:轻微羽化
  let fa=null;if(mode==='fallback'){const fc=document.createElement('canvas');fc.width=W;fc.height=H;const fx=fc.getContext('2d');fx.filter='blur(1px)';fx.drawImage(cut,0,0);fx.filter='none';const f=fx.getImageData(0,0,W,H).data;fa=new Float32Array(N);for(let i=0;i<N;i++)fa[i]=f[i*4+3]/255}
  for(let i=0;i<N;i++){
    let a=mode==='refined'?ma[i]*roi[i]:fa[i];
    if(ea&&ea[i*4+3]>127)a=0;else if(ra&&ra[i*4+3]>127)a=1;
    d[i*4+3]=Math.round(a*255)}
  ox.putImageData(od,0,0);
  return {canvas:out,stats:{before,after:alphaStats(out)},mode,note};
}
function opaqueRatio(c){
  const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;
  for(let i=3;i<d.length;i+=4)if(d[i]>20)n++;return n/(d.length/4);
}
// 兜底：从四边按底色泛洪
function simpleCut(photo){
  const c=document.createElement('canvas');c.width=photo.width;c.height=photo.height;
  const x=c.getContext('2d');x.drawImage(photo,0,0);
  const im=x.getImageData(0,0,c.width,c.height),d=im.data,W=c.width,H=c.height;
  const px=(a,b)=>(b*W+a)*4;let r=0,g=0,b2=0,n=0;
  for(const [a,b] of [[2,2],[W-3,2],[2,H-3],[W-3,H-3],[W>>1,2],[W>>1,H-3],[2,H>>1],[W-3,H>>1]]){const p=px(a,b);r+=d[p];g+=d[p+1];b2+=d[p+2];n++}
  r/=n;g/=n;b2/=n;
  const near=p=>Math.abs(d[p]-r)+Math.abs(d[p+1]-g)+Math.abs(d[p+2]-b2)<90;
  const seen=new Uint8Array(W*H),st=[];
  const push=(a,b)=>{const k=b*W+a;if(!seen[k]&&near(k*4)){seen[k]=1;st.push(k)}};
  for(let a=0;a<W;a++){push(a,0);push(a,H-1)}for(let b=0;b<H;b++){push(0,b);push(W-1,b)}
  while(st.length){const k=st.pop(),a=k%W,b=(k/W)|0;d[k*4+3]=0;
    if(a>0)push(a-1,b);if(a<W-1)push(a+1,b);if(b>0)push(a,b-1);if(b<H-1)push(a,b+1)}
  x.putImageData(im,0,0);return c;
}
// 桌面模式：按连通域拆成多个物体
export function split(c){
  const k=Math.min(1,256/Math.max(c.width,c.height)),w=Math.max(1,Math.round(c.width*k)),h=Math.max(1,Math.round(c.height*k));
  const s=document.createElement('canvas');s.width=w;s.height=h;const sx=s.getContext('2d');sx.drawImage(c,0,0,w,h);
  const d=sx.getImageData(0,0,w,h).data;const lab=new Int32Array(w*h);const boxes=[];
  for(let i=0;i<w*h;i++){if(lab[i]||d[i*4+3]<40)continue;
    const id=boxes.length+1;const st=[i];lab[i]=id;let x0=w,y0=h,x1=0,y1=0,cnt=0;
    while(st.length){const p=st.pop(),a=p%w,b=(p/w)|0;cnt++;if(a<x0)x0=a;if(a>x1)x1=a;if(b<y0)y0=b;if(b>y1)y1=b;
      for(const [da,db] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]){const na=a+da,nb=b+db;if(na<0||nb<0||na>=w||nb>=h)continue;const q=nb*w+na;if(!lab[q]&&d[q*4+3]>=40){lab[q]=id;st.push(q)}}}
    boxes.push({id,x0,y0,x1,y1,cnt})}
  const total=boxes.reduce((a,b)=>a+b.cnt,0)||1;
  // 合并相近的小块：只留面积 ≥ 4%
  const keep=boxes.filter(b=>b.cnt/total>=0.04).sort((a,b)=>a.x0-b.x0);
  if(keep.length<2)return [c];
  return keep.map(b=>{const pad=3;const X=Math.max(0,b.x0-pad)/k,Y=Math.max(0,b.y0-pad)/k,X2=Math.min(w,b.x1+pad)/k,Y2=Math.min(h,b.y1+pad)/k;
    const o=document.createElement('canvas');o.width=Math.round(X2-X);o.height=Math.round(Y2-Y);
    const ox=o.getContext('2d');ox.drawImage(c,X,Y,o.width,o.height,0,0,o.width,o.height);
    // 去掉别的物体的像素
    const mk=document.createElement('canvas');mk.width=w;mk.height=h;const mx=mk.getContext('2d');const md=mx.createImageData(w,h);
    for(let i=0;i<w*h;i++)if(lab[i]===b.id){md.data[i*4+3]=255}mx.putImageData(md,0,0);
    const m2=document.createElement('canvas');m2.width=o.width;m2.height=o.height;const m2x=m2.getContext('2d');
    m2x.filter='blur(2px)';m2x.drawImage(mk,X*k,Y*k,o.width*k,o.height*k,0,0,o.width,o.height);m2x.filter='none';
    ox.globalCompositeOperation='destination-in';ox.drawImage(m2,0,0);return o});
}
// 生成贴纸：裁边、缩放、加粗白描边；返回 {blob,color}
export async function makeSticker(c,{whole=false}={}){
  let src=c;
  const W=c.width,H=c.height;let x0=0,y0=0,x1=W,y1=H;
  if(!whole){
    const d=c.getContext('2d').getImageData(0,0,W,H).data;x0=W;y0=H;x1=0;y1=0;
    for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(d[(y*W+x)*4+3]>20){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y}
    if(x1<=x0||y1<=y0){x0=0;y0=0;x1=W;y1=H}
  }
  const bw=x1-x0,bh=y1-y0,k=Math.min(1,420/Math.max(bw,bh)),w=Math.round(bw*k),h=Math.round(bh*k),pad=20,R=9;
  const o=document.createElement('canvas');o.width=w+pad*2;o.height=h+pad*2;const x=o.getContext('2d');
  let obj=document.createElement('canvas');obj.width=w;obj.height=h;const ox=obj.getContext('2d');
  if(whole){ // 整图：圆角矩形
    ox.beginPath();ox.roundRect(0,0,w,h,Math.min(w,h)*0.08);ox.clip();
  }
  ox.drawImage(src,x0,y0,bw,bh,0,0,w,h);
  const sil=document.createElement('canvas');sil.width=w;sil.height=h;const sx=sil.getContext('2d');
  sx.drawImage(obj,0,0);sx.globalCompositeOperation='source-in';sx.fillStyle='#fff';sx.fillRect(0,0,w,h);
  for(let a=0;a<36;a++){const t=a/36*Math.PI*2;x.drawImage(sil,pad+Math.cos(t)*R,pad+Math.sin(t)*R)}
  x.drawImage(sil,pad,pad);x.drawImage(obj,pad,pad);
  // 取色
  const d2=obj.getContext('2d').getImageData(0,0,w,h).data;let r=0,g=0,b=0,n=0;
  for(let i=0;i<d2.length;i+=16)if(d2[i+3]>200){r+=d2[i];g+=d2[i+1];b+=d2[i+2];n++}
  n=n||1;return {blob:await toBlob(o),color:cardColor(r/n,g/n,b/n)};
}
function cardColor(r,g,b){
  r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b);let h=0,l=(mx+mn)/2,s=0;
  if(mx!==mn){const dd=mx-mn;s=l>.5?dd/(2-mx-mn):dd/(mx+mn);h=mx===r?(g-b)/dd+(g<b?6:0):mx===g?(b-r)/dd+2:(r-g)/dd+4;h*=60}
  return `hsl(${Math.round(h)} ${Math.round(Math.min(s,.4)*100)}% 66%)`;
}
