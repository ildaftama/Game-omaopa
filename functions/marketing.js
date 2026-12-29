// Halaman /marketing (owner 15 Des 2026): kelola akun & hak akses, draf balasan ulasan Google, kirim balasan.
// Semua lewat server supaya tidak perlu aturan Firestore baru:
//  - marketingAkses/{uid}  = jenis akun + area tiap pengguna; marketingAkses/_jenis = daftar jenis & hak aksesnya
//  - marketingBalasan/{reviewId} = draf / balasan terkirim
// Mengirim balasan ke Google: Master, atau jenis akun yang diberi izin kirim oleh Master (owner 15 Des 2026):
//   kirim 'tidak' | 'positif' (hanya ulasan bintang 4-5) | 'semua'; batas = maks kirim per akun per hari (0 = tanpa batas);
//   areaSaja = hanya ulasan outlet di area akunnya. Bintang & area dicek langsung ke Google, bukan dari data halaman.
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const admin = require('firebase-admin');
const db = () => admin.firestore();
const TS = () => admin.firestore.FieldValue.serverTimestamp();

const DOMAIN = 'forecast.omaopa.fun';
// 'perhatian' jadi hak tersendiri sejak 16 Des 2026 (owner: centang Perlu perhatian di jenis akun tidak tersimpan).
// 'ruang' = Ruang Kerja (owner 29 Des 2026), kodenya di ruang.js. Pemantau & Tim Outlet tidak ikut kecuali dicentang Master.
const TABS = ['ringkasan', 'perhatian', 'maps', 'ulasan', 'ig', 'iklan', 'ruang'];
// Daftar lama (tanpa tabsV 2) belum mengenal 'perhatian': dulu ikut Ringkasan, jadi diberikan bila Ringkasan dicentang.
const tabsJenis = (j) => {
  let t = (j.tabs || []).filter((x) => TABS.includes(x)); const v = Number(j.tabsV) || 0;
  if (v < 2 && t.includes('ringkasan') && !t.includes('perhatian')) t = [...t, 'perhatian'];
  // Daftar sebelum tabsV 3 belum mengenal 'ruang': diberikan ke tim marketing (manajer, admin, staf) saja.
  if (v < 3) { t = t.filter((x) => x !== 'ruang'); if (['manajer', 'admin', 'staf'].includes(String(j.id)) || j.kelolaAkun) t = [...t, 'ruang']; }
  return t;
};
const KIRIM = ['tidak', 'positif', 'semua'];
// kelolaAkun (owner 15 Des): boleh membuat/mengatur akun Marketing, tapi tidak bisa memberi atau mengubah jenis yang
// juga boleh kelola akun (tidak bisa menaikkan pangkat), tidak menyentuh akun Forecast/Master, dan tidak mengubah hak akses jenis.
const MANAJER = { id: 'manajer', nama: 'Manajer Marketing', tabs: TABS, draf: true, kirim: 'semua', batas: 50, areaSaja: false, kelolaAkun: true, ket: 'Memimpin tim marketing: semua data, kirim balasan ulasan, kelola akun tim.' };
const JENIS_BAWAAN = [
  MANAJER,
  { id: 'admin', nama: 'Admin Marketing', tabs: TABS, draf: true, kirim: 'tidak', batas: 20, areaSaja: false, ket: 'Melihat semua data dan menulis draf balasan ulasan.' },
  { id: 'staf', nama: 'Staf Marketing', tabs: TABS, draf: true, kirim: 'tidak', batas: 20, areaSaja: false, ket: 'Melihat semua data dan menulis draf balasan ulasan.' },
  { id: 'outlet', nama: 'Tim Outlet', tabs: ['ringkasan', 'maps', 'ulasan'], draf: false, kirim: 'tidak', batas: 10, areaSaja: true, ket: 'Melihat Google Maps & ulasan, biasanya dibatasi satu area.' },
  { id: 'pemantau', nama: 'Pemantau', tabs: TABS, draf: false, kirim: 'tidak', batas: 0, areaSaja: false, ket: 'Hanya melihat.' },
];
const bersihJenis = (j) => ({ id: String(j.id), nama: String(j.nama || j.id), tabs: tabsJenis(j), tabsV: 3, draf: !!j.draf, kelolaAkun: !!j.kelolaAkun, kirim: KIRIM.includes(j.kirim) ? j.kirim : 'tidak', batas: Math.max(0, Math.min(500, Math.round(Number(j.batas) || 0))), areaSaja: !!j.areaSaja, ket: String(j.ket || '') });
const MASTER_J = { id: 'master', nama: 'Master', tabs: TABS, draf: true, kirim: 'semua', batas: 0, areaSaja: false, kelolaAkun: true };
// Area mengikuti halaman (marketing.js areaOf): 3 Semarang/Salatiga/Ambarawa, 2 Solo Raya, 1 sisanya.
const areaDari = (c) => /semarang|salatiga|ambarawa/i.test(c) ? '3' : /surakarta|solo|sukoharjo|karanganyar|sragen|boyolali|nusukan/i.test(c) ? '2' : '1';
const hariWIB = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const idOk = (id) => /^[a-z0-9][a-z0-9._-]{2,29}$/.test(id);
const passOk = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 64 && /[a-z]/i.test(p) && /\d/.test(p);
const areaOk = (a) => ['', '1', '2', '3'].includes(String(a || ''));

async function bacaJenis() {
  const s = await db().doc('marketingAkses/_jenis').get();
  let list = s.exists && Array.isArray(s.get('list')) && s.get('list').length ? s.get('list') : JENIS_BAWAAN;
  // Jenis Manajer Marketing ditambahkan 15 Des 2026: daftar lama (versi < 2) ikut mendapatkannya; sesudah Master
  // menyimpan daftar (versi 2), Manajer boleh dihapus/diubah tanpa muncul lagi.
  if (s.exists && (Number(s.get('versi')) || 1) < 2 && !list.some((j) => j.id === MANAJER.id)) list = [MANAJER, ...list];
  return list.map(bersihJenis);
}
// Siapa pemanggilnya: Master, akun Forecast/Marketing aktif, atau staf admin (mengikuti ForecastRolePolicy).
async function pengguna(req) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.');
  const uid = req.auth.uid, email = String(req.auth.token.email || '');
  let nama = '', master = false, ok = false, role = '';
  if (email.endsWith('@' + DOMAIN)) {
    const s = await db().doc('forecastUsers/' + uid).get(), d = s.exists ? s.data() : {};
    ok = d.status === 'active' && !!d.role; role = d.role || ''; master = ok && d.role === 'master'; nama = d.name || d.id || '';
  } else {
    const s = await db().doc('staff/' + uid).get(), d = s.exists ? s.data() : {};
    master = d.master === true; ok = master || d.admin === true || d.super === true; role = master ? 'master' : 'staff'; nama = d.name || d.nama || '';
  }
  if (!ok) throw new HttpsError('permission-denied', 'Akun ini belum punya akses ke halaman Marketing.');
  const [ak, jenis] = await Promise.all([db().doc('marketingAkses/' + uid).get(), bacaJenis()]);
  const a = ak.exists ? ak.data() : {};
  const jid = master ? 'master' : (a.jenis && jenis.some((j) => j.id === a.jenis) ? a.jenis : (role === 'marketing' ? 'staf' : 'pemantau'));
  const j = master ? MASTER_J : jenis.find((x) => x.id === jid);
  return { uid, nama, master, role, jenis: j, area: master ? '' : String(a.area || ''), daftarJenis: jenis };
}
// Pengaturan tim (owner 16 Des 2026): ambang "Perlu perhatian", ulasan, dan batas iklan — diubah Master di tab Pengaturan.
const ATUR_BAWAAN = { balasTarget: 50, telpTurun: 20, dilihatAmbang: 5, merekAmbang: 3, luarWilayah: 15, umurUlasan: 120, penutup: 'Salam hangat,\nOma Opa Cakery', iklanHarianMaks: 200000, iklanBulananMaks: 5000000, iklanRadius: 5, iklanDurasi: 7, aiStafMaks: 5, aiManajerMaks: 10, iklanLangsung: 0 };
const ATUR_BATAS = { balasTarget: [10, 100], telpTurun: [5, 90], dilihatAmbang: [1, 50], merekAmbang: [1, 50], luarWilayah: [5, 90], umurUlasan: [30, 540], iklanHarianMaks: [10000, 10000000], iklanBulananMaks: [50000, 200000000], iklanRadius: [1, 15], iklanDurasi: [1, 90], aiStafMaks: [0, 30], aiManajerMaks: [0, 50], iklanLangsung: [0, 1] };
const bersihAtur = (x = {}) => {
  const o = {};
  for (const [k, [a, b]] of Object.entries(ATUR_BATAS)) { const n = Math.round(Number(x[k])); o[k] = x[k] != null && x[k] !== '' && Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : ATUR_BAWAAN[k]; }
  o.penutup = String(x.penutup == null ? ATUR_BAWAAN.penutup : x.penutup).replace(/\r/g, '').slice(0, 120);
  return o;
};
async function bacaAtur() { const s = await db().doc('marketingAkses/_atur').get(); return bersihAtur(s.exists ? s.data() : {}); }
async function butuhMaster(req) { const p = await pengguna(req); if (!p.master) throw new HttpsError('permission-denied', 'Khusus Master.'); return p; }

// ---------------------------------------------------------------- akun & hak akses
exports.mkAkses = onCall(async (req) => {
  const d = req.data || {}, aksi = String(d.aksi || 'saya');
  if (aksi === 'saya') {
    const [p, atur] = await Promise.all([pengguna(req), bacaAtur()]);
    return { master: p.master, nama: p.nama, jenis: p.jenis, area: p.area, atur };
  }
  if (aksi === 'simpanAtur') {
    const p = await butuhMaster(req), atur = bersihAtur(d.atur || {});
    await db().doc('marketingAkses/_atur').set({ ...atur, diaturOleh: p.uid, diaturPada: TS() });
    return { ok: true, atur };
  }
  const p = await pengguna(req);
  if (!p.master && !p.jenis.kelolaAkun) throw new HttpsError('permission-denied', 'Khusus Master atau jenis akun yang boleh kelola akun.');
  const jenisKelola = (id) => !!(p.daftarJenis.find((j) => j.id === id) || {}).kelolaAkun;
  const bolehBeri = (id) => p.master || !jenisKelola(id);
  // Akun yang boleh diatur pengelola non-Master: akun Marketing / pendaftar baru, bukan dirinya, bukan sesama pengelola.
  const bolehAtur = async (uid, v) => {
    if (p.master) return true;
    if (uid === p.uid || !(v.role === 'marketing' || (v.status === 'pending' && !v.role))) return false;
    const a = await db().doc('marketingAkses/' + uid).get(), jid = a.exists && a.get('jenis') ? a.get('jenis') : 'staf';
    return !jenisKelola(jid);
  };
  if (aksi === 'daftar') {
    const [us, ak] = await Promise.all([db().collection('forecastUsers').get(), db().collection('marketingAkses').get()]);
    const mk = {}; ak.forEach((x) => { if (!x.id.startsWith('_')) mk[x.id] = x.data(); });
    let akun = us.docs.map((x) => { const v = x.data(); return { uid: x.id, id: v.id || '', name: v.name || '', role: v.role || '', status: v.status || '', dibuat: v.createdAt ? v.createdAt.toMillis() : 0, jenis: (mk[x.id] || {}).jenis || '', area: (mk[x.id] || {}).area || '' }; });
    if (!p.master) akun = akun.filter((u) => u.uid !== p.uid && (u.role === 'marketing' || (u.status === 'pending' && !u.role)) && !jenisKelola(u.jenis || 'staf'));
    return { akun, jenis: p.daftarJenis, tabs: TABS, master: p.master };
  }
  if (aksi === 'buat') {
    const id = String(d.id || '').trim().toLowerCase(), name = String(d.name || '').trim().slice(0, 40), jenis = String(d.jenis || ''), area = String(d.area || '');
    if (!idOk(id)) throw new HttpsError('invalid-argument', 'ID harus 3–30 karakter: huruf kecil, angka, titik, garis bawah, atau strip.');
    if (name.length < 2) throw new HttpsError('invalid-argument', 'Isi nama minimal 2 huruf.');
    if (!passOk(d.password)) throw new HttpsError('invalid-argument', 'Password minimal 8 karakter dan harus berisi huruf dan angka.');
    if (!p.daftarJenis.some((j) => j.id === jenis) || !areaOk(area)) throw new HttpsError('invalid-argument', 'Jenis akun atau area tidak dikenal.');
    if (!bolehBeri(jenis)) throw new HttpsError('permission-denied', 'Jenis akun ini hanya bisa diberikan Master.');
    let u;
    try { u = await admin.auth().createUser({ email: id + '@' + DOMAIN, password: d.password, displayName: name }); }
    catch (e) { if (e.code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'ID "' + id + '" sudah dipakai. Pilih ID lain.'); throw e; }
    await db().doc('forecastUsers/' + u.uid).set({ id, name, status: 'active', role: 'marketing', createdAt: TS(), createdBy: p.uid, approvedBy: p.uid });
    await db().doc('marketingAkses/' + u.uid).set({ jenis, area, diaturOleh: p.uid, diaturPada: TS() });
    return { ok: true, uid: u.uid };
  }
  if (aksi === 'atur') {
    const uid = String(d.uid || ''); const s = await db().doc('forecastUsers/' + uid).get();
    if (!s.exists) throw new HttpsError('not-found', 'Akun tidak ditemukan.');
    const v = s.data(); if (v.role === 'master') throw new HttpsError('permission-denied', 'Akun Master tidak bisa diubah dari sini.');
    if (!(await bolehAtur(uid, v))) throw new HttpsError('permission-denied', 'Akun ini hanya bisa diatur Master.');
    if (d.jenis != null && !bolehBeri(d.jenis)) throw new HttpsError('permission-denied', 'Jenis akun ini hanya bisa diberikan Master.');
    const up = {};
    if (d.status != null) { if (!['active', 'disabled'].includes(d.status)) throw new HttpsError('invalid-argument', 'Status tidak dikenal.'); up.status = d.status; }
    if (d.setujui) { up.status = 'active'; up.role = v.role || 'marketing'; up.approvedBy = p.uid; }
    if (d.name != null) { const n = String(d.name).trim().slice(0, 40); if (n.length < 2) throw new HttpsError('invalid-argument', 'Nama minimal 2 huruf.'); up.name = n; }
    if (Object.keys(up).length) await s.ref.update(up);
    if (d.jenis != null || d.area != null) {
      if (d.jenis != null && !p.daftarJenis.some((j) => j.id === d.jenis)) throw new HttpsError('invalid-argument', 'Jenis akun tidak dikenal.');
      if (d.area != null && !areaOk(d.area)) throw new HttpsError('invalid-argument', 'Area tidak dikenal.');
      const m = { diaturOleh: p.uid, diaturPada: TS() }; if (d.jenis != null) m.jenis = d.jenis; if (d.area != null) m.area = String(d.area);
      await db().doc('marketingAkses/' + uid).set(m, { merge: true });
    }
    if (d.password != null) {
      if (v.role !== 'marketing') throw new HttpsError('permission-denied', 'Password akun Forecast diganti dari Forecast › Pengaturan › Akun.');
      if (!passOk(d.password)) throw new HttpsError('invalid-argument', 'Password minimal 8 karakter dan harus berisi huruf dan angka.');
      await admin.auth().updateUser(uid, { password: d.password });
    }
    if (up.status === 'disabled') await admin.auth().revokeRefreshTokens(uid).catch(() => {});
    return { ok: true };
  }
  if (aksi === 'simpanJenis') {
    if (!p.master) throw new HttpsError('permission-denied', 'Hak akses jenis akun hanya bisa diubah Master.');
    const list = Array.isArray(d.list) ? d.list.slice(0, 12) : [];
    const seen = new Set(), bersih = [];
    for (const j of list) {
      const id = String(j.id || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 20), nama = String(j.nama || '').trim().slice(0, 30);
      if (!id || !nama || seen.has(id) || id === 'master') continue; seen.add(id);
      bersih.push({ ...bersihJenis({ ...j, id, nama, tabsV: Number(j.tabsV) >= 3 ? 3 : 2 }), ket: String(j.ket || '').slice(0, 120) });
    }
    if (!bersih.length) throw new HttpsError('invalid-argument', 'Minimal satu jenis akun.');
    await db().doc('marketingAkses/_jenis').set({ list: bersih, versi: 2, diaturOleh: p.uid, diaturPada: TS() });
    return { ok: true, jenis: bersih };
  }
  throw new HttpsError('invalid-argument', 'Aksi tidak dikenal.');
});

