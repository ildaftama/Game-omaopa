// Tab Waste & Lost Sales (owner 2026-11-24). Masih tahap dibangun sampai seluruh data dipastikan.
// Waste dari tab WASTE tim. Stok dari Daily Report: kolom waste hari ini adalah sisa kemarin, jadi
// produk dianggap habis bila stok setelah waste masih ada, lalu stok akhir 0 tanpa transfer keluar.
// Owner 2026-11-27: lost sales dari riwayat lost harian (dokumen privat _5): jam habis x pola jual per jam outlet,
// semua produk. 1-26 Nov dari transaksi ESB, sesudahnya otomatis dari stok berjalan 15 menit.
window.ForecastWasteLost=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const nf=v=>Math.round(v||0).toLocaleString('id-ID'),pc=(v,d=2)=>v==null||!Number.isFinite(v)?'—':v.toLocaleString('id-ID',{minimumFractionDigits:d,maximumFractionDigits:d})+'%';
 const rp=v=>{const n=Math.abs(v||0);if(n>=1e9)return 'Rp'+(v/1e9).toLocaleString('id-ID',{maximumFractionDigits:2})+' M';if(n>=1e6)return 'Rp'+(v/1e6).toLocaleString('id-ID',{maximumFractionDigits:1})+' jt';if(n>=1e3)return 'Rp'+nf(v/1e3)+' rb';return 'Rp'+nf(v);};
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
 const FAMILIES=[['Ogura',['Ogura Cheese','Ogura Choco']],['Malmil',['Malmil Cheese','Malmil Choco','Malmil Cheese Less Sugar','Malmil Choco Less Sugar']],['Mini',['Mini Ogura']],['Chiffon',['Chiffon Keju','Chiffon Ekstra Keju','Chiffon Butter','Chiffon Kurma','Chiffon Lite Ekstra Keju','Chiffon Lite Keju']],['Roti',['Roti Sosis','Roti Abon','Roti Coklat','Roti Coklat Keju','Roti Coklat Pisang','Roti Vanilla']],['Sweet Layer',['Sweet Layer 150 ml','Sweet Layer 300 ml','Sweet Layer Tiramisu']]];
 // Owner 2026-12-18: Sweet Layer ikut analisa produk. Omzet produknya tidak ada di data omzet per produk, jadi dihitung
 // dari terjual (lost harian / ringkasan bulanan) x harga. Waste Sweet Layer = yang benar-benar dibuang (kedaluwarsa), bukan sisa harian.
 const NO_GP=new Set(['Sweet Layer 150 ml','Sweet Layer 300 ml','Sweet Layer Tiramisu']);
 const ORDER=FAMILIES.flatMap(f=>f[1]);
 // Estimasi lost baru untuk 4 produk utama: varian kecil terlalu jarang terjual untuk diukur dari data harian.
 const PRICE_NAME={'Ogura Cheese':'Ogura Cheese','Ogura Choco':'Ogura Chocolate','Malmil Cheese':'Malmil Cheese','Malmil Choco':'Malmil Chocolate'};
 const SALES_LABEL=['Ogura Cheese','Ogura Choco','Malmil Cheese','Malmil Choco','Mini Ogura','Mini Ogura','Mini Ogura','Chiffon Keju','Chiffon Ekstra Keju','Chiffon Butter','Chiffon Lite Ekstra Keju','Chiffon Lite Keju','Roti Sosis','Roti Abon','Roti Coklat','Roti Coklat Pisang','Roti Coklat Keju','Roti Vanilla','Malmil Cheese Less Sugar','Malmil Choco Less Sugar'];
 const SOLD_OUT_OFTEN=40,NOT_SELLING=.5;
 const state={areaSel:'',detail:null,dsort:'rp',period:'mtd',day:null,from:null,to:null,dFrom:null,dTo:null,cmp:'',cFrom:null,cTo:null,area:null,outlet:null};try{const v=JSON.parse(localStorage.getItem('omaopa-wl-period')||'{}');for(const k of ['period','day','from','to','dFrom','dTo','cmp','cFrom','cTo'])if(typeof v[k]==='string')state[k]=v[k];}catch{}
 const rememberPeriod=()=>{try{localStorage.setItem('omaopa-wl-period',JSON.stringify({period:state.period,day:state.day,from:state.from,to:state.to,dFrom:state.dFrom,dTo:state.dTo,cmp:state.cmp,cFrom:state.cFrom,cTo:state.cTo}));}catch{}};
 const shiftM=(m,n)=>{const [y,mm]=m.split('-').map(Number),t=y*12+mm-1+n;return `${Math.floor(t/12)}-${String(t%12+1).padStart(2,'0')}`;};
 const mLabel=(m,long)=>new Date(m+'-01T00:00:00Z').toLocaleDateString('id-ID',{month:long?'long':'short',year:'numeric',timeZone:'UTC'});
 // Owner 2026-11-27: bulan-bulan lama memakai ringkasan bulanan (dokumen privat _6) karena stok harian hanya 75 hari.
 const LM=()=>window.ForecastLostMonthly;
 // Owner 2026-11-27: bulan 2025 (sebelum rekap waste tim di web) memakai waste Daily Report di ringkasan bulanan (sel ke-7).
 const recapItems=()=>window.DAILY_RECAP_SUMMARY?.wasteItems||window.WASTE_LOST_ITEMS||{};
 function lmOnly(){const items=recapItems(),have=new Set(Object.keys(items).filter(d=>Object.keys(items[d]).length).map(d=>d.slice(0,7)));return Object.keys(LM()?.months||{}).filter(m=>!have.has(m)).sort();}
 const monthDays=m=>{const [y,mo]=m.split('-').map(Number),n=new Date(Date.UTC(y,mo,0)).getUTCDate();return Array.from({length:n},(_,i)=>`${m}-${String(i+1).padStart(2,'0')}`);};
 let hppCache=null;
 // Nominal waste di web = HPP (rekap waste tim); bulan lama memakai HPP rata-rata per produk dari rekap itu.
 function hppFor(l){const items=recapItems(),key=window.DAILY_RECAP_SUMMARY?.updatedAt||Object.keys(items).length;if(hppCache?.key!==key){const t={};for(const day of Object.values(items))for(const o of Object.values(day))for(const [k,[p,n]] of Object.entries(o)){const x=t[k]||(t[k]=[0,0]);x[0]+=p||0;x[1]+=n||0;}hppCache={key,map:Object.fromEntries(Object.entries(t).filter(([,x])=>x[0]>0).map(([k,x])=>[k,x[1]/x[0]]))};}return hppCache.map[l]||window.ForecastWasteSource?.hpp?.(l)||0;}
 // Owner 2026-11-27: saring per area (Center + anggota, Stand Alone) untuk melihat area mana yang kurang perform.
 function areaOpts(){const api=window.ForecastTopdown?.areas?.(),out=[];for(const a of api?.CLUSTERS||[])out.push({key:a.name,label:`${a.name} · Center ${a.centers.map(x=>name(x)).join(', ')} + ${Math.max(0,a.ids.filter(x=>!a.centers.includes(x)).length)} anggota`,ids:a.ids});if(api?.STAND_ALONE?.length)out.push({key:'Stand Alone',label:`Stand Alone · ${api.STAND_ALONE.length} outlet tanpa Center`,ids:api.STAND_ALONE});return out;}
 const areaIds=k=>areaOpts().find(a=>a.key===k)?.ids||null;let selected='__all__',cache=null,healthCache=null;for(const ev of ['forecast-data-refreshed','forecast-sources-loaded'])window.addEventListener?.(ev,()=>{cache=null;healthCache=null;});
 const name=id=>window.OUTLET_INTELLIGENCE?.outlets?.[id]?.name||id;
 const limits=()=>({waste:window.ForecastSettings?.get?.().thresholds?.waste||3.5});
 const tone=(v,lim)=>v==null?'':v>lim?'hot':v>=lim*.9?'mid':'ok';
 const span=ds=>!ds.length?'belum ada data':ds[0]===ds.at(-1)?`${+ds[0].slice(8)}/${+ds[0].slice(5,7)}`:`${+ds[0].slice(8)}/${+ds[0].slice(5,7)} – ${+ds.at(-1).slice(8)}/${+ds.at(-1).slice(5,7)}`;
 const range=(a,b)=>{const x=nf(a),y=nf(b);return x===y?x:`${x}–${y}`;};
 const rpRange=(a,b)=>{const x=rp(a),y=rp(b);return x===y?x:`${x} – ${y}`;};
 const dayType=d=>{const w=new Date(d+'T00:00:00Z').getUTCDay();return w===0||w===6?'we':'wd';};
 const flow=v=>{const sell=v[0]-(v[6]||0);return {sell,sold:Math.max(0,sell-v[4]),empty:v[5]===1&&sell>0&&v[4]<=0&&!v[3]};};
 const quant=(s,p)=>{const i=(s.length-1)*p,l=Math.floor(i);return s[l]+(s[Math.ceil(i)]-s[l])*(i-l);};
 // Owner 2026-11-30: rentang HARI + pembanding. Hari hanya bisa dipilih di bulan yang punya data harian
 // (bulan lama hanya ringkasan bulanan, tidak bisa dipotong per hari).
 const addD=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const yesterday=()=>addD(today(),-1);
 function minDay(){const lm=LM()?.months||{},items=recapItems(),ds=Object.keys(items).filter(d=>Object.keys(items[d]).length&&!lm[d.slice(0,7)]).sort();return ds[0]||addD(today(),-60);}
 const clampD=d=>{const lo=minDay(),hi=yesterday();return !d?null:d<lo?lo:d>hi?hi:d;};
 // Owner 2026-12-04: pantau per hari -- satu tanggal, geser dengan tombol ‹ ›.
 const oneDay=()=>clampD(state.day)||yesterday();
 function dayRange(){let a=clampD(state.dFrom)||addD(yesterday(),-6),b=clampD(state.dTo)||yesterday();if(a>b)[a,b]=[b,a];return [a,b];}
 const nDays=(a,b)=>Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/864e5)+1;
 const shiftMonthD=(d,n)=>{const [y,m,dd]=d.split('-').map(Number),t=new Date(Date.UTC(y,m-1+n,1)),last=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+1,0)).getUTCDate();return `${t.getUTCFullYear()}-${String(t.getUTCMonth()+1).padStart(2,'0')}-${String(Math.min(dd,last)).padStart(2,'0')}`;};
 // Rentang pembanding dari rentang utama [a,b].
 function cmpRange(a,b){
  if(state.cmp==='prev'){const n=nDays(a,b);return [addD(a,-n),addD(a,-1)];}
  if(state.cmp==='week')return [addD(a,-7),addD(b,-7)];
  if(state.cmp==='month')return [shiftMonthD(a,-1),shiftMonthD(b,-1)];
  if(state.cmp==='year')return [shiftMonthD(a,-12),shiftMonthD(b,-12)];
  if(state.cmp==='custom'){let x=state.cFrom||addD(a,-nDays(a,b)),y=state.cTo||addD(a,-1);if(x>y)[x,y]=[y,x];return [x,y];}
  return null;
 }
 // Rentang yang memotong bulan berformat ringkasan bulanan (tidak utuh sebulan) tidak bisa dihitung per hari.
 function partialMonthly(a,b){const lm=LM()?.months||{},t=today();for(const m of new Set([a.slice(0,7),b.slice(0,7)]))if(lm[m]){const days=monthDays(m).filter(d=>d<t);if(a>days[0]||b<days.at(-1))return m;}return null;}
 function dates(all){
  const t=today(),past=all.filter(d=>d<t).sort();
  if(state.period==='days'){const [a,b]=dayRange();return past.filter(d=>d>=a&&d<=b);}
  if(state.period==='day'){const d=oneDay();return past.filter(x=>x===d);}
  if(state.period==='7')return past.slice(-7);
  if(/^y:\d{4}$/.test(state.period)){const y=state.period.slice(2);return past.filter(d=>d.startsWith(y+'-'));}
  if(['3m','6m','year','range'].includes(state.period)){const cur=t.slice(0,7);let from=state.period==='3m'?shiftM(cur,-2):state.period==='6m'?shiftM(cur,-5):state.period==='year'?cur.slice(0,4)+'-01':state.from||shiftM(cur,-2),to=state.period==='range'?state.to||cur:cur;if(from>to)[from,to]=[to,from];return past.filter(d=>d.slice(0,7)>=from&&d.slice(0,7)<=to);}
  if(state.period==='prev'){const [y,m]=t.split('-').map(Number),p=m===1?`${y-1}-12`:`${y}-${String(m-1).padStart(2,'0')}`;return past.filter(d=>d.startsWith(p));}
  return past.filter(d=>d.startsWith(t.slice(0,7)));
 }
 // Patokan penjualan normal per outlet x produk x hari kerja/akhir pekan, rentang P75-P90.
 function baselines(stock){
  const key=stock?.updatedAt||'';if(cache?.key===key)return cache.map;
  const raw=new Map(),t=today();
  for(const [d,day] of Object.entries(stock?.days||{})){if(d>=t)continue;const type=dayType(d);
   for(const [id,cells] of Object.entries(day))for(const [k,v] of Object.entries(cells)){const l=stock.labels[+k];if(!PRICE_NAME[l]||v[5]!==1)continue;const f=flow(v);if(f.sell<=0)continue;const m=`${id}|${l}|${type}`;if(!raw.has(m))raw.set(m,[]);raw.get(m).push(f.sold);}}
  const map=new Map();for(const [m,a] of raw){if(a.length<4)continue;a.sort((x,y)=>x-y);map.set(m,[quant(a,.75),quant(a,.9)]);}
  cache={key,map};return map;
 }
 const blank=()=>({pcs:0,nom:0,habis:0,low:0,high:0,lowRp:0,highRp:0,omzet:0,days:0,kirim:0,sold:0,est:0,tf:0,tfRp:0});
 // Harga jual untuk rupiah lost: realisasi outlet untuk 4 produk utama, selain itu harga acuan.
 const REF_PRICE={'Mini Ogura':57000/9,'Chiffon Keju':33000,'Chiffon Ekstra Keju':34000,'Chiffon Butter':34000,'Chiffon Lite Ekstra Keju':19000,'Chiffon Lite Keju':18000,'Roti Sosis':6500,'Roti Abon':7000,'Roti Coklat':6000,'Roti Coklat Keju':6000,'Roti Coklat Pisang':6000,'Roti Vanilla':6000,'Sweet Layer 150 ml':14000,'Sweet Layer 300 ml':25000,'Sweet Layer Tiramisu':40000,'Malmil Cheese Less Sugar':17000,'Malmil Choco Less Sugar':18000};
 const priceFor=(prices,id,l)=>(PRICE_NAME[l]?prices[id]?.[PRICE_NAME[l]]?.price:0)||REF_PRICE[l]||({'Ogura Cheese':56000,'Ogura Choco':56000,'Malmil Cheese':18800,'Malmil Choco':18800})[l]||0;
 const lostSrc=d=>{const s=window.ForecastLostDaily?.src?.[d];return s==='tx'||s==='live';};
 const addTo=(a,b)=>{for(const k of Object.keys(a))a[k]+=b[k]||0;return a;};
 function collect(opt={}){
  const stock=window.STOCK_DAILY,items=recapItems(),only=lmOnly(),hasW=d=>!!(items[d]&&Object.keys(items[d]).length),wDays=Object.keys(items).filter(hasW);
  // Owner 2026-12-02: lost harian sudah ada sebelum tim mengisi tab WASTE (mis. awal bulan) -- tampilkan juga di
  // tampilan utama & pembanding, waste hari itu ditandai "belum diisi" dan tidak ikut persen waste.
  const lostOnly=opt.lostDays?[...Object.keys(window.ForecastLostDaily?.days||{}).filter(d=>lostSrc(d)&&!hasW(d)),...Object.keys(stock?.days||{}).map(d=>addD(d,-1)).filter(d=>!hasW(d)&&stock?.days?.[d])]:[];
  const avail=[...new Set([...wDays,...lostOnly,...only.flatMap(monthDays)])],ds=opt.dates?opt.dates(avail):dates(avail),onlySet=new Set(only);
  // Owner 2026-12-02: kalau tab WASTE tim belum diisi, ambil dari Daily Report: kolom waste besok pagi = sisa hari ini
  // yang dibuang (cocok dgn rekap tim 25-29 Nov), nominal pakai HPP rata-rata per produk dari rekap tim.
  const drW=d=>{const nd=stock?.days?.[addD(d,1)];if(!nd||!Object.keys(nd).length)return null;const out={};for(const [id,cells] of Object.entries(nd))for(const [k,v] of Object.entries(cells)){const l=stock.labels[+k],p=v[6]||0;if(!l||!p)continue;const e=(out[id]||(out[id]={}))[l]||(out[id][l]=[0,0]);e[0]+=p;e[1]+=p*hppFor(l);}return out;};
  const miss=ds.filter(d=>!hasW(d)&&!LM()?.months?.[d.slice(0,7)]),drItems={};for(const d of miss){const w=drW(d);if(w)drItems[d]=w;}
  const drWaste=miss.filter(d=>drItems[d]),noWaste=miss.filter(d=>!drItems[d]);const noW=new Set(noWaste);
  const ids=opt.all||selected==='__all__'?(!opt.all&&state.areaSel&&areaIds(state.areaSel))||window.PcsPanels?.data?.().sales?.outletIds||[]:[selected],gross=new Map(),grossProduct=new Map(),series=window.ForecastDashboard?.grossSeries?.(),base=baselines(stock),prices=window.FORECAST_REALIZED_PRICES?.outlets||{};
  if(series)for(const [id,s] of series.byOutlet)for(const pt of s){gross.set(pt.date+'|'+id,pt.gross);grossProduct.set(pt.date+'|'+id,pt.grossProduct);}
  const prod={},out=new Map(ids.map(id=>[id,{id,omzet:0,sum:blank(),items:{}}]));
  const P=l=>prod[l]||(prod[l]=blank()),I=(o,l)=>o.items[l]||(o.items[l]=blank());
  for(const d of ds)for(const [id,o] of out){if(!noW.has(d)){o.omzet+=gross.get(d+'|'+id)||0;(grossProduct.get(d+'|'+id)||[]).forEach((v,p)=>{const l=SALES_LABEL[p];if(l&&v)P(l).omzet+=v;});}
   for(const [l,[pcs,nom]] of Object.entries((drItems[d]||items[d])?.[id]||{})){const nn=nom||(NO_GP.has(l)?pcs*hppFor(l):0);for(const x of [P(l),I(o,l)]){x.pcs+=pcs;x.nom+=nn;}o.sum.pcs+=pcs;o.sum.nom+=nom;}   // Sweet Layer: nilai HPP hanya untuk analisa produk; total outlet tetap
   if(LM()?.months?.[d.slice(0,7)])continue;
   const day=stock?.days?.[d]?.[id];if(!day)continue;
   for(const [k,v] of Object.entries(day)){const l=stock.labels[+k];if(!l)continue;const f=flow(v);P(l).kirim+=v[1];if(NO_GP.has(l)&&!noW.has(d)&&v[5]===1)P(l).omzet+=f.sold*priceFor(prices,id,l);if(v[5]===1&&f.sell>0)P(l).days++;if(f.empty)for(const x of [P(l),I(o,l),o.sum])x.habis++;}
   const ld=lostSrc(d)?window.ForecastLostDaily.days?.[d]?.[id]:null;
   if(ld)for(const [k,c] of Object.entries(ld)){const l=stock.labels[+k];if(!l)continue;const lost=c[1]||0,price=priceFor(prices,id,l);const lt=c[4]||0;for(const x of [P(l),I(o,l),o.sum]){x.est=1;x.sold+=c[0]||0;x.low+=lost;x.high+=lost;x.lowRp+=lost*price;x.highRp+=lost*price;x.tf+=lt;x.tfRp+=lt*price;}}
  }
  // Ringkasan bulanan: [terjual, lost murni, hari habis, hari berstok, kiriman].
  const lm=LM();if(lm?.months)for(const m of new Set(ds.map(d=>d.slice(0,7))))if(lm.months[m])for(const [id,o] of out){const cells=lm.months[m][id];if(!cells)continue;
   for(const [k,c] of Object.entries(cells)){const l=lm.labels?.[+k];if(!l)continue;const lost=c[1]||0,price=lm.prices?.[m]?.[k]||priceFor(prices,id,l),wp=onlySet.has(m)?c[6]||0:0,wn=wp*hppFor(l);P(l).kirim+=c[4]||0;P(l).days+=c[3]||0;if(NO_GP.has(l))P(l).omzet+=(c[0]||0)*price;for(const x of [P(l),I(o,l),o.sum]){x.habis+=c[2]||0;x.pcs+=wp;x.nom+=wn;x.est=1;x.sold+=c[0]||0;x.low+=lost;x.high+=lost;x.lowRp+=lost*price;x.highRp+=lost*price;x.tf+=c[5]||0;x.tfRp+=(c[5]||0)*price;}}}
  const rows=[...out.values()],total=rows.reduce((a,r)=>addTo(a,r.sum),blank()),omzet=rows.reduce((s,r)=>s+r.omzet,0);
  return {ds,rows,prod,total,omzet,noWaste,drWaste};
 }
 function areaGroups(c){
  const api=window.ForecastTopdown?.areas?.(),seen=new Set(),byId=new Map(c.rows.map(r=>[r.id,r])),groups=[];
  const push=(key,title,sub,ids)=>{const rows=ids.filter(id=>byId.has(id)&&!seen.has(id)).map(id=>{seen.add(id);return byId.get(id);});if(rows.length)groups.push({key,title,sub,rows,centers:api?.CLUSTERS?.find(x=>x.name===key)?.centers||[],sum:rows.reduce((a,r)=>addTo(a,r.sum),blank()),omzet:rows.reduce((s,r)=>s+r.omzet,0)});};
  for(const a of api?.CLUSTERS||[]){const list=a.centers.map(x=>name(x)+(a.ids.includes(x)?'':' (luar area)')).join(', ');push(a.name,a.name,`Center: ${list}`,a.ids);}
  push('Stand Alone','Stand Alone','Tanpa Center',api?.STAND_ALONE||[]);
  push('Lainnya','Lainnya','Belum masuk area',c.rows.map(r=>r.id));
  return groups.sort((a,b)=>b.sum.nom-a.sum.nom);
 }
 const lostPct=x=>x.sold+x.high>0?x.high/(x.sold+x.high)*100:null;
 const tfPct=x=>x.sold+x.tf>0?x.tf/(x.sold+x.tf)*100:null;
 const lostStat=x=>x.high>0?`<strong>${rp(x.highRp)}</strong><small>${nf(x.high)} pcs · ${pc(lostPct(x),1)} permintaan</small>`:x.est?'<strong>0</strong><small>tidak pernah habis</small>':'<strong class="na">—</strong><small>belum diestimasi</small>';
 const stat=(label,body,cls='')=>`<div class="wl-stat ${cls}"><span>${label}</span>${body}</div>`;

 // Kategori produk (owner 2026-12-18): pakai rupiah LOST vs rupiah WASTE (HPP), bukan hanya seberapa sering habis.
 // Laris WAJIB waste < 3% (HPP ÷ omzet) dan lost jauh lebih besar dari waste (≥2×) atau sering habis.
 const WIN_MAX=3,lostRpOf=p=>((p.lowRp||0)+(p.highRp||0))/2;
 function status(p,lim){const wr=p.omzet>0?p.nom/p.omzet*100:null,hr=p.days?p.habis/p.days*100:0,lr=lostRpOf(p),wn=p.nom||0;if(wr==null)return ['Belum terbaca','none'];
  if(wr>lim&&hr<SOLD_OUT_OFTEN&&lr<wn&&p.kirim>0&&p.pcs/p.kirim>=NOT_SELLING)return ['Tidak laku','bad'];
  if(wr<WIN_MAX&&((lr>0&&lr>=2*wn)||hr>=SOLD_OUT_OFTEN))return ['Laris','win'];
  if(wr<=lim)return ['Stabil','calm'];
  return lr>=wn||hr>=SOLD_OUT_OFTEN?['Cek penempatan','place']:['Kurang laku','slow'];}
 function productCard(l,c,lim){const p=c.prod[l],share=c.total.nom>0?p.nom/c.total.nom*100:0,wr=p.omzet>0?p.nom/p.omzet*100:null,[st,cls]=status(p,lim);return `<article class="wl-prod"><header><h4>${esc(l)}</h4><b class="wl-tag ${cls}">${st}</b></header><div class="wl-pair">${stat('Waste',`<strong>${rp(p.nom)}</strong><small>${nf(p.pcs)} pcs</small>`,'waste')}${stat('Lost murni',lostStat(p),'lost')}</div><div class="wl-shares"><div><span><b>${pc(share,1)}</b> dari total waste</span><i><em style="width:${Math.min(100,share).toFixed(1)}%"></em></i></div><div><span><b class="${tone(wr,lim)}">${pc(wr,1)}</b> dari omzet produk</span><small>Omzet ${rp(p.omzet)}</small></div></div></article>`;}
 function productView(c,L){
  const html=FAMILIES.map(([f,ls])=>{const cards=ls.filter(l=>c.prod[l]&&(c.prod[l].pcs||c.prod[l].habis)).map(l=>productCard(l,c,L.waste)).join('');return cards?`<div class="wl-family"><h3>${f}</h3><div class="wl-prods">${cards}</div></div>`:'';}).join('');
  return `<section class="wl-section"><h2>Per produk</h2><p class="wl-legend"><span><b class="wl-tag bad">Tidak laku</b> minimal separuh kiriman jadi waste</span><span><b class="wl-tag win">Laris</b> waste &lt; 3% (HPP ÷ omzet) dan lost jauh lebih besar dari waste</span><span><b class="wl-tag place">Cek penempatan</b> waste di atas batas, tapi lost (Rp) sebesar/lebih besar dari waste</span><span><b class="wl-tag slow">Kurang laku</b> waste di atas batas, lost lebih kecil dari waste</span><span><b class="wl-tag calm">Stabil</b> waste di bawah batas, lost tidak menonjol</span></p>${html||'<p class="wl-note">Belum ada data pada periode ini.</p>'}</section>`;
 }
 function outletDetail(r){
  const rows=ORDER.filter(l=>r.items[l]&&(r.items[l].pcs||r.items[l].habis)).map(l=>{const p=r.items[l];return `<li><span>${esc(l)}</span><b>${nf(p.pcs)} pcs</b><em>${p.high>0?`lost ${nf(p.high)} pcs · ${pc(lostPct(p),0)}`:p.habis?`habis ${nf(p.habis)} hari`:''}</em></li>`;}).join('');
  return `<ul class="wl-items">${rows||'<li><span>Tidak ada data produk.</span></li>'}</ul>`;
 }
 function areaPanel(a,L){
  const rows=[...a.rows].sort((x,y)=>y.sum.nom-x.sum.nom).map(r=>{const open=state.outlet===r.id,wp=r.omzet>0?r.sum.nom/r.omzet*100:null,center=a.centers.includes(r.id);
   return `<div class="wl-outlet ${open?'open':''}"><button type="button" data-wl-outlet="${esc(r.id)}" aria-expanded="${open}"><span class="wl-oname">${open?'▾':'▸'} ${esc(name(r.id))}${center?' <i>Center</i>':''}</span><span class="wl-onum"><small>Waste</small><b>${nf(r.sum.pcs)} pcs</b><em>${rp(r.sum.nom)} · <u class="${tone(wp,L.waste)}">${pc(wp,1)}</u></em></span><span class="wl-onum"><small>Lost murni</small><b>${r.sum.high>0?nf(r.sum.high)+' pcs':r.sum.est?'0':'—'}</b><em>${r.sum.high>0?`${rp(r.sum.highRp)} · ${pc(lostPct(r.sum),1)}`:r.sum.est?'tidak pernah habis':'belum diestimasi'}</em></span></button>${open?outletDetail(r):''}</div>`;}).join('');
  return `<div class="wl-panel"><h3>${esc(a.title)} <small>${a.rows.length} outlet</small></h3>${rows}</div>`;
 }
 function areaView(c,L){
  const groups=areaGroups(c);if(selected!=='__all__'&&groups[0])state.area=groups[0].key;
  const active=groups.find(a=>a.key===state.area);
  const cards=groups.map(a=>{const on=a===active,wp=a.omzet>0?a.sum.nom/a.omzet*100:null;return `<button type="button" class="wl-area ${on?'on':''}" data-wl-area="${esc(a.key)}" aria-expanded="${on}"><span class="wl-atitle">${esc(a.title)}</span><span class="wl-asub">${esc(a.sub)} · ${a.rows.length} outlet</span><span class="wl-pair">${stat('Waste',`<strong>${rp(a.sum.nom)}</strong><small>${nf(a.sum.pcs)} pcs · <u class="${tone(wp,L.waste)}">${pc(wp,1)}</u></small>`,'waste')}${stat('Lost murni',lostStat(a.sum),'lost')}</span></button>`;}).join('');
  const rk=groups.filter(a=>a.key!=='Lainnya').map(a=>({t:a.title,lost:lostPct(a.sum),waste:a.omzet>0?a.sum.nom/a.omzet*100:null})),worst=(k)=>[...rk].filter(r=>r[k]!=null).sort((x,y)=>y[k]-x[k])[0];
  const wl=worst('lost'),ww=worst('waste'),rank=rk.length>1?`<p class="wl-rank">${wl?`Lost tertinggi: <b>${esc(wl.t)}</b> ${pc(wl.lost,1)} dari permintaan`:''}${wl&&ww?' · ':''}${ww?`Waste tertinggi: <b>${esc(ww.t)}</b> ${pc(ww.waste,1)} dari omzet`:''}</p>`:'';
  return `<section class="wl-section"><h2>Per area</h2>${rank}<p class="wl-note">Klik area untuk melihat outlet di dalamnya. Pilih area di filter atas untuk melihat seluruh angka khusus area itu.</p><div class="wl-areas">${cards}</div>${active?areaPanel(active,L):''}</section>`;
 }
 function cmpPick(c){
  const opt=(v,t)=>`<option value="${v}"${state.cmp===v?' selected':''}>${t}</option>`,n=c.ds.length?nDays(c.ds[0],c.ds.at(-1)):0;
  let h=`<label class="wl-sel"><span>Bandingkan dengan</span><select data-wl-sel="cmp">${opt('','Tanpa pembanding')}${opt('prev',`Periode sebelumnya (${n} hari)`)}${opt('week','Minggu lalu, hari yang sama')}${opt('month','Bulan lalu, tanggal yang sama')}${opt('year','Tahun lalu, tanggal yang sama')}${opt('custom','Pilih rentang hari…')}</select></label>`;
  if(state.cmp==='custom'&&c.ds.length){const [x,y]=cmpRange(c.ds[0],c.ds.at(-1));h+=`<label class="wl-sel wl-date"><span>Pembanding dari</span><input type="date" data-wl-sel="cFrom" value="${x}" max="${yesterday()}"></label><label class="wl-sel wl-date"><span>Pembanding sampai</span><input type="date" data-wl-sel="cTo" value="${y}" max="${yesterday()}"></label>`;}
  return h;
 }
 const dShort=d=>`${+d.slice(8)}/${+d.slice(5,7)}${d.slice(0,4)!==today().slice(0,4)?'/'+d.slice(2,4):''}`;
 // Owner 2026-11-30: pembanding langsung di kartu (bukan tabel). Bila panjang rentang beda, pembanding
 // disetarakan ke jumlah hari periode ini.
 function cmpData(c){
  if(!state.cmp||!c.ds.length)return null;
  const [a,b]=[c.ds[0],c.ds.at(-1)],r=cmpRange(a,b);if(!r)return null;let [x,y]=r;
  const bad=state.period==='days'?partialMonthly(a,b):null;
  if(bad)return {msg:`Rentang ${dShort(a)} – ${dShort(b)} jatuh di ${mLabel(bad,true)} yang hanya punya ringkasan bulanan, jadi tidak bisa dipotong per hari. Pilih tanggal mulai ${dShort(minDay())}, atau pakai periode per bulan.`};
  // Owner 2026-11-30: pembanding yang jatuh di bulan ringkasan-bulanan (mis. Oktober) dipakai SEBULAN PENUH lalu
  // disetarakan ke jumlah hari periode ini, supaya "bulan ini vs bulan lalu" tetap bisa dibandingkan.
  const lm=LM()?.months||{},whole=[];
  if(lm[x.slice(0,7)]&&partialMonthly(x,x.slice(0,7)+'-31')){x=x.slice(0,7)+'-01';whole.push(x.slice(0,7));}
  if(lm[y.slice(0,7)]&&partialMonthly(y.slice(0,7)+'-01',y)){y=monthDays(y.slice(0,7)).at(-1);if(!whole.includes(y.slice(0,7)))whole.push(y.slice(0,7));}
  const k=collect({lostDays:true,dates:all=>all.filter(d=>d>=x&&d<=y).sort()});
  if(!k.ds.length)return {msg:`Belum ada data pembanding untuk ${dShort(x)} – ${dShort(y)}.`};
  const lab=whole.length&&x.slice(0,7)===y.slice(0,7)?`${mLabel(x.slice(0,7),true)}`:`${dShort(k.ds[0])} – ${dShort(k.ds.at(-1))}`;
  return {B:k,f:c.ds.length/k.ds.length,lab,eq:c.ds.length===k.ds.length,monthly:whole.length>0};
 }
 // Owner 2026-12-02: pembanding disederhanakan. Kesimpulan (lebih baik/buruk) dari RASIO (% omzet / % permintaan),
 // bukan dari nominal -- nominal ikut naik-turun karena jumlah penjualan, jadi bisa menyesatkan.
 const pts=v=>v.toLocaleString('id-ID',{minimumFractionDigits:1,maximumFractionDigits:1});
 function verdict(ra,rb,what){if(ra==null||rb==null)return null;const d=ra-rb;
  if(Math.abs(d)<0.2)return {cls:'',t:`Stabil · ${what} ${pc(rb,1)} → ${pc(ra,1)}`};
  return d<0?{cls:'good',t:`Lebih baik · ${what} turun ${pts(-d)} poin (${pc(rb,1)} → ${pc(ra,1)})`}:{cls:'bad',t:`Lebih buruk · ${what} naik ${pts(d)} poin (${pc(rb,1)} → ${pc(ra,1)})`};}
 const delta=(d,fmt,base)=>Math.abs(d)<(fmt===rp?500:.5)?'<span class="wl-cmp-d">≈ sama</span>':`<span class="wl-cmp-d">${d>0?'+':'−'}${fmt(Math.abs(d))}${base>0?` <small>(${d>0?'+':'−'}${nf(Math.abs(d)/base*100)}%)</small>`:''}</span>`;
 function vsLine(c,K,kind){
  if(!K||K.msg)return '';const A=c.total,B=K.B.total,f=K.f,wa=c.ds.length-c.noWaste.length,wb=K.B.ds.length-K.B.noWaste.length,fw=wb>0?wa/wb:0;
  if(kind==='waste'&&!(wa>0&&wb>0))return '';
  const [na,nb,qa,qb,ra,rb,unit,what]=kind==='waste'?[A.nom,B.nom*fw,A.pcs,B.pcs*fw,c.omzet>0?A.nom/c.omzet*100:null,K.B.omzet>0?B.nom/K.B.omzet*100:null,'% dari omzet','waste']
   :kind==='lost'?[A.highRp,B.highRp*f,A.high,B.high*f,lostPct(A),lostPct(B),'% dari permintaan','lost']:[A.tfRp,B.tfRp*f,A.tf,B.tf*f,tfPct(A),tfPct(B),'% dari permintaan','lost'];
  if(!(nb>0)&&!(na>0))return '';
  const v=verdict(ra,rb,what),eqNote=K.eq?'':`<small>disetarakan ${c.ds.length} hari</small>`;
  return `<div class="wl-cmp">${v?`<div class="wl-cmp-v ${v.cls}">${esc(v.t)}</div>`:''}<table class="wl-cmp-t"><thead><tr><th></th><th>Sekarang<small>${esc(span(c.ds))}</small></th><th>Pembanding<small>${esc(K.lab)}</small>${eqNote}</th><th>Selisih</th></tr></thead><tbody>
   ${ra!=null&&rb!=null?`<tr class="r"><th>${unit}</th><td>${pc(ra,1)}</td><td>${pc(rb,1)}</td><td><span class="wl-cmp-d ${v?.cls||''}">${Math.abs(ra-rb)<0.05?'≈ sama':(ra>rb?'+':'−')+pts(Math.abs(ra-rb))+' poin'}</span></td></tr>`:''}
   <tr><th>Nominal</th><td>${rp(na)}</td><td>${rp(nb)}</td><td>${delta(na-nb,rp,nb)}</td></tr>
   <tr><th>Pcs</th><td>${nf(qa)}</td><td>${nf(qb)}</td><td>${delta(qa-qb,x=>nf(x),qb)}</td></tr></tbody></table></div>`;
 }
 function view(){
  if(!window.DAILY_RECAP_SUMMARY&&!window.WASTE_LOST_ITEMS)return '<div class="workspace-empty">Data waste belum tersedia untuk akun ini.</div>';
  const c=collect({lostDays:true}),L=limits(),wp=c.omzet>0?c.total.nom/c.omzet*100:null,K=cmpData(c);
  const items=recapItems(),cur=today().slice(0,7),months=[...new Set([...Object.keys(items).map(d=>d.slice(0,7)),...lmOnly()])].filter(m=>m<=cur).sort(),pastYears=[...new Set(months.map(m=>m.slice(0,4)))].filter(y=>y<cur.slice(0,4)).sort().reverse();
  const opt=(v,t,on)=>`<option value="${esc(v)}"${on?' selected':''}>${esc(t)}</option>`;
  const oOpts=[...(document.getElementById('workspace-outlet')?.options||[])].filter(o=>o.value!=='__all__'),outletPick=oOpts.length?`<label class="wl-sel wl-sel-outlet"><span>Outlet</span><select data-wl-outlet-pick>${opt('__all__','Semua outlet',selected==='__all__')}${oOpts.map(o=>opt(o.value,o.textContent,selected===o.value)).join('')}</select></label>`:'';
  const aOpts=areaOpts();if(state.areaSel&&!aOpts.some(a=>a.key===state.areaSel))state.areaSel='';
  const areaPick=selected==='__all__'&&aOpts.length?`<label class="wl-sel wl-sel-area"><span>Area</span><select data-wl-sel="areaSel">${opt('','Semua area',!state.areaSel)}${aOpts.map(a=>opt(a.key,a.label,state.areaSel===a.key)).join('')}</select></label>`:'';
  const per=`<label class="wl-sel"><span>Periode</span><select data-wl-sel="period">${[['day','Per hari…'],['7','7 hari terakhir'],['mtd','Bulan ini'],['prev','Bulan lalu'],['3m','3 bulan terakhir'],['6m','6 bulan terakhir'],['year','Tahun '+cur.slice(0,4)],...pastYears.map(y=>['y:'+y,'Tahun '+y]),['days','Pilih rentang hari…'],['range','Pilih rentang bulan…']].map(([k,t])=>opt(k,t,state.period===k)).join('')}</select></label>${state.period==='day'?(()=>{const d=oneDay(),lo=minDay(),hi=yesterday();return `<div class="wl-sel wl-date wl-day"><span>Tanggal</span><div class="wl-daynav"><button type="button" data-wl-step="-1" aria-label="Hari sebelumnya" ${d<=lo?'disabled':''}>‹</button><input type="date" data-wl-sel="day" value="${d}" min="${lo}" max="${hi}"><button type="button" data-wl-step="1" aria-label="Hari berikutnya" ${d>=hi?'disabled':''}>›</button></div><small class="wl-dayname">${esc(dayName(d))}</small></div>`;})():''}${state.period==='days'?(()=>{const [a,b]=dayRange(),lo=minDay(),hi=yesterday();return `<label class="wl-sel wl-date"><span>Dari tanggal</span><input type="date" data-wl-sel="dFrom" value="${a}" min="${lo}" max="${hi}"></label><label class="wl-sel wl-date"><span>Sampai tanggal</span><input type="date" data-wl-sel="dTo" value="${b}" min="${lo}" max="${hi}"></label>`;})():''}${state.period==='range'?`<label class="wl-sel"><span>Dari bulan</span><select data-wl-sel="from">${months.map(m=>opt(m,mLabel(m,true),m===(state.from||shiftM(cur,-2)))).join('')}</select></label><label class="wl-sel"><span>Sampai bulan</span><select data-wl-sel="to">${months.map(m=>opt(m,mLabel(m,true),m===(state.to||cur))).join('')}</select></label>`:''}`;
  return `<div class="wl-build" role="status"><b>🚧 Sedang dibangun</b><span>Angka masih diperiksa. Waste dari Daily Report, jurnal ESB &amp; tab Rekap Harian (angka terbesar); lost dari stok berjalan.</span></div>
  <div class="wl-bar"><div class="wl-pick">${outletPick}${areaPick}${per}${cmpPick(c)}</div><span>${esc(selected!=='__all__'?name(selected):state.areaSel&&areaIds(state.areaSel)?'Area '+state.areaSel:'Semua outlet')} · ${span(c.ds)}</span></div>
  ${chiffonHtml()}
  <div class="wl-hero"><div class="waste${state.detail==='waste'?' on':''}" role="button" tabindex="0" data-wl-detail="waste" aria-expanded="${state.detail==='waste'}" title="Klik untuk rincian per produk"><span>Total waste <em class="wl-more">${state.detail==='waste'?'Tutup rincian ▴':'Rincian per produk ▾'}</em></span><strong>${c.noWaste.length===c.ds.length&&c.ds.length?'—':rp(c.total.nom)}</strong><small>${c.noWaste.length===c.ds.length&&c.ds.length?`Waste ${span(c.noWaste)} belum ada (sheet tim & Daily Report besok)`:`${nf(c.total.pcs)} pcs · ${wp==null&&c.total.sold>0?`<u>${pc(c.total.pcs/(c.total.sold+c.total.pcs)*100)} dari kue terjual + waste</u> (omzet belum ada)`:`<u class="${tone(wp,L.waste)}">${pc(wp)} dari omzet</u>`}${c.drWaste.length?` · <em class="wl-nowaste">waste ${span(c.drWaste)} dari Daily Report (sheet tim belum diisi)</em>`:''}${c.noWaste.length?` · <em class="wl-nowaste">waste ${span(c.noWaste)} belum ada</em>`:''}`}</small>${vsLine(c,K,'waste')}</div><div class="lost${state.detail==='lost'?' on':''}" role="button" tabindex="0" data-wl-detail="lost" aria-expanded="${state.detail==='lost'}" title="Klik untuk rincian per produk"><span>Lost sales murni <em class="wl-more">${state.detail==='lost'?'Tutup rincian ▴':'Rincian per produk ▾'}</em><em class="wl-help" title="Seandainya tidak ada transfer: stok sendiri (sisa layak jual + kiriman pabrik) dibanding permintaan. Menilai ketepatan rencana kirim.">?</em></span><strong>${c.total.high>0?rp(c.total.highRp):'—'}</strong><small>${c.total.high>0?`${nf(c.total.high)} pcs · ${pc(lostPct(c.total),1)} dari permintaan · tanpa transfer`:c.total.est?'Tidak ada kue habis pada periode ini':'Belum ada estimasi untuk periode ini'}</small>${vsLine(c,K,'lost')}</div><div class="lost tf${state.detail==='losttf'?' on':''}" role="button" tabindex="0" data-wl-detail="losttf" aria-expanded="${state.detail==='losttf'}" title="Klik untuk rincian per produk"><span>Lost sales setelah transfer <em class="wl-more">${state.detail==='losttf'?'Tutup rincian ▴':'Rincian per produk ▾'}</em><em class="wl-help" title="Lost yang benar-benar terjadi setelah transfer antar-outlet yang tercatat di Daily Report.">?</em></span><strong>${c.total.tf>0?rp(c.total.tfRp):'—'}</strong><small>${c.total.tf>0?`${nf(c.total.tf)} pcs · ${pc(tfPct(c.total),1)} dari permintaan · transfer menyelamatkan ±${pc(Math.max(0,lostPct(c.total)-tfPct(c.total)),1).replace('%',' poin')}`:c.total.est?'Tidak ada kue habis pada periode ini':'Belum ada estimasi untuk periode ini'}</small>${vsLine(c,K,'tf')}</div></div>${K?.msg?`<p class="wl-note wl-vs-msg">${K.msg}</p>`:''}${detailView(c,K)}${dailyView(c,L)}${trendView((()=>{const sel=[...new Set(c.ds.map(d=>d.slice(0,7)))];return sel.length>=2?months.filter(m=>m>=sel[0]&&m<=sel.at(-1)).slice(-24):months.slice(-12);})())}${productView(c,L)}${areaView(c,L)}
  <p class="wl-foot"><b>Lost sales murni</b> = seandainya tidak ada transfer: stok sendiri (sisa layak jual + kiriman pabrik) dibanding permintaan, jadi menilai ketepatan rencana kirim. <b>Lost setelah transfer</b> (yang benar-benar tersisa setelah transfer) sedang dibangun dan akan diisi setelah catatan transfer di web lengkap. Lost = perkiraan penjualan sejak kue habis sampai tutup 20.00, mengikuti ramainya tiap jam di outlet itu sendiri (pagi sepi, sore ramai). Jam habis 1–26 Nov dari transaksi terakhir saat stok akhir 0; mulai 27 Nov dari stok berjalan 15 menit dan catatan transfer, dihitung otomatis tiap pagi untuk hari sebelumnya. Uji balik November: total meleset ±2%, per outlet-produk-hari bisa meleset ±50%, jadi baca sebagai jumlah, bukan angka per hari. Produk baru (riwayat kurang dari 20 hari di outlet itu) belum diestimasi. Sering habis berarti habis di minimal ${SOLD_OUT_OFTEN}% hari berstok, waste tinggi berarti di atas batas ${pc(L.waste,1)} dari omzet produk. Omzet Roti belum memuat penjualan paket, jadi persennya bisa terlihat lebih tinggi. <b>2024</b>: hanya 4 produk utama, jam buka 07–21, rupiah lost memakai harga realisasi 2024 (kue + topping). <b>2025</b>: waste dari Daily Report (nominal = HPP rata-rata per produk), lost dari transaksi ESB per jam dengan model yang sama (uji balik 2025: bias +1%).</p>`;
 }
 // Rekomendasi tambah kiriman (owner 2026-12-10: "chiffon lost-nya tinggi, wastenya sedikit"). 28 hari terakhir seluruh
 // outlet: produk dengan waste di bawah batas Pengaturan DAN lost murni >= REC_LOST % permintaan. Tambahan awal =
 // setengah lost harian (uji 25 Nov-3 Des: menambah setengah selisih di outlet yang sering habis paling aman,
 // seluruh lost justru jadi waste). Per outlet hanya yang lost-nya >= 0,5 pcs/hari dan waste produk itu <= 10%.
 const REC_LOST=10,REC_GAIN=.5,REC_OUTLET_WASTE=10;let recCache=null;
 function addRecs(fresh){
  const L=limits(),key=[window.STOCK_DAILY?.updatedAt,Object.keys(window.STOCK_DAILY?.days||{}).length,Object.keys(window.ForecastLostDaily?.days||{}).length,Object.keys(recapItems()).length,today(),L.waste].join('|');if(!fresh&&recCache?.key===key)return recCache.value;
  const c=collect({all:true,dates:a=>a.filter(d=>d<today()).sort().slice(-HEALTH_DAYS)}),n=c.ds.length||1,out=[];
  for(const [l,p] of Object.entries(c.prod)){
   const wr=p.omzet>0?p.nom/p.omzet*100:p.sold+p.pcs>0?p.pcs/(p.sold+p.pcs)*100:null,lp=lostPct(p);
   if(wr==null||wr>L.waste||lp==null||lp<REC_LOST||!(p.high>0))continue;
   const outlets=c.rows.map(r=>{const x=r.items[l];if(!x||!(x.high>0))return null;const per=x.high/n,ws=x.sold+x.pcs>0?x.pcs/(x.sold+x.pcs)*100:0;return per>=.5&&ws<=REC_OUTLET_WASTE?{id:r.id,lostDay:per,add:Math.max(1,Math.round(per*REC_GAIN)),ws}:null;}).filter(Boolean).sort((a,b)=>b.lostDay-a.lostDay);
   if(!outlets.length)continue;
   out.push({label:l,wastePct:wr,lostPct:lp,lostPcs:p.high,lostRp:p.highRp,lostDay:p.high/n,add:outlets.reduce((s,o)=>s+o.add,0),outlets});
  }
  const value={from:c.ds[0],to:c.ds.at(-1),items:out.sort((a,b)=>b.lostRp-a.lostRp)};if(c.ds.length)recCache={key,value};return value;
 }
 // Owner 2026-12-15: kartu "Rekomendasi tambah kiriman" diganti pengingat ketersediaan Chiffon -- sejak 16 Des tambahan
 // Chiffon sudah masuk otomatis di Buat forecast, jadi yang perlu dipantau tinggal stok Chiffon berjalan di outlet.
 const CHIF_LABS=new Set([7,8,9,10,11,12]);
 function chiffonHtml(){
  try{const S=window.ForecastStock,c=S?.compute?.(),hm=h=>{if(h==null||!isFinite(h))return '';const m=Math.round(h*60);return String(Math.floor(m/60)).padStart(2,'0')+'.'+String(m%60).padStart(2,'0');};
   const why='Mulai 16 Desember kiriman Chiffon dinaikkan untuk menutup lost sales. Ketersediaan Chiffon di setiap outlet perlu dicek secara berkala; bila sudah habis atau hampir habis, segera transfer dari outlet yang masih bersisa atau kabari produksi.';
   let body='',sub='hari ini';
   if(c?.ok){const habis=[],kurang=[];let cukup=0,lost=0;
    for(const o of c.outlets)for(const it of o.items){if(!CHIF_LABS.has(it.lab))continue;lost+=(it.lostNow||0)*(it.price||0);
     if(it.st==='habis')habis.push({o:o.id,it});else if(it.st==='kurang')kurang.push({o:o.id,it});else if(it.st!=='na'&&it.st!=='baru'&&it.st!=='pos')cukup++;}
    sub=`hari ini · data ${hm(c.lastH)} WIB`;
    const L=S.LABELS||window.STOCK_DAILY?.labels||[],nm=x=>`${esc(name(x.o))} · ${esc(L[x.it.lab]||'')}`;
    const li=[...habis.sort((a,b)=>(a.it.at??99)-(b.it.at??99)).map(x=>`<li><span>${nm(x)}</span><b class="wl-chf-h">${x.it.noStock?'kosong sejak buka':'habis'+(x.it.at!=null?' '+hm(x.it.at):'')}</b></li>`),...kurang.map(x=>`<li><span>${nm(x)}</span><b class="wl-chf-k">sisa ${nf(Math.max(0,x.it.left))} · kurang ±${nf(x.it.short||0)}</b></li>`)];
    body=`<div class="wl-chf-stats"><span><b class="wl-chf-h">${nf(habis.length)}</b> habis</span><span><b class="wl-chf-k">${nf(kurang.length)}</b> hampir habis</span><span><b>${nf(cukup)}</b> masih cukup</span><span>(outlet · varian)</span></div>${li.length?`<details class="wl-chf-det"><summary>Lihat rincian ${nf(li.length)} outlet · varian</summary><ul class="wl-chf-list">${li.slice(0,24).join('')}</ul>${li.length>24?`<p class="wl-rec-why">+${li.length-24} lainnya di tab Stok & Transfer.</p>`:''}</details>`:'<p class="wl-rec-why">Semua outlet masih memiliki stok Chiffon yang cukup.</p>'}`;}
   else body=`<p class="wl-rec-why">${esc(c?.reason||'Data stok berjalan belum tersedia.')} Stok berjalan mulai terbaca pukul 08.30 WIB.</p>`;
   return `<section class="workspace-card wl-recs wl-chf" aria-label="Pantau ketersediaan Chiffon"><header><div><h3>🍰 Pantau ketersediaan Chiffon</h3><span>${esc(sub)}</span></div><button type="button" class="button quiet" data-wl-chf-stock>Buka stok Chiffon →</button></header><p class="wl-rec-why">${why}</p>${body}</section>`;
  }catch(e){console.warn('wl-chf',e);return '';}
 }
 function recHtml(){
  try{const r=addRecs();if(!r.items.length)return '';
   const cards=r.items.map(x=>`<details class="wl-rec"><summary><span class="wl-rec-n"><b>${esc(x.label)}</b><small>waste ${pc(x.wastePct,1)} · lost ${pc(x.lostPct,1)} permintaan (${rp(x.lostRp)})</small></span><span class="wl-rec-add">+${nf(x.add)} pcs/hari<small>${x.outlets.length} outlet</small></span></summary><ul>${x.outlets.map(o=>`<li><span>${esc(name(o.id))}</span><span>lost ±${o.lostDay.toLocaleString('id-ID',{maximumFractionDigits:1})} pcs/hari · waste ${pc(o.ws,0)}</span><b>+${nf(o.add)}</b></li>`).join('')}</ul></details>`).join('');
   return `<section class="workspace-card wl-recs" aria-label="Rekomendasi tambah kiriman"><header><div><h3>📈 Rekomendasi tambah kiriman</h3><span>${HEALTH_DAYS} hari terakhir · ${span([r.from,r.to].filter(Boolean))} · seluruh outlet</span></div></header><p class="wl-rec-why">Waste produk ini di bawah batas, tetapi sering habis sehingga banyak pembeli tidak terlayani. Tambahan awal = setengah lost per hari di outlet yang waste produk itu ≤${REC_OUTLET_WASTE}%. Naikkan bertahap dan pantau waste-nya seminggu.</p>${cards}</section>`;
  }catch(e){console.warn('wl-rec',e);return '';}
 }
 // Peringatan produk: selalu 28 hari terakhir seluruh outlet, tidak ikut filter di tab ini.
 const HEALTH_DAYS=28,low=s=>String(s||'').trim().toLowerCase();
 function labelOf(nm){
  const clean=s=>low(s).replace('roti manis','roti').replace(' meses','').replace('chocolate','choco').replace('cisfon','chiffon').replace('roti pisang coklat','roti coklat pisang');
  const x=window.ForecastProducts?.extra?.().find(e=>e.name===nm),keys=[nm,...(x?.aliases||[])].map(clean);
  return ORDER.find(l=>keys.includes(low(l)))||null;
 }
 function health(){
  const L=limits(),key=[window.STOCK_DAILY?.updatedAt,today(),L.waste,window.ForecastWasteSource?.hpp?.('Sweet Layer 150 ml')?1:0,Object.keys(window.ForecastLostDaily?.days||{}).length,Object.keys(window.ForecastLostMonthly?.months||{}).length].join('|');if(healthCache?.key===key)return healthCache.value;
  const c=collect({all:true,dates:a=>a.filter(d=>d<today()).sort().slice(-HEALTH_DAYS)});
  const items=ORDER.filter(l=>c.prod[l]&&(c.prod[l].pcs||c.prod[l].kirim)).map(l=>{const p=c.prod[l],[st,cls]=status(p,L.waste);return {label:l,status:st,cls,critical:cls==='bad',pcs:p.pcs,nom:p.nom,kirim:p.kirim,wasteOfShip:p.kirim?p.pcs/p.kirim*100:null,wasteOfOmzet:p.omzet>0?p.nom/p.omzet*100:null,habisRate:p.days?p.habis/p.days*100:null,lostLow:p.low,lostHigh:p.high,lostRp:(p.lowRp+p.highRp)/2,lostPct:lostPct(p)};});
  const mid=s=>({wasteRp:s.sum.nom,lostPcs:(s.sum.low+s.sum.high)/2,lostRp:(s.sum.lowRp+s.sum.highRp)/2,habis:s.sum.habis,wastePct:s.omzet>0?s.sum.nom/s.omzet*100:null});
  const value={from:c.ds[0],to:c.ds.at(-1),items,outlets:c.rows.map(r=>({id:r.id,name:name(r.id),...mid(r)})),areas:areaGroups(c).filter(a=>a.key!=='Lainnya').map(a=>({name:a.title,...mid(a)}))};if(c.ds.length)healthCache={key,value};return value;
 }
 function noticeHtml(){
  try{
   if(!window.STOCK_DAILY||(!window.DAILY_RECAP_SUMMARY&&!window.WASTE_LOST_ITEMS))return '';
   const h=health();if(!h.items.length)return '';
   const row=(cls,title,hint,list)=>list.length?`<div class="wl-alert-row"><b class="wl-tag ${cls}">${title}</b><span class="wl-alert-names">${list.map(x=>esc(x.label)+(cls==='bad'&&x.wasteOfShip!=null?` <small>${pc(x.wasteOfShip,0)} jadi waste</small>`:'')).join(', ')}</span><em>${hint}</em></div>`:'';
   const by=c=>h.items.filter(x=>x.cls===c);
   const rows=row('bad','Tidak laku','pertimbangkan tidak diproduksi',by('bad'))+row('slow','Kurang laku','kurangi jumlahnya',by('slow'))+row('place','Cek penempatan','pindahkan antar-outlet',by('place'))+row('win','Laris','jaga stok jangan kurang',by('win'));
   return rows?`<section class="workspace-card wl-alert" aria-label="Perhatian produk"><header><div><h3>Perhatian produk</h3><span>${HEALTH_DAYS} hari terakhir · ${span([h.from,h.to].filter(Boolean))} · seluruh outlet</span></div><button type="button" class="button quiet" data-wl-go>Lihat rincian</button></header>${rows}</section>`:'';
  }catch{return '';}
 }
 function criticalFor(plan){
  const qty={};(plan?.core||[]).forEach((v,p)=>{const l=SALES_LABEL[p];if(l&&v>0)qty[l]=(qty[l]||0)+v;});
  for(const [nm,v] of Object.entries(plan?.extra||{})){const l=labelOf(nm);if(l&&v>0)qty[l]=(qty[l]||0)+v;}
  return health().items.filter(x=>x.critical&&qty[x.label]>0).map(x=>({...x,planned:qty[x.label]}));
 }
 function confirmPlan(list,outlets){
  return new Promise(done=>{
   const h=health(),back=document.activeElement,el=document.createElement('div');el.className='wl-confirm';
   const rows=list.map(x=>`<li><div><b>${esc(x.label)}</b><span>Direncanakan ${nf(x.planned)} pcs</span></div><p>${nf(x.kirim)} pcs dikirim, <b>${nf(x.pcs)} pcs jadi waste (${pc(x.wasteOfShip,0)})</b>, senilai ${rp(x.nom)}.</p></li>`).join('');
   el.innerHTML=`<div class="wl-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="wl-confirm-title" aria-describedby="wl-confirm-ask"><h3 id="wl-confirm-title">Produk ini sedang tidak laku</h3><p class="wl-confirm-sub">Data ${HEALTH_DAYS} hari terakhir (${span([h.from,h.to].filter(Boolean))}), seluruh outlet.</p><ul>${rows}</ul><p class="wl-confirm-ask" id="wl-confirm-ask">Kamu yakin ingin tetap memproduksinya?</p><div class="wl-confirm-actions"><button type="button" class="button" data-wl-no>Tidak</button><button type="button" class="button fp-primary" data-wl-yes>Ya, simpan ${nf(outlets)} outlet</button></div></div>`;
   const close=v=>{document.removeEventListener('keydown',key,true);el.remove();back?.focus?.();done(v);};
   const key=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(false);}else if(e.key==='Tab'){const a=el.querySelector('[data-wl-no]'),b=el.querySelector('[data-wl-yes]'),next=document.activeElement===a?b:a;e.preventDefault();next.focus();}};
   el.addEventListener('click',e=>{e.stopPropagation();if(e.target.closest('[data-wl-yes]'))close(true);else if(e.target.closest('[data-wl-no]')||e.target===el)close(false);});
   document.addEventListener('keydown',key,true);document.body.appendChild(el);el.querySelector('[data-wl-no]').focus();
  });
 }
 // Rincian per produk (owner 2026-11-27): klik kartu waste / lost -> peringkat produk by pcs dan by nominal + kontribusi %.
 // Owner 2026-11-30: rincian per produk ikut menampilkan pembanding (nominal & pcs) dan selisihnya.
 function detailView(c,K){
  const k=state.detail;if(k!=='waste'&&k!=='lost'&&k!=='losttf')return '';
  const pick3=p=>!p?{pcs:0,rp:0,r:null}:k==='waste'?{pcs:p.pcs,rp:p.nom,r:p.omzet>0?p.nom/p.omzet*100:null}:k==='losttf'?{pcs:p.tf,rp:p.tfRp,r:tfPct(p)}:{pcs:p.high,rp:p.highRp,r:lostPct(p)};
  const get=l=>pick3(c.prod[l]),hasB=!!K?.B,f=K?.f||1,getB=l=>{const v=pick3(K?.B?.prod?.[l]);return {bpcs:v.pcs*f,brp:v.rp*f,br:v.r};};
  const labs=ORDER.filter(l=>c.prod[l]||(hasB&&K.B.prod[l]));
  const rows=labs.map(l=>({l,...get(l),...(hasB?getB(l):{bpcs:0,brp:0,br:null})})).map(r=>({...r,drp:r.rp-r.brp,dpcs:r.pcs-r.bpcs})).filter(r=>r.pcs>0||r.rp>0||(hasB&&(r.bpcs>=.5||r.brp>=1))),tp=rows.reduce((s,r)=>s+r.pcs,0),tr=rows.reduce((s,r)=>s+r.rp,0);
  if(!rows.length)return `<section class="wl-detail"><p class="wl-note">Belum ada ${k==='waste'?'waste':'lost sales'} pada periode ini.</p></section>`;
  const by=key=>[...rows].sort((a,b)=>b[key]-a[key]),topP=by('pcs')[0],topR=by('rp')[0],sorted=state.dsort==='diff'&&hasB?[...rows].sort((a,b)=>b.drp-a.drp):by(state.dsort==='pcs'?'pcs':'rp'),share=(v,t)=>t>0?v/t*100:0;
  const name=k==='waste'?'Waste':k==='losttf'?'Lost sales setelah transfer':'Lost sales murni',cls=k==='losttf'?'lost tf':k;
  const pick=`<div class="wl-dsort" role="group" aria-label="Urutkan"><span>Urutkan</span><button type="button" data-wl-dsort="rp" class="${state.dsort!=='pcs'?'on':''}">Nominal</button><button type="button" data-wl-dsort="pcs" class="${state.dsort==='pcs'?'on':''}">Pcs</button>${hasB?`<button type="button" data-wl-dsort="diff" class="${state.dsort==='diff'?'on':''}">Selisih</button>`:''}</div>`;
  const tb=rows.reduce((s,r)=>s+r.brp,0),tbp=rows.reduce((s,r)=>s+r.bpcs,0);
  const chip=(d,fmt)=>Math.abs(d)<(fmt===rp?500:.5)?'<span class="wl-vs-chip">≈ sama</span>':`<span class="wl-vs-chip ${d<0?'good':'bad'}">${d>0?'▲ +':'▼ −'}${fmt(Math.abs(d))}</span>`;
  const tops=`<div class="wl-dtops"><div><small>Terbanyak by pcs</small><b>${esc(topP.l)}</b><span>${nf(topP.pcs)} pcs · <u>${pc(share(topP.pcs,tp),1)}</u> dari total pcs</span></div><div><small>Terbanyak by nominal</small><b>${esc(topR.l)}</b><span>${rp(topR.rp)} · <u>${pc(share(topR.rp,tr),1)}</u> dari total nominal</span></div><div><small>Total ${esc(name.toLowerCase())}</small><b>${rp(tr)}</b><span>${nf(tp)} pcs · ${nf(rows.filter(r=>r.pcs>0||r.rp>0).length)} produk</span></div>${hasB?`<div class="wl-dvs"><small>Pembanding ${esc(K.lab)}${K.eq?'':` · setara ${c.ds.length} hari`}</small><b>${rp(tb)}</b><span>${nf(tbp)} pcs · selisih ${chip(tr-tb,rp)} ${chip(tp-tbp,v=>nf(v)+' pcs')}</span></div>`:''}</div>`;
  const bar=(v,cl)=>`<i class="wl-dbar ${cl}"><em style="width:${Math.min(100,v).toFixed(1)}%"></em></i>`;
  const body=sorted.map((r,i)=>{const sp=share(r.pcs,tp),sr=share(r.rp,tr);const rv=r.r!=null&&r.br!=null?verdict(r.r,r.br,''):null;return hasB?`<tr><td class="n">${i+1}</td><th scope="row">${esc(r.l)}</th><td>${rp(r.rp)}<small class="wl-dsub">${nf(r.pcs)} pcs</small></td><td class="wl-dcmp">${rp(r.brp)}<small class="wl-dsub">${nf(r.bpcs)} pcs</small></td><td>${r.brp>=1||r.rp>0?`<span class="wl-cmp-d">${Math.abs(r.drp)<500?'≈ sama':(r.drp>0?'+':'−')+rp(Math.abs(r.drp))}</span><small class="wl-dsub">${r.brp>=1?(Math.abs(r.drp)<500?'':`${r.drp>0?'+':'−'}${nf(Math.abs(r.drp)/r.brp*100)}%`):'baru muncul'}</small>`:''}</td><td>${r.r!=null||r.br!=null?`<b class="wl-rt ${rv?.cls||''}">${r.br!=null?pc(r.br,1):'—'} → ${r.r!=null?pc(r.r,1):'—'}</b><small class="wl-dsub">${rv?(rv.cls==='good'?'lebih baik':rv.cls==='bad'?'lebih buruk':'stabil'):''}</small>`:'—'}</td></tr>`:`<tr><td class="n">${i+1}</td><th scope="row">${esc(r.l)}</th><td>${nf(r.pcs)}</td><td class="sh">${bar(sp,'p')}<span>${pc(sp,1)}</span></td><td>${rp(r.rp)}</td><td class="sh">${bar(sr,'r')}<span>${pc(sr,1)}</span></td></tr>`;}).join('');
  return `<section class="wl-detail ${cls}" aria-label="Rincian ${esc(name)} per produk"><header><h3>Rincian ${esc(name.toLowerCase())} per produk <small>${span(c.ds)}</small></h3>${pick}</header>${tops}<div class="wl-dscroll"><table class="wl-dtable"><thead>${hasB?`<tr><th>#</th><th>Produk</th><th>Sekarang<small class="wl-dsub">${esc(span(c.ds))}</small></th><th class="wl-dcmp">Pembanding<small class="wl-dsub">${esc(K.lab)}${K.eq?'':` · disetarakan ${c.ds.length} hari`}</small></th><th>Selisih nominal</th><th>${k==='waste'?'Waste % omzet produk':'Lost % permintaan'}<small class="wl-dsub">pembanding → sekarang</small></th></tr>`:'<tr><th>#</th><th>Produk</th><th>Pcs</th><th>Kontribusi pcs</th><th>Nominal</th><th>Kontribusi nominal</th></tr>'}</thead><tbody>${body}</tbody></table></div><p class="wl-foot">${k!=='waste'?(k==='losttf'?'Lost setelah transfer memakai stok nyata termasuk transfer yang tercatat di Daily Report; hari dengan transfer keluar tanpa jam tidak dihitung. ':'')+'Nominal lost = pcs × harga jual realisasi outlet (produk lain memakai harga acuan). Kontribusi = bagian produk dari total lost periode ini.':'Nominal waste mengikuti tab WASTE tim. Kontribusi = bagian produk dari total waste periode ini.'} Ikut pilihan periode dan outlet di atas.</p></section>`;
 }
 // Perkembangan per bulan (owner 2026-11-27): lost murni dan waste per bulan, ikut pilihan outlet.
 let trendCache=null,chartOn=false,trendUnit='pct';try{chartOn=localStorage.getItem('omaopa-wl-chart')==='1';}catch{}
 function trendView(months){
  const t=today(),key=[selected,state.areaSel,months.join(),window.ForecastLostDaily?.updatedAt,LM()?.updatedAt,window.DAILY_RECAP_SUMMARY?.updatedAt].join('|');
  if(trendCache?.key!==key){const rows=months.slice(-24).map(m=>{const c=collect({dates:a=>a.filter(d=>d<t&&d.startsWith(m))});return {m,losttf:tfPct(c.total),losttfRp:c.total.tfRp,lost:lostPct(c.total),lostRp:c.total.highRp,waste:c.omzet>0?c.total.nom/c.omzet*100:null,wasteRp:c.total.nom,partial:m===t.slice(0,7)};});trendCache={key,rows};}
  const rows=trendCache.rows.filter(r=>r.lost!=null||r.waste!=null);if(rows.length<2)return '';
  const last=rows.at(-1),prev=rows.at(-2),delta=last&&prev&&last.lost!=null&&prev.lost!=null?` · lost ${esc(mLabel(last.m))} ${last.lost>prev.lost?'naik':'turun'} ${pc(Math.abs(last.lost-prev.lost),1).replace('%',' poin')} dari ${esc(mLabel(prev.m))}`:'';
  const head=`<div class="wl-trend-head"><h2>Tren lost sales vs waste</h2><button type="button" class="wl-tbtn" data-wl-chart aria-expanded="${chartOn}">${chartOn?'Sembunyikan grafik':'Tampilkan grafik'}</button></div>`;
  if(!chartOn)return `<section class="wl-section wl-trend">${head}</section>`;
  // Satu sumbu untuk kedua garis (owner 2026-11-27: dua sumbu menyesatkan, waste 4% terlihat menabrak lost 20%).
  const rpMode=trendUnit==='rp',kL=rpMode?'lostRp':'lost',kW=rpMode?'wasteRp':'waste',kT=rpMode?'losttfRp':'losttf';
  const W=Math.min(1500,Math.max(320,(window.innerWidth||1120)-88)),H=W<600?230:W<900?250:270,L=rpMode?62:44,Rr=16,Tp=20,Bt=30,iw=W-L-Rr,ih=H-Tp-Bt,n=rows.length,X=i=>L+(n===1?iw/2:i*iw/(n-1));
  const top=Math.max(...rows.map(r=>Math.max(r[kL]||0,r[kW]||0,r[kT]||0)))*1.12,stepOf=v=>{const m=Math.pow(10,Math.floor(Math.log10(v||1))),f=v/m;return (f<=1?1:f<=2?2:f<=5?5:10)*m;},st=stepOf(top/4),yMax=Math.max(st,Math.ceil(top/st)*st);
  const Y=v=>Tp+ih-(v/yMax)*ih,fmt=v=>rpMode?rp(v):v.toLocaleString('id-ID',{maximumFractionDigits:1})+'%',lab=v=>rpMode?rp(v).replace('Rp',''):v.toLocaleString('id-ID',{maximumFractionDigits:1});
  const path=k=>rows.map((r,i)=>r[k]==null?null:[X(i),Y(r[k])]).filter(Boolean).map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');
  let grid='';for(let g=0;g*st<=yMax+1e-9;g++){const v=g*st,y=Y(v);grid+=`<line x1="${L}" x2="${W-Rr}" y1="${y}" y2="${y}" class="g"/><text x="${L-6}" y="${y+3.5}" class="al">${esc(fmt(v))}</text>`;}
  const pts=(k,cls,dy)=>rows.map((r,i)=>r[k]==null?'':`<circle cx="${X(i)}" cy="${Y(r[k])}" r="2.5" class="${cls}"><title>${esc(mLabel(r.m,true))}: ${esc(fmt(r[k]))}</title></circle><text x="${X(i)}" y="${Y(r[k])+dy}" class="v ${cls}">${esc(lab(r[k]))}</text>`).join('');
  const xs=rows.map((r,i)=>`<text x="${X(i)}" y="${H-10}" class="x">${esc(mLabel(r.m).split(' ')[0])}${r.partial?'*':''}</text><rect x="${X(i)-iw/(2*Math.max(1,n-1))}" y="${Tp}" width="${iw/Math.max(1,n-1)}" height="${ih+Bt}" class="hit" data-wl-month="${r.m}"><title>Klik untuk melihat ${esc(mLabel(r.m,true))}</title></rect>`).join('');
  const svg=`<svg class="wl-tsvg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Tren lost sales murni dan waste per bulan">${grid}<path d="${path(kL)}" class="ln lost"/><path d="${path(kT)}" class="ln tf"/><path d="${path(kW)}" class="ln waste"/>${pts(kL,'lost',-7)}${pts(kT,'tf',13)}${pts(kW,'waste',-7)}${xs}</svg>`;
  const unit=`<div class="wl-dsort" role="group" aria-label="Satuan"><button type="button" data-wl-unit="pct" class="${rpMode?'':'on'}">Persen</button><button type="button" data-wl-unit="rp" class="${rpMode?'on':''}">Rupiah</button></div>`;
  return `<section class="wl-section wl-trend">${head}<p class="wl-note">${unit}<span class="wl-key lost"></span>Lost murni (${rpMode?'rupiah':'% dari permintaan'}) <span class="wl-key tf"></span>Lost setelah transfer ${rpMode?'(rupiah)':'(% permintaan)'} <span class="wl-key waste"></span>Waste (${rpMode?'rupiah':'% dari omzet'}) · satu sumbu yang sama · klik bulan untuk rinciannya${delta}</p><div class="wl-tchart">${svg}</div><p class="wl-foot">* bulan berjalan, sampai kemarin. Feb–Mar bertepatan Ramadan (jam ramai bergeser ke sore), jadi lost dua bulan itu kurang akurat. Lost Jan–Okt dihitung dari riwayat transaksi per jam; mulai November per 15 menit.</p></section>`;
 }
 // Owner 2026-12-04: tabel per hari dalam periode terpilih (terbaru di atas), klik baris = lihat hari itu saja.
 const dayName=d=>new Date(d+'T00:00:00Z').toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
 let dailyCache=null;
 function dailyView(c,L){
  const lm=LM()?.months||{},ds=c.ds.filter(d=>!lm[d.slice(0,7)]);if(ds.length<2)return '';
  // Owner 2026-12-11: tabel per hari disembunyikan dulu (hemat proses), baru dihitung saat rincian dibuka.
  if(!state.dailyOpen)return `<section class="wl-section wl-daily"><div class="wl-trend-head"><h2>Per hari</h2><button type="button" class="button quiet wl-daily-tog" data-wl-daily>Tampilkan rincian per hari ▾</button></div></section>`;
  const list=ds.slice(-62).reverse(),key=[selected,state.areaSel,list.join(),window.ForecastLostDaily?.updatedAt,window.DAILY_RECAP_SUMMARY?.updatedAt,window.STOCK_DAILY?.updatedAt].join('|');
  if(dailyCache?.key!==key)dailyCache={key,rows:list.map(d=>{const x=collect({lostDays:true,dates:a=>a.filter(v=>v===d)});return {d,x,wp:x.omzet>0?x.total.nom/x.omzet*100:null};})};
  const rows=dailyCache.rows,maxW=Math.max(1,...rows.map(r=>r.x.total.nom)),maxL=Math.max(1,...rows.map(r=>r.x.total.highRp));
  const we=d=>dayType(d)==='we';
  const body=rows.map(({d,x,wp})=>{const t=x.total,nw=x.noWaste.length,dr=x.drWaste.length;return `<tr data-wl-day="${d}" tabindex="0" class="${we(d)?'we':''}"><th scope="row"><b>${+d.slice(8)}/${+d.slice(5,7)}</b><small>${esc(new Date(d+'T00:00:00Z').toLocaleDateString('id-ID',{weekday:'short',timeZone:'UTC'}))}</small></th>
   <td class="w">${nw?'<span class="na">belum ada</span>':`<i class="wl-dbar r"><em style="width:${(t.nom/maxW*100).toFixed(1)}%"></em></i><b>${rp(t.nom)}</b><small>${nf(t.pcs)} pcs${dr?' · Daily Report':''}</small>`}</td>
   <td>${nw||wp==null?'—':`<b class="${tone(wp,L.waste)}">${pc(wp,1)}</b>`}</td>
   <td class="l">${t.est?`<i class="wl-dbar p"><em style="width:${(t.highRp/maxL*100).toFixed(1)}%"></em></i><b>${t.high>0?rp(t.highRp):'0'}</b><small>${nf(t.high)} pcs · ${pc(lostPct(t),1)}</small>`:'<span class="na">belum diestimasi</span>'}</td>
   <td>${t.est?`<b>${t.tf>0?rp(t.tfRp):'0'}</b><small>${pc(tfPct(t),1)}</small>`:'—'}</td></tr>`;}).join('');
  return `<section class="wl-section wl-daily"><div class="wl-trend-head"><h2>Per hari</h2><button type="button" class="button quiet wl-daily-tog" data-wl-daily>Sembunyikan ▴</button><span class="wl-note">${nf(rows.length)} hari · klik tanggal untuk melihat hari itu saja${ds.length>62?' · 62 hari terakhir':''}</span></div><div class="wl-dscroll"><table class="wl-dtable wl-daytable"><thead><tr><th>Tanggal</th><th>Waste</th><th>% omzet</th><th>Lost murni</th><th>Lost setelah transfer</th></tr></thead><tbody>${body}</tbody></table></div><p class="wl-foot">Akhir pekan diberi latar. Waste "Daily Report" = sheet tim belum diisi, diambil dari kolom waste Daily Report besok pagi. Lost per hari bisa meleset ±50% per outlet-produk; baca polanya, bukan angka satu sel.</p></section>`;
 }
 function paint(){const el=document.getElementById('wl-root');if(el)el.innerHTML=view();}
 // Kartu Pantau Chiffon memakai stok berjalan & log transfer: perbarui kartunya saja saat data itu datang (tanpa gambar ulang tab).
 const chfRefresh=()=>{const old=document.querySelector('#wl-root .wl-chf');if(!old)return;const open=!!old.querySelector('details[open]'),t=document.createElement('div');t.innerHTML=chiffonHtml();const nu=t.firstElementChild;if(!nu)return;if(open)nu.querySelector('details')?.setAttribute('open','');if(nu.innerHTML!==old.innerHTML)old.replaceWith(nu);};
 for(const ev of ['forecast-stock-live','forecast-transfer','forecast-plans-changed','forecast-data-refreshed'])window.addEventListener?.(ev,()=>setTimeout(chfRefresh,300));
 setInterval(()=>{if(!document.hidden)chfRefresh();},60e3);setTimeout(chfRefresh,8e3);setTimeout(chfRefresh,20e3);
 document.addEventListener('keydown',e=>{const t=e.target.closest?.('#wl-root [data-wl-detail],#wl-root [data-wl-day]');if(t&&(e.key==='Enter'||e.key===' ')){e.preventDefault();t.click();}});
 document.addEventListener('change',e=>{const op=e.target.closest?.('#wl-root [data-wl-outlet-pick]');if(op){const g=document.getElementById('workspace-outlet');if(g){g.value=op.value;g.dispatchEvent(new Event('change',{bubbles:true}));}return;}const s=e.target.closest?.('#wl-root [data-wl-sel]');if(!s)return;const k=s.dataset.wlSel,cur=today().slice(0,7);
  if(k==='period'){state.period=s.value;if(s.value==='range'&&!state.from){state.from=shiftM(cur,-2);state.to=cur;}if(s.value==='days'&&!state.dFrom){state.dTo=yesterday();state.dFrom=addD(state.dTo,-6);}if(s.value==='day'&&!state.day)state.day=yesterday();}else state[k]=s.value;
  state.outlet=null;rememberPeriod();paint();});
 window.addEventListener?.('forecast-lost-daily',()=>{cache=null;healthCache=null;trendCache=null;paint();const d=document.querySelector('.focus-tabs [data-focus="dashboard"].active');if(d&&document.getElementById('workspace-content')&&!document.querySelector('#workspace-content input:focus,#workspace-content select:focus'))d.click();});
 // Ringkasan lost bulan berjalan untuk Dashboard: semua outlet, semua produk, hari yang sudah selesai.
 function lostSummary(){
  const LD=window.ForecastLostDaily;if(!LD?.days)return null;const t=today(),m=t.slice(0,7),prices=window.FORECAST_REALIZED_PRICES?.outlets||{},labels=window.STOCK_DAILY?.labels;if(!labels)return null;
  let pcs=0,sold=0,rpv=0,tp=0,trp=0;const ds=Object.keys(LD.days).filter(d=>d<t&&d.startsWith(m)&&lostSrc(d)).sort();
  for(const d of ds)for(const [id,cells] of Object.entries(LD.days[d]))for(const [k,c] of Object.entries(cells)){const l=labels[+k];pcs+=c[1]||0;sold+=c[0]||0;rpv+=(c[1]||0)*priceFor(prices,id,l);tp+=c[4]||0;trp+=(c[4]||0)*priceFor(prices,id,l);}
  return ds.length?{pcs,rp:rpv,pct:pcs+sold>0?pcs/(pcs+sold)*100:null,tfPcs:tp,tfRp:trp,tfPct:tp+sold>0?tp/(tp+sold)*100:null,from:ds[0],to:ds.at(-1)}:null;
 }
 document.addEventListener('click',e=>{if(e.target.closest?.('[data-wl-chf-stock]')){window.ForecastStock?.setGroup?.('chiffon');document.querySelector('[data-focus="stock"]')?.click();return;}if(e.target.closest?.('[data-wl-go]')){document.querySelector('[data-focus="wastelost"]')?.click();return;}if(!e.target.closest?.('#wl-root'))return;const stp=e.target.closest('[data-wl-step]');if(stp){state.day=clampD(addD(oneDay(),+stp.dataset.wlStep));rememberPeriod();paint();return;}const dr=e.target.closest('[data-wl-day]');if(dr){state.period='day';state.day=dr.dataset.wlDay;rememberPeriod();paint();document.querySelector('#wl-root .wl-bar')?.scrollIntoView({behavior:'smooth',block:'start'});return;}if(e.target.closest('[data-wl-daily]')){state.dailyOpen=!state.dailyOpen;paint();return;}const dt=e.target.closest('[data-wl-detail]');if(dt){state.detail=state.detail===dt.dataset.wlDetail?null:dt.dataset.wlDetail;paint();return;}const un=e.target.closest('[data-wl-unit]');if(un){trendUnit=un.dataset.wlUnit;paint();return;}const ds=e.target.closest('[data-wl-dsort]');if(ds){state.dsort=ds.dataset.wlDsort;paint();return;}if(e.target.closest('[data-wl-chart]')){chartOn=!chartOn;try{localStorage.setItem('omaopa-wl-chart',chartOn?'1':'0');}catch{}paint();return;}const a=e.target.closest('[data-wl-month]'),b=e.target.closest('[data-wl-area]'),o=e.target.closest('[data-wl-outlet]');if(a){state.period='range';state.from=state.to=a.dataset.wlMonth;state.outlet=null;rememberPeriod();paint();}else if(b){state.area=state.area===b.dataset.wlArea?null:b.dataset.wlArea;state.outlet=null;paint();}else if(o){state.outlet=state.outlet===o.dataset.wlOutlet?null:o.dataset.wlOutlet;paint();}});
 // Owner 2026-12-15: nilai lost murni (Rupiah, harga jual) satu tanggal untuk sekumpulan outlet -- dipakai kalibrasi
 // prediksi berbasis PERMINTAAN (terjual + sebagian lost) di Dashboard. null = lost tanggal itu belum tercatat.
 function lostRpDay(d,ids){const LD=window.ForecastLostDaily,labels=window.STOCK_DAILY?.labels,day=LD?.days?.[d];if(!day||!labels||!lostSrc(d))return null;const prices=window.FORECAST_REALIZED_PRICES?.outlets||{},want=ids?new Set(ids):null;let rpv=0;
  for(const [id,cells] of Object.entries(day)){if(want&&!want.has(id))continue;for(const [k,c] of Object.entries(cells))rpv+=(c[1]||0)*priceFor(prices,id,labels[+k]);}return rpv;}
 // Untuk /rapat (owner 2026-12-02): angka bulanan & per produk seluruh outlet, rumus sama persis dengan tab ini.
 function monthly(months){const t=today();return months.map(m=>{const c=collect({all:true,dates:a=>a.filter(d=>d<t&&d.startsWith(m))});
  return {m,days:c.ds.length,omzet:c.omzet,waste:c.omzet>0?c.total.nom/c.omzet*100:null,wasteRp:c.total.nom,wastePcs:c.total.pcs,lost:lostPct(c.total),lostRp:c.total.highRp,lostPcs:c.total.high,losttf:tfPct(c.total),losttfRp:c.total.tfRp,sold:c.total.sold,prod:c.prod,rows:c.rows};});}
 return {addRecs,monthly,SALES_LABEL,lostSummary,lostRpDay,health,noticeHtml,criticalFor,confirmPlan,render(id){selected=id||'__all__';return `<div class="focus-intro"><h2>Waste & Lost Sales</h2><span>Ringkasan per produk dan area</span></div><div id="wl-root">${view()}</div>`;}};
})();
