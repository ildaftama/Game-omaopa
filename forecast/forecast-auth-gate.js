'use strict';
import {getApps,getApp,initializeApp} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,signOut,EmailAuthProvider,reauthenticateWithCredential,updatePassword} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-auth.js';
import {bukaDb,jaga} from './fs-cache.js?v=20261222-fs1';
import {doc,getDoc,getDocs,setDoc,updateDoc,deleteDoc,collection,onSnapshot,writeBatch,serverTimestamp,query,where,orderBy,limit,Timestamp} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js';
const app=getApps().some(a=>a.name==='[DEFAULT]')?getApp():initializeApp({apiKey:'AIzaSyAJ8gae4YgP8FOk1VAA6EC2dFlwhzhV9wg',authDomain:'oma-opa-game.firebaseapp.com',projectId:'oma-opa-game',appId:'1:737187594894:web:07e8fdd4dbb2e5fa903fdf'});
if(/[?&](password|pin|id|loginid)=/.test(location.search))history.replaceState(null,'',location.pathname+location.hash);
// Hemat Firestore (4 Des): cache IndexedDB → buka ulang/muat ulang tab hanya membaca dok yang berubah (bila <30 mnt).
// Tiap tab mandiri sejak 22 Des (fs-cache.js).
const auth=getAuth(app),db=await bukaDb(app),gate=document.getElementById('forecast-access-gate'),root=document.getElementById('forecast-app');
let loaded=false,loading=null,generation=0,roleStop=null,liveStop=null,officeStop=null,boostStop=null,stockStop=null,lostStop=null,lostMStop=null,esbWStop=null,fpStop=null,txStop=null,profStop=null,bundleSha=null,bundleSrc=null,dataStop=null,pendingData=false,pendingCode=false,lastAct=Date.now(),refreshing=false;
// Layar pemuatan (owner 2026-11-23): progres mengikuti tahap yang benar-benar berjalan (akun, unduh
// data per bagian, buka data, modul per file, tampilan). Perkiraan waktu dari pemuatan sebelumnya
// di perangkat ini. Di dalam satu tahap bar tetap bergerak pelan, tapi tidak melewati batas tahapnya.
const FL_KEY='omaopa-load-ms-v1',FL_STEPS=['Memeriksa akun','Mengunduh data penjualan','Membuka data','Memuat modul','Menyiapkan tampilan'];let fl=null;
const nextPaint=()=>new Promise(r=>{let done=false;const go=()=>{if(!done){done=true;r();}};requestAnimationFrame(()=>setTimeout(go,0));setTimeout(go,120);}); // tab belakang: rAF berhenti, jadi ada batas waktu
function flExpected(){try{const a=JSON.parse(localStorage.getItem(FL_KEY)||'[]').filter(Number.isFinite).sort((x,y)=>x-y);return a.length?a[Math.floor(a.length/2)]:null;}catch{return null;}}
function flDraw(){if(!fl)return;const q=id=>document.getElementById(id),el=performance.now()-fl.t0;fl.v=Math.min(fl.cap,fl.v+Math.max(.02,(fl.cap-fl.v)*.035));const p=Math.min(100,fl.v),n=Math.floor(p),fill=q('fl-fill'),bar=q('fl-bar');if(!fill)return;fill.style.transform=`scaleX(${p/100})`;q('fl-pct').textContent=n+'%';bar.setAttribute('aria-valuenow',String(n));
 let left=null;if(p>=25)left=el*(100-p)/p;else if(fl.exp)left=Math.max(2000,fl.exp-el);q('fl-eta').textContent=p>=100?'Selesai':left==null?'Menghitung perkiraan waktu…':left<=1500?(p>=85?'Hampir selesai…':'Sekitar 2 detik lagi'):`Sekitar ${Math.ceil(left/1000)} detik lagi`;q('fl-slow').hidden=!(p<100&&el>Math.max(30000,(fl.exp||0)*1.6));}
