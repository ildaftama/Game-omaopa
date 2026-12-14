/* ================= MASUKAN GAME CARI OMA (BETA) — owner 14 Des =================
   - Member mengirim masukan lewat formulir di game (wajib login member). Tersimpan di gameMasukan.
   - Hadiah TIDAK otomatis: Master/Admin Utama membaca lalu memilih hadiah (potongan harga / barang lucu / produk gratis).
     Hadiah dikirim ke Voucher Saya (aturan sama dengan voucher spin: 1/hari, tidak bisa digabung), berlaku 14 hari.
   - Satu hadiah per akun selama beta (admin boleh beri tambahan untuk bug istimewa), kuota total diatur di admin.
   - Produk/barang memakai stok mingguan yang sama dengan hadiah peti (petiStok/<minggu>). */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const { HADIAH, mingguWib, normCfg, kodeVoucher, peran, HARI_VOUCHER } = require('./peti')._uji;
const db = () => admin.firestore();
const num = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };

const KAT = { bug: 'Ada yang error/bug', sulit: 'Terlalu sulit / bingung', saran: 'Saran / ide', lain: 'Lainnya' };
// hadiah yang boleh dipilih admin untuk masukan, per tingkat
const PILIHAN = {
  potongan: ['v5', 'd15', 'd20', 'd25', 'd30'],
  barang: ['bag'],
  produk: ['top', 'mal', 'tmal', 'sw', 'cim'],
};
const BOLEH = new Set([].concat(PILIHAN.potongan, PILIHAN.barang, PILIHAN.produk));
const MAKS_HARI = 5;          // kiriman per akun per hari
const JEDA_MS = 60 * 1000;    // jeda antar kiriman
const KUOTA_DEF = 50;

const hariWib = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const bersih = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
function normCfgM(d) { d = d || {}; return { kuota: Math.max(0, Math.min(100000, Math.round(num(d.kuota, KUOTA_DEF)))) }; }

exports.masukanGame = onCall({ memory: '256MiB', maxInstances: 10 }, async (req) => {
  const data = req.data || {};
  if (!req.auth) {
    if (data.cek) return { ok: true, login: false };
    throw new HttpsError('unauthenticated', 'Masuk member dulu ya.');
  }
  const uid = req.auth.uid;
  const mref = db().doc('gameMasukanUser/' + uid);
  if (data.cek) {
    const m = await mref.get();
    const x = m.exists ? (m.data() || {}) : {};
    return { ok: true, login: true, n: num(x.n, 0), hadiah: num(x.hadiah, 0) };
  }
  const kat = KAT[data.kat] ? data.kat : 'lain';
  const teks = bersih(data.teks, 1200);
  if (teks.length < 10) throw new HttpsError('invalid-argument', 'Ceritakan sedikit lebih lengkap ya (minimal 10 huruf).');
  const bab = bersih(data.bab, 40), tempat = bersih(data.tempat, 40), ver = bersih(data.ver, 12), hp = bersih(data.hp, 80);

  const uref = db().doc('users/' + uid);
  const now = Date.now(), hari = hariWib(now);
  let id = '';
  await db().runTransaction(async (tx) => {
    const [ms, us] = await Promise.all([tx.get(mref), tx.get(uref)]);
    const m = ms.exists ? (ms.data() || {}) : {};
    const akhir = m.terakhir && m.terakhir.toMillis ? m.terakhir.toMillis() : 0;
    if (now - akhir < JEDA_MS) throw new HttpsError('resource-exhausted', 'Tunggu sebentar sebelum mengirim lagi ya.');
    const nHari = m.hari === hari ? num(m.nHari, 0) : 0;
    if (nHari >= MAKS_HARI) throw new HttpsError('resource-exhausted', 'Hari ini sudah ' + MAKS_HARI + ' masukan. Lanjut besok ya, terima kasih banyak!');
    const u = us.exists ? (us.data() || {}) : {};
    const ref = db().collection('gameMasukan').doc();
    id = ref.id;
    const ts = admin.firestore.FieldValue.serverTimestamp();
    tx.set(ref, { uid, name: bersih(u.name, 60), phone: bersih(u.phone || u.hp || u.wa, 20), kat, teks, bab, tempat, ver, hp, status: 'baru', createdAt: ts });
    tx.set(mref, { n: admin.firestore.FieldValue.increment(1), terakhir: ts, hari, nHari: nHari + 1 }, { merge: true });
  });
  try { await db().doc('settings/masukanGameStat').set({ masuk: admin.firestore.FieldValue.increment(1), baru: admin.firestore.FieldValue.increment(1) }, { merge: true }); } catch (e) { /* boleh gagal */ }
  return { ok: true, id };
});

