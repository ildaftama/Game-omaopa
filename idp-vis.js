/* Ringkasan visual IDP (Individual Development Plan) — dipakai hrd.html & tim.html.
   window.IdpVisual.ringkas(p)  → HTML visual (kartu utama, kepribadian, DISC, IST, PAPI, Kraepelin, kekuatan/pengembangan)
   window.IdpVisual.rinci(p)    → HTML tulisan lengkap (ringkasan per tes + semua tabel)
   p = dokumen idpKaryawan: { ringkasan:[{tes,hasil}], tabel:[{judul,kolom,baris:[{v:[]}]}], kekuatan, pengembangan } */
(function(){
  var CSS = ''
    + '.iv{display:grid;gap:14px}'
    + '.iv-hero{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}'
    + '.iv-tile{border:1px solid var(--line);border-radius:12px;padding:12px 14px;background:var(--paper);min-width:0}'
    + '.iv-tile span{display:block;font-size:11.5px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--sub)}'
    + '.iv-tile b{display:block;font-size:19px;line-height:1.2;margin-top:4px;color:var(--ink);overflow-wrap:anywhere}'
    + '.iv-tile b.big{font-size:28px}'
    + '.iv-tile small{display:block;font-size:12.5px;color:var(--sub);margin-top:2px}'
    + '.iv-gauge{position:relative;height:6px;border-radius:99px;background:var(--line);margin-top:9px}'
    + '.iv-gauge i{position:absolute;top:-4px;width:4px;height:14px;border-radius:2px;background:var(--accent);transform:translateX(-2px)}'
    + '.iv-gauge em{position:absolute;top:-2px;width:2px;height:10px;background:var(--sub-2);left:50%}'
    + '.iv-card{border:1px solid var(--line);border-radius:12px;padding:14px 16px;background:var(--paper);min-width:0}'
    + '.iv-card h5{margin:0 0 10px;font-size:13px;font-weight:650;color:var(--ink)}'
    + '.iv-card h5 small{font-weight:400;color:var(--sub);margin-left:6px}'
    + '.iv-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}'
    + '.iv-m{display:grid;grid-template-columns:minmax(0,1fr) 90px minmax(0,104px);align-items:center;gap:10px;padding:5px 0;font-size:13px}'
    + '.iv-m>span:first-child{color:var(--ink);line-height:1.3}'
    + '.iv-seg{display:grid;grid-template-columns:repeat(5,1fr);gap:3px}'
    + '.iv-seg i{height:8px;border-radius:2px;background:var(--line)}'
    + '.iv-seg.ok i.on{background:var(--ok)}.iv-seg.mid i.on{background:var(--accent)}.iv-seg.warn i.on{background:var(--warn)}'
    + '.iv-m em{font-style:normal;font-size:12px;color:var(--sub);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
    + '.iv-disc{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;align-items:end;height:220px;padding-top:6px;border-bottom:1px solid var(--line)}'
    + '.iv-disc div{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:5px}'
    + '.iv-disc i{display:block;width:38px;border-radius:5px 5px 0 0;background:var(--accent);opacity:.32}'
    + '.iv-disc .dom i{opacity:1}'
    + '.iv-disc b{font-size:13px;color:var(--ink)}'+'.iv-disc-k{font-size:11.5px;color:var(--sub);margin-top:8px}'
    + '.iv-disc span{font-size:12px;color:var(--sub);text-align:center;line-height:1.2;min-height:30px}'
    + '.iv-disc .dom span{color:var(--ink);font-weight:650}'
    + '.iv-ist{display:grid;gap:5px}'
    + '.iv-ir{display:grid;grid-template-columns:minmax(0,130px) 1fr 34px;align-items:center;gap:8px;font-size:12.5px}'
    + '.iv-ir>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink)}'
    + '.iv-ir>b{text-align:right;color:var(--ink)}'
    + '.iv-tr{position:relative;height:10px;border-radius:3px;background:var(--bg,#f3f5f8)}'
    + '.iv-tr i{position:absolute;left:0;top:0;bottom:0;border-radius:3px;background:var(--accent)}'
    + '.iv-tr i.lo{background:var(--warn)}'
    + '.iv-tr em{position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--sub-2);opacity:.7}'
    + '.iv-note{font-size:11.5px;color:var(--sub);margin-top:6px}'
    + '.iv-papi{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 22px}'
    + '.iv-pg{grid-column:1/-1;font-size:11.5px;font-weight:650;letter-spacing:.04em;text-transform:uppercase;color:var(--sub);margin-top:8px}'
    + '.iv-pg:first-child{margin-top:0}'
    + '.iv-pr{display:grid;grid-template-columns:18px minmax(0,1fr) 72px 14px;align-items:center;gap:7px;font-size:12.5px}'
    + '.iv-pr code{font:600 12px var(--font);color:var(--accent)}'
    + '.iv-pr span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink)}'
    + '.iv-pr b{text-align:right;color:var(--ink)}'
    + '.iv-dots{display:grid;grid-template-columns:repeat(9,1fr);gap:2px}'
    + '.iv-dots i{height:7px;border-radius:2px;background:var(--line)}'
    + '.iv-dots i.on{background:var(--accent)}'
    + '.iv-list{margin:0;padding:0;list-style:none;display:grid;gap:7px;font-size:13px;line-height:1.45}'
    + '.iv-list li{display:grid;grid-template-columns:18px 1fr;gap:6px;color:var(--ink)}'
    + '.iv-list li::before{content:"";width:8px;height:8px;border-radius:99px;margin-top:6px;background:var(--ok)}'
    + '.iv-list.dev li::before{background:var(--warn)}'
    + '.iv-chips{display:flex;flex-wrap:wrap;gap:6px}'
    + '@media(max-width:640px){.iv-hero{grid-template-columns:repeat(2,minmax(0,1fr))}.iv-two{grid-template-columns:1fr}.iv-papi{grid-template-columns:1fr}.iv-m{grid-template-columns:84px minmax(0,1fr);gap:4px 10px;padding:6px 0}.iv-m>span:first-child{grid-column:1/-1;font-weight:500}.iv-ir{grid-template-columns:minmax(0,92px) 1fr 30px}.iv-tile b{font-size:17px}.iv-tile b.big{font-size:24px}}';
  function pasangCss(){ if(document.getElementById('ivCss')) return; var s=document.createElement('style'); s.id='ivCss'; s.textContent=CSS; document.head.appendChild(s); }
  function esc(v){ return String(v==null?'':v).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function tabel(p, re){ return (p.tabel||[]).filter(function(t){ return re.test(t.judul); })[0]; }
  function baris(t){ return t ? (t.baris||[]).map(function(b){ return (b.v||b||[]).map(function(x){ return String(x==null?'':x).replace(/\s+/g,' ').trim(); }); }) : []; }
  function kol(t, re){ if(!t) return -1; for(var i=0;i<t.kolom.length;i++) if(re.test(t.kolom[i])) return i; return -1; }
  function angka(v){ var m=String(v||'').match(/\d+(?:[.,]\d+)?/); return m?Number(m[0].replace(',','.')):null; }
  // tingkat 1–5 dari kata kategori/hasil
  function tingkat(t){ t=String(t||'').toLowerCase();
    if(/kurang sekali|sangat rendah|sangat kurang/.test(t)) return 1;
    if(/sangat tinggi|sangat baik|superior|istimewa/.test(t)) return 5;
    if(/di ?bawah|rendah|kurang|perlu|menurun|lemah/.test(t)) return 2;
    if(/sedang tinggi|sedang baik|cukup tinggi|cukup baik|di ?atas/.test(t)) return 3.5;
    if(/tinggi|baik|kuat|dominan|meningkat|tidak menunjukkan penurunan/.test(t)) return 4;
    return 3; }
  function meter(nama, lv, label){ var n=Math.round(lv), tone=lv>=4?'ok':lv<=2?'warn':'mid', s='';
    for(var i=1;i<=5;i++) s+='<i class="'+(i<=n?'on':'')+'"></i>';
    return '<div class="iv-m"><span title="'+esc(nama)+'">'+esc(nama)+'</span><div class="iv-seg '+tone+'" role="img" aria-label="'+esc(nama+': '+label)+'">'+s+'</div><em title="'+esc(label)+'">'+esc(label)+'</em></div>'; }
  function poin(teks){ return String(teks||'').split(/\n|(?:^|\s)-\s(?=[A-Z])/).map(function(x){ return x.replace(/^[-•\s]+/,'').trim(); }).filter(Boolean).slice(0,6); }
  var PAPI_GRUP=[['Arah kerja','NGA'],['Kepemimpinan','LPI'],['Aktivitas','TV'],['Pergaulan','XSBO'],['Gaya kerja','RDC'],['Temperamen','ZEK'],['Posisi terhadap atasan','FW']];

  function ringkas(p){
    pasangCss();
    var tK=tabel(p,/KEPRIBADIAN/i), tP=tabel(p,/PAPI/i), tR=tabel(p,/KRAEPELIN/i), tI=tabel(p,/\bIST\b|INTELLIGENZ/i), tD=tabel(p,/DISC/i);
    var bK=baris(tK), bP=baris(tP), bR=baris(tR), bI=baris(tI), bD=baris(tD), h='';
    // kartu utama
    var tipe=(bK.filter(function(b){ return /tipe kepribadian/i.test(b[0]); })[0]||[])[1]||'';
    var tm=tipe.match(/^(.*?)\s*\(([^)]*)\)?\s*$/), tipeA=tm?tm[1]:tipe, tipeB=tm?tm[2]:'';
    var iqRow=bI.filter(function(b){ return /rata-?rata iq|iq total/i.test(b[0]); })[0], iq=null, iqKat='';
    if(iqRow){ var nums=iqRow.slice(1).filter(function(x){ return angka(x)!=null; }); iq=nums.length?angka(nums[0]):null; iqKat=iqRow.slice(1).filter(function(x){ return x&&angka(x)==null; }).pop()||''; }
    var dom=(bD.filter(function(b){ return /profil dominan|tipe profil/i.test(b[0]); })[0]||[])[1]||'';
    var dHuruf=(dom.match(/^[DISC]\b/)||[''])[0], dNama=dom.replace(/^[DISC]\s*[–\-(]*\s*/,'').replace(/[()]/g,'').trim();
    var kes=(bR.filter(function(b){ return /kesimpulan/i.test(b[0]); })[0]||[])[1]||'';
    var tiles=[];
    if(tipe) tiles.push('<div class="iv-tile"><span>Tipe kepribadian</span><b>'+esc(tipeA)+'</b>'+(tipeB?'<small>'+esc(tipeB)+'</small>':'')+'</div>');
    if(iq!=null) tiles.push('<div class="iv-tile"><span>IQ total (IST)</span><b class="big">'+esc(iq)+'</b><small>'+esc(iqKat)+'</small><div class="iv-gauge" title="Skala 60–140, garis tengah = 100"><em></em><i style="left:'+Math.max(0,Math.min(100,(iq-60)/80*100))+'%"></i></div></div>');
    if(dom) tiles.push('<div class="iv-tile"><span>Profil DISC</span><b class="big">'+esc(dHuruf||dom)+'</b><small>'+esc(dHuruf?dNama:'')+'</small></div>');
    if(kes) tiles.push('<div class="iv-tile"><span>Ritme kerja (Kraepelin)</span><b>'+esc(kes)+'</b><small>kesimpulan umum</small></div>');
    if(tiles.length) h+='<div class="iv-hero">'+tiles.join('')+'</div>';
    // kekuatan & pengembangan
    var K=poin(p.kekuatan), P=poin(p.pengembangan);
    if(K.length||P.length) h+='<div class="iv-two">'
      +(K.length?'<div class="iv-card"><h5>Kekuatan utama</h5><ul class="iv-list">'+K.map(function(x){ return '<li>'+esc(x)+'</li>'; }).join('')+'</ul></div>':'')
      +(P.length?'<div class="iv-card"><h5>Area pengembangan</h5><ul class="iv-list dev">'+P.map(function(x){ return '<li>'+esc(x)+'</li>'; }).join('')+'</ul></div>':'')+'</div>';
    // kepribadian + kraepelin
    var iKat=kol(tK,/kategori/i), iHas=kol(tK,/skor|hasil/i);
    var asp=bK.filter(function(b){ return b[0] && !/tipe kepribadian/i.test(b[0]); });
    var kr=bR.filter(function(b){ return b[0] && !/kesimpulan/i.test(b[0]); });
    var kartuK=asp.length?'<div class="iv-card"><h5>Profil kepribadian dasar</h5>'+asp.map(function(b){ var kat=iKat>=0?b[iKat]:'', has=iHas>=0?b[iHas]:b[1]; return meter(b[0], tingkat(kat||has), has||kat); }).join('')+'</div>':'';
    var kartuR=kr.length?'<div class="iv-card"><h5>Ritme kerja <small>Kraepelin</small></h5>'+kr.map(function(b){ var nm=b[0].replace(/\s*\(.*\)\s*$/,''), v=b[1]||'', lv;
        if(/kesalahan|error/i.test(v)){ var e=angka(v); lv=e==null?3:e<=5?5:e<=15?4:e<=30?3:e<=50?2:1; v=(e==null?v:e+' kesalahan'); } else lv=tingkat(v);
        if(/kelelahan|fatig/i.test(b[0])) lv=/menurun/i.test(v)&&!/tidak/i.test(v)?2:/meningkat|tidak/i.test(v)?4:3;
        return meter(nm, lv, v); }).join('')+'</div>':'';
    if(kartuK||kartuR) h+='<div class="iv-two">'+kartuK+kartuR+'</div>';
    // DISC + IST
    var disc=bD.filter(function(b){ return /^[DISC]\s*[-–]/.test(b[0]); }), iSk=kol(tD,/skor/i);
    var kartuD='';
    if(disc.length){ var vals=disc.map(function(b){ return angka(b[iSk>=0?iSk:1])||0; }), mx=Math.max.apply(null,vals.concat([10]));
      kartuD='<div class="iv-card"><h5>DISC <small>gaya perilaku</small></h5><div class="iv-disc">'+disc.map(function(b,i){ var L=b[0].charAt(0), en=(b[0].split(/[-–]/)[1]||'').replace(/\(.*$/,'').trim(), id=(b[0].match(/\(([^/)]+)/)||[])[1], nm=(id||en).trim();
        return '<div class="'+(L===dHuruf?'dom':'')+'" title="'+esc(b[0]+': '+vals[i])+'"><b>'+vals[i]+'</b><i style="height:'+Math.max(4,Math.round(vals[i]/mx*150))+'px"></i><span>'+esc(L)+'<br>'+esc(nm)+'</span></div>'; }).join('')+'</div><div class="iv-disc-k">Batang tegas = profil dominan.</div></div>'; }
    var sub=bI.filter(function(b){ return /^[A-Z]{2}$/.test(b[0]); }), iIq=kol(tI,/skor|iq/i), iNm=kol(tI,/subtes/i);
    var kartuI='';
    if(sub.length){ kartuI='<div class="iv-card"><h5>Kecerdasan <small>IST, skor IQ per subtes</small></h5><div class="iv-ist">'+sub.map(function(b){ var v=angka(b[iIq>=0?iIq:3]), nm=(iNm>=0?b[iNm]:b[1]).replace(/^.*?\(/,'').replace(/\)\s*$/,'');
        var w=v==null?0:Math.max(2,Math.min(100,(v-60)/80*100));
        return '<div class="iv-ir" title="'+esc(b[0]+' · '+(iNm>=0?b[iNm]:'')+': '+v)+'"><span>'+esc(nm||b[0])+'</span><div class="iv-tr"><i class="'+(v!=null&&v<90?'lo':'')+'" style="width:'+w+'%"></i><em style="left:50%"></em></div><b>'+(v==null?'–':v)+'</b></div>'; }).join('')
        +'</div><div class="iv-note">Garis tengah = 100 (rata-rata). Skala 60–140; batang kuning di bawah 90.</div></div>'; }
    if(kartuD||kartuI) h+='<div class="iv-two">'+kartuD+kartuI+'</div>';
    // PAPI
    var iPs=kol(tP,/skor/i), iPn=kol(tP,/nama/i), papi={};
    bP.forEach(function(b){ if(/^[A-Z]$/.test(b[0])) papi[b[0]]={ nm:iPn>=0?b[iPn]:b[1], v:angka(b[iPs>=0?iPs:2]) }; });
    if(Object.keys(papi).length){ var pakai={};
      h+='<div class="iv-card"><h5>PAPI Kostik <small>20 skala kebutuhan & peran kerja, 1–9</small></h5><div class="iv-papi">'+PAPI_GRUP.map(function(g){ var isi=g[1].split('').filter(function(c){ return papi[c]; });
          isi.forEach(function(c){ pakai[c]=1; }); return isi.length?'<div class="iv-pg">'+esc(g[0])+'</div>'+isi.map(function(c){ return papiBaris(c,papi[c]); }).join(''):''; }).join('')
        +Object.keys(papi).filter(function(c){ return !pakai[c]; }).map(function(c){ return papiBaris(c,papi[c]); }).join('')+'</div></div>'; }
    return '<div class="iv">'+h+'</div>';
  }
  function papiBaris(c, x){ var s='', v=x.v||0; for(var i=1;i<=9;i++) s+='<i class="'+(i<=v?'on':'')+'"></i>';
    return '<div class="iv-pr" title="'+esc(c+' · '+x.nm+': '+v+'/9')+'"><code>'+esc(c)+'</code><span>'+esc(x.nm)+'</span><div class="iv-dots">'+s+'</div><b>'+(x.v==null?'–':v)+'</b></div>'; }

  function rinci(p){
    pasangCss();
    var h=(p.ringkasan||[]).map(function(x){ return '<div style="margin-bottom:12px"><b style="font-size:12.5px;letter-spacing:.03em">'+esc(x.tes)+'</b><p style="margin:4px 0 0;line-height:1.5">'+esc(x.hasil)+'</p></div>'; }).join('');
    h+=(p.tabel||[]).map(function(t){ return '<h5 style="margin:16px 0 6px;font-size:13px">'+esc(t.judul)+'</h5><div style="overflow-x:auto;border:1px solid var(--line);border-radius:10px"><table style="width:100%;border-collapse:collapse;font-size:12.5px;min-width:520px"><thead><tr>'
      +t.kolom.map(function(k){ return '<th style="text-align:left;padding:7px 9px;background:var(--bg,#f6f8fb);font-weight:600;color:var(--sub)">'+esc(k)+'</th>'; }).join('')+'</tr></thead><tbody>'
      +(t.baris||[]).map(function(b){ return '<tr>'+(b.v||b||[]).map(function(x){ return '<td style="padding:7px 9px;border-top:1px solid var(--line);vertical-align:top;line-height:1.45">'+esc(x)+'</td>'; }).join('')+'</tr>'; }).join('')+'</tbody></table></div>'; }).join('');
    var blok=function(j,t){ return t?'<div style="margin-top:16px"><b>'+esc(j)+'</b><p style="margin:4px 0 0;line-height:1.5;white-space:pre-line">'+esc(t)+'</p></div>':''; };
    return h+blok('Kekuatan utama',p.kekuatan)+blok('Area pengembangan',p.pengembangan);
  }

  // ---- Psikotes dari laporan Google Doc (narasi, tanpa tabel skor): kartu utama + ringkasan per tes berwarna ----
  var NEG=/kurang|rendah|belum|perlu|lambat|menurun|kesulitan|lemah|tidak terlalu|relatif rendah|cenderung ragu/i, POS=/baik|tinggi|menonjol|kuat|mampu|stabil|teliti|terorganisasi|di atas rata/i;
  function kalimat(t){ return String(t||'').replace(/\s+/g,' ').split(/(?<=[.!?])\s+/).filter(Boolean); }
  function pendek(t){ var k=kalimat(t)[0]||''; k=k.replace(/^(hasil\s+)?[A-Z ]{2,}\s+menunjukkan(\s+bahwa)?\s+(kandidat\s+)?/i,'').replace(/^kandidat\s+/i,''); k=k.charAt(0).toUpperCase()+k.slice(1); return k.length>170?k.slice(0,167).replace(/\s\S*$/,'')+'…':k; }
  function nadaTes(t){ var pos=0, neg=0;
    kalimat(t).forEach(function(k,ix){ var w=ix===0?2:1;   // kalimat pertama = kesimpulan tes, bobot ganda
      k.split(/\b(?:namun|tetapi|akan tetapi|sedangkan)\b/i).forEach(function(b){ var n=NEG.test(b)&&!/tidak\s+(menunjukkan\s+)?(penurunan|kesulitan)/i.test(b); if(n) neg+=w; else if(POS.test(b)) pos+=w; }); });
    return !neg&&!pos?['mid','']:neg&&!pos?['warn','perlu perhatian']:pos&&!neg?['ok','kekuatan']:neg>pos?['warn','lebih banyak catatan']:neg===pos?['mid','campuran']:['ok','lebih banyak kekuatan']; }
  function psikotes(p, hrd){
    pasangCss(); var T=p.tes||[], cari=function(re){ return T.filter(function(x){ return re.test(x.judul); })[0]; }, h='', tiles=[];
    var semua=T.map(function(x){ return x.gambaran; }).join(' ');
    var kep=p.tipeKepribadian||((semua.match(/tipe kepribadian\s*:?\s*([A-Za-z][\w\s()-]{2,40}?)[.,]/i)||[])[1]||'');
    if(kep) tiles.push('<div class="iv-tile"><span>Tipe kepribadian</span><b>'+esc(kep.replace(/\.$/,''))+'</b></div>');
    var ist=cari(/IST|INTELLIGENZ/i), iqm=ist&&String(ist.gambaran).match(/IQ\s*(\d{2,3})\s*(?:\(([^)]+)\))?/i);
    if(iqm){ var iq=+iqm[1]; tiles.push('<div class="iv-tile"><span>IQ total (IST)</span><b class="big">'+iq+'</b><small>'+esc(iqm[2]||'')+'</small><div class="iv-gauge" title="Skala 60–140, garis tengah = 100"><em></em><i style="left:'+Math.max(0,Math.min(100,(iq-60)/80*100))+'%"></i></div></div>'); }
    var dTeks=p.tipeDisc||((cari(/DISC/i)||{}).gambaran||''), dHuruf=[], NAMA={D:'Dominance',I:'Influence',S:'Steadiness',C:'Compliance'};
    String(dTeks).replace(/\(([DISC])\)/g,function(m,x){ if(dHuruf.indexOf(x)<0) dHuruf.push(x); return m; });
    if(!dHuruf.length) String(dTeks).replace(/\b(Dominance|Influence|Steadiness|Compliance|Conscientiousness)\b/gi,function(m){ var x=m.charAt(0).toUpperCase(); if(dHuruf.indexOf(x)<0) dHuruf.push(x); return m; });
    if(dHuruf.length) tiles.push('<div class="iv-tile"><span>Profil DISC</span><b class="big">'+esc(dHuruf.join(' · '))+'</b><small>'+esc(dHuruf.map(function(x){ return NAMA[x]; }).join(' & '))+'</small></div>');
    var kr=cari(/KRAEPELIN/i), km=kr&&String(kr.gambaran).match(/kategori\s+((?:sangat\s+|kurang\s+)?[a-z]+(?:\s+sekali)?)/i);
    if(km) tiles.push('<div class="iv-tile"><span>Ritme kerja (Kraepelin)</span><b>'+esc(km[1].charAt(0).toUpperCase()+km[1].slice(1))+'</b><small>kecepatan & ritme</small></div>');
    if(hrd&&(p.rekomendasi||[]).length){ var rk=p.rekomendasi[0], v=String(rk.nilai||''), tn=/tidak/i.test(v)?'var(--bad)':/pertimbang|catatan/i.test(v)?'var(--warn)':'var(--ok)';
      tiles.push('<div class="iv-tile"><span>Rekomendasi '+esc(String(rk.judul||'').toLowerCase())+'</span><b style="color:'+tn+';font-size:17px">'+esc(v.charAt(0)+v.slice(1).toLowerCase())+'</b><small>hanya terlihat HRD</small></div>'); }
    if(tiles.length) h+='<div class="iv-hero" style="grid-template-columns:repeat(auto-fit,minmax(132px,1fr))">'+tiles.join('')+'</div>';
    // kesimpulan → kekuatan & pengembangan (paragraf "Di sisi lain/Namun" = pengembangan)
    var par=String(p.kesimpulan||'').split(/\n+/).map(function(x){ return x.trim(); }).filter(Boolean), K=[], P=[];
    par.forEach(function(x,i){ if(i===0&&par.length>2) return; (/^(di sisi lain|namun|meski|akan tetapi)/i.test(x)||(/perlu/i.test(x)&&!/kekuatan/i.test(x))?P:K).push(x); });
    var poinDari=function(arr){ var out=[]; arr.forEach(function(x){ kalimat(x).forEach(function(k){ if(out.length<4) out.push(k.replace(/^(di sisi lain|namun),?\s*/i,'').replace(/^./,function(c){ return c.toUpperCase(); })); }); }); return out; };
    var pk=poinDari(K), pp=poinDari(P);
    if(pk.length||pp.length) h+='<div class="iv-two">'+(pk.length?'<div class="iv-card"><h5>Kekuatan</h5><ul class="iv-list">'+pk.map(function(x){ return '<li>'+esc(x)+'</li>'; }).join('')+'</ul></div>':'')
      +(pp.length?'<div class="iv-card"><h5>Perlu dikembangkan</h5><ul class="iv-list dev">'+pp.map(function(x){ return '<li>'+esc(x)+'</li>'; }).join('')+'</ul></div>':'')+'</div>';
    if(T.length) h+='<div class="iv-card"><h5>Ringkasan per tes</h5><div class="iv-tes">'+T.map(function(x){ var n=nadaTes(x.gambaran);
        return '<div class="iv-tc '+n[0]+'"><div><b>'+esc(x.judul)+'</b>'+(n[1]?'<span class="iv-tag '+n[0]+'">'+esc(n[1])+'</span>':'')+'</div><p>'+esc(pendek(x.gambaran))+'</p></div>'; }).join('')+'</div></div>';
    return '<div class="iv">'+h+'</div>';
  }
  CSS += '.iv-tes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}'
    + '.iv-tc{border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:10px;padding:10px 12px;min-width:0}'
    + '.iv-tc.ok{border-left-color:var(--ok)}.iv-tc.warn{border-left-color:var(--warn)}'
    + '.iv-tc>div{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}'
    + '.iv-tc b{font-size:12.5px;letter-spacing:.03em;color:var(--ink)}'
    + '.iv-tc p{margin:6px 0 0;font-size:13px;line-height:1.45;color:var(--ink-2,var(--ink))}'
    + '.iv-tag{font-size:11px;font-weight:600;padding:2px 8px;border-radius:99px;background:var(--accent-soft);color:var(--accent)}'
    + '.iv-tag.ok{background:var(--ok-soft);color:var(--ok)}.iv-tag.warn{background:var(--warn-soft);color:var(--warn)}'
    + '@media(max-width:640px){.iv-tes{grid-template-columns:1fr}.iv-hero{grid-template-columns:repeat(2,minmax(0,1fr))!important}}';
  window.IdpVisual={ ringkas:ringkas, rinci:rinci, psikotes:psikotes };
})();
