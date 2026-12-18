const V='kfs-v9',SHELL=['./','index.html','style.css','app.js','db.js','ko.js','sticker.js','config.js','manifest.webmanifest','icon-192.png','icon-512.png','cat-shark.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(self.clients.claim())});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);
  if(u.origin===location.origin){ // 本站:网络优先,失败走缓存
    e.respondWith(fetch(r).then(x=>{if(x.ok){const c=x.clone();caches.open(V).then(k=>k.put(r,c))}return x}).catch(()=>caches.match(r).then(m=>m||caches.match('index.html'))));
  }else{ // CDN(抠图库与模型):缓存优先
    e.respondWith(caches.match(r).then(m=>m||fetch(r).then(x=>{if(x.ok){const c=x.clone();caches.open(V+'-cdn').then(k=>k.put(r,c))}return x})));
  }
});
