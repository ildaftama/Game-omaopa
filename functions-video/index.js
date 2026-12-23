// Versi putar video iklan (owner 23 Des 2026: video iPhone di Approval hanya keluar suaranya).
// iPhone merekam HEVC/H.265 yang tidak bisa ditampilkan banyak browser. Begitu video masuk ke Storage (draf atau pengajuan),
// server membuat salinan H.264 720p di sebelahnya: <path>.putar.mp4. File asli tidak disentuh — tetap itu yang dikirim ke Meta.
const { onObjectFinalized } = require('firebase-functions/v2/storage');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const admin = require('firebase-admin');
const ffmpeg = require('ffmpeg-static');
admin.initializeApp();

const DIR = 'marketingIklanVideo/', AKHIR = '.putar.mp4', BUCKET = 'oma-opa-game.firebasestorage.app';

const jalan = (args, ms) => new Promise((ok) => {
  const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', ...args]); let err = '';
  const t = setTimeout(() => p.kill('SIGKILL'), ms);
  p.stderr.on('data', (d) => { err = (err + d).slice(-12000); });
  p.on('error', (e) => { clearTimeout(t); ok({ kode: -1, err: e.message }); });
  p.on('close', (kode) => { clearTimeout(t); ok({ kode, err }); });
});
// Baris "Stream … Video: hevc (Main 10) …, yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 1080x1920 …"
function baca(err) {
  const b = (/Stream #.*?Video: (.*)/.exec(err) || [])[1] || '', [, w, h] = /(\d{2,5})x(\d{2,5})/.exec(b) || [];
  return { baris: b.slice(0, 200), codec: (/^(\w+)/.exec(b) || [])[1] || '', px: (/\b(yuvj?4\d\dp\w*|nv12|p010\w*)/.exec(b) || [])[1] || '', hdr: /arib-std-b67|smpte2084/.test(b), sisi: Math.max(Number(w) || 0, Number(h) || 0) };
}
const perlu = (v, ukuran) => !!v.codec && (v.codec !== 'h264' || !/^yuvj?420p$/.test(v.px) || v.sisi > 1920 || ukuran > 100 * 1048576);
const SKALA = "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'";
const argKonversi = (masuk, keluar, hdr) => [...masuk, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-vf',
  SKALA + (hdr ? ',zscale=t=linear:npl=100,format=gbrpf32le,tonemap=hable:desat=0,zscale=p=bt709:t=bt709:m=bt709:r=tv' : '') + ',pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p',
  '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', '-y', keluar];
exports._uji = { baca, perlu, argKonversi, jalan };

exports.mkVideoPutar = onObjectFinalized({ bucket: BUCKET, region: process.env.VIDEO_REGION || 'asia-southeast2', memory: '4GiB', cpu: 2, timeoutSeconds: 540, concurrency: 1, maxInstances: 3 }, async (ev) => {
  const nama = ev.data.name || '', tipe = ev.data.contentType || '';
  if (!nama.startsWith(DIR) || nama.endsWith(AKHIR) || !/^video\//.test(tipe)) return;
  const b = admin.storage().bucket(ev.data.bucket), asli = b.file(nama), t0 = Date.now();
  // Diunduh dulu ke /tmp: ffmpeg statis ini mogok (signal 11) bila membaca https langsung di server.
  const asliTmp = path.join(os.tmpdir(), Date.now() + '.asli'), out = asliTmp + '.mp4', masuk = ['-i', asliTmp];
  try {
    await asli.download({ destination: asliTmp });
    const cek = await jalan(masuk, 60000), v = baca(cek.err);
    if (!v.codec) { console.error('video tidak terbaca', cek.kode, cek.err.slice(-400)); return; }
    if (!perlu(v, Number(ev.data.size) || 0)) { console.log('tidak perlu dikonversi', v.baris); return; }
    let r = await jalan(argKonversi(masuk, out, v.hdr), 420000);
    if (r.kode !== 0 && v.hdr) r = await jalan(argKonversi(masuk, out, false), 420000);   // warna HDR gagal diolah → tanpa olah warna
    if (r.kode !== 0) { console.error('konversi gagal', r.kode, r.err.slice(-600)); return; }
    await b.upload(out, { destination: nama + AKHIR, metadata: { contentType: 'video/mp4', cacheControl: 'private, max-age=3600' } });
    if (!(await asli.exists())[0]) await b.file(nama + AKHIR).delete().catch(() => null);   // aslinya keburu dihapus
    console.log('versi putar siap', v.baris, Math.round((Date.now() - t0) / 1000) + ' dtk');
  } finally { for (const x of [asliTmp, out]) fs.rm(x, { force: true }, () => null); }
});
