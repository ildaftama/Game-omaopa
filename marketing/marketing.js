'use strict';
// /marketing (owner 2026-12-15): metrik Instagram, iklan Meta dan Google Maps. Data dari satu dokumen privat
// forecastPlans/reference_00000000000000a0_0 (kind 'marketing'), diperbarui otomatis tiap pagi oleh
// integration/marketing-pull.mjs. Akses: semua akun Forecast aktif + akun Marketing (daftar di sini, disetujui Master).
import { getApps, getApp, initializeApp } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, updateDoc, getDocs, collection, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js';

const KEY = 'reference_00000000000000a0_0';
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
let D = null, S = { range: 28, tab: 'ringkasan', mapsMetric: 'imp', sort: ['imp', -1], open: null, revLoc: '', who: '' };
const gate = $('#mk-gate'), app = $('#mk-app');
function gateMsg(html) { gate.hidden = false; app.hidden = true; gate.innerHTML = `<div class="mk-card mk-gate-card mk-fade"><span class="mk-eyebrow">OMA OPA CAKERY</span><h1>Marketing</h1>${html}</div>`; }
async function decode(d) {
  const bytes = Uint8Array.from(atob(d.payload), c => c.charCodeAt(0));
  const raw = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), b => b.toString(16).padStart(2, '0')).join('');
  if (hash !== d.sha256) throw Error('checksum');
  const x = JSON.parse(new TextDecoder().decode(raw)); if (x.kind !== 'marketing') throw Error('kind'); return x;
}
function ready(data) { D = prep(data); gate.hidden = true; app.hidden = false; render(); }