function startLoader(){stopLoader();gate.innerHTML=`<div class="forecast-login-card fl-card"><span class="forecast-login-brand">OMA OPA CAKERY</span><h1>Forecast</h1><div class="fl-head"><b id="fl-label">${FL_STEPS[0]}</b><strong id="fl-pct">0%</strong></div><div id="fl-bar" class="fl-bar" role="progressbar" aria-label="Memuat Forecast" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i id="fl-fill"></i></div><div class="fl-meta"><span id="fl-detail">Menghubungkan akun Anda</span><span id="fl-eta">Menghitung perkiraan waktu…</span></div><ol class="fl-steps">${FL_STEPS.map((t,i)=>`<li data-fl="${i}"><i></i><span>${t}</span></li>`).join('')}</ol><p id="fl-slow" class="fl-slow" hidden>Koneksi sedang lambat, data masih dimuat. Halaman ini tidak macet.</p></div>`;fl={t0:performance.now(),v:1,cap:3,exp:flExpected(),timer:setInterval(flDraw,160)};flStage(0,1,3,'Menghubungkan akun Anda');}
function flStage(i,v,cap,detail){if(!fl)return;fl.v=Math.max(fl.v,v);fl.cap=Math.max(fl.v,cap);const l=document.getElementById('fl-label'),d=document.getElementById('fl-detail');if(l)l.textContent=FL_STEPS[i];if(d)d.textContent=detail;gate.querySelectorAll('[data-fl]').forEach(x=>{const n=Number(x.dataset.fl);x.classList.toggle('done',n<i);x.classList.toggle('on',n===i);});flDraw();}
function stopLoader(){if(fl)clearInterval(fl.timer);fl=null;}
async function finishLoader(){if(!fl)return;const ms=performance.now()-fl.t0;fl.v=100;fl.cap=100;gate.querySelectorAll('[data-fl]').forEach(x=>{x.classList.remove('on');x.classList.add('done');});const d=document.getElementById('fl-detail');if(d)d.textContent='Forecast siap dibuka';flDraw();try{const a=JSON.parse(localStorage.getItem(FL_KEY)||'[]').filter(Number.isFinite);a.push(Math.round(ms));localStorage.setItem(FL_KEY,JSON.stringify(a.slice(-5)));}catch{}await new Promise(r=>setTimeout(r,120));stopLoader();}
const privateRef=key=>doc(db,'forecastPlans',key);
const briefRef=key=>doc(db,'forecastBriefs',key);
const globals=['OUTLET_DATA','INSIGHT_DATA','POPULATION_DATA','TRAFFIC_BASELINE_DATA','RADAR_GOOGLE_MAPS_KEY','ANALYSIS_DATA','OUTLET_INTELLIGENCE','FORECAST_EVALUATION','FORECAST_REALIZED_PRICES','PERFORMANCE_SUMMARY','WASTE_ESB_SUMMARY','REVENUE_VALIDATION','REVENUE_TREND_2026','REVENUE_TREND_2025','DATA_SOURCES','ORDERS_SUMMARY','NETWORK_PRODUCTS','FORECAST_HISTORY','FORECAST_HISTORY_REVENUE','DAILY_RECAP_SUMMARY','CUSTOMER_DEMOGRAPHICS','FORECAST_MODEL_SPLIT','STOCK_DAILY','WASTE_LOST_ITEMS'];
async function unpack(p){
 if(p.schemaVersion!==2||!Array.isArray(p.chunks)||!p.chunks.length||p.chunks.length>10||p.chunks.some(s=>typeof s!=='string'||s.length>700000)||!/^\w{64}$/.test(p.sha256))throw Error('package');
 const bytes=Uint8Array.from(atob(p.chunks.join('')),c=>c.charCodeAt(0)),raw=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');if(hash!==p.sha256)throw Error('checksum');
 const bundle=JSON.parse(new TextDecoder().decode(raw));if(bundle.schemaVersion!==1||!bundle.globals||!bundle.files?.['pcs-sales.json']||!bundle.files?.['pcs-orders.json'])throw Error('bundle');return bundle;
}
// Forecaster-only accounts load a separate, non-financial manifest (forecastBriefs) instead
// of the full private bundle — same gzip/sha256 mechanism, a smaller set of globals/files.
// Omzet hari berjalan per jam: dokumen kecil terpisah, dibaca setelah web terbuka dan ikut berubah saat ada tarikan baru.
async function decodeLive(d,kind='intraday-live'){const bytes=Uint8Array.from(atob(d.payload),c=>c.charCodeAt(0)),raw=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');if(hash!==d.sha256)throw Error('checksum');const x=JSON.parse(new TextDecoder().decode(raw));if(x.kind!==kind||(kind==='intraday-live'&&!Array.isArray(x.rows)))throw Error('live');return x;}
function watchLive(){dataStop?.();dataStop=bundleSrc?onSnapshot(bundleSrc.ref(bundleSrc.key),s=>{const sha=s.exists()?s.data().sha256:null;if(sha&&sha!==bundleSha)pendingData=true;},()=>{}):null;liveStop?.();liveStop=onSnapshot(privateRef('reference_0000000000000000_0'),async s=>{if(!s.exists())return;try{window.ForecastLiveIntraday=await decodeLive(s.data());window.dispatchEvent(new Event('forecast-intraday'));}catch{}},()=>{});officeStop?.();officeStop=onSnapshot(privateRef('reference_0000000000000001_0'),async s=>{if(!s.exists())return;try{window.ForecastOfficeData=await decodeLive(s.data(),'office');window.dispatchEvent(new Event('forecast-office-data'));}catch{}},()=>{});boostStop?.();boostStop=onSnapshot(privateRef('reference_0000000000000002_0'),async s=>{if(!s.exists())return;try{window.ForecastStockBoost=await decodeLive(s.data(),'stock-boost');window.dispatchEvent(new Event('forecast-operations-changed'));}catch{}},()=>{});stockStop?.();stockStop=onSnapshot(privateRef('reference_0000000000000003_0'),async s=>{if(!s.exists())return;try{window.ForecastStockLive=await decodeLive(s.data(),'stock-live');window.dispatchEvent(new Event('forecast-stock-live'));}catch{}},()=>{});profStop?.();profStop=onSnapshot(privateRef('reference_0000000000000004_0'),async s=>{if(!s.exists())return;try{window.ForecastHourProfile=await decodeLive(s.data(),'hour-profile');window.dispatchEvent(new Event('forecast-stock-live'));}catch{}},()=>{});lostStop?.();lostStop=onSnapshot(privateRef('reference_0000000000000005_0'),async s=>{if(!s.exists())return;try{window.ForecastLostDaily=await decodeLive(s.data(),'lost-daily');window.dispatchEvent(new Event('forecast-lost-daily'));}catch{}},()=>{});lostMStop?.();lostMStop=onSnapshot(privateRef('reference_0000000000000006_0'),async s=>{if(!s.exists())return;try{window.ForecastLostMonthly=await decodeLive(s.data(),'lost-monthly');window.dispatchEvent(new Event('forecast-lost-daily'));}catch{}},()=>{});esbWStop?.();esbWStop=onSnapshot(privateRef('reference_0000000000000008_0'),async s=>{if(!s.exists())return;try{window.ForecastEsbWaste=await decodeLive(s.data(),'esb-waste');window.dispatchEvent(new Event('forecast-esb-waste'));}catch{}},()=>{});fpStop?.();fpStop=onSnapshot(privateRef('reference_0000000000000009_0'),async s=>{if(!s.exists())return;try{window.ForecastFactoryProd=await decodeLive(s.data(),'factory-prod');window.dispatchEvent(new Event('forecast-factory-prod'));}catch{}},()=>{});txStop?.();txStop=onSnapshot(privateRef('reference_0000000000000007_0'),async s=>{if(!s.exists())return;try{window.ForecastTransactions=await decodeLive(s.data(),'transactions');window.dispatchEvent(new Event('forecast-transactions'));}catch{}},()=>{});}
const officeClient=Math.random().toString(36).slice(2,12);
window.ForecastOfficeControl={listen(cb){return onSnapshot(collection(db,'officeState'),snap=>{snap.docChanges().forEach(c=>{if(c.type==='removed'||c.doc.metadata.hasPendingWrites)return;const d=c.doc.data();cb({id:c.doc.id,act:d.act,x:d.x,y:d.y,at:d.at?.toMillis?.()||0,own:d.cid===officeClient});});},()=>{});},send(id,act,x,y){if(!auth.currentUser)return;setDoc(doc(db,'officeState',id),{act,x,y,at:serverTimestamp(),by:auth.currentUser.uid,cid:officeClient}).catch(()=>{});}};
// Pola jual per jam (owner 2026-11-26): diunggah manajer dari hasil olah transaksi ESB, dibaca tab Stok & Transfer.
// Riwayat lost sales harian (owner 2026-11-27): dokumen privat _5, diisi riwayat transaksi lalu otomatis tiap malam.
window.ForecastSaveLostDaily=async doc=>{const uid=auth.currentUser?.uid;if(!uid||!window.ForecastRolePolicy.manager(window.ForecastAuth?.role))throw Error('role');if(!(doc?.kind==='lost-daily'&&doc.days)&&!(doc?.kind==='lost-monthly'&&doc.months))throw Error('format');const raw=new TextEncoder().encode(JSON.stringify(doc)),gz=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()),sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');let bin='';for(const b of gz)bin+=String.fromCharCode(b);await setDoc(privateRef(doc.kind==='lost-monthly'?'reference_0000000000000006_0':'reference_0000000000000005_0'),{schemaVersion:2,kind:'reference-chunk',payload:btoa(bin),sha256,updatedAt:serverTimestamp(),updatedBy:uid});return gz.length;};
window.ForecastSaveHourProfile=async prof=>{const uid=auth.currentUser?.uid;if(!uid||!window.ForecastRolePolicy.manager(window.ForecastAuth?.role))throw Error('role');if(prof?.kind!=='hour-profile'||!prof.outlets)throw Error('format');const raw=new TextEncoder().encode(JSON.stringify(prof)),gz=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()),sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');let bin='';for(const b of gz)bin+=String.fromCharCode(b);await setDoc(privateRef('reference_0000000000000004_0'),{schemaVersion:2,kind:'reference-chunk',payload:btoa(bin),sha256,updatedAt:serverTimestamp(),updatedBy:uid});return gz.length;};
window.ForecastOfficeSaveLink=async sheetId=>{const cur=window.ForecastOfficeData,uid=auth.currentUser?.uid;if(!cur||!uid||!window.ForecastRolePolicy.manager(window.ForecastAuth?.role))throw Error('role');const raw=new TextEncoder().encode(JSON.stringify({...cur,sheetId,scheduleOk:null,updatedAt:new Date().toISOString()})),gz=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()),sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');let bin='';for(const b of gz)bin+=String.fromCharCode(b);const batch=writeBatch(db);batch.set(doc(collection(db,'forecastChangeLog')),{type:'settings',summary:'Link jadwal forecaster diubah',changes:[],by:uid,byName:myName(),role:myRole(),at:serverTimestamp(),expireAt:Timestamp.fromMillis(Date.now()+90*864e5)});batch.set(privateRef('reference_0000000000000001_0'),{schemaVersion:2,kind:'reference-chunk',payload:btoa(bin),sha256,updatedAt:serverTimestamp(),updatedBy:uid});await batch.commit();};
// Audit performa 2026-11-27: catat lama tiap tahap muat (window.__loadT, ms sejak halaman dibuka).
const LT=k=>{(window.__loadT||(window.__loadT={}))[k]=Math.round(performance.now());};
async function loadPrivate(role){
 LT('privateStart');
 const lean=window.ForecastRolePolicy.forecasterOnly(role),ref=lean?briefRef:privateRef,key=lean?'forecaster_current':'reference_current';
 flStage(1,5,7,'Mengambil daftar data');const manifest=await getDoc(ref(key));LT('manifest');if(!manifest.exists())throw Error('missing-private-data');const m=manifest.data();bundleSha=m.sha256;bundleSrc={ref,key};
 let got=0;const total=m.chunks.length;flStage(1,7,7+11/Math.max(total,1),`Bagian 0 dari ${total}`);const chunks=await Promise.all(m.chunks.map(k=>getDoc(ref(k)).then(x=>{got++;flStage(1,7+11*got/total,7+11*Math.min(total,got+1)/total,`Bagian ${got} dari ${total}`);return x;})));LT('chunks');if(chunks.some(s=>!s.exists()))throw Error('missing-chunk');flStage(2,18,22,'Memeriksa dan membuka data');await nextPaint();
 const bundle=await unpack({...m,chunks:chunks.map(s=>s.data().payload)});LT('unpack');
 for(const name of globals)if(Object.hasOwn(bundle.globals,name))window[name]=bundle.globals[name];window.ForecastSecureData=bundle.files;window.ForecastStudy=bundle.study;
}
function importer(){const card=gate.querySelector('.forecast-login-card');if(!window.ForecastRolePolicy.manager(window.ForecastAuth?.role)||!card)return;card.insertAdjacentHTML('beforeend','<p>Data privat belum tersedia.</p><button type="button" data-private-import>Pilih paket data privat</button><input id="private-package" type="file" accept=".json" hidden><span id="private-import-status" role="status"></span>');}
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Login: metode lama (nomor HP + PIN) tetap ada. Akun baru memakai ID + password, dan bisa daftar
// sendiri; akun yang daftar sendiri menunggu persetujuan Master (owner 2026-11-24).
// Tab login terakhir diingat di perangkat ini.
// Owner 2026-11-24: login nomor HP ditutup, kecuali akun Master pemilik. Form nomor HP disembunyikan.
let loginMode='id',registering=null;
const PHONE_OK=['zeSmuwnL7NfllJPKcw1eYhCwpdl1'];
const FU_DOMAIN='forecast.omaopa.fun',idEmail=id=>String(id).trim().toLowerCase()+'@'+FU_DOMAIN;
const idOk=id=>/^[a-z0-9][a-z0-9._-]{2,29}$/.test(String(id).trim().toLowerCase());
const passOk=p=>typeof p==='string'&&p.length>=8&&p.length<=64&&/[a-zA-Z]/.test(p)&&/[0-9]/.test(p);
function loginForm(){
 const tabs=`<div class="fg-modes" role="tablist">${[['phone','Nomor HP & PIN'],['id','ID & password']].map(([k,l])=>`<button type="button" role="tab" class="${loginMode===k?'on':''}" aria-selected="${loginMode===k}" data-login-mode="${k}">${l}</button>`).join('')}</div>`;
 const st='<span id="forecast-login-status" role="status"></span>';
 if(loginMode==='register')return `<form id="forecast-register" class="fg-form" method="post" action="javascript:void 0"><label>ID<input name="loginid" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30" required></label><small class="fg-hint">3–30 huruf kecil, angka, titik, garis bawah, atau strip.</small><label>Nama<input name="name" autocomplete="name" maxlength="40" required></label><label>Password<span class="fa-pw"><input name="password" type="password" autocomplete="new-password" minlength="8" maxlength="64" required><button type="button" class="fa-eye" data-pw-toggle aria-label="Tampilkan password" aria-pressed="false">Lihat</button></span></label><small class="fg-hint">Minimal 8 karakter, campuran huruf dan angka.</small><label>Ulangi password<span class="fa-pw"><input name="password2" type="password" autocomplete="new-password" minlength="8" maxlength="64" required><button type="button" class="fa-eye" data-pw-toggle aria-label="Tampilkan password" aria-pressed="false">Lihat</button></span></label><button type="submit">Daftar</button>${st}<button type="button" class="forecast-login-secondary" data-login-mode="id">Sudah punya akun? Masuk</button></form>`;
 if(loginMode==='id')return `<form id="forecast-login-id" class="fg-form" method="post" action="javascript:void 0"><label>ID<input name="loginid" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30" required></label><label>Password<span class="fa-pw"><input name="password" type="password" autocomplete="current-password" maxlength="64" required><button type="button" class="fa-eye" data-pw-toggle aria-label="Tampilkan password" aria-pressed="false">Lihat</button></span></label><button type="submit">Masuk</button>${st}<button type="button" class="forecast-login-secondary" data-login-mode="register">Daftar akun baru</button><button type="button" class="fg-link" data-login-mode="phone">Masuk dengan nomor HP (khusus akun Master)</button></form>`;
 return `<p class="fg-note">Khusus akun Master. Akun lain masuk dengan ID & password.</p><form id="forecast-login" class="fg-form" method="post" action="javascript:void 0"><label>Nomor HP<input name="phone" autocomplete="username" inputmode="tel" required></label><label>PIN<input name="pin" type="password" autocomplete="current-password" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" required></label><button type="submit">Masuk</button>${st}<button type="button" class="fg-link" data-login-mode="id">Kembali ke login ID</button></form>`;
}
function locked(message,login=false){stopLoader();root.hidden=true;gate.hidden=false;gate.innerHTML=`<div class="forecast-login-card"><span class="forecast-login-brand">OMA OPA CAKERY</span><h1>Forecast</h1><p>${esc(loginMode==='register'&&login?'Daftar akun Forecast. Akun aktif setelah disetujui Master.':message)}</p>${login?loginForm():'<button type="button" data-gate-retry>Coba lagi</button>'}${auth.currentUser?'<button class="forecast-login-secondary" type="button" data-gate-signout>Ganti akun</button>':''}<small>Khusus akun tim Forecast.</small></div>`;}
// Peran akun: akun lama dari staff/{uid}, akun ID dari forecastUsers/{uid}.
async function resolveRole(user){
 if(!String(user.email||'').endsWith('@'+FU_DOMAIN)){const s=await getDoc(doc(db,'staff',user.uid));return {src:'staff',role:s.exists()?s.data():null,raw:null};}
 const s=await getDoc(doc(db,'forecastUsers',user.uid)),d=s.exists()?s.data():null;return {src:'forecastUsers',role:window.ForecastRolePolicy.fromUser(d),raw:d};
}
const roleOf=(src,d)=>src==='staff'?d:window.ForecastRolePolicy.fromUser(d);
function deniedText(r){const st=r.raw?.status;if(st==='active'&&r.raw?.role==='marketing')return 'Akun ini khusus halaman Marketing (omaopa.fun/marketing).';return st==='pending'?'Akun Anda sudah terdaftar dan sedang menunggu persetujuan Master.':st==='disabled'?'Akun ini dinonaktifkan Master.':r.src==='forecastUsers'?'Akun ini belum punya peran. Hubungi Master.':'Akun ini belum memiliki akses ke halaman Forecast.';}
// Unduh modul bersamaan dengan data setelah akses terverifikasi. Hanya mengunduh, belum dijalankan.
function preloadApp(){for(const tag of document.querySelectorAll('script[data-forecast-src]')){const l=document.createElement('link');l.rel='preload';l.as='script';l.href=tag.dataset.forecastSrc;document.head.appendChild(l);}}
async function loadApp(){if(loaded)return;if(loading)return loading;loading=(async()=>{const tags=[...document.querySelectorAll('script[data-forecast-src]')],N=tags.length,M=Math.max(N-1,1);let done=0;flStage(3,22,22+56/M,`Modul 0 dari ${N-1}`);await nextPaint();await Promise.all(tags.map(tag=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=tag.dataset.forecastSrc;s.async=false;s.onload=()=>{(window.__scriptT||(window.__scriptT=[])).push([tag.dataset.forecastSrc.split('?')[0],Math.round(performance.now())]);done++;if(done>=N-1)flStage(4,78,99,'Menyusun dashboard, mohon tunggu');else flStage(3,22+56*done/M,22+56*(done+1)/M,`Modul ${done} dari ${N-1}`);resolve();};s.onerror=()=>reject(Error('load'));document.head.appendChild(s);})));loaded=true;})();return loading;}
onAuthStateChanged(auth,async user=>{const run=++generation;
 // Firebase bisa memanggil callback ini lebih dari sekali saat baru login (mis. hasil
 // pemeriksaan sesi tersimpan yang telat selesai). Kalau kejadiannya user=null padahal
 // sebelumnya sempat ada user (bukan pemuatan halaman pertama kali), tunggu sebentar lalu cek
 // ulang auth.currentUser langsung -- kalau ternyata masih login, abaikan gema basi ini supaya
 // tidak menampilkan form login lagi padahal baru saja berhasil masuk.
 if(!user&&generation>1){await new Promise(r=>setTimeout(r,300));if(run!==generation)return;if(auth.currentUser)user=auth.currentUser;}
 roleStop?.();dataStop?.();dataStop=null;pendingData=false;liveStop?.();liveStop=null;officeStop?.();officeStop=null;boostStop?.();boostStop=null;stockStop?.();stockStop=null;lostStop?.();lostStop=null;lostMStop?.();lostMStop=null;esbWStop?.();esbWStop=null;fpStop?.();fpStop=null;txStop?.();txStop=null;profStop?.();profStop=null;delete window.ForecastStockLive;delete window.ForecastHourProfile;delete window.ForecastStockBoost;delete window.ForecastLiveIntraday;delete window.ForecastOfficeData;root.hidden=true;gate.hidden=false;
 if(loaded){location.reload();return;}
 if(!user){locked('Masuk untuk membuka perencanaan dan data outlet.',true);return;}
 startLoader();
 try{flStage(0,2,5,'Memeriksa hak akses');if(registering)await registering.catch(()=>{});const r=await jaga(resolveRole(user));if(run!==generation)return;const role=r.role;
  if(r.src==='staff'&&!PHONE_OK.includes(user.uid)){locked('Login nomor HP sudah ditutup. Silakan masuk dengan ID & password dari Master.');return;}
  if(!window.ForecastRolePolicy.member(role)){locked(deniedText(r));return;}
  // Akun CS hanya memakai halaman Pesanan CS.
  if(window.ForecastRolePolicy.csOnly?.(role)){location.replace('cs.html');return;}
  window.ForecastAuth={uid:user.uid,role,source:r.src};roleStop=onSnapshot(doc(db,r.src,user.uid),s=>{const d=s.exists()?s.data():null,next=roleOf(r.src,d);if(!window.ForecastRolePolicy.member(next)){root.hidden=true;gate.hidden=false;locked(r.src==='staff'?'Akses akun ini sudah dinonaktifkan.':deniedText({src:r.src,raw:d}));}else if(r.src!=='staff'&&next.fu!==window.ForecastAuth.role?.fu)location.reload();},()=>{root.hidden=true;locked('Akses akun belum dapat diperiksa. Muat ulang halaman.');});
  LT('role');preloadApp();await loadPrivate(role);await loadApp();LT('scripts');if(run!==generation)return;await finishLoader();LT('finish');if(run!==generation)return;gate.hidden=true;root.hidden=false;watchLive();startPresence();accountButton();
 }catch(e){if(run===generation){locked(e.message==='missing-private-data'?'Akun terverifikasi. Data privat sedang disiapkan.':'Data belum dapat dibuka. Periksa koneksi dan coba lagi.');importer();}}
});
gate.addEventListener('submit',async e=>{const form=e.target,fid=form.getAttribute('id');if(!['forecast-login','forecast-login-id','forecast-register'].includes(fid))return;e.preventDefault();const button=form.querySelector('button[type=submit]'),status=document.getElementById('forecast-login-status'),say=m=>{status.textContent=m;};
 if(fid==='forecast-login'){let phone=form.elements.phone.value.replace(/\D/g,'');if(phone.startsWith('0'))phone='62'+phone.slice(1);else if(phone.startsWith('8'))phone='62'+phone;button.disabled=true;say('Memeriksa akun…');try{await signInWithEmailAndPassword(auth,phone+'@phone.omaopa.fun',form.elements.pin.value);}catch{say('Nomor HP atau PIN tidak cocok, atau koneksi sedang bermasalah.');button.disabled=false;}return;}
 const id=form.elements.loginid.value.trim().toLowerCase(),pw=form.elements.password.value;
 if(fid==='forecast-login-id'){if(!idOk(id)){say('ID tidak dikenal.');return;}button.disabled=true;say('Memeriksa akun…');try{await signInWithEmailAndPassword(auth,idEmail(id),pw);}catch{say('ID atau password tidak cocok, atau koneksi sedang bermasalah.');button.disabled=false;}return;}
 const name=form.elements.name.value.trim();
 if(!idOk(id))return say('ID harus 3–30 karakter: huruf kecil, angka, titik, garis bawah, atau strip.');
 if(name.length<2)return say('Isi nama minimal 2 huruf.');
 if(!passOk(pw))return say('Password minimal 8 karakter dan harus berisi huruf dan angka.');
 if(pw!==form.elements.password2.value)return say('Ulangi password belum sama.');
 button.disabled=true;say('Mendaftarkan akun…');
 registering=(async()=>{const c=await createUserWithEmailAndPassword(auth,idEmail(id),pw);await setDoc(doc(db,'forecastUsers',c.user.uid),{id,name,status:'pending',role:'',createdAt:serverTimestamp()});})();
 try{await registering;loginMode='id';}catch(err){say(err?.code==='auth/email-already-in-use'?'ID ini sudah dipakai. Pilih ID lain.':'Pendaftaran belum berhasil. Periksa koneksi lalu coba lagi.');button.disabled=false;}finally{registering=null;}
});
gate.addEventListener('click',e=>{const lm=e.target.closest('[data-login-mode]');if(lm){loginMode=lm.dataset.loginMode;locked('Masuk untuk membuka perencanaan dan data outlet.',true);gate.querySelector('input')?.focus();return;}if(e.target.closest('[data-gate-signout]')){beat(false).finally(()=>signOut(auth));}if(e.target.closest('[data-gate-retry]'))location.reload();if(e.target.closest('[data-private-import]'))document.getElementById('private-package').click();});
gate.addEventListener('change',async e=>{if(e.target.id!=='private-package'||!e.target.files[0])return;const status=document.getElementById('private-import-status');try{
 if(!window.ForecastRolePolicy.manager(window.ForecastAuth?.role)||!auth.currentUser)throw Error('role');status.textContent='Memeriksa paket…';const p=JSON.parse(await e.target.files[0].text());await unpack(p);
 const batch=writeBatch(db),keys=p.chunks.map((payload,i)=>{const key='reference_'+p.sha256.slice(0,16)+'_'+i;batch.set(privateRef(key),{schemaVersion:2,kind:'reference-chunk',payload,sha256:p.sha256,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});return key;});
 batch.set(privateRef('reference_current'),{schemaVersion:2,kind:'reference-manifest',chunks:keys,sha256:p.sha256,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});await batch.commit();status.textContent='Data privat tersimpan. Membuka Forecast…';location.reload();
 }catch{status.textContent='Paket belum tersimpan. Periksa format, izin, dan koneksi.';}});
