'use strict';
// Forecast dari omzet (owner, 2026-11-10): forecaster cukup menentukan TARGET OMZET REGULER
// jaringan untuk satu tanggal; sistem membagi otomatis ke tiap outlet & tiap produk, lalu
// forecaster tinggal meneliti/mengoreksi angka yang janggal dan menyimpan semua sekaligus.
//
// Cara bagi: tiap outlet x produk punya "basis PCS" = saran reguler yang sudah ada
// (ForecastPlanner.recommend, pola hari yang sama 8 minggu + tren); kalau saran belum ada,
// median penjualan hari yang sama 8 minggu terakhir. Basis dinilai dengan harga per produk
// (ForecastPlanner.prices) -> total basis B. Semua basis dikali k = target / B lalu dibulatkan,
// jadi porsi antar-outlet dan komposisi produk tiap outlet tetap mengikuti polanya masing-masing,
// hanya levelnya yang mengikuti target. Pesanan tercatat ditambahkan terpisah (tidak ikut dibagi).
//
// Revisi 2026-11-10 (owner): semua yang dulu harus dibuka per outlet kini bisa langsung di
// halaman ini -- produk lain (Box Mini, roti, Whip, dst.) jadi kolom di tabel utama dan bisa
// ditambah dari atas; klik nama outlet untuk mengubah pesanan & catatan outlet itu.
// Disimpan memakai skema rencana yang sama (forecastPlans, customItems) -- tidak ada perubahan rules.
window.ForecastTopdown=(()=>{
 const model=window.ForecastPlanner;
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const nf=n=>n==null?'—':Math.round(n).toLocaleString('id-ID');
 const rp=n=>n==null?'—':'Rp'+nf(n);
 const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Jakarta'});
 const data=()=>window.PcsPanels.data();
 const cloud=()=>window.ForecastPlanCloud||{state:'loading',records:[]};
 const name=id=>window.OUTLET_INTELLIGENCE?.outlets?.[id]?.name||id;
 const SHORT=[['Ogura','Cheese'],['Ogura','Choco'],['Malmil','Cheese'],['Malmil','Choco'],['Mini','Cheese'],['Mini','Choco'],['Mini','Durian'],['Classic','Keju'],['Classic','Ekstra'],['Chiffon','Butter'],['Lite','Ekstra'],['Lite','Keju']];
 // Produk lain = daftar di Pengaturan › Produk (forecast-products.js); tidak bisa ditambah/
 // dihapus dari halaman ini (owner 2026-11-10: supaya tidak terpencet saat menyusun forecast).
 // Roti punya penjualan ESB di indeks 12-14 -> diberi saran median hari sama (cocok nama/alias).
 const ROTI={'roti sosis':12,'roti abon':13,'roti coklat':14,'malmil cheese less sugar':18,'malmil choco less sugar':19,'malmil chocolate less sugar':19};
 const low=s=>String(s||'').trim().toLowerCase();
 const PR=()=>window.ForecastProducts;
 const rotiIdx=nm=>{const x=PR().match(nm),keys=[nm,...(x?.aliases||[])].map(low);for(const k of keys)if(ROTI[k]!=null)return ROTI[k];return null;};
 const BUFFERS=[-5,-3,0,3,5];
 const pct1=n=>n.toLocaleString('id-ID',{maximumFractionDigits:1});
 // Saran buffer dari kondisi 7 tanggal terakhir yang sudah diisi tim (owner 2026-11-10: buffer
 // jangan selalu plus -- jaga waste). Waste tinggi & jarang habis -> kurangi; sering habis &
 // waste rendah -> tambah; dua-duanya tinggi -> masalah komposisi, bukan jumlah -> tetap.
 // Besarnya 3% (5% kalau sudah lebih dari 1,5x ambang), sama untuk jaringan maupun per outlet.
 function bufferFor(r,W,L){
  const w=r?.wastePct,l=r?.lostPct;if(w==null&&l==null)return {pct:0,kind:'nodata'};
  const wHigh=w!=null&&w>W,lHigh=l!=null&&l>L;
  if(wHigh&&!lHigh)return {pct:w>W*1.5?-5:-3,kind:'minus'};
  if(lHigh&&!wHigh)return {pct:l>L*1.5?5:3,kind:'plus'};
  return {pct:0,kind:wHigh&&lHigh?'mix':'ok'};
 }
 function describe(r,W){const parts=[];if(r?.wastePct!=null)parts.push(`waste ${pct1(r.wastePct)}% (ambang ${pct1(W)}%)`);if(r?.lostPerDay!=null)parts.push(`habis stok ±${Math.round(r.lostPerDay)} mnt/hari`);return parts.join(', ');}
 let date=null,cache=null,draft=null,message='',saving=false,prog=null;
 window.addEventListener?.('forecast-data-refreshed',()=>{cache=null;});
 window.addEventListener?.('forecast-sources-loaded',()=>{cache=null;});
// Data lost harian datang belakangan (dok privat): draft yang dibagi sebelum data itu ada & belum diubah siapa pun dibagi
// ulang sekali supaya tambahan permintaan ikut masuk (prediksi Dashboard sudah memuatnya -- harus cocok).
// Juga draft lama (dibuat sebelum fitur ini, dmN belum ada) yang belum diubah.
// Stok Chiffon pabrik (Rekap Produksi) baru terbaca / berubah: rencana yang belum diubah forecaster dibagi ulang supaya
// tambahan Chiffon mengikuti stok nyata (owner 2026-12-11).
// tanda isi stok (bukan jam baca) supaya pembacaan 15 menitan dengan angka sama tidak membagi ulang
const fpAt=()=>{const d=window.ForecastFactoryProd?.days?.[date];if(!d)return '';let f=[];try{f=factoryOrders(date)?.qty||[];}catch{}return 't1|'+[7,8,10,11].map(p=>(d[p]?.pcs||0)+':'+Math.round(Number(f[p])||0)).join('/');};
function dmRealloc(){try{if(!draft||(draft.dmN!==0&&draft.dmN!==undefined&&(draft.fpAt||'')===fpAt())||draft.date!==date||locked()||compute().ids.some(id=>record(id))||!(window.ForecastDemandAdd?.forDate?.(date)?.pcs>0)||hasEdits())return false;
 draft.auto=allocate(draft.target,draft.perOutlet);draft.cells=JSON.parse(JSON.stringify(draft.auto));draft.dmN=lastDmN;draft.fpAt=fpAt();draft.chTrim=lastTrim;draft.mm={};draft.wadj={};persist();return true;}catch(e){console.warn('dm-realloc',e);return false;}}
window.addEventListener?.('forecast-lost-daily',()=>{cache=null;if(dmRealloc()&&document.querySelector('.ft-wrap'))rerender();});
window.addEventListener?.('forecast-factory-prod',()=>{if(dmRealloc()&&document.querySelector('.ft-wrap'))rerender();});
 // ---- Saran buffer HUJAN per outlet (owner 2026-11-12) ----
 // Ramalan peluang hujan (Open-Meteo, rata-rata harian) untuk tanggal kiriman. Outlet berpeluang
 // hujan tinggi diberi SARAN penurunan kiriman; forecaster yang memutuskan (klik per outlet atau
 // sekaligus), tidak pernah otomatis. Riset 2025-26: hujan deras rata-rata cuma -2% omzet, tapi
 // owner sengaja minta saran yang lebih besar sebagai alat bantu -- keputusan tetap di forecaster.
 // Ambang "hujan tinggi" = Pengaturan > Cuaca (highRiskProb, bawaan 60%).
 let rain={date:null,map:null,loading:false};
 const rainPrefs=()=>window.ForecastSettings?.get?.()?.weather||{rainLabelProb:45,highRiskProb:60};
 function rainOf(id){if(rain.date!==date||!rain.map)return null;const d=rain.map.get(id)?.days?.[0];return d&&!d.error&&d.probability!=null?d:null;}
 function rainCut(prob){const hi=rainPrefs().highRiskProb??60;return prob==null||prob<hi?0:prob>=Math.min(95,hi+20)?-15:-10;}
 function loadRain(ids){
  const t=today(),max=model.shift(t,15);if(date<t||date>max||!window.WeatherForecast?.getNetwork)return;
  if(rain.date===date&&(rain.map||rain.loading))return;
  const d=date;rain={date:d,map:null,loading:true};
  window.WeatherForecast.getNetwork(ids,d).then(m=>{if(rain.date!==d)return;rain={date:d,map:m,loading:false};rerender();},()=>{if(rain.date===d)rain.loading=false;});
 }
 // Terapkan / batalkan saran hujan untuk satu outlet. Angka sebelum diturunkan disimpan supaya
 // "batal" mengembalikan persis seperti semula.
 // Catatan Master (owner 2026-12-07): perubahan dari fitur web (hujan, Malmil, list habis, angkatan) dicatat terpisah
 // supaya laporan kepatuhan hanya menghitung ubahan manual.
 function wAdd(id,p,d){if(!d||!draft)return;draft.wadj=draft.wadj||{};const r=draft.wadj[id]=draft.wadj[id]||{};r[p]=(r[p]||0)+d;}
 function applyRain(id,pct){if(!draft.rain)draft.rain={};if(draft.rain[id])return;const base=draft.cells[id].map(String);draft.cells[id]=base.map(v=>String(Math.max(0,Math.round(qtyOf(v)*(1+pct/100)))));const d=draft.cells[id].map((v,p)=>qtyOf(v)-qtyOf(base[p]));d.forEach((x,p)=>wAdd(id,p,x));draft.rain[id]={pct,base,d};}
 function undoRain(id){const r=draft.rain?.[id];if(!r)return;draft.cells[id]=r.base.map(String);(r.d||[]).forEach((x,p)=>wAdd(id,p,-x));delete draft.rain[id];}
 function rainChip(id){
  const d=rainOf(id);if(!d)return '';const pr=Math.round(d.probability),cut=rainCut(pr),lab=rainPrefs().rainLabelProb??45,on=draft.rain?.[id];
  if(!cut&&!on)return '';
  const mm=d.precipitationMm!=null?` · ${d.precipitationMm.toLocaleString('id-ID',{maximumFractionDigits:1})} mm`:'';
  const chip=`<span class="ft-rain ${cut?'hi':''}" title="Peluang hujan ${pr}%${mm}">🌧️ ${pr}%</span>`;
  if(on)return chip+`<button type="button" class="ft-rain-btn on" data-ft-rain-undo="${esc(id)}" title="Kiriman outlet ini sudah diturunkan ${Math.abs(on.pct)}% karena hujan. Klik untuk membatalkan.">✓ −${Math.abs(on.pct)}% · batal</button>`;
  return chip+(cut?`<button type="button" class="ft-rain-btn" data-ft-rain-apply="${esc(id)}:${cut}" title="Saran: turunkan reguler 12 produk inti outlet ini ${Math.abs(cut)}% karena peluang hujan tinggi">−${Math.abs(cut)}%</button>`:'');
 }
 // Event pada tanggal kiriman (owner 2026-12-04): pemberitahuan di "Saran untuk tanggal ini" + tanda 📅 di
 // kolom outlet terdampak. Estimasi = median efek event serupa sebelumnya (forecast-calendar.js). Hanya saran;
 // angka kiriman tidak diubah otomatis.
 let evMarks=new Map(),evDate='';
 function evList(){try{return window.ForecastCalendar?.forDate?.(date)||[];}catch{return [];}}
 function eventAdvice(c){
  const L=evList();try{evMarks=window.ForecastCalendar?.outletMarks?.(date)||new Map();}catch{evMarks=new Map();}evDate=date;
  if(!L.length)return '';const P=window.ForecastCalendar.pctTxt,t=today(),rel=date===t?'hari ini':date===model.shift(t,1)?'besok':'pada tanggal ini';
  const sc=x=>x.scope==='all'?'semua outlet':x.scope.map(name).join(', ');
  return `<div class="ft-event"><b>📅 ${L.length} event ${rel}</b><ul>${L.map(x=>`<li><button type="button" class="ft-evlink" data-ft-event="${esc(x.e.id)}">${esc(x.e.title)}</button><span>${esc(sc(x))}</span>${x.pct!=null?`<em class="${x.pct>=0?'up':'dn'}">${x.est?'estimasi ':'tercatat '}${P(x.pct)}</em>`:'<em>belum ada pembanding</em>'}</li>`).join('')}</ul><small>Outlet terdampak ditandai 📅 di tabel. Estimasi dari event serupa sebelumnya — angka kiriman tidak diubah otomatis, sesuaikan sendiri bila perlu.</small></div>`;
 }
 function evChip(id){
  if(evDate!==date)return '';const L=evMarks.get(id);if(!L?.length)return '';const P=window.ForecastCalendar.pctTxt,top=L.find(x=>x.pct!=null)||L[0];
  const tip=L.map(x=>`${x.e.title}${x.pct!=null?` · ${P(x.pct)}`:''}${x.base!=null&&x.est!=null?` (normal ${Math.round(x.base)} → ±${Math.round(x.est)} pcs)`:''}`).join('\n');
  return `<button type="button" class="ft-evchip" data-ft-event="${esc(top.e.id)}" title="${esc(tip)}">📅${top.pct!=null?' '+P(top.pct):''}${L.length>1?` +${L.length-1}`:''}</button>`;
 }
 document.addEventListener('click',e=>{const b=e.target.closest?.('[data-ft-event]');if(b){e.preventDefault();window.ForecastCalendar?.open?.(b.dataset.ftEvent);}});
 window.addEventListener('forecast-calendar-changed',()=>{if(!document.querySelector('.ft-wrap'))return;const a=document.activeElement;if(a&&a.closest?.('.ft-wrap')&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))return;rerender();});
 function rainSummary(c){
  const t=today();if(date<t||date>model.shift(t,15))return '';
  if(rain.date===date&&rain.loading)return '';
  if(rain.date!==date||!rain.map)return '';
  const hi=c.ids.map(id=>({id,d:rainOf(id)})).filter(x=>x.d&&rainCut(x.d.probability)).sort((a,b)=>b.d.probability-a.d.probability);
  const pending=hi.filter(x=>!draft.rain?.[x.id]),applied=c.ids.filter(id=>draft.rain?.[id]).length;
  if(!hi.length&&!applied)return '';
  const names=hi.slice(0,4).map(x=>`<b>${esc(name(x.id))}</b> ${Math.round(x.d.probability)}%`).join(', ')+(hi.length>4?` dan ${hi.length-4} outlet lain`:'');
  return `<div class="ft-rain-sum"><p>🌧️ <b>${hi.length} outlet</b> berpeluang hujan tinggi: ${names}. Saran: turunkan kiriman outlet tersebut 10–15%. Keputusan di Anda — klik tombol % di samping nama outlet, atau sekaligus:</p><div>${pending.length?`<button type="button" class="button" data-ft-rain-all>Turunkan semua (${pending.length} outlet)</button>`:''}${applied?`<button type="button" class="button quiet" data-ft-rain-none>Batalkan semua penurunan hujan (${applied})</button>`:''}</div></div>`;
 }
 const draftKey=()=>'omaopa-topdown-v2:'+date;
 const dateLabel=d=>new Date(d+'T12:00:00+07:00').toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
 const wd=d=>new Date(d+'T12:00:00Z').getUTCDay();
 const median=a=>a.length?model.quantile(a,.5):null;
 function persistLocal(){try{localStorage.setItem(draftKey(),JSON.stringify(draft));}catch{}}
 function persist(){persistLocal();liveCheck();}
 // ---- Draft langsung antar akun (owner 2026-12-08) ----
 // Dulu isian tabel sebelum Simpan hanya ada di browser pengisi, jadi Master / Factory Manager / SPV melihat 0.
 // Kini tiap outlet (dan bagian atas: target, pesanan pabrik, angkatan) dikirim ke forecastDraftLive/<tanggal>
 // ±1 dtk setelah diubah; akun lain menerima langsung. Satuan sinkron = satu outlet (string JSON), jadi dua orang
 // yang mengisi outlet berbeda tidak saling menimpa. Rencana TERSIMPAN yang lebih baru (seen) selalu menang.
 const CID=Math.random().toString(36).slice(2,10),LTOP=['target','perOutlet','fac','prodOverride','prodExtra','miniStock'];
 const live={date:null,loaded:false,sync:{},rem:{},dirty:new Set(),timer:0,by:null,byName:'',at:0,cid:'',pend:false};
 const rowOf=id=>JSON.stringify({c:draft.cells[id],ord:draft.orders[id],ex:draft.extra[id],n:draft.notes[id]??'',seen:draft.seen?.[id]||0,rain:draft.rain?.[id]||null,mm:draft.mm?.[id]||null,wadj:draft.wadj?.[id]||null,auto:draft.auto?.[id]||null});
 const topOf=k=>JSON.stringify(draft[k]??null);
 const liveKeys=()=>[...Object.keys(draft.cells||{}).map(id=>'o:'+id),...LTOP.map(k=>'t:'+k)];
 const liveVal=k=>k.startsWith('o:')?rowOf(k.slice(2)):topOf(k.slice(2));
 const canPush=()=>cloud().state==='ready'&&typeof cloud().livePush==='function';
 function liveMark(k){if(draft)live.sync[k]=liveVal(k);}
 function liveCheck(){
  if(!draft||!live.loaded||live.date!==draft.date||!canPush())return;
  for(const k of liveKeys())if(live.sync[k]!==liveVal(k))live.dirty.add(k);
  if(live.dirty.size){clearTimeout(live.timer);live.timer=setTimeout(livePush,900);}
 }
 function livePush(){
  if(!draft||!live.dirty.size||live.date!==draft.date||!canPush())return;
  const o={},t={},keys=[...live.dirty];live.dirty.clear();
  for(const k of keys){const v=liveVal(k);live.sync[k]=v;(k.startsWith('o:')?o:t)[k.slice(2)]=v;}
  cloud().livePush(draft.date,{o,t,cid:CID}).catch(e=>{for(const k of keys)live.dirty.add(k);if(e?.code==='permission-denied'){live.loaded=false;return;}clearTimeout(live.timer);live.timer=setTimeout(livePush,5000);});
 }
 function applyRow(id,s){let r;try{r=JSON.parse(s);}catch{return false;}if(!r||!Array.isArray(r.c)||!draft.cells[id])return false;
  if((r.seen||0)<(draft.seen?.[id]||0))return false;
  draft.cells[id]=r.c.map(String);if(Array.isArray(r.ord))draft.orders[id]=r.ord.map(String);if(r.ex&&typeof r.ex==='object')draft.extra[id]=r.ex;draft.notes[id]=String(r.n??'');draft.seen[id]=r.seen||0;
  for(const [f,v] of [['rain',r.rain],['mm',r.mm],['wadj',r.wadj],['auto',r.auto]]){if(v==null){if(draft[f])delete draft[f][id];}else{draft[f]=draft[f]||{};draft[f][id]=v;}}
  return true;}
 function onLive(d,doc){
  if(!draft||d!==live.date||d!==draft.date||doc===undefined)return;
  const first=!live.loaded;live.loaded=true;let changed=false;
  const o=doc?.o||{},t=doc?.t||{};
  if(doc&&doc.cid!==CID){live.by=doc.by||null;live.byName=String(doc.byName||'');live.at=doc.at?.toMillis?.()||Date.now();live.cid=doc.cid||'';}
  for(const k of liveKeys()){
   const isO=k.startsWith('o:'),f=k.slice(2),rv=(isO?o:t)[f];
   if(rv==null){if(first){if(cloud().isForecaster&&canPush())live.dirty.add(k);else liveMark(k);}continue;}
   if(live.dirty.has(k)||rv===live.rem[k])continue;
   live.rem[k]=rv;
   if(rv===liveVal(k)){live.sync[k]=rv;continue;}
   if(isO){if(applyRow(f,rv))changed=true;}
   else{try{const v=JSON.parse(rv);if(!(f==='fac'&&(v?.seen||0)<(draft.fac?.seen||0))){draft[f]=v;changed=true;}}catch{}}
   liveMark(k);
  }
  if(changed){persistLocal();proposal=null;liveRender();}
  if(live.dirty.size){clearTimeout(live.timer);live.timer=setTimeout(livePush,900);}
  else if(first&&doc&&doc.cid!==CID)liveRender();
 }
 function liveEnsure(){
  if(!draft)return;const c=cloud();if(typeof c.liveWatch!=='function')return;
  if(live.date!==draft.date){clearTimeout(live.timer);Object.assign(live,{date:draft.date,loaded:false,sync:{},rem:{},dirty:new Set(),by:null,byName:'',at:0,cid:''});}
  c.liveWatch(draft.date,onLive);
 }
 // Sedang mengetik di tabel -> jangan render ulang (fokus & kursor hilang); tunda sampai keluar dari kotak.
 const typing=()=>{const a=document.activeElement;return !!(a&&a.closest?.('.ft-wrap,.fpd-wrap,#ft-prod')&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));};
 function liveRender(){if(typing()){live.pend=true;return;}live.pend=false;rerender();}
 // Owner 2026-12-22: tab dibuka sebelum semua data termuat -> prediksi yang tersimpan di cache tertinggal dari Dashboard.
 // Dicek tiap 3 dtk (predict() Dashboard sudah di-memo, jadi ringan): bila berbeda, hitung & gambar ulang dengan rumus yang
 // sama. Target dan isian draf tidak disentuh; selama ada yang mengetik atau menyimpan, ditunda.
 const predSig=p=>p?[p.pure,p.total,p.cap,p.dem].map(v=>Math.round(Number(v)||0)).join('/')+(p.pinned?'/k':''):'';
 function predFresh(){if(document.hidden||saving||!cache||!date||!cache.key.startsWith(date+'|')||typing()||!document.querySelector('.ft-wrap'))return;
  let now='';try{now=predSig(window.ForecastDashboard?.predict?.(date)||null);}catch{return;}
  if(!now||now===cache.predSig)return;cache=null;liveRender();}
 setInterval(predFresh,3e3);
 document.addEventListener('focusout',()=>{if(live.pend)setTimeout(()=>{if(live.pend&&!typing()){live.pend=false;rerender();}},400);});
 // Hemat read: sambungan langsung ditutup bila halaman Buat forecast / Rencana produksi tidak sedang terbuka
 // (dicek tiap 30 dtk); dibuka lagi otomatis (1 read) saat halaman itu dibuka kembali.
 setInterval(()=>{const open=!!document.querySelector('.ft-wrap');if(!live.loaded&&open&&draft){liveEnsure();return;}if(!live.loaded||open)return;if(live.dirty.size)livePush();cloud().liveUnwatch?.();live.loaded=false;},30e3);
 function liveNote(){
  if(!live.byName)return '';const ago=Date.now()-live.at;if(!(ago<6*3600e3))return '';
  const hm=new Date(live.at).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Jakarta'});
  return `<p class="ft-live-note"><i></i>Tabel ini tersambung langsung — isian terakhir oleh <b>${esc(live.byName)}</b> pukul ${esc(hm)}${ago<120e3?' (sedang mengisi)':''}. Angka ikut berubah otomatis tanpa perlu Simpan.</p>`;
 }
 function groups(ids){
  const G=window.ForecastShipping?.groups||[],seen=new Set(),out=[];
  for(const g of G){const list=g.outlets.map(([id])=>id).filter(id=>ids.includes(id));list.forEach(id=>seen.add(id));if(list.length)out.push({name:g.name,color:g.color,ids:list});}
  const rest=ids.filter(id=>!seen.has(id)).sort((a,b)=>name(a).localeCompare(name(b)));if(rest.length)out.push({name:'Lainnya',color:'#6b7a88',ids:rest});
  return out;
 }
 function orderQty(id){const pre=data().orders.days.find(r=>r.date===date&&r.id===id);return pre?.qty?.map((v,p)=>Number.isInteger(v)?v:pre.knownQty?.[p]||0)||Array(12).fill(0);}
 // Pesanan untuk pabrik (bukan outlet) -- direkap terpisah oleh pcs_orders.py (factoryDays).
 function sheetFactory(d=date){const f=data().orders?.factoryDays;if(!Array.isArray(f))return null;const r=f.find(x=>x.date===d);return r?{...r,qty:r.qty.map((v,p)=>Number.isInteger(v)?v:r.knownQty?.[p]||0),partial:r.qty.some(v=>v===null)}:{date:d,qty:Array(12).fill(0),orders:0,partial:false};}
 // Pesanan PABRIK (owner 2026-11-19): pesanan yang diambil di pabrik / dari manajemen sebelah.
 // Tetap TEREKAM di database tim yang sama (forecastPlans, kunci <tanggal>_pabrik) supaya ada
 // riwayat & rekap, tapi BUKAN outlet: tidak dipakai prediksi, akurasi, monitoring outlet, atau
 // omzet prediksi; tetap menambah jumlah angkatan. Angka awal dari sheet PESANAN.
 // Yang dipakai: draft halaman ini > rekaman tim > sheet.
 const FAC_ID='pabrik';
 function factoryOrders(d=date){
  if(d===date&&draft?.fac&&draft.date===date){const qty=draft.fac.cells.map(v=>Math.round(qtyOf(v)));return {date:d,qty,orders:0,partial:false,manual:true};}
  const r=cloud().records.find(x=>x.date===d&&x.outlet===FAC_ID);if(r)return {date:d,qty:r.plan.orders.map(Number),orders:0,partial:false,manual:true};
  return sheetFactory(d);
 }
 function ensureFac(){
  const r=record(FAC_ID);
  if(!draft.fac||(r&&(draft.fac.seen||0)<r.revision)){const sh=sheetFactory();draft.fac={cells:(r?r.plan.orders:(sh?.qty||Array(12).fill(0))).map(String),seen:r?.revision||0};return true;}
  return false;
 }
 function facStatus(){
  const r=record(FAC_ID),cur=draft.fac.cells.map(v=>Math.round(qtyOf(v)));
  if(r)return r.plan.orders.every((v,p)=>v===cur[p])?['saved',`Terekam v${r.revision}`]:['changed',`Berubah · v${r.revision}`];
  return cur.some(v=>v>0)?['new','Belum terekam']:['saved','Tidak ada pesanan'];
 }
 // Dihitung sekali per tanggal (recommend 28 outlet cukup berat).
 // Mode optimis (owner 2026-11-23): saran tidak dikurangi, dan porsi lebih besar ke produk yang paling sering habis.
 const OPT_FROM='2026-11-25',OPT_TILT={2:1.05,3:1.05,7:1.12,8:1.12,9:1.12,10:1.12,11:1.12};
 const optimistic=()=>!!date&&date>=OPT_FROM&&window.ForecastSettings?.get?.().display?.optimistic!==false;
 function compute(){
  const d=data(),recsAll=cloud().records||[];cloud().watch?.(model.shift(date,-28),date);
  const key=date+'|'+d.sales.days.length+'|'+(d.orders?.days?.length||0)+'|'+recsAll.filter(r=>r.date<date).length+'|'+optimistic()+'|cs'+(window.ForecastCsOrders?.version||0);
  if(cache?.key===key)return cache;
  const ids=[...d.sales.outletIds],from=model.shift(date,-56),byOutlet=new Map();
  for(const r of d.sales.days){if(r.date<from||r.date>=date||!r.complete||!Array.isArray(r.qty)||wd(r.date)!==wd(date))continue;if(!byOutlet.has(r.id))byOutlet.set(r.id,[]);byOutlet.get(r.id).push(r);}
  const outlets=new Map(),lwDate=model.shift(date,-7);let B=0;
  for(const id of ids){
   // Saran per produk ikut performa rencana tim 28 hari (kirim vs terjual) -- owner 2026-11-13.
   const recs=model.recommendWithPerformance(d.sales,d.orders,id,date,recsAll),prices=model.prices(window.FORECAST_REALIZED_PRICES,id,date),hist=byOutlet.get(id)||[];
   const base=recs.map((r,p)=>{if(r.central!=null)return r.central;const m=median(hist.map(x=>x.qty[p]||0));return m==null?0:m;});
   const value=base.reduce((s,q,p)=>s+q*(prices[p].value||0),0);B+=value;
   const roti={};for(const i of Object.values(ROTI)){const v=hist.filter(x=>x.qty.length>i).map(x=>x.qty[i]||0);roti[i]=v.length>=3?Math.round(median(v)):null;}
   const lwRow=d.sales.days.find(x=>x.id===id&&x.date===lwDate&&x.complete&&Array.isArray(x.qty)),lwOrd=d.orders.days.find(x=>x.id===id&&x.date===lwDate);
   const lw=lwRow?Math.max(0,lwRow.qty.slice(0,12).reduce((a,b)=>a+(b||0),0)-(lwOrd?.knownQty||lwOrd?.qty||[]).reduce((a,b)=>a+(Number(b)||0),0)):null;
   outlets.set(id,{id,recs,prices,base,value,orders:orderQty(id),roti,lw});
  }
  // Target bagi otomatis tanpa tambahan lost-tertangkap (owner 2026-12-04): tambahan itu dikirim lewat saran Malmil.
  const pred0=window.ForecastDashboard?.predict?.(date)||null,pred=pred0?{...pred0,pure:pred0.pure!=null?pred0.pure-(pred0.cap||0)-(pred0.dem||0):null}:null;
  let wl=null;try{wl=window.ForecastDashboard?.recentWasteLost?.(7)||null;}catch{}
  const W=wl?.wasteThreshold??3.5,L=wl?.lostThreshold??4.5;
  for(const [id,o] of outlets){const r=wl?.byOutlet.get(id);o.wl=r;o.adj=bufferFor(r,W,L);}
  const rawNet=bufferFor(wl?.net,W,L),net=optimistic()&&rawNet.pct<0?{pct:0,kind:'opt'}:rawNet;
  let pDown=0,pUp=0,pOut=new Set();for(const [id,o] of outlets)o.recs.forEach(r=>{if(!r.perf)return;if(r.perf.f<1){pDown++;pOut.add(id);}else if(r.perf.f>1)pUp++;});
  cache={key,predSig:predSig(pred0),ids,outlets,B,pred,wl,net,W,L,groups:groups(ids),perfSum:{down:pDown,up:pUp,outlets:pOut.size}};return cache;
 }
 const record=id=>cloud().records.find(r=>r.date===date&&r.outlet===id);
 // Pembulatan "sisa terbesar": semua dibulatkan ke bawah dulu, lalu PCS ditambahkan satu per
 // satu ke sel dengan pecahan terbesar sampai omzet hasil bagi mendekati target (selisih kurang
 // dari harga 1 PCS) -- pembulatan biasa bisa meleset ratusan ribu rupiah di 28 outlet x 12 produk.
 // perOutlet: porsi outlet digeser sesuai saran buffer outletnya (waste tinggi dikurangi, sering
 // habis ditambah), lalu dinormalkan lagi supaya TOTAL jaringan tetap = target.
 // ---- Center & Stand Alone (owner 2026-11-19) ----
 // Transfer hanya terjadi antar outlet yang berdekatan. CENTER = outlet ramai yang dikelilingi
 // banyak outlet, dijadikan cadangan stok: outlet lain di kelompoknya dikirim lebih sedikit dan
 // selisihnya ditaruh di Center; kalau outlet lain kehabisan, Center yang menutup lewat transfer.
 // STAND ALONE = outlet yang jauh dari outlet lain (tidak bisa transfer) -- ditandai supaya
 // forecaster lebih hati-hati; penyesuaian prediksinya menyusul bertahap per area.
 // Uji mundur Semarang kota 21 Okt-18 Nov (pcs, 12 produk, transfer hanya dari Center):
 //   saran tanpa Center: waste 9,5% / kurang 12,3% (mesin cadangan: 12,5% / 10,8%)
 //   Center UNDIP+UNNES, outlet lain 85% (min 1 pcs bila ada saran): waste 7,1% / kurang 9,9%
 //   (mesin cadangan: 9,9% / 8,1%) -- waste & kekurangan turun bersamaan.
 const CLUSTERS=[
  {name:'Semarang kota',ids:['unnes','undip','sampangan','udinus','gajah-raya','unimus','ngaliyan'],centers:['undip','unnes'],share:.85,bt:[[9.5,12.3],[7.1,9.9]]},
  // Diperluas 2026-11-19 (uji mundur 21 Okt-18 Nov, waste/kurang tanpa -> dengan Center):
  //   Solo kota 15,3/15,4 -> 8,8/8,9 · Klaten 12,3/12,5 -> 9,9/10,1 · Jogja utara 19,3/19,4 ->
  //   14,0/14,2 · Jogja barat 11,7/20,2 -> 9,3/17,8 · Magelang 16,9/17,5 -> 13,0/13,6.
  //   Klaten & Jogja utara diubah owner di bawah (Klaten tanpa Center -> UMS; Jogja utara -> Jakal UII).
  {name:'Solo kota',ids:['uns','ums','makamhaji','nusukan','laweyan'],centers:['uns','ums'],share:.85,bt:[[15.3,15.4],[9.7,8.2]]},
  // Owner 2026-11-19: Klaten TANPA Center -- Merbabu & Rajawali jadi anggota (85%), selisihnya ke UMS
  // (Center terdekat, di luar kelompok) dan kalau terpaksa transfer dari UMS. Uji mundur: Klaten
  // 12,3/12,5 -> 5,9/13,7; Solo kota (UMS menampung selisih Klaten) 15,3/15,4 -> 9,7/8,2.
  // Owner 2026-11-19: Jogja SATU area, Center = Jakal UII (Nusa Indah 6 km, Tajem 7 km, Godean 13 km,
  // UMY 16 km). Uji: 16,2/19,7 -> 10,3/13,8 (lebih baik dari 2 kelompok utara+barat terpisah).
  {name:'Klaten',ids:['merbabu','rajawali'],centers:['ums'],share:.85,bt:[[12.3,12.5],[5.9,13.7]]},
  {name:'Jogja',ids:['jakal-uii','nusa-indah','tajem','godean','umy'],centers:['jakal-uii'],share:.85,bt:[[16.2,19.7],[10.3,13.8]]},
  {name:'Magelang',ids:['pemuda-magelang','muntilann'],centers:['pemuda-magelang'],share:.85,bt:[[16.9,17.5],[13.0,13.6]]},
 ];
 const STAND_ALONE=['ambarawa','uksw','boyolali','sragen','karanganyar','sukoharjo','temanggung']; // Temanggung: keputusan owner 2026-11-23
 const roleOf=id=>CLUSTERS.some(c=>c.centers.includes(id))?'center':STAND_ALONE.includes(id)?'stand':null;
 // Owner 2026-11-23: potongan 15% anggota -> Center DIMATIKAN. Uji 4-19 Nov (transfer sesuai kebutuhan):
 // aturan ini menambah waste DAN lost. Data kelompok tetap dipakai untuk peta/label. Aktifkan lagi hanya setelah diuji.
 const CENTER_CUT_ENABLED=false;
 function applyCenters(cells){
  if(!CENTER_CUT_ENABLED)return;
  for(const cl of CLUSTERS){
   const ids=cl.ids.filter(id=>cells[id]),cs=cl.centers.filter(id=>cells[id]);if(!cs.length)continue;
   for(let p=0;p<12;p++){
    let moved=0;for(const id of ids){if(cs.includes(id))continue;const q=cells[id][p]||0,n=Math.max(q>0?1:0,Math.floor(q*cl.share+1e-9));moved+=q-n;cells[id][p]=n;}
    if(!moved)continue;const w=cs.map(id=>(cells[id][p]||0)+1),W=w.reduce((a,b)=>a+b,0);let left=moved;
    cs.forEach((id,i)=>{const add=i===cs.length-1?left:Math.round(moved*w[i]/W);cells[id][p]=(cells[id][p]||0)+add;left-=add;});
   }
  }
 }
 // Model pembagian (owner 2026-11-23): setelah total tiap produk inti terbentuk, porsi antar outlet
 // mengikuti model malam. Total per produk dan produk lain tidak berubah. Tanpa data model, tetap median.
 function applyModelSplit(cells,c,wOf){
  const M=window.FORECAST_MODEL_SPLIT,day=M?.schemaVersion===1?M.dates?.[date]:null;if(!day)return;
  for(let p=0;p<4;p++){const ids=[...c.outlets.keys()].filter(id=>cells[id]&&Number.isFinite(day[id]?.[p])&&day[id][p]>=0);if(ids.length<24)continue;
   const N=ids.reduce((s,id)=>s+(cells[id][p]||0),0),w=Object.fromEntries(ids.map(id=>[id,day[id][p]*wOf(c.outlets.get(id))])),W=ids.reduce((s,id)=>s+w[id],0);if(!(N>0&&W>0))continue;
   const raw=ids.map(id=>({id,v:w[id]*N/W})),base=raw.map(x=>Math.floor(x.v));let left=N-base.reduce((a,b)=>a+b,0);
   raw.map((x,i)=>({i,f:x.v-base[i],id:x.id})).sort((a,b)=>b.f-a.f||a.id.localeCompare(b.id)).forEach(x=>{if(left>0){base[x.i]++;left--;}});
   ids.forEach((id,i)=>{cells[id][p]=base[i];});}
 }
 // Kenaikan terarah "hati-hati" (owner 2026-11-30, otomatis tanpa notifikasi): outlet x produk yang 14 hari
 // terakhir habis >=70% hari dan sisa (waste) <=10% hari, minimal 7 hari terdata, ditambah setengah rata-rata
 // lost-nya, maks 3 pcs. Uji mundur 9-25 Nov (aturan dipilih 22 Okt-8 Nov): +29 pcs/hari, untung +Rp1,5 jt
 // per 17 hari, waste +0,21 poin. Mini tidak ikut (rencana Mini memakai logika stok/angkatan sendiri).
 const RAISE_P=[0,1,2,3,7,8,9,10,11],RAISE_LAB=[0,1,2,3,null,null,null,7,8,9,11,12];
 function applyTargetedRaise(cells){
  const S=window.STOCK_DAILY?.days,L=window.ForecastLostDaily?.days;if(!S||!L||!date)return;
  const sh=k=>new Date(Date.parse(date+'T00:00:00Z')+k*864e5).toISOString().slice(0,10);
  for(const id of Object.keys(cells))for(const p of RAISE_P){const lab=RAISE_LAB[p];let n=0,so=0,wd=0,lost=0;
   for(let k=1;k<=14;k++){const d=sh(-k),x=S[d]?.[id]?.[lab],nx=S[sh(-k+1)]?.[id]?.[lab],lo=L[d]?.[id]?.[lab];
    if(!x||x[5]!==1||!(x[1]>0)||!S[sh(-k+1)])continue;n++;if(x[4]<=0)so++;if((nx?.[6]||0)>0)wd++;lost+=lo?.[1]||0;}
   if(n<7||so/n<.7||wd/n>.1)continue;const add=Math.min(3,Math.round(.5*lost/n));if(add>0)cells[id][p]=(Number(cells[id][p])||0)+add;}
 }
 // Tambahan dari list habis harian (owner 2026-11-23). Isinya angka tujuan per outlet & produk dari dokumen
 // privat. Tidak pernah menimpa rencana tersimpan sendiri: forecaster menekan tombol, meneliti, lalu menyimpan.
 // Saran tambah Malmil (owner 2026-12-04, uji 25 Nov-3 Des: tim + setengah selisih ke permintaan sebenarnya =
 // laba +Rp1,6 jt/8 hari, sisa Malmil 10,0% -> 11,5%). Permintaan = terjual + lost (riwayat lost harian), median
 // hari yang sama 8 minggu x tren. Pengaman supaya tidak overstok: hanya Malmil Cheese/Choco; min. 3 sampel hari
 // sama & min. 2 di antaranya benar-benar habis (ada lost); tambah = setengah selisih, maks. 40% reguler & 8 pcs,
 // min. 2 pcs; outlet yang sudah dipotong hujan dilewati. Hanya saran -- diterapkan lewat tombol, lalu disimpan.
 const MM_P=[2,3];
 function mmLeft(){
  const L=window.ForecastLostDaily;if(!L?.days||!draft||!date||date<today())return null;
  const PLAN_LAB=[0,1,2,3,6,6,6,7,8,9,11,12],add=(d,n)=>model.shift(d,n),wd=d=>new Date(d+'T00:00:00Z').getUTCDay();
  const q=a=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y),i=(s.length-1)/2,lo=Math.floor(i),hi=Math.ceil(i);return s[lo]+(s[hi]-s[lo])*(i-lo);};
  const ordM=new Map();for(const r of window.PcsPanels?.data?.()?.orders?.days||[])if(r.date>=add(date,-56)&&r.date<date)ordM.set(r.date+'|'+r.id,r.qty);
  const days=Object.keys(L.days).filter(d=>d<date&&d>=add(date,-56)&&L.src?.[d]!=='dr').sort(),out=[];let pcs=0;
  // Belajar harian: outlet yang waste 7 hari terakhirnya JAUH di atas jaringan (> 1,5x rata-rata jaringan, min. ambang
  // Pengaturan) tidak diberi tambahan. Bukan ambang 3,5% saja: 4 Des 20 dari 28 outlet di atas 3,5% (jaringan 5,2%).
  let wl=null;try{wl=window.ForecastDashboard?.recentWasteLost?.(7)||null;}catch{}const WT=Math.max(wl?.wasteThreshold??3.5,(wl?.net?.wastePct??0)*1.5);
  for(const id of Object.keys(draft.cells)){if(draft.rain?.[id])continue;const ow=wl?.byOutlet?.get?.(id)?.wastePct;if(ow!=null&&ow>WT)continue;const H=days.filter(d=>L.days[d]?.[id]);
   for(const p of MM_P){if(draft.mm?.[id]?.[p]!=null)continue;const l=PLAN_LAB[p],cell=d=>L.days[d][id][l]||[0,0],val=d=>Math.max(0,(cell(d)[0]||0)+(cell(d)[1]||0)-(ordM.get(d+'|'+id)?.[p]||0));
    const same=H.filter(d=>wd(d)===wd(date));if(same.length<3||same.filter(d=>(cell(d)[1]||0)>=1).length<2)continue;
    const a=q(H.filter(d=>d>=add(date,-14)).map(val)),b=q(H.filter(d=>d<add(date,-14)&&d>=add(date,-28)).map(val)),tr=a!=null&&b>0?Math.max(.85,Math.min(1.15,a/b)):1;
    const reg=Number(draft.cells[id][p])||0,t=Math.min(Math.floor(Math.max(0,q(same.map(val))*tr-reg)/2),Math.ceil(reg*.4),8);
    if(t>=2){out.push({id,p,t});pcs+=t;}}}
  return {list:out,pcs,done:Object.keys(draft.mm||{}).length>0};
 }
 function mmHtml(){const m=mmLeft();if(!m)return '';if(!m.pcs)return m.done?'<div class="ft-boost done">Tambahan Malmil (sering habis) sudah masuk ke rencana ini.</div>':'';
  const ids=[...new Set(m.list.map(x=>x.id))],tip=ids.map(id=>`${name(id)}: ${m.list.filter(x=>x.id===id).map(x=>`${x.p===2?'Cheese':'Choco'} +${x.t}`).join(', ')}`).join('\n');
  return `<div class="ft-boost" title="${esc(tip)}"><span><b>Malmil sering habis</b> di ${ids.length} outlet (permintaan sebenarnya, termasuk yang tidak terlayani, lebih tinggi dari rencana). Saran tambah <b>${nf(m.pcs)} pcs</b> — setengah selisihnya saja supaya tidak overstok.</span><button type="button" class="button fp-primary" data-ft-mm ${locked()?'disabled':''}>Tambahkan ke rencana</button></div>`;}
 // Tambahan permintaan per outlet x produk (owner 2026-12-11, forecast-demand-add.js): Chiffon, Malmil Choco, Ogura yang
 // sering habis & jarang sisa. OTOMATIS di pembagian (prediksi Dashboard sudah memuat perkiraan jualnya, dan target
 // bagi dikurangi jumlah yang sama -- jadi tidak dobel). Forecaster tetap bisa mengubah angkanya sebelum Simpan.
 let lastDmN=0;
 function applyDemandAdd(cells){const DA=window.ForecastDemandAdd;if(!DA)return 0;
  // pembagian dasar Chiffon (+ pesanan outlet) -> batas tambahan dari stok pabrik
  const base={};for(const id in cells){const ord=draft?.date===date&&draft.orders?.[id]?draft.orders[id]:orderQty(id);for(const p of [7,8,10,11])base[p]=(base[p]||0)+(Number(cells[id][p])||0)+qtyOf(ord?.[p]);}
  try{const f=factoryOrders(date)?.qty||[];base.fac={};for(const p of [7,8,10,11])base.fac[p]=Math.round(Number(f[p])||0);}catch{}
  DA.setBase?.(date,base);
  const r=DA.forDate?.(date);if(!r)return 0;let n=0;
  for(const x of r.list){if(!cells[x.id])continue;cells[x.id][x.p]=(Number(cells[x.id][x.p])||0)+x.add;n+=x.add;}return n;}
 // Potong otomatis Chiffon supaya pas stok pabrik (owner 2026-12-11). Chiffon kiriman D sudah matang pagi D-1, jadi
 // rencana tidak boleh melebihi hasil berhasil di Rekap Produksi. PESANAN (outlet & pabrik) TIDAK PERNAH dipotong --
 // yang dikurangi hanya kiriman reguler, satu per satu dari outlet dengan perkiraan sisa terbesar (persen sisa Chiffon
 // 14 hari terakhir x jumlah kirim). Bila pesanan saja sudah melebihi stok: reguler varian itu jadi 0 dan muncul
 // peringatan merah supaya customer tidak sampai tidak dapat kue.
 let lastTrim=null;
 const TRIM_LAB={7:7,8:8,10:11,11:12};
 function wasteRate(id,p){const S=window.STOCK_DAILY,lab=TRIM_LAB[p];let sup=0,w=0;
  for(let k=2;k<=15;k++){const d=new Date(Date.parse(date+'T00:00:00Z')-k*864e5).toISOString().slice(0,10),n=new Date(Date.parse(d+'T00:00:00Z')+864e5).toISOString().slice(0,10),x=S?.days?.[d]?.[id]?.[lab];if(!x)continue;sup+=x[0]||0;w+=S.days[n]?.[id]?.[lab]?.[6]||0;}
  return sup>0?w/sup:0;}
 function applyStockTrim(cells){const F=window.ForecastFactoryProd?.days?.[date];if(!F)return null;const out={};let f=[];try{f=factoryOrders(date)?.qty||[];}catch{}
  for(const p of [7,8,10,11]){const st=F[p]?.pcs;if(!(st>0))continue;
   let ord=Math.round(Number(f[p])||0),reg=0;const fac=ord;
   for(const id in cells){const o=draft?.date===date&&draft.orders?.[id]?draft.orders[id]:orderQty(id);ord+=qtyOf(o?.[p]);reg+=Number(cells[id][p])||0;}
   let excess=ord+reg-st;if(excess<=0)continue;
   const rate={},cut={};for(const id in cells)rate[id]=wasteRate(id,p);
   let n=0;while(excess>0){let best=null,bs=-1;for(const id in cells){const q=Number(cells[id][p])||0;if(q<=0)continue;const sc=(rate[id]+.01)*q;if(sc>bs){bs=sc;best=id;}}if(!best)break;
    cells[best][p]=(Number(cells[best][p])||0)-1;cut[best]=(cut[best]||0)+1;excess--;n++;}
   out[p]={stock:st,orders:ord,fac,cut:n,cutBy:cut,short:Math.max(0,excess)};}
  return Object.keys(out).length?out:null;}
 const DM_NAME={0:'Ogura Cheese',1:'Ogura Choco',3:'Malmil Choco',7:'Chiffon Keju',8:'Chiffon Ekstra Keju',10:'Chiffon Lite Ekstra Keju',11:'Chiffon Lite Keju'};
 function dmNote(){const r=window.ForecastDemandAdd?.forDate?.(date);if(!draft)return '';const ids=new Set((r?.list||[]).map(x=>x.id));
  // Chiffon dibatasi stok pabrik (Rekap Produksi tab tanggal kirim): tunjukkan stok, pemakaian, dan sisa.
  const ch=Object.entries(r?.chiffon||{}).filter(([,x])=>x.want>0).map(([p,x])=>`${DM_NAME[p]} stok ${nf(x.stock)}${x.fac?` (pesanan pabrik ${nf(x.fac)})`:''} → tambahan ${nf(x.used)} dari ${nf(x.want)}`);
  const chT=ch.length?`<br><small>Chiffon mengikuti stok pabrik di Rekap Produksi: ${esc(ch.join(' · '))}.</small>`:'';
  // Cek stok nyata: total Chiffon rencana (outlet + pesanan outlet + pesanan pabrik) vs hasil berhasil Rekap Produksi.
  const F=window.ForecastFactoryProd?.days?.[date],over=[];
  if(F){let f=[];try{f=factoryOrders(date)?.qty||[];}catch{}
   for(const p of [7,8,10,11]){const st=F[p]?.pcs;if(!(st>0))continue;let t=Math.round(Number(f[p])||0);for(const id of compute().ids)t+=qtyOf(draft.cells[id]?.[p])+qtyOf(draft.orders?.[id]?.[p]);if(t>st)over.push(`${DM_NAME[p]}: rencana ${nf(t)} (termasuk pesanan) > stok ${nf(st)} → kurangi ${nf(t-st)} pcs`);}}
  const T=draft.chTrim||{},cutL=[],shortL=[];
  for(const [p,x] of Object.entries(T)){if(x.cut>0)cutL.push(`${DM_NAME[p]} −${nf(x.cut)} pcs di ${Object.keys(x.cutBy||{}).length} outlet (stok ${nf(x.stock)})`);
   if(x.short>0)shortL.push(`${DM_NAME[p]}: pesanan ${nf(x.orders)} pcs${x.fac?` (termasuk pesanan pabrik ${nf(x.fac)})`:''} > stok ${nf(x.stock)} → KURANG ${nf(x.short)} pcs`);}
  const cutTip=Object.entries(T).filter(([,x])=>x.cut>0).map(([p,x])=>`${DM_NAME[p]}: `+Object.entries(x.cutBy).map(([id,n])=>`${name(id)} −${n}`).join(', ')).join('\n');
  const trimT=(shortL.length?`<div class="ft-boost ft-alert"><span><b>⚠ Pesanan Chiffon melebihi stok pabrik</b> — ${esc(shortL.join(' · '))}. Kiriman reguler varian ini sudah dinolkan, tapi pesanan customer tetap bisa tidak kebagian. Segera minta dapur buat tambahan atau hubungi pemesan / kurangi pesanan pabrik.</span></div>`:'')
   +(cutL.length?`<div class="ft-boost" title="${esc(cutTip)}"><span><b>Chiffon dipotong otomatis supaya pas stok pabrik</b> (Rekap Produksi): ${esc(cutL.join(' · '))}. Pesanan tidak dipotong — yang dikurangi kiriman reguler di outlet yang biasanya paling banyak sisa. Arahkan kursor untuk rincian per outlet.</span></div>`:'');
  const free=date>=(window.ForecastDemandAdd?.CHIF_FREE||'9999');
  const overT0=over.length?(free?`<div class="ft-boost ft-alert"><span><b>Chiffon dinaikkan untuk menutup lost sales</b> — rencana melebihi stok pabrik saat ini (Rekap Produksi): ${esc(over.join(' · ').replace(/ → kurangi/g,' → perlu tambah'))}. <b>Kabari dapur untuk menambah produksi Chiffon.</b></span></div>`:`<div class="ft-boost"><span><b>Chiffon melebihi stok pabrik</b> (hasil shift pagi di Rekap Produksi): ${esc(over.join(' · '))}. Kurangi di outlet yang sisanya biasanya paling banyak sebelum Simpan.</span></div>`):'';
  const overT=trimT+overT0;
  if(!r?.pcs)return overT;
  if(draft.dmN>0)return overT+`<div class="ft-boost done"><span>Pembagian otomatis sudah termasuk <b>+${nf(r.pcs)} pcs</b> untuk produk yang sering habis & jarang sisa di ${ids.size} outlet (Chiffon, Malmil Choco, Ogura) — sebagian dari lost harian, sesuai kenaikan prediksi.${chT}</span></div>`;
  // Draft dibuat/diubah sebelum tambahan berlaku: prediksi sudah memuatnya, tabel belum -- tunjukkan angkanya.
  const byP={};for(const x of r.list)byP[x.p]=(byP[x.p]||0)+x.add;const parts=Object.entries(byP).sort((a,b)=>b[1]-a[1]).map(([p,n])=>`${DM_NAME[p]} ${n}`).join(', ');
  const tip=[...ids].map(id=>`${name(id)}: ${r.list.filter(x=>x.id===id).map(x=>`${DM_NAME[x.p]} +${x.add}`).join(', ')}`).join('\n');
  return overT+`<div class="ft-boost" title="${esc(tip)}"><span><b>Prediksi sudah memuat +${nf(r.pcs)} pcs</b> untuk produk yang sering habis (${esc(parts)}), tapi rencana ini sudah diubah sebelum tambahan itu berlaku, jadi tabel belum memuatnya. Arahkan kursor untuk rincian per outlet, atau atur ulang pembagian.</span></div>`;}
 function boostLeft(){const day=window.ForecastStockBoost?.dates?.[date];if(!day||!draft)return null;let pcs=0;const outlets=new Set(),by=[0,0,0,0];for(const [id,row] of Object.entries(day)){const cells=draft.cells[id];if(!cells)continue;for(const [p,want] of Object.entries(row)){const gap=Number(want)-(Number(cells[p])||0);if(gap>0){pcs+=gap;outlets.add(id);by[+p<2?0:+p<4?1:+p<7?2:3]+=gap;}}}return {pcs,outlets:outlets.size,by};}
 function boostHtml(){const b=boostLeft();if(!b)return '';if(!b.pcs)return '<div class="ft-boost done">Tambahan dari list habis sudah masuk ke rencana ini.</div>';const parts=[['Malmil',b.by[1]],['Chiffon',b.by[3]],['Ogura',b.by[0]],['Mini',b.by[2]]].filter(x=>x[1]).map(x=>`${x[0]} ${x[1]}`).join(', ');return `<div class="ft-boost"><span><b>Banyak outlet habis hari ini.</b> Saran tambah <b>${nf(b.pcs)} pcs</b> di ${b.outlets} outlet (${parts}).</span><button type="button" class="button fp-primary" data-ft-boost ${locked()?'disabled':''}>Tambahkan ke rencana</button></div>`;}
 function allocate(target,perOutlet=true){
  const c=compute(),cells={},frac=[];let val=0;
  const tilt=p=>optimistic()?(OPT_TILT[p]||1):1,valOf=o=>o.base.reduce((s,q,p)=>s+q*tilt(p)*(o.prices[p].value||0),0),wOf=o=>perOutlet?1+o.adj.pct/100:1,den=[...c.outlets.values()].reduce((s,o)=>s+valOf(o)*wOf(o),0);
  for(const [id,o] of c.outlets){const k=den>0?target*wOf(o)/den:0;cells[id]=o.base.map((q,p)=>{const raw=Math.max(0,q*tilt(p)*k),fl=Math.floor(raw),pr=o.prices[p].value||0;val+=fl*pr;if(pr>0&&raw-fl>0)frac.push({id,p,f:raw-fl,pr});return fl;});}
  frac.sort((a,b)=>b.f-a.f);
  for(const x of frac){if(val+x.pr/2>target)continue;cells[x.id][x.p]++;val+=x.pr;}
  applyModelSplit(cells,c,wOf);
  applyCenters(cells);
  applyTargetedRaise(cells);
  lastDmN=applyDemandAdd(cells);
  lastTrim=date>=(window.ForecastDemandAdd?.CHIF_FREE||'9999')?null:applyStockTrim(cells);
  for(const id in cells)cells[id]=cells[id].map(String);
  return cells;
 }
 // Nilai awal produk lain untuk outlet tanpa rencana tersimpan: roti = median penjualan hari
 // yang sama (kalau datanya cukup), lainnya 0.
 function extraDefault(o,nm){const i=rotiIdx(nm),v=i==null?null:o.roti[i],k=slOrd(o.id,nm);return {r:v==null?'0':String(v),o:String(k),...(k?{k}:{})};}
 // Pesanan Sweet Layer dari rekap (pesanan CS), sama seperti pesanan kue inti.
 function slOrd(id,nm){const i=window.ForecastCsOrders?.slIndex?.(nm);if(i==null)return 0;const pre=data().orders?.days?.find(r=>r.date===date&&r.id===id);return Math.max(0,pre?.sl?.[i]||0);}
 // Isi satu outlet dari rencana tim yang tersimpan (reguler, pesanan, produk lain, catatan).
 function seed(id,r){
  const p=r.plan;draft.cells[id]=p.regular.map(String);draft.orders[id]=p.orders.map(String);draft.notes[id]=p.note||'';
  const ex={};for(const it of p.customItems||[]){const m=PR().match(it.name);if(!m)continue;ex[m.name]={r:String(it.regular||0),o:String(it.orders||0)};}
  for(const nm of draft.names)if(!ex[nm])ex[nm]={r:'0',o:'0'};
  draft.extra[id]=ex;draft.seen[id]=r.revision;
 }
 function ensureShape(c){
  for(const k of ['cells','orders','extra','notes','seen'])if(!draft[k]||typeof draft[k]!=='object')draft[k]={};
  // Kolom selalu mengikuti daftar Pengaturan; angka yang tersimpan dengan nama lama (sebelum
  // diganti nama) dipindah ke nama baru.
  draft.names=PR().names();
  for(const id of Object.keys(draft.extra)){const ex=draft.extra[id];for(const x of PR().extra())if(!ex[x.name]){const old=x.aliases.find(a=>ex[a]);if(old)ex[x.name]=ex[old];}}
  for(const id of c.ids){const o=c.outlets.get(id);
   if(!Array.isArray(draft.cells[id]))draft.cells[id]=draft.auto?.[id]||o.base.map(()=>'0');
   if(!Array.isArray(draft.orders[id]))draft.orders[id]=o.orders.map(String);
   if(!draft.extra[id])draft.extra[id]={};
   for(const nm of draft.names)if(!draft.extra[id][nm])draft.extra[id][nm]=extraDefault(o,nm);
   // Pesanan Sweet Layer yang masuk setelah draf dibuat: isi kolom pesanan selama masih 0 (sekali per angka rekap).
   for(const nm of draft.names){const x=draft.extra[id][nm],k=slOrd(id,nm);if(k>0&&x&&x.k!==k&&!qtyOf(x.o)){x.o=String(k);x.k=k;}}
   if(draft.notes[id]==null)draft.notes[id]='';
  }
  if(!Array.isArray(draft.open))draft.open=[];
 }
 function prepare(){
  if(!date){const t=model.shift(today(),1);date=t;}
  cloud().watch?.(date,date);
  const c=compute();
  if(!draft||draft.date!==date){
   try{const s=JSON.parse(localStorage.getItem(draftKey())||'null');if(s?.date===date&&s.cells)draft=s;else draft=null;}catch{draft=null;}
   if(!draft){
    const suggestion=Math.round((c.pred?.pure||c.B||0)*(1+c.net.pct/100)),auto=allocate(suggestion,true);
    draft={date,target:suggestion,auto,cells:JSON.parse(JSON.stringify(auto)),orders:{},extra:{},notes:{},seen:{},names:PR().names(),perOutlet:true,open:[],dmN:lastDmN,fpAt:fpAt(),chTrim:lastTrim};
    ensureShape(c);persist();
   }
  }
  if(draft.perOutlet===undefined)draft.perOutlet=true;
  ensureShape(c);
  if((draft.dmN===undefined&&window.ForecastDemandAdd?.forDate?.(date)?.pcs>0)||(draft.dmN!==undefined&&(draft.fpAt||'')!==fpAt()))dmRealloc();
  // Rencana tim yang LEBIH BARU dari yang terakhir dilihat draft ini (disimpan dari halaman ini,
  // dari tab detail outlet, atau oleh rekan) selalu menang -- tabel ikut angka tim terbaru.
  let synced=false;for(const id of c.ids){const r=record(id);if(r&&(draft.seen[id]||0)<r.revision){seed(id,r);synced=true;}}
  if(synced){ensureShape(c);for(const id of c.ids){const r=record(id);if(r&&draft.seen[id]===r.revision&&live.loaded&&!live.dirty.has('o:'+id))liveMark('o:'+id);}persistLocal();}
  if(ensureFac()){if(live.loaded&&!live.dirty.has('t:fac'))liveMark('t:fac');persistLocal();}
  liveEnsure();
  return c;
 }
 // Pembanding: reguler terjual hari yang sama minggu lalu (ESB 12 produk inti dikurangi pesanan
 // tercatat). Selisih > 25% disorot supaya angka janggal cepat terlihat saat meneliti.
 // ---- Rencana produksi per angkatan (forecast-production.js) ----
 let proposal=null,prodTimer=0;
 const PD=()=>window.ForecastProduction;
 function prodInputs(c){const box=PR().match('Box Mini')?.name;return c.ids.map(id=>{const o=c.outlets.get(id),ex=draft.extra[id]||{};return {id,regular:draft.cells[id].map(qtyOf),orders:(draft.orders[id]||[]).map(qtyOf),boxMini:box?qtyOf(ex[box]?.r)+qtyOf(ex[box]?.o):0,wastePct:o.wl?.wastePct,lostPct:o.wl?.lostPct};});}
 // Stok Mini per rasa & pengurangan Chiffon (defect/R&D/CSR) -- feedback forecaster 2026-11-13.
 const prodOpts=()=>({miniStock:draft.miniStock&&typeof draft.miniStock==='object'?draft.miniStock:{},extra:draft.prodExtra||{}});
 const prodSig=pl=>pl.rows.map(r=>r.p+':'+r.total+':'+r.diff).join('|');
 function productionBlock(c){
  if(!PD())return '';
  const ins=prodInputs(c),pl=PD().plan(ins,factoryOrders()?.qty,draft.prodOverride||{},prodOpts()),m=pl.mode,stale=proposal&&proposal.sig!==prodSig(pl);
  const plus=pl.rows.filter(r=>r.diff>0).reduce((a,r)=>a+r.diff,0),minus=pl.rows.filter(r=>r.diff<0).reduce((a,r)=>a-r.diff,0),batches=pl.rows.reduce((a,r)=>a+r.batches,0);
  const fam=PD().families().map(f=>{const rs=pl.rows.filter(r=>r.family.key===f.key);return `<tr class="fpd-fam"><td colspan="3">${esc(f.label)} <span>1 angkatan = ${f.size} pcs${f.unit?` (${f.unit})`:''}</span></td></tr>${rs.map(r=>{
   if(r.combined)return `<tr><td colspan="3"><div class="fpd-mini"><div class="fpd-mini-h"><b>Mini Ogura · campur 3 rasa · produksi H-1</b><span>${r.batches?`${r.batches} angkatan = ${nf(r.target)} pcs`:'Stok cukup, tidak perlu produksi'}</span></div><table class="fpd-mini-t"><thead><tr><th>Rasa</th><th>Kebutuhan</th><th>Stok sisa kemarin</th><th>Perlu</th><th>Dibuat</th><th>Sisa untuk besok</th></tr></thead><tbody>${r.per.map(x=>`<tr><td>${esc(SHORT[x.p][1])}</td><td>${nf(x.total)}${x.box?`<small> (Box ${nf(x.box)})</small>`:''}</td><td><input type="number" inputmode="numeric" min="0" max="10000" step="1" class="ft-cell" data-ft-mini-stock="${x.p}" value="${esc(draft.miniStock?.[x.p]??'')}" placeholder="0" aria-label="Stok Mini ${esc(SHORT[x.p][1])}"></td><td>${nf(x.need)}</td><td><b>${nf(x.make)}</b></td><td>${nf(x.leftover)}</td></tr>`).join('')}</tbody><tfoot><tr><td>Total</td><td>${nf(r.total)}</td><td>${nf(r.stock)}</td><td>${nf(r.per.reduce((s,x)=>s+x.need,0))}</td><td><b>${nf(r.target)}</b></td><td>${nf(r.leftover)}</td></tr></tfoot></table>${r.box?`<small class="fpd-boxnote">Box Mini dihitung tambahan (3 pcs tiap rasa per box). Kalau box diambil dari kebutuhan Mini outlet yang sama, kurangi angka Mini outlet itu supaya tidak dobel.</small>`:''}</div></td></tr>`;
   const parts=[`reguler ${nf(r.regular)}`,r.orders?`pesanan ${nf(r.orders)}`:'',r.factory?`pabrik ${nf(r.factory)}`:'',r.box?`Box Mini ${nf(r.box)}`:''].filter(Boolean).join(' · ');
    // Pilihan produksi: dua kartu (turun / naik) yang masing-masing menampilkan akibatnya;
    // saran sistem ditandai, pilihan aktif disorot. Kalau total pas kelipatan, cukup satu label.
    const full=Math.floor(r.total/r.size),opt=(dir,n,txt,cls)=>`<button type="button" class="fpd-opt ${cls} ${r.dir===dir?'on':''}" data-ft-prod-set="${r.p}:${dir}" aria-pressed="${r.dir===dir}"><span class="fpd-opt-top"><b>${n?`${n} angkatan`:'Tidak diproduksi'}</b>${r.auto===dir?'<i>saran</i>':''}</span><span class="fpd-opt-sub">${txt}</span></button>`;
    const choice=r.rem?`<div class="fpd-seg" role="group" aria-label="Pilih produksi ${esc(model.names[r.p])}">${opt('down',full,`${nf(full*r.size)} pcs · kurang ${r.rem} pcs`,'down')}${opt('up',full+1,`${nf((full+1)*r.size)} pcs · lebih ${r.size-r.rem} pcs`,'up')}</div>${r.overridden?'<small class="fpd-manual">Dipilih manual, berbeda dari saran sistem</small>':''}`:`<div class="fpd-fixed ok"><b>${r.batches} angkatan</b><span>${nf(r.target)} pcs · pas, tidak ada sisa</span></div>`;
    const exIn=['chiffon','lite'].includes(r.family.key)?`<label class="fpd-extra" title="Ditambahkan ke produksi untuk defect, R&D, bagi tetangga / CSR">+ Pengurangan <input type="number" inputmode="numeric" min="0" max="1000" step="1" class="ft-cell" data-ft-prod-extra="${r.p}" value="${esc(draft.prodExtra?.[r.p]??'')}" placeholder="0"> pcs</label>`:'';
    return `<tr><td><b>${esc(model.names[r.p])}</b><small>${parts}${r.extra?` · pengurangan ${nf(r.extra)}`:''}</small>${exIn}</td><td class="ft-num">${nf(r.total)}</td><td>${choice}</td></tr>`;}).join('')}`;}).join('');
  let prop='';
  if(proposal&&!stale){
   const rows=pl.rows.filter(r=>proposal.map.has(r.p)),nOut=new Set();for(const r of rows)for(const x of proposal.map.get(r.p).list)nOut.add(x.id);
   prop=`<div class="fpd-prop"><div class="fpd-prop-head"><b>Usulan penyesuaian ke outlet</b><span>${nOut.size} outlet berubah. Kelebihan ke outlet yang sering habis stok, kekurangan dari outlet yang waste-nya tinggi. Pesanan tidak diubah.</span></div>${rows.map(r=>{const pr=proposal.map.get(r.p),add=r.diff>0;return `<details class="fpd-item"><summary><span class="${add?'fpd-plus':'fpd-minus'}">${add?'+':'−'}${Math.abs(r.diff)}</span> <b>${esc(model.names[r.p])}</b> <span class="fpd-muted">${add?'ditambah ke':'dikurangi dari'} ${pr.list.length} outlet${pr.unplaced?` · ${Math.abs(pr.unplaced)} pcs tidak bisa dibagi (jadi sisa)`:''}</span></summary><div class="fpd-chips">${pr.list.map(x=>`<span class="${x.delta>0?'up':'down'}">${esc(name(x.id))} <b>${x.delta>0?'+':'−'}${Math.abs(x.delta)}</b></span>`).join('')}</div></details>`;}).join('')}<div class="fpd-prop-actions"><button type="button" class="button" data-ft-prod-cancel>Batal</button><button type="button" class="button fp-primary" data-ft-prod-apply>Terapkan ke tabel</button></div></div>`;
  }
  return `<section class="fpd"><div class="fpd-head"><div><h3>Rencana produksi (angkatan)</h3><p>Total semua outlet + pesanan pabrik, dibulatkan ke angkatan dapur. Ikut berubah setiap angka outlet diubah. Gambar untuk dapur bisa diunduh di menu <b>3 · Rencana produksi</b> setelah semua outlet tersimpan.</p></div><div class="fpd-mode fpd-${m.kind}"><b>${esc(m.title)}</b><span>${esc(m.text)}</span></div></div>
   <div class="fpd-sum"><div><span>Total angkatan</span><strong>${batches}</strong></div><div><span>Kelebihan (dibulatkan naik)</span><strong class="${plus?'fpd-plus':''}">${plus?'+'+plus:0} pcs</strong></div><div><span>Kekurangan (dibulatkan turun)</span><strong class="${minus?'fpd-minus':''}">${minus?'−'+minus:0} pcs</strong></div></div>
   <div class="ft-table-wrap fpd-wrap"><table class="ft-table fpd-table"><thead><tr><th class="fpd-l">Produk</th><th class="ft-num">Total rencana</th><th class="fpd-l">Pilih produksi <span class="fpd-muted">(klik untuk mengganti)</span></th></tr></thead><tbody>${fam}</tbody></table></div>
   ${plus||minus?(proposal&&!stale?prop:`<div class="fpd-cta">${stale?'<span class="fpd-muted">Angka berubah sejak usulan dibuat, hitung ulang.</span>':`<span>Selisih ${plus?`+${plus} pcs`:''}${plus&&minus?' dan ':''}${minus?`−${minus} pcs`:''} perlu dibagi ke outlet supaya kiriman pas dengan produksi.</span>`}<button type="button" class="button fp-primary" data-ft-prod-propose>Bagi otomatis ke outlet</button></div>`):'<p class="fpd-done">Semua rasa sudah pas dengan angkatan. Tidak ada sisa atau kekurangan.</p>'}
   ${areaBlock(c,pl)}
  </section>`;
 }
 // Pembagian angkatan per area + teks WA "Request Malam" (feedback forecaster 2026-11-13).
 function areaBlock(c,pl){
  const ins=prodInputs(c),byId=new Map(ins.map(o=>[o.id,o])),byRoute=new Map(c.groups.map(g=>[g.name,g.ids.map(id=>byId.get(id)).filter(Boolean)]));
  const sp=PD().areaSplit(pl.rows,byRoute),A=sp.areas,RN={up:'dibulatkan ke atas',down:'dibulatkan ke bawah',thr:`naik kalau pecahan ≥ ${String(PD().areaThreshold()).replace('.',',')}`,rest:'sisa dari total'};
  const names=model.names,rows=sp.lines.filter(l=>l.batches||l.dem.some(Boolean));
  const txt=PD().waText(sp,names,dateLabel(date),pl.rows.find(r=>r.combined));
  const bad=rows.filter(l=>l.diff);
  return `<div class="fpd-area"><div class="fpd-area-h"><div><h4>Pembagian angkatan per area</h4><p>Kebutuhan tiap area ÷ isi 1 angkatan. Pembulatan, jam, dan rute tiap area diatur di <b>Pengaturan › Produk</b>.</p></div></div>
   <div class="ft-table-wrap"><table class="ft-grid fpd-area-t"><thead><tr><th class="ft-pcol">Produk</th>${A.map(a=>`<th>${esc(a.name)}<small>pukul ${esc(a.time||'-')} · ${esc(RN[a.round]||a.round)}</small></th>`).join('')}<th class="ft-tcol">Total produksi</th></tr></thead><tbody>${rows.map(l=>`<tr class="${l.diff?'fpd-bad':''}"><td class="ft-pcol">${esc(names[l.p])}</td>${l.got.map((g,i)=>`<td><b>${g}</b><small>${l.frac[i].toLocaleString('id-ID',{maximumFractionDigits:1})}</small></td>`).join('')}<td class="ft-tcol">${l.batches}${l.adjusted?`<small title="Pembulatan area disesuaikan supaya jumlahnya sama dengan total produksi">disesuaikan</small>`:''}</td></tr>`).join('')}</tbody></table></div>
   ${bad.length?`<p class="fpd-warn">${bad.length} produk: jumlah per area tidak sama dengan total produksi (ubah pembulatan area atau pilihan angkatan di atas).</p>`:''}
   <div class="fpd-wa"><div class="fpd-wa-h"><b>Teks untuk grup Perencanaan Produksi</b><button type="button" class="button fp-primary" data-ft-copy-wa>Salin teks</button></div><details class="fpd-wa-prev" data-fpd-wa ${draft.waOpen?'open':''}><summary>Lihat isi teks</summary><textarea readonly rows="10" id="ft-wa-text">${esc(txt)}</textarea></details></div></div>`;
 }
 function scheduleProd(){clearTimeout(prodTimer);prodTimer=setTimeout(()=>{const el=q('#ft-prod');if(!el||!draft)return;const a=document.activeElement,keep=a&&el.contains(a)?(a.dataset.ftMiniStock!=null?`[data-ft-mini-stock="${a.dataset.ftMiniStock}"]`:a.dataset.ftProdExtra!=null?`[data-ft-prod-extra="${a.dataset.ftProdExtra}"]`:null):null,st=keep?[a.selectionStart,a.selectionEnd]:null;el.innerHTML=productionBlock(compute());if(keep){const n=el.querySelector(keep);if(n){n.focus({preventScroll:true});try{n.setSelectionRange(st[0],st[1]);}catch{}}}},250);}
 const LW_ALERT=25;
 // Kunci setelah hari H (owner 2026-11-10): mulai 00.00 WIB tanggal kiriman, rencana hanya bisa
 // disimpan/dihapus akun Master -- juga dijaga rules Firestore (forecastOpenDate).
 const locked=()=>date<=today()&&!window.ForecastRolePolicy?.lateEditor?.(window.ForecastAuth?.role);
 function lwCell(o,pcs){if(o.lw==null)return {txt:'—',cls:'ft-muted',title:'Penjualan minggu lalu belum lengkap'};if(!o.lw)return {txt:pcs?'baru':'—',cls:'ft-muted',title:'Minggu lalu tidak ada penjualan reguler'};const d=(pcs/o.lw-1)*100,big=Math.abs(d)>LW_ALERT;return {txt:(d>0?'+':d<0?'−':'')+Math.abs(Math.round(d))+'%',cls:big?(d>0?'ft-lw-up':'ft-lw-down'):'ft-lw-ok',title:`Minggu lalu terjual ${o.lw} pcs reguler · rencana ${pcs} pcs${big?' · selisih besar, cek lagi':''}`};}
 const qtyOf=v=>{const n=Number(v);return Number.isFinite(n)&&n>=0?n:0;};
 function outletTotals(c,id){const o=c.outlets.get(id),cells=draft.cells[id]||[];let pcs=0,val=0;cells.forEach((v,p)=>{const q=qtyOf(v);pcs+=q;val+=q*(o.prices[p].value||0);});const ex=draft.extra[id]||{};let extra=0,exOrd=0;for(const nm of draft.names){extra+=qtyOf(ex[nm]?.r);exOrd+=qtyOf(ex[nm]?.o);}const ordVal=(draft.orders[id]||[]).reduce((a,b,p)=>a+qtyOf(b)*(o.prices[p]?.value||0),0);return {pcs,val,extra,ordVal,orders:(draft.orders[id]||[]).reduce((a,b)=>a+qtyOf(b),0)+exOrd};}
 // ---- Prediksi per outlet & produk (owner 2026-12-11) ----
 // Permintaan per outlet x produk = basis saran x k, k = prediksi reguler Dashboard (termasuk tambahan lost) / total basis,
 // jadi jumlah semua outlet persis sama dengan "Prediksi besok" di Dashboard.
 const demandK=c=>{const full=c.pred?.pure!=null?c.pred.pure+(c.pred.cap||0):null;return full!=null&&c.B>0?full/c.B:null;};
 // Estimasi omzet dari rencana: per produk yang terjual = yang lebih kecil antara rencana kirim dan prediksi permintaan
 // (lebihnya jadi sisa, kurangnya jadi lost), ditambah nilai pesanan tercatat.
 function estOmzet(c,id){const o=c.outlets.get(id),k=demandK(c);if(!o||k==null)return null;const cells=draft.cells[id]||[];let v=0;
  // permintaan tambahan dari forecast-demand-add (lost yang diperkirakan bisa terjual), sama dengan yang dipakai Dashboard
  const DA=window.ForecastDemandAdd,dm={};for(const x of DA?.forDate?.(date)?.list||[])if(x.id===id)dm[x.p]=x.add*(DA.CONV[x.p]||0);
  o.base.forEach((b,p)=>{v+=Math.min(qtyOf(cells[p]),b*k+(dm[p]||0))*(o.prices[p].value||0);});return v+outletTotals(c,id).ordVal;}
 // Owner 2026-12-22: dua baris pembanding di tiap outlet, sama-sama reguler + pesanan. Sistem = prediksi yang sama dengan kotak
 // "Prediksi sistem" & Dashboard, dibagi per outlet; forecaster = nilai stok di tabel. Setelah terkunci (dem 0) tambahan lost
 // sudah termasuk di angka kunci.
 function sysOmzet(c,id){const o=c.outlets.get(id),k=demandK(c);if(!o||k==null)return null;
  const add=c.pred?.dem>0?(window.ForecastDemandAdd?.expectRevenue?.(date,id)||0):0;
  return o.base.reduce((v,b,p)=>v+b*k*(o.prices[p].value||0),0)+add+outletTotals(c,id).ordVal;}
 const fcOmzet=(c,id)=>{const t=outletTotals(c,id);return t.val+t.ordVal;};
 const sumOf=(ids,f)=>{let v=0,any=false;for(const id of ids){const x=f(id);if(x!=null){v+=x;any=true;}}return any?v:null;};
 const estTotal=c=>{let s=0,any=false;for(const id of c.ids){const v=estOmzet(c,id);if(v!=null){s+=v;any=true;}}return any?s:null;};
 // Owner 2026-12-22: Prediksi forecaster (reguler) = nilai stok outlet di tabel, dibandingkan dengan Prediksi sistem (angka yang
 // sama dengan Dashboard); Total kirim = prediksi forecaster + pesanan.
 const jt=v=>'Rp'+(Math.round(v/1e5)/10).toLocaleString('id-ID',{minimumFractionDigits:1,maximumFractionDigits:1})+' jt';
 const predAll=c=>{const p=c.pred;if(!p||p.pure==null)return null;const reg=p.pure+(p.cap||0)+(p.dem||0),total=Number.isFinite(p.total)?p.total:reg;return {reg,total,pes:Math.max(0,total-reg)};};
 function breakdown(d){
  const sd=date,sc=cache;date=d;
  try{const c=compute(),k=demandK(c);if(k==null)return null;const core=window.ForecastProducts?.core?.()||[];
   const outlets=c.ids.map(id=>{const o=c.outlets.get(id),items=o.base.map((b,p)=>({p,name:core[p]?.label||SHORT[p].join(' '),pcs:b*k,rp:b*k*(o.prices[p].value||0)})).filter(x=>x.pcs>=.5).sort((a,b)=>b.rp-a.rp);
    return {id,name:name(id),reg:items.reduce((s,x)=>s+x.rp,0),ord:o.orders.reduce((s,q,p)=>s+(q||0)*(o.prices[p]?.value||0),0),ordPcs:o.orders.reduce((s,q)=>s+(q||0),0),items};});
   return {date:d,pred:c.pred,outlets,groups:c.groups};}
  catch(e){console.warn('breakdown',e);return null;}finally{date=sd;cache=sc;}
 }
 function totals(c){let pcs=0,val=0,orders=0,extra=0,ordVal=0;for(const id of c.ids){const t=outletTotals(c,id);pcs+=t.pcs;val+=t.val;orders+=t.orders;extra+=t.extra;ordVal+=t.ordVal;}return {pcs,val,orders,extra,ordVal};}
 // customItems yang akan disimpan untuk outlet ini: kolom produk lain yang bernilai > 0, plus
 // item lama di rencana tim yang namanya tidak ada di kolom (tidak pernah dihapus diam-diam).
 function customItemsOf(id){
  const ex=draft.extra[id]||{},out=[];
  for(const nm of draft.names){const r=qtyOf(ex[nm]?.r),o=qtyOf(ex[nm]?.o);if(r||o)out.push({name:nm,regular:Math.round(r),orders:Math.round(o)});}
  for(const it of record(id)?.plan?.customItems||[])if(!PR().match(it.name))out.push({name:it.name,regular:it.regular,orders:it.orders});
  return out;
 }
 const sameItems=(a,b)=>{const k=x=>x.map(it=>low(it.name)+'='+(it.regular||0)+'/'+(it.orders||0)).sort().join('|');return k(a||[])===k(b||[]);};
 function statusOf(id){const r=record(id);if(!r)return ['new','Belum disimpan'];const p=r.plan,cells=draft.cells[id],ord=draft.orders[id]||[];const same=p.regular.every((v,p2)=>v===qtyOf(cells[p2]))&&p.orders.every((v,p2)=>v===qtyOf(ord[p2]))&&String(p.note||'')===String(draft.notes[id]||'')&&sameItems(p.customItems,customItemsOf(id));return same?['saved',`Tersimpan v${r.revision}`]:['changed',`Berubah · v${r.revision}`];}
 const shortName=nm=>{const w=String(nm).split(' ');return w.length>1?`${esc(w[0])}<br><small>${esc(w.slice(1).join(' '))}</small>`:esc(nm);};
 function detailRow(c,id,span){
  const o=c.outlets.get(id),ord=draft.orders[id],ex=draft.extra[id],known=o.orders,r=record(id);
  const cell=(attr,v,label,hint)=>`<label class="ft-dcell"><span>${label}</span><input class="ft-cell" type="number" inputmode="numeric" min="0" max="10000" step="1" value="${esc(v)}" ${attr}>${hint||''}</label>`;
  return `<tr class="ft-detail" data-ft-detail-row="${esc(id)}"><td colspan="${span}"><div class="ft-detail-box">
   <div class="ft-detail-head"><b>Pesanan · ${esc(name(id))}</b><span>Ditambahkan di luar reguler. Angka awal dari rekap pesanan${r?' / rencana tim':''}.</span></div>
   <div class="ft-dgrid">${model.names.map((nm,p)=>cell(`data-ft-ord="${esc(id)}:${p}"`,ord[p],esc(SHORT[p].join(' ')),known[p]>0&&qtyOf(ord[p])!==known[p]?`<small class="ft-dwarn">tercatat ${known[p]}</small>`:'')).join('')}${draft.names.map((nm,i)=>{const k=slOrd(id,nm);return cell(`data-ft-xo="${esc(id)}:${i}"`,ex[nm].o,esc(nm),k>0&&qtyOf(ex[nm].o)!==k?`<small class="ft-dwarn">tercatat ${k}</small>`:'');}).join('')}</div>
   <label class="ft-dnote">Catatan outlet<textarea rows="2" maxlength="500" data-ft-note="${esc(id)}" placeholder="Contoh: ada acara kampus, kiriman ditambah">${esc(draft.notes[id])}</textarea></label>
   <div class="ft-detail-foot"><span>Saran rentang per produk & realisasi kirim ada di detail outlet.</span><button type="button" class="button" data-ft-open-outlet="${esc(id)}">Buka detail outlet ↗</button></div>
  </div></td></tr>`;
 }
 // Omzet pesanan pabrik (owner 2026-11-12): dihitung TERPISAH dan TIDAK PERNAH masuk omzet outlet
 // maupun total omzet (target, omzet hasil bagi, prediksi = outlet saja). Pabrik tidak punya harga
 // sendiri, jadi tiap produk dihargai median harga realisasi outlet tanggal itu.
 function factoryValue(c,f){
  if(!f)return null;let v=0;
  f.qty.forEach((q,p)=>{if(!q)return;const ps=[...c.outlets.values()].map(o=>o.prices[p]?.value).filter(x=>x>0).sort((a,b)=>a-b);if(ps.length)v+=q*ps[Math.floor(ps.length/2)];});
  return v;
 }
 function factoryBlock(c){
  const f=factoryOrders(),fv=factoryValue(c,f);
  if(!f)return '<div class="ft-factory"><b>Pesanan pabrik</b><span>Belum tersinkron. Pesanan bertulisan "pabrik" akan muncul di sini setelah sinkron pesanan berikutnya.</span></div>';
  const items=f.qty.map((q,p)=>[q,p]).filter(([q])=>q>0);
  return `<div class="ft-factory"><b>Pesanan pabrik · ${nf(f.qty.reduce((a,b)=>a+b,0))} pcs${fv?` · ${rp(fv)}`:''}</b>${items.length?`<span>${items.map(([q,p])=>`${esc(model.names[p])} <b>${q}</b>`).join(' · ')}</span>`:'<span>Tidak ada pesanan untuk pabrik pada tanggal ini.</span>'}${f.partial?'<em>Sebagian varian belum pasti, cek sheet PESANAN.</em>':''}<small>Diproduksi terpisah. Omzetnya dihitung sendiri (harga median outlet) dan tidak masuk omzet outlet maupun total omzet. Tampil juga di Rincian kirim.</small></div>`;
 }
 // Menu "3 · Rencana produksi" (owner 2026-11-10): angkatan langsung mengikuti forecast yang SEDANG
 // disusun (draft halaman Buat forecast), tidak menunggu disimpan. Unduh/bagikan gambar untuk dapur
 // baru terbuka setelah semua outlet tersimpan -- itu langkah terakhir.
 function productionPage(){
  const c=prepare(),i=pendingInfo(c),saved=c.ids.filter(id=>record(id)).length,done=!i.any&&saved>0,canShare=!!(navigator.canShare&&navigator.share);
  const stat=done?`<div class="fpp-status done"><b>✓ Semua ${c.ids.length} outlet tersimpan</b><span>Rencana produksi final, siap diunduh untuk dapur.</span></div>`:`<div class="fpp-status draft"><b>Draft · ${[i.n?`${i.n} outlet`:'',i.fac?'pesanan pabrik':''].filter(Boolean).join(' + ')} belum tersimpan</b><span>Angka di bawah sudah mengikuti forecast yang sedang disusun. Simpan semua outlet untuk membuka unduhan.${i.areas?` (${esc(i.areas)})`:''}</span></div>`;
  const acts=done?`${canShare?'<button type="button" class="button fp-primary" data-ft-prod-share>Bagikan ke WA</button>':''}<button type="button" class="button ${canShare?'':'fp-primary'}" data-ft-prod-download>Unduh gambar</button>`:`<button type="button" class="button" data-fp-mode="topdown">← Kembali ke Buat forecast</button><button type="button" class="button fp-primary" data-ft-save ${saving||cloud().state!=='ready'||!i.any||locked()?'disabled':''}>${saving?'Menyimpan…':saveText(i)}</button>`;
  return `<div class="ft-wrap"><div class="fpp-top"><label class="ft-date">Tanggal kiriman<input type="date" id="ft-date" value="${date}"></label>${stat}<div class="fpp-actions">${acts}</div></div>
   ${progHtml()}<p class="fs-ship-sub fs-ship-status ft-msg" role="status" ${message?'':'hidden'}>${esc(message)}</p>
   <div id="ft-prod">${productionBlock(c)}</div></div>`;
 }
 // ---- Tabel per AREA (feedback forecaster 2026-11-13) ----
 // Format sama dengan gambar Rincian kirim: outlet ke samping, produk ke bawah, satu kartu per
 // area. Tiap area punya 3 tabel: Stok outlet (reguler, diisi), Pesanan (diisi), Total kirim
 // (stok + pesanan, otomatis). Garis tipis antar sel supaya mudah dibaca forecaster & packing.
 // Siapa yang terakhir menyimpan rencana tanggal ini (owner 2026-11-24), untuk memantau forecaster.
 function savers(c){const m=new Map();for(const id of c.ids){const u=record(id)?.savedBy;if(u)m.set(u,(m.get(u)||0)+1);}if(!m.size)return '';const nm=u=>cloud().staffName?.(u)||'…';return ` Terakhir disimpan oleh: ${[...m.entries()].sort((a,b)=>b[1]-a[1]).map(([u,n])=>`${esc(nm(u))} ${n} outlet`).join(', ')}.`;}
 function prodRows(){
  const core=PR().core(),rows=[];
  PR().CATS.forEach((cat,ci)=>{
   for(const p of PR().CORE_ORDER)if(core[p].cat===ci)rows.push({key:'c'+p,kind:'core',p,label:core[p].label,bg:core[p].bg,dot:core[p].dot,cat:ci});
   PR().extra().forEach(x=>{const i=draft.names.indexOf(x.name);if(i>=0&&x.cat===ci)rows.push({key:'x'+i,kind:'extra',i,nm:x.name,label:x.name,bg:x.bg,dot:x.dot,cat:ci});});
  });
  return rows;
 }
 const regOf=(id,r)=>r.kind==='core'?qtyOf(draft.cells[id][r.p]):qtyOf(draft.extra[id][r.nm]?.r);
 const ordOf=(id,r)=>r.kind==='core'?qtyOf(draft.orders[id][r.p]):qtyOf(draft.extra[id][r.nm]?.o);
 const valOf=(kind,id,r)=>kind==='reg'?regOf(id,r):kind==='ord'||kind==='ordv'?ordOf(id,r):regOf(id,r)+ordOf(id,r);
 const rpShort=n=>n==null?'—':n>=1e6?(n/1e6).toLocaleString('id-ID',{maximumFractionDigits:2})+' jt':Math.round(n/1e3).toLocaleString('id-ID')+' rb';
 const STATUS_DOT={saved:'Tersimpan',changed:'Berubah, belum disimpan',new:'Belum disimpan'};
 function areaCard(c,g,rows){
  const ids=g.ids,A=esc(g.name),cats=PR().CATS,n=ids.length;
  const colgroup=`<colgroup><col class="ft-cw-p">${ids.map(()=>'<col class="ft-cw-o">').join('')}<col class="ft-cw-t"></colgroup>`;
  const head=`<th class="ft-pcol" scope="col">Produk</th>${ids.map((id,ci)=>{const o=c.outlets.get(id),[sk,sl]=statusOf(id),open=draft.open.includes(id);const adj=draft.perOutlet&&o.adj.pct?`<span class="ft-adj ${o.adj.pct<0?'minus':'plus'}" title="${esc(describe(o.wl,c.W)+' → '+(o.adj.pct<0?'dikurangi ':'ditambah ')+Math.abs(o.adj.pct)+'%')}">${o.adj.pct>0?'+':'−'}${Math.abs(o.adj.pct)}%</span>`:'';
   const role=roleOf(id),roleTag=role==='center'?'<span class="ft-role center" title="Center: dikirim lebih banyak sebagai cadangan stok outlet sekitar">Center</span>':role==='stand'?'<span class="ft-role stand" title="Stand Alone: jauh dari outlet lain, tidak bisa transfer — kirim hati-hati">Stand Alone</span>':'';
   // Header rapi (owner 2026-11-19): baris 1 hanya nama + status + label peran; saran otomatis
   // (penyesuaian waste/habis stok, hujan) pindah ke baris kedua supaya tidak bertumpuk.
   return `<th class="ft-ocol" scope="col" data-ci="${ci+1}"><button type="button" class="ft-oname${open?' on':''}" data-ft-toggle="${esc(id)}" aria-expanded="${open}" title="Catatan & detail ${esc(name(id))}"><span class="ft-sdot ${sk}" data-ft-status="${esc(id)}" title="${esc(sl)}"></span><span class="ft-oname-t">${esc(name(id))}</span>${draft.notes[id]?'<i class="ft-hasnote" title="Ada catatan">✎</i>':''}</button>${roleTag}</th>`;}).join('')}<th class="ft-tcol" scope="col">Total</th>`;
  const headSub=`<th class="ft-pcol ft-hsub-l" scope="row">Saran otomatis</th>${ids.map((id,ci)=>{const o=c.outlets.get(id),adj=draft.perOutlet&&o.adj.pct?`<span class="ft-adj ${o.adj.pct<0?'minus':'plus'}" title="${esc(describe(o.wl,c.W)+' → '+(o.adj.pct<0?'dikurangi ':'ditambah ')+Math.abs(o.adj.pct)+'%')}">${o.adj.pct>0?'+':'−'}${Math.abs(o.adj.pct)}%</span>`:'',rc=rainChip(id),ec=evChip(id);return `<th class="ft-hsub-c" data-ci="${ci+1}">${adj||rc||ec?`<div class="ft-ochips">${ec}${adj}${rc}</div>`:'<span class="ft-z">·</span>'}</th>`;}).join('')}<th class="ft-tcol"></th>`;
  const anyOrd=r=>ids.some(id=>ordOf(id,r)>0);
  const showAllOrd=!!draft.ordAll?.[g.name],hiddenOrd=rows.filter(r=>!anyOrd(r)).length;
  // Produk lain yang kosong di semua outlet area ini disembunyikan (owner 2026-11-19: tabel lebih ringkas).
  const anyVal=r=>ids.some(id=>regOf(id,r)>0||ordOf(id,r)>0),showAllReg=!!draft.regAll?.[g.name],hiddenReg=rows.filter(r=>r.kind!=='core'&&!anyVal(r)).length;
  const body=kind=>cats.map((cat,ci)=>{let rs=rows.filter(r=>r.cat===ci);if(kind==='ordv')rs=rs.filter(anyOrd);else if(kind==='ord'&&!showAllOrd)rs=rs.filter(anyOrd);if(kind!=='ord'&&kind!=='ordv'&&!showAllReg)rs=rs.filter(r=>r.kind==='core'||anyVal(r));if(!rs.length)return '';return `<tr class="ft-cat"><th colspan="${n+2}" scope="rowgroup">${esc(cat)}</th></tr>${rs.map(r=>{
   const cells=ids.map((id,ci)=>{
    if(kind==='kir'){const v=valOf('kir',id,r);return `<td class="ft-kv${v?'':' z'}" data-ci="${ci+1}" data-ft-k="${esc(id)}|${r.key}">${nf(v)}</td>`;}
    if(kind==='ordv'){const v=ordOf(id,r);return `<td class="ft-kv${v?'':' z'}" data-ci="${ci+1}">${nf(v)}</td>`;}
    const reg=kind==='reg',v=reg?(r.kind==='core'?draft.cells[id][r.p]:draft.extra[id][r.nm].r):(r.kind==='core'?draft.orders[id][r.p]:draft.extra[id][r.nm].o);
    const attr=r.kind==='core'?(reg?`data-ft-cell="${esc(id)}:${r.p}"`:`data-ft-ord="${esc(id)}:${r.p}"`):(reg?`data-ft-xr="${esc(id)}:${r.i}"`:`data-ft-xo="${esc(id)}:${r.i}"`);
    let cls='ft-cell',title='';
    if(reg&&r.kind==='core'){const o=c.outlets.get(id),auto=draft.auto?.[id]?.[r.p];if(auto!=null&&String(auto)!==String(v))cls+=' ft-edited';title=`Saran awal ${auto??'—'}${o.recs[r.p]?.perf?` · porsi ${o.recs[r.p].perf.f<1?'diturunkan':'dinaikkan'} ${Math.abs(Math.round((o.recs[r.p].perf.f-1)*100))}% dari performa rencana ${o.recs[r.p].perf.n} hari (kirim ${o.recs[r.p].perf.out}, terjual ${o.recs[r.p].perf.sold})`:''}`;}
    else if(reg&&rotiIdx(r.nm)!=null){const o=c.outlets.get(id);title=`Saran median hari sama: ${o.roti[rotiIdx(r.nm)]??'data belum cukup'}`;}
    else if(!reg&&r.kind==='core'){const k=c.outlets.get(id).orders[r.p];if(k>0&&qtyOf(v)!==k){cls+=' ft-ordwarn';title=`Rekap pesanan mencatat ${k}`;}}
    if(!qtyOf(v))cls+=' z';
    return `<td data-ci="${ci+1}"><input class="${cls}" type="number" inputmode="numeric" min="0" max="10000" step="1" value="${esc(v)}" ${attr} aria-label="${esc(name(id))} ${esc(r.label)}"${title?` title="${esc(title)}"`:''}></td>`;}).join('');
   const tot=ids.reduce((s,id)=>s+valOf(kind,id,r),0);
   return `<tr class="ft-r${r.bg?' ft-rbg':''}"${r.bg?` style="--row:${r.bg}"`:''}><th class="ft-pcol" scope="row">${r.bg?'':`<span class="fs-dot" style="background:${r.dot}"></span>`}${esc(r.label)}</th>${cells}<td class="ft-tcol${tot?'':' z'}" data-ft-rt="${kind}|${r.key}|${A}">${nf(tot)}</td></tr>`;}).join('')}`;}).join('');
  const colSum=(kind,id)=>rows.reduce((s,r)=>s+valOf(kind,id,r),0);
  const colTot=kind=>ids.map((id,ci)=>`<td class="ft-ctot" data-ci="${ci+1}" data-ft-ot="${kind}|${esc(id)}">${nf(colSum(kind,id))}</td>`).join('');
  const gSum=kind=>ids.reduce((s,id)=>s+colSum(kind,id),0);
  const regFoot=`<tfoot><tr><th class="ft-pcol" scope="row">Total pcs</th>${colTot('reg')}<td class="ft-tcol" data-ft-gt="reg|${A}">${nf(gSum('reg'))}</td></tr><tr class="ft-fmeta"><th class="ft-pcol" scope="row" title="pcs × harga">Nilai stok</th>${ids.map((id,ci)=>`<td data-ci="${ci+1}" data-ft-val="${esc(id)}">${rpShort(outletTotals(c,id).val)}</td>`).join('')}<td class="ft-tcol" data-ft-gv="${A}">${rpShort(ids.reduce((s,id)=>s+outletTotals(c,id).val,0))}</td></tr><tr class="ft-fmeta"><th class="ft-pcol" scope="row" title="Reguler 12 produk inti dibanding terjual hari yang sama minggu lalu">vs minggu lalu</th>${ids.map((id,ci)=>{const l=lwCell(c.outlets.get(id),outletTotals(c,id).pcs);return `<td class="${l.cls}" data-ci="${ci+1}" data-ft-lw="${esc(id)}" title="${esc(l.title)}">${l.txt}</td>`;}).join('')}<td class="ft-tcol"></td></tr></tfoot>`;
  const foot=kind=>`<tfoot><tr><th class="ft-pcol" scope="row">Total pcs</th>${colTot(kind)}<td class="ft-tcol" data-ft-gt="${kind}|${A}">${nf(gSum(kind))}</td></tr></tfoot>`;
  const tbl=(kind,title,sub,extra='')=>`<div class="ft-sub-h ft-sub-${kind}"><b>${title}</b><span>${sub}</span>${extra}</div><div class="ft-table-wrap ft-grid-wrap"><table class="ft-grid ft-grid-${kind}" data-kind="${kind}">${colgroup}<thead><tr>${head}</tr>${[['sys','Sistem + pesanan','Prediksi omzet sistem untuk outlet ini: reguler + pesanan',sysOmzet],['fc','Forecaster + pesanan','Stok outlet di tabel × harga + pesanan',fcOmzet]].map(([k,l,tip,f])=>`<tr class="ft-hest ft-hest-${k}"><th class="ft-pcol ft-hsub-l" scope="row" title="${tip}">${l}</th>${ids.map((id,ci)=>`<th class="ft-hest-c" data-ci="${ci+1}" data-ft-om="${k}|${esc(id)}">${rpShort(f(c,id))}</th>`).join('')}<th class="ft-tcol" data-ft-omt="${k}|${A}">${rpShort(sumOf(ids,id=>f(c,id)))}</th></tr>`).join('')}<tr class="ft-hsub">${headSub}</tr></thead><tbody>${body(kind)||`<tr><td class="ft-empty" colspan="${n+2}">Belum ada pesanan di area ini. Klik <b>Tampilkan semua produk</b> untuk mengisi.</td></tr>`}</tbody>${kind==='reg'?regFoot:foot(kind)}</table></div>`;
  const notes=ids.filter(id=>draft.open.includes(id)).map(id=>`<div class="ft-note-box"><b>${esc(name(id))}</b><textarea rows="2" maxlength="500" data-ft-note="${esc(id)}" placeholder="Catatan outlet, misalnya ada acara kampus">${esc(draft.notes[id])}</textarea><button type="button" class="button quiet" data-ft-open-outlet="${esc(id)}">Detail outlet ↗</button><button type="button" class="ft-note-x" data-ft-toggle="${esc(id)}" aria-label="Tutup catatan">×</button></div>`).join('');
  const sum=k=>nf(gSum(k));
  return `<section class="ft-area" style="--acc:${g.color};--acc-soft:${PR().routeBg(g.name)||'#eef2f6'}">
   <header class="ft-area-head"><h3>${A}</h3><span class="ft-area-n">${n} outlet</span><div class="ft-area-kpi"><span>Stok <b data-ft-gt2="reg|${A}">${sum('reg')}</b></span><span>Pesanan <b data-ft-gt2="ord|${A}">${sum('ord')}</b></span><span>Kirim <b data-ft-gt2="kir|${A}">${sum('kir')}</b> pcs</span></div></header>
   ${notes?`<div class="ft-notes">${notes}</div>`:''}
   ${(()=>{const v=draft.view||'reg',regBtn=hiddenReg?`<button type="button" class="ft-linkbtn" data-ft-regall="${A}">${showAllReg?'Sembunyikan produk lain yang kosong':`Tampilkan produk lain (+${hiddenReg})`}</button>`:'';return v==='ord'?tbl('ord','Pesanan','diisi · angka awal dari rekap pesanan',hiddenOrd?`<button type="button" class="ft-linkbtn" data-ft-ordall="${A}">${showAllOrd?'Sembunyikan produk tanpa pesanan':`Tampilkan semua produk (+${hiddenOrd})`}</button>`:''):v==='kir'?tbl('kir','Total kirim','stok + pesanan · otomatis, sama dengan Rincian kirim',regBtn)+(rows.some(anyOrd)?tbl('ordv','Rincian pesanan','sudah termasuk di Total kirim di atas · cek akhir per outlet & produk'):`<div class="ft-sub-h ft-sub-ordv"><b>Rincian pesanan</b><span>tidak ada pesanan di area ini</span></div>`):tbl('reg','Stok outlet','reguler · diisi forecaster',regBtn);})()}</section>`;
 }
 // Perbarui angka turunan satu outlet tanpa render ulang (mengetik tetap lancar).
 function paintOutlet(c,id){
  const g=c.groups.find(x=>x.ids.includes(id));if(!g)return;const rows=prodRows(),A=CSS.escape(g.name),E=CSS.escape(id);
  const set=(sel,v,zero)=>{const el=q(sel);if(!el)return;const t=nf(v);if(el.textContent!==t)el.textContent=t;if(zero)el.classList.toggle('z',!v);};
  for(const r of rows){
   set(`[data-ft-k="${E}|${r.key}"]`,valOf('kir',id,r),true);
   for(const kind of ['reg','ord','kir'])set(`[data-ft-rt="${kind}|${r.key}|${A}"]`,g.ids.reduce((s,x)=>s+valOf(kind,x,r),0),true);
  }
  for(const kind of ['reg','ord','kir']){
   const f=x=>rows.reduce((s,r)=>s+valOf(kind,x,r),0),G=g.ids.reduce((s,x)=>s+f(x),0);
   set(`[data-ft-ot="${kind}|${E}"]`,f(id));set(`[data-ft-gt="${kind}|${A}"]`,G);set(`[data-ft-gt2="${kind}|${A}"]`,G);
  }
  const gv=q(`[data-ft-gv="${A}"]`);if(gv)gv.textContent=rpShort(g.ids.reduce((s,x)=>s+outletTotals(c,x).val,0));
 }
 // Pesanan PABRIK (owner 2026-11-19): tampil sebagai tabel sendiri di tampilan Pesanan & Total
 // kirim (pabrik tidak punya stok reguler). Angka dari sheet PESANAN (factoryDays), tidak diisi
 // di sini; ikut dihitung di Rencana produksi dan tampil di Rincian kirim.
 function factoryCard(c){
  const core=PR().core(),sh=sheetFactory()?.qty||Array(12).fill(0),all=!!draft.facAll,[sk,sl]=facStatus();
  const rows=PR().CORE_ORDER.filter(p=>all||qtyOf(draft.fac.cells[p])>0||sh[p]>0).map(p=>{const v=draft.fac.cells[p],ed=Math.round(qtyOf(v))!==sh[p];
   return `<tr class="ft-r${core[p].bg?' ft-rbg':''}"${core[p].bg?` style="--row:${core[p].bg}"`:''}><th class="ft-pcol" scope="row">${core[p].bg?'':`<span class="fs-dot" style="background:${core[p].dot}"></span>`}${esc(core[p].label)}</th><td><input class="ft-cell${ed?' ft-edited':''}${qtyOf(v)?'':' z'}" type="number" inputmode="numeric" min="0" max="10000" step="1" value="${esc(v)}" data-ft-fac="${p}" aria-label="Pabrik ${esc(core[p].label)}" title="Sheet PESANAN: ${sh[p]}"></td></tr>`;}).join('');
  const tot=draft.fac.cells.reduce((a,v)=>a+Math.round(qtyOf(v)),0),hidden=PR().CORE_ORDER.length-PR().CORE_ORDER.filter(p=>qtyOf(draft.fac.cells[p])>0||sh[p]>0).length;
  return `<section class="ft-area ft-factory-area" style="--acc:#8a6a3b;--acc-soft:#f3eadb"><header class="ft-area-head"><h3>Pesanan pabrik</h3><span class="ft-area-n">diambil di pabrik / manajemen sebelah · angka awal dari sheet PESANAN</span><div class="ft-area-kpi"><span class="ft-sdot ${sk}" title="${esc(sl)}"></span><span>${esc(sl)}</span><span>Total <b data-ft-fac-total>${nf(tot)}</b> pcs</span><button type="button" class="button" data-ft-fac-dl>Unduh gambar</button></div></header><div class="ft-sub-h"><b>Pabrik</b><span>bisa diubah · terekam bersama rencana tim (bukan outlet) · tidak masuk prediksi & omzet outlet · tetap menambah angkatan · rekap di Dashboard › Monitoring</span>${hidden?`<button type="button" class="ft-linkbtn" data-ft-facall>${all?'Sembunyikan produk kosong':`Tambah produk lain (+${hidden})`}</button>`:''}</div><div class="ft-table-wrap ft-grid-wrap"><table class="ft-grid ft-grid-fac"><colgroup><col class="ft-cw-p"><col class="ft-cw-o"></colgroup><thead><tr><th class="ft-pcol" scope="col">Produk</th><th class="ft-ocol" scope="col">Pabrik</th></tr></thead><tbody class="ft-r-body">${rows||`<tr><td class="ft-empty" colspan="2">Tidak ada pesanan pabrik. Klik <b>Tambah produk lain</b> untuk mengisi.</td></tr>`}</tbody><tfoot><tr><th class="ft-pcol" scope="row">Total pcs</th><td class="ft-ctot" data-ft-fac-total2>${nf(tot)}</td></tr></tfoot></table></div></section>`;
 }
 const AREA_ALL='__all__';
 // Ringkasan stok & pesanan (owner 2026-12-19): per kue berapa yang masuk stok outlet dan berapa pesanan,
 // dicocokkan langsung dengan daftar pesanan web CS (aktif, tidak batal) untuk tanggal & area yang sama.
 function csTally(ids,withFac){const set=new Set(ids),per=new Map(),tot={core:Array(12).fill(0),sl:[0,0,0]};let n=0,adj=0;const CS=window.ForecastCsOrders;
  for(const o of CS?.list?.()||[]){if(o.date!==date)continue;const fac=o.outlet==='pabrik';if(!(set.has(o.outlet)||(fac&&withFac)))continue;n++;if(o.adj)adj++;
   let e=per.get(o.outlet);if(!e){e={core:Array(12).fill(0),sl:[0,0,0],n:0};per.set(o.outlet,e);}e.n++;
   for(const it of o.items||[]){const q=Math.max(0,Math.round(Number(it.q)||0)),p=Number(it.p);if(!q)continue;
    if(p>=0&&p<12){e.core[p]+=q;tot.core[p]+=q;continue;}const i=CS.slIndex?.(`${it.n||''} ${it.label||''}`);if(i!=null){e.sl[i]+=q;tot.sl[i]+=q;}}}
  return {per,tot,n,adj,ok:!!CS&&!CS.error};}
 // Titipan pesanan (owner 2026-12-19): kue yang sudah dikirim lebih awal (kemarin/lusa lalu) untuk pesanan tanggal ini,
 // supaya forecaster tidak mengirim dobel. Angka tabel tidak diubah otomatis; keputusan tetap di forecaster.
 const LAB_P={0:0,1:1,2:2,3:3,7:7,8:8,9:9,11:10,12:11};
 function titBox(c){
  const ST=window.ForecastStock;if(!ST?.titipan)return '';const all=(draft.area||AREA_ALL)===AREA_ALL,ids=new Set(c.groups.filter(g=>all||draft.area===g.name).flatMap(g=>g.ids));
  const L=[...ST.titipan(model.shift(date,-1)),...ST.titipan(model.shift(date,-2))].filter(x=>x.for===date&&ids.has(x.id));if(!L.length)return '';
  const rows=prodRows();
  const li=L.map(x=>{const p=LAB_P[x.lab];let r=p!=null?rows.find(r=>r.kind==='core'&&r.p===p):null;if(!r&&x.lab>=19)r=rows.find(r=>r.kind==='extra'&&window.ForecastCsOrders?.slIndex?.(r.nm)===x.lab-19);
   const plan=r&&draft.orders[x.id]?ordOf(x.id,r):null,sisa=Math.max(0,x.ord-x.q),over=plan!=null&&plan>sisa;
   return `<li class="${over?'over':''}"><span class="ft-tit-o">${esc(name(x.id))}</span><span class="ft-tit-i">${esc(r?.label||x.name)}: pesanan <b>${nf(x.ord)}</b>, sudah dititipkan ${esc(dateLabel(x.sent).split(',')[0])} <b>${nf(x.q)}</b> → sisa kirim <b>${nf(sisa)}</b></span><span class="ft-tit-p">${plan==null?'':over?`di rencana ${nf(plan)} · <b>kelebihan ${nf(plan-sisa)}</b>`:`di rencana ${nf(plan)} ✓`}</span></li>`;}).join('');
  return `<div class="ft-tit"><div class="ft-tit-h"><b>📦 Titipan pesanan sudah dikirim lebih awal</b><span>terdeteksi dari Daily Report: kiriman di atas rencana tim untuk pesanan tanggal ini · cek kolom pesanan supaya tidak dikirim dobel</span></div><ul>${li}</ul></div>`;
 }
 function summaryCard(c){
  const all=(draft.area||AREA_ALL)===AREA_ALL,ids=c.groups.filter(g=>all||draft.area===g.name).flatMap(g=>g.ids),rows=prodRows(),cs=csTally(ids,all);
  const facQ=r=>all&&r.kind==='core'?qtyOf(draft.fac?.cells?.[r.p]):0;
  const csQ=(r,t)=>{if(r.kind==='core')return t.core[r.p];const i=window.ForecastCsOrders?.slIndex?.(r.nm);return i==null?null:t.sl[i];};
  const L=rows.map(r=>{const reg=ids.reduce((s,id)=>s+regOf(id,r),0),ord=ids.reduce((s,id)=>s+ordOf(id,r),0),fac=facQ(r),w=csQ(r,cs.tot);return {r,reg,ord,fac,pes:ord+fac,w};}).filter(x=>x.reg||x.pes||x.w);
  const cmp=(f,w)=>!f&&!w?'<span class="ft-rk-na">–</span>':w==null?'<span class="ft-rk-na">tidak dicatat CS</span>':f===w?'<span class="ft-rk-ok">✓ cocok</span>':f>w?`<span class="ft-rk-hi">+${nf(f-w)} di atas CS</span>`:`<span class="ft-rk-lo">−${nf(w-f)} kurang dari CS</span>`;
  const S=k=>L.reduce((a,x)=>a+(x[k]||0),0),bad=L.filter(x=>x.w!=null&&x.pes!==x.w).length;
  const tbody=L.map(x=>`<tr class="${x.w!=null&&x.pes!==x.w?'ft-rk-diff':''}"><th scope="row"><span class="fs-dot" style="background:${x.r.dot||x.r.bg||'#c8d2dc'}"></span>${esc(x.r.label)}</th><td>${nf(x.reg)}</td><td>${nf(x.ord)}</td>${all?`<td>${x.r.kind==='core'?nf(x.fac):'–'}</td>`:''}<td><b>${nf(x.pes)}</b></td><td><b>${nf(x.reg+x.pes)}</b></td><td>${x.w==null?'–':nf(x.w)}</td><td>${cmp(x.pes,x.w)}</td></tr>`).join('');
  // per outlet: pesanan Forecast vs web CS, per kue
  const outs=[...ids,...(all?['pabrik']:[])].map(id=>{const fac=id==='pabrik',e=cs.per.get(id)||{core:Array(12).fill(0),sl:[0,0,0],n:0};
   const items=rows.map(r=>{const f=fac?facQ(r):ordOf(id,r),w=csQ(r,e);return {r,f,w};}).filter(x=>x.f||x.w);if(!items.length)return null;
   const diff=items.filter(x=>x.w!=null&&x.f!==x.w).length;
   return `<div class="ft-rk-o${diff?' diff':''}"><header><b>${esc(fac?'Pabrik':name(id))}</b><span>${e.n?`${nf(e.n)} pesanan web CS`:'tidak ada di web CS'}</span>${diff?`<em class="ft-rk-lo">${diff} kue beda</em>`:'<em class="ft-rk-ok">✓ cocok</em>'}</header><ul>${items.map(x=>`<li class="${x.w!=null&&x.f!==x.w?'d':''}"><span>${esc(x.r.label)}</span><b>${nf(x.f)}</b>${x.w!=null&&x.f!==x.w?`<small>CS ${nf(x.w)}</small>`:''}</li>`).join('')}</ul></div>`;}).filter(Boolean);
  return `<section class="ft-area ft-rk-area" style="--acc:#2e6f86;--acc-soft:#e9f3f7"><header class="ft-area-head"><h3>Ringkasan stok & pesanan</h3><span class="ft-area-n">${esc(dateLabel(date))} · ${all?'semua area':esc(draft.area)}</span><div class="ft-area-kpi"><span>Stok <b>${nf(S('reg'))}</b></span><span>Pesanan <b>${nf(S('pes'))}</b></span><span>Kirim <b>${nf(S('reg')+S('pes'))}</b> pcs</span></div></header>
   <div class="ft-rk-sum ${bad?'warn':'ok'}">${!cs.ok?'Daftar pesanan web CS belum terbaca, kolom Web CS belum bisa dipakai.':bad?`<b>${bad} kue beda</b> antara pesanan di Forecast dan web CS. Angka Forecast memakai yang terbesar antara web CS dan sheet PESANAN, dan bisa diubah forecaster di tab 2 · Pesanan.`:`<b>Semua pesanan cocok</b> dengan web CS (${nf(cs.n)} pesanan aktif${cs.adj?`, termasuk ${nf(cs.adj)} Adjust`:''}).`}</div>
   <div class="ft-sub-h"><b>Per kue</b><span>isi tabel saat ini · Web CS = daftar pesanan aktif (tidak batal) di web CS${cs.adj?`, termasuk ${nf(cs.adj)} pesanan Adjust`:''}</span></div>
   ${L.length?`<div class="ft-table-wrap"><table class="ft-rk"><thead><tr><th>Kue</th><th>Stok outlet</th><th>Pesanan outlet</th>${all?'<th>Pesanan pabrik</th>':''}<th>Total pesanan</th><th>Total kirim</th><th>Web CS</th><th>Cocok?</th></tr></thead><tbody>${tbody}</tbody><tfoot><tr><th scope="row">Total</th><td>${nf(S('reg'))}</td><td>${nf(S('ord'))}</td>${all?`<td>${nf(S('fac'))}</td>`:''}<td>${nf(S('pes'))}</td><td>${nf(S('reg')+S('pes'))}</td><td>${nf(S('w'))}</td><td></td></tr></tfoot></table></div>`:'<p class="ft-rk-empty">Belum ada stok atau pesanan untuk tanggal ini.</p>'}
   <div class="ft-sub-h"><b>Pesanan per outlet</b><span>cocokkan dengan filter outlet di web CS · angka = pesanan di Forecast, "CS n" muncul bila berbeda</span></div>
   ${outs.length?`<div class="ft-rk-outs">${outs.join('')}</div>`:'<p class="ft-rk-empty">Tidak ada pesanan untuk tanggal ini.</p>'}</section>`;
 }
 function render(view){
  if(!data().sales||!data().orders)return '<div class="fp-empty">Memuat riwayat penjualan dan pesanan…</div>';
  if(view==='production')return productionPage();
  const c=prepare(),t=totals(c),pred=c.pred?.pure,diff=pred?((draft.target/pred-1)*100):null;
  loadRain(c.ids);
  const adjN=c.ids.filter(id=>c.outlets.get(id).adj.pct).length;
  const changedN=pendingInfo(c).any?1:0,existing=c.ids.filter(id=>record(id)).length;
  const fo=factoryOrders(),foN=fo?fo.qty.reduce((a,b)=>a+b,0):null,foV=factoryValue(c,fo);
  return `<div class="ft-wrap">
   <div class="ft-hero">
    <div class="ft-ctrl">
     <div class="ft-ctrl-row">
      <label class="ft-date">Tanggal kiriman<input type="date" id="ft-date" value="${date}"><small>${esc(dateLabel(date))}</small></label>
      <div class="ft-target"><label for="ft-target">Prediksi forecaster <i>(reguler)</i></label><div class="ft-target-input"><span>Rp</span><input id="ft-target" inputmode="numeric" value="${esc(nf(Math.round(t.val)))}" autocomplete="off"></div></div>
      ${(()=>{const P=predAll(c);return `<div class="ft-stat ft-stat-box"${c.pred?.pinned?' title="Terkunci sejak pukul 20.00"':''}><span>Prediksi sistem <i>(reguler)</i></span><strong>${P?rp(P.reg):'—'}</strong><small>${P?`reguler + pesanan <b>${rp(P.total)}</b>`:'belum tersedia untuk tanggal ini'}</small></div>`;})()}
     </div>
     ${pred?`<div class="ft-chips"><span class="ft-chips-l">Buffer</span>${BUFFERS.map(b=>`<button type="button" class="ft-chip ${Math.abs((diff??-99)-b)<.05?'on':''} ${b===c.net.pct?'sug':''}" data-ft-buffer="${b}">${b?(b>0?'+':'−')+Math.abs(b)+'%':'0%'}${b===c.net.pct?' · saran':''}</button>`).join('')}</div>`:''}
     ${(()=>{const a=[eventAdvice(c),boostHtml(),dmNote(),mmHtml(),dayWarn(),pred?netWhy(c):'',rainSummary(c)].filter(Boolean).join('');return a?`<div class="ft-advice"><span class="ft-advice-h">Saran untuk tanggal ini</span>${a}</div>`:'';})()}
     <div class="ft-ctrl-act"><label class="ft-toggle"><input type="checkbox" id="ft-per-outlet" ${draft.perOutlet?'checked':''}> Sesuaikan porsi outlet dari waste & habis stok <small>(${adjN} outlet digeser)</small></label><button type="button" class="button fp-primary" data-ft-allocate>Bagi otomatis ke outlet & produk</button></div>
    </div>
    <div class="ft-side">
    <div class="ft-kpis">
     <div class="ft-kpi-sum"><span>Total kirim</span><strong data-ft-sum-val>${rp(t.val+t.ordVal)}</strong></div>
     <div><span>Stok outlet</span><strong data-ft-total-val>${rp(t.val)}</strong><small data-ft-total-pcs>${nf(t.pcs+t.extra)} pcs</small></div>
     <div><span>Pesanan outlet</span><strong data-ft-total-ordval>${rp(t.ordVal)}</strong><small data-ft-total-ord>${nf(t.orders)} pcs</small></div>
     <div class="ft-kpi-fac" title="${fo?esc(fo.qty.map((q,p)=>q?`${model.names[p]} ${q}`:'').filter(Boolean).join(' · ')||'Tidak ada pesanan pabrik'):'Menunggu sinkron pesanan'}"><span>Pesanan pabrik</span><strong>${foN==null?'—':nf(foN)+' pcs'}</strong><small>${foN==null?'menunggu sinkron':`${rp(foV||0)} · tidak masuk total kirim`}</small>${fo&&foN?`<small class="ft-fac-items">${fo.qty.map((q,p)=>q?`${esc(SHORT[p].join(' '))} <b>${q}</b>`:'').filter(Boolean).join(' · ')}</small>`:''}</div>
    </div>
    ${window.ForecastAI?.slot?.()||''}
    </div>
   </div>
   ${liveNote()}${locked()?'<p class="fp-lock-note">🔒 Rencana tanggal ini terkunci karena hari H sudah dimulai (00.00 WIB). Hanya Master, Factory Manager, dan SPV Logistik yang bisa mengubah, menyimpan, atau menghapusnya, dan setiap perubahan dicatat di log.</p>':date<=today()?'<p class="fs-ship-note">Hari H sudah dimulai. Akun Anda masih bisa mengubah, tetapi setiap perubahan dicatat di log dan rencana yang disimpan sekarang tidak dihitung di akurasi.</p>':''}
   <div class="ft-bar">
    <div class="ft-area-tabs" role="tablist" aria-label="Pilih area">${[{name:AREA_ALL},...c.groups].map(g=>`<button type="button" role="tab" data-ft-area="${esc(g.name)}" aria-selected="${(draft.area||AREA_ALL)===g.name}">${g.name===AREA_ALL?'Semua area':esc(g.name)}</button>`).join('')}</div>
    <div class="ft-view" role="tablist" aria-label="Tabel yang ditampilkan">${[['reg','1 · Stok outlet',''],['ord','2 · Pesanan',(()=>{const fT=(draft.fac?.cells||[]).reduce((x,v)=>x+Math.round(qtyOf(v)),0);return t.orders||fT?` <i>${nf(t.orders||0)}${fT?` + pabrik ${nf(fT)}`:''}</i>`:'';})()],['kir','3 · Total kirim',''],['rk','4 · Ringkasan','']].map(([k,l,n])=>`<button type="button" role="tab" data-ft-view="${k}" aria-selected="${(draft.view||'reg')===k}">${l}${n}</button>`).join('')}</div>
    <div class="ft-bar-r"><span class="ft-legend"><span title="Tersimpan"><i class="ft-sdot saved"></i></span><span title="Berubah, belum disimpan"><i class="ft-sdot changed"></i></span><span title="Belum disimpan"><i class="ft-sdot new"></i></span><span class="ft-lg-txt">status</span><span title="Diubah dari saran otomatis"><i class="ft-lg-edit"></i></span><span class="ft-lg-txt">diubah</span></span><span class="ft-help" tabindex="0" title="${esc(`Porsi outlet & komposisi produk mengikuti pola hari yang sama 8 minggu terakhir${c.perfSum?.down||c.perfSum?.up?`, disesuaikan performa rencana tim 28 hari (${c.perfSum.down} produk-outlet diturunkan${c.perfSum.up?`, ${c.perfSum.up} dinaikkan`:''})`:''}. Produk lain diisi manual (atur di Pengaturan › Produk). Keyboard: Enter/↓ baris bawah, Shift+Enter/↑ baris atas, Ctrl+←/→ pindah outlet. Klik nama outlet untuk catatan.`)}">?</span><button type="button" class="button quiet ft-jump" data-go="guide" data-fp-mode="topdown" title="Update metode forecast: area, Center & Stand Alone">Metode forecast</button><button type="button" class="button quiet ft-jump" data-ft-jump>Rencana produksi ↓</button></div>
   </div>
   ${(()=>{const tb=['ord','kir','rk'].includes(draft.view)?titBox(c):'';if(draft.view==='rk')return tb+summaryCard(c);return tb+(()=>{const rows=prodRows();return c.groups.filter(g=>(draft.area||AREA_ALL)===AREA_ALL||draft.area===g.name).map(g=>areaCard(c,g,rows)).join('')+((draft.view||'reg')!=='reg'?factoryCard(c):'');})();})()}
   <div id="ft-prod">${productionBlock(c)}</div>
   <div class="ft-save">${progHtml()}<span role="status" class="ft-msg">${esc(message||pendingMsg(pendingInfo(c)))}</span><span class="ft-save-actions">${existing&&!locked()?`<button type="button" class="button quiet" data-ft-delete-all ${saving?'disabled':''}>Hapus rencana tanggal ini</button>`:''}<button type="button" class="button fp-primary" data-ft-save ${saving||cloud().state!=='ready'||!changedN||locked()?'disabled':''} ${!changedN&&existing&&!saving?'hidden':''}>${saving?'Menyimpan…':saveText(pendingInfo(c))}</button><button type="button" class="button fp-primary" data-fp-mode="shipping" data-ft-next ${changedN||!existing||saving?'hidden':''}>Lanjut ke Rincian kirim →</button></span></div>
   <p class="ft-foot">${c.ids.length} outlet · ${existing?`${existing} sudah punya rencana tim`:'belum ada yang disimpan'}.${savers(c)} Rencana yang disimpan dari sini sama persis dengan simpan per outlet, jadi langsung muncul di detail outlet dan Rincian kirim.</p>
  </div>`;
 }
 // Peringatan pola hari (owner 2026-11-13): kalau 12 minggu terakhir prediksi untuk hari yang sama
 // cenderung di atas / di bawah real, forecaster diingatkan sebelum menambah buffer.
 const HARI=['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'];
 function dayWarn(){
  let b=null;try{b=window.ForecastDashboard?.insight?.(date);}catch{}
  if(!b||b.n<4||Math.abs(b.biasPct)<3)return '';
  const h=HARI[b.wd],up=b.biasPct>0,fx=v=>Math.abs(v).toLocaleString('id-ID',{maximumFractionDigits:1}),cal=Math.abs(b.calibPct)>=.5?` Prediksi di atas sudah ${b.calibPct<0?'diturunkan':'dinaikkan'} otomatis ${fx(b.calibPct)}%.`:up&&b.calibRawPct<=-.5?` Mode optimis aktif, jadi prediksi <b>tidak</b> diturunkan otomatis (koreksi pola hari ini seharusnya −${fx(b.calibRawPct)}%) — turunkan sendiri bila perlu.`:'';
  const dm=window.ForecastDemandAdd?.forDate?.(date),dmT=dm?.pcs>0?` Prediksi & pembagian juga sudah memuat <b>+${nf(dm.pcs)} pcs</b> untuk produk yang sering habis.`:'';
  return up?`<div class="ft-daywarn over"><b>⚠️ Hati-hati hari ${h}</b><span>${b.over} dari ${b.n} hari ${h} terakhir omzet real <b>di bawah</b> prediksi (rata-rata ${Math.abs(b.biasPct).toLocaleString('id-ID',{maximumFractionDigits:1})}% lebih rendah).${cal} Hindari buffer plus dan jangan kirim berlebihan — risiko waste tinggi.${dmT}</span></div>`
   :`<div class="ft-daywarn under"><b>📈 Hari ${h} cenderung lebih ramai</b><span>${b.n-b.over} dari ${b.n} hari ${h} terakhir omzet real <b>di atas</b> prediksi (rata-rata ${Math.abs(b.biasPct).toLocaleString('id-ID',{maximumFractionDigits:1})}% lebih tinggi).${cal} Pastikan stok produk laris cukup.</span></div>`;
 }
 function netWhy(c){
  const n=c.net,d=describe(c.wl?.net,c.W),per=c.wl?.wasteFrom&&c.wl?.wasteTo?` (${c.wl.wasteFrom.slice(8)}/${c.wl.wasteFrom.slice(5,7)}–${c.wl.wasteTo.slice(8)}/${c.wl.wasteTo.slice(5,7)})`:'';
  const txt=n.kind==='nodata'?'Data waste & habis stok 7 hari terakhir belum cukup, saran: sesuai prediksi.'
   :n.kind==='opt'?`Mode optimis aktif · 7 hari terakhir ${d}${per}. Prediksi dibuat lebih berani agar stok tidak cepat habis. Silakan turunkan kalau menurut Anda terlalu tinggi.`
   :n.kind==='minus'?`Saran −${Math.abs(n.pct)}% · 7 hari terakhir ${d}${per}. Waste di atas ambang dan stok jarang habis, kiriman bisa dikurangi.`
   :n.kind==='plus'?`Saran +${n.pct}% · 7 hari terakhir ${d}${per}. Stok sering habis sementara waste rendah, kiriman bisa ditambah.`
   :n.kind==='mix'?`Saran sesuai prediksi · 7 hari terakhir ${d}${per}. Waste dan habis stok sama-sama tinggi, berarti komposisi produk yang perlu diatur, bukan jumlahnya.`
   :`Saran sesuai prediksi · 7 hari terakhir ${d}${per}. Waste dan habis stok masih dalam batas.`;
  return `<p class="ft-why ft-why-${n.kind}">${esc(txt)}</p>`;
 }
 const q=s=>document.querySelector(s);
 // Tombol simpan dihitung per OUTLET (bukan area). 0 = semua sudah tersimpan -> tulis jelas; kalau
 // ada yang belum, sebutkan sebarannya per area pengiriman supaya mudah dicek.
 function pendingInfo(c){const ids=c.ids.filter(x=>statusOf(x)[0]!=='saved'),areas=c.groups.map(g=>[g.name,g.ids.filter(id=>ids.includes(id)).length]).filter(([,n])=>n);const fac=!!draft?.fac&&facStatus()[0]!=='saved';return {n:ids.length,fac,any:ids.length>0||fac,areas:areas.map(([a,n])=>a==='Pabrik'?'Pabrik':`${a} ${n}`).join(', ')};}
 const saveText=i=>i.any?`Simpan ${[i.n?`${i.n} outlet`:'',i.fac?'pesanan pabrik':''].filter(Boolean).join(' + ')} ke tim`:'Semua tersimpan';
 const pendingMsg=i=>i.any?`${[i.n?`${i.n} outlet belum tersimpan / berubah (${i.areas})`:'',i.fac?'pesanan pabrik berubah':''].filter(Boolean).join(' · ')}. Teliti angkanya, lalu simpan.`:'Semua outlet & pesanan pabrik sudah tersimpan sesuai angka di tabel.';
 function saveLabel(){const c=compute(),i=pendingInfo(c),btn=q('[data-ft-save]');if(btn&&!saving){btn.disabled=cloud().state!=='ready'||!i.any||locked();btn.textContent=saveText(i);btn.title=i.n?`Per area: ${i.areas}`:'';const any=c.ids.some(x=>record(x));btn.hidden=!i.any&&any;const nx=q('[data-ft-next]');if(nx)nx.hidden=!!i.any||!any;}const m=q('.ft-msg');if(m&&!message)m.textContent=pendingMsg(i);}
 function refreshTotals(id){
  const c=compute(),tt=outletTotals(c,id),t=totals(c),E=CSS.escape(id);
  const v=q(`[data-ft-val="${E}"]`);if(v)v.textContent=rpShort(tt.val);
  for(const [k,f] of [['sys',sysOmzet],['fc',fcOmzet]]){
   document.querySelectorAll(`[data-ft-om="${k}|${E}"]`).forEach(el=>{el.textContent=rpShort(f(c,id));});
   document.querySelectorAll(`[data-ft-omt^="${k}|"]`).forEach(el=>{const ids2=c.groups.find(g=>esc(g.name)===el.dataset.ftOmt.slice(k.length+1)||g.name===el.dataset.ftOmt.slice(k.length+1))?.ids;if(ids2?.includes(id))el.textContent=rpShort(sumOf(ids2,x=>f(c,x)));});
  }
  const lc=q(`[data-ft-lw="${E}"]`);if(lc){const l=lwCell(c.outlets.get(id),tt.pcs);lc.textContent=l.txt;lc.className=l.cls;lc.title=l.title;}
  paintOutlet(c,id);
  const st=q(`[data-ft-status="${E}"]`);if(st){const [k,l]=statusOf(id);st.className='ft-sdot '+k;st.title=l;}
  const tv=q('[data-ft-total-val]');if(tv)tv.textContent=rp(t.val);const ts=q('[data-ft-sum-val]');if(ts)ts.textContent=rp(t.val+t.ordVal);
  const tp=q('[data-ft-total-pcs]');if(tp)tp.textContent=nf(t.pcs+t.extra)+' pcs';
  const fc=q('#ft-target');if(fc&&fc!==document.activeElement)fc.value=nf(Math.round(t.val));
  const to=q('[data-ft-total-ord]');if(to)to.textContent=nf(t.orders)+' pcs';
  const tov=q('[data-ft-total-ordval]');if(tov)tov.textContent=rp(t.ordVal);
  saveLabel();scheduleProd();
 }
 const split=s=>{const i=s.lastIndexOf(':');return [s.slice(0,i),+s.slice(i+1)];};
 function input(e){
  const t=e.target;if(!draft)return null;
  if(prog&&prog.state!=='run'&&t.closest?.('.ft-wrap')&&t.id!=='ft-date'){prog=null;progPaint();}
  if(t.classList?.contains('ft-cell'))t.classList.toggle('z',!qtyOf(t.value));
  if(t.dataset.ftCell){const [id,p]=split(t.dataset.ftCell);draft.cells[id][p]=t.value;persist();const auto=draft.auto?.[id]?.[p];t.classList.toggle('ft-edited',auto!=null&&String(auto)!==String(t.value));refreshTotals(id);return false;}
  if(t.dataset.ftXr){const [id,i]=split(t.dataset.ftXr);draft.extra[id][draft.names[i]].r=t.value;persist();refreshTotals(id);return false;}
  if(t.dataset.ftXo){const [id,i]=split(t.dataset.ftXo);draft.extra[id][draft.names[i]].o=t.value;persist();refreshTotals(id);return false;}
  if(t.dataset.ftOrd){const [id,p]=split(t.dataset.ftOrd);draft.orders[id][p]=t.value;persist();refreshTotals(id);return false;}
  if(t.dataset.ftNote!==undefined){draft.notes[t.dataset.ftNote]=t.value;persist();refreshTotals(t.dataset.ftNote);return false;}
  if(t.dataset.ftFac!==undefined){draft.fac.cells[+t.dataset.ftFac]=t.value;persist();const tot=draft.fac.cells.reduce((a,v)=>a+Math.round(qtyOf(v)),0);for(const el of document.querySelectorAll('[data-ft-fac-total],[data-ft-fac-total2]'))el.textContent=nf(tot);const sh=sheetFactory()?.qty||[];t.classList.toggle('ft-edited',Math.round(qtyOf(t.value))!==(sh[+t.dataset.ftFac]||0));saveLabel();scheduleProd();return false;}
  if(t.dataset.ftMiniStock!==undefined){if(!draft.miniStock||typeof draft.miniStock!=='object')draft.miniStock={};draft.miniStock[t.dataset.ftMiniStock]=t.value;persist();scheduleProd();return false;}
  if(t.dataset.ftProdExtra!==undefined){draft.prodExtra=draft.prodExtra||{};draft.prodExtra[t.dataset.ftProdExtra]=t.value;persist();proposal=null;scheduleProd();return false;}
  if(t.id==='ft-target')return false; // diterapkan saat selesai diketik (change)
  return null;
 }
 function change(e){
  const t=e.target;
  if(t.id==='ft-date'&&/^\d{4}-\d{2}-\d{2}$/.test(t.value)){date=t.value;draft=null;message='';proposal=null;if(!saving)prog=null;return true;}
  if(t.id==='ft-target'){t.blur();const n=Number(String(t.value).replace(/\D/g,''));if(n>0&&!locked()&&Math.abs(n-totals(compute()).val)>=1)rebagi(()=>basisFor(n),'Stok outlet disesuaikan dengan prediksi forecaster. Teliti angkanya, lalu simpan.');return true;}
  if(t.id==='ft-per-outlet'){draft.perOutlet=t.checked;const edited=hasEdits();if(!edited){draft.auto=allocate(draft.target,draft.perOutlet);draft.cells=JSON.parse(JSON.stringify(draft.auto));draft.dmN=lastDmN;draft.fpAt=fpAt();draft.chTrim=lastTrim;draft.mm={};draft.wadj={};message='Pembagian diperbarui.';}else message='Klik "Bagi otomatis" untuk menerapkan pengaturan ini.';persist();return true;}
  if(t.dataset.ftCell||t.dataset.ftXr||t.dataset.ftXo||t.dataset.ftOrd||t.dataset.ftNote!==undefined){input(e);return false;}
  return false;
 }
 // Bagi ulang stok reguler (tombol Bagi otomatis, Buffer, dan isian Prediksi forecaster) -- rumus allocate() yang sama.
 // Angka yang sudah diubah manual hanya diganti bila forecaster setuju; batal = tidak ada yang berubah.
 function rebagi(target,msg){
  if(hasEdits()&&!confirm('Angka reguler yang sudah diubah manual akan diganti hasil bagi otomatis. Pesanan, produk lain & catatan tidak berubah. Lanjutkan?'))return false;
  draft.target=target();
  draft.auto=allocate(draft.target,draft.perOutlet);draft.cells=JSON.parse(JSON.stringify(draft.auto));draft.dmN=lastDmN;draft.fpAt=fpAt();draft.chTrim=lastTrim;draft.mm={};draft.rain={};draft.wadj={};persist();message=msg;return true;
 }
 // allocate() menambah pcs penutup lost di luar dasar pembagian, jadi dicari dasar yang menghasilkan total stok = angka yang diketik.
 function basisFor(total){
  const c=compute(),val=cells=>c.ids.reduce((s,id)=>s+(cells[id]||[]).reduce((a,v,p)=>a+qtyOf(v)*(c.outlets.get(id).prices[p]?.value||0),0),0);
  let tg=total,best=total,gap=Infinity;
  for(let i=0;i<5;i++){const d=total-val(allocate(tg,draft.perOutlet));if(Math.abs(d)<gap){gap=Math.abs(d);best=tg;}if(gap<2e4)break;tg=Math.max(1,Math.round(tg+d));}
  return best;
 }
 function click(e){
  const b=e.target.closest('[data-ft-buffer]');
  if(b){const c=compute(),v=Number(b.dataset.ftBuffer);if(c.pred?.pure&&!locked())rebagi(()=>Math.round(c.pred.pure*(1+v/100)),`Buffer ${v>0?'+':v<0?'−':''}${Math.abs(v)}%: stok outlet reguler sudah disesuaikan. Teliti angkanya, lalu simpan.`);return true;}
  const ra=e.target.closest('[data-ft-rain-apply]');
  if(ra){const [id,pct]=ra.dataset.ftRainApply.split(':');applyRain(id,Number(pct));persist();message=`${name(id)}: kiriman reguler diturunkan ${Math.abs(Number(pct))}% karena peluang hujan tinggi.`;return true;}
  const ru=e.target.closest('[data-ft-rain-undo]');
  if(ru){undoRain(ru.dataset.ftRainUndo);persist();message='Penurunan karena hujan dibatalkan.';return true;}
  if(e.target.closest('[data-ft-rain-all]')){let n=0;for(const id of compute().ids){const d=rainOf(id),cut=d?rainCut(d.probability):0;if(cut&&!draft.rain?.[id]){applyRain(id,cut);n++;}}persist();message=`${n} outlet diturunkan 10–15% karena peluang hujan tinggi. Bisa dibatalkan per outlet.`;return true;}
  if(e.target.closest('[data-ft-rain-none]')){for(const id of Object.keys(draft.rain||{}))undoRain(id);persist();message='Semua penurunan karena hujan dibatalkan.';return true;}
  const ra2=e.target.closest('[data-ft-regall]');if(ra2){draft.regAll=draft.regAll||{};draft.regAll[ra2.dataset.ftRegall]=!draft.regAll[ra2.dataset.ftRegall];persist();return true;}
  if(e.target.closest('[data-ft-facall]')){draft.facAll=!draft.facAll;persist();return true;}
  if(e.target.closest('[data-ft-fac-dl]')){persist();window.ForecastShipping?.exportFactory?.(date,!!(navigator.canShare&&navigator.share&&matchMedia('(pointer:coarse)').matches),draft.fac.cells.map(v=>Math.round(qtyOf(v))));return false;}
  const oa=e.target.closest('[data-ft-ordall]');if(oa){draft.ordAll=draft.ordAll||{};draft.ordAll[oa.dataset.ftOrdall]=!draft.ordAll[oa.dataset.ftOrdall];persist();return true;}
  const vw=e.target.closest('[data-ft-view]');if(vw){draft.view=vw.dataset.ftView;persist();return true;}
  if(e.target.closest('[data-ft-jump]')){q('#ft-prod')?.scrollIntoView({behavior:'smooth',block:'start'});return false;}
  const ar=e.target.closest('[data-ft-area]');if(ar){draft.area=ar.dataset.ftArea;persist();return true;}
  const tg=e.target.closest('[data-ft-toggle]');
  if(tg){const id=tg.dataset.ftToggle,i=draft.open.indexOf(id);if(i<0)draft.open.push(id);else draft.open.splice(i,1);persist();return true;}
  const oo=e.target.closest('[data-ft-open-outlet]');
  if(oo){window.ForecastWorkspace?.openOutlet?.(oo.dataset.ftOpenOutlet,date);return true;}
  if(e.target.closest('[data-ft-delete-all]')){const recs=compute().ids.map(record).filter(Boolean);window.ForecastWorkspace?.askDelete?.(recs,`${recs.length} rencana outlet tanggal ${dateLabel(date)}`);return true;}
  if(e.target.closest('[data-ft-mm]')){if(locked())return true;const m=mmLeft();let n=0;if(m){draft.mm=draft.mm||{};for(const x of m.list){const cur=Number(draft.cells[x.id][x.p])||0;draft.cells[x.id][x.p]=String(cur+x.t);(draft.mm[x.id]=draft.mm[x.id]||{})[x.p]=x.t;wAdd(x.id,x.p,x.t);n+=x.t;}}persist();message=`${nf(n)} pcs Malmil ditambahkan. Teliti angkanya, lalu klik simpan.`;return true;}
  if(e.target.closest('[data-ft-boost]')){if(locked())return true;const day=window.ForecastStockBoost?.dates?.[date]||{};let n=0;for(const [id,row] of Object.entries(day)){const cells=draft.cells[id];if(!cells)continue;for(const [p,want] of Object.entries(row)){const cur=Number(cells[p])||0;if(Number(want)>cur){cells[p]=String(want);wAdd(id,p,Number(want)-cur);n+=Number(want)-cur;}}}persist();message=`${nf(n)} pcs ditambahkan. Teliti angkanya, lalu klik simpan.`;return true;}
  if(e.target.closest('[data-ft-allocate]')){
   if(!draft.target){message='Isi prediksi forecaster dulu.';return true;}
   return rebagi(()=>draft.target,`Sudah dibagi ke ${compute().ids.length} outlet. Teliti angkanya, lalu simpan.`);
  }
  const st=e.target.closest('[data-ft-prod-set]');
  if(st){const [pp,dir]=st.dataset.ftProdSet.split(':'),p=+pp,c=compute(),r=PD().plan(prodInputs(c),factoryOrders()?.qty,draft.prodOverride||{},prodOpts()).rows.find(x=>x.p===p);if(r&&r.dir!==dir){draft.prodOverride=draft.prodOverride||{};if(dir===r.auto)delete draft.prodOverride[p];else draft.prodOverride[p]=dir;persist();proposal=null;}return true;}
  const fl=e.target.closest('[data-ft-prod-flip]');
  if(fl){const p=+fl.dataset.ftProdFlip,c=compute(),r=PD().plan(prodInputs(c),factoryOrders()?.qty,draft.prodOverride||{},prodOpts()).rows.find(x=>x.p===p);if(r){draft.prodOverride=draft.prodOverride||{};const next=r.dir==='up'?'down':'up';if(next===r.auto)delete draft.prodOverride[p];else draft.prodOverride[p]=next;persist();proposal=null;}return true;}
  if(e.target.closest('[data-ft-prod-propose]')){const c=compute(),ins=prodInputs(c),pl=PD().plan(ins,factoryOrders()?.qty,draft.prodOverride||{},prodOpts());proposal={sig:prodSig(pl),map:PD().propose(pl.rows,ins)};return true;}
  if(e.target.closest('[data-ft-prod-cancel]')){proposal=null;return true;}
  if(e.target.closest('[data-ft-copy-wa]')){const ta=q('#ft-wa-text');if(ta){const v=ta.value;(navigator.clipboard?.writeText(v)||Promise.reject()).then(()=>say('Teks produksi disalin. Tempel di grup WA.'),()=>{ta.select();document.execCommand('copy');say('Teks produksi disalin.');});}return false;}
  if(e.target.closest('[data-ft-prod-apply]')){if(proposal){const ids=new Set();for(const [p,pr] of proposal.map)for(const x of pr.list){const cur=qtyOf(draft.cells[x.id][p]),nv=Math.max(0,cur+x.delta);draft.cells[x.id][p]=String(nv);wAdd(x.id,p,nv-cur);ids.add(x.id);}persist();message=`Penyesuaian angkatan diterapkan ke ${ids.size} outlet (kotak kuning). Teliti lalu simpan ke tim.`;proposal=null;}return true;}
  if(e.target.closest('[data-ft-prod-download]')){window.ForecastShipping?.exportProduction?.(date,false);return false;}
  if(e.target.closest('[data-ft-prod-share]')){window.ForecastShipping?.exportProduction?.(date,true);return false;}
  if(e.target.closest('[data-ft-save]')){if(locked()){message='Rencana tanggal ini terkunci karena hari H sudah dimulai (00.00 WIB). Hanya Master, Factory Manager, dan SPV Logistik yang bisa mengubah, menyimpan, atau menghapusnya, dan setiap perubahan dicatat di log.';return true;}requestSave();return true;}
  return false;
 }
 // Navigasi ala spreadsheet di tabel area: Enter/↓ ke bawah, Shift+Enter/↑ ke atas (panah tidak
 // lagi mengubah angka), ← → pindah outlet. Isi kotak terpilih saat fokus, jadi langsung ketik.
 function keydown(e){
  const t=e.target;if(!t.matches?.('.ft-grid input'))return false;
  const k=e.key;let dr=0,dc=0;
  if(k==='Enter')dr=e.shiftKey?-1:1;else if(k==='ArrowDown')dr=1;else if(k==='ArrowUp')dr=-1;else if(k==='ArrowRight'&&(e.ctrlKey||t.value===''||e.altKey))dc=1;else if(k==='ArrowLeft'&&(e.ctrlKey||t.value===''||e.altKey))dc=-1;else return false;
  e.preventDefault();
  const tbl=t.closest('table'),td=t.closest('td'),tr=td.parentElement,ci=[...tr.children].indexOf(td);
  if(dc){let x=td;do{x=dc>0?x.nextElementSibling:x.previousElementSibling;}while(x&&!x.querySelector('input'));x?.querySelector('input')?.focus();return false;}
  const rows=[...tbl.querySelectorAll('tbody tr.ft-r')];let ri=rows.indexOf(tr)+dr;
  while(rows[ri]&&!rows[ri].children[ci]?.querySelector('input'))ri+=dr;
  rows[ri]?.children[ci]?.querySelector('input')?.focus();
  return false;
 }
 // Sorot baris & kolom outlet yang sedang diisi (lebih mudah membaca tabel lebar).
 document.addEventListener('focusin',e=>{const t=e.target;if(!t.matches?.('.ft-grid input'))return;try{t.select();}catch{}
  const tbl=t.closest('table'),ci=t.closest('td')?.dataset.ci;tbl.querySelectorAll('.ft-colhi').forEach(x=>x.classList.remove('ft-colhi'));if(ci)tbl.querySelectorAll(`[data-ci="${ci}"]`).forEach(x=>x.classList.add('ft-colhi'));});
 document.addEventListener('focusout',e=>{const t=e.target;if(!t.matches?.('.ft-grid input'))return;t.closest('table')?.querySelectorAll('.ft-colhi').forEach(x=>x.classList.remove('ft-colhi'));});
 function hasEdits(){return compute().ids.some(id=>draft.cells[id].some((v,p)=>draft.auto?.[id]?.[p]!=null&&String(draft.auto[id][p])!==String(v)));}
 const rerender=()=>window.dispatchEvent(new Event('forecast-operations-changed'));
 window.addEventListener('forecast-cs-orders',()=>{if(draft?.view==='rk'&&document.querySelector('.ft-rk-area'))rerender();});
 // Selama menyimpan, layar TIDAK dirender ulang tiap outlet (dulu 28 outlet x snapshot Firestore
 // = puluhan render penuh dalam beberapa detik -> layar berkedip). Pesan progres diperbarui di
 // tempat; render penuh sekali di akhir.
 const say=t=>{message=t;const m=q('.ft-msg');if(m){m.textContent=t;m.hidden=false;}};
 // Bar progres simpan (owner 2026-11-25): forecaster harus tahu pasti rencana sudah tersimpan
 // sebelum mengunduh. Tampil selama menyimpan; setelah selesai jadi hijau (semua tersimpan + jam)
 // atau merah (ada yang gagal). Hilang begitu angka diubah lagi.
 function progHtml(){
  if(!prog)return '<div class="ft-prog" data-ft-prog hidden></div>';
  const n=prog.done+prog.fail,pct=prog.total?Math.round(n/prog.total*100):100;
  const label=prog.state==='run'?`Menyimpan ke tim… ${n} dari ${prog.total} selesai${prog.fail?` · ${prog.fail} gagal`:''}`
   :prog.state==='ok'?`✓ Tersimpan semua (${prog.total} dari ${prog.total}) · pukul ${prog.at}. File yang diunduh sekarang sudah sesuai rencana tersimpan.`
   :`✕ ${prog.fail} dari ${prog.total} GAGAL tersimpan · pukul ${prog.at}. Jangan unduh dulu; simpan ulang sampai bar hijau.`;
  return `<div class="ft-prog ${prog.state}" data-ft-prog role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div class="ft-prog-track"><div class="ft-prog-fill" style="width:${pct}%"></div></div><span class="ft-prog-label">${esc(label)}</span></div>`;
 }
 function progPaint(){const h=progHtml();for(const el of document.querySelectorAll('[data-ft-prog]'))el.outerHTML=h;}
 // Owner 2026-11-24: produk reguler berstatus Tidak laku perlu konfirmasi sebelum disimpan. Pesanan tidak dihitung.
 let askingSave=false;
 function requestSave(){
  if(saving||askingSave)return;
  let list=[];const todo=compute().ids.filter(id=>statusOf(id)[0]!=='saved');
  try{const core=Array(12).fill(0),extra={};for(const id of todo){(draft.cells[id]||[]).forEach((v,p)=>{core[p]+=qtyOf(v)||0;});for(const nm of draft.names){const n=qtyOf(draft.extra[id]?.[nm]?.r)||0;if(n>0)extra[nm]=(extra[nm]||0)+n;}}list=window.ForecastWasteLost?.criticalFor?.({core,extra})||[];}catch{list=[];}
  if(!list.length){saveAll();return;}
  askingSave=true;window.ForecastWasteLost.confirmPlan(list,todo.length).then(ok=>{askingSave=false;if(ok)saveAll();},()=>{askingSave=false;});
 }
 async function saveAll(){
  const c=compute(),todo=c.ids.filter(id=>statusOf(id)[0]!=='saved'),bad=v=>v===''||!model.integer(Number(v)),facTodo=!!draft.fac&&facStatus()[0]!=='saved';
  if(facTodo&&draft.fac.cells.some(bad)){message='Angka pesanan pabrik belum valid (harus bilangan bulat 0–10000).';rerender();return;}
  for(const id of todo){
   if(draft.cells[id].some(bad)||draft.orders[id].some(bad)){message=`Angka ${name(id)} belum valid (harus bilangan bulat 0–10000).`;rerender();return;}
   for(const nm of draft.names){const x=draft.extra[id][nm];if(!model.integer(qtyOf(x.r))||!model.integer(qtyOf(x.o))){message=`Angka ${nm} di ${name(id)} belum valid.`;rerender();return;}}
   if(customItemsOf(id).length>20){message=`${name(id)}: maksimal 20 produk lain.`;rerender();return;}
  }
  saving=true;let ok=0,failWhy='';const fail=[];
  prog={state:'run',done:0,fail:0,total:todo.length+(facTodo?1:0),at:''};progPaint();
  const btn=q('[data-ft-save]');if(btn){btn.disabled=true;btn.textContent='Menyimpan…';}
  const saveOne=async id=>{

   const o=c.outlets.get(id),r=record(id),regular=draft.cells[id].map(Number),orders=draft.orders[id].map(Number),items=customItemsOf(id);
   const plan={date,outlet:id,active:regular.map((v,p)=>v>0||orders[p]>0),regular,orders,note:String(draft.notes[id]||'').trim()||`Dibagi otomatis dari target omzet reguler ${rp(draft.target)}.`,prices:o.prices,recommendations:o.recs,method:o.recs.find(x=>x.method)?.method||'weekday-median-trend-v1',cutoff:o.recs.map(x=>x.through).filter(Boolean).sort().at(-1)||null,...(items.length?{customItems:items}:{})};
   if(!plan.active.some(Boolean))plan.active[2]=true;
   try{await cloud().save(plan,r?.revision||0);ok++;if(!draft.notes[id])draft.notes[id]=plan.note;}catch(err){fail.push(name(id)+(String(err.message).includes('diubah rekan')?' (diubah rekan, muat ulang)':''));failWhy=failWhy||String(err.message);}
   prog.done=ok;prog.fail=fail.length;progPaint();
   say(`Menyimpan… ${ok+fail.length}/${todo.length} outlet selesai`);
  };
  // 5 outlet sekaligus; tiap outlet tetap satu transaksi sendiri (cek konflik versi per outlet).
  for(let i=0;i<todo.length;i+=5)await Promise.all(todo.slice(i,i+5).map(saveOne));
  if(facTodo){
   const orders=draft.fac.cells.map(v=>Math.round(qtyOf(v))),r=record(FAC_ID);
   const plan={date,outlet:FAC_ID,active:orders.map(v=>v>0),regular:Array(12).fill(0),orders,note:'Pesanan pabrik (diambil di pabrik / manajemen sebelah).',prices:Array(12).fill(null).map(()=>({value:null})),recommendations:model.names.map(name=>({name,central:null,low:null,high:null,samples:0})),method:'weekday-median-trend-v1',cutoff:null}; // rules: 12 rekomendasi & metode yang dikenal; pabrik tidak punya saran (semua null)
   if(!plan.active.some(Boolean))plan.active[2]=true;
   try{await cloud().save(plan,r?.revision||0);ok++;}catch(err){fail.push('Pabrik'+(/permission|insufficient/i.test(String(err.message))?' (aturan Firestore belum mengizinkan "pabrik")':''));failWhy=failWhy||String(err.message);}
  }
  try{const done=todo.filter(id=>!fail.includes(name(id))&&!fail.some(f=>f.startsWith(name(id)+' ')));if(done.length)reportSave(c,done);}catch{}
  prog.done=ok;prog.fail=fail.length;prog.state=fail.length?'err':'ok';prog.at=new Date().toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'});
  persist();saving=false;const facOk=facTodo&&!fail.some(f=>f.startsWith('Pabrik')),outOk=ok-(facOk?1:0);message=fail.length?`${outOk} outlet${facOk?' + pesanan pabrik':''} tersimpan. Gagal ${fail.length}: ${fail.join(', ')}. Penyebab: ${failWhy}`:`${[outOk?`${outOk} outlet`:'',facOk?'pesanan pabrik':''].filter(Boolean).join(' + ')} tersimpan ke tim. Rincian kirim sudah bisa diunduh.`;rerender();
 }
 // Catatan Master (owner 2026-12-07): ringkasan kepatuhan tiap kali rencana disimpan -- target vs saran web,
 // ubahan manual dari hasil bagi otomatis per outlet, dan saran Malmil yang belum dipakai. Hanya Master yang membaca.
 function reportSave(c,saved){
  const api=window.ForecastMasterNotesAPI;if(!api?.saveCheck||!draft)return;
  const sug=Math.round((c.pred?.pure||c.B||0)*(1+c.net.pct/100)),outlets={};let eAbs=0,eNet=0,tot=0;
  for(const id of saved){const a=draft.auto?.[id];if(!a)continue;const w=draft.wadj?.[id]||{},top=[];let e=0,n=0,t=0;
   draft.cells[id].forEach((v,p)=>{const q=qtyOf(v),ref=Math.max(0,qtyOf(a[p])+(w[p]||0)),d=q-ref;t+=q;if(d){e+=Math.abs(d);n+=d;top.push([p,d]);}});
   outlets[id]={e,n,t,top:top.sort((x,y)=>Math.abs(y[1])-Math.abs(x[1])).slice(0,4).map(([p,d])=>p+':'+d).join(',')};eAbs+=e;eNet+=n;tot+=t;}
  const mm=mmLeft()?.pcs||0,tg=draft.target||0,tDev=sug>0?(tg/sug-1)*100:0;
  const sev=Math.abs(tDev)>=8||eAbs>=Math.max(60,tot*.06)?'bad':Math.abs(tDev)>=3||eAbs>=Math.max(20,tot*.02)||mm>=10?'warn':'info';
  api.saveCheck(date,{sev,target:tg,sug,pred:Math.round(c.pred?.pure||0),bufSug:c.net.pct,mm,last:Date.now(),outlets});
 }
 // Tanya AI (owner 2026-12-16): ringkasan draf yang sedang diisi untuk dikirim ke Claude. Hanya angka yang
 // dilihat forecaster di halaman ini (rencana, saran, permintaan, pesanan, waste/lost 7 hari) -- ringkas supaya murah.
 function aiContext(){
  if(!data().sales||!data().orders||!draft)return null;
  const c=prepare(),k=demandK(c),core=window.ForecastProducts?.core?.()||[],r1=v=>Math.round(v*10)/10,txt=h=>String(h||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  const DA=window.ForecastDemandAdd,dm={};for(const x of DA?.forDate?.(date)?.list||[]){(dm[x.id]||(dm[x.id]={}))[x.p]=x.add*(DA.CONV[x.p]||0);}
  const produk=core.map((x,p)=>x?.label||SHORT[p].join(' '));
  const area=new Map();for(const g of c.groups)for(const id of g.ids)area.set(id,g.name);
  // Tren lost & waste per outlet x produk (owner 2026-12-16): 7 hari terakhir vs 7 hari sebelumnya, dari lost harian
  // (stok berjalan) & kolom waste Daily Report besok pagi. Jaringan per produk juga, supaya AI melihat tren terbaru.
  const LD=window.ForecastLostDaily,SD=window.STOCK_DAILY,acc={},net={},okD=d=>{const s=LD?.src?.[d];return s==='tx'||s==='live';};
  let L7=[],P7=[];try{
  const lDays=Object.keys(LD?.days||{}).filter(d=>d<date&&okD(d)).sort();L7=lDays.slice(-7);P7=lDays.slice(-14,-7);const lab=k=>SD?.labels?.[+k];
  const nextDay=d=>model.shift(d,1);
  const add=(o,l,f,v)=>{const e=(o[l]||(o[l]={t7:0,l7:0,tp:0,lp:0,w7:0,k7:0}));e[f]+=v;};
  for(const [set,tf,lf] of [[L7,'t7','l7'],[P7,'tp','lp']])for(const d of set)for(const [id,cells] of Object.entries(LD.days[d]||{}))for(const [k,c] of Object.entries(cells||{})){const l=lab(k);if(!l)continue;const o=acc[id]||(acc[id]={});add(o,l,tf,c?.[0]||0);add(o,l,lf,c?.[1]||0);add(net,l,tf,c?.[0]||0);add(net,l,lf,c?.[1]||0);}
  for(const d of L7){const nd=SD?.days?.[nextDay(d)]||{};for(const [id,cells] of Object.entries(nd))for(const [k,v] of Object.entries(cells||{})){const l=lab(k);if(!l||!Array.isArray(v))continue;const o=acc[id]||(acc[id]={});add(o,l,'w7',v[6]||0);add(o,l,'k7',v[1]||0);add(net,l,'w7',v[6]||0);add(net,l,'k7',v[1]||0);}}
  }catch(e){console.warn('Tanya AI: tren lost gagal dihitung',e);}
  const pc=(a,b)=>a+b>0?r1(a/(a+b)*100):null,HPP=l=>Math.round(window.ForecastWasteSource?.hpp?.(l)||0),tren=(e,l)=>({terjual7:Math.round(e.t7),lost7:Math.round(e.l7),lostPersen7:pc(e.l7,e.t7),lostPersen7Sebelumnya:pc(e.lp,e.tp),waste7pcs:Math.round(e.w7),...(HPP(l)?{waste7RpHPP:Math.round(e.w7*HPP(l))}:{}),kirim7:Math.round(e.k7)});
  const outlet=c.ids.map(id=>{const o=c.outlets.get(id),cells=draft.cells[id]||[],auto=draft.auto?.[id]||[],ord=draft.orders[id]||[],est=estOmzet(c,id),tot=outletTotals(c,id),role=roleOf(id);
   const row={nama:name(id),area:area.get(id)||'',...(role?{peran:role==='center'?'Center':'Stand Alone'}:{}),waste7:o.wl?.wastePct!=null?r1(o.wl.wastePct):null,habisMenit7:o.wl?.lostPerDay!=null?Math.round(o.wl.lostPerDay):null,mingguLalu:o.lw,rencanaRp:Math.round(tot.val),estOmzetRp:est==null?null:Math.round(est),produk:{}};
   o.base.forEach((b,p)=>{const ren=qtyOf(cells[p]),sar=qtyOf(auto[p]),per=k==null?null:r1(b*k+(dm[id]?.[p]||0)),ps=qtyOf(ord[p]);if(!ren&&!sar&&!(per>=.5)&&!ps)return;row.produk[produk[p]]={rencana:ren,saran:sar,permintaan:per,...(ps?{pesanan:ps}:{})};});
   const ex=draft.extra[id]||{};for(const nm of draft.names){const r=qtyOf(ex[nm]?.r),q=qtyOf(ex[nm]?.o);if(r||q)row.produk[nm]={rencana:r,...(q?{pesanan:q}:{})};}
   if(draft.notes[id])row.catatan=String(draft.notes[id]).slice(0,200);
   const tr=acc[id];if(tr){row.tren7Hari={};for(const [l,e] of Object.entries(tr))if(e.t7||e.l7||e.w7)row.tren7Hari[l]=tren(e,l);const T=Object.values(tr).reduce((x,e)=>({l7:x.l7+e.l7,t7:x.t7+e.t7,lp:x.lp+e.lp,tp:x.tp+e.tp}),{l7:0,t7:0,lp:0,tp:0});row.lostPersen7=pc(T.l7,T.t7);row.lostPersen7Sebelumnya=pc(T.lp,T.tp);}
   return row;});
  let prodSehat=null;try{prodSehat=(window.ForecastWasteLost?.health?.()?.items||[]).map(x=>({produk:x.label,status:x.status,wastePersenOmzet:x.wasteOfOmzet!=null?r1(x.wasteOfOmzet):null,lostPersen:x.lostPct!=null?r1(x.lostPct):null}));}catch{}
  const t=totals(c),fo=factoryOrders();
  return {tanggal:date,hari:dateLabel(date),prediksiOmzetReguler:(()=>{const p0=window.ForecastDashboard?.predict?.(date);return p0?.pure!=null?Math.round(p0.pure):c.pred?.pure!=null?Math.round(c.pred.pure):null;})(),targetRencana:Math.round(draft.target||0),rencanaOmzetReguler:Math.round(t.val),rencanaPcs:t.pcs+t.extra,estimasiOmzetDariRencana:(()=>{const v=estTotal(c);return v==null?null:Math.round(v);})(),
   bufferSaranPersen:c.net.pct,batas:{wastePersen:c.W,lostPersen:c.L},waste7Jaringan:c.wl?.net?.wastePct!=null?r1(c.wl.net.wastePct):null,
   saranHalaman:[txt(eventAdvice(c)),txt(dayWarn()),txt(netWhy(c)),txt(rainSummary(c))].filter(Boolean).join(' | ').slice(0,1500),
   produk28Hari:prodSehat,
   trenLostJaringan:{periode:L7.length?`${L7[0]} s.d. ${L7.at(-1)} vs ${P7[0]||'-'} s.d. ${P7.at(-1)||'-'}`:null,produk:Object.fromEntries(Object.entries(net).map(([l,e])=>[l,tren(e,l)]))},hppPerPcs:Object.fromEntries(Object.keys(net).map(l=>[l,HPP(l)]).filter(x=>x[1]>0)),
   klaster:CLUSTERS.map(c=>({nama:c.name,center:c.centers.map(name),anggota:c.ids.map(name)})),standAlone:STAND_ALONE.map(name),pesananPabrikPcs:fo?fo.qty.reduce((a,b)=>a+b,0):null,outlet};
 }
 // Dipakai tab detail outlet: angka hasil bagi untuk outlet+tanggal ini (kalau belum ada rencana
 // tim), supaya detail outlet langsung berisi angka yang sama dengan halaman utama.
 function cellsFor(d,id){
  try{if(!data().sales||!data().orders)return null;if(date!==d){date=d;draft=null;}const c=prepare();if(!c.outlets.has(id))return null;
   return {regular:[...draft.cells[id]],orders:[...draft.orders[id]],note:draft.notes[id]||'',customItems:draft.names.map(nm=>({name:nm,regular:draft.extra[id][nm].r,orders:draft.extra[id][nm].o}))};}catch{return null;}
 }
 return {breakdown,aiContext,aiContextFor(d){if(!data().sales||!data().orders)return null;if(date&&date!==d)return null;if(!date)date=d;try{prepare();}catch(e){console.warn('aiContextFor',e);return null;}return aiContext();},date:()=>date,areas:()=>({CLUSTERS,STAND_ALONE,roleOf}),render,input,change,click,keydown,cellsFor,factoryOrders,busy:()=>saving,setMessage:t=>{message=t;}};
})();