if (DEV) {
  fetch('./.dev-data.json').then(r => r.json()).then(ready).catch(e => gateMsg(`<p class="mk-sub">Data uji lokal tidak ada: ${esc(e.message)}</p>`));
} else {
  const fbApp = getApps().some(a => a.name === '[DEFAULT]') ? getApp() : initializeApp({ apiKey: 'AIzaSyAJ8gae4YgP8FOk1VAA6EC2dFlwhzhV9wg', authDomain: 'oma-opa-game.firebaseapp.com', projectId: 'oma-opa-game', appId: '1:737187594894:web:07e8fdd4dbb2e5fa903fdf' });
  const auth = getAuth(fbApp), db = getFirestore(fbApp), DOMAIN = 'forecast.omaopa.fun';
  // Owner 2026-12-15: semua akun Forecast yang aktif boleh membuka /marketing; orang baru bisa daftar di sini
  // (menunggu persetujuan Master, lalu diberi peran Marketing atau peran lain).
  const idOk = id => /^[a-z0-9][a-z0-9._-]{2,29}$/.test(id), passOk = p => p.length >= 8 && /[a-z]/i.test(p) && /\d/.test(p);
  let mode = 'id', registering = null;
  $('#mk-signout').onclick = () => signOut(auth);
  const pw = (n, ac) => `<label>${n === 'pw2' ? 'Ulangi password' : 'Password'}<input name="${n}" type="password" autocomplete="${ac}" maxlength="64" required></label>`;
  const loginForm = (err = '') => {
    const e = err ? `<p class="mk-err" role="status">${esc(err)}</p>` : '<p class="mk-err" role="status"></p>';
    if (mode === 'register') return gateMsg(`<p class="mk-sub">Daftar akun. Akun aktif setelah disetujui Master.</p><form id="mk-register"><label>ID<input name="id" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30" required></label><small class="mk-hint">3–30 huruf kecil, angka, titik, garis bawah, atau strip.</small><label>Nama<input name="name" autocomplete="name" maxlength="40" required></label>${pw('pw', 'new-password')}<small class="mk-hint">Minimal 8 karakter, campuran huruf dan angka.</small>${pw('pw2', 'new-password')}<button class="mk-btn" type="submit">Daftar</button>${e}</form><p class="mk-alt"><button type="button" class="mk-link" data-mode="id">Sudah punya akun? Masuk</button></p>`);
    if (mode === 'phone') return gateMsg(`<p class="mk-sub">Masuk dengan nomor HP dan PIN (akun Master).</p><form id="mk-phone"><label>Nomor HP<input name="phone" inputmode="tel" autocomplete="tel" required></label><label>PIN<input name="pin" type="password" inputmode="numeric" autocomplete="current-password" required></label><button class="mk-btn" type="submit">Masuk</button>${e}</form><p class="mk-alt"><button type="button" class="mk-link" data-mode="id">Masuk dengan ID akun</button></p>`);
    gateMsg(`<p class="mk-sub">Masuk dengan akun Forecast atau akun Marketing.</p><form id="mk-login"><label>ID akun<input name="id" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>${pw('pw', 'current-password')}<button class="mk-btn" type="submit">Masuk</button>${e}</form><p class="mk-alt"><button type="button" class="mk-btn mk-btn-ghost" data-mode="register">Daftar akun baru</button></p><p class="mk-alt"><button type="button" class="mk-link" data-mode="phone">Masuk dengan nomor HP (khusus akun Master)</button></p>`);
  };
  gate.addEventListener('click', e => { const m = e.target.closest('[data-mode]'); if (m) { mode = m.dataset.mode; loginForm(); } });
  gate.addEventListener('submit', async e => {
    const f = e.target; if (!['mk-login', 'mk-register', 'mk-phone'].includes(f.id)) return; e.preventDefault();
    const b = f.querySelector('button[type=submit]'), say = m => { f.querySelector('.mk-err').textContent = m; };
    if (f.id === 'mk-phone') {
      let ph = f.elements.phone.value.replace(/\D/g, ''); if (ph.startsWith('0')) ph = '62' + ph.slice(1); else if (ph.startsWith('8')) ph = '62' + ph;
      b.disabled = true; say('Memeriksa akun…');
      try { await signInWithEmailAndPassword(auth, ph + '@phone.omaopa.fun', f.elements.pin.value); } catch { say('Nomor HP atau PIN tidak cocok.'); b.disabled = false; }
      return;
    }
    const id = f.elements.id.value.trim().toLowerCase(), p1 = f.elements.pw.value;
    if (f.id === 'mk-login') {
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
    gateMsg('<p class="mk-sub">Memeriksa akses…</p><div class="mk-bar"><i></i></div>');
    try {
      if (registering) await registering.catch(() => {});
      const P = window.ForecastRolePolicy;
      let role = null, raw = null;
      if (!String(user.email || '').endsWith('@' + DOMAIN)) { const s = await getDoc(doc(db, 'staff', user.uid)); raw = s.exists() ? s.data() : null; role = P.allowed(raw) ? raw : null; }
      else { const s = await getDoc(doc(db, 'forecastUsers', user.uid)); raw = s.exists() ? s.data() : null; role = P.fromUser(raw); }
      $('#mk-name').textContent = role?.name || raw?.name || '';
      if (!role) return waitMsg(raw?.status === 'pending' ? 'Akun Anda sudah terdaftar dan menunggu persetujuan Master.' : raw?.status === 'disabled' ? 'Akun ini dinonaktifkan Master.' : 'Akun ini belum punya akses. Hubungi Master.');
      ME = { uid: user.uid, master: role.master === true, db };
      if (ME.master) { const t = document.createElement('button'); t.type = 'button'; t.dataset.tab = 'akun'; t.innerHTML = 'Akun <b id="mk-pend-badge" hidden></b>'; $('.mk-tabs').append(t); pendingBadge(); }
      gateMsg('<p class="mk-sub">Mengunduh data marketing…</p><div class="mk-bar"><i></i></div>');
      const s = await getDoc(doc(db, 'forecastPlans', KEY));
      if (!s.exists()) return gateMsg('<p class="mk-sub">Data marketing belum tersedia. Pembaruan otomatis pertama belum berjalan.</p>');
      ready(await decode(s.data()));
    } catch (e) { gateMsg(e?.code === 'permission-denied' ? '<p class="mk-sub">Akun ini belum bisa membaca data marketing. Hubungi Master.</p>' : `<p class="mk-sub">Data belum bisa dibuka (${esc(e.code || e.message)}). Coba muat ulang.</p>`); }
  });
}

// ---------- akun (khusus Master) ----------
let ME = null, ACC = null, accMsg = '';
const ROLE_OPTS = [['marketing', 'Marketing'], ['guest', 'Tamu'], ['analyst', 'Data Analis']];
async function loadAccounts() { const q = await getDocs(collection(ME.db, 'forecastUsers')); ACC = q.docs.map(d => ({ uid: d.id, ...d.data() })); return ACC; }
async function pendingBadge() { try { const n = (await loadAccounts()).filter(u => u.status === 'pending').length, b = $('#mk-pend-badge'); if (b) { b.hidden = !n; b.textContent = n; } } catch {} }
function vAkun(el) {
  if (!ME?.master) { el.innerHTML = ''; return; }
  const draw = () => {
    const pend = (ACC || []).filter(u => u.status === 'pending'), mk = (ACC || []).filter(u => u.role === 'marketing' && u.status !== 'pending');
    const row = (u, acts) => `<div class="mk-acc" data-uid="${esc(u.uid)}"><div><b>${esc(u.name || u.id)}</b><small>ID: ${esc(u.id)}${u.status === 'disabled' ? ' · nonaktif' : ''}</small></div><div class="mk-acc-acts">${acts}</div></div>`;
    el.innerHTML = `<article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Menunggu persetujuan</h2><p>Akun yang daftar sendiri dari halaman ini atau dari Forecast. Pilih peran lalu setujui.</p></div></div>
      ${ACC == null ? '<p class="mk-empty">Memuat akun…</p>' : pend.length ? pend.map(u => row(u, `<select data-role aria-label="Peran">${ROLE_OPTS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><button type="button" class="mk-btn" data-act="ok">Setujui</button><button type="button" class="mk-quiet" data-act="no">Tolak</button>`)).join('') : '<p class="mk-empty">Tidak ada pendaftaran baru.</p>'}</article>
      <article class="mk-card"><div class="mk-card-head"><div><h2>Akun Marketing</h2><p>Hanya bisa membuka halaman ini. Akun Forecast lain otomatis ikut bisa membuka halaman ini.</p></div></div>
      ${mk.length ? mk.map(u => row(u, u.status === 'active' ? '<button type="button" class="mk-quiet" data-act="off">Nonaktifkan</button>' : '<button type="button" class="mk-quiet" data-act="on">Aktifkan lagi</button>')).join('') : '<p class="mk-empty">Belum ada akun Marketing.</p>'}
      <p class="mk-note" role="status">${esc(accMsg)}</p><p class="mk-note">Peran lain (Forecaster, Admin CS, dll.) tetap diatur di Forecast › Pengaturan › Akun.</p></article>`;
  };
  draw(); if (ACC == null) loadAccounts().then(draw, () => { accMsg = 'Daftar akun belum bisa dimuat.'; draw(); });
  el.onclick = async e => {
    const btn = e.target.closest('[data-act]'); if (!btn) return; const box = btn.closest('[data-uid]'), uid = box.dataset.uid, u = ACC.find(x => x.uid === uid), act = btn.dataset.act;
    const patch = act === 'ok' ? { status: 'active', role: box.querySelector('[data-role]').value, approvedBy: ME.uid } : act === 'no' || act === 'off' ? { status: 'disabled' } : { status: 'active' };
    el.querySelectorAll('button').forEach(b => b.disabled = true);
    try { await updateDoc(doc(ME.db, 'forecastUsers', uid), patch); Object.assign(u, patch); accMsg = act === 'ok' ? `${u.name || u.id} disetujui sebagai ${ROLE_OPTS.find(r => r[0] === patch.role)[1]}.` : act === 'on' ? `${u.name || u.id} aktif lagi.` : `${u.name || u.id} dinonaktifkan.`; }
    catch { accMsg = 'Perubahan belum tersimpan. Periksa koneksi lalu coba lagi.'; }
    draw(); pendingBadge();
  };
}

// ---------- persiapan data ----------
function prep(x) {
  const g = x.gbp || {}, m = x.meta || {};
  const locs = (g.locations || []).filter(l => g.perLoc?.[l.id]);
  const n = locs.length ? g.perLoc[locs[0].id].maps.length : 0;
  const tot = { imp: new Array(n).fill(0), search: new Array(n).fill(0), maps: new Array(n).fill(0), dir: new Array(n).fill(0), call: new Array(n).fill(0), web: new Array(n).fill(0) };
  for (const l of locs) { const s = g.perLoc[l.id]; for (let i = 0; i < n; i++) { tot.search[i] += s.search[i]; tot.maps[i] += s.maps[i]; tot.dir[i] += s.dir[i]; tot.call[i] += s.call[i]; tot.web[i] += s.web[i]; tot.imp[i] += s.search[i] + s.maps[i]; } l.imp = s.search.map((v, i) => v + s.maps[i]); }
  const gDates = Array.from({ length: n }, (_, i) => addDays(g.start, i));
  // Google mengisi hari terakhir secara bertahap: abaikan hari ekor yang < 60% median 14 hari sebelumnya.
  let li = n - 1; while (li > 14) { const med = tot.imp.slice(li - 14, li).sort((a, b) => a - b)[7]; if (tot.imp[li] >= med * .6) break; li--; }
  const gLast = gDates[li] || g.last;
  // Instagram & iklan → deret harian
  const ig = m.ig || null, igLast = ig ? Object.keys(ig.reach || {}).sort().at(-1) : null;
  const adsByDay = {}; for (const r of m.ads?.daily || []) { const a = (adsByDay[r.d] ||= { spend: 0, imp: 0, link: 0 }); a.spend += r.spend; a.imp += r.imp; a.link += r.link; }
  const reviewsMonth = {}; for (const [mo, per] of Object.entries(g.reviews?.byMonth || {})) { const t = [0, 0, 0]; for (const v of Object.values(per)) { t[0] += v[0]; t[1] += v[1]; t[2] += v[2]; } reviewsMonth[mo] = t; }
  const locById = Object.fromEntries((g.locations || []).map(l => [l.id, l]));
  return { raw: x, until: x.until, updatedAt: x.updatedAt, g, m, locs, locById, tot, gDates, gLast, ig, igLast, adsByDay, adsLast: x.until, reviewsMonth };
}
// Jendela periode: [start..end] dan pembanding tahun lalu (364 hari = hari yang sama).
function win(end, days) { return { a: addDays(end, -(days - 1)), b: end, pa: addDays(end, -(days - 1) - 364), pb: addDays(end, -364) }; }
const gIdx = d => daysBetween(D.g.start, d);
function gSum(arr, a, b) { const i0 = gIdx(a), i1 = gIdx(b); if (i0 < 0) return null; let s = 0; for (let i = Math.max(0, i0); i <= Math.min(arr.length - 1, i1); i++) s += arr[i]; return s; }
function mapSum(obj, a, b, key) { let s = 0, any = false; for (let d = a; d <= b; d = addDays(d, 1)) { const v = obj[d]; if (v !== undefined) { any = true; s += key ? v[key] : v; } } return any ? s : null; }
const igFirst = () => D.ig ? Object.keys(D.ig.reach).sort()[0] : null;
function pct(a, b) { if (a == null || b == null || !b) return null; return (a / b - 1) * 100; }
function delta(p, label = 'vs tahun lalu', invert = false) {
  if (p == null || !isFinite(p)) return `<span class="mk-delta flat" title="Pembanding belum tersedia">—</span>`;
  const up = p >= 0.5, down = p <= -0.5, good = invert ? down : up, bad = invert ? up : down;
  return `<span class="mk-delta ${good ? 'up' : bad ? 'down' : 'flat'}" title="${label}">${up ? '▲' : down ? '▼' : '•'} ${Math.abs(p).toFixed(Math.abs(p) < 10 ? 1 : 0).replace('.', ',')}%</span>`;
}

// ---------- grafik (SVG ringan + tooltip) ----------
const tip = $('#mk-tip');
function showTip(e, html) { tip.innerHTML = html; tip.hidden = false; const w = tip.offsetWidth, h = tip.offsetHeight; let x = e.clientX + 14, y = e.clientY - h - 10; if (x + w > innerWidth - 8) x = e.clientX - w - 14; if (y < 8) y = e.clientY + 16; tip.style.left = x + 'px'; tip.style.top = y + 'px'; }
const hideTip = () => { tip.hidden = true; };
function niceMax(v) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }
// Kelompokkan deret harian (tanggal → nilai) menjadi titik harian / mingguan / bulanan.
function bucket(dates, vals, days) {
  if (days <= 31) return dates.map((d, i) => ({ k: d, label: dLabel(d), v: vals[i] }));
  if (days <= 120) { const out = []; for (let i = dates.length; i > 0; i -= 7) { const j = Math.max(0, i - 7); out.unshift({ k: dates[j], label: dLabel(dates[j]) + '–' + dLabel(dates[i - 1]), v: vals.slice(j, i).reduce((a, b) => a + (b ?? 0), 0), partial: i - j < 7 }); } return out; }
  const m = new Map(); dates.forEach((d, i) => { const k = d.slice(0, 7); const o = m.get(k) || { k, label: mLabel(k + '-01'), v: 0 }; o.v += vals[i] ?? 0; m.set(k, o); }); return [...m.values()];
}
function lineChart(el, { pts, ly, name, fmtV = fmt, h = 220, color = 'var(--s1)' }) {
  const W = Math.max(280, el.clientWidth || 600), H = h, L = 46, R = 10, T = 12, B = 24, n = pts.length;
  if (!n) { el.innerHTML = '<p class="mk-empty">Belum ada data.</p>'; return; }
  const max = niceMax(Math.max(...pts.map(p => p.v || 0), ...(ly || []).map(p => p?.v || 0)));
  const x = i => L + (n === 1 ? (W - L - R) / 2 : i * (W - L - R) / (n - 1)), y = v => T + (H - T - B) * (1 - v / max);
  const path = arr => arr.map((p, i) => p && p.v != null ? `${i && arr[i - 1]?.v != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}` : '').join('');
  let g = '';
  for (let k = 0; k <= 4; k++) { const v = max * k / 4, yy = y(v); g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="var(--grid)"/><text x="${L - 8}" y="${yy + 3.5}" text-anchor="end">${compact(v)}</text>`; }
  const step = Math.ceil(n / Math.max(2, Math.floor((W - L) / 70)));
  pts.forEach((p, i) => { if (i % step === 0 || i === n - 1 && n - 1 - (Math.floor((n - 1) / step) * step) > step / 2) g += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(p.label.split('–')[0])}</text>`; });
  const area = `${path(pts)}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(name)}"><defs><linearGradient id="gf${el.id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#2a6fcf" stop-opacity=".16"/><stop offset="1" stop-color="#2a6fcf" stop-opacity="0"/></linearGradient></defs>${g}
    ${ly ? `<path d="${path(ly)}" fill="none" stroke="var(--ly)" stroke-width="1.6" stroke-dasharray="4 4"/>` : ''}
    <path d="${area}" fill="url(#gf${el.id})"/><path d="${path(pts)}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <line class="xh" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="#b8c3d3" stroke-width="1" visibility="hidden"/><circle class="dot" r="4.5" fill="${color}" stroke="#fff" stroke-width="2" visibility="hidden"/>
    <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent"/></svg>`;
  const svg = el.firstElementChild, xh = svg.querySelector('.xh'), dot = svg.querySelector('.dot');
  svg.addEventListener('pointermove', e => {
    const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) * W / r.width, i = Math.max(0, Math.min(n - 1, Math.round((px - L) / ((W - L - R) / Math.max(1, n - 1)))));
    const p = pts[i]; xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('visibility', 'visible'); dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(p.v || 0)); dot.setAttribute('visibility', 'visible');
    const l = ly?.[i];
    showTip(e, `<b>${esc(p.label)}</b>${p.partial ? ' <span style="opacity:.7">(belum penuh)</span>' : ''}<div class="t-row"><span><i style="background:#5b93e0"></i>${esc(name)}</span><b>${fmtV(p.v)}</b></div>${l && l.v != null ? `<div class="t-row"><span><i style="background:#9aa7b8"></i>Tahun lalu</span><b>${fmtV(l.v)}</b></div>` : ''}`);
  });
  svg.addEventListener('pointerleave', () => { hideTip(); xh.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); });
}
function barChart(el, { pts, name, fmtV = fmt, h = 200, stack = null }) {
  const W = Math.max(280, el.clientWidth || 600), H = h, L = 46, R = 6, T = 10, B = 24, n = pts.length;
  if (!n) { el.innerHTML = '<p class="mk-empty">Belum ada data.</p>'; return; }
  const max = niceMax(Math.max(...pts.map(p => p.v || 0))), bw = Math.max(3, Math.min(34, (W - L - R) / n - 4));
  const x = i => L + (i + .5) * (W - L - R) / n, y = v => T + (H - T - B) * (1 - v / max);
  let g = '';
  for (let k = 0; k <= 4; k++) { const v = max * k / 4, yy = y(v); g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="var(--grid)"/><text x="${L - 8}" y="${yy + 3.5}" text-anchor="end">${compact(v)}</text>`; }
  const step = Math.ceil(n / Math.max(2, Math.floor((W - L) / 52)));
  const bar = (cx, y0, y1, c, top) => { const hgt = Math.max(0, y1 - y0); if (hgt < .5) return ''; const r = top ? Math.min(4, bw / 2, hgt) : 0; return `<path d="M${cx - bw / 2},${y1}V${y0 + r}q0,-${r} ${r},-${r}H${cx + bw / 2 - r}q${r},0 ${r},${r}V${y1}Z" fill="${c}"/>`; };
  pts.forEach((p, i) => {
    const cx = x(i);
    if (stack) { const a = p.a || 0, yA = y(a), yT = y(p.v || 0); g += bar(cx, yA, y(0), stack[0], !(p.v - a)); if (p.v - a > 0) g += bar(cx, yT, yA - 2, stack[1], true); }
    else g += bar(cx, y(p.v || 0), y(0), 'var(--s1)', true);
    if (i % step === 0) g += `<text x="${cx}" y="${H - 6}" text-anchor="middle">${esc(p.label)}</text>`;
    g += `<rect data-i="${i}" x="${cx - (W - L - R) / n / 2}" y="0" width="${(W - L - R) / n}" height="${H - B}" fill="transparent"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(name)}">${g}</svg>`;
  el.firstElementChild.addEventListener('pointermove', e => { const i = e.target.dataset?.i; if (i == null) return hideTip(); const p = pts[i]; showTip(e, p.tip || `<b>${esc(p.label)}</b><div class="t-row"><span>${esc(name)}</span><b>${fmtV(p.v)}</b></div>`); });
  el.firstElementChild.addEventListener('pointerleave', hideTip);
}
function spark(vals, ly) {
  const n = vals.length; if (n < 2) return '';
  const max = Math.max(...vals, ...(ly || []).filter(v => v != null), 1), W = 200, H = 34, x = i => i * W / (n - 1), y = v => H - 2 - (H - 4) * v / max;
  const p = a => a.map((v, i) => v == null ? '' : `${i && a[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${ly ? `<path d="${p(ly)}" fill="none" stroke="var(--ly)" stroke-width="1.3" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>` : ''}<path d="${p(vals)}" fill="none" stroke="var(--s1)" stroke-width="1.8" vector-effect="non-scaling-stroke"/></svg>`;
}

// ---------- perhitungan per periode ----------
function gbpSeries(key, days) {
  const end = D.gLast, w = win(end, days), dates = [], cur = [], ly = [];
  for (let d = w.a; d <= w.b; d = addDays(d, 1)) { dates.push(d); const i = gIdx(d), j = gIdx(addDays(d, -364)); cur.push(D.tot[key][i] ?? 0); ly.push(j >= 0 ? D.tot[key][j] : null); }
  return { dates, cur, ly, w };
}
function igSeries(days) {
  if (!D.ig) return null; const end = D.igLast, w = win(end, days), dates = [], cur = [], ly = [], f = igFirst();
  for (let d = w.a; d <= w.b; d = addDays(d, 1)) { dates.push(d); cur.push(D.ig.reach[d] ?? 0); const p = addDays(d, -364); ly.push(p >= f ? (D.ig.reach[p] ?? 0) : null); }
  return { dates, cur, ly, w };
}
function adsSeries(days) {
  const end = D.adsLast, w = win(end, days), dates = [], cur = [], prev = [];
  for (let d = w.a; d <= w.b; d = addDays(d, 1)) { dates.push(d); cur.push(D.adsByDay[d]?.spend ?? 0); prev.push(D.adsByDay[addDays(d, -days)]?.spend ?? 0); }
  return { dates, cur, prev, w };
}
const fullLy = s => s.ly.every(v => v != null);
function reviewsIn(a, b) {
  let n = 0, rep = 0, st = 0; for (const [mo, t] of Object.entries(D.reviewsMonth)) { if (mo >= a.slice(0, 7) && mo <= b.slice(0, 7)) { n += t[0]; rep += t[1]; st += t[2]; } }
  return { n, rep, avg: n ? st / n : 0 };
}

// ---------- tampilan ----------
const view = () => $('#mk-view');
function render() {
  hideTip();
  document.querySelectorAll('[data-range]').forEach(b => b.classList.toggle('on', +b.dataset.range === S.range));
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  const ageH = (Date.now() - new Date(D.updatedAt)) / 36e5, fr = $('#mk-fresh');
  fr.textContent = `Diperbarui ${new Date(D.updatedAt).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`; fr.classList.toggle('stale', ageH > 36);
  const unrep = (D.g.reviews?.unanswered || []).length, badge = $('#mk-unrep-badge'); badge.hidden = !unrep; badge.textContent = unrep;
  const fn = { ringkasan: vRingkasan, maps: vMaps, ulasan: vUlasan, ig: vIg, iklan: vIklan, akun: vAkun }[S.tab] || vRingkasan;
  view().innerHTML = ''; view().onclick = null; view().className = 'mk-fade'; fn(view()); void view().offsetWidth;
}
document.addEventListener('click', e => {
  const r = e.target.closest('[data-range]'); if (r) { S.range = +r.dataset.range; S.open = null; return render(); }
  const t = e.target.closest('[data-tab]'); if (t) { S.tab = t.dataset.tab; S.open = null; return render(); }
  const go = e.target.closest('[data-go]'); if (go) { S.tab = go.dataset.go; S.open = null; scrollTo({ top: 0, behavior: 'smooth' }); return render(); }
});
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => D && render(), 180); });

