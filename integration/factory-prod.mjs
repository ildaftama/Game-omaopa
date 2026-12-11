// Produksi Chiffon per tanggal kirim dari sheet Rekap Produksi (owner 2026-12-11). Sheet hanya dibaca.
// Alur Chiffon: rencana malam D-2 -> dibuat shift pagi/Middle D-1 -> menginap di pabrik siang-malam -> dikirim
// malam D-1 bersama kue malam -> dijual D. Tab "D" (nama tab = tanggal) di file bulan D mencatat Chiffon itu
// per angkatan: kolom Shift + "Berhasil (BOX)". Tab D sudah terisi siang D-1, sebelum forecaster menyimpan
// rencana D, jadi web bisa membatasi tambahan Chiffon otomatis dengan stok yang benar-benar ada.
// ID folder ada di dokumen privat (office.prodFolder); log tidak boleh berisi angka produksi.
import { parseCsv } from './waste-recap.mjs';

export const FACTORY_PROD_KEY = 'reference_0000000000000009_0';
const MONTHS = ['JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI', 'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'];
const KEEP_DAYS = 21;
// nama bagian di sheet -> indeks rencana (7 Keju, 8 Ekstra Keju, 9 Butter, 10 Lite Ekstra Keju, 11 Lite Keju)
export function chiffonIndex(name) {
  const s = String(name).toUpperCase().replace(/\s+/g, ' ').trim();
  if (!/^CISFON|^CHIFFON/.test(s)) return null;
  const lite = /LITE/.test(s);
  if (/EKSTRA|EXTRA/.test(s)) return lite ? 10 : 8;
  if (/BUTTER/.test(s)) return lite ? null : 9;
  if (/KEJU/.test(s)) return lite ? 11 : 7;
  return null;
}
const num = v => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
// Satu tab -> { [p]: { pcs, shifts: { Middle: n, Malam: n } } } (hanya Chiffon yang punya angka berhasil)
export function parseProdTab(rows) {
  const out = {};
  for (let i = 0; i < rows.length - 2; i++) {
    const r = rows[i];
    if (String(r[0]).trim() !== 'No') continue;
    r.forEach((cell, c) => {
      const p = chiffonIndex(cell);
      if (p == null) return;
      const head = rows[i + 1] || [];
      let bc = -1;
      for (let k = c; k < Math.min(head.length, c + 6); k++) if (/berhasil/i.test(head[k])) { bc = k; break; }
      if (bc < 0) return;
      const sc = bc - 1;
      let pcs = 0, any = false;
      const shifts = {};
      for (let k = i + 3; k < Math.min(rows.length, i + 80); k++) {
        const rr = rows[k], first = String(rr[0] ?? '').trim();
        if (first === 'No' || first === 'Total') break;
        if (!/^\d+$/.test(first)) continue; // baris jumlah di bawah tiap bagian tidak bernomor
        const v = num(rr[bc]);
        if (v == null || v <= 0) continue;
        any = true; pcs += v;
        const sh = String(rr[sc] ?? '').trim() || 'Lain';
        shifts[sh] = (shifts[sh] || 0) + v;
      }
      if (any) { const x = out[p] || (out[p] = { pcs: 0, shifts: {} }); x.pcs += pcs; for (const [k, v] of Object.entries(shifts)) x.shifts[k] = (x.shifts[k] || 0) + v; }
    });
  }
  return out;
}
export function parseProdFolder(html) {
  return [...String(html).matchAll(/id="entry-([\w-]+)"[\s\S]*?flip-entry-title">([^<]+)</g)].map(m => {
    const t = m[2].trim().match(/^(\S+)\s+REKAP PRODUKSI\s+(\d{4})$/i), mi = t ? MONTHS.indexOf(t[1].toUpperCase()) : -1;
    return mi >= 0 ? { id: m[1], year: Number(t[2]), month: mi + 1 } : null;
  }).filter(Boolean);
}
async function text(url, fetcher) {
  const r = await fetcher(url, { signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw Error('HTTP ' + r.status);
  return r.text();
}
const wib = (now, add = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(now.getTime() + add * 864e5));
// Baca tab hari ini & besok (rencana yang sedang disusun malam ini = besok).
export async function pullFactoryProd(folderId, previous, { now = new Date(), fetcher = fetch } = {}) {
  const dates = [wib(now), wib(now, 1)];
  const files = parseProdFolder(await text(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}`, fetcher));
  const days = { ...(previous?.days || {}) };
  let read = 0;
  const pages = new Map();
  for (const date of dates) {
    const [y, m, d] = date.split('-').map(Number), f = files.find(x => x.year === y && x.month === m);
    if (!f) continue;
    try {
      if (!pages.has(f.id)) pages.set(f.id, await text(`https://docs.google.com/spreadsheets/d/${f.id}/htmlview`, fetcher));
      const tab = [...pages.get(f.id).matchAll(/name: "([^"]+)"[^}]*?gid: "(\d+)"/g)].find(([, n]) => n.trim() === String(d));
      if (!tab) continue;
      const parsed = parseProdTab(parseCsv(await text(`https://docs.google.com/spreadsheets/d/${f.id}/export?format=csv&gid=${tab[2]}`, fetcher)));
      days[date] = parsed; read++;
    } catch { /* tab gagal: pakai data tersimpan */ }
  }
  if (!read) throw Error('Rekap Produksi belum terbaca.');
  const floor = wib(now, -KEEP_DAYS);
  for (const date of Object.keys(days)) if (date < floor) delete days[date];
  return { schemaVersion: 1, kind: 'factory-prod', asOf: now.toISOString(), days };
}
