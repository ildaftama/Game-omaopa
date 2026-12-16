'use strict';
// Pemberitahuan urgent (owner 2026-12-10). Master memasang dari Pengaturan › Pemberitahuan urgent.
// Semua akun Forecast (selain pengirim) melihat pop-up saat web dibuka / di-refresh dan lagi tiap REPEAT_MIN menit,
// sampai menekan "Tandai sudah dibaca". Master melihat siapa saja yang sudah membaca.
window.ForecastUrgent=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const ms=t=>t?.toMillis?.()??(typeof t==='number'?t:0);
 const REPEAT_MIN=5,A=()=>window.ForecastUrgentAPI,me=()=>A()?.uid?.();
 const N=()=>window.ForecastNotice;
 const rich=t=>N()?.rich?N().rich(t):esc(t).replace(/\n/g,'<br>');
 const fmt=t=>t?new Date(ms(t)).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
 let items=[],stop=null,read=new Set(),snooze={},showing=null,reads={},readStops={},pres=[],msg='';
 const RK=()=>'forecast-urgent-read-'+me();
 try{read=new Set(JSON.parse(localStorage.getItem(RK())||'[]'));}catch{}
 const saveRead=()=>{try{localStorage.setItem(RK(),JSON.stringify([...read].slice(-100)));}catch{}};
 // Sasaran (owner 2026-12-16): pemberitahuan yang tautannya ke Web CS (cs, cs:cek, ...) khusus tim CS -- pop-up hanya muncul
 // di halaman CS (cs.html); yang lain hanya di web Forecast. Tidak perlu kolom baru, jadi rules Firestore tetap.
 const forCs=n=>/^cs(:|$)/.test(String(n.link||'')),onCs=()=>!!document.getElementById('cs-root');
 const pending=()=>items.filter(n=>n.by!==me()&&!read.has(n.id)&&forCs(n)===onCs()).sort((a,b)=>ms(b.at)-ms(a.at));

 // ---------- Suara alarm (owner 2026-12-15: "suara notifnya kenceng") ----------
 // Bunyi keras 3 kali saat pop-up muncul. Browser hanya mengizinkan suara setelah ada klik/ketik di halaman; bila belum,
 // bunyi diputar pada klik/ketik pertama berikutnya.
 let ac=null,pendingAlarm=false;
 function alarmNow(){
  ac=ac||new (window.AudioContext||window.webkitAudioContext)();if(ac.state==='suspended')ac.resume();if(ac.state!=='running')return false;
  const t0=ac.currentTime,k=ac.createDynamicsCompressor();k.threshold.value=-6;k.knee.value=4;k.ratio.value=3;k.connect(ac.destination);
  for(let r=0;r<3;r++)[[880,0],[1318.5,.18],[880,.36],[1318.5,.54]].forEach(([f,d])=>{const st=t0+r*1.0+d,o=ac.createOscillator(),o2=ac.createOscillator(),g=ac.createGain();
   o.type='square';o.frequency.value=f;o2.type='sawtooth';o2.frequency.value=f*1.005;g.gain.setValueAtTime(0,st);g.gain.linearRampToValueAtTime(.9,st+.01);g.gain.setValueAtTime(.9,st+.13);g.gain.exponentialRampToValueAtTime(.0001,st+.17);
   o.connect(g);o2.connect(g);g.connect(k);o.start(st);o2.start(st);o.stop(st+.18);o2.stop(st+.18);});
  return true;}
 function alarm(){try{if(alarmNow())return;}catch{}pendingAlarm=true;}
 for(const ev of ['pointerdown','keydown','touchstart'])window.addEventListener(ev,()=>{try{ac=ac||new (window.AudioContext||window.webkitAudioContext)();if(ac.state==='suspended')ac.resume().then(()=>{if(pendingAlarm){pendingAlarm=false;try{alarmNow();}catch{}}});else if(pendingAlarm){pendingAlarm=false;alarmNow();}}catch{}},{capture:true,passive:true});
 // ---------- Pop-up ----------
 function popup(force){
  if(showing||document.hidden)return;const list=pending().filter(n=>force||!(snooze[n.id]>Date.now()));const n=list[0];if(!n)return;
  showing=n.id;const m=document.createElement('div');m.className='ur-modal';const more=list.length>1?`<span class="ur-more">+${list.length-1} pemberitahuan urgent lain</span>`:'';
  m.innerHTML=`<div class="ur-card" role="alertdialog" aria-modal="true" aria-labelledby="ur-t" aria-describedby="ur-x"><div class="ur-head"><span class="ur-badge">⚠️ URGENT</span>${more}</div><h3 id="ur-t">${esc(n.title||'Pemberitahuan penting')}</h3><div id="ur-x" class="ur-text">${rich(n.text)}</div><p class="ur-meta">Dari ${esc(n.byName||'Master')} · ${esc(fmt(n.at))}</p><p class="ur-msg" role="status"></p><div class="ur-actions">${n.link?`<button type="button" class="button quiet" data-ur-go="${esc(n.link)}">Buka ${esc(N()?.linkLabel?.(n.link)||'tab')} →</button>`:''}<button type="button" class="button quiet" data-ur-later>Nanti</button><button type="button" class="button fp-primary" data-ur-read>Tandai sudah dibaca</button></div></div>`;
  document.body.appendChild(m);setTimeout(()=>m.querySelector('[data-ur-read]')?.focus(),0);alarm();
  const close=()=>{m.remove();showing=null;pendingAlarm=false;};
  m.addEventListener('click',async e=>{
   if(e.target.closest('[data-ur-later]')){snooze[n.id]=Date.now()+REPEAT_MIN*60e3;close();setTimeout(()=>popup(),300);return;}
   const go=e.target.closest('[data-ur-go]');if(go){snooze[n.id]=Date.now()+REPEAT_MIN*60e3;close();N()?.goTo?.(go.dataset.urGo);return;}
   const b=e.target.closest('[data-ur-read]');if(b){b.disabled=true;b.textContent='Menyimpan…';
    try{await A().markRead(n.id);read.add(n.id);saveRead();close();setTimeout(()=>popup(),300);}
    catch(err){b.disabled=false;b.textContent='Tandai sudah dibaca';m.querySelector('.ur-msg').textContent=err?.code==='permission-denied'?'Ditolak server. Aturan Firestore pemberitahuan urgent belum dipublikasikan.':'Belum tersimpan. Periksa koneksi lalu coba lagi.';}}
  });
  m.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();snooze[n.id]=Date.now()+REPEAT_MIN*60e3;close();}});
 }
 // Cek status baca dari server untuk pemberitahuan yang belum tercatat di perangkat ini (pindah HP/laptop).
 async function sync(){for(const n of items)if(!read.has(n.id)&&n.by!==me()&&forCs(n)===onCs()){if(await A().myRead(n.id)){read.add(n.id);saveRead();}}popup();}

 function start(){
  if(stop||!A()||!window.ForecastAuth?.role||!me())return;
  try{read=new Set(JSON.parse(localStorage.getItem(RK())||'[]'));}catch{}
  stop=A().listen(list=>{if(!list)return;items=list;sync();if(A().isMaster())watchReads();paintSettings();});
  window.ForecastChatAPI?.listenPresence?.(l=>{if(l){pres=l;paintSettings();}});
 }
 setInterval(()=>{start();if(!document.hidden)popup(true);},REPEAT_MIN*60e3);
 const boot=setInterval(()=>{start();if(stop)clearInterval(boot);},1500);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)popup();});

 // ---------- Pengaturan (khusus Master) ----------
 function watchReads(){for(const n of items)if(!readStops[n.id])readStops[n.id]=A().listenReads(n.id,l=>{if(l){reads[n.id]=l;paintSettings();}});}
 function receipt(n){
  const r=reads[n.id]||[],ids=new Set(r.map(x=>x.uid)),all=pres.filter(p=>p.uid!==n.by&&Date.now()-ms(p.at)<30*864e5&&(forCs(n)?p.role==='cs':p.role!=='cs')),wait=all.filter(p=>!ids.has(p.uid));
  return `<div class="ur-rc"><b>Dibaca ${r.length}${all.length?` dari ${all.length}`:''} akun</b>${r.length?`<p><span>Sudah:</span> ${r.sort((a,b)=>ms(a.at)-ms(b.at)).map(x=>`${esc(x.name)} <small>${esc(fmt(x.at))}</small>`).join(', ')}</p>`:''}${wait.length?`<p class="ur-wait"><span>Belum:</span> ${wait.map(p=>esc(p.name||'Akun')).join(', ')}</p>`:''}</div>`;
 }
 function settingsHtml(){
  if(!A()?.isMaster?.())return '<article class="workspace-card"><p class="fs-lock">🔒 Pemberitahuan urgent hanya bisa dipasang akun Master.</p></article>';
  start();const links=N()?.LINKS||[['','Tanpa tautan']];
  const list=items.slice().sort((a,b)=>ms(b.at)-ms(a.at)).map(n=>`<article class="ur-item"><header><b>${esc(n.title||'(tanpa judul)')}</b><span>${esc(fmt(n.at))} · aktif s.d. ${esc(fmt(n.expireAt))}</span></header><div class="ur-text">${rich(n.text)}</div>${receipt(n)}<div class="ur-actions"><button type="button" class="button quiet" data-ur-del="${esc(n.id)}">Hentikan & hapus</button></div></article>`).join('');
  return `<article class="workspace-card ur-form"><h3 class="fs-h3">Pasang pemberitahuan urgent</h3><p class="fs-use">Muncul sebagai pop-up di semua akun Forecast saat web dibuka, di-refresh, dan lagi tiap ${REPEAT_MIN} menit, sampai akun itu menekan <b>Tandai sudah dibaca</b>.</p>
  <label>Judul<input id="ur-title" maxlength="80" placeholder="mis. Chiffon sering habis: tambah kiriman"></label>
  <label>Pesan<textarea id="ur-text" maxlength="1500" rows="5" placeholder="Tulis isi pemberitahuan. Alamat web (https://…) otomatis bisa diklik."></textarea></label>
  <div class="ur-row"><label>Tautan ke tab<select id="ur-link">${links.map(([k,v])=>`<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select></label><label>Aktif selama<select id="ur-days">${[[1,'1 hari'],[3,'3 hari'],[7,'7 hari'],[14,'14 hari'],[30,'30 hari']].map(([d,t])=>`<option value="${d}"${d===7?' selected':''}>${t}</option>`).join('')}</select></label></div><p class="ur-hint" style="margin:4px 0 0;font-size:12px;color:#6b7a88">Tautan ke <b>Web CS</b> = pop-up hanya muncul untuk tim CS di halaman CS. Tautan lain = semua akun web Forecast.</p>
  <label class="fs-check"><input type="checkbox" id="ur-bell" checked><span>Kirim juga ke lonceng 🔔 & chat tim</span></label>
  <div class="ur-actions"><span class="ur-msg" role="status">${esc(msg)}</span><button type="button" class="button fp-primary" data-ur-post>Pasang pemberitahuan</button></div></article>
  <h3 class="fs-gh">Pemberitahuan aktif</h3>${list||'<article class="workspace-card"><p class="fs-use">Belum ada pemberitahuan urgent yang aktif.</p></article>'}`;
 }
 function paintSettings(){const el=document.getElementById('ur-settings');if(!el)return;const f=document.activeElement;if(f&&el.contains(f)&&['INPUT','TEXTAREA','SELECT'].includes(f.tagName))return;el.innerHTML=settingsHtml();}
 document.addEventListener('keydown',e=>{if(e.target.id==='ur-title'&&e.key==='Enter')e.preventDefault();},true);
 document.addEventListener('click',async e=>{
  const p=e.target.closest('[data-ur-post]');
  if(p){e.preventDefault();const t=document.getElementById('ur-title'),x=document.getElementById('ur-text'),l=document.getElementById('ur-link'),d=document.getElementById('ur-days'),bell=document.getElementById('ur-bell');
   const n={title:t.value,text:x.value,link:l.value,days:+d.value};const out=document.querySelector('#ur-settings .ur-msg');
   if(!n.text.trim()){out.textContent='Pesan belum diisi.';x.focus();return;}
   p.disabled=true;p.textContent='Memasang…';
   try{await A().post(n);if(bell.checked)await window.ForecastNoticeAPI?.send?.({title:('⚠️ '+(n.title||'Pemberitahuan urgent')).slice(0,80),text:n.text.slice(0,1000),link:n.link,chat:true,notif:true}).catch(()=>{});msg='Pemberitahuan terpasang.';t.value='';x.value='';}
   catch(err){msg=err?.code==='permission-denied'?'Ditolak server. Aturan Firestore pemberitahuan urgent belum dipublikasikan.':'Belum terpasang. Periksa koneksi lalu coba lagi.';}
   p.disabled=false;document.activeElement?.blur?.();paintSettings();setTimeout(()=>{msg='';},6000);return;}
  const del=e.target.closest('[data-ur-del]');
  if(del){e.preventDefault();if(!confirm('Hentikan pemberitahuan ini? Pop-up tidak muncul lagi di semua akun.'))return;try{await A().remove(del.dataset.urDel);}catch{alert('Belum terhapus. Coba lagi.');}}
 });
 return {settingsHtml:()=>`<div id="ur-settings">${settingsHtml()}</div>`,popup:()=>popup(true),get items(){return items;}};
})();
