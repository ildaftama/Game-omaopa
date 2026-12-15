'use strict';
// Titik merah notifikasi per tab (owner 2026-12-09: "setiap tab bisa muncul notif merahnya, terutama Stok &
// Transfer karena penting untuk mengatasi waste / lost sales").
// - Stok & Transfer: pesanan dadakan (hari ini & besok), varian habis / akan habis, saran transfer baru.
// - Waste & Lost Sales: produk berstatus kritis.
//   Kedua tab ini memakai "belum dilihat": angka = peringatan baru sejak tab terakhir dibuka, hilang saat tab dibuka.
// - Rekap Harian (khusus Forecaster): isian kemarin belum ada setelah 08.00.
// - Forecast (akun yang bisa menyimpan rencana): rencana besok belum tersimpan setelah 15.00.
window.ForecastTabBadge=(()=>{
 const wib=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
 const hour=()=>Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jakarta',hour:'2-digit',hour12:false}).format(new Date()))%24;
 const shift=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const SEEN='omaopa-tab-seen';
 const state={};
 function seenGet(){try{const o=JSON.parse(localStorage.getItem(SEEN)||'{}');return o.d===wib()?o:{d:wib(),k:{}};}catch{return {d:wib(),k:{}};}}
 function seenAdd(tab,keys){const o=seenGet();const s=new Set(o.k[tab]||[]);for(const k of keys)s.add(k);o.k[tab]=[...s].slice(-800);try{localStorage.setItem(SEEN,JSON.stringify(o));}catch{}}
 function set(tab,n,title){
  state[tab]={n,title};const b=document.querySelector(`.focus-tabs [data-focus="${tab}"]`);if(!b)return;
  let el=b.querySelector('.tab-badge');
  if(!(n>0)){el?.remove();return;}
  if(!el){el=document.createElement('span');el.className='tab-badge';el.setAttribute('aria-hidden','true');b.appendChild(el);}
  el.textContent=n>99?'99+':String(n);el.title=title||'';b.setAttribute('aria-label',`${b.childNodes[0]?.textContent?.trim()||tab} · ${n} pemberitahuan baru`);
 }
 const active=()=>document.querySelector('.focus-tabs button[aria-pressed="true"]')?.dataset.focus||null;
 // Tab "belum dilihat": simpan semua kunci saat tab dibuka.
 const current={};
 // Owner 2026-12-11: angka = JUMLAH JENIS pemberitahuan baru (mis. "varian habis" = 1 walau 47 varian), bukan
 // jumlah item, supaya tidak berkesan berlebihan. Rinciannya di tooltip dan saat tab dibuka.
 const KIND=[[/^dad\|/,'pesanan dadakan'],[/^st\|.*\|habis$/,'varian habis'],[/^st\|.*\|kurang$/,'varian akan habis'],[/^tf\|/,'saran transfer'],[/^wl\|/,'produk kritis'],[/^rec\|/,'saran tambah kiriman']];
 const kindOf=k=>(KIND.find(([re])=>re.test(k))||[,'lainnya'])[1];
 function unseen(tab,keys,title){current[tab]=keys;if(active()===tab){seenAdd(tab,keys);set(tab,0);return;}const s=new Set(seenGet().k[tab]||[]);const fresh=keys.filter(k=>!s.has(k)),by={};for(const k of fresh){const t=kindOf(k);by[t]=(by[t]||0)+1;}
  const kinds=Object.keys(by);set(tab,kinds.length,kinds.length?`Baru: ${kinds.map(t=>`${by[t]} ${t}`).join(' · ')}${title?`\nSemua: ${title}`:''}`:'');}

 function stock(){
  const S=window.ForecastStock;if(!S?.dadakan)return;const t=wib(),keys=[];const parts=[];
  try{const dd=[...S.dadakan(t),...S.dadakan(shift(t,1))];for(const x of dd)keys.push(`dad|${x.date}|${x.id}|${x.pcs}`);if(dd.length)parts.push(`${dd.length} outlet ada pesanan dadakan`);}catch{}
  try{const c=S.compute();if(c?.ok){let h=0,k=0;for(const o of c.outlets)for(const it of o.items){if(it.st==='habis'){keys.push(`st|${o.id}|${it.lab}|habis`);h++;}else if(it.st==='kurang'){keys.push(`st|${o.id}|${it.lab}|kurang`);k++;}}
   if(h)parts.push(`${h} varian habis`);if(k)parts.push(`${k} varian akan habis`);
   const tr=S.transfers?.(c)?.trips||[];for(const x of tr)keys.push(`tf|${x.from}|${x.to}`);if(tr.length)parts.push(`${tr.length} saran transfer`);}}catch{}
  unseen('stock',keys,parts.join(' · '));
 }
 function wastelost(){
  const W=window.ForecastWasteLost;if(!W?.health)return;
  try{const h=W.health();const crit=(h?.items||[]).filter(x=>x.critical);const rec=[];   // owner 2026-12-15: kartu rekomendasi tambah kiriman dihapus
  unseen('wastelost',[...crit.map(x=>`wl|${x.label}`),...rec.map(x=>`rec|${x.label}`)],[crit.length?`${crit.length} produk kritis: ${crit.map(x=>x.label).slice(0,4).join(', ')}`:'',rec.length?`saran tambah kiriman: ${rec.map(x=>x.label).slice(0,4).join(', ')}`:''].filter(Boolean).join(' · '));}catch{}
 }
 function recap(){
  const A=window.ForecastDailyRecapAPI;if(!A?.canEdit?.()){set('recap',0);return;}
  const y=shift(wib(),-1),docs=window.ForecastWasteSource?.manual?.();if(!docs||hour()<8){set('recap',0);return;}
  const filled=Object.values(docs[y]?.o||{}).some(v=>v&&Object.keys(v).length);
  set('recap',filled?0:1,filled?'':'Rekap kemarin belum diisi');
 }
 function forecast(){
  const C=window.ForecastPlanCloud;if(C?.state!=='ready'||hour()<15){set('forecast',0);return;}
  const t=wib(),b=shift(t,1),rs=C.allRecords||C.records||[];
  const want=new Set(rs.filter(r=>r.date===t&&!r.deleted&&r.outlet!=='pabrik').map(r=>r.outlet)),have=new Set(rs.filter(r=>r.date===b&&!r.deleted).map(r=>r.outlet));
  const n=[...want].filter(id=>!have.has(id)).length;set('forecast',n?1:0,n?`${n} outlet belum punya rencana besok`:'');
 }
 let timer=null,last=0;
 const doRun=()=>{for(const f of [stock,wastelost,recap,forecast])try{f();}catch(e){console.warn('tab-badge',e);}};
 // Paling sering sekali per 30 detik (compute stok cukup berat); force = langsung.
 function run(force){if(force){clearTimeout(timer);timer=null;last=Date.now();doRun();return;}if(timer)return;timer=setTimeout(()=>{timer=null;last=Date.now();doRun();},Math.max(0,30000-(Date.now()-last)));}
 // Tab dibuka -> peringatan di tab itu dianggap sudah dilihat; titik juga dipasang ulang bila nav digambar ulang.
 new MutationObserver(()=>{const a=active();if(a&&current[a]){seenAdd(a,current[a]);if(state[a]?.n&&(a==='stock'||a==='wastelost'))set(a,0);}for(const [tab,v] of Object.entries(state)){const b=document.querySelector(`.focus-tabs [data-focus="${tab}"]`);if(b&&v.n>0&&!b.querySelector('.tab-badge'))set(tab,v.n,v.title);}})
  .observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:['aria-pressed'],childList:false});
 for(const ev of ['forecast-stock-live','forecast-plans-changed','forecast-transfer','pcs-data-loaded','forecast-data-refreshed','forecast-waste-source','forecast-cs-orders'])window.addEventListener(ev,()=>run(false));
 setInterval(()=>{if(!document.hidden)run(true);},120000);
 setTimeout(()=>run(true),4000);
 return {set,run:()=>run(true),get state(){return state;}};
})();
