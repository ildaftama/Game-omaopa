// Poin member & tukar hadiah dihitung di SERVER (audit keamanan 19 Des 2026, owner setuju).
// Sebelumnya aplikasi member menambah poinnya sendiri (users.points ditulis dari HP) dan membuat voucher sendiri,
// sehingga poin & voucher bisa dipalsukan dari konsol browser. Rules users/vouchers lalu dikunci:
// member hanya boleh MENGURANGI poinnya (belanja di game), penambahan & voucher hanya lewat fungsi ini / staff.
// Aturan yang dipindah (sama dengan core-omaopa.js sebelumnya):
//  - check-in harian: hadiah [1,1,5,2,3,4,10], streak 7 hari, lewat sehari mulai lagi.
//  - poin game (topping): dibatasi per panggilan & per hari (GAME_MAKS_*).
//  - hadiah Tahun Baru: 5 kotak, buka sekali per akun, syarat ada transaksi di periode.
//  - bonus pendaftaran: settings/promo {active, bonus, start, end}, sekali per periode promo.
//  - tukar reward: katalog bawaan + override rewards/{id}, 1x per hari, stok, potong poin, terbitkan voucher.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const db = () => admin.firestore();
const FV = () => admin.firestore.FieldValue;

const CHECKIN = [1, 1, 5, 2, 3, 4, 10];
const GAME_MAKS_SEKALI = 40;     // satu level game topping ≈ 4–12 poin
const GAME_MAKS_HARI = 100;      // total poin game (+ poin sebelum login) per akun per hari WIB
const NY_START = Date.parse('2026-12-01T00:00:00+07:00');
const NY_END = Date.parse('2027-01-08T00:00:00+07:00');
const NY = { spotA: { points: 30, label: '+30 Poin' }, spotB: { points: 50, label: '+50 Poin' }, spotC: { points: 20, label: '+20 Poin' }, spotD: { points: 40, label: '+40 Poin' }, spotE: { points: 100, label: '+100 Poin' } };
const REWARDS = [
  { id: 'd5', cost: 100, limit: 500, title: 'Diskon 5%' },
  { id: 'd10', cost: 150, limit: 500, title: 'Diskon 10%' },
  { id: 'ft', cost: 200, limit: 500, title: 'Gratis topping 1 malmil', note: 'tiap pembelian 3 malmil' },
  { id: 'd15', cost: 250, limit: 500, title: 'Diskon 15%' },
  { id: 'fm', cost: 350, limit: 500, title: 'Gratis malmil polos' },
  { id: 'd30', cost: 400, limit: 100, title: 'Diskon 30%', note: 'maksimal Rp50.000' },
  { id: 'fmt', cost: 500, limit: 100, title: 'Free Malmil Topping' },
  { id: 'totebag', cost: 750, limit: 200, title: 'Tote Bag Oma Opa' },
  { id: 'payung', cost: 1000, limit: 200, title: 'Payung Oma Opa' },
];

const tglWib = (ms) => new Date((ms == null ? Date.now() : ms) + 7 * 3600e3).toISOString().slice(0, 10);
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const poinDari = (d) => (typeof d.points === 'number' ? d.points : 0);
function kode() {
  const t = Date.now().toString(36).toUpperCase().slice(-4);
  const r = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4).padEnd(4, 'X');
  return 'OO-' + t + r;
}
// katalog satu hadiah: bawaan kode + override dok rewards/{id} (sama dengan loadRewardCatalog di core-omaopa.js)
function hadiahDari(id, o) {
  o = o || {}; const rw = REWARDS.find((x) => x.id === id);
  if (o.deleted) return null;
  if (rw) return { id, title: o.title != null ? o.title : rw.title, note: o.note != null ? o.note : (rw.note || ''), cost: num(o.cost) != null ? o.cost : rw.cost,
    limit: num(o.limit) != null ? o.limit : (rw.limit != null ? rw.limit : null), claimed: num(o.claimed) || 0, active: o.active !== false, raw: o };
  if (num(o.cost) == null) return null;
  return { id, title: o.title || id, note: o.note || '', cost: o.cost, limit: num(o.limit), claimed: num(o.claimed) || 0, active: o.active !== false, raw: o };
}

