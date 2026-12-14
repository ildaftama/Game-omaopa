// Hadiah PETI game "Cari Oma" — ditentukan 100% di server (owner 13 Des 2026).
//  - Tingkat peti: kayu (koin + peluang kecil hadiah), silver, emas, platinum (sekali, saat tamat).
//  - Tiap kunci peti hanya sekali per akun; dipanggil ulang = jawaban yang sama (tidak bisa diulang-ulang).
//  - Barang gratis dibatasi stok per minggu untuk semua pemain (settings/petiGame.stok); habis = diganti voucher.
//  - Pengaman tambahan: wajib login member, akun staff (selain Master/Admin Utama) ditolak, peti area belakang
//    baru bisa diklaim beberapa menit setelah akun mulai main, jeda minimal antar-klaim.
//  - Saklar settings/petiGame.mode: 'mati' | 'uji' (hanya Master/Admin Utama) | 'aktif' (semua member).
//  - Voucher hadiah ikut aturan voucher hadiah spin (fromSpin): maks 1/hari & tidak digabung voucher lain.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const db = () => admin.firestore();

const CH = {
  a1: { kayu: ['c5', 'c10', 'cR', 'c30', 'c31'], silver: ['c4', 'c25'], emas: ['cB', 'c1'] },
  a2: { kayu: ['c11', 'c19', 'c32', 'c33'], silver: ['c12', 'c26'], emas: ['c20'] },
  a3: { kayu: ['c13', 'c15', 'c21', 'c22', 'c34', 'c35', 'c36'], silver: ['c14', 'c27', 'c29'], emas: [] },
  a4: { kayu: ['c16', 'c18', 'c37', 'c38', 'c39', 'c40', 'c41', 'c42'], silver: ['c17', 'c23', 'c28'], emas: ['c24'] },
};
const BOS = { gump: 'a1', tk: 'a2', kp: 'a3', p1: 'is', p2: 'is', p3: 'is' };
const AREA = ['a1', 'a2', 'a3', 'a4', 'is'];
// menit minimal sejak akun pertama kali membuka game (cek) sebelum peti area itu bisa diklaim
const GERBANG = { a1: 0, a2: 2, a3: 4, a4: 6, is: 8, plat: 10 };
const JEDA_MS = 2500;            // jeda minimal antar-klaim per akun
const HARI_VOUCHER = 14;         // masa berlaku voucher & tiket hasil peti

// kunci -> { t: tingkat (0 kayu, 1 emas, 2 silver, 3 platinum), a: area }
function infoKunci(k) {
  k = String(k || '');
  let m = /^w_(c[0-9A-Z]{1,3})$/.exec(k);
  if (m) {
    for (const a of Object.keys(CH)) {
      const c = CH[a];
      if (c.kayu.includes(m[1])) return { t: 0, a };
      if (c.silver.includes(m[1])) return { t: 2, a };
      if (c.emas.includes(m[1])) return { t: 1, a };
    }
    return null;
  }
  if ((m = /^h_(gump|tk|kp|p1|p2|p3)$/.exec(k))) return { t: 1, a: BOS[m[1]] };
  if ((m = /^star_(a1|a2|a3|a4|is)$/.exec(k))) return { t: 1, a: m[1] };
  if (k === 'plat') return { t: 3, a: 'plat' };
  return null;
}

