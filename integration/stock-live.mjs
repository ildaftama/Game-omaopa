// Stok berjalan per 15 menit (owner 2026-11-26). Dokumen kecil privat yang selalu ditimpa:
// stok jual hari ini dari Daily Report (sisa kemarin - waste + kiriman +/- transfer) dan riwayat
// penjualan kumulatif ESB per tarikan. Web menghitung sisa stok, status, dan lost sales dari sini.
// Terbukti di Daily Report 1-25 Nov: sisa kemarin - waste + kiriman + transfer - terjual = stok akhir
// (4.979 dari 4.981 sel). Sheet hanya dibaca. Repo publik: log tanpa angka outlet.
import { parseFolder, parseStockTab, LIVE_LABELS, TAB_ID } from './daily-stock.mjs';
import { parseCsv } from './waste-recap.mjs';

export const STOCK_LIVE_KEY = 'reference_0000000000000003_0';
// Indeks produk PCS ESB (pcs-sales.mjs PRODUCTS) -> indeks label Daily Report (STOCK_LABELS).
// Mini 3 rasa digabung seperti di Daily Report. Chiffon Kurma tidak dipetakan di penjualan PCS.
export const PCS_TO_STOCK = [0, 1, 2, 3, 6, 6, 6, 7, 8, 9, 11, 12, 13, 14, 15, 17, 16, 18, 4, 5];
// 5 menit x 12 jam = ~145 catatan (~250 KB); batas 170 memberi ruang tanpa mendekati 1 MB.
const MAX_SNAPS = 170;

export function soldVector(result) {
  const v = LIVE_LABELS.map(() => 0);
  PCS_TO_STOCK.forEach((s, p) => { v[s] += (result.qty?.[p] || 0) + (result.free?.[p] || 0); });
  if (result.layer) { v[19] += result.layer[0] || 0; v[20] += result.layer[1] || 0; v[21] += result.layer[2] || 0; }
  if (result.bag) { v[22] += result.bag[0] || 0; v[23] += result.bag[1] || 0; }
  return v;
}
const hhmm = iso => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

// daily: { [outletId]: { [label]: [awal, kirim, tfIn, tfOut, waste, akhir|null] } } atau null bila gagal dibaca.
export function mergeStockLive(previous, { date, asOf, results, daily, dailyAt }) {
  const same = previous?.date === date;
  const snaps = same && Array.isArray(previous.snaps) ? previous.snaps.slice() : [];
  const sold = {};
  for (const r of results || []) if (r.complete) sold[r.id] = soldVector(r);
  if (Object.keys(sold).length) {
    const t = hhmm(asOf), last = snaps.at(-1);
    if (last?.t === t) snaps[snaps.length - 1] = { t, s: { ...last.s, ...sold } }; else snaps.push({ t, s: sold });
  }
  while (snaps.length > MAX_SNAPS) snaps.shift();
  const keepDaily = daily && Object.keys(daily).length ? { ...(same ? previous.daily || {} : {}), ...daily } : (same ? previous.daily || {} : {});
  return {
    schemaVersion: 1, kind: 'stock-live', date, asOf, labels: LIVE_LABELS,
    daily: keepDaily, dailyAt: daily && Object.keys(daily).length ? dailyAt : (same ? previous.dailyAt || null : null),
    expected: (results || []).length, snaps,
  };
}

// Thermal bag (owner 2026-12-15): kemasan tidak dibuang, tapi outlet sering tidak mengisi stok awal
// (Jebres 14 Des: kiriman 19 tgl 13, stok awal tgl 14-15 kosong). Bila stok awal hari ini kosong,
// pakai saldo terakhir bulan ini: stok akhir tercatat, atau stok jual hari itu bila akhir kosong.
export function carryBags(parsed, today) {
  const cells = { ...(parsed?.[today] || {}) };
  for (const lab of [22, 23]) {
    let bal = 0;
    for (const d of Object.keys(parsed || {}).sort()) {
      if (d >= today) break;
      const x = parsed[d][lab];
      if (!x) continue;
      const awal = x[0] - x[1] - x[2] + x[3], avail = (awal > 0 ? x[0] : bal + x[0]);
      bal = x[5] === 1 && (x[4] > 0 || awal > 0 || x[1] > 0) ? x[4] : avail;
    }
    const x = cells[lab];
    if (bal <= 0) continue;
    if (!x) cells[lab] = [bal, 0, 0, 0, 0, 0, 0];
    else if (x[0] - x[1] - x[2] + x[3] <= 0) cells[lab] = [x[0] + bal, ...x.slice(1)];
  }
  return Object.keys(cells).length ? cells : null;
}
async function text(url, fetcher) {
  const r = await fetcher(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw Error('HTTP ' + r.status);
  return r.text();
}
// Hanya sheet bulan berjalan, hanya tanggal hari ini.
export async function pullDailyToday(folderId, { now = new Date(), fetcher = fetch } = {}) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(now), [y, m] = today.split('-').map(Number);
  const files = parseFolder(await text(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}`, fetcher)).filter(f => f.year === y && f.month === m);
  if (!files.length) throw Error('Sheet Daily Report bulan ini belum ditemukan.');
  const jobs = [];
  for (const f of files) {
    const page = await text(`https://docs.google.com/spreadsheets/d/${f.id}/htmlview`, fetcher);
    for (const [, name, gid] of page.matchAll(/name: "([^"]+)"[^}]*?gid: "(\d+)"/g)) { const id = TAB_ID[name.trim().toUpperCase()]; if (id) jobs.push({ f, id, gid }); }
  }
  const out = {};
  let cursor = 0, ok = 0;
  async function worker() {
    while (cursor < jobs.length) {
      const j = jobs[cursor++];
      try {
        const cells = carryBags(parseStockTab(parseCsv(await text(`https://docs.google.com/spreadsheets/d/${j.f.id}/export?format=csv&gid=${j.gid}`, fetcher)), j.f.year, j.f.month, { bags: true, ages: true }), today);
        ok++;
        if (!cells) continue;
        const o = {};
        for (const [k, x] of Object.entries(cells)) { const [avail, kirim, tfIn, tfOut, end, complete, waste, ages] = x; o[k] = [avail - kirim - tfIn + tfOut, kirim, tfIn, tfOut, waste || 0, complete === 1 ? end : null, ...(ages ? [ages] : [])]; }
        out[j.id] = o;
      } catch { /* tab gagal: web memakai angka tarikan sebelumnya */ }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (!ok) throw Error('Tab Daily Report belum terbaca.');
  return { daily: out, tabs: jobs.length, read: ok };
}