exports.poinMember = onCall({ memory: '256MiB', maxInstances: 20 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.');
  const uid = req.auth.uid, d = req.data || {}, aksi = String(d.aksi || '');
  const uref = db().doc('users/' + uid), hari = tglWib();

  if (aksi === 'checkin') {
    return db().runTransaction(async (tx) => {
      const s = await tx.get(uref); if (!s.exists) throw new HttpsError('failed-precondition', 'Data member belum siap. Coba lagi.');
      const u = s.data(), last = u.lastCheckin || '', cur = Number(u.streak) || 0;
      if (last === hari) return { already: true, streak: cur, reward: 0, poin: poinDari(u) };
      const ns = last === tglWib(Date.now() - 864e5) ? (cur >= 7 ? 1 : cur + 1) : 1, reward = CHECKIN[ns - 1] || 0;
      tx.set(uref, { points: FV().increment(reward), earn_checkin: FV().increment(reward), lastCheckin: hari, streak: ns, updatedAt: FV().serverTimestamp() }, { merge: true });
      return { claimed: true, streak: ns, reward, bonus: ns === 7, poin: poinDari(u) + reward, hari };
    });
  }

  if (aksi === 'game' || aksi === 'gabung') {
    const minta = Math.max(0, Math.floor(Number(d.n) || 0));
    if (!minta) return { ok: true, diberi: 0 };
    return db().runTransaction(async (tx) => {
      const s = await tx.get(uref); if (!s.exists) throw new HttpsError('failed-precondition', 'Data member belum siap. Coba lagi.');
      const u = s.data(), gh = u.gamePoinHari || {}, sudah = gh.tgl === hari ? Number(gh.n) || 0 : 0;
      // 'gabung' = kumpulan beberapa permainan sebelum login -> hanya batas harian yang berlaku
      const beri = Math.max(0, Math.min(minta, aksi === 'gabung' ? GAME_MAKS_HARI : GAME_MAKS_SEKALI, GAME_MAKS_HARI - sudah));
      if (!beri) return { ok: true, diberi: 0, batas: true, poin: poinDari(u) };
      tx.set(uref, { points: FV().increment(beri), earn_game: FV().increment(beri), gamePoinHari: { tgl: hari, n: sudah + beri }, updatedAt: FV().serverTimestamp() }, { merge: true });
      return { ok: true, diberi: beri, batas: beri < minta, poin: poinDari(u) + beri };
    });
  }

  if (aksi === 'tahunbaru') {
    const now = Date.now(), spot = String(d.spot || ''), rw = NY[spot];
    if (!(now >= NY_START && now < NY_END)) throw new HttpsError('failed-precondition', 'Edisi Tahun Baru sudah berakhir.');
    if (!rw) throw new HttpsError('invalid-argument', 'Hadiah tidak ditemukan.');
    const tq = await db().collection('transactions').where('uid', '==', uid).select('createdAt').get();
    const ok = tq.docs.some((x) => { const c = x.get('createdAt'); const ms = c && c.toMillis ? c.toMillis() : 0; return ms >= NY_START && ms < NY_END; });
    if (!ok) throw new HttpsError('failed-precondition', 'Belanja dulu di periode Tahun Baru ini buat buka hadiahnya ya 😊');
    return db().runTransaction(async (tx) => {
      const s = await tx.get(uref); if (!s.exists) throw new HttpsError('failed-precondition', 'Data member belum siap. Coba lagi.');
      const u = s.data(), opened = Object.assign({}, u.nyGifts || {});
      if (opened[spot]) return { already: true, reward: opened[spot], nyGifts: opened };
      opened[spot] = rw.label;
      tx.set(uref, { points: FV().increment(rw.points), nyGifts: opened, updatedAt: FV().serverTimestamp() }, { merge: true });
      return { claimed: true, reward: rw.label, nyGifts: opened, poin: poinDari(u) + rw.points };
    });
  }

  if (aksi === 'bonusDaftar') {
    const ps = await db().doc('settings/promo').get(), p = ps.exists ? ps.data() : {};
    if (!p || !p.active || !(Number(p.bonus) > 0) || !p.start || !p.end) return { ok: false };
    const bonus = Math.floor(Number(p.bonus)), sig = p.start + '_' + p.end;
    const r = await db().runTransaction(async (tx) => {
      const s = await tx.get(uref); if (!s.exists) return { ok: false };
      const u = s.data(); if (u.regBonusClaimed === sig) return { ok: false, sudah: true };
      const c = u.createdAt && u.createdAt.toMillis ? u.createdAt.toMillis() : 0; if (!c) return { ok: false };
      const cd = tglWib(c); if (cd < p.start || cd > p.end) return { ok: false };
      tx.set(uref, { points: FV().increment(bonus), regBonusClaimed: sig, updatedAt: FV().serverTimestamp() }, { merge: true });
      tx.set(db().collection('transactions').doc(), { uid, name: u.name || '', nominal: 0, points: bonus, kind: 'bonus', outlet: 'Bonus pendaftaran', createdAt: FV().serverTimestamp() });
      return { ok: true, bonus };
    });
    return r;
  }

  if (aksi === 'tukar') {
    const id = String(d.rewardId || '').slice(0, 60); if (!id || id.includes('/')) throw new HttpsError('invalid-argument', 'Hadiah tidak ditemukan.');
    const st = await db().doc('staff/' + uid).get(), sd = st.exists ? st.data() || {} : null;
    if (sd && !(sd.super || sd.master)) throw new HttpsError('permission-denied', 'Akun staff (Kasir/Admin) tidak bisa menukar poin/voucher.');
    const rref = db().doc('rewards/' + id), kd = kode(), vref = db().doc('vouchers/' + kd);
    return db().runTransaction(async (tx) => {
      const [us, rs] = await Promise.all([tx.get(uref), tx.get(rref)]);
      const rw = hadiahDari(id, rs.exists ? rs.data() : null);
      if (!rw) throw new HttpsError('not-found', 'Hadiah tidak ditemukan.');
      if (!rw.active) throw new HttpsError('failed-precondition', 'Hadiah sedang tidak tersedia.');
      const u = us.exists ? us.data() : {};
      if (u.lastRedeem === hari) throw new HttpsError('failed-precondition', 'Kamu sudah menukar reward hari ini 🙂 Balik lagi besok ya!');
      if (typeof rw.limit === 'number' && rw.claimed >= rw.limit) throw new HttpsError('failed-precondition', 'Yah, stok hadiah ini sudah habis 😢');
      const cur = poinDari(u); if (cur < rw.cost) throw new HttpsError('failed-precondition', 'Poin belum cukup.');
      const o = rw.raw || {};
      tx.set(uref, { points: cur - rw.cost, lastRedeem: hari, updatedAt: FV().serverTimestamp() }, { merge: true });
      tx.set(rref, { claimed: rw.claimed + 1, limit: rw.limit != null ? rw.limit : null, title: rw.title, updatedAt: FV().serverTimestamp() }, { merge: true });
      tx.set(vref, { code: kd, uid, name: u.name || req.auth.token.name || '', rewardId: id, title: rw.title, note: rw.note || '', cost: rw.cost, status: 'aktif',
        discType: o.discType || 'none', discValue: num(o.discValue) != null ? o.discValue : 0, discMax: num(o.discMax) != null ? o.discMax : 0,
        freeItemId: o.freeItemId || '', freeItemName: o.freeItemName || '', freeItemPrice: num(o.freeItemPrice) != null ? o.freeItemPrice : 0,
        viaServer: true, createdAt: FV().serverTimestamp() });
      return { ok: true, code: kd, poin: cur - rw.cost, hari };
    });
  }
  throw new HttpsError('invalid-argument', 'Aksi tidak dikenal.');
});
// Pulihkan profil pendaftar 19–21 Des 2026 yang nama/HP-nya ditolak rules (formulir masih mengirim refRewarded).
// Sumber: akun login member sendiri (displayName + nomor di email). HANYA mengisi kolom kosong; poin dll tidak disentuh.
// mode 'cek' (bawaan) = hitung saja, tidak menulis. Hanya Master / Admin Utama. Hasil tanpa data pribadi.
exports.pulihkanProfil = onCall({ memory: '256MiB', maxInstances: 1, timeoutSeconds: 120 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.');
  const st = await db().doc('staff/' + req.auth.uid).get(), sd = st.exists ? st.data() || {} : {};
  if (!(sd.super || sd.master)) throw new HttpsError('permission-denied', 'Khusus Master / Admin Utama.');
  const jalan = (req.data || {}).mode === 'jalankan';
  const q = await db().collection('users').where('createdAt', '>=', new Date('2026-12-19T20:00:00+07:00')).limit(2000).get();
  const calon = q.docs.filter((x) => !x.get('name') || !x.get('phone'));
  const r = { mode: jalan ? 'jalankan' : 'cek', diperiksa: q.size, calon: calon.length, bisa: 0, tanpaNama: 0, bukanAkunHp: 0, tanpaAkun: 0, staff: 0, ditulis: 0 };
  for (let i = 0; i < calon.length; i += 100) {
    const bag = calon.slice(i, i + 100);
    const [au, sf, kr] = await Promise.all([admin.auth().getUsers(bag.map((x) => ({ uid: x.id }))),
      db().getAll(...bag.map((x) => db().doc('staff/' + x.id))), db().getAll(...bag.map((x) => db().doc('karyawan/' + x.id)))]);
    const akun = new Map(au.users.map((u) => [u.uid, u]));
    for (let j = 0; j < bag.length; j++) {
      const u = akun.get(bag[j].id);
      if (!u) { r.tanpaAkun++; continue; }
      if (sf[j].exists || kr[j].exists) { r.staff++; continue; }
      const m = /^(62\d{7,14})@phone\.omaopa\.fun$/.exec(u.email || ''); if (!m) { r.bukanAkunHp++; continue; }
      const nama = String(u.displayName || '').trim(); if (!nama) { r.tanpaNama++; continue; }
      r.bisa++;
      if (!jalan) continue;
      await db().runTransaction(async (tx) => {
        const s = await tx.get(bag[j].ref); if (!s.exists) return;
        const d = s.data(), p = {};
        if (!d.name) { p.name = nama; p.nameLower = nama.toLowerCase(); }
        if (!d.phone) p.phone = m[1];
        if (!Object.keys(p).length) return;
        if (!d.provider) p.provider = 'phone';
        if (d.profileComplete == null) p.profileComplete = true;   // memunculkan lagi pertanyaan outlet terdekat & tanggal lahir
        tx.set(bag[j].ref, Object.assign(p, { profilDipulihkan: FV().serverTimestamp() }), { merge: true });
        r.ditulis++;
      });
    }
  }
  return r;
});
exports._uji = { hadiahDari, tglWib, CHECKIN };
