'use strict';
// Tanya AI di Buat forecast (owner 2026-12-16). Forecaster yang ragu bisa meminta Claude mengecek draf hari itu
// (fungsi server fcTanyaAI, kunci API hanya di server), lalu bertanya lanjutan maks 3x per cek draf.
// Batas: 5 cek draf per akun per hari (dijaga server). AI hanya memberi saran; tidak mengubah/menyimpan rencana.
import {getApp} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-functions.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rich=t=>window.ForecastNotice?.rich?window.ForecastNotice.rich(t):esc(t).replace(/\*\*([^*\n]{1,200})\*\*/g,'<b>$1</b>');
const can=()=>!!window.ForecastRolePolicy?.planner?.(window.ForecastAuth?.role);
let fn=null;const call=d=>{if(!fn)fn=httpsCallable(getFunctions(getApp(),'asia-southeast2'),'fcTanyaAI',{timeout:300000});return fn(d).then(r=>r.data);};
const KEY='omaopa-fc-ai-v1';
const boss=()=>{const r=window.ForecastAuth?.role;return !!(r&&(r.master||r.factory));};
const rpf=v=>'Rp'+Math.round(v||0).toLocaleString('id-ID');
const wib=ms=>new Date(ms).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const monthKey=ms=>new Date(ms+7*3600e3).toISOString().slice(0,7);
const monthName=k=>new Date(k+'-15T00:00:00Z').toLocaleDateString('id-ID',{month:'long',year:'numeric'});
// Ringkasan biaya & log (owner 2026-12-16): hanya Master & Factory Manager; server juga menolak peran lain.
async function openCost(){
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
document.addEventListener('click',e=>{const m=document.getElementById('fai-modal');if(!m||m.hidden)return;if(e.target===m||e.target.closest('[data-fai-close]')){m.hidden=true;}},true);
document.addEventListener('keydown',e=>{const m=document.getElementById('fai-modal');if(e.key==='Escape'&&m&&!m.hidden)m.hidden=true;});
const S={byDate:{},status:null,busy:false,err:'',open:true,statusAsked:false};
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
 const items=(ses?.items||[]).map((x,i)=>`${x.q?`<div class="fai-q-me"><span>Anda</span><p>${esc(x.q)}</p></div>`:''}<div class="fai-a"><span>AI${i===0?' · cek draf':''}</span><div class="fai-txt">${rich(x.a)}</div></div>`).join('');
 const busy=S.busy?`<div class="fai-busy" role="status"><span class="fai-spin" aria-hidden="true"></span>${ses?'AI sedang menjawab…':'AI sedang mengecek draf… (±1 menit)'}</div>`:'';
 const err=S.err?`<p class="fai-err" role="alert">${esc(S.err)}</p>`:'';
 const cekBtn=`<button type="button" class="button ${ses?'quiet':'fp-primary'}" data-fai-cek ${S.busy||left===0?'disabled':''}>${ses?'Cek ulang draf (setelah revisi)':'Cek draf saya'}</button>`;
 const ask=ses?(ses.tanyaSisa>0?`<form class="fai-ask" data-fai-ask><textarea name="q" rows="2" maxlength="800" placeholder="Tanya lanjutan, mis. “UNDIP Chiffon EK 30 kebanyakan nggak?”" ${S.busy?'disabled':''}></textarea><div><small>sisa ${ses.tanyaSisa} pertanyaan untuk cek draf ini</small><button type="submit" class="button fp-primary" ${S.busy?'disabled':''}>Tanya</button></div></form>`:`<p class="fai-note">Batas ${tm} pertanyaan untuk cek draf ini sudah habis. Klik “Cek ulang draf” setelah merevisi bila masih ragu.</p>`):'';
 return `<section class="fai open" id="fai-box">${head}<div class="fai-body">${ses?'':intro}${items||busy?`<div class="fai-chat">${items}${busy}</div>`:''}${err}${ask}<div class="fai-act">${cekBtn}${left===0?'<small>Jatah cek draf hari ini habis.</small>':''}${boss()?'<button type="button" class="fai-cost-btn" data-fai-cost>Biaya & log AI</button>':''}</div></div></section>`;
}

async function cek(){
 const ctx=window.ForecastTopdown?.aiContext?.();if(!ctx){S.err='Draf belum siap. Tunggu data selesai dimuat.';paint();return;}
 S.busy=true;S.err='';paint();
 try{const r=await call({aksi:'cek',konteks:ctx});S.byDate[ctx.tanggal]={sesi:r.sesi,tanyaSisa:r.tanyaSisa,items:[{q:'',a:r.jawaban}]};S.status={...(S.status||{}),cekMaks:r.cekMaks,cekPakai:r.cekPakai,tanyaMaks:r.tanyaSisa};save();}
 catch(e){S.err=errMsg(e);}
 S.busy=false;paint();document.getElementById('fai-box')?.scrollIntoView({block:'nearest',behavior:'smooth'});
}
async function tanya(q){
 const d=curDate(),ses=S.byDate[d];if(!ses||!q)return;
 S.busy=true;S.err='';ses.items.push({q,a:'…'});paint();
 try{const r=await call({aksi:'tanya',sesi:ses.sesi,pertanyaan:q});ses.items[ses.items.length-1].a=r.jawaban;ses.tanyaSisa=r.tanyaSisa;save();}
 catch(e){ses.items.pop();S.err=errMsg(e);if(/batas|habis/i.test(S.err))ses.tanyaSisa=0;}
 S.busy=false;paint();
}
document.addEventListener('click',e=>{
 if(e.target.closest?.('#fai-box [data-fai-cost]')){e.preventDefault();e.stopPropagation();openCost();return;}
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
window.ForecastAI={slot,settingsHtml,boss};
