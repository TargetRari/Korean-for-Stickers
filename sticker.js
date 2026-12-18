// 图像处理:把照片缩小成卡片图片,并取一个卡片底色(不做抠图)
export const loadImg=blob=>new Promise((res,rej)=>{const u=URL.createObjectURL(blob);const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=u});
export const toBlob=(c,t='image/png',q)=>new Promise(r=>c.toBlob(r,t,q));
// 照片 → 长边 ≤800px 的 JPEG(0.8)+ 卡片底色;canvas 供识别使用
export async function photoCard(img,max=800){
  const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,k=Math.min(1,max/Math.max(w,h));
  const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
  const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(img,0,0,c.width,c.height);
  const d=x.getImageData(0,0,c.width,c.height).data;let r=0,g=0,b=0,n=0;
  for(let i=0;i<d.length;i+=16){r+=d[i];g+=d[i+1];b+=d[i+2];n++}
  n=n||1;return {blob:await toBlob(c,'image/jpeg',.8),canvas:c,color:cardColor(r/n,g/n,b/n)};
}
function cardColor(r,g,b){
  r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b);let h=0,l=(mx+mn)/2,s=0;
  if(mx!==mn){const dd=mx-mn;s=l>.5?dd/(2-mx-mn):dd/(mx+mn);h=mx===r?(g-b)/dd+(g<b?6:0):mx===g?(b-r)/dd+2:(r-g)/dd+4;h*=60}
  return `hsl(${Math.round(h)} ${Math.round(Math.min(s,.4)*100)}% 66%)`;
}
