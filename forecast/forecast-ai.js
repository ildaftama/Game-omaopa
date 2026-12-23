'use strict';
// Tanya AI di Buat forecast (owner 2026-12-16). Forecaster yang ragu bisa meminta Claude mengecek draf hari itu
// (fungsi server fcTanyaAI, kunci API hanya di server), lalu bertanya lanjutan maks 3x per cek draf.
// Batas: 5 cek draf per akun per hari (dijaga server). AI hanya memberi saran; tidak mengubah/menyimpan rencana.
import {getApp} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-functions.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rich0=t=>window.ForecastNotice?.rich?window.ForecastNotice.rich(t):esc(t).replace(/\*\*([^*\n]{1,200})\*\*/g,'<b>$1</b>');
// Warna hasil analisa (owner 2026-12-16): dihitung di browser dari teks jawaban, tanpa biaya AI tambahan.
// "X → Y": Y hijau bila naik, merah bila turun + selisihnya; baris poin diberi penanda ▲ tambah / ▼ kurangi / ● tetap.
const ARROW=/(\d+(?:[.,]\d+)?)(\s*(?:→|-&gt;|->)\s*)(?:±|~)?(\d+(?:[.,]\d+)?)(?![.,]?\d)(?!\s*%)(?!\s*[–-]\s*\d)(?!\s*(?:Jan|Feb|Mar|Apr|Mei|Jun|Jul|Agu|Sep|Okt|Nov|Des)[a-z]*\b)/g;
const num=v=>+String(v).replace(',','.');
function rich(t){
 return rich0(t).split('\n').map(line=>{
  let up=0,down=0;
  let h=line.replace(ARROW,(m,a,sep,b,off,str)=>{const has=/^\s*\(/.test(str.slice(off+m.length));const x=num(a),y=num(b);if(!(x>=0&&y>=0))return m;const d=Math.round(y-x);if(d>0)up++;else if(d<0)down++;
   return `${a}${sep}<b class="fai-n ${d>0?'up':d<0?'down':'eq'}">${b}${d&&!has?` <small>(${d>0?'+':'−'}${Math.abs(d)})</small>`:''}</b>`;});
  const pt=/^\s*(•|-|\d+\.)\s/.test(line);
  if(pt&&!up&&!down){const low=line.toLowerCase();if(/\b(tambah|naikkan|tambahkan)\b/.test(low))up=1;else if(/\b(kurangi|potong|turunkan)\b/.test(low))down=1;}
  if(!pt||(!up&&!down))return h;
  const k=up&&down?'mix':up?'up':'down';
  return `<span class="fai-ln ${k}"><i class="fai-tag">${k==='up'?'▲ tambah':k==='down'?'▼ kurangi':'▲▼ atur'}</i>${h.replace(/^\s*(•|-)\s*/,'')}</span>`;
 }).join('\n');
}
const can=()=>!!window.ForecastRolePolicy?.planner?.(window.ForecastAuth?.role);
// Hasil analisa malam & rekapnya juga bisa dibaca Accounting (owner 2026-12-23: lihat semuanya, tidak mengubah).
const lihat=()=>can()||window.ForecastAuth?.role?.accounting===true;
let fn=null;const call=d=>{if(!fn)fn=httpsCallable(getFunctions(getApp(),'asia-southeast2'),'fcTanyaAI',{timeout:540000});return fn(d).then(r=>r.data);};
const siap=()=>!!window.ForecastPredReady?.();
const KEY='omaopa-fc-ai-v1';
const boss=()=>{const r=window.ForecastAuth?.role;return !!(r&&(r.master||r.factory));};
const rpf=v=>'Rp'+Math.round(v||0).toLocaleString('id-ID');
const wib=ms=>new Date(ms).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const monthKey=ms=>new Date(ms+7*3600e3).toISOString().slice(0,7);
const monthName=k=>new Date(k+'-15T00:00:00Z').toLocaleDateString('id-ID',{month:'long',year:'numeric'});
// Ringkasan biaya & log (owner 2026-12-16): hanya Master & Factory Manager; server juga menolak peran lain.
async function openCost(){H.data=null;
 let m=document.getElementById('fai-modal');if(!m){m=document.createElement('div');m.id='fai-modal';m.className='fai-modal';document.body.appendChild(m);}
 const shell=b=>`<div class="fai-mcard" role="dialog" aria-modal="true" aria-label="Biaya & log Tanya AI"><div class="fai-mhead"><div><b>Biaya & pemakaian Tanya AI</b><small>hanya terlihat oleh Master & Factory Manager</small></div><button type="button" class="fai-x" data-fai-close aria-label="Tutup">×</button></div>${b}</div>`;
 m.innerHTML=shell('<div class="fai-busy"><span class="fai-spin"></span>Memuat…</div>');m.hidden=false;
 let r;try{r=await call({aksi:'ringkasan'});}catch(e){m.innerHTML=shell(`<p class="fai-err">${esc(errMsg(e))}</p>`);return;}
 const now=monthKey(Date.now()),prev=monthKey(Date.UTC(+now.slice(0,4),+now.slice(5)-2,15)),by={};
 for(const x of r.sesi){const k=monthKey(x.at),b=by[k]||(by[k]={rp:0,cek:0,tanya:0,org:{}});b.rp+=x.rp;b.cek++;b.tanya+=x.tanya;const o=b.org[x.nama]||(b.org[x.nama]={cek:0,tanya:0,rp:0});o.cek++;o.tanya+=x.tanya;o.rp+=x.rp;}
 const cur=by[now]||{rp:0,cek:0,tanya:0,org:{}},pv=by[prev];
 const kpi=(l,v,sub)=>`<div class="fai-kpi"><span>${l}</span><strong>${v}</strong><small>${sub}</small></div>`;
 const kpis=`<div class="fai-kpis">${kpi(esc(monthName(now)),rpf(cur.rp),`${cur.cek} cek draf · ${cur.tanya} pertanyaan`)}${kpi(esc(monthName(prev)),pv?rpf(pv.rp):'—',pv?`${pv.cek} cek draf · ${pv.tanya} pertanyaan`:'belum ada pemakaian')}${kpi('Total sejak awal',rpf(r.total.rp),`${r.total.cek} cek draf · ${r.total.tanya} pertanyaan`)}</div>`;
 const org=Object.entries(cur.org).sort((a,b)=>b[1].rp-a[1].rp);
 const tb=org.length?`<table class="fai-tb"><thead><tr><th>Akun</th><th>Cek draf</th><th>Pertanyaan</th><th>Biaya</th></tr></thead><tbody>${org.map(([n,o])=>`<tr><td>${esc(n)}</td><td>${o.cek}</td><td>${o.tanya}</td><td>${rpf(o.rp)}</td></tr>`).join('')}</tbody></table>`:'<p class="fai-note">Belum ada pemakaian bulan ini.</p>';
 const log=r.sesi.map(x=>`<details class="fai-log"><summary><span>${esc(wib(x.at))}</span><b>${esc(x.nama)}</b><em>kiriman ${esc(x.tanggal)} · ${x.tanya} pertanyaan</em><strong>${rpf(x.rp)}</strong></summary><div class="fai-log-b">${x.log.map((t,i)=>`${t.q?`<div class="fai-q-me"><span>${esc(x.nama)}</span><p>${esc(t.q)}</p></div>`:''}<div class="fai-a"><span>AI${i===0?' · cek draf':''} · ${rpf(t.rp)}</span><div class="fai-txt">${rich(t.a)}</div></div>`).join('')}</div></details>`).join('');
 m.innerHTML=shell(`<div class="fai-mbody">${kpis}<p class="fai-note">Biaya dihitung dari token yang benar-benar dipakai (Claude Opus 5.5, kurs Rp16.500/USD). Batas: ${r.cekMaks} cek draf per akun per hari, ${r.tanyaMaks} pertanyaan per cek draf.</p><h4>Per akun · ${esc(monthName(now))}</h4>${tb}${r.sesi.length?`<details class="fai-logs"><summary>Lihat log pemakaian (${r.sesi.length} cek draf, 3 bulan terakhir)</summary>${log}</details>`:''}</div>`);
}
// Riwayat analisa (owner 2026-12-16): rekap hasil cek draf + tanya jawab 60 hari, untuk Forecaster, SPV, Factory & Master.
const H={data:null,f:'all',open:new Set(),mode:'cek',malam:null};
const tglPanjang=d=>{try{return new Date(d+'T12:00:00+07:00').toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Jakarta'});}catch{return d;}};
const jam=ms=>new Date(ms).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
// Ringkasan kartu = bagian "Masalah utama" (format baru) atau "Ringkasan" (format awal) dari jawaban cek draf.
function intiAnalisa(a){const t=String(a||'');const m=t.match(/\*\*(Masalah utama|Ringkasan)\*\*[\s\S]*?(?=\n\s*\*\*(Rincian|Perlu dicek|Sudah pas|Catatan)\*\*|$)/i);const x=(m?m[0]:t).replace(/^\*\*(Masalah utama|Ringkasan)\*\*\s*[—-]?\s*/i,'').trim();return x.length>700?x.slice(0,700)+'…':x;}
function histBody(){
 const r=H.data,all=r.sesi,mine=all.filter(x=>x.milikSaya),list=H.f==='mine'?mine:all;
 const chips=`<div class="fai-hchips" role="tablist"><button type="button" class="${H.f==='all'?'on':''}" data-fai-hf="all">Semua tim <i>${all.length}</i></button><button type="button" class="${H.f==='mine'?'on':''}" data-fai-hf="mine">Analisa saya <i>${mine.length}</i></button></div>`;
 if(!list.length)return chips+'<p class="fai-note">Belum ada analisa. Hasil "Cek draf saya" otomatis tersimpan di sini.</p>';
 const by=new Map();for(const x of list){const k=x.tanggal||'—';if(!by.has(k))by.set(k,[]);by.get(k).push(x);}
 const groups=[...by.entries()].sort((a,b)=>b[0].localeCompare(a[0])).map(([d,xs])=>`<section class="fai-hgrp"><h4><span>Kiriman</span> ${esc(d==='—'?'Tanpa tanggal':tglPanjang(d))}<em>${xs.length} analisa</em></h4>${xs.map(x=>{
   const first=x.log[0]?.a||'',qa=x.log.slice(1),op=H.open.has(x.id);
   return `<article class="fai-hcard${x.milikSaya?' mine':''}"><header><b>${esc(x.nama)}</b>${x.milikSaya?'<span class="fai-you">Anda</span>':''}<time>${esc(jam(x.at))}</time><span class="fai-hmeta">${x.tanya?`${x.tanya} pertanyaan lanjutan`:'tanpa pertanyaan lanjutan'}${x.rp!=null?` · ${rpf(x.rp)}`:''}</span></header>
   <div class="fai-hinti"><span>Masalah utama</span><div class="fai-txt">${rich(intiAnalisa(first))}</div></div>
   <button type="button" class="fai-hmore" data-fai-hopen="${esc(x.id)}" aria-expanded="${op}">${op?'Tutup rincian ▴':`Lihat analisa lengkap${qa.length?` & ${qa.length} tanya jawab`:''} ▾`}</button>
   ${op?`<div class="fai-hfull"><div class="fai-a"><span>AI · cek draf lengkap</span><div class="fai-txt">${rich(first)}</div></div>${qa.map(t=>`<div class="fai-q-me"><span>${esc(x.nama)}</span><p>${esc(t.q)}</p></div><div class="fai-a"><span>AI</span><div class="fai-txt">${rich(t.a)}</div></div>`).join('')}</div>`:''}</article>`;}).join('')}</section>`).join('');
 return chips+groups;
}
function histPaint(){const m=document.getElementById('fai-modal');const b=m?.querySelector('.fai-mbody');if(b)b.innerHTML=modalBody();}
// Owner 2026-12-18: rekap analisa malam otomatis dipisah dari analisa forecast manual (cek draf).
const modeSw=()=>!can()?'':`<div class="fai-hmode" role="tablist"><button type="button" class="${H.mode==='cek'?'on':''}" data-fai-hmode="cek">Analisa forecast <small>manual · cek draf</small></button><button type="button" class="${H.mode==='malam'?'on':''}" data-fai-hmode="malam">Rekap analisa malam <small>otomatis ±18.00</small></button></div>`;
const busyH='<div class="fai-busy"><span class="fai-spin"></span>Memuat riwayat…</div>';
function modalBody(){return modeSw()+(H.mode==='malam'?(H.malam?rekapBody():busyH):(H.data?histBody():busyH));}
async function loadHist(){const m=document.getElementById('fai-modal');const b=m?.querySelector('.fai-mbody');
 try{if(H.mode==='malam'){H.malam=await call({aksi:'malamRiwayat'});}else{H.data=await call({aksi:'riwayat'});}}
 catch(e){if(b)b.innerHTML=modeSw()+`<p class="fai-err">${esc(errMsg(e))}</p>`;return;}
 if(b)b.innerHTML=modalBody();}
async function openHist(mode='cek'){
 let m=document.getElementById('fai-modal');if(!m){m=document.createElement('div');m.id='fai-modal';m.className='fai-modal';document.body.appendChild(m);}
 H.mode=mode;H.data=null;H.malam=null;H.open.clear();
 m.innerHTML=`<div class="fai-mcard" role="dialog" aria-modal="true" aria-label="Riwayat analisa AI"><div class="fai-mhead"><div><b>Riwayat analisa AI</b><small>Terlihat oleh Forecaster, SPV, Factory Manager & Master</small></div><button type="button" class="fai-x" data-fai-close aria-label="Tutup">×</button></div><div class="fai-mbody">${modalBody()}</div></div>`;m.hidden=false;
 await loadHist();
}
// Rekap analisa malam: ringkasan + penilaian (omzet real & penempatan vs permintaan riil = terjual + lost) setelah data hari itu lengkap.
const nmK=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').replace(/\bchocolate\b/g,'choco').replace(/\bclassic /g,'').trim();
function outletIdOf(n){const o=window.OUTLET_DATA?.outlets;const a=Array.isArray(o)?o:Object.values(o||{});return a.find(x=>nmK(x.name)===nmK(n))?.id||null;}
function labOf(n){const L=window.STOCK_DAILY?.labels||[];const i=L.findIndex(l=>nmK(l)===nmK(n));return i>=0?i:null;}
function nilaiMalam(tgl,j){
 const out={};const rows=(window.PcsPanels?.data?.()?.sales?.days||[]).filter(r=>r.date===tgl);
 if(rows.length&&rows.every(r=>r.complete)&&j&&j.omzetBesokSistem>0&&j.omzetBesokAI>0){const real=rows.reduce((t,r)=>t+(+r.netSales||0),0);if(real>0)out.omzet={real,sys:(j.omzetBesokSistem/real-1)*100,ai:(j.omzetBesokAI/real-1)*100};}
 const LD=window.ForecastLostDaily?.days?.[tgl];
 if(LD&&j?.saran?.length){let ai=0,sy=0,eq=0;for(const x of j.saran){const id=outletIdOf(x.outlet),k=labOf(x.produk);const c=id&&k!=null?LD[id]?.[k]:null;if(!c||Math.round(x.ke)===Math.round(x.dari))continue;const dem=(+c[0]||0)+(+c[1]||0),da=Math.abs(x.ke-dem),ds=Math.abs(x.dari-dem);if(da<ds)ai++;else if(ds<da)sy++;else eq++;}if(ai+sy+eq)out.pl={ai,sy,eq};}
 return out;}
function rekapBody(){
 const L=H.malam?.rekap||[];
 const intro='<p class="fai-note">Analisa otomatis tiap ±18.00 WIB. Hasilnya tampil di Dashboard sampai pukul 12.00 hari kiriman, lalu direkap di sini. Penilaian muncul setelah data penjualan hari itu lengkap (permintaan riil = terjual + lost).</p>';
 if(!L.length)return intro+'<p class="fai-note">Belum ada rekap. Analisa kiriman hari ini masuk ke sini mulai pukul 12.00.</p>';
 const pc=v=>(v>0?'+':v<0?'−':'')+Math.abs(v).toFixed(1).replace('.',',')+'%';
 return intro+`<div class="fai-hgrp">${L.map(x=>{
  const t=bersih(x.teks),ring=bagian(t,'Ringkasan besok'),mus=bagian(t,'Tren & musim');let j=null;try{j=x.json?JSON.parse(x.json):null;}catch{}
  const ev=nilaiMalam(x.tanggal,j),op=H.open.has('m'+x.tanggal),n=(j?.saran||[]).filter(s=>Math.round(s.ke)!==Math.round(s.dari)).length;
  const om=ev.omzet?`<span class="fai-rk-c ${Math.abs(ev.omzet.ai)<Math.abs(ev.omzet.sys)?'win':'lose'}">Omzet real <b>${rpf(ev.omzet.real)}</b> · sistem ${pc(ev.omzet.sys)} · AI ${pc(ev.omzet.ai)} → <b>${Math.abs(ev.omzet.ai)<Math.abs(ev.omzet.sys)?'AI lebih dekat':Math.abs(ev.omzet.ai)>Math.abs(ev.omzet.sys)?'sistem lebih dekat':'sama dekat'}</b></span>`:`<span class="fai-rk-c wait">Omzet: sistem ${j?.omzetBesokSistem?rpf(j.omzetBesokSistem):'–'} · AI ${j?.omzetBesokAI?rpf(j.omzetBesokAI):'–'} · real menunggu data</span>`;
  const pl=ev.pl?`<span class="fai-rk-c ${ev.pl.ai>ev.pl.sy?'win':'lose'}">Penempatan: AI lebih dekat ke permintaan riil di <b>${ev.pl.ai}</b> dari ${ev.pl.ai+ev.pl.sy+ev.pl.eq} saran · sistem ${ev.pl.sy}${ev.pl.eq?` · sama ${ev.pl.eq}`:''}</span>`:`<span class="fai-rk-c wait">${n} saran penempatan · penilaian menunggu data</span>`;
  return `<article class="fai-hcard fai-rk"><header><b>Kiriman ${esc(tglPanjang(x.tanggal))}</b><time>dibuat ${esc(jam(x.at))}</time>${x.rp!=null?`<span class="fai-hmeta">${rpf(x.rp)}</span>`:''}</header>
  <div class="fai-rk-ev">${om}${pl}</div>
  ${ring?`<div class="fai-hinti"><span>Ringkasan</span><div class="fai-txt">${rich(ring)}</div></div>`:''}${mus?`<div class="fai-txt fai-m-mus"><b>Tren & musim</b> · ${rich(mus)}</div>`:''}
  <button type="button" class="fai-hmore" data-fai-hopen="m${esc(x.tanggal)}" aria-expanded="${op}">${op?'Tutup rincian ▴':'Lihat analisa lengkap & penempatan ▾'}</button>
  ${op?`<div class="fai-hfull">${penempatan(x,true)}<div class="fai-txt fai-m-full">${rich(t)}</div></div>`:''}</article>`;}).join('')}</div>`;
}
document.addEventListener('click',e=>{if(e.target.closest?.('[data-fai-rekap]')){e.preventDefault();e.stopPropagation();openHist('malam');}},true);
document.addEventListener('click',e=>{const m=document.getElementById('fai-modal');if(!m||m.hidden)return;
 const sw=e.target.closest?.('[data-fai-hmode]');if(sw){const md=sw.dataset.faiHmode;if(md!==H.mode){H.mode=md;H.open.clear();histPaint();if(md==='malam'?!H.malam:!H.data)loadHist();}return;}
 const f=e.target.closest?.('[data-fai-hf]');if(f){H.f=f.dataset.faiHf;histPaint();return;}
 const o=e.target.closest?.('[data-fai-hopen]');if(o){const id=o.dataset.faiHopen;H.open.has(id)?H.open.delete(id):H.open.add(id);histPaint();}
});
document.addEventListener('click',e=>{const m=document.getElementById('fai-modal');if(!m||m.hidden)return;if(e.target===m||e.target.closest('[data-fai-close]')){m.hidden=true;}},true);
document.addEventListener('keydown',e=>{const m=document.getElementById('fai-modal');if(e.key==='Escape'&&m&&!m.hidden)m.hidden=true;});
const S={byDate:{},status:null,busy:false,err:'',open:true,statusAsked:false};
// Tampilan menunggu (owner 2026-12-18): langkah berjalan + bilah kemajuan + waktu berlalu, supaya ±1 menit tidak terasa lama.
// Bilah naik cepat lalu melambat (tidak pernah 100% sebelum jawaban datang); diperbarui tiap detik tanpa menggambar ulang kartu.
const STEPS_CEK=[['Membaca draf rencana semua outlet',0],['Membandingkan tren lost sales 7 hari',8],['Mengecek waste vs batas (nilai HPP)',18],['Melihat klaster Center & outlet sekitar',30],['Menyusun prioritas masalah terbesar',42],['Menulis saran tambah / kurangi',55],['Merapikan jawaban',75]];
const STEPS_TANYA=[['Membaca pertanyaan',0],['Mencocokkan dengan data draf',5],['Menyusun jawaban',14]];
function progHtml(tanya){const st=tanya?STEPS_TANYA:STEPS_CEK,est=tanya?25:70;
 return `<div class="fai-prog" role="status" aria-live="polite" data-est="${est}" data-tanya="${tanya?1:0}"><div class="fai-prog-h"><span class="fai-spark" aria-hidden="true"><i></i><i></i><i></i></span><b>${tanya?'AI sedang menjawab':'AI sedang mengecek draf'}</b><span class="fai-prog-t">0 dtk</span></div>
 <div class="fai-bar"><i style="width:3%"></i></div><ol class="fai-steps-l">${st.map((x,i)=>`<li data-at="${x[1]}" class="${i?'':'on'}">${x[0]}</li>`).join('')}</ol>
 <div class="fai-skel" aria-hidden="true"><i></i><i></i><i></i></div><small class="fai-prog-n">${tanya?'Biasanya 10–30 detik.':'Biasanya 40–90 detik. Boleh tetap mengisi draf, hasilnya muncul di sini.'}</small></div>`;}
setInterval(()=>{const el=document.querySelector('#fai-box .fai-prog');if(!el||!S.busy)return;const t=(Date.now()-(S.busyAt||Date.now()))/1e3,est=+el.dataset.est||60;
 const pct=Math.min(95,100*(1-Math.exp(-t/(est*.55))));el.querySelector('.fai-bar i').style.width=Math.max(3,pct).toFixed(1)+'%';
 el.querySelector('.fai-prog-t').textContent=t<60?`${Math.floor(t)} dtk`:`${Math.floor(t/60)} mnt ${Math.floor(t%60)} dtk`;
 const li=[...el.querySelectorAll('.fai-steps-l li')];let cur=0;li.forEach((x,i)=>{if(t>=+x.dataset.at)cur=i;});li.forEach((x,i)=>{x.className=i<cur?'done':i===cur?'on':'';});
 if(t>est*1.4){const n=el.querySelector('.fai-prog-n');if(n&&!n.dataset.late){n.dataset.late=1;n.textContent='Draf besar butuh waktu sedikit lebih lama — hampir selesai, mohon tunggu.';}}
},1000);
try{const v=JSON.parse(sessionStorage.getItem(KEY)||'null');if(v&&v.uid===window.ForecastAuth?.uid)S.byDate=v.byDate||{};}catch{}
const save=()=>{try{sessionStorage.setItem(KEY,JSON.stringify({uid:window.ForecastAuth?.uid,byDate:S.byDate}));}catch{}};
const curDate=()=>window.ForecastTopdown?.date?.()||'';
const paint=()=>{const el=document.getElementById('fai-box');if(el)el.outerHTML=slot();};
const errMsg=e=>String(e?.message||e||'Gagal').replace(/^FirebaseError:\s*/,'').replace(/^(functions\/[a-z-]+|internal)\s*:?\s*/i,'')||'Gagal, coba lagi.';
function askStatus(){if(S.statusAsked)return;S.statusAsked=true;call({aksi:'status'}).then(r=>{S.status=r;paint();repaintSet();},()=>{S.statusAsked=false;});}

function slot(){
 if(!can())return '';
 askStatus();
 const d=curDate(),ses=S.byDate[d],st=S.status,left=st?Math.max(0,st.cekMaks-st.cekPakai):null,tm=st?.tanyaMaks??3;
 const head=`<button type="button" class="fai-head" data-fai-toggle aria-expanded="${S.open}"><span class="fai-ico" aria-hidden="true">✦</span><span class="fai-t"><b>Ragu dengan rencana ini? Tanya AI</b><small>Claude mengecek draf Anda & memberi saran · keputusan tetap di tangan forecaster</small></span><span class="fai-q">${ses&&!S.open?'lihat hasil cek · ':''}${left==null?'':`sisa ${left} cek hari ini`}</span></button>`;
 if(!S.open)return `<section class="fai" id="fai-box">${head}</section>`;
 const steps=`<ol class="fai-steps"><li><b>Cek draf</b><span>AI membaca rencana, saran sistem, permintaan, pesanan, waste & habis stok 7 hari</span></li><li><b>Baca ringkasan</b><span>apa yang perlu dicek + saran angkanya, urut dari yang paling berdampak</span></li><li><b>Tanya lanjutan</b><span>maks ${tm}× per cek draf, mis. “UNDIP Chiffon kebanyakan?”</span></li></ol>`;
 const intro=steps+`<p class="fai-intro">Tanggal kiriman <b>${esc(d)}</b> · jatah <b>${st?.cekMaks??5} cek draf per hari</b> · proses ±1 menit. Keputusan tetap di tangan forecaster; AI tidak mengubah atau menyimpan rencana.</p>`;
 const items=(ses?.items||[]).map((x,i)=>`${x.q?`<div class="fai-q-me"><span>Anda</span><p>${esc(x.q)}</p></div>`:''}${x.a==='…'?'':`<div class="fai-a"><span>AI${i===0?' · cek draf':''}</span><div class="fai-txt">${rich(x.a)}</div></div>`}`).join('');
 const busy=S.busy?progHtml(!!ses&&S.busyKind==='tanya'):'';
 const err=S.err?`<p class="fai-err" role="alert">${esc(S.err)}</p>`:'';
 const cekBtn=`<button type="button" class="button ${ses?'quiet':'fp-primary'}" data-fai-cek ${S.busy||left===0?'disabled':''}>${ses?'Cek ulang draf (setelah revisi)':'Cek draf saya'}</button>`;
 const ask=ses?(ses.tanyaSisa>0?`<form class="fai-ask" data-fai-ask><textarea name="q" rows="2" maxlength="800" placeholder="Tanya lanjutan, mis. “UNDIP Chiffon EK 30 kebanyakan nggak?”" ${S.busy?'disabled':''}></textarea><div><small>sisa ${ses.tanyaSisa} pertanyaan untuk cek draf ini</small><button type="submit" class="button fp-primary" ${S.busy?'disabled':''}>Tanya</button></div></form>`:`<p class="fai-note">Batas ${tm} pertanyaan untuk cek draf ini sudah habis. Klik “Cek ulang draf” setelah merevisi bila masih ragu.</p>`):'';
 return `<section class="fai open" id="fai-box">${head}<div class="fai-body">${ses?'':intro}${items||busy?`<div class="fai-chat">${items}${busy}</div>`:''}${err}${ask}<div class="fai-act">${cekBtn}${left===0?'<small>Jatah cek draf hari ini habis.</small>':''}<span class="fai-act-r"><button type="button" class="fai-cost-btn" data-fai-hist>Riwayat analisa</button><button type="button" class="fai-cost-btn" data-fai-rekap>Rekap analisa malam</button>${boss()?'<button type="button" class="fai-cost-btn" data-fai-cost>Biaya & log AI</button>':''}</span></div></div></section>`;
}

async function cek(){
 const ctx=siap()?window.ForecastTopdown?.aiContext?.():null;if(!ctx){S.err='Draf belum siap. Tunggu data selesai dimuat.';paint();return;}
 S.busy=true;S.busyKind='cek';S.busyAt=Date.now();S.err='';paint();
 try{const r=await call({aksi:'cek',konteks:ctx});S.byDate[ctx.tanggal]={sesi:r.sesi,tanyaSisa:r.tanyaSisa,items:[{q:'',a:r.jawaban}]};S.status={...(S.status||{}),cekMaks:r.cekMaks,cekPakai:r.cekPakai,tanyaMaks:r.tanyaSisa};save();}
 catch(e){S.err=errMsg(e);}
 S.busy=false;paint();document.getElementById('fai-box')?.scrollIntoView({block:'nearest',behavior:'smooth'});
}
async function tanya(q){
 const d=curDate(),ses=S.byDate[d];if(!ses||!q)return;
 S.busy=true;S.busyKind='tanya';S.busyAt=Date.now();S.err='';ses.items.push({q,a:'…'});paint();
 try{const r=await call({aksi:'tanya',sesi:ses.sesi,pertanyaan:q});ses.items[ses.items.length-1].a=r.jawaban;ses.tanyaSisa=r.tanyaSisa;save();}
 catch(e){ses.items.pop();S.err=errMsg(e);if(/batas|habis/i.test(S.err))ses.tanyaSisa=0;}
 S.busy=false;paint();
}
document.addEventListener('click',e=>{
 if(e.target.closest?.('#fai-box [data-fai-cost]')){e.preventDefault();e.stopPropagation();openCost();return;}
 if(e.target.closest?.('#fai-box [data-fai-hist]')){e.preventDefault();e.stopPropagation();openHist();return;}
 const t=e.target.closest?.('#fai-box [data-fai-toggle],#fai-box [data-fai-cek]');if(!t)return;
 e.preventDefault();e.stopPropagation();
 if(t.matches('[data-fai-toggle]')){S.open=!S.open;paint();return;}
 if(!S.busy)cek();
},true);
document.addEventListener('submit',e=>{const f=e.target.closest?.('#fai-box [data-fai-ask]');if(!f)return;e.preventDefault();const q=String(f.q.value||'').trim();if(q&&!S.busy)tanya(q);},true);
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&e.target.matches?.('#fai-box textarea')){e.preventDefault();e.target.form?.requestSubmit();}},true);
// Pengaturan › Tanya AI (owner 2026-12-16): Master & Factory Manager mengatur batas pemakaian. Disimpan di server.
const SET={msg:'',busy:false};
function settingsHtml(){
 if(!boss())return '<article class="workspace-card"><p class="fs-lock">🔒 Batas Tanya AI hanya bisa diatur Master & Factory Manager.</p></article>';
 askStatus();const st=S.status;
 if(!st)return '<article class="workspace-card" id="fai-set"><p class="fs-use">Memuat batas Tanya AI…</p></article>';
 const who=st.oleh?`<small class="fai-set-who">Terakhir diubah ${esc(st.oleh)}${st.aturAt?' · '+esc(wib(st.aturAt)):''}</small>`:'<small class="fai-set-who">Masih memakai batas bawaan.</small>';
 return `<article class="workspace-card" id="fai-set"><h3 class="fai-set-h">Batas pemakaian Tanya AI</h3><p class="fs-use">Berlaku untuk semua akun yang bisa memakai Tanya AI (Forecaster, SPV, Factory, Master). Biaya per cek draf ±Rp4.500, per pertanyaan lanjutan ±Rp1.000–1.500. Rincian biaya di tombol <b>Biaya & log AI</b> pada kartu Tanya AI.</p>
 <div class="fai-set-grid"><label><span>Cek draf per akun per hari</span><input type="number" id="fai-set-cek" min="1" max="100" step="1" value="${st.cekMaks}" inputmode="numeric"><small>1–100 · perkiraan maks Rp${(st.cekMaks*4500).toLocaleString('id-ID')}/akun/hari</small></label>
 <label><span>Pertanyaan lanjutan per cek draf</span><input type="number" id="fai-set-tanya" min="1" max="10" step="1" value="${st.tanyaMaks}" inputmode="numeric"><small>1–10</small></label></div>
 <div class="fai-set-act"><button type="button" class="button fp-primary" data-fai-set-save ${SET.busy?'disabled':''}>${SET.busy?'Menyimpan…':'Simpan batas'}</button>${who}<span class="fai-set-msg" role="status">${esc(SET.msg)}</span></div></article>`;
}
const repaintSet=()=>{const el=document.getElementById('fai-set');if(el)el.outerHTML=settingsHtml();};
async function saveSet(){
 const c=Math.round(+document.getElementById('fai-set-cek')?.value),t=Math.round(+document.getElementById('fai-set-tanya')?.value);
 if(!(c>=1&&c<=100)||!(t>=1&&t<=10)){SET.msg='Isi cek draf 1–100 dan pertanyaan 1–10.';repaintSet();return;}
 SET.busy=true;SET.msg='';repaintSet();
 try{const r=await call({aksi:'atur',cekMaks:c,tanyaMaks:t});S.status={...(S.status||{}),cekMaks:r.cekMaks,tanyaMaks:r.tanyaMaks,oleh:r.oleh,aturAt:r.at};SET.msg='Tersimpan. Berlaku langsung untuk semua akun.';paint();}
 catch(e){SET.msg=errMsg(e);}
 SET.busy=false;repaintSet();setTimeout(()=>{SET.msg='';},6000);
}
document.addEventListener('click',e=>{if(!e.target.closest?.('[data-fai-set-save]'))return;e.preventDefault();e.stopPropagation();if(!SET.busy)saveSet();},true);
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches?.('#fai-set input')){e.preventDefault();e.stopPropagation();if(!SET.busy)saveSet();}},true);

