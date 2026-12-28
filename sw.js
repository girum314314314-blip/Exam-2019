const C='wgss-v4';
const FILES=['exam.html','admin.html','face.js','wolkite.jpeg','Wolkite School_ A Brighter Future.webp','https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js'];
const CDN=['cdn.jsdelivr.net','cdnjs.cloudflare.com','unpkg.com'];
self.addEventListener('install',e=>{self.skipWaiting();
 e.waitUntil(caches.open(C).then(c=>Promise.all(FILES.map(f=>c.add(f).catch(()=>{})))))});
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
 if(e.request.method!=='GET'||(u.origin!==location.origin&&!CDN.includes(u.hostname)))return;
 const saved=()=>caches.match(e.request,{ignoreSearch:u.origin===location.origin});
 const net=fetch(e.request).then(r=>{if(r.ok||r.type==='opaque'){const c=r.clone();caches.open(C).then(x=>x.put(e.request,c))}return r});
 // use the saved copy when there is no internet, or the network takes over 5 seconds
 e.respondWith(Promise.race([net,new Promise((ok,no)=>setTimeout(no,5000))]).catch(()=>saved().then(r=>r||net)));
});
