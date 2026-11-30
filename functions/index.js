// Fungsi server HRIS Oma Opa (Firebase Cloud Functions gen 2, region Jakarta).
// Semua pengecekan penting (wajah cocok, jarak ke lokasi absen) dilakukan DI SINI, bukan di HP karyawan.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');
const admin = require('firebase-admin');
const W = require('./wajah');

admin.initializeApp();
const db = admin.firestore();
const bucket = () => admin.storage().bucket();
setGlobalOptions({ region: 'asia-southeast2', memory: '1GiB', timeoutSeconds: 60, maxInstances: 10 });

const RADIUS_ABSEN = 75;              // meter, sama dengan aturan lama di halaman Tim
const RADIUS_DEKAT_BEBAS = 150;       // absen bebas lokasi: outlet terdekat dicatat bila ≤ 150 m
const MASTER_PHONE = '6287820498399';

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
async function pastikanHRD(req) {
  const uid = butuhLogin(req);
  const s = await db.doc('staff/' + uid).get(), x = s.exists ? s.data() : {};
  const email = (req.auth.token && req.auth.token.email) || '';
  if (x.hrd === true || x.master === true || email.split('@')[0] === MASTER_PHONE) return uid;
  throw new HttpsError('permission-denied', 'Khusus HRD/Master.');
}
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
    const r = await W.sidikWajah(buf);
    if (!r.jumlahWajah) throw new HttpsError('failed-precondition', 'Foto ke-' + (i + 1) + ': wajah tidak terlihat. Cari tempat yang terang dan hadapkan wajah ke kamera.');
    if (r.jumlahWajah > 1) throw new HttpsError('failed-precondition', 'Foto ke-' + (i + 1) + ': ada lebih dari satu wajah. Pastikan hanya kamu yang terlihat.');
    sidik.push(r.sidik);
    paths.push(await simpanFoto('wajah/' + uid + '/daftar_' + t + '_' + i + '.jpg', buf));
  }
  // ketiga foto harus orang yang sama
  let maks = 0; for (let i = 0; i < sidik.length; i++) for (let j = i + 1; j < sidik.length; j++) maks = Math.max(maks, W.jarak(sidik[i], sidik[j]));
  if (maks >= W.AMBANG) throw new HttpsError('failed-precondition', 'Foto-foto tidak konsisten (seperti orang berbeda). Ulangi di tempat yang sama terangnya.');
  const lama = await db.doc('karyawanWajah/' + uid).get();
  await db.doc('karyawanWajah/' + uid).set({
    karyawanUid: uid, namaLengkap: kw.data().namaLengkap || '', outlet: kw.data().outlet || '',
    sidik: W.rataRata(sidik), contoh: sidik.map((s) => ({ v: s })), fotoPaths: paths,
    status: 'menunggu', konsistensi: Math.round((1 - maks) * 100), setujuPada: admin.firestore.FieldValue.serverTimestamp(),
    dibuatPada: admin.firestore.FieldValue.serverTimestamp(), riwayatStatus: lama.exists ? (lama.data().status || '') : '',
  });
  return { status: 'menunggu' };
});

// ---------------------------------------------------------------- 2. status wajah milik sendiri
exports.statusWajahSaya = onCall(async (req) => {
  const uid = butuhLogin(req);
  const s = await db.doc('karyawanWajah/' + uid).get();
  if (!s.exists) return { status: 'belum' };
  const x = s.data(); return { status: x.status || 'menunggu', catatan: x.catatanHRD || '' };
});