// ---------------------------------------------------------------- draf balasan ulasan
const NAMA_ULASAN = /^accounts\/\d+\/locations\/\d+\/reviews\/[\w-]{6,200}$/;
const ridDari = (name) => name.split('/').pop();
exports.mkBalasan = onCall(async (req) => {
  const p = await pengguna(req), d = req.data || {}, aksi = String(d.aksi || 'daftar');
  if (aksi === 'daftar') {
    if (!p.jenis.tabs.includes('ulasan')) return { list: [] };
    const s = await db().collection('marketingBalasan').orderBy('diubahPada', 'desc').limit(800).get();
    return { list: s.docs.map((x) => { const v = x.data(); return { rid: x.id, loc: v.loc || '', teks: v.teks || '', status: v.status || '', olehNama: v.olehNama || '', dikirimOlehNama: v.dikirimOlehNama || '', pada: v.diubahPada ? v.diubahPada.toMillis() : 0, err: v.err || '' }; }) };
  }
  const name = String(d.name || ''); if (!NAMA_ULASAN.test(name)) throw new HttpsError('invalid-argument', 'Ulasan tidak dikenal.');
  const ref = db().doc('marketingBalasan/' + ridDari(name)), cur = await ref.get();
  if (cur.exists && cur.get('status') === 'terkirim') throw new HttpsError('failed-precondition', 'Ulasan ini sudah dibalas.');
  if (aksi === 'draf') {
    if (!p.master && !p.jenis.draf) throw new HttpsError('permission-denied', 'Jenis akunmu belum boleh menulis draf balasan.');
    const teks = String(d.teks || '').trim(); if (teks.length < 5 || teks.length > 4000) throw new HttpsError('invalid-argument', 'Balasan 5–4.000 karakter.');
    await ref.set({ name, loc: String(d.loc || ''), teks, status: 'draf', oleh: p.uid, olehNama: p.nama, diubahPada: TS(), err: '' }, { merge: true });
    return { ok: true };
  }
  if (aksi === 'hapus') {
    if (cur.exists && !p.master && cur.get('oleh') !== p.uid) throw new HttpsError('permission-denied', 'Hanya penulis draf atau Master yang bisa menghapus.');
    await ref.delete(); return { ok: true };
  }
  throw new HttpsError('invalid-argument', 'Aksi tidak dikenal.');
});

// ---------------------------------------------------------------- kirim balasan ke Google (khusus Master)
// Rahasia baru didaftarkan saat fungsi kirim diaktifkan (lihat index.js), supaya fungsi lain tetap bisa dideploy.
let GBP_CLIENT_ID, GBP_CLIENT_SECRET, GBP_REFRESH_TOKEN;
async function tokenGoogle() {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: GBP_CLIENT_ID.value(), client_secret: GBP_CLIENT_SECRET.value(), refresh_token: GBP_REFRESH_TOKEN.value(), grant_type: 'refresh_token' }) });
  const j = await r.json().catch(() => ({})); if (!r.ok || !j.access_token) throw new HttpsError('unavailable', 'Akses Google Bisnis belum tersambung (' + (j.error || r.status) + ').');
  return j.access_token;
}
exports.buatKirimBalasan = () => { GBP_CLIENT_ID = defineSecret('GBP_CLIENT_ID'); GBP_CLIENT_SECRET = defineSecret('GBP_CLIENT_SECRET'); GBP_REFRESH_TOKEN = defineSecret('GBP_REFRESH_TOKEN');
  return onCall({ secrets: [GBP_CLIENT_ID, GBP_CLIENT_SECRET, GBP_REFRESH_TOKEN] }, kirimBalasan); };
const BINTANG = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
async function kirimBalasan(req) {
  const p = await pengguna(req), d = req.data || {}, name = String(d.name || ''), teks = String(d.teks || '').trim(), j = p.jenis;
  if (!p.master && (!j.tabs.includes('ulasan') || !['positif', 'semua'].includes(j.kirim))) throw new HttpsError('permission-denied', 'Jenis akunmu belum boleh mengirim balasan ke Google. Simpan sebagai draf untuk Master.');
  if (!NAMA_ULASAN.test(name)) throw new HttpsError('invalid-argument', 'Ulasan tidak dikenal.');
  if (teks.length < 5 || teks.length > 4000) throw new HttpsError('invalid-argument', 'Balasan 5–4.000 karakter.');
  const ref = db().doc('marketingBalasan/' + ridDari(name)), cur = await ref.get();
  if (cur.exists && cur.get('status') === 'terkirim' && !(d.ubah && p.master)) throw new HttpsError('failed-precondition', 'Ulasan ini sudah dibalas.');
  const tok = await tokenGoogle();
  if (!p.master) {
    const H = { headers: { authorization: 'Bearer ' + tok } };
    if (j.kirim === 'positif') {
      const rv = await (await fetch('https://mybusiness.googleapis.com/v4/' + name, H)).json().catch(() => ({}));
      const st = BINTANG[rv.starRating] || 0;
      if (st < 4) throw new HttpsError('permission-denied', st ? 'Ulasan bintang ' + st + ' dibalas oleh Master (jenis akunmu hanya boleh mengirim untuk ulasan bintang 4–5). Simpan sebagai draf.' : 'Bintang ulasan belum terbaca dari Google, coba lagi.');
    }
    if (j.areaSaja && p.area) {
      const locId = name.split('/')[3];
      const lo = await (await fetch('https://mybusinessbusinessinformation.googleapis.com/v1/locations/' + locId + '?readMask=title,storefrontAddress', H)).json().catch(() => ({}));
      if (!lo.title) throw new HttpsError('unavailable', 'Lokasi outlet belum terbaca dari Google, coba lagi.');
      if (areaDari((lo.storefrontAddress && lo.storefrontAddress.locality || '') + ' ' + lo.title) !== p.area) throw new HttpsError('permission-denied', 'Outlet ini di luar area akunmu.');
    }
    if (j.batas > 0) {
      const ak = db().doc('marketingAkses/' + p.uid), hari = hariWIB();
      await db().runTransaction(async (t) => { const s = await t.get(ak), k = s.exists ? s.get('kirimHari') : null, n = k && k.d === hari ? Number(k.n) || 0 : 0;
        if (n >= j.batas) throw new HttpsError('resource-exhausted', 'Batas kirim hari ini (' + j.batas + ' balasan) sudah tercapai. Lanjutkan besok atau minta Master.');
        t.set(ak, { kirimHari: { d: hari, n: n + 1 } }, { merge: true }); });
    }
  }
  const r = await fetch('https://mybusiness.googleapis.com/v4/' + name + '/reply', { method: 'PUT', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: JSON.stringify({ comment: teks }) });
  const g = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = String((g.error && g.error.message) || r.status).slice(0, 200);
    await ref.set({ name, loc: String(d.loc || ''), teks, status: 'gagal', err, diubahPada: TS() }, { merge: true });
    if (!p.master && j.batas > 0) await db().doc('marketingAkses/' + p.uid).update({ 'kirimHari.n': admin.firestore.FieldValue.increment(-1) }).catch(() => {});
    throw new HttpsError('internal', 'Google menolak balasan: ' + err);
  }
  await ref.set({ name, loc: String(d.loc || ''), teks, status: 'terkirim', err: '', dikirimOleh: p.uid, dikirimOlehNama: p.nama || (p.master ? 'Master' : 'Marketing'), dikirimPada: TS(), diubahPada: TS(),
    oleh: cur.exists ? cur.get('oleh') || p.uid : p.uid, olehNama: cur.exists ? cur.get('olehNama') || p.nama : p.nama }, { merge: true });
  return { ok: true };
}


