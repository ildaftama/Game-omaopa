// Ruang Kerja divisi (owner 29 Des 2026): program, papan tugas, diskusi, dan monitoring dalam satu tempat.
// Semua lewat fungsi server ruangKerja, jadi tidak perlu aturan Firestore baru. Data per divisi:
//   ruangKerja/{divisi}                         = { rev, av, tema, kal } rev naik setiap ada perubahan (halaman cukup membaca ini untuk tahu ada yang baru), av naik bila daftar staf berubah
//   Google Calendar dan email staf: lihat kalender.js
//   ruangKerja/{divisi}/program/{id}            = program: nama, tujuan, target (kalimat) + ukur { kata, apa, dari, ke } + hasil [{ t, v, uid, nama }], penanggung jawab, jadwal, status
//   ruangKerja/{divisi}/kartu/{id}              = tindakan / kartu papan (program '' = tugas di luar program)
//   ruangKerja/{divisi}/kartu/{id}/komentar/{id} dan ruangKerja/{divisi}/tanya/{id} = pesan + balasan
// Hak: Master & manajer = semuanya; staf = kartu miliknya (geser sampai "Perlu dicek", checklist, tautan), bertanya, berkomentar.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const mk = require('./marketing');
const P = require('./peran');
const kalender = require('./kalender');
const db = () => admin.firestore();
const NAIK = (n) => admin.firestore.FieldValue.increment(n);

const KOLOM = ['belum', 'kerja', 'cek', 'selesai'];
const gagal = (kode, pesan) => { throw new HttpsError(kode, pesan); };
const teks = (s, n) => String(s == null ? '' : s).replace(/\r/g, '').trim().slice(0, n);
const idBersih = (s) => (/^[A-Za-z0-9_-]{1,40}$/.test(String(s || '')) ? String(s) : gagal('invalid-argument', 'Data tidak dikenal.'));
const idKecil = () => Math.random().toString(36).slice(2, 10);
const tanggal = (s) => { const t = teks(s, 10); if (!t) return ''; const d = new Date(t + 'T00:00:00Z'); return /^\d{4}-\d\d-\d\d$/.test(t) && !isNaN(d) && d.toISOString().slice(0, 10) === t ? t : gagal('invalid-argument', 'Tanggal belum benar.'); };
const jadwal = (d) => { const mulai = tanggal(d.mulai), tenggat = tanggal(d.tenggat); if (mulai && tenggat && mulai > tenggat) gagal('invalid-argument', 'Tanggal mulai tidak boleh setelah tenggat.'); return { mulai, tenggat }; };
// Angka target program, formatnya sama dengan Planning Cerita: "Menaikkan penjualan dari 100 juta ke 120 juta".
const ukuran = (u) => {
  if (!u || !teks(u.apa, 120)) return null;
  const kata = ['menaikkan', 'menurunkan', 'menyelesaikan'].includes(u.kata) ? u.kata : gagal('invalid-argument', 'Jenis target tidak dikenal.'), polos = kata === 'menyelesaikan';
  const dari = polos ? '' : teks(u.dari, 24), ke = polos ? '' : teks(u.ke, 24); if (!dari !== !ke) gagal('invalid-argument', 'Isi angka sekarang dan angka targetnya.');
  return { kata, apa: teks(u.apa, 120), dari, ke };
};
const tautan = (l) => (Array.isArray(l) ? l : []).slice(0, 10).map((x) => ({ t: teks(x && x.t, 80), u: teks(x && x.u, 500) })).filter((x) => x.u).map((x) => (/^https?:\/\/[^\s]+$/i.test(x.u) ? x : gagal('invalid-argument', 'Tautan harus diawali https://')));

