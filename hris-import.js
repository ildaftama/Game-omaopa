// Pemetaan sheet "Metavest Employees" (tab All Employee + tab per area untuk BPJS TK) ke data karyawan web.
// Logika murni tanpa Firebase, supaya bisa dicek dulu sebagai pratinjau sebelum ditulis.
(function(root){
  var MON={jan:0,januari:0,feb:1,februari:1,mar:2,maret:2,apr:3,april:3,mei:4,may:4,jun:5,juni:5,jul:6,juli:6,agu:7,agt:7,aug:7,agustus:7,sep:8,sept:8,september:8,okt:9,oct:9,oktober:9,nov:10,november:10,des:11,dec:11,desember:11};
  var CONTRACT_COLS=['1st Contract','2nd Contract','3rd Contract','4th Contract','5th Contract','6th Contract'];

  function pad(n){ return String(n).padStart(2,'0'); }
  function ymd(d){ return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); }
  function toYmd(v){
    if(v instanceof Date && !isNaN(v)) return ymd(new Date(v.getTime()+12*3600e3)); // geser setengah hari: hindari jatuh ke hari sebelumnya karena zona waktu
    if(typeof v==='number' && v>20000 && v<80000) return ymd(new Date(Math.round((v-25569)*864e5)+12*3600e3));
    var s=String(v==null?'':v).trim(); if(!s||s==='-') return '';
    var m=s.match(/^(\d{4})-(\d{2})-(\d{2})/); if(m) return m[1]+'-'+m[2]+'-'+m[3];
    m=s.match(/^(\d{1,2})[\s\-\/.]+([A-Za-z]+)[\s\-\/.]+(\d{2,4})$/);
    if(m){ var mo=MON[m[2].toLowerCase()]; if(mo!=null){ var y=+m[3]; if(y<100) y+=2000; return ymd(new Date(y,mo,+m[1])); } }
    return '';
  }
  function addDay(s){ var d=new Date(s+'T12:00:00'); d.setDate(d.getDate()+1); return ymd(d); }
  function norm(s){ return String(s==null?'':s).toLowerCase().replace(/\s+/g,' ').trim(); }
  function txt(v){ if(v==null) return ''; if(typeof v==='number') return Number.isInteger(v)?String(v):String(v).replace(/\.0+$/,''); return String(v).replace(/\s+/g,' ').trim(); }
  function fnv(s){ var h=0x811c9dc5; for(var i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,16777619)>>>0; } return h.toString(36); }
  function docIdFor(key){ return 'imp_'+fnv(key)+fnv(key.split('').reverse().join('')); }

  function headerIndex(rows, must){
    for(var i=0;i<Math.min(rows.length,10);i++){
      var h=(rows[i]||[]).map(function(x){ return txt(x); });
      if(must.every(function(m){ return h.indexOf(m)>=0; })) return i;
    }
    return -1;
  }
  function outletMatcher(outletNames){
    var list=(outletNames||[]).map(function(n){ var s=String(n).replace(/^Oma Opa Cakery\s*/i,'').trim(); return {s:s, n:norm(s)}; });
    return function(loc){
      var l=norm(loc); if(!l) return {name:'', ok:false};
      var hit=list.filter(function(o){ return o.n===l; })[0]
        || list.filter(function(o){ return o.n.indexOf(l)>=0; })[0]
        || list.filter(function(o){ return l.indexOf(o.n)>=0; })[0];
      return hit? {name:hit.s, ok:true} : {name:txt(loc), ok:false};
    };
  }
  function levelOf(division, position){
    var p=norm(position), d=norm(division);
    if(d==='general manager') return 'gm';
    if(/manager|manajer/.test(p)) return 'manajer';
    if(/supervisor|spv/.test(p)) return 'spv';
    return 'staff';
  }

  // sheets: { 'All Employee': rows2d, 'Office': rows2d, ... } ; rows2d = array baris berisi nilai sel
  function parse(sheets, outletNames, todayYmd){
    var all=sheets['All Employee'];
    if(!all) throw {message:'Tab "All Employee" tidak ada di file ini.'};
    var hi=headerIndex(all,['Name','Join','STATUS KARYAWAN']);
    if(hi<0) throw {message:'Kolom Name / Join / STATUS KARYAWAN tidak ditemukan di tab All Employee.'};
    var H=all[hi].map(function(x){ return txt(x); });
    function col(name){ return H.indexOf(name); }
    var idCol=['ID Karyawan','ID','Employee ID','NIP'].map(function(n){ return H.indexOf(n); }).filter(function(i){ return i>=0; })[0];
    function cell(r,name){ var i=col(name); return i<0?null:r[i]; }

    // BPJS TK hanya ada di tab per area
    var bpjs={};
    Object.keys(sheets).forEach(function(tab){
      if(tab==='All Employee') return;
      var rows=sheets[tab], h=headerIndex(rows,['BPJS TK','Name','Join']); if(h<0) return;
      var hh=rows[h].map(function(x){ return txt(x); }), ni=hh.indexOf('Name'), ji=hh.indexOf('Join'), bi=hh.indexOf('BPJS TK');
      rows.slice(h+1).forEach(function(r){ var n=txt(r[ni]); if(!n) return; var b=txt(r[bi]); if(!/^\d{6,}$/.test(b)) return; bpjs[norm(n)+'|'+toYmd(r[ji])]=b; });
    });

    var match=outletMatcher(outletNames), today=todayYmd||ymd(new Date());
    var items=[], seen={}, dupKeys=[];
    all.slice(hi+1).forEach(function(r){
      var name=txt(cell(r,'Name')); if(!name) return;
      var join=toYmd(cell(r,'Join'));
      var ends=CONTRACT_COLS.map(function(c){ return toYmd(cell(r,c)); }).filter(Boolean).sort();
      var riw=[], start=join;
      ends.forEach(function(e,i){ riw.push({ke:i+1, mulai:start||'', selesai:e}); start=addDay(e); });
      var last=riw[riw.length-1]||{};
      var st=txt(cell(r,'STATUS KARYAWAN')), aktif=norm(st)==='aktif';
      var loc=txt(cell(r,'Location')), om=match(loc);
      var div=txt(cell(r,'Division')), team=txt(cell(r,'Team')), pos=txt(cell(r,'Position'));
      var lvl=levelOf(div,pos);
      var legacy=norm(name)+'|'+join;
      if(seen[legacy]){ dupKeys.push(name); legacy+='|'+(seen[norm(name)+'|'+join]+1); }
      seen[norm(name)+'|'+join]=(seen[norm(name)+'|'+join]||0)+1;
      var empId=idCol!=null?txt(r[idCol]):'';
      var key=empId?('id:'+norm(empId)):legacy;
      var desc=txt(cell(r,'Description'));
      items.push({
        key:key, legacyKey:legacy, docId:docIdFor(key), nomorPegawai:empId, namaLengkap:name, aktif:aktif,
        outlet:om.name, outletOk:om.ok, sheetLocation:loc,
        divisi:div, subDivisi:team, posisi:lvl==='staff'?team:'', grade:(lvl==='staff' && pos && norm(pos)!=='staff')?pos:'',
        strukturalLevel:lvl, sheetPosition:pos,
        tanggalMasuk:join, kontrakJenis:'Kontrak', kontrakMulai:last.mulai||'', kontrakSelesai:last.selesai||'', kontrakKe:riw.length, riwayatKontrak:riw,
        statusKaryawan:st, statusTermination:txt(cell(r,'STATUS TERMINATION')), tanggalKeluar:aktif?'':toYmd(cell(r,'TANGGAL KELUAR')),
        alasanKeluar:aktif?'':desc, catatanSheet:aktif?desc:'',
        pengajuanPerpanjangan:txt(cell(r,'Pengajuan Perpanjangan kontrak')), keteranganKontrak:txt(cell(r,'Keterangan')),
        privyId:txt(cell(r,'PrivyID')).replace(/^-$/,''), bpjsTk:bpjs[norm(name)+'|'+join]||''
      });
    });

    // Tab daftar lain (mis. "Management", dibuat HRD 4 Des 2026): orang yang barisnya dipindah dari All Employee ke tab sendiri.
    // Tanpa ini mereka dianggap hilang dari sheet lalu dinonaktifkan. Dibaca hanya baris yang namanya TIDAK ada di All Employee.
    var namaAE={}; items.forEach(function(x){ namaAE[norm(x.namaLengkap)]=1; });
    var STATUS_VAL={'aktif':1,'tidak aktif':1,'nonaktif':1,'termination':1,'resign':1,'keluar':1};
    var tabLain=[];
    Object.keys(sheets).forEach(function(tab){
      if(tab==='All Employee') return;
      var rows=sheets[tab]; if(!rows||rows.length<2) return;
      var h=headerIndex(rows,['Name','Join']); if(h<0) return;
      var hh=rows[h].map(function(x){ return txt(x); }), ni=hh.indexOf('Name'), ji=hh.indexOf('Join');
      // blok kiri saja: tabel karyawan keluar di sebelah kanan dimulai dengan kolom "No" berikutnya
      var akhir=hh.length; for(var c=ni+1;c<hh.length;c++){ if(hh[c]==='No'||hh[c]==='Nama'){ akhir=c; break; } }
      function ci(nm){ var i=hh.indexOf(nm); return i>=0&&i<akhir?i:-1; }
      function ciAtas(nm){ for(var k=Math.max(0,h-2);k<=h;k++){ var i=(rows[k]||[]).map(function(x){ return txt(x); }).indexOf(nm); if(i>=0&&i<akhir) return i; } return -1; }
      var di=ci('Division'), ti=ci('Team'), li=ci('Location'), pi=ci('Position')>=0?ci('Position'):ci('Level'), dsi=ci('Description'), pvi=ciAtas('PrivyID'), bi=ci('BPJS TK');
      var kontrakI=CONTRACT_COLS.map(function(n){ return ci(n); }).filter(function(i){ return i>=0; });
      // kolom status: kolom di blok kiri yang isinya paling sering Aktif / Tidak Aktif / Termination
      var skor={}; rows.slice(h+1).forEach(function(r){ for(var c=0;c<akhir;c++){ if(STATUS_VAL[norm(r[c])]) skor[c]=(skor[c]||0)+1; } });
      var si=-1, best=0; Object.keys(skor).forEach(function(c){ if(skor[c]>best){ best=skor[c]; si=+c; } });
      if(si<0) return;
      rows.slice(h+1).forEach(function(r){
        var name=txt(r[ni]); if(!name || namaAE[norm(name)]) return;
        var join=toYmd(r[ji]); if(!join) return;
        var st=txt(r[si]); if(!STATUS_VAL[norm(st)]) return;
        var aktif=norm(st)==='aktif';
        var ends=kontrakI.map(function(i){ return toYmd(r[i]); }).filter(Boolean).sort();
        var riw=[], start=join; ends.forEach(function(e,i){ riw.push({ke:i+1, mulai:start||'', selesai:e}); start=addDay(e); });
        var last=riw[riw.length-1]||{};
        var loc=li>=0?txt(r[li]):'', om=match(loc), div=di>=0?txt(r[di]):'', team=ti>=0?txt(r[ti]):'', pos=pi>=0?txt(r[pi]):'';
        var lvl=levelOf(div,pos), legacy=norm(name)+'|'+join, desc=dsi>=0?txt(r[dsi]):'';
        namaAE[norm(name)]=1;
        var bp=bi>=0?txt(r[bi]):'';
        items.push({
          key:legacy, legacyKey:legacy, docId:docIdFor(legacy), nomorPegawai:'', namaLengkap:name, aktif:aktif,
          outlet:om.name, outletOk:om.ok, sheetLocation:loc,
          divisi:div, subDivisi:team, posisi:lvl==='staff'?team:'', grade:(lvl==='staff' && pos && norm(pos)!=='staff')?pos:'',
          strukturalLevel:lvl, sheetPosition:pos,
          tanggalMasuk:join, kontrakJenis:'Kontrak', kontrakMulai:last.mulai||'', kontrakSelesai:last.selesai||'', kontrakKe:riw.length, riwayatKontrak:riw,
          statusKaryawan:st, statusTermination:'', tanggalKeluar:'', alasanKeluar:aktif?'':desc, catatanSheet:aktif?desc:'',
          pengajuanPerpanjangan:'', keteranganKontrak:'',
          privyId:pvi>=0?txt(r[pvi]).replace(/^-$/,''):'', bpjsTk:/^\d{6,}$/.test(bp)?bp:(bpjs[norm(name)+'|'+join]||''), tabSheet:tab
        });
        tabLain.push(name+' ('+tab+')');
      });
    });

    var aktif=items.filter(function(x){ return x.aktif; });
    var unknownLoc={};
    aktif.forEach(function(x){ if(!x.outletOk) unknownLoc[x.sheetLocation||'(kosong)']=(unknownLoc[x.sheetLocation||'(kosong)']||0)+1; });
    return {
      items:items,
      stats:{
        total:items.length, aktif:aktif.length, nonaktif:items.length-aktif.length,
        lapsed:aktif.filter(function(x){ return x.kontrakSelesai && x.kontrakSelesai<today; }).length,
        noContract:aktif.filter(function(x){ return !x.kontrakSelesai; }).length,
        withBpjs:aktif.filter(function(x){ return x.bpjsTk; }).length,
        unknownLoc:unknownLoc, duplicates:dupKeys, tabLain:tabLain
      }
    };
  }

  // Cari dokumen tujuan tiap baris:
  // 1) dokumen yang dulu pernah dibuat dari sheet (cocok lewat importKey, termasuk kunci lama nama|tanggal masuk),
  // 2) akun yang sudah daftar sendiri dengan nama sama persis (unik di kedua sisi),
  // 3) selain itu dokumen baru "imp_…".
  function linkAccounts(items, accounts){
    var byKey={}, byName={}, sheetCount={};
    items.forEach(function(it){ var n=norm(it.namaLengkap); sheetCount[n]=(sheetCount[n]||0)+1; });
    (accounts||[]).forEach(function(a){
      if(!a || !a.id || a.isDummy) return;
      if(a.importKey){ byKey[a.importKey]=a; return; }
      if(String(a.id).indexOf('imp_')===0) return;
      var n=norm(a.namaLengkap); (byName[n]=byName[n]||[]).push(a);
    });
    var linked=0, used={};
    items.forEach(function(it){
      var prev=byKey[it.key]||byKey[it.legacyKey];
      if(prev){ it.docId=prev.id; it.existing=true; it.linkedAccount=String(prev.id).indexOf('imp_')!==0; used[prev.id]=1; if(it.linkedAccount) linked++; return; }
      var n=norm(it.namaLengkap), c=byName[n];
      if(c && c.length===1 && sheetCount[n]===1 && !used[c[0].id]){ it.docId=c[0].id; it.existing=true; it.linkedAccount=true; used[c[0].id]=1; linked++; }
    });
    var unmatched=(accounts||[]).filter(function(a){ return a && a.id && !a.importKey && String(a.id).indexOf('imp_')!==0 && !a.isDummy && !used[a.id]; });
    return { linked:linked, unmatched:unmatched };
  }

  // isi dokumen karyawan (data dasar) dan karyawanHR (data HR) untuk satu baris sheet
  function payloadOf(it){
    var s=function(v){ return v==null?'':String(v); };
    // strukturalLevel tidak lagi dari sheet: jabatan/otoritas diatur lewat Peran di HRD (karyawan tanpa peran = Karyawan/staff)
    var basic={ namaLengkap:s(it.namaLengkap), divisi:s(it.divisi), subDivisi:s(it.subDivisi), posisi:s(it.posisi),
      approvalStatus:'approved', active:!!it.aktif, source:'sheet', importKey:s(it.key), sheetMissing:false };
    if(it.outlet) basic.outlet=s(it.outlet);
    if(it.nomorPegawai) basic.nomorPegawai=s(it.nomorPegawai);
    var hr={ divisi:basic.divisi, subDivisi:basic.subDivisi, posisi:basic.posisi, grade:s(it.grade),
      tanggalMasuk:s(it.tanggalMasuk), kontrakJenis:s(it.kontrakJenis), kontrakMulai:s(it.kontrakMulai), kontrakSelesai:s(it.kontrakSelesai), kontrakKe:Number(it.kontrakKe)||0,
      riwayatKontrak:(it.riwayatKontrak||[]).map(function(k){ return {ke:Number(k.ke)||0, mulai:s(k.mulai), selesai:s(k.selesai)}; }),
      statusKaryawan:s(it.statusKaryawan), statusTermination:s(it.statusTermination), tanggalKeluar:s(it.tanggalKeluar), alasanKeluar:s(it.alasanKeluar),
      catatanSheet:s(it.catatanSheet), pengajuanPerpanjangan:s(it.pengajuanPerpanjangan), keteranganKontrak:s(it.keteranganKontrak),
      bpjsTk:s(it.bpjsTk), privyId:s(it.privyId), sheetLocation:s(it.sheetLocation), sheetPosition:s(it.sheetPosition), outletDariSheet:!!it.outlet, nomorDariSheet:!!it.nomorPegawai };
    return { basic:basic, hr:hr };
  }

  // struktur organisasi gabungan: divisi -> sub-divisi (tim) -> posisi
  function orgFrom(items, current){
    var org={ divisi:(current&&current.divisi||[]).slice(), subDivisi:Object.assign({},current&&current.subDivisi), posisi:Object.assign({},current&&current.posisi), posisiKode:Object.assign({},current&&current.posisiKode) };
    items.forEach(function(it){
      if(!it.aktif || !it.divisi || it.strukturalLevel==='gm') return;
      if(org.divisi.indexOf(it.divisi)<0) org.divisi.push(it.divisi);
      if(!it.subDivisi) return;
      var subs=org.subDivisi[it.divisi]=(org.subDivisi[it.divisi]||[]).slice(); if(subs.indexOf(it.subDivisi)<0) subs.push(it.subDivisi);
      if(!it.posisi) return;
      var pk=it.divisi+'::'+it.subDivisi, ps=org.posisi[pk]=(org.posisi[pk]||[]).slice(); if(ps.indexOf(it.posisi)<0) ps.push(it.posisi);
    });
    return org;
  }

  root.HrisImport={ parse:parse, linkAccounts:linkAccounts, payloadOf:payloadOf, orgFrom:orgFrom, toYmd:toYmd, norm:norm };
})(typeof window!=='undefined'?window:globalThis);