// Peran di alur iklan (owner 16 Des 2026): penyetuju = Master / Manajer Marketing; pembuat = penyetuju + jenis yang boleh menulis draf (Admin/Staf).
const isPenyetuju = (p) => p.master || p.jenis?.id === MANAJER.id;
const isPembuat = (p) => isPenyetuju(p) || !!p.jenis?.draf;
// ---------------------------------------------------------------- analisa iklan dengan Claude (owner 16 Des 2026)
// Staf (langkah Cek & kirim) & Master/Manajer (tab Approval). Dipanggil hanya saat diminta (tombol "Minta analisa AI"); hasil disimpan di
// marketingAI/{sha256 isi} supaya draf yang sama tidak dibayar dua kali. Batas per akun per hari = Pengaturan › aiStafMaks (staf) / aiManajerMaks (Master & Manajer).
// Claude hanya menganalisa & memberi saran — tidak bisa membuat, mengubah, atau mengirim iklan.
// Kunci API: rahasia ANTHROPIC_API_KEY di Secret Manager (dipasang owner, tidak pernah ada di repo).
const AI_MODEL = 'claude-opus-5-5';
const AI_HARGA = { in: 4, out: 20, kurs: 16500 };   // USD per 1 jt token (Opus 5.5) & kurs perkiraan
const AI_SISTEM = `Anda analis iklan Meta (Facebook & Instagram) untuk Oma Opa Cakery, toko kue (bolu, ogura, chiffon, roti) dengan 28 outlet aktif di Jogja, Solo Raya, dan Semarang, Jawa Tengah (Pleburan & Borobudur sedang tutup sementara).
Tugas Anda: menilai satu draf iklan berdasarkan riwayat iklan & postingan Instagram milik toko sendiri, lalu memberi saran yang bisa langsung dipakai.
- Dasarkan penilaian pada angka di data. Sebut angka pembanding bila relevan (mis. "Rp232/klik vs median Rp410").
- "skor" pada data adalah skor winning 0–100 (gabungan CTR, Rp/klik, chat per Rp1 jt, Rp/interaksi, CPM) relatif terhadap iklan toko sendiri.
- Iklan Awareness memang mahal per klik; jangan bandingkan mentah-mentah dengan iklan Traffic/Engagement.
- Jika data tidak cukup untuk menyimpulkan sesuatu, katakan terus terang.
- Nama area di belakang tiap outlet berasal dari data toko dan sudah benar. Jangan menebak lokasi outlet dari nama jalannya (mis. Pandanaran & Sudirman di sini adalah outlet Solo).
- Patuhi batas budget di data (harian & bulanan). Jangan menyarankan melebihi batas.
- Tulis dalam Bahasa Indonesia yang santai tapi rapi, singkat, tanpa jargon berlebihan. Rupiah ditulis seperti Rp60.000.
- Bila gambar materi dilampirkan (foto, atau beberapa bingkai video berurutan), nilai juga visualnya — untuk video termasuk pembuka 1–2 detik pertama dan alurnya: produk terlihat jelas & menggugah, teks di gambar terbaca di layar HP, tidak terlalu ramai, cocok dengan caption & tujuan iklan. Masukkan temuan visual ke kekuatan/risiko/saran (bagian "materi"). Jangan mengarang detail yang tidak terlihat.
- Tata letak layar (owner 16 Des), wajib dicek bila ada gambar/bingkai video. Perhatikan rasio gambar: aturan area aman ini berlaku penuh untuk materi tegak 9:16 (Reels/Stories); untuk 4:5 atau 1:1 (feed) cukup cek keterbacaan & kerapian.
  • Area tertutup tampilan Instagram/Meta: ±35% bawah (caption, nama akun, tombol ajakan iklan), ±15% sisi kanan (tombol suka/komentar/bagikan), ±14% atas (nama akun & label Bersponsor). Teks penting, harga, promo, logo, dan produk utama TIDAK boleh berada di area ini — sebut bila ada yang tertutup.
  • Teks di layar / subtitle sebaiknya di tengah layar (di bawah wajah, di atas area bawah), bukan di bagian paling bawah.
  • Bila ada orang bicara ke kamera: garis mata sebaiknya sekitar sepertiga atas layar — jangan terlalu tinggi (kepala terpotong / mepet tepi atas) dan jangan terlalu rendah (banyak ruang kosong di atas).
  • Setiap elemen (judul/teks atas, wajah, subtitle, produk/gambar pendukung) punya ruangnya sendiri dan tidak saling menumpuk — ini yang membuat video terlihat profesional.
  • Tulis temuan tata letak sebagai risiko/saran bagian "materi", dengan posisi yang jelas (mis. "harga di 20% bawah layar akan tertutup caption — naikkan ke tengah"). Bila tata letak sudah rapi, boleh sebut sebagai kekuatan. Jangan menilai tata letak bila tidak ada gambar.
- teks_alternatif: satu caption iklan siap pakai (maks ±400 karakter) gaya akun toko ini; kosongkan bila teks draf sudah bagus.
Fakta merek (wajib dipatuhi di semua teks yang Anda tulis, termasuk teks_alternatif, saran, dan ringkasan):
- Nama merek ditulis "Oma Opa" atau "Oma Opa Cakery" — selalu dengan spasi dan huruf besar O di kedua kata. JANGAN menulis "OmaOpa", "Omaopa", "omaopa", atau "Oma-Opa", walaupun caption lama di data ada yang menulis begitu. Pengecualian hanya untuk handle/alamat: @omaopacakery_jateng dan omaopa.fun.
- Oma Opa Cakery adalah merek kue asal Yogyakarta yang berdiri sejak 2015, dengan pabrik utama di Jogja. Produk andalan: Ogura (bolu ogura lembut; varian Ogura, Ogura Cheese, Ogura Chocolate, Ogura Topping, Mini Ogura), Malmil (Malmil Cheese, Malmil Chocolate), aneka Chiffon (mis. Chiffon Lite Keju), Sweet Layer, dan roti. Sebut nama produk persis seperti ini.
- Jangan mengarang produk, harga, promo, atau syarat yang tidak ada di draf atau data.
- Jangan jadikan ejaan nama merek di caption/teks draf sebagai temuan, risiko, atau saran (ejaan dirapikan otomatis oleh sistem). Cukup pakai ejaan yang benar di teks yang Anda tulis.`;
// Penulisan merek dirapikan juga setelah jawaban AI (jaring pengaman): "OmaOpa"/"omaopa" → "Oma Opa", handle & domain dibiarkan.
const merek = (t) => String(t).replace(/(?<![@\w./])oma[\s-]?opa[\s-]?cakery(?!\w|\.(?:fun|com|id)\b)/gi, 'Oma Opa Cakery').replace(/(?<![@\w./])oma[\s-]?opa(?!\w|\.(?:fun|com|id)\b)/gi, 'Oma Opa');
const merekDalam = (v) => (typeof v === 'string' ? merek(v) : Array.isArray(v) ? v.map(merekDalam) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, merekDalam(x)])) : v);
exports._merek = merek;
exports.pengguna = pengguna; exports.bacaJenis = bacaJenis;   // dipakai ruang.js
const AI_SKEMA = {
  type: 'object', additionalProperties: false,
  required: ['skor', 'keputusan', 'ringkasan', 'kekuatan', 'risiko', 'saran', 'teks_alternatif', 'budget'],
  properties: {
    skor: { type: 'integer', description: 'Perkiraan peluang draf ini menjadi iklan winning, 0-100' },
    keputusan: { type: 'string', enum: ['layak', 'layak dengan catatan', 'perlu diperbaiki'] },
    ringkasan: { type: 'string', description: '1-2 kalimat kesimpulan' },
    kekuatan: { type: 'array', items: { type: 'string' } },
    risiko: { type: 'array', items: { type: 'string' } },
    saran: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['judul', 'alasan', 'bagian'],
      properties: { judul: { type: 'string' }, alasan: { type: 'string' }, bagian: { type: 'string', enum: ['materi', 'teks', 'tujuan', 'sasaran', 'budget', 'jadwal', 'lainnya'] } } } },
    teks_alternatif: { type: 'string' },
    budget: { type: 'object', additionalProperties: false, required: ['harian', 'hari', 'alasan'],
      properties: { harian: { type: 'integer', description: 'Rupiah per hari' }, hari: { type: 'integer' }, alasan: { type: 'string' } } },
  },
};
// Gambar materi untuk dilihat Claude (owner 16 Des): URL postingan IG (hanya CDN Instagram/Facebook) atau
// data URL JPEG/PNG/WebP (file baru / bingkai video, diambil di peramban). Gagal = analisa tanpa gambar.
const GB_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i, GB_TIPE = /^image\/(jpeg|png|webp|gif)$/;
async function ambilGambar(g, maks = 1400000) {
  try {
    if (!g || typeof g !== 'object') return null;
    if (typeof g.data === 'string') { const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(g.data); return m && m[2].length <= maks ? { type: m[1], data: m[2] } : null; }
    if (typeof g.url !== 'string' || !g.url) return null;
    const u = new URL(g.url); if (u.protocol !== 'https:' || !GB_HOST.test(u.hostname)) return null;
    const r = await fetch(u, { signal: AbortSignal.timeout(10000), redirect: 'error' }), t = (r.headers.get('content-type') || '').split(';')[0].trim();
    if (!r.ok || !GB_TIPE.test(t)) return null;
    const data = Buffer.from(await r.arrayBuffer()).toString('base64'); return data.length <= maks ? { type: t, data } : null;
  } catch (e) { console.warn('ambilGambar', e && e.message); return null; }
}
// Daftar gambar (maks. 12: foto, atau bingkai video berurutan dengan detiknya). total = batas base64 gabungan.
async function ambilGambarList(g, total = 4500000, satu = 1400000) {
  const L = (Array.isArray(g) ? g : g ? [g] : []).slice(0, 12), out = [];
  let sisa = total;
  for (const x of L) { const r = await ambilGambar(x, satu); if (!r || r.data.length > sisa) continue; sisa -= r.data.length;
    out.push({ ...r, t: Number.isFinite(Number(x.t)) ? Math.round(Number(x.t) * 10) / 10 : null }); }
  return out;
}
// Perantara video reel IG (owner 16 Des): CDN video Instagram menolak diambil langsung oleh peramban, jadi
// server yang mengambil lalu meneruskannya; peramban memotong bingkainya untuk dilihat AI. Hanya untuk akun
// pembuat iklan, hanya alamat CDN Instagram/Facebook, maks. 30 MB (batas respons Cloud Functions 32 MB).
exports.mkVideo = onRequest({ cors: true, timeoutSeconds: 60, memory: '512MiB' }, async (req, res) => {
  try {
    const m = /^Bearer (.+)$/.exec(req.get('authorization') || ''); if (!m) { res.status(401).send('Masuk dulu ya.'); return; }
    const tok = await admin.auth().verifyIdToken(m[1]), p = await pengguna({ auth: { uid: tok.uid, token: tok } });
    if (!isPembuat(p)) { res.status(403).send('Akun ini tidak bisa memakai fitur ini.'); return; }
    const u = new URL(String(req.query.u || '')); if (u.protocol !== 'https:' || !GB_HOST.test(u.hostname)) { res.status(400).send('Alamat video tidak diizinkan.'); return; }
    const r = await fetch(u, { signal: AbortSignal.timeout(40000), redirect: 'error' }), t = (r.headers.get('content-type') || '').split(';')[0].trim();
    if (!r.ok || !/^video\/(mp4|quicktime)$/.test(t)) { res.status(502).send('Video tidak bisa diambil (tautan mungkin sudah kedaluwarsa).'); return; }
    if (Number(r.headers.get('content-length')) > 30e6) { res.status(413).send('Video terlalu besar.'); return; }
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 30e6) { res.status(413).send('Video terlalu besar.'); return; }
    res.set('Content-Type', t).set('Cache-Control', 'private, max-age=600').send(buf);
  } catch (e) { console.warn('mkVideo', e && e.message); res.status(e && e.code && String(e.code).startsWith('auth/') ? 401 : 500).send('Video gagal diambil.'); }
});
const tglWIB = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
async function analisaIklan(req, kunci) {
  const p = await pengguna(req), d = req.data || {}, M = isPenyetuju(p);
  if (!isPembuat(p)) throw new HttpsError('permission-denied', 'Akun ini tidak bisa meminta analisa AI.');
  const untuk = d.untuk ? potong(d.untuk, 60) : '';   // id pengajuan → analisa penyetuju di tab Approval
  if (untuk && !M) throw new HttpsError('permission-denied', 'Analisa approval khusus Master & Manajer Marketing.');
  const isi = JSON.stringify(d.konteks || null);
  if (!d.konteks || typeof d.konteks !== 'object') throw new HttpsError('invalid-argument', 'Data draf kosong.');
  if (isi.length > 90000) throw new HttpsError('invalid-argument', 'Data terlalu besar.');
  const peran = untuk ? 'penyetuju' : 'pengaju';
  // Gambar: penyetuju memakai gambar yang tersimpan bersama pengajuan (bukan kiriman klien).
  let gb = [];
  if (untuk) { const g = await db().doc('marketingIklanGambar/' + untuk).get(); gb = g.exists ? g.get('list') || [] : [];
    if (!gb.length) { const s = await db().doc('marketingIklan/' + untuk).get(); gb = await ambilGambarList({ url: s.get('ringkas')?.img }); } }
  else gb = await ambilGambarList(d.gambar);
  const crypto = require('crypto'), gbHash = gb.length ? crypto.createHash('sha256').update(gb.map((x) => x.data).join('|')).digest('hex') : '-';
  const id = crypto.createHash('sha256').update(AI_MODEL + '|tl1|' + peran + '|' + gbHash + '|' + isi).digest('hex').slice(0, 40);
  const ref = db().doc('marketingAI/' + id), lama = await ref.get(), ikRef = untuk ? db().doc('marketingIklan/' + untuk) : null;
  if (lama.exists && !d.ulang) { const out = { ...lama.data().hasil, meta: { ...lama.data().meta, dariSimpanan: true } }; if (ikRef) await ikRef.set({ aiPenyetuju: out }, { merge: true }); return out; }
  const atur = await bacaAtur(), maks = M ? atur.aiManajerMaks : atur.aiStafMaks, tgl = tglWIB(), kuota = db().doc('marketingAkses/_aiPakai');
  // Kuota per akun per hari dipesan dulu (transaksi) supaya klik beruntun tidak menembus batas.
  const n = await db().runTransaction(async (t) => { const s = await t.get(kuota), per = s.exists && s.get('tgl') === tgl ? { ...(s.get('per') || {}) } : {}, c = Number(per[p.uid]) || 0;
    if (maks <= 0 || c >= maks) return -1; per[p.uid] = c + 1; t.set(kuota, { tgl, per }, { merge: false }); return c + 1; }).catch((e) => { throw e; });
  if (n < 0) throw new HttpsError('resource-exhausted', maks <= 0 ? 'Analisa AI sedang dimatikan di Pengaturan.' : `Jatah ${maks} analisa AI Anda hari ini sudah habis. Coba lagi besok.`);
  const balik = () => db().runTransaction(async (t) => { const s = await t.get(kuota); if (s.get('tgl') !== tgl) return; const per = { ...(s.get('per') || {}) }; per[p.uid] = Math.max(0, (Number(per[p.uid]) || 1) - 1); t.update(kuota, { per }); }).catch(() => {});
  const Anthropic = require('@anthropic-ai/sdk').default, client = new Anthropic({ apiKey: kunci.value() });
  const tugas = untuk
    ? 'Anda membantu MANAJER memutuskan apakah iklan yang diajukan staf ini disetujui. Data berisi juga analisa AI saat staf menyusunnya (bila ada): periksa apakah sarannya sudah dijalankan, beri penilaian kedua yang independen, dan tegas soal keputusan.'
    : 'Anda membantu STAF yang sedang menyusun iklan sebelum diajukan ke manajer. Beri saran perbaikan yang bisa langsung dikerjakan supaya iklan layak disetujui.';
  let msg;
  try {
    msg = await client.beta.messages.stream({
      model: AI_MODEL, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: AI_SKEMA } },
      system: AI_SISTEM,
      messages: [{ role: 'user', content: [
        ...gb.map((x) => ({ type: 'image', source: { type: 'base64', media_type: x.type, data: x.data } })),
        { type: 'text', text: tugas + (gb.length > 1 ? `\n\nGambar di atas adalah ${gb.length} bingkai video iklan ini, berurutan pada detik ${gb.map((x) => x.t == null ? '?' : String(x.t).replace('.', ',')).join(', ')}. Bingkai awal = pembuka/hook (penentu orang berhenti scroll). Nilai alur visualnya; suara tidak ikut, jadi jangan menilai audio.` : gb.length ? '\n\nGambar di atas adalah materi iklan ini (untuk video/reel: gambar sampulnya). Nilai juga visualnya.' : '\n\nGambar materi tidak tersedia: nilai materi dari caption & angka saja, dan sebut bahwa visual belum dicek.') + '\n\nData toko & draf iklan (JSON):\n' + isi + '\n\nNilai draf ini dan beri saran.' }] }],
    }).finalMessage();
  } catch (e) {
    await balik();   // gagal = jatah dikembalikan
    const st = e && e.status;
    console.error('analisaIklan', st, e && e.message);
    throw new HttpsError('unavailable', st === 401 ? 'Kunci API Claude tidak valid.' : st === 429 || st === 529 ? 'Claude sedang sibuk, coba lagi sebentar.' : st === 400 && /credit/i.test(String(e.message)) ? 'Saldo Claude API habis — isi ulang di console.anthropic.com.' : 'Analisa AI gagal, coba lagi.');
  }
  if (msg.stop_reason === 'refusal') { await balik(); throw new HttpsError('failed-precondition', 'Claude menolak menganalisa draf ini.'); }
  const teks = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let hasil; try { hasil = merekDalam(JSON.parse(teks)); } catch (e) { throw new HttpsError('internal', 'Jawaban Claude terpotong, coba lagi.'); }
  const u = msg.usage || {}, usd = ((u.input_tokens || 0) * AI_HARGA.in + (u.output_tokens || 0) * AI_HARGA.out) / 1e6;
  const meta = { model: msg.model || AI_MODEL, peran, masuk: u.input_tokens || 0, keluar: u.output_tokens || 0, rp: Math.round(usd * AI_HARGA.kurs), gambar: gb.length, oleh: p.nama || (p.master ? 'Master' : 'Marketing'), sisa: Math.max(0, maks - n), pada: new Date().toISOString() };
  const dr = d.konteks.draf || {}, ringkas = { tujuan: String(dr.tujuan || ''), materi: String(dr.materi?.jenis || ''), outlet: (dr.sasaran?.outlet || []).length, harian: Number(dr.budget_harian) || 0, hari: Number(dr.hari) || 0 };
  const out = { ...hasil, meta };
  await Promise.all([ref.set({ hasil, meta, ringkas, uid: p.uid, dibuat: TS() }),
    db().doc('marketingAkses/_aiBiaya').set({ rp: admin.firestore.FieldValue.increment(meta.rp), total: admin.firestore.FieldValue.increment(1) }, { merge: true }),
    ikRef ? ikRef.set({ aiPenyetuju: out }, { merge: true }) : null]);
  return out;
}
exports.buatAnalisaIklan = () => { const KEY = defineSecret('ANTHROPIC_API_KEY');
  return onCall({ secrets: [KEY], timeoutSeconds: 300 }, (req) => analisaIklan(req, KEY)); };


