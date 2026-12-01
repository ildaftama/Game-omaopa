// Peran & otoritas HRIS. Daftar izin dan peran bawaan; Master bisa mengubah otoritas tiap peran
// lewat dokumen settings/peranAkses (disimpan oleh fungsi simpanPeranAkses).
const IZIN = [
  ['aksesHrd', 'Buka halaman HRD'],
  ['lihatKaryawan', 'Lihat data semua karyawan'],
  ['ubahKaryawan', 'Ubah data karyawan'],
  ['buatAkun', 'Buat akun & reset password karyawan'],
  ['aturPeran', 'Mengangkat / mengubah peran karyawan'],
  ['hapusKaryawan', 'Hapus karyawan permanen'],
  ['verifikasiWajah', 'Verifikasi wajah karyawan'],
  ['lihatAbsensi', 'Lihat absensi semua karyawan'],
  ['setujuiCuti', 'Validasi cuti & lembur'],
  ['catatDisiplin', 'Catat SP, denda, dan KPI'],
  ['kelolaPayroll', 'Kelola payroll'],
  ['pengaturan', 'Ubah pengaturan (lokasi, sumber jadwal, organisasi)'],
  ['hapusAbsensi', 'Hapus data absensi, cuti, lembur, payroll & laporan WFA (mis. masa uji coba)'],
];
const SEMUA = IZIN.reduce((o, x) => { o[x[0]] = true; return o; }, {});
const kosong = () => IZIN.reduce((o, x) => { o[x[0]] = false; return o; }, {});
const dengan = (...ids) => Object.assign(kosong(), ids.reduce((o, k) => { o[k] = true; return o; }, {}));
// tingkat = jabatan untuk alur kerja lama (persetujuan cuti tim, absen bebas lokasi, dll.)
const BAWAAN = {
  master:       { nama: 'Master',        tingkat: 'gm',           urut: 1, terkunci: true, izin: SEMUA },
  manajerHrd:   { nama: 'Manajer HRD',   tingkat: 'manajer',      urut: 2, izin: dengan('aksesHrd', 'lihatKaryawan', 'ubahKaryawan', 'buatAkun', 'aturPeran', 'verifikasiWajah', 'lihatAbsensi', 'setujuiCuti', 'catatDisiplin', 'kelolaPayroll', 'pengaturan', 'hapusAbsensi') },
  hrd:          { nama: 'HRD',           tingkat: 'staff',        urut: 3, izin: dengan('aksesHrd', 'lihatKaryawan', 'ubahKaryawan', 'buatAkun', 'verifikasiWajah', 'lihatAbsensi', 'setujuiCuti', 'catatDisiplin') },
  // owner 1 Des 2026: HRD dipecah per bidang; payroll hanya HRD Payroll (+ Master, GM, Manajer HRD)
  hrdRekrutmen: { nama: 'HRD Rekrutmen & Development', tingkat: 'staff', urut: 3, izin: dengan('aksesHrd', 'lihatKaryawan', 'ubahKaryawan', 'buatAkun', 'verifikasiWajah', 'lihatAbsensi', 'setujuiCuti', 'catatDisiplin') },
  hrdPayroll:   { nama: 'HRD Payroll',   tingkat: 'staff',        urut: 4, izin: dengan('aksesHrd', 'lihatKaryawan', 'lihatAbsensi', 'setujuiCuti', 'kelolaPayroll') },
  gm:           { nama: 'General Manager', tingkat: 'gm',         urut: 2, terkunci: true, izin: SEMUA },   // setara Master (permintaan pemilik)
  manajer:      { nama: 'Manajer',       tingkat: 'manajer',      urut: 5, izin: kosong() },
  spv:          { nama: 'Supervisor',    tingkat: 'spv',          urut: 6, izin: kosong() },
  kepalaOutlet: { nama: 'Captain / Koordinator', tingkat: 'kepalaOutlet', urut: 7, izin: kosong() },
  karyawan:     { nama: 'Karyawan',      tingkat: 'staff',        urut: 9, terkunciNama: true, izin: kosong() },
};
// gabungkan bawaan + pengaturan Master
function daftarPeran(simpanan) {
  const out = {};
  Object.keys(BAWAAN).forEach((id) => { out[id] = JSON.parse(JSON.stringify(BAWAAN[id])); });
  Object.keys(simpanan || {}).forEach((id) => {
    const s = simpanan[id] || {}; if (id === 'master' || id === 'gm') return;   // Master & GM selalu punya semua izin
    const b = out[id] || { nama: s.nama || id, tingkat: 'staff', urut: 8, izin: kosong(), kustom: true };
    if (s.nama && !b.terkunciNama) b.nama = String(s.nama).slice(0, 40);
    if (s.tingkat && ['staff', 'spv', 'manajer', 'gm', 'kepalaOutlet'].includes(s.tingkat)) b.tingkat = s.tingkat;
    if (s.izin) IZIN.forEach(([k]) => { if (k in s.izin) b.izin[k] = !!s.izin[k]; });
    if (s.dihapus && b.kustom) return;
    out[id] = b;
  });
  return out;
}
module.exports = { IZIN, BAWAAN, daftarPeran, kosong };
