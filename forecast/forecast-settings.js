'use strict';
// Halaman Pengaturan: sumber data (semua sheet + cuaca), ambang batas, kartu dashboard, dan pintu
// masuk "Data pendukung". Disimpan di dokumen Firestore settings/forecastSources yang SAMA
// dengan link sumber lama (rules: baca publik, tulis Admin Utama/Master) -- isinya hanya link
// sheet & preferensi tampilan, tidak ada rahasia. Sinkronisasi GitHub Actions membaca dokumen
// ini lewat integration/pcs-source.mjs, jadi ganti link di sini berlaku tanpa ubah kode.
window.ForecastSettings=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const DEFAULTS={
  thresholds:{waste:3.5,lostSales:4.5,openHours:12,omzetHighlight:15,wasteLostHighlight:20,trendWindow:3},
  weather:{model:'best_match',rainLabelProb:45,highRiskProb:60},
  display:{trend:true,wasteLost:true,accuracy:true,weather:true,events:true,operations:true,optimistic:true},
  products:JSON.parse(JSON.stringify(window.ForecastProducts?.DEFAULTS||{core:[],extra:[]})),
 };
 const SOURCE_INFO={
  orders:{use:'Memisahkan pesanan dari omzet murni dan mengisi otomatis kolom pesanan di Forecast.',sync:'Otomatis tiap jam',fields:[['tab','Nama tab','text'],['startRow','Mulai baris','number']]},
  forecast:{use:'Waste (tab waste, kolom Nominal) dan lost sales (kolom Lost sales di tab rekap bulanan).',sync:'Otomatis tiap jam',fields:[['wasteTab','Nama tab waste','text'],['lostTabPrefix','Awalan tab rekap bulanan','text']],defaults:{wasteTab:'WASTE',lostTabPrefix:'Rekap Forecast'}},
  ledger:{use:'Omzet laporan keuangan (LK) sebagai pembanding omzet ESB.',sync:'Diperbarui manual'},
  performance:{use:'Performa outlet, laba produk, dan waste/lost sales bulanan.',sync:'Diperbarui manual'},
  swot:{use:'Profil, SWOT, dan prioritas tindakan tiap outlet.',sync:'Diperbarui manual'},
  revenue2025:{use:'Omzet bulanan 2025 untuk perbandingan tahunan.',sync:'Diperbarui manual',fields:[['tab','Nama tab','text']]},
  ledger2025:{use:'LK harian 2025 untuk perbandingan tahunan.',sync:'Diperbarui manual'},
  events:{use:'Daftar event (wisuda, libur, penutupan jalan, promo) untuk tab Kalender Event. Tab "Data Kalender" dan "Kalender Event" dibaca bersamaan; kolom tanggal "Jumat, 3 Oktober 2025" + kolom event.',sync:'Langsung saat dibuka',fields:[['tab','Tab utama','text'],['tab2','Tab tambahan','text']],defaults:{tab:'Data Kalender',tab2:'Kalender Event'}},
 };
 const WEATHER_MODELS=[['best_match','Otomatis (model terbaik untuk lokasi)'],['ecmwf_ifs025','ECMWF (Eropa)'],['gfs_seamless','GFS (NOAA, Amerika)'],['icon_seamless','ICON (DWD, Jerman)'],['jma_seamless','JMA (Jepang)']];
 const THRESHOLD_FIELDS=[
  ['waste','Batas waste','%',0.5,20,0.1,'Outlet di atas angka ini masuk peringatan waste.'],
  ['lostSales','Batas lost sales','%',0.5,30,0.1,'Persen jam buka yang habis stok.'],
  ['openHours','Jam buka per hari','jam',6,24,1,'Dipakai mengubah menit habis stok menjadi persen.'],
  ['omzetHighlight','Sorotan omzet naik/turun','%',5,100,1,'Perubahan omzet minimal agar outlet disorot.'],
  ['wasteLostHighlight','Sorotan waste/lost sales naik','%',5,300,1,'Kenaikan minimal agar outlet disorot.'],
  ['trendWindow','Jendela tren','hari',2,7,1,'Tren membandingkan N hari terakhir dengan N hari sebelumnya.'],
 ];
 const WEATHER_FIELDS=[
  ['rainLabelProb','Label "Hujan" mulai dari peluang','%',20,90,1],
  ['highRiskProb','Tanda hujan tinggi di peta mulai dari','%',30,100,1],
 ];
 const DISPLAY_FIELDS=[['trend','Kondisi outlet (tren 3 hari)'],['wasteLost','Waste & lost sales'],['accuracy','Akurasi prediksi bulan ini'],['weather','Cuaca hari ini & besok'],['operations','Ringkasan operasional & akurasi tim']];
 const SUPPORT_VIEWS=[['blind','Uji akurasi PCS'],['projection','Proyeksi bulanan'],['pcs','Penjualan PCS'],['orders','Pesanan'],['reference','Tren omzet & evaluasi'],['products','Produk & laba'],['events','Kegiatan & omzet'],['summary','Profil outlet'],['swot','SWOT'],['area','Sekitar outlet'],['access','Akses tim']];
 const merge=(base,over)=>Object.fromEntries(Object.entries(base).map(([k,v])=>[k,{...v,...(over?.[k]||{})}]));
 function get(){return merge(DEFAULTS,window.DATA_SOURCES?.preferences);}
 // Revisi owner 2026-11-10: yang dikunci khusus Master hanya "Data pendukung". Sumber data,
 // ambang batas, tampilan & produk boleh diubah semua akun Forecast (rules settings/forecastSources
 // ikut dilonggarkan ke forecastPlanner()).
 // Owner 2026-11-24: Factory Manager & SPV Logistik setara Master untuk pengaturan; Forecaster dan
 // Data Analis akun baru hanya melihat. Kelola akun khusus Master.
 const isMaster=()=>!!window.ForecastRolePolicy?.fullSettings?.(window.ForecastAuth?.role);
 // Data pendukung boleh DIBUKA pelihat penuh (Tamu umum), tanpa tautan sheet & tanpa Eksperimen.
 const canSupport=()=>isMaster()||!!window.ForecastRolePolicy?.auditView?.(window.ForecastAuth?.role);
 const canEdit=()=>!!window.ForecastRolePolicy?.settingsEditor?.(window.ForecastAuth?.role);
 const isAccountAdmin=()=>!!window.ForecastRolePolicy?.accountAdmin?.(window.ForecastAuth?.role);
 const isLogViewer=()=>!!window.ForecastRolePolicy?.logViewer?.(window.ForecastAuth?.role);
 let section='thresholds',status='',prod=null;
 const P=()=>window.ForecastProducts;
 // Tab Produk (desain ulang 2026-11-10): produk dikelompokkan per kategori seperti urutan di
 // rincian kirim; tambah lewat form khusus; hapus = ditandai dulu (bisa dibatalkan) sampai
 // disimpan; ada penanda "belum disimpan". Draft disimpan di memori selama tab dibuka.
 let prodBase='',newCat=3;
 function prodDraft(){if(!prod){const c=P().core(),x=P().extra();const sp=get().products||{};prod={categories:[...P().CATS],core:c.map((r,p)=>({label:r.label,ship:r.ship,color:P().hex(sp.core?.[p]?.color)||'',hpp:String(P().hpp()[p])})),extra:x.map(r=>({name:r.name,cat:r.cat,aliases:[...r.aliases],orig:r.name,removed:false,color:P().hex((sp.extra||[]).find(e=>String(e?.name||'').trim()===r.name)?.color)||''})),routes:{...(sp.routes||{})},batch:{...(window.ForecastProduction?.sizes?.()||{})},areas:(window.ForecastProduction?.areas?.()||[]).map(a=>({name:a.name,time:a.time||'',round:a.round||'up',routes:[...(a.routes||[])]})),areaThr:String(window.ForecastProduction?.areaThreshold?.()??0.8),addprod:apDraft(),transfer:tfDraft(),priceList:plDraft()};prodBase=JSON.stringify(prod);}return prod;}
 const prodDirty=()=>!!prod&&JSON.stringify(prod)!==prodBase;
 // Rekan tim menyimpan pengaturan saat halaman ini terbuka (owner 2026-11-24): pakai versi
 // terbaru, kecuali ada perubahan produk yang belum disimpan di sini -- itu tidak ditimpa,
 // cukup diberi peringatan. Form tidak digambar ulang saat sedang mengetik.
 window.addEventListener('forecast-sources-loaded',e=>{
  if(!e.detail?.remote)return;
  if(prodDirty())status='Rekan tim baru saja menyimpan pengaturan. Perubahan produk Anda di sini belum disimpan; kalau disimpan, versi rekan akan tertimpa.';
  else{prod=null;status='Pengaturan terbaru dari tim sudah dimuat.';}
  const a=document.activeElement,f=document.getElementById('forecast-settings-form');
  if(!(a&&f&&f.contains(a)&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)))rerender();
 });
 function syncProd(form){if(!prod||!form)return;
  form.querySelectorAll('[data-prod-cat-name]').forEach(el=>{prod.categories[+el.dataset.prodCatName]=el.value;});
  form.querySelectorAll('[data-prod-core-label]').forEach(el=>{prod.core[+el.dataset.prodCoreLabel].label=el.value;});
  form.querySelectorAll('[data-prod-core-ship]').forEach(el=>{prod.core[+el.dataset.prodCoreShip].ship=el.checked;});
  form.querySelectorAll('[data-prod-x-name]').forEach(el=>{prod.extra[+el.dataset.prodXName].name=el.value;});
  form.querySelectorAll('[data-prod-x-cat]').forEach(el=>{prod.extra[+el.dataset.prodXCat].cat=Number(el.value);});
  form.querySelectorAll('[data-prod-hpp]').forEach(el=>{prod.core[+el.dataset.prodHpp].hpp=el.value;});
  form.querySelectorAll('[data-area-name]').forEach(el=>{prod.areas[+el.dataset.areaName].name=el.value;});
  form.querySelectorAll('[data-area-time]').forEach(el=>{prod.areas[+el.dataset.areaTime].time=el.value;});
  form.querySelectorAll('[data-area-round]').forEach(el=>{prod.areas[+el.dataset.areaRound].round=el.value;});
  form.querySelectorAll('[data-area-route]').forEach(el=>{if(!el.checked)return;});
  if(form.querySelector('[data-area-route]')){prod.areas.forEach(a=>{a.routes=[];});form.querySelectorAll('[data-area-route]:checked').forEach(el=>{const [i,rt]=el.value.split('|');prod.areas[+i]?.routes.push(rt);});}
  const thr=form.querySelector('#fs-area-thr');if(thr)prod.areaThr=thr.value;
  if(prod.addprod){form.querySelectorAll('[data-ap-cost]').forEach(el=>{const r=prod.addprod.routes[el.dataset.apCost];if(r)r.cost=el.value;});form.querySelectorAll('[data-ap-hours]').forEach(el=>{const r=prod.addprod.routes[el.dataset.apHours];if(r)r.hours=el.value;});form.querySelectorAll('[data-ap]').forEach(el=>{prod.addprod[el.dataset.ap]=el.value;});}
  if(prod.priceList&&form.querySelector('[data-pl-share]')){const sh={};form.querySelectorAll('[data-pl-share]').forEach(el=>{const [o,x]=el.dataset.plShare.split('|');if(!sh[o])sh[o]=[];if(el.checked)sh[o].push(x);});if(JSON.stringify(sh)!==JSON.stringify(prod.priceList.share||{}))prod.priceList.edited=true;prod.priceList.share=sh;}
  if(prod.priceList)form.querySelectorAll('[data-pl]').forEach(el=>{const [k,i,f]=el.dataset.pl.split('|'),list=k==='main'?prod.priceList.rows:prod.priceList.outlets?.[k.slice(2)];if(list?.[+i]&&list[+i][f]!==el.value){list[+i][f]=el.value;prod.priceList.edited=true;}});
  if(prod.transfer){form.querySelectorAll('[data-tf]').forEach(el=>{prod.transfer[el.dataset.tf]=el.value;});form.querySelectorAll('[data-tf-margin]').forEach(el=>{prod.transfer.margins[el.dataset.tfMargin]=el.value;});form.querySelectorAll('[data-tf-plain]').forEach(el=>{if(prod.transfer.plain)prod.transfer.plain[el.dataset.tfPlain]=el.value;});for(const [attr,key] of [['tfBase','base'],['tfFree','freeKm'],['tfKm','perKm']])form.querySelectorAll(`[data-${attr.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())}]`).forEach(el=>{const a=prod.transfer.areas[el.dataset[attr]];if(a)a[key]=el.value;});}
  form.querySelectorAll('[data-prod-batch]').forEach(el=>{prod.batch[el.dataset.prodBatch]=Number(el.value);});
  form.querySelectorAll('[data-color-core]').forEach(el=>{prod.core[+el.dataset.colorCore].color=el.value.toLowerCase();});
  form.querySelectorAll('[data-color-x]').forEach(el=>{prod.extra[+el.dataset.colorX].color=el.value.toLowerCase();});
  form.querySelectorAll('[data-color-route]').forEach(el=>{prod.routes[el.dataset.colorRoute]=el.value.toLowerCase();});}
 // Kartu "Warna rincian kirim" (owner 2026-11-12): tim packing menghafal warna baris produk &
 // header rute, jadi tim sendiri yang mengatur warnanya di sini. Putih = tanpa warna.
 function colorsCard(dis){
  const d=prodDraft(),core=P().core(),routes=window.ForecastShipping?.groups||[];
  const inp=(attr,val,label)=>`<input type="color" ${attr} value="${esc(val||'#ffffff')}" aria-label="Warna ${esc(label)}" ${dis}>`;
  const row=(label,attr,val)=>`<label class="fsc-row" style="--row:${esc(val||'#ffffff')}"><span>${esc(label)}</span>${inp(attr,val,label)}</label>`;
  const coreRows=P().CORE_ORDER.filter(p=>d.core[p].ship).map(p=>row(d.core[p].label||core[p].label,`data-color-core="${p}"`,d.core[p].color||core[p].bg));
  const xRows=d.extra.map((x,i)=>[x,i]).filter(([x])=>!x.removed&&String(x.name||'').trim()).map(([x,i])=>row(x.name,`data-color-x="${i}"`,x.color||P().defaultExtraBg(x.name)));
  const rRows=routes.map(g=>row(g.name,`data-color-route="${esc(g.name)}"`,d.routes[g.name]||P().routeBg(g.name)));
  return `<article class="workspace-card fsc"><div class="fsp-head"><div><h3 class="fs-h3">Warna rincian kirim <small>tabel & gambar WA</small></h3><p class="fs-use">Warna latar baris produk dan header rute di <b>Rincian kirim</b>, sama di tabel dan gambar yang diunduh. Klik kotak warna untuk mengganti. Putih = tanpa warna.</p></div>${dis?'':'<button type="button" class="button quiet" data-color-reset>Kembalikan warna bawaan</button>'}</div>
   <div class="fsc-group"><div class="fsp-ghead">Header rute</div><div class="fsc-grid">${rRows.join('')}</div></div>
   <div class="fsc-group"><div class="fsp-ghead">Baris produk</div><div class="fsc-grid">${[...coreRows,...xRows].join('')}</div></div></article>`;
 }
 // Saran tambah produksi siang (owner 2026-11-30): ongkir & waktu tempuh per rute, siklus, kapasitas.
 function apDraft(){const A=window.ForecastAddProd,c=A?.cfg?.();if(!c)return null;return {cycle:String(c.cycle),cap:String(c.cap),ovenFree:String(c.ovenFree),minProb:String(c.minProb),factoryMargin:String(c.factoryMargin),maxLeft:String(c.maxLeft),rainMax:String(c.rainMax),routes:Object.fromEntries(Object.values(c.routes).map(r=>[r.name,{cost:String(r.cost),hours:String(r.hours)}]))};}
 function tfDraft(){const c=window.ForecastStock?.tfCfg?.();if(!c)return null;return {plain:Object.fromEntries(Object.entries(c.plain).filter(([l])=>+l<=12).map(([l,v])=>[l,String(Math.round(v))])),margins:Object.fromEntries(Object.entries(c.margins).map(([k,v])=>[k,String(Math.round(v*100))])),minProb:String(c.minProb),areas:Object.fromEntries(Object.entries(c.areas).map(([k,a])=>[k,{base:String(a.base),freeKm:String(a.freeKm),perKm:String(a.perKm)}]))};}
 const PLAIN_LABEL={0:"Ogura Cheese",1:"Ogura Choco",2:"Malmil Cheese",3:"Malmil Choco",4:"Malmil Cheese Less Sugar",5:"Malmil Choco Less Sugar",6:"Mini Ogura (per pcs)",7:"Chiffon Keju",8:"Chiffon Ekstra Keju",9:"Chiffon Butter",10:"Chiffon Kurma",11:"Chiffon Lite Ekstra Keju",12:"Chiffon Lite Keju"};
 // Daftar harga & HPP produk (owner 2026-11-30): upload file atau ubah manual.
 const plStr=r=>({name:r.name,hpp:String(r.hpp),outlet:String(r.outlet),end:String(r.end)});
 function plDraft(){const P=window.ForecastPriceList;if(!P)return null;const c=P.current();return {source:c.builtin?(P.DEFAULT.source+' (bawaan)'):c.source,updatedAt:c.updatedAt,rows:c.rows.map(plStr),outlets:Object.fromEntries(Object.entries(c.outlets).map(([k,v])=>[k,v.map(plStr)])),share:JSON.parse(JSON.stringify(c.share||{})),pick:[...(c.pick||[])]};}
 let plParsed=null; // tabel dari file yang baru di-upload (hanya selama halaman ini terbuka)
 function plApply(d,pick){const P=window.ForecastPriceList,a=P.assemble(plParsed.list,pick),old=d.priceList?.share||{},share={};for(const k of Object.keys(a.outlets))share[k]=[...new Set([...(old[k]||[]),...(a.share?.[k]||[])])];
  d.priceList={source:plParsed.source,updatedAt:new Date().toISOString().slice(0,10),rows:a.rows.map(plStr),outlets:Object.fromEntries(Object.entries(a.outlets).map(([k,v])=>[k,v.map(plStr)])),share,pick:[...pick]};return a;}
 function plTable(key,rows,dis){
  const pct=(a,b)=>b>0?Math.round(a/b*100)+'%':'—',inp=(i,f,v,w)=>`<input type="${f==='name'?'text':'number'}" ${f==='name'?'maxlength="60"':'min="0" step="1"'} data-pl="${key}|${i}|${f}" value="${esc(v)}" style="width:${w}" ${dis}>`;
  return `<div class="fso-table fpl"><div class="fso-row fso-head"><span>Produk</span><span>HPP pabrik</span><span>Harga pabrik → outlet</span><span>Harga end user (polos)</span><span>Margin pabrik</span><span>Margin outlet</span>${dis?'':'<span></span>'}</div>${rows.map((r,i)=>{const h=+r.hpp,o=+r.outlet,e=+r.end,lab=window.ForecastPriceList?.labelOf?.(r.name);return `<div class="fso-row"><span>${inp(i,'name',r.name,'100%')}${lab==null?'<small class="fpl-x">tidak dipakai saran</small>':''}</span><span>${inp(i,'hpp',r.hpp,'96px')}</span><span>${inp(i,'outlet',r.outlet,'96px')}</span><span>${inp(i,'end',r.end,'96px')}</span><small>${pct(o-h,o)}</small><small>${pct(e-o,e)}</small>${dis?'':`<button type="button" class="fsp-icon" data-pl-del="${key}|${i}" title="Hapus baris">✕</button>`}</div>`;}).join('')}</div>${dis?'':`<button type="button" class="fsp-link" data-pl-add="${key}">+ Tambah baris</button>`}`;
 }
 function uploadPriceList(input){
  const f=input.files?.[0];if(!f)return;const form=input.closest('form');syncProd(form);status=`Membaca ${f.name}…`;rerender();
  window.ForecastPriceList.parseFile(f,prodDraft().priceList?.pick).then(r=>{const d=prodDraft();plParsed={list:r.list,source:r.source};plApply(d,r.pick);
   const no=r.unmapped.length?` ${r.unmapped.length} produk tidak dipakai saran (${r.unmapped.slice(0,4).join(', ')}${r.unmapped.length>4?', …':''}).`:'',so=r.skippedOutlets.length?` Harga khusus untuk ${r.skippedOutlets.join(', ')} tidak cocok dengan nama outlet mana pun.`:'';
   status=`${f.name} terbaca: ${r.list.length} tabel ditemukan, ${r.pick.length} dipakai (${r.rows.length} produk${Object.keys(r.outlets).length?` + harga khusus ${Object.keys(r.outlets).length} outlet`:''}).${no}${so} Periksa pilihan tabel & angkanya, lalu tekan Simpan untuk tim.`;rerender();})
   .catch(err=>{status=err.message||'File belum terbaca.';rerender();});
 }
 function plCard(dis){
  const d=prodDraft().priceList;if(!d)return '';const name=id=>window.OUTLET_INTELLIGENCE?.outlets?.[id]?.name||id;
  return `<article class="workspace-card fso-card"><div class="fsp-head"><div><h3 class="fs-h3">Daftar harga & HPP produk <small>sumber: ${esc(d.source||'manual')}${d.updatedAt?` · ${esc(d.updatedAt)}`:''}</small></h3><p class="fs-use">Patokan saran <b>Transfer</b> dan <b>Tambah produksi</b>. Margin outlet = harga end user (polos, tanpa topping) − harga pabrik ke outlet; margin pabrik = harga ke outlet − HPP pabrik. Saat disimpan, <b>HPP outlet di tab Produk</b> ikut disamakan dengan kolom "Harga pabrik → outlet".</p></div>${dis?'':`<label class="button quiet fpl-up">Upload file (.xlsx / .csv)<input type="file" id="fs-pl-file" accept=".xlsx,.xls,.csv" hidden></label>`}</div>
   <p class="fs-use fso-note">File: tabel berjudul kolom <b>Produk | HPP Pabrik | Harga Pabrik - Outlet | Harga End User</b>. Tabel berjudul "Penyesuaian" dilewati. Tabel "Harga Pabrik - &lt;nama outlet&gt;" dibaca sebagai harga khusus outlet itu.</p>
   ${plParsed?`<div class="fpl-pick"><div class="fso-sub">Tabel di file — centang yang dipakai</div>${plParsed.list.map(b=>`<label><input type="checkbox" data-pl-pick="${esc(b.ref)}" ${(d.pick||[]).includes(b.ref)?'checked':''} ${dis}><b>${esc(b.ref)}</b><span>${esc(b.title||'(tanpa judul)')} · ${b.all?'semua outlet':'khusus '+esc(name(b.outlet||b.who))+(b.also?.length?' + '+b.also.map(name).map(esc).join(', '):'')} · ${b.rows.length} baris${b.adjust?' · penyesuaian':''}</span></label>`).join('')}<small>Tabel semua-outlet pertama yang dicentang jadi harga utama; tabel berikutnya hanya mengisi produk yang belum ada. Pilihan ini diingat untuk upload berikutnya.</small></div>`:''}
   <div class="fso-sub">Semua outlet</div>${plTable('main',d.rows,dis)}
   ${Object.entries(d.outlets||{}).map(([id,rows])=>`<div class="fso-sub">Harga khusus outlet ${esc(name(id))} <small>menimpa baris semua outlet</small></div>${plTable('o:'+id,rows,dis)}<div class="fpl-share"><span>Juga dipakai untuk outlet:</span>${Object.keys(window.OUTLET_INTELLIGENCE?.outlets||{}).filter(x=>x!==id&&!d.outlets[x]).sort((a,b)=>name(a).localeCompare(name(b))).map(x=>`<label><input type="checkbox" data-pl-share="${esc(id)}|${esc(x)}" ${(d.share?.[id]||[]).includes(x)?'checked':''} ${dis}>${esc(name(x))}</label>`).join('')}</div>`).join('')}</article>`;
 }
 const MARGIN_LABEL={ogura:'Ogura',malmil:'Malmil',mini:'Mini Ogura',chiffon:'Chiffon Classic',lite:'Chiffon Lite',roti:'Roti',layer:'Sweet Layer'};
 // Tab Operasional (owner 2026-11-30): semua angka untuk saran Tambah produksi & Rekomendasi transfer di
 // satu tempat -- produksi, kirim dari pabrik, ongkir transfer antar-outlet, dan ambang saran.
 // Backup performa (owner 2026-11-30): periode yang dikeluarkan Master dari Performa Forecaster. Data rencana tidak
 // pernah dihapus; di sini bisa dilihat kembali atau dipulihkan.
 function perfBackupBody(){
  const list=window.ForecastForecasterPerf?.excl?.()||[],recs=window.ForecastPlanCloud?.allRecords||window.ForecastPlanCloud?.records||[],dd=s=>new Date(s+'T12:00:00Z').toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'});
  const rows=list.map((x,i)=>{const n=recs.filter(r=>!r.deleted&&r.outlet!=='pabrik'&&r.date>=x.from&&r.date<=x.to).length;return `<div class="fso-row"><b>${dd(x.from)} – ${dd(x.to)}</b><span>${esc(x.note||'—')}</span><span>${n} rencana outlet</span><span>oleh ${esc(x.by||'-')}</span><span class="fpb-acts"><button type="button" class="button quiet" data-pb-view="${i}">Lihat</button><button type="button" class="button quiet" data-pb-restore="${i}">Pulihkan</button></span></div>`;}).join('');
  return `<article class="workspace-card"><h3 class="fs-h3">Backup performa forecaster</h3><p class="fs-use">Periode yang dikeluarkan dari <b>Performa Forecaster</b> (mis. masa trial). Rencana, penjualan, dan catatan aslinya tidak dihapus. <b>Lihat</b> membuka Performa Forecaster khusus periode itu; <b>Pulihkan</b> mengembalikannya ke perhitungan performa. Untuk mengeluarkan periode baru, buka Performa Forecaster › "Hapus periode dari performa…".</p>
   ${list.length?`<div class="fso-table"><div class="fso-row fso-head"><span>Periode</span><span>Catatan</span><span>Data</span><span>Dikeluarkan</span><span></span></div>${rows}</div>`:'<p class="fs-use">Belum ada periode yang dikeluarkan.</p>'}<p id="fpb-status" class="fs-use"></p></article>`;
 }
 function opsBody(dis){
  const d=prodDraft(),ap=d.addprod,tf=d.transfer;
  const inp=(attr,val,min,max,step,unit,pre)=>`<span class="fso-in">${pre?`<em>${pre}</em>`:''}<input type="number" ${attr} min="${min}" max="${max}" step="${step}" value="${esc(val)}" ${dis}>${unit?`<em>${unit}</em>`:''}</span>`;
  const field=(label,hint,control)=>`<label class="fso-field"><span>${label}</span>${control}${hint?`<small>${hint}</small>`:''}</label>`;
  const rpf=v=>'Rp'+Math.round(Number(v)||0).toLocaleString('id-ID');
  const fams=window.ForecastProduction?.families?.()||[];
  const prodCard=`<article class="workspace-card fso-card"><h3 class="fs-h3">1. Produksi di pabrik</h3><p class="fs-use">Isi satu angkatan dipakai Rencana produksi (Buat forecast) dan saran Tambah produksi.</p>
   <div class="fso-sub">Isi 1 angkatan (pcs per rasa)</div><div class="fso-grid">${fams.map(f=>field(esc(f.label),f.unit?esc(f.unit):'',inp(`data-prod-batch="${f.key}"`,d.batch?.[f.key]??f.size,1,500,1,'pcs'))).join('')}</div>
   ${ap?`<div class="fso-sub">Produksi tambahan siang</div><div class="fso-grid">${field('Siklus produksi','mulai oven sampai kue siap kirim',inp('data-ap="cycle"',ap.cycle,.5,8,.25,'jam'))}${field('Kapasitas per siklus','6 oven × 3 angkatan = 18',inp('data-ap="cap"',ap.cap,1,100,1,'angkatan'))}${field('Oven bebas mulai jam','produksi pagi biasanya selesai ±11',inp('data-ap="ovenFree"',ap.ovenFree,0,23,.25,''))}${field('Margin pabrik','persen dari HPP outlet (biasanya 30–38%), untung pasti pabrik dari tiap kue tambahan',inp('data-ap="factoryMargin"',ap.factoryMargin,0,90,1,'%'))}</div>`:''}</article>`;
  const shipCard=ap?`<article class="workspace-card fso-card"><h3 class="fs-h3">2. Kirim dari pabrik ke outlet</h3><p class="fs-use">Untuk saran Tambah produksi: ongkos sekali jalan per rute dan lama perjalanan dari kue siap sampai <b>outlet terjauh</b> di rute itu (outlet lain dihitung sebanding jaraknya).</p>
   <div class="fso-table"><div class="fso-row fso-head"><span>Rute</span><span>Ongkos sekali jalan</span><span>Lama ke outlet terjauh</span></div>${Object.entries(ap.routes).map(([rn,r])=>`<div class="fso-row"><b>${esc(rn)}</b>${inp(`data-ap-cost="${esc(rn)}"`,r.cost,0,10000000,1000,'','Rp')}${inp(`data-ap-hours="${esc(rn)}"`,r.hours,.1,8,.25,'jam')}</div>`).join('')}</div></article>`:'';
  const tfCard=tf?`<article class="workspace-card fso-card"><h3 class="fs-h3">3. Transfer antar-outlet</h3><p class="fs-use">Rekomendasi transfer hanya muncul kalau <b>untung setelah ongkir</b>: margin × (peluang kue laku di penerima − peluang laku di pengirim) − ongkir kurir. Ongkir = tarif dasar sampai jarak gratis, lalu per km berikutnya.</p>
   <p class="fs-use">Margin per kue diambil dari <b>Daftar harga & HPP produk</b> di atas (margin outlet penerima).</p><div class="fso-grid" style="margin-top:12px">${field('Transfer disarankan bila peluang untung ≥','',inp('data-tf="minProb"',tf.minProb,50,99,1,'%'))}</div>
   <div class="fso-table"><div class="fso-row fso-head"><span>Area</span><span>Tarif dasar</span><span>Termasuk sampai</span><span>Per km berikutnya</span><span>Contoh 7 km</span></div>${Object.entries(tf.areas).map(([k,a])=>`<div class="fso-row"><b>${esc(k)}</b>${inp(`data-tf-base="${esc(k)}"`,a.base,0,1000000,500,'','Rp')}${inp(`data-tf-free="${esc(k)}"`,a.freeKm,0,50,.5,'km')}${inp(`data-tf-km="${esc(k)}"`,a.perKm,0,100000,100,'','Rp')}<small>${rpf(Number(a.base)+Number(a.perKm)*Math.max(0,7-Number(a.freeKm)))}</small></div>`).join('')}</div>
   <p class="fs-use fso-note">Contoh: transfer 2 Malmil (end user Rp13.000 − ke outlet Rp8.800 = margin Rp4.200) = ±Rp8,4 rb kalau keduanya pasti laku; ongkir 7 km ±Rp17,5 rb → tidak disarankan. Bawaan tarif mengikuti tarif kurir instan wilayah Jawa (±Rp10 rb s.d. 4 km, ±Rp2.000–2.500/km).</p></article>`:'';
  const ruleCard=ap?`<article class="workspace-card fso-card"><h3 class="fs-h3">4. Ambang saran tambah produksi</h3><p class="fs-use">Saran Tambah produksi hanya muncul kalau peluang untungnya (total <b>dan</b> outlet sendiri) setinggi ini, dan perkiraan kue sisa tidak melebihi batas. Makin ketat = makin jarang & makin sedikit, sisa kue lebih kecil.</p><div class="fso-grid">${field('Peluang untung minimal','berlaku untuk total dan untuk outlet',inp('data-ap="minProb"',ap.minProb,50,99,1,'%'))}${field('Perkiraan sisa maksimal','persen dari kue tambahan',inp('data-ap="maxLeft"',ap.maxLeft??25,0,100,1,'%'))}${field('Keluarkan outlet bila peluang hujan di atas','ramalan hujan hari ini per outlet',inp('data-ap="rainMax"',ap.rainMax??75,10,100,1,'%'))}</div></article>`:'';
  return `<div class="fso"><article class="workspace-card fsp-intro"><div><h3 class="fs-h3">Operasional</h3><p class="fs-use">Angka-angka untuk saran <b>Tambah produksi</b> dan <b>Rekomendasi transfer</b> di tab Stok & Transfer. Ubah, lalu tekan <b>Simpan untuk tim</b>.</p></div>${dis?'':'<button type="button" class="button quiet" data-ops-default>Isi angka bawaan</button>'}</article>${plCard(dis)}${prodCard}${shipCard}${tfCard}${ruleCard}</div>`;
 }
 // Pembagian angkatan per area untuk pesan "Request Malam" (feedback forecaster 2026-11-13).
 function areasCard(dis){
  const d=prodDraft(),routes=(window.ForecastShipping?.groups||[]).map(g=>g.name),R=[['up','Ke atas'],['down','Ke bawah'],['thr','Naik kalau pecahan ≥ ambang'],['rest','Sisa dari total produksi']];
  return `<article class="workspace-card"><h3 class="fs-h3">Pembagian angkatan per area <small>Request Malam · Rencana produksi</small></h3><p class="fs-use">Kebutuhan tiap area (outlet di rute yang dicentang) ÷ isi 1 angkatan, lalu dibulatkan. Area <b>sisa</b> mendapat total produksi dikurangi area lain (termasuk pesanan pabrik & pengurangan). Jam tampil di teks untuk grup WA.</p>
   <div class="fsa-grid">${d.areas.map((a,i)=>`<div class="fsa-area"><label>Nama area<input type="text" maxlength="30" data-area-name="${i}" value="${esc(a.name)}" ${dis}></label><label>Jam<input type="text" maxlength="12" data-area-time="${i}" value="${esc(a.time)}" placeholder="03.30" ${dis}></label><label>Pembulatan<select data-area-round="${i}" ${dis}>${R.map(([v,l])=>`<option value="${v}" ${a.round===v?'selected':''}>${l}</option>`).join('')}</select></label><div class="fsa-routes"><span>Rute</span>${routes.map(rt=>`<label><input type="checkbox" data-area-route value="${i}|${esc(rt)}" ${a.routes.includes(rt)?'checked':''} ${dis}>${esc(rt)}</label>`).join('')}</div></div>`).join('')}</div>
   <label class="fsa-thr">Ambang "naik kalau pecahan ≥" <input type="number" id="fs-area-thr" min="0.05" max="0.95" step="0.05" value="${esc(d.areaThr)}" ${dis}> <small>contoh 0,8: 1,1–1,7 → 1 angkatan, 1,8–1,9 → 2 angkatan</small></label></article>`;
 }
 function productsBody(dis){
  const d=prodDraft(),C=d.categories.map(v=>String(v||'').trim()||'Tanpa nama'),base=P().DEFAULTS.core,core=P().core(),active=d.extra.filter(x=>!x.removed).length;
  const catSel=(attr,val)=>`<select ${attr} ${dis} aria-label="Kategori">${C.map((c,ci)=>`<option value="${ci}" ${val===ci?'selected':''}>${esc(c)}</option>`).join('')}</select>`;
  const xRow=(x,i)=>{const renamed=x.orig&&x.name.trim()&&x.orig!==x.name.trim(),isNew=!x.orig;
   if(x.removed)return `<div class="fsp-row removed"><span class="fsp-dot"></span><div class="fsp-main"><b>${esc(x.orig||x.name)}</b><small>Akan dihapus dari daftar saat disimpan. Angka di rencana lama tetap aman.</small></div><button type="button" class="fsp-link" data-prod-x-undo="${i}">Batalkan</button></div>`;
   return `<div class="fsp-row ${isNew?'new':''}"><span class="fsp-dot" style="background:${P().extra()[i]?.dot||'#c9b9a4'}"></span><div class="fsp-main"><input type="text" maxlength="60" data-prod-x-name="${i}" value="${esc(x.name)}" placeholder="Nama produk" aria-label="Nama produk" ${dis}>${isNew?'<small class="fsp-tag">Baru</small>':renamed?`<small class="fsp-tag">Ganti nama dari "${esc(x.orig)}" · rencana lama tetap terbaca</small>`:''}</div>${catSel(`data-prod-x-cat="${i}"`,x.cat)}${dis?'':`<button type="button" class="fsp-icon" data-prod-x-del="${i}" title="Hapus produk" aria-label="Hapus ${esc(x.name||'produk')}">✕</button>`}</div>`;};
  const groups=C.map((cat,ci)=>{const rows=d.extra.map((x,i)=>[x,i]).filter(([x])=>x.cat===ci);return rows.length?`<div class="fsp-group"><div class="fsp-ghead"><b data-cat-head="${ci}">${esc(cat)}</b><span>${rows.length}</span></div>${rows.map(([x,i])=>xRow(x,i)).join('')}</div>`:'';}).join('');
  const coreGroups=C.map((cat,ci)=>{const rows=P().CORE_ORDER.filter(p=>core[p].cat===ci);return rows.length?`<div class="fsp-group"><div class="fsp-ghead"><b data-cat-head="${ci}">${esc(cat)}</b><span>${rows.length}</span></div>${rows.map(p=>{const c=d.core[p];return `<div class="fsp-row ${c.ship?'':'muted'}"><span class="fsp-dot" style="background:${core[p].dot}"></span><div class="fsp-main"><input type="text" maxlength="60" data-prod-core-label="${p}" value="${esc(c.label)}" placeholder="${esc(base[p].label)}" aria-label="Nama di rincian kirim untuk ${esc(base[p].label)}" ${dis}><small>Nama sistem: ${esc(window.ForecastPlanner?.names?.[p]||base[p].label)}</small></div><label class="fsp-switch" title="Tampil di rincian kirim & gambar WA"><input type="checkbox" data-prod-core-ship="${p}" ${c.ship?'checked':''} ${dis}><span class="fsp-track"></span><em>${c.ship?'Tampil':'Disembunyikan'}</em></label></div>`;}).join('')}</div>`:'';}).join('');
  const catCount=ci=>P().CORE_ORDER.filter(p=>core[p].cat===ci).length+d.extra.filter(x=>!x.removed&&x.cat===ci).length;
  const catRows=d.categories.map((c,ci)=>`<div class="fsp-row"><span class="fsp-dot" style="background:${ci<P().BASE_CATS.length?'#7f93a3':'#2e6f86'}"></span><div class="fsp-main"><input type="text" maxlength="30" data-prod-cat-name="${ci}" value="${esc(c)}" placeholder="Nama kategori" aria-label="Nama kategori" ${dis}><small>${ci<P().BASE_CATS.length?'Bawaan':'Kategori tambahan'} · ${catCount(ci)} produk</small></div>${ci>=P().BASE_CATS.length&&!dis?`<button type="button" class="fsp-icon" data-prod-cat-del="${ci}" title="Hapus kategori" aria-label="Hapus kategori ${esc(c)}">✕</button>`:''}</div>`).join('');
  const catCard=`<article class="workspace-card"><div class="fsp-head"><div><h3 class="fs-h3">Kategori produk <small>${d.categories.length}/${P().MAX_CATS}</small></h3><p class="fs-use">Mengelompokkan produk di <b>Buat forecast</b> dan <b>Rincian kirim</b>. Kategori tambahan hanya tampil kalau sudah berisi produk. Saat dihapus, produknya pindah ke <b>${esc(C[3])}</b>.</p></div></div><div class="fsp-group">${catRows}</div>${dis||d.categories.length>=P().MAX_CATS?'':`<div class="fsp-add"><div class="fsp-add-title">+ Tambah kategori baru</div><div class="fsp-add-row"><input type="text" id="fs-cat-new" maxlength="30" placeholder="Nama kategori, misalnya Minuman" autocomplete="off"><button type="button" class="button fp-primary" data-prod-cat-add>Tambah</button></div></div>`}</article>`;
  return `<div class="fsp">
   <article class="workspace-card fsp-intro"><div><h3 class="fs-h3">Daftar produk</h3><p class="fs-use">Atur produk yang muncul saat menyusun forecast dan di rincian kirim. Perubahan berlaku untuk seluruh tim setelah <b>Simpan untuk tim</b>.</p></div><div class="fsp-where"><span><b>${active}</b> produk lain</span><span><b>${d.core.filter(c=>c.ship).length}/12</b> produk inti tampil di rincian kirim</span></div></article>
   ${catCard}
   <article class="workspace-card"><div class="fsp-head"><div><h3 class="fs-h3">Produk lain <small>diisi manual</small></h3><p class="fs-use">Muncul sebagai kolom di <b>Buat forecast</b>, baris di <b>Detail outlet</b>, dan baris di <b>Rincian kirim</b> sesuai kategorinya. Tidak ada saran otomatis.</p></div></div>
    ${groups||'<p class="fsp-empty">Belum ada produk lain. Tambahkan di bawah.</p>'}
    ${dis?'':`<div class="fsp-add"><div class="fsp-add-title">+ Tambah produk baru</div><div class="fsp-add-row"><input type="text" id="fs-prod-new-name" maxlength="60" placeholder="Nama produk, misalnya Roti Pisang Coklat" autocomplete="off">${catSel('id="fs-prod-new-cat"',newCat)}<button type="button" class="button fp-primary" data-prod-add>Tambah</button></div></div>`}
   </article>
   <article class="workspace-card"><p class="fs-use">Isi 1 angkatan, ongkir, waktu kirim, dan ongkir transfer sekarang ada di tab <b>Operasional</b>.</p></article>
   <article class="workspace-card"><h3 class="fs-h3">HPP outlet <small>Rp per pcs · harga jual pabrik ke outlet</small></h3><p class="fs-use">Dipakai menghitung nominal <b>estimasi waste</b> di Dashboard & Monitoring (kue sisa × HPP). Persen waste tetap dibagi omzet terjual. Produk lain (roti dll.) belum dihitung.</p><div class="fsp-batch">${P().CORE_ORDER.map(p=>`<label><span>${esc(window.ForecastPlanner?.names?.[p]||base[p].label)}</span><span class="fsp-batch-in"><em>Rp</em><input type="number" min="0" max="1000000" step="1" data-prod-hpp="${p}" value="${esc(d.core[p].hpp)}" ${dis}></span>${Number(d.core[p].hpp)!==P().DEFAULT_HPP[p]?`<small>Bawaan Rp${P().DEFAULT_HPP[p].toLocaleString('id-ID')}</small>`:''}</label>`).join('')}</div></article>
   ${areasCard(dis)}
   ${colorsCard(dis)}
   <details class="workspace-card fsp-core"><summary><div><h3 class="fs-h3">12 produk inti <small>nama di rincian kirim & gambar WA</small></h3><p class="fs-use">Dipakai mesin rekomendasi, jadi tidak bisa dihapus atau dipindah kategori. Anda bisa mengganti nama tampilnya atau menyembunyikannya dari rincian kirim.</p></div><span class="fsp-chev">▾</span></summary>${coreGroups}</details>
  </div>`;
 }
 function collectProducts(form){syncProd(form);const d=prod,seen=new Set(),extra=[];
  for(const x of d.extra){if(x.removed)continue;const name=String(x.name||'').trim().replace(/\s+/g,' ');if(!name)throw Error('Ada produk tanpa nama. Isi namanya atau hapus barisnya.');const k=name.toLowerCase();if(seen.has(k))throw Error(`Produk "${name}" tercantum dua kali.`);seen.add(k);
   const aliases=[...new Set([...(x.aliases||[]),...(x.orig&&x.orig!==name?[x.orig]:[])])].filter(a=>a.toLowerCase()!==k).slice(-10);const color=P().hex(x.color);extra.push({name,cat:Number.isInteger(x.cat)?x.cat:3,aliases,...(color?{color}:{})});}
  if(extra.length>20)throw Error('Maksimal 20 produk lain.');
  const batch={};for(const [k,v] of Object.entries(d.batch||{})){if(!Number.isInteger(v)||v<1||v>500)throw Error('Isi 1 angkatan harus angka bulat 1–500 pcs.');batch[k]=v;}
  const routes={};for(const [k,v] of Object.entries(d.routes||{})){const h=P().hex(v);if(h)routes[k]=h;}
  const areas=(d.areas||[]).map(a=>{const name=String(a.name||'').trim();if(!name)throw Error('Nama area produksi tidak boleh kosong.');if(!['up','down','thr','rest'].includes(a.round))throw Error('Pilihan pembulatan area tidak dikenal.');return {name,time:String(a.time||'').trim().slice(0,12),round:a.round,routes:[...new Set(a.routes||[])]};});
  if(areas.filter(a=>a.round==='rest').length>1)throw Error('Hanya satu area yang boleh memakai pembulatan "sisa dari total".');
  const seenRt=new Set();for(const a of areas)for(const r of a.routes){if(seenRt.has(r))throw Error(`Rute ${r} dicentang di lebih dari satu area.`);seenRt.add(r);}
  const areaThr=Number(String(d.areaThr).replace(',','.'));if(!(areaThr>0&&areaThr<1))throw Error('Ambang pembulatan area harus antara 0 dan 1, misalnya 0,8.');
  const hpps=d.core.map((c,p)=>{const v=Number(c.hpp);if(String(c.hpp).trim()===''||!Number.isInteger(v)||v<0||v>1000000)throw Error(`HPP ${window.ForecastPlanner?.names?.[p]||P().DEFAULTS.core[p].label} harus angka bulat 0–1.000.000.`);return v;});
  const categories=d.categories.map(v=>String(v||'').trim().replace(/\s+/g,' ')),seenCat=new Set();
  for(const c of categories){if(!c)throw Error('Ada kategori tanpa nama.');if(c.length>30)throw Error(`Nama kategori "${c}" terlalu panjang.`);const k=c.toLowerCase();if(seenCat.has(k))throw Error(`Kategori "${c}" tercantum dua kali.`);seenCat.add(k);}
  let addprod=null;if(d.addprod){const n=(v,lo,hi,msg)=>{const x=Number(String(v).replace(',','.'));if(String(v).trim()===''||!Number.isFinite(x)||x<lo||x>hi)throw Error(msg);return x;};
   addprod={cycle:n(d.addprod.cycle,.5,8,'Siklus produksi harus 0,5–8 jam.'),cap:Math.round(n(d.addprod.cap,1,100,'Kapasitas per siklus harus 1–100 angkatan.')),ovenFree:n(d.addprod.ovenFree,0,23,'Jam oven bebas harus 0–23.'),minProb:n(d.addprod.minProb,50,99,'Ambang peluang untung harus 50–99%.'),factoryMargin:n(d.addprod.factoryMargin??34,0,90,'Margin pabrik harus 0–90%.'),maxLeft:n(d.addprod.maxLeft??25,0,100,'Batas perkiraan sisa harus 0–100%.'),rainMax:n(d.addprod.rainMax??75,10,100,'Batas peluang hujan harus 10–100%.'),
    routes:Object.fromEntries(Object.entries(d.addprod.routes).map(([rn,r])=>[rn,{cost:Math.round(n(r.cost,0,1e7,`Ongkir ${rn} harus 0–10.000.000.`)),hours:n(r.hours,.1,8,`Jam tempuh ${rn} harus 0,1–8 jam.`)}]))};}
  let priceList=null;const plHpp={};if(d.priceList){const nn=(v,lab,nm)=>{const x=Number(String(v).replace(',','.'));if(String(v).trim()===''||!Number.isFinite(x)||x<0||x>1e7)throw Error(`${lab} untuk "${nm}" harus angka 0–10.000.000.`);return Math.round(x*100)/100;};
   const conv=list=>(list||[]).filter(r=>String(r.name||'').trim()||String(r.end||'').trim()).map(r=>{const name=String(r.name||'').trim();if(!name)throw Error('Ada baris daftar harga tanpa nama produk.');const end=nn(r.end,'Harga end user',name);if(!(end>0))throw Error(`Harga end user "${name}" harus lebih dari 0.`);return {name,hpp:nn(r.hpp,'HPP pabrik',name),outlet:nn(r.outlet,'Harga ke outlet',name),end};});
   const rows=conv(d.priceList.rows);if(!rows.length)throw Error('Daftar harga kosong. Upload file atau isi minimal satu produk.');
   priceList={source:d.priceList.edited?'diubah manual':String(d.priceList.source||'manual').replace(/ \(bawaan\)$/,''),updatedAt:new Date().toISOString().slice(0,10),rows,outlets:Object.fromEntries(Object.entries(d.priceList.outlets||{}).map(([k,v])=>[k,conv(v)]).filter(([,v])=>v.length)),share:Object.fromEntries(Object.entries(d.priceList.share||{}).map(([k,v])=>[k,[...new Set(v)].filter(x=>x!==k)]).filter(([k,v])=>v.length&&(d.priceList.outlets||{})[k])),...(Array.isArray(d.priceList.pick)&&d.priceList.pick.length?{pick:d.priceList.pick.slice(0,30)}:{})};
   // HPP outlet di tab Produk disamakan dengan harga pabrik -> outlet (semua outlet).
   const bl=window.ForecastPriceList?.byLab?.(null,{rows,outlets:{}})||{},CL=[0,1,2,3,6,6,6,7,8,9,11,12];CL.forEach((l,p)=>{if(bl[l]?.outlet>0){plHpp[p]=Math.round(bl[l].outlet);d.core[p].hpp=String(plHpp[p]);}});}
  let transfer=null;if(d.transfer){const n=(v,lo,hi,msg)=>{const x=Number(String(v).replace(',','.'));if(String(v).trim()===''||!Number.isFinite(x)||x<lo||x>hi)throw Error(msg);return x;};
   transfer={plain:Object.fromEntries(Object.entries(d.transfer.plain||{}).map(([l,v])=>[l,Math.round(n(v,0,1e6,`Harga polos ${PLAIN_LABEL[l]||l} harus 0–1.000.000.`))])),margins:Object.fromEntries(Object.entries(d.transfer.margins||{}).map(([k,v])=>[k,n(v,1,100,`Margin ${MARGIN_LABEL[k]||k} harus 1–100%.`)])),minProb:n(d.transfer.minProb,50,99,'Ambang peluang untung transfer harus 50–99%.'),areas:Object.fromEntries(Object.entries(d.transfer.areas).map(([k,a])=>[k,{base:Math.round(n(a.base,0,1e6,`Tarif dasar ${k} harus 0–1.000.000.`)),freeKm:n(a.freeKm,0,50,`Jarak termasuk tarif dasar ${k} harus 0–50 km.`),perKm:Math.round(n(a.perKm,0,1e5,`Tarif per km ${k} harus 0–100.000.`))}]))};}
  return {categories,core:d.core.map((c,p)=>{const color=P().hex(c.color);return {label:String(c.label||'').trim()||P().DEFAULTS.core[p].label,ship:!!c.ship,hpp:plHpp[p]??hpps[p],...(color?{color}:{})};}),extra,batch,routes,areas,areaThr,...(addprod?{addprod}:{}),...(transfer?{transfer}:{}),...(priceList?{priceList}:{})};}
 function addCategory(form){syncProd(form);const el=form?.querySelector('#fs-cat-new'),name=String(el?.value||'').trim().replace(/\s+/g,' '),d=prodDraft();
  if(!name){status='Ketik nama kategori baru dulu.';return;}
  if(d.categories.length>=P().MAX_CATS){status=`Maksimal ${P().MAX_CATS} kategori.`;return;}
  if(d.categories.some(c=>String(c).trim().toLowerCase()===name.toLowerCase())){status=`Kategori "${name}" sudah ada.`;return;}
  d.categories.push(name);newCat=d.categories.length-1;status=`Kategori "${name}" ditambahkan. Klik Simpan untuk tim agar berlaku.`;}
 // Nomor kategori = posisi, jadi produk di kategori sesudahnya ikut digeser saat ada yang dihapus.
 function deleteCategory(form,ci){syncProd(form);const d=prodDraft();if(!(ci>=P().BASE_CATS.length&&ci<d.categories.length))return;const name=d.categories[ci];let moved=0;
  for(const x of d.extra){if(x.cat===ci){x.cat=3;if(!x.removed)moved++;}else if(x.cat>ci)x.cat--;}
  d.categories.splice(ci,1);if(newCat===ci)newCat=3;else if(newCat>ci)newCat--;status=`Kategori "${name}" dihapus${moved?`, ${moved} produk pindah ke ${d.categories[3]}`:''}. Klik Simpan untuk tim agar berlaku.`;}
 function addProduct(form){syncProd(form);const el=form?.querySelector('#fs-prod-new-name'),cs=form?.querySelector('#fs-prod-new-cat'),name=String(el?.value||'').trim().replace(/\s+/g,' ');newCat=Number(cs?.value??newCat);
  if(!name){status='Ketik nama produk baru dulu.';return;}
  if(prodDraft().extra.some(x=>!x.removed&&x.name.trim().toLowerCase()===name.toLowerCase())){status=`"${name}" sudah ada di daftar.`;return;}
  prod.extra.push({name,cat:newCat,aliases:[],orig:'',removed:false});status=`"${name}" ditambahkan. Klik Simpan untuk tim agar berlaku.`;}
 function sourceCard(s,dis){
  const info=SOURCE_INFO[s.key]||{use:'',sync:'Diperbarui manual'},vals={...(info.defaults||{}),...s};
  const extra=(info.fields||[]).map(([k,label,type])=>`<label>${esc(label)}<input type="${type}" data-source-field="${esc(s.key)}:${k}" value="${esc(vals[k]??'')}" ${type==='number'?'min="1" step="1"':''} ${dis}></label>`).join('');
  return `<article class="workspace-card fs-card"><div class="fs-card-head"><div><h3>${esc(s.label)}</h3><span class="fs-sync ${info.sync.startsWith('Otomatis')?'auto':''}">${esc(info.sync)}</span></div><a href="${esc(s.url)}" target="_blank" rel="noopener">Buka ↗</a></div><p class="fs-use">${esc(info.use)}</p><label>Link Google Sheets<input type="url" required data-source-url="${esc(s.key)}" value="${esc(s.url)}" ${dis}></label>${extra?`<div class="fs-row">${extra}</div>`:''}</article>`;
 }
 function numberField([k,label,unit,min,max,step,hint],group,value,dis){
  return `<label class="fs-num">${esc(label)}<span class="fs-num-input"><input type="number" data-pref="${group}:${k}" value="${esc(value)}" min="${min}" max="${max}" step="${step}" ${dis}><em>${esc(unit)}</em></span>${hint?`<small>${esc(hint)}</small>`:''}</label>`;
 }
 // Link jadwal Kantor Mini disimpan di dokumen privat, bukan settings/forecastSources yang bisa dibaca publik.
 let officeDraft=null,officeStatus='';
 function officeLinkCard(){
  if(!isMaster())return '';const d=window.ForecastOfficeData,url=d?.sheetId?`https://docs.google.com/spreadsheets/d/${d.sheetId}/edit`:'',days=Object.keys(d?.schedule||{}).length,at=d?.scheduleAt?new Date(d.scheduleAt).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
  const state=!d?'<span class="fs-office-bad">Data jadwal belum termuat</span>':d.scheduleOk===false?'<span class="fs-office-bad">Link belum terbaca. Pastikan sheet bisa dibuka lewat link.</span>':d.scheduleOk==null?'<span>Menunggu pembacaan berikutnya, paling lama sekitar 1 jam.</span>':`<span class="fs-office-ok">Terhubung</span><span>${days} hari jadwal · terakhir dibaca ${esc(at)} WIB</span>`;
  return `<article class="workspace-card fs-office-link"><h3 class="fs-h3">Link jadwal forecaster</h3><p class="fs-use">Dipakai tab Kantor untuk menampilkan forecaster sesuai shift. Link disimpan privat.</p><label for="fs-office-link">Link Google Sheets</label><input id="fs-office-link" type="url" value="${esc(officeDraft??url)}" placeholder="https://docs.google.com/spreadsheets/d/..." autocomplete="off"><div class="fs-office-row"><button type="button" class="button fp-primary" data-office-link-save>Simpan link</button>${state}</div><span role="status">${esc(officeStatus)}</span></article>`;
 }
 async function saveOfficeLink(){
  const v=String(document.getElementById('fs-office-link')?.value||'').trim(),m=v.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/);officeDraft=v;
  if(!m){officeStatus='Masukkan link Google Sheets yang benar.';window.dispatchEvent(new Event('forecast-settings-changed'));return;}
  officeStatus='Menyimpan...';window.dispatchEvent(new Event('forecast-settings-changed'));
  try{await window.ForecastOfficeSaveLink(m[1]);officeDraft=null;officeStatus='Link tersimpan. Jadwal dibaca ulang pada sinkronisasi berikutnya.';}catch{officeStatus='Link belum tersimpan. Akun ini perlu akses Master.';}
  window.dispatchEvent(new Event('forecast-settings-changed'));
 }
 window.addEventListener('forecast-office-data',()=>{if(section==='support')window.dispatchEvent(new Event('forecast-settings-changed'));});
 function render(){
  window.ForecastCalendar?.ensureSource?.();
  const p=get(),dis=canEdit()?'':'disabled',sources=window.DATA_SOURCES?.sources||[];
  // Owner 2026-12-04: tab dikelompokkan supaya tidak membingungkan -- Prediksi, Data, Tampilan, Admin.
  const GROUPS=[['Prediksi',[['thresholds','Ambang & mode'],['products','Produk'],['ops','Operasional']]],['Data',[['sources','Sumber data'],['support','Data pendukung'+(canSupport()?'':' 🔒')]]],['Tampilan',[['display','Dashboard']]],['Admin',[...(isAccountAdmin()?[['accounts','Akun & akses'],['urgent','Pemberitahuan urgent']]:[]),...(window.ForecastAI?.boss?.()?[['ai','Tanya AI']]:[]),...(isLogViewer()?[['log','Log perubahan']]:[]),...(isMaster()?[['perfbackup','Backup performa'],['experiment','Eksperimen']]:[])]]].filter(g=>g[1].length);
  const DESC={thresholds:'Batas peringatan waste/lost dan mode optimis prediksi.',products:'Daftar produk, harga, HPP, dan urutan tampil.',ops:'Angkatan produksi, jam, dan aturan kiriman.',sources:'Link Google Sheets & sumber otomatis yang dibaca web.',support:'Data rinci & analisa pendukung.',display:'Kartu yang tampil di Dashboard untuk seluruh tim.',accounts:'Akun, peran, dan akses tim.',log:'Riwayat perubahan pengaturan & data.',perfbackup:'Cadangan data performa forecaster.',experiment:'Fitur percobaan khusus Master.',urgent:'Pop-up penting untuk semua akun sampai ditandai sudah dibaca.',ai:'Batas pemakaian Tanya AI di Buat forecast. Hanya Master & Factory Manager.'};
  const tabs=GROUPS.map(([g,list])=>`<div class="fs-tgroup"><span>${g}</span><div>${list.map(([k,l])=>`<button type="button" class="fs-tab ${section===k?'active':''}" data-settings-tab="${k}" aria-pressed="${section===k}">${l}</button>`).join('')}</div></div>`).join('');
  let body='';
  if(section==='sources'){const grp=f=>sources.filter(x=>f(SOURCE_INFO[x.key]?.sync||'Diperbarui manual')).map(x=>sourceCard(x,dis)).join('');body=`<h3 class="fs-gh">Sinkron otomatis</h3><div class="fs-grid">${grp(v=>v.startsWith('Otomatis'))}</div><h3 class="fs-gh">Dibaca langsung saat web dibuka</h3><div class="fs-grid">${grp(v=>v.startsWith('Langsung'))}
   <article class="workspace-card fs-card"><div class="fs-card-head"><div><h3>Cuaca</h3><span class="fs-sync auto">Langsung saat dibuka</span></div><a href="https://open-meteo.com/en/docs" target="_blank" rel="noopener">Open-Meteo ↗</a></div><p class="fs-use">Ramalan publik Open-Meteo (gratis, tanpa key) dari koordinat tiap outlet; "Sekarang" diperbarui tiap 15 menit.</p><label>Model cuaca<select data-pref="weather:model" ${dis}>${WEATHER_MODELS.map(([v,l])=>`<option value="${v}" ${p.weather.model===v?'selected':''}>${esc(l)}</option>`).join('')}</select></label><div class="fs-row">${WEATHER_FIELDS.map(f=>numberField(f,'weather',p.weather[f[0]],dis)).join('')}</div></article></div><h3 class="fs-gh">Diperbarui manual</h3><div class="fs-grid">${grp(v=>v.startsWith('Diperbarui'))}</div><h3 class="fs-gh">Rahasia (tidak bisa diubah dari web)</h3><div class="fs-grid">
   <article class="workspace-card fs-card fs-locked"><div class="fs-card-head"><div><h3>Penjualan ESB</h3><span class="fs-sync auto">Otomatis tiap jam & tiap malam</span></div></div><p class="fs-use">Omzet & PCS per outlet dari ESB. Akun ESB disimpan sebagai rahasia di GitHub (ESB_USERNAME / ESB_PASSWORD), sengaja tidak bisa diubah dari web.</p></article>
   <article class="workspace-card fs-card fs-locked"><div class="fs-card-head"><div><h3>Akses Google Sheets</h3><span class="fs-sync auto">Dipakai sinkronisasi</span></div></div><p class="fs-use">API key Google Sheets disimpan sebagai rahasia GitHub (GOOGLE_SHEETS_API_KEY). Sheet cukup dibagikan "siapa saja yang punya link dapat melihat".</p></article></div>`;}
  else if(section==='thresholds')body=`<article class="workspace-card"><div class="fs-num-grid">${THRESHOLD_FIELDS.map(f=>numberField(f,'thresholds',p.thresholds[f[0]],dis)).join('')}</div></article><article class="workspace-card"><h3 class="fs-h3">Mode optimis</h3><p class="fs-use">Prediksi tidak diturunkan karena penjualan yang sudah terbatas stok, dan saran kiriman tidak dikurangi. Forecaster tetap menimbang angkanya sebelum menyimpan.</p><div class="fs-checks"><label class="fs-check"><input type="checkbox" data-pref="display:optimistic" ${p.display.optimistic?'checked':''} ${dis}><span>Aktifkan mode optimis</span></label></div></article>`;
  else if(section==='display')body=`<article class="workspace-card"><p class="fs-use">Kartu yang tampil di Dashboard. Berlaku untuk seluruh tim.</p><div class="fs-checks">${DISPLAY_FIELDS.map(([k,l])=>`<label class="fs-check"><input type="checkbox" data-pref="display:${k}" ${p.display[k]?'checked':''} ${dis}><span>${esc(l)}</span></label>`).join('')}</div></article>`;
  else if(section==='products')body=productsBody(dis);
  else if(section==='ops')body=opsBody(dis);
  else if(section==='perfbackup')body=perfBackupBody();
  // Eksperimen (owner 2026-11-12): tab hanya muncul untuk Master; isinya terpisah di forecast-experiment.js.
  else if(section==='experiment')body=isMaster()&&window.ForecastExperiment?window.ForecastExperiment.render():'<article class="workspace-card"><p class="fs-lock">🔒 Eksperimen hanya bisa dibuka akun Master.</p></article>';
  else if(section==='log')body=isLogViewer()&&window.ForecastChangeLog?window.ForecastChangeLog.render():'<article class="workspace-card"><p class="fs-lock">🔒 Log perubahan hanya bisa dibuka Master dan Factory Manager.</p></article>';
  else if(section==='ai')body=window.ForecastAI?window.ForecastAI.settingsHtml():'<article class="workspace-card"><p class="fs-use">Modul Tanya AI belum termuat.</p></article>';
  else if(section==='urgent')body=window.ForecastUrgent?window.ForecastUrgent.settingsHtml():'<article class="workspace-card"><p class="fs-use">Modul pemberitahuan belum termuat.</p></article>';
  else if(section==='accounts')body=isAccountAdmin()&&window.ForecastAccounts?window.ForecastAccounts.render():'<article class="workspace-card"><p class="fs-lock">🔒 Akun & akses hanya bisa dibuka akun Master.</p></article>';
  else if(!canSupport())body=`<article class="workspace-card"><p class="fs-lock">🔒 Data pendukung hanya bisa dibuka akun Master.</p></article>`;
  else body=`${officeLinkCard()}<article class="workspace-card"><p class="fs-use">Data rinci & analisa pendukung. Pilih untuk membuka.</p><div class="fs-support">${SUPPORT_VIEWS.map(([k,l])=>`<button type="button" class="fs-support-btn" data-support-view="${k}">${esc(l)}<span>→</span></button>`).join('')}</div></article>`;
  const actions=section==='ai'||section==='urgent'||section==='support'||section==='experiment'||section==='accounts'||section==='log'||section==='perfbackup'?'':canEdit()?`<div class="fs-actions ${section==='products'||section==='ops'?'fsp-actions'+(prodDirty()?' dirty':''):''}"><button type="submit" class="button fp-primary">Simpan untuk tim</button><button type="button" class="button quiet" data-settings-reset>Kembalikan bawaan</button><span id="fs-status" role="status">${esc(status||((section==='products'||section==='ops')&&prodDirty()?'Ada perubahan yang belum disimpan.':''))}</span></div>`:`<p class="fs-lock">🔒 Akun ini belum punya akses Forecast untuk mengubah pengaturan.</p>`;
  return `<div class="focus-intro"><h2>Pengaturan</h2><span>Berlaku untuk seluruh tim</span></div><nav class="fs-tabs fs-tabs-g" aria-label="Bagian pengaturan">${tabs}</nav><p class="fs-desc">${esc(DESC[section]||'')}</p><form id="forecast-settings-form" novalidate>${body}${actions}</form>`;
 }
 function collect(form){
  const cur=window.DATA_SOURCES,prefs=get();
  const sources=cur.sources.map(s=>{
   const url=form.querySelector(`[data-source-url="${s.key}"]`)?.value.trim()??s.url;
   if(!window.SourceSettings.validLink(url))throw Error(`Link "${s.label}" harus berupa link Google Sheets yang valid.`);
   const next={...s,url};
   for(const el of form.querySelectorAll(`[data-source-field^="${s.key}:"]`)){
    const k=el.dataset.sourceField.split(':')[1],v=el.value.trim();
    if(el.type==='number'){const n=Number(v);if(!Number.isInteger(n)||n<1)throw Error(`"${s.label}": mulai baris harus angka bulat.`);next[k]=n;}
    else{if(!v)throw Error(`"${s.label}": nama tab tidak boleh kosong.`);next[k]=v;}
   }
   return next;
  });
  for(const el of form.querySelectorAll('[data-pref]')){
   const [g,k]=el.dataset.pref.split(':');
   if(el.type==='checkbox')prefs[g][k]=el.checked;
   else if(el.type==='number'){const n=Number(el.value),min=Number(el.min),max=Number(el.max);if(!Number.isFinite(n)||n<min||n>max)throw Error(`"${el.closest('label')?.firstChild?.textContent?.trim()}" harus antara ${min} dan ${max}.`);prefs[g][k]=n;}
   else prefs[g][k]=el.value;
  }
  if((section==='products'||section==='ops')&&prod)prefs.products=collectProducts(form);
  return {...cur,updatedAt:new Date().toISOString(),sources,preferences:prefs};
 }
 // Ringkas perubahan pengaturan untuk log (nilai lama -> baru).
 function diffConfig(a,b){
  const out=[],fmt=v=>typeof v==='boolean'?(v?'aktif':'mati'):v==null?'-':String(v),lab=(list,k)=>list.find(f=>f[0]===k)?.[1]||k;
  for(const s of b.sources||[]){const o=(a?.sources||[]).find(x=>x.key===s.key);if(o&&JSON.stringify(o)!==JSON.stringify(s))out.push(`Sumber data ${s.label||s.key}: link/tab diubah`);}
  const pa=a?.preferences||{},pb=b.preferences||{};
  for(const [g,name,list] of [['thresholds','Ambang batas',THRESHOLD_FIELDS],['weather','Cuaca',WEATHER_FIELDS],['display','Tampilan',DISPLAY_FIELDS.concat([['optimistic','Mode optimis']])]])
   for(const k of new Set([...Object.keys(pa[g]||{}),...Object.keys(pb[g]||{})]))if(JSON.stringify(pa[g]?.[k])!==JSON.stringify(pb[g]?.[k]))out.push(`${name} · ${lab(list,k)}: ${fmt(pa[g]?.[k])} → ${fmt(pb[g]?.[k])}`);
  if(JSON.stringify(pa.products)!==JSON.stringify(pb.products))out.push('Produk: daftar, kategori, warna, atau HPP diubah');
  return out;
 }
 async function save(config){
  status='Menyimpan…';rerender();
  try{await window.ForecastSourceCloud.save(config,diffConfig(window.DATA_SOURCES,config));window.DATA_SOURCES=config;prod=null;status='Tersimpan. Dashboard memakai pengaturan baru; sinkronisasi memakai link baru di run berikutnya.';window.dispatchEvent(new Event('forecast-settings-changed'));}
  catch(err){status=err.message||'Belum tersimpan. Coba kembali.';}
  rerender();
 }
 const rerender=()=>window.dispatchEvent(new Event('forecast-settings-render'));
 function submit(e){
  if(e.target.id!=='forecast-settings-form')return false;
  e.preventDefault();
  if(section==='accounts'||section==='log')return true;
  if(document.activeElement?.id==='fs-office-link'){saveOfficeLink();return true;}
  if(document.activeElement?.id==='fs-cat-new'){addCategory(e.target);rerender();setTimeout(()=>document.getElementById('fs-cat-new')?.focus(),0);return true;}
  if(document.activeElement?.id==='fs-prod-new-name'){addProduct(e.target);rerender();setTimeout(()=>document.getElementById('fs-prod-new-name')?.focus(),0);return true;}
  try{save(collect(e.target));}catch(err){status=err.message;rerender();}
  return true;
 }
 function click(e){
  const t=e.target.closest('[data-settings-tab]');if(t){section=t.dataset.settingsTab;status='';prod=null;return 'render';}
  if(section==='accounts'&&window.ForecastAccounts?.click(e))return false;
  if(section==='log'&&window.ForecastChangeLog?.click(e))return false;
  if(e.target.closest('[data-office-link-save]')){saveOfficeLink();return false;}
  const sv=e.target.closest('[data-support-view]');if(sv)return canSupport()?{support:sv.dataset.supportView}:false;
  const form=e.target.closest('form');
  if(e.target.closest('[data-prod-cat-add]')){addCategory(form);return 'render';}
  const catDel=e.target.closest('[data-prod-cat-del]');if(catDel){deleteCategory(form,+catDel.dataset.prodCatDel);return 'render';}
  if(e.target.closest('[data-prod-add]')){addProduct(form);return 'render';}
  const del=e.target.closest('[data-prod-x-del]');if(del){syncProd(form);const i=+del.dataset.prodXDel,x=prodDraft().extra[i];if(x){if(!x.orig)prod.extra.splice(i,1);else x.removed=true;status='';}return 'render';}
  if(e.target.closest('[data-color-reset]')){syncProd(form);prodDraft().core.forEach(c=>{c.color='';});prod.extra.forEach(x=>{x.color='';});prod.routes={};status='Warna kembali ke bawaan. Klik Simpan untuk tim agar berlaku.';return 'render';}
  const undo=e.target.closest('[data-prod-x-undo]');if(undo){syncProd(form);const x=prodDraft().extra[+undo.dataset.prodXUndo];if(x)x.removed=false;return 'render';}
  const pla=e.target.closest('[data-pl-add]'),pld=e.target.closest('[data-pl-del]');
  if((pla||pld)&&prod?.priceList){syncProd(e.target.closest('form'));const P=prod.priceList,key=(pla||pld).dataset[pla?'plAdd':'plDel'],[k,i]=key.split('|'),list=k==='main'?P.rows:P.outlets[k.slice(2)];if(list){if(pla)list.push({name:'',hpp:'',outlet:'',end:''});else list.splice(+i,1);P.edited=true;}return 'render';}
  const pbv=e.target.closest('[data-pb-view]'),pbr=e.target.closest('[data-pb-restore]');
  if(pbv||pbr){const list=window.ForecastForecasterPerf?.excl?.()||[],i=+(pbv||pbr).dataset[pbv?'pbView':'pbRestore'],x=list[i];if(!x)return false;
   if(pbv){window.__fpfBackup={from:x.from,to:x.to};const tab=[...document.querySelectorAll('button,a,[role=tab]')].find(b=>/Performa Forecaster/i.test(b.textContent)&&b.textContent.length<40);tab?.click();return false;}
   if(!confirm(`Pulihkan ${x.from} s.d. ${x.to} ke perhitungan performa?`))return false;
   window.ForecastForecasterPerf.savePerfExclude(list.filter((_,j)=>j!==i)).then(()=>{status='Periode dipulihkan ke performa.';rerender();},err=>{status='Belum tersimpan: '+(err?.message||'');rerender();});return false;}
  if(e.target.closest('[data-ops-default]')){const d=prodDraft(),A=window.ForecastAddProd,form=e.target.closest('form');syncProd(form);
   if(A){d.addprod={cycle:String(A.DEF.cycle),cap:String(A.DEF.cap),ovenFree:String(A.DEF.ovenFree),minProb:String(A.DEF.minProb),factoryMargin:String(A.DEF.factoryMargin),maxLeft:String(A.DEF.maxLeft),rainMax:String(A.DEF.rainMax),routes:Object.fromEntries(Object.keys(d.addprod?.routes||{}).map(rn=>{const v=A.DEF_ROUTES[rn]||[150000,2];return [rn,{cost:String(v[0]),hours:String(v[1])}];}))};}
   if(d.transfer){d.transfer={plain:{0:'37000',1:'37000',2:'13000',3:'13000',4:'13000',5:'13000',6:'6333',7:'34000',8:'35000',9:'34000',10:'34000',11:'19000',12:'17000'},margins:{ogura:'47',malmil:'32',mini:'32',chiffon:'32',lite:'32',roti:'32',layer:'32'},minProb:'70',areas:Object.fromEntries(Object.keys(d.transfer.areas).map(k=>[k,{base:'10000',freeKm:'4',perKm:'2500'}]))};}
   const PLm=window.ForecastPriceList;if(PLm)d.priceList={source:PLm.DEFAULT.source,updatedAt:PLm.DEFAULT.updatedAt,rows:PLm.DEFAULT.rows.map(plStr),outlets:Object.fromEntries(Object.entries(PLm.DEFAULT.outlets).map(([k,v])=>[k,v.map(plStr)])),share:JSON.parse(JSON.stringify(PLm.DEFAULT.share||{})),pick:[...(PLm.DEFAULT.pick||[])]};plParsed=null;
   const fams=window.ForecastProduction?.DEFAULT_SIZES;if(fams)d.batch={...fams};status='Angka bawaan sudah diisi. Tekan Simpan untuk tim supaya berlaku.';return 'render';}
  if(e.target.closest('[data-settings-reset]')){
   if(!confirm('Kembalikan ambang batas, cuaca, dan tampilan ke bawaan? Link sumber data & daftar produk tidak berubah.'))return false;
   const cur=window.DATA_SOURCES,def=JSON.parse(JSON.stringify(DEFAULTS));def.products=get().products;save({...cur,updatedAt:new Date().toISOString(),preferences:def});return false;
  }
  return false;
 }
 // Ganti kategori / tampil di rincian kirim -> render ulang supaya baris pindah kelompok.
 function change(e){const t=e.target;if(section==='experiment')return !!window.ForecastExperiment?.change(e);if(section==='ops'&&t.id==='fs-pl-file'){uploadPriceList(t);return false;}if(section==='ops'&&t.dataset?.plPick!==undefined&&plParsed&&prod){const form=t.closest('form');syncProd(form);const pick=plParsed.list.map(b=>b.ref).filter(ref=>form.querySelector(`[data-pl-pick="${CSS.escape(ref)}"]`)?.checked);plApply(prodDraft(),pick);rerender();return false;}if(section!=='products'||!prod)return false;if(t.dataset.prodCatName!==undefined){const form=t.closest('form'),ci=t.dataset.prodCatName,v=t.value.trim()||'Tanpa nama';syncProd(form);form.querySelectorAll(`select[data-prod-x-cat] option[value="${ci}"],#fs-prod-new-cat option[value="${ci}"]`).forEach(o=>{o.textContent=v;});form.querySelectorAll(`[data-cat-head="${ci}"]`).forEach(h=>{h.textContent=v;});return false;}if(t.dataset.colorCore!==undefined||t.dataset.colorX!==undefined||t.dataset.colorRoute!==undefined){syncProd(t.closest('form'));return true;}if(t.dataset.prodXCat!==undefined||t.dataset.prodCoreShip!==undefined||t.dataset.prodHpp!==undefined){syncProd(t.closest('form'));return true;}if(t.id==='fs-prod-new-cat'){newCat=Number(t.value);return false;}return false;}
 return {get,render,submit,click,change,DEFAULTS};
})();
