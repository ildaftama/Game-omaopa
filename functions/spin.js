// Spin Wheel pakai POIN (member lama) — undian 100% di server.
// Owner 13 Des 2026:
//  - 1 putaran = settings/spin.paidCost poin (bawaan 50), tanpa batas harian.
//  - hadiah barang yang SAMA hampir mustahil terulang (bobot x0,01 setelah pernah didapat).
//  - RAHASIA (jangan pernah tampil ke member): tiap 18–22 putaran berbayar tanpa hadiah barang,
//    putaran berikutnya pasti hadiah barang acak, diutamakan Malmil Polos. Hitungannya disimpan di
//    spinRahasia/{uid} yang tidak bisa dibaca aplikasi member (rules default tolak; hanya server).
//  - Pemenang hadiah barang diumumkan di settings/spinFeed (nama depan + inisial + outlet, tanpa HP).
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const db = () => admin.firestore();

const RAHASIA_MIN = 18, RAHASIA_MAX = 22;          // rentang putaran tanpa barang sebelum barang dijamin
const BOBOT_ULANG = 0.01;                           // barang yang sudah pernah didapat: peluang x0,01
const BOBOT_JAMIN = { malpol: 55, topmal: 20, ogura: 20, maltop: 5 };   // pilihan barang saat dijamin
const JAMIN_ULANG = 0.3;                            // saat dijamin, barang yang sudah pernah didapat x0,3 (biar dibagi rata)
const FEED_MAX = 30;

const PAID_DEF = [
  { id: 'poin20', title: 'Poin kembali +20', weight: 30, discType: 'poin', discValue: 20 },
  { id: 'd2000', title: 'Diskon Rp2.000', weight: 28.4, discType: 'fixed', discValue: 2000 },
  { id: 'd3000', title: 'Diskon Rp3.000', weight: 32, discType: 'fixed', discValue: 3000 },
  { id: 'd4000', title: 'Diskon Rp4.000', weight: 5, discType: 'fixed', discValue: 4000 },
  { id: 'd5000', title: 'Diskon Rp5.000', weight: 2, discType: 'fixed', discValue: 5000 },
  { id: 'ogura', title: 'Gratis Cimory Yogurt', weight: 1, discType: 'freeitem', freeItemName: '1 Pcs Cimory Yogurt' },
  { id: 'topmal', title: 'Gratis Topping Malmil', weight: 1, discType: 'freeitem', freeItemName: 'Topping malmil bebas pilih' },
  { id: 'malpol', title: 'Gratis Malmil Polos', weight: 0.5, discType: 'freeitem', freeItemName: 'Malmil polos bebas pilih' },
  { id: 'maltop', title: 'Gratis Malmil + Topping', weight: 0.1, discType: 'freeitem', freeItemName: 'Malmil topping bebas pilih' },
];

const num = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };
function normHadiah(p, i) {
  p = p || {};
  const t = ['percent', 'freeitem', 'poin'].includes(p.discType) ? p.discType : 'fixed';
  return {
    id: String(p.id || ('h' + (i + 1))).slice(0, 24), title: String(p.title || ('Hadiah ' + (i + 1))).slice(0, 60),
    weight: Math.max(0, num(p.weight, 0)), discType: t,
    discValue: t === 'freeitem' ? 0 : Math.max(0, num(p.discValue, 0)), discMax: t === 'percent' ? Math.max(0, num(p.discMax, 0)) : 0,
    freeItemId: t === 'freeitem' ? String(p.freeItemId || '') : '', freeItemName: t === 'freeitem' ? String(p.freeItemName || '') : '',
    freeItemPrice: t === 'freeitem' ? Math.max(0, num(p.freeItemPrice, 0)) : 0,
  };
}
function acak(list, bobot) {
  const tot = list.reduce((a, p, i) => a + bobot(p, i), 0);
  if (!(tot > 0)) return -1;
  let r = Math.random() * tot;
  for (let i = 0; i < list.length; i++) { r -= bobot(list[i], i); if (r < 0) return i; }
  return list.length - 1;
}
const targetBaru = () => RAHASIA_MIN + Math.floor(Math.random() * (RAHASIA_MAX - RAHASIA_MIN + 1));
function bobotJamin(p) {
  if (BOBOT_JAMIN[p.id] != null) return BOBOT_JAMIN[p.id];
  const n = (p.freeItemName + ' ' + p.title).toLowerCase();
  if (/malmil/.test(n) && !/topping/.test(n)) return BOBOT_JAMIN.malpol;
  return 15;
}
function namaUmum(nama) {
  const k = String(nama || '').trim().split(/\s+/).filter(Boolean);
  if (!k.length) return 'Member';
  const depan = k[0].charAt(0).toUpperCase() + k[0].slice(1).toLowerCase();
  return (depan + (k[1] ? ' ' + k[1].charAt(0).toUpperCase() + '.' : '')).slice(0, 24);
}
const outletPendek = (o) => String(o || '').replace(/^oma\s*opa\s*(cakery)?\s*/i, '').trim().slice(0, 30);
function kodeVoucher() {
  const t = Date.now().toString(36).toUpperCase().slice(-4);
  const r = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4).padEnd(4, 'X');
  return 'OO-' + t + r;
}

