// Surat HR otomatis (owner 11 Des 2026, feedback HRD #18) — SP 1/2/3 & Surat Teguran, dipakai /hrd dan /tim.
// SuratHR.html(surat, orang) → HTML surat; SuratHR.cetak(surat, orang) → jendela cetak (simpan sebagai PDF); SuratHR.label(surat)
// surat: item karyawanHR.sp { jenis:'sp'|'st'|'perjanjian', ke, nomor, tanggal, berlakuSampai, alasan, rincian, aturan, ttd:{nama,jabatan,kota} }
// orang: { nama, nip, jabatan, divisi, lokasi }
(function(){
  'use strict';
  var P=(window.SlipGaji&&SlipGaji.PERUSAHAAN)||{ nama:'PT Supreme Taste Investama', merek:'Oma Opa Cakery', alamat:'Jl. Umbul Permai, Sariharjo, Ngaglik, Sleman', logo:'tim-ikon-512.png' };
  var BULAN=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
  var KE=['','Pertama','Kedua','Ketiga'];
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function tgl(s){ var m=/^(\d{4})-(\d{2})-(\d{2})/.exec(s||''); return m?(+m[3])+' '+BULAN[+m[2]-1]+' '+m[1]:''; }
  function bulanAntara(a,b){ var x=/^(\d{4})-(\d{2})-(\d{2})/.exec(a||''), y=/^(\d{4})-(\d{2})-(\d{2})/.exec(b||''); if(!x||!y) return 0; return Math.round(((+y[1]-x[1])*12+(+y[2]-x[2])+(+y[3]-x[3])/30)); }
  function jenis(s){ return s&&(s.jenis==='st'||s.jenis==='perjanjian')?s.jenis:'sp'; }
  function label(s){ var j=jenis(s); return j==='sp'?'SP '+(s.ke||1):j==='st'?'Surat Teguran':'Surat Perjanjian'; }
  function judul(s){ var j=jenis(s); return j==='sp'?'Surat Peringatan '+KE[s.ke||1]+' (SP-'+(s.ke||1)+')':j==='st'?'Surat Teguran':'Surat Perjanjian'; }
  var CSS='*{box-sizing:border-box}body{margin:0;font:14px/1.6 "DM Sans",system-ui,sans-serif;color:#1d2433;background:#eef1f5}'
    +'.sh{max-width:780px;margin:24px auto;background:#fff;padding:44px 52px 48px;border-radius:6px;box-shadow:0 2px 14px rgba(20,30,50,.08)}'
    +'.sh-kop{display:flex;align-items:center;gap:16px;padding-bottom:14px;border-bottom:3px double #1f3a5f}'
    +'.sh-kop img{width:58px;height:58px;border-radius:12px}.sh-kop b{display:block;font-size:17px;letter-spacing:.02em;color:#1f3a5f}.sh-kop span{display:block;font-size:13px;color:#4a5568}.sh-kop small{display:block;font-size:12px;color:#718096}'
    +'.sh-jd{text-align:center;margin:26px 0 4px}.sh-jd h1{margin:0;font-size:17px;letter-spacing:.06em;text-transform:uppercase;text-decoration:underline;text-underline-offset:4px}.sh .sh-jd p{margin:4px 0 0;font-size:13px;color:#4a5568;text-align:center}'
    +'.sh p{margin:12px 0;text-align:justify}.sh table.id{margin:8px 0 8px 18px;border-collapse:collapse}.sh table.id td{padding:2px 8px 2px 0;vertical-align:top}.sh table.id td:first-child{width:130px;color:#4a5568}'
    +'.sh .pel{margin:8px 0 8px 18px;padding:10px 14px;border-left:3px solid #c05621;background:#fff8f1;border-radius:0 6px 6px 0}.sh .pel b{display:block}.sh .pel div{white-space:pre-line}'
    +'.sh-ttd{display:flex;justify-content:space-between;gap:30px;margin-top:34px}.sh-ttd div{width:46%}.sh-ttd .ruang{height:72px}.sh-ttd b{display:block;text-decoration:underline;text-underline-offset:3px}.sh-ttd small{color:#4a5568}'
    +'.sh-foot{margin-top:30px;font-size:11px;color:#a0aec0;text-align:center}'
    +'.aksi{position:fixed;right:18px;bottom:18px}.aksi button{font:600 14px "DM Sans",sans-serif;padding:11px 18px;border:0;border-radius:10px;background:#1f3a5f;color:#fff;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.18)}'
    +'@media(max-width:640px){.sh{margin:0;padding:24px 20px 30px;border-radius:0}.sh-ttd{flex-direction:column;gap:14px}.sh-ttd div{width:100%}}'
    +'@media print{body{background:#fff}.sh{box-shadow:none;margin:0;max-width:none;padding:10mm 14mm}.aksi{display:none}@page{size:A4;margin:12mm}}';
  function html(s, o){
    o=o||{}; var j=jenis(s), ke=s.ke||1, ttd=s.ttd||{}, bln=bulanAntara(s.tanggal,s.berlakuSampai);
    var masa=s.berlakuSampai?(bln?'selama '+bln+' ('+['nol','satu','dua','tiga','empat','lima','enam','tujuh','delapan','sembilan','sepuluh','sebelas','dua belas'][bln]+') bulan, ':'')+'terhitung sejak '+tgl(s.tanggal)+' sampai dengan '+tgl(s.berlakuSampai):'sejak '+tgl(s.tanggal);
    var akibat = j==='st'
      ? 'Surat teguran ini merupakan bentuk pembinaan agar Saudara/i memperbaiki sikap dan kinerja. Teguran ini dicatat dan berlaku '+masa+'. Apabila pelanggaran serupa terulang, perusahaan dapat memberikan Surat Peringatan sesuai peraturan perusahaan yang berlaku.'
      : 'Surat peringatan ini berlaku '+masa+'. '+(ke>=3
        ? 'Surat ini merupakan peringatan terakhir. Apabila dalam masa berlaku surat ini Saudara/i kembali melakukan pelanggaran, perusahaan dapat melakukan pemutusan hubungan kerja sesuai peraturan perusahaan dan ketentuan perundang-undangan yang berlaku.'
        : 'Apabila dalam masa berlaku surat ini Saudara/i kembali melakukan pelanggaran, perusahaan akan memberikan sanksi yang lebih berat berupa Surat Peringatan '+KE[ke+1]+' (SP-'+(ke+1)+') sesuai peraturan perusahaan yang berlaku.');
    var baris=function(k,v){ return v?'<tr><td>'+esc(k)+'</td><td>: '+esc(v)+'</td></tr>':''; };
    return '<article class="sh">'
      +'<header class="sh-kop"><img src="'+esc(P.logo)+'" alt=""><div><b>'+esc(P.nama)+'</b><span>'+esc(P.merek)+'</span><small>'+esc(P.alamat)+'</small></div></header>'
      +'<div class="sh-jd"><h1>'+esc(judul(s))+'</h1><p>Nomor: '+esc(s.nomor||'-')+'</p></div>'
      +'<p>Yang bertanda tangan di bawah ini, atas nama manajemen '+esc(P.nama)+' ('+esc(P.merek)+'), dengan ini memberikan <b>'+esc(judul(s))+'</b> kepada:</p>'
      +'<table class="id">'+baris('Nama',o.nama)+baris('ID Karyawan',o.nip)+baris('Jabatan',o.jabatan)+baris('Divisi',o.divisi)+baris('Lokasi kerja',o.lokasi)+'</table>'
      +'<p>Surat ini diberikan sehubungan dengan pelanggaran berikut:</p>'
      +'<div class="pel"><b>'+esc(s.alasan||'')+'</b>'+(s.rincian?'<div>'+esc(s.rincian)+'</div>':'')+(s.aturan?'<div style="margin-top:4px"><i>Ketentuan yang dilanggar: '+esc(s.aturan)+'</i></div>':'')+'</div>'
      +'<p>'+esc(akibat)+'</p>'
      +'<p>Demikian surat ini dibuat untuk diperhatikan dan dilaksanakan dengan sebaik-baiknya. Kami berharap Saudara/i dapat memperbaiki diri dan kembali menunjukkan kinerja yang baik.</p>'
      +'<div class="sh-ttd"><div><span>'+esc(ttd.kota||'Sleman')+', '+esc(tgl(s.tanggal))+'</span><br><span>Hormat kami,</span><div class="ruang"></div><b>'+esc(ttd.nama||'HRD')+'</b><small>'+esc(ttd.jabatan||'Human Resources Development')+'</small></div>'
      +'<div><span>&nbsp;</span><br><span>Diterima oleh,</span><div class="ruang"></div><b>'+esc(o.nama||'')+'</b><small>Karyawan</small></div></div>'
      +'<div class="sh-foot">Dokumen ini dibuat otomatis oleh sistem HRIS '+esc(P.merek)+'.</div></article>';
  }
  function cetak(s, o){
    var w=window.open('', '_blank'); if(!w){ alert('Izinkan pop-up untuk membuka surat.'); return; }
    w.document.write('<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(label(s))+' · '+esc(o&&o.nama||'')+'</title><base href="'+location.origin+'/">'
      +'<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap"><style>'+CSS+'</style></head><body>'+html(s,o)
      +'<div class="aksi"><button onclick="window.print()">Cetak / simpan PDF</button></div></body></html>');
    w.document.close();
  }
  // unduh berkas base64 (Surat Perjanjian yang diunggah HRD)
  function unduhBase64(r){ var bin=atob(r.data), u=new Uint8Array(bin.length); for(var i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i);
    var url=URL.createObjectURL(new Blob([u],{type:r.tipe||'application/octet-stream'})), a=document.createElement('a'); a.href=url; a.download=r.nama||'surat'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function(){ URL.revokeObjectURL(url); },4000); }
  window.SuratHR={ html:html, cetak:cetak, label:label, judul:judul, jenis:jenis, unduhBase64:unduhBase64 };
})();
