'use strict';
// Ruang Kerja divisi (owner 29 Des 2026): papan tugas, linimasa, program, tanya & diskusi, dan monitoring.
// Satu halaman penuh per divisi, mis. /ruangkerjamarketing. Tampilannya sama untuk semua divisi; halaman divisi hanya
// mengurus login, lalu memanggil RuangKerja.pasang(elemen, { divisi, nama, kembali: [alamat, tulisan], keluar(), panggil(data) → Promise, kunci }).
// Kunci = uid, supaya ganti akun mulai dari awal. Data & hak akses lewat fungsi server ruangKerja (functions/ruang.js).
(() => {
  const KOLOM = [['belum', 'Belum mulai'], ['kerja', 'Dikerjakan'], ['cek', 'Perlu dicek'], ['selesai', 'Selesai']], NK = Object.fromEntries(KOLOM);
  const BLN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wib = (t = Date.now()) => new Date(t + 7 * 36e5).toISOString().slice(0, 10);
  const geserHari = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const tgl = s => { if (!s) return ''; const [y, m, d] = s.split('-'); return `${+d} ${BLN[m - 1]}${y === wib().slice(0, 4) ? '' : ' ' + y}`; };
  const rentang = x => x.mulai && x.tenggat ? `${tgl(x.mulai)} – ${tgl(x.tenggat)}` : x.tenggat ? `Tenggat ${tgl(x.tenggat)}` : x.mulai ? `Mulai ${tgl(x.mulai)}` : 'Belum dijadwalkan';
  const waktu = t => { const m = Math.floor((Date.now() - t) / 6e4), j = new Date(t + 7 * 36e5).toISOString().slice(11, 16).replace(':', '.'); return m < 1 ? 'baru saja' : m < 60 ? `${m} menit lalu` : wib(t) === wib() ? `Hari ini ${j}` : `${tgl(wib(t))}, ${j}`; };
  const huruf = n => esc(String(n || '?').trim().charAt(0).toUpperCase());
  const rona = u => [...String(u || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const av = p => p ? `<i class="rk-av" style="--h:${rona(p.uid)}" title="${esc(p.nama)}">${huruf(p.nama)}</i>` : '<i class="rk-av kosong" title="Belum ada PIC">?</i>';
  const taut = s => esc(s).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  const pesanGalat = e => { const c = String(e?.code || ''); return /not-found|internal|unavailable|deadline|unknown/.test(c) && !/dihapus/.test(e?.message || '') ? 'Server belum bisa dihubungi. Periksa koneksi lalu coba lagi.' : String(e?.message || 'Belum berhasil, coba lagi.'); };

  let O = null, EL = null, D = null, galat = '', S = null, muatJalan = null, timer = 0, kirim = false, balasan = null;
  const awal = () => ({ sub: 'papan', prog: '', orang: '', fokus: '', zoom: 'bulan', geser: 0, tanya: 'semua', draf: {}, balas: '', selesai: false });
  const kelola = () => D?.saya.peran !== 'staf', milik = k => kelola() || k.pic?.uid === D.saya.uid;
  const aktif = () => !!EL?.isConnected && !!EL.querySelector('.rk-app');
  const kartuIni = id => D.kartu.find(k => k.id === id), progIni = id => D.program.find(p => p.id === id);
  const telat = k => k.kolom !== 'selesai' && !!k.tenggat && k.tenggat < wib();
  const urutkan = l => l.sort((a, b) => a.urut - b.urut || a.dibuat - b.dibuat);
  const maju = p => { const l = D.kartu.filter(k => k.program === p.id), n = l.filter(k => k.kolom === 'selesai').length; return { l, n, t: l.length, p: l.length ? Math.round(n / l.length * 100) : 0, telat: l.filter(telat).length }; };
  // Tiap program punya warna sendiri di papan, linimasa, dan menu samping.
  const RONA = [214, 28, 158, 282, 345, 188, 48, 250];
  const warna = id => { const i = [...D.program].sort((a, b) => a.dibuat - b.dibuat).findIndex(p => p.id === id); return i < 0 ? '' : ` style="--h:${RONA[i % 8]}"`; };
  // Tema warna memakai daftar yang sama dengan /hrd (hris-tema.js). Tersimpan per divisi; salinannya di perangkat supaya halaman tidak berkedip.
  const TEMA = window.HrisTema?.TEMA || {}; let coba = '';
  function warnai(id) { const t = TEMA[id] || TEMA.navy, s = document.documentElement.style; if (t) for (const k of ['navy', 'accent', 'accent2', 'soft']) s.setProperty('--t-' + k, t[k]); }
  function temaDivisi(div, id) { const k = 'rk-warna-' + div; try { if (id) localStorage.setItem(k, id); else id = localStorage.getItem(k); } catch {} warnai(id); }
  const P = data => O.panggil({ divisi: O.divisi, ...data });

  // ---------- data ----------
  function muat(paksa) {
    if (muatJalan && !paksa) return muatJalan;
    const o = O, j = (async () => {
      try {
        const r = await P({ aksi: 'muat', ...(D && !galat ? { rev: D.rev } : {}), av: D?.av ?? -1 }); if (o !== O) return;
        if (!r.sama) { D = { ...r, anggota: r.anggota || D?.anggota || [] }; galat = ''; if (!coba) temaDivisi(O.divisi, D.tema); gambar(); segarkanKartu(); tiba(); segarKal(); } else if (galat) { galat = ''; gambar(); }
      } catch (e) { if (o !== O) return; if (!D) { galat = e?.code && /permission|unauth/.test(e.code) ? e.message : 'siap'; gambar(); } }
    })().finally(() => { if (muatJalan === j) muatJalan = null; });
    return muatJalan = j;
  }
  // Datang dari Google (izin kalender) atau dari tautan tugas di kalender. Alamatnya langsung dibersihkan, isinya dipakai sekali.
  const TIBA = new URLSearchParams(location.search); if (TIBA.has('state') || TIBA.has('kartu')) history.replaceState(null, '', location.pathname);
  function tiba() {
    const k = TIBA.get('kartu'), st = TIBA.get('state'), kode = TIBA.get('kalender'); if (!k && !st) return; for (const x of ['kartu', 'state', 'kalender']) TIBA.delete(x);
    if (k) return kartuIni(k) ? bukaKartu(k) : kabar('Tugas ini sudah dihapus.', true);
    if (!kelola()) return; S.sub = 'tim'; gambar(); if (!kode) return kabar('Google Calendar belum jadi dihubungkan.', true);
    S.sambung = true; gambar(); setTimeout(async () => { const j = muatJalan; if (j) await j; const ok = await ubah({ aksi: 'kalSambung', state: st, code: kode }, ''); S.sambung = false; gambar(); if (ok) { kabar('Google Calendar terhubung.'); rayakan(); } });
  }
  // Mencoba lagi undangan yang gagal dan membaca jawaban staf. Server membatasi paling sering tiap 10 menit.
  let segarT = 0;
  async function segarKal() { if (D?.kal?.st !== 'ok' || Date.now() - segarT < 6e5) return; segarT = Date.now(); const o = O; try { const x = await P({ aksi: 'kalSegar' }); if (o === O && !x.lewat && !kirim) muat(true); } catch {} }
  // Kirim perubahan lalu ambil data terbaru. Kembali true bila berhasil.
  async function ubah(data, pesan, tombol) {
    if (kirim) return false; kirim = true; if (tombol) tombol.disabled = true;
    const le = dlg?.open && dlg.querySelector('.rk-err'); if (le) le.textContent = '';
    try { balasan = await P(data); await muat(true); if (pesan) kabar(pesan); return true; }
    catch (e) { const t = pesanGalat(e), er = dlg?.open && dlg.querySelector('.rk-err'); if (er) er.textContent = t; else kabar(t, true); return false; }
    finally { kirim = false; if (tombol) tombol.disabled = false; }
  }
  let kabarT = 0;
  function kabar(t, buruk) { let k = document.querySelector('.rk-kabar'); if (!k) { k = document.createElement('div'); k.className = 'rk-kabar'; k.setAttribute('role', 'status'); } (dlg?.open ? dlg : document.body).append(k); k.textContent = t; k.classList.toggle('buruk', !!buruk); k.hidden = false; clearTimeout(kabarT); kabarT = setTimeout(() => { k.hidden = true; }, buruk ? 6000 : 3000); }

  // ---------- kerangka ----------
  const IK = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const IKON = {
    papan: IK('<rect x="3.5" y="4" width="4.6" height="16" rx="1.5"/><rect x="9.7" y="4" width="4.6" height="10" rx="1.5"/><rect x="15.9" y="4" width="4.6" height="13" rx="1.5"/>'),
    lini: IK('<path d="M4 6h9M8 12h10M12 18h8"/>'), program: IK('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8"/>'),
    tanya: IK('<path d="M4 5.5h16v11H11l-4.5 3.5v-3.5H4z"/>'), monitor: IK('<path d="M3.5 13h4l2.5-7 4 12 2.5-5h4"/>'),
    gelap: IK('<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>'), terang: IK('<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>'),
    tim: IK('<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4M9 15l2 2 4-4"/>'),
    kembali: IK('<path d="M10 6 4 12l6 6M4 12h16"/>'), atur: IK('<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/>'), keluar: IK('<path d="M14 4H5v16h9M10 12h10M17 8.5l3.5 3.5-3.5 3.5"/>'),
  };
  const BANGUN = `<div class="rk-bangun" role="note">${IK('<path d="M4 20h16M6 20l3-13h6l3 13M8 12h8M7 16h10"/>')}<p><b>Ruang Kerja sedang dibangun.</b> Sudah boleh dicoba, tetapi tampilan dan isinya masih bisa berubah.</p></div>`;
  const gelap = () => document.documentElement.dataset.rkTema === 'gelap';
  const kakiHtml = () => `<div class="rk-kaki">${D ? `<div class="rk-saya">${av(D.saya)}<span><b>${esc(D.saya.nama)}</b><small>${{ master: 'Master', manajer: 'Manajer', staf: 'Staf' }[D.saya.peran]}</small></span></div>` : ''}<div><a class="rk-ikon" href="${esc(O.kembali[0])}" title="${esc(O.kembali[1])}" aria-label="${esc(O.kembali[1])}">${IKON.kembali}</a><button type="button" class="rk-ikon" data-rk="tema" title="${gelap() ? 'Mode terang' : 'Mode gelap'}" aria-label="${gelap() ? 'Mode terang' : 'Mode gelap'}">${gelap() ? IKON.terang : IKON.gelap}</button>${D && kelola() ? `<button type="button" class="rk-ikon" data-rk="atur" title="Pengaturan tampilan" aria-label="Pengaturan tampilan">${IKON.atur}</button>` : ''}<button type="button" class="rk-ikon" data-rk="keluar" title="Keluar" aria-label="Keluar">${IKON.keluar}</button></div></div>`;
  const merek = () => `<div class="rk-merek"><i class="rk-logo"><img src="/logo-omaopa.webp" alt="Oma Opa"></i><span><small>Ruang Kerja</small><b>${esc(O.nama)}</b></span></div>`;
  const JUDUL = { papan: ['Papan tugas', 'Geser kartu sesuai kemajuannya.'], lini: ['Linimasa', 'Jadwal semua program dan tindakannya.'], program: ['Program', 'Target dan kemajuan tiap program.'], tanya: ['Tanya & diskusi', 'Tempat bertanya dan membahas pekerjaan.'], monitor: ['Monitoring', 'Yang perlu ditindaklanjuti sekarang.'], tim: ['Tim & kalender', 'Daftar staf dan sambungan ke Google Calendar.'] };
  let subLama = '';
  const halus = () => !matchMedia('(prefers-reduced-motion:reduce)').matches;
  const posisi = () => new Map([...EL.querySelectorAll('.rk-k')].map(x => [x.dataset.id, x.getBoundingClientRect()]));
  function gambar() {
    if (!EL?.isConnected) return;
    if (!D) { subLama = ''; EL.innerHTML = `<div class="rk rk-tunggu">${merek()}${BANGUN}<div class="rk-kartu rk-kosong">${galat ? `<b>${galat === 'siap' ? 'Ruang Kerja belum bisa dibuka' : 'Akunmu belum punya akses'}</b><p>${galat === 'siap' ? 'Bagian ini masih disiapkan, atau koneksi sedang bermasalah.' : esc(galat)}</p><button type="button" class="rk-btn" data-rk="ulang">Coba lagi</button>` : '<p>Membuka Ruang Kerja…</p>'}</div>${kakiHtml()}</div>`; return; }
    // Teks yang sedang ditulis dan posisi kursor dijaga saat data baru masuk.
    const f = document.activeElement, fk = EL.contains(f) ? f.dataset.draf || (f.dataset.rkPilih ? 'p:' + f.dataset.rkPilih : '') : '', sel = fk && f.selectionStart != null ? [f.selectionStart, f.selectionEnd] : null, gx = EL.querySelector('.rk-papan')?.scrollLeft || 0, mx = EL.querySelector('.rk-minggu')?.scrollLeft || 0;
    const nt = D.tanya.filter(t => t.buka).length + D.kartu.reduce((a, k) => a + (k.nTanya || 0), 0), nm = D.kartu.filter(k => jalan(k) && (telat(k) || k.kolom === 'cek')).length;
    const sub = [['papan', 'Papan tugas', 0, 'Papan'], ['lini', 'Linimasa', 0, 'Linimasa'], ['program', 'Program', 0, 'Program'], ['tanya', 'Tanya & diskusi', nt, 'Tanya'], ...(kelola() ? [['monitor', 'Monitoring', nm, 'Pantau'], ['tim', 'Tim & kalender', D.kal ? D.kal.st === 'putus' ? '!' : tanpaEmail().length : 0, 'Tim']] : [])];
    if (!sub.some(x => x[0] === S.sub)) S.sub = 'papan';
    const baru = subLama !== S.sub, lama = !baru && S.sub === 'papan' && halus() ? posisi() : null; subLama = S.sub;
    const [isi, atas = ''] = [({ papan: vPapan, lini: vLini, program: vProgram, tanya: vTanya, monitor: vMonitor, tim: vTim })[S.sub]()].flat(), [j, ket] = S.sub === 'papan' && atas ? kabarMinggu() : JUDUL[S.sub];
    EL.innerHTML = `<div class="rk rk-app${baru ? ' masuk' : ''}">${BANGUN}<header class="rk-sisi">${merek()}<nav aria-label="Bagian Ruang Kerja">${sub.map(([k, l, n, p]) => `<button type="button" class="${S.sub === k ? 'on' : ''}"${S.sub === k ? ' aria-current="page"' : ''} data-rk="sub" data-k="${k}">${IKON[k]}<span class="pj">${l}</span><span class="pd">${p}</span>${n ? `<b>${n}</b>` : ''}</button>`).join('')}</nav>${kakiHtml()}</header>
      <div class="rk-kepala"><header class="rk-atas"><div><h1>${j}</h1><p>${ket}</p></div>${kelola() ? `<div class="rk-aksi"><button type="button" class="rk-btn garis" data-rk="kartuBaru">Tambah tugas</button><button type="button" class="rk-btn utama" data-rk="progBaru">Buat program</button></div>` : ''}</header>${atas}</div>
      <main class="rk-utama">${isi}</main></div>`;
    const pp = EL.querySelector('.rk-papan'); if (pp) pp.scrollLeft = gx; const pm = EL.querySelector('.rk-minggu'); if (pm) pm.scrollLeft = mx;
    // Kartu yang berpindah tempat meluncur ke posisi barunya.
    if (lama?.size && lama.size < 150) EL.querySelectorAll('.rk-k').forEach(x => { const a = lama.get(x.dataset.id), b = x.getBoundingClientRect(); if (a && (Math.abs(a.left - b.left) > 2 || Math.abs(a.top - b.top) > 2)) x.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' }); });
    if (fk) { const n = [...EL.querySelectorAll('[data-draf],[data-rk-pilih]')].find(x => (x.dataset.draf || 'p:' + x.dataset.rkPilih) === fk); if (n) { n.focus({ preventScroll: true }); if (sel) try { n.setSelectionRange(...sel); } catch {} } }
  }

  // ---------- jadwal seminggu di atas papan ----------
  // Fokus: 'telat' atau satu tanggal. Mengikuti saringan program dan orang, supaya angkanya selalu cocok dengan papan di bawahnya.
  const jalan = k => k.kolom !== 'selesai' && progIni(k.program)?.status !== 'selesai';
  const cocok = k => (S.prog === '' ? progIni(k.program)?.status !== 'selesai' : S.prog === '-' ? !k.program : k.program === S.prog) && (!S.orang || (S.orang === '-' ? !k.pic : k.pic?.uid === S.orang));
  const diFokus = k => !S.fokus || (jalan(k) && (S.fokus === 'telat' ? telat(k) : k.tenggat === S.fokus));
  const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'], hariIni = s => HARI[new Date(s + 'T00:00:00Z').getUTCDay()];
  const seminggu = () => Array.from({ length: 7 }, (_, i) => geserHari(wib(), i));
  function kabarMinggu() {
    const l = D.kartu.filter(cocok), J = l.filter(jalan), H = seminggu(), t = J.filter(telat).length, d = J.filter(k => H.includes(k.tenggat)).length, n = l.filter(k => k.kolom === 'selesai').length, sampai = hariIni(H[6]);
    return [t && d ? `${t} tugas terlambat, ${d} jatuh tempo sampai ${sampai}` : t ? `${t} tugas terlambat` : d ? `${d} tugas jatuh tempo sampai ${sampai}` : `Tidak ada tenggat sampai ${sampai}`, `${n} dari ${l.length} tugas sudah selesai.`];
  }
  function minggu() {
    const J = D.kartu.filter(k => cocok(k) && jalan(k)), H = seminggu();
    const sel = (k, nama, tg, l, kelas) => `<button type="button" class="${kelas}${S.fokus === k ? ' on' : ''}${l.length ? '' : ' nol'}" aria-pressed="${S.fokus === k}" data-rk="fokus" data-k="${k}" aria-label="${nama}${tg ? ' ' + tgl(k) : ''}, ${l.length} tugas"><span class="rk-hr">${nama}${tg ? `<b>${tg}</b>` : `<b>${l.length} <i>tugas</i></b>`}</span>${l.slice(0, 2).map(x => `<span class="rk-sl"${warna(x.program)}>${esc(x.judul)}</span>`).join('')}${l.length > 2 ? `<small>${l.length - 2} tugas lagi</small>` : ''}</button>`;
    return `<div class="rk-minggu" role="group" aria-label="Tugas menurut tenggat">${sel('telat', 'Terlambat', '', urutkan(J.filter(telat)), 'telat')}${H.map((h, i) => sel(h, i ? hariIni(h) : 'Hari ini', +h.slice(8), urutkan(J.filter(k => k.tenggat === h)), i ? '' : 'kini')).join('')}</div>`;
  }

  // ---------- linimasa ----------
  function vLini() {
    const pr = [...D.program].filter(p => p.status !== 'selesai').sort((a, b) => (a.mulai || a.tenggat || '9').localeCompare(b.mulai || b.tenggat || '9') || a.dibuat - b.dibuat), lepas = D.kartu.filter(k => !k.program && k.kolom !== 'selesai');
    if (!pr.length && !lepas.length) return kosong('Belum ada jadwal', 'Program dan tindakan yang punya tanggal akan tampil sebagai garis waktu di sini.');
    const bln = S.zoom === 'bulan', N = bln ? 42 : 126, h = wib(), sen = geserHari(h, -((new Date(h + 'T00:00:00Z').getUTCDay() + 6) % 7)), A = geserHari(sen, -7 + S.geser * (bln ? 28 : 84)), Z = geserHari(A, N - 1), ke = t => (Date.parse(t) - Date.parse(A)) / 864e5, pc = x => (x / N * 100).toFixed(3) + '%';
    const tik = []; if (bln) for (let i = 0; i < N; i += 7) tik.push([i, tgl(geserHari(A, i))]); else for (let i = 0; i < N; i++) { const t = geserHari(A, i); if (t.endsWith('-01') || !i) tik.push([i, t.endsWith('-01') ? BLN[+t.slice(5, 7) - 1] + (t.slice(5, 7) === '01' ? ' ' + t.slice(0, 4) : '') : '']); }
    const garis = tik.map(([i]) => `<i class="g" style="left:${pc(i)}"></i>`).join('') + (h >= A && h <= Z ? `<i class="kini" style="left:${pc(ke(h) + .5)}"></i>` : '');
    const batang = (x, kelas, lbl, isi = '', at = '') => { const a = x.mulai || x.tenggat, b = x.tenggat || x.mulai; if (!a) return '<em>Belum dijadwalkan</em>'; if (b < A) return `<em>Berakhir ${tgl(b)}</em>`; if (a > Z) return `<em class="kn">Mulai ${tgl(a)}</em>`;
      const l = Math.max(0, ke(a)), w = Math.min(N, ke(b) + 1) - l; return `<${at ? 'button type="button"' : 'div'} class="rk-bt ${kelas}${a < A ? ' kr' : ''}${b > Z ? ' kn' : ''}" style="left:${pc(l)};width:${pc(w)}" title="${esc(lbl)}, ${rentang(x)}"${at ? ` aria-label="${esc(lbl)}, ${rentang(x)}" ${at}` : ''}>${isi}</${at ? 'button' : 'div'}>`; };
    const brs = k => `<div class="rk-lb"><button type="button" class="rk-ln" data-rk="buka" data-id="${k.id}">${av(k.pic)}<span>${esc(k.judul)}</span></button><div class="rk-lt">${garis}${batang(k, 't ' + k.kolom + (telat(k) ? ' telat' : ''), k.judul, '', `data-rk="buka" data-id="${k.id}"`)}</div></div>`;
    const kl = l => l.sort((a, b) => (a.mulai || a.tenggat || '9').localeCompare(b.mulai || b.tenggat || '9') || a.urut - b.urut).map(brs).join('');
    return `<div class="rk-lalat"><div class="rk-seg kecil">${[['bulan', '6 minggu'], ['kuartal', '4 bulan']].map(([k, n]) => `<button type="button" class="${S.zoom === k ? 'on' : ''}" aria-pressed="${S.zoom === k}" data-rk="zoom" data-k="${k}">${n}</button>`).join('')}</div><div><button type="button" class="rk-btn garis" data-rk="lgeser" data-k="-1" aria-label="Mundur">‹</button><button type="button" class="rk-btn garis" data-rk="lgeser" data-k="0">Hari ini</button><button type="button" class="rk-btn garis" data-rk="lgeser" data-k="1" aria-label="Maju">›</button></div><p class="rk-ket2"><span class="cek">Perlu dicek</span><span class="telat">Terlambat</span><span class="selesai">Selesai</span></p></div>
    <div class="rk-kartu rk-lini"><div class="rk-lb kp"><span></span><div class="rk-lt">${tik.map(([i, t]) => `<span style="left:${pc(i)}">${t}</span>`).join('')}</div></div>${pr.map(p => { const m = maju(p); return `<section${warna(p.id)}><div class="rk-lb p"><h3><i class="rk-titik"></i><span>${esc(p.nama)}</span></h3><div class="rk-lt">${garis}${batang(p, 'p', p.nama, `<i style="width:${m.p}%"></i><b>${m.p}%</b>`)}</div></div>${kl(m.l)}</section>`; }).join('')}${lepas.length ? `<section style="--h:214"><div class="rk-lb p"><h3><span>Di luar program</span></h3><div class="rk-lt">${garis}</div></div>${kl(lepas)}</section>` : ''}</div>`;
  }

  // ---------- papan ----------
  const saring = () => D.kartu.filter(k => cocok(k) && diFokus(k));
  function kartuHtml(k) {
    const p = progIni(k.program), n = (k.cek || []).length, ok = (k.cek || []).filter(x => x.ok).length;
    return `<li><button type="button" class="rk-k${telat(k) ? ' telat' : ''}" data-rk="buka" data-id="${k.id}"${warna(k.program)}${milik(k) ? ' draggable="true"' : ''}>${p ? `<small class="rk-kp">${esc(p.nama)}</small>` : ''}<b>${esc(k.judul)}</b>${n ? `<span class="rk-mini" aria-hidden="true"><i style="width:${ok / n * 100}%"></i></span>` : ''}<span class="rk-km">${k.tenggat ? `<span class="${telat(k) ? 'bad' : ''}">${telat(k) ? 'Terlambat, ' : ''}${tgl(k.tenggat)}</span>` : ''}${n ? `<span>${ok}/${n} checklist</span>` : ''}${k.nKomentar ? `<span>${k.nKomentar} komentar</span>` : ''}${k.nTanya ? `<span class="warn">${k.nTanya} pertanyaan</span>` : ''}${D.kal && k.kal ? k.kal.st === 'gagal' ? '<span class="warn">Belum masuk kalender</span>' : `<span class="rk-kalok" title="${esc(kalKet(k)?.[1] || 'Ada di Google Calendar')}">${IKON.tim}<i>Ada di Google Calendar</i></span>` : ''}<span class="rk-pic${k.pic ? '' : ' warn'}">${k.pic ? esc(k.pic.nama) : 'Belum ada PIC'}</span></span></button></li>`;
  }
  const opsi = (l, v) => l.map(([a, b]) => `<option value="${esc(a)}"${a === v ? ' selected' : ''}>${esc(b)}</option>`).join('');
  // Orang yang sudah tidak aktif tetap muncul bila masih memegang kartu.
  const semuaOrang = (plus) => { const m = new Map(D.anggota.map(a => [a.uid, a.nama])); [...D.kartu.map(k => k.pic), plus].forEach(p => { if (p && !m.has(p.uid)) m.set(p.uid, p.nama); }); return [...m]; };
  function vPapan() {
    const l = saring(), S14 = Date.now() - 14 * 864e5;
    if (!D.kartu.length && !D.program.length) return kosong('Belum ada tugas', kelola() ? 'Mulai dengan membuat program. Setiap tindakannya otomatis menjadi kartu di papan ini.' : 'Tugas akan muncul di sini setelah manajer membuat program.', kelola() ? '<button type="button" class="rk-btn" data-rk="progBaru">Buat program</button>' : '');
    const aktifP = D.program.filter(p => p.status !== 'selesai' || p.id === S.prog).sort((a, b) => a.dibuat - b.dibuat), pil = (id, nm, m, gaya = '') => `<li><button type="button" class="${S.prog === id ? 'on' : ''}" aria-pressed="${S.prog === id}" data-rk="pilProg" data-id="${id}"${gaya}>${nm}${m ? `<small>${m.n}/${m.t}</small>` : ''}</button></li>`;
    return [`<div class="rk-saring"><div class="rk-sprog"><ul aria-label="Saring menurut program">${pil('', 'Semua program')}${aktifP.map(p => pil(p.id, esc(p.nama), maju(p), warna(p.id))).join('')}${D.kartu.some(k => !k.program) ? pil('-', 'Di luar program') : ''}</ul></div>${S.prog || S.orang || S.fokus ? '<button type="button" class="rk-link" data-rk="bersih">Hapus saringan</button>' : ''}<label>PIC<select data-rk-pilih="orang">${opsi([['', 'Semua orang'], [D.saya.uid, 'Tugas saya'], ...semuaOrang().filter(x => x[0] !== D.saya.uid), ['-', 'Belum ada PIC']], S.orang)}</select></label></div>
    <div class="rk-papan">${KOLOM.map(([id, nm]) => {
      let x = urutkan(l.filter(k => k.kolom === id)), sisa = 0;
      if (id === 'selesai') { x.sort((a, b) => b.selesaiPada - a.selesaiPada); if (!S.selesai) { const y = x.filter(k => k.selesaiPada >= S14); sisa = x.length - y.length; x = y; } }
      return `<section class="rk-kol" data-kol="${id}" aria-label="${nm}"><h3>${nm}<i>${x.length + sisa}</i></h3><ul>${x.map(kartuHtml).join('') || `<li class="rk-nol">Tidak ada tugas</li>`}</ul>${sisa ? `<button type="button" class="rk-link" data-rk="lama">Tampilkan ${sisa} yang lebih lama</button>` : ''}</section>`; }).join('')}</div>`, minggu()];
  }
  const kosong = (j, t, b = '') => `<div class="rk-kartu rk-kosong"><b>${j}</b><p>${t}</p>${b}</div>`;

  // ---------- program ----------
  const bar = m => `<div class="rk-bar" role="img" aria-label="${m.p}% selesai"><i style="width:${m.p}%"></i></div>`;
  function vProgram() {
    if (!D.program.length) return kosong('Belum ada program', kelola() ? 'Isi target, tindakan, PIC, dan jadwalnya. Progres dihitung dari tindakan yang selesai.' : 'Program akan muncul di sini setelah dibuat manajer.', kelola() ? '<button type="button" class="rk-btn" data-rk="progBaru">Buat program</button>' : '');
    const l = [...D.program].sort((a, b) => (a.status === 'selesai') - (b.status === 'selesai') || (a.tenggat || '9').localeCompare(b.tenggat || '9') || b.dibuat - a.dibuat);
    return `<div class="rk-prog">${l.map(p => { const m = maju(p); return `<article class="${p.status === 'selesai' ? 'tutup' : ''}"${warna(p.id)}><header><h3>${esc(p.nama)}</h3><p>${rentang(p)}</p>${p.pj ? `<p>Penanggung jawab ${esc(p.pj.nama)}</p>` : ''}${p.status === 'selesai' ? '<span class="rk-chip ok">Selesai</span>' : m.telat ? `<span class="rk-chip bad">${m.telat} terlambat</span>` : ''}</header><div class="rk-pt">${hasilHtml(p, m)}${p.tujuan ? `<p class="rk-tujuan">${taut(p.tujuan)}</p>` : ''}</div><div class="rk-maju"><p>${m.t ? `<b>${m.n} dari ${m.t}</b> tindakan selesai` : 'Belum ada tindakan'}</p>${bar(m)}<footer><button type="button" class="rk-btn garis" data-rk="keProg" data-id="${p.id}">Lihat papan</button>${kelola() ? `<button type="button" class="rk-link" data-rk="kartuBaru" data-id="${p.id}">Tambah tindakan</button><button type="button" class="rk-link" data-rk="progUbah" data-id="${p.id}">Ubah</button><button type="button" class="rk-link" data-rk="progStatus" data-id="${p.id}">${p.status === 'selesai' ? 'Aktifkan lagi' : 'Tandai selesai'}</button><button type="button" class="rk-link bad" data-rk="progHapus" data-id="${p.id}">Hapus</button>` : ''}</footer></div></article>`; }).join('')}</div>`;
  }

  // ---------- pesan (ruang tanya & komentar kartu memakai bentuk yang sama) ----------
  const drafIsi = k => esc(S.draf[k] || '');
  const tulisHtml = (kartu, ph) => `<form class="rk-tulis" data-rk-form="tulis" data-kartu="${kartu}"><textarea rows="2" maxlength="2000" data-draf="t:${kartu}" placeholder="${ph}" aria-label="${ph}">${drafIsi('t:' + kartu)}</textarea><div><label><input type="checkbox" name="tanya" data-cekdraf="q:${kartu}"${S.draf['q:' + kartu] ?? !kartu ? ' checked' : ''}> Ini pertanyaan</label><button type="submit" class="rk-btn">Kirim</button></div></form>`;
  function pesanHtml(t, kartu) {
    const bh = u => kelola() || u === D.saya.uid, at = `data-kartu="${kartu}" data-id="${t.id}"`, terbuka = S.balas === t.id;
    return `<li class="rk-pesan${t.buka ? ' buka' : ''}"><div class="rk-ph">${av(t)}<b>${esc(t.nama)}</b><time>${waktu(t.pada)}</time>${t.tanya ? `<span class="rk-chip ${t.buka ? 'warn' : 'ok'}">${t.buka ? 'Belum dijawab' : 'Terjawab'}</span>` : ''}</div><p>${taut(t.teks)}</p>${t.balasan?.length ? `<ul class="rk-bls">${t.balasan.map(b => `<li><div class="rk-ph">${av(b)}<b>${esc(b.nama)}</b><time>${waktu(b.pada)}</time>${bh(b.uid) ? `<button type="button" class="rk-link" data-rk="pesanHapus" ${at} data-bls="${b.id}">Hapus</button>` : ''}</div><p>${taut(b.teks)}</p></li>`).join('')}</ul>` : ''}
    <div class="rk-pa"><button type="button" class="rk-link" data-rk="balas" ${at}>${terbuka ? 'Tutup' : 'Balas'}</button>${t.tanya && bh(t.uid) ? `<button type="button" class="rk-link" data-rk="terjawab" ${at} data-ok="${t.buka ? 1 : ''}">${t.buka ? 'Tandai terjawab' : 'Buka lagi'}</button>` : ''}${bh(t.uid) ? `<button type="button" class="rk-link" data-rk="pesanHapus" ${at}>Hapus</button>` : ''}</div>
    ${terbuka ? `<form class="rk-tulis" data-rk-form="balas" ${at}><textarea rows="2" maxlength="2000" data-draf="b:${t.id}" placeholder="Tulis balasan" aria-label="Tulis balasan">${drafIsi('b:' + t.id)}</textarea><div><span></span><button type="submit" class="rk-btn">Balas</button></div></form>` : ''}</li>`;
  }
  function vTanya() {
    const kq = D.kartu.filter(k => k.nTanya), l = D.tanya.filter(t => S.tanya === 'semua' || t.buka).sort((a, b) => b.buka - a.buka || b.pada - a.pada);
    return `<div class="rk-tanya"><div><div class="rk-kartu">${tulisHtml('', 'Tulis pertanyaan atau hal yang ingin dibahas')}</div><div class="rk-saring"><div class="rk-seg kecil">${[['semua', 'Semua'], ['buka', 'Belum dijawab']].map(([k, n]) => `<button type="button" class="${S.tanya === k ? 'on' : ''}" aria-pressed="${S.tanya === k}" data-rk="tanyaF" data-k="${k}">${n}</button>`).join('')}</div></div>${l.length ? `<ul class="rk-daftar">${l.map(t => pesanHtml(t, '')).join('')}</ul>` : kosong(S.tanya === 'buka' ? 'Semua pertanyaan sudah dijawab' : 'Belum ada diskusi', S.tanya === 'buka' ? 'Pertanyaan baru akan muncul di sini.' : 'Tulis pertanyaan pertama. Seluruh tim di Ruang Kerja ini bisa membaca dan menjawabnya.')}</div>
    <aside class="rk-kartu"><h3>Pertanyaan di kartu</h3>${kq.length ? `<ul class="rk-baris">${kq.map(k => baris(k, `${k.nTanya} belum dijawab`)).join('')}</ul>` : '<p class="rk-sub">Tidak ada pertanyaan terbuka di kartu tugas.</p>'}</aside></div>`;
  }

  // ---------- monitoring ----------
  const baris = (k, ket) => `<li><button type="button" data-rk="buka" data-id="${k.id}">${av(k.pic)}<span><b>${esc(k.judul)}</b><small>${esc([k.pic?.nama || 'Belum ada PIC', progIni(k.program)?.nama].filter(Boolean).join(', '))}</small></span><em>${ket}</em></button></li>`;
  function vMonitor() {
    const h = wib(), h7 = geserHari(h, 7), J = D.kartu.filter(jalan), hari = t => Math.round((Date.parse(h) - Date.parse(t)) / 864e5), byT = (a, b) => a.tenggat.localeCompare(b.tenggat);
    const T = J.filter(telat).sort(byT), C = urutkan(J.filter(k => k.kolom === 'cek')), M = J.filter(k => k.tenggat >= h && k.tenggat <= h7).sort(byT), X = J.filter(k => !k.pic || !k.tenggat), H = D.program.filter(perluCatat);
    const blok = (kls, j, l, ket, nol) => `<article class="rk-blok ${kls}"><h3>${j}<i>${l.length}</i></h3>${l.length ? `<ul class="rk-baris">${l.map(k => baris(k, ket(k))).join('')}</ul>` : `<p class="rk-sub">${nol}</p>`}</article>`;
    const o = semuaOrang().map(([uid, nama]) => { const a = J.filter(k => k.pic?.uid === uid); return { uid, nama, a: a.length, t: a.filter(telat).length, c: a.filter(k => k.kolom === 'cek').length, s: D.kartu.filter(k => k.pic?.uid === uid && k.kolom === 'selesai' && k.selesaiPada >= Date.now() - 30 * 864e5).length }; }).sort((a, b) => b.a - a.a || a.nama.localeCompare(b.nama)), mx = Math.max(1, ...o.map(x => x.a));
    return `<div class="rk-mon">${blok('telat', 'Terlambat', T, k => `<span class="bad">${hari(k.tenggat)} hari</span>`, 'Tidak ada tugas yang terlambat.')}${blok('cek', 'Menunggu dicek', C, () => 'Periksa', 'Tidak ada tugas yang menunggu dicek.')}${blok('dekat', 'Tenggat 7 hari ke depan', M, k => k.tenggat === h ? 'Hari ini' : tgl(k.tenggat), 'Tidak ada tenggat dalam 7 hari ke depan.')}${blok('kurang', 'Belum lengkap', X, k => !k.pic && !k.tenggat ? 'PIC dan tenggat' : !k.pic ? 'PIC kosong' : 'Tenggat kosong', 'Semua tugas sudah punya PIC dan tenggat.')}
    ${D.program.some(berangka) ? `<article class="rk-blok lebar"><h3>Hasil perlu dicatat<i>${H.length}</i></h3>${H.length ? `<ul class="rk-baris">${H.map(p => { const u = capaian(p).u; return `<li><button type="button" data-rk="catat" data-id="${p.id}">${av(p.pj)}<span><b>${esc(p.nama)}</b><small>${esc([p.pj?.nama || 'Belum ada penanggung jawab', kalimat(p.ukur)].join(', '))}</small></span><em>${u ? `Terakhir ${tgl(u.t)}` : 'Belum pernah'}</em></button></li>`; }).join('')}</ul>` : '<p class="rk-sub">Semua hasil program sudah dicatat dalam seminggu terakhir.</p>'}</article>` : ''}
    <article class="rk-blok lebar"><h3>Beban tugas tiap orang</h3><table class="rk-beban"><thead><tr><th>Nama</th><th>Tugas berjalan</th><th>Terlambat</th><th>Perlu dicek</th><th>Selesai 30 hari</th></tr></thead><tbody>${o.map(x => `<tr><td><button type="button" class="rk-link" data-rk="keOrang" data-id="${esc(x.uid)}">${esc(x.nama)}</button></td><td><span class="rk-bb"><i style="width:${x.a / mx * 100}%"></i></span>${x.a}</td><td class="${x.t ? 'bad' : ''}">${x.t}</td><td>${x.c}</td><td>${x.s}</td></tr>`).join('')}</tbody></table></article></div>`;
  }

  // ---------- tim & Google Calendar ----------
  const tanpaEmail = () => D.anggota.filter(a => !a.email && D.kartu.some(k => jalan(k) && k.pic?.uid === a.uid));
  const JWB = { needsAction: ['', 'Undangan terkirim, belum dijawab'], accepted: ['ok', 'Sudah masuk kalender'], tentative: ['', 'Undangan dijawab "Mungkin"'], declined: ['warn', 'Undangan ditolak'], dihapus: ['warn', 'Acaranya dihapus di Google Calendar'] };
  // Keadaan satu tugas di Google Calendar: [warna, kalimat], atau null bila tidak perlu ditampilkan.
  function kalKet(k) {
    if (!D.kal) return null; const x = k.kal, n = k.pic?.nama;
    if (x?.st === 'gagal') return ['warn', x.kode === 'batas' ? 'Belum masuk kalender. Batas undangan Google sedang tercapai, nanti dicoba lagi otomatis.' : 'Belum masuk kalender. Nanti dicoba lagi otomatis.'];
    if (x) return JWB[x.jwb] || JWB.needsAction;
    if (k.kolom === 'selesai' || !kelola()) return null; if (D.kal.st === 'putus') return ['warn', 'Belum dikirim, sambungan Google Calendar terputus'];
    if (!k.pic || !k.tenggat) return ['', `Isi ${!k.pic && !k.tenggat ? 'PIC dan tenggat' : !k.pic ? 'PIC' : 'tenggat'} supaya masuk kalender`];
    if (progIni(k.program)?.status === 'selesai') return null;
    if (!punyaEmail(k.pic.uid)) return ['warn', `Email ${n} belum diisi`]; return k.tenggat < wib() ? ['', 'Tidak dikirim karena tenggatnya sudah lewat'] : ['', 'Sedang dikirim'];
  }
  const punyaEmail = uid => !!D.anggota.find(a => a.uid === uid)?.email;
  function vTim() {
    const K = D.kal, ok = K?.st === 'ok', J = D.kartu.filter(jalan), masuk = k => ok && k.kal?.st === 'ok', h = wib(), dekat = J.filter(k => k.tenggat >= h && k.pic).sort((a, b) => a.tenggat.localeCompare(b.tenggat)).slice(0, 5), n = J.filter(masuk).length, te = tanpaEmail();
    const agenda = dekat.map((k, i) => { const baru = k.tenggat !== dekat[i - 1]?.tenggat; return `<li>${baru ? `<time><small>${hariIni(k.tenggat).slice(0, 3)}</small><b>${+k.tenggat.slice(8)}</b></time>` : '<time></time>'}<button type="button" class="${masuk(k) ? '' : 'belum'}" data-rk="buka" data-id="${k.id}"${warna(k.program)}><span><b>${esc(k.judul)}</b><small>${esc(k.pic.nama)}${ok && !masuk(k) ? !punyaEmail(k.pic.uid) ? ', email belum diisi' : ', belum masuk kalender' : ''}</small></span>${av(k.pic)}</button></li>`; }).join('');
    const kiri = S.sambung ? '<h2>Menghubungkan Google Calendar…</h2><p>Tugas yang sedang berjalan ikut dikirim ke kalender staf. Tunggu sebentar.</p>'
      : ok ? `<span class="rk-gs"><i></i>Terhubung</span><h2>${esc(K.email)}</h2><p>Undangan dikirim atas nama akun ini. Dihubungkan oleh ${esc(K.nama)}, ${tgl(wib(K.pada))}.</p><dl><div><dd>${n}</dd><dt>tugas di kalender</dt></div><div><dd>${te.length}</dd><dt>staf bertugas tanpa email</dt></div></dl><button type="button" class="rk-btn" data-rk="kalPutus">Putuskan</button>`
      : `${K ? '<span class="rk-gs putus"><i></i>Sambungan terputus</span><h2>Hubungkan lagi Google Calendar</h2>' : '<h2>Tugas langsung masuk ke kalender staf</h2>'}<p>${K ? `Izin untuk ${esc(K.email)} sudah tidak berlaku. Tugas tetap tersimpan, tetapi undangan baru belum terkirim.` : 'Hubungkan akun Google-mu sekali. Setelah itu, tugas yang punya PIC dan tenggat otomatis dikirim ke kalender stafnya.'}</p><button type="button" class="rk-btn utama" data-rk="kalMulai">${IKON.tim}Hubungkan Google Calendar</button>${K ? '<button type="button" class="rk-btn" data-rk="kalPutus">Putuskan</button>' : ''}`;
    const orang = [...D.anggota].map(a => { const l = J.filter(k => k.pic?.uid === a.uid); return { ...a, t: l.length, k: l.filter(masuk).length }; });
    return [`<section class="rk-kartu rk-sf"><header><div><h3>Staf ${esc(O.nama)}<i>${orang.length}</i></h3><p class="rk-sub">Undangan dikirim ke email yang tertulis di sini. Staf tanpa akun web juga bisa ditambahkan.</p></div><button type="button" class="rk-btn" data-rk="stafAtur">Atur staf</button></header>
    <ul>${orang.map(a => `<li>${av(a)}<div><b>${esc(a.nama)}</b>${a.email ? `<small>${esc(a.email)}</small>` : '<small class="warn">Email belum diisi</small>'}</div><span class="rk-tk">${a.manual ? 'Tanpa akun web' : 'Punya akun web'}</span><span class="rk-tn">${a.t ? `${a.t} tugas berjalan${ok ? a.k ? `, <b>${a.k} di kalender</b>` : ', belum ada di kalender' : ''}` : 'Belum ada tugas'}</span></li>`).join('')}</ul>
    ${ok ? `<p class="rk-tip">Supaya undangan langsung masuk ke kalender tanpa menekan apa pun, minta staf menyimpan <b>${esc(K.email)}</b> di kontak Google mereka.</p>` : ''}</section>`, `<section class="rk-gk"><div>${kiri}</div><div class="rk-ag"><h3>${ok ? 'Kalender staf, tenggat terdekat' : 'Yang akan masuk ke kalender staf'}</h3>${agenda ? `<ul>${agenda}</ul>` : '<p>Tugas yang punya PIC dan tenggat akan tampil di sini.</p>'}</div></section>`];
  }
  const barisStaf = a => `<li data-uid="${esc(a?.uid || '')}">${av(a || { uid: '', nama: '+' })}${a && !a.manual ? `<b>${esc(a.nama)}</b>` : `<input name="sNama" maxlength="60" value="${esc(a?.nama)}" placeholder="Nama staf" aria-label="Nama staf">`}<input name="sEmail" type="email" inputmode="email" autocapitalize="none" spellcheck="false" maxlength="120" value="${esc(a?.email)}" placeholder="nama@gmail.com" aria-label="Email ${esc(a?.nama || 'staf')}">${a && !a.manual ? '<span></span>' : `<button type="button" class="rk-x" data-rk="stafHapus" aria-label="Hapus ${esc(a?.nama || 'baris')}">×</button>`}</li>`;
  function formStaf() {
    KI = null; buka(`<form data-busy data-rk-form="staf" autocomplete="off" novalidate>${kepala('Atur staf', 'Tulis email Google yang dipakai staf di HP-nya.')}<div class="rk-isi"><fieldset class="rk-sfs"><ul class="rk-tl staf">${D.anggota.map(barisStaf).join('')}</ul><button type="button" class="rk-link" data-rk="stafTambah">+ Tambah staf</button></fieldset></div>${aksiHtml('Simpan daftar')}</form>`, 'lebar');
    dlg.querySelector('form')._hapus = [];
  }
  // Petunjuk di isian tugas: ke kalender siapa dan tanggal berapa.
  function petunjukKal(f) {
    const el = f.querySelector('.rk-pk'); if (!el) return; const u = f.elements.pic.value, t = f.elements.tenggat.value, a = D.anggota.find(x => x.uid === u);
    el.textContent = D.kal?.st !== 'ok' ? '' : !u || !t ? 'Pilih PIC dan tenggat supaya tugas ini masuk Google Calendar.' : !a?.email ? `Email ${a?.nama || 'PIC'} belum diisi, jadi belum bisa masuk kalendernya.` : t < wib() ? 'Tenggatnya sudah lewat, jadi tidak dikirim ke kalender.' : `Akan masuk ke kalender ${a.nama} pada ${tgl(t)}.`;
  }

  // ---------- dialog ----------
  let dlg = null, KI = null;   // KI = kartu yang sedang dibuka: { id, list (komentar), ubah }
  function buka(html, kelas = '') {
    if (!dlg) { dlg = document.createElement('dialog'); dlg.className = 'rk-dlg'; document.body.append(dlg);
      dlg.addEventListener('click', klik); dlg.addEventListener('submit', submit); dlg.addEventListener('input', input); dlg.addEventListener('change', pilih); dlg.addEventListener('keydown', tombol);
      dlg.addEventListener('cancel', e => { if (!bolehTutup()) e.preventDefault(); });
      dlg.addEventListener('close', () => { dlg.innerHTML = ''; KI = null; if (coba) { coba = ''; temaDivisi(O?.divisi, D?.tema); } }); }
    dlg.className = 'rk-dlg ' + kelas; dlg.innerHTML = html; if (kelas === 'susun') dlg.style.setProperty('--atas', (EL.querySelector('.rk-sisi')?.getBoundingClientRect().bottom || 0) + 'px'); if (!dlg.open) kelas === 'susun' ? dlg.show() : dlg.showModal();
  }
  // Isian yang sudah diubah tidak hilang karena salah tekan.
  const bolehTutup = () => { const f = dlg?.querySelector('form[data-berubah]'); if (!f) return true; if (f.dataset.yakin) return true; f.dataset.yakin = 1; dlg.querySelector('.rk-err').textContent = 'Isian belum disimpan. Tutup sekali lagi untuk membuangnya.'; return false; };
  const tutup = () => { if (dlg?.open) dlg.close(); };
  const kepala = (j, s = '') => `<header><div><h2>${j}</h2>${s ? `<p>${s}</p>` : ''}</div><button type="button" class="rk-x" data-rk="tutup" aria-label="Tutup">×</button></header>`;
  const pilihOrang = (nama, v, lbl) => `<label>${lbl}<select name="${nama}">${opsi([['', 'Pilih orang'], ...semuaOrang(v)], v?.uid || '')}</select></label>`;
  const dt = (n, l, v) => `<label>${l}<input type="date" name="${n}" value="${esc(v || '')}"></label>`;
  const aksiHtml = (t, hapus = '') => `<p class="rk-err" role="alert"></p><footer>${hapus}<span></span><button type="button" class="rk-btn garis" data-rk="tutup">Batal</button><button type="submit" class="rk-btn">${t}</button></footer>`;
  // ---------- buat / ubah program ----------
  const barisTindakan = (judul = '', contoh = '') => `<li${contoh ? ` data-contoh="${esc(judul)}"` : ''}><input name="tJudul" maxlength="160" value="${esc(judul)}" placeholder="Tulis tindakan" aria-label="Tindakan" enterkeyhint="next"><span class="rk-tpic">${av(null)}<select name="tPic" aria-label="PIC tindakan">${opsi([['', 'PIC'], ...D.anggota.map(a => [a.uid, a.nama])], '')}</select></span><input type="date" name="tTgl" aria-label="Tenggat tindakan"><button type="button" class="rk-x" data-rk="barisHapus" aria-label="Hapus tindakan">×</button></li>`;
  // Angka target memakai format dan hitungan yang sama dengan Planning Cerita.
  const KATA = { menaikkan: 'Menaikkan', menurunkan: 'Menurunkan', menyelesaikan: 'Menyelesaikan' };
  const angka = s => { const m = /([\d.,]+)\s*(.*)$/.exec(s || ''); if (!m) return null; let n = parseFloat(m[1].replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')), u = m[2].trim().toLowerCase(); if (isNaN(n)) return null; for (const [k, v] of [['ribu', 1e3], ['rb', 1e3], ['juta', 1e6], ['jt', 1e6], ['miliar', 1e9], ['m', 1e9]]) if (u === k || u.startsWith(k + ' ')) { n *= v; u = u.slice(k.length).trim(); break; } return { n, u }; };
  const beda = u => { const a = angka(u.dari), b = angka(u.ke); if (u.kata === 'menyelesaikan' || !a || !b || a.u !== b.u || a.n === b.n) return ['']; const naik = b.n > a.n, d = Math.abs(b.n - a.n), f = x => x.toLocaleString('id-ID', { maximumFractionDigits: 1 }); if (naik !== (u.kata === 'menaikkan')) return [`Periksa lagi: angkanya justru ${naik ? 'naik' : 'turun'}.`, true]; return [a.u.startsWith('%') ? `${naik ? 'Naik' : 'Turun'} ${f(d)} poin persen` : a.n ? `${naik ? 'Naik' : 'Turun'} ${f(d / a.n * 100)}%` : '']; };
  const kalimat = u => u.apa ? `${KATA[u.kata]} ${u.apa}${u.kata !== 'menyelesaikan' && u.dari && u.ke ? ` dari ${u.dari} ke ${u.ke}` : ''}` : '';
  // Program lama hanya punya kalimat target: angkanya diambil dari kalimat itu bila polanya jelas.
  const ukurIni = p => { if (p?.ukur) return p.ukur; const t = p?.target || '', m = /^(.+?)\s+(naik|turun)\s+dari\s+(.{1,24}?)\s+ke\s+(.{1,24})$/i.exec(t); return m ? { kata: /naik/i.test(m[2]) ? 'menaikkan' : 'menurunkan', apa: m[1].charAt(0).toLowerCase() + m[1].slice(1), dari: m[3], ke: m[4] } : { kata: t ? 'menyelesaikan' : 'menaikkan', apa: t, dari: '', ke: '' }; };
  const isiUkur = f => { const v = n => f.elements[n].value.trim(), kata = v('kata'), polos = kata === 'menyelesaikan'; return { kata, apa: v('apa'), dari: polos ? '' : v('dari'), ke: polos ? '' : v('ke') }; };
  const targetHtml = (u, t) => { if (!u?.apa || !u.dari || !u.ke) return t ? `<p class="rk-target"><span>Target</span>${esc(t)}</p>` : ''; const [b, salah] = beda(u); return `<div class="rk-angka"><span>${KATA[u.kata]} ${esc(u.apa)}</span><p><b>${esc(u.dari)}</b><i aria-label="ke">→</i><b class="ke">${esc(u.ke)}</b>${b && !salah ? `<em>${b}</em>` : ''}</p></div>`; };
  // ---------- hasil: angka terbaru dibanding kondisi awal dan target ----------
  const selisihHari = t => Math.round((Date.parse(wib()) - Date.parse(t)) / 864e5);
  const berangka = p => !!(p.ukur?.apa && p.ukur.dari && p.ukur.ke), bolehCatat = p => p.status !== 'selesai' && berangka(p) && (kelola() || p.pj?.uid === D.saya.uid);
  const capaian = p => { const l = p.hasil || [], u = l.at(-1), a = angka(p.ukur?.dari), z = angka(p.ukur?.ke), v = u && angka(u.v); return { l, u, p: a && z && v && a.n !== z.n ? Math.round(Math.max(0, Math.min(1, (v.n - a.n) / (z.n - a.n))) * 100) : null }; };
  // Perlu dicatat lagi: program berjalan yang belum punya catatan seminggu terakhir.
  const perluCatat = p => p.status !== 'selesai' && berangka(p) && !(p.mulai > wib()) && selisihHari(capaian(p).u?.t || p.mulai || wib(p.dibuat)) >= 7;
  const garisHasil = p => { const a = [p.ukur.dari, ...(p.hasil || []).map(x => x.v)].map(x => angka(x)?.n).filter(x => x != null); if (a.length < 3) return ''; const mi = Math.min(...a), ma = Math.max(...a), X = i => 4 + i * 92 / (a.length - 1), Y = v => 28 - (ma === mi ? .5 : (v - mi) / (ma - mi)) * 22; return `<svg class="rk-grs" viewBox="0 0 100 32" width="100" height="32" aria-hidden="true"><path d="${a.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join('')}"/><circle cx="${X(a.length - 1)}" cy="${Y(a.at(-1))}" r="3.5"/></svg>`; };
  function hasilHtml(p, m) {
    if (!berangka(p)) return targetHtml(p.ukur, p.target);
    const c = capaian(p), u = p.ukur, tb = bolehCatat(p) ? `<button type="button" class="rk-btn${perluCatat(p) ? '' : ' garis'}" data-rk="catat" data-id="${p.id}">Catat hasil</button>` : '';
    if (!c.u) return targetHtml(u, p.target).replace(/<\/div>$/, `<div class="rk-hs"><small>Hasil belum pernah dicatat</small>${tb}</div></div>`);
    const kata = c.p === 100 ? ['Target tercapai.', 'ok'] : c.p !== null && m.p >= 70 && c.p < 40 ? ['Tindakan hampir selesai, tetapi hasilnya belum banyak bergerak. Cek lagi caranya.', 'warn'] : [`Dicatat ${esc(c.u.nama)}, ${tgl(c.u.t)}`, ''];
    return `<div class="rk-angka"><span>${KATA[u.kata]} ${esc(u.apa)}</span><p><b class="ke">${esc(c.u.v)}</b>${garisHasil(p)}</p>${c.p === null ? '' : `<div class="rk-bar" role="img" aria-label="${c.p}% menuju target"><i style="width:${c.p}%"></i></div>`}<div class="rk-uj"><span>Awal ${esc(u.dari)}</span>${c.p === null ? '' : `<b>${c.p}% tercapai</b>`}<span>Target ${esc(u.ke)}</span></div><div class="rk-hs"><small class="${kata[1]}">${kata[0]}</small>${tb}</div></div>`;
  }
  const riwayatHtml = p => { const l = [...(p.hasil || [])].reverse(); return l.length ? `<section><h3>Riwayat</h3><ul class="rk-rwy">${l.map(x => `<li><span>${tgl(x.t)}</span><b>${esc(x.v)}</b><small>${esc(x.nama)}</small><button type="button" class="rk-x" data-rk="hasilHapus" data-id="${p.id}" data-k="${x.t}" aria-label="Hapus catatan ${tgl(x.t)}">×</button></li>`).join('')}</ul></section>` : ''; };
  function formHasil(p) {
    KI = null; const u = p.ukur;
    buka(`<form data-busy data-rk-form="hasil" data-id="${p.id}" autocomplete="off" novalidate>${kepala('Catat hasil', esc(p.nama))}<div class="rk-isi"><p>${esc(u.apa.charAt(0).toUpperCase() + u.apa.slice(1))}: awalnya <b>${esc(u.dari)}</b>, targetnya <b>${esc(u.ke)}</b>. Cukup dicatat seminggu sekali.</p><div class="rk-dua"><label>Angka terbaru<input class="rk-besar" name="v" maxlength="24" placeholder="Contoh: ${esc(u.ke)}"></label><label>Per tanggal<input type="date" name="t" value="${wib()}" max="${wib()}"></label></div><div class="rk-rw">${riwayatHtml(p)}</div></div>${aksiHtml('Simpan hasil')}</form>`);
    dlg.querySelector('[name=v]').focus();
  }
  const DURASI = [[7, '1 minggu'], [14, '2 minggu'], [30, '1 bulan'], [90, '3 bulan']];
  // Halaman penyusunan mengikuti Planning Cerita: target di atas, tindakan bercabang di bawahnya, berakhir di hasil.
  // Dialog dibuka tanpa mode modal supaya menu samping tetap bisa dipakai, jadi terasa sebagai satu halaman.
  function formProgram(p) {
    KI = null; const uk = ukurIni(p), ct = p ? [] : O.contoh || [], pj = p ? p.pj : D.anggota.find(a => a.uid === D.saya.uid);
    buka(`<form data-busy data-rk-form="program" data-id="${p?.id || ''}" autocomplete="off" novalidate><div class="rk-lbr">
      <header><button type="button" class="rk-link" data-rk="tutup">${IKON.kembali}Kembali</button><h1>${p ? 'Ubah program' : 'Buat program'}</h1></header>
      <section class="rk-pita"><input class="rk-nm" name="nama" maxlength="100" value="${esc(p?.nama)}" placeholder="Tulis nama program" aria-label="Nama program">
        <div class="rk-ps"><span>Hasil yang ingin dicapai</span><div class="rk-p1"><select name="kata" aria-label="Jenis target">${opsi(Object.entries(KATA), uk.kata)}</select><input name="apa" maxlength="120" value="${esc(uk.apa)}" placeholder="misalnya: penjualan hampers" aria-label="Yang ingin dicapai"></div></div>
        <div class="rk-p2"><label>Kondisi sekarang<input name="dari" maxlength="24" value="${esc(uk.dari)}" placeholder="Contoh: 100 juta"></label><i aria-hidden="true">→</i><label>Target<input name="ke" maxlength="24" value="${esc(uk.ke)}" placeholder="Contoh: 120 juta"></label><p class="rk-ukh" role="status"></p></div>
        <div class="rk-p3">${dt('mulai', 'Mulai', p?.mulai)}${dt('tenggat', 'Tenggat', p?.tenggat)}<label>Penanggung jawab<span class="rk-tpic">${av(pj)}<select name="pj">${opsi([['', 'Pilih orang'], ...semuaOrang(pj)], pj?.uid || '')}</select></span></label></div>
        <div class="rk-cips" role="group" aria-label="Lama program">${DURASI.map(([d, t]) => `<button type="button" class="rk-cip" aria-pressed="false" data-rk="durasi" data-k="${d}">${t}</button>`).join('')}</div>
        <label class="rk-ps">Alasannya<textarea name="tujuan" rows="1" maxlength="1000" placeholder="Mengapa program ini perlu dijalankan (boleh dikosongkan)">${esc(p?.tujuan)}</textarea></label></section>
      <section class="rk-cab"><div class="rk-cabj"><h2>Supaya tercapai, apa yang perlu dikerjakan?</h2>${p ? '<p class="rk-sub">Tindakan diubah lewat kartunya di papan tugas.</p>' : `<div class="rk-cips">${ct.length ? `<span>Isi dari contoh</span>${ct.map((c, i) => `<button type="button" class="rk-cip" aria-pressed="false" data-rk="contoh" data-k="${i}">${esc(c[0])}</button>`).join('')}` : ''}</div>`}</div>
        ${p ? `<ul class="rk-tl susun baca">${urutkan(maju(p).l).map(k => `<li><b>${esc(k.judul)}</b><span class="rk-tpic">${av(k.pic)}${k.pic ? esc(k.pic.nama) : 'Belum ada PIC'}</span><span>${k.tenggat ? tgl(k.tenggat) : 'Belum ada tenggat'}</span></li>`).join('') || '<li><b>Belum ada tindakan</b></li>'}</ul>` : `<ul class="rk-tl susun">${barisTindakan().repeat(3)}</ul><div class="rk-tbh"><button type="button" class="rk-link" data-rk="barisTambah">+ Tambah tindakan</button><button type="button" class="rk-link" data-rk="tglOto">Bagi tenggat sampai tanggal akhir</button></div>`}
        <p class="rk-akhir" role="status"></p></section>
    </div><div class="rk-bawah"><div><p class="rk-err" role="alert"></p><button type="button" class="rk-btn garis" data-rk="tutup">Batal</button><button type="submit" class="rk-btn utama">${p ? 'Simpan perubahan' : 'Simpan program'}</button></div></div></form>`, 'susun');
    const f = dlg.querySelector('form'); segarkanForm(f); dlg.scrollTop = 0; f.elements.nama.focus({ preventScroll: true });
  }
  // Isian yang belum benar: kembali [nama kolom, pesan], atau null bila siap disimpan.
  function periksa(f) {
    const v = x => f.elements[x].value.trim(), u = isiUkur(f);
    if (!v('nama')) return ['nama', 'Isi nama program dulu.'];
    if ((u.dari || u.ke) && !u.apa) return ['apa', 'Tulis hasil apa yang ingin dicapai.'];
    if (!u.dari !== !u.ke) return [u.dari ? 'ke' : 'dari', 'Isi angka sekarang dan angka targetnya.'];
    if (v('mulai') && v('tenggat') && v('mulai') > v('tenggat')) return ['tenggat', 'Tanggal mulai tidak boleh setelah tenggat.'];
    return null;
  }
  const barisIsi = f => [...f.querySelectorAll('.rk-tl:not(.baca) li')].map(l => { const g = n => l.querySelector(`[name=${n}]`).value.trim(); return { l, judul: g('tJudul'), pic: g('tPic'), tenggat: g('tTgl') }; });
  const orangIni = (f, uid) => { const x = D.anggota.find(a => a.uid === uid); return x || (uid && progIni(f.dataset.id)?.pj?.uid === uid ? progIni(f.dataset.id).pj : null); };
  function segarkanForm(f) {
    const v = n => f.elements[n].value.trim(), u = isiUkur(f), [bd, salah] = beda(u), h = f.querySelector('.rk-ukh'), m = v('mulai'), z = v('tenggat'), hari = m && z && z >= m ? (Date.parse(z) - Date.parse(m)) / 864e5 : 0;
    f.querySelectorAll('.rk-tpic').forEach(s => { const x = s.querySelector('select'); if (x) s.querySelector('i').outerHTML = av(orangIni(f, x.value)); });
    f.querySelector('.rk-p2').hidden = u.kata === 'menyelesaikan'; h.textContent = bd; h.classList.toggle('salah', !!salah);
    f.querySelectorAll('[data-rk=durasi]').forEach(b => { const on = hari === +b.dataset.k; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    const ta = f.elements.tujuan; ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px';
    // Ujung cabang: hasil yang dituju, dirangkai dari isian di atas.
    f.querySelector('.rk-akhir').innerHTML = u.apa ? `<b>${u.ke ? `${esc(u.apa.charAt(0).toUpperCase() + u.apa.slice(1))} menjadi ${esc(u.ke)}` : esc(kalimat(u))}</b>${z ? `<span>${tgl(z)}</span>` : ''}` : '<span>Hasil yang ingin dicapai akan tampil di sini.</span>';
  }
  function pakaiContoh(f, i, b) {
    // Kalimat target contoh hanya mengisi kotak yang masih kosong atau masih berisi contoh lain. Angkanya tetap diisi sendiri.
    const el = f.elements, [, , uk] = O.contoh[i], pakai = b.getAttribute('aria-pressed') !== 'true';
    if (uk && (!el.apa.value.trim() || el.apa.value === f.dataset.apa)) { el.apa.value = f.dataset.apa = pakai ? uk[1] : ''; if (pakai) { el.kata.value = uk[0]; el.dari.placeholder = 'Contoh: ' + uk[2]; el.ke.placeholder = 'Contoh: ' + uk[3]; } }
    const ul = f.querySelector('.rk-tl'), on = b.getAttribute('aria-pressed') !== 'true';
    // Hanya baris kosong dan baris contoh yang belum disentuh yang diganti; tulisan sendiri tetap ada.
    barisIsi(f).forEach(x => { if (!x.pic && !x.tenggat && (!x.judul || x.judul === x.l.dataset.contoh)) x.l.remove(); });
    ul.insertAdjacentHTML('beforeend', on ? O.contoh[i][1].map(j => barisTindakan(j, 1)).join('') : ''); if (!ul.children.length) ul.innerHTML = barisTindakan().repeat(3);
    f.querySelectorAll('[data-rk=contoh]').forEach(x => { const y = on && x === b; x.classList.toggle('on', y); x.setAttribute('aria-pressed', y); });
  }
  function tanggalOto(f) {
    const a = f.elements.mulai.value, z = f.elements.tenggat.value, l = barisIsi(f).filter(x => x.judul), n = (Date.parse(z) - Date.parse(a)) / 864e5;
    if (!(n > 0)) { f.querySelector('.rk-err').textContent = 'Isi tanggal mulai dan tenggat program dulu.'; return; }
    if (!l.length) { f.querySelector('.rk-err').textContent = 'Tulis tindakannya dulu, lalu tenggatnya bisa dibagi rata.'; return; }
    l.forEach((x, i) => { if (!x.tenggat) x.l.querySelector('[name=tTgl]').value = geserHari(a, Math.round(n * (i + 1) / l.length)); });
  }
  // Enter di baris tindakan melanjutkan ke baris berikutnya, seperti menulis daftar.
  function tombol(e) {
    if (e.key !== 'Enter' || e.isComposing || e.target.name !== 'tJudul') return; e.preventDefault(); const li = e.target.closest('li'); if (!e.target.value.trim()) return;
    if (!li.nextElementSibling) li.parentElement.insertAdjacentHTML('beforeend', barisTindakan()); li.nextElementSibling.querySelector('input').focus();
  }
  function rayakan() {
    if (!halus()) return; const d = document.createElement('div'); d.className = 'rk-pesta'; d.setAttribute('aria-hidden', 'true');
    d.innerHTML = Array.from({ length: 36 }, (_, i) => `<i style="--x:${(Math.random() * 80 - 40).toFixed(1)}vw;--y:${(-Math.random() * 38 - 8).toFixed(1)}vh;--r:${Math.round(Math.random() * 900 - 450)}deg;--h:${RONA[i % 8]};animation-delay:${i * 6}ms"></i>`).join('');
    document.body.append(d); setTimeout(() => d.remove(), 2200);
  }
  const kartuTema = () => Object.entries(TEMA).map(([id, t]) => `<button type="button" class="rk-tm${id === coba ? ' on' : ''}" aria-pressed="${id === coba}" data-rk="temaPilih" data-id="${id}" style="--tn:${t.navy};--ta:${t.accent};--tb:${t.accent2};--ts:${t.soft}"><span aria-hidden="true"><i></i><u><s></s><s></s><s></s></u></span><b>${esc(t.nama)}</b></button>`).join('');
  const modeHtml = () => [['terang', 'Terang'], ['gelap', 'Gelap']].map(([k, n]) => { const on = gelap() === (k === 'gelap'); return `<button type="button" class="${on ? 'on' : ''}" aria-pressed="${on}" data-rk="mode" data-k="${k}">${n}</button>`; }).join('');
  function formTampilan() {
    KI = null; coba = TEMA[D.tema] ? D.tema : 'navy';
    buka(`<form data-rk-form="tampilan">${kepala('Pengaturan tampilan')}<div class="rk-isi"><section><h3>Tema warna</h3><p class="rk-sub">Ketuk tema untuk mencobanya di layar ini. Setelah disimpan, tema berlaku untuk semua anggota ${esc(O.nama)}.</p><div class="rk-tema">${kartuTema()}</div></section><section><h3>Mode layar</h3><p class="rk-sub">Hanya berlaku di perangkat ini dan langsung tersimpan.</p><div class="rk-seg kecil rk-mode">${modeHtml()}</div></section></div>${aksiHtml('Simpan tema')}</form>`, 'lebar');
  }
  const barisCek = x => `<li data-cid="${esc(x?.id || '')}"><input name="cek" maxlength="200" value="${esc(x?.t)}" placeholder="Langkah kecil" aria-label="Isi checklist"><button type="button" class="rk-x" data-rk="barisHapus" aria-label="Hapus baris">×</button></li>`;
  const barisTaut = x => `<li><input name="tt" maxlength="80" value="${esc(x?.t)}" placeholder="Nama file" aria-label="Nama tautan"><input name="tu" type="url" maxlength="500" value="${esc(x?.u)}" placeholder="https://" aria-label="Alamat tautan"><button type="button" class="rk-x" data-rk="barisHapus" aria-label="Hapus baris">×</button></li>`;
  function formKartu(k, prog = '') {
    if (k) KI = { ...KI, id: k.id, ubah: true };
    buka(`<form data-busy data-rk-form="kartu" data-id="${k?.id || ''}" novalidate>${kepala(k ? 'Ubah tugas' : 'Tambah tugas')}<div class="rk-isi"><label>Judul<input name="judul" maxlength="160" value="${esc(k?.judul)}"></label><label>Program<select name="program">${opsi([['', 'Di luar program'], ...D.program.filter(p => p.status !== 'selesai' || p.id === (k?.program || prog)).map(p => [p.id, p.nama])], k?.program ?? prog)}</select></label><div class="rk-tiga">${pilihOrang('pic', k?.pic, 'PIC')}${dt('mulai', 'Mulai', k?.mulai)}${dt('tenggat', 'Tenggat', k?.tenggat)}</div><p class="rk-pk" role="status"></p><label>Keterangan<textarea name="ket" rows="3" maxlength="3000">${esc(k?.ket)}</textarea></label><fieldset><legend>Checklist</legend><ul class="rk-tl cek">${(k?.cek || []).map(barisCek).join('')}</ul><button type="button" class="rk-link" data-rk="cekTambah">Tambah langkah</button></fieldset><fieldset><legend>Tautan file</legend><ul class="rk-tl taut">${(k?.tautan || []).map(barisTaut).join('')}</ul><button type="button" class="rk-link" data-rk="tautTambah">Tambah tautan</button></fieldset></div>${aksiHtml(k ? 'Simpan perubahan' : 'Simpan tugas')}</form>`, 'lebar'); petunjukKal(dlg.querySelector('form'));
  }
  async function bukaKartu(id) { KI = { id, list: null }; S.balas = ''; gambarKartu(); await muatKomentar(); }
  async function muatKomentar() { const ki = KI; if (!ki) return; try { const r = await P({ aksi: 'komentar', kartu: ki.id }); if (KI?.id !== ki.id) return; KI.list = r.list; KI.n = kartuIni(ki.id)?.nKomentar; KI.gagal = false; } catch { if (KI?.id === ki.id && !KI.list) KI.gagal = true; } if (KI?.id === ki.id && !KI.ubah) gambarKartu(); }
  function segarkanKartu() { if (!KI || KI.ubah || !dlg?.open) return; if (!kartuIni(KI.id)) { tutup(); return kabar('Kartu ini sudah dihapus.', true); } gambarKartu(); if (KI.list) muatKomentar(); }
  function gambarKartu() {
    const k = kartuIni(KI.id); if (!k) return; const m = milik(k), p = progIni(k.program), y = dlg?.querySelector('.rk-isi')?.scrollTop || 0, er = dlg?.open ? dlg.querySelector('.rk-err')?.textContent || '' : '';
    const f = dlg?.contains(document.activeElement) ? document.activeElement : null, fk = f?.dataset.draf || '', sel = fk ? [f.selectionStart, f.selectionEnd] : null;
    const kol = KOLOM.filter(([id]) => kelola() || (k.kolom === 'selesai' ? id === 'selesai' : id !== 'selesai'));
    buka(`<div class="rk-det">${kepala(esc(k.judul), p ? esc(p.nama) : 'Di luar program')}<div class="rk-isi"><dl><div><dt>PIC</dt><dd>${k.pic ? esc(k.pic.nama) : 'Belum ada'}</dd></div><div><dt>Jadwal</dt><dd class="${telat(k) ? 'bad' : ''}">${rentang(k)}${telat(k) ? ' (terlambat)' : ''}</dd></div>${(() => { const x = kalKet(k); return x ? `<div><dt>Google Calendar</dt><dd class="rk-kd ${x[0]}">${esc(x[1])}</dd></div>` : ''; })()}</dl>
    <div class="rk-pindah"><span>Posisi</span>${m ? `<div class="rk-seg kecil">${kol.map(([id, n]) => `<button type="button" class="${k.kolom === id ? 'on' : ''}" aria-pressed="${k.kolom === id}" data-rk="pindah" data-id="${k.id}" data-k="${id}">${n}</button>`).join('')}</div>` : `<b>${NK[k.kolom]}</b>`}</div>${m && !kelola() && k.kolom !== 'selesai' ? '<p class="rk-sub">Kalau sudah beres, pindahkan ke Perlu dicek. Manajer yang menandai selesai.</p>' : ''}
    ${k.ket ? `<p class="rk-ket">${taut(k.ket)}</p>` : ''}
    ${k.cek?.length ? `<section><h3>Checklist<i>${k.cek.filter(x => x.ok).length}/${k.cek.length}</i></h3><ul class="rk-cek">${k.cek.map(x => `<li><label><input type="checkbox" data-rk-cek="${x.id}"${x.ok ? ' checked' : ''}${m ? '' : ' disabled'}><span>${esc(x.t)}</span></label></li>`).join('')}</ul></section>` : ''}
    ${k.tautan?.length || m ? `<section><h3>Tautan file</h3>${k.tautan?.length ? `<ul class="rk-tt">${k.tautan.map(x => `<li><a href="${esc(x.u)}" target="_blank" rel="noopener noreferrer">${esc(x.t || x.u)}</a></li>`).join('')}</ul>` : ''}${m && !((k.tautan || []).length >= 10) ? `<form class="rk-tf" data-rk-form="tautan" novalidate><input name="t" maxlength="80" placeholder="Nama file" aria-label="Nama file" data-draf="lt:${k.id}" value="${drafIsi('lt:' + k.id)}"><input name="u" type="text" inputmode="url" maxlength="500" placeholder="https://" aria-label="Alamat tautan" data-draf="lu:${k.id}" value="${drafIsi('lu:' + k.id)}"><button type="submit" class="rk-btn garis">Tambah</button></form>` : ''}</section>` : ''}
    <section><h3>Diskusi</h3>${tulisHtml(k.id, 'Tulis komentar atau pertanyaan')}${KI.list ? KI.list.length ? `<ul class="rk-daftar">${[...KI.list].reverse().map(t => pesanHtml(t, k.id)).join('')}</ul>` : '<p class="rk-sub">Belum ada komentar.</p>' : `<p class="rk-sub">${KI.gagal ? 'Komentar belum bisa dimuat. Tutup lalu buka lagi kartunya.' : 'Memuat komentar…'}</p>`}</section></div>
    <p class="rk-err" role="alert">${esc(er)}</p>${kelola() ? `<footer><button type="button" class="rk-link bad" data-rk="kartuHapus" data-id="${k.id}">Hapus tugas</button><span></span><button type="button" class="rk-btn garis" data-rk="kartuUbah" data-id="${k.id}">Ubah tugas</button></footer>` : ''}</div>`);
    dlg.querySelector('.rk-isi').scrollTop = y;
    if (fk) { const n = [...dlg.querySelectorAll('[data-draf]')].find(x => x.dataset.draf === fk); if (n) { n.focus({ preventScroll: true }); n.setSelectionRange(...sel); } }
  }
  function yakin(judul, teks, tombol, data, pesan) { KI = null; buka(`<form data-busy data-rk-form="yakin">${kepala(judul)}<div class="rk-isi"><p>${teks}</p></div><p class="rk-err" role="alert"></p><footer><span></span><button type="button" class="rk-btn garis" data-rk="tutup">Batal</button><button type="submit" class="rk-btn merah">${tombol}</button></footer></form>`); dlg.querySelector('form')._d = [data, pesan]; }

  // ---------- pindah kartu ----------
  async function pindah(id, kolom, sebelum) {
    const k = kartuIni(id); if (!k || !milik(k) || (k.kolom === kolom && sebelum === undefined)) return;
    if (!kelola() && kolom !== k.kolom && (kolom === 'selesai' || k.kolom === 'selesai')) return kabar('Pindahkan ke "Perlu dicek" dulu. Manajer yang menandai selesai.', true);
    if (kirim) return kabar('Perubahan sebelumnya masih disimpan.', true);
    const l = urutkan(D.kartu.filter(x => x.kolom === kolom && x.id !== id)), i = sebelum ? l.findIndex(x => x.id === sebelum) : -1, urut = i < 0 ? Math.max(Date.now(), (l.at(-1)?.urut || 0) + 1) : i ? (l[i - 1].urut + l[i].urut) / 2 : l[0].urut - 1000;
    const lama = { kolom: k.kolom, urut: k.urut, selesaiPada: k.selesaiPada }; Object.assign(k, { kolom, urut, selesaiPada: kolom === 'selesai' ? k.selesaiPada || Date.now() : 0 }); gambar(); if (KI && !KI.ubah && dlg?.open) gambarKartu();
    if (!await ubah({ aksi: 'geser', id, kolom, urut })) { const x = kartuIni(id); if (x === k) { Object.assign(k, lama); gambar(); if (KI && !KI.ubah && dlg?.open) gambarKartu(); } }
  }
  let seret = '';
  const garisHapus = () => EL.querySelectorAll('.rk-atasnya,.rk-kol.kena').forEach(x => x.classList.remove('rk-atasnya', 'kena'));
  function drag(e) {
    if (e.type === 'dragstart') { const b = e.target.closest?.('.rk-k'); if (!b) return; seret = b.dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', seret); b.classList.add('diseret'); return; }
    if (e.type === 'dragend') { seret = ''; garisHapus(); EL.querySelectorAll('.diseret').forEach(x => x.classList.remove('diseret')); return; }
    const kol = e.target.closest?.('.rk-kol'); if (!seret || !kol) return; e.preventDefault(); garisHapus();
    const b = kol.dataset.kol === 'selesai' ? null : [...kol.querySelectorAll('.rk-k')].find(x => { const r = x.getBoundingClientRect(); return x.dataset.id !== seret && e.clientY < r.top + r.height / 2; });
    if (e.type === 'dragover') { kol.classList.add('kena'); b?.classList.add('rk-atasnya'); return; }
    const id = seret; seret = ''; pindah(id, kol.dataset.kol, kol.dataset.kol === 'selesai' && kartuIni(id)?.kolom === 'selesai' ? undefined : b?.dataset.id || null);
  }

  // ---------- kejadian ----------
  function klik(e) {
    const b = e.target.closest('[data-rk]'); if (!b) return; const { id, k, kartu } = b.dataset, a = b.dataset.rk;
    if (dlg?.open && !dlg.contains(b) && !['tema', 'keluar'].includes(a)) { if (!bolehTutup()) return; tutup(); }   // pindah menu saat halaman penyusunan terbuka
    if (a === 'ulang') { galat = ''; gambar(); return muat(); }
    if (a === 'sub') { S.sub = k; gambar(); return scrollTo(0, 0); }
    const mode = m => { document.documentElement.dataset.rkTema = m; try { localStorage.setItem('rk-tema', m); } catch {} gambar(); };
    if (a === 'tema') { mode(gelap() ? 'terang' : 'gelap'); return EL.querySelector('[data-rk=tema]')?.focus(); }
    if (a === 'mode') { mode(k); dlg.querySelector('.rk-mode').innerHTML = modeHtml(); return dlg.querySelector(`[data-rk=mode][data-k=${k}]`).focus(); }
    if (a === 'atur') return formTampilan();
    if (a === 'temaPilih') { coba = id; warnai(id); return dlg.querySelectorAll('.rk-tm').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }); }
    if (a === 'keluar') return O.keluar();
    if (a === 'fokus') { S.fokus = S.fokus === k ? '' : k; return gambar(); }
    if (a === 'pilProg') { S.prog = id; return gambar(); }
    if (a === 'bersih') { S.prog = S.orang = S.fokus = ''; return gambar(); }
    if (a === 'zoom') { S.zoom = k; S.geser = 0; return gambar(); }
    if (a === 'lgeser') { S.geser = +k ? S.geser + +k : 0; return gambar(); }
    if (a === 'tanyaF') { S.tanya = k; return gambar(); }
    if (a === 'lama') { S.selesai = true; return gambar(); }
    if (a === 'keProg') { S.sub = 'papan'; S.prog = id; S.orang = S.fokus = ''; return gambar(); }
    if (a === 'keOrang') { S.sub = 'papan'; S.prog = S.fokus = ''; S.orang = id; return gambar(); }
    if (a === 'buka') return bukaKartu(id);
    if (a === 'tutup') { if (bolehTutup()) tutup(); return; }
    if (a === 'progBaru') return formProgram();
    if (a === 'progUbah') return formProgram(progIni(id));
    if (a === 'kalMulai') { b.disabled = true; return P({ aksi: 'kalMulai' }).then(x => { location.href = x.url; }).catch(x => { b.disabled = false; kabar(pesanGalat(x), true); }); }
    if (a === 'kalPutus') return yakin('Putuskan Google Calendar?', `Tugas yang masih berjalan dihapus dari kalender staf, dan tugas baru tidak lagi dikirim. Semua tugas di Ruang Kerja tetap ada.`, 'Putuskan', { aksi: 'kalPutus' }, 'Google Calendar diputuskan.');
    if (a === 'stafAtur') return formStaf();
    if (a === 'stafHapus') { const li = b.closest('li'), f = b.closest('form'), u = li.dataset.uid; if (u && !b.dataset.yakin) { b.dataset.yakin = 1; b.textContent = 'Hapus?'; b.classList.add('yakin'); return; } if (u) f._hapus.push(u); f.dataset.berubah = 1; return li.remove(); }
    if (a === 'catat') return formHasil(progIni(id));
    if (a === 'hasilHapus') { if (!b.dataset.yakin) { b.dataset.yakin = 1; b.textContent = 'Hapus?'; b.classList.add('yakin'); return; } return ubah({ aksi: 'hapusHasil', id, t: k }, 'Catatan dihapus.', b).then(ok => { const w = dlg?.querySelector('.rk-rw'), p = progIni(id); if (ok && w && p) w.innerHTML = riwayatHtml(p); }); }
    if (a === 'progStatus') { const p = progIni(id), s = p.status === 'selesai' ? 'aktif' : 'selesai'; return ubah({ aksi: 'statusProgram', id, status: s }, s === 'selesai' ? 'Program ditandai selesai.' : 'Program aktif lagi.', b); }
    if (a === 'progHapus') { const p = progIni(id), n = maju(p).t; return yakin('Hapus program?', `<b>${esc(p.nama)}</b>${n ? ` beserta ${n} tugas dan seluruh diskusinya` : ''} akan dihapus permanen dan tidak bisa dikembalikan.`, 'Hapus program', { aksi: 'hapusProgram', id }, 'Program dihapus.'); }
    if (a === 'kartuBaru') return formKartu(null, id || (progIni(S.prog) ? S.prog : ''));
    if (a === 'kartuUbah') return formKartu(kartuIni(id));
    if (a === 'kartuHapus') return yakin('Hapus tugas?', `<b>${esc(kartuIni(id).judul)}</b> dan diskusinya akan dihapus permanen.`, 'Hapus tugas', { aksi: 'hapusKartu', id }, 'Tugas dihapus.');
    if (a === 'pindah') return pindah(id, k);
    const tl = b.closest('fieldset')?.querySelector('.rk-tl'), tambah = h => { tl.insertAdjacentHTML('beforeend', h); tl.lastElementChild.querySelector('input').focus(); };
    const fs = b.closest('[data-rk-form=program]');
    if (a === 'contoh' || a === 'durasi' || a === 'tglOto') {
      fs.dataset.berubah = 1; delete fs.dataset.yakin; fs.querySelector('.rk-err').textContent = '';
      if (a === 'contoh') pakaiContoh(fs, +k, b); else if (a === 'tglOto') tanggalOto(fs); else { const m = fs.elements.mulai; if (!m.value) m.value = wib(); fs.elements.tenggat.value = geserHari(m.value, +k); }
      return segarkanForm(fs);
    }
    if (a === 'stafTambah') return tambah(barisStaf()); if (a === 'barisTambah') return tambah(barisTindakan()); if (a === 'cekTambah') return tambah(barisCek()); if (a === 'tautTambah') return tambah(barisTaut());
    if (a === 'barisHapus') { const f = b.closest('form'); f.dataset.berubah = 1; b.closest('li').remove(); if (fs) segarkanForm(fs); return; }
    const segar = () => kartu ? gambarKartu() : gambar(), akar = kartu ? dlg : EL;
    if (a === 'balas') { S.balas = S.balas === id ? '' : id; segar(); akar.querySelector(`[data-draf="b:${id}"]`)?.focus(); return; }
    if (a === 'terjawab') return ubah({ aksi: 'terjawab', kartu, id, ok: !!b.dataset.ok }, '', b);
    if (a === 'pesanHapus') { if (!b.dataset.yakin) { b.dataset.yakin = 1; b.textContent = 'Yakin hapus?'; b.classList.add('bad'); return; } return ubah({ aksi: 'hapusPesan', kartu, id, balasan: b.dataset.bls || '' }, 'Pesan dihapus.', b); }
  }
  async function submit(e) {
    const f = e.target.closest('[data-rk-form]'); if (!f) return; e.preventDefault(); const t = f.dataset.rkForm, { id, kartu } = f.dataset, b = f.querySelector('[type=submit]'), v = n => f.elements[n]?.value.trim() ?? '', er = m => { f.querySelector('.rk-err').textContent = m; };
    if (t === 'tampilan') { const nm = TEMA[coba].nama.replace(' (bawaan)', ''); if (await ubah({ aksi: 'tema', tema: coba }, `Tema ${nm} tersimpan untuk semua anggota.`, b)) tutup(); return; }
    if (t === 'hasil') {
      const p = progIni(id); let n = v('v'); if (!p) return er('Program ini sudah dihapus.'); if (!angka(n)) { er('Isi hasilnya dengan angka.'); return f.elements.v.focus(); }
      const st = (/[\d.,]+\s*(.*)$/.exec(p.ukur.ke) || [])[1] || ''; if (/^[\d.,]+$/.test(n) && st) n += (st[0] === '%' ? '' : ' ') + st;   // "265" menjadi "265 kotak"
      const a = angka(n), z = angka(p.ukur.ke); if (z && a.u !== z.u) { er(`Samakan satuannya dengan target, misalnya ${p.ukur.ke}.`); return f.elements.v.focus(); }
      if (await ubah({ aksi: 'catatHasil', id, v: n, t: v('t') }, 'Hasil tersimpan.', b)) { delete f.dataset.berubah; tutup(); } return;
    }
    if (t === 'staf') {
      const l = [...f.querySelectorAll('.staf li')].map(x => ({ x, uid: x.dataset.uid, nama: x.querySelector('[name=sNama]')?.value.trim(), email: x.querySelector('[name=sEmail]').value.trim() })).filter(x => x.uid || x.nama || x.email), tp = l.find(x => x.nama === ''), em = l.find(x => x.email && !/^\S+@\S+\.\S+$/.test(x.email));
      if (tp) { er('Isi nama stafnya dulu.'); return tp.x.querySelector('[name=sNama]').focus(); } if (em) { er('Email ini belum benar. Contoh: nama@gmail.com'); return em.x.querySelector('[name=sEmail]').focus(); }
      if (await ubah({ aksi: 'simpanStaf', list: l.map(({ x, ...y }) => y), hapus: f._hapus }, 'Daftar staf tersimpan.', b)) { delete f.dataset.berubah; tutup(); } return;
    }
    if (t === 'yakin') { if (await ubah(...f._d, b)) tutup(); return; }
    if (t === 'program') { const x = periksa(f); if (x) { er(x[1]); return f.elements[x[0]].focus(); } }
    if (t === 'program' || t === 'kartu') {
      const wajib = t === 'program' ? 'nama' : 'judul'; er(''); if (!v(wajib)) { er(t === 'program' ? 'Isi nama program dulu.' : 'Isi judul tugas dulu.'); return f.elements[wajib].focus(); }
      if (v('mulai') && v('tenggat') && v('mulai') > v('tenggat')) return er('Tanggal mulai tidak boleh setelah tenggat.');
      const li = s => [...f.querySelectorAll(s)], g = (l, n) => l.querySelector(`[name=${n}]`).value.trim();
      let data;
      if (t === 'program') { const tl = li('.rk-tl:not(.baca) li').map(l => ({ judul: g(l, 'tJudul'), pic: g(l, 'tPic'), tenggat: g(l, 'tTgl') })); if (tl.some(x => !x.judul && (x.pic || x.tenggat))) return er('Ada baris tindakan yang belum diberi nama.'); data = { aksi: 'simpanProgram', id, nama: v('nama'), ...(() => { const u = isiUkur(f), p = progIni(id); return p && !p.ukur && p.target && u.apa === p.target ? { target: p.target } : { target: kalimat(u), ukur: u }; })(), tujuan: v('tujuan'), pj: v('pj'), mulai: v('mulai'), tenggat: v('tenggat'), tindakan: tl.filter(x => x.judul) }; }
      else { const tt = li('.taut li').map(l => ({ t: g(l, 'tt'), u: g(l, 'tu') })).filter(x => x.t || x.u); if (tt.some(x => !/^https?:\/\/\S+$/i.test(x.u))) return er('Alamat tautan harus lengkap dan diawali https://'); data = { aksi: 'simpanKartu', id, judul: v('judul'), program: v('program'), pic: v('pic'), mulai: v('mulai'), tenggat: v('tenggat'), ket: v('ket'), cek: li('.cek li').map(l => ({ id: l.dataset.cid, t: g(l, 'cek') })).filter(x => x.t), tautan: tt }; }
      if (await ubah(data, id ? 'Perubahan tersimpan.' : t === 'program' ? 'Program tersimpan. Tindakannya sudah ada di papan.' : 'Tugas tersimpan.', b)) { delete f.dataset.berubah; if (t === 'kartu' && id) bukaKartu(id); else tutup(); if (t === 'program' && !id) { S.sub = 'papan'; S.prog = progIni(balasan?.id) ? balasan.id : ''; S.orang = S.fokus = ''; gambar(); scrollTo(0, 0); rayakan(); } }
      return;
    }
    if (t === 'tautan') { const k = KI.id, u = v('u'); if (!/^https?:\/\/\S+$/i.test(u)) return kabar('Alamat tautan harus lengkap dan diawali https://', true); const dr = [S.draf['lt:' + k], S.draf['lu:' + k]]; S.draf['lt:' + k] = S.draf['lu:' + k] = ''; if (!await ubah({ aksi: 'tautan', id: k, tautan: { t: v('t'), u } }, 'Tautan ditambahkan.', b)) [S.draf['lt:' + k], S.draf['lu:' + k]] = dr; return; }
    const ta = f.querySelector('textarea'), teks = ta.value.trim(); if (!teks) return ta.focus();
    const dk = ta.dataset.draf, qk = 'q:' + kartu, sb = S.balas, q = S.draf[qk]; S.draf[dk] = ''; if (t === 'balas') S.balas = ''; else delete S.draf[qk]; ta.blur();
    const ok = await ubah(t === 'balas' ? { aksi: 'balas', kartu, id, teks } : { aksi: 'tulis', kartu, teks, tanya: f.elements.tanya.checked }, '', b);
    if (!ok) { S.draf[dk] = teks; S.balas = sb; if (q !== undefined) S.draf[qk] = q; }
  }
  function input(e) { const d = e.target.dataset?.draf; if (d) S.draf[d] = e.target.value; const c = e.target.dataset?.cekdraf; if (c) S.draf[c] = e.target.checked; const f = e.target.closest('form[data-busy]'); if (f) { f.dataset.berubah = 1; delete f.dataset.yakin; f.querySelector('.rk-err').textContent = ''; if (f.dataset.rkForm === 'program') segarkanForm(f); if (f.dataset.rkForm === 'kartu') petunjukKal(f); } }
  async function pilih(e) {
    const p = e.target.dataset?.rkPilih; if (p) { S[p] = e.target.value; return gambar(); }
    const c = e.target.dataset?.rkCek; if (!c) return; const k = kartuIni(KI.id), x = k.cek.find(y => y.id === c), ok = e.target.checked;
    if (!await ubah({ aksi: 'centang', id: k.id, cek: c, ok })) { x.ok = !ok; if (KI && !KI.ubah) gambarKartu(); }
  }

  window.RuangKerja = {
    tema: temaDivisi,   // dipanggil halaman divisi sebelum login, dari salinan di perangkat
    // Halaman masuk. o = { nama, ket, akun, id, pw: tulisan label, bantu: [alamat, tulisan], masuk(id, password) → Promise }
    gerbang(el, o) {
      el.innerHTML = `<div class="rk rk-gerbang"><section><img src="/logo-omaopa.webp" alt="Oma Opa Cakery" width="64" height="64"><h1>Ruang Kerja<br>${esc(o.nama)}</h1><p>${esc(o.ket)}</p></section>
  <form action="javascript:void 0" novalidate><h2>Masuk</h2><p>${esc(o.akun)}</p><label>${esc(o.id)}<input name="id" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="40"></label><label>${esc(o.pw)}<input name="pw" type="password" autocomplete="current-password" maxlength="64"></label><p class="rk-err" role="alert"></p><button type="submit" class="rk-btn utama">Masuk</button><a href="${esc(o.bantu[0])}">${esc(o.bantu[1])}</a></form></div>`;
      const f = el.querySelector('form'), b = f.querySelector('button'), say = m => { f.querySelector('.rk-err').textContent = m; };
      f.onsubmit = async e => {
        e.preventDefault(); const id = f.elements.id.value.trim().toLowerCase(), pw = f.elements.pw.value; if (!id || !pw) return say('Isi kedua kolom dulu.');
        b.disabled = true; say('');
        try { await o.masuk(id, pw); }
        catch (x) { say(/network/.test(x?.code) ? 'Koneksi sedang bermasalah. Coba lagi.' : /too-many/.test(x?.code) ? 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.' : 'Akun atau password tidak cocok. Periksa lagi, lalu coba masuk.'); b.disabled = false; }
      };
    },
    lepas() { tutup(); segarT = 0; O = D = null; galat = ''; },   // dipanggil saat akun keluar
    pasang(el, o) {
      if (!O || O.kunci !== o.kunci || O.divisi !== o.divisi) { tutup(); D = null; galat = ''; S = awal(); muatJalan = null; }
      O = O && O.kunci === o.kunci && O.divisi === o.divisi ? Object.assign(O, o) : { ...o };
      if (EL !== el || !el._rk) { EL = el; el._rk = true; el.addEventListener('click', klik); el.addEventListener('submit', submit); el.addEventListener('input', input); el.addEventListener('change', pilih); for (const t of ['dragstart', 'dragend', 'dragover', 'drop']) el.addEventListener(t, drag); }
      gambar(); muat();
      // Perubahan dari orang lain dicek tiap 45 detik selama halaman dilihat (murah: server cukup membaca satu angka).
      if (!timer) { timer = setInterval(() => { if (aktif() && !document.hidden && !seret && !kirim && D) { muat(); segarKal(); } }, 45e3); document.addEventListener('visibilitychange', () => { if (!document.hidden && aktif() && !kirim && D) muat(); }); }
    },
  };
})();