function kpi({ label, src, val, d, foot, sp, go }) { return `<article class="mk-card mk-kpi"${go ? ` data-go="${go}"` : ''}><div class="k-top"><span class="k-label">${label}</span><span class="mk-src">${src}</span></div><div class="k-val">${val}</div><div class="k-foot"><span>${foot}</span>${d}</div>${sp || ''}</article>`; }
const short = arr => { if (arr.length <= 60) return arr; const k = Math.ceil(arr.length / 60), o = []; for (let i = 0; i < arr.length; i += k) o.push(arr.slice(i, i + k).reduce((a, b) => a == null || b == null ? null : a + b, 0)); return o; };
const rangeText = w => `${dLabel(w.a)} – ${dLabel(w.b)}`;

function kpiBlock() {
  const days = S.range, imp = gbpSeries('imp', days), dir = gbpSeries('dir', days), call = gbpSeries('call', days), ig = igSeries(days), ads = adsSeries(days);
  const yo = s => fullLy(s) ? pct(sum(s.cur), sum(s.ly)) : null;
  const rv = reviewsIn(imp.w.a, imp.w.b);
  const out = [
    kpi({ label: 'Dilihat di Google', src: 'MAPS', val: compact(sum(imp.cur)), d: delta(yo(imp)), foot: 's.d. ' + dLabel(D.gLast), sp: spark(short(imp.cur), fullLy(imp) ? short(imp.ly) : null), go: 'maps' }),
    kpi({ label: 'Klik rute ke outlet', src: 'MAPS', val: compact(sum(dir.cur)), d: delta(yo(dir)), foot: 's.d. ' + dLabel(D.gLast), sp: spark(short(dir.cur), fullLy(dir) ? short(dir.ly) : null), go: 'maps' }),
    kpi({ label: 'Klik telepon', src: 'MAPS', val: compact(sum(call.cur)), d: delta(yo(call)), foot: 's.d. ' + dLabel(D.gLast), sp: spark(short(call.cur), fullLy(call) ? short(call.ly) : null), go: 'maps' }),
    ig ? kpi({ label: 'Jangkauan Instagram', src: 'IG', val: compact(sum(ig.cur)), d: delta(yo(ig)), foot: '@' + esc(D.ig.username), sp: spark(short(ig.cur), fullLy(ig) ? short(ig.ly) : null), go: 'ig' }) : '',
    kpi({ label: 'Belanja iklan Meta', src: 'ADS', val: rp(sum(ads.cur)), d: delta(pct(sum(ads.cur), sum(ads.prev)), 'vs periode sebelumnya', false), foot: 'vs periode sebelumnya', sp: spark(short(ads.cur)), go: 'iklan' }),
    kpi({ label: 'Ulasan Google', src: 'MAPS', val: `${rv.n ? rv.avg.toFixed(2).replace('.', ',') : '—'}<span style="font-size:14px;color:var(--faint);font-weight:500"> ★ · ${fmt(rv.n)} ulasan</span>`, d: `<span class="mk-delta ${rv.n && rv.rep / rv.n < .5 ? 'down' : 'up'}" title="Ulasan yang sudah dibalas">${rv.n ? Math.round(rv.rep / rv.n * 100) : 0}% dibalas</span>`, foot: 'ulasan ' + (imp.w.a.slice(0, 7) === imp.w.b.slice(0, 7) ? mLabel(imp.w.b) : mLabel(imp.w.a) + ' – ' + mLabel(imp.w.b)), go: 'ulasan' }),
  ];
  return `<div class="mk-grid mk-kpis">${out.join('')}</div>`;
}

