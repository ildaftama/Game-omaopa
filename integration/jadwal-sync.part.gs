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
