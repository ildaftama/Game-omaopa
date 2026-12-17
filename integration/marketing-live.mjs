// Monitoring iklan aktif (owner 16 Des 2026): tab Iklan Meta › Iklan aktif.
// Tarikan ringan & sering (tiap ±1 jam, 07.00–21.00 WIB lewat marketing-live.yml): hanya iklan yang sedang
// berjalan / ditinjau / bermasalah + iklan yang masih membelanjakan uang 3 hari terakhir.
// Hasil ditulis ke dokumen privat kecil forecastPlans/reference_00000000000000a2_0 (kind 'marketing-live').
// Hanya baca dari Meta; tidak mengubah iklan apa pun.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { signIn, writeSmallDoc } from './pack-forecast-reference.mjs';
import { pullLive, LIVE_KEY } from '../functions/marketing-live-core.mjs';
export { pullLive, LIVE_KEY };

const log = (...a) => console.log(...a);

function localToken() {
  const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  try { return JSON.parse(fs.readFileSync(path.join(base, 'meta-api', '.meta-token.json'), 'utf8')).token; } catch { return ''; }
}

export async function main(argv = process.argv.slice(2)) {
  const outFile = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null;
  const extraDays = argv.includes('--hari') ? Number(argv[argv.indexOf('--hari') + 1]) : 3;   // uji: ikutkan iklan yang belanja N hari terakhir
  const token = process.env.META_TOKEN || (argv.includes('--local-secrets') ? localToken() : '');
  if (!token) throw Error('Rahasia belum diisi: META_TOKEN');
  const doc = await pullLive(token, { extraDays });
  if (outFile) { fs.writeFileSync(outFile, JSON.stringify(doc)); log('Tersimpan ke ' + outFile); return; }
  const auth = await signIn(process.env);
  await writeSmallDoc(LIVE_KEY, doc, auth.idToken, auth.uid);
  log(`Tersimpan ke Firestore (${(Buffer.byteLength(JSON.stringify(doc)) / 1024).toFixed(0)} KB).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('Tarikan iklan aktif gagal: ' + e.message); process.exitCode = 1; });