function insights() {
  const L = [], days = S.range, end = D.gLast, w = win(end, days);
  // Balasan ulasan 90 hari
  const r90 = reviewsIn(addDays(D.until, -89), D.until), un = (D.g.reviews?.unanswered || []);
  if (r90.n) { const p = r90.rep / r90.n; L.push([p < .5 ? 'bad' : 'good', p < .5 ? '!' : '✓', `${Math.round(p * 100)}% ulasan Google 3 bulan terakhir sudah dibalas.`, p < .5 ? `${un.length} ulasan menunggu balasan, ${un.filter(x => x.s <= 3).length} di antaranya bintang 1–3. Balasan ulasan ikut menentukan peringkat di Maps.` : 'Pertahankan: balas ulasan baru maksimal 2 hari.']); }
  // Outlet klik rute naik/turun
  if (D.gDates.length > 364 + days) {
    const rows = D.locs.filter(l => l.status === 'OPEN').map(l => { const s = D.g.perLoc[l.id]; const c = gSum(s.dir, w.a, w.b), p = gSum(s.dir, w.pa, w.pb); return { l, c, p, d: pct(c, p) }; }).filter(r => r.p >= 25 && r.d != null).sort((a, b) => a.d - b.d);
    if (rows.length) { const lo = rows[0], hi = rows.at(-1); L.push(['bad', '▼', `Klik rute paling turun: ${esc(lo.l.short)} (${lo.d.toFixed(0)}% vs tahun lalu).`, `${fmt(lo.c)} klik rute dalam ${days} hari, tahun lalu ${fmt(lo.p)}.`]); if (hi.d > 0) L.push(['good', '▲', `Klik rute paling naik: ${esc(hi.l.short)} (+${hi.d.toFixed(0)}%).`, `${fmt(hi.c)} klik rute dalam ${days} hari, tahun lalu ${fmt(hi.p)}.`]); }
    const call = gbpSeries('call', days); if (fullLy(call)) { const p = pct(sum(call.cur), sum(call.ly)); if (p < -20) L.push(['bad', '☎', `Klik telepon turun ${Math.abs(p).toFixed(0)}% dibanding tahun lalu.`, 'Periksa nomor telepon di profil Google tiap outlet masih aktif dan diangkat.']); }
  }
  // Kata kunci
  const kw = D.g.keywords || []; if (kw.length) { const tot = sum(kw.map(k => k[1])), br = sum(kw.filter(k => /oma|opa/.test(k[0])).map(k => k[1])); L.push(['info', 'G', `${Math.round(br / tot * 100)}% pencarian yang menemukan outlet memakai nama merek.`, 'Pencarian umum seperti "toko roti terdekat" masih kecil — ruang untuk pelanggan baru.']); }
  // Iklan
  const months = new Set(); for (let d = addDays(D.adsLast, -(days - 1)); d <= D.adsLast; d = addDays(d, 1)) months.add(d.slice(0, 7));
  const camps = (D.m.ads?.campaigns || []).filter(c => months.has(c.m)), sp = sum(camps.map(c => c.spend)), aw = sum(camps.filter(c => /AWARENESS|REACH/.test(c.obj)).map(c => c.spend));
  if (sp > 0) L.push([aw / sp > .6 ? 'bad' : 'info', 'Rp', `${Math.round(aw / sp * 100)}% belanja iklan bertujuan Awareness.`, 'Awareness membeli jangkauan murah, tapi jarang mendorong kunjungan. Traffic ke Google Maps/WhatsApp lebih dekat ke penjualan.']);
  else L.push(['info', 'Rp', 'Belum ada belanja iklan Meta di periode ini.', '']);
  // Postingan terbaik
  if (D.ig) { const a = addDays(D.igLast, -(days - 1)), best = D.ig.posts.filter(p => p.d >= a).sort((x, y) => y.reach - x.reach)[0]; if (best) L.push(['good', '★', `Postingan terbaik: ${fmt(best.reach)} jangkauan.`, `${esc(best.cap.slice(0, 90))}${best.cap.length > 90 ? '…' : ''}`]); }
  return `<ul class="mk-insights">${L.slice(0, 6).map(([c, ic, t, s]) => `<li><span class="ic ${c}">${ic}</span><div>${t}${s ? `<small>${s}</small>` : ''}</div></li>`).join('')}</ul>`;
}

