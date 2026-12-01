/* Pembaca sheet jadwal kerja (Logistik, Produksi, Outlet area 1–3).
   Masukan: { namaTab: [[nilai sel …], …] } seperti keluaran Sheets API (UNFORMATTED_VALUE + SERIAL_NUMBER):
   tanggal = nomor seri (mis. 46347), jam = pecahan hari (0.3125 = 07:30), teks apa adanya.
   Cara baca (sama untuk semua format yang dipakai sekarang):
   - Baris tanggal = baris dengan ≥7 sel tanggal. Label kolom (No, Nama/Full Name/Nama Lengkap, Team/Tim, Outlet)
     ada di baris itu atau satu baris di atasnya (format Produksi).
   - Satu tab bisa berisi beberapa blok (Produksi); blok tanpa kolom nama (piket, double check) dilewati.
   - Baris orang wajib punya nomor urut bila tabel punya kolom No — baris keterangan/legenda otomatis terlewat.
   - Baris "Jobdesk" di bawah orang = tugas per tanggal (Produksi).
   - Sel: jam masuk (07:30, 7.30, 07.30, 0.3125) atau kode OFF / CUTI… / SAKIT… / IJIN / IZIN / ALPHA / WFH; "-" dan kosong = tidak ada jadwal.
   - Jam pulang dibaca dari legenda di tab itu ("7:30 - 15:30", "21.00-05.00"); kalau tidak ada, jam masuk + durasi bawaan. */
