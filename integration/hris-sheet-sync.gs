// FILE HASIL BUILD — jangan diedit langsung. Sumber: integration/hris-sheet-sync.part.gs, integration/jadwal-sync.part.gs, hris-import.js, integration/jadwal-parse.js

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

// Cek tanpa menulis apa pun: siapa saja yang dibaca dari tab selain All Employee (mis. tab Management).
function cekTabLain() {
  var res = HrisImport.parse(bacaSheet_(props_().getProperty('SHEET_ID')), ambilOutlet_());
  Logger.log('Total baris: ' + res.items.length + ', aktif: ' + res.stats.aktif);
  Logger.log('Dari tab lain (' + res.stats.tabLain.length + '): ' + res.stats.tabLain.join(', '));
  return res.stats.tabLain;
}

// Sinkron biasa (hanya baris berubah) tapi abaikan sidik sheet, dipakai sesudah kode diperbarui.
function sinkronSekarang() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { props_().deleteProperty('hashSheet'); return jalankan_(false); } finally { lock.releaseLock(); }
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

    // data karyawan yang dipindah ke akun lain (mis. pemisahan akun Master & GM): tulis ke dokumen barunya
    var pindah = bacaPindah_(), statusManual = bacaStatusManual_(), kontrakWeb = bacaKontrakWeb_();
    res.items.forEach(function (it) { if (it.docId && pindah[it.docId]) it.docId = pindah[it.docId]; });
    Object.keys(peta).forEach(function (k) { if (pindah[peta[k][0]]) peta[k][0] = pindah[peta[k][0]]; });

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
      var p = HrisImport.payloadOf(it);
      if (statusManual[it.docId] === true || statusManual[it.docId] === false) p.basic.active = statusManual[it.docId];   // keputusan HRD di web menang atas kolom status sheet
      if (kontrakWeb[it.docId]) KOLOM_KONTRAK_.forEach(function (k) { delete p.hr[k]; });   // kontrak yang diubah / diperpanjang dari web menang atas sheet
      var h = hash_(JSON.stringify(p));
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

function bacaStatusManual_() {
  var r = fetch_(FS + '/settings/karyawanStatusManual', { method: 'get' });
  if (r.getResponseCode() === 404) return {};
  var d = cek_(r), f = d.fields || {};
  return dariFs_(f.ids) || {};
}
var KOLOM_KONTRAK_ = ['kontrakJenis', 'kontrakMulai', 'kontrakSelesai', 'kontrakKe', 'riwayatKontrak'];
function bacaKontrakWeb_() {
  var r = fetch_(FS + '/settings/kontrakWeb', { method: 'get' });
  if (r.getResponseCode() === 404) return {};
  var d = cek_(r), f = d.fields || {};
  return dariFs_(f.ids) || {};
}
function bacaPindah_() {
  var r = fetch_(FS + '/settings/karyawanPindah', { method: 'get' });
  if (r.getResponseCode() === 404) return {};
  var d = cek_(r), f = d.fields || {};
  return dariFs_(f.ids) || {};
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


/* =====================================================================
   Sinkron Jadwal Kerja dari sheet → koleksi jadwal (dibaca halaman Tim & HRD)
   Sumber sheet diatur dari web: hrd.html › Pengaturan › Sumber jadwal (dokumen settings/jadwalSumber).
   Skrip hanya MEMBACA sheet jadwal. Fungsi:
     sinkronJadwal        – sinkron sekali (juga dipanggil pemicu)
     sinkronJadwalPenuh   – paksa baca ulang semua tab
     pasangSinkronJadwal  – pemicu tiap 10 menit
   ===================================================================== */
var JADWAL_MUNDUR = 35, JADWAL_MAJU = 62;   // rentang hari yang disinkronkan di sekitar hari ini

function sinkronJadwal() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try { return jalankanJadwal_(false); } finally { lock.releaseLock(); }
}
function sinkronJadwalPenuh() {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try { props_().deleteProperty('jadwalHash'); return jalankanJadwal_(true); } finally { lock.releaseLock(); }
}
function pasangSinkronJadwal() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sinkronJadwal') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('sinkronJadwal').timeBased().everyMinutes(10).create();
  Logger.log('Pemicu terpasang: sinkronJadwal tiap 10 menit.');
}

function ymdJkt_(d) { return Utilities.formatDate(d, 'Asia/Jakarta', 'yyyy-MM-dd'); }
function geserHari_(ymd, n) { var d = new Date(ymd + 'T12:00:00+07:00'); d.setDate(d.getDate() + n); return ymdJkt_(d); }

