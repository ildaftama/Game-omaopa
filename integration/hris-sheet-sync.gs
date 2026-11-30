// FILE HASIL BUILD — jangan diedit langsung. Sumber: hris-import.js + integration/hris-sheet-sync.part.gs

/* =====================================================================
   Sinkron Karyawan dari Sheet → web HRIS (omaopa.fun/hrd.html)
   ---------------------------------------------------------------------
   Dipasang sebagai project Apps Script terpisah di akun Google pemilik
   project Firebase oma-opa-game. Skrip hanya MEMBACA sheet (izin
   spreadsheets.readonly) dan menulis ke Firestore memakai izin akun itu.

   Script property wajib : SHEET_ID  (id sheet "Metavest Employees")
   Fungsi untuk dijalankan manual dari editor:
     cekKoneksi      – uji baca sheet & Firestore, tidak menulis apa pun
     sinkronKaryawan – sinkron sekali sekarang (juga dipanggil pemicu)
     pasangSinkron   – pasang pemicu tiap 5 menit
     hapusSinkron    – lepas pemicu
     sinkronPenuh    – tulis ulang semua baris (kalau data web perlu disegarkan total)
   ===================================================================== */
var PROJECT = 'oma-opa-game';
var FS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents';
var OUTLETS_URL = 'https://omaopa.fun/outlets-data.js';
var MIN_RATIO = 0.9;   // berhenti kalau jumlah baris turun lebih dari 10%

function props_() { return PropertiesService.getScriptProperties(); }

function sinkronKaryawan() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try { return jalankan_(false); } finally { lock.releaseLock(); }
}

function sinkronPenuh() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { props_().deleteProperty('hashSheet'); return jalankan_(true); } finally { lock.releaseLock(); }
}

function pasangSinkron() {
  hapusSinkron();
  ScriptApp.newTrigger('sinkronKaryawan').timeBased().everyMinutes(5).create();
  Logger.log('Pemicu terpasang: sinkronKaryawan tiap 5 menit.');
}

function hapusSinkron() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sinkronKaryawan') ScriptApp.deleteTrigger(t);
  });
}

function cekKoneksi() {
  var id = props_().getProperty('SHEET_ID');
  if (!id) throw new Error('Isi dulu script property SHEET_ID (Project Settings → Script Properties).');
  var sheets = bacaSheet_(id);
  Logger.log('Sheet terbaca: tab All Employee berisi ' + sheets['All Employee'].length + ' baris, ' + (Object.keys(sheets).length - 1) + ' tab area untuk BPJS.');
  var j = getJson_(FS + '/karyawan?pageSize=1&mask.fieldPaths=namaLengkap');
  Logger.log('Firestore terbaca: ' + ((j.documents || []).length ? 'koleksi karyawan bisa diakses.' : 'koleksi karyawan masih kosong, tapi akses berhasil.'));
  Logger.log('Semua beres. Lanjut jalankan sinkronKaryawan, lalu pasangSinkron.');
}