// Divisi yang punya Ruang Kerja. Divisi baru cukup menambah satu entri: siapa pemanggilnya dan siapa anggotanya.
// GM dan Master bukan staf divisi, jadi tidak masuk daftar anggota (owner 29 Des 2026); aksesnya tetap penuh.
const DIVISI = {
  marketing: {
    async kenali(req) {
      const p = await mk.pengguna(req);
      if (!p.master && !p.jenis.tabs.includes('ruang')) gagal('permission-denied', 'Jenis akunmu belum boleh membuka Ruang Kerja.');
      return { uid: p.uid, nama: teks(p.nama, 60) || (p.master ? 'Master' : 'Tanpa nama'), peran: p.master ? 'master' : p.jenis.id === 'manajer' || p.jenis.kelolaAkun ? 'manajer' : 'staf' };
    },
    async anggota() {
      const [us, ak, jenis] = await Promise.all([db().collection('forecastUsers').where('status', '==', 'active').get(), db().collection('marketingAkses').get(), mk.bacaJenis()]);
      const punya = {}; ak.forEach((x) => { punya[x.id] = x.get('jenis'); });
      return us.docs.map((x) => {
        const v = x.data(), j = jenis.find((y) => y.id === punya[x.id]) || jenis.find((y) => y.id === (v.role === 'marketing' ? 'staf' : 'pemantau'));
        return v.role !== 'master' && v.role && j && j.tabs.includes('ruang') ? { uid: x.id, nama: teks(v.name || v.id, 60) } : null;
      }).filter(Boolean);
    },
  },
  // HRD (owner 29 Des 2026): akun dan peran sama dengan /hrd. Yang boleh membuka halaman HRD boleh membuka Ruang Kerja HRD;
  // peran bertingkat manajer mengelola, peran HRD lainnya staf.
  hrd: {
    async kenali(req) {
      if (!req.auth) gagal('unauthenticated', 'Masuk dulu ya.');
      const uid = req.auth.uid, [st, kw, daftar] = await Promise.all([db().doc('staff/' + uid).get(), db().doc('karyawan/' + uid).get(), peranHrd()]);
      const id = P.peranEfektif(st.data(), kw.data(), daftar, String((req.auth.token && req.auth.token.email) || '')), puncak = atas(id);
      if (!puncak && (!daftar[id].izin.aksesHrd || kw.get('active') === false)) gagal('permission-denied', 'Ruang Kerja ini untuk tim HRD. Peranmu belum boleh membuka halaman HRD.');
      return { uid, nama: namaHrd(st.data(), kw.data(), id), peran: puncak ? 'master' : daftar[id].tingkat === 'manajer' ? 'manajer' : 'staf' };
    },
    async anggota() {
      const daftar = await peranHrd(), ids = Object.keys(daftar).filter((x) => !atas(x) && daftar[x].izin.aksesHrd), KW = db().collection('karyawan'), SF = db().collection('staff'), bagi = [];
      for (let i = 0; i < ids.length; i += 30) bagi.push(KW.where('peran', 'in', ids.slice(i, i + 30)).get());
      const [h, ...k] = await Promise.all([SF.where('hrd', '==', true).get(), ...bagi]), sf = new Map(h.docs.map((x) => [x.id, x.data()])), kw = new Map(k.flatMap((x) => x.docs).map((x) => [x.id, x.data()]));
      const kurang = [...sf.keys()].filter((x) => !kw.has(x)), stKurang = [...kw.keys()].filter((x) => !sf.has(x));
      const [a, b] = await Promise.all([[kurang, KW], [stKurang, SF]].map(([l, c]) => (l.length ? db().getAll(...l.map((x) => c.doc(x))) : [])));
      a.forEach((x) => { if (x.exists) kw.set(x.id, x.data()); }); b.forEach((x) => { if (x.exists) sf.set(x.id, x.data()); });
      return [...new Set([...sf.keys(), ...kw.keys()])].map((uid) => {
        const s = sf.get(uid), v = kw.get(uid), id = P.peranEfektif(s, v, daftar, '');
        return !atas(id) && daftar[id].izin.aksesHrd && !(v && v.active === false) ? { uid, nama: namaHrd(s, v, id) } : null;
      }).filter(Boolean);
    },
  },
};
const atas = (id) => id === 'master' || id === 'gm';
async function peranHrd() { const s = await db().doc('settings/peranAkses').get(); return P.daftarPeran((s.exists && s.get('peran')) || {}); }
const namaHrd = (staff, karyawan, id) => teks((karyawan && karyawan.namaLengkap) || (staff && (staff.name || staff.nama)), 60) || (id === 'master' ? 'Master' : 'Tanpa nama');

