import fs from 'node:fs';
import { signIn } from './pack-forecast-reference.mjs';

// Owner 2026-12-01: rincian sheet PESANAN sejak Desember 2026 (hasil pcs_orders.py di .pcs-temp) dikirim ke
// Firestore privat csSheet/{YYYY-MM}. Dibaca halaman CS untuk mencocokkan dengan pesanan yang diinput di web.
// Tidak dicetak ke log; repo publik tidak menyimpan file ini.
const PROJECT = 'oma-opa-game';
const FILE = '.pcs-temp/sheet-orders.json';
if (!fs.existsSync(FILE)) { console.log('Tidak ada rincian sheet untuk disinkronkan.'); process.exit(0); }
const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const months = new Map();
for (const o of list) { const m = String(o.date || '').slice(0, 7); if (!/^\d{4}-\d{2}$/.test(m)) continue; if (!months.has(m)) months.set(m, []); months.get(m).push(o); }
const { idToken, uid } = await signIn(process.env);
const writes = [...months].map(([m, orders]) => {
 const json = JSON.stringify(orders);
 if (json.length > 900000) throw Error('Rincian sheet bulan ' + m + ' terlalu besar.');
 return { update: { name: `projects/${PROJECT}/databases/(default)/documents/csSheet/${m}`, fields: { json: { stringValue: json }, count: { integerValue: String(orders.length) }, updatedBy: { stringValue: uid } } }, updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] };
});
if (!writes.length) { console.log('Belum ada pesanan sheet sejak Desember 2026.'); process.exit(0); }
const r = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents:commit`, { method: 'POST', headers: { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }), signal: AbortSignal.timeout(30000) });
if (!r.ok) { console.log('::warning::Sinkron rincian sheet ke web belum berhasil (HTTP ' + r.status + '). Aturan Firestore csSheet mungkin belum dipublikasikan.'); process.exit(0); }
console.log('Rincian sheet tersinkron: ' + [...months].map(([m, o]) => m + ' ' + o.length + ' pesanan').join(', '));
