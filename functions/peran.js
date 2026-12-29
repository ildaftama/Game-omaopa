// Peran & otoritas HRIS. Daftar izin dan peran bawaan; Master bisa mengubah otoritas tiap peran
// lewat dokumen settings/peranAkses (disimpan oleh fungsi simpanPeranAkses).
const IZIN = [
  ['aksesHrd', 'Buka halaman HRD'],
  ['lihatKaryawan', 'Lihat data semua karyawan'],
  ['ubahKaryawan', 'Ubah data karyawan'],
  ['buatAkun', 'Buat akun & reset password karyawan'],
  ['aturPeran', 'Mengangkat / mengubah peran karyawan'],
  ['kelolaPeran', 'Tambah, ubah & hapus peran (hanya peran di bawahnya)'],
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
// urut = hierarki peran (1 = tertinggi). Owner 1 Des 2026: peran hanya bisa mengelola peran DI BAWAHNYA (urut lebih besar),
//        mis. HRD Payroll & HRD Rekrutmen tidak bisa mengubah Manajer HRD. Master & GM selalu di puncak.
const BAWAAN = {
  master:       { nama: 'Master',        tingkat: 'gm',           urut: 1, terkunci: true, izin: SEMUA },
  gm:           { nama: 'General Manager', tingkat: 'gm',         urut: 1, terkunci: true, izin: SEMUA },   // setara Master (permintaan pemilik)
  manajerHrd:   { nama: 'Manajer HRD',   tingkat: 'manajer',      urut: 2, izin: dengan('aksesHrd', 'lihatKaryawan', 'ubahKaryawan', 'buatAkun', 'aturPeran', 'kelolaPeran', 'verifikasiWajah', 'lihatAbsensi', 'setujuiCuti', 'catatDisiplin', 'kelolaPayroll', 'pengaturan', 'hapusAbsensi') },
  manajer:      { nama: 'Manajer',       tingkat: 'manajer',      urut: 2, izin: kosong() },
  hrd:          { nama: 'HRD',           tingkat: 'staff',        urut: 3, izin: dengan('aksesHrd', 'lihatKaryawan', 'ubahKaryawan', 'buatAkun', 'verifikasiWajah', 'lihatAbsensi', 'setujuiCuti', 'catatDisiplin') },
  // owner 1 Des 2026: HRD dipecah per bidang; payroll hanya HRD Payroll (+ Master, GM, Manajer HRD)
  hrdRekrutmen: { nama: 'HRD Rekrutmen & Development', tingkat: 'staff', urut: 3, izin: dengan('aksesHrd', 'lihatKaryawan', 'ubahKaryawan', 'buatAkun', 'verifikasiWajah', 'lihatAbsensi', 'setujuiCuti', 'catatDisiplin') },
  hrdPayroll:   { nama: 'HRD Payroll',   tingkat: 'staff',        urut: 3, izin: dengan('aksesHrd', 'lihatKaryawan', 'lihatAbsensi', 'setujuiCuti', 'kelolaPayroll') },
  spv:          { nama: 'Supervisor',    tingkat: 'spv',          urut: 4, izin: kosong() },
  kepalaOutlet: { nama: 'Captain / Koordinator', tingkat: 'kepalaOutlet', urut: 5, izin: kosong() },
  karyawan:     { nama: 'Karyawan',      tingkat: 'staff',        urut: 9, terkunciNama: true, izin: kosong() },
};
const TIDAK_BISA_DIHAPUS = ['master', 'gm', 'karyawan'];
// gabungkan bawaan + pengaturan Master
function daftarPeran(simpanan) {
  const out = {};
  Object.keys(BAWAAN).forEach((id) => { out[id] = JSON.parse(JSON.stringify(BAWAAN[id])); });
  Object.keys(simpanan || {}).forEach((id) => {
    const s = simpanan[id] || {}; if (id === 'master' || id === 'gm') return;   // Master & GM selalu punya semua izin
    const b = out[id] || { nama: s.nama || id, tingkat: 'staff', urut: 6, izin: kosong(), kustom: true };
    if (s.nama && !b.terkunciNama) b.nama = String(s.nama).slice(0, 40);
    if (s.tingkat && ['staff', 'spv', 'manajer', 'gm', 'kepalaOutlet'].includes(s.tingkat)) b.tingkat = s.tingkat;
    if (id !== 'karyawan' && Number(s.urut) >= 2 && Number(s.urut) <= 8) b.urut = Math.round(Number(s.urut));
    if (s.izin) IZIN.forEach(([k]) => { if (k in s.izin) b.izin[k] = !!s.izin[k]; });
    if (s.dihapus && !TIDAK_BISA_DIHAPUS.includes(id)) { delete out[id]; return; }
    out[id] = b;
  });
  return out;
}
// Peran efektif seseorang: Master (dokumen staff) > peran di data karyawan > akun staff HRD lama > Karyawan. Dipakai index.js dan ruang.js.
// Audit keamanan 19 Des 2026: peran dari dok karyawan hanya berlaku bila sudah disetujui HRD & aktif
// (dok karyawan bisa dibuat sendiri oleh pendaftar), dan Master lewat email harus akun nomor HP persis.
const MASTER_PHONE = '6287820498399';
function peranEfektif(staff, karyawan, daftar, email) {
  const x = staff || {}, kv = karyawan && karyawan.approvalStatus === 'approved' && karyawan.active !== false ? karyawan : {};
  if (kv.peran === 'gm' && daftar.gm) return 'gm';          // GM punya akun sendiri (setara Master), dibedakan dari akun Master nomor HP
  if (x.master === true || email === MASTER_PHONE + '@phone.omaopa.fun') return 'master';
  if (kv.peran && daftar[kv.peran]) return kv.peran;
  return x.hrd === true && daftar.hrd ? 'hrd' : 'karyawan';
}
module.exports = { MASTER_PHONE, peranEfektif, IZIN, BAWAAN, daftarPeran, kosong, TIDAK_BISA_DIHAPUS };
