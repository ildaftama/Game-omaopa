// Tab Stok & Transfer (owner 2026-11-26). Tahap 1: stok berjalan per 15 menit. Tahap 2: catatan transfer
// dari web (forecast-transfer.js) langsung masuk ke stok sesuai jamnya; jumlah mengikuti Daily Report bila terisi.
// Stok jual hari ini (Daily Report) = sisa kemarin - waste + kiriman +/- transfer; stok sekarang = stok
// jual - terjual ESB kumulatif. Kecepatan jual mengikuti pola per jam outlet x produk (transaksi ESB
// 1 Okt-22 Nov, dihitung sampai jam kue habis), jadi pagi/siang/sore punya bobot berbeda.
window.ForecastStock=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const nf=v=>Math.round(v||0).toLocaleString('id-ID');
 const rp=v=>{const n=Math.abs(v||0);if(n>=1e6)return 'Rp'+(v/1e6).toLocaleString('id-ID',{maximumFractionDigits:1})+' jt';if(n>=1e3)return 'Rp'+nf(v/1e3)+' rb';return 'Rp'+nf(v);};
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
 const nowHour=()=>{const p=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date()).split(':').map(Number);return p[0]%24+p[1]/60;};
 const hm=h=>{const m=Math.round(h*60);return `${String(Math.floor(m/60)).padStart(2,'0')}.${String(m%60).padStart(2,'0')}`;};
 const toH=t=>{const [a,b]=String(t).split(':').map(Number);return a+b/60;};
 const LABELS=['Ogura Cheese','Ogura Choco','Malmil Cheese','Malmil Choco','Malmil Cheese Less Sugar','Malmil Choco Less Sugar','Mini Ogura','Chiffon Keju','Chiffon Ekstra Keju','Chiffon Butter','Chiffon Kurma','Chiffon Lite Ekstra Keju','Chiffon Lite Keju','Roti Sosis','Roti Abon','Roti Coklat','Roti Coklat Keju','Roti Coklat Pisang','Roti Vanilla','Sweet Layer 150 ml','Sweet Layer 300 ml','Sweet Layer Tiramisu','Thermal Bag Kuning','Thermal Bag Biru'];
 const SHORT=['Ogura Ch','Ogura Co','Malmil Ch','Malmil Co','Malmil Ch LS','Malmil Co LS','Mini','Chif Keju','Chif EK','Chif Butter','Chif Kurma','Lite EK','Lite Keju','Roti Sosis','Roti Abon','Roti Coklat','Roti C.Keju','Roti C.Pisang','Roti Vanilla','Layer 150','Layer 300','Tiramisu','TB Kuning','TB Biru'];
 const FAM=[0,0,1,1,1,1,2,3,3,3,3,4,4,5,5,5,5,5,5,6,6,6,7,7],FAMS=['Ogura','Malmil','Mini','Chiffon','Lite','Roti','Sweet Layer'],FAM_NET=['Ogura','Malmil','Mini','Chiffon','Lite','Roti','Ogura'];
 const GROUPS=[['all','Semua produk',null],['ogura','Ogura',[0]],['malmil','Malmil',[1]],['mini','Mini',[2]],['chiffon','Chiffon',[3,4]],['roti','Roti',[5]],['layer','Sweet Layer',[6]],['bag','Thermal bag',[7]]];
 const MALMIL=new Set([2,3,4,5]),NO_SALES=new Set([10]),BAG=new Set([22,23]); // thermal bag (owner 2026-12-14): hanya stok, tanpa estimasi habis/lost
 const PRICE=['Ogura Cheese','Ogura Chocolate','Malmil Cheese','Malmil Chocolate','Malmil Cheese Less Sugar','Malmil Chocolate Less Sugar','Mini Ogura - Cheese','Cisfon - Keju','Cisfon - Ekstra Keju','Cisfon - Butter',null,'Cisfon Lite - Ekstra Keju','Cisfon Lite - Keju','Roti Sosis','Roti Abon','Roti Coklat','Roti Coklat Keju','Roti Pisang Coklat','Roti Vanilla',null,null,null,null,null];
 // Harga jual: harga realisasi outlet (4 produk utama), selain itu harga acuan Dashboard (PRICE_REFS).
 const REF=[0,0,0,0,0,0,57000/9,33000,34000,34000,0,19000,18000,6500,7000,6000,6000,6000,6000,14000,25000,40000,0,0],SAME=[0,1,2,3,2,3];
 const priceOf=(prices,id,lab)=>(lab<6?prices[id]?.[PRICE[SAME[lab]]]?.price:0)||REF[lab]||0;
 // PRIOR_W 1,0: kalibrasi 1-26 Nov (uji balik semua hari, 11.813 kasus) -> bias -2%.
 const OPEN=8,CLOSE=20,PRIOR_W=1,KURANG=.8,STALE_MIN=40;
 const ST={habis:['Habis','habis'],kurang:['Kurang stok','kurang'],normal:['Normal','normal'],over:['Over stok','over'],na:['Belum terbaca','na'],baru:['Produk baru','baru'],pos:['Belum pasti','pos']};
 const state={view:'stok',area:'all',group:'all',status:null,outlet:null,hDay:null};try{const v=JSON.parse(localStorage.getItem('omaopa-stock-ui')||'{}');for(const k of ['view','area','group'])if(typeof v[k]==='string')state[k]=v[k];}catch{}
 const remember=()=>{try{localStorage.setItem('omaopa-stock-ui',JSON.stringify({view:state.view,area:state.area,group:state.group}));}catch{}};let selected='__all__',baseCache=null;
 const name=id=>window.OUTLET_INTELLIGENCE?.outlets?.[id]?.name||id;
 const weekend=d=>{const w=new Date(d+'T00:00:00Z').getUTCDay();return w===0||w===6;};
 // Pola per jam: 12 slot 08-19. Fallback pola jaringan per keluarga produk, lalu rata.
 function profile(id,lab,d){
  // Owner 2026-11-26: pola harus unik per outlet, tanpa meminjam data outlet lain atau dipukul rata.
  // Outlet x produk tanpa riwayat cukup (< 20 hari) = produk baru: tampilkan stok saja.
  const P=window.ForecastHourProfile,ty=weekend(d)?1:0,p=P?.outlets?.[id]?.[lab]?.[ty];
  return Array.isArray(p)&&p.length===CLOSE-OPEN?p:null;
 }
 const cum=(p,h)=>{if(h<=OPEN)return 0;if(h>=CLOSE)return 1;let s=0;const i=Math.floor(h-OPEN);for(let k=0;k<i;k++)s+=p[k];return Math.min(1,s+p[i]*(h-OPEN-i));};
 // Jam ketika penjualan kumulatif mencapai bagian `target` dari permintaan sehari.
 const atShare=(p,target)=>{if(target<=0)return OPEN;let s=0;for(let k=0;k<p.length;k++){if(s+p[k]>=target)return OPEN+k+(p[k]>0?(target-s)/p[k]:0);s+=p[k];}return CLOSE;};
 // Permintaan normal sehari dari Daily Report 28 hari terakhir, jenis hari sama. Hari habis dinaikkan
 // 15% karena penjualannya terpotong; ini hanya titik awal, setelah jualan berjalan kecepatan hari ini
 // makin dominan.
 function baselines(){
  const S=window.STOCK_DAILY,key=(S?.updatedAt||'')+today();if(baseCache?.key===key)return baseCache.map;
  const t=today(),from=new Date(Date.parse(t+'T00:00:00Z')-28*864e5).toISOString().slice(0,10),raw=new Map();
  for(const [d,day] of Object.entries(S?.days||{})){if(d>=t||d<from)continue;const we=weekend(d);
   for(const [id,cells] of Object.entries(day))for(const [k,v] of Object.entries(cells)){if(v[5]!==1)continue;const sell=v[0]-(v[6]||0);if(sell<=0)continue;const sold=Math.max(0,sell-v[4]),val=v[4]<=0?sold*1.15:sold;
    for(const m of [`${id}|${k}|${we}`,`${id}|${k}|*`]){if(!raw.has(m))raw.set(m,[]);raw.get(m).push(val);}}}
  const map=new Map();for(const [m,a] of raw)map.set(m,{mean:a.reduce((x,y)=>x+y,0)/a.length,n:a.length});
  baseCache={key,map};return map;
 }
 function prior(id,lab,d,sell){const b=baselines(),x=b.get(`${id}|${lab}|${weekend(d)}`),y=b.get(`${id}|${lab}|*`);if(x&&x.n>=3)return x.mean;if(y&&y.n>=3)return y.mean;return null;}
 // Gabungan transfer Daily Report (tanpa jam) dan catatan web (berjam). Owner 2026-11-26: jumlah mengikuti
 // Daily Report bila sudah terisi, jam mengikuti web. Tanpa catatan web, transfer Daily Report dianggap pagi.
 function mergeTf(W,tin,tout){
  const out=[];
  for(const [dr,sg] of [[tin,1],[tout,-1]]){
   const w=W.filter(e=>Math.sign(e.d)===sg),ws=w.reduce((s,e)=>s+Math.abs(e.d),0);
   if(dr>0&&!ws)out.push({h:OPEN,d:sg*dr,src:'daily'});
   else if(dr>0)w.forEach(e=>out.push({h:e.h,d:e.d*dr/ws,src:'both'}));
   else w.forEach(e=>out.push({h:e.h,d:e.d,src:'web'}));
  }
  return out.sort((a,b)=>a.h-b.h);
 }
 // Owner 2026-11-30: sebelum Daily Report terisi, kiriman sementara = rencana forecaster tanggal itu (versi
 // terakhir, reguler + pesanan). 16-30 Nov rencana = kiriman Daily Report pada 93% sel (97% selisih <=2 pcs,
 // total selisih 0,3%). Begitu Daily Report outlet itu berisi kiriman, angka Daily Report yang dipakai.
 const PLAN_LAB=[0,1,2,3,6,6,6,7,8,9,11,12];
 function planRec(id,d){const c=window.ForecastPlanCloud;let r=null;for(const x of (c?.allRecords||c?.records||[]))if(!x.deleted&&x.outlet===id&&x.date===d&&(!r||(x.revision||0)>(r.revision||0)))r=x;return r;}
 const byLab=arr=>{const out={};(arr||[]).forEach((q,i)=>{const l=PLAN_LAB[i];if(l!=null&&q>0)out[l]=(out[l]||0)+q;});return out;};
 // Owner (aturan demand vs pesanan): penjualan ESB termasuk pengambilan pesanan. Untuk laju jual, habis,
 // dan lost, pesanan hari itu dikeluarkan dari terjual; bila rencana forecaster memasukkan pesanan ke
 // kiriman DAN kiriman melebihi rencana reguler (kue pesanan ikut di kiriman outlet), bagian itu juga
 // dikeluarkan dari stok jual. Pesanan yang dikirim terpisah (kiriman = reguler saja) tidak mengurangi stok.
 function todayOrders(id,d){const r=(window.PcsPanels?.data?.()?.orders?.days||[]).find(x=>x.date===d&&x.id===id);if(!r)return null;const o=byLab(r.qty);(r.sl||[]).forEach((q,i)=>{if(q>0)o[SL_LAB[i]]=(o[SL_LAB[i]]||0)+q;});return o;}
 // Sweet Layer di rencana tim (produk lain) -> label stok; pesanan Sweet Layer diperlakukan seperti kue inti.
 const SL_LAB=[19,20,21],labOfItem=n=>{const l=LABELS.indexOf(String(n||'').trim());if(l>=0)return l;const i=window.ForecastCsOrders?.slIndex?.(n);return i==null?-1:SL_LAB[i];};
 const ciLab=(items,key)=>{const out={};for(const it of items||[]){const l=labOfItem(it.name),v=Number(it[key])||0;if(l>=19&&l<=21&&v>0)out[l]=(out[l]||0)+v;}return out;};
 function planKirim(id,d){
  const r=planRec(id,d);
  const pl=r?.plan;if(!pl)return null;const out={};
  (pl.regular||[]).forEach((q,i)=>{const l=PLAN_LAB[i],v=(q||0)+(pl.orders?.[i]||0);if(l!=null&&v>0)out[l]=(out[l]||0)+v;});
  for(const it of pl.customItems||[]){const l=labOfItem(it.name),v=(it.regular||0)+(it.orders||0);if(l>=0&&v>0)out[l]=(out[l]||0)+v;}
  return Object.keys(out).length?out:null;
 }
 // Pesanan dadakan (owner 2026-12-09): pesanan untuk tanggal d yang masuk SETELAH rencana tim disimpan =
 // pesanan tercatat sekarang (sheet PESANAN + POS CS) dikurangi pesanan di rencana terakhir. Kue untuk pesanan ini
 // diambil dari stok reguler yang sudah dikirim, jadi tidak boleh dijual (mengurangi stok jual hari itu).
 function dadakan(d){
  const out=[];
  for(const r of (window.PcsPanels?.data?.()?.orders?.days||[])){if(r.date!==d)continue;const rec=planRec(r.id,d);if(!rec?.plan)continue;const pl=rec.plan,items=[];let pcs=0,val=0;
   (r.qty||[]).forEach((q,p)=>{const x=Math.max(0,(q||0)-(pl.orders?.[p]||0));if(!x||PLAN_LAB[p]==null)return;const pr=Number(pl.prices?.[p]?.value)||0;items.push({p,lab:PLAN_LAB[p],name:window.ForecastProducts?.core?.()?.[p]?.label||LABELS[PLAN_LAB[p]],q:x,rp:x*pr});pcs+=x;val+=x*pr;});
   if(pcs)out.push({id:r.id,date:d,items,pcs,rp:val,savedAt:rec.savedAt?.toMillis?.()||null});}
  return out.sort((a,b)=>b.pcs-a.pcs);
 }
 // Titipan pesanan (owner 2026-12-19, kasus UDINUS 19 Des: 127 Chiffon Ekstra Keju dikirim, rencana 7, karena pesanan 300
 // untuk 20 Des dikirim sebagian lebih awal). Kiriman Daily Report di atas rencana tim pada outlet × kue yang punya pesanan
 // 1–2 hari ke depan = titipan untuk pesanan itu (paling banyak sebesar pesanannya), bukan stok jual. Dialokasikan ke
 // pesanan terdekat dulu. Hari pengambilan, titipan kemarin ikut dikeluarkan dari stok jual (sudah dipesan).
 const addD1=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const TIT_MIN=3;
 function drKirimOf(id,d){const L=window.ForecastStockLive;const day=L&&L.date===d?L.daily?.[id]:window.STOCK_DAILY?.days?.[d]?.[id];if(!day||!Object.values(day).some(x=>x?.[1]>0))return null;const o={};for(const [k,x] of Object.entries(day))if(x?.[1]>0)o[+k]=x[1];return o;}
 function titOf(id,d0){
  const K=drKirimOf(id,d0),P=planKirim(id,d0);if(!K||!P)return {};const out={},rem={};
  const DD=dadByLab(id,d0);   // pesanan dadakan hari itu yang ikut dikirim bukan titipan
  for(const [l,k] of Object.entries(K)){const ex=k-(P[l]||0)-(DD[l]||0);if(ex>=TIT_MIN)rem[l]=ex;}
  if(!Object.keys(rem).length)return {};
  for(const n of [1,2]){const d=addD1(d0,n),O=todayOrders(id,d)||{};for(const l of Object.keys(rem)){const q=Math.min(rem[l],O[l]||0);if(q>=TIT_MIN){const e=out[l]||(out[l]={q:0,to:{}});e.q+=q;e.to[d]=(e.to[d]||0)+q;rem[l]-=q;}}}
  return out;}
 // Daftar titipan dikirim pada tanggal d0 (untuk Stok & Transfer dan Buat forecast).
 function titipan(d0){const out=[];const ids=new Set([...Object.keys(window.STOCK_DAILY?.days?.[d0]||{}),...Object.keys(window.ForecastStockLive?.date===d0?window.ForecastStockLive.daily||{}:{})]);
  for(const id of ids){const t=titOf(id,d0);for(const [l,e] of Object.entries(t))for(const [d,q] of Object.entries(e.to))out.push({id,lab:+l,name:LABELS[+l],q,sent:d0,for:d,ord:(todayOrders(id,d)||{})[l]||0,kirim:drKirimOf(id,d0)?.[l]||0,plan:planKirim(id,d0)?.[l]||0});}
  return out.sort((a,b)=>b.q-a.q);}
 function dadByLab(id,d){const o=dadakan(d).find(x=>x.id===id),m={};for(const it of o?.items||[])m[it.lab]=(m[it.lab]||0)+it.q;return m;}
 // Sisa kemarin bila baris Daily Report hari ini belum ada: stok akhir kemarin (hanya bila tercatat lengkap).
 function prevEnd(id,lab,d){const y=new Date(Date.parse(d+'T00:00:00Z')-864e5).toISOString().slice(0,10),x=window.STOCK_DAILY?.days?.[y]?.[id]?.[lab];return x&&x[5]===1?x[4]||0:0;}
 // Keterangan saat kursor di sel stok (owner 2026-12-18): stok awal & asalnya, bukan hanya nama produk.
 function tipStok(it){const n=v=>Math.round(v||0).toLocaleString('id-ID'),tf=Math.round(it.tf||0),kir=Math.max(0,Math.round((it.sell||0)-(it.old||0)-tf));
  const aw=Math.round(it.old||0)+kir,L=[`${LABELS[it.lab]} · ${it.bag?'Kemasan':ST[it.st]?.[0]||''}`,`Stok awal: ${n(aw)} pcs (sisa kemarin ${n(it.old)}${it.oldPending?', belum dikurangi waste pagi':''} + kiriman ${n(kir)})`];
  if(tf)L.push(`Transfer ${tf>0?'masuk +':'keluar −'}${n(Math.abs(tf))} → stok jual ${n(it.sell)} pcs`);L.push(it.st==='pos'?`Penjualan belum masuk ESB (terbaca ${n(it.sold)}) · sisa ${it.unsync!=null?'±'+n(it.left)+' (perkiraan)':'belum pasti'}`:`Terjual ${n(it.sold)} · sisa ${n(Math.max(0,it.left))}`);
  if(it.ord)L.push(`Pesanan ${n(it.ord)} pcs (tidak termasuk stok jual)`);
  if(it.titIn)L.push(`Titipan kemarin untuk pesanan hari ini: ${n(it.titIn)} pcs (tidak termasuk stok jual)`);
  if(it.tit)L.push(`Titipan pesanan ${Object.entries(it.titTo||{}).map(([d,q])=>`${dShort(d)} ${n(q)}`).join(', ')} pcs (dikirim lebih awal, tidak termasuk stok jual)`);return L.join('\n');}
 const dShort=d=>new Date(d+'T12:00:00+07:00').toLocaleDateString('id-ID',{weekday:'short',day:'numeric',month:'short',timeZone:'Asia/Jakarta'});
 // Owner 2026-12-22 (kasus Jakal UII): penjualan outlet belum masuk ESB (POS belum mengirim data), terbaca 0 dari pagi,
 // sehingga stok tampak utuh padahal sudah habis dan outlet itu malah disarankan jadi pengirim transfer.
 // Dikenali bila total terjual tidak bertambah >= 1,5 jam padahal menurut pola jual outlet itu (dibatasi stok yang masih ada)
 // seharusnya sudah laku >= 12 pcs. Uji 22 Des: Jakal 21 pcs, 27 outlet lain paling tinggi 9 pcs.
 const POS_MIN=12,POS_HOURS=1.5;
 function posGap(id,items,snaps,d){
  let h0=OPEN,pv=0,ref=null,lastH=null;
  for(const sn of snaps){const v=sn.s[id];if(!v)continue;lastH=sn.h;const t=v.slice(0,22).reduce((a,b)=>a+(b||0),0);if(t!==pv){pv=t;h0=sn.h;ref=v;}}
  if(lastH==null||lastH-h0<POS_HOURS)return null;
  let exp=0;for(const it of items){if(!(it.d0>0)||it.bag)continue;const p=profile(id,it.lab,d);if(!p)continue;const st=Math.max(0,it.sell-Math.max(0,(ref?.[it.lab]||0)-(it.ord||0)));exp+=Math.min(st,it.d0*Math.max(0,cum(p,lastH)-cum(p,h0)));}
  return exp>=POS_MIN?{since:pv>0?h0:null,lastH,exp}:null;}
 // Sisa stok outlet itu = perkiraan (pola jual sejak data terakhir); tidak dihitung habis/lost/over dan tidak ikut saran transfer.
 function posApply(id,items,g,now,d){
  for(const it of items){if(it.bag||it.st==='na'||it.st==='habis')continue;const p=profile(id,it.lab,d);it.leftEsb=it.left;
   if(it.d0>0&&p){const h0=g.since??OPEN;it.unsync=Math.min(Math.max(0,it.left),it.d0*Math.max(0,cum(p,now)-cum(p,h0)));it.left=Math.max(0,it.left-it.unsync);it.demand=it.d0;it.rest=it.d0*(1-cum(p,now));it.rate=it.d0*(p[Math.min(p.length-1,Math.max(0,Math.floor(now-OPEN)))]||0);}
   it.st='pos';it.at=null;it.gaps=[];for(const k of ['lostNow','lostDay','short','extra','over'])delete it[k];}}
 function compute(){
  const L=window.ForecastStockLive,d=today();
  if(!L||L.date!==d)return {ok:false,reason:L?'Belum ada tarikan hari ini.':'Data stok berjalan belum tersedia.'};
  const snaps=(L.snaps||[]).map(s=>({h:toH(s.t),s:s.s})).sort((a,b)=>a.h-b.h),last=snaps.at(-1),now=Math.min(Math.max(nowHour(),OPEN),CLOSE),prices=window.FORECAST_REALIZED_PRICES?.outlets||{};
  const webEv=new Map(),addEv=(id,lab,h,q)=>{const k=id+'|'+lab;if(!webEv.has(k))webEv.set(k,[]);webEv.get(k).push({h,d:q});};
  for(const t of (window.ForecastTransferLog?.list?.()||[]))if(t.date===d){const h=Math.min(Math.max(toH(t.time),OPEN),now);for(const [k,q] of Object.entries(t.items||{})){addEv(t.from,+k,h,-q);addEv(t.to,+k,h,+q);}}
  const ids=new Set([...Object.keys(L.daily||{}),...snaps.flatMap(s=>Object.keys(s.s))]),outlets=[];
  for(const id of ids){
   const dr=L.daily?.[id]||null,drKirim=!!dr&&Object.values(dr).some(x=>x[1]>0),plan=drKirim?null:planKirim(id,d);
   let day=dr;if(plan){day={};for(let l=0;l<LABELS.length;l++){const x=dr?.[l],a=x?x[0]:prevEnd(id,l,d);if(x||a>0||plan[l])day[l]=[a,plan[l]||0,x?.[2]||0,x?.[3]||0,x?.[4]||0,x?.[5]??null];}}
   const O=todayOrders(id,d),TT=titOf(id,d),TY=titOf(id,addD1(d,-1)),PR0=planRec(id,d)?.plan,PO={...byLab(PR0?.orders),...ciLab(PR0?.customItems,'orders')},PG={...byLab(PR0?.regular),...ciLab(PR0?.customItems,'regular')},DAD=PR0?dadByLab(id,d):{};
   const soldNow=[...snaps].reverse().find(s=>s.s[id])?.s[id]||null,wasteIn=!!day&&Object.values(day).some(x=>x[4]>0||x[5]!=null),items=[],pendX=[];
   for(let lab=0;lab<LABELS.length;lab++){
    const x=day?.[lab],ord=O?.[lab]||0,W=webEv.get(id+'|'+lab)||[];let S=Math.max(0,(soldNow?.[lab]||0)-ord);if(!x&&!S&&!ord&&!W.length)continue;
    const [awal,kirim,tfIn,tfOut,waste]=x||[0,0,0,0,0],old=wasteIn?Math.max(0,awal-waste):MALMIL.has(lab)?0:awal,ev=mergeTf(W,tfIn,tfOut),inK=Math.min(ord,PO[lab]||0,Math.max(0,kirim-(PG[lab]||0))),dad=Math.min(DAD[lab]||0,ord),tit=TT[lab]?.q||0,titIn=Math.min(TY[lab]?.to?.[d]||0,Math.max(0,ord-inK-dad)),base=old+kirim-inK-dad-tit-titIn,sell=base+ev.reduce((s,e)=>s+e.d,0);
    if(sell+dad<=0&&!S){const r=soldNow?.[lab]||0;if(ord-r>=8)pendX.push({lab,q:ord-r,price:priceOf(prices,id,lab)});continue;}   // produk khusus pesanan yang belum diambil
    const p=profile(id,lab,d),D0=prior(id,lab,d,sell),it={lab,sell,old,oldPending:!wasteIn&&!MALMIL.has(lab)&&awal>0,kirim,tf:sell-base,ev,sold:S,left:sell-S,noSales:NO_SALES.has(lab),bag:BAG.has(lab),noDaily:!x,planKirim:!!plan,ord,dad,tit,titTo:TT[lab]?.to||null,titIn};
    // Jam habis: tarikan pertama dengan stok <= 0, diambil titik tengah dari tarikan sebelumnya.
    if(it.bag||it.noSales||it.noDaily||!p||!D0){{const r=soldNow?.[lab]||0,t=Math.min(ord,r);it.sold=r-t;it.ordTaken=t;it.ordPend=ord-t>=8?ord-t:0;}it.st=it.bag||it.noSales||it.noDaily?'na':'baru';it.price=priceOf(prices,id,lab);items.push(it);continue;}
    // Owner 2026-11-26: stok bisa habis lalu terisi lagi oleh transfer. Lost hanya dihitung selama stok kosong.
    const stockAt=(h,v)=>base+ev.reduce((s,e)=>s+(e.h<=h?e.d:0),0)-Math.max(0,v-ord),gaps=[];let hAt=null,start=null,first=null,prev=OPEN;
    for(const s of snaps){const v=s.s[id]?.[lab];if(v==null)continue;const st=stockAt(s.h,v);
     if(st<=0&&start==null){start=(prev+s.h)/2;first=prev===OPEN?s.h:null;}
     else if(st>0&&start!=null){const inn=ev.find(e=>e.d>0&&e.h>prev-1e-9&&e.h<=s.h);gaps.push([start,Math.max(start,inn?inn.h:(prev+s.h)/2)]);start=null;first=null;}
     prev=s.h;}
    // Owner 2026-12-16 (Ambarawa): pesanan dadakan > kiriman -> stok jual <= 0 sejak buka. Dulu jam habis kosong
    // (tampil 00.00) & lost terhitung dobel. Sekarang dianggap habis sejak buka.
    if(sell<=0&&it.left<=0){hAt=OPEN;it.noStock=true;gaps.length=0;}
    else if(it.left<=0){hAt=start??(last?.h||now);if(start!=null&&first)it.before=first;}
    else if(start!=null){const inn=ev.find(e=>e.d>0&&e.h>prev-1e-9);gaps.push([start,Math.max(start,inn?inn.h:now)]);}
    const gapSh=gaps.reduce((s,[g0,g1])=>s+cum(p,g1)-cum(p,g0),0);it.gaps=gaps;
    // Borongan (owner 2026-12-02): pembelian besar non-pesanan bukan traffic alami. Per selang tarikan (15 mnt),
    // kenaikan terjual yang jauh di atas laju normal (>= 8 pcs dan > 5x perkiraan + 4) dianggap borongan;
    // kelebihannya (di atas 2x perkiraan) dikeluarkan dari laju permintaan, setelah dikurangi pesanan tercatat
    // (pesanan yang diambil juga tampak sebagai lonjakan dan sudah dikeluarkan lewat `ord`). Stok tetap berkurang.
    // Owner 2026-12-04: pesanan baru tercatat di ESB SAAT DIAMBIL (cek 4 Des: 26 pcs muncul 09.38, 40 pcs 10.38).
    // Lonjakan juga dihitung dari jam buka ke tarikan pertama (pesanan yang diambil sebelum tarikan pertama).
    // Pesanan yang sudah diambil = min(pesanan, total lonjakan); sisanya = pesanan belum diambil (ordPend) --
    // tidak dikurangkan dari terjual (dulu terjual organik jadi terlalu kecil) & ditambahkan di estimasi tutup.
    let bulk=0,spk=0,spkAll=0;{let pv=0,ph=OPEN;for(const sn of snaps){const v=sn.s[id]?.[lab];if(v==null)continue;const inc=v-pv,exp=D0*Math.max(0,cum(p,sn.h)-cum(p,ph));if(inc>=8&&inc>5*exp+4){spk+=inc-Math.ceil(2*exp);spkAll+=inc;}pv=v;ph=sn.h;}}
    // sisa < 8 pcs tidak terdeteksi sebagai lonjakan -> dianggap sudah diambil (cara lama)
    const raw=soldNow?.[lab]||0;let taken=Math.min(ord,spkAll,raw);if(ord-taken<8)taken=Math.min(ord,raw);S=Math.max(0,raw-taken);it.sold=S;it.left=sell-S;it.ordTaken=taken;it.ordPend=Math.max(0,ord-taken);
    bulk=Math.max(0,Math.min(S,spk-taken));it.bulk=bulk;
    const Sorg=S-bulk;
    const cAt=Math.max(0,(hAt!=null?cum(p,hAt):cum(p,now))-gapSh),a=PRIOR_W*D0,Dd=(Math.min(Sorg,Math.max(sell-bulk,0))+a)/(cAt+a/D0),gapLost=Dd*gapSh;
    it.demand=Dd;it.d0=D0;it.rate=Dd*(p[Math.min(p.length-1,Math.max(0,Math.floor(now-OPEN)))]||0);it.price=priceOf(prices,id,lab);
    const rest=Dd*(1-cum(p,now));it.rest=rest;it.lastSlot=Dd*(p[p.length-1]||0);
    if(it.left<=0){it.st='habis';it.at=hAt;it.lostNow=gapLost+Math.max(0,Dd*(cum(p,now)-cum(p,hAt)));it.lostDay=gapLost+Math.max(0,Dd*(1-cum(p,hAt)));it.over=it.left<0?-it.left:0;}
    else if(it.left<rest*KURANG&&rest-it.left>=1){it.st='kurang';it.at=atShare(p,cum(p,now)+it.left/Dd);it.short=rest-it.left;}
    else if(it.left-rest>=Math.max(3,rest*.3)){it.st='over';it.extra=it.left-rest;}
    else it.st='normal';
    if(it.st!=='habis'&&gapLost>0){it.lostNow=gapLost;it.lostDay=gapLost;}
    items.push(it);
   }
   // Umur Sweet Layer (owner 2026-12-15): peringatan saat umur 4 hari (hari ke-5 = terakhir, lalu waste).
   // Daily Report mencatat stok per baris umur; yang terjual hari ini dianggap mengambil yang paling tua dulu.
   for(const it of items){const ag=dr?.[it.lab]?.[6];if(!Array.isArray(ag))continue;const raw=soldNow?.[it.lab]||0,a5=Math.max(0,(ag[4]||0)-raw),a4=Math.max(0,(ag[3]||0)+(ag[4]||0)-raw)-a5;if(a4+a5>0){it.age4=a4;it.age5=a5;}}
   const pos=posGap(id,items,snaps,d);if(pos)posApply(id,items,pos,now,d);
   if(items.length)outlets.push({id,items,pendX,day:!!day,wasteIn,planKirim:!!plan,pos});
  }
  return {ok:true,asOf:L.asOf,dailyAt:L.dailyAt,lastH:last?.h,outlets,now};
 }
 function areaList(){
  const api=window.ForecastTopdown?.areas?.(),list=[];
  for(const a of api?.CLUSTERS||[])list.push({key:a.name,title:a.name,ids:a.ids,centers:a.centers||[]});
  if(api?.STAND_ALONE?.length)list.push({key:'Stand Alone',title:'Stand Alone',ids:api.STAND_ALONE,centers:[]});
  return list;
 }
 // Kelompok per area untuk daftar panjang (owner 2026-11-30): urutan area sama dengan filter Area; outlet
 // masuk ke area tempat ia jadi anggota/Center pertama kali; Center diberi tanda.
 function areaGroups(list,idOf){const out=[],used=new Set();
  for(const a of areaList()){const items=list.filter(x=>{if(used.has(x))return false;const id=idOf(x);return a.ids.includes(id)||a.centers.includes(id);});items.forEach(x=>used.add(x));if(items.length)out.push({key:a.key,title:a.title,centers:a.centers,items});}
  const rest=list.filter(x=>!used.has(x));if(rest.length)out.push({key:'Lainnya',title:'Lainnya',centers:[],items:rest});return out;}
 const outletTag=(id,centers)=>`${esc(name(id))}${centers?.includes(id)?' <i class="st-ctag">Center</i>':''}`;
 // Satu area = blok lipat berisi tabel; area pertama terbuka.
 const areaBlock=(g,i,summary,table)=>`<details class="ap-area"${i===0?' open':''}><summary><b>${esc(g.title)}</b><span>${summary}</span></summary><div class="st-scroll">${table}</div></details>`;
 const inGroup=lab=>{const g=GROUPS.find(x=>x[0]===state.group);return !g?.[2]||g[2].includes(FAM[lab]);};
 const pill=(st,txt)=>`<b class="st-pill ${ST[st][1]}">${txt||ST[st][0]}</b>`;
 function cellText(it){
  if(it.age4||it.age5)return cellText1(it).replace('</small>',` · <b class="st-agec">${nf((it.age4||0)+(it.age5||0))} umur ${it.age5?'5':'4'} hr</b></small>`);
  return cellText1(it);
 }
 function cellText1(it){
  if(it.dad>0)return cellText0(it).replace('</small>',` · <b class="st-dadc">${nf(it.dad)} dipesan</b></small>`);
  return cellText0(it);
 }
 function cellText0(it){
  if(it.st==='habis')return `<strong>0</strong><small>${it.noStock?'kosong sejak buka':`habis ${it.before?'< '+hm(it.before):hm(it.at)}`}</small>`;
  if(it.st==='kurang')return `<strong>${nf(it.left)}</strong><small>habis ±${hm(it.at)}</small>`;
  if(it.st==='over')return `<strong>${nf(it.left)}</strong><small>sisa ±${nf(it.extra)}</small>`;
  if(it.st==='baru')return `<strong>${nf(Math.max(0,it.left))}</strong><small>produk baru</small>`;
  if(it.st==='pos')return it.unsync!=null?`<strong>±${nf(it.left)}</strong><small>perkiraan</small>`:`<strong>≤${nf(Math.max(0,it.left))}</strong><small>belum pasti</small>`;
  if(it.st==='na')return `<strong>${nf(Math.max(0,it.left))}</strong><small>${it.bag?'sisa stok':it.noSales?'jual tdk terbaca':'tanpa Daily'}</small>`;
  return `<strong>${nf(it.left)}</strong><small>cukup</small>`;
 }
 function detail(o){
  const rows=o.items.filter(it=>inGroup(it.lab)).map(it=>{const why=it.st==='pos'?`Penjualan belum masuk ESB. Stok ${nf(it.sell)} pcs${it.unsync!=null?`, menurut pola jual seharusnya sudah laku ±${nf(it.unsync)} pcs`:''}. Tanyakan sisa sebenarnya ke outlet.`:it.st==='habis'?`${it.noStock?`Tidak ada stok untuk dijual sejak buka: kiriman ${nf(it.kirim)} pcs${it.dad?`, ${nf(it.dad)} pcs disisihkan untuk pesanan dadakan`:''}.`:it.before?`Sudah habis saat tarikan pertama ${hm(it.before)}; jam pastinya belum terekam, diperkirakan ±${hm(it.at)}.`:`Habis sekitar ${hm(it.at)}.`} Lost sejauh ini ±${nf(it.lostNow)} pcs${it.price?` (${rp(it.lostNow*it.price)})`:''}, sampai tutup ±${nf(it.lostDay)} pcs.${it.over?` Terjual ${nf(it.over)} pcs melebihi stok tercatat: cek transfer masuk yang belum dicatat.`:''}`:it.st==='kurang'?`Diperkirakan habis sekitar ${hm(it.at)}, kurang ±${nf(it.short)} pcs sampai tutup.`:it.st==='over'?`Diperkirakan sisa ±${nf(it.extra)} pcs saat tutup.`:it.st==='baru'?'Produk baru di outlet ini, menunggu data untuk estimasi penjualan. Sementara hanya ditampilkan stoknya.':it.st==='na'?(it.bag?'Kemasan: hanya stok (stok jual hari ini dikurangi terjual di ESB), tanpa estimasi habis atau lost.':it.noSales?'Penjualan produk ini belum terbaca dari ESB.':'Belum ada di Daily Report hari ini.'):'Stok cukup sampai tutup.';
   const tfTxt=it.ev?.length?` Transfer hari ini: ${it.ev.map(e=>`${e.d>0?'+':'−'}${nf(Math.abs(e.d))}${e.src==='daily'?' (Daily Report)':` jam ${hm(e.h)}`}`).join(', ')}.`:'';
   const gapTxt=it.gaps?.length?` Sempat kosong ${it.gaps.map(([a,b])=>`±${hm(a)}–${hm(b)}`).join(', ')} sebelum transfer masuk.`:'';
   const ageTxt=it.age4||it.age5?` <b class="st-agew">Umur stok: ${it.age5?`${nf(it.age5)} pcs hari ke-5 (hari terakhir, besok jadi waste)`:''}${it.age5&&it.age4?' dan ':''}${it.age4?`${nf(it.age4)} pcs umur 4 hari`:''}, jual duluan.</b>`:'';
   const why2=why+ageTxt+gapTxt+tfTxt+(it.st!=='habis'&&it.lostNow>0?` Lost saat kosong ±${nf(it.lostNow)} pcs${it.price?` (${rp(it.lostNow*it.price)})`:''}.`:'');
   return `<tr><th scope="row">${esc(LABELS[it.lab])}</th><td>${pill(it.st,it.bag?'Kemasan':null)}</td><td>${nf(it.sell)}${it.old?`<small>${it.oldPending?'termasuk ':''}${nf(it.old)} kemarin</small>`:''}${it.planKirim&&it.kirim?`<small>kiriman ${nf(it.kirim)} dari rencana</small>`:''}</td><td>${nf(it.sold)}${it.ord?`<small>pesanan ${nf(it.ord)} tidak dihitung</small>`:''}</td><td><b>${it.st==='pos'?(it.unsync!=null?'±':'≤'):''}${nf(Math.max(0,it.left))}</b></td><td>${it.st==='habis'||it.st==='baru'||it.bag?'—':`${(it.rate||0).toLocaleString('id-ID',{maximumFractionDigits:1})}/jam`}</td><td>${it.st==='baru'||it.bag?'—':nf(it.rest)}</td><td class="st-why">${why2}</td></tr>`;}).join('');
  return `<div class="st-detail"><table><thead><tr><th>Produk</th><th>Status</th><th>Stok jual hari ini</th><th>Terjual</th><th>Sisa</th><th>Laju sekarang</th><th>Perkiraan laku s.d. tutup</th><th>Keterangan</th></tr></thead><tbody>${rows}</tbody></table>${o.wasteIn?'':'<p class="st-note">Kolom waste hari ini belum diisi. Sisa kemarin Malmil dianggap dibuang; sisa kemarin produk lain masih dihitung bisa dijual.</p>'}</div>`;
 }
 // ---------- Rekomendasi transfer (owner 2026-11-26) ----------
 // Hanya di dalam satu area (anggota + Center area itu, termasuk Center di luar area seperti UMS untuk
 // Klaten). Stand Alone tidak ikut. Lama perjalanan = 15 menit persiapan + jarak jalan (garis lurus x1,35)
 // pada 25 km/jam. Penerima: kebutuhan SETELAH kue tiba = laku sisa hari (pola jam outlet penerima)
 // dikurangi stok yang masih ada saat tiba. Pengirim hanya memberi kelebihan setelah menyisakan
 // perkiraan lakunya sendiri sampai tutup +15% +1 pcs, jadi pengirim tidak ikut kehabisan.
 const SPEED=25,PREP=.25,ROAD=1.35,MIN_QTY=2,LAST_ARRIVE=CLOSE-.75,KEEP=1.15;
 function coords(){const m=new Map(),O=window.OUTLET_DATA?.outlets;for(const o of (Array.isArray(O)?O:Object.values(O||{})))if(o?.id&&Number.isFinite(o.lat)&&Number.isFinite(o.lon))m.set(o.id,[o.lat,o.lon]);return m;}
 function km(C,a,b){const x=C.get(a),y=C.get(b);if(!x||!y)return null;const r=Math.PI/180,dl=(y[0]-x[0])*r,dn=(y[1]-x[1])*r,h=Math.sin(dl/2)**2+Math.cos(x[0]*r)*Math.cos(y[0]*r)*Math.sin(dn/2)**2;return 2*6371*Math.asin(Math.sqrt(h))*ROAD;}
 // Transfer antar-outlet dengan hitungan untung (owner 2026-11-30): margin = 32% harga jual (Pengaturan),
 // ongkir kurir per area = tarif dasar (s.d. km gratis) + per km. Nilai tiap kue yang dipindah =
 // margin x (peluang laku di penerima - peluang laku di pengirim kalau tidak dipindah). Kue yang di
 // pengirim akan sisa/waste peluang lakunya rendah, jadi lebih layak dipindah. Rute hanya disarankan
 // bila perkiraan untung bersih > 0 dan peluang untung >= ambang (bawaan 70%). Ketidakpastian sama
 // seperti saran tambah produksi: guncangan harian bersama +-14% + simpangan outlet x produk + Poisson.
 const TF_N=300,TF_SIG=[.14,.24,.75,.42,.27,.5,.3];
 // Margin per kelompok produk (owner 2026-11-30): Ogura 47% (margin tertinggi), lainnya 32%.
 const MARGIN_KEYS=['ogura','malmil','mini','chiffon','lite','roti','layer'],MARGIN_DEF={ogura:47};
 // Harga jual POLOS tanpa topping (owner 2026-11-30: patokan transfer & tambah produksi). Dari harga menu
 // ESB (export Okt-Nov 2026): Ogura 37rb, Malmil 13rb, Chiffon EK 35rb, Keju/Butter 34rb, Lite EK 19rb,
 // Lite Keju 17rb. Mini/Roti/Sweet Layer memakai harga acuan. Bisa diubah di Pengaturan > Operasional.
 const PLAIN_DEF={0:37000,1:37000,2:13000,3:13000,4:13000,5:13000,6:57000/9,7:34000,8:35000,9:34000,10:34000,11:19000,12:17000};
 const numIn=(v,d,lo,hi)=>{const x=Number(v);return v!==''&&v!=null&&Number.isFinite(x)&&x>=lo&&x<=hi?x:d;};
 function tfCfg(){
  const a=window.ForecastSettings?.get?.()?.products?.transfer||{},areas={};
  for(const ar of areaList()){if(ar.key==='Stand Alone')continue;const r=a.areas?.[ar.key]||{};areas[ar.key]={base:numIn(r.base,10000,0,1e6),freeKm:numIn(r.freeKm,4,0,50),perKm:numIn(r.perKm,2500,0,1e5)};}
  const margins={};for(const k of MARGIN_KEYS)margins[k]=numIn(a.margins?.[k],MARGIN_DEF[k]??numIn(a.margin,32,1,100),1,100)/100;
  const plain={};for(let l=0;l<LABELS.length;l++){const d=PLAIN_DEF[l]??REF[l];if(d>0)plain[l]=numIn(a.plain?.[l],d,0,1e6);}
  const marginOf=lab=>margins[MARGIN_KEYS[FAM[lab]]]??.32,PL=window.ForecastPriceList,plc=new Map(),pl=id=>{if(!PL)return {};if(!plc.has(id||''))plc.set(id||'',PL.byLab(id||null));return plc.get(id||'');};
  // Daftar harga & HPP (Pengaturan > Operasional) diutamakan: margin outlet = harga end user - harga ke outlet
  // (harga khusus outlet bila ada). Persen margin hanya cadangan untuk produk yang tidak ada di daftar.
  const plainOf=(lab,id)=>pl(id)[lab]?.end||plain[lab]||0;
  return {margins,marginOf,plain,plainOf,priceOf:(lab,id)=>pl(id)[lab]||null,unitMargin:(lab,id)=>{const x=pl(id)[lab];return x?x.outletMargin:marginOf(lab)*plainOf(lab,id);},minProb:numIn(a.minProb,70,50,99),areas,FAMS};
 }
 const fee=(ar,k)=>Math.round(ar.base+ar.perKm*Math.max(0,k-ar.freeKm));
 function tfRng(seed){let a=seed>>>0;return ()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
 const tfGauss=r=>{let u=0,v=0;while(!u)u=r();while(!v)v=r();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);};
 const tfPois=(r,m)=>{if(m<=0)return 0;if(m>40)return Math.max(0,Math.round(m+Math.sqrt(m)*tfGauss(r)));const L=Math.exp(-m);let k=0,p=1;do{k++;p*=r();}while(p>L);return k-1;};
 // Porsi kue sisa yang akhirnya dibuang (waste) per keluarga produk, 28 hari Daily Report; Malmil selalu 1.
 let wrCache=null;
 function wasteRate(fam){const S=window.STOCK_DAILY,t=today(),key=(S?.updatedAt||'')+t;
  if(wrCache?.key!==key){const from=new Date(Date.parse(t+'T00:00:00Z')-28*864e5).toISOString().slice(0,10),acc={};
   for(const [d,day] of Object.entries(S?.days||{})){if(d>=t||d<from)continue;for(const cells of Object.values(day))for(const [k,x] of Object.entries(cells)){const f=FAM[+k];const aw=x[0]-x[1]-x[2]+x[3];if(f==null||aw<=0)continue;const a=acc[f]||(acc[f]=[0,0]);a[0]+=x[6]||0;a[1]+=aw;}}
   wrCache={key,acc};}
  if(fam===1)return 1;const a=wrCache.acc[fam];return Math.min(1,Math.max(.15,a&&a[1]>=20?a[0]/a[1]:.5));}
 // Owner 2026-11-30: pengirim harus benar-benar kelebihan -- tiap kue yang dikirim peluang lakunya di pengirim
 // paling tinggi 30%, jadi outlet pengirim tidak dipaksa saat ia sendiri masih bisa menjualnya.
 const DONOR_MAX_SELL=.3;
 // Owner 2026-12-11 (kasus 9 Des: UNNES & UNDIP sama-sama habis, Unimus masih punya Malmil, tidak ada saran):
 // batas 30% di atas menahan transfer ke outlet yang SUDAH/HAMPIR habis padahal di sana kue jauh lebih cepat laku.
 // Untuk penerima seperti itu (terutama Center), pengirim boleh melepas kue yang peluang lakunya di pengirim s.d. 65%,
 // asal tiap kue tambahan peluang lakunya di penerima minimal 30 poin lebih tinggi. Untung bersih & peluang untung
 // tetap wajib lolos seperti biasa.
 const DONOR_MAX_SELL_RUSH=.65,RUSH_EDGE=.3;
 const tfMemo=new WeakMap(),tfMemoFull=new WeakMap();
 // Owner 2026-12-01: rekomendasi transfer lengkap baru muncul mulai 13.00 (data pagi masih sering berubah).
 // Sebelum itu hanya transfer DARURAT: penerima sudah benar-benar habis dan masih ada pembeli yang tidak kebagian.
 // Tambah produksi tetap memakai hitungan lengkap (opt.full) supaya sarannya tidak ikut berubah.
 const TF_OPEN=13;
 function transfers(c,opt){
  const early=!opt?.full&&c.now<TF_OPEN,memo=early?tfMemo:tfMemoFull;if(memo.has(c))return memo.get(c);
  const C=coords(),d=today(),now=c.now,byId=new Map(c.outlets.map(o=>[o.id,o])),trips=[],gaps=[];
  if(now>=LAST_ARRIVE-PREP){const res={trips,gaps,late:true};memo.set(c,res);return res;}
  const cf=tfCfg();let seed=2166136261;for(const ch of d+'|'+(c.lastH??''))seed=Math.imul(seed^ch.charCodeAt(0),16777619);
  const r=tfRng(seed),common=Array.from({length:TF_N},()=>Math.exp(.14*tfGauss(r)-.0098));
  // Sisa permintaan dari sekarang s.d. tutup (sampel), per outlet x produk.
  const S=new Map();
  for(const o of c.outlets)for(const x of o.items){if(!x.demand||x.st==='baru'||x.st==='na'||x.st==='pos'||!(x.price>0))continue;const p=profile(o.id,x.lab,d);if(!p)continue;
   const sg=TF_SIG[FAM[x.lab]]??.3,cn=cum(p,now),R=new Int16Array(TF_N);for(let s=0;s<TF_N;s++)R[s]=tfPois(r,x.demand*(1-cn)*common[s]*Math.exp(sg*tfGauss(r)-sg*sg/2));
   S.set(o.id+'|'+x.lab,{id:o.id,x,p,cn,R,left:Math.max(0,Math.floor(x.left)),inc:0,out:0});}
  // Penerima: tambahan terjual dari q kue yang tiba jam arr (per sampel).
  const sold=(st,arr,q)=>{const f=st.cn<1?Math.max(0,(cum(st.p,arr)-st.cn)/(1-st.cn)):1,out=new Float32Array(TF_N);
   for(let s=0;s<TF_N;s++){const pre=Math.round(st.R[s]*f),post=st.R[s]-pre,stockAt=Math.max(0,st.left+st.inc-pre);out[s]=Math.min(q,Math.max(0,post-stockAt));}return out;};
  // Pengirim: penjualan yang hilang karena q kue dipindah (per sampel).
  const lose=(st,q)=>{const out=new Float32Array(TF_N),L=st.left-st.out;for(let s=0;s<TF_N;s++)out[s]=Math.min(L,st.R[s])-Math.min(Math.max(0,L-q),st.R[s]);return out;};
  for(const a of areaList()){
   if(a.key==='Stand Alone')continue;
   const ar=cf.areas[a.key]||{base:10000,freeKm:4,perKm:2500},pool=[...new Set([...a.ids,...a.centers])].filter(id=>byId.has(id));
   for(let guard=0;guard<40;guard++){
    let best=null;
    for(const to of a.ids){if(!byId.has(to))continue;
     for(const from of pool){if(from===to)continue;const k=km(C,from,to);if(k==null)continue;const arr=now+PREP+k/SPEED;if(arr>LAST_ARRIVE)continue;const cost=fee(ar,k);
      const items=[],prof=new Float64Array(TF_N).fill(-cost);let ev=-cost;
      for(let lab=0;lab<LABELS.length;lab++){const rv=S.get(to+'|'+lab),gv=S.get(from+'|'+lab);if(!rv||!gv)continue;const avail=gv.left-gv.out;if(avail<1)continue;
       if(early&&rv.x.st!=='habis')continue;const u0=sold(rv,arr,999);let mu=0;for(let s=0;s<TF_N;s++)mu+=u0[s];if(mu/TF_N<(early?MIN_QTY:.3))continue;
       // Owner 2026-11-30: untung transfer juga memperhitungkan WASTE kalau tidak dipindah. Per sampel:
       // (margin penerima + biaya waste) x tambahan laku di penerima - (margin pengirim + biaya waste) x penjualan
       // pengirim yang hilang. Biaya waste = harga pabrik->outlet x porsi sisa yang biasanya dibuang.
       const m=cf.unitMargin(lab,to),md=cf.unitMargin(lab,from);if(!(m>0))continue;const po=cf.priceOf?.(lab,from)?.outlet||0,wr=wasteRate(FAM[lab]),wc=po*wr;let bestV=0,bestQ=0,bs=null,bl=null,prevL=0;
       const rush=rv.x.st==='habis'||rv.x.st==='kurang'||(a.centers||[]).includes(to);let prevG=0;
       for(let n=1;n<=Math.min(avail,40);n++){const sv=sold(rv,arr,n),lv=lose(gv,n);let sl=0,sg=0;for(let s=0;s<TF_N;s++){sl+=lv[s];sg+=sv[s];}sl/=TF_N;sg/=TF_N;const dl=sl-prevL,dg=sg-prevG;if(dl>DONOR_MAX_SELL&&!(rush&&dl<=DONOR_MAX_SELL_RUSH&&dg-dl>=RUSH_EDGE))break;prevL=sl;prevG=sg;let v=0;for(let s=0;s<TF_N;s++)v+=(m+wc)*sv[s]-(md+wc)*lv[s];v/=TF_N;if(v>bestV+1e-6){bestV=v;bestQ=n;bs=sv;bl=lv;}else if(n-bestQ>=3)break;}
       if(bestQ<1)continue;
       const gain=bs.reduce((x,y)=>x+y,0)/TF_N,loss=bl.reduce((x,y)=>x+y,0)/TF_N,end=cf.priceOf?.(lab,to)?.end||cf.plainOf(lab,to);
       items.push({lab,qty:bestQ,recv:rv.x,give:gv.x,val:bestV,gain,loss,pLaku:gain/bestQ,left:bestQ-loss,pSisa:(bestQ-loss)/bestQ,wastePcs:(bestQ-loss)*wr,wasteRp:(bestQ-loss)*wc,lostRp:gain*end,lostProfit:gain*m,wr});ev+=bestV;for(let s=0;s<TF_N;s++)prof[s]+=(m+wc)*bs[s]-(md+wc)*bl[s];}
      if(!items.length||ev<=0)continue;let win=0;for(let s=0;s<TF_N;s++)if(prof[s]>0)win++;const pw=win/TF_N*100;if(pw<cf.minProb)continue;
      if(!best||ev>best.ev)best={from,to,k,arr,cost,ev,p:pw,items};}}
    if(!best)break;
    for(const it of best.items){S.get(best.from+'|'+it.lab).out+=it.qty;S.get(best.to+'|'+it.lab).inc+=it.qty;}
    trips.push({area:a.title,from:best.from,to:best.to,km:best.k,arr:best.arr,cost:best.cost,ev:best.ev,p:best.p,items:best.items,pcs:best.items.reduce((s,x)=>s+x.qty,0),rp:best.items.reduce((s,x)=>s+x.gain*cf.plainOf(x.lab,best.to),0)});
   }
   // Masih kurang setelah transfer yang layak (minimal 2 pcs).
   for(const to of a.ids)for(let lab=0;lab<LABELS.length;lab++){const st=S.get(to+'|'+lab);if(!st||!(st.x.st==='habis'||(!early&&st.x.st==='kurang')))continue;
    const arr=Math.min(now+PREP+.5,LAST_ARRIVE),un=sold(st,arr,999),need=Math.round(un.reduce((x,y)=>x+y,0)/TF_N);if(need>=MIN_QTY)gaps.push({area:a.title,id:to,lab,need,x:st.x});}
  }
  trips.sort((p,q)=>q.ev-p.ev);gaps.sort((p,q)=>q.need*(q.x.price||0)-p.need*(p.x.price||0));
  const res={trips,gaps,late:false,early};memo.set(c,res);return res;
 }
 const tripText=t=>`${name(t.from)} → ${name(t.to)}: ${t.items.map(i=>`${LABELS[i.lab]} ${nf(i.qty)}`).join(', ')}`;
 // ---- Rekomendasi transfer (desain ulang 2026-11-30: kartu putih ringkas, bahasa desain sama dengan tab lain) ----
 const kchip=(l,q)=>`<span class="ap-chip k${l}">${esc(LABELS[l])}${q!=null?` <b>${nf(q)}</b>`:''}</span>`;
 const pct=v=>Math.round(Math.max(0,Math.min(1,v||0))*100)+'%',dec=v=>(v||0).toLocaleString('id-ID',{maximumFractionDigits:v<10?1:0});
 function tripCard(t,i){
  const rows=t.items.map(x=>`<div class="tx-item">
    <div class="tx-item-h">${kchip(x.lab)}<strong>${nf(x.qty)} pcs</strong></div>
    <div class="tx-why">${esc(name(t.to))} <b>${x.recv.st==='habis'?'sudah habis':x.recv.at?`habis ±${hm(x.recv.at)}`:'stok tipis'}</b> · ${esc(name(t.from))} sisa ${nf(x.give.left)}, laku ±${nf(x.give.rest)} s.d. tutup</div>
    ${x.pLaku!=null?`<div class="tx-vs"><div class="yes"><span>Dikirim</span><b>laku di penerima ${pct(x.pLaku)}</b><em>untung ±${rp(x.val)}</em></div><div class="no"><span>Tidak dikirim</span><b>sisa di pengirim ${pct(x.pSisa)}${x.wastePcs>=.5?` · waste ${rp(x.wasteRp)}`:''}</b><em>lost sales ${rp(x.lostRp)} · lost profit ${rp(x.lostProfit||0)}</em></div></div>`:''}
   </div>`).join('');
  const can=window.ForecastTransferAPI?.canWrite?.();
  return `<article class="tx-card">
   <header><div class="tx-route"><b>${esc(name(t.from))}</b><i aria-hidden="true">→</i><b>${esc(name(t.to))}</b></div>
    <div class="tx-meta"><span>${t.km.toLocaleString('id-ID',{maximumFractionDigits:1})} km</span><span>tiba ±${hm(t.arr)}</span><span>ongkir ${rp(t.cost)}</span></div></header>
   <div class="tx-items">${rows}</div>
   <footer><div><span>Untung bersih</span><strong>${rp(t.ev)}</strong><small>peluang untung ${nf(t.p)}%</small></div><div class="tx-acts">${can?`<button type="button" class="st-copy st-rec" data-st-record="${i}" title="Catat transfer ini setelah dikirim">Catat</button>`:''}<button type="button" class="st-copy" data-st-copy="${i}">Salin pesan</button></div></footer>
  </article>`;
 }
 function transferView(c,ids){
  const T=transfers(c),inSel=t=>!ids||ids.has(t.from)||ids.has(t.to),trips=T.trips.filter(t=>inSel(t)&&t.items.some(x=>inGroup(x.lab))).map(t=>{const items=t.items.filter(x=>inGroup(x.lab));return {...t,items,pcs:items.reduce((s,x)=>s+x.qty,0),rp:items.reduce((s,x)=>s+x.qty*(x.recv.price||0),0)};}),gaps=T.gaps.filter(g=>(!ids||ids.has(g.id))&&inGroup(g.lab));
  lastTrips=trips;
  if(T.late)return `<div class="st-empty"><b>Sudah terlalu sore untuk transfer.</b><span>Kue tidak akan tiba cukup awal sebelum tutup 20.00. Rekomendasi muncul lagi besok pagi.</span></div>`;
  const earlyNote=T.early?`<div class="tx-early" role="status"><b>Sebelum ${TF_OPEN}.00: hanya transfer darurat</b><span>Yang muncul hanya outlet yang <u>sudah habis</u> dan masih ada pembeli yang tidak kebagian. Rekomendasi lengkap (termasuk outlet yang diperkirakan habis nanti) muncul mulai pukul ${TF_OPEN}.00, saat data penjualan sudah lebih stabil.</span></div>`:'';
  const pcs=trips.reduce((s,t)=>s+t.pcs,0),val=trips.reduce((s,t)=>s+(t.ev||0),0),cost=trips.reduce((s,t)=>s+(t.cost||0),0),gPcs=gaps.reduce((s,g)=>s+g.need,0);
  const kpis=`<div class="tx-kpis">
   <div class="tx-kpi ok"><span>Transfer disarankan</span><strong>${nf(trips.length)}</strong><small>±${nf(pcs)} pcs dipindah</small></div>
   <div class="tx-kpi money"><span>Untung bersih</span><strong>${rp(val)}</strong><small>setelah ongkir ${rp(cost)}</small></div>
   <div class="tx-kpi warn"><span>Kurang tanpa pengirim</span><strong>±${nf(gPcs)} pcs</strong><small>${nf(new Set(gaps.map(g=>g.id)).size)} outlet · catat untuk kirim besok</small></div>
  </div>`;
  const tg=[];trips.forEach((t,i)=>{let g=tg.find(x=>x.title===t.area);if(!g)tg.push(g={title:t.area,items:[]});g.items.push([t,i]);});
  const list=trips.length?`<div class="tx-head"><h3>Transfer per area</h3>${trips.length>1?'<button type="button" class="st-copy" data-st-copy="all">Salin semua</button>':''}</div><div class="tx-areas">${tg.map(g=>`<section class="tx-area"><div class="tx-area-h"><b>${esc(g.title)}</b><span>${nf(g.items.length)} transfer · ±${nf(g.items.reduce((s,[t])=>s+t.pcs,0))} pcs · untung ${rp(g.items.reduce((s,[t])=>s+(t.ev||0),0))}</span></div><div class="tx-grid">${g.items.map(([t,i])=>tripCard(t,i)).join('')}</div></section>`).join('')}</div>`:`<div class="st-empty"><b>Belum ada transfer yang untung setelah ongkir.</b><span>${T.early?`Belum ada outlet yang sudah habis dan bisa dibantu transfer. Rekomendasi lengkap muncul mulai pukul ${TF_OPEN}.00.`:'Saran muncul otomatis bila ada outlet yang benar-benar kelebihan dan outlet lain yang kekurangan di area yang sama.'}</span></div>`;
  const gHead='<thead><tr><th>Outlet</th><th>Produk</th><th>Kondisi</th><th>Kurang</th></tr></thead>';
  const gRow=(g,cs)=>`<tr><td>${outletTag(g.id,cs)}</td><td>${kchip(g.lab)}</td><td>${g.x.st==='habis'?`sudah habis${g.x.at?` ${hm(g.x.at)}`:''}`:g.x.at?`habis ±${hm(g.x.at)}`:'stok tipis'}</td><td><b>±${nf(g.need)} pcs</b></td></tr>`;
  const gGroups=areaGroups([...gaps].sort((a,b)=>b.need-a.need),g=>g.id);
  const gapList=gaps.length?`<section class="tx-sec"><div class="tx-head"><h3>Kurang, tapi tidak ada pengirim</h3><span>${nf(gaps.length)} outlet-produk · ±${nf(gPcs)} pcs</span></div><p class="tx-sub">Tidak ada outlet satu area yang kelebihannya cukup, atau transfernya tidak menutup ongkir. Klik area untuk rincian.</p>${gGroups.map((g,i)=>areaBlock(g,-1,`${nf(new Set(g.items.map(x=>x.id)).size)} outlet · ±${nf(g.items.reduce((s,x)=>s+x.need,0))} pcs`,`<table class="ap-table">${gHead}<tbody>${g.items.map(x=>gRow(x,g.centers)).join('')}</tbody></table>`)).join('')}</section>`:'';
  const how=`<details class="tx-how"><summary>Cara menghitung</summary><p>Transfer hanya antar-outlet satu area (Center area itu ikut menjadi pengirim); Stand Alone tidak diikutkan. Pengirim harus benar-benar kelebihan: tiap kue yang dikirim peluang lakunya di pengirim paling tinggi 30%. Pengecualian: kalau penerima sudah habis/kurang atau penerima adalah Center, batasnya naik sampai 65% asal di penerima kue itu jauh lebih cepat laku (minimal 30 poin lebih tinggi). Center boleh saling mengirim, dan anggota area boleh mengirim ke Center. Untung = margin outlet per produk (Daftar harga & HPP: harga jual polos − harga dari pabrik) × (peluang laku di penerima − peluang laku di pengirim) + waste yang terhindar − ongkir kurir area (bawaan Rp10 rb s.d. 4 km + Rp2.500/km). Disarankan bila untung bersih &gt; 0 dan peluang untung ≥ 70%. Lost sales memakai harga jual; lost profit = lost × margin outlet. Jarak dari koordinat outlet (×1,35), 25 km/jam + 15 menit persiapan. Transfer yang sudah <b>dicatat di web</b> langsung mengubah stok, jadi saran ikut berubah. Angka-angka diatur di Pengaturan › Operasional.</p></details>`;
  return earlyNote+kpis+list+gapList+how;
 }
 // ---------- Tampilan ----------
 let lastTrips=[];
 const STATUS_OPTS=[['all','Semua status'],['act','Perlu tindakan'],['habis','Habis'],['kurang','Kurang stok'],['over','Over stok'],['normal','Normal'],['baru','Produk baru'],['pos','Belum pasti (ESB)']];
 const okStatus=st=>!state.status||state.status==='all'?true:state.status==='act'?['habis','kurang','over','pos'].includes(st):st===state.status;
 const sel=(key,opts,val,label)=>`<label class="st-sel"><span>${label}</span><select data-st-sel="${key}">${opts.map(([k,t])=>`<option value="${esc(k)}"${k===val?' selected':''}>${esc(t)}</option>`).join('')}</select></label>`;
 // Owner 2026-12-04: riwayat stok harian -- sisa akhir tiap outlet x produk pada tanggal terpilih, dan nasibnya
 // besok pagi: dibuang (waste, kolom waste Daily Report besok) atau dibawa jual lagi. STOCK_DAILY per sel:
 // [tersedia = sisa kemarin + kiriman + transfer masuk - keluar, kiriman, tf masuk, tf keluar, sisa akhir, lengkap, waste pagi].
 const addDay=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const dLong=d=>new Date(d+'T00:00:00Z').toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
 function histDays(){const S=window.STOCK_DAILY?.days||{},t=today();return Object.keys(S).filter(d=>d<t&&Object.keys(S[d]||{}).length).sort();}
 function histCell(d,id,lab){const S=window.STOCK_DAILY?.days||{},v=S[d]?.[id]?.[lab];if(!v)return null;const nx=S[addDay(d,1)]?.[id],w=nx?(nx[lab]?.[6]||0):null;
  const sisa0=Math.max(0,v[0]-v[1]-(v[2]||0)+(v[3]||0)),jual=Math.max(0,v[0]-(v[6]||0)),end=v[4]||0;
  return {sisa0,wPagi:v[6]||0,kirim:v[1]||0,tin:v[2]||0,tout:v[3]||0,jual,sold:Math.max(0,jual-end),end,waste:w==null?null:Math.min(end,w),carry:w==null?null:Math.max(0,end-w),next:!!nx};}
 function histView(){
  const ds=histDays();if(!ds.length)return '<div class="st-empty"><b>Riwayat stok belum tersedia.</b><span>Riwayat diambil dari Daily Report harian.</span></div>';
  if(!state.hDay||!ds.includes(state.hDay))state.hDay=ds.at(-1);
  const d=state.hDay,i=ds.indexOf(d),S=window.STOCK_DAILY.days;
  const areas=areaList(),seen=new Set(),groups=[];
  const idsDay=Object.keys(S[d]||{}).filter(id=>selected==='__all__'||id===selected);
  for(const a of areas){if(state.area!=='all'&&selected==='__all__'&&a.key!==state.area)continue;const rows=idsDay.filter(id=>a.ids.includes(id)&&!seen.has(id));rows.forEach(id=>seen.add(id));if(rows.length)groups.push({...a,rows});}
  if(state.area==='all'||selected!=='__all__'){const rest=idsDay.filter(id=>!seen.has(id));if(rest.length)groups.push({key:'Lainnya',title:'Lainnya',ids:rest,centers:[],rows:rest});}
  const all=groups.flatMap(g=>g.rows),cols=LABELS.map((_,l)=>l).filter(l=>inGroup(l)&&all.some(id=>S[d][id]?.[l]));
  let tEnd=0,tW=0,tC=0,tW0=0,nW=0,pend=0;const prodW=new Map();
  for(const id of all)for(const l of cols){const c=histCell(d,id,l);if(!c)continue;tEnd+=c.end;tW0+=c.wPagi;if(c.waste==null){if(c.end)pend++;continue;}tW+=c.waste;tC+=c.carry;if(c.waste>0){nW++;prodW.set(l,(prodW.get(l)||0)+c.waste);}}
  const nextIn=!!S[addDay(d,1)]&&Object.keys(S[addDay(d,1)]).length;
  const topW=[...prodW].sort((a,b)=>b[1]-a[1]).slice(0,4).map(([l,n])=>`${esc(LABELS[l])} ${nf(n)}`).join(' · ');
  const nav=`<div class="st-hnav"><button type="button" data-st-hstep="-1" ${i<=0?'disabled':''} aria-label="Hari sebelumnya">‹</button><label><span>Tanggal</span><input type="date" data-st-hday value="${d}" min="${ds[0]}" max="${ds.at(-1)}"></label><button type="button" data-st-hstep="1" ${i>=ds.length-1?'disabled':''} aria-label="Hari berikutnya">›</button><b>${esc(dLong(d))}</b></div>`;
  const sums=`<div class="st-sums st-hsums"><div class="st-sum na"><span>Sisa akhir hari itu</span><strong>${nf(tEnd)} pcs</strong><small>stok tersisa saat tutup</small></div><div class="st-sum habis"><span>Jadi waste besok pagi</span><strong>${nextIn?nf(tW)+' pcs':'—'}</strong><small>${nextIn?(topW||'tidak ada yang dibuang'):'Daily Report besok belum ada'}</small></div><div class="st-sum normal"><span>Dibawa jual lagi</span><strong>${nextIn?nf(tC)+' pcs':'—'}</strong><small>sisa yang tidak dibuang</small></div><div class="st-sum kurang"><span>Waste pagi hari itu</span><strong>${nf(tW0)} pcs</strong><small>sisa hari sebelumnya yang dibuang</small></div></div>`;
  const cellH=c=>{if(!c)return '<td class="st-c empty">·</td>';if(!c.end)return `<td class="st-c st-h0" title="Habis / sisa 0 · terjual ${nf(c.sold)}">0</td>`;
   if(c.waste==null)return `<td class="st-c na" title="Sisa ${nf(c.end)} · nasibnya belum tercatat">${nf(c.end)}</td>`;
   if(c.waste>0)return `<td class="st-c st-hw" title="Sisa ${nf(c.end)}: ${nf(c.waste)} jadi waste${c.carry?`, ${nf(c.carry)} dibawa jual`:''}">${nf(c.end)}<i>W ${nf(c.waste)}</i></td>`;
   return `<td class="st-c st-hc" title="Sisa ${nf(c.end)}: semua dibawa jual besok">${nf(c.end)}</td>`;};
  const det=id=>{const rows=cols.map(l=>[l,histCell(d,id,l)]).filter(([,c])=>c&&(c.sisa0||c.kirim||c.end||c.sold||c.tin||c.tout)).map(([l,c])=>`<tr class="${c.waste>0?'w':''}"><th scope="row">${esc(LABELS[l])}</th><td>${nf(c.sisa0)}${c.wPagi?`<small>−${nf(c.wPagi)} waste</small>`:''}</td><td>${nf(c.kirim)}</td><td>${c.tin||c.tout?`${c.tin?'+'+nf(c.tin):''}${c.tin&&c.tout?' / ':''}${c.tout?'−'+nf(c.tout):''}`:'—'}</td><td>${nf(c.jual)}</td><td>${nf(c.sold)}</td><td><b>${nf(c.end)}</b></td><td>${c.waste==null?(c.end?'<span class="st-hpend">belum tercatat</span>':'—'):c.waste>0?`<b class="st-hwt">${nf(c.waste)} waste</b>${c.carry?`<small>${nf(c.carry)} dibawa</small>`:''}`:c.end?`<span class="st-hct">${nf(c.carry)} dibawa jual</span>`:'—'}</td></tr>`).join('');
   return `<div class="st-scroll"><table class="st-htable"><thead><tr><th>Produk</th><th>Sisa kemarin</th><th>Kiriman</th><th>Transfer</th><th>Stok jual</th><th>Terjual</th><th>Sisa akhir</th><th>Besok pagi</th></tr></thead><tbody>${rows||'<tr><td colspan="8">Tidak ada stok.</td></tr>'}</tbody></table></div>`;};
  const sections=groups.map(a=>{const rows=[...a.rows].sort((x,y)=>(a.centers.includes(y)-a.centers.includes(x))||name(x).localeCompare(name(y))).map(id=>{const open=state.outlet===id||selected===id;return `<tr class="${open?'open':''}"><th scope="row"><button type="button" data-st-outlet="${esc(id)}" aria-expanded="${open}"><span class="st-caret">${open?'▾':'▸'}</span>${esc(name(id))}${a.centers.includes(id)?' <i>Center</i>':''}</button></th>${cols.map(l=>cellH(histCell(d,id,l))).join('')}</tr>${open?`<tr class="st-open"><td colspan="${cols.length+1}">${det(id)}</td></tr>`:''}`;}).join('');
   return `<section class="st-area"><h3>${esc(a.title)}<small>${a.rows.length} outlet</small></h3><div class="st-scroll"><table class="st-grid" style="--stc:${cols.length}"><thead><tr><th>Outlet</th>${cols.map(l=>`<th title="${esc(LABELS[l])}">${esc(SHORT[l])}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></section>`;}).join('');
  const legend=`<div class="st-legend"><b class="st-pill st-hw">W = jadi waste</b><b class="st-pill st-hc">dibawa jual lagi</b><b class="st-pill st-h0">habis</b><b class="st-pill na">belum tercatat</b><span class="st-hint">Angka = sisa akhir hari itu · klik nama outlet untuk rincian stok</span></div>`;
  return `${nav}${sums}${legend}${sections||'<div class="st-empty"><b>Tidak ada data untuk filter ini.</b></div>'}<p class="wl-foot">Dari Daily Report. <b>Sisa akhir</b> = stok saat tutup. <b>Jadi waste</b> = kolom waste Daily Report besok pagi (sisa yang dibuang); sisanya dibawa jual lagi. Bila Daily Report besok belum diisi, nasib sisa ditandai "belum tercatat". Terjual = stok jual − sisa akhir (termasuk pesanan).${pend&&nextIn?` ${nf(pend)} sel sisa belum tercatat di Daily Report besok.`:''}</p>`;
 }
 // Notifikasi pesanan dadakan (owner 2026-12-09: notifikasi di tab Stok & Transfer), hari ini & besok.
 let dadOpen=false;
 document.addEventListener('toggle',e=>{const d=e.target;if(d?.matches?.('[data-st-dad]')){dadOpen=d.open;const t=d.querySelector('.st-dad-tg');if(t)t.textContent=dadOpen?'Tutup ▴':'Lihat ▾';}},true);
 function dadBoxHtml(ids){
  const tmr=addDay(today(),1),dd=[...dadakan(today()),...dadakan(tmr)].filter(x=>selected!=='__all__'?x.id===selected:!ids||ids.has(x.id));
  // Owner 2026-12-11: daftar disembunyikan dalam dropdown; angka merah = jumlah pesanan (baris), bukan jumlah kue.
  return dd.length?`<details class="st-dad" data-st-dad${dadOpen?' open':''}><summary class="st-dad-h"><b>🔔 Pesanan dadakan</b><em class="st-dad-cnt" aria-label="${dd.length} pesanan dadakan">${dd.length}</em><span>Masuk setelah rencana disimpan · kue sudah dipesan, <b>jangan dijual</b> ke pembeli lain</span><i class="st-dad-tg" aria-hidden="true">${dadOpen?'Tutup ▴':'Lihat ▾'}</i></summary><ul>${dd.map(x=>`<li><span class="st-dad-o">${esc(name(x.id))}${x.date!==today()?' <i>besok</i>':''}</span><span class="st-dad-i">${x.items.map(it=>`${esc(it.name)} <b>${nf(it.q)}</b>`).join(' · ')}</span><span class="st-dad-n">${nf(x.pcs)} pcs${x.rp?` · ${rp(x.rp)}`:''}</span></li>`).join('')}</ul><small>${dd.some(x=>x.date===today())?'Stok jual hari ini sudah dikurangi pesanan ini. ':''}Cek transfer dari outlet terdekat bila stok jadi kurang.</small></details>`:'';
 }
 // Titipan pesanan (owner 2026-12-19): kiriman lebih awal untuk pesanan besok/lusa, tidak dijual.
 let titOpen=false;
 document.addEventListener('toggle',e=>{const d=e.target;if(d?.matches?.('[data-st-tit]')){titOpen=d.open;const t=d.querySelector('.st-dad-tg');if(t)t.textContent=titOpen?'Tutup ▴':'Lihat ▾';}},true);
 function titBoxHtml(ids){
  const t=today(),y=addDay(t,-1),L=[...titipan(t),...titipan(y).filter(x=>x.for===t)].filter(x=>selected!=='__all__'?x.id===selected:!ids||ids.has(x.id));
  if(!L.length)return '';const pcs=L.reduce((a,x)=>a+x.q,0);
  return `<details class="st-dad st-tit" data-st-tit${titOpen?' open':''}><summary class="st-dad-h"><b>📦 Titipan pesanan</b><em class="st-dad-cnt st-tit-cnt">${nf(pcs)} pcs</em><span>Dikirim lebih awal untuk pesanan · <b>jangan dijual</b>, sudah dikeluarkan dari stok jual</span><i class="st-dad-tg" aria-hidden="true">${titOpen?'Tutup ▴':'Lihat ▾'}</i></summary><ul>${L.map(x=>`<li><span class="st-dad-o">${esc(name(x.id))}</span><span class="st-dad-i">${esc(x.name)} <b>${nf(x.q)}</b> · untuk pesanan <b>${esc(dShort(x.for))}</b>${x.for===t?' (hari ini)':''}</span><span class="st-dad-n">${x.sent===t?`kiriman ${nf(x.kirim)}, rencana ${nf(x.plan)} · pesanan ${nf(x.ord)}`:`dititipkan ${esc(dShort(x.sent))} · pesanan ${nf(x.ord)}`}</span></li>`).join('')}</ul><small>Terdeteksi otomatis: kiriman Daily Report di atas rencana tim pada outlet × kue yang punya pesanan 1–2 hari ke depan.</small></details>`;
 }
 // Outlet yang penjualannya belum masuk ESB (owner 2026-12-22).
 function posBoxHtml(c,ids){
  const L=c.outlets.filter(o=>o.pos&&(selected!=='__all__'?o.id===selected:!ids||ids.has(o.id)));if(!L.length)return '';
  return `<section class="st-posbox" role="status"><b>⚠ Penjualan belum masuk ESB: ${L.map(o=>`${esc(name(o.id))} (${o.pos.since==null?'sejak buka':'sejak '+hm(o.pos.since)})`).join(', ')}</b><span>POS outlet belum mengirim data, jadi sisa stoknya hanya <b>perkiraan</b> (tanda ±) dan bisa saja sudah habis. Tanyakan sisa sebenarnya ke outlet dan minta kasir mengecek koneksi POS. Outlet ini sementara tidak ikut saran transfer dan tambah produksi.</span></section>`;
 }
 // Peringatan umur Sweet Layer (owner 2026-12-15).
 function ageBoxHtml(c,ids){
  const list=[];for(const o of c.outlets){if(selected!=='__all__'?o.id!==selected:ids&&!ids.has(o.id))continue;for(const it of o.items)if(it.age4||it.age5)list.push({o,it});}
  if(!list.length)return '';
  list.sort((a,b)=>(b.it.age5||0)-(a.it.age5||0)||name(a.o.id).localeCompare(name(b.o.id)));
  const n=list.reduce((s,x)=>s+(x.it.age4||0)+(x.it.age5||0),0);
  // Owner 2026-12-16: tampilan dirapikan -- ringkasan dulu, rincian tabel rata kolom saat diklik.
  const a5=list.reduce((s,x)=>s+(x.it.age5||0),0),a4=n-a5,nOut=new Set(list.map(x=>x.o.id)).size,short=l=>String(LABELS[l]||'').replace('Sweet Layer ','');
  const labs=[...new Set(list.map(x=>x.it.lab))].sort((x,y)=>x-y),byO=new Map();for(const x of list){if(!byO.has(x.o.id))byO.set(x.o.id,{});byO.get(x.o.id)[x.it.lab]=x.it;}
  const cell=it=>!it?'<span class="z">–</span>':[it.age5?`<b class="st-agec">${nf(it.age5)}</b><small class="st-agec"> terakhir</small>`:'',it.age4?`<b>${nf(it.age4)}</b>`:''].filter(Boolean).join('<small> + </small>');
  const rows=[...byO].sort((x,y)=>Object.values(y[1]).reduce((s,i)=>s+(i.age5||0),0)-Object.values(x[1]).reduce((s,i)=>s+(i.age5||0),0)||name(x[0]).localeCompare(name(y[0]))).map(([id,m])=>`<tr><td>${esc(name(id))}</td>${labs.map(l=>`<td class="n">${cell(m[l])}</td>`).join('')}</tr>`).join('');
  return `<section class="st-gaps st-age"><div class="st-age-head"><h3>⏳ Umur stok Sweet Layer</h3><div class="st-age-sum">${a5?`<span class="hot"><b>${nf(a5)}</b> pcs hari terakhir</span>`:''}${a4?`<span><b>${nf(a4)}</b> pcs umur 4 hari</span>`:''}<span><b>${nf(nOut)}</b> outlet</span></div></div><details class="st-age-det"><summary>Lihat rincian per outlet</summary><p>Dari baris umur di Daily Report, dikurangi yang sudah terjual hari ini (yang paling tua dianggap laku duluan). Angka hitam = pcs umur 4 hari; <b class="st-agec">merah \"terakhir\"</b> = umur 5 hari, besok jadi waste: jual atau tawarkan duluan.</p><table class="st-age-tb"><thead><tr><th>Outlet</th>${labs.map(l=>`<th class="n">${esc(short(l))}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></details></section>`;
 }
 function view(){
  if(state.view==='hist')return histShell();
  const c=compute();
  if(!c.ok)return `<div class="st-top"><div class="st-seg" role="tablist"><button type="button" role="tab" data-st-view="hist">Lihat riwayat harian</button></div></div>${dadBoxHtml(null)}<div class="st-empty"><b>${esc(c.reason)}</b><span>Data diperbarui tiap 15 menit pukul 08.30–20.45.</span></div>`;
  const areas=areaList(),byArea=new Map(),seen=new Set();
  for(const a of areas){const rows=c.outlets.filter(o=>a.ids.includes(o.id)&&!seen.has(o.id));rows.forEach(o=>seen.add(o.id));if(rows.length)byArea.set(a.key,{...a,rows});}
  const rest=c.outlets.filter(o=>!seen.has(o.id));if(rest.length)byArea.set('Lainnya',{key:'Lainnya',title:'Lainnya',ids:rest.map(o=>o.id),centers:[],rows:rest});
  if(state.area!=='all'&&!byArea.has(state.area))state.area='all';
  if(!GROUPS.some(g=>g[0]===state.group))state.group='all';
  const pick=selected!=='__all__'?[...byArea.values()].filter(a=>a.rows.some(o=>o.id===selected)).map(a=>({...a,rows:a.rows.filter(o=>o.id===selected)})):state.area==='all'?[...byArea.values()]:[byArea.get(state.area)].filter(Boolean);
  const all=pick.flatMap(a=>a.rows),ids=selected!=='__all__'||state.area!=='all'?new Set(all.map(o=>o.id)):null,its=all.flatMap(o=>o.items.filter(it=>inGroup(it.lab)));
  const count=k=>its.filter(it=>it.st===k).length,sum0=k=>its.reduce((s,it)=>s+(it[k]||0),0),lostRp=its.reduce((s,it)=>s+(it.lostNow||0)*(it.price||0),0),lostDayRp=its.reduce((s,it)=>s+(it.lostDay||0)*(it.price||0),0);
  const age=c.lastH!=null?(c.now-c.lastH)*60:null,stale=age!=null&&age>STALE_MIN&&c.now<CLOSE,daily=c.dailyAt?hm(toH(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(c.dailyAt)))):'—';
  const nPlan=c.outlets.filter(o=>o.planKirim).length;
  const nLog=(window.ForecastTransferLog?.list?.()||[]).filter(t=>t.date===today()).length,nIss=window.ForecastTransferLog?.issues?.()||0;
  // Owner 2026-11-30: tab Tambah produksi dikunci khusus Master sampai konsepnya selesai.
  // Owner 2026-11-30: tab Tambah produksi dibuka untuk semua, dengan label tahap pengembangan.
  const canProd=true;
  if(!['stok','transfer','log','hist',...(canProd?['prod']:[])].includes(state.view))state.view='stok';
  const nProd=canProd?(window.ForecastAddProd?.badge?.(c)||0):0;
  const nTrips=transfers(c).trips.filter(t=>(!ids||ids.has(t.from)||ids.has(t.to))&&t.items.some(x=>inGroup(x.lab))).length;
  const seg=`<div class="st-seg" role="tablist" aria-label="Tampilan">${[['stok','Stok'],['transfer','Rekomendasi transfer'],...(canProd?[['prod','Tambah produksi <small class="st-dev">tahap pengembangan</small>']]:[]),['log','Catatan transfer'],['hist','Riwayat harian']].map(([k,t])=>`<button type="button" role="tab" data-st-view="${k}" aria-selected="${state.view===k}" class="${state.view===k?'on':''}">${t}${k==='transfer'&&nTrips?` <em>${nTrips}</em>`:''}${k==='prod'&&nProd?` <em class="ap">${nProd}</em>`:''}${k==='log'&&nIss?` <em class="warn" title="Transfer di Daily Report yang belum dicatat atau tidak sesuai (hari ini & kemarin)">${nIss} perlu dicek</em>`:k==='log'&&nLog?` <em class="n">${nLog}</em>`:''}</button>`).join('')}</div>${window.ForecastTransferAPI?.canWrite?.()?'<button type="button" class="st-add" data-st-add>+ Catat transfer</button>':''}`;
  const fresh=`<div class="st-fresh${stale?' stale':''}"><i aria-hidden="true"></i><span>Data ${c.lastH!=null?hm(c.lastH):'—'}${stale?` · ${nf(age)} mnt belum berubah`:''}</span><small>Daily Report ${daily}${nPlan?` · ${nf(nPlan)} outlet pakai rencana forecaster (kiriman di Daily Report belum terisi)`:''}</small></div>`;
  const filters=`<div class="st-tools">${selected==='__all__'?sel('area',[['all','Semua area'],...[...byArea.values()].map(a=>[a.key,a.title])],state.area,'Area'):`<span class="st-one"><small>Outlet</small>${esc(name(selected))}</span>`}${['log','prod'].includes(state.view)?'':sel('group',GROUPS.map(([k,t])=>[k,t]),state.group,'Produk')}${state.view==='stok'?sel('status',STATUS_OPTS,state.status||'all','Status'):''}</div>`;
  const dadBox=posBoxHtml(c,ids)+dadBoxHtml(ids)+titBoxHtml(ids)+(state.view==='stok'?ageBoxHtml(c,ids):'');
  let body;
  if(state.view==='transfer')body=transferView(c,ids);
  else if(state.view==='prod')body='<div class="wl-build st-devnote" role="status"><b>🚧 Tahap pengembangan</b><span>Saran tambah produksi masih diuji. Pakai sebagai bahan pertimbangan; keputusan akhir tetap di forecaster.</span></div>'+(window.ForecastAddProd?.view?.(c,ids)||'<div class="st-empty"><b>Modul tambah produksi belum termuat.</b></div>');
  else if(state.view==='log')body=window.ForecastTransferLog?.view?.(c,ids)||'<div class="st-empty"><b>Catatan transfer belum termuat.</b></div>';
  else{
   const cards=[['habis',`lost ±${nf(sum0('lostNow'))} pcs`],['kurang',`kurang ±${nf(sum0('short'))} pcs`],['over',`sisa ±${nf(sum0('extra'))} pcs`],['normal','stok cukup']].map(([k,sub])=>`<button type="button" class="st-sum ${ST[k][1]}${state.status===k?' on':''}" data-st-status="${k}" aria-pressed="${state.status===k}"><span>${ST[k][0]}</span><strong>${nf(count(k))}</strong><small>${sub}</small></button>`).join('');
   // Owner 2026-11-30: lost sales = harga jual; lost profit = pcs lost x margin outlet (Daftar harga & HPP).
   const tcf=tfCfg(),lostPf=all.reduce((s,o)=>s+o.items.filter(it=>inGroup(it.lab)).reduce((a,it)=>a+(it.lostNow||0)*(tcf.unitMargin(it.lab,o.id)||0),0),0);
   const lost=`<div class="st-sum lost"><span>Lost sales hari ini</span><strong>${lostRp?rp(lostRp):nf(sum0('lostNow'))+' pcs'}</strong><small>harga jual · lost profit ±${rp(lostPf)} · s.d. tutup ±${lostDayRp?rp(lostDayRp):nf(sum0('lostDay'))+' pcs'}</small></div>`;
   const cols=LABELS.map((_,lab)=>lab).filter(lab=>inGroup(lab)&&all.some(o=>o.items.some(it=>it.lab===lab&&okStatus(it.st))));
   const sections=pick.map(a=>{
    const rows=a.rows.filter(o=>o.items.some(it=>inGroup(it.lab)&&okStatus(it.st))).sort((x,y)=>(a.centers.includes(y.id)-a.centers.includes(x.id))||name(x.id).localeCompare(name(y.id))).map(o=>{
     const map=new Map(o.items.map(it=>[it.lab,it])),open=state.outlet===o.id;
     const cells=cols.map(lab=>{const it=map.get(lab);if(!it)return '<td class="st-c empty">·</td>';return `<td class="st-c ${ST[it.st][1]}${okStatus(it.st)?'':' dim'}" title="${esc(tipStok(it))}">${cellText(it)}</td>`;}).join('');
     return `<tr class="${open?'open':''}"><th scope="row"><button type="button" data-st-outlet="${esc(o.id)}" aria-expanded="${open}"><span class="st-caret">${open?'▾':'▸'}</span>${esc(name(o.id))}${a.centers.includes(o.id)?' <i>Center</i>':''}${o.day?'':' <em>tanpa Daily Report</em>'}${o.pos?' <em class="st-posem">belum masuk ESB</em>':''}</button></th>${cells}</tr>${open?`<tr class="st-open"><td colspan="${cols.length+1}">${detail(o)}</td></tr>`:''}`;}).join('');
    if(!rows)return '';
    return `<section class="st-area"><h3>${esc(a.title)}<small>${a.rows.length} outlet${a.centers.length?` · Center ${esc(a.centers.map(name).join(', '))}`:''}</small></h3><div class="st-scroll"><table class="st-grid" style="--stc:${cols.length}"><thead><tr><th>Outlet</th>${cols.map(l=>`<th title="${esc(LABELS[l])}">${esc(SHORT[l])}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></section>`;}).join('');
   const legend=`<div class="st-legend">${['habis','kurang','normal','over','baru'].map(k=>pill(k)).join('')}<span class="st-hint">Angka = sisa stok sekarang · klik nama outlet untuk rincian</span></div>`;
   body=`<div class="st-sums">${cards}${lost}</div>${legend}${sections||'<div class="st-empty"><b>Tidak ada yang cocok dengan filter ini.</b><span>Ubah pilihan status atau produk.</span></div>'}
   <p class="wl-foot"><b>Kurang stok</b>: sisa kurang dari 80% perkiraan laku sampai tutup. <b>Over stok</b>: perkiraan sisa saat tutup minimal 3 pcs dan 30%. Perkiraan laku memakai pola jual per jam outlet itu sendiri (pagi, siang, sore berbeda) dan kecepatan jual hari ini. Lost sales = perkiraan penjualan pada jam-jam setelah kue habis. <b>Produk baru</b> (riwayat di outlet itu kurang dari 20 hari) hanya ditampilkan stoknya. Transfer yang dicatat di web langsung terhitung sesuai jamnya; bila Daily Report sudah terisi, jumlahnya mengikuti Daily Report.</p>`;
  }
  return `<div class="st-top">${seg}${fresh}</div>${dadBox}${filters}<div class="st-body">${body}</div><p class="st-build">🚧 Sedang dibangun</p>`;
 }
 function histShell(){
  const seg=`<div class="st-seg" role="tablist" aria-label="Tampilan">${[['stok','Stok'],['transfer','Rekomendasi transfer'],['prod','Tambah produksi <small class="st-dev">tahap pengembangan</small>'],['log','Catatan transfer'],['hist','Riwayat harian']].map(([k,t])=>`<button type="button" role="tab" data-st-view="${k}" aria-selected="${state.view===k}" class="${state.view===k?'on':''}">${t}</button>`).join('')}</div>`;
  const areas=areaList(),filters=`<div class="st-tools">${selected==='__all__'?sel('area',[['all','Semua area'],...areas.map(a=>[a.key,a.title])],state.area,'Area'):`<span class="st-one"><small>Outlet</small>${esc(name(selected))}</span>`}${sel('group',GROUPS.map(([k,t])=>[k,t]),state.group,'Produk')}</div>`;
  return `<div class="st-top">${seg}</div>${filters}<div class="st-body">${histView()}</div>`;
 }
 function copy(text,btn){const done=()=>{const t=btn.textContent;btn.textContent='Tersalin ✓';btn.classList.add('ok');setTimeout(()=>{btn.textContent=t;btn.classList.remove('ok');},1800);};
  const fallback=()=>{const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');done();}catch{}ta.remove();};
  try{navigator.clipboard.writeText(text).then(done,fallback);}catch{fallback();}}
 function paint(){const el=document.getElementById('st-root');if(!el)return;const f=document.activeElement;if(f&&el.contains(f)&&['SELECT','INPUT','TEXTAREA'].includes(f.tagName))return;el.innerHTML=view();}
 document.addEventListener('click',e=>{if(!e.target.closest?.('#st-root'))return;const v=e.target.closest('[data-st-view]'),s=e.target.closest('[data-st-status]'),o=e.target.closest('[data-st-outlet]'),cp=e.target.closest('[data-st-copy]');
  const rec=e.target.closest('[data-st-record]'),add=e.target.closest('[data-st-add]');
  if(add){window.ForecastTransferLog?.open?.();return;}
  const hs=e.target.closest('[data-st-hstep]');if(hs){const ds=histDays(),i=ds.indexOf(state.hDay||ds.at(-1)),j=Math.max(0,Math.min(ds.length-1,i+ +hs.dataset.stHstep));state.hDay=ds[j];paint();return;}
  if(rec){const t=lastTrips[+rec.dataset.stRecord];if(t)window.ForecastTransferLog?.open?.({from:t.from,to:t.to,items:Object.fromEntries(t.items.map(x=>[String(x.lab),x.qty]))});return;}
  if(cp){const k=cp.dataset.stCopy,list=k==='all'?lastTrips:[lastTrips[+k]].filter(Boolean);if(list.length)copy(`Transfer ${hm(Math.min(Math.max(nowHour(),OPEN),CLOSE))}:\n`+list.map(tripText).join('\n'),cp);return;}
  if(v){state.view=v.dataset.stView;remember();}else if(s){state.status=state.status===s.dataset.stStatus?null:s.dataset.stStatus;}else if(o){state.outlet=state.outlet===o.dataset.stOutlet?null:o.dataset.stOutlet;}else return;paint();});
 document.addEventListener('change',e=>{const hd=e.target.closest?.('#st-root [data-st-hday]');if(hd){const ds=histDays();if(hd.value){state.hDay=ds.includes(hd.value)?hd.value:ds.filter(x=>x<=hd.value).at(-1)||ds[0];hd.blur();paint();}return;}const t=e.target.closest?.('#st-root [data-st-sel]');if(!t)return;const k=t.dataset.stSel;if(k==='status')state.status=t.value==='all'?null:t.value;else{state[k]=t.value;state.outlet=null;remember();}t.blur();paint();});
 for(const ev of ['forecast-stock-live','forecast-data-refreshed','forecast-transfer','forecast-plans-changed'])window.addEventListener(ev,()=>{if(ev==='forecast-data-refreshed')baseCache=null;paint();});
 setInterval(()=>{if(!document.hidden)paint();},60000);
 return {LABELS,setGroup(g){if(GROUPS.some(x=>x[0]===g)){state.group=g;state.view='stok';remember();}},setArea(v){state.area=v||'all';state.outlet=null;remember();},currentArea:()=>state.area&&state.area!=='all'?(areaList().find(a=>a.key===state.area)?.title||state.area):null,compute,profile,cum,tfCfg,areaGroups,outletTag,areaBlock,dadakan,titipan,render(id){selected=id||'__all__';return `<div class="focus-intro"><h2>Stok & Transfer</h2><span>Stok real time dan saran transfer antar-outlet</span></div><div id="st-root">${view()}</div>`;},transfers,paint,areaList,LABELS,SHORT,name,today,nowHour,hm,setView(v){state.view=['transfer','prod','log','hist'].includes(v)?v:'stok';state.status=null;state.outlet=null;remember();}};
})();
