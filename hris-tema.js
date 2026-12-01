// Tema warna web /hrd & /tim + warna slip gaji (owner 1 Des 2026).
// Dimuat di <head> (sinkron) supaya warna tema langsung terpasang dari cache tanpa "kedip";
// setelah login, HrisTema.sinkron(O) membaca settings/tampilan dan memperbarui cache.
(function(){
  'use strict';
  var TEMA={
    navy:   { nama:'Navy Klasik (bawaan)',     navy:'#172b42', accent:'#244c78', accent2:'#2f5d92', soft:'#edf2f8' },
    cokelat:{ nama:'Cokelat Oma Opa',   navy:'#3d2414', accent:'#6e4224', accent2:'#8a5a33', soft:'#f6eee6' },
    hijau:  { nama:'Hijau Daun',      navy:'#10362c', accent:'#1d6650', accent2:'#278063', soft:'#e7f3ee' },
    teal:   { nama:'Teal Laut',navy:'#113c46', accent:'#1b6170', accent2:'#237c8b', soft:'#e5f2f4' },
    pink:   { nama:'Pink Mawar',        navy:'#5a1f3d', accent:'#a8346a', accent2:'#b8457a', soft:'#fbe9f1' },
    fuchsia:{ nama:'Pink Fuchsia',      navy:'#4b1340', accent:'#9c2a86', accent2:'#b5409e', soft:'#f8e8f5' },
    marun:  { nama:'Marun Anggur',             navy:'#43141e', accent:'#7a2434', accent2:'#963243', soft:'#f6e9ec' },
    ungu:   { nama:'Ungu Senja',          navy:'#2a1d4a', accent:'#4a3880', accent2:'#5f4d9e', soft:'#eeebf7' },
    grafit: { nama:'Grafit Modern',            navy:'#1d2127', accent:'#39414d', accent2:'#525c6b', soft:'#eef0f3' }
  };
  var SLIP_BAWAAN={ kop:'#172b42', aksen:'#f0b35a', plus:'#172b42', min:'#9b2c2c', net:'#172b42', draft:'#d9861a', logo:96 };
  var SLIP_PADUAN={
    navy:   { nama:'Navy & emas (bawaan)', kop:'#172b42', aksen:'#f0b35a', plus:'#172b42', min:'#9b2c2c', net:'#172b42', draft:'#d9861a' },
    cokelat:{ nama:'Cokelat Oma Opa',      kop:'#4a2a14', aksen:'#f2c14e', plus:'#4a2a14', min:'#a1381f', net:'#6e4224', draft:'#c97a12' },
    hijau:  { nama:'Hijau & emas',         kop:'#10362c', aksen:'#e8c15a', plus:'#1d6650', min:'#a3342b', net:'#10362c', draft:'#c98a12' },
    marun:  { nama:'Marun & krem',         kop:'#5a1624', aksen:'#f3d39a', plus:'#5a1624', min:'#3b3f47', net:'#5a1624', draft:'#b8741a' },
    hitam:  { nama:'Hitam elegan',         kop:'#16181d', aksen:'#d4af37', plus:'#16181d', min:'#8e2a2a', net:'#16181d', draft:'#b07a16' }
  };
  var HEX=/^#[0-9a-f]{6}$/i;
  function campur(a, b, t){ var x=parseInt(a.slice(1),16), y=parseInt(b.slice(1),16); var r=Math.round(((x>>16)&255)*(1-t)+((y>>16)&255)*t), g=Math.round(((x>>8)&255)*(1-t)+((y>>8)&255)*t), bl=Math.round((x&255)*(1-t)+(y&255)*t); return '#'+((1<<24)+(r<<16)+(g<<8)+bl).toString(16).slice(1); }
  function terapkan(id){
    var t=TEMA[id]||TEMA.navy, s=document.documentElement.style;
    s.setProperty('--navy',t.navy); s.setProperty('--accent',t.accent); s.setProperty('--accent-2',t.accent2); s.setProperty('--accent-soft',t.soft);
    s.setProperty('--info',t.accent2); s.setProperty('--info-soft',campur(t.soft,'#ffffff',.2));
    var m=document.querySelector('meta[name=theme-color]'); if(m) m.setAttribute('content',t.navy);
    HrisTema.aktif=TEMA[id]?id:'navy';
  }
  function rapikanSlip(w){ var o={}; Object.keys(SLIP_BAWAAN).forEach(function(k){ var v=(w||{})[k]; o[k]=k==='logo'?(Number(v)>=60&&Number(v)<=140?Math.round(Number(v)):SLIP_BAWAAN.logo):(HEX.test(v||'')?v:SLIP_BAWAAN[k]); }); return o; }
  function pasangSlip(w){ HrisTema.slip=rapikanSlip(w); if(window.SlipGaji) window.SlipGaji.warna=HrisTema.slip; }
  // dari cache (sebelum halaman tampil)
  var c=null; try{ c=JSON.parse(localStorage.getItem('hrisTampilan')||'null'); }catch(e){ c=null; }
  window.HrisTema={ TEMA:TEMA, SLIP_BAWAAN:SLIP_BAWAAN, SLIP_PADUAN:SLIP_PADUAN, terapkan:terapkan, rapikanSlip:rapikanSlip, aktif:'navy', slip:rapikanSlip(null),
    pasangSlip:pasangSlip,
    // baca pengaturan terbaru (setelah login) lalu simpan ke cache
    sinkron:async function(O){ if(!O||!O.muatTampilan) return; try{ var x=await O.muatTampilan(); if(!x) return; terapkan(x.tema||'navy'); pasangSlip(x.slip);
      try{ localStorage.setItem('hrisTampilan', JSON.stringify({ tema:x.tema||'navy', slip:x.slip||null })); }catch(e){} }catch(e){} } };
  if(c){ terapkan(c.tema||'navy'); pasangSlip(c.slip); }
})();
