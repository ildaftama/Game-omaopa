'use strict';
// Rekap Harian (owner 2026-12-09): pengganti isian tab WASTE + kolom "Lost sales (menit)" di sheet
// "REKAP HARIAN FORECAST 2026" yang lambat. Kolom persis seperti sheet (Ochis..Sweet Layer, h-1/h-2/h-3).
// Sumber utama waste tetap otomatis (Daily Report + jurnal ESB); isian di sini CADANGAN/koreksi tim.
// Angka otomatis tampil samar di tiap sel; "Isi sel kosong dengan angka otomatis" menyalinnya.
// Data: forecastDailyRecap/<tanggal waste> -> o.<outlet>.<kolom> = angka (null = dikosongkan).
window.ForecastDailyRecap=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const API=()=>window.ForecastDailyRecapAPI;
 const wibNow=()=>new Date(Date.now()+7*36e5),today=()=>wibNow().toISOString().slice(0,10);
 const shift=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const dLong=d=>new Date(d+'T12:00:00Z').toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
 const rp=n=>'Rp'+Math.round(n||0).toLocaleString('id-ID');
 // [kunci, judul sheet, label produk web, jumlah kolom umur (h-1..h-3)]
 const COLS=[['ochis','Ochis','Ogura Cheese',1],['ocho','Ocho','Ogura Choco',1],['mchis','Mchis','Malmil Cheese',1],['mcho','Mcho','Malmil Choco',1],
  ['mini','Mini (pcs)','Mini Ogura',3],['cek','Cisfon Ekstra Keju','Chiffon Ekstra Keju',3],['clek','Cisfon Lite Ekstra Keju','Chiffon Lite Ekstra Keju',3],
  ['cb','Cisfon Butter','Chiffon Butter',3],['ck','Cisfon Keju','Chiffon Keju',3],['clk','Cisfon Lite Keju','Chiffon Lite Keju',3],['ckr','Cisfon Kurma','Chiffon Kurma',3],
  ['rs','Roti Manis Sosis','Roti Sosis',3],['ra','Roti Manis Abon','Roti Abon',3],['rcm','Roti Manis Coklat Meses','Roti Coklat',3],['rck','Roti Manis Coklat Keju','Roti Coklat Keju',3],
  ['rcp','Roti Manis Coklat Pisang','Roti Coklat Pisang',3],['rv','Roti Manis Vanilla','Roti Vanilla',3],['mchisl','Mchis Less Sugar','Malmil Cheese Less Sugar',1],
  ['mchol','Mcho Less Sugar','Malmil Choco Less Sugar',1],['sl150','Sweet Layer Coklat 150ml','Sweet Layer 150 ml',3],['sl300','Sweet Layer Coklat 300ml','Sweet Layer 300 ml',3],
  ['slt','Sweet Layer Tiramisu','Sweet Layer Tiramisu',3]];
 const cellKeys=c=>c[3]===1?[c[0]]:[1,2,3].map(i=>c[0]+i);
 // Warna kolom = warna produk di rencana forecast (Pengaturan › Produk), dilembutkan di CSS lewat color-mix.
 const COLOR_SRC={ochis:[0],ocho:[1],mchis:[2],mcho:[3],mini:[4],ck:[7],cek:[8],cb:[9],clek:[10],clk:[11],ckr:'Chiffon Kurma',rs:'Roti Sosis',ra:'Roti Abon',rcm:'Roti Coklat',rck:'Roti Coklat Keju',rcp:'Roti Pisang Coklat',rv:'Roti Vanilla',mchisl:'Malmil Cheese Less Sugar',mchol:'Malmil Choco Less Sugar',sl150:'Choco Kecil',sl300:'Choco',slt:'Tiramisu'};
 function colorOf(key){const P=window.ForecastProducts,src=COLOR_SRC[key];try{
  if(Array.isArray(src)){const c=P?.core?.()?.[src[0]];return c?.bg||c?.dot||'#e8ecf2';}
  const low=s=>String(s||'').toLowerCase(),x=P?.extra?.()?.find(e=>low(e.name||e.label)===low(src));return x?.bg||P?.defaultExtraBg?.(src)||'#e2dcf0';}catch{return '#e8ecf2';}}
 const ALL_KEYS=[...COLS.flatMap(cellKeys),'lost'];
 const norm=s=>String(s||'').toLowerCase().replace(/cisfon/g,'chiffon').replace(/roti manis/g,'roti').replace(/coklat meses/g,'coklat').replace(/[^a-z0-9]/g,'');
 let retryAt=0,date=shift(today(),-1),doc=null,stop=null,watchDate=null,pend={},timer=null,err='',saving=false;

 const outletName=id=>window.OUTLET_INTELLIGENCE?.outlets?.[id]?.name||id;
 function outlets(){
  const ids=window.PcsPanels?.data?.()?.sales?.outletIds||Object.keys(window.STOCK_DAILY?.days?.[shift(date,1)]||{});
  const api=window.ForecastTopdown?.areas?.(),area={},order=[];
  for(const a of api?.CLUSTERS||[])for(const id of a.ids){area[id]=a.name;order.push(id);}
  for(const id of api?.STAND_ALONE||[]){area[id]='Stand Alone';order.push(id);}
  const rank=id=>{const i=order.indexOf(id);return i<0?999:i;};
  return [...ids].sort((a,b)=>rank(a)-rank(b)||outletName(a).localeCompare(outletName(b))).map(id=>({id,name:outletName(id),area:area[id]||''}));
 }
 // Angka otomatis per outlet x label: max(Daily Report pagi berikutnya, jurnal ESB tanggal +1).
 function autoFor(){
  const out={},nd=window.STOCK_DAILY?.days?.[shift(date,1)]||{},labels=window.STOCK_DAILY?.labels||[];
  for(const [id,cells] of Object.entries(nd))for(const [k,v] of Object.entries(cells)){const l=labels[+k];if(l&&v[6])((out[id]||={})[norm(l)]=Math.max(out[id]?.[norm(l)]||0,v[6]));}
  const esb=window.ForecastEsbWaste?.days?.[shift(date,1)]||{};
  for(const [id,items] of Object.entries(esb))for(const [name,[pcs]] of Object.entries(items)){const k=norm(name),o=(out[id]||={});o['esb:'+k]=(o['esb:'+k]||0)+pcs;}
  for(const o of Object.values(out))for(const k of Object.keys(o))if(k.startsWith('esb:')){const b=k.slice(4);o[b]=Math.max(o[b]||0,o[k]);delete o[k];}
  return out;
 }
 // HPP per label: jurnal ESB (rupiah/pcs) dulu, cadangan rata-rata nominal/pcs rekap tim.
 function hppMap(){
  const sum={};const add=(l,p,r)=>{if(!p||!r)return;const s=(sum[norm(l)]||={p:0,r:0});s.p+=p;s.r+=r;};
  for(const day of Object.values(window.ForecastEsbWaste?.days||{}))for(const items of Object.values(day))for(const [n,[p,r]] of Object.entries(items))add(n,p,r);
  const fb={},items=window.DAILY_RECAP_SUMMARY?.wasteItems||window.WASTE_LOST_ITEMS||{};
  for(const d of Object.keys(items).sort().slice(-40))for(const o of Object.values(items[d]||{}))for(const [l,[p,r]] of Object.entries(o)){const s=(fb[norm(l)]||={p:0,r:0});s.p+=p;s.r+=r;}
  const m={};for(const c of COLS){const k=norm(c[2]),a=sum[k],b=fb[k];m[c[0]]=a?.p?a.r/a.p:b?.p?b.r/b.p:0;}return m;
 }
 const valOf=(id,k)=>{const p=pend[id+'|'+k];if(p!==undefined)return p;const v=doc?.o?.[id]?.[k];return typeof v==='number'?v:null;};
 const canEdit=()=>!!API()?.canEdit?.();

 function ensure(){
  if(watchDate===date&&stop)return;if(watchDate===date&&retryAt>Date.now())return;
  stop?.();stop=null;doc=null;watchDate=date;
  const api=API();if(!api?.canView?.())return;
  stop=api.listen(date,(d,e)=>{if(e){err='Rekap belum bisa dibaca ('+(e.code||'galat')+'), dicoba lagi…';stop=null;retryAt=Date.now()+15000;setTimeout(()=>{if(document.getElementById('dr-root'))paint();},15200);}else{doc=d;err='';}paint();});
 }
 function table(){
  const rows=outlets(),auto=autoFor(),hpp=hppMap(),edit=canEdit(),pc=Object.fromEntries(COLS.map(c=>[c[0],colorOf(c[0])]));
  const head1=`<tr><th class="dr-sticky" rowspan="2">Outlet</th>${COLS.map(c=>`<th class="dr-g dr-ge" colspan="${c[3]}" style="--pc:${colorOf(c[0])}" title="${esc(c[2])}">${esc(c[1])}</th>`).join('')}<th rowspan="2">Lost sales<br><small>(menit)</small></th><th rowspan="2">Nominal</th><th rowspan="2">Area</th></tr>`;
  const head2=`<tr>${COLS.map(c=>{const st=` style="--pc:${colorOf(c[0])}"`;return c[3]===1?`<th class="dr-sub dr-g dr-ge"${st}></th>`:`<th class="dr-sub dr-g"${st}>h-1</th><th class="dr-sub"${st}>h-2</th><th class="dr-sub dr-ge"${st}>h-3</th>`;}).join('')}</tr>`;
  let tot=0,filled=0;const colTot={};
  let estAny=false;
  const body=rows.map(o=>{let nom=0,est=false;const a=auto[o.id]||{};
   const cells=COLS.map(c=>cellKeys(c).map((k,i)=>{const v=valOf(o.id,k),ph=i===0?(a[norm(c[2])]||''):'';if(v)nom+=v*(hpp[c[0]]||0);else if(v==null&&ph>0){nom+=ph*(hpp[c[0]]||0);est=true;}if(v!=null)filled++;colTot[k]=(colTot[k]||0)+(v||0);
    const n=cellKeys(c).length,cls=(i===0?' dr-g':'')+(i===n-1?' dr-ge':'');return `<td class="dr-c${cls}" style="--pc:${pc[c[0]]}"><input class="dr-in" inputmode="numeric" data-o="${esc(o.id)}" data-k="${k}" value="${v??''}" placeholder="${ph}" ${edit?'':'disabled'} aria-label="${esc(o.name+' '+c[1]+(c[3]>1?' h-'+(i+1):''))}"></td>`;}).join('')).join('');
   const lv=valOf(o.id,'lost');tot+=nom;if(est&&nom)estAny=true;
   return `<tr><th class="dr-sticky">${esc(o.name)}</th>${cells}<td><input class="dr-in dr-lost" inputmode="numeric" data-o="${esc(o.id)}" data-k="lost" value="${lv??''}" ${edit?'':'disabled'} aria-label="${esc(o.name)} lost sales menit"></td><td class="dr-nom${est&&nom?' dr-est':''}"${est&&nom?' title="Termasuk angka otomatis (Daily Report/ESB) yang belum diisi"':''}>${nom?rp(nom):'—'}</td><td class="dr-area">${esc(o.area)}</td></tr>`;}).join('');
  const foot=`<tr class="dr-total"><th class="dr-sticky">Total</th>${COLS.map(c=>cellKeys(c).map((k,i,a)=>`<td class="dr-c${i===0?' dr-g':''}${i===a.length-1?' dr-ge':''}" style="--pc:${pc[c[0]]}">${colTot[k]||''}</td>`).join('')).join('')}<td></td><td class="dr-nom${estAny?' dr-est':''}"${estAny?' title="Termasuk angka otomatis (Daily Report/ESB) yang belum diisi"':''}>${tot?rp(tot):'—'}</td><td></td></tr>`;
  return {html:`<div class="dr-scroll"><table class="dr-table"><thead>${head1}${head2}</thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table></div>`,tot,filled};
 }
 function view(){
  if(!API()?.canView?.())return '<div class="workspace-empty">Rekap harian belum bisa dibuka untuk akun ini.</div>';
  ensure();const t=table(),edit=canEdit(),by=doc?.byName?` · terakhir diisi ${esc(doc.byName)}${doc.at?.toDate?' pukul '+doc.at.toDate().toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit'}):''}`:'';
  return `<div class="dr-bar"><label>Tanggal waste <input type="date" id="dr-date" value="${date}" max="${today()}"></label><button type="button" class="dr-nav" data-dr-shift="-1" aria-label="Hari sebelumnya">‹</button><button type="button" class="dr-nav" data-dr-shift="1" aria-label="Hari berikutnya">›</button><b>${esc(dLong(date))}</b>${edit?'<button type="button" id="dr-fill" class="dr-fill">Isi sel kosong dengan angka otomatis</button>':''}<span class="dr-status" id="dr-status">${err?esc(err):saving?'Menyimpan…':Object.keys(pend).length?'Belum tersimpan…':'Tersimpan otomatis'+by}</span></div>
<p class="dr-note">Isian ini <b>cadangan</b>: waste di web sudah otomatis dari Daily Report (kolom waste pagi berikutnya) dan jurnal waste ESB. Angka samar di tiap sel = angka otomatis; isi hanya bila perlu dikoreksi. Nominal (HPP) ikut menghitung angka otomatis; nominal miring abu-abu = masih ada angka otomatis yang belum diisi. Tanggal = hari kue tersisa (sama seperti kolom Tanggal di sheet). Tersimpan otomatis tiap selesai mengetik.${edit?'':' Hanya akun Forecaster yang mengisi; akun ini melihat saja.'}</p>${t.html}`;
 }
 function paint(){const r=document.getElementById('dr-root');if(!r)return;const a=document.activeElement,key=a?.classList?.contains('dr-in')?a.dataset.o+'|'+a.dataset.k:null,sel=key?[a.selectionStart,a.selectionEnd]:null,sc=r.querySelector('.dr-scroll'),sx=sc?.scrollLeft||0,sy=sc?.scrollTop||0;
  r.innerHTML=view();const sc2=r.querySelector('.dr-scroll');if(sc2){sc2.scrollLeft=sx;sc2.scrollTop=sy;}
  if(key){const [o,k]=key.split('|'),el=r.querySelector(`.dr-in[data-o="${CSS.escape(o)}"][data-k="${k}"]`);if(el){el.focus();try{el.setSelectionRange(...sel);}catch{}}}}
 function status(){const s=document.getElementById('dr-status');if(s)s.textContent=err||(saving?'Menyimpan…':Object.keys(pend).length?'Belum tersimpan…':'Tersimpan otomatis');}
 async function flush(){clearTimeout(timer);timer=null;if(!Object.keys(pend).length||saving)return;const batch=pend;pend={};saving=true;status();
  const o={};for(const [ck,v] of Object.entries(batch)){const [id,k]=ck.split('|');(o[id]||={})[k]=v;}
  try{await API().put(date,o);err='';}catch(e){pend={...batch,...pend};err='Gagal menyimpan ('+(e?.code||'galat')+'), dicoba lagi…';setTimeout(flush,5000);}
  saving=false;status();}
 function setVal(id,k,raw){const s=String(raw).trim();const v=s===''?null:Math.max(0,Math.min(k==='lost'?1440:9999,Math.round(Number(s.replace(',','.'))||0)));pend[id+'|'+k]=v;status();clearTimeout(timer);timer=setTimeout(flush,900);}
 document.addEventListener('input',e=>{const el=e.target;if(!el.classList?.contains('dr-in')||!canEdit())return;setVal(el.dataset.o,el.dataset.k,el.value);});
 document.addEventListener('focusout',e=>{if(e.target.classList?.contains('dr-in'))flush();});
 document.addEventListener('keydown',e=>{const el=e.target;if(!el.classList?.contains('dr-in')||!['Enter','ArrowDown','ArrowUp'].includes(e.key))return;e.preventDefault();
  const all=[...document.querySelectorAll(`.dr-in[data-k="${el.dataset.k}"]`)],i=all.indexOf(el),n=all[i+(e.key==='ArrowUp'?-1:1)];n?.focus();n?.select?.();});
 document.addEventListener('change',e=>{if(e.target.id!=='dr-date'||!e.target.value)return;flush();date=e.target.value>today()?today():e.target.value;paint();});
 document.addEventListener('click',e=>{const s=e.target.closest?.('[data-dr-shift]');if(s){flush();const n=shift(date,+s.dataset.drShift);if(n<=today()){date=n;paint();}return;}
  if(e.target.id==='dr-fill'&&canEdit()){const auto=autoFor();let n=0;for(const o of outlets())for(const c of COLS){const k=cellKeys(c)[0],a=auto[o.id]?.[norm(c[2])];if(a&&cellKeys(c).every(x=>valOf(o.id,x)==null)){pend[o.id+'|'+k]=a;n++;}}
   if(n){paint();flush();}else{const s=document.getElementById('dr-status');if(s)s.textContent='Tidak ada sel kosong yang punya angka otomatis.';}}});
 for(const ev of ['forecast-data-refreshed','forecast-esb-waste'])window.addEventListener(ev,()=>{if(document.getElementById('dr-root')&&!document.activeElement?.classList?.contains('dr-in'))paint();});
 return {COLS,render(){return `<div class="focus-intro"><h2>Rekap Harian</h2><span>Isian waste & lost sales (menit) per outlet — pengganti sheet Rekap Harian</span></div><div id="dr-root">${view()}</div>`;},stop(){stop?.();stop=null;watchDate=null;}};
})();
