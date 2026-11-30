// Menyusun integration/hris-sheet-sync.gs (satu file untuk ditempel ke Apps Script) dari:
//   hris-sheet-sync.part.gs (sinkron karyawan) + jadwal-sync.part.gs (sinkron jadwal)
//   + ../hris-import.js (pemetaan karyawan, sama dengan web) + jadwal-parse.js (pembaca sheet jadwal).
// Jalankan ulang setiap kali salah satunya berubah: node integration/build-hris-sheet-sync.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(join(here, ...p), 'utf8');
const NL = '\n';
const out = '// FILE HASIL BUILD — jangan diedit langsung. Sumber: integration/hris-sheet-sync.part.gs, integration/jadwal-sync.part.gs, hris-import.js, integration/jadwal-parse.js' + NL + NL
  + read('hris-sheet-sync.part.gs') + NL + NL
  + read('jadwal-sync.part.gs') + NL + NL
  + '// ===== Pemetaan sheet → data karyawan (salinan hris-import.js) =====' + NL + read('..', 'hris-import.js') + NL + NL
  + '// ===== Pembaca sheet jadwal (salinan integration/jadwal-parse.js) =====' + NL + read('jadwal-parse.js');
writeFileSync(join(here, 'hris-sheet-sync.gs'), out);
console.log('hris-sheet-sync.gs ditulis (' + out.length + ' karakter)');