document.addEventListener('click',async e=>{if(e.target.closest('[data-forecast-signout]')){await beat(false);signOut(auth);}});
// Penyegaran diam-diam (owner 2026-11-24). Data baru dipasang tanpa memuat ulang halaman setelah
// pengguna diam 1 menit. Versi web baru memuat ulang halaman hanya setelah lama diam, lalu tab dan
// posisi scroll dikembalikan. Draft Buat forecast tersimpan di browser, jadi tidak hilang.
const IDLE_DATA=60e3,IDLE_CODE=15*60e3,CHECK_CODE=10*60e3,NO_RELOAD=['settings','access','sources'];
for(const ev of ['pointerdown','keydown','wheel','touchstart','input','scroll'])window.addEventListener(ev,()=>{lastAct=Date.now();},{passive:true,capture:true});
function busy(){const a=document.activeElement;if(a?.matches?.('input,textarea,select,[contenteditable="true"]'))return true;if(document.querySelector('.wl-confirm,.fp-del-panel,.method-gate,dialog[open]'))return true;return [...document.querySelectorAll('[data-ft-save]')].some(b=>/Menyimpan/.test(b.textContent));}
async function silentData(){
 const src=bundleSrc,m=(await getDoc(src.ref(src.key))).data();if(!m||m.sha256===bundleSha){pendingData=false;return;}
 const parts=await Promise.all(m.chunks.map(k=>getDoc(src.ref(k))));if(parts.some(s=>!s.exists()))return;
 const bundle=await unpack({...m,chunks:parts.map(s=>s.data().payload)});if(busy()||Date.now()-lastAct<IDLE_DATA)return;
 for(const name of globals)if(Object.hasOwn(bundle.globals,name))window[name]=bundle.globals[name];window.ForecastSecureData=bundle.files;window.ForecastStudy=bundle.study;bundleSha=m.sha256;pendingData=false;
 const y=scrollY;window.dispatchEvent(new Event('forecast-data-refreshed'));setTimeout(()=>{if(Math.abs(scrollY-y)>2)scrollTo(0,y);},400);
}
const codeSet=()=>new Set([...document.querySelectorAll('[data-forecast-src],[src],[href]')].map(e=>e.getAttribute('data-forecast-src')||e.getAttribute('src')||e.getAttribute('href')||'').filter(v=>v.includes('?v=')));
async function checkCode(){try{const t=await(await fetch(location.pathname+'?vcheck='+Date.now(),{cache:'no-store'})).text(),have=codeSet(),want=[...t.matchAll(/(?:data-forecast-src|src|href)="([^"]+\?v=[^"]+)"/g)].map(x=>x[1]);if(want.length>5&&want.some(v=>!have.has(v)))pendingCode=true;}catch{}}
// Pita "Ada pembaruan web" (owner 2026-12-22): forecaster yang terus bekerja tidak kebagian muat ulang otomatis, jadi
// diberi tahu lewat pita dan memuat ulang sendiri. Tidak pernah memaksa; bila sedang menyimpan, ditunggu sampai selesai.
let barSnooze=0;
const savingNow=()=>[...document.querySelectorAll('[data-ft-save]')].some(b=>/Menyimpan/.test(b.textContent));
function updateBar(){
 if(document.getElementById('web-update')||Date.now()<barSnooze)return;
 const b=document.createElement('div');b.id='web-update';b.className='web-update';b.setAttribute('role','status');
 b.innerHTML='<span><b>Ada pembaruan web.</b> Muat ulang supaya tampilannya terbaru. Isian Anda tidak hilang.</span><button type="button" data-web-reload>Muat ulang</button><button type="button" class="x" data-web-later aria-label="Tutup, ingatkan lagi nanti">×</button>';
 document.body.appendChild(b);
 b.addEventListener('click',async e=>{
  if(e.target.closest('[data-web-later]')){barSnooze=Date.now()+CHECK_CODE;b.remove();return;}
  const r=e.target.closest('[data-web-reload]');if(!r||r.disabled)return;r.disabled=true;
  while(savingNow()){r.textContent='Menunggu simpan…';await new Promise(f=>setTimeout(f,500));}
  r.textContent='Memuat…';
  try{sessionStorage.setItem('forecast-restore',JSON.stringify({focus:window.ForecastFocus?.(),scroll:scrollY,at:Date.now()}));}catch{}
  try{await Promise.race([fetch(location.pathname,{cache:'reload'}),new Promise(f=>setTimeout(f,4000))]);}catch{}
  location.reload();
 });
}
let codeAt=Date.now()-CHECK_CODE+60e3;
setInterval(async()=>{
 if(!loaded||refreshing||root.hidden)return;const idle=Date.now()-lastAct;
 if(!pendingCode&&Date.now()-codeAt>CHECK_CODE){codeAt=Date.now();await checkCode();}
 if(pendingCode&&idle>(document.hidden?2*60e3:IDLE_CODE)&&!busy()&&!NO_RELOAD.includes(window.ForecastFocus?.())){try{sessionStorage.setItem('forecast-restore',JSON.stringify({focus:window.ForecastFocus?.(),scroll:scrollY,at:Date.now()}));}catch{}location.reload();return;}
 if(pendingCode)updateBar();
 if(pendingData&&bundleSrc&&idle>IDLE_DATA&&!busy()){refreshing=true;try{await silentData();}catch{}finally{refreshing=false;}}
},20e3);
// Kelola akun Forecast (khusus Master). Akun baru dibuat lewat app Firebase kedua supaya sesi
// Master tidak ikut berganti. Password awal diketik Master sendiri di halaman ini.
const fuRef=uid=>doc(db,'forecastUsers',uid);
window.ForecastAccountsAPI={
 idOk,passOk,domain:FU_DOMAIN,
 listen(cb){return onSnapshot(collection(db,'forecastUsers'),s=>cb(s.docs.map(d=>({uid:d.id,...d.data()}))),()=>cb(null));},
 async create({id,name,role,char,password}){
  if(!window.ForecastRolePolicy.accountAdmin(window.ForecastAuth?.role))throw Error('Hanya Master yang bisa membuat akun.');
  const sec=getApps().find(a=>a.name==='fu-create')||initializeApp(app.options,'fu-create'),sa=getAuth(sec);
  try{const c=await createUserWithEmailAndPassword(sa,idEmail(id),password);await setDoc(fuRef(c.user.uid),{id,name,role,status:'active',char:role==='forecaster'||role==='guest'?char||'':'',createdAt:serverTimestamp(),approvedBy:auth.currentUser.uid});}
  finally{await signOut(sa).catch(()=>{});}
 },
 async update(uid,patch){if(!window.ForecastRolePolicy.accountAdmin(window.ForecastAuth?.role))throw Error('Hanya Master yang bisa mengubah akun.');await setDoc(fuRef(uid),{...patch,approvedBy:auth.currentUser.uid},{merge:true});},
 async remove(uid){if(!window.ForecastRolePolicy.accountAdmin(window.ForecastAuth?.role))throw Error('Hanya Master yang bisa menghapus akun.');await deleteDoc(fuRef(uid));},
 me:()=>auth.currentUser?.uid||null,
};
// Chat tim & status online (owner 2026-11-24). Pesan disimpan 30 hari; Master membersihkan yang
// kedaluwarsa saat membuka chat. Status online diperbarui tiap menit selama web terbuka.
const chatCol=collection(db,'forecastChat'),presRef=uid=>doc(db,'forecastPresence',uid),DAY=864e5;
// Nama tampil: nama akun, atau label peran. Nomor HP (email akun lama) tidak pernah ditampilkan.
const myName=()=>{const r=window.ForecastAuth?.role||{},n=String(r.name||r.nama||r.displayName||'').trim();if(n&&!/^\+?\d{8,}$/.test(n))return n.slice(0,60);const em=String(auth.currentUser?.email||'');if(em.endsWith('@'+FU_DOMAIN))return em.split('@')[0].slice(0,60);return ({master:'Master',super:'Admin Utama',admin:'Admin',forecaster:'Forecaster'})[myRole()]||'Akun tim';};
const myRole=()=>{const r=window.ForecastAuth?.role||{};return r.fu||(r.master?'master':r.super?'super':r.admin?'admin':r.forecaster?'forecaster':'');};
window.ForecastChatAPI={
 uid:()=>auth.currentUser?.uid||null,
 isMaster:()=>window.ForecastRolePolicy.accountAdmin(window.ForecastAuth?.role),
 listen(cb){return onSnapshot(query(chatCol,where('at','>=',Timestamp.fromMillis(Math.floor(Date.now()/DAY)*DAY-30*DAY)),orderBy('at','desc'),limit(300)),s=>cb(s.docs.map(d=>({id:d.id,...d.data({serverTimestamps:'estimate'})})).reverse()),()=>cb(null));},
 send(text){const t=String(text).trim().slice(0,1000);if(!t||!auth.currentUser)return Promise.resolve();return setDoc(doc(chatCol),{uid:auth.currentUser.uid,name:myName(),text:t,at:serverTimestamp(),expireAt:Timestamp.fromMillis(Date.now()+30*DAY)});},
 remove(id){return deleteDoc(doc(db,'forecastChat',id));},
 edit(id,text){const t=String(text).trim().slice(0,1000);if(!t)return Promise.reject(Error('kosong'));return updateDoc(doc(db,'forecastChat',id),{text:t,editedAt:serverTimestamp()});},
 async cleanup(){const s=await getDocs(query(chatCol,where('expireAt','<',Timestamp.now()),limit(100)));await Promise.all(s.docs.map(d=>deleteDoc(d.ref).catch(()=>{})));},
 listenPresence(cb){return onSnapshot(collection(db,'forecastPresence'),s=>cb(s.docs.map(d=>({uid:d.id,...d.data({serverTimestamps:'estimate'})}))),()=>cb(null));},
};
// Pengumuman System & notifikasi (owner 2026-11-26): hanya Master yang menulis, semua akun membaca.
// chat=true tampil di chat tim sebagai "System", notif=true masuk lonceng di kanan atas. Disimpan 30 hari.
const noticeCol=collection(db,'forecastNotice');
window.ForecastNoticeAPI={
 uid:()=>auth.currentUser?.uid||null,
 isMaster:()=>window.ForecastRolePolicy.accountAdmin(window.ForecastAuth?.role),
 listen(cb){return onSnapshot(query(noticeCol,where('at','>=',Timestamp.fromMillis(Math.floor(Date.now()/DAY)*DAY-30*DAY)),orderBy('at','desc'),limit(100)),s=>cb(s.docs.map(d=>({id:d.id,...d.data({serverTimestamps:'estimate'})})).reverse()),()=>cb(null));},
 send(n){const text=String(n.text||'').trim().slice(0,1000);if(!text||!auth.currentUser)return Promise.reject(Error('kosong'));return setDoc(doc(noticeCol),{title:String(n.title||'').trim().slice(0,80),text,link:String(n.link||'').slice(0,30),chat:!!n.chat,notif:!!n.notif,at:serverTimestamp(),by:auth.currentUser.uid,expireAt:Timestamp.fromMillis(Date.now()+30*DAY)});},
 remove(id){return deleteDoc(doc(db,'forecastNotice',id));},
 async cleanup(){const s=await getDocs(query(noticeCol,where('expireAt','<',Timestamp.now()),limit(100)));await Promise.all(s.docs.map(d=>deleteDoc(d.ref).catch(()=>{})));},
};
// Catatan transfer antar-outlet (owner 2026-11-26): forecaster wajib mencatat setiap transfer di web.
// Jumlah akhirnya mengikuti Daily Report bila sudah terisi; jam transfer mengikuti catatan web.
const tfCol=collection(db,'forecastTransfer');
const tfClean=t=>{const items={};for(const [k,v] of Object.entries(t.items||{})){const q=Math.round(+v);if(/^\d{1,2}$/.test(k)&&q>0&&q<=500)items[k]=q;}return {date:String(t.date).slice(0,10),time:String(t.time).slice(0,5),from:String(t.from).slice(0,40),to:String(t.to).slice(0,40),items,note:String(t.note||'').trim().slice(0,200)};};
// Pesanan CS (owner 2026-12-01): dibaca penyusun rencana untuk ditambahkan ke rekap pesanan.
window.ForecastCsAPI={listen(fromDate,cb){return onSnapshot(query(collection(db,'csOrders'),where('date','>=',fromDate)),s=>cb(s.docs.map(d=>({id:d.id,...d.data()}))),()=>cb(null));}};
window.ForecastTransferAPI={
 uid:()=>auth.currentUser?.uid||null,
 canWrite:()=>window.ForecastRolePolicy.planner(window.ForecastAuth?.role),
 isMaster:()=>window.ForecastRolePolicy.accountAdmin(window.ForecastAuth?.role),
 listen(fromDate,cb){return onSnapshot(query(tfCol,where('date','>=',fromDate),orderBy('date','desc'),limit(400)),s=>cb(s.docs.map(d=>({id:d.id,...d.data({serverTimestamps:'estimate'})}))),()=>cb(null));},
 add(t){if(!auth.currentUser)return Promise.reject(Error('belum masuk'));return setDoc(doc(tfCol),{...tfClean(t),by:auth.currentUser.uid,name:myName(),at:serverTimestamp()});},
 update(id,t){return updateDoc(doc(db,'forecastTransfer',id),{...tfClean(t),editedAt:serverTimestamp()});},
 remove(id){return deleteDoc(doc(db,'forecastTransfer',id));},
 // Event kalender dari forecaster (owner 2026-12-04): catatan khusus to 'kalender-event', isi di note (JSON ringkas).
 listenEvents(cb){return onSnapshot(query(tfCol,where('to','==','kalender-event'),limit(500)),s=>cb(s.docs.map(d=>({id:d.id,...d.data({serverTimestamps:'estimate'})}))),()=>cb(null));},
};
window.ForecastWhoAmI=()=>({name:myName(),role:myRole()});
let beatT=null;
// merge:true supaya tanda baca (chatRead/noticeRead) tidak terhapus oleh detak status online.
function beat(online=true,extra){if(!auth.currentUser||!window.ForecastAuth)return Promise.resolve();return setDoc(presRef(auth.currentUser.uid),{name:myName(),role:myRole(),char:String(window.ForecastAuth.role?.char||''),at:serverTimestamp(),online,...(extra||{})},{merge:true}).catch(()=>{});}
// Tanda sudah dibaca (owner 2026-11-26): waktu pesan/pengumuman terakhir yang sudah dilihat akun ini.
const seenSent={};
// Owner 2026-11-27: simpan juga JAM baca (30 catatan terakhir) supaya pengirim tahu siapa baca jam berapa.
const seenLog={},LOGK={chatRead:'chatReads',noticeRead:'noticeReads'};
// Owner 2026-12-15: jam baca tercatat dari jam perangkat pembaca (HP yang jamnya maju 10 menit tercatat "baca 19.08"
// padahal baru 18.59). Selisih jam perangkat vs server diukur sekali per sesi (1 baca), lalu jam baca dikoreksi.
let clockOff=null,clockP=null;
function serverClock(){if(clockOff!=null)return Promise.resolve(clockOff);if(clockP)return clockP;const u=auth.currentUser;if(!u)return Promise.resolve(0);
 clockP=(async()=>{try{const t0=Date.now();await setDoc(presRef(u.uid),{at:serverTimestamp(),online:true},{merge:true});const t1=Date.now(),d=await getDoc(presRef(u.uid)),at=d.data()?.at?.toMillis?.();
  clockOff=at?Math.round(at-(t0+t1)/2):0;if(Math.abs(clockOff)<30e3)clockOff=0;}catch{clockOff=0;}return clockOff;})();return clockP;}