(function(root){
  var SKIP_TAB=/old|duplikat|template|payroll|^sheet\s*\d+$/i;
  function pad(n){ return (n<10?'0':'')+n; }
  function serialYmd(n){ var d=new Date(Date.UTC(1899,11,30)+Math.round(n)*864e5); return d.getUTCFullYear()+'-'+pad(d.getUTCMonth()+1)+'-'+pad(d.getUTCDate()); }
  function isDateSerial(v){ return typeof v==='number' && v>=40000 && v<60000; }
  function hhmm(h,m){ h=+h; m=+m; if(isNaN(h)||isNaN(m)||h>23||m>59) return ''; return pad(h)+':'+pad(m); }
  function addJam(t,jam){ var p=t.split(':'), m=((+p[0])*60+(+p[1])+Math.round(jam*60))%1440; return pad(Math.floor(m/60))+':'+pad(m%60); }
  function txt(v){ return v==null?'':String(v).replace(/\s+/g,' ').trim(); }
  function normLabel(v){ return txt(v).toLowerCase().replace(/[^a-z ]/g,'').trim(); }

  // nilai sel jadwal → {jam} | {kode, libur} | null
  function sel(v){
    if(typeof v==='number'){
      if(v>=0 && v<1){ var mnt=Math.round(v*1440)%1440; return { jam:pad(Math.floor(mnt/60))+':'+pad(mnt%60) }; }
      return null;
    }
    var s=txt(v).toUpperCase(); if(!s || /^[-.\s]+$/.test(s)) return null;
    var m=s.match(/^(\d{1,2})\s*[.:]\s*(\d{2})$/); if(m){ var j=hhmm(m[1],m[2]); return j?{jam:j}:null; }
    if(/^OFF/.test(s) || /^LIBUR/.test(s)) return { kode:'OFF', libur:true };
    if(/^CUTI/.test(s)) return { kode:s.replace(/\s+\d+$/,''), libur:true };
    if(/^SAKIT/.test(s)) return { kode:'SAKIT', libur:true };
    if(/^(IJIN|IZIN)/.test(s)) return { kode:'IZIN', libur:true };
    if(/^ALPH?A/.test(s)) return { kode:'ALPHA', libur:false };
    if(/^WFH/.test(s)) return { kode:'WFH', libur:true };
    return null;
  }
  // legenda jam kerja di tab: "7:30 - 15:30" → { '07:30':'15:30' } (yang pertama ditemukan menang)
  function legenda(rows){
    var map={};
    rows.forEach(function(r){ (r||[]).forEach(function(c){ var m=txt(c).match(/^(\d{1,2})[.:](\d{2})\s*[-–]\s*(\d{1,2})[.:](\d{2})$/);
      if(m){ var a=hhmm(m[1],m[2]), b=hhmm(m[3],m[4]); if(a&&b&&!map[a]) map[a]=b; } }); });
    return map;
  }
  // legenda kode huruf di tab (mis. jadwal CS): "P | : Pagi (08.00 - 17.00)", "OFF | : Off", "C | : Cuti"
  //   → { P:{jamMulai:'08:00', jamSelesai:'17:00', label:'Pagi'}, OFF:{kode:'OFF', libur:true}, C:{kode:'CUTI', libur:true} }
  function legendaKode(rows){
    var map={};
    rows.forEach(function(r){ r=r||[]; for(var i=0;i<r.length-1;i++){
      var k=txt(r[i]).toUpperCase(); if(!/^[A-Z]{1,4}$/.test(k)) continue;
      var ket=''; for(var j=i+1;j<Math.min(r.length,i+3);j++){ if(txt(r[j])){ ket=txt(r[j]); break; } }
      if(!/^:/.test(ket)) continue;
      var lab=ket.replace(/^:\s*/,''), m=lab.match(/\((\d{1,2})[.:](\d{2})\s*[-–]\s*(\d{1,2})[.:](\d{2})\)/), nama=lab.replace(/\(.*$/,'').trim();
      if(m){ var a=hhmm(m[1],m[2]), b=hhmm(m[3],m[4]); if(a&&b) map[k]={ jamMulai:a, jamSelesai:b, label:nama }; }
      else if(/libur|off/i.test(nama)) map[k]={ kode:'OFF', libur:true };
      else if(/cuti/i.test(nama)) map[k]={ kode:'CUTI', libur:true };
      else if(/sakit/i.test(nama)) map[k]={ kode:'SAKIT', libur:true };
      else if(/i[jz]in/i.test(nama)) map[k]={ kode:'IZIN', libur:true };
    } });
    return map;
  }
  function cariKolom(labels, pola){ for(var i=0;i<labels.length;i++){ if(pola.test(labels[i])) return i; } return -1; }

  // satu tab → daftar entri {nama, namaPendek, tim, outlet, tanggal, jamMulai, jamSelesai, keterangan, libur, tugas}
  function parseTab(rows, opt){
    opt=opt||{}; var durasi=opt.durasiJam||8, out=[], leg=Object.assign({}, opt.legendaBawaan||{}, legenda(rows)), kodeTab=legendaKode(rows), dateRows=[];
    rows.forEach(function(r,i){ var n=0; (r||[]).forEach(function(c){ if(isDateSerial(c)) n++; }); if(n>=7) dateRows.push(i); });
    dateRows.forEach(function(dr,bi){
      var drow=rows[dr], first=-1, dcols=[];
      drow.forEach(function(c,j){ if(isDateSerial(c)){ if(first<0) first=j; dcols.push(j); } });
      // salah ketik tahun di satu sel tanggal (mis. 21 Des 2026 di tab Des 2025): buang tanggal yang jauh dari median tab
      var srt=dcols.map(function(j){ return drow[j]; }).sort(function(a,b){ return a-b; }), med=srt[Math.floor(srt.length/2)];
      dcols=dcols.filter(function(j){ return Math.abs(drow[j]-med)<=45; });
      var lab=drow.slice(0,first).map(normLabel);
      if(cariKolom(lab,/^(nama|name|full name|nama lengkap)$/)<0 && dr>0) lab=(rows[dr-1]||[]).slice(0,first).map(normLabel);
      var cNama=cariKolom(lab,/^(full name|nama lengkap)$/); if(cNama<0) cNama=cariKolom(lab,/^(nama|name)$/);
      if(cNama<0) return;   // blok tanpa nama: piket, double check, dll.
      var cPendek=cariKolom(lab,/^(nama|name)$/), cNo=cariKolom(lab,/^no$/), cTim=cariKolom(lab,/^(team|tim)$/), cOut=cariKolom(lab,/^outlet$/);
      var end=bi+1<dateRows.length?dateRows[bi+1]-1:rows.length, last=null;
      for(var i=dr+1;i<end;i++){
        var r=rows[i]||[];
        if(last && r.slice(0,first).some(function(c){ return /^jobdesk$/i.test(txt(c)); })){
          dcols.forEach(function(j){ var t=txt(r[j]); if(t && last.byCol[j]) last.byCol[j].tugas=t; }); continue;
        }
        var nama=txt(r[cNama])||(cPendek>=0?txt(r[cPendek]):'');
        if(!nama){ last=null; continue; }
        if(cNo>=0 && !(typeof r[cNo]==='number' || /^\d+(\.0+)?$/.test(txt(r[cNo])))){ last=null; continue; }
        var person={ byCol:{} }, ada=0;
        dcols.forEach(function(j){ var kd=kodeTab[txt(r[j]).toUpperCase()], s=kd?(kd.jamMulai?{ jam:kd.jamMulai, selesai:kd.jamSelesai, label:kd.label }:{ kode:kd.kode, libur:kd.libur }):sel(r[j]); if(!s) return; ada++;
          var e={ nama:nama, namaPendek:cPendek>=0?txt(r[cPendek]):'', tim:cTim>=0?txt(r[cTim]):'', outlet:cOut>=0?txt(r[cOut]):'',
            tanggal:serialYmd(drow[j]), jamMulai:'', jamSelesai:'', keterangan:'', libur:false, tugas:'' };
          if(s.jam){ e.jamMulai=s.jam; e.jamSelesai=s.selesai||leg[s.jam]||addJam(s.jam,durasi); if(s.label) e.tugas=s.label; }
          else { e.keterangan=s.kode; e.libur=s.libur; }
          person.byCol[j]=e; out.push(e); });
        last=ada?person:null;
      }
    });
    return out;
  }

  // satu spreadsheet → entri dalam rentang tanggal; tab cadangan (old/duplikat/template/payroll/SheetN) dilewati.
  // Bila tanggal yang sama untuk orang yang sama muncul di beberapa tab, tab dengan tanggal paling baru yang menang.
  function parseBook(book, opt){
    opt=opt||{}; var from=opt.dari||'0000', to=opt.sampai||'9999', tabs=[], rentang={};
    Object.keys(book).forEach(function(name){
      if(SKIP_TAB.test(name)) return;
      var e=parseTab(book[name], opt); if(!e.length) return;
      var min='9999', max='0000'; e.forEach(function(x){ if(x.tanggal<min) min=x.tanggal; if(x.tanggal>max) max=x.tanggal; });
      rentang[name]=[min,max];
      if(max<from || min>to) return;
      tabs.push({ name:name, max:max, e:e });
    });
    tabs.sort(function(a,b){ return a.max<b.max?1:-1; });
    var seen={}, out=[];
    tabs.forEach(function(t){ t.e.forEach(function(x){ if(x.tanggal<from||x.tanggal>to) return; var k=x.nama.toLowerCase()+'|'+x.tanggal; if(seen[k]) return; seen[k]=1; x.tab=t.name; out.push(x); }); });
    return { entri:out, rentang:rentang };
  }

  // pencocokan nama sheet → akun karyawan
  function normNama(s){ return txt(s).toLowerCase().replace(/['`’]/g,'').replace(/[^a-z\s]/g,' ').replace(/\s+/g,' ').trim(); }
  function jarak(a,b){ var m=a.length, n=b.length, d=[], i, j; for(i=0;i<=m;i++){ d[i]=[i]; } for(j=0;j<=n;j++) d[0][j]=j;
    for(i=1;i<=m;i++) for(j=1;j<=n;j++) d[i][j]=Math.min(d[i-1][j]+1, d[i][j-1]+1, d[i-1][j-1]+(a[i-1]===b[j-1]?0:1)); return d[m][n]; }
  function buatPencocok(karyawan){
    var list=karyawan.map(function(k){ return { k:k, n:normNama(k.namaLengkap), t:normNama(k.namaLengkap).split(' ') }; }).filter(function(x){ return x.n; });
    var exact={}; list.forEach(function(x){ (exact[x.n]=exact[x.n]||[]).push(x); });
    function unik(c){ return c.length===1?c[0].k:null; }
    return function(nama, pendek){
      var n=normNama(nama); if(!n) return null;
      if(exact[n]) return exact[n].length===1?exact[n][0].k:null;
      var rapat=n.replace(/ /g,''), cr=list.filter(function(x){ return x.n.replace(/ /g,'')===rapat; }); if(cr.length===1) return cr[0].k;
      var t=n.split(' ');
      // nama di sheet terpotong/lebih pendek: semua kata cocok sebagai awalan kata di nama akun, berurutan
      var c=list.filter(function(x){ var j=0; for(var i=0;i<x.t.length && j<t.length;i++){ if(x.t[i].indexOf(t[j])===0) j++; } return j===t.length && t.length>=2; });
      if(c.length===1) return c[0].k;
      // nama akun lebih pendek dari nama di sheet
      c=list.filter(function(x){ var j=0; for(var i=0;i<t.length && j<x.t.length;i++){ if(t[i].indexOf(x.t[j])===0) j++; } return j===x.t.length && x.t.length>=2; });
      if(c.length===1) return c[0].k;
      // salah ketik kecil (Setiaji/Setyaji, Khoirunisa/Khoirunnisa): kemiripan ≥ 88% dan jelas paling mirip
      var best=null, b1=0, b2=0; list.forEach(function(x){ var a=x.n.replace(/ /g,''), sim=1-jarak(rapat,a)/Math.max(rapat.length,a.length); if(sim>b1){ b2=b1; b1=sim; best=x; } else if(sim>b2) b2=sim; });
      if(best && b1>=0.88 && b1-b2>=0.05) return best.k;
      if(t.length===1 && t[0].length>=4){ c=list.filter(function(x){ return x.t[0]===t[0]; }); if(c.length===1) return c[0].k; }
      return null;
    };
  }

  // legenda gabungan dari banyak buku (dipakai sebagai cadangan untuk sheet yang tidak punya legenda)
  function legendaBuku(book){ var m={}; Object.keys(book).forEach(function(n){ if(SKIP_TAB.test(n)) return; var l=legenda(book[n]); Object.keys(l).forEach(function(k){ if(!m[k]) m[k]=l[k]; }); }); return m; }
  root.JadwalParse={ legendaKode:legendaKode, legendaBuku:legendaBuku,  parseTab:parseTab, parseBook:parseBook, buatPencocok:buatPencocok, sel:sel, serialYmd:serialYmd };
})(typeof window!=='undefined'?window:globalThis);
