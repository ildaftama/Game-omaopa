// Pembuka Firestore untuk web Forecast & CS (owner 2026-12-22: "web beberapa kali stuck saat memuat").
// Dulu semua tab berbagi satu penyimpanan IndexedDB lewat koordinasi multi-tab: tab baru harus menunggu tab lain
// (sering tab latar belakang yang diperlambat Chrome) dan mendaftarkan ulang semua langganannya, jadi bisa macet di 1%.
// Sekarang tiap tab mandiri: satu tab memegang penyimpanan browser (hemat bacaan saat muat ulang), tab lain memakai
// memori sendiri. Kunci memakai Web Locks, otomatis lepas saat tab ditutup atau dimuat ulang.
import {getFirestore,initializeFirestore,persistentLocalCache,persistentSingleTabManager,memoryLocalCache} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js';
const NAMA='firestore/[DEFAULT]/oma-opa-game/main',MEM='omaopa-fs-mem',MEM_MS=30*60e3;
const memTerpaksa=()=>{try{const t=Number(sessionStorage.getItem(MEM));return t>0&&Date.now()-t<MEM_MS;}catch{return false;}};
function ambilKunci(){return new Promise(res=>{if(!navigator.locks?.request)return res(false);
 const ac=new AbortController(),t=setTimeout(()=>ac.abort(),500);
 navigator.locks.request('omaopa-fs-cache',{signal:ac.signal},()=>{clearTimeout(t);res(true);return new Promise(()=>{});}).catch(()=>res(false));});}
// Masa peralihan: tab yang masih memakai versi lama jangan direbut penyimpanannya (datanya akan berhenti diperbarui).
async function tabLamaAktif(){try{if(!(await indexedDB.databases()).some(d=>d.name===NAMA))return false;
 return await new Promise(res=>{const t=setTimeout(()=>res(true),1500),sel=v=>{clearTimeout(t);res(v);},q=indexedDB.open(NAMA);q.onerror=()=>sel(false);q.onblocked=()=>sel(true);
  q.onsuccess=()=>{const d=q.result;try{const g=d.transaction('owner','readonly').objectStore('owner').get('owner');
   g.onsuccess=()=>{const o=g.result;d.close();sel(!!(o&&o.allowTabSynchronization&&Date.now()-o.leaseTimestampMs<90e3));};g.onerror=()=>{d.close();sel(false);};}catch{d.close();sel(false);}};});}catch{return false;}}
// Sisa catatan koordinasi multi-tab versi lama di localStorage tidak dipakai lagi.
function bersihkan(){try{for(const k of Object.keys(localStorage))if(/^firestore_(clients|targets|mutations|zombie|online_state|sequence_number|bundle_loaded)/.test(k))localStorage.removeItem(k);}catch{}}
export async function bukaDb(app){
 let simpan=false;try{simpan=!memTerpaksa()&&await ambilKunci()&&!(await tabLamaAktif());}catch{}
 window.__fsCache=simpan?'browser':'memori';if(simpan)bersihkan();
 try{return initializeFirestore(app,{localCache:simpan?persistentLocalCache({tabManager:persistentSingleTabManager({forceOwnership:true})}):memoryLocalCache()});}catch{return getFirestore(app);}
}
// Penyelamat: bacaan pertama tidak menjawab dalam batas waktu padahal memakai penyimpanan browser -> muat ulang sekali
// dengan memori saja. Koneksi yang memang lambat (sudah memakai memori) tidak dimuat ulang.
export function jaga(janji,ms=12e3){if(window.__fsCache!=='browser')return janji;
 return new Promise((res,rej)=>{const t=setTimeout(()=>{if(navigator.onLine===false)return;try{sessionStorage.setItem(MEM,String(Date.now()));}catch{return;}location.reload();},ms);
  janji.then(v=>{clearTimeout(t);res(v);},e=>{clearTimeout(t);rej(e);});});}
