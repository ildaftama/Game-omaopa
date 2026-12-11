'use strict';
// Catatan Master (owner 2026-12-07): tab khusus Master. Master menulis catatan manual; sistem otomatis mencatat
// (1) anomali -- omzet jauh dari prediksi, lost/waste melonjak, data ESB telat, rencana belum disimpan, rencana
// diubah setelah hari H -- dihitung di browser Master tiap web dibuka (melihat 7 hari ke belakang, id tetap jadi
// tidak dobel), dan (2) kepatuhan tiap simpan "Buat forecast target" (ditulis browser penyimpan, lihat
// forecast-topdown.js reportSave). Data: koleksi forecastMasterNotes, hanya Master yang bisa membaca.
window.ForecastMasterNotes=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const API=()=>window.ForecastMasterNotesAPI,isMaster=()=>!!API()?.isMaster?.(),canView=()=>!!API()?.canView?.();
 const wibNow=()=>new Date(Date.now()+7*36e5),today=()=>wibNow().toISOString().slice(0,10),hourNow=()=>wibNow().getUTCHours()+wibNow().getUTCMinutes()/60;
 const shift=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const ms=t=>t?.toMillis?.()??(typeof t==='number'?t:0);
 const dLong=d=>new Date(d+'T12:00:00Z').toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
 const dShort=d=>new Date(d+'T12:00:00Z').toLocaleDateString('id-ID',{weekday:'short',day:'numeric',month:'short'});
 const hm=t=>new Date(ms(t)).toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit'});
 const atDay=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date(ms(t)));
 const nf=n=>Math.round(n).toLocaleString('id-ID'),pct=n=>(n>0?'+':n<0?'−':'')+Math.abs(n).toLocaleString('id-ID',{maximumFractionDigits:1})+'%';
 const rp=n=>{const a=Math.abs(n);return (n<0?'−':'')+(a>=1e6?'Rp'+(a/1e6).toLocaleString('id-ID',{maximumFractionDigits:2})+' jt':'Rp'+nf(a/1e3)+' rb');};
 const oname=id=>window.OUTLET_INTELLIGENCE?.outlets?.[id]?.name||id;
 const pname=p=>window.ForecastPlanner?.names?.[p]||`Produk ${+p+1}`;
 const CATS=[['umum','Umum'],['tim','Tim'],['outlet','Outlet'],['produk','Produk'],['data','Data']];
 const CAT_LABEL={umum:'Umum',tim:'Tim',outlet:'Outlet',produk:'Produk',data:'Data',omzet:'Omzet',lost:'Lost sales',waste:'Waste',sync:'Data ESB',belum:'Belum disimpan',late:'Ubah setelah hari H',kepatuhan:'Kepatuhan',prodlost:'Tambah produksi',tfmiss:'Transfer tidak dijalankan'};
 const st={filter:'need',showDone:false,open:new Set(),det:new Set(),days:new Set(),more:false,date:null,cat:'umum',msg:'',busy:false,text:''};
 let rows=null,err=null,stop=null,cleaned=false;
 const SEEN='forecast-mn-seen';

 // ---------- data ----------
 function ensure(){
  if(stop||!canView())return;
  stop=API().listen((r,e)=>{rows=r;err=r?null:e;paint();badge();scheduleScan(1500);});
  if(isMaster()&&!cleaned){cleaned=true;setTimeout(()=>API().cleanup?.().catch(()=>{}),20e3);}
 }
 const kindOf=n=>n.kind==='save'?'save':n.kind==='auto'?'auto':n.kind==='saranprod'||n.kind==='sarantf'?'snap':'manual';
 const shown=()=>(rows||[]).filter(n=>n.kind!=='saranprod'&&n.kind!=='sarantf');
 // Ringkasan kepatuhan dari dokumen simpan (gabungan semua outlet yang disimpan akun itu untuk tanggal tsb).
 function saveSum(n){
  const d=n.data||{},o=d.outlets||{},list=Object.entries(o).map(([id,x])=>({id,...x}));let e=0,net=0,tot=0;for(const x of list){e+=x.e||0;net+=x.n||0;tot+=x.t||0;}
  const tDev=d.sug>0?(d.target/d.sug-1)*100:0,edited=list.filter(x=>(x.e||0)>0).sort((a,b)=>(b.e||0)-(a.e||0));
  const sev=Math.abs(tDev)>=8||e>=Math.max(60,tot*.06)?'bad':Math.abs(tDev)>=3||e>=Math.max(20,tot*.02)||(d.mm||0)>=10?'warn':'info';
  return {d,list,edited,e,net,tot,tDev,sev};
 }
 // Owner 2026-12-07: rencana yang tanggal kirimnya belum mulai masih bisa diubah forecaster -> 'sementara', belum dinilai.
 const prov=n=>kindOf(n)==='save'&&n.date>today();
 const sevOf=n=>kindOf(n)==='save'?(prov(n)?'info':saveSum(n).sev):(n.sev||'info');
 // Dikelompokkan per hari KEJADIAN (bukan tanggal rencana), tidak pernah di masa depan.
 const dayOf=n=>{const a=n.at?atDay(n.at):n.date;return kindOf(n)==='save'||n.date>today()?(a<n.date?a:n.date):n.date;};
 const groupOf=n=>{const k=kindOf(n);if(k==='manual')return 'manual';if(k==='save')return 'web';return ['belum','late','prodlost','tfmiss'].includes(n.cat)?'web':'anomali';};

 // ---------- deteksi anomali otomatis (browser Master) ----------
 let scanT=0,lastScan=0,scanning=false;
 function scheduleScan(wait=6000){if(!isMaster())return;clearTimeout(scanT);scanT=setTimeout(scan,wait);}
 function ready(){return rows&&window.PcsPanels?.data?.()?.sales&&window.ForecastDashboard?.dayCheck&&window.ForecastPlanCloud&&['ready','readonly'].includes(window.ForecastPlanCloud.state);}
 function activeOutlets(){
  const d=window.PcsPanels.data(),t=today(),from=shift(t,-7),ids=new Set();
  for(const r of d.sales.days||[])if(r.date>=from&&r.date<t&&r.complete)ids.add(r.id);
  return [...ids].filter(id=>!['pasar-kliwon','banyumanik'].includes(id));
 }
 function candidates(){
  const out=[],t=today(),past=[1,2,3,4,5,6,7].map(i=>shift(t,-i));
  // 1. Omzet real vs prediksi
  const dc=window.ForecastDashboard.dayCheck(past);
  for(const r of dc?.rows||[]){if(!(r.real>0)||!(r.pred>0))continue;const dev=(r.real/r.pred-1)*100;if(Math.abs(dev)<10)continue;
   out.push({id:`a_${r.date}_omzet`,date:r.date,cat:'omzet',sev:Math.abs(dev)>=15?'bad':'warn',sig:String(Math.round(dev)),
    title:`Omzet ${dev>0?'di atas':'di bawah'} prediksi ${pct(dev)}`,
    text:`Omzet reguler real ${rp(r.real)} vs prediksi web ${rp(r.pred)}.${dev<0?' Cek hujan, event, outlet tutup, atau kiriman berlebih.':' Permintaan lebih tinggi dari perkiraan — cek lost sales hari itu.'}`});}
  // 2. Data ESB telat
  const y=shift(t,-1);if(hourNow()>=10&&dc?.lastActual&&dc.lastActual<y)out.push({id:`a_${y}_sync`,date:y,cat:'sync',sev:'warn',sig:dc.lastActual,title:'Data penjualan ESB kemarin belum masuk',text:`Data terakhir yang masuk: ${dShort(dc.lastActual)}. Cek sinkron otomatis (Apps Script / GitHub Actions).`});
  // 3. Lost sales melonjak (dok lost harian)
  const L=window.ForecastLostDaily;
  if(L?.days){const pctAt=d=>{const day=L.days[d];if(!day||L.src?.[d]==='dr')return null;let s=0,l=0;for(const o of Object.values(day))for(const c of Object.values(o||{})){s+=c?.[0]||0;l+=c?.[1]||0;}return s+l>0?{p:l/(s+l)*100,l}:null;};
   for(const d of past){const v=pctAt(d);if(!v)continue;const base=[];for(let i=1;i<=14;i++){const b=pctAt(shift(d,-i));if(b)base.push(b.p);}if(base.length<5)continue;base.sort((a,b)=>a-b);const med=base[Math.floor(base.length/2)];
    if(!(v.p>=Math.max(med+5,12)||v.p>=30))continue;
    const byO=Object.entries(L.days[d]).map(([id,o])=>[id,Object.values(o||{}).reduce((a,c)=>a+(c?.[1]||0),0)]).sort((a,b)=>b[1]-a[1]).slice(0,3).filter(x=>x[1]>0);
    out.push({id:`a_${d}_lost`,date:d,cat:'lost',sev:v.p>=med+10?'bad':'warn',sig:String(Math.round(v.p)),title:`Lost sales melonjak ${v.p.toLocaleString('id-ID',{maximumFractionDigits:1})}% dari permintaan`,
     text:`Biasanya sekitar ${med.toLocaleString('id-ID',{maximumFractionDigits:1})}% (median 14 hari). ±${nf(v.l)} pcs tidak terlayani. Terbanyak: ${byO.map(([id,n])=>`${oname(id)} ${nf(n)} pcs`).join(', ')||'-'}.`});}}
  // 4. Waste melonjak (sheet WASTE nominal / omzet)
  try{const recap=window.DAILY_RECAP_SUMMARY?.waste||{},gs=window.ForecastDashboard.grossSeries?.(),rev=new Map();if(gs?.byOutlet)for(const [id,s] of gs.byOutlet)for(const pt of s)rev.set(pt.date+'|'+id,pt.gross);
   const wl=window.ForecastDashboard.recentWasteLost?.(7),base=wl?.net?.wastePct;
   if(base!=null)for(const d of past){const w=recap[d];if(!w||!Object.keys(w).length)continue;let n=0,g=0;const hi=[];
    for(const [id,x] of Object.entries(w)){const gr=rev.get(d+'|'+id);if(!(gr>0))continue;const nom=x?.nominal||0;n+=nom;g+=gr;if(nom/gr*100>=15&&nom>=150e3)hi.push([id,nom/gr*100,nom]);}
    if(!(g>0))continue;const p=n/g*100;if(!(p>=Math.max(base*1.4,base+2,6)||hi.length>=3))continue;hi.sort((a,b)=>b[2]-a[2]);
    out.push({id:`a_${d}_waste`,date:d,cat:'waste',sev:p>=base*1.8?'bad':'warn',sig:String(Math.round(p*10))+'|'+hi.length,title:`Waste ${p.toLocaleString('id-ID',{maximumFractionDigits:1})}% dari omzet`,
     text:`Rata-rata 7 hari ${base.toLocaleString('id-ID',{maximumFractionDigits:1})}% (nilai ${rp(n)}).${hi.length?` Outlet tinggi: ${hi.slice(0,4).map(([id,q,nom])=>`${oname(id)} ${q.toLocaleString('id-ID',{maximumFractionDigits:0})}% (${rp(nom)})`).join(', ')}.`:''}`});}}catch{}
  // 5. Rencana belum disimpan (hari ini; besok setelah 21.00)
  const recs=window.ForecastPlanCloud.allRecords||[],act=activeOutlets();
  const missing=d=>act.filter(id=>!recs.some(r=>r.date===d&&r.outlet===id&&!r.deleted));
  for(const [d,need,sev] of [[t,true,'bad'],[shift(t,1),hourNow()>=21,'warn']]){if(!need||!act.length)continue;const m=missing(d);
   out.push({id:`a_${d}_belum`,date:d,cat:'belum',sev,sig:m.join(','),empty:!m.length,title:`${m.length} outlet belum punya rencana kirim ${dShort(d)}`,text:`Dicek ${hm(Date.now())}: ${m.map(oname).join(', ')}.`});}
  // 6. Rencana diubah setelah hari H
  const byDate=new Map();for(const r of recs){if(r.deleted||r.revision<2||r.date<shift(t,-7)||r.date>t||r.outlet==='pabrik')continue;const sAt=ms(r.savedAt),h0=Date.parse(r.date+'T00:00:00+07:00');if(!(sAt>=h0))continue;if(!byDate.has(r.date))byDate.set(r.date,[]);byDate.get(r.date).push(r);}
  for(const [d,list] of byDate){const who=new Map();for(const r of list){const n=window.ForecastPlanCloud.staffName?.(r.savedBy)||'…';who.set(n,(who.get(n)||0)+1);}
   out.push({id:`a_${d}_late`,date:d,cat:'late',sev:'info',sig:list.map(r=>r.outlet+r.revision).sort().join(','),title:`Rencana ${list.length} outlet diubah setelah hari H`,text:`Oleh ${[...who].map(([n,c])=>`${n} (${c})`).join(', ')}: ${list.map(r=>oname(r.outlet)).join(', ')}. Rincian di Pengaturan › Log perubahan.`});}
  // 7. Saran tambah produksi tidak dijalankan -> lost di outlet rute yang disarankan (owner 2026-12-07).
  //    Potret saran (s_<tgl>_<uid>) ditulis di latar oleh browser tim/Master. Dihitung setelah tutup (hari ini >= 19.45)
  //    atau dari dok lost harian (hari sebelumnya). Lost yang dihitung = setelah jam tiba kiriman tambahan, maks. pcs saran.
  try{const S=window.ForecastStock,TL=window.ForecastTransferLog?.stock?.()||[],snapBy=new Map();
   for(const n of rows||[])if(n.kind==='saranprod'&&n.data?.alloc&&n.date>=shift(t,-7)){const o=snapBy.get(n.date);if(!o||String(n.data.t0)<String(o.data.t0))snapBy.set(n.date,{...n,t1max:[o?.t1max,n.data.t1].filter(Boolean).sort().at(-1)||n.data.t1});else if(n.data.t1&&String(n.data.t1)>String(o.t1max||''))o.t1max=n.data.t1;}
   const live=snapBy.has(t)&&hourNow()>=19.75?S?.compute?.():null,LD=window.ForecastLostDaily;
   for(const [d,sn] of snapBy){
    if(d===t&&!live?.ok)continue;if(d!==t&&(!LD?.days?.[d]||LD.src?.[d]==='dr'))continue;
    const done=TL.find(x=>x.date===d&&x.to==='dikabari-produksi');if(done)continue;
    const rowsL=[];let pcs=0,val=0;
    for(const part of String(sn.data.alloc).split(';')){const [id,l,q,a]=part.split(':'),lab=+l,arr=+a,qq=+q;if(!id||!(qq>0))continue;
     const p=S?.profile?.(id,lab,d);if(!p)continue;let lostA=0,price=0;
     if(d===t){const it=live.outlets.find(o=>o.id===id)?.items.find(x=>x.lab===lab);if(it?.st==='habis'&&it.demand>0){lostA=it.demand*Math.max(0,1-S.cum(p,Math.max(it.at??arr,arr)));}price=it?.price||0;}
     else{const c=LD.days[d]?.[id]?.[lab];if(c&&c[3]&&c[1]>0){const h=c[2]/100,rest=1-S.cum(p,h);lostA=rest>0?c[1]*Math.max(0,1-S.cum(p,Math.max(h,arr)))/rest:0;}}
     price=window.ForecastPriceList?.byLab?.(id)?.[lab]?.end||price||0;
     const n=Math.min(qq,lostA);if(n>=.5){rowsL.push({id,lab,n,v:n*price});pcs+=n;val+=n*price;}}
    if(pcs<5)continue;
    const un=String(sn.data.units||'').split(' ').filter(Boolean).map(u=>{const [l,k,z]=u.split('x').map(Number);return {l,k,z};}),angk=un.reduce((a,u)=>a+u.k,0);
    const lb=l=>S?.LABELS?.[l]||pname(l),byO=new Map();for(const r of rowsL){const o=byO.get(r.id)||{n:0,v:0,it:[]};o.n+=r.n;o.v+=r.v;o.it.push(`${lb(r.lab)} ${Math.round(r.n)}`);byO.set(r.id,o);}
    const top=[...byO].sort((a,b)=>b[1].v-a[1].v);
    out.push({id:`a_${d}_prodlost`,date:d,cat:'prodlost',sev:'bad',sig:String(Math.round(pcs)),
     title:`Saran tambah produksi tidak dijalankan — lost ±${nf(pcs)} pcs (${rp(val)})`,
     text:`Web menyarankan tambah produksi ${angk} angkatan (${un.map(u=>`${lb(u.l)} ${u.k*u.z}`).join(', ')}) sejak ${String(sn.data.t0).replace(':','.')}${sn.t1max&&sn.t1max!==sn.data.t0?`–${String(sn.t1max).replace(':','.')}`:''}, batas mengabari tim produksi ${String(sn.data.batas||'-')}, perkiraan untung ±${rp(sn.data.ev||0)}. Tidak ada yang menandai "sudah dikabari". Di outlet rute ${(sn.data.routes||[]).join(', ')||'-'}, kue habis setelah jam tiba kiriman tambahan: lost ±${nf(pcs)} pcs (${rp(val)}). ${top.slice(0,8).map(([id,o])=>`${oname(id)}: ${o.it.join(', ')}`).join(' · ')}.`});}
  }catch(e){console.warn('[catatan master] tambah produksi',e);}
  // Transfer yang disarankan web (untung bersih > TF_MIN) tetapi tidak dicatat dalam TF_GRACE menit (owner 2026-12-11).
  try{const TLs=window.ForecastTransferLog?.list?.();if(TLs){const byD=new Map();
   for(const n of rows||[])if(n.kind==='sarantf'&&n.date>=shift(t,-7)&&n.data?.trips){const m=byD.get(n.date)||new Map();
    for(const [k,v] of Object.entries(n.data.trips)){const o=m.get(k);if(!o)m.set(k,{...v});else{if(String(v.t0)<String(o.t0))o.t0=v.t0;if(String(v.t1)>String(o.t1))o.t1=v.t1;if((v.ev||0)>(o.ev||0)){o.ev=v.ev;o.it=v.it;}}}byD.set(n.date,m);}
   const mins=s0=>{const [h,m]=String(s0||'0:0').split(':').map(Number);return h*60+(m||0);},nowM=Math.round(hourNow()*60);
   for(const [d,m] of byD){const miss=[];
    for(const [k,v] of m){if(!((v.ev||0)>=TF_MIN))continue;const [from,to]=k.split('>');if(d===t&&nowM<mins(v.t0)+TF_GRACE)continue;
     const done=TLs.some(x=>x.date===d&&x.from===from&&x.to===to&&mins(x.time)>=mins(v.t0)-30);if(!done)miss.push({from,to,...v});}
    if(!miss.length){out.push({id:`a_${d}_tfmiss`,empty:true});continue;}
    miss.sort((a,b)=>(b.ev||0)-(a.ev||0));const tot=miss.reduce((s0,x)=>s0+(x.ev||0),0);
    out.push({id:`a_${d}_tfmiss`,date:d,cat:'tfmiss',sev:tot>=TF_MIN*3?'bad':'warn',sig:miss.map(x=>x.from+x.to+Math.round((x.ev||0)/1e3)).join('|'),
     title:`${miss.length} rekomendasi transfer tidak dijalankan — potensi untung ±${rp(tot)}`,
     text:miss.map(x=>`${oname(x.from)} → ${oname(x.to)} (${x.it||'-'}): untung ±${rp(x.ev||0)}, disarankan ${String(x.t0).replace(':','.')}${x.t1&&x.t1!==x.t0?`–${String(x.t1).replace(':','.')}`:''}, tidak ada catatan transfer dalam ${TF_GRACE} menit.`).join('\n')});
   }}
  }catch(e){console.warn('[catatan master] transfer',e);}
  return out;
 }
 // Potret rekomendasi transfer di latar (owner 2026-12-11): browser penyusun rencana & Master, 09.00-19.30,
 // hanya rute dengan perkiraan untung bersih >= TF_MIN. Dicek di Catatan setelah TF_GRACE menit tanpa catatan transfer.
 const TF_MIN=55000,TF_GRACE=60;let tfAt=0;
 function snapTf(){
  try{const R=window.ForecastRolePolicy,role=window.ForecastAuth?.role;if(!(R?.planner?.(role))||!API()?.tfSnap)return;
   const h=hourNow();if(h<9||h>19.5||Date.now()-tfAt<4*60e3)return;
   const S=window.ForecastStock,c=S?.compute?.();if(!c?.ok)return;tfAt=Date.now();
   const res=S.transfers(c),big=(res?.trips||[]).filter(x=>(x.ev||0)>=TF_MIN);if(!big.length)return;
   const d=today(),key='forecast-mn-tf-'+d,tm=new Date(Date.now()+7*36e5).toISOString().slice(11,16);let mem={};try{mem=JSON.parse(localStorage.getItem(key)||'{}');}catch{}
   const first=!Object.keys(mem).length,trips={};
   for(const x of big){const k=x.from+'>'+x.to,o=mem[k]||{t0:tm,ev:0};o.t1=tm;if(x.ev>=o.ev){o.ev=Math.round(x.ev);o.it=x.items.map(i=>`${S.LABELS[i.lab]} ${i.qty}`).join(', ');o.arr=S.hm?S.hm(x.arr):'';}mem[k]=o;}
   for(const [k,o] of Object.entries(mem))trips[k]=o;
   try{localStorage.setItem(key,JSON.stringify(mem));}catch{}
   API().tfSnap(d,trips,first);
  }catch(e){console.warn('[catatan master] potret transfer',e);}
 }
 window.addEventListener('forecast-stock-live',()=>setTimeout(snapTf,4000));
 setInterval(snapTf,5*60e3);
 // Potret saran tambah produksi di latar (owner 2026-12-07): semua browser penyusun rencana & Master, 10.30-17.00.
 let snapAt=0;
 function snapSaran(){
  try{const R=window.ForecastRolePolicy,role=window.ForecastAuth?.role;if(!(R?.planner?.(role))||!API()?.saranSnap||!window.ForecastAddProd?.snapshot)return;
   const h=hourNow();if(h<10.5||h>17||Date.now()-snapAt<4*60e3)return;snapAt=Date.now();
   const S=window.ForecastStock,c=S?.compute?.();const sn=window.ForecastAddProd.snapshot(c);if(!sn)return;
   const d=today(),key='forecast-mn-saran-'+d,tm=S.hm?S.hm(sn.now).replace('.',':'):new Date(Date.now()+7*36e5).toISOString().slice(11,16);let had=null;try{had=localStorage.getItem(key);}catch{}
   if(!had){API().saranSnap(d,{t0:tm,t1:tm,batas:S.hm?S.hm(sn.batas):'',ev:sn.ev,routes:sn.routes,units:sn.units,alloc:sn.alloc},true);try{localStorage.setItem(key,tm);}catch{}}
   else API().saranSnap(d,{t1:tm},false);
  }catch(e){console.warn('[catatan master] potret saran',e);}
 }
 window.addEventListener('forecast-stock-live',()=>setTimeout(snapSaran,3000));
 setInterval(snapSaran,5*60e3);
 async function scan(){
  if(scanning||!isMaster())return;if(!ready()){scheduleScan(15e3);return;}
  if(Date.now()-lastScan<10*60e3){scheduleScan(10*60e3-(Date.now()-lastScan)+500);return;}
  scanning=true;lastScan=Date.now();
  try{const have=new Map((rows||[]).map(n=>[n.id,n]));
   for(const c of candidates()){const old=have.get(c.id);
    if(c.empty){if(old&&!old.done)await API().patch(c.id,{done:true}).catch(()=>{});continue;}
    if(old&&(old.data?.sig===c.sig||old.done))continue;
    await API().putAuto(c.id,{date:c.date,cat:c.cat,sev:c.sev,title:c.title,text:c.text,data:{sig:c.sig}}).catch(()=>{});}
  }catch(e){console.warn('[catatan master]',e);}
  scanning=false;
 }

 // ---------- tampilan ----------
 function badge(){
  const b=document.querySelector('[data-focus="notes"]');if(!b)return;b.hidden=!canView();if(!rows)return;if(document.getElementById('mn-root')){try{localStorage.setItem(SEEN,String(Date.now()));}catch{}}
  // Owner 2026-12-11: angka = jumlah JENIS catatan baru (per kategori), rincian di tooltip & tab.
  const seen=Number(localStorage.getItem(SEEN)||0),fresh=shown().filter(x=>!x.done&&kindOf(x)!=='manual'&&sevOf(x)!=='info'&&ms(x.at)>seen),by={};
  for(const x of fresh){const k=x.cat||kindOf(x)||'lain';by[k]=(by[k]||[]);by[k].push(x.title||'');}const n=Object.keys(by).length;
  let s=b.querySelector('.mn-count');if(!n){s?.remove();return;}if(!s){s=document.createElement('span');s.className='mn-count';b.appendChild(s);}s.textContent=n;s.title=`${fresh.length} catatan baru:\n`+fresh.map(x=>'• '+(x.title||'')).slice(0,12).join('\n');
 }
 function visible(){
  const list=shown().filter(n=>st.showDone||!n.done);
  if(st.filter==='need')return list.filter(n=>n.pin||(!n.done&&(kindOf(n)==='manual'||sevOf(n)!=='info')));
  if(st.filter==='all')return list;return list.filter(n=>groupOf(n)===st.filter);
 }
 function saveCard(n,on){
  const s=saveSum(n),d=s.d,ok=s.sev==='info';
  const lines=[];
  if(d.sug>0)lines.push(Math.abs(s.tDev)>=1?`Target omzet ${rp(d.target)} — saran web ${rp(d.sug)} (<b class="${Math.abs(s.tDev)>=3?'mn-neg':''}">${pct(s.tDev)}</b>)`:`Target omzet sesuai saran web (${rp(d.target)})`);
  lines.push(s.e?`Diubah manual dari hasil bagi otomatis: <b>${s.edited.length} outlet</b>, ${nf(s.e)} pcs (bersih ${s.net>0?'+':s.net<0?'−':''}${nf(Math.abs(s.net))} pcs dari ${nf(s.tot)} pcs)`:`Angka per outlet tidak diubah dari hasil bagi otomatis (${Object.keys(d.outlets||{}).length} outlet)`);
  if(d.mm>0)lines.push(`Saran tambahan Malmil <b>${nf(d.mm)} pcs</b> belum dipakai`);
  const det=on&&s.edited.length?`<ul class="mn-det">${s.edited.map(x=>`<li><b>${esc(oname(x.id))}</b><span>${(x.n>0?'+':x.n<0?'−':'')+nf(Math.abs(x.n||0))} pcs</span><small>${String(x.top||'').split(',').filter(Boolean).map(t=>{const [p,v]=t.split(':');return `${esc(pname(p))} ${+v>0?'+':'−'}${Math.abs(+v)}`;}).join(' · ')}</small></li>`).join('')}</ul>`:'';
  if(prov(n))return {title:`${esc(n.byName||'Akun tim')} sedang menyusun rencana kirim ${esc(dShort(n.date))} — sementara`,body:`<p class="mn-text mn-prov">Rencana masih bisa diubah sampai hari kirim dimulai (00.00), jadi belum dinilai. Kondisi pada simpan terakhir:</p><ul class="mn-lines">${lines.map(l=>`<li>${l}</li>`).join('')}</ul>${det}`,more:s.edited.length>0};
  return {title:`${esc(n.byName||'Akun tim')} menyimpan rencana kirim ${esc(dShort(n.date))} — ${ok?'sesuai saran web':'<span class="mn-neg">berbeda dari saran web</span>'}`,body:`<ul class="mn-lines">${lines.map(l=>`<li>${l}</li>`).join('')}</ul>${det}`,more:s.edited.length>0};
 }
 // Daftar bertingkat (owner 2026-12-07 "jangan langsung terlihat semua"): per hari tertutup -> klik hari = judul catatan
 // -> klik judul = isi & tombol.
 function card(n){
  const k=kindOf(n),sev=sevOf(n),on=st.open.has(n.id),det=st.det.has(n.id);let title,body,more=false;
  if(k==='save')({title,body,more}=saveCard(n,det));
  else{title=esc(n.title||'');body=`<p class="mn-text">${esc(n.text||'')}</p>`;}
  if(!title)title=esc(String(n.text||'').split('\n')[0].slice(0,90))+(String(n.text||'').length>90?'…':'');
  const tag=k==='manual'?`<span class="mn-tag man">${esc(CAT_LABEL[n.cat]||'Catatan')}</span>`:`<span class="mn-tag ${prov(n)?'prov':groupOf(n)}">${prov(n)?'Sementara':groupOf(n)==='web'?'Tidak sesuai web':'Anomali'}${n.cat&&k!=='save'?' · '+esc(CAT_LABEL[n.cat]||n.cat):''}</span>`;
  const who=k==='manual'?esc(n.byName||'Master'):k==='save'?'Sistem · saat simpan':'Sistem';
  return `<li class="mn-item s-${sev} ${n.done?'done':''} ${n.pin?'pin':''} ${on?'on':''}" data-mn-id="${esc(n.id)}">
   <button type="button" class="mn-row1" data-mn-toggle aria-expanded="${on}">${tag}<span class="mn-t">${title}</span>${n.pin?'<span class="mn-pin" title="Disematkan">📌</span>':''}<span class="mn-chev" aria-hidden="true">${on?'▾':'▸'}</span></button>
   ${on?`<div class="mn-body"><time>${who} · ${hm(n.at)}${atDay(n.at)!==n.date?' · '+esc(dShort(atDay(n.at))):''}</time>${body}
   <div class="mn-act">${more?`<button type="button" class="mn-b" data-mn-open>${det?'Tutup rincian':'Lihat rincian outlet'}</button>`:''}${isMaster()?`<button type="button" class="mn-b" data-mn-done>${n.done?'Buka lagi':'Tandai selesai'}</button><button type="button" class="mn-b" data-mn-pin>${n.pin?'Lepas sematan':'Sematkan'}</button>${k==='manual'?'<button type="button" class="mn-b mn-del" data-mn-del>Hapus</button>':''}`:''}</div></div>`:''}</li>`;
 }
 function view(){
  if(!canView())return '<article class="workspace-card"><p class="fs-lock">🔒 Catatan hanya bisa dibuka akun Master, Factory Manager, SPV Logistik, dan Tamu umum.</p></article>';
  const M=isMaster();
  if(err)return `<article class="workspace-card"><p class="fs-use">Catatan belum bisa dimuat${err?.code==='permission-denied'?' — aturan Firestore untuk catatan belum dipublikasikan.':'. Periksa koneksi lalu muat ulang.'}</p></article>`;
  if(rows==null)return '<article class="workspace-card"><p class="fs-use">Memuat catatan…</p></article>';
  const all=shown(),since=shift(today(),-7),recent=all.filter(n=>dayOf(n)>=since),open=all.filter(n=>!n.done);
  const tiles=[['need','Perlu dilihat',open.filter(n=>n.pin||kindOf(n)==='manual'||sevOf(n)!=='info').length,'belum ditandai selesai'],['web','Tidak sesuai web',recent.filter(n=>groupOf(n)==='web'&&sevOf(n)!=='info').length,'7 hari terakhir'],['anomali','Anomali',recent.filter(n=>groupOf(n)==='anomali').length,'7 hari terakhir'],['manual','Catatan manual',all.filter(n=>kindOf(n)==='manual').length,'semua']];
  const list=visible().slice().sort((a,b)=>(b.pin-a.pin)||dayOf(b).localeCompare(dayOf(a))||ms(b.at)-ms(a.at)),byDay=new Map();
  for(const n of list){const key=n.pin?'pin':dayOf(n);if(!byDay.has(key))byDay.set(key,[]);byDay.get(key).push(n);}
  const groups=[...byDay],limit=st.more?groups.length:8;
  const dots=l=>{const b=l.filter(n=>sevOf(n)==='bad').length,w=l.filter(n=>sevOf(n)==='warn').length;return `${b?`<i class="mn-dot bad"></i>${b}`:''}${w?`<i class="mn-dot warn"></i>${w}`:''}`;};
  const days=groups.slice(0,limit).map(([d,l])=>{const on=d==='pin'||st.days.has(d);return `<section class="mn-day ${on?'on':''}"><button type="button" class="mn-dayh" data-mn-day="${esc(d)}" aria-expanded="${on}"><span class="mn-dl">${d==='pin'?'📌 Disematkan':esc(dLong(d))}</span><span class="mn-dc">${l.length} catatan</span><span class="mn-ds">${dots(l)}</span><span class="mn-chev" aria-hidden="true">${on?'▾':'▸'}</span></button>${on?`<ul class="mn-list">${l.map(card).join('')}</ul>`:''}</section>`;}).join('')+(groups.length>limit?`<button type="button" class="mn-moreb" data-mn-more>Tampilkan ${groups.length-limit} hari sebelumnya</button>`:'');
  return `<p class="mn-sub">${M?'🔒 Terlihat oleh Master, Factory Manager, SPV Logistik, dan Tamu umum. Menambah, menandai selesai, dan menghapus hanya Master.':'👁 Mode lihat saja — menambah, menandai selesai, dan menghapus catatan hanya bisa dilakukan Master.'}</p>
  <div class="mn-tiles">${tiles.map(([k,l,v,s])=>`<button type="button" class="mn-tile ${st.filter===k?'on':''}" data-mn-filter="${k}"><span>${l}</span><b>${nf(v)}</b><small>${s}</small></button>`).join('')}</div>
  ${M?`<form class="mn-form workspace-card" data-mn-form><label class="mn-ta"><span>Catatan baru</span><textarea name="text" rows="2" maxlength="2000" placeholder="Tulis catatan: keputusan, temuan, hal yang perlu dicek… (ikut terlihat oleh Factory Manager, SPV Logistik, dan Tamu umum)" required>${esc(st.text)}</textarea></label>
   <div class="mn-row"><label>Tanggal<input type="date" name="date" value="${esc(st.date||today())}" required></label><label>Kategori<select name="cat">${CATS.map(([v,l])=>`<option value="${v}" ${st.cat===v?'selected':''}>${l}</option>`).join('')}</select></label><button type="submit" class="mn-save" ${st.busy?'disabled':''}>${st.busy?'Menyimpan…':'Simpan catatan'}</button><span class="mn-msg" role="status">${esc(st.msg)}</span></div></form>`:''}
  <div class="mn-bar"><div class="mn-chips">${[['need','Perlu dilihat'],['all','Semua'],['web','Tidak sesuai web'],['anomali','Anomali'],['manual','Manual']].map(([k,l])=>`<button type="button" class="mn-chip ${st.filter===k?'on':''}" data-mn-filter="${k}">${l}</button>`).join('')}</div><label class="mn-check"><input type="checkbox" data-mn-showdone ${st.showDone?'checked':''}> Tampilkan yang sudah selesai</label></div>
  ${days||`<article class="workspace-card mn-empty"><p>${st.filter==='need'?'Tidak ada yang perlu dilihat. Sistem akan mencatat otomatis bila ada anomali atau rencana yang tidak sesuai web.':'Belum ada catatan di bagian ini.'}</p></article>`}
  <p class="mn-foot">Sistem memeriksa 7 hari terakhir setiap kali web dibuka akun Master: omzet meleset ≥10% dari prediksi, lost sales atau waste melonjak, data ESB telat, rencana belum disimpan, dan rencana diubah setelah hari H. Setiap simpan di Buat forecast target ikut dicatat: target vs saran web, ubahan manual per outlet, dan saran Malmil yang tidak dipakai. Saran tambah produksi siang yang tidak dikabari ke tim produksi dicatat setelah outlet tutup bila menyebabkan lost di rute yang disarankan. Catatan otomatis disimpan 180 hari, catatan manual 1 tahun.</p>`;
 }
 function paint(){const el=document.getElementById('mn-root');if(!el)return;const a=document.activeElement,keep=a&&el.contains(a)&&a.name?{n:a.name,v:a.value,s:a.selectionStart}:null;el.innerHTML=view();if(keep){const x=el.querySelector(`[name="${keep.n}"]`);if(x){x.value=keep.v;x.focus();try{x.setSelectionRange(keep.s,keep.s);}catch{}}}}
 function render(){ensure();try{localStorage.setItem(SEEN,String(Date.now()));}catch{}setTimeout(badge,0);return `<div id="mn-root">${view()}</div>`;}
 document.addEventListener('click',async e=>{
  if(!e.target.closest?.('#mn-root'))return;
  const f=e.target.closest('[data-mn-filter]');if(f){st.filter=f.dataset.mnFilter;paint();return;}
  const dh=e.target.closest('[data-mn-day]');if(dh){const d=dh.dataset.mnDay;if(d!=='pin'){st.days.has(d)?st.days.delete(d):st.days.add(d);paint();}return;}
  if(e.target.closest('[data-mn-more]')){st.more=true;paint();return;}
  const it=e.target.closest('[data-mn-id]');if(!it)return;const id=it.dataset.mnId,n=(rows||[]).find(x=>x.id===id);if(!n)return;
  if(e.target.closest('[data-mn-toggle]')){st.open.has(id)?st.open.delete(id):st.open.add(id);paint();return;}
  if(e.target.closest('[data-mn-open]')){st.det.has(id)?st.det.delete(id):st.det.add(id);paint();return;}
  if(!isMaster())return;
  if(e.target.closest('[data-mn-done]')){API().patch(id,{done:!n.done}).catch(()=>alert('Belum tersimpan. Periksa koneksi.'));return;}
  if(e.target.closest('[data-mn-pin]')){API().patch(id,{pin:!n.pin}).catch(()=>alert('Belum tersimpan. Periksa koneksi.'));return;}
  if(e.target.closest('[data-mn-del]')&&confirm('Hapus catatan ini? Tidak bisa dikembalikan.')){API().remove(id).catch(()=>alert('Belum terhapus. Periksa koneksi.'));}
 });
 document.addEventListener('change',e=>{const c=e.target.closest?.('#mn-root [data-mn-showdone]');if(c){st.showDone=c.checked;paint();return;}const f=e.target.closest?.('#mn-root [data-mn-form]');if(f){if(e.target.name==='date')st.date=e.target.value;if(e.target.name==='cat')st.cat=e.target.value;}});
 document.addEventListener('input',e=>{const t=e.target.closest?.('#mn-root [data-mn-form] textarea');if(t){st.text=t.value;if(st.msg){st.msg='';const m=document.querySelector('#mn-root .mn-msg');if(m)m.textContent='';}}});
 document.addEventListener('submit',async e=>{const f=e.target.closest?.('#mn-root [data-mn-form]');if(!f)return;e.preventDefault();if(st.busy||!isMaster())return;
  const text=f.elements.text.value.trim();st.text=f.elements.text.value;if(!text){st.msg='Tulis catatannya dulu.';paint();return;}
  st.busy=true;st.msg='';st.date=f.elements.date.value||today();st.cat=f.elements.cat.value;paint();
  try{await API().add({date:st.date,cat:st.cat,text});st.msg='Catatan tersimpan.';st.text='';}
  catch(err){st.msg=err?.code==='permission-denied'?'Ditolak aturan Firestore — aturan catatan belum dipublikasikan.':'Belum tersimpan. Periksa koneksi lalu coba lagi.';}
  st.busy=false;paint();});
 // Deteksi berjalan di semua tab selama akun Master membuka web, bukan hanya saat tab Catatan dibuka.
 const kick=()=>{if(canView())ensure();if(isMaster())scheduleScan();};
 for(const ev of ['pcs-data-loaded','forecast-plans-changed','forecast-data-refreshed'])window.addEventListener(ev,kick);
 setTimeout(kick,8000);
 return {render,badge,scan:()=>{lastScan=0;return scan();},candidates:()=>window.PcsPanels?.data?.()?.sales&&window.ForecastDashboard?.dayCheck?candidates():null};
})();
