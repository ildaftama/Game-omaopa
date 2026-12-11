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