exports.spinPoin = onCall({ memory: '256MiB', maxInstances: 20 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.');
  const uid = req.auth.uid;
  const cs = await db().doc('settings/spin').get();
  const cfg = cs.exists ? cs.data() : {};
  const staf = await db().doc('staff/' + uid).get(), sd = staf.exists ? (staf.data() || {}) : null;
  const pengelola = !!(sd && (sd.super || sd.master));
  // mode uji: hanya Master/Admin Utama yang bisa memutar sebelum dibuka untuk semua member
  if (cfg.active !== true || !(cfg.paidActive === true || (cfg.paidUji === true && pengelola))) throw new HttpsError('failed-precondition', 'Spin pakai poin belum dibuka.');
  if (sd && !pengelola) throw new HttpsError('permission-denied', 'Akun staff (Kasir/Admin) tidak bisa ikut spin.');
  const biaya = Math.max(1, Math.round(num(cfg.paidCost, 50)));
  const hadiah = (Array.isArray(cfg.paidPrizes) && cfg.paidPrizes.length ? cfg.paidPrizes : PAID_DEF).slice(0, 12).map(normHadiah);
  if (hadiah.reduce((a, p) => a + p.weight, 0) <= 0) throw new HttpsError('failed-precondition', 'Hadiah spin belum diatur.');
  const hariHadiah = Math.min(365, Math.max(0, Math.round(num(cfg.prizeDays, 7))));

  const uref = db().doc('users/' + uid), sref = db().doc('spinRahasia/' + uid), fref = db().doc('settings/spinFeed');
  const kode = kodeVoucher();
  const exp = hariHadiah ? new Date(Date.now() + hariHadiah * 86400000) : null;
  let out = null;
  await db().runTransaction(async (tx) => {
    const us = await tx.get(uref);
    if (!us.exists) throw new HttpsError('not-found', 'Data member tidak ditemukan.');
    const u = us.data() || {};
    const poin = typeof u.points === 'number' ? u.points : 0;
    if (poin < biaya) throw new HttpsError('failed-precondition', 'Poin belum cukup. Butuh ' + biaya + ' poin untuk 1 putaran.');
    const ss = await tx.get(sref);
    const s = ss.exists ? ss.data() : {};
    const won = Object.assign({}, s.won || {});
    let sejak = Math.max(0, Math.round(num(s.sejakBarang, 0))), target = Math.round(num(s.target, 0));
    if (!(target >= RAHASIA_MIN && target <= RAHASIA_MAX)) target = targetBaru();

    // undian biasa: barang yang sudah pernah didapat hampir mustahil keluar lagi
    let idx = acak(hadiah, (p) => p.weight * (p.discType === 'freeitem' && won[p.id] ? BOBOT_ULANG : 1));
    let barang = idx >= 0 && hadiah[idx].discType === 'freeitem';
    if (!barang && sejak + 1 >= target) {
      const j = acak(hadiah, (p) => (p.discType === 'freeitem' ? bobotJamin(p) * (won[p.id] ? JAMIN_ULANG : 1) : 0));
      if (j >= 0) { idx = j; barang = true; }
    }
    if (idx < 0) idx = 0;
    const p = hadiah[idx];
    if (barang) { sejak = 0; target = targetBaru(); won[p.id] = (won[p.id] || 0) + 1; } else sejak += 1;

    const kembali = p.discType === 'poin' ? Math.max(0, Math.round(p.discValue)) : 0;
    const feed = barang ? await tx.get(fref) : null;                       // semua baca sebelum tulis
    const sisa = poin - biaya + kembali;
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.set(uref, { points: sisa, updatedAt: now }, { merge: true });
    tx.set(sref, { sejakBarang: sejak, target, won, total: num(s.total, 0) + 1, terakhir: now }, { merge: true });
    if (p.discType !== 'poin') {
      tx.set(db().doc('vouchers/' + kode), {
        code: kode, uid, name: u.name || '', rewardId: '', title: p.title, note: 'Hadiah Spin Wheel (pakai poin)', cost: biaya, status: 'aktif',
        discType: p.discType, discValue: p.discValue, discMax: p.discMax, freeItemId: p.freeItemId, freeItemName: p.freeItemName, freeItemPrice: p.freeItemPrice,
        expiresAt: exp ? admin.firestore.Timestamp.fromDate(exp) : null, jenis: '', fromSpin: true, spinPaid: true, prizeId: p.id, createdAt: now,
      });
    }
    tx.set(db().collection('spinLog').doc(), { uid, name: u.name || '', biaya, kembali, prizeId: p.id, title: p.title, kode: p.discType === 'poin' ? '' : kode, poinSisa: sisa, createdAt: now });
    if (barang) {
      const items = ((feed && feed.exists && feed.get('items')) || []).slice(0, FEED_MAX - 1);
      items.unshift({ nama: namaUmum(u.name), outlet: outletPendek(u.homeOutlet), hadiah: p.title.replace(/^Gratis\s*/i, '') || p.freeItemName, ts: Date.now() });
      tx.set(fref, { items, updatedAt: now });
    }
    out = { ok: true, idx, prizeId: p.id, title: p.title, discType: p.discType, discValue: p.discValue, discMax: p.discMax, freeItemName: p.freeItemName,
      kode: p.discType === 'poin' ? '' : kode, expiresAt: p.discType === 'poin' || !exp ? null : exp.toISOString(), poinKembali: kembali, poin: sisa, biaya };
  });
  // statistik ringkas buat admin (di luar transaksi biar tidak rebutan)
  try {
    const inc = admin.firestore.FieldValue.increment;
    const st = { putaran: inc(1), poinTerpakai: inc(out.biaya), poinKembali: inc(out.poinKembali), hadiah: { [out.prizeId]: inc(1) }, updatedAt: admin.firestore.FieldValue.serverTimestamp() };
    await db().doc('settings/spinStat').set(st, { merge: true });
  } catch (e) { /* statistik boleh gagal */ }
  return out;
});

