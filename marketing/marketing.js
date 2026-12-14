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
let D = null, S = { tf: {}, popOpen: false, mode: 'm', quick: 28, day: '', month: '', year: '', from: '', to: '', area: '', outlet: '', gran: 'auto', tab: 'ringkasan', mapsMetric: 'imp', sort: ['imp', -1], open: null, revView: 'reply', postSort: 'reach', pg: {}, more: {} };
const gate = $('#mk-gate'), app = $('#mk-app');
function gateMsg(html) { gate.hidden = false; app.hidden = true; gate.innerHTML = `<div class="mk-card mk-gate-card mk-fade"><span class="mk-eyebrow">OMA OPA CAKERY</span><h1>Marketing</h1>${html}</div>`; }
async function decode(d) {
  const bytes = Uint8Array.from(atob(d.payload), c => c.charCodeAt(0));
  const raw = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), b => b.toString(16).padStart(2, '0')).join('');
  if (hash !== d.sha256) throw Error('checksum');
  const x = JSON.parse(new TextDecoder().decode(raw)); if (x.kind !== 'marketing') throw Error('kind'); return x;
}
function ready(data) {
  D = prep(data); const u = D.until;
  Object.assign(S, filterDefaults());
  gate.hidden = true; app.hidden = false; render();
}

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
// Area mengikuti pembagian Forecast: 1 Jogja/Klaten/Magelang/Temanggung, 2 Solo Raya, 3 Semarang/Salatiga/Ambarawa.
const AREAS = { 1: 'Area 1 · Jogja & sekitarnya', 2: 'Area 2 · Solo Raya', 3: 'Area 3 · Semarang & sekitarnya' };
function areaOf(l) { const c = `${l.city || ''} ${l.title || ''}`; if (/semarang|salatiga|ambarawa/i.test(c)) return '3'; if (/surakarta|solo|sukoharjo|karanganyar|sragen|boyolali|nusukan/i.test(c)) return '2'; return '1'; }
function prep(x) {
  const g = x.gbp || {}, m = x.meta || {};
  const locations = (g.locations || []).map(l => ({ ...l, area: areaOf(l) }));
  const locById = Object.fromEntries(locations.map(l => [l.id, l]));
  const perfLocs = locations.filter(l => g.perLoc?.[l.id]);
  const n = perfLocs.length ? g.perLoc[perfLocs[0].id].maps.length : 0;
  for (const l of perfLocs) { const s = g.perLoc[l.id]; s.imp = s.search.map((v, i) => v + s.maps[i]); }
  const allImp = new Array(n).fill(0); for (const l of perfLocs) g.perLoc[l.id].imp.forEach((v, i) => { allImp[i] += v; });
  // Google mengisi hari terakhir bertahap: abaikan hari ekor yang < 60% median 14 hari sebelumnya.
  let li = n - 1; while (li > 14) { const med = allImp.slice(li - 14, li).sort((a, b) => a - b)[7]; if (allImp[li] >= med * .6) break; li--; }
  const ig = m.ig || null, igDays = ig ? Object.keys(ig.reach || {}).sort() : [];
  const adsByDay = {}; for (const r of m.ads?.daily || []) { const a = (adsByDay[r.d] ||= { spend: 0, imp: 0, link: 0, reach: 0 }); a.spend += r.spend; a.imp += r.imp; a.link += r.link; a.reach += r.reach || 0; }
  const adsDays = Object.keys(adsByDay).sort();
  const rv = (g.reviews?.list || []).map(r => ({ loc: locations[r[0]]?.id, d: r[1], s: r[2], rep: !!r[3], txt: r[4] || '', who: r[5] || '' })).filter(r => r.loc);
  const rvFirst = rv.length ? rv[rv.length - 1].d : g.start;
  const src = {
    g: { f: g.start, l: n ? addDays(g.start, li) : null, name: 'Google' },
    ig: { f: igDays[0], l: igDays.at(-1), name: 'Instagram' },
    ads: { f: adsDays[0] || x.until, l: x.until, name: 'Iklan' },
    rv: { f: rvFirst < g.start ? rvFirst : g.start, l: x.until, name: 'Ulasan' },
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
  if (c.startsWith('y:')) return [c.slice(2) + '-01-01', c.slice(2) + '-12-31'];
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
  const max = niceMax(Math.max(...pts.map(p => p.v || 0))), bw = Math.max(3, Math.min(34, (W - L - R) / n - 4));
  const x = i => L + (i + .5) * (W - L - R) / n, y = v => T + (H - T - B) * (1 - v / max);
  let g = '';
  for (let k = 0; k <= 4; k++) { const v = max * k / 4, yy = y(v); g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="var(--grid)"/><text x="${L - 8}" y="${yy + 3.5}" text-anchor="end">${compact(v)}</text>`; }
  const step = Math.ceil(n / Math.max(2, Math.floor((W - L) / 56)));
  const bar = (cx, y0, y1, c, top) => { const hgt = Math.max(0, y1 - y0); if (hgt < .5) return ''; const r = top ? Math.min(4, bw / 2, hgt) : 0; return `<path d="M${cx - bw / 2},${y1}V${y0 + r}q0,-${r} ${r},-${r}H${cx + bw / 2 - r}q${r},0 ${r},${r}V${y1}Z" fill="${c}"/>`; };
  pts.forEach((p, i) => {
    const cx = x(i);
    if (stack) { const a = p.a || 0, yA = y(a), yT = y(p.v || 0); g += bar(cx, yA, y(0), stack[0], !(p.v - a)); if (p.v - a > 0) g += bar(cx, yT, yA - (a ? 2 : 0), stack[1], true); }
    else g += bar(cx, y(p.v || 0), y(0), p.has ? 'var(--s2)' : 'var(--s1)', true);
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
function filterDefaults() { const u = D.until; return { mode: 'm', quick: 28, day: u, month: u.slice(0, 7), year: u.slice(0, 4), from: addDays(u, -29), to: u, area: '', outlet: '', cmp: 'ly', cfrom: addDays(u, -394), cto: addDays(u, -365) }; }
const pickF = () => Object.fromEntries(FK.map(k => [k, S[k]]));
function switchTab(tab) { S.tf[S.tab] = pickF(); S.tab = tab; Object.assign(S, S.tf[tab] || filterDefaults()); resetPages(); }
const PRESETS = [['now', 'Bulan ini'], ['prev', 'Bulan lalu'], ['q7', '7 hari terakhir'], ['q28', '28 hari terakhir'], ['q90', '90 hari terakhir'], ['year', 'Tahun ini']];
function presetOn() {
  const cur = D.until.slice(0, 7);
  if (S.mode === 'm' && S.month === cur) return 'now'; if (S.mode === 'm' && S.month === prevMonth(cur)) return 'prev';
  if (S.mode === 'q') return 'q' + S.quick; if (S.mode === 'y' && S.year === D.until.slice(0, 4)) return 'year'; return '';
}
function pillLabel() { const p = presetOn(); if (p) return PRESETS.find(x => x[0] === p)[1]; return S.mode === 'm' ? monthName(S.month) : S.mode === 'y' ? `Tahun ${S.year}` : S.mode === 'd' ? dLabelY(S.day) : 'Rentang'; }
function cmpText(w) { if ((S.cmp || 'ly') === 'none') return 'tanpa pembanding'; return w?.hasLy ? `dibanding ${rangeText(w.pa, w.pb)}` : `pembanding (${cmpName().toLowerCase()}) belum ada datanya`; }
const SRC_OF = { ringkasan: 'g', maps: 'g', ulasan: 'rv', ig: 'ig', iklan: 'ads' };
function toolbarHtml() {
  const u = D.until, months = [], years = [], tab = S.tab, scoped = tab === 'maps' || tab === 'ulasan', areaOk = tab !== 'ig' && tab !== 'iklan';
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
    ${areaOk ? `<label class="tb-pill tb-sel"><span class="sr">Area</span><select data-f="area" aria-label="Area"><option value="">Semua area</option>${Object.entries(AREAS).map(([k, l]) => `<option value="${k}"${S.area === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
    ${scoped ? `<label class="tb-pill tb-sel"><span class="sr">Outlet</span><select data-f="outlet" aria-label="Outlet"><option value="">Semua outlet</option>${outlets.map(l => `<option value="${l.id}"${S.outlet === l.id ? ' selected' : ''}>${esc(l.short)}${l.status === 'OPEN' ? '' : l.status === 'CLOSED_TEMPORARILY' ? ' (tutup sementara)' : ' (tutup)'}</option>`).join('')}</select></label>` : ''}
    ${(S.area || S.outlet) && areaOk ? '<button type="button" class="tb-reset" data-clear>Hapus filter</button>' : ''}</div>`;
}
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
  if (e.target.closest('[data-clear]')) { S.area = ''; S.outlet = ''; resetPages(); return render(); }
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
function resetPages() { S.pg = {}; S.open = null; }
function drawToolbar() { const t = $('#mk-toolbar'); t.hidden = S.tab === 'akun'; if (!t.hidden) t.innerHTML = toolbarHtml(); }

// ---------- tampilan ----------
const view = () => $('#mk-view');
function render() {
  hideTip();
  drawToolbar();
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  const ageH = (Date.now() - new Date(D.updatedAt)) / 36e5, fr = $('#mk-fresh');
  fr.textContent = `Diperbarui ${new Date(D.updatedAt).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`; fr.classList.toggle('stale', ageH > 36);
  const un = D.rv.filter(r => needsReply(r) && r.d >= addDays(D.until, -119)).length, badge = $('#mk-unrep-badge'); badge.hidden = !un; badge.textContent = un;
  const fn = { ringkasan: vRingkasan, maps: vMaps, ulasan: vUlasan, ig: vIg, iklan: vIklan, akun: vAkun }[S.tab] || vRingkasan;
  view().innerHTML = ''; view().onclick = null; view().className = 'mk-fade'; fn(view());
}
document.addEventListener('click', e => {
  if (!D) return;
  const t = e.target.closest('[data-tab]'); if (t) { if (t.dataset.tab !== S.tab) switchTab(t.dataset.tab); S.popOpen = false; return render(); }
  const go = e.target.closest('[data-go]'); if (go) { const keep = pickF(); switchTab(go.dataset.go); Object.assign(S, keep); if (go.dataset.loc != null) S.outlet = go.dataset.loc; scrollTo({ top: 0, behavior: 'smooth' }); return render(); }
  const pg = e.target.closest('[data-pg]'); if (pg) { const card = pg.closest('.mk-card'), top = card?.getBoundingClientRect().top; S.pg[pg.dataset.pg] = (S.pg[pg.dataset.pg] || 0) + +pg.dataset.d; render(); const c2 = document.querySelector(`[data-card="${card?.dataset.card}"]`); if (c2 && top != null && top < 0) c2.scrollIntoView({ block: 'start' }); return; }
  const mo = e.target.closest('[data-more]'); if (mo) { S.more[mo.dataset.more] = !S.more[mo.dataset.more]; return render(); }
});
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => D && render(), 180); });

function kpi({ label, src, val, d, foot, sp, go }) { return `<article class="mk-card mk-kpi"${go ? ` data-go="${go}"` : ''}><div class="k-top"><span class="k-label">${label}</span><span class="mk-src">${src}</span></div><div class="k-val">${val}</div><div class="k-foot"><span>${foot}</span>${d}</div>${sp ?? ''}</article>`; }
const noData = '<span class="mk-nodata">—</span>';
const needsReply = r => !r.rep && (r.s <= 3 || r.txt);
const rvIn = (a, b, loc) => D.rv.filter(r => r.d >= a && r.d <= b && (loc ? r.loc === loc : inArea(r.loc)));
function rvStats(list) { const n = list.length, rep = list.filter(r => r.rep).length, st = sum(list.map(r => r.s)); return { n, rep, avg: n ? st / n : 0, un: list.filter(needsReply).length }; }
const legend = (ly = true) => `<div class="mk-legend"><span><i style="background:var(--s1)"></i>Periode ini</span>${ly ? `<span><i class="dash"></i>${esc(cmpName())}</span>` : ''}${S.mode === 'd' ? '<span><i style="background:var(--s2)"></i>Hari terpilih</span>' : ''}</div>`;

function gKpi(label, key) {
  const w = wnd('g'), fn = gVal(key), c = curSum(fn, w);
  return kpi({ label, src: 'MAPS', val: c == null ? noData : compact(c), d: delta(pct(c, lySum(fn, w))), foot: winFoot(w), sp: spark(sparkPts(fn, w)), go: 'maps' });
}
function kpiBlock() {
  const wi = wnd('ig'), wa = wnd('ads'), wr = wnd('rv');
  const igc = curSum(igVal, wi), sp = curSum(adsVal(), wa), r = wr ? rvStats(rvIn(wr.a, wr.b)) : null;
  return `<div class="mk-grid mk-kpis">${gKpi('Dilihat di Google', 'imp')}${gKpi('Klik rute ke outlet', 'dir')}${gKpi('Klik telepon', 'call')}
    ${D.ig ? kpi({ label: 'Jangkauan Instagram', src: 'IG', val: igc == null ? noData : compact(igc), d: delta(pct(igc, lySum(igVal, wi))), foot: winFoot(wi), sp: spark(sparkPts(igVal, wi)), go: 'ig' }) : ''}
    ${kpi({ label: 'Belanja iklan Meta', src: 'ADS', val: sp == null ? noData : rp(sp), d: delta(pct(sp, lySum(adsVal(), wa))), foot: winFoot(wa), sp: spark(sparkPts(adsVal(), wa)), go: 'iklan' })}
    ${kpi({ label: 'Ulasan Google', src: 'MAPS', val: r?.n ? `${r.avg.toFixed(2).replace('.', ',')}<span class="k-sub"> ★ · ${fmt(r.n)} ulasan</span>` : noData, d: r?.n ? `<span class="mk-delta ${r.rep / r.n < .5 ? 'down' : 'up'}" title="Ulasan yang sudah dibalas">${Math.round(r.rep / r.n * 100)}% dibalas</span>` : '', foot: winFoot(wr), go: 'ulasan' })}</div>`;
}

function insights() {
  const L = [], w = wnd('g'), wr = wnd('rv');
  if (wr) { const r = rvStats(rvIn(wr.a, wr.b)); if (r.n) { const p = r.rep / r.n; L.push([p < .5 ? 'bad' : 'good', p < .5 ? '!' : '✓', `${Math.round(p * 100)}% dari ${fmt(r.n)} ulasan Google di periode ini sudah dibalas.`, p < .5 ? `${fmt(r.un)} ulasan perlu dibalas (berteks atau bintang 1–3). Balasan ulasan ikut menentukan peringkat di Maps.` : 'Pertahankan: balas ulasan baru maksimal 2 hari.']); } }
  if (w?.hasLy) {
    const rows = D.perfLocs.filter(l => l.status === 'OPEN' && inArea(l.id)).map(l => { const fn = gVal('dir', l.id), c = curSum(fn, w), p = lySum(fn, w); return { l, c, p, d: pct(c, p) }; }).filter(r => r.p >= Math.max(10, w.days) && r.d != null).sort((a, b) => a.d - b.d);
    if (rows.length > 1 && w.days >= 7) { const lo = rows[0], hi = rows.at(-1); if (lo.d < 0) L.push(['bad', '▼', `Klik rute paling turun: ${esc(lo.l.short)} (${lo.d.toFixed(0)}% ${vsLabel()}).`, `${fmt(lo.c)} klik rute, pembanding ${fmt(lo.p)}.`]); if (hi.d > 0) L.push(['good', '▲', `Klik rute paling naik: ${esc(hi.l.short)} (+${hi.d.toFixed(0)}%).`, `${fmt(hi.c)} klik rute, pembanding ${fmt(hi.p)}.`]); }
    const fc = gVal('call'), p = pct(curSum(fc, w), lySum(fc, w)); if (p != null && p < -20) L.push(['bad', '☎', `Klik telepon turun ${Math.abs(p).toFixed(0)}% ${vsLabel()}.`, 'Periksa nomor telepon di profil Google tiap outlet masih aktif dan diangkat.']);
  }
  const kw = D.g.keywords || []; if (kw.length) { const tot = sum(kw.map(k => k[1])), br = sum(kw.filter(k => /oma|opa/.test(k[0])).map(k => k[1])); L.push(['info', 'G', `${Math.round(br / tot * 100)}% pencarian yang menemukan outlet memakai nama merek.`, 'Pencarian umum seperti "toko roti terdekat" masih kecil — ruang untuk pelanggan baru (data 6 bulan terakhir).']); }
  const wa = wnd('ads');
  if (wa) { const ms = new Set(dates(wa.a, wa.b).map(d => d.slice(0, 7))), camps = (D.m.ads?.campaigns || []).filter(c => ms.has(c.m)), spd = sum(camps.map(c => c.spend)), aw = sum(camps.filter(c => /AWARENESS|REACH/.test(c.obj)).map(c => c.spend)); if (spd > 0) L.push([aw / spd > .6 ? 'bad' : 'info', 'Rp', `${Math.round(aw / spd * 100)}% belanja iklan bertujuan Awareness.`, 'Awareness membeli jangkauan murah, tapi jarang mendorong kunjungan. Traffic ke Google Maps/WhatsApp lebih dekat ke penjualan.']); }
  const wi = wnd('ig'); if (D.ig && wi) { const best = D.ig.posts.filter(p => p.d >= wi.a && p.d <= wi.b).sort((x, y) => y.reach - x.reach)[0]; if (best) L.push(['good', '★', `Postingan terbaik: ${fmt(best.reach)} jangkauan.`, `${esc(best.cap.slice(0, 90))}${best.cap.length > 90 ? '…' : ''}`]); }
  if (!L.length) return '<p class="mk-empty">Belum ada sorotan untuk periode ini.</p>';
  return `<ul class="mk-insights">${L.slice(0, 6).map(([c, ic, t, s]) => `<li><span class="ic ${c}">${ic}</span><div>${t}${s ? `<small>${s}</small>` : ''}</div></li>`).join('')}</ul>`;
}

function vRingkasan(el) {
  const wg = cwnd('g'), wi = cwnd('ig');
  el.innerHTML = kpiBlock() + `<div class="mk-grid mk-two"><article class="mk-card"><div class="mk-card-head"><div><h2>Dilihat di Google</h2><p>Penelusuran + Maps, ${esc(scopeLabel())}</p></div>${granCtl()}</div>${legend(wg?.hasLy)}<div class="mk-chart" id="c-imp"></div></article><article class="mk-card"><div class="mk-card-head"><div><h2>Sorotan</h2><p>Dihitung otomatis dari periode terpilih</p></div></div>${insights()}</article></div>` + (D.ig ? `<article class="mk-card"><div class="mk-card-head"><div><h2>Jangkauan Instagram</h2><p>@${esc(D.ig.username)} · akun yang dijangkau</p></div>${granCtl()}</div>${legend(wi?.hasLy)}<div class="mk-chart" id="c-ig"></div></article>` : '');
  lineChart($('#c-imp'), { pts: wg ? series(gVal('imp'), wg) : [], name: 'Dilihat' });
  if (D.ig) lineChart($('#c-ig'), { pts: wi ? series(igVal, wi) : [], name: 'Jangkauan', h: 190 });
}

// ---- Google Maps ----
const MM = { imp: 'Dilihat', dir: 'Klik rute', call: 'Telepon', web: 'Klik website' };
function vMaps(el) {
  const w = wnd('g'), cw = cwnd('g'), wr = wnd('rv');
  if (!w) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Data Google belum ada untuk periode ini (tersedia mulai ' + dLabelY(D.src.g.f) + ').</p></article>'; return; }
  const rows = D.perfLocs.filter(l => inArea(l.id)).map(l => {
    const r = { l, name: l.short };
    for (const k of ['imp', 'dir', 'call']) { const fn = gVal(k, l.id); r[k] = curSum(fn, w) || 0; r[k + 'P'] = lySum(fn, w); r[k + 'D'] = pct(r[k], r[k + 'P']); }
    r.un = wr ? rvIn(wr.a, wr.b, l.id).filter(needsReply).length : 0; r.rating = l.rating; r.reviews = l.reviews; return r; });
  const [sk, sd] = S.sort; rows.sort((a, b) => sk === 'name' ? a.name.localeCompare(b.name) * sd : ((a[sk] ?? -1e9) - (b[sk] ?? -1e9)) * sd);
  const maxImp = Math.max(...rows.map(r => r.imp), 1), shown = S.more.outlets ? rows.length : Math.min(10, rows.length);
  const th = (k, t) => `<th data-sort="${k}" class="${sk === k ? 'sorted' : ''}">${t}${sk === k ? (sd < 0 ? ' ↓' : ' ↑') : ''}</th>`;
  const kw = D.g.keywords || [], tot = sum(kw.map(k => k[1])) || 1, brand = kw.filter(k => /oma|opa/.test(k[0])), gen = kw.filter(k => !/oma|opa/.test(k[0])), bShare = sum(brand.map(k => k[1])) / tot, kwN = S.more.kw ? 30 : 8;
  const detail = r => { const rs = rvIn(wr?.a || w.a, wr?.b || w.b, r.l.id).slice(0, 3); return `<tr class="mk-detail"><td colspan="8"><div class="mk-detail-grid"><div><div class="mk-card-head" style="margin-bottom:6px"><h3>${esc(r.l.title)}</h3>${r.l.maps ? `<a class="mk-pill-link" href="${esc(r.l.maps)}" target="_blank" rel="noopener">Buka di Google Maps ↗</a>` : ''}</div><div class="mk-chart" id="c-loc"></div></div><div><h3 style="margin-bottom:8px">Ulasan di periode ini</h3><div class="mk-reviews">${reviewCards(rs)}</div>${rs.length ? `<button type="button" class="mk-more" data-go="ulasan" data-loc="${esc(r.l.id)}">Lihat semua ulasan ${esc(r.l.short)} →</button>` : ''}</div></div></td></tr>`; };
  el.innerHTML = `<article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Tren Google Maps</h2><p>${esc(scopeLabel())}${cw.hasLy || S.cmp === 'none' ? '' : ' · data pembanding belum tersedia'}</p></div><div class="mk-head-ctl">${granCtl()}<div class="mk-seg" id="mk-mseg">${Object.entries(MM).map(([k, v]) => `<button type="button" data-m="${k}" class="${S.mapsMetric === k ? 'on' : ''}">${v}</button>`).join('')}</div></div></div><div class="mk-chart" id="c-maps"></div><div style="margin-top:8px">${legend(cw.hasLy)}</div></article>
  <article class="mk-card" style="margin-bottom:14px" data-card="outlets"><div class="mk-card-head"><div><h2>Per outlet</h2><p>Klik baris untuk tren dan ulasan outlet · Δ = ${esc(vsLabel())} · ${winFoot(w)}</p></div><span class="mk-count">${fmt(rows.length)} outlet</span></div>
  <div class="mk-table-wrap"><table class="mk-table" id="mk-otable"><thead><tr>${th('name', 'Outlet')}${th('imp', 'Dilihat')}${th('impD', 'Δ')}${th('dir', 'Klik rute')}${th('dirD', 'Δ')}${th('call', 'Telepon')}${th('rating', 'Rating')}${th('un', 'Perlu dibalas')}</tr></thead><tbody>
  ${rows.slice(0, shown).map(r => `<tr class="row${S.open === r.l.id ? ' open' : ''}" data-loc="${r.l.id}"><td class="name">${esc(r.l.short)}<small>${esc(r.l.city)}${r.l.status && r.l.status !== 'OPEN' ? ' · ' + (r.l.status === 'CLOSED_TEMPORARILY' ? 'tutup sementara' : 'tutup') : ''}</small></td><td>${fmt(r.imp)}<span class="mk-bar-in" style="width:${Math.round(r.imp / maxImp * 46)}px"></span></td><td>${delta(r.impD)}</td><td>${fmt(r.dir)}</td><td>${delta(r.dirD)}</td><td>${fmt(r.call)}</td><td>${r.rating ? r.rating.toFixed(1).replace('.', ',') + ' <span class="muted">(' + fmt(r.reviews) + ')</span>' : '<span class="muted">—</span>'}</td><td>${r.un ? `<span class="mk-chip ${r.un >= 10 ? 'bad' : 'warn'}">${r.un}</span>` : '<span class="muted">0</span>'}</td></tr>${S.open === r.l.id ? detail(r) : ''}`).join('')}
  </tbody></table></div>${moreBtn('outlets', rows.length, shown, 'outlet')}<p class="mk-note">Data Google tertinggal ±3 hari (terakhir ${dLabelY(D.src.g.l)}). Rating = seluruh ulasan sejak profil dibuat.</p></article>
  <article class="mk-card" data-card="kw"><div class="mk-card-head"><div><h2>Kata kunci pencarian</h2><p>6 bulan terakhir, semua outlet · tidak ikut filter periode & area</p></div></div>
  <div class="mk-legend"><span><i class="box" style="background:var(--s1)"></i>Nama merek ${Math.round(bShare * 100)}%</span><span><i class="box" style="background:var(--s2)"></i>Pencarian umum ${Math.round((1 - bShare) * 100)}%</span></div>
  <div class="mk-split"><i style="width:${bShare * 100}%;background:var(--s1)"></i><i style="flex:1;background:var(--s2)"></i></div>
  <div class="mk-grid mk-half" style="margin:0"><div><h3 style="margin:6px 0 8px">Pencarian umum teratas</h3><div class="mk-kw">${gen.slice(0, kwN).map(k => `<span>${esc(k[0])}</span><b>${fmt(k[1])}</b>`).join('') || '<span class="muted">—</span>'}</div></div><div><h3 style="margin:6px 0 8px">Nama merek teratas</h3><div class="mk-kw">${brand.slice(0, kwN).map(k => `<span>${esc(k[0].length > 42 ? k[0].slice(0, 42) + '…' : k[0])}</span><b>${fmt(k[1])}</b>`).join('')}</div></div></div>${Math.max(gen.length, brand.length) > 8 ? `<button type="button" class="mk-more" data-more="kw">${S.more.kw ? 'Ringkas' : 'Tampilkan lebih banyak kata kunci'}</button>` : ''}</article>`;
  lineChart($('#c-maps'), { pts: series(gVal(S.mapsMetric), cw), name: MM[S.mapsMetric] });
  $('#mk-mseg').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { S.mapsMetric = b.dataset.m; render(); } };
  $('#mk-otable thead').onclick = e => { const t = e.target.closest('[data-sort]'); if (!t) return; const k = t.dataset.sort; S.sort = [k, S.sort[0] === k ? -S.sort[1] : (k === 'name' ? 1 : -1)]; render(); };
  $('#mk-otable tbody').onclick = e => { if (e.target.closest('[data-go]')) return; const tr = e.target.closest('tr.row'); if (!tr) return; S.open = S.open === tr.dataset.loc ? null : tr.dataset.loc; render(); };
  if (S.open && D.g.perLoc[S.open]) lineChart($('#c-loc'), { pts: series(gVal(S.mapsMetric, S.open), cw), name: MM[S.mapsMetric], h: 170 });
}

