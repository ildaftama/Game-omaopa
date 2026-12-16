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
const S={byDate:{},status:null,busy:false,err:'',open:true,statusAsked:false};
try{const v=JSON.parse(sessionStorage.getItem(KEY)||'null');if(v&&v.uid===window.ForecastAuth?.uid)S.byDate=v.byDate||{};}catch{}
const save=()=>{try{sessionStorage.setItem(KEY,JSON.stringify({uid:window.ForecastAuth?.uid,byDate:S.byDate}));}catch{}};
const curDate=()=>window.ForecastTopdown?.date?.()||'';
const paint=()=>{const el=document.getElementById('fai-box');if(el)el.outerHTML=slot();};
const errMsg=e=>String(e?.message||e||'Gagal').replace(/^FirebaseError:\s*/,'').replace(/^(functions\/[a-z-]+|internal)\s*:?\s*/i,'')||'Gagal, coba lagi.';
function askStatus(){if(S.statusAsked)return;S.statusAsked=true;call({aksi:'status'}).then(r=>{S.status=r;paint();},()=>{S.statusAsked=false;});}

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
 return `<section class="fai open" id="fai-box">${head}<div class="fai-body">${ses?'':intro}${items||busy?`<div class="fai-chat">${items}${busy}</div>`:''}${err}${ask}<div class="fai-act">${cekBtn}${left===0?'<small>Jatah cek draf hari ini habis.</small>':''}</div></div></section>`;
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
 const t=e.target.closest?.('#fai-box [data-fai-toggle],#fai-box [data-fai-cek]');if(!t)return;
 e.preventDefault();e.stopPropagation();
 if(t.matches('[data-fai-toggle]')){S.open=!S.open;paint();return;}
 if(!S.busy)cek();
},true);
document.addEventListener('submit',e=>{const f=e.target.closest?.('#fai-box [data-fai-ask]');if(!f)return;e.preventDefault();const q=String(f.q.value||'').trim();if(q&&!S.busy)tanya(q);},true);
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&e.target.matches?.('#fai-box textarea')){e.preventDefault();e.target.form?.requestSubmit();}},true);
window.ForecastAI={slot};
