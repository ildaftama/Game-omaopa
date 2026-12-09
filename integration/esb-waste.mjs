// Waste harian dari ESB (owner 2026-12-09): jurnal "Waste Cake" per outlet x produk x tanggal jurnal.
// Dipakai bersama Daily Report sebagai pengganti tab WASTE di sheet Rekap Harian Forecast (lambat & berat
// diisi tim). Tanggal jurnal ESB = hari waste + 1 (diposting besok paginya) -- web yang menggeser.
// Repo publik: log hanya berisi jumlah outlet/jurnal, tidak boleh angka waste.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createEsbClient} from './esb-client.mjs';
import {signIn,readSmallDoc,writeSmallDoc} from './pack-forecast-reference.mjs';

export const ESB_WASTE_KEY = 'reference_0000000000000008_0';
const KEEP_DAYS = 130, RECENT_DAYS = 10, FIRST_FROM = '2026-09-29';
const wib = (d = new Date()) => new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Jakarta'}).format(d);
const addDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const BAD_STATUS = /cancel|void|reject|batal|draft/i;

// Satu jurnal -> sel {tanggal:{outlet:{produk:[pcs, rupiah HPP]}}}. Hanya Waste Cake satuan Pcs.
export function addJournal(days, outletId, j) {
  if (!j || BAD_STATUS.test(j.statusName || '')) return 0;
  const date = String(j.itemJournalDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 0;
  let n = 0;
  for (const it of j.itemJournalDetails || []) {
    if (it.purposeName !== 'Waste Cake' || !/^pcs$/i.test(it.uomName || 'Pcs')) continue;
    const qty = Math.abs(Number(it.qty) || 0), hpp = Number(it.hpp) || 0, name = String(it.productName || '').trim();
    if (!qty || !name) continue;
    const cell = ((days[date] ||= {})[outletId] ||= {})[name] ||= [0, 0];
    cell[0] += qty; cell[1] += Math.round(qty * hpp); n++;
  }
  return n;
}

// Gabung tarikan baru ke dokumen lama: tanggal yang ditarik ulang DIGANTI utuh (jurnal bisa direvisi).
export function mergeWaste(prev, pulled, from, to, today) {
  const days = {...(prev?.days || {})};
  for (let d = from; d <= to; d = addDays(d, 1)) delete days[d];
  Object.assign(days, pulled);
  const min = addDays(today, -KEEP_DAYS);
  for (const d of Object.keys(days)) if (d < min) delete days[d];
  return {kind: 'esb-waste', updatedAt: new Date().toISOString(), from: Object.keys(days).sort()[0] || from, pulledTo: to, days};
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
// ESB membatasi laju (HTTP 429): satu per satu, jeda kecil, dan tunggu makin lama kalau tetap ditolak.
async function call(client, path, params) {
  for (let i = 0; ; i++) {
    try { const r = await client.api(path, params); await sleep(250); return r; }
    catch (e) { if (!/HTTP 429/.test(e?.message || '') || i >= 7) throw e; await sleep(Math.min(60000, 5000 * 2 ** i)); }
  }
}
async function pool(items, size, fn) {
  let i = 0; const run = async () => { while (i < items.length) { const k = i++; await fn(items[k]); } };
  await Promise.all(Array.from({length: Math.min(size, items.length)}, run));
}

async function main() {
  const config = JSON.parse(fs.readFileSync('integration/pcs-branches.json', 'utf8'));
  const today = wib();
  const {idToken, uid} = await signIn(process.env);
  const prev = await readSmallDoc(ESB_WASTE_KEY, idToken);
  const from = process.env.ESB_WASTE_FROM || (prev?.days ? addDays(today, -RECENT_DAYS) : FIRST_FROM), to = process.env.ESB_WASTE_TO || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw Error('Rentang tanggal tidak valid.');
  const client = createEsbClient({username: process.env.ESB_USERNAME, password: process.env.ESB_PASSWORD});
  const pulled = {}; let journals = 0, lines = 0, okOutlets = 0;
  try {
    for (const b of config.branches) {
      const nums = [];
      for (let page = 1; page <= 200; page++) {
        const r = await call(client, 'inventory/item-journal', {page, limit: 100, dateFrom: from, dateTo: to, branchID: b.branchID});
        const data = Array.isArray(r.data) ? r.data : [];
        for (const x of data) if (x?.itemJournalNum && !BAD_STATUS.test(x.statusName || '')) nums.push(String(x.itemJournalNum));
        if (data.length < 100) break;
      }
      await pool(nums, 1, async num => { const j = await call(client, 'inventory/item-journal/' + encodeURIComponent(num)); lines += addJournal(pulled, b.id, j); journals++; });
      okOutlets++;
    }
  } finally { client.close(); }
  console.log(`Waste ESB ${from} s.d. ${to}: ${okOutlets}/${config.branches.length} outlet, ${journals} jurnal dibaca.`);
  if (okOutlets !== config.branches.length) throw Error('Tidak semua outlet terbaca.');
  await writeSmallDoc(ESB_WASTE_KEY, mergeWaste(prev, pulled, from, to, today), idToken, uid);
  console.log('Waste ESB tersimpan (' + Object.keys(pulled).length + ' tanggal jurnal berisi).');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('Tarikan waste ESB belum berhasil: ' + String(e?.message || '').replace(/https?:\S+/g, '').slice(0, 160)); process.exitCode = 1; });
