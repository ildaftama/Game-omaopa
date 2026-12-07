'use strict';
// Catatan Master (owner 2026-12-07): tab khusus Master. Master menulis catatan manual; sistem otomatis mencatat
// (1) anomali -- omzet jauh dari prediksi, lost/waste melonjak, data ESB telat, rencana belum disimpan, rencana
// diubah setelah hari H -- dihitung di browser Master tiap web dibuka (melihat 7 hari ke belakang, id tetap jadi
// tidak dobel), dan (2) kepatuhan tiap simpan "Buat forecast target" (ditulis browser penyimpan, lihat
// forecast-topdown.js reportSave). Data: koleksi forecastMasterNotes, hanya Master yang bisa membaca.
window.ForecastMasterNotes=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const API=()=>window.ForecastMasterNotesAPI,isMaster=()=>!!API()?.isMaster?.();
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
 const CAT_LABEL={umum:'Umum',tim:'Tim',outlet:'Outlet',produk:'Produk',data:'Data',omzet:'Omzet',lost:'Lost sales',waste:'Waste',sync:'Data ESB',belum:'Belum disimpan',late:'Ubah setelah hari H',kepatuhan:'Kepatuhan'};
 const st={filter:'need',showDone:false,open:new Set(),date:null,cat:'umum',msg:'',busy:false,text:''};
 let rows=null,err=null,stop=null,cleaned=false;
 const SEEN='forecast-mn-seen';

 // ---------- data ----------
 function ensure(){
  if(stop||!isMaster())return;
  stop=API().listen((r,e)=>{rows=r;err=r?null:e;paint();badge();scheduleScan(1500);});
  if(!cleaned){cleaned=true;setTimeout(()=>API().cleanup?.().catch(()=>{}),20e3);}
 }
 const kindOf=n=>n.kind==='save'?'save':n.kind==='auto'?'auto':'manual';
 // Ringkasan kepatuhan dari dokumen simpan (gabungan semua outlet yang disimpan akun itu untuk tanggal tsb).
 function saveSum(n){
  const d=n.data||{},o=d.outlets||{},list=Object.entries(o).map(([id,x])=>({id,...x}));let e=0,net=0,tot=0;for(const x of list){e+=x.e||0;net+=x.n||0;tot+=x.t||0;}
  const tDev=d.sug>0?(d.target/d.sug-1)*100:0,edited=list.filter(x=>(x.e||0)>0).sort((a,b)=>(b.e||0)-(a.e||0));
  const sev=Math.abs(tDev)>=8||e>=Math.max(60,tot*.06)?'bad':Math.abs(tDev)>=3||e>=Math.max(20,tot*.02)||(d.mm||0)>=10?'warn':'info';
  return {d,list,edited,e,net,tot,tDev,sev};
 }
 const sevOf=n=>kindOf(n)==='save'?saveSum(n).sev:(n.sev||'info');
 const groupOf=n=>{const k=kindOf(n);if(k==='manual')return 'manual';if(k==='save')return 'web';return ['belum','late'].includes(n.cat)?'web':'anomali';};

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
  return out;
 }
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
  const b=document.querySelector('[data-focus="notes"]');if(!b)return;b.hidden=!isMaster();if(!rows)return;if(document.getElementById('mn-root')){try{localStorage.setItem(SEEN,String(Date.now()));}catch{}}
  const seen=Number(localStorage.getItem(SEEN)||0),n=rows.filter(x=>!x.done&&kindOf(x)!=='manual'&&sevOf(x)!=='info'&&ms(x.at)>seen).length;
  let s=b.querySelector('.mn-count');if(!n){s?.remove();return;}if(!s){s=document.createElement('span');s.className='mn-count';b.appendChild(s);}s.textContent=n;
 }
 function visible(){
  const list=(rows||[]).filter(n=>st.showDone||!n.done);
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
  return {title:`${esc(n.byName||'Akun tim')} menyimpan rencana kirim ${esc(dShort(n.date))} — ${ok?'sesuai web':'<span class="mn-neg">tidak sesuai web</span>'}`,body:`<ul class="mn-lines">${lines.map(l=>`<li>${l}</li>`).join('')}</ul>${det}`,more:s.edited.length>0};
 }
 function card(n){
  const k=kindOf(n),sev=sevOf(n),on=st.open.has(n.id);let title,body,more=false;
  if(k==='save')({title,body,more}=saveCard(n,on));
  else{title=esc(n.title||'');body=`<p class="mn-text">${esc(n.text||'')}</p>`;}
  const tag=k==='manual'?`<span class="mn-tag man">${esc(CAT_LABEL[n.cat]||'Catatan')}</span>`:`<span class="mn-tag ${groupOf(n)}">${groupOf(n)==='web'?'Tidak sesuai web':'Anomali'}${n.cat&&k!=='save'?' · '+esc(CAT_LABEL[n.cat]||n.cat):''}</span>`;
  const who=k==='manual'?esc(n.byName||'Master'):k==='save'?'Sistem · saat simpan':'Sistem';
  return `<li class="mn-item s-${sev} ${n.done?'done':''} ${n.pin?'pin':''}" data-mn-id="${esc(n.id)}">
   <div class="mn-head">${tag}${n.pin?'<span class="mn-pin" title="Disematkan">📌</span>':''}<time>${who} · ${hm(n.at)}${atDay(n.at)!==n.date?' · '+esc(dShort(atDay(n.at))):''}</time></div>
   ${title?`<h4>${title}</h4>`:''}${body}
   <div class="mn-act">${more?`<button type="button" class="mn-b" data-mn-open>${on?'Tutup rincian':'Lihat rincian outlet'}</button>`:''}<button type="button" class="mn-b" data-mn-done>${n.done?'Buka lagi':'Tandai selesai'}</button><button type="button" class="mn-b" data-mn-pin>${n.pin?'Lepas sematan':'Sematkan'}</button>${k==='manual'?'<button type="button" class="mn-b mn-del" data-mn-del>Hapus</button>':''}</div></li>`;
 }
 function view(){
  if(!isMaster())return '<article class="workspace-card"><p class="fs-lock">🔒 Catatan hanya bisa dibuka akun Master.</p></article>';
  if(err)return `<article class="workspace-card"><p class="fs-use">Catatan belum bisa dimuat${err?.code==='permission-denied'?' — aturan Firestore untuk catatan belum dipublikasikan.':'. Periksa koneksi lalu muat ulang.'}</p></article>`;
  if(rows==null)return '<article class="workspace-card"><p class="fs-use">Memuat catatan…</p></article>';
  const since=shift(today(),-7),recent=rows.filter(n=>n.date>=since),open=rows.filter(n=>!n.done);
  const tiles=[['need','Perlu dilihat',open.filter(n=>n.pin||kindOf(n)==='manual'||sevOf(n)!=='info').length,'belum ditandai selesai'],['web','Tidak sesuai web',recent.filter(n=>groupOf(n)==='web'&&sevOf(n)!=='info').length,'7 hari terakhir'],['anomali','Anomali',recent.filter(n=>groupOf(n)==='anomali').length,'7 hari terakhir'],['manual','Catatan manual',rows.filter(n=>kindOf(n)==='manual').length,'semua']];
  const list=visible().slice().sort((a,b)=>(b.pin-a.pin)||b.date.localeCompare(a.date)||ms(b.at)-ms(a.at)),byDay=new Map();
  for(const n of list){const key=n.pin?'pin':n.date;if(!byDay.has(key))byDay.set(key,[]);byDay.get(key).push(n);}
  const days=[...byDay].map(([d,l])=>`<section class="mn-day"><h3>${d==='pin'?'Disematkan':esc(dLong(d))}<small>${l.length}</small></h3><ul class="mn-list">${l.map(card).join('')}</ul></section>`).join('');
  return `<p class="mn-sub">🔒 Hanya terlihat oleh akun Master</p>
  <div class="mn-tiles">${tiles.map(([k,l,v,s])=>`<button type="button" class="mn-tile ${st.filter===k?'on':''}" data-mn-filter="${k}"><span>${l}</span><b>${nf(v)}</b><small>${s}</small></button>`).join('')}</div>
  <form class="mn-form workspace-card" data-mn-form><label class="mn-ta"><span>Catatan baru</span><textarea name="text" rows="2" maxlength="2000" placeholder="Tulis catatan untuk diri sendiri: keputusan, temuan, hal yang perlu dicek…" required>${esc(st.text)}</textarea></label>
   <div class="mn-row"><label>Tanggal<input type="date" name="date" value="${esc(st.date||today())}" required></label><label>Kategori<select name="cat">${CATS.map(([v,l])=>`<option value="${v}" ${st.cat===v?'selected':''}>${l}</option>`).join('')}</select></label><button type="submit" class="mn-save" ${st.busy?'disabled':''}>${st.busy?'Menyimpan…':'Simpan catatan'}</button><span class="mn-msg" role="status">${esc(st.msg)}</span></div></form>
  <div class="mn-bar"><div class="mn-chips">${[['need','Perlu dilihat'],['all','Semua'],['web','Tidak sesuai web'],['anomali','Anomali'],['manual','Manual']].map(([k,l])=>`<button type="button" class="mn-chip ${st.filter===k?'on':''}" data-mn-filter="${k}">${l}</button>`).join('')}</div><label class="mn-check"><input type="checkbox" data-mn-showdone ${st.showDone?'checked':''}> Tampilkan yang sudah selesai</label></div>
  ${days||`<article class="workspace-card mn-empty"><p>${st.filter==='need'?'Tidak ada yang perlu dilihat. Sistem akan mencatat otomatis bila ada anomali atau rencana yang tidak sesuai web.':'Belum ada catatan di bagian ini.'}</p></article>`}
  <p class="mn-foot">Sistem memeriksa 7 hari terakhir setiap kali web dibuka akun Master: omzet meleset ≥10% dari prediksi, lost sales atau waste melonjak, data ESB telat, rencana belum disimpan, dan rencana diubah setelah hari H. Setiap simpan di Buat forecast target ikut dicatat: target vs saran web, ubahan manual per outlet, dan saran Malmil yang tidak dipakai. Catatan otomatis disimpan 180 hari, catatan manual 1 tahun.</p>`;
 }
 function paint(){const el=document.getElementById('mn-root');if(!el)return;const a=document.activeElement,keep=a&&el.contains(a)&&a.name?{n:a.name,v:a.value,s:a.selectionStart}:null;el.innerHTML=view();if(keep){const x=el.querySelector(`[name="${keep.n}"]`);if(x){x.value=keep.v;x.focus();try{x.setSelectionRange(keep.s,keep.s);}catch{}}}}
 function render(){ensure();try{localStorage.setItem(SEEN,String(Date.now()));}catch{}setTimeout(badge,0);return `<div id="mn-root">${view()}</div>`;}
 document.addEventListener('click',async e=>{
  if(!e.target.closest?.('#mn-root'))return;
  const f=e.target.closest('[data-mn-filter]');if(f){st.filter=f.dataset.mnFilter;paint();return;}
  const it=e.target.closest('[data-mn-id]');if(!it)return;const id=it.dataset.mnId,n=(rows||[]).find(x=>x.id===id);if(!n)return;
  if(e.target.closest('[data-mn-open]')){st.open.has(id)?st.open.delete(id):st.open.add(id);paint();return;}
  if(e.target.closest('[data-mn-done]')){API().patch(id,{done:!n.done}).catch(()=>alert('Belum tersimpan. Periksa koneksi.'));return;}
  if(e.target.closest('[data-mn-pin]')){API().patch(id,{pin:!n.pin}).catch(()=>alert('Belum tersimpan. Periksa koneksi.'));return;}
  if(e.target.closest('[data-mn-del]')&&confirm('Hapus catatan ini? Tidak bisa dikembalikan.')){API().remove(id).catch(()=>alert('Belum terhapus. Periksa koneksi.'));}
 });
 document.addEventListener('change',e=>{const c=e.target.closest?.('#mn-root [data-mn-showdone]');if(c){st.showDone=c.checked;paint();return;}const f=e.target.closest?.('#mn-root [data-mn-form]');if(f){if(e.target.name==='date')st.date=e.target.value;if(e.target.name==='cat')st.cat=e.target.value;}});
 document.addEventListener('input',e=>{const t=e.target.closest?.('#mn-root [data-mn-form] textarea');if(t){st.text=t.value;if(st.msg){st.msg='';const m=document.querySelector('#mn-root .mn-msg');if(m)m.textContent='';}}});
 document.addEventListener('submit',async e=>{const f=e.target.closest?.('#mn-root [data-mn-form]');if(!f)return;e.preventDefault();if(st.busy)return;
  const text=f.elements.text.value.trim();st.text=f.elements.text.value;if(!text){st.msg='Tulis catatannya dulu.';paint();return;}
  st.busy=true;st.msg='';st.date=f.elements.date.value||today();st.cat=f.elements.cat.value;paint();
  try{await API().add({date:st.date,cat:st.cat,text});st.msg='Catatan tersimpan.';st.text='';}
  catch(err){st.msg=err?.code==='permission-denied'?'Ditolak aturan Firestore — aturan catatan belum dipublikasikan.':'Belum tersimpan. Periksa koneksi lalu coba lagi.';}
  st.busy=false;paint();});
 // Deteksi berjalan di semua tab selama akun Master membuka web, bukan hanya saat tab Catatan dibuka.
 const kick=()=>{if(isMaster()){ensure();scheduleScan();}};
 for(const ev of ['pcs-data-loaded','forecast-plans-changed','forecast-data-refreshed'])window.addEventListener(ev,kick);
 setTimeout(kick,8000);
 return {render,badge,scan:()=>{lastScan=0;return scan();},candidates:()=>window.PcsPanels?.data?.()?.sales&&window.ForecastDashboard?.dayCheck?candidates():null};
})();
