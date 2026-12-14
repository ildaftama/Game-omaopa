// ============================================================
//  Oma Opa Cakery — CORE HRD (jadwal, cuti, lembur, WFA, absensi, profil karyawan, struktur organisasi)
//  Dipakai oleh: tim.html, hrd.html, pabrik.html
//  WAJIB dimuat SETELAH <script type="module" src="core-omaopa.js">
//  (butuh window.OmaOpa buat cek peran isHRD/isStaff/dst yang udah didefinisikan di sana)
// ============================================================
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/12.14.0/firebase-functions.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, updateProfile, signOut as fbSignOut,
  EmailAuthProvider, reauthenticateWithCredential, updatePassword
} from "https://www.gstatic.com/firebasejs/12.14.0/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, deleteDoc, addDoc, serverTimestamp, writeBatch,
  collection, getDocs, getCountFromServer, query, orderBy, where, limit, startAfter, onSnapshot
} from "https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js";
import {
  getStorage, ref as storageRef, uploadBytes, getBytes, getDownloadURL
} from "https://www.gstatic.com/firebasejs/12.14.0/firebase-storage.js";

const firebaseConfig = {
  apiKey: "AIzaSyAJ8gae4YgP8FOk1VAA6EC2dFlwhzhV9wg",
  authDomain: "oma-opa-game.firebaseapp.com",
  projectId: "oma-opa-game",
  storageBucket: "oma-opa-game.firebasestorage.app",
  messagingSenderId: "737187594894",
  appId: "1:737187594894:web:07e8fdd4dbb2e5fa903fdf",
  measurementId: "G-PC3ZHJC1R3"
};

// Reuse app Firebase yang sama kalau core-omaopa.js udah initializeApp duluan (harusnya iya, ini file wajib dimuat belakangan)
// OMAOPA_AUTH_SCOPE: nama app Firebase terpisah (lihat core-omaopa.js) supaya sesi HRIS tidak bentrok dengan forecast
const AUTH_SCOPE = (typeof window!=='undefined' && window.OMAOPA_AUTH_SCOPE) ? String(window.OMAOPA_AUTH_SCOPE) : '[DEFAULT]';
const app = getApps().find(a=>a.name===AUTH_SCOPE) || (AUTH_SCOPE==='[DEFAULT]' ? initializeApp(firebaseConfig) : initializeApp(firebaseConfig, AUTH_SCOPE));
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);
const fungsi = getFunctions(app, 'asia-southeast2');   // fungsi server HRIS (functions/index.js)
async function panggil(nama, data){
  try{ const r=await httpsCallable(fungsi, nama, { timeout:70000 })(data||{}); return r.data; }
  catch(e){ const m=String((e&&e.message)||'').trim(); const umum=!m || !/\s/.test(m) || /^[A-Z _]+$/.test(m); throw { code:e&&e.code, message: umum ? 'Server absen belum siap atau sedang sibuk. Coba lagi sebentar lagi.' : m }; }
}
const KARYAWAN_DOMAIN = '@karyawan.omaopa.fun'; // domain khusus karyawan, sengaja terpisah dari akun member
const STAFF_PHONE_DOMAIN = '@phone.omaopa.fun'; // domain akun staff/member lama (dipakai HRD/Master login, BUKAN buat karyawan)

// ---- helper kecil yang didup dari core-omaopa.js (stabil, jarang berubah) ----
function normPhone(raw){
  let s = String(raw||'').replace(/\D/g,'');
  if(!s) return '';
  if(s.startsWith('0')) s = '62'+s.slice(1);
  else if(s.startsWith('62')) {/* ok */}
  else if(s.startsWith('8')) s = '62'+s;
  else s = '62'+s;
  return s;
}
function karyawanEmail(raw){ return normPhone(raw) + KARYAWAN_DOMAIN; }
function staffPhoneEmail(raw){ return normPhone(raw) + STAFF_PHONE_DOMAIN; }
function validPin(p){ return /^\d{6}$/.test(String(p||'')); }
async function createOrReuseAuthAccount(phone, pin, displayName){
  try{
    const res = await createUserWithEmailAndPassword(auth, karyawanEmail(phone), pin);
    const u = res.user;
    try{ if(displayName) await updateProfile(u,{displayName:displayName}); }catch(e){}
    return { uid:u.uid, isNew:true, user:u };
  }catch(err){
    if(err && err.code==='auth/email-already-in-use'){
      try{
        const res2 = await signInWithEmailAndPassword(auth, karyawanEmail(phone), pin);
        return { uid:res2.user.uid, isNew:false, user:res2.user };
      }catch(err2){
        throw {message:'Nomor HP ini sudah terdaftar jadi karyawan. Kalau ini nomor kamu, masukkan PIN yang sama seperti akun karyawan kamu sebelumnya buat lanjut.'};
      }
    }
    throw err;
  }
}

// ---- cek peran: delegasi ke window.OmaOpa (satu-satunya sumber kebenaran, didefinisikan di core-omaopa.js) ----
function isHRD(){ return window.OmaOpa.isHRD(); }
function isSuper(){ return window.OmaOpa.isSuper(); }
function isMaster(){ return window.OmaOpa.isMaster(); }
function isStaff(){ return window.OmaOpa.isStaff(); }
function isAdmin(){ return window.OmaOpa.isAdmin(); }

function haversineMeters(lat1, lng1, lat2, lng2){
  if([lat1,lng1,lat2,lng2].some(v=>typeof v!=='number'||isNaN(v))) return null;
  const R=6371000; const toRad=d=>d*Math.PI/180;
  const dLat=toRad(lat2-lat1), dLng=toRad(lng2-lng1);
  const a=Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLng/2)**2;
  return R * 2*Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

async function registerKaryawan(data){
  const { phone, pin, name, outlet, shift, email, claimDivisi, claimSubDivisi, claimPosisi, claimStrukturalLevel } = data||{};
  if(!name || name.trim().length<2) throw {message:'Isi nama lengkap dulu ya.'};
  if(!normPhone(phone)) throw {message:'Nomor HP belum benar.'};
  if(!validPin(pin)) throw {message:'PIN harus 6 angka.'};
  if(!outlet) throw {message:'Pilih lokasi absen dulu ya.'};
  const emailTrim=(email||'').trim();
  if(!emailTrim || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrim)) throw {message:'Isi email yang valid dulu ya.'};
  const acc = await createOrReuseAuthAccount(phone, pin, name.trim());
  const u = acc.user;
  if(!acc.isNew){
    const existing = await getDoc(doc(db,'karyawan',u.uid));
    if(existing.exists()) throw {message:'Nomor HP ini udah pernah daftar jadi karyawan sebelumnya. Coba masuk (login) aja.'};
  }
  await setDoc(doc(db,'karyawan',u.uid), {
    namaLengkap:name.trim(), phone:normPhone(phone), outlet:outlet,
    shift:(shift||'').trim(), fotoProfil:'',
    claimDivisi:(claimDivisi||'').trim(), claimSubDivisi:(claimSubDivisi||'').trim(), claimPosisi:(claimPosisi||'').trim(), claimStrukturalLevel:(claimStrukturalLevel||'staff').trim(),
    approvalStatus:'pending', active:true,
    registeredAt:serverTimestamp(), updatedAt:serverTimestamp()
  });
  try{ await setDoc(doc(db,'karyawanHR',u.uid), { email:emailTrim, updatedAt:serverTimestamp() }, {merge:true}); }catch(e){}
  return { uid:u.uid };
}

// ---- akun karyawan: ID login (ditentukan HRD/Master) + password. Akun lama berbasis No HP + PIN tetap bisa masuk.
const ID_DOMAIN = '@akun.omaopa.fun';
function sepertiNoHp(v){ return /^(\+?62|0)8\d{7,12}$/.test(String(v||'').replace(/[\s-]/g,'')); }
function idEmail(id){ return String(id||'').trim().toLowerCase()+ID_DOMAIN; }
async function loginKaryawan(user, pass){
  const u=String(user||'').trim(); if(!u) throw {message:'Isi ID login dulu.'};
  if(!pass) throw {message:'Isi password dulu.'};
  if(sepertiNoHp(u)){ await signInWithEmailAndPassword(auth, karyawanEmail(u), pass); return; }
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,29}$/.test(u)) throw {message:'ID login belum benar.'};
  await signInWithEmailAndPassword(auth, idEmail(u), pass);
}
async function gantiPasswordSaya(lama, baru){
  const u=auth.currentUser; if(!u) throw {message:'Masuk dulu ya.'};
  if(String(baru||'').length<8 || !/[a-zA-Z]/.test(baru) || !/[0-9]/.test(baru)) throw {message:'Password baru minimal 8 karakter, berisi huruf dan angka.'};
  try{ await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, lama)); }
  catch(e){ throw {message:'Password lama salah.'}; }
  await updatePassword(u, baru);
  try{ await panggil('passwordSudahDiganti'); }catch(e){}
}
async function buatAkunKaryawan(data){ return panggil('buatAkunKaryawan', data); }
async function aturAkunKaryawan(data){ return panggil('aturAkunKaryawan', data); }

// ---- login buat gerbang hrd.html: nomor HP+PIN yang sama dipakai dua populasi beda —
//      Captain / Koordinator (akun karyawan, domain KARYAWAN_DOMAIN) dan HRD/Master (akun staff lama,
//      domain STAFF_PHONE_DOMAIN). Coba domain karyawan dulu, baru domain staff lama.
async function loginHRDGate(phone, pin){
  // Captain / Koordinator dengan akun ID karyawan
  if(!sepertiNoHp(phone)){ try{ await loginKaryawan(phone, pin); return; }catch(e){ throw {message:'ID atau password salah.'}; } }
  if(!normPhone(phone)) throw {message:'Nomor HP belum benar.'};
  if(!validPin(pin)) throw {message:'PIN harus 6 angka.'};
  try{ await signInWithEmailAndPassword(auth, karyawanEmail(phone), pin); return; }
  catch(e1){
    try{ await signInWithEmailAndPassword(auth, staffPhoneEmail(phone), pin); return; }
    catch(e2){ throw {message:'Nomor HP atau PIN salah.'}; }
  }
}

// ---- HRD bikin akun karyawan langsung (gak lewat pendaftaran mandiri), approved otomatis.
//      Pakai Firebase app kedua biar sesi login HRD yang lagi aktif gak ikut keganti.
async function createKaryawanAccountByHRD(data){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  const { phone, pin, name, outlet, divisi, subDivisi, posisi, strukturalLevel, email } = data||{};
  if(!name || name.trim().length<2) throw {message:'Isi nama lengkap dulu ya.'};
  if(!normPhone(phone)) throw {message:'Nomor HP belum benar.'};
  if(!validPin(pin)) throw {message:'PIN awal harus 6 angka.'};
  if(!outlet) throw {message:'Pilih lokasi absen dulu ya.'};
  const secondaryName='karyawanAdminCreate';
  const secondaryApp = getApps().find(a=>a.name===secondaryName) || initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);
  let newUser;
  try{
    const res = await createUserWithEmailAndPassword(secondaryAuth, karyawanEmail(phone), pin);
    newUser = res.user;
    try{ if(name) await updateProfile(newUser, {displayName:name.trim()}); }catch(e){}
  }catch(err){
    try{ await fbSignOut(secondaryAuth); }catch(e){}
    if(err && err.code==='auth/email-already-in-use') throw {message:'Nomor HP ini sudah punya akun karyawan.'};
    throw err;
  }
  const uid=newUser.uid;
  try{
    await setDoc(doc(db,'karyawan',uid), {
      namaLengkap:name.trim(), phone:normPhone(phone), outlet:outlet, shift:'', fotoProfil:'',
      divisi:(divisi||'').trim(), subDivisi:(subDivisi||'').trim(), posisi:(posisi||'').trim(), strukturalLevel:(strukturalLevel||'staff').trim(),
      approvalStatus:'approved', approvedBy:(auth.currentUser&&auth.currentUser.uid)||'', approvedAt:serverTimestamp(),
      active:true, registeredAt:serverTimestamp(), updatedAt:serverTimestamp()
    });
    const hrPatch={ divisi:(divisi||'').trim(), subDivisi:(subDivisi||'').trim(), posisi:(posisi||'').trim(), strukturalLevel:(strukturalLevel||'staff').trim(), updatedAt:serverTimestamp() };
    if((email||'').trim()) hrPatch.email=email.trim();
    await setDoc(doc(db,'karyawanHR',uid), hrPatch, {merge:true});
  }finally{
    try{ await fbSignOut(secondaryAuth); }catch(e){}
  }
  return { uid:uid };
}

// ---- impor massal dari sheet HR. Karyawan yang belum punya akun disimpan dengan id "imp_…";
//      yang sudah daftar sendiri (tertaut lewat nama) memakai uid akunnya. Ditulis per 200 orang
//      (2 dokumen per orang, di bawah batas 500 operasi per batch).
async function importKaryawanBatch(items, onProgress){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  if(!window.HrisImport) throw {message:'Modul impor belum termuat. Muat ulang halaman.'};
  const dihapus=await getKaryawanDihapus();
  const list=(items||[]).filter(it=>!dihapus[it.docId]); let done=0;
  for(let i=0;i<list.length;i+=200){
    const batch=writeBatch(db);
    list.slice(i,i+200).forEach(it=>{
      const p=window.HrisImport.payloadOf(it);
      const basic=Object.assign(p.basic, { updatedAt:serverTimestamp() });
      if(!it.existing){ basic.registeredAt=serverTimestamp(); basic.phone=''; basic.fotoProfil=''; }
      batch.set(doc(db,'karyawan',it.docId), basic, {merge:true});
      batch.set(doc(db,'karyawanHR',it.docId), Object.assign(p.hr, { importedAt:serverTimestamp(), updatedAt:serverTimestamp() }), {merge:true});
    });
    await batch.commit();
    done=Math.min(list.length,i+200);
    if(onProgress) try{ onProgress(done, list.length); }catch(e){}
  }
  return { ok:done };
}

// status sinkron otomatis sheet → web (ditulis Apps Script "Sinkron Karyawan dari Sheet")
async function getHrisSyncStatus(){
  try{ const snap=await getDoc(doc(db,'settings','hrisSheetSync')); if(!snap.exists()) return null; const x=snap.data();
    const ms=t=>(t&&t.seconds)?t.seconds*1000:0;
    return { lastRunAt:ms(x.lastRunAt), lastChangeAt:ms(x.lastChangeAt), changed:x.changed||0, total:x.total||0, aktif:x.aktif||0, error:x.error||'', deactivated:x.deactivated||0 };
  }catch(e){ return null; }
}

async function getKaryawanProfile(){
  if(!auth.currentUser) return null;
  try{ const snap=await getDoc(doc(db,'karyawan',auth.currentUser.uid));
    return snap.exists() ? Object.assign({id:snap.id}, snap.data()) : null;
  }catch(e){ return null; }
}

async function listKaryawan(){
  if(!(await isHRD())) return [];
  try{ const snap=await getDocs(collection(db,'karyawan')); const arr=[];
    snap.forEach(d=>{ const x=d.data()||{}; arr.push({ id:d.id, namaLengkap:x.namaLengkap||'', phone:x.phone||'', outlet:x.outlet||'', jabatan:x.jabatan||'', shift:x.shift||'', status:x.status||'', approvalStatus:x.approvalStatus||'pending', active:x.active!==false, fotoProfil:x.fotoProfil||'', nomorPegawai:x.nomorPegawai||'',
      email:x.email||'', divisi:x.divisi||'', subDivisi:x.subDivisi||'', posisi:x.posisi||'', strukturalLevel:x.strukturalLevel||'',
      claimDivisi:x.claimDivisi||'', claimSubDivisi:x.claimSubDivisi||'', claimPosisi:x.claimPosisi||'', claimStrukturalLevel:x.claimStrukturalLevel||'',
      isDummy:x.isDummy===true, source:x.source||'', importKey:x.importKey||'', absenMode:x.absenMode||'', perluCek:x.perluCek||null, peran:x.peran||'', cakupan:x.cakupan||null, loginId:x.loginId||'', punyaAkun:x.punyaAkun===true, akunDihapus:x.akunDihapus===true, statusManual:x.statusManual||'', statusManualAlasan:x.statusManualAlasan||'', statusManualTanggal:x.statusManualTanggal||'', rencanaKeluar:x.rencanaKeluar||null, exitWajib:x.exitWajib===true, exitSelesai:x.exitSelesai||0, ts:(x.registeredAt&&x.registeredAt.seconds)?x.registeredAt.seconds*1000:0 }); });
    arr.sort((a,b)=>(a.outlet||'').localeCompare(b.outlet||'')||(a.namaLengkap||'').localeCompare(b.namaLengkap||''));
    return arr;
  }catch(e){ return []; }
}

