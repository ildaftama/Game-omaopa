// Catatan transfer antar-outlet (owner 2026-11-26). Forecaster wajib mencatat setiap transfer di web supaya
// stok berjalan, lost sales, dan saran transfer langsung ikut berubah. Daily Report tetap jadi cadangan:
// jumlah final mengikuti Daily Report, jam mengikuti catatan web. Tampil di tab Stok & Transfer.
window.ForecastTransferLog=(()=>{
 'use strict';
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const nf=v=>Math.round(v||0).toLocaleString('id-ID');
 const S=()=>window.ForecastStock,A=()=>window.ForecastTransferAPI;
 const DAYS=7;
 // Catatan khusus (bukan transfer antar-outlet): stok Chiffon pabrik, saran tambah produksi, tanda sudah dikabari.
 const SPECIAL=new Set(['stok-chiffon','saran-produksi','dikabari-produksi','kalender-event']);
 let items=null,special=[],logDate=null,busy=false;
 const iso=t=>new Date(t).toISOString().slice(0,10);
 const shift=(d,n)=>iso(Date.parse(d+'T00:00:00Z')+n*864e5);
 const dLabel=d=>{const t=S().today();return d===t?'Hari ini':d===shift(t,-1)?'Kemarin':new Date(d+'T00:00:00Z').toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'});};
 const nowHM=()=>{const h=S().nowHour(),m=Math.round(h*60);return String(Math.floor(m/60)%24).padStart(2,'0')+':'+String(m%60).padStart(2,'0');};
 const mine=t=>t.by===A()?.uid?.();
 const canEdit=t=>A()?.isMaster?.()||(mine(t)&&A()?.canWrite?.()&&t.date>=shift(S().today(),-1));
 const pcs=t=>Object.values(t.items||{}).reduce((s,q)=>s+q,0);
 const itemsText=t=>Object.entries(t.items||{}).sort((a,b)=>a[0]-b[0]).map(([k,q])=>`${S().LABELS[+k]} ${nf(q)}`).join(', ');

 function outletGroups(){
  const seen=new Set(),groups=[];
  for(const a of S().areaList()){const ids=[...new Set([...a.ids,...(a.centers||[])])].filter(id=>!seen.has(id));ids.forEach(id=>seen.add(id));if(ids.length)groups.push([a.title,ids]);}
  const rest=Object.keys(window.OUTLET_INTELLIGENCE?.outlets||{}).filter(id=>!seen.has(id));if(rest.length)groups.push(['Lainnya',rest]);
  return groups.map(([t,ids])=>[t,ids.sort((x,y)=>S().name(x).localeCompare(S().name(y)))]);
 }
 // Sisa stok sekarang per outlet x produk (hanya untuk hari ini).
 function leftMap(){const c=S().compute(),m=new Map();if(c.ok)for(const o of c.outlets)for(const it of o.items)m.set(o.id+'|'+it.lab,Math.max(0,Math.round(it.leftEsb??it.left)));return m;}

 // ---------- Form catat / ubah ----------
 function open(pre={},editId=null){
  if(!A()?.canWrite?.()&&!A()?.isMaster?.())return;
  document.querySelector('.tf-modal')?.remove();const back=document.activeElement,t=S().today();
  const opts=sel=>outletGroups().map(([g,ids])=>`<optgroup label="${esc(g)}">${ids.map(id=>`<option value="${esc(id)}"${id===sel?' selected':''}>${esc(S().name(id))}</option>`).join('')}</optgroup>`).join('');
  const prodOpts=k=>S().LABELS.map((l,i)=>`<option value="${i}"${String(i)===String(k)?' selected':''}>${esc(l)}</option>`).join('');
  const rows=Object.entries(pre.items||{}).length?Object.entries(pre.items):[['','']];
  const row=(k,q)=>`<div class="tf-row"><select name="lab" aria-label="Produk"><option value="">Pilih produk…</option>${prodOpts(k)}</select><input name="qty" type="number" inputmode="numeric" min="1" max="500" value="${esc(q)}" placeholder="pcs" aria-label="Jumlah pcs"><button type="button" class="tf-x" data-tf-delrow aria-label="Hapus baris">✕</button><small class="tf-hint"></small></div>`;
  const m=document.createElement('div');m.className='tf-modal';
  m.innerHTML=`<form class="tf-card" role="dialog" aria-modal="true" aria-labelledby="tf-title" action="javascript:void 0" novalidate>
<h3 id="tf-title">${editId?'Ubah catatan transfer':'Catat transfer'}</h3>
<p class="tf-sub">Catat setelah kue benar-benar dikirim. Stok dan saran transfer langsung ikut berubah.</p>
<div class="tf-two"><label>Tanggal<select name="tdate"><option value="${t}">Hari ini</option><option value="${shift(t,-1)}"${pre.date===shift(t,-1)?' selected':''}>Kemarin</option>${pre.date&&pre.date<shift(t,-1)?`<option value="${esc(pre.date)}" selected>${esc(dLabel(pre.date))}</option>`:''}</select></label><label>Jam kirim<input name="ttime" type="time" min="07:00" max="21:00" value="${esc(pre.time||nowHM())}" required></label></div>
<div class="tf-route"><label>Dari outlet<select name="tfrom" required><option value="">Pilih pengirim…</option>${opts(pre.from)}</select></label><button type="button" class="tf-swap" data-tf-swap aria-label="Tukar pengirim dan penerima" title="Tukar">⇄</button><label>Ke outlet<select name="tto" required><option value="">Pilih penerima…</option>${opts(pre.to)}</select></label></div>
<fieldset><legend>Produk yang dikirim</legend><div class="tf-rows">${rows.map(([k,q])=>row(k,q)).join('')}</div><button type="button" class="tf-addrow" data-tf-addrow>+ Tambah produk</button></fieldset>
<label><span>Catatan <small>(opsional)</small></span><input name="tnote" maxlength="200" value="${esc(pre.note||'')}" placeholder="mis. dibawa kurir Grab, dititip driver pabrik"></label>
<p class="tf-info">Jumlah akhirnya disesuaikan dengan Daily Report bila sudah diisi; jam kirim diambil dari catatan ini.</p>
<p class="tf-msg" role="status"></p>
<div class="tf-actions">${editId?'<button type="button" class="button quiet tf-del" data-tf-remove>Hapus catatan</button>':''}<button type="button" class="button quiet" data-tf-close>Batal</button><button type="submit" class="button fp-primary">${editId?'Simpan perubahan':'Simpan transfer'}</button></div></form>`;
  document.body.appendChild(m);
  const f=m.querySelector('form'),msg=m.querySelector('.tf-msg'),close=()=>{m.remove();back?.focus?.();};
  const hints=()=>{const today=f.tdate.value===S().today(),L=today?leftMap():null;
   f.querySelectorAll('.tf-row').forEach(r=>{const k=r.querySelector('[name=lab]').value,q=+r.querySelector('[name=qty]').value||0,h=r.querySelector('.tf-hint');
    if(!today||k===''||!f.tfrom.value){h.textContent='';h.className='tf-hint';return;}
    const a=L.get(f.tfrom.value+'|'+k),b=f.tto.value?L.get(f.tto.value+'|'+k):null;
    h.textContent=`Sisa sekarang: ${S().name(f.tfrom.value)} ${a==null?'—':nf(a)}${f.tto.value?` · ${S().name(f.tto.value)} ${b==null?'—':nf(b)}`:''}${a!=null&&q>a?' · melebihi sisa pengirim, cek lagi':''}`;
    h.className='tf-hint'+(a!=null&&q>a?' warn':'');});};
  f.addEventListener('input',hints);f.addEventListener('change',hints);hints();
  m.addEventListener('click',async e=>{
   if(e.target===m||e.target.closest('[data-tf-close]')){close();return;}
   if(e.target.closest('[data-tf-addrow]')){f.querySelector('.tf-rows').insertAdjacentHTML('beforeend',row('',''));f.querySelector('.tf-row:last-child select').focus();hints();return;}
   const dr=e.target.closest('[data-tf-delrow]');if(dr){if(f.querySelectorAll('.tf-row').length>1)dr.closest('.tf-row').remove();else{dr.closest('.tf-row').querySelector('select').value='';dr.closest('.tf-row').querySelector('input').value='';}hints();return;}
   if(e.target.closest('[data-tf-swap]')){const a=f.tfrom.value;f.tfrom.value=f.tto.value;f.tto.value=a;hints();return;}
   if(e.target.closest('[data-tf-remove]')){if(!confirm('Hapus catatan transfer ini? Stok kedua outlet akan dihitung ulang tanpa transfer ini.'))return;try{await A().remove(editId);close();}catch{msg.textContent='Catatan belum terhapus. Periksa koneksi lalu coba lagi.';}}
  });
  m.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});
  f.addEventListener('submit',async e=>{e.preventDefault();if(busy)return;msg.textContent='';
   const it={};let bad=false;
   f.querySelectorAll('.tf-row').forEach(r=>{const k=r.querySelector('[name=lab]').value,q=Math.round(+r.querySelector('[name=qty]').value||0);if(k===''&&!q)return;if(k===''||q<1||q>500){bad=true;return;}it[k]=(it[k]||0)+q;});
   const d={date:f.tdate.value,time:f.ttime.value,from:f.tfrom.value,to:f.tto.value,items:it,note:f.tnote.value};
   if(!d.from||!d.to){msg.textContent='Pilih outlet pengirim dan penerima.';return;}
   if(d.from===d.to){msg.textContent='Pengirim dan penerima tidak boleh sama.';return;}
   if(bad){msg.textContent='Setiap baris perlu produk dan jumlah 1–500 pcs.';return;}
   if(!Object.keys(it).length){msg.textContent='Isi minimal satu produk.';return;}
   if(!/^\d\d:\d\d$/.test(d.time)){msg.textContent='Isi jam kirim.';return;}
   if(d.date===S().today()&&d.time>nowHM()&&!confirm(`Jam kirim ${d.time} belum lewat. Tetap simpan?`))return;
   // Cegah tercatat dua kali oleh dua forecaster.
   const dup=(items||[]).find(x=>x.id!==editId&&x.date===d.date&&x.from===d.from&&x.to===d.to&&Math.abs((+x.time.slice(0,2)*60+ +x.time.slice(3))-(+d.time.slice(0,2)*60+ +d.time.slice(3)))<=45&&Object.keys(x.items||{}).some(k=>k in it));
   if(dup&&!confirm(`Transfer ${S().name(d.from)} → ${S().name(d.to)} jam ${dup.time} sudah dicatat oleh ${dup.name} (${itemsText(dup)}). Tetap simpan sebagai transfer terpisah?`))return;
   const sb=f.querySelector('[type=submit]');busy=true;sb.disabled=true;sb.textContent='Menyimpan…';
   try{if(editId)await A().update(editId,d);else await A().add(d);busy=false;close();logDate=d.date;}
   catch(err){busy=false;sb.disabled=false;sb.textContent=editId?'Simpan perubahan':'Simpan transfer';msg.textContent=err?.code==='permission-denied'?'Ditolak server. Aturan Firestore untuk transfer mungkin belum dipublikasikan, atau akun ini tidak boleh mencatat.':'Transfer belum tersimpan. Periksa koneksi lalu coba lagi.';}
  });
  setTimeout(()=>(pre.from?f.querySelector('[name=qty]'):f.tfrom).focus(),0);
 }


 // ---------- Pencocokan Daily Report (owner 2026-12-02) ----------
 // Daily Report hanya punya jumlah transfer masuk/keluar per outlet x produk, tanpa asal/tujuan. Sisa yang belum
 // tercatat di web dipasangkan otomatis: keluar dari outlet A dipasangkan dengan masuk ke outlet B untuk produk
 // yang sama -- jumlah sama & satu area didahulukan. Hasilnya bisa dicatat satu per satu atau sekaligus.
 function dailyFor(d){const t=S().today();if(d===t){const L=window.ForecastStockLive;return L?.date===t?L.daily||null:null;}const x=window.STOCK_DAILY?.days?.[d];return x&&Object.keys(x).length?x:null;}
 function areaMap(){const m=new Map();for(const a of S().areaList())for(const id of [...a.ids,...(a.centers||[])])if(!m.has(id))m.set(id,a.key);return m;}
 const audits=new Map();
 function audit(d){
  const daily=dailyFor(d);if(!daily||items==null)return null;
  const key=d+'|'+(window.STOCK_DAILY?.updatedAt||'')+'|'+(window.ForecastStockLive?.asOf||window.ForecastStockLive?.updatedAt||'')+'|'+items.filter(x=>x.date===d).map(x=>x.id+(x.editedAt?.seconds||'')).join(',');
  const hit=audits.get(d);if(hit?.key===key)return hit.res;
  const web=new Map();for(const x of items.filter(x=>x.date===d))for(const [k,q] of Object.entries(x.items||{})){web.set(`${x.from}|${k}|out`,(web.get(`${x.from}|${k}|out`)||0)+q);web.set(`${x.to}|${k}|in`,(web.get(`${x.to}|${k}|in`)||0)+q);}
  const past=d<S().today(),keys=new Set(web.keys());
  for(const [id,cells] of Object.entries(daily))for(const [k,v] of Object.entries(cells)){if((v[2]||0)>0)keys.add(`${id}|${k}|in`);if((v[3]||0)>0)keys.add(`${id}|${k}|out`);}
  const outs=new Map(),ins=new Map(),diffs=[];
  for(const kk of keys){const [id,k,dir]=kk.split('|'),dv=Math.round(daily[id]?.[k]?.[dir==='in'?2:3]||0),wv=web.get(kk)||0;
   if(dv>wv){const m=dir==='out'?outs:ins;if(!m.has(k))m.set(k,[]);m.get(k).push({id,q:dv-wv,dv,wv});}
   else if(wv>dv&&(dv>0||past))diffs.push({id,k,dir,dv,wv});}
  // Pasangkan per produk.
  const am=areaMap(),pairs=new Map(),orphans=[];
  const put=(from,to,k,q)=>{const pk=from+'|'+to,p=pairs.get(pk)||{from,to,items:{}};p.items[k]=(p.items[k]||0)+q;pairs.set(pk,p);};
  for(const k of new Set([...outs.keys(),...ins.keys()])){
   const O=(outs.get(k)||[]).map(x=>({...x})),I=(ins.get(k)||[]).map(x=>({...x}));
   const pass=(cond)=>{for(const o of O)for(const i of I){if(!o.q||!i.q||o.id===i.id||!cond(o,i))continue;const q=Math.min(o.q,i.q);put(o.id,i.id,k,q);o.q-=q;i.q-=q;}};
   const same=(o,i)=>am.get(o.id)&&am.get(o.id)===am.get(i.id);
   pass((o,i)=>o.q===i.q&&same(o,i));pass((o,i)=>o.q===i.q);pass(same);pass(()=>true);
   for(const o of O)if(o.q)orphans.push({id:o.id,k,dir:'out',q:o.q});for(const i of I)if(i.q)orphans.push({id:i.id,k,dir:'in',q:i.q});
  }
  const res={pairs:[...pairs.values()].sort((a,b)=>S().name(a.from).localeCompare(S().name(b.from))),orphans,diffs,n:pairs.size+orphans.length+diffs.length};
  audits.set(d,{key,res});return res;
 }
 // Jumlah masalah hari ini + kemarin, untuk tanda di tab Catatan transfer.
 function issues(){if(items==null)return 0;const t=S().today();let n=0;for(const d of [t,shift(t,-1)])n+=audit(d)?.n||0;return n;}
 let lastAudit=null,importBusy=false;
 async function importPairs(list,date,time){
  if(importBusy)return;importBusy=true;let ok=0,fail=0;
  for(const p of list){try{await A().add({date,time,from:p.from,to:p.to,items:p.items,note:'Dicatat dari Daily Report · jam perkiraan'});ok++;}catch{fail++;}}
  importBusy=false;return {ok,fail};
 }
 // ---------- Daftar catatan + pencocokan Daily Report ----------
 function view(c,ids){
  if(items==null)return '<div class="st-empty"><b>Memuat catatan transfer…</b><span>Bila tidak muncul, aturan Firestore untuk transfer mungkin belum dipublikasikan.</span></div>';
  const t=S().today();logDate=logDate||t;
  const dates=Array.from({length:DAYS},(_,i)=>shift(t,-i));
  const inSel=x=>!ids||ids.has(x.from)||ids.has(x.to);
  const list=items.filter(x=>x.date===logDate&&inSel(x)).sort((a,b)=>b.time.localeCompare(a.time)||((b.at?.toMillis?.()||0)-(a.at?.toMillis?.()||0)));
  // Pencocokan per outlet x produk x arah, hanya hari ini (Daily Report hari ini ada di data stok berjalan).
  const daily=dailyFor(logDate),web=new Map();
  if(daily)for(const x of items.filter(x=>x.date===logDate))for(const [k,q] of Object.entries(x.items||{})){web.set(`${x.from}|${k}|out`,(web.get(`${x.from}|${k}|out`)||0)+q);web.set(`${x.to}|${k}|in`,(web.get(`${x.to}|${k}|in`)||0)+q);}
  const dr=(id,k,dir)=>daily?.[id]?.[k]?.[dir==='in'?2:3]||0;
  const status=x=>{if(!daily)return '';let miss=0,diff=[],ok=0;
   for(const [k,q] of Object.entries(x.items||{}))for(const [id,dir] of [[x.from,'out'],[x.to,'in']]){const v=dr(id,k,dir),w=web.get(`${id}|${k}|${dir}`)||0;if(!v)miss++;else if(Math.round(v)!==w)diff.push(`${S().name(id)} ${S().SHORT[+k]} ${dir==='in'?'masuk':'keluar'} ${nf(v)}`);else ok++;}
   if(diff.length)return `<span class="tf-st diff" title="${esc(diff.join('; '))}">Beda dengan Daily Report: ${esc(diff.join('; '))}</span>`;
   if(miss&&!ok)return logDate<t?'<span class="tf-st diff">Tidak ada di Daily Report</span>':'<span class="tf-st wait">Belum ada di Daily Report</span>';
   if(miss)return '<span class="tf-st wait">Sebagian sudah di Daily Report</span>';
   return '<span class="tf-st ok">Cocok dengan Daily Report</span>';};
  const AU=audit(logDate),inIds=id=>!ids||ids.has(id);lastAudit=AU&&{date:logDate,pairs:AU.pairs.filter(p=>inIds(p.from)||inIds(p.to)),orphans:AU.orphans.filter(o=>inIds(o.id)),diffs:AU.diffs.filter(o=>inIds(o.id))};
  const tot=list.reduce((s,x)=>s+pcs(x),0),who=new Set(list.map(x=>x.name));
  const head=`<div class="tf-head"><label class="st-sel"><span>Tanggal</span><select data-tf-date>${dates.map(d=>{const n=audit(d)?.n||0;return `<option value="${d}"${d===logDate?' selected':''}>${esc(dLabel(d))}${n?` · ${n} perlu dicek`:''}</option>`;}).join('')}</select></label><div class="tf-sum"><strong>${nf(list.length)} transfer</strong><span>${nf(tot)} pcs${who.size?` · dicatat oleh ${esc([...who].join(', '))}`:''}</span></div></div>`;
  const rows=list.length?`<div class="tf-list">${list.map(x=>`<article class="tf-item"><div class="tf-time">${esc(x.time.replace(':','.'))}</div><div class="tf-main"><div class="st-route"><b>${esc(S().name(x.from))}</b><i aria-hidden="true">→</i><b>${esc(S().name(x.to))}</b><span class="tf-pcs">${nf(pcs(x))} pcs</span></div><p>${esc(itemsText(x))}</p>${x.note?`<p class="tf-note">“${esc(x.note)}”</p>`:''}<div class="tf-meta"><span>Dicatat ${esc(x.name||'—')}${x.editedAt?' · diubah':''}</span>${status(x)}</div></div>${canEdit(x)?`<button type="button" class="st-copy" data-tf-edit="${esc(x.id)}">Ubah</button>`:''}</article>`).join('')}</div>`
   :`<div class="st-empty"><b>Belum ada transfer tercatat ${logDate===t?'hari ini':'pada tanggal ini'}.</b><span>${A()?.canWrite?.()?'Klik “+ Catat transfer” setiap kali ada kue yang dipindah antar-outlet.':'Transfer dicatat oleh forecaster.'}</span></div>`;
  const LA=lastAudit,can=A()?.canWrite?.(),side=o=>`<b>${esc(S().name(o.id))}</b> ${esc(S().LABELS[+o.k])} ${o.dir==='in'?'masuk':'keluar'}`;
  const miss=!LA?'':(LA.pairs.length||LA.orphans.length?`<section class="st-gaps tf-unlogged"><div class="tf-imp-h"><h3>Ada di Daily Report, belum dicatat di web <small>${nf(LA.pairs.length)} transfer${LA.orphans.length?` · ${nf(LA.orphans.length)} tanpa pasangan`:''}</small></h3>${can&&LA.pairs.length?`<div class="tf-imp-all"><label>Jam<input type="time" data-tf-imp-time value="12:00" min="07:00" max="21:00"></label><button type="button" class="st-add" data-tf-imp-all>Catat semua dari Daily (${nf(LA.pairs.length)})</button></div>`:''}</div>
   <p>Daily Report tidak mencatat asal/tujuan, jadi pasangan di bawah ditebak dari outlet yang keluar dan masuk produk yang sama (jumlah sama &amp; satu area didahulukan). Periksa dulu; jamnya tidak diketahui, isi perkiraan jam kirim.</p>
   <div class="tf-imp-list">${LA.pairs.map((p,i)=>`<div class="tf-imp"><div class="st-route"><b>${esc(S().name(p.from))}</b><i aria-hidden="true">→</i><b>${esc(S().name(p.to))}</b></div><span>${esc(itemsText(p))}</span>${can?`<button type="button" class="st-copy" data-tf-imp="${i}">Catat</button>`:''}</div>`).join('')}${LA.orphans.map((o,i)=>`<div class="tf-imp orphan"><div>${side(o)} <em>${nf(o.q)} pcs</em></div><span>pasangannya tidak ditemukan di Daily Report</span>${can?`<button type="button" class="st-copy" data-tf-orph="${i}">Catat manual</button>`:''}</div>`).join('')}</div></section>`:'')
   +(LA.diffs.length?`<section class="st-gaps tf-diff"><h3>Catatan web tidak sesuai Daily Report <small>${nf(LA.diffs.length)} baris</small></h3><p>Jumlah di web lebih besar daripada yang terisi di Daily Report${logDate<t?' (atau tidak ada sama sekali di Daily Report)':''}. Cek mana yang benar, lalu ubah catatan web atau minta outlet membetulkan Daily Report.</p><ul>${LA.diffs.map(o=>`<li><b>${esc(S().name(o.id))}</b><span>${esc(S().LABELS[+o.k])} ${o.dir==='in'?'masuk':'keluar'}</span><em>web ${nf(o.wv)} · Daily ${nf(o.dv)}</em></li>`).join('')}</ul></section>`:'')
   +(!LA.pairs.length&&!LA.orphans.length&&!LA.diffs.length?'<p class="tf-allok">Semua transfer di Daily Report sudah tercatat di web dan jumlahnya sesuai.</p>':'');
  const foot=`<p class="wl-foot">Setiap transfer wajib dicatat di sini. Stok pengirim langsung berkurang dan stok penerima bertambah mulai jam kirim, jadi lost sales dan saran transfer ikut akurat. Bila Daily Report sudah terisi, jumlahnya mengikuti Daily Report. Pencatat bisa mengubah catatannya sampai besok; Master bisa mengubah semua.${daily?'':' Daily Report tanggal ini belum tersedia, jadi belum bisa dicocokkan.'}</p>`;
  return head+rows+miss+foot;
 }
 document.addEventListener('click',e=>{const b=e.target.closest?.('#st-root [data-tf-edit]');if(!b)return;const x=(items||[]).find(y=>y.id===b.dataset.tfEdit);if(x)open(x,x.id);});
 document.addEventListener('click',async e=>{
  const one=e.target.closest?.('#st-root [data-tf-imp]'),orph=e.target.closest?.('#st-root [data-tf-orph]'),all=e.target.closest?.('#st-root [data-tf-imp-all]');
  if(!lastAudit||!(one||orph||all))return;
  if(one){const p=lastAudit.pairs[+one.dataset.tfImp];if(p)open({date:lastAudit.date,time:'12:00',from:p.from,to:p.to,items:p.items,note:'Dicatat dari Daily Report · jam perkiraan'});return;}
  if(orph){const o=lastAudit.orphans[+orph.dataset.tfOrph];if(o)open({date:lastAudit.date,time:'12:00',from:o.dir==='out'?o.id:'',to:o.dir==='in'?o.id:'',items:{[o.k]:o.q},note:'Dari Daily Report · jam perkiraan'});return;}
  const tm=document.querySelector('#st-root [data-tf-imp-time]')?.value||'12:00',L=lastAudit;
  if(!/^\d\d:\d\d$/.test(tm)){alert('Isi jam perkiraan dulu.');return;}
  if(!confirm(`Catat ${L.pairs.length} transfer dari Daily Report (${dLabel(L.date)}) dengan jam ${tm}?\n\n${L.pairs.map(p=>`${S().name(p.from)} → ${S().name(p.to)}: ${itemsText(p)}`).join('\n')}`))return;
  all.disabled=true;all.textContent='Menyimpan…';const r=await importPairs(L.pairs,L.date,tm);
  if(r?.fail)alert(`${r.ok} transfer tersimpan, ${r.fail} gagal. Periksa koneksi lalu coba lagi untuk sisanya.`);
  S()?.paint?.();
 });
 document.addEventListener('change',e=>{const s=e.target.closest?.('#st-root [data-tf-date]');if(!s)return;logDate=s.value;s.blur();S()?.paint?.();});

 function start(){
  const from=shift(S().today(),-61);
  // Catatan khusus stok Chiffon pabrik (to 'stok-chiffon', forecast-addprod.js) bukan transfer antar-outlet.
  A().listen(from,list=>{items=(list||[]).filter(t=>!SPECIAL.has(t.to));special=(list||[]).filter(t=>SPECIAL.has(t.to));window.dispatchEvent(new CustomEvent('forecast-transfer'));});
 }
 const wait=setInterval(()=>{if(window.ForecastTransferAPI&&window.ForecastAuth&&window.ForecastStock&&!document.getElementById('forecast-app')?.hidden){clearInterval(wait);start();}},1000);
 return {list:()=>items||[],stock:()=>special,open,view,issues};
})();