function vRingkasan(el) {
  el.innerHTML = kpiBlock() + `<div class="mk-grid mk-two"><article class="mk-card"><div class="mk-card-head"><div><h2>Dilihat di Google</h2><p>Penelusuran + Maps, semua outlet</p></div><div class="mk-legend"><span><i style="background:var(--s1)"></i>Periode ini</span><span><i class="dash"></i>Tahun lalu</span></div></div><div class="mk-chart" id="c-imp"></div></article><article class="mk-card"><div class="mk-card-head"><div><h2>Sorotan</h2><p>Dihitung otomatis dari data periode ini</p></div></div>${insights()}</article></div>` + (D.ig ? `<article class="mk-card"><div class="mk-card-head"><div><h2>Jangkauan Instagram</h2><p>@${esc(D.ig.username)} · akun yang dijangkau per hari</p></div><div class="mk-legend"><span><i style="background:var(--s1)"></i>Periode ini</span><span><i class="dash"></i>Tahun lalu</span></div></div><div class="mk-chart" id="c-ig"></div></article>` : '');
  const s = gbpSeries('imp', S.range), b = bucket(s.dates, s.cur, S.range), bl = fullLy(s) ? bucket(s.dates, s.ly, S.range) : null;
  lineChart($('#c-imp'), { pts: b, ly: bl, name: 'Dilihat' });
  if (D.ig) { const i = igSeries(S.range); lineChart($('#c-ig'), { pts: bucket(i.dates, i.cur, S.range), ly: fullLy(i) ? bucket(i.dates, i.ly, S.range) : null, name: 'Jangkauan', h: 190 }); }
}

