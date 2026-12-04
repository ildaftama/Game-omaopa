// Pembaruan otomatis /tim & /hrd (1 Des 2026): halaman yang lama terbuka di HP (Safari/PWA) bisa tertinggal versi.
// Cek versi file (?v=) di HTML terbaru; bila berubah, muat ulang saat aman (tidak ada dialog, kamera, atau ketikan),
// atau tampilkan pita "Versi baru tersedia" bila pengguna sedang sibuk.
(function(){
  'use strict';
  var JEDA=3*60e3, sedang=false, pita=null;
  function penanda(teks){ var m, out={}, re=/(?:src|href)="([^"?]+)\?v=([^"&]+)"/g; while((m=re.exec(teks))) out[m[1]]=m[2]; return out; }
  var awal=penanda(document.documentElement.outerHTML);
  function sibuk(){
    var e=document.activeElement;
    return !!document.querySelector('.hris-backdrop, .hc-modal, .telat-pop, video') || !!(e && /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && e.type!=='search');
  }
  // cegah putaran muat ulang (owner 4 Des 2026): bila sudah dimuat ulang untuk versi ini tapi HP masih memberi versi lama dari cache,
  // muat sekali lagi dengan alamat unik (lewati cache); sesudah itu cukup tampilkan pita.
  function muatUlang(baru){
    var sig=JSON.stringify(baru||{}), sudah=null; try{ sudah=JSON.parse(sessionStorage.getItem('versiTujuan')||'null'); }catch(e){}
    if(sudah && sudah.sig===sig && sudah.n>=2){ tampilPita(); return; }
    try{ sessionStorage.setItem('versiTujuan', JSON.stringify({ sig:sig, n:(sudah&&sudah.sig===sig?sudah.n:0)+1 })); sessionStorage.setItem('versiScroll', String(window.scrollY)); }catch(e){}
    if(sudah && sudah.sig===sig) location.replace(location.pathname+'?r='+Date.now()+location.hash); else location.reload();
  }
  function tampilPita(){
    if(pita) return; pita=document.createElement('div'); pita.className='versi-pita'; pita.setAttribute('role','status');
    pita.innerHTML='<span>Versi baru tersedia.</span><button type="button">Muat ulang</button>';
    pita.style.cssText='position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:6000;display:flex;gap:10px;align-items:center;padding:8px 10px 8px 14px;border-radius:999px;background:#172b42;color:#fff;font-family:inherit;font-size:13px;font-weight:600;line-height:1.2;box-shadow:0 10px 30px rgba(0,0,0,.25)';
    var b=pita.querySelector('button'); b.style.cssText='border:0;border-radius:999px;padding:6px 12px;background:#fff;color:#172b42;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer';
    b.onclick=function(){ try{ sessionStorage.removeItem('versiTujuan'); }catch(e){} location.replace(location.pathname+'?r='+Date.now()+location.hash); }; document.body.appendChild(pita);
  }
  async function cek(){
    if(sedang || !navigator.onLine) return; sedang=true;
    try{
      var r=await fetch(location.pathname+'?cekversi='+Date.now(), { cache:'no-store', credentials:'same-origin' }); if(!r.ok) return;
      var baru=penanda(await r.text()), beda=Object.keys(baru).some(function(k){ return awal[k] && awal[k]!==baru[k]; });
      if(!beda) return;
      if(document.hidden || !sibuk()) muatUlang(baru); else tampilPita();
    }catch(e){} finally{ sedang=false; }
  }
  try{ if(/[?&]r=\d+/.test(location.search)) history.replaceState(null,'',location.pathname+location.hash); }catch(e){}
  try{ var y=sessionStorage.getItem('versiScroll'); if(y){ sessionStorage.removeItem('versiScroll'); setTimeout(function(){ window.scrollTo(0,+y||0); },900); } }catch(e){}
  setInterval(cek, JEDA);
  document.addEventListener('visibilitychange',function(){ if(!document.hidden) cek(); });   // HP kembali membuka tab → langsung cek
  window.addEventListener('focus',cek);
  setTimeout(cek, 15000);
})();