// ---------------------------------------------------------------- persetujuan iklan & biaya AI (owner 16 Des 2026)
// Iklan diajukan dari tab Buat Iklan → menunggu persetujuan SALAH SATU: Manajer Marketing atau Master.
// marketingIklan/{id} = { draf, ringkas, status: menunggu|disetujui|ditolak|dibatalkan, diajukanOleh/Nama/Pada, diputuskanOleh/Nama/Pada, catatan }
const iso = (v) => (v && v.toDate ? v.toDate().toISOString() : v || null);
const potong = (v, n) => String(v == null ? '' : v).slice(0, n);
// Video unggahan (owner 16 Des 2026): peramban mengunggah file langsung ke Firebase Storage lewat sesi unggah yang dibuat
// server (aturan Storage tidak perlu diubah). Saat disetujui, Meta mengambil video dari tautan bertoken lalu memprosesnya;
// file di Storage dihapus setelah iklan terpasang atau pengajuan ditolak/ditarik.
const VID_DIR = 'marketingIklanVideo/', VID_MAKS = 500 * 1048576, ASAL_OK = /^(https:\/\/(www\.)?omaopa\.fun|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const ember = () => admin.storage().bucket();
async function urlVideo(path) {
  const f = ember().file(path), [m] = await f.getMetadata();
  let tk = String(m.metadata?.firebaseStorageDownloadTokens || '').split(',')[0];
  if (!tk) { tk = require('crypto').randomUUID(); await f.setMetadata({ metadata: { firebaseStorageDownloadTokens: tk } }); }
  return `https://firebasestorage.googleapis.com/v0/b/${ember().name}/o/${encodeURIComponent(path)}?alt=media&token=${tk}`;
}
// Versi putar (owner 23 Des): video iPhone (HEVC) tidak tampil di banyak browser → functions-video menyimpan salinan H.264 di <path>.putar.mp4.
const urlPutar = async (path) => ((await ember().file(path + '.putar.mp4').exists())[0] ? urlVideo(path + '.putar.mp4') : '');
const hapusVideo = (path) => (path && String(path).startsWith(VID_DIR) ? Promise.all([path, path + '.putar.mp4'].map((x) => ember().file(x).delete().catch(() => null))) : null);
exports.mkIklan = onCall(async (req) => {
  const p = await pengguna(req), d = req.data || {}, aksi = String(d.aksi || 'hitung'), M = isPenyetuju(p);
  if (!isPembuat(p)) throw new HttpsError('permission-denied', 'Akun ini hanya bisa melihat.');
  const col = db().collection('marketingIklan'), butuhM = () => { if (!M) throw new HttpsError('permission-denied', 'Khusus Master & Manajer Marketing.'); };
  const keluar = (x) => { const { draf, ...v } = x.data(); return { id: x.id, ...v, diajukanPada: iso(v.diajukanPada), diputuskanPada: iso(v.diputuskanPada), pasangPada: iso(v.pasangPada) }; };
  // Lonceng notifikasi (owner 16 Des): marketingNotif/{uid}.baca = kapan lonceng terakhir dibuka.
  const notifRef = db().doc('marketingNotif/' + p.uid);
  const bacaSejak = async () => { const s = await notifRef.get(), t = s.get('baca'); return t && t.toDate ? t.toDate() : new Date(Date.now() - 7 * 864e5); };
  if (aksi === 'hitung') {   // notif: penyetuju → jumlah menunggu; pengaju → keputusan baru atas pengajuannya; bel = belum dibaca di lonceng
    const [a, b, sejak] = await Promise.all([M ? col.where('status', '==', 'menunggu').count().get() : null, col.where('diajukanOleh', '==', p.uid).where('kabarBaru', '==', true).get(), bacaSejak()]);
    let bel = b.docs.length;
    if (M) {   // hanya dokumen yang berubah sejak lonceng dibuka (biasanya 0–2 dokumen → murah)
      const [q1, q2] = await Promise.all([col.where('diajukanPada', '>', sejak).get(), col.where('diputuskanPada', '>', sejak).get()]);
      bel += q1.docs.filter((x) => x.get('diajukanOleh') !== p.uid).length + q2.docs.filter((x) => x.get('diputuskanOleh') !== p.uid && x.get('diajukanOleh') !== p.uid).length;
    }
    return { n: a ? a.data().count : 0, bel, kabar: b.docs.map((x) => ({ id: x.id, status: x.get('status'), oleh: x.get('diputuskanNama') || '', judul: x.get('ringkas')?.judul || '' })) };
  }
  if (aksi === 'notif') {   // isi lonceng: siapa mengajukan/memutuskan, kapan; membuka lonceng = semua dianggap terbaca
    const dari = new Date(Date.now() - 60 * 864e5), sejak = await bacaSejak();
    const [semua, milik] = await Promise.all([M ? col.where('diajukanPada', '>=', dari).orderBy('diajukanPada', 'desc').limit(60).get() : null, col.where('diajukanOleh', '==', p.uid).limit(60).get()]);
    const docs = new Map(); for (const x of [...(semua ? semua.docs : []), ...milik.docs]) docs.set(x.id, x);
    const ev = [];
    for (const x of docs.values()) {
      const v = x.data(), r = v.ringkas || {}, aju = v.diajukanPada?.toDate?.(), put = v.diputuskanPada?.toDate?.(), mine = v.diajukanOleh === p.uid;
      const dasar = { id: x.id, judul: r.judul || '', img: r.img || '', harian: r.harian || 0, hari: r.hari || 0, status: v.status || '', pengaju: v.diajukanNama || '', milikSaya: mine };
      if (M && aju && !mine) ev.push({ ...dasar, jenis: 'ajukan', oleh: v.diajukanNama || '', pada: aju.toISOString(), baru: aju > sejak });
      if (put && v.diputuskanOleh !== p.uid && (mine || M)) ev.push({ ...dasar, jenis: v.status, oleh: v.diputuskanNama || '', catatan: v.catatan || '', pada: put.toISOString(), baru: put > sejak || (mine && !!v.kabarBaru) });
    }
    ev.sort((a, b) => b.pada.localeCompare(a.pada));
    await Promise.all([notifRef.set({ baca: TS() }, { merge: true }), ...milik.docs.filter((x) => x.get('kabarBaru')).map((x) => x.ref.update({ kabarBaru: false }))]);
    return { list: ev.slice(0, 40) };
  }
  if (aksi === 'daftar') {   // Approval: semua (penyetuju); Pengajuan: milik sendiri
    const [semua, milik] = await Promise.all([M ? col.orderBy('diajukanPada', 'desc').limit(40).get() : null, col.where('diajukanOleh', '==', p.uid).limit(60).get()]);
    const urut = (a) => a.sort((x, y) => String(y.diajukanPada).localeCompare(String(x.diajukanPada)));
    return { approval: semua ? semua.docs.map(keluar) : null, milik: urut(milik.docs.map(keluar)) };
  }
  if (aksi === 'draf') {   // ambil draf lengkap untuk diperbaiki & diajukan ulang
    const s = await col.doc(potong(d.id, 60) || '-').get(); if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
    if (s.get('diajukanOleh') !== p.uid && !M) throw new HttpsError('permission-denied', 'Bukan pengajuan Anda.');
    return { draf: s.get('draf') || null };
  }
  if (aksi === 'lihat') {   // pengaju membuka tab Pengajuan → kabar dianggap terbaca
    const s = await col.where('diajukanOleh', '==', p.uid).where('kabarBaru', '==', true).get();
    await Promise.all(s.docs.map((x) => x.ref.update({ kabarBaru: false }))); return { ok: true };
  }
  // Draf tersimpan (owner 16 Des 2026): banyak draf per akun di marketingIklanDraf, bisa dibuka lagi dari HP/laptop mana pun.
  // File video/gambar baru ikut tersimpan di Storage (draf.file.path, folder video akun itu) — ikut terhapus bila draf dihapus/diganti.
  const drafCol = db().collection('marketingIklanDraf');
  const fileDraf = (draf) => { const fp = String(draf?.file?.path || ''); return fp.startsWith(VID_DIR + p.uid + '/') ? fp : ''; };
  const drafMilik = async (id) => { const r = drafCol.doc(potong(id, 60) || '-'), s = await r.get(); if (!s.exists || s.get('pemilik') !== p.uid) throw new HttpsError('not-found', 'Draf tidak ditemukan.'); return [r, s]; };
  // Draf tim (owner 16 Des): draf semua pembuat iklan (Master, Manajer Marketing, tim marketing ber-hak draf) saling terlihat —
  // hanya bisa DILIHAT & disalin; mengubah/menghapus tetap khusus pemiliknya (drafMilik). Tim Outlet/Pemantau tidak sampai sini (isPembuat).
  if (aksi === 'drafDaftar') {
    const [q, t] = await Promise.all([drafCol.where('pemilik', '==', p.uid).limit(60).get(), drafCol.orderBy('diubah', 'desc').limit(100).get()]);
    const urut = (a) => a.sort((x, y) => String(y.diubah).localeCompare(String(x.diubah)));
    return { list: urut(q.docs.map((x) => ({ id: x.id, ringkas: x.get('ringkas') || {}, diubah: iso(x.get('diubah')) }))),
      tim: urut(t.docs.filter((x) => x.get('pemilik') !== p.uid).map((x) => ({ id: x.id, nama: x.get('nama') || 'Anggota tim', ringkas: x.get('ringkas') || {}, diubah: iso(x.get('diubah')) }))) };
  }
  if (aksi === 'drafLihat') {   // lihat draf anggota tim (baca saja)
    const s = await drafCol.doc(potong(d.id, 60) || '-').get(); if (!s.exists) throw new HttpsError('not-found', 'Draf tidak ditemukan — mungkin sudah diajukan atau dihapus pembuatnya.');
    const draf = s.get('draf') || null, fp = String(draf?.file?.path || '');
    if (fp.startsWith(VID_DIR)) { const ada = (await ember().file(fp).exists())[0]; if (ada) { draf.file.url = await urlVideo(fp); draf.file.urlPutar = await urlPutar(fp); } else delete draf.file; }
    return { draf, nama: s.get('nama') || '', milik: s.get('pemilik') === p.uid };
  }
  if (aksi === 'drafSimpan') {
    const draf = d.draf && typeof d.draf === 'object' ? d.draf : null;
    if (!draf || JSON.stringify(draf).length > 40000) throw new HttpsError('invalid-argument', 'Draf tidak valid.');
    const r = d.ringkas || {}, ringkas = { judul: potong(r.judul, 120), materi: potong(r.materi, 40), tujuan: potong(r.tujuan, 40), img: potong(r.img, 1500), target: potong(r.target, 200),
      harian: Math.max(0, Math.round(Number(r.harian) || 0)), hari: Math.max(0, Math.round(Number(r.hari) || 0)) };
    if (draf.file) { const fp = fileDraf(draf); if (!fp) delete draf.file; else draf.file = { path: fp, name: potong(draf.file.name, 200), size: Math.round(Number(draf.file.size) || 0), type: potong(draf.file.type, 40) }; }
    const isi = { draf, ringkas, diubah: TS() };
    if (d.id) { const [ref, lama] = await drafMilik(d.id); await ref.update(isi);
      const fl = fileDraf(lama.get('draf')); if (fl && fl !== fileDraf(draf)) await hapusVideo(fl);   // file lama diganti
      return { ok: true, id: ref.id }; }
    const n = (await drafCol.where('pemilik', '==', p.uid).count().get()).data().count;
    if (n >= 50) throw new HttpsError('resource-exhausted', 'Maksimal 50 draf per akun. Hapus draf lama dulu.');
    const ref = await drafCol.add({ ...isi, pemilik: p.uid, nama: p.nama || '', dibuat: TS() });
    return { ok: true, id: ref.id };
  }
  if (aksi === 'drafBuka') { const [, s] = await drafMilik(d.id), draf = s.get('draf') || null, fp = fileDraf(draf);
    if (fp) { const ada = (await ember().file(fp).exists())[0]; if (ada) draf.file.url = await urlVideo(fp); else delete draf.file; }
    return { draf }; }
  if (aksi === 'drafHapus') { const [ref, s] = await drafMilik(d.id); await ref.delete(); await hapusVideo(fileDraf(s.get('draf'))); return { ok: true }; }
  if (aksi === 'unggahVideo') {   // sesi unggah langsung ke Storage (hanya dari halaman Marketing)
    const EXT = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };   // gambar: hanya untuk draf
    const ukuran = Math.round(Number(d.ukuran) || 0), tipe = EXT[String(d.tipe)] ? String(d.tipe) : 'video/mp4', gbr = tipe.startsWith('image/');
    if (!ukuran || ukuran > (gbr ? 30 * 1048576 : VID_MAKS)) throw new HttpsError('invalid-argument', gbr ? 'Ukuran gambar maksimal 30 MB.' : 'Ukuran video maksimal 500 MB.');
    const asal = String(req.rawRequest?.headers?.origin || '');
    if (!ASAL_OK.test(asal)) throw new HttpsError('permission-denied', 'Video hanya bisa diunggah dari halaman Marketing.');
    const path = `${VID_DIR}${p.uid}/${Date.now()}.${EXT[tipe]}`;
    const [url] = await ember().file(path).createResumableUpload({ origin: asal, metadata: { contentType: tipe } });
    return { url, path };
  }
  if (aksi === 'ajukan') {
    const draf = d.draf && typeof d.draf === 'object' ? d.draf : null, raw = JSON.stringify(draf || '');
    if (!draf || raw.length > 40000) throw new HttpsError('invalid-argument', 'Draf iklan tidak valid.');
    if (draf.pasang?.video) {   // video harus sudah terunggah oleh akun ini
      const vp = String(draf.pasang.videoPath || ''), f = ember().file(vp);
      if (!vp.startsWith(VID_DIR + p.uid + '/') || !(await f.exists())[0]) throw new HttpsError('failed-precondition', 'Video belum terunggah. Klik Ajukan sekali lagi.');
      const [m] = await f.getMetadata(); if (Number(m.size) > VID_MAKS) { await hapusVideo(vp); throw new HttpsError('invalid-argument', 'Ukuran video maksimal 500 MB.'); }
    }
    const r = d.ringkas || {}, ringkas = { judul: potong(r.judul, 120), teks: potong(r.teks, 1200), tujuan: potong(r.tujuan, 40), materi: potong(r.materi, 40), img: potong(r.img, 1500), target: potong(r.target, 300),
      harian: Math.max(0, Math.round(Number(r.harian) || 0)), hari: Math.max(0, Math.round(Number(r.hari) || 0)), mulai: potong(r.mulai, 10), cta: potong(r.cta, 30), usia: potong(r.usia, 20) };
    const ai = d.ai && typeof d.ai === 'object' && JSON.stringify(d.ai).length < 20000 ? d.ai : null;
    const drafAI = d.drafAI && typeof d.drafAI === 'object' && JSON.stringify(d.drafAI).length < 10000 ? d.drafAI : null;
    if (d.drafId) await drafCol.doc(potong(d.drafId, 60)).get().then(async (x) => { if (!x.exists || x.get('pemilik') !== p.uid) return;
      await x.ref.delete(); const fp = fileDraf(x.get('draf')); if (fp && fp !== String(draf.pasang?.videoPath || '')) await hapusVideo(fp); }).catch(() => null);   // draf yang diajukan tidak perlu disimpan lagi
    const ref = await col.add({ draf, drafAI, ringkas, aiPengaju: ai, status: 'menunggu', kabarBaru: false, diajukanOleh: p.uid, diajukanNama: p.nama || (p.master ? 'Master' : 'Marketing'), diajukanPada: TS() });
    // Simpan gambar materi (maks ±700 KB) supaya AI di Approval melihat gambar yang sama walau tautan IG sudah kedaluwarsa.
    const gb = await ambilGambarList(d.gambar || { url: ringkas.img }, 950000, 950000);
    if (gb.length) await db().doc('marketingIklanGambar/' + ref.id).set({ list: gb, dibuat: TS() });
    // Perbaikan iklan yang sudah disetujui tapi gagal/belum terpasang: pengajuan lama ditutup (diganti), yang baru menunggu persetujuan lagi.
    if (d.ganti) { const old = col.doc(potong(d.ganti, 60)); await db().runTransaction(async (t) => { const o = await t.get(old); if (!o.exists || o.get('status') !== 'disetujui' || o.get('meta')?.status === 'terpasang') return;
      if (o.get('diajukanOleh') !== p.uid && !M) return;
      t.update(old, { status: 'diganti', digantiOleh: ref.id, catatan: potong('Diperbaiki & diajukan ulang oleh ' + (p.nama || 'tim'), 300) }); }).catch((e) => console.warn('ganti pengajuan', e.message)); }
    return { ok: true, id: ref.id, gambar: gb.length };
  }
  if (aksi === 'setujui' || aksi === 'tolak' || aksi === 'batal') {
    if (aksi !== 'batal') butuhM();
    const ref = col.doc(potong(d.id, 60) || '-');
    const r = await db().runTransaction(async (t) => {
      const s = await t.get(ref); if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
      if (s.get('status') !== 'menunggu') throw new HttpsError('failed-precondition', 'Pengajuan ini sudah diputuskan oleh ' + (s.get('diputuskanNama') || 'akun lain') + '.');
      if (aksi === 'batal' && s.get('diajukanOleh') !== p.uid && !p.master) throw new HttpsError('permission-denied', 'Hanya pengaju atau Master yang bisa menarik pengajuan.');
      const status = { setujui: 'disetujui', tolak: 'ditolak', batal: 'dibatalkan' }[aksi];
      t.update(ref, { status, catatan: potong(d.catatan, 300), kabarBaru: aksi !== 'batal' && s.get('diajukanOleh') !== p.uid, diputuskanOleh: p.uid, diputuskanNama: p.nama || (p.master ? 'Master' : 'Manajer'), diputuskanPada: TS() });
      return { ok: true, status, vp: s.get('draf')?.pasang?.videoPath || '' };
    });
    if (r.status !== 'disetujui') await hapusVideo(r.vp);
    return { ok: true, status: r.status };
  }
  if (aksi === 'biayaRinci') {   // isi lengkap jawaban AI untuk satu baris riwayat (dibuka saat diketuk, supaya daftar tetap ringan)
    butuhM();
    const s = await db().doc('marketingAI/' + (potong(d.id, 100) || '-')).get(); if (!s.exists) throw new HttpsError('not-found', 'Analisa tidak ditemukan.');
    return { hasil: { ...(s.get('hasil') || {}), meta: s.get('meta') || null }, ringkas: s.get('ringkas') || null };
  }
  if (aksi === 'biaya') {   // riwayat analisa AI 12 bulan terakhir (hanya yang benar-benar dibayar)
    butuhM();
    const dari = new Date(Date.now() - 365 * 864e5);
    const [s, k] = await Promise.all([db().collection('marketingAI').where('dibuat', '>=', dari).orderBy('dibuat', 'desc').limit(500).get(), db().doc('marketingAkses/_aiPakai').get()]);
    const per = k.get('tgl') === tglWIB() ? k.get('per') || {} : {};
    return { list: s.docs.map((x) => { const v = x.data(), h = v.hasil || {}; return { id: x.id, pada: iso(v.dibuat), oleh: v.meta?.oleh || '', peran: v.meta?.peran || 'pengaju', rp: v.meta?.rp || 0, masuk: v.meta?.masuk || 0, keluar: v.meta?.keluar || 0,
      model: v.meta?.model || '', skor: h.skor ?? null, keputusan: h.keputusan || '', ringkasan: potong(h.ringkasan, 240), ringkas: v.ringkas || null }; }),
      hariIni: Object.values(per).reduce((a, b) => a + (Number(b) || 0), 0) };
  }
  throw new HttpsError('invalid-argument', 'Aksi tidak dikenal.');
});

