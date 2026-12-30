// Chat HRD — untuk semua akun yang bisa membuka halaman HRD (meniru chat web forecast).
// Pesan lewat fungsi server (chatAmbil/chatKirim/chatEdit/chatHapus); aturan Firestore tidak diubah.
// Fitur: siapa yang online, tanda dibaca + jam baca, tarik pesan 2 menit, edit 10 menit, bunyi "ting",
// Master/GM: hapus pesan siapa pun, kirim pesan sebagai System (bisa ikut lonceng notifikasi + tautan ke tab).
(function(){
  'use strict';
  var UNSEND=120e3, EDIT=600e3, ONLINE=100e3, AKTIF=30*864e5;
  var C=null, msgs=[], orang=[], saya='', bolehSys=false, rev=-1, open=false, bellOpen=false, el=null, bell=null, timer=null, tick=null,
      unread=0, pertama=true, editing=null, busy=false, rcptOpen=null, peopleOpen=false, bacaKirim=0, notifKirim=0, gagal=0, audio=null, drafSys=null;

  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function rich(t){ return esc(t).replace(/(https?:\/\/[^\s<]+)/g,'<a href="$1" target="_blank" rel="noopener">$1</a>'); }
  var fmtD=function(d){ return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(d); };
  function hhmm(t){ return new Date(t).toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit'}); }
  function jamBaca(t){ var d=new Date(t); return fmtD(d)===fmtD(new Date())?hhmm(t):d.toLocaleDateString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'short'})+' '+hhmm(t); }
  function hariLabel(t){ var d=fmtD(new Date(t)); return d===fmtD(new Date())?'Hari ini':d===fmtD(new Date(Date.now()-864e5))?'Kemarin':new Date(t).toLocaleDateString('id-ID',{timeZone:'Asia/Jakarta',weekday:'long',day:'numeric',month:'long'}); }
  function lalu(t){ var m=Math.round((Date.now()-t)/60e3); return m<1?'baru saja':m<60?m+' menit lalu':m<1440?Math.round(m/60)+' jam lalu':Math.round(m/1440)+' hari lalu'; }
  function mmss(v){ var t=Math.max(0,Math.ceil(v/1000)); return Math.floor(t/60)+':'+String(t%60).padStart(2,'0'); }
  function online(p){ return p.online && Date.now()-p.at<ONLINE; }
  function aku(){ return orang.find(function(p){ return p.uid===saya; })||{}; }
  function puncak(){ return bolehSys; }   // Master / GM
  function lastAt(){ return msgs.length?msgs[msgs.length-1].at:0; }

  // ---- bunyi "ting" (browser baru mengizinkan suara setelah ada klik) ----
  function ting(){ try{ audio=audio||new (window.AudioContext||window.webkitAudioContext)(); if(audio.state==='suspended') audio.resume(); var t0=audio.currentTime;
    [[1318.5,0],[1760,.11]].forEach(function(x){ var o=audio.createOscillator(), g=audio.createGain(); o.type='sine'; o.frequency.value=x[0]; g.gain.setValueAtTime(0,t0+x[1]); g.gain.linearRampToValueAtTime(.16,t0+x[1]+.012); g.gain.exponentialRampToValueAtTime(.0001,t0+x[1]+.32); o.connect(g).connect(audio.destination); o.start(t0+x[1]); o.stop(t0+x[1]+.34); }); }catch(e){} }
  window.addEventListener('pointerdown',function(){ try{ audio=audio||new (window.AudioContext||window.webkitAudioContext)(); if(audio.state==='suspended') audio.resume(); }catch(e){} },{ once:true, capture:true });

  // ---- tanda dibaca: penerima = akun HRD yang aktif 30 hari terakhir selain pengirim ----
  function waktuBaca(p, at, notif){ var best=null; (p.readLog||[]).concat(notif?(p.notifLog||[]):[]).forEach(function(e){ if(e&&e.m>=at&&(best==null||e.s<best)) best=e.s; }); return best; }
  function sudahBaca(p, m){ return p.lastRead>=m.at || (m.notif && p.notifRead>=m.at); }
  function tandaBaca(m){
    var semua=orang.filter(function(p){ return p.uid!==m.by && (online(p)||Date.now()-p.at<AKTIF); }); if(!semua.length) return '';
    var sudah=semua.filter(function(p){ return sudahBaca(p,m); }), belum=semua.filter(function(p){ return !sudahBaca(p,m); }), penuh=sudah.length===semua.length;
    var label=penuh?'Dibaca semua':sudah.length?'Dibaca '+sudah.length+' dari '+semua.length:'Terkirim, belum dibaca';
    var det=rcptOpen===m.id?'<div class="hc-rcpt-det">'+(sudah.length?'<span><b>Sudah:</b> '+sudah.sort(function(a,b){ return (waktuBaca(a,m.at,m.notif)||9e15)-(waktuBaca(b,m.at,m.notif)||9e15); }).map(function(p){ var w=waktuBaca(p,m.at,m.notif); return esc(p.name)+(w?' <small>'+jamBaca(w)+'</small>':''); }).join(', ')+'</span>':'')+(belum.length?'<span><b>Belum:</b> '+belum.map(function(p){ return esc(p.name); }).join(', ')+'</span>':'')+'</div>':'';
    return '<button type="button" class="hc-rcpt '+(penuh?'all':sudah.length?'some':'')+'" data-rcpt="'+esc(m.id)+'" title="Klik untuk lihat siapa saja dan jam bacanya"><i>'+(sudah.length?'✓✓':'✓')+'</i>'+label+'</button>'+det;
  }

  // label tautan: "tab · bagian" dari katalog halaman HRD (sama seperti web forecast); tautan lama berupa id tab saja tetap dikenali
  function tabLabel(id){ var l=(C.tautan||[]).find(function(x){ return x.id===id; }); if(l) return l.pendek; var t=(C.tabs||[]).find(function(x){ return x.id===String(id).split(':')[0]; }); return t?t.label:''; }
  function opsiTautan(){ var g={}, urut=[]; (C.tautan||[]).forEach(function(x){ if(!g[x.grup]){ g[x.grup]=[]; urut.push(x.grup); } g[x.grup].push(x); });
    return '<option value="">Tanpa tautan</option>'+urut.map(function(k){ return '<optgroup label="'+esc(k)+'">'+g[k].map(function(x){ return '<option value="'+esc(x.id)+'">'+esc(x.label)+'</option>'; }).join('')+'</optgroup>'; }).join(''); }
  // pemberitahuan singkat pengumuman baru + tombol langsung ke tab/bagian yang ditautkan
  var toastT=null;
  function toastSys(m){ var lama=document.querySelector('.hc-toast'); if(lama) lama.remove(); clearTimeout(toastT);
    var lab=m.tab&&tabLabel(m.tab), t=document.createElement('div'); t.className='hc-toast'; t.setAttribute('role','status');
    t.innerHTML='<div class="grow"><small>📣 Pengumuman System</small>'+(m.title?'<b>'+esc(m.title)+'</b>':'')+'<p>'+esc(String(m.text||'').length>140?String(m.text).slice(0,140)+'…':m.text)+'</p>'+(lab?'<button type="button" class="hc-go" data-go="'+esc(m.tab)+'">Buka '+esc(lab)+' →</button>':'')+'</div><button type="button" class="hc-toast-x" aria-label="Tutup">✕</button>';
    document.body.appendChild(t);
    t.addEventListener('click',function(e){ var g=e.target.closest('[data-go]'); if(g){ t.remove(); C.goTab(g.getAttribute('data-go')); return; } if(e.target.closest('.hc-toast-x')) t.remove(); });
    toastT=setTimeout(function(){ t.remove(); },15000); }
  // ringkas: "● N online" + nama yang online; klik → daftar lengkap (online sekarang & terakhir aktif)
  function daftarOrang(){
    var list=orang.slice().sort(function(a,b){ return online(b)-online(a)||b.at-a.at; }), on=list.filter(online), off=list.filter(function(p){ return !online(p); }),
        lain=on.filter(function(p){ return p.uid!==saya; });
    var ringkas='<button type="button" class="hc-onbtn'+(lain.length?'':' sepi')+'" data-people aria-expanded="'+peopleOpen+'" title="Lihat siapa yang online"><i></i><b>'+(lain.length?lain.length+' online':'Belum ada yang online')+'</b><span>'+esc(lain.slice(0,2).map(function(p){ return String(p.name).split(' ')[0]; }).join(', ')+(lain.length>2?' +'+(lain.length-2):''))+'</span><em>'+(peopleOpen?'▴':'▾')+'</em></button>';
    if(!peopleOpen) return '<div class="hc-people">'+ringkas+'</div>';
    function baris(p){ return '<div class="hc-prow '+(online(p)?'on':'')+'"><i></i><div><b>'+esc(p.name)+(p.uid===saya?' (Anda)':'')+'</b><small>'+esc(p.peran||'')+'</small></div><span>'+(online(p)?'Online':'aktif '+lalu(p.at))+'</span></div>'; }
    return '<div class="hc-people open">'+ringkas+'<div class="hc-plist"><div class="hc-psec">Sedang online · '+on.length+'</div>'+(on.length?on.map(baris).join(''):'<p class="hc-pnone">Belum ada yang online.</p>')
      +(off.length?'<div class="hc-psec">Terakhir aktif · '+off.length+'</div>'+off.map(baris).join(''):'')+'</div></div>';
  }
  function sysHtml(m, pratinjau){
    var lab=m.tab&&tabLabel(m.tab), baca=!pratinjau&&(puncak()||m.by===saya)?tandaBaca(m):'';
    return '<div class="hc-sys"><div class="hc-sys-head"><span class="hc-syspill">System</span><span>'+(m.notif?'Pengumuman · 🔔':'Pengumuman')+'</span><time>'+(pratinjau?'sekarang':hhmm(m.at))+(m.edited?' · diedit':'')+'</time>'
      +(!pratinjau&&puncak()?'<span class="hc-sys-acts"><button type="button" class="hc-edit" data-sysedit="'+esc(m.id)+'">Edit</button><button type="button" data-del="'+esc(m.id)+'">Hapus</button></span>':'')+'</div>'
      +(m.title?'<strong>'+esc(m.title)+'</strong>':'')+'<p>'+(m.text?rich(m.text):'<i class="hc-ph">Isi pesan…</i>')+'</p>'
      +(lab||baca?'<div class="hc-sys-foot">'+(lab?'<button type="button" class="hc-go" data-go="'+esc(m.tab)+'"'+(pratinjau?' tabindex="-1"':'')+'>Buka '+esc(lab)+' →</button>':'')+baca+'</div>':'')+'</div>';
  }
  function isiList(){
    if(!msgs.length) return '<p class="hc-empty">Belum ada pesan. Sapa tim HRD di sini.</p>';
    var now=Date.now(), hari='', out='';
    msgs.forEach(function(m){ var d=hariLabel(m.at); if(d!==hari){ hari=d; out+='<div class="hc-day">'+esc(d)+'</div>'; }
      if(m.system){ out+=sysHtml(m); return; }
      var mine=m.by===saya, umur=now-m.at, sisaT=UNSEND-umur, sisaE=EDIT-umur, ed=editing===m.id;
      var aksi=(mine&&sisaE>0&&!ed?'<button type="button" class="hc-edit" data-edit="'+esc(m.id)+'" title="Bisa diedit sampai 10 menit setelah dikirim">Edit ('+mmss(sisaE)+')</button>':'')
        +(mine&&sisaT>0?'<button type="button" data-del="'+esc(m.id)+'" title="Bisa ditarik sampai 2 menit setelah dikirim">Tarik ('+mmss(sisaT)+')</button>':puncak()?'<button type="button" data-del="'+esc(m.id)+'">Hapus</button>':'');
      var isi=ed?'<div class="hc-editbox"><textarea data-edit-text maxlength="2000">'+esc(m.text)+'</textarea><div><button type="button" data-save="'+esc(m.id)+'"'+(sisaE>0&&!busy?'':' disabled')+'>'+(busy?'Menyimpan…':'Simpan')+'</button><button type="button" data-cancel>Batal</button><span>'+(sisaE>0?'sisa waktu edit '+mmss(sisaE)+' · Enter simpan, Esc batal':'Waktu edit 10 menit sudah habis.')+'</span></div></div>':'<p>'+rich(m.text)+'</p>';
      out+='<div class="hc-msg '+(mine?'mine':'')+'"><div class="hc-meta"><b>'+esc(mine?'Anda':m.name)+'</b>'+(!mine&&m.peran?'<span>'+esc(m.peran)+'</span>':'')+'<time>'+hhmm(m.at)+'</time>'+(m.edited?'<em>(diedit)</em>':'')+aksi+'</div>'+isi+(mine||puncak()?tandaBaca(m):'')+'</div>'; });
    return out;
  }
  // ---- jendela sendiri untuk menulis / mengedit pesan System dan pengumuman tim (meniru web forecast) ----
  function jendela(isi, opsi){
    var lama=document.querySelector('.hc-modal'); if(lama) lama.remove();
    var back=document.activeElement, m=document.createElement('div'); m.className='hc-modal';
    m.innerHTML='<form class="hc-card" role="dialog" aria-modal="true" aria-labelledby="hcMTitle" novalidate>'+isi+'</form>';
    document.body.appendChild(m);
    var f=m.querySelector('form'), dariLuar=false;
    function tutup(paksa){ if(!paksa && opsi && opsi.sebelumTutup && opsi.sebelumTutup(f)===false) return; m.remove(); if(back&&back.focus) back.focus(); }
    m.addEventListener('mousedown',function(e){ dariLuar=e.target===m; });
    m.addEventListener('click',function(e){ if((e.target===m && dariLuar) || e.target.closest('[data-mtutup]')) tutup(); });
    m.addEventListener('keydown',function(e){ if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); tutup(); } });
    return { m:m, f:f, tutup:tutup };
  }
  function kepala(judul, sub){ return '<header class="hc-mhead"><div><h3 id="hcMTitle">'+judul+'</h3><p>'+sub+'</p></div><button type="button" class="hc-mx" data-mtutup aria-label="Tutup">✕</button></header>'; }
  function bukaSys(mEdit){
    if(!puncak()) return;
    var ubah=!!mEdit, x=ubah?{ judul:mEdit.title||'', teks:mEdit.text||'', tab:mEdit.tab||'', notif:!!mEdit.notif, keTim:!!mEdit.keTim }:(drafSys||{ judul:'', teks:'', tab:'', notif:true, keTim:false }), adaDraf=!ubah&&!!drafSys;
    function ambilForm(f){ return { judul:f.judul.value, teks:f.teks.value, tab:f.tab.value, notif:f.notif?f.notif.checked:x.notif, keTim:f.keTim?f.keTim.checked:x.keTim }; }
    var j=jendela(kepala(ubah?'Edit pesan System':'Kirim pesan System','Dikirim atas nama <b>System</b>, bukan nama Anda.'+(adaDraf?' <span class="hc-draf">Draf terakhir dipulihkan</span>':''))
      +'<div class="hc-mbody"><div class="hc-mform">'
      +'<label class="hc-f"><span>Judul <small>opsional, tampil tebal</small></span><input name="judul" maxlength="120" placeholder="mis. Update fitur cuti" value="'+esc(x.judul)+'"></label>'
      +'<label class="hc-f"><span>Pesan</span><textarea name="teks" rows="7" maxlength="2000" placeholder="Tulis isi pengumuman. Alamat web (https://…) otomatis bisa diklik.">'+esc(x.teks)+'</textarea><small class="hc-hitung">0/2000</small></label>'
      +'<label class="hc-f"><span>Tautan ke tab / bagian <small>pembaca tinggal klik untuk langsung ke sana</small></span><select name="tab">'+opsiTautan()+'</select></label>'
      +(ubah?'<p class="hc-mnote">Pengiriman ke lonceng'+(x.keTim?' dan 📣 /tim':'')+' tidak diulang. Judul & isi yang baru langsung tampil di chat'+(x.keTim?' dan di 📣 /tim':'')+'.</p>'
        :'<fieldset class="hc-fs"><legend>Kirim ke</legend><label class="hc-cek"><input type="checkbox" checked disabled><span>Chat HRD <small>selalu, tampil sebagai pesan System</small></span></label>'
          +'<label class="hc-cek"><input type="checkbox" name="notif"'+(x.notif?' checked':'')+'><span>Lonceng 🔔 <small>pemberitahuan di kanan atas + notifikasi singkat</small></span></label>'
          +'<label class="hc-cek"><input type="checkbox" name="keTim"'+(x.keTim?' checked':'')+'><span>📣 Pengumuman /tim <small>tampil juga untuk semua karyawan</small></span></label></fieldset>')
      +'</div><div class="hc-mprev"><span class="hc-mlbl">Pratinjau</span><div class="hc-mprev-box"></div></div></div>'
      +'<p class="hc-merr" role="status"></p><footer class="hc-mfoot">'+(adaDraf?'<button type="button" class="hc-mbtn quiet" data-hapusdraf>Kosongkan</button>':'')+'<span class="hc-mspacer"></span><button type="button" class="hc-mbtn" data-mtutup>Batal</button><button type="submit" class="hc-mbtn pri">'+(ubah?'Simpan perubahan':'Kirim pengumuman')+'</button></footer>',
      { sebelumTutup:function(f){ var v=ambilForm(f);
          if(ubah){ if((v.judul!==x.judul||v.teks!==x.teks||v.tab!==x.tab) && !window.confirm('Buang perubahan pada pesan System ini?')) return false; }
          else drafSys=(v.judul.trim()||v.teks.trim())?v:null; } });   // pesan baru yang belum terkirim disimpan sebagai draf
    var f=j.f, box=j.m.querySelector('.hc-mprev-box'), msg=j.m.querySelector('.hc-merr'); f.tab.value=x.tab;
    function prev(){ var v=ambilForm(f); f.querySelector('.hc-hitung').textContent=f.teks.value.length+'/2000'; box.innerHTML=sysHtml({ title:v.judul.trim(), text:v.teks.trim(), tab:v.tab, notif:v.notif, edited:ubah },true); }
    f.addEventListener('input',prev); f.addEventListener('change',prev); prev();
    var hd=j.m.querySelector('[data-hapusdraf]'); if(hd) hd.onclick=function(){ f.judul.value=''; f.teks.value=''; f.tab.value=''; drafSys=null; prev(); hd.remove(); var dr=j.m.querySelector('.hc-draf'); if(dr) dr.remove(); f.judul.focus(); };
    f.onsubmit=async function(e){ e.preventDefault(); var v=ambilForm(f), b=f.querySelector('[type=submit]');
      if(!v.teks.trim()){ msg.textContent='Pesan belum diisi.'; f.teks.focus(); return; } if(b.disabled) return;
      b.disabled=true; b.textContent=ubah?'Menyimpan…':'Mengirim…'; msg.textContent='';
      try{ if(ubah) await C.O.chatEdit({ id:mEdit.id, teks:v.teks, judul:v.judul, tab:v.tab }); else await C.O.chatKirim({ system:true, judul:v.judul, teks:v.teks, tab:v.tab, notif:v.notif, keTim:v.keTim });
        if(!ubah) drafSys=null; j.tutup(true); await ambil(); tandaiBaca(); if(C.toast) C.toast(ubah?'Pesan System diperbarui.':'Pengumuman System terkirim.'); }
      catch(x2){ b.disabled=false; b.textContent=ubah?'Simpan perubahan':'Kirim pengumuman'; msg.textContent=(x2&&x2.message)||'Belum terkirim. Coba lagi.'; } };
    setTimeout(function(){ (ubah||x.judul?f.teks:f.judul).focus(); },0);
  }
  // pengumuman untuk semua karyawan (/tim): HRD ke atas; "sebagai System" hanya GM & Master
  function bukaPeng(){
    var SAS={ office:'Office', pabrik:'Pabrik', outlet:'Outlet' };
    var j=jendela(kepala('📣 Pengumuman untuk karyawan','Tampil di tombol 📣 Pengumuman di halaman /tim.')
      +'<div class="hc-mbody satu"><div class="hc-mform">'
      +'<label class="hc-f"><span>Judul</span><input name="judul" maxlength="120" placeholder="mis. Libur nasional 25 Desember"></label>'
      +'<label class="hc-f"><span>Isi pengumuman</span><textarea name="teks" rows="6" maxlength="2000" placeholder="Tulis isi pengumuman…"></textarea><small class="hc-hitung">0/2000</small></label>'
      +'<div class="hc-f"><span>Dikirim ke</span><div class="hc-sas"><label><input type="checkbox" name="sasSemua" checked><span>Semua karyawan</span></label>'+Object.keys(SAS).map(function(k){ return '<label><input type="checkbox" name="sas" value="'+k+'"><span>'+SAS[k]+'</span></label>'; }).join('')+'</div><small class="hc-sasinfo">Office = selain Pabrik (Production/Logistics) dan Outlet (Outlet Operations).</small></div>'
      +(puncak()?'<label class="hc-cek"><input type="checkbox" name="sys"><span>Kirim sebagai System <small>bukan atas nama Anda</small></span></label>':'<p class="hc-mnote">Dikirim atas nama Anda.</p>')
      +'<div class="hc-pdaftar"><span class="hc-mlbl">Sudah terkirim</span><div class="hc-plist2"><small>Memuat…</small></div></div></div></div>'
      +'<p class="hc-merr" role="status"></p><footer class="hc-mfoot"><span class="hc-mspacer"></span><button type="button" class="hc-mbtn" data-mtutup>Tutup</button><button type="submit" class="hc-mbtn pri">Kirim</button></footer>',
      { sebelumTutup:function(f){ if((f.judul.value.trim()||f.teks.value.trim()) && !window.confirm('Pengumuman belum dikirim. Tutup dan buang tulisannya?')) return false; } });
    var f=j.f, msg=j.m.querySelector('.hc-merr');
    f.addEventListener('input',function(){ f.querySelector('.hc-hitung').textContent=f.teks.value.length+'/2000'; });
    function sasaran(){ return [].slice.call(f.querySelectorAll('[name=sas]:checked')).map(function(c){ return c.value; }); }
    f.sasSemua.onchange=function(){ if(f.sasSemua.checked) f.querySelectorAll('[name=sas]').forEach(function(c){ c.checked=false; }); else if(!sasaran().length) f.sasSemua.checked=true; };
    f.querySelectorAll('[name=sas]').forEach(function(c){ c.onchange=function(){ var n=sasaran().length; f.sasSemua.checked=!n||n===3; if(n===3) f.querySelectorAll('[name=sas]').forEach(function(z){ z.checked=false; }); }; });
    async function daftar(){ var box=f.querySelector('.hc-plist2'), l=[]; try{ l=await C.O.pengumumanTim(true); }catch(e){ try{ l=await C.O.pengumumanTim(); }catch(e2){} }
      box.innerHTML=l.length?l.slice(0,8).map(function(x){ return '<div class="hc-prow2"><div><b>'+esc(x.judul)+'</b><span>'+(x.system?'System':esc(x.oleh||'HRD'))+' · '+((x.sasaran||[]).length?(x.sasaran||[]).map(function(g){ return SAS[g]||g; }).join(', '):'semua')+' · '+new Date(x.at).toLocaleDateString('id-ID',{ day:'numeric', month:'short' })+'</span></div>'+(!x.system||puncak()?'<button type="button" data-phapus="'+esc(x.id)+'">Hapus</button>':'')+'</div>'; }).join(''):'<small>Belum ada pengumuman.</small>';
      box.querySelectorAll('[data-phapus]').forEach(function(b){ b.onclick=async function(){ if(!window.confirm('Hapus pengumuman ini dari /tim?')) return; b.disabled=true; try{ await C.O.hapusPengumumanTim(b.getAttribute('data-phapus')); daftar(); }catch(e){ b.disabled=false; msg.textContent=(e&&e.message)||'Gagal menghapus.'; } }; }); }
    daftar();
    f.onsubmit=async function(e){ e.preventDefault(); var b=f.querySelector('[type=submit]'); if(b.disabled) return;
      if(!f.teks.value.trim()){ msg.textContent='Isi pengumuman masih kosong.'; f.teks.focus(); return; }
      b.disabled=true; b.textContent='Mengirim…'; msg.textContent='';
      var sas=sasaran();
      try{ await C.O.kirimPengumumanTim({ judul:f.judul.value, teks:f.teks.value, system:!!(f.sys&&f.sys.checked), sasaran:sas }); f.judul.value=''; f.teks.value=''; f.querySelector('.hc-hitung').textContent='0/2000'; if(C.toast) C.toast('Pengumuman terkirim ke '+(sas.length?'karyawan '+sas.map(function(g){ return SAS[g]; }).join(', '):'semua karyawan')+'.'); daftar(); }
      catch(x){ msg.textContent=(x&&x.message)||'Pengumuman belum terkirim.'; }
      b.disabled=false; b.textContent='Kirim'; };
    setTimeout(function(){ f.judul.focus(); },0);
  }
  function gambar(jagaScroll){
    if(!el||!open) return;
    var box=el.querySelector('.hc-list'), diBawah=box.scrollHeight-box.scrollTop-box.clientHeight<40, st=box.scrollTop;
    var lama=box.querySelector('[data-edit-text]'), simpan=lama?{ v:lama.value, f:document.activeElement===lama }:null;
    var pl=el.querySelector('.hc-plist'), plTop=pl?pl.scrollTop:0;
    el.querySelector('.hc-people-wrap').innerHTML=daftarOrang(); box.innerHTML=isiList();
    pl=el.querySelector('.hc-plist'); if(pl) pl.scrollTop=plTop;
    var baru=box.querySelector('[data-edit-text]'); if(baru&&simpan){ baru.value=simpan.v; if(simpan.f) baru.focus({ preventScroll:true }); }
    if(editing){ box.scrollTop=st; return; }
    box.scrollTop=(!jagaScroll||diBawah)?box.scrollHeight:st;
  }

  // ---- lonceng: pengumuman System yang ditandai "lonceng" ----
  function notifs(){ return msgs.filter(function(m){ return m.system&&m.notif; }); }
  function notifBelum(){ var a=aku(), batas=Math.max(a.notifRead||0, a.lastRead||0, notifKirim); return notifs().filter(function(m){ return m.at>batas && m.by!==saya; }).length; }
  function gambarBell(){
    if(!bell) return; var n=notifBelum(), b=bell.querySelector('.hc-bell-badge'); b.textContent=n>9?'9+':String(n); b.hidden=!n;
    if(!bellOpen) return;
    var list=notifs().slice().reverse(), a=aku(), batas=Math.max(a.notifRead||0,a.lastRead||0);
    bell.querySelector('.hc-bell-list').innerHTML=list.length?list.map(function(m){ var lab=m.tab&&tabLabel(m.tab);
      return '<div class="hc-bell-item'+(m.at>batas?' baru':'')+'"><div class="hc-bell-meta"><b>System</b><time>'+esc(hariLabel(m.at))+' · '+hhmm(m.at)+'</time></div>'+(m.title?'<strong>'+esc(m.title)+'</strong>':'')+'<p>'+rich(m.text)+'</p>'+(lab?'<button type="button" class="hc-go" data-go="'+esc(m.tab)+'">Buka '+esc(lab)+' →</button>':'')+'</div>'; }).join('')
      :'<p class="hc-empty">Belum ada pemberitahuan.</p>';
  }
  function tandaiNotif(){ var n=notifs(); if(!n.length) return; var t=n[n.length-1].at; if(t>Math.max(aku().notifRead||0,notifKirim)){ notifKirim=t; ambil(); } gambarBell(); }

  function badge(){ if(!el) return; var no=el.querySelector('.hc-online'); if(no){ var n=orang.filter(function(p){ return online(p)&&p.uid!==saya; }).length; no.textContent=n?n+' online':''; no.hidden=!n; } var b=el.querySelector('.hc-badge'); b.textContent=unread>99?'99+':String(unread); b.hidden=!unread; el.querySelector('.hc-btn').setAttribute('aria-label',unread?'Chat HRD, '+unread+' pesan baru':'Chat HRD'); }
  function tandaiBaca(){ var t=lastAt(); unread=0; badge(); if(t && t>Math.max(aku().lastRead||0,bacaKirim)){ bacaKirim=t; ambil(); } }

  // ---- keadaan akun ini untuk panel status Master/GM (hrd-online.js): a aktif, i idle >= 5 menit, h halaman tidak dilihat ----
  var IDLE=5*60e3, gerak=Date.now(), sembunyi=document.hidden?Date.now():0, stKirim='', tutup=false;
  function keadaan(){ var st=sembunyi?'h':Date.now()-gerak>=IDLE?'i':'a'; stKirim=st; return { st:st, diam:Date.now()-(st==='h'?sembunyi:gerak), tab:C.tabKini?C.tabKini():'' }; }
  function bergerak(){ gerak=Date.now(); if(stKirim==='i' && C){ stKirim='a'; ambil(); } }
  ['pointerdown','keydown','wheel','touchstart','scroll'].forEach(function(n){ window.addEventListener(n,bergerak,{ passive:true, capture:true }); });
  var mm=0; window.addEventListener('mousemove',function(){ if(Date.now()-mm>5e3){ mm=Date.now(); bergerak(); } },{ passive:true });

  // ---- ambil data dari server (polling: cepat saat chat terbuka, lambat saat tertutup / tab tersembunyi) ----
  var sedang=false, antri=false;
  async function ambil(){
    if(tutup) return; if(sedang){ antri=true; return; } sedang=true;
    try{
      var r=await C.O.chatAmbil(Object.assign(keadaan(),{ dibacaSampai:bacaKirim||0, notifDibacaSampai:notifKirim||0 }));
      gagal=0; saya=r.saya; bolehSys=!!r.bolehSystem; orang=r.orang||[];
      window.dispatchEvent(new CustomEvent('hrd-status',{ detail:{ orang:orang, saya:saya, boleh:bolehSys, geser:(r.waktu||Date.now())-Date.now(), tabLabel:tabLabel } }));
      var kenal={}; msgs.forEach(function(m){ kenal[m.id]=1; });
      var baru=pertama?[]:(r.pesan||[]).filter(function(m){ return !kenal[m.id] && m.by!==saya; });
      msgs=r.pesan||[]; rev=r.rev;
      if(editing && !msgs.some(function(m){ return m.id===editing; })){ editing=null; busy=false; }
      if(pertama){ var lr=aku().lastRead||0; unread=msgs.filter(function(m){ return m.at>lr && m.by!==saya && !m.system; }).length; pertama=false; }
      else if(baru.length){
        ting();
        var sysBaru=baru.filter(function(m){ return m.system&&m.notif; }); if(sysBaru.length) toastSys(sysBaru[sysBaru.length-1]);
        if(open && !document.hidden) tandaiBaca(); else unread+=baru.filter(function(m){ return !(m.system&&m.notif); }).length;
      }
      badge(); gambar(true); gambarBell();
    }catch(e){ gagal++; }
    finally{ sedang=false; if(antri){ antri=false; ambil(); } }
  }
  function jadwal(){ clearTimeout(timer); var jeda=document.hidden?45000:open?4000:15000; jeda*=Math.min(4,1+gagal); timer=setTimeout(async function(){ await ambil(); jadwal(); },jeda); }

  function pasang(){
    // tombol lonceng di topbar
    var kanan=document.querySelector('#hrdTopbar .hris-header-right');
    if(kanan && !document.getElementById('hcBell')){
      bell=document.createElement('div'); bell.className='hc-bell'; bell.id='hcBell';
      bell.innerHTML='<button type="button" class="btn quiet sm hc-bell-btn" aria-label="Pemberitahuan"><svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path d="M12 3a6 6 0 0 0-6 6v3.6l-1.6 2.7A1 1 0 0 0 5.3 17h13.4a1 1 0 0 0 .9-1.5L18 12.6V9a6 6 0 0 0-6-6Zm-2.4 15.5a2.5 2.5 0 0 0 4.8 0Z" fill="currentColor"/></svg><b class="hc-bell-badge" hidden>0</b></button><div class="hc-bell-pop" hidden><div class="hc-bell-head"><b>Pemberitahuan</b><span>Pengumuman dari Master</span></div><div class="hc-bell-list"></div></div>';
      kanan.insertBefore(bell, document.getElementById('roleBadge'));
      var pop=bell.querySelector('.hc-bell-pop');
      bell.querySelector('.hc-bell-btn').onclick=function(e){ e.stopPropagation(); bellOpen=pop.hidden; pop.hidden=!bellOpen; if(bellOpen) tandaiNotif(); };
      pop.addEventListener('click',function(e){ e.stopPropagation(); var g=e.target.closest('[data-go]'); if(g){ bellOpen=false; pop.hidden=true; C.goTab(g.getAttribute('data-go')); } });
      document.addEventListener('click',function(){ if(bellOpen){ bellOpen=false; pop.hidden=true; } });
    }
    // tombol & panel chat
    el=document.createElement('div'); el.className='hc';
    el.innerHTML='<button type="button" class="hc-btn" aria-label="Chat HRD" aria-expanded="false"><span aria-hidden="true">💬</span><b class="hc-badge" hidden>0</b><em class="hc-online" hidden></em></button>'
      +'<section class="hc-panel" role="dialog" aria-label="Chat HRD" hidden><header><div class="hc-title"><h2>Chat HRD</h2><span>Semua akun halaman HRD bisa membaca</span></div><button type="button" class="hc-close" aria-label="Tutup chat">✕</button></header>'
      +'<div class="hc-bar"><div class="hc-people-wrap"></div><div class="hc-bar-acts"><button type="button" class="hc-act hc-pengbtn" title="Pengumuman untuk semua karyawan di /tim">📣 Pengumuman</button><button type="button" class="hc-act sys hc-sysbtn" hidden title="Kirim pesan atas nama System di chat HRD">Pesan System</button></div></div>'
      +'<div class="hc-list" aria-live="polite"></div>'
      +'<form class="hc-form"><textarea rows="1" maxlength="2000" placeholder="Tulis pesan…" title="Enter untuk kirim · Shift+Enter untuk baris baru" aria-label="Pesan (Enter kirim, Shift+Enter baris baru)"></textarea><button type="submit">Kirim</button></form><p class="hc-err" role="status"></p></section>';
    document.body.appendChild(el);
    var btn=el.querySelector('.hc-btn'), panel=el.querySelector('.hc-panel'), ta=el.querySelector('.hc-form textarea'), err=el.querySelector('.hc-err'), listEl=el.querySelector('.hc-list');
    function setOpen(v){ open=v; panel.hidden=!v; btn.setAttribute('aria-expanded',String(v)); clearInterval(tick);
      if(v){ el.querySelector('.hc-sysbtn').hidden=!puncak(); gambar(); tandaiBaca(); ambil();
        tick=setInterval(function(){ if(editing||msgs.some(function(m){ return m.by===saya&&Date.now()-m.at<EDIT+1500; })) gambar(true); else if(!peopleOpen) el.querySelector('.hc-people-wrap').innerHTML=daftarOrang(); },1000);
        setTimeout(function(){ ta.focus(); },0); }
      jadwal(); }
    btn.onclick=function(){ setOpen(!open); };
    el.querySelector('.hc-close').onclick=function(){ setOpen(false); btn.focus(); };
    document.addEventListener('keydown',function(e){ if(e.key==='Escape'&&open&&!editing&&panel.contains(document.activeElement)){ if(peopleOpen){ peopleOpen=false; el.querySelector('.hc-people-wrap').innerHTML=daftarOrang(); return; } setOpen(false); } });
    document.addEventListener('click',function(e){ if(peopleOpen && el && !e.target.closest('.hc-people')){ peopleOpen=false; el.querySelector('.hc-people-wrap').innerHTML=daftarOrang(); } });
    document.addEventListener('visibilitychange',function(){ if(!C) return; sembunyi=document.hidden?Date.now():0; if(!document.hidden) gerak=Date.now(); ambil(); if(!document.hidden&&open) tandaiBaca(); jadwal(); });
    // kirim pesan
    async function kirim(){ var t=ta.value.trim(); if(!t||busy) return; busy=true; err.textContent='';
      try{ await C.O.chatKirim({ teks:t }); ta.value=''; ta.style.height=''; await ambil(); tandaiBaca(); }catch(e){ err.textContent=(e&&e.message)||'Pesan belum terkirim. Coba lagi.'; }
      busy=false; ta.focus(); }
    el.querySelector('.hc-form').onsubmit=function(e){ e.preventDefault(); kirim(); };
    ta.addEventListener('keydown',function(e){ if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){ e.preventDefault(); kirim(); } });
    ta.addEventListener('input',function(){ ta.style.height='auto'; var h=ta.scrollHeight+2; ta.style.height=Math.min(120,h)+'px'; ta.style.overflowY=h>120?'auto':'hidden'; });
    // pesan System (Master/GM) & pengumuman tim: dibuka di jendela sendiri
    el.querySelector('.hc-sysbtn').onclick=function(){ bukaSys(); };
    el.querySelector('.hc-pengbtn').onclick=function(){ bukaPeng(); };
    // aksi di daftar pesan
    function mulaiEdit(id){ editing=id; busy=false; err.textContent=''; gambar(true); var t=listEl.querySelector('[data-edit-text]'); if(t){ t.focus(); t.setSelectionRange(t.value.length,t.value.length); } }
    function selesaiEdit(){ editing=null; busy=false; gambar(true); ta.focus(); }
    async function simpanEdit(){ var id=editing, t=listEl.querySelector('[data-edit-text]'), m=msgs.find(function(x){ return x.id===id; }); if(!id||!t||!m||busy) return;
      var v=t.value.trim(); if(!v||v===m.text){ selesaiEdit(); return; } busy=true; gambar(true);
      try{ await C.O.chatEdit({ id:id, teks:v }); m.text=v; m.edited=Date.now(); selesaiEdit(); ambil(); }catch(e){ busy=false; err.textContent=(e&&e.message)||'Pesan belum tersimpan.'; gambar(true); } }
    listEl.addEventListener('keydown',function(e){ if(!e.target.matches('[data-edit-text]')) return; if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){ e.preventDefault(); simpanEdit(); } else if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); selesaiEdit(); } });
    el.addEventListener('click',async function(e){
      var t=e.target.closest('button'); if(!t||!el.contains(t)) return;
      if(t.hasAttribute('data-people')){ peopleOpen=!peopleOpen; el.querySelector('.hc-people-wrap').innerHTML=daftarOrang(); return; }
      if(t.hasAttribute('data-rcpt')){ var id=t.getAttribute('data-rcpt'); rcptOpen=rcptOpen===id?null:id; gambar(true); return; }
      if(t.hasAttribute('data-go')){ var tuju=t.getAttribute('data-go'); if(window.innerWidth<1100) setOpen(false); C.goTab(tuju); return; }   // layar sempit: tutup chat supaya bagian yang dituju terlihat
      if(t.hasAttribute('data-sysedit')){ var ms=msgs.find(function(x){ return x.id===t.getAttribute('data-sysedit'); }); if(ms) bukaSys(ms); return; }
      if(t.hasAttribute('data-edit')){ mulaiEdit(t.getAttribute('data-edit')); return; }
      if(t.hasAttribute('data-save')){ simpanEdit(); return; }
      if(t.hasAttribute('data-cancel')){ selesaiEdit(); return; }
      if(t.hasAttribute('data-del')){ var d=t.getAttribute('data-del'), m=msgs.find(function(x){ return x.id===d; }), sendiri=m&&m.by===saya&&!m.system&&Date.now()-m.at<UNSEND;
        if(!sendiri && !window.confirm('Hapus pesan ini untuk semua orang?')) return;
        t.disabled=true; try{ await C.O.chatHapus({ id:d }); msgs=msgs.filter(function(x){ return x.id!==d; }); if(editing===d) editing=null; gambar(true); gambarBell(); }
        catch(x){ t.disabled=false; err.textContent=sendiri?'Waktu tarik pesan (2 menit) sudah lewat.':((x&&x.message)||'Pesan belum terhapus.'); } }
    });
  }

  window.HrdChat={
    start:function(cfg){ if(C) return; C=cfg; pasang(); ambil().then(jadwal); },
    stop:function(){ clearTimeout(timer); clearInterval(tick); if(C&&C.O) C.O.chatAmbil({ online:false }).catch(function(){});
      window.dispatchEvent(new CustomEvent('hrd-status',{ detail:null })); if(el) el.remove(); if(bell) bell.remove(); var md=document.querySelector('.hc-modal'); if(md) md.remove(); el=bell=C=null; msgs=[]; orang=[]; open=bellOpen=false; pertama=true; unread=0; bacaKirim=notifKirim=0; }
  };
  // tandai offline saat halaman ditutup (sebisanya)
  // saat halaman ditutup, browser mengirim visibilitychange sesudah pagehide: 'tutup' mencegah akun tercatat online lagi
  window.addEventListener('pageshow',function(e){ if(e.persisted&&C){ tutup=false; ambil(); } });
  window.addEventListener('pagehide',function(){ tutup=true; if(C&&C.O) try{ C.O.chatAmbil({ online:false }); }catch(e){} });
})();