window.ForecastMarkSeen=async(field,t)=>{if(!['chatRead','noticeRead'].includes(field)||!(t>0)||t<=(seenSent[field]||0)||!auth.currentUser)return;seenSent[field]=t;const k=LOGK[field];
 if(!seenLog[k]){try{const d=await getDoc(presRef(auth.currentUser.uid));seenLog[k]=(d.data()?.[k]||[]).filter(x=>x&&x.m>0).slice(-30);}catch{seenLog[k]=[];}}
 if((seenLog[k].at(-1)?.m||0)>=Math.floor(t))return beat(true,{[field]:Timestamp.fromMillis(Math.floor(t))});
 const off=await serverClock();seenLog[k]=[...seenLog[k],{m:Math.floor(t),s:Date.now()+off}].slice(-30);
 const base={name:myName(),role:myRole(),char:String(window.ForecastAuth?.role?.char||''),at:serverTimestamp(),online:true,[field]:Timestamp.fromMillis(Math.floor(t))};
 return setDoc(presRef(auth.currentUser.uid),{...base,[k]:seenLog[k]},{merge:true}).catch(()=>setDoc(presRef(auth.currentUser.uid),base,{merge:true}).catch(()=>{}));};
// Hemat Firestore (owner 2026-12-04): setiap detak dibaca ulang oleh semua tab yang terbuka. Detak tiap 2 menit
// dan hanya saat tab sedang dilihat; begitu tab dibuka lagi langsung berdetak.
// Aktivitas untuk panel online Master (owner 2026-12-16): halaman, tab, idle -- dikirim forecast-online.js saat berubah.
window.ForecastPresenceAct=act=>navigator.webdriver?undefined:beat(true,{act:{pg:String(act.pg||'').slice(0,10),tab:String(act.tab||'').slice(0,24),idle:!!act.idle,hid:!!act.hid,t:Math.floor(+act.t||0)}});
function startPresence(){if(navigator.webdriver)return;clearInterval(beatT);beat(true);beatT=setInterval(()=>{if(!document.hidden)beat(true);},120e3);}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&beatT)beat(true);});
window.addEventListener('pagehide',()=>{beat(false);});
// Log perubahan (owner 2026-11-24): dibaca Master & Factory Manager, disimpan 90 hari.
window.ForecastLogAPI={
 listen(cb){
  let a=null,b=null;const since=Timestamp.fromMillis(Math.floor(Date.now()/DAY)*DAY-90*DAY),out=()=>{if(a&&b)cb([...a,...b]);};
  const s1=onSnapshot(query(collection(db,'forecastChangeLog'),where('at','>=',since),orderBy('at','desc'),limit(1000)),s=>{a=s.docs.map(d=>({id:d.id,...d.data({serverTimestamps:'estimate'})}));out();},()=>{a=[];cb(null);});
  const s2=onSnapshot(query(collection(db,'forecastPlanLog'),where('at','>=',since),orderBy('at','desc'),limit(500)),s=>{b=s.docs.map(d=>({id:d.id,type:d.data().action,...d.data({serverTimestamps:'estimate'})}));out();},()=>{b=[];out();});
  return ()=>{s1();s2();};
 },
 async cleanup(){if(!window.ForecastRolePolicy.accountAdmin(window.ForecastAuth?.role))return;const s=await getDocs(query(collection(db,'forecastChangeLog'),where('expireAt','<',Timestamp.now()),limit(200)));await Promise.all(s.docs.map(d=>deleteDoc(d.ref).catch(()=>{})));},
};
// Catatan Master (owner 2026-12-07): hanya Master yang membaca. Master menulis catatan manual; sistem mencatat
// anomali (dari browser Master) dan kepatuhan simpan rencana (dari browser penyimpan, id k_<tgl>_<uid>, merge).
const MN='forecastMasterNotes',mnClean=d=>({kind:String(d.kind||'manual').slice(0,10),cat:String(d.cat||'').slice(0,20),date:String(d.date||'').slice(0,10),title:String(d.title||'').slice(0,140),text:String(d.text||'').slice(0,2000),sev:['info','warn','bad'].includes(d.sev)?d.sev:'info',...(d.data&&typeof d.data==='object'?{data:d.data}:{})});
// Rekap Harian (owner 2026-12-09): isian waste & lost sales (menit) pengganti sheet Rekap Harian. Semua pelihat membaca,
// hanya Forecaster yang mengisi. Satu dokumen per tanggal waste, digabung per sel (merge).
// Pemberitahuan urgent (owner 2026-12-10): Master memasang dari Pengaturan; pop-up muncul saat web dibuka, di-refresh
// dan tiap beberapa menit sampai akun itu menandai sudah dibaca (forecastUrgent/<id>/reads/<uid>).
const urgCol=collection(db,'forecastUrgent');
window.ForecastUrgentAPI={
 uid:()=>auth.currentUser?.uid||null,
 isMaster:()=>window.ForecastRolePolicy.accountAdmin(window.ForecastAuth?.role),
 listen(cb){return onSnapshot(query(urgCol,where('expireAt','>',Timestamp.now())),s=>cb(s.docs.map(d=>({id:d.id,...d.data({serverTimestamps:'estimate'})}))),()=>cb(null));},
 post(n){const u=auth.currentUser;const text=String(n.text||'').trim().slice(0,1500);if(!u||!text)return Promise.reject(Error('kosong'));return setDoc(doc(urgCol),{title:String(n.title||'').trim().slice(0,80),text,link:String(n.link||'').slice(0,30),at:serverTimestamp(),by:u.uid,byName:myName(),expireAt:Timestamp.fromMillis(Date.now()+Math.max(1,Math.min(30,n.days||7))*DAY)});},
 remove(id){return deleteDoc(doc(db,'forecastUrgent',id));},
 listenReads(id,cb){return onSnapshot(collection(db,'forecastUrgent',id,'reads'),s=>cb(s.docs.map(d=>({uid:d.id,...d.data({serverTimestamps:'estimate'})}))),()=>cb(null));},
 myRead(id){const u=auth.currentUser;if(!u)return Promise.resolve(false);return getDoc(doc(db,'forecastUrgent',id,'reads',u.uid)).then(s=>s.exists(),()=>false);},
 markRead(id){const u=auth.currentUser;if(!u)return Promise.reject(Error('belum masuk'));const w=window.ForecastWhoAmI?.()||{};return setDoc(doc(db,'forecastUrgent',id,'reads',u.uid),{name:String(w.name||myName()||'Akun').slice(0,60),role:String(w.role||'').slice(0,20),at:serverTimestamp()});},
};
// Prediksi beku saat forecaster menyimpan rencana (owner 2026-12-09): forecastPredLock/<tanggal>, satu dokumen per
// tanggal, ditimpa tiap simpan sampai 00.00 WIB hari H (dijaga rules), sesudah itu permanen.
window.ForecastPredLockAPI={
 listen(from,cb){if(!window.ForecastRolePolicy.viewer(window.ForecastAuth?.role))return ()=>{};return onSnapshot(query(collection(db,'forecastPredLock'),where('date','>=',from)),s=>{const o={};s.docs.forEach(d=>{o[d.id]=d.data();});cb(o);},()=>cb(null));},
 put(date,v){const u=auth.currentUser;if(!u)return Promise.reject(Error('belum masuk'));return setDoc(doc(db,'forecastPredLock',date),{date,pure:v.pure,pes:v.pes,total:v.total,by:u.uid,byName:myName(),at:serverTimestamp()});},
};
window.ForecastDailyRecapAPI={
 canView:()=>!!window.ForecastRolePolicy.viewer(window.ForecastAuth?.role),
 // Owner 2026-12-09: hanya Forecaster yang mengisi, akun lain melihat saja.
 canEdit:()=>!!window.ForecastRolePolicy.forecasterOnly(window.ForecastAuth?.role),
 listen(date,cb){if(!this.canView()||!/^\d{4}-\d{2}-\d{2}$/.test(date))return ()=>{};return onSnapshot(doc(db,'forecastDailyRecap',date),s=>cb(s.exists()?s.data({serverTimestamps:'estimate'}):null),e=>cb(null,e));},
 // Banyak tanggal sekaligus (sumber waste web, owner 2026-12-09): satu query, ±60 dokumen.
 listenRange(from,cb){if(!this.canView())return ()=>{};return onSnapshot(query(collection(db,'forecastDailyRecap'),where('date','>=',from)),s=>{const o={};s.docs.forEach(d=>{o[d.id]=d.data({serverTimestamps:'estimate'});});cb(o);},()=>cb(null));},
 put(date,o){const u=auth.currentUser;if(!u||!this.canEdit()||!/^\d{4}-\d{2}-\d{2}$/.test(date))return Promise.reject(Error('auth'));return setDoc(doc(db,'forecastDailyRecap',date),{date,o,by:u.uid,byName:myName(),at:serverTimestamp()},{merge:true});},
};
window.ForecastMasterNotesAPI={
 isMaster:()=>window.ForecastRolePolicy.accountAdmin(window.ForecastAuth?.role),
 // Owner 2026-12-08: Factory Manager, SPV Logistik & Tamu umum (Anisa) ikut melihat, tanpa bisa mengubah/menghapus.
 canView:()=>!!window.ForecastRolePolicy.auditView(window.ForecastAuth?.role),
 listen(cb){if(!this.canView())return ()=>{};return onSnapshot(query(collection(db,MN),orderBy('at','desc'),limit(400)),s=>cb(s.docs.map(d=>({id:d.id,...d.data({serverTimestamps:'estimate'})}))),e=>cb(null,e));},
 add(n){if(!auth.currentUser)return Promise.reject(Error('auth'));const ref=doc(collection(db,MN));return setDoc(ref,{...mnClean({...n,kind:'manual'}),done:false,pin:false,by:auth.currentUser.uid,byName:myName(),at:serverTimestamp(),expireAt:Timestamp.fromMillis(Date.now()+365*DAY)});},
 putAuto(id,n){if(!auth.currentUser||!/^a_[\w-]{1,120}$/.test(id))return Promise.reject(Error('id'));return setDoc(doc(db,MN,id),{...mnClean({...n,kind:'auto'}),done:false,pin:false,by:auth.currentUser.uid,byName:'Sistem',at:serverTimestamp(),expireAt:Timestamp.fromMillis(Date.now()+180*DAY)});},
 patch(id,p){const ok={};for(const k of ['done','pin'])if(typeof p[k]==='boolean')ok[k]=p[k];if('text' in p)ok.text=String(p.text).slice(0,2000);return updateDoc(doc(db,MN,id),ok);},
 remove(id){return deleteDoc(doc(db,MN,id));},
 // Dipanggil setelah simpan rencana "Buat forecast target" oleh siapa pun yang menyimpan. Tidak bisa dibaca penyimpan.
 saveCheck(date,data){const u=auth.currentUser;if(!u||!/^\d{4}-\d{2}-\d{2}$/.test(date))return Promise.resolve();return setDoc(doc(db,MN,`k_${date}_${u.uid}`),{kind:'save',cat:'kepatuhan',date,title:'',text:'',sev:data?.sev||'info',data:data||{},done:false,pin:false,by:u.uid,byName:myName(),at:serverTimestamp(),expireAt:Timestamp.fromMillis(Date.now()+180*DAY)},{merge:true}).catch(()=>{});},
 // Potret rekomendasi transfer bernilai besar (owner 2026-12-11): t_<tgl>_<uid>, data.trips = {"dari>ke":{t0,t1,ev,it,arr}}.
 tfSnap(date,trips,first){const u=auth.currentUser;if(!u||!/^\d{4}-\d{2}-\d{2}$/.test(date))return Promise.resolve();return setDoc(doc(db,MN,`t_${date}_${u.uid}`),{kind:'sarantf',cat:'sarantf',date,title:'',text:'',sev:'info',data:{trips},...(first?{done:false,pin:false,expireAt:Timestamp.fromMillis(Date.now()+60*DAY)}:{}),by:u.uid,byName:myName(),at:serverTimestamp()},{merge:true}).catch(()=>{});},
 // Potret saran tambah produksi (owner 2026-12-07), ditulis browser penyusun rencana / Master di latar: s_<tgl>_<uid>.
 saranSnap(date,data,first){const u=auth.currentUser;if(!u||!/^\d{4}-\d{2}-\d{2}$/.test(date))return Promise.resolve();return setDoc(doc(db,MN,`s_${date}_${u.uid}`),{kind:'saranprod',cat:'saranprod',date,title:'',text:'',sev:'info',data,...(first?{done:false,pin:false,expireAt:Timestamp.fromMillis(Date.now()+60*DAY)}:{}),by:u.uid,byName:myName(),at:serverTimestamp()},{merge:true}).catch(()=>{});},
 async cleanup(){if(!this.isMaster())return;const s=await getDocs(query(collection(db,MN),where('expireAt','<',Timestamp.now()),limit(200)));await Promise.all(s.docs.map(d=>deleteDoc(d.ref).catch(()=>{})));},
};
// Akun saya & ganti password (owner 2026-11-24). Akun ID memasukkan password lama dulu; akun lama
// (nomor HP + PIN) tidak bisa diganti dari sini.
const ROLE_NAME={master:'Master',factory:'Factory Manager',spv:'SPV Logistik',forecaster:'Forecaster',analyst:'Data Analis',esbadmin:'Admin ESB',guest:'Tamu',accounting:'Accounting',cs:'Admin CS',marketing:'Marketing',super:'Admin Utama',admin:'Admin'};
function accountButton(){
 const out=document.querySelector('[data-forecast-signout]');if(!out||document.querySelector('[data-account-open]'))return;
 const b=document.createElement('button');b.type='button';b.className=out.className;b.dataset.accountOpen='';b.textContent='Akun saya';out.before(b);
}
function accountDialog(){
 const u=auth.currentUser;if(!u)return;const isId=String(u.email||'').endsWith('@'+FU_DOMAIN),r=window.ForecastAuth?.role||{},back=document.activeElement;
 const el=document.createElement('div');el.className='fa-modal';
 el.innerHTML=`<div class="fa-modal-card" role="dialog" aria-modal="true" aria-labelledby="fa-modal-title"><h3 id="fa-modal-title">Akun saya</h3><dl><dt>Nama</dt><dd>${esc(myName())}</dd><dt>Login</dt><dd>${isId?'ID '+esc(u.email.split('@')[0]):'Nomor HP + PIN (akun lama)'}</dd><dt>Peran</dt><dd>${esc(ROLE_NAME[myRole()]||'-')}</dd></dl>${isId?`<form class="fa-pass"><label>Password lama<span class="fa-pw"><input name="old" type="password" autocomplete="current-password" maxlength="64" required><button type="button" class="fa-eye" data-pw-toggle aria-label="Tampilkan password" aria-pressed="false">Lihat</button></span></label><label>Password baru<span class="fa-pw"><input name="pw" type="password" autocomplete="new-password" maxlength="64" required><button type="button" class="fa-eye" data-pw-toggle aria-label="Tampilkan password" aria-pressed="false">Lihat</button></span></label><label>Ulangi password baru<span class="fa-pw"><input name="pw2" type="password" autocomplete="new-password" maxlength="64" required><button type="button" class="fa-eye" data-pw-toggle aria-label="Tampilkan password" aria-pressed="false">Lihat</button></span></label><p class="fa-note">Minimal 8 karakter, campuran huruf dan angka.</p><p role="status" class="fa-msg"></p><div class="fa-modal-actions"><button type="button" class="button quiet" data-fa-close>Tutup</button><button type="submit" class="button fp-primary">Ganti password</button></div></form>`:`<p class="fa-note">Akun ini memakai nomor HP + PIN, jadi password tidak bisa diganti dari sini.</p><div class="fa-modal-actions"><button type="button" class="button" data-fa-close>Tutup</button></div>`}</div>`;
 const close=()=>{el.remove();document.removeEventListener('keydown',key,true);back?.focus?.();};
 const key=e=>{if(e.key==='Escape'){e.preventDefault();close();}};
 el.addEventListener('click',e=>{if(e.target===el||e.target.closest('[data-fa-close]'))close();});
 el.querySelector('.fa-pass')?.addEventListener('submit',async e=>{e.preventDefault();const f=e.target,msg=f.querySelector('.fa-msg'),btn=f.querySelector('[type=submit]'),pw=f.elements.pw.value;
  if(!passOk(pw)){msg.textContent='Password baru minimal 8 karakter dan harus berisi huruf dan angka.';return;}
  if(pw!==f.elements.pw2.value){msg.textContent='Ulangi password baru belum sama.';return;}
  if(pw===f.elements.old.value){msg.textContent='Password baru harus berbeda dari yang lama.';return;}
  btn.disabled=true;msg.textContent='Menyimpan…';
  try{await reauthenticateWithCredential(u,EmailAuthProvider.credential(u.email,f.elements.old.value));await updatePassword(u,pw);f.reset();msg.textContent='Password sudah diganti. Pakai password baru saat masuk berikutnya.';}
  catch(err){msg.textContent=/wrong-password|invalid-credential/.test(err?.code||'')?'Password lama tidak cocok.':err?.code==='auth/too-many-requests'?'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.':'Password belum berhasil diganti. Periksa koneksi lalu coba lagi.';}
  finally{btn.disabled=false;}});
 document.addEventListener('keydown',key,true);document.body.appendChild(el);el.querySelector('input,button')?.focus();
}
document.addEventListener('click',e=>{if(e.target.closest('[data-account-open]'))accountDialog();});
// Tombol Lihat/Sembunyikan untuk kolom password (owner 2026-11-24).
document.addEventListener('click',e=>{const b=e.target.closest?.('[data-pw-toggle]');if(!b)return;e.preventDefault();const i=b.parentElement.querySelector('input');if(!i)return;const show=i.type==='password';i.type=show?'text':'password';b.textContent=show?'Sembunyikan':'Lihat';b.setAttribute('aria-pressed',String(show));b.setAttribute('aria-label',show?'Sembunyikan password':'Tampilkan password');i.focus();});