function jalankanJadwal_(force) {
  try {
    var cfg = bacaJadwalSumber_();
    var today = ymdJkt_(new Date()), dari = geserHari_(today, -JADWAL_MUNDUR), sampai = geserHari_(today, JADWAL_MAJU);
    var sumber = (cfg.sumber || []).filter(function (s) { return s && s.aktif !== false && s.sheetId; });

    // 1. baca semua sheet (tab yang jelas di luar rentang tidak diunduh lagi)
    var books = [], laporan = [];
    sumber.forEach(function (s) {
      try { books.push({ s: s, book: bacaBukuJadwal_(s.sheetId, dari, sampai, force) }); }
      catch (e) { laporan.push({ nama: s.nama || '', error: String(e.message || e).slice(0, 200) }); }
    });
    var legenda = {}; books.forEach(function (b) { var l = JadwalParse.legendaBuku(b.book); Object.keys(l).forEach(function (k) { if (!legenda[k]) legenda[k] = l[k]; }); });

    var digest = hash_(JSON.stringify([today, cfg, books.map(function (b) { return b.book; })]));
    var lastFull = Number(props_().getProperty('jadwalFullAt') || 0);
    // Hemat Firestore (owner 2026-12-04): sebelumnya setiap run membaca SEMUA jadwal di rentang (~8.600 dok)
    // karena sidik sheet hampir selalu berubah -> ±1,2 juta reads/hari. Sekarang yang dibaca hanya tanggal
    // yang isinya berubah (sidik per tanggal), dan pembacaan penuh paling sering tiap 6 jam.
    if (!force && digest === props_().getProperty('jadwalHash') && Date.now() - lastFull < 6 * 3600e3) {
      tulisJadwalStatus_({ changedNow: false });
      return { skipped: true };
    }

    // 2. karyawan aktif + lokasi dari data HR
    var kar = daftarKaryawanJadwal_(), cocok = JadwalParse.buatPencocok(kar), alias = cfg.alias || {}, byId = {};
    kar.forEach(function (k) { byId[k.id] = k; });
    function cari(nama, pendek) {
      var a = alias[String(nama).toLowerCase().trim()];
      if (a === '-') return null;              // ditandai "abaikan" oleh HRD
      if (a && byId[a]) return byId[a];
      return cocok(nama, pendek);
    }

    // 3. jadwal yang diinginkan
    var mau = {};
    books.forEach(function (b) {
      var r = JadwalParse.parseBook(b.book, { dari: dari, sampai: sampai, legendaBawaan: legenda, durasiJam: b.s.durasiJam || 8 });
      // "hanya nama" (mis. sheet CS bersama tim lain): ambil baris yang namanya disebut saja
      var hanya = String(b.s.hanya || '').toLowerCase().split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      if (hanya.length) r.entri = r.entri.filter(function (e) { var n = String(e.nama || '').toLowerCase(); return hanya.some(function (h) { return n.indexOf(h) >= 0; }); });
      var orang = {}, cocokN = 0, tidak = [];
      r.entri.forEach(function (e) {
        if (!(e.nama in orang)) { var k = cari(e.nama, e.namaPendek); orang[e.nama] = k; if (k) cocokN++; else tidak.push({ nama: e.nama, info: e.outlet || e.tim || '' }); }
        var k2 = orang[e.nama]; if (!k2) return;
        var id = k2.id + '_' + e.tanggal;
        mau[id] = { karyawanUid: k2.id, tanggal: e.tanggal, jamMulai: e.jamMulai, jamSelesai: e.jamSelesai, keterangan: e.keterangan, libur: !!e.libur,
          tugas: e.tugas || '', sumber: b.s.nama || '', divisi: k2.divisi || '', subDivisi: k2.subDivisi || '', outlet: k2.outlet || '', source: 'sheet' };
      });
      laporan.push({ nama: b.s.nama || '', orang: Object.keys(orang).length, cocok: cocokN, tidakCocok: tidak.slice(0, 60), entri: r.entri.length });
    });
    // 4. jadwal Office bawaan (Senin–Jumat 08.00–17.00) untuk yang tidak punya jadwal di sheet pada hari itu
    var of = cfg.office || {};
    if (of.aktif !== false) {
      var kata = String(of.kataLokasi || 'office').toLowerCase(), hari = of.hari || [1, 2, 3, 4, 5], nOffice = 0;
      kar.forEach(function (k) {
        var lok = String(k.lokasi || k.outlet || '').toLowerCase(); if (lok.indexOf(kata) < 0) return; nOffice++;
        for (var t = dari; t <= sampai; t = geserHari_(t, 1)) {
          var dow = new Date(t + 'T12:00:00+07:00').getDay(), id = k.id + '_' + t;
          if (mau[id] || hari.indexOf(dow) < 0) continue;
          mau[id] = { karyawanUid: k.id, tanggal: t, jamMulai: of.jamMulai || '08:00', jamSelesai: of.jamSelesai || '17:00', keterangan: '', libur: false, tugas: '',
            sumber: 'Office', divisi: k.divisi || '', subDivisi: k.subDivisi || '', outlet: k.outlet || '', source: 'sheet' };
        }
      });
      laporan.push({ nama: 'Office (Senin–Jumat ' + (of.jamMulai || '08:00') + '–' + (of.jamSelesai || '17:00') + ')', orang: nOffice, cocok: nOffice, tidakCocok: [], entri: 0 });
    }

    // 5. bandingkan dengan isi Firestore, tulis yang berubah, hapus jadwal-sheet yang sudah tidak ada
    var KOLOM = ['karyawanUid', 'tanggal', 'jamMulai', 'jamSelesai', 'keterangan', 'libur', 'tugas', 'sumber', 'divisi', 'subDivisi', 'outlet', 'source'];
    function capOf(m) { return hash_(JSON.stringify(KOLOM.map(function (c) { return m[c] == null ? (c === 'libur' ? false : '') : m[c]; }))); }
    var caps = {}, perTgl = {};
    Object.keys(mau).sort().forEach(function (id) { var c = caps[id] = capOf(mau[id]), t = mau[id].tanggal; (perTgl[t] = perTgl[t] || []).push(id + ':' + c); });
    var tglHash = {}; Object.keys(perTgl).forEach(function (t) { tglHash[t] = hash_(perTgl[t].join('|')).slice(0, 10); });
    var lamaTgl = {}; try { lamaTgl = JSON.parse(props_().getProperty('jadwalTglHash') || '{}'); } catch (e) {}
    var penuh = force || Date.now() - lastFull >= 6 * 3600e3 || !Object.keys(lamaTgl).length;
    var berubah = [];
    if (!penuh) for (var t = dari; t <= sampai; t = geserHari_(t, 1)) if ((tglHash[t] || '') !== (lamaTgl[t] || '')) berubah.push(t);
    if (!penuh && !berubah.length) {
      props_().setProperty('jadwalHash', digest);
      tulisJadwalStatus_({ changedNow: false });
      return { skipped: true, alasan: 'isi jadwal per tanggal tidak berubah' };
    }
    var cakup = penuh ? null : {}; if (!penuh) berubah.forEach(function (t) { cakup[t] = 1; });
    var ada = penuh ? bacaJadwalRentang_(dari, sampai) : bacaJadwalTanggal_(berubah), writes = [], ubah = 0, hapus = 0, gagal = {};
    laporan.forEach(function (l) { if (l.error) gagal[l.nama] = 1; });
    var webDipertahankan = 0;
    Object.keys(mau).forEach(function (id) {
      var m = mau[id], e = ada[id];
      if (cakup && !cakup[m.tanggal]) return;      // tanggal ini tidak berubah sejak run terakhir
      // cap = sidik jadwal sel ini di sheet (sama persis dengan capJadwal di functions/index.js)
      var cap = caps[id];
      if (e && e.source === 'web') {
        // diedit atasan di web: dipertahankan selama sel di sheet belum berubah sejak diedit; kalau sheet berubah, sheet yang menang
        if ((e.sheetHashSaatEdit || '') === cap) { webDipertahankan++; return; }
      } else if (e && e.sheetHash === cap && KOLOM.every(function (c) { return String(e[c] == null ? '' : e[c]) === String(m[c]); })) return;
      ubah++; writes.push(tulisDok_('jadwal', id, Object.assign({}, m, { sheetHash: cap }), { createdBy: 'sheet-sync' }, ['updatedAt']));
    });
    Object.keys(ada).forEach(function (id) {
      if (mau[id] || ada[id].source !== 'sheet') return;
      if (gagal[ada[id].sumber]) return;             // sheet sumbernya gagal dibaca: jangan hapus apa pun darinya
      hapus++; writes.push({ delete: 'projects/' + PROJECT + '/databases/(default)/documents/jadwal/' + id });
    });
    commit_(writes);
    props_().setProperty('jadwalHash', digest);
    props_().setProperty('jadwalTglHash', JSON.stringify(tglHash));
    if (penuh) props_().setProperty('jadwalFullAt', String(Date.now()));
    tulisJadwalStatus_({ changedNow: ubah + hapus > 0, ubah: ubah, hapus: hapus, total: Object.keys(mau).length, dari: dari, sampai: sampai, laporan: laporan });
    Logger.log('Sinkron jadwal: ' + Object.keys(mau).length + ' jadwal (' + dari + ' s.d. ' + sampai + '), ' + (penuh ? 'cek penuh' : berubah.length + ' tanggal berubah') + ', ' + ubah + ' diperbarui, ' + hapus + ' dihapus.');
    return { total: Object.keys(mau).length, ubah: ubah, hapus: hapus, laporan: laporan };
  } catch (e) {
    try { tulisJadwalStatus_({ changedNow: false, error: String(e && e.message || e) }); } catch (e2) {}
    throw e;
  }
}

