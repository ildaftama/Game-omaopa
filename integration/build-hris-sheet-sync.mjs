// Menyusun integration/hris-sheet-sync.gs = hris-import.js (pemetaan yang sama dengan web) + hris-sheet-sync.part.gs.
// Jalankan ulang setiap kali salah satunya berubah: node integration/build-hris-sheet-sync.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const mapping = readFileSync(join(here, '..', 'hris-import.js'), 'utf8');
const part = readFileSync(join(here, 'hris-sheet-sync.part.gs'), 'utf8');
const out = '// FILE HASIL BUILD — jangan diedit langsung. Sumber: hris-import.js + integration/hris-sheet-sync.part.gs\n\n'
  + part + '\n\n// ===== Pemetaan sheet → data karyawan (salinan hris-import.js) =====\n' + mapping;
writeFileSync(join(here, 'hris-sheet-sync.gs'), out);
console.log('hris-sheet-sync.gs ditulis (' + out.length + ' karakter)');
