const C='rc-v3',LIBS=['cdnjs.cloudflare.com','cdn.jsdelivr.net'];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>Promise.allSettled(['./',
'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css','https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js','https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'].map(u=>c.add(u)))))});
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET')return;
 const page=r.mode==='navigate',lib=LIBS.includes(u.hostname);if(!page&&!lib)return;
 const net=()=>fetch(r).then(x=>{if(x.ok||x.type==='opaque'){const k=x.clone();caches.open(C).then(c=>c.put(r,k))}return x});
 e.respondWith(lib?caches.match(r).then(m=>m||net()):net().catch(()=>caches.match(r,{ignoreSearch:true}).then(m=>m||caches.match('./'))))});
