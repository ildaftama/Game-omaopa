import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createEsbClient} from './esb-client.mjs';

export const PRODUCTS=['Ogura Cheese','Ogura Chocolate','Malmil Cheese','Malmil Chocolate','Mini Ogura - Cheese','Mini Ogura - Choco','Mini Ogura - Durian','Cisfon - Keju','Cisfon - Ekstra Keju','Cisfon - Butter','Cisfon Lite - Ekstra Keju','Cisfon Lite - Keju','Roti Sosis','Roti Abon','Roti Coklat','Roti Pisang Coklat','Roti Coklat Keju','Roti Vanilla','Malmil Cheese Less Sugar','Malmil Chocolate Less Sugar'];
export const LABELS=['Ogura Cheese','Ogura Choco','Malmil Cheese','Malmil Choco','Mini Cheese','Mini Choco','Mini Durian','Chiffon Classic Keju','Chiffon Classic Ekstra Keju','Chiffon Butter','Lite Ekstra Keju','Lite Keju','Roti Sosis','Roti Abon','Roti Coklat','Roti Pisang Coklat','Roti Coklat Keju','Roti Vanilla','Malmil Cheese Less Sugar','Malmil Choco Less Sugar'];
export const MAPPING_VERSION=5;
export function sku(name){
 let n=String(name).trim().toLowerCase().replace(/\s+/g,' ').replace(/\bcisfon\b/g,'chiffon');
 n=n.replace(/^(ogura (?:cheese|choco)) promo kartini$/,'$1').replace(/^(chiffon classic (?:keju|ekstra keju|buttermilk)) go gajah raya$/,'$1');
 // Legacy Cisfon labels and current Chiffon labels refer to the same SKU.
 n=n.replace(/^(paket hantaran - )?chiffon\s*-\s*/,(_,prefix='')=>prefix+'chiffon ')
     .replace(/\bchiffon lite\s*-\s*/,'chiffon lite ').replace(/\bextra keju\b/g,'ekstra keju');
 n=n.replace(/\bchiffon (keju|ekstra keju|butter|buttermilk)$/,'chiffon classic $1')
     .replace(/\bchiffon classic butter$/,'chiffon classic buttermilk');
 // Malmil Less Sugar (menu baru 5 outlet Jogja, 16 Nov 2026): produk TERSENDIRI (indeks 18/19),
 // tidak dicampur Malmil biasa -- forecaster merencanakannya sebagai produk lain.
 let ls=n.match(/^malmil (cheese|choco|chocolate) less sugar$/);if(ls)return ls[1]==='cheese'?18:19;
 let m=n.match(/^(?:paket oleh-oleh |paket cemal-cemil )?(ogura|malmil) (cheese|choco|chocolate)(?:\s*-\s*(?:topping|toping|polos)\b.*)?$/);
 if(m)return (m[1]==='ogura'?0:2)+(m[2]==='cheese'?0:1);
 m=n.match(/^mini satuan - (cheese|coklat|durian)$/);if(m)return 4+['cheese','coklat','durian'].indexOf(m[1]);
 m=n.match(/^(?:paket hantaran - )?chiffon (classic|lite) (ekstra keju|keju|buttermilk)$/);
 if(m){if(m[1]==='lite')return m[2]==='keju'?11:m[2]==='ekstra keju'?10:null;return m[2]==='keju'?7:m[2]==='ekstra keju'?8:9;}
 // Roti manis -- nama ESB dikonfirmasi owner (tangkapan layar menu ESB, 2026-11-05): "Roti
 // Sosis"/"Roti Abon"/"Roti Coklat" polos, dan varian bundling "Bundling Roti Manis - <Rasa>"
 // (pakai tanda hubung, harga beda/lebih murah tapi PRODUK SAMA -- "1 pcs bundling = 1 pcs
 // roti", BUKAN box multi-isi seperti Mini Ogura Filling Mix, jadi tidak pakai multiplier di
 // summarize()). Rasa baru (Pisang Coklat/Coklat Keju/Vanilla) belum live di ESB saat ditulis
 // -- pola nama ditebak konsisten dengan yang sudah ada, divalidasi otomatis lewat jaring
 // pengaman di bawah begitu live (gagal keras kalau pola ternyata beda).
 const rotiFlavors=['sosis','abon','coklat','pisang coklat','coklat keju','vanilla'];
 m=n.match(/^(?:bundling roti manis - |roti (?:manis )?)(sosis|abon|coklat|pisang coklat|coklat keju|vanilla)$/);
 if(m)return 12+rotiFlavors.indexOf(m[1]);
 return null;
}
export function summarize(rows,{date,branchName}){
 if(!Array.isArray(rows))throw Error('Format rincian ESB tidak sesuai.');
 const qty=PRODUCTS.map(()=>0),free=PRODUCTS.map(()=>0),layer=[0,0,0],bag=[0,0];let unknownCake=0,netSales=0;const unmappedMenus=new Set();
 for(const r of rows){
  if(r.salesDate!==date||r.branchName!==branchName)throw Error('Tanggal atau outlet ESB berbeda.');
  if(r.salesType!=='Sales')continue;
  if(!Number.isFinite(r.total)||!Number.isFinite(r.discountTotal))throw Error('Jumlah produk ESB tidak valid.');
  // Omzet real = jumlah SEMUA baris Sales (header, component, alacarte -- apa pun nama/SKU-nya),
  // TIDAK bergantung pemetaan sku() sama sekali. Ini sengaja terpisah dari qty di bawah: laporan
  // "Net Sales" akuntansi (profit-loss) ternyata TIDAK memasukkan kategori "Promo" sebagai
  // Penjualan, jadi pernah meleset puluhan juta/hari dari Net Sales POS asli -- sumber mentah
  // sales-menu-cogs ini sudah dipakai setiap hari untuk PCS, jadi tidak perlu panggilan API baru.
  netSales+=r.total-r.discountTotal;
  // Thermal bag (owner 2026-12-14): kemasan untuk stok berjalan saja; dihitung juga bila jadi isi paket.
  {const tb=String(r.menuName).toLowerCase().match(/thermal\s*bag\b.*?(kuning|biru)/);if(tb&&r.rowType!=='PACKAGE_HEADER'&&Number.isSafeInteger(r.qty)&&r.qty>0){bag[tb[1]==='kuning'?0:1]+=r.qty;continue;}}
  if(r.rowType==='PACKAGE_COMPONENT')continue;
  if(!['ALACARTE','PACKAGE_HEADER'].includes(r.rowType))throw Error('Jenis baris ESB belum dikenali.');
  const p=sku(r.menuName),box=String(r.menuName).trim().toLowerCase(),miniBoxes={'mini ogura filling mix':[[4,3],[5,3],[6,3]],'mini ogura filling chocolate':[[5,9]],'mini ogura filling choco & cheese':[[4,4],[5,5]]},parts=miniBoxes[box]||(p===null?null:[[p,1]]);
  // Sweet Layer (owner 2026-11-26): belum masuk 20 produk PCS, dicatat terpisah untuk stok berjalan.
  const lm=box.match(/^sweet layer\b.*?(150|300)\s*ml/);
  // Tiramisu 300 ml (owner 2026-12-14) dipisah dari Coklat 300 ml.
  if(lm&&Number.isSafeInteger(r.qty)&&r.qty>0){layer[/tiramisu/.test(box)?2:lm[1]==='150'?0:1]+=r.qty;continue;}
  if(!parts){
   // Toppings, packaging and add-ons never create an additional cake. Same net for any "roti"
   // family name (termasuk rasa baru yang belum ditambahkan) yang belum cocok pola di sku() --
   // lebih aman gagal keras (muncul di unmappedMenus) daripada diam-diam kehilangan omzet roti.
   // "PE Roti Manis" (dan sejenis "PE <produk>" lain) sengaja TIDAK memicu ini -- bukan diawali
   // "roti", sama seperti "PE Malmil" yang sudah lama diabaikan dari hitungan kue.
   if((/^(?:paket .*(?:malmil|ogura|chiffon|cisfon)|(?:malmil|ogura|chiffon|cisfon|mini ogura|mini satuan)\b)/i.test(r.menuName)&&!/^(?:cisfon|chiffon)\s*(?:-\s*|classic\s+)?kurma$/i.test(r.menuName))
     ||/^(?:paket .*roti|bundling.*roti|roti\b)/i.test(r.menuName)){unknownCake++;unmappedMenus.add(r.menuName);}
   continue;
  }
  if(!Number.isSafeInteger(r.qty)||r.qty<0)throw Error('Jumlah produk ESB tidak valid.');
  // Monetary fields classify fully complimentary lines only; never derive PCS from prices.
  for(const [index,multiplier]of parts)(r.total-r.discountTotal<=0?free:qty)[index]+=r.qty*multiplier;
 }
 if(unknownCake)throw Object.assign(Error('Ada nama menu kue baru yang perlu dipetakan.'),{unmappedMenus:[...unmappedMenus]});
 return {qty,free,mappingVersion:MAPPING_VERSION,netSales,...(layer[0]||layer[1]||layer[2]?{layer}:{}),...(bag[0]||bag[1]?{bag}:{})};
}
export function range(from,to){
 const dates=[];
 for(const s of [from,to])if(!/^\d{4}-\d{2}-\d{2}$/.test(s||'')||new Date(s+'T00:00:00Z').toISOString().slice(0,10)!==s)throw Error('Tanggal tidak valid.');
 for(let d=new Date(from+'T00:00:00Z');d<=new Date(to+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1)){dates.push(d.toISOString().slice(0,10));if(dates.length>62)throw Error('Maksimal 62 hari sekali tarik.');}
 if(!dates.length)throw Error('Rentang tanggal terbalik.');return dates;
}
// Dipakai zeroSalesDay (verifikasi hari kosong) DAN pcs-net-sales.mjs (omzet real ground-truth
// langsung dari ledger ESB, tidak bergantung pemetaan SKU sama sekali). {valid:false} berarti
// laporan tidak lengkap/tidak bisa dipercaya untuk hari itu -- BUKAN "nol".
export function dailySalesLedger(report,day){
 if(!Array.isArray(report?.sales)||!report.sales.length)return {valid:false,total:null};
 let total=0;
 for(const row of report.sales){
  if(row.hasViewAccess!==true||!Array.isArray(row.details)||row.details.length!==1)return {valid:false,total:null};
  const periods=row.details[0]?.periods;
  if(!Array.isArray(periods))return {valid:false,total:null};
  const values=periods.filter(p=>p.key===day);
  if(values.length!==1||!Number.isFinite(values[0].value)||values[0].value<0)return {valid:false,total:null};
  // The ledger also lists stock-transfer postings as revenue. These are not real customer sales.
  if(String(row.description||'').trim().toLowerCase()!=='penjualan - transfer')total+=values[0].value;
 }
 return {valid:true,total};
}
export function zeroSalesDay(report,day){const r=dailySalesLedger(report,day);return r.valid&&r.total===0;}
export async function collectJobs(jobs,client){
 const results=[],ledgers=new Map();let cursor=0;
 async function verifiedZero(job){
  const key=job.id+'|'+job.date.slice(0,7);
  if(!ledgers.has(key))ledgers.set(key,client.report('profit-loss/daily-in-month',{year:job.date.slice(0,4),month:String(Number(job.date.slice(5,7))),branchIDs:String(job.branchID),flagShowZeroValue:'true'}));
  return zeroSalesDay(await ledgers.get(key),job.date.slice(-2));
 }
 async function worker(){while(cursor<jobs.length){const job=jobs[cursor++];try{
  const report=await client.pages('sales-menu-cogs',{branchID:String(job.branchID),salesDate:job.date,salesMenuCogsType:'Standard',showMenuPackage:'0'});
  if(!report.complete)throw Error('Laporan belum lengkap.');
  if(!report.rows.length){
   if(report.count!==0||!await verifiedZero(job))throw Error('Laporan kosong belum terkonfirmasi.');
   results.push({date:job.date,id:job.id,qty:PRODUCTS.map(()=>0),free:PRODUCTS.map(()=>0),mappingVersion:MAPPING_VERSION,netSales:0,netVersion:2,complete:true,verifiedZero:'empty-menu-and-zero-sales-ledger'});
  }else results.push({date:job.date,id:job.id,...summarize(report.rows,job),complete:true});
  // Net Sales ESB yang dilihat owner (owner 2026-11-25) = total laporan ringkasan pembayaran per
  // outlet-hari. Terukur sama persis dengan sales-menu-cogs showMenuPackage=1 (25 Nov s.d. 17.39:
  // Rp41.492.800, 28/28 outlet); netSales dari summarize() (showMenuPackage=0) tidak memuat
  // penjualan paket (~20% lebih rendah). netVersion 2 = angka yang benar; gagal -> tanpa netVersion.
  // Dicoba sampai 4x dengan jeda (backfill 1-24 Nov pertama: ~13% gagal acak karena sesi ESB
  // tertendang tarikan lain / dibatasi sesaat).
  const last=results.at(-1);
  if(job.branchCode&&last?.complete)for(let attempt=0;attempt<4;attempt++){try{const pay=await client.report('sales-payment-summary',{salesDate:job.date,branchCode:String(job.branchCode)});
   if(Array.isArray(pay)){let n=0;for(const x of pay)for(const p of x?.payments||[])if(Number.isFinite(p?.paymentAmount))n+=p.paymentAmount;last.netSales=n;last.netVersion=2;break;}}catch{}
   await (client.pause||(ms=>new Promise(r=>setTimeout(r,ms))))(1000*(attempt+1));}
 }catch(error){results.push({date:job.date,id:job.id,complete:false,reason:/menu kue baru/.test(error.message)?'unmapped-menu':/kosong/.test(error.message)?'empty-unverified':String(error.message).match(/HTTP \d{3}/)?.[0]||'unavailable',...(error.unmappedMenus?{unmappedMenus:error.unmappedMenus}:{})});}
 if(results.length%28===0)console.log('Laporan outlet diperiksa: '+results.length+'/'+jobs.length);
 if(results.at(-1)?.unmappedMenus?.length)console.log('::warning::MENU_BELUM_DIPETAKAN '+job.date+' '+job.id+' '+JSON.stringify(results.at(-1).unmappedMenus));
 }}
 await Promise.all([worker(),worker()]);return results;
}
export async function collect(branches,dates,client){return collectJobs(dates.flatMap(date=>branches.map(b=>({...b,date}))),client);}
export function mergeSales(previous,results){
 const map=new Map((previous?.days||[]).map(r=>[r.date+'|'+r.id,r]));
 for(const r of results)if(r.complete){const key=r.date+'|'+r.id,old=map.get(key);if(!old||(r.mappingVersion||1)>=(old.mappingVersion||1)){
  // Net Sales ESB asli (netVersion 2) yang sudah tersimpan tidak boleh tertimpa tarikan yang gagal mengambilnya.
  map.set(key,r.netVersion!==2&&old?.netVersion===2&&Number.isFinite(old.netSales)?{...r,netSales:old.netSales,netVersion:2}:r);}}
 const failed=[...new Map([...(previous?.failed||[]),...results.filter(r=>!r.complete)].filter(r=>!map.has(r.date+'|'+r.id)).map(r=>[r.date+'|'+r.id,{date:r.date,id:r.id,...(r.reason?{reason:r.reason}:{}),...(r.unmappedMenus?.length?{unmappedMenus:r.unmappedMenus}:{})}])).values()];
 return {schemaVersion:1,products:PRODUCTS,labels:LABELS,outletIds:[...new Set([...(previous?.outletIds||[]),...results.map(r=>r.id)])].sort(),updatedAt:new Date().toISOString(),days:[...map.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id)),failed,...(previous?.history?{history:previous.history}:{}),...keepIntraday(previous,map)};
}
// Omzet hari berjalan (owner 2026-11-12): ditarik tiap jam 18-20 WIB sebagai data SEMENTARA,
// disimpan TERPISAH dari `days` (yang hanya berisi hari tuntas, complete:true) supaya tidak
// pernah dikira hari penuh. `intraday` = tarikan terakhir; `intradayLog` = catatan tiap tarikan
// (omzet bersih per outlet s.d. jam itu, 60 hari) untuk mempelajari pola "jam X biasanya sudah
// Y% dari omzet sehari". intraday dibuang begitu hari itu sudah final di `days`.
export function keepIntraday(previous,map){
 const out={};const it=previous?.intraday;
 if(it&&![...map.keys()].some(k=>k.startsWith(it.date+'|')))out.intraday=it;
 if(Array.isArray(previous?.intradayLog))out.intradayLog=previous.intradayLog;
 return out;
}
export function mergeIntraday(previous,results,date,asOf){
 const rows=results.filter(r=>r.complete).map(r=>({id:r.id,qty:r.qty,netSales:r.netSales,...(r.netVersion?{netVersion:r.netVersion}:{})}));
 const log=[...(previous?.intradayLog||[]),{date,asOf,net:Object.fromEntries(rows.map(r=>[r.id,r.netSales]))}];
 const floor=new Date(Date.parse(date+'T00:00:00Z')-60*86400000).toISOString().slice(0,10);
 return {...previous,intraday:{date,asOf,rows,expected:results.length},intradayLog:log.filter(x=>x.date>=floor)};
}
async function main(){
 const config=JSON.parse(fs.readFileSync('integration/pcs-branches.json','utf8'));
 const yesterday=new Date(Date.now()-86400000),fmt=d=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
 const to=process.env.DATE_TO||fmt(yesterday),from=process.env.DATE_FROM||fmt(new Date(yesterday.getTime()-6*86400000));
 // Default: cuma tanggal yang sudah pasti selesai (kemarin atau lebih lama). ALLOW_TODAY
 // dipakai HANYA oleh job yang sengaja menarik hari berjalan setelah outlet tutup (mis.
 // otomasi 21:02 WIB, setelah jam tutup 21:00) -- caller itu yang menanggung risiko transaksi
 // menit-menit terakhir terlewat; caller lain (manual/backfill) tetap seketat sebelumnya.
 const today=fmt(new Date());
 if(process.env.INTRADAY==='1'){
  // Tarikan SEMENTARA hari berjalan -- tidak masuk `days`, tidak menandai hari selesai.
  const client=createEsbClient({username:process.env.ESB_USERNAME,password:process.env.ESB_PASSWORD});let results;
  try{results=await collect(config.branches,[today],client);}finally{client.close();}
  const path='forecast/pcs-sales.json',previous=fs.existsSync(path)?JSON.parse(fs.readFileSync(path,'utf8')):null;
  fs.writeFileSync(path,JSON.stringify(mergeIntraday(previous,results,today,new Date().toISOString())));
  console.log('Omzet sementara hari ini terbaca: '+results.filter(r=>r.complete).length+'/'+results.length+' outlet.');
  return;
 }
 if(to>(process.env.ALLOW_TODAY==='1'?today:fmt(yesterday)))throw Error('Hanya tanggal yang sudah selesai boleh ditarik.');
 const client=createEsbClient({username:process.env.ESB_USERNAME,password:process.env.ESB_PASSWORD});let results;
 try{results=await collect(config.branches,range(from,to),client);}finally{client.close();}
 const path='forecast/pcs-sales.json',previous=fs.existsSync(path)?JSON.parse(fs.readFileSync(path,'utf8')):null;
 const merged=mergeSales(previous,results);fs.writeFileSync(path,JSON.stringify(merged));
 console.log('PCS terbaca: '+results.filter(r=>r.complete).length+'/'+results.length+'. Data lama yang gagal dibaca dipertahankan.');
 if(results.some(r=>!r.complete))process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('Rekap PCS belum berhasil. Isi laporan dan akses tidak dicetak.');process.exitCode=1;});
