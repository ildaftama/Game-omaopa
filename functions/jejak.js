/* ================= JEJAK PEMAIN GAME CARI OMA — owner 14 Des =================
   Rekap siapa saja yang main, total pemain, waktu main (per pemain & rata-rata), bab terjauh, tamat, perangkat.
   - Game mengirim "jejak" kira-kira tiap 60 dtk selama benar-benar dimainkan (tab terlihat, bukan halaman judul,
     ada sentuhan/tombol dalam 3 menit terakhir). Login member → tercatat atas nama akun; tanpa login → "Tamu" per perangkat.
   - gamePemain/{u_uid | g_pid}: ringkasan per pemain. gameHarian/{YYYY-MM-DD}: ringkasan per hari (WIB).
     settings/jejakGameStat: total keseluruhan + berapa pemain mencapai tiap bab.
     gameBulanan/{YYYY-MM}: ringkasan per bulan (WIB, 15 Des) — admin cukup baca 1 dok per bulan, rincian harian hanya saat diminta.
   - Akun staf & perangkat mode Master tetap tercatat di daftar (bertanda staf) tetapi TIDAK masuk angka total. */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const { peran } = require('./peti')._uji;
const db = () => admin.firestore();
const num = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };
const hariWib = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const bersih = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);

const BAB = ['awal', 'a2', 'tk', 'a3', 'kp', 'a4', 'gd', 'p1', 'p2', 'p3', 'p3s', 'pl'];
const BAB_N = { awal: 'Awal cerita', a2: 'Lembah Oven', tk: 'Lawan Si Tungku', a3: 'Hutan Jamur', kp: 'Lawan Si Kapang', a4: 'Jalan Istana',
  gd: 'Gudang Istana', p1: 'Paduka · Fase 1', p2: 'Paduka · Fase 2', p3: 'Paduka · Fase 3', p3s: 'Paduka sadar', pl: 'Pulang (tamat)' };
const MAKS_D = 75;   // detik maksimal per jejak

exports.jejakGame = onCall({ memory: '256MiB', maxInstances: 20 }, async (req) => {
  const d0 = req.data || {};
  const pid = bersih(d0.pid, 40);
  if (!/^[a-z0-9_]{6,40}$/.test(pid)) throw new HttpsError('invalid-argument', 'pid');
  const uid = req.auth ? req.auth.uid : '';
  const key = uid ? 'u_' + uid : 'g_' + pid;
  const bi = Math.max(0, BAB.indexOf(bersih(d0.bab, 8)));
  const dev = d0.dev === 'hp' ? 'hp' : 'laptop';
  const baru = !!d0.baru;
  const sid = bersih(d0.s, 24);
  let det = Math.max(0, Math.min(MAKS_D, Math.round(num(d0.d, 0))));
  const now = Date.now(), hari = hariWib(now), bulan = hari.slice(0, 7);

  const pr = uid ? await peran(uid) : { staf: false };
  const staf = !!(pr.staf || d0.ms);
  const pref = db().doc('gamePemain/' + key);
  const href = db().doc('gameHarian/' + hari);
  const sref = db().doc('settings/jejakGameStat');
  const bref = db().doc('gameBulanan/' + bulan);
  const inc = admin.firestore.FieldValue.increment;

  await db().runTransaction(async (tx) => {
    const ps = await tx.get(pref);
    const p = ps.exists ? (ps.data() || {}) : null;
    const akhir = p ? num(p.lastMs, 0) : 0;
    // jangan biarkan jejak lebih cepat dari waktu nyata
    if (p && !baru && akhir) det = Math.min(det, Math.max(0, Math.round((now - akhir) / 1000) + 5));
    const hariBaru = !p || p.lastDay !== hari;
    const bulanBaru = !p || (p.lastMon || String(p.lastDay || '').slice(0, 7)) !== bulan;
    const sesiBaru = baru && (!p || p.sid !== sid);
    const lamaMax = p ? num(p.babMax, 0) : -1;
    const naik = bi > lamaMax;

    let prof = {};
    if (uid && (!p || sesiBaru || !p.name)) {
      const us = await tx.get(db().doc('users/' + uid));
      const u = us.exists ? (us.data() || {}) : {};
      prof = { name: bersih(u.name, 60) || 'Member', phone: bersih(u.phone || u.hp || u.wa, 20), outlet: bersih(u.homeOutlet || u.outlet, 60) };
    }
    const ts = admin.firestore.FieldValue.serverTimestamp();
    const upd = Object.assign({
      member: !!uid, uid, pid, staf, dev, last: ts, lastMs: now, lastDay: hari,
      babNow: BAB[bi], detik: inc(det), lastMon: bulan,
    }, prof);
    if (!p) Object.assign(upd, { first: ts, firstMs: now, sesi: 0, hari: 0, babMax: -1, tamat: false });
    if (sesiBaru) { upd.sesi = inc(1); upd.sid = sid; }
    if (hariBaru) upd.hari = inc(1);
    if (naik) { upd.babMax = bi; upd.babMaxId = BAB[bi]; }
    if (BAB[bi] === 'pl' && !(p && p.tamat)) { upd.tamat = true; upd.tamatMs = now; }
    tx.set(pref, upd, { merge: true });

    if (staf) return;   // staf/Master: tercatat di daftar saja, tidak masuk angka total
    const h = { hari, detik: inc(det) };
    if (sesiBaru) h.sesi = inc(1);
    if (hariBaru) { h.pemain = inc(1); h[uid ? 'member' : 'tamu'] = inc(1); h[dev] = inc(1); }
    if (!p) h.pemainBaru = inc(1);
    tx.set(href, h, { merge: true });

    const m = { bulan, detik: inc(det) };
    if (sesiBaru) m.sesi = inc(1);
    if (bulanBaru) { m.pemain = inc(1); m[uid ? 'member' : 'tamu'] = inc(1); m[dev] = inc(1); }
    if (!p) m.pemainBaru = inc(1);
    tx.set(bref, m, { merge: true });

    const s = { detik: inc(det) };
    if (sesiBaru) s.sesi = inc(1);
    if (!p) { s.pemain = inc(1); s[uid ? 'member' : 'tamu'] = inc(1); s[dev] = inc(1); }
    if (naik) for (let i = Math.max(0, lamaMax + 1); i <= bi; i++) s['r_' + BAB[i]] = inc(1);
    if (BAB[bi] === 'pl' && !(p && p.tamat)) s.tamat = inc(1);
    tx.set(sref, s, { merge: true });
  });
  return { ok: true };
});

