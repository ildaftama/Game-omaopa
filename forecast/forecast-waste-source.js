'use strict';
// Sumber waste & lost baru (owner 2026-12-09): sheet "REKAP HARIAN FORECAST" ditinggalkan.
// WASTE per outlet x produk x hari = angka TERBESAR dari (1) Daily Report kolom waste pagi berikutnya,
//   (2) jurnal "Waste Cake" ESB tanggal +1 (diposting besok paginya), (3) isian tab Rekap Harian (cadangan tim).
//   Nominal = pcs x HPP rata-rata jurnal ESB per produk (cadangan: rata-rata nominal/pcs rekap lama).
// LOST = hitungan stok berjalan (ForecastLostDaily, pcs lost / (terjual + lost)), bukan menit kasir. Supaya
//   ambang "Lost sales" di Pengaturan & penyesuaian prediksi tetap bermakna sama, dibagi LOST_K (rata-rata
//   lost baru / lost menit lama, 1 Nov - 8 Des 2026 = 21,8% / 4,5%) lalu disimpan sebagai menit setara.
// Tanggal yang belum punya Daily Report/ESB/isian tetap memakai data sheet lama (riwayat sebelum Okt).
// Hasil ditulis ke window.DAILY_RECAP_SUMMARY (waste, wasteItems, lostSalesMinutes) & WASTE_LOST_ITEMS supaya
// semua tab (Dashboard, Waste & Lost, Performa, Rapat, Catatan) ikut tanpa diubah satu per satu.
window.ForecastWasteSource=(()=>{
 const LOST_K=4.8,FROM='2026-10-01',MANUAL_DAYS=62;
 const shift=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const today=()=>new Date(Date.now()+7*36e5).toISOString().slice(0,10);
 const ESB_NAME={'Cisfon Classic Buttermilk':'Chiffon Butter','Cisfon Classic Ekstra Keju':'Chiffon Ekstra Keju','Cisfon Classic Keju':'Chiffon Keju','Cisfon Lite Keju':'Chiffon Lite Keju',
  'Cisfon Lite Ekstra Keju':'Chiffon Lite Ekstra Keju','Cisfon Kurma':'Chiffon Kurma','Malmil Chocolate Less Sugar':'Malmil Choco Less Sugar','Roti Pisang Coklat':'Roti Coklat Pisang',
  'Ogura Layer Chocolate 150 mL':'Sweet Layer 150 ml','Ogura Layer Chocolate 300 mL':'Sweet Layer 300 ml'};
 const KNOWN=['Ogura Cheese','Ogura Choco','Malmil Cheese','Malmil Choco','Malmil Cheese Less Sugar','Malmil Choco Less Sugar','Mini Ogura','Chiffon Keju','Chiffon Ekstra Keju','Chiffon Butter','Chiffon Kurma','Chiffon Lite Ekstra Keju','Chiffon Lite Keju','Roti Sosis','Roti Abon','Roti Coklat','Roti Coklat Keju','Roti Coklat Pisang','Roti Vanilla','Sweet Layer 150 ml','Sweet Layer 300 ml','Sweet Layer Tiramisu'];
 const esbLabel=n=>/^Mini Satuan/i.test(n)?'Mini Ogura':/layer.*tiramisu/i.test(n)?'Sweet Layer Tiramisu':ESB_NAME[n]||(KNOWN.includes(n)?n:null);
 const CORE=['Ogura Cheese','Ogura Choco','Malmil Cheese','Malmil Choco'];
 let sheet=null,manual={},manualStop=null,sig='',busy=false;

 function hppTable(sheetItems){
  const a={},b={};const put=(t,l,p,r)=>{if(!l||!(p>0)||!(r>0))return;const s=(t[l]||={p:0,r:0});s.p+=p;s.r+=r;};
  for(const day of Object.values(window.ForecastEsbWaste?.days||{}))for(const o of Object.values(day))for(const [n,[p,r]] of Object.entries(o))put(a,esbLabel(n),p,r);
  for(const d of Object.keys(sheetItems||{}).sort().slice(-60))for(const o of Object.values(sheetItems[d]||{}))for(const [l,[p,r]] of Object.entries(o))put(b,l,p,r);
  return l=>a[l]?.p?a[l].r/a[l].p:b[l]?.p?b[l].r/b[l].p:0;
 }
 // Isian tab Rekap Harian -> {tanggal:{outlet:{label:pcs}}}
 function manualPcs(){const cols=window.ForecastDailyRecap?.COLS||[],out={};
  for(const [d,doc] of Object.entries(manual))for(const [id,v] of Object.entries(doc?.o||{})){for(const c of cols){const keys=c[3]===1?[c[0]]:[1,2,3].map(i=>c[0]+i);let s=0,has=false;for(const k of keys)if(typeof v?.[k]==='number'){s+=v[k];has=true;}if(has)((out[d]||={})[id]||={})[c[2]]=s;}}
  return out;}
 let lastHpp=null;
 function build(){
  const S=window.STOCK_DAILY,E=window.ForecastEsbWaste,LD=window.ForecastLostDaily,R=window.DAILY_RECAP_SUMMARY;
  if(!S&&!E)return;
  if(!sheet||sheet.src!==(R||window.WASTE_LOST_ITEMS)){const src=R||window.WASTE_LOST_ITEMS;sheet={src,items:{...(R?.wasteItems||window.WASTE_LOST_ITEMS||{})},waste:{...(R?.waste||{})},lost:{...(R?.lostSalesMinutes||{})}};}
  const hpp=hppTable(sheet.items);lastHpp=hpp;const man=manualPcs(),items={...sheet.items},waste={...sheet.waste},lost={...sheet.lost},t=today();
  let days=0;
  for(let d=FROM;d<t;d=shift(d,1)){
   const nd=shift(d,1),dr=S?.days?.[nd],es=E?.days?.[nd],mn=man[d];
   const drOk=dr&&Object.keys(dr).length,esOk=es&&Object.keys(es).length;
   if(!drOk&&!esOk&&!mn)continue;
   const day={};
   const put=(id,l,p)=>{if(!l||!(p>0))return;const o=(day[id]||={});o[l]=Math.max(o[l]||0,p);};
   if(drOk)for(const [id,cells] of Object.entries(dr))for(const [k,v] of Object.entries(cells))put(id,S.labels[+k],v[6]||0);
   if(esOk){const sum={};for(const [id,o] of Object.entries(es))for(const [n,[p]] of Object.entries(o)){const l=esbLabel(n);if(l){const x=(sum[id]||={});x[l]=(x[l]||0)+p;}}for(const [id,o] of Object.entries(sum))for(const [l,p] of Object.entries(o))put(id,l,p);}
   if(mn)for(const [id,o] of Object.entries(mn))for(const [l,p] of Object.entries(o))put(id,l,p);
   const it={},ws={};
   for(const [id,o] of Object.entries(day)){let nom=0;const e=(it[id]={});for(const [l,p] of Object.entries(o)){const r=Math.round(p*hpp(l));e[l]=[p,r];nom+=r;}ws[id]={core:CORE.map(l=>o[l]||0),nominal:nom};}
   items[d]=it;waste[d]=ws;days++;
  }
  // Lost: stok berjalan (src tx/live), menit setara = porsi lost / LOST_K x jam buka.
  const om=(window.ForecastSettings?.get?.()?.thresholds?.openHours||12)*60;
  for(const [d,day] of Object.entries(LD?.days||{})){if(!['tx','live'].includes(LD.src?.[d])||d<FROM)continue;const row={};
   for(const [id,cells] of Object.entries(day)){let s=0,l=0;for(const c of Object.values(cells)){s+=c[0]||0;l+=c[1]||0;}if(s+l>0)row[id]=Math.round(l/(s+l)/LOST_K*om*10)/10;}
   if(Object.keys(row).length)lost[d]=row;}
  const next=[days,Object.keys(lost).length,E?.updatedAt,LD?.updatedAt,S?.updatedAt,JSON.stringify(manual).length].join('|');
  if(next===sig&&R?.__src==='baru')return;sig=next;
  if(R){R.wasteItems=items;R.waste=waste;R.lostSalesMinutes=lost;R.__src='baru';R.updatedAt=(String(R.updatedAt||'').split('#')[0])+'#'+next;}
  if(window.WASTE_LOST_ITEMS||!R)window.WASTE_LOST_ITEMS=items;
  window.dispatchEvent(new Event('forecast-waste-source'));
 }
 function kick(){if(busy)return;busy=true;setTimeout(()=>{busy=false;try{build();}catch(e){console.warn('waste-source',e);}},50);}
 function watchManual(){const api=window.ForecastDailyRecapAPI;if(manualStop||!api?.listenRange||!api.canView())return;
  manualStop=api.listenRange(shift(today(),-MANUAL_DAYS),docs=>{manual=docs||{};kick();});}
 for(const ev of ['forecast-data-refreshed','forecast-sources-loaded','forecast-esb-waste','forecast-lost-daily','pcs-data-loaded'])window.addEventListener(ev,()=>{if(ev==='forecast-data-refreshed')sheet=null;watchManual();kick();});
 setTimeout(()=>{watchManual();kick();},0);
 return {hpp:l=>{try{return lastHpp?.(l)||0;}catch{return 0;}},LOST_K,manual:()=>manualStop?manual:null,rebuild:()=>{sheet=null;build();},stop(){manualStop?.();manualStop=null;}};
})();
