// Performa forecaster (owner 2026-11-24; dirombak 2026-11-27): dibaca Master, Factory Manager, SPV Logistik.
// Rencana dikreditkan ke penyusun versi awal (revisi 1, disimpan sebelum hari H), versi yang sama dengan
// akurasi di Dashboard. Owner 27 Nov: hanya akun ID terdaftar (bukan Master, bukan akun lama tanpa nama),
// lengkap dengan waste & lost sales per forecaster, per area, per outlet, per produk.
// - Akurasi: rencana reguler vs penjualan reguler produk inti (sama seperti sebelumnya).
// - Waste rencana tanggal D = sisa kue hari D: rekap waste tim tanggal D atau Daily Report tanggal D+1
//   (kolom waste Daily Report = sisa kemarin), diambil yang lebih besar per produk. Nominal = HPP.
// - Lost sales = estimasi harian (dokumen lost-daily): murni (tanpa transfer) dan setelah transfer.
window.ForecastForecasterPerf=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const nf=v=>Math.round(v||0).toLocaleString('id-ID'),pc=v=>v==null||!Number.isFinite(v)?'—':v.toLocaleString('id-ID',{maximumFractionDigits:1})+'%';
 const rp=v=>{v=Math.round(v||0);const a=Math.abs(v);return a>=1e9?'Rp'+(v/1e9).toLocaleString('id-ID',{maximumFractionDigits:2})+' M':a>=1e6?'Rp'+(v/1e6).toLocaleString('id-ID',{maximumFractionDigits:1})+' jt':'Rp'+v.toLocaleString('id-ID');};
 const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Jakarta'});
 const SALES_LABEL=['Ogura Cheese','Ogura Choco','Malmil Cheese','Malmil Choco','Mini Ogura','Mini Ogura','Mini Ogura','Chiffon Keju','Chiffon Ekstra Keju','Chiffon Butter','Chiffon Lite Ekstra Keju','Chiffon Lite Keju'];
 const PRICE_NAME={'Ogura Cheese':'Ogura Cheese','Ogura Choco':'Ogura Chocolate','Malmil Cheese':'Malmil Cheese','Malmil Choco':'Malmil Chocolate'};
 const REF_PRICE={'Ogura Cheese':56000,'Ogura Choco':56000,'Malmil Cheese':18800,'Malmil Choco':18800,'Mini Ogura':57000/9,'Chiffon Keju':33000,'Chiffon Ekstra Keju':34000,'Chiffon Butter':34000,'Chiffon Lite Ekstra Keju':19000,'Chiffon Lite Keju':18000,'Roti Sosis':6500,'Roti Abon':7000,'Roti Coklat':6000,'Roti Coklat Keju':6000,'Roti Coklat Pisang':6000,'Roti Vanilla':6000,'Sweet Layer 150 ml':14000,'Sweet Layer 300 ml':25000,'Sweet Layer Tiramisu':40000,'Malmil Cheese Less Sugar':17000,'Malmil Choco Less Sugar':18000};
 // Owner 2026-11-30: Master bisa mengeluarkan periode (mis. masa trial) dari performa. Data tidak dihapus: tetap
 // tersimpan dan bisa dilihat dari Pengaturan > Backup performa (window.__fpfBackup = {from,to}).
 const excl=()=>{const a=window.ForecastSettings?.get?.()?.products?.perfExclude;return Array.isArray(a)?a.filter(x=>x&&x.from&&x.to):[];};
 const inEx=d=>excl().some(x=>d>=x.from&&d<=x.to);
 const backup=()=>window.__fpfBackup||null;
 const isMaster=()=>!!window.ForecastRolePolicy?.accountAdmin?.(window.ForecastAuth?.role);
 // Owner 2026-12-15: forecaster ikut melihat performa untuk introspeksi diri -- hanya angka dirinya sendiri
 // dibanding rata-rata semua forecaster, tanpa nama atau rincian forecaster lain.
 const selfOnly=()=>{const r=window.ForecastAuth?.role;return !window.ForecastRolePolicy?.auditView?.(r)&&!!window.ForecastRolePolicy?.forecasterOnly?.(r);};
 const me=()=>window.ForecastAuth?.uid||null;
 const canSee=()=>!!window.ForecastRolePolicy?.auditView?.(window.ForecastAuth?.role)||selfOnly();
 async function savePerfExclude(list){const cur=window.DATA_SOURCES||{},pr=cur.preferences||{},cfg={...cur,updatedAt:new Date().toISOString(),preferences:{...pr,products:{...(pr.products||{}),perfExclude:list}}};await window.ForecastSourceCloud.save(cfg,['Performa forecaster: periode yang dikecualikan diubah']);window.DATA_SOURCES=cfg;window.dispatchEvent(new Event('forecast-settings-changed'));}
 let exForm=false,exMsg='';
 let dayOpen=true,period=30,who='__all__',view='outlet',sortBy='worst',open=null,opOpen=null,unit='rp',mu='rp',rng=null,busy=0,timer=null,users=null,stopUsers=null;const authors=new Map(),queued=new Set(),memo=new Map();
 const rerender=()=>{if(timer)return;timer=setTimeout(()=>{timer=null;window.dispatchEvent(new Event('forecast-perf-render'));},800);};
 function watchUsers(){if(stopUsers||!window.ForecastAccountsAPI?.listen)return;stopUsers=window.ForecastAccountsAPI.listen(l=>{if(l){users=new Map(l.map(u=>[u.uid,u]));rerender();}});}
 // Owner 2026-12-02: yang dinilai = VERSI TERAKHIR yang disimpan sebelum hari H dimulai (00.00 WIB) -- itu
 // rencana yang benar-benar dipakai malam itu (simpan ulang berkali-kali malam itu boleh, yang terakhir dihitung).
 // Perubahan pada/sesudah hari H (hanya Master/Factory/SPV, tercatat di log) TIDAK mengubah nilai.
 // Dikreditkan ke akun yang menyimpan versi itu. Hanya rencana yang diubah sesudah 00.00 yang perlu membaca
 // riwayat revisi; hasilnya disimpan di perangkat (versi lama tidak pernah berubah).
 const FKEY='fpf-final-v1',finals=new Map(),failed=new Set();let saveT=null;
 try{const o=JSON.parse(localStorage.getItem(FKEY)||'{}');for(const [k,v] of Object.entries(o))finals.set(k,v);}catch{}
 const saveFinals=()=>{if(saveT)return;saveT=setTimeout(()=>{saveT=null;try{const o={};for(const [k,v] of finals)if(!failed.has(k))o[k]=v;localStorage.setItem(FKEY,JSON.stringify(o));}catch{}},1500);};
 const msOf0=t=>t?.toMillis?.()??(t?.seconds?t.seconds*1000:t instanceof Date?+t:t?Date.parse(t):NaN);
 const cutOf=date=>Date.parse(date+'T00:00:00+07:00');
 function fetchFinals(list){
  const cloud=window.ForecastPlanCloud;if(!cloud?.getRevisions)return;
  const todo=list.filter(r=>{const k=r.key+'|'+r.revision;return !finals.has(k)&&!queued.has(k);});if(!todo.length)return;todo.forEach(r=>queued.add(r.key+'|'+r.revision));
  let i=0;const next=()=>{if(i>=todo.length)return Promise.resolve();const r=todo[i++],k=r.key+'|'+r.revision;busy++;
   return cloud.getRevisions(r.key).then(revs=>{const cut=cutOf(r.date),ok=revs.filter(x=>msOf0(x.savedAt)<cut).sort((a,b)=>b.revision-a.revision)[0]||revs[0];
     finals.set(k,ok?{u:ok.savedBy||null,rev:ok.revision,p:ok.revision===1?null:ok.plan}:{u:null,rev:1,p:null});failed.delete(k);},()=>{finals.set(k,{u:null,rev:1,p:null});failed.add(k);})
    .finally(()=>{busy--;queued.delete(k);if(!busy||i%20===0)rerender();if(!busy)saveFinals();}).then(next);};
  for(let w=0;w<12;w++)next();
 }
 // Akun yang dinilai: akun ID terdaftar & aktif, bukan Master/Tamu. Akun lama (tanpa dokumen akun) tidak dinilai.
 const counted=uid=>{const u=users?.get(uid);return !!u&&u.role!=='master'&&u.role!=='guest';};
 const personName=uid=>users?.get(uid)?.name||'—';
 const outletName=id=>window.OUTLET_INTELLIGENCE?.outlets?.[id]?.name||id;
 function areaOf(){
  const api=window.ForecastTopdown?.areas?.(),m=new Map();
  for(const a of api?.CLUSTERS||[])for(const id of a.ids)if(!m.has(id))m.set(id,a.name);
  for(const id of api?.STAND_ALONE||[])if(!m.has(id))m.set(id,'Stand Alone');
  return m;
 }
 const blank=()=>({n:0,planned:0,actual:0,abs:0,over:0,under:0,sold:0,wPcs:0,wRp:0,lPcs:0,lRp:0,tPcs:0,tRp:0,kN:0,kPcs:0,kRp:0,kNet:0,days:new Set(),outlets:new Set(),om:new Map()});
 const addOm=(x,d,A,F,AS,S,pA=0,pF=0,pAS=0,pS=0)=>{const e=x.om.get(d)||{A:0,F:0,AS:0,S:0,pA:0,pF:0,pAS:0,pS:0};e.A+=A;e.F+=F;e.AS+=AS;e.S+=S;e.pA+=pA;e.pF+=pF;e.pAS+=pAS;e.pS+=pS;x.om.set(d,e);};
 const mergeOm=(x,g)=>{for(const [d,e] of g.om)addOm(x,d,e.A,e.F,e.AS,e.S,e.pA,e.pF,e.pAS,e.pS);};
 const add=(x,k,v)=>{x[k]+=v||0;};
 function hppMap(){
  const t={},items=window.DAILY_RECAP_SUMMARY?.wasteItems||window.WASTE_LOST_ITEMS||{};
  for(const day of Object.values(items))for(const o of Object.values(day))for(const [l,[p,n]] of Object.entries(o)){const x=t[l]||(t[l]=[0,0]);x[0]+=p||0;x[1]+=n||0;}
  return l=>{const x=t[l];return x&&x[0]>0?x[1]/x[0]:(REF_PRICE[l]||0)*.5;};
 }
 // Owner 2026-12-25: total kue dikirim vs omzet real. Definisi sama dengan kartu Dashboard: total kirim = (stok outlet +
 // pesanan) x harga di rencana; omzet real = Net Sales ESB (netVersion 2). Hanya outlet-hari yang Net Sales-nya sudah ada.
 let netMemo=null;
 function netMap(sales){if(netMemo?.src===sales.days&&netMemo.at===sales.updatedAt)return netMemo.m;const m=new Map();for(const x of sales.days||[])if(x.complete&&(x.netVersion===2&&Number.isFinite(x.netSales)||x.verifiedZero))m.set(x.date+'|'+x.id,x.netVersion===2&&Number.isFinite(x.netSales)?x.netSales:0);netMemo={src:sales.days,at:sales.updatedAt,m};return m;}
 function kirimOf(b){let q=0,v=0;for(let p=0;p<12;p++){const h=b?.prices?.[p]?.value;if(!b?.active?.[p]||!Number.isFinite(h))continue;const n=(b.regular?.[p]||0)+(b.orders?.[p]||0);q+=n;v+=n*h;}return {q,v};}
 // Owner 2026-12-02: rentang bisa 7/30/60 hari terakhir, satu bulan tertentu, atau tanggal custom.
 const lastDay=ym=>{const [y,m]=ym.split('-').map(Number);return new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);};
 function rangeOf(t,P){const y=P.shift(t,-1);
  if(rng?.month){const f=rng.month+'-01',e=lastDay(rng.month);return {from:f,to:e<y?e:y};}
  if(rng?.from&&rng?.to)return {from:rng.from,to:rng.to>y?y:rng.to};
  return {from:P.shift(t,-period),to:y};}
 const MONTHS=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
 function monthOpts(){const t=today(),out=[];let y=+t.slice(0,4),m=+t.slice(5,7);for(let i=0;i<12;i++){const k=`${y}-${String(m).padStart(2,'0')}`;if(k<'2026-10')break;out.push(k);m--;if(!m){m=12;y--;}}return out;}
 function collect(){
  const cloud=window.ForecastPlanCloud,P=window.ForecastPlanner,d=window.PcsPanels?.data?.();
  if(!cloud||!['ready','readonly'].includes(cloud.state)||!d?.sales||!d?.orders||!P)return null;
  watchUsers();if(!users)return null;
  {const R0=rangeOf(today(),P);cloud.watch?.(R0.from,R0.to);}
  const bk=backup(),t=today(),R=rangeOf(t,P),from=bk?bk.from:R.from,to=bk?bk.to:R.to,recs=(cloud.allRecords||cloud.records||[]).filter(r=>!r.deleted&&r.outlet!=='pabrik'&&r.date>=from&&r.date<=to&&(bk||!inEx(r.date)));
  const dayAuthors=new Map();
  const stock=window.STOCK_DAILY,labels=stock?.labels||[],recap=window.DAILY_RECAP_SUMMARY?.wasteItems||window.WASTE_LOST_ITEMS||{},lost=window.ForecastLostDaily,net=netMap(d.sales),prices=window.FORECAST_REALIZED_PRICES?.outlets||{},hpp=hppMap(),area=areaOf();
  const price=(id,l)=>(PRICE_NAME[l]?prices[id]?.[PRICE_NAME[l]]?.price:0)||REF_PRICE[l]||0;
  const need=[],people=new Map(),team=blank(),byDay=new Map(),skipped={legacy:0,master:0};
  const G=(map,k)=>map.get(k)||(map.set(k,blank()),map.get(k));
  for(const r of recs){
   // Versi final: disimpan terakhir sebelum 00.00 hari H.
   let uid,fp,frev;const sAt=msOf0(r.savedAt);
   if(r.revision===1){uid=r.savedBy;fp=r.baseline;frev=1;}
   else if(Number.isFinite(sAt)&&sAt<cutOf(r.date)){uid=r.savedBy;fp=r.plan;frev=r.revision;}
   else{const f=finals.get(r.key+'|'+r.revision);if(f===undefined){need.push(r);continue;}uid=f.u;fp=f.p||r.baseline;frev=f.rev;}
   if(!fp?.regular){fp=r.baseline;frev=1;}
   const R=fp===r.baseline?r:{...r,baseline:fp};
   const mk=`${r.key}|${frev}|${d.sales.updatedAt}|${d.orders.updatedAt}`;let c=memo.get(mk);if(!c){c=P.compare(R,d.sales,d.orders);memo.set(mk,c);}if(!c.eligible||!c.complete||!(c.actual>0))continue;
   if(uid==null){skipped.legacy++;continue;}
   if(!counted(uid)){if(users.get(uid)?.role==='master')skipped.master++;else skipped.legacy++;continue;}
   const p=people.get(uid)||{uid,sum:blank(),area:new Map(),outlet:new Map(),prod:new Map(),op:new Map(),day:new Map()};people.set(uid,p);
   {const m=dayAuthors.get(r.date)||new Map();m.set(uid,(m.get(uid)||0)+1);dayAuthors.set(r.date,m);}
   const ar=area.get(r.outlet)||'Lainnya',bins=[p.sum,team,G(p.area,ar),G(p.outlet,r.outlet),G(p.day,r.date),G(byDay,r.date)];
   const over=c.planned>c.actual?c.planned-c.actual:0,under=c.actual>c.planned?c.actual-c.planned:0;
   // Owner 2026-12-02: akurasi = omzet (Rupiah, harga di rencana) dijumlah per hari dulu, baru dibanding real.
   const B=R.baseline,rv=[];let rA=0,rF=0,rAS=0,rS=0,qA=0,qF=0,qAS=0,qS=0;
   for(const row of c.rows||[]){const v=Number(B?.prices?.[row.p]?.value)||0,cen=B?.recommendations?.[row.p]?.central,o={row,v,A:row.actual*v,F:row.planned*v,AS:cen!=null?row.actual*v:0,S:cen!=null?cen*v:0,pA:row.actual,pF:row.planned,pAS:cen!=null?row.actual:0,pS:cen!=null?cen:0};rv.push(o);rA+=o.A;rF+=o.F;rAS+=o.AS;rS+=o.S;qA+=o.pA;qF+=o.pF;qAS+=o.pAS;qS+=o.pS;}
   for(const x of bins)addOm(x,r.date,rA,rF,rAS,rS,qA,qF,qAS,qS);
   for(const x of bins){x.n++;add(x,'planned',c.planned);add(x,'actual',c.actual);add(x,'abs',c.absolute);add(x,'over',over);add(x,'under',under);x.days.add(r.date);x.outlets.add(r.outlet);}
   {const nt=net.get(r.date+'|'+r.outlet);if(nt!=null){const k=kirimOf(B);for(const x of bins){x.kN++;x.kPcs+=k.q;x.kRp+=k.v;x.kNet+=nt;}}}
   // Akurasi per produk (baris rencana vs terjual reguler).
   for(const row of c.rows||[]){const l=SALES_LABEL[row.p];if(!l||!(row.planned>0||row.actual>0))continue;const o=rv.find(z=>z.row===row);const om=G(p.op,r.outlet);const y=G(om.prod||(om.prod=new Map()),l);for(const q of [y]){add(q,'planned',row.planned);add(q,'actual',row.actual);q.n++;q.days.add(r.date);q.outlets.add(r.outlet);if(o)addOm(q,r.date,o.A,o.F,o.AS,o.S,o.pA,o.pF,o.pAS,o.pS);}
    const x=G(p.prod,l);if(o)addOm(x,r.date,o.A,o.F,o.AS,o.S,o.pA,o.pF,o.pAS,o.pS);add(x,'planned',row.planned);add(x,'actual',row.actual);add(x,'abs',Math.abs(row.planned-row.actual));add(x,'over',Math.max(0,row.planned-row.actual));add(x,'under',Math.max(0,row.actual-row.planned));x.days.add(r.date);x.outlets.add(r.outlet);}
   // Waste sisa hari D: rekap tim D atau Daily Report D+1, ambil yang lebih besar per produk.
   const next=P.shift(r.date,1),rc=recap[r.date]?.[r.outlet]||{},dr=stock?.days?.[next]?.[r.outlet]||{},wl=new Map();
   for(const [l,[pcs]] of Object.entries(rc))wl.set(l,Math.max(wl.get(l)||0,pcs||0));
   for(const [k,v] of Object.entries(dr)){const l=labels[+k];if(l)wl.set(l,Math.max(wl.get(l)||0,v[6]||0));}
   for(const [l,pcs] of wl){if(!pcs)continue;const v=pcs*hpp(l);for(const x of [...bins,G(p.prod,l)]){add(x,'wPcs',pcs);add(x,'wRp',v);}}
   // Lost sales hari D (estimasi harian): [terjual, lost murni, jam habis, habis, lost setelah transfer].
   const ld=lost?.days?.[r.date]?.[r.outlet];
   if(ld)for(const [k,v] of Object.entries(ld)){const l=labels[+k];if(!l)continue;const pr=price(r.outlet,l);for(const x of [...bins,G(p.prod,l)]){add(x,'sold',v[0]);add(x,'lPcs',v[1]);add(x,'lRp',(v[1]||0)*pr);add(x,'tPcs',v[4]);add(x,'tRp',(v[4]||0)*pr);}}
  }
  if(need.length)fetchFinals(need);
  const rows=[...people.values()].sort((a,b)=>b.sum.n-a.sum.n);
  if(open&&open!=='__team__'&&!people.has(open)&&!need.length)open=null;
  return {rows,team,byDay,pending:need.length,skipped,from,to,area,dayAuthors,follow:follow(from,to,dayAuthors,bk)};
 }
 // Tindak lanjut saran tambah produksi (owner 2026-11-30): dari catatan khusus forecastTransfer --
 // 'saran-produksi' (saran sistem + batas mengabari) dan 'dikabari-produksi' (forecaster menandai sudah mengabari).
 const msOf=t=>t?.toMillis?.()??(t?.seconds?t.seconds*1000:0);
 function follow(from,to,dayAuthors,bk){
  const L=window.ForecastTransferLog?.stock?.()||[],days=new Map(),t=today(),nowH=(()=>{const p=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date()).split(':').map(Number);return p[0]+p[1]/60;})();
  for(const x of L){if(x.date<from||x.date>(bk?to:t)||(!bk&&inEx(x.date)))continue;if(x.to!=='saran-produksi'&&x.to!=='dikabari-produksi')continue;const g=days.get(x.date)||{saran:[],done:[]};(x.to==='saran-produksi'?g.saran:g.done).push(x);days.set(x.date,g);}
  const out=[];
  for(const [d,g] of days){if(!g.saran.length)continue;g.saran.sort((a,b)=>msOf(a.at)-msOf(b.at));const first=g.saran[0],m=String(first.note||'').match(/batas (\d{1,2})[.:](\d{2})/),batas=m?+m[1]+ +m[2]/60:null;
   const done=g.done.filter(x=>msOf(x.at)>=msOf(first.at)-6e4).sort((a,b)=>msOf(a.at)-msOf(b.at))[0]||null;
   const tH=x=>{const [h,mm]=String(x?.time||'0:0').split(':').map(Number);return h+mm/60;};
   let status,late=0,uid=null,name='';
   if(done){uid=done.by;name=done.name||'';late=batas!=null?Math.max(0,Math.round((tH(done)-batas)*60)):0;status=late>0?'telat':'tepat';}
   else{if(d===t&&(batas==null||nowH<=batas))continue;status='tidak';const m2=dayAuthors.get(d);if(m2)uid=[...m2].sort((a,b)=>b[1]-a[1])[0][0];}
   const am=String(first.note||'').match(/(\d+) angkatan/),um=String(first.note||'').match(/untung (-?\d+)/);
   out.push({date:d,saranAt:first.time,batas,done,status,late,uid,name,angkatan:am?+am[1]:null,untung:um?+um[1]:null});}
  return out.sort((a,b)=>b.date.localeCompare(a.date));
 }
 function followView(c){
  const f=c.follow||[];if(!f.length)return `<section class="fpf-break"><h4 class="fs-h3">Tindak lanjut saran tambah produksi</h4><p class="fs-use">Belum ada saran tambah produksi yang tercatat pada periode ini. Saran tercatat otomatis saat muncul di tab Stok & Transfer › Tambah produksi; forecaster menandai "sudah dikabari" di sana.</p></section>`;
  const by=new Map();for(const x of f){const k=x.uid||'__none__',g=by.get(k)||{tepat:0,telat:0,tidak:0,lateSum:0};g[x.status]++;if(x.status==='telat')g.lateSum+=x.late;by.set(k,g);}
  const nm=k=>k==='__none__'?'Tidak diketahui':esc(personName(k)!=='—'?personName(k):(f.find(x=>x.uid===k)?.name||'—'));
  const pill=x=>x.status==='tepat'?'<b class="ok">tepat waktu</b>':x.status==='telat'?`<b class="mid">terlambat ${nf(x.late)} mnt</b>`:'<b class="hot">tidak dikabari</b>';
  const dd=s=>new Date(s+'T12:00:00Z').toLocaleDateString('id-ID',{weekday:'short',day:'numeric',month:'short'});
  const hmm=h=>h==null?'—':`${String(Math.floor(h)).padStart(2,'0')}.${String(Math.round((h%1)*60)).padStart(2,'0')}`;
  return `<section class="fpf-break"><h4 class="fs-h3">Tindak lanjut saran tambah produksi</h4><p class="fs-use">Apakah forecaster mengabari tim produksi sebelum batas waktu saran sistem. Bila tidak ada yang menandai, dicatat ke penyusun rencana hari itu.</p>
   <div class="fpf-scroll"><table class="fpf-table"><thead><tr><th>Forecaster</th><th>Saran</th><th>Tepat waktu</th><th>Terlambat</th><th>Tidak dikabari</th></tr></thead><tbody>${[...by].map(([k,g])=>`<tr><th scope="row">${nm(k)}</th><td>${nf(g.tepat+g.telat+g.tidak)}</td><td><b class="ok">${nf(g.tepat)}</b></td><td><b class="${g.telat?'mid':''}">${nf(g.telat)}</b>${g.telat?`<small>rata-rata ${nf(g.lateSum/g.telat)} mnt</small>`:''}</td><td><b class="${g.tidak?'hot':''}">${nf(g.tidak)}</b></td></tr>`).join('')}</tbody></table></div>
   <details class="fpf-det"><summary>Rincian per hari (${nf(f.length)})</summary><div class="fpf-scroll"><table class="fpf-table"><thead><tr><th>Tanggal</th><th>Saran sistem</th><th>Batas kabari</th><th>Dikabari</th><th>Status</th></tr></thead><tbody>${f.map(x=>`<tr><th scope="row">${dd(x.date)}</th><td>${x.angkatan!=null?`${nf(x.angkatan)} angkatan`:'—'}<small>muncul ${esc(String(x.saranAt||'').replace(':','.'))}${x.untung!=null?` · untung ±${rp(x.untung)}`:''}</small></td><td>${hmm(x.batas)}</td><td>${x.done?`${esc(String(x.done.time||'').replace(':','.'))}<small>${esc(x.done.name||'')}</small>`:'—'}</td><td>${pill(x)}<small>${nm(x.uid||'__none__')}</small></td></tr>`).join('')}</tbody></table></div></details></section>`;
 }
 function exView(){
  const list=excl(),bk=backup(),dd=s=>new Date(s+'T12:00:00Z').toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'});
  if(bk)return `<div class="fpf-bk"><b>Menampilkan data yang dikeluarkan (backup): ${dd(bk.from)} – ${dd(bk.to)}</b><span>Data ini tidak ikut dalam performa.</span><button type="button" class="st-copy" data-fpf-bkclose>Kembali ke performa</button></div>`;
  const chips=list.length?`<span class="fpf-exlist">Dikeluarkan dari performa: ${list.map(x=>`${dd(x.from)} – ${dd(x.to)}`).join(', ')} · lihat di Pengaturan › Backup performa</span>`:'';
  if(!isMaster())return chips?`<p class="fs-use">${chips}</p>`:'';
  const form=exForm?`<form class="fpf-exform" data-fpf-exform><label>Dari<input type="date" name="from" required></label><label>Sampai<input type="date" name="to" required></label><label>Catatan<input type="text" name="note" maxlength="80" placeholder="mis. masa trial"></label><button type="submit" class="st-copy st-rec">Keluarkan dari performa</button><button type="button" class="st-copy" data-fpf-exform-cancel>Batal</button>${exMsg?`<em>${esc(exMsg)}</em>`:''}</form>`:'';
  return `<div class="fpf-ex">${chips}${exForm?'':'<button type="button" class="st-copy" data-fpf-exopen>Hapus periode dari performa…</button>'}${form}</div>`;
 }
 const omS=g=>{const ck='__om_'+mu;if(g[ck]&&g[ck].n===g.om.size)return g[ck];const P=mu==='pcs';let A=0,F=0,E=0,AS=0,S=0,ES=0,over=0,under=0;for(const e0 of g.om.values()){const a=P?e0.pA:e0.A,f=P?e0.pF:e0.F,as=P?e0.pAS:e0.AS,sv=P?e0.pS:e0.S;A+=a;F+=f;E+=Math.abs(f-a);if(f>a)over+=f-a;else under+=a-f;AS+=as;S+=sv;ES+=Math.abs(sv-as);}const o={A,F,E,over,under,AS,S,ES,n:g.om.size};Object.defineProperty(g,ck,{value:o,configurable:true,writable:true});return o;};
 const acc=g=>{const o=omS(g);return o.A>0?Math.max(0,100-o.E/o.A*100):null;},bias=g=>{const o=omS(g);return o.A>0?(o.F-o.A)/o.A*100:null;};
 const sysAcc=g=>{const o=omS(g);return o.AS>0&&o.S>0?Math.max(0,100-o.ES/o.AS*100):null;};
 const wPct=g=>g.sold>0?g.wPcs/(g.sold+g.wPcs)*100:null,lPct=g=>g.sold+g.lPcs>0?g.lPcs/(g.sold+g.lPcs)*100:null,tPct=g=>g.sold+g.tPcs>0?g.tPcs/(g.sold+g.tPcs)*100:null;
 const tone=v=>v==null?'':v>=80?'ok':v>=70?'mid':'hot';
 const wTone=v=>v==null?'':v<=3.5?'ok':v<=5?'mid':'hot',lTone=v=>v==null?'':v<=10?'ok':v<=18?'mid':'hot';
 const kPct=g=>g.kRp>0?g.kNet/g.kRp*100:null;
 const kCell=g=>g.kN?`<td><b>${rp(g.kRp)} → ${rp(g.kNet)}</b><small>${nf(g.kPcs)} pcs · omzet ${pc(kPct(g))} dari kirim${g.kN<g.n?` · ${nf(g.kN)} dari ${nf(g.n)} outlet-hari`:''}</small></td>`:'<td>—<small>Net Sales belum ada</small></td>';
 const cells=(g,ok)=>{const a=acc(g),b=bias(g),w=wPct(g),l=lPct(g);return `<td>${ok?`<button type="button" class="fpf-acc${open===ok?' on':''}" data-fpf-open="${esc(ok)}" title="Klik untuk melihat detail">`:''}<b class="${tone(a)}">${pc(a)}</b>${ok?'</button>':''}<small>${b==null?'':(b>0?'+':'')+pc(b)+(b>3?' lebih':b<-3?' kurang':' seimbang')}${sysAcc(g)!=null?` · sistem ${pc(sysAcc(g))}`:''}</small></td>${kCell(g)}<td><b class="${wTone(w)}">${rp(g.wRp)}</b><small>${nf(g.wPcs)} pcs · ${pc(w)}</small></td><td><b class="${lTone(l)}">${rp(g.lRp)}</b><small>${nf(g.lPcs)} pcs · ${pc(l)}</small></td><td>${rp(g.tRp)}<small>${nf(g.tPcs)} pcs · ${pc(tPct(g))}</small></td>`;};
 const head=first=>`<thead><tr><th>${first}</th><th>Outlet-hari</th><th>Akurasi omzet<small>total per hari, Rupiah</small></th><th>Total kirim → omzet real<small>stok outlet + pesanan · Net Sales ESB</small></th><th>Waste<small>sisa kue (HPP)</small></th><th>Lost sales murni<small>tanpa transfer</small></th><th>Lost setelah transfer</th></tr></thead>`;
 const line=(label,g,cls='',extra='',ok)=>`<tr${cls?` class="${cls}"`:''}${extra}><th scope="row">${label}</th><td>${nf(g.n)}<small>${nf(g.days.size)} hari · ${nf(g.outlets.size)} outlet</small></td>${cells(g,ok)}</tr>`;
 // Owner 2026-12-02: rincian tidak lagi tampil terus di bawah. Klik persentase akurasi (atau nama) seorang
 // forecaster -> detail dia: selisih rencana vs terjual, akurasi per outlet / produk / area, bisa diurutkan
 // paling akurat, paling meleset, kelebihan/kekurangan, waste atau lost terbesar.
 const dLong=s=>new Date(s+'T12:00:00Z').toLocaleDateString('id-ID',{weekday:'short',day:'numeric',month:'short',year:'numeric'});
 // Owner 2026-12-04: performa per hari -- tabel tanggal (terbaru di atas), klik tanggal = periode tanggal itu saja.
 function dayTable(c){
  const ds=[...c.byDay.keys()].sort().reverse();if(ds.length<2)return '';
  const who=d=>[...(c.dayAuthors.get(d)||new Map())].sort((a,b)=>b[1]-a[1]).map(([u,n])=>`${esc(personName(u))} (${nf(n)})`).join(', ');
  const rows=ds.map(d=>{const g=c.byDay.get(d),we=[0,6].includes(new Date(d+'T12:00:00Z').getUTCDay());return `<tr class="${we?'fpf-we':''}"><th scope="row"><button type="button" class="fpf-op" data-fpf-day="${esc(d)}" title="Lihat tanggal ini saja">${esc(dLong(d))}</button><small>${who(d)}</small></th><td>${nf(g.n)}<small>outlet</small></td>${cells(g)}</tr>`;}).join('');
  return `<details class="fpf-det fpf-days" ${dayOpen?'open':''} data-fpf-days><summary>Per hari (${nf(ds.length)} tanggal) — akurasi tim, waste & lost tiap tanggal</summary><div class="fpf-scroll"><table class="fpf-table">${head('Tanggal · penyusun')}<tbody>${rows}</tbody></table></div><p class="fpf-hint">Angka dalam kurung = jumlah outlet yang disusun orang itu. Klik tanggal untuk melihat hari itu saja (per forecaster, outlet, produk). Akhir pekan diberi latar.</p></details>`;
 }
 function detail(c){mu=unit;try{return detailIn(c);}finally{mu='rp';}}
 function detailIn(c){
  if(!open)return '';
  const fm=v=>mu==='pcs'?nf(v)+' pcs':rp(v),uLab=mu==='pcs'?'PCS':'omzet';
  const sel=open==='__team__'?c.rows:c.rows.filter(r=>r.uid===open);if(!sel.length)return '';
  const tot=open==='__team__'?c.team:sel[0].sum,title=open==='__team__'?'Seluruh forecaster':esc(personName(open));
  const merge=key=>{const m=new Map();for(const p of sel)for(const [k,g] of p[key]){const x=m.get(k)||blank();for(const f of ['n','planned','actual','abs','over','under','sold','wPcs','wRp','lPcs','lRp','tPcs','tRp','kN','kPcs','kRp','kNet'])x[f]+=g[f];mergeOm(x,g);g.days.forEach(d=>x.days.add(d));g.outlets.forEach(o=>x.outlets.add(o));m.set(k,x);}return m;};
  // Owner 2026-12-02: forecaster yang datanya baru 1-2 hari tidak boleh tampil pudar semua -- ambang ikut jumlah hari.
  const isProd=view==='prod',isDay=view==='day',cnt=g=>isProd?g.days.size:g.n,MIN=isDay?1:Math.max(1,Math.min(3,tot.days.size));
  const all=[...merge(view).entries()].filter(([,g])=>omS(g).A>0);
  const S={best:(a,b)=>acc(b[1])-acc(a[1]),worst:(a,b)=>acc(a[1])-acc(b[1]),waste:(a,b)=>b[1].wRp-a[1].wRp,lost:(a,b)=>b[1].lRp-a[1].lRp,over:(a,b)=>omS(b[1]).over-omS(a[1]).over,under:(a,b)=>omS(b[1]).under-omS(a[1]).under,date:(a,b)=>b[0].localeCompare(a[0])},cmp=(isDay&&sortBy==='date'?S.date:S[sortBy])||S.worst;
  const enough=all.filter(([,g])=>cnt(g)>=MIN),list=[...[...enough].sort(cmp),...all.filter(([,g])=>cnt(g)<MIN).sort(cmp)];
  const name=k=>view==='outlet'?esc(outletName(k)):isDay?esc(dLong(k)):esc(k),label=k=>view==='outlet'?name(k)+`<small>${esc(c.area.get(k)||'')}</small>`:isDay?`<button type="button" class="fpf-op" data-fpf-day="${esc(k)}" title="Lihat tanggal ini saja">${name(k)}</button>`:name(k);
  const unit=view==='outlet'?'outlet':view==='prod'?'produk':isDay?'hari':'area';
  const rk=[...enough].sort(S.best),best=rk[0],worst=rk.length>1?rk[rk.length-1]:null;
  const card=(cap,v,sub,cls='')=>`<div class="fpf-k ${cls}"><span>${cap}</span><b>${v}</b><small>${sub}</small></div>`;
  const b=bias(tot),T=omS(tot),diff=T.F-T.A,sa=sysAcc(tot);
  const kpi=`<div class="fpf-kpis">${card('Akurasi '+uLab,pc(acc(tot)),`${nf(tot.days.size)} hari · ${nf(tot.n)} outlet-hari${sa!=null?` · sistem ${pc(sa)}`:''}`,tone(acc(tot)))}${card('Rencana → real (reguler)',`${fm(T.F)} → ${fm(T.A)}`,`${diff>=0?'lebih':'kurang'} ${fm(Math.abs(diff))} (${b==null?'—':(b>0?'+':'')+pc(b)})`)}${card('Total kirim → omzet real',tot.kN?`${rp(tot.kRp)} → ${rp(tot.kNet)}`:'—',tot.kN?`${nf(tot.kPcs)} pcs · omzet ${pc(kPct(tot))} dari kirim`:'Net Sales belum ada')}${card('Total meleset per hari',fm(T.E),`kelebihan ${fm(T.over)} · kekurangan ${fm(T.under)}`)}${card('Waste · lost murni',`${rp(tot.wRp)} · ${rp(tot.lRp)}`,`${pc(wPct(tot))} waste · ${pc(lPct(tot))} lost`)}</div>`;
  const ins=best?`<p class="fpf-note">${unit[0].toUpperCase()+unit.slice(1)} paling akurat: <b>${name(best[0])}</b> ${pc(acc(best[1]))}${worst?` · paling meleset: <b>${name(worst[0])}</b> ${pc(acc(worst[1]))} (rencana ${bias(worst[1])>0?'kelebihan':'kekurangan'} ${pc(Math.abs(bias(worst[1])))})`:''}.<small>Peringkat hanya ${unit} dengan minimal ${MIN} ${isProd?'hari':'outlet-hari'}; yang lebih sedikit ditaruh di bawah (bertanda sedikit).${view==='outlet'?' Klik nama outlet untuk melihat rincian per produk.':''}</small></p>`:'';
  const tabs=[['outlet','Per outlet'],['prod','Per produk'],['area','Per area'],['day','Per hari']].map(([k,l])=>`<button type="button" data-fpf-view="${k}" class="${view===k?'on':''}" aria-pressed="${view===k}">${l}</button>`).join('');
  const sorts=[...(isDay?[['date','Tanggal']]:[]),['best','Paling akurat'],['worst','Paling meleset'],['over','Rencana kelebihan'],['under','Rencana kekurangan'],['waste','Waste terbesar'],['lost','Lost terbesar']].map(([k,l])=>`<button type="button" data-fpf-sort="${k}" class="${sortBy===k?'on':''}" aria-pressed="${sortBy===k}">${l}</button>`).join('');
  const omCell=g=>{const o=omS(g),d=o.F-o.A,a=acc(g),sa=sysAcc(g);return `<td>${fm(o.F)} → ${fm(o.A)}<small>${d>=0?'lebih':'kurang'} ${fm(Math.abs(d))}</small></td><td><b class="${tone(a)}">${pc(a)}</b><small>meleset ${fm(o.E)}${sa!=null?` · sistem ${pc(sa)}`:''}</small></td>`;};
  // Per outlet: klik baris outlet -> rincian produk outlet itu (owner 2026-12-02).
  const opMerge=k=>{const m=new Map();for(const p of sel){const om=p.op.get(k);if(!om?.prod)continue;for(const [l,g] of om.prod){const x=m.get(l)||blank();x.n+=g.n;x.planned+=g.planned;x.actual+=g.actual;mergeOm(x,g);g.days.forEach(d=>x.days.add(d));m.set(l,x);}}return [...m.entries()].filter(([,g])=>omS(g).A>0).sort(cmp);};
  const sub=k=>opOpen!==k||view!=='outlet'?'':opMerge(k).map(([l,g])=>`<tr class="fpf-sub"><th scope="row">${esc(l)}</th><td>${nf(g.days.size)}<small>hari</small></td>${omCell(g)}<td colspan="${cols-4}"></td></tr>`).join('')||'<tr class="fpf-sub"><td colspan="7">Belum ada rincian produk.</td></tr>';
  const kc=!isProd,cols=kc?7:6;
  const row=([k,g])=>{const few=cnt(g)<MIN,w=wPct(g),l=lPct(g),isOut=view==='outlet';return `<tr class="${few?'fpf-few':''}${isOut&&opOpen===k?' fpf-open':''}"><th scope="row">${isOut?`<button type="button" class="fpf-op" data-fpf-op="${esc(k)}" aria-expanded="${opOpen===k}">${label(k)}</button>`:label(k)}</th><td>${nf(cnt(g))}<small>${isProd?nf(g.outlets.size)+' outlet':isDay?'outlet':nf(g.days.size)+' hari'}${few?' · sedikit':''}</small></td>${omCell(g)}${kc?kCell(g):''}<td><b class="${wTone(w)}">${rp(g.wRp)}</b><small>${nf(g.wPcs)} pcs · ${pc(w)}</small></td><td><b class="${lTone(l)}">${rp(g.lRp)}</b><small>${nf(g.lPcs)} pcs · ${pc(l)}</small></td></tr>${isOut?sub(k):''}`;};
  return `<section class="fpf-break fpf-detail" id="fpf-detail"><div class="fpf-head"><h4 class="fs-h3">Detail ${title}</h4><button type="button" class="st-copy" data-fpf-close>Tutup detail</button></div>${kpi}
  <div class="fpf-ctl"><div class="fpf-ctl-l"><div class="fpf-periods" role="group" aria-label="Rincian">${tabs}</div><div class="fpf-periods" role="group" aria-label="Satuan">${[['rp','Omzet'],['pcs','PCS']].map(([k,l])=>`<button type="button" data-fpf-unit="${k}" class="${unit===k?'on':''}" aria-pressed="${unit===k}">${l}</button>`).join('')}</div></div><div class="fpf-sorts" role="group" aria-label="Urutkan">${sorts}</div></div>${ins}
  <div class="fpf-scroll"><table class="fpf-table"><thead><tr><th>${view==='outlet'?'Outlet':view==='prod'?'Produk':isDay?'Tanggal':'Area'}</th><th>${isProd?'Hari':isDay?'Outlet':'Outlet-hari'}</th><th>Rencana → real<small>${mu==='pcs'?'pcs reguler':'omzet reguler (Rupiah)'}</small></th><th>Akurasi ${uLab}<small>total per hari</small></th>${kc?'<th>Total kirim → omzet real<small>termasuk pesanan</small></th>':''}<th>Waste<small>sisa kue (HPP)</small></th><th>Lost sales murni<small>tanpa transfer</small></th></tr></thead><tbody>${list.map(row).join('')||'<tr><td colspan="${cols}">Belum ada data.</td></tr>'}</tbody></table></div></section>`;
 }
 function render(){if(!canSee())return '<article class="workspace-card"><p class="fs-lock">🔒 Performa Forecaster tidak dibuka untuk akun ini.</p></article>';
  let c=collect();const per=[[7,'7 hari'],[30,'30 hari'],[60,'60 hari']].map(([k,l])=>`<button type="button" data-fpf-period="${k}" class="${!rng&&period===k?'on':''}" aria-pressed="${!rng&&period===k}">${l}</button>`).join('');
  const Rv=rangeOf(today(),window.ForecastPlanner),mSel=`<select class="fpf-msel${rng?.month?' on':''}" data-fpf-month aria-label="Pilih bulan"><option value="">Pilih bulan…</option>${monthOpts().map(k=>`<option value="${k}" ${rng?.month===k?'selected':''}>${MONTHS[+k.slice(5,7)-1]} ${k.slice(0,4)}</option>`).join('')}</select>`;
  const one=rng?.from&&rng.from===rng.to,yday=window.ForecastPlanner?.shift?.(today(),-1)||today(),dSel=`<span class="fpf-day${one?' on':''}" title="Satu tanggal"><button type="button" data-fpf-step="-1" aria-label="Tanggal sebelumnya">‹</button><input type="date" data-fpf-one value="${esc(one?rng.from:Rv.to)}" max="${esc(yday)}" aria-label="Per tanggal"><button type="button" data-fpf-step="1" aria-label="Tanggal berikutnya" ${one&&rng.from>=yday?'disabled':''}>›</button></span>`;
  const cust=`<span class="fpf-cust${rng?.from&&!one?' on':''}"><input type="date" data-fpf-from value="${esc(Rv.from)}" max="${esc(Rv.to)}" aria-label="Dari tanggal"><span>–</span><input type="date" data-fpf-to value="${esc(Rv.to)}" min="${esc(Rv.from)}" aria-label="Sampai tanggal"></span>`;
  if(!c)return '<div id="fpf-root"><article class="workspace-card"><p class="fs-use">Memuat rencana tim, akun, dan penjualan…</p></article></div>';
  const SO=selfOnly();if(SO){const m=c.rows.find(r=>r.uid===me());c=m?{...c,rows:[m]}:{...c,rows:[]};if(m&&open!==m.uid&&!window.__fpfClosed)open=m.uid;if(open&&open!==me())open=m?m.uid:null;}
  const d=s=>new Date(s+'T12:00:00Z').toLocaleDateString('id-ID',{day:'numeric',month:'short'}),dRange=c.from===c.to?dLong(c.from):`${d(c.from)} – ${d(c.to)}`;
    const body=c.rows.length?c.rows.map(g=>line(`<button type="button" class="fpf-name${open===g.uid?' on':''}" data-fpf-open="${esc(g.uid)}">${esc(personName(g.uid))}</button><small>${esc(window.ForecastRolePolicy?.ROLE_LABEL?.[users.get(g.uid)?.role]||'')}</small>`,g.sum,'','',g.uid)).join('')+(SO?line('Seluruh tim (gabungan)<small>pembanding · bandingkan persennya</small>',c.team,'fpf-team'):c.rows.length>1?line('Seluruh forecaster',c.team,'fpf-team','','__team__'):''):`<tr><td colspan="7">${c.pending?'Memuat versi final rencana…':SO?'Belum ada rencana Anda yang bisa dinilai pada periode ini.':'Belum ada rencana dari akun terdaftar yang bisa dinilai pada periode ini.'}</td></tr>`+(SO&&!c.pending&&c.team.n?line('Seluruh tim (gabungan)<small>pembanding · bandingkan persennya</small>',c.team,'fpf-team'):'');
  const skip=SO?'':c.skipped.master+c.skipped.legacy?` Tidak dinilai: ${[c.skipped.legacy?`${nf(c.skipped.legacy)} rencana akun lama tanpa nama`:'',c.skipped.master?`${nf(c.skipped.master)} rencana Master`:''].filter(Boolean).join(' dan ')}.`:'';
  return `<div id="fpf-root"><article class="workspace-card"><div class="fpf-head"><div><h3 class="fs-h3">${SO?'Performa rencana saya':'Performa forecaster'}</h3><p class="fs-use"><b>${esc(dRange)}</b>. ${SO?'Rencana yang Anda simpan dibanding penjualan nyata, dengan gabungan seluruh tim sebagai pembanding (bandingkan persennya, karena nominal tim adalah total semua forecaster). Pakai untuk melihat outlet, produk, dan hari mana yang paling sering meleset.':'Hanya akun terdaftar (bukan Master).'} Dinilai dari versi terakhir yang disimpan sebelum hari H (00.00 WIB), dikreditkan ke yang menyimpannya.${skip}${c.pending?` Memuat ${nf(c.pending)} versi final…`:''}</p></div><div class="fpf-range"><div class="fpf-periods" role="group" aria-label="Periode">${per}</div>${dSel}${mSel}${cust}</div></div>
  ${exView()}
  <div class="fpf-scroll"><table class="fpf-table">${head('Forecaster')}<tbody>${body}</tbody></table></div>
  ${SO?'':dayTable(c)}
  ${c.rows.length&&!open?`<p class="fpf-hint">${SO?'Klik persentase akurasi atau nama Anda untuk melihat detail per outlet, produk, area, dan hari.':'Klik persentase akurasi atau nama forecaster untuk melihat detail per outlet, produk, dan area.'}</p>`:''}${detail(c)}
  <p class="fs-use"><b>Akurasi omzet</b> = rencana dan penjualan reguler dihitung dalam Rupiah (harga di rencana), dijumlah per hari untuk semua outlet yang disusun forecaster itu, lalu 100% dikurangi selisih harian dibagi omzet real. Angka kecil: + berarti rencana di atas penjualan; <b>sistem</b> = akurasi prediksi sistem pada outlet, hari, dan produk yang sama (dari rekomendasi yang tercatat saat rencana disimpan). Di rincian per outlet / produk / area, selisih dihitung per hari untuk masing-masing. <b>Total kirim → omzet real</b> = 12 kue utama yang dikirim (stok outlet + pesanan) × harga di rencana, dibanding Net Sales ESB outlet dan hari yang sama (semua menu, setelah diskon). <b>Waste</b> = sisa kue hari itu (rekap waste tim hari H atau Daily Report H+1, diambil yang lebih besar), nominal HPP, persen dari kue terjual + waste. <b>Lost sales</b> = estimasi penjualan yang hilang sejak kue habis sampai tutup (persen dari permintaan); setelah transfer memperhitungkan transfer antar-outlet. Hari yang waste atau lost-nya belum tercatat terhitung 0, jadi hari terakhir bisa bertambah setelah data masuk.</p></article></div>`;
 }
 document.addEventListener('click',e=>{
  if(e.target.closest?.('#fpf-root [data-fpf-exopen]')){exForm=true;exMsg='';window.dispatchEvent(new Event('forecast-perf-render'));return;}
  if(e.target.closest?.('#fpf-root [data-fpf-exform-cancel]')){exForm=false;exMsg='';window.dispatchEvent(new Event('forecast-perf-render'));return;}
  if(e.target.closest?.('#fpf-root [data-fpf-bkclose]')){window.__fpfBackup=null;window.dispatchEvent(new Event('forecast-perf-render'));return;}
 });
 document.addEventListener('submit',async e=>{const f=e.target.closest?.('#fpf-root [data-fpf-exform]');if(!f)return;e.preventDefault();
  const from=f.elements.from.value,to=f.elements.to.value,note=String(f.elements.note.value||'').trim().slice(0,80);
  if(!from||!to||to<from){exMsg='Isi tanggal dari dan sampai dengan benar.';window.dispatchEvent(new Event('forecast-perf-render'));return;}
  if(!confirm(`Keluarkan ${from} s.d. ${to} dari performa forecaster? Data tetap tersimpan dan bisa dilihat/dipulihkan di Pengaturan › Backup performa.`))return;
  try{await savePerfExclude([...excl(),{from,to,note,by:window.ForecastWhoAmI?.()?.name||'Master',at:new Date().toISOString()}]);exForm=false;exMsg='';}catch(err){exMsg='Belum tersimpan: '+(err?.message||'coba lagi');}
  window.dispatchEvent(new Event('forecast-perf-render'));});
 document.addEventListener('click',e=>{const t=e.target.closest?.('#fpf-root [data-fpf-period],#fpf-root [data-fpf-open],#fpf-root [data-fpf-view],#fpf-root [data-fpf-sort],#fpf-root [data-fpf-close],#fpf-root [data-fpf-op],#fpf-root [data-fpf-unit]');if(!t)return;let jump=false;if(t.dataset.fpfUnit){unit=t.dataset.fpfUnit;window.dispatchEvent(new Event('forecast-perf-render'));return;}if(t.dataset.fpfOp){opOpen=opOpen===t.dataset.fpfOp?null:t.dataset.fpfOp;window.dispatchEvent(new Event('forecast-perf-render'));return;}
  if(t.dataset.fpfPeriod){period=+t.dataset.fpfPeriod;rng=null;}else if(t.dataset.fpfOpen){open=open===t.dataset.fpfOpen?null:t.dataset.fpfOpen;jump=!!open;}if(t.dataset.fpfOpen||t.hasAttribute('data-fpf-close'))window.__fpfClosed=!open;else if(t.dataset.fpfSort)sortBy=t.dataset.fpfSort;else if(t.hasAttribute('data-fpf-close'))open=null;else{view=t.dataset.fpfView;if(view==='day')sortBy='date';else if(sortBy==='date')sortBy='worst';}
  window.dispatchEvent(new Event('forecast-perf-render'));if(jump)setTimeout(()=>document.getElementById('fpf-detail')?.scrollIntoView({behavior:'smooth',block:'start'}),60);});
 const P1=(d,n)=>window.ForecastPlanner?.shift?.(d,n)||d;
 document.addEventListener('toggle',e=>{if(e.target?.matches?.('#fpf-root [data-fpf-days]'))dayOpen=e.target.open;},true);
 document.addEventListener('click',e=>{const st=e.target.closest?.('#fpf-root [data-fpf-step]'),dy=e.target.closest?.('#fpf-root [data-fpf-day]');if(!st&&!dy)return;e.preventDefault();
  const y=P1(today(),-1);let d;if(dy)d=dy.dataset.fpfDay;else{const cur=rng?.from&&rng.from===rng.to?rng.from:rangeOf(today(),window.ForecastPlanner).to;d=P1(cur,+st.dataset.fpfStep);}if(d>y)d=y;
  rng={from:d,to:d};if(dy&&open&&view==='day')view='outlet';window.dispatchEvent(new Event('forecast-perf-render'));if(dy)setTimeout(()=>document.getElementById('fpf-root')?.scrollIntoView({behavior:'smooth',block:'start'}),60);});
 document.addEventListener('change',e=>{const el=e.target;if(!el.closest?.('#fpf-root'))return;
  if(el.matches('[data-fpf-one]')){if(el.value){rng={from:el.value,to:el.value};window.dispatchEvent(new Event('forecast-perf-render'));}return;}
  if(el.matches('[data-fpf-month]')){rng=el.value?{month:el.value}:null;window.dispatchEvent(new Event('forecast-perf-render'));return;}
  if(el.matches('[data-fpf-from],[data-fpf-to]')){const root=el.closest('#fpf-root'),f=root.querySelector('[data-fpf-from]')?.value,t=root.querySelector('[data-fpf-to]')?.value;if(f&&t&&f<=t){rng={from:f,to:t};window.dispatchEvent(new Event('forecast-perf-render'));}}});
 for(const ev of ['forecast-plans-changed','forecast-lost-daily','forecast-data-refreshed','forecast-transfer','forecast-settings-changed'])window.addEventListener(ev,()=>{if(document.getElementById('fpf-root'))rerender();});
 // Penyusun dimuat di belakang layar sesudah halaman siap (hanya peran yang bisa membuka tab ini).
 let pre=0;const prefetch=()=>{if(pre>12||!canSee())return;pre++;let c=null;try{c=collect();}catch{}if(!c)setTimeout(prefetch,5000);};
 setTimeout(prefetch,6000);
 // Dipakai Dashboard juga (owner 2026-12-02 "biar sama"): rekaman dengan baseline = versi final.
 function finalRecord(r){
  if(!r||r.revision===1)return r;const sAt=msOf0(r.savedAt);
  if(Number.isFinite(sAt)&&sAt<cutOf(r.date))return r.plan?.regular?{...r,baseline:r.plan}:r;
  const f=finals.get(r.key+'|'+r.revision);if(f===undefined){fetchFinals([r]);return r;}
  return f.p?.regular?{...r,baseline:f.p}:r;
 }
 // Ringkasan untuk /rapat (owner 2026-12-02): akurasi omzet tim vs sistem, 30 hari terakhir, versi final.
 function summary(days=30){
  const keep=[period,rng,mu];period=days;rng=null;mu='rp';
  try{const c=collect();if(!c)return null;const T=c.team,o=omS(T);
   return {from:c.from,to:c.to,pending:c.pending,acc:acc(T),sys:sysAcc(T),bias:bias(T),sysBias:o.AS>0?(o.S-o.AS)/o.AS*100:null,days:o.n,
    people:c.rows.filter(r=>omS(r.sum).A>0).map(r=>({name:personName(r.uid),acc:acc(r.sum),bias:bias(r.sum),days:omS(r.sum).n}))};}
  finally{[period,rng,mu]=keep;}
 }
 return {render,excl,savePerfExclude,finalRecord,summary};
})();