// ---- Google Maps ----
function vMaps(el) {
  const days = S.range, end = D.gLast, w = win(end, days), canLy = gIdx(w.pa) >= 0;
  const M = { imp: ['Dilihat', 'imp'], dir: ['Klik rute', 'dir'], call: ['Telepon', 'call'], web: ['Klik website', 'web'] };
  const rows = D.locs.map(l => { const s = D.g.perLoc[l.id]; const r = { l };
    for (const k of ['imp', 'dir', 'call']) { const arr = k === 'imp' ? l.imp : s[k]; r[k] = gSum(arr, w.a, w.b) || 0; r[k + 'P'] = canLy ? gSum(arr, w.pa, w.pb) : null; r[k + 'D'] = pct(r[k], r[k + 'P']); }
    const un = (D.g.reviews?.unanswered || []).filter(x => x.loc === l.id).length; r.un = un; r.rating = l.rating; r.reviews = l.reviews; r.name = l.short; return r; });
  const [sk, sd] = S.sort; rows.sort((a, b) => sk === 'name' ? a.name.localeCompare(b.name) * sd : ((a[sk] ?? -1e9) - (b[sk] ?? -1e9)) * sd);
  const maxImp = Math.max(...rows.map(r => r.imp), 1);
  const th = (k, t) => `<th data-sort="${k}" class="${sk === k ? 'sorted' : ''}">${t}${sk === k ? (sd < 0 ? ' ↓' : ' ↑') : ''}</th>`;
  const kw = D.g.keywords || [], tot = sum(kw.map(k => k[1])) || 1, brand = kw.filter(k => /oma|opa/.test(k[0])), gen = kw.filter(k => !/oma|opa/.test(k[0])), bShare = sum(brand.map(k => k[1])) / tot;
  el.innerHTML = `<article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Tren Google Maps</h2><p>Semua outlet · ${rangeText(w)}${canLy ? '' : ' · data tahun lalu belum tersedia untuk rentang ini'}</p></div><div class="mk-seg" id="mk-mseg">${Object.entries(M).map(([k, v]) => `<button type="button" data-m="${k}" class="${S.mapsMetric === k ? 'on' : ''}">${v[0]}</button>`).join('')}</div></div><div class="mk-chart" id="c-maps"></div><div class="mk-legend" style="margin-top:8px"><span><i style="background:var(--s1)"></i>Periode ini</span><span><i class="dash"></i>Tahun lalu (hari yang sama)</span></div></article>
  <article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Per outlet</h2><p>Klik baris untuk melihat tren dan ulasan outlet · Δ = dibanding ${days} hari yang sama tahun lalu</p></div></div>
  <div class="mk-table-wrap"><table class="mk-table" id="mk-otable"><thead><tr>${th('name', 'Outlet')}${th('imp', 'Dilihat')}${th('impD', 'Δ')}${th('dir', 'Klik rute')}${th('dirD', 'Δ')}${th('call', 'Telepon')}${th('rating', 'Rating')}${th('un', 'Belum dibalas')}</tr></thead><tbody>
  ${rows.map(r => `<tr class="row${S.open === r.l.id ? ' open' : ''}" data-loc="${r.l.id}"><td class="name">${esc(r.l.short)}<small>${esc(r.l.city)}${r.l.status && r.l.status !== 'OPEN' ? ' · ' + (r.l.status === 'CLOSED_TEMPORARILY' ? 'tutup sementara' : 'tutup') : ''}</small></td><td>${fmt(r.imp)}<span class="mk-bar-in" style="width:${Math.round(r.imp / maxImp * 46)}px"></span></td><td>${delta(r.impD)}</td><td>${fmt(r.dir)}</td><td>${delta(r.dirD)}</td><td>${fmt(r.call)}</td><td>${r.rating ? r.rating.toFixed(1).replace('.', ',') + ' <span class="muted">(' + fmt(r.reviews) + ')</span>' : '<span class="muted">—</span>'}</td><td>${r.un ? `<span class="mk-chip ${r.un >= 10 ? 'bad' : 'warn'}">${r.un}</span>` : '<span class="muted">0</span>'}</td></tr>${S.open === r.l.id ? `<tr class="mk-detail"><td colspan="8"><div class="mk-detail-grid"><div><div class="mk-card-head" style="margin-bottom:6px"><h3>${esc(r.l.title)}</h3>${r.l.maps ? `<a class="mk-pill-link" href="${esc(r.l.maps)}" target="_blank" rel="noopener">Buka di Google Maps ↗</a>` : ''}</div><div class="mk-chart" id="c-loc"></div></div><div><h3 style="margin-bottom:8px">Ulasan terbaru</h3><div class="mk-reviews">${reviewCards(D.g.reviews.recent.filter(x => x.loc === r.l.id).slice(0, 4))}</div></div></div></td></tr>` : ''}`).join('')}
  </tbody></table></div><p class="mk-note">Data Google tertinggal ±3 hari (terakhir ${dLabelY(D.gLast)}). Kolom "Belum dibalas" menghitung ulasan 120 hari terakhir.</p></article>
  <article class="mk-card"><div class="mk-card-head"><div><h2>Kata kunci pencarian</h2><p>6 bulan terakhir · kata yang membuat profil outlet muncul</p></div></div>
  <div class="mk-legend"><span><i class="box" style="background:var(--s1)"></i>Nama merek ${Math.round(bShare * 100)}%</span><span><i class="box" style="background:var(--s2)"></i>Pencarian umum ${Math.round((1 - bShare) * 100)}%</span></div>
  <div class="mk-split"><i style="width:${bShare * 100}%;background:var(--s1)"></i><i style="flex:1;background:var(--s2)"></i></div>
  <div class="mk-grid mk-half" style="margin:0"><div><h3 style="margin:6px 0 8px">Pencarian umum teratas</h3><div class="mk-kw">${gen.slice(0, 10).map(k => `<span>${esc(k[0])}</span><b>${fmt(k[1])}</b>`).join('') || '<span class="muted">—</span>'}</div></div><div><h3 style="margin:6px 0 8px">Nama merek teratas</h3><div class="mk-kw">${brand.slice(0, 10).map(k => `<span>${esc(k[0].length > 42 ? k[0].slice(0, 42) + '…' : k[0])}</span><b>${fmt(k[1])}</b>`).join('')}</div></div></div></article>`;
  const s = gbpSeries(S.mapsMetric, days);
  lineChart($('#c-maps'), { pts: bucket(s.dates, s.cur, days), ly: fullLy(s) ? bucket(s.dates, s.ly, days) : null, name: M[S.mapsMetric][0] });
  $('#mk-mseg').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { S.mapsMetric = b.dataset.m; render(); } };
  $('#mk-otable thead').onclick = e => { const t = e.target.closest('[data-sort]'); if (!t) return; const k = t.dataset.sort; S.sort = [k, S.sort[0] === k ? -S.sort[1] : (k === 'name' ? 1 : -1)]; render(); };
  $('#mk-otable tbody').onclick = e => { const tr = e.target.closest('tr.row'); if (!tr) return; S.open = S.open === tr.dataset.loc ? null : tr.dataset.loc; render(); };
  if (S.open) { const l = D.locById[S.open], ps = D.g.perLoc[S.open], key = S.mapsMetric === 'imp' ? l.imp : ps[S.mapsMetric], dates = [], cur = [], ly = []; for (let d = w.a; d <= w.b; d = addDays(d, 1)) { dates.push(d); cur.push(key[gIdx(d)] ?? 0); const j = gIdx(addDays(d, -364)); ly.push(j >= 0 ? key[j] : null); } lineChart($('#c-loc'), { pts: bucket(dates, cur, days), ly: ly.every(v => v != null) ? bucket(dates, ly, days) : null, name: M[S.mapsMetric][0], h: 170 }); }
}
function reviewCards(list) {
  if (!list.length) return '<p class="mk-empty">Belum ada ulasan.</p>';
  return list.map(r => `<div class="mk-review"><div class="r-top"><span><span class="mk-stars${r.s <= 3 ? ' low' : ''}">${'★'.repeat(r.s)}<span style="opacity:.25">${'★'.repeat(5 - r.s)}</span></span> · <b>${esc(D.locById[r.loc]?.short || '')}</b></span><span>${dLabelY(r.d)}${r.rep ? ' · <span class="mk-chip good">dibalas</span>' : ''}</span></div><p class="${r.txt ? '' : 'empty'}">${r.txt ? esc(r.txt) : 'Tanpa teks (hanya bintang)'}</p></div>`).join('');
}