// ---------------------------------------------------------------- 3. HRD: daftar wajah menunggu & keputusan
exports.daftarWajahHRD = onCall(async (req) => {
  await pastikanHRD(req);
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
  const hrd = await pastikanHRD(req);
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
exports.hapusWajah = onCall(async (req) => {
  await pastikanHRD(req);
  const uid = req.data && req.data.uid; if (!uid) throw new HttpsError('invalid-argument', 'Karyawan kosong.');
  await db.doc('karyawanWajah/' + uid).delete();
  return { ok: true };
});

// ---------------------------------------------------------------- 4. absen dengan pencocokan wajah + cek lokasi di server
exports.absenWajah = onCall(async (req) => {
  const uid = butuhLogin(req);
  const d = req.data || {}, type = d.type;
  if (type !== 'masuk' && type !== 'keluar') throw new HttpsError('invalid-argument', 'Tipe absen tidak valid.');
  const [kwS, hrS, wjS] = await Promise.all([db.doc('karyawan/' + uid).get(), db.doc('karyawanHR/' + uid).get(), db.doc('karyawanWajah/' + uid).get()]);
  if (!kwS.exists) throw new HttpsError('permission-denied', 'Akun karyawan tidak ditemukan.');
  const kw = kwS.data(), hr = hrS.exists ? hrS.data() : {};
  if (kw.approvalStatus !== 'approved' || kw.active === false) throw new HttpsError('permission-denied', 'Akun karyawan belum aktif.');

  // a. wajah
  const buf = fotoDariBase64(d.foto);
  const r = await W.sidikWajah(buf);
  if (!r.jumlahWajah) throw new HttpsError('failed-precondition', 'Wajah tidak terlihat. Hadapkan wajah ke kamera di tempat yang cukup terang.');
  let wajah = { status: 'belum_terdaftar', skor: null, jarak: null };
  const wj = wjS.exists ? wjS.data() : null;
  if (wj && wj.status === 'disetujui' && Array.isArray(wj.sidik)) {
    const pembanding = [wj.sidik].concat((wj.contoh || []).map((c) => c.v).filter(Array.isArray));
    const j = Math.min.apply(null, pembanding.map((s) => W.jarak(r.sidik, s)));
    wajah = { status: j < W.AMBANG ? 'cocok' : 'tidak_cocok', skor: W.skor(j), jarak: Math.round(j * 1000) / 1000 };
    if (wajah.status === 'tidak_cocok' && !d.kirimUntukDicek) {
      return { ok: false, alasan: 'wajah_tidak_cocok', skor: wajah.skor };
    }
  }

  // b. lokasi
  const lat = typeof d.lat === 'number' ? d.lat : null, lng = typeof d.lng === 'number' ? d.lng : null;
  const bebas = bebasLokasi(kw, hr);
  const outs = (await db.collection('outlets').get()).docs.map((x) => x.data()).filter((o) => o.active !== false && typeof o.lat === 'number' && typeof o.lng === 'number');
  let outlet = kw.outlet || '', jarakM = null;
  if (!bebas) {
    const o = outs.find((x) => norm(x.name) === norm(kw.outlet));
    if (!o) throw new HttpsError('failed-precondition', 'Titik lokasi ' + (kw.outlet || '(belum diatur)') + ' belum diatur. Minta HRD melengkapinya.');
    if (lat == null) throw new HttpsError('failed-precondition', 'Lokasi GPS belum terbaca. Nyalakan GPS dan izinkan akses lokasi.');
    jarakM = haversine(lat, lng, o.lat, o.lng);
    if (jarakM > RADIUS_ABSEN) return { ok: false, alasan: 'di_luar_radius', jarak: Math.round(jarakM), outlet: kw.outlet, maks: RADIUS_ABSEN };
  } else if (lat != null) {
    let best = null; outs.filter((x) => x.hrisAbsen !== false).forEach((x) => { const j = haversine(lat, lng, x.lat, x.lng); if (j != null && (!best || j < best.j)) best = { n: String(x.name).replace(/^Oma Opa Cakery\s*/i, ''), j }; });
    if (best) { jarakM = best.j; if (best.j <= RADIUS_DEKAT_BEBAS) outlet = best.n; }
    if (!outlet) outlet = 'Luar outlet';
  } else if (!outlet) outlet = 'Luar outlet';

  // c. simpan foto & catatan absen
  const now = new Date(), tgl = tanggalJkt(now);
  const photoPath = await simpanFoto('absensi/' + uid + '/' + tgl + '_' + type + '_' + now.getTime() + '.jpg', buf);
  await db.collection('attendance').add({
    karyawanUid: uid, outlet, type, mode: bebas ? 'bebas' : 'normal',
    lokasi: { lat, lng, akurasi: typeof d.akurasi === 'number' ? d.akurasi : null },
    jarak: jarakM == null ? null : Math.round(jarakM), photoPath, faceCheckFailed: false,
    wajah, kedip: d.kedip === true, diverifikasiServer: true,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  // d. lembur otomatis saat absen keluar melewati jadwal (logika sama dengan halaman lama)
  if (type === 'keluar') {
    try {
      const j = await db.doc('jadwal/' + uid + '_' + tgl).get();
      if (j.exists && j.data().jamSelesai && !j.data().libur) {
        const keluar = jamJkt(now), selesai = j.data().jamSelesai;
        const [h1, m1] = selesai.split(':').map(Number), [h2, m2] = keluar.split(':').map(Number);
        const durasi = (h2 * 60 + m2) - (h1 * 60 + m1);
        if (durasi > 0) await db.collection('lembur').add({ karyawanUid: uid, tanggal: tgl, jamKeluarAktual: keluar, jamSelesaiJadwal: selesai, durasiLemburMenit: durasi,
          divisi: hr.divisi || '', subDivisi: hr.subDivisi || '', outlet, status: 'pending', createdAt: admin.firestore.FieldValue.serverTimestamp() });
      }
    } catch (e) { /* lembur gagal dicatat tidak boleh menggagalkan absen */ }
  }
  return { ok: true, jam: jamJkt(now), outlet, jarak: jarakM == null ? null : Math.round(jarakM), bebas, wajah };
});