// Rekap untuk admin (semua staf boleh baca)
exports.jejakGameAdmin = onCall({ memory: '256MiB', maxInstances: 5 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Masuk dulu ya.');
  const pr = await peran(req.auth.uid);
  if (!pr.staf) throw new HttpsError('permission-denied', 'Khusus staff.');
  const data = req.data || {};
  // Hapus catatan uji (Master/Admin Utama): hapus dok pemain + kurangi rekap harian pada hari terakhirnya (tidak mengubah total)
  if (data.aksi === 'hapusUji') {
    if (!pr.pengelola) throw new HttpsError('permission-denied', 'Khusus Master/Admin Utama.');
    const id = bersih(data.id, 60);
    if (!/^[gu]_[A-Za-z0-9_]{6,58}$/.test(id)) throw new HttpsError('invalid-argument', 'id');
    const ref = db().doc('gamePemain/' + id);
    const s = await ref.get();
    if (!s.exists) return { ok: true, ada: false };
    const x = s.data() || {};
    if (!x.staf && x.lastDay && x.lastDay === hariWib(num(x.firstMs, 0))) {
      const inc = admin.firestore.FieldValue.increment;
      const h = { pemain: inc(-1), pemainBaru: inc(-1), sesi: inc(-num(x.sesi, 0)), detik: inc(-num(x.detik, 0)) };
      h[x.member ? 'member' : 'tamu'] = inc(-1); h[x.dev === 'hp' ? 'hp' : 'laptop'] = inc(-1);
      await db().doc('gameHarian/' + x.lastDay).set(h, { merge: true });
      await db().doc('gameBulanan/' + x.lastDay.slice(0, 7)).set(h, { merge: true });
    }
    await ref.delete();
    return { ok: true, ada: true };
  }
  const urut = data.urut === 'detik' ? 'detik' : 'lastMs';
  const now = Date.now();
  const nb = BAB.map((k) => ({ k, n: BAB_N[k] }));
  const barisPemain = (d) => {
    const x = d.data() || {};
    return { id: d.id, name: x.name || '', phone: x.phone || '', outlet: x.outlet || '', member: !!x.member, staf: !!x.staf, dev: x.dev || '',
      detik: num(x.detik, 0), sesi: num(x.sesi, 0), hari: num(x.hari, 0), babMax: x.babMaxId || BAB[Math.max(0, num(x.babMax, 0))],
      babNow: x.babNow || '', tamat: !!x.tamat, first: num(x.firstMs, 0), last: num(x.lastMs, 0) };
  };
  const okBulan = (b) => /^20\d\d-(0[1-9]|1[0-2])$/.test(String(b || ''));
  // 15 Des — hemat read: bagian 'ringan' (1 read), 'ringkas' (total + hari ini + 1 dok per bulan),
  //   'hari' (rincian harian 1 bulan, hanya hari sejak catatan mulai), 'daftar' (pemain yang terakhir main di bulan itu).
  if (data.bagian === 'ringan') {
    const ss = await db().doc('settings/jejakGameStat').get();
    return { stat: ss.exists ? ss.data() : {} };
  }
  if (data.bagian === 'ringkas') {
    const [ss, hs, bs] = await Promise.all([
      db().doc('settings/jejakGameStat').get(),
      db().doc('gameHarian/' + hariWib(now)).get(),
      db().collection('gameBulanan').get(),
    ]);
    let bulanan = bs.docs.map((d) => Object.assign({}, d.data() || {}, { bulan: d.id }));
    // isi sekali bulan pertama (Des 2026) dari catatan yang sudah ada sebelum ringkasan bulanan dibuat
    const des = bulanan.find((b) => b.bulan === '2026-12');
    if (!des || !des.isi) {
      const hari = [];
      for (let t = Date.parse('2026-12-14T00:00:00+07:00'); t <= now && hariWib(t) <= '2026-12-31'; t += 86400000) hari.push(hariWib(t));
      const [hh, pp] = await Promise.all([db().getAll(...hari.map((h) => db().doc('gameHarian/' + h))), db().collection('gamePemain').get()]);
      const b = { bulan: '2026-12', isi: true, detik: 0, sesi: 0, pemainBaru: 0, pemain: 0, member: 0, tamu: 0, hp: 0, laptop: 0 };
      hh.forEach((s) => { if (!s.exists) return; const x = s.data() || {}; b.detik += num(x.detik, 0); b.sesi += num(x.sesi, 0); b.pemainBaru += num(x.pemainBaru, 0); });
      pp.forEach((s) => { const x = s.data() || {}; if (x.staf || !String(x.lastDay || '').startsWith('2026-12')) return; b.pemain++; b[x.member ? 'member' : 'tamu']++; b[x.dev === 'hp' ? 'hp' : 'laptop']++; });
      await db().doc('gameBulanan/2026-12').set(b);
      bulanan = bulanan.filter((x) => x.bulan !== '2026-12').concat([b]);
    }
    bulanan.sort((a, b) => (a.bulan < b.bulan ? 1 : -1));
    return { stat: ss.exists ? ss.data() : {}, hariIni: Object.assign({ hari: hariWib(now) }, hs.exists ? hs.data() : {}), bulanan, bab: nb };
  }
  if (data.bagian === 'hari') {
    if (!okBulan(data.bulan)) throw new HttpsError('invalid-argument', 'bulan');
    const hari = [];
    const [y, mo] = data.bulan.split('-').map(Number);
    for (let dd = 1; dd <= 31; dd++) {
      const h = data.bulan + '-' + String(dd).padStart(2, '0');
      if (new Date(Date.UTC(y, mo - 1, dd)).getUTCMonth() !== mo - 1) break;
      if (h < '2026-12-14' || h > hariWib(now)) continue;
      hari.push(h);
    }
    if (!hari.length) return { harian: [] };
    const hs = await db().getAll(...hari.map((h) => db().doc('gameHarian/' + h)));
    return { harian: hs.map((s, i) => Object.assign({ hari: hari[i] }, s.exists ? s.data() : {})).reverse() };
  }
  if (data.bagian === 'daftar') {
    if (!okBulan(data.bulan)) throw new HttpsError('invalid-argument', 'bulan');
    const [y, mo] = data.bulan.split('-').map(Number);
    const a = Date.UTC(y, mo - 1, 1) - 7 * 3600000, z = Date.UTC(y, mo, 1) - 7 * 3600000;
    const n = Math.min(500, Math.max(20, num(data.n, 300)));
    const ls = await db().collection('gamePemain').where('lastMs', '>=', a).where('lastMs', '<', z).orderBy('lastMs', 'desc').limit(n).get();
    const list = ls.docs.map(barisPemain);
    if (urut === 'detik') list.sort((p, q) => q.detik - p.detik);
    return { list, bab: nb, penuh: ls.size >= n };
  }
  const hariList = [];
  for (let i = 0; i < 14; i++) hariList.push(hariWib(now - i * 86400000));
  const [ss, hs, ls] = await Promise.all([
    db().doc('settings/jejakGameStat').get(),
    db().getAll(...hariList.map((h) => db().doc('gameHarian/' + h))),
    db().collection('gamePemain').orderBy(urut, 'desc').limit(Math.min(500, Math.max(20, num(data.n, 200)))).get(),
  ]);
  const harian = hs.map((s, i) => Object.assign({ hari: hariList[i] }, s.exists ? s.data() : {}));
  const list = ls.docs.map((d) => {
    const x = d.data() || {};
    return { id: d.id, name: x.name || '', phone: x.phone || '', outlet: x.outlet || '', member: !!x.member, staf: !!x.staf, dev: x.dev || '',
      detik: num(x.detik, 0), sesi: num(x.sesi, 0), hari: num(x.hari, 0), babMax: x.babMaxId || BAB[Math.max(0, num(x.babMax, 0))],
      babNow: x.babNow || '', tamat: !!x.tamat, first: num(x.firstMs, 0), last: num(x.lastMs, 0) };
  });
  return { stat: ss.exists ? ss.data() : {}, harian, list, bab: BAB.map((k) => ({ k, n: BAB_N[k] })) };
});
