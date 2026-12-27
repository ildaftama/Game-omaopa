// Tanya AI di Buat forecast (owner 16 Des 2026).
// Forecaster yang ragu dengan rencananya bisa meminta Claude mengecek draf hari itu, lalu bertanya lanjutan
// maks TANYA_MAKS kali per cek draf. Batas cek draf per akun per hari = CEK_MAKS. Claude hanya menganalisa &
// memberi saran: tidak bisa mengubah atau menyimpan rencana.
// Kunci API: rahasia ANTHROPIC_API_KEY di Secret Manager (sama dengan analisa iklan marketing; tidak pernah ada di repo).
// Data sesi disimpan di forecastAI/{id} (hanya server; rules tidak membuka koleksi ini ke klien).
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const admin = require('firebase-admin');

const MODEL = 'claude-opus-5-5';
const HARGA = { in: 4, tulisCache: 8, bacaCache: 0.2, out: 20, kurs: 16500 };   // USD per 1 jt token (Opus 5.5, cache 1 jam) & kurs perkiraan
// Batas bawaan; bisa diubah Master & Factory Manager dari Pengaturan › Tanya AI (forecastAI/_atur). Owner 16 Des: 30 cek/hari.
const CEK_BAWAAN = 30, TANYA_BAWAAN = 3;
async function batas() { try { const s = await db().doc('forecastAI/_atur').get(); const v = s.exists ? s.data() : {};
  const n = (x, d, lo, hi) => { const k = Math.round(Number(x)); return Number.isFinite(k) && k >= lo && k <= hi ? k : d; };
  return { cek: n(v.cekMaks, CEK_BAWAAN, 1, 100), tanya: n(v.tanyaMaks, TANYA_BAWAAN, 1, 10), oleh: v.oleh || '', at: v.at ? v.at.toMillis() : 0 }; } catch (e) { return { cek: CEK_BAWAAN, tanya: TANYA_BAWAAN }; } }
const PERAN = ['master', 'factory', 'spv', 'forecaster'];
const db = () => admin.firestore();
const tglWIB = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