// ---------- Analisa malam AI (owner 2026-12-18, uji coba s.d. 24 Des) ----------
// Berjalan di belakang layar: browser akun perencana yang terbuka pada 18.00–22.00 WIB mengklaim tugas (server menjaga
// hanya sekali per tanggal kiriman), menyusun data lengkap, lalu server menjalankan Claude. Tanpa tampilan loading.
// Hasil tampil di Dashboard di atas kartu "Perhatian produk".
const MALAM_AKHIR='2026-12-24';
const M={st:null,at:0,run:false,open:false};
const wibNow=()=>new Date(Date.now()+7*3600e3),wibDate=(o=0)=>new Date(Date.now()+7*3600e3+o*864e5).toISOString().slice(0,10);
const tglPendek=d=>{try{return new Date(d+'T12:00:00+07:00').toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',timeZone:'Asia/Jakarta'});}catch{return d;}};
// Owner 2026-12-22: analisa 22 & 23 Des dikirim dari browser yang baru terbuka, saat riwayat lost & stok hari ini belum tiba,
// sehingga prediksi sistem yang dibaca AI terlalu rendah. Sekarang menunggu datanya lengkap dulu, sebelum mengklaim tugas.
const stokSiap=()=>{try{return !!window.ForecastStock?.compute?.()?.ok&&!!window.ForecastHourProfile;}catch{return false;}};
const malamSiap=()=>siap()&&(stokSiap()||wibNow().getUTCHours()>=20);   // stok hari ini tak kunjung ada: tetap jalan mulai 20.00
function malamCtx(tgl){
 const base=window.ForecastTopdown?.aiContextFor?.(tgl);if(!base||!base.outlet?.length)return null;
 const hariIni={};try{const S=window.ForecastStock,c=S?.compute?.();if(c?.ok)for(const o of c.outlets){const r={};for(const it of o.items){if(!(it.sell>0))continue;r[S.LABELS[it.lab]]=[Math.round(it.sold||0),Math.round(it.sell),it.st==='pos'?'penjualan belum masuk ESB, jangan dianggap tidak laku':it.st];}if(Object.keys(r).length)hariIni[o.id]=r;}}catch(e){console.warn('malam hariIni',e);}
 const ev=d=>{try{return (window.ForecastCalendar?.forDate?.(d)||[]).map(x=>`${x.e.title} (${x.e.city||x.e.region||''})`).slice(0,6);}catch{return [];}};
 const kedepan=[1,2,3,4,5,6,7].map(o=>{const d=wibDate(o);let p=null;try{p=window.ForecastDashboard?.predict?.(d)?.pure;}catch{}return {tanggal:d,prediksiOmzetSistem:p!=null?Math.round(p):null,event:ev(d)};});
 let musim=null;try{musim=musimCtx(tgl,ev);}catch(e){console.warn('malam musim',e);}
 return {...base,hariIni:{catatan:'per outlet id: produk -> [terjual s.d. sekarang, stok jual hari ini (tanpa pesanan), status]',jam:wibNow().toISOString().slice(11,16),data:hariIni},kedepan,musim};
}
// Tren & musim (owner 2026-12-18): analisa malam tidak boleh hanya melihat hari ini. Dari penjualan pcs harian
// (ESB, sejak Jan 2025): tren 8 minggu, hari yang sama, periode sama tahun lalu, indeks musim per bulan.
function musimCtx(tgl,ev){
 const S=window.PcsPanels?.data?.()?.sales;if(!S?.days?.length)return null;
 const pcs=new Map(),nOut=new Map();for(const r of S.days){if(!r.complete)continue;let q=0;for(const v of r.qty||[])q+=v||0;pcs.set(r.date,(pcs.get(r.date)||0)+q);nOut.set(r.date,(nOut.get(r.date)||0)+1);}
 const add=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const HARI=['Min','Sen','Sel','Rab','Kam','Jum','Sab'],hari=d=>HARI[new Date(d+'T00:00:00Z').getUTCDay()];
 const po=d=>pcs.has(d)&&nOut.get(d)?Math.round(pcs.get(d)/nOut.get(d)*10)/10:null;
 const row=d=>({tanggal:d,hari:hari(d),pcs:pcs.get(d)??null,outlet:nOut.get(d)??null,pcsPerOutlet:po(d)});
 const kemarin=add(tgl,-2);
 const tren=[];for(let w=7;w>=0;w--){const end=add(kemarin,-7*w);let a=0,b=0,n=0;for(let i=0;i<7;i++){const d=add(end,-i);if(pcs.has(d)){a+=pcs.get(d);b+=nOut.get(d);n++;}}if(n)tren.push({mingguSampai:end,pcsPerHari:Math.round(a/n),pcsPerOutletPerHari:Math.round(a/b*10)/10});}
 const hariSama=[];for(let k=1;k<=6;k++){const d=add(tgl,-7*k);if(pcs.has(d))hariSama.push(row(d));}
 const ly=add(tgl,-364),tahunLalu=[];for(let i=-7;i<=14;i++){const d=add(ly,i);if(pcs.has(d))tahunLalu.push({...row(d),event:ev(d)});}
 const mon=new Map();for(const [d,q] of pcs){const m=d.slice(0,7),e=mon.get(m)||{q:0,o:0};e.q+=q;e.o+=nOut.get(d);mon.set(m,e);}
 const ms=[...mon.keys()].sort(),val=m=>mon.get(m).q/mon.get(m).o,yr=new Map();for(const m of ms){const y=m.slice(0,4),e=yr.get(y)||[];e.push(val(m));yr.set(y,e);}
 // Indeks musim dibanding rata-rata TAHUN itu sendiri, agar tren turun/naik antar tahun tidak terbaca sebagai musim.
 const bulanan=ms.map(m=>{const v=val(m),a=yr.get(m.slice(0,4)),mean=a.reduce((x,y)=>x+y,0)/a.length,ix=Math.round((v/mean-1)*100),pm=(+m.slice(0,4)-1)+m.slice(4),vy=mon.has(pm)?Math.round((v/val(pm)-1)*100):null;
  return {bulan:m,pcsPerOutletPerHari:Math.round(v*10)/10,indeksVsRataRataTahunItu:ix,musim:ix>=15?'peak':ix>=5?'high':ix<=-10?'low':'normal',...(vy!=null?{vsBulanSamaTahunLalu:vy}:{})};});
 return {catatan:'Penjualan pcs (semua produk, tanpa pesanan terpisah) dari ESB sejak Jan 2025. pcsPerOutlet dipakai agar sebanding walau jumlah outlet berubah. Indeks musim = rata-rata pcs/outlet/hari bulan itu vs rata-rata bulan-bulan di TAHUN yang sama (peak ≥+15%, high +5–15%, low ≤−10%); vsBulanSamaTahunLalu = perubahan % dibanding bulan yang sama tahun lalu (tren tahunan). Bulan berjalan belum penuh.',
  tren8Minggu:tren,hariSamaDenganBesok:hariSama,tahunLaluSekitarBesok:tahunLalu,bulanan};
}
async function malamStatus(force){const h=wibNow().getUTCHours(),gap=h>=18&&h<22&&M.st?.state!=='selesai'?90e3:5*60e3;if(!lihat()||(!force&&Date.now()-M.at<gap))return;M.at=Date.now();try{M.st=await call({aksi:'malamStatus'});}catch{}paintMalam();malamPop();}
// Pop-up sekali per akun per tanggal kiriman (owner 2026-12-18) begitu analisa selesai; tombol membuka Dashboard.
function malamPop(){const st=M.st;if(!can()||st?.state!=='selesai'||st.tanggal!==wibDate(1)||document.getElementById('fai-mpop'))return;
 const key='fai-malam-pop-'+(window.ForecastAuth?.uid||'')+'-'+st.tanggal;try{if(localStorage.getItem(key))return;localStorage.setItem(key,'1');}catch{return;}
 const ring=bagian(bersih(st.teks),'Ringkasan besok').split('\n')[0];let n=0;try{n=new Set((JSON.parse(st.json||'{}').saran||[]).map(x=>x.outlet)).size;}catch{}
 const w=document.createElement('div');w.id='fai-mpop';w.className='fai-mpop';
 w.innerHTML=`<div class="fai-mpop-c" role="alertdialog" aria-modal="true" aria-labelledby="fai-mpop-h"><span class="fai-mpop-badge">Wajib dipertimbangkan</span><h3 id="fai-mpop-h">✦ Analisa AI malam sudah siap</h3><p class="fai-mpop-d">Kiriman <b>${esc(tglPendek(st.tanggal))}</b>${n?` · saran penempatan stok untuk <b>${n} outlet</b>`:''}</p>${ring?`<div class="fai-mpop-r">${rich(ring.length>420?ring.slice(0,420)+'…':ring)}</div>`:''}<p class="fai-mpop-w">⚠ Pertimbangkan analisa ini sebelum menyimpan rencana kirim besok.</p><div class="fai-mpop-a"><button type="button" class="button fp-primary" data-fai-mpop-go>Lihat di Dashboard</button><button type="button" class="button quiet" data-fai-mpop-x>Nanti</button></div></div>`;
 document.body.appendChild(w);w.querySelector('[data-fai-mpop-go]')?.focus();}
document.addEventListener('click',e=>{const w=document.getElementById('fai-mpop');if(!w)return;
 if(e.target.closest('[data-fai-mpop-go]')){w.remove();document.querySelector('[data-focus="dashboard"]')?.click();setTimeout(()=>document.getElementById('fai-malam')?.scrollIntoView({block:'start',behavior:'smooth'}),400);return;}
 if(e.target===w||e.target.closest('[data-fai-mpop-x]'))w.remove();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.getElementById('fai-mpop')?.remove();});
// Real time (owner 2026-12-18): notifikasi System "Analisa AI malam sudah siap" masuk -> ambil hasil & tampilkan pop-up saat itu juga.
window.addEventListener('forecast-notice-new',e=>{if((e.detail||[]).some(n=>n.by==='system'&&/Analisa AI malam/i.test(n.title)))malamStatus(true);});
// Owner 2026-12-22: analisa malam dijalankan server (functions-robot membuka web ini pukul 18.03). uji = susun data saja, tanpa AI.
async function malamServer(uji){
 const tgl=wibDate(1);if(!malamSiap())return {ok:false,alasan:'data belum lengkap'};
 const c=malamCtx(tgl);if(!c)return {ok:false,alasan:'data belum bisa disusun'};
 const isi={tanggal:tgl,prediksi:c.prediksiOmzetReguler,rencana:c.rencanaOmzetReguler,outlet:c.outlet.length,outletStok:Object.keys(c.hariIni.data).length,lost:c.trenLostJaringan.periode,musim:!!c.musim,huruf:JSON.stringify(c).length};
 if(uji)return {ok:true,uji:true,...isi};
 const k=await call({aksi:'malamKlaim',siap:true});if(!k.jalan)return {ok:false,alasan:k.alasan||k.state||'sudah dijalankan'};
 const r=await call({aksi:'malam',konteks:c});return {ok:r.state==='selesai',state:r.state,alasan:r.err||'',...isi};
}
async function malamTick(){
 if(!can()||M.run||document.hidden)return;
 if(M.st?.tanggal===wibDate()&&wibNow().getUTCHours()>=12){await malamStatus(true);}
 if(wibDate()>MALAM_AKHIR)return;
 const j=wibNow(),h=j.getUTCHours()+j.getUTCMinutes()/60;if(h<18.58||h>=22)return;   // server jalan 18.03–18.23; browser tim cadangan mulai 18.35
 await malamStatus(false);const st=M.st;if(!st||!st.aktif||st.state==='selesai'||st.state==='proses'||st.state==='ditahan')return;
 if(!malamSiap())return;   // dicoba lagi menit berikutnya, jatah percobaan tidak terpakai
 M.run=true;
 try{const k=await call({aksi:'malamKlaim',siap:true});if(!k.jalan){M.st={...st,...k};return;}
  const ctx=malamCtx(k.tanggal);if(!ctx)return;   // klaim kedaluwarsa sendiri ±8 menit; akun lain/menit berikutnya mencoba lagi
  M.st={...st,state:'proses'};paintMalam();
  const r=await call({aksi:'malam',konteks:ctx});M.st={...st,...r};malamPop();}
 catch(e){console.warn('Analisa malam',e);M.at=0;}
 finally{M.run=false;paintMalam();}
}
setTimeout(()=>malamStatus(true),4000);setInterval(malamTick,60e3);setTimeout(malamTick,9000);
// Potong per judul bagian: baris yang diawali **Judul** (poin diawali "•", jadi tidak ikut terpotong).
// Teks analisa tanpa blok JSON (juga untuk hasil lama yang pagar JSON-nya tidak tertutup).
const bersih=t=>{t=String(t||'');const i=t.search(/`{2,3}\s*json/i);return (i>=0?t.slice(0,i):t).replace(/\b(di|pada|lihat|dalam)\s+(blok\s+)?JSON\b/gi,'$1 tabel penempatan').replace(/\bJSON\b/g,'tabel penempatan').trim();};
function bagian(t,judul){const m=String(t||'').match(new RegExp('(?:^|\\n)\\s*\\*\\*'+judul+'\\*\\*\\s*[—:-]?\\s*([\\s\\S]*?)(?=\\n\\s*\\*\\*[^*\\n]{2,40}\\*\\*|$)','i'));return m?m[1].trim():'';}
// Penempatan stok per outlet (owner 2026-12-18): dari blok JSON AI = semua outlet × produk yang berbeda dari saran sistem.
function penempatan(st,rk){
 let j=null;try{j=st.json?JSON.parse(st.json):null;}catch{}const L=(j?.saran||[]).filter(x=>x&&x.outlet&&x.produk&&Number.isFinite(+x.dari)&&Number.isFinite(+x.ke)&&Math.round(x.ke)!==Math.round(x.dari));if(!L.length)return '';
 const by=new Map();for(const x of L){if(!by.has(x.outlet))by.set(x.outlet,[]);by.get(x.outlet).push(x);}
 const up=L.reduce((t,x)=>t+Math.max(0,x.ke-x.dari),0),dn=L.reduce((t,x)=>t+Math.max(0,x.dari-x.ke),0);
 const outs=[...by].map(([o,xs])=>({o,xs:xs.sort((a,b)=>Math.abs(b.ke-b.dari)-Math.abs(a.ke-a.dari)),d:xs.reduce((t,x)=>t+(x.ke-x.dari),0),a:xs.reduce((t,x)=>t+Math.abs(x.ke-x.dari),0)})).sort((a,b)=>b.a-a.a);
 const sg=v=>(v>0?'+':v<0?'−':'')+Math.abs(Math.round(v));
 return `<details class="fai-m-pl"${!rk&&M.pl?' open':''} ${rk?'data-fai-rpl':'data-fai-mpl'}><summary><b>Penempatan stok per outlet</b><span>${outs.length} outlet berubah · <em class="up">+${Math.round(up)}</em> / <em class="down">−${Math.round(dn)}</em> pcs dari saran sistem</span><i>${!rk&&M.pl?'Tutup ▴':'Lihat ▾'}</i></summary>
 <p class="fai-m-pln">Outlet × produk yang tidak tercantum = ikut saran sistem. Angka kiri = saran sistem, kanan = saran AI.</p><div class="fai-m-plg">${outs.map(g=>`<div class="fai-m-plo"><header><b>${esc(g.o)}</b><span class="${g.d>0?'up':g.d<0?'down':''}">${sg(g.d)} pcs</span></header><ul>${g.xs.map(x=>{const d=Math.round(x.ke-x.dari);return `<li><span>${esc(x.produk)}</span><strong>${Math.round(x.dari)} → <b class="${d>0?'up':'down'}">${Math.round(x.ke)}</b> <small>(${sg(d)})</small></strong>${x.alasan?`<em>${esc(String(x.alasan).slice(0,80))}</em>`:''}</li>`;}).join('')}</ul></div>`).join('')}</div></details>`;
}
document.addEventListener('toggle',e=>{if(e.target.matches?.('[data-fai-mpl],[data-fai-rpl]')){const o=e.target.open;if(e.target.matches('[data-fai-mpl]'))M.pl=o;const i=e.target.querySelector('summary i');if(i)i.textContent=o?'Tutup ▴':'Lihat ▾';}},true);
function dashCard(){
 if(!lihat())return '';const st=M.st,ph='<div id="fai-malam" hidden></div>';if(!st)return ph;
 const tgl=st.tanggal,foot=`<p class="fai-m-foot">Uji coba · analisa otomatis tiap ±18.00 WIB · <b>aktif sampai ${tglPendek(MALAM_AKHIR)} malam</b>. Keputusan akhir tetap di forecaster. <button type="button" class="fai-m-link" data-fai-rekap>Rekap analisa malam</button></p>`;
 if(!st.aktif&&st.state!=='selesai')return ph;
 if(st.state==='ditahan')return ph;   // ditahan Master: kartu & pop-up disembunyikan
 if(st.state!=='selesai'){
  const msg=st.state==='proses'?'AI sedang menganalisa data hari ini di belakang layar. Hasil muncul di sini otomatis.':'Analisa AI untuk kiriman besok akan muncul di sini mulai ±18.00 WIB.';
  return `<section class="workspace-card fai-m wait" id="fai-malam"><header><span class="fai-ico" aria-hidden="true">✦</span><div><h3>Analisa AI malam · kiriman ${esc(tglPendek(tgl))}</h3><span>${msg}</span></div></header>${foot}</section>`;}
 const kini=tgl===wibDate(),t=bersih(st.teks),ring=bagian(t,'Ringkasan besok'),mus=bagian(t,'Tren & musim'),sar=bagian(t,'Saran per outlet');
 const top=sar.split('\n').filter(x=>/^\s*(•|-)/.test(x)).slice(0,4).join('\n');
 return `<section class="workspace-card fai-m" id="fai-malam"><header><span class="fai-ico" aria-hidden="true">✦</span><div><h3>Analisa AI malam · kiriman ${esc(tglPendek(tgl))}${kini?' (hari ini)':''}</h3><span>dibuat ${esc(jam(st.at||Date.now()))}${st.rp!=null?` · ${rpf(st.rp)}`:''}</span></div><span class="fai-m-badge">Wajib dipertimbangkan</span></header>
 ${kini?'<div class="fai-m-emph today"><b>Kiriman hari ini sudah berjalan.</b> Analisa ini tetap tampil sampai pukul 12.00, lalu masuk ke <button type="button" class="fai-m-link" data-fai-rekap>Rekap analisa malam</button>.</div>':'<div class="fai-m-emph"><b>⚠ Pertimbangkan analisa AI ini sebelum menyimpan rencana kirim besok.</b> Cek terutama outlet × produk di bawah; bila tidak setuju, tulis alasannya di catatan.</div>'}
 ${ring?`<div class="fai-txt fai-m-ring">${rich(ring)}</div>`:''}${mus?`<div class="fai-txt fai-m-mus"><b>Tren & musim</b> · ${rich(mus)}</div>`:''}${top?`<div class="fai-txt fai-m-top">${rich(top)}</div>`:''}${penempatan(st)}
 <button type="button" class="fai-hmore" data-fai-mopen aria-expanded="${M.open}">${M.open?'Tutup analisa lengkap ▴':'Lihat analisa lengkap ▾'}</button>${M.open?`<div class="fai-txt fai-m-full">${rich(t)}</div>`:''}${foot}</section>`;
}
function paintMalam(){const el=document.getElementById('fai-malam');if(el)el.outerHTML=dashCard()||'<div id="fai-malam" hidden></div>';}
document.addEventListener('click',e=>{if(!e.target.closest?.('#fai-malam [data-fai-mopen]'))return;e.preventDefault();M.open=!M.open;paintMalam();});
window.ForecastAI={slot,settingsHtml,boss,dashCard,_malam:()=>M,_malamCtx:malamCtx,_malamSiap:malamSiap,_malamServer:malamServer,_malamPop:malamPop,_rekapLihat:list=>{H.malam={rekap:list};H.mode='malam';histPaint();},_demoBusy:(on=true)=>{S.busy=on;S.busyKind="cek";S.busyAt=Date.now();paint();}};
