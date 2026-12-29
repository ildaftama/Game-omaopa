// Google Calendar untuk Ruang Kerja (owner 29 Des 2026): manajer menghubungkan akun Google-nya sekali, lalu setiap tugas yang
// punya PIC, email, dan tenggat menjadi acara seharian di kalender manajer itu, dengan staf sebagai tamu.
//   ruangKerja/{divisi}.kal                = { st: 'ok' | 'putus', uid, nama, email, pada } keadaan sambungan (tanpa rahasia)
//   ruangKerja/{divisi}/rahasia/kalender   = { refresh (terenkripsi), gen, uid, nama, email, segar }
//   ruangKerja/{divisi}/rahasia/mulai-{uid} = { state, pada } permintaan sambung yang sedang berjalan
//   ruangKerja/{divisi}/staf/{uid}         = { email, nama?, manual? } email staf; manual = staf yang belum punya akun web
//   kartu.kal                              = { id, gen, ada, st: 'ok' | 'gagal', kode, sidik, kunci, jwb, pada }
// Google gagal tidak pernah menggagalkan penyimpanan tugas: kartunya ditandai, lalu dicoba lagi lewat segar().
const crypto = require('crypto');
const { defineSecret } = require('firebase-functions/params');
const { HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
// ID aplikasi di Google Cloud (OAuth client "Ruang Kerja") bukan rahasia; yang rahasia hanya KALENDER_CLIENT_SECRET.
const ID = '737187594894-iicav9qfb570pc78r10b5jep0n42e790.apps.googleusercontent.com', SANDI = defineSecret('KALENDER_CLIENT_SECRET');
exports.RAHASIA = [SANDI];
const SITUS = 'https://omaopa.fun', KEMBALI = SITUS + '/kalender-google.html', LINGKUP = 'https://www.googleapis.com/auth/calendar.events.owned';
const API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const NAIK = (n) => admin.firestore.FieldValue.increment(n), BUANG = () => admin.firestore.FieldValue.delete();
const gagal = (k, p) => { throw new HttpsError(k, p); };
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const wib = (t = Date.now()) => new Date(t + 7 * 36e5).toISOString().slice(0, 10);
const besok = (s) => new Date(Date.parse(s + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
const polos = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const kunciSandi = () => crypto.createHash('sha256').update('rk-kalender:' + SANDI.value()).digest();
const kunci = (s) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', kunciSandi(), iv), b = Buffer.concat([c.update(s, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); };
const bukaKunci = (s) => { const b = Buffer.from(s, 'base64'), c = crypto.createDecipheriv('aes-256-gcm', kunciSandi(), b.subarray(0, 12)); c.setAuthTag(b.subarray(12, 28)); return Buffer.concat([c.update(b.subarray(28)), c.final()]).toString('utf8'); };
const post = (url, isi) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(isi), signal: AbortSignal.timeout(10e3) });
const galat = (kode) => Object.assign(new Error(kode), { kode });
const token = new Map();   // gen → { t, sampai }: token akses sementara, hanya di memori

module.exports.buat = (nd, akar) => {
  const db = admin.firestore(), KR = akar.collection('kartu'), PR = akar.collection('program'), RH = akar.collection('rahasia'), SB = RH.doc('kalender');
  const sambungan = async () => { const s = await SB.get(); return s.exists && s.get('refresh') ? s.data() : null; };
  const putuskan = async (gen) => {
    token.delete(gen);
    await db.runTransaction(async (t) => { const s = await t.get(SB); if (!s.exists || s.get('gen') !== gen) return; t.update(SB, { refresh: '' }); t.set(akar, { rev: NAIK(1), kal: { st: 'putus' } }, { merge: true }); });
  };
  async function aksesToken(s) {
    const c = token.get(s.gen); if (c && c.sampai > Date.now()) return c.t;
    const r = await post('https://oauth2.googleapis.com/token', { client_id: ID, client_secret: SANDI.value(), refresh_token: bukaKunci(s.refresh), grant_type: 'refresh_token' }), j = await r.json().catch(() => ({}));
    if (!r.ok) { if (j.error === 'invalid_grant') { await putuskan(s.gen); throw galat('putus'); } throw galat('lain'); }
    token.set(s.gen, { t: j.access_token, sampai: Date.now() + (j.expires_in - 120) * 1e3 }); return j.access_token;
  }
  // Kembali { status, j }. 404/409/410 ditangani pemanggil; galat lain dilempar dengan kode singkat.
  async function google(s, metode, jalur, isi) {
    const r = await fetch(API + jalur, { method: metode, headers: { authorization: 'Bearer ' + await aksesToken(s), ...(isi ? { 'content-type': 'application/json' } : {}) }, body: isi && JSON.stringify(isi), signal: AbortSignal.timeout(10e3) });
    const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (r.ok || [404, 409, 410].includes(r.status)) return { status: r.status, j };
    if (r.status === 401) token.delete(s.gen);
    const sebab = String(j.error?.errors?.[0]?.reason || '');
    console.warn('kalender', nd, metode, r.status, sebab);
    throw galat(r.status === 429 || /limit|quota/i.test(sebab) ? 'batas' : 'lain');
  }
  const acara = (s, k, p, email) => {
    const cek = (k.cek || []).map((x) => '• ' + polos(x.t)).join('\n'), alamat = `${SITUS}/ruangkerja${nd}?kartu=${k.id}`;
    return {
      summary: (k.kolom === 'selesai' ? 'Selesai: ' : '') + k.judul, status: 'confirmed', transparency: 'transparent',
      description: [p && 'Program: ' + polos(p.nama), polos(k.ket), cek, `<a href="${alamat}">Buka tugas di Ruang Kerja</a>`].filter(Boolean).join('\n\n'),
      start: { date: k.tenggat }, end: { date: besok(k.tenggat) }, guestsCanInviteOthers: false,
      extendedProperties: { private: { rk: s.gen, kartu: k.id } }, attendees: email === s.email ? [] : [{ email }],
    };
  };
  // Samakan satu kartu dengan kalender. Kartu dibaca ulang setelahnya, supaya perubahan yang datang di tengah jalan tidak tertinggal.
  async function satu(s, id, email, program) {
    for (let i = 0; i < 3; i++) {
      const d = await KR.doc(id).get(); if (!d.exists) return false;
      const k = { ...d.data(), id }, p = k.program ? program.get(k.program) : null, lama = k.kal && k.kal.gen === s.gen ? k.kal : null, ada = !!(lama && lama.ada);
      const e = k.pic && (email.get(k.pic.uid) || (k.pic.uid === s.uid ? s.email : '')), beres = k.kolom === 'selesai';
      const mau = !!(e && k.tenggat) && (beres ? ada : (!p || p.status !== 'selesai') && (ada || k.tenggat >= wib()));
      if (!mau && !ada) { if (!k.kal) return i > 0; await d.ref.update({ kal: BUANG() }); return true; }
      const ev = mau && acara(s, k, p, e), sidik = ev && hash(JSON.stringify(ev)), kc = ev && hash([k.judul, k.tenggat, e].join('\n'));
      if (ev && lama && lama.st === 'ok' && lama.sidik === sidik) return i > 0;
      const eid = 'rk' + hash([s.gen, nd, id].join('/')).slice(0, 40), ganti = !lama || lama.kunci !== kc; let kal;
      try {
        if (!ev) { await google(s, 'DELETE', `/${eid}?sendUpdates=all`); kal = null; }
        else {
          // Hanya judul, tanggal, atau orang yang berubah yang dikirim sebagai kabar; sisanya diperbarui diam-diam.
          // Daftar tamu hanya dikirim bila orangnya berganti, supaya jawaban yang sudah ada tidak hilang.
          const q = '?sendUpdates=' + (ganti && !beres ? 'all' : 'none'), { attendees, ...sisa } = ev, samaOrang = ada && lama.tamu === hash(e);
          const ubah = () => google(s, 'PATCH', `/${eid}${q}`, samaOrang ? sisa : ev), baru = () => google(s, 'POST', q, { ...ev, id: eid });
          let r = ada ? await ubah() : await baru();
          if (r.status === 409) r = await ubah(); else if (r.status !== 200 && ada) r = await baru();
          if (r.status !== 200) throw galat('lain');
          kal = { id: eid, gen: s.gen, ada: true, st: 'ok', kode: '', sidik, kunci: kc, tamu: hash(e), jwb: !attendees.length ? 'accepted' : samaOrang ? lama.jwb || 'needsAction' : 'needsAction', pada: Date.now() };
        }
      } catch (x) {
        if (x.kode === 'putus') throw x;
        kal = { ...(lama || { id: eid, gen: s.gen, ada: false }), st: 'gagal', kode: x.kode || 'lain', pada: Date.now() };
      }
      try { await d.ref.update({ kal: kal || BUANG() }); } catch { if (kal && kal.ada) await google(s, 'DELETE', `/${eid}?sendUpdates=all`).catch(() => {}); return true; }   // kartu dihapus di tengah jalan
      if (kal && kal.st === 'gagal') { if (kal.kode === 'batas') throw galat('batas'); return true; }
    }
    return true;
  }
  const bersama = async (l, fn, n = 5) => { const a = [...l]; await Promise.all(Array.from({ length: n }, async () => { while (a.length) await fn(a.shift()); })); };
  // ids kosong = semua kartu berjalan yang bertenggat dan yang sebelumnya gagal. Tidak pernah melempar galat. Kembali true bila semuanya sempat diperiksa.
  async function sinkron(ids, s) {
    try {
      s = s || await sambungan(); if (!s) return true;
      if (!ids) { const [a, b] = await Promise.all([KR.where('tenggat', '>', '').get(), KR.where('kal.st', '==', 'gagal').get()]); ids = [...new Set([...a.docs.filter((x) => x.get('kolom') !== 'selesai'), ...b.docs].map((x) => x.id))]; }
      if (!ids.length) return true;
      const [st, pr] = await Promise.all([akar.collection('staf').get(), PR.get()]), email = new Map(st.docs.map((x) => [x.id, x.get('email') || ''])), program = new Map(pr.docs.map((x) => [x.id, x.data()]));
      const batas = Date.now() + 35e3; let henti = '', ubah = false, tuntas = true;
      await bersama(ids, async (id) => { if (henti || Date.now() > batas) { tuntas = false; return; } try { if (await satu(s, id, email, program)) ubah = true; } catch (e) { henti = e.kode || 'lain'; tuntas = false; ubah = true; if (!e.kode) console.error('kalender', nd, e); } });
      if (ubah) await akar.set({ rev: NAIK(1) }, { merge: true });
      return tuntas;
    } catch (e) { console.error('kalender', nd, e); return false; }
  }
  return {
    sinkron,
    // Acara dari kartu yang sudah dihapus. l = isi kartu sebelum dihapus.
    async buangAcara(l) {
      l = l.filter((k) => k.kal && k.kal.ada); if (!l.length) return;
      try { const s = await sambungan(); if (s) await bersama(l.filter((k) => k.kal.gen === s.gen), (k) => google(s, 'DELETE', `/${k.kal.id}?sendUpdates=all`)); } catch (e) { console.error('kalender', nd, e.kode || e); }
    },
    async mulai(saya) {
      const state = nd + '.' + crypto.randomBytes(24).toString('base64url'); await RH.doc('mulai-' + saya.uid).set({ state, pada: Date.now() });
      return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: ID, redirect_uri: KEMBALI, response_type: 'code', scope: 'openid email ' + LINGKUP, access_type: 'offline', prompt: 'select_account consent', state }) };
    },
    async sambung(saya, d) {
      const r = RH.doc('mulai-' + saya.uid), m = await r.get(); await r.delete();
      if (!m.exists || m.get('state') !== String(d.state || '') || m.get('pada') < Date.now() - 15 * 6e4) gagal('failed-precondition', 'Permintaannya sudah kedaluwarsa. Klik Hubungkan Google Calendar lagi.');
      const h = await post('https://oauth2.googleapis.com/token', { client_id: ID, client_secret: SANDI.value(), code: String(d.code || ''), redirect_uri: KEMBALI, grant_type: 'authorization_code' }), j = await h.json().catch(() => ({}));
      if (!h.ok || !j.refresh_token) { console.warn('kalender', nd, 'sambung', h.status, j.error); gagal('failed-precondition', 'Google belum memberi izin. Coba hubungkan lagi.'); }
      const cabut = () => post('https://oauth2.googleapis.com/revoke', { token: j.refresh_token }).catch(() => {});
      if (!String(j.scope || '').split(' ').includes(LINGKUP)) { await cabut(); gagal('failed-precondition', 'Izin kalendernya belum dicentang. Hubungkan lagi, lalu centang izin Google Calendar.'); }
      const email = String(JSON.parse(Buffer.from(j.id_token.split('.')[1], 'base64url')).email || '').toLowerCase(), now = Date.now();
      const s = await db.runTransaction(async (t) => {
        const st = akar.collection('staf').doc(saya.uid), [l, e] = await Promise.all([t.get(SB), t.get(st)]), v = l.exists ? l.data() : {};
        if (v.refresh && v.email !== email) return null;
        // Akun yang sama memakai tanda yang sama, jadi acara yang sudah ada dilanjutkan, bukan dibuat dua kali.
        const b = { refresh: kunci(j.refresh_token), gen: v.email === email ? v.gen : crypto.randomBytes(8).toString('hex'), uid: saya.uid, nama: saya.nama, email, segar: now };
        t.set(SB, b); t.set(akar, { rev: NAIK(1), av: NAIK(1), kal: { st: 'ok', uid: saya.uid, nama: saya.nama, email, pada: now } }, { merge: true });
        if (!e.exists || !e.get('email')) t.set(st, { email }, { merge: true });
        return b;
      });
      if (!s) { await cabut(); gagal('failed-precondition', 'Ruang Kerja ini sudah terhubung dengan akun lain. Putuskan dulu akun itu.'); }
      token.delete(s.gen); if (!await sinkron(null, s)) await SB.update({ segar: 0 }).catch(() => {});
      return { ok: true, email };
    },
    async putus() {
      const s = await sambungan();
      const l = (await KR.get()).docs.filter((x) => x.get('kal')); let sisa = 0;
      if (s) await bersama(l.filter((x) => x.get('kolom') !== 'selesai' && x.get('kal').ada && x.get('kal').gen === s.gen), async (x) => { try { await google(s, 'DELETE', `/${x.get('kal').id}?sendUpdates=all`); } catch { sisa++; } }, 8);
      for (let i = 0; i < l.length; i += 400) { const w = db.batch(); l.slice(i, i + 400).forEach((x) => w.update(x.ref, { kal: BUANG() })); await w.commit(); }
      if (s) { await post('https://oauth2.googleapis.com/revoke', { token: bukaKunci(s.refresh) }).catch(() => {}); token.delete(s.gen); }
      await SB.delete(); await akar.set({ rev: NAIK(1), kal: BUANG() }, { merge: true });
      return { ok: true, sisa };
    },
    // Dipanggil halaman secara berkala: mencoba lagi yang gagal dan membaca jawaban tamu. Paling sering tiap 10 menit per divisi.
    async segar() {
      const now = Date.now();
      const s = await db.runTransaction(async (t) => { const x = await t.get(SB); if (!x.exists || !x.get('refresh') || x.get('segar') > now - 10 * 6e4) return null; t.update(SB, { segar: now }); return x.data(); });
      if (!s) return { ok: true, lewat: true };
      await sinkron(null, s);
      try {
        const dasar = { privateExtendedProperty: 'rk=' + s.gen, updatedMin: new Date(Math.max((s.segar || 0) - 6e4, now - 20 * 864e5)).toISOString(), showDeleted: 'true', maxResults: '250', fields: 'nextPageToken,items(status,attendees(responseStatus,organizer),extendedProperties/private/kartu)' };
        let hal = '', n = 0, ubah = false;
        do {
          const { status, j } = await google(s, 'GET', '?' + new URLSearchParams({ ...dasar, ...(hal ? { pageToken: hal } : {}) })); if (status !== 200) break;
          for (const v of j.items || []) {
            const id = v.extendedProperties?.private?.kartu, a = (v.attendees || []).find((x) => !x.organizer), jwb = v.status === 'cancelled' ? 'dihapus' : a ? a.responseStatus || 'needsAction' : 'accepted'; if (!/^[A-Za-z0-9_-]{1,40}$/.test(id || '')) continue;
            await db.runTransaction(async (t) => { const r = KR.doc(id), k = await t.get(r), kal = k.exists && k.get('kal'); if (!kal || !kal.ada || kal.gen !== s.gen || kal.jwb === jwb) return; t.update(r, { 'kal.jwb': jwb }); ubah = true; });
          }
          hal = j.nextPageToken || '';
        } while (hal && ++n < 5);
        if (ubah) await akar.set({ rev: NAIK(1) }, { merge: true });
      } catch (e) { if (!e.kode) console.error('kalender', nd, e); }
      return { ok: true };
    },
  };
};
module.exports.RAHASIA = exports.RAHASIA;
