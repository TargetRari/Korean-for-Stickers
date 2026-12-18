// 图像处理:把照片缩小成卡片图片,并取一个卡片底色(不做抠图)
export const loadImg=blob=>new Promise((res,rej)=>{const u=URL.createObjectURL(blob);const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=u});
export const toBlob=(c,t='image/png',q)=>new Promise(r=>c.toBlob(r,t,q));
// 照片 → 640x640 方形 JPEG(0.8)+ 卡片底色;crop={sx,sy,s} 是原图上的正方形,不给就取正中间;canvas 供识别使用
export async function photoCard(img,crop,size=640){
  const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,m=Math.min(w,h);
  const cr=crop||{sx:(w-m)/2,sy:(h-m)/2,s:m};
  const c=document.createElement('canvas');c.width=c.height=size;
  const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,size,size);x.drawImage(img,cr.sx,cr.sy,cr.s,cr.s,0,0,size,size);
  const d=x.getImageData(0,0,size,size).data;let r=0,g=0,b=0,n=0;
  for(let i=0;i<d.length;i+=16){r+=d[i];g+=d[i+1];b+=d[i+2];n++}
  n=n||1;return {blob:await toBlob(c,'image/jpeg',.8),canvas:c,color:cardColor(r/n,g/n,b/n)};
}
function cardColor(r,g,b){
  r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b);let h=0,l=(mx+mn)/2,s=0;
  if(mx!==mn){const dd=mx-mn;s=l>.5?dd/(2-mx-mn):dd/(mx+mn);h=mx===r?(g-b)/dd+(g<b?6:0):mx===g?(b-r)/dd+2:(r-g)/dd+4;h*=60}
  return `hsl(${Math.round(h)} ${Math.round(Math.min(s,.4)*100)}% 66%)`;
}