function reviewCards(list) {
  if (!list.length) return '<p class="mk-empty">Tidak ada ulasan.</p>';
  return list.map(r => `<div class="mk-review"><div class="r-top"><span><span class="mk-stars${r.s <= 3 ? ' low' : ''}">${'★'.repeat(r.s)}<span style="opacity:.25">${'★'.repeat(5 - r.s)}</span></span> · <b>${esc(D.locById[r.loc]?.short || '')}</b>${r.who ? ` · ${esc(r.who)}` : ''}</span><span>${dLabelY(r.d)}${r.rep ? ' · <span class="mk-chip good">dibalas</span>' : needsReply(r) ? ' · <span class="mk-chip warn">belum dibalas</span>' : ''}</span></div><p class="${r.txt ? '' : 'empty'}">${r.txt ? esc(r.txt) : 'Tanpa teks (hanya bintang)'}</p></div>`).join('');
}

// ---- Ulasan ----
function vUlasan(el) {
  const w = wnd('rv'), cw = cwnd('rv');
  if (!w) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Belum ada data ulasan untuk periode ini.</p></article>'; return; }
  const inP = rvIn(w.a, w.b), st = rvStats(inP), ly = w.hasLy ? rvStats(rvIn(w.pa, w.pb)) : null;
  let list = inP;
  if (S.revView === 'reply') list = list.filter(needsReply).sort((a, b) => a.s - b.s || b.d.localeCompare(a.d));
  else if (S.revView === 'low') list = list.filter(r => r.s <= 3);
  else if (S.revView === 'text') list = list.filter(r => r.txt);
  const pg = pager('rev', list.length, 8);
  const views = [['reply', 'Perlu dibalas'], ['all', 'Semua'], ['low', 'Bintang 1–3'], ['text', 'Berteks']];
  // Grafik: per bulan memakai ringkasan bulanan (riwayat penuh), per hari/minggu memakai daftar ulasan.
  const g = gran(cw.days); let pts;
  if (g === 'm') { const ms = [...new Set(dates(cw.a, cw.b).map(d => d.slice(0, 7)))]; pts = ms.map(m => { let n = 0, rep = 0, s = 0; for (const [loc, v] of Object.entries(D.g.reviews?.byMonth?.[m] || {})) if (inArea(loc)) { n += v[0]; rep += v[1]; s += v[2]; } return { label: mLabel(m + '-01'), v: n, a: rep, tip: `<b>${mLabel(m + '-01')}</b><div class="t-row"><span>Ulasan</span><b>${fmt(n)}</b></div><div class="t-row"><span>Dibalas</span><b>${fmt(rep)}${n ? ` (${Math.round(rep / n * 100)}%)` : ''}</b></div>${n ? `<div class="t-row"><span>Rata-rata</span><b>${(s / n).toFixed(2).replace('.', ',')} ★</b></div>` : ''}` }; }); }
  else pts = series(() => 0, cw, g).map((p, i, arr) => { p.next = arr[i + 1]?.k; const ds = g === 'd' ? [p.k] : dates(p.k, addDays(p.k, 6)).filter(d => d <= cw.b && (!p.next || d < p.next)), rs = D.rv.filter(r => ds.includes(r.d) && inArea(r.loc)), s = rvStats(rs); return { label: p.label, v: s.n, a: s.rep, has: p.has, tip: `<b>${esc(p.label)}</b><div class="t-row"><span>Ulasan</span><b>${fmt(s.n)}</b></div><div class="t-row"><span>Dibalas</span><b>${fmt(s.rep)}</b></div>${s.n ? `<div class="t-row"><span>Rata-rata</span><b>${s.avg.toFixed(2).replace('.', ',')} ★</b></div>` : ''}` }; });
  el.innerHTML = `<div class="mk-grid mk-kpis">
    ${kpi({ label: 'Ulasan masuk', src: 'MAPS', val: fmt(st.n), d: delta(pct(st.n, ly?.n)), foot: winFoot(w) })}
    ${kpi({ label: 'Rata-rata bintang', src: 'MAPS', val: st.n ? st.avg.toFixed(2).replace('.', ',') + ' ★' : noData, d: ly?.n ? `<span class="mk-delta flat" title="${esc(cmpName())}">${esc(cmpName().toLowerCase())} ${ly.avg.toFixed(2).replace('.', ',')}</span>` : '', foot: esc(scopeLabel()) })}
    ${kpi({ label: 'Dibalas', src: 'MAPS', val: st.n ? Math.round(st.rep / st.n * 100) + '%' : noData, d: st.un ? `<span class="mk-delta down">${fmt(st.un)} perlu dibalas</span>` : '<span class="mk-delta up">beres</span>', foot: 'target 100%, maks 2 hari' })}
  </div>
  <article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Ulasan masuk</h2><p>Arahkan kursor untuk rata-rata bintang</p></div>${granCtl()}</div><div class="mk-legend"><span><i class="box" style="background:var(--s1)"></i>Dibalas</span><span><i class="box" style="background:var(--s2)"></i>Belum dibalas</span></div><div class="mk-chart" id="c-rev"></div></article>
  <article class="mk-card" data-card="rev"><div class="mk-card-head"><div><h2>Daftar ulasan</h2><p>${esc(periodLabel())} · balas lewat Google Maps atau business.google.com (akun Outlet Excellent)</p></div><a class="mk-pill-link" href="https://business.google.com/reviews" target="_blank" rel="noopener">Buka Google Bisnis ↗</a></div>
  <div class="mk-filters" style="margin-bottom:12px"><div class="mk-seg" id="mk-rview">${views.map(([k, l]) => `<button type="button" data-rv="${k}" class="${S.revView === k ? 'on' : ''}">${l}</button>`).join('')}</div><span class="mk-count">${esc(scopeLabel())}</span></div>
  <div class="mk-reviews">${list.length ? reviewCards(list.slice(pg.from, pg.to)) : `<p class="mk-empty">${S.revView === 'reply' ? 'Semua ulasan di periode ini sudah beres. 🎉' : 'Tidak ada ulasan.'}</p>`}</div>${pg.html}</article>`;
  barChart($('#c-rev'), { name: 'Ulasan', stack: ['var(--s1)', 'var(--s2)'], pts });
  $('#mk-rview').onclick = e => { const b = e.target.closest('[data-rv]'); if (b) { S.revView = b.dataset.rv; S.pg.rev = 0; render(); } };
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
  const sorted = posts.slice().sort((x, y) => S.postSort === 'new' ? y.d.localeCompare(x.d) : y.reach - x.reach), pg = pager('posts', sorted.length, 6);
  el.innerHTML = `<div class="mk-grid mk-kpis">
    ${kpi({ label: 'Followers', src: 'IG', val: fmt(D.ig.followers), d: '', foot: '@' + esc(D.ig.username) + ' · saat ini' })}
    ${kpi({ label: 'Jangkauan', src: 'IG', val: compact(c), d: delta(pct(c, lySum(igVal, w))), foot: winFoot(w), sp: spark(sparkPts(igVal, w)) })}
    ${kpi({ label: 'Rata-rata jangkauan / postingan', src: 'IG', val: posts.length ? compact(avg(posts)) : noData, d: delta(lyPosts.length && posts.length ? pct(avg(posts), avg(lyPosts)) : null), foot: `${fmt(posts.length)} postingan · ${fmt(inter)} interaksi` })}
  </div>
  <article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Jangkauan</h2><p>Akun yang dijangkau</p></div>${granCtl()}</div>${legend(cw.hasLy)}<div class="mk-chart" id="c-igr"></div></article>
  <div class="mk-grid mk-two"><article class="mk-card" data-card="posts"><div class="mk-card-head"><div><h2>Postingan</h2><p>${esc(periodLabel())} · klik untuk membuka di Instagram</p></div><div class="mk-seg" id="mk-psort"><button type="button" data-ps="reach" class="${S.postSort !== 'new' ? 'on' : ''}">Terbaik</button><button type="button" data-ps="new" class="${S.postSort === 'new' ? 'on' : ''}">Terbaru</button></div></div><div class="mk-posts">${sorted.slice(pg.from, pg.to).map(p => `<a class="mk-post" href="${esc(p.url)}" target="_blank" rel="noopener"><span class="p-date">${dLabel(p.d)}<br><span class="mk-chip">${TN[p.t] || p.t}</span></span><span class="p-cap">${esc(p.cap || '(tanpa caption)')}</span><span class="p-num">${compact(p.reach)}<small>${fmt(p.inter || p.like + p.com)} interaksi</small></span></a>`).join('') || '<p class="mk-empty">Tidak ada postingan di periode ini.</p>'}</div>${pg.html}</article>
  <article class="mk-card"><div class="mk-card-head"><div><h2>Jenis konten</h2><p>Rata-rata jangkauan per postingan</p></div></div><div class="mk-hbars">${tRows.map(r => `<div class="mk-hbar"><span>${TN[r.t] || r.t} <span style="color:var(--faint)">(${r.n})</span></span><div class="track"><i style="width:${r.avg / tMax * 100}%"></i></div><b>${compact(r.avg)}</b></div>`).join('') || '<p class="mk-empty">—</p>'}</div><p class="mk-note">Interaksi = suka, komentar, simpan, dan bagikan. Followers hanya tersedia angka terkini.</p></article></div>`;
  lineChart($('#c-igr'), { pts: series(igVal, cw), name: 'Jangkauan' });
  $('#mk-psort').onclick = e => { const b = e.target.closest('[data-ps]'); if (b) { S.postSort = b.dataset.ps; S.pg.posts = 0; render(); } };
}

