'use strict';
// Saran TAMBAH PRODUKSI siang (owner 2026-11-30). Dihitung ulang tiap tarikan stok (15 menit) dari
// mesin tab Stok & Transfer (window.ForecastStock): laju jual hari ini per outlet x produk + pola per jam.
// - 1 siklus produksi 2,5 jam (6 oven x 3 angkatan = 18 angkatan); oven bebas setelah produksi pagi
//   selesai (~11.00). Jam tiba = siap + waktu tempuh rute; outlet terjauh mengikuti Pengaturan (owner:
//   Semarang 3 jam, Solo 2 jam), outlet lain sebanding waktu tempuh jalan lancar (OSRM) dari pabrik.
// - Kekurangan yang dihitung = permintaan SETELAH kue tiba yang tidak tertutup sisa stok + transfer
//   yang disarankan (transfer lebih murah, jadi dianggap jalan dulu).
// - Untung = (harga - HPP) x yang laku - biaya sisa - ongkos kirim rute. Sisa Malmil = waste (HPP
//   hilang); sisa produk lain dijual besok, biayanya = HPP x porsi sisa kemarin yang akhirnya dibuang
//   (28 hari Daily Report).
// - Ketidakpastian (kalibrasi 1 Sep-22 Nov, sisa hari pada jam 11-15): guncangan bersama satu hari
//   +-14% (semua outlet naik/turun bersama) + simpangan outlet x produk (Ogura 14%, Malmil 24%, Mini 75%,
//   Chiffon 42%, Lite 27%) + acak Poisson. Disimulasikan 400 kali; saran hanya keluar bila peluang
//   untung >= ambang (owner: 85%).
window.ForecastAddProd=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const nf=v=>Math.round(v||0).toLocaleString('id-ID');
 const rp=v=>{const n=Math.abs(v||0),s=v<0?'−':'';if(n>=1e6)return s+'Rp'+(n/1e6).toLocaleString('id-ID',{maximumFractionDigits:1})+' jt';if(n>=1e3)return s+'Rp'+nf(n/1e3)+' rb';return s+'Rp'+nf(n);};
 const hm=h=>{const m=Math.round(h*60);return `${String(Math.floor(m/60)).padStart(2,'0')}.${String(m%60).padStart(2,'0')}`;};
 // Menit jalan lancar pabrik (Rumah Produksi, -7.7310,110.3838) -> outlet, OSRM 2026-11-30. Hanya
 // dipakai sebagai urutan/porsi dalam rute; jam tiba outlet terjauh mengikuti Pengaturan.
 const OSRM={'jakal-uii':6,'nusa-indah':7,'godean':10,'tajem':10,'umy':13,'muntilann':19,'merbabu':26,'rajawali':29,'pemuda-magelang':33,'temanggung':48,'ums':49,'makamhaji':50,'laweyan':52,'nusukan':53,'boyolali':53,'uns':58,'sukoharjo':58,'ambarawa':59,'karanganyar':67,'uksw':70,'sragen':74,'unnes':86,'undip':87,'udinus':97,'sampangan':97,'gajah-raya':99,'unimus':99,'ngaliyan':100};
 // Bawaan per rute: [ongkos kirim Rp, jam tempuh ke outlet terjauh]. Owner: Semarang 250 rb/3 jam,
 // Solo 200 rb/2 jam; lainnya sementara (diisi owner di Pengaturan > Produk).
 const DEF_ROUTES={'Semarang':[250000,3],'Magelang – Salatiga':[150000,2],'Solo':[200000,2],'Jogja':[50000,.75]};
 // Owner 2026-11-30: pabrik menjual ke outlet seharga HPP outlet dan sudah mengambil margin ±30-38% di situ
 // (bawaan 34%), jadi untung pabrik dari tiap kue tambahan PASTI. Risiko ada di outlet: outlet baru untung
 // kalau kue laku, dan menanggung HPP penuh kalau sisa jadi waste. Total = pabrik + outlet - ongkir.
 // Owner 2026-11-30 ("yakin? peluang sisa banyak"): ambang peluang untung berlaku untuk OUTLET juga, dan perkiraan
 // kue sisa maksimal 25% dari kue tambahan. Kalau rencana besar tidak lolos, dicoba versi dengan angkatan lebih sedikit.
 // Owner 2026-12-18: hujan dianggap tinggi bila peluang DI ATAS 75% (sebelumnya ≥60%).
 // Owner 2026-11-30: outlet dengan peluang hujan tinggi hari ini (Open-Meteo, rata-rata harian) tidak ikut dihitung.
 const DEF={cycle:2.5,cap:18,ovenFree:11,minProb:85,factoryMargin:34,maxLeft:25,rainMax:75};
 const LOAD=.25,N=400,LAST_USEFUL=19.5,MIN_SHARE=.12;
 // [label stok, keluarga angkatan, indeks HPP produk inti]
 const UNITS=[[0,'ogura',[0]],[1,'ogura',[1]],[2,'malmil',[2]],[3,'malmil',[3]],[6,'mini',[4,5,6]],[7,'chiffon',[7]],[8,'chiffon',[8]],[9,'chiffon',[9]],[11,'lite',[10]],[12,'lite',[11]]];
 const UNIT=new Map(UNITS.map(u=>[u[0],u]));
 const SIG={ogura:.14,malmil:.24,mini:.75,chiffon:.42,lite:.27},COMMON=.14;
 const FAM_LABEL={ogura:'Ogura',malmil:'Malmil',mini:'Mini Ogura',chiffon:'Chiffon Classic',lite:'Chiffon Lite'};
 const num=(v,d,lo,hi)=>{const n=Number(v);return v!==''&&v!=null&&Number.isFinite(n)&&n>=lo&&n<=hi?n:d;};
 function cfg(){
  const a=window.ForecastSettings?.get?.()?.products?.addprod||{},routes={};
  for(const g of window.ForecastShipping?.groups||[]){const d=DEF_ROUTES[g.name]||[150000,2],r=a.routes?.[g.name]||{};routes[g.name]={name:g.name,cost:num(r.cost,d[0],0,1e7),hours:num(r.hours,d[1],.1,8),ids:g.outlets.map(o=>o[0])};}
  return {cycle:num(a.cycle,DEF.cycle,.5,8),cap:Math.round(num(a.cap,DEF.cap,1,100)),ovenFree:num(a.ovenFree,DEF.ovenFree,0,23),minProb:num(a.minProb,DEF.minProb,50,99),factoryMargin:num(a.factoryMargin,DEF.factoryMargin,0,90),maxLeft:num(a.maxLeft,DEF.maxLeft,0,100),rainMax:num(a.rainMax,DEF.rainMax,10,100),routes};
 }
 function arrival(route,id,ready){const far=Math.max(1,...route.ids.map(i=>OSRM[i]||0)),f=OSRM[id]?OSRM[id]/far:1,load=Math.min(LOAD,route.hours);return ready+load+(route.hours-load)*f;}
 // Porsi sisa kemarin yang akhirnya dibuang (Daily Report 28 hari), per keluarga. Malmil selalu 1.
 let carryCache=null;
 function carryRates(today){
  const S=window.STOCK_DAILY,key=(S?.updatedAt||'')+today;if(carryCache?.key===key)return carryCache.f;
  const from=new Date(Date.parse(today+'T00:00:00Z')-28*864e5).toISOString().slice(0,10),acc={};
  for(const [d,day] of Object.entries(S?.days||{})){if(d>=today||d<from)continue;
   for(const cells of Object.values(day))for(const [k,x] of Object.entries(cells)){const u=UNIT.get(+k);if(!u)continue;const awal=x[0]-x[1]-x[2]+x[3];if(awal<=0)continue;const a=acc[u[1]]||(acc[u[1]]=[0,0]);a[0]+=x[6]||0;a[1]+=awal;}}
  const f=fam=>fam==='malmil'?1:Math.min(1,Math.max(.15,acc[fam]&&acc[fam][1]>=20?acc[fam][0]/acc[fam][1]:.5));
  carryCache={key,f};return f;
 }
 function rng(seed){let a=seed>>>0;return ()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
 const hash=s=>{let h=2166136261;for(const ch of s)h=Math.imul(h^ch.charCodeAt(0),16777619);return h>>>0;};
 const gauss=r=>{let u=0,v=0;while(!u)u=r();while(!v)v=r();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);};
 const pois=(r,m)=>{if(m<=0)return 0;if(m>40)return Math.max(0,Math.round(m+Math.sqrt(m)*gauss(r)));const L=Math.exp(-m);let k=0,p=1;do{k++;p*=r();}while(p>L);return k-1;};
 // Nilai pcs ke-n untuk satu kandidat: laku dengan peluang P(U>=n), sisa dengan peluang P(U<n).
 // Total perusahaan per kue ke-n: laku -> margin outlet + margin pabrik; sisa -> porsi yang dibuang rugi
 // HPP - margin pabrik (= biaya pabrik). Sisa yang dijual besok menggantikan pesanan besok, jadi tidak
 // menambah margin pabrik maupun rugi.
 const marg=(x,n)=>{const g=n<x.ge.length?x.ge[n]:0;return (x.margin+x.fm)*g-x.carryCo*(1-g);};
 // Owner 2026-11-30: Chiffon diproduksi siang untuk hari berikutnya, jadi pabrik biasanya MENYIMPAN stok Chiffon.
 // Forecaster mengisi stok itu manual (disimpan sebagai catatan khusus di forecastTransfer: from 'pabrik', to
 // 'stok-chiffon'). Tanpa isian, saran hanya untuk produk utama (Ogura, Malmil, Mini). Setelah diisi, Chiffon
 // disarankan DIKIRIM DARI STOK (tanpa oven, tanpa pembulatan angkatan, berangkat ±15 menit lagi).
 // Waktu: forecaster mengabari tim produksi -> produksi baru mulai ±15 menit kemudian -> siap +siklus.
 const CHIFFON=new Set([7,8,9,11,12]),INFO_DELAY=.25,STOCK_PREP=.25,STOCK_EMPTY='99';
 // Owner 2026-11-30: Chiffon produksi SIANG ini dibagi ke outlet MALAM ini (untuk dijual besok); jumlahnya ada di
 // rencana produksi forecaster untuk tanggal besok. Yang bebas dipakai siang ini = kelebihan pembulatan angkatan
 // (diproduksi - kebutuhan pembagian malam). Pembulatan dihitung otomatis (pilihan naik/turun & pengurangan
 // Chiffon yang diubah forecaster di Buat forecast tidak ikut). Isian manual forecaster selalu didahulukan.
 const P2L={7:7,8:8,9:9,10:11,11:12};
 function chiffonFromPlan(d){
  const tom=new Date(Date.parse(d+'T00:00:00Z')+864e5).toISOString().slice(0,10),C=window.ForecastPlanCloud,PD=window.ForecastProduction;if(!C||!PD)return null;
  const recs=(C.allRecords||C.records||[]).filter(r=>!r.deleted&&r.date===tom&&r.outlet!=='pabrik'&&r.plan),best=new Map();
  for(const r of recs){const o=best.get(r.outlet);if(!o||(r.revision||0)>(o.revision||0))best.set(r.outlet,r);}
  if(best.size<10)return null;
  const outs=[...best.values()].map(r=>({id:r.outlet,regular:(r.plan.regular||[]).map(v=>+v||0),orders:(r.plan.orders||[]).map(v=>+v||0),boxMini:0}));
  let fac=null;try{fac=window.ForecastTopdown?.factoryOrders?.(tom)?.qty||null;}catch{}
  const rows=PD.plan(outs,fac).rows,items={},made={},need={};
  for(const [pp,l] of Object.entries(P2L)){const r=rows.find(x=>x.p===+pp);if(!r)continue;made[l]=r.target;need[l]=r.total;items[l]=Math.max(0,r.target-r.total);}
  return {items,made,need,n:best.size,date:tom,src:'plan'};
 }
 function chiffonStock(d){
  const L=window.ForecastTransferLog?.stock?.()||[];let best=null;
  for(const t of L)if(t.date===d&&t.to==='stok-chiffon'&&(!best||(t.at?.toMillis?.()??0)>(best.at?.toMillis?.()??0)))best=t;
  if(!best)return chiffonFromPlan(d);const items={};for(const [k,q] of Object.entries(best.items||{}))if(k!==STOCK_EMPTY&&CHIFFON.has(+k))items[+k]=+q||0;
  return {items,name:best.name||'',time:best.time||'',id:best.id,src:'manual',plan:chiffonFromPlan(d)};
 }
 // Ramalan hujan per outlet untuk hari ini (dimuat sekali, lalu halaman digambar ulang).
 let rainCache={date:null,map:null,loading:false,failed:false};
 function rainMap(d){
  if(rainCache.date===d&&(rainCache.map||rainCache.loading||rainCache.failed))return rainCache.map;
  const Wf=window.WeatherForecast;if(!Wf?.getNetwork)return null;const ids=Object.keys(window.OUTLET_INTELLIGENCE?.outlets||{});
  rainCache={date:d,map:null,loading:true,failed:false};
  Wf.getNetwork(ids,d).then(m=>{rainCache={date:d,map:m,loading:false,failed:false};window.ForecastStock?.paint?.();},()=>{rainCache={date:d,map:null,loading:false,failed:true};});
  return null;
 }
 const rainOf=(m,id)=>{const x=m?.get?.(id);const p=x?.days?.[0]?.probability;return Number.isFinite(p)?Math.round(p):null;};
 function candidates(c,cf,delay=0,only=null){
  const F=window.ForecastStock,d=F.today(),now=c.now,start=Math.max(now+INFO_DELAY+delay,cf.ovenFree),ready=start+cf.cycle,readyStock=now+STOCK_PREP;
  const stock=null,late=ready+LOAD>=LAST_USEFUL;
  const rm=rainMap(d),base={cf,now,start,ready,readyStock,stock,late,cands:[],pressure:[],rainOut:[],rainLoading:rainCache.loading,rainFailed:rainCache.failed};
  if(late)return base;
  const T=F.transfers(c,{full:true}),tin=new Map();for(const t of T.trips||[])for(const x of t.items){const k=t.to+'|'+x.lab;tin.set(k,(tin.get(k)||0)+x.qty);}
  // Acakan simulasi tetap per hari supaya saran tidak goyang hanya karena angka acak (owner 2026-11-30).
  const r=rng(hash(d)),common=Array.from({length:N},()=>Math.exp(COMMON*gauss(r)-COMMON*COMMON/2));
  const hpp=window.ForecastProducts?.hpp?.()||[],carry=carryRates(d),byId=new Map(c.outlets.map(o=>[o.id,o])),tc=F.tfCfg?.();
  for(const route of Object.values(cf.routes)){
   let dem=0,stk=0;
   for(const id of route.ids){const o=byId.get(id);if(!o||(only&&!only.has(id)))continue;
    const rp=rainOf(rm,id);if(rp!=null&&rp>cf.rainMax){if(!base.rainOut.some(x=>x.id===id)){let need=0,lost=0;for(const it of o.items){if(!UNIT.has(it.lab)||!it.demand||it.st==='baru'||it.st==='na'||it.st==='pos')continue;const k=Math.max(0,(it.rest||0)-Math.max(0,it.left||0));if(k<.5)continue;const pr=tc?.priceOf?.(it.lab,id);need+=k;lost+=k*(pr?pr.end:(it.price||0));}base.rainOut.push({id,p:rp,route:route.name,need,lost});}continue;}
    for(const it of o.items){const u=UNIT.get(it.lab);if(!u||!it.demand||it.st==='baru'||it.st==='na'||it.st==='pos')continue;
     dem+=it.demand;stk+=it.sell;
     // Stok Chiffon: 'stock' = kirim sekarang (perjalanan sendiri), 'stockp' = ikut mobil produksi (tanpa ongkir tambahan).
     // Owner 2026-11-30: Chiffon TIDAK ikut tambah produksi; kekurangannya hanya diberitahukan (ambil dari stok pabrik).
     // Owner 2026-11-30 (revisi): Chiffon kembali ikut sebagai kue tambahan biasa (angkatan Chiffon/Lite).
     const srcs=late?[]:['prod'];
     for(const src of srcs){
     const arr=arrival(route,id,src==='stock'?readyStock:ready);
     // Patokan = harga jual POLOS (tanpa topping); margin dari Daftar harga & HPP (Pengaturan > Operasional).
     const pr=tc?.priceOf?.(it.lab,id),plain=pr?pr.end:tc?tc.plainOf(it.lab,id):it.price,um=pr?pr.outletMargin:tc?tc.unitMargin(it.lab,id):0;
     if(arr>=LAST_USEFUL||!(plain>0)||!(um>0))continue;
     const p=F.profile?.(id,it.lab,d);if(!p)continue;
     const cn=F.cum(p,now),ca=F.cum(p,arr),tf=tin.get(id+'|'+it.lab)||0,left=Math.max(0,it.left)+tf;
     // Hanya bila PENJUALAN MELEBIHI ESTIMASI: sudah habis, atau laju sejauh ini (>=12% porsi harian lewat)
     // menghabiskan stok jual hari ini sebelum tutup.
     const pace=cn>0?it.sold/cn:0;if(!(it.st==='habis'||(cn>=MIN_SHARE&&pace>it.sell)))continue;
     const preM=it.demand*Math.max(0,ca-cn),postM=it.demand*(1-ca);if(postM<.3)continue;
     const sg=SIG[u[1]],un=new Int16Array(N);let mean=0,mx=0;
     // Angka acak tetap per hari x outlet x kue (bug 30 Nov: urutan outlet beda antara Semua area vs satu area -> hasil beda).
     const ri=rng(hash(d+'|'+id+'|'+it.lab+'|'+src));
     for(let s=0;s<N;s++){const m=common[s]*Math.exp(sg*gauss(ri)-sg*sg/2),pre=pois(ri,preM*m),post=pois(ri,postM*m),v=Math.max(0,post-Math.max(0,left-pre));un[s]=v;mean+=v;if(v>mx)mx=v;}
     mean/=N;if(mean<.5)continue;
     const cnt=new Array(mx+2).fill(0);for(let s=0;s<N;s++)cnt[un[s]]++;const ge=new Array(mx+2).fill(0);let acc=0;for(let n=mx+1;n>=0;n--){acc+=cnt[n]||0;ge[n]=acc/N;}
     const h=pr?pr.outlet:u[2].reduce((s,i)=>s+(hpp[i]||0),0)/u[2].length,fmv=pr?pr.factoryMargin:h*cf.factoryMargin/100;
     base.cands.push({id,lab:it.lab,fam:u[1],src,route:route.name,arr,un,ge,mean,mx,price:plain,hpp:h,margin:um,carry:h*carry(u[1]),wr:carry(u[1]),fm:fmv,carryCo:(h-fmv)*carry(u[1]),it,left,tf,soldOut:it.st==='habis'?it.at:it.st==='kurang'?it.at:null});
     }
    }}
   if(dem>0)base.pressure.push({route:route.name,dem,stock:stk});
  }
  // Kandidat kosong untuk outlet/kue yang dibagi manual tanpa kekurangan tercatat (perkiraan laku 0).
  base.stub=(id,lab)=>{const route=Object.values(cf.routes).find(r=>r.ids.includes(id)),u=UNIT.get(lab);if(!route||!u)return null;
   const pr=tc?.priceOf?.(lab,id),plain=pr?pr.end:tc?tc.plainOf(lab,id):0,um=pr?pr.outletMargin:tc?tc.unitMargin(lab,id):0,h=pr?pr.outlet:u[2].reduce((s,i)=>s+(hpp[i]||0),0)/u[2].length,fmv=pr?pr.factoryMargin:h*cf.factoryMargin/100;
   return {id,lab,fam:u[1],src:'prod',route:route.name,arr:arrival(route,id,ready),un:new Int16Array(N),ge:[1,0],mean:0,mx:0,price:plain,hpp:h,margin:um,carry:h*carry(u[1]),wr:carry(u[1]),fm:fmv,carryCo:(h-fmv)*carry(u[1]),it:{st:''},left:0,tf:0,soldOut:null,stub:true};};
  return base;
 }
 // Urutan alokasi pcs (greedy marjinal) untuk satu produk dalam satu kumpulan rute; prefix[n] = nilai n pcs.
 function sequence(cs,size,cap){
  const limit=Math.min(size*cap,Math.ceil((cs.reduce((s,x)=>s+x.mx,0)+1)/size)*size),q=cs.map(()=>0),pick=[],prefix=[0];
  for(let n=0;n<limit;n++){let bi=0,bv=-Infinity;for(let i=0;i<cs.length;i++){const v=marg(cs[i],q[i]+1);if(v>bv){bv=v;bi=i;}}q[bi]++;pick.push(bi);prefix.push(prefix[n]+bv);}
  return {pick,prefix};
 }
 function buildAlloc(units){
  const out=[];for(const u of units){if(!u.k)continue;const q=new Map();for(let n=0;n<u.k*u.size;n++){const x=u.cs[u.seq.pick[n]];q.set(x,(q.get(x)||0)+1);}for(const [x,v] of q)out.push({x,q:v});}
  return out;
 }
 // Ongkir dihitung per perjalanan: rute x jenis (kiriman stok Chiffon berangkat sekarang, produksi berangkat saat siap).
 function evaluate(alloc,cf){
  const trips=new Set(alloc.map(a=>a.x.route+'|'+(a.x.src==='stockp'?'prod':a.x.src))),cost=[...trips].reduce((s,k)=>s+cf.routes[k.split('|')[0]].cost,0),outl=new Float64Array(N);let sold=0,left=0,rev=0,hppAll=0,waste=0,fac=0,wasteRp=0;
  const facS=new Float64Array(N);
  for(const {x,q} of alloc){hppAll+=q*x.hpp;for(let s=0;s<N;s++){const u=Math.min(q,x.un[s]);facS[s]+=x.fm*u+x.fm*x.wr*(q-u);outl[s]+=x.margin*u-x.carry*(q-u);sold+=u;left+=q-u;rev+=u*x.price;wasteRp+=x.carry*(q-u);if(x.fam==='malmil')waste+=q-u;}}
  for(let s=0;s<N;s++)fac+=facS[s];fac/=N;
  let ev=0,win=0,oev=0,owin=0;const prof=outl.map((v,s)=>v+facS[s]-cost);for(let s=0;s<N;s++){ev+=prof[s];if(prof[s]>0)win++;oev+=outl[s];if(outl[s]>0)owin++;}
  const sorted=[...prof].sort((a,b)=>a-b),os=[...outl].sort((a,b)=>a-b);
  return {ev:ev/N,p:win/N*100,p10:sorted[Math.floor(N*.1)],sold:sold/N,left:left/N,rev:rev/N,hpp:hppAll,cost,used:[...new Set(alloc.map(a=>a.x.route))],trips:[...trips],waste:waste/N,factory:fac,outlet:oev/N,outletP:owin/N*100,outletP10:os[Math.floor(N*.1)],wasteRp:wasteRp/N};
 }
 const passes=(e,cf)=>{const ls=e.sold+e.left>0?e.left/(e.sold+e.left)*100:0;return {ok:e.ev>0&&e.p>=cf.minProb&&e.outlet>=0&&e.outletP>=cf.minProb&&ls<=cf.maxLeft,ls};};
 // Owner 2026-11-30: kalau filter Area dipilih (mis. Jogja saja), saran dihitung KHUSUS outlet area itu.
 const memo=new WeakMap();
 function plan(c,ids){
  const key=ids?[...ids].sort().join(','):'*';let m=memo.get(c);if(!m){m=new Map();memo.set(c,m);}
  if(m.has(key))return m.get(key);const r=plan0(c,ids||null);m.set(key,r);return r;
 }
 // Tahap 1: rencana PRODUKSI terbaik (angkatan utuh, kapasitas oven). Tahap 2: stok Chiffon ditambahkan di atasnya --
 // di rute yang dilewati mobil produksi ikut tanpa ongkir tambahan; di rute lain dikirim sendiri hanya bila nilainya
 // melebihi ongkir. Semua syarat aman (peluang untung total & outlet, batas sisa) tetap dicek.
 function searchProd(base,cf,force){
  const sizes=window.ForecastProduction?.sizes?.()||{ogura:18,malmil:36,mini:90,chiffon:12,lite:24};
  const usable=base.cands.filter(x=>x.src==='prod'&&(!force||force.includes(x.route))),routes=[...new Set(usable.map(x=>x.route))],labs=[...new Set(usable.map(x=>x.lab))];
  let best=null,bestAny=null;if(!routes.length)return {best,bestAny};
  for(let mask=force?(1<<routes.length)-1:1;mask<1<<routes.length;mask++){
   const sub=routes.filter((_,i)=>mask>>i&1);
   const units=labs.map(lab=>{const cs=usable.filter(x=>x.lab===lab&&sub.includes(x.route));if(!cs.length)return null;const size=sizes[UNIT.get(lab)[1]]||12,seq=sequence(cs,size,cf.cap);
    let k=0,bv=0;for(let j=1;j*size<=seq.pick.length;j++){const v=seq.prefix[j*size];if(v>bv){bv=v;k=j;}}return {lab,src:'prod',size,cs,seq,k};}).filter(Boolean);
   const val=u=>j=>u.seq.prefix[j*u.size]-u.seq.prefix[(j-1)*u.size];
   while(units.reduce((s,u)=>s+u.k,0)>cf.cap){let w=null,wv=Infinity;for(const u of units)if(u.k){const v=val(u)(u.k);if(v<wv){wv=v;w=u;}}w.k--;}
   for(;;){
    const alloc=buildAlloc(units);if(!alloc.length)break;
    if(force||new Set(alloc.map(a=>a.x.route)).size===sub.length){
     const e=evaluate(alloc,cf),pl={alloc,e},chk=passes(e,cf);pl.leftShare=chk.ls;
     if(!bestAny||e.ev>bestAny.e.ev)bestAny=pl;
     if(chk.ok&&(!best||e.ev>best.e.ev))best=pl;
    }
    let w=null,wv=Infinity;for(const u of units)if(u.k){const v=val(u)(u.k);if(v<wv){wv=v;w=u;}}if(!w)break;w.k--;
   }
  }
  return {best,bestAny};
 }
 function addStock(base,cf,plan){
  const alloc=plan?plan.alloc.slice():[],prodRoutes=new Set(alloc.map(a=>a.x.route));
  const qty={...(base.stock?.items||{})},cs=base.cands.filter(x=>(x.src==='stockp'&&prodRoutes.has(x.route))||(x.src==='stock'&&!prodRoutes.has(x.route)));
  if(!cs.length||!Object.values(qty).some(v=>v>0))return plan;
  const q=new Map(cs.map(x=>[x,0])),picks=[];
  for(;;){let bx=null,bv=0;for(const x of cs){if(!(qty[x.lab]>0))continue;const v=marg(x,q.get(x)+1);if(v>bv){bv=v;bx=x;}}if(!bx)break;q.set(bx,q.get(bx)+1);qty[bx.lab]--;picks.push([bx,bv]);}
  // Rute tanpa mobil produksi: hanya bila nilai kiriman stok melebihi ongkir rute itu.
  for(const rn of new Set(picks.filter(([x])=>x.src==='stock').map(([x])=>x.route))){const v=picks.filter(([x])=>x.src==='stock'&&x.route===rn).reduce((s,[,v])=>s+v,0);if(v<=cf.routes[rn].cost)for(let i=picks.length-1;i>=0;i--)if(picks[i][0].src==='stock'&&picks[i][0].route===rn)picks.splice(i,1);}
  // Kurangi kue stok dengan nilai terkecil sampai semua syarat aman terpenuhi.
  picks.sort((a,b)=>b[1]-a[1]);
  for(let n=picks.length;n>0;n--){const m=new Map();for(const [x] of picks.slice(0,n))m.set(x,(m.get(x)||0)+1);const al=alloc.concat([...m].map(([x,qq])=>({x,q:qq})));const e=evaluate(al,cf),chk=passes(e,cf);
   if(chk.ok&&(!plan||e.ev>plan.e.ev))return {alloc:al,e,leftShare:chk.ls};}
  return plan;
 }
 function unitsOf(alloc){const sizes=window.ForecastProduction?.sizes?.()||{},m=new Map();
  for(const a of alloc){const k=a.x.lab+'|'+a.x.src,u=m.get(k)||{lab:a.x.lab,src:a.x.src,pcs:0};u.pcs+=a.q;m.set(k,u);}
  return [...m.values()].map(u=>{if(u.src!=='prod')return {lab:u.lab,src:u.src,size:1,k:u.pcs,pcs:u.pcs,spare:0};const size=sizes[UNIT.get(u.lab)[1]]||12,k=Math.ceil(u.pcs/size-1e-9);return {lab:u.lab,src:'prod',size,k,pcs:u.pcs,spare:k*size-u.pcs};});}
 function search(base,cf){
  const {best:pb,bestAny}=searchProd(base,cf),best=pb;
  if(best)best.units=unitsOf(best.alloc);if(bestAny)bestAny.units=unitsOf(bestAny.alloc);
  return {best,bestAny};
 }
 // Batas paling lambat mengabari tim produksi: geser jam mulai per 15 menit sampai rencana yang sama tidak lolos lagi.
 function deadline(c,cf,base,best){
  if(!best||!best.alloc.some(a=>a.x.src==='prod'||a.x.src==='stockp'))return null;
  let lastOk=base.start;
  for(let step=1;step<=16;step++){const delay=step*.25,b2=candidates(c,cf,delay,base.only);if(b2.late)break;
   const map=new Map(b2.cands.map(x=>[x.id+'|'+x.lab+'|'+x.src,x])),alloc=[];let miss=false;
   for(const a of best.alloc){const x=a.x.src==='stock'?a.x:map.get(a.x.id+'|'+a.x.lab+'|'+a.x.src);if(!x){miss=true;break;}alloc.push({x,q:a.q});}
   if(miss||!passes(evaluate(alloc,cf),cf).ok)break;lastOk=b2.start;}
  return lastOk-INFO_DELAY;
 }
 // Owner 2026-11-30: saran jangan terlalu cepat berubah. Saran yang sudah muncul hari ini disimpan (per browser) dan
 // DIPERTAHANKAN selama masih aman dengan batas yang dilonggarkan 10 poin (untung > 0, peluang untung total & outlet
 // >= ambang-10, sisa <= batas+10). Diganti hanya bila jelas memburuk atau ada rencana lain yang untungnya >= 30% lebih besar.
 const STICKY_KEY='omaopa-addprod-sticky';
 const loadSticky=d=>{try{const v=JSON.parse(localStorage.getItem(STICKY_KEY)||'null');return v&&v.date===d&&Array.isArray(v.units)?v:null;}catch{return null;}};
 const saveSticky=v=>{try{if(v)localStorage.setItem(STICKY_KEY,JSON.stringify(v));else localStorage.removeItem(STICKY_KEY);}catch{}};
 function planFromUnits(base,cf,units,routes){
  const alloc=[];for(const u of units){const cs=base.cands.filter(x=>x.src==='prod'&&x.lab===u.lab&&(!routes||routes.includes(x.route)));if(!cs.length)return null;const seq=sequence(cs,u.size,u.k);const q=new Map();for(let n=0;n<Math.min(u.k*u.size,seq.pick.length);n++){const x=cs[seq.pick[n]];q.set(x,(q.get(x)||0)+1);}for(const [x,v] of q)alloc.push({x,q:v});}
  if(!alloc.length)return null;const e=evaluate(alloc,cf),ls=e.sold+e.left>0?e.left/(e.sold+e.left)*100:0;return {alloc,e,leftShare:ls,units:unitsOf(alloc)};
 }
 const relaxedOk=(pl,cf)=>pl&&pl.e.ev>0&&pl.e.outlet>=0&&pl.e.p>=cf.minProb-10&&pl.e.outletP>=cf.minProb-10&&pl.leftShare<=cf.maxLeft+10;
 // Owner 2026-11-30: forecaster bisa memilih rute sendiri dan mengubah pembagian per outlet x kue (seperti Rincian
 // kirim); angkatan, untung-rugi, dan risiko sisa ikut dihitung ulang. Disimpan per browser untuk hari itu.
 const EDIT_KEY='omaopa-addprod-edit';
 const loadEdit=d=>{try{const v=JSON.parse(localStorage.getItem(EDIT_KEY)||'null');return v&&v.date===d?v:{date:d};}catch{return {date:d};}};
 const saveEdit=v=>{try{localStorage.setItem(EDIT_KEY,JSON.stringify(v));}catch{}};
 function planFromQty(base,cf,qty){
  const alloc=[];for(const [key,q] of Object.entries(qty||{})){const n=Math.round(+q||0);if(n<=0)continue;const [id,l]=key.split('|'),lab=+l;const x=base.cands.find(c=>c.src==='prod'&&c.id===id&&c.lab===lab)||base.stub?.(id,lab);if(x)alloc.push({x,q:n});}
  if(!alloc.length)return null;const e=evaluate(alloc,cf),chk=passes(e,cf);return {alloc,e,leftShare:chk.ls,units:unitsOf(alloc),ok:chk.ok};
 }
 // Filter area (owner 2026-11-30, bug "Semua outlet ada Jogja, pilih Jogja malah tidak ada"): satu angkatan bisa
 // dibagi ke beberapa area, jadi rencana khusus satu area sering tidak untung. Bila rencana utama mengirim ke area
 // itu, tampilkan rencana utama (pembagian hanya outlet area itu) + hitungan "kalau hanya area ini". Bila tidak,
 // tampilkan hitungan khusus area itu walau belum aman / rugi, supaya angkanya tetap terlihat.
 // Owner 2026-11-30: area yang tidak untung kalau sendirian JANGAN disarankan; cukup keterangan kebutuhannya, kenapa
 // tidak untung sendirian, dan gabungan dengan rute lain yang worth it (mis. Jogja + Solo).
 function areaPlan(c,ids,lite){
  const cf=cfg(),base=candidates(c,cf,0,ids);base.only=ids;if(base.late||!base.cands.length)return base;
  let {best}=search(base,cf);if(best){best.ok=true;return {...base,best,infoBy:lite?null:deadline(c,cf,base,best)};}
  const sizes=window.ForecastProduction?.sizes?.()||{},need=new Map();for(const x of base.cands.filter(x=>x.src==='prod'))need.set(x.lab,(need.get(x.lab)||0)+x.mean);
  const units=[...need].filter(([,v])=>v>=1).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([lab])=>({lab,k:1,size:sizes[UNIT.get(lab)[1]]||12}));
  const trial=units.length?planFromUnits(base,cf,units,null):null;
  // Gabungan: area ini + satu rute lain (rute yang tidak memuat outlet area ini).
  const combos=[];if(!lite)for(const route of Object.values(cf.routes)){if(route.ids.some(id=>ids.has(id)))continue;
   const only=new Set([...ids,...route.ids]),b2=candidates(c,cf,0,only);if(!b2.cands.length)continue;const s2=search(b2,cf).best;
   if(s2&&s2.alloc.some(a=>ids.has(a.x.id)))combos.push({route:route.name,routes:s2.e.used,plan:s2});}
  combos.sort((a,b)=>b.plan.e.ev-a.plan.e.ev);
  return {...base,best:null,areaInfo:{need:[...need].sort((a,b)=>b[1]-a[1]),trial,combos:combos.slice(0,3)}};
 }
 function plan0(c,ids){
  if(ids){const net=plan(c,null),ao=areaPlan(c,ids),area=window.ForecastStock?.currentArea?.()||null;
   if(net.best&&net.best.alloc.some(a=>ids.has(a.x.id)))return {...net,only:ids,area,areaView:true,areaOnly:ao.best||null,areaOnlyInfo:ao.areaInfo||null};
   return {...ao,area,areaOnlyMode:true};}
  const cf=cfg(),base=candidates(c,cf,0,ids),d=window.ForecastStock.today(),st=ids?null:loadSticky(d);base.only=ids;
  if(base.late||!base.cands.length){if(base.late&&!ids)saveSticky(null);return {...base,stickyDropped:!!st};}
  let {best,bestAny}=search(base,cf),kept=false;if(best)best.ok=true;
  const ed=loadEdit(d);let forced=false,manual=false;
  // Owner 2026-11-30: rute pilihan manual yang tidak lolos ambang (peluang untung/sisa) JANGAN ditampilkan sebagai saran;
  // cukup keterangan kenapa tidak disarankan.
  if(Array.isArray(ed.routes)){const f=searchProd(base,cf,ed.routes);best=f.best||null;if(best){best.units=unitsOf(best.alloc);best.ok=true;}bestAny=f.best||f.bestAny||null;if(bestAny)bestAny.units=unitsOf(bestAny.alloc);forced=true;}
  if(ed.qty&&Object.keys(ed.qty).length){const qq=ids?Object.fromEntries(Object.entries(ed.qty).filter(([k])=>ids.has(k.split('|')[0]))):ed.qty;const m=Object.keys(qq).length?planFromQty(base,cf,qq):null;if(m){best=m;manual=true;}}
  // Filter area: tetap tampilkan rencana terbaik area itu walau belum lolos (label Belum aman), supaya forecaster bisa menilai.
  if(ids&&!best&&bestAny&&bestAny.e.ev>0){best=bestAny;best.units=unitsOf(best.alloc);best.ok=false;}
  if(forced||manual||ids)return {...base,best,bestAny,forced,manual,edit:ed,area:ids?window.ForecastStock?.currentArea?.():null,infoBy:deadline(c,cf,base,best)};
  const sig=us=>(us||[]).filter(u=>u.src!=='stock'&&u.src!=='stockp').map(u=>u.lab+'x'+u.k).sort().join(',');
  if(st&&best&&sig(best.units)===sig(st.units)){kept=true;}
  else if(st){const sp=planFromUnits(base,cf,st.units,st.routes);
   if(relaxedOk(sp,cf)&&(!best||best.e.ev<sp.e.ev*1.3)){best=sp;kept=true;}}
  if(best){if(!kept)saveSticky({date:d,since:base.now,routes:best.e.used,units:best.units.filter(u=>u.src==='prod').map(u=>({lab:u.lab,k:u.k,size:u.size}))});}
  else if(st)saveSticky(null);
  return {...base,best,bestAny,edit:ed,kept,keptSince:kept?st.since:null,changedFrom:!kept&&st&&best?st.units:null,stickyDropped:!best&&!!st,infoBy:deadline(c,cf,base,best)};
 }
 // ---------- Tampilan ----------
 const F=()=>window.ForecastStock;
 const lab=l=>F()?.LABELS?.[l]||String(l),name=id=>F()?.name?.(id)||id;
 let last=null,stockForm=false,stockMsg='';
 const byProduct=(alloc,src)=>{const m=new Map();for(const a of alloc.filter(a=>a.x.src===src)){const k=a.x.lab;if(!m.has(k))m.set(k,new Map());const r=m.get(k);r.set(a.x.route,(r.get(a.x.route)||0)+a.q);}return m;};
 function waText(r){const b=r.best;if(!b)return '';const L=[];
  const prod=b.units.filter(u=>u.src==='prod'),stk=b.units.filter(u=>u.src==='stock'||u.src==='stockp');
  if(prod.length){L.push(`TAMBAH PRODUKSI (kabari tim produksi paling lambat ${hm(r.infoBy??r.now)}; produksi mulai ±${hm(r.start)}, siap ±${hm(r.ready)}):`);for(const u of prod)L.push(`- ${lab(u.lab)}: ${u.k} angkatan = ${nf(u.k*u.size)} pcs`);L.push(`Total ${nf(prod.reduce((s,u)=>s+u.k,0))} angkatan = ${nf(prod.reduce((s,u)=>s+u.k*u.size,0))} pcs`);}
  if(stk.length){if(L.length)L.push('');L.push('KIRIM DARI STOK CHIFFON PABRIK:');for(const u of stk)L.push(`- ${lab(u.lab)}: ${nf(u.k)} pcs (${u.src==='stock'?`berangkat ±${hm(r.readyStock)}`:'ikut mobil produksi'})`);}
  for(const rn of b.e.used){const rows=b.alloc.filter(a=>a.x.route===rn).sort((a,b)=>a.x.arr-b.x.arr),ids=[...new Set(rows.map(a=>a.x.id))];
   L.push('',`${rn}:`);for(const id of ids)L.push(`${name(id)}: ${rows.filter(a=>a.x.id===id).map(a=>`${lab(a.x.lab)} ${a.q}${a.x.src!=='prod'?' (stok)':''}`).join(', ')} · tiba ±${hm(rows.find(a=>a.x.id===id).x.arr)}`);}
  return L.join('\n');}
 // Warna per kue supaya mudah dibaca (owner 2026-11-30).
 const chip=(l,q,extra='')=>`<span class="ap-chip k${l}"${extra}>${esc(lab(l))}${q!=null?` <b>${nf(q)}</b>`:''}</span>`;
 // Chiffon kurang (owner 2026-11-30): ringkas per area (tertutup), klik untuk rincian per outlet. Latar putih.
 function chiffonNote(r,ids){
  const xs=(r.cands||[]).filter(x=>x.src==='stock'&&(!ids||ids.has(x.id))&&x.mean>=1);if(!xs.length)return '';
  const S=window.ForecastStock,by=new Map();for(const x of xs){if(!by.has(x.id))by.set(x.id,[]);by.get(x.id).push(x);}
  const outs=[...by].map(([id,its])=>({id,its:its.sort((a,b)=>b.mean-a.mean),tot:its.reduce((s,x)=>s+x.mean,0)}));
  const groups=S.areaGroups(outs.sort((a,b)=>b.tot-a.tot),o=>o.id).map(g=>({...g,tot:g.items.reduce((s,o)=>s+o.tot,0)})).sort((a,b)=>b.tot-a.tot);
  const sumChips=g=>{const m=new Map();for(const o of g.items)for(const x of o.its)m.set(x.lab,(m.get(x.lab)||0)+x.mean);return [...m].sort((a,b)=>b[1]-a[1]).map(([l,q])=>chip(l,Math.round(q))).join('');};
  return `<section class="tx-sec"><div class="tx-head"><h3>Chiffon kurang</h3><span>${nf(outs.length)} outlet · ±${nf(xs.reduce((s,x)=>s+x.mean,0))} pcs</span></div><p class="tx-sub">Chiffon tidak ikut tambah produksi. Ambil dari stok Chiffon di pabrik, atau transfer antar-outlet bila ada yang lebih. Klik area untuk rincian per outlet.</p>${groups.map(g=>`<details class="ap-area"><summary><b>${esc(g.title)}</b><span>${nf(g.items.length)} outlet · kurang ±${nf(g.tot)} pcs</span><span class="ap-sumchips">${sumChips(g)}</span></summary><div class="st-scroll"><table class="ap-table"><thead><tr><th>Outlet</th><th>Kurang</th></tr></thead><tbody>${g.items.map(o=>`<tr><td>${S.outletTag(o.id,g.centers)}</td><td class="ap-chiprow">${o.its.map(x=>chip(x.lab,Math.round(x.mean))).join('')}</td></tr>`).join('')}</tbody></table></div></details>`).join('')}</section>`;
 }
 function stockBox(r){
  const s=r.stock,can=window.ForecastTransferAPI?.canWrite?.(),labs=[...CHIFFON],pl=s?.src==='plan'?s:s?.plan;
  if(stockForm&&can)return `<form class="ap-stock" data-ap-stockform><b>Stok Chiffon di pabrik yang boleh dipakai siang ini</b><span>Isi pcs yang boleh dikirim hari ini (0 bila tidak ada).${pl?' Angka awal = kelebihan pembulatan angkatan di rencana produksi besok.':''}</span><div class="ap-stock-grid">${labs.map(l=>`<label>${esc(lab(l))}<input type="number" min="0" max="500" step="1" name="l${l}" value="${s?.items?.[l]??''}" placeholder="0"></label>`).join('')}</div><div class="ap-stock-act"><button type="submit" class="st-copy st-rec">Simpan stok</button><button type="button" class="st-copy" data-ap-stockcancel>Batal</button>${stockMsg?`<em>${esc(stockMsg)}</em>`:''}</div></form>`;
  if(!s)return `<div class="ap-stock warn"><b>Stok Chiffon di pabrik belum diketahui</b><span>Rencana produksi untuk besok belum tersimpan (minimal 10 outlet). Saran di bawah hanya untuk produk utama (Ogura, Malmil, Mini). Isi stok Chiffon manual supaya Chiffon ikut dihitung.</span>${can?'<button type="button" class="st-copy st-rec" data-ap-stockedit>Isi stok Chiffon</button>':''}</div>`;
  const list=labs.filter(l=>s.items[l]>0).map(l=>`${esc(lab(l))} ${nf(s.items[l])}`).join(' · ')||'tidak ada yang bebas (0 pcs)';
  const detail=pl?`<small class="ap-stock-src">Dari rencana produksi untuk besok (${nf(pl.n)} outlet tersimpan): ${labs.filter(l=>pl.made[l]).map(l=>`${esc(lab(l))} diproduksi ${nf(pl.made[l])}, untuk pembagian malam ${nf(pl.need[l])}`).join(' · ')||'tidak ada Chiffon'}.</small>`:'';
  return `<div class="ap-stock"><b>Stok Chiffon pabrik yang boleh dipakai siang ini</b><span>${list} · ${s.src==='manual'?`diisi manual ${esc(s.name||'')}${s.time?` ${esc(s.time.replace(':','.'))}`:''}`:'otomatis = kelebihan pembulatan angkatan'}</span>${can?`<button type="button" class="st-copy" data-ap-stockedit>${s.src==='manual'?'Ubah':'Ubah manual'}</button>`:''}${detail}</div>`;
 }
 function prodTable(b,src,cf){
  const inS=x=>src==='stock'?(x==='stock'||x==='stockp'):x===src;
  const m=new Map();for(const a of b.alloc.filter(a=>inS(a.x.src))){if(!m.has(a.x.lab))m.set(a.x.lab,new Map());const r=m.get(a.x.lab);r.set(a.x.route,(r.get(a.x.route)||0)+a.q);}
  const us0=b.units.filter(u=>inS(u.src));if(!us0.length)return '';
  const us=src==='stock'?[...new Set(us0.map(u=>u.lab))].map(l=>{const xs=us0.filter(u=>u.lab===l);return {lab:l,k:xs.reduce((s,u)=>s+u.k,0),size:1,when:[...new Set(xs.map(u=>u.src==='stock'?'sekarang':'ikut mobil produksi'))].join(' + ')};}):us0;
  const routes=[...new Set(b.alloc.filter(a=>inS(a.x.src)).map(a=>a.x.route))];
  return `<table class="ap-table ap-prod"><thead><tr><th>Produk</th>${src==='prod'?'<th>Angkatan</th>':''}<th>Jumlah</th>${src==='stock'?'<th>Berangkat</th>':''}${routes.map(rn=>`<th>${esc(rn)}</th>`).join('')}</tr></thead><tbody>${us.map(u=>`<tr><td>${chip(u.lab)}</td>${src==='prod'?`<td><b>${nf(u.k)}</b> × ${nf(u.size)} pcs</td>`:''}<td>${nf(u.k*u.size)} pcs</td>${src==='stock'?`<td>${esc(u.when)}</td>`:''}${routes.map(rn=>`<td>${nf(m.get(u.lab)?.get(rn)||0)||'—'}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
 }
 // Desain ulang 2026-11-30: kartu keputusan + linimasa, kotak produksi per kue, 4 kartu angka, pembagian per rute,
 // bagian sekunder (Chiffon, kekurangan per outlet, cara menghitung) dilipat.
 function view(c,ids){
  const r=plan(c,ids);last=r;const cf=r.cf,S=window.ForecastStock,only=r.only||ids||null;
  const how=`<details class="tx-how"><summary>Cara menghitung</summary><p>Dihitung ulang tiap tarikan data (15 menit) dari laju jual hari ini per outlet × produk dan pola jam outlet itu sendiri. Hanya outlet × produk yang <b>penjualannya melebihi stok hari ini</b>. Kekurangan = permintaan <b>setelah kue tiba</b> yang tidak tertutup sisa stok dan transfer yang disarankan. Produksi mulai ±15 menit setelah tim produksi dikabari, dalam angkatan utuh sesuai Pengaturan; <b>batas paling lambat mengabari</b> = jam terakhir rencana yang sama masih lolos semua syarat. Untung pabrik = harga ke outlet − HPP pabrik untuk kue yang laku/terbuang − ongkir; untung outlet = (harga jual polos − harga ke outlet) × perkiraan laku − rugi kue sisa. Saran keluar bila total untung, peluang untung total <b>dan</b> outlet ≥ ${nf(cf.minProb)}%, dan perkiraan sisa ≤ ${nf(cf.maxLeft)}%. Saran yang sudah muncul dipertahankan kecuali kondisi jelas memburuk. Simulasi ${N} kemungkinan. Angka-angka diatur di Pengaturan › Operasional.</p></details>`;
  const sbox=chiffonNote(r,ids);
  const step=(lbl,t,on)=>`<li class="${on?'on':''}"><span>${lbl}</span><b>${t}</b></li>`;
  if(r.late)return `<section class="ap-hero no"><div class="ap-hero-main"><span class="ap-tag">Tambah produksi</span><h2>Sudah terlalu sore</h2><p>Produksi mulai ±${hm(r.start)} baru siap ±${hm(r.ready)}; kue tidak sempat terjual sebelum tutup 20.00.</p></div></section>${sbox}${how}`;
  const rows=(r.cands||[]).filter(x=>x.src==='prod'&&(!ids||ids.has(x.id))).sort((a,b)=>b.mean*b.margin-a.mean*a.margin);
  const groups=S.areaGroups(rows,x=>x.id),sHead='<thead><tr><th>Outlet</th><th>Produk</th><th>Stok habis</th><th>Kue tambahan tiba</th><th>Kurang</th></tr></thead>';
  const row=(x,cs)=>`<tr><td>${S.outletTag(x.id,cs)}</td><td>${chip(x.lab)}</td><td>${x.it.st==='habis'?`sudah habis${x.soldOut?` ${hm(x.soldOut)}`:''}`:x.soldOut?`±${hm(x.soldOut)}`:'—'}</td><td>±${hm(x.arr)}</td><td><b>±${nf(x.mean)} pcs</b></td></tr>`;
  const gapList=rows.length?`<section class="tx-sec"><div class="tx-head"><h3>Kekurangan per outlet</h3><span>${nf(rows.length)} outlet-produk · ±${nf(rows.reduce((s,x)=>s+x.mean,0))} pcs</span></div><p class="tx-sub">Perkiraan pembeli yang tidak kebagian kue, dari jam kue tambahan bisa tiba sampai tutup. Klik area untuk rincian.</p>${groups.map(g=>S.areaBlock(g,-1,`${nf(new Set(g.items.map(x=>x.id)).size)} outlet · ±${nf(g.items.reduce((s,x)=>s+x.mean,0))} pcs`,`<table class="ap-table">${sHead}<tbody>${g.items.map(x=>row(x,g.centers)).join('')}</tbody></table>`)).join('')}</section>`:'';
  // Owner 2026-11-30: centang rute mengikuti area. Area dipilih -> hanya rute area itu (tercentang, info). Semua area ->
  // semua rute tercentang; melepas centang = pilihan manual.
  const areaMode=!!only,inArea=rn=>!only||cf.routes[rn].ids.some(id=>only.has(id));
  const allRoutes=Object.keys(cf.routes).filter(rn=>inArea(rn)&&((r.cands||[]).some(x=>x.src==='prod'&&x.route===rn)||(r.rainOut||[]).some(x=>x.route===rn&&(!only||only.has(x.id))))),selR=areaMode?allRoutes:(r.edit?.routes||allRoutes);
  const bar=allRoutes.length?`<div class="ap-routes"><span class="ap-tag">Rute dikirimi</span>${allRoutes.map(rn=>`<label class="ap-rt${selR.includes(rn)?' on':''}${areaMode?' fixed':''}"><input type="checkbox" data-ap-route="${esc(rn)}" ${selR.includes(rn)?'checked':''} ${areaMode?'disabled':''}>${esc(rn)}</label>`).join('')}<small>${areaMode?`mengikuti area ${esc(r.area||'terpilih')}`:r.forced?'sebagian rute dilepas manual':'semua rute dihitung'}${r.manual?' · pembagian diubah manual':''}</small>${rainBar(r,only)}${r.forced||r.manual?'<button type="button" class="st-copy" data-ap-reset>Kembalikan ke saran sistem</button>':''}</div>`:'';
  const b=r.best;
  if(!b&&r.areaInfo){const I=r.areaInfo,nm=esc(r.area||'area ini'),tot=I.need.reduce((s,[,v])=>s+v,0),tr=I.trial;
   const trTxt=tr?`Kalau tetap tambah khusus ${nm}: ${tr.units.filter(u=>u.src==='prod').map(u=>`${esc(lab(u.lab))} 1 angkatan (${nf(u.size)} pcs)`).join(', ')} → perkiraan laku ±${nf(tr.e.sold)} pcs, sisa ±${nf(tr.e.left)} pcs, ${tr.e.ev>=0?`untung tipis ±${rp(tr.e.ev)} tapi belum aman`:`rugi ±${rp(-tr.e.ev)}`}.`:'';
   const combos=I.combos.length?`<div class="ap-combos"><b>Worth it bila digabung dengan rute lain:</b>${I.combos.map(cb=>{const e=cb.plan.e,k=cb.plan.units.filter(u=>u.src==='prod').reduce((s,u)=>s+u.k,0);return `<div class="ap-combo"><span><b>${nm} + ${esc(cb.route)}</b> → ${nf(k)} angkatan (${cb.plan.units.filter(u=>u.src==='prod').map(u=>`${esc(lab(u.lab))} ${u.k}`).join(', ')})</span><em>untung ±${rp(e.ev)} · peluang ${nf(Math.min(e.p,e.outletP))}% · sisa ±${nf(e.left)} pcs</em><button type="button" class="st-copy st-rec" data-ap-combo="${esc(cb.routes.join('|'))}">Pakai gabungan ini</button></div>`;}).join('')}</div>`:`<p class="ap-note">Belum ada gabungan dengan rute lain yang untung saat ini.</p>`;
   return `${bar}<section class="ap-hero no ap-info"><div class="ap-hero-main"><span class="ap-tag">Tambah produksi · area ${nm}</span><h2>${nm} butuh ±${nf(tot)} pcs</h2>
    <div class="ap-prodlist">${I.need.map(([l,v])=>`<div class="ap-prod-i"><i class="dot k${l}"></i><b>${esc(lab(l))}</b><span>±${nf(v)} pcs</span><em>1 angkatan = ${nf((window.ForecastProduction?.sizes?.()||{})[UNIT.get(l)?.[1]]||12)}</em></div>`).join('')}</div>
    <p class="ap-note warn"><b>Tidak disarankan tambah khusus ${nm}</b> — kebutuhannya lebih kecil dari satu angkatan. ${trTxt}</p>${combos}${lostNote(r,ids)}</div></section>${gapList}${how}`;}
  if(!b){const a=r.bestAny;
   const why=!r.cands.length?'Stok dan transfer yang disarankan masih cukup sampai kue tambahan bisa tiba.':a&&a.e.ev>0?`Pilihan terbaik (${a.units.map(u=>`${lab(u.lab)} ${u.k} angkatan`).join(', ')}) memang bisa untung ±${rp(a.e.ev)}, tapi belum aman: peluang outlet untung ${nf(a.e.outletP)}% (ambang ${nf(cf.minProb)}%) dan perkiraan sisa ±${nf(a.e.left)} dari ${nf(a.e.left+a.e.sold)} pcs (${nf(a.leftShare??0)}%, batas ${nf(cf.maxLeft)}%).`:'Tambahan omzet belum menutup HPP, risiko sisa, dan ongkos kirim.';
   return `${bar}<section class="ap-hero no"><div class="ap-hero-main"><span class="ap-tag">Tambah produksi${r.area?` · khusus area ${esc(r.area)}`:''}</span><h2>${r.forced?(a&&a.e.ev>0?'Tidak disarankan untuk rute pilihan ini':'Rute ini belum ada kekurangan yang bisa ditambah'):'Belum perlu tambah produksi'}</h2><p>${why}</p>${lostNote(r,ids)}${r.stickyDropped?'<p class="ap-note">Saran sebelumnya dibatalkan karena kondisi jelas memburuk (penjualan melambat atau risiko sisa naik).</p>':''}</div><ol class="ap-line">${step('Kalau dikabari',hm(r.now),true)}${step('Produksi mulai',`±${hm(r.start)}`)}${step('Kue siap',`±${hm(r.ready)}`)}</ol></section>${!ids&&!r.forced?areaSummary(c,r):''}${sbox}${gapList}${how}`;}
  const e=b.e,prodU=b.units.filter(u=>u.src==='prod'),batches=prodU.reduce((s,u)=>s+u.k,0),pcs=prodU.reduce((s,u)=>s+u.k*u.size,0);
  // Owner 2026-12-18: filter area harus mengubah angka utama -> tampilkan bagian area terpilih dari saran utama.
  const aw=r.areaView&&only?(()=>{const m=new Map();for(const a of b.alloc)if(a.x.src==='prod'&&only.has(a.x.id)&&a.q>0)m.set(a.x.lab,(m.get(a.x.lab)||0)+a.q);const list=[...m].sort((x,y)=>y[1]-x[1]);return {list,pcs:list.reduce((t,[,q])=>t+q,0)};})():null;
  const strong=b.ok!==false&&e.p>=95&&e.outletP>=95&&b.leftShare<=cf.maxLeft*.6,unsafe=b.ok===false;
  const arrs=b.alloc.map(a=>a.x.arr),deadline=r.infoBy!=null&&r.infoBy>r.now+.05?r.infoBy:null;
  const hero=`<section class="ap-hero"><div class="ap-hero-main">
    <div class="ap-hero-top"><span class="ap-tag">Tambah produksi${r.areaView?` · saran utama, ditampilkan untuk area ${esc(r.area||'terpilih')}`:r.area?` · khusus area ${esc(r.area)}`:''}</span><span class="ap-verdict2${strong?' strong':''}${unsafe?' bad':''}">${b.trial?(e.ev<0?'Rugi, tidak disarankan':'Belum aman'):unsafe?'Belum aman':strong?'Sangat direkomendasikan':'Direkomendasikan'}</span>${r.manual?'<span class="ap-kept2">pembagian manual</span>':r.forced?'<span class="ap-kept2">rute dipilih manual</span>':''}${r.kept?`<span class="ap-kept2" title="Saran dipertahankan supaya tidak berubah-ubah; berubah hanya bila kondisi jelas memburuk atau ada rencana yang jauh lebih menguntungkan.">dipertahankan sejak ±${hm(r.keptSince)}</span>`:''}</div>
    ${aw?`<h2>±${nf(aw.pcs)} pcs untuk ${esc(r.area||'area ini')}</h2><p class="ap-note">Bagian area ini dari saran utama <b>${nf(batches)} angkatan · ${nf(pcs)} pcs</b> (semua area). Satu angkatan dibagi ke beberapa area, jadi jumlah yang diproduksi tetap mengikuti saran utama; angka omzet & untung di bawah juga untuk semua area.</p>`:`<h2>${nf(batches)} angkatan · ${nf(pcs)} pcs</h2>`}
    <p class="ap-say2">Berpeluang menghasilkan omzet <b>±${rp(e.rev)}</b> dengan ${e.ev>=0?`untung bersih <b>±${rp(e.ev)}</b>`:`justru <b>rugi ±${rp(-e.ev)}</b>`}. Namun ada peluang <b>±${nf(e.left)} pcs tidak laku</b>${e.waste>=.5?` (Malmil ±${nf(e.waste)} pcs jadi waste)`:''}, rugi ±${rp(e.wasteRp)}.</p>
    ${unsafe?`<p class="ap-note warn">Belum aman: peluang untung outlet ${nf(e.outletP)}% (ambang ${nf(cf.minProb)}%), perkiraan sisa ${nf(b.leftShare)}% (batas ${nf(cf.maxLeft)}%). Tetap bisa dikirim bila forecaster yakin.</p>`:''}<div class="ap-prodlist">${aw?aw.list.map(([l,q])=>{const u=prodU.find(v=>v.lab===l);return `<div class="ap-prod-i"><i class="dot k${l}"></i><b>${esc(lab(l))}</b><span>±${nf(q)} pcs</span><em>dari ${nf(u?u.k:0)} angkatan (${nf(u?u.k*u.size:0)} pcs)</em></div>`;}).join(''):prodU.map(u=>`<div class="ap-prod-i"><i class="dot k${u.lab}"></i><b>${esc(lab(u.lab))}</b><span>${nf(u.k)} angkatan</span><em>${nf(u.k*u.size)} pcs${u.spare?` · ${nf(u.spare)} lebih`:''}</em></div>`).join('')}</div>
    ${lostNote(r,only)}${r.areaView?areaOnlyNote(r):''}${r.changedFrom?`<p class="ap-note">Diperbarui karena kondisi berubah jelas (sebelumnya: ${r.changedFrom.map(u=>`${esc(lab(u.lab))} ${u.k} angkatan`).join(', ')}).</p>`:''}
   </div>
   <div class="ap-hero-side">${(b.ok===false||b.trial)?`<div class="ap-deadline calm"><span>Tim produksi</span><strong>Belum perlu dikabari</strong><small>rencana ini belum aman; kabari hanya bila forecaster yakin</small></div>`:followBox(r,b,deadline)||(deadline?`<div class="ap-deadline"><span>Kabari tim produksi</span><strong>paling lambat ${hm(deadline)}</strong><small>±${nf(Math.round((deadline-r.now)*60))} menit lagi</small></div>`:`<div class="ap-deadline urgent" role="alert"><span><i class="ap-pulse" aria-hidden="true"></i>Kabari tim produksi</span><strong>SEKARANG</strong><small>tiap 15 menit terlambat, kue tiba lebih sore dan peluang laku turun</small></div>`)}${(b.ok!==false&&!b.trial&&window.ForecastTransferAPI?.canWrite?.()&&!followState(r).done)?'<button type="button" class="st-copy st-rec ap-done" data-ap-done>Tandai sudah dikabari ke tim produksi</button>':''}
    <ol class="ap-line">${step('Dikabari',deadline?`≤ ${hm(deadline)}`:hm(r.now),true)}${step('Produksi mulai',`±${hm(r.start)}`)}${step('Kue siap',`±${hm(r.ready)}`)}${step('Tiba di outlet',`±${hm(Math.min(...arrs))}–${hm(Math.max(...arrs))}`)}</ol>
    <button type="button" class="st-copy ap-copy" data-ap-copy>Salin pesan untuk tim produksi</button></div>
  </section>`;
  const make=`<section class="tx-sec"><div class="tx-head"><h3>Yang harus diproduksi</h3><span>${nf(batches)} angkatan · ${nf(pcs)} pcs</span></div><div class="ap-make">${prodU.map(u=>`<div class="ap-make-i k${u.lab}"><b>${esc(lab(u.lab))}</b><strong>${nf(u.k)} angkatan</strong><span>${nf(u.k)} × ${nf(u.size)} = ${nf(u.k*u.size)} pcs</span></div>`).join('')}</div></section>`;
  const kpis=`<div class="tx-kpis four">
   <div class="tx-kpi money"><span>Untung bersih</span><strong>${rp(e.ev)}</strong><small>pabrik ${rp(e.factory-e.cost)} · outlet ${rp(e.outlet)}</small></div>
   <div class="tx-kpi ok"><span>Omzet tambahan</span><strong>${rp(e.rev)}</strong><small>±${nf(e.sold)} pcs laku</small></div>
   <div class="tx-kpi warn"><span>Risiko sisa</span><strong>±${nf(e.left)} pcs</strong><small>rugi ±${rp(e.wasteRp)}${e.waste>=.5?` · Malmil waste ±${nf(e.waste)}`:''}</small></div>
   <div class="tx-kpi ${e.outletP<cf.minProb?'bad':'info'}"><span>Peluang untung</span><strong>${nf(Math.min(e.p,e.outletP))}%</strong><small>total ${nf(e.p)}% · outlet ${nf(e.outletP)}% · ongkir ${rp(e.cost)}</small></div>
  </div>`;
  const cards=e.trips.map(key=>{const [rn,src]=key.split('|'),rws=b.alloc.filter(a=>a.x.route===rn&&(a.x.src==='prod'||a.x.src==='stockp')).sort((a,b)=>a.x.arr-b.x.arr),route=cf.routes[rn],outs=[...new Set(rws.map(a=>a.x.id))],tot=rws.reduce((s,a)=>s+a.q,0);
   return `<article class="tx-card"><header><div class="tx-route"><b>Pabrik</b><i aria-hidden="true">→</i><b>${esc(rn)}</b></div><div class="tx-meta"><span>${nf(tot)} pcs</span><span>berangkat ±${hm(r.ready)}</span><span>tiba ±${hm(Math.min(...rws.map(a=>a.x.arr)))}–${hm(Math.max(...rws.map(a=>a.x.arr)))}</span><span>ongkir ${rp(route.cost)}</span></div></header>
    <div class="ap-dist2">${outs.map(id=>{const its=rws.filter(a=>a.x.id===id);return `<div class="ap-do"><div class="ap-do-h"><b>${esc(name(id))}</b><small>tiba ±${hm(its[0].x.arr)}</small><strong>${nf(its.reduce((s,a)=>s+a.q,0))} pcs</strong></div><div class="ap-do-c">${its.map(a=>chip(a.x.lab,a.q,` title="kurang ±${nf(a.x.mean)}${a.x.soldOut?`, habis ±${hm(a.x.soldOut)}`:''}"`)).join('')}</div></div>`;}).join('')}</div></article>`;}).join('');
  const dist=`<section class="tx-sec"><div class="tx-head"><h3>Pembagian ke outlet</h3><span>${nf(e.trips.length)} rute</span></div><div class="tx-grid">${cards}</div></section>`;
  return bar+hero+kpis+editor(r,b,cf)+(!ids&&!r.forced&&!r.manual?areaSummary(c,r):'')+sbox+gapList+how;
 }
 // Owner 2026-11-30: catat saran sistem & kapan forecaster mengabari tim produksi (dipakai Performa Forecaster).
 // Disimpan di forecastTransfer sebagai catatan khusus: to 'saran-produksi' (saran + batas waktu) dan
 // to 'dikabari-produksi' (forecaster menandai sudah mengabari).
 const T_SARAN='saran-produksi',T_DONE='dikabari-produksi';
 const ms=t=>t?.toMillis?.()??(t?.seconds?t.seconds*1000:0);
 const unitSig=units=>(units||[]).filter(u=>u.src==='prod').map(u=>u.lab+'x'+u.k).sort().join(',');
 function followState(r){
  const d=window.ForecastStock.today(),L=(window.ForecastTransferLog?.stock?.()||[]).filter(t=>t.date===d);
  const sar=L.filter(t=>t.to===T_SARAN).sort((a,b)=>ms(a.at)-ms(b.at)),last=sar.at(-1),first=sar[0];
  const done=L.filter(t=>t.to===T_DONE&&(!first||ms(t.at)>=ms(first.at)-6e4)).sort((a,b)=>ms(a.at)-ms(b.at))[0]||null;
  const bm=String(first?.note||'').match(/batas (\d{1,2})[.:](\d{2})/),batas=bm?+bm[1]+ +bm[2]/60:null;
  return {first,last,done,batas};
 }
 let logGuard='';
 function logSaran(r,b,deadline){
  // Owner 2026-11-30: catat saran hanya saat akun FORECASTER yang membuka (bukan Master/SPV/dll).
  if(!window.ForecastRolePolicy?.forecasterOnly?.(window.ForecastAuth?.role))return;
  if(!window.ForecastTransferAPI?.canWrite?.()||b.ok===false||b.trial||r.forced||r.manual||r.area||r.areaView)return;
  const sig=unitSig(b.units),d=window.ForecastStock.today(),st=followState(r);if(st.last&&String(st.last.note||'').includes('['+sig+']'))return;if(logGuard===d+sig)return;logGuard=d+sig;
  const items={};for(const u of b.units.filter(u=>u.src==='prod'))items[u.lab]=(items[u.lab]||0)+u.k*u.size;
  const t=hm(r.now).replace('.',':'),batas=hm(deadline??r.now);
  window.ForecastTransferAPI.add({date:d,time:t,from:'sistem',to:T_SARAN,items,note:`batas ${batas} | ${b.units.filter(u=>u.src==='prod').reduce((s,u)=>s+u.k,0)} angkatan | untung ${Math.round(b.e.ev)} [${sig}]`}).catch(()=>{logGuard='';});
 }
 function followBox(r,b,deadline){
  logSaran(r,b,deadline);const st=followState(r);
  if(st.done){const tm=String(st.done.time||'').replace(':','.'),late=st.batas!=null&&(()=>{const [h,m]=String(st.done.time||'0:0').split(':').map(Number);return h+m/60>st.batas+.01;})();
   return `<div class="ap-deadline done"><span>Tim produksi</span><strong>Sudah dikabari ${esc(tm)}</strong><small>oleh ${esc(st.done.name||'-')}${late?` · terlambat dari batas ${hm(st.batas)}`:' · tepat waktu'}</small></div>`;}
  if(st.batas!=null&&r.now>st.batas+.01){const late=Math.round((r.now-st.batas)*60);
   return `<div class="ap-deadline urgent late" role="alert"><span><i class="ap-pulse" aria-hidden="true"></i>Terlambat mengabari</span><strong>Lewat ${nf(late)} menit</strong><small>batas mengabari ${hm(st.batas)}; segera kabari tim produksi atau tandai bila sudah</small></div>`;}
  return '';
 }
 // Rincian kerugian kalau tidak menambah: pembeli yang tidak kebagian, lost sales (harga jual polos), lost profit.
 function lostNote(r,only){
  const xs=(r.cands||[]).filter(x=>x.src==='prod'&&(!only||only.has(x.id)));if(!xs.length)return '';
  const pcs=xs.reduce((s,x)=>s+x.mean,0),sales=xs.reduce((s,x)=>s+x.mean*(x.price||0),0),profit=xs.reduce((s,x)=>s+x.mean*(x.margin||0),0);
  return `<p class="ap-lost"><b>Kalau tidak menambah:</b> ±${nf(pcs)} pembeli tidak kebagian kue → lost sales <b>±${rp(sales)}</b>, lost profit <b>±${rp(profit)}</b>.</p>`;
 }
 // Ringkasan per area saat "Semua area" (owner 2026-11-30): kurang berapa, perkiraan lost sales, dan ALASAN tidak
 // menambah (tidak worth it / rugi, peluang hujan tinggi, stok & transfer cukup, sudah masuk saran).
 function areaSummary(c,r){
  const S=window.ForecastStock,cf=r.cf,rows=[],inPlan=new Set((r.best?.alloc||[]).map(a=>a.x.id));
  for(const a of S.areaList()){const ids=new Set(c.outlets.filter(o=>a.ids.includes(o.id)||a.centers.includes(o.id)).map(o=>o.id));if(!ids.size)continue;
   const xs=(r.cands||[]).filter(x=>x.src==='prod'&&ids.has(x.id)),rain=(r.rainOut||[]).filter(x=>ids.has(x.id));
   const need=xs.reduce((s,x)=>s+x.mean,0)+rain.reduce((s,x)=>s+(x.need||0),0),lost=xs.reduce((s,x)=>s+x.mean*(x.price||0),0)+rain.reduce((s,x)=>s+(x.lost||0),0);
   if(need<1)continue;const why=[];let cls='';
   if(xs.some(x=>inPlan.has(x.id)))why.push('ikut saran tambah produksi');
   else if(xs.length){const ap=areaPlan(c,new Set(xs.map(x=>x.id)),true);
    if(ap.best?.ok){why.push('untung bila dikirim sendiri — pilih area ini untuk melihat rinciannya');}
    else{const tr=ap.areaInfo?.trial,small=ap.areaInfo?.need?.every(([l,v])=>v<((window.ForecastProduction?.sizes?.()||{})[UNIT.get(l)?.[1]]||12));
     why.push(small?`kurang dari 1 angkatan${tr?` (kalau tetap tambah ${tr.e.ev<0?`rugi ±${rp(-tr.e.ev)}`:`untung tipis ±${rp(tr.e.ev)}, belum aman`})`:''}`:`tidak worth it${tr?` (${tr.e.ev<0?`rugi ±${rp(-tr.e.ev)}`:`peluang untung ${nf(Math.min(tr.e.p,tr.e.outletP))}%`})`:''}`);cls='no';}}
   if(rain.length){why.push(`peluang hujan tinggi di ${rain.length} outlet (${rain.map(x=>`${esc(name(x.id))} ${nf(x.p)}%`).join(', ')})`);cls=cls||'rain';}
   if(!why.length)why.push('stok & transfer masih cukup');
   rows.push({title:a.title,need,lost,why,cls});}
  if(!rows.length)return '';rows.sort((a,b)=>b.lost-a.lost);
  return `<section class="tx-sec ap-sum"><div class="tx-head"><h3>Ringkasan per area</h3><span>kurang ±${nf(rows.reduce((s,x)=>s+x.need,0))} pcs · lost sales ±${rp(rows.reduce((s,x)=>s+x.lost,0))}</span></div>
   <div class="st-scroll"><table class="ap-table"><thead><tr><th>Area</th><th>Kurang</th><th>Perkiraan lost sales</th><th>Kenapa tidak menambah</th></tr></thead><tbody>${rows.map(x=>`<tr><td><b>${esc(x.title)}</b></td><td>±${nf(x.need)} pcs</td><td>±${rp(x.lost)}</td><td class="ap-why ${x.cls}">${x.why.join(' · ')}</td></tr>`).join('')}</tbody></table></div></section>`;
 }
 function areaOnlyNote(r){const a=r.areaOnly,nm=esc(r.area||'area ini');
  if(!a){const I=r.areaOnlyInfo,tot=I?I.need.reduce((s,[,v])=>s+v,0):0;return `<p class="ap-note warn">Kalau hanya untuk ${nm} saja: butuh ±${nf(tot)} pcs, lebih kecil dari satu angkatan → <b>tidak disarankan sendirian</b>${I?.trial?` (${I.trial.e.ev>=0?`untung tipis ±${rp(I.trial.e.ev)}, belum aman`:`rugi ±${rp(-I.trial.e.ev)}`})`:''}. Saran di atas worth it karena digabung dengan area lain.</p>`;}
  const e=a.e,k=a.units.filter(u=>u.src==='prod').reduce((s,u)=>s+u.k,0);
  return `<p class="ap-note${a.ok?'':' warn'}"><b>Kalau hanya untuk ${nm} saja:</b> ${nf(k)} angkatan (${a.units.filter(u=>u.src==='prod').map(u=>`${esc(lab(u.lab))} ${u.k}`).join(', ')}) → ${e.ev>=0?`untung ±${rp(e.ev)}`:`rugi ±${rp(-e.ev)}`}, peluang untung ${nf(Math.min(e.p,e.outletP))}%, sisa ±${nf(e.left)} pcs${a.ok?' (aman)':' — belum aman, karena satu angkatan lebih besar dari kebutuhan area ini saja'}.</p>`;}
 function rainBar(r,only){const cf=r.cf,ro=(r.rainOut||[]).filter(x=>!only||only.has(x.id));
  if(r.rainLoading)return '<span class="ap-rain muted">memuat ramalan hujan…</span>';
  if(r.rainFailed)return '<span class="ap-rain muted">ramalan hujan belum bisa dimuat, semua outlet dihitung</span>';
  if(!ro.length)return `<span class="ap-rain ok">tidak ada outlet dengan peluang hujan di atas ${nf(cf.rainMax)}%</span>`;
  return `<span class="ap-rain">Tidak dihitung, peluang hujan di atas ${nf(cf.rainMax)}%: ${ro.sort((a,b)=>b.p-a.p).map(x=>`<b>${esc(name(x.id))} ${nf(x.p)}%</b>`).join(', ')}</span>`;}
 // Tabel pembagian yang bisa diubah (outlet x kue) per rute + unduh gambar untuk tim packing.
 function editor(r,b,cf){
  const S=window.ForecastStock,ed=r.edit||{},routes=(ed.routes||b.e.used).filter(rn=>cf.routes[rn]&&(!r.only||cf.routes[rn].ids.some(id=>r.only.has(id)))),q=new Map();for(const a of b.alloc)q.set(a.x.id+'|'+a.x.lab,(q.get(a.x.id+'|'+a.x.lab)||0)+a.q);
  const labs=[...new Set([...b.units.filter(u=>u.src==='prod').map(u=>u.lab),...(ed.labs||[])])].sort((x,y)=>x-y),extra=UNITS.map(u=>u[0]).filter(l=>!labs.includes(l));
  const sizes=window.ForecastProduction?.sizes?.()||{};
  const cards=routes.map(rn=>{const route=cf.routes[rn],ids=route.ids.filter(id=>S.name(id)&&(!r.only||r.only.has(id))),sum=l=>ids.reduce((s,id)=>s+(q.get(id+'|'+l)||0),0),tot=labs.reduce((s,l)=>s+sum(l),0);
   return `<article class="tx-card"><header><div class="tx-route"><b>Pabrik</b><i aria-hidden="true">→</i><b>${esc(rn)}</b></div><div class="tx-meta"><span>${nf(tot)} pcs</span><span>berangkat ±${hm(r.ready)}</span><span>ongkir ${rp(route.cost)}</span></div></header>
    <div class="st-scroll"><table class="ap-edit"><thead><tr><th>Outlet</th>${labs.map(l=>`<th>${chip(l)}</th>`).join('')}<th>Total</th></tr></thead><tbody>${ids.map(id=>{const t=labs.reduce((s,l)=>s+(q.get(id+'|'+l)||0),0);return `<tr class="${t?'':'zero'}"><td><b>${esc(S.name(id))}</b><small>tiba ±${hm(arrival(route,id,r.ready))}</small></td>${labs.map(l=>{const v=q.get(id+'|'+l)||0,cand=(r.cands||[]).find(x=>x.src==='prod'&&x.id===id&&x.lab===l);return `<td><input type="number" min="0" max="300" step="1" inputmode="numeric" data-ap-q="${esc(id)}|${l}" value="${v||''}" placeholder="0" title="${cand?`kurang ±${nf(cand.mean)}`:'belum tercatat kurang'}"${cand?' class="need"':''}></td>`;}).join('')}<td><b>${t||''}</b></td></tr>`;}).join('')}</tbody>
    <tfoot><tr><td>Total</td>${labs.map(l=>`<td>${nf(sum(l))}</td>`).join('')}<td>${nf(tot)}</td></tr></tfoot></table></div></article>`;}).join('');
  const need=labs.map(l=>{const p=routes.reduce((s,rn)=>s+cf.routes[rn].ids.reduce((a,id)=>a+(q.get(id+'|'+l)||0),0),0),size=sizes[UNIT.get(l)[1]]||12,k=Math.ceil(p/size-1e-9);return `<span>${chip(l)} ${nf(p)} pcs → <b>${nf(k)} angkatan</b>${k*size-p?` (lebih ${nf(k*size-p)})`:''}</span>`;}).join('');
  return `<section class="tx-sec"><div class="tx-head"><h3>Pembagian ke outlet</h3><div class="ap-edit-acts">${extra.length?`<select data-ap-addlab aria-label="Tambah kue"><option value="">+ Tambah kue</option>${extra.map(l=>`<option value="${l}">${esc(lab(l))}</option>`).join('')}</select>`:''}<button type="button" class="st-copy st-rec" data-ap-dl>Unduh gambar untuk packing</button></div></div>
   <p class="tx-sub">Angka bisa diubah langsung (tekan Enter / pindah kolom). Kotak bergaris hijau = outlet yang tercatat kurang kue itu. Angkatan, untung-rugi, dan risiko sisa dihitung ulang otomatis.</p>
   <div class="ap-need">${need}</div><div class="tx-grid ap-edit-grid">${cards}</div><p class="ap-dl-msg" hidden></p></section>`;
 }
 const DOTC={0:'#e8c86a',1:'#a77a5a',2:'#e2d27a',3:'#c49a74',4:'#e2d27a',5:'#c49a74',6:'#7cc28f',7:'#eba88a',8:'#e19478',9:'#e3bb6b',11:'#8eaedb',12:'#aac0e3'};
 function routeImages(r){
  const b=r.best;if(!b)return [];const S=window.ForecastStock,cf=r.cf,SH=window.ForecastShipping,q=new Map();for(const a of b.alloc)q.set(a.x.id+'|'+a.x.lab,(q.get(a.x.id+'|'+a.x.lab)||0)+a.q);
  const labs=[...new Set(b.alloc.map(a=>a.x.lab))].sort((x,y)=>x-y),d=S.today(),out=[];
  for(const rn of [...new Set(b.alloc.map(a=>a.x.route))]){const route=cf.routes[rn],ids=route.ids.filter(id=>labs.some(l=>q.get(id+'|'+l)));if(!ids.length)continue;const g=(SH?.groups||[]).find(x=>x.name===rn);
   const rows=labs.filter(l=>ids.some(id=>q.get(id+'|'+l))).map(l=>({label:lab(l),dot:DOTC[l]||null,values:ids.map(id=>q.get(id+'|'+l)||''),total:ids.reduce((s,id)=>s+(q.get(id+'|'+l)||0),0)}));
   const cv=SH.drawTable({title:`Tambahan Produksi · ${rn} · tiba ±${hm(Math.min(...b.alloc.filter(a=>a.x.route===rn).map(a=>a.x.arr)))}`,accent:g?.color||'#3d5566',soft:g?.soft,showTotal:true,totalLabel:'TOTAL',colLabels:ids.map(id=>S.name(id)),sections:[{rows}]});
   out.push({name:`Tambahan ${rn} ${d}.png`,canvas:cv});}
  return out;
 }
 async function downloadImages(btn){
  const msg=btn.closest('.tx-sec')?.querySelector('.ap-dl-msg'),say=t=>{if(msg){msg.hidden=!t;msg.textContent=t;}};
  if(!window.ForecastShipping?.drawTable){say('Pembuat gambar belum termuat. Coba muat ulang halaman.');return;}
  try{const imgs=routeImages(last);if(!imgs.length){say('Belum ada pembagian untuk diunduh.');return;}
   for(const im of imgs){const blob=await new Promise(res=>im.canvas.toBlob(res,'image/png')),u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=im.name;a.style.display='none';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000);await new Promise(res=>setTimeout(res,250));}
   say(`${imgs.length} gambar diunduh: ${imgs.map(i=>i.name.replace(/ \d{4}-\d{2}-\d{2}\.png$/,'')).join(', ')}.`);}
  catch(e){say('Gagal membuat gambar: '+e.message);}
 }
 function copy(btn){const text=waText(last);if(!text)return;const done=()=>{const t=btn.textContent;btn.textContent='Tersalin ✓';btn.classList.add('ok');setTimeout(()=>{btn.textContent=t;btn.classList.remove('ok');},1800);};
  const fb=()=>{const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');done();}catch{}ta.remove();};
  try{navigator.clipboard.writeText(text).then(done,fb);}catch{fb();}}
 const repaint=()=>window.ForecastStock?.paint?.();
 document.addEventListener('click',e=>{
  const b=e.target.closest?.('#st-root [data-ap-copy]');if(b){copy(b);return;}
  const dl=e.target.closest?.('#st-root [data-ap-dl]');if(dl){downloadImages(dl);return;}
  const dn=e.target.closest?.('#st-root [data-ap-done]');if(dn){const r=last,b=r?.best;if(!b)return;const items={};for(const u of b.units.filter(u=>u.src==='prod'))items[u.lab]=(items[u.lab]||0)+u.k*u.size;dn.disabled=true;dn.textContent='Menyimpan…';window.ForecastTransferAPI.add({date:window.ForecastStock.today(),time:hm(window.ForecastStock.nowHour()).replace('.',':'),from:'forecaster',to:T_DONE,items,note:`${b.units.filter(u=>u.src==='prod').reduce((s,u)=>s+u.k,0)} angkatan [${unitSig(b.units)}]`}).then(repaint,()=>{dn.disabled=false;dn.textContent='Belum tersimpan, coba lagi';});return;}
  const cbb=e.target.closest?.('#st-root [data-ap-combo]');if(cbb){const ed=loadEdit(window.ForecastStock.today());ed.routes=cbb.dataset.apCombo.split('|');delete ed.qty;saveEdit(ed);window.ForecastStock?.setArea?.('all');repaint();return;}
  if(e.target.closest?.('#st-root [data-ap-reset]')){saveEdit({date:window.ForecastStock.today()});repaint();return;}
  if(e.target.closest?.('#st-root [data-ap-stockedit]')){stockForm=true;stockMsg='';repaint();return;}
  if(e.target.closest?.('#st-root [data-ap-stockcancel]')){stockForm=false;stockMsg='';repaint();}
 });
 document.addEventListener('change',e=>{
  const t=e.target;if(!t.closest?.('#st-root'))return;const d=window.ForecastStock.today(),ed=loadEdit(d);
  if(t.dataset.apRoute!==undefined){const boxes=[...document.querySelectorAll('#st-root [data-ap-route]')],on=boxes.filter(x=>x.checked).map(x=>x.dataset.apRoute);if(on.length===boxes.length)delete ed.routes;else ed.routes=on;delete ed.qty;saveEdit(ed);t.blur();repaint();return;}
  if(t.dataset.apAddlab!==undefined){const l=+t.value;if(t.value!==''){ed.labs=[...new Set([...(ed.labs||[]),l])];saveEdit(ed);}t.blur();repaint();return;}
  if(t.dataset.apQ!==undefined){if(!ed.qty){ed.qty={};for(const a of last?.best?.alloc||[]){const k=a.x.id+'|'+a.x.lab;ed.qty[k]=(ed.qty[k]||0)+a.q;}if(!ed.routes&&last?.best)ed.routes=last.best.e.used.slice();}
   const v=Math.max(0,Math.min(300,Math.round(Number(t.value)||0)));ed.qty[t.dataset.apQ]=v;saveEdit(ed);t.blur();repaint();}
 });
 document.addEventListener('submit',async e=>{
  const f=e.target.closest?.('#st-root [data-ap-stockform]');if(!f)return;e.preventDefault();
  const items={};let any=false;for(const l of CHIFFON){const v=Math.round(Number(f.elements['l'+l]?.value)||0);if(v<0||v>500){stockMsg='Jumlah harus 0–500 pcs.';repaint();return;}if(v>0){items[l]=v;any=true;}}
  if(!any)items[STOCK_EMPTY]=1; // penanda "sudah diisi, stok kosong"
  const S=window.ForecastStock,h=S.nowHour(),m=Math.round(h*60);
  try{await window.ForecastTransferAPI.add({date:S.today(),time:String(Math.floor(m/60)%24).padStart(2,'0')+':'+String(m%60).padStart(2,'0'),from:'pabrik',to:'stok-chiffon',items,note:'Stok Chiffon di pabrik'});stockForm=false;stockMsg='';}
  catch{stockMsg='Belum tersimpan. Coba lagi.';}
  repaint();
 });
 // Jumlah angkatan + pcs stok yang disarankan (untuk lencana tab), tanpa menggambar.
 function badge(c){try{const r=plan(c);last=r;return r.best?r.best.units.reduce((s,u)=>s+(u.src==='prod'?u.k:0),0)||1:0;}catch{return 0;}}
 // Catatan Master (owner 2026-12-07): potret ringkas saran utama (tanpa rute/angka pilihan manual) untuk dicatat di latar.
 function snapshot(c){try{if(!c?.ok)return null;const r=plan(c);const b=r.best;if(!b||b.ok===false||b.trial||r.forced||r.manual)return null;const prod=b.units.filter(u=>u.src==='prod');if(!prod.length)return null;
  return {now:r.now,batas:r.infoBy??r.now,ready:r.ready,ev:Math.round(b.e.ev||0),routes:b.e.used||[],units:prod.map(u=>`${u.lab}x${u.k}x${u.size}`).join(' '),alloc:b.alloc.filter(a=>a.x.src==='prod').map(a=>`${a.x.id}:${a.x.lab}:${a.q}:${(+a.x.arr).toFixed(2)}`).join(';')};}catch{return null;}}
 return {view,plan,badge,cfg,DEF,DEF_ROUTES,OSRM,chiffonStock,snapshot,waText:()=>waText(last)};
})();