// Daftar & tindakan admin. Baca: semua staff. Ubah/beri hadiah: Master/Admin Utama.
exports.masukanGameAdmin = onCall({ memory: '256MiB', maxInstances: 5 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.');
  const pr = await peran(req.auth.uid);
  if (!pr.staf) throw new HttpsError('permission-denied', 'Khusus staff.');
  const data = req.data || {};
  const cref = db().doc('settings/masukanGame');
  const sref = db().doc('settings/masukanGameStat');
  const ubah = ['atur', 'tandai', 'hadiah'].includes(data.aksi);
  if (ubah && !pr.pengelola) throw new HttpsError('permission-denied', 'Khusus Master/Admin Utama.');

  if (data.aksi === 'atur') {
    const cfg = normCfgM({ kuota: data.kuota });
    await cref.set(Object.assign({}, cfg, { updatedAt: admin.firestore.FieldValue.serverTimestamp(), updatedBy: req.auth.uid }), { merge: true });
    return { ok: true, cfg };
  }
  if (data.aksi === 'tandai') {
    const st = ['baru', 'dibaca', 'ditolak'].includes(data.status) ? data.status : 'dibaca';
    const ref = db().doc('gameMasukan/' + String(data.id || ''));
    let lama = '';
    await db().runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists) throw new HttpsError('not-found', 'Masukan tidak ditemukan.');
      lama = s.get('status') || 'baru';
      if (lama === 'hadiah') throw new HttpsError('failed-precondition', 'Masukan ini sudah diberi hadiah.');
      tx.set(ref, { status: st, ditandaiOleh: req.auth.uid, ditandaiAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    });
    if (lama !== st && (lama === 'baru' || st === 'baru')) { try { await sref.set({ baru: admin.firestore.FieldValue.increment(st === 'baru' ? 1 : -1) }, { merge: true }); } catch (e) { /* */ } }
    return { ok: true, status: st };
  }
  if (data.aksi === 'hadiah') {
    const p = String(data.p || '');
    if (!BOLEH.has(p) || !HADIAH[p]) throw new HttpsError('invalid-argument', 'Hadiah tidak dikenal.');
    const h = HADIAH[p];
    const ref = db().doc('gameMasukan/' + String(data.id || ''));
    const minggu = mingguWib(Date.now());
    const stokRef = db().doc('petiStok/' + minggu);
    const kode = kodeVoucher().replace(/^OG-/, 'MG-');
    const exp = new Date(Date.now() + HARI_VOUCHER * 86400000);
    let out = null;
    await db().runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists) throw new HttpsError('not-found', 'Masukan tidak ditemukan.');
      const x = s.data() || {};
      if (x.status === 'hadiah') throw new HttpsError('failed-precondition', 'Masukan ini sudah diberi hadiah.');
      const mref = db().doc('gameMasukanUser/' + x.uid), uref = db().doc('users/' + x.uid);
      const [cs, ss, ms, us, pc, ps] = await Promise.all([tx.get(cref), tx.get(sref), tx.get(mref), tx.get(uref), tx.get(db().doc('settings/petiGame')), h.barang ? tx.get(stokRef) : Promise.resolve(null)]);
      const cfg = normCfgM(cs.exists ? cs.data() : null);
      const pakai = num(ss.exists && ss.get('hadiah'), 0);
      if (pakai >= cfg.kuota) throw new HttpsError('resource-exhausted', 'Kuota hadiah masukan (' + cfg.kuota + ') sudah habis. Naikkan kuota dulu bila ingin memberi lagi.');
      const sudah = num(ms.exists && ms.get('hadiah'), 0);
      if (sudah > 0 && !data.ekstra) throw new HttpsError('already-exists', 'Akun ini sudah pernah dapat hadiah masukan. Centang "hadiah tambahan" bila memang layak.');
      if (!us.exists) throw new HttpsError('not-found', 'Data member tidak ditemukan.');
      if (h.barang) {
        const stok = normCfg(pc.exists ? pc.data() : null).stok;
        const terpakai = num(ps && ps.exists && ps.get(p), 0);
        if (terpakai >= stok[p]) throw new HttpsError('resource-exhausted', 'Stok ' + h.title + ' minggu ini habis (' + stok[p] + '). Pilih hadiah lain atau tambah stok di Hadiah Peti Game.');
        tx.set(stokRef, { [p]: admin.firestore.FieldValue.increment(1), minggu }, { merge: true });
      }
      const u = us.data() || {};
      const ts = admin.firestore.FieldValue.serverTimestamp();
      tx.set(db().doc('vouchers/' + kode), {
        code: kode, uid: x.uid, name: u.name || '', rewardId: '', title: h.title, note: 'Hadiah masukan game Cari Oma (beta). Terima kasih!', cost: 0, status: 'aktif',
        discType: h.discType, discValue: h.discValue || 0, discMax: h.discMax || 0, freeItemId: '', freeItemName: h.freeItemName || '', freeItemPrice: 0,
        expiresAt: admin.firestore.Timestamp.fromDate(exp), jenis: '', fromSpin: true, fromGame: true, fromMasukan: true, prizeId: p, createdAt: ts,
      });
      tx.set(ref, { status: 'hadiah', prize: p, kode, ekstra: !!data.ekstra, hadiahOleh: req.auth.uid, hadiahAt: ts }, { merge: true });
      tx.set(mref, { hadiah: admin.firestore.FieldValue.increment(1) }, { merge: true });
      tx.set(sref, { hadiah: admin.firestore.FieldValue.increment(1), ['p_' + p]: admin.firestore.FieldValue.increment(1), baru: admin.firestore.FieldValue.increment(x.status === 'baru' ? -1 : 0) }, { merge: true });
      out = { ok: true, kode, p, title: h.title };
    });
    return out;
  }
  // daftar
  const filt = ['baru', 'dibaca', 'hadiah', 'ditolak'].includes(data.status) ? data.status : '';
  // tanpa where+orderBy (tidak perlu indeks gabungan): ambil 300 terbaru lalu saring di sini
  const [cs, ss, ls] = await Promise.all([cref.get(), sref.get(), db().collection('gameMasukan').orderBy('createdAt', 'desc').limit(300).get()]);
  const list = ls.docs.filter((d) => !filt || (d.get('status') || 'baru') === filt).slice(0, 100).map((d) => {
    const x = d.data() || {};
    return { id: d.id, uid: x.uid, name: x.name || '', phone: x.phone || '', kat: x.kat, teks: x.teks, bab: x.bab || '', tempat: x.tempat || '', ver: x.ver || '', hp: x.hp || '',
      status: x.status || 'baru', prize: x.prize || '', kode: x.kode || '', ekstra: !!x.ekstra, at: x.createdAt && x.createdAt.toMillis ? x.createdAt.toMillis() : 0 };
  });
  // berapa kali tiap pengirim sudah dapat hadiah (untuk peringatan "sudah pernah dapat")
  const uids = [...new Set(list.map((x) => x.uid).filter(Boolean))].slice(0, 100);
  const dapat = {};
  if (uids.length) {
    const snaps = await db().getAll(...uids.map((u) => db().doc('gameMasukanUser/' + u)));
    snaps.forEach((s) => { if (s.exists) dapat[s.id] = num(s.get('hadiah'), 0); });
  }
  const pilihan = {};
  for (const g of Object.keys(PILIHAN)) pilihan[g] = PILIHAN[g].map((k) => ({ k, n: HADIAH[k].title }));
  return { ok: true, boleh: pr.pengelola, cfg: normCfgM(cs.exists ? cs.data() : null), stat: ss.exists ? ss.data() : {}, list, dapat, pilihan, kat: KAT };
});
