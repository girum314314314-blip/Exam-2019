const C='wgss-v7';
const FILES=['exam.html','admin.html','face.js','wolkite.jpeg','Wolkite School_ A Brighter Future.webp','https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js',
 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js',
 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.js',
 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/tiny_face_detector_model-weights_manifest.json',
 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/tiny_face_detector_model.bin',
 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/face_landmark_68_model-weights_manifest.json',
 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/face_landmark_68_model.bin',
 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/face_recognition_model-weights_manifest.json',
 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/face_recognition_model.bin'];
const CDN=['cdn.jsdelivr.net','cdnjs.cloudflare.com','unpkg.com'];
self.addEventListener('install',e=>{self.skipWaiting();
 e.waitUntil(caches.open(C).then(c=>Promise.all(FILES.map(f=>c.add(f).catch(()=>{})))))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('wgss-')&&n!==C).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
 if(e.request.method!=='GET'||(u.origin!==location.origin&&!CDN.includes(u.hostname)))return;
 const saved=()=>caches.match(e.request,{ignoreSearch:u.origin===location.origin});
 const net=fetch(e.request).then(r=>{if(r.ok||r.type==='opaque'){const c=r.clone();caches.open(C).then(x=>x.put(e.request,c))}return r});
 // libraries with a fixed version never change: use the saved copy at once
 if(/@\d+\.\d+\.\d+\//.test(u.pathname)&&CDN.includes(u.hostname)){net.catch(()=>{});
  return e.respondWith(saved().then(r=>r&&r.ok?r:net.catch(()=>r||Response.error())))}
 // use the saved copy when there is no internet, or the network takes over 2.5 seconds
 e.respondWith(Promise.race([net,new Promise((ok,no)=>setTimeout(no,2500))]).catch(()=>saved().then(r=>r||net)));
});
