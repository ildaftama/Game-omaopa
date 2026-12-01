import fs from 'node:fs';
import { createEsbClient } from './esb-client.mjs';

// Owner 2026-12-01: katalog menu ESB untuk POS pesanan CS. HANYA membaca laporan sales-menu-cogs
// beberapa hari terakhir di semua cabang, lalu mencetak agregat NAMA MENU, jenis baris, kategori,
// jumlah terjual dan harga satuan (median). Komponen paket / topping dicatat bersama menu induknya.
// Tidak ada nomor nota, nama pelanggan, atau data pribadi yang dicetak.
// Jalankan: ESB_USERNAME=... ESB_PASSWORD=... node integration/esb-menu-catalog.mjs [hari=4]

const DAYS = Math.max(1, Math.min(10, Number(process.argv[2]) || 4));
const wib = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
const dates = Array.from({ length: DAYS }, (_, i) => wib(new Date(Date.now() - (i + 1) * 864e5)));
const { branches } = JSON.parse(fs.readFileSync('integration/pcs-branches.json', 'utf8'));
const client = createEsbClient({ username: process.env.ESB_USERNAME, password: process.env.ESB_PASSWORD });
const SAFE_KEYS = /^(menu|rowType|salesType|qty|price|total|discount|category|group|package|parent|header|sales(Num|No|ID|Id)|id$|seq|line|detail|uom|extra|modifier|notes?)/i;
const menus = new Map(), pairs = new Map();
let keysShown = false, calls = 0, failed = 0;
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const catOf = r => r.menuCategoryName || r.menuCategory || r.categoryName || r.menuGroupName || r.menuGroup || '';
for (const b of branches) {
 for (const date of dates) {
  let rows;
  try { calls++; ({ rows } = await client.pages('sales-menu-cogs', { branchID: String(b.branchID), salesDate: date, salesMenuCogsType: 'Standard', showMenuPackage: '1' })); }
  catch (e) { failed++; continue; }
  if (!keysShown && rows.length) { keysShown = true; console.log('KEYS ' + JSON.stringify(Object.keys(rows[0]).filter(k => SAFE_KEYS.test(k)))); console.log('ALLKEYS ' + JSON.stringify(Object.keys(rows[0]))); }
  let head = null;
  for (const r of rows) {
   if (r.salesType !== 'Sales') continue;
   const name = String(r.menuName || '').trim(); if (!name) continue;
   const type = String(r.rowType || '');
   const k = name + '|' + type, m = menus.get(k) || { name, type, cat: catOf(r), qty: 0, rows: 0, prices: [], outlets: new Set() };
   m.qty += Number(r.qty) || 0; m.rows++; m.outlets.add(b.id);
   const q = Number(r.qty) || 0, t = Number(r.total) || 0; if (q > 0 && t > 0) m.prices.push(Math.round(t / q));
   menus.set(k, m);
   if (type === 'PACKAGE_HEADER' || type === 'ALACARTE' || type === '') head = name;
   else if (head) { const pk = head + ' >> ' + name + ' [' + type + ']'; pairs.set(pk, (pairs.get(pk) || 0) + 1); }
  }
 }
}
const list = [...menus.values()].map(m => ({ name: m.name, type: m.type, cat: m.cat, qty: m.qty, rows: m.rows, outlets: m.outlets.size, price: med(m.prices), minPrice: m.prices.length ? Math.min(...m.prices) : null, maxPrice: m.prices.length ? Math.max(...m.prices) : null }))
 .sort((a, b) => b.qty - a.qty);
console.log('SUMMARY ' + JSON.stringify({ dates, branches: branches.length, calls, failed, menus: list.length }));
for (let i = 0; i < list.length; i += 40) console.log('MENUS ' + JSON.stringify(list.slice(i, i + 40)));
const pl = [...pairs].sort((a, b) => b[1] - a[1]).slice(0, 400);
for (let i = 0; i < pl.length; i += 60) console.log('PAIRS ' + JSON.stringify(pl.slice(i, i + 60)));
// Disimpan sebagai data publik POS CS (hanya nama menu, kategori, jumlah agregat, harga).
fs.writeFileSync('forecast/cs-menu-catalog.json', JSON.stringify({ generatedAt: new Date().toISOString(), dates, menus: list, pairs: pl }));