async function approveKaryawan(uid){
  if(!(await isHRD())) throw {message:'Khusus HRD/admin utama.'};
  if(!uid) throw {message:'ID kosong.'};
  await setDoc(doc(db,'karyawan',uid), { approvalStatus:'approved', approvedBy:(auth.currentUser&&auth.currentUser.uid)||'', approvedAt:serverTimestamp(), updatedAt:serverTimestamp() }, {merge:true});
}

async function rejectKaryawan(uid){
  if(!(await isHRD())) throw {message:'Khusus HRD/admin utama.'};
  if(!uid) throw {message:'ID kosong.'};
  await setDoc(doc(db,'karyawan',uid), { approvalStatus:'ditolak', updatedAt:serverTimestamp() }, {merge:true});
}

async function updateKaryawanProfile(uid, patch){
  if(!(await isHRD())) throw {message:'Khusus HRD/admin utama.'};
  if(!uid) throw {message:'ID kosong.'};
  await setDoc(doc(db,'karyawan',uid), Object.assign({updatedAt:serverTimestamp()}, patch||{}), {merge:true});
}

async function deleteKaryawan(uid){
  if(!(await isMaster())) throw {message:'Khusus master.'};
  if(!uid) throw {message:'ID kosong.'};
  await deleteDoc(doc(db,'karyawan',uid));
  try{ await deleteDoc(doc(db,'karyawanHR',uid)); }catch(e){}
}

// ---- hapus permanen (khusus Master) ----
// Menghapus data karyawan + seluruh riwayatnya. Karyawan dari sheet dicatat di settings/karyawanDihapus
// supaya sinkron sheet tidak membuatnya lagi.
const RIWAYAT_KARYAWAN=['attendance','jadwal','cuti','lembur','payroll','wfaLaporan','karyawanNotif'];
async function getKaryawanDihapus(){
  try{ const s=await getDoc(doc(db,'settings','karyawanDihapus')); return s.exists() ? (s.data().ids||{}) : {}; }catch(e){ return {}; }
}
async function hapusSatuKaryawan_(uid){
  let n=0;
  for(const col of RIWAYAT_KARYAWAN){
    try{
      const snap=await getDocs(query(collection(db,col), where('karyawanUid','==',uid)));
      for(let i=0;i<snap.docs.length;i+=400){ const b=writeBatch(db); snap.docs.slice(i,i+400).forEach(d=>b.delete(d.ref)); await b.commit(); }
      n+=snap.size;
    }catch(e){}
  }
  const b=writeBatch(db); b.delete(doc(db,'karyawanHR',uid)); b.delete(doc(db,'karyawan',uid)); await b.commit();
  return n;
}
async function deleteKaryawanPermanen(list, onProgress){
  if(!(await isMaster())) throw {message:'Hapus permanen khusus Master.'};
  const items=(list||[]).filter(x=>x&&x.id); if(!items.length) return { ok:0, riwayat:0, gagal:0 };
  const nisan={};
  items.forEach(x=>{ if(x.source==='sheet' || x.importKey || String(x.id).indexOf('imp_')===0) nisan[x.id]={ k:x.importKey||'', n:x.namaLengkap||'', at:Date.now() }; });
  if(Object.keys(nisan).length) await setDoc(doc(db,'settings','karyawanDihapus'), { ids:nisan, updatedAt:serverTimestamp() }, {merge:true});
  let ok=0, riwayat=0, gagal=0, idx=0;
  async function worker(){ while(idx<items.length){ const x=items[idx++];
    try{ riwayat+=await hapusSatuKaryawan_(x.id); ok++; }catch(e){ gagal++; }
    if(onProgress) try{ onProgress(ok+gagal, items.length); }catch(e){} } }
  await Promise.all([worker(),worker(),worker(),worker(),worker(),worker()]);
  return { ok, riwayat, gagal };
}

// cara absen: 'lokasi' = wajib di titik lokasi, 'bebas' = bebas lokasi, '' = otomatis menurut jabatan
// (otomatis bebas untuk GM, manajer, dan SPV yang tidak punya lokasi tetap)
function absenBebasLokasi(profile, hr){
  const m=(profile&&profile.absenMode)||''; if(m==='bebas') return true; if(m==='lokasi') return false;
  const lvl=(hr&&hr.strukturalLevel)||(profile&&profile.strukturalLevel)||'';
  return lvl==='gm' || lvl==='manajer' || (lvl==='spv' && !(profile&&profile.outlet));
}

// ---- verifikasi wajah (lewat fungsi server) ----
async function daftarWajah(fotos, setuju){ return panggil('daftarWajah', { fotos, setuju:!!setuju }); }
async function statusWajahSaya(){ try{ return await panggil('statusWajahSaya'); }catch(e){ return { status:'tidak_tersedia', error:e.message }; } }
async function absenWajah(data){ return panggil('absenWajah', data); }
async function daftarWajahHRD(status, tanpaFoto){ return panggil('daftarWajahHRD', { status:status||'menunggu', tanpaFoto:!!tanpaFoto }); }
async function daftarCekWajahAbsen(){ return panggil('daftarCekWajahAbsen', {}); }
async function putuskanCekWajahAbsen(id, sesuai){ return panggil('putuskanCekWajahAbsen', { id, sesuai:!!sesuai }); }
async function putuskanWajah(uid, setuju, catatan){ return panggil('putuskanWajah', { uid, setuju:!!setuju, catatan:catatan||'' }); }
async function peranSaya(){ try{ return await panggil('peranSaya'); }catch(e){ return null; } }
async function daftarPeranAkses(){ return panggil('daftarPeranAkses'); }
async function simpanPeranAkses(peran){ return panggil('simpanPeranAkses', { peran }); }
async function ubahPeran(x){ return panggil('ubahPeran', x); }
async function muatTampilan(){ try{ const s=await getDoc(doc(db,'settings','tampilan')); if(s.exists()){ const v=s.data(); return { tema:v.tema||'navy', slip:v.slip||null }; } return { tema:'navy', slip:null }; }catch(e){ return panggil('tampilanAmbil'); } }
const simpanTampilan=(x)=>panggil('simpanTampilan', x||{});
const kirimPengingatDataDiri=(uids)=>panggil('kirimPengingatDataDiri', { uids }), slipKaryawan=(uid)=>panggil('slipKaryawan', { uid });
const retensiAmbil=()=>panggil('retensiAmbil'), simpanRetensi=(x)=>panggil('simpanRetensi', x), retensiJalankan=()=>panggil('retensiJalankan'),
  dataRingkasan=()=>panggil('dataRingkasan'), dataWajah=(x)=>panggil('dataWajah', x||{}), dataAbsen=(x)=>panggil('dataAbsen', x);
async function hapusPeran(id){ return panggil('hapusPeran', { id }); }
async function riwayatPeran(){ return panggil('riwayatPeran', {}); }
async function pulihkanPeran(id){ return panggil('pulihkanPeran', { id }); }
async function aturPeran(uid, peran){ return panggil('aturPeran', { uid, peran }); }
async function statusWajahSemua(){ try{ return (await panggil('statusWajahSemua')).status||{}; }catch(e){ return null; } }
// semua data HR sekaligus (satu kali baca koleksi) untuk tab Kelengkapan data
async function listKaryawanHRSemua(){
  if(!(await isHRD())) return {};
  const snap=await getDocs(collection(db,'karyawanHR')), out={};
  snap.forEach(d=>{ const x=d.data()||{}; out[d.id]={ email:x.email||'', dob:x.dob||'', alamat:x.alamat||'', noKtp:x.noKtp||'', noHp:x.noHp||'',
    kontakDaruratNama:x.kontakDaruratNama||'', kontakDaruratHp:x.kontakDaruratHp||'', bpjsTk:x.bpjsTk||'', privyId:x.privyId||'', jenisKelamin:x.jenisKelamin||'', alamatDomisili:x.alamatDomisili||'', domisiliSamaKtp:x.domisiliSamaKtp===true, tanggalMasuk:x.tanggalMasuk||'',
    kontrakJenis:x.kontrakJenis||'', kontrakSelesai:x.kontrakSelesai||'', divisi:x.divisi||'', strukturalLevel:x.strukturalLevel||'' }; });
  return out;
}
async function hapusWajah(uid){ return panggil('hapusWajah', { uid }); }

// ---- sumber sheet jadwal (dibaca Apps Script "Sinkron Karyawan HRIS") ----
async function getJadwalSumber(){
  try{ const s=await getDoc(doc(db,'settings','jadwalSumber')); const x=s.exists()?s.data():{};
    return { sumber:x.sumber||[], office:Object.assign({ aktif:true, kataLokasi:'Office', jamMulai:'08:00', jamSelesai:'17:00', hari:[1,2,3,4,5] }, x.office||{}), alias:x.alias||{} };
  }catch(e){ return { sumber:[], office:{ aktif:true, kataLokasi:'Office', jamMulai:'08:00', jamSelesai:'17:00', hari:[1,2,3,4,5] }, alias:{} }; }
}
// radius absen bawaan (meter); per lokasi bisa diganti lewat outlets.radiusM
async function getRadiusBawaan(){ try{ const s=await getDoc(doc(db,'settings','absen')); const v=s.exists()?Number(s.data().radiusBawaan):0; return v>=5&&v<=2000?v:75; }catch(e){ return 75; } }
async function saveRadiusBawaan(m){ if(!(await isHRD())) throw {message:'Khusus HRD/Master.'}; m=Math.round(Number(m)); if(!(m>=5&&m<=2000)) throw {message:'Radius 5–2000 meter.'};
  await setDoc(doc(db,'settings','absen'), { radiusBawaan:m, updatedAt:serverTimestamp() }, {merge:true}); }
async function saveJadwalSumber(data){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  const sumber=(data.sumber||[]).map(x=>({ id:String(x.id||Date.now().toString(36)), nama:String(x.nama||'').trim(), sheetId:String(x.sheetId||'').trim(), aktif:x.aktif!==false, durasiJam:Number(x.durasiJam)||8, hanya:String(x.hanya||'').slice(0,200) })).filter(x=>x.nama&&x.sheetId);
  await setDoc(doc(db,'settings','jadwalSumber'), { sumber, office:data.office||{}, alias:data.alias||{}, updatedAt:serverTimestamp() });
}
async function getJadwalSyncStatus(){
  try{ const s=await getDoc(doc(db,'settings','jadwalSync')); if(!s.exists()) return null; const x=s.data(); const ms=t=>(t&&t.seconds)?t.seconds*1000:0;
    return { lastRunAt:ms(x.lastRunAt), lastChangeAt:ms(x.lastChangeAt), total:x.total||0, ubah:x.ubah||0, hapus:x.hapus||0, dari:x.dari||'', sampai:x.sampai||'', error:x.error||'', laporan:x.laporan||[] };
  }catch(e){ return null; }
}

