const V='kfs-v14',SHELL=['./','index.html','style.css','app.js','db.js','ko.js','sticker.js','config.js','manifest.webmanifest','icon-192.png','icon-512.png','cat-shark.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))}); // 清掉旧版本和旧的 -cdn 缓存
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);
  if(u.origin!==location.origin)return; // 不再缓存任何跨域资源(只剩识别服务,走网络)
  e.respondWith(fetch(r).then(x=>{if(x.ok){const c=x.clone();caches.open(V).then(k=>k.put(r,c))}return x}).catch(()=>caches.match(r).then(m=>m||caches.match('index.html'))));
});
