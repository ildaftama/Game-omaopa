'use strict';
(()=>{
// Nama tampil outlet yang diganti owner (2026-11-19): UNS -> Jebres supaya tidak tertukar dengan UMS.
// Diterapkan ke data nama sebelum render pertama, jadi semua halaman memakai nama baru.
for(const [id,nm] of Object.entries({uns:'Jebres'})){const oi=window.OUTLET_INTELLIGENCE?.outlets?.[id];if(oi)oi.name=nm;const od=window.OUTLET_DATA?.outlets?.find(o=>o.id===id);if(od)od.name=nm;}
const $=s=>document.querySelector(s),data=window.OUTLET_INTELLIGENCE,analysis=window.ANALYSIS_DATA,nav=window.ForecastNavigation;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct=n=>n==null?'—':(n>0?'+':'')+n.toLocaleString('id-ID',{maximumFractionDigits:1})+'%';
const decimal=n=>n==null?'—':n.toLocaleString('id-ID',{maximumFractionDigits:1})+'%';
const date=s=>new Date(s+'T12:00:00+07:00').toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'});
const list=Object.entries(data.outlets).filter(([id,o])=>o.hasProfile).sort((a,b)=>a[1].name.localeCompare(b[1].name));
let selected='nusa-indah',focus='dashboard',period='3',lastOutlet='nusa-indah';try{const saved=localStorage.getItem('forecast-outlet');if(saved==='__all__'||list.some(([id])=>id===saved))selected=saved;}catch{}
// Kembali ke tab & posisi scroll yang sama setelah muat ulang otomatis.
let restore=null;try{const r=JSON.parse(sessionStorage.getItem('forecast-restore')||'null');sessionStorage.removeItem('forecast-restore');if(r&&Date.now()-r.at<180000)restore=r;}catch{}
if(restore?.focus&&document.querySelector(`[data-focus="${restore.focus}"]`))focus=restore.focus;
if(restore?.scroll){let tries=0;const go=()=>{if(document.documentElement.scrollHeight>=restore.scroll+innerHeight*.5&&document.querySelector('#workspace-content')?.children.length){scrollTo(0,restore.scroll);if(++tries<3)setTimeout(go,700);}else if(++tries<30)setTimeout(go,400);};setTimeout(go,400);}
window.ForecastFocus=()=>focus;
const outlet=()=>data.outlets[selected==='__all__'?lastOutlet:selected],periodData=()=>analysis.periods[period];
const events=()=>periodData().events.filter(e=>e.outletIds.includes(selected)&&e.scope!=='agenda-wilayah');
const patterns=()=>periodData().patterns.filter(g=>g.id===selected);
const button=(label,to)=>`<button class="text-button" data-go="${to}">${label} →</button>`;
const empty=text=>`<div class="workspace-empty">${esc(text)}</div>`;
function accuracySummary(outletId){
 const cloud=window.ForecastPlanCloud;if(!cloud||!['ready','readonly'].includes(cloud.state))return null;
 const panels=window.PcsPanels.data();if(!panels.sales||!panels.orders)return null;
 const to=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Jakarta'}),from=window.ForecastPlanner.shift(to,-56);
 cloud.watch?.(from,to);
 const comparisons=cloud.records.filter(r=>r.outlet===outletId&&r.date>=from&&r.date<=to).map(r=>window.ForecastPlanner.compare(r,panels.sales,panels.orders)),valid=comparisons.filter(c=>c.eligible&&c.complete),actual=valid.reduce((s,c)=>s+c.actual,0);
 return {count:valid.length,error:valid.length&&actual?valid.reduce((s,c)=>s+c.absolute,0)/actual*100:null};
}
function eventConclusion(){const strong=patterns().find(g=>g.level==='repeated');if(strong)return{title:`${strong.title}: pola kenaikan berulang`,body:`Naik pada ${strong.positive} dari ${strong.count} kegiatan. Median ${pct(strong.medianChange)} dibanding hari sejenis.`,action:'Siapkan opsi kiriman tambahan saat wisuda; jangan langsung menaikkan stok sebesar persentase historis.',kind:'Pola berulang'};if(events().length)return {title:'Kegiatan belum menjadi patokan stok',body:selected==='nusa-indah'?'Hasil UPN dan UII berbeda. Kegiatan kampus belum memberi kenaikan yang konsisten.':`${events().length} kegiatan dapat dibandingkan. Pengamatan belum cukup untuk pola yang stabil.`,action:'Gunakan kegiatan sebagai pengingat untuk memantau penjualan, lalu tentukan tambahan dari penjualan aktual.',kind:'Indikasi awal'};return{title:'Hubungan kegiatan belum terukur',body:'Belum ada kegiatan dengan pembanding yang cukup untuk outlet ini.',action:'Gunakan produk utama dan pola kunjungan sebagai titik awal; cek penjualan sebelum kiriman tambahan.',kind:'Data terbatas'};}
function summary(){if(selected==='__all__')return `<div class="focus-intro"><h2>Ringkasan semua outlet</h2></div><div class="quick-cards"><article><span class="micro-label">OUTLET AKTIF</span><h3>${list.length}</h3>${button('Lihat forecast','forecast')}</article><article><span class="micro-label">PRODUK TERLARIS</span><h3>${esc(window.NETWORK_PRODUCTS?.products[0]?.name||'Belum ada')}</h3>${button('Lihat produk','products')}</article><article><span class="micro-label">PESANAN HARIAN</span><h3>Per outlet & produk</h3>${button('Lihat pesanan','orders')}</article></div>`;const o=outlet(),top=o.products[0],profit=o.products.find(p=>p.profitRank===1),c=eventConclusion(),acc=accuracySummary(selected),catKampus=window.OutletResearchNotes?.category(selected)==='kampus';return `<div class="focus-intro"><h2>Yang perlu diketahui tim</h2><span>Profil outlet · produk September 2026</span></div><div class="outlet-brief"><div><span class="micro-label">KEKUATAN OUTLET</span><h2>${esc(o.strength||'Profil belum tersedia')}</h2><p>${esc(o.customers||'Pelanggan utama belum tercatat.')} · Catatan tim lapangan</p></div><div class="brief-action"><span class="micro-label">ARAH FORECAST</span><p>${top?`Jaga ketersediaan <b>${esc(top.name)}</b>. `:''}${esc(c.action)}</p></div></div><div class="quick-cards"><article><span class="micro-label">PENGGERAK PENJUALAN</span><h3>${esc(top?.name||o.observedBest||'Belum tersedia')}</h3><p>${top?`${decimal(top.salesShare)} dari penjualan produk utama yang tercatat.`:'Berdasarkan catatan tim outlet.'}</p>${button('Lihat produk','products')}</article><article><span class="micro-label">PENGUAT LABA</span><h3>${esc(profit?.name||'Belum tersedia')}</h3><p>Kontribusi setelah HPP dan waste.</p>${button('Bandingkan laba','products')}</article><article><span class="micro-label">KEGIATAN & OMZET</span><h3>${esc(c.title)}</h3><p>${esc(c.body)}</p>${button('Lihat buktinya','events')}</article><article><span class="micro-label">AKURASI FORECAST</span><h3>${acc===null?'Belum tersambung':acc.error===null?'Belum cukup rencana':decimal(acc.error)}</h3><p>${acc?.count?`Error WAPE dari ${acc.count} rencana, 56 hari terakhir. `:'Simpan rencana forecast untuk outlet ini agar akurasi dapat dihitung. '}${catKampus?'Outlet berbasis kampus historis lebih sulit diprediksi — jadwal akademik membuat pola mingguan berubah-ubah.':''}</p>${button('Lihat forecast','forecast')}</article></div><div class="work-focus"><div class="focus-intro"><h2>Fokus kerja berikutnya</h2><span>Saran untuk diuji tim</span></div><div class="action-line"><span>01</span><div><b>Stok mengikuti penjualan aktual</b><p>${top?`Pantau ${esc(top.name)} sebelum menambah kiriman. `:''}${window.WASTE_ESB_SUMMARY?.outlets[selected]?.percent!=null?`Waste kue ESB September ${decimal(window.WASTE_ESB_SUMMARY.outlets[selected].percent)} dari Net Sales LK.`:o.monthly?.wastePercent!=null?`Waste rekap September ${decimal(o.monthly.wastePercent)} dari omzet.`:''}</p></div></div><div class="action-line"><span>02</span><div><b>${esc(o.actions[0]?.finding||'Perkuat pengalaman pelanggan')}</b><p>${esc(o.actions[0]?.action||'Periksa kebutuhan pelanggan dan kesiapan display sebelum jam ramai.')}</p></div></div></div><p class="workspace-note">Lihat tab Forecast untuk dasar penjualan harian dan evaluasi prediksi. Keputusan kiriman tetap ditinjau tim.</p>`;}
function products(){const o=selected==='__all__'?window.NETWORK_PRODUCTS:outlet(),profit=o.products.filter(p=>p.profitRank!==null).sort((a,b)=>a.profitRank-b.profitRank);return `<div class="focus-intro"><h2>Produk terlaris & laba</h2><span>September 2026${selected==='__all__'?' · gabungan 28 outlet':''}</span></div><div class="product-comparison"><article class="workspace-card"><span class="micro-label">PENJUALAN TERTINGGI</span><h3>Penggerak omzet</h3><p class="workspace-note">Berdasarkan nilai penjualan.</p>${o.products.length?o.products.slice(0,3).map(p=>`<div class="product-line"><span class="rank">${p.salesRank}</span><div><b>${esc(p.name)}</b><div class="share-track"><span style="width:${p.salesShare}%"></span></div></div><strong>${decimal(p.salesShare)}</strong></div>`).join(''):empty('Penjualan produk belum tersedia.')}<p class="workspace-note">Porsi dihitung dari produk utama yang tercatat.</p></article><article class="workspace-card"><span class="micro-label">LABA PRODUK</span><h3>Kontribusi setelah biaya produk</h3><p class="workspace-note">Penjualan − HPP − waste tercatat. Belum termasuk biaya operasional outlet.</p>${profit.slice(0,3).map(p=>`<div class="product-line"><span class="rank">${p.profitRank}</span><div><b>${esc(p.name)}</b><small>${p.positiveProfit?'Kontribusi positif':'Kontribusi tidak positif'}</small></div><span class="muted-label">#${p.salesRank} penjualan</span></div>`).join('')||empty('Perhitungan laba belum tersedia.')}<p class="workspace-note"></p></article></div><div class="workspace-card compact-card"><h3>Artinya untuk forecast</h3><p>${o.products[0]?`Utamakan ketersediaan ${esc(o.products[0].name)} sebagai penggerak penjualan. `:''}${profit[0]&&profit[0].name!==o.products[0]?.name?`${esc(profit[0].name)} dapat menjadi prioritas penawaran karena kontribusi labanya lebih tinggi. `:''}Peringkat laba tidak menentukan jumlah stok; periksa waste dan penjualan hari berjalan sebelum menambah kiriman.</p></div><details class="workspace-details"><summary>Lihat semua produk & catatan tim</summary><div class="table-wrap"><table class="snapshot-table"><thead><tr><th>Produk</th><th>Porsi penjualan</th><th>Peringkat laba</th></tr></thead><tbody>${o.products.map(p=>`<tr><td>${esc(p.name)}</td><td>${decimal(p.salesShare)}</td><td>${p.profitRank??'—'}</td></tr>`).join('')}</tbody></table></div><p>Terlaris menurut tim: ${esc(o.observedBest||'Belum tercatat')}. Ini catatan lapangan dengan tanggal observasi yang belum dicantumkan, sehingga dapat berbeda dari urutan penjualan September.</p></details>`;}
function eventView(){const o=outlet(),p=periodData(),c=eventConclusion(),es=events();const future=window.INSIGHT_DATA.events.filter(e=>e.end>=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Jakarta'})&&(e.outletHints?.includes(o.name)||e.outletHint===o.name||e.outletId===selected)).sort((a,b)=>a.start.localeCompare(b.start));return `<div class="focus-intro"><div><h2>Kegiatan yang berkaitan dengan omzet</h2><p class="workspace-note">${date(p.from)} – ${date(p.to)}</p></div><label class="period-picker">Periode<select id="focus-period" aria-label="Periode kegiatan">${['3','2','1'].map(n=>`<option value="${n}" ${period===n?'selected':''}>${n} bulan data</option>`).join('')}</select></label></div><article class="workspace-card event-conclusion"><span class="micro-label">${esc(c.kind)}</span><h3>${esc(c.title)}</h3><p>${esc(c.body)}</p><small>Kenaikan pada tanggal acara belum membuktikan acara sebagai penyebab tunggal.</small></article><div class="event-evidence-list">${es.length?es.map(e=>{const r=e.results.find(x=>x.id===selected);return `<details class="event-evidence"><summary><span><b>${esc(e.title)}</b><small>${date(e.start)}${e.end!==e.start?' – '+date(e.end):''}</small></span><span class="event-change">${pct(r.changePercent)}</span><span class="expand-symbol">+</span></summary><div class="event-evidence-body"><p>${esc(e.venue)}</p><p>${r.controlDays} hari pembanding · median pembanding: ${pct(r.medianBaselineChange)}.</p><p>Pembanding: ${r.comparisonDates.map(date).join(', ')}.</p>${r.overlaps.length?`<p>Agenda bersamaan: ${esc(r.overlaps.join(', '))}.</p>`:''}${e.note?`<p>${esc(e.note)}</p>`:''}<a href="${esc(e.source)}" target="_blank" rel="noopener">${esc(e.sourceName)} ↗</a></div></details>`;}).join(''):empty('Belum ada kegiatan khusus outlet yang dapat dibandingkan.')}</div><details class="workspace-details"><summary>Yang akan datang · ${future.length} kegiatan terkait</summary>${future.map(e=>`<div class="upcoming-line"><b>${esc(e.title)}</b><span>${date(e.start)}</span><p>${esc(e.venue)}</p><a href="${esc(e.source)}" target="_blank" rel="noopener">Sumber jadwal ↗</a></div>`).join('')||'<p>Belum ada jadwal khusus outlet yang terverifikasi.</p>'}</details><details class="workspace-details"><summary>Cara membaca perbandingan</summary><p>Setiap tanggal acara dibandingkan dengan hari sejenis dalam empat minggu sebelumnya, minimal dua pembanding. Agenda terkait dikeluarkan dari pembanding. Pola berulang membutuhkan minimal tiga kegiatan sejenis, seluruhnya positif dengan rata-rata maupun median pembanding, tanpa agenda bersamaan yang tercatat. Promo, libur dan stok belum dikendalikan.</p></details>`;}
function swotView(){const o=outlet();return `<div class="focus-intro"><h2>Kekuatan & peluang outlet</h2><span>Catatan tim lapangan</span></div><div class="swot-grid">${[['Kekuatan',o.strength,'Yang sudah bekerja baik'],['Perlu diperbaiki',o.weakness,'Hambatan dari dalam outlet'],['Peluang',o.opportunity,'Yang dapat dikembangkan'],['Tantangan',o.threat,'Yang perlu diantisipasi']].map(([a,b,c])=>`<article class="workspace-card"><span class="micro-label">${c}</span><h3>${a}</h3><p>${esc(b||'Belum tercatat')}</p></article>`).join('')}</div><details class="workspace-details"><summary>Prioritas tindakan dari tim · ${o.actions.length} poin</summary>${o.actions.map(a=>`<div class="upcoming-line"><b>${esc(a.finding)}</b><p>${esc(a.action)}</p><small>${esc(a.team)}</small></div>`).join('')}</details><p class="workspace-note">SWOT menggambarkan pengamatan tim. Dampaknya terhadap omzet belum diuji secara terpisah.</p>`;}
function areaView(){const o=outlet();return `<div class="focus-intro"><h2>Kenali lingkungan pelanggan</h2><span>${esc(o.name)}</span></div><div class="swot-grid"><article class="workspace-card"><span class="micro-label">PELANGGAN & KEBUTUHAN</span><h3>${esc(o.customers||'Belum tercatat')}</h3><p>${esc(o.purpose||'')}</p><small>Profil pelanggan menurut tim, bukan komposisi penduduk.</small></article><article class="workspace-card"><span class="micro-label">WAKTU POTENSIAL</span><h3>Kunjungan & aktivitas sekitar</h3><p>${esc(o.peak||'Belum tercatat')}</p><small>Catatan lapangan; belum merupakan hitungan kendaraan per jam.</small></article></div><details class="workspace-details"><summary>Kampus, permukiman & potensi kerja sama</summary><p><b>Pendidikan:</b> ${esc(selected==='nusa-indah'?'UII, UPN Veteran Yogyakarta dan AMIKOM (konfirmasi pemilik)':o.environment?.campus||'Belum tercatat')}</p><p><b>Permukiman:</b> ${esc(o.environment?.housing||'Belum tercatat')}</p><p><b>Kerja sama:</b> ${esc(o.environment?.partnership||'Belum tercatat')}</p></details><div class="area-links"><button data-open="map">Peta & penduduk →</button><button data-open="traffic">Data lalu lintas →</button><button data-open="agenda">Kalender wilayah →</button></div><p class="workspace-note">Data lalu lintas lama belum dapat menjelaskan omzet 2026 atau menetapkan batas minimum relokasi.</p>`;}
function render(){const o=outlet(),primary=focus==='forecast'||focus==='dashboard'||focus==='wastelost'||focus==='stock'||focus==='office'||focus==='perf'||focus==='calendar'||focus==='notes'||focus==='recap'||focus==='settings'||focus==='guide';{const tt=focus==='dashboard'?'Dashboard':focus==='wastelost'?'Waste & Lost Sales':focus==='stock'?'Stok & Transfer':focus==='office'?'Kantor Agen AI':focus==='perf'?'Performa Forecaster':focus==='calendar'?'Kalender Event':focus==='notes'?'Catatan':focus==='recap'?'Rekap Harian':focus==='guide'?'Update Metode Forecast':focus==='forecast'?'Forecast':focus==='settings'?'Pengaturan':focus==='access'?'Akses tim':selected==='__all__'?'Semua outlet':o.name;if($('#workspace-title').textContent!==tt)$('#workspace-title').textContent=tt;}$('#support-navigation').hidden=primary;$('#support-open').classList.toggle('active',!primary);$('#support-open').setAttribute('aria-pressed',String(!primary));if(!primary)$('#support-view').value=focus;document.querySelectorAll('[data-focus]').forEach(b=>{b.classList.toggle('active',b.dataset.focus===focus);b.setAttribute('aria-pressed',String(b.dataset.focus===focus));});const html=({summary,blind:()=>window.PcsStudyPanel.render('blind'),projection:()=>window.PcsStudyPanel.render('projection'),forecast:()=>window.ForecastWorkspace.render(selected),guide:()=>window.ForecastAreas?.render?.()||'',reference:()=>window.ForecastReferenceWorkspace.render(selected),products,pcs:()=>window.PcsPanels.render(selected),orders:()=>window.PcsPanels.orders(selected),history:()=>window.DataPanels.history(selected),sources:()=>window.ForecastSettings.render(),settings:()=>window.ForecastSettings.render(),access:()=>window.ForecastWorkspace.access(),events:eventView,swot:swotView,area:areaView,dashboard:()=>window.ForecastDashboard.render(selected),office:()=>window.ForecastOffice.render(),perf:()=>'<div class="focus-intro"><h2>Performa Forecaster</h2><span>Akurasi rencana per penyusun</span></div>'+window.ForecastForecasterPerf.render(),wastelost:()=>window.ForecastWasteLost.render(selected),calendar:()=>window.ForecastCalendar?.render?.(selected)||'<div class="workspace-empty">Kalender sedang dimuat…</div>',stock:()=>window.ForecastStock?.render?.(selected)||'',notes:()=>window.ForecastMasterNotes?.render?.()||'',recap:()=>window.ForecastDailyRecap?.render?.()||'<div class="workspace-empty">Rekap harian sedang dimuat…</div>'}[focus])();$('#workspace-back').hidden=true;nav.setView('analysis');
 // Anti kedip (owner 2026-11-10): saat halaman dibuka, data & akun tersambung bertahap dan masing-
 // masing memicu render. Kalau isinya SAMA PERSIS dengan yang sudah tampil, DOM tidak diganti sama
 // sekali (tidak ada kedip, gulir & fokus tetap).
 if(html===lastHTML&&focus===lastFocus)return;const same=focus===lastFocus;lastHTML=html;lastFocus=focus;
 // Anti kedip 2 (owner 2026-11-12): setiap klik dulu membuang SELURUH isi lalu menggambar ulang
 // (layar berkedip, gambar/peta dimuat ulang). Sekarang isi baru dicocokkan ke DOM yang ada dan
 // hanya bagian yang berubah yang diganti. Ganti menu = tetap ganti total.
 if(same)morph($('#workspace-content'),html);else{const wc=$('#workspace-content');wc.innerHTML=html;wc.classList.remove('ws-enter');void wc.offsetWidth;wc.classList.add('ws-enter');}
 window.PcsPanels.mount();window.ForecastWorkspace.mount();window.PcsStudyPanel.mount();window.ForecastDashboard.mount?.();window.ForecastAreas?.mount?.();window.ForecastOffice?.mount?.();guideBadge();window.ForecastFX?.run?.();}
// Render dari event (data/akun/rencana termuat) digabung per frame: beberapa event berurutan dalam
// sekejap = satu render saja, bukan beberapa render berturut-turut yang terlihat berkedip.
let lastHTML='',lastFocus='',queued=0;
// Update Metode Forecast (owner 2026-11-19): WAJIB dibaca sebelum forecast malam ini. Pengingat
// (lencana tab + pita di bawah menu) tampil terus sampai Selasa 24 Nov 2026 pukul 06.00 WIB, lalu hilang
// sendiri. Selama belum dikonfirmasi "sudah membaca" (per perangkat), membuka Forecast memunculkan
// jendela wajib baca dulu.
const METHOD_UNTIL=Date.parse('2026-11-24T06:00:00+07:00'),METHOD_KEY='omaopa-method-read-20261123';let methodReadMem=false;
const methodActive=()=>Date.now()<METHOD_UNTIL;
function methodRead(){if(methodReadMem)return true;try{return localStorage.getItem(METHOD_KEY)==='1';}catch{return false;}}
function goGuide(){focus='guide';document.getElementById('method-gate')?.remove();window.scrollTo({top:0,behavior:'smooth'});render();}
window.ForecastMethodNotice={active:methodActive,read:methodRead,markRead(){methodReadMem=true;try{localStorage.setItem(METHOD_KEY,'1');}catch{}document.getElementById('method-gate')?.remove();guideBadge();}};
function guideBadge(){
 const on=methodActive(),read=methodRead(),b=document.querySelector('[data-focus="guide"] .tab-new');
 if(b){b.hidden=!on;b.textContent=read?'✓ Dibaca':'Wajib baca';b.classList.toggle('done',read);}
 let n=document.getElementById('method-notice');
 if(!on||focus==='guide'){if(n)n.hidden=true;}
 else{
  if(!n){n=document.createElement('div');n.id='method-notice';n.className='method-notice';n.setAttribute('role','status');document.querySelector('.focus-tabs')?.insertAdjacentElement('afterend',n);n.addEventListener('click',e=>{if(e.target.closest('[data-method-open]'))goGuide();});}
  const h=read?`<span class="mn-ic">✓</span><p><b>Anda sudah membaca Update Metode Forecast.</b> Pengingat ini tampil sampai Selasa, 24 November pagi.</p><button type="button" class="button quiet" data-method-open>Baca lagi</button>`:`<span class="mn-ic">📣</span><p><b>Metode forecast diperbarui — wajib dibaca sebelum membuat forecast malam ini.</b> Potongan 85% Anggota dihentikan, Temanggung kini Stand Alone.</p><button type="button" class="button primary" data-method-open>Baca sekarang →</button>`;
  n.hidden=false;n.classList.toggle('done',read);if(n.dataset.sig!==h){n.dataset.sig=h;n.innerHTML=h;}
 }
 // Gerbang: Forecast dibuka sebelum membaca -> jendela wajib baca (tidak bisa dilewati).
 let g=document.getElementById('method-gate');
 if(focus==='forecast'&&on&&!read){
  if(!g){g=document.createElement('div');g.id='method-gate';g.className='method-gate';g.innerHTML=`<div class="method-gate-card" role="dialog" aria-modal="true" aria-labelledby="mg-t"><span class="mn-big">📣</span><span class="micro-label">WAJIB DIBACA</span><h3 id="mg-t">Ada update metode forecast</h3><p>Potongan 85% untuk <b>Anggota</b> sudah dihentikan, jadi kiriman kembali sesuai saran. <b>Area</b> dan <b>Center</b> tetap dipakai sebagai rujukan transfer, dan <b>Temanggung</b> kini Stand Alone. Baca dulu perubahannya sebelum membuat forecast.</p><div class="method-gate-b"><button type="button" class="button primary" data-mg-read>Baca Update Metode Forecast</button><button type="button" class="button quiet" data-mg-back>Kembali ke Dashboard</button></div></div>`;
   document.body.appendChild(g);
   g.addEventListener('click',e=>{if(e.target.closest('[data-mg-read]'))goGuide();else if(e.target.closest('[data-mg-back]')){focus='dashboard';g.remove();render();}});
   setTimeout(()=>g.querySelector('[data-mg-read]')?.focus(),50);}
 }else if(g)g.remove();
}
function morph(root,html){const t=document.createElement('template');t.innerHTML=html;t.content.querySelectorAll('dialog').forEach(d=>{d.__src=d.outerHTML;});morphChildren(root,t.content);}
function morphChildren(cur,next){
 const a=[...cur.childNodes],b=[...next.childNodes];
 for(let i=0;i<b.length;i++){const n=b[i],o=a[i];if(!o){cur.appendChild(n);continue;}morphNode(o,n);}
 for(let i=b.length;i<a.length;i++)a[i].remove();
}
function morphNode(o,n){
 if(o.nodeType!==n.nodeType||o.nodeName!==n.nodeName||(o.nodeType===1&&o.id!==n.id)){o.replaceWith(n);return;}
 if(o.nodeType!==1){if(o.nodeValue!==n.nodeValue)o.nodeValue=n.nodeValue;return;}
 // Peta Leaflet: isinya dikelola pustaka peta, jangan disentuh.
 if(o.classList.contains('leaflet-container'))return;
 // Dialog: diganti utuh hanya kalau markupnya berubah (dialog modal yang sedang terbuka tetap).
 if(o.nodeName==='DIALOG'){if(o.__src!==n.__src)o.replaceWith(n);return;}
 for(const at of [...o.attributes])if(!n.hasAttribute(at.name))o.removeAttribute(at.name);
 for(const at of [...n.attributes])if(o.getAttribute(at.name)!==at.value)o.setAttribute(at.name,at.value);
 const tag=o.nodeName;
 if(tag==='TEXTAREA'){if(o!==document.activeElement&&o.value!==n.value)o.value=n.value;return;}
 morphChildren(o,n);
 if(tag==='INPUT'){if(o.type==='checkbox'||o.type==='radio'){if(o.checked!==n.hasAttribute('checked'))o.checked=n.hasAttribute('checked');}else if(o!==document.activeElement&&o.value!==(n.getAttribute('value')??''))o.value=n.getAttribute('value')??'';}
 else if(tag==='SELECT'){const sel=[...n.options].find(x=>x.hasAttribute('selected'));const v=sel?sel.value:n.options[0]?.value;if(v!=null&&o.value!==v)o.value=v;}
}
function schedule(){if(queued)return;queued=requestAnimationFrame(()=>{queued=0;render();});}
function sync(){const o=outlet();nav.selectOutlet(selected);$('#traffic-outlet').value=selected;$('#traffic-outlet').dispatchEvent(new Event('change'));$('#event-outlet').value=selected;$('#event-outlet').dispatchEvent(new Event('change'));$('#traffic-analysis').innerHTML=`<h3>${esc(o.name)} · lalu lintas</h3><p class="workspace-note">Bandingkan titik, tahun dan satuan pengukuran sebelum mengambil keputusan lokasi.</p>`;}
$('#workspace-outlet').innerHTML='<option value="__all__">Semua outlet</option>'+list.map(([id,o])=>`<option value="${esc(id)}">${esc(o.name)}</option>`).join('');$('#workspace-outlet').value=selected;
$('#workspace-outlet').addEventListener('change',e=>{
 // Kegiatan/SWOT/Sekitar outlet butuh satu outlet spesifik -- tidak ada versi "Semua outlet".
 // Sebelumnya memilih "Semua outlet" di sini malah memindahkan fokus ke tab Forecast (terasa
 // seperti "pindah tab" tiba-tiba). Sekarang pilihan outlet dikembalikan saja, tab tidak
 // berubah, supaya tetap di tampilan yang sedang dibuka.
 if(e.target.value==='__all__'&&['events','swot','area'].includes(focus)){e.target.value=selected;return;}
 selected=e.target.value;
 if(selected==='__all__'){try{localStorage.setItem('forecast-outlet',selected);}catch{}render();return;}
 lastOutlet=selected;try{localStorage.setItem('forecast-outlet',selected);}catch{}sync();render();
});
document.querySelectorAll('[data-focus]').forEach(b=>b.addEventListener('click',()=>{focus=b.dataset.focus;if(selected==='__all__'&&!['summary','forecast','products','pcs','orders','history','sources','settings','reference','access','blind','projection','dashboard','wastelost','stock','office','perf','guide','calendar','notes','recap'].includes(focus)){selected=lastOutlet;$('#workspace-outlet').value=selected;sync();}render();}));
$('#workspace-content').addEventListener('click',e=>{const st=window.ForecastSettings.click(e);if(st==='render'){render();return;}if(st&&st.support){openSupport(st.support);return;}if(window.PcsPanels.click(e)){render();return;}if(window.SourceSettings.click(e))return;if(window.DataPanels.click(e)){render();return;}if(window.ForecastDashboard.click?.(e)){render();return;}if((focus==='reference'?window.ForecastReferenceWorkspace.click(e):window.ForecastWorkspace.click(e))){const g=e.target.closest('[data-go]');if(g){focus=g.dataset.go;window.scrollTo({top:0});}render();return;}const go=e.target.closest('[data-go]'),open=e.target.closest('[data-open]');if(go){focus=go.dataset.go;render();}if(open){sync();nav.setView(open.dataset.open);$('#workspace-back').hidden=false;}});
$('#workspace-content').addEventListener('input',e=>window.ForecastWorkspace.input(e));
// Feedback forecaster 2026-11-13: angka di kotak isian berubah sendiri saat halaman di-scroll
// (roda mouse di atas kotak angka yang sedang aktif). Kotak dilepas fokusnya dulu, jadi scroll
// hanya menggulir halaman dan angka tidak pernah berubah.
document.addEventListener('wheel',e=>{const a=document.activeElement;if(a&&a.tagName==='INPUT'&&a.type==='number'&&(e.target===a||a.contains(e.target)))a.blur();},{passive:true,capture:true});
$('#workspace-content').addEventListener('keydown',e=>{if(focus==='forecast'&&window.ForecastWorkspace.keydown?.(e))render();});
$('#support-open').addEventListener('click',()=>{focus=$('#support-view').value;if(selected==='__all__'&&['events','swot','area'].includes(focus)){selected=lastOutlet;$('#workspace-outlet').value=selected;sync();}render();});
$('#support-view').addEventListener('change',e=>{focus=e.target.value;if(selected==='__all__'&&['events','swot','area'].includes(focus)){selected=lastOutlet;$('#workspace-outlet').value=selected;sync();}render();});
$('#workspace-content').addEventListener('change',e=>{if((focus==='settings'||focus==='sources')&&window.ForecastSettings.change?.(e)){render();return;}if(window.PcsStudyPanel.change(e)||window.PcsPanels.change(e)||window.DataPanels.change(e)||window.ForecastDashboard.change(e)||(focus==='reference'?window.ForecastReferenceWorkspace.change(e):window.ForecastWorkspace.change(e))){render();return;}if(e.target.id==='focus-period'){period=e.target.value;render();}});
$('#workspace-back').addEventListener('click',()=>{focus='forecast';render();});
if(!window.RADAR_GOOGLE_MAPS_KEY)document.querySelector('.google-traffic-card').hidden=true;
$('#workspace-content').addEventListener('submit',e=>{if(e.target.id==='source-settings-form')window.SourceSettings.submit(e);if(e.target.id==='forecast-settings-form')window.ForecastSettings.submit(e);if(e.target.id==='forecast-plan-form')window.ForecastWorkspace.submit(e);});
$('#workspace-content').addEventListener('mouseover',e=>window.SeasonalityPanel.inspect(e,selected));
$('#workspace-content').addEventListener('focusin',e=>window.SeasonalityPanel.inspect(e,selected));
$('#workspace-content').addEventListener('mouseover',e=>{window.PcsPanels.inspect(e);window.ForecastDashboard.inspect(e);});
$('#workspace-content').addEventListener('focusin',e=>{window.PcsPanels.inspect(e);window.ForecastDashboard.inspect(e);});
// Hover berbasis mouseover tidak pernah terpicu di layar sentuh (tanpa mouse, tidak ada
// "arahkan kursor") -- jari yang menyentuh grafik lewat elementFromPoint() dicek apakah
// kena titik data (data-fd-point/data-pcs-point), lalu dipakaikan logic inspect() yang sama.
// passive:true supaya tidak mengganggu scroll halaman seperti biasa.
function touchInspect(e){
 const t=e.touches?.[0];if(!t)return;
 const el=document.elementFromPoint(t.clientX,t.clientY);if(!el)return;
 const fake={target:el,clientX:t.clientX,clientY:t.clientY};window.PcsPanels.inspect(fake);window.ForecastDashboard.inspect(fake);
}
$('#workspace-content').addEventListener('touchstart',touchInspect,{passive:true});
$('#workspace-content').addEventListener('touchmove',touchInspect,{passive:true});
window.addEventListener('pcs-selection-changed',()=>{if(['pcs','orders'].includes(focus))schedule();});
// Performa forecaster (owner 2026-11-24): tab utama paling kanan, khusus Master, Factory Manager, SPV.
// Owner 2026-12-01: pindah aplikasi Forecast / CS · Pesanan untuk akun yang boleh mengisi pesanan CS.
{const ap=document.getElementById('app-switch');if(ap)ap.hidden=!window.ForecastRolePolicy?.csUser?.(window.ForecastAuth?.role);}
if(!window.ForecastRolePolicy?.auditView?.(window.ForecastAuth?.role)&&!window.ForecastRolePolicy?.forecasterOnly?.(window.ForecastAuth?.role)){const pf=document.querySelector('[data-focus="perf"]');if(pf)pf.hidden=true;}
// Catatan (owner 2026-12-07): tab khusus Master.
{const nt=document.querySelector('[data-focus="notes"]');if(nt)nt.hidden=!window.ForecastRolePolicy?.auditView?.(window.ForecastAuth?.role);window.ForecastMasterNotes?.badge?.();}
window.addEventListener('forecast-perf-render',()=>{if(focus==='perf')schedule();});
window.addEventListener('pcs-data-loaded',()=>{if(['pcs','orders','forecast','dashboard','wastelost','perf','recap'].includes(focus))schedule();});
window.addEventListener('forecast-waste-source',()=>{if(['dashboard','wastelost','perf'].includes(focus)&&!document.activeElement?.matches?.('input,select,textarea'))schedule();});
window.addEventListener('forecast-operations-changed',()=>{if(['forecast','access','dashboard'].includes(focus))schedule();});
window.addEventListener('forecast-plans-changed',()=>{if(focus==='access'||focus==='dashboard'||focus==='perf'||(focus==='forecast'&&window.ForecastWorkspace.cloudChanged()))schedule();});
// Pengaturan tim termuat / diubah rekan (owner 2026-11-24): semua halaman ikut digambar ulang
// supaya produk baru langsung tampil. Pengaturan sendiri diurus forecast-settings.js (draf yang
// sedang diketik tidak ditimpa); kalau sedang mengetik di tabel, tunggu sampai kolom ditinggalkan.
window.addEventListener('forecast-sources-loaded',()=>{
 if(focus==='settings')return;
 const box=$('#workspace-content'),a=document.activeElement;
 if(a&&box.contains(a)&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)){box.addEventListener('focusout',()=>setTimeout(schedule,0),{once:true});return;}
 schedule();
});
$('#sources-open').addEventListener('click',()=>{document.getElementById('source-dialog').close();focus='settings';render();});
// Data pendukung dibuka dari Pengaturan (tab utamanya disembunyikan atas permintaan owner).
function openSupport(view){focus=view;if(selected==='__all__'&&['events','swot','area'].includes(focus)){selected=lastOutlet;$('#workspace-outlet').value=selected;sync();}render();}
window.addEventListener('forecast-settings-render',()=>{if(focus==='settings')schedule();});
window.addEventListener('forecast-settings-changed',()=>{if(['dashboard','settings'].includes(focus))schedule();});
if(selected!=='__all__')sync();{const t=performance.now();render();(window.__loadT||(window.__loadT={})).firstRender=Math.round(performance.now()-t);}
})();