// ---- Ulasan ----
function vUlasan(el) {
  const months = Object.keys(D.reviewsMonth).sort().filter(m => m >= addDays(D.until, -540).slice(0, 7));
  const r90 = reviewsIn(addDays(D.until, -89), D.until), all = D.g.locations.reduce((a, l) => a + (l.reviews || 0), 0);
  const avgAll = D.g.locations.reduce((a, l) => a + (l.rating || 0) * (l.reviews || 0), 0) / (all || 1);
  const un = (D.g.reviews?.unanswered || []).filter(x => !S.revLoc || x.loc === S.revLoc).sort((a, b) => a.s - b.s || b.d.localeCompare(a.d));
  const locOpts = D.g.locations.filter(l => (D.g.reviews.unanswered || []).some(x => x.loc === l.id)).sort((a, b) => a.short.localeCompare(b.short));
  el.innerHTML = `<div class="mk-grid mk-kpis">
    ${kpi({ label: 'Rating rata-rata', src: 'MAPS', val: avgAll.toFixed(2).replace('.', ',') + ' ★', d: '', foot: fmt(all) + ' ulasan, semua outlet' })}
    ${kpi({ label: 'Dibalas (90 hari)', src: 'MAPS', val: (r90.n ? Math.round(r90.rep / r90.n * 100) : 0) + '%', d: `<span class="mk-delta ${r90.n && r90.rep / r90.n < .5 ? 'down' : 'up'}">${fmt(r90.rep)} dari ${fmt(r90.n)}</span>`, foot: 'target 100%, maks 2 hari' })}
    ${kpi({ label: 'Menunggu balasan', src: 'MAPS', val: fmt((D.g.reviews?.unanswered || []).length), d: `<span class="mk-delta ${(D.g.reviews.unanswered || []).some(x => x.s <= 3) ? 'down' : 'flat'}">${(D.g.reviews.unanswered || []).filter(x => x.s <= 3).length} bintang 1–3</span>`, foot: '120 hari terakhir, berteks atau ≤3★' })}
  </div>
  <article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Ulasan per bulan</h2><p>Semua outlet · arahkan kursor untuk rata-rata bintang</p></div><div class="mk-legend"><span><i class="box" style="background:var(--s1)"></i>Dibalas</span><span><i class="box" style="background:var(--s2)"></i>Belum dibalas</span></div></div><div class="mk-chart" id="c-rev"></div></article>
  <article class="mk-card"><div class="mk-card-head"><div><h2>Perlu dibalas</h2><p>Bintang rendah di atas · balas lewat Google Maps atau business.google.com (akun Outlet Excellent)</p></div><div class="mk-filters"><select id="mk-revloc"><option value="">Semua outlet</option>${locOpts.map(l => `<option value="${l.id}"${S.revLoc === l.id ? ' selected' : ''}>${esc(l.short)}</option>`).join('')}</select><a class="mk-pill-link" href="https://business.google.com/reviews" target="_blank" rel="noopener">Buka Google Bisnis ↗</a></div></div>
  <div class="mk-reviews">${reviewCards(un.slice(0, 40))}</div>${un.length > 40 ? `<p class="mk-note">Menampilkan 40 dari ${un.length}.</p>` : ''}</article>`;
  barChart($('#c-rev'), { name: 'Ulasan', stack: ['var(--s1)', 'var(--s2)'], pts: months.map(m => { const t = D.reviewsMonth[m]; return { label: mLabel(m + '-01'), v: t[0], a: t[1], tip: `<b>${mLabel(m + '-01')}</b><div class="t-row"><span>Ulasan</span><b>${fmt(t[0])}</b></div><div class="t-row"><span>Dibalas</span><b>${fmt(t[1])} (${Math.round(t[1] / t[0] * 100)}%)</b></div><div class="t-row"><span>Rata-rata</span><b>${(t[2] / t[0]).toFixed(2).replace('.', ',')} ★</b></div>` }; }) });
  $('#mk-revloc').onchange = e => { S.revLoc = e.target.value; render(); };
}

