# Sinkron sheet karyawan → HRIS

Skrip `hris-sheet-sync.gs` membaca sheet **Metavest Employees** setiap 5 menit, lalu memperbarui data karyawan di omaopa.fun/hrd.html. Sinkronnya satu arah: sheet tidak pernah diubah (izin yang diminta hanya `spreadsheets.readonly`).

## Pasang (sekali saja, di akun Google pemilik project Firebase)
1. Buka https://script.google.com, lalu klik **New project**. Beri nama "Sinkron Karyawan HRIS".
2. Hapus isi `Code.gs`, lalu tempel seluruh isi `hris-sheet-sync.gs`.
3. Buka **Project Settings** (ikon gerigi):
   - Centang **Show "appsscript.json"**, lalu ganti isi `appsscript.json` dengan file `appsscript.json` di folder ini.
   - Di **Script Properties**, tambah `SHEET_ID` berisi id sheet (bagian URL di antara `/d/` dan `/edit`).
4. Pilih fungsi `cekKoneksi`, lalu klik **Run** dan izinkan aksesnya. Log harus berakhir dengan "Semua beres".
5. Jalankan `sinkronKaryawan` sekali. Run pertama menulis semua karyawan.
6. Jalankan `pasangSinkron` supaya sinkron berjalan otomatis tiap 5 menit.

## Perilaku
- Kalau sheet tidak berubah, skrip langsung berhenti tanpa membaca atau menulis data karyawan. Hanya status sinkron yang diperbarui.
- Yang ditulis hanya baris yang berubah. Baris yang hilang dari sheet membuat karyawannya dinonaktifkan di web.
- Pengaman: kalau jumlah baris turun lebih dari 10% (misalnya sheet terhapus sebagian), sinkron berhenti dan web menampilkan peringatan. Kalau penurunannya memang benar, jalankan `sinkronPenuh`.
- Di web, kolom yang berasal dari sheet dikunci: nama, posisi, kontrak, BPJS, PrivyID, status aktif, dan lokasi (kalau lokasi sheet cocok dengan lokasi absen). Kolom lain tetap bisa diubah HRD.
- Kalau HR menambahkan kolom **ID Karyawan** di tab All Employee, kolom itu dipakai sebagai kunci. Dengan begitu nama boleh diganti tanpa membuat data dobel.

## Mengubah skrip
Edit `hris-sheet-sync.part.gs` (logika sinkron) atau `../hris-import.js` (pemetaan kolom). Setelah itu jalankan `node integration/build-hris-sheet-sync.mjs`, lalu tempel ulang `hris-sheet-sync.gs` ke Apps Script.
