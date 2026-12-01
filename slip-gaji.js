// Slip gaji visual (owner 1 Des 2026) — dipakai /tim › Slip gaji dan /hrd (Payroll & Pengaturan).
// SlipGaji.html(slip, orang) → string HTML; SlipGaji.cetak(slip, orang) → jendela cetak (simpan sebagai PDF).
// slip: dokumen payroll (rincian [{nama, jenis:'pendapatan'|'potongan', nilai}], totalKotor, totalPotongan, totalGaji, kehadiran, periode, dari, sampai, catatan)
// orang: { nama, nip, jabatan, divisi, lokasi, status, bank, rekening }
(function(){
  'use strict';
  var PERUSAHAAN={ nama:'PT Supreme Taste Investama', merek:'Oma Opa Cakery', alamat:'Jl. Umbul Permai, Sariharjo, Ngaglik, Sleman', logo:'tim-ikon-512.png' };
  var BULAN=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function rp(n){ n=Math.round(Number(n)||0); return (n<0?'-':'')+'Rp '+Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,'.'); }
  function periodeLabel(p){ var m=/^(\d{4})-(\d{2})/.exec(p||''); return m?BULAN[+m[2]-1]+' '+m[1]:(p||''); }
  function tgl(s){ var m=/^(\d{4})-(\d{2})-(\d{2})/.exec(s||''); return m?(+m[3])+' '+BULAN[+m[2]-1].slice(0,3)+' '+m[1]:''; }
  // terbilang Indonesia
  var SATUAN=['','satu','dua','tiga','empat','lima','enam','tujuh','delapan','sembilan','sepuluh','sebelas'];
  function terbilang(n){ n=Math.floor(Math.abs(Number(n)||0));
    if(n<12) return SATUAN[n]; if(n<20) return terbilang(n-10)+' belas'; if(n<100) return terbilang(Math.floor(n/10))+' puluh'+(n%10?' '+terbilang(n%10):'');
    if(n<200) return 'seratus'+(n-100?' '+terbilang(n-100):''); if(n<1000) return terbilang(Math.floor(n/100))+' ratus'+(n%100?' '+terbilang(n%100):'');
    if(n<2000) return 'seribu'+(n-1000?' '+terbilang(n-1000):''); if(n<1e6) return terbilang(Math.floor(n/1000))+' ribu'+(n%1000?' '+terbilang(n%1000):'');
    if(n<1e9) return terbilang(Math.floor(n/1e6))+' juta'+(n%1e6?' '+terbilang(n%1e6):''); return terbilang(Math.floor(n/1e9))+' miliar'+(n%1e9?' '+terbilang(n%1e9):''); }
  function kapital(s){ return s?s.charAt(0).toUpperCase()+s.slice(1):s; }
  // rincian: format baru (rincian) atau slip lama (gajiPokok, komponenTambahan, …)
  function rincianDari(s){
    if(Array.isArray(s.rincian) && s.rincian.length) return s.rincian.filter(function(r){ return Number(r.nilai); });
    var r=[]; if(s.gajiPokok) r.push({ nama:'Gaji pokok', jenis:'pendapatan', nilai:s.gajiPokok }); if(s.lemburNominal) r.push({ nama:'Lembur', jenis:'pendapatan', nilai:s.lemburNominal });
    if(s.bonus) r.push({ nama:'Bonus', jenis:'pendapatan', nilai:s.bonus }); (s.komponenTambahan||[]).forEach(function(k){ r.push({ nama:k.nama, jenis:'pendapatan', nilai:k.nominal }); });
    if(s.potonganAbsen) r.push({ nama:'Potongan tidak hadir', jenis:'potongan', nilai:s.potonganAbsen }); (s.komponenPotongan||[]).forEach(function(k){ r.push({ nama:k.nama, jenis:'potongan', nilai:k.nominal }); });
    return r.filter(function(x){ return Number(x.nilai); }); }
  function gayaWarna(w){ w=w||(window.HrisTema&&window.HrisTema.slip)||{}; var v=[];
    [['kop','--sg-kop'],['aksen','--sg-aksen'],['plus','--sg-plus'],['min','--sg-min'],['net','--sg-net'],['draft','--sg-draft']].forEach(function(x){ if(/^#[0-9a-f]{6}$/i.test(w[x[0]]||'')) v.push(x[1]+':'+w[x[0]]); });
    if(Number(w.logo)) v.push('--sg-logo:'+Math.round(Number(w.logo))+'px'); return v.join(';'); }
  function html(s, o, warna){
    s=s||{}; o=o||{}; var R=rincianDari(s), P=R.filter(function(x){ return x.jenis!=='potongan'; }), Q=R.filter(function(x){ return x.jenis==='potongan'; });
    var tP=s.totalKotor!=null?s.totalKotor:P.reduce(function(a,x){ return a+(+x.nilai||0); },0), tQ=s.totalPotongan!=null?s.totalPotongan:Q.reduce(function(a,x){ return a+(+x.nilai||0); },0);
    var net=s.totalGaji!=null?s.totalGaji:(s.bersih!=null?s.bersih:tP-tQ), kh=s.kehadiran||{};
    var hadir=[['masuk','Masuk','hari'],['jamKerja','Jam kerja','jam'],['cuti','Cuti','hari'],['sakit','Sakit','hari'],['izin','Izin','hari'],['alpa','Alpa','hari'],['terlambat','Terlambat','kali'],['lemburJam','Lembur','jam'],['shiftMalam','Shift malam','shift']]
      .filter(function(x){ return Number(kh[x[0]]); }).map(function(x){ var v=Number(kh[x[0]]); return '<span><b>'+(x[2]==='jam'?String(Math.round(v*10)/10).replace('.',','):v)+'</b>'+x[1]+(x[2]==='jam'?' (jam)':'')+'</span>'; });
    // identitas: nama menonjol + subjudul jabatan/departemen, detail lain sebagai kotak kecil
    var meta=[['NIP',o.nip],['Status',o.status],['Lokasi kerja',o.lokasi],['Pembayaran',o.bank?(o.bank+(o.rekening?' · '+o.rekening:'')):'Transfer bank']].filter(function(x){ return x[1]; });
    var inisial=String(o.nama||'?').trim().split(/\s+/).slice(0,2).map(function(w){ return w.charAt(0).toUpperCase(); }).join('');
    var subjudul=[o.jabatan,o.divisi].filter(Boolean).join(' · ');
    var baris=function(x,i){ return '<tr><td class="sg-no">'+(i+1)+'</td><td>'+esc(x.nama)+'</td><td class="sg-rp">'+rp(x.nilai)+'</td></tr>'; };
    var tabel=function(judul, l, total, cls){ return '<div class="sg-kol '+cls+'"><div class="sg-kol-h">'+judul+'</div><table><tbody>'+(l.length?l.map(baris).join(''):'<tr><td class="sg-kosong" colspan="3">Tidak ada</td></tr>')+'</tbody></table><div class="sg-tot"><span>Total '+judul.toLowerCase()+'</span><b>'+rp(total)+'</b></div></div>'; };
    var dibuat=new Date();
    return '<article class="slip-gaji'+(s.status&&s.status!=='final'?' sg-draft':'')+'" style="'+gayaWarna(warna)+'">'
      +'<header class="sg-head"><img class="sg-logo" src="'+PERUSAHAAN.logo+'" alt="Oma Opa"><div class="sg-co"><b>'+PERUSAHAAN.nama+'</b><span>'+PERUSAHAAN.merek+'</span><small>'+PERUSAHAAN.alamat+'</small></div>'
        +'<div class="sg-judul"><small>Slip gaji</small><b>'+esc(periodeLabel(s.periode))+'</b>'+(s.dari&&s.sampai?'<span>Kehadiran '+esc(tgl(s.dari))+' – '+esc(tgl(s.sampai))+'</span>':'')+'</div></header>'
      +(s.status&&s.status!=='final'?'<div class="sg-pita">Draft · belum difinalisasi HRD</div>':'')
      +'<section class="sg-id"><div class="sg-org"><span class="sg-av" aria-hidden="true">'+esc(inisial)+'</span><div><small>Diberikan kepada</small><b>'+esc(o.nama||'')+'</b>'+(subjudul?'<span>'+esc(subjudul)+'</span>':'')+'</div></div>'
        +'<div class="sg-meta">'+meta.map(function(x){ return '<div><span>'+esc(x[0])+'</span><b>'+esc(x[1])+'</b></div>'; }).join('')+'</div></section>'
      +(hadir.length?'<section class="sg-hadir"><small>Kehadiran</small><div>'+hadir.join('')+'</div></section>':'')
      +'<section class="sg-kols">'+tabel('Penerimaan',P,tP,'sg-plus')+tabel('Potongan',Q,tQ,'sg-min')+'</section>'
      +'<section class="sg-net"><div><small>Gaji diterima</small><b>'+rp(net)+'</b></div><p><i>Terbilang:</i> '+esc(kapital(terbilang(net))||'nol')+' rupiah</p></section>'
      +(s.catatan?'<p class="sg-cat"><b>Catatan HRD:</b> '+esc(s.catatan)+'</p>':'')
      +'<footer class="sg-foot"><span>Dokumen ini dibuat otomatis oleh HRIS '+PERUSAHAAN.merek+' dan sah tanpa tanda tangan. Bersifat rahasia — hanya untuk karyawan yang bersangkutan.</span><span>Dicetak '+dibuat.getDate()+' '+BULAN[dibuat.getMonth()]+' '+dibuat.getFullYear()+'</span></footer>'
      +'</article>';
  }
  // jendela cetak: pengguna bisa memilih "Simpan sebagai PDF"
  function cetak(s, o, warna){
    var w=window.open('', '_blank'); if(!w){ alert('Izinkan pop-up untuk mencetak slip.'); return; }
    var dasar=location.origin+'/';
    w.document.write('<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Slip gaji '+esc(periodeLabel(s.periode))+' · '+esc(o&&o.nama||'')+'</title><base href="'+dasar+'">'
      +'<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap"><link rel="stylesheet" href="slip-gaji.css?v=8"></head>'
      +'<body class="sg-cetak">'+html(s,o,warna)+'<div class="sg-cetak-aksi"><button onclick="window.print()">Cetak / simpan PDF</button></div><script>window.onload=function(){ setTimeout(function(){ window.print(); },500); };<\/script></body></html>');
    w.document.close();
  }
  window.SlipGaji={ html:html, cetak:cetak, rp:rp, terbilang:terbilang, periodeLabel:periodeLabel, PERUSAHAAN:PERUSAHAAN };
})();
