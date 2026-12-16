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
const ATUR_BAWAAN = { balasTarget: 50, telpTurun: 20, dilihatAmbang: 5, merekAmbang: 3, luarWilayah: 15, umurUlasan: 120, penutup: 'Salam hangat,\nOma Opa Cakery', iklanHarianMaks: 200000, iklanBulananMaks: 5000000, iklanRadius: 5, iklanDurasi: 7, aiStafMaks: 5, aiManajerMaks: 10 };
const ATUR_BATAS = { balasTarget: [10, 100], telpTurun: [5, 90], dilihatAmbang: [1, 50], merekAmbang: [1, 50], luarWilayah: [5, 90], umurUlasan: [30, 540], iklanHarianMaks: [10000, 10000000], iklanBulananMaks: [50000, 200000000], iklanRadius: [1, 50], iklanDurasi: [1, 90], aiStafMaks: [0, 30], aiManajerMaks: [0, 50] };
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
- teks_alternatif: satu caption iklan siap pakai (maks ±400 karakter) gaya akun toko ini; kosongkan bila teks draf sudah bagus.`;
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
  const id = crypto.createHash('sha256').update(AI_MODEL + '|' + peran + '|' + gbHash + '|' + isi).digest('hex').slice(0, 40);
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
  let hasil; try { hasil = JSON.parse(teks); } catch (e) { throw new HttpsError('internal', 'Jawaban Claude terpotong, coba lagi.'); }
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
exports.mkIklan = onCall(async (req) => {
  const p = await pengguna(req), d = req.data || {}, aksi = String(d.aksi || 'hitung'), M = isPenyetuju(p);
  if (!isPembuat(p)) throw new HttpsError('permission-denied', 'Akun ini hanya bisa melihat.');
  const col = db().collection('marketingIklan'), butuhM = () => { if (!M) throw new HttpsError('permission-denied', 'Khusus Master & Manajer Marketing.'); };
  const keluar = (x) => { const { draf, ...v } = x.data(); return { id: x.id, ...v, diajukanPada: iso(v.diajukanPada), diputuskanPada: iso(v.diputuskanPada) }; };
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
  if (aksi === 'ajukan') {
    const draf = d.draf && typeof d.draf === 'object' ? d.draf : null, raw = JSON.stringify(draf || '');
    if (!draf || raw.length > 40000) throw new HttpsError('invalid-argument', 'Draf iklan tidak valid.');
    const r = d.ringkas || {}, ringkas = { judul: potong(r.judul, 120), teks: potong(r.teks, 1200), tujuan: potong(r.tujuan, 40), materi: potong(r.materi, 40), img: potong(r.img, 1500), target: potong(r.target, 300),
      harian: Math.max(0, Math.round(Number(r.harian) || 0)), hari: Math.max(0, Math.round(Number(r.hari) || 0)), mulai: potong(r.mulai, 10), cta: potong(r.cta, 30), usia: potong(r.usia, 20) };
    const ai = d.ai && typeof d.ai === 'object' && JSON.stringify(d.ai).length < 20000 ? d.ai : null;
    const drafAI = d.drafAI && typeof d.drafAI === 'object' && JSON.stringify(d.drafAI).length < 10000 ? d.drafAI : null;
    const ref = await col.add({ draf, drafAI, ringkas, aiPengaju: ai, status: 'menunggu', kabarBaru: false, diajukanOleh: p.uid, diajukanNama: p.nama || (p.master ? 'Master' : 'Marketing'), diajukanPada: TS() });
    // Simpan gambar materi (maks ±700 KB) supaya AI di Approval melihat gambar yang sama walau tautan IG sudah kedaluwarsa.
    const gb = await ambilGambarList(d.gambar || { url: ringkas.img }, 950000, 950000);
    if (gb.length) await db().doc('marketingIklanGambar/' + ref.id).set({ list: gb, dibuat: TS() });
    return { ok: true, id: ref.id, gambar: gb.length };
  }
  if (aksi === 'setujui' || aksi === 'tolak' || aksi === 'batal') {
    if (aksi !== 'batal') butuhM();
    const ref = col.doc(potong(d.id, 60) || '-');
    return db().runTransaction(async (t) => {
      const s = await t.get(ref); if (!s.exists) throw new HttpsError('not-found', 'Pengajuan tidak ditemukan.');
      if (s.get('status') !== 'menunggu') throw new HttpsError('failed-precondition', 'Pengajuan ini sudah diputuskan oleh ' + (s.get('diputuskanNama') || 'akun lain') + '.');
      if (aksi === 'batal' && s.get('diajukanOleh') !== p.uid && !p.master) throw new HttpsError('permission-denied', 'Hanya pengaju atau Master yang bisa menarik pengajuan.');
      const status = { setujui: 'disetujui', tolak: 'ditolak', batal: 'dibatalkan' }[aksi];
      t.update(ref, { status, catatan: potong(d.catatan, 300), kabarBaru: aksi !== 'batal' && s.get('diajukanOleh') !== p.uid, diputuskanOleh: p.uid, diputuskanNama: p.nama || (p.master ? 'Master' : 'Manajer'), diputuskanPada: TS() });
      return { ok: true, status };
    });
  }
  if (aksi === 'biaya') {   // riwayat analisa AI 12 bulan terakhir (hanya yang benar-benar dibayar)
    butuhM();
    const dari = new Date(Date.now() - 365 * 864e5);
    const [s, k] = await Promise.all([db().collection('marketingAI').where('dibuat', '>=', dari).orderBy('dibuat', 'desc').limit(500).get(), db().doc('marketingAkses/_aiPakai').get()]);
    const per = k.get('tgl') === tglWIB() ? k.get('per') || {} : {};
    return { list: s.docs.map((x) => { const v = x.data(), h = v.hasil || {}; return { pada: iso(v.dibuat), oleh: v.meta?.oleh || '', peran: v.meta?.peran || 'pengaju', rp: v.meta?.rp || 0, masuk: v.meta?.masuk || 0, keluar: v.meta?.keluar || 0,
      model: v.meta?.model || '', skor: h.skor ?? null, keputusan: h.keputusan || '', ringkasan: potong(h.ringkasan, 240), ringkas: v.ringkas || null }; }),
      hariIni: Object.values(per).reduce((a, b) => a + (Number(b) || 0), 0) };
  }
  throw new HttpsError('invalid-argument', 'Aksi tidak dikenal.');
});