// peluang (owner 13 Des). null = kayu tanpa hadiah (koin saja, sudah diberikan game).
const PELUANG = {
  0: [['spin', 3], ['v2', 1.5], ['v3', 0.8], ['v5', 0.3], ['top', 0.2], ['cim', 0.1], ['mal', 0.05], ['sw', 0.05], [null, 94]],
  2: [['spin', 70], ['v2', 12], ['v3', 8], ['v5', 4], ['d15', 2], ['top', 1.5], ['cim', 1.2], ['sw', 0.7], ['mal', 0.6]],
  1: [['spin', 40], ['v3', 26], ['v2', 18], ['v5', 5], ['d15', 5], ['top', 2], ['cim', 2], ['mal', 1], ['sw', 1]],
  3: [['mal', 10], ['sw', 10], ['d20', 10], ['d25', 10], ['d30', 10], ['tmal', 10], ['cim', 10], ['bag', 10], ['p1k', 10], ['p2k', 10]],
};
// pengganti saat stok barang minggu ini habis
const GANTI = { 0: 'spin', 2: 'v2', 1: 'v3', 3: 'd20' };
const HADIAH = {
  spin: { title: 'Tiket Spin (Peti Game)', jenis: 'spin', discType: 'none' },
  v2: { title: 'Diskon Rp2.000', discType: 'fixed', discValue: 2000 },
  v3: { title: 'Diskon Rp3.000', discType: 'fixed', discValue: 3000 },
  v5: { title: 'Diskon Rp5.000', discType: 'fixed', discValue: 5000 },
  d15: { title: 'Diskon 15%', discType: 'percent', discValue: 15, discMax: 15000 },
  d20: { title: 'Diskon 20%', discType: 'percent', discValue: 20, discMax: 20000 },
  d25: { title: 'Diskon 25%', discType: 'percent', discValue: 25, discMax: 30000 },
  d30: { title: 'Diskon 30%', discType: 'percent', discValue: 30, discMax: 40000 },
  top: { title: 'Gratis Topping Malmil', discType: 'freeitem', freeItemName: 'Topping malmil bebas pilih', barang: 1 },
  tmal: { title: 'Gratis Malmil + Topping', discType: 'freeitem', freeItemName: 'Malmil topping bebas pilih', barang: 1 },
  mal: { title: 'Gratis Malmil Polos', discType: 'freeitem', freeItemName: 'Malmil polos bebas pilih', barang: 1 },
  cim: { title: 'Gratis Cimory Yogurt', discType: 'freeitem', freeItemName: '1 Pcs Cimory Yogurt', barang: 1 },
  sw: { title: 'Gratis Sweet Layer 150 ml', discType: 'freeitem', freeItemName: 'Sweet Layer 150 ml', barang: 1 },
  bag: { title: 'Gratis Thermal Bag', discType: 'freeitem', freeItemName: 'Thermal bag Oma Opa', barang: 1 },
  p1k: { title: '1.000 Poin Member', poin: 1000 },
  p2k: { title: '2.000 Poin Member', poin: 2000 },
};
// stok barang per minggu (semua pemain) — bisa diubah Master di admin
const STOK_DEF = { mal: 10, tmal: 5, sw: 10, cim: 15, top: 20, bag: 3 };
const MODE = ['mati', 'uji', 'aktif'];

const num = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };
function acak(list) {
  const tot = list.reduce((a, x) => a + x[1], 0);
  let r = Math.random() * tot;
  for (const [k, w] of list) { if ((r -= w) < 0) return k; }
  return list[list.length - 1][0];
}
function mingguWib(ms) {
  const d = new Date(ms + 7 * 3600000);                         // WIB
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const hari = (t.getUTCDay() + 6) % 7;                          // Senin = 0
  t.setUTCDate(t.getUTCDate() - hari + 3);
  const awal = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const w = 1 + Math.round(((t - awal) / 86400000 - 3 + ((awal.getUTCDay() + 6) % 7)) / 7);
  return t.getUTCFullYear() + '-W' + String(w).padStart(2, '0');
}
function kodeVoucher() {
  const t = Date.now().toString(36).toUpperCase().slice(-4);
  const r = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4).padEnd(4, 'X');
  return 'OG-' + t + r;
}
function normCfg(d) {
  d = d || {};
  const stok = {};
  for (const k of Object.keys(STOK_DEF)) stok[k] = Math.max(0, Math.min(10000, Math.round(num(d.stok && d.stok[k], STOK_DEF[k]))));
  return { mode: MODE.includes(d.mode) ? d.mode : 'mati', stok };
}
async function peran(uid) {
  const s = await db().doc('staff/' + uid).get(), sd = s.exists ? (s.data() || {}) : null;
  return { staf: !!sd, pengelola: !!(sd && (sd.super || sd.master)) };
}
function bolehMain(cfg, pr) {
  if (pr.staf && !pr.pengelola) return false;
  return cfg.mode === 'aktif' || (cfg.mode === 'uji' && pr.pengelola);
}

