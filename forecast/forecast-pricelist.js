'use strict';
// Daftar harga & HPP per produk (owner 2026-11-30, file "HPP Produk.xlsx"): HPP pabrik, harga pabrik ke outlet,
// harga end user (polos, tanpa topping). Sumber tunggal untuk saran Transfer & Tambah produksi:
//   margin outlet = harga end user - harga ke outlet (risiko outlet: kue tidak laku = rugi harga ke outlet)
//   margin pabrik = harga ke outlet - HPP pabrik
// Outlet bisa punya harga pabrik->outlet khusus (contoh: Gajah, tabel "OUTLET GAJAH").
// Ganti lewat upload file (.xlsx/.csv) atau ubah manual di Pengaturan > Operasional; disimpan di
// preferences.products.priceList = {source, updatedAt, rows:[{name,hpp,outlet,end}], outlets:{id:[...]}}.
// Cara baca file: semua tabel berjudul kolom "Produk | HPP Pabrik | Harga Pabrik - X | Harga End User".
//  - tabel berjudul "PENYESUAIAN ..." = usulan, dilewati;
//  - "Harga Pabrik - Outlet" = semua outlet; tabel pertama jadi utama, tabel berikutnya hanya mengisi produk
//    yang belum ada (mis. Less Sugar, Roti, Sweet Layer);
//  - "Harga Pabrik - <nama outlet>" = harga khusus outlet itu (tabel pertama yang ditemukan).
window.ForecastPriceList=(()=>{
 const R=(name,hpp,outlet,end)=>({name,hpp,outlet,end});
 const DEFAULT={source:'HPP Produk.xlsx',updatedAt:'2026-11-30',
  rows:[
  R("Malmil Cheese",6013.73,8800,13000),R("Malmil Chocolate",6347.96,8500,13000),R("Ogura Cheese",13437.2,20500,37000),R("Ogura Chocolate",12539.94,19800,37000),R("Cisfon Classic Keju",17632.67,22576,33000),R("Cisfon Clasic Ekstra Keju",19316.56,23800,34000),R("Cisfon Lite Keju",8696.11,12000,17000),R("Cisfon Lite ekstra keju",10417.61,13500,19000),R("Cisfon Classic Butter",18339.85,24000,34000),R("Cisfon Classic Kurma",23174.77,35000,49000),R("Mini Satuan -Cheese",2624.8,3500,4900),R("Mini Satuan - Chocolate",2601.54,3500,4900),R("Mini Satuan - Durian",2392.74,3500,4900),R("Malmil Cheese LS",5430,8800,13000),R("Malmil Chocolate LS",5653,8500,13000),R("Roti Coklat Keju",2700,3700,6000),R("Roti Pisang Coklat",2700,3700,6000),R("Roti Vanilla",2700,3700,6000),R("Roti Abon",3338,4700,7000),R("Roti Sosis",2825,4100,6500),R("Roti Coklat",1757,2900,5500),R("Kopi Gula Aren",8000,0,14000),R("Kopi Sea Salt",8500,0,15000),R("Cimory Yogurt",3264.88,3800,4500),R("Air Mineral",1695.6,2000,4000),R("Cimory",5231.98,5400,7500),R("Golda Kopi",2910,3400,4000),R("Teh Pucuk",2500,3000,4000),R("Tiramisu 300 ML",27500,30800,40000),R("Chocolate 300 ML",14500,16200,25000),R("Chocolate 150 ML",8000,9000,14000)],
  outlets:{"gajah-raya":[R("Malmil Cheese",6013.73,8800,13000),R("Malmil Chocolate",6347.96,8500,13000),R("Ogura Cheese",13437.2,20500,37000),R("Ogura Chocolate",12539.94,19800,37000),R("Cisfon Classic Keju",17632.67,18000,33000),R("Cisfon Clasic Ekstra Keju",19316.56,19000,34000),R("Cisfon Lite Keju",8696.11,10000,17000),R("Cisfon Lite ekstra keju",10417.61,11000,19000),R("Cisfon Classic Butter",18339.85,18000,34000),R("Cisfon Classic Kurma",23174.77,31000,49000),R("Mini Satuan -Cheese",2624.8,3500,4900),R("Mini Satuan - Chocolate",2601.54,3500,4900),R("Mini Satuan - Durian",2392.74,3500,4900)]}
  ,share:{'gajah-raya':['sampangan']}};
 // Owner 2026-11-30: Sampangan memakai harga khusus Gajah. share[pemilik] = outlet lain yang ikut harga itu.
 // Nama di file -> label stok (0..20). Toleran salah ketik (Clasic), Cisfon/Chiffon, LS = Less Sugar.
 function labelOf(name){
  const n=String(name||'').toLowerCase().replace(/cisfon|chifon/g,'chiffon').replace(/clasic/g,'classic').replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
  const has=w=>n.includes(w),ls=/\bls\b|less sugar/.test(n),choco=has('choco')||has('coklat');
  if(has('mini'))return 6;
  if(has('ogura'))return choco?1:0;
  if(has('malmil'))return ls?(choco?5:4):(choco?3:2);
  if(has('chiffon')){if(has('lite'))return has('ekstra')||has('extra')?11:12;if(has('butter'))return 9;if(has('kurma'))return 10;return has('ekstra')||has('extra')?8:7;}
  if(has('roti')){if(has('sosis'))return 13;if(has('abon'))return 14;if(has('pisang'))return 17;if(has('vanil'))return 18;if(has('keju'))return 16;if(has('coklat')||has('choco'))return 15;return null;}
  if(/\bml\b/.test(n)||has('layer')){if(has('tiramisu'))return null;return has('150')?19:has('300')?20:null;}
  return null;
 }
 const ok=r=>r&&String(r.name||'').trim()&&[r.hpp,r.outlet,r.end].every(v=>Number.isFinite(Number(v))&&Number(v)>=0)&&Number(r.end)>0;
 const clean=list=>(list||[]).filter(ok).map(r=>({name:String(r.name).trim(),hpp:Number(r.hpp),outlet:Number(r.outlet),end:Number(r.end)}));
 function saved(){const p=window.ForecastSettings?.get?.()?.products?.priceList;return p&&Array.isArray(p.rows)&&p.rows.some(ok)?p:null;}
 function current(){const p=saved()||DEFAULT;return {source:p.source||'manual',updatedAt:p.updatedAt||'',rows:clean(p.rows),outlets:Object.fromEntries(Object.entries(p.outlets||{}).map(([k,v])=>[k,clean(v)]).filter(([,v])=>v.length)),share:Object.fromEntries(Object.entries(p.share||{}).map(([k,v])=>[k,(Array.isArray(v)?v:[]).filter(x=>typeof x==='string'&&x!==k)])),builtin:!saved()};}
 // Harga khusus yang berlaku untuk outlet ini: miliknya sendiri, atau ikut harga outlet lain (share).
 function overrideFor(id,cur=current()){if(!id)return null;if(cur.outlets[id])return cur.outlets[id];for(const [k,v] of Object.entries(cur.share||{}))if(v.includes(id)&&cur.outlets[k])return cur.outlets[k];return null;}
 // Rata-rata per label (Mini 3 rasa jadi satu label); harga khusus outlet menimpa baris semua-outlet.
 function byLab(outletId,cur=current()){
  const pick=new Map();for(const r of cur.rows){const l=labelOf(r.name);if(l==null)continue;if(!pick.has(l))pick.set(l,[]);pick.get(l).push(r);}
  const over=overrideFor(outletId,cur);if(over){const o=new Map();for(const r of over){const l=labelOf(r.name);if(l==null)continue;if(!o.has(l))o.set(l,[]);o.get(l).push(r);}for(const [l,v] of o)pick.set(l,v);}
  const out={};for(const [l,v] of pick){const a=k=>v.reduce((s,r)=>s+r[k],0)/v.length,hpp=a('hpp'),outlet=a('outlet'),end=a('end');out[l]={hpp,outlet,end,outletMargin:end-outlet,factoryMargin:outlet-hpp};}
  return out;
 }
 // ---- Baca file (.xlsx/.xls/.csv) ----
 let libP=null;
 function lib(){if(window.XLSX)return Promise.resolve(window.XLSX);if(!libP)libP=new Promise((res,rej)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';s.onload=()=>res(window.XLSX);s.onerror=()=>{libP=null;rej(Error('Pembaca Excel gagal dimuat. Periksa koneksi internet lalu coba lagi.'));};document.head.appendChild(s);});return libP;}
 const numCell=v=>{if(typeof v==='number')return v;const s=String(v??'').replace(/rp/i,'').replace(/\s/g,'');if(!s)return NaN;const t=/,\d{1,2}$/.test(s)?s.replace(/\./g,'').replace(',','.'):s.replace(/[.,](?=\d{3}\b)/g,'');return Number(t);};
 const txt=v=>String(v??'').trim();
 // Cari semua tabel di satu grid (array baris). outletIds: [{id,name}] untuk mencocokkan "Harga Pabrik - Gajah".
 function blocks(grid,outletIds){
  const out=[];
  for(let r=0;r<grid.length;r++){const row=grid[r]||[];for(let c=0;c<row.length;c++){
   if(!/^produk$/i.test(txt(row[c])))continue;
   const h=[1,2,3].map(k=>txt(row[c+k]).toLowerCase());if(!/hpp/.test(h[0])||!/harga pabrik/.test(h[1])||!/end ?user|harga jual/.test(h[2]))continue;
   let title='';for(let k=1;k<=3&&r-k>=0;k++){const t=txt((grid[r-k]||[])[c]);if(t){title=t;break;}}
   const who=txt(row[c+2]).replace(/^harga pabrik\s*-\s*/i,'').trim(),all=/^outlet$/i.test(who)||!who;
   const find=w=>outletIds.find(o=>o.name.toLowerCase().includes(w.toLowerCase())||w.toLowerCase().includes(o.name.toLowerCase().split(' ')[0]))?.id||null;
   const outlet=all?null:find(who),also=all?[]:outletIds.filter(o=>o.id!==outlet&&new RegExp('\\b'+o.name.toLowerCase().split(' ')[0].replace(/[^a-z0-9]/g,'')+'\\b').test(title.toLowerCase())).map(o=>o.id);
   const rows=[];let blank=0;for(let k=r+1;k<grid.length;k++){const x=grid[k]||[],name=txt(x[c]);if(/^produk$/i.test(name))break;
    if(!name){if(/average|rata/i.test(txt(x[c+3]))||/average|rata/i.test(txt(x[c+2])))break;if(++blank>12)break;continue;}blank=0;
    const y={name,hpp:numCell(x[c+1]),outlet:numCell(x[c+2]),end:numCell(x[c+3])};if(ok(y))rows.push({...y,hpp:Math.round(y.hpp*100)/100});}
   if(rows.length)out.push({title,who,all,outlet,also,rows,skip:/penyesuaian|usulan|rencana/i.test(title)});
  }}
  return out;
 }
 async function parseFile(file){
  const X=await lib(),wb=X.read(await file.arrayBuffer(),{type:'array'});
  const O=window.OUTLET_INTELLIGENCE?.outlets||{},outletIds=Object.entries(O).map(([id,o])=>({id,name:String(o.name||id)}));
  const all=[];for(const sn of wb.SheetNames)for(const b of blocks(X.utils.sheet_to_json(wb.Sheets[sn],{header:1,raw:true,defval:null}),outletIds))all.push({...b,sheet:sn});
  const use=all.filter(b=>!b.skip);if(!use.length)throw Error('Tabel harga tidak ditemukan. Butuh judul kolom: Produk, HPP Pabrik, Harga Pabrik - Outlet, Harga End User.');
  const main=use.filter(b=>b.all),rows=[],seen=new Set();
  for(const b of main)for(const r of b.rows){const l=labelOf(r.name),key=l==null?'n:'+r.name.toLowerCase():'l:'+l+':'+r.name.toLowerCase().replace(/\s/g,'');const lk=l==null?null:'L'+l;
   if(seen.has(key))continue;if(b!==main[0]&&lk&&rows.some(x=>labelOf(x.name)===l))continue;seen.add(key);rows.push(r);}
  const outlets={},share={},skippedOutlets=[];for(const b of use.filter(b=>!b.all)){if(!b.outlet){skippedOutlets.push(b.who);continue;}if(!outlets[b.outlet])outlets[b.outlet]=b.rows;for(const x of b.also){(share[b.outlet]||(share[b.outlet]=[])).includes(x)||share[b.outlet].push(x);}}
  return {rows,outlets,share,source:file.name,unmapped:rows.filter(x=>labelOf(x.name)==null).map(x=>x.name),skippedOutlets,tables:use.length,skipped:all.length-use.length};
 }
 return {DEFAULT,labelOf,current,byLab,overrideFor,parseFile,blocks};
})();
