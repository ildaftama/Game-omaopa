// Pemicu sinkronisasi ESB yang TEPAT WAKTU (owner 2026-11-12).
// Jadwal bawaan GitHub Actions ("schedule") telat 4-9 jam (sinkron 21.02 WIB baru jalan 03.00-07.00
// WIB). Skrip ini (Google Apps Script, gratis) memanggil workflow GitHub lewat API tiap jam --
// pemicu manual seperti ini langsung dijalankan GitHub, tidak antre seperti jadwal bawaan.
//
// Cara pasang (sekali saja):
// 1. script.google.com -> Proyek baru -> tempel seluruh isi file ini -> Simpan.
// 2. Setelan proyek (ikon gerigi) -> Zona waktu: (GMT+07:00) Jakarta.
// 3. Setelan proyek -> Properti skrip -> Tambahkan: nama GITHUB_TOKEN, nilai = token GitHub.
// 4. Pilih fungsi "pasang" -> Jalankan -> izinkan akses. Selesai; cek dengan fungsi "uji".
//
// Jadwal (WIB, owner 2026-11-23: tiap jam 09-22):
// 09-17 = omzet SEMENTARA jalur ringan (esb-intraday-live.yml, tanpa latih model/bundle besar);
// 18 = omzet SEMENTARA + catatan pola harian; 19-22 = omzet FINAL hari ini (20-22 = ulangan);
// 07 = tarik ulang 7 hari terakhir (perbaiki laporan yang sempat gagal semalam).

const REPO = 'ildaftama/Game-omaopa';

function tiapJam() {
  const jam = Number(Utilities.formatDate(new Date(), 'Asia/Jakarta', 'H'));
  if (jam >= 9 && jam <= 17) return picu_('esb-intraday-live.yml', null);
  if (jam === 18) return picu_('esb-forecast-refresh.yml', { intraday: '1' });
  if (jam >= 19 && jam <= 22) return picu_('esb-forecast-refresh.yml', {});
  if (jam === 7) return picu_('esb-forecast-orders-refresh.yml', null);
}

function picu_(workflow, inputs) {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('Properti skrip GITHUB_TOKEN belum diisi.');
  const body = { ref: 'main' };
  if (inputs) body.inputs = inputs;
  const res = UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + '/actions/workflows/' + workflow + '/dispatches', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code !== 204) throw new Error('GitHub menolak (' + code + '): ' + res.getContentText().slice(0, 200));
  console.log('Dipicu: ' + workflow + ' ' + JSON.stringify(inputs || {}));
}

// Jalankan SEKALI: memasang pemicu tiap jam (menghapus pemicu lama skrip ini dulu).
function pasang() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('tiapJam').timeBased().everyHours(1).create();
  // Tarikan FINAL lebih awal, ~19.05 WIB (owner 2026-11-13: penjualan jam 20-21 biasanya sedikit,
  // jadi omzet jam 19 sudah cukup untuk mengoreksi prediksi besok malam itu juga). Tarikan tiap
  // jam berikutnya (s.d. jam 22) tetap memperbarui angka hari itu sampai benar2 final.
  ScriptApp.newTrigger('finalMalam').timeBased().atHour(19).nearMinute(5).everyDays(1).inTimezone('Asia/Jakarta').create();
  console.log('Pemicu tiap jam + final malam (~19.05 WIB) terpasang.');
}

// Tarikan omzet FINAL hari ini (~19.05 WIB), supaya prediksi besok sudah terkoreksi malam itu.
function finalMalam() {
  picu_('esb-forecast-refresh.yml', {});
}

// Uji koneksi token: memicu tarikan pesanan & 7 hari terakhir (aman dijalankan kapan saja).
function uji() {
  picu_('esb-forecast-orders-refresh.yml', null);
}

// Tarikan omzet ringan tiap 15 menit, 08.30-20.59 WIB (owner 2026-11-24; mulai 08.30 sejak 2026-11-30).
// Menit ke-50 ke atas dilewati (jam 09-20) karena tiapJam sudah memicu sekitar menit ke-57.
// Catatan: fungsi "pasang" menghapus SEMUA pemicu, termasuk yang ini.
function tiap15Menit() {
  const now = new Date();
  const jam = Number(Utilities.formatDate(now, 'Asia/Jakarta', 'H'));
  const mnt = Number(Utilities.formatDate(now, 'Asia/Jakarta', 'm'));
  if (jam === 8 && mnt >= 30) return picu_('esb-intraday-live.yml', null);
  if (jam < 9 || jam > 20 || mnt >= 50) return;
  picu_('esb-intraday-live.yml', null);
}

// Jalankan SEKALI untuk memulai uji 15 menit (pemicu lain tidak disentuh).
function pasang15Menit() {
  hapus15Menit();
  ScriptApp.newTrigger('tiap15Menit').timeBased().everyMinutes(15).create();
  console.log('Pemicu tiap 15 menit terpasang.');
}

// Hentikan uji 15 menit.
function hapus15Menit() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'tiap15Menit').forEach(t => ScriptApp.deleteTrigger(t));
}

// STOK LEBIH REAL TIME (owner 2026-11-30): tarikan ringan tiap 5 menit, 09.00-20.59 WIB, untuk
// keputusan transfer. Menggantikan pemicu 15 menit. Menit ke-55 ke atas dilewati karena tiapJam
// memicu sekitar menit ke-57. Daily Report tetap dibaca tiap ~15 menit (diatur di workflow).
function tiap5Menit() {
  const now = new Date();
  const jam = Number(Utilities.formatDate(now, 'Asia/Jakarta', 'H'));
  const mnt = Number(Utilities.formatDate(now, 'Asia/Jakarta', 'm'));
  if (jam < 9 || jam > 20 || mnt >= 55) return;
  picu_('esb-intraday-live.yml', null);
}

// Jalankan SEKALI: pasang pemicu 5 menit dan lepas pemicu 15 menit (pemicu lain tidak disentuh).
function pasang5Menit() {
  hapus15Menit();
  hapus5Menit();
  ScriptApp.newTrigger('tiap5Menit').timeBased().everyMinutes(5).create();
  console.log('Pemicu tiap 5 menit terpasang (pemicu 15 menit dilepas).');
}

// Kembali ke 15 menit: jalankan hapus5Menit lalu pasang15Menit.
function hapus5Menit() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'tiap5Menit').forEach(t => ScriptApp.deleteTrigger(t));
}
