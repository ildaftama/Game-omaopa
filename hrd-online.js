// Status akun di /hrd, khusus Master & GM (owner 30 Des 2026), meniru panel di /marketing (marketing-online.js).
// Data dititipkan lewat chatAmbil dan diteruskan hrd-chat.js sebagai event 'hrd-status', jadi tidak ada permintaan tambahan ke server.
(function(){
  'use strict';
  var ONLINE=100e3, data=null, open=false, wrap=null;
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function kini(){ return Date.now()+(data?data.geser:0); }   // jam server
  function lama(t){ var m=Math.max(0,Math.floor((kini()-t)/60e3)); return m<1?'kurang dari 1 menit':m<60?m+' menit':m<1440?Math.floor(m/60)+' jam':Math.floor(m/1440)+' hari'; }
  function hari(t){ return new Intl.DateTimeFormat('en-CA',{ timeZone:'Asia/Jakarta' }).format(new Date(t)); }
  function jam(t){ var d=new Date(t), j=d.toLocaleTimeString('id-ID',{ timeZone:'Asia/Jakarta', hour:'2-digit', minute:'2-digit' }).replace(':','.');
    return hari(t)===hari(kini())?j:d.toLocaleDateString('id-ID',{ timeZone:'Asia/Jakarta', day:'numeric', month:'short' })+' '+j; }
  // hasil: [kode, judul, keterangan, waktu acuan]
  function status(p){
    var umur=kini()-p.at, off=['off','Offline','Terakhir online '+jam(p.at)+', '+lama(p.at)+' lalu',p.at];
    if(!p.online||umur>=ONLINE) return off;   // sama dengan hitungan online di hrd-chat.js
    if(p.st==='h') return ['away','Tidak dilihat','Membuka tab atau aplikasi lain sejak '+jam(p.sejak),p.sejak];
    if(p.st==='i') return ['idle','Idle','Tidak ada aktivitas sejak '+jam(p.sejak)+', sudah '+lama(p.sejak),p.sejak];
    if(!p.st) return ['on','Online','Rincian muncul setelah halamannya dimuat ulang',p.at];
    return ['on','Aktif','Aktivitas terakhir '+(kini()-p.sejak<90e3?'baru saja':lama(p.sejak)+' lalu'),p.sejak];
  }
  function baris(x){ var p=x.p, s=x.s, tab=p.tab&&data.tabLabel(p.tab);
    return '<li class="'+s[0]+'"><i class="ho-av">'+esc(String(p.name||'?').trim().charAt(0).toUpperCase())+'</i><div><b>'+esc(p.name||'Akun')+'</b><small>'+esc(p.peran)+'</small></div><em>'+s[1]+'</em>'
      +'<p>'+esc(s[2])+(tab?'<br>'+(s[0]==='off'||s[0]==='away'?'Terakhir membuka ':'Membuka ')+esc(tab):'')+(p.login?'<br>Login terakhir '+jam(p.login):'')+'</p></li>'; }
  function gambar(){
    if(!data||!data.boleh){ if(wrap) wrap.remove(); wrap=null; open=false; return; }
    if(!wrap||!wrap.isConnected){
      var kanan=document.querySelector('#hrdTopbar .hris-header-right'); if(!kanan) return;
      wrap=document.createElement('div'); wrap.className='ho'; wrap.innerHTML='<button type="button" class="ho-btn" aria-haspopup="dialog"></button>'; kanan.insertBefore(wrap,kanan.firstChild);
    }
    var U={ on:0, idle:1, away:2, off:3 }, semua=data.orang.filter(function(p){ return p.uid!==data.saya&&p.at; }).map(function(p){ return { p:p, s:status(p) }; }).sort(function(a,b){ return U[a.s[0]]-U[b.s[0]]||b.s[3]-a.s[3]; }),
        on=semua.filter(function(x){ return x.s[0]!=='off'; }), off=semua.filter(function(x){ return x.s[0]==='off'; }), n=function(k){ return on.filter(function(x){ return x.s[0]===k; }).length; };
    var btn=wrap.querySelector('.ho-btn'); btn.setAttribute('aria-expanded',String(open));
    var h='<i class="'+(n('on')?'on':n('idle')?'idle':'')+'"></i>'+on.length+'<span> online</span>'; if(btn.innerHTML!==h) btn.innerHTML=h;
    var pn=wrap.querySelector('.ho-panel'); if(!open){ if(pn) pn.remove(); return; }
    if(!pn){ pn=document.createElement('div'); pn.className='ho-panel'; pn.setAttribute('role','dialog'); pn.setAttribute('aria-label','Status akun HRD'); wrap.appendChild(pn); }
    var y=pn.scrollTop;
    pn.innerHTML='<h3>Sedang online</h3>'+(on.length?'<ul>'+on.map(baris).join('')+'</ul>':'<p class="ho-nol">Tidak ada akun lain yang online.</p>')
      +(off.length?'<h3>Offline</h3><ul>'+off.map(baris).join('')+'</ul>':'')
      +'<p class="ho-kaki">Idle berarti halaman terbuka tanpa aktivitas 5 menit atau lebih. Hanya Master dan GM yang melihat panel ini.</p>';
    pn.scrollTop=y;
  }
  window.addEventListener('hrd-status',function(e){ data=e.detail; gambar(); });
  document.addEventListener('click',function(e){
    if(e.target.closest('.ho-btn')){ open=!open; gambar(); }
    else if(open && wrap && !wrap.contains(e.target)){ open=false; gambar(); }
  });
  document.addEventListener('keydown',function(e){ if(e.key==='Escape'&&open){ open=false; gambar(); if(wrap) wrap.querySelector('.ho-btn').focus(); } });
  setInterval(function(){ if(!document.hidden&&data) gambar(); },30e3);
})();