// ---------------------------------------------------------------- pasang iklan ke Meta (owner 16 Des 2026)
// Setelah Manajer/Master menyetujui, iklan langsung dibuat di Meta: kampanye → ad set (titik outlet + radius,
// usia, gender, penempatan, budget, jadwal) → iklan (boost postingan IG, gambar unggahan, atau video unggahan).
// Konfigurasi meniru iklan lama yang berhasil di akun OmaOpaCakery JATENG (boost ON_POST, klik-ke-WhatsApp, klik link).
// Status awal mengikuti Pengaturan › iklanLangsung (0 = dijeda dulu, 1 = langsung aktif); Meta tetap meninjau.
// Rahasia META_ADS_TOKEN = token System User dengan izin ads_management (diisi pemilik sendiri).
const META_V = 'v23.0', META_AKUN = 'act_865821572510746', META_PAGE = '906965012500548', META_IG = '17841460918414382', META_WA = '6285315004300';
const META_MAPS = 'https://www.google.com/maps/search/Oma+Opa+Cakery';
const CTA_META = { 'Pesan sekarang': 'ORDER_NOW', 'Selengkapnya': 'LEARN_MORE', 'Petunjuk arah': 'LEARN_MORE', 'Hubungi kami': 'CONTACT_US', 'Kirim pesan': 'LEARN_MORE' };
const TUJUAN_META = {
  jangkauan: { objective: 'OUTCOME_AWARENESS', opt: 'REACH', promo: () => ({ page_id: META_PAGE }) },
  kunjungan: { objective: 'OUTCOME_TRAFFIC', opt: 'LINK_CLICKS', dest: 'WEBSITE' },
  pesan: { objective: 'OUTCOME_ENGAGEMENT', opt: 'CONVERSATIONS', dest: 'WHATSAPP', promo: () => ({ page_id: META_PAGE, whatsapp_phone_number: META_WA }) },
};
const RADIUS_MAKS = 15;
async function graph(tok, path, params = {}, method = 'GET', ms = 0) {
  if (!tok || tok.length < 40) { const e = new Error('Token pemasangan iklan belum diisi.'); e.meta = { code: 'token' }; throw e; }
  const u = new URL(`https://graph.facebook.com/${META_V}/${path}`), body = new URLSearchParams(), tgt = method === 'GET' ? u.searchParams : body;
  for (const [k, v] of Object.entries(params)) if (v != null) tgt.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  tgt.set('access_token', tok);
  const r = await fetch(u, method === 'GET' ? { signal: AbortSignal.timeout(ms || 30000) } : { method, body, signal: AbortSignal.timeout(ms || 90000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) { const x = j.error || {}, e = new Error(x.error_user_msg || x.message || 'Meta menolak (HTTP ' + r.status + ')'); e.meta = { code: x.code || r.status, sub: x.error_subcode || null, judul: x.error_user_title || '' }; throw e; }
  return j;
}
// Pesan Meta → bahasa sehari-hari (pesan asli tetap disimpan untuk diperiksa).
const pesanMeta = (e) => {
  const c = e?.meta?.code;
  if (c === 'token' || c === 190) return 'Token pemasangan iklan belum diisi atau sudah tidak berlaku. Master perlu mengisi token Meta baru (izin ads_management).';
  if (c === 10 || c === 200 || c === 294) return 'Token Meta belum punya izin membuat iklan di akun ini (perlu ads_management + akses akun iklan & Page untuk System User).';
  return String(e?.message || 'Meta menolak permintaan.').slice(0, 400);
};
const tglMeta = (tgl, plusHari = 0) => { const d = new Date(tgl + 'T00:00:00+07:00'); d.setUTCDate(d.getUTCDate() + plusHari); return d; };
// Spesifikasi pemasangan dari formulir (draf.pasang) → dibersihkan & dibatasi di server, tidak dipercaya mentah.
function bersihPasang(s, atur) {
  if (!s || typeof s !== 'object') throw new HttpsError('failed-precondition', 'Pengajuan ini dibuat sebelum pemasangan otomatis ada. Buka Pengajuan → Perbaiki, lalu ajukan ulang.');
  const t = TUJUAN_META[s.tujuan] ? s.tujuan : null; if (!t) throw new HttpsError('invalid-argument', 'Tujuan iklan tidak dikenal.');
  const lok = (Array.isArray(s.lokasi) ? s.lokasi : []).slice(0, 80).map((l) => ({ n: potong(l.n, 60), lat: Number(l.lat), lng: Number(l.lng), maps: potong(l.maps, 300) }))
    .filter((l) => l.lat > -9.5 && l.lat < -5 && l.lng > 105 && l.lng < 116);
  if (!lok.length) throw new HttpsError('invalid-argument', 'Lokasi outlet sasaran tidak ditemukan.');
  const harian = Math.round(Number(s.harian) || 0), hari = Math.max(1, Math.min(90, Math.round(Number(s.hari) || 0)));
  if (harian < 10000) throw new HttpsError('invalid-argument', 'Budget harian terlalu kecil.');
  if (harian > atur.iklanHarianMaks) throw new HttpsError('failed-precondition', `Budget harian melebihi batas Pengaturan (Rp${atur.iklanHarianMaks.toLocaleString('id-ID')}).`);
  const src = s.src === 'file' ? 'file' : 'ig';
  if (src === 'ig' && !/^\d{6,30}$/.test(String(s.media || ''))) throw new HttpsError('invalid-argument', 'Postingan IG tidak dikenali.');
  const video = src === 'file' && !!s.video, videoPath = video && String(s.videoPath || '').startsWith(VID_DIR) ? String(s.videoPath) : '';
  if (video && !videoPath) throw new HttpsError('failed-precondition', 'Video tidak ikut tersimpan di pengajuan ini (dibuat sebelum fitur unggah video). Buka Pengajuan → Perbaiki, pilih videonya lagi, lalu ajukan ulang.');
  return { src, media: String(s.media || ''), video, videoPath, tujuan: t, cta: CTA_META[s.cta] ? s.cta : 'Selengkapnya', teks: potong(s.teks, 2000), judul: potong(s.judul, 40),
    lokasi: lok, radius: Math.max(1, Math.min(RADIUS_MAKS, Math.round(Number(s.radius) || 5))), u1: Math.max(18, Math.min(65, Math.round(Number(s.u1) || 18))),
    u2: Math.max(18, Math.min(65, Math.round(Number(s.u2) || 65))), gender: ['perempuan', 'laki'].includes(s.gender) ? s.gender : 'semua', platform: s.platform === 'igfb' ? 'igfb' : 'ig',
    harian, hari, mulai: /^\d{4}-\d{2}-\d{2}$/.test(String(s.mulai || '')) ? s.mulai : hariWIB(), judulIklan: potong(s.nama, 60) };
}
async function pasangKeMeta(tok, id, s, aktif, gambar, video) {
  const T = TUJUAN_META[s.tujuan], status = aktif ? 'ACTIVE' : 'PAUSED', nama = `${s.judulIklan || 'Iklan'} · ${s.mulai} · web`.slice(0, 120);
  const link = s.lokasi.length === 1 && s.lokasi[0].maps ? s.lokasi[0].maps : META_MAPS;
  const mulai = s.mulai <= hariWIB() ? new Date(Date.now() + 5 * 60e3) : tglMeta(s.mulai);
  const selesai = new Date(Math.max(tglMeta(s.mulai, s.hari).getTime(), mulai.getTime() + 25 * 3600e3));   // Meta: minimal ±24 jam tayang
  const ids = {};
  try {
    ids.kampanye = (await graph(tok, META_AKUN + '/campaigns', { name: nama, objective: T.objective, status, special_ad_categories: [], is_adset_budget_sharing_enabled: false }, 'POST')).id;
    const targeting = { geo_locations: { custom_locations: s.lokasi.map((l) => ({ latitude: l.lat, longitude: l.lng, radius: s.radius, distance_unit: 'kilometer' })), location_types: ['home', 'recent'] },
      age_min: s.u1, age_max: s.u2, publisher_platforms: s.platform === 'igfb' ? ['instagram', 'facebook'] : ['instagram'], targeting_automation: { advantage_audience: 0 } };
    if (s.gender !== 'semua') targeting.genders = [s.gender === 'laki' ? 1 : 2];
    ids.adset = (await graph(tok, META_AKUN + '/adsets', { name: nama, campaign_id: ids.kampanye, daily_budget: String(s.harian), billing_event: 'IMPRESSIONS', optimization_goal: T.opt,
      bid_strategy: 'LOWEST_COST_WITHOUT_CAP', destination_type: T.dest, promoted_object: T.promo ? T.promo() : null, start_time: mulai.toISOString(), end_time: selesai.toISOString(), targeting, status }, 'POST')).id;
    // Klik-ke-WhatsApp: Meta mewajibkan link api.whatsapp.com di tombol (bug 18 Des: tanpa link → "Kolom link wajib"), sama seperti iklan Ads Manager yang berhasil.
    const cta = s.tujuan === 'pesan' ? { type: s.cta === 'Pesan sekarang' ? 'ORDER_NOW' : 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP', link: 'https://api.whatsapp.com/send' } } : s.tujuan === 'kunjungan' ? { type: CTA_META[s.cta], value: { link } } : null;
    let kreatif;
    if (s.src === 'ig') kreatif = { name: nama, object_id: META_PAGE, instagram_user_id: META_IG, source_instagram_media_id: s.media, call_to_action: cta };
    else if (s.video) {
      if (!video?.id) throw new Error('Video belum siap di Meta.');
      kreatif = { name: nama, object_story_spec: { page_id: META_PAGE, instagram_user_id: META_IG, video_data: { video_id: video.id, image_url: video.thumb || undefined, message: s.teks,
        title: s.judul || undefined, call_to_action: cta || { type: 'LEARN_MORE', value: { link } } } } };
    } else {
      if (!gambar) throw new Error('Gambar materi tidak ditemukan di pengajuan ini.');
      const im = await graph(tok, META_AKUN + '/adimages', { bytes: gambar }, 'POST'), hash = Object.values(im.images || {})[0]?.hash;
      if (!hash) throw new Error('Gambar gagal diunggah ke Meta.');
      kreatif = { name: nama, object_story_spec: { page_id: META_PAGE, instagram_user_id: META_IG, link_data: { image_hash: hash, message: s.teks, name: s.judul || undefined,
        link: s.tujuan === 'pesan' ? 'https://api.whatsapp.com/send' : link, call_to_action: cta || { type: 'LEARN_MORE', value: { link } } } } };
    }
    ids.kreatif = (await graph(tok, META_AKUN + '/adcreatives', kreatif, 'POST')).id;
    ids.iklan = (await graph(tok, META_AKUN + '/ads', { name: nama, adset_id: ids.adset, creative: { creative_id: ids.kreatif }, status }, 'POST')).id;
    return ids;
  } catch (e) {
    // Bersihkan potongan yang sudah terbuat supaya Ads Manager tidak penuh kampanye kosong (kampanye dihapus = isinya ikut terhapus).
    if (ids.kampanye) await graph(tok, ids.kampanye, {}, 'DELETE').catch(() => null);
    e.ids = ids; throw e;
  }
}
// Materi pengajuan untuk dilihat sebelum memutuskan (owner 21 Des): video unggahan (tautan Storage bertoken), video/foto
// postingan IG (tautan segar dari Meta — yang tersimpan cepat kedaluwarsa), atau gambar unggahan. Hanya penyetuju & pengajunya.
async function materiIklan(p, d, tok) {
  const id = potong(d.id, 60) || '-', s = await db().doc('marketingIklan/' + id).get();
  if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
  if (!isPenyetuju(p) && s.get('diajukanOleh') !== p.uid) throw new HttpsError('permission-denied', 'Bukan pengajuan Anda.');
  const ps = s.get('draf')?.pasang || {}, r = s.get('ringkas') || {};
  const simpan = async () => { const g = (await db().doc('marketingIklanGambar/' + id).get()).get('list') || []; return g[0]?.data ? `data:${g[0].type};base64,${g[0].data}` : ''; };
  if (ps.src === 'file' && ps.video) {
    const vp = String(ps.videoPath || ''), poster = await simpan();
    if (vp.startsWith(VID_DIR) && (await ember().file(vp).exists())[0]) { const pu = await urlPutar(vp), asli = await urlVideo(vp); return { jenis: 'video', url: pu || asli, asli, siap: !!pu, poster }; }
    // Sudah terpasang: salinan di Storage dihapus, videonya ada di Meta.
    const mv = s.get('meta')?.video; if (mv) { const v = await graph(tok, String(mv), { fields: 'source,picture' }).catch(() => ({})); if (v.source) return { jenis: 'video', url: v.source, poster: poster || v.picture || '' }; }
    return { jenis: 'hilang', poster };
  }
  if (ps.src !== 'file' && /^\d{6,30}$/.test(String(ps.media || ''))) {
    const v = await graph(tok, ps.media, { fields: 'media_type,media_url,thumbnail_url,permalink' }).catch((e) => { console.warn('materi IG', e.message); return {}; });
    if (v.media_type === 'VIDEO' && v.media_url) return { jenis: 'video', url: v.media_url, poster: v.thumbnail_url || '', ig: v.permalink || '' };
    if (v.media_url || v.permalink) return { jenis: v.media_type === 'VIDEO' ? 'hilang' : 'gambar', url: v.media_url || '', poster: v.thumbnail_url || '', ig: v.permalink || '' };
  }
  const g = await simpan() || r.img || ''; return g ? { jenis: 'gambar', url: g } : { jenis: 'hilang' };
}
// Materi iklan yang sudah ada di Meta (rincian Iklan aktif / Semua materi iklan, owner 23 Des): video dari postingan IG iklan itu,
// atau dari video akun iklan. Boleh dilihat semua yang bisa membuka tab Iklan Meta; tautannya sementara jadi diambil saat diputar.
async function materiIklanMeta(p, d, tok) {
  if (!p.master && !(p.jenis?.tabs || []).some((t) => ['iklan', 'aktif'].includes(t))) throw new HttpsError('permission-denied', 'Akun ini tidak bisa membuka Iklan Meta.');
  const id = String(d.iklan || ''); if (!/^\d{6,30}$/.test(id)) throw new HttpsError('invalid-argument', 'Iklan tidak dikenali.');
  const cr = (await graph(tok, id, { fields: 'creative{video_id,object_story_spec,source_instagram_media_id,effective_instagram_media_id,image_url,thumbnail_url}' }).catch((e) => { console.warn('materi iklan', e.message); throw new HttpsError('unavailable', 'Meta belum memberi materi iklan ini. Coba lagi sebentar.'); })).creative || {};
  const poster = cr.image_url || cr.object_story_spec?.video_data?.image_url || '', im = cr.source_instagram_media_id || cr.effective_instagram_media_id, vid = cr.video_id || cr.object_story_spec?.video_data?.video_id;
  const [m, v] = await Promise.all([im ? graph(tok, im, { fields: 'media_type,media_url,thumbnail_url' }).catch(() => ({})) : {}, vid ? graph(tok, vid, { fields: 'source,picture' }).catch(() => ({})) : {}]);
  if (m.media_type === 'VIDEO' && m.media_url) return { jenis: 'video', url: m.media_url, poster: m.thumbnail_url || poster };
  if (v.source) return { jenis: 'video', url: v.source, poster: poster || v.picture || '' };
  return { jenis: 'hilang', poster: poster || m.thumbnail_url || cr.thumbnail_url || '' };
}
async function pasang(req, KEY) {
  const p = await pengguna(req), d = req.data || {}, aksi = String(d.aksi || '');
  const tok = String(KEY.value() || '').trim();
  if (aksi === 'arsip') {   // daftar iklan diarsipkan (owner 18 Des) — boleh dilihat semua yang bisa membuka tab Iklan Meta
    if (!p.master && !(p.jenis?.tabs || []).includes('iklan')) throw new HttpsError('permission-denied', 'Akun ini tidak bisa membuka Iklan Meta.');
    return daftarArsip(tok);
  }
  if (aksi === 'materi') return materiIklan(p, d, tok);
  if (aksi === 'materiIklan') return materiIklanMeta(p, d, tok);
  if (!isPenyetuju(p)) throw new HttpsError('permission-denied', 'Khusus Master & Manajer Marketing.');
  if (aksi === 'pulihkan') return pulihkanArsip(p, d, tok);
  if (aksi === 'cek') {   // status sambungan: izin token, akun iklan, Page, IG
    const L = [], ok = (k, v, ket) => L.push({ k, ok: !!v, ket });
    try {
      const pm = await graph(tok, 'me/permissions'), g = new Set((pm.data || []).filter((x) => x.status === 'granted').map((x) => x.permission));
      ok('Token terisi', true, ''); ok('Izin membuat iklan (ads_management)', g.has('ads_management'), g.has('ads_management') ? '' : 'Tambahkan izin ads_management saat membuat token System User.');
      const a = await graph(tok, META_AKUN, { fields: 'name,account_status,currency' }).catch((e) => ({ err: e.message }));
      ok('Akun iklan ' + (a.name || META_AKUN), a.account_status === 1, a.err ? 'Tidak bisa dibuka: berikan akses akun iklan ke System User.' : a.account_status !== 1 ? 'Akun iklan tidak aktif (status ' + a.account_status + ').' : a.currency);
      const pg = await graph(tok, 'me/accounts', { fields: 'id,name,tasks', limit: 100 }).catch(() => ({ data: [] })), pj = (pg.data || []).find((x) => x.id === META_PAGE);
      const bisa = pj && (pj.tasks || []).some((t) => ['ADVERTISE', 'MANAGE', 'CREATE_CONTENT'].includes(t));
      ok('Page ' + (pj?.name || META_PAGE), bisa, pj ? (bisa ? '' : 'System User hanya punya akses ' + (pj.tasks || []).join(', ') + ' — perlu akses Iklan (Advertise).') : 'Page belum dihubungkan ke System User.');
    } catch (e) { ok('Token terisi', false, pesanMeta(e)); }
    return { list: L, siap: L.length > 2 && L.every((x) => x.ok) };
  }
  const ref = db().collection('marketingIklan').doc(potong(d.id, 60) || '-');
  if (aksi === 'pasang') {
    const atur = await bacaAtur();
    const snap = await db().runTransaction(async (t) => {   // kunci: satu pengajuan hanya dipasang sekali
      const s = await t.get(ref); if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
      if (s.get('status') !== 'disetujui') throw new HttpsError('failed-precondition', 'Iklan harus disetujui dulu.');
      const m = s.get('meta') || {};
      if (m.status === 'terpasang') throw new HttpsError('already-exists', 'Iklan ini sudah terpasang di Meta.');
      if (m.status === 'memasang' && Date.now() - Date.parse(m.mulai || 0) < 9 * 60e3) throw new HttpsError('aborted', 'Sedang dipasang — tunggu sebentar.');
      t.update(ref, { meta: { status: 'memasang', mulai: new Date().toISOString(), oleh: p.uid, nama: p.nama || '', video: m.video || null } });
      return s;
    });
    const t0 = Date.now(); let vidId = (snap.get('meta') || {}).video || '';
    try {
      const s = bersihPasang((snap.get('draf') || {}).pasang, atur);
      // Batas bulanan: semua iklan yang dipasang dari web bulan ini (budget harian × hari).
      const bln = hariWIB().slice(0, 7), awal = tglMeta(bln + '-01'), q = await db().collection('marketingIklan').where('pasangPada', '>=', awal).get();
      const terpakai = q.docs.filter((x) => x.id !== ref.id && x.get('meta')?.status === 'terpasang').reduce((a, x) => a + (Number(x.get('meta')?.total) || 0), 0) + await terpakaiPulih(awal), total = s.harian * s.hari;
      if (terpakai + total > atur.iklanBulananMaks) throw new HttpsError('failed-precondition', `Melebihi batas iklan baru bulan ini: sudah Rp${terpakai.toLocaleString('id-ID')} + iklan ini Rp${total.toLocaleString('id-ID')} > batas Rp${atur.iklanBulananMaks.toLocaleString('id-ID')} (Pengaturan).`);
      let gambar = null;
      if (s.src === 'file' && !s.video) { const g = await db().doc('marketingIklanGambar/' + ref.id).get(); gambar = (g.get('list') || [])[0]?.data || null; }
      let video = null;
      if (s.video) {   // video unggahan: Meta mengambil file dari Storage lalu memprosesnya (biasanya 1–5 menit)
        if (!vidId) {
          vidId = (await graph(tok, META_AKUN + '/advideos', { file_url: await urlVideo(s.videoPath), name: `${s.judulIklan || 'Video iklan'} · web`.slice(0, 120) }, 'POST', 240000)).id;
          await ref.update({ 'meta.video': vidId });
        }
        let st = '';
        while (Date.now() - t0 < 450e3) {
          const v = await graph(tok, vidId, { fields: 'status' }); st = v.status?.video_status || '';
          if (st === 'ready' || st === 'error') break;
          await new Promise((r) => setTimeout(r, 8000));
        }
        if (st === 'error') { vidId = ''; throw new Error('Meta gagal memproses video ini. Coba ekspor ulang sebagai MP4 (H.264), lalu ajukan ulang.'); }
        if (st !== 'ready') {
          const pesan = 'Meta masih memproses video. Klik "Lanjutkan pemasangan" beberapa menit lagi.';
          await ref.update({ meta: { status: 'memproses', video: vidId, pesan, pada: new Date().toISOString(), oleh: p.uid, nama: p.nama || '' } });
          return { ok: false, proses: true, pesan };
        }
        const th = await graph(tok, vidId + '/thumbnails').catch(() => ({ data: [] })), tb = (th.data || []).find((x) => x.is_preferred) || (th.data || [])[0];
        video = { id: vidId, thumb: tb?.uri || '' };
      }
      const aktif = Number(atur.iklanLangsung) === 1, ids = await pasangKeMeta(tok, ref.id, s, aktif, gambar, video);
      const meta = { status: 'terpasang', mode: aktif ? 'ACTIVE' : 'PAUSED', ...ids, video: vidId || null, akun: META_AKUN, total, pada: new Date().toISOString(), oleh: p.uid, nama: p.nama || '' };
      await ref.update({ meta, pasangPada: TS() });
      if (s.videoPath) await hapusVideo(s.videoPath);   // Meta sudah menyimpan salinannya
      return { ok: true, meta };
    } catch (e) {
      const pesan = e instanceof HttpsError ? e.message : pesanMeta(e);
      console.warn('pasang iklan', ref.id, e.message, JSON.stringify(e.meta || {}));
      await ref.update({ meta: { status: 'gagal', pesan, asli: potong(e.message, 500), pada: new Date().toISOString(), oleh: p.uid, nama: p.nama || '', video: vidId || null } });
      return { ok: false, pesan };
    }
  }
  if (aksi === 'jeda' || aksi === 'aktifkan') {
    const s = await ref.get(), m = s.get('meta') || {};
    if (m.status !== 'terpasang' || !m.kampanye) throw new HttpsError('failed-precondition', m.status === 'diarsipkan' ? 'Kampanye iklan ini sudah diarsipkan/dihapus di Meta — pasang ulang dari web.' : 'Iklan ini belum terpasang di Meta.');
    // Kampanye yang diarsipkan/dihapus di Ads Manager tidak bisa diaktifkan lagi (aturan Meta, owner 18 Des) →
    // tandai 'diarsipkan' supaya web menawarkan Pasang ulang (kampanye baru), bukan tombol Aktifkan yang pasti gagal.
    const pesan = await tandaiArsip(tok, ref, m);
    if (pesan) return { ok: false, arsip: true, pesan: pesan + ' Klik "Pasang ulang di Meta" untuk membuat kampanye baru dengan materi & sasaran yang sama.' };
    try {
      if (aksi === 'jeda') await graph(tok, m.kampanye, { status: 'PAUSED' }, 'POST');
      else for (const x of [m.iklan, m.adset, m.kampanye]) await graph(tok, x, { status: 'ACTIVE' }, 'POST');
    } catch (e) { throw new HttpsError('failed-precondition', pesanMeta(e)); }
    const mode = aksi === 'jeda' ? 'PAUSED' : 'ACTIVE';
    await ref.update({ 'meta.mode': mode, 'meta.ubah': { pada: new Date().toISOString(), oleh: p.nama || '', mode } });
    return { ok: true, mode };
  }
  throw new HttpsError('invalid-argument', 'Aksi tidak dikenal.');
}
// ---------- Iklan diarsipkan (owner 18 Des 2026) ----------
// Meta tidak bisa "mengeluarkan dari arsip": kampanye terarsip hanya bisa diganti nama/dihapus, dan fitur duplikat Meta
// menyalinnya jadi kampanye KOSONG (iklan terarsip tidak ikut). Maka "Pulihkan" = membangun ulang dari data arsip:
// kampanye baru (budget di tingkat kampanye) + set iklan dengan sasaran/optimasi yang sama + iklan dengan materi (creative) yang sama.
const ARSIP_HARI = 180;
// Kampanye pengajuan web sudah diarsipkan/dihapus di Meta? → tandai meta.status 'diarsipkan' (dipakai Jeda/Aktifkan & tarikan per jam).
// Mengembalikan pesan bila diarsipkan, null bila kampanye masih ada. Error lain (jaringan/token) → null (tidak mengubah apa pun).
async function tandaiArsip(tok, ref, m) {
  if (!m?.kampanye) return null;
  const kc = await graph(tok, m.kampanye, { fields: 'effective_status,stop_time,updated_time' }).catch((e) => ({ err: e }));
  const hilang = kc.err ? /does not exist|cannot be loaded|Unsupported get request/i.test(String(kc.err.message || '')) : ['ARCHIVED', 'DELETED'].includes(kc.effective_status);
  if (!hilang) return null;
  const pesan = kc.err ? 'Kampanye iklan ini sudah dihapus di Meta, jadi tidak bisa diaktifkan lagi.' : 'Kampanye iklan ini sudah diarsipkan di Meta (Ads Manager), jadi tidak bisa diaktifkan lagi.';
  await ref.update({ meta: { ...m, status: 'diarsipkan', arsip: { pada: new Date().toISOString(), meta: kc.effective_status || 'DELETED', berhenti: kc.stop_time || kc.updated_time || '' }, pesan } });
  return pesan;
}
async function daftarArsip(tok) {
  const fields = 'id,name,updated_time,created_time,effective_status,creative{id,thumbnail_url,image_url,source_instagram_media_id},'
    + 'adset{id,name,daily_budget,lifetime_budget,start_time,end_time,optimization_goal},campaign{id,name,objective,daily_budget,lifetime_budget,effective_status,updated_time,stop_time}';
  // Catatan: Meta tidak memberi insights untuk iklan terarsip (kosong) — belanja & hasil diisi web dari tarikan harian (a0).

  const batas = Date.now() - ARSIP_HARI * 864e5, out = [];
  let r = await graph(tok, META_AKUN + '/ads', { fields, filtering: [{ field: 'effective_status', operator: 'IN', value: ['ARCHIVED'] }], limit: 100 }, 'GET', 60000);
  for (let hal = 0; hal < 6; hal++) {
    for (const a of r.data || []) {
      const t = Date.parse(String(a.updated_time || '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) || 0; if (t && t < batas) continue;
      const c = a.campaign || {}, s = a.adset || {}, cr = a.creative || {}, web = / · web$/.test(c.name || '');
      out.push({ id: a.id, nama: potong(a.name, 120), arsip: a.updated_time || '', dibuat: a.created_time || '',
        kamp: c.id || '', kampNama: potong(c.name, 140), obj: c.objective || '', kampArsip: c.effective_status === 'ARCHIVED', kampWaktu: c.updated_time || '',
        kampHarian: Math.round(bjN(c.daily_budget)), kampTotal: Math.round(bjN(c.lifetime_budget)), set: s.id || '', setHarian: Math.round(bjN(s.daily_budget)), setTotal: Math.round(bjN(s.lifetime_budget)),
        mulai: s.start_time || '', selesai: s.end_time || '', thumb: cr.thumbnail_url || cr.image_url || '',
        boost: !web && (!!cr.source_instagram_media_id || /^(instagram post|instagram reel|instagram story|post|boosted|postingan)\b/i.test(c.name || '')) });
    }
    const nx = r.paging?.next; if (!nx) break;
    const j = await (await fetch(nx, { signal: AbortSignal.timeout(60000) })).json().catch(() => ({})); if (j.error || !j.data) break; r = j;
  }
  // Pengajuan web yang kampanyenya ikut terarsip → ditandai, supaya setelah dipulihkan pengajuannya ikut menunjuk ke kampanye baru.
  const web = await db().collection('marketingIklan').where('status', '==', 'disetujui').get().catch(() => ({ docs: [] }));
  const byKamp = Object.fromEntries(web.docs.filter((x) => x.get('meta')?.kampanye).map((x) => [String(x.get('meta').kampanye), x.id]));
  for (const x of out) if (byKamp[x.kamp]) x.web = byKamp[x.kamp];
  const pul = await db().collection('marketingPulih').orderBy('pada', 'desc').limit(60).get().catch(() => ({ docs: [] }));
  const pulih = {}; for (const x of pul.docs) { const v = x.data(); for (const id of v.iklanAsal || []) if (!pulih[id]) pulih[id] = { pada: v.pada, oleh: v.nama || '', kampanye: v.kampanyeBaru || '' }; }
  return { list: out, pulih, hari: ARSIP_HARI, pada: new Date().toISOString() };
}
async function terpakaiPulih(awal) {
  const q = await db().collection('marketingPulih').where('pasangPada', '>=', awal).get().catch(() => ({ docs: [] }));
  return q.docs.reduce((a, x) => a + (Number(x.get('total')) || 0), 0);
}
async function pulihkanArsip(p, d, tok) {
  const atur = await bacaAtur(), kamp = String(d.kampanye || ''), ids = [...new Set((Array.isArray(d.iklan) ? d.iklan : []).map(String))].filter((x) => /^\d{6,25}$/.test(x)).slice(0, 50);
  const harian = Math.round(Number(d.harian) || 0), hari = Math.round(Number(d.hari) || 0), aktif = d.aktif === true, status = aktif ? 'ACTIVE' : 'PAUSED';
  if (!/^\d{6,25}$/.test(kamp) || !ids.length) throw new HttpsError('invalid-argument', 'Pilih minimal satu iklan yang akan dipulihkan.');
  if (harian < 10000) throw new HttpsError('invalid-argument', 'Budget harian minimal Rp10.000.');
  if (harian > atur.iklanHarianMaks) throw new HttpsError('failed-precondition', `Budget harian melebihi batas Pengaturan (Rp${atur.iklanHarianMaks.toLocaleString('id-ID')}).`);
  if (hari < 1 || hari > 60) throw new HttpsError('invalid-argument', 'Durasi 1–60 hari.');
  const bln = hariWIB().slice(0, 7), awal = tglMeta(bln + '-01'), q = await db().collection('marketingIklan').where('pasangPada', '>=', awal).get();
  const terpakai = q.docs.filter((x) => x.get('meta')?.status === 'terpasang').reduce((a, x) => a + (Number(x.get('meta')?.total) || 0), 0) + await terpakaiPulih(awal), total = harian * hari;
  if (terpakai + total > atur.iklanBulananMaks) throw new HttpsError('failed-precondition', `Melebihi batas iklan baru bulan ini: sudah Rp${terpakai.toLocaleString('id-ID')} + pemulihan ini Rp${total.toLocaleString('id-ID')} > batas Rp${atur.iklanBulananMaks.toLocaleString('id-ID')} (Pengaturan).`);
  let c, ads;
  try {
    c = await graph(tok, kamp, { fields: 'name,objective,special_ad_categories' });
    ads = await Promise.all(ids.map((id) => graph(tok, id, { fields: 'id,name,campaign_id,creative{id},adset{id,name,targeting,optimization_goal,billing_event,promoted_object,destination_type,attribution_spec}' })));
  } catch (e) { throw new HttpsError('failed-precondition', 'Data arsip tidak bisa dibaca dari Meta: ' + pesanMeta(e)); }
  if (ads.some((a) => String(a.campaign_id) !== kamp)) throw new HttpsError('invalid-argument', 'Iklan yang dipilih tidak berasal dari kampanye ini.');
  const tgl = hariWIB().slice(5).split('-').reverse().join('/'), mulai = new Date(Date.now() + 5 * 60e3), selesai = new Date(mulai.getTime() + Math.max(hari * 864e5, 25 * 3600e3));
  const baru = { kampanye: '', set: {}, iklan: {} };
  try {
    baru.kampanye = (await graph(tok, META_AKUN + '/campaigns', { name: `${c.name} · pulih ${tgl}`.slice(0, 200), objective: c.objective, status, special_ad_categories: c.special_ad_categories || [],
      daily_budget: String(harian), bid_strategy: 'LOWEST_COST_WITHOUT_CAP' }, 'POST')).id;
    for (const a of ads) {
      const s = a.adset || {};
      if (!baru.set[s.id]) {
        const { targeting, optimization_goal, billing_event, promoted_object, destination_type, attribution_spec } = s;
        baru.set[s.id] = (await graph(tok, META_AKUN + '/adsets', { name: `${s.name || a.name}`.slice(0, 200), campaign_id: baru.kampanye, targeting, optimization_goal, billing_event: billing_event || 'IMPRESSIONS',
          promoted_object: promoted_object || null, destination_type: destination_type || null, attribution_spec: attribution_spec || null, start_time: mulai.toISOString(), end_time: selesai.toISOString(), status }, 'POST')).id;
      }
      if (!a.creative?.id) throw new Error(`Materi iklan "${a.name}" tidak ditemukan di arsip.`);
      baru.iklan[a.id] = (await graph(tok, META_AKUN + '/ads', { name: String(a.name || 'Iklan').slice(0, 200), adset_id: baru.set[s.id], creative: { creative_id: a.creative.id }, status }, 'POST')).id;
    }
  } catch (e) {
    if (baru.kampanye) await graph(tok, baru.kampanye, {}, 'DELETE').catch(() => null);   // jangan tinggalkan kampanye setengah jadi
    console.warn('pulihkan arsip', kamp, e.message, JSON.stringify(e.meta || {}));
    throw new HttpsError('failed-precondition', 'Meta menolak pemulihan: ' + pesanMeta(e));
  }
  const pada = new Date().toISOString();
  await db().collection('marketingPulih').add({ kampanyeAsal: kamp, namaAsal: potong(c.name, 160), kampanyeBaru: baru.kampanye, iklanAsal: ids, iklanBaru: Object.values(baru.iklan), harian, hari, total,
    mode: status, oleh: p.uid, nama: p.nama || '', pada, pasangPada: TS() });
  // Pengajuan web yang kampanyenya terarsip → menunjuk ke kampanye baru (Jeda/Aktifkan dari web kembali berfungsi).
  const web = await db().collection('marketingIklan').where('meta.kampanye', '==', kamp).limit(1).get().catch(() => ({ docs: [] }));
  if (web.docs[0] && ids.length === 1) {
    const m = web.docs[0].get('meta') || {}, setBaru = Object.values(baru.set)[0];
    await web.docs[0].ref.update({ meta: { ...m, status: 'terpasang', mode: status, kampanye: baru.kampanye, adset: setBaru, iklan: baru.iklan[ids[0]], total, harian, hari, pada, oleh: p.uid, nama: p.nama || '', pulih: { pada, dari: kamp }, pesan: null, arsip: null, ubah: null } });
  }
  return { ok: true, kampanye: baru.kampanye, iklan: Object.keys(baru.iklan).length, mode: status, total };
}
exports.buatPasangIklan = () => { const KEY = defineSecret('META_ADS_TOKEN');
  // Sesudah memasang (berhasil / gagal / video masih diproses), Iklan aktif langsung diperbarui — tidak menunggu tarikan jam berikutnya.
  return onCall({ secrets: [KEY], timeoutSeconds: 540, memory: '512MiB' }, async (req) => { const r = await pasang(req, KEY);
    if (['pasang', 'pulihkan'].includes(req.data?.aksi)) await tarikLive(KEY.value().trim()).catch((e) => console.warn('segarkan iklan aktif', e.message));
    return r; }); };

// ---------------------------------------------------------------- analisa AI iklan BERJALAN (owner 16 Des 2026)
// Tab Iklan Meta › Analisa AI: pengguna memilih 1, beberapa, atau semua iklan berjalan → server menarik data Meta
// SAAT ITU JUGA (token META_ADS_TOKEN, baca saja) → Claude Opus menganalisa (retensi video dulu, lalu biaya & klik).
// Data terakhir dari halaman (tarikan per jam) dipakai sebagai cadangan bila Meta gagal dibuka. Kuota sama dengan analisa draf
// (1 kali analisa = 1 jatah, berapa pun jumlah iklannya). Hasil disimpan di marketingAI (muncul di tab Biaya AI).
const BJ_MAKS = 30;
const BJ_SISTEM = `Anda analis performa iklan Meta (Facebook & Instagram) untuk Oma Opa Cakery — merek kue asal Yogyakarta sejak 2015 (Ogura, Malmil, Chiffon, Sweet Layer, roti), 28 outlet di Jogja, Solo Raya, dan Semarang.
Tugas: menilai iklan yang SEDANG BERJALAN memakai data real-time dari Meta, lalu memberi keputusan & saran yang bisa langsung dikerjakan tim marketing.
Urutan analisa (wajib):
1. RETENSI VIDEO dulu (untuk iklan video): hook = tonton ≥3 dtk / tayangan (lemah <12%, bagus ≥30%); kurva retensi per detik (detik ke berapa separuh penonton pergi, ada penurunan tajam di detik tertentu?); rata-rata tonton vs durasi video; % yang menonton 25/50/75/95/100%; ThruPlay. Hubungkan pola kurva dengan kemungkinan isi video (mis. turun tajam di detik 1–2 = pembuka tidak menarik; bertahan lalu jatuh di detik 8 = ada bagian lambat/intro panjang). Bila gambar sampul dilampirkan, pakai untuk menilai pembuka. Jangan mengarang isi video yang tidak terlihat.
2. Baru setelah itu BIAYA & HASIL: biaya per hasil (chat/klik/jangkauan sesuai tujuan) dibanding patokan toko, CTR link, CPM, frekuensi, tren harian (membaik/memburuk), dan penempatan mana yang efisien/boros.
Aturan:
- Iklan dengan terlalu_dini=true (berumur < 12 jam sejak mulai tayang, atau belum menunjukkan performa apa pun: tanpa tayangan, atau tanpa tontonan/klik/hasil sama sekali): tandai keputusan "tunggu data", keyakinan "rendah", dan JANGAN menyarankan menghentikan atau mengubah iklan itu (fase belajar Meta). Sebut di peringatan bahwa evaluasi terlalu dini bisa menyesatkan.
- Iklan ≥ 12 jam yang sudah ada performa tapi datanya masih tipis (pemutaran < 40 / tayangan < 500): boleh dinilai dengan keyakinan "rendah" dan sebut datanya masih tipis; jangan sarankan hentikan kecuali belanja sudah besar tanpa hasil.
- Perubahan budget maksimal ±20% per langkah, tunggu 2–3 hari sebelum naik lagi. Kampanye dengan budget di tingkat kampanye (cbo=true): budget dibagi otomatis — sarankan jeda iklan yang buruk supaya budget pindah, bukan ubah budget iklan.
- "rumus" pada data = penilaian otomatis web (skor retensi 0–100 dan putusan). Boleh setuju atau tidak; jelaskan bila tidak setuju.
- sasaran.titik_lokasi = titik outlet + radius (dari Meta). Bila semua daftar lokasi kosong, tulis "sasaran lokasi tidak terbaca" — jangan simpulkan iklan tanpa sasaran.
- Bandingkan antar iklan dalam kampanye yang sama bila ada lebih dari satu (materi sama di outlet berbeda → beda performa biasanya karena lokasi/sasaran, bukan materi).
- Sebut angka konkret (mis. "hook 18% vs patokan 30%", "Rp3.300/chat vs biasanya Rp31.000"). Bila data tidak cukup, katakan terus terang.
- Nama merek ditulis "Oma Opa" / "Oma Opa Cakery" (dengan spasi). Jangan mengarang produk, harga, atau promo.
- Bahasa Indonesia santai tapi rapi, singkat, tanpa jargon berlebihan. Rupiah ditulis seperti Rp60.000.
- prioritas: maksimal 5 tindakan paling penting untuk semua iklan yang dianalisa, urut dari yang paling mendesak.`;
const BJ_SKEMA = {
  type: 'object', additionalProperties: false, required: ['ringkasan', 'prioritas', 'peringatan', 'iklan'],
  properties: {
    ringkasan: { type: 'string', description: '2-3 kalimat kesimpulan keseluruhan' },
    prioritas: { type: 'array', items: { type: 'string' } },
    peringatan: { type: 'array', items: { type: 'string' } },
    iklan: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['id', 'nama', 'keputusan', 'yakin', 'skor_retensi', 'diagnosa_retensi', 'temuan', 'saran'],
      properties: { id: { type: 'string' }, nama: { type: 'string' },
        keputusan: { type: 'string', enum: ['scale up', 'pertahankan', 'revisi materi', 'hentikan', 'tunggu data'] },
        yakin: { type: 'string', enum: ['tinggi', 'sedang', 'rendah'] },
        skor_retensi: { type: 'integer', description: '0-100, -1 bila bukan video / belum ada data' },
        diagnosa_retensi: { type: 'string' }, temuan: { type: 'array', items: { type: 'string' } }, saran: { type: 'array', items: { type: 'string' } } } } },
  },
};
const BJ_MSG = 'onsite_conversion.messaging_conversation_started_7d';
const bjN = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const bjAct = (L, t) => bjN((L || []).find((a) => a.action_type === t)?.value);
const bjV = (L) => bjAct(L, 'video_view');
const BJ_VID = 'video_play_actions,video_avg_time_watched_actions,video_thruplay_watched_actions,video_p25_watched_actions,video_p50_watched_actions,video_p75_watched_actions,video_p95_watched_actions,video_p100_watched_actions,video_play_curve_actions';
function bjBaris(r) {
  const curve = (r.video_play_curve_actions || []).find((a) => a.action_type === 'video_view')?.value;
  return { belanja: Math.round(bjN(r.spend)), tayang: bjN(r.impressions), jangkau: bjN(r.reach), frek: Math.round(bjN(r.frequency) * 100) / 100, klik_link: bjN(r.inline_link_clicks),
    chat: bjAct(r.actions, BJ_MSG), interaksi: bjAct(r.actions, 'post_engagement'),
    video: r.video_play_actions ? { putar: bjV(r.video_play_actions), tonton3: bjAct(r.actions, 'video_view'), rata_dtk: bjV(r.video_avg_time_watched_actions), thruplay: bjV(r.video_thruplay_watched_actions),
      p25: bjV(r.video_p25_watched_actions), p50: bjV(r.video_p50_watched_actions), p75: bjV(r.video_p75_watched_actions), p95: bjV(r.video_p95_watched_actions), p100: bjV(r.video_p100_watched_actions),
      kurva_pct_per_detik: Array.isArray(curve) ? curve.map(bjN) : [] } : null };
}
async function bjTarik(tok, acc, ids) {   // data real-time satu akun iklan: info iklan, total, harian 7 hari, penempatan
  const filt = JSON.stringify([{ field: 'ad.id', operator: 'IN', value: ids }]), hariIni = hariWIB(), dari = new Date(Date.now() + 7 * 3600e3 - 6 * 864e5).toISOString().slice(0, 10);
  const [info, tot, har, tmp] = await Promise.all([
    graph(tok, acc + '/ads', { filtering: JSON.stringify([{ field: 'id', operator: 'IN', value: ids }]), limit: 100,
      fields: 'id,name,effective_status,created_time,adset{start_time,end_time,daily_budget,lifetime_budget,optimization_goal,learning_stage_info,targeting},campaign{name,objective,daily_budget,lifetime_budget},creative{body,title,video_id,object_story_spec,thumbnail_url,image_url,call_to_action_type}' }),
    graph(tok, acc + '/insights', { level: 'ad', date_preset: 'maximum', filtering: filt, limit: 500, fields: 'ad_id,spend,impressions,reach,frequency,inline_link_clicks,actions,cpm,' + BJ_VID }),
    graph(tok, acc + '/insights', { level: 'ad', time_increment: 1, time_range: { since: dari, until: hariIni }, filtering: filt, limit: 500, fields: 'ad_id,date_start,spend,impressions,inline_link_clicks,actions,video_avg_time_watched_actions,video_play_actions' }),
    graph(tok, acc + '/insights', { level: 'ad', date_preset: 'maximum', breakdowns: 'publisher_platform,platform_position', filtering: filt, limit: 1000, fields: 'ad_id,spend,impressions,inline_link_clicks,actions' }).catch(() => ({ data: [] })),
  ]);
  const vids = [...new Set((info.data || []).map((v) => v.creative?.video_id || v.creative?.object_story_spec?.video_data?.video_id).filter(Boolean))].slice(0, 30);
  const LEN = {}; await Promise.all(vids.map((id) => graph(tok, id, { fields: 'length' }).then((x) => { LEN[id] = bjN(x.length); }).catch(() => null)));
  const out = {};
  for (const v of info.data || []) {
    const s = v.adset || {}, c = v.campaign || {}, cr = v.creative || {}, tg = s.targeting || {}, geo = tg.geo_locations || {}, loc = [...(geo.custom_locations || []), ...(geo.places || [])];
    out[v.id] = { id: v.id, nama: v.name || '', status: v.effective_status || '', kampanye: c.name || '', tujuan: c.objective || '', optimasi: s.optimization_goal || '', fase_belajar: s.learning_stage_info?.status || '',
      mulai: s.start_time || v.created_time || '', selesai: s.end_time || '', budget_harian: Math.round(bjN(s.daily_budget) || bjN(c.daily_budget)), budget_total: Math.round(bjN(s.lifetime_budget) || bjN(c.lifetime_budget)),
      cbo: !s.daily_budget && !s.lifetime_budget && !!(c.daily_budget || c.lifetime_budget),
      sasaran: { usia: [tg.age_min || null, tg.age_max || null], titik_lokasi: loc.slice(0, 40).map((l) => `${potong(l.name || l.address_string || 'titik', 50)} (${bjN(l.radius)} ${l.distance_unit === 'mile' ? 'mil' : 'km'})`),
        kota: (geo.cities || []).slice(0, 20).map((x) => `${x.name}${x.radius ? ` (+${x.radius} ${x.distance_unit === 'mile' ? 'mil' : 'km'})` : ''}`), wilayah: (geo.regions || []).map((x) => x.name), negara: geo.countries || [],
        jenis_lokasi: geo.location_types || [], advantage_audience: !!tg.targeting_automation?.advantage_audience, platform: tg.publisher_platforms || 'otomatis (Advantage+ penempatan)' },
      materi: { jenis: cr.video_id || cr.object_story_spec?.video_data ? 'video' : 'gambar', durasi_dtk: Math.round((LEN[cr.video_id] || LEN[cr.object_story_spec?.video_data?.video_id] || 0) * 10) / 10,
        caption: potong(cr.body || cr.object_story_spec?.video_data?.message || '', 600), cta: cr.call_to_action_type || '' },
      _thumb: cr.image_url || cr.thumbnail_url || '', total: null, harian: [], penempatan: [] };
  }
  for (const r of tot.data || []) if (out[r.ad_id]) { out[r.ad_id].total = bjBaris(r); out[r.ad_id].total.cpm = Math.round(bjN(r.cpm)); }
  for (const r of har.data || []) if (out[r.ad_id]) out[r.ad_id].harian.push({ tgl: r.date_start, belanja: Math.round(bjN(r.spend)), tayang: bjN(r.impressions), klik_link: bjN(r.inline_link_clicks), chat: bjAct(r.actions, BJ_MSG), rata_tonton_dtk: bjV(r.video_avg_time_watched_actions) });
  for (const r of tmp.data || []) if (out[r.ad_id]) out[r.ad_id].penempatan.push({ tempat: `${r.publisher_platform}/${r.platform_position}`, belanja: Math.round(bjN(r.spend)), tayang: bjN(r.impressions), klik_link: bjN(r.inline_link_clicks), chat: bjAct(r.actions, BJ_MSG) });
  for (const x of Object.values(out)) { x.harian.sort((p, q) => p.tgl.localeCompare(q.tgl)); x.penempatan = x.penempatan.sort((p, q) => q.belanja - p.belanja).slice(0, 8); }
  return out;
}
async function analisaBerjalan(req, KEY, TOKEN) {
  const p = await pengguna(req), d = req.data || {}, M = isPenyetuju(p);
  if (!isPembuat(p)) throw new HttpsError('permission-denied', 'Akun ini tidak bisa meminta analisa AI.');
  if (d.aksi === 'riwayat') {   // 10 analisa iklan berjalan terakhir (ringkas)
    const s = await db().collection('marketingAI').orderBy('dibuat', 'desc').limit(80).get();
    return { list: s.docs.filter((x) => x.get('meta')?.peran === 'berjalan').slice(0, 10).map((x) => ({ id: x.id, pada: iso(x.get('dibuat')), oleh: x.get('meta')?.oleh || '', n: x.get('ringkas')?.iklan || 0, rp: x.get('meta')?.rp || 0, ringkasan: potong(x.get('hasil')?.ringkasan, 200) })) };
  }
  if (d.aksi === 'buka') { const s = await db().doc('marketingAI/' + (potong(d.id, 100) || '-')).get(); if (!s.exists || s.get('meta')?.peran !== 'berjalan') throw new HttpsError('not-found', 'Analisa tidak ditemukan.'); return { ...s.get('hasil'), meta: s.get('meta'), data: s.get('data') || null, obrolan: s.get('obrolan') || [], id: s.id }; }
  if (d.aksi === 'tanya') return tanyaLanjut(p, d, KEY);
  const L = (Array.isArray(d.iklan) ? d.iklan : []).filter((x) => x && /^\d{5,25}$/.test(String(x.id)) && /^act_\d{5,25}$/.test(String(x.acc))).slice(0, BJ_MAKS);
  if (!L.length) throw new HttpsError('invalid-argument', 'Pilih minimal satu iklan.');
  const cadangan = JSON.stringify(d.cadangan || {}); if (cadangan.length > 150000) throw new HttpsError('invalid-argument', 'Data terlalu besar.');
  const cad = d.cadangan && typeof d.cadangan === 'object' ? d.cadangan : {}, rumus = d.rumus && typeof d.rumus === 'object' ? d.rumus : {}, patokan = d.patokan && typeof d.patokan === 'object' ? d.patokan : {};
  // 1) data Meta real-time (per akun iklan), cadangan = data halaman per jam
  const tok = String(TOKEN.value() || '').trim(), perAcc = {}, data = {}, gagal = [];
  for (const x of L) (perAcc[x.acc] ||= []).push(String(x.id));
  for (const [acc, ids] of Object.entries(perAcc)) {
    try { Object.assign(data, await bjTarik(tok, acc, ids)); } catch (e) { console.warn('bjTarik', acc, e && e.message); gagal.push(acc); }
  }
  const now = Date.now(), iklan = L.map((x) => {
    const id = String(x.id), r = data[id];
    const base = r || { id, nama: potong(cad[id]?.nama || x.nama, 120), sumber: 'data halaman (Meta real-time gagal dibuka)', ...(cad[id] && typeof cad[id] === 'object' ? cad[id] : {}) };
    const mulai = Date.parse(String(base.mulai || '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) || null, umur = mulai ? Math.max(0, Math.round((now - mulai) / 36e5 * 10) / 10) : null;
    const v = base.total?.video, dini = (umur != null && umur < 12) || !bjN(base.total?.tayang) || (!bjN(base.total?.klik_link) && !bjN(base.total?.chat) && !(v && (v.tonton3 || v.putar)));
    const out = { ...base, umur_jam: umur, terlalu_dini: dini, rumus: rumus[id] && typeof rumus[id] === 'object' ? { putusan: potong(rumus[id].putusan, 40), skor_retensi: Number.isFinite(rumus[id].skor) ? rumus[id].skor : null, alasan: (Array.isArray(rumus[id].alasan) ? rumus[id].alasan : []).slice(0, 3).map((x) => potong(x, 300)), patokan_biaya: Number(rumus[id].patokan_biaya) || null, satuan_hasil: potong(rumus[id].satuan_hasil, 20) } : null }; delete out._thumb; return out;
  });
  const realtime = Object.keys(data).length;
  // 2) gambar sampul (maks 8 iklan, hanya CDN Meta) supaya AI bisa menilai pembuka
  const thumbs = L.length <= 8 ? await ambilGambarList(L.map((x) => data[x.id]?._thumb).filter(Boolean).map((url) => ({ url })), 4000000, 600000) : [];
  // 3) kuota (sama dengan analisa draf)
  const atur = await bacaAtur(), maks = M ? atur.aiManajerMaks : atur.aiStafMaks, tgl = tglWIB(), kuota = db().doc('marketingAkses/_aiPakai');
  const n = await db().runTransaction(async (t) => { const s = await t.get(kuota), per = s.exists && s.get('tgl') === tgl ? { ...(s.get('per') || {}) } : {}, c = Number(per[p.uid]) || 0;
    if (maks <= 0 || c >= maks) return -1; per[p.uid] = c + 1; t.set(kuota, { tgl, per }, { merge: false }); return c + 1; });
  if (n < 0) throw new HttpsError('resource-exhausted', maks <= 0 ? 'Analisa AI sedang dimatikan di Pengaturan.' : `Jatah ${maks} analisa AI Anda hari ini sudah habis. Coba lagi besok.`);
  const balik = () => db().runTransaction(async (t) => { const s = await t.get(kuota); if (s.get('tgl') !== tgl) return; const per = { ...(s.get('per') || {}) }; per[p.uid] = Math.max(0, (Number(per[p.uid]) || 1) - 1); t.update(kuota, { per }); }).catch(() => {});
  const Anthropic = require('@anthropic-ai/sdk').default, client = new Anthropic({ apiKey: KEY.value() });
  const isi = JSON.stringify({ waktu_sekarang_wib: new Date(now + 7 * 3600e3).toISOString().slice(0, 16).replace('T', ' '), patokan_toko: patokan, iklan });
  let msg;
  try {
    msg = await client.beta.messages.stream({
      model: AI_MODEL, max_tokens: 64000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: BJ_SKEMA } }, system: BJ_SISTEM,
      messages: [{ role: 'user', content: [...thumbs.map((x) => ({ type: 'image', source: { type: 'base64', media_type: x.type, data: x.data } })),
        { type: 'text', text: (thumbs.length ? `Gambar di atas = sampul/pembuka iklan, urut sesuai iklan yang punya gambar (${thumbs.length} gambar).\n\n` : '') +
          (d.catatan ? `Catatan dari tim: ${potong(d.catatan, 500)}\n\n` : '') + `Data iklan berjalan (JSON, ${realtime}/${L.length} iklan ditarik real-time dari Meta):\n${isi}\n\nAnalisa setiap iklan (field iklan berisi SEMUA iklan di data, dengan id yang sama), retensi video dulu baru biaya & hasil.` }] }],
    }).finalMessage();
  } catch (e) {
    await balik(); const st = e && e.status; console.error('analisaBerjalan', st, e && e.message);
    throw new HttpsError('unavailable', st === 401 ? 'Kunci API Claude tidak valid.' : st === 429 || st === 529 ? 'Claude sedang sibuk, coba lagi sebentar.' : st === 400 && /credit/i.test(String(e.message)) ? 'Saldo Claude API habis — isi ulang di console.anthropic.com.' : 'Analisa AI gagal, coba lagi.');
  }
  if (msg.stop_reason === 'refusal') { await balik(); throw new HttpsError('failed-precondition', 'Claude menolak menganalisa iklan ini.'); }
  let hasil; try { hasil = merekDalam(JSON.parse(msg.content.filter((b) => b.type === 'text').map((b) => b.text).join(''))); } catch (e) { await balik(); throw new HttpsError('internal', 'Jawaban Claude terpotong, coba lagi.'); }
  const u = msg.usage || {}, usd = ((u.input_tokens || 0) * AI_HARGA.in + (u.output_tokens || 0) * AI_HARGA.out) / 1e6;
  const meta = { model: msg.model || AI_MODEL, peran: 'berjalan', masuk: u.input_tokens || 0, keluar: u.output_tokens || 0, rp: Math.round(usd * AI_HARGA.kurs), gambar: thumbs.length,
    realtime, iklanN: L.length, gagalMeta: gagal.length, oleh: p.nama || (p.master ? 'Master' : 'Marketing'), sisa: Math.max(0, maks - n), pada: new Date().toISOString() };
  const ref = db().collection('marketingAI').doc();
  const ringkasData = iklan.map((x) => ({ id: x.id, nama: potong(x.nama, 80), umur: x.umur_jam, dini: x.terlalu_dini, belanja: x.total?.belanja || 0, tayang: x.total?.tayang || 0, chat: x.total?.chat || 0 }));
  const isiGz = require('zlib').gzipSync(Buffer.from(isi, 'utf8')).toString('base64');
  await Promise.all([ref.set({ hasil, meta, ringkas: { jenis: 'berjalan', iklan: L.length, tujuan: 'Analisa iklan berjalan' }, data: ringkasData, uid: p.uid, dibuat: TS() }),
    isiGz.length < 900000 ? ref.collection('konteks').doc('isi').set({ isiGz, catatan: potong(d.catatan, 500) || '', dibuat: TS() }) : null,
    db().doc('marketingAkses/_aiBiaya').set({ rp: admin.firestore.FieldValue.increment(meta.rp), total: admin.firestore.FieldValue.increment(1) }, { merge: true })]);
  return { ...hasil, meta, data: ringkasData, obrolan: [], id: ref.id };
}
// Tanya lanjut: obrolan di atas satu hasil analisa. Konteks = data iklan yang dianalisa (marketingAI/{id}/konteks/isi) + hasil analisa.
// Tidak memakai jatah harian analisa; dibatasi TANYA_MAKS pertanyaan per analisa. Biaya ditambahkan ke meta.rp analisa itu.
const TANYA_MAKS = 15;
const TANYA_SISTEM = BJ_SISTEM + `

MODE TANYA LANJUT: analisa sudah Anda kerjakan sebelumnya (hasilnya ada di pesan pertama bersama data iklannya). Sekarang tim marketing bertanya lebih lanjut.
- Jawab langsung pertanyaannya dengan teks biasa (BUKAN JSON), memakai angka dari data. Bila data tidak memuat jawabannya, katakan terus terang dan sarankan cara mengeceknya.
- Boleh membuat naskah/ide materi, teks iklan, atau langkah pengaturan di Meta Ads Manager bila diminta. Jangan mengarang produk, harga, atau promo yang tidak disebut tim.
- Data bersifat potret saat analisa dibuat (lihat waktu_sekarang_wib di data); ingatkan bila pertanyaan butuh data yang lebih baru.
- Format: paragraf pendek, daftar pakai "- " atau "1. ", tebal pakai **teks**. Tanpa judul markdown (#) dan tanpa tabel. Umumnya ≤ 200 kata kecuali diminta rinci.`;
async function tanyaLanjut(p, d, KEY) {
  const id = potong(d.id, 100) || '-', q = String(d.tanya || '').trim().slice(0, 1500);
  if (q.length < 2) throw new HttpsError('invalid-argument', 'Tulis pertanyaannya dulu.');
  const ref = db().doc('marketingAI/' + id), [s, k] = await Promise.all([ref.get(), ref.collection('konteks').doc('isi').get()]);
  if (!s.exists || s.get('meta')?.peran !== 'berjalan') throw new HttpsError('not-found', 'Analisa tidak ditemukan.');
  const lama = s.get('obrolan') || [], nTanya = lama.filter((x) => x.peran === 'user').length;
  if (nTanya >= TANYA_MAKS) throw new HttpsError('resource-exhausted', `Obrolan untuk analisa ini sudah ${TANYA_MAKS} pertanyaan. Jalankan analisa baru untuk data terkini.`);
  let isi = null; try { if (k.exists) isi = require('zlib').gunzipSync(Buffer.from(k.get('isiGz'), 'base64')).toString('utf8'); } catch (e) { isi = null; }
  const ctx = (isi ? `Data iklan yang Anda analisa (JSON):\n${isi}` : `Data rinci analisa ini tidak tersimpan (analisa lama). Ringkasan per iklan:\n${JSON.stringify(s.get('data') || [])}`) +
    (k.exists && k.get('catatan') ? `\n\nCatatan tim saat minta analisa: ${k.get('catatan')}` : '') +
    `\n\nHasil analisa Anda (JSON):\n${JSON.stringify(s.get('hasil') || {})}`;
  const messages = [];
  lama.forEach((x, i) => { const c = { type: 'text', text: (x.peran === 'user' ? `${x.oleh || 'Tim'}: ` : '') + x.teks };
    if (i === 0) messages.push({ role: 'user', content: [{ type: 'text', text: ctx, cache_control: { type: 'ephemeral' } }, c] });
    else messages.push({ role: x.peran === 'user' ? 'user' : 'assistant', content: [c] }); });
  const nama = p.nama || (p.master ? 'Master' : 'Marketing'), qc = { type: 'text', text: `${nama}: ${q}` };
  if (!messages.length) messages.push({ role: 'user', content: [{ type: 'text', text: ctx, cache_control: { type: 'ephemeral' } }, qc] });
  else messages.push({ role: 'user', content: [qc] });
  const Anthropic = require('@anthropic-ai/sdk').default, client = new Anthropic({ apiKey: KEY.value() });
  let msg;
  try {
    msg = await client.beta.messages.stream({ model: AI_MODEL, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      output_config: { effort: 'medium' }, system: TANYA_SISTEM, messages }).finalMessage();
  } catch (e) {
    const st = e && e.status; console.error('tanyaLanjut', st, e && e.message);
    throw new HttpsError('unavailable', st === 401 ? 'Kunci API Claude tidak valid.' : st === 429 || st === 529 ? 'Claude sedang sibuk, coba lagi sebentar.' : st === 400 && /credit/i.test(String(e.message)) ? 'Saldo Claude API habis — isi ulang di console.anthropic.com.' : 'AI gagal menjawab, coba lagi.');
  }
  if (msg.stop_reason === 'refusal') throw new HttpsError('failed-precondition', 'Claude menolak menjawab pertanyaan ini.');
  const teks = merek(msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim()) || '(AI tidak memberi jawaban — coba ulangi dengan kalimat lain.)';
  const u = msg.usage || {}, usd = ((u.input_tokens || 0) * AI_HARGA.in + (u.cache_creation_input_tokens || 0) * AI_HARGA.in * 1.25 + (u.cache_read_input_tokens || 0) * AI_HARGA.in * 0.1 + (u.output_tokens || 0) * AI_HARGA.out) / 1e6, rp = Math.round(usd * AI_HARGA.kurs);
  const pada = new Date().toISOString(), baru = [{ peran: 'user', teks: q, oleh: nama, uid: p.uid, pada }, { peran: 'ai', teks: potong(teks, 20000), rp, pada, ...(msg.stop_reason === 'max_tokens' ? { terpotong: true } : {}) }];
  await Promise.all([ref.update({ obrolan: admin.firestore.FieldValue.arrayUnion(...baru), 'meta.rp': admin.firestore.FieldValue.increment(rp), 'meta.tanyaN': admin.firestore.FieldValue.increment(1) }),
    db().doc('marketingAkses/_aiBiaya').set({ rp: admin.firestore.FieldValue.increment(rp) }, { merge: true })]);
  return { obrolan: [...lama, ...baru], rp, sisa: TANYA_MAKS - nTanya - 1 };
}
exports.buatAnalisaBerjalan = () => { const KEY = defineSecret('ANTHROPIC_API_KEY'), TOKEN = defineSecret('META_ADS_TOKEN');
  return onCall({ secrets: [KEY, TOKEN], timeoutSeconds: 540, memory: '512MiB' }, (req) => analisaBerjalan(req, KEY, TOKEN)); };

// ---------- Tarikan "Iklan aktif" terjadwal (owner 17 Des 2026: data berhenti sejak 12.20 karena jadwal GitHub sering terlewat) ----------
// Tiap jam 07.05–21.05 WIB lewat Cloud Scheduler. Isi = sama persis dengan integration/marketing-live.mjs (inti bersama marketing-live-core.mjs).
// Pengajuan web yang sudah disetujui (owner 18 Des): ikut tampil di Iklan aktif dengan status Meta-nya walau belum tayang.
// Belum terpasang / gagal / memproses video: 14 hari sejak disetujui. Sudah terpasang: iklannya ditarik 30 hari sejak dipasang.
async function pengajuanWeb() {
  const s = await db().collection('marketingIklan').where('status', '==', 'disetujui').get(), now = Date.now(), ms = (x) => (x?.toMillis ? x.toMillis() : Date.parse(x || 0) || 0);
  // Hasil Pulihkan (owner 18 Des): budget & durasi yang tampil = yang benar-benar terpasang, bukan isian pengajuan lama.
  const PUL = {};
  for (const x of s.docs) { const m = x.get('meta') || {}; if (m.pulih && !m.hari && m.kampanye) {
    const q = await db().collection('marketingPulih').where('kampanyeBaru', '==', String(m.kampanye)).limit(1).get().catch(() => null);
    if (q?.docs[0]) { const d = q.docs[0].data(); PUL[x.id] = d;
      // Lengkapi sekali: budget & durasi hasil Pulihkan + buang catatan jeda/aktif milik kampanye lama.
      await x.ref.update({ 'meta.harian': Number(d.harian) || 0, 'meta.hari': Number(d.hari) || 0, ...(m.ubah && String(m.ubah.pada || '') < String(m.pulih.pada || '') ? { 'meta.ubah': null } : {}) }).catch((e) => console.warn('lengkapi pulih', x.id, e.message)); } } }
  return s.docs.map((x) => { const v = x.data(), m = v.meta || {}, r = v.ringkas || {}, t = ms(v.diputuskanPada), tp = m.status === 'terpasang' ? Date.parse(m.pada || 0) || t : 0;
    const pl = m.pulih ? { harian: Number(m.harian || PUL[x.id]?.harian) || 0, hari: Number(m.hari || PUL[x.id]?.hari) || 0 } : null;
    return { id: x.id, judul: potong(r.judul, 120) || 'Iklan', pengaju: potong(v.diajukanNama, 60) || '', uid: v.diajukanOleh || '', penyetuju: potong(v.diputuskanNama, 60) || '', disetujui: t ? new Date(t).toISOString() : '',
      harian: pl?.harian || Number(r.harian) || 0, hari: pl ? pl.hari : Number(r.hari) || 0, pulih: m.pulih?.pada || '', pulihOleh: m.pulih ? potong(m.nama, 60) || '' : '', mst: m.status || 'belum', mode: m.mode || '', iklan: m.status === 'terpasang' ? String(m.iklan || '') : '', akun: m.akun || '',
      pesan: ['gagal', 'memproses', 'diarsipkan'].includes(m.status) ? potong(m.pesan, 240) || '' : '', pada: m.pada || '', _t: tp || t }; })
    .filter((w) => w._t && now - w._t < (w.iklan ? 30 : 14) * 864e5).map(({ _t, ...w }) => w);
}
async function tarikLive(token) {
  const zlib = require('zlib'), { createHash } = require('crypto');
  const { pullLive, LIVE_KEY } = await import('./marketing-live-core.mjs');
  const web = await pengajuanWeb().catch((e) => { console.warn('pengajuan web', e.message); return []; });
  const doc = await pullLive(token, { web });
  // Meta diam-diam tidak mengembalikan iklan terarsip di daftar iklan → pengajuan web "terpasang" yang iklannya tak muncul dicek langsung
  // (owner 18 Des: "Lupa beli oleh-oleh" terarsip tapi web terus menulis "Terpasang · menunggu data Meta").
  const ada = new Set(doc.ads.map((a) => String(a.id)));
  for (const w of web.filter((x) => x.mst === 'terpasang' && x.iklan && !ada.has(x.iklan))) {
    try {
      const ref = db().collection('marketingIklan').doc(w.id), s = await ref.get(), m = s.get('meta') || {};
      if (m.status !== 'terpasang' || String(m.iklan || '') !== w.iklan) continue;   // berubah di tengah jalan (mis. baru dipulihkan)
      const pesan = await tandaiArsip(token, ref, m);
      if (pesan) Object.assign(w, { mst: 'diarsipkan', iklan: '', pesan });
    } catch (e) { console.warn('cek arsip', w.id, e.message); }
  }
  doc.web = web;
  const raw = Buffer.from(JSON.stringify(doc), 'utf8'), payload = zlib.gzipSync(raw).toString('base64');
  if (payload.length > 900000) throw new Error('Dokumen iklan aktif terlalu besar: ' + payload.length);
  await db().doc('forecastPlans/' + LIVE_KEY).set({ schemaVersion: 2, kind: 'reference-chunk', payload, sha256: createHash('sha256').update(raw).digest('hex'), updatedBy: 'mkLiveTarik', updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  console.log('mkLiveTarik', doc.ads.length, 'iklan', web.length, 'pengajuan web', Math.round(payload.length / 1024) + ' KB');
}
exports.buatLiveTarik = () => { const { onSchedule } = require('firebase-functions/v2/scheduler'); const TOKEN = defineSecret('META_ADS_TOKEN');
  return onSchedule({ schedule: '5 7-21 * * *', timeZone: 'Asia/Jakarta', secrets: [TOKEN], timeoutSeconds: 300, memory: '512MiB', retryCount: 1 }, () => tarikLive(TOKEN.value().trim())); };