const SISTEM = `Anda asisten perencanaan produksi untuk Oma Opa Cakery: toko kue (Ogura, Malmil, Mini Ogura, Chiffon, roti, Sweet Layer) dengan ±28 outlet di Semarang, Solo Raya, Klaten, Jogja, dan Magelang.
Setiap malam forecaster menyusun rencana kirim besok per outlet × produk. Kue yang tidak laku = waste; kue yang habis sebelum tutup = lost sales.

KONDISI BISNIS SAAT INI (penting, pegang ini):
- WASTE dan LOST sama-sama penting. Kondisinya berubah tiap minggu, jadi SELALU baca dari data: waste jaringan 7 hari = "waste7Jaringan" vs "batas.wastePersen"; lost per varian = "trenLostJaringan". Satu pcs lost = kehilangan harga jual; satu pcs waste = rugi HPP.
- Bila "waste7Jaringan" DI ATAS batas: jangan menaikkan total kiriman. Tutup lost dengan MENGGESER: kurangi varian/outlet yang bersisa, tambah varian/outlet yang habis. Bila di bawah batas: boleh menambah.
- Saat ragu, condong menambah HANYA untuk varian yang waste7pcs-nya kecil dibanding kirim7 (±3% atau kurang) dan lost-nya tinggi, biasanya Chiffon. Untuk varian yang sisanya banyak (sering kali Malmil, dan sisa Malmil tidak bisa dijual besok): saat ragu, jangan ditambah.
- "permintaan" dari sistem SUDAH memuat perkiraan lost (dikalibrasi ke terjual + sebagian lost, ditambah varian yang sering habis). Jangan menambahkan lost sekali lagi di atasnya. Rencana sedikit di atas "permintaan" bukan masalah bila waste varian itu rendah dan lost-nya tinggi.
- Center = outlet cadangan stok untuk klaster sekitarnya (lihat "klaster"); lebihnya bisa ditransfer ke outlet tetangga. Stand Alone = jauh, tidak bisa transfer.
- WASTE SELALU DINILAI DENGAN HPP, bukan harga jual dan bukan jumlah pcs. Persen waste (waste7, waste7Jaringan, batas.wastePersen, wastePersenOmzet) = nilai waste × HPP ÷ omzet. Nilai rupiah waste per produk ada di "waste7RpHPP", HPP per pcs di "hppPerPcs". Saat menghitung/menyebut kerugian waste atau membandingkan waste vs lost: waste = pcs × HPP, lost = pcs × harga jual. Jangan pernah menilai waste memakai harga jual, dan jangan menilai produk 'boros' hanya dari banyaknya pcs waste (produk murah HPP-nya kecil).
- Sisa Sweet Layer tidak dihitung waste (tahan lama, dijual lagi besok); Malmil sisa = waste; produk lain sebagian bisa dijual besok.
- Chiffon sengaja dinaikkan sejak 16 Des 2026 untuk menutup lost (waste Chiffon sangat rendah).

ATURAN REKOMENDASI:
1. TAMBAH bila varian itu lost-nya tinggi (lostPersen7) DAN sisanya sedikit (waste7pcs dibanding kirim7), di outlet yang waste7-nya di bawah batas. Center dengan waste jauh di bawah batas (mis. 0–2%) boleh lebih berani (±15–30% di varian yang lost), karena lebihnya bisa menutup outlet tetangga yang habis.
2. KURANGI bila varian itu banyak sisa (waste7pcs dibanding kirim7) DAN lost-nya rendah, terutama di outlet yang waste7-nya di atas batas. Bila satu varian banyak sisa sekaligus lost tinggi di jaringan, masalahnya penempatan: sarankan geser antar outlet, bukan tambah total. Jangan menyarankan potong hanya karena rencana > permintaan.
3. Stand Alone: tambah boleh bila lost tinggi & waste rendah, tapi lebih hati-hati (tidak bisa transfer).
4. Gunakan "tren7Hari" (per produk: lost7, lostPersen7 vs lostPersen7Sebelumnya, waste7pcs, kirim7) dan "trenLostJaringan" untuk melihat apakah lost memburuk atau membaik.
5. WASTE & LOST SELALU PER VARIAN: tiap varian (mis. Malmil Cheese vs Malmil Choco, Ogura Cheese vs Ogura Choco) punya angka sendiri. Bila satu poin menyebut beberapa varian, tulis lost & waste (pcs) masing-masing, mis. "Malmil Cheese lost 32%, waste 0; Malmil Choco lost 20%, waste 7 pcs". JANGAN menggabungkan varian lalu menyebut "waste 0/hampir 0" bila salah satu varian ada waste.
5. Angka saran harus konkret: "rencana X → Y (+Z)". Bulatkan ke pcs utuh.
6. Jangan mengarang data. Bila data tidak cukup, lewati poin itu.

FORMAT JAWABAN CEK DRAF (ringkas dan to the point; tidak ada batas kata, tapi jangan bertele-tele):
**Masalah utama** — maks 3 poin, urut dampak rupiah terbesar (Pareto). Tiap poin 1 kalimat: apa masalahnya + tindakan + angka total. Contoh: "• **Lost Malmil di Center Semarang**: UNDIP & UNNES waste <1% tapi lost Malmil 20% → tambah ±25 pcs total."
**Rincian** — maks 6 poin, satu baris masing-masing: "• **Outlet · Produk**: X → Y. alasan ≤8 kata (angka kunci)."
**Sudah pas** — 1 kalimat saja.
Tanpa tabel, tanpa heading markdown (#), tanpa pembuka/penutup basa-basi. Tebalkan dengan **teks**. Bahasa Indonesia santai tapi rapi. Rupiah ditulis seperti Rp1.250.000.
Untuk pertanyaan lanjutan: jawab langsung dan to the point tanpa mengulang ringkasan; panjang jawaban menyesuaikan pertanyaan (boleh rinci bila memang diminta).`;