exports.ruangKerja = onCall({ secrets: kalender.RAHASIA }, async (req) => {
  const d = req.data || {}, aksi = String(d.aksi || ''), nd = String(d.divisi || '');
  if (!Object.prototype.hasOwnProperty.call(DIVISI, nd)) gagal('invalid-argument', 'Divisi tidak dikenal.');
  const div = DIVISI[nd], saya = await div.kenali(req), kelola = saya.peran !== 'staf';
  const akar = db().doc('ruangKerja/' + nd), PR = akar.collection('program'), KR = akar.collection('kartu'), ST = akar.collection('staf'), kal = kalender.buat(nd, akar);
  const naikkan = (t) => t.set(akar, { rev: NAIK(1) }, { merge: true });
  const butuhKelola = () => { if (!kelola) gagal('permission-denied', 'Hanya manajer dan Master yang bisa melakukan ini.'); };
  const isi = (s) => ({ ...s.data(), id: s.id });
  // Anggota = pemilik akun web + staf yang ditambahkan manajer tanpa akun. Email hanya untuk manajer dan Master.
  const orang = async () => { const [l, st] = await Promise.all([div.anggota(), ST.get()]); st.forEach((x) => { const v = x.data(), a = l.find((y) => y.uid === x.id); if (a) a.email = v.email || ''; else if (v.manual) l.push({ uid: x.id, nama: v.nama, email: v.email || '', manual: true }); }); if (saya.peran !== 'master' && !l.some((x) => x.uid === saya.uid)) l.push({ uid: saya.uid, nama: saya.nama }); return l.sort((a, b) => a.nama.localeCompare(b.nama)); };
  let _orang = null;
  // `lama` = orang yang sudah tercatat: tetap boleh walau akunnya kini nonaktif, supaya kartu lama masih bisa diubah.
  const cariOrang = async (uid, lama) => { uid = teks(uid, 128); if (!uid) return null; if (lama && lama.uid === uid) return lama; _orang = _orang || await orang(); const x = _orang.find((y) => y.uid === uid) || gagal('invalid-argument', 'Orang yang dipilih bukan anggota Ruang Kerja ini.'); return { uid, nama: x.nama }; };
  const ambilKartu = async (t, id) => { const r = KR.doc(idBersih(id)), s = await t.get(r); if (!s.exists) gagal('not-found', 'Kartu ini sudah dihapus.'); return { r, k: isi(s) }; };
  const milik = (k) => kelola || (k.pic && k.pic.uid === saya.uid) || gagal('permission-denied', 'Kartu ini bukan tugasmu. Tulis komentar kalau ada masukan.');

  if (aksi === 'muat') {
    const m = await akar.get(), rev = (m.exists && m.get('rev')) || 0, av = (m.exists && m.get('av')) || 0, kl = m.exists && m.get('kal');
    if (d.rev === rev) return { sama: true };
    const [p, k, baru, buka, a] = await Promise.all([PR.get(), KR.get(), akar.collection('tanya').orderBy('pada', 'desc').limit(150).get(), akar.collection('tanya').where('buka', '==', true).get(), d.anggota || d.av !== av ? orang() : null]);
    const tn = new Map(); [...baru.docs, ...buka.docs].forEach((x) => tn.set(x.id, isi(x)));
    return { saya, rev, av, kal: kl ? (kelola ? kl : { st: kl.st }) : null, tema: m.get('tema') || 'navy', program: p.docs.map(isi), kartu: k.docs.map(isi), tanya: [...tn.values()].sort((x, y) => y.pada - x.pada), ...(a ? { anggota: a.map(({ email, ...x }) => (kelola ? { ...x, email: email || '' } : x)) } : {}) };
  }

  // Tema warna berlaku untuk semua anggota divisi. Daftar temanya di hris-tema.js; halaman memakai Navy bila tidak dikenal.
  if (aksi === 'tema') {
    butuhKelola(); if (!/^[a-z]{2,20}$/.test(String(d.tema || ''))) gagal('invalid-argument', 'Tema tidak dikenal.');
    await akar.set({ rev: NAIK(1), tema: String(d.tema) }, { merge: true }); return { ok: true };
  }

  // ---------------------------------------------------------------- staf dan Google Calendar
  if (aksi === 'simpanStaf') {
    butuhKelola(); const l = await orang(), baru = [], buang = new Set((Array.isArray(d.hapus) ? d.hapus : []).map(String));
    for (const x of (Array.isArray(d.list) ? d.list : []).slice(0, 60)) {
      const uid = teks(x && x.uid, 128), a = uid && l.find((y) => y.uid === uid), nama = a && !a.manual ? a.nama : teks(x && x.nama, 60), email = teks(x && x.email, 120).toLowerCase();
      if (uid && !a) gagal('not-found', 'Ada staf yang sudah dihapus. Tutup lalu buka lagi daftarnya.');
      if (!nama) gagal('invalid-argument', 'Isi nama stafnya dulu.');
      if (email && !/^[^\s@<>(),;:"\\[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) gagal('invalid-argument', `Email ${nama} belum benar.`);
      baru.push({ uid: uid || 's-' + idKecil() + idKecil(), nama, email, manual: !a || !!a.manual, lama: a });
    }
    const akhir = [...l.filter((x) => !(x.manual && buang.has(x.uid)) && !baru.some((y) => y.uid === x.uid)), ...baru], ada = new Map();
    for (const x of akhir) if (x.email) { if (ada.has(x.email)) gagal('invalid-argument', `Email ${x.nama} sama dengan email ${ada.get(x.email)}.`); ada.set(x.email, x.nama); }
    const hapus = l.filter((x) => x.manual && buang.has(x.uid)), beda = baru.filter((x) => !x.lama || x.lama.email !== x.email || x.lama.nama !== x.nama), ganti = beda.filter((x) => x.lama && x.lama.nama !== x.nama);
    const w = db().batch(); hapus.forEach((x) => w.delete(ST.doc(x.uid)));
    beda.forEach((x) => w.set(ST.doc(x.uid), x.manual ? { nama: x.nama, email: x.email, manual: true } : { email: x.email }));
    w.set(akar, { rev: NAIK(1), av: NAIK(1) }, { merge: true }); await w.commit();
    const kena = (await KR.get()).docs.filter((x) => { const u = x.get('pic') && x.get('pic').uid; return u && [...hapus, ...beda].some((y) => y.uid === u); });
    for (const x of kena) { const g = ganti.find((y) => y.uid === x.get('pic').uid); if (g) await x.ref.update({ 'pic.nama': g.nama }); }
    await kal.sinkron(kena.map((x) => x.id)); return { ok: true };
  }
  if (aksi === 'kalMulai') { butuhKelola(); return kal.mulai(saya); }
  if (aksi === 'kalSambung') { butuhKelola(); return kal.sambung(saya, d); }
  if (aksi === 'kalPutus') { butuhKelola(); return kal.putus(); }
  if (aksi === 'kalSegar') return kal.segar();
  const kartuProgram = async (id) => (await KR.where('program', '==', id).get()).docs.map((x) => x.id);

  // ---------------------------------------------------------------- program
  if (aksi === 'simpanProgram') {
    butuhKelola();
    const nama = teks(d.nama, 100), now = Date.now(); if (!nama) gagal('invalid-argument', 'Isi nama program dulu.');
    const r = d.id ? PR.doc(idBersih(d.id)) : PR.doc(), lama = d.id ? await r.get() : null;
    if (lama && !lama.exists) gagal('not-found', 'Program ini sudah dihapus.');
    const data = { nama, tujuan: teks(d.tujuan, 1000), target: teks(d.target, 300), ...(d.ukur === undefined ? {} : { ukur: ukuran(d.ukur) }), pj: await cariOrang(d.pj, lama && lama.get('pj')), ...jadwal(d), diubah: now, diubahOleh: saya.nama };
    const w = db().batch();
    if (lama) w.update(r, data);
    else {
      w.set(r, { ...data, status: 'aktif', dibuat: now, dibuatOleh: { uid: saya.uid, nama: saya.nama } });
      const tl = (Array.isArray(d.tindakan) ? d.tindakan : []).filter((x) => x && teks(x.judul, 160)).slice(0, 40);
      for (let i = 0; i < tl.length; i++) w.set(KR.doc(), { program: r.id, judul: teks(tl[i].judul, 160), ket: '', pic: await cariOrang(tl[i].pic), ...jadwal(tl[i]), cek: [], tautan: [], kolom: 'belum', urut: now + i, nKomentar: 0, nTanya: 0, selesaiPada: 0, dibuat: now, dibuatOleh: { uid: saya.uid, nama: saya.nama } });
    }
    naikkan(w); await w.commit(); await kal.sinkron(await kartuProgram(r.id)); return { ok: true, id: r.id };
  }
  if (aksi === 'statusProgram') {
    butuhKelola(); if (!['aktif', 'selesai'].includes(d.status)) gagal('invalid-argument', 'Status tidak dikenal.');
    const r = PR.doc(idBersih(d.id));
    await db().runTransaction(async (t) => { if (!(await t.get(r)).exists) gagal('not-found', 'Program ini sudah dihapus.'); t.update(r, { status: d.status, diubah: Date.now(), diubahOleh: saya.nama }); naikkan(t); });
    await kal.sinkron(await kartuProgram(r.id)); return { ok: true };
  }
  // Hasil terbaru dari target berangka: satu catatan per tanggal. Dicatat manajer, Master, atau penanggung jawab program.
  if (aksi === 'catatHasil' || aksi === 'hapusHasil') {
    const r = PR.doc(idBersih(d.id)), t = tanggal(d.t), v = teks(d.v, 24), catat = aksi === 'catatHasil';
    if (!t || t > new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10)) gagal('invalid-argument', 'Tanggal hasil tidak boleh setelah hari ini.');
    if (catat && !/\d/.test(v)) gagal('invalid-argument', 'Isi hasilnya dengan angka.');
    await db().runTransaction(async (x) => {
      const s = await x.get(r); if (!s.exists) gagal('not-found', 'Program ini sudah dihapus.');
      const p = s.data(); if (!kelola && !(p.pj && p.pj.uid === saya.uid)) gagal('permission-denied', 'Hasil dicatat oleh penanggung jawab program atau manajer.');
      if (catat && !(p.ukur && p.ukur.ke)) gagal('failed-precondition', 'Isi angka target programnya dulu.');
      const l = (p.hasil || []).filter((y) => y.t !== t); if (catat) l.push({ t, v, uid: saya.uid, nama: saya.nama });
      x.update(r, { hasil: l.sort((a, b) => a.t.localeCompare(b.t)).slice(-100) }); naikkan(x);
    });
    return { ok: true };
  }
  if (aksi === 'hapusProgram') {
    butuhKelola(); const id = idBersih(d.id), k = await KR.where('program', '==', id).get();
    for (const x of k.docs) await db().recursiveDelete(x.ref);
    const w = db().batch(); w.delete(PR.doc(id)); naikkan(w); await w.commit(); await kal.buangAcara(k.docs.map((x) => x.data())); return { ok: true, kartu: k.size };
  }

  // ---------------------------------------------------------------- kartu
  if (aksi === 'simpanKartu') {
    butuhKelola();
    const judul = teks(d.judul, 160), program = d.program ? idBersih(d.program) : ''; if (!judul) gagal('invalid-argument', 'Isi judul kartu dulu.');
    const jd = jadwal(d), tt = tautan(d.tautan), r = d.id ? KR.doc(idBersih(d.id)) : KR.doc(), awal = d.id ? await r.get() : null;
    const pic = await cariOrang(d.pic, awal && awal.exists && awal.get('pic'));
    await db().runTransaction(async (t) => {
      const [s, p] = await Promise.all([d.id ? t.get(r) : null, program ? t.get(PR.doc(program)) : null]);
      if (s && !s.exists) gagal('not-found', 'Kartu ini sudah dihapus.');
      if (p && !p.exists) gagal('not-found', 'Program ini sudah dihapus.');
      // Centang diambil dari data terbaru, supaya centang staf tidak tertimpa saat manajer menyunting kartu.
      const ok = {}; if (s) (s.get('cek') || []).forEach((x) => { ok[x.id] = x.ok; });
      const pakai = new Set(), cek = (Array.isArray(d.cek) ? d.cek : []).slice(0, 40).map((x) => { let id = String((x && x.id) || ''); if (!(id in ok) || pakai.has(id)) id = idKecil(); pakai.add(id); return { id, t: teks(x && x.t, 200), ok: !!ok[id] }; }).filter((x) => x.t);
      const data = { program, judul, ket: teks(d.ket, 3000), pic, ...jd, cek, tautan: tt, diubah: Date.now(), diubahOleh: saya.nama };
      if (s) t.update(r, data);
      else t.set(r, { ...data, kolom: KOLOM.includes(d.kolom) ? d.kolom : 'belum', urut: Date.now(), nKomentar: 0, nTanya: 0, selesaiPada: d.kolom === 'selesai' ? Date.now() : 0, dibuat: Date.now(), dibuatOleh: { uid: saya.uid, nama: saya.nama } });
      naikkan(t);
    });
    await kal.sinkron([r.id]); return { ok: true, id: r.id };
  }
  if (aksi === 'geser') {
    if (!KOLOM.includes(d.kolom)) gagal('invalid-argument', 'Kolom tidak dikenal.'); let selesai = false;
    await db().runTransaction(async (t) => {
      const { r, k } = await ambilKartu(t, d.id); milik(k);
      if (!kelola && (d.kolom === 'selesai' || k.kolom === 'selesai') && d.kolom !== k.kolom) gagal('permission-denied', 'Pindahkan ke "Perlu dicek" dulu. Manajer yang menandai selesai.');
      const urut = Number.isFinite(d.urut) ? d.urut : Date.now();
      t.update(r, { kolom: d.kolom, urut, selesaiPada: d.kolom === 'selesai' ? k.selesaiPada || Date.now() : 0 }); naikkan(t); selesai = (d.kolom === 'selesai') !== (k.kolom === 'selesai');
    });
    if (selesai) await kal.sinkron([idBersih(d.id)]); return { ok: true };
  }
  if (aksi === 'centang') {
    await db().runTransaction(async (t) => { const { r, k } = await ambilKartu(t, d.id); milik(k); t.update(r, { cek: (k.cek || []).map((x) => (x.id === d.cek ? { ...x, ok: !!d.ok } : x)) }); naikkan(t); });
    return { ok: true };
  }
  if (aksi === 'tautan') {
    const [baru] = tautan([d.tautan]); if (!baru) gagal('invalid-argument', 'Isi tautannya dulu.');
    await db().runTransaction(async (t) => { const { r, k } = await ambilKartu(t, d.id); milik(k); if ((k.tautan || []).length >= 10) gagal('failed-precondition', 'Maksimal 10 tautan per kartu.'); t.update(r, { tautan: [...(k.tautan || []), baru] }); naikkan(t); });
    return { ok: true };
  }
  if (aksi === 'hapusKartu') {
    butuhKelola(); const r = KR.doc(idBersih(d.id)), s = await r.get(); await db().recursiveDelete(r); await akar.set({ rev: NAIK(1) }, { merge: true }); if (s.exists) await kal.buangAcara([s.data()]); return { ok: true };
  }

  // ---------------------------------------------------------------- diskusi (di kartu, atau di ruang tanya bila kartu kosong)
  const rk = d.kartu ? KR.doc(idBersih(d.kartu)) : null, PS = rk ? rk.collection('komentar') : akar.collection('tanya');
  if (aksi === 'komentar') { if (!rk) gagal('invalid-argument', 'Kartu tidak dikenal.'); return { list: (await PS.orderBy('pada', 'desc').limit(300).get()).docs.map(isi).reverse() }; }
  if (aksi === 'tulis') {
    const isiPesan = teks(d.teks, 2000), tanya = !!d.tanya; if (!isiPesan) gagal('invalid-argument', 'Tulis pesannya dulu.');
    await db().runTransaction(async (t) => {
      if (rk) await ambilKartu(t, rk.id);
      t.set(PS.doc(), { teks: isiPesan, tanya, buka: tanya, uid: saya.uid, nama: saya.nama, pada: Date.now(), balasan: [] });
      if (rk) t.update(rk, { nKomentar: NAIK(1), ...(tanya ? { nTanya: NAIK(1) } : {}) }); naikkan(t);
    });
    return { ok: true };
  }
  if (['balas', 'terjawab', 'hapusPesan'].includes(aksi)) {
    const r = PS.doc(idBersih(d.id));
    await db().runTransaction(async (t) => {
      if (rk) await ambilKartu(t, rk.id);
      const s = await t.get(r); if (!s.exists) gagal('not-found', 'Pesan ini sudah dihapus.');
      const x = s.data(), bl = x.balasan || []; let buka = !!x.buka, n = 0;
      if (aksi === 'balas') {
        const isiPesan = teks(d.teks, 2000); if (!isiPesan) gagal('invalid-argument', 'Tulis balasannya dulu.');
        if (bl.length >= 100) gagal('failed-precondition', 'Balasan sudah 100. Mulai pesan baru.');
        // Balasan dari orang lain menandai pertanyaan sudah dijawab; penanya bisa membukanya lagi.
        if (buka && x.uid !== saya.uid) buka = false;
        t.update(r, { balasan: [...bl, { id: idKecil(), teks: isiPesan, uid: saya.uid, nama: saya.nama, pada: Date.now() }], buka }); n = 1;
      } else if (aksi === 'terjawab') {
        if (!x.tanya) gagal('failed-precondition', 'Pesan ini bukan pertanyaan.');
        if (!kelola && x.uid !== saya.uid) gagal('permission-denied', 'Hanya penanya atau manajer yang bisa mengubah ini.');
        buka = !d.ok; t.update(r, { buka });
      } else if (d.balasan) {
        const y = bl.find((z) => z.id === d.balasan); if (!y) gagal('not-found', 'Balasan ini sudah dihapus.');
        if (!kelola && y.uid !== saya.uid) gagal('permission-denied', 'Kamu hanya bisa menghapus pesanmu sendiri.');
        t.update(r, { balasan: bl.filter((z) => z !== y) }); n = -1;
      } else {
        if (!kelola && x.uid !== saya.uid) gagal('permission-denied', 'Kamu hanya bisa menghapus pesanmu sendiri.');
        t.delete(r); buka = false; n = -1 - bl.length;
      }
      if (rk) t.update(rk, { nKomentar: NAIK(n), nTanya: NAIK(Number(buka) - Number(!!x.buka)) }); naikkan(t);
    });
    return { ok: true };
  }
  gagal('invalid-argument', 'Aksi tidak dikenal.');
});
