// Fungsi server HRIS Oma Opa (Firebase Cloud Functions gen 2, region Jakarta).
// Semua pengecekan penting (wajah cocok, jarak ke lokasi absen) dilakukan DI SINI, bukan di HP karyawan.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');
let _W = null;
const W = () => _W || (_W = require('./wajah'));   // mesin wajah (berat) hanya dimuat oleh fungsi wajah/absen

admin.initializeApp();
const db = admin.firestore();
const bucket = () => admin.storage().bucket();
setGlobalOptions({ region: 'asia-southeast2', memory: '1GiB', timeoutSeconds: 60, maxInstances: 10 });

const RADIUS_ABSEN = 75;              // meter, cadangan bila pengaturan belum ada
// radius absen: per lokasi (outlets.radiusM) → bawaan di settings/absen.radiusBawaan → 75 m
async function radiusUntuk(o) {
  const r = Number(o && o.radiusM); if (r >= 5 && r <= 2000) return r;
  try { const s = await db.doc('settings/absen').get(); const v = Number(s.exists && s.get('radiusBawaan')); if (v >= 5 && v <= 2000) return v; } catch (e) { /* pakai cadangan */ }
  return RADIUS_ABSEN;
}
const RADIUS_DEKAT_BEBAS = 150;       // absen bebas lokasi: outlet terdekat dicatat bila ≤ 150 m

// ---------------------------------------------------------------- utilitas
function tanggalJkt(d) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d || new Date()); }
function jamJkt(d) { return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(d || new Date()); }
function haversine(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => typeof v !== 'number' || isNaN(v))) return null;
  const R = 6371000, p = Math.PI / 180, a = Math.sin((lat2 - lat1) * p / 2) ** 2 + Math.cos(lat1 * p) * Math.cos(lat2 * p) * Math.sin((lng2 - lng1) * p / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function norm(s) { return String(s || '').replace(/^Oma Opa Cakery\s*/i, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
function fotoDariBase64(b64) {
  const s = String(b64 || '').replace(/^data:image\/\w+;base64,/, '');
  if (!s || s.length > 3_000_000) throw new HttpsError('invalid-argument', 'Foto tidak valid atau terlalu besar.');
  const buf = Buffer.from(s, 'base64');
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new HttpsError('invalid-argument', 'Foto harus berformat JPEG.');
  return buf;
}
async function simpanFoto(p, buf) { await bucket().file(p).save(buf, { contentType: 'image/jpeg', resumable: false, metadata: { cacheControl: 'private, max-age=0' } }); return p; }
async function bacaFotoBase64(p) { try { const [b] = await bucket().file(p).download(); return b.toString('base64'); } catch (e) { return ''; } }
function butuhLogin(req) { if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.'); return req.auth.uid; }
// WFA (izin kategori wfa) untuk hari ini: yang sudah disetujui diutamakan, lalu yang masih menunggu ACC (owner 2 Des 2026: absen dulu, izin menyusul)
async function wfaIzinHari(uid) {
  const hariIni = tanggalJkt(new Date()), s = await db.collection('izin').where('karyawanUid', '==', uid).get();
  const kena = (st) => s.docs.find((d) => { const v = d.data(); return v.kategori === 'wfa' && v.status === st && (v.tanggalMulai || '') <= hariIni && (v.tanggalSelesai || v.tanggalMulai || '') >= hariIni; });
  const x = kena('approved') || kena('pending');
  return x ? { id: x.id, status: x.get('status') } : null;
}
const BATAS_WFA_MS = 24 * 3600e3;   // owner 2 Des 2026: atasan memutuskan WFA paling lambat 1x24 jam, lewat itu diputuskan HRD
function wfaLewatBatas(x) { const ts = x.createdAt && x.createdAt.toMillis ? x.createdAt.toMillis() : 0; return x.kategori === 'wfa' && x.status === 'pending' && ts > 0 && Date.now() - ts > BATAS_WFA_MS; }
// ringkasan lokasi dari titik GPS (owner 2 Des 2026: atasan melihat rangkuman alamat, BUKAN koordinat).
// Nama daerah dari OpenStreetMap (Nominatim, ≤1 permintaan/detik — hanya dipakai saat absen WFA, jadi jarang).
async function ringkasLokasi(lat, lng) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return '';
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 4500);
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&addressdetails=1&accept-language=id&lat=' + lat.toFixed(5) + '&lon=' + lng.toFixed(5),
      { headers: { 'User-Agent': 'HRIS-absen/1.0' }, signal: ac.signal });
    if (!r.ok) return '';
    const a = ((await r.json()) || {}).address || {}, out = [];
    [a.road, a.village || a.suburb || a.neighbourhood || a.hamlet, a.town || a.municipality || a.city_district || (a.village ? a.suburb : ''), a.city || a.county || a.regency]
      .forEach((x) => { x = String(x || '').trim(); if (x && !out.includes(x)) out.push(x); });
    return out.join(', ').slice(0, 160);
  } catch (e) { return ''; } finally { clearTimeout(t); }
}
function teksJarak(m) { return m == null ? '' : m >= 1000 ? (Math.round(m / 100) / 10).toString().replace('.', ',') + ' km' : Math.round(m) + ' m'; }
// ---- peran & otoritas (lihat peran.js) ----
const P = require('./peran');
async function bacaPeranAkses() { const s = await db.doc('settings/peranAkses').get(); return P.daftarPeran(s.exists ? (s.data().peran || {}) : {}); }
// peran efektif pengguna yang memanggil: Master (dokumen staff) > peran di data karyawan > akun staff HRD lama > Karyawan
async function peranPengguna(req) {
  const uid = butuhLogin(req);
  const [st, kw, daftar] = await Promise.all([db.doc('staff/' + uid).get(), db.doc('karyawan/' + uid).get(), bacaPeranAkses()]);
  const id = P.peranEfektif(st.data(), kw.data(), daftar, (req.auth.token && req.auth.token.email) || '');
  return { uid, peran: id, nama: daftar[id].nama, izin: daftar[id].izin, urut: (id === 'master' || id === 'gm') ? 0 : (Number(daftar[id].urut) || 6), daftar };
}
async function pastikanIzin(req, izin) {
  const p = await peranPengguna(req);
  if (!p.izin[izin]) { const lbl = (P.IZIN.find((x) => x[0] === izin) || [izin, izin])[1]; throw new HttpsError('permission-denied', 'Peranmu (' + p.nama + ') tidak punya otoritas: ' + lbl + '.'); }
  return p.uid;
}
const pastikanHRD = (req) => pastikanIzin(req, 'aksesHrd');
// sama dengan absenBebasLokasi di core-hrd.js
function bebasLokasi(kw, hr) {
  const m = kw.absenMode || ''; if (m === 'bebas') return true; if (m === 'lokasi') return false;
  const lvl = hr.strukturalLevel || kw.strukturalLevel || '';
  return lvl === 'gm' || lvl === 'manajer' || (lvl === 'spv' && !kw.outlet);
}

// ---------------------------------------------------------------- 1. karyawan mendaftarkan wajah (3 foto dari kamera)
exports.daftarWajah = onCall(async (req) => {
  const uid = butuhLogin(req);
  const kw = await db.doc('karyawan/' + uid).get();
  if (!kw.exists || kw.data().approvalStatus !== 'approved' || kw.data().active === false) throw new HttpsError('permission-denied', 'Akun karyawan belum aktif.');
  const fotos = (req.data && req.data.fotos) || [];
  if (!Array.isArray(fotos) || fotos.length < 3 || fotos.length > 5) throw new HttpsError('invalid-argument', 'Kirim 3 foto wajah.');
  if (!req.data.setuju) throw new HttpsError('invalid-argument', 'Persetujuan penggunaan data wajah diperlukan.');
  const sidik = [], paths = [], t = Date.now();
  for (let i = 0; i < fotos.length; i++) {
    const buf = fotoDariBase64(fotos[i]);
    const r = await W().sidikWajah(buf);
    if (!r.jumlahWajah) throw new HttpsError('failed-precondition', 'Foto ke-' + (i + 1) + ': wajah tidak terlihat. Cari tempat yang terang dan hadapkan wajah ke kamera.');
    if (r.jumlahWajah > 1) throw new HttpsError('failed-precondition', 'Foto ke-' + (i + 1) + ': ada lebih dari satu wajah. Pastikan hanya kamu yang terlihat.');
    sidik.push(r.sidik);
    paths.push(await simpanFoto('wajah/' + uid + '/daftar_' + t + '_' + i + '.jpg', buf));
  }
  // ketiga foto harus orang yang sama
  let maks = 0; for (let i = 0; i < sidik.length; i++) for (let j = i + 1; j < sidik.length; j++) maks = Math.max(maks, W().jarak(sidik[i], sidik[j]));
  if (maks >= W().AMBANG) throw new HttpsError('failed-precondition', 'Foto-foto tidak konsisten (seperti orang berbeda). Ulangi di tempat yang sama terangnya.');
  const lama = await db.doc('karyawanWajah/' + uid).get();
  await db.doc('karyawanWajah/' + uid).set({
    karyawanUid: uid, namaLengkap: kw.data().namaLengkap || '', outlet: kw.data().outlet || '',
    sidik: W().rataRata(sidik), contoh: sidik.map((s) => ({ v: s })), fotoPaths: paths,
    status: 'menunggu', konsistensi: Math.round((1 - maks) * 100), setujuPada: admin.firestore.FieldValue.serverTimestamp(),
    dibuatPada: admin.firestore.FieldValue.serverTimestamp(), riwayatStatus: lama.exists ? (lama.data().status || '') : '',
  });
  return { status: 'menunggu' };
});

// ---------------------------------------------------------------- 2. status wajah milik sendiri
exports.statusWajahSaya = onCall(async (req) => {
  const uid = butuhLogin(req);
  const [s, kw, hr, wajib] = await Promise.all([db.doc('karyawanWajah/' + uid).get(), db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get(), aturanDataDiriWajib()]);
  const kurang = kw.exists ? dataDiriKurang(hr.exists ? hr.data() : {}, kw.data(), wajib) : [];   // diperiksa /tim sebelum kamera dibuka
  if (!s.exists) return { status: 'belum', kurang };
  const x = s.data(); return { status: x.status || 'menunggu', catatan: x.catatanHRD || '', kurang };
});

// ---------------------------------------------------------------- 3. HRD: daftar wajah menunggu & keputusan
exports.daftarWajahHRD = onCall(async (req) => {
  await pastikanIzin(req, 'verifikasiWajah');
  const status = (req.data && req.data.status) || 'menunggu';
  const snap = await db.collection('karyawanWajah').where('status', '==', status).limit(50).get();
  const out = [];
  for (const d of snap.docs) {
    const x = d.data();
    out.push({ uid: d.id, namaLengkap: x.namaLengkap || '', outlet: x.outlet || '', konsistensi: x.konsistensi || 0,
      dibuatPada: x.dibuatPada ? x.dibuatPada.toMillis() : 0, fotos: req.data && req.data.tanpaFoto ? [] : await Promise.all((x.fotoPaths || []).slice(0, 3).map(bacaFotoBase64)) });
  }
  return { items: out };
});
exports.putuskanWajah = onCall(async (req) => {
  const hrd = await pastikanIzin(req, 'verifikasiWajah');
  const { uid, setuju, catatan } = req.data || {};
  if (!uid) throw new HttpsError('invalid-argument', 'Karyawan kosong.');
  const ref = db.doc('karyawanWajah/' + uid), s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'Data wajah tidak ditemukan.');
  await ref.set({ status: setuju ? 'disetujui' : 'ditolak', catatanHRD: catatan || '', diputuskanOleh: hrd, diputuskanPada: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  await db.collection('karyawanNotif').add({ karyawanUid: uid, isRead: false, createdAt: admin.firestore.FieldValue.serverTimestamp(),
    title: setuju ? 'Wajah Terverifikasi' : 'Daftar Wajah Ditolak',
    body: setuju ? 'Wajahmu sudah disetujui HRD. Mulai sekarang absen memakai pencocokan wajah.' : 'Pendaftaran wajahmu ditolak HRD' + (catatan ? ' (' + catatan + ')' : '') + '. Silakan daftar ulang di halaman Tim.' });
  return { ok: true };
});
// status wajah semua karyawan (untuk tab Kelengkapan data) — tanpa foto, ringan
exports.statusWajahSemua = onCall(async (req) => {
  await pastikanIzin(req, 'lihatKaryawan');
  const snap = await db.collection('karyawanWajah').select('status').get();
  const out = {}; snap.forEach((d) => { out[d.id] = d.get('status') || 'menunggu'; });
  return { status: out };
});
exports.hapusWajah = onCall(async (req) => {
  await pastikanIzin(req, 'verifikasiWajah');
  const uid = req.data && req.data.uid; if (!uid) throw new HttpsError('invalid-argument', 'Karyawan kosong.');
  await db.doc('karyawanWajah/' + uid).delete();
  return { ok: true };
});

// ---------------------------------------------------------------- akun karyawan: ID login + password (dibuat HRD/Master)
// Akun Firebase Auth dibuat dengan uid = id dokumen karyawan yang sudah ada (termasuk imp_… dari sheet),
// sehingga data sheet, jadwal, dan riwayat langsung tersambung tanpa dipindahkan.
const ID_DOMAIN = '@akun.omaopa.fun';
function cekLoginId(id) {
  const v = String(id || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(v)) throw new HttpsError('invalid-argument', 'ID login 3–30 karakter: huruf kecil, angka, titik, minus, atau garis bawah (tanpa spasi).');
  return v;
}
function cekPassword(p) {
  const v = String(p || '');
  if (v.length < 8) throw new HttpsError('invalid-argument', 'Password minimal 8 karakter.');
  if (!/[a-zA-Z]/.test(v) || !/[0-9]/.test(v)) throw new HttpsError('invalid-argument', 'Password harus berisi huruf dan angka.');
  return v;
}
async function idDipakai(loginId, kecualiUid) {
  let u; try { u = await admin.auth().getUserByEmail(loginId + ID_DOMAIN); } catch (e) { return false; }
  if (u.uid === kecualiUid) return false;
  // akun ID yang data karyawannya sudah dihapus permanen = yatim: hapus supaya ID-nya bisa dipakai lagi
  const [kw, st] = await Promise.all([db.doc('karyawan/' + u.uid).get(), db.doc('staff/' + u.uid).get()]);
  if (!kw.exists && !(st.exists && (st.get('master') || st.get('hrd')))) { await admin.auth().deleteUser(u.uid); return false; }
  return true;
}

exports.buatAkunKaryawan = onCall(async (req) => {
  const hrd = await pastikanIzin(req, 'buatAkun');
  const d = req.data || {}, loginId = cekLoginId(d.loginId), password = cekPassword(d.password);
  if (await idDipakai(loginId, d.uid)) throw new HttpsError('already-exists', 'ID login "' + loginId + '" sudah dipakai karyawan lain.');
  let uid = d.uid ? String(d.uid) : '', baru = !uid;
  if (uid) {
    const kw = await db.doc('karyawan/' + uid).get();
    if (!kw.exists) throw new HttpsError('not-found', 'Data karyawan tidak ditemukan.');
    try { await admin.auth().getUser(uid); throw new HttpsError('already-exists', 'Karyawan ini sudah punya akun. Pakai "Atur akun" untuk mengganti ID atau password.'); }
    catch (e) { if (e instanceof HttpsError) throw e; }
    await admin.auth().createUser({ uid, email: loginId + ID_DOMAIN, password, displayName: kw.data().namaLengkap || '' });
  } else {
    // karyawan baru yang belum ada di sheet
    const nama = String(d.namaLengkap || '').trim(); if (!nama) throw new HttpsError('invalid-argument', 'Nama wajib diisi.');
    const kembar = await db.collection('karyawan').where('namaLengkap', '==', nama).limit(1).get();
    if (!kembar.empty && !d.tetapBaru) throw new HttpsError('already-exists', 'Karyawan bernama "' + nama + '" sudah ada. Buka data karyawannya lalu pakai "Buat akun", supaya tidak tercatat dua kali.');
    const u = await admin.auth().createUser({ email: loginId + ID_DOMAIN, password, displayName: nama }); uid = u.uid;
    const org = { divisi: d.divisi || '', subDivisi: d.subDivisi || '', posisi: d.posisi || '', strukturalLevel: d.strukturalLevel || 'staff' };
    await db.doc('karyawan/' + uid).set(Object.assign({ namaLengkap: nama, outlet: d.outlet || '', phone: d.phone || '', email: d.email || '', approvalStatus: 'approved', active: true, fotoProfil: '',
      registeredAt: admin.firestore.FieldValue.serverTimestamp(), createdByHRD: hrd }, org));
    await db.doc('karyawanHR/' + uid).set(Object.assign({ grade: d.grade || '', updatedAt: admin.firestore.FieldValue.serverTimestamp() }, org), { merge: true });
  }
  await db.doc('karyawan/' + uid).set({ loginId, punyaAkun: true, akunDihapus: false, akunDibuatPada: admin.firestore.FieldValue.serverTimestamp(), akunDibuatOleh: hrd, wajibGantiPassword: true }, { merge: true });
  return { ok: true, uid, loginId, baru };
});

// pindahkan semua catatan (absen, cuti, lembur, notif, payroll, WFA, jadwal) dari karyawanUid lama ke baru
async function pindahReferensi(lama, baru) {
  let n = 0;
  for (const c of ['attendance', 'cuti', 'lembur', 'karyawanNotif', 'payroll', 'wfaLaporan']) {
    const snap = await db.collection(c).where('karyawanUid', '==', lama).get();
    for (let i = 0; i < snap.docs.length; i += 400) { const b = db.batch(); snap.docs.slice(i, i + 400).forEach((x) => { b.update(x.ref, { karyawanUid: baru }); n++; }); await b.commit(); }
  }
  const js = await db.collection('jadwal').where('karyawanUid', '==', lama).get();
  for (let i = 0; i < js.docs.length; i += 200) { const b = db.batch(); js.docs.slice(i, i + 200).forEach((x) => { const v = x.data(); b.set(db.doc('jadwal/' + baru + '_' + v.tanggal), Object.assign({}, v, { karyawanUid: baru }), { merge: true }); b.delete(x.ref); n++; }); await b.commit(); }
  return n;
}
// Gabungkan dua data karyawan yang ganda (mis. dibuat ulang lewat "Tambah karyawan" padahal sudah ada dari sheet).
// Yang dipertahankan = data yang punya akun login; isi yang kosong diisi dari data satunya; sinkron sheet diarahkan ke data ini.
exports.gabungKaryawan = onCall(async (req) => {
  await pastikanIzin(req, 'hapusKaryawan');
  const d = req.data || {}, dari = String(d.dari || ''), ke = String(d.ke || '');
  if (!dari || !ke || dari === ke) throw new HttpsError('invalid-argument', 'Pilih dua data karyawan yang berbeda.');
  const [a, b, ah, bh, aw, bw] = await Promise.all(['karyawan/' + dari, 'karyawan/' + ke, 'karyawanHR/' + dari, 'karyawanHR/' + ke, 'karyawanWajah/' + dari, 'karyawanWajah/' + ke].map((x) => db.doc(x).get()));
  if (!a.exists || !b.exists) throw new HttpsError('not-found', 'Data karyawan tidak ditemukan.');
  let akunDari = false; try { await admin.auth().getUser(dari); akunDari = true; } catch (e) { /* tanpa akun */ }
  if (akunDari) throw new HttpsError('failed-precondition', 'Data yang akan dihapus masih punya akun login. Balik arah penggabungannya.');
  const isiKosong = (tujuan, sumber) => { const out = {}; Object.keys(sumber || {}).forEach((k) => { const v = tujuan[k]; if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) out[k] = sumber[k]; }); return out; };
  await db.doc('karyawan/' + ke).set(Object.assign(isiKosong(b.data(), a.data()), { digabungDari: admin.firestore.FieldValue.arrayUnion(dari), sheetMissing: false }), { merge: true });
  if (ah.exists) await db.doc('karyawanHR/' + ke).set(isiKosong(bh.exists ? bh.data() : {}, ah.data()), { merge: true });
  if (aw.exists && !bw.exists) await db.doc('karyawanWajah/' + ke).set(aw.data());
  const n = await pindahReferensi(dari, ke);
  await db.doc('settings/karyawanPindah').set({ ids: { [dari]: ke }, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  await Promise.all([db.doc('karyawan/' + dari).delete(), ah.exists ? db.doc('karyawanHR/' + dari).delete() : null, aw.exists ? db.doc('karyawanWajah/' + dari).delete() : null]);
  return { ok: true, dipindah: n };
});

// Aktif / nonaktif karyawan secara manual oleh HRD (sheet kadang terlambat diubah).
// Keputusan disimpan di settings/karyawanStatusManual {ids:{uid:true|false}}; sinkron sheet memakai nilai ini, bukan kolom status sheet.
exports.aturAktifKaryawan = onCall(async (req) => {
  const hrd = await pastikanIzin(req, 'ubahKaryawan');
  const d = req.data || {}, aktif = !!d.aktif;
  const uids = (Array.isArray(d.uids) ? d.uids : [d.uid]).map((x) => String(x || '')).filter(Boolean).slice(0, 300);
  if (!uids.length) throw new HttpsError('invalid-argument', 'Pilih karyawan dulu.');
  const now = admin.firestore.FieldValue.serverTimestamp(), ids = {};
  // owner 2 Des 2026: nonaktif dari web menyimpan alasan + tanggal terakhir kerja (sync sheet tidak menimpa field ini)
  const alasan = aktif ? '' : String(d.alasan || '').trim().slice(0, 200);
  const tgl = !aktif && /^\d{4}-\d{2}-\d{2}$/.test(String(d.tanggal || '')) ? String(d.tanggal) : '';
  const hapus = admin.firestore.FieldValue.delete(), hariIni = tanggalJkt(new Date()), olehNama = await namaPengguna(hrd);
  // HRD 11 Des 2026: tanggal terakhir kerja di masa depan = terjadwal (tetap aktif sampai hari itu, exit interview sesudah absen pulang)
  if (!aktif && tgl && tgl >= hariIni) {
    const b = db.batch(); uids.forEach((u) => b.set(db.doc('karyawan/' + u), { rencanaKeluar: { tanggal: tgl, alasan, oleh: hrd, olehNama, pada: Date.now() }, exitWajib: d.exit !== false, exitSelesai: hapus, updatedAt: now }, { merge: true }));
    await b.commit(); if (/kontrak/i.test(alasan)) for (const u of uids) await tutupEvaluasi(u, 'tidak', hrd, olehNama, 'Hari terakhir ' + tgl);
    await denyut('karyawan', 'kontrak'); return { ok: true, n: uids.length, terjadwal: true };
  }
  for (let i = 0; i < uids.length; i += 400) {
    const b = db.batch();
    uids.slice(i, i + 400).forEach((u) => { ids[u] = aktif; b.set(db.doc('karyawan/' + u), { active: aktif, statusManual: aktif ? 'aktif' : 'nonaktif', statusManualOleh: hrd, statusManualPada: now, statusManualAlasan: alasan || hapus, statusManualTanggal: tgl || hapus, updatedAt: now,
      rencanaKeluar: hapus, ...(aktif ? { exitWajib: hapus, exitSelesai: hapus } : { exitWajib: d.exit !== false }) }, { merge: true }); });
    await b.commit();
  }
  await db.doc('settings/karyawanStatusManual').set({ ids, updatedAt: now }, { merge: true });
  if (!aktif && /kontrak/i.test(alasan)) for (const u of uids) await tutupEvaluasi(u, 'tidak', hrd, olehNama, tgl ? 'Terakhir kerja ' + tgl : '');
  await denyut('karyawan', 'kontrak');
  return { ok: true, n: uids.length };
});

// data diri yang wajib diisi karyawan (sama dengan dataDiriKurang di core-hrd.js).
// Owner 1 Des 2026: HRD bisa memilih kolom yang wajib (settings/dataDiriWajib); alamat domisili boleh berbeda dari KTP.
const hpNorm = (s) => { let v = String(s || '').replace(/\D/g, ''); if (v.startsWith('62')) v = '0' + v.slice(2); return v; };
const DATA_DIRI_KOLOM = [['dob', 'Tanggal lahir'], ['jenisKelamin', 'Jenis kelamin'], ['noHp', 'Nomor HP'], ['email', 'Email'], ['noKtp', 'NIK (16 digit)'],
  ['alamat', 'Alamat sesuai KTP'], ['alamatDomisili', 'Alamat domisili / tempat tinggal'], ['kontakDarurat', 'Kontak darurat (nama + nomor HP)']];
const DATA_DIRI_BAWAAN = { dob: true, jenisKelamin: false, noHp: true, email: false, noKtp: true, alamat: true, alamatDomisili: false, kontakDarurat: true };
function rapikanWajib(w) { const out = {}; DATA_DIRI_KOLOM.forEach(([k]) => { out[k] = w && k in w ? !!w[k] : DATA_DIRI_BAWAAN[k]; }); return out; }
async function aturanDataDiriWajib() { const s = await db.doc('settings/dataDiriWajib').get(); return rapikanWajib(s.exists ? s.data().wajib : null); }
function dataDiriKurang(hr, kw, wajib) {
  const h = hr || {}, out = [], w = rapikanWajib(wajib);
  if (w.dob && !h.dob) out.push('tanggal lahir');
  if (w.jenisKelamin && !['P', 'L'].includes(h.jenisKelamin)) out.push('jenis kelamin');
  const hp = hpNorm(h.noHp || (kw && kw.phone)); if (w.noHp && hp.length < 9) out.push('nomor HP');
  if (w.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(h.email || (kw && kw.email) || '').trim())) out.push('email');
  if (w.noKtp && String(h.noKtp || '').replace(/\D/g, '').length !== 16) out.push('NIK 16 digit');
  if (w.alamat && !String(h.alamat || '').trim()) out.push('alamat KTP');
  if (w.alamatDomisili && !(h.domisiliSamaKtp ? String(h.alamat || '').trim() : String(h.alamatDomisili || '').trim())) out.push('alamat domisili');
  if (w.kontakDarurat) {
    if (!String(h.kontakDaruratNama || '').trim()) out.push('nama kontak darurat');
    const kd = hpNorm(h.kontakDaruratHp); if (kd.length < 9) out.push('HP kontak darurat'); else if (kd === hp) out.push('HP kontak darurat (tidak boleh sama dengan HP sendiri)');
  }
  return out;
}
exports.kirimPengingatDataDiri = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan');
  const uids = [...new Set(((req.data || {}).uids || []).map(String).filter((x) => /^[\w-]{3,80}$/.test(x)))].slice(0, 400);
  if (!uids.length) throw new HttpsError('invalid-argument', 'Pilih karyawan.');
  const wajib = await aturanDataDiriWajib(), now = admin.firestore.Timestamp.now(), batasUlang = Date.now() - 12 * 3600e3;
  const [ks, hs] = await Promise.all([db.getAll(...uids.map((u) => db.doc('karyawan/' + u))), db.getAll(...uids.map((u) => db.doc('karyawanHR/' + u)))]);
  let dikirim = 0, lengkap = 0, baruSaja = 0, nonaktif = 0; let batch = db.batch(), n = 0;
  for (let i = 0; i < uids.length; i++) {
    const k = ks[i], h = hs[i]; if (!k.exists || k.get('active') === false || k.get('approvalStatus') !== 'approved') { nonaktif++; continue; }
    const hr = h.exists ? h.data() : {}, kurang = dataDiriKurang(hr, k.data(), wajib); if (!kurang.length) { lengkap++; continue; }
    if (hr.pengingatDDPada && hr.pengingatDDPada.toMillis() > batasUlang) { baruSaja++; continue; }
    batch.set(db.collection('karyawanNotif').doc(), { karyawanUid: uids[i], isRead: false, createdAt: now, link: 'profil', title: 'Lengkapi data diri',
      body: 'Supaya bisa absen, lengkapi dulu: ' + kurang.join(', ') + '. Buka tab Profil › Data diri (sekitar 1 menit).' });
    batch.set(db.doc('karyawanHR/' + uids[i]), { pengingatDDPada: now }, { merge: true }); dikirim++; n += 2;
    if (n >= 400) { await batch.commit(); batch = db.batch(); n = 0; }
  }
  if (n) await batch.commit();
  console.log('pengingat data diri', oleh, dikirim);
  return { dikirim, lengkap, baruSaja, nonaktif };
});
exports.aturanDataDiri = onCall(async (req) => { butuhLogin(req); return { kolom: DATA_DIRI_KOLOM.map(([id, label]) => ({ id, label })), wajib: await aturanDataDiriWajib() }; });
exports.simpanAturanDataDiri = onCall(async (req) => {
  const uid = await pastikanIzin(req, 'pengaturan'), wajib = rapikanWajib((req.data || {}).wajib || {});
  await db.doc('settings/dataDiriWajib').set({ wajib, diubahOleh: uid, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  denyut('dataDiri'); return { ok: true, wajib };
});
// karyawan menyimpan data dirinya sendiri (lewat server supaya kolom baru seperti alamat domisili tidak bergantung aturan Firestore)
exports.simpanDataDiriSaya = onCall(async (req) => {
  const uid = butuhLogin(req), p = (req.data || {}).patch || {}, clean = {};
  const kw = await db.doc('karyawan/' + uid).get(); if (!kw.exists) throw new HttpsError('permission-denied', 'Akun karyawan tidak ditemukan.');
  const teks = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  if ('dob' in p) { const v = teks(p.dob, 10); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpsError('invalid-argument', 'Tanggal lahir tidak valid.'); clean.dob = v; }
  if ('jenisKelamin' in p) { if (!['', 'P', 'L'].includes(p.jenisKelamin)) throw new HttpsError('invalid-argument', 'Jenis kelamin tidak valid.'); clean.jenisKelamin = p.jenisKelamin; }
  if ('email' in p) { const v = teks(p.email, 120); if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new HttpsError('invalid-argument', 'Format email belum benar.'); clean.email = v; }
  if ('noHp' in p) clean.noHp = teks(p.noHp, 20);
  if ('noKtp' in p) clean.noKtp = teks(p.noKtp, 20).replace(/\D/g, '');
  if ('alamat' in p) clean.alamat = teks(p.alamat, 400);
  if ('alamatDomisili' in p) clean.alamatDomisili = teks(p.alamatDomisili, 400);
  if ('domisiliSamaKtp' in p) clean.domisiliSamaKtp = !!p.domisiliSamaKtp;
  if ('kontakDaruratNama' in p) clean.kontakDaruratNama = teks(p.kontakDaruratNama, 80);
  if ('kontakDaruratHp' in p) clean.kontakDaruratHp = teks(p.kontakDaruratHp, 20);
  if ('customFields' in p && p.customFields && typeof p.customFields === 'object' && JSON.stringify(p.customFields).length < 8000) clean.customFields = p.customFields;
  if (clean.kontakDaruratHp && hpNorm(clean.kontakDaruratHp) === hpNorm(clean.noHp || (kw.get('phone') || ''))) throw new HttpsError('invalid-argument', 'Nomor HP kontak darurat tidak boleh sama dengan nomor HP-mu sendiri.');
  clean.updatedAt = admin.firestore.FieldValue.serverTimestamp();
  await db.doc('karyawanHR/' + uid).set(clean, { merge: true });
  if ('email' in clean) await db.doc('karyawan/' + uid).set({ email: clean.email }, { merge: true });
  return { ok: true };
});

// Isi data diri karyawan dari sheet database HR (sheet "ID KARYAWAN" › tab Database, dibagikan lewat tautan).
// Hanya mengisi kolom yang masih kosong di karyawanHR, tidak menimpa isian karyawan. Data tidak dikembalikan ke pemanggil, hanya jumlahnya.
const SHEET_DATA_DIRI = 'https://docs.google.com/spreadsheets/d/1_RppMXo5iGcCgsFxa6OIWfrIyWFWNVzgorI7LSpd9O0/export?format=csv&gid=1998148763';
function parseCsv(t) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const BULAN_EN = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12 };
function tglSheet(v) {
  const s = String(v || '').trim(); if (!s) return '';
  const pad = (n) => String(n).padStart(2, '0'), ok = (y, m, d) => (y > 1940 && y < 2015 && m >= 1 && m <= 12 && d >= 1 && d <= 31) ? y + '-' + pad(m) + '-' + pad(d) : '';
  let m;
  if ((m = s.match(/^(\d{5})$/))) { const dt = new Date(Date.UTC(1899, 11, 30) + Number(m[1]) * 864e5); return ok(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()); }
  if ((m = s.match(/^(\d{1,2})[ -]([A-Za-z]+)[ -](\d{4})$/))) { const b = BULAN_EN[m[2].slice(0, 3).toLowerCase()]; return b ? ok(+m[3], b, +m[1]) : ''; }
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) { let a = +m[1], b = +m[2]; if (a > 12) [a, b] = [b, a]; return ok(+m[3], a, b); }   // umumnya bulan/tanggal/tahun
  return '';
}
function kelaminDariNik(nik) { const v = String(nik || '').replace(/\D/g, ''); if (v.length !== 16) return ''; const t = Number(v.slice(6, 8)); return t >= 41 && t <= 71 ? 'P' : t >= 1 && t <= 31 ? 'L' : ''; }
function kelaminSheet(s) { const v = String(s || '').trim().toLowerCase(); return /^(p|perempuan|wanita|female)$/.test(v) ? 'P' : /^(l|laki|laki-laki|laki laki|pria|male)$/.test(v) ? 'L' : ''; }
exports.isiDataDiriDariSheet = onCall({ timeoutSeconds: 120 }, async (req) => {
  await pastikanIzin(req, 'ubahKaryawan');
  const res = await fetch(SHEET_DATA_DIRI); if (!res.ok) throw new HttpsError('unavailable', 'Sheet database tidak bisa dibaca (' + res.status + ').');
  const rows = parseCsv(await res.text());
  const hi = rows.findIndex((r) => r.includes('NIP')); if (hi < 0) throw new HttpsError('failed-precondition', 'Kolom NIP tidak ditemukan di sheet.');
  const h = rows[hi], col = (n) => h.indexOf(n), iNip = col('NIP'), iNama = col('NAMA KARYAWAN'), iDob = col('TANGGAL LAHIR'), iKtp = col('NO. KTP'),
    iMail = col('E-MAIL'), iHp = col('NOMOR HP'), iAlKtp = col('ALAMAT KTP'), iAlNow = col('ALAMAT TINGGAL SEKARANG'),
    iIbu = col('NAMA IBU KANDUNG'), iHpIbu = col('NO HP IBU KANDUNG'), iKel = col('NAMA KELUARGA LAIN'), iHpKel = col('NO HP KELUARGA LAIN'),
    iJk = col('JENIS KELAMIN'), iJoin = col('TANGGAL JOIN');
  const normNama = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
  const hpSheet = (s) => { let v = String(s || '').replace(/\D/g, ''); if (v.startsWith('62')) v = '0' + v.slice(2); else if (v.startsWith('8')) v = '0' + v; return v.length >= 9 && v.length <= 14 ? v : ''; };
  const byNip = {}, byNama = {};
  rows.slice(hi + 1).forEach((r) => { const nip = String(r[iNip] || '').trim(), nm = normNama(r[iNama]); if (!nm) return; if (/^\d{10}$/.test(nip)) byNip[nip] = r; (byNama[nm] = byNama[nm] || []).push(r); });
  const [snapK, snapH] = await Promise.all([db.collection('karyawan').where('approvalStatus', '==', 'approved').get(), db.collection('karyawanHR').get()]);
  const hrMap = {}; snapH.forEach((d) => { hrMap[d.id] = d.data(); });
  let cocok = 0, diubah = 0; const per = { dob: 0, noKtp: 0, noHp: 0, alamat: 0, email: 0, kontakDarurat: 0, jenisKelamin: 0, tanggalMasuk: 0, jenisKelaminNik: 0 };
  const sudah = new Set();
  let batch = db.batch(), nb = 0;
  for (const d of snapK.docs) {
    const k = d.data(); if (k.isDummy) continue;
    let r = k.nomorPegawai && byNip[String(k.nomorPegawai).trim()];
    if (!r) { const c = byNama[normNama(k.namaLengkap)]; if (c && c.length === 1) r = c[0]; }
    const hr = hrMap[d.id] || {}, set = {};
    const kosong = (v) => v == null || String(v).trim() === '';
    if (!r) {   // tidak cocok dengan sheet: jenis kelamin masih bisa dari NIK
      if (kosong(hr.jenisKelamin)) { const jk = kelaminDariNik(hr.noKtp); if (jk) { batch.set(db.doc('karyawanHR/' + d.id), { jenisKelamin: jk, jenisKelaminDari: 'nik' }, { merge: true }); nb++; diubah++; per.jenisKelaminNik++; if (nb >= 400) { await batch.commit(); batch = db.batch(); nb = 0; } } }
      continue;
    }
    cocok++;
    if (kosong(hr.jenisKelamin)) { const jk = kelaminSheet(iJk >= 0 ? r[iJk] : '') || kelaminDariNik(hr.noKtp || (iKtp >= 0 ? r[iKtp] : '')); if (jk) { set.jenisKelamin = jk; per.jenisKelamin++; } }
    if (kosong(hr.tanggalMasuk) && iJoin >= 0) { const v = tglSheet(r[iJoin]); if (v) { set.tanggalMasuk = v; per.tanggalMasuk++; } }
    if (kosong(hr.dob)) { const v = tglSheet(r[iDob]); if (v) { set.dob = v; per.dob++; } }
    if (kosong(hr.noKtp)) { const v = String(r[iKtp] || '').replace(/\D/g, ''); if (v.length === 16) { set.noKtp = v; per.noKtp++; } }
    if (kosong(hr.noHp)) { const v = hpSheet(r[iHp]); if (v) { set.noHp = v; per.noHp++; } }
    if (kosong(hr.alamat)) { const v = String(r[iAlNow] || '').trim() || String(r[iAlKtp] || '').trim(); if (v && v !== '-') { set.alamat = v.slice(0, 500); per.alamat++; } }
    if (kosong(hr.email) && kosong(k.email)) { const v = String(r[iMail] || '').trim(); if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { set.email = v; per.email++; } }
    if (kosong(hr.kontakDaruratNama) && kosong(hr.kontakDaruratHp)) {
      const nm = String(r[iKel] || '').trim() || String(r[iIbu] || '').trim(), hp = hpSheet(r[iHpKel]) || hpSheet(r[iHpIbu]);
      if (nm && hp && hp !== (set.noHp || hpSheet(hr.noHp))) { set.kontakDaruratNama = nm; set.kontakDaruratHp = hp; per.kontakDarurat++; }
    }
    if (!Object.keys(set).length) continue;
    set.dataDiriDariSheet = admin.firestore.FieldValue.serverTimestamp();
    batch.set(db.doc('karyawanHR/' + d.id), set, { merge: true }); nb++; diubah++;
    if (nb >= 400) { await batch.commit(); batch = db.batch(); nb = 0; }
  }
  if (nb) await batch.commit();
  return { ok: true, cocok, diubah, per };
});

// Pisahkan akun Master & GM (permintaan pemilik 30 Nov): akun nomor HP pemilik tetap jadi Master (juga dipakai web forecast,
// jadi uid-nya TIDAK diubah). Data karyawan yang menempel di akun itu dipindah ke akun baru ber-ID (mis. fadli.ambartama) berperan GM.
// Password akun baru diketik sendiri oleh pemilik di layar. Sinkron sheet membaca settings/karyawanPindah agar menulis ke dokumen baru.
exports.pisahkanAkunGM = onCall(async (req) => {
  const p = await peranPengguna(req);
  if (p.peran !== 'master') throw new HttpsError('permission-denied', 'Hanya akun Master yang bisa memisahkan akun GM.');
  const d = req.data || {}, lama = p.uid, loginId = cekLoginId(d.loginId), password = cekPassword(d.password);
  const kwSnap = await db.doc('karyawan/' + lama).get();
  if (!kwSnap.exists) throw new HttpsError('failed-precondition', 'Akun Master ini tidak punya data karyawan untuk dipindahkan (mungkin sudah dipisah).');
  if (await idDipakai(loginId, '')) throw new HttpsError('already-exists', 'ID login "' + loginId + '" sudah dipakai.');
  const kw = kwSnap.data();
  const u = await admin.auth().createUser({ email: loginId + ID_DOMAIN, password, displayName: kw.namaLengkap || '' }); const baru = u.uid;
  const now = admin.firestore.FieldValue.serverTimestamp();
  // 1. salin dokumen milik karyawan
  const [hr, wj] = await Promise.all([db.doc('karyawanHR/' + lama).get(), db.doc('karyawanWajah/' + lama).get()]);
  await db.doc('karyawan/' + baru).set(Object.assign({}, kw, { loginId, punyaAkun: true, peran: 'gm', strukturalLevel: 'gm', wajibGantiPassword: false, akunDibuatPada: now, akunDibuatOleh: lama, dipindahDari: lama }));
  if (hr.exists) await db.doc('karyawanHR/' + baru).set(Object.assign({}, hr.data(), { strukturalLevel: 'gm' }));
  if (wj.exists) await db.doc('karyawanWajah/' + baru).set(wj.data());
  await db.doc('staff/' + baru).set({ master: true, super: true, admin: true, hrd: true, peran: 'gm', name: kw.namaLengkap || '' }, { merge: true });   // setara Master di web (sama dengan aturPeran)
  // 2. pindahkan catatan yang merujuk karyawanUid lama
  const n = await pindahReferensi(lama, baru);
  // 3. hapus dokumen karyawan lama (akun Master tetap ada, hanya tidak lagi tercatat sebagai karyawan) + catat pemindahan untuk sinkron sheet
  await db.doc('settings/karyawanPindah').set({ ids: { [lama]: baru }, updatedAt: now }, { merge: true });
  await Promise.all([db.doc('karyawan/' + lama).delete(), db.doc('karyawanHR/' + lama).delete(), wj.exists ? db.doc('karyawanWajah/' + lama).delete() : null]);
  await db.doc('staff/' + lama).set({ master: true, hrd: true }, { merge: true });
  return { ok: true, uid: baru, loginId, dipindah: n };
});

// Hapus akun login seorang karyawan. Data karyawan, absen, cuti, dll. tetap; akun bisa dibuat ulang lewat "Buat akun".
exports.hapusAkunKaryawan = onCall(async (req) => {
  const hrd = await pastikanIzin(req, 'buatAkun');
  const uid = String((req.data && req.data.uid) || ''); if (!uid) throw new HttpsError('invalid-argument', 'Karyawan kosong.');
  if (uid === hrd) throw new HttpsError('failed-precondition', 'Tidak bisa menghapus akunmu sendiri.');
  const st = await db.doc('staff/' + uid).get(), kw = await db.doc('karyawan/' + uid).get();
  if ((st.exists && st.get('master') === true) || (kw.exists && ['master', 'gm'].includes(kw.get('peran')))) throw new HttpsError('failed-precondition', 'Akun Master/GM tidak bisa dihapus dari sini.');
  let u = null; try { u = await admin.auth().getUser(uid); } catch (e) { /* sudah tidak ada */ }
  if (u && u.email && !u.email.endsWith(ID_DOMAIN) && !u.email.endsWith('@karyawan.omaopa.fun')) throw new HttpsError('failed-precondition', 'Akun ini juga dipakai untuk web lain (forecast/HRD), jadi tidak dihapus dari sini.');
  if (u) await admin.auth().deleteUser(uid);
  await db.doc('karyawan/' + uid).set({ loginId: '', punyaAkun: false, akunDihapus: true, wajibGantiPassword: false, akunDihapusPada: admin.firestore.FieldValue.serverTimestamp(), akunDihapusOleh: hrd }, { merge: true });
  if (st.exists) await st.ref.set({ hrd: false }, { merge: true });
  return { ok: true };
});

exports.aturAkunKaryawan = onCall(async (req) => {
  await pastikanIzin(req, 'buatAkun');
  const d = req.data || {}, uid = String(d.uid || '');
  if (!uid) throw new HttpsError('invalid-argument', 'Karyawan kosong.');
  let u; try { u = await admin.auth().getUser(uid); } catch (e) { throw new HttpsError('not-found', 'Karyawan ini belum punya akun.'); }
  if (u.email && !u.email.endsWith(ID_DOMAIN) && !u.email.endsWith('@karyawan.omaopa.fun')) throw new HttpsError('failed-precondition', 'Akun ini juga dipakai untuk masuk HRD/Master, jadi ID & password-nya tidak diubah dari sini.');
  const patch = {}, docPatch = {};
  if (d.loginId) { const id = cekLoginId(d.loginId); if (await idDipakai(id, uid)) throw new HttpsError('already-exists', 'ID login "' + id + '" sudah dipakai karyawan lain.'); patch.email = id + ID_DOMAIN; docPatch.loginId = id; }
  if (d.password) { patch.password = cekPassword(d.password); docPatch.wajibGantiPassword = true; docPatch.passwordDiresetPada = admin.firestore.FieldValue.serverTimestamp(); }
  if (!Object.keys(patch).length) throw new HttpsError('invalid-argument', 'Tidak ada yang diubah.');
  await admin.auth().updateUser(uid, patch);
  if (d.password) await admin.auth().revokeRefreshTokens(uid);     // sesi lama di HP karyawan keluar
  await db.doc('karyawan/' + uid).set(Object.assign({ punyaAkun: true }, docPatch), { merge: true });
  return { ok: true };
});

// karyawan selesai mengganti password sendiri → tanda "wajib ganti password" dilepas
exports.passwordSudahDiganti = onCall(async (req) => {
  const uid = butuhLogin(req);
  await db.doc('karyawan/' + uid).set({ wajibGantiPassword: false, passwordDigantiPada: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true };
});

// ---------------------------------------------------------------- peran & otoritas
exports.peranSaya = onCall(async (req) => {
  const p = await peranPengguna(req);
  return { peran: p.peran, nama: p.nama, izin: p.izin, urut: p.urut };
});
exports.daftarPeranAkses = onCall(async (req) => {
  await pastikanHRD(req);
  const p = await peranPengguna(req);
  return { peran: p.daftar, izin: P.IZIN.map(([id, label]) => ({ id, label })), saya: { peran: p.peran, urut: p.urut, puncak: puncakPeran(p.peran), izin: p.izin } };
});

// ---- kelola peran satu per satu (owner 1 Des 2026)
// Master/GM bebas. Pemegang otoritas 'kelolaPeran' (bawaan: Manajer HRD) hanya boleh menambah/mengubah/menghapus peran DI BAWAH
// perannya (urut lebih besar), tidak bisa mengubah perannya sendiri, dan tidak bisa memberi otoritas yang ia sendiri tidak punya.
// Setiap perubahan dicatat di peranRiwayat; penghapusan bisa dipulihkan oleh Master/GM.
const puncakPeran = (id) => id === 'master' || id === 'gm';
const urutPeran = (daftar, id) => (daftar[id] ? (Number(daftar[id].urut) || 6) : 9);
async function pastikanKelolaPeran(req) {
  const p = await peranPengguna(req);
  if (!puncakPeran(p.peran) && !p.izin.kelolaPeran) throw new HttpsError('permission-denied', 'Peranmu (' + p.nama + ') tidak punya otoritas mengelola peran.');
  return p;
}
function cekBolehKelola(p, id) {
  if (puncakPeran(id)) throw new HttpsError('permission-denied', 'Peran Master dan GM tidak bisa diubah.');
  if (puncakPeran(p.peran)) return;
  if (id === p.peran) throw new HttpsError('permission-denied', 'Peranmu sendiri (' + p.nama + ') tidak bisa kamu ubah atau hapus. Minta Master.');
  if (urutPeran(p.daftar, id) <= p.urut) throw new HttpsError('permission-denied', 'Peran ' + p.daftar[id].nama + ' setara atau di atas peranmu (' + p.nama + '), jadi tidak bisa kamu ubah atau hapus.');
}
async function namaPengguna(uid) {
  const [kw, st] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('staff/' + uid).get()]);
  return (kw.exists && kw.get('namaLengkap')) || (st.exists && st.get('name')) || 'Pengguna';
}
const salinPeran = (r) => ({ nama: r.nama, tingkat: r.tingkat, urut: Number(r.urut) || 6, izin: Object.assign({}, r.izin), kustom: !!r.kustom });
async function catatRiwayatPeran(p, x) {
  await db.collection('peranRiwayat').add(Object.assign({ oleh: p.uid, olehNama: await namaPengguna(p.uid), olehPeran: p.nama, dipulihkan: false,
    createdAt: admin.firestore.FieldValue.serverTimestamp() }, x));
}
// akses halaman HRD (aturan Firestore memakai dokumen staff) mengikuti otoritas peran
async function sinkronStaffPeran(id) {
  if (puncakPeran(id)) return;
  const daftar = await bacaPeranAkses(), r = daftar[id], snap = await db.collection('karyawan').where('peran', '==', id).get(); if (snap.empty || !r) return;
  const batch = db.batch(); snap.forEach((d) => batch.set(db.doc('staff/' + d.id), { hrd: !!r.izin.aksesHrd, peran: id }, { merge: true })); await batch.commit();
}
exports.ubahPeran = onCall(async (req) => {
  const p = await pastikanKelolaPeran(req), d = req.data || {}, baru = !!d.baru;
  let id = String(d.id || ''); const nama = String(d.nama || '').trim().slice(0, 40);
  const simpanS = await db.doc('settings/peranAkses').get(), simpanan = simpanS.exists ? (simpanS.data().peran || {}) : {};
  if (baru) {
    if (!nama) throw new HttpsError('invalid-argument', 'Isi nama peran dulu.');
    if (Object.values(p.daftar).some((r) => String(r.nama).toLowerCase() === nama.toLowerCase())) throw new HttpsError('already-exists', 'Peran "' + nama + '" sudah ada.');
    const dasar = nama.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (m, c) => (c ? c.toUpperCase() : '')).replace(/^[^a-z]+/, '').slice(0, 24) || 'peran';
    id = dasar; let n = 2; while (p.daftar[id] || simpanan[id] || P.BAWAAN[id]) id = dasar + (n++);
  } else {
    if (!p.daftar[id]) throw new HttpsError('not-found', 'Peran tidak ditemukan.');
    cekBolehKelola(p, id);
  }
  const lama = baru ? null : p.daftar[id];
  let urut = Math.round(Number(d.urut)); if (!isFinite(urut)) urut = lama ? (Number(lama.urut) || 6) : 6;
  urut = id === 'karyawan' ? 9 : Math.max(2, Math.min(8, urut));
  if (!puncakPeran(p.peran) && urut <= p.urut) throw new HttpsError('permission-denied', 'Peran hanya bisa ditempatkan di bawah peranmu (urutan ' + (p.urut + 1) + ' atau lebih).');
  const tingkat = ['staff', 'spv', 'manajer', 'gm', 'kepalaOutlet'].includes(d.tingkat) ? d.tingkat : (lama ? lama.tingkat : 'staff');
  if (!puncakPeran(p.peran) && tingkat === 'gm') throw new HttpsError('permission-denied', 'Hanya Master yang bisa memberi jabatan General Manager.');
  const izin = {};
  P.IZIN.forEach(([k]) => { let v = !!(d.izin && d.izin[k]); if (!puncakPeran(p.peran) && !p.izin[k]) v = lama ? !!lama.izin[k] : false; izin[k] = v; });   // tidak bisa memberi otoritas yang tidak dimiliki
  const entri = { nama: (lama && lama.terkunciNama) ? lama.nama : (nama || (lama && lama.nama) || id), tingkat, urut, izin, dihapus: false };
  await db.doc('settings/peranAkses').set({ peran: { [id]: entri }, diubahOleh: p.uid, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  await catatRiwayatPeran(p, { aksi: baru ? 'tambah' : 'ubah', peranId: id, namaPeran: entri.nama, sebelum: lama ? salinPeran(lama) : null, sesudah: entri });
  if (!baru) await sinkronStaffPeran(id);
  denyut('peran');
  return { ok: true, id, nama: entri.nama };
});
exports.hapusPeran = onCall(async (req) => {
  const p = await pastikanKelolaPeran(req), id = String((req.data || {}).id || ''), r = p.daftar[id];
  if (!r) throw new HttpsError('not-found', 'Peran tidak ditemukan.');
  if (P.TIDAK_BISA_DIHAPUS.includes(id)) throw new HttpsError('failed-precondition', 'Peran ' + r.nama + ' bawaan sistem dan tidak bisa dihapus.');
  cekBolehKelola(p, id);
  const snap = await db.collection('karyawan').where('peran', '==', id).get();
  const aktif = snap.docs.filter((x) => x.get('approvalStatus') === 'approved' && x.get('active') !== false);
  if (aktif.length) throw new HttpsError('failed-precondition', 'Masih ada ' + aktif.length + ' karyawan aktif berperan ' + r.nama + '. Pindahkan dulu ke peran lain.');
  if (id === 'hrd') {   // akun HRD lama (hanya tanda staff.hrd, tanpa peran) memakai peran HRD
    const st = await db.collection('staff').where('hrd', '==', true).get(); let lama = 0;
    for (const s of st.docs) { if (s.get('master') === true) continue; const kw = await db.doc('karyawan/' + s.id).get(); const pr = kw.exists ? (kw.get('peran') || '') : ''; if (!pr || !p.daftar[pr]) lama++; }
    if (lama) throw new HttpsError('failed-precondition', 'Masih ada ' + lama + ' akun HRD lama yang memakai peran HRD. Atur peran mereka dulu.');
  }
  const lepas = snap.docs.map((x) => x.id), batch = db.batch();   // karyawan nonaktif/menunggu yang masih memegang peran ini dilepas (dicatat untuk pemulihan)
  lepas.forEach((u) => { batch.set(db.doc('karyawan/' + u), { peran: '' }, { merge: true }); batch.set(db.doc('staff/' + u), { hrd: false, peran: '' }, { merge: true }); });
  batch.set(db.doc('settings/peranAkses'), { peran: { [id]: Object.assign(salinPeran(r), { dihapus: true }) }, diubahOleh: p.uid, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  await batch.commit();
  await catatRiwayatPeran(p, { aksi: 'hapus', peranId: id, namaPeran: r.nama, sebelum: salinPeran(r), sesudah: null, anggotaDilepas: lepas });
  denyut('peran');
  return { ok: true, dilepas: lepas.length };
});
exports.riwayatPeran = onCall(async (req) => {
  const p = await peranPengguna(req);
  if (!puncakPeran(p.peran) && !p.izin.kelolaPeran && !p.izin.aturPeran) throw new HttpsError('permission-denied', 'Peranmu tidak bisa melihat riwayat peran.');
  const s = await db.collection('peranRiwayat').orderBy('createdAt', 'desc').limit(60).get();
  return { puncak: puncakPeran(p.peran), riwayat: s.docs.map((x) => { const v = x.data(); return { id: x.id, aksi: v.aksi, peranId: v.peranId, namaPeran: v.namaPeran, olehNama: v.olehNama, olehPeran: v.olehPeran,
    waktu: v.createdAt ? v.createdAt.toMillis() : 0, dipulihkan: !!v.dipulihkan, dipulihkanNama: v.dipulihkanNama || '', anggota: (v.anggotaDilepas || []).length,
    bisaPulihkan: puncakPeran(p.peran) && v.aksi === 'hapus' && !v.dipulihkan }; }) };
});
exports.pulihkanPeran = onCall(async (req) => {
  const p = await peranPengguna(req);
  if (!puncakPeran(p.peran)) throw new HttpsError('permission-denied', 'Hanya Master yang bisa memulihkan penghapusan peran.');
  const rid = String((req.data || {}).id || ''); if (!rid) throw new HttpsError('invalid-argument', 'Riwayat kosong.');
  const rs = await db.doc('peranRiwayat/' + rid).get(); if (!rs.exists) throw new HttpsError('not-found', 'Riwayat tidak ditemukan.');
  const x = rs.data(); if (x.aksi !== 'hapus') throw new HttpsError('failed-precondition', 'Hanya penghapusan yang bisa dipulihkan.');
  if (x.dipulihkan) throw new HttpsError('failed-precondition', 'Penghapusan ini sudah dipulihkan.');
  if (p.daftar[x.peranId]) throw new HttpsError('failed-precondition', 'Peran ' + x.namaPeran + ' sudah ada lagi.');
  const s = x.sebelum || {}, now = admin.firestore.FieldValue.serverTimestamp(), batch = db.batch(), nama = await namaPengguna(p.uid);
  batch.set(db.doc('settings/peranAkses'), { peran: { [x.peranId]: { nama: s.nama || x.namaPeran, tingkat: s.tingkat || 'staff', urut: Number(s.urut) || 6, izin: s.izin || {}, dihapus: false } }, diubahOleh: p.uid, updatedAt: now }, { merge: true });
  let kembali = 0;
  for (const u of (x.anggotaDilepas || [])) {   // kembalikan peran karyawan yang dilepas, selama belum diberi peran lain
    const kw = await db.doc('karyawan/' + u).get(); if (!kw.exists || kw.get('peran')) continue;
    batch.set(db.doc('karyawan/' + u), { peran: x.peranId }, { merge: true }); batch.set(db.doc('staff/' + u), { hrd: !!(s.izin && s.izin.aksesHrd), peran: x.peranId }, { merge: true }); kembali++;
  }
  batch.set(rs.ref, { dipulihkan: true, dipulihkanOleh: p.uid, dipulihkanNama: nama, dipulihkanPada: now }, { merge: true });
  await batch.commit();
  await catatRiwayatPeran(p, { aksi: 'pulihkan', peranId: x.peranId, namaPeran: s.nama || x.namaPeran, sebelum: null, sesudah: s, riwayatAsal: rid });
  denyut('peran');
  return { ok: true, nama: s.nama || x.namaPeran, kembali };
});
exports.simpanPeranAkses = onCall(async (req) => {
  const p = await peranPengguna(req);
  if (p.peran !== 'master' && p.peran !== 'gm') throw new HttpsError('permission-denied', 'Hanya Master atau GM yang bisa mengubah otoritas peran.');
  const masuk = (req.data && req.data.peran) || {}, simpan = {};
  Object.keys(masuk).forEach((id) => {
    if (id === 'master' || !/^[a-zA-Z][a-zA-Z0-9]{1,29}$/.test(id)) return;
    const x = masuk[id] || {}, izin = {};
    P.IZIN.forEach(([k]) => { izin[k] = !!(x.izin && x.izin[k]); });
    simpan[id] = { nama: String(x.nama || '').slice(0, 40), tingkat: x.tingkat || 'staff', izin, dihapus: !!x.dihapus };
  });
  await db.doc('settings/peranAkses').set({ peran: simpan, diubahOleh: p.uid, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  // akses halaman HRD (aturan Firestore memakai dokumen staff) ikut disesuaikan untuk semua pemegang peran
  const daftar = await bacaPeranAkses(), snap = await db.collection('karyawan').where('peran', '!=', '').get(), batch = db.batch();
  snap.forEach((d) => { const r = daftar[d.get('peran')]; if (!r || d.get('peran') === 'master') return; batch.set(db.doc('staff/' + d.id), { hrd: !!r.izin.aksesHrd, peran: d.get('peran') }, { merge: true }); });
  await batch.commit();
  return { ok: true };
});
exports.aturPeran = onCall(async (req) => {
  const p = await peranPengguna(req);
  if (!p.izin.aturPeran) throw new HttpsError('permission-denied', 'Peranmu (' + p.nama + ') tidak punya otoritas mengangkat peran.');
  const uid = String((req.data && req.data.uid) || ''), peran = String((req.data && req.data.peran) || 'karyawan');
  if (!uid) throw new HttpsError('invalid-argument', 'Karyawan kosong.');
  const diriSendiri = uid === p.uid;
  // Master/GM boleh mengubah perannya sendiri, tapi hanya antar-peran puncak (Master ⇄ GM) supaya tidak kehilangan akses
  if (diriSendiri && !((p.peran === 'master' || p.peran === 'gm') && (peran === 'master' || peran === 'gm'))) throw new HttpsError('failed-precondition', diriSendiri && (p.peran === 'master' || p.peran === 'gm') ? 'Peranmu sendiri hanya bisa diganti antara Master dan GM, supaya akses Master tidak hilang.' : 'Peran sendiri tidak bisa diubah. Minta Master atau pemegang peran lain.');
  const role = p.daftar[peran]; if (!role) throw new HttpsError('invalid-argument', 'Peran tidak dikenal.');
  const [kw, st] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('staff/' + uid).get()]);
  if (!kw.exists) throw new HttpsError('not-found', 'Data karyawan tidak ditemukan.');
  if (!puncakPeran(p.peran)) {   // hierarki (owner 1 Des 2026): hanya memberi/mengubah peran di bawah peran sendiri
    if (peran !== 'karyawan' && urutPeran(p.daftar, peran) <= p.urut) throw new HttpsError('permission-denied', 'Kamu hanya bisa memberi peran di bawah peranmu (' + p.nama + ').');
    const kini = kw.data().peran || ''; if (kini && p.daftar[kini] && urutPeran(p.daftar, kini) <= p.urut) throw new HttpsError('permission-denied', (kw.data().namaLengkap || 'Karyawan ini') + ' berperan ' + p.daftar[kini].nama + ' (setara atau di atas peranmu), jadi perannya tidak bisa kamu ubah.');
  }
  const targetMaster = st.exists && st.data().master === true;
  const puncak = (x) => x === 'master' || x === 'gm';
  if ((puncak(peran) || targetMaster || puncak(kw.data().peran)) && !puncak(p.peran)) throw new HttpsError('permission-denied', 'Hanya Master atau GM yang bisa mengangkat atau menurunkan Master/GM.');
  if (peran === 'kepalaOutlet' && !kw.data().outlet) throw new HttpsError('failed-precondition', 'Atur lokasi absen karyawan ini dulu sebelum dijadikan Captain / Koordinator.');
  const batch = db.batch(), now = admin.firestore.FieldValue.serverTimestamp();
  batch.set(db.doc('karyawan/' + uid), { peran: peran === 'karyawan' ? '' : peran, strukturalLevel: role.tingkat, peranDiubahOleh: p.uid, peranDiubahPada: now }, { merge: true });
  batch.set(db.doc('karyawanHR/' + uid), { strukturalLevel: role.tingkat, updatedAt: now }, { merge: true });
  if (peran === 'master' || (peran === 'gm' && (targetMaster || diriSendiri))) batch.set(db.doc('staff/' + uid), { master: true, super: true, admin: true, hrd: true, peran, name: kw.data().namaLengkap || '' }, { merge: true });   // GM setara Master: akun Master tetap Master
  else if (role.izin.aksesHrd || st.exists) batch.set(db.doc('staff/' + uid), { master: false, hrd: !!role.izin.aksesHrd, peran, name: kw.data().namaLengkap || '' }, { merge: true });
  await batch.commit();
  await db.collection('karyawanNotif').add({ karyawanUid: uid, isRead: false, createdAt: now, title: 'Peran Diperbarui', body: 'Peranmu sekarang: ' + role.nama + '.' });
  return { ok: true, peran, nama: role.nama };
});

// ---------------------------------------------------------------- hapus data absensi (mis. masa uji coba)
// Menghapus catatan absen beserta fotonya, dan (opsional) lembur otomatis yang terbentuk dari absen keluar di rentang itu.
exports.hapusAbsensi = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'hapusAbsensi');
  const d = req.data || {};
  let docs = [];
  if (Array.isArray(d.ids) && d.ids.length) {
    if (d.ids.length > 50) throw new HttpsError('invalid-argument', 'Maksimal 50 catatan sekali hapus.');
    docs = (await Promise.all(d.ids.map((id) => db.doc('attendance/' + String(id)).get()))).filter((x) => x.exists);
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.dari || '') || !/^\d{4}-\d{2}-\d{2}$/.test(d.sampai || '') || d.dari > d.sampai) throw new HttpsError('invalid-argument', 'Isi rentang tanggal yang benar.');
    const mulai = new Date(d.dari + 'T00:00:00+07:00'), akhir = new Date(d.sampai + 'T23:59:59.999+07:00');
    const snap = await db.collection('attendance').where('createdAt', '>=', mulai).where('createdAt', '<=', akhir).get();
    docs = snap.docs.filter((x) => !d.uid || x.get('karyawanUid') === d.uid);
  }
  let lembur = 0, foto = 0;
  for (let i = 0; i < docs.length; i += 400) { const b = db.batch(); docs.slice(i, i + 400).forEach((x) => b.delete(x.ref)); await b.commit(); }
  await Promise.all(docs.map(async (x) => { const p = x.get('photoPath'); if (p) { try { await bucket().file(p).delete(); foto++; } catch (e) {} } }));
  if (d.hapusLembur && d.dari && d.sampai) {
    const ls = await db.collection('lembur').where('tanggal', '>=', d.dari).where('tanggal', '<=', d.sampai).get();
    const del = ls.docs.filter((x) => !d.uid || x.get('karyawanUid') === d.uid);
    for (let i = 0; i < del.length; i += 400) { const b = db.batch(); del.slice(i, i + 400).forEach((x) => b.delete(x.ref)); await b.commit(); }
    lembur = del.length;
  }
  await db.collection('logHapusAbsensi').add({ oleh, jumlah: docs.length, lembur, dari: d.dari || '', sampai: d.sampai || '', uid: d.uid || '', ids: (d.ids || []).slice(0, 50), pada: admin.firestore.FieldValue.serverTimestamp() });
  return { absen: docs.length, foto, lembur };
});

// hapus pengajuan cuti, lembur, slip payroll, atau laporan WFA (beserta foto/berkasnya), mis. data masa uji coba
const KOLEKSI_HAPUS = { cuti: 'cuti', lembur: 'lembur', payroll: 'payroll', wfa: 'wfaLaporan', izin: 'izin' };   // izin: mis. data uji coba WFA (owner 2 Des 2026), absen WFA yang terkait ikut terhapus
exports.hapusData = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'hapusAbsensi');
  const d = req.data || {}, kol = KOLEKSI_HAPUS[d.jenis];
  if (d.jenis === 'payroll') await pastikanPayroll(req);   // payroll dikunci: Master, GM, Manajer HRD
  if (!kol) throw new HttpsError('invalid-argument', 'Jenis data tidak dikenal.');
  let docs = [];
  if (d.jenis === 'payroll' && d.periode) {
    if (!/^\d{4}-\d{2}$/.test(d.periode)) throw new HttpsError('invalid-argument', 'Periode tidak valid.');
    docs = (await db.collection('payroll').where('periode', '==', d.periode).get()).docs;
  } else {
    const ids = (Array.isArray(d.ids) ? d.ids : []).map(String).filter(Boolean);
    if (!ids.length || ids.length > 50) throw new HttpsError('invalid-argument', 'Pilih 1–50 data.');
    docs = (await Promise.all(ids.map((id) => db.doc(kol + '/' + id).get()))).filter((x) => x.exists);
  }
  if (d.jenis === 'izin' && docs.length) {   // absen WFA yang menempel pada izin ini ikut dihapus
    for (const x of docs.slice()) { const as = await db.collection('attendance').where('wfaIzin', '==', x.id).get(); as.forEach((a) => docs.push(a)); } }
  const berkas = [];
  docs.forEach((x) => { const v = x.data(); [v.buktiPath, v.photoPath, v.filePath].concat(v.dokumenPaths || []).forEach((p) => { if (p && typeof p === 'string' && !/^https?:/.test(p)) berkas.push(p); }); });
  for (let i = 0; i < docs.length; i += 400) { const b = db.batch(); docs.slice(i, i + 400).forEach((x) => b.delete(x.ref)); await b.commit(); }
  await Promise.all(berkas.map(async (p) => { try { await bucket().file(p).delete(); } catch (e) {} }));
  if (d.jenis === 'izin') await denyut('izin', 'absen');
  await db.collection('logHapusAbsensi').add({ oleh, jenis: d.jenis, jumlah: docs.length, ids: docs.map((x) => x.id).slice(0, 50), periode: d.periode || '', pada: admin.firestore.FieldValue.serverTimestamp() });
  return { dihapus: docs.length, berkas: berkas.length };
});

// ---------------------------------------------------------------- tim atasan (tab "Tim saya" di /tim)
// Cakupan tim bisa diatur per atasan (karyawan.cakupan = { divisi:[…], outlet:[…] }). Bila kosong, aturan bawaan:
// GM = semua; Captain / Koordinator = outletnya; Manajer = divisinya (manajer pabrik: Production + Logistics + Operasional Pabrik); SPV = divisi & sub-divisinya.
const DIVISI_PABRIK = ['Production', 'Logistics', 'Operasional Pabrik'];
const DIVISI_OUTLET = ['Outlet Operations', 'Business Development'];   // Business Development termasuk Outlet (pemilik 30 Nov)
// Area outlet (pemilik 30 Nov). Area 1 Jogja & sekitarnya, Area 2 Solo Raya, Area 3 Semarang & sekitarnya.
const AREA_OUTLET = [
  [1, /nusa ?indah|jakal|tajem|godean|umy|rajawali|merbabu|muntilan|magelang|temanggung/i],
  [2, /solo|\bums\b|\buns\b|makamhaji|boyolali|sukoharjo|sragen|karanganyar|laweyan|nusukan/i],
  [3, /semarang|unnes|undip|udinus|unimus|kedungmundu|uksw|salatiga|ambarawa|ngaliyan|sampangan|gajah/i],
];
function areaOutlet(nama) { const n = String(nama || ''); for (const [a, re] of AREA_OUTLET) if (re.test(n)) return a; return 0; }
// SPV outlet bawaan per area (dipakai bila HRD belum mengatur cakupan sendiri)
// dicocokkan dengan NAMA LENGKAP (huruf kecil, tanpa spasi ganda) supaya tidak tertukar dengan karyawan bernama depan sama
const SPV_AREA = { 'dita ariyani putri': 1, 'rizqon abdillah': 2, 'rinjani avivah ayusiwi haryanto': 2, 'berliana putri sukmajati': 3, 'edho gani har': 3 };
function lingkupDari(kw, hr) {
  const lvl = (hr && hr.strukturalLevel) || kw.strukturalLevel || 'staff';
  const c = kw.cakupan || {}, div = (c.divisi || []).filter(Boolean), out = (c.outlet || []).filter(Boolean);
  const myDiv = (hr && hr.divisi) || kw.divisi || '', mySub = (hr && hr.subDivisi) || kw.subDivisi || '';
  if (lvl === 'gm') return { lvl, semua: true };
  if (div.length || out.length) return { lvl, divisi: div, outlet: out };
  if (lvl === 'kepalaOutlet') return { lvl, divisi: [], outlet: kw.outlet ? [kw.outlet] : [] };
  if (lvl === 'manajer') return { lvl, divisi: DIVISI_PABRIK.includes(myDiv) ? DIVISI_PABRIK.slice() : DIVISI_OUTLET.includes(myDiv) ? DIVISI_OUTLET.slice() : (myDiv ? [myDiv] : []), outlet: [] };
  if (myDiv === 'Outlet Operations' && lvl !== 'manajer') { const a = SPV_AREA[String(kw.namaLengkap || '').trim().toLowerCase().replace(/\s+/g, ' ')]; if (a) return { lvl: 'spv', divisi: [], outlet: [], area: a, spv: true }; }   // SPV area outlet (walau level di sheet belum "Supervisor")
  if (lvl === 'spv') return { lvl, divisi: myDiv ? [myDiv] : [], outlet: [], spv: true };   // SPV memimpin divisinya; HRD bisa mempersempit lewat cakupan (mis. per area)
  return { lvl, kosong: true };
}
function masukTim(l, o) {
  if (!l || l.kosong) return false; if (l.semua) return true;
  if (l.lvl === 'spv' && ['spv', 'manajer', 'gm'].includes(o.strukturalLevel)) return false;
  if (l.lvl === 'manajer' && ['manajer', 'gm'].includes(o.strukturalLevel)) return false;
  if ((l.divisi || []).includes(o.divisi)) return true;
  if ((l.outlet || []).includes(o.outlet)) return true;
  if (l.area && o.divisi === 'Outlet Operations' && areaOutlet(o.outlet) === l.area) return true;
  if (l.divSub && o.divisi === l.divSub[0] && (o.subDivisi || '') === (l.divSub[1] || '')) return true;
  return false;
}
// Hemat Firestore (owner 2026-12-04): daftar karyawan approved + karyawanHR (±1.040 dok) dulu dibaca ulang di
// setiap panggilan timDari/trenKehadiran/saranSP/aturanGradingAmbil. Sekarang disimpan di memori instance 3 menit.
let _karCache = null, _karJalan = null;
const snapPalsu = (rows) => ({ size: rows.length, docs: rows.map((r) => ({ id: r.id, data: () => r.d, get: (k) => r.d[k] })), forEach(cb) { this.docs.forEach(cb); } });
// hemat baca (audit 13 Des 2026): hanya karyawan aktif (dulu semua approved ≈534 + semua karyawanHR ≈534 tiap 3 menit per fungsi),
// karyawanHR diambil per orang aktif saja, dan disimpan 10 menit per instance. Semua pemanggil memang melewati yang nonaktif.
async function muatKaryawanAktif() {
  const C = db.collection('karyawan').where('approvalStatus', '==', 'approved');
  const [k, nSemua, nNon] = await Promise.all([C.where('active', '==', true).get(), C.count().get().then((x) => x.data().count), C.where('active', '==', false).count().get().then((x) => x.data().count)]);
  // ada dokumen tanpa field active (boolean)? → cara lama supaya tidak ada yang terlewat
  const kd = k.size + nNon < nSemua ? (await C.get()).docs : k.docs;
  const refs = kd.filter((d) => d.get('active') !== false).map((d) => db.doc('karyawanHR/' + d.id));
  const h = refs.length ? await db.getAll(...refs, { fieldMask: ['divisi', 'subDivisi', 'strukturalLevel'] }) : [];
  _karCache = { at: Date.now(), k: kd.map((d) => ({ id: d.id, d: d.data() })), h: h.filter((d) => d.exists).map((d) => ({ id: d.id, d: d.data() })) };
}
let _outCache = null;   // daftar outlet untuk absen: dulu dibaca utuh (±40 dok) tiap absen, kini 10 menit per instance
async function outletsCache() { if (_outCache && Date.now() - _outCache.at < 600e3) return _outCache.v;
  const v = (await db.collection('outlets').get()).docs.map((x) => x.data()); _outCache = { at: Date.now(), v }; return v; }
// cache bersama semua fungsi & instance: dok cacheHRD/karyawanAktif (JSON) — 1 baca, dibangun ulang paling sering 10 menit sekali
const _tsBalik = (k, v) => (v && typeof v === 'object' && typeof v._seconds === 'number' && typeof v._nanoseconds === 'number' && Object.keys(v).length === 2) ? new admin.firestore.Timestamp(v._seconds, v._nanoseconds) : v;
async function muatKaryawanAktifBersama() {
  const ref = db.doc('cacheHRD/karyawanAktif');
  try { const c = await ref.get(); if (c.exists && Date.now() - (c.get('at') || 0) < 600e3) { const x = JSON.parse(c.get('json'), _tsBalik); _karCache = { at: c.get('at'), k: x.k, h: x.h }; return; } } catch (e) { console.warn('cache karyawan bersama', e.message); }
  await muatKaryawanAktif();
  try { const json = JSON.stringify({ k: _karCache.k, h: _karCache.h }); if (json.length < 900000) await ref.set({ at: _karCache.at, json }); } catch (e) { console.warn('tulis cache karyawan', e.message); }
}
async function karyawanAktifCache() {
  if (_karCache && Date.now() - _karCache.at < 600e3) return [snapPalsu(_karCache.k), snapPalsu(_karCache.h)];
  if (!_karJalan) _karJalan = muatKaryawanAktifBersama().finally(() => { _karJalan = null; });
  await _karJalan;
  return [snapPalsu(_karCache.k), snapPalsu(_karCache.h)];
}
async function timDari(uid) {
  const [kw, hr] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get()]);
  // audit keamanan 19 Des 2026: lingkup tim hanya untuk akun karyawan yang sudah disetujui & aktif
  if (!kw.exists || kw.data().approvalStatus !== 'approved' || kw.data().active === false) return { lingkup: { lvl: 'staff', kosong: true }, anggota: [] };
  const l = lingkupDari(kw.data() || {}, hr.data() || {});
  if (l.kosong) return { lingkup: l, anggota: [] };
  const [snapK, snapH] = await karyawanAktifCache();
  const hrMap = {}; snapH.forEach((d) => { hrMap[d.id] = d.data(); });
  const anggota = [];
  snapK.forEach((d) => { const x = d.data(); if (x.active === false || x.isDummy || d.id === uid) return; const h = hrMap[d.id] || {};
    const o = { uid: d.id, nama: x.namaLengkap || '', outlet: x.outlet || '', divisi: h.divisi || x.divisi || '', subDivisi: h.subDivisi || x.subDivisi || '', posisi: x.posisi || '', fotoProfil: '', strukturalLevel: h.strukturalLevel || x.strukturalLevel || 'staff', peran: x.peran || '' };
    if (masukTim(l, o)) anggota.push(o); });
  return { lingkup: l, anggota };
}
function tglJkt(d) { return tanggalJkt(d); }
exports.timSaya = onCall(async (req) => {
  const uid = butuhLogin(req);
  const { lingkup, anggota } = await timDari(uid);
  if (lingkup.kosong) return { atasan: false };
  const ids = new Set(anggota.map((a) => a.uid)), tanggal = (req.data && /^\d{4}-\d{2}-\d{2}$/.test(req.data.tanggal || '')) ? req.data.tanggal : tglJkt(new Date());
  const mulai = new Date(tanggal + 'T00:00:00+07:00'), akhir = new Date(tanggal + 'T23:59:59.999+07:00');
  // ringan = hanya untuk angka badge (tanpa absen/jadwal hari ini & cek aturan cuti) — audit 13 Des 2026
  const ringan = !!(req.data && req.data.ringan), kosong = snapPalsu([]);
  const jadwalHari = () => { const u = [...ids]; if (!u.length) return kosong; if (u.length > 300) return db.collection('jadwal').where('tanggal', '==', tanggal).get();
    return db.getAll(...u.map((x) => db.doc('jadwal/' + x + '_' + tanggal))).then((ds) => snapPalsu(ds.filter((d) => d.exists).map((d) => ({ id: d.id, d: d.data() })))); };
  const bs = await db.collection('attendance').where('backupStatus', '==', 'menunggu').get();
  const [cs, ls, as, js, is] = await Promise.all([
    db.collection('cuti').where('status', '==', 'pending').get(),
    db.collection('lembur').where('status', '==', 'pending').get(),
    ringan ? kosong : absenRentang([...ids], mulai, akhir),
    ringan ? kosong : jadwalHari(),
    db.collection('izin').where('status', '==', 'pending').get(),
  ]);
  const [tjS, tsS] = await Promise.all([db.collection('tukarJam').where('status', '==', 'pending').get(), db.collection('tukarShift').where('status', '==', 'menunggu').get()]);
  const tukarJam = tjS.docs.filter((d) => ids.has(d.get('karyawanUid'))).map((d) => { const x = d.data(); return { id: d.id, uid: x.karyawanUid, nama: x.nama, tanggal: x.tanggal, jenis: x.jenis, jam: x.jam, menit: x.menit, alasan: x.alasan || '', jadwalAsal: x.jadwalAsal || {} }; });
  const tukarShift = tsS.docs.filter((d) => ids.has(d.get('pengajuUid'))).map((d) => { const x = d.data(); return { id: d.id, mode: x.mode, nama: x.pengajuNama, rekan: x.rekanNama || '', tanggal: x.tanggal, tanggal2: x.tanggal2 || '', jadwalSaya: x.jadwalSaya, jadwalRekan: x.jadwalRekan || null, jadwalSaya2: x.jadwalSaya2 || null, jadwalRekan2: x.jadwalRekan2 || null, usulan: x.usulan || null, alasan: x.alasan || '' }; });
  const izin = is.docs.filter((d) => ids.has(d.get('karyawanUid'))).map((d) => ringkasIzin(d.data(), d.id)).sort((a, b) => a.ts - b.ts);
  const nama = {}; anggota.forEach((a) => { nama[a.uid] = a.nama; });
  const cutiRaw = cs.docs.filter((d) => ids.has(d.get('karyawanUid')));
  const cuti = cutiRaw.map((d) => { const x = d.data(); return { id: d.id, uid: x.karyawanUid, nama: nama[x.karyawanUid] || '', jenisCuti: x.jenisCuti || '', tanggalMulai: x.tanggalMulai || '', tanggalSelesai: x.tanggalSelesai || '', alasan: x.alasan || '', buktiPath: x.buktiPath || '', dokumenPaths: x.dokumenPaths || [] }; });
  const lembur = ls.docs.filter((d) => ids.has(d.get('karyawanUid'))).map((d) => { const x = d.data(); return { tabung: x.tabung === true, id: d.id, uid: x.karyawanUid, nama: nama[x.karyawanUid] || '', tanggal: x.tanggal || '', jamKeluarAktual: x.jamKeluarAktual || '', jamSelesaiJadwal: x.jamSelesaiJadwal || '', durasiLemburMenit: x.durasiLemburMenit || 0, alasan: x.alasan || '', rencanaSelesai: x.rencanaSelesai || '' }; });
  const absen = as.docs.filter((d) => ids.has(d.get('karyawanUid'))).map((d) => { const x = d.data(); return { uid: x.karyawanUid, type: x.type, ts: x.createdAt ? x.createdAt.toMillis() : 0, outlet: x.outlet || '', wajah: x.wajah ? x.wajah.status : '' }; });
  const jadwal = js.docs.filter((d) => ids.has(d.get('karyawanUid'))).map((d) => { const x = d.data(); return { uid: x.karyawanUid, jamMulai: x.jamMulai || '', jamSelesai: x.jamSelesai || '', libur: x.libur === true, keterangan: x.keterangan || '' }; });
  const backup = bs.docs.filter((d) => ids.has(d.get('karyawanUid'))).map((d) => { const x = d.data(); return { id: d.id, uid: x.karyawanUid, nama: nama[x.karyawanUid] || '', outlet: x.outlet || '', outletAsal: x.outletAsal || '', jarak: x.jarak, ts: x.createdAt ? x.createdAt.toMillis() : 0, photoPath: x.photoPath || '', wajah: x.wajah ? x.wajah.status : '' }; }).sort((a, b) => b.ts - a.ts);
  if (ringan) return { atasan: true, ringan: true, cuti: cuti.map((c) => ({ id: c.id })), lembur: lembur.map((c) => ({ id: c.id })), backup: backup.map((c) => ({ id: c.id })), izin: izin.map((c) => ({ id: c.id })), tukarJam: tukarJam.map((c) => ({ id: c.id })), tukarShift: tukarShift.map((c) => ({ id: c.id })) };
  if (cuti.length) { const listCuti = await aturanCutiList(); await Promise.all(cuti.map(async (c) => { try { const p = await periksaCuti(c.uid, c.jenisCuti, c.tanggalMulai, c.tanggalSelesai, c.id, listCuti); c.cek = { blokir: p.blokir, peringatan: p.peringatan, info: p.info, kuota: p.kuota || null, hari: p.hari || 0, dibayar: p.jenis ? p.jenis.dibayar : true }; } catch (e) { /* lewati */ } })); }
  return { atasan: true, lingkup, tanggal, anggota, cuti, lembur, absen, jadwal, backup, izin, tukarJam, tukarShift };
});
exports.putuskanTim = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {};
  if (d.jenis === 'izin') return putuskanIzin(d.id, !!d.setuju, d.catatan, uid, true);
  if (d.jenis === 'tukarjam' || d.jenis === 'tukarshift') return putuskanTukar(d.jenis, d.id, !!d.setuju, d.catatan, uid);
  if (d.jenis === 'backup') {
    const ref = db.doc('attendance/' + String(d.id || '')), s = await ref.get();
    if (!s.exists) throw new HttpsError('not-found', 'Absen tidak ditemukan.');
    const x = s.data(); if (x.backupStatus !== 'menunggu') throw new HttpsError('failed-precondition', 'Absen backup ini sudah diputuskan.');
    const { anggota } = await timDari(uid);
    if (!anggota.some((a) => a.uid === x.karyawanUid)) throw new HttpsError('permission-denied', 'Karyawan ini bukan anggota timmu.');
    const setuju = !!d.setuju, catatan = String(d.catatan || '').slice(0, 300), now = admin.firestore.FieldValue.serverTimestamp();
    const pk = await db.doc('karyawan/' + uid).get();
    await ref.set({ backupStatus: setuju ? 'disetujui' : 'ditolak', backupOleh: uid, backupOlehNama: (pk.exists && pk.get('namaLengkap')) || '', backupPada: now, backupCatatan: catatan }, { merge: true });
    const tgl = x.createdAt ? tanggalJkt(x.createdAt.toDate()) : '';
    await db.collection('karyawanNotif').add({ karyawanUid: x.karyawanUid, isRead: false, createdAt: now,
      title: 'Absen backup ' + (setuju ? 'di-ACC' : 'ditolak'),
      body: 'Absen backup di ' + (x.outlet || '-') + (tgl ? ' tanggal ' + tgl : '') + (setuju ? ' sudah di-ACC atasan dan terhitung masuk.' : ' ditolak atasan, belum terhitung masuk.') + (catatan ? ' Catatan: ' + catatan : '') });
    await denyut('absen');
    return { ok: true };
  }
  const kol = d.jenis === 'lembur' ? 'lembur' : d.jenis === 'cuti' ? 'cuti' : '';
  if (!kol || !d.id) throw new HttpsError('invalid-argument', 'Data tidak lengkap.');
  const ref = db.doc(kol + '/' + String(d.id)), s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
  const x = s.data(); if (x.status !== 'pending') throw new HttpsError('failed-precondition', 'Pengajuan ini sudah diputuskan.');
  const { anggota } = await timDari(uid);
  if (!anggota.some((a) => a.uid === x.karyawanUid)) throw new HttpsError('permission-denied', 'Karyawan ini bukan anggota timmu.');
  const setuju = !!d.setuju, catatan = String(d.catatan || '').slice(0, 300), now = admin.firestore.FieldValue.serverTimestamp();
  const [pk, ph] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get()]);
  const lvlP = (ph.exists && ph.get('strukturalLevel')) || (pk.exists && pk.get('strukturalLevel')) || '';
  await ref.set({ diputuskanOlehNama: (pk.exists && pk.get('namaLengkap')) || '', diputuskanOlehPeran: { spv: 'SPV', manajer: 'Manajer', gm: 'GM', kepalaOutlet: 'Captain / Koordinator' }[lvlP] || 'Atasan' }, { merge: true });
  await ref.set(kol === 'cuti' ? { status: setuju ? 'approved' : 'ditolak', catatanHRD: catatan, approvedBy: uid, approvedAt: now } : { status: setuju ? 'approved' : 'ditolak', catatan, approvedBy: uid, approvedAt: now }, { merge: true });
  await db.collection('karyawanNotif').add({ karyawanUid: x.karyawanUid, isRead: false, createdAt: now,
    title: (kol === 'cuti' ? 'Cuti ' : 'Lembur ') + (setuju ? 'Disetujui' : 'Ditolak'),
    body: kol === 'cuti' ? 'Pengajuan ' + (x.jenisCuti || 'cuti') + ' (' + (x.tanggalMulai || '') + ' s/d ' + (x.tanggalSelesai || '') + ') ' + (setuju ? 'disetujui atasan.' : 'ditolak atasan.') + (catatan ? ' Catatan: ' + catatan : '')
      : 'Lembur ' + (x.tanggal || '') + ' ' + (setuju ? 'disetujui atasan.' : 'ditolak atasan.') + (catatan ? ' Catatan: ' + catatan : '') });
  if (kol === 'cuti' && setuju) { try { await terapkanCutiKeJadwal(d.id, x, (pk.exists && pk.get('namaLengkap')) || 'Atasan'); } catch (e) { console.error('cuti→jadwal', e); } }
  await denyut(kol, 'jadwal');
  return { ok: true };
});
// Cuti / izin / sakit yang disetujui → jadwal hari-hari itu otomatis jadi libur berketerangan jenis cutinya.
// Ditandai source 'web' (dengan versi sheet tersimpan) supaya sinkron sheet tidak menimpanya; bisa dipulihkan lewat "Hapus jadwal web".
function labelCuti(j) { const t = String(j || '').toLowerCase(); if (/sakit/.test(t)) return 'Sakit'; if (/izin|ijin/.test(t)) return 'Izin'; if (/melahirkan|hamil/.test(t)) return 'Cuti melahirkan'; return 'Cuti'; }
async function terapkanCutiKeJadwal(cutiId, x, oleh, kol) {
  const uid = x.karyawanUid, a = String(x.tanggalMulai || ''), b = String(x.tanggalSelesai || x.tanggalMulai || '');
  if (!uid || !/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b) || b < a) return 0;
  const label = labelCuti(x.jenisCuti), now = admin.firestore.FieldValue.serverTimestamp();
  const kw = (await db.doc('karyawan/' + uid).get()).data() || {}, hr = (await db.doc('karyawanHR/' + uid).get()).data() || {};
  const batch = db.batch(); let n = 0;
  for (let t = new Date(a + 'T12:00:00Z'); t <= new Date(b + 'T12:00:00Z') && n < 62; t.setUTCDate(t.getUTCDate() + 1)) {
    const tgl = t.toISOString().slice(0, 10), ref = db.doc('jadwal/' + uid + '_' + tgl), lama = await ref.get(), lv = lama.exists ? lama.data() : null;
    const cap = lv ? (lv.source === 'web' ? (lv.sheetHashSaatEdit || '') : (lv.sheetHash || capJadwal(lv))) : '';
    batch.set(ref, { karyawanUid: uid, tanggal: tgl, jamMulai: '', jamSelesai: '', libur: true, keterangan: label + (x.jenisCuti && label === 'Cuti' && !/^cuti$/i.test(x.jenisCuti) ? ' · ' + x.jenisCuti : ''),
      cuti: { id: cutiId, jenis: x.jenisCuti || '', label }, tugas: lv ? (lv.tugas || '') : '', sumber: lv ? (lv.sumber || '') : 'Cuti',
      divisi: hr.divisi || kw.divisi || '', subDivisi: hr.subDivisi || kw.subDivisi || '', outlet: kw.outlet || '', source: 'web', sheetHashSaatEdit: cap,
      ...(lv && lv.source !== 'web' ? { versiSheet: { jamMulai: lv.jamMulai || '', jamSelesai: lv.jamSelesai || '', libur: lv.libur === true, keterangan: lv.keterangan || '', tugas: lv.tugas || '', sumber: lv.sumber || '', divisi: lv.divisi || '', subDivisi: lv.subDivisi || '', outlet: lv.outlet || '', sheetHash: lv.sheetHash || cap } } : {}),
      webOleh: 'cuti', webOlehNama: label + ' disetujui ' + oleh, webPada: now, updatedAt: now }, { merge: true });
    n++;
  }
  batch.set(db.collection('karyawanNotif').doc(), { karyawanUid: uid, isRead: false, createdAt: now, title: 'Jadwal diperbarui: ' + label,
    body: 'Jadwalmu ' + a + (b !== a ? ' s/d ' + b : '') + ' otomatis diubah menjadi ' + label + ' karena pengajuanmu sudah disetujui.' });
  await batch.commit();
  await db.doc((kol || 'cuti') + '/' + cutiId).set({ jadwalDiterapkan: n }, { merge: true });
  return n;
}
// dipakai jalur persetujuan lain (mis. Captain / Koordinator di halaman HRD): terapkan cuti yang sudah disetujui ke jadwal
exports.terapkanCuti = onCall(async (req) => {
  const uid = butuhLogin(req), id = String((req.data && req.data.id) || ''), s = await db.doc('cuti/' + id).get();
  if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
  const x = s.data(); if (x.status !== 'approved') throw new HttpsError('failed-precondition', 'Cuti belum disetujui.');
  const p = await peranPengguna(req), { anggota } = await timDari(uid);
  if (!p.izin.setujuiCuti && !anggota.some((a) => a.uid === x.karyawanUid)) throw new HttpsError('permission-denied', 'Bukan anggota timmu.');
  if (x.jadwalDiterapkan) return { ok: true, n: x.jadwalDiterapkan };
  return { ok: true, n: await terapkanCutiKeJadwal(id, x, 'atasan') };
});
// Atasan seorang karyawan: SPV, Manajer, Captain / Koordinator yang timnya mencakup dia. GM hanya bila tidak ada atasan lain.
async function atasanDari(uidKaryawan) {
  const [kw, hr] = await Promise.all([db.doc('karyawan/' + uidKaryawan).get(), db.doc('karyawanHR/' + uidKaryawan).get()]);
  if (!kw.exists) return [];
  const x = kw.data(), h = hr.exists ? hr.data() : {};
  const o = { uid: uidKaryawan, outlet: x.outlet || '', divisi: h.divisi || x.divisi || '', subDivisi: h.subDivisi || x.subDivisi || '', strukturalLevel: h.strukturalLevel || x.strukturalLevel || 'staff' };
  const LV = ['spv', 'manajer', 'kepalaOutlet', 'gm'];
  const [a, b] = await Promise.all([db.collection('karyawan').where('strukturalLevel', 'in', LV).get(), db.collection('karyawanHR').where('strukturalLevel', 'in', LV).get()]);
  const ids = new Set(); a.forEach((d) => ids.add(d.id)); b.forEach((d) => ids.add(d.id)); ids.delete(uidKaryawan);
  const hasil = [], gm = [];
  for (const id of ids) {
    const [k2, h2] = await Promise.all([db.doc('karyawan/' + id).get(), db.doc('karyawanHR/' + id).get()]);
    if (!k2.exists || k2.get('active') === false || k2.get('approvalStatus') !== 'approved') continue;
    const l = lingkupDari(k2.data(), h2.exists ? h2.data() : {});
    if (l.semua) { gm.push(id); continue; }
    if (masukTim(l, o)) hasil.push(id);
  }
  return hasil.length ? hasil : gm;
}
// GM = jabatan tertinggi, tidak punya atasan di /tim → cuti/izin/lembur GM langsung disetujui sistem (owner 14 Des 2026); HRD tetap memvalidasi
async function adalahGM(uid) {
  const [kw, hr] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get()]);
  return (hr.exists && hr.get('strukturalLevel') === 'gm') || (kw.exists && (kw.get('strukturalLevel') === 'gm' || kw.get('peran') === 'gm'));
}
async function setujuiOtomatisGM(kol, ref, x) {
  const now = admin.firestore.FieldValue.serverTimestamp(), oto = { status: 'approved', otomatis: true, approvedBy: 'otomatis', approvedAt: now, diputuskanOlehNama: 'Otomatis', diputuskanOlehPeran: 'Sistem (GM)' };
  await ref.set(kol === 'cuti' ? Object.assign(oto, { catatanHRD: 'Disetujui otomatis (pengajuan GM)' }) : Object.assign(oto, { catatan: 'Disetujui otomatis (pengajuan GM)' }), { merge: true });
  if (kol === 'cuti') { try { await terapkanCutiKeJadwal(ref.id, x, 'Otomatis'); } catch (e) { console.error('cuti GM→jadwal', e); } }
  await denyut(kol, 'jadwal');
}
async function kirimKeAtasan(uidKaryawan, judul, isi) {
  const atasan = await atasanDari(uidKaryawan); if (!atasan.length) return 0;
  const b = db.batch(), now = admin.firestore.FieldValue.serverTimestamp();
  atasan.forEach((a) => b.set(db.collection('karyawanNotif').doc(), { karyawanUid: a, isRead: false, createdAt: now, title: judul, body: isi, link: 'timku' }));
  await b.commit(); return atasan.length;
}
// dipanggil /tim sesudah karyawan mengirim cuti
exports.beritahuAtasan = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, kol = d.jenis === 'lembur' ? 'lembur' : 'cuti';
  const ref = db.doc(kol + '/' + String(d.id || '')), s = await ref.get();
  if (!s.exists || s.get('karyawanUid') !== uid) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
  if (s.get('atasanDiberitahu')) return { ok: true, n: 0 };
  if (s.get('status') === 'pending' && await adalahGM(uid)) { await setujuiOtomatisGM(kol, ref, s.data()); await ref.set({ atasanDiberitahu: 0 }, { merge: true }); return { ok: true, n: 0, otomatis: true }; }
  const nama = ((await db.doc('karyawan/' + uid).get()).get('namaLengkap')) || 'Karyawan', x = s.data();
  const n = await kirimKeAtasan(uid, 'Pengajuan cuti baru', nama + ' mengajukan ' + (x.jenisCuti || 'cuti') + ' (' + (x.tanggalMulai || '') + (x.tanggalSelesai && x.tanggalSelesai !== x.tanggalMulai ? ' s/d ' + x.tanggalSelesai : '') + '). Buka tab Tim saya untuk menyetujui atau menolak.');
  await ref.set({ atasanDiberitahu: n }, { merge: true });
  await denyut(kol);
  return { ok: true, n };
});

// ---------------------------------------------------------------- jadwal tim (SPV / manajer di /tim)
// Jadwal awalnya dari sheet (Apps Script). Atasan bisa mengubahnya di web → dokumen ditandai source:'web' beserta
// sheetHashSaatEdit (cap jadwal sheet saat diedit). Sinkron sheet tidak menimpa editan web selama jadwal di sheet
// untuk sel itu belum berubah; kalau sel di sheet diubah sesudahnya, versi sheet yang dipakai (yang terakhir menang).
const KOLOM_JADWAL = ['karyawanUid', 'tanggal', 'jamMulai', 'jamSelesai', 'keterangan', 'libur', 'tugas', 'sumber', 'divisi', 'subDivisi', 'outlet', 'source'];
function hashSheet(s) { return require('crypto').createHash('md5').update(s, 'utf8').digest('base64').replace(/\+/g, '-').replace(/\//g, '_').slice(0, 22); }
function capJadwal(x) { return hashSheet(JSON.stringify(KOLOM_JADWAL.map((c) => (x[c] == null ? (c === 'libur' ? false : '') : x[c])))); }
const YMD = /^\d{4}-\d{2}-\d{2}$/, JAM = /^([01]\d|2[0-3]):[0-5]\d$/;
// Hemat read (owner 5 Des 2026): jadwal satu tim diambil per dokumen (id = uid_tanggal), bukan seluruh karyawan di rentang itu.
// Tim besar (mis. GM, ratusan orang) tetap pakai query rentang karena lebih murah.
async function jadwalRentang(uids, dari, sampai) {
  uids = [...new Set((uids || []).filter(Boolean))];
  if (!uids.length) return [];
  const hari = [];
  for (let t = new Date(dari + 'T00:00:00Z'), akhir = new Date(sampai + 'T00:00:00Z'); t <= akhir && hari.length < 400; t = new Date(t.getTime() + 864e5)) hari.push(t.toISOString().slice(0, 10));
  if (uids.length > 200) {
    const s = await db.collection('jadwal').where('tanggal', '>=', dari).where('tanggal', '<=', sampai).get();
    return s.docs;
  }
  const refs = [];
  uids.forEach((u) => hari.forEach((t) => refs.push(db.doc('jadwal/' + u + '_' + t))));
  const out = [];
  for (let i = 0; i < refs.length; i += 500) {
    const docs = await db.getAll(...refs.slice(i, i + 500));
    docs.forEach((x) => { if (x.exists) out.push(x); });
  }
  return out;
}
exports.jadwalTim = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {};
  if (!YMD.test(d.dari || '') || !YMD.test(d.sampai || '') || d.sampai < d.dari) throw new HttpsError('invalid-argument', 'Rentang tanggal tidak valid.');
  if ((new Date(d.sampai) - new Date(d.dari)) / 864e5 > 120) throw new HttpsError('invalid-argument', 'Rentang maksimal 4 bulan.');
  const { lingkup, anggota } = await timDari(uid);
  if (lingkup.kosong) return { atasan: false };
  const ids = new Set(anggota.map((a) => a.uid));
  const snap = await jadwalRentang([...ids], d.dari, d.sampai);
  const jadwal = [];
  snap.forEach((x) => { const v = x.data(); if (!ids.has(v.karyawanUid)) return;
    jadwal.push({ uid: v.karyawanUid, tanggal: v.tanggal, jamMulai: v.jamMulai || '', jamSelesai: v.jamSelesai || '', libur: v.libur === true, keterangan: v.keterangan || '', tugas: v.tugas || '', web: v.source === 'web', webOleh: v.webOlehNama || '', cuti: v.cuti ? v.cuti.label : '' }); });
  // absen tim di rentang yang sama (untuk tanda di jadwal & monitoring); hanya bila diminta
  let absen = [];
  if (d.absen) {
    const mulai = new Date(d.dari + 'T00:00:00+07:00'), akhir = new Date(new Date(d.sampai + 'T00:00:00+07:00').getTime() + 30 * 3600e3);
    const as = await absenRentang([...ids], mulai, akhir);
    as.forEach((x) => { const v = x.data(); if (!ids.has(v.karyawanUid) || !v.createdAt) return; const t = v.createdAt.toDate();
      absen.push({ uid: v.karyawanUid, tgl: tanggalJkt(t), jam: jamJkt(t), ts: t.getTime(), type: v.type, mode: v.mode || 'normal', outlet: v.outlet || '', backup: v.mode === 'backup' ? (v.backupStatus || '') : '', wajah: v.wajah ? v.wajah.status : '',
        ...(v.mode === 'wfa' ? { wfa: v.wfaStatus || 'disetujui', lokasi: v.lokasiRingkas ? { teks: v.lokasiRingkas.teks || '', dekat: v.lokasiRingkas.dekat || '', jarak: v.lokasiRingkas.jarakM == null ? null : v.lokasiRingkas.jarakM, akurasi: v.lokasiRingkas.akurasi == null ? null : v.lokasiRingkas.akurasi } : null, photoPath: v.fotoDihapus ? '' : (v.photoPath || '') } : {}) }); });
  }
  return { atasan: true, lingkup, anggota, jadwal, absen };
});
// ---------------------------------------------------------------- performa tim (SPV / Manajer / Captain / GM di /tim)
// Satu bulan: kehadiran dihitung dari jadwal + absen masuk (aturan sama dengan tanda di grid Jadwal tim),
// ditambah SP aktif, denda bulan itu, KPI terakhir, cuti/izin/sakit & lembur yang disetujui.
function menitDari(j) { const m = /^(\d{1,2}):(\d{2})/.exec(String(j || '')); return m ? (+m[1]) * 60 + (+m[2]) : null; }
// ---- hari dikecualikan (log harian HRD): telat / alpha di tanggal & cakupan ini tidak dihitung. Data absen tidak dihapus.
async function ambilPengecualian(dari, sampai) {
  const s = await db.collection('hariDikecualikan').where('tanggal', '>=', dari).where('tanggal', '<=', sampai).get();
  return s.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((x) => !x.dibatalkan);
}
function cocokPengecualian(p, a) {
  if (p.jenis === 'semua') return true;
  if (p.jenis === 'orang') return p.uid === a.uid;
  if (p.jenis === 'outlet') return !!a.outlet && p.nilai === a.outlet;
  if (p.jenis === 'divisi') return !!a.divisi && p.nilai === a.divisi;
  return false;
}
// Disiplin per orang dalam rentang tanggal: hadir, telat, alpha (tidak hadir), cuti, lembur, SP, denda, KPI.
// Aturan sama dengan tanda di grid jadwal; hari sebelum seseorang mulai absen di web & hari yang dikecualikan HRD tidak dinilai.
// Absen beberapa orang dalam rentang waktu. Tim kecil (≤60 orang): ambil absen mereka saja (indeks karyawanUid+createdAt),
// bukan memindai absen seluruh karyawan lalu disaring — hemat read Firestore. Tim besar: satu query rentang biasa.
async function absenRentang(uids, mulai, akhir) {
  if (!uids.length) return snapPalsu([]);
  if (uids.length > 300) return db.collection('attendance').where('createdAt', '>=', mulai).where('createdAt', '<', akhir).get();   // tim ≤300: per 30 orang (dulu >60 langsung pindai absen seluruh perusahaan)
  const q = []; for (let i = 0; i < uids.length; i += 30) q.push(db.collection('attendance').where('karyawanUid', 'in', uids.slice(i, i + 30)).where('createdAt', '>=', mulai).where('createdAt', '<', akhir).get());
  try { const ss = await Promise.all(q); return snapPalsu([].concat(...ss.map((x) => x.docs.map((d) => ({ id: d.id, d: d.data() }))))); }
  catch (e) { console.warn('absenRentang cadangan', e.message); return db.collection('attendance').where('createdAt', '>=', mulai).where('createdAt', '<', akhir).get(); }
}
async function hitungDisiplin(anggota, dari, sampai) {
  const hariIni = tanggalJkt(new Date()), nowMin = menitDari(jamJkt(new Date()));
  const ids = new Set(anggota.map((a) => a.uid)), info = {}; anggota.forEach((a) => { info[a.uid] = a; });
  const mulai = new Date(dari + 'T00:00:00+07:00'), akhir = new Date(new Date(sampai + 'T00:00:00+07:00').getTime() + 30 * 3600e3);
  const [js, as, cs, ls, kec, izs] = await Promise.all([
    jadwalRentang([...ids], dari, sampai),
    absenRentang([...ids], mulai, akhir),
    // cuti yang mungkin menyentuh rentang (mulai ≤120 hari sebelum 'dari'); dulu: semua cuti disetujui sepanjang masa
    db.collection('cuti').where('tanggalMulai', '>=', tanggalJkt(new Date(mulai.getTime() - 120 * 864e5))).where('tanggalMulai', '<=', sampai).get().then((sn) => snapPalsu(sn.docs.filter((x) => x.get('status') === 'approved').map((x) => ({ id: x.id, d: x.data() })))),
    db.collection('lembur').where('tanggal', '>=', dari).where('tanggal', '<=', sampai).get(),
    ambilPengecualian(dari, sampai),
    db.collection('izin').where('tanggalMulai', '>=', dari).where('tanggalMulai', '<=', sampai).get(),
  ]);
  const izinDatang = {}; izs.forEach((x) => { const v = x.data(); if (v.status === 'approved' && v.kategori === 'datang' && ids.has(v.karyawanUid)) izinDatang[v.karyawanUid + '_' + v.tanggalMulai] = v.jam || '23:59'; });
  const izinPulang = {}; izs.forEach((x) => { const v = x.data(); if (v.status === 'approved' && v.kategori === 'pulang' && ids.has(v.karyawanUid)) izinPulang[v.karyawanUid + '_' + v.tanggalMulai] = v.jam || '00:00'; });
  const hrRefs = anggota.map((a) => db.doc('karyawanHR/' + a.uid)), hrDocs = hrRefs.length ? await db.getAll(...hrRefs) : [];
  const hrMap = {}; hrDocs.forEach((x) => { if (x.exists) hrMap[x.id] = x.data(); });
  const masuk = {}, mulaiPakai = {};
  as.forEach((x) => { const v = x.data(); if (!ids.has(v.karyawanUid) || !v.createdAt) return; const t = tanggalJkt(v.createdAt.toDate()); if (!mulaiPakai[v.karyawanUid] || t < mulaiPakai[v.karyawanUid]) mulaiPakai[v.karyawanUid] = t; });
  // sudah pakai absen web sebelum rentang ini? cukup 1 dokumen terakhir per orang (dulu: memindai absen semua karyawan 62 hari ke belakang)
  const cekLalu = [...ids].filter((u) => !mulaiPakai[u] || mulaiPakai[u] >= dari);
  for (let i = 0; i < cekLalu.length; i += 40) await Promise.all(cekLalu.slice(i, i + 40).map(async (u) => { try {
    const q = await db.collection('attendance').where('karyawanUid', '==', u).where('createdAt', '<', mulai).orderBy('createdAt', 'desc').limit(1).get();
    if (!q.empty && q.docs[0].get('createdAt')) mulaiPakai[u] = tanggalJkt(q.docs[0].get('createdAt').toDate()); } catch (e) {} }));
  as.docs.map((x) => x.data()).filter((v) => ids.has(v.karyawanUid) && v.createdAt && v.createdAt.toDate() >= mulai && v.type === 'masuk' && !(v.mode === 'backup' && v.backupStatus === 'ditolak') && !(v.mode === 'wfa' && v.wfaStatus === 'ditolak'))
    .sort((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis())
    .forEach((v) => { const t = v.createdAt.toDate(), k = v.karyawanUid + '_' + tanggalJkt(t); if (!masuk[k]) masuk[k] = { jam: jamJkt(t), backup: v.mode === 'backup' ? (v.backupStatus || 'menunggu') : '' }; });
  // absen pulang pertama per hari (owner 1 Des 2026: pulang sebelum jadwal selesai ikut tercatat)
  const keluar = {};
  as.docs.map((x) => x.data()).filter((v) => ids.has(v.karyawanUid) && v.createdAt && v.createdAt.toDate() >= mulai && v.type === 'keluar' && !(v.mode === 'wfa' && v.wfaStatus === 'ditolak'))
    .sort((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis())
    .forEach((v) => { const t = v.createdAt.toDate(), k = v.karyawanUid + '_' + tanggalJkt(t); if (!keluar[k]) keluar[k] = jamJkt(t); });
  const per = {};
  anggota.forEach((a) => { per[a.uid] = { uid: a.uid, terjadwal: 0, hadir: 0, telat: 0, telatMenit: 0, tidak: 0, libur: 0, cutiHari: 0, tanpaJadwal: 0, lemburMenit: 0, lemburN: 0,
    telatList: [], tidakList: [], cutiList: [], kecList: [], hadirList: [], hadirDetail: [], liburDibayar: 0, pulangAwal: 0, pulangAwalMenit: 0, pulangAwalList: [], izinPulang: 0, sp: [], spSemua: [], denda: [], dendaTotal: 0, kpi: null, kpiRiwayat: [], mulaiAbsen: mulaiPakai[a.uid] || '', belumDihitung: 0, dikecualikan: 0 }; });
  const adaJadwal = new Set(), harian = {};
  const hr1 = (t) => (harian[t] = harian[t] || { tgl: t, hadir: 0, telat: 0, alpha: 0, cuti: 0, libur: 0, kec: 0, belumWeb: 0 });
  js.forEach((x) => { const v = x.data(), o = per[v.karyawanUid]; if (!o) return; const tgl = v.tanggal; adaJadwal.add(v.karyawanUid + '_' + tgl);
    if (v.libur === true) { if (v.cuti && v.cuti.label) { o.cutiHari++; o.cutiList.push({ tgl, label: v.cuti.label }); if (tgl <= hariIni) hr1(tgl).cuti++; } else { o.libur++; if (tgl <= hariIni) hr1(tgl).libur++;
        const dw = new Date(tgl + 'T12:00:00Z').getUTCDay(); if (v.kalender && v.kalender.dibayar && dw >= 1 && dw <= 5 && tgl <= hariIni) o.liburDibayar++; } return; }
    if (tgl > hariIni) return;
    const kc = kec.find((p) => p.tanggal === tgl && cocokPengecualian(p, info[v.karyawanUid]));
    if (kc) { o.dikecualikan++; o.kecList.push({ tgl, alasan: kc.alasan || '', mulai: v.jamMulai || '', selesai: v.jamSelesai || '' }); hr1(tgl).kec++; return; }   // dikecualikan HRD → tidak dinilai
    if (!o.mulaiAbsen || tgl < o.mulaiAbsen) { o.belumDihitung++; hr1(tgl).belumWeb++; return; }   // belum memakai absen web → belum dinilai
    const mm = menitDari(v.jamMulai), a = masuk[v.karyawanUid + '_' + tgl];
    if (a) { o.terjadwal++; o.hadir++; o.hadirList.push(tgl); let tlt = false;
      if (mm != null && a.backup !== 'menunggu') { let tl = menitDari(a.jam) - mm; if (tl < -720) tl += 1440; if (tl > 0 && izinDatang[v.karyawanUid + '_' + tgl] && menitDari(a.jam) <= (menitDari(izinDatang[v.karyawanUid + '_' + tgl]) || 0) + 5) { o.izinDatang = (o.izinDatang || 0) + 1; tl = 0; }
        if (tl > 0) { tlt = true; o.telat++; o.telatMenit += tl; o.telatList.push({ tgl, jam: a.jam, mulai: v.jamMulai, m: tl }); } }
      // pulang sebelum jadwal selesai (shift lewat tengah malam dilewati); izin pulang lebih awal yang disetujui tidak dihitung
      const ms = menitDari(v.jamSelesai), kl = keluar[v.karyawanUid + '_' + tgl];
      if (kl && mm != null && ms != null && ms > mm) { const awal = ms - menitDari(kl);
        if (awal > 0) { if (izinPulang[v.karyawanUid + '_' + tgl] != null) o.izinPulang++; else { o.pulangAwal++; o.pulangAwalMenit += awal; o.pulangAwalList.push({ tgl, jam: kl, selesai: v.jamSelesai, m: awal }); } } }
      o.hadirDetail.push({ tgl, mulai: v.jamMulai || '', selesai: v.jamSelesai || '', masuk: a.jam, keluar: kl || '', izinPulang: izinPulang[v.karyawanUid + '_' + tgl] != null, telat: tlt ? o.telatList[o.telatList.length - 1].m : 0 });
      if (tlt) hr1(tgl).telat++; else hr1(tgl).hadir++;
      return; }
    if (tgl < hariIni || (mm != null && nowMin > mm + 15)) { o.terjadwal++; o.tidak++; o.tidakList.push({ tgl, mulai: v.jamMulai || '' }); hr1(tgl).alpha++; } });
  Object.keys(masuk).forEach((k) => { if (!adaJadwal.has(k)) { const u = k.slice(0, k.lastIndexOf('_')); if (per[u]) per[u].tanpaJadwal++; } });
  cs.forEach((x) => { const v = x.data(), o = per[v.karyawanUid]; if (!o) return; const a = String(v.tanggalMulai || ''), b = String(v.tanggalSelesai || a);
    if (!a || b < dari || a > sampai) return; if (o.cutiList.length) return;
    for (let t = new Date((a < dari ? dari : a) + 'T12:00:00Z'); t <= new Date((b > sampai ? sampai : b) + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1)) { o.cutiHari++; o.cutiList.push({ tgl: t.toISOString().slice(0, 10), label: labelCuti(v.jenisCuti) }); } });
  ls.forEach((x) => { const v = x.data(), o = per[v.karyawanUid]; if (!o || v.status !== 'approved') return; o.lemburN++; if (v.tabung) o.lemburTabungMenit = (o.lemburTabungMenit || 0) + (Number(v.durasiLemburMenit) || 0); else o.lemburMenit += Number(v.durasiLemburMenit) || 0; });   // lembur ditabung (tukar jam) tidak dibayar
  const bulanAkhir = sampai.slice(0, 7);
  anggota.forEach((a) => { const h = hrMap[a.uid] || {}, o = per[a.uid];
    o.spSemua = (h.sp || []).map((x) => ({ jenis: jenisSurat(x), ke: Number(x.ke) || 0, nomor: x.nomor || '', tanggal: x.tanggal || '', sampai: x.berlakuSampai || '', alasan: String(x.alasan || '').slice(0, 160) }));
    const spBerlaku = o.spSemua.filter((x) => !x.sampai || x.sampai >= hariIni);
    o.sp = spBerlaku.filter((x) => x.jenis === 'sp').sort((p, q) => q.ke - p.ke);   // hanya SP yang ikut Gate System & kartu "SP aktif"
    o.st = spBerlaku.filter((x) => x.jenis === 'st');
    o.denda = (h.denda || []).filter((x) => String(x.tanggal || '') >= dari && String(x.tanggal || '') <= sampai).map((x) => ({ tanggal: x.tanggal || '', nominal: Number(x.nominal) || 0, alasan: String(x.alasan || '').slice(0, 160) }));
    o.dendaTotal = o.denda.reduce((s2, x) => s2 + x.nominal, 0);
    const kp = (h.kpi || []).filter((x) => x.periode && x.periode <= bulanAkhir).sort((p, q) => String(q.periode).localeCompare(String(p.periode)));
    o.kpi = kp[0] ? { periode: kp[0].periode, skor: Number(kp[0].skor) || 0 } : null;
    o.kpiRiwayat = kp.slice(0, 6).map((x) => ({ periode: x.periode, skor: Number(x.skor) || 0 }));
    o.hr = h;
    ['telatList', 'tidakList', 'cutiList', 'kecList', 'pulangAwalList'].forEach((k) => o[k].sort((p, q) => p.tgl.localeCompare(q.tgl))); });
  return { per, hariIni, pengecualian: kec, harian: Object.keys(harian).sort().map((t) => harian[t]) };
}
// ---------------------------------------------------------------- Surat HR: SP 1–3, Surat Teguran (ST), Surat Perjanjian (feedback HRD #14–18, 11 Des 2026)
// Tetap disimpan di karyawanHR/{uid}.sp (array) supaya Performa tim, Gate System grading, dan /tim lama tetap jalan.
// jenis: 'sp' (ke 1–3) | 'st' | 'perjanjian'. Nomor surat otomatis per tahun & jenis (settings/suratNomor).
// Surat SP/ST dibuat otomatis jadi dokumen siap cetak (surat-hr.js); Surat Perjanjian = berkas bertanda tangan yang diunggah HRD.
const JENIS_SURAT = { sp: 'Surat Peringatan', st: 'Surat Teguran', perjanjian: 'Surat Perjanjian' };
const ROMAWI = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const jenisSurat = (x) => (x && JENIS_SURAT[x.jenis] ? x.jenis : 'sp');
async function aturanSurat() { const s = await db.doc('settings/suratHR').get(), v = s.exists ? s.data() : {};
  return { kode: v.kode || 'HRD-OOC', kota: v.kota || 'Sleman', penandatangan: v.penandatangan || '', jabatan: v.jabatan || 'Human Resources Development', masaSp: Number(v.masaSp) || 6, masaSt: Number(v.masaSt) || 3 }; }
async function nomorSuratBaru(jenis, ke, tanggal) {
  const th = String(tanggal).slice(0, 4), bl = Number(String(tanggal).slice(5, 7)) || 1, A = await aturanSurat(), ref = db.doc('settings/suratNomor');
  const n = await db.runTransaction(async (tx) => { const s = await tx.get(ref), v = s.exists ? s.data() : {}, k = th + '_' + jenis, nx = (Number(v[k]) || 0) + 1; tx.set(ref, { [k]: nx }, { merge: true }); return nx; });
  const kode = jenis === 'sp' ? 'SP-' + ke : jenis === 'st' ? 'ST' : 'SPJ';
  return String(n).padStart(3, '0') + '/' + kode + '/' + A.kode + '/' + ROMAWI[bl - 1] + '/' + th;
}
const TGL = /^\d{4}-\d{2}-\d{2}$/;
exports.suratSimpan = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, uid = String(d.uid || '');
  if (!/^[\w-]{3,80}$/.test(uid)) throw new HttpsError('invalid-argument', 'Karyawan tidak valid.');
  const jenis = JENIS_SURAT[d.jenis] ? d.jenis : 'sp', ke = jenis === 'sp' ? Math.max(1, Math.min(3, Number(d.ke) || 1)) : 0;
  const tanggal = TGL.test(d.tanggal || '') ? d.tanggal : tanggalJkt(new Date()), berlakuSampai = TGL.test(d.berlakuSampai || '') ? d.berlakuSampai : '';
  const alasan = String(d.alasan || '').trim().slice(0, 600); if (!alasan) throw new HttpsError('invalid-argument', 'Isi alasan / pelanggaran.');
  const [kw, A, olehNama] = await Promise.all([db.doc('karyawan/' + uid).get(), aturanSurat(), namaPengguna(oleh)]);
  if (!kw.exists) throw new HttpsError('not-found', 'Karyawan tidak ditemukan.');
  const nomor = String(d.nomor || '').trim().slice(0, 80) || await nomorSuratBaru(jenis, ke, tanggal);
  const it = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), jenis, ke, nomor, tanggal, berlakuSampai, alasan,
    rincian: String(d.rincian || '').trim().slice(0, 1500), aturan: String(d.aturan || '').trim().slice(0, 300), dariSaran: d.dariSaran === true,
    ttd: { nama: A.penandatangan || olehNama, jabatan: A.jabatan, kota: A.kota }, dibuatOleh: oleh, dibuatOlehNama: olehNama, dibuatPada: new Date().toISOString() };
  const ref = db.doc('karyawanHR/' + uid);
  const list = await db.runTransaction(async (tx) => { const s = await tx.get(ref), cur = (s.exists && s.get('sp')) || []; const l = cur.concat([it]); tx.set(ref, { sp: l, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); return l; });
  // notifikasi: karyawan (selalu, termasuk akun imp_…) + atasannya
  const nama = kw.get('namaLengkap') || 'Karyawan', label = jenis === 'sp' ? 'SP ' + ke : JENIS_SURAT[jenis];
  const sampaiTx = berlakuSampai ? ', berlaku sampai ' + tglPanjang(berlakuSampai) : '';
  await db.collection('karyawanNotif').add({ karyawanUid: uid, isRead: false, createdAt: admin.firestore.FieldValue.serverTimestamp(), link: 'performa',
    title: 'Kamu menerima ' + label, body: label + ' (' + nomor + ')' + sampaiTx + '. Alasan: ' + alasan.slice(0, 160) + '. Surat bisa dibuka di Tim › Performa.' });
  let nAtasan = 0; if (jenis !== 'perjanjian' || d.beritahuAtasan) { try { nAtasan = await kirimKeAtasanLink(uid, label + ' untuk ' + nama, nama + ' menerima ' + label + sampaiTx + '. Alasan: ' + alasan.slice(0, 140) + '.', 'performatim'); } catch (e) { console.error('notif atasan surat', e.message); } }
  await denyut('surat');
  return { ok: true, list, item: it, nAtasan };
});
function tglPanjang(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? (+m[3]) + ' ' + ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'][+m[2] - 1] + ' ' + m[1] : ''; }
async function kirimKeAtasanLink(uidKaryawan, judul, isi, link) {
  const atasan = await atasanDari(uidKaryawan); if (!atasan.length) return 0;
  const b = db.batch(), now = admin.firestore.FieldValue.serverTimestamp();
  atasan.forEach((a) => b.set(db.collection('karyawanNotif').doc(), { karyawanUid: a, isRead: false, createdAt: now, title: judul, body: isi, link }));
  await b.commit(); return atasan.length;
}
exports.suratUbah = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const d = req.data || {}, uid = String(d.uid || ''), id = String(d.id || '');
  if (!/^[\w-]{3,80}$/.test(uid) || !/^[\w-]{3,40}$/.test(id)) throw new HttpsError('invalid-argument', 'Data tidak valid.');
  const ref = db.doc('karyawanHR/' + uid), s = await ref.get(), cur = (s.exists && s.get('sp')) || [], it = cur.find((x) => x.id === id);
  if (!it) throw new HttpsError('not-found', 'Surat tidak ditemukan.');
  if (d.hapus) { if (it.berkas && it.berkas.path) await hapusBerkas(it.berkas.path); const l = cur.filter((x) => x.id !== id); await ref.set({ sp: l }, { merge: true }); await denyut('surat'); return { ok: true, list: l }; }
  if (d.berkas) { // unggah berkas bertanda tangan (base64), maks 6 MB
    const b = d.berkas, tipe = String(b.tipe || ''), nama = String(b.nama || 'surat').replace(/[^\w.\- ]/g, '').slice(0, 80) || 'surat';
    if (!/^(application\/pdf|image\/(jpeg|png))$/.test(tipe)) throw new HttpsError('invalid-argument', 'Berkas harus PDF, JPG, atau PNG.');
    const buf = Buffer.from(String(b.data || ''), 'base64'); if (!buf.length || buf.length > 6 * 1024 * 1024) throw new HttpsError('invalid-argument', 'Ukuran berkas maksimal 6 MB.');
    const ext = tipe === 'application/pdf' ? 'pdf' : tipe === 'image/png' ? 'png' : 'jpg', path = 'suratKaryawan/' + uid + '/' + id + '.' + ext;
    if (it.berkas && it.berkas.path && it.berkas.path !== path) await hapusBerkas(it.berkas.path);
    await bucket().file(path).save(buf, { contentType: tipe, resumable: false, metadata: { cacheControl: 'private, max-age=0' } });
    it.berkas = { path, nama, tipe, ukuran: buf.length, pada: new Date().toISOString() };
  }
  if (d.hapusBerkas && it.berkas) { await hapusBerkas(it.berkas.path); delete it.berkas; }
  ['alasan', 'rincian', 'aturan'].forEach((k) => { if (typeof d[k] === 'string') it[k] = d[k].trim().slice(0, k === 'rincian' ? 1500 : 600); });
  if (TGL.test(d.berlakuSampai || '')) it.berlakuSampai = d.berlakuSampai; if (d.berlakuSampai === '') it.berlakuSampai = '';
  await ref.set({ sp: cur }, { merge: true }); await denyut('surat'); return { ok: true, list: cur };
});
// unduh berkas surat: pemilik surat atau HRD
exports.suratBerkas = onCall({ memory: '512MiB' }, async (req) => {
  const uidSaya = butuhLogin(req), d = req.data || {}, uid = String(d.uid || uidSaya), id = String(d.id || '');
  if (uid !== uidSaya) await pastikanIzin(req, 'lihatKaryawan');
  const s = await db.doc('karyawanHR/' + uid).get(), it = ((s.exists && s.get('sp')) || []).find((x) => x.id === id);
  if (!it || !it.berkas || !it.berkas.path) throw new HttpsError('not-found', 'Berkas belum diunggah HRD.');
  const [buf] = await bucket().file(it.berkas.path).download(); return { nama: it.berkas.nama, tipe: it.berkas.tipe, data: buf.toString('base64') };
});
// monitoring SP / ST / perjanjian seluruh karyawan
exports.suratMonitoring = onCall({ timeoutSeconds: 60 }, async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const hariIni = tanggalJkt(new Date());
  const [akun, sh, A] = await Promise.all([akunAktifPA(true), db.collection('karyawanHR').get(), aturanSurat()]), byU = {}; akun.forEach((a) => { byU[a.uid] = a; });
  const items = [];
  sh.forEach((x) => { const a = byU[x.id]; if (!a) return; (x.get('sp') || []).forEach((s) => { const j = jenisSurat(s), aktif = !s.berlakuSampai || s.berlakuSampai >= hariIni;
    items.push({ uid: x.id, nama: a.nama, divisi: a.divisi, subDivisi: a.subDivisi, outlet: a.outlet, posisi: a.posisi, nip: a.nip, aktifKaryawan: a.aktif, nonaktif: !a.aktif,
      id: s.id, jenis: j, ke: Number(s.ke) || 0, nomor: s.nomor || '', tanggal: s.tanggal || '', berlakuSampai: s.berlakuSampai || '', alasan: s.alasan || '', rincian: s.rincian || '', aturan: s.aturan || '',
      ttd: s.ttd || null, berkas: s.berkas ? { nama: s.berkas.nama, tipe: s.berkas.tipe, ukuran: s.berkas.ukuran } : null, dibuatOlehNama: s.dibuatOlehNama || '', dariSaran: !!s.dariSaran, impor: s.impor ? s.impor.sumber || 'sheet' : '', ditandatangani: s.ditandatangani,
      aktif, sisaHari: s.berlakuSampai ? Math.round((Date.parse(s.berlakuSampai) - Date.parse(hariIni)) / 864e5) : null }); }); });
  return { hariIni, aturan: A, items: items.sort((p, q) => String(q.tanggal).localeCompare(String(p.tanggal))),
    akun: akun.filter((a) => a.aktif).map((a) => ({ uid: a.uid, nama: a.nama, divisi: a.divisi, subDivisi: a.subDivisi, outlet: a.outlet, posisi: a.posisi, nip: a.nip })) };
});
// impor riwayat dari sheet monitoring HRD (dibaca di browser HRD) — TANPA notifikasi, tanpa nomor surat
// tahap 1 {pratinjau:true, rows}: cocokkan nama → akun (persis → mirip → arsip nonaktif); tahap 2 {rows} berisi uid/arsip → simpan
exports.suratImpor = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, T = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const rows = (Array.isArray(d.rows) ? d.rows : []).slice(0, 800).map((r) => ({ nama: T(r.nama, 120), outlet: T(r.outlet, 60), divisi: T(r.divisi, 60), tim: T(r.tim, 60),
    jenis: JENIS_SURAT[r.jenis] ? r.jenis : 'sp', ke: r.jenis === 'sp' ? Math.max(1, Math.min(3, Number(r.ke) || 1)) : 0, tanggal: TGL.test(r.tanggal || '') ? r.tanggal : '', berlakuSampai: TGL.test(r.berlakuSampai || '') ? r.berlakuSampai : '',
    alasan: T(r.alasan, 600), ttd: r.ttd === true ? true : r.ttd === false ? false : undefined, sumber: T(r.sumber, 80), baris: Number(r.baris) || 0, uid: T(r.uid, 80), arsip: Array.isArray(r.arsip) ? r.arsip.map((x) => T(x, 80)).slice(0, 4) : undefined }))
    .filter((r) => r.nama && r.tanggal);
  if (d.pratinjau) { const [akun, semua] = await Promise.all([akunAktifPA(), akunAktifPA(true)]); cocokkanNamaPA(rows, akun); cocokkanMiripPA(rows, akun, semua); return { rows }; }
  const olehNama = await namaPengguna(oleh), per = {};
  rows.forEach((r) => { (r.uid ? [r.uid] : (r.arsip || [])).filter((u) => /^[\w-]{3,80}$/.test(u)).forEach((u) => { (per[u] = per[u] || []).push(r); }); });
  let n = 0, dobel = 0; const uids = Object.keys(per);
  for (let i = 0; i < uids.length; i += 20) await Promise.all(uids.slice(i, i + 20).map(async (u) => { const ref = db.doc('karyawanHR/' + u);
    await db.runTransaction(async (tx) => { const s = await tx.get(ref), cur = (s.exists && s.get('sp')) || [], ada = new Set(cur.map((x) => jenisSurat(x) + (Number(x.ke) || 0) + '|' + x.tanggal)), baru = [];
      per[u].forEach((r) => { const k = r.jenis + r.ke + '|' + r.tanggal; if (ada.has(k)) { dobel++; return; } ada.add(k);
        const it = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), jenis: r.jenis, ke: r.ke, nomor: '', tanggal: r.tanggal, berlakuSampai: r.berlakuSampai,
          alasan: r.alasan || (r.jenis === 'st' ? 'Surat teguran' : r.jenis === 'sp' ? 'Surat peringatan' : 'Surat perjanjian') + ' (perihal tidak tercatat di sheet monitoring)',
          impor: { sumber: r.sumber, baris: r.baris, namaSheet: r.nama, pada: new Date().toISOString() }, dibuatOleh: oleh, dibuatOlehNama: olehNama, dibuatPada: new Date().toISOString() };
        if (r.jenis === 'perjanjian' && r.ttd !== undefined) it.ditandatangani = r.ttd; baru.push(it); n++; });
      if (baru.length) tx.set(ref, { sp: cur.concat(baru).sort((p, q) => String(p.tanggal).localeCompare(String(q.tanggal))), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); }); }));
  await denyut('surat'); return { ok: true, n, dobel, orang: uids.length };
});
exports.suratAturan = onCall(async (req) => {
  const d = req.data || {};
  if (d.simpan) { await pastikanIzin(req, 'ubahKaryawan'); const T = (v, n) => String(v || '').trim().slice(0, n);
    await db.doc('settings/suratHR').set({ kode: T(d.kode, 30) || 'HRD-OOC', kota: T(d.kota, 40) || 'Sleman', penandatangan: T(d.penandatangan, 80), jabatan: T(d.jabatan, 80) || 'Human Resources Development',
      masaSp: Math.max(1, Math.min(24, Number(d.masaSp) || 6)), masaSt: Math.max(1, Math.min(24, Number(d.masaSt) || 3)) }, { merge: true }); }
  else await pastikanIzin(req, 'lihatKaryawan');
  return aturanSurat();
});
// ---------------------------------------------------------------- Pengajuan surat (feedback HRD #32, 11 Des 2026) — menggantikan Google Form "PENGAJUAN SURAT"
// Karyawan mengajukan surat untuk diri sendiri; atasan juga bisa untuk anggota timnya (SP/ST/perjanjian/mutasi/promosi, dst).
// HRD memproses: unggah surat jadi (PDF/JPG/PNG) → pengaju & penerima bisa unduh; SP/ST/perjanjian diterbitkan lewat modul Surat HR.
const KAT_SURAT = {
  paklaring: { nama: 'Surat Pengalaman Kerja (Paklaring)', untuk: 'semua' },
  ketKerja: { nama: 'Surat Keterangan Masih Bekerja', untuk: 'semua' },
  resign: { nama: 'Surat Persetujuan Pengunduran Diri', untuk: 'semua' },
  sp1: { nama: 'Surat Peringatan 1', untuk: 'tim', disiplin: true }, sp2: { nama: 'Surat Peringatan 2', untuk: 'tim', disiplin: true }, sp3: { nama: 'Surat Peringatan 3', untuk: 'tim', disiplin: true },
  st: { nama: 'Surat Teguran', untuk: 'tim', disiplin: true }, perjanjian: { nama: 'Surat Perjanjian', untuk: 'tim', disiplin: true },
  mutasi: { nama: 'SK Mutasi', untuk: 'tim' }, promosi: { nama: 'SK Promosi', untuk: 'tim' },
  lain: { nama: 'Surat lainnya', untuk: 'semua' },
};
const PS_STATUS = ['menunggu', 'diproses', 'selesai', 'tinjau', 'batal'];
async function infoKaryawan(uid) { const [k, h] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get()]); if (!k.exists) return null;
  const x = k.data(), y = h.exists ? h.data() : {}; return { uid, nama: x.namaLengkap || '', divisi: y.divisi || x.divisi || '', subDivisi: y.subDivisi || x.subDivisi || '', outlet: x.outlet || '', posisi: x.posisi || y.posisi || '', nip: x.nomorPegawai || '' }; }
function ringkasPS(id, x, untukPenerima) {
  return { id, kategori: x.kategori, kategoriNama: x.kategoriNama, perihal: x.perihal || '', tanggalTerbit: x.tanggalTerbit || '', output: x.output || 'soft', catatan: x.catatan || '',
    pengajuUid: x.pengajuUid, pengajuNama: x.pengajuNama || '', pengajuJabatan: x.pengajuJabatan || '', untukUid: x.untukUid, untukNama: x.untukNama || '', untukDivisi: x.untukDivisi || '', untukOutlet: x.untukOutlet || '', diriSendiri: x.pengajuUid === x.untukUid,
    status: x.status, catatanHrd: x.catatanHrd || '', ts: x.ts || 0, selesaiTs: x.selesaiTs || 0, berkas: x.berkas ? { nama: x.berkas.nama, tipe: x.berkas.tipe, ukuran: x.berkas.ukuran } : null, suratRef: untukPenerima ? null : (x.suratRef || null),
    riwayat: (x.riwayat || []).map((r) => ({ status: r.status, olehNama: r.olehNama || '', pada: r.pada || 0, catatan: r.catatan || '' })) };
}
exports.psAjukan = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, T = (v, n) => String(v == null ? '' : v).trim().slice(0, n), kat = KAT_SURAT[d.kategori];
  if (!kat) throw new HttpsError('invalid-argument', 'Pilih jenis surat.');
  const untuk = /^[\w-]{3,80}$/.test(d.untukUid || '') ? d.untukUid : uid, perihal = T(d.perihal, 800);
  if (!perihal) throw new HttpsError('invalid-argument', 'Isi perihal / keperluan surat.');
  if (untuk !== uid) { const { anggota } = await timDari(uid); if (!anggota.some((a) => a.uid === untuk)) throw new HttpsError('permission-denied', 'Kamu hanya bisa mengajukan surat untuk anggota timmu.'); }
  else if (kat.untuk === 'tim') throw new HttpsError('invalid-argument', 'Jenis surat ini diajukan oleh atasan untuk anggota tim.');
  const [p, u] = await Promise.all([infoKaryawan(uid), untuk === uid ? null : infoKaryawan(untuk)]), pe = u || p;
  if (!p || !pe) throw new HttpsError('not-found', 'Data karyawan tidak ditemukan.');
  const now = Date.now(), doc = { kategori: d.kategori, kategoriNama: d.kategori === 'lain' && T(d.namaLain, 80) ? T(d.namaLain, 80) : kat.nama, disiplin: !!kat.disiplin, perihal,
    tanggalTerbit: TGL.test(d.tanggalTerbit || '') ? d.tanggalTerbit : '', output: d.output === 'hard' ? 'hard' : 'soft', catatan: T(d.catatan, 400),
    pengajuUid: uid, pengajuNama: p.nama, pengajuJabatan: [p.posisi || p.subDivisi, p.outlet].filter(Boolean).join(' · '), untukUid: pe.uid, untukNama: pe.nama, untukDivisi: pe.divisi, untukOutlet: pe.outlet,
    status: 'menunggu', ts: now, riwayat: [{ status: 'menunggu', oleh: uid, olehNama: p.nama, pada: now }] };
  const ref = await db.collection('pengajuanSurat').add(doc); await denyut('pengajuanSurat'); return { ok: true, id: ref.id };
});
exports.psSaya = onCall(async (req) => {
  const uid = butuhLogin(req), [a, b, t] = await Promise.all([db.collection('pengajuanSurat').where('pengajuUid', '==', uid).get(), db.collection('pengajuanSurat').where('untukUid', '==', uid).get(), timDari(uid)]);
  const L = {}; a.forEach((x) => { L[x.id] = ringkasPS(x.id, x.data(), false); });
  b.forEach((x) => { const v = x.data(); if (L[x.id] || v.disiplin || v.status !== 'selesai') return; L[x.id] = ringkasPS(x.id, v, true); }); // penerima hanya melihat surat non-disiplin yang sudah jadi
  return { list: Object.values(L).sort((p, q) => q.ts - p.ts), kategori: Object.entries(KAT_SURAT).map(([id, k]) => ({ id, nama: k.nama, untuk: k.untuk })),
    anggota: (t.anggota || []).map((x) => ({ uid: x.uid, nama: x.nama, sub: [x.posisi || x.subDivisi, x.outlet].filter(Boolean).join(' · ') })).sort((p, q) => String(p.nama).localeCompare(String(q.nama))) };
});
exports.psBatal = onCall(async (req) => {
  const uid = butuhLogin(req), id = String((req.data || {}).id || ''), ref = db.doc('pengajuanSurat/' + id), s = await ref.get();
  if (!s.exists || s.get('pengajuUid') !== uid) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
  if (s.get('status') !== 'menunggu') throw new HttpsError('failed-precondition', 'Pengajuan sudah diproses HRD, tidak bisa dibatalkan.');
  await ref.update({ status: 'batal', riwayat: admin.firestore.FieldValue.arrayUnion({ status: 'batal', oleh: uid, olehNama: s.get('pengajuNama') || '', pada: Date.now(), catatan: 'Dibatalkan pengaju' }) });
  await denyut('pengajuanSurat'); return { ok: true };
});
exports.psHrdDaftar = onCall(async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const s = await db.collection('pengajuanSurat').orderBy('ts', 'desc').limit(400).get();
  return { list: s.docs.map((x) => ringkasPS(x.id, x.data(), false)), kategori: Object.entries(KAT_SURAT).map(([id, k]) => ({ id, nama: k.nama, disiplin: !!k.disiplin })) };
});
exports.psHrdUbah = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, id = String(d.id || ''), ref = db.doc('pengajuanSurat/' + id), s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
  const x = s.data(), up = {}, olehNama = await namaPengguna(oleh), catatan = String(d.catatan || '').trim().slice(0, 500);
  if (d.berkas) { const b = d.berkas, tipe = String(b.tipe || ''), nama = String(b.nama || 'surat').replace(/[^\w.\- ]/g, '').slice(0, 80) || 'surat';
    if (!/^(application\/pdf|image\/(jpeg|png))$/.test(tipe)) throw new HttpsError('invalid-argument', 'Berkas harus PDF, JPG, atau PNG.');
    const buf = Buffer.from(String(b.data || ''), 'base64'); if (!buf.length || buf.length > 6 * 1024 * 1024) throw new HttpsError('invalid-argument', 'Ukuran berkas maksimal 6 MB.');
    const path = 'pengajuanSurat/' + id + '.' + (tipe === 'application/pdf' ? 'pdf' : tipe === 'image/png' ? 'png' : 'jpg');
    if (x.berkas && x.berkas.path && x.berkas.path !== path) await hapusBerkas(x.berkas.path);
    await bucket().file(path).save(buf, { contentType: tipe, resumable: false, metadata: { cacheControl: 'private, max-age=0' } });
    up.berkas = { path, nama, tipe, ukuran: buf.length, pada: Date.now() }; }
  if (d.suratRef && /^[\w-]{3,80}$/.test(d.suratRef.uid || '') && /^[\w-]{3,40}$/.test(d.suratRef.id || '')) up.suratRef = { uid: d.suratRef.uid, id: d.suratRef.id };
  const st = PS_STATUS.includes(d.status) ? d.status : null;
  if (st && st !== x.status) { up.status = st; if (st === 'selesai') up.selesaiTs = Date.now(); up.riwayat = admin.firestore.FieldValue.arrayUnion({ status: st, oleh, olehNama, pada: Date.now(), catatan }); }
  if (catatan) up.catatanHrd = catatan;
  if (!Object.keys(up).length) return { ok: true };
  await ref.update(up);
  // kabari pengaju (dan penerima untuk surat non-disiplin yang selesai)
  if (up.status && up.status !== 'diproses') { const lbl = { selesai: 'sudah selesai', tinjau: 'perlu ditinjau kembali', batal: 'dibatalkan HRD', menunggu: 'dikembalikan ke antrean' }[up.status];
    const now = admin.firestore.FieldValue.serverTimestamp(), b = db.batch(), siap = up.status === 'selesai' && (up.berkas || x.berkas) ? ' Berkasnya bisa diunduh di menu Surat.' : '';
    b.set(db.collection('karyawanNotif').doc(), { karyawanUid: x.pengajuUid, isRead: false, createdAt: now, link: 'surat', title: 'Pengajuan ' + x.kategoriNama + ' ' + lbl,
      body: (x.pengajuUid !== x.untukUid ? 'Untuk ' + x.untukNama + '. ' : '') + (catatan ? 'Catatan HRD: ' + catatan + '.' : '') + siap });
    if (up.status === 'selesai' && !x.disiplin && x.untukUid !== x.pengajuUid) b.set(db.collection('karyawanNotif').doc(), { karyawanUid: x.untukUid, isRead: false, createdAt: now, link: 'surat', title: x.kategoriNama + ' untukmu sudah jadi', body: (siap || 'Hubungi HRD untuk mengambil surat.').trim() });
    await b.commit(); }
  await denyut('pengajuanSurat'); return { ok: true };
});
exports.psBerkas = onCall({ memory: '512MiB' }, async (req) => {
  const uid = butuhLogin(req), s = await db.doc('pengajuanSurat/' + String((req.data || {}).id || '')).get();
  if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.'); const x = s.data();
  const pemilik = x.pengajuUid === uid || (x.untukUid === uid && !x.disiplin && x.status === 'selesai'); if (!pemilik) await pastikanIzin(req, 'lihatKaryawan');
  if (!x.berkas || !x.berkas.path) throw new HttpsError('not-found', 'Berkas belum diunggah HRD.');
  const [buf] = await bucket().file(x.berkas.path).download(); return { nama: x.berkas.nama, tipe: x.berkas.tipe, data: buf.toString('base64') };
});
// ---------------------------------------------------------------- Aspirasi karyawan (feedback HRD #23)
// Boleh anonim: HRD tidak pernah menerima uid/nama pengirim anonim (hanya disimpan supaya pengirim bisa melihat tanggapan).
const KAT_ASP = { lingkungan: 'Lingkungan & suasana kerja', fasilitas: 'Fasilitas & peralatan', kebijakan: 'Kebijakan, SOP & jadwal', kesejahteraan: 'Gaji & kesejahteraan', rekan: 'Atasan & rekan kerja', ide: 'Ide & usulan perbaikan', lain: 'Lainnya' };
const ASP_STATUS = ['baru', 'dibaca', 'ditindaklanjuti', 'selesai'];
function ringkasAsp(id, x, hrd) { const o = { id, kategori: x.kategori, kategoriNama: KAT_ASP[x.kategori] || 'Lainnya', isi: x.isi || '', anonim: !!x.anonim, status: x.status, ts: x.ts || 0,
  tanggapan: x.tanggapan || '', tanggapanOleh: x.tanggapanOleh || '', tanggapanTs: x.tanggapanTs || 0 };
  if (hrd) { o.nama = x.anonim ? '' : (x.nama || ''); o.divisi = x.anonim ? '' : (x.divisi || ''); o.outlet = x.anonim ? '' : (x.outlet || ''); } return o; }
exports.aspKirim = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, isi = String(d.isi || '').trim().slice(0, 2000);
  if (isi.length < 5) throw new HttpsError('invalid-argument', 'Tulis aspirasimu dulu.');
  const kat = KAT_ASP[d.kategori] ? d.kategori : 'lain', anonim = d.anonim === true, p = anonim ? null : await infoKaryawan(uid);
  const baru = (await db.collection('aspirasi').where('uid', '==', uid).get()).docs.filter((x) => (x.get('ts') || 0) > Date.now() - 6e4); if (baru.length >= 3) throw new HttpsError('resource-exhausted', 'Tunggu sebentar sebelum mengirim lagi.');
  await db.collection('aspirasi').add({ uid, anonim, nama: p ? p.nama : '', divisi: p ? p.divisi : '', outlet: p ? p.outlet : '', kategori: kat, isi, status: 'baru', ts: Date.now() });
  await denyut('aspirasi'); return { ok: true };
});
exports.aspSaya = onCall(async (req) => { const uid = butuhLogin(req), s = await db.collection('aspirasi').where('uid', '==', uid).get();
  return { list: s.docs.map((x) => ringkasAsp(x.id, x.data(), false)).sort((p, q) => q.ts - p.ts), kategori: KAT_ASP }; });
exports.aspHrdDaftar = onCall(async (req) => { await pastikanIzin(req, 'lihatKaryawan'); const s = await db.collection('aspirasi').orderBy('ts', 'desc').limit(500).get();
  return { list: s.docs.map((x) => ringkasAsp(x.id, x.data(), true)), kategori: KAT_ASP }; });
exports.aspHrdUbah = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, ref = db.doc('aspirasi/' + String(d.id || '')), s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'Aspirasi tidak ditemukan.'); const x = s.data(), up = {};
  if (ASP_STATUS.includes(d.status)) up.status = d.status;
  const tg = typeof d.tanggapan === 'string' ? d.tanggapan.trim().slice(0, 1500) : null;
  if (tg !== null && tg !== (x.tanggapan || '')) { up.tanggapan = tg; up.tanggapanOleh = 'HRD'; up.tanggapanTs = Date.now(); if (!up.status && x.status === 'baru') up.status = 'dibaca'; }
  if (!Object.keys(up).length) return { ok: true };
  await ref.update(up);
  if (up.tanggapan) await db.collection('karyawanNotif').add({ karyawanUid: x.uid, isRead: false, createdAt: admin.firestore.FieldValue.serverTimestamp(), link: 'aspirasi', title: 'HRD menanggapi aspirasimu', body: up.tanggapan.slice(0, 180) });
  await denyut('aspirasi'); return { ok: true };
});
// jumlah untuk tanda di menu HRD
exports.psHitung = onCall(async (req) => { await pastikanIzin(req, 'lihatKaryawan');
  const [a, b] = await Promise.all([db.collection('pengajuanSurat').where('status', '==', 'menunggu').count().get(), db.collection('aspirasi').where('status', '==', 'baru').count().get()]);
  return { surat: a.data().count, aspirasi: b.data().count }; });
// ================================================================ DENDA & KPI massal (feedback HRD #19 & #20, 11 Des 2026)
// HRD unggah/tempel tabel: ID karyawan (NIP), nama, periode/tanggal, skor (KPI), nominal, catatan.
// Dicocokkan dulu (pratinjau): NIP → nama persis → nama mirip; baru disimpan ke karyawanHR.denda / karyawanHR.kpi (sama seperti input satu per satu).
const kunciNip = (v) => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^0+/, '');
const BLN_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const NAMA_BLN_DK = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const rpDK = (n) => 'Rp' + Math.round(Number(n) || 0).toLocaleString('id-ID');
function rapikanBarisDK(jenis, r, i) {
  const T = (v, n) => String(v == null ? '' : v).trim().slice(0, n), angka = (v) => { if (typeof v === 'number') return v; const x = Number(String(v == null ? '' : v).replace(/[^0-9.,-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isFinite(x) ? x : NaN; };
  const o = { baris: Number(r.baris) || i + 2, nip: T(r.nip, 40), nama: T(r.nama, 120), catatan: T(r.catatan, 300), galat: '' };
  if (jenis === 'kpi') { o.periode = BLN_RE.test(r.periode || '') ? r.periode : ''; o.skor = angka(r.skor); o.nominal = r.nominal === '' || r.nominal == null ? 0 : angka(r.nominal);
    if (!o.periode) o.galat = 'Periode tidak terbaca'; else if (!isFinite(o.skor) || o.skor < 0 || o.skor > 100) o.galat = 'Skor harus 0–100'; else if (!isFinite(o.nominal) || o.nominal < 0) o.galat = 'Nominal tidak valid';
    o.skor = Math.round(o.skor * 100) / 100; o.nominal = Math.round(o.nominal || 0); }
  else { o.tanggal = TGL.test(r.tanggal || '') ? r.tanggal : ''; o.nominal = angka(r.nominal);
    if (!o.tanggal) o.galat = 'Tanggal tidak terbaca'; else if (!isFinite(o.nominal) || o.nominal <= 0) o.galat = 'Nominal kosong / tidak valid'; o.nominal = Math.round(o.nominal || 0); }
  if (!o.nip && !o.nama) o.galat = 'ID dan nama kosong';
  return o;
}
async function cocokkanDK(rows) {
  const [akun, semua] = await Promise.all([akunAktifPA(), akunAktifPA(true)]), perNip = {};
  semua.forEach((a) => { const k = kunciNip(a.nip); if (k) (perNip[k] = perNip[k] || []).push(a); });
  const sisa = [];
  rows.forEach((r) => { if (r.galat) return; const c = (perNip[kunciNip(r.nip)] || []); const ak = c.filter((a) => a.aktif), pilih = ak.length === 1 ? ak[0] : c.length === 1 ? c[0] : null;
    if (r.nip && pilih) { r.uid = pilih.uid; r.namaWeb = pilih.nama; r.cocok = 'id'; r.nonaktif = !pilih.aktif; if (r.nama && skorNama(r.nama, pilih.nama) < 0.6 && namaKunci(r.nama) !== namaKunci(pilih.nama)) r.peringatan = 'ID cocok, tapi nama di file berbeda'; }
    else sisa.push(r); });
  if (sisa.length) { cocokkanNamaPA(sisa, akun); cocokkanMiripPA(sisa, akun, semua);
    sisa.forEach((r) => { if (!r.uid && r.arsip && r.arsip.length === 1) { const a = semua.find((x) => x.uid === r.arsip[0]); r.uid = a.uid; r.namaWeb = a.nama; r.cocok = 'mirip'; r.nonaktif = true; } delete r.arsip; delete r.kandidat;
      if (r.uid && r.cocok === 'persis') r.cocok = 'nama'; }); }
  const info = {}; semua.forEach((a) => { info[a.uid] = a; });
  rows.forEach((r) => { const a = info[r.uid]; if (a) { r.divisi = a.divisi; r.subDivisi = a.subDivisi; r.outlet = a.outlet; r.nipWeb = a.nip; } });
  return { akun: akun.map((a) => ({ uid: a.uid, nama: a.nama, sub: [a.nip, a.outlet || a.subDivisi].filter(Boolean).join(' · ') })) };
}
exports.dkPratinjau = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const d = req.data || {}, jenis = d.jenis === 'kpi' ? 'kpi' : 'denda';
  const rows = (Array.isArray(d.rows) ? d.rows : []).slice(0, 2000).map((r, i) => rapikanBarisDK(jenis, r || {}, i));
  if (!rows.length) throw new HttpsError('invalid-argument', 'Tabel kosong.');
  const { akun } = await cocokkanDK(rows);
  // tandai yang sudah ada: KPI periode sama akan DIGANTI; denda tanggal+nominal+catatan sama = dobel (dilewati)
  const uids = [...new Set(rows.filter((r) => r.uid).map((r) => r.uid))], hr = {};
  for (let i = 0; i < uids.length; i += 300) { const s = await db.getAll(...uids.slice(i, i + 300).map((u) => db.doc('karyawanHR/' + u))); s.forEach((x) => { hr[x.id] = x.exists ? x.data() : {}; }); }
  rows.forEach((r) => { if (!r.uid) return; const h = hr[r.uid] || {};
    if (jenis === 'kpi') { const lama = (h.kpi || []).find((x) => x.periode === r.periode); if (lama) r.ganti = { skor: Number(lama.skor) || 0, nominal: Number(lama.nominal) || 0 }; }
    else if ((h.denda || []).some((x) => x.tanggal === r.tanggal && Number(x.nominal) === r.nominal && String(x.alasan || '').trim() === r.catatan)) r.dobel = true; });
  return { rows, akun };
});
exports.dkSimpan = onCall({ timeoutSeconds: 300, memory: '512MiB' }, async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, jenis = d.jenis === 'kpi' ? 'kpi' : 'denda', kabari = d.kabari !== false;
  const rows = (Array.isArray(d.rows) ? d.rows : []).slice(0, 2000).map((r, i) => Object.assign(rapikanBarisDK(jenis, r || {}, i), { uid: /^[\w-]{3,80}$/.test(r && r.uid || '') ? r.uid : '' })).filter((r) => r.uid && !r.galat);
  if (!rows.length) throw new HttpsError('invalid-argument', 'Tidak ada baris yang siap disimpan.');
  const batch = 'u' + Date.now().toString(36), pada = new Date().toISOString(), perUid = {}; rows.forEach((r) => { (perUid[r.uid] = perUid[r.uid] || []).push(r); });
  let n = 0, dobel = 0, ganti = 0; const notif = [];
  for (const [uid, L] of Object.entries(perUid)) {
    const ref = db.doc('karyawanHR/' + uid);
    const hasil = await db.runTransaction(async (t) => { const s = await t.get(ref), cur = (s.exists ? s.get(jenis) : null) || []; let list = cur.slice(), nn = 0, dd = 0, gg = 0;
      L.forEach((r, j) => { const id = batch + j.toString(36) + Math.random().toString(36).slice(2, 5);
        if (jenis === 'kpi') { if (list.some((x) => x.periode === r.periode)) gg++; list = list.filter((x) => x.periode !== r.periode).concat([{ id, periode: r.periode, skor: r.skor, nominal: r.nominal, catatan: r.catatan, dibuatOleh: oleh, dibuatPada: pada, batch }]); nn++; }
        else { if (list.some((x) => x.tanggal === r.tanggal && Number(x.nominal) === r.nominal && String(x.alasan || '').trim() === r.catatan)) { dd++; return; }
          list.push({ id, tanggal: r.tanggal, nominal: r.nominal, alasan: r.catatan, dibuatOleh: oleh, dibuatPada: pada, batch }); nn++; } });
      if (nn) t.set(ref, { [jenis]: list, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      return { nn, dd, gg }; });
    n += hasil.nn; dobel += hasil.dd; ganti += hasil.gg;
    if (kabari && hasil.nn) {
      if (jenis === 'kpi') { const r = L[L.length - 1], p = r.periode.split('-'), lbl = NAMA_BLN_DK[+p[1] - 1] + ' ' + p[0];
        notif.push({ uid, title: 'Skor KPI ' + lbl, body: 'Skor KPI-mu untuk ' + lbl + ': ' + r.skor + (r.nominal ? ' · ' + rpDK(r.nominal) : '') + '. Lihat di halaman Tim › Performa.' }); }
      else { const tot = L.reduce((s2, r) => s2 + r.nominal, 0);
        notif.push({ uid, title: 'Catatan Denda', body: (L.length > 1 ? L.length + ' catatan denda, total ' + rpDK(tot) : rpDK(L[0].nominal) + ' · ' + (L[0].catatan || 'denda') + ' (' + tglPanjang(L[0].tanggal) + ')') + '. Detail ada di halaman Tim › Performa.' }); } }
  }
  for (let i = 0; i < notif.length; i += 400) { const b = db.batch(); notif.slice(i, i + 400).forEach((x) => b.set(db.collection('karyawanNotif').doc(), { karyawanUid: x.uid, isRead: false, createdAt: admin.firestore.FieldValue.serverTimestamp(), title: x.title, body: x.body, link: 'performa' })); await b.commit(); }
  await db.collection('dkUpload').doc(batch).set({ jenis, n, dobel, ganti, orang: Object.keys(perUid).length, oleh, olehNama: await namaPengguna(oleh), pada: Date.now(), nama: String(d.namaFile || '').slice(0, 120), kabari, uids: Object.keys(perUid) });
  await denyut('karyawan'); return { ok: true, n, dobel, ganti, orang: Object.keys(perUid).length, batch, notif: notif.length };
});
// daftar per bulan (denda menurut tanggal, KPI menurut periode) + riwayat upload
exports.dkDaftar = onCall({ memory: '512MiB' }, async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const bulan = BLN_RE.test((req.data || {}).bulan || '') ? req.data.bulan : tanggalJkt().slice(0, 7);
  const [semua, sh, up] = await Promise.all([akunAktifPA(true), db.collection('karyawanHR').get(), db.collection('dkUpload').orderBy('pada', 'desc').limit(30).get()]), info = {};
  semua.forEach((a) => { info[a.uid] = a; }); const denda = [], kpi = [];
  sh.forEach((x) => { const a = info[x.id]; if (!a) return; const h = x.data(), o = { uid: x.id, nama: a.nama, divisi: a.divisi, subDivisi: a.subDivisi, outlet: a.outlet, posisi: a.posisi, nip: a.nip, nonaktif: !a.aktif };
    (h.denda || []).forEach((v) => { if (String(v.tanggal || '').slice(0, 7) === bulan) denda.push(Object.assign({}, o, { id: v.id, tanggal: v.tanggal, nominal: Number(v.nominal) || 0, alasan: v.alasan || '', batch: v.batch || '' })); });
    (h.kpi || []).forEach((v) => { if (v.periode === bulan) kpi.push(Object.assign({}, o, { id: v.id, periode: v.periode, skor: Number(v.skor) || 0, nominal: Number(v.nominal) || 0, catatan: v.catatan || '', batch: v.batch || '' })); }); });
  return { bulan, denda, kpi, upload: up.docs.map((x) => { const v = x.data(); return { batch: x.id, jenis: v.jenis, n: v.n, dobel: v.dobel, ganti: v.ganti, orang: v.orang, olehNama: v.olehNama, pada: v.pada, nama: v.nama, dibatalkan: !!v.dibatalkan }; }) };
});
// batalkan satu upload (hapus semua item dengan batch tsb; KPI yang tadinya diganti tidak kembali)
exports.dkBatalUpload = onCall({ timeoutSeconds: 120 }, async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), batch = String((req.data || {}).batch || ''), ref = db.doc('dkUpload/' + batch), s = await ref.get();
  if (!s.exists || s.get('dibatalkan')) throw new HttpsError('not-found', 'Upload tidak ditemukan.'); const jenis = s.get('jenis') === 'kpi' ? 'kpi' : 'denda'; let n = 0;
  for (const uid of s.get('uids') || []) { const r = db.doc('karyawanHR/' + uid);
    n += await db.runTransaction(async (t) => { const x = await t.get(r), cur = (x.exists ? x.get(jenis) : null) || [], list = cur.filter((v) => v.batch !== batch); if (list.length !== cur.length) t.update(r, { [jenis]: list }); return cur.length - list.length; }); }
  await ref.update({ dibatalkan: true, dibatalkanOleh: oleh, dibatalkanPada: Date.now() }); await denyut('karyawan'); return { ok: true, n };
});
// ================================================================ TUKAR JAM (#7) & TUKAR SHIFT (#33), 11 Des 2026
// Tukar jam: lembur yang dipilih "ditabung" (lembur.tabung = true, tidak dibayar di payroll) menjadi saldo jam;
//   saldo dicicil untuk pulang lebih awal / datang lebih siang / libur. Di-ACC atasan → jadwal hari itu langsung diubah,
//   jadi laporan kehadiran (telat, pulang awal) otomatis ikut.
// Tukar shift: karyawan bertukar jadwal dengan rekan (rekan setuju dulu) atau minta ganti jadwalnya sendiri;
//   di-ACC atasan → jadwal kedua orang otomatis tertukar.
const durasiShift = (m, s) => { const d = menitLembur(m, s); return d <= 0 ? d + 1440 : d; };
async function saldoJam(uid) {
  const [ls, ts] = await Promise.all([db.collection('lembur').where('karyawanUid', '==', uid).get(), db.collection('tukarJam').where('karyawanUid', '==', uid).get()]);
  let masuk = 0, tunggu = 0, pakai = 0, tertahan = 0;
  ls.forEach((x) => { const v = x.data(); if (!v.tabung) return; if (v.status === 'approved') masuk += Number(v.durasiLemburMenit) || 0; else if (v.status === 'pending') tunggu += Number(v.durasiLemburMenit) || 0; });
  ts.forEach((x) => { const v = x.data(); if (v.status === 'approved') pakai += Number(v.menit) || 0; else if (v.status === 'pending') tertahan += Number(v.menit) || 0; });
  return { masuk, tunggu, pakai, tertahan, saldo: masuk - pakai - tertahan };
}
// tulis jadwal versi web (versi sheet disimpan supaya bisa dipulihkan, sama seperti simpanJadwalTim)
async function tulisJadwalWeb(t, uid, tanggal, isi, oleh, olehNama, info) {
  const ref = db.doc('jadwal/' + uid + '_' + tanggal), lama = await t.get(ref), lv = lama.exists ? lama.data() : null, now = admin.firestore.FieldValue.serverTimestamp();
  const cap = lv ? (lv.source === 'web' ? (lv.sheetHashSaatEdit || '') : (lv.sheetHash || capJadwal(lv))) : '';
  return () => t.set(ref, { karyawanUid: uid, tanggal, jamMulai: isi.libur ? '' : isi.jamMulai, jamSelesai: isi.libur ? '' : isi.jamSelesai, libur: !!isi.libur, keterangan: String(isi.keterangan || '').slice(0, 60),
    tugas: lv ? (lv.tugas || '') : '', sumber: lv ? (lv.sumber || '') : 'Web', divisi: info.divisi || (lv && lv.divisi) || '', subDivisi: info.subDivisi || (lv && lv.subDivisi) || '', outlet: info.outlet || (lv && lv.outlet) || '',
    source: 'web', sheetHashSaatEdit: cap,
    ...(lv && lv.source !== 'web' ? { versiSheet: { jamMulai: lv.jamMulai || '', jamSelesai: lv.jamSelesai || '', libur: lv.libur === true, keterangan: lv.keterangan || '', tugas: lv.tugas || '', sumber: lv.sumber || '', divisi: lv.divisi || '', subDivisi: lv.subDivisi || '', outlet: lv.outlet || '', sheetHash: lv.sheetHash || '' } } : {}),
    webOleh: oleh, webOlehNama: olehNama, webPada: now, updatedAt: now }, { merge: true });
}
const ringkasJadwal = (j) => (!j ? { ada: false, libur: false, jamMulai: '', jamSelesai: '', keterangan: '' } : { ada: true, libur: j.libur === true, jamMulai: j.jamMulai || '', jamSelesai: j.jamSelesai || '', keterangan: j.keterangan || '' });
const teksJadwal = (j) => (!j || !j.ada ? 'tanpa jadwal' : j.libur ? 'libur' : j.jamMulai + '–' + j.jamSelesai);
function batasTanggalTukar(tanggal) { const hariIni = tanggalJkt(new Date()), min = tanggalJkt(new Date(Date.now() - 3 * 864e5)), max = tanggalJkt(new Date(Date.now() + 45 * 864e5));
  if (!TGL.test(tanggal || '')) throw new HttpsError('invalid-argument', 'Tanggal tidak valid.');
  if (tanggal < min || tanggal > max) throw new HttpsError('failed-precondition', 'Tanggal harus antara 3 hari lalu dan 45 hari ke depan.'); return hariIni; }

exports.tukarSaya = onCall(async (req) => {
  const uid = butuhLogin(req), [saldo, tj, ts1, ts2] = await Promise.all([saldoJam(uid), db.collection('tukarJam').where('karyawanUid', '==', uid).get(),
    db.collection('tukarShift').where('pengajuUid', '==', uid).get(), db.collection('tukarShift').where('rekanUid', '==', uid).get()]);
  const shift = {}; [ts1, ts2].forEach((s) => s.forEach((x) => { shift[x.id] = Object.assign({ id: x.id }, x.data(), { saya: x.get('pengajuUid') === uid ? 'pengaju' : 'rekan' }); }));
  const bersih = (v) => { delete v.riwayatJadwal; if (v.createdAt && v.createdAt.toMillis) v.ts = v.createdAt.toMillis(); delete v.createdAt; delete v.diputuskanPada; delete v.dijawabPada; return v; };
  return { saldo, tukarJam: tj.docs.map((x) => bersih(Object.assign({ id: x.id }, x.data()))).sort((a, b) => (b.ts || 0) - (a.ts || 0)),
    tukarShift: Object.values(shift).map(bersih).sort((a, b) => (b.ts || 0) - (a.ts || 0)) };
});
// jadwal saya + rekan satu outlet / sub-divisi pada tanggal tsb (untuk memilih rekan tukar shift)
exports.tsRekan = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, tgl = [d.tanggal, d.tanggal2].filter((x) => TGL.test(x || '')); if (!tgl.length) throw new HttpsError('invalid-argument', 'Pilih tanggal.');
  const saya = await infoKaryawan(uid); if (!saya) throw new HttpsError('not-found', 'Data karyawan tidak ditemukan.');
  const [snapK, snapH] = await karyawanAktifCache(), hr = {}; snapH.forEach((x) => { hr[x.id] = x.data(); });
  const rekan = []; snapK.forEach((x) => { const v = x.data(), h = hr[x.id] || {}; if (x.id === uid || v.active === false || v.isDummy) return;
    const div = h.divisi || v.divisi || '', sub = h.subDivisi || v.subDivisi || '';
    if ((saya.outlet && v.outlet === saya.outlet) || (!saya.outlet && div === saya.divisi && sub === saya.subDivisi)) rekan.push({ uid: x.id, nama: v.namaLengkap || '', posisi: v.posisi || sub || '' }); });
  const jad = {}; for (const t of [...new Set(tgl)]) { const s = await db.collection('jadwal').where('tanggal', '==', t).get(); s.forEach((x) => { jad[x.get('karyawanUid') + '_' + t] = ringkasJadwal(x.data()); }); }
  const j = (u) => tgl.map((t) => jad[u + '_' + t] || ringkasJadwal(null));
  return { saya: j(uid), rekan: rekan.map((r) => Object.assign(r, { jadwal: j(r.uid) })).sort((a, b) => a.nama.localeCompare(b.nama)) };
});
exports.tjAjukan = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, jenis = ['pulang', 'datang', 'libur'].includes(d.jenis) ? d.jenis : '', alasan = String(d.alasan || '').trim().slice(0, 300);
  if (!jenis) throw new HttpsError('invalid-argument', 'Pilih jenis tukar jam.'); batasTanggalTukar(d.tanggal);
  const js = await db.doc('jadwal/' + uid + '_' + d.tanggal).get(), j = js.exists ? js.data() : null;
  if (!j || j.libur || !j.jamMulai || !j.jamSelesai) throw new HttpsError('failed-precondition', 'Tidak ada jadwal kerja di tanggal itu.');
  let menit = 0, jam = '';
  if (jenis === 'libur') menit = durasiShift(j.jamMulai, j.jamSelesai);
  else { if (!JAM.test(d.jam || '')) throw new HttpsError('invalid-argument', 'Isi jam ' + (jenis === 'pulang' ? 'pulang' : 'datang') + '.'); jam = d.jam;
    menit = jenis === 'pulang' ? menitLembur(jam, j.jamSelesai) : menitLembur(j.jamMulai, jam);
    const dur = durasiShift(j.jamMulai, j.jamSelesai); if (menit <= 0 || menit >= dur) throw new HttpsError('invalid-argument', 'Jam harus di dalam jadwal ' + j.jamMulai + '–' + j.jamSelesai + '.'); }
  const ada = await db.collection('tukarJam').where('karyawanUid', '==', uid).where('tanggal', '==', d.tanggal).get();
  if (ada.docs.some((x) => ['pending', 'approved'].includes(x.get('status')))) throw new HttpsError('already-exists', 'Sudah ada tukar jam di tanggal itu.');
  const s = await saldoJam(uid); if (menit > s.saldo) throw new HttpsError('failed-precondition', 'Saldo jam tidak cukup: butuh ' + Math.round(menit) + ' menit, saldo ' + Math.max(0, s.saldo) + ' menit.');
  const p = await infoKaryawan(uid);
  const ref = await db.collection('tukarJam').add({ karyawanUid: uid, nama: p.nama, divisi: p.divisi, subDivisi: p.subDivisi, outlet: p.outlet, tanggal: d.tanggal, jenis, jam, menit, alasan,
    jadwalAsal: { jamMulai: j.jamMulai, jamSelesai: j.jamSelesai }, status: 'pending', createdAt: admin.firestore.FieldValue.serverTimestamp() });
  const lbl = { pulang: 'pulang lebih awal jam ' + jam, datang: 'datang jam ' + jam, libur: 'libur sehari' }[jenis];
  try { await kirimKeAtasanLink(uid, 'Pengajuan tukar jam', p.nama + ' memakai saldo jam (' + Math.round(menit / 6) / 10 + ' jam) untuk ' + lbl + ' pada ' + tglPanjang(d.tanggal) + (alasan ? ': ' + alasan : '') + '.', 'timku'); } catch (e) { /* notif gagal tidak boleh menggagalkan */ }
  await denyut('lembur'); return { ok: true, id: ref.id, menit };
});
exports.tsAjukan = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, mode = d.mode === 'ganti' ? 'ganti' : 'rekan', alasan = String(d.alasan || '').trim().slice(0, 300);
  batasTanggalTukar(d.tanggal); const p = await infoKaryawan(uid); if (!p) throw new HttpsError('not-found', 'Data karyawan tidak ditemukan.');
  const jA = ringkasJadwal((await db.doc('jadwal/' + uid + '_' + d.tanggal).get()).data());
  const doc = { mode, pengajuUid: uid, pengajuNama: p.nama, divisi: p.divisi, subDivisi: p.subDivisi, outlet: p.outlet, tanggal: d.tanggal, alasan, createdAt: admin.firestore.FieldValue.serverTimestamp() };
  if (mode === 'ganti') { const libur = d.libur === true; if (!libur && (!JAM.test(d.jamMulai || '') || !JAM.test(d.jamSelesai || ''))) throw new HttpsError('invalid-argument', 'Isi jam mulai & selesai yang diinginkan.');
    Object.assign(doc, { jadwalSaya: jA, usulan: { libur, jamMulai: libur ? '' : d.jamMulai, jamSelesai: libur ? '' : d.jamSelesai }, status: 'menunggu' }); }
  else { const rk = String(d.rekanUid || ''); if (!/^[\w-]{3,80}$/.test(rk) || rk === uid) throw new HttpsError('invalid-argument', 'Pilih rekan.');
    const r = await infoKaryawan(rk); if (!r) throw new HttpsError('not-found', 'Rekan tidak ditemukan.');
    if (!((p.outlet && r.outlet === p.outlet) || (!p.outlet && r.divisi === p.divisi && r.subDivisi === p.subDivisi))) throw new HttpsError('permission-denied', 'Tukar shift hanya dengan rekan satu outlet / sub-divisi.');
    const t2 = d.tanggal2 && d.tanggal2 !== d.tanggal ? d.tanggal2 : ''; if (t2) batasTanggalTukar(t2);
    const [jB, jA2, jB2] = await Promise.all([db.doc('jadwal/' + rk + '_' + d.tanggal).get(), t2 ? db.doc('jadwal/' + uid + '_' + t2).get() : null, t2 ? db.doc('jadwal/' + rk + '_' + t2).get() : null]);
    Object.assign(doc, { rekanUid: rk, rekanNama: r.nama, tanggal2: t2, jadwalSaya: jA, jadwalRekan: ringkasJadwal(jB.data()), ...(t2 ? { jadwalSaya2: ringkasJadwal(jA2.data()), jadwalRekan2: ringkasJadwal(jB2.data()) } : {}), status: 'menungguRekan' }); }
  const ref = await db.collection('tukarShift').add(doc);
  if (mode === 'rekan') await db.collection('karyawanNotif').add({ karyawanUid: doc.rekanUid, isRead: false, createdAt: admin.firestore.FieldValue.serverTimestamp(), link: 'tukar', title: 'Ajakan tukar shift',
    body: p.nama + ' mengajak tukar shift ' + tglPanjang(d.tanggal) + ' (kamu ' + teksJadwal(doc.jadwalRekan) + ' ⇄ ' + teksJadwal(jA) + ')' + (doc.tanggal2 ? ' dan ' + tglPanjang(doc.tanggal2) : '') + '. Buka Cuti & lembur › Tukar untuk menjawab.' });
  else try { await kirimKeAtasanLink(uid, 'Permintaan ganti jadwal', p.nama + ' minta jadwal ' + tglPanjang(d.tanggal) + ' diganti dari ' + teksJadwal(jA) + ' menjadi ' + (doc.usulan.libur ? 'libur' : doc.usulan.jamMulai + '–' + doc.usulan.jamSelesai) + (alasan ? ': ' + alasan : '') + '.', 'timku'); } catch (e) { /* abaikan */ }
  await denyut('jadwal'); return { ok: true, id: ref.id };
});
exports.tsJawab = onCall(async (req) => { // jawaban rekan
  const uid = butuhLogin(req), d = req.data || {}, ref = db.doc('tukarShift/' + String(d.id || '')), s = await ref.get();
  if (!s.exists || s.get('rekanUid') !== uid) throw new HttpsError('not-found', 'Ajakan tidak ditemukan.');
  if (s.get('status') !== 'menungguRekan') throw new HttpsError('failed-precondition', 'Ajakan ini sudah dijawab.'); const x = s.data(), terima = d.terima === true;
  await ref.update({ status: terima ? 'menunggu' : 'ditolakRekan', dijawabPada: admin.firestore.FieldValue.serverTimestamp() });
  await db.collection('karyawanNotif').add({ karyawanUid: x.pengajuUid, isRead: false, createdAt: admin.firestore.FieldValue.serverTimestamp(), link: 'tukar', title: 'Tukar shift ' + (terima ? 'diterima rekan' : 'ditolak rekan'),
    body: x.rekanNama + (terima ? ' setuju tukar shift ' + tglPanjang(x.tanggal) + '. Tinggal menunggu ACC atasan.' : ' tidak bisa tukar shift ' + tglPanjang(x.tanggal) + '.') });
  if (terima) try { await kirimKeAtasanLink(x.pengajuUid, 'Pengajuan tukar shift', x.pengajuNama + ' & ' + x.rekanNama + ' sepakat tukar shift ' + tglPanjang(x.tanggal) + (x.tanggal2 ? ' dan ' + tglPanjang(x.tanggal2) : '') + (x.alasan ? ': ' + x.alasan : '') + '. Buka Tim saya untuk ACC.', 'timku'); } catch (e) { /* abaikan */ }
  await denyut('jadwal'); return { ok: true };
});
exports.tukarBatal = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, kol = d.jenis === 'shift' ? 'tukarShift' : 'tukarJam', ref = db.doc(kol + '/' + String(d.id || '')), s = await ref.get();
  if (!s.exists || (s.get('karyawanUid') || s.get('pengajuUid')) !== uid) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
  if (!['pending', 'menunggu', 'menungguRekan'].includes(s.get('status'))) throw new HttpsError('failed-precondition', 'Pengajuan sudah diputuskan.');
  await ref.update({ status: 'dibatalkan' }); await denyut(kol === 'tukarJam' ? 'lembur' : 'jadwal'); return { ok: true };
});
// keputusan atasan (dipanggil dari putuskanTim)
async function putuskanTukar(jenis, id, setuju, catatan, oleh) {
  const kol = jenis === 'tukarshift' ? 'tukarShift' : 'tukarJam', ref = db.doc(kol + '/' + String(id || '')), s0 = await ref.get();
  if (!s0.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.'); const x0 = s0.data(), pemilik = x0.karyawanUid || x0.pengajuUid;
  const { anggota } = await timDari(oleh); if (!anggota.some((a) => a.uid === pemilik)) throw new HttpsError('permission-denied', 'Karyawan ini bukan anggota timmu.');
  const olehNama = await namaPengguna(oleh), cat = String(catatan || '').slice(0, 300), now = admin.firestore.FieldValue.serverTimestamp();
  const hasil = await db.runTransaction(async (t) => {
    const s = await t.get(ref), x = s.data(); if (x.status !== (kol === 'tukarJam' ? 'pending' : 'menunggu')) throw new HttpsError('failed-precondition', 'Pengajuan ini sudah diputuskan.');
    const tulis = [];
    if (setuju && kol === 'tukarJam') { const js = await t.get(db.doc('jadwal/' + x.karyawanUid + '_' + x.tanggal)), j = js.exists ? js.data() : null;
      if (!j || j.libur || !j.jamMulai) throw new HttpsError('failed-precondition', 'Jadwal hari itu sudah berubah (libur / kosong). Minta karyawan mengajukan ulang.');
      const isi = x.jenis === 'libur' ? { libur: true, keterangan: 'Tukar jam (libur)' } : x.jenis === 'pulang' ? { jamMulai: j.jamMulai, jamSelesai: x.jam, keterangan: 'Tukar jam · pulang ' + x.jam } : { jamMulai: x.jam, jamSelesai: j.jamSelesai, keterangan: 'Tukar jam · datang ' + x.jam };
      tulis.push(await tulisJadwalWeb(t, x.karyawanUid, x.tanggal, isi, oleh, olehNama, x)); }
    if (setuju && kol === 'tukarShift') {
      if (x.mode === 'ganti') tulis.push(await tulisJadwalWeb(t, x.pengajuUid, x.tanggal, Object.assign({ keterangan: 'Ganti jadwal' }, x.usulan), oleh, olehNama, x));
      else { const [kA, kB] = await Promise.all([db.doc('karyawan/' + x.pengajuUid).get(), db.doc('karyawan/' + x.rekanUid).get()]);
        const info = (k) => ({ outlet: k.get('outlet') || '', divisi: x.divisi, subDivisi: x.subDivisi });
        for (const tg of [x.tanggal, x.tanggal2].filter(Boolean)) { const [a, b] = await Promise.all([t.get(db.doc('jadwal/' + x.pengajuUid + '_' + tg)), t.get(db.doc('jadwal/' + x.rekanUid + '_' + tg))]);
          const ja = ringkasJadwal(a.exists ? a.data() : null), jb = ringkasJadwal(b.exists ? b.data() : null), jadi = (j, dari) => (j.ada && !j.libur ? { jamMulai: j.jamMulai, jamSelesai: j.jamSelesai, keterangan: 'Tukar shift dgn ' + dari } : { libur: true, keterangan: 'Tukar shift dgn ' + dari });
          tulis.push(await tulisJadwalWeb(t, x.pengajuUid, tg, jadi(jb, x.rekanNama), oleh, olehNama, info(kA)));
          tulis.push(await tulisJadwalWeb(t, x.rekanUid, tg, jadi(ja, x.pengajuNama), oleh, olehNama, info(kB))); } } }
    tulis.forEach((f) => f());
    t.update(ref, { status: setuju ? 'approved' : 'ditolak', catatan: cat, diputuskanOleh: oleh, diputuskanOlehNama: olehNama, diputuskanPada: now });
    return x; });
  const x = hasil, b = db.batch(), notif = (u, title, body) => b.set(db.collection('karyawanNotif').doc(), { karyawanUid: u, isRead: false, createdAt: now, link: 'tukar', title, body });
  if (kol === 'tukarJam') notif(x.karyawanUid, 'Tukar jam ' + (setuju ? 'disetujui' : 'ditolak'), tglPanjang(x.tanggal) + (setuju ? ': jadwalmu sudah disesuaikan, saldo jam terpakai ' + Math.round(x.menit) + ' menit.' : '.') + (cat ? ' Catatan: ' + cat : ''));
  else { const isi = tglPanjang(x.tanggal) + (x.tanggal2 ? ' & ' + tglPanjang(x.tanggal2) : '') + (setuju ? ': jadwal sudah otomatis diganti.' : '.') + (cat ? ' Catatan: ' + cat : '');
    notif(x.pengajuUid, (x.mode === 'ganti' ? 'Ganti jadwal ' : 'Tukar shift ') + (setuju ? 'disetujui' : 'ditolak'), isi); if (x.rekanUid) notif(x.rekanUid, 'Tukar shift dengan ' + x.pengajuNama + ' ' + (setuju ? 'disetujui' : 'ditolak'), isi); }
  await b.commit(); await denyut('jadwal', 'lembur'); return { ok: true };
}
// HRD: pantauan tukar jam & tukar shift + saldo jam per karyawan
exports.tukarHRD = onCall({ memory: '512MiB' }, async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const dari = tanggalJkt(new Date(Date.now() - 60 * 864e5));
  const [tj, ts, lb] = await Promise.all([db.collection('tukarJam').where('tanggal', '>=', dari).get(), db.collection('tukarShift').where('tanggal', '>=', dari).get(), db.collection('lembur').where('tabung', '==', true).get()]);
  const saldo = {}, s = (u) => (saldo[u] = saldo[u] || { uid: u, masuk: 0, pakai: 0, tertahan: 0 });
  lb.forEach((x) => { const v = x.data(); if (v.status === 'approved') s(v.karyawanUid).masuk += Number(v.durasiLemburMenit) || 0; });
  (await db.collection('tukarJam').where('status', 'in', ['approved', 'pending']).get()).forEach((x) => { const v = x.data(); s(v.karyawanUid)[v.status === 'approved' ? 'pakai' : 'tertahan'] += Number(v.menit) || 0; });
  const uids = Object.keys(saldo), nm = {}; for (let i = 0; i < uids.length; i += 300) { (await db.getAll(...uids.slice(i, i + 300).map((u) => db.doc('karyawan/' + u)))).forEach((k) => { nm[k.id] = k.exists ? { nama: k.get('namaLengkap') || '', outlet: k.get('outlet') || '', divisi: k.get('divisi') || '', subDivisi: k.get('subDivisi') || '' } : { nama: '' }; }); }
  const ms = (v) => { if (v && v.toMillis) return v.toMillis(); return 0; };
  return { saldo: Object.values(saldo).map((v) => Object.assign(v, nm[v.uid] || {}, { saldo: v.masuk - v.pakai - v.tertahan })).sort((a, b) => b.saldo - a.saldo),
    tukarJam: tj.docs.map((x) => { const v = x.data(); return { id: x.id, uid: v.karyawanUid, nama: v.nama, outlet: v.outlet, divisi: v.divisi, subDivisi: v.subDivisi, tanggal: v.tanggal, jenis: v.jenis, jam: v.jam, menit: v.menit, alasan: v.alasan, status: v.status, oleh: v.diputuskanOlehNama || '', ts: ms(v.createdAt) }; }).sort((a, b) => b.tanggal.localeCompare(a.tanggal)),
    tukarShift: ts.docs.map((x) => { const v = x.data(); return { id: x.id, mode: v.mode, nama: v.pengajuNama, rekan: v.rekanNama || '', outlet: v.outlet, divisi: v.divisi, subDivisi: v.subDivisi, tanggal: v.tanggal, tanggal2: v.tanggal2 || '', jadwalSaya: v.jadwalSaya, jadwalRekan: v.jadwalRekan || null, usulan: v.usulan || null, alasan: v.alasan, status: v.status, oleh: v.diputuskanOlehNama || '', ts: ms(v.createdAt) }; }).sort((a, b) => b.tanggal.localeCompare(a.tanggal)) };
});
// ================================================================ SIKLUS KONTRAK & KELUAR (HRD #27 #29 #35 #36, 11 Des 2026)
// Kontrak bisa diubah / ditambah periodenya dari web (menang atas sheet Metavest: settings/kontrakWeb.ids, dibaca skrip sinkron).
// Evaluasi kontrak: HRD meminta, atasan menilai di /tim, HRD memutuskan (perpanjang = tambah periode, tidak = jadwalkan keluar).
// Keluar: tanggal terakhir kerja di masa depan = terjadwal (tetap aktif sampai hari itu, nonaktif otomatis keesokan harinya).
// Exit interview wajib (pertanyaan = form Google HRD) — muncul sesudah absen pulang di hari terakhir / saat akun nonaktif membuka /tim.
const JENIS_KONTRAK = ['Training', 'Kontrak', 'Tetap', 'Magang', 'Part time', 'Harian'];
const TGL_RE = /^\d{4}-\d{2}-\d{2}$/;
const msDari = (v) => (v && v.toMillis ? v.toMillis() : typeof v === 'number' ? v : v ? Date.parse(v) || 0 : 0);
function lamaKerjaTeks(masuk, keluar) {
  if (!TGL_RE.test(masuk || '')) return ''; const a = new Date(masuk + 'T00:00:00Z'), b = new Date((TGL_RE.test(keluar || '') ? keluar : tanggalJkt(new Date())) + 'T00:00:00Z');
  let bl = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()); if (b.getUTCDate() < a.getUTCDate()) bl--; if (bl < 0) return '';
  const th = Math.floor(bl / 12), sb = bl % 12; if (!th && !sb) { const h = Math.max(1, Math.round((b - a) / 864e5) + 1); return h + ' hari'; }
  return [th ? th + ' tahun' : '', sb ? sb + ' bulan' : ''].filter(Boolean).join(' ');
}
const STATUS_EXIT = { 'Resign': 'Mengundurkan Diri', 'Kontrak tidak diperpanjang': 'Tidak Dilanjutkan Kontrak' };
const EXIT_Q = [
  { bagian: 'Data hubungan kerja' },
  { id: 'status', t: 'pilihan', judul: 'Status berakhirnya hubungan kerja', opsi: ['Mengundurkan Diri', 'Tidak Dilanjutkan Kontrak', 'Kontrak Berakhir'], lain: true },
  { id: 'tanggalBerakhir', t: 'tanggal', judul: 'Tanggal efektif berakhir' },
  { bagian: 'Alasan dan rencana setelah keluar' },
  { id: 'alasan', t: 'centang', judul: 'Apa alasan utama kamu berakhir hubungan kerja dengan perusahaan?', opsi: ['Pengembangan karir', 'Gaji / Benefit', 'Lingkungan kerja', 'Atasan / Manajemen', 'Ketidaksesuaian Harapan', 'Beban Kerja', 'Jam Kerja / Shift', 'Jarak / Lokasi Kerja', 'Melanjutkan Pendidikan', 'Mendapatkan Pekerjaan Lain', 'Kondisi Keluarga / Pribadi', 'Kesehatan'], lain: true },
  { id: 'rencana', t: 'pilihan', judul: 'Setelah berakhir hubungan kerja, apakah kamu berencana bekerja di tempat lain?', opsi: ['Ya', 'Tidak', 'Belum menentukan'] },
  { id: 'alasanBaru', t: 'centang', judul: 'Apa alasan utama kamu memilih pekerjaan/perusahaan berikutnya?', opsi: ['Gaji / Benefit', 'Pengembangan Karier', 'Posisi / Jenis Pekerjaan', 'Lingkungan Kerja', 'Jam Kerja', 'Lokasi', 'Kesempatan Belajar / Pengembangan', 'Jenjang Karier', 'Rekomendasi / Relasi'], lain: true, jika: ['rencana', 'Ya'] },
  { bagian: 'Pengalaman selama bekerja' },
  { id: 'pengalaman', t: 'pilihan', judul: 'Bagaimana kamu menilai pengalaman kerja di perusahaan ini?', opsi: ['Sangat memuaskan', 'Memuaskan', 'Cukup Memuaskan', 'Tidak Memuaskan', 'Sangat tidak memuaskan'] },
  { id: 'rekan', t: 'pilihan', judul: 'Bagaimana hubunganmu dengan rekan kerja?', opsi: ['Sangat baik', 'Baik', 'Cukup Baik', 'Kurang Baik'] },
  { id: 'atasan', t: 'pilihan', judul: 'Bagaimana hubunganmu dengan atasan langsung?', opsi: ['Sangat baik', 'Baik', 'Cukup Baik', 'Kurang Baik'] },
  { id: 'kebijakan', t: 'pilihan', judul: 'Apakah kebijakan dan prosedur perusahaan mendukung pekerjaanmu?', opsi: ['Sangat mendukung', 'Mendukung', 'Cukup Mendukung', 'Kurang Mendukung'] },
  { id: 'karir', t: 'pilihan', judul: 'Apakah kamu merasa cukup mendapat kesempatan untuk pengembangan karir?', opsi: ['Ya', 'Tidak'] },
  { bagian: 'Saran dan feedback' },
  { id: 'suka', t: 'paragraf', judul: 'Apa hal yang paling kamu sukai selama bekerja di perusahaan?' },
  { id: 'perbaiki', t: 'paragraf', judul: 'Menurutmu, apa hal yang paling perlu diperbaiki oleh perusahaan?' },
  { id: 'solusi', t: 'paragraf', judul: 'Apa yang dapat dilakukan perusahaan untuk memperbaiki hal yang menjadi alasanmu berakhir hubungan kerja?' },
  { id: 'saran', t: 'paragraf', judul: 'Apakah ada saran atau umpan balik lain untuk perbaikan perusahaan?' },
];
const ASPEK_EVAL = [['kinerja', 'Kinerja & hasil kerja'], ['disiplin', 'Kedisiplinan & kehadiran'], ['sikap', 'Sikap & kerja sama'], ['sop', 'Kepatuhan SOP']];
const REKOM_EVAL = { perpanjang: 'Perpanjang kontrak', tetap: 'Angkat karyawan tetap', tidak: 'Tidak diperpanjang' };
async function tandaiKontrakWeb(uids) { const ids = {}; uids.forEach((u) => { ids[u] = true; }); await db.doc('settings/kontrakWeb').set({ ids, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); }
// tutup evaluasi yang masih terbuka untuk karyawan ini dengan keputusan HRD
async function tutupEvaluasi(uid, keputusan, oleh, olehNama, ket) {
  const s = await db.collection('evaluasiKontrak').where('uid', '==', uid).get(); const b = db.batch(); let n = 0;
  s.forEach((x) => { if (['menunggu', 'dinilai'].includes(x.get('status'))) { b.update(x.ref, { status: 'selesai', keputusan: { jenis: keputusan, ket: ket || '', oleh, olehNama, pada: Date.now() } }); n++; } });
  if (n) await b.commit(); return n;
}

exports.kontrakSimpan = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, uid = String(d.uid || '');
  if (!/^[\w-]{3,80}$/.test(uid)) throw new HttpsError('invalid-argument', 'Karyawan tidak valid.');
  const mode = d.mode === 'tambah' ? 'tambah' : 'ubah', jenis = JENIS_KONTRAK.includes(d.jenis) ? d.jenis : '';
  const mulai = TGL_RE.test(d.mulai || '') ? d.mulai : '', selesai = TGL_RE.test(d.selesai || '') ? d.selesai : '', catatan = String(d.catatan || '').trim().slice(0, 300);
  if (!jenis) throw new HttpsError('invalid-argument', 'Pilih jenis kontrak.');
  if (!mulai) throw new HttpsError('invalid-argument', 'Isi tanggal mulai.');
  if (jenis !== 'Tetap' && !selesai) throw new HttpsError('invalid-argument', 'Isi tanggal berakhir (kosongkan hanya untuk karyawan Tetap).');
  if (selesai && selesai < mulai) throw new HttpsError('invalid-argument', 'Tanggal berakhir harus sesudah tanggal mulai.');
  const olehNama = await namaPengguna(oleh), ref = db.doc('karyawanHR/' + uid);
  const hasil = await db.runTransaction(async (t) => {
    const s = await t.get(ref), h = s.exists ? s.data() : {}; let riw = (h.riwayatKontrak || []).map((x) => Object.assign({}, x));
    if (!riw.length && h.kontrakMulai) riw.push({ ke: h.kontrakKe || 1, mulai: h.kontrakMulai, selesai: h.kontrakSelesai || '', jenis: h.kontrakJenis || '' });
    const item = { mulai, selesai: jenis === 'Tetap' ? (selesai || '') : selesai, jenis, catatan, oleh: olehNama, pada: new Date().toISOString() };
    if (mode === 'tambah' || !riw.length) { if (riw.length && mulai <= (riw[riw.length - 1].mulai || '')) throw new HttpsError('failed-precondition', 'Periode baru harus mulai sesudah periode sebelumnya (' + riw[riw.length - 1].mulai + ').'); item.ke = (riw.length ? Math.max(...riw.map((x) => Number(x.ke) || 0)) : 0) + 1; riw.push(item); }
    else { const last = riw[riw.length - 1]; item.ke = Number(last.ke) || riw.length; riw[riw.length - 1] = Object.assign({}, last, item); }
    const log = (h.kontrakLog || []).slice(-29); log.push({ aksi: mode === 'tambah' ? 'tambah' : 'ubah', ke: item.ke, jenis, mulai, selesai: item.selesai, catatan, oleh: olehNama, pada: item.pada });
    t.set(ref, { kontrakJenis: jenis, kontrakMulai: mulai, kontrakSelesai: item.selesai, kontrakKe: item.ke, riwayatKontrak: riw, kontrakDariWeb: true, kontrakLog: log, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    return { ke: item.ke };
  });
  await tandaiKontrakWeb([uid]);
  if (mode === 'tambah' || jenis === 'Tetap') await tutupEvaluasi(uid, jenis === 'Tetap' ? 'tetap' : 'perpanjang', oleh, olehNama, jenis === 'Tetap' ? 'Diangkat karyawan tetap' : 'Kontrak ke-' + hasil.ke + ' s.d. ' + selesai);
  if (d.kabari === true) await db.collection('karyawanNotif').add({ karyawanUid: uid, isRead: false, createdAt: admin.firestore.FieldValue.serverTimestamp(), title: jenis === 'Tetap' ? 'Selamat, kamu karyawan tetap' : 'Kontrak kerja diperbarui', body: jenis === 'Tetap' ? 'Status kepegawaianmu sekarang karyawan tetap mulai ' + tglPanjang(mulai) + '.' : 'Kontrak ke-' + hasil.ke + ': ' + tglPanjang(mulai) + ' – ' + tglPanjang(selesai) + '.', link: 'profil' });
  await denyut('karyawan', 'kontrak');
  return Object.assign({ ok: true }, hasil);
});

// monitoring kontrak: karyawan aktif non-tetap yang kontraknya berakhir ≤ N hari (termasuk yang sudah lewat), + evaluasi & rencana keluar
exports.kontrakMonitor = onCall({ memory: '512MiB' }, async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const d = req.data || {}, hari = Math.max(7, Math.min(180, Math.round(Number(d.hari) || 60)));
  const hariIni = tanggalJkt(new Date()), batas = tanggalJkt(new Date(Date.now() + hari * 864e5)), dari = tanggalJkt(new Date(Date.now() - 365 * 864e5));
  const [sh, se] = await Promise.all([db.collection('karyawanHR').where('kontrakSelesai', '>=', dari).where('kontrakSelesai', '<=', batas).get(), db.collection('evaluasiKontrak').where('status', 'in', ['menunggu', 'dinilai', 'selesai']).get()]);
  const ev = {}; se.forEach((x) => { const v = x.data(); if (v.status === 'selesai' && Date.now() - msDari(v.keputusan && v.keputusan.pada) > 120 * 864e5) return; const cur = ev[v.uid]; if (!cur || msDari(v.diminta && v.diminta.pada) > msDari(cur.diminta && cur.diminta.pada)) ev[v.uid] = Object.assign({ id: x.id }, v); });
  const kand = sh.docs.filter((x) => !/tetap/i.test(x.get('kontrakJenis') || ''));
  const kw = {}; for (let i = 0; i < kand.length; i += 300) (await db.getAll(...kand.slice(i, i + 300).map((x) => db.doc('karyawan/' + x.id)))).forEach((k) => { if (k.exists) kw[k.id] = k.data(); });
  const daftar = [];
  kand.forEach((x) => { const h = x.data(), k = kw[x.id]; if (!k || k.isDummy || k.approvalStatus !== 'approved' || k.active === false) return;
    const e = ev[x.id], sisa = Math.round((Date.parse(h.kontrakSelesai + 'T00:00:00Z') - Date.parse(hariIni + 'T00:00:00Z')) / 864e5);
    daftar.push({ uid: x.id, nama: k.namaLengkap || '', nip: k.nomorPegawai || '', outlet: k.outlet || '', divisi: h.divisi || k.divisi || '', subDivisi: h.subDivisi || k.subDivisi || '', posisi: k.posisi || '',
      jenis: h.kontrakJenis || '', ke: h.kontrakKe || (h.riwayatKontrak || []).length || 0, mulai: h.kontrakMulai || '', selesai: h.kontrakSelesai, sisa, tanggalMasuk: h.tanggalMasuk || '', dariWeb: h.kontrakDariWeb === true,
      rencanaKeluar: k.rencanaKeluar || null, evaluasi: e ? { id: e.id, status: e.status, rekomendasi: e.hasil ? e.hasil.rekomendasi : '', rata: e.hasil ? e.hasil.rata : null, keputusan: e.keputusan ? e.keputusan.jenis : '' } : null }); });
  daftar.sort((a, b) => a.selesai.localeCompare(b.selesai));
  return { hariIni, hari, daftar };
});

// ---- evaluasi kontrak
exports.ekAjukan = onCall({ timeoutSeconds: 120 }, async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, olehNama = await namaPengguna(oleh);
  const uids = (Array.isArray(d.uids) ? d.uids : []).map(String).filter((u) => /^[\w-]{3,80}$/.test(u)).slice(0, 100), catatan = String(d.catatan || '').trim().slice(0, 300);
  if (!uids.length) throw new HttpsError('invalid-argument', 'Pilih karyawan dulu.');
  const buka = await db.collection('evaluasiKontrak').where('status', 'in', ['menunggu', 'dinilai']).get(), sudah = new Set(buka.docs.map((x) => x.get('uid')));
  let n = 0; const tanpaAtasan = [], dilewati = [];
  for (const uid of uids) {
    if (sudah.has(uid)) { dilewati.push(uid); continue; }
    const inf = await infoKaryawan(uid); if (!inf) continue; const h = (await db.doc('karyawanHR/' + uid).get()).data() || {};
    const atasan = await atasanDari(uid); if (!atasan.length) tanpaAtasan.push(inf.nama);
    await db.collection('evaluasiKontrak').add({ uid, nama: inf.nama, nip: inf.nip || '', outlet: inf.outlet || '', divisi: inf.divisi || '', subDivisi: inf.subDivisi || '', posisi: inf.posisi || '',
      kontrakKe: h.kontrakKe || 0, kontrakMulai: h.kontrakMulai || '', kontrakSelesai: h.kontrakSelesai || '', kontrakJenis: h.kontrakJenis || '', tanggalMasuk: h.tanggalMasuk || '',
      atasanUids: atasan, status: 'menunggu', catatanHRD: catatan, diminta: { oleh, olehNama, pada: Date.now() } });
    if (atasan.length) { const b = db.batch(), now = admin.firestore.FieldValue.serverTimestamp();
      atasan.forEach((a) => b.set(db.collection('karyawanNotif').doc(), { karyawanUid: a, isRead: false, createdAt: now, title: 'Evaluasi kontrak: ' + inf.nama, body: 'Kontrak ' + inf.nama + ' berakhir ' + (h.kontrakSelesai ? tglPanjang(h.kontrakSelesai) : '-') + '. HRD minta penilaianmu: perpanjang, angkat tetap, atau tidak diperpanjang.' + (catatan ? ' Catatan HRD: ' + catatan : ''), link: 'evaluasi' }));
      await b.commit(); }
    n++;
  }
  await denyut('kontrak');
  return { ok: true, n, dilewati: dilewati.length, tanpaAtasan };
});
const ringkasEval = (x) => { const v = x.data(); return { id: x.id, uid: v.uid, nama: v.nama, nip: v.nip || '', outlet: v.outlet || '', divisi: v.divisi || '', subDivisi: v.subDivisi || '', posisi: v.posisi || '', kontrakKe: v.kontrakKe || 0, kontrakMulai: v.kontrakMulai || '', kontrakSelesai: v.kontrakSelesai || '', kontrakJenis: v.kontrakJenis || '', tanggalMasuk: v.tanggalMasuk || '',
  status: v.status, catatanHRD: v.catatanHRD || '', diminta: v.diminta ? { olehNama: v.diminta.olehNama, pada: msDari(v.diminta.pada) } : null, hasil: v.hasil || null, keputusan: v.keputusan || null, nAtasan: (v.atasanUids || []).length }; };
exports.ekSaya = onCall(async (req) => {
  const uid = butuhLogin(req); const s = await db.collection('evaluasiKontrak').where('atasanUids', 'array-contains', uid).get();
  const L = s.docs.map(ringkasEval).filter((x) => x.status === 'menunggu' || ((x.status === 'dinilai' || x.status === 'selesai') && Date.now() - ((x.hasil && x.hasil.pada) || 0) < 45 * 864e5));
  L.sort((a, b) => (a.status === 'menunggu' ? 0 : 1) - (b.status === 'menunggu' ? 0 : 1) || a.kontrakSelesai.localeCompare(b.kontrakSelesai));
  return { daftar: L, aspek: ASPEK_EVAL, rekom: REKOM_EVAL };
});
exports.ekIsi = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, ref = db.doc('evaluasiKontrak/' + String(d.id || '').slice(0, 40));
  const rekom = Object.keys(REKOM_EVAL).includes(d.rekomendasi) ? d.rekomendasi : '', catatan = String(d.catatan || '').trim().slice(0, 800), durasi = Math.max(0, Math.min(24, Math.round(Number(d.durasiBulan) || 0)));
  const aspek = {}; for (const [k, lbl] of ASPEK_EVAL) { const v = Math.round(Number((d.aspek || {})[k])); if (!(v >= 1 && v <= 5)) throw new HttpsError('invalid-argument', 'Beri nilai 1–5 untuk ' + lbl + '.'); aspek[k] = v; }
  if (!rekom) throw new HttpsError('invalid-argument', 'Pilih rekomendasi.');
  if (rekom === 'perpanjang' && !durasi) throw new HttpsError('invalid-argument', 'Isi usulan lama perpanjangan (bulan).');
  if (catatan.length < 10) throw new HttpsError('invalid-argument', 'Tulis catatan singkat alasannya (min. 10 huruf).');
  const nama = await namaPengguna(uid);
  const nm = await db.runTransaction(async (t) => { const s = await t.get(ref); if (!s.exists) throw new HttpsError('not-found', 'Evaluasi tidak ditemukan.'); const v = s.data();
    if (!(v.atasanUids || []).includes(uid)) throw new HttpsError('permission-denied', 'Evaluasi ini bukan untuk timmu.');
    if (v.status !== 'menunggu' && v.status !== 'dinilai') throw new HttpsError('failed-precondition', 'Evaluasi ini sudah diputuskan HRD.');
    const rata = Math.round(Object.values(aspek).reduce((a, b) => a + b, 0) / ASPEK_EVAL.length * 100) / 100;
    t.update(ref, { status: 'dinilai', hasil: { aspek, rata, rekomendasi: rekom, durasiBulan: rekom === 'perpanjang' ? durasi : 0, catatan, olehUid: uid, olehNama: nama, pada: Date.now() } }); return v.nama; });
  await denyut('kontrak');
  return { ok: true, nama: nm };
});
exports.ekHRD = onCall({ memory: '512MiB' }, async (req) => {
  await pastikanIzin(req, 'lihatKaryawan');
  const s = await db.collection('evaluasiKontrak').where('status', 'in', ['menunggu', 'dinilai', 'selesai']).get();
  const L = s.docs.map(ringkasEval).filter((x) => x.status !== 'selesai' || Date.now() - msDari(x.keputusan && x.keputusan.pada) < 90 * 864e5);
  L.sort((a, b) => ({ dinilai: 0, menunggu: 1, selesai: 2 }[a.status] - { dinilai: 0, menunggu: 1, selesai: 2 }[b.status]) || a.kontrakSelesai.localeCompare(b.kontrakSelesai));
  return { daftar: L, aspek: ASPEK_EVAL, rekom: REKOM_EVAL };
});
exports.ekBatal = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), ref = db.doc('evaluasiKontrak/' + String((req.data || {}).id || '').slice(0, 40)), s = await ref.get();
  if (!s.exists || !['menunggu', 'dinilai'].includes(s.get('status'))) throw new HttpsError('failed-precondition', 'Evaluasi sudah tidak aktif.');
  await ref.update({ status: 'batal', keputusan: { jenis: 'batal', oleh, olehNama: await namaPengguna(oleh), pada: Date.now() } }); await denyut('kontrak'); return { ok: true };
});

// ---- keluar terjadwal: nonaktif otomatis sehari sesudah hari terakhir kerja
async function nonaktifkanTerjadwal(paksaUid) {
  const hariIni = tanggalJkt(new Date()); let q = db.collection('karyawan').where('rencanaKeluar.tanggal', '<', hariIni); const s = await q.get();
  const ids = {}, b = db.batch(), now = admin.firestore.FieldValue.serverTimestamp(); let n = 0;
  s.forEach((x) => { const v = x.data(); if (v.active === false || (paksaUid && x.id !== paksaUid)) return; const r = v.rencanaKeluar || {};
    b.set(x.ref, { active: false, statusManual: 'nonaktif', statusManualOleh: r.oleh || 'sistem', statusManualPada: now, statusManualAlasan: r.alasan || 'Keluar', statusManualTanggal: r.tanggal, rencanaKeluar: admin.firestore.FieldValue.delete(), keluarSelesai: r, updatedAt: now }, { merge: true }); ids[x.id] = false; n++; });
  if (n) { await b.commit(); await db.doc('settings/karyawanStatusManual').set({ ids, updatedAt: now }, { merge: true }); await denyut('karyawan', 'kontrak'); }
  return n;
}
exports.keluarTerjadwal = onSchedule({ schedule: '20 0 * * *', timeZone: 'Asia/Jakarta', timeoutSeconds: 120 }, async () => { const n = await nonaktifkanTerjadwal(); console.log('keluarTerjadwal', n); });

// ---- exit interview
async function statusExit(uid) {
  const [k, h] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get()]); if (!k.exists) return null;
  const v = k.data(), hr = h.exists ? h.data() : {}, r = v.rencanaKeluar || null, hariIni = tanggalJkt(new Date());
  const tanggal = (r && r.tanggal) || v.statusManualTanggal || '', alasan = (r && r.alasan) || v.statusManualAlasan || '';
  const wajib = v.exitWajib === true && !v.exitSelesai;
  return { wajib, selesai: !!v.exitSelesai, nonaktif: v.active === false, nama: v.namaLengkap || '', posisi: v.posisi || hr.posisi || '', divisi: hr.divisi || v.divisi || '', outlet: v.outlet || '', nip: v.nomorPegawai || '',
    tanggalMasuk: hr.tanggalMasuk || '', tanggalKeluar: tanggal, alasan, statusAwal: STATUS_EXIT[alasan] || (/kontrak/i.test(alasan) ? 'Kontrak Berakhir' : ''), lamaKerja: lamaKerjaTeks(hr.tanggalMasuk, tanggal),
    hariTerakhir: !!(r && r.tanggal === hariIni), lewat: !!(tanggal && tanggal < hariIni) || v.active === false, hariIni };
}
exports.exitSaya = onCall(async (req) => { const uid = butuhLogin(req), st = await statusExit(uid); if (!st) return { wajib: false }; return Object.assign(st, { pertanyaan: st.wajib ? EXIT_Q : [] }); });
exports.exitKirim = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, st = await statusExit(uid);
  if (!st || !st.wajib) throw new HttpsError('failed-precondition', 'Exit interview tidak diperlukan atau sudah terkirim.');
  const j = d.jawaban || {}, out = {};
  for (const q of EXIT_Q) { if (!q.id) continue; if (q.jika && j[q.jika[0]] !== q.jika[1]) continue; let v = j[q.id];
    if (q.t === 'centang') { v = (Array.isArray(v) ? v : []).map((x) => String(x).trim().slice(0, 120)).filter(Boolean).slice(0, 15); if (!v.length) throw new HttpsError('invalid-argument', 'Lengkapi: ' + q.judul); if (!q.lain && v.some((x) => !q.opsi.includes(x))) throw new HttpsError('invalid-argument', 'Pilihan tidak valid.'); }
    else if (q.t === 'tanggal') { v = String(v || ''); if (!TGL_RE.test(v)) throw new HttpsError('invalid-argument', 'Lengkapi: ' + q.judul); }
    else { v = String(v || '').trim().slice(0, q.t === 'paragraf' ? 1500 : 120); if (!v || (q.t === 'paragraf' && v.length < 3)) throw new HttpsError('invalid-argument', 'Lengkapi: ' + q.judul); if (q.t === 'pilihan' && !q.lain && !q.opsi.includes(v)) throw new HttpsError('invalid-argument', 'Pilihan tidak valid.'); }
    out[q.id] = v; }
  const a = d.aset || {}, tidakAda = a.tidakAda === true, aset = tidakAda ? [] : (Array.isArray(a.daftar) ? a.daftar : []).map((x) => ({ nama: String((x && x.nama) || '').trim().slice(0, 120), ket: String((x && x.ket) || '').trim().slice(0, 200), kembali: false })).filter((x) => x.nama).slice(0, 30);
  if (!tidakAda && !aset.length) throw new HttpsError('invalid-argument', 'Isi aset perusahaan yang masih kamu bawa, atau centang "Tidak ada aset yang saya bawa".');
  const id = uid + '_' + (st.tanggalKeluar || st.hariIni);
  await db.doc('exitInterview/' + id).set({ uid, nama: st.nama, nip: st.nip, posisi: st.posisi, divisi: st.divisi, outlet: st.outlet, tanggalMasuk: st.tanggalMasuk, tanggalKeluar: st.tanggalKeluar || out.tanggalBerakhir, alasanHRD: st.alasan,
    lamaKerja: st.lamaKerja, jawaban: out, aset, tidakAdaAset: tidakAda, dikirim: Date.now() });
  await db.doc('karyawan/' + uid).set({ exitSelesai: Date.now() }, { merge: true });
  await denyut('kontrak');
  return { ok: true };
});
exports.exitHRD = onCall({ memory: '512MiB' }, async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const d = req.data || {};
  const dari = TGL_RE.test(d.dari || '') ? d.dari : tanggalJkt(new Date(Date.now() - 365 * 864e5)), sampai = TGL_RE.test(d.sampai || '') ? d.sampai : '9999-12-31';
  const [s, w] = await Promise.all([db.collection('exitInterview').get(), db.collection('karyawan').where('exitWajib', '==', true).get()]);
  const isi = s.docs.map((x) => Object.assign({ id: x.id }, x.data())).filter((x) => (x.tanggalKeluar || '') >= dari && (x.tanggalKeluar || '') <= sampai).sort((a, b) => (b.tanggalKeluar || '').localeCompare(a.tanggalKeluar || ''));
  const belum = w.docs.filter((x) => !x.get('exitSelesai')).map((x) => { const v = x.data(), r = v.rencanaKeluar || {}; return { uid: x.id, nama: v.namaLengkap || '', outlet: v.outlet || '', divisi: v.divisi || '', tanggalKeluar: r.tanggal || v.statusManualTanggal || '', alasan: r.alasan || v.statusManualAlasan || '', nonaktif: v.active === false }; })
    .sort((a, b) => (a.tanggalKeluar || '').localeCompare(b.tanggalKeluar || ''));
  return { dari, sampai, isi, belum, pertanyaan: EXIT_Q };
});
exports.exitAset = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, ref = db.doc('exitInterview/' + String(d.id || '').slice(0, 120)), i = Math.round(Number(d.idx));
  const nama = await namaPengguna(oleh);
  await db.runTransaction(async (t) => { const s = await t.get(ref); if (!s.exists) throw new HttpsError('not-found', 'Data tidak ditemukan.'); const aset = (s.get('aset') || []).slice(); if (!aset[i]) throw new HttpsError('invalid-argument', 'Aset tidak ditemukan.');
    aset[i] = Object.assign({}, aset[i], d.kembali === true ? { kembali: true, kembaliPada: Date.now(), kembaliOleh: nama } : { kembali: false, kembaliPada: null, kembaliOleh: '' }); t.update(ref, { aset }); });
  await denyut('kontrak'); return { ok: true };
});

// ---- daftar karyawan keluar (untuk nonaktif BPJS) + turnover
async function dataKeluarSemua() {
  const [sk, sh] = await Promise.all([db.collection('karyawan').get(), db.collection('karyawanHR').select('tanggalMasuk', 'tanggalKeluar', 'statusTermination', 'alasanKeluar', 'divisi', 'subDivisi', 'bpjsTk', 'bpjsNonaktif', 'kontrakJenis').get()]);
  const hr = {}; sh.forEach((x) => { hr[x.id] = x.data(); });
  const L = [];
  sk.forEach((x) => { const v = x.data(); if (v.isDummy || v.approvalStatus !== 'approved') return; const h = hr[x.id] || {}, r = v.rencanaKeluar || null;
    const keluar = v.active === false ? (v.statusManualTanggal || (TGL_RE.test(h.tanggalKeluar || '') ? h.tanggalKeluar : '')) : (r && r.tanggal) || '';
    const alasan = v.active === false ? (v.statusManualAlasan || h.statusTermination || h.alasanKeluar || '') : (r && r.alasan) || '';
    L.push({ uid: x.id, nama: v.namaLengkap || '', nip: v.nomorPegawai || '', outlet: v.outlet || '', divisi: h.divisi || v.divisi || '', subDivisi: h.subDivisi || v.subDivisi || '', posisi: v.posisi || '',
      aktif: v.active !== false, terjadwal: v.active !== false && !!(r && r.tanggal), tanggalMasuk: TGL_RE.test(h.tanggalMasuk || '') ? h.tanggalMasuk : '', keluar, alasan,
      sumber: v.active === false ? (v.statusManualTanggal || v.statusManualAlasan ? 'web' : 'sheet') : r ? 'terjadwal' : '', bpjsTk: h.bpjsTk || '', bpjsNonaktif: h.bpjsNonaktif || null,
      exit: v.exitSelesai ? 'sudah' : v.exitWajib ? 'belum' : '' }); });
  return L;
}
const kelompokAlasan = (a) => { const s = String(a || '').toLowerCase(); if (!s) return 'Tidak tercatat'; if (/resign|undur/.test(s)) return 'Resign'; if (/kontrak|habis|tidak diperpanjang|end of contract/.test(s)) return 'Kontrak tidak diperpanjang'; if (/berhenti|phk|pecat|terminat/.test(s)) return 'Diberhentikan'; return 'Lainnya'; };
exports.keluarDaftar = onCall({ memory: '512MiB', timeoutSeconds: 120 }, async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const d = req.data || {};
  const dari = TGL_RE.test(d.dari || '') ? d.dari : '0000', sampai = TGL_RE.test(d.sampai || '') ? d.sampai : '9999';
  const L = (await dataKeluarSemua()).filter((x) => (!x.aktif || x.terjadwal) && (d.tanpaTanggal ? !x.keluar : (x.keluar >= dari && x.keluar <= sampai)));
  L.forEach((x) => { x.kelompok = kelompokAlasan(x.alasan); }); L.sort((a, b) => (b.keluar || '').localeCompare(a.keluar || '') || a.nama.localeCompare(b.nama));
  return { daftar: L };
});
exports.keluarUbah = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, uid = String(d.uid || ''); if (!/^[\w-]{3,80}$/.test(uid)) throw new HttpsError('invalid-argument', 'Karyawan tidak valid.');
  const k = await db.doc('karyawan/' + uid).get(); if (!k.exists) throw new HttpsError('not-found', 'Karyawan tidak ditemukan.');
  const tgl = TGL_RE.test(d.tanggal || '') ? d.tanggal : '', alasan = String(d.alasan || '').trim().slice(0, 200); if (!tgl) throw new HttpsError('invalid-argument', 'Isi tanggal terakhir kerja.');
  if (k.get('active') === false) await k.ref.set({ statusManualTanggal: tgl, statusManualAlasan: alasan || k.get('statusManualAlasan') || '', statusManualOleh: oleh, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  else if (k.get('rencanaKeluar')) await k.ref.set({ rencanaKeluar: Object.assign({}, k.get('rencanaKeluar'), { tanggal: tgl, alasan: alasan || k.get('rencanaKeluar').alasan }) }, { merge: true });
  else throw new HttpsError('failed-precondition', 'Karyawan ini masih aktif tanpa rencana keluar.');
  await denyut('karyawan', 'kontrak'); return { ok: true };
});
exports.keluarBpjs = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, nama = await namaPengguna(oleh);
  const uids = (Array.isArray(d.uids) ? d.uids : []).map(String).filter((u) => /^[\w-]{3,80}$/.test(u)).slice(0, 300); if (!uids.length) throw new HttpsError('invalid-argument', 'Pilih karyawan dulu.');
  const b = db.batch(); uids.forEach((u) => b.set(db.doc('karyawanHR/' + u), { bpjsNonaktif: d.sudah === false ? admin.firestore.FieldValue.delete() : { pada: Date.now(), oleh: nama } }, { merge: true })); await b.commit();
  await denyut('kontrak'); return { ok: true, n: uids.length };
});
exports.turnover = onCall({ memory: '512MiB', timeoutSeconds: 120 }, async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); return hitungTurnover((req.data || {}).tahun);
});
async function hitungTurnover(tahun) {
  const hariIni = tanggalJkt(new Date()), th = Math.max(2023, Math.min(Number(hariIni.slice(0, 4)), Math.round(Number(tahun) || Number(hariIni.slice(0, 4)))));
  const L = await dataKeluarSemua(), bulan = [], tanpaTgl = L.filter((x) => !x.aktif && !x.keluar).length;
  // aktif pada tanggal t: sudah masuk (atau tanggal masuk tidak tercatat) dan belum keluar sebelum t. Nonaktif tanpa tanggal keluar tidak dihitung.
  const aktifPada = (t) => L.filter((x) => (!x.tanggalMasuk || x.tanggalMasuk <= t) && (x.aktif && !x.terjadwal ? true : x.keluar ? x.keluar >= t : false)).length;
  const blnAkhir = th < Number(hariIni.slice(0, 4)) ? 12 : Number(hariIni.slice(5, 7));
  for (let m = 1; m <= blnAkhir; m++) {
    const p = th + '-' + String(m).padStart(2, '0'), awal = p + '-01', akhirBln = new Date(Date.UTC(th, m, 0)).toISOString().slice(0, 10), akhir = akhirBln < hariIni ? akhirBln : hariIni;
    const keluar = L.filter((x) => x.keluar && x.keluar >= awal && x.keluar <= akhir && !x.terjadwal), masuk = L.filter((x) => x.tanggalMasuk >= awal && x.tanggalMasuk <= akhir);
    const hcA = aktifPada(awal), hcB = aktifPada(akhir), rata = (hcA + hcB) / 2;
    bulan.push({ periode: p, hcAwal: hcA, hcAkhir: hcB, masuk: masuk.length, keluar: keluar.length, persen: rata ? Math.round(keluar.length / rata * 1000) / 10 : 0,
      orang: keluar.map((x) => ({ uid: x.uid, nama: x.nama, divisi: x.divisi, subDivisi: x.subDivisi, outlet: x.outlet, keluar: x.keluar, alasan: x.alasan, kelompok: kelompokAlasan(x.alasan), lama: lamaKerjaTeks(x.tanggalMasuk, x.keluar) })) });
  }
  const totalKeluar = bulan.reduce((s, b) => s + b.keluar, 0), rataHc = bulan.length ? bulan.reduce((s, b) => s + (b.hcAwal + b.hcAkhir) / 2, 0) / bulan.length : 0;
  const terjadwal = L.filter((x) => x.terjadwal).map((x) => ({ uid: x.uid, nama: x.nama, divisi: x.divisi, keluar: x.keluar, alasan: x.alasan }));
  return { tahun: th, hariIni, bulan, totalKeluar, persenTahun: rataHc ? Math.round(totalKeluar / rataHc * 1000) / 10 : 0, rataHeadcount: Math.round(rataHc), aktifSekarang: L.filter((x) => x.aktif).length, tanpaTanggal: tanpaTgl, terjadwal };
}

// ================================================================ RINGKASAN HRD (12 Des 2026)
// Satu panggilan untuk tab Ringkasan. Bagian berat (tren 14 hari, absen web, kontrak, turnover, payroll, kalender) dihitung
// paling sering 30 menit sekali dan dipakai bersama semua akun HRD (cacheHRD/ringkasan); antrean tindakan selalu terbaru (count() ≈ 1 read).
function periodePayrollPada(t, tMulai) { const bln = t.slice(0, 7), y = +t.slice(0, 4), m = +t.slice(5, 7);
  const R = rentangPayroll(bln, tMulai); if (t >= R.dari && t <= R.sampai) return { periode: bln, ...R };
  const nx = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); return { periode: nx, ...rentangPayroll(nx, tMulai) }; }
async function ringkasanBerat() {
  const hariIni = tanggalJkt(new Date()), dari14 = tanggalJkt(new Date(Date.now() - 13 * 864e5));
  const [sk, sh] = await Promise.all([db.collection('karyawan').where('approvalStatus', '==', 'approved').get(),
    db.collection('karyawanHR').select('divisi', 'subDivisi', 'strukturalLevel').get()]);
  const hr = {}; sh.forEach((x) => { hr[x.id] = x.data(); });
  const anggota = [], grupUid = {};
  sk.forEach((x) => { const v = x.data(), h = hr[x.id] || {}; if (v.isDummy || v.active === false) return;
    grupUid[x.id] = grupKerja(v, h); anggota.push({ uid: x.id, outlet: v.outlet || '', divisi: h.divisi || v.divisi || '' }); });
  const perGrup = {}; GRUP_KERJA.forEach((g) => { perGrup[g] = { aktif: 0, pakaiWeb: 0 }; });
  const [dis, tv, kal] = await Promise.all([
    anggota.length ? hitungDisiplin(anggota, dari14, hariIni) : { per: {}, harian: [] },
    hitungTurnover().catch(() => null),
    db.collection('kalenderKerja').where(admin.firestore.FieldPath.documentId(), '>=', hariIni).orderBy(admin.firestore.FieldPath.documentId()).limit(3).get().catch(() => null),
  ]);
  anggota.forEach((a) => { const g = perGrup[grupUid[a.uid]]; if (!g) return; g.aktif++; const o = (dis.per || {})[a.uid]; if (o && o.mulaiAbsen) g.pakaiWeb++; });
  const peta = {}; (dis.harian || []).forEach((h) => { peta[h.tgl] = h; });
  const tren = []; for (let i = 0; i < 14; i++) { const t = tanggalJkt(new Date(Date.now() - (13 - i) * 864e5)); tren.push(peta[t] || { tgl: t, hadir: 0, telat: 0, alpha: 0, cuti: 0, libur: 0, kec: 0, belumWeb: 0 }); }
  const A = await aturanPayroll().catch(() => ({ periode: {} })), P = periodePayrollPada(hariIni, (A.periode || {}).tanggalMulai), periode = P.periode;
  const [pr, nFinal, nSlip] = await Promise.all([db.doc('payrollRingkas/' + periode).get(),
    db.collection('payroll').where('periode', '==', periode).where('status', '==', 'final').count().get().then((x) => x.data().count).catch(() => 0),
    db.collection('payroll').where('periode', '==', periode).count().get().then((x) => x.data().count).catch(() => 0)]);
  const prv = pr.exists ? pr.data() : {};
  return { pada: Date.now(), hariIni, aktif: anggota.length, perGrup, tren,
    turnover: tv ? { tahun: tv.tahun, persenTahun: tv.persenTahun, totalKeluar: tv.totalKeluar, terjadwal: (tv.terjadwal || []).length, bulan: (tv.bulan || []).map((b) => ({ periode: b.periode, persen: b.persen, keluar: b.keluar, masuk: b.masuk })) } : null,
    payroll: { periode, dari: P.dari, sampai: P.sampai, dihitung: prv.dihitung || 0, sumber: prv.sumber || '', dihitungPada: prv.pada && prv.pada.toMillis ? prv.pada.toMillis() : 0, slip: nSlip, final: nFinal },
    kalender: kal ? kal.docs.map((x) => ({ tanggal: x.id, nama: x.get('nama') || '' })) : [] };
}
async function ringkasanAntrean() {
  const n = (q) => q.count().get().then((x) => x.data().count).catch(() => 0);
  const C = db.collection.bind(db);
  const [cuti, lembur, pendaftar, cutiA, cutiV, lemburA, lemburV, izin, izinA, izinV, wajah, wajahAbsen, surat, aspirasi, evMenunggu, evDinilai] = await Promise.all([
    n(C('cuti').where('status', '==', 'pending')), n(C('lembur').where('status', '==', 'pending')), n(C('karyawan').where('approvalStatus', '==', 'pending')),
    n(C('cuti').where('status', '==', 'approved')), n(C('cuti').where('status', '==', 'approved').where('validatedByHRD', '==', true)),
    n(C('lembur').where('status', '==', 'approved')), n(C('lembur').where('status', '==', 'approved').where('validatedByHRD', '==', true)),
    n(C('izin').where('status', '==', 'pending')), n(C('izin').where('status', '==', 'approved')), n(C('izin').where('status', '==', 'approved').where('validatedByHRD', '==', true)),
    n(C('karyawanWajah').where('status', '==', 'menunggu')), n(C('attendance').where('wajahCek', '==', 'menunggu')),
    n(C('pengajuanSurat').where('status', '==', 'menunggu')), n(C('aspirasi').where('status', '==', 'baru')),
    n(C('evaluasiKontrak').where('status', '==', 'menunggu')), n(C('evaluasiKontrak').where('status', '==', 'dinilai'))]);
  return { cuti, lembur, pendaftar, cutiBelumVal: Math.max(0, cutiA - cutiV), lemburBelumVal: Math.max(0, lemburA - lemburV), izin, izinBelumVal: Math.max(0, izinA - izinV),
    wajah, wajahAbsen, surat, aspirasi, evMenunggu, evDinilai };
}
let _ringJalan = null;
exports.ringkasanHRD = onCall({ memory: '512MiB', timeoutSeconds: 120 }, async (req) => {
  const pr = await peranPengguna(req); if (!pr.izin.aksesHrd) throw new HttpsError('permission-denied', 'Khusus HRD.');
  const d = req.data || {}, ref = db.doc('cacheHRD/ringkasan');
  const ambilBerat = async () => { const c = await ref.get(); const lama = c.exists ? c.data() : null;
    if (lama && !d.segarkan && Date.now() - (lama.pada || 0) < 30 * 60e3 && lama.hariIni === tanggalJkt(new Date())) return lama;
    if (!_ringJalan) _ringJalan = ringkasanBerat().then(async (b) => { await ref.set(b); return b; }).finally(() => { _ringJalan = null; });
    return _ringJalan; };
  const [berat, antrean] = await Promise.all([ambilBerat(), ringkasanAntrean()]);
  const hasil = Object.assign({}, berat, { antrean, sekarang: Date.now() });
  if (!pr.izin.kelolaPayroll) delete hasil.payroll;   // status gaji hanya untuk peran payroll
  return hasil;
});

// ================================================================ Lain-lain HRD (#31 aset, #37 WFA, #38 pengumuman & kalender kerja, #39 upah tanggal merah, #40 onboarding) — 11 Des 2026
const GRUP_KERJA = ['office', 'pabrik', 'outlet'];
const GRUP_KERJA_NAMA = { office: 'Office', pabrik: 'Pabrik', outlet: 'Outlet' };
// kelompok kerja untuk pengumuman & kalender: Pabrik (Production/Logistics), Outlet (Outlet Operations), sisanya Office
function grupKerja(kw, hr) {
  const d = (hr && hr.divisi) || (kw && kw.divisi) || '';
  if (['Production', 'Logistics', 'Operasional Pabrik'].includes(d)) return 'pabrik';
  if (d === 'Outlet Operations') return 'outlet';
  return 'office';
}
async function grupKerjaUid(uid) { const [k, h] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get()]); if (!k.exists) return ''; return grupKerja(k.data(), h.exists ? h.data() : {}); }
const rapikanSasaran = (s) => [...new Set((Array.isArray(s) ? s : []).filter((x) => GRUP_KERJA.includes(x)))];

// ---- kalender kerja: hari libur / jam kerja khusus per kelompok (#38, #39)
// kalenderKerja/{tanggal}: { tanggal, nama, aturan: { office:{mode:'libur'|'jam', jamMulai, jamSelesai}, pabrik:{...}, outlet:{...} }, dibayar, versi }
// diterapkan ke dokumen jadwal tanggal itu (source 'web', sheetHashSaatEdit = sidik sel sheet → sinkron sheet tidak menimpa selama selnya tidak berubah).
// Satu dokumen jadwal hanya diterapkan sekali per versi: kalau sesudahnya sel sheet diubah (sheet menang), kalender tidak memaksa lagi.
function ringkasKalender(id, v) { return { tanggal: id, nama: v.nama || '', aturan: v.aturan || {}, dibayar: v.dibayar !== false, catatan: v.catatan || '', olehNama: v.olehNama || '', pada: v.pada || 0, diterapkan: v.diterapkan || null }; }
async function terapkanKalender(tanggal) {
  const [sk, sj, [snapK, snapH]] = await Promise.all([db.doc('kalenderKerja/' + tanggal).get(), db.collection('jadwal').where('tanggal', '==', tanggal).get(), karyawanAktifCache()]);
  const hrMap = {}; snapH.forEach((x) => { hrMap[x.id] = x.data(); }); const kwMap = {}; snapK.forEach((x) => { kwMap[x.id] = x.data(); });
  const K = sk.exists ? sk.data() : null, versi = K ? String(K.versi || '') : '', hasil = { libur: 0, jam: 0, pulih: 0 };
  let b = db.batch(), n = 0; const tulis = async (ref, data) => { b.set(ref, data, { merge: true }); if (++n >= 400) { await b.commit(); b = db.batch(); n = 0; } };
  const hapus = admin.firestore.FieldValue.delete();
  for (const doc of sj.docs) {
    const j = doc.data(), uid = j.karyawanUid || doc.id.split('_')[0], kw = kwMap[uid];
    const g = j.sumber === 'Office' ? 'office' : kw ? grupKerja(kw, hrMap[uid] || {}) : '';
    const a = K && g && K.aturan && K.aturan[g] && K.aturan[g].mode ? K.aturan[g] : null, sudah = j.kalender || null;
    if (!a) {   // kalender dihapus / kelompok ini tidak lagi kena → pulihkan yang dulu diubah kalender
      if (sudah && !sudah.asal) { await tulis(doc.ref, { kalender: hapus }); continue; }
      if (sudah && sudah.asal) {
        const masihKalender = j.source === 'web' && j.libur === !!sudah.hasil.libur && (j.jamMulai || '') === (sudah.hasil.jamMulai || '') && (j.jamSelesai || '') === (sudah.hasil.jamSelesai || '');
        await tulis(doc.ref, masihKalender ? Object.assign({}, sudah.asal, { kalender: hapus, updatedAt: admin.firestore.FieldValue.serverTimestamp() }) : { kalender: hapus });
        if (masihKalender) hasil.pulih++;
      }
      continue;
    }
    if (sudah && sudah.versi === versi) continue;   // sudah pernah diterapkan untuk versi ini
    const asal = sudah && sudah.asal ? sudah.asal : { jamMulai: j.jamMulai || '', jamSelesai: j.jamSelesai || '', libur: !!j.libur, keterangan: j.keterangan || '', source: j.source || 'sheet', sheetHashSaatEdit: j.sheetHashSaatEdit || '' };
    if (j.libur && !(sudah && sudah.asal)) { await tulis(doc.ref, { kalender: { versi, nama: K.nama, asal: null, hasil: { libur: true } } }); continue; }   // memang libur: tidak diubah
    const hasilJ = a.mode === 'libur' ? { libur: true, jamMulai: '', jamSelesai: '' } : { libur: false, jamMulai: a.jamMulai, jamSelesai: a.jamSelesai };
    await tulis(doc.ref, Object.assign({}, hasilJ, { keterangan: (a.mode === 'libur' ? 'Libur: ' : 'Jam khusus: ') + K.nama, source: 'web', sheetHashSaatEdit: j.source === 'sheet' ? capJadwal(j) : (j.sheetHashSaatEdit || ''),
      kalender: { versi, nama: K.nama, dibayar: a.mode === 'libur' && g === 'office' && K.dibayar !== false, asal, hasil: hasilJ }, updatedAt: admin.firestore.FieldValue.serverTimestamp() }));
    hasil[a.mode === 'libur' ? 'libur' : 'jam']++;
  }
  if (n) await b.commit();
  if (K) await sk.ref.set({ diterapkan: { pada: Date.now(), libur: hasil.libur, jam: hasil.jam } }, { merge: true });
  return hasil;
}
exports.kalenderDaftar = onCall(async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const d = req.data || {}, th = /^\d{4}$/.test(String(d.tahun || '')) ? String(d.tahun) : tanggalJkt(new Date()).slice(0, 4);
  const s = await db.collection('kalenderKerja').where(admin.firestore.FieldPath.documentId(), '>=', th + '-01-01').where(admin.firestore.FieldPath.documentId(), '<=', th + '-12-31').get();
  return { tahun: +th, hariIni: tanggalJkt(new Date()), daftar: s.docs.map((x) => ringkasKalender(x.id, x.data())).sort((a, b) => a.tanggal.localeCompare(b.tanggal)) };
});
exports.kalenderSimpan = onCall({ timeoutSeconds: 120 }, async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, tanggal = String(d.tanggal || ''), nama = String(d.nama || '').trim().slice(0, 80);
  if (!YMD.test(tanggal)) throw new HttpsError('invalid-argument', 'Tanggal tidak valid.');
  if (!nama) throw new HttpsError('invalid-argument', 'Isi nama hari libur / acaranya.');
  const aturan = {}; GRUP_KERJA.forEach((g) => { const a = (d.aturan || {})[g] || {}; if (a.mode === 'libur') aturan[g] = { mode: 'libur' };
    else if (a.mode === 'jam') { if (!JAM.test(a.jamMulai || '') || !JAM.test(a.jamSelesai || '')) throw new HttpsError('invalid-argument', 'Isi jam mulai & selesai untuk ' + GRUP_KERJA_NAMA[g] + '.'); aturan[g] = { mode: 'jam', jamMulai: a.jamMulai, jamSelesai: a.jamSelesai }; } });
  if (!Object.keys(aturan).length) throw new HttpsError('invalid-argument', 'Pilih minimal satu kelompok yang libur atau berganti jam kerja.');
  const lama = d.tanggalLama && d.tanggalLama !== tanggal && YMD.test(d.tanggalLama) ? d.tanggalLama : '';
  if (lama) { await db.doc('kalenderKerja/' + lama).delete(); await terapkanKalender(lama); }
  await db.doc('kalenderKerja/' + tanggal).set({ tanggal, nama, aturan, dibayar: d.dibayar !== false, catatan: String(d.catatan || '').trim().slice(0, 300), oleh, olehNama: await namaPengguna(oleh), pada: Date.now(), versi: String(Date.now()) });
  const h = await terapkanKalender(tanggal); await denyut('jadwal');
  return { ok: true, diterapkan: h };
});
exports.kalenderHapus = onCall({ timeoutSeconds: 120 }, async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const tanggal = String((req.data || {}).tanggal || ''); if (!YMD.test(tanggal)) throw new HttpsError('invalid-argument', 'Tanggal tidak valid.');
  await db.doc('kalenderKerja/' + tanggal).delete(); const h = await terapkanKalender(tanggal); await denyut('jadwal'); return { ok: true, dipulihkan: h.pulih };
});
// kalender untuk karyawan (/tim): hari libur & jam khusus yang mengenai kelompoknya, 60 hari ke depan
exports.kalenderSaya = onCall(async (req) => {
  const uid = butuhLogin(req), g = await grupKerjaUid(uid), hariIni = tanggalJkt(new Date()), sampai = tanggalJkt(new Date(Date.now() + 90 * 864e5));
  const s = await db.collection('kalenderKerja').where(admin.firestore.FieldPath.documentId(), '>=', hariIni).where(admin.firestore.FieldPath.documentId(), '<=', sampai).get();
  return { grup: g, daftar: s.docs.map((x) => ringkasKalender(x.id, x.data())).filter((x) => x.aturan[g]).map((x) => ({ tanggal: x.tanggal, nama: x.nama, aturan: x.aturan[g], dibayar: x.dibayar && g === 'office' && x.aturan[g].mode === 'libur' })) };
});
// tiap pagi: terapkan lagi kalender 0–62 hari ke depan untuk jadwal yang baru masuk dari sheet
exports.kalenderHarian = onSchedule({ schedule: '30 0 * * *', timeZone: 'Asia/Jakarta', timeoutSeconds: 300 }, async () => {
  const hariIni = tanggalJkt(new Date()), sampai = tanggalJkt(new Date(Date.now() + 62 * 864e5));
  const s = await db.collection('kalenderKerja').where(admin.firestore.FieldPath.documentId(), '>=', hariIni).where(admin.firestore.FieldPath.documentId(), '<=', sampai).get();
  for (const x of s.docs) { try { await terapkanKalender(x.id); } catch (e) { console.error('kalender', x.id, e.message); } }
  console.log('kalenderHarian', s.size);
});

// ---- aset perusahaan (#31)
const KONDISI_ASET = ['Baik', 'Perlu perbaikan', 'Rusak', 'Hilang'];
function ringkasAset(id, v) { return { id, nama: v.nama || '', kategori: v.kategori || '', kode: v.kode || '', keterangan: v.keterangan || '', kondisi: v.kondisi || 'Baik', jumlah: v.jumlah || 1, lokasi: v.lokasi || '',
  pemegang: v.pemegang || null, riwayat: (v.riwayat || []).slice(-30), dibuat: v.dibuat || 0, diubah: v.diubah || 0 }; }
exports.asetDaftar = onCall(async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const s = await db.collection('aset').get();
  return { daftar: s.docs.map((x) => ringkasAset(x.id, x.data())).sort((a, b) => a.kategori.localeCompare(b.kategori) || a.nama.localeCompare(b.nama)), kondisi: KONDISI_ASET };
});
exports.asetSimpan = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, nama = String(d.nama || '').trim().slice(0, 120);
  if (!nama) throw new HttpsError('invalid-argument', 'Isi nama aset.');
  const data = { nama, kategori: String(d.kategori || '').trim().slice(0, 60) || 'Lainnya', kode: String(d.kode || '').trim().slice(0, 60), keterangan: String(d.keterangan || '').trim().slice(0, 300),
    kondisi: KONDISI_ASET.includes(d.kondisi) ? d.kondisi : 'Baik', jumlah: Math.max(1, Math.min(999, Math.round(Number(d.jumlah) || 1))), lokasi: String(d.lokasi || '').trim().slice(0, 80), diubah: Date.now() };
  if (d.id) { const ref = db.doc('aset/' + String(d.id).slice(0, 40)); if (!(await ref.get()).exists) throw new HttpsError('not-found', 'Aset tidak ditemukan.'); await ref.set(data, { merge: true }); return { ok: true, id: ref.id }; }
  const ref = await db.collection('aset').add(Object.assign(data, { pemegang: null, riwayat: [], dibuat: Date.now(), dibuatOleh: oleh }));
  if (d.serahUid) await serahAset(ref.id, String(d.serahUid), d.serahTanggal, '', oleh);
  return { ok: true, id: ref.id };
});
async function serahAset(id, uid, tanggal, catatan, oleh) {
  const inf = await infoKaryawan(uid); if (!inf) throw new HttpsError('not-found', 'Karyawan tidak ditemukan.'); const olehNama = await namaPengguna(oleh), tgl = YMD.test(tanggal || '') ? tanggal : tanggalJkt(new Date());
  await db.runTransaction(async (t) => { const ref = db.doc('aset/' + id), s = await t.get(ref); if (!s.exists) throw new HttpsError('not-found', 'Aset tidak ditemukan.'); const v = s.data(), riw = (v.riwayat || []).slice(-60);
    if (v.pemegang && v.pemegang.uid === uid) return;
    if (v.pemegang) riw.push({ uid: v.pemegang.uid, nama: v.pemegang.nama, dari: v.pemegang.sejak, sampai: tgl, catatan: 'Dipindah ke ' + inf.nama, oleh: olehNama });
    t.update(ref, { pemegang: { uid, nama: inf.nama, divisi: inf.divisi, outlet: inf.outlet, sejak: tgl, catatan: String(catatan || '').slice(0, 200), oleh: olehNama }, riwayat: riw, diubah: Date.now() }); });
}
exports.asetSerah = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}; if (!/^[\w-]{3,80}$/.test(String(d.uid || ''))) throw new HttpsError('invalid-argument', 'Pilih karyawan.');
  await serahAset(String(d.id || '').slice(0, 40), String(d.uid), d.tanggal, d.catatan, oleh); await denyut('karyawan'); return { ok: true };
});
exports.asetKembali = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, olehNama = await namaPengguna(oleh), tgl = YMD.test(d.tanggal || '') ? d.tanggal : tanggalJkt(new Date());
  await db.runTransaction(async (t) => { const ref = db.doc('aset/' + String(d.id || '').slice(0, 40)), s = await t.get(ref); if (!s.exists) throw new HttpsError('not-found', 'Aset tidak ditemukan.'); const v = s.data();
    if (!v.pemegang) return; const riw = (v.riwayat || []).slice(-60); riw.push({ uid: v.pemegang.uid, nama: v.pemegang.nama, dari: v.pemegang.sejak, sampai: tgl, catatan: String(d.catatan || 'Dikembalikan').slice(0, 200), oleh: olehNama });
    t.update(ref, { pemegang: null, riwayat: riw, kondisi: KONDISI_ASET.includes(d.kondisi) ? d.kondisi : v.kondisi || 'Baik', diubah: Date.now() }); });
  await denyut('karyawan'); return { ok: true };
});
exports.asetHapus = onCall(async (req) => { await pastikanIzin(req, 'ubahKaryawan'); await db.doc('aset/' + String((req.data || {}).id || '').slice(0, 40)).delete(); return { ok: true }; });
async function asetDipegang(uid) { const s = await db.collection('aset').where('pemegang.uid', '==', uid).get(); return s.docs.map((x) => { const v = x.data(); return { id: x.id, nama: v.nama, kategori: v.kategori || '', kode: v.kode || '', jumlah: v.jumlah || 1, kondisi: v.kondisi || 'Baik', sejak: (v.pemegang || {}).sejak || '' }; }); }
exports.asetSaya = onCall(async (req) => ({ daftar: await asetDipegang(butuhLogin(req)) }));
exports.asetKaryawan = onCall(async (req) => { await pastikanIzin(req, 'lihatKaryawan'); return { daftar: await asetDipegang(String((req.data || {}).uid || '').slice(0, 80)) }; });

// ---- WFA: dashboard HRD + laporan kerja (#37)
function ringkasLaporanWfa(x) { const v = x.data(); return { id: x.id, uid: v.karyawanUid, tanggal: v.tanggalWfa || '', status: v.status || 'perlu_lapor', ringkasan: v.ringkasan || '', fileUrl: v.fileUrl || '',
  catatanHRD: v.catatanHRD || '', dinilaiOleh: v.dinilaiOlehNama || '', dinilaiPada: v.dinilaiPada || 0, dikirim: v.dikirimPada || (v.submittedAt && v.submittedAt.toMillis ? v.submittedAt.toMillis() : 0) }; }
async function hariWfa(dari, sampai, uidSaja) {
  const sIz = uidSaja ? await db.collection('izin').where('karyawanUid', '==', uidSaja).get() : await db.collection('izin').where('tanggalMulai', '>=', dari).where('tanggalMulai', '<=', sampai).get();
  const iz = sIz.docs.filter((x) => x.get('kategori') === 'wfa' && (x.get('tanggalMulai') || '') >= dari && (x.get('tanggalMulai') || '') <= sampai);
  const ids = iz.map((x) => x.id), absen = {};
  for (let i = 0; i < ids.length; i += 30) { const s = await db.collection('attendance').where('wfaIzin', 'in', ids.slice(i, i + 30)).get();
    s.forEach((a) => { const v = a.data(), ts = v.createdAt ? v.createdAt.toMillis() : 0, t = tanggalJkt(new Date(ts)), k = v.karyawanUid + '_' + t, o = absen[k] = absen[k] || {};
      if (v.type === 'masuk' && (!o.masuk || ts < o.masuk)) { o.masuk = ts; o.lokasi = v.lokasiRingkas ? (v.lokasiRingkas.teks || '') + (v.lokasiRingkas.dekat ? ' · ' + v.lokasiRingkas.jarakM + ' m dari ' + v.lokasiRingkas.dekat : '') : ''; o.status = v.wfaStatus || ''; }
      if (v.type === 'keluar' && (!o.keluar || ts > o.keluar)) o.keluar = ts; }); }
  const hari = [];
  iz.forEach((x) => { const v = ringkasIzin(x.data(), x.id); let t = v.tanggalMulai; const akhir = v.tanggalSelesai && v.tanggalSelesai >= t ? v.tanggalSelesai : t;
    for (let i = 0; i < 31 && t <= akhir; i++) { if (t >= dari && t <= sampai) hari.push({ id: v.uid + '_' + t, uid: v.uid, tanggal: t, nama: v.nama, outlet: v.outlet, divisi: v.divisi, subDivisi: v.subDivisi, izin: v, absen: absen[v.uid + '_' + t] || null });
      const dd = new Date(t + 'T12:00:00Z'); dd.setUTCDate(dd.getUTCDate() + 1); t = dd.toISOString().slice(0, 10); } });
  return hari;
}
exports.wfaDashboard = onCall({ timeoutSeconds: 120 }, async (req) => {
  await pastikanIzin(req, 'setujuiCuti'); const d = req.data || {}, hariIni = tanggalJkt(new Date());
  const sampai = YMD.test(d.sampai || '') ? d.sampai : hariIni, dari = YMD.test(d.dari || '') ? d.dari : tanggalJkt(new Date(Date.now() - 30 * 864e5));
  const [hari, sl] = await Promise.all([hariWfa(dari, sampai), db.collection('wfaLaporan').where('tanggalWfa', '>=', dari).where('tanggalWfa', '<=', sampai).get()]);
  const lap = {}; sl.forEach((x) => { const r = ringkasLaporanWfa(x), k = r.uid + '_' + r.tanggal; if (!lap[k] || r.status !== 'perlu_lapor') lap[k] = r; });
  hari.forEach((h) => { h.laporan = lap[h.id] || null; });
  hari.sort((a, b) => b.tanggal.localeCompare(a.tanggal) || a.nama.localeCompare(b.nama));
  return { dari, sampai, hariIni, daftar: hari };
});
exports.wfaLaporanNilai = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'setujuiCuti'), d = req.data || {}, setuju = d.status === 'disetujui', catatan = String(d.catatan || '').trim().slice(0, 300);
  if (!setuju && catatan.length < 5) throw new HttpsError('invalid-argument', 'Tulis apa yang perlu diperbaiki (min. 5 huruf).');
  const ref = db.doc('wfaLaporan/' + String(d.id || '').slice(0, 80)), s = await ref.get(); if (!s.exists) throw new HttpsError('not-found', 'Laporan tidak ditemukan.');
  const olehNama = await namaPengguna(oleh); await ref.set({ status: setuju ? 'disetujui' : 'revisi', catatanHRD: catatan, dinilaiOleh: oleh, dinilaiOlehNama: olehNama, dinilaiPada: Date.now() }, { merge: true });
  if (!setuju) await db.collection('karyawanNotif').add({ karyawanUid: s.get('karyawanUid'), isRead: false, createdAt: admin.firestore.FieldValue.serverTimestamp(), title: 'Laporan WFA perlu diperbaiki',
    body: 'Laporan WFA ' + tglPanjang(s.get('tanggalWfa')) + ': ' + catatan, link: 'profil' });
  await denyut('izin'); return { ok: true };
});
// karyawan: hari WFA 45 hari terakhir + laporannya
exports.wfaLaporanSaya = onCall(async (req) => {
  const uid = butuhLogin(req), hariIni = tanggalJkt(new Date()), dari = tanggalJkt(new Date(Date.now() - 45 * 864e5));
  const [hari, sl] = await Promise.all([hariWfa(dari, hariIni, uid), db.collection('wfaLaporan').where('karyawanUid', '==', uid).get()]);
  const lap = {}; sl.forEach((x) => { const r = ringkasLaporanWfa(x), k = r.tanggal; if (!lap[k] || r.status !== 'perlu_lapor') lap[k] = r; });
  return { daftar: hari.filter((h) => h.izin.status !== 'ditolak' && h.absen && h.absen.masuk && h.tanggal <= hariIni && (h.tanggal >= LAPOR_WFA_MULAI || lap[h.tanggal])).map((h) => ({ tanggal: h.tanggal, masuk: h.absen.masuk, keluar: h.absen.keluar || 0, laporan: lap[h.tanggal] || null }))
    .sort((a, b) => b.tanggal.localeCompare(a.tanggal)) };
});
exports.wfaLaporanKirim = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, tanggal = String(d.tanggal || ''), ringkasan = String(d.ringkasan || '').trim().slice(0, 3000);
  if (!YMD.test(tanggal)) throw new HttpsError('invalid-argument', 'Tanggal tidak valid.');
  if (ringkasan.length < 20) throw new HttpsError('invalid-argument', 'Tulis ringkasan pekerjaanmu hari itu (min. 20 huruf).');
  const fileUrl = String(d.fileUrl || ''); if (fileUrl && !fileUrl.startsWith('https://firebasestorage.googleapis.com/') || fileUrl && fileUrl.indexOf('wfa-laporan%2F' + uid + '%2F') < 0) throw new HttpsError('invalid-argument', 'Berkas tidak valid.');
  const ref = db.doc('wfaLaporan/' + uid + '_' + tanggal), s = await ref.get(); if (s.exists && s.get('status') === 'disetujui') throw new HttpsError('failed-precondition', 'Laporan ini sudah disetujui HRD.');
  await ref.set({ karyawanUid: uid, tanggalWfa: tanggal, ringkasan, ...(fileUrl ? { fileUrl } : {}), status: 'submitted', dikirimPada: Date.now(), createdAt: s.exists ? s.get('createdAt') || admin.firestore.FieldValue.serverTimestamp() : admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  await denyut('izin'); return { ok: true };
});

// ---- onboarding perusahaan (HRD) & onboarding divisi (atasan) (#40)
const LAPOR_WFA_MULAI = '2026-12-11';   // laporan WFA lewat web diminta untuk hari WFA mulai tanggal ini
const JENIS_ONB = { perusahaan: 'Onboarding perusahaan', divisi: 'Onboarding divisi' };
async function petaOnboarding(uids) { const out = {}; for (let i = 0; i < uids.length; i += 300) { const refs = uids.slice(i, i + 300).map((u) => db.doc('onboarding/' + u)); if (!refs.length) continue; const s = await db.getAll(...refs); s.forEach((x) => { if (x.exists) out[x.id] = x.data(); }); } return out; }
const ringkasOnb = (v) => { const r = (x) => (x && x.selesai ? { selesai: true, tanggal: x.tanggal || '', olehNama: x.olehNama || '' } : { selesai: false }); return { perusahaan: r((v || {}).perusahaan), divisi: r((v || {}).divisi) }; };
exports.onboardingSet = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, jenis = JENIS_ONB[d.jenis] ? d.jenis : '', target = (Array.isArray(d.uids) ? d.uids : [d.uid]).map(String).filter((u) => /^[\w-]{3,80}$/.test(u)).slice(0, 300);
  if (!jenis || !target.length) throw new HttpsError('invalid-argument', 'Data onboarding tidak lengkap.');
  const p = await peranPengguna(req), hrd = !!p.izin.ubahKaryawan;
  if (jenis === 'perusahaan' && !hrd) throw new HttpsError('permission-denied', 'Onboarding perusahaan hanya bisa dicentang HRD.');
  if (!hrd) { const { anggota } = await timDari(uid), ok = new Set(anggota.map((a) => a.uid)); if (target.some((u) => !ok.has(u))) throw new HttpsError('permission-denied', 'Hanya atasan langsung atau HRD yang bisa mencentang onboarding divisi.'); }
  const nama = await namaPengguna(uid), tgl = YMD.test(d.tanggal || '') ? d.tanggal : tanggalJkt(new Date()), b = db.batch();
  target.forEach((u) => b.set(db.doc('onboarding/' + u), { [jenis]: d.selesai === false ? { selesai: false, olehUid: uid, olehNama: nama, pada: Date.now() } : { selesai: true, tanggal: tgl, olehUid: uid, olehNama: nama, pada: Date.now() } }, { merge: true }));
  await b.commit(); await denyut('karyawan'); return { ok: true, n: target.length };
});
exports.onboardingDaftar = onCall(async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const [snapK, snapH] = await karyawanAktifCache(), hrMap = {}; snapH.forEach((x) => { hrMap[x.id] = x.data(); });
  const L = []; snapK.forEach((x) => { const v = x.data(), h = hrMap[x.id] || {}; if (v.active === false || v.isDummy) return; L.push({ uid: x.id, nama: v.namaLengkap || '', outlet: v.outlet || '', divisi: h.divisi || v.divisi || '', subDivisi: h.subDivisi || v.subDivisi || '', posisi: v.posisi || '' }); });
  const [peta, hr2] = await Promise.all([petaOnboarding(L.map((x) => x.uid)), db.collection('karyawanHR').select('tanggalMasuk').get()]); const masuk = {}; hr2.forEach((x) => { masuk[x.id] = x.get('tanggalMasuk') || ''; });
  L.forEach((x) => { Object.assign(x, ringkasOnb(peta[x.uid])); x.tanggalMasuk = masuk[x.uid] || ''; });
  return { daftar: L.sort((a, b) => b.tanggalMasuk.localeCompare(a.tanggalMasuk) || a.nama.localeCompare(b.nama)) };
});
exports.onboardingTim = onCall(async (req) => {
  const uid = butuhLogin(req), { lingkup, anggota } = await timDari(uid); if (lingkup.kosong) return { atasan: false, daftar: [] };
  const peta = await petaOnboarding(anggota.map((a) => a.uid));
  return { atasan: true, daftar: anggota.map((a) => Object.assign({ uid: a.uid, nama: a.nama, outlet: a.outlet, divisi: a.divisi, subDivisi: a.subDivisi, posisi: a.posisi }, ringkasOnb(peta[a.uid]))).sort((a, b) => a.nama.localeCompare(b.nama)) };
});
exports.onboardingSaya = onCall(async (req) => { const uid = butuhLogin(req), s = await db.doc('onboarding/' + uid).get(); return ringkasOnb(s.exists ? s.data() : {}); });

exports.performaTim = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {};
  const hariIni = tanggalJkt(new Date()), bulan = /^\d{4}-\d{2}$/.test(d.bulan || '') ? d.bulan : hariIni.slice(0, 7);
  const [th, bl] = bulan.split('-').map(Number), akhirBulan = new Date(Date.UTC(th, bl, 0)).toISOString().slice(0, 10), dari = bulan + '-01';
  const { lingkup, anggota } = await timDari(uid);
  if (lingkup.kosong) return { atasan: false };
  const { per, harian } = await hitungDisiplin(anggota, dari, akhirBulan);
  const performa = anggota.map((a) => { const o = Object.assign({}, per[a.uid]); delete o.hr; delete o.spSemua; return o; });
  return { atasan: true, lingkup, bulan, hariIni, harian, anggota: anggota.map((a) => ({ uid: a.uid, nama: a.nama, outlet: a.outlet, divisi: a.divisi, subDivisi: a.subDivisi, posisi: a.posisi, strukturalLevel: a.strukturalLevel, peran: a.peran })), performa };
});

// tren kehadiran harian seluruh karyawan aktif (HRD › Ringkasan)
exports.trenKehadiran = onCall(async (req) => {
  await pastikanIzin(req, 'lihatAbsensi'); const n = Math.max(7, Math.min(31, Math.round(Number((req.data || {}).hari) || 14)));
  const hariIni = tanggalJkt(new Date()), dari = tanggalJkt(new Date(Date.now() - (n - 1) * 864e5));
  const [snapK, snapH] = await karyawanAktifCache();
  const hrMap = {}; snapH.forEach((x) => { hrMap[x.id] = x.data(); });
  const anggota = []; snapK.forEach((x) => { const v = x.data(), h = hrMap[x.id] || {}; if (v.active === false || v.isDummy) return; anggota.push({ uid: x.id, outlet: v.outlet || '', divisi: h.divisi || v.divisi || '' }); });
  const { harian } = await hitungDisiplin(anggota, dari, hariIni);
  const peta = {}; harian.forEach((h) => { peta[h.tgl] = h; });
  const hasil = []; for (let i = 0; i < n; i++) { const t = tanggalJkt(new Date(Date.now() - (n - 1 - i) * 864e5)); hasil.push(peta[t] || { tgl: t, hadir: 0, telat: 0, alpha: 0, cuti: 0, libur: 0, kec: 0, belumWeb: 0 }); }
  return { hariIni, harian: hasil };
});
// ---- log harian: HRD mengecualikan tanggal (semua / outlet / divisi / satu orang) beserta alasannya
async function namaPengguna(uid) { const k = await db.doc('karyawan/' + uid).get(); return (k.exists && k.get('namaLengkap')) || 'HRD'; }
exports.pengecualianDaftar = onCall(async (req) => {
  await pastikanHRD(req); const d = req.data || {};
  const sampai = YMD.test(d.sampai || '') ? d.sampai : tanggalJkt(new Date()), dari = YMD.test(d.dari || '') ? d.dari : tanggalJkt(new Date(Date.now() - 90 * 864e5));
  const s = await db.collection('hariDikecualikan').where('tanggal', '>=', dari).where('tanggal', '<=', sampai).get();
  return s.docs.map((x) => { const v = x.data(); return { id: x.id, tanggal: v.tanggal, jenis: v.jenis, nilai: v.nilai || '', uid: v.uid || '', namaOrang: v.namaOrang || '', alasan: v.alasan || '', oleh: v.olehNama || '', pada: v.pada ? v.pada.toMillis() : 0,
    dibatalkan: !!v.dibatalkan, batalOleh: v.batalOlehNama || '', batalPada: v.batalPada ? v.batalPada.toMillis() : 0, batalAlasan: v.batalAlasan || '' }; })
    .sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.pada - a.pada);
});
exports.pengecualianSimpan = onCall(async (req) => {
  const uid = await pastikanHRD(req), d = req.data || {};
  const dari = String(d.dari || ''), sampai = String(d.sampai || d.dari || ''), jenis = String(d.jenis || '');
  if (!YMD.test(dari) || !YMD.test(sampai) || sampai < dari) throw new HttpsError('invalid-argument', 'Tanggal tidak valid.');
  if ((new Date(sampai) - new Date(dari)) / 864e5 > 30) throw new HttpsError('invalid-argument', 'Maksimal 31 hari sekali simpan.');
  if (!['semua', 'outlet', 'divisi', 'orang'].includes(jenis)) throw new HttpsError('invalid-argument', 'Cakupan tidak dikenal.');
  const alasan = String(d.alasan || '').trim().slice(0, 300); if (alasan.length < 4) throw new HttpsError('invalid-argument', 'Tulis alasannya (mis. gangguan sistem absen, banjir, libur nasional).');
  const nilai = String(d.nilai || '').slice(0, 120); let namaOrang = '';
  if ((jenis === 'outlet' || jenis === 'divisi') && !nilai) throw new HttpsError('invalid-argument', 'Pilih ' + jenis + ' yang dikecualikan.');
  if (jenis === 'orang') { const k = await db.doc('karyawan/' + String(d.uid || '')).get(); if (!k.exists) throw new HttpsError('not-found', 'Karyawan tidak ditemukan.'); namaOrang = k.get('namaLengkap') || ''; }
  const oleh = await namaPengguna(uid), now = admin.firestore.FieldValue.serverTimestamp(), b = db.batch(); let n = 0;
  for (let t = new Date(dari + 'T12:00:00Z'); t <= new Date(sampai + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1)) {
    b.set(db.collection('hariDikecualikan').doc(), { tanggal: t.toISOString().slice(0, 10), jenis, nilai: jenis === 'outlet' || jenis === 'divisi' ? nilai : '', uid: jenis === 'orang' ? String(d.uid) : '', namaOrang, alasan, oleh: uid, olehNama: oleh, pada: now, dibatalkan: false }); n++;
  }
  await b.commit(); return { ok: true, n };
});
exports.pengecualianBatal = onCall(async (req) => {
  const uid = await pastikanHRD(req), d = req.data || {}, ref = db.doc('hariDikecualikan/' + String(d.id || '')), s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'Catatan tidak ditemukan.');
  await ref.set({ dibatalkan: true, batalOleh: uid, batalOlehNama: await namaPengguna(uid), batalPada: admin.firestore.FieldValue.serverTimestamp(), batalAlasan: String(d.alasan || '').slice(0, 200) }, { merge: true });
  return { ok: true };
});

// ---- saran SP: dihitung dari alpha & telat dalam jendela N hari terakhir (aturan bisa diubah HRD di Pengaturan)
const DISIPLIN_BAWAAN = { jendela: 30, alpha: 3, telat: 6, telatMenit: 0, masaBerlakuBulan: 6 };
async function aturanDisiplin() { const s = await db.doc('settings/disiplin').get(); return Object.assign({}, DISIPLIN_BAWAAN, s.exists ? s.data() : {}); }
exports.aturanDisiplin = onCall(async (req) => { await pastikanHRD(req); return aturanDisiplin(); });
exports.simpanAturanDisiplin = onCall(async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const d = req.data || {}, angka = (v, lo, hi, def) => { v = Math.round(Number(v)); return isFinite(v) && v >= lo && v <= hi ? v : def; };
  const a = { jendela: angka(d.jendela, 7, 90, 30), alpha: angka(d.alpha, 1, 20, 3), telat: angka(d.telat, 1, 40, 6), telatMenit: angka(d.telatMenit, 0, 6000, 0), masaBerlakuBulan: angka(d.masaBerlakuBulan, 1, 12, 6) };
  await db.doc('settings/disiplin').set(Object.assign(a, { updatedAt: admin.firestore.FieldValue.serverTimestamp() })); return a;
});
exports.saranSP = onCall(async (req) => {
  await pastikanHRD(req);
  const atur = await aturanDisiplin(), hariIni = tanggalJkt(new Date()), dari = tanggalJkt(new Date(Date.now() - (atur.jendela - 1) * 864e5));
  const [[snapK, snapH], abai] = await Promise.all([karyawanAktifCache(), db.collection('saranSPAbaikan').get()]);
  const hrMap = {}; snapH.forEach((x) => { hrMap[x.id] = x.data(); });
  const abaikan = {}; abai.forEach((x) => { abaikan[x.id] = x.data(); });
  const anggota = [];
  snapK.forEach((x) => { const v = x.data(), h = hrMap[x.id] || {}; if (v.active === false || v.isDummy) return; const lvl = h.strukturalLevel || v.strukturalLevel || 'staff'; if (lvl === 'gm' || v.peran === 'gm') return;
    anggota.push({ uid: x.id, nama: v.namaLengkap || '', outlet: v.outlet || '', divisi: h.divisi || v.divisi || '', subDivisi: h.subDivisi || v.subDivisi || '', posisi: v.posisi || '', strukturalLevel: lvl }); });
  const { per } = await hitungDisiplin(anggota, dari, hariIni);
  const saran = [];
  anggota.forEach((a) => { const o = per[a.uid]; if (!o) return;
    const aktif = o.sp[0] || null, ab = abaikan[a.uid] || null;
    // pelanggaran dihitung sesudah SP aktif terakhir terbit & sesudah saran terakhir diabaikan
    const batas = [aktif && aktif.tanggal, ab && ab.sampai].filter(Boolean).sort().pop() || '';
    const alpha = o.tidakList.filter((x) => x.tgl > batas), telat = o.telatList.filter((x) => x.tgl > batas), menit = telat.reduce((s2, x) => s2 + x.m, 0);
    const alasan = [];
    if (alpha.length >= atur.alpha) alasan.push('Alpha ' + alpha.length + '× (batas ' + atur.alpha + '×)');
    if (telat.length >= atur.telat) alasan.push('Terlambat ' + telat.length + '× (batas ' + atur.telat + '×)');
    if (atur.telatMenit && menit >= atur.telatMenit) alasan.push('Total telat ' + menit + ' menit (batas ' + atur.telatMenit + ')');
    if (!alasan.length) return;
    const ke = aktif ? Math.min(3, aktif.ke + 1) : 1;
    saran.push({ uid: a.uid, nama: a.nama, outlet: a.outlet, divisi: a.divisi, subDivisi: a.subDivisi, posisi: a.posisi, ke, puncak: !!(aktif && aktif.ke >= 3),
      spAktif: aktif, alasan, alpha: alpha.map((x) => x.tgl), telat: telat.map((x) => ({ tgl: x.tgl, m: x.m, jam: x.jam, mulai: x.mulai })), menit,
      bobot: (aktif ? aktif.ke * 10 : 0) + alpha.length * 4 + telat.length }); });
  saran.sort((p, q) => q.bobot - p.bobot);
  return { aturan: atur, dari, sampai: hariIni, saran };
});
exports.abaikanSaranSP = onCall(async (req) => {
  const uid = await pastikanHRD(req), d = req.data || {};
  if (!d.uid) throw new HttpsError('invalid-argument', 'Karyawan belum dipilih.');
  await db.doc('saranSPAbaikan/' + String(d.uid)).set({ sampai: tanggalJkt(new Date()), alasan: String(d.alasan || '').slice(0, 200), oleh: uid, olehNama: await namaPengguna(uid), pada: admin.firestore.FieldValue.serverTimestamp() });
  return { ok: true };
});
// ---------------------------------------------------------------- Aturan jenis cuti (Pengaturan › Jenis cuti)
// Bawaan mengacu pada UU 13/2003 (Pasal 79, 81, 82, 93 ayat 4), UU 6/2023, dan UU 4/2024 (KIA); izin & ibadah = kebijakan perusahaan.
// Semua angka bisa diubah HRD. maks 0 = tanpa batas. per: 'tahun' (kuota per tahun kalender) / 'pengajuan' / 'peristiwa'.
const CUTI_BAWAAN = [
  { id: 'tahunan', nama: 'Cuti Tahunan', kategori: 'tahunan', maks: 12, satuan: 'hari', per: 'tahun', minMasaKerjaBulan: 12, minPengajuanHari: 7, dokumen: '', dibayar: true, gender: '', dasar: 'UU 13/2003 Pasal 79 jo. UU 6/2023', syarat: 'Setelah bekerja 12 bulan terus-menerus. Diajukan paling lambat 7 hari sebelumnya dan disetujui atasan.' },
  { id: 'sakit', nama: 'Sakit', kategori: 'sakit', maks: 0, satuan: 'hari', per: 'pengajuan', minMasaKerjaBulan: 0, minPengajuanHari: 0, dokumen: 'Surat keterangan dokter (SKD)', dibayar: true, gender: '', dasar: 'UU 13/2003 Pasal 93', syarat: 'Wajib melampirkan surat keterangan dokter. Lamanya sesuai SKD. Beri tahu atasan sebelum jam masuk.' },
  { id: 'izin', nama: 'Izin', kategori: 'izin', maks: 2, satuan: 'hari', per: 'pengajuan', minMasaKerjaBulan: 0, minPengajuanHari: 1, dokumen: '', dibayar: false, gender: '', dasar: 'Kebijakan perusahaan', syarat: 'Untuk keperluan pribadi mendesak. Tidak dibayar kecuali disetujui lain. Diajukan paling lambat 1 hari sebelumnya.' },
  { id: 'menikah', nama: 'Cuti Menikah', kategori: 'khusus', maks: 3, satuan: 'hari', per: 'peristiwa', minMasaKerjaBulan: 0, minPengajuanHari: 14, dokumen: 'Undangan atau buku nikah', dibayar: true, gender: '', dasar: 'UU 13/2003 Pasal 93 ayat 4', syarat: 'Untuk pernikahan karyawan sendiri. Diajukan paling lambat 14 hari sebelumnya.' },
  { id: 'nikahanak', nama: 'Menikahkan Anak', kategori: 'khusus', maks: 2, satuan: 'hari', per: 'peristiwa', minMasaKerjaBulan: 0, minPengajuanHari: 7, dokumen: 'Undangan pernikahan', dibayar: true, gender: '', dasar: 'UU 13/2003 Pasal 93 ayat 4', syarat: 'Saat menikahkan anak kandung.' },
  { id: 'khitan', nama: 'Khitan / Baptis Anak', kategori: 'khusus', maks: 2, satuan: 'hari', per: 'peristiwa', minMasaKerjaBulan: 0, minPengajuanHari: 7, dokumen: '', dibayar: true, gender: '', dasar: 'UU 13/2003 Pasal 93 ayat 4', syarat: 'Saat mengkhitankan atau membaptiskan anak.' },
  { id: 'pendamping', nama: 'Istri Melahirkan / Keguguran', kategori: 'khusus', maks: 2, satuan: 'hari', per: 'peristiwa', minMasaKerjaBulan: 0, minPengajuanHari: 0, dokumen: 'Surat keterangan lahir / dokter', dibayar: true, gender: 'L', dasar: 'UU 13/2003 Pasal 93 ayat 4; UU 4/2024', syarat: 'Untuk suami mendampingi istri melahirkan atau keguguran. Dapat ditambah paling lama 3 hari sesuai kesepakatan (UU 4/2024).' },
  { id: 'duka1', nama: 'Duka: Keluarga Inti Meninggal', kategori: 'khusus', maks: 2, satuan: 'hari', per: 'peristiwa', minMasaKerjaBulan: 0, minPengajuanHari: 0, dokumen: '', dibayar: true, gender: '', dasar: 'UU 13/2003 Pasal 93 ayat 4', syarat: 'Suami/istri, orang tua, mertua, anak, atau menantu meninggal dunia.' },
  { id: 'duka2', nama: 'Duka: Anggota Keluarga Serumah', kategori: 'khusus', maks: 1, satuan: 'hari', per: 'peristiwa', minMasaKerjaBulan: 0, minPengajuanHari: 0, dokumen: '', dibayar: true, gender: '', dasar: 'UU 13/2003 Pasal 93 ayat 4', syarat: 'Anggota keluarga dalam satu rumah meninggal dunia.' },
  { id: 'melahirkan', nama: 'Cuti Melahirkan', kategori: 'melahirkan', maks: 3, satuan: 'bulan', per: 'peristiwa', minMasaKerjaBulan: 0, minPengajuanHari: 30, dokumen: 'Surat keterangan dokter / bidan', dibayar: true, gender: 'P', dasar: 'UU 13/2003 Pasal 82; UU 4/2024 (KIA)', syarat: '1,5 bulan sebelum dan 1,5 bulan sesudah melahirkan. Dapat diperpanjang paling lama 3 bulan berikutnya bila ada kondisi khusus dengan surat dokter (UU 4/2024).' },
  { id: 'keguguran', nama: 'Cuti Keguguran', kategori: 'melahirkan', maks: 45, satuan: 'hari', per: 'peristiwa', minMasaKerjaBulan: 0, minPengajuanHari: 0, dokumen: 'Surat keterangan dokter / bidan', dibayar: true, gender: 'P', dasar: 'UU 13/2003 Pasal 82 ayat 2', syarat: 'Istirahat 1,5 bulan atau sesuai surat keterangan dokter / bidan.' },
  { id: 'haid', nama: 'Cuti Haid', kategori: 'haid', maks: 2, satuan: 'hari', per: 'pengajuan', minMasaKerjaBulan: 0, minPengajuanHari: 0, dokumen: '', dibayar: true, gender: 'P', dasar: 'UU 13/2003 Pasal 81', syarat: 'Hari pertama dan kedua haid bila merasakan sakit. Beri tahu atasan.' },
  { id: 'ibadah', nama: 'Ibadah Keagamaan (Haji / Umrah)', kategori: 'khusus', maks: 0, satuan: 'hari', per: 'peristiwa', minMasaKerjaBulan: 12, minPengajuanHari: 30, dokumen: 'Bukti pendaftaran / jadwal keberangkatan', dibayar: true, gender: '', dasar: 'UU 13/2003 Pasal 93; kebijakan perusahaan', syarat: 'Lama sesuai jadwal ibadah. Diajukan paling lambat 30 hari sebelumnya.' },
];
function rapikanJenisCuti(x, i) {
  const angka = (v, lo, hi, def) => { v = Math.round(Number(v)); return isFinite(v) && v >= lo && v <= hi ? v : def; };
  const nama = String(x.nama || '').trim().slice(0, 60); if (!nama) return null;
  return { id: String(x.id || nama.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 40) || ('j' + i), nama,
    kategori: ['tahunan', 'sakit', 'izin', 'khusus', 'melahirkan', 'haid', 'lainnya'].includes(x.kategori) ? x.kategori : 'lainnya',
    maks: angka(x.maks, 0, 400, 0), satuan: x.satuan === 'bulan' ? 'bulan' : 'hari', per: ['tahun', 'pengajuan', 'peristiwa'].includes(x.per) ? x.per : 'pengajuan',
    minMasaKerjaBulan: angka(x.minMasaKerjaBulan, 0, 120, 0), minPengajuanHari: angka(x.minPengajuanHari, 0, 120, 0),
    dokumen: String(x.dokumen || '').trim().slice(0, 120), dibayar: x.dibayar !== false, gender: x.gender === 'P' || x.gender === 'L' ? x.gender : '',
    dasar: String(x.dasar || '').trim().slice(0, 120), syarat: String(x.syarat || '').trim().slice(0, 500), aktif: x.aktif !== false };
}
async function aturanCutiList() {
  const s = await db.doc('settings/jenisCutiDetail').get();
  if (s.exists && Array.isArray(s.get('list')) && s.get('list').length) return s.get('list').map(rapikanJenisCuti).filter(Boolean);
  return CUTI_BAWAAN.map((x, i) => rapikanJenisCuti(Object.assign({ aktif: true }, x), i));
}
function cariJenisCuti(list, nama) { const n = String(nama || '').trim().toLowerCase(); return list.find((x) => x.nama.toLowerCase() === n) || (/^cuti$/.test(n) ? list.find((x) => x.kategori === 'tahunan') : null) || null; }
function hariAntara(a, b) { return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5) + 1; }
// ---- Jatah cuti tahunan (owner 11 Des 2026, feedback HRD):
//  - berhak setelah minMasaKerjaBulan (bawaan 12) sejak tanggal masuk; reset tiap 1 Januari; sisa tahun lalu hangus
//  - tahun pertama berhak: prorata sisa bulan di tahun itu (berhak 1 Mar → 10 bulan → 10 hari); tahun berikutnya penuh
//  - yang memotong saldo hanya hari kerja di jadwal: hari yang di jadwal libur (bukan karena cuti) tidak dihitung; jadwal belum ada → dihitung
function tambahBulan(ymd, n) { const [y, m, d] = ymd.split('-').map(Number), t = new Date(Date.UTC(y, m - 1 + n, d)); return t.toISOString().slice(0, 10); }
function jatahTahunan(j, h, tahun) {
  const penuh = j.satuan === 'bulan' ? Math.round(j.maks * 30.44) : j.maks, masuk = String((h && (h.tanggalMasuk || h.kontrakMulai)) || '').slice(0, 10);
  if (!YMD.test(masuk)) return { total: penuh, penuh, prorata: false, berhakMulai: '', tanpaMasuk: true };
  const berhak = tambahBulan(masuk, j.minMasaKerjaBulan || 0), th = Number(tahun), by = Number(berhak.slice(0, 4));
  if (by > th) return { total: 0, penuh, prorata: false, berhakMulai: berhak, belumBerhak: true, masuk };
  if (by < th) return { total: penuh, penuh, prorata: false, berhakMulai: berhak, masuk };
  const m = Number(berhak.slice(5, 7)) - 1, tgl = Number(berhak.slice(8, 10)), bulan = Math.max(0, 12 - m - (tgl > 1 ? 1 : 0));
  return { total: Math.round(penuh * bulan / 12), penuh, prorata: true, bulanProrata: bulan, berhakMulai: berhak, masuk };
}
// hari yang memotong saldo untuk rentang a..b (sudah dipotong ke satu tahun) — dibaca dari jadwal
async function hariPotongCuti(uid, a, b) {
  const tgl = []; for (let t = new Date(a + 'T12:00:00Z'); t <= new Date(b + 'T12:00:00Z') && tgl.length < 400; t.setUTCDate(t.getUTCDate() + 1)) tgl.push(t.toISOString().slice(0, 10));
  if (!tgl.length) return 0; let n = 0;
  for (let i = 0; i < tgl.length; i += 300) { const sn = await db.getAll(...tgl.slice(i, i + 300).map((x) => db.doc('jadwal/' + uid + '_' + x)));
    sn.forEach((x) => { if (!x.exists) { n++; return; } const v = x.data(); if (v.libur !== true || v.cuti) n++; }); }
  return n;
}
// cuti tahunan yang dicatat langsung di jadwal sheet (keterangan CUTI / CUTI TAHUNAN, bukan dari pengajuan web)
const KET_CUTI_SHEET = ['CUTI', 'CUTI TAHUNAN', 'Cuti', 'Cuti Tahunan', 'cuti', 'cuti tahunan'];
async function cutiSheetPerUid(tahun, uid) {
  let sn; const q = db.collection('jadwal').where('keterangan', 'in', KET_CUTI_SHEET);
  if (uid) { try { sn = await q.where('karyawanUid', '==', uid).get(); } catch (e) { sn = await q.get(); } } else sn = await q.get();
  const per = {}; sn.forEach((x) => { const v = x.data(); if (v.cuti || v.libur !== true || String(v.tanggal || '').slice(0, 4) !== String(tahun)) return; if (uid && v.karyawanUid !== uid) return;
    (per[v.karyawanUid] = per[v.karyawanUid] || []).push(v.tanggal); });
  return per;
}
function kelompokTanggal(tgl) { const t = [...new Set(tgl)].sort(), out = []; t.forEach((d) => { const l = out[out.length - 1];
  if (l && hariAntara(l.b, d) === 2) l.b = d; else out.push({ a: d, b: d }); }); return out; }
// Form "Fix Pengajuan Cuti" HRD (Google Form, sheet dibagikan lewat tautan) — sumber cuti tahunan sejak Des 2025.
// Dihitung seperti tab saldo di sheet HRD: per NIP, jenis Cuti Tahunan, tahun = tahun tanggal mulai, hari = kolom Jumlah.
const CUTI_FORM = { id: '1LXjWfegsrjD7V7WZYFIwEVN4A6sE0_dMNjehP7k6nqA', gid: '1078789494' };
let _cutiForm = null, _cutiFormAt = 0;
const tglForm = (v) => { const m = String(v || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0') : ''; };
const namaKunci = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
async function cutiFormHRD() {
  if (_cutiForm && Date.now() - _cutiFormAt < 10 * 60e3) return _cutiForm;
  try {
    const rows = await csvTab(CUTI_FORM.id, CUTI_FORM.gid), h = (rows[0] || []).map((x) => String(x).trim().toUpperCase()), c = (n) => h.findIndex((x) => x.startsWith(n));
    const iNip = c('NIP'), iNama = c('NAMA LENGKAP'), iJenis = c('JENIS CUTI'), iA = c('TANGGAL MULAI'), iB = c('TANGGAL SELESAI'), iJ = c('JUMLAH'), iK = c('KONFIRMASI');
    if (iNip < 0 || iJenis < 0 || iA < 0) throw new Error('kolom form cuti berubah');
    const list = [];
    rows.slice(1).forEach((r, i) => { if (!/tahunan/i.test(String(r[iJenis] || ''))) return;
      const a = tglForm(r[iA]); if (!YMD.test(a)) return; let b = tglForm(r[iB]); if (!YMD.test(b) || b < a) b = a;
      let hari = iJ >= 0 ? angkaSheet(r[iJ]) : 0; if (!(hari > 0)) hari = hariAntara(a, b);
      list.push({ baris: i + 2, nip: idNorm(r[iNip]), nama: String(r[iNama] || '').trim().slice(0, 80), a, b, hari: Math.round(hari * 2) / 2, konfirmasi: iK < 0 || String(r[iK]).trim().toUpperCase() === 'TRUE' }); });
    _cutiForm = { list, ok: true, dibaca: new Date().toISOString() }; _cutiFormAt = Date.now();
  } catch (e) { console.warn('cutiFormHRD', e.message); if (!_cutiForm || !_cutiForm.ok) _cutiForm = { list: [], ok: false, galat: e.message }; _cutiFormAt = Date.now() - 8 * 60e3; }
  return _cutiForm;
}
// isian form milik seorang karyawan di satu tahun: cocok lewat NIP (nomor pegawai); nama hanya bila nomor pegawai di web kosong
function cutiFormUntuk(F, k, tahun) {
  const nip = idNorm(k && k.nomorPegawai), nm = namaKunci(k && k.namaLengkap), th = String(tahun);
  return (F.list || []).filter((x) => x.a.slice(0, 4) === th && (nip ? x.nip === nip : (nm && namaKunci(x.nama) === nm)));
}
// pemakaian cuti tahunan seseorang di satu tahun (approved & pending terpisah) + form cuti HRD + cuti di jadwal sheet + penyesuaian HRD
async function pakaiCutiTahunan(uid, j, list, tahun, kecualiId, docs, sheetTgl, penyesuaian, formList) {
  const th = String(tahun), hasil = { terpakai: 0, menunggu: 0, daftar: [], dariSheet: 0, dariForm: 0, penyesuaian: 0 };
  const cs = docs || (await db.collection('cuti').where('karyawanUid', '==', uid).get()).docs;
  for (const x of cs) { const v = x.data(); if (x.id === kecualiId || !['pending', 'approved'].includes(v.status)) continue; const jj = cariJenisCuti(list, v.jenisCuti); if (!jj || jj.id !== j.id) continue;
    const a = String(v.tanggalMulai || ''), b = String(v.tanggalSelesai || a); if (!YMD.test(a) || (a.slice(0, 4) !== th && b.slice(0, 4) !== th)) continue;
    const aa = a.slice(0, 4) < th ? th + '-01-01' : a, bb = b.slice(0, 4) > th ? th + '-12-31' : b, n = await hariPotongCuti(uid, aa, bb);
    if (v.status === 'approved') hasil.terpakai += n; else hasil.menunggu += n;
    hasil.daftar.push({ id: x.id, tanggalMulai: a, tanggalSelesai: b, hari: n, status: v.status }); }
  // form cuti HRD: isian yang tidak bertumpuk dengan pengajuan web
  if (formList === undefined) { const [kw, F] = await Promise.all([db.doc('karyawan/' + uid).get(), cutiFormHRD()]); formList = cutiFormUntuk(F, kw.exists ? kw.data() : {}, th); }
  const web = hasil.daftar.slice();
  (formList || []).forEach((f) => { if (web.some((c) => f.a <= c.tanggalSelesai && f.b >= c.tanggalMulai)) return;
    hasil.terpakai += f.hari; hasil.dariForm += f.hari;
    hasil.daftar.push({ id: '', tanggalMulai: f.a, tanggalSelesai: f.b, hari: f.hari, status: 'form', konfirmasi: f.konfirmasi }); });
  // hari CUTI di jadwal sheet yang tidak tertutup pengajuan web / form HRD
  if (sheetTgl === undefined) sheetTgl = (await cutiSheetPerUid(th, uid))[uid] || [];
  const tertutup = (d) => hasil.daftar.some((c) => d >= c.tanggalMulai && d <= c.tanggalSelesai);
  const sTgl = (sheetTgl || []).filter((d) => !tertutup(d));
  if (sTgl.length) { hasil.dariSheet = new Set(sTgl).size; hasil.terpakai += hasil.dariSheet;
    kelompokTanggal(sTgl).forEach((g) => hasil.daftar.push({ id: '', tanggalMulai: g.a, tanggalSelesai: g.b, hari: hariAntara(g.a, g.b), status: 'sheet' })); }
  // penyesuaian HRD: cuti yang terpakai sebelum tercatat di web
  if (penyesuaian === undefined) { const ps = await db.doc('cutiPenyesuaian/' + uid + '_' + th).get(); penyesuaian = ps.exists ? ps.data() : null; }
  if (penyesuaian && penyesuaian.hari) { hasil.penyesuaian = penyesuaian.hari; hasil.catatanPenyesuaian = penyesuaian.catatan || ''; hasil.terpakai += penyesuaian.hari; }
  hasil.daftar.sort((p, q) => p.tanggalMulai.localeCompare(q.tanggalMulai));
  return hasil;
}
// Periksa satu pengajuan terhadap aturan jenisnya. kecualiId: pengajuan itu sendiri (saat atasan meninjau).
async function periksaCuti(uid, jenisNama, mulai, selesai, kecualiId, list) {
  list = list || await aturanCutiList(); const j = cariJenisCuti(list, jenisNama), hasil = { jenis: j, blokir: [], peringatan: [], info: [] };
  if (!j) { hasil.info.push('Jenis "' + jenisNama + '" tidak ada di aturan cuti.'); return hasil; }
  if (!YMD.test(mulai || '') || !YMD.test(selesai || '') || selesai < mulai) { hasil.blokir.push('Tanggal tidak valid.'); return hasil; }
  const hari = hariAntara(mulai, selesai), hariIni = tanggalJkt(new Date()); hasil.hari = hari;
  const [kw, hr] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get()]);
  const h = hr.exists ? hr.data() : {}, masuk = h.tanggalMasuk || h.kontrakMulai || '';
  if (j.minMasaKerjaBulan) {
    if (!masuk) hasil.peringatan.push('Tanggal masuk kerja belum tercatat, syarat masa kerja ' + j.minMasaKerjaBulan + ' bulan belum bisa dicek.');
    else { const bln = selisihBulan(masuk, mulai); if (bln < j.minMasaKerjaBulan) hasil.blokir.push(j.nama + ' baru bisa setelah masa kerja ' + j.minMasaKerjaBulan + ' bulan (masa kerja saat itu ±' + Math.max(0, Math.floor(bln)) + ' bulan).'); }
  }
  const batasHari = j.satuan === 'bulan' ? Math.round(j.maks * 30.44) : j.maks;
  if (j.maks && j.per !== 'tahun' && hari > batasHari) hasil.blokir.push(j.nama + ' maksimal ' + j.maks + ' ' + j.satuan + ' per ' + (j.per === 'peristiwa' ? 'peristiwa' : 'pengajuan') + ' (diajukan ' + hari + ' hari).');
  if (j.maks && j.per === 'tahun') {
    const th = mulai.slice(0, 4), jt = jatahTahunan(j, h, th), pk = await pakaiCutiTahunan(uid, j, list, th, kecualiId), pakai = pk.terpakai + pk.menunggu;
    hasil.kuota = { tahun: th, total: jt.total, penuh: jt.penuh, prorata: jt.prorata, bulanProrata: jt.bulanProrata || 0, berhakMulai: jt.berhakMulai, belumBerhak: !!jt.belumBerhak, tanpaMasuk: !!jt.tanpaMasuk,
      terpakai: pk.terpakai, menunggu: pk.menunggu, sisa: Math.max(0, jt.total - pakai) };
    // pengajuan yang melewati akhir tahun: hanya hari di tahun mulai yang memotong kuota tahun itu; hari libur di jadwal tidak memotong
    const hariTh = await hariPotongCuti(uid, mulai, selesai.slice(0, 4) > th ? th + '-12-31' : selesai); hasil.kuota.diajukan = hariTh;
    if (hariTh < hari) hasil.info.push('Memotong saldo ' + hariTh + ' hari kerja (' + (hari - hariTh) + ' hari lainnya libur di jadwal' + (selesai.slice(0, 4) > th ? ' atau di tahun berikutnya' : '') + ').');
    if (!jt.belumBerhak && pakai + hariTh > jt.total) hasil.blokir.push('Saldo ' + j.nama + ' ' + th + ' tidak cukup: sisa ' + Math.max(0, jt.total - pakai) + ' hari, diajukan ' + hariTh + ' hari kerja.');
  }
  if (j.minPengajuanHari && j.kategori !== 'sakit') { const jarak = hariAntara(hariIni, mulai) - 1; if (jarak < j.minPengajuanHari) hasil.peringatan.push('Diajukan ' + (jarak < 0 ? 'sesudah tanggal mulai' : jarak + ' hari sebelumnya') + '; aturan ' + j.nama + ' minimal H-' + j.minPengajuanHari + '.'); }
  if (j.gender) { const jk = h.jenisKelamin || kelaminDariNik(h.noKtp);
    if (jk && jk !== j.gender) hasil.blokir.push(j.nama + ' khusus karyawan ' + (j.gender === 'P' ? 'perempuan' : 'laki-laki') + '.');
    else if (!jk) hasil.info.push('Khusus karyawan ' + (j.gender === 'P' ? 'perempuan' : 'laki-laki') + ' (jenis kelamin belum tercatat).'); }
  if (!j.dibayar) hasil.info.push('Tidak dibayar.');
  return hasil;
}
exports.aturanCuti = onCall(async (req) => {
  const uid = butuhLogin(req), list = await aturanCutiList(), aktif = list.filter((x) => x.aktif);
  // kuota tahunan pemanggil tahun ini (untuk ditampilkan di form pengajuan)
  let kuota = null; const th = aktif.find((x) => x.per === 'tahun' && x.maks);
  if (th) { const p = await periksaCuti(uid, th.nama, tanggalJkt(new Date()), tanggalJkt(new Date()), '', list); if (p.kuota) kuota = Object.assign({ jenis: th.nama }, p.kuota, { sisa: p.kuota.sisa }); }
  const tersimpan = (req.data && req.data.semua) ? (await db.doc('settings/jenisCutiDetail').get()).exists : undefined;
  return { list: (req.data && req.data.semua) ? list : aktif, kuota, tersimpan, bawaan: (req.data && req.data.semua) ? CUTI_BAWAAN : undefined };
});
// HRD: jatah & saldo cuti tahunan semua karyawan aktif
const tahunDari = (d) => /^\d{4}$/.test(String((d && d.tahun) || '')) ? String(d.tahun) : tanggalJkt(new Date()).slice(0, 4);
exports.jatahCutiHRD = onCall({ timeoutSeconds: 120 }, async (req) => { await pastikanIzin(req, 'setujuiCuti'); return jatahSemua(tahunDari(req.data)); });
async function jatahSemua(tahun) {
  const list = await aturanCutiList(), j = list.find((x) => x.aktif && x.per === 'tahun' && x.maks);
  if (!j) return { tahun, items: [], jenis: '' };
  const [sk, sh, sc] = await Promise.all([db.collection('karyawan').where('approvalStatus', '==', 'approved').get(), db.collection('karyawanHR').get(), db.collection('cuti').where('status', 'in', ['pending', 'approved']).get()]);
  const hr = {}; sh.forEach((x) => { hr[x.id] = x.data(); });
  const perUid = {}; sc.docs.forEach((x) => { (perUid[x.get('karyawanUid')] = perUid[x.get('karyawanUid')] || []).push(x); });
  const [sheet, sp, F] = await Promise.all([cutiSheetPerUid(tahun), db.collection('cutiPenyesuaian').where('tahun', '==', tahun).get(), cutiFormHRD()]);
  const pny = {}; sp.forEach((x) => { pny[x.get('uid')] = x.data(); });
  const items = [], formDipakai = new Set();
  for (const x of sk.docs) { const v = x.data(), h = hr[x.id] || {}; if (v.active === false || v.isDummy) continue;
    const fl = cutiFormUntuk(F, v, tahun); fl.forEach((f) => formDipakai.add(f.baris));
    const jt = jatahTahunan(j, h, tahun), pk = await pakaiCutiTahunan(x.id, j, list, tahun, '', perUid[x.id] || [], sheet[x.id] || [], pny[x.id] || null, fl);
    items.push({ uid: x.id, nip: String(v.nomorPegawai || ''), nama: v.namaLengkap || '', divisi: h.divisi || v.divisi || '', outlet: v.outlet || '', masuk: jt.masuk || '', berhakMulai: jt.berhakMulai || '',
      total: jt.total, penuh: jt.penuh, prorata: jt.prorata, bulanProrata: jt.bulanProrata || 0, belumBerhak: !!jt.belumBerhak, tanpaMasuk: !!jt.tanpaMasuk,
      terpakai: pk.terpakai, menunggu: pk.menunggu, dariSheet: pk.dariSheet, dariForm: pk.dariForm, penyesuaian: pk.penyesuaian, catatanPenyesuaian: pk.catatanPenyesuaian || '',
      sisa: Math.max(0, jt.total - pk.terpakai - pk.menunggu), daftar: pk.daftar }); }
  items.sort((a, b) => a.nama.localeCompare(b.nama));
  // isian form tahun ini yang NIP-nya tidak cocok dengan karyawan aktif di web (dikelompokkan per NIP)
  const lepas = {}; (F.list || []).filter((f) => f.a.slice(0, 4) === tahun && !formDipakai.has(f.baris)).forEach((f) => { const k = f.nip || namaKunci(f.nama);
    const o = lepas[k] = lepas[k] || { nip: f.nip, nama: f.nama, hari: 0, isian: 0 }; o.hari += f.hari; o.isian++; });
  return { tahun, jenis: j.nama, minMasaKerjaBulan: j.minMasaKerjaBulan, items, form: { ok: !!F.ok, galat: F.galat || '', dibaca: F.dibaca || '', tidakCocok: Object.values(lepas).sort((a, b) => b.hari - a.hari) } };
}
// ---- Tab sementara "Cek data cuti" (owner 11 Des 2026): daftar ketidaksesuaian data cuti web vs form & tab saldo sheet HRD.
// Dihapus setelah semua cocok. Baris bisa ditandai "sudah dicek" oleh HRD (cekCutiTanda/{tahun}).
// tanggal di sheet bisa D/M/Y atau M/D/Y (campur) → semua tafsiran yang mungkin
function tafsirTglSheet(v) {
  const s = String(v || '').trim(); if (YMD.test(s.slice(0, 10))) return [s.slice(0, 10)];
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); if (!m) return [];
  const a = +m[1], b = +m[2], y = m[3], p = (n) => String(n).padStart(2, '0'), out = [];
  if (b <= 12 && a <= 31) out.push(y + '-' + p(b) + '-' + p(a)); if (a <= 12 && b <= 31) out.push(y + '-' + p(a) + '-' + p(b));
  return [...new Set(out)];
}
async function saldoSheetHRD(tahun) {
  const t = await tabSheet(CUTI_FORM.id), gid = t.tab[String(tahun)]; if (!gid) return null;
  const T = tabelSheet(await csvTab(CUTI_FORM.id, gid), 'ID'), c = { id: colSheet(T, 'ID'), nama: colSheet(T, 'NAMA'), join: colSheet(T, 'JOIN'), hak: colSheet(T, 'HAK CUTI TAHUNAN'), pakai: colSheet(T, 'CUTI TAHUNAN TERPAKAI') };
  if (c.id < 0 || c.hak < 0) return null;
  const per = {}; T.data.forEach((r) => { const nip = idNorm(r[c.id]); if (!nip) return; per[nip] = { nip, nama: String(r[c.nama] || '').trim(), join: String(r[c.join] || '').trim(), hak: angkaSheet(r[c.hak]), pakai: c.pakai >= 0 ? angkaSheet(r[c.pakai]) : null }; });
  return per;
}
exports.cekDataCuti = onCall({ timeoutSeconds: 120 }, async (req) => {
  await pastikanIzin(req, 'setujuiCuti'); const tahun = tahunDari(req.data);
  const [J, F, semua, tanda] = await Promise.all([jatahSemua(tahun), cutiFormHRD(), db.collection('karyawan').get(), db.doc('cekCutiTanda/' + tahun).get()]);
  let S = null, galatSheet = ''; try { S = await saldoSheetHRD(tahun); } catch (e) { galatSheet = e.message; }
  const tg = tanda.exists ? (tanda.data().baris || {}) : {};
  const fmt = (ymd) => ymd ? ymd.slice(8, 10) + '/' + ymd.slice(5, 7) + '/' + ymd.slice(0, 4) : '-';
  const akun = semua.docs.map((x) => ({ uid: x.id, ...x.data() }));
  const kat = [], tambah = (id, judul, ket, tone, rows) => kat.push({ id, judul, ket, tone, rows: rows.map((r) => Object.assign(r, { kunci: id + ':' + (r.nip || r.uid || namaKunci(r.nama)), tanda: tg[id + ':' + (r.nip || r.uid || namaKunci(r.nama))] || null })) });
  // 1. NIP di form yang tidak cocok dengan akun aktif
  tambah('nipForm', 'NIP di form cuti tidak cocok dengan akun web', 'Cuti mereka belum ikut terhitung. Perbaiki nomor pegawai di data karyawan, buatkan akun, atau abaikan bila sudah keluar.', 'bad',
    ((J.form && J.form.tidakCocok) || []).map((o) => { const persis = akun.filter((a) => o.nip && idNorm(a.nomorPegawai) === o.nip)[0];
      const kn = namaKunci(o.nama), mirip = kn.length > 3 ? akun.filter((a) => { const k2 = namaKunci(a.namaLengkap); return k2 && (k2.includes(kn) || kn.includes(k2)); }) : [];
      let saran = 'Belum ada akun web dengan NIP ini.';
      if (persis) saran = 'Akun ada (' + (persis.namaLengkap || '') + ') tapi ' + (persis.approvalStatus !== 'approved' ? 'status pendaftaran ' + (persis.approvalStatus || 'belum disetujui') : 'nonaktif') + '.';
      else if (mirip.length) saran = 'Mungkin ' + mirip.slice(0, 2).map((a) => (a.namaLengkap || '') + ' (nomor pegawai di web: ' + (a.nomorPegawai || 'kosong') + ')').join(' atau ') + '.';
      return { nip: o.nip, nama: o.nama || '(tanpa nama)', detail: o.hari + ' hari dari ' + o.isian + ' pengajuan form · ' + saran }; }));
  // 2. akun aktif tanpa nomor pegawai
  tambah('tanpaNip', 'Karyawan tanpa nomor pegawai', 'Form cuti dicocokkan lewat NIP. Tanpa nomor pegawai, cuti dari form tidak bisa dihitung.', 'warn',
    J.items.filter((x) => !idNorm(x.nip)).map((x) => ({ uid: x.uid, nama: x.nama, detail: [x.divisi, x.outlet].filter(Boolean).join(' · ') })));
  // 3. tanggal masuk kosong
  tambah('tanpaMasuk', 'Tanggal masuk belum tercatat', 'Jatah dianggap penuh 12 hari karena tanggal masuk kosong. Isi tanggal masuk di data karyawan.', 'warn',
    J.items.filter((x) => x.tanpaMasuk).map((x) => ({ uid: x.uid, nip: x.nip, nama: x.nama, detail: [x.divisi, x.outlet].filter(Boolean).join(' · ') + (S && S[idNorm(x.nip)] && S[idNorm(x.nip)].join ? ' · di sheet HRD: ' + S[idNorm(x.nip)].join : '') })));
  if (S) {
    const pasang = J.items.map((x) => ({ x, s: S[idNorm(x.nip)] })).filter((p) => p.s);
    // 4. tanggal masuk web ≠ Join sheet HRD
    tambah('masukBeda', 'Tanggal masuk web berbeda dengan sheet HRD', 'Jatah cuti dihitung dari tanggal masuk web. Samakan yang salah (di web lewat data karyawan, atau di sheet HRD).', 'warn',
      pasang.filter((p) => p.x.masuk && p.s.join && tafsirTglSheet(p.s.join).length && !tafsirTglSheet(p.s.join).includes(p.x.masuk))
        .map((p) => ({ uid: p.x.uid, nip: p.x.nip, nama: p.x.nama, detail: 'Web ' + fmt(p.x.masuk) + ' · sheet HRD ' + p.s.join })));
    // 5. terpakai berbeda
    tambah('pakaiBeda', 'Cuti terpakai berbeda dengan sheet HRD', 'Web menghitung pengajuan web + form + CUTI di jadwal sheet; sheet HRD hanya dari form. Cek tanggal cuti di jadwal atau pengajuan web yang tidak masuk form.', 'warn',
      pasang.filter((p) => p.s.pakai != null && Math.abs(p.x.terpakai - p.s.pakai) >= 0.5)
        .map((p) => ({ uid: p.x.uid, nip: p.x.nip, nama: p.x.nama, detail: 'Web ' + p.x.terpakai + ' hari (form ' + (p.x.dariForm || 0) + ', jadwal ' + (p.x.dariSheet || 0) + ', web ' + Math.max(0, p.x.terpakai - (p.x.dariForm || 0) - (p.x.dariSheet || 0) - (p.x.penyesuaian || 0)) + (p.x.penyesuaian ? ', penyesuaian ' + p.x.penyesuaian : '') + ') · sheet HRD ' + p.s.pakai + ' hari' })));
    // 6. jatah berbeda karena aturan 12 bulan (bukan salah data)
    tambah('hakBeda', 'Jatah berbeda karena aturan tunggu 12 bulan', 'Bukan salah data: web memakai aturan berhak setelah 12 bulan kerja, sheet HRD memberi jatah sejak tahun masuk. Samakan sheet HRD bila perlu, lalu tandai sudah dicek.', 'info',
      pasang.filter((p) => !p.x.tanpaMasuk && Math.abs(p.x.total - p.s.hak) >= 0.5)
        .map((p) => ({ uid: p.x.uid, nip: p.x.nip, nama: p.x.nama, detail: 'Web ' + (p.x.belumBerhak ? '0 (berhak mulai ' + fmt(p.x.berhakMulai) + ')' : p.x.total + ' hari') + ' · sheet HRD ' + p.s.hak + ' hari' })));
  }
  // 7. melebihi jatah
  tambah('lebih', 'Cuti melebihi jatah', 'Terpakai + menunggu lebih besar dari jatah tahun ini (termasuk yang belum berhak tapi sudah cuti).', 'bad',
    J.items.filter((x) => x.terpakai + x.menunggu > x.total + 0.01).map((x) => ({ uid: x.uid, nip: x.nip, nama: x.nama, detail: 'Jatah ' + x.total + ' hari' + (x.belumBerhak ? ' (belum berhak sampai ' + fmt(x.berhakMulai) + ')' : '') + ' · terpakai ' + x.terpakai + (x.menunggu ? ' + menunggu ' + x.menunggu : '') + ' hari' })));
  // 8. isian form belum dikonfirmasi (tetap dihitung, seperti sheet HRD)
  const namaUid = {}; J.items.forEach((x) => { if (idNorm(x.nip)) namaUid[idNorm(x.nip)] = x.nama; });
  tambah('konfirmasi', 'Pengajuan di form belum dikonfirmasi', 'Kolom Konfirmasi di form masih FALSE. Tetap dihitung sebagai terpakai (sama seperti sheet HRD). Konfirmasi atau hapus di form.', 'info',
    (F.list || []).filter((f) => f.a.slice(0, 4) === tahun && !f.konfirmasi).map((f) => ({ nip: f.nip + '#' + f.baris, nama: namaUid[f.nip] || f.nama, detail: 'NIP ' + f.nip + ' · ' + fmt(f.a) + (f.b !== f.a ? '–' + fmt(f.b) : '') + ' · ' + f.hari + ' hari · baris ' + f.baris + ' di form' })));
  return { tahun, kategori: kat, sheetOk: !!S, galatSheet: galatSheet || (S ? '' : 'Tab ' + tahun + ' di sheet saldo HRD tidak ditemukan.'), formOk: !!F.ok, dibaca: F.dibaca || '' };
});
// ---------------------------------------------------------------- Performance Appraisal (PA) per kuartal (feedback HRD #21 & #24, 11 Des 2026)
// Sumber utama: sheet PA HRD (folder "Performance Appraisal": Pabrik Baker/Packing/Driver, Kasir per area) — HRD menempel tautan,
// sistem membaca semua tab, mencocokkan nama ke akun, HRD memeriksa lalu menyimpan. Skala 1–5, SKOR = rata-rata kriteria.
// Disimpan di penilaianPA/{uid}_{tahun}-Q{k}. Karyawan melihat skor, keterangan & nilai per kriteria (catatan hanya HRD).
const PA_KET = [[4.5, 'Sangat Baik – Kandidat Promosi'], [3.5, 'Baik – Layak dipertimbangkan'], [2.5, 'Cukup – Perlu pembinaan'], [0, 'Perlu Perbaikan – Belum Layak Promosi']];
const ketPA = (s) => (PA_KET.find((x) => s >= x[0]) || PA_KET[3])[1];
const PER_PA = /^(\d{4})-Q([1-4])$/;
function idSheetDariUrl(u) { const s = String(u || '').trim(), m = s.match(/\/d\/([\w-]{20,})/) || s.match(/^([\w-]{25,})$/); return m ? m[1] : ''; }
// "PA - PABRIK DESEMBER 2026" / tab "Des26" → { tahun, kuartal }
function tebakPeriodePA(teks) {
  const s = String(teks || '').toUpperCase(), B = ['JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN', 'JUL', 'AGU', 'SEP', 'OKT', 'NOV', 'DES'];
  const m = s.match(/\b(JAN|FEB|MAR|APR|MEI|MAY|JUN|JUL|AGU|AGS|AUG|SEP|OKT|OCT|NOV|DES|DEC)[A-Z]*\s*'?(\d{4}|\d{2})\b/); if (!m) return null;
  const alias = { MAY: 'MEI', AGS: 'AGU', AUG: 'AGU', OCT: 'OKT', DEC: 'DES' }, b = B.indexOf(alias[m[1]] || m[1]) + 1, y = m[2].length === 2 ? '20' + m[2] : m[2];
  if (!b) return null; const q = Math.floor(b / 3); // PA dibuat di akhir/sesudah kuartal: Mar→Q1, Jun→Q2, Sep→Q3, Des→Q4, Jan–Feb→Q4 tahun lalu, Apr–Mei→Q1 …
  return q ? { tahun: y, kuartal: q } : { tahun: String(Number(y) - 1), kuartal: 4 };
}
function bacaTabPA(rows, tab) {
  const hi = rows.slice(0, 15).findIndex((r) => r.some((c) => String(c).trim().toUpperCase() === 'NAMA KARYAWAN')); if (hi < 0) return [];
  const H = rows[hi].map((c) => String(c).replace(/\s+/g, ' ').trim()), U = H.map((h) => h.toUpperCase()), G = (rows[hi - 1] || []).map((c) => String(c).replace(/\s+/g, ' ').trim());
  const iNama = U.indexOf('NAMA KARYAWAN'), iOut = U.indexOf('OUTLET'), iPos = U.indexOf('POSISI'), iJoin = U.findIndex((h) => h.startsWith('TANGGAL JOIN') || h === 'JOIN' || h === 'TANGGAL MASUK');
  const iSkor = U.findIndex((h) => h.startsWith('SKOR'));
  if (iSkor < 0) { // format MASTER PA: satu kolom skor per putaran ("Okt 25", "Jan 26", "Mar 26")
    const kol = H.map((h, i) => ({ i, p: /^[A-Za-z]{3,9}\s*'?\d{2,4}$/.test(h) ? tebakPeriodePA(h) : null })).filter((x) => x.p); if (!kol.length) return [];
    const out = [];
    rows.slice(hi + 1).forEach((r, k) => { const nama = String(r[iNama] || '').replace(/\s+/g, ' ').trim(); if (!nama || !/[a-z]/i.test(nama)) return;
      kol.forEach((c) => { const v = angkaSheet(r[c.i]); if (!(v > 0 && v <= 5)) return; const skor = Math.round(v * 100) / 100;
        out.push({ tab, baris: hi + k + 2, nama: nama.slice(0, 80), outlet: iOut >= 0 ? String(r[iOut] || '').trim().slice(0, 60) : '', posisi: iPos >= 0 ? String(r[iPos] || '').trim().slice(0, 60) : '',
          skor, keterangan: ketPA(skor), catatan: '', kriteria: [], lengkap: true, jumlahKriteria: 0, periode: c.p.tahun + '-Q' + c.p.kuartal, kolom: H[c.i] }); }); });
    return out;
  }
  const iKet = U.findIndex((h, i) => i > iSkor && h === 'KETERANGAN'), iCat = U.findIndex((h, i) => i > iSkor && h === 'CATATAN');
  const krit = []; let grup = '';
  for (let i = Math.max(iNama, iOut, iPos, iJoin) + 1; i < iSkor; i++) { if (G[i]) grup = G[i]; if (H[i]) krit.push({ i, nama: H[i].slice(0, 80), grup: /^penilaian$/i.test(grup) ? '' : grup.slice(0, 60) }); }
  const out = [];
  rows.slice(hi + 1).forEach((r, k) => { const nama = String(r[iNama] || '').replace(/\s+/g, ' ').trim(); if (!nama || !/[a-z]/i.test(nama)) return;
    const nilai = krit.map((c) => ({ nama: c.nama, grup: c.grup, nilai: angkaSheet(r[c.i]) })).filter((x) => x.nilai > 0 && x.nilai <= 5); if (!nilai.length) return;
    let skor = angkaSheet(r[iSkor]); if (!(skor > 0 && skor <= 5)) skor = nilai.reduce((s, x) => s + x.nilai, 0) / nilai.length;
    skor = Math.round(skor * 100) / 100;
    out.push({ tab, baris: hi + k + 2, nama: nama.slice(0, 80), outlet: iOut >= 0 ? String(r[iOut] || '').trim().slice(0, 60) : '', posisi: iPos >= 0 ? String(r[iPos] || '').trim().slice(0, 60) : '',
      skor, keterangan: ((iKet >= 0 && String(r[iKet] || '').trim()) || ketPA(skor)).slice(0, 120), catatan: iCat >= 0 ? String(r[iCat] || '').trim().slice(0, 500) : '', kriteria: nilai, lengkap: nilai.length === krit.length, jumlahKriteria: krit.length }); });
  return out;
}
async function akunAktifPA(semua) {
  const [sk, sh] = await Promise.all([semua ? db.collection('karyawan').get() : db.collection('karyawan').where('approvalStatus', '==', 'approved').get(), db.collection('karyawanHR').get()]);
  const hr = {}; sh.forEach((x) => { hr[x.id] = x.data(); });
  return sk.docs.map((x) => ({ uid: x.id, ...x.data() })).filter((v) => !v.isDummy && v.namaLengkap && (semua || v.active !== false))
    .map((v) => { const h = hr[v.uid] || {}; return { uid: v.uid, nama: v.namaLengkap || '', divisi: h.divisi || v.divisi || '', subDivisi: h.subDivisi || v.subDivisi || '', outlet: v.outlet || '', posisi: v.posisi || h.posisi || '', nip: v.nomorPegawai || '',
      aktif: v.active !== false && v.approvalStatus === 'approved', status: v.active === false ? 'nonaktif' : (v.approvalStatus || '') }; })
    .sort((a, b) => a.nama.localeCompare(b.nama));
}
// kemiripan nama per kata: sama = 1, awalan (≥4 huruf, "Malik"~"Maliky") = .9, beda 1–2 huruf ("Ayusivi"~"Ayusiwi") = .8; "Muhammad"/inisial diabaikan
const KATA_ABAI = new Set(['muhammad', 'muhamad', 'mohammad', 'mochammad', 'moch', 'muh', 'moh', 'mhd']);
const kataNama = (x) => String(x || '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !KATA_ABAI.has(w));
function jarak(a, b) { if (Math.abs(a.length - b.length) > 2) return 9; const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; }
function skorKata(t, ka) { let m = 0; for (const w of ka) { let v = 0;
  if (w === t) v = 1; else if (Math.min(w.length, t.length) >= 4 && (w.startsWith(t) || t.startsWith(w))) v = 0.9; else { const j = jarak(w, t); if ((j === 1 && t.length >= 4) || (j === 2 && t.length >= 8)) v = 0.8; }
  if (v > m) m = v; } return m; }
function skorNama(nama, akunNama) { const k = kataNama(nama), ka = kataNama(akunNama); if (!k.length || !ka.length) return 0;
  if (skorKata(k[0], [ka[0]]) < 0.8) return 0; // nama depan harus sama/mirip dengan nama depan akun ("Rosa Amelia Putri" ≠ "Amalia Putri Fiarni")
  const s = k.map((t) => skorKata(t, ka)); if (k.length > 1 && s.filter((x) => x >= 0.8).length < 2) return 0; // minimal 2 kata cocok
  return s.reduce((a, b) => a + b, 0) / k.length; }
function cariMirip(nama, akun) { const sk = akun.map((a) => ({ a, s: skorNama(nama, a.nama) })).filter((x) => x.s >= 0.6).sort((x, y) => y.s - x.s);
  if (!sk.length) return null; if (sk.length > 1 && sk[0].s - sk[1].s < 0.2) return { ragu: sk.slice(0, 3).map((x) => x.a) }; return { a: sk[0].a, s: sk[0].s }; }
// cocokkan nama sheet ke akun: persis (tanpa spasi/tanda baca) → awalan 2 kata pertama → kosong (HRD pilih manual)
function cocokkanNamaPA(rows, akun) {
  const byKey = {}; akun.forEach((a) => { const k = namaKunci(a.nama); if (k) (byKey[k] = byKey[k] || []).push(a); });
  rows.forEach((r) => { const k = namaKunci(r.nama); let c = byKey[k] || [], cara = 'persis';
    if (c.length !== 1) { const k2 = namaKunci(String(r.nama).split(/\s+/).slice(0, 2).join(' ')); cara = 'mirip';
      c = k2.length >= 6 ? akun.filter((a) => { const ka = namaKunci(a.nama); return ka.startsWith(k2) || (k.length >= 6 && ka.startsWith(k)) || (ka.length >= 6 && k.startsWith(ka)); }) : [];
      if (c.length > 1 && r.outlet) { const o = c.filter((a) => namaKunci(a.outlet) === namaKunci(r.outlet)); if (o.length === 1) c = o; } }
    if (c.length > 1 && cara === 'persis') { const o = c.filter((a) => r.outlet && namaKunci(a.outlet) === namaKunci(r.outlet)); if (o.length === 1) c = o; else r.saran = c.length + ' akun aktif bernama sama (' + c.map((a) => a.outlet || a.divisi || '-').join(' / ') + ') — pilih manual, mungkin akun dobel'; }
    if (c.length === 1) { r.uid = c[0].uid; r.namaWeb = c[0].nama; r.cocok = cara; } else { r.uid = ''; r.cocok = ''; r.kandidat = c.slice(0, 4).map((a) => a.uid); } });
}
// tahap 2: nama agak mirip (salah ketik, ejaan beda, nama dipotong) di akun aktif; sisanya diberi saran dari SEMUA akun (termasuk nonaktif)
function cocokkanMiripPA(rows, akun, semua) {
  rows.filter((r) => !r.uid && !r.saran).forEach((r) => { const m = cariMirip(r.nama, akun);
    if (m && m.a) { r.uid = m.a.uid; r.namaWeb = m.a.nama; r.cocok = 'mirip'; return; }
    if (m && m.ragu) { r.saran = 'Beberapa nama mirip: ' + m.ragu.map((a) => a.nama).join(', '); return; }
    const non = semua ? semua.filter((a) => !a.aktif) : [], n = semua ? cariMirip(r.nama, non) : null;
    // arsip: akun nonaktif yang namanya sama persis / sangat mirip (akun ganda bernama sama ikut semua)
    const sama = (x) => non.filter((a) => namaKunci(a.nama) === namaKunci(x.nama) && a.status === 'nonaktif').map((a) => a.uid);
    if (n && n.a && n.s >= 0.9 && n.a.status === 'nonaktif') r.arsip = sama(n.a).length ? sama(n.a) : [n.a.uid];
    else if (n && n.ragu && n.ragu.every((x) => namaKunci(x.nama) === namaKunci(n.ragu[0].nama)) && skorNama(r.nama, n.ragu[0].nama) >= 0.9) r.arsip = sama(n.ragu[0]);
    if (r.arsip && !r.arsip.length) delete r.arsip;
    if (n && n.a) r.saran = 'Mirip ' + n.a.nama + ' (' + (n.a.status === 'nonaktif' ? 'akun nonaktif' : 'akun belum disetujui') + ')';
    else if (n && n.ragu) r.saran = 'Mirip akun tidak aktif: ' + n.ragu.map((a) => a.nama).join(', ');
    else r.saran = 'Tidak ada akun dengan nama mirip (bukan karyawan / belum punya akun)'; });
}
exports.paPratinjau = onCall({ timeoutSeconds: 120 }, async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const urls = (Array.isArray(req.data && req.data.urls) ? req.data.urls : [req.data && req.data.url]).map(idSheetDariUrl).filter(Boolean);
  if (!urls.length) throw new HttpsError('invalid-argument', 'Tempel tautan Google Sheet PA.');
  const [akun, semua] = await Promise.all([akunAktifPA(), akunAktifPA(true)]), file = [], rows = [];
  for (const id of [...new Set(urls)].slice(0, 12)) {
    try { const t = await tabSheet(id), tabs = [];
      for (const [nm, gid] of Object.entries(t.tab)) { const r = bacaTabPA(await csvTab(id, gid), nm); tabs.push({ tab: nm, n: r.length }); const pt = tebakPeriodePA(nm) || tebakPeriodePA(t.judul);
        r.forEach((x) => { x.sheetId = id; x.judul = t.judul; if (!x.periode) x.periode = pt ? pt.tahun + '-Q' + pt.kuartal : ''; rows.push(x); }); }
      file.push({ id, judul: t.judul, tabs, tebak: tebakPeriodePA(t.judul) || tebakPeriodePA(Object.keys(t.tab).join(' ')) });
    } catch (e) { file.push({ id, galat: e.message }); } }
  cocokkanNamaPA(rows, akun); cocokkanMiripPA(rows, akun, semua);
  const tb = file.map((f) => f.tebak).filter(Boolean)[0] || null;
  return { file, rows, tebak: tb, akun: akun.map((a) => ({ uid: a.uid, nama: a.nama, sub: [a.divisi, a.subDivisi, a.outlet].filter(Boolean).join(' · ') })) };
});
exports.paSimpan = onCall({ timeoutSeconds: 120 }, async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, per = String(d.periode || ''), m = per.match(PER_PA);
  if (!m) throw new HttpsError('invalid-argument', 'Periode tidak valid (contoh 2026-Q4).');
  const rows = (Array.isArray(d.rows) ? d.rows : []).slice(0, 600); if (!rows.length) throw new HttpsError('invalid-argument', 'Tidak ada penilaian untuk disimpan.');
  const olehNama = await namaPengguna(oleh), pada = admin.firestore.FieldValue.serverTimestamp(), teks = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const ids = [...new Set(rows.map((r) => String(r.uid || '')).filter((u) => /^[\w-]{3,80}$/.test(u)))];
  const kw = {}; for (let i = 0; i < ids.length; i += 300) (await db.getAll(...ids.slice(i, i + 300).map((u) => db.doc('karyawan/' + u)))).forEach((x) => { if (x.exists) kw[x.id] = x.data(); });
  let n = 0, batch = db.batch(), dalam = 0;
  for (const r of rows) { const uid = String(r.uid || ''); if (!kw[uid]) continue;
    const kriteria = (Array.isArray(r.kriteria) ? r.kriteria : []).slice(0, 30).map((k) => ({ nama: teks(k.nama, 80), grup: teks(k.grup, 60), nilai: Math.round(Number(k.nilai) * 100) / 100 })).filter((k) => k.nama && k.nilai > 0 && k.nilai <= 5);
    let skor = Math.round(Number(r.skor) * 100) / 100; if (!(skor > 0 && skor <= 5)) skor = kriteria.length ? Math.round(kriteria.reduce((s, k) => s + k.nilai, 0) / kriteria.length * 100) / 100 : 0;
    if (!(skor > 0 && skor <= 5)) continue;
    const s = r.sumber || {};
    batch.set(db.doc('penilaianPA/' + uid + '_' + per), { uid, nama: kw[uid].namaLengkap || '', periode: per, tahun: m[1], kuartal: Number(m[2]), skor, keterangan: teks(r.keterangan, 120) || ketPA(skor), catatan: teks(r.catatan, 500), kriteria,
      sumber: { sheetId: teks(s.sheetId, 80), judul: teks(s.judul, 120), tab: teks(s.tab, 60), baris: Number(s.baris) || 0, namaSheet: teks(s.namaSheet, 80) }, oleh, olehNama, pada }, { merge: false });
    n++; if (++dalam >= 400) { await batch.commit(); batch = db.batch(); dalam = 0; } }
  if (dalam) await batch.commit(); await denyut('pa'); return { ok: true, n };
});
exports.paDaftar = onCall({ timeoutSeconds: 60 }, async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const per = String((req.data && req.data.periode) || ''); if (!PER_PA.test(per)) throw new HttpsError('invalid-argument', 'Periode tidak valid.');
  const [sp, akun] = await Promise.all([db.collection('penilaianPA').where('periode', '==', per).get(), akunAktifPA()]);
  const by = {}; akun.forEach((a) => { by[a.uid] = a; });
  const items = sp.docs.map((x) => { const v = x.data(), a = by[v.uid] || {}; return { id: x.id, uid: v.uid, nama: a.nama || v.nama || '', divisi: a.divisi || '', subDivisi: a.subDivisi || '', outlet: a.outlet || '', posisi: a.posisi || '', nonaktif: !by[v.uid],
    skor: v.skor, keterangan: v.keterangan || '', catatan: v.catatan || '', kriteria: v.kriteria || [], sumber: v.sumber || {}, olehNama: v.olehNama || '', pada: v.pada && v.pada.toDate ? v.pada.toDate().toISOString() : '' }; });
  const sudah = new Set(items.map((x) => x.uid));
  return { periode: per, items: items.sort((a, b) => a.nama.localeCompare(b.nama)), belum: akun.filter((a) => !sudah.has(a.uid)) };
});
exports.paRiwayat = onCall(async (req) => {
  const p = await peranPengguna(req), uid = String((req.data && req.data.uid) || '');
  if (!p.izin.lihatKaryawan) { const { anggota } = await timDari(p.uid); if (!anggota.some((a) => a.uid === uid)) throw new HttpsError('permission-denied', 'Hanya HRD atau atasan karyawan ini.'); }
  const sp = await db.collection('penilaianPA').where('uid', '==', uid).get();
  return { items: sp.docs.map((x) => { const v = x.data(); return { id: x.id, periode: v.periode, skor: v.skor, keterangan: v.keterangan || '', catatan: p.izin.lihatKaryawan ? (v.catatan || '') : '', kriteria: v.kriteria || [] }; }).sort((a, b) => b.periode.localeCompare(a.periode)) };
});
exports.paSaya = onCall(async (req) => {
  const uid = butuhLogin(req), sp = await db.collection('penilaianPA').where('uid', '==', uid).get();
  return { items: sp.docs.map((x) => { const v = x.data(); return { periode: v.periode, skor: v.skor, keterangan: v.keterangan || '', kriteria: v.kriteria || [] }; }).sort((a, b) => b.periode.localeCompare(a.periode)) };
});
exports.paHapus = onCall(async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const id = String((req.data && req.data.id) || '');
  if (!/^[\w-]{3,80}_\d{4}-Q[1-4]$/.test(id)) throw new HttpsError('invalid-argument', 'Data tidak valid.');
  await db.doc('penilaianPA/' + id).delete(); await denyut('pa'); return { ok: true };
});
// ---------------------------------------------------------------- Karir & Pengembangan (feedback HRD #22 & #24, 11 Des 2026)
// 1) Hasil psikotes: laporan Google Doc HRD ("LAPORAN HASIL PSIKOTES", Nama : …, HASIL IST/PAPI/KRAEPELIN/DISC/PERSONALITY,
//    ANALISA KESESUAIAN …, KESIMPULAN AKHIR HR). HRD menempel tautan dok ATAU folder (dibaca berjenjang), nama dicocokkan ke akun.
//    Disimpan di psikotesKaryawan/{uid}_{docId}; karyawan melihat gambaran umum, tipe & kesimpulan (bila tampil ≠ false).
// 2) Riwayat training: trainingKaryawan/{auto} — dari sheet penilaian training (Nama + Total Nilai/Nilai Akhir) atau input manual.
const BULAN_ID = { JAN: 1, JANUARI: 1, FEB: 2, FEBRUARI: 2, MAR: 3, MARET: 3, APR: 4, APRIL: 4, MEI: 5, MAY: 5, JUN: 6, JUNI: 6, JUL: 7, JULI: 7, AGU: 8, AGUSTUS: 8, AGS: 8, AUG: 8, SEP: 9, SEPT: 9, SEPTEMBER: 9, OKT: 10, OKTOBER: 10, OCT: 10, NOV: 11, NOVEMBER: 11, DES: 12, DESEMBER: 12, DEC: 12 };
function tglDariTeks(s) { const m = String(s || '').toUpperCase().match(/(\d{1,2})\s+([A-Z]{3,9})\s+(\d{4})/); if (!m || !BULAN_ID[m[2]]) return ''; return m[3] + '-' + String(BULAN_ID[m[2]]).padStart(2, '0') + '-' + m[1].padStart(2, '0'); }
const ambilTeks = async (u) => { const r = await fetch(u); if (!r.ok) throw new HttpsError('unavailable', 'Tidak bisa dibuka (' + r.status + '). Pastikan aksesnya "siapa saja yang punya link".'); return r.text(); };
// isi folder Drive publik (embeddedfolderview) → dok Google Docs, berjenjang
async function isiFolderDrive(id, jalur, keluar, seen, dalam) {
  if (seen.has(id) || dalam > 5 || seen.size > 80) return; seen.add(id);
  const h = await ambilTeks('https://drive.google.com/embeddedfolderview?id=' + id), re = /<a href="([^"]+)"[^>]*>[\s\S]*?flip-entry-title">([^<]*)/g; let m; const sub = [];
  while ((m = re.exec(h))) { const u = m[1], t = m[2].replace(/&amp;/g, '&').trim(), f = u.match(/folders\/([\w-]+)/), d = u.match(/document\/d\/([\w-]+)/);
    if (f) sub.push([f[1], jalur.concat(t)]); else if (d) keluar.push({ id: d[1], judul: t, jalur: jalur.join(' / ') }); }
  for (const [f, j] of sub) await isiFolderDrive(f, j, keluar, seen, dalam + 1);
}
// laporan psikotes (teks) → ringkasan terstruktur
function bacaPsikotes(teks) {
  const L = String(teks || '').replace(/^﻿/, '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim());
  const iNama = L.findIndex((l) => /^Nama\s*:/i.test(l)); if (iNama < 0) return null;
  const nama = L[iNama].replace(/^Nama\s*:\s*/i, '').trim(); if (!nama || !L.some((l) => /^\d+\.\s*HASIL\s/i.test(l))) return null;
  const jenis = ((L.find((l) => /^Jenis Pemeriksaan\s*:/i.test(l)) || '').split(':')[1] || '').trim();
  const bagian = []; let cur = null;
  for (const l of L.slice(iNama + 1)) {
    if (!l) continue;
    if (/^\d+\.\s+[A-Z][A-Z0-9 &/().,-]{4,}$/.test(l) && !/^\d+\.\s+REKAP/i.test(l)) { cur = { judul: l.replace(/^\d+\.\s+/, '').replace(/\s+/g, ' ').slice(0, 80), baris: [] }; bagian.push(cur); continue; }
    if (cur) cur.baris.push(l.slice(0, 600));
  }
  const setelah = (b, kunci) => { const i = b.baris.findIndex((x) => kunci.test(x)); if (i < 0) return ''; const o = [];
    for (const x of b.baris.slice(i + 1)) { if (/^(Kelebihan|Kekurangan|ASPEK|RISIKO|Risiko|REKOMENDASI)/i.test(x)) break; o.push(x); } return o.join(' ').slice(0, 900); };
  const tes = [], rekomendasi = []; let tipeDisc = '', tipeKepribadian = '', kesimpulan = '';
  for (const b of bagian) {
    const J = b.judul.toUpperCase();
    if (J.startsWith('HASIL ')) { const g = setelah(b, /^Gambaran Umum/i) || b.baris.slice(0, 2).join(' ').slice(0, 600); tes.push({ judul: b.judul.replace(/^HASIL\s+/i, '').replace(/\bKOSTI[CK]+\b/i, 'KOSTICK').replace(/KRAPELIN/i, 'KRAEPELIN').slice(0, 60), gambaran: g });
      const isi = b.baris.join(' '), bersih = (x) => x.replace(/\*/g, '').trim();
      if (/DISC/.test(J)) { const tp = isi.match(/dominasi tipe\s*:?\s*([^.]{3,80})/i); if (tp) tipeDisc = bersih(tp[1]); }
      else if (/PERSONAL/.test(J)) { const tp = isi.match(/tipe(?: kepribadian)?\s*:\s*([^.]{3,80})/i); if (tp) tipeKepribadian = bersih(tp[1]); } }
    else if (J.startsWith('ANALISA KESESUAIAN') || J.startsWith('HASIL FOCUS')) { const i = b.baris.findIndex((x) => /^REKOMENDASI/i.test(x)); let v = i >= 0 ? (b.baris[i].split(':')[1] || '').trim() : '';
      if (!v && i >= 0) v = b.baris.slice(i + 1).find((x) => /[A-Z]{4}/.test(x) && x === x.toUpperCase()) || '';
      if (v) rekomendasi.push({ judul: b.judul.replace(/^ANALISA KESESUAIAN\s*/i, '').replace(/^SEBAGAI\s*/i, '') || b.judul, nilai: v.replace(/\*/g, '').slice(0, 80) }); }
    else if (J.startsWith('KESIMPULAN')) kesimpulan = b.baris.join('\n').slice(0, 3000);
  }
  return { nama: nama.slice(0, 80), jenis: jenis.slice(0, 80), tes: tes.slice(0, 8), tipeDisc: tipeDisc.slice(0, 80), tipeKepribadian: tipeKepribadian.slice(0, 80), rekomendasi: rekomendasi.slice(0, 6), kesimpulan,
    bagian: bagian.slice(0, 20).map((b) => ({ judul: b.judul, teks: b.baris.join('\n').slice(0, 6000) })) };
}
// sheet penilaian training: header "Nama …" (1–2 baris) + kolom Total Nilai / Nilai Akhir / Skor; kolom setelahnya = catatan
function bacaTabTraining(rows, tab) {
  const isNama = (c) => /^NAMA( LENGKAP| KARYAWAN| PESERTA)?$/.test(String(c).replace(/\s+/g, ' ').trim().toUpperCase());
  const r0 = rows.slice(0, 15).findIndex((r) => r.some(isNama)); if (r0 < 0) return null;
  const A = rows[r0].map((c) => String(c).replace(/\s+/g, ' ').trim()), c0 = A.findIndex(isNama), B = (rows[r0 + 1] || []).map((c) => String(c).replace(/\s+/g, ' ').trim());
  const dua = !B[c0] && B.filter(Boolean).length >= 2, H = A.map((a, i) => (dua && B[i]) ? B[i] : a), G = []; let g = '';
  A.forEach((a, i) => { if (a) g = a; G[i] = g; });
  const U = H.map((h) => h.toUpperCase()), iTot = U.findIndex((h, i) => i > c0 && /^(TOTAL NILAI|NILAI AKHIR|TOTAL|NILAI TOTAL|SKOR|NILAI)$/.test(h)); if (iTot < 0) return null;
  const komp = [], cat = [];
  for (let i = c0 + 1; i < H.length; i++) { if (!H[i] || i === iTot) continue; if (i < iTot) komp.push(i); else if (/CATATAN/i.test(G[i]) || /CATATAN|KETERANGAN/i.test(H[i])) cat.push(i); }
  const out = [];
  rows.slice(r0 + (dua ? 2 : 1)).forEach((r, k) => { const nama = String(r[c0] || '').replace(/\s+/g, ' ').trim(); if (!nama || !/[a-z]/i.test(nama) || nama.length < 3) return;
    const nilai = angkaSheet(r[iTot]); if (String(r[iTot] || '').trim() === '' || !(nilai >= 0 && nilai <= 100)) return;
    out.push({ tab, baris: r0 + (dua ? 2 : 1) + k + 1, nama: nama.slice(0, 80), nilai: Math.round(nilai * 10) / 10,
      rincian: komp.map((i) => ({ nama: H[i].slice(0, 60), nilai: angkaSheet(r[i]) })).filter((x, j) => String(r[komp[j]] || '').trim() !== '').slice(0, 10),
      catatan: cat.map((i) => { const v = String(r[i] || '').trim(); return v && v !== '-' ? (cat.length > 1 ? H[i] + ': ' : '') + v : ''; }).filter(Boolean).join('\n').slice(0, 800) }); });
  return { tab, kolomNilai: H[iTot], n: out.length, rows: out };
}
const hasilTraining = (n, batas) => (n == null || n === '' ? 'Ikut' : Number(n) >= batas ? 'Lulus' : 'Belum lulus');
// laporan pabrik sering hanya nama panggilan ("Arga", "Jinan"): cocokkan per kata utuh, dipersempit divisi bila dari folder Pabrik
function cocokPanggilan(rows, akun) {
  const kata = (x) => String(x || '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length >= 3);
  rows.filter((r) => !r.uid).forEach((r) => { const k = kata(r.nama); if (!k.length) return;
    let c = akun.filter((a) => { const ka = kata(a.nama); return k.every((w) => ka.includes(w)); });
    if (c.length > 1 && /pabrik|produksi|factory/i.test(r.jalur || '')) { const p = c.filter((a) => /prod|pabrik|factory|baker|packing|driver/i.test([a.divisi, a.subDivisi, a.outlet].join(' '))); if (p.length) c = p; }
    if (c.length === 1) { r.uid = c[0].uid; r.namaWeb = c[0].nama; r.cocok = 'mirip'; } });
}
exports.karirPratinjauPsikotes = onCall({ timeoutSeconds: 300, memory: '512MiB' }, async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const urls = (Array.isArray(req.data && req.data.urls) ? req.data.urls : []).map((u) => String(u || '').trim()).filter(Boolean).slice(0, 10);
  if (!urls.length) throw new HttpsError('invalid-argument', 'Tempel tautan dokumen atau folder hasil psikotes.');
  const dok = [], galat = [], seen = new Set();
  for (const u of urls) { const f = u.match(/folders\/([\w-]{15,})/), d = u.match(/document\/d\/([\w-]{20,})/);
    try { if (f) await isiFolderDrive(f[1], [], dok, seen, 0); else if (d) dok.push({ id: d[1], judul: '', jalur: '' }); else galat.push(u.slice(0, 80) + ': bukan tautan Google Doc/folder'); }
    catch (e) { galat.push(u.slice(0, 80) + ': ' + e.message); } }
  const unik = [...new Map(dok.map((x) => [x.id, x])).values()].slice(0, 120), rows = []; let dibaca = 0, dilewati = 0;
  for (let i = 0; i < unik.length; i += 8) await Promise.all(unik.slice(i, i + 8).map(async (x) => {
    try { const p = bacaPsikotes(await ambilTeks('https://docs.google.com/document/d/' + x.id + '/export?format=txt')); dibaca++;
      if (!p) { dilewati++; return; } rows.push({ ...p, docId: x.id, judul: x.judul.slice(0, 120), jalur: x.jalur.slice(0, 200), tanggal: tglDariTeks(x.jalur) || tglDariTeks(x.judul) }); }
    catch (e) { galat.push((x.judul || x.id) + ': ' + e.message); } }));
  const [akun, semua] = await Promise.all([akunAktifPA(), akunAktifPA(true)]); cocokkanNamaPA(rows, akun); cocokPanggilan(rows, akun); cocokkanMiripPA(rows, akun, semua);
  const ada = new Set((await db.collection('psikotesKaryawan').select().get()).docs.map((x) => x.id));
  rows.forEach((r) => { r.sudah = !!(r.uid && ada.has(r.uid + '_' + r.docId)); });
  // satu orang bisa punya 2 salinan laporan (folder pribadi + folder rekap): pakai yang terpanjang
  const per = {}; rows.forEach((r) => { const k = r.uid || ('?' + namaKunci(r.nama)); const t = r.bagian.reduce((s, b) => s + b.teks.length, 0); if (!per[k] || t > per[k].t) per[k] = { r, t }; });
  const akhir = Object.values(per).map((x) => x.r).sort((a, b) => (b.uid ? 1 : 0) - (a.uid ? 1 : 0) || a.nama.localeCompare(b.nama));
  return { rows: akhir, dibaca, dilewati, galat: galat.slice(0, 20), akun: akun.map((a) => ({ uid: a.uid, nama: a.nama, sub: [a.divisi, a.subDivisi, a.outlet].filter(Boolean).join(' · ') })) };
});
exports.karirSimpanPsikotes = onCall({ timeoutSeconds: 120 }, async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), rows = (Array.isArray(req.data && req.data.rows) ? req.data.rows : []).slice(0, 150); if (!rows.length) throw new HttpsError('invalid-argument', 'Tidak ada laporan dipilih.');
  const olehNama = await namaPengguna(oleh), pada = admin.firestore.FieldValue.serverTimestamp(), T = (v, n) => String(v == null ? '' : v).slice(0, n).trim();
  const ids = [...new Set(rows.map((r) => String(r.uid || '')).filter((u) => /^[\w-]{3,80}$/.test(u)))], kw = {};
  if (ids.length) (await db.getAll(...ids.map((u) => db.doc('karyawan/' + u)))).forEach((x) => { if (x.exists) kw[x.id] = x.data(); });
  const batch = db.batch(); let n = 0;
  for (const r of rows) { const uid = String(r.uid || ''), docId = String(r.docId || ''); if (!kw[uid] || !/^[\w-]{20,80}$/.test(docId)) continue;
    batch.set(db.doc('psikotesKaryawan/' + uid + '_' + docId), { uid, nama: kw[uid].namaLengkap || '', namaLaporan: T(r.nama, 80), docId, judul: T(r.judul, 120), jalur: T(r.jalur, 200),
      tanggal: /^\d{4}-\d{2}-\d{2}$/.test(r.tanggal || '') ? r.tanggal : '', jenis: T(r.jenis, 80), tipeDisc: T(r.tipeDisc, 80), tipeKepribadian: T(r.tipeKepribadian, 80),
      tes: (r.tes || []).slice(0, 8).map((x) => ({ judul: T(x.judul, 60), gambaran: T(x.gambaran, 900) })), rekomendasi: (r.rekomendasi || []).slice(0, 6).map((x) => ({ judul: T(x.judul, 80), nilai: T(x.nilai, 80) })),
      kesimpulan: T(r.kesimpulan, 3000), bagian: (r.bagian || []).slice(0, 20).map((b) => ({ judul: T(b.judul, 80), teks: T(b.teks, 6000) })), tampil: r.tampil !== false, oleh, olehNama, pada }); n++; }
  if (n) await batch.commit(); await denyut('karir'); return { ok: true, n };
});
exports.karirPratinjauTraining = onCall({ timeoutSeconds: 120 }, async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const id = idSheetDariUrl(req.data && req.data.url); if (!id) throw new HttpsError('invalid-argument', 'Tempel tautan Google Sheet penilaian training.');
  const t = await tabSheet(id), tabs = [];
  for (const [nm, gid] of Object.entries(t.tab)) { const x = bacaTabTraining(await csvTab(id, gid), nm); if (x && x.n) tabs.push(x); }
  const [akun, semua] = await Promise.all([akunAktifPA(), akunAktifPA(true)]); tabs.forEach((x) => { cocokkanNamaPA(x.rows, akun); cocokkanMiripPA(x.rows, akun, semua); });
  return { id, judul: t.judul, tabs, tanggal: tglDariTeks(t.judul), akun: akun.map((a) => ({ uid: a.uid, nama: a.nama, sub: [a.divisi, a.subDivisi, a.outlet].filter(Boolean).join(' · ') })) };
});
// IDP (Individual Development Plan) versi detail: satu tab per karyawan di sheet IDP HRD (dashboard + tab per orang).
// Bagian: 1. IDENTITAS (ID Karyawan → nomorPegawai), 2. RINGKASAN HASIL PSIKOTES, 3A–3E tabel tes, 4. CATATAN & REKOMENDASI.
// Disimpan di idpKaryawan/{uid}; data pribadi (tgl lahir, jenis kelamin, pendidikan) TIDAK disimpan.
const IDP_LABEL = { 'NAMA LENGKAP': 'nama', 'ID KARYAWAN': 'idKaryawan', 'JABATAN': 'jabatan', 'DEPARTEMEN / DIVISI': 'divisi', 'LOKASI KERJA': 'lokasi', 'TANGGAL BERGABUNG': 'tanggalBergabung', 'TANGGAL ASSESSMENT': 'tanggalAssessment', 'ASSESSOR': 'assessor', 'PELAKSANA TES': 'pelaksana' };
function bacaIdp(rows, tab) {
  const bersih = (v) => String(v == null ? '' : v).replace(/\r/g, '').trim();
  if (!rows.slice(0, 5).some((r) => r.some((c) => /INDIVIDUAL DEVELOPMENT PLAN/i.test(c)))) return null;
  const id = {}, bagian = []; let cur = null, kolom = null;
  for (const r0 of rows) {
    const r = r0.map(bersih), isi = r.filter(Boolean); if (!isi.length) { if (cur) kolom = cur.kolom ? kolom : null; continue; }
    if (isi.length === 1 && /^\d+[A-Z]?\.\s+\S/.test(isi[0])) { cur = { judul: isi[0].replace(/\s+/g, ' ').slice(0, 80), kolom: null, baris: [], catatan: [] }; bagian.push(cur); kolom = null; continue; }
    if (!cur) continue;
    if (/IDENTITAS/i.test(cur.judul)) { r.forEach((c, i) => { const k = IDP_LABEL[c.toUpperCase()]; if (k) id[k] = bersih(r[i + 1]).slice(0, 100); }); continue; }
    if (/^4\.|CATATAN|REKOMENDASI/i.test(cur.judul) && !/^\d[A-Z]\./.test(cur.judul)) { cur.catatan.push({ label: isi[0].slice(0, 60), teks: isi.slice(1).join('\n').slice(0, 2500) }); continue; }
    if (!cur.kolom) { cur.kolom = isi.map((c) => c.slice(0, 60)); kolom = r.map((c, i) => (c ? i : -1)).filter((i) => i >= 0); continue; }
    const v = kolom.map((i, j) => { const akhir = j + 1 < kolom.length ? kolom[j + 1] : r.length; return r.slice(i, akhir).filter(Boolean).join(' ').slice(0, 600); });
    if (v.some(Boolean)) cur.baris.push(v);
  }
  if (!id.nama) return null;
  const tabel = bagian.filter((b) => b.kolom && b.baris.length).slice(0, 10).map((b) => ({ judul: b.judul, kolom: b.kolom, baris: b.baris.slice(0, 30) }));
  const cat = (re) => { for (const b of bagian) for (const c of b.catatan) if (re.test(c.label)) return c.teks; return ''; };
  const ring = tabel.find((t) => /RINGKASAN/i.test(t.judul));
  return { tab, ...id, ringkasan: ring ? ring.baris.map((b) => ({ tes: b[0], hasil: b.slice(1).join(' ') })) : [], tabel: tabel.filter((t) => t !== ring),
    kekuatan: cat(/KEKUATAN/i), pengembangan: cat(/AREA PENGEMBANGAN|PENGEMBANGAN/i), catatanHrd: cat(/CATATAN/i),
    lain: bagian.flatMap((b) => b.catatan).filter((c) => !/KEKUATAN|PENGEMBANGAN|CATATAN/i.test(c.label)).slice(0, 14) };
}
const idpObservasi = (p) => (p.lain || []).filter((c) => c.teks && !/^aspek$/i.test(c.label)).slice(0, 10);
exports.karirPratinjauIdp = onCall({ timeoutSeconds: 180, memory: '512MiB' }, async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const id = idSheetDariUrl(req.data && req.data.url); if (!id) throw new HttpsError('invalid-argument', 'Tempel tautan Google Sheet IDP.');
  const t = await tabSheet(id), rows = [], galat = [], ent = Object.entries(t.tab);
  for (let i = 0; i < ent.length; i += 6) await Promise.all(ent.slice(i, i + 6).map(async ([nm, gid]) => {
    try { const p = bacaIdp(await csvTab(id, gid), nm); if (p) { p.gid = gid; p.observasi = idpObservasi(p); delete p.lain; rows.push(p); } } catch (e) { galat.push(nm + ': ' + e.message); } }));
  const [akun, semua] = await Promise.all([akunAktifPA(), akunAktifPA(true)]), byNip = {};
  semua.forEach((a) => { const k = idNorm(a.nip); if (k) (byNip[k] = byNip[k] || []).push(a); });
  rows.forEach((r) => { const k = idNorm(r.idKaryawan), c = (byNip[k] || []).sort((a, b) => (b.aktif ? 1 : 0) - (a.aktif ? 1 : 0)); if (!c.length) return;
    const a = c[0]; r.uid = a.uid; r.namaWeb = a.nama; r.cocok = 'id'; if (!a.aktif) r.nonaktif = true;
    if (skorNama(r.nama, a.nama) < 0.5 && namaKunci(a.nama) !== namaKunci(r.nama)) { r.ragu = true; r.saran = 'ID Karyawan cocok dengan ' + a.nama + ', tapi namanya berbeda — periksa'; } });
  const sisa = rows.filter((r) => !r.uid); cocokkanNamaPA(sisa, akun); cocokkanMiripPA(sisa, akun, semua);
  sisa.forEach((r) => { if (!r.uid && r.arsip && r.arsip.length) { r.uid = r.arsip[0]; r.nonaktif = true; const a = semua.find((x) => x.uid === r.uid); r.namaWeb = a ? a.nama : ''; r.cocok = 'mirip'; } });
  const ada = new Set((await db.collection('idpKaryawan').select().get()).docs.map((x) => x.id)); rows.forEach((r) => { r.sudah = !!(r.uid && ada.has(r.uid)); });
  const pakaiArsip = new Set(rows.filter((r) => r.nonaktif).map((r) => r.uid));
  return { id, judul: t.judul, rows: rows.sort((a, b) => a.nama.localeCompare(b.nama)), galat,
    akun: akun.map((a) => ({ uid: a.uid, nama: a.nama, sub: [a.divisi, a.subDivisi, a.outlet].filter(Boolean).join(' · ') })).concat(semua.filter((a) => pakaiArsip.has(a.uid)).map((a) => ({ uid: a.uid, nama: a.nama, sub: 'akun nonaktif' }))) };
});
exports.karirSimpanIdp = onCall({ timeoutSeconds: 120 }, async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, rows = (Array.isArray(d.rows) ? d.rows : []).slice(0, 120); if (!rows.length) throw new HttpsError('invalid-argument', 'Tidak ada IDP dipilih.');
  const T = (v, n) => String(v == null ? '' : v).slice(0, n).trim(), olehNama = await namaPengguna(oleh), pada = admin.firestore.FieldValue.serverTimestamp();
  const ids = [...new Set(rows.map((r) => String(r.uid || '')).filter((u) => /^[\w-]{3,80}$/.test(u)))], kw = {};
  if (ids.length) (await db.getAll(...ids.map((u) => db.doc('karyawan/' + u)))).forEach((x) => { if (x.exists) kw[x.id] = x.data(); });
  const batch = db.batch(); let n = 0;
  for (const r of rows) { const uid = String(r.uid || ''); if (!kw[uid]) continue;
    batch.set(db.doc('idpKaryawan/' + uid), { uid, nama: kw[uid].namaLengkap || '', namaSheet: T(r.nama, 100), idKaryawan: T(r.idKaryawan, 30), jabatan: T(r.jabatan, 80), divisi: T(r.divisi, 80), lokasi: T(r.lokasi, 80),
      tanggalAssessment: T(r.tanggalAssessment, 40), tanggal: tglDariTeks(r.tanggalAssessment), assessor: T(r.assessor, 60), pelaksana: T(r.pelaksana, 60),
      ringkasan: (r.ringkasan || []).slice(0, 10).map((x) => ({ tes: T(x.tes, 80), hasil: T(x.hasil, 800) })),
      tabel: (r.tabel || []).slice(0, 10).map((t) => ({ judul: T(t.judul, 80), kolom: (t.kolom || []).slice(0, 8).map((k) => T(k, 60)), baris: (t.baris || []).slice(0, 30).map((b) => ({ v: (Array.isArray(b) ? b : b.v || []).slice(0, 8).map((x) => T(x, 600)) })) })),
      kekuatan: T(r.kekuatan, 2500), pengembangan: T(r.pengembangan, 2500), catatanHrd: T(r.catatanHrd, 2500), observasi: (r.observasi || []).slice(0, 10).map((o) => ({ label: T(o.label, 60), teks: T(o.teks, 1500) })),
      sumber: { sheetId: T(d.sheetId, 80), judul: T(d.judul, 120), tab: T(r.tab, 60), gid: T(r.gid, 20) }, tampil: r.tampil !== false, oleh, olehNama, pada }); n++; }
  if (n) await batch.commit(); await denyut('karir'); return { ok: true, n };
});
exports.karirSimpanTraining = onCall({ timeoutSeconds: 120 }, async (req) => {
  const oleh = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}, T = (v, n) => String(v == null ? '' : v).slice(0, n).trim();
  const training = T(d.training, 100), tanggal = String(d.tanggal || ''), batas = Math.max(0, Math.min(100, Number(d.batas) || 70));
  if (!training) throw new HttpsError('invalid-argument', 'Isi nama training.'); if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) throw new HttpsError('invalid-argument', 'Isi tanggal training.');
  const rows = (Array.isArray(d.rows) ? d.rows : []).slice(0, 300); if (!rows.length) throw new HttpsError('invalid-argument', 'Pilih minimal satu peserta.');
  const ids = [...new Set(rows.map((r) => String(r.uid || '')).filter((u) => /^[\w-]{3,80}$/.test(u)))], kw = {};
  for (let i = 0; i < ids.length; i += 300) (await db.getAll(...ids.slice(i, i + 300).map((u) => db.doc('karyawan/' + u)))).forEach((x) => { if (x.exists) kw[x.id] = x.data(); });
  const sesi = (tanggal + '_' + training.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 90), olehNama = await namaPengguna(oleh), pada = admin.firestore.FieldValue.serverTimestamp(), s = d.sumber || {};
  let batch = db.batch(), n = 0, dalam = 0;
  for (const r of rows) { const uid = String(r.uid || ''); if (!kw[uid]) continue;
    const nilai = r.nilai === '' || r.nilai == null || !isFinite(Number(r.nilai)) ? null : Math.max(0, Math.min(100, Math.round(Number(r.nilai) * 10) / 10));
    const hasil = ['Lulus', 'Belum lulus', 'Ikut', 'Tidak hadir'].includes(r.hasil) ? r.hasil : hasilTraining(nilai, batas);
    batch.set(db.doc('trainingKaryawan/' + sesi + '__' + uid), { uid, nama: kw[uid].namaLengkap || '', training, tanggal, sesi, penyelenggara: T(d.penyelenggara, 80), batas, nilai, hasil,
      rincian: (r.rincian || []).slice(0, 10).map((k) => ({ nama: T(k.nama, 60), nilai: Number(k.nilai) || 0 })), catatan: T(r.catatan, 800),
      sumber: { sheetId: T(s.sheetId, 80), judul: T(s.judul, 120), tab: T(s.tab, 60), baris: Number(r.baris) || 0, namaSheet: T(r.namaSheet, 80) }, oleh, olehNama, pada });
    n++; if (++dalam >= 400) { await batch.commit(); batch = db.batch(); dalam = 0; } }
  if (dalam) await batch.commit(); await denyut('karir'); return { ok: true, n, sesi };
});
// Pengaturan global tampil ke karyawan (settings/karir). Belum diatur = disembunyikan (permintaan owner 11 Des).
const pengaturanKarir = async () => { const x = await db.doc('settings/karir').get(), v = x.exists ? x.data() : {}; return { tampilIdp: v.tampilIdp === true, tampilPsikotes: v.tampilPsikotes === true }; };
exports.karirDaftar = onCall({ timeoutSeconds: 60 }, async (req) => {
  await pastikanIzin(req, 'lihatKaryawan');
  const [sp, st, akun, si, pengaturan] = await Promise.all([db.collection('psikotesKaryawan').select('uid', 'nama', 'tanggal', 'tipeDisc', 'tipeKepribadian', 'rekomendasi', 'tampil', 'judul').get(), db.collection('trainingKaryawan').get(), akunAktifPA(),
    db.collection('idpKaryawan').select('uid', 'nama', 'jabatan', 'divisi', 'tanggal', 'tanggalAssessment', 'tampil').get(), pengaturanKarir()]);
  return { akun, pengaturan, psikotes: sp.docs.map((x) => ({ id: x.id, ...x.data() })), idp: si.docs.map((x) => ({ id: x.id, ...x.data() })),
    training: st.docs.map((x) => { const v = x.data(); return { id: x.id, uid: v.uid, nama: v.nama, training: v.training, tanggal: v.tanggal, sesi: v.sesi, penyelenggara: v.penyelenggara || '', batas: v.batas, nilai: v.nilai, hasil: v.hasil, rincian: v.rincian || [], catatan: v.catatan || '', sumber: v.sumber || {} }; }) };
});
exports.karirDetail = onCall(async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const uid = String((req.data && req.data.uid) || ''); if (!/^[\w-]{3,80}$/.test(uid)) throw new HttpsError('invalid-argument', 'Data tidak valid.');
  const [sp, si] = await Promise.all([db.collection('psikotesKaryawan').where('uid', '==', uid).get(), db.doc('idpKaryawan/' + uid).get()]);
  const idp = si.exists ? (({ pada, ...v }) => ({ id: si.id, ...v }))(si.data()) : null;
  return { idp, psikotes: sp.docs.map((x) => { const v = x.data(); delete v.pada; return { id: x.id, ...v }; }).sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal))) };
});
exports.karirUbah = onCall(async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const d = req.data || {}, id = String(d.id || '');
  if (d.jenis === 'psikotes') { if (!/^[\w-]{3,80}_[\w-]{20,80}$/.test(id)) throw new HttpsError('invalid-argument', 'Data tidak valid.'); const ref = db.doc('psikotesKaryawan/' + id);
    if (d.hapus) await ref.delete(); else await ref.update({ tampil: !!d.tampil }); }
  else if (d.jenis === 'training') { if (!/^[\w-]{3,200}$/.test(id)) throw new HttpsError('invalid-argument', 'Data tidak valid.'); const ref = db.doc('trainingKaryawan/' + id);
    if (d.hapus) await ref.delete(); else { const nilai = d.nilai === '' || d.nilai == null ? null : Math.max(0, Math.min(100, Number(d.nilai)));
      await ref.update({ nilai, hasil: ['Lulus', 'Belum lulus', 'Ikut', 'Tidak hadir'].includes(d.hasil) ? d.hasil : 'Ikut', catatan: String(d.catatan || '').slice(0, 800) }); } }
  else if (d.jenis === 'idp') { if (!/^[\w-]{3,80}$/.test(id)) throw new HttpsError('invalid-argument', 'Data tidak valid.'); const ref = db.doc('idpKaryawan/' + id);
    if (d.hapus) await ref.delete(); else await ref.update({ tampil: !!d.tampil }); }
  else if (d.jenis === 'pengaturan') { await db.doc('settings/karir').set({ tampilIdp: d.tampilIdp === true, tampilPsikotes: d.tampilPsikotes === true, oleh: req.auth.uid, pada: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); }
  else if (d.jenis === 'sesi') { const sesi = String(d.sesi || ''); if (!sesi) throw new HttpsError('invalid-argument', 'Data tidak valid.');
    const s = await db.collection('trainingKaryawan').where('sesi', '==', sesi).get(); const b = db.batch(); s.docs.forEach((x) => b.delete(x.ref)); await b.commit(); }
  else throw new HttpsError('invalid-argument', 'Jenis tidak dikenal.');
  await denyut('karir'); return { ok: true };
});
exports.karirSaya = onCall(async (req) => {
  const uid = butuhLogin(req), [sp0, st, si, atur] = await Promise.all([db.collection('psikotesKaryawan').where('uid', '==', uid).get(), db.collection('trainingKaryawan').where('uid', '==', uid).get(), db.doc('idpKaryawan/' + uid).get(), pengaturanKarir()]);
  const iv = si.exists && atur.tampilIdp ? si.data() : null, sp = atur.tampilPsikotes ? sp0 : { docs: [] };
  return { idp: iv && iv.tampil !== false ? { jabatan: iv.jabatan || '', tanggalAssessment: iv.tanggalAssessment || '', ringkasan: iv.ringkasan || [], tabel: iv.tabel || [], kekuatan: iv.kekuatan || '', pengembangan: iv.pengembangan || '' } : null, psikotes: sp.docs.map((x) => x.data()).filter((v) => v.tampil !== false).map((v) => ({ tanggal: v.tanggal || '', jenis: v.jenis || '', tipeDisc: v.tipeDisc || '', tipeKepribadian: v.tipeKepribadian || '', tes: v.tes || [], kesimpulan: v.kesimpulan || '' })).sort((a, b) => b.tanggal.localeCompare(a.tanggal)),
    training: st.docs.map((x) => { const v = x.data(); return { training: v.training, tanggal: v.tanggal, penyelenggara: v.penyelenggara || '', nilai: v.nilai, hasil: v.hasil, rincian: v.rincian || [] }; }).sort((a, b) => b.tanggal.localeCompare(a.tanggal)) };
});
exports.tandaiCekCuti = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'setujuiCuti'), d = req.data || {}, tahun = tahunDari(d), kunci = String(d.kunci || '');
  if (!/^[\w:#.-]{3,120}$/.test(kunci)) throw new HttpsError('invalid-argument', 'Kunci tidak valid.');
  const ref = db.doc('cekCutiTanda/' + tahun);
  if (d.batal) await ref.set({ baris: { [kunci]: admin.firestore.FieldValue.delete() } }, { merge: true });
  else await ref.set({ baris: { [kunci]: { oleh, olehNama: await namaPengguna(oleh), pada: new Date().toISOString(), catatan: String(d.catatan || '').trim().slice(0, 200) } } }, { merge: true });
  return { ok: true };
});
// HRD: catat cuti tahunan yang sudah terpakai sebelum tercatat di web (Jan–Sep 2026, dari catatan HRD / Metavest)
exports.simpanPenyesuaianCuti = onCall(async (req) => {
  const oleh = await pastikanIzin(req, 'setujuiCuti'), d = req.data || {}, uid = String(d.uid || ''), tahun = String(d.tahun || '');
  if (!/^[\w-]{3,80}$/.test(uid) || !/^\d{4}$/.test(tahun)) throw new HttpsError('invalid-argument', 'Data tidak valid.');
  const hari = Math.round(Number(d.hari)); if (!isFinite(hari) || hari < 0 || hari > 60) throw new HttpsError('invalid-argument', 'Jumlah hari 0–60.');
  const ref = db.doc('cutiPenyesuaian/' + uid + '_' + tahun);
  if (!hari) await ref.delete(); else await ref.set({ uid, tahun, hari, catatan: String(d.catatan || '').trim().slice(0, 200), oleh, olehNama: await namaPengguna(oleh), pada: admin.firestore.FieldValue.serverTimestamp() });
  await denyut('cuti'); return { ok: true };
});
exports.cekCuti = onCall(async (req) => { const uid = butuhLogin(req), d = req.data || {}; const p = await periksaCuti(uid, d.jenisCuti, d.tanggalMulai, d.tanggalSelesai, ''); delete p.jenis; return p; });
exports.simpanAturanCuti = onCall(async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const d = req.data || {};
  const list = (Array.isArray(d.list) ? d.list : []).slice(0, 40).map(rapikanJenisCuti).filter(Boolean);
  if (!list.filter((x) => x.aktif).length) throw new HttpsError('invalid-argument', 'Minimal satu jenis cuti aktif.');
  const ids = new Set(); list.forEach((x, i) => { while (ids.has(x.id)) x.id += '-' + i; ids.add(x.id); });
  await db.doc('settings/jenisCutiDetail').set({ list, updatedAt: admin.firestore.FieldValue.serverTimestamp() }); await denyut('cutiAturan');
  await db.doc('settings/jenisCutiList').set({ list: list.filter((x) => x.aktif).map((x) => x.nama), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });   // dipakai halaman lama
  return { ok: true, list };
});

// ---------------------------------------------------------------- Grading karyawan (sheet GRADING SSU)
// 4 level untuk semua divisi: Trainee → Junior → Staff → Senior (manajer & GM tidak memakai grading).
// Level awal diisi HRD. Penilaian grading = form terpisah per periode; Hijau bila nilai ≥ 85.
// Gate System: gagal bila ada SP aktif atau alpha selama periode level (dibatasi 90 hari terakhir).
const GRADE = {
  1: { nama: 'Trainee', durasi: 3, status: { normal: 'Trainee', extended: 'Trainee (Extended)' } },
  2: { nama: 'Junior', durasi: 3, status: { normal: 'Junior', remedi: 'Junior (Remedi)' } },
  3: { nama: 'Staff', durasi: 5, status: { normal: 'Staff', monitoring: 'Staff (Monitoring lanjutan)' } },
  4: { nama: 'Senior', durasi: 3, status: { normal: 'Senior', kandidat: 'Senior (Kandidat SPV / Kapten)' } },
};
// gaji acuan per level (sheet: Sheet10 kasir, tab Baker); divisi lain belum ada acuan
const GAJI_ACUAN = { kasir: { js: [1300000, 1500000, 1600000, 2200000], smg: [1600000, 1800000, 1900000, 2500000] }, baker: [1800000, 2000000, 2200000, 2500000] };
// Aturan grading per JALUR (kelompok divisi). Tiap jalur: divisi yang dicakup, 4 level (nama, durasi, fokus, keterangan syarat,
// output, gaji acuan), dan angka syarat naik. Bawaan = sheet GRADING SSU (tab Outlet Operations & Baker); jalur lain memakai angka sama.
const ANGKA_BAWAAN = { traineeLulus: 13, traineeExtendedMin: 10, extendedMaks: 2, juniorLulus: 80, juniorRemediMin: 70, remediMaks: 3, hijau: 85, staffHijauBeruntun: 5, monitoringMaks: 18 };
const LV = (nama, durasi, fokus, keterangan, output, gaji, gajiSmg) => ({ nama, durasi, fokus, keterangan, output, gaji: gaji || 0, gajiSmg: gajiSmg || 0 });
const GRADING_BAWAAN = {
  kpiBagus: 85, kpiBulan: 3,
  jalur: [
    { id: 'kasir', cakupan: [{ divisi: 'Outlet Operations', sub: 'Cashier Jogja' }, { divisi: 'Outlet Operations', sub: 'Cashier Solo' }, { divisi: 'Outlet Operations', sub: 'Cashier Semarang' }], perArea: true, angka: Object.assign({}, ANGKA_BAWAAN),
      fatal: 'Fraud, manipulasi transaksi, penyalahgunaan uang perusahaan, pelanggaran SOP berat → kontrak dicukupkan / proses disiplin.',
      level: [
        LV('Trainee', 3, 'Adaptasi, attitude, disiplin, SOP dasar, service dasar', 'Skor ≥ 13/18 poin (70%) + rekomendasi SPV, tanpa pelanggaran fatal. Skor 10–12: perpanjangan maks. 2 bulan.', 'Menjalankan SOP & pelayanan dasar dengan pengawasan minimal, siap menjadi Junior.', 1300000, 1600000),
        LV('Junior', 3, 'Kemandirian kerja, konsistensi SOP, stabilitas performa, tanggung jawab', 'Nilai akhir ≥ 80 + rekomendasi SPV, tanpa pelanggaran fatal. Nilai 70–79: remedi 2–3 bulan.', 'Bekerja mandiri, pelayanan stabil, transaksi akurat, siap menjadi Staff. Reward: naik ke Staff + perpanjangan kontrak 6 bulan.', 1500000, 1800000),
        LV('Staff', 5, 'Stabilitas operasional, problem solving, koordinasi tim, kesiapan memimpin', 'Nilai ≥ 85, Hijau 5 bulan berturut-turut, tidak kena Gate System, rekomendasi SPV & Manager. Belum memenuhi: tetap Staff + coaching (maks. 18 bulan).', 'Menjaga operasional outlet, menyelesaikan masalah dasar, menjadi role model.', 1600000, 1900000),
        LV('Senior', 3, 'Leadership operasional, coaching tim, monitoring outlet, kesiapan SPV', 'Evaluasi tiap 3 bulan: nilai ≥ 85 (Hijau), tidak kena Gate System, memenuhi Contribution Log. Merah → turun ke Staff.', 'Role model operasional, menjaga stabilitas tim, kandidat SPV.', 2200000, 2500000),
      ] },
    { id: 'baker', cakupan: [{ divisi: 'Production', sub: 'Baker' }], perArea: false, angka: Object.assign({}, ANGKA_BAWAAN),
      fatal: 'Kontaminasi produk, pelanggaran food safety / K3, salah bahan atau mengubah resep, manipulasi data, alpha (masa trainee) → kontrak tidak dilanjutkan / turun level.',
      level: [
        LV('Trainee', 3, 'Adaptasi area produksi, attitude, disiplin, SOP produksi, hygiene & food safety', 'Skor ≥ 13/18 poin (70%) + rekomendasi SPV, tanpa pelanggaran fatal. Skor 10–12: perpanjangan maks. 2 bulan.', 'Menjalankan SOP dasar produksi, menjaga hygiene & food safety, siap menjadi Junior Baker.', 1800000),
        LV('Junior', 3, 'Produksi sesuai SOP, konsistensi kualitas, ketelitian, produktivitas, food safety', 'Readiness Check ≥ 80 dan Ujian Praktik ≥ 85, tanpa pelanggaran fatal. Nilai 70–79 / belum lulus ujian praktik: remedi 2–3 bulan.', 'Bekerja mandiri sesuai SOP, kualitas produk konsisten, siap menjadi Staff Baker.', 2000000),
        LV('Staff', 5, 'Stabilitas produksi, kualitas produk, produktivitas, multi skill, waste control', 'Nilai ≥ 85 (Hijau) 5 periode berturut-turut, tidak kena Gate System, rekomendasi SPV. Belum memenuhi: tetap Staff + coaching (maks. 18 bulan).', 'Menjaga stabilitas produksi & kualitas, multi skill, menjadi role model.', 2200000),
        LV('Senior', 3, 'Leadership produksi, quality control, coaching tim, kesiapan Kapten', 'Evaluasi tiap 3 bulan: nilai ≥ 85 (Hijau), tidak kena Gate System, memenuhi Contribution Log. Merah → turun ke Staff.', 'Mengendalikan operasional produksi, kandidat Kapten Produksi.', 2500000),
      ] },
  ],
};
const LEVEL_KOSONG = [LV('Trainee', 3, '', '', ''), LV('Junior', 3, '', '', ''), LV('Staff', 5, '', '', ''), LV('Senior', 3, '', '', '')];
// judul otomatis dari cakupan, mis. "Driver Logistics Grading"; beberapa sub-divisi berawalan sama → kata awalnya (Cashier Jogja/Solo/Semarang → Cashier)
function judulJalur(cakupan) {
  const per = {}; (cakupan || []).forEach((c) => { (per[c.divisi] = per[c.divisi] || []).push(c.sub); });
  const bagian = Object.keys(per).map((d) => { const subs = per[d], kata1 = subs.map((x) => String(x).split(' ')[0]);
    const inti = subs.length > 1 && kata1.every((k) => k === kata1[0]) ? kata1[0] : subs.join(' & ');
    return inti + ' ' + d; });
  return bagian.length ? bagian.join(' · ') + ' Grading' : 'Grading tanpa cakupan';
}
function rapikanJalur(x, i) {
  const angka = (v, lo, hi, def) => { v = Math.round(Number(v)); return isFinite(v) && v >= lo && v <= hi ? v : def; }, B = ANGKA_BAWAAN, a = x.angka || {};
  const teks = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const level = [0, 1, 2, 3].map((k) => { const l = (x.level || [])[k] || LEVEL_KOSONG[k], d = GRADE[k + 1];
    return { nama: teks(l.nama, 30) || d.nama, durasi: angka(l.durasi, 1, 36, d.durasi), fokus: teks(l.fokus, 300), keterangan: teks(l.keterangan, 500), output: teks(l.output, 300), gaji: angka(l.gaji, 0, 100000000, 0), gajiSmg: angka(l.gajiSmg, 0, 100000000, 0) }; });
  const ag = { traineeLulus: angka(a.traineeLulus, 1, 18, B.traineeLulus), traineeExtendedMin: angka(a.traineeExtendedMin, 0, 18, B.traineeExtendedMin), extendedMaks: angka(a.extendedMaks, 0, 12, B.extendedMaks),
    juniorLulus: angka(a.juniorLulus, 1, 100, B.juniorLulus), juniorRemediMin: angka(a.juniorRemediMin, 0, 100, B.juniorRemediMin), remediMaks: angka(a.remediMaks, 0, 12, B.remediMaks),
    hijau: angka(a.hijau, 1, 100, B.hijau), staffHijauBeruntun: angka(a.staffHijauBeruntun, 1, 24, B.staffHijauBeruntun), monitoringMaks: angka(a.monitoringMaks, 1, 60, B.monitoringMaks) };
  if (ag.traineeExtendedMin >= ag.traineeLulus) ag.traineeExtendedMin = ag.traineeLulus - 1;
  if (ag.juniorRemediMin >= ag.juniorLulus) ag.juniorRemediMin = ag.juniorLulus - 1;
  const lihat = new Set(), cakupan = (Array.isArray(x.cakupan) ? x.cakupan : []).map((c) => ({ divisi: teks(c && c.divisi, 80), sub: teks(c && c.sub, 80) }))
    .filter((c) => c.divisi && c.sub && !lihat.has(c.divisi + '|' + c.sub) && lihat.add(c.divisi + '|' + c.sub)).slice(0, 40);
  if (!cakupan.length) return null;
  return { id: teks(x.id, 40) || ('jalur' + i), nama: judulJalur(cakupan), cakupan, perArea: !!x.perArea, fatal: teks(x.fatal, 400), angka: ag, level };
}
let _aturanGrading = null, _aturanGradingAt = 0;
async function aturanGrading(paksa) {
  if (!paksa && _aturanGrading && Date.now() - _aturanGradingAt < 60e3) return _aturanGrading;
  const s = await db.doc('settings/gradingAturan').get(), v = s.exists ? s.data() : {};
  const jalur = (Array.isArray(v.jalur) && v.jalur.length ? v.jalur : GRADING_BAWAAN.jalur).map(rapikanJalur).filter(Boolean);
  _aturanGrading = { kpiBagus: Number(v.kpiBagus) || GRADING_BAWAAN.kpiBagus, kpiBulan: Number(v.kpiBulan) || GRADING_BAWAAN.kpiBulan, jalur, tersimpan: s.exists && Array.isArray(v.jalur) };
  _aturanGradingAt = Date.now(); return _aturanGrading;
}
// jalur seorang karyawan: yang pertama cocok (divisi tercakup & kata kunci sub-divisi/posisi cocok); jalur tanpa divisi = cadangan
function jalurUntuk(A, o) {
  return A.jalur.find((J) => J.cakupan.some((c) => c.divisi === o.divisi && c.sub === (o.subDivisi || ''))) || null;
}
// syarat naik level menurut angka aturan (dipakai sistem), per jalur
function syaratSistem(J) {
  const a = J.angka, n = J.level.map((l) => l.nama);
  return [
    J.level[0].durasi + ' bulan · skor ≥ ' + a.traineeLulus + '/18 poin + rekomendasi SPV · tanpa pelanggaran fatal. Skor ' + a.traineeExtendedMin + '–' + (a.traineeLulus - 1) + ': Extended maks. ' + a.extendedMaks + ' bulan.',
    J.level[1].durasi + ' bulan · nilai ≥ ' + a.juniorLulus + ' + rekomendasi SPV · tanpa pelanggaran fatal. Nilai ' + a.juniorRemediMin + '–' + (a.juniorLulus - 1) + ': Remedi maks. ' + a.remediMaks + ' bulan.',
    J.level[2].durasi + ' bulan · Hijau (nilai ≥ ' + a.hijau + ') ' + a.staffHijauBeruntun + ' bulan berturut-turut · lolos Gate System · rekomendasi SPV & Manager. Monitoring lanjutan maks. ' + a.monitoringMaks + ' bulan.',
    'Evaluasi tiap ' + J.level[3].durasi + ' bulan · tetap Hijau (≥ ' + a.hijau + ') · lolos Gate System. Merah → turun ke ' + n[2] + '.',
  ];
}
function infoJalur(A) { const o = {}; A.jalur.forEach((J) => { o[J.id] = { id: J.id, nama: J.nama, cakupan: J.cakupan, perArea: J.perArea, fatal: J.fatal, angka: J.angka, level: J.level, syarat: syaratSistem(J) }; }); return o; }
exports.simpanAturanGrading = onCall(async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const d = req.data || {};
  const jalur = (Array.isArray(d.jalur) ? d.jalur : []).slice(0, 20).map(rapikanJalur).filter(Boolean);
  if (!jalur.length) throw new HttpsError('invalid-argument', 'Minimal satu jalur grading.');
  const dipakai = {}; jalur.forEach((J) => J.cakupan.forEach((c) => { const k = c.divisi + ' › ' + c.sub; if (dipakai[k]) throw new HttpsError('invalid-argument', k + ' dipilih di dua jalur (' + dipakai[k] + ' dan ' + J.nama + '). Satu sub-divisi hanya boleh di satu jalur.'); dipakai[k] = J.nama; }));
  const ids = new Set(); jalur.forEach((x, i) => { while (ids.has(x.id)) x.id += '-' + i; ids.add(x.id); });
  const angka = (v, lo, hi, def) => { v = Math.round(Number(v)); return isFinite(v) && v >= lo && v <= hi ? v : def; };
  await db.doc('settings/gradingAturan').set({ kpiBagus: angka(d.kpiBagus, 1, 100, 85), kpiBulan: angka(d.kpiBulan, 1, 12, 3), jalur, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  return { aturan: await aturanGrading(true) };
});
exports.aturanGradingAmbil = onCall(async (req) => {
  await pastikanIzin(req, 'lihatKaryawan'); const A = await aturanGrading(true);
  // jumlah karyawan per jalur (untuk ditampilkan di Pengaturan)
  const [snapK, snapH] = await karyawanAktifCache();
  const hrMap = {}; snapH.forEach((x) => { hrMap[x.id] = x.data(); }); const jumlah = {}, tanpa = {};
  snapK.forEach((x) => { const v = x.data(), h = hrMap[x.id] || {}; if (v.active === false || v.isDummy) return;
    const o = { divisi: h.divisi || v.divisi || '', subDivisi: h.subDivisi || v.subDivisi || '', posisi: v.posisi || '', strukturalLevel: h.strukturalLevel || v.strukturalLevel || 'staff', peran: v.peran || '' };
    if (!ikutGrading(o)) return; const J = jalurUntuk(A, o);
    if (J) jumlah[J.id] = (jumlah[J.id] || 0) + 1; else { const k = (o.divisi || 'Tanpa divisi') + '|' + (o.subDivisi || ''); tanpa[k] = (tanpa[k] || 0) + 1; } });
  const org = (await db.doc('settings/orgStructure').get()).data() || {};
  return { aturan: A, bawaan: GRADING_BAWAAN, info: infoJalur(A), jumlah, tanpaJalur: Object.keys(tanpa).map((k) => { const [divisi, sub] = k.split('|'); return { divisi, sub, n: tanpa[k] }; }).sort((a, b) => b.n - a.n),
    org: { divisi: org.divisi || [], subDivisi: org.subDivisi || {} } };
});
function ikutGrading(o) { const l = o.strukturalLevel || 'staff'; return l !== 'manajer' && l !== 'gm' && o.peran !== 'gm'; }
function gajiAcuan(o, level, J) {
  if (!level || !J) return 0; const l = J.level[level - 1]; if (!l) return 0;
  return J.perArea && areaOutlet(o.outlet) === 3 && l.gajiSmg ? l.gajiSmg : (l.gaji || 0);
}
function selisihBulan(a, b) { return (new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / (30.44 * 864e5); }
function periodeGeser(p, n) { const [y, m] = p.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); }
function evaluasiGrading(g, kpi, spAktif, alphaList, hariIni, A, J) {
  J = J || rapikanJalur(GRADING_BAWAAN.jalur[GRADING_BAWAAN.jalur.length - 1], 0);
  A = Object.assign({}, ANGKA_BAWAAN, J.angka, { kpiBagus: (A && A.kpiBagus) || 85, kpiBulan: (A && A.kpiBulan) || 3 });
  const hasil = { kode: 'belum', teks: 'Level belum diisi HRD', tone: '', gate: false, gateAlasan: [], kpiBagus: false, lama: 0 };
  // KPI bagus 3 bulan berturut-turut (periode bulanan beruntun, ≥ 85)
  const kp = (kpi || []).filter((x) => x.periode).sort((a, b) => String(b.periode).localeCompare(String(a.periode)));
  const nb = A.kpiBulan || 3; if (kp.length >= nb && kp.slice(0, nb).every((x, i) => Number(x.skor) >= A.kpiBagus && (i === 0 || periodeGeser(kp[i - 1].periode, -1) === x.periode))) hasil.kpiBagus = true;
  if (!g || !g.level) return hasil;
  const L = { nama: J.level[g.level - 1].nama, durasi: Number(J.level[g.level - 1].durasi) || GRADE[g.level].durasi }, mulai = g.mulai || hariIni, lama = selisihBulan(mulai, hariIni); hasil.lama = Math.max(0, Math.round(lama * 10) / 10);
  const batasGate = [mulai, tanggalJkt(new Date(Date.now() - 90 * 864e5))].sort().pop(), alpha = (alphaList || []).filter((t) => t >= batasGate);
  if (spAktif) hasil.gateAlasan.push('SP' + spAktif.ke + ' aktif'); if (alpha.length) hasil.gateAlasan.push('alpha ' + alpha.length + '×');
  hasil.gate = hasil.gateAlasan.length > 0;
  const pn = (g.penilaian || []).filter((x) => Number(x.level) === Number(g.level)).sort((a, b) => String(b.periode).localeCompare(String(a.periode)));
  const akhir = pn[0] || null, sisa = Math.max(0, Math.ceil((L.durasi - lama) * 30.44));
  const set = (kode, teks, tone) => { hasil.kode = kode; hasil.teks = teks; hasil.tone = tone; return hasil; };
  if (g.level === 1 || g.level === 2) {
    const batasExt = g.level === 1 ? A.extendedMaks : A.remediMaks, lebih = g.status === 'extended' || g.status === 'remedi';
    if (lebih && lama >= L.durasi + batasExt && !(akhir && lulus(akhir))) return set('gagal', (g.level === 1 ? 'Masa extended' : 'Masa remedi') + ' habis — tidak memenuhi standar (kontrak tidak dilanjutkan)', 'bad');
    if (!akhir) return lama >= L.durasi ? set('nilai', 'Waktunya dinilai: sudah ' + Math.floor(lama) + ' bulan di ' + L.nama, 'warn') : set('jalan', L.nama + ' berjalan, evaluasi dalam ' + sisa + ' hari', '');
    const skor = nilaiDari(akhir);
    if (lulus(akhir)) {
      if (hasil.gate) return set('gate', 'Nilai memenuhi syarat, tapi tertahan Gate System (' + hasil.gateAlasan.join(', ') + ')', 'warn');
      if (!akhir.rekomendasi) return set('rekom', 'Nilai memenuhi syarat, menunggu rekomendasi SPV', 'warn');
      if (lama < L.durasi) return set('jalan', 'Memenuhi syarat, tunggu masa ' + L.durasi + ' bulan (sisa ' + sisa + ' hari)', 'ok');
      return set('naik', 'Siap naik ke ' + J.level[g.level].nama, 'ok');
    }
    if (g.level === 1) { const poin = akhir.poin != null ? Number(akhir.poin) : Math.round(skor * 18 / 100); return poin >= A.traineeExtendedMin && !lebih ? set('extended', 'Skor ' + poin + '/18: perpanjang ' + L.nama + ' (Extended) maks. ' + A.extendedMaks + ' bulan', 'warn') : set('gagal', 'Skor ' + poin + '/18 di bawah standar ' + L.nama, 'bad'); }
    return skor >= A.juniorRemediMin && !lebih ? set('remedi', 'Nilai ' + skor + ': Remedi maks. ' + A.remediMaks + ' bulan', 'warn') : set('gagal', 'Nilai ' + skor + ' di bawah standar ' + L.nama, 'bad');
  }
  if (g.level === 3) {
    // Hijau 5 bulan berturut-turut, nilai terakhir ≥ 85, tidak kena gate, direkomendasikan
    const target = A.staffHijauBeruntun;
    let beruntun = 0; for (let i = 0; i < pn.length; i++) { if (i && periodeGeser(pn[i - 1].periode, -1) !== pn[i].periode) break; if (nilaiDari(pn[i]) >= A.hijau) beruntun++; else break; }
    hasil.hijauBeruntun = beruntun;
    if (lama >= L.durasi + A.monitoringMaks && beruntun < target) return set('monitoring', 'Batas monitoring lanjutan ' + A.monitoringMaks + ' bulan tercapai — tetap ' + L.nama, 'warn');
    if (beruntun >= target) {
      if (hasil.gate) return set('gate', 'Hijau ' + target + ' bulan, tapi tertahan Gate System (' + hasil.gateAlasan.join(', ') + ')', 'warn');
      if (!akhir.rekomendasi) return set('rekom', 'Hijau ' + target + ' bulan berturut-turut, menunggu rekomendasi SPV & Manager', 'warn');
      return set('naik', 'Siap Assessment ' + J.level[3].nama + ' (Hijau ' + target + ' bulan berturut-turut)', 'ok');
    }
    if (!akhir && lama >= 1) return set('nilai', 'Belum ada penilaian bulanan ' + L.nama, 'warn');
    return set('jalan', 'Hijau berturut-turut ' + beruntun + '/' + target + ' bulan', beruntun ? 'ok' : '');
  }
  // Senior: evaluasi tiap 3 bulan; Merah → turun ke Staff
  const siklus = L.durasi, tiga = pn.filter((x) => x.periode >= periodeGeser(hariIni.slice(0, 7), -(siklus - 1)));
  if (tiga.length && nilaiDari(tiga[0]) < A.hijau) return set('turun', 'Nilai ' + nilaiDari(tiga[0]) + ' (Merah) — turun ke ' + J.level[2].nama, 'bad');
  if (!tiga.length && lama >= siklus) return set('nilai', 'Evaluasi ' + siklus + ' bulanan ' + L.nama + ' jatuh tempo', 'warn');
  if (hasil.gate) return set('gate', L.nama + ' dengan ' + hasil.gateAlasan.join(', ') + ' — perlu ditinjau', 'warn');
  return set('aman', L.nama + ' Hijau' + (g.status === 'kandidat' ? ' · kandidat SPV / Kapten' : ''), 'ok');
  function nilaiDari(x) { return x.nilai != null && x.nilai !== '' ? Number(x.nilai) : Math.round(Number(x.poin || 0) * 100 / 18); }
  function lulus(x) { return g.level === 1 ? (x.poin != null && x.poin !== '' ? Number(x.poin) >= A.traineeLulus : nilaiDari(x) >= Math.round(A.traineeLulus * 100 / 18)) : nilaiDari(x) >= A.juniorLulus; }
}
exports.gradingSemua = onCall(async (req) => {
  await pastikanIzin(req, 'lihatKaryawan');
  const A = await aturanGrading();
  const hariIni = tanggalJkt(new Date());
  const [snapK, snapH] = await Promise.all([db.collection('karyawan').where('approvalStatus', '==', 'approved').get(), db.collection('karyawanHR').get()]);
  const hrMap = {}; snapH.forEach((x) => { hrMap[x.id] = x.data(); });
  const anggota = [];
  snapK.forEach((x) => { const v = x.data(), h = hrMap[x.id] || {}; if (v.active === false || v.isDummy) return;
    const o = { uid: x.id, nama: v.namaLengkap || '', outlet: v.outlet || '', divisi: h.divisi || v.divisi || '', subDivisi: h.subDivisi || v.subDivisi || '', posisi: v.posisi || '', strukturalLevel: h.strukturalLevel || v.strukturalLevel || 'staff', peran: v.peran || '' };
    if (ikutGrading(o)) anggota.push(o); });
  const { per } = await hitungDisiplin(anggota, tanggalJkt(new Date(Date.now() - 89 * 864e5)), hariIni);
  const daftar = anggota.map((a) => { const h = hrMap[a.uid] || {}, g = h.grading || null, o = per[a.uid] || {};
    const J = jalurUntuk(A, a), sp = (o.sp || [])[0] || null, ev = J ? evaluasiGrading(g, h.kpi, sp, (o.tidakList || []).map((t) => t.tgl), hariIni, A, J) : { kode: 'tanpajalur', teks: 'Sub-divisi ini belum punya aturan grading', tone: '', gate: false, gateAlasan: [], kpiBagus: false, lama: 0 };
    return Object.assign({}, a, { grading: g ? { level: g.level || 0, status: g.status || 'normal', mulai: g.mulai || '', catatan: g.catatan || '', diubahOleh: g.diubahOlehNama || '', riwayat: (g.riwayat || []).slice(-12), penilaian: (g.penilaian || []).slice().sort((p, q) => String(q.periode).localeCompare(String(p.periode))).slice(0, 24) } : null,
      kpi: (h.kpi || []).map((x) => ({ periode: x.periode, skor: Number(x.skor) || 0 })).sort((p, q) => String(q.periode).localeCompare(String(p.periode))).slice(0, 6),
      spAktif: sp, alpha90: (o.tidakList || []).length, evaluasi: ev, jalur: J ? J.id : '', levelNama: J ? J.level.map((l) => l.nama) : null, gajiAcuan: J && g && g.level ? gajiAcuan(a, g.level, J) : 0, gajiAcuanBerikut: J && g && g.level && g.level < 4 ? gajiAcuan(a, g.level + 1, J) : 0 }); });
  return { hariIni, level: GRADE, aturan: A, info: infoJalur(A), daftar };
});
// satu karyawan (uid) atau banyak sekaligus (uids, untuk mengisi level awal)
exports.simpanGrading = onCall(async (req) => {
  const uid = await pastikanIzin(req, 'ubahKaryawan'), d = req.data || {}; await aturanGrading();
  const level = Math.round(Number(d.level)); if (!GRADE[level]) throw new HttpsError('invalid-argument', 'Level tidak dikenal.');
  const status = String(d.status || 'normal'); if (!GRADE[level].status[status]) throw new HttpsError('invalid-argument', 'Status tidak cocok untuk level ' + GRADE[level].nama + '.');
  const mulai = YMD.test(d.mulai || '') ? d.mulai : tanggalJkt(new Date()), oleh = await namaPengguna(uid), catatan = String(d.catatan || '').slice(0, 300);
  const targets = Array.isArray(d.uids) ? d.uids.slice(0, 250).map(String) : [String(d.uid || '')];
  let n = 0, lewati = 0;
  for (const target of targets) { const r = await simpanGradingSatu(target, level, status, mulai, catatan, uid, oleh, targets.length === 1); if (r) n++; else lewati++; }
  return { ok: true, n, lewati };
});
async function simpanGradingSatu(target, level, status, mulai, catatan, uid, oleh, ketat) {
  const [kw, hr] = await Promise.all([db.doc('karyawan/' + target).get(), db.doc('karyawanHR/' + target).get()]);
  if (!kw.exists) { if (ketat) throw new HttpsError('not-found', 'Karyawan tidak ditemukan.'); return false; }
  const h = hr.exists ? hr.data() : {}, o = { strukturalLevel: h.strukturalLevel || kw.get('strukturalLevel') || 'staff', peran: kw.get('peran') || '' };
  if (!ikutGrading(o)) { if (ketat) throw new HttpsError('failed-precondition', 'Manajer & GM tidak memakai grading.'); return false; }
  const lama = h.grading || {}, Jn = jalurUntuk(await aturanGrading(), { divisi: h.divisi || kw.get('divisi') || '', subDivisi: h.subDivisi || kw.get('subDivisi') || '', posisi: kw.get('posisi') || '' });
  if (!Jn) { if (ketat) throw new HttpsError('failed-precondition', 'Sub-divisi karyawan ini belum punya jalur grading. Atur dulu di Pengaturan › Grading.'); return false; }
  const nmL = (n) => (Jn.level[n - 1] || GRADE[n]).nama;
  const riwayat = (lama.riwayat || []).concat([{ level, status, mulai, catatan, oleh: uid, olehNama: oleh, pada: new Date().toISOString(), dari: lama.level ? { level: lama.level, status: lama.status || 'normal' } : null }]).slice(-40);
  await db.doc('karyawanHR/' + target).set({ grading: Object.assign({}, lama, { level, status, mulai, catatan, diubahOleh: uid, diubahOlehNama: oleh, diubahPada: new Date().toISOString(), riwayat, penilaian: lama.penilaian || [] }) }, { merge: true });
  if (lama.level && lama.level !== level) await db.collection('karyawanNotif').add({ karyawanUid: target, isRead: false, createdAt: admin.firestore.FieldValue.serverTimestamp(), title: 'Level kamu: ' + nmL(level), body: 'Level grading kamu diperbarui dari ' + nmL(lama.level) + ' menjadi ' + nmL(level) + '.' + (catatan ? ' Catatan: ' + catatan : '') });
  return true;
}
exports.nilaiGrading = onCall(async (req) => {
  const p = await peranPengguna(req), d = req.data || {}, target = String(d.uid || '');
  if (!p.izin.ubahKaryawan) { const { anggota } = await timDari(p.uid); if (!anggota.some((a) => a.uid === target)) throw new HttpsError('permission-denied', 'Hanya HRD atau atasan karyawan ini yang bisa menilai.'); }
  if (!/^\d{4}-\d{2}$/.test(d.periode || '')) throw new HttpsError('invalid-argument', 'Periode tidak valid.');
  const hr = await db.doc('karyawanHR/' + target).get(), g = hr.exists ? (hr.get('grading') || null) : null;
  if (!g || !g.level) throw new HttpsError('failed-precondition', 'Isi level karyawan ini dulu.');
  const poin = d.poin === '' || d.poin == null ? null : Math.round(Number(d.poin)), nilai = d.nilai === '' || d.nilai == null ? null : Math.round(Number(d.nilai));
  if (poin != null && (!isFinite(poin) || poin < 0 || poin > 18)) throw new HttpsError('invalid-argument', 'Poin Trainee 0–18.');
  if (nilai != null && (!isFinite(nilai) || nilai < 0 || nilai > 100)) throw new HttpsError('invalid-argument', 'Nilai 0–100.');
  if (poin == null && nilai == null) throw new HttpsError('invalid-argument', 'Isi nilai penilaiannya.');
  const oleh = await namaPengguna(p.uid);
  const it = { periode: d.periode, level: g.level, nilai: nilai != null ? nilai : Math.round(poin * 100 / 18), poin, rekomendasi: !!d.rekomendasi, catatan: String(d.catatan || '').slice(0, 400), oleh: p.uid, olehNama: oleh, pada: new Date().toISOString() };
  const list = (g.penilaian || []).filter((x) => !(x.periode === it.periode && Number(x.level) === Number(g.level))).concat([it]).slice(-60);
  await db.doc('karyawanHR/' + target).set({ grading: Object.assign({}, g, { penilaian: list }) }, { merge: true });
  return { ok: true };
});
exports.hapusNilaiGrading = onCall(async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const d = req.data || {}, target = String(d.uid || '');
  const hr = await db.doc('karyawanHR/' + target).get(), g = hr.exists ? (hr.get('grading') || null) : null; if (!g) return { ok: true };
  await db.doc('karyawanHR/' + target).set({ grading: Object.assign({}, g, { penilaian: (g.penilaian || []).filter((x) => !(x.periode === d.periode && Number(x.level) === Number(d.level))) }) }, { merge: true });
  return { ok: true };
});

exports.simpanJadwalTim = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, items = Array.isArray(d.items) ? d.items.slice(0, 200) : [];
  if (!items.length) throw new HttpsError('invalid-argument', 'Tidak ada jadwal yang disimpan.');
  const { anggota } = await timDari(uid), tim = {}; anggota.forEach((a) => { tim[a.uid] = a; });
  const saya = (await db.doc('karyawan/' + uid).get()).get('namaLengkap') || 'Atasan', now = admin.firestore.FieldValue.serverTimestamp();
  const perOrang = {}; let batch = db.batch(), n = 0;
  for (const it of items) {
    const a = tim[it.uid]; if (!a) throw new HttpsError('permission-denied', 'Ada karyawan yang bukan anggota timmu.');
    if (!YMD.test(it.tanggal || '')) throw new HttpsError('invalid-argument', 'Tanggal tidak valid.');
    const libur = it.libur === true;
    if (!libur && (!JAM.test(it.jamMulai || '') || !JAM.test(it.jamSelesai || ''))) throw new HttpsError('invalid-argument', 'Jam mulai & selesai harus format JJ:MM.');
    const ref = db.doc('jadwal/' + it.uid + '_' + it.tanggal), lama = await ref.get(), lv = lama.exists ? lama.data() : null;
    const cap = lv ? (lv.source === 'web' ? (lv.sheetHashSaatEdit || '') : (lv.sheetHash || capJadwal(lv))) : '';
    batch.set(ref, { karyawanUid: it.uid, tanggal: it.tanggal, jamMulai: libur ? '' : it.jamMulai, jamSelesai: libur ? '' : it.jamSelesai, libur,
      keterangan: String(it.keterangan || (libur ? 'Libur' : '')).slice(0, 60), tugas: lv ? (lv.tugas || '') : '', sumber: lv ? (lv.sumber || '') : 'Web',
      divisi: a.divisi || '', subDivisi: a.subDivisi || '', outlet: a.outlet || '', source: 'web', sheetHashSaatEdit: cap,
      ...(lv && lv.source !== 'web' ? { versiSheet: { jamMulai: lv.jamMulai || '', jamSelesai: lv.jamSelesai || '', libur: lv.libur === true, keterangan: lv.keterangan || '', tugas: lv.tugas || '', sumber: lv.sumber || '', divisi: lv.divisi || '', subDivisi: lv.subDivisi || '', outlet: lv.outlet || '', sheetHash: lv.sheetHash || cap } } : {}),
      webOleh: uid, webOlehNama: saya, webPada: now, updatedAt: now }, { merge: true });
    (perOrang[it.uid] = perOrang[it.uid] || []).push(it.tanggal.slice(8) + '/' + it.tanggal.slice(5, 7) + ' ' + (libur ? 'libur' : it.jamMulai + '–' + it.jamSelesai));
    if (++n >= 400) { await batch.commit(); batch = db.batch(); n = 0; }
  }
  Object.keys(perOrang).forEach((u) => { const l = perOrang[u].sort();
    batch.set(db.collection('karyawanNotif').doc(), { karyawanUid: u, isRead: false, createdAt: now, title: 'Jadwal kamu diubah', body: saya + ' mengubah jadwalmu: ' + l.slice(0, 7).join(', ') + (l.length > 7 ? ' (+' + (l.length - 7) + ' hari lagi)' : '') + '.' }); });
  await batch.commit();
  await denyut('jadwal');
  return { ok: true, n: items.length };
});

// menit lembur dari jam selesai jadwal ke jam keluar (shift malam yang lewat tengah malam ikut dihitung)
function menitLembur(selesai, keluar) {
  const [h1, m1] = String(selesai).split(':').map(Number), [h2, m2] = String(keluar).split(':').map(Number);
  let d = (h2 * 60 + m2) - (h1 * 60 + m1); if (d < -12 * 60) d += 1440; return d;
}
// Karyawan mengajukan lembur (seperti cuti, tanpa foto). Satu pengajuan per tanggal; durasi diisi dari absen keluar.
exports.ajukanLembur = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {};
  const tanggal = /^\d{4}-\d{2}-\d{2}$/.test(d.tanggal || '') ? d.tanggal : tanggalJkt(new Date());
  const alasan = String(d.alasan || '').trim().slice(0, 300); if (alasan.length < 3) throw new HttpsError('invalid-argument', 'Tulis alasan / pekerjaan lemburnya.');
  const rencana = /^([01]\d|2[0-3]):[0-5]\d$/.test(d.rencanaSelesai || '') ? d.rencanaSelesai : '';
  const rencanaMulai = /^([01]\d|2[0-3]):[0-5]\d$/.test(d.rencanaMulai || '') ? d.rencanaMulai : '';   // feedback HRD 11 Des
  const hariIni = tanggalJkt(new Date()), batasLalu = tanggalJkt(new Date(Date.now() - 3 * 864e5));
  if (tanggal < batasLalu) throw new HttpsError('failed-precondition', 'Lembur hanya bisa diajukan paling lambat 3 hari setelahnya.');
  if (tanggal > tanggalJkt(new Date(Date.now() + 14 * 864e5))) throw new HttpsError('failed-precondition', 'Lembur bisa diajukan paling cepat 14 hari sebelumnya.');   // #13: boleh sebelum / sesudah
  const [kwS, hrS, jS] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get(), db.doc('jadwal/' + uid + '_' + tanggal).get()]);
  if (!kwS.exists) throw new HttpsError('permission-denied', 'Akun karyawan tidak ditemukan.');
  const kw = kwS.data(), hr = hrS.exists ? hrS.data() : {}, jd = jS.exists ? jS.data() : {};
  const ref = db.doc('lembur/' + uid + '_' + tanggal), ada = await ref.get();
  if (ada.exists && !['ditolak', 'dibatalkan'].includes(ada.get('status'))) throw new HttpsError('already-exists', 'Lembur tanggal ini sudah diajukan.');
  // kalau sudah absen keluar hari itu, langsung hitung durasinya
  let keluar = '', durasi = 0;
  const mulai = new Date(tanggal + 'T00:00:00+07:00'), akhir = new Date(new Date(tanggal + 'T00:00:00+07:00').getTime() + 36 * 3600e3);
  const as = await absenRentang([uid], mulai, akhir);   // hanya absen hari itu, bukan seluruh riwayat
  as.forEach((x) => { const v = x.data(); const t = v.createdAt && v.createdAt.toDate(); if (v.type === 'keluar' && t && t >= mulai && t < akhir) { const jj = jamJkt(t); if (!keluar || t > keluar.t) keluar = { t, jj }; } });
  if (keluar && jd.jamSelesai) durasi = Math.max(0, menitLembur(jd.jamSelesai, keluar.jj));
  await ref.set({ karyawanUid: uid, tanggal, pengajuan: true, alasan, rencanaMulai, rencanaSelesai: rencana, jamSelesaiJadwal: jd.jamSelesai || '', jamKeluarAktual: keluar ? keluar.jj : '',
    durasiLemburMenit: durasi, tabung: d.tabung === true, divisi: hr.divisi || kw.divisi || '', subDivisi: hr.subDivisi || kw.subDivisi || '', outlet: kw.outlet || '',
    status: 'pending', validatedByHRD: false, createdAt: admin.firestore.FieldValue.serverTimestamp() });
  if (await adalahGM(uid)) { await setujuiOtomatisGM('lembur', ref, {}); return { ok: true, id: ref.id, durasi, sudahKeluar: !!keluar, hariIni: tanggal === hariIni, otomatis: true }; }
  try { await kirimKeAtasan(uid, 'Pengajuan lembur', (kw.namaLengkap || 'Karyawan') + ' mengajukan lembur' + (d.tabung === true ? ' (ditabung jadi saldo jam)' : '') + ' ' + tanggal + (rencanaMulai && rencana ? ' jam ' + rencanaMulai + '–' + rencana : rencana ? ' sampai ' + rencana : '') + ': ' + alasan + '. Buka tab Tim saya untuk menyetujui atau menolak.'); } catch (e) { /* notif gagal tidak menggagalkan pengajuan */ }
  await denyut('lembur');
  return { ok: true, id: ref.id, durasi, sudahKeluar: !!keluar, hariIni: tanggal === hariIni };
});

// Hapus jadwal buatan web → kembali ke jadwal sheet. Bila versi sheet tersimpan, langsung dipulihkan;
// bila tidak ada (jadwal hanya dibuat di web), dokumennya dihapus dan sinkron sheet berikutnya mengisi lagi bila ada di sheet.
exports.hapusJadwalWeb = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, items = Array.isArray(d.items) ? d.items.slice(0, 200) : [];
  if (!items.length) throw new HttpsError('invalid-argument', 'Tidak ada jadwal yang dihapus.');
  const { anggota } = await timDari(uid), tim = new Set(anggota.map((a) => a.uid)), del = admin.firestore.FieldValue.delete();
  let pulih = 0, hapus = 0; const batch = db.batch();
  for (const it of items) {
    if (!tim.has(it.uid)) throw new HttpsError('permission-denied', 'Ada karyawan yang bukan anggota timmu.');
    const ref = db.doc('jadwal/' + it.uid + '_' + String(it.tanggal || '')), s = await ref.get();
    if (!s.exists || s.get('source') !== 'web') continue;
    const v = s.get('versiSheet');
    if (v) { batch.set(ref, Object.assign({}, v, { source: 'sheet', sheetHashSaatEdit: del, versiSheet: del, webOleh: del, webOlehNama: del, webPada: del, updatedAt: admin.firestore.FieldValue.serverTimestamp() }), { merge: true }); pulih++; }
    else { batch.delete(ref); hapus++; }
  }
  await batch.commit();
  await denyut('jadwal');
  return { ok: true, pulih, hapus };
});

// HRD: atur cakupan tim seorang atasan (divisi & outlet yang dipimpin)
exports.aturCakupan = onCall(async (req) => {
  const p = await peranPengguna(req); if (!p.izin.aturPeran) throw new HttpsError('permission-denied', 'Peranmu (' + p.nama + ') tidak punya otoritas mengatur tim.');
  const d = req.data || {}, uid = String(d.uid || ''); if (!uid) throw new HttpsError('invalid-argument', 'Karyawan kosong.');
  if (!puncakPeran(p.peran)) { const kw = await db.doc('karyawan/' + uid).get(), kini = kw.exists ? (kw.get('peran') || '') : '';
    if (kini && p.daftar[kini] && urutPeran(p.daftar, kini) <= p.urut) throw new HttpsError('permission-denied', 'Peran karyawan ini setara atau di atas peranmu.'); }
  const bersih = (a) => (Array.isArray(a) ? a : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 60);
  await db.doc('karyawan/' + uid).set({ cakupan: { divisi: bersih(d.divisi), outlet: bersih(d.outlet) } }, { merge: true });
  return { ok: true };
});

// ---------------------------------------------------------------- chat HRD (semua yang bisa membuka halaman HRD)
// Pesan di koleksi hrdChat; status online & tanda baca semua orang di SATU dokumen hrdPresence/semua (hemat baca).
const PRES = () => db.doc('hrdPresence/semua');
async function pengirimChat(req) {
  const p = await peranPengguna(req);
  if (!p.izin.aksesHrd) throw new HttpsError('permission-denied', 'Chat khusus pengguna halaman HRD.');
  const kw = (await db.doc('karyawan/' + p.uid).get()).data() || {}, st = (await db.doc('staff/' + p.uid).get()).data() || {};
  return Object.assign(p, { namaTampil: kw.namaLengkap || (p.peran === 'master' ? 'Master' : '') || st.name || (req.auth.token && req.auth.token.name) || 'Pengguna' });
}
exports.chatKirim = onCall(async (req) => {
  const p = await pengirimChat(req), d = req.data || {};
  const teks = String(d.teks || '').trim().slice(0, 2000); if (!teks) throw new HttpsError('invalid-argument', 'Pesan kosong.');
  const system = !!d.system;
  if (system && p.peran !== 'master' && p.peran !== 'gm') throw new HttpsError('permission-denied', 'Hanya Master/GM yang bisa mengirim sebagai System.');
  const tab = system && /^[a-z]{3,20}(:[a-z]{2,20})?$/.test(d.tab || '') ? d.tab : '';   // tab atau tab:bagian (mis. payroll:sebaran)
  const judul = system ? String(d.judul || '').trim().slice(0, 120) : '';
  const ref = await db.collection('hrdChat').add({ by: p.uid, name: system ? 'System' : p.namaTampil, pengirimAsli: p.namaTampil, peran: p.nama, text: teks, title: judul, system, tab, notif: system && d.notif !== false, keTim: system && !!d.keTim, at: admin.firestore.Timestamp.now() });
  // pengumuman System yang juga ditujukan ke semua karyawan → tampil di tombol 📣 Pengumuman di /tim
  if (system && d.keTim) await db.collection('pengumumanTim').doc(ref.id).set({ judul: judul || 'Pengumuman', teks, system: true, oleh: 'System', olehUid: p.uid, at: admin.firestore.Timestamp.now() });
  return { id: ref.id };
});
exports.chatAmbil = onCall(async (req) => {
  const p = await pengirimChat(req), d = req.data || {}, now = Date.now();
  const sejak = Number(d.sejak) || 0;
  let q = db.collection('hrdChat').orderBy('at', 'desc').limit(80);
  if (sejak) q = db.collection('hrdChat').where('at', '>', admin.firestore.Timestamp.fromMillis(sejak)).orderBy('at', 'desc').limit(80);
  const [snap, ps] = await Promise.all([q.get(), PRES().get()]);
  const pesan = snap.docs.map((x) => { const v = x.data(); return { id: x.id, by: v.by, name: v.name, peran: v.peran || '', text: v.text, title: v.title || '', system: !!v.system, notif: !!v.notif, keTim: !!v.keTim, tab: v.tab || '', edited: v.editedAt ? v.editedAt.toMillis() : 0, at: v.at ? v.at.toMillis() : 0 }; }).reverse();
  const semua = (ps.exists ? ps.data().u : null) || {}, aku = semua[p.uid] || {};
  // perbarui status online & tanda baca milik pemanggil (paling sering tiap 20 detik, atau saat menandai dibaca)
  const bacaSampai = Number(d.dibacaSampai) || 0, upd = {};
  if (now - (aku.at || 0) > 20000 || d.online === false) upd.at = now;
  if (d.online === false) upd.online = false; else if (aku.online === false) upd.online = true;
  // Status akun untuk panel Master/GM (owner 30 Des 2026): st = a aktif, i idle, h halaman tidak dilihat; sejak = awal keadaan itu
  // (untuk a & i: aktivitas terakhir); tab = bagian yang dibuka; login = kapan terakhir memasukkan ID dan password.
  if (d.online !== false && /^[aih]$/.test(d.st || '')) {
    const tab = /^[a-z]{2,20}$/.test(d.tab || '') ? d.tab : '', diam = Math.min(864e5, Math.max(0, Number(d.diam) || 0));
    if (upd.at || upd.online || d.st !== aku.st || tab !== (aku.tab || '')) Object.assign(upd, { at: now, st: d.st, sejak: now - diam, tab });
  }
  const login = ((req.auth.token && Number(req.auth.token.auth_time)) || 0) * 1000; if (login > (aku.login || 0)) upd.login = login;
  if (bacaSampai > (aku.lastRead || 0)) { upd.lastRead = bacaSampai; upd.readLog = (aku.readLog || []).concat([{ m: bacaSampai, s: now }]).slice(-60); }
  const notifSampai = Number(d.notifDibacaSampai) || 0;
  if (notifSampai > (aku.notifRead || 0)) { upd.notifRead = notifSampai; upd.notifLog = (aku.notifLog || []).concat([{ m: notifSampai, s: now }]).slice(-40); }
  if (Object.keys(upd).length || aku.name !== p.namaTampil) {
    const isi = Object.assign({}, aku, upd, { name: p.namaTampil, peran: p.nama, at: upd.at || aku.at || now });
    await PRES().set({ u: { [p.uid]: isi } }, { merge: true }); semua[p.uid] = isi;
  }
  const puncak = p.peran === 'master' || p.peran === 'gm';
  const orang = Object.keys(semua).map((uid) => { const v = semua[uid]; return { ...(puncak ? { st: v.st || '', sejak: v.sejak || 0, tab: v.tab || '', login: v.login || 0 } : {}), uid, name: v.name || '', peran: v.peran || '', at: v.at || 0, online: v.online !== false, lastRead: v.lastRead || 0, readLog: v.readLog || [], notifRead: v.notifRead || 0, notifLog: v.notifLog || [] }; });
  return { pesan, orang, saya: p.uid, bolehSystem: puncak, waktu: now, rev: (ps.exists && ps.get('rev')) || 0 };
});
exports.chatEdit = onCall(async (req) => {
  const p = await pengirimChat(req), d = req.data || {}, teks = String(d.teks || '').trim().slice(0, 2000);
  if (!teks) throw new HttpsError('invalid-argument', 'Pesan kosong.');
  const s = await db.doc('hrdChat/' + String(d.id || '')).get(); if (!s.exists) throw new HttpsError('not-found', 'Pesan sudah dihapus.');
  if (s.get('system')) {   // pesan System: Master/GM bisa mengedit judul, isi, dan tautan kapan pun (owner 1 Des 2026)
    if (p.peran !== 'master' && p.peran !== 'gm') throw new HttpsError('permission-denied', 'Hanya Master/GM yang bisa mengedit pesan System.');
    const judul = String(d.judul || '').trim().slice(0, 120), tab = /^[a-z]{3,20}(:[a-z]{2,20})?$/.test(d.tab || '') ? d.tab : '';
    await s.ref.update({ text: teks, title: judul, tab, editedAt: admin.firestore.Timestamp.now(), dieditOleh: p.namaTampil });
    if (s.get('keTim')) { const pt = await db.doc('pengumumanTim/' + s.id).get(); if (pt.exists) await pt.ref.update({ judul: judul || 'Pengumuman', teks }); }
    await PRES().set({ rev: admin.firestore.FieldValue.increment(1) }, { merge: true }); return { ok: true };
  }
  if (s.get('by') !== p.uid || Date.now() - s.get('at').toMillis() > 600000) throw new HttpsError('permission-denied', 'Pesan hanya bisa diedit pengirimnya dalam 10 menit.');
  await s.ref.update({ text: teks, editedAt: admin.firestore.Timestamp.now() });
  await PRES().set({ rev: admin.firestore.FieldValue.increment(1) }, { merge: true }); return { ok: true };
});
// kirim pengumuman ke semua karyawan (/tim). HRD, Manajer HRD, GM, Master. "Sebagai System" hanya GM & Master.
exports.kirimPengumumanTim = onCall(async (req) => {
  const p = await pengirimChat(req), d = req.data || {};
  const teks = String(d.teks || '').trim().slice(0, 2000), judul = String(d.judul || '').trim().slice(0, 120);
  if (!teks) throw new HttpsError('invalid-argument', 'Isi pengumuman masih kosong.');
  const system = !!d.system; if (system && p.peran !== 'master' && p.peran !== 'gm') throw new HttpsError('permission-denied', 'Hanya GM / Master yang bisa mengirim sebagai System.');
  const sasaran = rapikanSasaran(d.sasaran);   // HRD #38: kosong = semua karyawan; atau Office / Pabrik / Outlet
  const ref = await db.collection('pengumumanTim').add({ judul: judul || 'Pengumuman', teks, system, sasaran, oleh: system ? 'System' : p.namaTampil, olehUid: p.uid, at: admin.firestore.Timestamp.now() });
  return { ok: true, id: ref.id };
});
exports.hapusPengumumanTim = onCall(async (req) => {
  const p = await pengirimChat(req), id = String((req.data && req.data.id) || ''); const s = await db.doc('pengumumanTim/' + id).get();
  if (!s.exists) return { ok: true };
  if (s.get('system') && p.peran !== 'master' && p.peran !== 'gm') throw new HttpsError('permission-denied', 'Pengumuman System hanya bisa dihapus GM / Master.');
  await s.ref.delete(); return { ok: true };
});
// daftar pengumuman untuk semua karyawan (/tim)
exports.pengumumanTim = onCall(async (req) => {
  const uid = butuhLogin(req), semua = !!(req.data || {}).semua; if (semua) await pastikanIzin(req, 'aksesHrd');
  const [s, g] = await Promise.all([db.collection('pengumumanTim').orderBy('at', 'desc').limit(40).get(), semua ? '' : grupKerjaUid(uid)]);
  return s.docs.map((x) => { const v = x.data(); return { id: x.id, judul: v.judul || '', teks: v.teks || '', system: !!v.system, sasaran: v.sasaran || [], oleh: v.oleh || '', at: v.at ? v.at.toMillis() : 0 }; })
    .filter((x) => semua || !g || !x.sasaran.length || x.sasaran.includes(g)).slice(0, 20);
});
exports.chatHapus = onCall(async (req) => {
  const p = await pengirimChat(req), id = String((req.data && req.data.id) || '');
  const s = await db.doc('hrdChat/' + id).get(); if (!s.exists) return { ok: true };
  const sendiri = s.get('by') === p.uid && Date.now() - s.get('at').toMillis() < 120000;
  if (!sendiri && p.peran !== 'master' && p.peran !== 'gm') throw new HttpsError('permission-denied', 'Pesan hanya bisa ditarik pengirimnya dalam 2 menit, atau dihapus Master/GM.');
  await s.ref.delete(); await db.doc('pengumumanTim/' + id).delete().catch(() => {});
  await PRES().set({ rev: admin.firestore.FieldValue.increment(1) }, { merge: true }); return { ok: true };
});

// ---------------------------------------------------------------- baca foto lampiran (bukti cuti, SKD, foto absen, foto wajah)
// Storage hanya mengizinkan pemilik membaca fotonya sendiri; HRD & atasan membacanya lewat sini, dengan cek otoritas.
exports.bacaFoto = onCall(async (req) => {
  const p = await peranPengguna(req);
  const paths = ((req.data && req.data.paths) || []).map(String).filter(Boolean).slice(0, 8);
  if (!paths.length) throw new HttpsError('invalid-argument', 'Path foto kosong.');
  const saya = (await db.doc('karyawan/' + p.uid).get()).data() || {}, sayaHr = (await db.doc('karyawanHR/' + p.uid).get()).data() || {};
  const lvl = sayaHr.strukturalLevel || saya.strukturalLevel || '';
  const out = {};
  for (const path of paths) {
    const m = path.match(/^(attendance-photos|absensi|wajah)\/([^/]+)\/[^/]+\.jpe?g$/i);
    if (!m) { out[path] = { error: 'Path tidak dikenal.' }; continue; }
    const folder = m[1], pemilik = m[2];
    let boleh = pemilik === p.uid;
    if (!boleh) boleh = folder === 'wajah' ? !!p.izin.verifikasiWajah : !!(p.izin.lihatAbsensi || p.izin.setujuiCuti || p.izin.lihatKaryawan);
    if (!boleh && folder !== 'wajah' && ['gm', 'manajer', 'spv', 'kepalaOutlet'].includes(lvl)) {
      const o = (await db.doc('karyawan/' + pemilik).get()).data() || {}, oh = (await db.doc('karyawanHR/' + pemilik).get()).data() || {};
      boleh = masukTim(lingkupDari(saya, sayaHr), Object.assign({}, o, { divisi: oh.divisi || o.divisi, subDivisi: oh.subDivisi || o.subDivisi }));
    }
    if (!boleh) { out[path] = { error: 'Tidak berwenang.' }; continue; }
    try { const [buf] = await bucket().file(path).download(); out[path] = { data: 'data:image/jpeg;base64,' + buf.toString('base64') }; }
    catch (e) { out[path] = { error: 'Foto tidak ditemukan.' }; }
  }
  return { foto: out };
});

// ---------------------------------------------------------------- 4. absen dengan pencocokan wajah + cek lokasi di server
// ---------------------------------------------------------------- verifikasi wajah absen (owner 9 Des 2026)
const WAJAH_GAGAL = 70, WAJAH_CEK = 75;
exports.daftarCekWajahAbsen = onCall(async (req) => {
  await pastikanIzin(req, 'verifikasiWajah');
  const snap = await db.collection('attendance').where('wajahCek', '==', 'menunggu').limit(100).get();
  const uids = [...new Set(snap.docs.map((x) => x.get('karyawanUid')).filter(Boolean))];
  const [kws, wjs] = await Promise.all([uids.length ? db.getAll(...uids.map((u) => db.doc('karyawan/' + u))) : [], uids.length ? db.getAll(...uids.map((u) => db.doc('karyawanWajah/' + u))) : []]);
  const kw = {}, wj = {}; kws.forEach((x) => { if (x.exists) kw[x.id] = x.data(); }); wjs.forEach((x) => { if (x.exists) wj[x.id] = x.data(); });
  const items = snap.docs.map((x) => { const v = x.data(), k = kw[v.karyawanUid] || {}, w = wj[v.karyawanUid] || {};
    return { id: x.id, uid: v.karyawanUid, nama: k.namaLengkap || '', outlet: v.outlet || k.outlet || '', divisi: k.divisi || '', type: v.type, mode: v.mode || 'normal',
      ts: v.createdAt ? v.createdAt.toMillis() : 0, skor: v.wajah ? v.wajah.skor : null, photoPath: v.photoPath || '', fotoDaftar: (w.fotoPaths || [])[0] || '' }; })
    .sort((a, b) => b.ts - a.ts);
  return { items, ambang: { gagal: WAJAH_GAGAL, cek: WAJAH_CEK } };
});
exports.putuskanCekWajahAbsen = onCall(async (req) => {
  const hrd = await pastikanIzin(req, 'verifikasiWajah');
  const d = req.data || {}, ref = db.doc('attendance/' + String(d.id || '')), s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'Catatan absen tidak ditemukan (mungkin sudah dihapus).');
  const v = s.data();
  if (v.wajahCek !== 'menunggu') return { ok: true, sudah: v.wajahCek || '' };
  const jam = v.createdAt ? jamJkt(v.createdAt.toDate()) : '', tgl = v.createdAt ? tanggalJkt(v.createdAt.toDate()) : '', jenis = v.type === 'keluar' ? 'pulang' : 'masuk';
  if (d.sesuai) {
    await ref.set({ wajahCek: 'sesuai', wajahCekOleh: hrd, wajahCekPada: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  } else {
    // bukan orangnya: absen dibatalkan (dihapus), salinan datanya disimpan di log supaya bisa dipulihkan bila keliru
    await db.collection('logHapusAbsensi').add({ oleh: hrd, jumlah: 1, alasan: 'wajah_tidak_sesuai', ids: [s.id], salinan: v, pada: admin.firestore.FieldValue.serverTimestamp() });
    await ref.delete();
    await db.collection('karyawanNotif').add({ karyawanUid: v.karyawanUid, isRead: false, createdAt: admin.firestore.FieldValue.serverTimestamp(),
      title: 'Absen dibatalkan HRD', body: 'Absen ' + jenis + ' ' + tgl + ' pukul ' + jam + ' dibatalkan karena wajah pada foto tidak sesuai dengan wajah terdaftar. Hubungi HRD bila ini keliru.' });
  }
  await denyut('absen');
  return { ok: true };
});

exports.absenWajah = onCall(async (req) => {
  const uid = butuhLogin(req);
  const d = req.data || {}, type = d.type;
  if (type !== 'masuk' && type !== 'keluar') throw new HttpsError('invalid-argument', 'Tipe absen tidak valid.');
  const [kwS, hrS, wjS] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get(), db.doc('karyawanWajah/' + uid).get()]);
  if (!kwS.exists) throw new HttpsError('permission-denied', 'Akun karyawan tidak ditemukan.');
  const kw = kwS.data(), hr = hrS.exists ? hrS.data() : {};
  if (kw.approvalStatus !== 'approved' || kw.active === false) throw new HttpsError('permission-denied', 'Akun karyawan belum aktif.');

  // absen hari ini milik sendiri: dibaca SEKALI lalu dipakai semua pemeriksaan di bawah (hemat baca)
  const hariIniJkt = tanggalJkt(new Date());
  let snapSaya; try { snapSaya = await db.collection('attendance').where('karyawanUid', '==', uid).where('createdAt', '>=', new Date(hariIniJkt + 'T00:00:00+07:00')).get(); }   // indeks karyawanUid+createdAt
  catch (e) { snapSaya = await db.collection('attendance').where('karyawanUid', '==', uid).get(); }   // cadangan bila indeks belum siap
  const absenHariIni = snapSaya.docs.map((x) => x.data())
    .filter((v) => v.createdAt && tanggalJkt(v.createdAt.toDate()) === hariIniJkt && !(v.mode === 'backup' && v.backupStatus === 'ditolak'))
    .sort((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis());
  const sudahMasuk = absenHariIni.some((v) => v.type === 'masuk');

  // 0c. tidak boleh absen ganda (owner 1 Des 2026): masuk & pulang masing-masing sekali per hari — dicek sebelum foto diproses.
  //     Absen yang sudah berhasil (termasuk pulang sebelum jadwal setelah diperingatkan) tetap terhitung.
  { const sama = absenHariIni.filter((v) => v.type === type);
    if (sama.length) { const j = jamJkt(sama[0].createdAt.toDate());
      throw new HttpsError('already-exists', type === 'masuk' ? 'Kamu sudah absen masuk hari ini pukul ' + j + '. Absen masuk hanya bisa sekali sehari.' : 'Kamu sudah absen pulang hari ini pukul ' + j + '. Absen pulang hanya bisa sekali sehari.'); } }

  // 0d. feedback HRD 11 Des: absen pulang hanya bila sudah absen masuk (hari ini, atau shift malam yang masuk ≤18 jam lalu)
  if (type === 'keluar' && !sudahMasuk) {
    let adaMasuk = false;
    try { const sn = await db.collection('attendance').where('karyawanUid', '==', uid).where('createdAt', '>=', new Date(Date.now() - 18 * 3600e3)).get();
      const L = sn.docs.map((x) => x.data()).filter((v) => v.createdAt && !(v.mode === 'backup' && v.backupStatus === 'ditolak')).sort((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis());
      const m = L.filter((v) => v.type === 'masuk').pop(); adaMasuk = !!m && !L.some((v) => v.type === 'keluar' && v.createdAt.toMillis() > m.createdAt.toMillis()); }
    catch (e) { adaMasuk = true; }   // indeks belum siap: jangan sampai menghalangi absen
    if (!adaMasuk) throw new HttpsError('failed-precondition', 'Kamu belum absen masuk hari ini. Absen masuk dulu, baru absen pulang.');
  }

  // 0. data diri wajib lengkap sebelum bisa absen (pemilik 30 Nov); pulang tetap boleh bila hari ini sudah masuk
  let kurang = dataDiriKurang(hr, kw, await aturanDataDiriWajib());
  if (kurang.length && type === 'keluar' && sudahMasuk) kurang = [];
  if (kurang.length) throw new HttpsError('failed-precondition', 'Lengkapi data diri dulu di tab Profil (' + kurang.join(', ') + '), lalu absen lagi.');

  // 0b. wajah wajib sudah DIVERIFIKASI HRD (owner 1 Des 2026): belum daftar, menunggu, atau ditolak → tidak bisa absen.
  //     Absen keluar tetap boleh bila hari ini sudah absen masuk, supaya shift yang terlanjur dimulai bisa ditutup.
  const wjAwal = wjS.exists ? wjS.data() : null;
  if (!wjAwal || wjAwal.status !== 'disetujui') {
    const bolehKeluar = type === 'keluar' && sudahMasuk;
    if (!bolehKeluar) throw new HttpsError('failed-precondition', !wjAwal ? 'Wajahmu belum terdaftar. Daftarkan wajah dulu di Beranda (tombol Daftar wajah); absen bisa dipakai setelah HRD memverifikasinya.'
      : wjAwal.status === 'ditolak' ? 'Pendaftaran wajahmu ditolak HRD. Daftar ulang wajah di Beranda, lalu tunggu verifikasi HRD.' : 'Wajahmu sedang diperiksa HRD. Absen bisa dipakai setelah HRD memverifikasinya.');
  }

  // a. wajah
  const buf = fotoDariBase64(d.foto);
  const r = await W().sidikWajah(buf);
  if (!r.jumlahWajah) throw new HttpsError('failed-precondition', 'Wajah tidak terlihat. Hadapkan wajah ke kamera di tempat yang cukup terang.');
  let wajah = { status: 'belum_terdaftar', skor: null, jarak: null };
  const wj = wjS.exists ? wjS.data() : null;
  if (wj && wj.status === 'disetujui' && Array.isArray(wj.sidik)) {
    const pembanding = [wj.sidik].concat((wj.contoh || []).map((c) => c.v).filter(Array.isArray));
    const j = Math.min.apply(null, pembanding.map((s) => W().jarak(r.sidik, s)));
    // owner 9 Des 2026: kemiripan < 70% → absen gagal (tidak bisa dikirim untuk dicek); 70–74% → absen tercatat tapi
    // menunggu verifikasi HRD (tab Absensi); ≥ 75% → cocok.
    const sk = W().skor(j);
    wajah = { status: sk < WAJAH_GAGAL ? 'tidak_cocok' : sk < WAJAH_CEK ? 'perlu_cek' : 'cocok', skor: sk, jarak: Math.round(j * 1000) / 1000 };
    if (wajah.status === 'tidak_cocok') {
      // halaman /tim versi lama masih punya tombol "Kirim untuk dicek HRD": beri pesan error yang jelas, bukan hasil kosong
      if (d.kirimUntukDicek) throw new HttpsError('failed-precondition', 'Wajah belum cocok (kemiripan ' + sk + '%, minimal ' + WAJAH_GAGAL + '%). Absen belum tercatat. Muat ulang halaman lalu coba lagi.');
      return { ok: false, alasan: 'wajah_tidak_cocok', skor: sk, minimal: WAJAH_GAGAL };
    }
  }

  // b. lokasi
  const lat = typeof d.lat === 'number' ? d.lat : null, lng = typeof d.lng === 'number' ? d.lng : null;
  const bebas = bebasLokasi(kw, hr);
  const outs = (await outletsCache()).filter((o) => o.active !== false && typeof o.lat === 'number' && typeof o.lng === 'number');
  let outlet = kw.outlet || '', jarakM = null, radiusMaks = null, backup = null;
  const divK = hr.divisi || kw.divisi || '';
  const wfaIz = !bebas && !d.backupOutlet ? await wfaIzinHari(uid) : null;
  let wfa = wfaIz && wfaIz.status === 'approved' ? wfaIz : null;   // WFA hari ini sudah di-ACC atasan -> langsung bebas radius
  let wfaStatus = wfa ? 'disetujui' : '', wfaBaru = false;
  let lokasiRingkas = null;   // WFA: rangkuman alamat dari GPS HP untuk atasan
  if (d.backupOutlet) {
    // backup: kasir/tim outlet bertugas di outlet lain → dicek terhadap titik outlet tujuan, dihitung masuk setelah di-ACC atasan
    const jabK = [hr.subDivisi, kw.subDivisi, hr.posisi, kw.posisi].join(' ');
    if (divK !== 'Outlet Operations' || !/cashier|kasir/i.test(jabK)) throw new HttpsError('permission-denied', 'Absen backup khusus kasir outlet.');
    const o = outs.find((x) => norm(x.name) === norm(d.backupOutlet) && x.hrisAbsen !== false);
    if (!o) throw new HttpsError('failed-precondition', 'Titik lokasi ' + d.backupOutlet + ' belum diatur. Minta HRD melengkapinya.');
    if (lat == null) throw new HttpsError('failed-precondition', 'Lokasi GPS belum terbaca. Nyalakan GPS dan izinkan akses lokasi.');
    jarakM = haversine(lat, lng, o.lat, o.lng); radiusMaks = await radiusUntuk(o);
    const namaO = String(o.name).replace(/^Oma Opa Cakery\s*/i, '');
    if (jarakM > radiusMaks) return { ok: false, alasan: 'di_luar_radius', jarak: Math.round(jarakM), outlet: namaO, maks: radiusMaks };
    outlet = namaO; backup = { asal: kw.outlet || '' };
  } else if (!bebas && !wfa) {
    const o = outs.find((x) => norm(x.name) === norm(kw.outlet));
    if (!o) throw new HttpsError('failed-precondition', 'Titik lokasi ' + (kw.outlet || '(belum diatur)') + ' belum diatur. Minta HRD melengkapinya.');
    if (lat == null) throw new HttpsError('failed-precondition', 'Lokasi GPS belum terbaca. Nyalakan GPS dan izinkan akses lokasi.');
    jarakM = haversine(lat, lng, o.lat, o.lng); radiusMaks = await radiusUntuk(o);
    if (jarakM > radiusMaks) {
      // di luar lokasi: boleh absen sebagai WFA, izinnya menyusul (status menunggu ACC atasan, batas 1x24 jam)
      const alasanS = String((d.wfaSusul && d.wfaSusul.alasan) || '').trim().slice(0, 500);
      if (!wfaIz && alasanS.length < 3) return { ok: false, alasan: 'di_luar_radius', jarak: Math.round(jarakM), outlet: kw.outlet, maks: radiusMaks, bisaWfa: true };
      if (wfaIz) wfa = wfaIz;
      else {
        const j = (await aturanIzinList()).find((x) => x.kategori === 'wfa' && x.aktif);
        if (!j) throw new HttpsError('failed-precondition', 'Izin WFA sedang dinonaktifkan HRD. Absen harus di lokasi kerja.');
        const hariIniW = tanggalJkt(new Date());
        const ref = await db.collection('izin').add({ karyawanUid: uid, nama: kw.namaLengkap || '', outlet: kw.outlet || '', divisi: hr.divisi || kw.divisi || '', subDivisi: hr.subDivisi || kw.subDivisi || '',
          jenisId: j.id, jenisNama: j.nama, kategori: 'wfa', satuan: 'hari', dibayar: j.dibayar !== false, tanggalMulai: hariIniW, tanggalSelesai: hariIniW, hari: 1, jam: '', jamSelesai: '',
          alasan: alasanS, dokumenPaths: [], status: 'pending', otomatis: false, dariAbsen: true, createdAt: admin.firestore.FieldValue.serverTimestamp(), validatedByHRD: false });
        wfa = { id: ref.id, status: 'pending' }; wfaBaru = true;
      }
      wfaStatus = 'menunggu'; jarakM = null; radiusMaks = null;
    }
  }
  if (wfa && lat == null) {
    throw new HttpsError('failed-precondition', 'Lokasi HP belum terbaca. Absen WFA wajib menyalakan GPS dan mengizinkan akses lokasi, supaya atasan tahu lokasimu.');
  } else if (bebas && lat == null) { if (!outlet) outlet = 'Luar outlet'; }
  if ((bebas || wfa) && !backup && lat != null) {
    let best = null; outlet = ''; outs.filter((x) => x.hrisAbsen !== false).forEach((x) => { const j = haversine(lat, lng, x.lat, x.lng); if (j != null && (!best || j < best.j)) best = { n: String(x.name).replace(/^Oma Opa Cakery\s*/i, ''), j }; });
    if (best) { jarakM = best.j; if (best.j <= RADIUS_DEKAT_BEBAS) outlet = best.n; }
    if (!outlet) outlet = 'Luar outlet';
    if (wfa) { const teks = await ringkasLokasi(lat, lng);
      lokasiRingkas = { teks, dekat: best ? best.n : '', jarakM: best ? Math.round(best.j) : null, akurasi: typeof d.akurasi === 'number' ? Math.round(d.akurasi) : null }; }
  }
  if (!outlet) outlet = 'Luar outlet';

  // c. simpan foto & catatan absen
  const now = new Date(), tgl = tanggalJkt(now);
  const retensi = await aturanRetensi();   // owner 1 Des 2026: "langsung dihapus" → foto absen tidak disimpan
  // WFA: selfie WAJIB tersimpan (bukti untuk atasan) — bila HRD memilih "langsung dihapus", foto ikut terhapus di pembersihan berikutnya
  const perluCekWajah = wajah.status === 'perlu_cek';
  const photoPath = retensi.fotoAbsenBulan === 0 && !wfa && !perluCekWajah ? '' : await simpanFoto('absensi/' + uid + '/' + tgl + '_' + type + '_' + now.getTime() + '.jpg', buf);
  await db.collection('attendance').add({
    karyawanUid: uid, outlet, type, mode: backup ? 'backup' : wfa ? 'wfa' : bebas ? 'bebas' : 'normal', ...(wfa ? { wfaIzin: wfa.id, wfaStatus } : {}), ...(lokasiRingkas ? { lokasiRingkas } : {}),
    ...(backup ? { outletAsal: backup.asal, backupStatus: type === 'masuk' ? 'menunggu' : 'ikut_masuk' } : {}),
    lokasi: { lat, lng, akurasi: typeof d.akurasi === 'number' ? d.akurasi : null },
    jarak: jarakM == null ? null : Math.round(jarakM), radiusMaks, photoPath, faceCheckFailed: false,
    wajah, kedip: d.kedip === true, diverifikasiServer: true, ...(perluCekWajah ? { wajahCek: 'menunggu' } : {}),
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  // d. lembur: wajib diajukan & di-ACC atasan (pemilik 30 Nov). Absen keluar mengisi durasi lembur pada pengajuan hari itu.
  //    Tanpa pengajuan, lembur TIDAK tercatat walau absen berhasil — karyawan diberi tahu agar mengajukan.
  let lemburInfo = null;
  if (type === 'keluar') {
    try {
      const j = await db.doc('jadwal/' + uid + '_' + tgl).get();
      if (j.exists && j.data().jamSelesai && !j.data().libur) {
        const keluar = jamJkt(now), selesai = j.data().jamSelesai, durasi = menitLembur(selesai, keluar);
        const lref = db.doc('lembur/' + uid + '_' + tgl), ls = await lref.get();
        if (ls.exists) {
          await lref.set({ jamKeluarAktual: keluar, jamSelesaiJadwal: selesai, durasiLemburMenit: Math.max(0, durasi), keluarPada: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
          lemburInfo = { diajukan: true, status: ls.get('status'), durasi: Math.max(0, durasi) };
        } else if (durasi >= 15) lemburInfo = { diajukan: false, durasi };
      }
    } catch (e) { /* lembur gagal dicatat tidak boleh menggagalkan absen */ }
  }
  if (backup && type === 'masuk') {
    try { await kirimKeAtasan(uid, 'Absen backup perlu ACC', (kw.namaLengkap || 'Karyawan') + ' absen masuk BACKUP di ' + outlet + ' (outlet asal ' + (backup.asal || '-') + ') pukul ' + jamJkt(now) + ', ' + Math.round(jarakM) + ' m dari titik. Buka tab Tim saya untuk ACC — belum terhitung masuk sebelum di-ACC.'); } catch (e) { /* notif gagal tidak menggagalkan absen */ }
  }
  if (wfa && lokasiRingkas) {
    const tempat = (lokasiRingkas.teks || 'lokasi di luar outlet') + (lokasiRingkas.dekat ? ' (±' + teksJarak(lokasiRingkas.jarakM) + ' dari ' + lokasiRingkas.dekat + ')' : '');
    try {
      if (wfaStatus === 'menunggu') { if (type === 'masuk' || wfaBaru) await kirimKeAtasan(uid, 'Absen WFA perlu ACC', (kw.namaLengkap || 'Karyawan') + ' absen ' + (type === 'masuk' ? 'masuk' : 'pulang') + ' WFA pukul ' + jamJkt(now) + ' di ' + tempat + ', izinnya menyusul. Putuskan di Tim saya › Persetujuan izin paling lambat 1×24 jam — lewat itu diteruskan ke HRD.'); }
      else await kirimKeAtasan(uid, 'Absen WFA', (kw.namaLengkap || 'Karyawan') + ' absen ' + (type === 'masuk' ? 'masuk' : 'pulang') + ' WFA pukul ' + jamJkt(now) + ' di ' + tempat + '. Lihat di Tim saya › Monitoring absen.');
    } catch (e) { /* notif gagal tidak menggagalkan absen */ }
  }
  if (wfaBaru) await denyut('izin');
  return { ok: true, jam: jamJkt(now), outlet, jarak: jarakM == null ? null : Math.round(jarakM), bebas: bebas || !!wfa, wfa: !!wfa, wfaStatus, wajah, backup: !!backup, lembur: lemburInfo,
    lokasi: lokasiRingkas ? { teks: lokasiRingkas.teks, dekat: lokasiRingkas.dekat, jarak: lokasiRingkas.jarakM } : null };
});

// ================================================================ PAYROLL (migrasi dari sheet "REPORT PAYROLL URANUS")
// Tiga grup payroll, masing-masing satu file sheet per bulan & aturannya sendiri:
//  office = "MANUAL" (PT Supreme Taste Investama) · outlet = "(OUTLET)" kasir per jam · pabrik = "(PABRIK)"
// Rumus mengikuti tab "Laporan Payroll Aktif" tiap file (dicocokkan: total November sama dengan sheet).
// Kategori yang di file November bernilai 0 untuk semua orang di grup itu: dinonaktifkan sementara (nolDiSheet).
const CARA_PAYROLL = ['karyawan', 'karyawanPerJam', 'perHari', 'perJamLembur', 'perShiftMalam', 'perTerlambat', 'perAlpha', 'manual', 'tetap'];
const KP = (id, nama, jenis, cara, extra) => Object.assign({ id, nama, jenis, cara, nilai: 0, nilaiPartTime: 0, nilaiSmg: 0, prorata: 'tidak', aktif: true, nolDiSheet: false }, extra || {});
const OFF = { aktif: false, nolDiSheet: true };
function komponenGrup(g) {
  const o = g === 'office', ou = g === 'outlet', pa = g === 'pabrik';
  return [
    ou ? KP('gaji_pokok', 'Gaji Pokok', 'pendapatan', 'karyawanPerJam') : KP('gaji_pokok', 'Gaji Pokok', 'pendapatan', 'karyawan', { prorata: 'gaji' }),
    KP('uang_makan', 'Uang Makan', 'pendapatan', 'perHari', Object.assign({ nilai: 15000, nilaiPartTime: 7500 }, ou ? OFF : {})),
    KP('uang_transport', 'Uang Transport', 'pendapatan', 'perHari', Object.assign({ nilai: 10000, nilaiPartTime: 7500 }, ou ? OFF : {})),
    KP('shift_malam', 'Tunjangan Shift Malam', 'pendapatan', 'perShiftMalam', pa ? { nilai: 8000 } : OFF),
    KP('bonus_gudang', 'Bonus Gudang / Takar', 'pendapatan', 'karyawan', o ? OFF : {}),
    KP('uang_lembur', 'Uang Lembur', 'pendapatan', 'perJamLembur', { nilai: o ? 12500 : 7500, nilaiSmg: ou ? 10000 : 0 }),
    KP('bonus_jabatan', 'Bonus Jabatan', 'pendapatan', 'karyawan', o ? { prorata: 'jabatan' } : ou ? OFF : {}),
    KP('bonus_masa_kerja', 'Bonus Masa Kerja', 'pendapatan', 'karyawan'),
    KP('bonus_kinerja', 'Bonus Kinerja (KPI)', 'pendapatan', 'manual', OFF),
    KP('bonus_pelayanan', 'Bonus Pelayanan', 'pendapatan', 'manual', OFF),
    KP('bonus_upselling', 'Bonus Up Selling+', 'pendapatan', 'manual', OFF),
    KP('bonus_lainnya', 'Bonus Lainnya', 'pendapatan', 'manual', pa ? OFF : {}),
    KP('bonus_kasir_smg', 'Bonus Kasir Semarang Awal', 'pendapatan', 'manual', OFF),
    KP('bonus_event', 'Bonus Event', 'pendapatan', 'manual', OFF),
    KP('bpjs_tunjangan', 'BPJS TK', 'pendapatan', 'karyawan'),
    KP('angsuran_hutang', 'Angsuran Hutang', 'potongan', 'manual', OFF),
    KP('pelunasan_hutang', 'Pelunasan Hutang', 'potongan', 'manual', OFF),
    KP('pot_alpha', 'Alpha', 'potongan', 'perAlpha', pa ? { nilai: 200000 } : OFF),
    KP('pot_terlambat', 'Keterlambatan', 'potongan', 'perTerlambat', { nilai: 20000, nilaiPartTime: ou ? 10000 : 0 }),
    KP('denda_lainnya', 'Denda Lainnya', 'potongan', 'manual', o ? OFF : {}),
    KP('bpjs_potongan', 'BPJS TK', 'potongan', 'karyawan'),
  ];
}
const GRUP_PAYROLL = ['office', 'outlet', 'pabrik'];
const PAYROLL_BAWAAN = {
  periode: { tanggalMulai: 21 },
  grup: {
    office: { nama: 'Office', pt: 'PT Supreme Taste Investama', satuan: 'hari', prorata: { minHari: 18, pembagiGaji: 22, pembagiJabatan: 26 }, komponen: komponenGrup('office') },
    outlet: { nama: 'Outlet', pt: 'PT Ultima Rasa Nusantara', satuan: 'jam', prorata: { minHari: 18, pembagiGaji: 26, pembagiJabatan: 26 }, komponen: komponenGrup('outlet') },
    pabrik: { nama: 'Pabrik', pt: 'PT Ultima Rasa Nusantara', satuan: 'hari', prorata: { minHari: 18, pembagiGaji: 26, pembagiJabatan: 26 }, komponen: komponenGrup('pabrik') },
  },
  sumber: { office: '1QCKm-uMMsK8fUEUCEVc0rNcAAhmc3BN6oBrsieKJPKI', outlet: '1BWITUtZd22se55ux39NtcDtFL0zM1oRtJGoAro_-5Cw', pabrik: '1sMCBj7AhUyiaoCKclHtqSSLEQUCFRaySAxJqoErDRhE' },
  folder: '1i3WfxkVr8PsDObZgzCTa8bdTON5oYTvt',
};
function rapikanKomponen(x, i) {
  const angka = (v) => { v = Math.round(Number(v)); return isFinite(v) && v >= 0 ? Math.min(v, 1e9) : 0; };
  const nama = String(x.nama || '').trim().slice(0, 60); if (!nama) return null;
  return { id: String(x.id || ('k' + i)).replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || ('k' + i), nama, jenis: x.jenis === 'potongan' ? 'potongan' : 'pendapatan',
    cara: CARA_PAYROLL.includes(x.cara) ? x.cara : 'manual', nilai: angka(x.nilai), nilaiPartTime: angka(x.nilaiPartTime), nilaiSmg: angka(x.nilaiSmg), nilaiLebih: angka(x.nilaiLebih), nilaiLebihPartTime: angka(x.nilaiLebihPartTime),
    prorata: ['gaji', 'jabatan'].includes(x.prorata) ? x.prorata : 'tidak', aktif: x.aktif !== false, nolDiSheet: !!x.nolDiSheet, ket: String(x.ket || '').slice(0, 200) };
}
function rapikanGrup(id, x) {
  const B = PAYROLL_BAWAAN.grup[id], v = x || {}, angka = (n, lo, hi, def) => { n = Math.round(Number(n)); return isFinite(n) && n >= lo && n <= hi ? n : def; };
  const komponen = (Array.isArray(v.komponen) && v.komponen.length ? v.komponen : B.komponen).map(rapikanKomponen).filter(Boolean);
  const ids = new Set(); komponen.forEach((k, i) => { while (ids.has(k.id)) k.id += '_' + i; ids.add(k.id); });
  const p = v.prorata || {};
  return { id, nama: String(v.nama || B.nama).slice(0, 40), pt: String(v.pt || B.pt).slice(0, 80), satuan: B.satuan, komponen,
    prorata: { minHari: angka(p.minHari, 0, 31, B.prorata.minHari), pembagiGaji: angka(p.pembagiGaji, 1, 31, B.prorata.pembagiGaji), pembagiJabatan: angka(p.pembagiJabatan, 1, 31, B.prorata.pembagiJabatan) } };
}
async function aturanPayroll() {
  const s = await db.doc('settings/payrollAturan').get(), v = s.exists ? s.data() : {}, B = PAYROLL_BAWAAN;
  const lamaOffice = !v.grup && Array.isArray(v.komponen) && v.komponen.length ? { komponen: v.komponen, prorata: v.prorata } : null;   // aturan versi 1 (hanya office)
  const grup = {}; GRUP_PAYROLL.forEach((g) => { grup[g] = rapikanGrup(g, (v.grup || {})[g] || (g === 'office' ? lamaOffice : null)); });
  const sumber = {}; GRUP_PAYROLL.forEach((g) => { const x = (v.sumber || {})[g]; sumber[g] = typeof x === 'string' && x ? x : B.sumber[g]; });
  const periode = Object.assign({}, B.periode, v.periode || {}); periode.kpiBulan = periode.kpiBulan === 'sama' ? 'sama' : 'lalu';
  return { periodeGaji: v.periodeGaji || '', periode, grup, sumber, folder: v.folder || B.folder, tersimpan: s.exists && !!v.grup };
}
// grup seorang karyawan: yang tersimpan di data gajinya, atau tebakan dari divisi
function grupKaryawan(o, gaji) {
  if (gaji && GRUP_PAYROLL.includes(gaji.grup)) return gaji.grup;
  const t = (o.subDivisi || '') + ' ' + (o.posisi || '');
  if (o.divisi === 'Outlet Operations' && /cashier|kasir/i.test(t)) return 'outlet';
  if (['Production', 'Logistics', 'Operasional Pabrik'].includes(o.divisi)) return 'pabrik';
  return 'office';
}
function rentangPayroll(periode, tMulai) {
  const [y, m] = periode.split('-').map(Number), t = Math.max(1, Math.min(28, Number(tMulai) || 1));
  if (t === 1) { const akhir = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); return { dari: periode + '-01', sampai: akhir }; }
  return { dari: new Date(Date.UTC(y, m - 2, t)).toISOString().slice(0, 10), sampai: new Date(Date.UTC(y, m - 1, t - 1)).toISOString().slice(0, 10) };
}
// satu slip: G = aturan grup, gaji = profil gaji karyawan, kh = kehadiran, manual = komponen manual bulan itu, ctx.smg = outlet Semarang
function hitungSlip(G, gaji, kh, manual, ctx, ubah) {
  gaji = gaji || {}; kh = kh || {}; manual = manual || {}; ctx = ctx || {}; ubah = ubah || {};
  const masuk = +kh.masuk || 0, cuti = (+kh.cuti || 0) + (+kh.liburDibayar || 0), sakit = +kh.sakit || 0, sakitP = +kh.sakitPenambah || 0, oto = ctx.otomatis || {};
  const hariBayar = masuk + cuti + sakitP, pt = !!gaji.partTime, P = G.prorata, rincian = [], rp = (n) => Math.round(n).toLocaleString('id-ID');
  G.komponen.forEach((k) => {
    const pakaiUbah = ubah[k.id] != null && ubah[k.id] !== '', adaOto = k.cara === 'manual' && !(k.id in manual) && Number(oto[k.id]) > 0;
    if (!k.aktif && !pakaiUbah && !adaOto) return; let v = 0, ket = '';
    if (k.cara === 'karyawan') {
      v = Number(gaji[k.id]) || 0; const pb = Number(gaji.pembagiHari) || P.pembagiGaji;
      if (k.prorata === 'gaji' && v && (masuk + cuti + sakit) < P.minHari) { v = v / pb * (masuk + cuti); ket = 'prorata ' + (masuk + cuti) + '/' + pb + ' hari'; }
      if (k.prorata === 'jabatan' && v && (masuk + cuti) < P.minHari) { v = v / P.pembagiJabatan * (masuk + cuti); ket = 'prorata ' + (masuk + cuti) + '/' + P.pembagiJabatan + ' hari'; }
    } else if (k.cara === 'karyawanPerJam') { const r = Number(gaji[k.id]) || 0, j = +kh.jamKerja || 0; v = r * j; ket = (Math.round(j * 100) / 100) + ' jam × ' + rp(r); }
    else if (k.cara === 'perHari') { const r = pt && k.nilaiPartTime ? k.nilaiPartTime : k.nilai; v = r * hariBayar; ket = hariBayar + ' hari × ' + rp(r); }
    else if (k.cara === 'perJamLembur') { const r = ctx.smg && k.nilaiSmg ? k.nilaiSmg : k.nilai, j = +kh.lemburJam || 0; v = r * j; ket = (Math.round(j * 100) / 100) + ' jam × ' + rp(r); }
    else if (k.cara === 'perShiftMalam') { const n = +kh.shiftMalam || 0; v = k.nilai * n; ket = n + ' shift × ' + rp(k.nilai); }
    else if (k.cara === 'perTerlambat') { const r = pt && k.nilaiPartTime ? k.nilaiPartTime : k.nilai, n = +kh.terlambat || 0, n2 = +kh.terlambatLebih || 0;
      const r2 = pt ? (k.nilaiLebihPartTime || (k.nilaiPartTime ? r : (k.nilaiLebih || r))) : (k.nilaiLebih || r);   // tarif telat >20 menit (kosong = sama dengan ≤20 menit)
      v = r * n + r2 * n2; ket = n2 ? n + ' kali ≤20 mnt × ' + rp(r) + ' + ' + n2 + ' kali >20 mnt × ' + rp(r2) : n + ' kali × ' + rp(r); }
    else if (k.cara === 'perAlpha') { const n = +kh.alpa || 0; v = k.nilai * n; ket = n + ' hari × ' + rp(k.nilai); }
    else if (k.cara === 'manual') { if (k.id in manual) v = Number(manual[k.id]) || 0; else { v = Number(oto[k.id]) || 0; if (v) ket = (ctx.otoKet || {})[k.id] || 'otomatis'; } }
    else if (k.cara === 'tetap') v = k.nilai;
    if (pakaiUbah) { v = Number(ubah[k.id]) || 0; ket = 'disesuaikan' + (ket ? ' (rumus: ' + ket + ')' : ''); }
    v = Math.round(v); if (!v) return;
    rincian.push({ id: k.id, nama: k.nama, jenis: k.jenis, nilai: v, ket });
  });
  const kotor = rincian.filter((r) => r.jenis === 'pendapatan').reduce((s2, r) => s2 + r.nilai, 0), potongan = rincian.filter((r) => r.jenis === 'potongan').reduce((s2, r) => s2 + r.nilai, 0);
  return { rincian, kotor, potongan, bersih: kotor - potongan };
}
// Payroll DIKUNCI sementara (owner 1 Des 2026): hanya Master, GM, dan Manajer HRD — walau peran lain diberi "kelola payroll".
// Akun Payroll terpisah yang akan dibuat owner: peran yang id/namanya mengandung "payroll" + otoritas kelolaPayroll.
const PAYROLL_PERAN = ['master', 'gm', 'manajerHrd', 'hrdPayroll'];   // HRD lain (HRD, HRD Rekrutmen & Development) tidak bisa
async function pastikanPayroll(req) {
  const p = await peranPengguna(req), khusus = /payroll/i.test(p.peran + ' ' + (p.nama || '')) && !!p.izin.kelolaPayroll;
  if (!PAYROLL_PERAN.includes(p.peran) && !khusus) throw new HttpsError('permission-denied', 'Payroll sementara hanya untuk Master, GM, dan Manajer HRD.');
  return p.uid;
}
// slip gaji satu karyawan untuk tab Karyawan (owner 1 Des 2026) — hanya peran payroll (aturan sama dengan tab Payroll)
// tampilan web (tema warna /hrd & /tim) dan warna slip gaji (owner 1 Des 2026)
const TEMA_WEB = ['navy', 'cokelat', 'hijau', 'teal', 'pink', 'fuchsia', 'marun', 'ungu', 'grafit'];
const KUNCI_SLIP = ['kop', 'aksen', 'plus', 'min', 'net', 'draft'];
exports.tampilanAmbil = onCall(async (req) => { butuhLogin(req); const s = await db.doc('settings/tampilan').get(); const v = s.exists ? s.data() : {}; return { tema: v.tema || 'navy', slip: v.slip || null }; });
exports.simpanTampilan = onCall(async (req) => {
  const p = await peranPengguna(req); if (!p.izin.pengaturan) throw new HttpsError('permission-denied', 'Peranmu (' + p.nama + ') tidak bisa mengubah tampilan.');
  const d = req.data || {}, out = { diubahOleh: p.uid, updatedAt: admin.firestore.FieldValue.serverTimestamp() };
  if (d.tema != null) { if (!TEMA_WEB.includes(d.tema)) throw new HttpsError('invalid-argument', 'Tema tidak dikenal.'); out.tema = d.tema; }
  if (d.slip != null) { const w = {}; KUNCI_SLIP.forEach((k) => { if (/^#[0-9a-f]{6}$/i.test(String(d.slip[k] || ''))) w[k] = String(d.slip[k]).toLowerCase(); });
    const lg = Math.round(Number(d.slip.logo)); if (lg >= 60 && lg <= 140) w.logo = lg; out.slip = w; }
  await db.doc('settings/tampilan').set(out, { merge: true });
  denyut('tampilan'); return { ok: true };
});
exports.slipKaryawan = onCall(async (req) => {
  await pastikanPayroll(req);
  const uid = String((req.data || {}).uid || ''); if (!/^[\w-]{3,80}$/.test(uid)) throw new HttpsError('invalid-argument', 'Karyawan tidak valid.');
  const s = await db.collection('payroll').where('karyawanUid', '==', uid).get();
  const items = s.docs.map((d) => { const v = d.data(); return { id: d.id, periode: v.periode || '', status: v.status || 'draft', grup: v.grup || '', ringkasan: !!v.ringkasan,
    rincian: v.rincian || [], totalKotor: v.totalKotor, totalPotongan: v.totalPotongan, totalGaji: v.totalGaji != null ? v.totalGaji : v.bersih, kehadiran: v.kehadiran || {}, dari: v.dari || '', sampai: v.sampai || '', catatan: v.catatan || '',
    gajiPokok: v.gajiPokok || 0, lemburNominal: v.lemburNominal || 0, bonus: v.bonus || 0, potonganAbsen: v.potonganAbsen || 0, komponenTambahan: v.komponenTambahan || [], komponenPotongan: v.komponenPotongan || [] }; })
    .filter((x) => x.periode).sort((a, b) => String(b.periode).localeCompare(String(a.periode)));
  return { items };
});
// feedback HRD 11 Des: slip gaji milik sendiri (final) dibaca lewat server — baca langsung ke koleksi payroll ditolak aturan akses
function jsonAman(v) { if (v && typeof v.toMillis === 'function') return v.toMillis(); if (Array.isArray(v)) return v.map(jsonAman);
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach((k) => { o[k] = jsonAman(v[k]); }); return o; } return v; }
exports.slipSaya = onCall(async (req) => {
  const uid = butuhLogin(req), s = await db.collection('payroll').where('karyawanUid', '==', uid).where('status', '==', 'final').get();
  return { items: s.docs.map((x) => Object.assign({ id: x.id }, jsonAman(x.data()))) };
});
exports.payrollAturanAmbil = onCall(async (req) => { await pastikanPayroll(req); return { aturan: await aturanPayroll(), bawaan: PAYROLL_BAWAAN, cara: CARA_PAYROLL }; });
exports.simpanPayrollAturan = onCall(async (req) => {
  await pastikanPayroll(req); const d = req.data || {}, B = PAYROLL_BAWAAN;
  const grup = {}; GRUP_PAYROLL.forEach((g) => { grup[g] = rapikanGrup(g, (d.grup || {})[g]); if (!grup[g].komponen.length) throw new HttpsError('invalid-argument', 'Grup ' + g + ' butuh minimal satu komponen.'); });
  const sumber = {}; GRUP_PAYROLL.forEach((g) => { const m = String((d.sumber || {})[g] || '').match(/[-\w]{25,}/); sumber[g] = m ? m[0] : B.sumber[g]; });
  const t = Math.round(Number((d.periode || {}).tanggalMulai));
  await db.doc('settings/payrollAturan').set({ grup, sumber, periode: { tanggalMulai: t >= 1 && t <= 28 ? t : 21, kpiBulan: (d.periode || {}).kpiBulan === 'sama' ? 'sama' : 'lalu' }, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });   // merge: periodeGaji tetap
  return { aturan: await aturanPayroll() };
});
// data gaji per karyawan: grup + nilai komponen "per karyawan" (per jam untuk kasir outlet)
exports.gajiKaryawanDaftar = onCall(async (req) => {
  await pastikanPayroll(req);
  const [snapK, snapH, A] = await Promise.all([db.collection('karyawan').where('approvalStatus', '==', 'approved').get(), db.collection('karyawanHR').get(), aturanPayroll()]);
  const hrMap = {}; snapH.forEach((x) => { hrMap[x.id] = x.data(); });
  const daftar = []; snapK.forEach((x) => { const v = x.data(), h = hrMap[x.id] || {}; if (v.active === false || v.isDummy) return;
    const o = { uid: x.id, nama: v.namaLengkap || '', nomorPegawai: v.nomorPegawai || '', divisi: h.divisi || v.divisi || '', subDivisi: h.subDivisi || v.subDivisi || '', posisi: v.posisi || '', outlet: v.outlet || '', gaji: h.gaji || {} };
    o.grup = grupKaryawan(o, o.gaji); daftar.push(o); });
  daftar.sort((a, b) => a.nama.localeCompare(b.nama));
  const kolom = {}; GRUP_PAYROLL.forEach((g) => { kolom[g] = A.grup[g].komponen.filter((k) => k.cara === 'karyawan' || k.cara === 'karyawanPerJam'); });
  return { daftar, kolom, grup: GRUP_PAYROLL.map((g) => ({ id: g, nama: A.grup[g].nama, pt: A.grup[g].pt })) };
});
exports.simpanGajiKaryawan = onCall(async (req) => {
  const uid = await pastikanPayroll(req), d = req.data || {}, A = await aturanPayroll(), gi = d.gaji || {};
  const target = String(d.uid || ''); if (!target) throw new HttpsError('invalid-argument', 'Karyawan belum dipilih.');
  const grup = GRUP_PAYROLL.includes(gi.grup) ? gi.grup : 'office', ids = A.grup[grup].komponen.filter((k) => k.cara === 'karyawan' || k.cara === 'karyawanPerJam').map((k) => k.id);
  const perJam = new Set(A.grup[grup].komponen.filter((k) => k.cara === 'karyawanPerJam').map((k) => k.id));
  const g = { grup }; ids.forEach((id) => { const n = Number(gi[id]), v = perJam.has(id) ? Math.round(n * 1000) / 1000 : Math.round(n); if (isFinite(v) && v >= 0) g[id] = v; });
  g.partTime = !!gi.partTime; const pbh = Math.round(Number(gi.pembagiHari)); if (pbh >= 20 && pbh <= 31) g.pembagiHari = pbh; else g.pembagiHari = admin.firestore.FieldValue.delete();
  g.diubah = new Date().toISOString(); g.diubahOleh = await namaPengguna(uid);
  await db.doc('karyawanHR/' + target).set({ gaji: g }, { merge: true }); return { ok: true };
});
// ---- baca sheet: ID tab dicari dari nama tab (tiap bulan file baru, gid bisa berbeda)
async function tabSheet(sheetId) {
  const r = await fetch('https://docs.google.com/spreadsheets/d/' + sheetId + '/htmlview');
  if (!r.ok) throw new HttpsError('unavailable', 'Sheet tidak bisa dibuka (' + r.status + '). Pastikan aksesnya "siapa saja yang punya link".');
  const t = await r.text(), tab = {}, re = /items\.push\(\{name: "([^"]+)"[^}]*?gid: "(\d+)"/g; let m;
  while ((m = re.exec(t))) tab[m[1].trim().toUpperCase()] = m[2];
  const judul = (t.match(/<title>([^<]*)/) || [])[1] || '';
  return { tab, judul: judul.replace(/ - Google Drive$/, '').trim() };
}
async function csvTab(sheetId, gid) {
  const r = await fetch('https://docs.google.com/spreadsheets/d/' + sheetId + '/export?format=csv&gid=' + gid);
  if (!r.ok) throw new HttpsError('unavailable', 'Tab sheet tidak bisa dibaca (' + r.status + ').');
  return parseCsv(await r.text());
}
function tabelSheet(rows, kunci) {
  let hi = -1, maks = -1;
  rows.slice(0, 30).forEach((r, i) => { if (!r.some((c) => String(c).trim().toUpperCase() === kunci)) return; const n = r.filter((c) => /[A-Za-z]/.test(String(c))).length; if (n > maks) { maks = n; hi = i; } });
  if (hi < 0) return { hdr: [], data: [] };
  const hdr = rows[hi].map((c) => String(c).replace(/\s+/g, ' ').trim());
  return { hdr, data: rows.slice(hi + 1).filter((r) => r.some((c) => String(c).trim())) };
}
// angka sheet: "1.850.000" / "Rp 71.860.680" / "Rp -" / "48441490.38"; durasi "216:00:00" → jam
const angkaSheet = (v) => { if (typeof v === 'number') return v; let t = String(v == null ? '' : v).replace(/[^\d,.-]/g, '').replace(/^-+$/, ''); if (!t) return 0;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
  else if (/^-?\d+,\d+$/.test(t)) t = t.replace(',', '.');
  const n = Number(t); return isFinite(n) ? n : 0; };
const jamSheet = (v) => { const m = String(v || '').trim().match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/); return m ? (+m[1]) + (+m[2]) / 60 + (+(m[3] || 0)) / 3600 : angkaSheet(v); };
const idNorm = (v) => String(v || '').replace(/\D/g, '').replace(/^0+/, '');
function colSheet(T, nama, ke) { const n0 = nama.toUpperCase(); let n = 0; for (let i = 0; i < T.hdr.length; i++) { const h = T.hdr[i].toUpperCase(); if (h === n0 || h.startsWith(n0 + ' (')) { if (n === (ke || 0)) return i; n++; } } return -1; }
// kolom uang di tab "Laporan Payroll Aktif" per komponen: saat impor, slip disamakan dengan angka sheet bila rumus web berbeda
// (tarif bulan lama, angka yang diketik langsung, komponen yang sedang dinonaktifkan)
const KOLOM_LAPORAN = { gaji_pokok: ['Gaji Pokok'], uang_makan: ['Uang Makan'], uang_transport: ['Uang Transport'], shift_malam: ['Shift Malam', 1], bonus_gudang: ['Bonus Gudang/TAKAR'],
  uang_lembur: ['Uang Lembur'], bonus_jabatan: ['Bonus Jabatan'], bonus_masa_kerja: ['Bonus Masa Kerja'], bonus_kinerja: ['Bonus Kinerja'], bonus_pelayanan: ['Bonus Pelayanan'],
  bonus_upselling: ['Bonus Up Selling+'], bonus_lainnya: ['Bonus Lainnya'], bonus_kasir_smg: ['Bonus Kasir Semarang Awal'], bonus_event: ['Bonus Event'], bpjs_tunjangan: ['BPJS TK', 0],
  angsuran_hutang: ['Angsuran Hutang'], pelunasan_hutang: ['Pelunasan Hutang'], pot_alpha: ['Alpha'], pot_terlambat: ['Keterlambatan'], denda_lainnya: ['Denda Lainnya'], bpjs_potongan: ['BPJS TK', 1] };
exports.imporPayrollSheet = onCall({ timeoutSeconds: 540, memory: '1GiB' }, async (req) => {
  await pastikanPayroll(req); const d = req.data || {}, A = await aturanPayroll();
  const periode = /^\d{4}-\d{2}$/.test(d.periode || '') ? d.periode : tanggalJkt(new Date()).slice(0, 7);
  const terbaru = !A.periodeGaji || periode >= A.periodeGaji;   // impor bulan lama tidak menimpa data gaji karyawan saat ini
  const sumber = {}; GRUP_PAYROLL.forEach((g) => { const m = String(((d.sumber || {})[g]) || (terbaru ? A.sumber[g] : '') || '').match(/[-\w]{25,}/); if (m) sumber[g] = m[0]; });
  const [snapK, snapH] = await Promise.all([db.collection('karyawan').where('approvalStatus', '==', 'approved').get(), db.collection('karyawanHR').get()]);
  const hrMap = {}; snapH.forEach((x) => { hrMap[x.id] = x.data(); });
  const byId = {}, byNik = {}, byNama = {}, kw = {}, normNama = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
  snapK.forEach((x) => { const v = x.data(), h = hrMap[x.id] || {}; if (v.isDummy) return; kw[x.id] = v; if (v.nomorPegawai) byId[idNorm(v.nomorPegawai)] = x.id; const nik = String(h.noKtp || '').replace(/\D/g, ''); if (nik.length === 16) byNik[nik] = x.id; (byNama[normNama(v.namaLengkap)] = byNama[normNama(v.namaLengkap)] || []).push(x.id); });
  const cari = (id, nik, nama) => byId[idNorm(id)] || byNik[String(nik || '').replace(/\D/g, '')] || ((byNama[normNama(nama)] || []).length === 1 ? byNama[normNama(nama)][0] : null);
  const gaji = {}, input = {}, laporan = {}, set = (uid, k, v) => { (gaji[uid] = gaji[uid] || {})[k] = v; }, man = (uid) => (input[uid] = input[uid] || { manual: {} }).manual;
  const hasil = {}, U = (k) => String(k).split('|')[0];
  for (const g of GRUP_PAYROLL) {
    if (!sumber[g]) continue;
    // kunci uid|grup: satu orang bisa ada di 2 file (pindah grup). Yang tidak ada di data karyawan web (mis. sudah keluar) disimpan sebagai arsip_<ID sheet>
    const cariG = (a1, a2, a3) => { const u = cari(a1, a2, a3) || (idNorm(a1) ? 'arsip_' + idNorm(a1) : null); return u ? u + '|' + g : null; };
    const G = A.grup[g], info = await tabSheet(sumber[g]), T = info.tab, arsip = new Set(); let nKh = 0;
    const baca = async (nama, kunci) => (T[nama] ? tabelSheet(await csvTab(sumber[g], T[nama]), kunci) : { hdr: [], data: [] });
    const [GP, DB, PD, LP, PT] = await Promise.all([baca('GAJI POKOK', 'ID KARYAWAN'), baca('DATABASE KARYAWAN', 'NIP'), baca('PENDAPATAN', 'ID KARYAWAN'), baca('LAPORAN PAYROLL AKTIF', 'ID KARYAWAN'), T['POTONGAN'] ? baca('POTONGAN', 'ID KARYAWAN') : baca('UTANG KARYAWAN', 'ID KARYAWAN')]);
    if (!LP.data.length) throw new HttpsError('failed-precondition', 'Tab "Laporan Payroll Aktif" tidak ditemukan di file ' + (info.judul || g) + '.');
    const induk = {}; const gI = { id: colSheet(GP, 'ID KARYAWAN'), nik: colSheet(GP, 'NO KTP'), nama: colSheet(GP, 'Nama Lengkap'), pokok: colSheet(GP, 'Gaji Pokok') };
    GP.data.forEach((r) => { const k = cariG(r[gI.id], r[gI.nik], r[gI.nama]); if (k) induk[U(k)] = r; });
    const bpjs = {}; const dI = { id: colSheet(DB, 'NIP'), nama: colSheet(DB, 'NAMA KARYAWAN'), bpjs: colSheet(DB, 'STATUS BPJS TK'), nik: colSheet(DB, 'NO. KTP') };
    DB.data.forEach((r) => { const k = cariG(r[dI.id], r[dI.nik], r[dI.nama]); if (!k) return; const s2 = String(r[dI.bpjs] || '').toUpperCase(); bpjs[U(k)] = s2.includes('TERDAFTAR') && !s2.includes('TIDAK'); });
    // Laporan: daftar karyawan grup ini + kehadiran periode
    const L = (n, k) => colSheet(LP, n, k), lI = { id: L('ID Karyawan'), nama: L('Nama Karyawan'), jab: L('Jabatan'), lvl: L('Level'), pen: L('Penempatan'), masuk: L('Masuk (hari)'), jam: L('Masuk (jam kerja)'), cuti: L('Cuti'), ijin: L('Ijin'), sakit: L('Sakit'),
      sakitP: L('Sakit Penambah Transport dan Makan'), alpa: L('Alpa'), telat: L('Total Terlambat'), malam: L('Shift Malam', 0), lemJam: L('Lembur'), gp: L('Gaji Pokok'), lembur: L('Uang Lembur'), bpjsT: L('BPJS TK', 0), bpjsP: L('BPJS TK', 1) };
    const kLem = G.komponen.find((k) => k.cara === 'perJamLembur') || { nilai: 12500 }, teks = (r, c) => (c >= 0 ? String(r[c] || '').trim() : '');
    LP.data.forEach((r) => { const nama = String(r[lI.nama] || '').trim(); if (!nama || !String(r[lI.id] || '').trim()) return; const uid = cariG(r[lI.id], '', nama); if (!uid) return; const u0 = U(uid);
      if (u0.startsWith('arsip_')) arsip.add(nama);
      const n = (c) => (c >= 0 ? angkaSheet(r[c]) : 0), ir = induk[u0], smg = areaOutlet(String(r[lI.pen] || (kw[u0] || {}).outlet || '')) === 3; nKh++;
      laporan[uid] = g; set(uid, 'grup', g); set(uid, 'partTime', /part ?time/i.test(teks(r, lI.lvl)));
      if (g === 'office') set(uid, 'pembagiHari', /office|kantor/i.test(teks(r, lI.pen)) ? 22 : 26);
      ['bonus_masa_kerja', 'bonus_jabatan', 'bonus_gudang'].forEach((k) => set(uid, k, 0));   // diisi dari tab Pendapatan di bawah
      if (ir && gI.pokok >= 0 && g !== 'outlet') set(uid, 'gaji_pokok', angkaSheet(ir[gI.pokok]));
      const kh = { masuk: n(lI.masuk), cuti: n(lI.cuti), izin: n(lI.ijin), sakit: n(lI.sakit), sakitPenambah: n(lI.sakitP), alpa: n(lI.alpa), terlambat: n(lI.telat), shiftMalam: n(lI.malam), sumber: 'sheet' };
      if (g === 'outlet') { kh.jamKerja = lI.jam >= 0 ? jamSheet(r[lI.jam]) : 0; kh.lemburJam = lI.lemJam >= 0 ? jamSheet(r[lI.lemJam]) : 0; if (kh.jamKerja && n(lI.gp)) set(uid, 'gaji_pokok', Math.round(n(lI.gp) / kh.jamKerja * 1000) / 1000); }
      else kh.lemburJam = n(lI.lembur) / ((smg && kLem.nilaiSmg) || kLem.nilai || 12500);
      const I = input[uid] = input[uid] || { manual: {} }; I.kehadiran = kh;
      I.info = { nama, idSheet: idNorm(r[lI.id]), jabatan: teks(r, lI.jab), level: teks(r, lI.lvl), penempatan: teks(r, lI.pen) };
      if (lI.bpjsT >= 0) set(uid, 'bpjs_tunjangan', n(lI.bpjsT)); else set(uid, 'bpjs_tunjangan', bpjs[u0] ? 14172 : 0);
      if (lI.bpjsP >= 0) set(uid, 'bpjs_potongan', n(lI.bpjsP)); else set(uid, 'bpjs_potongan', bpjs[u0] ? 14172 : 0); });
    // Pendapatan bulan ini: nilai per orang + bonus manual
    const P2 = (n) => colSheet(PD, n), pI = { id: P2('ID Karyawan'), nama: P2('Nama Karyawan') };
    PD.data.forEach((r) => { const uid = cariG(r[pI.id], '', r[pI.nama]); if (!uid || laporan[uid] !== g) return;
      [['gaji_pokok', 'Gaji Pokok'], ['bonus_gudang', 'Bonus Gudang/takar'], ['bonus_jabatan', 'Bonus Jabatan'], ['bonus_masa_kerja', 'Bonus Masa Kerja']].forEach(([k, nm]) => { const c = P2(nm); if (c < 0) return; const v = angkaSheet(r[c]); if (k === 'gaji_pokok' && (g === 'outlet' || !v)) return; set(uid, k, v); });
      const m = man(uid); [['bonus_kinerja', 'Bonus Kinerja'], ['bonus_pelayanan', 'Bonus Pelayanan'], ['bonus_upselling', 'Bonus Up Selling+'], ['bonus_lainnya', 'Bonus Lainnya'], ['bonus_kasir_smg', 'Bonus Kasir Semarang Awal'], ['bonus_event', 'Bonus Event']].forEach(([k, nm]) => { const c = P2(nm); if (c >= 0) m[k] = angkaSheet(r[c]); }); });
    // Potongan / Utang bulan ini
    const uI = { id: colSheet(PT, 'ID Karyawan'), nama: colSheet(PT, 'Nama Karyawan') };
    PT.data.forEach((r) => { const uid = cariG(r[uI.id], '', r[uI.nama]); if (!uid || laporan[uid] !== g) return; const m = man(uid);
      [['angsuran_hutang', 'Angsuran Hutang'], ['pelunasan_hutang', 'Pelunasan Hutang'], ['denda_lainnya', 'Denda Lainnya']].forEach(([k, nm]) => { const c = colSheet(PT, nm); if (c >= 0) m[k] = angkaSheet(r[c]); }); });
    // pembagi prorata per orang (sheet kadang ÷22, kadang ÷26), lalu samakan tiap komponen dengan angka di Laporan
    const kotS = L('Total Gaji Kotor'), potS = L('Total Potongan'), cek = { kotorSheet: 0, potonganSheet: 0, kotorWeb: 0, potonganWeb: 0 }, sudah = new Set(); let nSesuai = 0;
    LP.data.forEach((r) => { const uid = cariG(r[lI.id], '', String(r[lI.nama] || '').trim()); if (!uid || laporan[uid] !== g || sudah.has(uid)) return; sudah.add(uid);
      const I = input[uid], kh = I.kehadiran, gg = gaji[uid] || {}, n = (c) => (c >= 0 ? angkaSheet(r[c]) : 0), ctx = { smg: areaOutlet(String(r[lI.pen] || (kw[U(uid)] || {}).outlet || '')) === 3 };
      const gp = n(lI.gp), pk = Number(gg.gaji_pokok) || 0, hari = kh.masuk + kh.cuti;
      if (g !== 'outlet' && gp && pk && hari && (kh.masuk + kh.cuti + kh.sakit) < G.prorata.minHari) { const pb = pk * hari / gp; if (Math.abs(pb - 22) < 0.5) set(uid, 'pembagiHari', 22); else if (Math.abs(pb - 26) < 0.5) set(uid, 'pembagiHari', 26); }
      I.manual = I.manual || {}; I.ubah = {};
      const h = hitungSlip(G, gg, kh, I.manual, ctx, I.ubah);
      G.komponen.forEach((k) => { const kol = KOLOM_LAPORAN[k.id]; if (!kol) return; const c = L(kol[0], kol[1] || 0); if (c < 0) return;
        const vs = Math.round(angkaSheet(r[c])), vw = (h.rincian.find((x) => x.id === k.id) || {}).nilai || 0; if (Math.abs(vs - vw) <= 2) return;
        if (k.cara === 'manual' && k.aktif) I.manual[k.id] = vs; else I.ubah[k.id] = vs; nSesuai++; });
      const h2 = hitungSlip(G, gg, kh, I.manual, ctx, I.ubah);
      cek.kotorSheet += n(kotS); cek.potonganSheet += n(potS); cek.kotorWeb += h2.kotor; cek.potonganWeb += h2.potongan; });
    Object.keys(cek).forEach((k) => { cek[k] = Math.round(cek[k]); });
    hasil[g] = { file: info.judul, karyawan: nKh, arsip: [...arsip].sort().slice(0, 100), nArsip: arsip.size, disesuaikan: nSesuai, cek,
      tidakCocok: [...arsip].sort().slice(0, 100), nTidakCocok: arsip.size };
  }
  const now = new Date().toISOString(), oleh = await namaPengguna(req.auth.uid); let batch = db.batch(), nb = 0;
  const tulis = async (ref, data, ganti) => { if (ganti) batch.set(ref, data); else batch.set(ref, data, { merge: true }); if (++nb >= 400) { await batch.commit(); batch = db.batch(); nb = 0; } };
  // satu orang bisa ada di 2 file (pindah grup di tengah periode): grup dengan hari kerja terbanyak = slip utama, grup lain = slip tambahan {uid}_{periode}_{grup}
  const perOrang = {}; Object.keys(laporan).forEach((k) => { (perOrang[U(k)] = perOrang[U(k)] || []).push(laporan[k]); });
  const hari = (k) => { const kh = (input[k] || {}).kehadiran || {}; return (kh.masuk || 0) + (kh.cuti || 0) + (kh.jamKerja || 0) / 8; };
  // input periode ini yang berasal dari impor lama tapi tidak ada lagi di file → dihapus (input buatan HRD untuk karyawan web tetap)
  const baru = new Set(); Object.keys(perOrang).forEach((uid) => { const gs = perOrang[uid]; baru.add(uid + '_' + periode); gs.forEach((g) => baru.add(uid + '_' + periode + '_' + g)); });
  const lamaInput = await db.collection('payrollInput').where('periode', '==', periode).get();
  for (const x of lamaInput.docs) { if (baru.has(x.id) || !(x.get('tambahan') || x.get('arsip') || x.get('diimpor'))) continue; batch.delete(x.ref); if (++nb >= 400) { await batch.commit(); batch = db.batch(); nb = 0; } }
  let nTambahan = 0, nArsip = 0;
  for (const uid of Object.keys(perOrang)) {
    const gs = perOrang[uid].slice().sort((a, b) => hari(uid + '|' + b) - hari(uid + '|' + a)), utama = gs[0], isArsip = uid.startsWith('arsip_');
    if (isArsip) nArsip++;
    else if (terbaru) await tulis(db.doc('karyawanHR/' + uid), { gaji: Object.assign({}, gaji[uid + '|' + utama], { sumber: 'sheet', diimpor: now, diubahOleh: oleh, periode }) });
    for (const g of gs) { const tb = g !== utama; if (tb) nTambahan++;
      await tulis(db.doc('payrollInput/' + uid + '_' + periode + (tb ? '_' + g : '')), Object.assign({ karyawanUid: uid, periode, grup: g, diimpor: now, ubah: {}, manual: {}, tambahan: tb, arsip: isArsip, gaji: gaji[uid + '|' + g] || {} }, input[uid + '|' + g]), true); }
  }
  if (nb) await batch.commit();
  if (terbaru) await db.doc('settings/payrollAturan').set({ sumber: Object.assign({}, A.sumber, sumber), periodeGaji: periode }, { merge: true });
  return { ok: true, periode, grup: hasil, karyawan: Object.keys(perOrang).length, tambahan: nTambahan, arsip: nArsip, dataGajiDiperbarui: terbaru };
});
// ---- hitung payroll satu periode: dari data impor (per slip), lalu karyawan aktif lain dari absen web; slip final tidak ditimpa
async function kehadiranWeb(anggota, dari, sampai) {
  const { per } = await hitungDisiplin(anggota, dari, sampai), out = {};
  anggota.forEach((a) => { const o = per[a.uid] || {}; const lab = (l) => (o.cutiList || []).filter((x) => x.label === l).length;
    out[a.uid] = { masuk: (o.hadirList || []).length, cuti: (o.cutiList || []).filter((x) => !['Sakit', 'Izin'].includes(x.label)).length, izin: lab('Izin'), sakit: lab('Sakit'), sakitPenambah: 0,
      alpa: (o.tidakList || []).length, terlambat: o.telat || 0, shiftMalam: 0, jamKerja: 0, lemburJam: (o.lemburMenit || 0) / 60, sumber: 'web', belumDinilai: (o.belumDihitung || 0) + (o.dikecualikan || 0) }; });
  return out;
}
function kompatSlip(h) {   // kolom lama yang dibaca halaman Slip gaji di /tim
  const ambil = (id) => (h.rincian.find((r) => r.id === id) || {}).nilai || 0;
  return { gajiPokok: ambil('gaji_pokok'), lemburNominal: ambil('uang_lembur'), bonus: 0, potonganAbsen: 0,
    komponenTambahan: h.rincian.filter((r) => r.jenis === 'pendapatan' && !['gaji_pokok', 'uang_lembur'].includes(r.id)).map((r) => ({ nama: r.nama, nominal: r.nilai })),
    komponenPotongan: h.rincian.filter((r) => r.jenis === 'potongan').map((r) => ({ nama: r.nama, nominal: r.nilai })), totalGaji: h.bersih };
}
function dataSlip(a, periode, R, grup, kh, h, catatan, ubah) {
  return Object.assign({ karyawanUid: a.uid, periode, grup, dari: R.dari, sampai: R.sampai, status: 'draft', versi: 2, rincian: h.rincian, totalKotor: h.kotor, totalPotongan: h.potongan, kehadiran: kh,
    hariKerja: (kh.masuk || 0) + (kh.alpa || 0), hariHadir: kh.masuk || 0, hariAlpha: kh.alpa || 0, lemburMenit: Math.round((kh.lemburJam || 0) * 60), catatan: catatan || '', ubah: ubah || {},
    updatedAt: admin.firestore.FieldValue.serverTimestamp() }, kompatSlip(h));
}
function orangSlip(uid, kwv, h0, I) {   // identitas slip: dari data karyawan web, atau dari sheet untuk arsip
  const inf = (I && I.info) || {};
  if (kwv) return { uid, nama: kwv.namaLengkap || '', outlet: kwv.outlet || '', divisi: h0.divisi || kwv.divisi || '', subDivisi: h0.subDivisi || kwv.subDivisi || '', posisi: kwv.posisi || '' };
  return { uid, nama: inf.nama || '', outlet: inf.penempatan || '', divisi: '', subDivisi: '', posisi: inf.jabatan || '' };
}
// ---- kehadiran payroll penuh dari absen web (HRD #30, 11 Des 2026): tanpa upload sheet report
// masuk = hari hadir + hari yang dikecualikan HRD (dianggap hadir); jam kerja kasir = jam jadwal tiap hari hadir dikurangi pulang lebih awal
// (+8 jam sakit hari pertama, 5 jam hari berikutnya, 8 jam cuti — Tatib Outlet); telat dipisah ≤20 / >20 menit (izin datang tidak dihitung);
// telat > 4 jam = hampir pasti lupa absen masuk (absen pertama baru sore) → tidak dipotong otomatis, ditandai telatCek untuk dicek HRD;
// shift malam = hadir dengan jadwal mulai 18.00–03.59; libur kalender kerja Office di hari kerja = dibayar (UT/UM, #39);
// KPI (nominal bulan lalu / bulan sama) & denda di periode itu masuk otomatis ke Bonus Kinerja & Denda Lainnya.
const menitJam = (a, b) => { const x = menitDari(a), y = menitDari(b); if (x == null || y == null) return 0; let d = y - x; if (d <= 0) d += 1440; return d; };
async function kehadiranPayrollWeb(anggota, dari, sampai, A, periode) {
  const { per } = await hitungDisiplin(anggota, dari, sampai), out = {};
  const [py, pm] = periode.split('-').map(Number), kpiPer = A.periode.kpiBulan === 'sama' ? periode : new Date(Date.UTC(py, pm - 2, 1)).toISOString().slice(0, 7);
  const r2 = (n) => Math.round(n * 100) / 100, NB = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  anggota.forEach((a) => {
    const o = per[a.uid] || {}, cl = o.cutiList || [], sakitT = cl.filter((x) => x.label === 'Sakit').map((x) => x.tgl).sort(), izinN = cl.filter((x) => x.label === 'Izin').length, cutiN = cl.length - sakitT.length - izinN;
    let menit = 0, tanpaPulang = 0, malam = 0;
    const hariJam = (h) => { let m = menitJam(h.mulai, h.selesai) || 480;
      if (h.keluar) { const x = menitDari(h.mulai), y = menitDari(h.selesai), k = menitDari(h.keluar); if (y > x && k < y && k > x) m -= (y - k); } else tanpaPulang++;
      return Math.max(0, m); };
    (o.hadirDetail || []).forEach((h) => { menit += hariJam(h); const mm = menitDari(h.mulai); if (mm != null && (mm >= 18 * 60 || mm < 4 * 60)) malam++; });
    (o.kecList || []).forEach((h) => { menit += menitJam(h.mulai, h.selesai) || 480; });
    let jamSakit = 0; sakitT.forEach((t, i) => { const kemarin = new Date(new Date(t + 'T12:00:00Z').getTime() - 864e5).toISOString().slice(0, 10); jamSakit += i && sakitT[i - 1] === kemarin ? 5 : 8; });
    const tl = o.telatList || [], h = o.hr || {}, kp = (h.kpi || []).find((x) => x.periode === kpiPer), kpiN = kp ? Math.round(Number(kp.nominal) || 0) : 0, denda = Math.round(o.dendaTotal || 0);
    const kh = { masuk: (o.hadirList || []).length + (o.kecList || []).length, jamKerja: r2(menit / 60 + jamSakit + cutiN * 8), cuti: cutiN, izin: izinN, sakit: sakitT.length, sakitPenambah: 0,
      alpa: (o.tidakList || []).length, terlambat: tl.filter((x) => x.m <= 20).length, terlambatLebih: tl.filter((x) => x.m > 20 && x.m <= 240).length, telatCek: tl.filter((x) => x.m > 240).length, shiftMalam: malam, lemburJam: r2((o.lemburMenit || 0) / 60),
      liburDibayar: o.liburDibayar || 0, sumber: 'web', belumDinilai: o.belumDihitung || 0, dikecualikan: (o.kecList || []).length, tanpaPulang, tanpaJadwal: o.tanpaJadwal || 0, mulaiAbsen: o.mulaiAbsen || '' };
    const otomatis = {}, otoKet = {};
    if (kpiN) { otomatis.bonus_kinerja = kpiN; otoKet.bonus_kinerja = 'KPI ' + NB[+kpiPer.slice(5) - 1] + ' ' + kpiPer.slice(0, 4) + ' · skor ' + (Number(kp.skor) || 0); }
    if (denda) { otomatis.denda_lainnya = denda; otoKet.denda_lainnya = (o.denda || []).length + ' catatan denda'; }
    out[a.uid] = { kh, otomatis, otoKet };
  });
  return out;
}
// siapkan input payroll dari absen web untuk satu periode. Koreksi HRD (kehadiran yang diubah manual, komponen manual, koreksi rumus) tetap dipakai;
// input hasil impor sheet periode ini diganti.
async function inputPayrollWeb(periode, R, A, snapK, hrMap, snapI) {
  const lamaI = {}; snapI.forEach((x) => { lamaI[x.id] = x.data(); });
  const anggota = [], tanpaGaji = [];
  snapK.forEach((x) => { const v = x.data(), h = hrMap[x.id] || {}; if (v.isDummy) return;
    if (v.active === false && !(String(v.statusManualTanggal || '') >= R.dari)) return;   // keluar sebelum periode ini
    const a = orangSlip(x.id, v, h, null), gaji = h.gaji || {}; if (!Number(gaji.gaji_pokok)) { tanpaGaji.push({ uid: x.id, nama: a.nama, divisi: a.subDivisi || a.divisi, outlet: a.outlet }); return; }
    a.gaji = gaji; anggota.push(a); });
  const web = anggota.length ? await kehadiranPayrollWeb(anggota, R.dari, R.sampai, A, periode) : {}, inputs = {}, belumAbsen = [], pakaiSheet = new Set();
  anggota.forEach((a) => { const id = a.uid + '_' + periode, L = lamaI[id] || {}, dariSheet = !!L.diimpor, w = web[a.uid];
    // belum pernah absen web sama sekali di periode ini: jangan dibuatkan slip nol. Pakai data impor sheet bila ada, kalau tidak masuk daftar "belum absen web".
    if (!w.kh.mulaiAbsen || w.kh.mulaiAbsen > R.sampai) { if (dariSheet && L.kehadiran) pakaiSheet.add(id); else belumAbsen.push({ uid: a.uid, nama: a.nama, grup: grupKaryawan(a, a.gaji), divisi: a.subDivisi || a.divisi, outlet: a.outlet }); return; }
    const manualKh = !dariSheet && L.kehadiran && L.kehadiran.sumber === 'manual';
    inputs[id] = { karyawanUid: a.uid, periode, grup: grupKaryawan(a, a.gaji), gaji: a.gaji, web: true, khWeb: w.kh, kehadiran: manualKh ? L.kehadiran : w.kh,
      manual: dariSheet ? {} : (L.manual || {}), ubah: dariSheet ? {} : (L.ubah || {}), otomatis: w.otomatis, otoKet: w.otoKet, tambahan: false, arsip: false, _a: a }; });
  const hapusLama = Object.keys(lamaI).filter((id) => !inputs[id] && !pakaiSheet.has(id) && !(lamaI[id].tambahan && pakaiSheet.has(id.split('_').slice(0, 2).join('_'))) && (lamaI[id].diimpor || lamaI[id].tambahan || lamaI[id].arsip || lamaI[id].web));
  return { inputs, tanpaGaji, hapusLama, belumAbsen, pakaiSheet: pakaiSheet.size };
}
exports.hitungPayroll = onCall({ timeoutSeconds: 300, memory: '1GiB' }, async (req) => {
  await pastikanPayroll(req); const d = req.data || {}, A = await aturanPayroll();
  const periode = /^\d{4}-\d{2}$/.test(d.periode || '') ? d.periode : tanggalJkt(new Date()).slice(0, 7), R = rentangPayroll(periode, A.periode.tanggalMulai);
  let [snapK, snapH, snapI, snapP] = await Promise.all([db.collection('karyawan').where('approvalStatus', '==', 'approved').get(), db.collection('karyawanHR').get(),
    db.collection('payrollInput').where('periode', '==', periode).get(), db.collection('payroll').where('periode', '==', periode).get()]);
  const hrMap = {}, kwAll = {}, lamaDoc = {}, adaInput = new Set(); snapH.forEach((x) => { hrMap[x.id] = x.data(); }); snapK.forEach((x) => { kwAll[x.id] = x.data(); });
  snapP.forEach((x) => { lamaDoc[x.id] = x.data(); }); snapI.forEach((x) => { if (x.get('kehadiran')) adaInput.add(x.get('karyawanUid')); });
  let batch = db.batch(), nb = 0, n = 0, lewat = 0, tanpaKh = 0, dibersihkan = 0; const T = {}, ditulis = new Set();
  const modeWeb = d.sumber === 'web';
  if (modeWeb) {   // payroll dari absen web: tanpa sheet report (HRD #30)
    const W = await inputPayrollWeb(periode, R, A, snapK, hrMap, snapI);
    if (d.pratinjau) {   // tidak menulis apa pun: ringkasan + pembanding slip yang sudah ada (mis. hasil sheet)
      const baris = [], Tg = {};
      Object.keys(W.inputs).forEach((id) => { const I = W.inputs[id], a = I._a, g = A.grup[I.grup] ? I.grup : 'office';
        const h = hitungSlip(A.grup[g], I.gaji, I.kehadiran, I.manual, { smg: areaOutlet(a.outlet) === 3, otomatis: I.otomatis, otoKet: I.otoKet }, I.ubah), L = lamaDoc[id] || null, k = I.kehadiran;
        const t = (Tg[g] = Tg[g] || { n: 0, kotor: 0, potongan: 0, bersih: 0, lama: 0, nLama: 0 }); t.n++; t.kotor += h.kotor; t.potongan += h.potongan; t.bersih += h.bersih; if (L) { t.lama += L.totalGaji || 0; t.nLama++; }
        baris.push({ id, nama: a.nama, grup: g, outlet: a.outlet, divisi: a.subDivisi || a.divisi, masuk: k.masuk, jamKerja: k.jamKerja, alpa: k.alpa, terlambat: k.terlambat, terlambatLebih: k.terlambatLebih, telatCek: k.telatCek || 0, shiftMalam: k.shiftMalam, lemburJam: k.lemburJam, belumDinilai: k.belumDinilai, tanpaPulang: k.tanpaPulang, liburDibayar: k.liburDibayar, mulaiAbsen: k.mulaiAbsen,
          kotor: h.kotor, potongan: h.potongan, bersih: h.bersih, lama: L ? { bersih: L.totalGaji || 0, masuk: (L.kehadiran || {}).masuk || 0, jamKerja: (L.kehadiran || {}).jamKerja || 0, sumber: (L.kehadiran || {}).sumber || '', status: L.status || 'draft' } : null }); });
      baris.sort((x, y) => x.nama.localeCompare(y.nama));
      return { ok: true, pratinjau: true, periode, dari: R.dari, sampai: R.sampai, perGrup: Tg, baris, tanpaGaji: W.tanpaGaji, belumAbsen: W.belumAbsen, pakaiSheet: W.pakaiSheet };
    }
    for (const id of W.hapusLama) { if ((lamaDoc[id] || {}).status === 'final') continue; batch.delete(db.doc('payrollInput/' + id)); if (++nb >= 400) { await batch.commit(); batch = db.batch(); nb = 0; } }
    const now = new Date().toISOString();
    for (const id of Object.keys(W.inputs)) { if ((lamaDoc[id] || {}).status === 'final') continue; const I = Object.assign({}, W.inputs[id]); delete I._a; I.dihitung = now;
      batch.set(db.doc('payrollInput/' + id), I); if (++nb >= 400) { await batch.commit(); batch = db.batch(); nb = 0; } }
    if (nb) { await batch.commit(); batch = db.batch(); nb = 0; }
    snapI = await db.collection('payrollInput').where('periode', '==', periode).get();
    tanpaKh = W.tanpaGaji.length + W.belumAbsen.length; var infoWeb = { belumAbsen: W.belumAbsen.length, pakaiSheet: W.pakaiSheet, tanpaGaji: W.tanpaGaji.length };
  }
  const simpan = async (id, a, g, kh, h, I, extra) => { ditulis.add(id); const t = (T[g] = T[g] || { n: 0, kotor: 0, potongan: 0, bersih: 0 }); t.n++; t.kotor += h.kotor; t.potongan += h.potongan; t.bersih += h.bersih; n++;
    batch.set(db.doc('payroll/' + id), Object.assign(dataSlip(a, periode, R, g, kh, h, (lamaDoc[id] || {}).catatan, I.ubah), extra, { createdAt: (lamaDoc[id] || {}).createdAt || admin.firestore.FieldValue.serverTimestamp() }));
    if (++nb >= 400) { await batch.commit(); batch = db.batch(); nb = 0; } };
  // 1) slip dari data impor sheet / input HRD (id slip = id input)
  for (const x of snapI.docs) {
    const I = x.data(), uid = I.karyawanUid, id = x.id, v = kwAll[uid]; if (!I.kehadiran || (v && v.isDummy)) continue;
    if (!v && !I.arsip) continue;   // karyawan sudah dihapus permanen
    if ((lamaDoc[id] || {}).status === 'final') { ditulis.add(id); lewat++; continue; }
    const a = orangSlip(uid, v, hrMap[uid] || {}, I), gaji = I.gaji || (hrMap[uid] || {}).gaji || {}, g = A.grup[I.grup] ? I.grup : grupKaryawan(a, gaji);
    const h = hitungSlip(A.grup[g], gaji, I.kehadiran, I.manual, { smg: areaOutlet(a.outlet) === 3, otomatis: I.otomatis, otoKet: I.otoKet }, I.ubah);
    await simpan(id, a, g, I.kehadiran, h, I, { tambahan: !!I.tambahan, arsip: !!I.arsip, info: I.info || {}, grupNama: A.grup[g].nama, namaArsip: I.arsip ? a.nama : '', web: !!I.web, khWeb: I.khWeb || null });
  }
  // 2) karyawan aktif tanpa data impor: kehadiran dari absen web (hanya periode terbaru; bulan lama mengikuti file payroll saja)
  if (!modeWeb && (!A.periodeGaji || periode >= A.periodeGaji)) {
    const anggota = []; snapK.forEach((x) => { const v = x.data(), h = hrMap[x.id] || {}; if (v.isDummy || v.active === false || adaInput.has(x.id) || !Number((h.gaji || {}).gaji_pokok)) return; anggota.push(orangSlip(x.id, v, h, null)); });
    const web = anggota.length ? await kehadiranWeb(anggota, R.dari, R.sampai) : {};
    for (const a of anggota) {
      const id = a.uid + '_' + periode; if ((lamaDoc[id] || {}).status === 'final') { ditulis.add(id); lewat++; continue; }
      const gaji = (hrMap[a.uid] || {}).gaji || {}, g = grupKaryawan(a, gaji), w = web[a.uid] || {};
      if (!w.masuk || w.belumDinilai || A.grup[g].satuan === 'jam') { tanpaKh++; continue; }
      const h = hitungSlip(A.grup[g], gaji, w, {}, { smg: areaOutlet(a.outlet) === 3 }, {});
      await simpan(id, a, g, w, h, {}, { grupNama: A.grup[g].nama });
    }
  }
  // 3) draft lama yang tidak dihitung lagi dihapus
  for (const id of Object.keys(lamaDoc)) { if (ditulis.has(id) || lamaDoc[id].status === 'final' || lamaDoc[id].ringkasan) continue;   /* slip ringkasan manajemen (Salary Summary) tidak disentuh */ batch.delete(db.doc('payroll/' + id)); dibersihkan++; if (++nb >= 400) { await batch.commit(); batch = db.batch(); nb = 0; } }
  if (nb) await batch.commit();
  await db.doc('payrollRingkas/' + periode).set({ tanpaKehadiran: tanpaKh, dihitung: n, sumber: modeWeb ? 'web' : 'sheet', pada: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true, periode, dari: R.dari, sampai: R.sampai, n, lewat, tanpaKehadiran: tanpaKh, dibersihkan, perGrup: T, sumber: modeWeb ? 'web' : 'sheet', infoWeb: modeWeb ? infoWeb : null };
});
// pengelompokan untuk sebaran gaji: Office / Pabrik / Outlet / Manajemen (SPV ke atas), area & outlet, divisi
const AREA_NAMA = { 1: 'Jogja', 2: 'Solo', 3: 'Semarang' };
function kelompokSlip(v, k, h) {
  const inf = v.info || {}, lvl = h.strukturalLevel || k.strukturalLevel || '', nm = String(k.namaLengkap || inf.nama || v.namaArsip || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const manajemen = v.grup === 'manajemen' || ['spv', 'manajer', 'gm'].includes(lvl) || !!SPV_AREA[nm] || /supervisor|manager|manajer/i.test(inf.level || '') || /management/i.test(inf.jabatan || '');
  const grup = v.grup || 'office', tempat = grup === 'outlet' ? (inf.penempatan || k.outlet || '') : (k.outlet || '');
  const am = String(inf.jabatan || '').match(/cashier\s+([a-z]+)/i), area = am ? am[1].charAt(0).toUpperCase() + am[1].slice(1).toLowerCase() : (AREA_NAMA[areaOutlet(tempat)] || (SPV_AREA[nm] ? AREA_NAMA[SPV_AREA[nm]] : ''));
  const divisi = h.subDivisi || k.subDivisi || h.divisi || k.divisi || (v.grup === 'manajemen' ? inf.divisi : '') || inf.jabatan || '';
  return { kelompok: manajemen ? 'manajemen' : grup, area: grup === 'outlet' || manajemen ? area : '', tempat: grup === 'outlet' ? tempat : '', divisiS: divisi };
}
exports.payrollDaftar = onCall(async (req) => {
  await pastikanPayroll(req); const d = req.data || {}, A = await aturanPayroll();
  const periode = /^\d{4}-\d{2}$/.test(d.periode || '') ? d.periode : tanggalJkt(new Date()).slice(0, 7);
  const [snapP, snapK, snapH, rk, ss] = await Promise.all([db.collection('payroll').where('periode', '==', periode).get(), db.collection('karyawan').get(), db.collection('karyawanHR').select('divisi', 'subDivisi', 'strukturalLevel').get(), db.doc('payrollRingkas/' + periode).get(), db.doc('salarySummary/' + periode).get()]);
  const kw = {}; snapK.forEach((x) => { kw[x.id] = x.data(); }); const hr = {}; snapH.forEach((x) => { hr[x.id] = x.data(); });
  const slip = snapP.docs.map((x) => { const v = x.data(), k = kw[v.karyawanUid] || {}, h = hr[v.karyawanUid] || {}, inf = v.info || {};
    return Object.assign({ id: x.id, nip: k.nomorPegawai || inf.idSheet || '', posisi: k.posisi || inf.jabatan || '', nama: k.namaLengkap || v.namaArsip || inf.nama || '(tidak ditemukan)', outlet: k.outlet || (v.grup === 'outlet' ? inf.penempatan || '' : ''), divisi: h.divisi || k.divisi || '', subDivisi: h.subDivisi || k.subDivisi || inf.jabatan || '' },
      v, kelompokSlip(v, k, h), { createdAt: null, updatedAt: null, finalizedAt: null }); });
  slip.sort((a, b) => a.nama.localeCompare(b.nama));
  const grup = {}; GRUP_PAYROLL.forEach((g) => { grup[g] = { id: g, nama: A.grup[g].nama, pt: A.grup[g].pt, satuan: A.grup[g].satuan, komponen: A.grup[g].komponen }; });
  grup.manajemen = { id: 'manajemen', nama: 'Manajemen', pt: 'Salary Summary', satuan: 'bulan', komponen: [] };
  const sv = ss.exists ? ss.data() : null, pencocokan = sv ? { berkas: sv.berkas || '', oleh: sv.oleh || '', diimpor: sv.diimpor ? sv.diimpor.toMillis() : 0, ringkas: sv.ringkas || {}, cocok: sv.cocok || {} } : null;
  return { periode, rentang: rentangPayroll(periode, A.periode.tanggalMulai), slip, grup, tanpaKehadiran: (rk.data() || {}).tanpaKehadiran || 0, sumberHitung: (rk.data() || {}).sumber || '', kpiBulan: A.periode.kpiBulan, sumber: A.sumber, folder: A.folder, periodeGaji: A.periodeGaji || '', pencocokan };
});
// rekap setahun untuk grafik sebaran & tren: satu baris ringkas per slip
exports.payrollRekap = onCall({ memory: '512MiB' }, async (req) => {
  await pastikanPayroll(req); const t = String((req.data || {}).tahun || ''), tahun = /^\d{4}$/.test(t) ? t : tanggalJkt(new Date()).slice(0, 4);
  const [snapP, snapK, snapH] = await Promise.all([
    db.collection('payroll').where('periode', '>=', tahun + '-01').where('periode', '<=', tahun + '-12').select('karyawanUid', 'periode', 'grup', 'totalGaji', 'totalKotor', 'info', 'namaArsip', 'status').get(),
    db.collection('karyawan').select('namaLengkap', 'outlet', 'divisi', 'subDivisi', 'strukturalLevel').get(), db.collection('karyawanHR').select('divisi', 'subDivisi', 'strukturalLevel').get()]);
  const kw = {}; snapK.forEach((x) => { kw[x.id] = x.data(); }); const hr = {}; snapH.forEach((x) => { hr[x.id] = x.data(); });
  const baris = snapP.docs.map((x) => { const v = x.data(), k = kw[v.karyawanUid] || {}, h = hr[v.karyawanUid] || {}, s = kelompokSlip(v, k, h);
    return [v.periode, v.grup || 'office', s.kelompok, s.area, s.tempat, s.divisiS, Math.round(v.totalGaji || 0), Math.round(v.totalKotor || 0), k.namaLengkap || v.namaArsip || (v.info || {}).nama || '', v.karyawanUid, v.status === 'final' ? 1 : 0]; });
  return { tahun, kolom: ['periode', 'grup', 'kelompok', 'area', 'tempat', 'divisi', 'bersih', 'kotor', 'nama', 'uid', 'final'], baris };
});
exports.payrollInputSimpan = onCall(async (req) => {
  await pastikanPayroll(req); const d = req.data || {}, uid = String(d.uid || ''), periode = String(d.periode || '');
  if (!uid || !/^\d{4}-\d{2}$/.test(periode)) throw new HttpsError('invalid-argument', 'Data tidak lengkap.');
  const ext = d.tambahan && GRUP_PAYROLL.includes(d.grup) ? '_' + d.grup : '', id = uid + '_' + periode + ext;
  const ref = db.doc('payroll/' + id), cur = await ref.get(); if (cur.exists && cur.get('status') === 'final') throw new HttpsError('failed-precondition', 'Slip sudah final.');
  const A = await aturanPayroll(), num = (v) => { v = Number(v); return isFinite(v) && v >= 0 ? v : 0; }, inRef = db.doc('payrollInput/' + id), inLama = (await inRef.get()).data() || {};
  const kh = d.kehadiran ? Object.assign({}, inLama.kehadiran || (cur.exists ? cur.get('kehadiran') : {}) || {}, ...['masuk', 'jamKerja', 'cuti', 'izin', 'sakit', 'sakitPenambah', 'alpa', 'terlambat', 'terlambatLebih', 'shiftMalam', 'lemburJam', 'liburDibayar'].map((k) => (k in d.kehadiran ? { [k]: num(d.kehadiran[k]) } : {})), { sumber: 'manual' }) : (inLama.kehadiran || (cur.exists ? cur.get('kehadiran') : {}) || {});
  const manual = Object.assign({}, inLama.manual || {}); Object.keys(d.manual || {}).forEach((k) => { manual[k] = Math.round(num(d.manual[k])); });
  const ubah = Object.assign({}, inLama.ubah || {}); Object.keys(d.ubah || {}).forEach((k) => { if (d.ubah[k] === null || d.ubah[k] === '') delete ubah[k]; else ubah[k] = Math.round(num(d.ubah[k])); });
  await inRef.set({ karyawanUid: uid, periode, kehadiran: kh, diubah: new Date().toISOString() }, { merge: true });
  await inRef.update({ manual, ubah });   // update mengganti map utuh (koreksi yang dikosongkan ikut hilang)
  const [kwS, hrS] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get()]), h0 = hrS.data() || {};
  const a = orangSlip(uid, kwS.exists ? kwS.data() : null, h0, inLama), gaji = inLama.gaji || h0.gaji || {}, grup = A.grup[inLama.grup] ? inLama.grup : (ext ? d.grup : grupKaryawan(a, gaji));
  const h = hitungSlip(A.grup[grup], gaji, kh, manual, { smg: areaOutlet(a.outlet) === 3, otomatis: inLama.otomatis, otoKet: inLama.otoKet }, ubah), R = rentangPayroll(periode, A.periode.tanggalMulai);
  await ref.set(Object.assign(dataSlip(a, periode, R, grup, kh, h, String(d.catatan != null ? d.catatan : (cur.exists ? cur.get('catatan') || '' : '')).slice(0, 300), ubah),
    { tambahan: !!ext, arsip: !!inLama.arsip, info: inLama.info || {}, grupNama: A.grup[grup].nama, namaArsip: inLama.arsip ? a.nama : '', web: !!inLama.web, khWeb: inLama.khWeb || null, createdAt: (cur.exists && cur.get('createdAt')) || admin.firestore.FieldValue.serverTimestamp() }));
  return { ok: true };
});

// ================================================================ DENYUT (pembaruan otomatis tanpa refresh)
// Tiap perubahan penting menaikkan settings/denyut.<topik>; /tim & /hrd mendengarkan dokumen ini dan memuat ulang tab yang relevan.
const TOPIK_DENYUT = ['izin', 'izinAturan', 'cuti', 'cutiAturan', 'lembur', 'jadwal', 'absen', 'payroll', 'karyawan', 'peran', 'dataDiri', 'tampilan', 'surat', 'pengajuanSurat', 'aspirasi', 'kontrak'];
function denyut(...topik) {
  const d = { pada: admin.firestore.FieldValue.serverTimestamp() }, t = Date.now(); topik.filter((x) => TOPIK_DENYUT.includes(x)).forEach((x) => { d[x] = t; });
  return db.doc('settings/denyut').set(d, { merge: true }).catch((e) => console.error('denyut', e.message));
}
exports.denyutAmbil = onCall(async (req) => { butuhLogin(req); const s = await db.doc('settings/denyut').get(); const v = s.exists ? s.data() : {}; delete v.pada; return v; });
// dipanggil klien sesudah menulis langsung ke Firestore (mis. absen)
exports.kabarkan = onCall(async (req) => { butuhLogin(req); const t = String((req.data || {}).topik || ''); if (!['absen', 'cuti', 'lembur'].includes(t)) throw new HttpsError('invalid-argument', 'Topik tidak dikenal.'); await denyut(t); return { ok: true }; });

// ================================================================ IZIN (sakit, pulang lebih awal, datang terlambat, darurat, lainnya)
// Jenis izin diatur HRD (Pengaturan › Jenis izin) di settings/izinAturan; /tim membaca dokumen itu langsung sehingga perubahan langsung tampil.
// Pengajuan disimpan di koleksi "izin" lewat server; diputuskan atasan (atau otomatis), lalu divalidasi HRD.
// satuan 'hari' = tidak masuk seharian (jadwal hari itu jadi libur berketerangan Sakit/Izin); 'jam' = sebagian hari (pulang awal / datang terlambat).
const KAT_IZIN = ['sakit', 'pulang', 'datang', 'darurat', 'lainnya', 'wfa'];
const IZIN_BAWAAN = [
  { id: 'sakit', nama: 'Sakit', kategori: 'sakit', satuan: 'hari', maksHari: 0, maksPerBulan: 0, minPengajuanHari: 0, bolehMundurHari: 2, dokumen: 'Surat keterangan dokter (SKD)', buktiSetelahHari: 0, dibayar: true, persetujuan: 'atasan',
    syarat: 'Kabari atasan sebelum jam masuk. Wajib melampirkan surat keterangan dokter (SKD) sejak hari pertama.' },
  { id: 'pulang', nama: 'Pulang Lebih Awal', kategori: 'pulang', satuan: 'jam', maksHari: 0, maksPerBulan: 0, minPengajuanHari: 0, bolehMundurHari: 0, dokumen: '', buktiSetelahHari: 0, dibayar: true, persetujuan: 'atasan',
    syarat: 'Ajukan sebelum pulang, isi jam pulang dan alasannya. Pastikan pekerjaan sudah diserahkan ke rekan.' },
  { id: 'datang', nama: 'Datang Terlambat', kategori: 'datang', satuan: 'jam', maksHari: 0, maksPerBulan: 0, minPengajuanHari: 0, bolehMundurHari: 0, dokumen: '', buktiSetelahHari: 0, dibayar: true, persetujuan: 'atasan',
    syarat: 'Ajukan sebelum jam masuk dan isi perkiraan jam datang. Bila disetujui, keterlambatan sampai jam itu tidak dihitung telat.' },
  { id: 'izin', nama: 'Izin', kategori: 'lainnya', satuan: 'hari', maksHari: 1, maksPerBulan: 0, minPengajuanHari: 0, bolehMundurHari: 1, dokumen: '', buktiSetelahHari: 0, dibayar: false, persetujuan: 'atasan',
    syarat: 'Untuk keperluan mendesak (keluarga sakit, kecelakaan, bencana) atau keperluan pribadi (urus dokumen, acara keluarga). Maksimal 1 hari; bila lebih, ajukan cuti.' },
  // owner 1 Des 2026: WFA lewat pengajuan (tanpa foto bukti), wajib di-ACC atasan di /tim; baru tampil di HRD setelah disetujui
  { id: 'wfa', nama: 'Kerja dari Luar Lokasi (WFA)', kategori: 'wfa', satuan: 'hari', maksHari: 5, maksPerBulan: 0, minPengajuanHari: 0, bolehMundurHari: 0, dokumen: '', buktiSetelahHari: 0, dibayar: true, persetujuan: 'atasan',
    syarat: 'Untuk dinas luar, meeting, atau kerja dari tempat lain. Tanpa foto bukti. Setelah disetujui atasan, absen tetap memakai kamera wajah tapi bebas radius lokasi pada tanggal itu.' },
];
function rapikanJenisIzin(x, i) {
  const angka = (v, lo, hi, def) => { v = Math.round(Number(v)); return isFinite(v) && v >= lo && v <= hi ? v : def; };
  const nama = String(x.nama || '').trim().slice(0, 60); if (!nama) return null;
  const kategori = KAT_IZIN.includes(x.kategori) ? x.kategori : 'lainnya';
  return { id: String(x.id || nama.toLowerCase().replace(/[^a-z0-9]+/g, '-')).replace(/[^a-z0-9-]/gi, '').slice(0, 40) || ('i' + i), nama, kategori,
    satuan: x.satuan === 'jam' ? 'jam' : 'hari', maksHari: angka(x.maksHari, 0, 30, 0), maksPerBulan: angka(x.maksPerBulan, 0, 31, 0),
    minPengajuanHari: angka(x.minPengajuanHari, 0, 30, 0), bolehMundurHari: angka(x.bolehMundurHari, 0, 14, 0),
    dokumen: String(x.dokumen || '').trim().slice(0, 120), buktiSetelahHari: angka(x.buktiSetelahHari, 0, 30, 0), dibayar: x.dibayar !== false,
    persetujuan: x.persetujuan === 'otomatis' && kategori !== 'wfa' ? 'otomatis' : 'atasan', syarat: String(x.syarat || '').trim().slice(0, 500), aktif: x.aktif !== false };
}
async function aturanIzinList() {
  const s = await db.doc('settings/izinAturan').get();
  if (s.exists && Array.isArray(s.get('list')) && s.get('list').length) {
    const l = s.get('list').map(rapikanJenisIzin).filter(Boolean);
    if (!l.some((x) => x.kategori === 'wfa')) l.push(rapikanJenisIzin(Object.assign({ aktif: true }, IZIN_BAWAAN.find((x) => x.kategori === 'wfa')), l.length));   // WFA selalu tersedia (HRD bisa menonaktifkan)
    return l;
  }
  return IZIN_BAWAAN.map((x, i) => rapikanJenisIzin(Object.assign({ aktif: true }, x), i));
}
const LABEL_IZIN = (j) => (j && j.kategori === 'sakit' ? 'Sakit' : 'Izin');
function ringkasIzin(x, id) {
  return { id, uid: x.karyawanUid, nama: x.nama || '', outlet: x.outlet || '', divisi: x.divisi || '', subDivisi: x.subDivisi || '', jenisId: x.jenisId || '', jenisNama: x.jenisNama || '', kategori: x.kategori || '', satuan: x.satuan || 'hari',
    tanggalMulai: x.tanggalMulai || '', tanggalSelesai: x.tanggalSelesai || x.tanggalMulai || '', jam: x.jam || '', jamSelesai: x.jamSelesai || '', alasan: x.alasan || '', dokumenPaths: x.dokumenPaths || [], hari: x.hari || 0,
    status: x.status || 'pending', catatan: x.catatan || '', diputuskanOlehNama: x.diputuskanOlehNama || '', diputuskanOlehPeran: x.diputuskanOlehPeran || '', validatedByHRD: !!x.validatedByHRD, validatedByNama: x.validatedByNama || '',
    dibayar: x.dibayar !== false, otomatis: !!x.otomatis, dariAbsen: !!x.dariAbsen, lewatBatas: wfaLewatBatas(x), ts: x.createdAt ? x.createdAt.toMillis() : 0, putusTs: x.diputuskanPada ? x.diputuskanPada.toMillis() : 0, validTs: x.validatedAt ? x.validatedAt.toMillis() : 0 };
}
// periksa satu pengajuan izin terhadap aturan jenisnya
async function periksaIzin(uid, j, d, kecualiId) {
  const hasil = { blokir: [], peringatan: [], info: [] }, hariIni = tanggalJkt(new Date());
  const a = String(d.tanggalMulai || ''), b = j.satuan === 'jam' ? a : String(d.tanggalSelesai || a);
  if (!YMD.test(a) || !YMD.test(b) || b < a) { hasil.blokir.push('Tanggal tidak valid.'); return hasil; }
  const hari = hariAntara(a, b); hasil.hari = hari;
  if (j.satuan === 'jam' && !JAM.test(String(d.jam || ''))) hasil.blokir.push(j.kategori === 'pulang' ? 'Isi jam pulang.' : j.kategori === 'datang' ? 'Isi perkiraan jam datang.' : 'Isi jam izin.');
  if (j.satuan === 'jam' && d.jamSelesai && !JAM.test(String(d.jamSelesai))) hasil.blokir.push('Jam selesai tidak valid.');
  if (j.maksHari && hari > j.maksHari) hasil.blokir.push(j.nama + ' maksimal ' + j.maksHari + ' hari per pengajuan (diajukan ' + hari + ' hari).');
  const mundur = hariAntara(a, hariIni) - 1;
  if (mundur > j.bolehMundurHari) hasil.blokir.push(j.bolehMundurHari ? j.nama + ' paling lambat diajukan ' + j.bolehMundurHari + ' hari sesudah tanggalnya.' : j.nama + ' tidak bisa diajukan untuk tanggal yang sudah lewat.');
  if (j.minPengajuanHari) { const jarak = hariAntara(hariIni, a) - 1; if (jarak < j.minPengajuanHari) hasil.blokir.push(j.nama + ' diajukan paling lambat H-' + j.minPengajuanHari + '.'); }
  if (hari > 62) hasil.blokir.push('Maksimal 62 hari.');
  const semua = await db.collection('izin').where('karyawanUid', '==', uid).get();
  const aktif = semua.docs.filter((x) => x.id !== kecualiId && ['pending', 'approved'].includes(x.get('status')));
  if (j.maksPerBulan) { const bln = a.slice(0, 7), n = aktif.filter((x) => x.get('jenisId') === j.id && String(x.get('tanggalMulai') || '').slice(0, 7) === bln).length;
    hasil.kuota = { bulan: bln, total: j.maksPerBulan, terpakai: n, sisa: Math.max(0, j.maksPerBulan - n) };
    if (n >= j.maksPerBulan) hasil.blokir.push('Jatah ' + j.nama + ' bulan ini sudah habis (' + n + ' dari ' + j.maksPerBulan + '×).'); }
  const bentrok = aktif.find((x) => { const xa = String(x.get('tanggalMulai') || ''), xb = String(x.get('tanggalSelesai') || xa); return !(xb < a || xa > b) && (x.get('satuan') === 'hari' || j.satuan === 'hari' || x.get('kategori') === j.kategori); });
  if (bentrok) hasil.blokir.push('Sudah ada izin ' + (bentrok.get('jenisNama') || '') + ' di tanggal itu.');
  const butuhDok = j.dokumen && hari > j.buktiSetelahHari;
  if (butuhDok && !(Array.isArray(d.dokumenPaths) && d.dokumenPaths.length)) hasil.blokir.push('Lampirkan ' + j.dokumen + (j.buktiSetelahHari ? ' (izin lebih dari ' + j.buktiSetelahHari + ' hari)' : '') + '.');
  if (!j.dibayar) hasil.info.push('Tidak dibayar.');
  return hasil;
}
exports.izinAturan = onCall(async (req) => {
  const uid = butuhLogin(req), list = await aturanIzinList(), semua = !!(req.data && req.data.semua);
  const s = semua ? await db.doc('settings/izinAturan').get() : null;
  // pemakaian bulan ini untuk jenis yang dibatasi per bulan
  const bln = tanggalJkt(new Date()).slice(0, 7), dipakai = {};
  const my = await db.collection('izin').where('karyawanUid', '==', uid).get();
  my.forEach((x) => { if (['pending', 'approved'].includes(x.get('status')) && String(x.get('tanggalMulai') || '').slice(0, 7) === bln) dipakai[x.get('jenisId')] = (dipakai[x.get('jenisId')] || 0) + 1; });
  return { list: semua ? list : list.filter((x) => x.aktif), dipakai, bulan: bln, tersimpan: s ? s.exists : undefined, bawaan: semua ? IZIN_BAWAAN : undefined };
});
exports.simpanAturanIzin = onCall(async (req) => {
  await pastikanIzin(req, 'ubahKaryawan'); const d = req.data || {};
  const list = (Array.isArray(d.list) ? d.list : []).slice(0, 30).map(rapikanJenisIzin).filter(Boolean);
  if (!list.filter((x) => x.aktif).length) throw new HttpsError('invalid-argument', 'Minimal satu jenis izin aktif.');
  const ids = new Set(); list.forEach((x, i) => { while (ids.has(x.id)) x.id += '-' + i; ids.add(x.id); });
  await db.doc('settings/izinAturan').set({ list, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  await denyut('izinAturan');
  return { ok: true, list };
});
exports.cekIzin = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, list = await aturanIzinList(), j = list.find((x) => x.id === d.jenisId && x.aktif);
  if (!j) return { blokir: ['Jenis izin tidak tersedia.'], peringatan: [], info: [] };
  return periksaIzin(uid, j, Object.assign({}, d, { dokumenPaths: d.adaDokumen ? ['x'] : [] }), '');
});
exports.ajukanIzin = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, list = await aturanIzinList(), j = list.find((x) => x.id === d.jenisId && x.aktif);
  if (!j) throw new HttpsError('invalid-argument', 'Jenis izin tidak tersedia.');
  const dok = (Array.isArray(d.dokumenPaths) ? d.dokumenPaths : []).map(String).filter((p) => p.startsWith('attendance-photos/' + uid + '/')).slice(0, 3);
  const alasan = String(d.alasan || '').trim().slice(0, 500); if (alasan.length < 3) throw new HttpsError('invalid-argument', 'Tulis alasan izinnya.');
  const cek = await periksaIzin(uid, j, Object.assign({}, d, { dokumenPaths: dok }), '');
  if (cek.blokir.length) throw new HttpsError('failed-precondition', cek.blokir.join(' '));
  const [kw, hr] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get()]); const k = kw.data() || {}, h = hr.data() || {};
  const a = d.tanggalMulai, b = j.satuan === 'jam' ? a : (d.tanggalSelesai || a), otomatis = j.persetujuan === 'otomatis' || await adalahGM(uid), now = admin.firestore.FieldValue.serverTimestamp();
  const data = { karyawanUid: uid, nama: k.namaLengkap || '', outlet: k.outlet || '', divisi: h.divisi || k.divisi || '', subDivisi: h.subDivisi || k.subDivisi || '',
    jenisId: j.id, jenisNama: j.nama, kategori: j.kategori, satuan: j.satuan, dibayar: j.dibayar, tanggalMulai: a, tanggalSelesai: b, hari: cek.hari,
    jam: j.satuan === 'jam' ? String(d.jam) : '', jamSelesai: j.satuan === 'jam' && d.jamSelesai ? String(d.jamSelesai) : '', alasan, dokumenPaths: dok,
    status: otomatis ? 'approved' : 'pending', otomatis, createdAt: now, validatedByHRD: false };
  if (otomatis) Object.assign(data, { diputuskanOlehNama: 'Otomatis', diputuskanOlehPeran: j.persetujuan === 'otomatis' ? 'Sistem' : 'Sistem (GM)', diputuskanPada: now });
  const ref = await db.collection('izin').add(data);
  const ket = j.nama + ' ' + a + (b !== a ? ' s/d ' + b : '') + (data.jam ? ' jam ' + data.jam : '');
  if (otomatis) { if (j.satuan === 'hari' && j.kategori !== 'wfa') { try { await terapkanCutiKeJadwal(ref.id, { karyawanUid: uid, tanggalMulai: a, tanggalSelesai: b, jenisCuti: LABEL_IZIN(j) === 'Sakit' ? 'Sakit' : 'Izin' }, 'otomatis', 'izin'); } catch (e) { console.error('izin→jadwal', e); } } }
  else { try { await kirimKeAtasan(uid, 'Pengajuan izin baru', (k.namaLengkap || 'Karyawan') + ' mengajukan ' + ket + '. Buka tab Tim saya untuk memutuskan.'); } catch (e) { console.error('izin notif', e); } }
  await denyut('izin');
  return { ok: true, id: ref.id, status: data.status };
});
exports.izinSaya = onCall(async (req) => {
  const uid = butuhLogin(req), s = await db.collection('izin').where('karyawanUid', '==', uid).get();
  return { list: s.docs.map((x) => ringkasIzin(x.data(), x.id)).sort((a, b) => b.ts - a.ts).slice(0, 200) };
});
exports.batalkanIzin = onCall(async (req) => {
  const uid = butuhLogin(req), ref = db.doc('izin/' + String((req.data || {}).id || '')), s = await ref.get();
  if (!s.exists || s.get('karyawanUid') !== uid) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
  if (s.get('status') !== 'pending') throw new HttpsError('failed-precondition', 'Hanya pengajuan yang belum diputuskan yang bisa dibatalkan.');
  await ref.set({ status: 'dibatalkan', dibatalkanPada: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); await denyut('izin'); return { ok: true };
});
// feedback HRD 11 Des: batalkan pengajuan izin / lembur.
//  - karyawan sendiri: selama belum diputuskan (pending)
//  - atasan (anggota timnya) atau HRD (izin setujuiCuti): yang sudah disetujui → status 'dibatalkan', jadwal libur dari izin dipulihkan, karyawan diberi tahu
exports.batalkanPengajuan = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, kol = d.jenis === 'lembur' ? 'lembur' : d.jenis === 'izin' ? 'izin' : '';
  if (!kol) throw new HttpsError('invalid-argument', 'Jenis pengajuan tidak valid.');
  const ref = db.doc(kol + '/' + String(d.id || '')), s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
  const x = s.data(), now = admin.firestore.FieldValue.serverTimestamp(), del = admin.firestore.FieldValue.delete();
  const label = kol === 'lembur' ? 'Lembur ' + (x.tanggal || '') : (x.jenisNama || 'Izin') + ' ' + (x.tanggalMulai || '') + (x.tanggalSelesai && x.tanggalSelesai !== x.tanggalMulai ? ' s/d ' + x.tanggalSelesai : '') + (x.jam ? ' jam ' + x.jam : '');
  if (x.karyawanUid === uid && x.status === 'pending') {
    await ref.set({ status: 'dibatalkan', dibatalkanPada: now, dibatalkanOleh: uid, dibatalkanOlehNama: 'Karyawan' }, { merge: true });
    await denyut(kol); return { ok: true };
  }
  if (x.status !== 'approved') throw new HttpsError('failed-precondition', x.status === 'pending' ? 'Pengajuan ini belum diputuskan: setujui atau tolak saja.' : 'Pengajuan ini sudah ' + (x.status === 'ditolak' ? 'ditolak' : 'dibatalkan') + '.');
  const p = await peranPengguna(req); let boleh = !!(p.izin && p.izin.setujuiCuti), peran = 'HRD';
  if (!boleh) { const { anggota } = await timDari(uid); boleh = anggota.some((a) => a.uid === x.karyawanUid); peran = 'Atasan'; }
  if (!boleh) throw new HttpsError('permission-denied', 'Karyawan ini bukan anggota timmu.');
  const alasan = String(d.alasan || '').trim().slice(0, 300); if (alasan.length < 3) throw new HttpsError('invalid-argument', 'Tulis alasan pembatalannya.');
  const nama = await namaPengguna(uid);
  await ref.set({ status: 'dibatalkan', statusSebelum: 'approved', alasanBatal: alasan, dibatalkanPada: now, dibatalkanOleh: uid, dibatalkanOlehNama: nama, dibatalkanOlehPeran: peran }, { merge: true });
  // izin harian yang sudah mengubah jadwal → kembalikan jadwal hari-hari itu
  let pulih = 0;
  if (kol === 'izin' && x.satuan === 'hari' && x.kategori !== 'wfa') {
    const a = String(x.tanggalMulai || ''), b = String(x.tanggalSelesai || a), batch = db.batch();
    for (let t = new Date(a + 'T12:00:00Z'); YMD.test(a) && t <= new Date(b + 'T12:00:00Z') && pulih < 62; t.setUTCDate(t.getUTCDate() + 1)) {
      const jr = db.doc('jadwal/' + x.karyawanUid + '_' + t.toISOString().slice(0, 10)), js = await jr.get();
      if (!js.exists || !js.get('cuti') || js.get('cuti').id !== ref.id) continue;
      const v = js.get('versiSheet');
      if (v) batch.set(jr, Object.assign({}, v, { source: 'sheet', cuti: del, sheetHashSaatEdit: del, versiSheet: del, webOleh: del, webOlehNama: del, webPada: del, updatedAt: now }), { merge: true });
      else batch.delete(jr);
      pulih++;
    }
    if (pulih) await batch.commit();
  }
  if (kol === 'izin' && x.kategori === 'wfa') { try { const as = await db.collection('attendance').where('wfaIzin', '==', ref.id).get(); const bt = db.batch(); as.forEach((a) => bt.set(a.ref, { wfaStatus: 'ditolak' }, { merge: true })); if (!as.empty) await bt.commit(); } catch (e) { console.error('batal wfa', e); } }
  await db.collection('karyawanNotif').add({ karyawanUid: x.karyawanUid, isRead: false, createdAt: now, link: kol === 'lembur' ? 'pengajuan' : 'izin',
    title: (kol === 'lembur' ? 'Lembur' : (x.jenisNama || 'Izin')) + ' dibatalkan',
    body: label + ' yang sudah disetujui dibatalkan ' + nama + ' (' + peran + '). Alasan: ' + alasan + (pulih ? ' Jadwalmu di tanggal itu dikembalikan seperti semula.' : '') });
  await denyut(kol, ...(pulih ? ['jadwal'] : []));
  return { ok: true, pulih };
});
// keputusan izin (atasan lewat putuskanTim, HRD lewat putuskanIzinHRD)
async function putuskanIzin(id, setuju, catatan, olehUid, cekTim) {
  const ref = db.doc('izin/' + String(id || '')), s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
  const x = s.data(); if (x.status !== 'pending') throw new HttpsError('failed-precondition', 'Pengajuan ini sudah diputuskan.');
  if (cekTim && wfaLewatBatas(x)) throw new HttpsError('failed-precondition', 'WFA ' + (x.nama || '') + ' sudah lewat batas 1×24 jam, sekarang diputuskan HRD.');
  if (cekTim) { const { anggota } = await timDari(olehUid); if (!anggota.some((a) => a.uid === x.karyawanUid)) throw new HttpsError('permission-denied', 'Karyawan ini bukan anggota timmu.'); }
  const [pk, ph] = await Promise.all([db.doc('karyawan/' + olehUid).get(), db.doc('karyawanHR/' + olehUid).get()]);
  const lvl = (ph.exists && ph.get('strukturalLevel')) || (pk.exists && pk.get('strukturalLevel')) || '', namaP = (pk.exists && pk.get('namaLengkap')) || 'Atasan', now = admin.firestore.FieldValue.serverTimestamp();
  await ref.set({ status: setuju ? 'approved' : 'ditolak', catatan: String(catatan || '').slice(0, 300), diputuskanOleh: olehUid, diputuskanOlehNama: namaP,
    diputuskanOlehPeran: cekTim ? ({ spv: 'SPV', manajer: 'Manajer', gm: 'GM', kepalaOutlet: 'Captain / Koordinator' }[lvl] || 'Atasan') : 'HRD', diputuskanPada: now }, { merge: true });
  await db.collection('karyawanNotif').add({ karyawanUid: x.karyawanUid, isRead: false, createdAt: now, link: 'izin', title: (x.jenisNama || 'Izin') + (setuju ? ' disetujui' : ' ditolak'),
    body: (x.jenisNama || 'Izin') + ' ' + (x.tanggalMulai || '') + (x.tanggalSelesai && x.tanggalSelesai !== x.tanggalMulai ? ' s/d ' + x.tanggalSelesai : '') + (x.jam ? ' jam ' + x.jam : '') + (setuju ? ' disetujui ' : ' ditolak ') + namaP + '.' + (x.kategori === 'wfa' ? (setuju ? ' Absen WFA-mu terhitung hadir.' : ' Absen WFA di tanggal itu tidak dihitung hadir.') : '') + (catatan ? ' Catatan: ' + catatan : '') });
  if (x.kategori === 'wfa') { try { const as = await db.collection('attendance').where('wfaIzin', '==', ref.id).get(); const b = db.batch();
    as.forEach((a) => b.set(a.ref, { wfaStatus: setuju ? 'disetujui' : 'ditolak' }, { merge: true })); if (!as.empty) await b.commit(); } catch (e) { console.error('wfa->absen', e); } }
  if (setuju && x.satuan === 'hari' && x.kategori !== 'wfa') { try { await terapkanCutiKeJadwal(ref.id, { karyawanUid: x.karyawanUid, tanggalMulai: x.tanggalMulai, tanggalSelesai: x.tanggalSelesai, jenisCuti: x.kategori === 'sakit' ? 'Sakit' : 'Izin' }, namaP, 'izin'); } catch (e) { console.error('izin→jadwal', e); } }
  await denyut('izin', 'jadwal');
  return { ok: true };
}
exports.putuskanIzinHRD = onCall(async (req) => { const uid = await pastikanIzin(req, 'setujuiCuti'), d = req.data || {};
  // WFA: keputusan milik atasan selama 1x24 jam; HRD baru bisa memutuskan setelah batas itu lewat
  const s = await db.doc('izin/' + String(d.id || '')).get();
  if (s.exists && s.get('kategori') === 'wfa' && s.get('status') === 'pending' && !wfaLewatBatas(s.data())) throw new HttpsError('failed-precondition', 'WFA ini masih menunggu keputusan atasan (batas 1×24 jam). HRD bisa memutuskan setelah batas itu lewat.');
  return putuskanIzin(d.id, !!d.setuju, d.catatan, uid, false); });
exports.validasiIzinHRD = onCall(async (req) => {
  const uid = await pastikanIzin(req, 'setujuiCuti'), ids = ((req.data || {}).ids || []).map(String).slice(0, 200); if (!ids.length) throw new HttpsError('invalid-argument', 'Pilih pengajuan.');
  const nama = await namaPengguna(uid), b = db.batch(); let n = 0;
  for (const id of ids) { const s = await db.doc('izin/' + id).get(); if (!s.exists || s.get('status') !== 'approved' || s.get('validatedByHRD')) continue;
    b.set(s.ref, { validatedByHRD: true, validatedBy: uid, validatedByNama: nama, validatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); n++; }
  if (n) await b.commit(); await denyut('izin'); return { ok: true, n };
});
exports.izinHRD = onCall(async (req) => {
  await pastikanIzin(req, 'setujuiCuti'); const d = req.data || {};
  const bulan = /^\d{4}-\d{2}$/.test(d.bulan || '') ? d.bulan : tanggalJkt(new Date()).slice(0, 7);
  const [th, bl] = bulan.split('-').map(Number), pakaiRentang = YMD.test(d.dari || '') && YMD.test(d.sampai || '') && d.sampai >= d.dari;
  const dari = pakaiRentang ? d.dari : bulan + '-01', sampai = pakaiRentang ? d.sampai : new Date(Date.UTC(th, bl, 0)).toISOString().slice(0, 10);
  const [sBulan, sPending] = await Promise.all([db.collection('izin').where('tanggalMulai', '>=', dari).where('tanggalMulai', '<=', sampai).get(), db.collection('izin').where('status', '==', 'pending').get()]);
  const peta = {}; sBulan.forEach((x) => { peta[x.id] = ringkasIzin(x.data(), x.id); }); sPending.forEach((x) => { peta[x.id] = ringkasIzin(x.data(), x.id); });
  const items = Object.keys(peta).map((k) => peta[k]).sort((a, b) => b.ts - a.ts);   // owner 2 Des 2026: WFA menunggu tetap TERLIHAT di HRD; HRD baru bisa memutuskan setelah lewat 1x24 jam (lihat putuskanIzinHRD)
  return { bulan, dari, sampai, items, aturan: await aturanIzinList() };
});

// ================================================================ SALARY SUMMARY (ringkasan gaji bulanan semua karyawan, termasuk manajemen)
// File .xlsx dibaca di browser HRD (kolom rekening dibuang di sana); server menyimpan angka per orang, membuat slip ringkasan
// untuk manajemen yang tidak ada di file payroll, dan mencocokkan tiap orang dengan slip payroll web.
const SS_ANGKA = ['awal', 'pengajuan', 'akhir', 'kasbon', 'susulan', 'bpjs', 'bpjsPerusahaan', 'minus', 'potongan', 'investasi', 'transfer'];
function rapikanOrangSS(x) {
  const t = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  const o = { nama: t(x.nama, 80), sheet: t(x.sheet, 40), bagian: t(x.bagian, 60), divisi: t(x.divisi, 60), team: t(x.team, 60) };
  SS_ANGKA.forEach((k) => { const v = Math.round(Number(x[k])); o[k] = isFinite(v) ? Math.max(-1e10, Math.min(1e10, v)) : 0; });
  return o.nama && !/^(jumlah|total|nama)$/i.test(o.nama) ? o : null;
}
exports.imporSalarySummary = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (req) => {
  const uidHRD = await pastikanPayroll(req), d = req.data || {}, A = await aturanPayroll();
  const periode = /^\d{4}-\d{2}$/.test(d.periode || '') ? d.periode : null; if (!periode) throw new HttpsError('invalid-argument', 'Periode file tidak dikenali.');
  const orang = (Array.isArray(d.orang) ? d.orang : []).slice(0, 600).map(rapikanOrangSS).filter(Boolean);
  if (!orang.length) throw new HttpsError('invalid-argument', 'Tidak ada data karyawan yang terbaca di file.');
  const ringkas = {}; Object.keys(d.ringkas || {}).slice(0, 30).forEach((k) => { const v = Math.round(Number(d.ringkas[k])); if (isFinite(v)) ringkas[String(k).slice(0, 40)] = v; });
  const [snapK, snapP] = await Promise.all([db.collection('karyawan').get(), db.collection('payroll').where('periode', '==', periode).get()]);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, ''), byNama = {};
  snapK.forEach((x) => { const v = x.data(); if (v.isDummy || v.approvalStatus === 'rejected') return; const k = norm(v.namaLengkap); if (k) (byNama[k] = byNama[k] || []).push(x.id); });
  const slipWeb = {}, namaSlip = {};   // uid → slip payroll (bukan ringkasan) periode ini
  snapP.forEach((x) => { const v = x.data(); if (v.ringkasan) return; (slipWeb[v.karyawanUid] = slipWeb[v.karyawanUid] || []).push(v); if (v.namaArsip) namaSlip[norm(v.namaArsip)] = v.karyawanUid; });
  const cariUid = (nama) => { const k = norm(nama), l = byNama[k] || []; if (l.length === 1) return l[0]; if (namaSlip[k]) return namaSlip[k];
    const awal = Object.keys(byNama).filter((n) => n.length >= 8 && (n.startsWith(k) || k.startsWith(n))); return awal.length === 1 && byNama[awal[0]].length === 1 ? byNama[awal[0]][0] : null; };
  const R = rentangPayroll(periode, A.periode.tanggalMulai), now = admin.firestore.FieldValue.serverTimestamp(), batch = db.batch();
  // 1) slip ringkasan untuk manajemen yang tidak dibayar lewat file payroll
  const lamaMan = new Set(); snapP.forEach((x) => { if (x.get('ringkasan')) lamaMan.add(x.id); });
  const dibuat = new Set(); let nMan = 0;
  // gaji manajemen dijumlahkan dari semua tabel di tab Management (mis. MANAGEMENT (OUTLET) + MANAGEMENT (FACTORY));
  // jumlahnya sama dengan kolom "Total Gaji Pengajuan" di tabel SUMMARY TRANSFER
  const grupMan = {}, urutMan = [];
  orang.filter((x) => /^management$/i.test(x.sheet)).forEach((o) => { const uid = cariUid(o.nama), key = uid || ('arsip_' + norm(o.nama).slice(0, 40));
    if (!grupMan[key]) { grupMan[key] = { uid, key, rows: [] }; urutMan.push(key); } grupMan[key].rows.push(o); });
  const labelBagian = (b, i) => { const m = String(b || '').match(/\(([^)]+)\)/); const t = m ? m[1] : String(b || '').replace(/^management\s*/i, ''); return t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : 'Bagian ' + (i + 1); };
  for (const key of urutMan) {
    const g = grupMan[key], uid = g.uid, o = g.rows[0]; if (uid && slipWeb[uid]) continue;   // SPV dsb. sudah ada di file payroll
    const id = key + '_' + periode + '_manajemen', jml = (k) => g.rows.reduce((s, r) => s + (r[k] || 0), 0), transfer = jml('transfer');
    const rincian = g.rows.map((r, ix) => ({ id: 'gaji_ringkasan' + (ix ? '_' + ix : ''), nama: g.rows.length > 1 ? 'Gaji · ' + labelBagian(r.bagian, ix) : 'Gaji', jenis: 'pendapatan', nilai: r.akhir || r.pengajuan || r.awal,
      ket: 'Gaji akhir di Salary Summary' + (r.bagian ? ' · ' + r.bagian : '') })).filter((r) => r.nilai);
    if (!rincian.length && !transfer) continue;
    [['bpjsPerusahaan', 'BPJS (perusahaan)'], ['bpjs', 'BPJS Karyawan'], ['potongan', 'Potongan'], ['minus', 'Minus pabrik / outlet']].forEach(([k, nm]) => { const v = jml(k); if (v) rincian.push({ id: 'ss_' + k, nama: nm, jenis: 'potongan', nilai: v, ket: '' }); });
    let kotor = rincian.filter((r) => r.jenis === 'pendapatan').reduce((s, r) => s + r.nilai, 0), pot = rincian.filter((r) => r.jenis === 'potongan').reduce((s, r) => s + r.nilai, 0);
    if (transfer && Math.abs(kotor - pot - transfer) > 2) { const sel = kotor - pot - transfer; rincian.push({ id: 'ss_selisih', nama: sel > 0 ? 'Penyesuaian transfer' : 'Tambahan transfer', jenis: sel > 0 ? 'potongan' : 'pendapatan', nilai: Math.abs(sel), ket: 'disamakan dengan kolom Transfer' }); }
    kotor = rincian.filter((r) => r.jenis === 'pendapatan').reduce((s, r) => s + r.nilai, 0); pot = rincian.filter((r) => r.jenis === 'potongan').reduce((s, r) => s + r.nilai, 0);
    const h = { rincian, kotor, potongan: pot, bersih: kotor - pot };
    batch.set(db.doc('payroll/' + id), Object.assign({ karyawanUid: key, periode, grup: 'manajemen', grupNama: 'Manajemen', ringkasan: true, sumber: 'salarySummary', dari: R.dari, sampai: R.sampai, status: 'draft', versi: 2,
      rincian, totalKotor: kotor, totalPotongan: pot, kehadiran: {}, hariKerja: 0, hariHadir: 0, hariAlpha: 0, lemburMenit: 0, catatan: '', ubah: {}, tambahan: false, arsip: !uid, bagianSS: g.rows.map((r) => r.bagian || ''),
      info: { nama: o.nama, jabatan: o.team, divisi: o.divisi, level: /low/i.test(o.team) ? 'Supervisor' : 'Manager' }, namaArsip: uid ? '' : o.nama, createdAt: now, updatedAt: now }, kompatSlip(h)));
    dibuat.add(id); nMan = dibuat.size;
  }
  lamaMan.forEach((id) => { if (!dibuat.has(id)) { const v = snapP.docs.find((x) => x.id === id).data(); if (v.status !== 'final') batch.delete(db.doc('payroll/' + id)); } });
  // 2) pencocokan per orang: kolom Gaji Awal Salary Summary vs gaji bersih slip payroll web
  const perUid = {}, hanyaSummary = [], beda = []; let sama = 0, nCek = 0, totSS = 0, totWeb = 0;
  orang.forEach((o) => { if (/^management$/i.test(o.sheet)) { const uid = cariUid(o.nama); if (!uid || !slipWeb[uid]) return; }   // manajemen tanpa slip payroll = slip ringkasan di atas
    const uid = cariUid(o.nama); if (!uid || !slipWeb[uid]) { hanyaSummary.push({ nama: o.nama, sheet: o.sheet, bagian: o.bagian, awal: o.awal }); return; }
    const p = perUid[uid] = perUid[uid] || { nama: o.nama, sheet: [] }; p.sheet.push(o.bagian || o.sheet); SS_ANGKA.forEach((k) => { p[k] = (p[k] || 0) + (o[k] || 0); }); });
  // Salary Summary tidak seragam: kasir → Gaji Awal = gaji bersih; office/pabrik → Gaji Awal belum dipotong BPJS, Transfer sudah dipotong kasbon/minus.
  // Dianggap cocok bila gaji bersih web sama dengan salah satu kolom setara; kolom yang cocok dicatat.
  const kandidat = (p) => [['Gaji Awal', p.awal], ['Transfer', p.transfer], ['Gaji Awal − BPJS', p.awal - p.bpjs], ['Transfer + kasbon/minus/investasi', p.transfer + p.kasbon + p.minus + p.investasi], ['Gaji Akhir − BPJS − potongan', p.akhir - p.bpjs - p.potongan], ['Gaji Pengajuan', p.pengajuan]];
  const kolomCocok = {};
  Object.keys(perUid).forEach((uid) => { const p = perUid[uid], web = slipWeb[uid].reduce((s, v) => s + (Number(v.totalGaji) || 0), 0), K = kandidat(p); nCek++; totWeb += web;
    const pas = K.find((k) => Math.abs(k[1] - web) <= 2);
    if (pas) { sama++; totSS += web; kolomCocok[pas[0]] = (kolomCocok[pas[0]] || 0) + 1; return; }
    const dekat = K.slice().sort((a, b) => Math.abs(a[1] - web) - Math.abs(b[1] - web))[0]; totSS += dekat[1];
    beda.push({ nama: p.nama, sheet: p.sheet.join(' + '), summary: dekat[1], kolom: dekat[0], awal: p.awal, akhir: p.akhir, transfer: p.transfer, web, selisih: dekat[1] - web, grup: slipWeb[uid].map((v) => v.grup).join(' + ') }); });
  const kw = {}; snapK.forEach((x) => { kw[x.id] = x.data(); });
  const hanyaWeb = Object.keys(slipWeb).filter((uid) => !perUid[uid]).map((uid) => ({ nama: (kw[uid] || {}).namaLengkap || slipWeb[uid][0].namaArsip || (slipWeb[uid][0].info || {}).nama || uid, grup: slipWeb[uid].map((v) => v.grup).join(' + '), web: slipWeb[uid].reduce((s, v) => s + (Number(v.totalGaji) || 0), 0) }));
  beda.sort((a, b) => Math.abs(b.selisih) - Math.abs(a.selisih));
  const cocok = { nCek, sama, beda, hanyaSummary, hanyaWeb, manajemenDibuat: nMan, totalSummary: totSS, totalWeb: totWeb, kolomCocok };
  batch.set(db.doc('salarySummary/' + periode), { periode, berkas: String(d.berkas || '').slice(0, 120), ringkas, orang, cocok, diimpor: now, oleh: await namaPengguna(uidHRD) });
  await batch.commit(); await denyut('payroll');
  return { ok: true, periode, manajemen: nMan, cocok: { nCek, sama, beda: beda.length, hanyaSummary: hanyaSummary.length, hanyaWeb: hanyaWeb.length } };
});

// ---- persetujuan izin untuk atasan (/tim › Persetujuan izin): yang menunggu + riwayat tim 60 hari terakhir s.d. 4 bulan ke depan
exports.izinTim = onCall(async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, { lingkup, anggota } = await timDari(uid);
  if (lingkup.kosong) return { atasan: false };
  const ids = new Set(anggota.map((a) => a.uid)), info = {}; anggota.forEach((a) => { info[a.uid] = a; });
  const dari = YMD.test(d.dari || '') ? d.dari : tanggalJkt(new Date(Date.now() - 60 * 864e5)), sampai = YMD.test(d.sampai || '') ? d.sampai : tanggalJkt(new Date(Date.now() + 120 * 864e5));
  const [sR, sP] = await Promise.all([db.collection('izin').where('tanggalMulai', '>=', dari).where('tanggalMulai', '<=', sampai).get(), db.collection('izin').where('status', '==', 'pending').get()]);
  const peta = {}; [sR, sP].forEach((sn) => sn.forEach((x) => { if (ids.has(x.get('karyawanUid'))) peta[x.id] = ringkasIzin(x.data(), x.id); }));
  const items = Object.keys(peta).map((k) => { const x = peta[k], a = info[x.uid] || {}; return Object.assign(x, { posisi: a.posisi || '', outlet: x.outlet || a.outlet || '', subDivisi: x.subDivisi || a.subDivisi || '', divisi: x.divisi || a.divisi || '' }); }).sort((a, b) => b.ts - a.ts);
  const b30 = tanggalJkt(new Date(Date.now() - 30 * 864e5)), sl = await db.collection('lembur').where('tanggal', '>=', b30).get();   // dulu: semua lembur disetujui sepanjang masa
  const lembur = sl.docs.filter((x) => ids.has(x.get('karyawanUid')) && x.get('status') === 'approved').map((x) => { const v = x.data(); return { id: x.id, uid: v.karyawanUid, nama: (info[v.karyawanUid] || {}).nama || '', tanggal: v.tanggal || '',
    rencanaMulai: v.rencanaMulai || '', rencanaSelesai: v.rencanaSelesai || '', durasi: v.durasiLemburMenit || 0, alasan: v.alasan || '' }; }).sort((a, b) => b.tanggal.localeCompare(a.tanggal));
  return { atasan: true, items, lembur, dari, sampai, hariIni: tanggalJkt(new Date()), jumlahAnggota: anggota.length };
});
exports.putuskanIzinBanyak = onCall({ timeoutSeconds: 120 }, async (req) => {
  const uid = butuhLogin(req), d = req.data || {}, ids = (Array.isArray(d.ids) ? d.ids : []).map(String).slice(0, 50); if (!ids.length) throw new HttpsError('invalid-argument', 'Pilih pengajuan.');
  let n = 0; const gagal = [];
  for (const id of ids) { try { await putuskanIzin(id, !!d.setuju, d.catatan, uid, true); n++; } catch (e) { gagal.push(e.message || String(e)); } }
  return { ok: true, n, gagal };
});

// finalisasi payroll lewat server (sebelumnya ditulis langsung dari browser): slip draft dikunci + notifikasi ke karyawan
exports.finalisasiPayroll = onCall({ timeoutSeconds: 120 }, async (req) => {
  const uid = await pastikanPayroll(req), periode = String((req.data || {}).periode || '');
  if (!/^\d{4}-\d{2}$/.test(periode)) throw new HttpsError('invalid-argument', 'Periode tidak valid.');
  const snap = await db.collection('payroll').where('periode', '==', periode).where('status', '==', 'draft').get();
  const now = admin.firestore.FieldValue.serverTimestamp(); let batch = db.batch(), nb = 0, n = 0; const sudah = new Set();
  for (const d of snap.docs) {
    batch.set(d.ref, { status: 'final', finalizedAt: now, finalizedBy: uid }, { merge: true }); n++; if (++nb >= 400) { await batch.commit(); batch = db.batch(); nb = 0; }
    const k = d.get('karyawanUid'); if (k && !String(k).startsWith('arsip_') && !sudah.has(k)) { sudah.add(k);
      batch.set(db.collection('karyawanNotif').doc(), { karyawanUid: k, isRead: false, createdAt: now, title: 'Slip Gaji Tersedia', body: 'Slip gaji periode ' + periode + ' kamu sudah tersedia, cek di tab Slip gaji.', link: 'gaji' });
      if (++nb >= 400) { await batch.commit(); batch = db.batch(); nb = 0; } }
  }
  if (nb) await batch.commit(); await denyut('payroll');
  return { ok: true, n };
});

// ================================================================ menu Data: database wajah & absen + lama penyimpanan (owner 1 Des 2026)
// Data absen (jam, lokasi, skor wajah) disimpan permanen. Foto selfie absen dan foto/sidik wajah karyawan nonaktif dihapus otomatis
// sesuai pengaturan (bulan). 0 = langsung dihapus (hanya Master, GM, Manajer HRD). -1 = simpan selamanya.
const RETENSI_BAWAAN = { fotoAbsenBulan: 6, wajahNonaktifBulan: 3 };
const RETENSI_PILIHAN = [-1, 0, 1, 3, 6, 12, 24];
async function aturanRetensi() {
  const s = await db.doc('settings/retensiData').get(), v = s.exists ? s.data() : {};
  const ambil = (k) => (RETENSI_PILIHAN.includes(Number(v[k])) && v[k] !== null && v[k] !== '' ? Number(v[k]) : RETENSI_BAWAAN[k]);
  return { fotoAbsenBulan: ambil('fotoAbsenBulan'), wajahNonaktifBulan: ambil('wajahNonaktifBulan'), terakhir: v.terakhir || null };
}
const bulanLalu = (n) => { const d = new Date(); d.setMonth(d.getMonth() - n); return d; };
async function hapusBerkas(p) { if (!p) return false; try { await bucket().file(p).delete(); return true; } catch (e) { return false; } }
async function jalankanRetensi(oleh) {
  const a = await aturanRetensi(), now = admin.firestore.Timestamp.now(), hasil = { fotoAbsen: 0, wajah: 0, mulaiHitung: 0 };
  // 1. foto selfie absen yang lebih lama dari batas
  if (a.fotoAbsenBulan >= 0) {
    const batas = a.fotoAbsenBulan === 0 ? new Date(Date.now() + 60000) : bulanLalu(a.fotoAbsenBulan);
    let kursor = null;
    for (let putaran = 0; putaran < 80; putaran++) {
      let q = db.collection('attendance').where('createdAt', '<', batas).orderBy('createdAt').limit(500); if (kursor) q = q.startAfter(kursor);
      const snap = await q.get(); if (snap.empty) break; kursor = snap.docs[snap.docs.length - 1];
      const ada = snap.docs.filter((d) => d.get('photoPath'));
      if (ada.length) { await Promise.all(ada.map((d) => hapusBerkas(d.get('photoPath'))));
        const b = db.batch(); ada.forEach((d) => b.set(d.ref, { photoPath: '', fotoDihapus: true, fotoDihapusPada: now }, { merge: true })); await b.commit(); hasil.fotoAbsen += ada.length; }
      if (snap.size < 500) break;
    }
  }
  // 2. foto & sidik wajah karyawan nonaktif (dihitung sejak tanggal keluar, atau sejak pertama kali terlihat nonaktif)
  if (a.wajahNonaktifBulan >= 0) {
    const wj = await db.collection('karyawanWajah').get(), batas = a.wajahNonaktifBulan === 0 ? Date.now() + 60000 : bulanLalu(a.wajahNonaktifBulan).getTime();
    for (const w of wj.docs) {
      if (w.get('status') === 'dihapus') continue;
      const [kw, hr] = await Promise.all([db.doc('karyawan/' + w.id).get(), db.doc('karyawanHR/' + w.id).get()]);
      const nonaktif = !kw.exists || kw.get('active') === false; if (!nonaktif) { if (w.get('nonaktifSejak')) await w.ref.update({ nonaktifSejak: admin.firestore.FieldValue.delete() }); continue; }
      const tk = hr.exists && /^\d{4}-\d{2}-\d{2}$/.test(hr.get('tanggalKeluar') || '') ? new Date(hr.get('tanggalKeluar') + 'T00:00:00+07:00').getTime() : 0;
      let sejak = tk || (w.get('nonaktifSejak') ? w.get('nonaktifSejak').toMillis() : 0);
      if (!sejak) { await w.ref.update({ nonaktifSejak: now }); sejak = Date.now(); hasil.mulaiHitung++; }
      if (sejak >= batas) continue;
      await Promise.all((w.get('fotoPaths') || []).map(hapusBerkas));
      await w.ref.update({ status: 'dihapus', statusSebelum: w.get('status') || '', fotoPaths: [], sidik: admin.firestore.FieldValue.delete(), contoh: admin.firestore.FieldValue.delete(), dihapusPada: now, dihapusKarena: 'retensi' });
      hasil.wajah++;
    }
  }
  await db.doc('settings/retensiData').set({ terakhir: Object.assign({ pada: now, oleh: oleh || 'otomatis' }, hasil) }, { merge: true });
  return hasil;
}
exports.wfaBatasAtasan = onSchedule({ schedule: '5 * * * *', timeZone: 'Asia/Jakarta', timeoutSeconds: 120 }, async () => {
  const s = await db.collection('izin').where('status', '==', 'pending').get(); let n = 0;
  for (const x of s.docs) { const v = x.data(); if (!wfaLewatBatas(v) || v.eskalasiHRD) continue;
    await x.ref.set({ eskalasiHRD: true, eskalasiPada: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); n++;
    try { await kirimKeAtasan(v.karyawanUid, 'WFA diteruskan ke HRD', 'Pengajuan WFA ' + (v.nama || '') + ' tanggal ' + (v.tanggalMulai || '') + ' belum diputuskan dalam 1×24 jam, jadi sekarang diputuskan HRD.'); } catch (e) { /* lewati */ } }
  if (n) await denyut('izin');
});
exports.retensiHarian = onSchedule({ schedule: '15 2 * * *', timeZone: 'Asia/Jakarta', timeoutSeconds: 540 }, async () => { await jalankanRetensi('otomatis'); });
const BOLEH_LANGSUNG_HAPUS = ['master', 'gm', 'manajerHrd'];
exports.retensiAmbil = onCall(async (req) => {
  const p = await peranPengguna(req); if (!p.izin.lihatAbsensi && !p.izin.verifikasiWajah && !p.izin.hapusAbsensi) throw new HttpsError('permission-denied', 'Peranmu tidak bisa membuka menu Data.');
  const a = await aturanRetensi(), t = a.terakhir;
  return { fotoAbsenBulan: a.fotoAbsenBulan, wajahNonaktifBulan: a.wajahNonaktifBulan, bolehUbah: !!p.izin.hapusAbsensi, bolehLangsung: BOLEH_LANGSUNG_HAPUS.includes(p.peran),
    terakhir: t ? { pada: t.pada ? t.pada.toMillis() : 0, oleh: t.oleh || '', fotoAbsen: t.fotoAbsen || 0, wajah: t.wajah || 0 } : null };
});
exports.simpanRetensi = onCall(async (req) => {
  const p = await peranPengguna(req); if (!p.izin.hapusAbsensi) throw new HttpsError('permission-denied', 'Peranmu (' + p.nama + ') tidak bisa mengubah lama penyimpanan data.');
  const d = req.data || {}, lama = await aturanRetensi(), baru = {};
  for (const k of ['fotoAbsenBulan', 'wajahNonaktifBulan']) {
    const v = Number(d[k]); if (!RETENSI_PILIHAN.includes(v)) throw new HttpsError('invalid-argument', 'Pilihan lama penyimpanan tidak valid.');
    if (v === 0 && lama[k] !== 0 && !BOLEH_LANGSUNG_HAPUS.includes(p.peran)) throw new HttpsError('permission-denied', '"Langsung dihapus" hanya bisa dipilih Master atau Manajer HRD.');
    baru[k] = v;
  }
  await db.doc('settings/retensiData').set(Object.assign(baru, { diubahOleh: p.uid, diubahNama: await namaPengguna(p.uid), updatedAt: admin.firestore.FieldValue.serverTimestamp() }), { merge: true });
  const hasil = await jalankanRetensi(p.nama);   // langsung bersihkan sesuai aturan baru
  return { ok: true, hasil };
});
exports.retensiJalankan = onCall(async (req) => {
  const p = await peranPengguna(req); if (!p.izin.hapusAbsensi) throw new HttpsError('permission-denied', 'Peranmu tidak bisa menjalankan pembersihan data.');
  return { ok: true, hasil: await jalankanRetensi(p.nama) };
});
// ringkasan isi database
exports.dataRingkasan = onCall(async (req) => {
  const p = await peranPengguna(req); if (!p.izin.lihatAbsensi && !p.izin.verifikasiWajah) throw new HttpsError('permission-denied', 'Peranmu tidak bisa membuka menu Data.');
  const hitung = async (q) => { try { return (await q.count().get()).data().count; } catch (e) { return null; } };
  const STAT = ['disetujui', 'menunggu', 'ditolak', 'dihapus'];   // hitungan agregat: beberapa baca saja, bukan semua dokumen
  const [absen, ...nw] = await Promise.all([hitung(db.collection('attendance'))].concat(STAT.map((x) => hitung(db.collection('karyawanWajah').where('status', '==', x)))));
  const st = {}; STAT.forEach((x, i) => { if (nw[i]) st[x] = nw[i]; });
  const tertua = await db.collection('attendance').orderBy('createdAt').limit(1).get();
  return { absen, wajah: st, absenSejak: tertua.empty || !tertua.docs[0].get('createdAt') ? 0 : tertua.docs[0].get('createdAt').toMillis() };
});
// database verifikasi wajah: semua karyawan yang pernah mendaftar wajah
exports.dataWajah = onCall(async (req) => {
  // hemat baca (owner 1 Des 2026): hanya dokumen wajah milik karyawan di folder divisi yang dibuka
  const p = await peranPengguna(req); if (!p.izin.verifikasiWajah && !p.izin.lihatKaryawan) throw new HttpsError('permission-denied', 'Peranmu tidak bisa melihat data wajah.');
  const uids = [...new Set(((req.data || {}).uids || []).map(String).filter((x) => /^[\w-]{3,80}$/.test(x)))].slice(0, 400);
  if (!uids.length) return { bolehFoto: !!p.izin.verifikasiWajah, items: [] };
  const docs = await db.getAll(...uids.map((u) => db.doc('karyawanWajah/' + u)));
  const ms = (t) => (t && t.toMillis ? t.toMillis() : 0), pemutus = {};
  docs.forEach((d) => { if (d.exists && d.get('diputuskanOleh')) pemutus[d.get('diputuskanOleh')] = ''; });
  const pu = Object.keys(pemutus); if (pu.length) (await db.getAll(...pu.map((u) => db.doc('karyawan/' + u)))).forEach((d) => { pemutus[d.id] = d.exists ? (d.get('namaLengkap') || '') : ''; });
  return { bolehFoto: !!p.izin.verifikasiWajah, items: docs.filter((d) => d.exists).map((d) => { const v = d.data();
    return { uid: d.id, status: v.status || 'menunggu', konsistensi: v.konsistensi || 0, dibuat: ms(v.dibuatPada), diputuskan: ms(v.diputuskanPada), oleh: pemutus[v.diputuskanOleh] || (v.diputuskanOleh ? 'HRD' : ''),
      catatan: v.catatanHRD || '', fotoPaths: p.izin.verifikasiWajah ? (v.fotoPaths || []) : [], dihapus: ms(v.dihapusPada) }; }) };
});
// database absen: SATU hari (owner 1 Des 2026: per divisi per hari, hemat baca). Nama karyawan diambil dari data yang sudah ada di halaman HRD.
exports.dataAbsen = onCall(async (req) => {
  const p = await peranPengguna(req); if (!p.izin.lihatAbsensi) throw new HttpsError('permission-denied', 'Peranmu tidak bisa melihat data absen.');
  const d = req.data || {}; if (!/^\d{4}-\d{2}-\d{2}$/.test(d.tanggal || '')) throw new HttpsError('invalid-argument', 'Pilih tanggal.');
  const mulai = new Date(d.tanggal + 'T00:00:00+07:00'), akhir = new Date(d.tanggal + 'T23:59:59.999+07:00');
  const snap = await db.collection('attendance').where('createdAt', '>=', mulai).where('createdAt', '<=', akhir).get();
  return { tanggal: d.tanggal, items: snap.docs.map((x) => { const v = x.data(), w = v.wajah || {};
    return { id: x.id, uid: v.karyawanUid, type: v.type, mode: v.mode || '', wfaStatus: v.mode === 'wfa' ? (v.wfaStatus || 'disetujui') : '', outlet: v.outlet || '', jarak: v.jarak == null ? null : v.jarak,
      lokasiRingkas: v.lokasiRingkas ? (v.lokasiRingkas.teks || '') + (v.lokasiRingkas.dekat ? ' · ±' + teksJarak(v.lokasiRingkas.jarakM) + ' dari ' + v.lokasiRingkas.dekat : '') : '',
      wajah: w.status || (v.faceCheckFailed ? 'gagal' : ''), skor: typeof w.skor === 'number' ? Math.round(w.skor * 100) / 100 : null, photoPath: v.photoPath || '', fotoDihapus: !!v.fotoDihapus,
      ts: v.createdAt ? v.createdAt.toMillis() : 0 }; }).sort((a, b) => a.ts - b.ts) };
});

// Spin Wheel pakai poin + pengumuman pemenang (owner 13 Des 2026) — kode di spin.js
const _spin = require('./spin');
exports.spinPoin = _spin.spinPoin;
exports.umumkanSpin = _spin.umumkanSpin;
exports.cekAturanVoucher = _spin.cekAturanVoucher;
exports.isiFeedSpin = _spin.isiFeedSpin;
// Hadiah peti game Cari Oma (owner 13 Des 2026) — kode di peti.js
const _peti = require('./peti');
exports.petiGame = _peti.petiGame;
exports.petiGameAdmin = _peti.petiGameAdmin;
// Masukan game Cari Oma (beta) — owner 14 Des
const _masukan = require('./masukan');
exports.masukanGame = _masukan.masukanGame;
exports.masukanGameAdmin = _masukan.masukanGameAdmin;
// Poin member & tukar hadiah di server (audit keamanan 19 Des 2026) — kode di poin.js
exports.poinMember = require('./poin').poinMember;
exports.pulihkanProfil = require('./poin').pulihkanProfil;
const _jejak = require('./jejak');
exports.jejakGame = _jejak.jejakGame;
exports.jejakGameAdmin = _jejak.jejakGameAdmin;
// Halaman /marketing: akun & hak akses, draf + kirim balasan ulasan Google (owner 15 Des 2026) — kode di marketing.js
const _mk = require('./marketing');
exports.mkAkses = _mk.mkAkses;
exports.mkBalasan = _mk.mkBalasan;
exports.mkKirimBalasan = _mk.buatKirimBalasan();   // rahasia GBP_* dipasang owner 15 Des 2026
exports.mkAnalisaIklan = _mk.buatAnalisaIklan();   // analisa iklan Claude (owner 16 Des 2026), rahasia ANTHROPIC_API_KEY
exports.mkVideo = _mk.mkVideo;   // perantara video reel IG untuk bingkai analisa AI (owner 16 Des 2026)
exports.mkPasang = _mk.buatPasangIklan();   // pasang iklan yang disetujui ke Meta (owner 16 Des 2026), rahasia META_ADS_TOKEN
exports.mkAnalisaBerjalan = _mk.buatAnalisaBerjalan();   // analisa AI iklan berjalan, data Meta real-time (owner 16 Des 2026), rahasia ANTHROPIC_API_KEY + META_ADS_TOKEN
exports.mkLiveTarik = _mk.buatLiveTarik();   // tarik data Iklan aktif tiap jam 07.05–21.05 WIB (owner 17 Des 2026; menggantikan jadwal GitHub yang sering terlewat)
exports.mkIklan = _mk.mkIklan;   // persetujuan iklan + riwayat biaya AI (owner 16 Des 2026)
exports.ruangKerja = require('./ruang').ruangKerja;   // Ruang Kerja divisi: program, papan tugas, diskusi (owner 29 Des 2026)
// Tanya AI di Buat forecast (owner 16 Des 2026) — kode di forecast-ai.js, rahasia ANTHROPIC_API_KEY
exports.fcTanyaAI = require('./forecast-ai').buatTanyaAI();