// ---------------------------------------------------------------- inti
function jalankan_(force) {
  var started = new Date();
  try {
    var sheetId = props_().getProperty('SHEET_ID');
    if (!sheetId) throw new Error('Script property SHEET_ID belum diisi.');
    var sheets = bacaSheet_(sheetId);
    var digest = hash_(JSON.stringify(sheets));
    if (!force && digest === props_().getProperty('hashSheet')) {
      tulisStatus_({ changedNow: false });
      return { changed: 0, skipped: true };
    }

    var res = HrisImport.parse(sheets, ambilOutlet_());
    var prevCount = Number(props_().getProperty('jumlahBaris') || 0);
    if (!force && prevCount && res.items.length < prevCount * MIN_RATIO) {
      throw new Error('Jumlah baris di sheet turun dari ' + prevCount + ' ke ' + res.items.length +
        '. Sinkron dihentikan supaya karyawan di web tidak ikut dinonaktifkan. Periksa sheet, lalu jalankan sinkronPenuh kalau memang benar.');
    }

    var peta = bacaPeta_();
    var perluCari = res.items.some(function (it) { return !peta[it.key] && !peta[it.legacyKey]; });
    if (perluCari) {
      HrisImport.linkAccounts(res.items, daftarKaryawan_());
    } else {
      res.items.forEach(function (it) { var p = peta[it.key] || peta[it.legacyKey]; it.docId = p[0]; it.existing = true; });
    }

    // karyawan yang dihapus permanen oleh Master di web: jangan dibuat lagi
    var nisan = bacaNisan_(), nisanKey = {}, nDihapus = 0, nAktifDihapus = 0;
    Object.keys(nisan).forEach(function (id) { if (nisan[id] && nisan[id].k) nisanKey[nisan[id].k] = 1; });

    var writes = [], changed = 0, petaBaru = {}, legacyKeys = {};
    res.items.forEach(function (it) {
      legacyKeys[it.legacyKey] = 1;
      if (nisan[it.docId] || nisanKey[it.key] || nisanKey[it.legacyKey]) {
        petaBaru[it.key] = [it.docId, 'dihapus']; nDihapus++; if (it.aktif) nAktifDihapus++;
        return;
      }
      var p = HrisImport.payloadOf(it), h = hash_(JSON.stringify(p));
      var old = peta[it.key] || peta[it.legacyKey];
      petaBaru[it.key] = [it.docId, h];
      if (!force && old && old[1] === h && old[0] === it.docId) return;
      changed++;
      writes.push(tulisDok_('karyawan', it.docId, p.basic, it.existing ? { sheetMissing: false } : { phone: '', fotoProfil: '', sheetMissing: false }, it.existing ? ['updatedAt'] : ['updatedAt', 'registeredAt']));
      writes.push(tulisDok_('karyawanHR', it.docId, p.hr, null, ['updatedAt', 'syncedAt']));
    });

    var hilang = Object.keys(peta).filter(function (k) { return !petaBaru[k] && !legacyKeys[k] && !nisan[peta[k][0]]; });
    hilang.forEach(function (k) {
      writes.push(tulisDok_('karyawan', peta[k][0], { active: false, sheetMissing: true }, null, ['updatedAt']));
    });

    if (changed) {
      var orgCur = bacaOrg_(), orgNew = HrisImport.orgFrom(res.items, orgCur);
      if (JSON.stringify(orgNew) !== JSON.stringify(orgCur)) writes.push(tulisDok_('settings', 'orgStructure', orgNew, null, ['updatedAt']));
    }

    commit_(writes);
    simpanPeta_(petaBaru);
    props_().setProperty('hashSheet', digest);
    props_().setProperty('jumlahBaris', String(res.items.length));
    tulisStatus_({ changedNow: changed > 0 || hilang.length > 0, changed: changed, total: res.items.length - nDihapus, aktif: res.stats.aktif - nAktifDihapus, deactivated: hilang.length, error: '' });
    Logger.log('Sinkron selesai: ' + changed + ' karyawan diperbarui, ' + hilang.length + ' dinonaktifkan (hilang dari sheet), total ' + res.items.length + '.');
    return { changed: changed, deactivated: hilang.length, total: res.items.length };
  } catch (e) {
    try { tulisStatus_({ changedNow: false, error: String(e && e.message || e) }); } catch (e2) {}
    throw e;
  }
}

