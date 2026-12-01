// ============================================================
//  Bilah progres HRIS (HRD & /tim) — gaya sama dengan layar muat web Forecast:
//  persen besar, bilah berkilau, langkah dengan putaran → centang.
//  HrisLoader.bar(judul, langkah)            → progres nyata (set(persen, teks), langkah(i), selesai(), gagal())
//  HrisLoader.tunggu(wadah, {judul, langkah, perkiraan}) → untuk satu panggilan server: maju perlahan sampai data datang
// ============================================================
(function(){
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function bar(judul, langkah){
    langkah=langkah||[];
    var el=document.createElement('div'); el.className='card ld-card';
    el.innerHTML='<div class="ld-head"><b>'+esc(judul)+'</b><strong>0%</strong></div><div class="ld-bar" role="progressbar" aria-label="'+esc(judul)+'" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>'
      +'<div class="ld-meta"><span></span><span>Mohon tunggu</span></div>'+(langkah.length?'<ul class="ld-steps">'+langkah.map(function(t){ return '<li><i></i>'+esc(t)+'</li>'; }).join('')+'</ul>':'');
    var b=el.querySelector('.ld-bar'), fill=b.querySelector('i'), pct=el.querySelector('.ld-head strong'), meta=el.querySelector('.ld-meta span'), ujung=el.querySelector('.ld-meta span:last-child'), li=el.querySelectorAll('.ld-steps li');
    var api={ el:el,
      set:function(v, teks){ v=Math.max(0,Math.min(100,Math.round(v))); fill.style.transform='scaleX('+(v/100)+')'; pct.textContent=v+'%'; b.setAttribute('aria-valuenow',v); if(teks!=null) meta.textContent=teks; },
      langkah:function(n){ li.forEach(function(x,i){ x.className=i<n?'done':i===n?'on':''; }); if(n<li.length && li[n]) meta.textContent=li[n].textContent; },
      selesai:function(teks){ api.langkah(li.length); api.set(100, teks||'Selesai'); el.classList.add('ok'); ujung.textContent='Selesai'; },
      gagal:function(teks){ el.classList.add('bad'); meta.textContent=teks||'Gagal memuat'; ujung.textContent='Gagal'; } };
    return api;
  }
  function tunggu(wadah, o){
    o=o||{}; var b=bar(o.judul||'Memuat data', o.langkah||[]), n=(o.langkah||[]).length;
    b.el.classList.add('ld-solo'); wadah.innerHTML=''; wadah.appendChild(b.el);
    var t0=Date.now(), est=o.perkiraan||3500, akhir=-1;
    b.set(3); if(n) b.langkah(0); else b.set(3,'Menghubungkan ke server');
    var tm=setInterval(function(){ if(!b.el.isConnected){ clearInterval(tm); return; }
      var v=3+89*(1-Math.exp(-(Date.now()-t0)/est)); b.set(v);
      if(n){ var i=Math.min(n-1, Math.floor((v-3)/89*n*1.15)); if(i!==akhir){ akhir=i; b.langkah(i); } } },160);
    return { el:b.el, set:b.set,
      selesai:function(){ clearInterval(tm); if(!b.el.isConnected) return Promise.resolve(); b.selesai(); return new Promise(function(r){ setTimeout(r,240); }); },
      gagal:function(t){ clearInterval(tm); b.gagal(t); } };
  }
  window.HrisLoader={ bar:bar, tunggu:tunggu };
})();