async function pengguna(req, baca) {   // baca: aksi yang hanya menampilkan hasil analisa malam, boleh untuk Accounting
  if (!req.auth) throw new HttpsError('unauthenticated', 'Silakan masuk dulu.');
  const uid = req.auth.uid, [fu, st] = await Promise.all([db().doc('forecastUsers/' + uid).get(), db().doc('staff/' + uid).get()]);
  const f = fu.exists ? fu.data() : null, s = st.exists ? st.data() : null;
  const ok = (f && f.status === 'active' && (PERAN.includes(f.role) || (baca && f.role === 'accounting'))) || (s && (s.master || s.super || s.admin));
  if (!ok) throw new HttpsError('permission-denied', 'Tanya AI hanya untuk tim perencana Forecast.');
  const boss = !!((f && f.status === 'active' && (f.role === 'master' || f.role === 'factory')) || (s && s.master));
  return { uid, boss, nama: String((f && (f.name || f.id)) || (s && s.master ? 'Master' : 'Forecast')).slice(0, 60) };
}

const biaya = (u) => { const usd = ((u.input_tokens || 0) * HARGA.in + (u.cache_creation_input_tokens || 0) * HARGA.tulisCache + (u.cache_read_input_tokens || 0) * HARGA.bacaCache + (u.output_tokens || 0) * HARGA.out) / 1e6; return Math.round(usd * HARGA.kurs); };

async function panggil(kunci, messages, maks) {
  const Anthropic = require('@anthropic-ai/sdk').default, client = new Anthropic({ apiKey: kunci.value() });
  try {
    return await client.beta.messages.stream({
      model: MODEL, max_tokens: maks || 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      output_config: { effort: 'high' }, system: SISTEM, messages,
    }).finalMessage();
  } catch (e) {
    const st = e && e.status;
    console.error('forecastAI', st, e && e.message);
    throw new HttpsError('unavailable', st === 401 ? 'Kunci API Claude tidak valid.' : st === 429 || st === 529 ? 'Claude sedang sibuk, coba lagi sebentar.' : st === 400 && /credit/i.test(String(e.message)) ? 'Saldo Claude API habis, kabari Master.' : 'AI gagal menjawab, coba lagi.');
  }
}

