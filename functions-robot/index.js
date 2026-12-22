// Analisa AI malam dijalankan server (owner 22 Des 2026: "pindahkan juga ke server agar lebih aman").
// Hitungan prediksi & saran per outlet hanya ada di kode web Forecast. Supaya angkanya persis sama, server membuka web itu
// sendiri dengan Chrome tanpa layar pukul 18.03 WIB (dicoba lagi 18.13 & 18.23 bila belum berhasil), menunggu datanya
// lengkap, lalu memanggil fungsi fcTanyaAI. Browser tim hanya cadangan mulai 18.35.
// Akun sementara: dibuat tiap jalan dengan password acak, peran Tamu (hanya melihat), dihapus lagi begitu selesai.
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const crypto = require('crypto');
const admin = require('firebase-admin');
admin.initializeApp();

const UID = 'sistem-analisa', EMAIL = UID + '@forecast.omaopa.fun', WEB = 'https://omaopa.fun/forecast/';
const MALAM_AKHIR = '2026-12-24';   // samakan dengan functions/forecast-ai.js & forecast/forecast-ai.js
const SDK = 'https://www.gstatic.com/firebasejs/12.14.0/';
const OPSI = { region: 'asia-southeast2', memory: '2GiB', cpu: 2, maxInstances: 1, concurrency: 1 };
const db = () => admin.firestore();
const wib = (o = 0) => new Date(Date.now() + 7 * 3600e3 + o * 864e5).toISOString().slice(0, 10);

async function hapusAkun() {
  await admin.auth().deleteUser(UID).catch((e) => { if (e.code !== 'auth/user-not-found') throw e; });
  await Promise.all(['forecastUsers/', 'forecastPresence/'].map((k) => db().doc(k + UID).delete()));
}
async function akunSementara(kerja) {
  await hapusAkun();
  const sandi = crypto.randomBytes(24).toString('base64url') + 'a1';
  try {
    await admin.auth().createUser({ uid: UID, email: EMAIL, password: sandi, displayName: 'Sistem' });
    await db().doc('forecastUsers/' + UID).set({ id: UID, name: 'Sistem', status: 'active', role: 'guest', createdAt: admin.firestore.FieldValue.serverTimestamp() });
    return await kerja(sandi);
  } finally { await hapusAkun().catch((e) => console.error('hapus akun sementara', e.message)); }
}

async function jalankan(uji) {
  return akunSementara(async (sandi) => {
    const t0 = Date.now(), chromium = (await import('@sparticuz/chromium')).default, puppeteer = (await import('puppeteer-core')).default;
    const br = await puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: 'shell', defaultViewport: { width: 1366, height: 860 } });
    const dt = () => Math.round((Date.now() - t0) / 1000), langkah = [];
    const catat = (s) => { langkah.push(dt() + 's ' + s); console.log('robot', dt() + 's', s); };
    try {
      const pg = await br.newPage();
      pg.on('pageerror', (e) => console.warn('halaman', String(e && e.message).slice(0, 200)));
      await pg.goto(WEB, { waitUntil: 'domcontentloaded', timeout: 60e3 });
      await pg.waitForSelector('#forecast-access-gate form', { timeout: 60e3 });
      catat('halaman masuk terbuka');
      await pg.evaluate(async (sdk, e, p) => { const a = await import(sdk + 'firebase-app.js'), u = await import(sdk + 'firebase-auth.js'); await u.signInWithEmailAndPassword(u.getAuth(a.getApp()), e, p); }, SDK, EMAIL, sandi);
      await pg.waitForFunction(() => window.__loadT && window.__loadT.finish && window.ForecastPredReady && window.ForecastAI, { timeout: 150e3, polling: 1000 });
      catat('web terbuka');
      // Draf tim di Buat forecast baru ikut tersinkron setelah tabnya dibuka.
      await pg.evaluate(() => { const b = document.querySelector('.focus-tabs [data-focus="forecast"]'); if (b) b.click(); });
      await pg.waitForFunction(() => window.ForecastAI._malamSiap(), { timeout: 240e3, polling: 2000 });
      await new Promise((r) => setTimeout(r, 5000));
      catat('data lengkap');
      await pg.evaluate((u) => { window.__robot = null; window.ForecastAI._malamServer(u).then((r) => { window.__robot = r; }, (e) => { window.__robot = { ok: false, alasan: String(e && e.message || e).slice(0, 200) }; }); }, !!uji);
      await pg.waitForFunction(() => window.__robot, { timeout: 560e3, polling: 2000 });
      const r = await pg.evaluate(() => window.__robot);
      catat(r.ok ? 'selesai' : 'tidak jalan: ' + r.alasan);
      return { ...r, detik: dt(), langkah };
    } finally { await br.close().catch(() => {}); }
  });
}

exports.fcAnalisaMalam = onSchedule({ ...OPSI, schedule: '3,13,23 18 * * *', timeZone: 'Asia/Jakarta', timeoutSeconds: 900, retryCount: 0 }, async () => {
  if (wib() > MALAM_AKHIR) return;
  const s = await db().doc('forecastAI/malam_' + wib(1)).get(), v = s.exists ? s.data() : {};
  if (['selesai', 'ditahan'].includes(v.state)) return;
  if (v.state === 'proses' && v.mulai && Date.now() - v.mulai.toMillis() < 8 * 60e3) return;
  const r = await jalankan(false);
  if (!r.ok) throw new Error('analisa malam belum jalan: ' + r.alasan);
});

// Uji tanpa biaya AI, khusus Master: server membuka web dan menyusun data, lalu melaporkan angkanya.
exports.fcAnalisaMalamUji = onCall({ ...OPSI, timeoutSeconds: 600 }, async (req) => {
  const uid = req.auth && req.auth.uid; if (!uid) throw new HttpsError('unauthenticated', 'Belum masuk.');
  const [f, s] = await Promise.all([db().doc('forecastUsers/' + uid).get(), db().doc('staff/' + uid).get()]);
  if (!((f.exists && f.data().status === 'active' && f.data().role === 'master') || (s.exists && s.data().master))) throw new HttpsError('permission-denied', 'Hanya Master.');
  return jalankan(true).catch((e) => ({ ok: false, alasan: String(e.message || e).slice(0, 400) }));
});