// ---- Instagram ----
function vIg(el) {
  if (!D.ig) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Data Instagram belum tersedia.</p></article>'; return; }
  const days = S.range, s = igSeries(days), a = s.w.a, posts = D.ig.posts.filter(p => p.d >= a && p.d <= D.igLast), lyPosts = D.ig.posts.filter(p => p.d >= s.w.pa && p.d <= s.w.pb);
  const avg = arr => arr.length ? sum(arr.map(p => p.reach)) / arr.length : 0, inter = sum(posts.map(p => p.inter || p.like + p.com));
  const types = {}; for (const p of posts) { const t = (types[p.t] ||= { n: 0, r: 0 }); t.n++; t.r += p.reach; }
  const tRows = Object.entries(types).map(([t, v]) => ({ t, n: v.n, avg: v.r / v.n })).sort((x, y) => y.avg - x.avg), tMax = Math.max(...tRows.map(r => r.avg), 1);
  const TN = { reel: 'Reels', carousel: 'Carousel', foto: 'Foto', video: 'Video' };
  el.innerHTML = `<div class="mk-grid mk-kpis">
    ${kpi({ label: 'Followers', src: 'IG', val: fmt(D.ig.followers), d: '', foot: '@' + esc(D.ig.username) })}
    ${kpi({ label: 'Jangkauan', src: 'IG', val: compact(sum(s.cur)), d: delta(fullLy(s) ? pct(sum(s.cur), sum(s.ly)) : null), foot: rangeText(s.w), sp: spark(short(s.cur), fullLy(s) ? short(s.ly) : null) })}
    ${kpi({ label: 'Rata-rata jangkauan / postingan', src: 'IG', val: compact(avg(posts)), d: delta(lyPosts.length ? pct(avg(posts), avg(lyPosts)) : null), foot: `${fmt(posts.length)} postingan · ${fmt(inter)} interaksi` })}
  </div>
  <article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Jangkauan harian</h2><p>Akun yang dijangkau · ${rangeText(s.w)}</p></div><div class="mk-legend"><span><i style="background:var(--s1)"></i>Periode ini</span><span><i class="dash"></i>Tahun lalu</span></div></div><div class="mk-chart" id="c-igr"></div></article>
  <div class="mk-grid mk-two"><article class="mk-card"><div class="mk-card-head"><div><h2>Postingan teratas</h2><p>Urut jangkauan · klik untuk membuka di Instagram</p></div></div><div class="mk-posts">${posts.slice().sort((x, y) => y.reach - x.reach).slice(0, 8).map(p => `<a class="mk-post" href="${esc(p.url)}" target="_blank" rel="noopener"><span class="p-date">${dLabel(p.d)}<br><span class="mk-chip">${TN[p.t] || p.t}</span></span><span class="p-cap">${esc(p.cap || '(tanpa caption)')}</span><span class="p-num">${compact(p.reach)}<small>${fmt(p.inter || p.like + p.com)} interaksi</small></span></a>`).join('') || '<p class="mk-empty">Tidak ada postingan di periode ini.</p>'}</div></article>
  <article class="mk-card"><div class="mk-card-head"><div><h2>Jenis konten</h2><p>Rata-rata jangkauan per postingan</p></div></div><div class="mk-hbars">${tRows.map(r => `<div class="mk-hbar"><span>${TN[r.t] || r.t} <span class="muted" style="color:var(--faint)">(${r.n})</span></span><div class="track"><i style="width:${r.avg / tMax * 100}%"></i></div><b>${compact(r.avg)}</b></div>`).join('') || '<p class="mk-empty">—</p>'}</div><p class="mk-note">Interaksi = suka, komentar, simpan, dan bagikan.</p></article></div>`;
  lineChart($('#c-igr'), { pts: bucket(s.dates, s.cur, days), ly: fullLy(s) ? bucket(s.dates, s.ly, days) : null, name: 'Jangkauan' });
}

// ---- Iklan Meta ----
function vIklan(el) {
  const days = S.range, s = adsSeries(days), months = new Set(); for (let d = s.w.a; d <= s.w.b; d = addDays(d, 1)) months.add(d.slice(0, 7));
  const byM = {}; for (const r of D.m.ads?.monthly || []) { const o = (byM[r.m] ||= { spend: 0, imp: 0, reach: 0, link: 0 }); o.spend += r.spend; o.imp += r.imp; o.reach += r.reach; o.link += r.link; }
  const mk = Object.keys(byM).sort(), first = mk.find(m => byM[m].spend > 0) || mk[0];
  const camps = {}; for (const c of D.m.ads?.campaigns || []) { if (!months.has(c.m)) continue; const o = (camps[c.name] ||= { name: c.name, obj: c.obj, spend: 0, reach: 0, link: 0, msg: 0, last: c.m }); o.spend += c.spend; o.reach += c.reach; o.link += c.link; o.msg += c.msg; if (c.m > o.last) o.last = c.m; }
  const cl = Object.values(camps).sort((a, b) => b.spend - a.spend), sp = sum(cl.map(c => c.spend));
  const link = sum(s.dates.map(d => D.adsByDay[d]?.link || 0)), imp = sum(s.dates.map(d => D.adsByDay[d]?.imp || 0));
  el.innerHTML = `<div class="mk-grid mk-kpis">
    ${kpi({ label: 'Belanja iklan', src: 'ADS', val: rp(sum(s.cur)), d: delta(pct(sum(s.cur), sum(s.prev)), 'vs periode sebelumnya'), foot: 'vs periode sebelumnya', sp: spark(short(s.cur)) })}
    ${kpi({ label: 'Tayangan iklan', src: 'ADS', val: compact(imp), d: '', foot: imp ? `CPM ${rp(sum(s.cur) / imp * 1000)}` : '—' })}
    ${kpi({ label: 'Klik link', src: 'ADS', val: compact(link), d: '', foot: link ? `${rp(sum(s.cur) / link)} per klik` : 'tidak ada klik link' })}
  </div>
  <article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Belanja iklan per bulan</h2><p>Semua akun iklan Meta</p></div></div><div class="mk-chart" id="c-ads"></div></article>
  <article class="mk-card"><div class="mk-card-head"><div><h2>Kampanye</h2><p>Bulan yang tercakup periode ini (${[...months].sort().map(m => mLabel(m + '-01')).join(', ')})</p></div></div>
  ${cl.length ? `<div class="mk-table-wrap"><table class="mk-table"><thead><tr><th>Kampanye</th><th>Tujuan</th><th>Belanja</th><th>Jangkauan</th><th>Klik link</th><th>Rp / klik</th></tr></thead><tbody>${cl.map(c => { const o = OBJ[c.obj] || [String(c.obj || '').replace('OUTCOME_', ''), '']; return `<tr><td class="name" style="white-space:normal;max-width:340px">${esc(c.name)}<small>${mLabel(c.last + '-01')}</small></td><td><span class="mk-chip ${o[1]}">${esc(o[0])}</span></td><td>${rp(c.spend)}</td><td>${compact(c.reach)}</td><td>${fmt(c.link)}</td><td>${c.link ? rp(c.spend / c.link) : '<span class="muted">—</span>'}</td></tr>`; }).join('')}</tbody></table></div><p class="mk-note">Total ${rp(sp)}. Tujuan Awareness (kuning) membeli jangkauan; Traffic/Penjualan (hijau) mengarahkan orang bertindak.</p>` : '<p class="mk-empty">Tidak ada kampanye berjalan di periode ini.</p>'}</article>`;
  barChart($('#c-ads'), { name: 'Belanja', fmtV: rp, pts: mk.filter(m => m >= first).map(m => ({ label: mLabel(m + '-01'), v: byM[m].spend, tip: `<b>${mLabel(m + '-01')}</b><div class="t-row"><span>Belanja</span><b>${rp(byM[m].spend)}</b></div><div class="t-row"><span>Jangkauan</span><b>${compact(byM[m].reach)}</b></div><div class="t-row"><span>Klik link</span><b>${fmt(byM[m].link)}</b></div>` })) });
}