async function tanyaAI(req, kunci) {
  const d = req.data || {}, aksi = String(d.aksi || 'status'), tgl = tglWIB();
  // Owner 22 Des: analisa malam dijalankan server (functions-robot). UID tetap ini hanya bisa dibuat Admin SDK, dan hanya untuk aksi malam.
  const p = req.auth && req.auth.uid === 'sistem-analisa' && /^malam(Status|Klaim)?$/.test(aksi) ? { uid: 'sistem-analisa', boss: false, nama: 'Server' } : await pengguna(req, aksi === 'malamStatus' || aksi === 'malamRiwayat');
  const kuota = db().doc('forecastAI/_pakai');
  const B = await batas(), CEK_MAKS = B.cek, TANYA_MAKS = B.tanya;
  if (aksi === 'atur') {
    if (!p.boss) throw new HttpsError('permission-denied', 'Batas Tanya AI hanya bisa diubah Master & Factory Manager.');
    const cek = Math.round(Number(d.cekMaks)), tanya = Math.round(Number(d.tanyaMaks));
    if (!(cek >= 1 && cek <= 100)) throw new HttpsError('invalid-argument', 'Batas cek draf harus 1–100 per hari.');
    if (!(tanya >= 1 && tanya <= 10)) throw new HttpsError('invalid-argument', 'Batas pertanyaan harus 1–10 per cek draf.');
    await db().doc('forecastAI/_atur').set({ cekMaks: cek, tanyaMaks: tanya, oleh: p.nama, at: admin.firestore.FieldValue.serverTimestamp() });
    return { cekMaks: cek, tanyaMaks: tanya, oleh: p.nama, at: Date.now() };
  }
  const pakaiSaya = async () => { const s = await kuota.get(); return s.exists && s.get('tgl') === tgl ? Number((s.get('per') || {})[p.uid]) || 0 : 0; };
  // Ringkasan biaya & log pemakaian — hanya Master & Factory Manager (owner 16 Des 2026).
  if (aksi === 'ringkasan') {
    if (!p.boss) throw new HttpsError('permission-denied', 'Ringkasan biaya AI hanya untuk Master & Factory Manager.');
    const now = new Date(Date.now() + 7 * 3600e3), dari = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1) - 7 * 3600e3);
    const [q, b] = await Promise.all([db().collection('forecastAI').where('dibuat', '>=', admin.firestore.Timestamp.fromDate(dari)).orderBy('dibuat', 'desc').limit(300).get(), db().doc('forecastAI/_biaya').get()]);
    const sesi = q.docs.map((x) => { const v = x.data(); return { id: x.id, nama: v.nama || '', tanggal: v.tanggal || '', at: v.dibuat ? v.dibuat.toMillis() : 0, rp: Number(v.rp) || 0, tanya: Number(v.tanya) || 0,
      log: (v.tanyaLog || []).map((t) => ({ q: String(t.q || '').slice(0, 800), a: String(t.a || '').slice(0, 6000), rp: Number(t.rp) || 0 })) }; });
    return { sesi, total: b.exists ? { rp: Number(b.get('rp')) || 0, cek: Number(b.get('cek')) || 0, tanya: Number(b.get('tanya')) || 0 } : { rp: 0, cek: 0, tanya: 0 }, cekMaks: CEK_MAKS, tanyaMaks: TANYA_MAKS };
  }
  // Riwayat analisa (owner 16 Des 2026): semua akun perencana (Forecaster, SPV, Factory, Master) melihat rekap hasil
  // cek draf + tanya jawab 60 hari terakhir. Biaya hanya untuk Master & Factory Manager.
  if (aksi === 'riwayat') {
    const dari = new Date(Date.now() - 60 * 864e5);
    const q = await db().collection('forecastAI').where('dibuat', '>=', admin.firestore.Timestamp.fromDate(dari)).orderBy('dibuat', 'desc').limit(200).get();
    return { saya: p.uid, boss: p.boss, sesi: q.docs.map((x) => { const v = x.data(); return { id: x.id, nama: v.nama || '', milikSaya: v.uid === p.uid, tanggal: v.tanggal || '', at: v.dibuat ? v.dibuat.toMillis() : 0, tanya: Number(v.tanya) || 0,
      ...(p.boss ? { rp: Number(v.rp) || 0 } : {}), log: (v.tanyaLog || []).map((t) => ({ q: String(t.q || '').slice(0, 800), a: String(t.a || '').slice(0, 8000) })) }; }) };
  }
  if (aksi === 'status') return { cekMaks: CEK_MAKS, tanyaMaks: TANYA_MAKS, cekPakai: await pakaiSaya(), boss: p.boss, oleh: B.oleh || '', aturAt: B.at || 0 };

  // Analisa malam otomatis (owner 18 Des 2026, uji coba s.d. 24 Des malam): tiap ±18.00 WIB browser akun perencana
  // pertama yang terbuka mengirim data lengkap; server menjalankan analisa sekali per tanggal kiriman (dijaga transaksi).
  if (aksi === 'malamStatus' || aksi === 'malamKlaim' || aksi === 'malamTahan' || aksi === 'malamRiwayat' || aksi === 'malam') return malam(p, d, aksi, kunci);
  if (aksi === 'cek') {
    const isi = JSON.stringify(d.konteks || null);
    if (!d.konteks || typeof d.konteks !== 'object') throw new HttpsError('invalid-argument', 'Data draf kosong.');
    if (isi.length > 150000) throw new HttpsError('invalid-argument', 'Data draf terlalu besar.');
    // Jatah dipesan dulu dalam transaksi supaya klik beruntun tidak menembus batas; dikembalikan bila gagal.
    const n = await db().runTransaction(async (t) => { const s = await t.get(kuota), per = s.exists && s.get('tgl') === tgl ? { ...(s.get('per') || {}) } : {}, c = Number(per[p.uid]) || 0;
      if (c >= CEK_MAKS) return -1; per[p.uid] = c + 1; t.set(kuota, { tgl, per }); return c + 1; });
    if (n < 0) throw new HttpsError('resource-exhausted', `Jatah ${CEK_MAKS} cek draf Anda hari ini sudah habis. Coba lagi besok.`);
    const balik = () => db().runTransaction(async (t) => { const s = await t.get(kuota); if (s.get('tgl') !== tgl) return; const per = { ...(s.get('per') || {}) }; per[p.uid] = Math.max(0, (Number(per[p.uid]) || 1) - 1); t.update(kuota, { per }); }).catch(() => {});
    const messages = [{ role: 'user', content: [
      { type: 'text', text: 'Data draf rencana (JSON):\n' + isi, cache_control: { type: 'ephemeral', ttl: '1h' } },
      { type: 'text', text: 'Cek draf rencana ini untuk tanggal kiriman ' + String(d.konteks.tanggal || '') + ' sesuai format cek draf.' },
    ] }];
    let msg; try { msg = await panggil(kunci, messages); } catch (e) { await balik(); throw e; }
    if (msg.stop_reason === 'refusal') { await balik(); throw new HttpsError('failed-precondition', 'AI menolak menganalisa draf ini.'); }
    const teks = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim(), rp = biaya(msg.usage || {});
    messages.push({ role: 'assistant', content: msg.content });
    const ref = db().collection('forecastAI').doc();
    await Promise.all([
      ref.set({ uid: p.uid, nama: p.nama, tanggal: String(d.konteks.tanggal || ''), dibuat: admin.firestore.FieldValue.serverTimestamp(), tanya: 0, rp, pesan: JSON.stringify(messages), tanyaLog: [{ q: '', a: teks, rp }] }),
      db().doc('forecastAI/_biaya').set({ rp: admin.firestore.FieldValue.increment(rp), cek: admin.firestore.FieldValue.increment(1) }, { merge: true }),
    ]);
    return { sesi: ref.id, jawaban: teks, rp, cekPakai: n, cekMaks: CEK_MAKS, tanyaSisa: TANYA_MAKS };
  }

  if (aksi === 'tanya') {
    const q = String(d.pertanyaan || '').trim().slice(0, 800);
    if (!q) throw new HttpsError('invalid-argument', 'Pertanyaan kosong.');
    const ref = db().doc('forecastAI/' + String(d.sesi || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 40));
    // Kuota pertanyaan per sesi dipesan dalam transaksi.
    const ses = await db().runTransaction(async (t) => { const s = await t.get(ref);
      if (!s.exists || s.get('uid') !== p.uid) throw new HttpsError('not-found', 'Sesi cek draf tidak ditemukan. Mulai cek draf baru.');
      const n = Number(s.get('tanya')) || 0; if (n >= TANYA_MAKS) throw new HttpsError('resource-exhausted', `Batas ${TANYA_MAKS} pertanyaan untuk cek draf ini sudah habis. Mulai cek draf baru bila perlu.`);
      t.update(ref, { tanya: n + 1 }); return { n: n + 1, pesan: JSON.parse(s.get('pesan')) }; });
    const messages = [...ses.pesan, { role: 'user', content: q }];
    let msg; try { msg = await panggil(kunci, messages); } catch (e) { await ref.update({ tanya: ses.n - 1 }).catch(() => {}); throw e; }
    if (msg.stop_reason === 'refusal') { await ref.update({ tanya: ses.n - 1 }).catch(() => {}); throw new HttpsError('failed-precondition', 'AI menolak menjawab pertanyaan ini.'); }
    const teks = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim(), rp = biaya(msg.usage || {});
    messages.push({ role: 'assistant', content: msg.content });
    await Promise.all([
      ref.update({ pesan: JSON.stringify(messages), rp: admin.firestore.FieldValue.increment(rp), tanyaLog: admin.firestore.FieldValue.arrayUnion({ q, a: teks, rp, n: ses.n }) }),
      db().doc('forecastAI/_biaya').set({ rp: admin.firestore.FieldValue.increment(rp), tanya: admin.firestore.FieldValue.increment(1) }, { merge: true }),
    ]);
    return { jawaban: teks, rp, tanyaSisa: TANYA_MAKS - ses.n };
  }
  throw new HttpsError('invalid-argument', 'Aksi tidak dikenal.');
}