// ---- Iklan Meta ----
function vIklan(el) {
  const w = wnd('ads'), cw = cwnd('ads');
  if (!w) { el.innerHTML = '<article class="mk-card"><p class="mk-empty">Data iklan belum ada untuk periode ini (tersedia mulai ' + dLabelY(D.src.ads.f) + ').</p></article>'; return; }
  const sp = curSum(adsVal(), w), imp = curSum(adsVal('imp'), w), link = curSum(adsVal('link'), w);
  const months = new Set(dates(w.a, w.b).map(d => d.slice(0, 7)));
  const camps = {}; for (const c of D.m.ads?.campaigns || []) { if (!months.has(c.m)) continue; const o = (camps[c.name] ||= { name: c.name, obj: c.obj, spend: 0, reach: 0, link: 0, msg: 0, last: c.m }); o.spend += c.spend; o.reach += c.reach; o.link += c.link; o.msg += c.msg; if (c.m > o.last) o.last = c.m; }
  const cl = Object.values(camps).sort((a, b) => b.spend - a.spend), tsp = sum(cl.map(c => c.spend)), pg = pager('camp', cl.length, 8), g = gran(cw.days);
  const pts = series(adsVal(), cw, g).map(p => ({ ...p, tip: `<b>${esc(p.label)}</b><div class="t-row"><span>Belanja</span><b>${rp(p.v)}</b></div>` }));
  el.innerHTML = `<div class="mk-grid mk-kpis">
    ${kpi({ label: 'Belanja iklan', src: 'ADS', val: rp(sp), d: delta(pct(sp, lySum(adsVal(), w))), foot: winFoot(w), sp: spark(sparkPts(adsVal(), w)) })}
    ${kpi({ label: 'Tayangan iklan', src: 'ADS', val: compact(imp), d: delta(pct(imp, lySum(adsVal('imp'), w))), foot: imp ? `CPM ${rp(sp / imp * 1000)}` : '—' })}
    ${kpi({ label: 'Klik link', src: 'ADS', val: compact(link), d: delta(pct(link, lySum(adsVal('link'), w))), foot: link ? `${rp(sp / link)} per klik` : 'tidak ada klik link' })}
  </div>
  <article class="mk-card" style="margin-bottom:14px"><div class="mk-card-head"><div><h2>Belanja iklan</h2><p>Semua akun iklan Meta</p></div>${granCtl()}</div><div class="mk-chart" id="c-ads"></div></article>
  <article class="mk-card" data-card="camp"><div class="mk-card-head"><div><h2>Kampanye</h2><p>Kampanye yang berjalan di bulan ${[...months].sort().map(m => mLabel(m + '-01')).join(', ')} · angka per bulan penuh</p></div><span class="mk-count">${fmt(cl.length)} kampanye</span></div>
  ${cl.length ? `<div class="mk-table-wrap"><table class="mk-table"><thead><tr><th>Kampanye</th><th>Tujuan</th><th>Belanja</th><th>Jangkauan</th><th>Klik link</th><th>Rp / klik</th></tr></thead><tbody>${cl.slice(pg.from, pg.to).map(c => { const o = OBJ[c.obj] || [String(c.obj || '').replace('OUTCOME_', ''), '']; return `<tr><td class="name" style="white-space:normal;max-width:340px">${esc(c.name)}<small>${mLabel(c.last + '-01')}</small></td><td><span class="mk-chip ${o[1]}">${esc(o[0])}</span></td><td>${rp(c.spend)}</td><td>${compact(c.reach)}</td><td>${fmt(c.link)}</td><td>${c.link ? rp(c.spend / c.link) : '<span class="muted">—</span>'}</td></tr>`; }).join('')}</tbody></table></div>${pg.html}<p class="mk-note">Total ${rp(tsp)}. Tujuan Awareness (kuning) membeli jangkauan; Traffic/Penjualan (hijau) mengarahkan orang bertindak.</p>` : '<p class="mk-empty">Tidak ada kampanye berjalan di periode ini.</p>'}</article>`;
  barChart($('#c-ads'), { name: 'Belanja', fmtV: rp, pts });
}
