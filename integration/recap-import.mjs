// Impor sheet "REKAP HARIAN FORECAST 2026" -> tab Rekap Harian web (forecastDailyRecap/<tanggal>), owner 2026-12-09.
// Owner: cukup data Desember. Tab WASTE dibaca apa adanya (kolom produk + h-1/h-2/h-3, persis sheet); menit lost
// sales diambil dari rekap yang sudah tersimpan di bundle (tab "Rekap Forecast <bulan>" sangat lambat dibaca).
// Hanya mengisi sel yang BELUM ada di web -- isian/koreksi Forecaster (termasuk sel yang sengaja dikosongkan)
// tidak pernah ditimpa. Repo publik: log hanya jumlah tanggal/outlet/sel, tanpa angka waste.
import {pathToFileURL} from 'node:url';
import {fetchSheetRows, recapSource} from './waste-recap.mjs';
import {outletLookup} from './performance-summary.mjs';
import {signIn, fetchBundle, listDocs, commitPartial} from './pack-forecast-reference.mjs';

// Judul kolom sheet -> kunci kolom web (sama dengan COLS di forecast/forecast-daily-recap.js).
const HEAD = [[/^ochis$/, 'ochis'], [/^ocho$/, 'ocho'], [/^mchis$/, 'mchis'], [/^mcho$/, 'mcho'], [/^mini/, 'mini'], [/^cisfon ekstra keju/, 'cek'], [/^cisfon lite ekstra keju/, 'clek'],
 [/^cisfon butter/, 'cb'], [/^cisfon keju/, 'ck'], [/^cisfon lite keju/, 'clk'], [/^cisfon kurma/, 'ckr'], [/^roti manis sosis/, 'rs'], [/^roti manis abon/, 'ra'], [/^roti manis coklat meses/, 'rcm'],
 [/^roti manis coklat keju/, 'rck'], [/^roti manis coklat pisang/, 'rcp'], [/^roti manis vanilla/, 'rv'], [/^mchis less/, 'mchisl'], [/^mcho less/, 'mchol'], [/^sweet layer coklat 150/, 'sl150'],
 [/^sweet layer coklat 300/, 'sl300'], [/^sweet layer tiramisu/, 'slt']];
const SINGLE = new Set(['ochis', 'ocho', 'mchis', 'mcho', 'mchisl', 'mchol']);
const MONTHS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const num = v => { const s = String(v ?? '').replace(/[^0-9.-]/g, ''); if (!s || s === '-' || s === '.') return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const isoDate = l => { const m = String(l).trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/); const mi = m ? MONTHS_EN.indexOf(m[2].toLowerCase()) : -1; return mi < 0 ? null : `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`; };

// Kolom sheet -> [indeks, kunci sel]. Produk 3 umur: kolom bertajuk = h-1, dua kolom kosong berikutnya = h-2, h-3.
export function columnMap(header) {
 const cols = []; let key = null, age = 0;
 for (let i = 2; i < header.length; i++) {
  const h = String(header[i] || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (/^nominal\b/.test(h)) break;
  if (h) { key = HEAD.find(([re]) => re.test(h))?.[1] || null; age = 1; }
  else if (key && !SINGLE.has(key) && age < 3) age++;
  else continue;
  if (key) cols.push([i, SINGLE.has(key) ? key : key + age]);
 }
 return cols;
}
export function parseWaste(rows, getId, from, to) {
 const cols = columnMap(rows[0] || []), out = {};
 for (const r of rows.slice(1)) {
  const date = isoDate(r[0]), id = r[1] && getId(r[1]);
  if (!date || !id || date < from || date > to) continue;
  for (const [i, k] of cols) { const v = num(r[i]); if (v == null || v === 0) continue; const o = ((out[date] ||= {})[id] ||= {}); o[k] = (o[k] || 0) + v; }
 }
 return out;
}

async function main() {
 const today = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Jakarta'}).format(new Date());
 const from = process.env.RECAP_IMPORT_FROM || '2026-12-01', to = today;
 const {idToken, uid} = await signIn(process.env);
 const bundle = await fetchBundle('forecastPlans/reference_current', idToken);
 const profiles = bundle?.globals?.OUTLET_INTELLIGENCE; if (!profiles) throw Error('Profil outlet tidak tersedia.');
 const getId = outletLookup(profiles), src = recapSource();
 const rows = await fetchSheetRows(src.sheetId, src.wasteTab || 'WASTE', 300000);
 const sheet = parseWaste(rows, getId, from, to);
 const lost = bundle.globals?.DAILY_RECAP_SUMMARY?.lostSalesMinutes || {};
 for (const [d, outlets] of Object.entries(lost)) if (d >= from && d <= to) for (const [id, m] of Object.entries(outlets || {})) if (typeof m === 'number') ((sheet[d] ||= {})[id] ||= {}).lost = m;
 const existing = Object.fromEntries((await listDocs('forecastDailyRecap', idToken)).map(x => [x.id, x.data]));
 const docs = []; let cells = 0;
 for (const [date, outlets] of Object.entries(sheet)) {
  const fields = {}, have = existing[date]?.o || {};
  for (const [id, vals] of Object.entries(outlets)) for (const [k, v] of Object.entries(vals)) if (!(have[id] && k in have[id])) { fields[`o.${id}.${k}`] = v; cells++; }
  if (!Object.keys(fields).length) continue;
  Object.assign(fields, {date, by: uid, byName: 'Impor sheet Rekap'});
  docs.push({path: 'forecastDailyRecap/' + date, fields, serverTime: ['at']});
 }
 if (docs.length) await commitPartial(docs, idToken);
 console.log(`Impor Rekap Harian ${from} s.d. ${to}: ${Object.keys(sheet).length} tanggal di sheet, ${docs.length} tanggal diperbarui, ${cells} sel baru.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('Impor Rekap Harian belum berhasil: ' + String(e?.message || '').replace(/https?:\S+/g, '').slice(0, 200)); process.exitCode = 1; });
