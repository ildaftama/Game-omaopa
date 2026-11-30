// Mesin pengenal wajah (berjalan di server, Node + TensorFlow.js WASM).
// Model: deteksi wajah SSD MobileNet v1 → 68 titik wajah → "sidik wajah" 128 angka (FaceNet-ResNet dari face-api).
// Dua wajah dianggap orang yang sama bila jarak Euclid sidik wajahnya < AMBANG.
const path = require('path');
const tf = require('@tensorflow/tfjs');
require('@tensorflow/tfjs-backend-wasm');
const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js');
const jpeg = require('jpeg-js');

const MODEL_DIR = path.join(path.dirname(require.resolve('@vladmandic/face-api/package.json')), 'model');
const AMBANG = 0.5;            // < 0.5 = orang yang sama (face-api umumnya memakai 0.6; dibuat lebih ketat)
let siap = null;

function muat() {
  if (!siap) {
    siap = (async () => {
      await tf.setBackend('wasm');
      await tf.ready();
      await faceapi.nets.ssdMobilenetv1.loadFromDisk(MODEL_DIR);
      await faceapi.nets.faceLandmark68Net.loadFromDisk(MODEL_DIR);
      await faceapi.nets.faceRecognitionNet.loadFromDisk(MODEL_DIR);
    })();
  }
  return siap;
}

// buffer JPEG → { jumlahWajah, sidik:number[128]|null, skorDeteksi, lebarWajah }
async function sidikWajah(buffer) {
  await muat();
  const img = jpeg.decode(buffer, { useTArray: true, formatAsRGBA: false, maxMemoryUsageInMB: 256 });
  const rgb = img.data.length === img.width * img.height * 3 ? img.data : (() => {
    const out = new Uint8Array(img.width * img.height * 3);
    for (let i = 0, j = 0; i < img.data.length; i += 4, j += 3) { out[j] = img.data[i]; out[j + 1] = img.data[i + 1]; out[j + 2] = img.data[i + 2]; }
    return out;
  })();
  const t = tf.tensor3d(rgb, [img.height, img.width, 3], 'int32');
  try {
    const hasil = await faceapi.detectAllFaces(t, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5, maxResults: 5 }))
      .withFaceLandmarks().withFaceDescriptors();
    if (!hasil.length) return { jumlahWajah: 0, sidik: null, skorDeteksi: 0, lebarWajah: 0 };
    hasil.sort((a, b) => b.detection.box.area - a.detection.box.area);       // wajah terbesar = orang di depan kamera
    const w = hasil[0];
    return { jumlahWajah: hasil.length, sidik: Array.from(w.descriptor), skorDeteksi: w.detection.score, lebarWajah: Math.round(w.detection.box.width) };
  } finally { t.dispose(); }
}

function jarak(a, b) { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); }
function rataRata(list) { const n = list.length, out = new Array(128).fill(0); list.forEach((v) => v.forEach((x, i) => { out[i] += x / n; })); return out; }
// skor kemiripan 0–100 untuk ditampilkan (jarak 0 = 100, jarak AMBANG = 60, jarak 1 = 0)
function skor(j) { return Math.max(0, Math.min(100, Math.round(j <= AMBANG ? 100 - (j / AMBANG) * 40 : 60 - ((j - AMBANG) / (1 - AMBANG)) * 60))); }

module.exports = { muat, sidikWajah, jarak, rataRata, skor, AMBANG };
