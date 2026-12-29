'use strict';
// Status online rinci di /marketing, khusus Master (owner 29 Des 2026), meniru panel Forecast (forecast-online.js).
// Data: marketingPresence lewat event 'fc-presence' (tanpa listener tambahan). marketing.js menitipkan keadaan di kolom
// `tab` ("ig|i|a3" = tab | a aktif, i idle, h web tidak dilihat | detik sejak aktivitas terakhir, basis 36), lalu
// menguraikannya jadi p.act = {st, diam} dan p.buka (false = halaman ditutup).
(() => {
  const ONLINE = 330e3, LATAR = 60 * 60e3, LAMA = 30 * 864e5;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ms = t => t?.toMillis?.() ?? (typeof t === 'number' ? t : 0);
  const API = () => window.ForecastChatAPI;
  const lama = t => { const m = Math.max(0, Math.floor((Date.now() - t) / 60e3)); return m < 1 ? 'kurang dari 1 menit' : m < 60 ? m + ' menit' : m < 1440 ? Math.floor(m / 60) + ' jam' + (m % 60 && m < 600 ? ' ' + m % 60 + ' menit' : '') : Math.floor(m / 1440) + ' hari'; };
  const jam = t => { const d = new Date(t), j = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace(':', '.'); return d.toDateString() === new Date().toDateString() ? j : d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) + ' ' + j; };
  let pres = [], open = false;

  // → [kode, judul, keterangan, waktu acuan]
  function state(p) {
    const at = ms(p.at), umur = Date.now() - at, a = p.act, off = ['off', 'Offline', `Terakhir online ${jam(at)} · ${lama(at)} lalu`, at];
    if (p.buka === false) return off;
    if (a?.st === 'h') return umur < LATAR ? ['away', 'Tidak dilihat', `Pindah ke tab atau aplikasi lain sejak ${jam(at)} · ${lama(at)}`, at] : off;
    if (umur >= ONLINE) return off;
    if (!a) return ['on', 'Online', 'Rincian muncul setelah dia memuat ulang halaman', at];
    const akhir = at - a.diam * 1000;
    if (a.st === 'i') return ['idle', 'Idle', `Tidak ada aktivitas sejak ${jam(akhir)} · ${lama(akhir)}`, akhir];
    return ['on', 'Aktif', `Aktivitas terakhir ${umur + a.diam * 1000 < 90e3 ? 'baru saja' : lama(akhir) + ' lalu'}`, akhir];
  }
  const huruf = p => esc(String(p.name || '?').trim().charAt(0).toUpperCase());
  const baris = ({ p, st }) => `<li class="${st[0]}"><i class="fo-av ${st[0]}">${huruf(p)}</i><div><b>${esc(p.name || 'Akun')}</b><small>${esc(p.role || '')}</small>${p.tab ? `<span class="fo-where">${st[0] === 'off' ? 'Terakhir membuka' : 'Membuka'} ${esc(API()?.tabName?.(p.tab) || p.tab)}</span>` : ''}</div><em class="fo-st ${st[0]}">${esc(st[1])}</em><span class="mo-ket">${esc(st[2])}</span></li>`;

  function paint() {
    const b = document.getElementById('mk-online'); if (!b) return;
    let w = b.parentElement; if (!w.classList.contains('mo-wrap')) { w = document.createElement('span'); w.className = 'mo-wrap'; b.replaceWith(w); w.append(b); }
    if (!API()?.isMaster?.()) { b.hidden = true; w.querySelector('.fo-panel')?.remove(); open = false; return; }
    const me = API().uid?.(), U = { on: 0, idle: 1, away: 2, off: 3 };
    const all = pres.filter(p => p.uid !== me && ms(p.at) > Date.now() - LAMA).map(p => ({ p, st: state(p) })).sort((x, y) => U[x.st[0]] - U[y.st[0]] || y.st[3] - x.st[3]);
    const on = all.filter(x => x.st[0] !== 'off'), off = all.filter(x => x.st[0] === 'off').slice(0, 12), n = k => on.filter(x => x.st[0] === k).length;
    b.hidden = false; b.setAttribute('aria-expanded', open); b.setAttribute('aria-haspopup', 'dialog');
    const h = `<i class="${n('on') ? '' : n('idle') ? 'idle' : 'away'}"></i>${on.length} online`; if (b.innerHTML !== h) b.innerHTML = h;
    b.title = on.map(x => `${x.p.name}: ${x.st[1]}`).join(', ') || 'Tidak ada akun lain yang online';
    let el = w.querySelector('.fo-panel'); if (!open) { el?.remove(); return; }
    if (!el) { el = document.createElement('div'); el.className = 'fo-panel mo-panel'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Status online tim'); w.append(el); }
    const y = el.scrollTop;
    el.innerHTML = `<div class="fo-head"><b>Sedang online</b><small>${n('on')} aktif · ${n('idle')} idle · ${n('away')} tidak dilihat</small></div>${on.length ? `<ul>${on.map(baris).join('')}</ul>` : '<p class="fo-empty">Tidak ada akun lain yang online.</p>'}${off.length ? `<div class="mo-sub">Terakhir online</div><ul>${off.map(baris).join('')}</ul>` : ''}<p class="fo-foot">Idle = halaman terbuka, tapi tidak ada klik, ketikan, atau gerakan mouse 5 menit atau lebih. Hanya Master yang melihat panel ini.</p>`;
    el.scrollTop = y;
  }
  window.addEventListener('fc-presence', e => { pres = e.detail || []; paint(); });
  document.addEventListener('click', e => {
    if (e.target.closest('#mk-online')) { open = !open; paint(); }
    else if (open && !e.composedPath().some(x => x.classList?.contains('mo-wrap'))) { open = false; paint(); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) { open = false; paint(); document.getElementById('mk-online')?.focus(); } });
  setInterval(() => { if (!document.hidden) paint(); }, 30e3);
})();