// ---- halaman Tim: riwayat absen sendiri (satu filter kesetaraan, tanpa indeks gabungan) ----
async function listMyAbsensi(fromYmd, toYmd){
  if(!auth.currentUser) return [];
  const from=fromYmd?new Date(fromYmd+'T00:00:00').getTime():0, to=toYmd?new Date(toYmd+'T23:59:59.999').getTime():Infinity;
  // hemat baca: hanya rentang tanggal yang diminta (indeks karyawanUid+createdAt); cadangan ke semua riwayat bila indeks belum siap
  let snap=null;
  if(fromYmd){ try{ const syarat=[where('karyawanUid','==',auth.currentUser.uid), where('createdAt','>=',new Date(from))]; if(toYmd) syarat.push(where('createdAt','<=',new Date(to)));
    snap=await getDocs(query(collection(db,'attendance'), ...syarat)); }catch(e){ snap=null; } }
  if(!snap) snap=await getDocs(query(collection(db,'attendance'), where('karyawanUid','==',auth.currentUser.uid)));
  const arr=[];
  snap.forEach(d=>{ const x=d.data(), ts=(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0;
    if(ts>=from && ts<=to) arr.push({ id:d.id, type:x.type||'', outlet:x.outlet||'', mode:x.mode||'normal', backupStatus:x.backupStatus||'', jarak:(typeof x.jarak==='number'?x.jarak:null), faceCheckFailed:x.faceCheckFailed===true, ts }); });
  arr.sort((a,b)=>a.ts-b.ts);
  return arr;
}
async function listMyJadwalRange(fromYmd, toYmd){
  if(!auth.currentUser) return [];
  return listJadwalForKaryawan(auth.currentUser.uid, fromYmd, toYmd);
}

// ---- catatan disiplin & performa (SP, denda, KPI) disimpan di karyawanHR, ditulis HRD ----
async function addCatatanKaryawan(uid, jenis, item){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  if(['sp','denda','kpi'].indexOf(jenis)<0) throw {message:'Jenis catatan tidak dikenal.'};
  const snap=await getDoc(doc(db,'karyawanHR',uid)); const cur=snap.exists()?(snap.data()[jenis]||[]):[];
  const it=Object.assign({ id:Date.now().toString(36)+Math.random().toString(36).slice(2,6), dibuatOleh:auth.currentUser.uid, dibuatPada:new Date().toISOString() }, item||{});
  const list=(jenis==='kpi') ? cur.filter(x=>x.periode!==it.periode).concat([it]) : cur.concat([it]);
  await setDoc(doc(db,'karyawanHR',uid), { [jenis]:list, updatedAt:serverTimestamp() }, {merge:true});
  return list;
}
async function removeCatatanKaryawan(uid, jenis, id){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  const snap=await getDoc(doc(db,'karyawanHR',uid)); const cur=snap.exists()?(snap.data()[jenis]||[]):[];
  const list=cur.filter(x=>x.id!==id);
  await setDoc(doc(db,'karyawanHR',uid), { [jenis]:list, updatedAt:serverTimestamp() }, {merge:true});
  return list;
}

// ---- absensi per hari (HRD) ----
function ymdLocal(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
async function listAbsensiHari(tanggal){
  if(!(await isHRD())) return { absen:[], jadwal:[] };
  const start=new Date(tanggal+'T00:00:00'), end=new Date(tanggal+'T23:59:59.999');
  const [aSnap, jSnap]=await Promise.all([
    getDocs(query(collection(db,'attendance'), where('createdAt','>=',start), where('createdAt','<=',end))),
    getDocs(query(collection(db,'jadwal'), where('tanggal','==',tanggal))).catch(()=>({docs:[]}))
  ]);
  const absen=aSnap.docs.map(d=>{ const x=d.data(); return { id:d.id, wajah:x.wajah||null, wajahCek:x.wajahCek||'', kedip:x.kedip===true, diverifikasiServer:x.diverifikasiServer===true, karyawanUid:x.karyawanUid||'', outlet:x.outlet||'', type:x.type||'', mode:x.mode||'normal', outletAsal:x.outletAsal||'', backupStatus:x.backupStatus||'', backupOlehNama:x.backupOlehNama||'', radiusMaks:(typeof x.radiusMaks==='number'?x.radiusMaks:null),
    jarak:(typeof x.jarak==='number'?x.jarak:null), faceCheckFailed:x.faceCheckFailed===true, photoPath:x.photoPath||'', ts:(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0 }; });
  const jadwal=jSnap.docs.map(d=>{ const x=d.data(); return { karyawanUid:x.karyawanUid||'', jamMulai:x.jamMulai||'', jamSelesai:x.jamSelesai||'', outlet:x.outlet||'', divisi:x.divisi||'', libur:x.libur===true, keterangan:x.keterangan||'', tugas:x.tugas||'' }; });
  return { absen, jadwal };
}

// Jadwal seluruh divisi (HRD): jadwal, absen, dan cuti disetujui untuk rentang tanggal.
// Masa peralihan absen web: bila absen web pertama kali tercatat < 45 hari sebelum rentang, absen sejak tanggal itu ikut diambil
// supaya bisa diketahui kapan tiap orang mulai absen di web (hari sebelumnya tidak dinilai alpha).
async function jadwalSemuaHRD(dari, sampai){
  if(!(await isHRD())) throw {message:'Khusus HRD.'};
  const t0=new Date(dari+'T00:00:00'), tEnd=new Date(new Date(sampai+'T00:00:00').getTime()+30*3600e3);
  const [jSnap, first, cSnap]=await Promise.all([
    getDocs(query(collection(db,'jadwal'), where('tanggal','>=',dari), where('tanggal','<=',sampai))),
    getDocs(query(collection(db,'attendance'), orderBy('createdAt'), limit(1))).catch(()=>({docs:[]})),
    getDocs(query(collection(db,'cuti'), where('status','==','approved'))).catch(()=>({docs:[]}))
  ]);
  const f=first.docs[0] && first.docs[0].data().createdAt, awal=f && f.toDate ? f.toDate() : null;
  const peralihan=!!awal && (t0-awal) < 45*864e5;
  const aMulai=peralihan && awal<t0 ? new Date(awal.getFullYear(), awal.getMonth(), awal.getDate()) : t0;
  const aSnap=await getDocs(query(collection(db,'attendance'), where('createdAt','>=',aMulai), where('createdAt','<',tEnd)));
  const jadwal=jSnap.docs.map(d=>{ const x=d.data(); return { uid:x.karyawanUid||'', tanggal:x.tanggal||'', jamMulai:x.jamMulai||'', jamSelesai:x.jamSelesai||'', libur:x.libur===true, keterangan:x.keterangan||'', cuti:x.cuti&&x.cuti.label||'', outlet:x.outlet||'', web:x.source==='web' }; });
  const absen=aSnap.docs.map(d=>{ const x=d.data(); return { uid:x.karyawanUid||'', type:x.type||'', mode:x.mode||'normal', backup:x.mode==='backup'?(x.backupStatus||'menunggu'):'', wfa:x.mode==='wfa'?(x.wfaStatus||'disetujui'):'', outlet:x.outlet||'', ts:(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0 }; }).filter(a=>a.uid&&a.ts&&a.wfa!=='ditolak');
  const cuti=cSnap.docs.map(d=>{ const x=d.data(); return { uid:x.karyawanUid||'', jenis:x.jenisCuti||'', mulai:x.tanggalMulai||'', selesai:x.tanggalSelesai||x.tanggalMulai||'' }; }).filter(c=>c.uid && c.mulai && c.mulai<=sampai && c.selesai>=dari);
  return { jadwal, absen, cuti, peralihan, awalAbsen: awal ? awal.getTime() : 0 };
}

async function getKaryawanHRById(uid){
  if(!(await isHRD())) return {};
  if(!uid) return {};
  try{ const snap=await getDoc(doc(db,'karyawanHR',uid)); return snap.exists() ? snap.data() : {}; }catch(e){ return {}; }
}

// jumlah karyawan berbeda yang absen masuk sejak jam 00.00 hari ini (satu filter rentang, tanpa indeks gabungan)
async function countAttendanceToday(){
  if(!(await isHRD())) return { hadir:0 };
  try{
    const start=new Date(); start.setHours(0,0,0,0);
    const snap=await getDocs(query(collection(db,'attendance'), where('createdAt','>=',start)));
    const seen=new Set(), per={};   // per orang: jam masuk/pulang & mode (papan "Hari ini" di Ringkasan, tanpa baca tambahan)
    snap.forEach(d=>{ const x=d.data(); if(!x.karyawanUid) return; const ts=(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0, p=per[x.karyawanUid]=per[x.karyawanUid]||{};
      if(x.type==='masuk' && !(x.mode==='backup' && x.backupStatus!=='disetujui')){ seen.add(x.karyawanUid); if(!p.masuk||ts<p.masuk) p.masuk=ts; if(x.mode==='wfa') p.wfa=true; if(x.mode==='backup') p.backup=true; }
      else if(x.type==='keluar'){ if(!p.keluar||ts<p.keluar) p.keluar=ts; } });
    return { hadir:seen.size, per };
  }catch(e){ return { hadir:null }; }
}

async function getKaryawanHRProfile(){
  if(!auth.currentUser) return null;
  try{ const snap=await getDoc(doc(db,'karyawanHR',auth.currentUser.uid));
    return snap.exists() ? snap.data() : {};
  }catch(e){ return {}; }
}

function computeOrgLabel(h, outlet){
  h=h||{}; const lvl=h.strukturalLevel||'staff';
  if(lvl==='gm') return 'General Manager';
  if(lvl==='kepalaOutlet') return 'Captain / Koordinator'+(outlet?(' — '+outlet):'');
  if(lvl==='manajer') return 'Manajer'+(h.divisi?(' '+h.divisi):'');
  if(lvl==='spv') return 'SPV'+(h.subDivisi?(' '+h.subDivisi):'');
  var base=h.posisi||'';
  if(h.grade) base = base + (base?' - ':'') + h.grade;
  return base || '-';
}

async function fetchAllPages(pagedFn, opts){
  let all=[]; let cursor=null; let guard=0;
  while(guard<200){
    const res = await pagedFn(Object.assign({}, opts||{}, {cursor}));
    all = all.concat(res.items||[]);
    if(!res.hasMore || !res.cursor) break;
    cursor = res.cursor; guard++;
  }
  return all;
}

async function listKontrakExpiringSoon(){
  if(!(await isHRD())) return [];
  try{
    const today=new Date(); const in45=new Date(); in45.setDate(today.getDate()+45);
    const todayStr=today.toISOString().slice(0,10), in45Str=in45.toISOString().slice(0,10);
    const snap=await getDocs(query(collection(db,'karyawanHR'), where('kontrakSelesai','>=',todayStr), where('kontrakSelesai','<=',in45Str)));
    const arr=[];
    for(const d of snap.docs){
      const x=d.data(); let nama='(tidak ditemukan)', aktif=true;
      try{ const kw=await getDoc(doc(db,'karyawan',d.id)); if(kw.exists()){ nama=kw.data().namaLengkap||nama; aktif=kw.data().active!==false; } }catch(e){}
      if(!aktif) continue;
      arr.push({ uid:d.id, namaKaryawan:nama, kontrakSelesai:x.kontrakSelesai||'', kontrakJenis:x.kontrakJenis||'', divisi:x.divisi||'' });
    }
    arr.sort((a,b)=>a.kontrakSelesai.localeCompare(b.kontrakSelesai));
    return arr;
  }catch(e){ return []; }
}

// Kontrak yang perlu diperbarui: sudah lewat atau berakhir dalam `days` hari. Tanpa baca dokumen karyawan satu per satu —
// halaman menggabungkan sendiri dengan daftar karyawan (nama, status aktif) yang sudah dimuat.
async function listKontrakPerluTindakan(days){
  if(!(await isHRD())) return [];
  const until=new Date(); until.setDate(until.getDate()+(days||45)); const dari=new Date(); dari.setDate(dari.getDate()-180);   // hemat read: kontrak yang lewat >180 hari = karyawan lama yang sudah keluar (392 → ±70 dok)
  const snap=await getDocs(query(collection(db,'karyawanHR'), where('kontrakSelesai','>=',dari.toISOString().slice(0,10)), where('kontrakSelesai','<=',until.toISOString().slice(0,10))));
  return snap.docs.map(d=>{ const x=d.data(); return { uid:d.id, kontrakSelesai:x.kontrakSelesai||'', kontrakMulai:x.kontrakMulai||'', kontrakJenis:x.kontrakJenis||'', kontrakKe:x.kontrakKe||0, divisi:x.divisi||'', subDivisi:x.subDivisi||'', pengajuanPerpanjangan:x.pengajuanPerpanjangan||'' }; });
}

async function getManajerEmailForDivisi(divisi){
  if(!divisi) return '';
  try{
    const snap=await getDocs(query(collection(db,'karyawan'), where('divisi','==',divisi), where('strukturalLevel','==','manajer')));
    for(const d of snap.docs){
      const hr=await getDoc(doc(db,'karyawanHR',d.id));
      if(hr.exists() && hr.data().email) return hr.data().email;
    }
    return '';
  }catch(e){ return ''; }
}

async function listKaryawanHR(opts){
  if(!(await isHRD())) return {items:[], hasMore:false, cursor:null};
  opts=opts||{};
  try{
    let qBase = collection(db,'karyawan');
    let constraints=[orderBy('registeredAt','desc')];
    if(opts.approvalStatus) constraints.unshift(where('approvalStatus','==',opts.approvalStatus));
    if(opts.divisi) constraints.unshift(where('divisi','==',opts.divisi));
    if(opts.fromDate) constraints.push(where('registeredAt','>=', new Date(opts.fromDate+'T00:00:00')));
    if(opts.toDate) constraints.push(where('registeredAt','<=', new Date(opts.toDate+'T23:59:59')));
    if(opts.cursor) constraints.push(startAfter(opts.cursor));
    constraints.push(limit(10));
    const basicSnap = await getDocs(query(qBase, ...constraints));
    const uids=[]; const basic={};
    basicSnap.forEach(d=>{ uids.push(d.id); basic[d.id]=d.data()||{}; });
    const arr=[];
    for(const uid of uids){
      let h={}; try{ const hSnap=await getDoc(doc(db,'karyawanHR',uid)); if(hSnap.exists()) h=hSnap.data(); }catch(e){}
      const b=basic[uid];
      const item={ id:uid, namaLengkap:b.namaLengkap||'', phone:b.phone||'', outlet:b.outlet||'', shift:b.shift||'', approvalStatus:b.approvalStatus||'pending', active:b.active!==false, nomorPegawai:b.nomorPegawai||'',
        claimDivisi:b.claimDivisi||'', claimSubDivisi:b.claimSubDivisi||'', claimPosisi:b.claimPosisi||'', claimStrukturalLevel:b.claimStrukturalLevel||'',
        posisi:h.posisi||'', divisi:h.divisi||'', subDivisi:h.subDivisi||'', strukturalLevel:h.strukturalLevel||'', grade:h.grade||'',
        kontrakJenis:h.kontrakJenis||'', kontrakMulai:h.kontrakMulai||'', kontrakSelesai:h.kontrakSelesai||'',
        dob:h.dob||'', alamat:h.alamat||'', noKtp:h.noKtp||'', kontakDaruratNama:h.kontakDaruratNama||'', kontakDaruratHp:h.kontakDaruratHp||'', email:h.email||'', jenisKelamin:h.jenisKelamin||'', customFields:h.customFields||{} };
      item.orgLabel = computeOrgLabel(h, b.outlet);
      arr.push(item);
    }
    const lastDoc = basicSnap.docs.length ? basicSnap.docs[basicSnap.docs.length-1] : null;
    return { items:arr, hasMore: basicSnap.docs.length===10, cursor:lastDoc };
  }catch(e){ return { items:[], hasMore:false, cursor:null }; }
}

async function updateKaryawanHR(uid, patch){
  if(!(await isHRD())) throw {message:'Khusus HRD/admin utama.'};
  if(!uid) throw {message:'ID kosong.'};
  await setDoc(doc(db,'karyawanHR',uid), Object.assign({updatedAt:serverTimestamp()}, patch||{}), {merge:true});
  // salin divisi/subDivisi/strukturalLevel ke koleksi karyawan basic (dipakai buat cari tim SPV/Manajer,
  // tanpa perlu buka akses ke data HR sensitif lain kayak KTP/alamat)
  const p=patch||{};
  if('divisi' in p || 'subDivisi' in p || 'strukturalLevel' in p || 'posisi' in p){
    const denorm={}; if('divisi' in p) denorm.divisi=p.divisi; if('subDivisi' in p) denorm.subDivisi=p.subDivisi; if('strukturalLevel' in p) denorm.strukturalLevel=p.strukturalLevel; if('posisi' in p) denorm.posisi=p.posisi;
    try{ await setDoc(doc(db,'karyawan',uid), denorm, {merge:true}); }catch(e){}
  }
}

async function countKaryawanByDivisi(divisi){
  if(!(await isHRD())) return 0;
  if(!divisi) return 0;
  try{
    const snap = await getCountFromServer(query(collection(db,'karyawan'), where('divisi','==',divisi), where('approvalStatus','==','approved')));
    return snap.data().count;
  }catch(e){ return 0; }
}

async function getOrgStructure(){
  try{ const snap=await getDoc(doc(db,'settings','orgStructure')); return snap.exists() ? Object.assign({divisi:[],subDivisi:{},posisi:{},posisiKode:{}}, snap.data()) : {divisi:[],subDivisi:{},posisi:{},posisiKode:{}}; }catch(e){ return {divisi:[],subDivisi:{},posisi:{},posisiKode:{}}; }
}

async function saveOrgStructure(data){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  await setDoc(doc(db,'settings','orgStructure'), { divisi:data.divisi||[], subDivisi:data.subDivisi||{}, posisi:data.posisi||{}, posisiKode:data.posisiKode||{}, updatedAt:serverTimestamp() });
}

async function listGrade(){
  try{ const snap=await getDoc(doc(db,'settings','gradeList')); return snap.exists() ? (snap.data().list||[]) : []; }catch(e){ return []; }
}

async function saveGradeList(list){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  await setDoc(doc(db,'settings','gradeList'), { list: (list||[]).filter(Boolean), updatedAt:serverTimestamp() }, {merge:true});
}

async function listJabatan(){
  try{ const snap=await getDoc(doc(db,'settings','jabatanList')); return snap.exists() ? (snap.data().list||[]) : []; }catch(e){ return []; }
}

async function saveJabatanList(list){
  if(!(await isSuper())) throw {message:'Khusus admin utama.'};
  await setDoc(doc(db,'settings','jabatanList'), { list: (list||[]).filter(Boolean), updatedAt:serverTimestamp() }, {merge:true});
}

// data diri wajib (sama dengan functions/index.js)
function hpNorm(s){ let v=String(s||'').replace(/\D/g,''); if(v.startsWith('62')) v='0'+v.slice(2); return v; }
// kolom data diri yang wajib: diatur HRD di Pengaturan (settings/dataDiriWajib), sama dengan server
const DATA_DIRI_BAWAAN={ dob:true, jenisKelamin:false, noHp:true, email:false, noKtp:true, alamat:true, alamatDomisili:false, kontakDarurat:true };
let _ddWajib=null, _ddKolom=null;
async function muatAturanDataDiri(paksa){ if(_ddWajib&&!paksa) return { wajib:_ddWajib, kolom:_ddKolom };
  try{ const r=await panggil('aturanDataDiri'); _ddWajib=r.wajib; _ddKolom=r.kolom; }catch(e){ if(!_ddWajib) _ddWajib=Object.assign({},DATA_DIRI_BAWAAN); }
  return { wajib:_ddWajib, kolom:_ddKolom||[] }; }
function dataDiriWajib(){ return Object.assign({},DATA_DIRI_BAWAAN,_ddWajib||{}); }
async function simpanAturanDataDiri(wajib){ const r=await panggil('simpanAturanDataDiri',{ wajib }); _ddWajib=r.wajib; return r; }
function dataDiriKurang(hr, kw, wajib){ const h=hr||{}, out=[], w=Object.assign({},DATA_DIRI_BAWAAN,wajib||_ddWajib||{});
  if(w.dob && !h.dob) out.push('tanggal lahir');
  if(w.jenisKelamin && ['P','L'].indexOf(h.jenisKelamin)<0) out.push('jenis kelamin');
  const hp=hpNorm(h.noHp||(kw&&kw.phone)); if(w.noHp && hp.length<9) out.push('nomor HP');
  if(w.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(h.email||(kw&&kw.email)||'').trim())) out.push('email');
  if(w.noKtp && String(h.noKtp||'').replace(/\D/g,'').length!==16) out.push('NIK 16 digit');
  if(w.alamat && !String(h.alamat||'').trim()) out.push('alamat KTP');
  if(w.alamatDomisili && !(h.domisiliSamaKtp?String(h.alamat||'').trim():String(h.alamatDomisili||'').trim())) out.push('alamat domisili');
  if(w.kontakDarurat){ if(!String(h.kontakDaruratNama||'').trim()) out.push('nama kontak darurat');
    const kd=hpNorm(h.kontakDaruratHp); if(kd.length<9) out.push('HP kontak darurat'); else if(kd===hp) out.push('HP kontak darurat (tidak boleh sama dengan HP sendiri)'); }
  return out; }
async function updateKaryawanOwnProfile(patch){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(patch && ('kontakDaruratHp' in patch) && hpNorm(patch.kontakDaruratHp) && hpNorm(patch.kontakDaruratHp)===hpNorm(patch.noHp)) throw {message:'Nomor HP kontak darurat tidak boleh sama dengan nomor HP-mu sendiri.'};
  const allowed=['dob','alamat','alamatDomisili','domisiliSamaKtp','noKtp','kontakDaruratNama','kontakDaruratHp','email','noHp','jenisKelamin','customFields'];
  if(patch && patch.jenisKelamin!=null && ['','P','L'].indexOf(patch.jenisKelamin)<0) throw {message:'Jenis kelamin tidak valid.'};
  const clean={}; Object.keys(patch||{}).forEach(k=>{ if(allowed.indexOf(k)>=0) clean[k]=patch[k]; });
  await panggil('simpanDataDiriSaya', { patch:clean });   // lewat server (owner 1 Des 2026: + alamat domisili)
}

async function listJenisCuti(){
  try{ const snap=await getDoc(doc(db,'settings','jenisCutiList')); return snap.exists() ? (snap.data().list||[]) : []; }catch(e){ return []; }
}

async function saveJenisCutiList(list){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  await setDoc(doc(db,'settings','jenisCutiList'), { list: (list||[]).filter(Boolean), updatedAt:serverTimestamp() }, {merge:true});
}

async function submitCuti(data){
  if(!auth.currentUser) throw {message:'Belum login.'};
  const { jenisCuti, tanggalMulai, tanggalSelesai, alasan, buktiPath, dokumenPaths } = data||{};
  if(/sakit/i.test(jenisCuti||'') && !(dokumenPaths&&dokumenPaths.length)) throw {message:'Untuk izin sakit, lampirkan foto surat keterangan dokter (SKD).'};
  if(!jenisCuti) throw {message:'Pilih jenis cuti dulu.'};
  if(!buktiPath) throw {message:'Lampirkan foto persetujuan dari atasanmu.'};
  if(!tanggalMulai || !tanggalSelesai) throw {message:'Isi tanggal mulai & selesai.'};
  try{ const cek=await cekCuti({ jenisCuti, tanggalMulai, tanggalSelesai }); if(cek && cek.blokir && cek.blokir.length) throw {message:cek.blokir.join(' ')}; }
  catch(e){ if(e && e.message && !/internal|unavailable|deadline/i.test(String(e.code||''))) throw e; }
  const hrSnap = await getDoc(doc(db,'karyawanHR',auth.currentUser.uid));
  const hr = hrSnap.exists() ? hrSnap.data() : {};
  let outlet='';
  try{ const kwSnap=await getDoc(doc(db,'karyawan',auth.currentUser.uid)); if(kwSnap.exists()) outlet=kwSnap.data().outlet||''; }catch(e){}
  const ref = await addDoc(collection(db,'cuti'), {
    karyawanUid: auth.currentUser.uid,
    jenisCuti: jenisCuti, tanggalMulai: tanggalMulai, tanggalSelesai: tanggalSelesai, alasan:(alasan||'').trim(), buktiPath: buktiPath, dokumenPaths:(dokumenPaths||[]).slice(0,3),
    divisi: hr.divisi||'', subDivisi: hr.subDivisi||'', outlet: outlet,
    status:'pending', createdAt: serverTimestamp()
  });
  let otomatis=false; try{ const r=await panggil('beritahuAtasan', { jenis:'cuti', id:ref.id }); otomatis=!!(r&&r.otomatis); }catch(e){}   // notif ke SPV / manajer / atasan di /tim; GM → langsung disetujui (14 Des 2026)
  submitCuti.otomatis=otomatis;
  return ref.id;
}

// Kueri data milik akun sendiri TANPA indeks gabungan Firestore (karyawanUid + createdAt): ambil per karyawan,
// urutkan terbaru di browser. Indeks gabungan sempat hilang (1 Des 2026) sehingga riwayat cuti, lembur, notifikasi,
// laporan WFA, dan absen terakhir tampil kosong di /tim.
async function milikSaya(kol, n){
  // hemat baca (indeks karyawanUid+createdAt, 1 Des 2026): ambil n terbaru saja; cadangan ke cara lama bila indeks belum siap
  if(n){ try{ const q=await getDocs(query(collection(db,kol), where('karyawanUid','==',auth.currentUser.uid), orderBy('createdAt','desc'), limit(n)));
    return { size:q.size, docs:q.docs, forEach:f=>q.docs.forEach(f) }; }catch(e){} }
  const s=await getDocs(query(collection(db,kol), where('karyawanUid','==',auth.currentUser.uid)));
  const t=d=>{ const c=d.get('createdAt'); return c&&c.seconds?c.seconds*1000+(c.nanoseconds||0)/1e6:Number.MAX_SAFE_INTEGER; };   // belum tercatat server = paling baru
  const docs=s.docs.slice().sort((a,b)=>t(b)-t(a)), pilih=n?docs.slice(0,n):docs;
  return { size:pilih.length, docs:pilih, forEach:f=>pilih.forEach(f) };
}
async function listMyCuti(){
  if(!auth.currentUser) return [];
  try{
    const snap=await milikSaya('cuti'); const arr=[];
    snap.forEach(d=>{ const x=d.data(); arr.push({ id:d.id, jenisCuti:x.jenisCuti||'', buktiPath:x.buktiPath||'', dokumenPaths:x.dokumenPaths||[], tanggalMulai:x.tanggalMulai||'', tanggalSelesai:x.tanggalSelesai||'', alasan:x.alasan||'', status:x.status||'pending', catatanHRD:x.catatanHRD||'', ts:(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0, putusTs:(x.approvedAt&&x.approvedAt.seconds)?x.approvedAt.seconds*1000:0, validHRD:x.validatedByHRD===true, validTs:(x.validatedAt&&x.validatedAt.seconds)?x.validatedAt.seconds*1000:0 }); });
    return arr;
  }catch(e){ return []; }
}

async function listCutiHRD(opts){
  if(!(await isHRD())) return { items:[], hasMore:false, cursor:null };
  opts=opts||{};
  try{
    const perStatus=!!opts.status;
    let constraints=perStatus ? [where('status','==',opts.status)] : [orderBy('tanggalMulai','desc')];
    if(!perStatus){
      if(opts.fromDate) constraints.push(where('tanggalMulai','>=',opts.fromDate));
      if(opts.toDate) constraints.push(where('tanggalMulai','<=',opts.toDate));
      if(opts.cursor) constraints.push(startAfter(opts.cursor));
      constraints.push(limit(10));
    }
    const snapAsli = await getDocs(query(collection(db,'cuti'), ...constraints));
    const semuaDok = perStatus ? snapAsli.docs.filter(d=>{ const t=d.data().tanggalMulai||''; return (!opts.fromDate||t>=opts.fromDate)&&(!opts.toDate||t<=opts.toDate); }).sort((a,b)=>String(b.data().tanggalMulai||'').localeCompare(String(a.data().tanggalMulai||''))) : snapAsli.docs;
    const mulaiKe = perStatus ? (Number(opts.cursor)||0) : 0;
    const snap = { docs: perStatus ? semuaDok.slice(mulaiKe, mulaiKe+20) : semuaDok };
    const arr=[];
    for(const d of snap.docs){
      const x=d.data(); let nama='(tidak ditemukan)';
      try{ const kw=await getDoc(doc(db,'karyawan',x.karyawanUid)); if(kw.exists()) nama=kw.data().namaLengkap||nama; }catch(e){}
      arr.push({ id:d.id, karyawanUid:x.karyawanUid||'', namaKaryawan:nama, jenisCuti:x.jenisCuti||'', buktiPath:x.buktiPath||'', dokumenPaths:x.dokumenPaths||[], tanggalMulai:x.tanggalMulai||'', tanggalSelesai:x.tanggalSelesai||'', alasan:x.alasan||'', status:x.status||'pending', catatanHRD:x.catatanHRD||'', validatedByHRD:x.validatedByHRD===true, diputuskanOleh:x.diputuskanOlehNama?(x.diputuskanOlehNama+' ('+(x.diputuskanOlehPeran||'Atasan')+')'):'', ts:(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0 });
    }
    if(perStatus) return { items:arr, hasMore: mulaiKe+20<semuaDok.length, cursor: mulaiKe+20<semuaDok.length ? mulaiKe+20 : null };
    const lastDoc = snap.docs.length ? snap.docs[snap.docs.length-1] : null;
    return { items:arr, hasMore: snap.docs.length===10, cursor:lastDoc };
  }catch(e){ return { items:[], hasMore:false, cursor:null }; }
}

async function listCutiToApprove(){
  const scope=await getMyOrgScope();
  if(!scope || scope.strukturalLevel==='staff') return [];
  try{
    let q;
    if(scope.strukturalLevel==='gm') q=collection(db,'cuti');
    else if(scope.strukturalLevel==='kepalaOutlet') q=query(collection(db,'cuti'), where('outlet','==',scope.outlet));
    else if(scope.strukturalLevel==='manajer') q=query(collection(db,'cuti'), where('divisi','==',scope.divisi));
    else q=query(collection(db,'cuti'), where('divisi','==',scope.divisi), where('subDivisi','==',scope.subDivisi));
    const snap=await getDocs(q); const arr=[];
    const kwSnap=await getDocs(collection(db,'karyawan')); const names={};
    kwSnap.forEach(d=>{ const x=d.data()||{}; names[d.id]=x.namaLengkap||''; });
    snap.forEach(d=>{ const x=d.data(); if(x.status==='pending') arr.push({ id:d.id, karyawanUid:x.karyawanUid||'', namaKaryawan:names[x.karyawanUid]||'', jenisCuti:x.jenisCuti||'', buktiPath:x.buktiPath||'', dokumenPaths:x.dokumenPaths||[], tanggalMulai:x.tanggalMulai||'', tanggalSelesai:x.tanggalSelesai||'', alasan:x.alasan||'' }); });
    return arr;
  }catch(e){ return []; }
}

async function validateCutiHRD(id){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  if(!id) throw {message:'ID kosong.'};
  await setDoc(doc(db,'cuti',id), { validatedByHRD:true, validatedBy:(auth.currentUser&&auth.currentUser.uid)||'', validatedAt:serverTimestamp() }, {merge:true});
}

async function getEmailTemplates(){
  try{ const snap=await getDoc(doc(db,'settings','emailTemplates')); return snap.exists() ? snap.data() : {}; }catch(e){ return {}; }
}

async function saveEmailTemplates(templates){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  await setDoc(doc(db,'settings','emailTemplates'), Object.assign({updatedAt:serverTimestamp()}, templates||{}), {merge:true});
}

function fillTemplate(str, vars){
  str = str||'';
  Object.keys(vars||{}).forEach(k=>{ str = str.split('{'+k+'}').join(vars[k]==null?'':String(vars[k])); });
  return str;
}

async function sendEmailNotif(to, subject, body){
  if(!to) return;
  try{
    await fetch(SHEET_URL, { method:'POST', redirect:'follow', headers:{'Content-Type':'text/plain;charset=utf-8'}, body: JSON.stringify({ type:'sendemail', to:to, subject:subject||'', body:body||'' }) });
  }catch(e){ /* best-effort, notif in-app tetap jadi jalur utama */ }
}

async function sendEventEmail(karyawanUid, templateKey, vars){
  try{
    const kwSnap = await getDoc(doc(db,'karyawan',karyawanUid));
    const email = kwSnap.exists() ? (kwSnap.data().email||'') : '';
    if(!email) return;
    const tpls = await getEmailTemplates();
    const t = tpls[templateKey];
    if(!t || !t.subject) return;
    await sendEmailNotif(email, fillTemplate(t.subject, vars), fillTemplate(t.body||'', vars));
  }catch(e){}
}

async function approveCuti(id, catatan){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!id) throw {message:'ID kosong.'};
  const snap=await getDoc(doc(db,'cuti',id));
  await setDoc(doc(db,'cuti',id), { status:'approved', catatanHRD:(catatan||'').trim(), approvedBy:auth.currentUser.uid, approvedAt:serverTimestamp() }, {merge:true});
  if(snap.exists()){ const c=snap.data();
    try{ await sendKaryawanNotif(c.karyawanUid, 'Cuti Disetujui', 'Pengajuan '+(c.jenisCuti||'cuti')+' kamu ('+(c.tanggalMulai||'')+' s/d '+(c.tanggalSelesai||'')+') sudah disetujui.'+(catatan?(' Catatan: '+catatan):'')); }catch(e){}
    try{ await sendEventEmail(c.karyawanUid, 'cuti_approved', { jenisCuti:c.jenisCuti, tanggalMulai:c.tanggalMulai, tanggalSelesai:c.tanggalSelesai, catatan:catatan||'' }); }catch(e){}
    try{ await panggil('terapkanCuti', { id }); }catch(e){}   // jadwal hari-hari cuti otomatis berubah
  }
}

async function rejectCuti(id, catatan){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!id) throw {message:'ID kosong.'};
  const snap=await getDoc(doc(db,'cuti',id));
  await setDoc(doc(db,'cuti',id), { status:'ditolak', catatanHRD:(catatan||'').trim(), approvedBy:auth.currentUser.uid, approvedAt:serverTimestamp() }, {merge:true});
  if(snap.exists()){ const c=snap.data();
    try{ await sendKaryawanNotif(c.karyawanUid, 'Cuti Ditolak', 'Pengajuan '+(c.jenisCuti||'cuti')+' kamu ('+(c.tanggalMulai||'')+' s/d '+(c.tanggalSelesai||'')+') ditolak.'+(catatan?(' Alasan: '+catatan):'')); }catch(e){}
    try{ await sendEventEmail(c.karyawanUid, 'cuti_rejected', { jenisCuti:c.jenisCuti, tanggalMulai:c.tanggalMulai, tanggalSelesai:c.tanggalSelesai, catatan:catatan||'' }); }catch(e){}
  }
}

async function sendKaryawanNotif(karyawanUid, title, body){
  const scope=await getMyOrgScope();
  const elevated = !!(scope && ['spv','manajer','gm'].indexOf(scope.strukturalLevel)>=0);
  if(!(await isHRD()) && !elevated) throw {message:'Khusus HRD/SPV/Manajer/GM.'};
  if(!karyawanUid) throw {message:'Karyawan kosong.'};
  await addDoc(collection(db,'karyawanNotif'), { karyawanUid:karyawanUid, title:title||'', body:body||'', isRead:false, createdAt:serverTimestamp() });
}

async function listMyKaryawanNotif(){
  if(!auth.currentUser) return [];
  try{
    const snap=await milikSaya('karyawanNotif', 50); const arr=[];
    snap.forEach(d=>{ const x=d.data(); arr.push({ id:d.id, title:x.title||'', body:x.body||'', link:x.link||'', isRead:x.isRead===true, ts:(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0 }); });
    return arr;
  }catch(e){ return []; }
}

// cek murah (1 baca bila tidak ada yang baru) sebelum memuat ulang kotak pesan — dulu 50 dok tiap menit
async function adaNotifBaru(sejakMs){
  if(!auth.currentUser) return false;
  try{ const q=await getDocs(query(collection(db,'karyawanNotif'), where('karyawanUid','==',auth.currentUser.uid), where('createdAt','>',new Date(sejakMs||0)), orderBy('createdAt','desc'), limit(1))); return !q.empty; }
  catch(e){ return true; }
}
async function markKaryawanNotifRead(id){
  if(!auth.currentUser || !id) return;
  try{ await setDoc(doc(db,'karyawanNotif',id), { isRead:true }, {merge:true}); }catch(e){}
}

// foto/tangkapan layar persetujuan atasan untuk pengajuan cuti (folder yang sama dengan foto absen)
// jumlah yang menunggu tindakan HRD, dihitung di server (tanpa membaca dokumennya)
async function hitungMenungguHRD(){
  if(!(await isHRD())) return {};
  const hitung=async q=>{ try{ return (await getCountFromServer(q)).data().count; }catch(e){ return 0; } };
  const belumValBaca=async kol=>{ try{ const s=await getDocs(query(collection(db,kol), where('status','==','approved'))); let n=0; s.forEach(d=>{ if(d.get('validatedByHRD')!==true) n++; }); return n; }catch(e){ return 0; } };
  // hemat: dihitung di server (≈1 baca per 1000 dok) = semua disetujui − yang sudah divalidasi; gagal → baca seperti dulu
  const belumVal=async kol=>{ try{ const [a,v]=await Promise.all([getCountFromServer(query(collection(db,kol), where('status','==','approved'))), getCountFromServer(query(collection(db,kol), where('status','==','approved'), where('validatedByHRD','==',true)))]); return Math.max(0, a.data().count-v.data().count); }catch(e){ return belumValBaca(kol); } };
  const [cuti, lembur, daftar, cutiVal, lemburVal]=await Promise.all([
    hitung(query(collection(db,'cuti'), where('status','==','pending'))),
    hitung(query(collection(db,'lembur'), where('status','==','pending'))),
    hitung(query(collection(db,'karyawan'), where('approvalStatus','==','pending'))),
    belumVal('cuti'), belumVal('lembur')
  ]);
  const wajahAbsen=await hitung(query(collection(db,'attendance'), where('wajahCek','==','menunggu')));
  return { cuti, lembur, pendaftar:daftar, cutiBelumValidasi:cutiVal, lemburBelumValidasi:lemburVal, wajahAbsen };
}
// ---- pantauan real-time untuk halaman HRD: dipanggil sekali, memanggil cb(jenis, info) tiap ada perubahan ----
// jenis: 'cuti' | 'lembur' | 'pendaftar' (jumlah yang menunggu) dan 'absen' (absen hari ini) / 'cutiSemua' (pengajuan apa pun berubah)
async function pantauHRD(cb){
  if(!(await isHRD())) return function(){};
  const henti=[], awal={};
  function dengar(nama, q, ambil){
    henti.push(onSnapshot(q, snap=>{ const pertama=!awal[nama]; awal[nama]=1; try{ cb(nama, Object.assign({ pertama, jumlah:snap.size, berubah:snap.docChanges().length }, ambil?ambil(snap):{})); }catch(e){} }, ()=>{}));
  }
  dengar('cuti', query(collection(db,'cuti'), where('status','==','pending')));
  dengar('lembur', query(collection(db,'lembur'), where('status','==','pending')));
  const belum=snap=>{ let n=0; snap.forEach(d=>{ if(d.get('validatedByHRD')!==true) n++; }); return { belumValidasi:n }; };
  dengar('cutiVal', query(collection(db,'cuti'), where('status','==','approved')), belum);
  dengar('lemburVal', query(collection(db,'lembur'), where('status','==','approved')), belum);
  dengar('pendaftar', query(collection(db,'karyawan'), where('approvalStatus','==','pending')));
  const mulai=new Date(); mulai.setHours(0,0,0,0);
  dengar('absen', query(collection(db,'attendance'), where('createdAt','>=',mulai)), snap=>({ masukBaru: snap.docChanges().filter(c=>c.type==='added').length }));
  return function(){ henti.forEach(f=>{ try{ f(); }catch(e){} }); };
}
// foto lampiran milik orang lain dibaca lewat server (aturan Storage hanya mengizinkan pemiliknya)
const _fotoCache={};
async function fotoLampiran(path){
  if(!path) return '';
  if(!_fotoCache[path]) _fotoCache[path]=panggil('bacaFoto',{ paths:[path] }).then(r=>{ const f=r&&r.foto&&r.foto[path]; return (f&&f.data)||''; }).catch(()=>{ delete _fotoCache[path]; return ''; });
  return _fotoCache[path];
}
async function timSaya(tanggal){ if(tanggal&&typeof tanggal==='object') return panggil('timSaya', tanggal); return panggil('timSaya', { tanggal:tanggal||'' }); }
async function putuskanTim(jenis, id, setuju, catatan){ return panggil('putuskanTim', { jenis, id, setuju:!!setuju, catatan:catatan||'' }); }
async function aturCakupan(uid, divisi, outlet){ return panggil('aturCakupan', { uid, divisi:divisi||[], outlet:outlet||[] }); }
// chat HRD (lewat fungsi server)
const pisahkanAkunGM=(loginId,password)=>panggil('pisahkanAkunGM', { loginId, password });
const aturAktifKaryawan=(uids,aktif,info)=>panggil('aturAktifKaryawan', { uids:[].concat(uids), aktif:!!aktif, alasan:(info&&info.alasan)||'', tanggal:(info&&info.tanggal)||'' });
const hapusAkunKaryawan=(uid)=>panggil('hapusAkunKaryawan', { uid });
const isiDataDiriDariSheet=()=>panggil('isiDataDiriDariSheet', {});
const jadwalTim=(dari,sampai,absen)=>panggil('jadwalTim', { dari, sampai, absen:!!absen });
const simpanJadwalTim=(items)=>panggil('simpanJadwalTim', { items });
const pengumumanTim=(semua)=>panggil('pengumumanTim', semua?{ semua:true }:{});
const kirimPengumumanTim=(d)=>panggil('kirimPengumumanTim', d||{});
const hapusPengumumanTim=(id)=>panggil('hapusPengumumanTim', { id });
const performaTim=(bulan)=>panggil('performaTim', { bulan });
const pengecualianDaftar=(dari,sampai)=>panggil('pengecualianDaftar', { dari, sampai });
const pengecualianSimpan=(d)=>panggil('pengecualianSimpan', d||{});
const pengecualianBatal=(id,alasan)=>panggil('pengecualianBatal', { id, alasan });
const saranSP=()=>panggil('saranSP', {});
const abaikanSaranSP=(uid,alasan)=>panggil('abaikanSaranSP', { uid, alasan });
const aturanDisiplin=()=>panggil('aturanDisiplin', {});
const simpanAturanDisiplin=(d)=>panggil('simpanAturanDisiplin', d||{});
const gradingSemua=()=>panggil('gradingSemua', {});
const trenKehadiran=(hari)=>panggil('trenKehadiran', { hari });
const aturanGradingAmbil=()=>panggil('aturanGradingAmbil', {});
const simpanAturanGrading=(d)=>panggil('simpanAturanGrading', d||{});
const aturanCuti=(semua)=>panggil('aturanCuti', { semua:!!semua });
const jatahCutiHRD=(tahun)=>panggil('jatahCutiHRD', { tahun });
const simpanPenyesuaianCuti=(d)=>panggil('simpanPenyesuaianCuti', d||{});
const cekDataCuti=(tahun)=>panggil('cekDataCuti', { tahun });          // tab sementara "Cek data cuti"
const tandaiCekCuti=(d)=>panggil('tandaiCekCuti', d||{});
// Performance Appraisal per kuartal (feedback HRD #21/#24)
const paPratinjau=(urls)=>panggil('paPratinjau', { urls });
const paSimpan=(d)=>panggil('paSimpan', d||{});
const paDaftar=(periode)=>panggil('paDaftar', { periode });
const paRiwayat=(uid)=>panggil('paRiwayat', { uid });
const paSaya=()=>panggil('paSaya', {});
const paHapus=(id)=>panggil('paHapus', { id });
// Karir & Pengembangan: psikotes + riwayat training (feedback HRD #22/#24)
const karirPratinjauPsikotes=(urls)=>panggil('karirPratinjauPsikotes', { urls });
const karirSimpanPsikotes=(rows)=>panggil('karirSimpanPsikotes', { rows });
const karirPratinjauTraining=(url)=>panggil('karirPratinjauTraining', { url });
const karirSimpanTraining=(d)=>panggil('karirSimpanTraining', d||{});
const karirDaftar=()=>panggil('karirDaftar', {});
const karirDetail=(uid)=>panggil('karirDetail', { uid });
const karirUbah=(d)=>panggil('karirUbah', d||{});
const karirSaya=()=>panggil('karirSaya', {});
const karirPratinjauIdp=(url)=>panggil('karirPratinjauIdp', { url });
const karirSimpanIdp=(d)=>panggil('karirSimpanIdp', d||{});
const suratSimpan=(d)=>panggil('suratSimpan', d||{});
const suratUbah=(d)=>panggil('suratUbah', d||{});
const suratBerkas=(uid,id)=>panggil('suratBerkas', { uid, id });
const suratMonitoring=()=>panggil('suratMonitoring', {});
const suratAturan=(d)=>panggil('suratAturan', d||{});
const suratImpor=(d)=>panggil('suratImpor', d||{});
const psAjukan=(d)=>panggil('psAjukan', d||{});
const psSaya=()=>panggil('psSaya', {});
const psBatal=(id)=>panggil('psBatal', { id });
const psBerkas=(id)=>panggil('psBerkas', { id });
const psHrdDaftar=()=>panggil('psHrdDaftar', {});
const psHrdUbah=(d)=>panggil('psHrdUbah', d||{});
const psHitung=()=>panggil('psHitung', {});
const ringkasanHRD=(d)=>panggil('ringkasanHRD', d||{});
const aspKirim=(d)=>panggil('aspKirim', d||{});
const aspSaya=()=>panggil('aspSaya', {});
const aspHrdDaftar=()=>panggil('aspHrdDaftar', {});
const aspHrdUbah=(d)=>panggil('aspHrdUbah', d||{});
const dkPratinjau=(d)=>panggil('dkPratinjau', d||{});
const dkSimpan=(d)=>panggil('dkSimpan', d||{});
const dkDaftar=(bulan)=>panggil('dkDaftar', { bulan });
const dkBatalUpload=(batch)=>panggil('dkBatalUpload', { batch });
const tukarSaya=()=>panggil('tukarSaya', {});
const tsRekan=(tanggal,tanggal2)=>panggil('tsRekan', { tanggal, tanggal2:tanggal2||'' });
const tjAjukan=(d)=>panggil('tjAjukan', d||{});
const tsAjukan=(d)=>panggil('tsAjukan', d||{});
const tsJawab=(id,terima)=>panggil('tsJawab', { id, terima:!!terima });
const tukarBatal=(jenis,id)=>panggil('tukarBatal', { jenis, id });
const tukarHRD=()=>panggil('tukarHRD', {});
// siklus kontrak & keluar (HRD #27 #29 #35 #36)
const kontrakSimpan=(d)=>panggil('kontrakSimpan', d||{});
const kontrakMonitor=(hari)=>panggil('kontrakMonitor', { hari });
const ekAjukan=(uids,catatan)=>panggil('ekAjukan', { uids, catatan });
const ekSaya=()=>panggil('ekSaya', {});
const ekIsi=(d)=>panggil('ekIsi', d||{});
const ekHRD=()=>panggil('ekHRD', {});
const ekBatal=(id)=>panggil('ekBatal', { id });
const exitSaya=()=>panggil('exitSaya', {});
// Lain-lain HRD 11 Des 2026: kalender kerja, aset, WFA, onboarding
const kalenderDaftar=(tahun)=>panggil('kalenderDaftar', { tahun });
const kalenderSimpan=(d)=>panggil('kalenderSimpan', d||{});
const kalenderHapus=(tanggal)=>panggil('kalenderHapus', { tanggal });
const kalenderSaya=()=>panggil('kalenderSaya', {});
const asetDaftar=()=>panggil('asetDaftar', {});
const asetSimpan=(d)=>panggil('asetSimpan', d||{});
const asetSerah=(id,uid,tanggal,catatan)=>panggil('asetSerah', { id, uid, tanggal, catatan });
const asetKembali=(id,tanggal,kondisi,catatan)=>panggil('asetKembali', { id, tanggal, kondisi, catatan });
const asetHapus=(id)=>panggil('asetHapus', { id });
const asetSaya=()=>panggil('asetSaya', {});
const asetKaryawan=(uid)=>panggil('asetKaryawan', { uid });
const wfaDashboard=(dari,sampai)=>panggil('wfaDashboard', { dari, sampai });
const wfaLaporanNilai=(id,status,catatan)=>panggil('wfaLaporanNilai', { id, status, catatan });
const wfaLaporanSaya=()=>panggil('wfaLaporanSaya', {});
const wfaLaporanKirim=(tanggal,ringkasan,fileUrl)=>panggil('wfaLaporanKirim', { tanggal, ringkasan, fileUrl });
const onboardingSet=(d)=>panggil('onboardingSet', d||{});
const onboardingDaftar=()=>panggil('onboardingDaftar', {});
const onboardingTim=()=>panggil('onboardingTim', {});
const onboardingSaya=()=>panggil('onboardingSaya', {});
const exitKirim=(jawaban,aset)=>panggil('exitKirim', { jawaban, aset });
const exitHRD=(dari,sampai)=>panggil('exitHRD', { dari, sampai });
const exitAset=(id,idx,kembali)=>panggil('exitAset', { id, idx, kembali });
const keluarDaftar=(d)=>panggil('keluarDaftar', d||{});
const keluarUbah=(uid,tanggal,alasan)=>panggil('keluarUbah', { uid, tanggal, alasan });
const keluarBpjs=(uids,sudah)=>panggil('keluarBpjs', { uids, sudah });
const turnover=(tahun)=>panggil('turnover', { tahun });
const payrollAturanAmbil=()=>panggil('payrollAturanAmbil', {});
const simpanPayrollAturan=(d)=>panggil('simpanPayrollAturan', d||{});
const gajiKaryawanDaftar=()=>panggil('gajiKaryawanDaftar', {});
const simpanGajiKaryawan=(uid,gaji)=>panggil('simpanGajiKaryawan', { uid, gaji });
const imporPayrollSheet=(periode,sumber)=>panggil('imporPayrollSheet', { periode, sumber: sumber||{} });
const hitungPayroll=(periode, opsi)=>panggil('hitungPayroll', Object.assign({ periode }, opsi||{}));
const payrollDaftar=(periode)=>panggil('payrollDaftar', { periode });
const payrollRekap=(tahun)=>panggil('payrollRekap', { tahun });
const imporSalarySummary=(d)=>panggil('imporSalarySummary', d||{});
// ---- izin (sakit, pulang lebih awal, datang terlambat, darurat, lainnya)
const izinAturan=(semua)=>panggil('izinAturan', { semua:!!semua });
const simpanAturanIzin=(list)=>panggil('simpanAturanIzin', { list });
const cekIzin=(d)=>panggil('cekIzin', d||{});
const ajukanIzin=(d)=>panggil('ajukanIzin', d||{});
const izinSaya=()=>panggil('izinSaya', {});
const batalkanIzin=(id)=>panggil('batalkanIzin', { id });
const batalkanPengajuan=(d)=>panggil('batalkanPengajuan', d||{});   // izin/lembur: karyawan (pending) atau atasan/HRD (sudah di-ACC)
const izinHRD=(d)=>panggil('izinHRD', d||{});
const validasiIzinHRD=(ids)=>panggil('validasiIzinHRD', { ids });
const putuskanIzinHRD=(id,setuju,catatan)=>panggil('putuskanIzinHRD', { id, setuju:!!setuju, catatan:catatan||'' });
const izinTim=()=>panggil('izinTim', {});
const putuskanIzinBanyak=(d)=>panggil('putuskanIzinBanyak', d||{});
// ---- denyut: settings/denyut berubah tiap ada data penting yang berubah di server → cb(daftarTopik)
// dibaca langsung (real-time); bila tidak diizinkan rules, jatuh ke polling ringan tiap 30 detik saat tab terlihat
function pantauDenyut(cb){
  let lama=null, henti=null, timer=null;
  const olah=(v)=>{ v=Object.assign({}, v||{}); delete v.pada; Object.keys(v).forEach(k=>{ if(v[k]&&typeof v[k]==='object'&&v[k].toMillis) v[k]=v[k].toMillis(); });
    if(lama){ const ubah=Object.keys(v).filter(k=>v[k]!==lama[k]); if(ubah.length){ try{ cb(ubah, v); }catch(e){} } } lama=v; };
  const polling=()=>{ if(timer) return; const jalan=async()=>{ if(document.hidden) return; try{ olah(await panggil('denyutAmbil', {})); }catch(e){} }; jalan(); timer=setInterval(jalan, 30000);
    document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) jalan(); }); };
  try{ henti=onSnapshot(doc(db,'settings','denyut'), s=>{ olah(s.exists()?s.data():{}); }, ()=>{ henti=null; polling(); }); }catch(e){ polling(); }
  return ()=>{ if(henti) henti(); if(timer) clearInterval(timer); };
}
const payrollInputSimpan=(d)=>panggil('payrollInputSimpan', d||{});
const cekCuti=(d)=>panggil('cekCuti', d||{});
const simpanAturanCuti=(list)=>panggil('simpanAturanCuti', { list });
const simpanGrading=(d)=>panggil('simpanGrading', d||{});
const nilaiGrading=(d)=>panggil('nilaiGrading', d||{});
const hapusNilaiGrading=(uid,periode,level)=>panggil('hapusNilaiGrading', { uid, periode, level });
const hapusJadwalWeb=(items)=>panggil('hapusJadwalWeb', { items });
const ajukanLembur=(d)=>panggil('ajukanLembur', d||{});
const gabungKaryawan=(dari,ke)=>panggil('gabungKaryawan', { dari, ke });
const chatAmbil=(d)=>panggil('chatAmbil', d||{}), chatKirim=(d)=>panggil('chatKirim', d||{}), chatEdit=(d)=>panggil('chatEdit', d||{}), chatHapus=(d)=>panggil('chatHapus', d||{});
async function hapusData(jenis, data){ return panggil('hapusData', Object.assign({ jenis }, data||{})); }
async function hapusAbsensi(data){ return panggil('hapusAbsensi', data); }
async function uploadBuktiCuti(blob){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!blob) throw {message:'Foto kosong.'};
  const path = 'attendance-photos/'+auth.currentUser.uid+'/cuti_'+Date.now()+'.jpg';
  await uploadBytes(storageRef(storage, path), blob, {contentType:'image/jpeg'});
  return path;
}
async function uploadAttendancePhoto(blob){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!blob) throw {message:'Foto kosong.'};
  const path = 'attendance-photos/'+auth.currentUser.uid+'/'+Date.now()+'.jpg';
  const sref = storageRef(storage, path);
  await uploadBytes(sref, blob, {contentType:'image/jpeg'});
  return path;
}