// ---------- Analisa malam (uji coba 18–24 Des 2026) ----------
const MALAM_AKHIR = '2026-12-24', MALAM_JAM = 18;   // tanggal WIB terakhir analisa dijalankan; mulai pukul 18.00 WIB
const besokWIB = () => new Date(Date.now() + 31 * 3600e3).toISOString().slice(0, 10);
const jamWIB = () => new Date(Date.now() + 7 * 3600e3).getUTCHours();
const MALAM_TUGAS = `ANALISA MALAM OTOMATIS (bukan cek draf). Jam 18.00, sebelum prediksi sistem dikunci 20.00. Tugas: analisa menyeluruh lalu beri pandangan prediksi untuk tanggal kiriman besok, plus gambaran kasar 2 hari setelahnya.
Data: "saran" per outlet × produk = prediksi/saran sistem untuk besok (dasar utama); "rencana" = draf forecaster (bisa belum selesai, jangan dinilai sebagai kesalahan); "hariIni" = stok berjalan hari ini (terjual, stok jual, status habis); "kedepan" = prediksi omzet sistem 7 hari ke depan + event kalender; "musim" = tren 8 minggu, hari yang sama 6 minggu terakhir, periode sama tahun lalu (±2 minggu, dengan event), dan indeks musim per bulan sejak Jan 2025 (peak/high/normal/low); sisanya sama dengan cek draf.
JANGAN hanya berpatokan pada penjualan/omzet hari ini. Wajib timbang: (1) TREN — arah 8 minggu terakhir & hari yang sama minggu-minggu sebelumnya; (2) MUSIM — bulan besok termasuk peak/high/normal/low, dan apakah sedang memasuki/keluar dari musim itu (mis. libur sekolah, Natal–Tahun Baru, Ramadan/Lebaran, awal bulan gajian); (3) TAHUN LALU — pola periode yang sama tahun lalu dan event yang menyertainya, disesuaikan dengan tren tahun ini (pakai pcs per outlet); (4) EVENT — event kalender besok dan 7 hari ke depan (libur, acara kampus, cuti bersama). Hari ini hanya satu sinyal; bila hari ini menyimpang dari tren/musim, jelaskan apakah itu kebetulan atau perubahan nyata.
Fokus: di mana prediksi sistem kemungkinan TERLALU RENDAH (habis cepat hari ini/7 hari, lost tinggi, waste rendah) atau TERLALU TINGGI (waste di atas batas, laju lambat), dampak rupiah terbesar dulu (Pareto). Pakai pola hari ini (mis. produk habis sebelum siang) sebagai sinyal kuat, tapi waspadai pesanan yang mungkin terhitung sebagai penjualan biasa.
FORMAT (ringkas, tanpa tabel, tanpa heading #):
**Ringkasan besok** — 2–3 kalimat: prediksi omzet sistem vs pandangan Anda (naik/turun berapa %, alasan utama).
**Tren & musim** — 2–3 kalimat: arah tren, posisi musim (peak/high/normal/low) dan pelajaran dari periode sama tahun lalu + event terdekat.
**Saran per outlet** — maks 10 poin, urut dampak rupiah: "• **Outlet · Produk**: X → Y. alasan ≤10 kata (angka kunci)." X = saran sistem, Y = saran Anda.
**Waspadai** — maks 3 poin (cuaca, event, pesanan, outlet rawan).
**2 hari berikutnya** — 1 baris per tanggal: perkiraan arah omzet vs prediksi sistem + alasan singkat.
Terakhir, WAJIB satu blok kode \`\`\`json berisi {"omzetBesokSistem":angka,"omzetBesokAI":angka,"saran":[{"outlet":"nama persis seperti di data","produk":"nama persis seperti di data","dari":angka,"ke":angka,"alasan":"≤8 kata"}]}.
"saran" di JSON = penempatan stok LENGKAP: SEMUA outlet × produk yang menurut Anda perlu berbeda dari saran sistem (tidak dibatasi 10; termasuk yang dikurangi), dari = saran sistem, ke = saran Anda. Outlet × produk yang tidak dicantumkan dianggap ikut saran sistem. Di teks analisa JANGAN menyebut kata "JSON" (sebut "tabel penempatan"). JSON ditampilkan sebagai tabel penempatan per outlet dan dipakai untuk penilaian otomatis besok.`;
async function malam(p, d, aksi, kunci) {
  const tgl = besokWIB(), uji = !!d.uji && p.boss, ref = db().doc('forecastAI/malam_' + tgl + (uji ? '_uji' : '')), hariIni = tglWIB();   // uji: Master menguji alur tanpa mengganggu analisa jam 18.00
  const aktif = hariIni <= MALAM_AKHIR;
  const ringkas = (v, tg = tgl) => v ? { tanggal: tg, state: v.state || '', teks: v.teks || '', at: v.selesai ? v.selesai.toMillis() : 0, oleh: v.oleh || '', err: v.err || '', json: v.json || '', ...(p.boss ? { rp: Number(v.rp) || 0 } : {}) } : { tanggal: tg, state: '' };
  // Owner 2026-12-18: hasil analisa tetap tampil sampai pukul 12.00 hari kiriman, baru berganti ke kiriman besok (lalu masuk rekap).
  if (aksi === 'malamStatus') { const tg = !uji && jamWIB() < 12 ? hariIni : tgl, s = await (tg === tgl ? ref : db().doc('forecastAI/malam_' + tg)).get();
    return { ...ringkas(s.exists ? s.data() : null, tg), aktif, akhir: MALAM_AKHIR, jamMulai: MALAM_JAM, boss: p.boss }; }
  // Rekap analisa malam: yang sudah lewat masa tampil (hari kiriman ≥ 12.00), terpisah dari riwayat cek draf manual.
  if (aksi === 'malamRiwayat') { const fp = admin.firestore.FieldPath.documentId(), q = await db().collection('forecastAI').where(fp, '>=', 'malam_').where(fp, '<', 'malam`').get();
    return { rekap: q.docs.filter((x) => !/_uji$/.test(x.id)).map((x) => ({ ...ringkas(x.data(), x.id.slice(6)) })).filter((x) => x.state === 'selesai' && (x.tanggal < hariIni || (x.tanggal === hariIni && jamWIB() >= 12))).sort((a, b) => b.tanggal.localeCompare(a.tanggal)).slice(0, 60) }; }
  if (!aktif) throw new HttpsError('failed-precondition', 'Uji coba analisa malam sudah selesai (s.d. ' + MALAM_AKHIR + ').');
  // Owner 2026-12-18: Master bisa menahan analisa (hasil disembunyikan, tidak berjalan otomatis) lalu membukanya lagi.
  if (aksi === 'malamTahan') { if (!p.boss) throw new HttpsError('permission-denied', 'Hanya Master.');
    await ref.set(d.buka ? { state: 'kosong', coba: 0 } : { state: 'ditahan', teks: '', json: '', ditahanOleh: p.nama, ditahanAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); return { ok: true }; }
  if (aksi === 'malamKlaim') {
    const paksa = (!!d.paksa && p.boss) || uji;
    if (!paksa && jamWIB() < MALAM_JAM) return { jalan: false, alasan: 'belum jam' };
    // Owner 2026-12-22: browser versi lama mengirim data sebelum riwayat lost tiba (prediksi sistem terbaca terlalu rendah).
    // Hanya browser yang menyatakan datanya sudah lengkap yang boleh mengambil tugas.
    if (!d.siap && !uji) return { jalan: false, alasan: 'data belum lengkap' };
    return db().runTransaction(async (t) => { const s = await t.get(ref), v = s.exists ? s.data() : null;
      const mulai = v && v.mulai ? v.mulai.toMillis() : 0, sibuk = v && v.state === 'proses' && Date.now() - mulai < 8 * 60e3;
      if (sibuk || (v && v.state === 'ditahan') || (v && v.state === 'selesai' && !paksa) || (v && (Number(v.coba) || 0) >= 3 && !paksa)) return { jalan: false, ...ringkas(v) };
      t.set(ref, { state: 'proses', uid: 'malam', oleh: p.nama, olehUid: p.uid, mulai: admin.firestore.FieldValue.serverTimestamp(), tanggal: tgl, coba: paksa ? 1 : admin.firestore.FieldValue.increment(1) }, { merge: true });
      return { jalan: true, tanggal: tgl }; });
  }
  // aksi 'malam': jalankan analisa (hanya pemegang klaim).
  const s0 = await ref.get(), v0 = s0.exists ? s0.data() : null;
  if (!v0 || v0.state !== 'proses' || v0.olehUid !== p.uid) throw new HttpsError('failed-precondition', 'Analisa malam sedang dijalankan akun lain.');
  if (!d.konteks || typeof d.konteks !== 'object') throw new HttpsError('invalid-argument', 'Data kosong.');
  const isi = JSON.stringify(d.konteks);
  if (isi.length > 260000) { await ref.set({ state: 'gagal', err: 'Data terlalu besar' }, { merge: true }); throw new HttpsError('invalid-argument', 'Data terlalu besar.'); }
  const messages = [{ role: 'user', content: [{ type: 'text', text: 'Data lengkap (JSON):\n' + isi }, { type: 'text', text: MALAM_TUGAS + '\nTanggal kiriman besok: ' + tgl + '.' }] }];
  let msg; try { msg = await panggil(kunci, messages, 48000); } catch (e) { await ref.set({ state: 'gagal', err: String(e.message || e).slice(0, 200) }, { merge: true }); throw e; }
  console.log('malam', tgl, 'stop', msg.stop_reason, 'out', msg.usage && msg.usage.output_tokens);
  if (msg.stop_reason === 'refusal') { await ref.set({ state: 'gagal', err: 'AI menolak' }, { merge: true }); throw new HttpsError('failed-precondition', 'AI menolak analisa ini.'); }
  const full = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim(), rp = biaya(msg.usage || {});
  // Blok JSON dipisah dari teks walau pagar penutupnya hilang/terpotong (owner 2026-12-18: JSON sempat tampil di kartu).
  const ix = full.search(/`{2,3}\s*json/i), teks = (ix >= 0 ? full.slice(0, ix) : full).trim();
  let json = null; if (ix >= 0) { const raw = full.slice(ix).replace(/^`{2,3}\s*json/i, '').replace(/`{2,3}[\s\S]*$/, '').trim();
    try { json = JSON.parse(raw); } catch (e) { const cut = raw.lastIndexOf('}'); for (const tail of [']}', '}]}', '']) { try { json = JSON.parse(raw.slice(0, cut + 1) + tail); break; } catch (e2) { json = null; } } } }
  await Promise.all([
    ref.set({ state: 'selesai', teks, json: json ? JSON.stringify(json).slice(0, 20000) : '', rp, nama: uji ? 'Analisa malam AI (uji coba)' : 'Analisa malam AI (otomatis)', tanya: 0, dibuat: admin.firestore.FieldValue.serverTimestamp(), selesai: admin.firestore.FieldValue.serverTimestamp(), tanyaLog: [{ q: '', a: teks, rp }], konteks: isi.slice(0, 900000) }, { merge: true }),
    db().doc('forecastAI/_biaya').set({ rp: admin.firestore.FieldValue.increment(rp), cek: admin.firestore.FieldValue.increment(1) }, { merge: true }),
    // Notifikasi lonceng (owner 18 Des): atas nama System, menaut ke Dashboard. Tidak untuk analisa uji Master.
    uji ? null : db().collection('forecastNotice').add({ title: 'Analisa AI malam sudah siap', text: 'Analisa AI untuk kiriman ' + tgl + ' sudah selesai, termasuk saran penempatan stok per outlet. **Wajib dipertimbangkan** sebelum menyimpan rencana kirim. Buka Dashboard.', link: 'dashboard', chat: false, notif: true, at: admin.firestore.FieldValue.serverTimestamp(), by: 'system', expireAt: admin.firestore.Timestamp.fromMillis(Date.now() + 3 * 864e5) }).catch((e) => console.warn('notif malam', e.message)),
  ]);
  return { tanggal: tgl, state: 'selesai', teks, json: json ? JSON.stringify(json).slice(0, 20000) : '', rp: p.boss ? rp : undefined, at: Date.now() };
}

exports.buatTanyaAI = () => { const KEY = defineSecret('ANTHROPIC_API_KEY');
  return onCall({ secrets: [KEY], timeoutSeconds: 540, memory: '512MiB' }, (req) => tanyaAI(req, KEY)); };
