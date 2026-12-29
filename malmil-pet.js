/* Malmil, teman kecil di omaopa.fun (29 Des 2026).
   Pasang: <script defer src="/malmil-pet.js?v=N" data-hal="member"></script>
   - Tidak pernah menghalangi klik: badan Malmil tembus; dia hanya menanggapi klik di area kosong.
   - Tombol × menutup di semua halaman pada perangkat itu (localStorage). Muncul lagi: tambahkan ?malmil=1 di alamat.
   - Hitungan (dilihat, suka, main, ditutup) masuk stats/pet_TANGGAL, satu kali per perangkat. Dibaca di Admin > Analitik.
   - Mematikan untuk semua orang: ubah AKTIF jadi false. */
(function () {
  'use strict';
  var AKTIF = true;
  if (!AKTIF || window.__malmil || window.top !== window) return;
  var SC = document.currentScript, HAL = (SC && SC.dataset.hal) || 'lain', BASE = (SC ? SC.src.replace(/[^\/]*$/, '') : '/') + 'malmil-pet/';
  var V = (SC && (SC.src.split('?')[1] || '')) || '';
  if (/[?&]rapat=1/.test(location.search)) return; // mode presentasi rapat
  var KERJA = HAL !== 'member' && HAL !== 'lain';

  /* ---------- simpanan perangkat ---------- */
  var LS = null; try { localStorage.setItem('malmil_t', '1'); localStorage.removeItem('malmil_t'); LS = localStorage; } catch (e) {}
  function get(k) { return LS ? LS.getItem('malmil_' + k) : null; }
  function set(k, v) { if (LS) try { v == null ? LS.removeItem('malmil_' + k) : LS.setItem('malmil_' + k, v); } catch (e) {} }
  if (/[?&]malmil=1/.test(location.search)) set('tutup', null);
  if (get('tutup')) return;

  /* ---------- hitungan ---------- */
  var ASLI = /^(www\.)?omaopa\.fun$/.test(location.hostname), KIRIM = [];
  function hari() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function catat(apa, total) { // total=0: hanya angka per halaman (perangkat ini sudah pernah terhitung di total)
    if (!LS) return;
    var P = 'projects/oma-opa-game/databases/(default)/documents', h = hari(), satu = { integerValue: '1' };
    var body = { writes: [{ update: { name: P + '/stats/pet_' + h, fields: { hari: { stringValue: h } } }, updateMask: { fieldPaths: ['hari'] },
      updateTransforms: ['count', apa + '_' + HAL].concat(total === 0 ? [] : [apa]).map(function (f) { return { fieldPath: f, increment: satu }; }) }] };
    KIRIM.push(apa + '_' + HAL + (total === 0 ? '' : ' +total')); window.__malmilLog = KIRIM;
    if (!ASLI) return;
    try { fetch('https://firestore.googleapis.com/v1/' + P + ':commit?key=AIzaSyAJ8gae4YgP8FOk1VAA6EC2dFlwhzhV9wg', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(function () {}); } catch (e) {}
  }
  function sekali(apa) { // total sekali per perangkat; per halaman sekali per perangkat per halaman
    if (get('n_' + apa + '_' + HAL)) return; var baru = !get('n_' + apa); set('n_' + apa, hari()); set('n_' + apa + '_' + HAL, '1'); catat(apa, baru ? 1 : 0);
  }

  /* ---------- data gambar ---------- */
  var M = {"cw":84,"ch":96,"cx":42,"gr":92,"cols":24,"fw":176,"fh":160,"fox":88,"foy":152,"seq":{"biasa":{"idleR":{"ms":100,"f":[0,1,2,2,2,2,2,2,2,2,2,2,2,3,3,3,3,3,3,3,3,3,3,3,3,3,3,2,2,2,2,2,2,2,2,2,2,2,2,0,0,3,3,3,3,3,3,3,3,3,3,3,3,4,4,4,4,4,4,4,4,4,4,4,4,5,5,5,5,3,3,3,3,3,3,3,3,3]},"idleL":{"ms":100,"f":[6,7,8,8,8,8,8,8,8,8,8,8,8,9,9,9,9,9,9,9,9,9,9,9,9,9,9,8,8,8,8,8,8,8,8,8,8,8,8,6,6,9,9,9,9,9,9,9,9,9,9,9,9,10,10,10,10,10,10,10,10,10,10,10,10,11,11,11,11,9,9,9,9,9,9,9,9,9]},"walkR":{"ms":36,"f":[12,13,14,15,16,17,18,19,20,21,22,23]},"walkL":{"ms":36,"f":[24,25,26,27,28,29,30,31,32,33,34,35]},"runR":{"ms":21,"f":[36,37,38,39,40,41,42,43,44,45,46,47]},"runL":{"ms":21,"f":[48,49,50,51,52,53,54,55,56,57,58,59]},"sitR":{"ms":100,"f":[60,61,61,61,61,61,61,61,61,61,61,61,61,60,60,60,60,60,60,60,60,60,60,60,60,60,60,61,61,61,61,61,62,62,61,61,61,61,61,60,60,60,60,60,60,60,60,60,60,60,60,60,60,61,61,61,61,61,61,61,61,61,61,61,61,60,60,60,60,60,60,63,63,60,60,60,60,60]},"sitL":{"ms":100,"f":[64,65,65,65,65,65,65,65,65,65,65,65,65,64,64,64,64,64,64,64,64,64,64,64,64,64,64,65,65,65,65,65,66,66,65,65,65,65,65,64,64,64,64,64,64,64,64,64,64,64,64,64,64,65,65,65,65,65,65,65,65,65,65,65,65,64,64,64,64,64,64,67,67,64,64,64,64,64]},"yawnR":{"ms":100,"f":[63,63,63,63,68,68,68,68,68,68,68,68,68,68,68,68,63,63,63,63]},"yawnL":{"ms":100,"f":[67,67,67,67,69,69,69,69,69,69,69,69,69,69,69,69,67,67,67,67]},"sleepR":{"ms":110,"f":[70,71,72,73,74,75,76,77,78,79,80,70,81,72,73,75,82,83,84,85,86,87,88,89,90,91,92,83,84,84,85,86]},"sleepL":{"ms":110,"f":[93,94,95,96,96,97,98,99,100,101,102,103,104,95,96,97,105,106,107,108,109,110,111,112,113,114,105,106,115,107,108,116]},"wakeR":{"ms":60,"f":[117,118,119,120,121,122,122,121,120,119,118,117]},"wakeL":{"ms":60,"f":[123,124,125,126,127,128,128,127,126,125,124,123]},"dizzyR":{"ms":60,"f":[129,130,131,132,133,134,129,135,136,137,138,139,129,130,131,132,133,134,129,135,136,137,138,139,129,130,131,132,133,134,129,135,136,137,138,139]},"dizzyL":{"ms":60,"f":[140,141,142,143,144,145,140,146,147,148,149,150,140,141,142,143,144,145,140,146,147,148,149,150,140,141,142,143,144,145,140,146,147,148,149,150]},"happyR":{"ms":50,"f":[151,152,153,154,155,156,157,158,159,160,161,162,163,164,151,165,166,154,167,168,157,169,170,160,171,172,163,173]},"happyL":{"ms":50,"f":[174,175,176,177,178,179,180,181,182,183,184,185,186,187,174,188,189,177,190,191,180,192,193,183,194,195,186,196]},"talkR":{"ms":130,"f":[197,198,197,198,197,198,197,198,197,198,197,198]},"talkL":{"ms":130,"f":[199,200,199,200,199,200,199,200,199,200,199,200]},"thinkR":{"ms":100,"f":[201,201,202,202,202,202,201,201,203,203,203,203,201,201,202,202,202,202,201,201,203,203,203,203]},"thinkL":{"ms":100,"f":[204,204,205,205,205,205,204,204,206,206,206,206,204,204,205,205,205,205,204,204,206,206,206,206]},"jogetR":{"ms":60,"f":[217,218,219,220,221,222,223,224,225,226,227,228,229,230,231,232,233,234,235,220,221,222,223,224,225,226,227,228,229,230,231,232,236,237,238,239,240,241,242,243,244,245,246,247,248,249,250,251,252,253,254,254,255,255,254,256,257,258,259,260,261,260,262,263]},"jogetL":{"ms":60,"f":[264,265,266,267,268,269,270,271,272,273,274,275,276,277,278,279,280,281,282,267,268,269,270,271,272,273,274,275,276,277,278,279,283,284,285,247,248,249,250,251,257,286,287,239,240,241,242,243,288,256,255,255,254,254,255,253,244,289,290,291,292,291,293,294]},"dadahR":{"ms":90,"f":[295,295,296,296,295,295,296,296,295,295,296,296,295,295,296,296,295,295,296,296]},"dadahL":{"ms":90,"f":[297,297,298,298,297,297,298,298,297,297,298,298,297,297,298,298,297,297,298,298]}},"ny":{"idleR":{"ms":100,"f":[0,1,2,2,2,2,2,2,2,2,2,2,2,3,3,3,3,3,3,3,3,3,3,3,3,3,3,2,2,2,2,2,2,2,2,2,2,2,2,0,0,3,3,3,3,3,3,3,3,3,3,3,3,4,4,4,4,4,4,4,4,4,4,4,4,5,5,5,5,3,3,3,3,3,3,3,3,3]},"idleL":{"ms":100,"f":[6,7,8,8,8,8,8,8,8,8,8,8,8,9,9,9,9,9,9,9,9,9,9,9,9,9,9,8,8,8,8,8,8,8,8,8,8,8,8,6,6,9,9,9,9,9,9,9,9,9,9,9,9,10,10,10,10,10,10,10,10,10,10,10,10,11,11,11,11,9,9,9,9,9,9,9,9,9]},"walkR":{"ms":36,"f":[12,13,14,15,16,17,18,19,20,21,22,23]},"walkL":{"ms":36,"f":[24,25,26,27,28,29,30,31,32,33,34,35]},"runR":{"ms":21,"f":[36,37,38,39,40,41,42,43,44,45,46,47]},"runL":{"ms":21,"f":[48,49,50,51,52,53,54,55,56,57,58,59]},"sitR":{"ms":100,"f":[60,61,61,61,61,61,61,61,61,61,61,61,61,60,60,60,60,60,60,60,60,60,60,60,60,60,60,61,61,61,61,61,62,62,61,61,61,61,61,60,60,60,60,60,60,60,60,60,60,60,60,60,60,61,61,61,61,61,61,61,61,61,61,61,61,60,60,60,60,60,60,63,63,60,60,60,60,60]},"sitL":{"ms":100,"f":[64,65,65,65,65,65,65,65,65,65,65,65,65,64,64,64,64,64,64,64,64,64,64,64,64,64,64,65,65,65,65,65,66,66,65,65,65,65,65,64,64,64,64,64,64,64,64,64,64,64,64,64,64,65,65,65,65,65,65,65,65,65,65,65,65,64,64,64,64,64,64,67,67,64,64,64,64,64]},"yawnR":{"ms":100,"f":[63,63,63,63,68,68,68,68,68,68,68,68,68,68,68,68,63,63,63,63]},"yawnL":{"ms":100,"f":[67,67,67,67,69,69,69,69,69,69,69,69,69,69,69,69,67,67,67,67]},"sleepR":{"ms":110,"f":[70,71,72,73,74,75,76,77,78,79,80,70,81,72,73,75,82,83,84,85,86,87,88,89,90,91,92,83,84,84,85,86]},"sleepL":{"ms":110,"f":[93,94,95,96,96,97,98,99,100,101,102,103,104,95,96,97,105,106,107,108,109,110,111,112,113,114,105,106,115,107,108,116]},"wakeR":{"ms":60,"f":[117,118,119,120,121,122,122,121,120,119,118,117]},"wakeL":{"ms":60,"f":[123,124,125,126,127,128,128,127,126,125,124,123]},"dizzyR":{"ms":60,"f":[129,130,131,132,133,134,129,135,136,137,138,139,129,130,131,132,133,134,129,135,136,137,138,139,129,130,131,132,133,134,129,135,136,137,138,139]},"dizzyL":{"ms":60,"f":[140,141,142,143,144,145,140,146,147,148,149,150,140,141,142,143,144,145,140,146,147,148,149,150,140,141,142,143,144,145,140,146,147,148,149,150]},"happyR":{"ms":50,"f":[151,152,153,154,155,156,157,158,159,160,161,162,163,164,151,165,166,154,167,168,157,169,170,160,171,172,163,173]},"happyL":{"ms":50,"f":[174,175,176,177,178,179,180,181,182,183,184,185,186,187,174,188,189,177,190,191,180,192,193,183,194,195,186,196]},"talkR":{"ms":130,"f":[197,198,197,198,197,198,197,198,197,198,197,198]},"talkL":{"ms":130,"f":[199,200,199,200,199,200,199,200,199,200,199,200]},"thinkR":{"ms":100,"f":[201,201,202,202,202,202,201,201,203,203,203,203,201,201,202,202,202,202,201,201,203,203,203,203]},"thinkL":{"ms":100,"f":[204,204,205,205,205,205,204,204,206,206,206,206,204,204,205,205,205,205,204,204,206,206,206,206]},"jogetR":{"ms":60,"f":[217,218,219,220,221,222,223,224,225,226,227,228,229,230,231,232,233,234,235,220,221,222,223,224,225,226,227,228,229,230,231,232,236,237,238,239,240,241,242,243,244,245,246,247,248,249,250,251,252,253,254,254,255,255,254,256,257,258,259,260,261,260,262,263]},"jogetL":{"ms":60,"f":[264,265,266,267,268,269,270,271,272,273,274,275,276,277,278,279,280,281,282,267,268,269,270,271,272,273,274,275,276,277,278,279,283,284,285,247,248,249,250,251,257,286,287,239,240,241,242,243,288,256,255,255,254,254,255,253,244,289,290,291,292,291,293,294]},"dadahR":{"ms":90,"f":[295,295,296,296,295,295,296,296,295,295,296,296,295,295,296,296,295,295,296,296]},"dadahL":{"ms":90,"f":[297,297,298,298,297,297,298,298,297,297,298,298,297,297,298,298,297,297,298,298]},"tootR":{"ms":90,"f":[299,299,299,299,300,300,300,301,301,301,301,301,299,299,299,299,300,300,300,301,301,301,301,301]},"tootL":{"ms":90,"f":[302,302,302,302,303,303,303,304,304,304,304,304,302,302,302,302,303,303,303,304,304,304,304,304]},"kembangR":{"ms":80,"f":[305,306,307,308,309,310,311,312,313,314,315,316,305,306,307,308,309,310,311,312,313,314,315,316,305,306,307,308,309,310,311,312,313,314,315,316]},"kembangL":{"ms":80,"f":[317,318,319,320,321,322,323,324,325,326,327,328,317,318,319,320,321,322,323,324,325,326,327,328,317,318,319,320,321,322,323,324,325,326,327,328]}}}};
  var BWH = 26; // tinggi tombol di bawah kaki
  var CW = M.cw, CH = M.ch, CX = M.cx, GR = M.gr, FW = M.fw, FH = M.fh, FOX = M.fox, FOY = M.foy;
  var geser = 0; if (!ASLI && window.__malmilJam) geser = new Date(window.__malmilJam) - new Date();
  function jam() { return new Date(Date.now() + geser); }
  function musim(t) { var m = t.getMonth(), d = t.getDate(); return m === 11 && d >= 20 || m === 0 && d <= 7; }
  var NY = musim(jam()), SEQ = M.seq[NY ? 'ny' : 'biasa'];
  var UMUM = ['Jangan gigit aku!', 'Boing! Boing!', 'Lembut, kan?', 'Hihihi, geli!', 'Peluk dulu, dong.'];
  var KATA = UMUM.concat(KERJA ? ['Sudah minum air belum?', 'Semangat kerjanya!', 'Punggungnya ditegakkan, ya.', 'Istirahat mata sebentar, yuk.'] : ['Mau topping apa?', 'Aku bukan camilan! Eh, iya sih.', 'Kecil tapi ngangenin.']);
  if (NY) KATA = KATA.slice(0, 3).concat(['Selamat Tahun Baru!', 'Semoga rezekinya lancar!', 'Tahun baru, semangat baru!', 'Ayo joget!']);

  /* ---------- tampilan ---------- */
  var SENTUH = matchMedia('(hover: none), (pointer: coarse)').matches, TENANG = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var S = 1; function skala() { S = SENTUH || innerWidth < 640 ? 1.33 : 1.2; } // 29 Des: laptop 75% dari ukuran awal, HP tetap
  skala();
  var host = document.createElement('div'); host.id = 'malmil-pet'; host.setAttribute('aria-hidden', 'false');
  host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:' + (+(SC && SC.dataset.z) || 440) + ';pointer-events:none;border:0;margin:0;padding:0';
  var R = host.attachShadow({ mode: 'open' });
  R.innerHTML = '<style>' +
    ':host{all:initial}@media print{.w{display:none!important}}' +
    '.w{position:fixed;left:0;top:0;font-family:Nunito,"DM Sans",system-ui,sans-serif;transition:opacity .25s}.w.off{opacity:0;visibility:hidden}' +
    'canvas{position:absolute;pointer-events:none}' +
    '.m,.s{font-family:Nunito,"DM Sans",system-ui,sans-serif}' +
    '.b{position:absolute;transform:translate(-50%,-100%);background:#fffaf2;color:#4a2a14;border:2px solid #5b3a1f;border-radius:10px;padding:4px 9px;font-size:12px;line-height:1.3;font-weight:700;width:max-content;max-width:190px;text-align:center;pointer-events:none;opacity:0;transition:opacity .15s}.b.on{opacity:1}' +
    '.b.angka{font-size:28px;padding:2px 16px;background:#ffe08a}' +
    'button{font:inherit;cursor:pointer}' +
    '.t{position:absolute;top:0;height:26px;display:flex;justify-content:space-between;opacity:0;visibility:hidden;transition:opacity .15s}.t.on{opacity:1;visibility:visible}' +
    '.t button{all:unset;cursor:pointer;width:50%;height:26px;padding:0 0 4px 12px;margin-left:-12px;box-sizing:content-box;display:flex;align-items:center;justify-content:flex-start;pointer-events:auto;opacity:.5;transition:opacity .15s,transform .15s;-webkit-tap-highlight-color:transparent}' +
    '.t .x{justify-content:flex-end;padding:0 12px 4px 0;margin:0 -12px 0 auto}.t button:hover{opacity:1}.t button:hover svg{transform:scale(1.2)}.t button:focus-visible{opacity:1;outline:2px solid #2f7de1;border-radius:6px}.t svg{width:12px;height:12px;margin:0 1px;display:block;overflow:visible;transition:transform .15s;filter:drop-shadow(0 0 1px #fff) drop-shadow(0 0 1.5px #fff)}' +
    '.m{position:fixed;background:#fff;color:#33241a;border:1px solid #d9c9b4;border-radius:12px;box-shadow:0 8px 26px #0003;padding:6px;display:none;flex-direction:column;min-width:178px;pointer-events:auto;font-size:14px}.m.on{display:flex}' +
    '.m button{all:unset;cursor:pointer;padding:9px 12px;border-radius:8px;font-weight:600}.m button:hover,.m button:focus-visible{background:#fff1cf}' +
    '.s{position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);background:#33241a;color:#fff;border-radius:12px;padding:10px 10px 10px 16px;font-size:14px;display:none;align-items:center;gap:12px;pointer-events:auto;box-shadow:0 6px 20px #0004;width:max-content;max-width:calc(100vw - 32px);box-sizing:border-box}.s.on{display:flex}' +
    '.s button{all:unset;cursor:pointer;background:#ffd95a;color:#4a2a14;border-radius:8px;padding:7px 12px;font-weight:700;white-space:nowrap}' +
    '</style><div class="w off"><canvas class="f"></canvas><canvas class="c"></canvas><div class="b" role="status"></div><div class="t">' +
    '<button class="suka" aria-label="Suka Malmil" title="Suka Malmil"><svg viewBox="0 0 12 12"><path d="M6 10.6 1.6 6.3a2.7 2.7 0 0 1 3.8-3.9L6 3l.6-.6a2.7 2.7 0 0 1 3.8 3.9z" fill="#e2574c"/></svg></button>' +
    '<button class="x" aria-label="Tutup Malmil" title="Tutup Malmil"><svg viewBox="0 0 12 12"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="#4a2a14" stroke-width="1.9" stroke-linecap="round"/></svg></button></div></div>' +
    '<div class="m" role="menu"></div><div class="s" role="status"><span>Malmil sudah ditutup.</span><button>Panggil lagi</button></div>';
  var $ = function (q) { return R.querySelector(q); }, W = $('.w'), C = $('.c'), F = $('.f'), B = $('.b'), T = $('.t'), MN = $('.m'), SN = $('.s');
  var K = 4; C.width = CW * K; C.height = CH * K; // digambar besar lalu diperkecil: piksel tetap rata di semua layar
  F.width = FW; F.height = FH;
  var cx = C.getContext('2d'), fx = F.getContext('2d');
  function ukur() {
    skala(); C.style.cssText = 'width:' + CW * S + 'px;height:' + CH * S + 'px;left:' + -CX * S + 'px;top:' + -GR * S + 'px';
    F.style.cssText = 'width:' + FW * S + 'px;height:' + FH * S + 'px;left:' + -FOX * S + 'px;top:' + -FOY * S + 'px';
    T.style.cssText = 'left:' + -19 * S + 'px;width:' + 38 * S + 'px'; // di bawah kaki, tidak melewati tepi badan
  }
  ukur();

  /* ---------- keadaan ---------- */
  var p = { x: innerWidth - 70, y: innerHeight - 8, v: 0, face: -1, st: 'idle', t: 0, q: 0, qt: 0, partyMs: 0, paksa: 0 };
  var mx = p.x - 32 * S, my = p.y - 26 * S, still = 0, adaMouse = 0, wake = 0, nextTh = 4000, clock = 0, dizzyCD = 0, flips = [], dirX = 0, extX = mx, lastQ = -1;
  var stay = null; try { stay = JSON.parse(get('diam') || 'null'); } catch (e) {}
  var ikut = !TENANG, hilang = 0, pergi = 0, img = null, fwi = null, lastCell = -1, lastFw = -1, rayakan = 0, pulang = 0, ngetik = 0, gerakTerakhir = 0;
  function dur(s) { var q = SEQ[s + 'R']; return q.ms * q.f.length; }
  function setSt(s) { if (p.st !== s) { p.st = s; p.t = 0; } }
  function kata(s, ms, angka) { if (B.textContent !== s) B.textContent = s; B.classList.toggle('angka', !!angka); p.qt = ms; }
  function siapFw() { if (NY && !fwi) { fwi = new Image(); fwi.src = BASE + 'kembang-api.webp?' + V; } }
  function pesta(ms, s, qms, paksa) { siapFw(); p.v = 0; p.t = 0; p.st = 'pesta'; p.partyMs = ms; p.paksa = paksa ? 1 : 0; if (s) kata(s, qms); }
  function sapa() {
    var i = Math.random() * KATA.length | 0; if (i === lastQ) i = (i + 1) % KATA.length; lastQ = i;
    if (NY) pesta(TENANG ? 1900 : 7680, KATA[i], 3200, 1); else { p.v = 0; p.t = 0; p.st = Math.random() < .4 ? 'joget' : 'happy'; kata(KATA[i], 3000); }
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function diBadan(x, y, l) { l = l || 0; return Math.abs(x - p.x) < 22 * S + l && y < p.y + BWH + l && y > p.y - (NY ? 50 : 36) * S - l; }

  /* ---------- area kosong: bukan tombol/isian/tautan dan bukan tulisan ---------- */
  var AKTIFEL = 'a,button,input,select,textarea,label,summary,video,audio,canvas,iframe,option,[role=button],[role=tab],[role=link],[role=menuitem],[role=option],[role=checkbox],[role=switch],[onclick],[contenteditable=""],[contenteditable=true],[draggable=true]';
  function kosong(el, x, y) {
    if (!el || el === host || !el.closest) return el === document || el === document.documentElement;
    if (el.closest(AKTIFEL)) return false;
    try { if (getComputedStyle(el).cursor === 'pointer') return false; } catch (e) {}
    for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && n.nodeValue.trim()) {
      var r = document.createRange(); r.selectNodeContents(n); var L = r.getClientRects();
      for (var i = 0; i < L.length; i++) if (x >= L[i].left - 2 && x <= L[i].right + 2 && y >= L[i].top - 2 && y <= L[i].bottom + 2) return false;
    }
    return true;
  }

  /* ---------- perintah diam (klik 2x di tempat kosong) ---------- */
  function aturDiam(x, y) {
    if (stay) { stay = null; set('diam', null); kata('Yuk, jalan lagi!', 2200); setSt('dadah'); }
    else { stay = { x: x / innerWidth, y: y / innerHeight }; set('diam', JSON.stringify(stay)); kata('Oke, aku diam di sini.', 2600); if (p.st !== 'walk' && p.st !== 'run') setSt('idle'); }
    p.paksa = 0; if (p.st === 'pesta') setSt('idle'); still = 0; pulang = 0;
  }
  var tk = { t: 0, x: 0, y: 0 };
  function ketuk(e, x, y) { // klik/ketuk selesai di area kosong
    var n = performance.now(), dbl = n - tk.t < 380 && Math.hypot(x - tk.x, y - tk.y) < 28;
    tk = { t: dbl ? 0 : n, x: x, y: y };
    if (dbl) { var b = diBadan(x, y); aturDiam(b ? p.x : x, b ? p.y : y + 18 * S); return true; }
    if (diBadan(x, y)) { sekali('main'); if (p.st !== 'hitung') sapa(); return true; }
    return false;
  }

  /* ---------- mouse & sentuhan ---------- */
  var td = null, lama = 0;
  function dalam(e) { return e.composedPath && e.composedPath().indexOf(host) >= 0; }
  addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse') { mx = e.clientX; my = e.clientY; adaMouse = 1; gerakTerakhir = performance.now(); bangun(); } else if (td && Math.hypot(e.clientX - td.x, e.clientY - td.y) > 12) { td.geser = 1; clearTimeout(lama); } }, { capture: true, passive: true });
  addEventListener('pointerdown', function (e) {
    if (dalam(e)) return; tutupMenu();
    td = { x: e.clientX, y: e.clientY, geser: 0, el: e.target, lama: 0 };
    if (e.pointerType !== 'mouse' && diBadan(e.clientX, e.clientY) && kosong(e.target, e.clientX, e.clientY)) lama = setTimeout(function () { if (td && !td.geser) { td.lama = 1; bukaMenu(td.x, td.y); } }, 520);
  }, { capture: true, passive: true });
  addEventListener('pointercancel', function () { clearTimeout(lama); td = null; }, { capture: true, passive: true });
  addEventListener('pointerup', function (e) {
    clearTimeout(lama); if (dalam(e) || !td || td.geser || td.lama || e.button > 0) { td = null; return; }
    var x = e.clientX, y = e.clientY, k = kosong(td.el, x, y), kena = k && ketuk(e, x, y); td = null;
    if (e.pointerType !== 'mouse' && !kena) { mx = x; my = y; adaMouse = 1; pulang = 0; still = 0; bangun(); }
  }, { capture: true, passive: true });
  addEventListener('contextmenu', function (e) { if (!dalam(e) && !hilang && diBadan(e.clientX, e.clientY) && kosong(e.target, e.clientX, e.clientY)) { e.preventDefault(); if (!MN.classList.contains('on')) bukaMenu(e.clientX, e.clientY); } }, true);
  addEventListener('keydown', function (e) { if (e.key === 'Escape') tutupMenu(); }, true);
  function isian(el) { return el && (/^(TEXTAREA|SELECT)$/.test(el.tagName) || el.tagName === 'INPUT' && !/^(button|submit|checkbox|radio|range|color|file)$/.test(el.type) || el.isContentEditable); }
  document.addEventListener('focusin', function (e) { ngetik = isian(e.target) ? 1 : 0; }); document.addEventListener('focusout', function () { ngetik = 0; });
  addEventListener('resize', function () { ukur(); p.x = clamp(p.x, 24 * S, innerWidth - 24 * S); cekLantai(); p.y = clamp(p.y, 56 * S, LT - BWH); if (!adaMouse) { mx = p.x - 32 * S; my = p.y - 26 * S; } lastCell = -1; bangun(); });

  /* ---------- menu, suka, tutup ---------- */
  function bukaMenu(x, y) {
    var a = [[NY ? 'Rayakan!' : 'Joget!', function () { sekali('main'); if (NY) pesta(7680, 'Selamat Tahun Baru!', 3000, 1); else { p.t = 0; p.st = 'joget'; } }],
      [stay ? 'Jalan lagi' : 'Diam di sini', function () { aturDiam(p.x, p.y); }]];
    if (!get('n_suka')) a.push(['Suka Malmil', suka]); a.push(['Tutup Malmil', tutup]);
    MN.textContent = ''; a.forEach(function (o) { var b = document.createElement('button'); b.textContent = o[0]; b.setAttribute('role', 'menuitem'); b.onclick = function () { tutupMenu(); o[1](); bangun(); }; MN.appendChild(b); });
    MN.classList.add('on'); var r = MN.getBoundingClientRect(); MN.style.left = clamp(x, 8, innerWidth - r.width - 8) + 'px'; MN.style.top = clamp(y, 8, innerHeight - r.height - 8) + 'px';
  }
  function tutupMenu() { MN.classList.remove('on'); }
  function suka() { sekali('suka'); $('.suka').style.display = 'none'; p.v = 0; p.t = 0; p.st = 'happy'; p.paksa = 0; kata('Makasih! Aku juga suka kamu.', 2800); bangun(); }
  function tutup() {
    var baru = !get('n_tutup'); if (baru) { set('n_tutup', hari()); catat('tutup'); }
    set('tutup', hari()); tutupMenu(); kata('Dadah!', 900); p.v = 0; p.t = 0; p.st = 'dadah'; p.paksa = 0; pergi = 1; T.classList.remove('on');
    setTimeout(function () { hilang = 1; W.classList.add('off'); SN.classList.add('on'); }, 900);
    var tm = setTimeout(bersih, 8500);
    SN.querySelector('button').onclick = function () { clearTimeout(tm); set('tutup', null); if (get('n_tutup')) { set('n_tutup', null); catat('batal'); } SN.classList.remove('on'); hilang = 0; pergi = 0; lastCell = -1; kata('Aku balik lagi!', 2400); setSt('happy'); bangun(); };
  }
  function bersih() { SN.classList.remove('on'); mati = 1; host.remove(); }
  $('.suka').onclick = suka; $('.x').onclick = tutup; if (get('n_suka')) $('.suka').style.display = 'none';

  /* ---------- lantai: berdiri di atas bilah menu bawah, bukan menutupinya ---------- */
  var LT = innerHeight;
  function cekLantai() {
    var f = innerHeight, el = document.elementFromPoint(clamp(p.x, 4, innerWidth - 4), innerHeight - 6);
    for (var i = 0; el && el !== document.body && i < 12; i++, el = el.parentElement) { var c = getComputedStyle(el); if (c.position === 'fixed' || c.position === 'sticky') { var b = el.getBoundingClientRect(); if (b.width > innerWidth * .6 && b.height < 170 && b.bottom >= innerHeight - 24) f = b.top; } }
    if (Math.abs(f - LT) > 1) { LT = f; if (!stay && p.y > LT - BWH && p.st !== 'walk' && p.st !== 'run') { pulang = SENTUH || !adaMouse ? 1 : pulang; } bangun(); }
  }

  /* ---------- gerak ---------- */
  function goyang() {
    var th = 70, d = mx - extX;
    if (dirX >= 0 && mx > extX || dirX <= 0 && mx < extX) { if (!dirX && Math.abs(d) > th) dirX = d < 0 ? -1 : 1; if (dirX) extX = mx; }
    else if (Math.abs(d) > th) { dirX = d < 0 ? -1 : 1; extX = mx; flips.push(clock); }
    while (flips.length && clock - flips[0] > 1100) flips.shift();
    return flips.length >= 5;
  }
  var pmx = mx, pmy = my;
  function langkah(dt) {
    clock += dt; p.t += dt; p.qt -= dt; dizzyCD -= dt;
    var geserM = Math.hypot(mx - pmx, my - pmy); pmx = mx; pmy = my; if (geserM) still = 0; else still += dt;
    if (pergi) return;
    if (NY) {
      var n = jam(), ny = new Date(n.getFullYear() + 1, 0, 1), sisa = (ny - n) / 1000;
      if (sisa > 0 && sisa <= 10) { p.v = 0; setSt('hitung'); kata(String(Math.ceil(sisa)), 1500, 1); siapFw(); return; }
      if (n.getMonth() === 0 && n.getDate() === 1 && !n.getHours() && !n.getMinutes() && n.getSeconds() < 20 && rayakan !== n.getFullYear()) { rayakan = n.getFullYear(); pesta(23040, 'Selamat Tahun Baru!', 23040, 1); }
    }
    if (p.st === 'hitung') { if (p.qt <= 0) setSt('idle'); return; }
    if (p.st === 'pesta') { if (p.t >= p.partyMs) { p.paksa = 0; setSt('idle'); } else if (p.paksa) return; }
    if (!SENTUH && ikut && !stay && goyang() && dizzyCD <= 0 && p.st !== 'sleep' && p.st !== 'wake') { dizzyCD = 9000; flips = []; p.v = 0; p.qt = 0; setSt('dizzy'); return; }
    if (/^(happy|dizzy|wake|think|joget|dadah|toot|kembang)$/.test(p.st)) {
      if (p.t >= dur(p.st)) setSt(p.st === 'happy' && p.qt > 0 ? 'talk' : 'idle'); else if (/^(happy|dizzy|wake)$/.test(p.st) || p.st === 'joget' && p.qt > 0) return;
    } else if (p.st === 'talk') { if (p.qt <= 0) setSt('idle'); return; }
    else if (p.st === 'sleep') { wake += geserM; if (wake > 60 || stay && jauh()) { setSt('wake'); wake = 0; } return; }
    else if (p.st === 'yawn') { if (geserM > 3) setSt('sit'); else if (p.t >= dur('yawn')) { wake = 0; setSt('sleep'); } }
    var s = S, side = p.x > mx ? 1 : -1, tx, ty, H = LT, WW = document.documentElement.clientWidth || innerWidth;
    if (stay) { tx = clamp(stay.x * innerWidth, 24 * s, WW - 24 * s); ty = clamp(stay.y * innerHeight, 56 * s, H - BWH); }
    else if (pulang) { tx = clamp(p.x, 30 * s, WW - 30 * s); ty = H - BWH; }
    else {
      if (mx + side * 32 * s < 24 * s || mx + side * 32 * s > WW - 24 * s) side = -side;
      tx = clamp(mx + side * 32 * s, 24 * s, WW - 24 * s); ty = clamp(my + 26 * s, 56 * s, H - BWH);
    }
    var dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy), jalan = p.st === 'walk' || p.st === 'run', tujuan = stay || pulang;
    var boleh = tujuan || ikut && adaMouse && !ngetik && !MN.classList.contains('on');
    if (!boleh) { if (jalan) { p.v = 0; setSt('idle'); jalan = 0; } }
    else if (!jalan && d > (tujuan ? 3 : 34 * s) && (tujuan || !diBadan(mx, my, 14) && (!KERJA || still > 550 && d > 60 * s))) { jalan = 1; p.qt = Math.min(p.qt, stay ? p.qt : 0); setSt('walk'); }
    if (jalan) {
      var g = s * 1.2, want = 65 * g; if (d > 130 * s || p.st === 'run' && d > 50 * s) want = Math.min(360, 190 + d / s * .25) * g;
      p.v += (want - p.v) * Math.min(1, dt / 140); var st = p.v * dt / 1000;
      if (st >= d || d < 2) { p.x = tx; p.y = ty; p.v = 0; if (!tujuan) p.face = -side; setSt('idle'); nextTh = 3500 + Math.random() * 5000; return; }
      p.x += dx / d * st; p.y += dy / d * st; if (Math.abs(dx) > 6 * s) p.face = dx < 0 ? -1 : 1; setSt(p.v > 120 * g ? 'run' : 'walk'); return;
    }
    if (p.st === 'idle') {
      if (!SENTUH && Math.abs(mx - p.x) > 12 * s) p.face = mx < p.x ? -1 : 1;
      if (SENTUH && !stay && !pulang && still > 7000 && p.y < H - BWH - 24) { pulang = 1; return; }
      if (still > 11000 && p.t > 4000) setSt('sit');
      else if (nextTh > 0 && p.t > nextTh && !TENANG) { nextTh = 0; var A = NY ? ['toot', 'kembang', 'dadah', 'think'].concat(KERJA ? [] : ['pesta']) : ['think', 'joget', 'dadah'], a = A[Math.random() * A.length | 0]; if (a === 'pesta') pesta(3840); else setSt(a); }
    } else if (p.st === 'sit' && still > 36000) setSt('yawn');
  }
  function jauh() { return Math.hypot(stay.x * innerWidth - p.x, Math.min(stay.y * innerHeight, LT - BWH) - p.y) > 90; }

  function gambar() {
    var st = p.st === 'pesta' ? 'joget' : p.st === 'hitung' ? 'happy' : p.st, q = SEQ[st + (p.face < 0 ? 'L' : 'R')], cell = q.f[(p.t / q.ms | 0) % q.f.length];
    if (cell !== lastCell) { lastCell = cell; cx.imageSmoothingEnabled = false; cx.clearRect(0, 0, CW * K, CH * K); cx.drawImage(img, cell % M.cols * CW, (cell / M.cols | 0) * CH, CW, CH, 0, 0, CW * K, CH * K); }
    var f = p.st === 'pesta' && NY && !TENANG && fwi && fwi.complete && fwi.naturalWidth ? (p.t / 60 | 0) % 64 : -1;
    if (f !== lastFw) { lastFw = f; fx.clearRect(0, 0, FW, FH); if (f >= 0) fx.drawImage(fwi, f % 8 * FW, (f >> 3) * FH, FW, FH, 0, 0, FW, FH); }
    var r = window.devicePixelRatio || 1; W.style.transform = 'translate(' + Math.round(p.x * r) / r + 'px,' + Math.round(p.y * r) / r + 'px)';
    var on = p.qt > 0; B.classList.toggle('on', on);
    if (on) { var h = B.offsetHeight, w = B.offsetWidth / 2, up = (NY ? 70 : 42) * S + 6, bx = clamp(p.x, w + 6, innerWidth - w - 6) - p.x; var bawah = p.y - up - h < 4; B.style.left = bx + 'px'; B.style.top = (bawah ? h + BWH + 6 : -up) + 'px'; if (bawah && p.y + h + BWH + 8 > innerHeight) B.style.top = -up + 'px'; }
    var diam = !pergi && p.st !== 'walk' && p.st !== 'run' && !(on && p.st === 'hitung'); T.classList.toggle('on', diam);
  }

  /* ---------- putaran: cepat saat bergerak, hemat saat diam ---------- */
  var siap = 0, mati = 0, last = 0, raf = 0, tmr = 0, cekT = 0, sembunyi = 0;
  function cekSembunyi() {
    var penuh = document.fullscreenElement || document.webkitFullscreenElement, s = !!penuh;
    if (!s && SENTUH && ngetik) s = true;
    if (!s && document.querySelector('canvas')) { var e = document.elementFromPoint(innerWidth / 2, innerHeight / 2), r = e && e.tagName === 'CANVAS' && e.getBoundingClientRect(); if (r && r.width * r.height > innerWidth * innerHeight * .5) s = true; }
    cekLantai();
    if (s !== !!sembunyi) { sembunyi = s ? 1 : 0; if (!hilang) W.classList.toggle('off', s); }
  }
  function putar(t) {
    raf = 0; if (mati) return; var dt = Math.min(100, t - (last || t)); last = t;
    if (t - cekT > 500) { cekT = t; cekSembunyi(); }
    if (!hilang && !sembunyi) { langkah(dt); gambar(); }
    jadwal();
  }
  function jadwal() {
    if (mati || raf || tmr || document.hidden) return;
    var cepat = !sembunyi && !hilang && /^(walk|run|pesta|happy|joget|dizzy|wake|hitung|dadah)$/.test(p.st);
    if (cepat) raf = requestAnimationFrame(putar); else tmr = setTimeout(function () { tmr = 0; raf = requestAnimationFrame(putar); }, p.st === 'sleep' ? 100 : 60);
  }
  function bangun() { if (siap && !mati && !raf && !tmr) jadwal(); }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { last = 0; bangun(); } });

  /* ---------- mulai setelah halaman selesai dimuat ---------- */
  function mulai() {
    img = new Image();
    img.onload = function () {
      document.body.appendChild(host); ukur();
      if (stay) { p.x = clamp(stay.x * innerWidth, 24 * S, innerWidth - 24 * S); cekLantai(); p.y = clamp(stay.y * innerHeight, 56 * S, LT - BWH); }
      else { p.x = innerWidth - (SENTUH ? 64 : 90); cekLantai(); p.y = LT - BWH; }
      if (!adaMouse) { mx = p.x - 32 * S; my = p.y - 26 * S; pmx = mx; pmy = my; extX = mx; }
      W.classList.remove('off'); setSt('dadah');
      if (!get('n_lihat')) kata('Halo, aku Malmil! ' + (SENTUH ? 'Ketuk' : 'Klik') + ' 2x di tempat kosong biar aku diam.', 6500); else kata(NY ? 'Selamat Tahun Baru!' : 'Halo!', 1800);
      sekali('lihat'); siap = 1; bangun();
    };
    img.src = BASE + (NY ? 'malmil-tahun-baru.webp?' : 'malmil.webp?') + V;
  }
  function nanti() { setTimeout(mulai, 1200); }
  if (document.readyState === 'complete') nanti(); else addEventListener('load', nanti);
  window.__malmil = { p: p, kosong: kosong, stay: function () { return stay; } };
})();
