'use strict';
// /marketing (owner 2026-12-15): metrik Instagram, iklan Meta dan Google Maps. Data dari satu dokumen privat
// forecastPlans/reference_00000000000000a0_0 (kind 'marketing'), diperbarui otomatis tiap pagi oleh
// integration/marketing-pull.mjs. Akses: semua akun Forecast aktif + akun Marketing (daftar di sini, disetujui Master).
import { getApps, getApp, initializeApp } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, serverTimestamp, collection, query, where, orderBy, limit, onSnapshot, Timestamp, deleteDoc, updateDoc, getDocs } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-functions.js';

const KEY = 'reference_00000000000000a0_0';
// Arsip permanen performa harian Google (owner 16 Des): hari yang sudah keluar dari jendela ±540 hari Google.
const ARC_KEY = 'reference_00000000000000a1_0';
// Iklan aktif (owner 16 Des): dokumen kecil terpisah, diperbarui tiap ±1 jam oleh integration/marketing-live.mjs.
const LIVE_KEY = 'reference_00000000000000a2_0';
let LIVE_GET = null;
let ARC = null;
const DEV = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has('dev');
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('id-ID');
const fmt = n => nf.format(Math.round(n || 0));
const compact = n => { n = Math.round(n || 0); const a = Math.abs(n); return a >= 1e9 ? (n / 1e9).toFixed(1).replace('.', ',') + ' M' : a >= 1e6 ? (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace('.', ',') + ' jt' : a >= 1e4 ? (n / 1e3).toFixed(0) + ' rb' : nf.format(n); };
const rp = n => 'Rp' + compact(n);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const dLabel = s => { const [y, m, d] = s.split('-'); return `${+d} ${MON[+m - 1]}`; };
const dLabelY = s => { const [y, m, d] = s.split('-'); return `${+d} ${MON[+m - 1]} ${y}`; };
const mLabel = s => { const [y, m] = s.split('-'); return `${MON[+m - 1]} ${y.slice(2)}`; };
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
const sum = a => a.reduce((x, y) => x + (y || 0), 0);
const OBJ = { OUTCOME_AWARENESS: ['Awareness', 'warn'], OUTCOME_TRAFFIC: ['Traffic', 'good'], OUTCOME_ENGAGEMENT: ['Engagement', ''], OUTCOME_SALES: ['Penjualan', 'good'], OUTCOME_LEADS: ['Leads', 'good'], LINK_CLICKS: ['Klik link', 'good'], POST_ENGAGEMENT: ['Engagement', ''], MESSAGES: ['Pesan', 'good'], REACH: ['Jangkauan', 'warn'], BRAND_AWARENESS: ['Awareness', 'warn'], VIDEO_VIEWS: ['Tayangan video', ''] };

// ---------- akses ----------
let ME = null, CALL = null, VID = async () => { throw new Error('video tidak tersedia'); };   // pengguna (jenis akun & area) dan pemanggil Cloud Function
let D = null, S = { tf: {}, popOpen: false, adCamp: '', adOpen: null, mode: 'm', quick: 28, day: '', month: '', year: '', from: '', to: '', area: '', outlet: '', gran: 'auto', tab: 'ringkasan', mapsMetric: 'imp', sort: ['imp', -1], open: null, revView: 'reply', postSort: 'reach', pg: {}, more: {} };
// Pengaturan (owner 16 Des 2026): aturan tim dari server (mkAkses 'saya', diubah Master) + tampilan pribadi di perangkat ini.
const ATUR_DEF = { balasTarget: 50, telpTurun: 20, dilihatAmbang: 5, merekAmbang: 3, luarWilayah: 15, umurUlasan: 120, penutup: 'Salam hangat,\nOma Opa Cakery', iklanHarianMaks: 200000, iklanBulananMaks: 5000000, iklanRadius: 5, iklanDurasi: 7, aiStafMaks: 5, aiManajerMaks: 10, iklanLangsung: 0 };
let ATUR = { ...ATUR_DEF };
const PREF_DEF = { tabAwal: 'ringkasan', cmpAwal: 'ly' };
const pref = () => { try { return { ...PREF_DEF, ...JSON.parse(localStorage.getItem('mk-pref') || '{}') }; } catch { return { ...PREF_DEF }; } };
const FORM_TABS = ['akun', 'atur', 'buat', 'biaya', 'aktif', 'akai'];
const gate = $('#mk-gate'), app = $('#mk-app');
let lastViewTab = null;   // tab yang terakhir digambar (animasi muncul hanya saat pindah tab)
app.addEventListener('animationend', () => app.classList.remove('mk-fade'));
function gateMsg(html) { gate.hidden = false; app.hidden = true; gate.innerHTML = `<div class="mk-card mk-gate-card mk-fade"><span class="mk-eyebrow">OMA OPA CAKERY</span><h1>Marketing</h1>${html}</div>`; }
// Status memuat: kartu yang sama, hanya teksnya berganti (tanpa animasi ulang = tidak berkedip; owner 15 Des).
// Animasi memuat bertahap (owner 16 Des): daftar tahap + bilah progres. Persen tiap tahap mendekati batas tahap berikutnya
// seiring waktu (perkiraan), lalu meloncat saat tahap benar-benar selesai.
const LD_STEP = [['Memeriksa akun & hak akses', 0, 18, 1.2], ['Mengunduh data Instagram, iklan & Google', 18, 70, 2.5], ['Membuka data & arsip', 70, 88, 1], ['Menyiapkan grafik & ringkasan', 88, 99, .8]];
const ldHtml = () => `<p class="mk-sub">Menyiapkan halaman…</p><div class="ld-bar"><i data-ldbar></i></div><ol class="ld-steps" data-steps>${LD_STEP.map(x => `<li><i></i><span>${x[0]}</span></li>`).join('')}</ol><small class="ld-pct" data-ldpct>0%</small>`;
let ldIdx = -1, ldT0 = 0, ldTimer = 0;
function gateLoad(i) {
  let c = gate.querySelector('[data-steps]');
  if (!c || gate.hidden) { gateMsg(ldHtml()); gate.firstElementChild.dataset.load = ''; c = gate.querySelector('[data-steps]'); }
  ldIdx = i; ldT0 = performance.now();
  c.querySelectorAll('li').forEach((li, j) => { li.className = j < i ? 'ok' : j === i ? 'on' : ''; });
  gate.querySelector('.mk-sub').textContent = LD_STEP[i][0] + '…';
  ldTick(); if (!ldTimer) ldTimer = setInterval(ldTick, 100);
}
function ldTick() {
  if (gate.hidden || ldIdx < 0 || !gate.querySelector('[data-ldbar]')) { clearInterval(ldTimer); ldTimer = 0; return; }
  const [, a, b, tau] = LD_STEP[ldIdx], t = (performance.now() - ldT0) / 1000, pc = a + (b - a) * .95 * (1 - Math.exp(-t / tau));
  gate.querySelector('[data-ldbar]').style.width = pc.toFixed(1) + '%'; gate.querySelector('[data-ldpct]').textContent = Math.floor(pc) + '%';
}
const paint = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
async function decode(d, kind = 'marketing') {
  const bytes = Uint8Array.from(atob(d.payload), c => c.charCodeAt(0));
  const raw = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), b => b.toString(16).padStart(2, '0')).join('');
  if (hash !== d.sha256) throw Error('checksum');
  const x = JSON.parse(new TextDecoder().decode(raw)); if (x.kind !== kind) throw Error('kind'); return x;
}
// ---- Chat tim marketing & siapa yang online (owner 15 Des) ----
// Modul chat Forecast (../forecast/forecast-chat.js) dipakai ulang dengan ruang sendiri: marketingChat + marketingPresence.
// Pengirim & Master melihat siapa yang sudah/belum membaca dan jam bacanya; Master juga melihat tab yang sedang dibuka.
function chatName(user, role, raw) {
  let n = String(role?.name || raw?.name || raw?.nama || '').trim();
  if (!n || /^\+?\d{8,}$/.test(n)) n = String(user.email || '').endsWith('@forecast.omaopa.fun') ? user.email.split('@')[0] : (ME?.master ? 'Master' : 'Admin');
  return n.slice(0, 60);
}
const chatRole = () => (ME?.master ? 'Master' : ME?.jenis?.nama || 'Akun Forecast').slice(0, 30);
const tabName = t => ALL_TABS.find(x => x[0] === t)?.[1] || ({ akun: 'Akun', atur: 'Pengaturan', buat: 'Buat Iklan', cari: 'Pencarian', biaya: 'Biaya AI', aktif: 'Iklan aktif', akai: 'Analisa AI iklan' })[t] || t;
function chatInit(user, name) {
  if (window.ForecastChatAPI) return;
  const DAY = 864e5, common = { title: 'Chat tim marketing', sub: 'Dibaca semua akun yang membuka halaman Marketing', storeKey: 'mk-chat-read-', uid: () => user.uid, isMaster: () => !!ME?.master, tabName };
  window.ForecastAuth = { role: { name } };
  if (DEV) {   // uji lokal tanpa Firestore
    const now = Date.now(), msgs = [{ id: 'a', uid: 'u1', name: 'Rina', text: 'Pagi tim, konten Holiday Package jangkauannya bagus 👍', at: now - 50 * 60e3 }, { id: 'b', uid: user.uid, name, text: 'Siap, iklan Jateng minggu depan kita lanjut.', at: now - 20 * 60e3 }];
    const pres = [{ uid: user.uid, name, role: chatRole(), at: now, online: true, tab: S.tab }, { uid: 'u1', name: 'Rina', role: 'Staf Marketing', at: now - 60e3, online: true, tab: 'ig', chatRead: now - 20 * 60e3, chatReads: [{ m: now - 20 * 60e3, s: now - 12 * 60e3 }] }, { uid: 'u2', name: 'Budi', role: 'Admin Marketing', at: now - 3 * 36e5, online: false }];
    let cbM = null, cbP = null; const push = () => { cbM?.(msgs.slice()); cbP?.(pres.slice()); };
    window.ForecastChatAPI = { ...common, listen(cb) { cbM = cb; setTimeout(push, 50); return () => {}; }, listenPresence(cb) { cbP = cb; setTimeout(push, 60); return () => {}; },
      async send(t) { msgs.push({ id: 'm' + Date.now(), uid: user.uid, name, text: t, at: Date.now() }); push(); }, async remove(id) { const i = msgs.findIndex(m => m.id === id); if (i >= 0) msgs.splice(i, 1); push(); },
      async edit(id, t) { const m = msgs.find(x => x.id === id); if (m) { m.text = t; m.editedAt = Date.now(); } push(); }, async markSeen() {} };
    return;
  }
  const db = ME.db, col = collection(db, 'marketingChat'), presRef = uid => doc(db, 'marketingPresence', uid);
  // Keadaan untuk panel online Master dititipkan di `tab` (aturan Firestore hanya mengizinkan kolom yang ada, maks 20 huruf):
  // "ig|i|a3" = tab | a aktif / i idle ≥5 menit / h web tidak dilihat | detik sejak aktivitas terakhir (basis 36).
  let gerak = Date.now(), terkirim = 'a', kirimAt = 0;
  const keadaan = () => document.hidden ? 'h' : Date.now() - gerak >= 5 * 60e3 ? 'i' : 'a';
  const isiTab = () => { terkirim = keadaan(); kirimAt = Date.now(); return `${String(S.tab || '').slice(0, 11)}|${terkirim}|${Math.min(1679615, Math.max(0, Math.round((Date.now() - gerak) / 1000))).toString(36)}`; };
  const uraiTab = p => { const [t, st, d] = String(p.tab || '').split('|'); return st ? { ...p, tab: t, buka: p.online, act: { st, diam: parseInt(d, 36) || 0 } } : { ...p, buka: p.online }; };
  const beat = (online = true, extra) => setDoc(presRef(user.uid), { name, role: chatRole(), tab: isiTab(), at: serverTimestamp(), online, ...(extra || {}) }, { merge: true }).catch(() => {});
  let off = null, log = null, sent = 0;
  // Jam baca dikoreksi ke jam server (jam HP bisa maju/mundur): selisih diukur sekali per sesi.
  const clock = async () => { if (off != null) return off; const t0 = Date.now(); await beat(true); try { const at = (await getDoc(presRef(user.uid))).data()?.at?.toMillis?.(); off = at ? at - (t0 + Date.now()) / 2 : 0; } catch { off = 0; } return off; };
  window.ForecastChatAPI = { ...common,
    listen(cb) { return onSnapshot(query(col, where('at', '>=', Timestamp.fromMillis(Math.floor(Date.now() / DAY) * DAY - 30 * DAY)), orderBy('at', 'desc'), limit(300)), s => cb(s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })).reverse()), () => cb(null)); },
    send(text) { const t = String(text).trim().slice(0, 1000); if (!t) return Promise.resolve(); return setDoc(doc(col), { uid: user.uid, name, text: t, at: serverTimestamp(), expireAt: Timestamp.fromMillis(Date.now() + 30 * DAY) }); },
    remove(id) { return deleteDoc(doc(db, 'marketingChat', id)); },
    edit(id, text) { const t = String(text).trim().slice(0, 1000); if (!t) return Promise.reject(Error('kosong')); return updateDoc(doc(db, 'marketingChat', id), { text: t, editedAt: serverTimestamp() }); },
    async cleanup() { const s = await getDocs(query(col, where('expireAt', '<', Timestamp.now()), limit(100))); await Promise.all(s.docs.map(d => deleteDoc(d.ref).catch(() => {}))); },
    listenPresence(cb) { return onSnapshot(collection(db, 'marketingPresence'), s => cb(s.docs.map(d => uraiTab({ uid: d.id, ...d.data({ serverTimestamps: 'estimate' }) }))), () => cb(null)); },
    async markSeen(field, t) {
      if (field !== 'chatRead' || !(t > 0) || t <= sent) return; sent = t;
      if (!log) { try { log = ((await getDoc(presRef(user.uid))).data()?.chatReads || []).filter(x => x && x.m > 0).slice(-30); } catch { log = []; } }
      if ((log.at(-1)?.m || 0) >= Math.floor(t)) return beat(true, { chatRead: Timestamp.fromMillis(Math.floor(t)) });
      const o = await clock(); log = [...log, { m: Math.floor(t), s: Date.now() + o }].slice(-30);
      return beat(true, { chatRead: Timestamp.fromMillis(Math.floor(t)), chatReads: log });
    },
  };
  // Detak online tiap 2 menit saat tab dilihat (hemat baca), langsung saat tab dibuka lagi / pindah bagian.
  beat(true); setInterval(() => { if (!document.hidden) beat(true); }, 120e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) gerak = Date.now(); beat(true); });
  // Kembali dari idle: kabari segera (maks 1x per 20 detik). Masuk idle ikut detak 2 menit, jadi tidak ada tulisan tambahan.
  const tanda = () => { gerak = Date.now(); if (terkirim === 'i' && Date.now() - kirimAt > 20e3) beat(true); };
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']) addEventListener(ev, tanda, { passive: true, capture: true });
  let mm = 0; addEventListener('mousemove', () => { const n = Date.now(); if (n - mm > 5e3) { mm = n; tanda(); } }, { passive: true });
  addEventListener('pagehide', () => beat(false));
  let lastTab = S.tab; setInterval(() => { if (S.tab !== lastTab && !document.hidden) { lastTab = S.tab; beat(true); } }, 15e3);
}
// Chip "N online" & panel rinci khusus Master: marketing-online.js (owner 29 Des).

// Owner 16 Des "masih patah-patah": hitungan berat (dampak iklan ke kasir, analisa konten/iklan, daftar perhatian)
// dikerjakan lebih dulu saat halaman diam, satu per satu, supaya kunjungan pertama ke tab tidak tersendat.
function prewarm() {
  const jobs = [() => flights(), () => analisa(), () => attList()];
  const idle = window.requestIdleCallback ? (f => requestIdleCallback(f, { timeout: 5000 })) : (f => setTimeout(f, 400));
  const next = () => { const j = jobs.shift(); if (j) idle(() => { try { j(); } catch {} next(); }); };
  next();
}
function ready(data) {
  const first = !D; D = prep(data); applyAccess();
  if (first) { Object.assign(S, filterDefaults()); const pt = pref().tabAwal; if (pt !== 'ringkasan' && ALL_TABS.some(x => x[0] === pt) && canTab(pt)) switchTab(pt); restoreState(); }
  if (app.hidden) { app.classList.add('mk-fade'); lastViewTab = S.tab; }
  gate.hidden = true; app.hidden = false; render(); prewarm();
  if (first && S._scroll) { const y = S._scroll; delete S._scroll; setTimeout(() => scrollTo(0, y), 60); }
}
// ---------- versi baru & data baru otomatis (owner 2026-12-15) ----------
// Kode: cek tiap 5 menit; bila ada versi baru, muat ulang sendiri saat halaman diam ≥2 menit (tab, filter,
// dan posisi scroll dikembalikan) — atau langsung lewat tombol "Muat sekarang". Data harian: diganti diam-diam.
let lastAct = Date.now(), newCode = false;
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input', 'scroll']) addEventListener(ev, () => { lastAct = Date.now(); }, { passive: true, capture: true });
// Buat iklan: file video/gambar yang dipilih & unggahan yang sedang jalan tidak bisa disimpan → jangan muat ulang otomatis.
const busyNow = () => !!S.popOpen || !!document.activeElement?.matches?.('input,textarea,select') || !!document.querySelector('[data-busy]') || !!IK.busy || AKAI.busy || AKAI.tBusy || (S.tab === 'buat' && !!BKF);
function saveState() { try { S.tf[S.tab] = pickF(); sessionStorage.setItem('mk-restore', JSON.stringify({ at: Date.now(), tab: S.tab, tf: S.tf, gran: S.gran, scroll: scrollY })); } catch {} }
function restoreState() {
  try { const x = JSON.parse(sessionStorage.getItem('mk-restore') || 'null'); sessionStorage.removeItem('mk-restore'); if (!x || Date.now() - x.at > 5 * 60e3) return;
    S.tf = x.tf || {}; S.gran = x.gran || 'auto'; if (x.tab && (x.tab !== 'akun' || canManage())) S.tab = x.tab; Object.assign(S, S.tf[S.tab] || {}); S._scroll = x.scroll || 0; } catch {}
}
const assetSet = html => new Set([...html.matchAll(/(?:src|href)="([^"]+\?v=[^"]+)"/g)].map(m => m[1]));
async function checkCode() {
  try { const t = await (await fetch(location.pathname + '?vcheck=' + Date.now(), { cache: 'no-store' })).text(), want = assetSet(t), have = assetSet(document.documentElement.outerHTML);
    if (want.size >= 3 && [...want].some(v => !have.has(v))) { newCode = true; $('#mk-update').hidden = false; } } catch {}
}
// Draf Buat iklan ikut disimpan diam-diam sebelum halaman dimuat ulang/ditutup (sama seperti tombol Simpan draf) — 16 Des.
function bkSimpanDiam() { try { if (!BK || !canBuat() || !(BK.teks || BK.post || BK.areas?.length || BK.outlets?.length)) return; const { src, step, detail, file, ...rest } = BK; localStorage.setItem('mk-iklan-draf', JSON.stringify(rest)); } catch {} }
addEventListener('pagehide', bkSimpanDiam);
function reloadNow() { saveState(); bkSimpanDiam(); location.reload(); }
$('#mk-update').onclick = reloadNow;


if (DEV) {
  // uji lokal: ?dev (Master) atau ?dev&jenis=staf / outlet / pemantau
  const q = new URLSearchParams(location.search), jn = q.get('jenis'), mem = { akun: [{ uid: 'u1', id: 'rina.mkt', name: 'Rina', role: 'marketing', status: 'active', jenis: 'staf', area: '' }, { uid: 'u2', id: 'budi', name: 'Budi', role: 'forecaster', status: 'active', jenis: '', area: '' }, { uid: 'u3', id: 'sari', name: 'Sari', role: '', status: 'pending', jenis: '', area: '' }], jenis: [{ id: 'manajer', nama: 'Manajer Marketing', tabs: ['ringkasan', 'maps', 'ulasan', 'ig', 'iklan'], draf: true, kirim: 'semua', batas: 50, areaSaja: false, kelolaAkun: true, ket: 'Memimpin tim marketing.' }, { id: 'admin', nama: 'Admin Marketing', tabs: ['ringkasan', 'maps', 'ulasan', 'ig', 'iklan'], draf: true, ket: '' }, { id: 'staf', nama: 'Staf Marketing', tabs: ['ringkasan', 'maps', 'ulasan', 'ig', 'iklan'], draf: true, ket: '' }, { id: 'outlet', nama: 'Tim Outlet', tabs: ['ringkasan', 'maps', 'ulasan'], draf: false, ket: '' }, { id: 'pemantau', nama: 'Pemantau', tabs: ['ringkasan', 'maps', 'ulasan', 'ig', 'iklan'], draf: false, ket: '' }], rb: {} };
  ME = jn ? { uid: 'x', master: false, jenis: mem.jenis.find(j => j.id === jn), area: q.get('area') || '' } : { uid: 'm', master: true, jenis: null, area: '' };
  CALL = async (fn, d) => { await new Promise(r => setTimeout(r, 250)); if (fn === 'mkAkses') { if (d.aksi === 'daftar') return { akun: mem.akun, jenis: mem.jenis }; if (d.aksi === 'buat') { mem.akun.push({ uid: 'n' + Date.now(), id: d.id, name: d.name, role: 'marketing', status: 'active', jenis: d.jenis, area: d.area }); return { ok: true }; } if (d.aksi === 'atur') { const u = mem.akun.find(x => x.uid === d.uid); if (d.setujui) { u.status = 'active'; u.role = 'marketing'; } for (const k of ['status', 'jenis', 'area']) if (d[k] != null) u[k] = d[k]; return { ok: true }; } if (d.aksi === 'simpanJenis') { mem.jenis = d.list; return { ok: true }; } }
    if (fn === 'mkBalasan') { if (d.aksi === 'daftar') return { list: Object.values(mem.rb) }; const rid = d.name.split('/').pop(); if (d.aksi === 'draf') mem.rb[rid] = { rid, teks: d.teks, status: 'draf', olehNama: 'Uji' }; if (d.aksi === 'hapus') delete mem.rb[rid]; return { ok: true }; }
    if (fn === 'mkAnalisaBerjalan') { if (d.aksi === 'riwayat') return { list: mem.akai || [] };
      if (d.aksi === 'buka') return (mem.akaiH || {})[d.id];
      if (d.aksi === 'tanya') { await new Promise(r => setTimeout(r, /[?&]lambat\b/.test(location.search) ? 9000 : 1800)); const ob = ((mem.akaiOb ||= {})[d.id] ||= []);
        ob.push({ peran: 'user', teks: d.tanya, oleh: 'Master', pada: new Date().toISOString() }, { peran: 'ai', rp: 410, pada: new Date().toISOString(), teks: `Uji lokal — jawaban untuk: **${d.tanya.slice(0, 60)}**\n\nYang paling mendesak adalah iklan dengan hook di bawah 12%:\n- Hook 18% vs patokan 30% — pembuka kurang kuat\n- Biaya per chat Rp31.000, dua kali median toko\n\nLangkah:\n1. Jeda iklan itu hari ini\n2. Ganti 2 detik pertama dengan potongan kue yang dibelah\n3. Tayangkan ulang dengan budget sama, evaluasi lagi setelah 12 jam` });
        if (/gagal/.test(d.tanya)) { ob.splice(-2); throw Object.assign(new Error('x'), { message: 'AI gagal menjawab, coba lagi.' }); }
        return { obrolan: ob, rp: 410, sisa: 15 - ob.filter(x => x.peran === 'user').length }; }
      await new Promise(r => setTimeout(r, /[?&]lambat\b/.test(location.search) ? 14000 : 2500));
      const ids = d.iklan.map(x => x.id), kp = ['hentikan', 'revisi materi', 'scale up', 'pertahankan', 'tunggu data'];
      const res = { ringkasan: `Uji lokal: ${ids.length} iklan dianalisa. Retensi video umumnya lemah — separuh penonton pergi di detik 2.`, prioritas: ['Revisi 2 detik pertama video (langsung tampilkan produk)', 'Jeda iklan yang belanjanya tanpa chat'], peringatan: ['Sebagian iklan baru tayang < 12 jam — jangan buru-buru dievaluasi.'],
        iklan: d.iklan.map((x, i) => ({ id: x.id, nama: x.nama, keputusan: kp[i % 5], yakin: ['tinggi', 'sedang', 'rendah'][i % 3], skor_retensi: [18, 42, 71, 55, -1][i % 5], diagnosa_retensi: 'Hook 18% (patokan 30%), kurva turun tajam di detik 1–2.', temuan: ['CTR 1,4% di atas median toko', 'WhatsApp Status paling murah per tayangan'], saran: ['Potong video jadi 15 detik', 'Taruh promo gratis ongkir di detik pertama'] })),
        meta: { pada: new Date().toISOString(), oleh: ME.master ? 'Master' : 'Uji', rp: 3200, sisa: 8, realtime: ids.length, iklanN: ids.length, peran: 'berjalan' },
        data: d.iklan.map(x => ({ id: x.id, nama: x.nama, umur: 30, dini: false, belanja: d.cadangan[x.id]?.total?.belanja || 0 })), id: 'akai' + Date.now() };
      window.__akai = d; (mem.akai ||= []).unshift({ id: res.id, pada: res.meta.pada, oleh: res.meta.oleh, n: ids.length, rp: 3200, ringkasan: res.ringkasan }); (mem.akaiH ||= {})[res.id] = res; return res; }
    if (fn === 'mkAnalisaIklan') { await new Promise(r => setTimeout(r, /[?&]lambat\b/.test(location.search) ? 14000 : 1500)); const mgr = !!d.untuk; const res = { skor: mgr ? 71 : 64, keputusan: mgr ? 'layak dengan catatan' : 'perlu diperbaiki', ringkasan: mgr ? 'Uji lokal (approval): saran staf sudah sebagian dijalankan; layak tayang dengan teks lebih tegas.' : 'Uji lokal: draf cukup kuat, tapi tujuan & budget bisa dirapikan.', kekuatan: ['Materi dari postingan dengan ER tinggi'], risiko: ['Teks belum menyebut penawaran yang jelas'], saran: [{ judul: 'Tambahkan penawaran', alasan: 'Iklan dengan penawaran jelas skornya lebih tinggi.', bagian: 'teks' }, { judul: 'Pakai tujuan Datang ke outlet', alasan: 'Rp/klik paling murah.', bagian: 'tujuan' }], teks_alternatif: 'Uji: Bolu ogura lembut, cek outlet terdekat!', budget: { harian: 60000, hari: 7, alasan: 'Median iklan winning.' }, meta: { gambar: (window.__gb = (d.gambar || []).map(x => ({ t: x.t, kb: Math.round((x.data || x.url || '').length / 1024) }))).length, oleh: ME.master ? 'Master' : 'Uji', rp: 1800, sisa: mgr ? 9 : 4, pada: new Date().toISOString(), peran: mgr ? 'penyetuju' : 'pengaju' } };
      if (mgr) { const x = (mem.ik || []).find(y => y.id === d.untuk); if (x) x.aiPenyetuju = res; } return res; }
    if (fn === 'mkIklan') { const me = ME.uid, P = ME.master || ME.jenis?.id === 'manajer', now = Date.now();
      mem.ik = mem.ik || [{ id: 'i1', status: 'menunggu', diajukanOleh: 'u1', diajukanNama: 'Rina', diajukanPada: new Date(now - 36e5).toISOString(), aiPengaju: { skor: 58, keputusan: 'perlu diperbaiki', ringkasan: 'Uji: teks kurang ajakan, budget terlalu kecil untuk 9 outlet.', kekuatan: ['Foto produk jelas'], risiko: ['Budget tipis'], saran: [{ judul: 'Naikkan budget', alasan: 'Iklan winning median Rp60rb/hari.', bagian: 'budget' }], meta: { oleh: 'Rina', rp: 1900, pada: new Date(now - 4e6).toISOString() } }, drafAI: { teks: 'Bolu ogura lembut', tujuan: 'Datang ke outlet' }, ringkas: { judul: 'Bolu ogura lembut, cek outlet terdekat!', teks: 'Bolu ogura lembut, cek outlet terdekat! Tersedia di 9 outlet Solo Raya.', tujuan: 'Datang ke outlet', materi: 'Postingan IG 12 Des 2026', target: '9 outlet (Solo Raya) · radius 5 km', harian: 40000, hari: 7, mulai: '2026-12-17', cta: 'Lihat lokasi', usia: '18–45 th' } },
        { id: 'i0', status: 'disetujui', diajukanOleh: me, diajukanNama: 'Saya', diajukanPada: '2026-12-15T03:00:00Z', diputuskanNama: 'Anisa', diputuskanPada: '2026-12-15T05:00:00Z', kabarBaru: !P, ringkas: { judul: 'Promo Lucky Wheel', tujuan: 'Dapat chat / WA', target: '28 outlet · radius 5 km', harian: 100000, hari: 7, mulai: '2026-12-16', materi: 'Video baru' } },
        { id: 'i9', status: 'ditolak', diajukanOleh: me, diajukanNama: 'Saya', diajukanPada: '2026-12-14T03:00:00Z', diputuskanNama: 'Anisa', diputuskanPada: '2026-12-14T06:00:00Z', catatan: 'Teks terlalu panjang, pakai foto Chiffon.', draf: { src: 'ig', teks: 'Draf lama dari uji', tujuan: 'chat', areas: ['1'], harian: 50000, hari: 3 }, ringkas: { judul: 'Chiffon pandan akhir pekan', tujuan: 'Dapat chat / WA', target: '12 outlet (Jogja) · radius 5 km', harian: 50000, hari: 3, mulai: '2026-12-15' } }];
      const keluar = x => { const { draf, ...r } = x; return r; };
      if (!mem.ik.some(y => y.id === 'g1')) mem.ik.push({ id: 'g1', status: 'disetujui', diajukanOleh: me, diajukanNama: 'Dinda', diajukanPada: new Date(now - 864e5).toISOString(), diputuskanNama: 'Master', diputuskanPada: new Date(now - 8e7).toISOString(), ringkas: { judul: 'Lupa beli oleh-oleh pas liburan?', teks: 'Subsidi ongkir mulai Rp15.000', tujuan: 'Chat WhatsApp', materi: 'Boost postingan IG', harian: 40000, hari: 5, target: '28 outlet · radius 5 km', cta: 'Pesan sekarang', usia: '18–65 th', tempat: 'Instagram + Facebook' }, meta: { status: 'gagal', pesan: 'Kolom link wajib. Harap isi bidang tersebut untuk melanjutkan.', pada: new Date(now - 7e7).toISOString() }, draf: { src: 'ig', teks: 'Subsidi ongkir mulai Rp15.000', judul: '', cta: 'Pesan sekarang', tujuan: 'pesan', areas: ['jogja'], outlets: [], pilihOutlet: false, radius: 5, u1: 18, u2: 65, gender: 'semua', platform: 'igfb', harian: 40000, hari: 5, mulai: '2026-12-19' } });   // DEV: iklan disetujui tapi gagal dipasang
      if (d.aksi === 'notif') { const ev = []; for (const x of mem.ik) { const mine = x.diajukanOleh === me, b = { id: x.id, judul: x.ringkas?.judul, harian: x.ringkas?.harian, hari: x.ringkas?.hari, status: x.status, pengaju: x.diajukanNama, milikSaya: mine };
        if (P && !mine) ev.push({ ...b, jenis: 'ajukan', oleh: x.diajukanNama, pada: x.diajukanPada, baru: !mem.belBaca });
        if (x.diputuskanPada && x.diputuskanNama !== (ME.master ? 'Master' : 'Uji') && (mine || P)) ev.push({ ...b, jenis: x.status, oleh: x.diputuskanNama, catatan: x.catatan, pada: x.diputuskanPada, baru: !mem.belBaca || !!x.kabarBaru }); }
        mem.belBaca = 1; mem.ik.forEach(x => { if (x.diajukanOleh === me) x.kabarBaru = false; }); return { list: ev.sort((a, b) => b.pada.localeCompare(a.pada)) }; }
      if (d.aksi === 'hitung') return { bel: mem.belBaca ? mem.ik.filter(x => x.diajukanOleh === me && x.kabarBaru).length : 3, n: P ? mem.ik.filter(x => x.status === 'menunggu').length : 0, kabar: mem.ik.filter(x => x.diajukanOleh === me && x.kabarBaru).map(x => ({ id: x.id, status: x.status, oleh: x.diputuskanNama, judul: x.ringkas?.judul })) };
      if (d.aksi === 'daftar') return { approval: P ? mem.ik.map(keluar) : null, milik: mem.ik.filter(x => x.diajukanOleh === me).map(keluar) };
      if (d.aksi === 'lihat') { mem.ik.forEach(x => { if (x.diajukanOleh === me) x.kabarBaru = false; }); return { ok: true }; }
      if (d.aksi === 'draf') return { draf: mem.ik.find(y => y.id === d.id)?.draf || null };
      mem.draf = mem.draf || [{ id: 'd1', ringkas: { judul: 'Promo hampers Natal untuk keluarga', materi: 'Boost postingan IG', tujuan: 'Chat / WA', harian: 50000, hari: 5 }, diubah: new Date(now - 864e5).toISOString(), draf: { teks: 'Promo hampers Natal untuk keluarga', tujuan: 'pesan', areas: ['jogja'], src: 'ig', harian: 50000, hari: 5 } }];
      mem.drafTim = mem.drafTim || [{ id: 't1', nama: 'Anisa', ringkas: { judul: 'Ogura Pandan hadir lagi — cobain di outlet terdekat', materi: 'Boost postingan IG', tujuan: 'Kunjungan ke outlet', target: '9 outlet (Solo Raya) · radius 5 km', harian: 40000, hari: 4 }, diubah: new Date(now - 3 * 36e5).toISOString(), draf: { src: 'ig', teks: 'Ogura Pandan hadir lagi! Lembut, wangi pandan asli. Cobain di outlet Oma Opa terdekat.', tujuan: 'kunjungan', areas: ['2'], harian: 40000, hari: 4, cta: 'Petunjuk arah', mulai: addDays(todayWIB(), 2) } }];
      if (d.aksi === 'drafDaftar') return { list: mem.draf.map(({ draf, ...x }) => x), tim: mem.drafTim.map(({ draf, ...x }) => x) };
      if (d.aksi === 'drafLihat') { const x = mem.drafTim.find(y => y.id === d.id) || mem.draf.find(y => y.id === d.id); if (!x) throw { message: 'Draf tidak ditemukan.' }; return { draf: JSON.parse(JSON.stringify(x.draf)), nama: x.nama || 'Saya', milik: !x.nama }; }
      if (d.aksi === 'drafSimpan') { let x = mem.draf.find(y => y.id === d.id); if (!x) { x = { id: 'd' + now }; mem.draf.unshift(x); } Object.assign(x, { draf: d.draf, ringkas: d.ringkas, diubah: new Date().toISOString() }); if (d.draf.file && BKF?.file) (mem.fileUrl = mem.fileUrl || {})[d.draf.file.path] = URL.createObjectURL(BKF.file); return { ok: true, id: x.id }; }
      if (d.aksi === 'drafBuka') { const x = mem.draf.find(y => y.id === d.id)?.draf; return { draf: x ? JSON.parse(JSON.stringify({ ...x, file: x.file && mem.fileUrl?.[x.file.path] ? { ...x.file, url: mem.fileUrl[x.file.path] } : x.file })) : null }; }
      if (d.aksi === 'drafHapus') { mem.draf = mem.draf.filter(y => y.id !== d.id); return { ok: true }; }
      if (d.aksi === 'unggahVideo') return { dev: true, path: 'marketingIklanVideo/dev/' + Date.now() + (/image/.test(d.tipe) ? '.jpg' : '.mp4') };
      if (d.aksi === 'ajukan') { const og = d.ganti && mem.ik.find(y => y.id === d.ganti); if (og && og.status === 'disetujui') og.status = 'diganti'; mem.ik.unshift({ id: 'n' + now, status: 'menunggu', diajukanOleh: me, diajukanNama: ME.master ? 'Master' : 'Uji', diajukanPada: new Date().toISOString(), ringkas: d.ringkas, aiPengaju: d.ai, drafAI: d.drafAI, draf: d.draf }); return { ok: true }; }
      if (d.aksi === 'biayaRinci') return { ringkas: { judul: 'Bolu ogura lembut, cek outlet terdekat!' }, hasil: { skor: 62, keputusan: 'perlu diperbaiki', ringkasan: 'Uji: teks cukup jelas, tapi budget terlalu tipis untuk 10 outlet.', kekuatan: ['Produk terlihat jelas di 2 detik pertama'], risiko: ['Rp5.000/outlet/hari terlalu kecil'], saran: [{ judul: 'Fokus ke 4 outlet terlaris', alasan: 'CTR outlet ini 1,8× rata-rata', bagian: 'sasaran' }], budget: { harian: 80000, hari: 5, alasan: 'Sesuai iklan winning bulan lalu' }, teks_alternatif: 'Bolu ogura lembut, baru keluar oven — mampir ke outlet terdekat!', meta: { oleh: 'Rina', pada: new Date(now).toISOString(), rp: 2100, gambar: 1 } } };
      if (d.aksi === 'biaya') { const L = []; for (let i = 0; i < 26; i++) L.push({ id: 'ai' + i, pada: new Date(now - i * 5.5 * 864e5).toISOString(), oleh: i % 3 ? 'Anisa' : 'Rina', peran: i % 3 ? 'penyetuju' : 'pengaju', rp: 1400 + (i * 137) % 900, masuk: 9000, keluar: 2500, skor: 40 + (i * 7) % 50, ringkasan: 'Uji', ringkas: { tujuan: 'Datang ke outlet', harian: 60000, hari: 7 } }); return { list: L, hariIni: 3 }; }
      const x = mem.ik.find(y => y.id === d.id); if (x) Object.assign(x, { status: { setujui: 'disetujui', tolak: 'ditolak', batal: 'dibatalkan' }[d.aksi], diputuskanNama: ME.master ? 'Master' : 'Uji', diputuskanPada: new Date().toISOString(), catatan: d.catatan || '', kabarBaru: x.diajukanOleh !== me }); return { ok: true }; }
    if (fn === 'mkPasang' && d.aksi === 'materiIklan') { await new Promise(r => setTimeout(r, 700)); return { jenis: 'video', url: './.dev-video.mp4', poster: '' }; }
    if (fn === 'mkPasang' && d.aksi === 'materi') { await new Promise(r => setTimeout(r, 700)); if (d.id === 'i9') throw { message: 'Uji: materi gagal dimuat.' }; if (d.id === 'i1') { const n = mem.mat = (mem.mat || 0) + 1; return n < 3 ? { jenis: 'video', url: './.dev-hevc.mov', asli: './.dev-hevc.mov', siap: false, poster: '' } : { jenis: 'video', url: './.dev-putar.mp4', asli: './.dev-hevc.mov', siap: true, poster: '' }; } return d.id === 'g1' ? { jenis: 'gambar', url: D.ig?.posts?.find(p => p.img)?.img || '' } : { jenis: 'video', url: './.dev-video.mp4', poster: '', ig: d.id === 'i1' ? 'https://www.instagram.com/omaopa/' : '' }; }
    if (fn === 'mkPasang' && d.aksi === 'arsip') { await new Promise(r => setTimeout(r, 600)); const L = [];
      const mk = (i, k, kn, n, h, b, st = {}) => ({ id: 'ar' + i, nama: n, arsip: `2026-12-${h}T16:18:57+0700`, kamp: k, kampNama: kn, obj: 'OUTCOME_ENGAGEMENT', kampArsip: true, kampWaktu: `2026-12-${h}T16:18:57+0700`, kampHarian: 0, set: 's' + k, setHarian: 50000, setTotal: 0, thumb: '', boost: false, belanja: b, tayang: b / 20, jangkau: b / 30, klik: 0, chat: Math.round(b / 9000), tayangAwal: `2026-12-${String(+h - 3).padStart(2, '0')}`, tayangAkhir: `2026-12-${h}`, ...st });   // uji lokal: angka ditimpa arIsi bila id ada di data harian
      L.push(mk(1, 'k1', 'Lupa beli oleh-oleh pas liburan di Solo, Semarang, · 2026-12-18 · web', 'Lupa beli oleh-oleh pas liburan di Solo, Semarang, · 2026-12-18 · web', '18', 6440, { web: 'w1' }));
      for (let i = 0; i < 4; i++) L.push(mk(10 + i, 'k2', '231126 - Awareness Paket oleh-oleh (Melda VO)', `Video Melda VO ${i + 1}`, '14', 85000 + i * 21000, { obj: 'OUTCOME_AWARENESS' }));
      L.push(mk(20, 'k3', 'Boost reel Bolu Ogura', 'Instagram post: Bolu ogura lembut', '09', 42000, { boost: true }));
      return { list: L, pulih: { ar11: { pada: '2026-12-15T09:00:00.000Z', oleh: 'Manajer Uji' } }, hari: 180, pada: new Date().toISOString() }; }
    if (fn === 'mkPasang' && d.aksi === 'pulihkan') { await new Promise(r => setTimeout(r, 1200)); if (d.harian === 12345) throw Object.assign(new Error('x'), { message: 'Meta menolak pemulihan: uji gagal' }); return { ok: true, kampanye: 'kb', iklan: d.iklan.length, mode: d.aktif ? 'ACTIVE' : 'PAUSED', total: d.harian * d.hari }; }
    if (fn === 'mkPasang') { await new Promise(r => setTimeout(r, 900)); if (d.aksi === 'cek') return { siap: false, list: [{ k: 'Token terisi', ok: true, ket: '' }, { k: 'Izin membuat iklan (ads_management)', ok: false, ket: 'Uji lokal: tambahkan izin ads_management.' }, { k: 'Akun iklan OmaOpaCakery JATENG', ok: true, ket: 'IDR' }, { k: 'Page Oma Opa Cakery Jateng', ok: false, ket: 'Uji lokal: perlu akses Iklan.' }] };
      const x = (mem.ik || []).find(y => y.id === d.id); if (!x) return { ok: false, pesan: 'tidak ada' };
      if (d.aksi === 'pasang') { if (!x.draf?.pasang) { x.meta = { status: 'gagal', pesan: 'Pengajuan ini dibuat sebelum pemasangan otomatis ada. Buka Pengajuan → Perbaiki, lalu ajukan ulang.', pada: new Date().toISOString() }; return { ok: false, pesan: x.meta.pesan }; }
        if (x.draf.pasang.video && x.meta?.status !== 'memproses') { await new Promise(r => setTimeout(r, 2500)); x.meta = { status: 'memproses', video: '99', pesan: 'Meta masih memproses video. Klik "Lanjutkan pemasangan" beberapa menit lagi.', pada: new Date().toISOString() }; return { ok: false, proses: true, pesan: x.meta.pesan }; }
        x.meta = { status: 'terpasang', mode: ATUR.iklanLangsung ? 'ACTIVE' : 'PAUSED', kampanye: '1201', adset: '1202', iklan: '1203', akun: 'act_865821572510746', pada: new Date().toISOString(), nama: 'Master', uji: x.draf.pasang }; return { ok: true, meta: x.meta }; }
      x.meta = { ...x.meta, mode: d.aksi === 'jeda' ? 'PAUSED' : 'ACTIVE', ubah: { pada: new Date().toISOString(), oleh: 'Master', mode: d.aksi === 'jeda' ? 'PAUSED' : 'ACTIVE' } }; return { ok: true }; }
    if (fn === 'mkKirimBalasan') { const rid = d.name.split('/').pop(); mem.rb[rid] = { rid, teks: d.teks, status: 'terkirim', dikirimOlehNama: 'Master' }; return { ok: true }; } };
  if (canManage()) { addAkunTab(); loadAkun().catch(() => {}); }
  LIVE_GET = () => fetch('./.dev-live.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null);
  const lambat = /[?&]lambat\b/.test(location.search), jeda = ms => lambat ? new Promise(r => setTimeout(r, ms)) : null;   // ?dev&lambat = lihat animasi memuat
  gateLoad(0); Promise.resolve(jeda(1200)).then(() => { gateLoad(1); return jeda(2500); }).then(() => fetch('./.dev-data.json')).then(r => r.json()).then(async x => { gateLoad(2); await paint(); await jeda(900); try { ARC = await fetch('./.dev-arsip.json').then(r => r.ok ? r.json() : null); } catch {} await loadReplies(); gateLoad(3); await paint(); await jeda(700); ready(withArchive(x)); mgrInit(); $('#mk-user').hidden = false; chatInit({ uid: ME.uid, email: 'uji' }, ME.master ? 'Master' : 'Uji'); }).catch(e => gateMsg(`<p class="mk-sub">Data uji lokal tidak ada: ${esc(e.message)}</p>`));
} else {
  const fbApp = getApps().some(a => a.name === '[DEFAULT]') ? getApp() : initializeApp({ apiKey: 'AIzaSyAJ8gae4YgP8FOk1VAA6EC2dFlwhzhV9wg', authDomain: 'oma-opa-game.firebaseapp.com', projectId: 'oma-opa-game', appId: '1:737187594894:web:07e8fdd4dbb2e5fa903fdf' });
  const auth = getAuth(fbApp), db = getFirestore(fbApp), DOMAIN = 'forecast.omaopa.fun', fns = getFunctions(fbApp, 'asia-southeast2');
  CALL = (n, d) => httpsCallable(fns, n, n === 'mkPasang' || n === 'mkAnalisaBerjalan' ? { timeout: 545000 } : undefined)(d).then(r => r.data);
  // Video reel IG lewat Cloud Function (CDN video Instagram menolak peramban) → object URL untuk diambil bingkainya
  VID = async u => { const t = await auth.currentUser.getIdToken(), r = await fetch('https://asia-southeast2-oma-opa-game.cloudfunctions.net/mkVideo?u=' + encodeURIComponent(u), { headers: { Authorization: 'Bearer ' + t } });
    if (!r.ok) throw new Error(await r.text().catch(() => 'video gagal')); return URL.createObjectURL(await r.blob()); };
  // Owner 2026-12-15: semua akun Forecast yang aktif boleh membuka /marketing; orang baru bisa daftar di sini
  // (menunggu persetujuan Master, lalu diberi peran Marketing atau peran lain).
  const idOk = id => /^[a-z0-9][a-z0-9._-]{2,29}$/.test(id), passOk = p => p.length >= 8 && /[a-z]/i.test(p) && /\d/.test(p);
  let mode = 'id', registering = null;
  $('#mk-signout').onclick = async () => { try { if (auth.currentUser && window.ForecastChatAPI) await Promise.race([setDoc(doc(db, 'marketingPresence', auth.currentUser.uid), { online: false, at: serverTimestamp() }, { merge: true }), new Promise(r => setTimeout(r, 1500))]); } catch {} signOut(auth); };
  const pw = (n, ac) => `<label>${n === 'pw2' ? 'Ulangi password' : 'Password'}<input name="${n}" type="password" autocomplete="${ac}" maxlength="64" required></label>`;
  const loginForm = (err = '') => {
    const e = err ? `<p class="mk-err" role="status">${esc(err)}</p>` : '<p class="mk-err" role="status"></p>';
    if (mode === 'register') return gateMsg(`<p class="mk-sub">Daftar akun. Akun aktif setelah disetujui Master.</p><form id="mk-register" action="javascript:void 0"><label>ID<input name="id" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30" required></label><small class="mk-hint">3–30 huruf kecil, angka, titik, garis bawah, atau strip.</small><label>Nama<input name="name" autocomplete="name" maxlength="40" required></label>${pw('pw', 'new-password')}<small class="mk-hint">Minimal 8 karakter, campuran huruf dan angka.</small>${pw('pw2', 'new-password')}<button class="mk-btn" type="submit">Daftar</button>${e}</form><p class="mk-alt"><button type="button" class="mk-link" data-mode="id">Sudah punya akun? Masuk</button></p>`);
    if (mode === 'phone') return gateMsg(`<p class="mk-sub">Masuk dengan nomor HP dan PIN (akun Master).</p><form id="mk-phone" action="javascript:void 0"><label>Nomor HP<input name="phone" inputmode="tel" autocomplete="tel" required></label><label>PIN<input name="pin" type="password" inputmode="numeric" autocomplete="current-password" required></label><button class="mk-btn" type="submit">Masuk</button>${e}</form><p class="mk-alt"><button type="button" class="mk-link" data-mode="id">Masuk dengan ID akun</button></p>`);
    gateMsg(`<p class="mk-sub">Masuk dengan akun Forecast atau akun Marketing.</p><form id="mk-login" action="javascript:void 0"><label>ID akun<input name="id" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>${pw('pw', 'current-password')}<button class="mk-btn" type="submit">Masuk</button>${e}</form><p class="mk-alt"><button type="button" class="mk-btn mk-btn-ghost" data-mode="register">Daftar akun baru</button></p><p class="mk-alt"><button type="button" class="mk-link" data-mode="phone">Masuk dengan nomor HP (khusus akun Master)</button></p>`);
  };
  gate.addEventListener('click', e => { const m = e.target.closest('[data-mode]'); if (m) { mode = m.dataset.mode; loginForm(); } });
  gate.addEventListener('submit', async e => {
    e.preventDefault();   // jangan pernah kirim form bawaan (ID/password tidak boleh masuk URL)
    const f = e.target, fid = f.getAttribute('id'); if (!['mk-login', 'mk-register', 'mk-phone'].includes(fid)) return;
    const b = f.querySelector('button[type=submit]'), say = m => { f.querySelector('.mk-err').textContent = m; };
    if (fid === 'mk-phone') {
      let ph = f.elements.phone.value.replace(/\D/g, ''); if (ph.startsWith('0')) ph = '62' + ph.slice(1); else if (ph.startsWith('8')) ph = '62' + ph;
      b.disabled = true; say('Memeriksa akun…');
      try { await signInWithEmailAndPassword(auth, ph + '@phone.omaopa.fun', f.elements.pin.value); } catch { say('Nomor HP atau PIN tidak cocok.'); b.disabled = false; }
      return;
    }
    const id = f.elements.id.value.trim().toLowerCase(), p1 = f.elements.pw.value;
    if (fid === 'mk-login') {
      if (!idOk(id)) return say('ID tidak dikenal.');
      b.disabled = true; say('Memeriksa akun…');
      try { await signInWithEmailAndPassword(auth, id + '@' + DOMAIN, p1); } catch { say('ID atau password tidak cocok.'); b.disabled = false; }
      return;
    }
    const name = f.elements.name.value.trim();
    if (!idOk(id)) return say('ID harus 3–30 karakter: huruf kecil, angka, titik, garis bawah, atau strip.');
    if (name.length < 2) return say('Isi nama minimal 2 huruf.');
    if (!passOk(p1)) return say('Password minimal 8 karakter dan harus berisi huruf dan angka.');
    if (p1 !== f.elements.pw2.value) return say('Ulangi password belum sama.');
    b.disabled = true; say('Mendaftarkan akun…');
    registering = (async () => { const c = await createUserWithEmailAndPassword(auth, id + '@' + DOMAIN, p1); await setDoc(doc(db, 'forecastUsers', c.user.uid), { id, name: name.slice(0, 40), status: 'pending', role: '', createdAt: serverTimestamp() }); })();
    try { await registering; mode = 'id'; }
    catch (err) { say(err?.code === 'auth/email-already-in-use' ? 'ID ini sudah dipakai. Pilih ID lain.' : 'Pendaftaran belum berhasil. Periksa koneksi lalu coba lagi.'); b.disabled = false; }
    finally { registering = null; }
  });
  const waitMsg = (t) => gateMsg(`<p class="mk-sub">${t}</p><p class="mk-alt"><button type="button" class="mk-btn mk-btn-ghost" data-out>Ganti akun</button></p>`);
  gate.addEventListener('click', e => { if (e.target.closest('[data-out]')) signOut(auth); });
  onAuthStateChanged(auth, async user => {
    $('#mk-user').hidden = !user; ME = null; document.querySelector('[data-tab=akun]')?.remove();
    if (!user) return loginForm();
    gateLoad(0);
    try {
      if (registering) await registering.catch(() => {});
      const P = window.ForecastRolePolicy;
      let role = null, raw = null;
      if (!String(user.email || '').endsWith('@' + DOMAIN)) { const s = await getDoc(doc(db, 'staff', user.uid)); raw = s.exists() ? s.data() : null; role = P.allowed(raw) ? raw : null; }
      else { const s = await getDoc(doc(db, 'forecastUsers', user.uid)); raw = s.exists() ? s.data() : null; role = P.fromUser(raw); }
      $('#mk-name').textContent = role?.name || raw?.name || '';
      if (!role) return waitMsg(raw?.status === 'pending' ? 'Akun Anda sudah terdaftar dan menunggu persetujuan Master.' : raw?.status === 'disabled' ? 'Akun ini dinonaktifkan Master.' : 'Akun ini belum punya akses. Hubungi Master.');
      ME = { uid: user.uid, master: role.master === true, db, jenis: null, area: '' };
      LIVE_GET = async () => { const s = await getDoc(doc(db, 'forecastPlans', LIVE_KEY)); return s.exists() ? await decode(s.data(), 'marketing-live') : null; };
      try { const a = await CALL('mkAkses', { aksi: 'saya' }); Object.assign(ME, { master: a.master, jenis: a.jenis, area: a.area || '' }); if (a.atur) ATUR = { ...ATUR_DEF, ...a.atur }; } catch {}
      if (canManage()) { addAkunTab(); loadAkun().catch(() => {}); }
      gateLoad(1);
      const [s, sa] = await Promise.all([getDoc(doc(db, 'forecastPlans', KEY)), getDoc(doc(db, 'forecastPlans', ARC_KEY)).catch(() => null)]);
      gateLoad(2); await paint();
      try { if (sa?.exists()) ARC = await decode(sa.data(), 'marketing-archive'); } catch {}
      if (!s.exists()) return gateMsg('<p class="mk-sub">Data marketing belum tersedia. Pembaruan otomatis pertama belum berjalan.</p>');
      const x = withArchive(await decode(s.data())); x._sha = s.data().sha256; await loadReplies(); gateLoad(3); await paint(); ready(x); mgrInit();
      try { chatInit(user, chatName(user, role, raw)); } catch (e) { console.warn('chat', e); }
    } catch (e) { gateMsg(e?.code === 'permission-denied' ? '<p class="mk-sub">Akun ini belum bisa membaca data marketing. Hubungi Master.</p>' : `<p class="mk-sub">Data belum bisa dibuka (${esc(e.code || e.message)}). Coba muat ulang.</p>`); }
  });
  // cek versi & data
  let codeAt = Date.now(), dataAt = Date.now();
  setInterval(async () => {
    if (!D || app.hidden) return; const idle = Date.now() - lastAct;
    if (!newCode && Date.now() - codeAt > 5 * 60e3) { codeAt = Date.now(); await checkCode(); }
    if (newCode && idle > (document.hidden ? 30e3 : 2 * 60e3) && !busyNow()) return reloadNow();
    // data harian (±06.00 WIB): baca ulang hanya bila data di layar sudah >20 jam, paling sering 30 menit sekali
    if (Date.now() - new Date(D.updatedAt) > 20 * 36e5 && Date.now() - dataAt > 30 * 60e3 && idle > 60e3 && !busyNow()) {
      dataAt = Date.now();
      try { const s = await getDoc(doc(db, 'forecastPlans', KEY)); if (s.exists() && s.data().sha256 !== D.raw._sha) { try { const sa = await getDoc(doc(db, 'forecastPlans', ARC_KEY)); if (sa.exists()) ARC = await decode(sa.data(), 'marketing-archive'); } catch {} const x = withArchive(await decode(s.data())); x._sha = s.data().sha256; const y = scrollY; S.tf[S.tab] = pickF(); D = prep(x); HI_AT = ''; hiSync(); render(); scrollTo(0, y); } } catch {}
    }
  }, 20e3);
}

// ---------- akun & hak akses (khusus Master) — lewat Cloud Function mkAkses ----------
// Owner 2026-12-15: Master membuat akun sesuai jenisnya (Admin Marketing, Staf, Tim Outlet, Pemantau, atau jenis
// buatan sendiri); tiap jenis punya hak tab & menulis draf balasan; tiap akun bisa dibatasi satu area.
// Menyetujui & mengirim balasan ulasan ke Google: khusus Master.
let AK = null, akMsg = '', akBusy = false;
const ALL_TABS = [['ringkasan', 'Ringkasan'], ['perhatian', 'Perlu perhatian'], ['maps', 'Google Maps'], ['ulasan', 'Ulasan'], ['ig', 'Instagram'], ['iklan', 'Iklan Meta']];
// Hak yang bisa dicentang per jenis akun: semua tab + Ruang Kerja (halaman sendiri: /ruangkerjamarketing, owner 29 Des 2026).
const HAK_TABS = [...ALL_TABS, ['ruang', 'Ruang Kerja']];
const ROLE_NAME = { master: 'Master', factory: 'Factory Manager', spv: 'SPV Logistik', forecaster: 'Forecaster', analyst: 'Data Analis', esbadmin: 'Admin ESB', guest: 'Tamu', accounting: 'Accounting', cs: 'Admin CS', marketing: 'Marketing' };
const canTab = t => t === 'akai' ? canBuat() && canTab('aktif') : t === 'biaya' ? isPenyetuju() : t === 'buat' || t === 'atur' || !ME?.jenis || ME.master || ME.jenis.tabs.includes(t === 'perhatian' && !(ME.jenis.tabsV >= 2) ? 'ringkasan' : t === 'cari' ? 'maps' : t === 'aktif' ? 'iklan' : t);
const canDraft = () => !!ME && (ME.master || ME.jenis?.draf);
// Kelola akun (owner 15 Des): Master, atau jenis akun berizin (mis. Manajer Marketing) untuk akun Marketing timnya.
function canManage() { return !!ME && (ME.master || !!ME.jenis?.kelolaAkun); }
// Kirim ke Google (owner 15 Des): Master, atau jenis akun berizin kirim (semua / hanya bintang 4-5), bisa dibatasi area akun.
// Server mengecek ulang bintang, area, dan batas harian langsung ke Google.
const sendLevel = () => ME?.master ? 'semua' : (ME?.jenis?.kirim || 'tidak');
const outOfArea = r => !ME?.master && ME?.jenis?.areaSaja && ME?.area && D.locById[r.loc]?.area !== ME.area;
const canSend = r => !!ME && (ME.master || (canTab('ulasan') && !outOfArea(r) && (sendLevel() === 'semua' || (sendLevel() === 'positif' && r.s >= 4))));
const KIRIM_OPT = [['tidak', 'Tidak boleh'], ['positif', 'Hanya bintang 4–5'], ['semua', 'Semua ulasan']];
function applyAccess() {
  // Ulasan sekarang bagian dari tab Google Maps (owner 15 Des): tombol Maps tampil bila salah satu boleh.
  document.querySelectorAll('.mk-tabs [data-tab]').forEach(b => { const t = b.dataset.tab; b.hidden = t !== 'akun' && !(t === 'maps' ? canTab('maps') || canTab('ulasan') : canTab(t)); });
  $('#mk-ruang').hidden = !canTab('ruang');
  if (S.tab !== 'akun' && !canTab(S.tab)) S.tab = ALL_TABS.map(x => x[0]).find(canTab) || 'ringkasan';
  if (ME?.area) S.area = ME.area;
}
// Akun & Pengaturan pindah ke pojok kanan atas (owner 16 Des 2026).
function addAkunTab() { if (document.querySelector('[data-tab=akun]')) return; const t = document.createElement('button'); t.type = 'button'; t.className = 'mk-hbtn'; t.dataset.tab = 'akun'; t.title = 'Akun'; t.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg><span>Akun</span><b id="mk-pend-badge" hidden></b>'; $('#mk-user [data-tab=atur]').before(t); }
async function loadAkun() { AK = await CALL('mkAkses', { aksi: 'daftar' }); pendingBadge(); return AK; }
function pendingBadge() { const b = $('#mk-pend-badge'); if (!b || !AK) return; const n = AK.akun.filter(u => u.status === 'pending').length; b.hidden = !n; b.textContent = n; }
const genPass = () => { const c = 'abcdefghjkmnpqrstuvwxyz', d = '23456789', r = n => crypto.getRandomValues(new Uint32Array(n)); const a = [...r(6)].map(x => c[x % c.length]).join(''), b = [...r(3)].map(x => d[x % d.length]).join(''); return a[0].toUpperCase() + a.slice(1) + b; };
function vAkun(el) {
  if (!canManage()) { el.innerHTML = ''; return; }
  const M = !!ME.master;
  const draw = () => {
    if (!AK) { el.innerHTML = `<article class="mk-card"><p class="mk-empty">${akMsg ? esc(akMsg) : 'Memuat akun…'}</p></article>`; return; }
    const J = AK.jenis, JB = M ? J : J.filter(j => !j.kelolaAkun), jOpt = (sel, attrs = '') => `<select ${attrs}>${JB.map(j => `<option value="${esc(j.id)}"${j.id === sel ? ' selected' : ''}>${esc(j.nama)}</option>`).join('')}</select>`;
    const aOpt = (sel, attrs = '') => `<select ${attrs}><option value="">Semua area</option>${Object.entries(AREAS).map(([k, l]) => `<option value="${k}"${sel === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const pend = AK.akun.filter(u => u.status === 'pending');
    const q = (S.akQ || '').toLowerCase(), fl = S.akF || '';
    let rows = AK.akun.filter(u => u.status !== 'pending' && u.role !== 'master');
    if (fl === 'mk') rows = rows.filter(u => u.role === 'marketing'); else if (fl === 'fc') rows = rows.filter(u => u.role !== 'marketing'); else if (fl === 'off') rows = rows.filter(u => u.status !== 'active');
    if (q) rows = rows.filter(u => `${u.name} ${u.id}`.toLowerCase().includes(q));
    rows.sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || (a.role === 'marketing' ? 0 : 1) - (b.role === 'marketing' ? 0 : 1) || a.name.localeCompare(b.name));
    const pg = pager('akun', rows.length, 10);
    const jenisOf = u => u.jenis || (u.role === 'marketing' ? 'staf' : 'pemantau');
    const row = u => `<div class="ak-row${u.status !== 'active' ? ' off' : ''}" data-uid="${esc(u.uid)}"><div class="ak-who"><b>${esc(u.name || u.id)}</b><small>ID ${esc(u.id)} · ${u.role === 'marketing' ? 'akun Marketing' : 'akun Forecast (' + esc(ROLE_NAME[u.role] || u.role) + ')'}${u.status !== 'active' ? ' · <span class="mk-chip bad">nonaktif</span>' : ''}</small></div>
      <label class="ak-f"><span>Jenis</span>${jOpt(jenisOf(u), 'data-ak="jenis"')}</label><label class="ak-f"><span>Area</span>${aOpt(u.area || '', 'data-ak="area"')}</label>
      <div class="ak-acts">${u.role === 'marketing' ? '<button type="button" class="mk-quiet" data-akx="pw">Ganti password</button>' : ''}${u.status === 'active' ? '<button type="button" class="mk-quiet" data-akx="off">Nonaktifkan</button>' : '<button type="button" class="mk-quiet" data-akx="on">Aktifkan</button>'}</div></div>`;
    el.innerHTML = `<div class="mk-grid ak-top">
    <article class="mk-card"><div class="mk-card-head"><div><h2>Buat akun</h2><p>Akun langsung aktif. Bagikan ID & password ke orangnya; ia masuk di omaopa.fun/marketing.</p></div></div>
      <form id="ak-new" class="ak-form" autocomplete="off" action="javascript:void 0"><label>Nama<input name="name" maxlength="40" required></label><label>ID akun<input name="id" maxlength="30" autocapitalize="none" spellcheck="false" required placeholder="mis. rina.mkt"></label>
      <label>Password<span class="ak-pw"><input name="password" maxlength="64" required><button type="button" class="mk-quiet" data-gen>Buat acak</button></span></label>
      <label>Jenis akun${jOpt(S.akJenis || 'staf', 'name="jenis"')}</label><label>Area${aOpt('', 'name="area"')}</label>
      <button class="mk-btn" type="submit"${akBusy ? ' disabled' : ''}>Buat akun</button></form><p class="mk-note ak-msg" role="status">${esc(akMsg)}</p></article>
    <article class="mk-card"><div class="mk-card-head"><div><h2>Menunggu persetujuan</h2><p>Orang yang daftar sendiri dari halaman ini.</p></div>${pend.length ? `<span class="mk-chip warn">${pend.length}</span>` : ''}</div>
      ${pend.length ? pend.map(u => `<div class="ak-row pend" data-uid="${esc(u.uid)}"><div class="ak-who"><b>${esc(u.name || u.id)}</b><small>ID ${esc(u.id)}</small></div><label class="ak-f"><span>Jenis</span>${jOpt('staf', 'data-pj')}</label><label class="ak-f"><span>Area</span>${aOpt('', 'data-pa')}</label><div class="ak-acts"><button type="button" class="mk-btn" data-akx="ok">Setujui</button><button type="button" class="mk-quiet" data-akx="no">Tolak</button></div></div>`).join('') : '<p class="mk-empty">Tidak ada pendaftaran baru.</p>'}</article></div>
    <article class="mk-card" data-card="akun" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>${M ? 'Semua akun' : 'Akun tim marketing'}</h2><p>${M ? 'Ubah jenis atau area langsung tersimpan. Akun Forecast ikut bisa membuka halaman ini; perannya di Forecast tidak berubah.' : 'Ubah jenis atau area langsung tersimpan. Akun Forecast, Master, dan sesama pengelola akun hanya bisa diatur Master.'}</p></div><span class="mk-count">${fmt(rows.length)} akun</span></div>
      <div class="ak-tools"><input type="search" id="ak-q" placeholder="Cari nama atau ID" value="${esc(S.akQ || '')}"><div class="mk-seg" id="ak-f">${(M ? [['', 'Semua'], ['mk', 'Marketing'], ['fc', 'Forecast'], ['off', 'Nonaktif']] : [['', 'Semua'], ['off', 'Nonaktif']]).map(([k, l]) => `<button type="button" data-f2="${k}" class="${fl === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${rows.length ? rows.slice(pg.from, pg.to).map(row).join('') : '<p class="mk-empty">Tidak ada akun.</p>'}${pg.html}</article>
    <article class="mk-card"><div class="mk-card-head"><div><h2>Jenis akun & hak akses</h2><p>${M ? '' : '<b>Hanya Master yang bisa mengubah tabel ini.</b> '}Atur tab yang boleh dibuka tiap jenis, siapa yang boleh menulis draf, dan siapa yang boleh <b>mengirim balasan ke Google</b> tanpa lewat Master. Balasan tampil publik atas nama outlet — beri izin kirim hanya ke orang yang dipercaya. Master selalu boleh semuanya.</p></div></div>
      <div class="mk-table-wrap"><table class="mk-table ak-jt"><thead><tr><th>Jenis akun</th>${HAK_TABS.map(([, l]) => `<th>${l}</th>`).join('')}<th title="Menulis draf balasan ulasan, serta membuat & mengajukan iklan">Tulis draf<br><small>balasan & iklan</small></th><th class="tl">Kirim ke Google</th><th title="Maksimal balasan yang boleh dikirim satu akun per hari; 0 = tanpa batas">Batas kirim / hari</th><th title="Hanya boleh mengirim balasan untuk outlet di area akunnya (area diatur per akun di atas)">Hanya area sendiri</th><th title="Boleh membuat & mengatur akun Marketing tim (tidak bisa memberi jenis yang juga boleh kelola akun)">Kelola akun tim</th><th>Dipakai</th><th></th></tr></thead><tbody>
      ${(S.akJ || J).map((j, i) => `<tr data-ji="${i}"><td><input class="ak-jn" value="${esc(j.nama)}" maxlength="30" aria-label="Nama jenis"><input class="ak-jk" value="${esc(j.ket || '')}" maxlength="120" placeholder="Keterangan" aria-label="Keterangan"></td>${HAK_TABS.map(([t]) => `<td><input type="checkbox" data-jt="${t}"${j.tabs.includes(t) ? ' checked' : ''} aria-label="${t}"></td>`).join('')}<td><input type="checkbox" data-jd${j.draf ? ' checked' : ''} aria-label="Tulis draf"></td><td class="tl"><select data-jkirim aria-label="Kirim ke Google">${KIRIM_OPT.map(([v, l]) => `<option value="${v}"${(j.kirim || 'tidak') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></td><td><input type="number" class="ak-jb" data-jbatas min="0" max="500" step="1" value="${j.batas ?? 0}" aria-label="Batas kirim per hari"></td><td><input type="checkbox" data-jarea${j.areaSaja ? ' checked' : ''} aria-label="Hanya area sendiri"></td><td><input type="checkbox" data-jkelola${j.kelolaAkun ? ' checked' : ''} aria-label="Kelola akun tim"></td><td>${fmt(AK.akun.filter(u => u.status !== 'pending' && u.role !== 'master' && jenisOf(u) === j.id).length)}</td><td>${(S.akJ || J).length > 1 ? `<button type="button" class="mk-quiet" data-jdel="${i}" aria-label="Hapus jenis">Hapus</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>${M ? `<div class="ak-jbar"><button type="button" class="mk-quiet" data-jadd>+ Tambah jenis</button><button type="button" class="mk-btn" data-jsave${akBusy ? ' disabled' : ''}>Simpan jenis akun</button></div>` : ''}</article>`;
    if (!M) { el.querySelectorAll('.ak-jt input, .ak-jt select').forEach(x => { x.disabled = true; }); el.querySelectorAll('[data-jdel]').forEach(x => x.remove()); }
  };
  const say = m => { akMsg = m; draw(); };
  const call = async (data, okMsg) => { akBusy = true; draw(); try { await CALL('mkAkses', data); await loadAkun(); akMsg = okMsg; } catch (e) { akMsg = e?.message?.replace(/^.*?: /, '') || 'Belum berhasil, coba lagi.'; } akBusy = false; draw(); };
  const readJ = () => [...el.querySelectorAll('.ak-jt tbody tr')].map((tr, i) => { const base = (S.akJ || AK.jenis)[i]; return { id: base.id, tabsV: 3, nama: tr.querySelector('.ak-jn').value.trim(), ket: tr.querySelector('.ak-jk').value.trim(), tabs: [...tr.querySelectorAll('[data-jt]')].filter(c => c.checked).map(c => c.dataset.jt), draf: tr.querySelector('[data-jd]').checked, kirim: tr.querySelector('[data-jkirim]').value, batas: Math.max(0, Math.round(+tr.querySelector('[data-jbatas]').value || 0)), areaSaja: tr.querySelector('[data-jarea]').checked, kelolaAkun: tr.querySelector('[data-jkelola]').checked }; });
  draw(); if (!AK) loadAkun().then(draw, e => say('Daftar akun belum bisa dimuat (' + (e?.message || 'galat') + ').'));
  el.onsubmit = async e => {
    e.preventDefault(); if (e.target.getAttribute('id') !== 'ak-new') return; const f = e.target, v = Object.fromEntries(new FormData(f));
    v.id = v.id.trim().toLowerCase(); S.akJenis = v.jenis;
    await call({ aksi: 'buat', ...v }, `Akun ${v.name} dibuat. ID: ${v.id} · Password: ${v.password} — catat dan bagikan sekarang, password tidak ditampilkan lagi.`);
  };
  el.onclick = async e => {
    if (e.target.closest('[data-gen]')) { el.querySelector('#ak-new [name=password]').value = genPass(); return; }
    const f2 = e.target.closest('[data-f2]'); if (f2) { S.akF = f2.dataset.f2; S.pg.akun = 0; return draw(); }
    if (e.target.closest('[data-jadd]')) { S.akJ = readJ(); S.akJ.push({ id: 'jenis' + Date.now().toString(36).slice(-4), nama: 'Jenis baru', ket: '', tabsV: 3, tabs: ALL_TABS.map(x => x[0]), draf: false, kirim: 'tidak', batas: 10, areaSaja: false }); return draw(); }
    const jd = e.target.closest('[data-jdel]'); if (jd) { S.akJ = readJ(); S.akJ.splice(+jd.dataset.jdel, 1); return draw(); }
    if (e.target.closest('[data-jsave]')) { const list = readJ(); if (list.some(j => !j.nama)) return say('Nama jenis akun tidak boleh kosong.'); await call({ aksi: 'simpanJenis', list }, 'Jenis akun tersimpan.'); S.akJ = null; return draw(); }
    const x = e.target.closest('[data-akx]'); if (!x) return; const box = x.closest('[data-uid]'), uid = box.dataset.uid, u = AK.akun.find(a => a.uid === uid), act = x.dataset.akx;
    if (act === 'ok') return call({ aksi: 'atur', uid, setujui: true, jenis: box.querySelector('[data-pj]').value, area: box.querySelector('[data-pa]').value }, `${u.name || u.id} disetujui.`);
    if (act === 'no' || act === 'off') return call({ aksi: 'atur', uid, status: 'disabled' }, `${u.name || u.id} ${act === 'no' ? 'ditolak' : 'dinonaktifkan'}.`);
    if (act === 'on') return call({ aksi: 'atur', uid, status: 'active' }, `${u.name || u.id} aktif lagi.`);
    if (act === 'pw') { const pw = genPass(); return call({ aksi: 'atur', uid, password: pw }, `Password baru ${u.name || u.id}: ${pw} — catat dan bagikan sekarang.`); }
  };
  el.onchange = async e => {
    const s = e.target.closest('[data-ak]'); if (!s) return; const uid = s.closest('[data-uid]').dataset.uid, u = AK.akun.find(a => a.uid === uid);
    await call({ aksi: 'atur', uid, [s.dataset.ak]: s.value }, `${u.name || u.id}: ${s.dataset.ak === 'jenis' ? 'jenis akun' : 'area'} tersimpan.`);
  };
  el.oninput = e => { if (e.target.id === 'ak-q') { S.akQ = e.target.value; S.pg.akun = 0; clearTimeout(el._qt); el._qt = setTimeout(() => { draw(); const i = el.querySelector('#ak-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); } };
}

// ---------- balas ulasan ----------
// Draf otomatis dari bintang + isi ulasan; penulis draf: Master atau jenis akun yang boleh; kirim: khusus Master.
let RB = {};   // rid -> {teks, status, olehNama, dikirimOlehNama, pada, err}
async function loadReplies() { if (!CALL || !canTab('ulasan')) return; try { const r = await CALL('mkBalasan', { aksi: 'daftar' }); RB = Object.fromEntries(r.list.map(x => [x.rid, x])); } catch { RB = {}; } }
const sentWeb = r => RB[r.rid]?.status === 'terkirim';
const hashStr = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
function draftFor(r, v = 0) {
  const t = (r.txt || '').toLowerCase(), out = D.locById[r.loc]?.short || '', kak = r.who ? `Kak ${r.who}` : 'Kak', k = hashStr(r.rid || r.d + r.loc) + v, pick = a => a[k % a.length];
  const has = re => re.test(t);
  const parkir = has(/parkir/), rude = !parkir && has(/jutek|judes|cuek|kasar|tidak ramah|ga ramah|gak ramah|kurang ramah|mines|minus|galak/), stock = has(/habis|kosong|stok|tidak ada|ga ada|gak ada|nggak ada|ndak ada/), wait = has(/lama|antri|antre|lambat|nunggu|menunggu/);
  const bad = has(/basi|keras|bau|asam|kering|gosong|jamur|rusak|kecewa|tidak enak|ga enak|gak enak|kurang enak|hambar|eneg/), clean = has(/kotor|jorok|lalat|semut/);
  const taste = has(/enak|lembut|mantap|lezat|empuk|moist|rasa|endul|juara|favorit/), service = has(/ramah|pelayan|staf|staff|kasir|karyawan|cepat|sigap|helpful|informatif/), price = has(/murah|harga|terjangkau|worth/), place = has(/bersih|nyaman|adem|tempat/);
  const sign = ATUR.penutup.trim() ? '\n\n' + ATUR.penutup.trim() : '';
  if (r.s >= 4) {
    const open = pick([`Terima kasih banyak, ${kak}! 🙏`, `Halo ${kak}, terima kasih sudah mampir ke Oma Opa Cakery ${out}! 😊`, `Wah, terima kasih untuk ulasannya, ${kak}! 🥰`]);
    const mid = [];
    if (taste) mid.push(pick(['Senang sekali kue kami cocok di lidah Kakak.', 'Senang dengarnya Kakak suka rasa kue kami.']));
    if (service && !rude) mid.push(pick(['Pujian untuk tim kami sudah kami teruskan ke teman-teman di outlet.', 'Tim outlet pasti senang membaca ini.']));
    if (price) mid.push('Kami memang ingin kue enak bisa dinikmati semua orang.');
    if (place) mid.push('Kami akan terus menjaga outlet tetap bersih dan nyaman.');
    if (rude) mid.push('Mohon maaf soal pelayanan yang kurang ramah; masukan ini kami sampaikan langsung ke kepala outlet supaya diperbaiki.');
    if (stock) mid.push('Mohon maaf kalau ada produk yang sedang habis; kami terus memperbaiki jumlah kiriman ke outlet.');
    if (!mid.length) mid.push(t ? 'Ulasan Kakak bikin semangat tim kami.' : (r.s === 5 ? 'Bintang 5 dari Kakak sangat berarti untuk kami.' : 'Penilaian dari Kakak sangat berarti untuk kami.'));
    if (r.s === 4 && !rude) mid.push('Kalau ada yang bisa kami tingkatkan supaya jadi bintang 5, kabari kami ya.');
    const close = pick(['Ditunggu kunjungan berikutnya ya!', `Sampai jumpa lagi di Oma Opa Cakery ${out}!`, 'Semoga hari Kakak semanis kue kami 🍰']);
    return `${open} ${mid.join(' ')} ${close}${sign}`;
  }
  const mid = [];
  if (stock) mid.push('Mohon maaf produk yang Kakak cari sedang habis; kami sedang memperbaiki jumlah kiriman ke outlet supaya lebih jarang kehabisan.');
  if (wait) mid.push('Mohon maaf sudah membuat Kakak menunggu lama.');
  if (bad) mid.push('Kualitas kue adalah prioritas kami; masukan ini langsung kami teruskan ke tim produksi untuk dicek.');
  if (rude) mid.push('Sikap tim kami seharusnya tidak seperti itu; ini sudah kami sampaikan ke kepala outlet.');
  if (clean) mid.push('Kebersihan outlet segera kami perbaiki.');
  if (parkir) mid.push('Soal juru parkir, masukan ini kami sampaikan ke pengelola parkir di sekitar outlet supaya pelanggan lebih nyaman.');
  if (price) mid.push('Masukan soal harga kami catat.');
  if (!mid.length) mid.push(t ? 'Masukan Kakak kami catat dan kami sampaikan ke tim outlet.' : 'Kami ingin tahu apa yang kurang supaya bisa kami perbaiki.');
  return `Halo ${kak}, terima kasih sudah meluangkan waktu menulis ulasan, dan mohon maaf atas pengalaman yang kurang menyenangkan di Oma Opa Cakery ${out}. ${mid.join(' ')} ${pick(['Boleh ceritakan lebih lanjut lewat DM Instagram @omaopacakery_jateng supaya bisa kami bantu? 🙏', 'Kalau berkenan, hubungi kami lewat DM Instagram @omaopacakery_jateng ya, Kak. 🙏'])}${sign}`;
}
function replyBox(r) {
  const rb = RB[r.rid], txt = S.rDraft?.[r.rid] ?? rb?.teks ?? draftFor(r, S.rVar?.[r.rid] || 0);
  return `<div class="rp-box" data-busy><textarea class="rp-txt" rows="6" maxlength="4000" data-rid="${esc(r.rid)}">${esc(txt)}</textarea>
    <div class="rp-bar"><button type="button" class="mk-quiet" data-rp="alt">Ganti saran</button><span class="rp-sp"></span>
    ${rb?.status === 'draf' ? '<button type="button" class="mk-quiet" data-rp="del">Hapus draf</button>' : ''}
    ${canDraft() && !canSend(r) ? '<button type="button" class="mk-btn" data-rp="save">Simpan draf untuk Master</button>' : ''}
    ${canSend(r) ? `${canDraft() ? '<button type="button" class="mk-quiet" data-rp="save">Simpan draf</button>' : ''}<button type="button" class="mk-btn${S.rConfirm === r.rid ? ' rp-warn' : ''}" data-rp="send">${S.rConfirm === r.rid ? 'Yakin? Klik lagi untuk kirim' : 'Kirim ke Google'}</button>` : ''}
    <button type="button" class="mk-quiet" data-rp="close">Tutup</button></div>
    <p class="mk-note rp-msg" role="status">${esc(S.rMsg?.[r.rid] || (canSend(r) ? `Balasan tampil publik di Google Maps atas nama outlet.${!ME?.master && ME?.jenis?.batas ? ` Batas ${ME.jenis.batas} balasan per hari.` : ''}` : sendLevel() === 'positif' && r.s < 4 ? 'Ulasan bintang 1–3 dikirim oleh Master — simpan sebagai draf.' : outOfArea(r) ? 'Outlet ini di luar area akunmu — simpan sebagai draf.' : 'Draf akan muncul di daftar Master untuk disetujui.'))}</p></div>`;
}
function replyChip(r) {
  const rb = RB[r.rid]; if (!rb) return '';
  if (rb.status === 'terkirim') return ` · <span class="mk-chip good" title="Dikirim ${esc(rb.dikirimOlehNama)}">dibalas lewat web</span>`;
  if (rb.status === 'draf') return ` · <span class="mk-chip warn" title="Draf oleh ${esc(rb.olehNama)}">draf menunggu dikirim</span>`;
  if (rb.status === 'gagal') return ` · <span class="mk-chip bad" title="${esc(rb.err)}">gagal kirim</span>`;
  return '';
}
async function replyAction(act, rid, el) {
  const r = D.rv.find(x => x.rid === rid); if (!r) return;
  const ta = el.querySelector(`textarea[data-rid="${CSS.escape(rid)}"]`), teks = ta?.value.trim() || '', loc = D.locById[r.loc], name = `${loc.acc}/locations/${loc.id}/reviews/${rid}`;
  (S.rMsg ||= {}); (S.rDraft ||= {});
  if (act === 'close') { S.rOpen = null; S.rConfirm = null; return render(); }
  if (act === 'alt') { S.rVar = { ...(S.rVar || {}), [rid]: (S.rVar?.[rid] || 0) + 1 }; delete S.rDraft[rid]; if (RB[rid]?.status === 'draf') RB[rid] = { ...RB[rid], teks: draftFor(r, S.rVar[rid]) }; return render(); }
  if (teks.length < 5 && act !== 'del') { S.rMsg[rid] = 'Tulis balasan dulu.'; return render(); }
  S.rDraft[rid] = teks;
  if (act === 'send' && S.rConfirm !== rid) { S.rConfirm = rid; return render(); }
  S.rMsg[rid] = act === 'send' ? 'Mengirim ke Google…' : 'Menyimpan…'; render();
  try {
    if (act === 'send') { await CALL('mkKirimBalasan', { name, loc: r.loc, teks }); S.rMsg[rid] = ''; S.rOpen = null; S.rFlash = 'Balasan terkirim ke Google Maps.'; }
    else if (act === 'save') { await CALL('mkBalasan', { aksi: 'draf', name, loc: r.loc, teks }); S.rMsg[rid] = ME?.master ? 'Draf tersimpan.' : 'Draf tersimpan dan menunggu persetujuan Master.'; }
    else if (act === 'del') { await CALL('mkBalasan', { aksi: 'hapus', name }); delete S.rDraft[rid]; S.rMsg[rid] = 'Draf dihapus.'; }
    await loadReplies(); delete S.rDraft[rid];
  } catch (e) { S.rMsg[rid] = (e?.message || 'Belum berhasil').replace(/^.*?: /, ''); }
  S.rConfirm = null; render();
}

// ---------- persiapan data ----------
// Area mengikuti pembagian Forecast: 1 Jogja/Klaten/Magelang/Temanggung, 2 Solo Raya, 3 Semarang/Salatiga/Ambarawa.
// Merek = "Oma Opa" sebagai satu nama (owner 15 Des): oma opa, omaopa, oma & opa, oma opa cakery...
const isBrand = k => /oma\s*(&|dan|n|and)?\s*opa/i.test(k);
const IX = [['dir', 'Klik rute'], ['call', 'Telepon'], ['web', 'Klik situs'], ['chat', 'Chat'], ['menu', 'Klik menu'], ['food', 'Pesan makanan'], ['book', 'Booking']], IX_KEYS = IX.map(x => x[0]);
const AREAS = { 1: 'Area 1 · Jogja & sekitarnya', 2: 'Area 2 · Solo Raya', 3: 'Area 3 · Semarang & sekitarnya' };
function areaOf(l) { const c = `${l.city || ''} ${l.title || ''}`; if (/semarang|salatiga|ambarawa/i.test(c)) return '3'; if (/surakarta|solo|sukoharjo|karanganyar|sragen|boyolali|nusukan/i.test(c)) return '2'; return '1'; }
// Sambungkan arsip di depan deret harian Google (hanya hari sebelum jendela data utama).
// Alamat gambar postingan IG & iklan juga dititipkan di dokumen arsip (owner 30 Des): data utama tidak muat lagi.
function withArchive(x) {
  const g = x?.gbp, a = ARC, gb = a?.gambar;
  if (gb) {
    for (const p of x?.meta?.ig?.posts || []) { if (!p.img && gb.ig?.[p.id]) p.img = gb.ig[p.id]; if (!p.vid && gb.vid?.[p.id]) p.vid = gb.vid[p.id]; }
    for (const i of x?.meta?.ads?.ads || []) if (!i.thumb && gb.ads?.[i.id]) i.thumb = gb.ads[i.id];
  }
  if (!g?.perLoc || !g.start || !a?.perLoc || !a.start || a.start >= g.start) return x;
  const k = daysBetween(a.start, g.start);
  for (const [id, s] of Object.entries(g.perLoc)) {
    const A = a.perLoc[id] || {};
    for (const m of Object.keys(s)) { const old = Array.isArray(A[m]) ? A[m].slice(0, k) : []; while (old.length < k) old.push(0); s[m] = old.concat(s[m]); }
  }
  g.start = a.start; return x;
}
function prep(x) {
  const g = x.gbp || {}, m = x.meta || {};
  const locations = (g.locations || []).map(l => ({ ...l, area: areaOf(l) }));
  const locById = Object.fromEntries(locations.map(l => [l.id, l]));
  const perfLocs = locations.filter(l => g.perLoc?.[l.id]);
  const n = perfLocs.length ? g.perLoc[perfLocs[0].id].maps.length : 0;
  // Interaksi (owner 15 Des) = klik rute + telepon + situs + chat + klik menu + pesan makanan + booking, seperti di Google Bisnis.
  for (const l of perfLocs) { const s = g.perLoc[l.id]; s.imp = s.search.map((v, i) => v + s.maps[i]); for (const k of IX_KEYS) if (!s[k]) s[k] = new Array(s.maps.length).fill(0); s.inter = s.maps.map((_, i) => IX_KEYS.reduce((t, k) => t + (s[k][i] || 0), 0)); }
  const allImp = new Array(n).fill(0); for (const l of perfLocs) g.perLoc[l.id].imp.forEach((v, i) => { allImp[i] += v; });
  // Google mengisi hari terakhir bertahap: abaikan hari ekor yang < 60% median 14 hari sebelumnya.
  // Klik rute bisa terlambat lebih lama dari tayangan (tercatat 0 dulu): hari ekornya juga diabaikan (owner 15 Des).
  const allDir = new Array(n).fill(0); for (const l of perfLocs) g.perLoc[l.id].dir.forEach((v, i) => { allDir[i] += v; });
  const tail = arr => { let i = n - 1; while (i > 14) { const med = arr.slice(i - 14, i).sort((a, b) => a - b)[7]; if (arr[i] >= med * .6) break; i--; } return i; };
  // Semua komponen Interaksi dipotong ke tanggal lengkap yang paling lama (owner 15 Des), supaya total adil.
  const tails = { imp: tail(allImp), dir: tail(allDir) };
  for (const k of IX_KEYS) { if (k === 'dir') continue; const a = new Array(n).fill(0); for (const l of perfLocs) g.perLoc[l.id][k].forEach((v, i) => { a[i] += v || 0; }); const med = a.slice(-30, -14).sort((x, y) => x - y)[8] || 0; if (med >= 20) tails[k] = tail(a); }
  const li = Math.min(...Object.values(tails));
  const ig = m.ig || null, igDays = ig ? Object.keys(ig.reach || {}).sort() : [];
  const adsByDay = {}; for (const r of m.ads?.daily || []) { const a = (adsByDay[r.d] ||= { spend: 0, imp: 0, link: 0, reach: 0, msg: 0, cs: 0, cm: 0 }); a.msg += r.msg || 0; a.cs += r.cs || 0; a.cm += r.cm || 0; a.spend += r.spend; a.imp += r.imp; a.link += r.link; a.reach += r.reach || 0; }
  const adsDays = Object.keys(adsByDay).sort();
  const rv = (g.reviews?.list || []).map(r => ({ loc: locations[r[0]]?.id, d: r[1], s: r[2], rep: !!r[3], txt: r[4] || '', who: r[5] || '', rid: r[6] || '' })).filter(r => r.loc);
  const rvFirst = rv.length ? rv[rv.length - 1].d : g.start;
  const src = {
    g: { f: g.start, l: n ? addDays(g.start, li) : null, lImp: n ? addDays(g.start, tail(allImp)) : null, lDir: n ? addDays(g.start, tail(allDir)) : null, ends: n ? Object.fromEntries(Object.entries(tails).map(([k, i]) => [k, addDays(g.start, i)])) : {}, name: 'Google' },
    ig: { f: igDays[0], l: igDays.at(-1), name: 'Instagram' },
    ads: { f: adsDays[0] || x.until, l: x.until, name: 'Iklan' },
    rv: { f: rvFirst < g.start ? rvFirst : g.start, l: g.gagal ? (g.sampai || rv[0]?.d || x.until) : x.until, name: 'Ulasan' },
    v: { f: g.visits?.last ? g.visits.start : null, l: g.visits?.last || null, name: 'Kasir' },
  };
  const firstAll = [src.g.f, src.ig.f, src.ads.f].filter(Boolean).sort()[0] || x.until;
  return { raw: x, until: x.until, updatedAt: x.updatedAt, g, m, locations, locById, perfLocs, ig, adsByDay, rv, src, firstAll, cache: {} };
}
const gIdx = d => daysBetween(D.g.start, d);
// Filter area + outlet berlaku untuk metrik Google dan ulasan.
const inArea = locId => (!S.area || D.locById[locId]?.area === S.area) && (!S.outlet || locId === S.outlet);
const scopeLabel = () => S.outlet ? (D.locById[S.outlet]?.short || 'Outlet') : S.area ? AREAS[S.area] : 'semua outlet';
// Total harian Google untuk area terpilih (disimpan per area).
function gTot(key) {
  const ck = 'g' + S.area + '|' + S.outlet + key; if (D.cache[ck]) return D.cache[ck];
  const locs = D.perfLocs.filter(l => inArea(l.id)), n = locs.length ? D.g.perLoc[locs[0].id].maps.length : 0, t = new Array(n).fill(0);
  for (const l of locs) { const a = D.g.perLoc[l.id][key]; for (let i = 0; i < n; i++) t[i] += a[i]; }
  return (D.cache[ck] = t);
}
const gVal = (key, loc) => { const arr = loc ? D.g.perLoc[loc][key] : gTot(key); return d => { const i = gIdx(d); return i >= 0 && i < arr.length ? arr[i] : null; }; };
// Kunjungan outlet = jumlah transaksi kasir ESB per hari (Google tidak memberi jumlah pengunjung).
function vTot() {
  const ck = 'v' + S.area + '|' + S.outlet; if (D.cache[ck]) return D.cache[ck];
  const t = []; for (const [id, a] of Object.entries(D.g.visits?.byLoc || {})) if (inArea(id)) a.forEach((x, i) => { t[i] = (t[i] || 0) + x; });
  return (D.cache[ck] = t);
}
const vVal = loc => { const V = D.g.visits; if (!V?.last) return () => null; const arr = loc ? V.byLoc[loc] : vTot(); if (!arr) return () => null; return d => d < V.start || d > V.last ? null : (arr[daysBetween(V.start, d)] || 0); };
const igVal = d => D.ig?.reach?.[d] ?? (d >= D.src.ig.f && d <= D.src.ig.l ? 0 : null);
const adsVal = (k = 'spend') => d => D.adsByDay[d]?.[k] ?? (d >= D.src.ads.f && d <= D.src.ads.l ? 0 : null);
const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const yearBack = d => { const y = +d.slice(0, 4) - 1, md = d.slice(5) === '02-29' ? '02-28' : d.slice(5); return `${y}-${md}`; };
const dates = (a, b) => { const o = []; for (let d = a; d <= b; d = addDays(d, 1)) o.push(d); return o; };

// ---------- periode ----------
// mode: q = N hari terakhir, d = satu hari, m = satu bulan, y = satu tahun, r = rentang bebas.
function period() {
  if (S.mode === 'q') return { q: S.quick };
  if (S.mode === 'd') return { a: S.day, b: S.day };
  if (S.mode === 'm') return { a: S.month + '-01', b: monthEnd(S.month) };
  if (S.mode === 'y') return { a: S.year + '-01-01', b: S.year + '-12-31' };
  return { a: S.from, b: S.to };
}
const calShift = () => S.mode === 'm' || S.mode === 'y';
// Pembanding (owner 2026-12-15): ly = tahun lalu, prev = periode sebelumnya, m:YYYY-MM = bulan tertentu,
// y:YYYY = tahun tertentu, r = rentang bebas, none = tanpa pembanding. Hari ke-n periode ini dipasangkan
// dengan hari ke-n pembanding; bila data periode ini belum penuh, pembanding dipotong sama panjang.
function cmpBase(a0, b0) {
  const c = S.cmp || 'ly';
  if (c === 'none') return null;
  if (c === 'ly') return calShift() ? [yearBack(a0), yearBack(b0)] : [addDays(a0, -364), addDays(b0, -364)];
  if (c === 'prev') { if (S.mode === 'm') { const m = prevMonth(S.month); return [m + '-01', monthEnd(m)]; } if (S.mode === 'y') return [`${+S.year - 1}-01-01`, `${+S.year - 1}-12-31`]; const n = daysBetween(a0, b0) + 1; return [addDays(a0, -n), addDays(a0, -1)]; }
  if (c.startsWith('m:')) return [c.slice(2) + '-01', monthEnd(c.slice(2))];
  // Tahun tertentu: periode yang sama di tahun itu (Des 2026 vs Des 2025), kecuali yang dipilih memang setahun penuh (owner 16 Des).
  if (c.startsWith('y:')) { const Y = c.slice(2); if (S.mode === 'y') return [Y + '-01-01', Y + '-12-31']; const sh = d => { const x = Y + d.slice(4); return x.endsWith('-02-29') && +Y % 4 ? Y + '-02-28' : x; }; return [sh(a0), sh(b0)]; }
  return S.cfrom && S.cto ? [S.cfrom, S.cto] : null;
}
function cmpMap(a0, b0) {
  const base = cmpBase(a0, b0); if (!base) return null;
  const [c0, c1] = base, f = (S.cmp || 'ly') === 'ly' && calShift() ? yearBack : d => addDays(c0, daysBetween(a0, d));
  return { c0, c1, f: d => { const x = f(d); return x >= c0 && x <= c1 ? x : null; } };
}
// Jendela satu sumber data, dipotong ke tanggal yang datanya ada, plus jendela pembandingnya.
function wnd(k) {
  const P = period(), s = D.src[k]; if (!s?.l) return null;
  let a, b;
  if (P.q) { b = s.l; a = addDays(b, -(P.q - 1)); if (a < s.f) a = s.f; }
  else { a = P.a < s.f ? s.f : P.a; b = P.b > s.l ? s.l : P.b; }
  if (a > b) return null;
  const a0 = P.q ? a : P.a, b0 = P.q ? b : P.b, cm = cmpMap(a0, b0), days = daysBetween(a, b) + 1;
  let pa = null, pb = null;
  if (cm) { pa = a > a0 ? cm.f(a) : cm.c0; pb = b < b0 ? (cm.f(b) || cm.c1) : cm.c1; }
  return { k, a, b, days, a0, shift: cm ? cm.f : () => null, pa, pb, hasLy: !!(cm && pa && pb && pa <= pb && pa >= s.f && pb <= s.l), clip: !P.q && (a !== P.a || b !== P.b) };
}
// Jendela grafik: mode Hari menampilkan sebulan penuh di sekitar hari itu (hari terpilih ditandai).
function cwnd(k) {
  const w = wnd(k); if (!w || S.mode !== 'd') return w;
  const s = D.src[k], a1 = S.day.slice(0, 7) + '-01', b1 = monthEnd(S.day.slice(0, 7)), a = a1 < s.f ? s.f : a1, b = b1 > s.l ? s.l : b1;
  const base = cmpBase(S.day, S.day), sh = base ? (d => addDays(base[0], daysBetween(S.day, d))) : () => null;
  return { ...w, a, b, days: daysBetween(a, b) + 1, shift: sh, pa: sh(a), pb: sh(b), hasLy: !!base && sh(a) >= s.f && sh(b) <= s.l, mark: S.day };
}
function cmpName() { const c = S.cmp || 'ly'; return c === 'ly' ? 'Tahun lalu' : c === 'prev' ? 'Periode sebelumnya' : c.startsWith('m:') ? monthName(c.slice(2)) : c.startsWith('y:') ? 'Tahun ' + c.slice(2) : c === 'r' ? 'Rentang pembanding' : ''; }
const vsLabel = () => 'vs ' + cmpName().toLowerCase();
function sumWin(fn, a, b) { let t = 0, any = false; for (let d = a; d <= b; d = addDays(d, 1)) { const v = fn(d); if (v != null) { t += v; any = true; } } return any ? t : null; }
const curSum = (fn, w) => w ? sumWin(fn, w.a, w.b) : null;
const lySum = (fn, w) => w?.hasLy ? sumWin(fn, w.pa, w.pb) : null;
function pct(a, b) { if (a == null || b == null || !b) return null; return (a / b - 1) * 100; }
function delta(p, label = vsLabel(), invert = false) {
  if (p == null || !isFinite(p)) return `<span class="mk-delta flat" title="Pembanding belum tersedia">—</span>`;
  const up = p >= 0.5, down = p <= -0.5, good = invert ? down : up, bad = invert ? up : down;
  return `<span class="mk-delta ${good ? 'up' : bad ? 'down' : 'flat'}" title="${label}">${up ? '▲' : down ? '▼' : '•'} ${Math.abs(p).toFixed(Math.abs(p) < 10 ? 1 : 0).replace('.', ',')}%</span>`;
}
const rangeText = (a, b) => a === b ? dLabelY(a) : a.slice(0, 4) === b.slice(0, 4) ? `${dLabel(a)} – ${dLabelY(b)}` : `${dLabelY(a)} – ${dLabelY(b)}`;
const winFoot = w => w ? (w.clip ? `data s.d. ${dLabel(w.b)}` : rangeText(w.a, w.b)) : 'belum ada data';
function periodLabel() {
  const P = period();
  if (P.q) return `${P.q} hari terakhir`;
  if (S.mode === 'd') return dLabelY(S.day);
  if (S.mode === 'm') return `${['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'][+S.month.slice(5) - 1]} ${S.month.slice(0, 4)}`;
  if (S.mode === 'y') return `Tahun ${S.year}`;
  return rangeText(S.from, S.to);
}
const gran = days => S.gran !== 'auto' ? S.gran : S.mode === 'y' ? 'm' : days <= 45 ? 'd' : days <= 200 ? 'w' : 'm';
// Deret grafik: nilai periode + pembanding tahun lalu (per titik), dikelompokkan per hari/minggu/bulan.
function series(fn, w, g = gran(w.days)) {
  const ds = dates(w.a, w.b), out = [];
  const pt = (k, label, list, partial) => ({ k, label, v: sum(list.map(fn)), ly: w.hasLy ? (cs => cs.length ? sum(cs.map(fn)) : null)(list.map(w.shift).filter(Boolean)) : null, partial, has: list.includes(w.mark) });
  if (g === 'd') return ds.map(d => pt(d, dLabel(d), [d], false));
  // Minggu dihitung mundur dari hari terakhir, supaya minggu terbaru selalu penuh.
  if (g === 'w') { for (let i = ds.length; i > 0; i -= 7) { const c = ds.slice(Math.max(0, i - 7), i); out.unshift(pt(c[0], c.length > 1 ? `${dLabel(c[0])}–${dLabel(c.at(-1))}` : dLabel(c[0]), c, c.length < 7)); } return out; }
  const by = new Map(); for (const d of ds) { const k = d.slice(0, 7); (by.get(k) || by.set(k, []).get(k)).push(d); }
  for (const [k, c] of by) out.push(pt(k, mLabel(k + '-01'), c, c[0] !== k + '-01' || c.at(-1) !== monthEnd(k)));
  return out;
}

// ---------- grafik (SVG ringan + tooltip) ----------
const tip = $('#mk-tip');
function showTip(e, html) { tip.innerHTML = html; tip.hidden = false; const w = tip.offsetWidth, h = tip.offsetHeight; let x = e.clientX + 14, y = e.clientY - h - 10; if (x + w > innerWidth - 8) x = e.clientX - w - 14; if (y < 8) y = e.clientY + 16; tip.style.left = x + 'px'; tip.style.top = y + 'px'; }
const hideTip = () => { tip.hidden = true; };
function niceMax(v) { if (v <= 0) return 4; if (v <= 8) return Math.ceil(v / 4) * 4; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }
const gName = { d: 'per hari', w: 'per minggu', m: 'per bulan' };
function lineChart(el, { pts, name, fmtV = fmt, h = 220 }) {
  if (!el) return;
  const W = Math.max(280, el.clientWidth || 600), H = h, L = 46, R = 10, T = 12, B = 24, n = pts.length;
  if (!n) { el.innerHTML = '<p class="mk-empty">Belum ada data untuk periode ini.</p>'; return; }
  const showLy = pts.some(p => p.ly != null);
  const max = niceMax(Math.max(...pts.map(p => p.v || 0), ...(showLy ? pts.map(p => p.ly || 0) : [0])));
  const x = i => L + (n === 1 ? (W - L - R) / 2 : i * (W - L - R) / (n - 1)), y = v => T + (H - T - B) * (1 - v / max);
  const path = k => { let o = '', pen = false; pts.forEach((p, i) => { if (p[k] == null) { pen = false; return; } o += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`; pen = true; }); return o; };
  let g = '';
  for (let k = 0; k <= 4; k++) { const v = max * k / 4, yy = y(v); g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="var(--grid)"/><text x="${L - 8}" y="${yy + 3.5}" text-anchor="end">${compact(v)}</text>`; }
  const step = Math.ceil(n / Math.max(2, Math.floor((W - L) / 72)));
  pts.forEach((p, i) => { if (i % step === 0) g += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(p.label.split('–')[0])}</text>`; });
  const mi = pts.findIndex(p => p.has);
  if (mi >= 0) g += `<line x1="${x(mi)}" x2="${x(mi)}" y1="${T}" y2="${H - B}" stroke="var(--s2)" stroke-width="1.5" stroke-dasharray="3 3"/><circle cx="${x(mi)}" cy="${y(pts[mi].v || 0)}" r="5" fill="var(--s2)" stroke="#fff" stroke-width="2"/>`;
  const gid = 'gf' + Math.random().toString(36).slice(2, 7);
  const one = n === 1 ? `<circle cx="${x(0)}" cy="${y(pts[0].v || 0)}" r="5" fill="var(--s1)" stroke="#fff" stroke-width="2"/>` : '';
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(name)}"><defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#2a6fcf" stop-opacity=".16"/><stop offset="1" stop-color="#2a6fcf" stop-opacity="0"/></linearGradient></defs>${g}
    ${showLy && n > 1 ? `<path d="${path('ly')}" fill="none" stroke="var(--ly)" stroke-width="1.6" stroke-dasharray="4 4"/>` : ''}
    ${n > 1 ? `<path d="${path('v')}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z" fill="url(#${gid})"/><path d="${path('v')}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : one}
    <line class="xh" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="#b8c3d3" stroke-width="1" visibility="hidden"/><circle class="dot" r="4.5" fill="var(--s1)" stroke="#fff" stroke-width="2" visibility="hidden"/>
    <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent"/></svg>`;
  const svg = el.firstElementChild, xh = svg.querySelector('.xh'), dot = svg.querySelector('.dot');
  svg.addEventListener('pointermove', e => {
    const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) * W / r.width, i = Math.max(0, Math.min(n - 1, Math.round((px - L) / ((W - L - R) / Math.max(1, n - 1)))));
    const p = pts[i]; xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('visibility', 'visible'); dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(p.v || 0)); dot.setAttribute('visibility', 'visible');
    showTip(e, `<b>${esc(p.label)}</b>${p.partial ? ' <span style="opacity:.7">(belum penuh)</span>' : ''}<div class="t-row"><span><i style="background:#5b93e0"></i>${esc(name)}</span><b>${fmtV(p.v)}</b></div>${showLy ? `<div class="t-row"><span><i style="background:#9aa7b8"></i>${esc(cmpName())}</span><b>${p.ly == null ? '—' : fmtV(p.ly)}</b></div>` : ''}`);
  });
  svg.addEventListener('pointerleave', () => { hideTip(); xh.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); });
}
function barChart(el, { pts, name, fmtV = fmt, h = 200, stack = null }) {
  if (!el) return;
  const W = Math.max(280, el.clientWidth || 600), H = h, L = 46, R = 6, T = 10, B = 24, n = pts.length;
  if (!n || !pts.some(p => p.v)) { el.innerHTML = '<p class="mk-empty">Tidak ada data di periode ini.</p>'; return; }
  const max = niceMax(Math.max(...pts.map(p => Math.max(p.v || 0, p.ly || 0)))), bw = Math.max(3, Math.min(34, (W - L - R) / n - 4));
  const x = i => L + (i + .5) * (W - L - R) / n, y = v => T + (H - T - B) * (1 - v / max);
  let g = '';
  for (let k = 0; k <= 4; k++) { const v = max * k / 4, yy = y(v); g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="var(--grid)"/><text x="${L - 8}" y="${yy + 3.5}" text-anchor="end">${compact(v)}</text>`; }
  const step = Math.ceil(n / Math.max(2, Math.floor((W - L) / 56)));
  const bar = (cx, y0, y1, c, top) => { const hgt = Math.max(0, y1 - y0); if (hgt < .5) return ''; const r = top ? Math.min(4, bw / 2, hgt) : 0; return `<path d="M${cx - bw / 2},${y1}V${y0 + r}q0,-${r} ${r},-${r}H${cx + bw / 2 - r}q${r},0 ${r},${r}V${y1}Z" fill="${c}"/>`; };
  pts.forEach((p, i) => {
    const cx = x(i);
    if (stack) { const a = p.a || 0, yA = y(a), yT = y(p.v || 0); g += bar(cx, yA, y(0), stack[0], !(p.v - a)); if (p.v - a > 0) g += bar(cx, yT, yA - (a ? 2 : 0), stack[1], true); }
    else g += bar(cx, y(p.v || 0), y(0), p.fill || (p.has ? 'var(--s2)' : 'var(--s1)'), true).replace('/>', (p.part ? ' opacity=".55"' : '') + (p.ring ? ' stroke="#33475f" stroke-width="1.6"' : '') + '/>');
    if (p.ly > 0) g += `<line x1="${cx - bw / 2 - 2}" x2="${cx + bw / 2 + 2}" y1="${y(p.ly)}" y2="${y(p.ly)}" stroke="#5b6b80" stroke-width="1.8" stroke-linecap="round" opacity=".85"/>`;
    if (i % step === 0) g += `<text x="${cx}" y="${H - 6}" text-anchor="middle">${esc(p.label.split('–')[0])}</text>`;
    g += `<rect data-i="${i}" x="${cx - (W - L - R) / n / 2}" y="0" width="${(W - L - R) / n}" height="${H - B}" fill="transparent"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(name)}">${g}</svg>`;
  el.firstElementChild.addEventListener('pointermove', e => { const i = e.target.dataset?.i; if (i == null) return hideTip(); const p = pts[i]; showTip(e, p.tip || `<b>${esc(p.label)}</b><div class="t-row"><span>${esc(name)}</span><b>${fmtV(p.v)}</b></div>`); });
  el.firstElementChild.addEventListener('pointerleave', hideTip);
}
function spark(pts) {
  const n = pts.length; if (n < 2) return '<div class="spark-empty"></div>';
  const ly = pts.some(p => p.ly != null), max = Math.max(...pts.map(p => p.v || 0), ...(ly ? pts.map(p => p.ly || 0) : []), 1), W = 200, H = 34, x = i => i * W / (n - 1), y = v => H - 2 - (H - 4) * (v || 0) / max;
  const p = k => { let o = '', pen = false; pts.forEach((q, i) => { if (q[k] == null) { pen = false; return; } o += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(q[k]).toFixed(1)}`; pen = true; }); return o; };
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${ly ? `<path d="${p('ly')}" fill="none" stroke="var(--ly)" stroke-width="1.3" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>` : ''}<path d="${p('v')}" fill="none" stroke="var(--s1)" stroke-width="1.8" vector-effect="non-scaling-stroke"/></svg>`;
}
const sparkPts = (fn, w) => w ? series(fn, w, w.days <= 45 ? 'd' : w.days <= 200 ? 'w' : 'm') : [];

// ---------- daftar bertahap ----------
// Daftar panjang dipotong per halaman supaya layar tidak memanjang ke bawah.
function pager(key, total, size) {
  const pages = Math.max(1, Math.ceil(total / size)), p = Math.min(S.pg[key] || 0, pages - 1), from = p * size, to = Math.min(total, from + size);
  const html = total > size ? `<div class="mk-pager"><span>${fmt(from + 1)}–${fmt(to)} dari ${fmt(total)}</span><div><button type="button" class="mk-quiet" data-pg="${key}" data-d="-1"${p ? '' : ' disabled'}>‹ Sebelumnya</button><button type="button" class="mk-quiet" data-pg="${key}" data-d="1"${to < total ? '' : ' disabled'}>Berikutnya ›</button></div></div>` : '';
  return { from, to, html };
}
const moreBtn = (key, total, shown, what) => total > shown ? `<button type="button" class="mk-more" data-more="${key}">Tampilkan semua ${fmt(total)} ${what}</button>` : (S.more[key] && total > 10 ? `<button type="button" class="mk-more" data-more="${key}">Ringkas</button>` : '');

// ---------- filter (toolbar ringkas di atas data yang sedang dilihat) ----------
// Owner 2026-12-15: filter menempel pada data yang sedang dilihat (bukan kartu besar di atas tab);
// Ringkasan otomatis bulan berjalan. Tiap tab menyimpan filternya sendiri.
const FK = ['mode', 'quick', 'day', 'month', 'year', 'from', 'to', 'area', 'outlet', 'cmp', 'cfrom', 'cto'];
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const monthName = ym => `${MONTHS[+ym.slice(5) - 1]} ${ym.slice(0, 4)}`;
const prevMonth = ym => addDays(ym + '-01', -1).slice(0, 7);
function filterDefaults() { const u = D.until; return { mode: 'm', quick: 28, day: u, month: u.slice(0, 7), year: u.slice(0, 4), from: addDays(u, -29), to: u, area: ME?.area || '', outlet: '', cmp: pref().cmpAwal === 'prev' ? 'prev' : 'ly', cfrom: addDays(u, -394), cto: addDays(u, -365) }; }
const pickF = () => Object.fromEntries(FK.map(k => [k, S[k]]));
function switchTab(tab) { S.tf[S.tab] = pickF(); S.tab = tab; const fresh = !S.tf[tab]; Object.assign(S, S.tf[tab] || filterDefaults()); if (fresh && tab === 'cari') { const m = kwAll().at(-1); if (m) S.month = m; } resetPages(); }
const PRESETS = [['now', 'Bulan ini'], ['prev', 'Bulan lalu'], ['q7', '7 hari terakhir'], ['q28', '28 hari terakhir'], ['q90', '90 hari terakhir'], ['year', 'Tahun ini']];
function presetOn() {
  const cur = D.until.slice(0, 7);
  if (S.mode === 'm' && S.month === cur) return 'now'; if (S.mode === 'm' && S.month === prevMonth(cur)) return 'prev';
  if (S.mode === 'q') return 'q' + S.quick; if (S.mode === 'y' && S.year === D.until.slice(0, 4)) return 'year'; return '';
}
function pillLabel() { const p = presetOn(); if (p) return PRESETS.find(x => x[0] === p)[1]; return S.mode === 'm' ? monthName(S.month) : S.mode === 'y' ? `Tahun ${S.year}` : S.mode === 'd' ? dLabelY(S.day) : 'Rentang'; }
function cmpText(w) { if ((S.cmp || 'ly') === 'none') return 'tanpa pembanding'; return w?.hasLy ? `dibanding ${rangeText(w.pa, w.pb)}` : `pembanding (${cmpName().toLowerCase()}) belum ada datanya`; }
const SRC_OF = { ringkasan: 'g', maps: 'g', cari: 'g', ulasan: 'rv', ig: 'ig', iklan: 'ads' };
function toolbarHtml() {
  const u = D.until, months = [], years = [], tab = S.tab, scoped = tab === 'maps' || tab === 'ulasan' || tab === 'cari', areaOk = tab !== 'ig' && tab !== 'iklan';
  for (let m = u.slice(0, 7); m >= D.firstAll.slice(0, 7); m = prevMonth(m)) months.push(m);
  for (let y = +u.slice(0, 4); y >= +D.firstAll.slice(0, 4); y--) years.push(String(y));
  const w = wnd(SRC_OF[tab] || 'g'), on = presetOn();
  const sub = [w ? (w.clip ? `${rangeText(w.a, w.b)} (data terakhir)` : rangeText(w.a, w.b)) : 'belum ada data', cmpText(w)];
  if (areaOk && (S.area || S.outlet)) sub.unshift(esc(scopeLabel()));
  const custom = S.mode === 'd' ? `<label>Tanggal<input type="date" data-f="day" value="${S.day}" min="${D.firstAll}" max="${u}"></label>`
    : S.mode === 'm' ? `<label>Bulan<select data-f="month">${months.map(m => `<option value="${m}"${m === S.month ? ' selected' : ''}>${monthName(m)}</option>`).join('')}</select></label>`
    : S.mode === 'y' ? `<label>Tahun<select data-f="year">${years.map(y => `<option${y === S.year ? ' selected' : ''}>${y}</option>`).join('')}</select></label>`
    : S.mode === 'r' ? `<label>Dari<input type="date" data-f="from" value="${S.from}" min="${D.firstAll}" max="${u}"></label><label>Sampai<input type="date" data-f="to" value="${S.to}" min="${D.firstAll}" max="${u}"></label>`
    : '<p class="tb-hint">Pilih jenis periode di atas.</p>';
  const outlets = D.locations.filter(l => !S.area || l.area === S.area).sort((a, b) => a.short.localeCompare(b.short) || (a.status === 'OPEN' ? -1 : 1));
  const cal = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
  return `<div class="tb-sum"><h2>${esc(periodLabel())}</h2><p>${sub.join(' · ')}</p></div>
  <div class="tb-ctl"><div class="tb-pop-wrap"><button type="button" class="tb-pill tb-period${S.popOpen === 'p' ? ' open' : ''}" data-pop="p" aria-expanded="${S.popOpen === 'p'}">${cal}<span>${esc(pillLabel())}</span><i class="tb-car"></i></button>
    ${S.popOpen === 'p' ? `<div class="tb-pop" role="dialog" aria-label="Pilih periode"><div class="tb-pre">${PRESETS.map(([k, l]) => `<button type="button" data-pre="${k}" class="${on === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="tb-cus"><span class="tb-lab">Pilih sendiri</span><div class="mk-seg tb-modes">${[['d', 'Hari'], ['m', 'Bulan'], ['y', 'Tahun'], ['r', 'Rentang']].map(([k, l]) => `<button type="button" data-pm="${k}" class="${S.mode === k ? 'on' : ''}">${l}</button>`).join('')}</div><div class="tb-inputs">${custom}</div></div></div>` : ''}</div>
    ${cmpPill(months, years)}
    ${areaOk ? areaPick() : ''}
    ${scoped ? outletPick() : ''}
    ${(S.outlet || (S.area && !ME?.area)) && areaOk ? '<button type="button" class="tb-reset" data-clear>Hapus filter</button>' : ''}</div>`;
}
// Pemilih area & outlet (owner 16 Des): menu sendiri — cari, dikelompokkan per area, status sebagai label kecil.
const PIN_IC = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14.5s4.5-4.2 4.5-7.8A4.5 4.5 0 0 0 3.5 6.7c0 3.6 4.5 7.8 4.5 7.8Z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="6.6" r="1.6" fill="currentColor"/></svg>';
const STORE_IC = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6.5 3.6 2.5h8.8l1.1 4M2.5 6.5h11M2.5 6.5v7h11v-7M6.5 13.5v-3.5h3v3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
const AREA_NM = { 1: 'Jogja & sekitarnya', 2: 'Solo Raya', 3: 'Semarang & sekitarnya' };
const stTag = l => l.status === 'OPEN' ? '' : `<span class="tb-st ${l.status === 'CLOSED_TEMPORARILY' ? 'tmp' : 'off'}">${l.status === 'CLOSED_TEMPORARILY' ? 'Tutup sementara' : 'Tutup'}</span>`;
function areaPick() {
  const lock = !!ME?.area, n = a => D.locations.filter(l => !a || l.area === a).length;
  return `<div class="tb-pop-wrap tb-half"><button type="button" class="tb-pill tb-pick${S.popOpen === 'a' ? ' open' : ''}" ${lock ? 'disabled title="Akun ini dibatasi satu area"' : 'data-pop="a"'} aria-expanded="${S.popOpen === 'a'}">${PIN_IC}<span>${esc(S.area ? AREA_NM[S.area] : 'Semua area')}</span><i class="tb-car"></i></button>
    ${S.popOpen === 'a' ? `<div class="tb-pop tb-plist" role="dialog" aria-label="Pilih area"><div class="tb-ph">Area</div>${[['', 'Semua area'], ...Object.entries(AREA_NM)].map(([k, l]) => `<button type="button" class="tb-oi${S.area === k ? ' on' : ''}" data-pick-a="${k}"><span class="tb-on">${esc(l)}</span><small>${n(k)} outlet</small><i class="tb-ck">✓</i></button>`).join('')}</div>` : ''}</div>`;
}
function outletPick() {
  const cur = S.outlet && D.locById[S.outlet], list = D.locations.filter(l => !S.area || l.area === S.area);
  const grp = a => list.filter(l => l.area === a).sort((x, y) => (x.status === 'OPEN' ? 0 : 1) - (y.status === 'OPEN' ? 0 : 1) || x.short.localeCompare(y.short));
  const item = l => `<button type="button" class="tb-oi${S.outlet === l.id ? ' on' : ''}${l.status === 'OPEN' ? '' : ' dim'}" data-pick-o="${l.id}" data-q="${esc((l.short + ' ' + (l.city || '')).toLowerCase())}"><span class="tb-on">${esc(l.short)}</span>${stTag(l)}<i class="tb-ck">✓</i></button>`;
  return `<div class="tb-pop-wrap tb-half"><button type="button" class="tb-pill tb-pick${S.popOpen === 'o' ? ' open' : ''}${cur ? ' set' : ''}" data-pop="o" aria-expanded="${S.popOpen === 'o'}">${STORE_IC}<span>${esc(cur ? cur.short : 'Semua outlet')}</span><i class="tb-car"></i></button>
    ${S.popOpen === 'o' ? `<div class="tb-pop tb-plist tb-olist" role="dialog" aria-label="Pilih outlet"><div class="tb-search"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="m10.5 10.5 3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><input type="search" data-osearch placeholder="Cari outlet…" autocomplete="off" aria-label="Cari outlet"></div>
      <div class="tb-oscroll"><button type="button" class="tb-oi${!S.outlet ? ' on' : ''}" data-pick-o=""><span class="tb-on">Semua outlet</span><small>${list.length} outlet</small><i class="tb-ck">✓</i></button>
      ${['1', '2', '3'].filter(a => grp(a).length).map(a => `<div class="tb-og"><div class="tb-ph">${esc(AREA_NM[a])}<span>${grp(a).length}</span></div>${grp(a).map(item).join('')}</div>`).join('')}
      <p class="tb-onone" hidden>Outlet tidak ditemukan</p></div></div>` : ''}</div>`;
}
document.addEventListener('click', e => {
  if (!D) return;
  const po = e.target.closest('[data-pick-o]'); if (po) { S.outlet = po.dataset.pickO; S.popOpen = false; resetPages(); return render(); }
  const pa = e.target.closest('[data-pick-a]'); if (pa) { const v = pa.dataset.pickA; S.area = v; if (S.outlet && v && D.locById[S.outlet]?.area !== v) S.outlet = ''; S.popOpen = false; resetPages(); return render(); }
});
document.addEventListener('input', e => {
  const s = e.target.closest('[data-osearch]'); if (!s) return;
  const q = s.value.trim().toLowerCase(), box = s.closest('.tb-olist'); let any = 0;
  box.querySelectorAll('[data-q]').forEach(b => { const m = !q || b.dataset.q.includes(q); b.hidden = !m; if (m) any++; });
  box.querySelectorAll('.tb-og').forEach(g => { g.hidden = ![...g.querySelectorAll('[data-q]')].some(b => !b.hidden); });
  box.querySelector('[data-pick-o=""]').hidden = !!q; box.querySelector('.tb-onone').hidden = !!any;
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('[data-osearch]')) { e.preventDefault(); e.target.closest('.tb-olist').querySelector('[data-q]:not([hidden])')?.click(); } });
function cmpPill(months, years) {
  const c = S.cmp || 'ly', kind = c.startsWith('m:') ? 'm' : c.startsWith('y:') ? 'y' : c === 'r' ? 'r' : '';
  const cm = c.startsWith('m:') ? c.slice(2) : prevMonth(S.mode === 'm' ? S.month : D.until.slice(0, 7)), cy = c.startsWith('y:') ? c.slice(2) : String(+D.until.slice(0, 4) - 1);
  const inp = kind === 'm' ? `<label>Bulan<select data-c="m">${months.map(m => `<option value="${m}"${m === cm ? ' selected' : ''}>${monthName(m)}</option>`).join('')}</select></label>`
    : kind === 'y' ? `<label>Tahun<select data-c="y">${years.map(y => `<option${y === cy ? ' selected' : ''}>${y}</option>`).join('')}</select></label>`
    : kind === 'r' ? `<label>Dari<input type="date" data-c="cfrom" value="${S.cfrom}" min="${D.firstAll}" max="${D.until}"></label><label>Sampai<input type="date" data-c="cto" value="${S.cto}" min="${D.firstAll}" max="${D.until}"></label>` : '<p class="tb-hint">Atau pilih bulan, tahun, atau rentang tertentu.</p>';
  const ic = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3v10M4 13l-2-2M4 13l2-2M12 13V3M12 3l-2 2M12 3l2 2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return `<div class="tb-pop-wrap"><button type="button" class="tb-pill tb-cmp${S.popOpen === 'c' ? ' open' : ''}${c === 'none' ? ' off' : ''}" data-pop="c" aria-expanded="${S.popOpen === 'c'}">${ic}<span><small>Bandingkan</small> ${esc(c === 'none' ? 'Tidak' : cmpName())}</span><i class="tb-car"></i></button>
    ${S.popOpen === 'c' ? `<div class="tb-pop" role="dialog" aria-label="Pilih pembanding"><div class="tb-pre">${[['ly', 'Tahun lalu'], ['prev', 'Periode sebelumnya'], ['none', 'Tanpa pembanding']].map(([k, l]) => `<button type="button" data-cmp="${k}" class="${c === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="tb-cus"><span class="tb-lab">Bandingkan dengan</span><div class="mk-seg tb-modes" style="grid-template-columns:repeat(3,1fr)">${[['m', 'Bulan'], ['y', 'Tahun'], ['r', 'Rentang']].map(([k, l]) => `<button type="button" data-cmpk="${k}" class="${kind === k ? 'on' : ''}">${l}</button>`).join('')}</div><div class="tb-inputs">${inp}</div></div></div>` : ''}</div>`;
}
// pilihan per-grafik: per hari / minggu / bulan (diletakkan di kepala kartu grafik)
const granCtl = () => `<select class="mk-mini" data-f="gran" aria-label="Kelompokkan grafik"><option value="auto"${S.gran === 'auto' ? ' selected' : ''}>Otomatis</option><option value="d"${S.gran === 'd' ? ' selected' : ''}>Per hari</option><option value="w"${S.gran === 'w' ? ' selected' : ''}>Per minggu</option><option value="m"${S.gran === 'm' ? ' selected' : ''}>Per bulan</option></select>`;
document.addEventListener('click', e => {
  if (!D) return;
  const pop = e.target.closest('[data-pop]'); if (pop) { S.popOpen = S.popOpen === pop.dataset.pop ? false : pop.dataset.pop; return drawToolbar(); }
  const cb = e.target.closest('[data-cmp]'); if (cb) { S.cmp = cb.dataset.cmp; S.popOpen = false; resetPages(); return render(); }
  const ck = e.target.closest('[data-cmpk]'); if (ck) { const k = ck.dataset.cmpk; S.cmp = k === 'm' ? 'm:' + prevMonth(S.mode === 'm' ? S.month : D.until.slice(0, 7)) : k === 'y' ? 'y:' + (+D.until.slice(0, 4) - 1) : 'r'; resetPages(); return render(); }
  const pre = e.target.closest('[data-pre]');
  if (pre) { const k = pre.dataset.pre, cur = D.until.slice(0, 7); if (k === 'now') { S.mode = 'm'; S.month = cur; } else if (k === 'prev') { S.mode = 'm'; S.month = prevMonth(cur); } else if (k === 'year') { S.mode = 'y'; S.year = D.until.slice(0, 4); } else { S.mode = 'q'; S.quick = +k.slice(1); } S.popOpen = false; resetPages(); return render(); }
  const pm = e.target.closest('[data-pm]'); if (pm) { S.mode = pm.dataset.pm; resetPages(); return render(); }
  if (e.target.closest('[data-clear]')) { S.area = ME?.area || ''; S.outlet = ''; resetPages(); return render(); }
  if (S.popOpen && !e.target.closest('.tb-pop')) { S.popOpen = false; drawToolbar(); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.popOpen) { S.popOpen = false; drawToolbar(); } });
document.addEventListener('change', e => {
  const c = e.target.closest('[data-c]');
  if (c && D) { const k = c.dataset.c, v = c.value; if (!v) return; if (k === 'm') S.cmp = 'm:' + v; else if (k === 'y') S.cmp = 'y:' + v; else { S.cmp = 'r'; S[k] = v; if (k === 'cfrom' && S.cto < v) S.cto = v; if (k === 'cto' && S.cfrom > v) S.cfrom = v; } if (k === 'm' || k === 'y') S.popOpen = false; resetPages(); return render(); }
  const f = e.target.closest('[data-f]'); if (!f || !D) return;
  const k = f.dataset.f, v = f.value; if (!v && k !== 'area' && k !== 'outlet') return;
  S[k] = v; if (k === 'area' && S.outlet && v && D.locById[S.outlet]?.area !== v) S.outlet = ''; if (k === 'from' && S.to < v) S.to = v; if (k === 'to' && S.from > v) S.from = v;
  if (k !== 'gran' && k !== 'area' && k !== 'outlet' && S.mode !== 'r') S.popOpen = false;
  resetPages(); render();
});
// Panel utama (owner 16 Des): kartu angka teratas tiap tab dibungkus panel navy + "Inti temuan" khusus tab itu.
// Kartu dipindah apa adanya (klik, rincian Interaksi, grafik kecil tetap berfungsi).
const HERO = { ringkasan: ['Ringkasan semua kanal', null], maps: ['Google Maps · performa outlet', ['maps']], ulasan: ['Ulasan Google', ['ulasan']], ig: ['Instagram', ['ig']], iklan: ['Iklan Meta', ['iklan']] };
function srcOfText(t) {
  const p = t.replace(/<[^>]+>/g, ''), kd = ATT_KINDS.find(([re]) => re.test(p));
  if (kd) { try { const m = kd[1](); if (m) return m.go || m.src; } catch { } }
  return /pencarian/i.test(p) ? 'cari' : /instagram|postingan|reels|jangkauan|followers|konten/i.test(p) ? 'ig' : /iklan|belanja|meta|kampanye/i.test(p) ? 'iklan' : /ulasan|rating|bintang|dibalas/i.test(p) ? 'ulasan' : 'maps';
}
function briefFor(srcs) {
  // Hasil disimpan per filter (periode, pembanding, area, outlet, versi data) — pindah tab tidak menghitung ulang.
  const key = [periodLabel(), vsLabel(), S.cmp, S.area, S.outlet, S.mode, S.quick, S.day, S.month, S.year, S.from, S.to].join('|');
  if (briefFor.k !== key || briefFor.d !== D) { briefFor.d = D;
    const seen = new Set(); let raw = []; try { raw = [...insights(), ...analisa().L]; } catch { raw = []; }
    briefFor.k = key; briefFor.v = raw.filter(x => { const k = attKey(x[2]); if (seen.has(k)) return false; seen.add(k); return true; }).map(x => ({ x, src: srcOfText(x[2]) }));
  }
  let all = briefFor.v.filter(a => canTab(a.src));
  if (srcs) all = all.filter(a => srcs.includes(a.src));
  const rank = c => c === 'bad' ? 0 : c === 'warn' ? 1 : c === 'good' ? 2 : 3;
  all.sort((a, b) => rank(a.x[0]) - rank(b.x[0]));
  // Seimbang: maks. 2 yang perlu perhatian + 2 kabar baik/catatan, sisanya diisi yang ada.
  const bad = all.filter(a => rank(a.x[0]) < 2), good = all.filter(a => rank(a.x[0]) >= 2), pick = [...bad.slice(0, 2), ...good.slice(0, 2)];
  for (const a of [...bad.slice(2), ...good.slice(2)]) { if (pick.length >= 4) break; pick.push(a); }
  return pick.sort((a, b) => rank(a.x[0]) - rank(b.x[0])).map(a => a.x);
}
// Cincin momentum (owner 16 Des: visual yang memberi kesan canggih) — dihitung dari tanda ▲/▼ yang tampil di kartu panel,
// jadi selalu sama dengan angka yang dilihat. Abu-abu = tanpa pembanding / sama.
// items: [{ n: nama ukuran, v: nilai, c: 'up'|'down'|'flat'|'none', d: html perubahan }] — diklik → rincian per ukuran (owner 16 Des).
function momentumRing(items) {
  const cmpd = items.filter(i => i.c !== 'none'), up = cmpd.filter(i => i.c === 'up').length, down = cmpd.filter(i => i.c === 'down').length, all = cmpd.length;
  if (!up && !down || S.cmp === 'none') return '';
  const r = 26, C = 2 * Math.PI * r, fu = up / all, fd = down / all, open = !!S.ringOpen;
  const ord = { down: 0, up: 1, flat: 2, none: 3 }, list = items.slice().sort((a, b) => ord[a.c] - ord[b.c]);
  const tag = { up: 'Membaik', down: 'Memburuk', flat: 'Stabil', none: 'Tanpa pembanding' };
  return `<div class="hx-mo${open ? ' open' : ''}"><button type="button" class="hx-ring" data-ring aria-expanded="${open}"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="${r}" class="rg-bg"/><circle cx="32" cy="32" r="${r}" class="rg-dn" stroke-dasharray="${(fd * C).toFixed(1)} ${C.toFixed(1)}" stroke-dashoffset="${(-fu * C).toFixed(1)}"/><circle cx="32" cy="32" r="${r}" class="rg-up" stroke-dasharray="${(fu * C).toFixed(1)} ${C.toFixed(1)}"/></svg><span class="rg-c"><b>${up}<small>/${all}</small></b></span><span class="rg-t"><b>Momentum</b><span>${up} dari ${all} ukuran membaik${down ? `, ${down} memburuk` : ''}</span><span class="rg-sub">${esc(vsLabel())} · <u>${open ? 'tutup rincian' : 'lihat rincian'}</u></span></span><i class="rg-car" aria-hidden="true"></i></button>
    <ul class="rg-list">${list.map(i => `<li class="${i.c}"><span class="rg-tag">${tag[i.c]}</span><span class="rg-n">${esc(i.n)}</span><b>${esc(i.v)}</b>${i.d || '<span class="rg-na">—</span>'}</li>`).join('')}</ul></div>`;
}
// Kumpulkan ukuran dari kartu yang tampil, supaya rincian Momentum selalu sama dengan angka di kartu.
function kpiItems(g) {
  return [...g.querySelectorAll(':scope>.mk-kpi')].map(k => {
    let d = k.querySelector('.mk-delta'); if (d && /dibalas/i.test(d.textContent + (d.title || ''))) d = null; const val = k.querySelector('.k-val');
    const v = val ? ([...val.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim() || val.textContent.trim()) : '';
    const c = !d ? 'none' : d.classList.contains('up') ? 'up' : d.classList.contains('down') ? 'down' : d.textContent.trim() === '—' ? 'none' : 'flat';
    return { n: k.querySelector('.k-label')?.textContent.trim() || '', v, c, d: c === 'none' ? '' : d.outerHTML };
  });
}
document.addEventListener('click', e => { const b = e.target.closest('[data-ring]'); if (!b) return; S.ringOpen = !S.ringOpen; const w = b.closest('.hx-mo'); w.classList.toggle('open', S.ringOpen); b.setAttribute('aria-expanded', S.ringOpen); const u = b.querySelector('u'); if (u) u.textContent = S.ringOpen ? 'tutup rincian' : 'lihat rincian'; });
function heroize(v) {
  const H = HERO[S.tab]; if (!H) return; const g = v.querySelector('.mk-kpis'); if (!g || g.closest('.hx')) return;
  const prev = g.previousElementSibling; if (prev?.matches('h3.mk-sec')) prev.remove();
  const nx = g.nextElementSibling; if (nx?.matches('.ms-att')) nx.remove();
  const items = briefFor(H[1]), bad = items.some(i => i[0] === 'bad' || i[0] === 'warn');
  const eye = S.tab === 'ig' && D.ig ? `Instagram · @${D.ig.username}` : S.tab === 'iklan' ? 'Iklan Meta · semua akun' : `${H[0]} · ${scopeLabel()}`;
  const box = document.createElement('section'); box.className = 'kw-hero hx lt'; box.dataset.t = S.tab;
  box.innerHTML = `<div class="kh-top"><span class="kh-eye">${esc(eye)}</span><span class="kh-when">${esc(periodLabel())} · ${esc(S.cmp === 'none' ? 'tanpa pembanding' : vsLabel())}</span></div>
    <div class="hx-grid"><div class="hx-main"></div><div class="kh-brief">${momentumRing(kpiItems(g))}<span class="kh-lab">Inti temuan</span>${items.length ? `<ol>${items.map(([c, , t, s]) => `<li class="${c === 'warn' ? 'bad' : c}"${c === 'bad' || c === 'warn' ? ` data-att="${esc(attKey(t))}" role="link" tabindex="0"` : ''}>${t}${s ? `<small>${s}</small>` : ''}</li>`).join('')}</ol>` : '<p class="hx-none">Tidak ada catatan khusus untuk periode ini — semua ukuran dalam batas wajar.</p>'}
    <small class="kh-foot">Dihitung otomatis dari data terbaru${bad ? ' · klik butir merah untuk grafiknya' : ''}</small></div></div>`;
  const nk = g.querySelectorAll(':scope>.mk-kpi').length; g.classList.add(nk === 2 || nk === 4 ? 'c2' : 'c3');
  g.replaceWith(box); box.querySelector('.hx-main').append(g);
}
function resetPages() { S.pg = {}; S.open = null; }
function drawToolbar() { const t = $('#mk-toolbar'); t.hidden = FORM_TABS.includes(S.tab); if (!t.hidden) { t.innerHTML = toolbarHtml(); t.classList.toggle('pop-on', S.popOpen === 'o' || S.popOpen === 'a'); if (S.popOpen === 'o' && matchMedia('(pointer:fine)').matches) t.querySelector('[data-osearch]')?.focus(); } }

// ---------- keterangan kapan data ditarik & sampai tanggal berapa (owner 15 Des) ----------
const pulledTxt = () => new Date(D.updatedAt).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(/\./g, '.') + ' WIB';
const kwLast = () => { const K = D.g.kwm || {}; const m = Object.keys(K).filter(k => Object.keys(K[k] || {}).length).sort().at(-1); return m ? monthName(m) : null; };
// Catatan singkat di rincian Interaksi (owner 15 Des: taruh di sini, bukan panel terpisah).
const ixNote = () => { const g = D.src.g, slow = IX.find(([k]) => g.ends?.[k] === g.l), fast = Object.values(g.ends || {}).sort().at(-1);
  return `Semua rincian dihitung s.d. ${dLabel(g.l)}${slow ? `, ikut data paling lambat (${slow[1].toLowerCase()})` : ''}${fast && fast > g.l ? `; data yang sudah masuk s.d. ${dLabel(fast)} belum dihitung supaya adil` : ''}. Ditarik ${pulledTxt()}; Google mengirim data ±3–8 hari kemudian.`; };
// ---------- tampilan ----------
// Sub-tab Google Maps: Performa (maps) & Ulasan (ulasan). Nilai S.tab tetap dua supaya hak akses & filter per bagian tidak berubah.
const MAPS_GRP = ['maps', 'ulasan'];
// Antrean balasan (owner 16 Des): semua ulasan belum dibalas dalam umurUlasan hari terakhir — tidak terikat
// periode yang dipilih — sehingga angka merah di tab = isi daftar "Perlu dibalas".
const rvAntre = () => { const a = addDays(D.until, 1 - ATUR.umurUlasan); return D.rv.filter(r => needsReply(r) && r.d >= a && inArea(r.loc)); };
const unrepN = () => rvAntre().length;
// Sub-tab Iklan Meta (owner 16 Des): Performa iklan (iklan) & Iklan aktif (aktif).
const ADS_GRP = ['iklan', 'aktif', 'akai'];
const grpOf = t => MAPS_GRP.includes(t) ? 'maps' : ADS_GRP.includes(t) ? 'iklan' : t;
function drawSubtabs() {
  const box = $('#mk-subtabs'), g = grpOf(S.tab);
  const opts = (g === 'maps' ? [['maps', 'Performa outlet'], ['ulasan', 'Ulasan']] : g === 'iklan' ? [['iklan', 'Performa iklan'], ['aktif', 'Iklan aktif'], ['akai', 'Analisa AI']] : []).filter(([t]) => canTab(t));
  box.hidden = opts.length < 2; if (box.hidden) return;
  if (g === 'iklan' && !LIVE.at) liveLoad();
  const un = g === 'maps' ? unrepN() : 0, na = g === 'iklan' ? liveAktif().length : 0, nb = g === 'iklan' && LIVE.doc ? akSemua().filter(x => AK_JALAN.includes(x.a.status) && AK_PERLU.includes(x.n.v)).length : 0;
  box.innerHTML = `<div class="mk-seg" role="tablist" aria-label="Bagian ${g === 'maps' ? 'Google Maps' : 'Iklan Meta'}">${opts.map(([t, n]) => `<button type="button" role="tab" data-tab="${t}" aria-selected="${S.tab === t}" class="${S.tab === t ? 'on' : ''}">${n}${t === 'ulasan' && un ? ` <b>${un}</b>` : t === 'aktif' && nb ? ` <b title="${nb} iklan perlu dicek">${nb}</b>` : t === 'aktif' && na ? ` <b class="ok">${na}</b>` : ''}</button>`).join('')}</div>`;
}
const view = () => $('#mk-view');
const VCACHE = new Map();
function viewKey() { try { return JSON.stringify(S, (k, x) => k === '_tr' || k === 'popOpen' || k === 'ringOpen' || k === 'tf' ? undefined : x) + '|' + innerWidth + '|' + (ME?.uid || ''); } catch { return ''; } }
function render() {
  hideTip();
  drawToolbar();
  const grp = grpOf(S.tab);
  document.querySelectorAll('.mk-tabs [data-tab], .mk-user [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === grp));
  app.dataset.sect = grp; drawSubtabs();
  const ageH = (Date.now() - new Date(D.updatedAt)) / 36e5, fr = $('#mk-fresh');
  const gg = D.g?.gagal, gl = D.src?.g?.l, gTua = !!gl && (Date.parse(D.until) - Date.parse(gl)) / 864e5 >= 7;   // Google biasanya tertinggal 3–5 hari
  fr.textContent = `Diperbarui ${pulledTxt()}` + (gg || gTua ? ` · Google Maps baru s.d. ${dLabel(gl)}${gg?.izin ? ', izin Google perlu diperbarui' : ''}` : ''); fr.classList.toggle('stale', ageH > 36 || !!gg || gTua);
  const un = unrepN(), badge = $('#mk-unrep-badge'); badge.hidden = !un; badge.textContent = un;
  if (!LIVE.at && canTab('aktif')) liveLoad(); else akBadges();
  // Badge dihitung setelah halaman tampil (dulu ±200 ms menahan tampilan pertama).
  const ab = $('#mk-att-badge'); if (ab) requestAnimationFrame(() => setTimeout(() => { const an = attCount(); ab.hidden = !an; ab.textContent = an; }, 0));
  const fn = { ringkasan: vRingkasan, perhatian: vPerhatian, maps: vMaps, cari: vCari, ulasan: vUlasan, ig: vIg, iklan: vIklan, aktif: vAktif, akai: vAkAI, akun: vAkun, atur: vAtur, buat: vBuat, biaya: vBiaya }[S.tab] || vRingkasan;
  // Animasi muncul hanya saat pindah tab; klik/filter/data baru di tab yang sama langsung diganti tanpa kedip,
  // tinggi & posisi gulir dijaga supaya halaman tidak melompat (owner 15 Des).
  const v = view(), y = scrollY, fade = lastViewTab !== S.tab; lastViewTab = S.tab;
  if (!fade) v.style.minHeight = v.offsetHeight + 'px';
  // Isi tab disimpan per keadaan filter + data: kembali ke tab yang sama langsung tampil tanpa dihitung ulang (owner 16 Des: lambat).
  const hit = VCACHE.get(S.tab), ck = viewKey();
  if (hit && ck && hit.k === ck && hit.d === D) {
    v.className = ''; if (fade) { void v.offsetWidth; v.className = 'mk-fade'; }
    v.replaceChildren(...hit.nodes); v.onclick = hit.onclick; S._tr = hit.tr;
    v.querySelectorAll('.hx-mo').forEach(m => { m.classList.toggle('open', !!S.ringOpen); const u = m.querySelector('u'); if (u) u.textContent = S.ringOpen ? 'tutup rincian' : 'lihat rincian'; });
  } else {
    v.innerHTML = ''; v.onclick = null; v.className = fade ? 'mk-fade' : ''; fn(v);
    try { heroize(v); } catch (err) { console.warn('hero', err); }
    const hs = hiStrip(S.tab); if (hs) v.insertAdjacentHTML('afterbegin', hs);
    const k2 = viewKey(); if (k2 && !FORM_TABS.includes(S.tab)) VCACHE.set(S.tab, { k: k2, d: D, nodes: [...v.childNodes], onclick: v.onclick, tr: S._tr }); else VCACHE.delete(S.tab);
  }
  v.style.minHeight = '';
  if (!fade && Math.abs(scrollY - y) > 1) scrollTo(0, y);
  syncDrawer();
}
// Rincian konten/iklan winning (owner 16 Des: "di bawahnya susah dibaca") tampil di panel samping kanan;
// di HP sebagai lembar dari bawah. Isi diambil dari .gl-detail di tab (yang disembunyikan), tutup = ✕, Esc, atau klik kartu lagi.
function syncDrawer() {
  let dr = $('#mk-drawer'); const src = view().querySelector('.gl-detail');
  if (!src) { if (dr && !dr.hidden) { dr.hidden = true; dr.querySelector('.dr-body').dataset.k = ''; } document.body.classList.remove('dr-on'); return; }
  if (!dr) {
    dr = document.createElement('div'); dr.id = 'mk-drawer'; dr.hidden = true;
    dr.innerHTML = '<div class="dr-bg" data-drclose></div><aside class="dr-panel" role="dialog" aria-label="Rincian"><div class="dr-head"><b class="dr-title"></b><button type="button" class="dr-x" data-drclose aria-label="Tutup rincian">✕</button></div><div class="dr-body"></div></aside>';
    document.body.append(dr);
    dr.addEventListener('click', e => { if (e.target.closest('[data-drclose]')) { S.anOpen = null; render(); } });
  }
  const body = dr.querySelector('.dr-body'), k = (S.anOpen || '') + '|' + S.tab;
  if (body.dataset.k !== k) { body.innerHTML = src.innerHTML; body.dataset.k = k; body.scrollTop = 0; }
  dr.querySelector('.dr-title').textContent = String(S.anOpen || '').startsWith('a:') ? 'Rincian iklan' : 'Rincian konten';
  dr.hidden = false; document.body.classList.add('dr-on');
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#mk-drawer')?.hidden && S.anOpen) { S.anOpen = null; render(); } });
document.addEventListener('click', e => {
  if (!D) return;
  const t = e.target.closest('[data-tab]'); if (t) { let to = t.dataset.tab; if (to === 'maps' && t.closest('.mk-tabs')) { if (MAPS_GRP.includes(S.tab)) to = S.tab; else if (!canTab('maps')) to = 'ulasan'; } if (to === 'iklan' && t.closest('.mk-tabs') && ADS_GRP.includes(S.tab)) to = S.tab; if (to !== S.tab) switchTab(to); S.popOpen = false; return render(); }
  const go = e.target.closest('[data-go]'); if (go) { const keep = pickF(); switchTab(go.dataset.go); Object.assign(S, keep); if (go.dataset.loc != null) S.outlet = go.dataset.loc; if (FOLD_OF[go.dataset.gocard]) (S.fold ||= {})[FOLD_OF[go.dataset.gocard]] = true; render(); const gc = go.dataset.gocard && document.querySelector(`#mk-view [data-card="${go.dataset.gocard}"]`); if (gc) { scrollTo({ top: gc.getBoundingClientRect().top + scrollY - 76 }); gc.classList.add('pp-flash'); setTimeout(() => gc.classList.remove('pp-flash'), 1800); } else scrollTo({ top: 0 }); return; }
  const at = e.target.closest('[data-att]'); if (at && canTab('perhatian')) { if (S.tab !== 'perhatian') { const keep = pickF(); switchTab('perhatian'); Object.assign(S, keep); S.attSel = at.dataset.att; render(); scrollTo({ top: 0 }); return; } S.attSel = S.attSel === at.dataset.att && innerWidth <= 860 ? '' : at.dataset.att; render(); if (innerWidth <= 860) { const li = document.querySelector('.pp-list li.on'); if (li && li.getBoundingClientRect().top < 60) scrollTo({ top: li.getBoundingClientRect().top + scrollY - 70 }); } return; }
  const pg = e.target.closest('[data-pg]'); if (pg) { const card = pg.closest('.mk-card'), top = card?.getBoundingClientRect().top; S.pg[pg.dataset.pg] = (S.pg[pg.dataset.pg] || 0) + +pg.dataset.d; render(); const c2 = document.querySelector(`[data-card="${card?.dataset.card}"]`); if (c2 && top != null && top < 0) c2.scrollIntoView({ block: 'start' }); return; }
  const mo = e.target.closest('[data-more]'); if (mo) { S.more[mo.dataset.more] = !S.more[mo.dataset.more]; return render(); }
});
// HP: bilah alamat yang naik-turun saat menggulir memicu resize tinggi saja — jangan gambar ulang.
let rz, rzW = innerWidth; addEventListener('resize', () => { if (innerWidth === rzW) return; rzW = innerWidth; clearTimeout(rz); rz = setTimeout(() => D && render(), 180); });

function kpi({ label, src, val, d, foot, sp, go, to, rank }) { return `<article class="mk-card mk-kpi"${go ? ` data-go="${go}"` : ''}${to ? ` data-kto="${to}" role="button" tabindex="0"` : ''}${rank ? ` data-rank="${rank}" role="button" tabindex="0"` : ''}${to || rank || go ? ` title="Klik untuk melihat rinciannya"` : ''}><div class="k-top"><span class="k-label">${label}</span><span class="mk-src">${src}</span></div><div class="k-val">${val}</div><div class="k-foot"><span>${foot}</span>${d}</div>${sp ?? ''}</article>`; }
const noData = '<span class="mk-nodata">—</span>';
const isRep = r => r.rep || sentWeb(r);
const needsReply = r => !isRep(r) && (r.s <= 3 || r.txt);
const rvIn = (a, b, loc) => D.rv.filter(r => r.d >= a && r.d <= b && (loc ? r.loc === loc : inArea(r.loc)));
function rvStats(list) { const n = list.length, rep = list.filter(isRep).length, st = sum(list.map(r => r.s)); return { n, rep, avg: n ? st / n : 0, un: list.filter(needsReply).length }; }
const legend = (ly = true) => `<div class="mk-legend"><span><i style="background:var(--s1)"></i>Periode ini</span>${ly ? `<span><i class="dash"></i>${esc(cmpName())}</span>` : ''}${S.mode === 'd' ? '<span><i style="background:var(--s2)"></i>Hari terpilih</span>' : ''}</div>`;

function gKpi(label, key) {
  const w = wnd('g'), fn = gVal(key), c = curSum(fn, w);
  return kpi({ label, src: 'MAPS', val: c == null ? noData : compact(c), d: delta(pct(c, lySum(fn, w))), foot: winFoot(w), sp: spark(sparkPts(fn, w)), go: 'maps' });
}
// Interaksi = satu angka; klik untuk rincian (owner 15 Des).
function ixBreak(w, a = w.a, b = w.b, pa = w.pa, pb = w.pb, hasLy = w.hasLy) {
  return IX.map(([k, n]) => { const fn = gVal(k), c = sumWin(fn, a, b) || 0, p = hasLy ? sumWin(fn, pa, pb) : null; return { k, n, c, p }; }).filter(x => x.c || x.p);
}
const ixList = (rows, tot) => `<ul class="ix-list">${rows.map(x => `<li><span>${x.n}</span><b>${fmt(x.c)}</b><small>${tot ? shareTxt(x.c, tot) : ''}</small>${x.p != null ? delta(pct(x.c, x.p)) : '<span></span>'}</li>`).join('')}</ul>`;
function ixKpi() {
  const w = wnd('g'), fn = gVal('inter'), c = curSum(fn, w), open = !!S.ixOpen;
  return `<article class="mk-card mk-kpi ix-kpi${open ? ' open' : ''}" data-ixk role="button" tabindex="0" aria-expanded="${open}"><div class="k-top"><span class="k-label">Interaksi</span><span class="mk-src">MAPS</span></div><div class="k-val">${c == null ? noData : compact(c)}</div><div class="k-foot"><span>${w ? `s.d. ${dLabel(w.b)} · ` : ''}${open ? 'tutup ▴' : 'rincian ▾'}</span>${delta(pct(c, lySum(fn, w)))}</div>${open && w ? ixList(ixBreak(w), c) + `<p class="ix-note">${ixNote()}</p>` : spark(sparkPts(fn, w))}</article>`;
}
function kpiBlock() {
  const wi = wnd('ig'), wa = wnd('ads'), wr = wnd('rv');
  const igc = curSum(igVal, wi), sp = curSum(adsVal(), wa), r = wr ? rvStats(rvIn(wr.a, wr.b)) : null;
  const wv = wnd('v'), vc = curSum(vVal(), wv);
  const vk = D.g.visits ? kpi({ label: 'Kunjungan outlet', src: 'KASIR', val: vc == null ? noData : compact(vc), d: delta(pct(vc, lySum(vVal(), wv))), foot: wv ? winFoot(wv) + ' · transaksi' : 'belum ada data', sp: spark(sparkPts(vVal(), wv)), go: 'maps' }) : '';
  return `<div class="mk-grid mk-kpis">${gKpi('Dilihat di Google', 'imp')}${ixKpi()}${vk}
    ${D.ig ? kpi({ label: 'Jangkauan Instagram', src: 'IG', val: igc == null ? noData : compact(igc), d: delta(pct(igc, lySum(igVal, wi))), foot: winFoot(wi), sp: spark(sparkPts(igVal, wi)), go: 'ig' }) : ''}
    ${kpi({ label: 'Belanja iklan Meta', src: 'ADS', val: sp == null ? noData : rp(sp), d: delta(pct(sp, lySum(adsVal(), wa))), foot: winFoot(wa), sp: spark(sparkPts(adsVal(), wa)), go: 'iklan' })}
    ${kpi({ label: 'Ulasan Google', src: 'MAPS', val: r?.n ? `${r.avg.toFixed(2).replace('.', ',')}<span class="k-sub"> ★ · ${fmt(r.n)} ulasan</span>` : noData, d: r?.n ? `<span class="mk-delta ${r.rep / r.n < .5 ? 'down' : 'up'}" title="Ulasan yang sudah dibalas">${r.rep ? Math.round(r.rep / r.n * 100) + "% dibalas" : "belum ada yang dibalas"}</span>` : '', foot: winFoot(wr), go: 'ulasan' })}</div>`;
}

function insights() {
  const L = [], w = wnd('g'), wr = wnd('rv');
  if (wr) { const r = rvStats(rvIn(wr.a, wr.b)); if (r.n) { const p = r.rep / r.n; L.push([p < ATUR.balasTarget / 100 ? 'bad' : 'good', p < ATUR.balasTarget / 100 ? '!' : '✓', (r.rep === 0 ? `Belum ada ulasan Google yang dibalas (${fmt(r.n)} ulasan masuk periode ini).` : r.rep === r.n ? `Semua ${fmt(r.n)} ulasan Google periode ini sudah dibalas.` : `Baru ${fmt(r.rep)} dari ${fmt(r.n)} ulasan Google yang dibalas (${Math.round(p * 100)}%).`), p < .5 ? `${fmt(r.un)} ulasan periode ini perlu dibalas (berteks atau bintang 1–3)${(() => { const t = unrepN(); return t > r.un ? `; total antrean ${fmt(ATUR.umurUlasan)} hari terakhir ${fmt(t)}` : ''; })()}. Balasan ulasan ikut menentukan peringkat di Maps.` : 'Pertahankan: balas ulasan baru maksimal 2 hari.']); } }
  if (w?.hasLy) {
    const rows = D.perfLocs.filter(l => l.status === 'OPEN' && inArea(l.id)).map(l => { const fn = gVal('dir', l.id), c = curSum(fn, w), p = lySum(fn, w); return { l, c, p, d: pct(c, p) }; }).filter(r => r.p >= Math.max(10, w.days) && r.d != null).sort((a, b) => a.d - b.d);
    if (rows.length > 1 && w.days >= 7) { const lo = rows[0], hi = rows.at(-1); if (lo.d < 0) L.push(['bad', '▼', `Klik rute paling turun: ${esc(lo.l.short)} (${lo.d.toFixed(0)}% ${vsLabel()}).`, `${fmt(lo.c)} klik rute, pembanding ${fmt(lo.p)}.`]); if (hi.d > 0) L.push(['good', '▲', `Klik rute paling naik: ${esc(hi.l.short)} (+${hi.d.toFixed(0)}%).`, `${fmt(hi.c)} klik rute, pembanding ${fmt(hi.p)}.`]); }
    const fc = gVal('call'), p = pct(curSum(fc, w), lySum(fc, w)); if (p != null && p < -ATUR.telpTurun) L.push(['bad', '☎', `Klik telepon turun ${Math.abs(p).toFixed(0)}% ${vsLabel()}.`, 'Periksa nomor telepon di profil Google tiap outlet masih aktif dan diangkat.']);
  }
  const wv = wnd('v'); if (wv?.hasLy && wv.days >= 7) { const c = curSum(vVal(), wv), p = pct(c, lySum(vVal(), wv)), pd = w?.hasLy ? pct(curSum(gVal('dir'), w), lySum(gVal('dir'), w)) : null; if (p != null) L.push([p < -ATUR.dilihatAmbang ? 'bad' : p > ATUR.dilihatAmbang ? 'good' : 'info', '⌂', `Kunjungan outlet (transaksi kasir) ${p >= 0 ? 'naik' : 'turun'} ${Math.abs(p).toFixed(0)}% ${vsLabel()}.`, `${fmt(c)} transaksi${pd != null ? ` · klik rute Google ${pd >= 0 ? '+' : ''}${pd.toFixed(0)}%` : ''}. ${pd != null && pd < p - 15 ? 'Klik rute turun lebih dalam dari kunjungan: pelanggan lama datang tanpa Maps, pelanggan baru dari Maps berkurang.' : ''}`]); }
  const bm = brandMonths(); const bl = bm.at(-1);
  if (bl?.lb) { const p = pct(bl.b, bl.lb); L.push([p >= ATUR.merekAmbang ? 'good' : p <= -ATUR.merekAmbang ? 'bad' : 'info', 'G', `Pencarian "Oma Opa" di Google ${monthName(bl.m)}: ${fmt(bl.b)} (${p >= 0 ? '+' : ''}${p.toFixed(1).replace('.', ',')}% vs tahun lalu).`, `Ukuran minat pada merek. ${bl.b + bl.g ? pctTxt(bl.b / (bl.b + bl.g)) : ''} orang yang menemukan outlet memang mencari Oma Opa; sisanya dari pencarian umum seperti "toko roti terdekat".${(() => { const rows = kwOutRows({ ms: [bl.m], lyMs: [kwLyM(bl.m)] }, 'b').filter(r => r.d != null && r.pv >= 100).sort((x, y) => x.d - y.d); if (rows.length < 3) return ''; const up = rows.filter(r => r.d >= 3).length, dn = rows.filter(r => r.d <= -3).length, f = r => `${esc(r.l.short)} ${r.d >= 0 ? '+' : '−'}${Math.abs(r.d).toFixed(0)}%`; return ` Per outlet: ${up} naik, ${dn} turun (terbesar: ${f(rows.at(-1))}; ${f(rows[0])}).`; })()}`]); }
  else { const kw = D.g.keywords || []; if (kw.length) { const tot = sum(kw.map(k => k[1])), br = sum(kw.filter(k => isBrand(k[0])).map(k => k[1])); L.push(['info', 'G', `${Math.round(br / tot * 100)}% pencarian yang menemukan outlet menyebut Oma Opa.`, 'Pencarian umum seperti "toko roti terdekat" masih kecil — ruang untuk pelanggan baru (data 6 bulan terakhir).']); } }
  const wa = wnd('ads');
  if (wa) { const s = regSplit(wa.a, wa.b), t = s.jt + s.diy + s.out; if (t && s.out / t >= ATUR.luarWilayah / 100) L.push([s.out / t >= .5 ? 'bad' : 'info', '⌖', `${pctTxt(s.out / t)} belanja iklan (${rp(s.out)}) tayang di luar Jawa Tengah & DIY.`, 'Orang di luar wilayah outlet hampir tidak bisa datang membeli. Lihat kartu Wilayah iklan di tab Iklan Meta.']); }
  if (D.src.g.l) { const dg = diagRows().rows.filter(r => r.cls[0] !== 'new'), cd = dg.filter(r => r.cvD != null && r.cvD <= -.1).length; if (dg.length >= 5 && cd / dg.length >= .5) L.push(['bad', '⌕', `${cd} dari ${dg.length} outlet terbanding makin jarang diklik rutenya (90 hari terakhir).`, `${outletCoverTxt()}. Lihat Diagnosa klik rute di tab Google Maps untuk saran per outlet.`]); }
  if (wa) { const ms = new Set(dates(wa.a, wa.b).map(d => d.slice(0, 7))), camps = (D.m.ads?.campaigns || []).filter(c => ms.has(c.m)), spd = sum(camps.map(c => c.spend)), aw = sum(camps.filter(c => /AWARENESS|REACH/.test(c.obj)).map(c => c.spend)); if (spd > 0) L.push([aw / spd > .6 ? 'bad' : 'info', 'Rp', `${Math.round(aw / spd * 100)}% belanja iklan bertujuan Awareness.`, 'Awareness membeli jangkauan murah, tapi jarang mendorong kunjungan. Traffic ke Google Maps/WhatsApp lebih dekat ke penjualan.']); }
  const wi = wnd('ig'); if (D.ig && wi) { const best = D.ig.posts.filter(p => p.d >= wi.a && p.d <= wi.b).sort((x, y) => y.reach - x.reach)[0]; if (best) L.push(['good', '★', `Postingan terbaik: ${fmt(best.reach)} jangkauan.`, `${esc(best.cap.slice(0, 90))}${best.cap.length > 90 ? '…' : ''}`]); }
  return L;
}
// Sorotan gabungan (owner 15 Des): satu daftar, dipisah "Perlu perhatian" vs "Berjalan baik".
function sorotanCard() {
  const seen = new Set(), all = [...insights(), ...analisa().L].filter(x => { const k = x[2].replace(/<[^>]+>/g, '').slice(0, 40); if (seen.has(k)) return false; seen.add(k); return true; });
  const li = (arr, click) => `<ul class="mk-insights${click ? ' so-click' : ''}">${arr.map(([c, ic, t, s]) => `<li${click ? ` data-att="${esc(attKey(t))}" role="link" tabindex="0"` : ''}><span class="ic ${c === 'warn' ? 'bad' : c}">${ic}</span><div>${t}${s && !click ? `<small>${s}</small>` : ''}</div>${click ? '<span class="pp-chev">›</span>' : ''}</li>`).join('')}</ul>`;
  const bad = all.filter(x => x[0] === 'bad' || x[0] === 'warn'), good = all.filter(x => x[0] === 'good'), info = all.filter(x => x[0] === 'info');
  return `<article class="mk-card"><div class="mk-card-head"><div><h2>Sorotan</h2><p>${esc(periodLabel())} · dihitung otomatis dari semua sumber</p></div></div>
    ${all.length ? `<div class="so-grid"><section><h3 class="an-h so-bad">Perlu perhatian <small>${fmt(bad.length)} hal</small></h3>${bad.length ? li(bad, true) + '<button type="button" class="mk-quiet so-all" data-tab="perhatian">Lihat semua dengan grafik →</button>' : '<p class="mk-empty">Tidak ada yang mengkhawatirkan.</p>'}</section>
    <section><h3 class="an-h so-good">Berjalan baik & catatan</h3>${good.length || info.length ? li([...good, ...info]) : '<p class="mk-empty">—</p>'}</section></div>` : '<p class="mk-empty">Belum ada sorotan untuk periode ini.</p>'}</article>`;
}

// ---------- Tab Perlu perhatian (owner 15 Des): tiap hal → visual → klik visual membuka rinciannya ----------
const SRC = { maps: ['Google Maps', '#1f8a57'], ulasan: ['Ulasan Google', '#1f8a57'], ig: ['Instagram', '#c2417f'], iklan: ['Iklan Meta', '#2f6fd6'], ringkasan: ['Umum', '#244c78'] };
const attKey = t => t.replace(/<[^>]+>/g, '').slice(0, 40);
const SEV = { bad: 'Penting', warn: 'Perlu dicek' };
function ms12() { const ms = []; let m = D.until.slice(0, 7); for (let i = 0; i < 12; i++) { ms.unshift(m); m = prevMonth(m); } return ms; }
function vizTrend(name, id) {
  const x = RAPOR().flatMap(g => g[2]).find(r => r.n === name); if (!x) return '';
  const ms = ms12(), bm = Object.fromEntries(brandMonths().map(r => [r.m, r])), pts = trendData(x, ms, bm); if (!pts.some(p => p.v)) return '';
  return `<div class="pp-trend"><div class="pp-vh">${esc(name)} · 12 bulan <span class="pp-leg"><i class="tr-up"></i>lebih baik <i class="tr-dn"></i>lebih buruk <i class="ly"></i>tahun lalu</span></div>${miniBars(id, pts, x)}<div class="tr-axis"><span>${mLabel(ms[0] + '-01')}</span><span>${mLabel(ms.at(-1) + '-01')}</span></div></div>`;
}
// Batang horizontal: rows [{n, v, txt}], nilai negatif = merah muda, positif = hijau (untuk % perubahan).
function vizBars(title, rows) {
  if (!rows.length) return ''; const mx = Math.max(...rows.map(r => Math.abs(r.v)), 1e-9), div = rows.some(r => r.v < 0) && rows.some(r => r.v > 0);
  return `<div class="pp-bars"><div class="pp-vh">${title}</div>${rows.map(r => { const w = Math.abs(r.v) / mx * (div ? 50 : 100); return `<div class="pp-br"><span class="pp-bn">${esc(r.n)}</span><span class="pp-bt${div ? ' div' : ''}"><i class="${r.cls || (r.v < 0 ? 'dn' : 'up')}" style="width:${w.toFixed(1)}%;${div ? (r.v < 0 ? `right:50%` : `left:50%`) : 'left:0'}"></i></span><b>${r.txt}</b></div>`; }).join('')}</div>`;
}
// Bar 100% bertumpuk: parts [{n, v, cls}]
function vizSplit(title, parts, f = fmt) {
  const t = sum(parts.map(p => p.v)); if (!t) return '';
  return `<div class="pp-split"><div class="pp-vh">${title}</div><div class="pp-sbar">${parts.filter(p => p.v > 0).map(p => `<i class="${p.cls}" style="flex:${p.v}" title="${esc(p.n)}"></i>`).join('')}</div><div class="pp-sleg">${parts.map(p => `<span><i class="${p.cls}"></i>${esc(p.n)} <b>${f(p.v)}</b> <small>${Math.round(p.v / t * 100)}%</small></span>`).join('')}</div></div>`;
}
function vizCmp(title, a, b, f, la = 'Periode ini', lb = cmpName()) {
  if (a == null || b == null) return ''; const mx = Math.max(a, b, 1e-9);
  return `<div class="pp-bars"><div class="pp-vh">${title}</div><div class="pp-br"><span class="pp-bn">${esc(la)}</span><span class="pp-bt"><i class="${a < b ? 'dn' : 'up'}" style="width:${(a / mx * 100).toFixed(1)}%;left:0"></i></span><b>${f(a)}</b></div><div class="pp-br"><span class="pp-bn">${esc(lb)}</span><span class="pp-bt"><i class="ly" style="width:${(b / mx * 100).toFixed(1)}%;left:0"></i></span><b>${f(b)}</b></div></div>`;
}
// Jenis hal → sumber, tujuan klik, visual, saran. Dicocokkan dari judul Sorotan (insights/analisa).
const ATT_KINDS = [
  [/ulasan Google (yang )?dibalas|ulasan Google periode ini sudah dibalas/, () => { const wr = wnd('rv'), r = wr ? rvStats(rvIn(wr.a, wr.b)) : null; return { src: 'ulasan', go: 'ulasan', card: 'rev', viz: (r ? vizSplit('Ulasan periode ini', [{ n: 'Sudah dibalas', v: r.rep, cls: 'up' }, { n: 'Belum dibalas', v: r.n - r.rep, cls: 'dn' }]) : '') + vizTrend('Dibalas', 'pa1'), tip: 'Balas ulasan baru maksimal 2 hari, utamakan bintang 1–3. Draf balasan bisa dibuat di sub-tab Ulasan.' }; }],
  [/Klik rute paling turun/, () => { const w = wnd('g'); const rows = D.perfLocs.filter(l => l.status === 'OPEN' && inArea(l.id)).map(l => { const fn = gVal('dir', l.id), c = curSum(fn, w), p = lySum(fn, w); return { l, c, p, d: pct(c, p) }; }).filter(r => r.p >= Math.max(10, w.days) && r.d != null).sort((a, b) => a.d - b.d).slice(0, 6); return { src: 'maps', go: 'maps', card: 'outlets', viz: vizBars(`Klik rute ${esc(vsLabel())} · 6 outlet paling turun`, rows.map(r => ({ n: r.l.short, v: r.d, txt: `${r.d >= 0 ? '+' : ''}${r.d.toFixed(0)}%` }))), tip: 'Cek foto, jam buka, dan posisi pin outlet di Google. Outlet yang pin-nya meleset atau jamnya salah biasanya turun klik rutenya.' }; }],
  [/Klik telepon turun/, () => { const w = wnd('g'), fc = gVal('call'); return { src: 'maps', go: 'maps', card: 'ix', viz: vizCmp('Klik telepon', curSum(fc, w), lySum(fc, w), fmt), tip: 'Pastikan nomor telepon di profil Google tiap outlet aktif dan diangkat saat jam buka.' }; }],
  [/Kunjungan outlet \(transaksi kasir\)/, () => { const wv = wnd('v'); return { src: 'maps', go: 'maps', card: 'outlets', viz: vizCmp('Transaksi kasir', curSum(vVal(), wv), lySum(vVal(), wv), fmt) + vizTrend('Kunjungan (transaksi kasir)', 'pa2'), tip: 'Bandingkan dengan klik rute: bila keduanya turun, masalahnya di minat/penemuan; bila hanya transaksi yang turun, cek stok & layanan outlet.' }; }],
  [/Pencarian "Oma Opa" di Google/, () => ({ src: 'maps', go: 'cari', card: 'brand', viz: vizTrend('Pencarian "Oma Opa"', 'pa3'), tip: 'Minat pada merek dibangun lewat konten & promo yang menyebut nama Oma Opa. Pantau setelah ada kampanye baru.' })],
  [/tayang di luar Jawa Tengah/, () => { const wa = wnd('ads'), s = regSplit(wa.a, wa.b); return { src: 'iklan', go: 'iklan', card: 'region', viz: vizSplit('Belanja iklan per wilayah', [{ n: 'Jawa Tengah', v: s.jt, cls: 'up' }, { n: 'DIY', v: s.diy, cls: 'up2' }, { n: 'Luar wilayah', v: s.out, cls: 'dn' }], rp), tip: 'Batasi target lokasi iklan ke radius outlet (mis. 10–15 km) di Meta Ads Manager.' }; }],
  [/outlet terbanding makin jarang diklik/, () => { const dg = diagRows().rows.filter(r => r.cls[0] !== 'new'), cd = dg.filter(r => r.cvD != null && r.cvD <= -.1).length; return { src: 'maps', go: 'maps', card: 'diag', viz: vizSplit('Outlet terbanding (90 hari)', [{ n: 'Makin jarang diklik', v: cd, cls: 'dn' }, { n: 'Stabil / naik', v: dg.length - cd, cls: 'up' }]), tip: 'Buka Diagnosa klik rute: tiap outlet punya saran (foto, ulasan, jam buka, posting Google).' }; }],
  [/bertujuan Awareness/, () => { const wa = wnd('ads'), ms = new Set(dates(wa.a, wa.b).map(d => d.slice(0, 7))), camps = (D.m.ads?.campaigns || []).filter(c => ms.has(c.m)), aw = sum(camps.filter(c => /AWARENESS|REACH/.test(c.obj)).map(c => c.spend)), all = sum(camps.map(c => c.spend)); return { src: 'iklan', go: 'iklan', card: 'camp', viz: vizSplit('Belanja iklan per tujuan', [{ n: 'Awareness / jangkauan', v: aw, cls: 'dn' }, { n: 'Tujuan lain (klik, pesan, dll.)', v: all - aw, cls: 'up' }], rp), tip: 'Untuk mendatangkan pembeli, gunakan tujuan Traffic/Messages dengan ajakan ke outlet atau WhatsApp.' }; }],
  [/^Jangkauan Instagram (naik|turun)/, () => { const wi = wnd('ig'); return { src: 'ig', go: 'ig', viz: vizCmp('Jangkauan Instagram', curSum(igVal, wi), lySum(igVal, wi), compact) + vizTrend('Jangkauan', 'pa4'), tip: 'Jangkauan naik-turun mengikuti iklan. Konsistenkan posting (Reels 3–4×/minggu) agar jangkauan organik tidak jatuh saat iklan berhenti.' }; }],
  [/jangkauan per postingan/, () => { const wi = wnd('ig'), cur = D.ig.posts.filter(x => x.d >= wi.a && x.d <= wi.b), prev3 = D.ig.posts.filter(x => x.d >= addDays(wi.a, -90) && x.d < wi.a); return { src: 'ig', go: 'ig', card: 'posts', viz: vizCmp('Rata-rata jangkauan per postingan', sum(cur.map(x => x.reach)) / Math.max(1, cur.length), sum(prev3.map(x => x.reach)) / Math.max(1, prev3.length), compact, 'Periode ini', '3 bulan sebelumnya') + vizTrend('Postingan', 'pa5'), tip: 'Lihat Konten winning di tab Instagram: tiru format & topik yang jangkauannya tinggi.' }; }],
  [/^Iklan .*:/, () => ({ src: 'iklan', go: 'iklan', card: 'ads', viz: vizTrend('Rp per klik', 'pa6') + vizTrend('Klik link', 'pa7'), tip: 'Matikan materi iklan dengan biaya per klik jauh di atas rata-rata; alihkan anggaran ke materi yang paling murah per klik.' })],
  [/makin sering dilihat di Google/, () => { const wg = wnd('g'), iv = pct(curSum(gVal('imp'), wg), lySum(gVal('imp'), wg)), dv = pct(curSum(gVal('dir'), wg), lySum(gVal('dir'), wg)); return { src: 'maps', go: 'maps', card: 'outlets', viz: vizBars(`Perubahan ${esc(vsLabel())}`, [{ n: 'Dilihat di Google', v: iv, txt: `${iv >= 0 ? '+' : ''}${iv.toFixed(0)}%` }, { n: 'Klik rute', v: dv, txt: `${dv >= 0 ? '+' : ''}${dv.toFixed(0)}%` }]) + vizTrend('Klik rute', 'pa8'), tip: 'Banyak dilihat tapi sedikit diklik rutenya: perbaiki foto utama, rating, dan jam buka supaya orang tertarik datang.' }; }],
];
function attList() {
  const seen = new Set();
  return [...insights(), ...analisa().L].filter(x => { const k = attKey(x[2]); if (seen.has(k)) return false; seen.add(k); return true; })
    .filter(x => x[0] === 'bad' || x[0] === 'warn').map(x => { const t = x[2].replace(/<[^>]+>/g, ''), kd = ATT_KINDS.find(([re]) => re.test(t)); return { c: x[0], ic: x[1], t: x[2], s: x[3], key: attKey(x[2]), kd: kd?.[1] }; })
    .filter(a => { if (!a.kd) return true; try { a.m = a.kd(); } catch { a.m = null; } return !a.m || canTab(a.m.go); })
    .sort((a, b) => (a.c === 'bad' ? 0 : 1) - (b.c === 'bad' ? 0 : 1));
}
// Hitungan berat (temuan, analisa, daftar perhatian) disimpan per filter + versi data — owner 16 Des: web terasa lambat.
const memoF = fn => { let k0 = null, d0 = null, v0; return function () { const k = JSON.stringify(pickF()) + '|' + (S.anOpen || '') + '|' + (S.winBy || ''); if (k !== k0 || d0 !== D) { v0 = fn(); k0 = k; d0 = D; } return v0; }; };
insights = memoF(insights); analisa = memoF(analisa); attList = memoF(attList);
let attCache = null;
function attCount() {
  const f = S.tab === 'perhatian' ? pickF() : (S.tf.perhatian || filterDefaults()), key = JSON.stringify(f) + D.updatedAt + (ME?.uid || '');
  if (attCache?.key === key) return attCache.n;
  const old = pickF(); Object.assign(S, f); let n = 0; try { n = attList().length; } catch { n = 0; } finally { Object.assign(S, old); }
  attCache = { key, n }; return n;
}
function attDetail(a, inline) {
  const m = a.m, src = SRC[m?.src || 'ringkasan'];
  const viz = m?.viz ? `<div class="pp-viz" role="link" tabindex="0" data-go="${m.go}"${m.card ? ` data-gocard="${m.card}"` : ''} title="Buka rinciannya di ${esc(SRC[m.go]?.[0] || src[0])}">${m.viz}<span class="pp-open">Klik grafik untuk membuka rincian di ${esc(SRC[m.go]?.[0] || src[0])} →</span></div>` : '';
  return `<div class="pp-detail${inline ? ' pp-inline' : ' pp-side'}" style="--sc:${src[1]}"><div class="pp-dtop"><span class="pp-src"><i></i>${src[0]}</span><span class="pp-sev ${a.c}">${SEV[a.c]}</span></div>
    <h3>${a.t}</h3>${a.s ? `<p class="pp-sub">${a.s}</p>` : ''}${viz}${m?.tip ? `<div class="pp-tip"><b>Saran</b>${esc(m.tip)}</div>` : ''}
    ${!viz && m?.go ? `<button type="button" class="mk-quiet" data-go="${m.go}">Buka ${esc(SRC[m.go][0])} →</button>` : ''}</div>`;
}
function vPerhatian(el) {
  S._tr = {}; const L = attList(), cnt = {}; L.forEach(a => { const s = a.m?.src || 'ringkasan'; cnt[s] = (cnt[s] || 0) + 1; });
  if (!L.length) { el.innerHTML = `<article class="mk-card pp-empty"><div class="pp-ok">✓</div><h2>Tidak ada yang perlu perhatian</h2><p>${esc(periodLabel())} · semua ukuran di Google, Instagram, dan iklan dalam batas wajar.</p></article>`; return; }
  const sel = L.find(a => a.key === S.attSel) || L[0], nb = L.filter(a => a.c === 'bad').length;
  el.innerHTML = `<div class="pp-head"><div><h2>${fmt(L.length)} hal perlu perhatian</h2><p>${esc(periodLabel())} · ${nb ? `${fmt(nb)} penting` : ''}${nb && L.length - nb ? ' · ' : ''}${L.length - nb ? `${fmt(L.length - nb)} perlu dicek` : ''} · klik salah satu untuk melihat grafiknya</p></div>
    <div class="pp-chips">${Object.entries(cnt).map(([s, n]) => `<span style="--sc:${SRC[s][1]}"><i></i>${SRC[s][0]} <b>${n}</b></span>`).join('')}</div></div>
    <div class="pp-wrap"><ol class="pp-list">${L.map((a, i) => { const src = SRC[a.m?.src || 'ringkasan'], on = a === sel; return `<li class="${on ? 'on' : ''}" style="--sc:${src[1]}"><button type="button" class="pp-item ${a.c}" data-att="${esc(a.key)}" aria-expanded="${on}"><span class="pp-ic">${a.ic}</span><span class="pp-txt"><small><i></i>${src[0]} · ${SEV[a.c]}</small>${a.t}</span><span class="pp-chev">›</span></button>${on ? attDetail(a, true) : ''}</li>`; }).join('')}</ol>
    ${attDetail(sel, false)}</div>`;
  bindTrend(el);
}

function vRingkasan(el) {
  el.innerHTML = kpiBlock() + trendSection() + sorotanCard();
  bindTrend(el);
}
// ---------- Rapor bulanan (owner 15 Des): progress marketing bulan ke bulan, semua sumber, Δ tanggal sama tahun lalu ----------
function srcWin(k, m) { const s = D.src[k]; if (!s?.l || !s?.f) return null; const a0 = m + '-01', b0 = monthEnd(m), a = a0 < s.f ? s.f : a0, b = b0 > s.l ? s.l : b0; return a <= b ? { a, b, part: b < b0 } : null; }
function srcLy(k, w) { const s = D.src[k], a = yearBack(w.a), b = yearBack(w.b); return a >= s.f ? { a, b } : null; }
const igPosts = (a, b) => (D.ig?.posts || []).filter(p => p.d >= a && p.d <= b);
const RAPOR = () => {
  const G = [['Google Maps', 'maps', [
      { n: 'Dilihat di Google', k: 'g', v: (a, b) => sumWin(gVal('imp'), a, b), f: compact },
      { n: 'Interaksi', k: 'g', v: (a, b) => sumWin(gVal('inter'), a, b), f: fmt, t: 'klik rute + telepon + klik menu + klik situs + chat + booking' },
      { n: 'Klik rute', k: 'g', v: (a, b) => sumWin(gVal('dir'), a, b), f: fmt },
    ]], ['Pencarian Google', 'cari', [
      { n: 'Pencarian "Oma Opa"', k: 'kw', kk: 'b', f: fmt, t: 'orang yang mencari nama Oma Opa di Google (bulan penuh; Google mengirim setelah bulan selesai)' },
      ...(kwV2() ? [{ n: 'Pencarian Malmil', k: 'kw', kk: 'ml', f: fmt, t: 'kata kunci yang mengandung "malmil"' }, { n: 'Pencarian Ogura', k: 'kw', kk: 'og', f: fmt, t: 'kata kunci yang mengandung "ogura"' }] : []),
      { n: 'Semua pencarian', k: 'kw', kk: 't', f: fmt, t: 'semua kata kunci yang menampilkan outlet, termasuk pencarian umum' }]]];
  if (D.g.visits?.last) G.push(['Outlet', 'maps', [{ n: 'Kunjungan (transaksi kasir)', k: 'v', v: (a, b) => sumWin(vVal(), a, b), f: fmt }]]);
  if (D.ig) G.push(['Instagram', 'ig', [
      { n: 'Jangkauan', k: 'ig', v: (a, b) => sumWin(igVal, a, b), f: compact },
      { n: 'Postingan', k: 'ig', v: (a, b) => igPosts(a, b).length, f: fmt },
      { n: 'ER rata-rata', k: 'ig', v: (a, b) => { const P = igPosts(a, b), r = sum(P.map(x => x.reach)); return r ? sum(P.map(inter)) / r : null; }, f: pc1, dk: 'pp', t: 'interaksi ÷ jangkauan postingan bulan itu' }]]);
  if (D.m.ads) G.push(['Iklan Meta', 'iklan', [
      { n: 'Belanja iklan', k: 'ads', v: (a, b) => sumWin(adsVal(), a, b), f: rp },
      { n: 'Klik link', k: 'ads', v: (a, b) => sumWin(adsVal('link'), a, b), f: fmt },
      { n: 'Rp per klik', k: 'ads', v: (a, b) => { const l = sumWin(adsVal('link'), a, b); return l ? sumWin(adsVal(), a, b) / l : null; }, f: rp, inv: true }]]);
  G.push(['Ulasan Google', 'ulasan', [
      { n: 'Ulasan masuk', k: 'rv', v: (a, b) => rvIn(a, b).length, f: fmt },
      { n: 'Rating rata-rata', k: 'rv', v: (a, b) => { const r = rvIn(a, b); return r.length ? sum(r.map(x => x.s)) / r.length : null; }, f: v => v.toFixed(2).replace('.', ',') + ' ★', dk: 'abs' },
      { n: 'Dibalas', k: 'rv', v: (a, b) => { const r = rvIn(a, b); return r.length ? r.filter(isRep).length / r.length : null; }, f: v => pctTxt(v), dk: 'pp' }]]);
  return G;
};
function dChip(c, p, dk, inv) {
  if (c == null || p == null || (!dk && !p)) return '';
  if (!dk) return delta(pct(c, p), 'vs tanggal sama tahun lalu', inv);
  const d = c - p, sh = dk === 'pp' ? d * 100 : d, up = sh >= (dk === 'pp' ? .1 : .01), dn = sh <= -(dk === 'pp' ? .1 : .01), good = inv ? dn : up, bad = inv ? up : dn;
  return `<span class="mk-delta ${good ? 'up' : bad ? 'down' : 'flat'}" title="vs tanggal sama tahun lalu">${up ? '▲' : dn ? '▼' : '•'} ${dk === 'pp' ? Math.abs(sh).toFixed(1).replace('.', ',') + ' poin' : Math.abs(sh).toFixed(2).replace('.', ',')}</span>`;
}
// Tren bulanan sebagai grafik kecil per ukuran (owner 15 Des: tabel rapor kurang enak dilihat).
// Batang = bulan itu, garis abu = bulan yang sama tahun lalu (tanggal sama), batang pucat = bulan berjalan.
function trendData(x, ms, bm) {
  return ms.map(mm => {
    if (x.k === 'kw') { const r = kwSum(mm), l = kwSum(kwLyM(mm)), kk = x.kk || 'b'; return { m: mm, v: r ? r[kk] : null, ly: l ? l[kk] : null }; }
    const w = srcWin(x.k, mm); if (!w) return { m: mm, v: null, ly: null };
    const v = x.v(w.a, w.b), l = srcLy(x.k, w);
    return { m: mm, v, ly: l ? x.v(l.a, l.b) : null, part: w.part, a: w.a, b: w.b };
  });
}
function miniBars(id, pts, x) {
  const W = 240, H = 64, n = pts.length, gap = 3, bw = (W - gap * (n - 1)) / n;
  const max = Math.max(...pts.map(p => Math.max(p.v || 0, p.ly || 0)), 1e-9), y = v => H - 2 - (H - 6) * (v / max);
  let g = `<line x1="0" x2="${W}" y1="${H - 1.5}" y2="${H - 1.5}" stroke="var(--line)"/>`;
  pts.forEach((p, i) => {
    const x0 = i * (bw + gap);
    // Warna (owner 15 Des): hijau lembut = lebih baik dari tahun lalu, merah muda lembut = lebih buruk, abu-biru = belum ada pembanding.
    const tone = p.v == null || p.ly == null || !p.ly ? 'tr-n' : Math.abs(p.v / p.ly - 1) < .005 ? 'tr-n' : ((p.v > p.ly) !== !!x.inv ? 'tr-up' : 'tr-dn');
    if (p.v) { const y0 = y(p.v), h = H - 2 - y0, r = Math.min(3, bw / 2, h); g += `<path class="${tone}${p.part ? ' tr-part' : ''}" d="M${x0},${H - 2}V${y0 + r}q0,-${r} ${r},-${r}H${x0 + bw - r}q${r},0 ${r},${r}V${H - 2}Z"/>`; }
    if (p.ly != null && p.ly > 0) { const yl = y(p.ly); g += `<line class="tr-ly" x1="${x0 - 1}" x2="${x0 + bw + 1}" y1="${yl}" y2="${yl}"/>`; }
    g += `<rect data-i="${i}" x="${x0 - gap / 2}" y="0" width="${bw + gap}" height="${H}" fill="transparent"/>`;
  });
  S._tr = S._tr || {}; S._tr[id] = pts.map(p => `<b>${monthName(p.m)}${p.part ? ` (s.d. ${dLabel(p.b)})` : ''}</b><div class="t-row"><span>${esc(x.n)}</span><b>${p.v == null ? '—' : x.f(p.v)}</b></div>${p.ly != null ? `<div class="t-row"><span>Tahun lalu${p.part ? ' (tgl sama)' : ''}</span><b>${x.f(p.ly)}</b></div>` : ''}${p.v != null && p.ly != null ? `<div class="t-row"><span>Perubahan</span>${dChip(p.v, p.ly, x.dk, x.inv) || '—'}</div>` : ''}`);
  return `<svg class="tr-svg" data-tr="${id}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(x.n)} per bulan">${g}</svg>`;
}
function trendTile(x, ms, bm, id) {
  const pts = trendData(x, ms, bm), full = pts.filter(p => p.v != null && !p.part), last = full.at(-1), run = pts.at(-1);
  if (!pts.some(p => p.v)) return '';
  const runTxt = run.part && run.v != null ? `${MON[+run.m.slice(5) - 1]} berjalan: ${x.f(run.v)}` : '';
  return `<article class="mk-card tr-tile"${x.t ? ` title="${esc(x.t)}"` : ''}><div class="tr-top"><span class="k-label">${x.n}</span>${last ? dChip(last.v, last.ly, x.dk, x.inv) : ''}</div>
    <div class="tr-val">${last ? x.f(last.v) : '—'}<small>${last ? monthName(last.m) : ''}</small></div>
    ${miniBars(id, pts, x)}<div class="tr-axis"><span>${mLabel(ms[0] + '-01')}</span><span class="tr-run">${runTxt}</span><span>${mLabel(ms.at(-1) + '-01')}</span></div></article>`;
}
function trendSection() {
  const end = D.until.slice(0, 7), ms = []; let m = end; for (let i = 0; i < 12; i++) { ms.unshift(m); m = prevMonth(m); }
  const bm = Object.fromEntries(brandMonths().map(r => [r.m, r])); S._tr = {}; let k = 0;
  const groups = RAPOR().filter(([, go]) => canTab(go));
  // Outlet (kunjungan kasir) digabung ke kelompok Google Maps supaya alurnya terbaca: dilihat → klik → datang.
  const gm = groups.find(g => g[0] === 'Google Maps'), out = groups.find(g => g[0] === 'Outlet');
  if (gm && out) { gm[0] = 'Google Maps & outlet'; gm[2] = [...gm[2], ...out[2]]; groups.splice(groups.indexOf(out), 1); }
  const body = groups.map(([g, go, rows]) => { const t = rows.map(x => trendTile(x, ms, bm, 't' + k++)).join(''); return t ? `<div class="tr-group"><div class="tr-ghead"><h3>${g}</h3><button type="button" class="mk-quiet" data-go="${go}">Buka tab →</button></div><div class="tr-grid" style="--n:${Math.min(5, rows.length)}">${t}</div></div>` : ''; }).join('');
  const lag = [['g', 'Google'], ['ig', 'Instagram'], ['ads', 'iklan'], ['v', 'kasir']].filter(([kk]) => D.src[kk]?.l).map(([kk, n]) => `${n} s.d. ${dLabel(D.src[kk].l)}`).join(', ');
  return `<section class="tr-sec" data-card="tren"><div class="tr-head"><div><h2>Tren 12 bulan</h2><p>${esc(scopeLabel())} untuk Google, outlet & ulasan · Instagram & iklan semua akun · angka besar = bulan lengkap terakhir, dibanding bulan yang sama tahun lalu${(S.cmp || 'ly') !== 'ly' ? ' · bagian ini selalu vs tahun lalu, tidak ikut pilihan Bandingkan' : ''}</p></div>
    <div class="mk-legend tr-leg"><span><i class="box tr-up"></i>Lebih baik dari tahun lalu</span><span><i class="box tr-dn"></i>Lebih buruk</span><span><i class="box tr-n"></i>Belum ada pembanding</span><span><i class="tr-lyk"></i>Tahun lalu</span></div></div>
    ${body}<p class="mk-note">Arahkan kursor (atau ketuk) batang untuk angka per bulan. Bulan berjalan belum lengkap: ${lag}.</p></section>`;
}
function bindTrend(el) {
  el.querySelectorAll('.tr-svg').forEach(svg => {
    const tips = S._tr?.[svg.dataset.tr]; if (!tips) return;
    svg.addEventListener('pointermove', e => { const i = e.target.dataset?.i; if (i == null) return hideTip(); showTip(e, tips[i]); });
    svg.addEventListener('pointerleave', hideTip);
  });
}
const sec = (t, sub) => `<h3 class="mk-sec"><span>${t}</span>${sub ? `<small>${sub}</small>` : ''}</h3>`;

// ---- Google Maps ----
const MM = { imp: 'Dilihat', inter: 'Interaksi', dir: 'Klik rute', vis: 'Kunjungan', call: 'Telepon', web: 'Klik website' };
const mmVal = (k, loc) => k === 'vis' ? vVal(loc) : gVal(k, loc);
// Jendela Google dipotong ke hari terakhir data kasir, supaya Google & kunjungan selalu bertanggal sama.
function visWin(w) {
  const L = D.g.visits?.last; if (!w || !L || L < w.a) return null; if (L >= w.b) return w;
  return { ...w, b: L, days: daysBetween(w.a, L) + 1, pb: w.hasLy ? (w.shift(L) || w.pb) : w.pb, clip: true };
}
// Corong Google -> outlet pada tanggal yang sama (data Google tertinggal ±3 hari, jadi ikut jendela Google).
function funnelCard(w) {
  if (!D.g.visits?.last) return '';
  const ww = visWin(w); if (!ww) return '';
  const val = fn => [curSum(fn, ww), lySum(fn, ww)], [imp, impP] = val(gVal('imp')), [dir, dirP] = val(gVal('dir')), [vis, visP] = val(vVal());
  if (!vis) return '';
  const step = (lab, v, p, sub) => `<div class="fn-step"><span>${lab}</span><b>${compact(v)}</b>${delta(pct(v, p))}<small>${sub}</small></div>`;
  return `<article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Dari Google ke outlet</h2><p>${esc(scopeLabel())} · ${rangeText(ww.a, ww.b)} · tanggal sama untuk ketiga angka</p></div></div>
    <div class="fn-row">${step('Dilihat di Google', imp, impP, 'Penelusuran + Maps')}<i class="fn-arr">→</i>${step('Klik rute', dir, dirP, imp ? `${(dir / imp * 100).toFixed(1).replace('.', ',')}% dari yang melihat` : '')}<i class="fn-arr">→</i>${step('Kunjungan outlet', vis, visP, `transaksi kasir · ${dir ? fmt(Math.round(dir / vis * 100)) + ' klik rute per 100 kunjungan' : ''}`)}</div>
    <p class="mk-note">Google tidak memberi jumlah orang yang benar-benar datang. Kunjungan = jumlah transaksi kasir (ESB) di outlet: orang yang datang dan membeli (nota dengan dua cara bayar terhitung dua). Data kasir s.d. ${dLabelY(D.g.visits.last)}.</p></article>`;
}
// Lipatan rincian (owner 15 Des): tab dibuka dengan ringkasan dulu, rincian panjang baru tampil bila diklik.
const FOLD_OF = { outlets: 'outlets', diag: 'diag', ix: 'months', brand: 'months', kw: 'kw', posts: 'posts', demo: 'igdemo', camp: 'camp', ads: 'adlist', region: 'target', adsdemo: 'target', adstxt: 'adstx' };
function fold(id, title, sub, html) {
  const open = !!S.fold?.[id];
  return `<section class="mk-fold${open ? ' open' : ''}"><button type="button" class="mk-fold-h" data-fold="${id}" aria-expanded="${open}"><span><b>${title}</b><small>${sub}</small></span><span class="mk-fold-c">${open ? 'Tutup' : 'Lihat'}<i>▾</i></span></button>${open ? `<div class="mk-fold-b">${typeof html === 'function' ? html() : html}</div>` : ''}</section>`;
}
document.addEventListener('click', e => { const f = e.target.closest('[data-fold]'); if (!f || !D) return; S.fold = S.fold || {}; S.fold[f.dataset.fold] = !S.fold[f.dataset.fold]; render(); });
// Kartu angka bisa diklik → langsung ke rinciannya di tab yang sama (owner 16 Des).
// Dibalas → daftar "Perlu dibalas", ulasan pertama yang belum dibalas langsung dibuka kotak balasnya.
const KTO = {
  'rv:all': () => { Object.assign(S, { revView: 'all', revSort: '', revLoc: '' }); S.pg.rev = 0; return '[data-card="rev"]'; },
  'rv:low': () => { Object.assign(S, { revView: 'low', revSort: '', revLoc: '' }); S.pg.rev = 0; return '[data-card="rev"]'; },
  // ulasan belum dibalas di periode kartu ini (bintang 1–3 dulu, lalu terbaru) → tampilkan di daftar periode, disaring ke outletnya
  'rv:reply': () => { const w = wnd('rv'), t = w && rvIn(w.a, w.b).filter(needsReply).sort((a, b) => (a.s <= 3 ? 0 : 1) - (b.s <= 3 ? 0 : 1) || b.d.localeCompare(a.d))[0];
    if (!t?.rid) { Object.assign(S, { revView: 'reply', revSort: '', revLoc: '' }); S.pg.rev = 0; return '[data-card="rev"] .rq-list .mk-review'; }
    Object.assign(S, { revView: 'all', revSort: 'baru', revLoc: t.loc, rOpen: t.rid, rConfirm: null }); S.pg.rev = 0; return `[data-rvid="${CSS.escape(t.rid)}"]`; },
  'ig:chart': () => '#c-igr', 'ig:posts': () => { (S.fold ||= {}).posts = true; return '[data-card="posts"]'; },
  'ads:chart': () => document.querySelector('#c-ads') ? '#c-ads' : KTO['ads:camp'](), 'ads:camp': () => { (S.fold ||= {}).camp = true; return '[data-card="camp"]'; },
  'ak:isu': () => document.querySelector('.ak-isu .ia-sor') ? '.ak-isu .ia-sor' : '.ak-grid', 'ak:list': () => '.ak-grid',
};
function kpiJump(key) {
  const sel = KTO[key]?.(); if (!sel) return; render();
  let t = document.querySelector('#mk-view ' + sel);
  for (let i = 0; !t && key === 'rv:reply' && sel.startsWith('[data-rvid') && i < 20; i++) { S.pg.rev = (S.pg.rev || 0) + 1; render(); t = document.querySelector('#mk-view ' + sel); }   // ulasan ada di halaman berikutnya
  if (key === 'rv:reply' && t && !sel.startsWith('[data-rvid')) { const b = t.querySelector('[data-rbtn]'); if (b) { S.rOpen = b.dataset.rbtn; S.rConfirm = null; render(); t = document.querySelector(`#mk-view [data-rvid="${CSS.escape(b.dataset.rbtn)}"]`) || document.querySelector('#mk-view ' + sel); } }
  if (!t) return; t = t.closest('.mk-card, .mk-review, .ak-grid') || t;
  const ke = () => { if (t.isConnected) scrollTo({ top: t.getBoundingClientRect().top + scrollY - 96 }); }; ke(); setTimeout(ke, 120); setTimeout(ke, 450);   // grafik di atasnya baru tergambar sesudah render
  t.classList.add('pp-flash'); setTimeout(() => t.classList.remove('pp-flash'), 1800);
}
document.addEventListener('click', e => { if (!D) return; const k = e.target.closest('[data-kto]'); if (k) kpiJump(k.dataset.kto); });
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.mk-kpi[data-kto], .mk-kpi[data-rank]')) { e.preventDefault(); e.target.click(); } });
// Ringkasan performa Google Maps: angka utama periode terpilih + hal yang perlu perhatian (klik → tab Perlu perhatian).
function mapsSummary(w) {
  const k = (label, key, f = compact) => { const fn = gVal(key), c = curSum(fn, w); return kpi({ label, src: 'MAPS', val: c == null ? noData : f(c), d: delta(pct(c, lySum(fn, w))), foot: winFoot(w), sp: spark(sparkPts(fn, w)), rank: key }); };
  const wv = wnd('v'), vc = curSum(vVal(), wv), wr = wnd('rv'), r = wr ? rvStats(rvIn(wr.a, wr.b)) : null;
  const vk = D.g.visits ? kpi({ label: 'Kunjungan outlet', src: 'KASIR', val: vc == null ? noData : compact(vc), d: delta(pct(vc, lySum(vVal(), wv))), foot: wv ? winFoot(wv) + ' · transaksi' : 'belum ada data', sp: spark(sparkPts(vVal(), wv)), rank: 'vis' }) : '';
  const rk = kpi({ label: 'Rating ulasan', src: 'MAPS', val: r?.n ? `${r.avg.toFixed(2).replace('.', ',')}<span class="k-sub"> ★ · ${fmt(r.n)} ulasan</span>` : noData, d: r?.n ? `<span class="mk-delta ${r.rep / r.n < .5 ? 'down' : 'up'}">${r.rep ? Math.round(r.rep / r.n * 100) + "% dibalas" : "belum ada yang dibalas"}</span>` : '', foot: winFoot(wr), go: canTab('ulasan') ? 'ulasan' : '' });
  const strip = attStrip(['maps', 'ulasan'], 'Google Maps');
  return sec('Ringkasan performa', `${esc(scopeLabel())} · ${esc(periodLabel())} · ubah periode, area, atau outlet di filter atas`) + `<div class="mk-grid mk-kpis ms-kpis">${k('Dilihat di Google', 'imp')}${ixKpi()}${k('Klik rute', 'dir', fmt)}${k('Klik telepon', 'call', fmt)}${vk}${rk}</div>` + strip;
}
function attStrip(srcs, name) {
  if (HERO[S.tab]) return ''; // diganti "Inti temuan" di panel utama
  let att = []; try { att = attList().filter(a => a.m && srcs.includes(a.m.src)); } catch { att = []; }
  return att.length ? `<div class="ms-att"><span class="ms-att-h"><i>!</i>${fmt(att.length)} hal perlu perhatian</span>${att.map(a => `<button type="button" class="ms-att-i ${a.c}" data-att="${esc(a.key)}">${a.t.replace(/<[^>]+>/g, '')}</button>`).join('')}</div>` : `<div class="ms-att ok"><span class="ms-att-h"><i>✓</i>Tidak ada yang perlu perhatian di ${name} untuk periode ini.</span></div>`;
}
// Sorotan outlet: 3 paling naik & 3 paling turun klik rute (rincian lengkap ada di lipatan Semua outlet).
function outletHighlights(rows, w) {
  if (!w.hasLy) return '';
  const R = rows.filter(r => r.l.status === 'OPEN' && r.dirP >= Math.max(10, w.days) && r.dirD != null).sort((a, b) => b.dirD - a.dirD);
  if (R.length < 4) return '';
  const up = R.slice(0, 3), dn = R.slice(-3).reverse(), mx = Math.max(...[...up, ...dn].map(r => Math.abs(r.dirD)), 1);
  const row = r => `<button type="button" class="oh-row${S.focus === r.l.id ? ' on' : ''}" data-ohloc="${r.l.id}"><span class="oh-n">${esc(r.l.short)}<small>${fmt(r.dir)} klik rute</small></span><span class="oh-t"><i class="${r.dirD < 0 ? 'dn' : 'up'}" style="width:${(Math.abs(r.dirD) / mx * 100).toFixed(1)}%"></i></span><b class="${r.dirD < 0 ? 'dn' : 'up'}">${r.dirD >= 0 ? '+' : ''}${r.dirD.toFixed(0)}%</b></button>`;
  return sec('Outlet', `klik rute ${esc(vsLabel())} · klik outlet untuk rincian outlet itu`) + `<div class="oh-rank"><span>Tampilkan semua outlet berdasarkan peringkat:</span><button type="button" data-rank="dir">Klik rute terbanyak</button><button type="button" data-rank="dirD">Kenaikan klik rute</button>${D.g.visits ? '<button type="button" data-rank="vis">Kunjungan terbanyak</button>' : ''}<button type="button" data-rank="imp">Paling sering dilihat</button></div><div class="oh-grid"><article class="mk-card"><h3 class="oh-h up">Paling naik</h3>${up.map(row).join('')}</article><article class="mk-card"><h3 class="oh-h dn">Paling turun</h3>${dn.map(row).join('')}</article></div>`;
}
document.addEventListener('click', e => {
  if (!D) return;
  const o = e.target.closest('[data-ohloc]'); if (o) { S.focus = S.focus === o.dataset.ohloc ? null : o.dataset.ohloc; render(); const c = $('#mk-focus'); if (c) scrollTo({ top: c.getBoundingClientRect().top + scrollY - 80 }); return; }
  if (e.target.closest('[data-focusx]')) { S.focus = null; return render(); }
  const fm = e.target.closest('[data-fm]'); if (fm) { S.mapsMetric = fm.dataset.fm; return render(); }
  // Semua outlet berdasarkan peringkat performa (owner 15 Des)
  const rk = e.target.closest('[data-rank]'); if (rk) { (S.fold ||= {}).outlets = true; S.more.outlets = true; S.sort = [rk.dataset.rank, -1]; S.open = null; render(); const c = document.querySelector('[data-card="outlets"]'); if (c) scrollTo({ top: c.getBoundingClientRect().top + scrollY - 80 }); }
});
// Kartu rincian satu outlet: angka utama, peringkat, tren, ulasan.
function focusCard(rows, w, cv) {
  const r = rows.find(x => x.l.id === S.focus); if (!r) return '';
  const wr = wnd('rv'), rs = wr ? rvIn(wr.a, wr.b, r.l.id) : [], st = rvStats(rs);
  const rank = [...rows].filter(x => x.l.status === 'OPEN').sort((a, b) => b.dir - a.dir), pos = rank.findIndex(x => x === r) + 1;
  const m = (label, v, d, sub) => `<div class="of-m"><span>${label}</span><b>${v}</b><div>${d || ''}<small>${sub || ''}</small></div></div>`;
  const mm = Object.entries(MM).filter(([k]) => k !== 'vis' || D.g.visits);
  return `<article class="mk-card of-card" id="mk-focus" data-card="focus"><div class="mk-card-head"><div><h2>${esc(r.l.short)}</h2><p>${esc(r.l.city)} · ${esc(periodLabel())}${pos ? ` · peringkat klik rute <b>#${pos}</b> dari ${rank.length} outlet` : ''}</p></div><div class="of-act">${r.l.maps ? `<a class="mk-pill-link" href="${esc(r.l.maps)}" target="_blank" rel="noopener">Google Maps ↗</a>` : ''}<button type="button" class="mk-quiet" data-focusx aria-label="Tutup rincian outlet">Tutup ✕</button></div></div>
    <div class="of-ms">${m('Dilihat di Google', compact(r.imp), delta(r.impD))}${m('Klik rute', fmt(r.dir), delta(r.dirD))}${r.vis != null ? m('Kunjungan', compact(r.vis), delta(r.visD), 'transaksi kasir') : ''}${m('Klik telepon', fmt(r.call), delta(r.callD))}${m('Rating', r.rating ? `${String(r.rating).replace('.', ',')} ★` : '—', '', `${fmt(r.reviews || 0)} ulasan total`)}${m('Ulasan periode ini', fmt(st.n), st.un ? `<span class="mk-chip warn">${fmt(st.un)} perlu dibalas</span>` : '', '')}</div>
    <div class="of-chart-h"><span>Tren harian</span><div class="mk-seg">${mm.map(([k, v]) => `<button type="button" data-fm="${k}" class="${S.mapsMetric === k ? 'on' : ''}">${v}</button>`).join('')}</div></div><div class="mk-chart" id="c-focus"></div>${legend(cv.hasLy)}
    ${rs.length ? `<h3 class="of-rh">Ulasan terbaru di periode ini</h3><div class="mk-reviews">${reviewCards(rs.slice(0, 3))}</div><button type="button" class="mk-more" data-go="ulasan" data-loc="${esc(r.l.id)}">Lihat semua ulasan ${esc(r.l.short)} →</button>` : ''}</article>`;
}
function vMaps(el) {
  const w = wnd('g'), cw = cwnd('g'), wr = wnd('rv');
  if (!w) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Data Google belum ada untuk periode ini (tersedia mulai ' + dLabelY(D.src.g.f) + ').</p></article>'; return; }
  const vw = visWin(w);
  const rows = D.perfLocs.filter(l => inArea(l.id)).map(l => {
    const r = { l, name: l.short };
    for (const k of ['imp', 'dir', 'call']) { const fn = gVal(k, l.id); r[k] = curSum(fn, w) || 0; r[k + 'P'] = lySum(fn, w); r[k + 'D'] = pct(r[k], r[k + 'P']); }
    if (vw) { const fn = vVal(l.id); r.vis = curSum(fn, vw); r.visD = pct(r.vis, lySum(fn, vw)); const dd = vw === w ? r.dir : curSum(gVal('dir', l.id), vw); r.rpk = r.vis ? dd / r.vis * 100 : null; } else r.vis = r.rpk = null;
    r.un = wr ? rvIn(wr.a, wr.b, l.id).filter(needsReply).length : 0; r.rating = l.rating; r.reviews = l.reviews; return r; });
  const [sk, sd] = S.sort; rows.sort((a, b) => sk === 'name' ? a.name.localeCompare(b.name) * sd : ((a[sk] ?? -1e9) - (b[sk] ?? -1e9)) * sd);
  const maxImp = Math.max(...rows.map(r => r.imp), 1), shown = S.more.outlets ? rows.length : Math.min(10, rows.length);
  const th = (k, t) => `<th data-sort="${k}" class="${sk === k ? 'sorted' : ''}">${t}${sk === k ? (sd < 0 ? ' ↓' : ' ↑') : ''}</th>`;
  const detail = r => { const rs = rvIn(wr?.a || w.a, wr?.b || w.b, r.l.id).slice(0, 3); return `<tr class="mk-detail"><td colspan="12"><div class="mk-detail-grid"><div><div class="mk-card-head" style="margin-bottom:6px"><h3>${esc(r.l.title)}</h3>${r.l.maps ? `<a class="mk-pill-link" href="${esc(r.l.maps)}" target="_blank" rel="noopener">Buka di Google Maps ↗</a>` : ''}</div><div class="mk-chart" id="c-loc"></div></div><div><h3 style="margin-bottom:8px">Ulasan di periode ini</h3><div class="mk-reviews">${reviewCards(rs)}</div>${rs.length ? `<button type="button" class="mk-more" data-go="ulasan" data-loc="${esc(r.l.id)}">Lihat semua ulasan ${esc(r.l.short)} →</button>` : ''}</div></div></td></tr>`; };
  el.innerHTML = mapsSummary(w) + sec('Dari Google ke outlet', esc(periodLabel())) + funnelCard(w) + `<article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Tren Google Maps</h2><p>${esc(scopeLabel())}${cw.hasLy || S.cmp === 'none' ? '' : ' · data pembanding belum tersedia'}</p></div><div class="mk-head-ctl">${granCtl()}<div class="mk-seg" id="mk-mseg">${Object.entries(MM).map(([k, v]) => `<button type="button" data-m="${k}" class="${S.mapsMetric === k ? 'on' : ''}">${v}</button>`).join('')}</div></div></div><div class="mk-chart" id="c-maps"></div><div style="margin-top:8px">${legend(cw.hasLy)}</div></article>`
    + outletHighlights(rows, w) + focusCard(rows, w, S.mapsMetric === 'vis' ? (cwnd('v') || cw) : cw)
    + sec('Rincian', 'klik untuk membuka')
    + fold('outlets', 'Semua outlet', `peringkat ${fmt(rows.length)} outlet · diurutkan menurut ${({ name: 'nama', imp: 'dilihat', impD: 'perubahan dilihat', dir: 'klik rute', dirD: 'perubahan klik rute', vis: 'kunjungan', visD: 'perubahan kunjungan', rpk: 'rute per 100 kunjungan', call: 'telepon', rating: 'rating', un: 'perlu dibalas' })[sk] || sk} · klik judul kolom untuk mengubah`, `  <article class="mk-card" style="margin-bottom:14px" data-card="outlets"><div class="mk-card-head"><div><h2>Per outlet</h2><p>Klik baris untuk tren dan ulasan outlet · Δ = ${esc(vsLabel())} · ${winFoot(w)}</p></div><span class="mk-count">${fmt(rows.length)} outlet</span></div>
  <div class="mk-table-wrap"><table class="mk-table" id="mk-otable"><thead><tr><th class="rk">#</th>${th('name', 'Outlet')}${th('imp', 'Dilihat')}${th('impD', 'Δ')}${th('dir', 'Klik rute')}${th('dirD', 'Δ')}${D.g.visits ? th('vis', 'Kunjungan') + th('visD', 'Δ') + th('rpk', 'Rute/100 kunj.') : ''}${th('call', 'Telepon')}${th('rating', 'Rating')}${th('un', 'Perlu dibalas')}</tr></thead><tbody>
  ${rows.slice(0, shown).map((r, ri) => `<tr class="row${S.open === r.l.id ? ' open' : ''}" data-loc="${r.l.id}"><td class="rk">${ri + 1}</td><td class="name">${esc(r.l.short)}<small>${esc(r.l.city)}${r.l.status && r.l.status !== 'OPEN' ? ' · ' + (r.l.status === 'CLOSED_TEMPORARILY' ? 'tutup sementara' : 'tutup') : ''}</small></td><td>${fmt(r.imp)}<span class="mk-bar-in" style="width:${Math.round(r.imp / maxImp * 46)}px"></span></td><td>${delta(r.impD)}</td><td>${fmt(r.dir)}</td><td>${delta(r.dirD)}</td>${D.g.visits ? `<td>${r.vis == null ? '<span class="muted">—</span>' : fmt(r.vis)}</td><td>${r.vis == null ? '' : delta(r.visD)}</td><td>${r.rpk == null ? '<span class="muted">—</span>' : r.rpk.toFixed(1).replace('.', ',')}</td>` : ''}<td>${fmt(r.call)}</td><td>${r.rating ? r.rating.toFixed(1).replace('.', ',') + ' <span class="muted">(' + fmt(r.reviews) + ')</span>' : '<span class="muted">—</span>'}</td><td>${r.un ? `<span class="mk-chip ${r.un >= 10 ? 'bad' : 'warn'}">${r.un}</span>` : '<span class="muted">0</span>'}</td></tr>${S.open === r.l.id ? detail(r) : ''}`).join('')}
  </tbody></table></div>${moreBtn('outlets', rows.length, shown, 'outlet')}<p class="mk-note">Data Google tertinggal ±3 hari (terakhir ${dLabelY(D.src.g.l)}); kolom kunjungan memakai tanggal yang sama${vw && vw !== w ? ` (data kasir s.d. ${dLabelY(vw.b)}, jadi kunjungan & rute/100 dihitung s.d. tanggal itu)` : ''}. Kunjungan = transaksi kasir. Rute/100 kunj. = klik rute Google per 100 transaksi: makin tinggi, makin besar peran Maps membawa pembeli. Rating = seluruh ulasan sejak profil dibuat.</p></article>`)
    + fold('diag', 'Diagnosa klik rute per outlet', esc(outletCoverTxt()) + ' · 90 hari terakhir', diagCard)
    + fold('months', 'Interaksi bulan ke bulan', 'interaksi per bulan, 12 bulan · tidak ikut filter periode', monthsCard)
    + `<article class="mk-card kw-goto"><div><b>Pencarian Google</b><span>Pencarian "Oma Opa", Malmil, Ogura & kata kunci lain sekarang punya tab sendiri.</span></div><button type="button" class="mk-btn" data-go="cari">Buka tab Pencarian →</button></article>`;
  const cv = S.mapsMetric === 'vis' ? (cwnd('v') || cw) : cw;
  lineChart($('#c-maps'), { pts: series(mmVal(S.mapsMetric), cv), name: MM[S.mapsMetric] });
  $('#mk-mseg').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { S.mapsMetric = b.dataset.m; render(); } };
  if ($('#mk-otable')) $('#mk-otable thead').onclick = e => { const t = e.target.closest('[data-sort]'); if (!t) return; const k = t.dataset.sort; S.sort = [k, S.sort[0] === k ? -S.sort[1] : (k === 'name' ? 1 : -1)]; render(); };
  if ($('#mk-otable')) $('#mk-otable tbody').onclick = e => { if (e.target.closest('[data-go]')) return; const tr = e.target.closest('tr.row'); if (!tr) return; S.open = S.open === tr.dataset.loc ? null : tr.dataset.loc; render(); };
  if ($('#c-ix')) barChart($('#c-ix'), { name: 'Interaksi', pts: S._ixPts, h: 190 });
  if (S.focus && D.g.perLoc[S.focus] && $('#c-focus')) lineChart($('#c-focus'), { pts: series(mmVal(S.mapsMetric, S.focus), cv), name: MM[S.mapsMetric], h: 180 });
  if (S.open && D.g.perLoc[S.open] && $('#c-loc')) lineChart($('#c-loc'), { pts: series(mmVal(S.mapsMetric, S.open), cv), name: MM[S.mapsMetric], h: 170 });
}

function reviewCards(list) {
  if (!list.length) return '<p class="mk-empty">Tidak ada ulasan.</p>';
  return list.map(r => {
    const rb = RB[r.rid], canAct = r.rid && !r.rep && rb?.status !== 'terkirim' && (canDraft() || canSend(r)), open = S.rOpen === r.rid && canAct;
    const state = r.rep ? ' · <span class="mk-chip good">dibalas</span>' : rb ? replyChip(r) : needsReply(r) ? ' · <span class="mk-chip warn">belum dibalas</span>' : '';
    const btn = canAct && !open ? `<button type="button" class="rp-open" data-rbtn="${esc(r.rid)}">${rb?.status === 'draf' ? (canSend(r) ? 'Tinjau draf' : 'Ubah draf') : 'Balas'}</button>` : '';
    return `<div class="mk-review${open ? ' rp-on' : ''}" data-rvid="${esc(r.rid || '')}"><div class="r-top"><span><span class="mk-stars${r.s <= 3 ? ' low' : ''}">${'★'.repeat(r.s)}<span style="opacity:.25">${'★'.repeat(5 - r.s)}</span></span> · <b>${esc(D.locById[r.loc]?.short || '')}</b>${r.who ? ` · ${esc(r.who)}` : ''}</span><span class="r-when">${dLabelY(r.d)}${(() => { const u = Math.round((new Date(D.until) - new Date(r.d)) / 864e5); return !r.rep && !rb && needsReply(r) && u > 0 ? ` · <span class="${u > 30 ? 'r-old' : ''}">${u} hari lalu</span>` : ''; })()}${state}</span></div><p class="${r.txt ? '' : 'empty'}">${r.txt ? esc(r.txt) : 'Tanpa teks (hanya bintang)'}</p>${rb?.status === 'terkirim' ? `<div class="rp-sent"><b>Balasan Oma Opa Cakery</b>${esc(rb.teks)}${rb.dikirimOlehNama ? `<small>dikirim oleh ${esc(rb.dikirimOlehNama)}</small>` : ''}</div>` : ''}${btn}${open ? replyBox(r) : ''}</div>`;
  }).join('');
}
document.addEventListener('click', e => {
  if (!D) return;
  const b = e.target.closest('[data-rbtn]'); if (b) { S.rOpen = b.dataset.rbtn; S.rConfirm = null; render(); setTimeout(() => document.querySelector(`textarea[data-rid="${CSS.escape(b.dataset.rbtn)}"]`)?.focus(), 30); return; }
  const a = e.target.closest('[data-rp]'); if (a) { const box = a.closest('.rp-box'), rid = box.querySelector('textarea').dataset.rid; replyAction(a.dataset.rp, rid, box); }
});
document.addEventListener('input', e => { const t = e.target.closest('.rp-txt'); if (t) { (S.rDraft ||= {})[t.dataset.rid] = t.value; if (S.rConfirm) { S.rConfirm = null; const s = t.closest('.rp-box').querySelector('[data-rp=send]'); if (s) { s.textContent = 'Kirim ke Google'; s.classList.remove('rp-warn'); } } } });

// ---- Ulasan ----
function vUlasan(el) {
  const w = wnd('rv'), cw = cwnd('rv');
  if (!w) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Belum ada data ulasan untuk periode ini.</p></article>'; return; }
  const inP = rvIn(w.a, w.b), st = rvStats(inP), ly = w.hasLy ? rvStats(rvIn(w.pa, w.pb)) : null;
  const antre = rvAntre(), umur = r => Math.round((new Date(D.until) - new Date(r.d)) / 864e5);
  const drafAll = D.rv.filter(r => RB[r.rid]?.status === 'draf' && !isRep(r) && inArea(r.loc)), nDraf = drafAll.length;
  if (S.revView === 'draf' && !nDraf) S.revView = 'reply';
  const lintas = S.revView === 'reply' || S.revView === 'draf';   // dua tampilan ini lintas periode
  let list = S.revView === 'reply' ? antre : S.revView === 'draf' ? drafAll : inP;
  if (S.revView === 'low') list = list.filter(r => r.s <= 3);
  else if (S.revView === 'text') list = list.filter(r => r.txt);
  if (S.revTopic) list = list.filter(r => topicsOf(r).includes(S.revTopic));
  // Saringan outlet di dalam daftar (tanpa mengubah filter halaman) + hitungan per outlet untuk chip.
  const perLoc = {}; for (const r of list) perLoc[r.loc] = (perLoc[r.loc] || 0) + 1;
  if (S.revLoc && !perLoc[S.revLoc]) S.revLoc = '';
  if (S.revLoc) list = list.filter(r => r.loc === S.revLoc);
  const urut = S.revSort || (S.revView === 'reply' ? 'prio' : 'baru');
  list = [...list].sort(urut === 'lama' ? (a, b) => a.d.localeCompare(b.d) : urut === 'prio' ? (a, b) => (a.s <= 3 ? 0 : 1) - (b.s <= 3 ? 0 : 1) || a.s - b.s || b.d.localeCompare(a.d) : (a, b) => b.d.localeCompare(a.d));
  const pg = pager('rev', list.length, 12);
  const views = [['reply', `Perlu dibalas <b>${fmt(antre.length)}</b>`], ...(nDraf ? [['draf', `Draf menunggu <b>${fmt(nDraf)}</b>`]] : []), ['all', 'Semua'], ['low', 'Bintang 1–3'], ['text', 'Berteks']];
  const b7 = antre.filter(r => umur(r) <= 7).length, b30 = antre.filter(r => umur(r) > 7 && umur(r) <= 30).length, bLama = antre.length - b7 - b30, nLow = antre.filter(r => r.s <= 3).length;
  const locs = Object.entries(perLoc).sort((a, b) => b[1] - a[1]);
  const ringkas = S.revView === 'reply' && antre.length ? `<div class="rq-sum">
      <div class="rq-big"><b>${fmt(antre.length)}</b><span>ulasan belum dibalas<br>${fmt(ATUR.umurUlasan)} hari terakhir</span></div>
      <div class="rq-bar" role="img" aria-label="Umur ulasan: ${b7} sampai 7 hari, ${b30} 8–30 hari, ${bLama} lebih dari 30 hari">${[[b7, 'a'], [b30, 'b'], [bLama, 'c']].filter(x => x[0]).map(([n, k]) => `<i class="rq-${k}" style="flex:${n}"></i>`).join('')}</div>
      <div class="rq-leg"><span><i class="rq-a"></i>≤ 7 hari <b>${fmt(b7)}</b></span><span><i class="rq-b"></i>8–30 hari <b>${fmt(b30)}</b></span><span><i class="rq-c"></i>&gt; 30 hari <b>${fmt(bLama)}</b></span>${nLow ? `<span class="rq-low">bintang 1–3 <b>${fmt(nLow)}</b> · ditaruh paling atas</span>` : ''}</div>
    </div>` : '';
  const chips = locs.length > 1 ? `<div class="rq-locs" role="group" aria-label="Saring per outlet"><button type="button" data-rloc="" class="${S.revLoc ? '' : 'on'}">Semua outlet <b>${fmt(Object.values(perLoc).reduce((a, b) => a + b, 0))}</b></button>${locs.map(([l, n]) => `<button type="button" data-rloc="${esc(l)}" class="${S.revLoc === l ? 'on' : ''}">${esc(D.locById[l]?.short || l)} <b>${fmt(n)}</b></button>`).join('')}</div>` : '';
  const sortSel = `<label class="rq-sort">Urutkan<select data-rsort>${[['prio', 'Prioritas'], ['baru', 'Terbaru'], ['lama', 'Terlama']].map(([k, l]) => `<option value="${k}"${urut === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
  // Grafik: per bulan memakai ringkasan bulanan (riwayat penuh), per hari/minggu memakai daftar ulasan.
  const g = gran(cw.days); let pts;
  if (g === 'm') { const ms = [...new Set(dates(cw.a, cw.b).map(d => d.slice(0, 7)))]; pts = ms.map(m => { let n = 0, rep = 0, s = 0; for (const [loc, v] of Object.entries(D.g.reviews?.byMonth?.[m] || {})) if (inArea(loc)) { n += v[0]; rep += v[1]; s += v[2]; } return { label: mLabel(m + '-01'), v: n, a: rep, tip: `<b>${mLabel(m + '-01')}</b><div class="t-row"><span>Ulasan</span><b>${fmt(n)}</b></div><div class="t-row"><span>Dibalas</span><b>${fmt(rep)}${n ? ` (${Math.round(rep / n * 100)}%)` : ''}</b></div>${n ? `<div class="t-row"><span>Rata-rata</span><b>${(s / n).toFixed(2).replace('.', ',')} ★</b></div>` : ''}` }; }); }
  else pts = series(() => 0, cw, g).map((p, i, arr) => { p.next = arr[i + 1]?.k; const ds = g === 'd' ? [p.k] : dates(p.k, addDays(p.k, 6)).filter(d => d <= cw.b && (!p.next || d < p.next)), rs = D.rv.filter(r => ds.includes(r.d) && inArea(r.loc)), s = rvStats(rs); return { label: p.label, v: s.n, a: s.rep, has: p.has, tip: `<b>${esc(p.label)}</b><div class="t-row"><span>Ulasan</span><b>${fmt(s.n)}</b></div><div class="t-row"><span>Dibalas</span><b>${fmt(s.rep)}</b></div>${s.n ? `<div class="t-row"><span>Rata-rata</span><b>${s.avg.toFixed(2).replace('.', ',')} ★</b></div>` : ''}` }; });
  el.innerHTML = `${sec('Ringkasan ulasan', `${esc(scopeLabel())} · ${esc(periodLabel())}`)}<div class="mk-grid mk-kpis">
    ${kpi({ label: 'Ulasan masuk', src: 'MAPS', val: fmt(st.n), d: delta(pct(st.n, ly?.n)), foot: winFoot(w), to: 'rv:all' })}
    ${kpi({ label: 'Rata-rata bintang', src: 'MAPS', val: st.n ? st.avg.toFixed(2).replace('.', ',') + ' ★' : noData, d: ly?.n ? `<span class="mk-delta flat" title="${esc(cmpName())}">${esc(cmpName().toLowerCase())} ${ly.avg.toFixed(2).replace('.', ',')}</span>` : '', foot: esc(scopeLabel()), to: 'rv:low' })}
    ${kpi({ label: 'Dibalas', src: 'MAPS', val: st.n ? Math.round(st.rep / st.n * 100) + '%' : noData, d: st.un ? `<span class="mk-delta down">${fmt(st.un)} perlu dibalas</span>` : '<span class="mk-delta up">beres</span>', foot: 'target 100%, maks 2 hari', to: st.un ? 'rv:reply' : 'rv:all' })}
  </div>${attStrip(['ulasan'], 'ulasan')}
  ${sec('Isi ulasan', 'topik keluhan & pujian')}${topicCard(w, inP)}
  <article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Ulasan masuk</h2><p>Arahkan kursor untuk rata-rata bintang</p></div>${granCtl()}</div><div class="mk-legend"><span><i class="box" style="background:var(--s1)"></i>Dibalas</span><span><i class="box" style="background:var(--s2)"></i>Belum dibalas</span></div><div class="mk-chart" id="c-rev"></div></article>
  ${sec('Daftar ulasan', 'balas dari sini')}<article class="mk-card" data-card="rev"><div class="mk-card-head"><div><h2>Daftar ulasan</h2><p>${lintas ? `${fmt(ATUR.umurUlasan)} hari terakhir` : esc(periodLabel())} · ${ME?.master ? 'klik Balas: saran balasan otomatis, Anda tinggal periksa lalu kirim' : sendLevel() === 'semua' ? 'klik Balas: saran balasan otomatis, periksa lalu kirim' : sendLevel() === 'positif' ? 'klik Balas: bintang 4–5 bisa langsung kamu kirim, bintang 1–3 disimpan sebagai draf untuk Master' : canDraft() ? 'klik Balas untuk menulis draf; Master yang menyetujui & mengirim' : 'balasan dikirim oleh Master'}</p>${S.rFlash ? `<p class="rp-flash" role="status">${esc(S.rFlash)}</p>` : ''}</div><a class="mk-pill-link" href="https://business.google.com/reviews" target="_blank" rel="noopener">Buka Google Bisnis ↗</a></div>
  <div class="rq-bar-top"><div class="mk-seg rq-views" id="mk-rview">${views.map(([k, l]) => `<button type="button" data-rv="${k}" class="${S.revView === k ? 'on' : ''}">${l}</button>`).join('')}</div>${sortSel}</div>
  <p class="rq-scope">${lintas ? `Semua tanggal dalam ${fmt(ATUR.umurUlasan)} hari terakhir — tidak ikut periode di atas` : `Periode ${esc(periodLabel())}`} · ${esc(scopeLabel())}${S.revTopic ? ` · topik <b>${esc(tName(S.revTopic))}</b> <button type="button" class="mk-link" data-topic="">hapus</button>` : ''}</p>
  ${ringkas}${chips}
  <div class="mk-reviews rq-list">${list.length ? reviewCards(list.slice(pg.from, pg.to)) : `<p class="mk-empty">${S.revView === 'reply' ? 'Semua ulasan sudah dibalas. 🎉' : 'Tidak ada ulasan.'}</p>`}</div>${pg.html}</article>`;
  S.rFlash = '';
  barChart($('#c-rev'), { name: 'Ulasan', stack: ['var(--s1)', 'var(--s2)'], pts });
  $('#mk-rview').onclick = e => { const b = e.target.closest('[data-rv]'); if (b) { S.revView = b.dataset.rv; S.revSort = ''; S.revLoc = ''; S.pg.rev = 0; render(); } };
  const card = el.querySelector('[data-card=rev]');
  card.onclick = e => { const b = e.target.closest('[data-rloc]'); if (b) { S.revLoc = b.dataset.rloc; S.pg.rev = 0; const y = scrollY; render(); scrollTo(0, y); } };
  card.querySelector('[data-rsort]').onchange = e => { S.revSort = e.target.value; S.pg.rev = 0; const y = scrollY; render(); scrollTo(0, y); };
}

// ---- Instagram ----
function vIg(el) {
  const w = wnd('ig'), cw = cwnd('ig');
  if (!D.ig || !w) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Data Instagram belum ada untuk periode ini.</p></article>'; return; }
  const posts = D.ig.posts.filter(p => p.d >= w.a && p.d <= w.b), lyPosts = w.hasLy ? D.ig.posts.filter(p => p.d >= w.pa && p.d <= w.pb) : [];
  const avg = arr => arr.length ? sum(arr.map(p => p.reach)) / arr.length : 0, inter = sum(posts.map(p => p.inter || p.like + p.com)), c = curSum(igVal, w);
  const types = {}; for (const p of posts) { const t = (types[p.t] ||= { n: 0, r: 0 }); t.n++; t.r += p.reach; }
  const tRows = Object.entries(types).map(([t, v]) => ({ t, n: v.n, avg: v.r / v.n })).sort((x, y) => y.avg - x.avg), tMax = Math.max(...tRows.map(r => r.avg), 1);
  const TN = { reel: 'Reels', carousel: 'Carousel', foto: 'Foto', video: 'Video' };
  const sorted = posts.slice().sort((x, y) => S.postSort === 'new' ? y.d.localeCompare(x.d) : y.reach - x.reach), pg = pager('posts', sorted.length, 8);
  el.innerHTML = sec('Ringkasan performa', `@${esc(D.ig.username)} · ${esc(periodLabel())}`) + `<div class="mk-grid mk-kpis ms-kpis">
    ${kpi({ label: 'Followers', src: 'IG', val: fmt(D.ig.followers), d: '', foot: '@' + esc(D.ig.username) + ' · saat ini', to: 'ig:chart' })}
    ${kpi({ label: 'Jangkauan', src: 'IG', val: compact(c), d: delta(pct(c, lySum(igVal, w))), foot: winFoot(w), sp: spark(sparkPts(igVal, w)), to: 'ig:chart' })}
    ${kpi({ label: 'Rata-rata jangkauan / postingan', src: 'IG', val: posts.length ? compact(avg(posts)) : noData, d: delta(lyPosts.length && posts.length ? pct(avg(posts), avg(lyPosts)) : null), foot: `${fmt(posts.length)} postingan · ${fmt(inter)} interaksi`, to: 'ig:posts' })}
    ${(() => { const r = sum(posts.map(p => p.reach)), er = r ? inter / r : null, lr = sum(lyPosts.map(p => p.reach)), ler = lr ? sum(lyPosts.map(p => p.inter || p.like + p.com)) / lr : null; return kpi({ label: 'ER rata-rata', src: 'IG', val: er == null ? noData : pc1(er), d: er != null && ler != null ? dChip(er, ler, 'pp') : '', foot: 'interaksi ÷ jangkauan', to: 'ig:posts' }); })()}
  </div>${attStrip(['ig'], 'Instagram')}
  <article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Jangkauan</h2><p>Akun yang dijangkau</p></div>${granCtl()}</div>${legend(cw.hasLy)}<div class="mk-chart" id="c-igr"></div></article>
  ${sec('Konten', esc(periodLabel()))}${postWinCard()}
  <article class="mk-card"><div class="mk-card-head"><div><h2>Jenis konten</h2><p>Rata-rata jangkauan per postingan</p></div></div><div class="mk-hbars">${tRows.map(r => `<div class="mk-hbar"><span>${TN[r.t] || r.t} <span style="color:var(--faint)">(${r.n})</span></span><div class="track"><i style="width:${r.avg / tMax * 100}%"></i></div><b>${compact(r.avg)}</b></div>`).join('') || '<p class="mk-empty">—</p>'}</div><p class="mk-note">Interaksi = suka, komentar, simpan, dan bagikan. Followers hanya tersedia angka terkini.</p></article>
  ${sec('Rincian', 'klik untuk membuka')}${fold('posts', 'Semua postingan', `${fmt(posts.length)} postingan di periode ini · urut terbaik atau terbaru · klik untuk skor & audiens`, `<article class="mk-card" data-card="posts"><div class="mk-card-head"><div><h2>Postingan</h2><p>${esc(periodLabel())} · klik untuk rincian, skor winning & audiens</p></div><div class="mk-seg" id="mk-psort"><button type="button" data-ps="reach" class="${S.postSort !== 'new' ? 'on' : ''}">Terbaik</button><button type="button" data-ps="new" class="${S.postSort === 'new' ? 'on' : ''}">Terbaru</button></div></div>${(() => { const items = sorted.slice(pg.from, pg.to), sp = items.find(p => S.anOpen === 'p:' + p.url), sx = sp ? postScores().find(y => y.id === sp.url) : null;
    return `<div class="gl-grid gl-all">${items.map(p => `<button type="button" class="gl-card gl-sm${S.anOpen === 'p:' + p.url ? ' on' : ''}" data-anopen="p:${esc(p.url)}" aria-expanded="${S.anOpen === 'p:' + p.url}">${glThumb(p.img, TN[p.t] || p.t, p.cap)}<span class="gl-date">${dLabel(p.d)}</span><span class="gl-body"><span class="gl-cap">${esc(p.cap || '(tanpa caption)')}</span><small><b>${compact(p.reach)}</b> jangkauan · ${fmt(p.inter || p.like + p.com)} interaksi</small></span></button>`).join('')}</div>${items.length ? '' : '<p class="mk-empty">Tidak ada postingan di periode ini.</p>'}${sx ? `<div class="gl-detail">${postDetail(sx, `Skor winning ${Math.round(sx.score * 100)} · per aspek`)}</div>` : ''}`; })()}${pg.html}</article>`)}${fold('igdemo', 'Audiens', 'umur, gender, dan kota followers & yang dijangkau', igDemoCard())}`;
  lineChart($('#c-igr'), { pts: series(igVal, cw), name: 'Jangkauan' });
  if ($('#mk-psort')) $('#mk-psort').onclick = e => { const b = e.target.closest('[data-ps]'); if (b) { S.postSort = b.dataset.ps; S.pg.posts = 0; render(); } };
}

// Demografi akun Instagram (kondisi terkini; Instagram tidak memberi riwayat, riwayat bulanan disimpan sendiri).
const DSETS = [['fol', 'Followers'], ['reachM', 'Dijangkau bulan ini'], ['engM', 'Berinteraksi bulan ini'], ['reachW', 'Dijangkau minggu ini'], ['engW', 'Berinteraksi minggu ini']];
function igDemoCard() {
  const dm = D.ig?.demo;
  if (!dm) return '<article class="mk-card" data-card="demo" id="mk-demo" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Demografi audiens</h2><p>Tampil setelah pembaruan data pagi berikutnya.</p></div></div></article>';
  const sets = DSETS.filter(x => dm[x[0]]), k = sets.some(x => x[0] === S.demoSet) ? S.demoSet : (sets[0]?.[0] || 'fol'), set = dm[k] || {}, d = demoNorm(set.ag), f = demoNorm(dm.fol?.ag);
  const pctOf = (o, g) => o.t ? o.g[g] / o.t : 0;
  let cmp = '';
  if (k !== 'fol' && f.t && d.t) {
    const top = AGES.filter(a => d.a[a]).sort((x, y) => d.a[y].t - d.a[x].t)[0], dF = pctOf(d, 'F') - pctOf(f, 'F');
    cmp = ` <span class="dm-vs">Dibanding followers: perempuan ${shareTxt(pctOf(d, 'F'), 1)} vs ${shareTxt(pctOf(f, 'F'), 1)}${top ? `, umur ${top} ${shareTxt(d.a[top].t, d.t)} vs ${shareTxt(f.a[top]?.t || 0, f.t)}` : ''}${Math.abs(dF) >= .1 ? (dF < 0 ? ' — konten/iklan lebih banyak menjangkau laki-laki daripada profil followers.' : ' — lebih banyak menjangkau perempuan daripada profil followers.') : '.'}</span>`;
  }
  const ct = Object.values(set.country || {}).reduce((a, b) => a + b, 0);
  return `<article class="mk-card" data-card="demo" id="mk-demo" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Demografi audiens</h2><p>@${esc(D.ig.username)} · kondisi s.d. ${dLabelY(dm.at)} · tidak ikut filter periode</p></div></div>
    <div class="mk-seg dm-seg" id="mk-dseg">${sets.map(([v, l]) => `<button type="button" data-ds="${v}" class="${k === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    <p class="dm-sum"><b>${esc(demoSummary(d))}</b> · ${fmt(d.t)} orang${cmp}</p>${igLocLine(set, dm.fol)}
    <div class="dm-grid"><section><h4>Gender & umur</h4>${demoBars(d)}</section><section><h4>Kota teratas</h4>${placeList(set.city, d.t, 10)}</section><section><h4>Negara</h4>${placeList(set.country, ct, 5, c => regionNames?.of(c) || c)}</section></div>
    <p class="mk-note">Instagram hanya memberi kondisi terkini (bulan & minggu berjalan); riwayat per bulan mulai tersimpan Desember 2026. Umur/gender per postingan organik tidak dibuka Instagram — buka rincian postingan untuk perkiraannya, atau rincian iklan untuk audiens iklan yang sebenarnya.</p></article>`;
}
document.addEventListener('click', e => {
  if (!D) return;
  const b = e.target.closest('[data-ds]'); if (b) { S.demoSet = b.dataset.ds; const y = scrollY; render(); scrollTo(0, y); return; }
  if (e.target.closest('[data-godemo]')) { (S.fold ||= {}).igdemo = true; if (S.tab !== 'ig') switchTab('ig'); render(); setTimeout(() => $('#mk-demo')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); }
});
// Demografi iklan per periode (bulan penuh, semua iklan).
function adsDemoCard(months) {
  const rows = (D.m.ads?.demo || []).filter(r => months.has(r[0]));
  if (!rows.length) return D.m.ads?.demo ? '' : '<article class="mk-card" style="margin-top:14px"><div class="mk-card-head"><div><h2>Audiens iklan</h2><p>Tampil setelah pembaruan data pagi berikutnya.</p></div></div></article>';
  const imp = {}, clk = {}, rg = {}; for (const [, k, i, c] of rows) { imp[k] = (imp[k] || 0) + i; clk[k] = (clk[k] || 0) + c; }
  for (const [m, k, i] of D.m.ads.region || []) if (months.has(m)) rg[k] = (rg[k] || 0) + i;
  const d = demoNorm(imp), c = demoNorm(clk), rt = Object.values(rg).reduce((a, b) => a + b, 0);
  return `<article class="mk-card" data-card="adsdemo" style="margin-top:14px"><div class="mk-card-head"><div><h2>Audiens iklan</h2><p>Siapa yang melihat & mengeklik iklan · bulan ${[...months].sort().map(m => mLabel(m + '-01')).join(', ')} · % dari ${fmt(d.t)} tayangan</p></div></div>
    <p class="dm-sum"><b>${esc(demoSummary(d))}</b> · ${fmt(c.t)} klik link</p>
    <div class="dm-grid two"><section><h4>Gender & umur <small>CTR = klik ÷ tayangan</small></h4>${demoBars(d, c, 'tayangan')}</section><section><h4>Provinsi</h4>${placeList(rg, rt, 8)}</section></div>
    <p class="mk-note">Buka satu iklan di daftar bawah untuk audiens iklan itu sendiri.</p></article>`;
}

// ---- Iklan Meta ----
// ---------- Iklan aktif (owner 16 Des 2026): monitoring iklan yang sedang berjalan ----------
// Data: dokumen marketing-live (tiap ±1 jam 07.00–21.00 WIB). Angka hari ini masih berjalan.
const LIVE = { doc: null, at: 0, msg: '', busy: false };
const AK_ST = { ACTIVE: ['Berjalan', 'good'], PENDING_REVIEW: ['Ditinjau Meta', 'mid'], IN_PROCESS: ['Diproses Meta', 'mid'], PREAPPROVED: ['Lolos tinjauan awal', 'mid'], WITH_ISSUES: ['Ada masalah', 'bad'],
  DISAPPROVED: ['Ditolak Meta', 'bad'], PENDING_BILLING_INFO: ['Pembayaran bermasalah', 'bad'], PAUSED: ['Dijeda', ''], ADSET_PAUSED: ['Set iklan dijeda', ''], CAMPAIGN_PAUSED: ['Kampanye dijeda', ''], ARCHIVED: ['Diarsipkan', ''], DELETED: ['Dihapus', ''] };
const AK_JALAN = ['ACTIVE', 'PENDING_REVIEW', 'IN_PROCESS', 'PREAPPROVED', 'WITH_ISSUES', 'DISAPPROVED', 'PENDING_BILLING_INFO'];
const liveAktif = () => (LIVE.doc?.ads || []).filter(a => AK_JALAN.includes(a.status));
// Disetujui tapi belum tayang (owner 18 Des): iklan dari web / Ads Manager yang belum menayangkan apa pun diberi tanda sesuai status Meta.
const AK_PAUSE = ['PAUSED', 'ADSET_PAUSED', 'CAMPAIGN_PAUSED'];
const AK_WEB_ST = { belum: ['Disetujui · belum dipasang ke Meta', 'mid'], memasang: ['Sedang dipasang ke Meta', 'mid'], memproses: ['Meta memproses video', 'mid'], gagal: ['Gagal dipasang ke Meta', 'bad'], diarsipkan: ['Diarsipkan di Meta · pasang ulang', 'bad'], terpasang: ['Terpasang · menunggu data Meta', 'mid'] };
function akPra(a, k) {
  const st = a.status, imp = k?.t?.[1] || 0;
  if (imp) return null;
  if (st === 'PENDING_REVIEW') return ['Sedang ditinjau Meta', 'mid', 'Meta sedang meninjau materi iklan — biasanya selesai kurang dari 24 jam.'];
  if (st === 'IN_PROCESS') return ['Menyiapkan · diproses Meta', 'mid', 'Meta sedang menyiapkan iklan (memproses materi / perubahan). Setelah itu masuk tinjauan.'];
  if (st === 'PREAPPROVED') return ['Lolos tinjauan awal', 'mid', 'Lolos tinjauan awal Meta, menunggu mulai tayang.'];
  if (['DISAPPROVED', 'WITH_ISSUES', 'PENDING_BILLING_INFO'].includes(st)) return [AK_ST[st][0], 'bad', (st === 'DISAPPROVED' ? a.tinjau?.[0] : a.masalah?.[0]) || ''];
  if (st === 'ACTIVE') { const m = Date.parse(a.mulaiTs || ''); return m > Date.now() ? ['Terjadwal mulai ' + tglJam(new Date(m).toISOString()), 'mid', 'Iklan sudah aktif dan akan mulai tayang sesuai jadwal.'] : ['Aktif · menunggu tayang', 'mid', 'Lolos tinjauan dan aktif, Meta belum menayangkannya (biasanya beberapa menit sampai ±1 jam).']; }
  if (a.web && AK_PAUSE.includes(st)) return [st === 'PAUSED' ? 'Dijeda · belum diaktifkan' : AK_ST[st][0] + ' · belum tayang', '', 'Iklan sudah terpasang di Meta tapi masih dijeda, jadi belum tayang.'];
  return null;
}
// Baris "belum tayang": iklan Meta (punya status) + pengajuan web yang belum punya iklan di Meta.
function akPraList(all) {
  const L = LIVE.doc, ada = new Set((L?.ads || []).map(a => a.id)), W = Object.fromEntries((L?.web || []).map(w => [w.id, w]));
  const ads = all.filter(x => x.p).map(x => ({ id: x.a.id, nama: akNama(x.a), thumb: x.a.thumb, badge: x.p, w: W[x.a.web], a: x.a }));
  const web = S.akJenis === 'boost' ? [] : (L?.web || []).filter(w => !w.iklan || !ada.has(w.iklan)).map(w => ({ id: 'w' + w.id, nama: w.judul, thumb: '', badge: [...(AK_WEB_ST[w.mst] || [w.mst, '']), w.pesan || (w.mst === 'belum' ? 'Sudah disetujui, tapi belum dipasang ke Meta.' : w.mst === 'terpasang' ? 'Iklannya terbaca pada tarikan berikutnya (tiap jam).' : '')], w }));
  return [...web, ...ads];
}
function akPraHtml(list) {
  if (!list.length) return '';
  const bisa = w => w && (isPenyetuju() || (canBuat() && w.uid && w.uid === ME?.uid));
  const row = r => { const w = r.w, a = r.a, [lb, cl, ket] = r.badge, fix = bisa(w) && (w.mst !== 'terpasang' || AK_PAUSE.includes(a?.status)) ? w.id : '';
    const info = [w ? `disetujui ${tglJam(w.disetujui)}${w.penyetuju ? ' oleh ' + w.penyetuju : ''}` : a?.dibuat ? `dibuat ${tglJam(a.dibuat)}` : '', w?.pulih ? `dipulihkan dari arsip ${tglJam(w.pulih)}${w.pulihOleh ? ' oleh ' + w.pulihOleh : ''}` : '', a?.camp || '', w?.harian ? `${rp(w.harian)}/hari${w.hari ? ' × ' + fmt(w.hari) + ' hari' : ''}` : a?.harian ? `${rp(a.harian)}/hari` : a?.total ? `total ${rp(a.total)}` : '', w?.pengaju ? 'diajukan ' + w.pengaju : ''].filter(Boolean).join(' · ');
    const aksi = !fix ? '' : w.mst === 'gagal' ? 'Perbaiki / pasang lagi →' : w.mst === 'diarsipkan' ? 'Pasang ulang di Meta →' : w.mst === 'belum' ? 'Pasang di Meta →' : w.mst === 'memproses' ? 'Lanjutkan pemasangan →' : AK_PAUSE.includes(a?.status) ? 'Aktifkan →' : 'Buka →';
    return `<${fix ? `button type="button" data-tab="buat" data-akfix="${esc(fix)}" title="Buka pengajuan ini untuk ditindaklanjuti"` : 'div'} class="ia-pr${fix ? ' fix' : ''}"><span class="ia-rt">${r.thumb ? `<img src="${esc(r.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>
      <div class="ia-prn"><b>${esc(r.nama)}</b><small>${esc(info)}</small>${ket ? `<em>${esc(ket)}</em>` : ''}${aksi ? `<u>${aksi}</u>` : ''}</div><span class="mk-chip ${cl} ia-prb">${esc(lb)}</span></${fix ? 'button' : 'div'}>`; };
  return `<section class="mk-card ia-pra"><div class="ia-prh"><h3>Disetujui · belum tayang</h3><p>${fmt(list.length)} iklan · status mengikuti Meta, diperbarui tiap jam dan langsung setelah iklan dipasang dari web</p></div>${list.map(row).join('')}</section>`;
}
async function liveLoad(force) {
  // Satu kali per 5 menit kecuali dipaksa (tombol Muat ulang / jam 10 menit) — juga saat dokumennya belum ada,
  // supaya tidak terjadi muat-ulang berulang (bug 16 Des: dokumen kosong memicu baca Firestore terus-menerus).
  if (!LIVE_GET || LIVE.busy || (!force && LIVE.at && Date.now() - LIVE.at < 5 * 60e3)) return;
  LIVE.busy = true; LIVE.msg = ''; LIVE.at = Date.now();
  try { LIVE.doc = await LIVE_GET(); } catch (e) { LIVE.msg = 'Data iklan aktif gagal dimuat. Coba muat ulang.'; console.warn('iklan aktif', e); }
  const hi = hiSync();
  LIVE.busy = false; if (S.tab === 'aktif' || ADS_GRP.includes(S.tab) || (hi && HI_TABS.includes(S.tab))) render(); else { drawSubtabs(); akBadges(); }
}
// ---------- Hari ini (berjalan) — owner 18 Des: Meta Ads & Instagram diperbarui tiap jam 07–21 WIB ----------
// Ditarik fungsi mkLiveTarik bersama Iklan aktif (dokumen a2, field hariIni). Tidak masuk perbandingan periode;
// angka final hari ini masuk lewat tarikan pagi besok. Angka postingan IG 7 hari terakhir ikut diperbarui di tab Instagram.
const HI_TABS = ['ringkasan', 'ig', 'iklan'];
let HI_AT = '';
const hiData = () => { const h = LIVE.doc?.hariIni; return h && h.d === todayWIB() ? h : null; };
function hiSync() {
  const h = hiData(); if (!h || !D) return false;
  let ubah = HI_AT !== h.at; HI_AT = h.at;
  const ig = h.ig;
  if (ig && D.ig && D.ig._hi !== h.at) {
    D.ig._hi = h.at; ubah = true;
    if (ig.followers) D.ig.followers = ig.followers;
    const byId = new Map((D.ig.posts ||= []).map(p => [p.id, p]));
    for (const p of [...(ig.posts || [])].reverse()) {
      const o = byId.get(p.id);
      if (o) { for (const k of ['like', 'com', 'reach', 'views', 'saved', 'shares', 'inter']) if (p[k] != null) o[k] = p[k]; if (p.img && !o.img) o.img = p.img; }
      else D.ig.posts.unshift({ reach: 0, views: 0, saved: 0, shares: 0, inter: 0, ...p });
    }
  }
  if (ubah) { D.cache = {}; VCACHE.clear(); }
  return ubah;
}
function hiStrip(tab) {
  const h = hiData(); if (!h || !HI_TABS.includes(tab)) return '';
  const jam = new Date(h.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).replace(':', '.');
  const it = (l, v, sub) => `<div class="hi-m"><span>${l}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const A = h.ads, ig = h.ig, L = [];
  if (tab !== 'ig' && A) {
    L.push(it('Belanja iklan', rp(A[0]), A[0] ? 'semua akun iklan' : 'belum ada belanja'));
    L.push(it('Tayangan iklan', fmt(A[1]), A[2] ? `${fmt(A[2])} orang` : ''));
    L.push(it('Klik link', fmt(A[3]), A[3] ? `${rp(A[0] / A[3])} per klik` : ''));
    if (A[4]) L.push(it('Chat dari iklan', fmt(A[4])));
  }
  if (tab !== 'iklan' && ig) {
    const pagi = D.ig?.followersHist?.[D.until], sel = pagi ? ig.followers - pagi : null;
    L.push(it('Followers IG', fmt(ig.followers), sel != null ? `${sel >= 0 ? '+' : '−'}${fmt(Math.abs(sel))} sejak pagi` : ''));
    if (ig.reach != null) L.push(it('Jangkauan IG', fmt(ig.reach), '±24 jam terakhir'));
    const baru = (ig.posts || []).filter(p => p.d === h.d);
    L.push(it('Postingan IG hari ini', fmt(baru.length), baru.length ? `${fmt(baru.reduce((t, p) => t + (p.reach || 0), 0))} jangkauan` : ''));
  }
  if (!L.length) return '';
  return `<section class="hi-strip" aria-label="Hari ini, berjalan"><div class="hi-h"><b><i></i>Hari ini (berjalan)</b><span>per ${jam} WIB · diperbarui tiap jam 07–21 · belum masuk perbandingan, angka final masuk besok pagi</span></div><div class="hi-g">${L.join('')}</div></section>`;
}
// Notifikasi iklan butuh data iklan aktif walau tab lain yang dibuka: dimuat ringan (maks 1× per 5 menit, 1 dokumen).
setInterval(() => { if (D && !document.hidden && canTab('aktif')) liveLoad(); }, 15 * 60e3);
setInterval(() => { if (S.tab === 'aktif' && !document.hidden) liveLoad(true); }, 10 * 60e3);
// Hasil utama iklan menurut tujuannya: [nama, indeks di baris harian [belanja, tayang, jangkau, klik, chat, interaksi], per]
const akHasil = a => /REACH|IMPRESSION|AWARENESS/.test(a.goal + ' ' + a.obj) ? ['jangkauan', 2, 1000] : /MESSAG|CONVERSATION/.test(a.goal + ' ' + a.obj) || (a.tot?.[4] || 0) > 0 ? ['chat', 4, 1] : /ENGAGEMENT/.test(a.obj) && !/LINK/.test(a.goal) ? ['interaksi', 5, 1] : ['klik link', 3, 1];
// Biaya "biasanya" per jenis hasil = median dari riwayat iklan kita (per bulan per iklan, belanja ≥ Rp50 rb).
let AK_BM = null;
function akPatokan() {
  if (AK_BM) return AK_BM; const L = { chat: [], 'klik link': [], jangkauan: [], interaksi: [] }, med = a => { if (!a.length) return null; a.sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
  for (const ad of D.m.ads?.ads || []) for (const v of Object.values(ad.mo || {})) { const [sp, , rc, lk, eng, msg] = v; if (sp < 50000) continue;
    if (msg >= 3) L.chat.push(sp / msg); if (lk >= 10) L['klik link'].push(sp / lk); if (rc >= 1000) L.jangkauan.push(sp / rc * 1000); if (eng >= 20) L.interaksi.push(sp / eng); }
  return (AK_BM = Object.fromEntries(Object.entries(L).map(([k, a]) => [k, med(a)])));
}
const akJamWIB = () => { const d = new Date(Date.now() + 7 * 36e5); return d.getUTCHours() + d.getUTCMinutes() / 60; };
function akHitung(a) {
  const today = LIVE.doc.today, H = a.hari || {}, ds = Object.keys(H).sort(), [hn, hi, per] = akHasil(a), bm = akPatokan()[hn];
  const sumD = list => list.reduce((t, d) => { const r = H[d]; for (let i = 0; i < 6; i++) t[i] += r?.[i] || 0; return t; }, [0, 0, 0, 0, 0, 0]);
  const full = ds.filter(d => d < today), d3 = full.slice(-3), awal = full.filter(d => (H[d]?.[1] || 0) >= 500).slice(0, 3), d7 = ds.filter(d => d >= addDays(today, -6));
  const t = a.tot || [0, 0, 0, 0, 0, 0, 0], r3 = sumD(d3), r7 = sumD(d7), rA = sumD(awal), now = H[today] || [0, 0, 0, 0, 0, 0];
  const hasilTot = hi === 2 ? t[2] : t[hi], hasil3 = r3[hi], cpr = hasilTot ? t[0] / hasilTot * per : null, cpr3 = hasil3 ? r3[0] / hasil3 * per : null;
  const ctr = t[1] ? t[3] / t[1] : null, ctr3 = r3[1] ? r3[3] / r3[1] : null, ctrA = rA[1] ? rA[3] / rA[1] : null, freq = t[6] || (t[2] ? t[1] / t[2] : 0);
  const mulai = a.mulai ? a.mulai.slice(0, 10) : a.created, selesai = a.selesai ? a.selesai.slice(0, 10) : '';
  const hariKe = mulai ? daysBetween(mulai, today) + 1 : null, lama = mulai && selesai ? daysBetween(mulai, selesai) + 1 : null;
  const W = [];   // [tingkat bad|mid|info|good, teks]
  if (a.status === 'DISAPPROVED') W.push(['bad', `Ditolak Meta${a.tinjau?.length ? ': ' + a.tinjau[0] : ''}. Perbaiki materi lalu ajukan ulang di Ads Manager.`]);
  else if (a.status === 'WITH_ISSUES' || a.status === 'PENDING_BILLING_INFO') W.push(['bad', `${AK_ST[a.status][0]}${a.masalah?.length ? ': ' + a.masalah[0] : ''}.`]);
  else if (['PENDING_REVIEW', 'IN_PROCESS', 'PREAPPROVED'].includes(a.status)) W.push(['mid', 'Sedang ditinjau Meta, biasanya selesai kurang dari 24 jam.']);
  if (a.status === 'ACTIVE') {
    const jam = akJamWIB();
    if (jam >= 12 && !now[0]) W.push(['bad', 'Belum tayang sama sekali hari ini (sudah lewat pukul 12.00).']);
    else if (a.harian && !a.cbo && jam >= 14 && now[0] < a.harian * (jam / 24) * .35) W.push(['mid', `Belanja hari ini baru ${rp(now[0])} dari ${rp(a.harian)} — penayangan tersendat.`]);
    if (freq >= 3.5) W.push(['bad', `Rata-rata orang sudah melihat iklan ini ${freq.toFixed(1).replace('.', ',')}× — saatnya ganti materi.`]);
    else if (freq >= 2.5) W.push(['mid', `Frekuensi ${freq.toFixed(1).replace('.', ',')}× mulai tinggi — siapkan materi pengganti.`]);
    if (d3.length >= 2 && r3[0] >= (bm || 30000) * 3 / per && !hasil3) W.push(['bad', `${d3.length} hari terakhir belanja ${rp(r3[0])} tanpa ${hn}.`]);
    else if (bm && cpr3 && cpr3 > bm * 1.5 && hasil3 >= 2) W.push(['mid', `Biaya per ${hn}${per > 1 ? ' (per 1.000)' : ''} 3 hari terakhir ${rp(cpr3)}, lebih mahal dari biasanya ${rp(bm)}.`]);
    if (ctrA && ctr3 && awal.length === 3 && d3.length === 3 && !d3.some(d => awal.includes(d)) && ctr3 < ctrA * .7) W.push(['mid', `Klik melemah: CTR 3 hari terakhir ${pctTxt(ctr3, 2)} vs ${pctTxt(ctrA, 2)} di awal tayang.`]);
    if (a.belajar === 'LEARNING') W.push(['info', 'Masih fase belajar Meta — hindari mengubah budget/sasaran 3–7 hari.']);
    else if (a.belajar === 'FAIL') W.push(['mid', 'Belajar terbatas: hasil terlalu sedikit untuk dioptimalkan Meta — pertimbangkan budget lebih besar atau sasaran lebih luas.']);
    if (selesai && selesai >= today && daysBetween(today, selesai) <= 2) W.push(['info', `Berakhir ${selesai === today ? 'hari ini' : dLabelY(selesai)}.`]);
    if (!W.some(w => w[0] === 'bad' || w[0] === 'mid') && bm && cpr && cpr <= bm * .9 && hasilTot >= 3) W.push(['good', `Lebih hemat dari biasanya: ${rp(cpr)} per ${hn}${per > 1 ? ' (per 1.000)' : ''} vs ${rp(bm)}.`]);
  }
  const skor = W.some(w => w[0] === 'bad') ? 0 : W.some(w => w[0] === 'mid') ? 1 : 2;
  return { ds, H, hn, hi, per, bm, t, r7, now, hasilTot, cpr, ctr, freq, mulai, selesai, hariKe, lama, W, skor };
}
function akBars(a, k) {   // belanja per hari 14 hari terakhir (batang) — tooltip berisi belanja & hasil
  const today = LIVE.doc.today, days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13)), v = days.map(d => k.H[d]?.[0] || 0), mx = Math.max(...v, 1);
  return `<div class="ak-bars" role="img" aria-label="Belanja per hari 14 hari terakhir">${days.map((d, i) => `<span title="${esc(dLabelY(d))}${d === today ? ' (berjalan)' : ''} · belanja ${rpFull(v[i])} · ${fmt(k.H[d]?.[k.hi] || 0)} ${k.hn}"><i class="${d === today ? 'now' : ''}" style="height:${v[i] ? Math.max(6, v[i] / mx * 100) : 0}%"></i></span>`).join('')}</div>
    <div class="ak-bx"><span>${esc(dLabelY(days[0]).replace(/ \d{4}$/, ''))}</span><span>hari ini</span></div>`;
}
// ---------- Analisa 12 jam (owner 17 Des, sebelumnya 24 jam): boros · kurang perform · bagus (scale up), dinilai setelah 12 jam tayang ----------
const AK_JAM = 12, AK_MS = AK_JAM * 36e5;
const akTs = x => x ? Date.parse(String(x).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) || 0 : 0;
const akSejak = a => Math.max(akTs(a.mulaiTs), akTs(a.dibuat)) || null;   // iklan mulai boleh tayang
// Putusan (owner 16 Des): retensi video dinilai DULU, baru biaya & klik. Filter: Perform · Kurang perform · Hentikan / revisi.
const AK_V = { stop: ['Hentikan / revisi', 'bad', 0], kurang: ['Kurang perform', 'mid', 1], masalah: ['Bermasalah', 'bad', 2], tinjau: ['Ditinjau Meta', 'mid', 3], perform: ['Perform · scale up', 'good', 4],
  catatan: ['Perform · ada catatan', 'good', 5], wajar: ['Wajar', '', 6], data: ['Belum cukup data', '', 7], tunggu: ['Belum dinilai', '', 8] };
const AK_PERLU = ['stop', 'kurang', 'masalah'];
// Penilaian per iklan cukup ikon kecil; klik ikon → alasan & saran muncul di bawah barisnya (owner 17 Des).
const AK_SIM = { stop: '✕', kurang: '!', masalah: '⚠', tinjau: '◷', perform: '↑', catatan: '✓', wajar: '✓', data: '…', tunggu: '◷' }, AK_VP = new Set();
const akViTog = e => { const b = e.target.closest?.('[data-akvi]'); if (!b || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return; e.stopPropagation(); e.preventDefault(); const r = b.closest('.ia-row'), id = r.dataset.akrow, on = r.classList.toggle('vp'); on ? AK_VP.add(id) : AK_VP.delete(id); };
document.addEventListener('click', akViTog, true); document.addEventListener('keydown', akViTog, true);
let AK_CTR = null;
function akCtrPatokan() {   // CTR link median iklan kita (per bulan per iklan, belanja ≥ Rp50 rb)
  if (AK_CTR != null) return AK_CTR; const L = [];
  for (const ad of D.m.ads?.ads || []) for (const v of Object.values(ad.mo || {})) if (v[0] >= 50000 && v[1] >= 2000) L.push(v[3] / v[1]);
  L.sort((x, y) => x - y); return (AK_CTR = L.length ? L[Math.floor(L.length / 2)] : 0);
}
const akDtk = v => `${String(Math.round(v * 10) / 10).replace('.', ',')} dtk`;
// Detik ke-x pada kurva Meta: 0–14 per detik, lalu 15–20, 20–25, 25–30, 30–40, 40–50, 50–60, 60+.
const akKX = i => i < 15 ? i : [15, 20, 25, 30, 40, 50, 60][i - 15] ?? 60 + (i - 21) * 10;
function akKurvaDi(c, dtk) { if (!c?.length) return null; let y = c[0]; for (let i = 0; i < c.length; i++) { if (akKX(i) > dtk) break; y = c[i]; } return y; }
// Rapor retensi 0–100 dari 5 ukuran (patokan umum iklan Reels/Stories; lemah → bagus dipetakan linear 0 → 1).
const AK_RT = [
  ['hook', 'Hook (≥3 dtk / tayangan)', .30, .12, .30, x => pctTxt(x)],
  ['tahan', 'Bertahan sampai detik 10', .20, 5, 25, x => `${Math.round(x)}%`],
  ['rata', 'Rata-rata tonton vs durasi', .25, .06, .25, x => pctTxt(x)],
  ['p25', 'Menonton ≥25% video', .15, .05, .25, x => pctTxt(x)],
  ['thru', 'ThruPlay (≥15 dtk / selesai)', .10, .03, .15, x => pctTxt(x)],
];
const AK_RT_MIN = 40;   // minimal pemutaran supaya retensi boleh dinilai
function akRetensi(a, k) {
  const v = a.vid; if (!v || a.type !== 'video') return null;
  const imp = k.t[1], putar = v.putar || 0, dur = a.durasi || 0;
  const x = { hook: imp ? v.tonton3 / imp : null, tahan: akKurvaDi(v.kurva, dur ? Math.min(10, dur / 2) : 10), rata: dur && v.rata ? Math.min(1, v.rata / dur) : null,
    p25: putar ? v.p[0] / putar : null, thru: putar ? v.thru / putar : null };
  const bag = AK_RT.map(([key, nama, w, lo, hi, f]) => { const val = x[key]; return { key, nama, w, val, teks: val == null ? '—' : f(val), s: val == null ? null : Math.max(0, Math.min(1, (val - lo) / (hi - lo))) }; });
  const ada = bag.filter(b => b.s != null), wt = sum(ada.map(b => b.w)) || 1;
  const skor = ada.length ? Math.round(sum(ada.map(b => b.s * b.w)) / wt * 100) : null;
  const half = (v.kurva || []).findIndex(y => y < 50), lemah = [...ada].sort((p, q) => p.s - q.s)[0];
  return { skor, bag, cukup: putar >= AK_RT_MIN, putar, half: half >= 0 ? akKX(half) : null, lemah, dur };
}
function akSaranRetensi(R, a) {
  const w = R.lemah?.key, dur = R.dur, v = a.vid;
  if (w === 'hook') return 'Revisi 1–2 detik pertama: langsung tampilkan produk/promo, teks besar di tengah layar, tanpa intro logo.';
  if (w === 'tahan') return 'Pembuka sudah membuat orang berhenti, tapi detik 3–10 kehilangan penonton — masuk ke inti (produk, harga, promo) lebih cepat.';
  if (w === 'rata') return `Rata-rata hanya ditonton ${akDtk(v.rata || 0)}${dur ? ` dari ${akDtk(dur)}` : ''} — pesan utama (produk, promo, lokasi) perlu muncul di 3 detik awal dan tempo dipercepat.`;
  if (w === 'p25' || w === 'thru') return 'Bagian tengah video kurang menahan penonton — tambah teks/subtitle dan pergantian gambar lebih cepat supaya tetap jelas tanpa suara.';
  return 'Perbaiki pembuka dan percepat alur video.';
}
// Catatan retensi untuk iklan yang sudah perform (owner 18 Des): sebut ukuran yang masih lemah, bukan "potong video".
function akCatatanRetensi(R, a) {
  const b = Object.fromEntries(R.bag.map(x => [x.key, x])), L = [];
  if (b.hook.val != null && b.hook.val < .25) L.push(['hook masih lemah', `Hook masih lemah: baru ${b.hook.teks} penonton bertahan ≥3 detik (bagus ≥25–30%) — perkuat 1–2 detik pertama.`]);
  if (b.tahan.val != null && b.tahan.val < 15) L.push(['penonton banyak pergi sebelum detik 10', `Penonton banyak pergi sebelum detik 10 (tinggal ${b.tahan.teks}, bagus ≥15–25%) — detik 3–10 perlu lebih menarik.`]);
  if (!L.length && b.p25.s != null && b.p25.s < .5) L.push(['bagian tengah video', `Sedikit yang menonton sampai seperempat video (${b.p25.teks}) — bagian tengah kurang menahan penonton.`]);
  if (!L.length && b.rata.s != null && b.rata.s < .5) L.push(['pesan utama di 3 detik awal', `Rata-rata ditonton ${akDtk(a.vid?.rata || 0)} — pesan utama (produk, promo, lokasi) perlu muncul di 3 detik awal.`]);
  return L;
}
// Syarat scale up (owner 18 Des: jangan terlalu mudah): biaya hemat + retensi ≥50 + hasil cukup + tayang ≥24 jam + frekuensi < 2,5.
const AK_SCALE_RT = 50, AK_SCALE_JAM = 24, AK_SCALE_HASIL = { 'klik link': 50, interaksi: 50, chat: 5, jangkauan: 3000 };
function akNilai(a, k, peerMed) {
  const st = a.status, sejak = akSejak(a), siap = sejak ? sejak + AK_MS : null, out = { v: 'wajar', alasan: [], saran: '', siap, sejak, R: null };
  if (['DISAPPROVED', 'WITH_ISSUES', 'PENDING_BILLING_INFO'].includes(st)) { out.v = 'masalah'; out.alasan.push(k.W.find(w => w[0] === 'bad')?.[1] || AK_ST[st]?.[0] || st); return out; }
  if (st !== 'ACTIVE') { out.v = 'tinjau'; out.alasan.push('Sedang ditinjau Meta, biasanya selesai kurang dari 24 jam.'); return out; }
  const R = out.R = akRetensi(a, k);
  if (!k.t[0]) { out.v = 'tunggu'; out.alasan.push('Belum tayang — belum ada belanja.'); return out; }
  if (siap && Date.now() < siap) { out.v = 'tunggu'; out.alasan.push(`Dianalisa setelah ${AK_JAM} jam tayang (${tglJam(new Date(siap).toISOString())}).`); return out; }
  const ref = k.bm || peerMed || null, sp = k.t[0], h = k.hasilTot, cpr = k.cpr, per1k = k.per > 1, unit = `${k.hn}${per1k ? ' (per 1.000 orang)' : ''}`;
  const cukup = per1k ? h >= 3000 : h >= 3, minSp = Math.max((ref || 20000) * (per1k ? 3 : 1.5), 15000);
  const ctrRef = akCtrPatokan(), imp = k.t[1];
  // 1) Biaya: boros / hemat
  let biaya = null, biayaTx = '';
  if (!h && sp >= minSp) { biaya = 'boros'; biayaTx = `Belanja ${rp(sp)} belum menghasilkan ${k.hn}${ref ? ` (biasanya 1 ${k.hn} ±${rp(ref)})` : ''}.`; }
  else if (h && ref && cpr > ref * 1.6 && (per1k || h >= 2)) { biaya = 'boros'; biayaTx = `Biaya per ${unit} ${rp(cpr)} — ${String(Math.round(cpr / ref * 10) / 10).replace('.', ',')}× lebih mahal dari biasanya (${rp(ref)}).`; }
  else if (h && peerMed && cpr > peerMed * 2 && sp >= 10000) { biaya = 'boros'; biayaTx = `Paling mahal di kampanye ini: ${rp(cpr)} per ${unit} vs rata-rata kampanye ${rp(peerMed)}.`; }
  else if (cukup && cpr && ((ref && cpr <= ref * .8) || (peerMed && cpr <= peerMed * .6))) { biaya = 'hemat'; biayaTx = `Biaya per ${unit} ${rp(cpr)}${ref ? ` — lebih hemat dari biasanya ${rp(ref)}` : ` vs rata-rata kampanye ${rp(peerMed)}`}, ${fmt(h)} ${k.hn} sejauh ini.`; }
  else if (h) biayaTx = `Biaya per ${unit} ${rp(cpr)}${ref ? ` (biasanya ${rp(ref)})` : ''}, ${fmt(h)} ${k.hn} sejauh ini.`;
  else if (sp) biayaTx = `Belanja ${rp(sp)}, belum ada ${k.hn}.`;
  const klikLemah = ctrRef && imp >= 1500 && k.ctr != null && k.ctr < ctrRef * .5, freqTinggi = k.freq >= 3.5;
  const scaleUp = () => {
    const maks = ATUR.iklanHarianMaks || Infinity, naik = x => Math.min(maks, Math.round(x * 1.2 / 1000) * 1000);
    let t = a.cbo ? 'Budget dibagi di tingkat kampanye: naikkan budget kampanye ±20%, dan jeda iklan yang perlu dihentikan di kampanye ini supaya budget mengalir ke iklan ini.'
      : a.harian ? (naik(a.harian) > a.harian ? `Naikkan budget harian ${rp(a.harian)} → ${rp(naik(a.harian))} (+20%). Tunggu 2–3 hari sebelum menaikkan lagi supaya fase belajar Meta tidak terulang.` : `Budget harian sudah di batas maksimal ${rp(maks)} — perpanjang jadwal atau duplikat ke outlet lain.`)
      : a.total ? 'Tambah total budget atau perpanjang jadwal selesai — iklan ini efisien.' : 'Naikkan budget ±20% bertahap.';
    if (k.freq >= 2.5) t += ` Frekuensi sudah ${k.freq.toFixed(1).replace('.', ',')}× — sambil naik budget, perluas sasaran.`;
    return t;
  };
  // 2) Retensi video dulu
  if (R) {
    if (!R.cukup) {
      if (biaya === 'boros') { out.v = 'stop'; out.alasan.push(biayaTx, `Retensi belum bisa dinilai (baru ${fmt(R.putar)} pemutaran, perlu ±${AK_RT_MIN}).`); out.saran = 'Hentikan sementara atau ganti materi — belanja jalan tapi belum ada hasil.'; return out; }
      out.v = 'data'; out.alasan.push(`Retensi belum bisa dinilai: baru ${fmt(R.putar)} pemutaran (perlu ±${AK_RT_MIN}).`); if (biayaTx) out.alasan.push(biayaTx); return out;
    }
    const rtTx = `Retensi ${R.skor}/100 — hook ${R.bag[0].teks}, bertahan sampai detik 10: ${R.bag[1].teks}, rata-rata ${akDtk(a.vid.rata || 0)}${R.dur ? ` dari ${akDtk(R.dur)}` : ''}${R.half != null ? `, separuh penonton pergi sebelum detik ${R.half}` : ''}.`;
    out.alasan.push(rtTx); if (biayaTx) out.alasan.push(biayaTx);
    if (klikLemah) out.alasan.push(`CTR ${pctTxt(k.ctr, 2)}, kurang dari separuh biasanya (${pctTxt(ctrRef, 2)}).`);
    const umurJam = sejak ? (Date.now() - sejak) / 36e5 : 0, hasilMin = AK_SCALE_HASIL[k.hn] || 10, traffic = k.hn === 'klik link';
    const belum = [];   // alasan belum boleh scale up
    if (biaya !== 'hemat') belum.push('biaya per hasil belum di bawah biasanya');
    if (R.skor < AK_SCALE_RT) belum.push(`retensi ${R.skor}/100 (perlu ≥${AK_SCALE_RT})`);
    if ((h || 0) < hasilMin) belum.push(`baru ${fmt(h || 0)} ${k.hn} (perlu ±${fmt(hasilMin)})`);
    if (umurJam < AK_SCALE_JAM) belum.push(`baru tayang ${Math.floor(umurJam)} jam (tunggu ${AK_SCALE_JAM} jam)`);
    if (k.freq >= 2.5) belum.push(`frekuensi ${k.freq.toFixed(1).replace('.', ',')}×`);
    const catatan = () => { const c = akCatatanRetensi(R, a); out.v = 'catatan'; out.alasan.push(...c.map(x => x[1]));
      out.saran = `Pertahankan budget sekarang — belum scale up (${belum.join(', ')}).${c.length ? ' Perbaiki dulu: ' + c.map(x => x[0]).join(', ') + '.' : ''}`; };
    if (biaya === 'boros') {
      if (R.skor >= 60) { out.v = 'kurang'; out.saran = 'Videonya ditonton, tapi tidak menghasilkan — periksa ajakan (CTA), caption, dan sasaran/radius outlet.'; }
      else { out.v = 'stop'; out.saran = (R.skor >= 35 ? 'Revisi materi: ' : 'Hentikan iklan ini, lalu pasang versi revisi. ') + akSaranRetensi(R, a); }
    } else if (!belum.length) { out.v = 'perform'; out.saran = scaleUp(); }
    else if (biaya === 'hemat' && (R.skor >= 35 || traffic)) catatan();
    else if (biaya === 'hemat') { out.v = 'kurang'; out.saran = 'Biaya masih murah, tapi videonya cepat ditinggal — ' + akSaranRetensi(R, a).toLowerCase(); }
    else if (R.skor >= 60 && !h) { out.v = 'data'; out.saran = 'Retensi bagus — pertahankan dan tunggu hasil (chat/klik) terkumpul sebelum menilai biaya.'; }
    else if (R.skor >= 60) catatan();
    else if (R.skor >= 35) { out.v = 'kurang'; out.saran = akSaranRetensi(R, a); }
    else { out.v = 'stop'; out.saran = 'Revisi videonya: ' + akSaranRetensi(R, a); }
    if (freqTinggi) out.alasan.push(`Frekuensi ${k.freq.toFixed(1).replace('.', ',')}× — orang yang sama melihat terlalu sering.`);
    return out;
  }
  // 3) Iklan gambar / tanpa data video: biaya & klik
  if (biaya === 'boros') { out.v = 'stop'; out.alasan.push(biayaTx); out.saran = a.cbo ? 'Jeda iklan ini supaya budget kampanye pindah ke iklan lain yang lebih hemat, atau ganti materinya.' : 'Turunkan budget atau jeda, lalu uji materi/teks baru.'; return out; }
  if (klikLemah || freqTinggi) { out.v = 'kurang'; if (biayaTx) out.alasan.push(biayaTx);
    if (klikLemah) out.alasan.push(`CTR ${pctTxt(k.ctr, 2)}, kurang dari separuh biasanya (${pctTxt(ctrRef, 2)}) — orang melihat tapi tidak tertarik klik.`);
    if (freqTinggi) out.alasan.push(`Frekuensi ${k.freq.toFixed(1).replace('.', ',')}× — orang yang sama melihat terlalu sering.`);
    out.saran = 'Ganti gambar/teks, atau perluas sasaran.'; return out; }
  if (biaya === 'hemat') { out.v = 'perform'; out.alasan.push(biayaTx); out.saran = scaleUp(); return out; }
  if (!cukup && sp < minSp * 2) { out.v = 'data'; out.alasan.push(`Baru ${fmt(h)} ${k.hn} dari belanja ${rp(sp)} — belum cukup untuk dinilai.`); }
  else out.alasan.push(biayaTx || 'Performa sesuai rata-rata.');
  return out;
}
// Semua iklan dinilai sekaligus (butuh rata-rata per kampanye) — disimpan per versi data.
let AK_ALL = null;
function akSemua() {
  if (AK_ALL?.doc === LIVE.doc && AK_ALL.min === Math.floor(Date.now() / 6e4)) return AK_ALL.list;
  const list = (LIVE.doc?.ads || []).map(a => ({ a, k: akHitung(a) })), byCamp = {};
  for (const x of list) if (x.a.status === 'ACTIVE' && x.k.cpr && Date.now() >= (akSejak(x.a) || 0) + AK_MS) (byCamp[x.a.camp] ||= []).push(x.k.cpr);
  const med = arr => { if (!arr || arr.length < 3) return null; const s = [...arr].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  for (const x of list) x.n = akNilai(x.a, x.k, med(byCamp[x.a.camp]));
  AK_ALL = { doc: LIVE.doc, min: Math.floor(Date.now() / 6e4), list }; return list;
}
// ---------- Notifikasi iklan (lonceng + badge tab) ----------
const AK_SEEN_KEY = 'mk-ak-lihat';
const akSeen = () => { try { return new Set(JSON.parse(localStorage.getItem(AK_SEEN_KEY) || '[]')); } catch { return new Set(); } };
function akNotif() {
  if (!LIVE.doc || !canTab('aktif')) return [];
  return akSemua().filter(x => AK_JALAN.includes(x.a.status) && ['stop', 'kurang', 'perform'].includes(x.n.v))
    .map(x => ({ id: `ak:${x.a.id}:${x.n.v}`, ad: x.a.id, boost: !!x.a.boost, v: x.n.v, nama: x.a.name || x.a.title || 'Iklan', camp: x.a.camp, alasan: x.n.alasan[0] || '', saran: x.n.saran, pada: new Date(x.n.siap || Date.now()).toISOString() }))
    .sort((p, q) => AK_V[p.v][2] - AK_V[q.v][2] || q.pada.localeCompare(p.pada));
}
const akBaru = () => { const s = akSeen(); return akNotif().filter(x => !s.has(x.id)).length; };
function akTandaiLihat() { try { const s = akSeen(); for (const x of akNotif()) s.add(x.id); localStorage.setItem(AK_SEEN_KEY, JSON.stringify([...s].slice(-500))); } catch {} }
function akBadges() {
  belBadge();
  const btn = document.querySelector('.mk-tabs [data-tab="iklan"]'); if (!btn) return;
  let b = btn.querySelector('#mk-ak-badge'); if (!b) { b = document.createElement('b'); b.id = 'mk-ak-badge'; b.hidden = true; btn.append(' ', b); }
  const n = LIVE.doc && canTab('aktif') ? akSemua().filter(x => AK_JALAN.includes(x.a.status) && AK_PERLU.includes(x.n.v)).length : 0;
  b.hidden = !n; b.textContent = n; btn.title = n ? `Iklan Meta · ${n} iklan berjalan perlu dicek` : 'Iklan Meta';
}
function akBelItem(x) {
  const w = belWaktu(x.pada), [nm, cls] = AK_V[x.v], ik = x.v === 'perform' ? ['↗', 'ok'] : x.v === 'stop' ? ['✕', 'no'] : ['!', 'aju'], baru = !akSeen().has(x.id);
  return `<button type="button" class="nt-it ak-nt${baru ? ' baru' : ''}" data-aknotif="${esc(x.ad)}">
    <span class="nt-ic ${ik[1]}">${ik[0]}</span><span class="nt-b"><span class="nt-k"><b>${esc(x.nama)}</b>${x.boost ? ' · Boost' : ''} · <span class="mk-chip ${cls}">${nm}</span></span>
    <span class="nt-j">${esc(x.alasan)}</span>${x.saran ? `<span class="nt-c">${x.v === 'perform' ? 'Rekomendasi' : 'Saran'}: ${esc(x.saran)}</span>` : ''}
    <span class="nt-w">${esc(x.camp)} · dianalisa ${esc(w.full)}</span></span>${baru ? '<i class="nt-dot" aria-label="baru"></i>' : ''}</button>`;
}
document.addEventListener('click', e => { const it = e.target.closest('[data-aknotif]'); if (!it) return; belTutup(); akBuka(it.dataset.aknotif); });
function akBuka(id) {
  S.akOpen = id; S.akF = ''; S.akJenis = (LIVE.doc?.ads || []).find(a => a.id === id)?.boost ? 'boost' : 'meta'; if (S.tab !== 'aktif') switchTab('aktif'); render();
  setTimeout(() => { const r = document.querySelector(`[data-akrow="${CSS.escape(id)}"]`); if (r) { scrollTo({ top: r.getBoundingClientRect().top + scrollY - 90 }); r.classList.add('pp-flash'); setTimeout(() => r.classList.remove('pp-flash'), 1800); } }, 60);
}
// ---------- Tampilan: ringkas per kampanye, klik baris → rincian ----------
const akNama = a => a.name || a.title || 'Iklan';
const akObj = o => ({ OUTCOME_ENGAGEMENT: 'Interaksi', OUTCOME_TRAFFIC: 'Traffic', OUTCOME_AWARENESS: 'Awareness', OUTCOME_LEADS: 'Prospek', OUTCOME_SALES: 'Penjualan', MESSAGES: 'Pesan', LINK_CLICKS: 'Klik link', POST_ENGAGEMENT: 'Interaksi', REACH: 'Jangkauan' }[o] || String(o || '').replace(/^OUTCOME_/, '').toLowerCase());
function akKurva(a) {   // kurva retensi: % penonton yang masih menonton di detik ke-x
  const c = a.vid?.kurva || []; if (c.length < 3 || !c[0]) return '';
  const X = c.map((_, i) => i < 15 ? i : [15, 20, 25, 30, 40, 50, 60][i - 15] ?? 60 + (i - 21) * 10), dur = a.durasi || X.at(-1), mx = Math.max(5, Math.min(dur, X.at(-1)));
  const pts = X.map((x, i) => [x, c[i]]).filter(([x]) => x <= mx + .01);
  const W = 300, Hh = 96, px = x => 30 + x / mx * (W - 40), py = y => 8 + (100 - y) / 100 * (Hh - 26);
  const line = pts.map(([x, y]) => `${px(x).toFixed(1)},${py(y).toFixed(1)}`).join(' ');
  const half = pts.find(([, y]) => y < 50)?.[0], last = [...pts].reverse().find(([, y]) => y > 0)?.[0], rata = a.vid.rata;
  const ticks = [0, 3, 5, 10, 15, 30, 45, 60].filter(t => t <= mx).filter((t, i, arr) => i === 0 || px(t) - px(arr[i - 1]) > 18);
  return `<div class="ia-curve"><svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Kurva tonton: persen penonton per detik">
    ${[100, 50, 0].map(y => `<line x1="30" x2="${W - 10}" y1="${py(y)}" y2="${py(y)}" class="${y === 50 ? 'mid' : 'g'}"/><text x="25" y="${py(y) + 3}" text-anchor="end">${y}%</text>`).join('')}
    ${ticks.map(t => `<text x="${px(t)}" y="${Hh - 4}" text-anchor="middle">${t}s</text>`).join('')}
    <polygon points="${px(pts[0][0])},${py(0)} ${line} ${px(pts.at(-1)[0])},${py(0)}" class="ar"/><polyline points="${line}" class="ln"/>
    ${rata && rata <= mx ? `<line x1="${px(rata)}" x2="${px(rata)}" y1="${py(100)}" y2="${py(0)}" class="avg"/>` : ''}
    ${pts.map(([x, y]) => `<circle cx="${px(x)}" cy="${py(y)}" r="5" class="hit"><title>Detik ${x}: ${y}% penonton masih menonton</title></circle>`).join('')}
  </svg><p>${half != null ? `Separuh penonton berhenti sebelum <b>detik ${half}</b>. ` : 'Lebih dari separuh penonton bertahan sampai akhir data. '}${last != null ? `Penonton terlama sampai ±<b>detik ${last}</b>${a.durasi ? ` dari ${akDtk(a.durasi)}` : ''}.` : ''}${rata ? ` Garis putus = rata-rata ${akDtk(rata)}.` : ''}</p></div>`;
}
function akRapor(a, k) {   // rapor retensi: skor 0–100 + 5 ukuran dengan batang
  const R = akRetensi(a, k); if (!R || R.skor == null) return '';
  const cls = R.skor >= 60 ? 'good' : R.skor >= 35 ? 'mid' : 'bad';
  return `<div class="ia-rapor"><div class="ia-rs ${cls}"><b>${R.skor}</b><span>/100</span><small>Skor retensi${R.cukup ? '' : ` · data tipis (${fmt(R.putar)} pemutaran)`}</small></div>
    <div class="ia-rb">${R.bag.map(b => `<div title="Patokan: ${b.key === 'tahan' ? AK_RT.find(r => r[0] === b.key)[3] + '% lemah → ' + AK_RT.find(r => r[0] === b.key)[4] + '% bagus' : pctTxt(AK_RT.find(r => r[0] === b.key)[3]) + ' lemah → ' + pctTxt(AK_RT.find(r => r[0] === b.key)[4]) + ' bagus'}"><span>${b.nama}</span><i><b class="${b.s == null ? '' : b.s >= .6 ? 'good' : b.s >= .3 ? 'mid' : 'bad'}" style="width:${b.s == null ? 0 : Math.max(4, b.s * 100)}%"></b></i><em>${b.teks}</em></div>`).join('')}</div></div>`;
}
function akVideo(a, k) {
  const v = a.vid; if (!v) return a.type === 'video' ? '<p class="ia-note">Data tonton video belum tersedia (iklan baru tayang atau belum ada yang memutar).</p>' : '';
  const imp = k.t[1], hook = imp ? v.tonton3 / imp : null, base = v.putar || v.tonton3 || 1;
  const m = (l, val, sub) => `<div class="ak-m"><span>${l}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const fun = [['25%', v.p[0]], ['50%', v.p[1]], ['75%', v.p[2]], ['95%', v.p[3]], ['Selesai', v.p[4]]];
  return `<div class="ia-sec"><h4>Video${a.durasi ? ` · ${akDtk(a.durasi)}` : ''}</h4>
    <div class="ak-ms">${m('Rata-rata ditonton', v.rata ? akDtk(v.rata) : '—', a.durasi && v.rata ? `${pctTxt(Math.min(1, v.rata / a.durasi))} dari durasi` : '')}${m('Ditonton ≥3 detik', fmt(v.tonton3), hook != null ? `${pctTxt(hook)} dari tayangan (hook)` : '')}${m('Diputar', fmt(v.putar), v.thru ? `${fmt(v.thru)} ThruPlay (≥15 dtk/selesai)` : 'ThruPlay 0')}</div>
    ${akRapor(a, k)}${akKurva(a)}
    <div class="ia-fun">${fun.map(([l, n]) => `<div><span>${l}</span><i><b style="width:${Math.min(100, n / base * 100)}%"></b></i><em>${fmt(n)} · ${pctTxt(n / base)}</em></div>`).join('')}<small>Penonton yang sampai titik itu (dari ${fmt(base)} pemutaran)</small></div></div>`;
}
function akTempat(a, k) {
  const T = a.tempat || []; if (!T.length) return '';
  const tot = sum(T.map(r => r[1])) || 1, hasil = k.hn === 'chat';
  return `<div class="ia-sec"><h4>Tayang di mana</h4><div class="ia-tp">${T.map(([n, sp, imp, lk, ch]) => `<div class="ia-tpr"><span>${esc(n)}</span><i><b style="width:${sp / tot * 100}%"></b></i><em>${rp(sp)}</em><small>${compact(imp)} tayang · ${fmt(lk)} klik${hasil ? ` · ${fmt(ch)} chat` : ''}</small></div>`).join('')}</div></div>`;
}
function akDetail(a, k, n) {
  const [vn, vc] = AK_V[n.v], m = (l, v, sub) => `<div class="ak-m"><span>${l}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const budget = a.total ? `<div class="ak-bud"><div class="ak-bt"><span>Terpakai ${rp(k.t[0])} dari total ${rp(a.total)}${a.cbo ? ' (budget kampanye)' : ''}</span><b>${Math.round(k.t[0] / a.total * 100)}%</b></div><i><b style="width:${Math.min(100, k.t[0] / a.total * 100)}%"></b></i></div>`
    : a.harian ? `<div class="ak-bud"><div class="ak-bt"><span>Hari ini ${rp(k.now[0])} dari ${rp(a.harian)}/hari${a.cbo ? ' (budget kampanye, dibagi ke semua iklannya)' : ''}</span><b>${a.cbo ? '' : Math.round(k.now[0] / a.harian * 100) + '%'}</b></div>${a.cbo ? '' : `<i><b style="width:${Math.min(100, k.now[0] / a.harian * 100)}%"></b></i>`}</div>` : '';
  const mgr = `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${encodeURIComponent(String(a.acc).replace('act_', ''))}&selected_ad_ids=${encodeURIComponent(a.id)}`;
  const lain = k.W.filter(w => w[0] !== 'good' && !n.alasan.includes(w[1]) && !(n.v === 'tinjau' && w[0] === 'mid' && /ditinjau/i.test(w[1])));
  const cpm = k.t[1] ? k.t[0] / k.t[1] * 1000 : null;
  return `<div class="ia-det">
    <div class="ia-dl">${(h => a.type === 'video' ? adMain(a.id, h) : h)(`<span class="ia-dth">${a.thumb ? `<img src="${esc(a.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>`)}
      ${a.body ? `<p class="ia-cap">${esc(a.body.slice(0, 220))}${a.body.length > 220 ? '…' : ''}</p>` : ''}
      <div class="ak-f">${a.ig ? `<a href="${esc(a.ig)}" target="_blank" rel="noopener">Lihat di Instagram ↗</a>` : ''}<a href="${mgr}" target="_blank" rel="noopener">Buka di Ads Manager ↗</a></div></div>
    <div class="ia-dr">
      <div class="ia-vd ${vc}"><b>${vn}</b>${n.alasan.map(t => `<span>${esc(t)}</span>`).join('')}${n.saran ? `<span class="ia-sr"><b>${n.v === 'perform' ? 'Rekomendasi scale up' : 'Saran'}:</b> ${esc(n.saran)}</span>` : ''}</div>
      ${budget}
      <div class="ak-ms">${m('Belanja total', rp(k.t[0]), `hari ini ${rp(k.now[0])} · 7 hari ${rp(k.r7[0])}`)}${m(k.hn[0].toUpperCase() + k.hn.slice(1), k.per > 1 ? compact(k.hasilTot) : fmt(k.hasilTot), `hari ini ${fmt(k.now[k.hi])}`)}${m(`Biaya per ${k.hn}${k.per > 1 ? ' (1.000)' : ''}`, k.cpr != null ? rp(k.cpr) : '—', k.bm ? `biasanya ${rp(k.bm)}` : '')}
        ${m('Jangkauan', compact(k.t[2]), `frekuensi ${k.freq ? k.freq.toFixed(1).replace('.', ',') + '×' : '—'}`)}${m('Tayangan', compact(k.t[1]), cpm ? `CPM ${rp(cpm)}` : '')}${m('CTR link', k.ctr != null ? pctTxt(k.ctr, 2) : '—', `${fmt(k.t[3])} klik link`)}</div>
      <div class="ia-sec"><h4>Belanja per hari · 14 hari</h4>${akBars(a, k)}</div>
      ${akVideo(a, k)}${akTempat(a, k)}
      ${lain.length ? `<ul class="ak-w">${lain.map(([lv, tx]) => `<li class="${lv}">${esc(tx)}</li>`).join('')}</ul>` : ''}
      <p class="ia-note">${esc(a.camp)}${a.set ? ' · ' + esc(a.set) : ''} · ${k.mulai ? `mulai ${dLabelY(k.mulai)}` : ''}${k.selesai ? ` · selesai ${dLabelY(k.selesai)}` : ' · tanpa tanggal selesai'}${k.hariKe ? ` · hari ke-${k.lama ? Math.min(k.hariKe, k.lama) : k.hariKe}` : ''}</p>
    </div></div>`;
}
function akMini(a) {   // grafik retensi kecil di kanan tiap baris
  const c = a.vid?.kurva || [];
  if (c.length < 3 || !c[0]) return `<span class="ia-mini none">${a.type === 'video' ? 'belum ada penonton' : 'iklan gambar'}</span>`;
  const X = c.map((_, i) => i < 15 ? i : [15, 20, 25, 30, 40, 50, 60][i - 15] ?? 60 + (i - 21) * 10), mx = Math.max(5, Math.min(a.durasi || X.at(-1), X.at(-1)));
  const pts = X.map((x, i) => [x, c[i]]).filter(([x]) => x <= mx + .01), W = 92, H = 28, px = x => 1 + x / mx * (W - 2), py = y => 1 + (100 - y) / 100 * (H - 2);
  const line = pts.map(([x, y]) => `${px(x).toFixed(1)},${py(y).toFixed(1)}`).join(' '), half = pts.find(([, y]) => y < 50)?.[0];
  const tip = `Retensi: ${half != null ? `separuh penonton berhenti sebelum detik ${half}` : 'lebih dari separuh bertahan'}${a.vid.rata ? ` · rata-rata ditonton ${akDtk(a.vid.rata)}` : ''}${a.durasi ? ` dari ${akDtk(a.durasi)}` : ''}`;
  const R = akRetensi(a, { t: [0, a.tot?.[1] || 0] }), sk = R?.skor, pill = sk == null ? '' : `<em class="ia-sk ${!R.cukup ? '' : sk >= 60 ? 'good' : sk >= 35 ? 'mid' : 'bad'}" title="Skor retensi ${sk}/100${R.cukup ? '' : ' (data tipis)'}">${sk}</em>`;
  return `<span class="ia-mini" title="${esc(tip)}">${pill}<svg viewBox="0 0 ${W} ${H}" aria-hidden="true"><line x1="1" x2="${W - 1}" y1="${py(50)}" y2="${py(50)}"/><polygon points="${px(pts[0][0])},${py(0)} ${line} ${px(pts.at(-1)[0])},${py(0)}"/><polyline points="${line}"/></svg>
    <small>${a.vid.rata ? `<span><b>${akDtk(a.vid.rata)}</b>${a.durasi ? ` dari ${Math.round(a.durasi)}` : ''}</span>` : ''}${half != null ? `<span>½ pergi dtk ${half}</span>` : ''}</small></span>`;
}
function akRow(x) {
  const { a, k, n } = x, open = S.akOpen === a.id, [vn, vc] = AK_V[n.v], st = AK_ST[a.status] || [a.status, ''];
  return `<div class="ia-row${open ? ' on' : ''}${AK_VP.has(a.id) ? ' vp' : ''}" data-akrow="${esc(a.id)}"><button type="button" class="ia-rh" data-akopen="${esc(a.id)}" aria-expanded="${open}">
    <span class="ia-rt">${a.thumb ? `<img src="${esc(a.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>
    <span class="ia-rn"><b>${esc(akNama(a))}</b><small>${a.status === 'ACTIVE' ? '' : `${st[0]} · `}${n.v === 'tunggu' && n.siap && Date.now() < n.siap ? `analisa ${tglJam(new Date(n.siap).toISOString())}` : k.mulai ? `mulai ${dLabelY(k.mulai).replace(/ \d{4}$/, '')}` : ''}</small></span>
    <span class="ia-rv"><span class="ia-vi ${vc}" data-akvi role="button" tabindex="0" title="${esc(vn)} — klik untuk alasannya" aria-label="${esc(vn)}, lihat alasan">${AK_SIM[n.v] || '•'}</span></span>
    <span class="ia-rc" data-l="Belanja">${rp(k.t[0])}</span>
    <span class="ia-rc" data-l="${esc(k.hn[0].toUpperCase() + k.hn.slice(1))}">${k.per > 1 ? compact(k.hasilTot) : fmt(k.hasilTot)}</span>
    <span class="ia-rc" data-l="Biaya/${esc(k.hn)}">${k.cpr != null ? rp(k.cpr) : '—'}</span>
    <span class="ia-rc hm" data-l="CTR">${k.ctr != null ? pctTxt(k.ctr, 2) : '—'}</span>
    <span class="ia-rr">${akMini(a)}</span><i class="ia-car">${open ? '▴' : '▾'}</i></button>
    <div class="ia-vp ${vc}"><b>${esc(vn)}</b>${n.v === 'tunggu' && n.siap && Date.now() < n.siap ? `<span>Dinilai mulai ${esc(tglJam(new Date(n.siap).toISOString()))} — iklan perlu tayang ${AK_JAM} jam dulu.</span>` : ''}${(n.alasan || []).slice(0, 3).map(t => `<span>${esc(t)}</span>`).join('')}${n.saran ? `<em>${esc(n.saran)}</em>` : ''}</div>
    ${open ? akDetail(a, k, n) : ''}</div>`;
}
const AK_PRATINJAU = 5;   // per kampanye tampil 5 iklan dulu (yang perlu tindakan di atas), sisanya dibuka lewat tombol
function akCampGroups(list, penuh) {
  const G = {}; for (const x of list) (G[x.a.camp || 'Tanpa kampanye'] ||= []).push(x);
  return Object.entries(G).sort((p, q) => sum(q[1].map(x => x.k.t[0])) - sum(p[1].map(x => x.k.t[0]))).map(([c, L]) => {
    L.sort((p, q) => AK_V[p.n.v][2] - AK_V[q.n.v][2] || q.k.t[0] - p.k.t[0]);
    const a0 = L[0].a, sp = sum(L.map(x => x.k.t[0])), now = sum(L.map(x => x.k.now[0])), hn = L[0].k.hn, same = L.every(x => x.k.hn === hn), h = same ? sum(L.map(x => x.k.hasilTot)) : null;
    const bud = a0.cbo && a0.harian ? `budget ${rp(a0.harian)}/hari (dibagi ${fmt(L.length)} iklan)` : a0.cbo && a0.total ? `budget total ${rp(a0.total)}` : '';
    const cnt = Object.entries(L.reduce((o, x) => (o[x.n.v] = (o[x.n.v] || 0) + 1, o), {})).sort((p, q) => AK_V[p[0]][2] - AK_V[q[0]][2]);
    const semua = penuh || (S.akLagi || {})[c] || L.findIndex(x => x.a.id === S.akOpen) >= AK_PRATINJAU;
    return `<section class="mk-card ia-camp"><div class="ia-ch"><div><h3>${esc(c)}</h3><p>${esc(akObj(a0.obj))} · ${fmt(L.length)} iklan${bud ? ' · ' + bud : ''}</p>
      <div class="ia-cc">${cnt.map(([v, n]) => `<span class="mk-chip ${AK_V[v][1]}">${n} ${AK_V[v][0].toLowerCase()}</span>`).join('')}</div></div>
      <div class="ia-cs"><div><span>Hari ini</span><b>${rp(now)}</b></div><div><span>Total</span><b>${rp(sp)}</b></div>${same ? `<div><span>${esc(hn[0].toUpperCase() + hn.slice(1))}</span><b>${hn === 'jangkauan' ? compact(h) : fmt(h)}</b></div><div><span>Biaya/${esc(hn)}</span><b>${h ? rp(sp / h * (hn === 'jangkauan' ? 1000 : 1)) : '—'}</b></div>` : ''}</div></div>
      <div class="ia-tbh"><span></span><span>Iklan</span><span title="Analisa ${AK_JAM} jam — klik ikon untuk alasannya">Analisa</span><span>Belanja</span><span>${same ? esc(hn[0].toUpperCase() + hn.slice(1)) : 'Hasil'}</span><span>Biaya/hasil</span><span class="hm">CTR</span><span>Retensi video</span><span></span></div>
      ${(semua ? L : L.slice(0, AK_PRATINJAU)).map(akRow).join('')}
      ${L.length > AK_PRATINJAU ? `<button type="button" class="ia-lagi" data-aklagi="${esc(c)}">${semua ? 'Ringkas ▴' : `Lihat ${fmt(L.length - AK_PRATINJAU)} iklan lainnya ▾`}</button>` : ''}</section>`;
  }).join('');
}
function vAktif(el) {
  if (!LIVE.at || (LIVE.busy && !LIVE.doc)) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Memuat iklan aktif…</p></article>'; liveLoad(); return; }
  liveLoad();
  const L = LIVE.doc, semuaJ = L ? akSemua().map(x => (x.p = akPra(x.a, x.k), x)) : [];
  const nWeb = (L?.web || []).filter(w => !w.iklan || !(L.ads || []).some(a => a.id === w.iklan)).length;
  const nJ = j => semuaJ.filter(x => !!x.a.boost === (j === 'boost') && (AK_JALAN.includes(x.a.status) || x.p)).length + (j === 'meta' ? nWeb : 0);
  // Kartu Boost postingan hanya muncul bila memang ada boost (dipromosikan dari aplikasi IG/FB) — owner 18 Des: iklan web berbahan postingan IG bukan boost.
  const adaBoost = semuaJ.some(x => x.a.boost) || (!!D?.m && akHentiList().some(x => x.boost)) || (ARSIP.list || []).some(a => a.boost);
  const JN = adaBoost && S.akJenis === 'boost' ? 'boost' : 'meta', all = semuaJ.filter(x => !!x.a.boost === (JN === 'boost'));
  const MODE = ['henti', 'arsip'].includes(S.akMode) ? S.akMode : 'jalan', nHenti = L && D?.m ? akHentiList().filter(x => x.boost === (JN === 'boost')).length : 0;
  const pra = MODE !== 'jalan' ? [] : akPraList(all), praHtml = akPraHtml(pra);
  const jalan = all.filter(x => !x.p && AK_JALAN.includes(x.a.status)), henti = all.filter(x => !x.p && !AK_JALAN.includes(x.a.status) && (!x.a.web || Object.entries(x.a.hari || {}).some(([d, r]) => d >= addDays(L.today, -3) && r[0] > 0)));
  const perluJ = j => semuaJ.filter(x => !!x.a.boost === (j === 'boost') && AK_JALAN.includes(x.a.status) && AK_PERLU.includes(x.n.v)).length;
  const jenisTab = L && adaBoost ? `<div class="ia-jenis" role="tablist" aria-label="Jenis iklan">${[['meta', 'Iklan Meta', 'Dibuat di Ads Manager / web ini'], ['boost', 'Boost postingan', 'Postingan IG/FB yang dipromosikan']].map(([j, nm, ds]) => `<button type="button" role="tab" aria-selected="${JN === j}" class="${JN === j ? 'on' : ''}" data-akjenis="${j}"><b>${nm}</b> <span class="n">${fmt(MODE === 'henti' ? akHentiList().filter(x => x.boost === (j === 'boost')).length : nJ(j))}</span>${MODE !== 'henti' && perluJ(j) ? ` <i title="perlu dicek">${perluJ(j)}</i>` : ''}<small>${ds}</small></button>`).join('')}</div>` : '';
  const up = L?.updatedAt ? new Date(L.updatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(':', '.') + ' WIB' : '—';
  const head = `<div class="ak-head"><div><h2>Iklan aktif</h2><p>Data Meta diperbarui ${esc(up)} · otomatis tiap ±1 jam (07.00–21.00 WIB) · angka hari ini masih berjalan · klik iklan untuk rinciannya</p></div><button type="button" class="mk-quiet" data-akmuat${LIVE.busy ? ' disabled' : ''}>${LIVE.busy ? 'Memuat…' : 'Muat ulang'}</button></div>`;
  let body;
  if (LIVE.msg) body = `<article class="mk-card"><p class="mk-empty">${esc(LIVE.msg)}</p></article>`;
  else if (!L) body = '<article class="mk-card"><p class="mk-empty">Data iklan aktif belum tersedia. Tarikan otomatis pertama berjalan dalam ±1 jam.</p></article>';
  else if (!jalan.length && JN === 'boost') body = `<article class="mk-card ak-empty"><b>Tidak ada boost postingan yang sedang berjalan.</b><span>Postingan Instagram/Facebook yang dipromosikan (tombol "Promosikan"/"Boost") muncul di sini lengkap dengan analisanya. Boost dari aplikasi Instagram hanya terbaca bila dibayar memakai akun iklan Oma Opa Cakery yang sudah tersambung — bila memakai akun/kartu pribadi di aplikasi IG, datanya tidak bisa ditarik.</span></article>`;
  else if (!jalan.length) {
    const last = Object.keys(D.adsByDay || {}).filter(d => D.adsByDay[d].spend > 0).sort().at(-1);
    body = `<article class="mk-card ak-empty"><b>Tidak ada iklan yang sedang berjalan.</b><span>${last ? `Iklan terakhir tayang ${dLabelY(last)} (${fmt(daysBetween(last, D.until))} hari lalu).` : ''} Begitu iklan berjalan di Meta, iklannya muncul di sini lengkap dengan budget, hasil, dan analisanya.</span>${canBuat() ? '<button type="button" class="mk-quiet" data-tab="buat">Buat iklan</button>' : ''}</article>`;
  } else {
    const ks = jalan.map(x => x.k), sp7 = sum(ks.map(k => k.r7[0])), spNow = sum(ks.map(k => k.now[0]));
    const hasilK = {}; for (const k of ks) { const o = (hasilK[k.hn] ||= [0, 0]); o[0] += k.r7[k.hi]; o[1] += k.r7[0]; }
    const hk = Object.entries(hasilK).sort((a, b) => b[1][1] - a[1][1])[0];
    const cnt = v => jalan.filter(x => x.n.v === v).length, perlu = cnt('stop') + cnt('kurang') + cnt('masalah');
    const F = S.akF && cnt(S.akF) ? S.akF : '', show = F ? jalan.filter(x => x.n.v === F) : jalan;
    const chips = Object.keys(AK_V).filter(v => cnt(v)).map(v => `<button type="button" class="ia-fc ${AK_V[v][1]}${F === v ? ' on' : ''}" data-akf="${v}"><b>${cnt(v)}</b> ${AK_V[v][0]}</button>`).join('');
    const tunggu = jalan.filter(x => x.n.v === 'tunggu' && x.n.siap && Date.now() < x.n.siap).map(x => x.n.siap).sort((p, q) => p - q)[0];
    body = `<div class="mk-grid mk-kpis">
      ${kpi({ label: 'Iklan berjalan', src: 'ADS', val: fmt(jalan.length), d: perlu ? `<span class="mk-delta down">${fmt(perlu)} perlu dicek</span>` : '<span class="mk-delta up">tidak ada masalah</span>', foot: pra.length ? `+${fmt(pra.length)} disetujui belum tayang` : 'sudah menayangkan iklan', to: 'ak:isu' })}
      ${kpi({ label: 'Belanja hari ini', src: 'ADS', val: rp(spNow), d: '', foot: 's.d. ' + esc(up.replace(/^.*?, /, '')), to: 'ak:list' })}
      ${kpi({ label: 'Belanja 7 hari', src: 'ADS', val: rp(sp7), d: '', foot: 'iklan berjalan', to: 'ak:list' })}
      ${hk ? kpi({ label: `${hk[0][0].toUpperCase() + hk[0].slice(1)} 7 hari`, src: 'ADS', val: hk[0] === 'jangkauan' ? compact(hk[1][0]) : fmt(hk[1][0]), d: '', foot: hk[1][0] ? `±${rp(hk[1][1] / hk[1][0] * (hk[0] === 'jangkauan' ? 1000 : 1))}/${hk[0] === 'jangkauan' ? '1.000 org' : hk[0]}` : 'belum ada hasil', to: 'ak:list' }) : ''}
    </div>
    <div class="ia-fil"><span>Analisa ${AK_JAM} jam</span>${F ? '<button type="button" class="ia-fc" data-akf="">Semua</button>' : ''}${chips}</div>
    ${tunggu ? `<p class="ia-note ia-wait">Iklan dinilai (retensi video dulu, lalu biaya & klik) setelah tayang ${AK_JAM} jam. Analisa berikutnya mulai ${esc(tglJam(new Date(tunggu).toISOString()))}.</p>` : ''}
    <div class="ak-grid">${akCampGroups(show, !!F)}</div>`;
  }
  if (pra.length && !jalan.length && !LIVE.msg) body = '';
  const modeTab = L ? `<div class="ia-mode" role="tablist" aria-label="Status iklan">${[['jalan', 'Berjalan', jalan.length + pra.length], ['henti', 'Dihentikan', nHenti], ['arsip', 'Diarsipkan', ARSIP.list ? arGrup(JN).reduce((a, g) => a + g.ads.length, 0) : null]].map(([k, t, n]) => `<button type="button" role="tab" aria-selected="${MODE === k}" class="${MODE === k ? 'on' : ''}" data-akmode="${k}">${t}${n != null ? ` <span>${fmt(n)}</span>` : ''}</button>`).join('')}</div>` : '';
  if (MODE === 'arsip' && !ARSIP.list && !ARSIP.busy && !ARSIP.err) arMuat();
  el.innerHTML = MODE === 'arsip' && L ? `<div class="ak">${head}${jenisTab}${modeTab}${akArsipHtml(JN)}</div>` : MODE === 'henti' && L ? `<div class="ak">${head}${jenisTab}${modeTab}${akHentiHtml(JN)}</div>` : `<div class="ak">${head}${jenisTab}${modeTab}${praHtml}${body}</div>`;
  ikMatPasang(el);
  el.querySelector('[data-akmuat]')?.addEventListener('click', () => liveLoad(true));
  el.onclick = e => {
    const fx = e.target.closest('[data-akfix]'); if (fx) { IK.open = IK.gulir = fx.dataset.akfix; S.bzSub = isPenyetuju() ? 'approval' : 'pengajuan'; IK.milik = null; IK.approval = null; IK.msg = ''; return; }   // lanjut ke penangan [data-tab] → tab Buat
    const md = e.target.closest('[data-akmode]'); if (md) { S.akMode = md.dataset.akmode; S.akOpen = ''; return render(); }
    const ao = e.target.closest('[data-aropen]'); if (ao) { const k = ao.dataset.aropen; (S.arOpen ||= {})[k] = !S.arOpen[k]; return render(); }
    if (e.target.closest('[data-armuat]')) { ARSIP.list = null; ARSIP.err = ''; return arMuat(); }
    const af = e.target.closest('[data-arform]'); if (af) { const k = af.dataset.arform; ARSIP.msg = ''; S.arForm = S.arForm === k ? '' : k; if (S.arForm) { (S.arOpen ||= {})[k] = true; arFormAwal(k, JN); } return render(); }
    if (e.target.closest('[data-arbatal]')) { S.arForm = ''; return render(); }
    if (e.target.closest('[data-arpulih]')) return arPulihkan(JN);
    const hf = e.target.closest('[data-akhf]'); if (hf) { S.akHF = hf.dataset.akhf; S.akHB = null; return render(); }
    const hb = e.target.closest('[data-akhb]'); if (hb) { const m = hb.dataset.akhb; (S.akHB ||= {})[m] = !S.akHB[m]; return render(); }
    const hl = e.target.closest('[data-akhl]'); if (hl) { const m = hl.dataset.akhl; (S.akHL ||= {})[m] = !S.akHL[m]; return render(); }
    const f = e.target.closest('[data-akf]'); if (f) { S.akF = f.dataset.akf; return render(); }
    const jn = e.target.closest('[data-akjenis]'); if (jn) { S.akJenis = jn.dataset.akjenis; S.akF = ''; S.akOpen = ''; return render(); }
    const lg = e.target.closest('[data-aklagi]'); if (lg) { const c = lg.dataset.aklagi, buka = !(S.akLagi ||= {})[c]; S.akLagi[c] = buka; const sec = lg.closest('.ia-camp'); render();
      if (!buka) { const s2 = [...document.querySelectorAll('.ia-camp h3')].find(h => h.textContent === c); if (s2) scrollTo({ top: s2.getBoundingClientRect().top + scrollY - 90 }); } return; }
    if (e.target.closest('.ia-det')) return;
    const o = e.target.closest('[data-akopen]'); if (!o) return; const id = o.dataset.akopen;
    if (o.hasAttribute('data-akgo')) return akBuka(id);
    const y = o.getBoundingClientRect().top; S.akOpen = S.akOpen === id ? '' : id; render();
    const r = document.querySelector(`[data-akrow="${CSS.escape(id)}"] .ia-rh`); if (r) scrollBy(0, r.getBoundingClientRect().top - y);
  };
  el.oninput = el.onchange = e => {
    const t = e.target, F = ARSIP.f; if (!F || !t.closest('.ar-form')) return;
    if (t.matches('[data-arpilih]')) { t.checked ? F.pilih.add(t.dataset.arpilih) : F.pilih.delete(t.dataset.arpilih); }
    else if (t.matches('[data-arharian]')) F.harian = Math.round(Number(String(t.value).replace(/\D/g, '')) || 0);
    else if (t.matches('[data-arhari]')) F.hari = Math.round(Number(t.value) || 0);
    else if (t.matches('[name=ar-mode]')) F.aktif = t.value === 'aktif';
    if (e.type === 'change' || t.matches('[data-arpilih]')) { const y = scrollY; render(); scrollTo(0, y); } else arRingkas();
  };
  akAI_seen();
}
// ---------- Iklan diarsipkan (owner 18 Des): daftar dari Meta + Pulihkan (kampanye baru dari data arsip) ----------
// Meta tidak bisa mengeluarkan kampanye dari arsip; Pulihkan membangun ulang kampanye, set iklan & iklan dengan sasaran + materi yang sama.
const ARSIP = { list: null, pulih: {}, busy: false, err: '', msg: '', f: null, jalan: false };
async function arMuat() {
  if (ARSIP.busy) return; ARSIP.busy = true; ARSIP.err = ''; if (S.tab === 'aktif') render();
  try { const r = await CALL('mkPasang', { aksi: 'arsip' }); ARSIP.list = r.list || []; ARSIP.pulih = r.pulih || {}; ARSIP.hari = r.hari || 180; ARSIP.at = r.pada; }
  catch (e) { ARSIP.err = errMsg(e, 'Daftar arsip gagal dimuat dari Meta.'); }
  ARSIP.busy = false; if (S.tab === 'aktif') render();
}
const arHasil = x => x.chat > 0 || /MESSAG/.test(x.obj) ? ['chat', x.chat] : /AWARENESS|REACH/.test(x.obj) ? ['jangkauan', x.jangkau] : ['klik link', x.klik];
// Belanja & hasil iklan terarsip: dari tarikan harian (a0, per bulan) + Iklan aktif per jam — Meta tidak memberi insights untuk iklan terarsip.
let AR_ISI = null;
function arIsi() {
  if (AR_ISI && AR_ISI.l === ARSIP.list && AR_ISI.d === D && AR_ISI.L === LIVE.doc) return;
  const harian = Object.fromEntries((D?.m?.ads?.ads || []).map(a => [a.id, a])), live = Object.fromEntries((LIVE.doc?.ads || []).map(a => [a.id, a]));
  for (const x of ARSIP.list || []) {
    const h = harian[x.id], lv = live[x.id], t = [0, 0, 0, 0, 0, 0];
    if (h) for (const v of Object.values(h.mo || {})) for (let i = 0; i < 6; i++) t[i] += v[i] || 0;   // mo = [belanja, tayang, jangkauan, klik link, interaksi, chat]
    const lt = lv?.tot || [];   // tot = [belanja, tayang, jangkauan, klik link, chat, interaksi]
    if (!h && lv) { t[0] = lt[0] || 0; t[1] = lt[1] || 0; t[2] = lt[2] || 0; t[3] = lt[3] || 0; t[5] = lt[4] || 0; }
    const hr = Object.entries(lv?.hari || {}).filter(([, r]) => r[0] > 0).map(([d]) => d).sort();
    Object.assign(x, { belanja: Math.max(t[0], lt[0] || 0), tayang: t[1], jangkau: t[2], klik: t[3], chat: Math.max(t[5], lt[4] || 0), ada: !!(h || lv),
      tayangAwal: [h?.d1, hr[0]].filter(Boolean).sort()[0] || '', tayangAkhir: [h?.d2, hr.at(-1)].filter(Boolean).sort().at(-1) || '', thumb: x.thumb || lv?.thumb || h?.thumb || '' });
  }
  AR_ISI = { l: ARSIP.list, d: D, L: LIVE.doc };
}
function arGrup(JN) {
  arIsi(); const G = {};
  for (const x of (ARSIP.list || []).filter(a => a.boost === (JN === 'boost'))) {
    const g = (G[x.kamp] ||= { kamp: x.kamp, nama: x.kampNama, obj: x.obj, kampArsip: x.kampArsip, waktu: '', ads: [], belanja: 0, harian: x.kampHarian, web: '' });
    g.ads.push(x); g.belanja += x.belanja; const w = x.kampArsip && x.kampWaktu > x.arsip ? x.kampWaktu : x.arsip; if (w > g.waktu) g.waktu = w; if (x.web) g.web = x.web;
  }
  return Object.values(G).sort((p, q) => q.waktu.localeCompare(p.waktu));
}
const arTgl = t => t ? tglJam(String(t).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : '';
function arFormAwal(k, JN) {
  const g = arGrup(JN).find(x => x.kamp === k); if (!g) return;
  const sets = {}; for (const a of g.ads) if (a.setHarian) sets[a.set] = a.setHarian;
  const asal = g.harian || Object.values(sets).reduce((a, b) => a + b, 0) || 50000;
  ARSIP.f = { kamp: k, pilih: new Set(g.ads.filter(a => !ARSIP.pulih[a.id]).map(a => a.id)), harian: Math.min(asal, ATUR.iklanHarianMaks), asal, hari: ATUR.iklanDurasi || 7, aktif: true };
  if (!ARSIP.f.pilih.size) ARSIP.f.pilih = new Set(g.ads.map(a => a.id));
}
function arRingkas() {
  const F = ARSIP.f, el = document.querySelector('.ar-sum'); if (!F || !el) return;
  const ok = F.harian >= 10000 && F.harian <= ATUR.iklanHarianMaks && F.hari >= 1 && F.hari <= 60 && F.pilih.size;
  el.innerHTML = arSumIsi(F); const b = document.querySelector('[data-arpulih]'); if (b) b.disabled = !ok || ARSIP.jalan;
}
const arSumIsi = F => `Total maks. <b>${rpFull(F.harian * F.hari)}</b> · ${fmt(F.pilih.size)} iklan · ${rp(F.harian)}/hari × ${fmt(F.hari)} hari${F.harian > ATUR.iklanHarianMaks ? ` <span class="ar-bad">melebihi batas harian ${rp(ATUR.iklanHarianMaks)}</span>` : F.harian < 10000 ? ' <span class="ar-bad">minimal Rp10.000/hari</span>' : ''}`;
function arFormHtml(g) {
  const F = ARSIP.f; if (!F || F.kamp !== g.kamp) return '';
  const ok = F.harian >= 10000 && F.harian <= ATUR.iklanHarianMaks && F.hari >= 1 && F.hari <= 60 && F.pilih.size;
  return `<div class="ar-form">
    <p class="ar-fh"><b>Pulihkan sebagai kampanye baru</b><span>Meta tidak bisa mengeluarkan kampanye dari arsip. Web membuat <b>kampanye baru</b> dengan sasaran, optimasi & materi yang sama persis dari arsip ini. Arsip lamanya tetap tersimpan.</span></p>
    <div class="ar-pl">${g.ads.length > 1 ? g.ads.map(a => `<label><input type="checkbox" data-arpilih="${esc(a.id)}"${F.pilih.has(a.id) ? ' checked' : ''}> ${esc(a.nama)}${ARSIP.pulih[a.id] ? ' <small>(sudah pernah dipulihkan)</small>' : ''}</label>`).join('') : `<span>Iklan: <b>${esc(g.ads[0].nama)}</b></span>`}</div>
    <div class="ar-in">
      <label><span>Budget harian kampanye</span><input inputmode="numeric" data-arharian value="${F.harian}" aria-label="Budget harian"><small>dibagi otomatis oleh Meta ke semua iklan · sebelumnya ${rp(F.asal)}/hari · batas ${rp(ATUR.iklanHarianMaks)}</small></label>
      <label><span>Durasi</span><input type="number" min="1" max="60" data-arhari value="${F.hari}" aria-label="Durasi hari"><small>hari, mulai ±5 menit setelah dipulihkan</small></label>
      <fieldset><legend>Setelah dipulihkan</legend><label><input type="radio" name="ar-mode" value="aktif"${F.aktif ? ' checked' : ''}> Langsung aktif</label><label><input type="radio" name="ar-mode" value="jeda"${F.aktif ? '' : ' checked'}> Dijeda dulu <small>(aktifkan dari Ads Manager)</small></label></fieldset>
    </div>
    <p class="ar-sum">${arSumIsi(F)}</p>
    ${ARSIP.msg ? `<p class="bz-warn">${esc(ARSIP.msg)}</p>` : ''}
    <div class="ar-act"><button type="button" class="mk-btn" data-arpulih${ok && !ARSIP.jalan ? '' : ' disabled'}>${ARSIP.jalan ? 'Memulihkan…' : 'Pulihkan sekarang'}</button><button type="button" class="mk-quiet" data-arbatal>Batal</button></div></div>`;
}
async function arPulihkan(JN) {
  const F = ARSIP.f; if (!F || ARSIP.jalan) return;
  if (!confirm(`Pulihkan ${F.pilih.size} iklan sebagai kampanye baru di Meta?\nBudget ${rpFull(F.harian)}/hari × ${F.hari} hari (maks. ${rpFull(F.harian * F.hari)}).${F.aktif ? '\nIklan langsung aktif setelah lolos tinjauan Meta.' : '\nIklan dibuat dalam keadaan dijeda.'}`)) return;
  ARSIP.jalan = true; ARSIP.msg = ''; render();
  try {
    const r = await CALL('mkPasang', { aksi: 'pulihkan', kampanye: F.kamp, iklan: [...F.pilih], harian: F.harian, hari: F.hari, aktif: F.aktif });
    ARSIP.ok = `${fmt(r.iklan)} iklan dipulihkan sebagai kampanye baru${r.mode === 'ACTIVE' ? ' dan langsung aktif (tayang setelah lolos tinjauan Meta)' : ' dalam keadaan dijeda'}. Lihat di Berjalan.`;
    S.arForm = ''; ARSIP.f = null; ARSIP.list = null; liveLoad(true); arMuat();
  } catch (e) { ARSIP.msg = errMsg(e, 'Pemulihan gagal.'); }
  ARSIP.jalan = false; render();
}
function akArsipHtml(JN) {
  if (ARSIP.err) return `<article class="mk-card ak-empty"><b>Daftar arsip belum bisa dimuat.</b><span>${esc(ARSIP.err)}</span><button type="button" class="mk-quiet" data-armuat>Coba lagi</button></article>`;
  if (!ARSIP.list) return '<article class="mk-card"><p class="mk-empty">Mengambil iklan yang diarsipkan dari Meta…</p></article>';
  const G = arGrup(JN), P = isPenyetuju();
  const note = `<div class="ar-top"><p class="ia-note">Iklan yang diarsipkan di Meta ${ARSIP.hari ? `${fmt(ARSIP.hari)} hari terakhir` : ''}, per kampanye — terbaru di atas. ${P ? 'Klik <b>Pulihkan</b> untuk menayangkannya lagi sebagai kampanye baru.' : 'Memulihkan iklan bisa dilakukan Master atau Manajer Marketing.'} Meta tidak lagi memberikan angka belanja & hasil untuk iklan yang sudah diarsipkan — angka hanya muncul bila masih tercatat di data harian web.</p><button type="button" class="mk-quiet" data-armuat>Muat ulang</button></div>${ARSIP.ok ? `<p class="ar-ok">${esc(ARSIP.ok)}</p>` : ''}`;
  if (!G.length) return `${note}<article class="mk-card ak-empty"><b>Tidak ada ${JN === 'boost' ? 'boost postingan' : 'iklan'} yang diarsipkan.</b><span>Iklan yang diarsipkan di Ads Manager akan muncul di sini.</span></article>`;
  const row = x => { const [hn, h] = arHasil(x), cpr = h ? x.belanja / h * (hn === 'jangkauan' ? 1000 : 1) : null, pl = ARSIP.pulih[x.id];
    return `<div class="hn-row ar-row"><span class="ia-rt">${x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>
      <span class="hn-n"><b>${esc(x.nama)}</b><small>${x.tayangAwal ? `tayang ${tglPendek(x.tayangAwal)} – ${tglPendek(x.tayangAkhir)}` : x.ada ? 'belum pernah tayang' : 'angka tidak tersedia dari Meta'}${pl ? ` · <span class="ar-pul">dipulihkan ${esc(tglJam(pl.pada))}${pl.oleh ? ' oleh ' + esc(pl.oleh) : ''}</span>` : ''}</small></span>
      <span class="hn-c" data-l="Diarsipkan"><b>${esc(arTgl(x.arsip))}</b></span>
      <span class="hn-c" data-l="Belanja">${x.ada ? rp(x.belanja) : '—'}</span>
      <span class="hn-c" data-l="${esc(hn[0].toUpperCase() + hn.slice(1))}">${x.ada ? (hn === 'jangkauan' ? compact(h) : fmt(h)) : '—'}<small class="hn-u">${esc(hn)}</small></span>
      <span class="hn-c" data-l="Biaya/${esc(hn === 'jangkauan' ? '1.000 org' : hn)}">${cpr != null ? rp(cpr) : '—'}</span></div>`; };
  const sec = g => { const on = !!(S.arOpen || {})[g.kamp], sudah = g.ads.filter(a => ARSIP.pulih[a.id]).length;
    return `<section class="mk-card hn-bln ar-camp${on ? ' on' : ''}"><div class="ar-h"><button type="button" class="hn-h" data-aropen="${esc(g.kamp)}" aria-expanded="${on}"><span><b>${esc(g.nama)}</b><small>diarsipkan ${esc(arTgl(g.waktu))} · ${fmt(g.ads.length)} iklan${g.ads.some(a => a.ada) ? ` · belanja ${rp(g.belanja)}` : ''}${g.web ? ' · dari web' : ''}${sudah ? ` · ${fmt(sudah)} sudah dipulihkan` : ''}</small></span><i class="ia-car">${on ? '▴' : '▾'}</i></button>
      ${P ? `<button type="button" class="${S.arForm === g.kamp ? 'mk-quiet' : 'mk-btn'} ar-pb" data-arform="${esc(g.kamp)}">${S.arForm === g.kamp ? 'Tutup' : 'Pulihkan'}</button>` : ''}</div>
      ${S.arForm === g.kamp ? arFormHtml(g) : ''}
      ${on ? `<div class="hn-tbh ar-tbh"><span></span><span>Iklan</span><span>Diarsipkan</span><span>Belanja</span><span>Hasil</span><span>Biaya/hasil</span></div>${g.ads.map(row).join('')}` : ''}</section>`; };
  return `${note}<div class="hn-wrap">${G.map(sec).join('')}</div>`;
}
// ---------- Iklan dihentikan (owner 18 Des): mana yang berhenti & kapan, dikelompokkan per bulan ----------
// Sumber: tarikan pagi (D.m.ads.ads: tayang pertama d1 / terakhir d2, status, jadwal selesai) + Iklan aktif per jam (yang baru berhenti hari ini).
const AK_HN_ST = { PAUSED: 'Dijeda', ADSET_PAUSED: 'Set iklan dijeda', CAMPAIGN_PAUSED: 'Kampanye dijeda', ARCHIVED: 'Diarsipkan', DELETED: 'Dihapus', DISAPPROVED: 'Ditolak Meta', WITH_ISSUES: 'Bermasalah', PENDING_BILLING_INFO: 'Pembayaran bermasalah' };
const AK_HN_K = { dijeda: ['Dijeda', ''], selesai: ['Selesai sesuai jadwal', 'good'], ditolak: ['Ditolak / bermasalah', 'bad'], lain: ['Lainnya', ''] };
const AK_BOOST_RE = /^(instagram post|instagram reel|instagram story|post|boosted|postingan)\b/i;
let AK_HN = null;
function akHentiList() {
  if (AK_HN && AK_HN.doc === LIVE.doc && AK_HN.d === D) return AK_HN.list;
  const L = LIVE.doc, today = L?.today || todayWIB(), live = Object.fromEntries((L?.ads || []).map(a => [a.id, a]));
  const jalan = id => { const a = live[id]; return a && (AK_JALAN.includes(a.status) || akPra(a, { t: a.tot || [] })); };
  const out = [], seen = new Set();
  const lastLive = a => Object.entries(a.hari || {}).filter(([, r]) => r[0] > 0).map(([d]) => d).sort();
  for (const a of D.m.ads?.ads || []) {
    if (jalan(a.id)) continue; const lv = live[a.id], dl = lv ? lastLive(lv) : [];
    const d2 = [a.d2 || '', dl.at(-1) || ''].sort().at(-1); if (!d2) continue;
    if (!lv && a.status === 'ACTIVE' && d2 >= addDays(D.until, -1) && !(a.end && a.end <= today)) continue;   // masih jalan (Iklan aktif belum termuat)
    const t = [0, 0, 0, 0, 0, 0]; for (const v of Object.values(a.mo || {})) for (let i = 0; i < 6; i++) t[i] += v[i] || 0;
    // mo = [belanja, tayang, jangkauan, klik link, interaksi, chat]
    out.push({ id: a.id, nama: a.name || a.title || 'Iklan', camp: a.camp || '', obj: a.obj || '', thumb: lv?.thumb || a.thumb || '', status: lv?.status || a.status || '', d1: a.d1 || dl[0] || '', d2, end: a.end || (lv?.selesai || '').slice(0, 10),
      boost: lv ? !!lv.boost : AK_BOOST_RE.test(a.camp || ''), sp: t[0], rc: t[2], lk: t[3], eng: t[4], msg: t[5], go: true }); seen.add(a.id);
  }
  for (const a of L?.ads || []) {   // berhenti setelah tarikan pagi (belum ada di dokumen harian)
    if (seen.has(a.id) || jalan(a.id)) continue; const dl = lastLive(a); if (!dl.length) continue; const t = a.tot || [0, 0, 0, 0, 0, 0];
    out.push({ id: a.id, nama: akNama(a), camp: a.camp || '', obj: a.obj || '', thumb: a.thumb || '', status: a.status, d1: (a.tot?.[7] || dl[0] || '').slice(0, 10), d2: dl.at(-1), end: (a.selesai || '').slice(0, 10), boost: !!a.boost,
      sp: t[0], rc: t[2], lk: t[3], eng: t[5], msg: t[4], go: false });
  }
  for (let i = out.length - 1; i >= 0; i--) if (out[i].status === 'ARCHIVED') out.splice(i, 1);   // diarsipkan → tab Diarsipkan
  for (const x of out) {
    x.k = x.end && x.end <= today && x.d2 >= addDays(x.end, -2) ? 'selesai' : /PAUSED/.test(x.status) ? 'dijeda' : /DISAPPROVED|WITH_ISSUES|BILLING/.test(x.status) ? 'ditolak' : 'lain';
    x.st = x.k === 'selesai' ? 'Selesai sesuai jadwal' : AK_HN_ST[x.status] || (x.status === 'ACTIVE' ? 'Aktif, tidak tayang lagi' : x.status ? x.status.toLowerCase() : 'Berhenti');
    const chat = x.msg > 0 || /MESSAG/.test(x.obj), jk = /AWARENESS|REACH/.test(x.obj);
    [x.hn, x.h] = chat ? ['chat', x.msg] : jk ? ['jangkauan', x.rc] : /ENGAGEMENT/.test(x.obj) ? ['interaksi', x.eng] : ['klik link', x.lk];
    x.cpr = x.h ? x.sp / x.h * (x.hn === 'jangkauan' ? 1000 : 1) : null; x.hari = x.d1 ? daysBetween(x.d1, x.d2) + 1 : 0;
  }
  out.sort((p, q) => q.d2.localeCompare(p.d2) || q.sp - p.sp);
  AK_HN = { doc: L, d: D, list: out }; return out;
}
const tglPendek = d => { const [, m, dd] = d.split('-'); return `${+dd} ${MON[+m - 1]}`; };
function akHentiHtml(JN) {
  const all = akHentiList().filter(x => x.boost === (JN === 'boost')), F = S.akHF && all.some(x => x.k === S.akHF) ? S.akHF : '', list = F ? all.filter(x => x.k === F) : all;
  if (!all.length) return `<article class="mk-card ak-empty"><b>Belum ada ${JN === 'boost' ? 'boost postingan' : 'iklan'} yang berhenti.</b><span>Iklan yang dijeda, selesai sesuai jadwal, atau ditolak Meta tercatat di sini per bulan, lengkap dengan tanggal berhentinya.</span></article>`;
  const cnt = k => all.filter(x => x.k === k).length;
  const chips = `<div class="ia-fil"><span>Alasan berhenti</span>${F ? '<button type="button" class="ia-fc" data-akhf="">Semua</button>' : ''}${Object.keys(AK_HN_K).filter(cnt).map(k => `<button type="button" class="ia-fc ${AK_HN_K[k][1]}${F === k ? ' on' : ''}" data-akhf="${k}"><b>${cnt(k)}</b> ${AK_HN_K[k][0]}</button>`).join('')}</div>`;
  const G = {}; for (const x of list) (G[x.d2.slice(0, 7)] ||= []).push(x);
  const months = Object.keys(G).sort().reverse(), open = S.akHB || (S.akHB = { [months[0]]: true });
  const row = x => `<${x.go ? `div role="button" tabindex="0" data-goad="${esc(x.id)}" title="Buka rincian iklan di Performa iklan"` : 'div'} class="hn-row${x.go ? ' go' : ''}"><span class="ia-rt">${x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>
    <span class="hn-n"><b>${esc(x.nama)}</b><small>${esc(x.camp)}${x.d1 ? ` · tayang ${tglPendek(x.d1)} – ${tglPendek(x.d2)} (${fmt(x.hari)} hari)` : ''}</small></span>
    <span class="hn-st"><span class="mk-chip ${AK_HN_K[x.k][1]}">${esc(x.st)}</span></span>
    <span class="hn-c" data-l="Berhenti"><b>${tglPendek(x.d2)}</b></span>
    <span class="hn-c" data-l="Belanja">${rp(x.sp)}</span>
    <span class="hn-c" data-l="${esc(x.hn[0].toUpperCase() + x.hn.slice(1))}">${x.hn === 'jangkauan' ? compact(x.h) : fmt(x.h)}<small class="hn-u">${esc(x.hn)}</small></span>
    <span class="hn-c" data-l="Biaya/${esc(x.hn === 'jangkauan' ? '1.000 org' : x.hn)}">${x.cpr != null ? rp(x.cpr) : '—'}</span></div>`;
  const sec = m => { const L2 = G[m], on = !!open[m], lagi = (S.akHL || {})[m], [y, mm] = m.split('-');
    return `<section class="mk-card hn-bln${on ? ' on' : ''}"><button type="button" class="hn-h" data-akhb="${m}" aria-expanded="${on}"><span><b>${BLN_P[+mm - 1]} ${y}</b><small>${fmt(L2.length)} iklan berhenti · belanja ${rp(sum(L2.map(x => x.sp)))}</small></span>
      <span class="hn-hc">${Object.keys(AK_HN_K).map(k => [k, L2.filter(x => x.k === k).length]).filter(([, n]) => n).map(([k, n]) => `<span class="mk-chip ${AK_HN_K[k][1]}">${n} ${AK_HN_K[k][0].toLowerCase()}</span>`).join('')}</span><i class="ia-car">${on ? '▴' : '▾'}</i></button>
      ${on ? `<div class="hn-tbh"><span></span><span>Iklan</span><span>Alasan</span><span>Berhenti</span><span>Belanja</span><span>Hasil</span><span>Biaya/hasil</span></div>${(lagi ? L2 : L2.slice(0, 15)).map(row).join('')}${L2.length > 15 ? `<button type="button" class="ia-lagi" data-akhl="${m}">${lagi ? 'Ringkas ▴' : `Lihat ${fmt(L2.length - 15)} iklan lainnya ▾`}</button>` : ''}` : ''}</section>`; };
  return `${chips}<p class="ia-note">Tanggal berhenti = hari terakhir iklan masih membelanjakan budget. Klik iklan untuk rinciannya di Performa iklan.</p><div class="hn-wrap">${months.map(sec).join('')}</div>`;
}
// Membuka tab Iklan aktif = notifikasi iklan dianggap terbaca.
function akAI_seen() { if (akBaru()) { akTandaiLihat(); akBadges(); } }
// ---------- Tab Analisa AI iklan berjalan (owner 16 Des): pilih 1 / beberapa / semua iklan → Claude Opus, data Meta real-time ----------
const AKAI = { mode: 'semua', pilih: new Set(), f: { jenis: '', camp: '', v: '', q: '' }, catatan: '', yakin: false, busy: false, hasil: null, err: '', riwayat: null, rOpen: '', buka: new Set(), chat: false, tq: '', tBusy: false, tErr: '' };
const AKAI_KEP = { 'scale up': ['Scale up', 'good'], pertahankan: ['Pertahankan', 'good'], 'revisi materi': ['Revisi materi', 'mid'], hentikan: ['Hentikan', 'bad'], 'tunggu data': ['Tunggu data', ''] };
document.addEventListener('click', e => { const bk = e.target.closest?.('[data-akaibuka]'); if (!bk) return; e.stopPropagation(); const it = bk.closest('.akai-it'), id = bk.dataset.akaibuka, on = !it.classList.contains('on'); it.classList.toggle('on', on); bk.setAttribute('aria-expanded', on); on ? AKAI.buka.add(id) : AKAI.buka.delete(id); }, true);
document.addEventListener('click', e => { const b = e.target.closest?.('[data-akailagi]'); if (!b) return; e.stopPropagation(); const w = b.closest('.akai-lw'), cut = w.classList.toggle('cut'); b.textContent = cut ? `Lihat ${b.dataset.n} iklan lainnya ▾` : 'Tampilkan lebih sedikit ▴'; }, true);
const AKAI_SIM = { 'scale up': '↑', pertahankan: '✓', 'revisi materi': '✎', hentikan: '✕', 'tunggu data': '…' };
// Obrolan lanjutan di atas hasil analisa (mkAnalisaBerjalan aksi 'tanya'): tidak memakai jatah harian, maks AKAI_TMAKS pertanyaan per analisa.
const AKAI_TMAKS = 15;
const AKAI_CHIP = ['Iklan mana yang paling perlu saya tindak hari ini, dan apa langkahnya?', 'Buatkan 3 ide pembuka video (3 detik pertama) yang lebih kuat', 'Kenapa biaya per hasil beda-beda antar iklan?', 'Kalau mau scale up, budget berapa yang aman?'];
function akaiSetHasil(r) { AKAI.hasil = r; AKAI.buka = new Set(); AKAI.chat = !!r?.obrolan?.length; AKAI.tq = ''; AKAI.tErr = ''; }
function akaiMd(t) {
  const inl = x => esc(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>'), out = []; let L = null;
  for (const raw of String(t || '').split('\n')) { const l = raw.trim(); if (!l) continue;
    const u = l.match(/^[-•*]\s+(.*)/), o = l.match(/^(\d+)[.)]\s+(.*)/);
    if (u || o) { const tag = u ? 'ul' : 'ol'; if (!L || L.tag !== tag) out.push(L = { tag, start: o ? +o[1] : 1, items: [] }); L.items.push(inl(u ? u[1] : o[2])); continue; }
    L = null; out.push(`<p>${inl(l.replace(/^#+\s*/, ''))}</p>`); }
  return out.map(x => typeof x === 'string' ? x : `<${x.tag}${x.tag === 'ol' && x.start > 1 ? ` start="${x.start}"` : ''}>${x.items.map(i => `<li>${i}</li>`).join('')}</${x.tag}>`).join('');
}
function akaiChatHtml(r) {
  if (!r?.id || !AKAI.chat) return '';
  const ob = r.obrolan || [], n = ob.filter(x => x.peran === 'user').length, sisa = Math.max(0, AKAI_TMAKS - n), habis = sisa <= 0;
  const msgs = ob.map(x => x.peran === 'user'
    ? `<div class="akai-m me"><small>${esc(x.oleh || 'Saya')}${x.pada ? ' · ' + esc(tglJam(x.pada)) : ''}</small><div class="akai-bb">${esc(x.teks).replace(/\n/g, '<br>')}</div></div>`
    : `<div class="akai-m ai"><small>AI${x.rp ? ' · ' + rpFull(x.rp) : ''}</small><div class="akai-bb">${akaiMd(x.teks)}${x.terpotong ? '<p class="akai-cut">Jawaban terpotong karena terlalu panjang — minta AI meringkas.</p>' : ''}</div></div>`).join('');
  return `<article class="mk-card akai-chat" id="akai-chat"><div class="akai-ch"><div><h3>Tanya AI lebih lanjut</h3><small>AI menjawab dari data & hasil analisa di atas (potret ${esc(tglJam(r.meta?.pada))})</small></div><span class="akai-tsisa${sisa <= 3 ? ' low' : ''}">sisa ${sisa} pertanyaan</span></div>
    <div class="akai-msgs" aria-live="polite">${msgs || '<p class="akai-m0">Tanyakan apa saja soal hasil ini — alasan keputusan, ide materi baru, langkah di Ads Manager, perbandingan antar iklan.</p>'}${AKAI.tBusy ? '<div class="akai-m ai"><small>AI</small><div class="akai-bb akai-typing"><i></i><i></i><i></i><span>sedang menyusun jawaban…</span></div></div>' : ''}</div>
    ${!ob.length && !AKAI.tBusy ? `<div class="akai-chips">${AKAI_CHIP.map(t => `<button type="button" data-akaichip>${esc(t)}</button>`).join('')}</div>` : ''}
    ${AKAI.tErr ? `<p class="bz-warn akai-terr">${esc(AKAI.tErr)}</p>` : ''}
    ${habis ? `<p class="ia-note akai-thabis">Obrolan untuk analisa ini sudah ${AKAI_TMAKS} pertanyaan. Jalankan analisa baru untuk data terkini.</p>` : `<div class="akai-tf"><textarea rows="2" maxlength="1500" data-akaitq placeholder="Tulis pertanyaan…"${AKAI.tBusy ? ' disabled' : ''} aria-label="Pertanyaan untuk AI">${esc(AKAI.tq)}</textarea><button type="button" class="mk-btn" data-akaikirim${AKAI.tBusy ? ' disabled' : ''}>${AKAI.tBusy ? 'Menunggu…' : 'Kirim'}</button></div>
    <small class="akai-tnote">Enter untuk kirim · Shift+Enter baris baru · tidak memakai jatah analisa harian</small>`}</article>`;
}
function akaiChatBawah(fokus) { const m = document.querySelector('.akai-msgs'); if (m) m.scrollTop = m.scrollHeight; if (fokus) { const t = document.querySelector('[data-akaitq]'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } } }
async function akaiTanya(q) {
  const r = AKAI.hasil; q = String(q || '').trim(); if (!r?.id || AKAI.tBusy || q.length < 2) return;
  const lama = r.obrolan || [];
  AKAI.tBusy = true; AKAI.tErr = ''; AKAI.tq = ''; r.obrolan = [...lama, { peran: 'user', teks: q, oleh: ME?.nama || ME?.name || 'Saya', pada: new Date().toISOString() }];
  render(); akaiChatBawah();
  try { const x = await CALL('mkAnalisaBerjalan', { aksi: 'tanya', id: r.id, tanya: q }); r.obrolan = x.obrolan || r.obrolan; if (r.meta && x.rp) r.meta.rp = (r.meta.rp || 0) + x.rp; BIAYA = null; }
  catch (e) { r.obrolan = lama; AKAI.tq = q; AKAI.tErr = errMsg(e, 'AI gagal menjawab, coba lagi.'); }
  finally { AKAI.tBusy = false; if (S.tab === 'akai') { render(); akaiChatBawah(!AKAI.tErr ? false : true); } }
}
document.addEventListener('click', e => {
  const t = e.target.closest?.('[data-akaichat],[data-akaikirim],[data-akaichip],[data-akaitanyaik]'); if (!t || !AKAI.hasil) return;
  if (t.matches('[data-akaichip]')) return akaiTanya(t.textContent);
  if (t.matches('[data-akaikirim]')) return akaiTanya(document.querySelector('[data-akaitq]')?.value);
  if (t.matches('[data-akaitanyaik]')) AKAI.tq = `Soal iklan "${t.dataset.nama}": `;
  AKAI.chat = true; render();
  document.getElementById('akai-chat')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); akaiChatBawah(true);
});
document.addEventListener('input', e => { if (e.target.matches?.('[data-akaitq]')) AKAI.tq = e.target.value; });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.matches?.('[data-akaitq]')) { e.preventDefault(); akaiTanya(e.target.value); } });
// Terlalu dini (owner 17 Des): tayang < 12 jam ATAU belum menunjukkan performa apa pun (tanpa tayangan, atau tanpa tontonan/klik/hasil sama sekali).
const akaiDini = x => { const s = akSejak(x.a), umur = s ? (Date.now() - s) / 36e5 : null, t = x.k.t || [], kosong = !t[1] || (!t[3] && !x.k.hasilTot && !(x.a.vid?.tonton3 || x.a.vid?.putar)); return { umur, kosong, dini: (umur != null && umur < AK_JAM) || kosong }; };
const akaiUmur = h => h == null ? 'umur ?' : h < 1 ? 'tayang < 1 jam' : h < 48 ? `tayang ${Math.floor(h)} jam` : `tayang ${Math.floor(h / 24)} hari`;
function akaiCalon() { return LIVE.doc ? akSemua().filter(x => AK_JALAN.includes(x.a.status)) : []; }
function akaiTampil(L) {
  const f = AKAI.f, q = f.q.trim().toLowerCase();
  return L.filter(x => (!f.jenis || (f.jenis === 'boost') === !!x.a.boost) && (!f.camp || x.a.camp === f.camp) && (!f.v || x.n.v === f.v) && (!q || `${akNama(x.a)} ${x.a.camp}`.toLowerCase().includes(q)));
}
function akaiTerpilih(L) { return AKAI.mode === 'semua' ? L : L.filter(x => AKAI.pilih.has(x.a.id)); }
function akaiKirimData(sel) {
  const cad = {}, rumus = {};
  for (const { a, k, n } of sel) {
    const v = a.vid, t = a.tot || [];
    cad[a.id] = { nama: akNama(a), status: a.status, kampanye: a.camp, tujuan: a.obj, optimasi: a.goal, mulai: a.mulaiTs || a.dibuat || a.mulai, budget_harian: a.harian, budget_total: a.total, cbo: !!a.cbo, boost: !!a.boost,
      materi: { jenis: a.type, durasi_dtk: a.durasi || 0, caption: String(a.body || '').slice(0, 500), cta: a.cta || '' },
      total: { belanja: t[0] || 0, tayang: t[1] || 0, jangkau: t[2] || 0, klik_link: t[3] || 0, chat: t[4] || 0, interaksi: t[5] || 0, frek: t[6] || 0,
        video: v ? { putar: v.putar, tonton3: v.tonton3, rata_dtk: v.rata, thruplay: v.thru, p25: v.p[0], p50: v.p[1], p75: v.p[2], p95: v.p[3], p100: v.p[4], kurva_pct_per_detik: v.kurva } : null },
      harian: Object.entries(a.hari || {}).sort().slice(-7).map(([tgl, r]) => ({ tgl, belanja: r[0], tayang: r[1], klik_link: r[3], chat: r[4] })),
      penempatan: (a.tempat || []).map(([tempat, belanja, tayang, klik_link, chat]) => ({ tempat, belanja, tayang, klik_link, chat })) };
    rumus[a.id] = { putusan: AK_V[n.v][0], skor: n.R?.skor ?? null, alasan: n.alasan.slice(0, 3), patokan_biaya: k.bm || null, satuan_hasil: k.hn };
  }
  return { iklan: sel.map(x => ({ id: x.a.id, acc: x.a.acc, nama: akNama(x.a) })), cadangan: cad, rumus,
    patokan: { ctr_link_median_iklan_toko: akCtrPatokan() || null, biaya_per_hasil_median_toko: akPatokan(), retensi_patokan: Object.fromEntries(AK_RT.map(r => [r[0], { lemah: r[3], bagus: r[4] }])) } };
}
async function akaiJalan(sel) {
  if (AKAI.busy || !sel.length) return;
  AKAI.busy = true; AKAI.err = ''; AKAI.hasil = null; aipStart('akai', false, false); Object.assign(AIP.akai, { berjalan: true, n: sel.length, foto: sel.map(x => x.a.thumb).filter(Boolean).slice(0, 10) }); render();
  const box = document.querySelector('.akai-ldc'); if (box) scrollTo({ top: Math.max(0, box.getBoundingClientRect().top + scrollY - 150), behavior: 'smooth' });
  try { const r = await CALL('mkAnalisaBerjalan', { ...akaiKirimData(sel), catatan: AKAI.catatan.slice(0, 500) }); akaiSetHasil(r); AKAI.riwayat = null; BIAYA = null; }
  catch (e) { AKAI.err = errMsg(e, 'Analisa AI gagal, coba lagi.'); }
  finally { aipEnd('akai'); AKAI.busy = false; if (S.tab === 'akai') { render(); document.querySelector('.akai-res, .akai-err')?.scrollIntoView({ block: 'start' }); scrollBy(0, -90); } }
}
// Garis denyut jantung ala monitor EKG (owner 21 Des), murni hiasan: titik cahaya berjalan di lintasan, jejaknya memudar.
function akaiDenyut() {
  const d = 'M0 100' + [0, 200, 400].map(x => `H${x + 46}q9-13 18 0H${x + 80}l5 8l10-75l12 112l8-45H${x + 136}q14-22 28 0H${x + 200}`).join(''), T = 'dur="3.6s" repeatCount="indefinite"';
  const diam = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const jejak = (L, o) => `<path d="${d}" pathLength="100" stroke-opacity="${o}" stroke-dasharray="${L} 300" stroke-dashoffset="${L}"><animate attributeName="stroke-dashoffset" from="${L}" to="${L - 150}" ${T}/></path>`;
  return `<svg class="akai-dn" viewBox="0 0 600 200" preserveAspectRatio="xMidYMid slice"><path d="${d}" stroke-opacity="${diam ? .9 : .16}"/>${diam ? '' : `<g class="gl">${jejak(48, .28)}${jejak(30, .45)}${jejak(14, 1)}
    <circle r="5"><animateMotion path="${d}" calcMode="linear" keyPoints="0;1;1" keyTimes="0;.6667;1" ${T}/><animate attributeName="opacity" values="1;1;0;0" keyTimes="0;.65;.68;1" ${T}/></circle></g>`}</svg>`;
}
// Kartu proses Analisa AI: gambar iklan yang dikirim, garis denyut, bilah, tahap & waktu.
function akaiProsesHtml() {
  const a = AIP.akai; if (!a) return '';
  const s = aipState(a), i = AIP_JL.findIndex(x => x[0] === s.st);
  return `<article class="mk-card akai-ldc" data-aip="akai"><div class="akai-ldv" aria-hidden="true">
      ${akaiDenyut()}
      ${a.foto.length ? `<div class="akai-ldf">${a.foto.map((u, j) => `<img src="${esc(u)}" alt="" style="--j:${j}" referrerpolicy="no-referrer" onerror="this.remove()">`).join('')}</div>` : ''}<span class="akai-ldn">${fmt(a.n)} iklan</span></div>
    <div class="akai-ldb"><div class="aip-top"><span class="aip-orb" aria-hidden="true"><i></i></span><b data-aip-l role="status">${esc(s.l)}…</b><span class="aip-t" data-aip-t>${aipWaktu(s)}</span></div>
      <div class="aip-bar"><i data-aip-b style="width:${s.pc.toFixed(1)}%"></i></div>
      <ol class="aip-st">${AIP_JL.map((x, j) => `<li data-aip-s="${x[0]}" class="${j < i ? 'ok' : j === i ? 'on' : ''}"><i></i>${x[1]}</li>`).join('')}</ol>
      <small class="aip-n">AI menganalisa ${fmt(a.n)} iklan, biasanya 1–3 menit. Boleh pindah tab dulu, hasilnya muncul di sini. Tahap diperkirakan dari waktu berjalan.</small></div></article>`;
}
function akaiHasilHtml(r) {
  if (!r) return '';
  const nama = Object.fromEntries((r.data || []).map(x => [x.id, x])), m = r.meta || {};
  const urut = [...(r.iklan || [])].sort((p, q) => ['hentikan', 'revisi materi', 'scale up', 'pertahankan', 'tunggu data'].indexOf(p.keputusan) - ['hentikan', 'revisi materi', 'scale up', 'pertahankan', 'tunggu data'].indexOf(q.keputusan));
  const cnt = urut.reduce((o, x) => (o[x.keputusan] = (o[x.keputusan] || 0) + 1, o), {});
  return `<section class="akai-res">
    <article class="mk-card akai-sum"><div class="mk-card-head"><div><h2>Hasil analisa AI</h2><p>${esc(tglJam(m.pada))} · ${esc(m.oleh || '')} · ${fmt(m.iklanN || urut.length)} iklan · data real-time Meta ${fmt(m.realtime || 0)}/${fmt(m.iklanN || urut.length)}${m.rp ? ` · biaya ${rpFull(m.rp)}` : ''}${m.sisa != null ? ` · sisa jatah hari ini ${m.sisa}` : ''}</p></div></div>
      <div class="akai-cnt">${Object.entries(AKAI_KEP).filter(([k]) => cnt[k]).map(([k, [nm, c]]) => `<span class="mk-chip ${c}">${cnt[k]} ${nm.toLowerCase()}</span>`).join('')}</div>
      <p class="akai-rk">${esc(r.ringkasan || '')}</p>
      ${r.prioritas?.length ? `<div class="akai-pr"><h4>Yang perlu dikerjakan dulu</h4><ol>${r.prioritas.map(t => `<li>${esc(t)}</li>`).join('')}</ol></div>` : ''}
      ${r.peringatan?.length ? `<ul class="akai-wr">${r.peringatan.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      ${m.gagalMeta ? '<p class="ia-note">Sebagian data tidak bisa ditarik real-time dari Meta — untuk iklan itu AI memakai data tarikan terakhir (per jam).</p>' : ''}
      ${r.id ? `<div class="akai-tanya-row"><button type="button" class="mk-btn akai-tanya-b" data-akaichat><span aria-hidden="true">💬</span> ${AKAI.chat ? 'Lanjut ngobrol dengan AI' : 'Tanya AI soal hasil ini'}</button>${r.obrolan?.length ? `<small>${r.obrolan.filter(x => x.peran === 'user').length} pertanyaan sudah diajukan</small>` : '<small>Tanya alasan, minta ide materi, atau langkah berikutnya</small>'}</div>` : ''}</article>
    <article class="mk-card akai-ls"><div class="akai-lh"><h3>Rincian per iklan</h3><small>Ketuk iklan untuk melihat analisa & saran AI</small></div><div class="akai-lw${urut.length > 8 ? ' cut' : ''}">${urut.map((x, i) => { const [nm, c] = AKAI_KEP[x.keputusan] || [x.keputusan, ''], d = nama[x.id] || {}, sk = x.skor_retensi, on = AKAI.buka.has(x.id);
      return `<div class="akai-it${on ? ' on' : ''}${i >= 8 ? ' lebih' : ''}"><button type="button" class="akai-ib" data-akaibuka="${esc(x.id)}" aria-expanded="${on}">
        <span class="akai-sy ${c}" title="${esc(nm)}" aria-hidden="true">${AKAI_SIM[x.keputusan] || '•'}</span>
        <span class="akai-in"><b>${esc(x.nama || d.nama || '')}</b><small>${d.umur != null ? akaiUmur(d.umur) : ''}${d.dini ? ' · <span class="akai-dini">terlalu dini</span>' : ''}${d.belanja ? ` · ${rpFull(d.belanja)}` : ''}</small></span>
        ${sk >= 0 ? `<span class="ia-sk ${sk >= 60 ? 'good' : sk >= 35 ? 'mid' : 'bad'}" title="Skor retensi video">${sk}</span>` : '<span class="akai-nsk" title="Bukan video / belum ada data tonton">–</span>'}
        <span class="akai-kp ${c}">${esc(nm)}</span><span class="ia-caret" aria-hidden="true">▾</span></button>
        <div class="akai-rc">
          <div class="akai-meta">${sk >= 0 ? `<span>Skor retensi <b>${sk}</b>/100</span>` : '<span>Bukan video / belum ada data tonton</span>'}<span class="akai-yk">keyakinan ${esc(x.yakin)}</span></div>
          ${x.diagnosa_retensi ? `<p class="akai-dg"><b>Retensi:</b> ${esc(x.diagnosa_retensi)}</p>` : ''}
          ${x.temuan?.length ? `<ul class="akai-tm">${x.temuan.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
          ${x.saran?.length ? `<div class="akai-sr"><b>Saran</b><ul>${x.saran.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
          <div class="akai-act">${r.id ? `<button type="button" class="mk-quiet" data-akaitanyaik data-nama="${esc(x.nama || d.nama || '')}">💬 Tanya soal iklan ini</button>` : ''}${LIVE.doc?.ads?.some(a => a.id === x.id) ? `<button type="button" class="mk-quiet akai-go" data-akaigo="${esc(x.id)}">Lihat data iklan ›</button>` : ''}</div></div></div>`; }).join('')}${urut.length > 8 ? `<button type="button" class="akai-lagi" data-akailagi data-n="${urut.length - 8}">Lihat ${urut.length - 8} iklan lainnya ▾</button>` : ''}</div></article>${akaiChatHtml(r)}</section>`;
}
function vAkAI(el) {
  if (!LIVE.at || (LIVE.busy && !LIVE.doc)) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Memuat iklan berjalan…</p></article>'; liveLoad(); return; }
  if (AKAI.riwayat == null) { AKAI.riwayat = []; CALL('mkAnalisaBerjalan', { aksi: 'riwayat' }).then(r => { AKAI.riwayat = r.list || []; }).catch(() => { AKAI.riwayat = []; }).finally(() => { if (S.tab === 'akai' && !AKAI.busy) render(); }); }
  const L = akaiCalon(), T = akaiTampil(L), sel = akaiTerpilih(L).slice(0, 30), dini = sel.map(x => [x, akaiDini(x)]).filter(([, d]) => d.dini);
  const camps = [...new Set(L.map(x => x.a.camp))].sort(), adaBoost = L.some(x => x.a.boost);
  const siapPaling = Math.min(...dini.map(([x]) => (akSejak(x.a) || 0) + AK_MS).filter(t => t > Date.now()));
  const head = `<div class="ak-head"><div><h2>Analisa AI iklan berjalan</h2><p>Claude Opus 5.5 menarik data Meta <b>saat itu juga</b> (real-time), menilai retensi video dulu, lalu biaya & hasil. Satu kali analisa = 1 jatah AI harian, berapa pun iklannya (maks. 30).</p></div></div>`;
  if (!L.length) { el.innerHTML = `<div class="ak akai">${head}<article class="mk-card ak-empty"><b>Tidak ada iklan yang sedang berjalan.</b><span>Analisa AI tersedia begitu ada iklan aktif di Meta.</span></article>${akaiRiwayatHtml()}${akaiHasilHtml(AKAI.hasil)}</div>`; return; }
  const modeBtn = (m, nm, ds) => `<button type="button" role="tab" aria-selected="${AKAI.mode === m}" class="${AKAI.mode === m ? 'on' : ''}" data-akaimode="${m}"><b>${nm}</b><small>${ds}</small></button>`;
  const pilihUI = AKAI.mode === 'semua' ? '' : `<div class="akai-f">
      <input type="search" placeholder="Cari outlet / iklan…" value="${esc(AKAI.f.q)}" data-akaiq aria-label="Cari iklan">
      ${adaBoost ? `<select data-akaif="jenis" aria-label="Jenis"><option value="">Semua jenis</option><option value="meta"${AKAI.f.jenis === 'meta' ? ' selected' : ''}>Iklan Meta</option><option value="boost"${AKAI.f.jenis === 'boost' ? ' selected' : ''}>Boost postingan</option></select>` : ''}
      ${camps.length > 1 ? `<select data-akaif="camp" aria-label="Kampanye"><option value="">Semua kampanye</option>${camps.map(c => `<option${AKAI.f.camp === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>` : ''}
      <select data-akaif="v" aria-label="Penilaian rumus"><option value="">Semua penilaian</option>${Object.keys(AK_V).filter(v => L.some(x => x.n.v === v)).map(v => `<option value="${v}"${AKAI.f.v === v ? ' selected' : ''}>${AK_V[v][0]}</option>`).join('')}</select>
      ${AKAI.mode === 'beberapa' ? `<button type="button" class="mk-quiet" data-akaiall>Pilih ${fmt(Math.min(30, T.length))} yang tampil</button><button type="button" class="mk-quiet" data-akainone>Kosongkan</button>` : ''}</div>
    <div class="akai-list" role="${AKAI.mode === 'satu' ? 'radiogroup' : 'group'}" aria-label="Daftar iklan">${T.map(x => { const d = akaiDini(x), on = AKAI.pilih.has(x.a.id);
      return `<label class="akai-row${on ? ' on' : ''}"><input type="${AKAI.mode === 'satu' ? 'radio' : 'checkbox'}" name="akai-p" data-akaip="${esc(x.a.id)}"${on ? ' checked' : ''}>
        <span class="ia-rt">${x.a.thumb ? `<img src="${esc(x.a.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>
        <span class="akai-rn"><b>${esc(akNama(x.a))}</b><small>${esc(x.a.camp)}${x.a.boost ? ' · Boost' : ''}</small></span>
        <span class="mk-chip ${AK_V[x.n.v][1]}">${AK_V[x.n.v][0]}</span>
        <span class="akai-um${d.dini ? ' dini' : ''}">${d.dini ? '⚠ ' : ''}${akaiUmur(d.umur)}${d.kosong ? ' · belum ada performa' : ''}</span>
        <span class="akai-sp">${rp(x.k.t[0])}</span></label>`; }).join('') || '<p class="mk-empty">Tidak ada iklan yang cocok dengan saringan.</p>'}</div>`;
  const warn = dini.length ? `<div class="akai-warn" role="alert"><b>⚠ ${dini.length === sel.length ? 'Semua' : fmt(dini.length) + ' dari ' + fmt(sel.length)} iklan yang dipilih masih terlalu dini dievaluasi</b>
      <span>${dini.length === 1 ? 'Iklan ini' : 'Iklan-iklan ini'} baru tayang kurang dari ${AK_JAM} jam atau belum menunjukkan performa apa pun (belum ada tayangan, tontonan, klik, maupun hasil). Meta masih dalam fase belajar — hasil AI hanya gambaran awal. <b>Jangan buru-buru menghentikan atau mengubah iklan.</b>${Number.isFinite(siapPaling) ? ` Analisa ideal mulai ${esc(tglJam(new Date(siapPaling).toISOString()))}.` : ''}</span>
      <label class="akai-ok"><input type="checkbox" data-akaiyakin${AKAI.yakin ? ' checked' : ''}> Saya mengerti, tetap analisa sekarang</label></div>` : '';
  const bisa = sel.length && (!dini.length || AKAI.yakin) && !AKAI.busy, listTop = el.querySelector('.akai-list')?.scrollTop || 0, ae = document.activeElement, tqPos = ae?.matches?.('[data-akaitq]') ? [ae.selectionStart, ae.selectionEnd] : null, mTop = el.querySelector('.akai-msgs')?.scrollTop;
  // Selama AI bekerja, pilihan iklan diganti kartu proses (isian tetap tersimpan di AKAI).
  if (AKAI.busy) { el.innerHTML = `<div class="ak akai">${head}${akaiProsesHtml()}${akaiRiwayatHtml()}</div>`; return; }
  el.innerHTML = `<div class="ak akai">${head}
    <article class="mk-card akai-cfg">
      <div class="akai-mode" role="tablist" aria-label="Iklan yang dianalisa">${modeBtn('satu', '1 iklan', 'Analisa mendalam satu iklan')}${modeBtn('beberapa', 'Beberapa iklan', 'Pilih sendiri, bisa disaring')}${modeBtn('semua', `Semua berjalan (${fmt(Math.min(30, L.length))})`, 'Sekaligus, termasuk perbandingan')}</div>
      ${pilihUI}
      ${warn}
      <label class="akai-cat"><span>Pertanyaan / fokus khusus (opsional)</span><textarea rows="2" maxlength="500" data-akaicat placeholder="mis. kenapa outlet Solo lebih murah per chat? perlu ganti video?">${esc(AKAI.catatan)}</textarea></label>
      <div class="akai-go-row"><button type="button" class="mk-btn" data-akaijalan${bisa ? '' : ' disabled'}>Analisa ${fmt(sel.length)} iklan dengan AI</button>
        <small>${!sel.length ? (AKAI.mode === 'satu' ? 'Pilih satu iklan di daftar.' : 'Pilih minimal satu iklan.') : dini.length && !AKAI.yakin ? 'Centang konfirmasi di atas untuk melanjutkan.' : `Biasanya 1–3 menit${L.length > 30 && AKAI.mode === 'semua' ? ' · hanya 30 iklan pertama' : ''}.`}</small></div>
      ${AKAI.err ? `<p class="bz-warn akai-err">${esc(AKAI.err)}</p>` : ''}
    </article>
    ${akaiHasilHtml(AKAI.hasil)}${akaiRiwayatHtml()}</div>`;
  const lst = el.querySelector('.akai-list'); if (lst && listTop) lst.scrollTop = listTop;
  const ms = el.querySelector('.akai-msgs'); if (ms && mTop != null) ms.scrollTop = mTop;
  if (tqPos) { const t = el.querySelector('[data-akaitq]'); if (t && !t.disabled) { t.focus({ preventScroll: true }); t.setSelectionRange(...tqPos); } }
  el.onclick = e => {
    const md = e.target.closest('[data-akaimode]'); if (md) { AKAI.mode = md.dataset.akaimode; if (AKAI.mode === 'satu' && AKAI.pilih.size > 1) AKAI.pilih = new Set([...AKAI.pilih].slice(0, 1)); return render(); }
    if (e.target.closest('[data-akaiall]')) { for (const x of T.slice(0, 30)) AKAI.pilih.add(x.a.id); return render(); }
    if (e.target.closest('[data-akainone]')) { AKAI.pilih.clear(); return render(); }
    if (e.target.closest('[data-akaijalan]')) return akaiJalan(sel);
    const go = e.target.closest('[data-akaigo]'); if (go) return akBuka(go.dataset.akaigo);
    const rw = e.target.closest('[data-akairw]'); if (rw) { const id = rw.dataset.akairw; AKAI.err = ''; CALL('mkAnalisaBerjalan', { aksi: 'buka', id }).then(r => { akaiSetHasil({ ...r, id: r.id || id }); render(); document.querySelector('.akai-res')?.scrollIntoView({ block: 'start' }); scrollBy(0, -90); }).catch(e2 => { AKAI.err = errMsg(e2, 'Analisa gagal dibuka.'); render(); }); }
  };
  el.onchange = e => {
    const p = e.target.closest('[data-akaip]'); if (p) { const id = p.dataset.akaip; if (AKAI.mode === 'satu') AKAI.pilih = new Set([id]); else if (p.checked) { if (AKAI.pilih.size < 30) AKAI.pilih.add(id); } else AKAI.pilih.delete(id); return render(); }
    const f = e.target.closest('[data-akaif]'); if (f) { AKAI.f[f.dataset.akaif] = f.value; return render(); }
    if (e.target.matches('[data-akaiyakin]')) { AKAI.yakin = e.target.checked; return render(); }
  };
  el.oninput = e => {
    if (e.target.matches('[data-akaicat]')) AKAI.catatan = e.target.value;
    if (e.target.matches('[data-akaiq]')) { AKAI.f.q = e.target.value; clearTimeout(AKAI._q); AKAI._q = setTimeout(() => { const pos = e.target.selectionStart; render(); const i = document.querySelector('[data-akaiq]'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }, 250); }
  };
}
function akaiRiwayatHtml() {
  const L = AKAI.riwayat || []; if (!L.length) return '';
  return `<details class="mk-card akai-rw"><summary>Riwayat analisa AI iklan berjalan · ${fmt(L.length)} terakhir</summary><ul>${L.map(x => `<li><button type="button" data-akairw="${esc(x.id)}"><b>${esc(tglJam(x.pada))}</b><span>${esc(x.oleh)} · ${fmt(x.n)} iklan · ${rpFull(x.rp)}</span><small>${esc(x.ringkasan)}</small></button></li>`).join('')}</ul></details>`;
}
function vIklan(el) {
  const w = wnd('ads'), cw = cwnd('ads');
  if (!w) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Data iklan belum ada untuk periode ini (tersedia mulai ' + dLabelY(D.src.ads.f) + ').</p></article>'; return; }
  const sp = curSum(adsVal(), w), imp = curSum(adsVal('imp'), w), link = curSum(adsVal('link'), w);
  // Chat dari iklan (owner 21 Des). Biaya per chat hanya dari iklan bertujuan chat, supaya belanja awareness tidak ikut terhitung.
  const adaChat = (D.m.ads?.daily || []).some(r => r.msg != null), chat = curSum(adsVal('msg'), w), cs = curSum(adsVal('cs'), w), cm = curSum(adsVal('cm'), w);
  const months = new Set(dates(w.a, w.b).map(d => d.slice(0, 7)));
  const camps = {}; for (const c of D.m.ads?.campaigns || []) { if (!months.has(c.m)) continue; const o = (camps[c.name] ||= { name: c.name, obj: c.obj, spend: 0, reach: 0, link: 0, msg: 0, last: c.m }); o.spend += c.spend; o.reach += c.reach; o.link += c.link; o.msg += c.msg; if (c.m > o.last) o.last = c.m; }
  const cl = Object.values(camps).sort((a, b) => b.spend - a.spend), tsp = sum(cl.map(c => c.spend)), pg = pager('camp', cl.length, 8), g = gran(cw.days);
  const pts = series(adsVal(), cw, g).map(p => ({ ...p, tip: `<b>${esc(p.label)}</b><div class="t-row"><span>Belanja</span><b>${rp(p.v)}</b></div>` }));
  // Periode tanpa iklan (owner 15 Des): jelaskan kapan iklan terakhir berjalan, bukan sekadar angka 0.
  let off = '';
  if (!sp) { const last = Object.keys(D.adsByDay).filter(d => D.adsByDay[d].spend > 0 && d < w.a).sort().at(-1);
    if (last) { const n = daysBetween(last, D.until), lm = last.slice(0, 7), lsp = sum(Object.entries(D.adsByDay).filter(([d]) => d.startsWith(lm)).map(([, v]) => v.spend));
      off = `<div class="ad-off"><div><b>Belum ada iklan berjalan di periode ini.</b><span>Iklan terakhir tayang ${dLabelY(last)} (${fmt(n)} hari lalu) · ${monthName(lm)} belanja ${rp(lsp)}. Biasanya jangkauan Instagram ikut turun saat iklan berhenti.</span></div><button type="button" class="mk-quiet" data-adsgo="${lm}">Lihat ${monthName(lm)} →</button></div>`; } }
  el.innerHTML = `${off}${sec('Ringkasan performa', `semua akun iklan Meta · ${esc(periodLabel())}`)}<div class="mk-grid mk-kpis ms-kpis">
    ${kpi({ label: 'Belanja iklan', src: 'ADS', val: rp(sp), d: delta(pct(sp, lySum(adsVal(), w))), foot: winFoot(w), sp: spark(sparkPts(adsVal(), w)), to: 'ads:chart' })}
    ${kpi({ label: 'Tayangan iklan', src: 'ADS', val: compact(imp), d: delta(pct(imp, lySum(adsVal('imp'), w))), foot: imp ? `CPM ${rp(sp / imp * 1000)}` : '—', to: 'ads:camp' })}
    ${kpi({ label: 'Klik link', src: 'ADS', val: compact(link), d: delta(pct(link, lySum(adsVal('link'), w))), foot: link ? `${rp(sp / link)} per klik` : 'tidak ada klik link', to: 'ads:camp' })}
    ${adaChat ? kpi({ label: 'Chat masuk', src: 'ADS', val: fmt(chat || 0), d: delta(pct(chat, lySum(adsVal('msg'), w))), foot: cm ? `<span title="Belanja iklan bertujuan chat ÷ chat dari iklan itu">${rp(cs / cm)} per chat</span>` : chat ? 'dari iklan tujuan lain' : 'tidak ada chat', to: 'ads:camp' }) : ''}
  </div>${attStrip(['iklan'], 'Iklan Meta')}
  ${sp ? `<article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Belanja iklan</h2><p>Semua akun iklan Meta</p></div>${granCtl()}</div><div class="mk-chart" id="c-ads"></div></article>` : ''}
  ${adsTrend()}
  ${adsTxViz(w)}${adsObjCard(months)}
  ${sec('Materi iklan', esc(periodLabel()))}${adWinCard()}
  ${sec('Rincian', 'klik untuk membuka')}${fold('camp', 'Kampanye', `${fmt(cl.length)} kampanye · belanja, jangkauan, klik, biaya per klik, chat`, `<article class="mk-card" data-card="camp"><div class="mk-card-head"><div><h2>Kampanye</h2><p>Kampanye yang berjalan di bulan ${[...months].sort().map(m => mLabel(m + '-01')).join(', ')} · angka per bulan penuh</p></div><span class="mk-count">${fmt(cl.length)} kampanye</span></div>
  ${cl.length ? `<div class="mk-table-wrap"><table class="mk-table"><thead><tr><th>Kampanye</th><th>Tujuan</th><th>Belanja</th><th>Jangkauan</th><th>Klik link</th><th>Rp / klik</th><th>Chat</th></tr></thead><tbody>${cl.slice(pg.from, pg.to).map(c => { const o = OBJ[c.obj] || [String(c.obj || '').replace('OUTCOME_', ''), '']; return `<tr class="row${S.adCamp === c.name ? ' open' : ''}" data-camp="${esc(c.name)}" title="Lihat iklan di kampanye ini"><td class="name" style="white-space:normal;max-width:340px">${esc(c.name)}<small>${mLabel(c.last + '-01')} · ${fmt(adsIn(months).filter(a => a.camp === c.name).length)} iklan</small></td><td><span class="mk-chip ${o[1]}">${esc(o[0])}</span></td><td>${rp(c.spend)}</td><td>${compact(c.reach)}</td><td>${fmt(c.link)}</td><td>${c.link ? rp(c.spend / c.link) : '<span class="muted">—</span>'}</td><td>${c.msg ? fmt(c.msg) : '<span class="muted">—</span>'}</td></tr>`; }).join('')}</tbody></table></div>${pg.html}<p class="mk-note">Total ${rp(tsp)}. Klik kampanye untuk melihat iklannya. Tujuan Awareness (kuning) membeli jangkauan; Traffic/Penjualan (hijau) mengarahkan orang bertindak.</p>` : '<p class="mk-empty">Tidak ada kampanye berjalan di periode ini.</p>'}</article>`)}${fold('adlist', 'Semua materi iklan', `${S.adCamp ? 'kampanye ' + esc(S.adCamp) + ' · ' : ''}tiap iklan dengan gambar & angkanya`, adsCard(months))}${(t => t ? fold('adstx', 'Iklan vs transaksi outlet', 'tabel lengkap per periode iklan, pembanding & tren transaksi', t) : '')(adsTxCard(w))}${(t => t ? fold('target', 'Sasaran iklan', 'wilayah tayang & audiens iklan', t) : '')(regionCard(w, months) + adsDemoCard(months))}`;
  ikMatPasang(el);
  if ($('#c-ads')) barChart($('#c-ads'), { name: 'Belanja', fmtV: rp, pts });
  bindTrend(el);
  if ($('#c-reg')) barChart($('#c-reg'), { name: 'Belanja', fmtV: rp, stack: ['var(--s1)', 'var(--s2)'], pts: S._regPts, h: 170 });
  el.onclick = e => {
    const cr = e.target.closest('tr[data-camp]'); if (cr) { (S.fold ||= {}).adlist = true; S.adCamp = S.adCamp === cr.dataset.camp ? '' : cr.dataset.camp; S.adOpen = null; S.pg.ads = 0; render(); document.querySelector('[data-card="ads"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (e.target.closest('[data-adclear]')) { S.adCamp = ''; S.pg.ads = 0; return render(); }
    const ar = e.target.closest('[data-ad]'); if (ar && !e.target.closest('a')) { S.adOpen = S.adOpen === ar.dataset.ad ? null : ar.dataset.ad; render(); }
  };
}
// ---- Grafik iklan (owner 15 Des: utamakan visual, daftar dilipat) ----
function adsTrend() {
  const g = RAPOR().find(x => x[1] === 'iklan'); if (!g) return '';
  const ms = []; let m = D.until.slice(0, 7); for (let i = 0; i < 12; i++) { ms.unshift(m); m = prevMonth(m); }
  const rows = [...g[2], ...((D.m.ads?.daily || []).some(r => r.msg != null) ? [{ n: 'Chat masuk', k: 'ads', v: (a, b) => sumWin(adsVal('msg'), a, b), f: fmt, t: 'chat yang dimulai dari iklan' }] : []), { n: 'CTR', k: 'ads', v: (a, b) => { const i = sumWin(adsVal('imp'), a, b); return i ? sumWin(adsVal('link'), a, b) / i : null; }, f: v => (v * 100).toFixed(v < .01 ? 2 : 1).replace('.', ',') + '%', dk: 'pp', t: 'klik link ÷ tayangan' }];
  S._tr = S._tr || {};
  const t = rows.map((x, i) => trendTile(x, ms, {}, 'ad' + i)).join('');
  return t ? `${sec('Tren 12 bulan', 'per bulan · semua akun iklan')}<div class="mk-legend tr-leg ad-leg"><span><i class="box tr-up"></i>Lebih baik dari tahun lalu</span><span><i class="box tr-dn"></i>Lebih buruk</span><span><i class="box tr-n"></i>Belum ada pembanding</span></div><div class="tr-grid ad-trend" style="--n:${rows.length}">${t}</div>` : '';
}
function adsObjCard(months) {
  let fb = false, cs = (D.m.ads?.campaigns || []).filter(c => months.has(c.m) && c.spend > 0);
  if (!cs.length) { const from = addDays(D.until, -365).slice(0, 7); cs = (D.m.ads?.campaigns || []).filter(c => c.m >= from && c.spend > 0); fb = true; }
  if (!cs.length) return '';
  const g = {}; for (const c of cs) { const o = OBJ[c.obj] || [String(c.obj || '').replace('OUTCOME_', ''), '']; const x = (g[o[0]] ||= { n: o[0], cls: o[1], sp: 0, link: 0, reach: 0, msg: 0 }); x.sp += c.spend; x.link += c.link; x.reach += c.reach; x.msg += c.msg || 0; }
  const rows = Object.values(g).sort((a, b) => b.sp - a.sp), tot = sum(rows.map(r => r.sp)) || 1, cheap = rows.filter(r => r.link >= 20).sort((a, b) => a.sp / a.link - b.sp / b.link)[0];
  return `<article class="mk-card" data-card="adobj" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Ke mana belanja iklan</h2><p>per tujuan kampanye · ${fb ? '12 bulan terakhir (periode ini tanpa iklan)' : esc(periodLabel())}</p></div></div>
    <div class="ob-rows">${rows.map(r => `<div class="ob-row"><div class="ob-top"><span class="mk-chip ${r.cls}">${esc(r.n)}</span><b>${rp(r.sp)}</b><small>${pctTxt(r.sp / tot)}</small></div><div class="ob-track"><i style="width:${Math.max(1, r.sp / tot * 100)}%"></i></div><div class="ob-sub"><span>${r.link ? `<b>${rp(r.sp / r.link)}</b> per klik` : 'tanpa klik link'}</span><span>${compact(r.link)} klik</span><span>${compact(r.reach)} jangkauan</span>${r.msg ? `<span>${fmt(r.msg)} chat</span>` : ''}</div></div>`).join('')}</div>
    ${rows.length > 1 && cheap ? `<p class="dm-sum">Klik termurah lewat tujuan <b>${esc(cheap.n)}</b>: ${rp(cheap.sp / cheap.link)} per klik.</p>` : ''}</article>`;
}
document.addEventListener('click', e => {
  if (!D) return;
  const t = e.target.closest('[data-txsel]'), m = e.target.closest('[data-txm]');
  if (t) { S.txSel = t.dataset.txsel; const y = scrollY; render(); scrollTo(0, y); if (innerWidth <= 860) document.querySelector('.tx-det')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  else if (m && !m.disabled) { S.txM = m.dataset.txm; const y = scrollY; render(); scrollTo(0, y); }
});
const TXK = { tx: { n: 'Transaksi', u: 'transaksi', f: v => fmt(Math.round(v)) }, rp: { n: 'Omzet', u: 'omzet', f: v => rp(v) } };
const CMP_NAME = f => f.tgt === 'jt' ? 'outlet DIY' : f.tgt === 'diy' ? 'outlet Jawa Tengah' : '';
function adsTxViz(w) {
  if (!D.g.visits?.last) return '';
  const fl = flights().filter(f => f.m?.tx && f.tgt !== 'out').slice(0, 8);
  if (!fl.length) return '';
  const k = S.txM === 'rp' && fl.some(f => f.m.rp) ? 'rp' : 'tx', L = f => f.m[k]?.lift, sel = fl.find(f => f.a === S.txSel) || fl[0];
  const max = Math.max(...fl.map(f => Math.abs(L(f) ?? 0)), .05), ok = fl.filter(f => L(f) != null), good = ok.filter(f => L(f) >= .05).length;
  const row = f => { const v = L(f); if (v == null) return `<button type="button" class="lv-row${f === sel ? ' on' : ''}" data-txsel="${f.a}"><span class="lv-l">${rangeText(f.a, f.b)}<small>${rp(f.sp)} · ${TGT[f.tgt]}</small></span><span class="lv-track"></span><b class="muted">—</b></button>`;
    const wv = Math.abs(v) / max * 50; return `<button type="button" class="lv-row${f === sel ? ' on' : ''}${f.a <= w.b && f.b >= w.a ? ' lv-in' : ''}" data-txsel="${f.a}"><span class="lv-l">${rangeText(f.a, f.b)}<small>${rp(f.sp)} · ${TGT[f.tgt]}</small></span><span class="lv-track"><i class="${v >= 0 ? 'up' : 'dn'}" style="${v >= 0 ? 'left' : 'right'}:50%;width:${wv.toFixed(1)}%"></i></span><b class="${v >= .05 ? 'up' : v <= -.05 ? 'dn' : ''}">${sgn(v * 100)}</b></button>`; };
  return `<article class="mk-card tx-card" data-card="adstx" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Dampak iklan ke outlet</h2><p>Apakah transaksi & omzet kasir di wilayah yang diiklankan naik lebih dari biasanya · ${fmt(fl.length)} periode iklan terakhir</p></div>
    <div class="mk-seg" role="tablist">${Object.entries(TXK).map(([kk, x]) => `<button type="button" data-txm="${kk}" class="${k === kk ? 'on' : ''}"${kk === 'rp' && !fl.some(f => f.m.rp) ? ' disabled title="Data omzet tersedia setelah pembaruan pagi"' : ''}>${x.n}</button>`).join('')}</div></div>
    <ol class="tx-how"><li><b>Sebelum iklan</b><span>rata-rata ${TXK[k].u} per hari selama 28 hari sebelum iklan mulai, di outlet wilayah sasaran iklan.</span></li>
      <li><b>Seperti biasa (tanpa iklan)</b><span>angka sebelum iklan × perubahan di <i>outlet pembanding</i> — provinsi yang tidak diiklankan — pada tanggal yang sama. Pembanding ikut kena musim, gajian, cuaca & libur yang sama, jadi sisanya kemungkinan karena iklan.</span></li>
      <li><b>Dampak iklan</b><span>angka nyata selama iklan − perkiraan seperti biasa. Bar hijau = lebih baik dari perkiraan tanpa iklan, merah muda = lebih buruk.</span></li></ol>
    <div class="tx-body"><section><p class="dm-sum"><b>${fmt(good)} dari ${fmt(ok.length)}</b> periode iklan, ${TXK[k].u} outlet lebih baik dari perkiraan tanpa iklan. Klik periode untuk rinciannya.</p>
      <div class="lv-rows">${fl.map(row).join('')}<div class="lv-row lv-ax" aria-hidden="true"><span></span><span class="lv-axt"><span>← lebih buruk dari perkiraan</span><span>lebih baik →</span></span><span></span></div></div></section>
      <section class="tx-det">${txDetail(sel, k)}</section></div>
    <details class="tx-more"><summary>Kenapa cara ini, dan batasannya</summary><ul>
      <li>Membandingkan dengan bulan lalu saja menyesatkan: transaksi naik-turun karena musim, tanggal gajian, libur sekolah, cuaca. Outlet pembanding mengalami hal yang sama di tanggal yang sama, jadi bedanya lebih mungkin karena iklan.</li>
      <li>Sasaran iklan dibaca dari belanja iklan per provinsi (Meta). Iklan ke Jawa Tengah → pembanding outlet DIY, dan sebaliknya. Iklan ke Jateng + DIY sekaligus tidak punya pembanding → dipakai pola tanggal yang sama tahun lalu (hari yang sama, 364 hari sebelumnya).</li>
      <li>Kalau pembanding ikut sedikit kena iklan, dampak terbaca lebih kecil dari sebenarnya. DIY hanya beberapa outlet, jadi baca sebagai arah, bukan angka pasti.</li>
      <li>Omzet = total pembayaran di kasir ESB (termasuk pesanan yang dibayar di outlet). Pesanan besar di satu hari bisa membuat omzet melonjak — cek juga transaksi.</li>
      <li>Iklan di Instagram/Facebook juga bisa mendorong pembelian lewat ojol atau pesanan CS yang tidak tercatat di kasir outlet, jadi dampak ini cenderung batas bawah.</li></ul></details>
    <button type="button" class="mk-quiet" data-go="iklan" data-gocard="adstxt">Lihat tabel lengkap semua periode →</button></article>`;
}
function txIdx(m, f) {
  const P = m.pts; if (!P?.length) return '';
  const W = 520, H = 150, l = 34, r = 8, t = 10, bt = 22, vs = P.flatMap(p => [p.t, p.c]).filter(v => v != null), lo = Math.min(80, ...vs), hi = Math.max(120, ...vs);
  const x = i => l + i * (W - l - r) / Math.max(1, P.length - 1), y = v => t + (H - t - bt) * (1 - (v - lo) / (hi - lo));
  const path = key => { let o = '', pen = false; P.forEach((p, i) => { if (p[key] == null) { pen = false; return; } o += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`; pen = true; }); return o; };
  const ia = P.findIndex(p => p.d >= f.a), ib = P.findLastIndex(p => p.d <= (f.m.tx?.pts ? f.b : f.b));
  let g = `<rect x="${x(ia)}" y="${t}" width="${Math.max(2, x(ib) - x(ia))}" height="${H - t - bt}" fill="#eaf1fb"/><text x="${(x(ia) + x(ib)) / 2}" y="${t + 11}" text-anchor="middle" class="tx-lbl">iklan</text>`;
  for (const v of [lo, 100, hi]) g += `<line x1="${l}" x2="${W - r}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 100 ? '#9aa8bb' : 'var(--grid)'}"${v === 100 ? ' stroke-dasharray="3 3"' : ''}/><text x="${l - 5}" y="${y(v) + 3.5}" text-anchor="end">${Math.round(v)}</text>`;
  g += `<text x="${l}" y="${H - 6}">${dLabel(P[0].d)}</text><text x="${W - r}" y="${H - 6}" text-anchor="end">${dLabel(P.at(-1).d)}</text>`;
  if (P.some(p => p.c != null)) g += `<path d="${path('c')}" fill="none" stroke="#9aa8bb" stroke-width="1.6"/>`;
  g += `<path d="${path('t')}" fill="none" stroke="var(--s1)" stroke-width="2.2"/>`;
  return `<svg class="tx-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Indeks harian">${g}</svg>`;
}
function txDetail(f, k) {
  const m = f.m[k], X = TXK[k], cn = CMP_NAME(f);
  if (!m) return `<p class="mk-empty">Data ${X.u} untuk periode ini belum tersedia.</p>`;
  const bName = m.base === 'c' ? `${cn} (tidak diiklankan) ${sgn(m.cCh * 100)}` : m.base === 'ly' ? `tanggal yang sama tahun lalu ${sgn(m.ly * 100)}` : 'tidak ada pembanding — dianggap sama dengan sebelum iklan';
  const verdict = m.lift >= .05 ? ['good', 'Lebih baik dari perkiraan tanpa iklan'] : m.lift <= -.05 ? ['bad', 'Lebih buruk dari perkiraan tanpa iklan'] : ['', 'Sama dengan perkiraan tanpa iklan'];
  const mx = Math.max(m.pre, m.exp, m.now) || 1, bar = (n, v, cls, sub) => `<div class="tx-b"><span>${n}<small>${sub}</small></span><span class="tx-bt"><i class="${cls}" style="width:${(v / mx * 100).toFixed(1)}%"></i></span><b>${X.f(v)}</b></div>`;
  const tx = f.m.tx, r = f.m.rp, roas = r && r.extra > 0 ? r.extra / f.sp : null, cpt = tx && tx.extra > 0 ? f.sp / tx.extra : null;
  const seasonWarn = (m.base === 'c' && m.ly != null ? (m.ly >= .03 && m.ch >= .03 && Math.abs(m.ly - m.ch) < .03 ? `<li>Tanggal yang sama tahun lalu (tanpa iklan) juga ${sgn(m.ly * 100)} — sebagian kenaikan bisa karena musim.</li>` : `<li>Pola tanggal sama tahun lalu (tanpa iklan): ${sgn(m.ly * 100)}.</li>`) : '')
    + (m.base === 'c' && m.lift >= .05 && m.ch < .03 ? `<li>Hati-hati: ${X.u} wilayah iklan sendiri ${m.ch < 0 ? 'justru turun' : 'hanya naik'} ${sgn(m.ch * 100)}; dampak terbaca besar karena ${cn} turun ${sgn(m.cCh * 100)}. Cek apakah ada hal lain di sana (outlet tutup/renovasi, stok habis, cuaca).</li>` : '')
    + (m.base === 'c' && m.lift <= -.05 && m.ch > -.03 ? `<li>${X.u[0].toUpperCase() + X.u.slice(1)} wilayah iklan sendiri ${sgn(m.ch * 100)}, tapi ${cn} naik lebih cepat (${sgn(m.cCh * 100)}).</li>` : '');
  return `<div class="tx-dh"><div><b>${rangeText(f.a, f.b)}</b><small>${f.days} hari · belanja ${rp(f.sp)} · sasaran ${TGT[f.tgt]}${f.season.length ? ' · ' + esc(f.season.join(', ')) : ''}</small></div><span class="mk-chip ${verdict[0]}">${verdict[1]}</span></div>
    ${(() => { const chg = v => `${v >= 0 ? 'naik' : 'turun'} ${pctTxt(Math.abs(v))}`, nd = f.v?.n || f.days, perDay = m.now - m.exp;
      const head = m.lift >= .05 ? `Iklan kemungkinan membantu: ${X.u} <b class="pos">${X.f(Math.abs(m.extra))} lebih banyak</b> dari perkiraan tanpa iklan.` : m.lift <= -.05 ? `Tidak terlihat dampak iklan: ${X.u} <b class="neg">${X.f(Math.abs(m.extra))} lebih sedikit</b> dari perkiraan tanpa iklan.` : `Tidak terlihat beda: ${X.u} hampir sama dengan perkiraan tanpa iklan.`;
      const s2 = m.base === 'c' ? `<li><b>${cn[0].toUpperCase() + cn.slice(1)}</b> (tidak diiklankan), tanggal sama: ${chg(m.cCh)}.${Math.abs(m.cCh) >= .03 ? ` Artinya periode ini secara umum memang sedang ${m.cCh < 0 ? 'sepi' : 'ramai'}.` : ''}</li>` : m.base === 'ly' ? `<li><b>Tanggal sama tahun lalu</b> (tanpa iklan): ${chg(m.ly)} — dipakai sebagai pola biasa karena tidak ada outlet pembanding.</li>` : '<li>Tidak ada pembanding, jadi perkiraan tanpa iklan dianggap sama dengan sebelum iklan.</li>';
      return `<p class="tx-head">${head}</p><ol class="tx-steps"><li><b>Outlet ${TGT[f.tgt]}</b> (diiklankan): ${X.u} ${chg(m.ch)}, dari ${X.f(m.pre)} menjadi ${X.f(m.now)} per hari.</li>${s2}<li>Kalau ${TGT[f.tgt]} mengikuti pola itu, perkiraannya <b>${X.f(m.exp)}/hari</b>. Nyatanya <b>${X.f(m.now)}/hari</b> → ${X.f(Math.abs(perDay))} per hari ${perDay >= 0 ? 'lebih banyak' : 'lebih sedikit'}, atau <b>${X.f(Math.abs(m.extra))}</b> selama ${nd} hari.</li></ol>${nd < 7 ? `<p class="tx-warn">Periode pendek (${nd} hari): angka mudah dipengaruhi satu-dua hari tertentu, anggap sebagai petunjuk kasar.</p>` : ''}`; })()}
    <div class="tx-bars">${bar('Sebelum iklan', m.pre, 'pre', 'rata-rata per hari')}${bar('Tanpa iklan', m.exp, 'exp', 'perkiraan per hari')}${bar('Selama iklan', m.now, m.now >= m.exp ? 'up' : 'dn', 'nyata per hari')}</div>
    <div class="tx-kpi">${tx ? `<div><small>Transaksi vs perkiraan tanpa iklan</small><b class="${tx.extra >= 0 ? 'pos' : 'neg'}">${tx.extra >= 0 ? '+' : '−'}${fmt(Math.round(Math.abs(tx.extra)))}</b></div>` : ''}${r ? `<div><small>Omzet vs perkiraan tanpa iklan</small><b class="${r.extra >= 0 ? 'pos' : 'neg'}">${r.extra >= 0 ? '+' : '−'}${rp(Math.abs(r.extra))}</b></div>` : ''}<div><small>Belanja iklan</small><b>${rp(f.sp)}</b></div>${roas != null ? `<div title="omzet tambahan ÷ belanja iklan"><small>Tiap Rp1 iklan menghasilkan omzet tambahan</small><b>±Rp${roas.toFixed(0)}</b></div>` : cpt != null ? `<div><small>Biaya per transaksi tambahan</small><b>${rp(cpt)}</b></div>` : ''}</div>
    <h4 class="tx-h">Pergerakan harian <small>rata-rata 7 hari · 100 = rata-rata sebelum iklan</small></h4>${txIdx(m, f)}
    <div class="mk-legend"><span><i class="line" style="background:var(--s1)"></i>Outlet ${TGT[f.tgt]} (diiklankan)</span>${m.pts.some(p => p.c != null) ? `<span><i class="line" style="background:#9aa8bb"></i>${cn ? cn[0].toUpperCase() + cn.slice(1) : 'Pembanding'} (pembanding)</span>` : ''}</div>
    <ul class="tx-notes">${seasonWarn}${f.camps.length ? `<li>Kampanye: ${esc(f.camps.join(' · '))}</li>` : ''}${m.base !== 'c' ? '<li>Tanpa outlet pembanding (iklan menyasar Jateng & DIY), jadi hasil ini lebih kasar.</li>' : ''}</ul>`;
}
// ---- daftar iklan (materi + angka) ----
const AD_STATUS = { ACTIVE: ['Aktif', 'good'], PAUSED: ['Dijeda', ''], CAMPAIGN_PAUSED: ['Kampanye dijeda', ''], ADSET_PAUSED: ['Set iklan dijeda', ''], ARCHIVED: ['Diarsipkan', ''], DELETED: ['Dihapus', ''], DISAPPROVED: ['Ditolak', 'bad'], WITH_ISSUES: ['Bermasalah', 'bad'], PENDING_REVIEW: ['Ditinjau', 'warn'] };
const CTA = { LEARN_MORE: 'Pelajari lebih lanjut', SHOP_NOW: 'Belanja sekarang', ORDER_NOW: 'Pesan sekarang', MESSAGE_PAGE: 'Kirim pesan', WHATSAPP_MESSAGE: 'Kirim WhatsApp', GET_DIRECTIONS: 'Petunjuk arah', CALL_NOW: 'Telepon', SEND_MESSAGE: 'Kirim pesan', INSTAGRAM_MESSAGE: 'Kirim pesan IG', VIEW_INSTAGRAM_PROFILE: 'Lihat profil IG', SIGN_UP: 'Daftar', BOOK_TRAVEL: 'Pesan', NO_BUTTON: '' };
function adsIn(months) {
  return (D.m.ads?.ads || []).map(a => { const t = [0, 0, 0, 0, 0, 0], ms = []; for (const [m, v] of Object.entries(a.mo || {})) if (months.has(m)) { v.forEach((x, i) => { t[i] += x; }); ms.push(m); } return { ...a, t, ms: ms.sort() }; }).filter(a => a.t[0] > 0);
}
function adsCard(months) {
  if (!D.m.ads?.ads) return '<article class="mk-card" data-card="ads"><div class="mk-card-head"><div><h2>Iklan</h2><p>Materi iklan tampil setelah pembaruan data berikutnya.</p></div></div></article>';
  let list = adsIn(months); if (S.adCamp) list = list.filter(a => a.camp === S.adCamp);
  list.sort((a, b) => b.t[0] - a.t[0]);
  const pg = pager('ads', list.length, 6);
  const thumb = (a, cls = 'ad-th') => adImg(a) ? `<img class="${cls}" src="${esc(adImg(a))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'${cls} ad-noimg',textContent:'Tanpa gambar'}))">` : `<span class="${cls} ad-noimg">Tanpa gambar</span>`;
  const st = a => { const x = AD_STATUS[a.status] || [a.status ? a.status.toLowerCase() : '', '']; return x[0] ? `<span class="mk-chip ${x[1]}">${esc(x[0])}</span>` : ''; };
  const detail = a => { const [sp, imp, reach, link, eng, msg] = a.t, o = OBJ[a.obj] || [String(a.obj || '').replace('OUTCOME_', ''), ''];
    return `<div class="ad-detail">${a.type === 'video' ? `<div>${adMain(a.id, thumb(a, 'ad-big'))}</div>` : thumb(a, 'ad-big')}<div><div class="ad-meta">${st(a)} <span class="mk-chip ${o[1]}">${esc(o[0])}</span>${a.type === 'video' ? ' <span class="mk-chip">Video</span>' : ''}</div>
      ${a.title ? `<h3>${esc(a.title)}</h3>` : ''}<p class="ad-body">${a.body ? esc(a.body) : '<span class="muted">Teks iklan tidak tersedia (iklan memakai postingan yang sudah ada).</span>'}</p>
      ${CTA[a.cta] ? `<p class="ad-cta">Tombol: <b>${esc(CTA[a.cta])}</b></p>` : ''}
      <dl class="ad-stats"><div><dt>Belanja</dt><dd>${rp(sp)}</dd></div><div><dt>Tayangan</dt><dd>${fmt(imp)}</dd></div><div><dt>Jangkauan</dt><dd>${fmt(reach)}</dd></div><div><dt>Klik link</dt><dd>${fmt(link)}</dd></div><div><dt>Rp / klik</dt><dd>${link ? rp(sp / link) : '—'}</dd></div><div><dt>Interaksi</dt><dd>${fmt(eng)}</dd></div><div><dt>Chat dimulai</dt><dd>${fmt(msg)}</dd></div><div><dt>CPM</dt><dd>${imp ? rp(sp / imp * 1000) : '—'}</dd></div></dl>
      ${adAud(a)}
      <p class="mk-note" style="margin:8px 0">Kampanye: ${esc(a.camp)} · Set iklan: ${esc(a.set || '—')} · Dibuat ${a.created ? dLabelY(a.created) : '—'} · Angka bulan ${a.ms.map(m => mLabel(m + '-01')).join(', ')}</p>
      <div class="ad-links">${a.ig ? `<a class="mk-pill-link" href="${esc(a.ig)}" target="_blank" rel="noopener">Lihat di Instagram ↗</a>` : ''}${a.fb ? `<a class="mk-pill-link" href="${esc(a.fb)}" target="_blank" rel="noopener">Lihat di Facebook ↗</a>` : ''}<a class="mk-pill-link" href="https://adsmanager.facebook.com/adsmanager/manage/ads?act=${esc(String(a.acc).replace('act_', ''))}&selected_ad_ids=${esc(a.id)}" target="_blank" rel="noopener">Buka di Ads Manager ↗</a></div></div></div>`; };
  return `<article class="mk-card" data-card="ads" style="margin-top:14px"><div class="mk-card-head"><div><h2>Iklan</h2><p>${S.adCamp ? `Kampanye <b>${esc(S.adCamp)}</b> · <button type="button" class="mk-link" data-adclear>tampilkan semua</button>` : 'Semua iklan yang berbelanja di periode ini'} · klik untuk melihat materi & rinciannya</p></div><span class="mk-count">${fmt(list.length)} iklan</span></div>
  ${list.length ? `<div class="ad-list">${list.slice(pg.from, pg.to).map(a => `<div class="ad-row${S.adOpen === a.id ? ' open' : ''}" data-ad="${esc(a.id)}" role="button" tabindex="0" aria-expanded="${S.adOpen === a.id}">${thumb(a)}<div class="ad-txt"><b>${esc(a.name)}</b><span>${esc((a.body || a.title || a.camp).slice(0, 140))}</span><small>${st(a)} ${a.ms.length ? mLabel(a.ms[0] + '-01') + (a.ms.length > 1 ? '–' + mLabel(a.ms.at(-1) + '-01') : '') : ''}</small></div><div class="p-num">${rp(a.t[0])}<small>${fmt(a.t[3])} klik · ${compact(a.t[2])} jangkauan</small></div></div>${S.adOpen === a.id ? detail(a) : ''}`).join('')}</div>${pg.html}` : '<p class="mk-empty">Tidak ada iklan yang berbelanja di periode ini.</p>'}</article>`;
}

// ================= Upgrade 15 Des: wilayah iklan, iklan vs transaksi, topik ulasan, diagnosa klik rute =================
const PROV_IN = { 'Central Java': 'jt', 'Special Region of Yogyakarta': 'diy' };
const regIn = r => !!PROV_IN[r];
const provOfLoc = l => /sleman|yogyakarta|bantul|kulon ?progo|gunung ?kidul|jogja/i.test(`${l.city} ${l.title}`) ? 'diy' : 'jt';
const pctTxt = (v, d = 0) => (v * 100).toFixed(d).replace('.', ',') + '%';
const sgn = (v, d = 0) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d).replace('.', ',') + '%';

// ---- 1. Wilayah iklan: berapa belanja jatuh di luar Jawa Tengah & DIY ----
// Belanja per hari per wilayah (dayReg) bila ada; kalau belum, bulanan akun (region).
function regSplit(a, b) {
  const dr = D.m.ads?.dayReg;
  if (dr && Object.keys(dr).length) { const t = [0, 0, 0]; for (const [d, v] of Object.entries(dr)) if (d >= a && d <= b) v.forEach((x, i) => { t[i] += x; }); return { jt: t[0], diy: t[1], out: t[2], exact: true }; }
  const ms = new Set(dates(a, b).map(d => d.slice(0, 7))), t = { jt: 0, diy: 0, out: 0, exact: false };
  for (const [m, r, , , sp] of D.m.ads?.region || []) if (ms.has(m)) t[PROV_IN[r] || 'out'] += sp || 0;
  return t;
}
// Perkiraan belanja luar wilayah per kampanye: belanja iklan x porsi wilayah iklan itu (selama tayang).
function campOutside(months) {
  const o = {};
  for (const a of adsIn(months)) {
    const rg = a.rg || []; if (!rg.length) continue;
    const useSp = rg.some(r => r[3] != null), tot = sum(rg.map(r => useSp ? r[3] : r[1])); if (!tot) continue;
    const outShare = sum(rg.filter(r => !regIn(r[0])).map(r => useSp ? r[3] : r[1])) / tot;
    const c = (o[a.camp] ||= { name: a.camp, obj: a.obj, spend: 0, out: 0, prov: {} }); c.spend += a.t[0]; c.out += a.t[0] * outShare;
    for (const r of rg) c.prov[r[0]] = (c.prov[r[0]] || 0) + (useSp ? r[3] : r[1]) / tot * a.t[0];
  }
  return Object.values(o).filter(c => c.spend > 0).map(c => ({ ...c, share: c.out / c.spend })).sort((x, y) => y.out - x.out);
}
function regionCard(w, months) {
  const s = regSplit(w.a, w.b), tot = s.jt + s.diy + s.out;
  if (!tot) return '';
  const out = s.out / tot, camps = campOutside(months).filter(c => c.share >= .2 && c.out >= 10000);
  const cw = cwnd('ads'), ms = [...new Set(dates(cw.a, cw.b).map(d => d.slice(0, 7)))];
  const pts = ms.map(m => { const r = regSplit(m + '-01', monthEnd(m)), t = r.jt + r.diy + r.out; return { label: mLabel(m + '-01'), v: t, a: r.jt + r.diy, tip: `<b>${mLabel(m + '-01')}</b><div class="t-row"><span>Jawa Tengah & DIY</span><b>${rp(r.jt + r.diy)}</b></div><div class="t-row"><span>Luar wilayah outlet</span><b>${rp(r.out)}${t ? ` (${pctTxt(r.out / t)})` : ''}</b></div>` }; });
  S._regPts = pts;
  const topProv = c => Object.entries(c.prov).filter(([k]) => !regIn(k)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => PROV[k] || k).join(', ');
  return `<article class="mk-card" data-card="region" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Wilayah iklan</h2><p>Apakah belanja iklan jatuh di wilayah outlet (Jawa Tengah & DIY) · ${esc(periodLabel())}</p></div>${out >= .15 ? `<span class="mk-chip ${out >= .5 ? 'bad' : 'warn'}">${pctTxt(out)} di luar wilayah</span>` : '<span class="mk-chip good">Tepat wilayah</span>'}</div>
    <div class="rg-stats"><div><span>Jawa Tengah</span><b>${rp(s.jt)}</b><small>${shareTxt(s.jt, tot)}</small></div><div><span>DI Yogyakarta</span><b>${rp(s.diy)}</b><small>${shareTxt(s.diy, tot)}</small></div><div class="${out >= .15 ? 'is-bad' : ''}"><span>Luar wilayah outlet</span><b>${rp(s.out)}</b><small>${shareTxt(s.out, tot)}</small></div></div>
    <div class="mk-split" role="img" aria-label="Porsi belanja per wilayah"><i style="width:${s.jt / tot * 100}%;background:var(--s1)"></i><i style="width:${s.diy / tot * 100}%;background:#7aa5e3"></i><i style="flex:1;background:var(--s2)"></i></div>
    <div class="mk-legend"><span><i class="box" style="background:var(--s1)"></i>Jawa Tengah</span><span><i class="box" style="background:#7aa5e3"></i>DI Yogyakarta</span><span><i class="box" style="background:var(--s2)"></i>Luar wilayah</span></div>
    ${ms.length > 1 ? `<h3 class="rg-h">Per bulan <small>arahkan kursor untuk rinciannya</small></h3><div class="mk-chart" id="c-reg"></div>` : ''}
    ${camps.length ? `<h3 class="rg-h">Kampanye yang banyak tayang di luar wilayah</h3><div class="mk-table-wrap"><table class="mk-table"><thead><tr><th>Kampanye</th><th>Belanja</th><th>Luar wilayah</th><th class="tl">Provinsi terbanyak</th></tr></thead><tbody>${camps.slice(0, 8).map(c => `<tr><td class="name" style="white-space:normal;max-width:340px;min-width:170px">${esc(c.name)}</td><td>${rp(c.spend)}</td><td><span class="mk-chip ${c.share >= .5 ? 'bad' : 'warn'}">${pctTxt(c.share)}</span> <span class="muted">≈${rp(c.out)}</span></td><td class="tl" style="white-space:normal">${esc(topProv(c))}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <p class="mk-note">${s.exact ? 'Belanja per hari per provinsi dari Meta.' : 'Belanja per bulan penuh per provinsi dari Meta.'} Belanja per kampanye di luar wilayah = perkiraan dari porsi provinsi iklannya. Kalau memang disengaja (mis. menyasar pelancong yang akan membeli oleh-oleh), abaikan; kalau tidak, batasi lokasi di set iklan ke Jawa Tengah & DIY atau radius outlet.</p></article>`;
}
// Porsi audiens IG di wilayah outlet (dari kota yang terdata).
function igLocLine(set, fol) {
  const sh = x => x?.loc?.[1] ? x.loc[0] / x.loc[1] : null, a = sh(set), f = sh(fol);
  if (a == null) return '';
  const bad = a < .5;
  return `<p class="dm-loc ${bad ? 'is-bad' : ''}"><b>${pctTxt(a)}</b> berada di Jawa Tengah & DIY <small>(wilayah outlet, dari kota yang terdata)</small>${f != null && set !== fol ? ` · followers ${pctTxt(f)}` : ''}.${bad ? ' Sebagian besar audiens ini tidak bisa datang ke outlet.' : ''}</p>`;
}

// ---- 2. Iklan vs transaksi outlet ----
// Periode iklan = hari berurutan dengan belanja (jeda ≤3 hari digabung). Dibandingkan transaksi kasir outlet di
// provinsi sasaran: selama iklan vs 28 hari sebelumnya, dikoreksi perubahan outlet di provinsi lain (pembanding).
const SEASONS = [['2025-03-01', '2025-04-07', 'Ramadan & Lebaran'], ['2026-02-17', '2026-03-28', 'Ramadan & Lebaran'], ['2025-12-18', '2026-01-03', 'Nataru'], ['2026-12-18', '2027-01-03', 'Nataru'], ['2025-06-20', '2025-07-13', 'Libur sekolah'], ['2026-06-20', '2026-07-12', 'Libur sekolah']];
function flights() {
  if (D.cache.fl) return D.cache.fl;
  const dr = D.m.ads?.dayReg || {}, day = {};
  for (const [d, v] of Object.entries(dr)) day[d] = { sp: sum(v), r: v };
  if (!Object.keys(day).length) for (const [d, v] of Object.entries(D.adsByDay)) day[d] = { sp: v.spend, r: null };
  const ds = Object.keys(day).filter(d => day[d].sp >= 20000).sort(), out = [];
  for (const d of ds) { const f = out.at(-1); if (f && daysBetween(f.b, d) <= 4) f.b = d; else out.push({ a: d, b: d }); }
  const V = D.g.visits;
  const res = out.map(f => {
    const r = [0, 0, 0]; let sp = 0; for (const d of dates(f.a, f.b)) { const x = day[d]; if (!x) continue; sp += x.sp; if (x.r) x.r.forEach((v, i) => { r[i] += v; }); }
    if (!r[0] && !r[1] && !r[2]) { const ms = new Set(dates(f.a, f.b).map(d => d.slice(0, 7))); for (const [m, k, , , s] of D.m.ads?.region || []) if (ms.has(m)) r[k === 'Central Java' ? 0 : k === 'Special Region of Yogyakarta' ? 1 : 2] += s; }
    const rt = sum(r) || 1, sh = r.map(x => x / rt);
    const tgt = sh[2] >= .6 ? 'out' : sh[0] >= .7 ? 'jt' : sh[1] >= .7 ? 'diy' : 'all';
    const o = { ...f, days: daysBetween(f.a, f.b) + 1, sp, sh, tgt, season: SEASONS.filter(s => f.a <= s[1] && f.b >= s[0]).map(s => s[2]) };
    o.camps = [...new Set((D.m.ads?.campaigns || []).filter(c => c.m >= f.a.slice(0, 7) && c.m <= f.b.slice(0, 7)).sort((x, y) => y.spend - x.spend).map(c => c.name))].slice(0, 3);
    if (!V?.last || f.a < addDays(V.start, 28) || f.a > V.last) return o;
    const b = f.b > V.last ? V.last : f.b, n = daysBetween(f.a, b) + 1, pa = addDays(f.a, -28), pb = addDays(f.a, -1);
    const grp = p => D.locations.filter(l => V.byLoc[l.id] && (p === 'all' || provOfLoc(l) === p));
    const avg = (locs, a2, b2) => { let t = 0; const nd = daysBetween(a2, b2) + 1; for (const l of locs) { const arr = V.byLoc[l.id]; for (let i = daysBetween(V.start, a2); i <= daysBetween(V.start, b2); i++) t += arr[i] || 0; } return t / nd; };
    const T = tgt === 'out' ? grp('all') : grp(tgt === 'all' ? 'all' : tgt), C = tgt === 'jt' ? grp('diy') : tgt === 'diy' ? grp('jt') : null;
    const tNow = avg(T, f.a, b), tPre = avg(T, pa, pb), ch = tPre ? tNow / tPre - 1 : null;
    const cCh = C?.length ? (() => { const x = avg(C, f.a, b), y = avg(C, pa, pb); return y ? x / y - 1 : null; })() : null;
    const lift = ch == null ? null : cCh == null ? ch : ch - cCh, extra = lift != null && tPre ? tPre * (1 + (cCh ?? 0)) * lift * n : null;
    // Dampak per ukuran (owner 15 Des): transaksi & omzet kasir. "Seperti biasa" = sebelum iklan × perubahan pembanding
    // (provinsi yang tidak diiklankan, tanggal sama); tanpa pembanding pakai pola tanggal sama tahun lalu (−364 hari, hari sama).
    const src = k => k === 'rp' ? (V.rp?.byLoc ? { by: V.rp.byLoc, st: V.rp.start, x: 1000 } : null) : { by: V.byLoc, st: V.start, x: 1 };
    const dayV = (S, locs, d) => { const i = daysBetween(S.st, d); let t = 0; for (const l of locs) t += S.by[l.id]?.[i] || 0; return t * S.x; };
    const avgK = (S, locs, a2, b2) => { if (!S || !locs?.length || a2 < S.st) return null; let t = 0; for (const d of dates(a2, b2)) t += dayV(S, locs, d); return t / (daysBetween(a2, b2) + 1); };
    const calc = k => { const S = src(k), pre = avgK(S, T, pa, pb), now = avgK(S, T, f.a, b); if (!pre || now == null) return null;
      const cPre = avgK(S, C, pa, pb), cNow = avgK(S, C, f.a, b), cChK = cPre ? cNow / cPre - 1 : null;
      const lyA = avgK(S, T, addDays(f.a, -364), addDays(b, -364)), lyP = avgK(S, T, addDays(pa, -364), addDays(pb, -364)), ly = lyA != null && lyP ? lyA / lyP - 1 : null;
      const base = cChK != null ? 'c' : ly != null ? 'ly' : 'pre', bCh = cChK ?? ly ?? 0, ch = now / pre - 1, exp = pre * (1 + bCh);
      const lo = addDays(f.a, -28), hi = addDays(b, 14) > V.last ? V.last : addDays(b, 14), roll = (locs, d, ref) => { let t = 0; for (let j = 0; j < 7; j++) t += dayV(S, locs, addDays(d, -j)); return t / 7 / ref * 100; };
      const pts = dates(lo, hi).map(d => ({ d, t: roll(T, d, pre), c: cPre ? roll(C, d, cPre) : null }));
      return { pre, now, ch, cPre, cNow, cCh: cChK, ly, base, bCh, exp, lift: ch - bCh, extraDay: now - exp, extra: (now - exp) * n, pts };
    };
    o.m = { tx: calc('tx'), rp: calc('rp') };
    o.v = { n, b, tNow, tPre, ch, cCh, lift: o.m.tx ? o.m.tx.lift : lift, extra: o.m.tx ? o.m.tx.extra : extra, nT: T.length, nC: C?.length || 0, sparkPts: dates(addDays(f.a, -28), (addDays(b, 14) > V.last ? V.last : addDays(b, 14))).map(d => ({ v: (() => { let t = 0; const i = daysBetween(V.start, d); for (const l of T) t += V.byLoc[l.id][i] || 0; return t; })(), d })) };
    return o;
  }).filter(f => f.sp >= 200000 && f.days >= 3).reverse();
  return (D.cache.fl = res);
}
const TGT = { jt: 'Jawa Tengah', diy: 'DI Yogyakarta', all: 'Jateng + DIY', out: 'Luar wilayah' };
function adsTxCard(w) {
  if (!D.g.visits?.last) return '';
  const fl = flights(); if (!fl.length) return '';
  const inP = f => f.a <= w.b && f.b >= w.a;
  const rows = S.more.flights ? fl : fl.slice(0, 8);
  const verdict = f => { const v = f.v; if (!v) return '<span class="muted">data kasir belum ada</span>';
    if (f.tgt === 'out') return '<span class="mk-chip warn">Sasaran di luar wilayah outlet</span>';
    const L = v.lift; if (L == null) return '<span class="muted">—</span>';
    if (L >= .05) return `<span class="mk-chip good">Naik ${sgn(L * 100)}</span>`;
    if (L <= -.05) return `<span class="mk-chip bad">Tidak terlihat dampak</span>`;
    return '<span class="mk-chip">Tidak terlihat beda</span>'; };
  const ok = fl.filter(f => f.v?.lift != null && f.tgt !== 'out'), good = ok.filter(f => f.v.lift >= .05);
  const spOk = sum(ok.map(f => f.sp)), exOk = sum(good.map(f => Math.max(0, f.v.extra || 0)));
  return `<article class="mk-card" data-card="adstxt"><div class="mk-card-head"><div><h2>Iklan vs transaksi outlet</h2><p>Apakah periode iklan menaikkan transaksi kasir di wilayah sasarannya · semua periode iklan, tidak ikut filter periode</p></div><span class="mk-count">${fmt(fl.length)} periode iklan</span></div>
    ${ok.length ? `<p class="dm-sum"><b>${fmt(good.length)} dari ${fmt(ok.length)} periode iklan</b> diikuti kenaikan transaksi yang lebih cepat dari pembanding${exOk ? ` · ±${fmt(exOk)} transaksi tambahan` : ''}.</p>` : ''}
    <div class="mk-table-wrap"><table class="mk-table tx-table"><thead><tr><th>Periode iklan</th><th>Belanja</th><th>Sasaran</th><th>Transaksi/hari</th><th>Perubahan</th><th>Pembanding</th><th>Hasil</th><th>Tren transaksi</th></tr></thead><tbody>
    ${rows.map(f => { const v = f.v; return `<tr class="${inP(f) ? 'tx-in' : ''}"><td class="name" style="white-space:normal;min-width:180px">${rangeText(f.a, f.b)}<small>${f.days} hari${f.camps.length ? ' · ' + esc(f.camps.join(' · ')).slice(0, 110) : ''}</small>${f.season.length ? `<span class="mk-chip info">${esc(f.season.join(', '))}</span>` : ''}</td><td>${rp(f.sp)}</td><td>${TGT[f.tgt]}<small class="muted" style="display:block">${f.sh.map((x, i) => x >= .05 ? ['Jateng', 'DIY', 'luar'][i] + ' ' + pctTxt(x) : '').filter(Boolean).join(' · ')}</small></td><td>${v ? `${fmt(v.tNow)}<small class="muted" style="display:block">sebelumnya ${fmt(v.tPre)}</small>` : '—'}</td><td>${v?.ch != null ? `<b class="${v.ch >= 0 ? 'pos' : 'neg'}">${sgn(v.ch * 100)}</b>` : '—'}</td><td>${v?.cCh != null ? `${sgn(v.cCh * 100)}<small class="muted" style="display:block">${v.nC} outlet ${f.tgt === 'jt' ? 'DIY' : 'Jateng'}${(f.tgt === 'jt' ? f.sh[1] : f.sh[0]) >= .1 ? ` · ikut kena ${pctTxt(f.tgt === 'jt' ? f.sh[1] : f.sh[0])} iklan` : ''}</small>` : (f.m?.tx?.base === 'ly' ? `${sgn(f.m.tx.ly * 100)}<small class="muted" style="display:block">pola tanggal sama tahun lalu</small>` : '<span class="muted">tidak ada</span>')}</td><td>${verdict(f)}${v?.lift >= .05 && v.extra > 0 ? `<small class="muted" style="display:block">±${fmt(v.extra)} transaksi · ${rp(f.sp / v.extra)}/transaksi</small>` : ''}</td><td class="tx-sp">${v ? spark(v.sparkPts.map(p => ({ v: p.v }))) : ''}</td></tr>`; }).join('')}
    </tbody></table></div>${moreBtn('flights', fl.length, rows.length, 'periode iklan')}
    <p class="mk-note">Transaksi/hari = rata-rata transaksi kasir outlet di provinsi sasaran selama iklan; "sebelumnya" = 28 hari sebelum iklan mulai. Pembanding = perubahan outlet di provinsi lain pada tanggal yang sama (menyaring efek musim, gajian, libur). Hasil = selisih keduanya: "Naik" bila ≥5 poin lebih tinggi dari pembanding. Pembanding yang ikut kena iklan membuat hasil cenderung terlalu kecil; pembanding DIY hanya 4 outlet, jadi baca sebagai arah, bukan angka pasti. Tanpa pembanding (sasaran Jateng + DIY), perubahan bisa karena musim — lihat label musim. Baris biru = berjalan di periode terpilih. Grafik: transaksi harian dari 28 hari sebelum sampai 14 hari sesudah iklan.</p></article>`;
}

// ---- 3. Topik ulasan ----
const TOPICS = [
  ['habis', 'Produk habis', /\b(habis|kehabisan|kosong|sold ?out|stok|stock|tinggal dikit|tinggal sedikit|ga ada|gak ada|nggak ada|ngga ada|tidak ada|ndak ada|udah abis|abis)\b/i],
  ['segar', 'Kesegaran & kualitas', /\b(basi|jamur|berjamur|asam|kecut|keras|alot|kering|bantet|lembek|bau|kadaluarsa|expired|tidak fresh|ga fresh|kurang fresh|gak fresh|seret)\b/i],
  ['rasa', 'Rasa', /\b(enak|lezat|rasa|rasanya|manis|kemanisan|hambar|gurih|lembut|empuk|moist|nagih|mantap|mantab|recommended|favorit)\b/i],
  ['layan', 'Pelayanan & staf', /\b(pelayanan|layanan|melayani|pelayan|kasir|mbak|mas|staf|staff|karyawan|pegawai|ramah|jutek|judes|cuek|sopan|jutek|senyum|service|servis|admin)\b/i],
  ['harga', 'Harga & promo', /\b(harga|mahal|murah|promo|diskon|terjangkau|worth|pricey|ekonomis|kemahalan|member|poin)\b/i],
  ['antre', 'Antre & lama', /\b(antri|antre|ngantri|lama|lambat|nunggu|menunggu|ditunggu|lelet)\b/i],
  ['tempat', 'Tempat & kebersihan', /\b(bersih|kotor|tempat|tempatnya|parkir|parkiran|nyaman|sempit|panas|ac|toilet|lalat|semut|outlet|toko|lokasi|strategis)\b/i],
  ['pesan', 'Pesanan & kemasan', /\b(pesan|pesanan|order|kirim|dikirim|ojol|gofood|grabfood|shopee|delivery|diantar|salah|kemasan|packaging|box|dus|hampers|tulisan)\b/i],
];
const topicsOf = r => r.txt ? TOPICS.filter(t => t[2].test(r.txt)).map(t => t[0]) : [];
const tName = k => TOPICS.find(t => t[0] === k)?.[1] || k;
function lostOf(locId, a, b) {
  const L = D.g.lost?.byLoc?.[locId]; if (!L) return null;
  const t = [0, 0, 0, 0]; for (const [m, v] of Object.entries(L)) if (m >= a.slice(0, 7) && m <= b.slice(0, 7)) v.forEach((x, i) => { t[i] += x; });
  return t[0] + t[1] ? { lost: t[1] / (t[0] + t[1]), so: t[3] ? t[2] / t[3] : 0 } : null;
}
function topicCard(w, inP) {
  const all = inP.filter(r => r.txt), neg = all.filter(r => r.s <= 3);
  if (!all.length) return '';
  const lyList = w.hasLy ? rvIn(w.pa, w.pb).filter(r => r.txt) : [];
  const rows = TOPICS.map(([k, n]) => { const m = all.filter(r => topicsOf(r).includes(k)), ng = m.filter(r => r.s <= 3), ly = lyList.filter(r => topicsOf(r).includes(k) && r.s <= 3).length; return { k, n, tot: m.length, neg: ng.length, pos: m.length - ng.length, ly }; }).filter(r => r.tot).sort((a, b) => b.neg - a.neg || b.tot - a.tot);
  const max = Math.max(...rows.map(r => r.tot), 1);
  const locs = {}; for (const r of neg) { const o = (locs[r.loc] ||= { n: 0, t: {} }); o.n++; for (const k of topicsOf(r)) o.t[k] = (o.t[k] || 0) + 1; }
  const lr = Object.entries(locs).map(([id, o]) => ({ id, ...o, lo: lostOf(id, w.a, w.b) })).sort((a, b) => b.n - a.n);
  const allLost = (() => { if (!D.g.lost) return null; const xs = D.locations.map(l => lostOf(l.id, w.a, w.b)).filter(Boolean); return xs.length ? sum(xs.map(x => x.lost)) / xs.length : null; })();
  const habisN = rows.find(r => r.k === 'habis')?.neg || 0;
  return `<article class="mk-card" data-card="topics" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Topik ulasan</h2><p>${esc(periodLabel())} · ${fmt(all.length)} ulasan berteks, ${fmt(neg.length)} bintang 1–3 · klik topik untuk menyaring daftar</p></div>${S.revTopic ? `<button type="button" class="mk-link" data-topic="">Hapus saringan topik</button>` : ''}</div>
    <div class="tp-grid"><section><div class="mk-legend"><span><i class="box" style="background:var(--bad)"></i>Keluhan (★1–3)</span><span><i class="box" style="background:var(--good)"></i>Pujian / netral (★4–5)</span></div>
    <div class="tp-head"><span>Topik</span><span>keluhan / semua sebutan</span></div><div class="tp-rows">${rows.map(r => `<button type="button" class="tp-row${S.revTopic === r.k ? ' on' : ''}" data-topic="${r.k}"><span class="tp-n">${esc(r.n)}</span><span class="tp-track"><i class="neg" style="width:${r.neg / max * 100}%"></i><i class="pos" style="width:${r.pos / max * 100}%"></i></span><b>${fmt(r.neg)}<small> / ${fmt(r.tot)}</small></b>${w.hasLy && (r.neg || r.ly) ? `<small class="tp-ly">${esc(cmpName().toLowerCase())}: ${fmt(r.ly)} keluhan</small>` : '<small class="tp-ly"></small>'}</button>`).join('')}</div></section>
    <section><h4 class="tp-h">Keluhan per outlet</h4>${lr.length ? `<div class="mk-table-wrap"><table class="mk-table tp-table"><thead><tr><th>Outlet</th><th>Keluhan</th><th class="tl">Topik</th>${D.g.lost ? '<th title="Lost sales = permintaan yang tidak terlayani karena habis, dari data stok berjalan">Lost sales</th>' : ''}</tr></thead><tbody>${lr.slice(0, 8).map(o => `<tr><td class="name">${esc(D.locById[o.id]?.short || '')}</td><td>${fmt(o.n)}</td><td class="tl" style="white-space:normal">${Object.entries(o.t).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="mk-chip${k === 'habis' ? ' warn' : ''}">${esc(tName(k))}${n > 1 ? ' ' + n : ''}</span>`).join(' ') || '<span class="muted">lainnya</span>'}</td>${D.g.lost ? `<td>${o.lo ? `<b class="${allLost != null && o.lo.lost > allLost * 1.2 ? 'neg' : ''}">${pctTxt(o.lo.lost, 1)}</b>` : '<span class="muted">—</span>'}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="mk-empty">Tidak ada keluhan (bintang 1–3) di periode ini. 🎉</p>'}
    ${D.g.lost && allLost != null ? `<p class="mk-note">Lost sales = bagian permintaan yang tidak terlayani karena produk habis (data stok berjalan forecast, tersedia ${dLabelY(D.g.lost.from)} – ${dLabelY(D.g.lost.to)}). Rata-rata semua outlet ${pctTxt(allLost, 1)}; merah = ≥20% di atas rata-rata.${habisN ? ` ${fmt(habisN)} keluhan "produk habis" di periode ini.` : ''}</p>` : ''}</section></div>
    <p class="mk-note">Topik dikenali dari kata di ulasan (mis. "habis", "basi", "jutek", "antri"), satu ulasan bisa masuk beberapa topik. Ulasan tanpa teks tidak dihitung.</p></article>`;
}

// ---- 5. Interaksi per bulan & penelusuran bermerek (owner 15 Des) ----
function gMonths(n = 13) {
  const L = D.src.g.l; if (!L) return [];
  const out = []; let m = L.slice(0, 7);
  for (let i = 0; i < n && m >= D.g.start.slice(0, 7); i++) { out.unshift(m); m = prevMonth(m); }
  return out;
}
const mWin = m => { const a = m + '-01' < D.g.start ? D.g.start : m + '-01', e = monthEnd(m), b = e > D.src.g.l ? D.src.g.l : e; return a <= b ? [a, b] : null; };
const mSum = (key, m) => { const w = mWin(m); return w ? sumWin(gVal(key), w[0], w[1]) || 0 : null; };
function monthsCard() {
  const ms = gMonths(); if (!ms.length) return '';
  const used = IX.filter(([k]) => ms.some(m => mSum(k, m))), lastPartial = monthEnd(ms.at(-1)) > D.src.g.l;
  const rows = ms.map(m => { const r = { m, tot: mSum('inter', m), imp: mSum('imp', m), by: Object.fromEntries(used.map(([k]) => [k, mSum(k, m)])) };
    const ly = yearBack(m + '-01').slice(0, 7); if (ly >= D.g.start.slice(0, 7) && mWin(ly)) { const w = mWin(m), a = yearBack(w[0]), b = yearBack(w[1]); r.ly = a >= D.g.start ? sumWin(gVal('inter'), a, b) : null; }
    return r; });
  S._ixPts = rows.map(r => ({ label: mLabel(r.m + '-01'), v: r.tot, part: monthEnd(r.m) > D.src.g.l, tip: `<b>${monthName(r.m)}${monthEnd(r.m) > D.src.g.l ? ` (s.d. ${dLabel(D.src.g.l)}, belum lengkap)` : ''}</b><div class="t-row"><span>Interaksi</span><b>${fmt(r.tot)}</b></div>${used.map(([k, n]) => `<div class="t-row"><span>${n}</span><b>${fmt(r.by[k])}</b></div>`).join('')}` }));
  const cur = rows.at(-1), prev = rows.at(-2);
  return `<article class="mk-card" data-card="ix" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Interaksi</h2><p>${esc(scopeLabel())} · per bulan · klik bulan untuk rinciannya · tidak ikut filter periode</p></div><span class="mk-count">${monthName(cur.m)}${lastPartial ? ` s.d. ${dLabel(D.src.g.l)}` : ''}: <b>${fmt(cur.tot)}</b></span></div>
    <div class="mk-chart" id="c-ix"></div>
    <div class="mk-table-wrap"><table class="mk-table ix-table"><thead><tr><th>Bulan</th><th>Interaksi</th><th>Δ tahun lalu</th><th title="Interaksi per 1.000 kali profil dilihat">Per 1.000 dilihat</th></tr></thead><tbody>
    ${rows.slice().reverse().map(r => { const open = S.ixM === r.m, w = mWin(r.m), ly = w && r.ly != null ? [yearBack(w[0]), yearBack(w[1])] : null;
      return `<tr class="row${open ? ' open' : ''}" data-ixm="${r.m}"><td class="name">${monthName(r.m)} <span class="ix-car">${open ? '▾' : '▸'}</span>${monthEnd(r.m) > D.src.g.l ? `<small>s.d. ${dLabel(D.src.g.l)}</small>` : ''}</td><td><b>${fmt(r.tot)}</b></td><td>${r.ly != null ? delta(pct(r.tot, r.ly), 'vs bulan yang sama tahun lalu (tanggal sama)') : '<span class="muted">—</span>'}</td><td>${r.imp ? (r.tot / r.imp * 1000).toFixed(0) : '—'}</td></tr>${open && w ? `<tr class="mk-detail"><td colspan="4"><div class="ix-detail"><b>Rincian ${monthName(r.m)}</b>${ixList(ixBreak(null, w[0], w[1], ly?.[0], ly?.[1], !!ly), r.tot)}${monthEnd(r.m) > D.src.g.l ? `<p class="ix-note">${ixNote()}</p>` : ''}</div></td></tr>` : ''}`; }).join('')}
    </tbody></table></div>
    <p class="mk-note">Interaksi = semua tindakan di profil Google outlet (klik rute, telepon, klik menu, klik situs, chat, booking), sama dengan "Interaksi" di Google Bisnis. Batang pucat = bulan berjalan, belum lengkap. Δ tahun lalu memakai tanggal yang sama.${prev ? '' : ''}</p></article>`;
}
function brandMonths() {
  const K = D.g.kwm; if (!K) return [];
  const ms = Object.keys(K).filter(m => Object.keys(K[m] || {}).length).sort().slice(-13);
  const sumM = m => { let b = 0, g = 0; for (const [id, v] of Object.entries(K[m] || {})) if (inArea(id)) { b += v[0]; g += v[1]; } return [b, g]; };
  return ms.map(m => { const [b, g] = sumM(m), ly = yearBack(m + '-01').slice(0, 7), has = Object.keys(K[ly] || {}).length; return { m, b, g, lb: has ? sumM(ly)[0] : null }; });
}
function brandCard() {
  const K = D.g.kwm; if (!K || !Object.keys(K).length) return '';
  const rows = brandMonths(); if (!rows.length) return '';
  S._brPts = rows.map(r => ({ label: mLabel(r.m + '-01'), v: r.b + r.g, a: r.b, tip: `<b>${monthName(r.m)}</b><div class="t-row"><span>Oma Opa Cakery</span><b>${fmt(r.b)}</b></div><div class="t-row"><span>Pencarian umum</span><b>${fmt(r.g)}</b></div>${r.b + r.g ? `<div class="t-row"><span>Porsi Oma Opa</span><b>${pctTxt(r.b / (r.b + r.g))}</b></div>` : ''}` }));
  const cur = rows.at(-1);
  return `<article class="mk-card" data-card="brand" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Penelusuran Oma Opa Cakery per bulan</h2><p>${esc(scopeLabel())} · pencarian yang menyebut "Oma Opa" (satu nama, mis. "oma opa cakery", "omaopa") vs pencarian umum · tidak ikut filter periode</p></div><span class="mk-count">${monthName(cur.m)}: <b>${fmt(cur.b)}</b> pencarian Oma Opa</span></div>
    <div class="mk-legend"><span><i class="box" style="background:var(--s1)"></i>Oma Opa Cakery</span><span><i class="box" style="background:var(--s2)"></i>Pencarian umum (mis. "toko kue terdekat")</span></div>
    <div class="mk-chart" id="c-br"></div>
    <div class="mk-table-wrap"><table class="mk-table"><thead><tr><th>Bulan</th><th>Oma Opa Cakery</th><th>Δ tahun lalu</th><th>Pencarian umum</th><th>Porsi Oma Opa</th></tr></thead><tbody>
    ${rows.slice().reverse().map(r => `<tr><td class="name">${monthName(r.m)}</td><td><b>${fmt(r.b)}</b></td><td>${r.lb ? delta(pct(r.b, r.lb), 'vs bulan yang sama tahun lalu') : '<span class="muted">—</span>'}</td><td>${fmt(r.g)}</td><td>${r.b + r.g ? pctTxt(r.b / (r.b + r.g)) : '—'}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="mk-note">Dari laporan kata kunci Google Bisnis per outlet. Angka sebulan baru keluar setelah bulannya selesai (tersedia s.d. ${kwLast()}). Google menyamarkan kata kunci yang dicari kurang dari ±15 kali, jadi pakai untuk melihat <b>tren</b>: naik = makin banyak orang sengaja mencari Oma Opa.</p></article>`;
}

// ---- Tab Pencarian (owner 16 Des): pencarian Google yang menampilkan outlet — merek, Malmil, Ogura, umum ----
// Kata kunci dari Google Bisnis hanya tersedia PER BULAN (dan baru keluar setelah bulannya selesai). Angka harian
// = berapa kali profil outlet tampil di Penelusuran Google (semua kata kunci), karena Google tidak memecahnya per kata.
// Semua penjelasan dihitung ulang dari data terbaru setiap halaman dibuka (data diperbarui otomatis tiap pagi).
const KW_G = [['b', 'Oma Opa Cakery', 'pencarian yang menyebut nama Oma Opa (mis. "oma opa", "oma opa terdekat")'], ['ml', 'Malmil', 'kata kunci yang mengandung "malmil"'], ['og', 'Ogura', 'kata kunci yang mengandung "ogura"'], ['t', 'Semua pencarian', 'semua kata kunci yang menampilkan outlet kita, termasuk pencarian umum (mis. "toko roti terdekat")']];
const KW_N = Object.fromEntries(KW_G.map(([k, n]) => [k, n]));
const isMalmil = k => /mal\s*mil/i.test(k), isOgura = k => /ogura/i.test(k);
const kwHas = m => Object.keys(D.g.kwm?.[m] || {}).length > 0;
const kwAll = () => Object.keys(D.g.kwm || {}).filter(kwHas).sort();
const kwV2 = () => (D.g.kwv || 1) >= 2;
const kwKeys = () => KW_G.map(x => x[0]).filter(k => kwV2() || (k !== 'ml' && k !== 'og'));
const kwLyM = m => yearBack(m + '-01').slice(0, 7);
// Bulan pembanding mengikuti pilihan "Bandingkan" (owner 16 Des: pilih Oktober tapi Pencarian tetap vs tahun lalu).
// Sama seperti tab lain: jumlah bulan sama dengan periode, dimulai dari awal pembanding.
const kwMAdd = (m, k) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + k, 1)).toISOString().slice(0, 7);
function kwCmpMs(ms) {
  if (!ms.length) return null; const c = S.cmp || 'ly', n = ms.length, run = st => Array.from({ length: n }, (_, i) => kwMAdd(st, i));
  const out = c === 'none' ? null : c === 'ly' ? ms.map(kwLyM) : c === 'prev' ? run(kwMAdd(ms[0], -n)) : c.startsWith('m:') ? run(kwMAdd(c.slice(2), -(n - 1)))
    : c.startsWith('y:') ? ms.map(m => c.slice(2) + m.slice(4)) : c === 'r' && S.cfrom ? run(S.cfrom.slice(0, 7)) : null;
  return out && out.every(kwHas) ? out : null;
}
// Nama pembanding pendek untuk label: "tahun lalu" atau nama bulannya.
const kwCmpLab = lyMs => (S.cmp || 'ly') === 'ly' ? 'tahun lalu' : lyMs ? msText(lyMs) : 'pembanding';
function kwSum(m, loc) {
  const K = D.g.kwm?.[m]; if (!K || !Object.keys(K).length) return null;
  const o = { b: 0, g: 0, ml: 0, og: 0 };
  for (const [id, v] of Object.entries(K)) if (loc ? id === loc : inArea(id)) { o.b += v[0] || 0; o.g += v[1] || 0; o.ml += v[2] || 0; o.og += v[3] || 0; }
  o.t = o.b + o.g; return o;
}
function kwTot(ms, loc) { if (!ms.length) return null; const o = { b: 0, g: 0, ml: 0, og: 0, t: 0 }; for (const m of ms) { const r = kwSum(m, loc); if (!r) return null; for (const k in o) o[k] += r[k]; } return o; }
// Bulan yang tercakup periode pilihan. Periode yang hanya sebagian bulan tetap memakai angka bulan penuh.
function kwPeriod() {
  const P = period(); let a, b; if (P.q) { b = D.until; a = addDays(b, -(P.q - 1)); } else { a = P.a; b = P.b; }
  const ms = kwAll().filter(m => m + '-01' <= b && monthEnd(m) >= a), part = ms.some(m => m + '-01' < a || monthEnd(m) > b);
  return { a, b, ms, part, lyMs: kwCmpMs(ms) };
}
const msText = ms => !ms.length ? '' : ms.length === 1 ? monthName(ms[0]) : `${mLabel(ms[0] + '-01')} – ${mLabel(ms.at(-1) + '-01')} (${ms.length} bulan)`;
const kwAreaIx = () => S.outlet ? +D.locById[S.outlet]?.area - 1 : S.area ? +S.area - 1 : -1;
function kwWords(ms) {
  const ai = kwAreaIx(), m = new Map();
  for (const mm of ms) for (const r of D.g.kwt?.[mm] || []) { const v = ai < 0 ? r[1] + r[2] + r[3] : r[1 + ai]; if (v) m.set(r[0], (m.get(r[0]) || 0) + v); }
  return m;
}
const kwGroupOf = w => isMalmil(w) ? 'ml' : isOgura(w) ? 'og' : isBrand(w) ? 'b' : 'g';
const kwMs12 = end => { const ms = []; let m = end; for (let i = 0; i < 12; i++) { ms.unshift(m); m = prevMonth(m); } return ms; };
const kwPts = (k, ms, loc) => ms.map(m => { const r = kwSum(m, loc), l = kwSum(kwLyM(m), loc); return { m, v: r ? r[k] : null, ly: l ? l[k] : null }; });
const kwX = k => ({ n: KW_N[k], f: fmt });
const chgTxt = (c, p) => { const d = pct(c, p); return d == null ? '' : `${d >= 0 ? 'naik' : 'turun'} ${Math.abs(d).toFixed(Math.abs(d) < 10 ? 1 : 0).replace('.', ',')}%`; };
// Ubin format sama dengan "Tren 12 bulan" di Ringkasan: angka periode + chip vs tahun lalu + batang 12 bulan (hijau/merah vs tahun lalu).
function kwTile(k, kp, id) {
  const ms = kp.ms.length ? kp.ms : [kwAll().at(-1)], cur = kwTot(ms), ly = ms.map(kwLyM).every(kwHas) ? kwTot(ms.map(kwLyM)) : null, x = kwX(k);
  const m12 = kwMs12(ms.at(-1)), pts = kwPts(k, m12);
  const sub = k === 'b' && cur?.t ? ` · ${pctTxt(cur.b / cur.t)} dari semua` : '';
  return `<article class="mk-card tr-tile" title="${esc(KW_G.find(g => g[0] === k)[2])}"><div class="tr-top"><span class="k-label">${esc(k === 't' ? 'Semua pencarian' : k === 'b' ? 'Pencarian "Oma Opa"' : 'Pencarian ' + KW_N[k])}</span>${cur && ly ? dChip(cur[k], ly[k]) : ''}</div>
    <div class="tr-val">${cur ? fmt(cur[k]) : '—'}<small>${esc(msText(ms))}${sub}${ly ? ` · tahun lalu ${fmt(ly[k])}` : ''}</small></div>
    ${miniBars(id, pts, x)}<div class="tr-axis"><span>${mLabel(m12[0] + '-01')}</span><span>${mLabel(m12.at(-1) + '-01')}</span></div></article>`;
}
// Perubahan per outlet vs bulan yang sama tahun lalu (hanya outlet yang sudah punya angka tahun lalu cukup besar).
function kwOutRows(kp, k) {
  if (!kp.ms.length) return [];
  return D.perfLocs.filter(l => inArea(l.id)).map(l => { const c = kwTot(kp.ms, l.id), p = kp.lyMs ? kwTot(kp.lyMs, l.id) : null; return { l, c, p, v: c?.[k] || 0, pv: p ? p[k] : null, d: c && p ? pct(c[k], p[k]) : null }; }).filter(r => r.c && r.c.t);
}
// ---- Tampilan tab Pencarian v3 (owner 16 Des: "lebih profesional & canggih") ----
// Alur baca: panel utama (angka + inti temuan) → tren 12 bulan (format Ringkasan) → grafik → area → outlet → kata kunci.
const AREA_SHORT = { 1: 'Jogja', 2: 'Solo Raya', 3: 'Semarang' };
const dPill = (c, p) => { const d = pct(c, p); if (d == null) return '<span class="kh-pill flat">—</span>'; const up = d >= .5, dn = d <= -.5; return `<span class="kh-pill ${up ? 'up' : dn ? 'down' : 'flat'}">${up ? '▲' : dn ? '▼' : '•'} ${Math.abs(d).toFixed(Math.abs(d) < 10 ? 1 : 0).replace('.', ',')}%</span>`; };
function kwSumArea(m, a) { const K = D.g.kwm?.[m]; if (!K || !Object.keys(K).length) return null; const o = { b: 0, g: 0, ml: 0, og: 0 }; for (const [id, v] of Object.entries(K)) if (String(D.locById[id]?.area) === String(a)) { o.b += v[0] || 0; o.g += v[1] || 0; o.ml += v[2] || 0; o.og += v[3] || 0; } o.t = o.b + o.g; return o; }
const kwTotArea = (ms, a) => { const o = { b: 0, g: 0, ml: 0, og: 0, t: 0 }; for (const m of ms) { const r = kwSumArea(m, a); if (!r) return null; for (const k in o) o[k] += r[k]; } return o; };
// Inti temuan: maksimal 4 kalimat pendek, dihitung dari data terbaru.
function kwBrief(kp) {
  const L = [], ms = kp.ms, cur = kwTot(ms), ly = kp.lyMs ? kwTot(kp.lyMs) : null; if (!cur) return L;
  const t = d => d == null ? 'info' : d >= 3 ? 'good' : d <= -3 ? 'bad' : 'info', sg = d => `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(Math.abs(d) < 10 ? 1 : 0).replace('.', ',')}%`;
  const last = kwAll().at(-1), m3 = [last, prevMonth(last), prevMonth(prevMonth(last))].filter(kwHas), l3 = m3.map(kwLyM), d3 = m3.length === 3 && l3.every(kwHas) ? pct(kwTot(m3).b, kwTot(l3).b) : null;
  const db = ly ? pct(cur.b, ly.b) : null;
  if (db != null) L.push([t(db), `<b>Minat pada merek ${Math.abs(db) < 3 ? 'stabil' : db > 0 ? 'naik' : 'turun'}</b> — ${sg(db)} dibanding ${esc(kwCmpLab(kp.lyMs))}${d3 != null ? `; 3 bulan terakhir ${sg(d3)}` : ''}.`]);
  if (kwV2() && ly) { const a = pct(cur.og, ly.og), b = pct(cur.ml, ly.ml); L.push([a != null && b != null && a + b >= 0 ? 'good' : 'info', `<b>Produk:</b> Ogura ${fmt(cur.og)}${a != null ? ` (${sg(a)})` : ''}, Malmil ${fmt(cur.ml)}${b != null ? ` (${sg(b)})` : ''} — masih kecil dibanding pencarian nama toko.`]); }
  const dg = ly ? pct(cur.g, ly.g) : null;
  L.push([t(dg), `<b>${pctTxt(cur.b / (cur.t || 1))}</b> orang yang menemukan outlet memang mencari Oma Opa; ${fmt(cur.g)} datang dari pencarian umum${dg != null ? ` (${sg(dg)})` : ''}.`]);
  const rows = kwOutRows(kp, 'b').filter(r => r.d != null && r.pv >= 100).sort((a, b) => b.d - a.d);
  if (rows.length >= 3) { const up = rows.filter(r => r.d >= 3).length, dn = rows.filter(r => r.d <= -3).length; L.push([up >= dn ? 'good' : 'bad', `<b>${up} outlet naik, ${dn} turun.</b> Teratas ${esc(rows[0].l.short)} ${sg(rows[0].d)}, terbawah ${esc(rows.at(-1).l.short)} ${sg(rows.at(-1).d)}.`]); }
  return L;
}
function vCari(el) {
  const all = kwAll();
  if (!all.length) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Data kata kunci Google belum tersedia.</p></article>'; return; }
  const kp0 = kwPeriod(), noMs = !kp0.ms.length, lastM = all.at(-1);
  const kp = noMs ? { ...kp0, ms: [lastM], lyMs: kwCmpMs([lastM]) } : kp0;
  const v2 = kwV2(), keys = kwKeys(), G = keys.includes(S.kwG) ? S.kwG : 'b', gran = S.kwGran || 'm';
  const cur = kwTot(kp.ms), ly = kp.lyMs ? kwTot(kp.lyMs) : null, when = msText(kp.ms), lyWhen = kp.lyMs ? msText(kp.lyMs) : '';
  S._tr = {};
  // ---------- 1. Panel utama ----------
  const m12 = kwMs12(kp.ms.at(-1)), sp = spark(kwPts('b', m12));
  const stat = (k, n) => `<div class="kh-stat"><span>${n}</span><b>${cur ? fmt(cur[k]) : '—'}</b>${ly ? dPill(cur[k], ly[k]) : ''}<small>${ly ? esc(kwCmpLab(kp.lyMs)) + ' ' + fmt(ly[k]) : ''}</small></div>`;
  const bShare = cur?.t ? cur.b / cur.t : 0;
  const brief = kwBrief(kp);
  const mItems = ly ? keys.map(k => { const p = pct(cur[k], ly[k]); return { n: k === 't' ? 'Semua pencarian' : k === 'b' ? 'Pencarian "Oma Opa"' : 'Pencarian ' + (KW_N[k] || k), v: fmt(cur[k]), c: p == null ? 'none' : p >= .5 ? 'up' : p <= -.5 ? 'down' : 'flat', d: p == null ? '' : dPill(cur[k], ly[k]) }; }) : [];
  const hero = `<section class="kw-hero lt" data-t="cari">
    <div class="kh-top"><span class="kh-eye">Pencarian Google · ${esc(scopeLabel())}</span><span class="kh-when">${esc(when)}${ly ? ' · dibanding ' + esc(lyWhen) : ''}</span></div>
    ${noMs ? `<div class="kh-note">Angka kata kunci ${esc(periodLabel())} belum dikirim Google (keluar setelah bulan selesai) — yang tampil ${esc(monthName(lastM))}.</div>` : ''}
    <div class="kh-grid">
      <div class="kh-main"><span class="kh-lab">Pencarian yang menyebut "Oma Opa"</span><div class="kh-big">${cur ? fmt(cur.b) : '—'}</div>
        <div class="kh-cmp">${ly ? dPill(cur.b, ly.b) + `<span>vs ${esc(lyWhen)} · ${fmt(ly.b)}</span>` : `<span>${S.cmp === 'none' ? 'tanpa pembanding' : 'data pembanding belum ada'}</span>`}</div>
        <div class="kh-spark">${sp}<div class="kh-sx"><span>${mLabel(m12[0] + '-01')}</span><span><i class="kh-l1"></i>12 bulan <i class="kh-l2"></i>tahun lalu</span><span>${mLabel(m12.at(-1) + '-01')}</span></div></div></div>
      <div class="kh-stats">${stat('t', 'Semua pencarian')}${v2 ? stat('og', 'Mengandung "ogura"') + stat('ml', 'Mengandung "malmil"') : stat('g', 'Pencarian umum')}
        <div class="kh-mix"><div class="kh-mixh"><span>Komposisi</span><span>${pctTxt(bShare)} merek · ${pctTxt(1 - bShare)} umum</span></div><div class="kh-bar"><i style="width:${(bShare * 100).toFixed(1)}%"></i></div></div></div>
      <div class="kh-brief">${ly ? momentumRing(mItems) : ''}<span class="kh-lab">Inti temuan</span><ol>${brief.map(([c, txt]) => `<li class="${c}">${txt}</li>`).join('')}</ol><small class="kh-foot">Dihitung otomatis dari data terbaru · berubah setiap ada data baru</small></div>
    </div></section>`;
  // ---------- 2. Tren 12 bulan (format Ringkasan) ----------
  const tiles = `<section class="tr-sec kw-tiles"><div class="tr-head"><div><h2>Tren 12 bulan</h2><p>angka besar = ${esc(when)}, dibanding bulan yang sama tahun lalu${(S.cmp || 'ly') !== 'ly' ? ' · bagian ini selalu vs tahun lalu' : ''}</p></div>
    <div class="mk-legend tr-leg"><span><i class="box tr-up"></i>Lebih baik dari tahun lalu</span><span><i class="box tr-dn"></i>Lebih buruk</span><span><i class="box tr-n"></i>Belum ada pembanding</span><span><i class="tr-lyk"></i>Tahun lalu</span></div></div>
    <div class="tr-grid" style="--n:${keys.length}">${keys.map((k, i) => kwTile(k, kp, 'kw' + i)).join('')}</div></section>`;
  // ---------- 3. Grafik per hari / bulan / tahun ----------
  const gSeg = `<div class="mk-seg kw-seg">${[['d', 'Per hari'], ['m', 'Per bulan'], ['y', 'Per tahun']].map(([k, l]) => `<button type="button" data-kwgran="${k}" class="${gran === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const grpSeg = gran === 'd' ? '' : `<div class="mk-seg kw-seg">${keys.map(k => `<button type="button" data-kwg="${k}" class="${G === k ? 'on' : ''}">${esc(k === 'b' ? 'Oma Opa' : k === 't' ? 'Semua' : KW_N[k])}</button>`).join('')}</div>`;
  const inP = new Set(kp0.ms), tn = (v, l) => l == null || !l || Math.abs(v / l - 1) < .005 ? '#b7c6dc' : v > l ? '#8fd1a8' : '#f2a9a0';
  let pts = [];
  if (gran === 'm') pts = all.map(m => { const r = kwSum(m), l = kwSum(kwLyM(m)), v = r?.[G] ?? 0, lv = l ? l[G] : null;
    return { label: mLabel(m + '-01'), v, ly: lv, fill: tn(v, lv), ring: inP.has(m), tip: `<b>${monthName(m)}</b><div class="t-row"><span>${esc(KW_N[G])}</span><b>${fmt(v)}</b></div>${lv != null ? `<div class="t-row"><span>Tahun lalu</span><b>${fmt(lv)}</b></div><div class="t-row"><span>Perubahan</span>${dChip(v, lv) || '—'}</div>` : ''}${G !== 't' && r?.t ? `<div class="t-row"><span>Porsi dari semua pencarian</span><b>${pctTxt(v / r.t, 1)}</b></div>` : ''}` }; });
  if (gran === 'y') { const ys = [...new Set(all.map(m => m.slice(0, 4)))]; pts = ys.map(y => { const ms = all.filter(m => m.startsWith(y)), t = kwTot(ms), v = t?.[G] ?? 0, lms = ms.map(kwLyM), lt = lms.every(kwHas) ? kwTot(lms) : null, lv = lt ? lt[G] : null;
    return { label: y, v, ly: lv, fill: tn(v, lv), part: ms.length < 12, tip: `<b>${y}</b> <span style="opacity:.7">(${msText(ms)})</span><div class="t-row"><span>${esc(KW_N[G])}</span><b>${fmt(v)}</b></div><div class="t-row"><span>Rata-rata per bulan</span><b>${fmt(v / ms.length)}</b></div>${lv != null ? `<div class="t-row"><span>Bulan sama tahun sebelumnya</span><b>${fmt(lv)}</b></div><div class="t-row"><span>Perubahan</span>${dChip(v, lv) || '—'}</div>` : ''}` }; }); }
  const wg = cwnd('g'), fs = gVal('search');
  const head = gran === 'd' ? `<h2>Dilihat lewat Penelusuran Google</h2><p>${esc(winFoot(wg))} · per hari, semua kata kunci (Google tidak memecah angka harian per kata kunci)</p>`
    : `<h2>${esc(KW_N[G])} ${gran === 'm' ? 'per bulan' : 'per tahun'}</h2><p>${esc(KW_G.find(x => x[0] === G)[2])}</p>`;
  const leg = gran === 'd' ? legend() : `<div class="mk-legend tr-leg"><span><i class="box tr-up"></i>Lebih baik dari tahun lalu</span><span><i class="box tr-dn"></i>Lebih buruk</span><span><i class="box tr-n"></i>Belum ada pembanding</span><span><i class="tr-lyk"></i>Tahun lalu</span>${gran === 'm' && kp0.ms.length ? '<span><i class="box kw-ringk"></i>Periode pilihan</span>' : ''}</div>`;
  const chart = `<article class="mk-card kw-chart" data-card="brand"><div class="kw-chead"><div>${head}</div><div class="kw-ctl">${grpSeg}${gran === 'd' ? granCtl() : ''}${gSeg}</div></div>${leg}<div class="mk-chart" id="c-kw"></div>
    ${gran === 'y' ? '<p class="mk-note">Tahun yang belum 12 bulan dibanding dengan bulan-bulan yang sama di tahun sebelumnya (Google menyimpan ±18 bulan).</p>' : ''}</article>`;
  // ---------- 4. Area ----------
  const areaCards = !S.area && !S.outlet ? `<div class="kw-areas">${[1, 2, 3].map(a => { const c = kwTotArea(kp.ms, a), p = kp.lyMs ? kwTotArea(kp.lyMs, a) : null; if (!c || !c.t) return '';
      const top = kwOutRows(kp, 'b').filter(r => String(r.l.area) === String(a)).sort((x, y) => y.v - x.v)[0], spA = spark(m12.map(m => { const r = kwSumArea(m, a), l = kwSumArea(kwLyM(m), a); return { v: r ? r.b : null, ly: l ? l.b : null }; }));
      return `<button type="button" class="kw-area" data-kwarea="${a}"><span class="ka-n">${AREA_SHORT[a]}</span><span class="ka-v">${fmt(c.b)}${p ? dPill(c.b, p.b) : ''}</span><span class="ka-s">${pctTxt(c.b / (cur?.b || 1))} dari pencarian "Oma Opa"${v2 ? ` · Ogura ${fmt(c.og)} · Malmil ${fmt(c.ml)}` : ''}</span>${spA}<span class="ka-top">${top ? `Terbanyak: <b>${esc(top.l.short)}</b> (${fmt(top.v)})` : ''}</span></button>`; }).join('')}</div>` : '';
  // ---------- 5. Outlet: tabel + perubahan ----------
  const [sk, sd] = S.kwSort || ['n', -1];
  const rows = kwOutRows(kp, 'b');
  const sv = r => sk === 'n' ? r.v : sk === 'd' ? (r.pv >= 30 ? r.d : null) : sk === 'ml' ? r.c.ml : sk === 'og' ? r.c.og : r.l.short;
  rows.sort((a, b) => { const x = sv(a), y = sv(b); if (x == null) return 1; if (y == null) return -1; return typeof x === 'string' ? x.localeCompare(y) * sd : (x - y) * sd; });
  const oMax = Math.max(...rows.map(r => r.v), 1), oShown = S.more.kwo ? rows.length : Math.min(10, rows.length), totB = sum(rows.map(r => r.v)) || 1;
  const th = (k, l, cls = '') => `<th data-kwsort="${k}" class="${cls}${sk === k ? ' sorted' : ''}">${l}${sk === k ? (sd < 0 ? ' ↓' : ' ↑') : ''}</th>`;
  const table = rows.length ? `<div class="mk-table-wrap"><table class="mk-table kw-table"><thead><tr><th class="rk">#</th>${th('name', 'Outlet', 'tl')}${th('n', 'Pencarian "Oma Opa"')}${th('d', 'vs ' + kwCmpLab(kp.lyMs))}<th class="kt-sp">Tren 12 bulan</th>${v2 ? th('og', 'Ogura', 'kt-x') + th('ml', 'Malmil', 'kt-x') : ''}</tr></thead><tbody>
    ${rows.slice(0, oShown).map((r, i) => `<tr class="row${S.outlet === r.l.id ? ' open' : ''}" data-kwloc="${r.l.id}"><td class="rk">${i + 1}</td><td class="name">${esc(r.l.short)}<small>${AREA_SHORT[r.l.area] || ''} · ${pctTxt(r.v / totB, 1)} dari total</small></td>
      <td><div class="kt-n"><span class="kt-bar"><i style="width:${(r.v / oMax * 100).toFixed(1)}%"></i></span><b>${fmt(r.v)}</b></div></td><td>${r.d != null && r.pv >= 30 ? dChip(r.v, r.pv) || '<span class="mk-delta flat">• 0%</span>' : '<span class="mk-delta flat" title="Belum ada pembanding / tahun lalu terlalu sedikit">baru</span>'}<small class="kt-ly">${r.pv != null ? 'thn lalu ' + fmt(r.pv) : ''}</small></td>
      <td class="kt-sp">${spark(kwPts('b', m12, r.l.id))}</td>${v2 ? `<td class="kt-x">${r.c.og ? fmt(r.c.og) : '<span class="muted">0</span>'}</td><td class="kt-x">${r.c.ml ? fmt(r.c.ml) : '<span class="muted">0</span>'}</td>` : ''}</tr>`).join('')}</tbody></table></div>${moreBtn('kwo', rows.length, oShown, 'outlet')}` : '<p class="mk-empty">Belum ada data outlet untuk periode ini.</p>';
  const chg = rows.filter(r => r.d != null && r.pv >= 100).sort((a, b) => b.d - a.d), chgShow = chg.length > 12 ? [...chg.slice(0, 6), ...chg.slice(-6)] : chg;
  const sg0 = d => `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(0)}%`;
  const chgViz = chgShow.length ? vizBars(`<span>Naik & turun terbesar</span><span>vs ${esc(lyWhen)}</span>`, chgShow.map(r => ({ n: r.l.short, v: Math.max(-100, Math.min(100, r.d)), txt: sg0(r.d) }))) + `<p class="kw-cnote">${chg.filter(r => r.d >= 3).length} naik · ${chg.filter(r => r.d <= -3).length} turun · ${chg.filter(r => Math.abs(r.d) < 3).length} stabil${chg.length > 12 ? ` · ditampilkan 6 teratas & 6 terbawah dari ${chg.length}` : ''}. Outlet dengan pencarian tahun lalu di bawah 100 tidak dibandingkan.</p>` : '';
  const outSec = `<article class="mk-card kw-out2" data-card="kwout"><div class="kw-chead"><div><h2>Per outlet</h2><p>${esc(when)} · klik baris untuk melihat hanya outlet itu · klik judul kolom untuk mengurutkan</p></div></div>
    <div class="kw-outgrid"><div>${table}</div>${chgViz ? `<aside class="kw-chg">${chgViz}</aside>` : ''}</div></article>`;
  // ---------- 6. Kata kunci ----------
  const words = kwWords(kp.ms), lyWords = kp.lyMs ? kwWords(kp.lyMs) : null, F = S.kwF || 'all', hist = m12.map(m => kwWords([m]));
  let wl = [...words].map(([w, n]) => ({ w, n, g: kwGroupOf(w), ly: lyWords ? lyWords.get(w) ?? null : null }));
  wl = wl.filter(x => F === 'all' || (F === 'b' ? isBrand(x.w) : x.g === F)).sort((a, b) => b.n - a.n);
  const wTot = sum([...words.values()]) || 1, wShown = S.more.kwl ? wl.length : Math.min(10, wl.length), wMax = wl[0]?.n || 1;
  const FL = [['all', 'Semua'], ['b', 'Oma Opa'], ['og', 'Ogura'], ['ml', 'Malmil'], ['g', 'Umum']].filter(([k]) => v2 || (k !== 'ml' && k !== 'og'));
  const TAG = { b: 'Oma Opa', ml: 'Malmil', og: 'Ogura', g: 'Umum' };
  const kwTable = noMs && !kp.ms.length ? '' : !D.g.kwt ? '<p class="mk-empty">Daftar kata kunci per bulan sedang disiapkan pada pembaruan data berikutnya.</p>' : !wl.length ? '<p class="mk-empty">Tidak ada kata kunci di kelompok ini (Google menyamarkan kata yang dicari kurang dari ±15 kali sebulan per outlet).</p>'
    : `<div class="mk-table-wrap"><table class="mk-table kw-table kw-words"><thead><tr><th class="rk">#</th><th class="tl">Kata kunci</th><th>Pencarian</th><th class="kt-x">Porsi</th><th>vs ${esc(kwCmpLab(kp.lyMs))}</th><th class="kt-sp">Tren 12 bulan</th></tr></thead><tbody>
      ${wl.slice(0, wShown).map((x, i) => `<tr><td class="rk">${i + 1}</td><td class="name"><div class="kw-wn"><span class="kw-t" title="${esc(x.w)}">${esc(x.w)}</span><i class="kw-tag ${x.g}">${TAG[x.g]}</i></div></td><td><div class="kt-n"><span class="kt-bar"><i class="${x.g}" style="width:${(x.n / wMax * 100).toFixed(1)}%"></i></span><b>${fmt(x.n)}</b></div></td><td class="kt-x">${pctTxt(x.n / wTot, 1)}</td>
        <td>${lyWords ? (x.ly ? dChip(x.n, x.ly) || '<span class="mk-delta flat">• 0%</span>' : '<span class="mk-delta flat" title="Tahun lalu belum muncul / disamarkan Google">baru</span>') : '<span class="muted">—</span>'}</td><td class="kt-sp">${spark(hist.map((h, j) => ({ v: h.has(x.w) ? h.get(x.w) : (D.g.kwt?.[m12[j]] ? 0 : null) })))}</td></tr>`).join('')}</tbody></table></div>${moreBtn('kwl', wl.length, wShown, 'kata kunci')}`;
  const wordsCard = `<article class="mk-card kw-out2" data-card="kwlist"><div class="kw-chead"><div><h2>Kata kunci</h2><p>${esc(S.outlet ? `${AREA_SHORT[D.locById[S.outlet]?.area]} (daftar kata kunci tersedia per area)` : scopeLabel())} · ${esc(when)} · ${fmt(wl.length)} kata · ${fmt(sum(wl.map(x => x.n)))} pencarian</p></div>
    <div class="mk-seg kw-seg">${FL.map(([k, l]) => `<button type="button" data-kwf="${k}" class="${F === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>${kwTable}</article>`;
  // ---------- 7. Tentang data ----------
  const about = `<section class="kw-about"><div><b>Bulanan</b><span>Angka kata kunci dikirim Google per bulan, setelah bulannya selesai (tersedia s.d. ${esc(kwLast())}). Angka per hari tertinggal ±3 hari dan tidak dipecah per kata.</span></div>
    <div><b>Per profil outlet</b><span>Setiap outlet punya profil Google sendiri. Satu pencarian bisa menampilkan beberapa outlet, jadi total = jumlah kali outlet tampil.</span></div>
    <div><b>Disamarkan &lt;15</b><span>Kata yang dicari kurang dari ±15 kali sebulan untuk satu outlet tidak dilaporkan Google — angka Malmil & Ogura kemungkinan lebih besar dari yang tercatat.</span></div></section>`;
  el.innerHTML = hero + tiles + chart + (areaCards ? sec('Per area', esc(when)) + areaCards : '') + sec('Rincian', esc(when)) + outSec + wordsCard + about;
  bindTrend(el);
  if (gran === 'd') lineChart($('#c-kw'), { pts: wg ? series(fs, wg) : [], name: 'Dilihat lewat Penelusuran' });
  else barChart($('#c-kw'), { name: KW_N[G], pts, h: 240 });
  el.onclick = e => {
    const g = e.target.closest('[data-kwg]'); if (g) { S.kwG = g.dataset.kwg; return render(); }
    const gr = e.target.closest('[data-kwgran]'); if (gr) { S.kwGran = gr.dataset.kwgran; return render(); }
    const f = e.target.closest('[data-kwf]'); if (f) { S.kwF = f.dataset.kwf; S.more.kwl = false; return render(); }
    const so = e.target.closest('[data-kwsort]'); if (so) { const k = so.dataset.kwsort; S.kwSort = [k, sk === k ? -sd : k === 'name' ? 1 : -1]; return render(); }
    const ar = e.target.closest('[data-kwarea]'); if (ar) { S.area = ar.dataset.kwarea; S.outlet = ''; render(); scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const lo = e.target.closest('[data-kwloc]'); if (lo) { S.outlet = S.outlet === lo.dataset.kwloc ? '' : lo.dataset.kwloc; render(); scrollTo({ top: 0, behavior: 'smooth' }); return; }
  };
}

// ---- 4. Diagnosa klik rute per outlet ----
// Jendela tetap 90 hari terakhir data Google vs 90 hari yang sama tahun lalu (cukup panjang supaya tidak acak).
function diagRows() {
  if (D.cache['dg' + S.area + S.outlet]) return D.cache['dg' + S.area + S.outlet];
  const b = D.src.g.l, a = addDays(b, -89), hasLy = yearBack(a) >= D.g.start, pa = hasLy ? yearBack(a) : addDays(a, -90), pb = hasLy ? yearBack(b) : addDays(a, -1);
  const S2 = (fn, x, y) => sumWin(fn, x, y) || 0, V = D.g.visits;
  const rows = D.perfLocs.filter(l => inArea(l.id) && l.status === 'OPEN').map(l => {
    const r = { l, imp: S2(gVal('imp', l.id), a, b), impP: S2(gVal('imp', l.id), pa, pb), dir: S2(gVal('dir', l.id), a, b), dirP: S2(gVal('dir', l.id), pa, pb) };
    r.impD = r.impP ? r.imp / r.impP - 1 : null; r.dirD = r.dirP ? r.dir / r.dirP - 1 : null;
    r.cv = r.imp ? r.dir / r.imp * 1000 : null; r.cvP = r.impP ? r.dirP / r.impP * 1000 : null; r.cvD = r.cv != null && r.cvP ? r.cv / r.cvP - 1 : null;
    if (V?.last && V.byLoc[l.id]) { const vb = V.last < b ? V.last : b, va = addDays(vb, -89), f = vVal(l.id); const c = sumWin(f, va, vb), p = sumWin(f, hasLy ? yearBack(va) : addDays(va, -90), hasLy ? yearBack(vb) : addDays(va, -1)); r.visD = c != null && p ? c / p - 1 : null; }
    const rv = rvIn(a, b, l.id), rvP = rvIn(pa, pb, l.id); r.rvN = rv.length; r.avg = rv.length ? sum(rv.map(x => x.s)) / rv.length : null; r.avgP = rvP.length ? sum(rvP.map(x => x.s)) / rvP.length : null; r.neg = rv.filter(x => x.s <= 3).length; r.un = rv.filter(needsReply).length; r.rep = rv.length ? rv.filter(isRep).length / rv.length : null;
    const tops = {}; for (const x of rv.filter(x => x.s <= 3)) for (const k of topicsOf(x)) tops[k] = (tops[k] || 0) + 1; r.tops = Object.entries(tops).sort((x, y) => y[1] - x[1]).map(x => x[0]);
    // Diagnosa utama + saran
    const tips = [], p = l.prof;
    if (r.impP < 300 || r.impD == null || r.impD <= -.6) { r.cls = ['new', 'Profil baru / pindah', '']; r.tips = ['Belum bisa dibandingkan dengan tahun lalu (profil baru atau outlet pindah).']; return r; }
    if (r.dirD != null && r.dirD >= -.05) r.cls = ['ok', 'Aman', 'good'];
    else if (r.impD <= -.1 && (r.cvD == null || r.cvD > -.1)) r.cls = ['vis', 'Makin jarang tampil', 'warn'];
    else if (r.cvD != null && r.cvD <= -.1) r.cls = ['conv', 'Dilihat, tapi jarang diklik', 'bad'];
    else r.cls = ['mix', 'Turun ringan', 'warn'];
    if (r.cls[0] === 'vis') tips.push('Tambah foto & posting update (Penawaran/Info) tiap minggu supaya Google lebih sering menampilkan');
    if (r.avg != null && r.avgP != null && r.avg < r.avgP - .15) tips.push(`Rating ulasan baru turun (${r.avgP.toFixed(1).replace('.', ',')} → ${r.avg.toFixed(1).replace('.', ',')} ★)`);
    if (r.neg) tips.push(`${r.neg} ulasan bintang 1–3${r.tops.length ? ' (' + r.tops.slice(0, 2).map(tName).join(', ').toLowerCase() + ')' : ''}`);
    if (r.un) tips.push(`${r.un} ulasan belum dibalas`);
    if (p) { if (!p.hours) tips.push('Jam buka belum diisi'); if (!p.desc || p.desc < 120) tips.push('Deskripsi profil kosong/terlalu pendek'); if (!p.phone) tips.push('Nomor telepon kosong'); if (!p.web) tips.push('Belum ada link pesan/situs (mis. WhatsApp)'); if (!p.cats) tips.push('Tambah kategori pendukung (Toko roti, Toko kue)'); }
    if (r.cls[0] === 'conv' && tips.length < 2) tips.push('Ganti foto sampul & foto produk terbaru, cek titik peta & jam buka benar');
    r.tips = tips; return r;
  }).sort((x, y) => (x.cls[0] === 'new') - (y.cls[0] === 'new') || (x.dirD ?? 9) - (y.dirD ?? 9));
  return (D.cache['dg' + S.area + S.outlet] = { rows, a, b, pa, pb, hasLy });
}
// Cakupan outlet (owner 15 Des: "kita 28 outlet"): outlet buka, yang punya data Google, yang bisa dibandingkan.
function outletCover() {
  const open = D.locations.filter(l => l.status === 'OPEN' && inArea(l.id)), noPerf = open.filter(l => !D.g.perLoc?.[l.id]);
  const rows = D.src.g.l ? diagRows().rows : [], baru = rows.filter(r => r.cls[0] === 'new').map(r => r.l);
  return { open: open.length, cmp: rows.length - baru.length, noPerf, baru };
}
function outletCoverTxt() {
  const c = outletCover(), x = [];
  if (c.noPerf.length) x.push(`${c.noPerf.map(l => esc(l.short)).join(', ')} belum ada data dari Google`);
  if (c.baru.length) x.push(`${c.baru.map(l => esc(l.short)).join(', ')} profil baru, belum bisa dibandingkan`);
  return `${fmt(c.open)} outlet buka${x.length ? ' · ' + x.join(' · ') : ''}`;
}
function diagCard() {
  if (!D.src.g.l) return '';
  const { rows, a, b, pa, pb, hasLy } = diagRows(), cmp = rows.filter(r => r.cls[0] !== 'new');
  if (!cmp.length) return '';
  const convDown = cmp.filter(r => r.cvD != null && r.cvD <= -.1).length, dirDown = cmp.filter(r => r.dirD != null && r.dirD < -.05).length;
  const tot = k => sum(cmp.map(r => r[k])), dD = pct(tot('dir'), tot('dirP')), iD = pct(tot('imp'), tot('impP')), cvNow = tot('dir') / tot('imp') * 1000, cvP = tot('dirP') / tot('impP') * 1000;
  const shared = convDown / cmp.length >= .6;
  const shown = S.more.diag ? rows : rows.slice(0, 10), cnt = k => cmp.filter(r => r.cls[0] === k).length;
  return `<article class="mk-card" data-card="diag" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Diagnosa klik rute</h2><p>${esc(scopeLabel())} · 90 hari terakhir (${rangeText(a, b)}) vs ${hasLy ? 'tanggal sama tahun lalu' : '90 hari sebelumnya'} · tidak ikut filter periode</p></div><span class="mk-count">klik rute turun di ${fmt(dirDown)} dari ${fmt(cmp.length)} outlet terbanding</span></div>
    <div class="rg-stats"><div><span>Klik rute</span><b>${delta(dD, hasLy ? 'vs tahun lalu' : 'vs 90 hari sebelumnya')}</b><small>${fmt(tot('dir'))} klik</small></div><div><span>Dilihat di Google</span><b>${delta(iD, hasLy ? 'vs tahun lalu' : 'vs 90 hari sebelumnya')}</b><small>${compact(tot('imp'))} kali</small></div><div><span>Klik rute per 1.000 dilihat</span><b>${cvNow.toFixed(0)} <small class="muted">dari ${cvP.toFixed(0)}</small></b><small>${sgn((cvNow / cvP - 1) * 100)}</small></div></div>
    <div class="dg-sum">${[['ok', 'Aman', 'good'], ['vis', 'Makin jarang tampil', 'warn'], ['conv', 'Dilihat, tapi jarang diklik', 'bad'], ['mix', 'Turun ringan', 'warn']].filter(([k]) => cnt(k)).map(([k, n, c]) => `<span class="mk-chip ${c}">${n}: ${cnt(k)}</span>`).join(' ')}</div>
    ${shared ? `<p class="dg-alert"><b>Turun serentak:</b> di ${fmt(convDown)} dari ${fmt(cmp.length)} outlet yang bisa dibandingkan, klik rute per 1.000 kali dilihat turun ≥10% — profil tetap dilihat, tapi lebih jarang dituju. Penyebab terbesar kemungkinan <b>bersama</b> — perubahan tampilan Google Maps, persaingan toko kue sekitar, atau minat merek — bukan masalah satu outlet. Perbaikan profil per outlet di bawah tetap membantu.</p>` : ''}
    <div class="mk-table-wrap"><table class="mk-table dg-table"><thead><tr><th>Outlet</th><th>Klik rute</th><th>Dilihat</th><th>Rute / 1.000 dilihat</th>${D.g.visits ? '<th>Kunjungan</th>' : ''}<th>Diagnosa</th><th class="tl">Yang bisa diperbaiki</th></tr></thead><tbody>
    ${shown.map(r => `<tr><td class="name">${esc(r.l.short)}<small>${esc(r.l.city)}</small></td><td>${r.dirD == null ? '—' : delta(r.dirD * 100, '')}<small class="muted" style="display:block">${fmt(r.dir)}</small></td><td>${r.impD == null ? '—' : delta(r.impD * 100, '')}</td><td>${r.cv == null ? '—' : `${r.cv.toFixed(0)} <span class="muted">dari ${r.cvP?.toFixed(0) ?? '—'}</span>`}</td>${D.g.visits ? `<td>${r.visD == null ? '<span class="muted">—</span>' : delta(r.visD * 100, '')}</td>` : ''}<td><span class="mk-chip ${r.cls[2]}">${esc(r.cls[1])}</span></td><td class="dg-tips">${r.tips.length ? `<ul>${r.tips.slice(0, 4).map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '<span class="muted">—</span>'}</td></tr>`).join('')}
    </tbody></table></div>${moreBtn('diag', rows.length, shown.length, 'outlet')}
    <p class="mk-note">Makin jarang tampil = jumlah dilihat turun ≥10% (masalah visibilitas: foto, posting, kategori). Dilihat tapi jarang diklik = klik rute per 1.000 dilihat turun ≥10% (masalah daya tarik: foto sampul, rating, ulasan negatif, info profil). Kelengkapan profil dibaca langsung dari Google Business Profile${D.locations.some(l => l.prof) ? '' : ' (tampil setelah pembaruan data pagi berikutnya)'}.</p></article>`;
}
document.addEventListener('click', e => {
  if (!D) return;
  const ag = e.target.closest('[data-adsgo]'); if (ag) { S.mode = 'm'; S.month = ag.dataset.adsgo; render(); scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (e.target.closest('[data-ixk]')) { S.ixOpen = !S.ixOpen; const y = scrollY; render(); scrollTo(0, y); return; }
  const im = e.target.closest('[data-ixm]'); if (im) { S.ixM = S.ixM === im.dataset.ixm ? null : im.dataset.ixm; const y = scrollY; render(); scrollTo(0, y); return; }
  const t = e.target.closest('[data-topic]'); if (t) { S.revTopic = S.revTopic === t.dataset.topic ? '' : t.dataset.topic; S.pg.rev = 0; const y = scrollY; render(); scrollTo(0, y); }
});

// ---------- Analisa otomatis (owner 15 Des): kesimpulan, konten & iklan winning + cirinya ----------
// Winning = skor gabungan beberapa aspek (persentil terhadap riwayat), bukan jangkauan saja.
const medOf = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const inter = p => p.inter || (p.like || 0) + (p.com || 0);
const pctl = (arr, v) => { if (!arr.length || v == null || !isFinite(v)) return 0; let n = 0; for (const x of arr) if (x < v) n++; return n / arr.length; };
const pc1 = v => (v * 100).toFixed(v * 100 < 1 ? 2 : v * 100 < 10 ? 1 : 0).replace('.', ',') + '%';
const POST_TRAITS = [
  ['drama', 'Judul drama / "berita"', /🚨|dicari|klarifikasi|breaking|alert|ditemukan|hilang|pengumuman/i],
  ['promo', 'Promo jelas', /gratis|free|beli \d|buy \d|diskon|potongan|cashback|bayar (hanya )?1|flash sale/i],
  ['bts', 'Cerita karyawan', /minmil|karyawan|\bsop\b|crew|behind the scene|(mbak|mas|kak) kasir/i],
  ['humor', 'Humor / relate', /wkwk|haha|😭|🤣|😂|\bpov\b|ending|kocak|lucu|receh|move on/i],
  ['ajak', 'Ajak komen / tebak', /komen|tebak|jawab|tag teman|mention/i],
  ['musim', 'Momen hari raya', /hampers|lebaran|ramadh?an|natal|nataru|imlek|idul|merdeka|valentine/i],
  ['buka', 'Outlet baru', /grand opening|resmi hadir|resmi dibuka|outlet baru/i],
  ['undian', 'Giveaway / undian', /giveaway|undian|pemenang|hadiah/i],
];
const AD_TRAITS = [
  ['promo', 'Penawaran jelas (gratis, beli 2 bayar 1…)', /gratis|free|beli \d|buy \d|diskon|potongan|cashback|bayar (hanya )?1|flash sale/i],
  ['waktu', 'Ada batas waktu', /hari aja|terbatas|cuma \d|hanya \d|berakhir|besok|hari ini|\d+\s?hari/i],
  ['tanya', 'Dibuka dengan pertanyaan', /\?|❓/],
  ['lokasi', 'Mengajak cek lokasi', /cek lokasi|maps|terdekat/i],
];
const TN2 = { reel: 'Reels', carousel: 'Carousel', foto: 'Foto', video: 'Video' };
const traitsOf = (txt, list) => list.filter(t => t[2].test(txt || '')).map(t => t[0]);
const traitName = (list, k) => list.find(t => t[0] === k)[1].split(' (')[0];
// Aspek postingan: jangkauan relatif (vs median ±30 hari, netral terhadap musim iklan), ER, simpan+bagikan, komentar.
const P_ASP = [['rr', 'Jangkauan', .3, 'Jangkauan tinggi'], ['er', 'ER', .3, 'ER tinggi'], ['sv', 'Simpan & bagikan', .25, 'Banyak disimpan/dibagikan'], ['cr', 'Komentar', .15, 'Banyak komentar']];
function postScores() {
  if (D.cache.pscore) return D.cache.pscore;
  const P = D.ig.posts.slice().sort((a, b) => a.d.localeCompare(b.d));
  const out = P.map(p => { const a = addDays(p.d, -30), b = addDays(p.d, 30), m = Math.max(1, medOf(P.filter(q => q.d >= a && q.d <= b).map(q => q.reach))), r = Math.max(1, p.reach);
    return { id: p.url, p, rr: p.reach / m, er: inter(p) / r, sv: ((p.saved || 0) + (p.shares || 0)) / r, cr: (p.com || 0) / r, tr: traitsOf(p.cap, POST_TRAITS) }; });
  const col = Object.fromEntries(P_ASP.map(([k]) => [k, out.map(x => x[k])]));
  for (const x of out) { x.pc = {}; x.score = 0; for (const [k, , w] of P_ASP) { x.pc[k] = pctl(col[k], x[k]); x.score += w * x.pc[k]; } }
  return (D.cache.pscore = out);
}
// Aspek iklan (makin tinggi persentil makin bagus): CTR, Rp/klik, chat per Rp1 jt, Rp per interaksi, CPM.
const A_ASP = [['ctr', 'CTR', .25, 1, 'CTR tinggi'], ['cpc', 'Rp/klik', .3, -1, 'Klik murah'], ['chat', 'Chat', .2, 1, 'Banyak chat'], ['cpe', 'Rp/interaksi', .1, -1, 'Interaksi murah'], ['cpm', 'CPM', .15, -1, 'Tayangan murah']];
function adMetrics(a, t) { const [sp, imp, , link, eng, msg] = t; return { a, t, ctr: imp ? link / imp : 0, cpc: link ? sp / link : Infinity, chat: sp ? msg / sp * 1e6 : 0, cpe: eng ? sp / eng : Infinity, cpm: imp ? sp / imp * 1000 : Infinity, tr: traitsOf((a.title || '') + ' ' + (a.body || ''), AD_TRAITS) }; }
function adRef() {
  if (D.cache.adref) return D.cache.adref;
  const H = (D.m.ads?.ads || []).map(a => adMetrics(a, adTotals(a))).filter(x => x.t[0] >= 100000 && x.t[1] > 0);
  const col = Object.fromEntries(A_ASP.map(([k, , , s]) => [k, H.map(x => s * (isFinite(x[k]) ? x[k] : (s > 0 ? 0 : -1e12)))]));
  return (D.cache.adref = { H, col });
}
function adScore(x) { const { col } = adRef(); x.pc = {}; x.score = 0; for (const [k, , w, s] of A_ASP) { x.pc[k] = pctl(col[k], s * (isFinite(x[k]) ? x[k] : (s > 0 ? 0 : -1e12))); x.score += w * x.pc[k]; } return x; }
function adTotals(a, months) { const t = [0, 0, 0, 0, 0, 0]; for (const [m, v] of Object.entries(a.mo || {})) if (!months || months.has(m)) v.forEach((x, i) => { t[i] += x; }); return t; }
const isAware = o => /AWARENESS|REACH/.test(o || '');
const aspChips = (x, asp, hi = .75) => asp.filter(([k]) => x.pc[k] >= hi).map(a => `<span class="mk-chip good">${esc(a.at(-1))}</span>`).join('');
const scoreBadge = x => `<div class="an-num"><b>${Math.round(x.score * 100)}</b><small>skor winning</small></div>`;
// Konten winning per aspek (owner 15 Des): gabungan, jangkauan, ER, simpan & bagikan, komentar.
const WIN_BY = [
  ['skor', 'Gabungan', x => x.score, x => scoreBadge(x), 'skor gabungan semua aspek'],
  ['reach', 'Jangkauan', x => x.p.reach, x => `<div class="an-num"><b>${compact(x.p.reach)}</b><small>jangkauan</small></div>`, 'jangkauan terbanyak'],
  ['er', 'ER', x => x.er, x => `<div class="an-num"><b>${pc1(x.er)}</b><small>ER</small></div>`, 'ER tertinggi (interaksi ÷ jangkauan), jangkauan sangat kecil tidak dihitung'],
  ['sv', 'Simpan & bagikan', x => (x.p.saved || 0) + (x.p.shares || 0), x => `<div class="an-num"><b>${fmt((x.p.saved || 0) + (x.p.shares || 0))}</b><small>simpan & bagikan</small></div>`, 'paling banyak disimpan & dibagikan'],
  ['com', 'Komentar', x => x.p.com || 0, x => `<div class="an-num"><b>${fmt(x.p.com || 0)}</b><small>komentar</small></div>`, 'paling banyak dikomentari'],
];

// ---------- Demografi (owner 15 Des): akun IG, per iklan, per bulan iklan ----------
// IG: kunci 'umur|F/M/U' -> orang. Iklan: ag = [tayangan, klik] berurutan AG_KEYS (umur x female/male/unknown).
const AGES = ['13-17', '18-24', '25-34', '35-44', '45-54', '55-64', '65+'], GK = ['F', 'M', 'U'];
const GNAME = { F: 'Perempuan', M: 'Laki-laki', U: 'Tidak diketahui' }, GCOL = { F: 'var(--s1)', M: 'var(--s2)', U: '#c5cdd8' };
const gOf = g => /^f/i.test(g) ? 'F' : /^m/i.test(g) ? 'M' : 'U';
// -> { t: total, g: {F,M,U}, a: {umur: {F,M,U,t}} }
function demoNorm(map) {
  const o = { t: 0, g: { F: 0, M: 0, U: 0 }, a: {} };
  for (const [k, v] of Object.entries(map || {})) { const [age, g0] = k.split('|'), g = gOf(g0 || 'U'), n = +v || 0; if (!n) continue; const r = (o.a[age] ||= { F: 0, M: 0, U: 0, t: 0 }); r[g] += n; r.t += n; o.g[g] += n; o.t += n; }
  return o;
}
const AG_KEYS = AGES.flatMap(a => ['female', 'male', 'unknown'].map(g => a + '|' + g));
function adAg(arr) { const imp = {}, clk = {}; if (!arr) return null; AG_KEYS.forEach((k, j) => { if (arr[j * 2]) imp[k] = arr[j * 2]; if (arr[j * 2 + 1]) clk[k] = arr[j * 2 + 1]; }); return { imp: demoNorm(imp), clk: demoNorm(clk) }; }
const shareTxt = (n, t) => !t ? '—' : n > 0 && n / t < .005 ? '<1%' : Math.round(n / t * 100) + '%';
function demoSummary(d) {
  if (!d?.t) return '';
  const gs = GK.filter(g => g !== 'U').sort((x, y) => d.g[y] - d.g[x]), known = d.g.F + d.g.M, ages = AGES.filter(a => d.a[a]).sort((x, y) => d.a[y].t - d.a[x].t);
  return `${known ? `${GNAME[gs[0]]} ${shareTxt(d.g[gs[0]], d.t)}, ${GNAME[gs[1]].toLowerCase()} ${shareTxt(d.g[gs[1]], d.t)}` : 'Gender tidak diketahui'}${ages[0] ? ` · terbanyak umur ${ages[0]} (${shareTxt(d.a[ages[0]].t, d.t)})` : ''}`;
}
// Batang umur bertumpuk per gender; bila ada klik, tampilkan CTR per umur & segmen paling responsif.
function demoBars(d, clk = null, unit = 'orang') {
  if (!d?.t) return '<p class="mk-empty">Belum ada data demografi.</p>';
  const max = Math.max(...AGES.map(a => d.a[a]?.t || 0), 1), known = d.g.F + d.g.M + d.g.U;
  const gbar = `<div class="dm-split">${GK.filter(g => d.g[g]).map(g => `<i style="width:${d.g[g] / known * 100}%;background:${GCOL[g]}" title="${GNAME[g]} ${shareTxt(d.g[g], known)}"></i>`).join('')}</div>
    <div class="mk-legend dm-leg">${GK.filter(g => d.g[g]).map(g => `<span><i class="box" style="background:${GCOL[g]}"></i>${GNAME[g]} <b>${shareTxt(d.g[g], known)}</b></span>`).join('')}</div>`;
  const rows = AGES.filter(a => d.a[a]?.t).map(a => { const r = d.a[a], c = clk?.a[a]?.t || 0;
    return `<div class="dm-row${clk ? ' ck' : ''}"><span>${a}</span><div class="dm-track" title="${a}: ${fmt(r.t)} ${unit}">${GK.filter(g => r[g]).map(g => `<i style="width:${r[g] / max * 100}%;background:${GCOL[g]}"></i>`).join('')}</div><b>${shareTxt(r.t, d.t)}</b>${clk ? `<small>${c ? 'CTR ' + pc1(c / r.t) : '—'}</small>` : ''}</div>`; }).join('');
  let hot = '';
  if (clk?.t) {
    const seg = []; for (const a of AGES) for (const g of ['F', 'M']) { const n = d.a[a]?.[g] || 0, c = clk.a[a]?.[g] || 0; if (n >= d.t * .03 && c) seg.push({ a, g, n, c, ctr: c / n }); }
    const top = seg.sort((x, y) => y.n - x.n)[0], best = seg.slice().sort((x, y) => y.ctr - x.ctr)[0];
    if (top && best) hot = `<p class="dm-hot">Paling banyak dilihat: <b>${GNAME[top.g]} ${top.a}</b> (${shareTxt(top.n, d.t)}) · Paling responsif: <b>${GNAME[best.g]} ${best.a}</b> (CTR ${pc1(best.ctr)} vs rata-rata ${pc1(clk.t / d.t)})</p>`;
  }
  return gbar + `<div class="dm-rows">${rows}</div>` + hot;
}
const PROV = { 'Central Java': 'Jawa Tengah', 'Special Region of Yogyakarta': 'DI Yogyakarta', 'East Java': 'Jawa Timur', 'West Java': 'Jawa Barat', Jakarta: 'DKI Jakarta', 'Jakarta Special Capital Region': 'DKI Jakarta', Banten: 'Banten', Bali: 'Bali', 'Riau Islands': 'Kepulauan Riau', Lampung: 'Lampung' };
const placeName = s => { const [c, p] = String(s).split(', '); return PROV[c] || c.replace(/ Regency$/, ' (kab.)').replace(/ City$/, '') + (p && !/Central Java|Special Region/.test(p) ? ` · ${PROV[p.replace(/ Province$/, '')] || p.replace(/ Province$/, '')}` : ''); };
let regionNames; try { regionNames = new Intl.DisplayNames(['id'], { type: 'region' }); } catch {}
function placeList(obj, total, n = 8, nameFn = placeName) {
  const e = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]).slice(0, n); if (!e.length) return '<p class="mk-empty">—</p>';
  const max = e[0][1];
  return `<div class="mk-hbars dm-places">${e.map(([k, v]) => `<div class="mk-hbar"><span title="${esc(k)}">${esc(nameFn(k))}</span><div class="track"><i style="width:${v / max * 100}%"></i></div><b>${total ? shareTxt(v, total) : fmt(v)}</b></div>`).join('')}</div>`;
}
// Audiens satu iklan (seluruh masa tayang).
function adAud(a) {
  const d = adAg(a.ag);
  if (!d?.imp.t) return '<div class="dm-box"><b>Audiens iklan ini</b><p class="mk-note" style="margin:4px 0 0">Demografi iklan ini belum tersedia (tampil setelah pembaruan data pagi berikutnya).</p></div>';
  const rg = Object.fromEntries((a.rg || []).map(r => [r[0], r[1]])), rt = sum((a.rg || []).map(r => r[1]));
  return `<div class="dm-box"><b>Audiens iklan ini</b> <small>selama tayang · % dari tayangan, CTR = klik ÷ tayangan</small>${demoBars(d.imp, d.clk, 'tayangan')}${rt ? `<h4>Provinsi</h4>${placeList(rg, rt, 4)}` : ''}</div>`;
}
// Audiens postingan organik: Instagram tidak membuka demografi per postingan. Perkiraan terdekat =
// orang yang berinteraksi dengan akun di bulan yang sama (snapshot bulanan, tersimpan sejak Des 2026).
function postAud(p) {
  const dm = D.ig?.demo, mon = p.d.slice(0, 7), h = dm?.hist?.[mon]?.eng || (dm?.at?.slice(0, 7) === mon ? dm?.engM?.ag : null);
  const lead = '<b>Audiens konten</b> <small>Instagram tidak membuka umur/gender per postingan organik</small>';
  if (!h) return `<div class="dm-box">${lead}<p class="mk-note" style="margin:4px 0 0">Perkiraan audiens tersedia untuk postingan mulai Desember 2026 (riwayat demografi akun baru tersimpan sejak itu). Lihat <button type="button" class="mk-link" data-godemo>demografi akun</button>.</p></div>`;
  const d = demoNorm(h);
  return `<div class="dm-box">${lead}<p class="mk-note" style="margin:4px 0 6px">Perkiraan dari orang yang berinteraksi dengan akun di ${monthName(mon)}: ${esc(demoSummary(d))}.</p>${demoBars(d)}</div>`;
}

function postDetail(x, why = 'Kenapa winning') {
  const p = x.p, m = [['Jangkauan', fmt(p.reach), `${x.rr.toFixed(1).replace('.', ',')}× jangkauan biasa`], ['ER', pc1(x.er), 'interaksi ÷ jangkauan'], ['Interaksi', fmt(inter(p)), ''], ['Suka', fmt(p.like || 0), ''], ['Komentar', fmt(p.com || 0), ''], ['Simpan', fmt(p.saved || 0), ''], ['Bagikan', fmt(p.shares || 0), ''], ['Tayangan', p.views ? fmt(p.views) : '—', '']];
  return `<div class="an-detail gl-dwrap">${p.img ? `<img class="ad-big" src="${esc(p.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<div class="gl-dbody"><div class="an-dmeta"><span class="mk-chip">${TN2[p.t] || p.t}</span> ${dLabelY(p.d)}</div><p class="an-full">${esc(p.cap || '(tanpa caption)')}</p>
    <dl class="ad-stats">${m.map(([k, v, s]) => `<div><dt>${k}</dt><dd>${v}</dd>${s ? `<small>${s}</small>` : ''}</div>`).join('')}</dl>
    <div class="an-why"><b>${why}</b><ul>${P_ASP.map(([k, n]) => `<li><span>${n}</span><i><em style="width:${Math.round(x.pc[k] * 100)}%"></em></i><b>lebih baik dari ${Math.round(x.pc[k] * 100)}% postingan</b></li>`).join('')}</ul>${x.tr.length ? `<p>Ciri: ${x.tr.map(k => `<span class="mk-chip info">${esc(traitName(POST_TRAITS, k))}</span>`).join(' ')}</p>` : ''}</div>
    ${postAud(p)}
    <div class="ad-links"><a class="mk-pill-link" href="${esc(p.url)}" target="_blank" rel="noopener">Buka di Instagram ↗</a></div></div></div>`;
}
function adDetail(x, good) {
  const a = x.a, [sp, imp, reach, link, eng, msg] = x.t, o = OBJ[a.obj] || [String(a.obj || '').replace('OUTCOME_', ''), ''];
  const m = [['Belanja', rp(sp)], ['Tayangan', fmt(imp)], ['Jangkauan', fmt(reach)], ['Klik link', fmt(link)], ['CTR', pc1(x.ctr)], ['Rp / klik', link ? rp(x.cpc) : '—'], ['CPM', imp ? rp(x.cpm) : '—'], ['Interaksi', fmt(eng)], ['Chat dimulai', fmt(msg)], ['Rp / chat', msg ? rp(sp / msg) : '—']];
  return `<div class="an-detail an-adetail">${adImg(a) ? `<img class="ad-big" src="${esc(adImg(a))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<div>
    <div class="an-dmeta"><span class="mk-chip ${o[1]}">${esc(o[0])}</span>${a.type === 'video' ? ' <span class="mk-chip">Video</span>' : ''} ${esc(a.name)} · ${esc(a.camp)}</div>
    ${a.title ? `<h3>${esc(a.title)}</h3>` : ''}<p class="an-full">${a.body ? esc(a.body) : '<span class="muted">Teks iklan tidak tersedia (memakai postingan yang sudah ada).</span>'}</p>
    ${CTA[a.cta] ? `<p class="ad-cta">Tombol: <b>${esc(CTA[a.cta])}</b></p>` : ''}
    <dl class="ad-stats">${m.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    <div class="an-why"><b>${good ? 'Kenapa winning' : 'Kenapa boros'}</b><ul>${A_ASP.map(([k, n]) => `<li><span>${n}</span><i><em style="width:${Math.round(x.pc[k] * 100)}%"></em></i><b>lebih baik dari ${Math.round(x.pc[k] * 100)}% iklan</b></li>`).join('')}</ul>${x.tr.length ? `<p>Ciri: ${x.tr.map(k => `<span class="mk-chip info">${esc(traitName(AD_TRAITS, k))}</span>`).join(' ')}</p>` : ''}</div>
    ${adAud(a)}
    <div class="ad-links"><button type="button" class="mk-pill-link" data-goad="${esc(a.id)}">Lihat di tab Iklan →</button>${a.ig ? `<a class="mk-pill-link" href="${esc(a.ig)}" target="_blank" rel="noopener">Instagram ↗</a>` : ''}${a.fb ? `<a class="mk-pill-link" href="${esc(a.fb)}" target="_blank" rel="noopener">Facebook ↗</a>` : ''}<a class="mk-pill-link" href="https://adsmanager.facebook.com/adsmanager/manage/ads?act=${esc(String(a.acc).replace('act_', ''))}&selected_ad_ids=${esc(a.id)}" target="_blank" rel="noopener">Ads Manager ↗</a></div></div></div>`;
}

function analisa() {
  const wi = wnd('ig'), wa = wnd('ads'), wg = wnd('g'), L = [];
  // --- Kesimpulan: Instagram
  if (D.ig && wi) {
    const c = curSum(igVal, wi), p = lySum(igVal, wi), d = pct(c, p);
    if (d != null) L.push([d >= 0 ? 'good' : 'bad', d >= 0 ? '▲' : '▼', `Jangkauan Instagram ${d >= 0 ? 'naik' : 'turun'} ${Math.abs(d).toFixed(0)}% ${vsLabel()} (${compact(c)} vs ${compact(p)}).`, '']);
    const ms = {}; for (const [k, v] of Object.entries(D.ig.reach || {})) { if (k < addDays(wi.b, -365)) continue; ms[k.slice(0, 7)] = (ms[k.slice(0, 7)] || 0) + v; }
    const adM = {}; for (const r of D.m.ads?.monthly || []) adM[r.m] = (adM[r.m] || 0) + r.spend;
    const mk = Object.keys(ms).filter(m => m < D.src.ig.l.slice(0, 7)).sort(), withAd = mk.filter(m => (adM[m] || 0) >= 500000), noAd = mk.filter(m => (adM[m] || 0) < 500000);
    if (withAd.length && noAd.length) { const a = medOf(withAd.map(m => ms[m])), b = medOf(noAd.map(m => ms[m])); if (b > 0 && a / b >= 1.5) L.push(['info', 'Rp', `Bulan dengan iklan menjangkau ±${(a / b).toFixed(1).replace('.', ',')}× lebih banyak akun daripada bulan tanpa iklan.`, `Median 12 bulan: ${compact(a)} vs ${compact(b)} per bulan. Jangkauan organik belum tumbuh sendiri — saat iklan berhenti, jangkauan ikut turun.`]); }
    const cur = D.ig.posts.filter(x => x.d >= wi.a && x.d <= wi.b), prev3 = D.ig.posts.filter(x => x.d >= addDays(wi.a, -90) && x.d < wi.a);
    if (cur.length >= 3 && prev3.length >= 6) {
      const a = sum(cur.map(x => x.reach)) / cur.length, b = sum(prev3.map(x => x.reach)) / prev3.length, dd = pct(a, b);
      const ea = sum(cur.map(inter)) / Math.max(1, sum(cur.map(x => x.reach))), eb = sum(prev3.map(inter)) / Math.max(1, sum(prev3.map(x => x.reach)));
      if (Math.abs(dd) >= 15) L.push([dd > 0 ? 'good' : 'bad', dd > 0 ? '▲' : '▼', `Rata-rata jangkauan per postingan ${dd > 0 ? 'naik' : 'turun'} ${Math.abs(dd).toFixed(0)}% dibanding 3 bulan sebelumnya.`, `${compact(a)} per postingan (${fmt(cur.length)} postingan) vs ${compact(b)} (${fmt(prev3.length)} postingan). ER ${pc1(ea)} vs ${pc1(eb)}.`]);
    }
  }
  // --- Kesimpulan: iklan
  const allAds = D.m.ads?.ads || [];
  let months = wa ? new Set(dates(wa.a, wa.b).map(d => d.slice(0, 7))) : new Set(), adsP = allAds.map(a => adMetrics(a, adTotals(a, months))).filter(x => x.t[0] > 0), fallback = false;
  if (!adsP.length && allAds.length) { fallback = true; const from = addDays(D.until, -365).slice(0, 7); months = new Set(allAds.flatMap(a => Object.keys(a.mo || {})).filter(m => m >= from)); adsP = allAds.map(a => adMetrics(a, adTotals(a, months))).filter(x => x.t[0] > 0); }
  const hist = allAds.map(a => adTotals(a)).filter(t => t[0] > 0), hSp = sum(hist.map(t => t[0])), hCpm = hSp / Math.max(1, sum(hist.map(t => t[1]))) * 1000, hCpc = hSp / Math.max(1, sum(hist.map(t => t[3])));
  let vMs = fallback ? null : months, vLabel = 'periode ini';
  if (fallback) { const lastM = Object.keys((D.m.ads?.monthly || []).reduce((o, r) => (r.spend > 0 && (o[r.m] = 1), o), {})).sort().at(-1); if (lastM) { vMs = new Set([lastM]); vLabel = `terakhir (${mLabel(lastM + '-01')})`; } }
  const adsV = vMs ? allAds.map(a => ({ a, t: adTotals(a, vMs) })).filter(x => x.t[0] > 0) : [];
  if (adsV.length) {
    const sp = sum(adsV.map(x => x.t[0])), imp = sum(adsV.map(x => x.t[1])), link = sum(adsV.map(x => x.t[3])), msg = sum(adsV.map(x => x.t[5])), cpm = sp / Math.max(1, imp) * 1000, cpc = link ? sp / link : Infinity;
    const eff = cpm <= hCpm, effv = cpc <= hCpc * 1.1, verdict = eff && effv ? 'efisien & efektif' : eff ? 'efisien, tapi belum efektif' : effv ? 'efektif, tapi mahal' : 'belum efisien & belum efektif';
    L.push([eff && effv ? 'good' : !eff && !effv ? 'bad' : 'warn', 'Rp', `Iklan ${vLabel}: <b>${verdict}</b>.`, `Rp${fmt(Math.round(cpm))} per 1.000 tayangan (rata-rata semua iklan sejak ${mLabel(D.src.ads.f.slice(0, 7) + '-01')} Rp${fmt(Math.round(hCpm))}) · ${isFinite(cpc) ? `Rp${fmt(Math.round(cpc))} per klik link (rata-rata Rp${fmt(Math.round(hCpc))})` : 'tidak ada klik link'} · CTR ${pc1(link / Math.max(1, imp))} · ${fmt(msg)} chat.${fallback ? ' Periode terpilih belum ada iklan berjalan — jangkauan Instagram biasanya ikut turun.' : ''}`]);
  }
  // --- Kesimpulan: Maps
  if (wg?.hasLy) { const iv = pct(curSum(gVal('imp'), wg), lySum(gVal('imp'), wg)), dv = pct(curSum(gVal('dir'), wg), lySum(gVal('dir'), wg)); if (iv != null && dv != null && iv - dv >= 15) L.push(['bad', 'G', `Outlet makin sering dilihat di Google (${iv >= 0 ? '+' : ''}${iv.toFixed(0)}%), tapi klik rute ${dv >= 0 ? '+' : ''}${dv.toFixed(0)}% ${vsLabel()}.`, 'Orang menemukan outlet tapi tidak jadi datang: periksa foto, jam buka, dan balasan ulasan di profil Google.']); }

  // --- Konten winning
  let postsHtml = '<p class="mk-empty">Belum ada postingan di periode ini.</p>', postTraits = '';
  if (D.ig && wi) {
    const sc = postScores(), wb = WIN_BY.find(b => b[0] === S.winBy) || WIN_BY[0], inP = sc.filter(x => x.p.d >= wi.a && x.p.d <= wi.b), medR = medOf(inP.map(x => x.p.reach));
    const top = inP.filter(x => wb[0] !== 'er' || x.p.reach >= medR * .3).sort((a, b) => wb[2](b) - wb[2](a) || b.score - a.score).slice(0, 4);
    const seg = inP.length ? `<div class="mk-seg an-seg" role="tablist" aria-label="Winning berdasarkan">${WIN_BY.map(b => `<button type="button" role="tab" data-winby="${b[0]}" aria-selected="${b === wb}" class="${b === wb ? 'on' : ''}">${b[1]}</button>`).join('')}</div><p class="an-segnote">Urut: ${wb[4]}.</p>` : '';
    if (top.length) { const sel = top.find(x => S.anOpen === 'p:' + x.id); postsHtml = seg + `<div class="gl-grid">${top.map((x, k) => postCard(x, k, wb)).join('')}</div>${sel ? `<div class="gl-detail">${postDetail(sel)}</div>` : ''}`; }
    const base = sc.filter(x => x.p.d <= wi.b && x.p.d >= addDays(wi.b, -365));
    if (base.length >= 20) {
      const cut = base.map(x => x.score).sort((a, b) => b - a)[Math.floor(base.length * .2)], W = base.filter(x => x.score > cut), rows = [];
      for (const [k, name] of POST_TRAITS) { const all = base.filter(x => x.tr.includes(k)); if (all.length < 3) continue; const w = W.filter(x => x.tr.includes(k)).length, lift = (w / Math.max(1, W.length)) / (all.length / base.length); if (lift >= 1.3 && w >= 2) rows.push({ name, n: all.length, w, lift, er: medOf(all.map(x => x.er)) }); }
      rows.sort((a, b) => b.lift - a.lift);
      const erAll = medOf(base.map(x => x.er)), ty = Object.keys(TN2).map(t => { const g = base.filter(x => x.p.t === t); return { t, n: g.length, er: medOf(g.map(x => x.er)), sv: medOf(g.map(x => x.sv)), win: g.filter(x => x.score > cut).length / Math.max(1, g.length) }; }).filter(x => x.n >= 5).sort((a, b) => b.win - a.win);
      postTraits = `<h3 class="an-h">Ciri konten winning <small>12 bulan terakhir · ${fmt(base.length)} postingan · 20% skor teratas</small></h3><ul class="an-traits">${rows.slice(0, 4).map(r => `<li><b>${esc(r.name)}</b><span>${r.lift.toFixed(1).replace('.', ',')}× lebih sering di konten winning · ER median ${pc1(r.er)} (semua ${pc1(erAll)}) <small>(${r.w} dari ${r.n} postingan masuk winning)</small></span></li>`).join('')}${ty.length > 1 ? `<li><b>${TN2[ty[0].t]} paling sering winning</b><span>${ty.map(x => `${TN2[x.t]} ${Math.round(x.win * 100)}% winning, ER ${pc1(x.er)}`).join(' · ')}</span></li>` : ''}</ul>${rows.length ? '' : '<p class="mk-note">Belum ada pola isi caption yang menonjol di 12 bulan ini.</p>'}`;
    }
  }
  // --- Iklan winning & boros
  let adsHtml = '<p class="mk-empty">Belum ada data materi iklan.</p>', adTraits = '';
  if (adsP.length) {
    const big = adsP.filter(x => x.t[0] >= 100000 && x.t[1] > 0).map(adScore);
    const win = big.filter(x => x.t[3] >= 30).sort((a, b) => b.score - a.score).slice(0, 3), ids = new Set(win.map(x => x.a.id));
    const lose = big.filter(x => !ids.has(x.a.id) && x.t[0] >= 200000).sort((a, b) => a.score - b.score).slice(0, 2);
    const row = (x, good) => { const a = x.a, o = OBJ[a.obj] || [String(a.obj || '').replace('OUTCOME_', ''), ''], open = S.anOpen === 'a:' + a.id;
      return `<div class="an-item${open ? ' open' : ''}"><button type="button" class="an-row an-ad" data-anopen="a:${esc(a.id)}" aria-expanded="${open}">${a.thumb ? `<img src="${esc(a.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ad-noimg',textContent:'—'}))">` : '<span class="ad-noimg">—</span>'}<div class="an-txt"><span class="an-cap"><b>${esc(a.title || a.name)}</b> ${esc((a.body || '').slice(0, 120))}</span><span class="an-tags">${good ? '<span class="mk-chip good">Winning</span>' : '<span class="mk-chip bad">Boros</span>'}<span class="mk-chip ${o[1]}">${esc(o[0])}</span>${good ? aspChips(x, A_ASP) : ''}</span><small>Skor ${Math.round(x.score * 100)} · ${rp(x.t[0])} · ${isFinite(x.cpc) ? `Rp${fmt(Math.round(x.cpc))}/klik` : '0 klik'} · CTR ${pc1(x.ctr)} · ${fmt(x.t[5])} chat</small></div><span class="an-caret">${open ? '▴' : '▾'}</span></button>${open ? adDetail(x, good) : ''}</div>`; };
    const allW = [...win.map(x => [x, true]), ...lose.map(x => [x, false])], selA = allW.find(([x]) => S.anOpen === 'a:' + x.a.id);
    adsHtml = allW.length ? `<div class="gl-grid">${allW.map(([x, g]) => adCard(x, g)).join('')}</div>${selA ? `<div class="gl-detail">${adDetail(selA[0], selA[1])}</div>` : ''}` : '<p class="mk-empty">Belum ada iklan dengan belanja ≥ Rp100rb.</p>';
    const H = adRef().H.map(adScore), grp = f => { const g = H.filter(f), s = sum(g.map(x => x.t[0])), l = sum(g.map(x => x.t[3])), im = sum(g.map(x => x.t[1])); return { n: g.length, cpc: l ? s / l : null, ctr: im ? l / im : 0, msg: sum(g.map(x => x.t[5])) }; };
    const aw = grp(x => isAware(x.a.obj)), act = grp(x => !isAware(x.a.obj)), li = [];
    if (aw.n >= 3 && act.n >= 3 && aw.cpc && act.cpc) li.push(`<li><b>Tujuan Klik/Interaksi, bukan Awareness</b><span>Rp${fmt(Math.round(act.cpc))}/klik, CTR ${pc1(act.ctr)}, ${fmt(act.msg)} chat · Awareness Rp${fmt(Math.round(aw.cpc))}/klik (${(aw.cpc / act.cpc).toFixed(0)}× lebih mahal), CTR ${pc1(aw.ctr)}, ${fmt(aw.msg)} chat.</span></li>`);
    const NA = H.filter(x => !isAware(x.a.obj)), avgS = g => sum(g.map(x => x.score)) / Math.max(1, g.length);
    for (const [k, name] of AD_TRAITS) { const y = NA.filter(x => x.tr.includes(k)), n = NA.filter(x => !x.tr.includes(k)); if (y.length < 3 || n.length < 3) continue; const gy = grp(x => !isAware(x.a.obj) && x.tr.includes(k)), gn = grp(x => !isAware(x.a.obj) && !x.tr.includes(k)), sy = avgS(y), sn = avgS(n);
      const cheaper = gy.cpc && gn.cpc ? gy.cpc < gn.cpc : null;   // hanya tampil bila skor & Rp/klik searah
      if (sy >= sn + .08 && cheaper !== false) li.push(`<li><b>${esc(name)}</b><span>skor rata-rata ${Math.round(sy * 100)} vs ${Math.round(sn * 100)} · Rp${fmt(Math.round(gy.cpc))}/klik vs Rp${fmt(Math.round(gn.cpc))} · ${fmt(gy.msg)} chat dari ${y.length} iklan.</span></li>`);
      else if (sy <= sn - .08 && cheaper !== true) li.push(`<li><b>Hindari: ${esc(name.toLowerCase())}</b><span>skor rata-rata ${Math.round(sy * 100)} vs ${Math.round(sn * 100)} tanpa ini · Rp${fmt(Math.round(gy.cpc))}/klik vs Rp${fmt(Math.round(gn.cpc))}.</span></li>`); }
    const vid = NA.filter(x => x.a.type === 'video'), img = NA.filter(x => x.a.type !== 'video');
    if (vid.length >= 3 && img.length >= 3) { const gv = grp(x => !isAware(x.a.obj) && x.a.type === 'video'), gi = grp(x => !isAware(x.a.obj) && x.a.type !== 'video'), si = avgS(img), sv = avgS(vid); li.push(`<li><b>${si >= sv ? 'Gambar/poster' : 'Video'} lebih sering winning</b><span>Gambar skor ${Math.round(si * 100)}, Rp${fmt(Math.round(gi.cpc))}/klik, ${fmt(gi.msg)} chat · Video skor ${Math.round(sv * 100)}, Rp${fmt(Math.round(gv.cpc))}/klik, ${fmt(gv.msg)} chat.</span></li>`); }
    adTraits = li.length ? `<h3 class="an-h">Ciri iklan winning <small>semua iklan ≥ Rp100rb · ${fmt(H.length)} iklan</small></h3><ul class="an-traits">${li.join('')}</ul>` : '';
  }
  return { L, wi, wa, posts: two(postsHtml, postTraits), ads: two(adsHtml, adTraits), fallback };
}
// Galeri konten & iklan (owner 15 Des): tampilkan visualnya, klik = rincian + link.
// Owner 16 Des: iklan tanpa thumbnail (dipangkas saat data dipadatkan) memakai gambar postingan IG yang sama bila ada.
function adImg(a) { if (a.thumb) return a.thumb; if (!a.ig || !D.ig) return ''; if (adImg.d !== D) { adImg.d = D; adImg.m = new Map(D.ig.posts.filter(p => p.img).map(p => [p.url.replace(/\/$/, ''), p.img])); } return adImg.m.get(a.ig.replace(/\/$/, '').replace('/reel/', '/p/')) || adImg.m.get(a.ig.replace(/\/$/, '')) || ''; }
function glThumb(src, t, cap) { return `<span class="gl-img${src ? '' : ' noimg'}" data-t="${esc(t || '')}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('noimg');this.remove()">` : ''}<span class="gl-ph">${esc((cap || '').replace(/\s+/g, ' ').slice(0, 80) || 'Tanpa gambar')}</span></span>`; }
function postCard(x, k, wb) {
  const open = S.anOpen === 'p:' + x.id, met = wb[3](x).replace('<div class="an-num">', '<span class="gl-met">').replace('</div>', '</span>');
  return `<button type="button" class="gl-card${open ? ' on' : ''}" data-anopen="p:${esc(x.id)}" aria-expanded="${open}">${glThumb(x.p.img, TN2[x.p.t] || x.p.t, x.p.cap)}<span class="gl-rank">#${k + 1}</span><span class="gl-body">${met}<span class="gl-cap">${esc(x.p.cap || '(tanpa caption)')}</span><span class="gl-meter" title="skor winning ${Math.round(x.score * 100)}"><i style="width:${Math.round(x.score * 100)}%"></i></span><small>${dLabelY(x.p.d)} · ${compact(x.p.reach)} jangkauan · ER ${pc1(x.er)}</small></span></button>`;
}
function adCard(x, good) {
  const a = x.a, open = S.anOpen === 'a:' + a.id;
  return `<button type="button" class="gl-card${open ? ' on' : ''}" data-anopen="a:${esc(a.id)}" aria-expanded="${open}">${glThumb(adImg(a), a.type === 'video' ? 'Video' : '', a.title || a.body || a.name)}<span class="gl-tag ${good ? 'good' : 'bad'}">${good ? 'Winning' : 'Boros'}</span><span class="gl-body"><span class="gl-met"><b>${Math.round(x.score * 100)}</b><small>skor</small></span><span class="gl-cap"><b>${esc(a.title || a.name)}</b> ${esc((a.body || '').slice(0, 120))}</span><span class="gl-meter${good ? '' : ' bad'}"><i style="width:${Math.round(x.score * 100)}%"></i></span><small>${rp(x.t[0])} · ${x.t[3] ? rp(x.cpc) + '/klik' : 'tanpa klik'} · CTR ${pc1(x.ctr)}</small></span></button>`;
}
const two = (a, b) => b ? `<div class="an-two"><div>${a}</div><div class="an-side">${b}</div></div>` : a;
function postWinCard() {
  const a = analisa();
  return `<article class="mk-card an-card" data-card="pwin"><div class="mk-card-head"><div><h2>Konten winning</h2><p>Postingan organik (feed, bukan iklan) · ${esc(periodLabel())} · klik untuk rincian</p></div></div>${a.posts}
    <p class="mk-note">Skor winning 0–100 dibandingkan dengan seluruh riwayat: jangkauan (dibanding postingan lain ±30 hari, supaya bulan beriklan tidak curang) 30%, ER = interaksi ÷ jangkauan 30%, simpan & bagikan 25%, komentar 15%.</p></article>`;
}
function adWinCard() {
  const a = analisa();
  return `<article class="mk-card an-card" data-card="awin"><div class="mk-card-head"><div><h2>Iklan winning & boros</h2><p>${a.fallback ? '12 bulan terakhir (periode ini tanpa iklan)' : esc(periodLabel())} · belanja ≥ Rp100rb · klik untuk rincian</p></div></div>${a.ads}
    <p class="mk-note">Skor winning 0–100 dibandingkan dengan seluruh riwayat: Rp/klik 30%, CTR 25%, chat per Rp1 jt 20%, CPM 15%, Rp/interaksi 10%. "Efisien" = CPM di bawah rata-rata; "efektif" = Rp/klik di bawah rata-rata.</p></article>`;
}
document.addEventListener('click', e => {
  if (!D) return;
  const wbb = e.target.closest('[data-winby]'); if (wbb) { S.winBy = wbb.dataset.winby; S.anOpen = null; const top = wbb.getBoundingClientRect().top; render(); const n = document.querySelector(`[data-winby="${wbb.dataset.winby}"]`); if (n) scrollBy(0, n.getBoundingClientRect().top - top); return; }
  const o = e.target.closest('[data-anopen]'); if (o) { S.anOpen = S.anOpen === o.dataset.anopen ? null : o.dataset.anopen; const top = o.getBoundingClientRect().top; render(); const n = document.querySelector(`[data-anopen="${CSS.escape(o.dataset.anopen)}"]`); if (n) scrollBy(0, n.getBoundingClientRect().top - top); return; }
  const b = e.target.closest('[data-goad]'); if (!b) return;
  const a = (D.m.ads?.ads || []).find(x => x.id === b.dataset.goad); if (!a) return;
  const best = Object.entries(a.mo || {}).sort((x, y) => y[1][0] - x[1][0])[0]?.[0]; switchTab('iklan');
  if (best) Object.assign(S, { mode: 'm', month: best });
  // Daftar materi iklan dibuka & halaman pager diarahkan ke iklan ini (dipakai juga oleh Iklan aktif › Dihentikan).
  const L2 = best ? adsIn(new Set([best])).filter(x => x.camp === a.camp).sort((x, y) => y.t[0] - x.t[0]) : [], i = L2.findIndex(x => x.id === a.id);
  (S.fold ||= {}).adlist = true; S.adCamp = a.camp; S.adOpen = a.id; S.pg.ads = i > 0 ? Math.floor(i / 6) : 0; render();
  setTimeout(() => document.querySelector(`[data-ad="${CSS.escape(a.id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
});


// ---------- Tab Pengaturan (owner 16 Des 2026) ----------
// Dua bagian: "Tampilan saya" (tiap akun, tersimpan di perangkat ini) dan "Aturan tim" (semua melihat, hanya Master mengubah;
// disimpan lewat mkAkses 'simpanAtur' → marketingAkses/_atur). Ambang di sini dipakai langsung oleh Ringkasan & Perlu perhatian.
const ATUR_F = [
  ['Perlu perhatian', 'Kapan sebuah angka masuk daftar Perlu perhatian & Sorotan.', [
    ['balasTarget', 'Ulasan Google yang dibalas minimal', '%', 'Di bawah ini, balasan ulasan ditandai perlu perhatian.'],
    ['telpTurun', 'Klik telepon dianggap turun bila lebih dari', '%', 'Dibanding pembanding yang dipilih.'],
    ['dilihatAmbang', '"Dilihat di Google" dianggap naik/turun bila lebih dari', '%', 'Perubahan lebih kecil dicatat sebagai stabil.'],
    ['merekAmbang', 'Pencarian "Oma Opa" dianggap naik/turun bila lebih dari', '%', 'Dibanding bulan yang sama tahun lalu.'],
    ['luarWilayah', 'Belanja iklan di luar Jateng & DIY mulai dicatat dari', '%', 'Di atas 50% selalu ditandai penting.']]],
  ['Ulasan Google', 'Penghitungan & draf balasan.', [
    ['umurUlasan', 'Ulasan belum dibalas dihitung sampai umur', 'hari', 'Angka merah di tab Google Maps.'],
    ['penutup', 'Penutup draf balasan', 'text', 'Ditambahkan di akhir semua saran balasan otomatis. Kosongkan bila tidak perlu.']]],
  ['Buat Iklan', 'Pengaman uang saat fitur buat iklan aktif.', [
    ['iklanHarianMaks', 'Budget harian maksimal per iklan', 'Rp', 'Formulir menolak budget di atas angka ini.'],
    ['iklanBulananMaks', 'Total iklan baru maksimal per bulan', 'Rp', 'Dijumlah dari semua iklan baru dalam satu bulan.'],
    ['iklanLangsung', 'Iklan yang disetujui', [[0, 'Dibuat dijeda dulu'], [1, 'Langsung aktif']], 'Dijeda = dibuat di Meta tapi belum tayang, diaktifkan dari Approval. Meta tetap meninjau iklan sebelum tayang.'],
    ['iklanRadius', 'Radius sasaran bawaan dari outlet', 'km', 'Bisa diubah di tiap iklan · maks. 15 km.'],
    ['iklanDurasi', 'Lama tayang bawaan', 'hari', 'Bisa diubah di tiap iklan.'],
    ['aiStafMaks', 'Tanya AI per akun staf, per hari', 'kali', 'Dipakai di langkah Cek & kirim. 0 = dimatikan. ±Rp2.000 per analisa.'],
    ['aiManajerMaks', 'Tanya AI per akun Manajer/Master, per hari', 'kali', 'Dipakai di Cek & kirim dan di Approval. 0 = dimatikan.']]],
];
let aturMsg = '', aturBusy = false, prefMsg = '';
// Sambungan pemasangan iklan ke Meta (owner 16 Des): Master mengecek apakah token sudah boleh membuat iklan.
const SAMB = { busy: false, res: null, err: '' };
function vSambung() {
  const r = SAMB.res;
  return `<section class="at-sec at-samb"><h3>Sambungan ke Meta<small>Untuk memasang iklan yang disetujui langsung ke akun iklan OmaOpaCakery JATENG</small></h3>
    ${r ? `<ul class="at-ck">${r.list.map(x => `<li class="${x.ok ? 'ok' : 'no'}"><b>${x.ok ? '✓' : '✕'} ${esc(x.k)}</b>${x.ket ? `<small>${esc(x.ket)}</small>` : ''}</li>`).join('')}</ul>
      <p class="at-ckr ${r.siap ? 'ok' : 'no'}">${r.siap ? 'Siap: iklan yang disetujui akan dipasang otomatis.' : 'Belum siap: iklan yang disetujui akan menunggu sampai sambungan lengkap (tombol "Pasang di Meta" di Approval).'}</p>` : SAMB.err ? `<p class="bz-warn">${esc(SAMB.err)}</p>` : '<p class="at-ckr">Klik Cek untuk melihat apakah token Meta sudah bisa membuat iklan.</p>'}
    <div class="at-bar"><button type="button" class="mk-quiet" data-samb${SAMB.busy ? ' disabled' : ''}>${SAMB.busy ? 'Mengecek…' : r ? 'Cek ulang' : 'Cek sambungan'}</button></div></section>`;
}
const rpFull = n => 'Rp' + Math.round(n).toLocaleString('id-ID');
function vAtur(el) {
  const M = !!ME?.master, P = pref();
  const tabOpt = ALL_TABS.filter(([t]) => t !== 'ulasan' && canTab(t)).concat([['cari', 'Pencarian']]).filter(([t]) => canTab(t));
  const field = ([k, lab, unit, help]) => {
    const v = ATUR[k], dv = ATUR_DEF[k], beda = String(v) !== String(dv);
    const inp = Array.isArray(unit) ? `<select data-atur="${k}">${unit.map(([x, t]) => `<option value="${x}"${Number(v) === x ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`
      : unit === 'text' ? `<textarea data-atur="${k}" rows="2" maxlength="120">${esc(v)}</textarea>`
      : `<span class="at-in${unit === 'Rp' ? ' rp' : ''}">${unit === 'Rp' ? '<i>Rp</i>' : ''}<input type="number" inputmode="numeric" data-atur="${k}" value="${v}" step="${unit === 'Rp' ? 10000 : 1}" min="0">${unit !== 'Rp' ? `<i>${unit}</i>` : ''}</span>`;
    const dtxt = Array.isArray(unit) ? unit.find(([x]) => x === dv)?.[1] || '' : unit === 'text' ? dv.replace(/\n/g, ' · ') : unit === 'Rp' ? rpFull(dv) : dv + ' ' + unit;
    return `<label class="at-row"><span class="at-l"><b>${esc(lab)}</b><small>${esc(help)}${help ? ' · ' : ''}bawaan ${esc(dtxt)}${beda ? ' · <em>diubah</em>' : ''}</small></span>${inp}</label>`;
  };
  el.innerHTML = `<div class="at-wrap">
    <article class="mk-card"><div class="mk-card-head"><div><h2>Tampilan saya</h2><p>Hanya untuk akun Anda di perangkat ini · langsung tersimpan</p></div>${prefMsg ? `<span class="at-ok">✓ ${esc(prefMsg)}</span>` : ''}</div>
      <label class="at-row"><span class="at-l"><b>Tab yang dibuka pertama</b><small>Saat halaman Marketing dibuka</small></span><select data-pref="tabAwal">${tabOpt.map(([t, l]) => `<option value="${t}"${P.tabAwal === t ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <label class="at-row"><span class="at-l"><b>Pembanding bawaan</b><small>Pilihan awal "Bandingkan" di semua tab</small></span><select data-pref="cmpAwal"><option value="ly"${P.cmpAwal !== 'prev' ? ' selected' : ''}>Tahun lalu</option><option value="prev"${P.cmpAwal === 'prev' ? ' selected' : ''}>Periode sebelumnya</option></select></label>
    </article>
    <article class="mk-card"><div class="mk-card-head"><div><h2>Aturan tim</h2><p>${M ? 'Berlaku untuk semua akun Marketing setelah disimpan' : 'Hanya Master yang bisa mengubah · Anda bisa melihat'}</p></div>${aturMsg ? `<span class="at-ok${/gagal|belum/i.test(aturMsg) ? ' bad' : ''}">${esc(aturMsg)}</span>` : ''}</div>
      <fieldset class="at-fs"${M ? '' : ' disabled'}>${ATUR_F.map(([h, sub, fs]) => `<section class="at-sec"><h3>${esc(h)}<small>${esc(sub)}</small></h3>${fs.map(field).join('')}</section>`).join('')}
      ${M ? vSambung() : ''}
      ${M ? `<div class="at-bar"><button type="button" class="mk-quiet" data-atur-reset>Kembalikan bawaan</button><button type="button" class="mk-btn" data-atur-save${aturBusy ? ' disabled' : ''}>${aturBusy ? 'Menyimpan…' : 'Simpan aturan tim'}</button></div>` : ''}
    </article></div>`;
  el.onchange = e => {
    const pf = e.target.closest('[data-pref]'); if (!pf) return;
    try { localStorage.setItem('mk-pref', JSON.stringify({ ...pref(), [pf.dataset.pref]: pf.value })); prefMsg = 'Tersimpan'; } catch { prefMsg = ''; }
    vAtur(el);
  };
  el.onclick = async e => {
    if (e.target.closest('[data-samb]') && !SAMB.busy) { SAMB.busy = true; SAMB.err = ''; vAtur(el);
      try { SAMB.res = await CALL('mkPasang', { aksi: 'cek' }); } catch (e2) { SAMB.err = errMsg(e2, 'Cek sambungan gagal.'); }
      SAMB.busy = false; if (S.tab === 'atur') vAtur(el); return; }
    if (e.target.closest('[data-atur-reset]')) { el.querySelectorAll('[data-atur]').forEach(i => { i.value = ATUR_DEF[i.dataset.atur]; }); aturMsg = 'Bawaan dimuat — klik Simpan untuk memakai'; return; }
    if (!e.target.closest('[data-atur-save]') || !M || aturBusy) return;
    const atur = {}; el.querySelectorAll('[data-atur]').forEach(i => { atur[i.dataset.atur] = i.tagName === 'TEXTAREA' ? i.value : Number(i.value); });
    aturBusy = true; aturMsg = ''; vAtur(el);
    try { const r = await CALL('mkAkses', { aksi: 'simpanAtur', atur }); ATUR = { ...ATUR_DEF, ...r.atur }; aturMsg = '✓ Aturan tim tersimpan';
      D = { ...D }; attCache = null; VCACHE.clear(); }
    catch (err) { aturMsg = 'Gagal menyimpan: ' + (err?.message || 'periksa koneksi'); }
    aturBusy = false; if (S.tab === 'atur') vAtur(el);
    const ab = $('#mk-att-badge'); if (ab) { const an = attCount(); ab.hidden = !an; ab.textContent = an; }
  };
}

// ---------- Tab Buat Iklan (owner 16 Des 2026) — TAHAP PENGEMBANGAN ----------
// Semua akun hanya melihat; Master bisa mencoba mengisi. Belum terkirim ke Meta: token masih ads_read
// (butuh ads_management + peran "Manage campaigns"). Alur nanti: draf DIJEDA → disetujui Master → ditinjau Meta → tayang.
// Video/gambar diperiksa di perangkat (format, ukuran, rasio, durasi) — belum diunggah ke mana pun.
// Owner 16 Des (2): tampilan dibuat sederhana — 3 langkah, pilihan besar, detail disembunyikan. Ini iklan Meta penuh
// (kampanye → set iklan → iklan lewat Marketing API), bukan sekadar Boost post: postingan IG hanya salah satu sumber materi.
const BK_TUJUAN = [['pesan', 'Dapat chat / WA', 'Orang langsung mengirim pesan untuk pesan kue', 'Paling hemat per hasil di riwayat iklan kita'], ['kunjungan', 'Datang ke outlet', 'Orang membuka rute & profil outlet', ''], ['jangkauan', 'Dikenal banyak orang', 'Dilihat sebanyak mungkin orang di sekitar outlet', 'Biaya per klik jauh lebih mahal']];
const BK_CTA = ['Kirim pesan', 'Pesan sekarang', 'Selengkapnya', 'Petunjuk arah', 'Hubungi kami'];
let BK = null, BKF = null, bkMsg = '';
const todayWIB = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
const bkDef = () => ({ step: 1, src: 'ig', post: '', teks: '', judul: '', cta: 'Kirim pesan', tujuan: 'pesan', areas: [], outlets: [], pilihOutlet: false, detail: false, radius: Math.min(15, ATUR.iklanRadius), u1: 18, u2: 45, gender: 'semua', platform: 'ig', harian: Math.min(100000, ATUR.iklanHarianMaks), hari: ATUR.iklanDurasi, mulai: addDays(todayWIB(), 1) });
function bkInit() {
  if (BK) return BK;
  BK = bkDef();
  try { const x = JSON.parse(localStorage.getItem('mk-iklan-draf') || 'null'); if (x && canBuat()) Object.assign(BK, x, { src: 'ig', step: 1, detail: false }); } catch {}
  try { const a = JSON.parse(localStorage.getItem('mk-iklan-ai') || 'null'); if (a?.res && !S.bzAI) S.bzAI = a; } catch {}
  return BK;
}
async function bkFile(f) {
  if (BKF?.url) URL.revokeObjectURL(BKF.url);
  const vid = /^video\//.test(f.type), img = /^image\/(jpeg|png|webp)/.test(f.type), warn = [], bad = [];
  if (!vid && !img) bad.push('Format belum didukung. Pakai video MP4/MOV atau gambar JPG/PNG.');
  if (vid && !/mp4|quicktime/.test(f.type)) warn.push('Format video sebaiknya MP4 atau MOV.');
  const lim = vid ? 500 : 30; if (f.size > lim * 1048576) bad.push(`Ukuran ${(f.size / 1048576).toFixed(0)} MB melebihi batas ${lim} MB.`);
  const url = URL.createObjectURL(f); let w = 0, h = 0, dur = 0;
  try {
    if (vid) { const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true; v.src = url; await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = no; setTimeout(no, 15000); }); w = v.videoWidth; h = v.videoHeight; dur = v.duration; }
    else if (img) { const im = new Image(); im.src = url; await im.decode(); w = im.naturalWidth; h = im.naturalHeight; }
  } catch { if (!bad.length) warn.push('Ukuran atau durasi tidak terbaca di perangkat ini.'); }
  const r = w && h ? w / h : 0, fit = !r ? '' : Math.abs(r - 9 / 16) < .03 ? '9:16 · pas untuk Reels & Story' : Math.abs(r - .8) < .03 ? '4:5 · pas untuk Feed' : Math.abs(r - 1) < .03 ? '1:1 · pas untuk Feed' : '';
  if (r && !fit) warn.push(`Rasio ${w}×${h} tidak standar — Meta akan memotongnya. Sarannya 9:16 (Reels/Story) atau 4:5 (Feed).`);
  if (vid && dur) { if (dur > 60) warn.push(`Durasi ${Math.round(dur)} detik — iklan paling efektif 15–30 detik.`); else if (dur < 3) warn.push('Video kurang dari 3 detik.'); }
  if (img && w && w < 600) warn.push('Resolusi rendah (lebar < 600 px), bisa terlihat buram.');
  BKF = { url, vid, name: f.name, size: f.size, w, h, dur, fit, warn, bad, file: f };
}
function bkMedia() {
  const b = BK, post = b.src === 'ig' ? (D.ig?.posts || []).find(p => p.url === b.post) : null;
  if (b.src === 'file' && BKF && !BKF.bad.length) return BKF.vid ? `<video src="${BKF.url}" muted loop playsinline autoplay></video>` : `<img src="${BKF.url}" alt="">`;
  if (post?.img) return `<img src="${esc(post.img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">`;
  return `<div class="bk-ph"><svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m10 9.5 4.5 2.5-4.5 2.5z"/></svg>Pilih materi iklan</div>`;
}
function bkCapTxt() { const b = BK, post = b.src === 'ig' ? (D.ig?.posts || []).find(p => p.url === b.post) : null, t = b.teks || post?.cap || 'Teks iklan tampil di sini.'; return `<b>omaopacakery_jateng</b> ${esc(t.slice(0, 200))}${t.length > 200 ? '… <i>selengkapnya</i>' : ''}`; }
// Alur iklan (owner 16 Des): staf menyusun → (opsional) tanya AI di Cek & kirim → ajukan → Manajer/Master memutuskan di Approval
// (boleh tanya AI lagi, melihat analisa staf) → staf dapat kabar di Pengajuan. Cukup SALAH SATU penyetuju.
const isPenyetuju = () => !!ME && (ME.master || ME.jenis?.id === 'manajer');
const canBuat = () => !!ME && (isPenyetuju() || !!ME.jenis?.draf);
const aiJatah = () => isPenyetuju() ? ATUR.aiManajerMaks : ATUR.aiStafMaks;
// Rekomendasi dari data: dihitung dari riwayat iklan (skor winning) & postingan IG — tanpa biaya.
const BK_OBJ = { pesan: o => /ENGAGEMENT|MESSAGE/.test(o || ''), kunjungan: o => /TRAFFIC|LINK_CLICKS/.test(o || ''), jangkauan: o => isAware(o) };
function bkSaran() {
  if (D.cache.bksaran) return D.cache.bksaran;
  const H = adRef().H.map(adScore), L = [], avg = g => g.length ? sum(g.map(x => x.score)) / g.length : 0, sk = v => Math.round(v * 100);
  const grp = g => { const sp = sum(g.map(x => x.t[0])), l = sum(g.map(x => x.t[3])); return { n: g.length, sc: avg(g), cpc: l ? sp / l : null }; };
  // Tujuan iklan
  const tj = BK_TUJUAN.map(([v, t]) => ({ v, t, ...grp(H.filter(x => BK_OBJ[v](x.a.obj))) })).filter(x => x.n >= 3).sort((a, b) => b.sc - a.sc);
  if (tj.length >= 2) { const b = tj[0], w = tj.at(-1);
    L.push({ tag: 'Tujuan', ic: '◎', t: `Pilih tujuan "${b.t}"`, d: `Paling sering winning di antara ${b.n} iklan kita${b.cpc ? `, rata-rata ${rpFull(Math.round(b.cpc))} per klik` : ''}.`, x: `Skor ${sk(b.sc)} · terendah "${w.t}" skor ${sk(w.sc)}`, act: ['tujuan', b.v, 'Pakai tujuan ini'] }); }
  // Materi: postingan organik terbaik 60 hari terakhir yang belum pernah diiklankan
  if (D.ig) { const used = new Set((D.m.ads?.ads || []).map(a => (a.ig || '').replace(/\/$/, ''))), lim = addDays(D.until, -60);
    const top = postScores().filter(x => x.p.d >= lim && x.p.img && !used.has(x.p.url.replace(/\/$/, ''))).sort((a, b) => b.score - a.score)[0];
    if (top) L.push({ tag: 'Materi', img: top.p.img, t: `Iklankan postingan ${dLabelY(top.p.d)}`, d: 'Postingan organik terbaik 60 hari terakhir dan belum pernah diiklankan.', x: `${fmt(top.p.reach)} jangkauan · ER ${pc1(top.er)} · skor ${sk(top.score)}`, act: ['post', top.p.url, 'Pakai postingan ini'] }); }
  // Budget dari iklan winning (skor ≥ 70)
  const win = H.filter(x => x.score >= .7).map(x => x.t[0]).sort((a, b) => a - b);
  if (win.length >= 3) { const med = win[Math.floor(win.length / 2)], per = Math.max(20000, Math.min(ATUR.iklanHarianMaks, Math.round(med / 7 / 10000) * 10000));
    L.push({ tag: 'Budget', ic: 'Rp', t: `${rpFull(per)}/hari selama 7 hari`, d: 'Setara belanja iklan kita yang winning — cukup untuk dapat hasil tanpa boros.', x: `Median ${rpFull(med)} per iklan · ${win.length} iklan winning`, act: ['budget', per, 'Pakai budget ini'] }); }
  // Ciri teks
  const NA = H.filter(x => !isAware(x.a.obj));
  for (const [k, name] of AD_TRAITS) { const y = NA.filter(x => x.tr.includes(k)), n = NA.filter(x => !x.tr.includes(k)); if (y.length < 3 || n.length < 3) continue; const dy = avg(y) - avg(n), nm = traitName(AD_TRAITS, k).toLowerCase();
    if (Math.abs(dy) >= .08) L.push({ tag: 'Teks', ic: dy > 0 ? '✓' : '✕', bad: dy < 0, k, t: dy > 0 ? `Pakai: ${nm}` : `Hindari: ${nm}`, d: dy > 0 ? 'Iklan dengan ciri ini lebih sering winning.' : 'Iklan dengan ciri ini cenderung kalah.', x: `Skor ${sk(avg(y))} dengan ciri ini vs ${sk(avg(n))} tanpa · ${y.length} iklan` }); }
  // Format
  const vid = NA.filter(x => x.a.type === 'video'), img = NA.filter(x => x.a.type !== 'video');
  if (vid.length >= 3 && img.length >= 3) { const sv = avg(vid), si = avg(img), d = sk(si - sv);
    L.push({ tag: 'Format', ic: '▶', t: Math.abs(d) < 5 ? 'Video atau gambar sama kuat' : `${d > 0 ? 'Gambar/poster' : 'Video'} lebih sering winning`, d: Math.abs(d) < 5 ? 'Pilih format yang materinya paling menarik.' : `Utamakan ${d > 0 ? 'gambar/poster' : 'video'} bila ada pilihan.`, x: `Gambar skor ${sk(si)} (${img.length}) · video skor ${sk(sv)} (${vid.length}), di luar iklan Awareness` }); }
  return (D.cache.bksaran = L);
}
function bkSaranCard() {
  if (!canBuat()) return '';
  const L = bkSaran(), M = canBuat(), b = BK, open = S.bzSaran === true, txt = (b.teks || '') + ' ' + ((D.ig?.posts || []).find(p => p.url === b.post)?.cap || '');
  const warn = L.filter(r => r.bad && AD_TRAITS.find(t => t[0] === r.k)?.[2].test(txt)), ai = S.bzAI?.res;
  return `<section class="mk-card bz-saran${open ? '' : ' shut'}"><button type="button" class="bz-sh" data-bksaran aria-expanded="${open}"><span class="bz-sh-ic">✦</span><span><b>Rekomendasi dari data</b><small>${open ? 'Dihitung dari riwayat iklan & postingan IG kita — gratis' : `${L.length} saran dari riwayat iklan & IG${warn.length ? ' · ada peringatan teks' : ''}`}</small></span><i>${open ? 'Tutup' : 'Lihat'}</i></button>
    ${open ? `${warn.length ? `<p class="bz-warn">! Teks iklan Anda mengandung ciri yang cenderung kalah: ${warn.map(r => esc(r.t.replace('Hindari: ', ''))).join(', ')}.</p>` : ''}
    <ul class="bz-recs">${L.map(r => `<li class="${r.bad ? 'bad' : ''}">${r.img ? `<img src="${esc(r.img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : `<i>${r.ic}</i>`}<div><em>${esc(r.tag)}</em><b>${esc(r.t)}</b><span>${esc(r.d)}</span><small>${esc(r.x)}</small>${r.act && M ? `<button type="button" class="bz-apply" data-bkapply="${esc(r.act[0])}" data-v="${esc(String(r.act[1]))}">${esc(r.act[2])}</button>` : ''}</div></li>`).join('') || '<li><div><span>Belum cukup riwayat iklan untuk memberi saran.</span></div></li>'}</ul>` : ''}</section>`;
}
// Persetujuan iklan (owner 16 Des): cukup SALAH SATU — Manajer Marketing atau Master. Notif = angka di tab Buat iklan + pemberitahuan sekali per sesi.
// Data yang dikirim ke Claude: ringkasan riwayat iklan (60 iklan belanja terbesar), 15 postingan IG terbaik 90 hari,
// saran dari data, batas budget, dan draf. Tanpa data penjualan.
const r0 = v => isFinite(v) ? Math.round(v) : null, r3 = v => isFinite(v) ? Math.round(v * 1000) / 1000 : null;
function bkDraf() {
  const b = BK, post = (D.ig?.posts || []).find(p => p.url === b.post), loc = Object.fromEntries(bkLocs().map(l => [l.id, l]));
  return { materi: b.src === 'ig' ? (post ? { jenis: 'postingan IG', tipe: post.t, tanggal: post.d, caption: (post.cap || '').slice(0, 600), jangkauan: post.reach, er: r3(inter(post) / Math.max(1, post.reach)) } : null)
      : (BKF ? { jenis: BKF.vid ? 'video baru' : 'gambar baru', durasi_detik: BKF.dur || null, rasio: BKF.w && BKF.h ? `${BKF.w}x${BKF.h}` : null } : null),
    teks: b.teks.trim(), judul: b.judul, tombol: b.cta, tujuan: BK_TUJUAN.find(t => t[0] === b.tujuan)?.[1],
    sasaran: { outlet: bkTarget().map(id => loc[id] ? `${loc[id].short} (${AREA_NM[loc[id].area] || 'area ?'})` : id), area: b.pilihOutlet ? [] : b.areas.map(a => AREA_NM[a]), radius_km: b.radius, usia: [b.u1, b.u2], gender: b.gender || 'semua', penempatan: b.platform === 'igfb' ? 'Instagram + Facebook' : 'Instagram saja' },
    budget_harian: b.harian, hari: b.hari, mulai: b.mulai };
}
function bkKonteks(draf = bkDraf(), extra = {}) {
  const H = adRef().H.map(adScore).slice().sort((a, b) => b.t[0] - a.t[0]).slice(0, 60);
  const ads = H.map(x => { const m = Object.keys(x.a.mo || {}).sort(); return { nama: (x.a.title || x.a.name || '').slice(0, 80), teks: (x.a.body || '').replace(/\s+/g, ' ').slice(0, 160), tujuan: x.a.obj, tipe: x.a.type || '',
    bulan: m.length ? `${m[0]}..${m.at(-1)}` : '', belanja: r0(x.t[0]), tayang: x.t[1], klik: x.t[3], chat: x.t[5], ctr: r3(x.ctr * 100), rp_klik: r0(x.cpc), cpm: r0(x.cpm), skor: Math.round(x.score * 100) }; });
  const lim = addDays(D.until, -90), posts = D.ig ? postScores().filter(x => x.p.d >= lim).sort((a, b) => b.score - a.score).slice(0, 15)
    .map(x => ({ tanggal: x.p.d, tipe: x.p.t, caption: (x.p.cap || '').replace(/\s+/g, ' ').slice(0, 160), jangkauan: x.p.reach, er: r3(x.er), skor: Math.round(x.score * 100) })) : [];
  return { hari_ini: todayWIB(), batas: { harian_maks: ATUR.iklanHarianMaks, bulanan_maks: ATUR.iklanBulananMaks }, outlet_buka: bkLocs().length,
    saran_dari_data: bkSaran().map(r => `${r.t}: ${r.d} (${r.x})`), riwayat_iklan_12_bulan: ads, postingan_ig_terbaik_90_hari: posts, draf, ...extra };
}
const bkKey = () => JSON.stringify([bkDraf(), BK.src === 'file' ? BKF?.name || '' : '']);
// Gambar materi untuk dilihat AI (owner 16 Des): foto IG → URL (server yang mengambil); file gambar → JPEG kecil;
// video (file baru atau reel IG) → maks. 6 bingkai berurutan diambil di peramban (Claude tidak bisa memutar video/suara).
// Gagal = analisa tetap jalan dari caption & angka. Hasil berupa daftar [{url}|{data, t}].
const GB_CACHE = new Map();
async function bkBingkai(src, cors) {
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; if (cors) v.crossOrigin = 'anonymous'; v.src = src;
  const tunggu = (ev, t = 20000) => new Promise((ok, no) => { v.addEventListener(ev, ok, { once: true }); v.addEventListener('error', no, { once: true }); setTimeout(() => no(new Error('waktu habis')), t); });
  await tunggu('loadeddata');
  // Jumlah bingkai ikut durasi (owner 16 Des): ≤15 dtk 6 · ≤30 dtk 8 · ≤60 dtk 10 · >60 dtk 12.
  // Pembuka/hook dirapatkan (0,5 · 1,5 · 3 dtk), sisanya merata sampai akhir. Bingkai >8 sedikit dikecilkan
  // supaya semuanya tetap muat disimpan untuk manajer (dokumen Firestore maks. 1 MB).
  const dur = v.duration && isFinite(v.duration) ? v.duration : 0, n = dur <= 15 ? 6 : dur <= 30 ? 8 : dur <= 60 ? 10 : 12;
  const k = Math.min(1, (n > 8 ? 640 : 768) / Math.max(v.videoWidth, v.videoHeight)), q = n > 8 ? .72 : .78, akhir = Math.max(0, dur - .2);
  const hook = [.5, 1.5, 3].filter(t => t < akhir), m = n - hook.length;
  const ts = dur <= 1 ? [dur / 2] : [...new Set([...hook, ...Array.from({ length: m }, (_, i) => 3 + (akhir - 3) * (i + 1) / m)].map(t => Math.min(t, akhir)).filter(t => t > 0).map(t => Math.round(t * 10) / 10))].slice(0, 12);
  const out = [];
  for (const t of ts) { v.currentTime = t; await tunggu('seeked'); const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); out.push({ data: c.toDataURL('image/jpeg', q), t }); aipPrep('bk', 'Mengambil bingkai video', out.length, ts.length); }
  v.removeAttribute('src'); v.load();
  return out;
}
async function bkGambar() {
  const b = BK;
  if (b.src === 'ig') { const post = (D.ig?.posts || []).find(p => p.url === b.post); if (!post) return null;
    if (post.vid) { if (!GB_CACHE.has(post.url)) { let src = ''; try { aipPrep('bk', 'Mengunduh video Reel'); src = await VID(post.vid); GB_CACHE.set(post.url, await bkBingkai(src, false)); } catch (e) { console.warn('bingkai reel', e?.message); GB_CACHE.set(post.url, null); } finally { if (src) URL.revokeObjectURL(src); } }
      const f = GB_CACHE.get(post.url); if (f?.length) return f; }
    return post.img ? [{ url: post.img }] : null; }
  if (!BKF?.url || BKF.bad?.length) return null;
  if (BKF.gb) return BKF.gb;
  try {
    if (BKF.vid) BKF.gb = await bkBingkai(BKF.url, false);
    else { aipPrep('bk', 'Menyiapkan gambar'); const im = new Image(); im.src = BKF.url; await im.decode(); const k = Math.min(1, 1024 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); BKF.gb = [{ data: c.toDataURL('image/jpeg', .82) }]; }
    return BKF.gb;
  } catch { return null; }
}
const BAG = { materi: 1, teks: 1, tujuan: 2, sasaran: 2, budget: 2, jadwal: 2 };
const KEP = { layak: ['Layak', 'good'], 'layak dengan catatan': ['Layak dengan catatan', 'mid'], 'perlu diperbaiki': ['Perlu diperbaiki', 'bad'] };
const errMsg = (e, d) => e?.message?.replace(/^.*?: /, '') || d;
const tglJam = v => v ? new Date(v).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
// Hasil analisa AI (dipakai di Cek & kirim, Pengajuan, Approval). o.edit = tombol terapkan ke draf; o.step = tautan "ubah".
// Nama merek selalu "Oma Opa" (owner 16 Des) — analisa lama yang menulis "OmaOpa" ikut dirapikan saat ditampilkan.
const merek = t => String(t).replace(/(?<![@\w./])oma[\s-]?opa[\s-]?cakery(?!\w|\.(?:fun|com|id)\b)/gi, 'Oma Opa Cakery').replace(/(?<![@\w./])oma[\s-]?opa(?!\w|\.(?:fun|com|id)\b)/gi, 'Oma Opa');
const merekDalam = v => typeof v === 'string' ? merek(v) : Array.isArray(v) ? v.map(merekDalam) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'meta' ? x : merekDalam(x)])) : v;
function aiRes(r, o = {}) {
  if (!r) return ''; r = merekDalam(r);
  const tone = r.skor >= 70 ? 'good' : r.skor >= 45 ? 'mid' : 'bad', li = a => a.map(x => `<li>${esc(x)}</li>`).join(''), kp = KEP[r.keputusan];
  return `<div class="bz-air">${o.stale ? '<p class="bz-stale">Draf sudah berubah sejak analisa ini — tekan Tanya AI lagi untuk menilai versi terbaru.</p>' : ''}
    <div class="bz-air-top"><div class="bz-score ${tone}"><b>${esc(r.skor)}</b><small>peluang winning</small></div><div>${kp ? `<span class="mk-chip ${kp[1]}">${kp[0]}</span>` : ''}<p>${esc(r.ringkasan)}</p></div></div>
    <div class="bz-air-cols">${r.kekuatan?.length ? `<div><h4>Sudah bagus</h4><ul class="ok">${li(r.kekuatan)}</ul></div>` : ''}${r.risiko?.length ? `<div><h4>Perlu diwaspadai</h4><ul class="no">${li(r.risiko)}</ul></div>` : ''}</div>
    ${r.saran?.length ? `<h4>Saran</h4><ol class="bz-air-s">${r.saran.map(x => `<li><b>${esc(x.judul)}</b><span>${esc(x.alasan)}</span>${o.step && BAG[x.bagian] ? `<button type="button" class="bz-link" data-bkstep="${BAG[x.bagian]}">ubah ${esc(x.bagian)}</button>` : ''}</li>`).join('')}</ol>` : ''}
    ${r.budget?.harian ? `<div class="bz-air-b"><b>Budget saran: ${rpFull(r.budget.harian)}/hari · ${esc(r.budget.hari)} hari</b><span>${esc(r.budget.alasan)}</span>${o.edit ? `<button type="button" class="bz-apply" data-bkapply="budget" data-v="${esc(r.budget.harian)}" data-h="${esc(r.budget.hari)}">Pakai budget ini</button>` : ''}</div>` : ''}
    ${r.teks_alternatif?.trim() ? `<div class="bz-air-t"><h4>Usulan teks iklan</h4><p>${esc(r.teks_alternatif)}</p>${o.edit ? `<button type="button" class="bz-apply" data-bkapply="teks">Pakai teks ini</button>` : ''}</div>` : ''}
    <small class="bz-air-m">${esc(r.meta?.oleh || '')} · ${r.meta?.pada ? tglJam(r.meta.pada) : ''} · ${r.meta?.gambar > 1 ? `${r.meta.gambar} bingkai video dicek · ` : r.meta?.gambar ? 'gambar ikut dicek · ' : r.meta?.gambar === 0 || r.meta?.gambar === false ? 'tanpa gambar · ' : ''}${r.meta?.dariSimpanan ? 'dari simpanan, tanpa biaya' : `biaya ±${rpFull(r.meta?.rp || 0)}`}${o.sisa && r.meta?.sisa != null ? ` · sisa jatah Anda ${r.meta.sisa}× hari ini` : ''}</small></div>`;
}
// Progres analisa AI (owner 16 Des): tahap + bilah + detik berjalan. Menyiapkan materi = progres nyata (bingkai n/N);
// tahap di server diperkirakan dari waktu (satu permintaan, server tidak melapor), dan ditulis jujur sebagai perkiraan.
const AIP = {};   // key ('bk' | 'ik:<id>') → { t0, prep: {l, n, N} | null, srv: ms | 0, gb }
let aipTimer = 0;
const AIP_ST = [['prep', 'Menyiapkan materi'], ['kirim', 'Mengirim draf ke Claude'], ['baca', 'Membaca riwayat iklan & postingan IG'], ['visual', 'Menilai gambar, video & tata letak'], ['saran', 'Menyusun skor & saran']];
function aipStart(k, gb, prep = true) { AIP[k] = { t0: Date.now(), prep: prep ? { l: 'Menyiapkan materi' } : null, srv: prep ? 0 : Date.now(), gb }; if (!aipTimer) aipTimer = setInterval(aipTick, 200); }
function aipPrep(k, l, n, N) { const a = AIP[k]; if (a) a.prep = { l, n, N }; aipTick(); }
function aipSrv(k, gb) { const a = AIP[k]; if (a) { a.srv = Date.now(); a.gb = gb; } aipTick(); }
function aipEnd(k) { delete AIP[k]; if (!Object.keys(AIP).length) { clearInterval(aipTimer); aipTimer = 0; } }
// Analisa AI iklan berjalan (tab Analisa AI): lebih lama dari cek draf, bertambah sesuai jumlah iklan.
const AIP_JL = [['kirim', 'Menyiapkan data iklan'], ['tarik', 'Menarik data Meta saat ini'], ['nilai', 'Menilai retensi, biaya & hasil'], ['saran', 'Menyusun keputusan & saran']];
const aipWaktu = s => `${s.el < 60 ? '' : Math.floor(s.el / 60) + ' mnt '}${s.el % 60} dtk · ${Math.floor(s.pc)}%`;
function aipState(a) {
  const now = Date.now(), el = Math.floor((now - a.t0) / 1000);
  if (a.berjalan) { const t = (now - a.t0) / 1000, pc = 3 + 94 * (1 - Math.exp(-t / (38 + 1.2 * a.n))), st = t < 2.5 ? 'kirim' : t < 12 ? 'tarik' : pc < 72 ? 'nilai' : 'saran';
    return { st, pc, l: t > 200 ? 'Masih berjalan, sedikit lebih lama dari biasanya' : AIP_JL.find(x => x[0] === st)[1], el }; }
  if (!a.srv) { const r = a.prep?.N ? a.prep.n / a.prep.N : 1 - Math.exp(-(now - a.t0) / 2500); return { st: 'prep', pc: 2 + 16 * r, l: a.prep?.N ? `${a.prep.l} ${a.prep.n}/${a.prep.N}` : a.prep?.l || 'Menyiapkan materi', el }; }
  const t = (now - a.srv) / 1000, pc = 18 + 79 * (1 - Math.exp(-t / (a.gb ? 30 : 18)));
  const st = t < 2 ? 'kirim' : pc < 55 ? 'baca' : a.gb && pc < 82 ? 'visual' : 'saran';
  return { st, pc, l: AIP_ST.find(x => x[0] === st)[1], el };
}
function aipHtml(k) {
  const a = AIP[k]; if (!a) return '';
  const s = aipState(a), steps = AIP_ST.filter(x => (x[0] !== 'prep' || a.prep) && (x[0] !== 'visual' || a.gb !== false)), i = steps.findIndex(x => x[0] === s.st);
  return `<div class="aip" data-aip="${esc(k)}" role="status" aria-live="polite"><div class="aip-top"><span class="aip-orb"><i></i></span><b data-aip-l>${esc(s.l)}…</b><span class="aip-t" data-aip-t>${aipWaktu(s)}</span></div>
    <div class="aip-bar"><i data-aip-b style="width:${s.pc.toFixed(1)}%"></i></div>
    <ol class="aip-st">${steps.map((x, j) => `<li data-aip-s="${x[0]}" class="${j < i ? 'ok' : j === i ? 'on' : ''}"><i></i>${x[1]}</li>`).join('')}</ol>
    <small class="aip-n">Biasanya 20–60 detik${a.gb ? ', video bisa lebih lama' : ''}. Tahap di server diperkirakan dari waktu berjalan.</small></div>`;
}
function aipTick() {
  for (const box of document.querySelectorAll('[data-aip]')) {
    const a = AIP[box.dataset.aip]; if (!a) continue; const s = aipState(a);
    const lb = box.querySelector('[data-aip-l]'); if (lb.textContent !== s.l + '…') lb.textContent = s.l + '…'; box.querySelector('[data-aip-t]').textContent = aipWaktu(s); box.querySelector('[data-aip-b]').style.width = s.pc.toFixed(1) + '%';
    const li = [...box.querySelectorAll('[data-aip-s]')], i = li.findIndex(x => x.dataset.aipS === s.st); li.forEach((x, j) => { x.className = j < i ? 'ok' : j === i ? 'on' : ''; });
  }
}
// Tanya AI di langkah Cek & kirim (pengaju)
function bkAIBox() {
  const A = S.bzAI || {}, j = aiJatah(), r = A.res, stale = r && A.key !== bkKey();
  return `<div class="bz-aiw"><div class="bz-ai"><span><b>Tanya pendapat AI</b> · Claude menilai draf ini — termasuk gambar atau bingkai videonya — dari riwayat iklan & IG kita sebelum diajukan. ${j > 0 ? `Jatah Anda ${j}×/hari.` : 'Dimatikan di Pengaturan.'}</span>
    <button type="button" class="bz-aibtn" data-bkai${j <= 0 || A.busy ? ' disabled' : ''}>${A.busy ? '<i class="bz-spin"></i>Menganalisa…' : r ? 'Tanya AI lagi' : 'Tanya AI'}</button></div>
    ${A.busy ? aipHtml('bk') : A.err ? `<p class="bz-warn">${esc(A.err)}</p>` : aiRes(r, { edit: true, step: true, stale, sisa: true })}</div>`;
}
async function bkMintaAI(el, ulang) {
  const key = bkKey(); S.bzAI = { ...(S.bzAI || {}), busy: true, err: '' }; aipStart('bk', true); vBuat(el);
  try { const gambar = await bkGambar(); aipSrv('bk', !!gambar?.length); const res = await CALL('mkAnalisaIklan', { konteks: bkKonteks(), gambar, ulang: !!ulang }); S.bzAI = { key, res }; if (!res.meta?.dariSimpanan) BIAYA = null;
    try { localStorage.setItem('mk-iklan-ai', JSON.stringify(S.bzAI)); } catch {} }
  catch (e) { S.bzAI = { ...(S.bzAI || {}), busy: false, err: errMsg(e, 'Analisa AI gagal, coba lagi.') }; }
  aipEnd('bk');
  if (S.tab === 'buat') vBuat(el);
}
// ---- Pengajuan & Approval
let IK = { n: 0, kabar: [], approval: null, milik: null, msg: '', busy: '', tolak: '', open: '', ai: {} }, ikToastN = 0;
const ikShown = new Set((() => { try { return JSON.parse(sessionStorage.getItem('mk-ik-kabar') || '[]'); } catch { return []; } })());
function ikToast(title, sub, go) {
  document.querySelector('.mk-toast')?.remove();
  const t = document.createElement('button'); t.type = 'button'; t.className = 'mk-toast'; t.dataset.tab = 'buat';
  t.innerHTML = `<b>${esc(title)}</b><span>${esc(sub)}</span>`; document.body.append(t);
  t.addEventListener('click', () => { S.bzSub = go; setTimeout(() => t.remove(), 0); }, { capture: true }); setTimeout(() => t.remove(), 30000);
}
function ikBadge() {
  const btn = $('.mk-tabs [data-tab=buat]'); if (!btn) return; let bd = btn.querySelector('#mk-buat-badge'); if (!bd) { bd = document.createElement('b'); bd.id = 'mk-buat-badge'; btn.append(bd); }
  const n = (isPenyetuju() ? IK.n : 0) + IK.kabar.length; bd.hidden = !n; bd.textContent = n;
  btn.title = [isPenyetuju() && IK.n ? `${IK.n} iklan menunggu persetujuan` : '', IK.kabar.length ? `${IK.kabar.length} kabar pengajuan` : ''].filter(Boolean).join(' · ') || 'Buat iklan Meta';
  document.querySelectorAll('[data-bzsub-n]').forEach(x => { const v = x.dataset.bzsubN === 'approval' ? IK.n : IK.kabar.length; x.hidden = !v; x.textContent = v; });
}
async function ikHitung() {
  if (!canBuat()) return;
  let r; try { r = await CALL('mkIklan', { aksi: 'hitung' }); } catch { return; }
  const naik = (r.n || 0) > IK.n; IK.n = r.n || 0; IK.kabar = r.kabar || []; IK.bel = r.bel || 0; ikBadge(); belBadge();
  const baru = IK.kabar.filter(k => !ikShown.has(k.id));
  if (baru.length) { const k = baru[0]; baru.forEach(x => ikShown.add(x.id)); try { sessionStorage.setItem('mk-ik-kabar', JSON.stringify([...ikShown])); } catch {}
    ikToast(baru.length > 1 ? `${baru.length} pengajuan iklan Anda sudah diputuskan` : `Iklan Anda ${k.status === 'disetujui' ? 'disetujui' : 'ditolak'} oleh ${k.oleh}`, k.judul ? `"${k.judul.slice(0, 60)}" — ketuk untuk melihat.` : 'Ketuk untuk melihat di Pengajuan.', 'pengajuan'); }
  else if (isPenyetuju() && IK.n && IK.n !== ikToastN) { ikToastN = IK.n; ikToast(`${IK.n} iklan menunggu persetujuan`, 'Ketuk untuk membuka Approval — cukup disetujui Anda atau ' + (ME?.master ? 'Manajer Marketing.' : 'Master.'), 'approval'); }
  if (S.tab === 'buat' && (naik || baru.length)) ikDaftar($('#mk-view'));
}
async function ikDaftar(el) {
  try { const r = await CALL('mkIklan', { aksi: 'daftar' }); IK.approval = r.approval; IK.milik = r.milik || []; if (IK.approval) IK.n = IK.approval.filter(x => x.status === 'menunggu').length; IK.msg = ''; }
  catch (e) { IK.milik = IK.milik || []; IK.approval = IK.approval || (isPenyetuju() ? [] : null); IK.msg = errMsg(e, 'Daftar pengajuan gagal dimuat.'); }
  ikBadge(); if (el && S.tab === 'buat') vBuat(el);
  // Dibuka dari Iklan aktif (baris "belum tayang"): gulir ke pengajuan yang dimaksud.
  if (IK.gulir && S.tab === 'buat') { const it = document.querySelector('.ik-it.on'); IK.gulir = ''; if (it) scrollTo({ top: it.getBoundingClientRect().top + scrollY - 80 }); }
}
function mgrInit() { if (!canBuat() || mgrInit.done) return; mgrInit.done = true; belInit(); ikHitung(); setInterval(() => { if (!document.hidden) ikHitung(); }, 3 * 60e3); }
// ---- Lonceng notifikasi (owner 16 Des): pengajuan masuk / disetujui / ditolak / ditarik, lengkap siapa & kapan ----
const BEL = { open: false, list: null, msg: '' };
const BEL_IKON = { ajukan: ['↑', 'aju'], disetujui: ['✓', 'ok'], ditolak: ['✕', 'no'], dibatalkan: ['↩', 'off'] };
function belInit() {
  const box = $('#mk-user'), atur = box?.querySelector('[data-tab=atur]'); if (!box || $('#mk-bell')) return;
  const b = document.createElement('button'); b.type = 'button'; b.className = 'mk-hbtn mk-bell'; b.id = 'mk-bell'; b.setAttribute('aria-label', 'Notifikasi'); b.setAttribute('aria-expanded', 'false');
  b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/></svg><b id="mk-bell-n" hidden></b>';
  box.insertBefore(b, atur || box.querySelector('#mk-signout'));
  b.addEventListener('click', e => { e.stopPropagation(); BEL.open ? belTutup() : belBuka(); });
  document.addEventListener('click', e => { if (BEL.open && !e.target.closest('#mk-notif, #mk-bell')) belTutup(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && BEL.open) belTutup(); });
}
function belBadge() { const n = (IK.bel || 0) + (typeof akBaru === 'function' && LIVE.doc ? akBaru() : 0), x = $('#mk-bell-n'); if (!x) return; x.hidden = !n; x.textContent = n > 99 ? '99+' : n; $('#mk-bell').title = n ? `${n} notifikasi baru` : 'Notifikasi'; }
function belTutup() { if (BEL.open && LIVE.doc) { akTandaiLihat(); setTimeout(akBadges, 0); } BEL.open = false; $('#mk-notif')?.remove(); $('#mk-bell')?.setAttribute('aria-expanded', 'false'); }
async function belBuka() {
  BEL.open = true; $('#mk-bell').setAttribute('aria-expanded', 'true'); BEL.msg = ''; belGambar();
  try { const r = await CALL('mkIklan', { aksi: 'notif' }); BEL.list = r.list || []; IK.bel = 0; IK.kabar = []; belBadge(); ikBadge(); }
  catch (e) { BEL.msg = errMsg(e, 'Notifikasi gagal dimuat.'); }
  if (BEL.open) belGambar();
}
const belWaktu = v => { const d = new Date(v), m = Math.round((Date.now() - d) / 6e4), TZ = 'Asia/Jakarta', jam = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).replace(':', '.');
  const tglW = x => new Date(x.getTime() + 7 * 36e5).toISOString().slice(0, 10), sel = Math.round((new Date(tglW(new Date())) - new Date(tglW(d))) / 864e5);
  const tgl = sel === 0 ? 'Hari ini' : sel === 1 ? 'Kemarin' : d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short', timeZone: TZ, year: tglW(d).slice(0, 4) === tglW(new Date()).slice(0, 4) ? undefined : 'numeric' });
  const rel = m < 1 ? 'baru saja' : m < 60 ? `${m} menit lalu` : m < 1440 ? `${Math.round(m / 60)} jam lalu` : `${Math.round(m / 1440)} hari lalu`;
  return { full: `${tgl}, ${jam} WIB`, rel }; };
function belItem(x) {
  const [ik, cls] = BEL_IKON[x.jenis] || ['•', 'off'], w = belWaktu(x.pada), siapa = `<b>${esc(x.oleh || 'Seseorang')}</b>`;
  const dari = x.milikSaya ? 'iklan Anda' : `iklan dari <b>${esc(x.pengaju || '—')}</b>`;
  const kal = x.jenis === 'ajukan' ? `${siapa} mengajukan iklan baru` : x.jenis === 'disetujui' ? `${siapa} menyetujui ${dari}` : x.jenis === 'ditolak' ? `${siapa} menolak ${dari}` : `${siapa} menarik pengajuan${x.milikSaya ? ' Anda' : ''}`;
  const tunggu = x.jenis === 'ajukan' && x.status === 'menunggu' ? '<span class="mk-chip mid">menunggu keputusan</span>' : x.jenis === 'ajukan' && ST_NM[x.status] ? `<span class="mk-chip ${ST_NM[x.status][1]}">${ST_NM[x.status][0].toLowerCase()}</span>` : '';
  return `<button type="button" class="nt-it${x.baru ? ' baru' : ''}" data-notif="${esc(x.id)}" data-nsub="${x.milikSaya ? 'pengajuan' : 'approval'}">
    <span class="nt-ic ${cls}">${ik}</span><span class="nt-b"><span class="nt-k">${kal}</span>
    <span class="nt-j">“${esc((x.judul || 'Iklan tanpa teks').slice(0, 80))}”${x.harian ? ` · ${rpFull(x.harian)}/hari × ${x.hari} hari` : ''}</span>
    ${x.catatan ? `<span class="nt-c">Catatan: ${esc(x.catatan)}</span>` : ''}
    <span class="nt-w"><time datetime="${esc(x.pada)}">${esc(w.full)}</time> · ${esc(w.rel)}${tunggu ? ' ' + tunggu : ''}</span></span>${x.baru ? '<i class="nt-dot" aria-label="baru"></i>' : ''}</button>`;
}
function belGambar() {
  let p = $('#mk-notif'); if (!p) { p = document.createElement('div'); p.id = 'mk-notif'; p.className = 'mk-notif'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Notifikasi'); document.body.append(p);
    p.addEventListener('click', e => { const it = e.target.closest('[data-notif]'); if (!it) return; belTutup(); IK.open = it.dataset.notif; S.bzSub = isPenyetuju() ? it.dataset.nsub : 'pengajuan'; S.tab = 'buat'; IK.milik = null; render(); scrollTo(0, 0); }); }
  const AKN = akNotif(), akHtml = AKN.length ? `<p class="nt-sep">Iklan berjalan · analisa ${AK_JAM} jam</p>${AKN.slice(0, 12).map(akBelItem).join('')}<p class="nt-sep">Pengajuan iklan</p>` : '';
  const L = BEL.list, nb = (L || []).filter(x => x.baru).length + akBaru();
  p.innerHTML = `<div class="nt-h"><b>Notifikasi</b><span>${L ? (nb ? `${nb} baru` : 'semua sudah dibaca') : ''}</span><button type="button" class="nt-x" aria-label="Tutup">✕</button></div>
    <div class="nt-l">${akHtml}${BEL.msg ? `<p class="mk-empty">${esc(BEL.msg)}</p>` : !L ? '<p class="mk-empty">Memuat…</p>' : L.length ? L.map(belItem).join('') : `<p class="mk-empty">Belum ada notifikasi. ${isPenyetuju() ? 'Pengajuan iklan dari tim akan muncul di sini.' : 'Kabar disetujui atau ditolaknya iklan Anda akan muncul di sini.'}</p>`}</div>
    <p class="nt-f">${AKN.length ? 'Analisa iklan berjalan (diperbarui tiap jam) · ' : ''}Pengajuan & keputusan iklan 60 hari terakhir</p>`;
  p.querySelector('.nt-x').onclick = () => belTutup();
}
const ST_NM = { menunggu: ['Menunggu persetujuan', 'mid'], disetujui: ['Disetujui', 'good'], ditolak: ['Ditolak', 'bad'], dibatalkan: ['Ditarik', ''], diganti: ['Diperbaiki · diajukan ulang', ''] };
const aiMini = (r, who) => r ? `<span class="ik-ai ${r.skor >= 70 ? 'good' : r.skor >= 45 ? 'mid' : 'bad'}" title="Analisa AI ${who}">AI ${who} ${esc(r.skor)}</span>` : '';
function ikRows(r) {
  return `<dl class="ik-dl"><dt>Tujuan</dt><dd>${esc(r.tujuan || '—')}</dd><dt>Sasaran</dt><dd>${esc(r.target || '—')}${r.usia ? ` · usia ${esc(r.usia)}` : ''}</dd>
    <dt>Budget</dt><dd>${r.harian ? `${rpFull(r.harian)}/hari × ${esc(r.hari)} hari = <b>${rpFull(r.harian * r.hari)}</b>` : '—'}</dd><dt>Jadwal</dt><dd>${r.mulai ? `mulai ${dLabelY(r.mulai)}` : '—'}</dd>
    <dt>Materi</dt><dd>${esc(r.materi || '—')}${r.cta ? ` · tombol "${esc(r.cta)}"` : ''}</dd></dl>`;
}
// Status pemasangan di Meta (owner 16 Des): terpasang (dijeda/aktif) · gagal · belum.
function ikMeta(x, mode) {
  const m = x.meta || {}, P = isPenyetuju(), busy = IK.busy === 'm' + x.id;
  const am = m.iklan ? `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${(m.akun || '').replace('act_', '')}&selected_campaign_ids=${m.kampanye}` : '';
  if (m.status === 'terpasang') {
    const on = m.mode === 'ACTIVE';
    return `<div class="ik-meta ${on ? 'on' : 'pause'}"><b>${on ? '● Terpasang & aktif di Meta' : '❚❚ Terpasang di Meta · dijeda'}</b>
      <small>${on ? 'Tayang setelah lolos tinjauan Meta (biasanya &lt; 24 jam). Pantau di Iklan Meta › Iklan aktif.' : 'Sudah dibuat di akun iklan, belum tayang.'} ${m.pulih ? `Dipulihkan dari arsip ${tglJam(m.pulih.pada || m.pada)} sebagai kampanye baru${m.nama ? ' oleh ' + esc(m.nama) : ''} · ${m.harian ? `${rp(m.harian)}/hari × ${fmt(m.hari)} hari · ` : ''}total maks. ${rp(m.total || 0)}` : `Dipasang ${tglJam(m.pada)}${m.nama ? ' oleh ' + esc(m.nama) : ''}`}${m.ubah && !(m.pulih && String(m.ubah.pada || '') < String(m.pulih.pada || '')) ? ` · terakhir ${m.ubah.mode === 'ACTIVE' ? 'diaktifkan' : 'dijeda'} ${esc(m.ubah.oleh || '')} ${tglJam(m.ubah.pada)}` : ''}</small>
      <span class="ik-ma">${P ? `<button type="button" class="${on ? 'mk-quiet' : 'mk-btn ap-ok'}" data-ikmeta="${on ? 'jeda' : 'aktifkan'}" data-id="${x.id}"${busy ? ' disabled' : ''}>${busy ? 'Menyimpan…' : on ? 'Jeda iklan' : 'Aktifkan iklan'}</button>` : ''}${am ? `<a href="${am}" target="_blank" rel="noopener">Buka di Ads Manager ↗</a>` : ''}</span></div>`;
  }
  // Kampanye diarsipkan/dihapus di Ads Manager (owner 18 Des): Meta tidak mengizinkan diaktifkan lagi → tawarkan pasang ulang.
  if (m.status === 'diarsipkan' && !busy) return `<div class="ik-meta bad"><b>Kampanye diarsipkan di Meta</b>
      <small>${esc(m.pesan || 'Kampanye ini sudah diarsipkan di Meta, jadi tidak bisa diaktifkan lagi.')}${m.arsip?.berhenti ? ` Berhenti ${tglJam(m.arsip.berhenti)}.` : ''} Pasang ulang membuat kampanye baru dengan materi, sasaran & budget yang sama.</small>
      <span class="ik-ma">${P ? `<button type="button" class="mk-btn" data-ikmeta="pasang" data-ulang="1" data-id="${x.id}">Pasang ulang di Meta</button>` : ''}${am ? `<a href="${am}" target="_blank" rel="noopener">Lihat di Ads Manager ↗</a>` : ''}</span></div>`;
  const vid = (x.ringkas || {}).materi === 'Video baru';
  if (m.status === 'memasang' || busy) return `<div class="ik-meta wait"><b><i class="bz-spin"></i>${vid ? 'Mengirim video ke Meta…' : 'Sedang dipasang di Meta…'}</b><small>${vid ? 'Meta mengambil & memproses videonya, lalu kampanye, ad set, dan iklan dibuat. Biasanya 1–7 menit; halaman boleh dibiarkan terbuka.' : 'Membuat kampanye, ad set, dan iklan. Biasanya 10–30 detik.'}</small></div>`;
  if (m.status === 'memproses') return `<div class="ik-meta wait"><b>Meta masih memproses video</b><small>Videonya sudah sampai di Meta. Pemasangan dicoba lagi otomatis selama halaman ini terbuka, atau klik tombol di bawah beberapa menit lagi.</small>
    ${P ? `<span class="ik-ma"><button type="button" class="mk-btn" data-ikmeta="pasang" data-id="${x.id}">Lanjutkan pemasangan</button></span>` : ''}</div>`;
  const gagal = m.status === 'gagal';
  return `<div class="ik-meta ${gagal ? 'bad' : ''}"><b>${gagal ? 'Belum terpasang di Meta' : 'Belum dipasang di Meta'}</b>${gagal ? `<small>${esc(m.pesan || '')}</small>` : '<small>Iklan disetujui tapi belum dibuat di akun iklan.</small>'}
    ${P ? `<span class="ik-ma"><button type="button" class="mk-btn" data-ikmeta="pasang" data-id="${x.id}">${gagal ? 'Coba pasang lagi' : 'Pasang di Meta'}</button></span>` : ''}</div>`;
}
async function ikPasang(el, id, aksi = 'pasang') {
  IK.busy = 'm' + id; IK.msg = ''; vBuat(el);
  let lagi = false;
  try { const r = await CALL('mkPasang', { aksi, id }); if (r && r.ok === false) { IK.msg = r.pesan || 'Pemasangan gagal.'; lagi = !!r.proses; } }
  catch (e2) { IK.msg = errMsg(e2, 'Gagal menghubungi Meta.'); }
  IK.busy = '';
  // Video masih diproses Meta → coba lagi otomatis (maks. 3×) selama halaman ini masih terbuka.
  if (lagi) { IK.ulang = IK.ulang || {}; const n = IK.ulang[id] = (IK.ulang[id] || 0) + 1;
    if (n <= 3) setTimeout(() => { if (!IK.busy && document.body.contains(el)) ikPasang(el, id); }, DEV ? 3000 : 45000); }
  return ikDaftar(el);
}
// Materi pengajuan bisa diputar sebelum diputuskan (owner 21 Des). Elemen disimpan per pengajuan supaya video tidak
// terulang dari awal saat daftar digambar ulang (mis. ketika Tanya AI ditekan).
const IKM = {};
function ikMatIsi(box, id) {
  const m = IKM[id], r = m.r;
  const ig = r?.ig ? `<a href="${esc(r.ig)}" target="_blank" rel="noopener">Buka di Instagram ↗</a>` : '';
  if (m.err || !r) box.innerHTML = `<div class="ik-mv"><span>${esc(m.err || 'Materi gagal dimuat.')}</span><button type="button" class="mk-quiet" data-ikmatulang="${esc(id)}">Coba lagi</button></div>`;
  else if (r.jenis === 'video') {
    box.innerHTML = `<video controls playsinline preload="metadata" referrerpolicy="no-referrer"${r.poster ? ` poster="${esc(r.poster)}"` : ''} src="${esc(r.url)}${r.poster ? '' : '#t=0.1'}"></video>${ig ? `<small>${ig}</small>` : ''}`;
    // Tautan IG/Meta punya masa berlaku: muat ulang tautannya sekali bila gagal; format tak didukung → tawarkan buka di tab baru.
    // Video iPhone (HEVC): banyak browser hanya mengeluarkan suaranya (lebar gambar 0) → tunggu versi H.264 dari server (owner 23 Des).
    const v = box.querySelector('video'), hevc = r.siap === false;
    v.onloadedmetadata = () => { if (!v.videoWidth) ikMatTunggu(id); };
    v.onerror = () => { if (hevc) ikMatTunggu(id); else if (!m.ulang) { m.ulang = 1; ikMatMuat(id); } else ikMatGagal(id); };
    if (m.main) { m.main = false; v.play().catch(() => null); }
  } else if (r.jenis === 'gambar' && r.url) box.innerHTML = `<img src="${esc(r.url)}" alt="Materi iklan" referrerpolicy="no-referrer">${ig ? `<small>${ig}</small>` : ''}`;
  else box.innerHTML = `${r.poster ? `<img src="${esc(r.poster)}" alt="Materi iklan" referrerpolicy="no-referrer">` : ''}<small>${ig || 'File materinya sudah tidak tersimpan.'}</small>`;
}
const ikMatGagal = id => { const m = IKM[id], u = m.r?.asli || m.r?.url || ''; m.el.innerHTML = `<div class="ik-mv"><span>Video ini tidak bisa diputar di browser ini.</span>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">Buka videonya di tab baru ↗</a>` : ''}</div>`; };
function ikMatTunggu(id) {   // versi putar dibuat server ±1 menit setelah diunggah; dicek tiap 10 detik selama halaman masih menampilkannya
  const m = IKM[id]; if (m.r?.siap !== false || (m.cek = (m.cek || 0) + 1) > 30) return ikMatGagal(id);
  m.el.innerHTML = `<div class="ik-mv">${m.r.poster ? `<img src="${esc(m.r.poster)}" alt="">` : ''}<span class="ik-mt"><i class="bz-spin"></i>Menyiapkan video supaya bisa diputar di sini… biasanya ±1 menit.</span></div>`;
  setTimeout(() => { if (!document.contains(m.el)) { delete IKM[id]; return; }
    CALL('mkPasang', { aksi: 'materi', id }).then(r => { m.r = r; if (r.jenis === 'video' && r.siap === false) ikMatTunggu(id); else ikMatIsi(m.el, id); }).catch(() => ikMatTunggu(id)); }, DEV ? 2500 : 10000);
}
// Video iklan yang sudah tayang: dimuat baru saat tombol putar ditekan (kunci 'ad:<id iklan>').
const adMain = (id, foto, cls) => IKM['ad:' + id] ? `<div class="ik-mat ad-mat" data-ikmat="ad:${esc(id)}"></div>` : `<button type="button" class="ad-putar ${cls || ''}" data-adputar="${esc(id)}" aria-label="Putar video iklan">${foto}<i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg></i></button>`;
document.addEventListener('click', e => { const b = e.target.closest('[data-adputar]'); if (!b) return; e.stopPropagation(); e.preventDefault();
  const id = 'ad:' + b.dataset.adputar, box = ikMatBaru(id, 'ad-mat'); IKM[id].main = true; b.replaceWith(box); ikMatMuat(id); }, true);
document.addEventListener('click', e => { const mu = e.target.closest('.ad-mat [data-ikmatulang]'); if (!mu) return; e.stopPropagation(); const id = mu.dataset.ikmatulang; mu.disabled = true; mu.textContent = 'Memuat…'; IKM[id].main = true; ikMatMuat(id); }, true);
function ikMatBaru(id, cls) { const box = document.createElement('div'); box.className = 'ik-mat ' + (cls || ''); box.innerHTML = `<div class="ik-mv"><i class="bz-spin"></i><span>${cls ? 'Memuat video…' : 'Memuat materi iklan…'}</span></div>`; IKM[id] = { el: box }; return box; }
function ikMatMuat(id) {
  const m = IKM[id]; m.err = '';
  CALL('mkPasang', id.startsWith('ad:') ? { aksi: 'materiIklan', iklan: id.slice(3) } : { aksi: 'materi', id }).then(r => { m.r = r; }).catch(e => { m.err = errMsg(e, 'Materi gagal dimuat.'); }).finally(() => ikMatIsi(m.el, id));
}
function ikMatPasang(el) {
  for (const t of el.querySelectorAll('[data-ikmat]')) {
    const id = t.dataset.ikmat;
    if (!IKM[id]) { ikMatBaru(id); ikMatMuat(id); }
    t.replaceWith(IKM[id].el);
  }
}
function ikItem(x, mode) {
  const r = x.ringkas || {}, st = ST_NM[x.status] || [x.status, ''], wait = x.status === 'menunggu', busy = IK.busy === x.id, A = IK.ai[x.id] || {};
  const open = IK.open ? IK.open === x.id : mode === 'approval' && wait;
  const head = `<button type="button" class="ik-head" data-ikopen="${x.id}"><span class="ap-th">${r.img ? `<img src="${esc(r.img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : '<i>▶</i>'}</span>
    <span class="ik-hb"><b class="ik-t">${esc(r.judul || 'Iklan tanpa teks')}</b><span class="ik-chips"><span class="mk-chip ${st[1]}">${st[0]}</span>${aiMini(x.aiPengaju, 'staf')}${aiMini(x.aiPenyetuju, 'manajer')}</span>
    <small>${mode === 'approval' ? `Dari ${esc(x.diajukanNama || '')} · ` : ''}${tglJam(x.diajukanPada)}${r.harian ? ` · ${rpFull(r.harian * r.hari)}` : ''}${x.diputuskanNama && x.status !== 'menunggu' ? ` · ${st[0].toLowerCase()} oleh ${esc(x.diputuskanNama)}` : ''}</small></span><i class="ik-car">${open ? '▴' : '▾'}</i></button>`;
  if (!open) return `<li class="ik-it">${head}</li>`;
  const body = `<div class="ik-body"><div class="ik-l"><div class="ik-mat" data-ikmat="${esc(x.id)}"></div>${r.teks ? `<p class="ik-teks">${esc(r.teks)}</p>` : ''}${ikRows(r)}
    ${x.catatan ? `<p class="ik-note"><b>Catatan ${esc(x.diputuskanNama || 'penyetuju')}:</b> ${esc(x.catatan)}</p>` : ''}
    ${x.status === 'disetujui' ? ikMeta(x, mode) : ''}</div><div class="ik-r">
    ${x.aiPengaju ? `<details class="ik-aid"${mode === 'approval' && !x.aiPenyetuju ? ' open' : ''}><summary>Analisa AI saat diajukan · skor ${esc(x.aiPengaju.skor)}</summary>${aiRes(x.aiPengaju)}</details>` : mode === 'approval' ? '<p class="ik-muted">Pengaju tidak meminta analisa AI.</p>' : ''}
    ${x.aiPenyetuju && (mode === 'approval' || !wait) ? `<details class="ik-aid"${mode === 'approval' ? ' open' : ''}><summary>Analisa AI untuk approval · skor ${esc(x.aiPenyetuju.skor)}</summary>${aiRes(x.aiPenyetuju, { sisa: mode === 'approval' })}</details>` : ''}
    ${mode === 'approval' && wait ? `<div class="bz-ai ik-aibar"><span><b>Tanya AI</b> · penilaian kedua untuk keputusan Anda${x.aiPengaju ? ', membaca juga analisa saat diajukan' : ''}. Jatah ${aiJatah()}×/hari.</span><button type="button" class="bz-aibtn" data-ikai="${x.id}"${A.busy || aiJatah() <= 0 ? ' disabled' : ''}>${A.busy ? '<i class="bz-spin"></i>Menganalisa…' : x.aiPenyetuju ? 'Tanya AI lagi' : 'Tanya AI'}</button></div>${A.busy ? aipHtml('ik:' + x.id) : ''}${A.err ? `<p class="bz-warn">${esc(A.err)}</p>` : ''}` : ''}
    ${wait && mode === 'approval' ? (IK.tolak === x.id ? `<div class="ap-act"><input class="ap-note" data-apnote placeholder="Alasan ditolak (dikirim ke pengaju)" maxlength="300"><button type="button" class="mk-btn ap-no" data-ap="tolak" data-id="${x.id}"${busy ? ' disabled' : ''}>Tolak</button><button type="button" class="mk-quiet" data-ap="x" data-id="${x.id}">Batal</button></div>`
      : `<div class="ap-act"><button type="button" class="mk-btn ap-ok" data-ap="setujui" data-id="${x.id}"${busy ? ' disabled' : ''}>${busy ? 'Menyimpan…' : 'Setujui'}</button><button type="button" class="mk-quiet" data-ap="tolak?" data-id="${x.id}">Tolak</button></div>`) : ''}
    ${x.status === 'disetujui' && x.meta?.status !== 'terpasang' && !['memasang', 'memproses'].includes(x.meta?.status) && (isPenyetuju() || x.diajukanOleh === ME?.uid) ? `<div class="ap-act ik-fix"><button type="button" class="mk-quiet" data-ikulang="${x.id}" data-ganti="1"${busy ? ' disabled' : ''}>Perbaiki isi iklan</button><small>Ubah isinya lalu ajukan ulang — perlu disetujui lagi. Bila tidak ada yang perlu diubah, cukup klik Coba pasang lagi.</small></div>` : ''}
    ${mode === 'pengajuan' && (wait || x.status === 'ditolak' || x.status === 'dibatalkan') ? `<div class="ap-act">${wait ? `<button type="button" class="mk-quiet" data-ap="batal" data-id="${x.id}">Tarik pengajuan</button>` : `<button type="button" class="mk-btn" data-ikulang="${x.id}"${busy ? ' disabled' : ''}>Perbaiki & ajukan ulang</button>`}</div>` : ''}</div></div>`;
  return `<li class="ik-it on">${head}${body}</li>`;
}
function vIkList(mode) {
  const L = mode === 'approval' ? IK.approval : IK.milik;
  if (!L) return '<article class="mk-card"><p class="mk-empty">Memuat…</p></article>';
  // Approval: selain yang menunggu, tampilkan juga iklan disetujui yang belum terpasang di Meta / baru saja diputuskan.
  const perlu = x => x.status === 'disetujui' && (x.meta?.status !== 'terpasang' || x.id === IK.open);
  const wait = L.filter(x => x.status === 'menunggu'), done = L.filter(x => x.status !== 'menunggu' && (mode !== 'approval' || !perlu(x))), show = mode === 'approval' ? [...wait, ...L.filter(perlu)] : L;
  const head = mode === 'approval' ? `<h3>${wait.length ? `<span><b>${wait.length}</b> iklan menunggu persetujuan</span>` : 'Tidak ada iklan yang menunggu persetujuan'}<small>Cukup disetujui salah satu: Anda atau ${ME?.master ? 'Manajer Marketing' : 'Master'}. Pengaju langsung mendapat kabar.</small></h3>`
    : `<h3>Pengajuan saya<small>Status iklan yang Anda ajukan. Kabar masuk saat Manajer Marketing atau Master memutuskan.</small></h3>`;
  return `<section class="mk-card ik-card${mode === 'approval' && wait.length ? ' has' : ''}">${head}${IK.msg ? `<p class="bz-warn">${esc(IK.msg)}</p>` : ''}${bkMsg && mode === 'pengajuan' ? `<p class="ik-ok">${esc(bkMsg)}</p>` : ''}
    ${show.length ? `<ul class="ik-list">${show.map(x => ikItem(x, mode)).join('')}</ul>` : `<p class="mk-empty">${mode === 'approval' ? 'Semua pengajuan sudah diputuskan.' : 'Belum ada iklan yang Anda ajukan.'}</p>`}
    ${mode === 'approval' && done.length ? `<details class="ap-hist"><summary>Riwayat keputusan (${done.length})</summary><ul class="ik-list">${done.slice(0, 20).map(x => ikItem(x, mode)).join('')}</ul></details>` : ''}</section>`;
}
function bkRingkas() {
  const b = BK, post = (D.ig?.posts || []).find(p => p.url === b.post), c = bkChecks(), areas = b.pilihOutlet ? '' : b.areas.map(a => AREA_NM[a]).join(', ');
  const teks = b.teks.trim() || post?.cap || '';
  return { judul: teks.replace(/\s+/g, ' ').slice(0, 110), teks: teks.slice(0, 1200), tujuan: BK_TUJUAN.find(t => t[0] === b.tujuan)?.[1] || '', materi: b.src === 'ig' ? `Boost postingan IG ${post ? dLabelY(post.d) : ''}`.trim() : BKF?.vid ? 'Video baru' : 'Gambar baru',
    img: b.src === 'ig' ? post?.img || '' : '', target: `${c.n} outlet${areas ? ` (${areas})` : ''} · radius ${b.radius} km`, harian: b.harian, hari: c.hari, mulai: b.mulai, cta: b.cta, usia: `${b.u1}–${b.u2} th${b.gender === 'perempuan' ? ' · perempuan' : b.gender === 'laki' ? ' · laki-laki' : ''}`, tempat: b.platform === 'igfb' ? 'Instagram + Facebook' : 'Instagram' };
}
// Tab Biaya AI (owner 16 Des): estimasi biaya analisa Claude per bulan + riwayatnya. Khusus Master & Manajer Marketing.
let BIAYA = null, biayaLoad = false;
const BYR = {};   // rincian jawaban AI per baris riwayat (dimuat saat dibuka)
const BLN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'], BLN_P = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const wibM = v => new Date(new Date(v).getTime() + 7 * 36e5).toISOString().slice(0, 7);
function vBiaya(el) {
  if (!isPenyetuju()) { el.innerHTML = ''; return; }
  const load = () => { if (biayaLoad) return; biayaLoad = true; CALL('mkIklan', { aksi: 'biaya' }).then(r => { BIAYA = r; }).catch(e => { BIAYA = { list: [], kuota: {}, err: e?.message?.replace(/^.*?: /, '') || 'Riwayat biaya gagal dimuat.' }; }).finally(() => { biayaLoad = false; if (S.tab === 'biaya') vBiaya(el); }); };
  if (!BIAYA) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Memuat riwayat biaya AI…</p></article>'; load(); return; }
  const L = BIAYA.list || [], cur = todayWIB().slice(0, 7), ms = [];
  for (let i = 5; i >= 0; i--) { const [y, m] = cur.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 - i, 1)); ms.push(d.toISOString().slice(0, 7)); }
  const agg = Object.fromEntries(ms.map(k => [k, { rp: 0, n: 0 }])); for (const x of L) { const k = wibM(x.pada); if (agg[k]) { agg[k].rp += x.rp || 0; agg[k].n++; } }
  const sel = ms.includes(S.byM) ? S.byM : cur, A = agg[sel], mx = Math.max(1, ...ms.map(k => agg[k].rp)), mNm = k => `${BLN_P[+k.slice(5) - 1]} ${k.slice(0, 4)}`;
  const day = +todayWIB().slice(8), dim = new Date(Date.UTC(+cur.slice(0, 4), +cur.slice(5), 0)).getUTCDate(), proj = sel === cur && A.n ? Math.round(A.rp / day * dim) : null;
  const kq = BIAYA.hariIni || 0, rows = L.filter(x => wibM(x.pada) === sel);
  const tone = v => v >= 70 ? 'good' : v >= 45 ? 'mid' : 'bad';
  el.innerHTML = `<div class="by">${BIAYA.err ? `<p class="bz-warn">${esc(BIAYA.err)}</p>` : ''}
    <section class="mk-card by-hero"><div class="by-main"><small>Estimasi biaya AI · ${mNm(sel)}</small><b>${rpFull(A.rp)}</b><span>${A.n} analisa${A.n ? ` · rata-rata ${rpFull(Math.round(A.rp / A.n))} per analisa` : ''}${proj ? ` · perkiraan akhir bulan ±${rpFull(proj)}` : ''}</span></div>
      <div class="by-kq"><small>Hari ini</small><b>${kq}</b><span>analisa · semua akun</span><span>Jatah per akun: staf ${ATUR.aiStafMaks}× · manajer ${ATUR.aiManajerMaks}×</span></div></section>
    <section class="mk-card by-chart"><h3>Biaya per bulan<small>Ketuk batang untuk melihat riwayat bulan itu</small></h3>
      <div class="by-bars">${ms.map(k => { const a = agg[k], h = a.rp ? Math.max(4, Math.round(a.rp / mx * 100)) : 0; return `<button type="button" class="by-bar${k === sel ? ' on' : ''}" data-bym="${k}" title="${mNm(k)}: ${rpFull(a.rp)} · ${a.n} analisa"><span class="by-v">${a.rp ? compact(a.rp) : '—'}</span><span class="by-col"><i style="height:${h}%"></i></span><span class="by-m">${BLN[+k.slice(5) - 1]}</span></button>`; }).join('')}</div></section>
    <section class="mk-card by-list"><h3>Riwayat ${mNm(sel)}<small>${rows.length} analisa</small><button type="button" class="mk-quiet by-re" data-byre>Muat ulang</button></h3>
      ${rows.length ? `<ul>${rows.map(x => { const r = x.ringkas || {}, on = x.id && S.byOpen === x.id, R = BYR[x.id]; return `<li class="${x.id ? 'by-click' : ''}${on ? ' on' : ''}"${x.id ? ` data-byopen="${esc(x.id)}" role="button" tabindex="0" aria-expanded="${!!on}"` : ''}><div class="by-d"><b>${tglJam(x.pada)}</b><small>${esc(x.oleh)} · ${x.peran === 'penyetuju' ? 'approval' : x.peran === 'berjalan' ? 'iklan berjalan' : 'pengajuan'}</small></div><div class="by-t"><span>${esc([r.tujuan, r.harian ? `${rpFull(r.harian)}/hari × ${r.hari} hari` : '', r.outlet ? `${r.outlet} outlet` : ''].filter(Boolean).join(' · ') || 'Draf iklan')}</span>${x.ringkasan ? `<small>${esc(x.ringkasan)}</small>` : ''}</div>${x.skor != null ? `<span class="by-s ${tone(x.skor)}">${x.skor}</span>` : ''}<div class="by-rp"><b>${rpFull(x.rp)}</b><small>${fmt(x.masuk + x.keluar)} token</small></div>${x.id ? `<i class="by-car">${on ? '▴' : '▾'}</i>` : ''}${on ? `<div class="by-det">${!R ? '<p class="mk-empty">Memuat jawaban AI…</p>' : R.err ? `<p class="bz-warn">${esc(R.err)}</p>` : `${R.ringkas?.judul ? `<p class="by-dj"><b>Draf yang dinilai:</b> ${esc(R.ringkas.judul)}</p>` : ''}${(R.hasil?.iklan ? akaiHasilHtml(R.hasil) : aiRes(R.hasil))}`}</div>` : ''}</li>`; }).join('')}</ul>` : '<p class="mk-empty">Belum ada analisa AI di bulan ini.</p>'}
      <p class="mk-note">Estimasi = token masuk × $4 + token keluar × $20 per 1 juta token (Claude Opus 5.5), kurs Rp16.500. Tagihan resmi ada di console Anthropic. Analisa yang dibuka ulang dari simpanan tidak dihitung karena tidak dibayar lagi.</p></section></div>`;
  el.onclick = e => { const b = e.target.closest('[data-bym]'); if (b) { S.byM = b.dataset.bym; return vBiaya(el); } if (e.target.closest('[data-byre]')) { BIAYA = null; vBiaya(el); return; }
    if (e.target.closest('.by-det')) return;   // klik di dalam rincian tidak menutup baris
    const o = e.target.closest('[data-byopen]'); if (!o) return; const id = o.dataset.byopen;
    S.byOpen = S.byOpen === id ? '' : id; vBiaya(el);
    if (S.byOpen && !BYR[id]) CALL('mkIklan', { aksi: 'biayaRinci', id }).then(r => { BYR[id] = r; }).catch(e2 => { BYR[id] = { err: errMsg(e2, 'Jawaban AI gagal dimuat.') }; }).finally(() => { if (S.tab === 'biaya') vBiaya(el); }); };
  el.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-byopen]')) { e.preventDefault(); e.target.click(); } };
}
// Outlet tujuan iklan = 28 outlet jualan yang buka (owner 16 Des), bukan sekadar listing Google Maps:
// Pleburan & Borobudur tutup sementara (listing Pleburan baru masih "Buka" di Google), dan Nusa Indah
// belum punya listing di akun Google Business kita — titiknya diambil dari data outlet forecast.
const BK_TUTUP = /pleburan|borobudur/i;
const BK_TAMBAH = [{ id: 'outlet-nusa-indah', short: 'Nusa Indah', title: 'Oma Opa Cakery Nusa Indah', city: 'Yogyakarta', area: '1', lat: -7.755993, lon: 110.409559, tanpaMaps: true }];
const bkLocs = () => [...D.locations.filter(l => l.status === 'OPEN' && !BK_TUTUP.test(`${l.short} ${l.title}`)), ...BK_TAMBAH.filter(t => !D.locations.some(l => l.status === 'OPEN' && (l.short || '').toLowerCase() === t.short.toLowerCase()))];
// Outlet sasaran: outlet yang dipilih satu per satu, atau semua outlet di area yang dipilih.
const bkTarget = () => BK.pilihOutlet ? BK.outlets : bkLocs().filter(l => BK.areas.includes(String(l.area))).map(l => l.id);
const bkSelesai = () => addDays(BK.mulai, Math.max(1, BK.hari) - 1);
// Koordinat outlet (16 Des 2026): dari Google Business Profile; 5 outlet tanpa titik di Google memakai peta KMZ forecast.
// Data tarikan harian (loc.ll) diutamakan bila ada.
const KOORD = {"1735029607448020862":[-7.755993,110.409559],"9953843503224100110":[-7.680715,110.84227],"548653525171788049":[-7.526906,110.60067],"7971587856913415734":[-7.760138,110.432989],"13940403407272766306":[-6.999115,110.341969],"11589964899086684807":[-7.567377,110.782005],"14149035325985712339":[-7.774939,110.322938],"11797634385184591937":[-7.057002,110.394742],"12031676179045854043":[-7.701475,110.606868],"1042852747985942259":[-7.022947,110.462737],"8665614105951599186":[-7.814857,110.325009],"1342971921848069623":[-7.595119,110.945362],"7428586721997927996":[-7.315566,110.171069],"10231313920090078889":[-7.482796,110.220646],"2773547111920101213":[-7.255244,110.410812],"3378363356457963483":[-7.57989,110.283778],"7717973989190895395":[-6.980565,110.410611],"2622783068286983388":[-7.554417,110.76991],"15757046761477066382":[-7.570827,110.801655],"12892482198161089451":[-7.545416,110.820439],"14885257313191404267":[-7.010948,110.391636],"3670373308054299860":[-7.427936,111.017958],"12024079435795674008":[-6.99643,110.424923],"8337615913703528015":[-6.988536,110.448189],"9010056058807551529":[-7.059506,110.438624],"3729596397224783194":[-7.318999,110.497412],"3637426373347941748":[-7.554491,110.858115],"6395418876631282718":[-7.700164,110.415353],"15933387138514101155":[-7.709541,110.594668],"outlet-nusa-indah":[-7.755993,110.409559]};
const llOf = l => l.ll || KOORD[l.id] || (l.lat != null ? [l.lat, l.lon] : null);
// Video unggahan (16 Des): dikirim langsung dari peramban ke Storage lewat sesi unggah dari server; persennya tampil di tombol Ajukan.
const bkUpTeks = () => IK.up != null && IK.up < 100 ? `Mengunggah ${BKF?.vid === false ? 'gambar' : 'video'} ${IK.up}%…` : 'Mengajukan…';
async function bkUnggah(ps) { ps.videoPath = await bkUnggahFile(() => { for (const bt of document.querySelectorAll('[data-bkajukan]')) bt.textContent = bkUpTeks(); }); }
// Unggah file materi (video/gambar) ke Storage sekali saja — dipakai Ajukan & Simpan draf. Mengembalikan path.
async function bkUnggahFile(tampil) {
  const kunci = BKF ? BKF.name + '|' + BKF.size : '';
  if (BKF?.path && BKF.pathOf === kunci) return BKF.path;   // sudah terunggah (dari draf, atau ajukan ulang setelah gagal)
  const f = BKF?.file; if (!f) throw new Error('File materi tidak ditemukan. Pilih ulang filenya.');
  IK.up = 0; tampil();
  const s = await CALL('mkIklan', { aksi: 'unggahVideo', ukuran: f.size, tipe: f.type || (BKF.vid ? 'video/mp4' : 'image/jpeg') });
  if (s.dev) for (let i = 1; i <= 10; i++) { IK.up = i * 10; tampil(); await new Promise(r => setTimeout(r, 150)); }
  else await new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('PUT', s.url);
    x.upload.onprogress = ev => { if (ev.lengthComputable) { IK.up = Math.min(99, Math.round(ev.loaded / ev.total * 100)); tampil(); } };
    x.onload = () => (x.status >= 200 && x.status < 300 ? ok() : no(new Error(`Unggah file gagal (HTTP ${x.status}). Coba lagi.`)));
    x.onerror = () => no(new Error('Unggah file terputus. Cek koneksi lalu coba lagi.')); x.send(f); });
  IK.up = 100; tampil(); BKF.path = s.path; BKF.pathOf = kunci; return s.path;
}
// Spesifikasi mesin untuk dipasang ke Meta setelah disetujui (dibersihkan & dibatasi lagi di server).
function bkPasang() {
  const b = BK, post = (D.ig?.posts || []).find(p => p.url === b.post), loc = Object.fromEntries(bkLocs().map(l => [l.id, l]));
  const lokasi = bkTarget().map(id => loc[id]).filter(Boolean).map(l => { const ll = llOf(l); return ll ? { n: l.short, lat: ll[0], lng: ll[1], maps: l.maps || '' } : null; }).filter(Boolean);
  return { src: b.src, media: b.src === 'ig' ? post?.id || '' : '', video: b.src === 'file' && !!BKF?.vid, tujuan: b.tujuan, cta: b.cta, teks: b.teks.trim(), judul: b.judul, lokasi,
    radius: Math.min(15, b.radius), u1: b.u1, u2: b.u2, gender: b.gender || 'semua', platform: b.platform || 'ig', harian: b.harian, hari: Math.max(1, b.hari), mulai: b.mulai, nama: bkRingkas().judul.slice(0, 50) };
}
function bkChecks() {
  const b = BK, hari = Math.max(0, b.hari), total = b.harian * hari, n = bkTarget().length, L = [];
  const hasMedia = b.src === 'ig' ? !!b.post : !!(BKF && !BKF.bad.length);
  L.push([hasMedia, hasMedia ? 'Materi siap' : 'Materi belum dipilih', 1]);
  L.push([!!(b.teks.trim() || (b.src === 'ig' && b.post)), b.teks.trim() ? 'Teks iklan terisi' : b.src === 'ig' && b.post ? 'Teks memakai caption postingan' : 'Teks iklan masih kosong', 1]);
  L.push([n > 0 && b.radius >= 1 && b.radius <= 15, !n ? 'Belum memilih area / outlet' : b.radius > 15 ? 'Radius maks. 15 km (lebih jauh bukan lagi pembeli sekitar outlet)' : `${n} outlet · radius ${b.radius} km`, 2]);
  if (n && b.harian && b.harian / n < 5000) L.push([true, `±${rpFull(b.harian / n)}/hari per outlet — tipis, iklan bisa lambat keluar dari fase belajar`, 2, 'warn']);
  L.push([b.harian > 0 && b.harian <= ATUR.iklanHarianMaks, b.harian > ATUR.iklanHarianMaks ? `Budget harian di atas batas ${rpFull(ATUR.iklanHarianMaks)}` : `${rpFull(b.harian)}/hari · ${hari} hari`, 2]);
  L.push([b.mulai >= todayWIB(), b.mulai >= todayWIB() ? `Tayang ${dLabelY(b.mulai)} – ${dLabelY(bkSelesai())}` : 'Tanggal mulai sudah lewat', 2]);
  L.push([total <= ATUR.iklanBulananMaks, total > ATUR.iklanBulananMaks ? `Total di atas batas bulanan ${rpFull(ATUR.iklanBulananMaks)}` : 'Di dalam batas bulanan', 2]);
  return { L, hari, total, n, ok: L.every(x => x[0]) };
}
// Draf tersimpan (owner 16 Des): banyak draf per akun di server — bisa dilanjutkan besok dari HP atau laptop mana pun.
let DRAF = null, DRAF_TIM = [], drafLoad = false;
const DFV = {};   // isi draf tim yang sedang dilihat: id → { draf, nama } | { err } | 'muat'
const bkIsi = () => !!(BK && (BK.teks?.trim() || BK.post || BK.areas?.length || BK.outlets?.length || BKF));
const drafLabel = () => `Draf${DRAF?.length ? ` (${DRAF.length})` : ''}`;
async function drafMuat(el) {
  if (drafLoad) return; drafLoad = true;
  try { const r = await CALL('mkIklan', { aksi: 'drafDaftar' }); DRAF = r.list || []; DRAF_TIM = r.tim || []; } catch (e) { DRAF = DRAF || []; IK.msg = errMsg(e, 'Daftar draf gagal dimuat.'); }
  drafLoad = false;
  const t = document.querySelector('[data-bzsub="draf"]'); if (t) t.textContent = drafLabel();
  if (S.tab === 'buat' && S.bzSub === 'draf' && el) vBuat(el);
}
let bkSalin = '';   // pemberitahuan "disalin dari draf X" (hilang begitu draf disimpan / iklan baru)
function bkBaru() { bkSalin = ''; if (BKF?.url) URL.revokeObjectURL(BKF.url); BKF = null; BK = null; S.bzAI = null; bkMsg = ''; try { localStorage.removeItem('mk-iklan-draf'); localStorage.removeItem('mk-iklan-ai'); } catch {} }
function vDrafList() {
  if (!DRAF) return '<article class="mk-card"><p class="mk-empty">Memuat…</p></article>';
  const it = x => { const r = x.ringkas || {}, busy = IK.busy === 'd' + x.id, on = BK?.drafId === x.id;
    return `<li class="ik-it"><div class="ik-head df-row"><span class="ap-th">${r.img ? `<img src="${esc(r.img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : '<i>▶</i>'}</span>
      <span class="ik-hb"><b class="ik-t">${esc(r.judul || 'Draf tanpa teks')}</b><small>${esc([r.materi, r.tujuan, r.harian ? `${rpFull(r.harian)}/hari × ${r.hari || 1} hari` : ''].filter(Boolean).join(' · '))}</small>
      <small>Disimpan ${x.diubah ? tglJam(x.diubah) : '–'}${on ? ' · <b>sedang dibuka</b>' : ''}</small></span>
      <span class="df-act"><button type="button" class="mk-btn" data-dfbuka="${x.id}"${busy ? ' disabled' : ''}>${busy ? 'Membuka…' : 'Lanjutkan'}</button><button type="button" class="mk-quiet" data-dfhapus="${x.id}"${busy ? ' disabled' : ''}>Hapus</button></span></div></li>`; };
  return `<section class="mk-card ik-card"><h3>Draf saya<small>Iklan yang disimpan tapi belum diajukan. Bisa dilanjutkan kapan saja dari HP atau laptop — file video/gambar ikut tersimpan.</small></h3>
    ${IK.msg ? `<p class="bz-warn">${esc(IK.msg)}</p>` : ''}<div class="df-top"><button type="button" class="mk-quiet" data-dfbaru>+ Mulai iklan baru</button></div>
    ${DRAF.length ? `<ul class="ik-list">${DRAF.map(it).join('')}</ul>` : '<p class="mk-empty">Belum ada draf. Klik <b>Simpan draf</b> saat membuat iklan untuk menyimpannya di sini.</p>'}
    <p class="mk-note df-vis">Draf bisa dilihat Master, Manajer Marketing & tim marketing. Hanya pembuatnya yang bisa melanjutkan atau menghapus.</p></section>
    ${vDrafTim()}`;
}
// Draf tim (owner 16 Des): draf anggota lain terlihat (baca saja) — bisa disalin jadi draf sendiri.
function drafRingkasDari(dr) {
  const sv = BK, sf = BKF;
  try { BK = { ...bkDef(), ...dr }; BKF = dr.file ? { vid: /^video/.test(dr.file.type || ''), bad: [] } : null; return bkRingkas(); }
  catch { return {}; } finally { BK = sv; BKF = sf; }
}
function vDrafTim() {
  const L = DRAF_TIM || [];
  const it = x => { const r = x.ringkas || {}, on = S.dfOpen === x.id, V = DFV[x.id];
    const head = `<button type="button" class="ik-head" data-dftim="${x.id}"><span class="ap-th">${r.img ? `<img src="${esc(r.img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : '<i>▶</i>'}</span>
      <span class="ik-hb"><b class="ik-t">${esc(r.judul || 'Draf tanpa teks')}</b><small>${esc([r.materi, r.tujuan, r.harian ? `${rpFull(r.harian)}/hari × ${r.hari || 1} hari` : ''].filter(Boolean).join(' · '))}</small>
      <small>Oleh <b>${esc(x.nama || 'Anggota tim')}</b> · disimpan ${x.diubah ? tglJam(x.diubah) : '–'}</small></span><i class="ik-car">${on ? '▴' : '▾'}</i></button>`;
    if (!on) return `<li class="ik-it">${head}</li>`;
    let body;
    if (!V || V === 'muat') body = '<p class="mk-empty">Memuat isi draf…</p>';
    else if (V.err) body = `<p class="bz-warn">${esc(V.err)}</p>`;
    else { const dr = V.draf || {}, rr = drafRingkasDari(dr), f = dr.file;
      const med = f?.url ? (/^video/.test(f.type || '') ? `<video class="df-med" src="${esc(f.urlPutar || f.url)}" controls playsinline preload="metadata"></video>` : `<img class="df-med" src="${esc(f.url)}" alt="">`)
        : rr.img ? `<img class="df-med" src="${esc(rr.img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
      body = `<div class="ik-body"><div class="ik-l">${rr.teks ? `<p class="ik-teks">${esc(rr.teks)}</p>` : '<p class="ik-muted">Teks iklan belum diisi.</p>'}${ikRows({ ...r, ...rr })}</div>
        <div class="ik-r">${med}${canBuat() ? `<div class="ap-act"><button type="button" class="mk-btn" data-dfsalin="${x.id}">Salin jadi draf saya</button></div><p class="ik-muted">Salinan dibuka di Buat iklan; draf asli milik ${esc(x.nama || 'pembuatnya')} tidak berubah.</p>` : ''}</div></div>`; }
    return `<li class="ik-it on">${head}${body}</li>`; };
  return `<section class="mk-card ik-card"><h3>Draf tim${L.length ? ` (${L.length})` : ''}<small>Draf yang disimpan anggota tim lain dan belum diajukan. Hanya bisa dilihat — untuk mengubahnya, salin jadi draf Anda sendiri.</small></h3>
    ${L.length ? `<ul class="ik-list">${L.map(it).join('')}</ul>` : '<p class="mk-empty">Belum ada draf dari anggota tim lain.</p>'}</section>`;
}
function vBuat(el) {
  const E = canBuat(), P = isPenyetuju(), b = bkInit(), F = BKF, c = bkChecks();
  const sub = !E ? 'buat' : S.bzSub === 'approval' && !P ? 'buat' : S.bzSub || 'buat';
  if (E && !DRAF && !drafLoad) drafMuat(el);
  if (E && sub !== 'buat' && sub !== 'draf' && !IK.milik && !IK.loading) { IK.loading = true; ikDaftar(el).finally(() => { IK.loading = false; }); }
  if (sub === 'pengajuan' && IK.kabar.length) { IK.kabar = []; ikBadge(); CALL('mkIklan', { aksi: 'lihat' }).catch(() => {}); }
  const tabs = E ? `<div class="bz-sub" role="tablist">${[['buat', 'Buat iklan'], ['draf', drafLabel()], ['pengajuan', 'Pengajuan'], ...(P ? [['approval', 'Approval']] : [])].map(([k, t]) => `<button type="button" role="tab" data-bzsub="${k}" class="${sub === k ? 'on' : ''}">${t}${k !== 'buat' && k !== 'draf' ? `<b data-bzsub-n="${k}"${(k === 'approval' ? IK.n : IK.kabar.length) ? '' : ' hidden'}>${k === 'approval' ? IK.n : IK.kabar.length}</b>` : ''}</button>`).join('')}</div>` : '';
  // Label "Tahap pengembangan" dihapus (owner 16 Des: fitur selesai). Akun tanpa hak draf tetap diberi tahu kenapa tidak bisa mengajukan.
  const dev = E ? '' : `<div class="bz-dev">Akun Anda hanya bisa melihat. Untuk membuat & mengajukan iklan, minta Manajer Marketing mencentang <b>Tulis draf</b> pada jenis akun Anda.</div>`;
  if (sub === 'draf') { el.innerHTML = `<div class="bz">${dev}${tabs}${vDrafList()}</div>`; return ikEvents(el); }
  if (sub !== 'buat') { el.innerHTML = `<div class="bz">${dev}${tabs}${vIkList(sub)}</div>`; ikMatPasang(el); return ikEvents(el); }
  let posts = (D.ig?.posts || []).slice().sort((x, y) => y.d.localeCompare(x.d)).slice(0, 8);
  // Postingan terpilih (mis. dari rekomendasi) selalu tampil di grid walau bukan 8 terbaru.
  if (b.post && !posts.some(p => p.url === b.post)) { const sp = (D.ig?.posts || []).find(p => p.url === b.post); if (sp) posts = [sp, ...posts.slice(0, 7)]; }
  const STEPS = ['Materi', 'Sasaran & budget', 'Cek & kirim'];
  const budgets = [50000, 100000, 200000, 300000].filter(v => v <= ATUR.iklanHarianMaks), days = [3, 7, 14, 30];
  const areaN = a => bkLocs().filter(l => String(l.area) === String(a)).length;
  const aiFresh = !!(S.bzAI?.res && S.bzAI.key === bkKey());
  const phone = `<div class="bk-phone"><div class="bk-ph-top"><img src="../forecast/logo-omaopa.webp" alt=""><div><b>omaopacakery_jateng</b><small>Bersponsor</small></div></div><div class="bk-media">${bkMedia()}</div><div class="bk-cta"><span>${esc(b.judul || 'Oma Opa Cakery')}</span><em>${esc(b.cta)}</em></div><p class="bk-cap">${bkCapTxt()}</p></div>`;
  let body = '';
  if (b.step === 1) body = `
    <h2 class="bz-q">Iklan pakai materi apa?</h2>
    <div class="bz-pick2"><button type="button" data-bksrc="ig" class="bz-opt${b.src === 'ig' ? ' on' : ''}"><b>Boost postingan IG</b><small>Postingan yang sudah ada · suka & komentarnya ikut tampil</small></button><button type="button" data-bksrc="file" class="bz-opt${b.src === 'file' ? ' on' : ''}"><b>Video / gambar baru</b><small>Unggah dari HP atau laptop</small></button></div>
    ${b.src === 'ig' ? (posts.length ? `<div class="bk-posts bz-posts">${posts.map(p => `<button type="button" class="bk-post${b.post === p.url ? ' on' : ''}" data-bkpost="${esc(p.url)}" title="${esc(p.cap.slice(0, 120))}">${p.img ? `<img src="${esc(p.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<span>${compact(p.reach)} jangkauan</span></button>`).join('')}</div>` : '<p class="mk-empty">Belum ada postingan Instagram.</p>')
      : `<label class="bk-drop"><input type="file" accept="video/mp4,video/quicktime,image/jpeg,image/png" data-bkfile><svg viewBox="0 0 24 24"><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg><b>${F ? 'Ganti file' : 'Pilih video atau gambar'}</b><small>MP4/MOV maks. 500 MB · JPG/PNG · sebaiknya tegak 9:16 atau 4:5</small></label>
        ${F ? `<div class="bk-file"><b>${esc(F.name)}</b><span>${(F.size / 1048576).toFixed(1).replace('.', ',')} MB${F.dur ? ` · ${Math.round(F.dur)} detik` : ''}${F.fit ? ` · ${F.fit}` : ''}</span>${[...F.bad.map(t => `<p class="bad">✕ ${esc(t)}</p>`), ...F.warn.map(t => `<p class="warn">! ${esc(t)}</p>`)].join('')}${!F.bad.length && !F.warn.length ? '<p class="ok">✓ Siap dipakai</p>' : ''}</div>` : ''}`}
    <label class="bk-f bz-gap"><span>Teks iklan ${b.src === 'ig' ? '<em>(boleh kosong — memakai caption postingan)</em>' : ''}</span><textarea data-bk="teks" rows="3" maxlength="1000" placeholder="Contoh: Bolu Ogura lembut, cocok untuk kumpul keluarga 🍰">${esc(b.teks)}</textarea></label>`;
  else if (b.step === 2) body = `
    <h2 class="bz-q">Ingin hasil apa?</h2>
    <div class="bz-goals">${BK_TUJUAN.map(([v, t, d, h]) => `<label class="bz-opt${b.tujuan === v ? ' on' : ''}"><input type="radio" name="bk-tuj" value="${v}" data-bk="tujuan"${b.tujuan === v ? ' checked' : ''}><b>${t}</b><small>${d}</small>${h ? `<em class="${v === 'jangkauan' ? 'warn' : 'good'}">${h}</em>` : ''}</label>`).join('')}</div>
    <h2 class="bz-q">Tayang di mana?</h2>
    ${b.pilihOutlet ? `<div class="bk-area">${bkLocs().map(l => `<label class="bk-chip${b.outlets.includes(l.id) ? ' on' : ''}"><input type="checkbox" data-bkout="${esc(l.id)}"${b.outlets.includes(l.id) ? ' checked' : ''}>${esc(l.short)}</label>`).join('')}</div><button type="button" class="mk-link bz-link" data-bkmode="area">← pilih per area saja</button>`
      : `<div class="bz-areas">${[1, 2, 3].filter(areaN).map(a => `<label class="bz-opt bz-sm${b.areas.includes(String(a)) ? ' on' : ''}"><input type="checkbox" data-bkarea="${a}"${b.areas.includes(String(a)) ? ' checked' : ''}><b>${esc(AREAS[a].split(' · ')[1])}</b><small>${areaN(a)} outlet</small></label>`).join('')}</div><button type="button" class="mk-link bz-link" data-bkmode="outlet">Pilih outlet tertentu →</button>`}
    <h2 class="bz-q">Budget per hari</h2>
    <div class="bz-chips">${budgets.map(v => `<button type="button" class="bz-chip${b.harian === v ? ' on' : ''}" data-bkharian="${v}">${rp(v)}</button>`).join('')}<span class="at-in rp bz-own"><i>Rp</i><input type="number" data-bk="harian" min="10000" step="10000" value="${esc(b.harian)}" aria-label="Budget harian lainnya"></span></div>
    <h2 class="bz-q">Berapa lama?</h2>
    <div class="bz-chips">${days.map(v => `<button type="button" class="bz-chip${b.hari === v ? ' on' : ''}" data-bkhari="${v}">${v} hari</button>`).join('')}</div>
    <div class="bz-total"><span>Perkiraan total</span><b>${rpFull(c.total)}</b><small>${rp(b.harian)} × ${c.hari} hari · maks. ${rpFull(ATUR.iklanHarianMaks)}/hari</small></div>
    <details class="bz-more"${b.detail ? ' open' : ''}><summary data-bkdetail>Atur detail (opsional)</summary><div class="bk-3">
      <label class="bk-f"><span>Mulai</span><input type="date" data-bk="mulai" value="${esc(b.mulai)}"></label>
      <label class="bk-f"><span>Radius dari outlet</span><span class="at-in"><input type="number" data-bk="radius" min="1" max="15" value="${esc(b.radius)}"><i>km</i></span></label>
      <label class="bk-f"><span>Gender</span><select data-bk="gender">${[['semua', 'Semua'], ['perempuan', 'Perempuan'], ['laki', 'Laki-laki']].map(([v, t]) => `<option value="${v}"${(b.gender || 'semua') === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="bk-f"><span>Penempatan</span><select data-bk="platform"><option value="ig"${b.platform !== 'igfb' ? ' selected' : ''}>Instagram saja</option><option value="igfb"${b.platform === 'igfb' ? ' selected' : ''}>Instagram + Facebook</option></select></label>
      <label class="bk-f"><span>Usia</span><span class="bz-age"><span class="at-in"><input type="number" data-bk="u1" min="13" max="65" value="${esc(b.u1)}"></span>–<span class="at-in"><input type="number" data-bk="u2" min="13" max="65" value="${esc(b.u2)}"><i>th</i></span></span></label>
      <label class="bk-f"><span>Judul</span><input data-bk="judul" maxlength="40" value="${esc(b.judul)}" placeholder="Oma Opa Cakery"></label>
      <label class="bk-f"><span>Tombol</span><select data-bk="cta">${BK_CTA.map(x => `<option${x === b.cta ? ' selected' : ''}>${x}</option>`).join('')}</select></label></div></details>`;
  else body = `
    <div class="bz-review">${phone}
    <div><div class="bz-total big"><span>Perkiraan total</span><b>${rpFull(c.total)}</b><small>${rp(b.harian)}/hari × ${c.hari} hari · ditagih ke akun iklan Meta</small></div>
      <ul class="bk-chk">${c.L.map(([ok, t, st, w]) => `<li class="${w ? 'warn' : ok ? 'ok' : 'no'}"><i>${w ? 'i' : ok ? '✓' : '!'}</i><span>${esc(t)}${ok ? '' : ` <button type="button" class="mk-link" data-bkstep="${st}">ubah</button>`}</span></li>`).join('')}</ul></div></div>
    ${E ? bkAIBox() : ''}
    <div class="bz-appr"><b>Diajukan ke Manajer Marketing atau Master</b><small>Cukup <b>salah satu</b> yang menyetujui. ${aiFresh ? 'Hasil analisa AI di atas ikut terkirim sebagai bahan pertimbangan.' : 'Boleh diajukan tanpa analisa AI.'} Kabarnya masuk ke sub-tab Pengajuan.</small></div>
    ${E ? `<div class="bk-act"><button type="button" class="mk-btn bk-send" data-bkajukan${c.ok && !IK.busy ? '' : ' disabled'}>${IK.busy === 'ajukan' ? bkUpTeks() : 'Ajukan ke manajer'}</button><button type="button" class="mk-quiet" data-bksave${IK.busy ? ' disabled' : ''}>${IK.busy === 'simpan' ? 'Menyimpan…' : bkMsg === '✓ Draf tersimpan' ? '✓ Tersimpan' : 'Simpan draf'}</button>${bkMsg ? `<span class="at-ok">${esc(bkMsg === '✓ Draf tersimpan' ? '✓ Draf tersimpan — ada di tab Draf' : bkMsg)}</span>` : ''}</div>
      <p class="bk-note">${c.ok ? `Setelah disetujui, iklan langsung dibuat di Meta (kampanye → set iklan → iklan) ${ATUR.iklanLangsung ? 'dan aktif begitu lolos tinjauan Meta' : 'dalam keadaan dijeda'}.` : 'Lengkapi dulu bagian bertanda ! di atas.'}${b.src === 'file' && BKF?.vid ? ` Video (${(BKF.size / 1048576).toFixed(BKF.size < 10485760 ? 1 : 0).replace('.', ',')} MB) diunggah saat Anda klik Ajukan. Jangan tutup halaman sampai selesai.` : ''}</p>` : ''}`;
  const side = `<aside class="bz-side">${bkSaranCard()}<div class="mk-card bz-prev${b.step === 3 ? ' s3' : ''}"><h3>Pratinjau iklan</h3>${phone}<div class="bz-sidetot"><span>Perkiraan total</span><b>${rpFull(c.total)}</b><small>${rp(b.harian)}/hari × ${c.hari} hari</small></div></div></aside>`;
  el.innerHTML = `<div class="bz">${dev}${tabs}${bkSalin && !b.drafId ? `<p class="ik-ok df-salin">${esc(bkSalin)}</p>` : ''}${b.ganti && (S.bzSub || 'buat') === 'buat' ? '<p class="ik-ok df-salin">Memperbaiki iklan yang sudah disetujui tapi gagal dipasang. Setelah diajukan ulang dan disetujui, iklan dipasang ke Meta; pengajuan lama otomatis ditutup.</p>' : ''}
    <div class="bz-lay"><div class="bz-main"><ol class="bz-steps">${STEPS.map((t, i) => `<li><button type="button" data-bkstep="${i + 1}" class="${b.step === i + 1 ? 'on' : b.step > i + 1 ? 'done' : ''}"><i>${b.step > i + 1 ? '✓' : i + 1}</i>${t}</button></li>`).join('')}</ol>
    <form class="mk-card bz-card" onsubmit="return false"><fieldset${E ? '' : ' disabled'}>${body}</fieldset>
    <div class="bz-nav">${b.step > 1 ? '<button type="button" class="mk-quiet" data-bkgo="-1">← Kembali</button>' : '<span></span>'}${b.step < 3 ? `<span class="bz-navr">${E ? `<button type="button" class="mk-quiet" data-bksave${b.src === 'file' ? ' title="Teks & sasaran tersimpan; file video/gambar perlu dipilih ulang saat dibuka lagi"' : ''}${IK.busy ? ' disabled' : ''}>${IK.busy === 'simpan' ? 'Menyimpan…' : bkMsg === '✓ Draf tersimpan' ? '✓ Tersimpan' : 'Simpan draf'}</button>` : ''}<button type="button" class="mk-btn bz-next" data-bkgo="1">Lanjut →</button></span>` : ''}</div></form></div>${side}</div></div>`;
  const re = () => vBuat(el);
  el.oninput = e => { const k = e.target.dataset?.bk; if (!k || !E) return; const v = e.target.value; b[k] = ['radius', 'u1', 'u2', 'harian'].includes(k) ? Math.max(0, Math.round(+v || 0)) : v;
    if (k === 'tujuan') return re();
    if (k === 'teks') el.querySelectorAll('.bk-cap').forEach(x => { x.innerHTML = bkCapTxt(); });
    if (k === 'judul') el.querySelectorAll('.bk-cta span').forEach(x => { x.textContent = b.judul || 'Oma Opa Cakery'; });
    if (k === 'harian') { const st = el.querySelector('.bz-sidetot'); if (st) { const cc = bkChecks(); st.querySelector('b').textContent = rpFull(cc.total); st.querySelector('small').textContent = `${rp(b.harian)}/hari × ${cc.hari} hari`; }
      el.querySelectorAll('[data-bkharian]').forEach(x => x.classList.toggle('on', +x.dataset.bkharian === b.harian)); const t = el.querySelector('.bz-total'); if (t) { const cc = bkChecks(); t.querySelector('b').textContent = rpFull(cc.total); t.querySelector('small').textContent = `${rp(b.harian)} × ${cc.hari} hari · maks. ${rpFull(ATUR.iklanHarianMaks)}/hari`; } } };
  el.onchange = async e => {
    if (!E) return;
    const o = e.target.closest('[data-bkout]'); if (o) { const id = o.dataset.bkout; b.outlets = o.checked ? [...new Set([...b.outlets, id])] : b.outlets.filter(x => x !== id); return re(); }
    const a = e.target.closest('[data-bkarea]'); if (a) { const id = a.dataset.bkarea; b.areas = a.checked ? [...new Set([...b.areas, id])] : b.areas.filter(x => x !== id); return re(); }
    const f = e.target.closest('[data-bkfile]'); if (f?.files?.[0]) { await bkFile(f.files[0]); bkMsg = ''; re(); }
  };
  el.onclick = e => {
    const sb = e.target.closest('[data-bzsub]'); if (sb) { S.bzSub = sb.dataset.bzsub; bkMsg = ''; return re(); }
    const st = e.target.closest('[data-bkstep]'); if (st) { b.step = +st.dataset.bkstep; re(); scrollTo({ top: 0 }); return; }
    const go = e.target.closest('[data-bkgo]'); if (go) { b.step = Math.min(3, Math.max(1, b.step + +go.dataset.bkgo)); re(); scrollTo({ top: 0 }); return; }
    if (e.target.closest('[data-bkdetail]')) { b.detail = !el.querySelector('.bz-more')?.open; return; }
    if (e.target.closest('[data-bksaran]')) { S.bzSaran = S.bzSaran !== true; return re(); }
    if (!E) return;
    if (e.target.closest('[data-bkai]') && !S.bzAI?.busy) return void bkMintaAI(el, !!S.bzAI?.res);
    if (e.target.closest('[data-bkajukan]') && !IK.busy) { const { step, detail, file: _f, drafId: _d, ganti: _gt, ...rest } = b, ps = bkPasang(); IK.busy = 'ajukan'; IK.up = null; re();
      (ps.video ? bkUnggah(ps) : Promise.resolve()).then(() => bkGambar()).then(gambar => CALL('mkIklan', { aksi: 'ajukan', draf: { ...rest, pasang: ps }, drafId: b.drafId || '', ganti: b.ganti || '', drafAI: bkDraf(), ringkas: bkRingkas(), gambar, ai: aiFresh ? S.bzAI.res : null }))
        .then(() => { bkMsg = '✓ Diajukan — menunggu persetujuan Manajer Marketing atau Master.'; BK = null; DRAF = null; S.bzAI = null; try { localStorage.removeItem('mk-iklan-draf'); localStorage.removeItem('mk-iklan-ai'); } catch {} S.bzSub = 'pengajuan'; IK.milik = null; })
        .catch(e2 => { bkMsg = errMsg(e2, 'Pengajuan gagal.'); }).finally(() => { IK.busy = ''; IK.up = null; re(); scrollTo({ top: 0 }); });
      return; }
    const ap = e.target.closest('[data-bkapply]'); if (ap) { const k = ap.dataset.bkapply, v = ap.dataset.v;
      if (k === 'tujuan') { b.tujuan = v; b.step = 2; } else if (k === 'post') { b.src = 'ig'; b.post = v; b.step = 1; } else if (k === 'budget') { b.harian = Math.min(+v, ATUR.iklanHarianMaks); b.hari = +ap.dataset.h || 7; b.step = 2; } else if (k === 'teks') { b.teks = S.bzAI?.res?.teks_alternatif ? merek(S.bzAI.res.teks_alternatif) : b.teks; b.step = 1; }
      re(); el.querySelector('.bz-steps')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    const s = e.target.closest('[data-bksrc]'); if (s) { b.src = s.dataset.bksrc; return re(); }
    const p = e.target.closest('[data-bkpost]'); if (p) { b.post = b.post === p.dataset.bkpost ? '' : p.dataset.bkpost; return re(); }
    const h = e.target.closest('[data-bkharian]'); if (h) { b.harian = +h.dataset.bkharian; return re(); }
    const d = e.target.closest('[data-bkhari]'); if (d) { b.hari = +d.dataset.bkhari; return re(); }
    const m = e.target.closest('[data-bkmode]'); if (m) { const dariArea = bkLocs().filter(l => b.areas.includes(String(l.area))).map(l => l.id); b.pilihOutlet = m.dataset.bkmode === 'outlet'; if (b.pilihOutlet && !b.outlets.length) b.outlets = dariArea; return re(); }
    if (e.target.closest('[data-bksave]') && !IK.busy) { const { step, detail, drafId, file: _f, ...rest } = b, { src, ...lokal } = rest;
      try { localStorage.setItem('mk-iklan-draf', JSON.stringify({ ...lokal, drafId })); } catch {}
      IK.busy = 'simpan'; bkMsg = ''; re();
      const ikutFile = b.src === 'file' && BKF?.file && !BKF.bad?.length;   // file materi ikut disimpan (owner 16 Des)
      const tampil = () => { for (const bt of el.querySelectorAll('[data-bksave]')) bt.textContent = IK.up != null && IK.up < 100 ? `Mengunggah ${IK.up}%…` : 'Menyimpan…'; };
      (ikutFile ? bkUnggahFile(tampil).then(path => { rest.file = { path, name: BKF.name, size: BKF.size, type: BKF.file.type || '' }; }) : Promise.resolve())
      .then(() => CALL('mkIklan', { aksi: 'drafSimpan', id: drafId || '', draf: rest, ringkas: bkRingkas() })).finally(() => { IK.up = null; }).then(r => { b.drafId = r.id; bkMsg = '✓ Draf tersimpan'; DRAF = null; drafMuat(el);
          setTimeout(() => { if (bkMsg === '✓ Draf tersimpan' && BK === b && b.step < 3) { bkMsg = ''; re(); } }, 2500); })
        .catch(e2 => { bkMsg = errMsg(e2, 'Draf belum tersimpan.'); }).finally(() => { IK.busy = ''; re(); }); }
  };
}
// Klik di sub-tab Pengajuan & Approval
function ikEvents(el) {
  const re = () => vBuat(el);
  el.oninput = el.onchange = null;
  el.onclick = async e => {
    const sb = e.target.closest('[data-bzsub]'); if (sb) { S.bzSub = sb.dataset.bzsub; bkMsg = ''; return re(); }
    if (e.target.closest('.ik-body')?.contains(e.target) && e.target.closest('summary')) return;
    const mu = e.target.closest('[data-ikmatulang]'); if (mu) { const id = mu.dataset.ikmatulang; mu.disabled = true; mu.textContent = 'Memuat…'; return ikMatMuat(id); }
    const op = e.target.closest('[data-ikopen]'); if (op) { const id = op.dataset.ikopen, isOpen = !!op.closest('.ik-it.on'); IK.open = isOpen ? '_' : id; return re(); }
    const L = [...(IK.approval || []), ...(IK.milik || [])];
    const ia = e.target.closest('[data-ikai]'); if (ia && isPenyetuju()) { const id = ia.dataset.ikai, x = L.find(y => y.id === id); if (!x || IK.ai[id]?.busy) return;
      IK.ai[id] = { busy: true }; IK.open = id; aipStart('ik:' + id, !!(x.ringkas?.img || x.meta?.gambar || x.gambar), false); re();
      const stripMeta = r => { if (!r) return null; const { meta, ...q } = r; return q; };
      try { const res = await CALL('mkAnalisaIklan', { untuk: id, ulang: !!x.aiPenyetuju, konteks: bkKonteks(x.drafAI || { ringkas: x.ringkas }, { diajukan_oleh: x.diajukanNama, analisa_ai_saat_diajukan: stripMeta(x.aiPengaju) }) });
        [IK.approval, IK.milik].forEach(a => a?.forEach(y => { if (y.id === id) y.aiPenyetuju = res; })); IK.ai[id] = {}; if (!res.meta?.dariSimpanan) BIAYA = null; }
      catch (e2) { IK.ai[id] = { err: errMsg(e2, 'Analisa AI gagal, coba lagi.') }; }
      aipEnd('ik:' + id); return re(); }
    const apb = e.target.closest('[data-ap]'); if (apb) { const id = apb.dataset.id, a = apb.dataset.ap;
      if (a === 'tolak?') { IK.tolak = id; return re(); } if (a === 'x') { IK.tolak = ''; return re(); }
      const catatan = a === 'tolak' ? el.querySelector('[data-apnote]')?.value || '' : '';
      if (a === 'batal' && !confirm('Tarik pengajuan iklan ini?')) return;
      IK.busy = id; IK.msg = ''; re();
      let ok = false; try { await CALL('mkIklan', { aksi: a, id, catatan }); ok = true; } catch (e2) { IK.msg = errMsg(e2, 'Gagal menyimpan.'); }
      IK.busy = ''; IK.tolak = '';
      if (ok && a === 'setujui') { IK.open = id; return ikPasang(el, id); }   // disetujui → langsung dipasang ke Meta
      return ikDaftar(el); }
    const mb = e.target.closest('[data-ikmeta]'); if (mb && isPenyetuju() && !IK.busy) { const a = mb.dataset.ikmeta;
      if (a === 'aktifkan' && !confirm('Aktifkan iklan ini? Budget mulai terpakai setelah iklan lolos tinjauan Meta.')) return;
      if (mb.dataset.ulang && !confirm('Pasang ulang iklan ini sebagai kampanye baru di Meta? Budget mulai terpakai setelah iklan lolos tinjauan Meta (kecuali pemasangan diatur dijeda di Pengaturan).')) return;
      return ikPasang(el, mb.dataset.id, a); }
    const dtm = e.target.closest('[data-dftim]'); if (dtm) { const id = dtm.dataset.dftim; S.dfOpen = S.dfOpen === id ? '' : id;
      if (S.dfOpen && (!DFV[id] || DFV[id].err)) { DFV[id] = 'muat'; CALL('mkIklan', { aksi: 'drafLihat', id }).then(r => { DFV[id] = r; }).catch(e2 => { DFV[id] = { err: errMsg(e2, 'Draf gagal dibuka.') }; }).finally(() => { if (S.tab === 'buat' && S.bzSub === 'draf') re(); }); }
      return re(); }
    const dsl = e.target.closest('[data-dfsalin]'); if (dsl) { const V = DFV[dsl.dataset.dfsalin]; if (!V?.draf) return;
      if (bkIsi() && !BK.drafId && !confirm('Salin draf ini? Isian Buat iklan yang belum disimpan akan diganti.')) return;
      const { file, ...isi } = JSON.parse(JSON.stringify(V.draf)); delete isi.drafId; bkBaru(); bkInit(); Object.assign(BK, isi, { step: 1, detail: false });
      if (file?.url && BK.src === 'file') { try { const bl = await (await fetch(file.url)).blob(); await bkFile(new File([bl], file.name || 'materi', { type: file.type || bl.type })); } catch { bkMsg = 'File materi gagal disalin — pilih ulang filenya.'; } }
      bkSalin = `Disalin dari draf ${V.nama || 'tim'}. Klik Simpan draf untuk menyimpannya sebagai draf Anda.`;
      S.bzSub = 'buat'; re(); return scrollTo({ top: 0 }); }
    const dbk = e.target.closest('[data-dfbuka]'); if (dbk) { const id = dbk.dataset.dfbuka;
      if (bkIsi() && BK.drafId !== id && !BK.drafId && !confirm('Buka draf ini? Isian Buat iklan yang belum disimpan akan diganti.')) return;
      IK.busy = 'd' + id; IK.msg = ''; re();
      try { const r = await CALL('mkIklan', { aksi: 'drafBuka', id }); if (r.draf) { const { file, ...isi } = r.draf; bkBaru(); bkInit(); Object.assign(BK, isi, { step: 1, detail: false, drafId: id });
          if (file?.url && BK.src === 'file') { try { const bl = await (await fetch(file.url)).blob(); await bkFile(new File([bl], file.name || 'materi', { type: file.type || bl.type }));
              BKF.path = file.path; BKF.pathOf = BKF.name + '|' + BKF.size; } catch { bkMsg = 'File materi draf gagal dimuat — pilih ulang filenya.'; } }
          else if (file?.dev && BK.src === 'file') bkMsg = 'DEV: file draf tidak diunduh.';
          S.bzSub = 'buat'; } }
      catch (e2) { IK.msg = errMsg(e2, 'Draf gagal dibuka.'); }
      IK.busy = ''; re(); scrollTo({ top: 0 }); return; }
    const dhp = e.target.closest('[data-dfhapus]'); if (dhp) { const id = dhp.dataset.dfhapus; if (!confirm('Hapus draf ini? Draf yang dihapus tidak bisa dikembalikan.')) return;
      IK.busy = 'd' + id; IK.msg = ''; re();
      try { await CALL('mkIklan', { aksi: 'drafHapus', id }); DRAF = (DRAF || []).filter(x => x.id !== id); if (BK?.drafId === id) delete BK.drafId; } catch (e2) { IK.msg = errMsg(e2, 'Draf gagal dihapus.'); }
      IK.busy = ''; return re(); }
    if (e.target.closest('[data-dfbaru]')) { if (bkIsi() && !BK.drafId && !confirm('Mulai iklan baru? Isian yang belum disimpan akan hilang.')) return; bkBaru(); S.bzSub = 'buat'; re(); return scrollTo({ top: 0 }); }
    const ul = e.target.closest('[data-ikulang]'); if (ul) { const id = ul.dataset.ikulang; IK.busy = id; re();
      try { const r = await CALL('mkIklan', { aksi: 'draf', id }); if (r.draf) { BK = null; bkInit(); const { ganti: _g, ...isi } = r.draf; Object.assign(BK, isi, { step: 1, detail: false }); if (ul.dataset.ganti) BK.ganti = id; S.bzAI = null; S.bzSub = 'buat'; bkMsg = ''; } }
      catch (e2) { IK.msg = errMsg(e2, 'Draf gagal dimuat.'); }
      IK.busy = ''; re(); scrollTo({ top: 0 }); return; }
  };
}