exports.petiGame = onCall({ memory: '256MiB', maxInstances: 20 }, async (req) => {
  const data = req.data || {};
  const cs = await db().doc('settings/petiGame').get();
  const cfg = normCfg(cs.exists ? cs.data() : null);
  if (!req.auth) {
    if (data.cek) return { ok: true, mode: cfg.mode, boleh: false, login: false };
    throw new HttpsError('unauthenticated', 'Masuk member dulu ya.');
  }
  const uid = req.auth.uid;
  const pr = await peran(uid);
  const boleh = bolehMain(cfg, pr);
  const gref = db().doc('gamePeti/' + uid);
  if (data.cek) {
    // catat SEKALI kapan akun ini mulai main (dipakai gerbang waktu peti area belakang)
    if (boleh) {
      const g = await gref.get();
      if (!(g.exists && g.get('mulaiTetap'))) await gref.set({ mulaiTetap: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }).catch(() => {});
    }
    return { ok: true, mode: cfg.mode, boleh, login: true, staf: pr.staf && !pr.pengelola };
  }
  if (!boleh) throw new HttpsError('failed-precondition', pr.staf && !pr.pengelola ? 'Akun staff (Kasir/Admin) tidak bisa ikut hadiah game.' : 'Hadiah peti belum dibuka.');
  const key = String(data.key || '');
  const inf = infoKunci(key);
  if (!inf) throw new HttpsError('invalid-argument', 'Peti tidak dikenal.');

  const uref = db().doc('users/' + uid);
  const minggu = mingguWib(Date.now());
  const sref = db().doc('petiStok/' + minggu);
  const kode = kodeVoucher();
  const exp = new Date(Date.now() + HARI_VOUCHER * 86400000);
  let out = null, baru = false;
  await db().runTransaction(async (tx) => {
    const gs = await tx.get(gref);
    const g = gs.exists ? (gs.data() || {}) : {};
    const sudah = (g.keys || {})[key];
    if (sudah) { out = Object.assign({ ok: true, ulang: true }, sudah, { at: undefined }); return; }
    const nowMs = Date.now();
    const mulai = g.mulaiTetap && g.mulaiTetap.toMillis ? g.mulaiTetap.toMillis() : nowMs;
    const perlu = (GERBANG[inf.a] || 0) * 60000;
    if (nowMs - mulai < perlu) throw new HttpsError('resource-exhausted', 'nanti:' + Math.ceil((perlu - (nowMs - mulai)) / 1000));
    const akhir = g.terakhir && g.terakhir.toMillis ? g.terakhir.toMillis() : 0;
    if (nowMs - akhir < JEDA_MS) throw new HttpsError('resource-exhausted', 'nanti:3');
    if (inf.t === 3 && Object.keys(g.keys || {}).length < 10) throw new HttpsError('failed-precondition', 'Selesaikan petualangan dulu ya.');

    let p = acak(PELUANG[inf.t]);
    const H = p && HADIAH[p];
    const ss = H && H.barang ? await tx.get(sref) : null;
    const us = await tx.get(uref);
    if (!us.exists && !pr.pengelola) throw new HttpsError('not-found', 'Data member tidak ditemukan.');
    const u = us.exists ? (us.data() || {}) : {};
    let pakaiStok = false;
    if (H && H.barang) {
      const terpakai = num(ss && ss.exists && ss.get(p), 0);
      if (terpakai >= cfg.stok[p]) p = GANTI[inf.t]; else pakaiStok = true;
    }
    const now = admin.firestore.FieldValue.serverTimestamp();
    if (p && HADIAH[p].poin && !us.exists) p = GANTI[inf.t];
    const rec = { p: p || null, t: inf.t };
    if (p) {
      const h = HADIAH[p];
      if (h.poin) {
        const poin = (typeof u.points === 'number' ? u.points : 0) + h.poin;
        tx.set(uref, { points: poin, updatedAt: now }, { merge: true });
        rec.poin = h.poin;
      } else {
        tx.set(db().doc('vouchers/' + kode), {
          code: kode, uid, name: u.name || '', rewardId: '', title: h.title, note: 'Hadiah peti game Cari Oma', cost: 0, status: 'aktif',
          discType: h.discType, discValue: h.discValue || 0, discMax: h.discMax || 0, freeItemId: '', freeItemName: h.freeItemName || '', freeItemPrice: 0,
          expiresAt: admin.firestore.Timestamp.fromDate(exp), jenis: h.jenis || '', fromSpin: h.jenis !== 'spin', fromGame: true, prizeId: p, createdAt: now,
        });
        rec.kode = kode;
      }
      if (pakaiStok) tx.set(sref, { [p]: admin.firestore.FieldValue.increment(1), minggu }, { merge: true });
    }
    tx.set(gref, { keys: { [key]: Object.assign({}, rec, { at: Date.now() }) }, terakhir: now, n: admin.firestore.FieldValue.increment(1) }, { merge: true });
    tx.set(db().collection('gamePetiLog').doc(), { uid, name: u.name || '', key, tier: inf.t, prize: p || null, kode: rec.kode || '', poin: rec.poin || 0, createdAt: now });
    out = Object.assign({ ok: true }, rec);
    baru = true;
  });
  if (baru) {
    try {
      const inc = admin.firestore.FieldValue.increment;
      await db().doc('settings/petiGameStat').set({ klaim: inc(1), ['t' + out.t]: inc(1), hadiah: { [out.p || 'kosong']: inc(1) }, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    } catch (e) { /* statistik boleh gagal */ }
  }
  delete out.at;
  return out;
});

// Pengaturan & ringkasan untuk admin (khusus Master/Admin Utama)
exports.petiGameAdmin = onCall({ memory: '256MiB', maxInstances: 5 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.');
  const pr = await peran(req.auth.uid);
  if (!pr.pengelola) throw new HttpsError('permission-denied', 'Khusus Master/Admin Utama.');
  const data = req.data || {};
  const cref = db().doc('settings/petiGame');
  if (data.aksi === 'atur') {
    const cfg = normCfg({ mode: data.mode, stok: data.stok });
    await cref.set(Object.assign({}, cfg, { updatedAt: admin.firestore.FieldValue.serverTimestamp(), updatedBy: req.auth.uid }), { merge: true });
    return { ok: true, cfg };
  }
  const [cs, ss, st, lg] = await Promise.all([
    cref.get(), db().doc('petiStok/' + mingguWib(Date.now())).get(), db().doc('settings/petiGameStat').get(),
    db().collection('gamePetiLog').orderBy('createdAt', 'desc').limit(30).get(),
  ]);
  const log = lg.docs.map((d) => { const x = d.data() || {}; return { name: x.name || '', key: x.key, tier: x.tier, prize: x.prize, poin: x.poin || 0, at: x.createdAt && x.createdAt.toMillis ? x.createdAt.toMillis() : 0 }; });
  return { ok: true, cfg: normCfg(cs.exists ? cs.data() : null), minggu: mingguWib(Date.now()), stokPakai: ss.exists ? ss.data() : {}, stat: st.exists ? st.data() : {}, log, nama: HADIAH };
});

exports._uji = { infoKunci, mingguWib, normCfg, PELUANG, HADIAH, acak, kodeVoucher, peran, HARI_VOUCHER };