function bacaJadwalSumber_() {
  var r = fetch_(FS + '/settings/jadwalSumber', { method: 'get' });
  if (r.getResponseCode() === 404) return {};
  var f = (cek_(r).fields) || {};
  return { sumber: dariFs_(f.sumber) || [], office: dariFs_(f.office) || {}, alias: dariFs_(f.alias) || {} };
}

// unduh tab-tab sebuah sheet jadwal; rentang tanggal tiap tab diingat supaya tab lama tidak diunduh tiap kali
function bacaBukuJadwal_(sheetId, dari, sampai, force) {
  var base = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(sheetId);
  var meta = sheetsJson_(base + '?fields=sheets.properties.title');
  var titles = (meta.sheets || []).map(function (s) { return s.properties.title; });
  var key = 'tabJadwal_' + hash_(sheetId), ingat = {};
  try { ingat = JSON.parse(props_().getProperty(key) || '{}'); } catch (e) {}
  var ambil = titles.filter(function (t) {
    if (/old|duplikat|template|payroll|^sheet\s*\d+$/i.test(t)) return false;
    var r = ingat[t]; if (force || !r) return true;
    if (r === 'x') return false;                       // tab tanpa jadwal
    return !(r[1] < dari || r[0] > sampai);
  });
  var book = {};
  if (ambil.length) {
    var url = base + '/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&majorDimension=ROWS' +
      ambil.map(function (t) { return '&ranges=' + encodeURIComponent("'" + t.replace(/'/g, "''") + "'"); }).join('');
    var res = sheetsJson_(url);
    (res.valueRanges || []).forEach(function (vr, i) { book[ambil[i]] = vr.values || []; });
  }
  Object.keys(book).forEach(function (t) {
    var p = JadwalParse.parseBook((function () { var o = {}; o[t] = book[t]; return o; })(), {});
    ingat[t] = p.rentang[t] || 'x';
    if (ingat[t] === 'x' || ingat[t][1] < dari || ingat[t][0] > sampai) delete book[t];   // hanya tab berisi jadwal di rentang yang dipakai (hasil selalu sama tiap putaran)
  });
  var simpan = {}; titles.forEach(function (t) { if (ingat[t]) simpan[t] = ingat[t]; });
  props_().setProperty(key, JSON.stringify(simpan).slice(0, 8500));
  return book;
}

// Daftar karyawan disimpan di cache skrip 1 jam (sebelumnya dibaca ulang tiap run: ±520 reads x 143/hari).
function daftarKaryawanJadwal_() {
  var cache = CacheService.getScriptCache(), c = cache.get('karJadwal');
  if (c) { try { return JSON.parse(c); } catch (e) {} }
  var out = daftarKaryawanJadwalBaca_();
  try { var js = JSON.stringify(out); if (js.length < 95000) cache.put('karJadwal', js, 3600); } catch (e) {}
  return out;
}
function daftarKaryawanJadwalBaca_() {
  var hr = {}, token = '';
  do {
    var j = getJson_(FS + '/karyawanHR?pageSize=300&mask.fieldPaths=sheetLocation&mask.fieldPaths=divisi&mask.fieldPaths=subDivisi' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
    (j.documents || []).forEach(function (d) { var f = d.fields || {}; hr[d.name.split('/').pop()] = { lokasi: str_(f.sheetLocation), divisi: str_(f.divisi), subDivisi: str_(f.subDivisi) }; });
    token = j.nextPageToken || '';
  } while (token);
  var out = []; token = '';
  do {
    var k = getJson_(FS + '/karyawan?pageSize=300&mask.fieldPaths=namaLengkap&mask.fieldPaths=active&mask.fieldPaths=approvalStatus&mask.fieldPaths=outlet&mask.fieldPaths=divisi&mask.fieldPaths=subDivisi&mask.fieldPaths=isDummy' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
    (k.documents || []).forEach(function (d) {
      var f = d.fields || {}, id = d.name.split('/').pop(), h = hr[id] || {};
      if (f.active && f.active.booleanValue === false) return;
      if (f.isDummy && f.isDummy.booleanValue) return;
      if (str_(f.approvalStatus) && str_(f.approvalStatus) !== 'approved') return;
      out.push({ id: id, namaLengkap: str_(f.namaLengkap), outlet: str_(f.outlet), lokasi: h.lokasi || '', divisi: str_(f.divisi) || h.divisi || '', subDivisi: str_(f.subDivisi) || h.subDivisi || '' });
    });
    token = k.nextPageToken || '';
  } while (token);
  return out;
}

// jadwal yang sudah ada di rentang (satu filter rentang pada tanggal — tanpa indeks gabungan)
// jadwal yang sudah ada untuk tanggal-tanggal tertentu saja (filter IN, maks 30 per kueri)
function bacaJadwalTanggal_(list) {
  var out = {};
  for (var i = 0; i < list.length; i += 30) {
    var body = { structuredQuery: { from: [{ collectionId: 'jadwal' }],
      where: { fieldFilter: { field: { fieldPath: 'tanggal' }, op: 'IN', value: { arrayValue: { values: list.slice(i, i + 30).map(function (t) { return { stringValue: t }; }) } } } },
      select: { fields: ['karyawanUid', 'tanggal', 'jamMulai', 'jamSelesai', 'keterangan', 'libur', 'tugas', 'sumber', 'divisi', 'subDivisi', 'outlet', 'source', 'sheetHash', 'sheetHashSaatEdit'].map(function (f) { return { fieldPath: f }; }) } } };
    var res = cek_(fetch_(FS + ':runQuery', { method: 'post', contentType: 'application/json', payload: JSON.stringify(body) }));
    (res || []).forEach(function (x) { if (!x.document) return; var o = {}, f = x.document.fields || {}; Object.keys(f).forEach(function (k) { o[k] = dariFs_(f[k]); }); out[x.document.name.split('/').pop()] = o; });
  }
  return out;
}
function bacaJadwalRentang_(dari, sampai) {
  var body = { structuredQuery: { from: [{ collectionId: 'jadwal' }],
    where: { compositeFilter: { op: 'AND', filters: [
      { fieldFilter: { field: { fieldPath: 'tanggal' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: dari } } },
      { fieldFilter: { field: { fieldPath: 'tanggal' }, op: 'LESS_THAN_OR_EQUAL', value: { stringValue: sampai } } } ] } },
    select: { fields: ['karyawanUid', 'tanggal', 'jamMulai', 'jamSelesai', 'keterangan', 'libur', 'tugas', 'sumber', 'divisi', 'subDivisi', 'outlet', 'source', 'sheetHash', 'sheetHashSaatEdit'].map(function (f) { return { fieldPath: f }; }) } } };
  var res = cek_(fetch_(FS + ':runQuery', { method: 'post', contentType: 'application/json', payload: JSON.stringify(body) })), out = {};
  (res || []).forEach(function (x) { if (!x.document) return; var o = {}, f = x.document.fields || {}; Object.keys(f).forEach(function (k) { o[k] = dariFs_(f[k]); }); out[x.document.name.split('/').pop()] = o; });
  return out;
}

function tulisJadwalStatus_(o) {
  var fields = { error: o.error || '' };
  ['ubah', 'hapus', 'total', 'dari', 'sampai', 'laporan'].forEach(function (k) { if (o[k] != null) fields[k] = o[k]; });
  commit_([tulisDok_('settings', 'jadwalSync', fields, null, o.changedNow ? ['lastRunAt', 'lastChangeAt'] : ['lastRunAt'])]);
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


// ===== Pembaca sheet jadwal (salinan integration/jadwal-parse.js) =====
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