async function uploadKaryawanProfilePhoto(blob){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!blob) throw {message:'Foto kosong.'};
  const path = 'karyawan-profile/'+auth.currentUser.uid+'/foto.jpg';
  const sref = storageRef(storage, path);
  await uploadBytes(sref, blob, {contentType:'image/jpeg'});
  await setDoc(doc(db,'karyawan',auth.currentUser.uid), { fotoProfil:path, updatedAt:serverTimestamp() }, {merge:true});
  return path;
}

async function getKaryawanProfilePhotoUrl(path){
  if(!path) return '';
  // owner 8 Des 2026: getBytes macet (unduhan alt=media diblokir CORS bucket, SDK mencoba ulang ±2 menit) -> /tim "memuat terus"
  // bagi akun yang punya foto profil. URL unduhan cukup untuk <img> dan tidak butuh CORS. Dibatasi 8 detik.
  try{ return await Promise.race([ getDownloadURL(storageRef(storage, path)), new Promise(r=>setTimeout(()=>r(''),8000)) ]); }
  catch(e){ return ''; }
}

async function recordAttendance(outlet, type, lat, lng, akurasi, jarak, photoPath, faceCheckFailed, mode){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(type!=='masuk' && type!=='keluar') throw {message:'Tipe absen tidak valid.'};
  if(!outlet) throw {message:'Outlet kosong.'};
  await addDoc(collection(db,'attendance'), {
    karyawanUid: auth.currentUser.uid,
    outlet: outlet,
    type: type,
    mode: (mode==='wfa'||mode==='bebas') ? mode : 'normal',   // bebas = absen bebas lokasi (SPV area, manajer, GM): selfie + GPS dicatat, tanpa batas radius
    lokasi: { lat:(typeof lat==='number'?lat:null), lng:(typeof lng==='number'?lng:null), akurasi:(typeof akurasi==='number'?akurasi:null) },
    jarak: (typeof jarak==='number'?jarak:null),
    photoPath: photoPath||'',
    faceCheckFailed: !!faceCheckFailed,
    createdAt: serverTimestamp()
  });
  if(mode==='wfa' && type==='keluar'){
    try{
      const tglHariIni = new Date().toISOString().slice(0,10);
      await addDoc(collection(db,'wfaLaporan'), { karyawanUid:auth.currentUser.uid, tanggalWfa:tglHariIni, status:'perlu_lapor', createdAt:serverTimestamp() });
      await sendKaryawanNotif(auth.currentUser.uid, 'Wajib Lapor WFA', 'Kamu baru aja selesai WFA. Jangan lupa isi & submit laporan kerjanya ya, ada di halaman Profil Karyawan.');
      await sendEventEmail(auth.currentUser.uid, 'wfa_wajib_lapor', { nama:'' });
    }catch(e){}
  }
  if(mode!=='wfa' && type==='keluar'){
    try{
      const tglHariIni = new Date().toISOString().slice(0,10);
      const jadwalId = auth.currentUser.uid+'_'+tglHariIni;
      const jadwalSnap = await getDoc(doc(db,'jadwal',jadwalId));
      if(jadwalSnap.exists()){
        const jd=jadwalSnap.data();
        const now=new Date();
        const jamKeluarAktual = now.toTimeString().slice(0,5);
        if(jd.jamSelesai && jamKeluarAktual > jd.jamSelesai){
          const [h1,m1]=jd.jamSelesai.split(':').map(Number);
          const [h2,m2]=jamKeluarAktual.split(':').map(Number);
          const durasiMenit = (h2*60+m2) - (h1*60+m1);
          // lembur tidak lagi dibuat otomatis: wajib diajukan lewat "Ajukan lembur" dan di-ACC atasan
        }
      }
    }catch(e){}
  }
}