// Hadiah barang dari TIKET spin gratis (diundi Apps Script) ikut diumumkan.
// Server cek sendiri: voucher memang hadiah spin, milik pemanggil, barang, baru (≤ 10 menit), belum diumumkan.
exports.umumkanSpin = onCall({ memory: '256MiB', maxInstances: 10 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.');
  const kode = String((req.data || {}).kode || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,40}$/.test(kode)) return { ok: false };
  const vref = db().doc('vouchers/' + kode), fref = db().doc('settings/spinFeed');
  let ok = false;
  await db().runTransaction(async (tx) => {
    const vs = await tx.get(vref);
    if (!vs.exists) return;
    const v = vs.data() || {};
    const dibuat = v.createdAt && v.createdAt.toMillis ? v.createdAt.toMillis() : 0;
    if (v.uid !== req.auth.uid || !v.fromSpin || v.spinPaid || v.diumumkan || v.discType !== 'freeitem' || Date.now() - dibuat > 600000) return;
    const us = await tx.get(db().doc('users/' + req.auth.uid));
    const feed = await tx.get(fref);
    const u = us.exists ? us.data() : {};
    const items = ((feed.exists && feed.get('items')) || []).slice(0, FEED_MAX - 1);
    items.unshift({ nama: namaUmum(u.name || v.name), outlet: outletPendek(u.homeOutlet), hadiah: String(v.title || '').replace(/^Gratis\s*/i, '') || v.freeItemName, ts: Date.now() });
    tx.set(fref, { items, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    tx.set(vref, { diumumkan: true }, { merge: true });
    ok = true;
  });
  return { ok };
});

// Aturan pakai voucher (owner 13 Des 2026), dicek server biar tidak tergantung rules kasir:
//  - voucher hadiah spin maks 1 per member per hari (WIB)
//  - voucher hadiah spin TIDAK bisa dicampur voucher lain di hari yang sama (dua arah)
const tglWib = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
exports.cekAturanVoucher = onCall({ memory: '256MiB', maxInstances: 10 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.');
  const st = await db().doc('staff/' + req.auth.uid).get();
  if (!st.exists) throw new HttpsError('permission-denied', 'Khusus kasir/admin.');
  const kode = String((req.data || {}).kode || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,40}$/.test(kode)) return { ok: true };
  const vs = await db().doc('vouchers/' + kode).get();
  if (!vs.exists) return { ok: true };
  const v = vs.data() || {};
  if (!v.uid || v.status === 'terpakai' || v.jenis === 'spin') return { ok: true };
  const hari = tglWib(Date.now());
  const snap = await db().collection('vouchers').where('uid', '==', v.uid).where('status', '==', 'terpakai').get();
  let spinHariIni = null, lainHariIni = null;
  snap.forEach((d) => {
    if (d.id === kode) return;
    const x = d.data() || {}, u = x.usedAt && x.usedAt.toMillis ? x.usedAt.toMillis() : 0;
    if (!u || tglWib(u) !== hari || x.jenis === 'spin') return;
    if (x.fromSpin) spinHariIni = spinHariIni || x; else lainHariIni = lainHariIni || x;
  });
  if (v.fromSpin && spinHariIni) return { ok: false, pesan: 'Member ini sudah memakai 1 voucher hadiah spin hari ini (' + (spinHariIni.title || 'voucher spin') + '). Voucher hadiah spin hanya bisa dipakai 1x sehari — simpan untuk kunjungan berikutnya ya.' };
  if (v.fromSpin && lainHariIni) return { ok: false, pesan: 'Voucher hadiah spin tidak bisa digabung dengan voucher lain. Hari ini member sudah memakai voucher "' + (lainHariIni.title || 'lain') + '".' };
  if (!v.fromSpin && spinHariIni) return { ok: false, pesan: 'Voucher ini tidak bisa digabung dengan voucher hadiah spin. Hari ini member sudah memakai voucher spin "' + (spinHariIni.title || '') + '".' };
  return { ok: true };
});

