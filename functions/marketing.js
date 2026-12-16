// Halaman /marketing (owner 15 Des 2026): kelola akun & hak akses, draf balasan ulasan Google, kirim balasan.
// Semua lewat server supaya tidak perlu aturan Firestore baru:
//  - marketingAkses/{uid}  = jenis akun + area tiap pengguna; marketingAkses/_jenis = daftar jenis & hak aksesnya
//  - marketingBalasan/{reviewId} = draf / balasan terkirim
// Mengirim balasan ke Google: Master, atau jenis akun yang diberi izin kirim oleh Master (owner 15 Des 2026):
//   kirim 'tidak' | 'positif' (hanya ulasan bintang 4-5) | 'semua'; batas = maks kirim per akun per hari (0 = tanpa batas);
//   areaSaja = hanya ulasan outlet di area akunnya. Bintang & area dicek langsung ke Google, bukan dari data halaman.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const admin = require('firebase-admin');
const db = () => admin.firestore();
const TS = () => admin.firestore.FieldValue.serverTimestamp();

const DOMAIN = 'forecast.omaopa.fun';
// 'perhatian' jadi hak tersendiri sejak 16 Des 2026 (owner: centang Perlu perhatian di jenis akun tidak tersimpan).
const TABS = ['ringkasan', 'perhatian', 'maps', 'ulasan', 'ig', 'iklan'];
// Daftar lama (tanpa tabsV 2) belum mengenal 'perhatian': dulu ikut Ringkasan, jadi diberikan bila Ringkasan dicentang.
const tabsJenis = (j) => { const t = (j.tabs || []).filter((x) => TABS.includes(x)); return Number(j.tabsV) >= 2 || !t.includes('ringkasan') || t.includes('perhatian') ? t : [...t, 'perhatian']; };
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
const bersihJenis = (j) => ({ id: String(j.id), nama: String(j.nama || j.id), tabs: tabsJenis(j), tabsV: 2, draf: !!j.draf, kelolaAkun: !!j.kelolaAkun, kirim: KIRIM.includes(j.kirim) ? j.kirim : 'tidak', batas: Math.max(0, Math.min(500, Math.round(Number(j.batas) || 0))), areaSaja: !!j.areaSaja, ket: String(j.ket || '') });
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
const ATUR_BAWAAN = { balasTarget: 50, telpTurun: 20, dilihatAmbang: 5, merekAmbang: 3, luarWilayah: 15, umurUlasan: 120, penutup: 'Salam hangat,\nOma Opa Cakery', iklanHarianMaks: 200000, iklanBulananMaks: 5000000, iklanRadius: 5, iklanDurasi: 7 };
const ATUR_BATAS = { balasTarget: [10, 100], telpTurun: [5, 90], dilihatAmbang: [1, 50], merekAmbang: [1, 50], luarWilayah: [5, 90], umurUlasan: [30, 540], iklanHarianMaks: [10000, 10000000], iklanBulananMaks: [50000, 200000000], iklanRadius: [1, 50], iklanDurasi: [1, 90] };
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
      bersih.push({ ...bersihJenis({ ...j, id, nama, tabsV: 2 }), ket: String(j.ket || '').slice(0, 120) });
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