async function getLastAttendance(){
  if(!auth.currentUser) return null;
  try{
    const snap = await milikSaya('attendance', 1);
    let result=null;
    snap.forEach(d=>{ const x=d.data(); result={ type:x.type||'', outlet:x.outlet||'', ts:(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0 }; });
    return result;
  }catch(e){ return null; }
}

async function listAttendance(){
  if(!(await isHRD())) return [];
  try{
    const snap=await getDocs(collection(db,'attendance')); const arr=[];
    snap.forEach(d=>{ const x=d.data(); arr.push({ id:d.id, karyawanUid:x.karyawanUid||'', outlet:x.outlet||'', type:x.type||'', mode:x.mode||'normal', outletAsal:x.outletAsal||'', backupStatus:x.backupStatus||'', backupOlehNama:x.backupOlehNama||'', radiusMaks:(typeof x.radiusMaks==='number'?x.radiusMaks:null), jarak:(typeof x.jarak==='number'?x.jarak:null), faceCheckFailed:x.faceCheckFailed===true, ts:(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0 }); });
    const kwSnap=await getDocs(collection(db,'karyawan')); const names={};
    kwSnap.forEach(d=>{ const x=d.data()||{}; names[d.id]=x.namaLengkap||''; });
    arr.forEach(a=>{ a.namaKaryawan=names[a.karyawanUid]||''; });
    arr.sort((a,b)=>b.ts-a.ts);
    return arr;
  }catch(e){ return []; }
}

async function uploadWfaTemplate(blob){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  if(!blob) throw {message:'File kosong.'};
  const path = 'wfa-template/template.xlsx';
  const sref = storageRef(storage, path);
  await uploadBytes(sref, blob, {contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const url = await getDownloadURL(sref);
  await setDoc(doc(db,'settings','wfaReportFormat'), { templateUrl:url, updatedAt:serverTimestamp() }, {merge:true});
  return url;
}

async function getWfaTemplateUrl(){
  try{ const snap=await getDoc(doc(db,'settings','wfaReportFormat')); return snap.exists() ? (snap.data().templateUrl||'') : ''; }catch(e){ return ''; }
}

async function listMyWfaLaporan(){
  if(!auth.currentUser) return [];
  try{
    const snap=await milikSaya('wfaLaporan', 30); const arr=[];
    snap.forEach(d=>{ const x=d.data(); arr.push({ id:d.id, tanggalWfa:x.tanggalWfa||'', status:x.status||'perlu_lapor', fileUrl:x.fileUrl||'', managerEmail:x.managerEmail||'', ts:(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0 }); });
    return arr;
  }catch(e){ return []; }
}

async function uploadWfaLaporanFile(blob, reportId){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!blob) throw {message:'File kosong.'};
  const path = 'wfa-laporan/'+auth.currentUser.uid+'/'+reportId+'.xlsx';
  const sref = storageRef(storage, path);
  await uploadBytes(sref, blob, {contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  return await getDownloadURL(sref);
}

async function submitWfaLaporan(reportId, fileBlob, managerEmail){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!reportId) throw {message:'Laporan tidak valid.'};
  if(!fileBlob) throw {message:'Upload file laporan dulu.'};
  const email=(managerEmail||'').trim();
  if(!email) throw {message:'Isi email manajer dulu.'};
  const fileUrl = await uploadWfaLaporanFile(fileBlob, reportId);
  await setDoc(doc(db,'wfaLaporan',reportId), { status:'submitted', fileUrl:fileUrl, managerEmail:email, submittedAt:serverTimestamp() }, {merge:true});
  try{
    const kwSnap=await getDoc(doc(db,'karyawan',auth.currentUser.uid));
    const nama=(kwSnap.exists()?kwSnap.data().namaLengkap:'')||'Karyawan';
    await sendEmailNotif(email, 'Laporan Kerja WFA — '+nama, 'Laporan kerja WFA dari '+nama+' udah masuk. Cek/download di link berikut:\n'+fileUrl);
  }catch(e){}
}

async function listWfaLaporanHRD(opts){
  if(!(await isHRD())) return { items:[], hasMore:false, cursor:null };
  opts=opts||{};
  try{
    let constraints=[orderBy('tanggalWfa','desc')];
    if(opts.status) constraints.unshift(where('status','==',opts.status));
    if(opts.fromDate) constraints.push(where('tanggalWfa','>=',opts.fromDate));
    if(opts.toDate) constraints.push(where('tanggalWfa','<=',opts.toDate));
    if(opts.cursor) constraints.push(startAfter(opts.cursor));
    constraints.push(limit(10));
    const snap = await getDocs(query(collection(db,'wfaLaporan'), ...constraints));
    const arr=[];
    for(const d of snap.docs){
      const x=d.data(); let nama='(tidak ditemukan)';
      try{ const kw=await getDoc(doc(db,'karyawan',x.karyawanUid)); if(kw.exists()) nama=kw.data().namaLengkap||nama; }catch(e){}
      arr.push({ id:d.id, karyawanUid:x.karyawanUid||'', namaKaryawan:nama, tanggalWfa:x.tanggalWfa||'', status:x.status||'perlu_lapor', fileUrl:x.fileUrl||'', managerEmail:x.managerEmail||'', ts:(x.createdAt&&x.createdAt.seconds)?x.createdAt.seconds*1000:0 });
    }
    const lastDoc = snap.docs.length ? snap.docs[snap.docs.length-1] : null;
    return { items:arr, hasMore: snap.docs.length===10, cursor:lastDoc };
  }catch(e){ return { items:[], hasMore:false, cursor:null }; }
}

async function getMyOrgScope(){
  if(!auth.currentUser) return null;
  try{ const snap=await getDoc(doc(db,'karyawanHR',auth.currentUser.uid)); if(!snap.exists()) return null;
    const x=snap.data(); const lvl=x.strukturalLevel||'staff';
    let outlet='';
    if(lvl==='kepalaOutlet'){
      try{ const kw=await getDoc(doc(db,'karyawan',auth.currentUser.uid)); if(kw.exists()) outlet=kw.data().outlet||''; }catch(e){}
    }
    return { strukturalLevel:lvl, divisi:x.divisi||'', subDivisi:x.subDivisi||'', outlet:outlet };
  }catch(e){ return null; }
}

async function listTeamKaryawan(){
  const scope=await getMyOrgScope();
  if(!scope || scope.strukturalLevel==='staff') return [];
  const myUid = auth.currentUser ? auth.currentUser.uid : null;
  try{
    let q;
    if(scope.strukturalLevel==='gm') q=collection(db,'karyawan');
    else if(scope.strukturalLevel==='kepalaOutlet') q=query(collection(db,'karyawan'), where('outlet','==',scope.outlet));
    else if(scope.strukturalLevel==='manajer') q=query(collection(db,'karyawan'), where('divisi','==',scope.divisi));
    else q=query(collection(db,'karyawan'), where('divisi','==',scope.divisi), where('subDivisi','==',scope.subDivisi));
    const snap=await getDocs(q); const arr=[];
    snap.forEach(d=>{ const x=d.data()||{};
      if(x.approvalStatus!=='approved') return;
      if(d.id===myUid) return; // jangan tampilin diri sendiri
      const lvl=x.strukturalLevel||'staff';
      if(lvl==='manajer' || lvl==='gm' || lvl==='kepalaOutlet') return; // jam kerja fleksibel, gak perlu dijadwalin
      arr.push({ uid:d.id, namaLengkap:x.namaLengkap||'', divisi:x.divisi||'', subDivisi:x.subDivisi||'', posisi:x.posisi||'', strukturalLevel:lvl });
    });
    arr.sort((a,b)=>(a.namaLengkap||'').localeCompare(b.namaLengkap||''));
    return arr;
  }catch(e){ return []; }
}

async function listTeamKaryawanPaged(opts){
  const scope=await getMyOrgScope();
  if(!scope || scope.strukturalLevel==='staff') return { items:[], hasMore:false, cursor:null };
  opts=opts||{};
  const myUid = auth.currentUser ? auth.currentUser.uid : null;
  try{
    let constraints;
    if(scope.strukturalLevel==='kepalaOutlet'){
      constraints=[where('outlet','==',scope.outlet), orderBy('namaLengkap')];
    } else {
      constraints=[orderBy('subDivisi'), orderBy('namaLengkap')];
      if(scope.strukturalLevel==='manajer') constraints.unshift(where('divisi','==',scope.divisi));
      else if(scope.strukturalLevel==='spv'){ constraints.unshift(where('subDivisi','==',scope.subDivisi)); constraints.unshift(where('divisi','==',scope.divisi)); }
      if(opts.subDivisi) constraints.push(where('subDivisi','==',opts.subDivisi));
    }
    if(opts.cursor) constraints.push(startAfter(opts.cursor));
    constraints.push(limit(10));
    const snap=await getDocs(query(collection(db,'karyawan'), ...constraints));
    const arr=[];
    snap.forEach(d=>{ const x=d.data()||{};
      if(x.approvalStatus!=='approved') return;
      if(d.id===myUid) return;
      const lvl=x.strukturalLevel||'staff';
      if(lvl==='manajer' || lvl==='gm' || lvl==='kepalaOutlet') return;
      arr.push({ uid:d.id, namaLengkap:x.namaLengkap||'', divisi:x.divisi||'', subDivisi:x.subDivisi||'', posisi:x.posisi||'', strukturalLevel:lvl });
    });
    const lastDoc = snap.docs.length ? snap.docs[snap.docs.length-1] : null;
    return { items:arr, hasMore: snap.docs.length===10, cursor:lastDoc };
  }catch(e){ return { items:[], hasMore:false, cursor:null }; }
}

async function generateDummyKaryawan(){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  const dummies = [];
  for(let i=1;i<=19;i++) dummies.push({ nama:'Baker '+String(i).padStart(2,'0'), divisi:'Pabrik', subDivisi:'Produksi', posisi:'Baker', level:'staff' });
  for(let i=1;i<=9;i++) dummies.push({ nama:'Packing '+String(i).padStart(2,'0'), divisi:'Pabrik', subDivisi:'Produksi', posisi:'Packing', level:'staff' });
  dummies.push({ nama:'Dedi Supervisor', divisi:'Pabrik', subDivisi:'Produksi', posisi:'', level:'spv' });
  dummies.push({ nama:'Eka Driver', divisi:'Pabrik', subDivisi:'Logistik', posisi:'Driver', level:'staff' });
  dummies.push({ nama:'Fajar Gudang', divisi:'Pabrik', subDivisi:'Logistik', posisi:'Warehouse', level:'staff' });
  dummies.push({ nama:'Gita Supervisor', divisi:'Pabrik', subDivisi:'Logistik', posisi:'', level:'spv' });
  dummies.push({ nama:'Hendra Manajer', divisi:'Pabrik', subDivisi:'', posisi:'', level:'manajer' });
  const ts = Date.now();
  for(let i=0;i<dummies.length;i++){
    const d = dummies[i];
    const uid = 'dummy_'+ts+'_'+i;
    await setDoc(doc(db,'karyawan',uid), {
      namaLengkap:d.nama, phone:'0800000'+(1000+i), outlet:'', fotoProfil:'',
      approvalStatus:'approved', active:true, isDummy:true,
      registeredAt:serverTimestamp(), updatedAt:serverTimestamp(),
      divisi:d.divisi, subDivisi:d.subDivisi, strukturalLevel:d.level, posisi:d.posisi
    });
    await setDoc(doc(db,'karyawanHR',uid), {
      divisi:d.divisi, subDivisi:d.subDivisi, posisi:d.posisi, strukturalLevel:d.level, grade:'',
      email:'dummy'+i+'@contoh.com', isDummy:true, updatedAt:serverTimestamp()
    });
  }
  // daftarin posisi & kode singkatnya ke Struktur Organisasi biar langsung kepake di kalender (BR/PK/DR/WH)
  try{
    const org = await getOrgStructure();
    const next = { divisi:org.divisi.slice(), subDivisi:Object.assign({},org.subDivisi), posisi:Object.assign({},org.posisi), posisiKode:Object.assign({},org.posisiKode) };
    if(next.divisi.indexOf('Pabrik')<0) next.divisi.push('Pabrik');
    next.subDivisi['Pabrik'] = Array.from(new Set((next.subDivisi['Pabrik']||[]).concat(['Produksi','Logistik'])));
    const pkProduksi='Pabrik::Produksi', pkLogistik='Pabrik::Logistik';
    next.posisi[pkProduksi] = Array.from(new Set((next.posisi[pkProduksi]||[]).concat(['Baker','Packing'])));
    next.posisi[pkLogistik] = Array.from(new Set((next.posisi[pkLogistik]||[]).concat(['Driver','Warehouse'])));
    Object.assign(next.posisiKode, { Baker:'●', Packing:'★', Driver:'▲', Warehouse:'■' });
    await saveOrgStructure(next);
  }catch(e){}
  return dummies.length;
}

async function deleteAllDummyKaryawan(){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  const snap = await getDocs(query(collection(db,'karyawan'), where('isDummy','==',true)));
  let count=0;
  for(const d of snap.docs){
    try{ await deleteDoc(doc(db,'karyawan',d.id)); }catch(e){}
    try{ await deleteDoc(doc(db,'karyawanHR',d.id)); }catch(e){}
    try{
      const jSnap = await getDocs(query(collection(db,'jadwal'), where('karyawanUid','==',d.id)));
      for(const jd of jSnap.docs){ try{ await deleteDoc(doc(db,'jadwal',jd.id)); }catch(e){} }
    }catch(e){}
    count++;
  }
  return count;
}

async function saveJadwal(karyawanUid, tanggal, jamMulai, jamSelesai){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!karyawanUid || !tanggal || !jamMulai || !jamSelesai) throw {message:'Lengkapi semua isian jadwal.'};
  const kwSnap=await getDoc(doc(db,'karyawan',karyawanUid));
  if(!kwSnap.exists()) throw {message:'Karyawan tidak ditemukan.'};
  const kw=kwSnap.data();
  const id=karyawanUid+'_'+tanggal;
  await setDoc(doc(db,'jadwal',id), {
    karyawanUid:karyawanUid, tanggal:tanggal, jamMulai:jamMulai, jamSelesai:jamSelesai,
    divisi:kw.divisi||'', subDivisi:kw.subDivisi||'', outlet:kw.outlet||'',
    createdBy:auth.currentUser.uid, createdAt:serverTimestamp()
  }, {merge:true});
}

async function deleteJadwal(karyawanUid, tanggal){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!karyawanUid || !tanggal) throw {message:'Data gak lengkap.'};
  await deleteDoc(doc(db,'jadwal',karyawanUid+'_'+tanggal));
}

async function deleteJadwalByDateShift(tanggal, shiftName){
  const scope = await getMyOrgScope();
  if(!scope || scope.strukturalLevel==='staff') throw {message:'Gak punya akses.'};
  if(!tanggal || !shiftName) throw {message:'Data gak lengkap.'};
  let constraints=[where('tanggal','==',tanggal)];
  if(scope.strukturalLevel==='manajer') constraints.unshift(where('divisi','==',scope.divisi));
  else if(scope.strukturalLevel==='spv'){ constraints.unshift(where('subDivisi','==',scope.subDivisi)); constraints.unshift(where('divisi','==',scope.divisi)); }
  const snap = await getDocs(query(collection(db,'jadwal'), ...constraints));
  let count=0;
  for(const d of snap.docs){
    const x=d.data();
    const h=parseInt((x.jamMulai||'').split(':')[0],10);
    const sh = isNaN(h) ? null : (h<12?'Pagi':(h<18?'Middle':'Malam'));
    if(sh===shiftName){ try{ await deleteDoc(doc(db,'jadwal',d.id)); count++; }catch(e){} }
  }
  return count;
}

async function getPriorDayJadwal(karyawanUid, tanggal){
  try{
    const d=new Date(tanggal+'T00:00:00'); d.setDate(d.getDate()-1);
    const prevStr=d.toISOString().slice(0,10);
    const snap=await getDoc(doc(db,'jadwal',karyawanUid+'_'+prevStr));
    return snap.exists() ? { tanggal:prevStr, jamMulai:snap.data().jamMulai||'' } : null;
  }catch(e){ return null; }
}

async function listJadwalSummary(fromDate, toDate){
  const scope = await getMyOrgScope();
  if(!scope || scope.strukturalLevel==='staff') return [];
  try{
    let constraints=[where('tanggal','>=',fromDate), where('tanggal','<=',toDate)];
    if(scope.strukturalLevel==='kepalaOutlet') constraints.unshift(where('outlet','==',scope.outlet));
    else if(scope.strukturalLevel==='manajer') constraints.unshift(where('divisi','==',scope.divisi));
    else if(scope.strukturalLevel==='spv'){ constraints.unshift(where('subDivisi','==',scope.subDivisi)); constraints.unshift(where('divisi','==',scope.divisi)); }
    const snap = await getDocs(query(collection(db,'jadwal'), ...constraints));
    const arr=[];
    snap.forEach(d=>{ const x=d.data(); if(x.libur===true || !x.jamMulai) return; arr.push({ tanggal:x.tanggal||'', jamMulai:x.jamMulai||'', karyawanUid:x.karyawanUid||'' }); });
    return arr;
  }catch(e){ return []; }
}

async function listJadwalForKaryawan(karyawanUid, fromDate, toDate){
  try{
    // hemat baca (audit 13 Des 2026): baca rentang tanggal saja (indeks karyawanUid+tanggal); dulu seluruh riwayat jadwal orang itu (±120 dok, terus bertambah)
    let snap=null;
    if(fromDate){ try{ snap=await getDocs(query(collection(db,'jadwal'), where('karyawanUid','==',karyawanUid), where('tanggal','>=',fromDate), where('tanggal','<=',toDate||'9999-12-31'))); }catch(e){ snap=null; } }
    if(!snap) snap=await getDocs(query(collection(db,'jadwal'), where('karyawanUid','==',karyawanUid)));
    const arr=[];
    snap.forEach(d=>{ const x=d.data(); if((!fromDate||x.tanggal>=fromDate)&&(!toDate||x.tanggal<=toDate)) arr.push({ id:d.id, tanggal:x.tanggal||'', jamMulai:x.jamMulai||'', jamSelesai:x.jamSelesai||'', libur:x.libur===true, keterangan:x.keterangan||'', tugas:x.tugas||'', sumber:x.sumber||'' }); });
    arr.sort((a,b)=>a.tanggal.localeCompare(b.tanggal));
    return arr;
  }catch(e){ return []; }
}

// jadwal mendatang (sinkron sheet s.d. +62 hari); dipakai bersama beberapa bagian Beranda → satu baca per 15 detik
let _jadwalSayaP=null, _jadwalSayaAt=0;
async function listMyJadwal(){
  if(!auth.currentUser) return [];
  if(_jadwalSayaP && Date.now()-_jadwalSayaAt<15000) return _jadwalSayaP;
  const d=new Date(), todayStr=d.toISOString().slice(0,10), akhir=new Date(d.getTime()+70*864e5).toISOString().slice(0,10);
  _jadwalSayaAt=Date.now(); _jadwalSayaP=listJadwalForKaryawan(auth.currentUser.uid, todayStr, akhir).catch(()=>{ _jadwalSayaP=null; return []; });
  return _jadwalSayaP;
}
function lupakanJadwalSaya(){ _jadwalSayaP=null; }

async function listLemburToApprove(){
  const scope=await getMyOrgScope();
  if(!scope || scope.strukturalLevel==='staff') return [];
  try{
    let q;
    if(scope.strukturalLevel==='gm') q=collection(db,'lembur');
    else if(scope.strukturalLevel==='kepalaOutlet') q=query(collection(db,'lembur'), where('outlet','==',scope.outlet));
    else if(scope.strukturalLevel==='manajer') q=query(collection(db,'lembur'), where('divisi','==',scope.divisi));
    else q=query(collection(db,'lembur'), where('divisi','==',scope.divisi), where('subDivisi','==',scope.subDivisi));
    const snap=await getDocs(q); const arr=[];
    const kwSnap=await getDocs(collection(db,'karyawan')); const names={};
    kwSnap.forEach(d=>{ const x=d.data()||{}; names[d.id]=x.namaLengkap||''; });
    snap.forEach(d=>{ const x=d.data(); if(x.status==='pending') arr.push({ id:d.id, karyawanUid:x.karyawanUid||'', namaKaryawan:names[x.karyawanUid]||'', tanggal:x.tanggal||'', jamKeluarAktual:x.jamKeluarAktual||'', jamSelesaiJadwal:x.jamSelesaiJadwal||'', durasiLemburMenit:x.durasiLemburMenit||0 }); });
    arr.sort((a,b)=>b.tanggal.localeCompare(a.tanggal));
    return arr;
  }catch(e){ return []; }
}

async function approveLembur(id, catatan){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!id) throw {message:'ID kosong.'};
  await setDoc(doc(db,'lembur',id), { status:'approved', catatan:(catatan||'').trim(), approvedBy:auth.currentUser.uid, approvedAt:serverTimestamp() }, {merge:true});
}

async function rejectLembur(id, catatan){
  if(!auth.currentUser) throw {message:'Belum login.'};
  if(!id) throw {message:'ID kosong.'};
  await setDoc(doc(db,'lembur',id), { status:'ditolak', catatan:(catatan||'').trim(), approvedBy:auth.currentUser.uid, approvedAt:serverTimestamp() }, {merge:true});
}

async function listMyLembur(){
  if(!auth.currentUser) return [];
  try{
    const snap=await milikSaya('lembur', 30); const arr=[];
    snap.forEach(d=>{ const x=d.data(); arr.push({ id:d.id, tanggal:x.tanggal||'', jamKeluarAktual:x.jamKeluarAktual||'', jamSelesaiJadwal:x.jamSelesaiJadwal||'', durasiLemburMenit:x.durasiLemburMenit||0, tabung:x.tabung===true, status:x.status||'pending', catatan:x.catatan||'', alasan:x.alasan||'', rencanaMulai:x.rencanaMulai||'', rencanaSelesai:x.rencanaSelesai||'', pengajuan:x.pengajuan===true }); });
    return arr;
  }catch(e){ return []; }
}

async function listLemburHRD(opts){
  if(!(await isHRD())) return { items:[], hasMore:false, cursor:null };
  opts=opts||{};
  try{
    const perStatus=!!opts.status;
    let constraints=perStatus ? [where('status','==',opts.status)] : [orderBy('tanggal','desc')];
    if(!perStatus){
      if(opts.fromDate) constraints.push(where('tanggal','>=',opts.fromDate));
      if(opts.toDate) constraints.push(where('tanggal','<=',opts.toDate));
      if(opts.cursor) constraints.push(startAfter(opts.cursor));
      constraints.push(limit(10));
    }
    const snapAsli = await getDocs(query(collection(db,'lembur'), ...constraints));
    const semuaDok = perStatus ? snapAsli.docs.filter(d=>{ const t=d.data().tanggal||''; return (!opts.fromDate||t>=opts.fromDate)&&(!opts.toDate||t<=opts.toDate); }).sort((a,b)=>String(b.data().tanggal||'').localeCompare(String(a.data().tanggal||''))) : snapAsli.docs;
    const mulaiKe = perStatus ? (Number(opts.cursor)||0) : 0;
    const snap = { docs: perStatus ? semuaDok.slice(mulaiKe, mulaiKe+20) : semuaDok };
    const arr=[];
    for(const d of snap.docs){
      const x=d.data(); let nama='';
      try{ const kw=await getDoc(doc(db,'karyawan',x.karyawanUid)); if(kw.exists()) nama=kw.data().namaLengkap||''; }catch(e){}
      arr.push({ id:d.id, karyawanUid:x.karyawanUid||'', namaKaryawan:nama, tanggal:x.tanggal||'', jamKeluarAktual:x.jamKeluarAktual||'', jamSelesaiJadwal:x.jamSelesaiJadwal||'', tabung:x.tabung===true, durasiLemburMenit:x.durasiLemburMenit||0, status:x.status||'pending', validatedByHRD:x.validatedByHRD===true, diputuskanOleh:x.diputuskanOlehNama?(x.diputuskanOlehNama+' ('+(x.diputuskanOlehPeran||'Atasan')+')'):'' });
    }
    if(perStatus) return { items:arr, hasMore: mulaiKe+20<semuaDok.length, cursor: mulaiKe+20<semuaDok.length ? mulaiKe+20 : null };
    const lastDoc = snap.docs.length ? snap.docs[snap.docs.length-1] : null;
    return { items:arr, hasMore: snap.docs.length===10, cursor:lastDoc };
  }catch(e){ return { items:[], hasMore:false, cursor:null }; }
}

async function validateLemburHRD(id){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  if(!id) throw {message:'ID kosong.'};
  await setDoc(doc(db,'lembur',id), { validatedByHRD:true, validatedBy:(auth.currentUser&&auth.currentUser.uid)||'', validatedAt:serverTimestamp() }, {merge:true});
}

// ============================================================
//  PAYROLL (gaji pokok + kehadiran + lembur + bonus/komponen custom)
//  Satu dokumen per karyawan per periode (format periode: "YYYY-MM"), id = `${uid}_${periode}`.
//  Draft bisa digenerate ulang & diedit manual (gajiPokok/bonus/komponen custom) sampai di-"finalisasi" HRD.
// ============================================================
function periodeRange(periode){
  const parts=String(periode||'').split('-'); const y=Number(parts[0]), m=Number(parts[1]);
  if(!y || !m) return null;
  const start=new Date(y, m-1, 1, 0,0,0,0);
  const end=new Date(y, m, 0, 23,59,59,999);
  return { start, end };
}

async function getPayrollConfig(){
  const def={ lemburRatePerJam:0, potonganAlphaPerHari:0 };
  try{ const snap=await getDoc(doc(db,'settings','payrollConfig')); return snap.exists() ? Object.assign({}, def, snap.data()) : def; }catch(e){ return def; }
}

async function savePayrollConfig(cfg){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  await setDoc(doc(db,'settings','payrollConfig'), {
    lemburRatePerJam: Number((cfg||{}).lemburRatePerJam)||0,
    potonganAlphaPerHari: Number((cfg||{}).potonganAlphaPerHari)||0,
    updatedAt: serverTimestamp()
  }, {merge:true});
}

async function listPayrollComponents(){
  try{ const snap=await getDoc(doc(db,'settings','payrollComponents')); return snap.exists() ? (snap.data().list||[]) : []; }catch(e){ return []; }
}

async function savePayrollComponents(list){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  await setDoc(doc(db,'settings','payrollComponents'), { list:(list||[]).filter(Boolean), updatedAt:serverTimestamp() }, {merge:true});
}

async function setGajiPokok(uid, nominal){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  if(!uid) throw {message:'ID kosong.'};
  await setDoc(doc(db,'karyawanHR',uid), { gajiPokok:Number(nominal)||0, updatedAt:serverTimestamp() }, {merge:true});
}

function computePayrollTotal(p){
  p=p||{};
  const tambahan=(p.komponenTambahan||[]).reduce(function(s,k){ return s+(Number(k.nominal)||0); },0);
  const potongan=(p.komponenPotongan||[]).reduce(function(s,k){ return s+(Number(k.nominal)||0); },0);
  return (Number(p.gajiPokok)||0) + (Number(p.lemburNominal)||0) + (Number(p.bonus)||0) + tambahan - (Number(p.potonganAbsen)||0) - potongan;
}

async function generatePayrollDraft(periode, onProgress){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  const range=periodeRange(periode); if(!range) throw {message:'Format periode harus YYYY-MM, misal 2026-11.'};
  const fromStr=periode+'-01', toStr=periode+'-'+String(range.end.getDate()).padStart(2,'0');
  const cfg=await getPayrollConfig();
  const kwSnap=await getDocs(query(collection(db,'karyawan'), where('approvalStatus','==','approved')));
  let ok=0, skip=0, selesai=0; const total=kwSnap.docs.length;
  const lapor=(nama)=>{ selesai++; if(onProgress) try{ onProgress(selesai, total, nama||''); }catch(e){} };
  if(onProgress) try{ onProgress(0, total, ''); }catch(e){}
  const satu=async function(d){
    const uid=d.id; const kw=d.data()||{};
    if(kw.active===false){ skip++; return; }
    const id=uid+'_'+periode;
    let existing=null; try{ const eSnap=await getDoc(doc(db,'payroll',id)); existing = eSnap.exists() ? eSnap.data() : null; }catch(e){}
    if(existing && existing.status==='final'){ skip++; return; } // udah final, jangan ditimpa

    let hr={}; try{ const hSnap=await getDoc(doc(db,'karyawanHR',uid)); if(hSnap.exists()) hr=hSnap.data(); }catch(e){}

    let hariKerja=0, hariHadir=0;
    try{
      const jSnap=await getDocs(query(collection(db,'jadwal'), where('karyawanUid','==',uid), where('tanggal','>=',fromStr), where('tanggal','<=',toStr)));
      hariKerja=jSnap.docs.filter(d=>d.data().libur!==true).length;
    }catch(e){}
    try{
      const aSnap=await getDocs(query(collection(db,'attendance'), where('karyawanUid','==',uid), where('type','==','masuk'), where('createdAt','>=',range.start), where('createdAt','<=',range.end)));
      const days=new Set();
      aSnap.forEach(function(ad){ const x=ad.data(); if(x.mode==='backup' && x.backupStatus!=='disetujui') return;   // absen backup baru dihitung setelah di-ACC atasan
        const t=(x.createdAt && x.createdAt.toDate) ? x.createdAt.toDate() : null; if(t) days.add(t.getFullYear()+'-'+(t.getMonth()+1)+'-'+t.getDate()); });
      hariHadir=days.size;
    }catch(e){}
    const hariAlpha=Math.max(0, hariKerja-hariHadir);
    const potonganAbsen=hariAlpha*(cfg.potonganAlphaPerHari||0);

    let lemburMenit=0;
    try{
      const lSnap=await getDocs(query(collection(db,'lembur'), where('karyawanUid','==',uid), where('status','==','approved'), where('tanggal','>=',fromStr), where('tanggal','<=',toStr)));
      lSnap.forEach(function(ld){ if(!ld.data().tabung) lemburMenit += (ld.data().durasiLemburMenit||0); });
    }catch(e){}
    const lemburNominal=Math.round((lemburMenit/60)*(cfg.lemburRatePerJam||0));

    const payload={
      karyawanUid:uid, periode:periode,
      gajiPokok: existing && typeof existing.gajiPokok==='number' ? existing.gajiPokok : (hr.gajiPokok||0),
      hariKerja:hariKerja, hariHadir:hariHadir, hariAlpha:hariAlpha, potonganAbsen:potonganAbsen,
      lemburMenit:lemburMenit, lemburNominal:lemburNominal,
      bonus: existing ? (existing.bonus||0) : 0,
      komponenTambahan: existing ? (existing.komponenTambahan||[]) : [],
      komponenPotongan: existing ? (existing.komponenPotongan||[]) : [],
      catatan: existing ? (existing.catatan||'') : '',
      status:'draft',
      updatedAt: serverTimestamp()
    };
    payload.totalGaji = computePayrollTotal(payload);
    if(!existing) payload.createdAt=serverTimestamp();
    try{ await setDoc(doc(db,'payroll',id), payload, {merge:true}); ok++; }catch(e){ skip++; }
  };
  const antre=kwSnap.docs.slice();
  await Promise.all(Array.from({ length:Math.min(6, antre.length) }, async function(){ while(antre.length){ const d=antre.shift(); try{ await satu(d); }catch(e){ skip++; } lapor((d.data()||{}).namaLengkap); } }));
  return { ok:ok, skip:skip };
}

async function listPayrollHRD(periode){
  if(!(await isHRD())) return [];
  if(!periode) return [];
  try{
    const snap=await getDocs(query(collection(db,'payroll'), where('periode','==',periode)));
    const arr=[];
    for(const d of snap.docs){
      const x=d.data(); let nama='(tidak ditemukan)', outlet='';
      try{ const kw=await getDoc(doc(db,'karyawan',x.karyawanUid)); if(kw.exists()){ nama=kw.data().namaLengkap||nama; outlet=kw.data().outlet||''; } }catch(e){}
      arr.push(Object.assign({ id:d.id, namaKaryawan:nama, outlet:outlet }, x));
    }
    arr.sort(function(a,b){ return (a.namaKaryawan||'').localeCompare(b.namaKaryawan||''); });
    return arr;
  }catch(e){ return []; }
}

async function updatePayrollItem(uid, periode, patch){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  if(!uid || !periode) throw {message:'Data gak lengkap.'};
  const id=uid+'_'+periode;
  const snap=await getDoc(doc(db,'payroll',id));
  if(!snap.exists()) throw {message:'Data payroll belum di-generate buat periode ini.'};
  const cur=snap.data();
  if(cur.status==='final') throw {message:'Slip ini udah final, gak bisa diedit lagi.'};
  const allowed=['gajiPokok','bonus','komponenTambahan','komponenPotongan','potonganAbsen','lemburNominal','catatan'];
  const clean={}; Object.keys(patch||{}).forEach(function(k){ if(allowed.indexOf(k)>=0) clean[k]=patch[k]; });
  const merged=Object.assign({}, cur, clean);
  clean.totalGaji=computePayrollTotal(merged);
  clean.updatedAt=serverTimestamp();
  await setDoc(doc(db,'payroll',id), clean, {merge:true});
}

async function finalizePayroll(periode){
  if(!periode) throw {message:'Periode kosong.'};
  return (await panggil('finalisasiPayroll', { periode })).n;   // lewat server: dikunci untuk Master, GM, Manajer HRD
}
async function finalizePayrollLama(periode){
  if(!(await isHRD())) throw {message:'Khusus HRD/Master.'};
  if(!periode) throw {message:'Periode kosong.'};
  const snap=await getDocs(query(collection(db,'payroll'), where('periode','==',periode), where('status','==','draft')));
  let count=0;
  for(const d of snap.docs){
    try{
      await setDoc(doc(db,'payroll',d.id), { status:'final', finalizedAt:serverTimestamp(), finalizedBy:(auth.currentUser&&auth.currentUser.uid)||'' }, {merge:true});
      const x=d.data();
      try{ await sendKaryawanNotif(x.karyawanUid, 'Slip Gaji Tersedia', 'Slip gaji periode '+periode+' kamu udah tersedia, cek di halaman Profil Karyawan → Slip Gaji.'); }catch(e){}
      count++;
    }catch(e){}
  }
  return count;
}

async function listMyPayslips(){
  if(!auth.currentUser) return [];
  try{
    // feedback HRD 11 Des: slip dibaca lewat server (baca langsung ke koleksi payroll ditolak aturan akses → slip tampak kosong)
    let arr=null; try{ const r=await panggil('slipSaya', {}); arr=(r&&r.items)||[]; }catch(e){ arr=null; }
    if(arr===null){ const snap=await getDocs(query(collection(db,'payroll'), where('karyawanUid','==',auth.currentUser.uid), where('status','==','final')));
      arr=[]; snap.forEach(function(d){ arr.push(Object.assign({id:d.id}, d.data())); }); }
    arr.sort(function(a,b){ return (b.periode||'').localeCompare(a.periode||''); });
    return arr;
  }catch(e){ return []; }
}

// Gabungkan ke window.OmaOpa yang udah ada (dibikin duluan sama core-omaopa.js)
Object.assign(window.OmaOpa, {
  registerKaryawan, loginKaryawan, loginHRDGate, createKaryawanAccountByHRD, importKaryawanBatch, getHrisSyncStatus, getKaryawanProfile, listKaryawan, approveKaryawan, rejectKaryawan, updateKaryawanProfile, deleteKaryawan, haversineMeters,
  daftarCekWajahAbsen, putuskanCekWajahAbsen,
  kalenderDaftar, kalenderSimpan, kalenderHapus, kalenderSaya, asetDaftar, asetSimpan, asetSerah, asetKembali, asetHapus, asetSaya, asetKaryawan, wfaDashboard, wfaLaporanNilai, wfaLaporanSaya, wfaLaporanKirim, onboardingSet, onboardingDaftar, onboardingTim, onboardingSaya,
  kontrakSimpan, kontrakMonitor, ekAjukan, ekSaya, ekIsi, ekHRD, ekBatal, exitSaya, exitKirim, exitHRD, exitAset, keluarDaftar, keluarUbah, keluarBpjs, turnover,
  getKaryawanHRProfile, getKaryawanHRById, suratSimpan, suratUbah, suratBerkas, suratMonitoring, suratAturan, suratImpor, psAjukan, psSaya, psBatal, psBerkas, psHrdDaftar, psHrdUbah, psHitung, ringkasanHRD, adaNotifBaru, lupakanJadwalSaya, aspKirim, aspSaya, aspHrdDaftar, aspHrdUbah, dkPratinjau, dkSimpan, dkDaftar, dkBatalUpload, tukarSaya, tsRekan, tjAjukan, tsAjukan, tsJawab, tukarBatal, tukarHRD, countAttendanceToday, computeOrgLabel, fetchAllPages, listKontrakExpiringSoon, listKontrakPerluTindakan, getManajerEmailForDivisi, deleteKaryawanPermanen, getKaryawanDihapus, listAbsensiHari, jadwalSemuaHRD, listMyAbsensi, listMyJadwalRange, addCatatanKaryawan, removeCatatanKaryawan, getJadwalSumber, saveJadwalSumber, getJadwalSyncStatus, absenBebasLokasi, gantiPasswordSaya, buatAkunKaryawan, aturAkunKaryawan, daftarWajah, statusWajahSaya, absenWajah, daftarWajahHRD, putuskanWajah, hapusWajah, statusWajahSemua, listKaryawanHRSemua, peranSaya, daftarPeranAkses, simpanPeranAkses, ubahPeran, hapusPeran, riwayatPeran, pulihkanPeran, kirimPengingatDataDiri, slipKaryawan, muatTampilan, simpanTampilan, retensiAmbil, simpanRetensi, retensiJalankan, dataRingkasan, dataWajah, dataAbsen, aturPeran, uploadBuktiCuti, hapusAbsensi, hapusData, pantauHRD, fotoLampiran, pisahkanAkunGM, gabungKaryawan, ajukanLembur, hapusJadwalWeb, pengumumanTim, kirimPengumumanTim, hapusPengumumanTim, performaTim, pengecualianDaftar, pengecualianSimpan, pengecualianBatal, saranSP, abaikanSaranSP, aturanDisiplin, simpanAturanDisiplin, gradingSemua, trenKehadiran, aturanGradingAmbil, simpanAturanGrading, aturanCuti, cekCuti, simpanAturanCuti, payrollAturanAmbil, simpanPayrollAturan, gajiKaryawanDaftar, simpanGajiKaryawan, imporPayrollSheet, hitungPayroll, payrollDaftar, payrollRekap, imporSalarySummary, izinAturan, simpanAturanIzin, batalkanPengajuan, jatahCutiHRD, simpanPenyesuaianCuti, cekDataCuti, tandaiCekCuti, paPratinjau, paSimpan, paDaftar, paRiwayat, paSaya, paHapus, karirPratinjauPsikotes, karirSimpanPsikotes, karirPratinjauTraining, karirSimpanTraining, karirDaftar, karirDetail, karirUbah, karirSaya, karirPratinjauIdp, karirSimpanIdp, cekIzin, ajukanIzin, izinSaya, batalkanIzin, izinHRD, validasiIzinHRD, putuskanIzinHRD, izinTim, putuskanIzinBanyak, pantauDenyut, payrollInputSimpan, simpanGrading, nilaiGrading, hapusNilaiGrading, jadwalTim, simpanJadwalTim, isiDataDiriDariSheet, hapusAkunKaryawan, dataDiriKurang, muatAturanDataDiri, dataDiriWajib, simpanAturanDataDiri, getRadiusBawaan, saveRadiusBawaan, aturAktifKaryawan, chatAmbil, chatKirim, chatEdit, chatHapus, timSaya, putuskanTim, aturCakupan, hitungMenungguHRD,
  listKaryawanHR, updateKaryawanHR, countKaryawanByDivisi, getOrgStructure, saveOrgStructure,
  listGrade, saveGradeList, listJabatan, saveJabatanList, updateKaryawanOwnProfile,
  listJenisCuti, saveJenisCutiList, submitCuti, listMyCuti, listCutiHRD, listCutiToApprove, validateCutiHRD,
  getEmailTemplates, saveEmailTemplates, sendEmailNotif, sendEventEmail,
  approveCuti, rejectCuti, sendKaryawanNotif, listMyKaryawanNotif, markKaryawanNotifRead,
  uploadAttendancePhoto, uploadKaryawanProfilePhoto, getKaryawanProfilePhotoUrl, recordAttendance,
  getLastAttendance, listAttendance,
  uploadWfaTemplate, getWfaTemplateUrl, listMyWfaLaporan, uploadWfaLaporanFile, submitWfaLaporan, listWfaLaporanHRD,
  getMyOrgScope, listTeamKaryawan, listTeamKaryawanPaged, generateDummyKaryawan, deleteAllDummyKaryawan,
  saveJadwal, deleteJadwal, deleteJadwalByDateShift, getPriorDayJadwal, listJadwalSummary, listJadwalForKaryawan, listMyJadwal,
  listLemburToApprove, approveLembur, rejectLembur, listMyLembur, listLemburHRD, validateLemburHRD,
  getPayrollConfig, savePayrollConfig, listPayrollComponents, savePayrollComponents, setGajiPokok,
  generatePayrollDraft, listPayrollHRD, updatePayrollItem, finalizePayroll, listMyPayslips,
});
console.log('core-hrd.js dimuat, fungsi HRD siap.');

// ---- tombol "lihat password" otomatis di setiap kolom password (halaman HRD & /tim) ----
(function(){
  function pasang(inp){
    if(inp.dataset.lihat) return; inp.dataset.lihat='1';
    var w=document.createElement('span'); w.className='pw-wrap'; inp.parentNode.insertBefore(w,inp); w.appendChild(inp);
    var b=document.createElement('button'); b.type='button'; b.className='pw-eye'; b.setAttribute('aria-label','Tampilkan password'); b.textContent='👁';
    b.onclick=function(){ var lihat=inp.type==='password'; inp.type=lihat?'text':'password'; b.classList.toggle('on',lihat); b.setAttribute('aria-label',lihat?'Sembunyikan password':'Tampilkan password'); inp.focus(); };
    w.appendChild(b);
  }
  function scan(root){ (root.querySelectorAll?root:document).querySelectorAll('input[type=password]:not([data-lihat])').forEach(pasang); }
  new MutationObserver(function(){ scan(document); }).observe(document.documentElement,{ childList:true, subtree:true });
  if(document.readyState!=='loading') scan(document); else document.addEventListener('DOMContentLoaded',function(){ scan(document); });
})();