// Dibaca lewat Sheets API (izin spreadsheets.readonly cukup) — SpreadsheetApp.openById menuntut izin edit penuh.
// Tanggal datang sebagai nomor seri (sama seperti Excel), dipetakan toYmd di hris-import.js.
function bacaSheet_(sheetId) {
  var base = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(sheetId);
  var meta = sheetsJson_(base + '?fields=sheets.properties.title');
  var titles = (meta.sheets || []).map(function (s) { return s.properties.title; });
  if (titles.indexOf('All Employee') < 0) throw new Error('Tab "All Employee" tidak ditemukan di sheet.');
  var url = base + '/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&majorDimension=ROWS' +
    titles.map(function (t) { return '&ranges=' + encodeURIComponent("'" + t.replace(/'/g, "''") + "'"); }).join('');
  var res = sheetsJson_(url), out = {};
  (res.valueRanges || []).forEach(function (vr, i) {
    var name = titles[i], rows = vr.values || [];
    if (rows.length < 2) return;
    var flat = rows.slice(0, 6).map(function (r) { return r.map(String).join('|'); }).join('|');
    if (name !== 'All Employee' && flat.indexOf('BPJS TK') < 0) return;   // tab per area dipakai hanya untuk BPJS TK
    var w = 0; rows.forEach(function (r) { if (r.length > w) w = r.length; });
    out[name] = rows.map(function (r) { var x = r.slice(); while (x.length < w) x.push(''); return x; });
  });
  if (!out['All Employee']) throw new Error('Tab "All Employee" kosong.');
  return out;
}

function sheetsJson_(url) {
  var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
  var code = r.getResponseCode();
  if (code < 200 || code >= 300) throw new Error('Sheet tidak bisa dibaca (' + code + '): ' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText());
}

function bacaNisan_() {
  var r = fetch_(FS + '/settings/karyawanDihapus', { method: 'get' });
  if (r.getResponseCode() === 404) return {};
  var d = cek_(r), f = d.fields || {};
  return dariFs_(f.ids) || {};
}

function ambilOutlet_() {
  var names = [];
  try {
    var js = UrlFetchApp.fetch(OUTLETS_URL, { muteHttpExceptions: true }).getContentText();
    var re = /name:\s*"([^"]+)"/g, m;
    while ((m = re.exec(js))) names.push(m[1]);
  } catch (e) {}
  try {
    var j = getJson_(FS + '/outlets?pageSize=300&mask.fieldPaths=name&mask.fieldPaths=active');
    (j.documents || []).forEach(function (d) {
      var f = d.fields || {};
      if (f.active && f.active.booleanValue === false) return;
      var n = str_(f.name); if (n) names.push(n);
    });
  } catch (e) {}
  return names;
}

function daftarKaryawan_() {
  var out = [], token = '';
  do {
    var url = FS + '/karyawan?pageSize=300&mask.fieldPaths=namaLengkap&mask.fieldPaths=importKey&mask.fieldPaths=isDummy' + (token ? '&pageToken=' + encodeURIComponent(token) : '');
    var j = getJson_(url);
    (j.documents || []).forEach(function (d) {
      var f = d.fields || {};
      out.push({ id: d.name.split('/').pop(), namaLengkap: str_(f.namaLengkap), importKey: str_(f.importKey), isDummy: !!(f.isDummy && f.isDummy.booleanValue) });
    });
    token = j.nextPageToken || '';
  } while (token);
  return out;
}

function bacaOrg_() {
  var r = fetch_(FS + '/settings/orgStructure', { method: 'get' });
  if (r.getResponseCode() === 404) return { divisi: [], subDivisi: {}, posisi: {}, posisiKode: {} };
  var d = cek_(r), f = d.fields || {};
  return { divisi: dariFs_(f.divisi) || [], subDivisi: dariFs_(f.subDivisi) || {}, posisi: dariFs_(f.posisi) || {}, posisiKode: dariFs_(f.posisiKode) || {} };
}

function tulisStatus_(o) {
  var fields = { error: o.error || '' };
  ['changed', 'total', 'aktif', 'deactivated'].forEach(function (k) { if (o[k] != null) fields[k] = o[k]; });
  commit_([tulisDok_('settings', 'hrisSheetSync', fields, null, o.changedNow ? ['lastRunAt', 'lastChangeAt'] : ['lastRunAt'])]);
}

// ---------------------------------------------------------------- Firestore REST
function tulisDok_(col, id, fields, extra, serverTimes) {
  var all = Object.assign({}, fields, extra || {});
  return {
    update: { name: 'projects/' + PROJECT + '/databases/(default)/documents/' + col + '/' + id, fields: keFs_(all) },
    updateMask: { fieldPaths: Object.keys(all) },
    updateTransforms: (serverTimes || []).map(function (f) { return { fieldPath: f, setToServerValue: 'REQUEST_TIME' }; })
  };
}

function commit_(writes) {
  for (var i = 0; i < writes.length; i += 400) {
    cek_(fetch_(FS + ':commit', { method: 'post', contentType: 'application/json', payload: JSON.stringify({ writes: writes.slice(i, i + 400) }) }));
  }
}

function fetch_(url, opt) {
  opt = opt || {};
  opt.muteHttpExceptions = true;
  opt.headers = Object.assign({ Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': PROJECT }, opt.headers || {});
  return UrlFetchApp.fetch(url, opt);
}
function getJson_(url) { return cek_(fetch_(url, { method: 'get' })); }
function cek_(r) {
  var code = r.getResponseCode();
  if (code < 200 || code >= 300) throw new Error('Firestore menolak (' + code + '): ' + r.getContentText().slice(0, 400));
  var t = r.getContentText(); return t ? JSON.parse(t) : {};
}

function keFs_(obj) { var f = {}; Object.keys(obj).forEach(function (k) { f[k] = nilaiFs_(obj[k]); }); return f; }
function nilaiFs_(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(nilaiFs_) } };
  if (typeof v === 'object') return { mapValue: { fields: keFs_(v) } };
  return { stringValue: String(v) };
}
function dariFs_(v) {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dariFs_);
  if ('mapValue' in v) { var o = {}, f = v.mapValue.fields || {}; Object.keys(f).forEach(function (k) { o[k] = dariFs_(f[k]); }); return o; }
  return undefined;
}
function str_(v) { return v && 'stringValue' in v ? v.stringValue : ''; }

// ---------------------------------------------------------------- peta baris → dokumen (disimpan di script properties, dipecah per 8 KB)
function bacaPeta_() {
  var n = Number(props_().getProperty('peta_n') || 0), s = '';
  for (var i = 0; i < n; i++) s += props_().getProperty('peta_' + i) || '';
  try { return s ? JSON.parse(s) : {}; } catch (e) { return {}; }
}
function simpanPeta_(peta) {
  var s = JSON.stringify(peta), parts = [];
  for (var i = 0; i < s.length; i += 8000) parts.push(s.slice(i, i + 8000));
  var old = Number(props_().getProperty('peta_n') || 0), set = {};
  parts.forEach(function (p, i) { set['peta_' + i] = p; });
  set.peta_n = String(parts.length);
  props_().setProperties(set);
  for (var j = parts.length; j < old; j++) props_().deleteProperty('peta_' + j);
}

function hash_(s) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8)).slice(0, 22);
}


// ===== Pemetaan sheet → data karyawan (salinan hris-import.js) =====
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
        unknownLoc:unknownLoc, duplicates:dupKeys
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
    var basic={ namaLengkap:s(it.namaLengkap), divisi:s(it.divisi), subDivisi:s(it.subDivisi), posisi:s(it.posisi), strukturalLevel:s(it.strukturalLevel)||'staff',
      approvalStatus:'approved', active:!!it.aktif, source:'sheet', importKey:s(it.key), sheetMissing:false };
    if(it.outlet) basic.outlet=s(it.outlet);
    if(it.nomorPegawai) basic.nomorPegawai=s(it.nomorPegawai);
    var hr={ divisi:basic.divisi, subDivisi:basic.subDivisi, posisi:basic.posisi, strukturalLevel:basic.strukturalLevel, grade:s(it.grade),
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