// Isi ulang pita pemenang dari voucher hadiah barang yang sudah pernah keluar (khusus Master/Admin Utama).
exports.isiFeedSpin = onCall({ memory: '512MiB', timeoutSeconds: 120, maxInstances: 2 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.');
  const st = await db().doc('staff/' + req.auth.uid).get(), sd = st.exists ? st.data() || {} : {};
  if (!(sd.super || sd.master)) throw new HttpsError('permission-denied', 'Khusus Master/Admin Utama.');
  const snap = await db().collection('vouchers').where('fromSpin', '==', true).get();
  const barang = [];
  snap.forEach((d) => { const v = d.data() || {}; if (v.discType === 'freeitem' && v.uid) barang.push({ id: d.id, v, ts: v.createdAt && v.createdAt.toMillis ? v.createdAt.toMillis() : 0 }); });
  barang.sort((a, b) => b.ts - a.ts);
  const top = barang.slice(0, FEED_MAX);
  const uids = [...new Set(top.map((x) => x.v.uid))];
  const users = {};
  for (let i = 0; i < uids.length; i += 100) (await db().getAll(...uids.slice(i, i + 100).map((u) => db().doc('users/' + u)))).forEach((d) => { users[d.id] = d.exists ? d.data() : {}; });
  const items = top.map((x) => { const u = users[x.v.uid] || {};
    return { nama: namaUmum(u.name || x.v.name), outlet: outletPendek(u.homeOutlet), hadiah: String(x.v.title || '').replace(/^Gratis\s*/i, '') || x.v.freeItemName || 'hadiah', ts: x.ts }; });
  await db().doc('settings/spinFeed').set({ items, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  const b = db().batch(); top.forEach((x) => b.set(db().doc('vouchers/' + x.id), { diumumkan: true }, { merge: true })); await b.commit();
  return { ok: true, total: barang.length, dipasang: items.length };
});
