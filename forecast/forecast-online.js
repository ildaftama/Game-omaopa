'use strict';
// Siapa yang online (owner 2026-12-16). Semua akun Forecast & CS mengirim aktivitasnya (halaman, tab, aktif/idle) ke
// forecastPresence/{uid}.act -- hanya saat berubah, maks 1x per 20 detik. Master melihat ringkasannya di pojok kanan atas
// (web Forecast & halaman CS); klik untuk rincian per akun. Data online memakai event 'fc-presence' dari forecast-chat.js
// (tidak ada listener Firestore tambahan).
(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const ms=t=>t?.toMillis?.()??(typeof t==='number'?t:0);
 const IDLE_MS=5*60e3,MIN_GAP=20e3;
 const TAB={dashboard:'Dashboard',wastelost:'Waste & Lost Sales',stock:'Stok & Transfer',recap:'Rekap Harian',forecast:'Forecast',calendar:'Kalender Event',guide:'Update Metode',office:'Kantor Agen AI',perf:'Performa Forecaster',notes:'Catatan',settings:'Pengaturan'};
 const CSV={kasir:'Input pesanan',list:'Daftar pesanan',cek:'Cocokkan sheet',produk:'Atur produk'};
 const ROLE={master:'Master',factory:'Factory Manager',spv:'SPV Logistik',forecaster:'Forecaster',analyst:'Data Analis',esbadmin:'Admin ESB',guest:'Tamu',accounting:'Accounting',cs:'Admin CS',marketing:'Marketing'};
 const onCs=()=>!!document.getElementById('cs-root');

 // ---------- Pelacak aktivitas (semua akun) ----------
 let lastInput=Date.now(),sentSig='',sentAt=0,timer=null;
 const mark=()=>{const was=Date.now()-lastInput>=IDLE_MS;lastInput=Date.now();if(was)queue();};
 for(const ev of ['pointerdown','keydown','wheel','touchstart'])window.addEventListener(ev,mark,{passive:true,capture:true});
 let mmT=0;window.addEventListener('mousemove',()=>{const n=Date.now();if(n-mmT>15e3){mmT=n;mark();}},{passive:true});
 function current(){
  const pg=onCs()?'cs':'forecast';
  let tab=pg==='cs'?(window.ForecastCsView?.()||''):(window.ForecastFocus?.()||document.querySelector('[data-focus].active')?.dataset.focus||'');
  if(pg==='forecast'&&document.querySelector('#fai-modal:not([hidden])'))tab+=':ai';
  return {pg,tab:String(tab).slice(0,24),idle:Date.now()-lastInput>=IDLE_MS,hid:document.hidden,t:lastInput};
 }
 const sig=a=>[a.pg,a.tab,a.idle,a.hid].join('|');
 function send(){timer=null;const a=current(),s=sig(a);if(s===sentSig)return;const wait=MIN_GAP-(Date.now()-sentAt);if(wait>0){timer=setTimeout(send,wait);return;}
  if(!window.ForecastPresenceAct)return;sentSig=s;sentAt=Date.now();window.ForecastPresenceAct(a);}
 function queue(){if(!timer)timer=setTimeout(send,1500);}
 document.addEventListener('click',()=>setTimeout(queue,300),true);
 document.addEventListener('visibilitychange',queue);
 window.addEventListener('hashchange',queue);
 setInterval(queue,30e3);   // menangkap perpindahan ke idle

 // ---------- Panel Master ----------
 const isMaster=()=>{const r=window.ForecastAuth?.role;if(!r)return false;if(window.ForecastAuth.source==='cs')return !!r.master;try{return !!window.ForecastRolePolicy?.accountAdmin?.(r);}catch{return false;}};
 let pres=[],open=false,el=null;
 window.addEventListener('fc-presence',e=>{pres=e.detail||[];paint();});
 const ago=t=>{const m=Math.round((Date.now()-t)/60e3);return m<1?'baru saja':m<60?m+' mnt':Math.round(m/60)+' jam';};
 function state(p){const a=p.act||{};if(a.hid)return ['away','Tab web tidak sedang dibuka'];if(a.idle||(a.t&&Date.now()-a.t>=IDLE_MS))return ['idle',`Idle · tidak ada aktivitas ${ago(a.t||ms(p.at))}`];return ['on','Aktif'];}
 function where(p){const a=p.act||{};if(!a.pg)return 'Belum ada data aktivitas (web lama, perlu muat ulang)';
  if(a.pg==='cs')return `Web CS › ${CSV[a.tab]||a.tab||'—'}`;
  const [t,x]=String(a.tab||'').split(':');return `Forecast › ${TAB[t]||t||'—'}${x==='ai'?' · membuka Tanya AI':''}`;}
 function mount(){if(el)return;el=document.createElement('div');el.id='fo-online';el.className='fo-online';const hr=document.querySelector('.topbar .header-right');if(hr)hr.prepend(el);else{el.classList.add('fo-fixed');document.body.appendChild(el);}
  el.addEventListener('click',e=>{if(e.target.closest('[data-fo-toggle]')){open=!open;paint();}});
  document.addEventListener('click',e=>{if(open&&el&&!e.composedPath().includes(el)){open=false;paint();}});
  setInterval(()=>{if(open)paint();},30e3);}
 function paint(){
  if(!isMaster()){if(el){el.remove();el=null;}return;}mount();
  const me=window.ForecastAuth?.uid,list=pres.filter(p=>p.online&&p.uid!==me).map(p=>({p,st:state(p)})).sort((a,b)=>({on:0,idle:1,away:2}[a.st[0]]-{on:0,idle:1,away:2}[b.st[0]])||String(a.p.name).localeCompare(String(b.p.name)));
  const n={on:0,idle:0,away:0};list.forEach(x=>n[x.st[0]]++);
  const dots=list.slice(0,5).map(x=>`<i class="fo-av ${x.st[0]}" title="${esc(x.p.name)}">${esc(String(x.p.name||'?').trim().charAt(0).toUpperCase())}</i>`).join('');
  const pill=`<button type="button" class="fo-pill" data-fo-toggle aria-expanded="${open}"><span class="fo-dot"></span><b>${list.length}</b> online${dots?`<span class="fo-avs">${dots}</span>`:''}</button>`;
  const rows=list.map(({p,st})=>`<li class="${st[0]}"><i class="fo-av ${st[0]}">${esc(String(p.name||'?').trim().charAt(0).toUpperCase())}</i><div><b>${esc(p.name||'Akun')}</b><small>${esc(ROLE[p.role]||p.role||'')}</small><span class="fo-where">${esc(where(p))}</span></div><em class="fo-st ${st[0]}">${esc(st[1])}</em></li>`).join('');
  el.innerHTML=pill+(open?`<div class="fo-panel" role="dialog" aria-label="Akun online"><div class="fo-head"><b>Sedang online</b><small>${n.on} aktif · ${n.idle} idle · ${n.away} tab tidak dibuka</small></div>${list.length?`<ul>${rows}</ul>`:'<p class="fo-empty">Tidak ada akun lain yang online.</p>'}<p class="fo-foot">Idle = tidak ada klik/ketik ≥5 menit. Diperbarui otomatis.</p></div>`:'');
 }
 const boot=setInterval(()=>{if(window.ForecastAuth?.uid){if(!pres.length&&window.__fcPresence)pres=window.__fcPresence;queue();paint();}if(window.ForecastPresenceAct&&window.ForecastAuth?.uid)clearInterval(boot);},2000);
})();