// ============================================================
//  Grafik tren kehadiran harian (batang bertumpuk): tepat waktu · terlambat · alpha.
//  Warna status (hijau/kuning/merah) + legenda + tooltip per hari; celah 2px antar segmen, ujung atas membulat 4px.
//  HrisChart.harian(wadah, [{tgl,hadir,telat,alpha,cuti,belumWeb,kec}], { tinggi, onPilih(tgl) })
// ============================================================
(function(){
  var HARI=['Min','Sen','Sel','Rab','Kam','Jum','Sab'], BLN=['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
  var SERI=[['hadir','Tepat waktu','tc-ok'],['telat','Terlambat','tc-warn'],['alpha','Alpha','tc-bad']];
  function bulat(n){ if(n<=4) return 4; var p=Math.pow(10,Math.floor(Math.log10(n))), k=n/p; return (k<=1?1:k<=2?2:k<=5?5:10)*p; }
  function harian(wadah, data, o){
    o=o||{}; data=data||[];
    var maks=bulat(Math.max.apply(null,[1].concat(data.map(function(d){ return (d.hadir||0)+(d.telat||0)+(d.alpha||0); })))), tinggi=o.tinggi||140, langkahLbl=data.length>21?3:data.length>14?2:1;
    var html='<div class="tc"><div class="tc-legend">'+SERI.map(function(s){ return '<span><i class="'+s[2]+'"></i>'+s[1]+'</span>'; }).join('')+'</div>'
      +'<div class="tc-plot" style="height:'+tinggi+'px"><div class="tc-grid"><span data-v="'+maks+'"></span><span data-v="'+(maks/2)+'"></span><span data-v="0"></span></div><div class="tc-cols">'
      +data.map(function(d,i){ var tot=(d.hadir||0)+(d.telat||0)+(d.alpha||0), dt=new Date(d.tgl+'T12:00:00'), seg=[];
        SERI.forEach(function(s){ var v=d[s[0]]||0; if(v) seg.push('<i class="'+s[2]+'" style="height:'+(v/maks*100)+'%"></i>'); });
        return '<button type="button" class="tc-col'+(d.tgl===o.aktif?' on':'')+'" data-i="'+i+'" aria-label="'+HARI[dt.getDay()]+' '+dt.getDate()+' '+BLN[dt.getMonth()]+': '+(d.hadir||0)+' tepat waktu, '+(d.telat||0)+' terlambat, '+(d.alpha||0)+' alpha"><span class="tc-stack">'+seg.reverse().join('')+'</span>'
          +'<span class="tc-x">'+(i%langkahLbl===0||i===data.length-1?dt.getDate():'')+'</span></button>'; }).join('')+'</div><div class="tc-tip" hidden></div></div></div>';
    wadah.innerHTML=html;
    var plot=wadah.querySelector('.tc-plot'), tip=wadah.querySelector('.tc-tip');
    function tunjuk(b){ var d=data[+b.getAttribute('data-i')], dt=new Date(d.tgl+'T12:00:00');
      tip.innerHTML='<b>'+HARI[dt.getDay()]+', '+dt.getDate()+' '+BLN[dt.getMonth()]+'</b>'+SERI.map(function(s){ return '<div><i class="'+s[2]+'"></i>'+s[1]+'<em>'+(d[s[0]]||0)+'</em></div>'; }).join('')
        +((d.cuti||0)?'<div class="tc-sub">Cuti / izin / sakit<em>'+d.cuti+'</em></div>':'')+((d.belumWeb||0)?'<div class="tc-sub">Belum absen web (tidak dinilai)<em>'+d.belumWeb+'</em></div>':'')+((d.kec||0)?'<div class="tc-sub">Dikecualikan HRD<em>'+d.kec+'</em></div>':'');
      tip.hidden=false; var pr=plot.getBoundingClientRect(), br=b.getBoundingClientRect(), x=br.left-pr.left+br.width/2, w=tip.offsetWidth;
      tip.style.left=Math.max(0,Math.min(pr.width-w, x-w/2))+'px'; }
    wadah.querySelectorAll('.tc-col').forEach(function(b){ b.onmouseenter=function(){ tunjuk(b); }; b.onfocus=function(){ tunjuk(b); };
      b.onclick=function(){ if(o.onPilih) o.onPilih(data[+b.getAttribute('data-i')].tgl); }; });
    plot.onmouseleave=function(){ tip.hidden=true; };
    wadah.querySelector('.tc-cols').addEventListener('focusout',function(){ tip.hidden=true; });
  }
  window.HrisChart={ harian:harian };
})();
