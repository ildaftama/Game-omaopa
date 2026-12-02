'use strict';
// /rapat (owner 2026-12-02): presentasi manajemen "memanfaatkan data untuk mengambil keputusan".
// Semua angka dihitung DI BROWSER dari data privat yang sudah dimuat sesudah login -- tidak ada angka
// penjualan di repo publik. Hanya Master / Factory Manager / SPV yang bisa membukanya.
window.ForecastRapat=(()=>{
 if(!/[?&]rapat\b/.test(location.search)&&location.hash!=='#rapat')return {};
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const nf=(v,d=0)=>v==null||!Number.isFinite(v)?'—':v.toLocaleString('id-ID',{minimumFractionDigits:d,maximumFractionDigits:d});
 const rp=v=>{if(v==null||!Number.isFinite(v))return '—';const n=Math.abs(v),s=v<0?'−':'';if(n>=1e9)return s+'Rp'+nf(n/1e9,2)+' M';if(n>=1e6)return s+'Rp'+nf(n/1e6,1)+' jt';if(n>=1e3)return s+'Rp'+nf(n/1e3)+' rb';return s+'Rp'+nf(n);};
 const pct=(v,d=1)=>v==null||!Number.isFinite(v)?'—':nf(v,d)+'%';
 const sgn=(v,d=1)=>v==null||!Number.isFinite(v)?'—':(v>0?'+':v<0?'−':'')+nf(Math.abs(v),d)+'%';
 const gr=(a,b)=>b>0&&a!=null?(a/b-1)*100:null;
 const chip=v=>v==null||!Number.isFinite(v)?'<span class="rp-chip">—</span>':`<span class="rp-chip ${v>=0.5?'up':v<=-0.5?'down':''}">${sgn(v)}</span>`;
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
 const MS=['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'],ML=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
 const DOW=['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'],dow=d=>new Date(d+'T00:00:00Z').getUTCDay();
 const mm=i=>String(i).padStart(2,'0'),dim=ym=>new Date(Date.UTC(+ym.slice(0,4),+ym.slice(5,7),0)).getUTCDate();
 const FAM=[['Ogura',[0,1]],['Malmil',[2,3,18,19]],['Mini Ogura',[4,5,6]],['Chiffon',[7,8,9]],['Chiffon Lite',[10,11]],['Roti',[12,13,14,15,16,17]]];
 const NAVY='#172b42',GRAY='#b8c2cc',TEAL='#1f8a84',RED='#c0533f',AMBER='#c98a1b';
 const oname=id=>window.OUTLET_INTELLIGENCE?.outlets?.[id]?.name||id;
 const allowed=()=>window.ForecastRolePolicy?.fullSettings?.(window.ForecastAuth?.role);

 // ---------- agregasi ----------
 let D=null,idx=0;
 function build(){
  const sales=window.PcsPanels?.data?.()?.sales,G=window.ForecastDashboard?.grossSeries?.();
  if(!sales?.days?.length||!G)return null;
  const t=today(),curM=t.slice(0,7),ids=sales.outletIds||[],gmap=new Map();
  for(const [id,s] of G.byOutlet)for(const e of s)gmap.set(e.date+'|'+id,e);
  const M=new Map(),O=new Map(),day=new Map(),dayO=new Map();
  const mo=ym=>M.get(ym)||(M.set(ym,{g:0,v:0,gp:Array(20).fill(0),q:Array(20).fill(0),od:0,outs:new Set()}),M.get(ym));
  const oo=(id,ym)=>{const k=id+'|'+ym;return O.get(k)||(O.set(k,{g:0,days:0,q:Array(20).fill(0),gp:Array(20).fill(0)}),O.get(k));};
  for(const r of sales.days){
   if(!r.complete||r.date>=t||r.date<'2025-01-01')continue;const e=gmap.get(r.date+'|'+r.id);if(!e)continue;const ym=r.date.slice(0,7);
   const a=mo(ym),b=oo(r.id,ym);a.g+=e.gross;a.v+=e.value;a.od++;a.outs.add(r.id);b.g+=e.gross;b.days++;
   for(let p=0;p<20;p++){const q=r.qty?.[p]||0,gp=e.grossProduct?.[p]||0;a.q[p]+=q;a.gp[p]+=gp;b.q[p]+=q;b.gp[p]+=gp;}
   day.set(r.date,(day.get(r.date)||0)+e.gross);dayO.set(r.date+'|'+r.id,e);
  }
  const m25=Array.from({length:12},(_,i)=>`2025-${mm(i+1)}`),m26=Array.from({length:12},(_,i)=>`2026-${mm(i+1)}`).filter(m=>m<curM);
  const lastM=m26.at(-1),nLast=+lastM.slice(5,7),ytd25=m25.slice(0,nLast);
  // Transaksi (ESB ringkasan pembayaran), hanya outlet yang ada di Forecast.
  const TX=window.ForecastTransactions?.days||null,idSet=new Set(ids),TM=new Map(),TO=new Map(),TD=new Map();
  if(TX)for(const [d,row] of Object.entries(TX)){if(d>=t)continue;const ym=d.slice(0,7);let c=0,a=0;
   for(const [k,[n,amt]] of Object.entries(row)){if(!idSet.has(k))continue;c+=n;a+=amt;const ko=k+'|'+ym,x=TO.get(ko)||{c:0,a:0,days:0};x.c+=n;x.a+=amt;x.days++;TO.set(ko,x);}
   const x=TM.get(ym)||{c:0,a:0,days:0};x.c+=c;x.a+=a;x.days++;TM.set(ym,x);TD.set(d,{c,a});}
  return {sales,ids,M,O,day,dayO,m25,m26,lastM,nLast,ytd25,t,TX:TX&&TM.size?{TM,TO,TD,updatedAt:window.ForecastTransactions?.updatedAt}:null,labels:sales.labels};
 }
 const sumM=(D,ms,f)=>ms.reduce((s,m)=>s+(D.M.has(m)?f(D.M.get(m)):0),0);

 // ---------- grafik ----------
 const niceMax=v=>{if(!(v>0))return 1;const q=v/4,p=Math.pow(10,Math.floor(Math.log10(q))),f=q/p;return 4*([1,1.5,2,2.5,3,4,5,6,8,10].find(x=>f<=x+1e-9)||10)*p;};
 function bars({labels,series,fmt=rp,H=300,foot}){
  const W=900,L=64,R=10,T=16,B=foot?52:30,iw=W-L-R,ih=H-T-B,n=labels.length,gw=iw/n,k=series.length,bw=Math.min(28,gw*.78/k);
  const max=niceMax(Math.max(...series.flatMap(s=>s.vals.filter(v=>v!=null))));
  let g='';for(let i=0;i<=4;i++){const y=T+ih-ih*i/4;g+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" class="rp-grid"/><text x="${L-8}" y="${y+4}" text-anchor="end" class="rp-ax">${esc(fmt(max*i/4).replace('Rp',''))}</text>`;}
  labels.forEach((lb,i)=>{const cx=L+gw*i+gw/2;g+=`<text x="${cx}" y="${T+ih+18}" text-anchor="middle" class="rp-ax">${esc(lb)}</text>`;if(foot?.[i]!=null)g+=`<text x="${cx}" y="${T+ih+40}" text-anchor="middle" class="rp-ax ${foot[i]>=0?'up':'down'}">${esc(sgn(foot[i],0))}</text>`;
   series.forEach((s,j)=>{const v=s.vals[i];if(v==null)return;const h=ih*v/max,x=cx-k*bw/2+j*bw;g+=`<rect x="${x+1}" y="${T+ih-h}" width="${bw-2}" height="${h}" rx="3" fill="${s.color}"><title>${esc(s.name+' · '+lb+': '+fmt(v))}</title></rect>`;});});
  return `<svg class="rp-svg" viewBox="0 0 ${W} ${H}" role="img">${g}</svg>${legend(series)}`;
 }
 function lines({labels,series,fmt=rp,H=300,every=1,marks=[]}){
  const W=900,L=64,R=14,T=16,B=30,iw=W-L-R,ih=H-T-B,n=labels.length,X=i=>L+(n<2?iw/2:iw*i/(n-1));
  const all=series.flatMap(s=>s.vals.filter(v=>v!=null)),max=niceMax(Math.max(...all)*1.05),Y=v=>T+ih-ih*v/max;
  let g='';for(let i=0;i<=4;i++){const y=T+ih-ih*i/4;g+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" class="rp-grid"/><text x="${L-8}" y="${y+4}" text-anchor="end" class="rp-ax">${esc(fmt(max*i/4).replace('Rp',''))}</text>`;}
  for(const m of marks)g+=`<rect x="${X(m.i)-iw/(n-1)/2}" y="${T}" width="${iw/(n-1)}" height="${ih}" fill="${m.color||'rgba(23,43,66,.06)'}"/>`;
  labels.forEach((lb,i)=>{if(i%every===0||i===n-1)g+=`<text x="${X(i)}" y="${T+ih+18}" text-anchor="middle" class="rp-ax">${esc(lb)}</text>`;});
  for(const s of series){let d='';s.vals.forEach((v,i)=>{if(v==null)return;d+=(d&&s.vals[i-1]!=null?'L':'M')+X(i).toFixed(1)+' '+Y(v).toFixed(1);});
   g+=`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.w||2.6}" ${s.dash?'stroke-dasharray="6 5"':''} stroke-linejoin="round" stroke-linecap="round"/>`;
   if(s.dots!==false)s.vals.forEach((v,i)=>{if(v!=null)g+=`<circle cx="${X(i)}" cy="${Y(v)}" r="${s.r||3}" fill="${s.color}"><title>${esc(s.name+' · '+labels[i]+': '+fmt(v))}</title></circle>`;});}
  return `<svg class="rp-svg" viewBox="0 0 ${W} ${H}" role="img">${g}</svg>${legend(series)}`;
 }
 const legend=series=>series.length>1?`<div class="rp-legend">${series.map(s=>`<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`:'';
 function hbars(rows,{fmt=rp,max}={}){const mx=max||Math.max(...rows.map(r=>r.v||0),1);
  return `<div class="rp-hb">${rows.map(r=>`<div class="rp-hb-r"><span class="rp-hb-l">${esc(r.l)}</span><span class="rp-hb-t"><i style="width:${Math.max(1,(r.v||0)/mx*100)}%;background:${r.c||NAVY}"></i></span><span class="rp-hb-v">${esc(fmt(r.v))}${r.x?' '+r.x:''}</span></div>`).join('')}</div>`;}
 const kpi=(label,value,sub,tone='')=>`<div class="rp-kpi ${tone}"><span>${esc(label)}</span><b>${value}</b>${sub?`<small>${sub}</small>`:''}</div>`;
 const slide=(n,kick,title,body,take,src)=>`<section class="rp-slide" data-n="${n}"><div class="rp-kick">${esc(kick)}</div><h1>${title}</h1>${body}${take?`<div class="rp-take"><b>Keputusan</b><div>${take}</div></div>`:''}${src?`<footer class="rp-src">${src}</footer>`:''}</section>`;

 // ---------- slide ----------
 function sCover(D){
  return `<section class="rp-slide rp-cover" data-n="0"><img src="logo-omaopa.webp" alt="" class="rp-logo"><div class="rp-kick">Rapat manajemen</div><h1>Dari data ke keputusan</h1><p class="rp-lead">Bagaimana data penjualan, stok, waste, lost sales, dan rencana produksi dipakai untuk memutuskan <b>berapa yang dibuat, dikirim ke mana, dan apa yang diperbaiki</b>.</p><div class="rp-meta">Data s.d. ${esc(fmtD(addD(D.t,-1)))} · ${D.ids.length} outlet · dihitung langsung dari data Forecast</div></section>`;
 }
 const addD=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
 const fmtD=d=>`${+d.slice(8)} ${ML[+d.slice(5,7)-1]} ${d.slice(0,4)}`;
 function sLoop(){
  const step=(n,t,d)=>`<div class="rp-step"><em>${n}</em><b>${t}</b><p>${d}</p></div>`;
  return slide(1,'Cara kerja','Data hanya berguna kalau mengubah keputusan',
   `<div class="rp-steps">${step(1,'Kumpulkan','POS ESB (penjualan per jam), Daily Report outlet (stok, kiriman, transfer, waste), rekap tim, rencana forecaster.')}${step(2,'Ukur','Omzet, transaksi, basket, waste, lost sales (pembeli yang kehabisan), akurasi rencana — per outlet, produk, hari.')}${step(3,'Putuskan','Berapa dibuat & dikirim, outlet/produk mana yang ditambah atau dikurangi, kapan transfer, target bulan depan.')}${step(4,'Evaluasi','Keputusan dicek lagi dengan data: rencana dibanding realisasi, waste & lost sesudahnya.')}</div>
   <div class="rp-note">Setiap slide berikut diakhiri <b>keputusan</b> yang bisa diambil dari angkanya.</div>`);
 }
 function sTrend(D){
  const v25=D.m25.map(m=>D.M.get(m)?.g??null),v26=D.m25.map((m,i)=>{const k='2026'+m.slice(4);return D.m26.includes(k)?D.M.get(k)?.g??null:null;});
  const foot=v26.map((v,i)=>v!=null&&v25[i]?gr(v,v25[i]):null);
  const y25=sumM(D,D.ytd25,x=>x.g),y26=sumM(D,D.m26,x=>x.g),g=gr(y26,y25);
  // Outlet yang sama (≥20 hari jualan di bulan yang sama kedua tahun).
  let l25=0,l26=0;for(const id of D.ids)for(const m of D.ytd25){const a=D.O.get(id+'|'+m),b=D.O.get(id+'|2026'+m.slice(4));if(a?.days>=20&&b?.days>=20){l25+=a.g;l26+=b.g;}}
  const lfl=gr(l26,l25),last=D.lastM,lastG=gr(D.M.get(last)?.g,D.M.get('2025'+last.slice(4))?.g);
  const o25=new Set(D.ytd25.flatMap(m=>[...(D.M.get(m)?.outs||[])])).size,o26=new Set(D.m26.flatMap(m=>[...(D.M.get(m)?.outs||[])])).size;
  let real='';if(D.TX){const a25=D.ytd25.reduce((s,m)=>s+(D.TX.TM.get(m)?.a||0),0),a26=D.m26.reduce((s,m)=>s+(D.TX.TM.get(m)?.a||0),0);if(a25>0&&a26>0)real=kpi('Omzet nyata ESB (pembayaran)',rp(a26),`${chip(gr(a26,a25))} vs ${rp(a25)} tahun lalu`);}
  let dec='';if(D.TX){const c=ms=>ms.reduce((s,m)=>s+(D.TX.TM.get(m)?.c||0),0),a=ms=>ms.reduce((s,m)=>s+(D.TX.TM.get(m)?.a||0),0),c25=c(D.ytd25),c26=c(D.m26);if(c25&&c26){const gc=gr(c26,c25),gb=gr(a(D.m26)/c26,a(D.ytd25)/c25);dec=`Jumlah transaksi ${sgn(gc)}, belanja per transaksi ${sgn(gb)} — ${Math.abs(gc)>Math.abs(gb)?'perubahan omzet terutama datang dari <b>jumlah pembeli</b>':'perubahan omzet terutama datang dari <b>nilai belanja</b>'}. `;}}
  const hi=foot.map((v,i)=>[v,i]).filter(x=>x[0]!=null).sort((a,b)=>b[0]-a[0]);
  const title=g==null?'Tren penjualan 2025 vs 2026':`Jan–${MS[D.nLast-1]} 2026 ${g>=0?'naik':'turun'} <u>${sgn(g)}</u> dibanding periode yang sama 2025`;
  return slide(2,'Tren penjualan',title,
   `<div class="rp-grid2"><div class="rp-card">${bars({labels:MS,series:[{name:'2025',color:GRAY,vals:v25},{name:'2026',color:NAVY,vals:v26}],foot})}</div>
   <div class="rp-side">${kpi(`Nilai penjualan Jan–${MS[D.nLast-1]} 2026`,rp(y26),`${chip(g)} vs ${rp(y25)} (2025)`)}${kpi('Outlet yang sama (like-for-like)',sgn(lfl),'hanya outlet yang buka ≥20 hari di bulan yang sama kedua tahun','')}${kpi(`${ML[D.nLast-1]} 2026 vs ${ML[D.nLast-1]} 2025`,sgn(lastG),'')}${real}${kpi('Jumlah outlet aktif',`${o25} → ${o26}`,'2025 → 2026')}</div></div>`,
   `${dec}${g!=null&&lfl!=null&&Math.abs(g-lfl)>3?`Pertumbuhan total (${sgn(g)}) ${g>lfl?'lebih banyak didorong outlet baru':'tertahan outlet yang tutup/pindah'}; outlet lama sendiri ${sgn(lfl)}. `:''}Bulan terkuat vs tahun lalu: <b>${hi.slice(0,2).map(x=>MS[x[1]]).join(', ')}</b>; terlemah: <b>${hi.slice(-2).map(x=>MS[x[1]]).join(', ')}</b> — pola ini dipakai menyusun target bulanan, bukan rata-rata setahun.`,
   'Nilai penjualan = pcs terjual (POS ESB) × harga rata-rata realisasi per outlet (harga tetap, jadi perubahan murni volume). Angka bawah grafik = pertumbuhan per bulan.');
 }
 function sDec(D){
  const days=Array.from({length:31},(_,i)=>`2025-12-${mm(i+1)}`),vals=days.map(d=>D.day.get(d)??null);
  const avg=ms=>{const ds=[...D.day.keys()].filter(d=>ms.some(m=>d.startsWith(m)));return ds.length?ds.reduce((s,d)=>s+D.day.get(d),0)/ds.length:null;};
  const nov25=avg(['2025-11']),dec25=avg(['2025-12']),up=nov25?dec25/nov25:null,nov26=avg(['2026-11']),proj=nov26&&up?nov26*up*31:null;
  const top=days.filter(d=>D.day.has(d)).sort((a,b)=>D.day.get(b)-D.day.get(a)).slice(0,5);
  // Indeks hari (Desember 2025): rata-rata hari itu / rata-rata Desember.
  const wk=Array(7).fill(0).map(()=>[0,0]);for(const d of days)if(D.day.has(d)){const w=dow(d);wk[w][0]+=D.day.get(d);wk[w][1]++;}
  const order=[1,2,3,4,5,6,0],wkv=order.map(w=>wk[w][1]?wk[w][0]/wk[w][1]/dec25*100:null);
  const fam=FAM.map(([n,ps])=>{const a=ps.reduce((s,p)=>s+(D.M.get('2025-12')?.gp[p]||0),0)/31,b=ps.reduce((s,p)=>s+(D.M.get('2025-11')?.gp[p]||0),0)/30;return {n,u:b>0?gr(a,b):null,a};}).filter(x=>x.a>0&&x.u!=null).sort((a,b)=>b.u-a.u);
  const marks=days.map((d,i)=>({i,d})).filter(x=>[0,6].includes(dow(x.d))).map(x=>({i:x.i}));
  return slide(3,'Desember tahun lalu',`Desember 2025: rata-rata harian <u>${sgn(up?(up-1)*100:null)}</u> dibanding November`,
   `<div class="rp-grid2"><div class="rp-card">${lines({labels:days.map(d=>+d.slice(8)+''),series:[{name:'Nilai penjualan harian Des 2025',color:NAVY,vals}],every:2,marks})}<div class="rp-cap">Arsir = Sabtu & Minggu</div></div>
   <div class="rp-side"><div class="rp-kpi"><span>Indeks per hari (100 = rata-rata Desember)</span>${hbars(order.map((w,i)=>({l:DOW[w],v:wkv[i],c:wkv[i]>=100?NAVY:GRAY})),{fmt:v=>nf(v),max:Math.max(...wkv.filter(Boolean))})}</div>${kpi('5 hari tertinggi',top.map(d=>`${+d.slice(8)} Des (${DOW[dow(d)].slice(0,3)})`).join(' · '),'')}${kpi('Produk paling naik Des vs Nov',fam.slice(0,3).map(x=>`${esc(x.n)} ${sgn(x.u,0)}`).join('<br>'),'')}${kpi('Perkiraan Desember 2026',rp(proj),`rata-rata harian Nov 2026 × pola kenaikan Des 2025 × 31 hari`,'hl')}</div></div>`,
   `Siapkan Desember dengan pola tahun lalu: naikkan rencana di tanggal puncak (${top.slice(0,3).map(d=>+d.slice(8)).join(', ')}) dan akhir pekan, prioritaskan ${fam.slice(0,2).map(x=>esc(x.n)).join(' & ')} yang paling naik. Pantau tiap minggu: kalau realisasi di bawah perkiraan, rencana dikoreksi.`,
   'Libur sekolah & Natal–Tahun Baru membuat pola Desember berbeda dari bulan biasa; perkiraan 2026 memakai rasio Des/Nov 2025, bukan angka mutlak 2025.');
 }
 function sOutlet(D){
  const L3=D.m26.slice(-3),rows=D.ids.map(id=>{const y26=D.m26.reduce((s,m)=>s+(D.O.get(id+'|'+m)?.g||0),0),d26=D.m26.reduce((s,m)=>s+(D.O.get(id+'|'+m)?.days||0),0);
   let a=0,b=0;for(const m of L3){const x=D.O.get(id+'|'+m),y=D.O.get(id+'|2025'+m.slice(4));if(x?.days>=20&&y?.days>=20){a+=x.g;b+=y.g;}}
   return {id,y26,perDay:d26?y26/d26:0,g3:b>0?gr(a,b):null};}).filter(r=>r.y26>0).sort((a,b)=>b.perDay-a.perDay);
  const tot=rows.reduce((s,r)=>s+r.y26,0),top5=rows.slice(0,5).reduce((s,r)=>s+r.y26,0);
  const withG=rows.filter(r=>r.g3!=null).sort((a,b)=>b.g3-a.g3);
  const mx=rows[0]?.perDay||1;
  return slide(4,'Performa outlet',`5 outlet teratas menyumbang <u>${pct(top5/tot*100,0)}</u> penjualan 2026`,
   `<div class="rp-grid2"><div class="rp-card rp-scroll"><div class="rp-th"><span>Outlet · rata-rata per hari buka (2026)</span><span>${esc(MS[+L3[0].slice(5,7)-1])}–${esc(MS[+L3.at(-1).slice(5,7)-1])} vs thn lalu</span></div>${rows.map((r,i)=>`<div class="rp-hb-r"><span class="rp-hb-l">${i+1}. ${esc(oname(r.id))}</span><span class="rp-hb-t"><i style="width:${r.perDay/mx*100}%;background:${i<5?NAVY:'#5b7088'}"></i></span><span class="rp-hb-v">${esc(rp(r.perDay))} ${chip(r.g3)}</span></div>`).join('')}</div>
   <div class="rp-side">${kpi('Tumbuh paling cepat (3 bln)',withG.slice(0,3).map(r=>`${esc(oname(r.id))} ${sgn(r.g3,0)}`).join('<br>'),'')}${kpi('Turun paling dalam (3 bln)',withG.slice(-3).reverse().map(r=>`${esc(oname(r.id))} ${sgn(r.g3,0)}`).join('<br>'),'','warn')}${kpi('Selisih outlet terbesar vs terkecil',`${nf(rows[0].perDay/rows.at(-1).perDay,1)}×`,`${esc(oname(rows[0].id))} vs ${esc(oname(rows.at(-1).id))}`)}</div></div>`,
   `Stok & perhatian mengikuti kontribusi: outlet teratas jangan sampai kehabisan. Outlet yang turun 3 bulan berturut-turut dikunjungi/diaudit (lokasi, jam buka, display, kompetitor) sebelum stoknya dipangkas.`,
   'Pertumbuhan hanya dihitung untuk outlet yang buka ≥20 hari di bulan yang sama 2025 & 2026.');
 }
 function sProduct(D){
  const y=(ms,ps,k)=>ms.reduce((s,m)=>s+ps.reduce((t,p)=>t+(D.M.get(m)?.[k][p]||0),0),0);
  const rows=FAM.map(([n,ps])=>({n,v26:y(D.m26,ps,'gp'),q26:y(D.m26,ps,'q'),q25:y(D.ytd25,ps,'q'),v25:y(D.ytd25,ps,'gp')})).filter(r=>r.v26>0);
  const tot=rows.reduce((s,r)=>s+r.v26,0);rows.forEach(r=>{r.sh=r.v26/tot*100;r.g=r.q25>0?gr(r.q26,r.q25):null;});rows.sort((a,b)=>b.v26-a.v26);
  const sku=D.labels.map((l,p)=>({l,p,q:y(D.m26,[p],'q'),v:y(D.m26,[p],'gp'),q25:y(D.ytd25,[p],'q')})).filter(r=>r.q>0).sort((a,b)=>b.v-a.v);
  const col=[NAVY,TEAL,'#5b7088',AMBER,'#8aa1b6','#c7b08a'];
  const fast=sku.filter(r=>r.q25>=2000).map(r=>({...r,g:gr(r.q,r.q25)})).sort((a,b)=>b.g-a.g);
  return slide(5,'Performa produk',`${esc(rows[0].n)} = <u>${pct(rows[0].sh,0)}</u> nilai penjualan; ${esc(rows[1].n)} ${pct(rows[1].sh,0)}`,
   `<div class="rp-grid2"><div class="rp-card"><div class="rp-stack">${rows.map((r,i)=>`<i style="width:${r.sh}%;background:${col[i]}" title="${esc(r.n)}"></i>`).join('')}</div>
    <table class="rp-tbl"><thead><tr><th>Keluarga produk</th><th>Nilai Jan–${MS[D.nLast-1]} 2026</th><th>Porsi</th><th>Pcs</th><th>Pcs vs 2025</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td><i class="rp-dot" style="background:${col[i]}"></i>${esc(r.n)}</td><td>${rp(r.v26)}</td><td>${pct(r.sh,1)}</td><td>${nf(r.q26)}</td><td>${r.g==null?'<span class="rp-chip">baru</span>':chip(r.g)}</td></tr>`).join('')}</tbody></table></div>
   <div class="rp-side">${kpi('5 varian terlaris (nilai)',sku.slice(0,5).map(r=>esc(r.l)).join('<br>'),'')}${kpi('Varian tumbuh tercepat (pcs)',fast.slice(0,3).map(r=>`${esc(r.l)} ${sgn(r.g,0)}`).join('<br>'),'')}${kpi('Varian melemah (pcs)',fast.slice(-3).reverse().map(r=>`${esc(r.l)} ${sgn(r.g,0)}`).join('<br>'),'','warn')}</div></div>`,
   `${(()=>{const d=rows.filter(r=>r.g!=null&&r.sh>=5).sort((a,b)=>a.g-b.g)[0];return d&&d.g<-5?`<b>${esc(d.n)}</b> (porsi ${pct(d.sh,0)}) turun ${sgn(d.g,0)} pcs — ini penyumbang terbesar penurunan; cari penyebabnya (harga, rasa, kompetitor, stok habis) sebelum menambah varian baru. `:'';})()}Kapasitas produksi & bahan baku diprioritaskan ke keluarga dengan porsi terbesar dan yang tumbuh. Varian yang terus melemah dievaluasi (resep, harga, display) atau dikurangi frekuensi produksinya.`,
   'Pcs dari POS ESB (termasuk pesanan). Nilai = pcs × harga rata-rata realisasi.');
 }
 function sTx(D){
  if(!D.TX)return slide(6,'Transaksi & basket size','Jumlah transaksi & basket size','<div class="rp-card rp-wait">Data transaksi sedang ditarik dari ESB (ringkasan pembayaran). Slide ini terisi otomatis begitu datanya masuk.</div>');
  const TM=D.TX.TM,c=ms=>ms.reduce((s,m)=>s+(TM.get(m)?.c||0),0),a=ms=>ms.reduce((s,m)=>s+(TM.get(m)?.a||0),0);
  const c25=c(D.ytd25),c26=c(D.m26),a25=a(D.ytd25),a26=a(D.m26),b25=c25?a25/c25:null,b26=c26?a26/c26:null;
  const bv25=D.m25.map(m=>TM.get(m)?.c?TM.get(m).a/TM.get(m).c:null),bv26=D.m25.map(m=>{const k='2026'+m.slice(4);return D.m26.includes(k)&&TM.get(k)?.c?TM.get(k).a/TM.get(k).c:null;});
  const cv25=D.m25.map(m=>TM.get(m)?.c??null),cv26=D.m25.map(m=>{const k='2026'+m.slice(4);return D.m26.includes(k)?TM.get(k)?.c??null:null;});
  const L3=D.m26.slice(-3),orow=D.ids.map(id=>{let cc=0,aa=0,dd=0;for(const m of L3){const x=D.TX.TO.get(id+'|'+m);if(x){cc+=x.c;aa+=x.a;dd+=x.days;}}return {id,tpd:dd?cc/dd:0,b:cc?aa/cc:0};}).filter(r=>r.tpd>0);
  const byB=[...orow].sort((x,y)=>y.b-x.b);
  const wk=Array(7).fill(0).map(()=>[0,0]);for(const [d,x] of D.TX.TD)if(d>=D.m26[0]){const w=dow(d);wk[w][0]+=x.c;wk[w][1]++;}const order=[1,2,3,4,5,6,0];
  const gc=gr(c26,c25),gb=gr(b26,b25);
  return slide(6,'Transaksi & basket size',`Transaksi ${gc>=0?'naik':'turun'} <u>${sgn(gc)}</u>, belanja per transaksi ${gb>=0?'naik':'turun'} <u>${sgn(gb)}</u>`,
   `<div class="rp-grid2"><div class="rp-card rp-two">${bars({labels:MS,series:[{name:'Transaksi 2025',color:GRAY,vals:cv25},{name:'Transaksi 2026',color:NAVY,vals:cv26}],fmt:v=>nf(v),H:220,foot:cv26.map((v,i)=>v!=null&&cv25[i]?gr(v,cv25[i]):null)})}
    ${lines({labels:MS,series:[{name:'Basket 2025',color:GRAY,vals:bv25},{name:'Basket 2026',color:TEAL,vals:bv26}],H:190})}</div>
   <div class="rp-side">${kpi(`Transaksi Jan–${MS[D.nLast-1]} 2026`,nf(c26),`${chip(gc)} vs ${nf(c25)}`)}${kpi('Rata-rata belanja per transaksi',rp(b26),`${chip(gb)} vs ${rp(b25)}`)}${kpi('Basket tertinggi (3 bln)',byB.slice(0,3).map(r=>`${esc(oname(r.id))} ${rp(r.b)}`).join('<br>'),'')}${kpi('Basket terendah (3 bln)',byB.slice(-3).reverse().map(r=>`${esc(oname(r.id))} ${rp(r.b)}`).join('<br>'),'','warn')}${kpi('Hari paling ramai (rata-rata transaksi)',order.map(w=>[w,wk[w][1]?wk[w][0]/wk[w][1]:0]).sort((x,y)=>y[1]-x[1]).slice(0,2).map(([w])=>DOW[w]).join(' & '),'')}</div></div>`,
   `Omzet = jumlah transaksi × belanja per transaksi. ${gc!=null&&gb!=null?(gc>gb?'Pertumbuhan datang dari pembeli yang lebih banyak; peluang berikutnya menaikkan belanja per transaksi (paket, bundling, upsell minuman/roti).':'Belanja per transaksi naik lebih cepat dari jumlah pembeli; fokus berikutnya menambah pembeli (promo jam sepi, lokasi, member).'):''} Outlet dengan basket rendah jadi target program paket.`,
   'Transaksi = jumlah pembayaran di ESB (nota dengan 2 cara bayar terhitung 2). Nilai = total pembayaran (termasuk semua item & pesanan).');
 }
 function sWaste(D,W){
  if(!W)return slide(7,'Waste & lost sales','Waste & lost sales','<div class="rp-card rp-wait">Memuat data waste & lost…</div>');
  const rows=W.rows.filter(r=>r.days>0),lab=rows.map(r=>MS[+r.m.slice(5,7)-1]+' '+r.m.slice(2,4));
  const y=rows.filter(r=>r.m.startsWith('2026')),sum=(a,k)=>a.reduce((s,r)=>s+(r[k]||0),0);
  const wR=sum(y,'wasteRp'),om=sum(y,'omzet'),lR=sum(y,'lostRp'),lP=sum(y,'lostPcs'),sold=sum(y,'sold');
  const y25=rows.filter(r=>r.m.startsWith('2025')),w25=sum(y25,'omzet')>0?sum(y25,'wasteRp')/sum(y25,'omzet')*100:null,l25=sum(y25,'sold')+sum(y25,'lostPcs')>0?sum(y25,'lostPcs')/(sum(y25,'sold')+sum(y25,'lostPcs'))*100:null;
  return slide(7,'Waste & lost sales',`2026: waste <u>${pct(om>0?wR/om*100:null)}</u> dari omzet, tapi pembeli yang kehabisan ≈ <u>${pct(sold+lP>0?lP/(sold+lP)*100:null)}</u> permintaan`,
   `<div class="rp-grid2"><div class="rp-card">${lines({labels:lab,series:[{name:'Lost sales (% permintaan)',color:RED,vals:rows.map(r=>r.lost)},{name:'Waste (% omzet)',color:TEAL,vals:rows.map(r=>r.waste)}],fmt:v=>nf(v,0)+'%',every:2})}</div>
   <div class="rp-side">${kpi('Nilai waste 2026 (HPP)',rp(wR),`2025: ${pct(w25)} dari omzet`)}${kpi('Nilai lost sales 2026 (harga jual)',rp(lR),`2025: ${pct(l25)} dari permintaan`,'warn')}${kpi('Perbandingan','1 : '+nf(wR>0?lR/wR:null,1),'setiap Rp1 waste ↔ Rp lost sales')}</div></div>`,
   `Kerugian terbesar bukan waste, tapi <b>penjualan yang hilang karena stok habis</b>${l25!=null&&lP?` — naik dari ${pct(l25)} (2025) ke ${pct(lP/(sold+lP)*100)} (2026)`:''}. Target bukan "waste serendah-rendahnya", melainkan keseimbangan: tambah stok di outlet & jam yang sering habis, pakai transfer antar-outlet sebelum menambah produksi.`,
   'Lost sales = perkiraan pembeli yang datang saat produk sudah habis (pola jual per jam ESB + jam habis). Waste dinilai dengan HPP. Rumus sama dengan tab Waste & Lost.');
 }
 function sProfit(D,W){
  if(!W)return slide(8,'Profitabilitas','Profitabilitas produk','<div class="rp-card rp-wait">Memuat…</div>');
  const HPP=window.ForecastProducts?.hpp?.()||[],SL=window.ForecastWasteLost?.SALES_LABEL||[],y=W.rows.filter(r=>r.m.startsWith('2026'));
  const groups=new Map();
  for(let p=0;p<12;p++){const l=SL[p];if(!l)continue;const g=groups.get(l)||{l,rev:0,q:0,cost:0};const q=D.m26.reduce((s,m)=>s+(D.M.get(m)?.q[p]||0),0),rev=D.m26.reduce((s,m)=>s+(D.M.get(m)?.gp[p]||0),0);g.rev+=rev;g.q+=q;g.cost+=q*(HPP[p]||0);groups.set(l,g);}
  const rows=[...groups.values()].filter(g=>g.q>0).map(g=>{let w=0,lost=0;for(const r of y){const x=r.prod?.[g.l];if(x){w+=x.nom||0;lost+=x.high||0;}}
   const price=g.rev/g.q,h=g.cost/g.q,m=price-h,margin=g.rev-g.cost-w;return {...g,price,h,m,w,lostM:lost*m,margin,mp:g.rev>0?margin/g.rev*100:null,cr:price>0?m/price*100:null};}).sort((a,b)=>b.margin-a.margin);
  const verdict=r=>r.lostM>r.w*1.5?['Tambah stok','up']:r.w>r.lostM*1.5?['Kurangi stok','down']:['Seimbang',''];
  const tot=rows.reduce((s,r)=>s+r.margin,0),totL=rows.reduce((s,r)=>s+r.lostM,0);
  return slide(8,'Profitabilitas',`Margin kotor outlet 2026 ≈ <u>${rp(tot)}</u>; margin yang hilang karena kehabisan ≈ <u>${rp(totL)}</u>`,
   `<div class="rp-card rp-scroll"><table class="rp-tbl"><thead><tr><th>Produk</th><th>Harga rata-rata</th><th>HPP</th><th>Untung / pcs</th><th>Margin 2026 (setelah waste)</th><th>Waste (HPP)</th><th>Margin hilang (lost)</th><th>Arah</th></tr></thead><tbody>${rows.map(r=>{const [v,c]=verdict(r);return `<tr><td>${esc(r.l)}</td><td>${rp(r.price)}</td><td>${rp(r.h)}</td><td><b>${rp(r.m)}</b> <small>(${pct(r.cr,0)})</small></td><td>${rp(r.margin)}</td><td>${rp(r.w)}</td><td>${rp(r.lostM)}</td><td><span class="rp-chip ${c}">${v}</span></td></tr>`;}).join('')}</tbody></table></div>
   ${(()=>{const hiM=[...rows].sort((a,b)=>b.cr-a.cr)[0],loM=[...rows].sort((a,b)=>a.cr-b.cr)[0];return hiM&&loM&&hiM!==loM?`<div class="rp-note">Cara membaca: 1 pcs <b>${esc(hiM.l)}</b> yang tersisa rugi ${rp(hiM.h)}, tapi 1 pembeli yang kehabisan rugi untung ${rp(hiM.m)} — kehabisan ${nf(hiM.m/hiM.h,1)}× lebih mahal, jadi stoknya boleh lebih longgar. Sebaliknya 1 pcs <b>${esc(loM.l)}</b> yang tersisa (${rp(loM.h)}) setara untung dari ${nf(loM.h/loM.m,1)} pcs yang terjual — tambahannya harus lebih hati-hati.</div>`:'';})()}`,
   `Target waste dibedakan per produk sesuai marginnya, bukan satu angka untuk semua. Produk berlabel "Tambah stok" kehilangan margin lebih besar dari biaya waste-nya.`,
   'Margin kotor outlet = penjualan − HPP (harga pabrik ke outlet) − waste. Belum termasuk sewa, gaji, dan biaya operasional. Roti tidak ditampilkan (HPP belum diisi).');
 }
 function sAcc(){
  const S=window.ForecastForecasterPerf?.summary?.(30);
  if(!S||S.acc==null)return slide(9,'Akurasi rencana','Akurasi rencana produksi',`<div class="rp-card rp-wait">${S?.pending?'Memuat versi final rencana…':'Memuat data rencana…'}</div>`);
  return slide(9,'Akurasi rencana',`Rekomendasi sistem <u>${pct(S.sys)}</u> akurat; rencana akhir tim <u>${pct(S.acc)}</u>`,
   `<div class="rp-grid2"><div class="rp-card"><div class="rp-vs"><div><span>Sistem</span><b>${pct(S.sys)}</b><small>bias ${sgn(S.sysBias)}</small></div><div><span>Rencana final tim</span><b>${pct(S.acc)}</b><small>bias ${sgn(S.bias)}</small></div></div>
    ${hbars(S.people.map(p=>({l:p.name,v:p.acc,c:TEAL,x:`<small>· ${p.days} hari · bias ${sgn(p.bias)}</small>`})),{fmt:v=>pct(v),max:100})}</div>
   <div class="rp-side">${kpi('Dasar penilaian',`${nf(S.days)} hari rencana tercatat`,`${esc(fmtD(S.from))} – ${esc(fmtD(S.to))} · akun forecaster aktif sejak 24 Nov`)}${kpi('Arti bias',S.bias>3?'Rencana cenderung kebanyakan':S.bias<-3?'Rencana cenderung kekurangan':'Rencana seimbang',S.bias>3?'kelebihan rencana jadi waste atau stok yang dipindah':'')}</div></div>`,
   `Rekomendasi sistem dipakai sebagai titik awal; tim mengubah hanya dengan alasan tercatat (pesanan, event, cuaca). Akurasi tiap forecaster dipantau bulanan di tab Performa forecaster.`,
   'Akurasi = 100% − total selisih (omzet rencana vs realisasi per hari) ÷ omzet realisasi. Rencana dinilai dari versi terakhir yang disimpan sebelum 00.00 hari H.');
 }
 function sNext(D,W){
  const items=[
   ['Desember','Rencana harian mengikuti pola Desember 2025 (tanggal puncak & akhir pekan), dievaluasi tiap minggu.'],
   ['Stok vs margin','Target waste berbeda per produk sesuai untung per pcs; produk yang margin hilangnya jauh di atas waste ditambah stoknya.'],
   ['Lost sales','Outlet yang sering habis sebelum jam 18.00 diberi tambahan stok atau transfer siang dari outlet terdekat.'],
   ['Outlet','Outlet yang turun 3 bulan berturut-turut dikunjungi & dievaluasi sebelum stoknya dipotong.'],
   ['Basket','Uji paket/bundling di outlet dengan belanja per transaksi terendah, ukur 4 minggu.'],
   ['Disiplin data','Transfer, waste, dan pesanan dicatat di hari yang sama — keputusan hanya sebaik datanya.']];
  return slide(10,'Ringkasan','Keputusan yang diusulkan',`<div class="rp-list">${items.map(([a,b],i)=>`<div><em>${i+1}</em><b>${esc(a)}</b><p>${esc(b)}</p></div>`).join('')}</div>`,'','Semua angka di presentasi ini diperbarui otomatis dari data Forecast setiap hari.');
 }

 // ---------- tampilan ----------
 let W=null,wKey='';
 function wasteData(D){const k=[window.ForecastLostMonthly?.updatedAt,window.ForecastLostDaily?.updatedAt,window.DAILY_RECAP_SUMMARY?.updatedAt].join('|');
  if(W&&wKey===k)return W;if(!window.ForecastWasteLost?.monthly||!window.ForecastLostMonthly)return null;
  try{W={rows:window.ForecastWasteLost.monthly([...D.m25,...D.m26])};wKey=k;}catch(e){console.warn('rapat waste',e);return null;}return W;}
 function html(){
  if(!allowed())return `<div class="rp-deny">Presentasi ini khusus Master, Factory Manager, dan SPV.</div>`;
  D=build();if(!D)return `<div class="rp-deny">Memuat data…</div>`;const w=wasteData(D);
  const parts=[()=>sCover(D),sLoop,()=>sTrend(D),()=>sDec(D),()=>sOutlet(D),()=>sProduct(D),()=>sTx(D),()=>sWaste(D,w),()=>sProfit(D,w),sAcc,()=>sNext(D,w)];
  return parts.map((f,i)=>{try{return f();}catch(e){console.warn('rapat slide',i,e);return `<section class="rp-slide" data-n="${i}"><div class="rp-card rp-wait">Slide belum bisa dihitung.</div></section>`;}}).join('');
 }
 let root=null,timer=null;
 function paint(){if(!root)return;const stage=root.querySelector('.rp-stage');stage.innerHTML=html();const n=stage.children.length;idx=Math.min(idx,n-1);show();}
 function show(){const s=[...root.querySelectorAll('.rp-slide')];s.forEach((x,i)=>x.classList.toggle('on',i===idx));root.querySelector('.rp-count').textContent=`${idx+1} / ${s.length}`;
  root.querySelector('.rp-dots').innerHTML=s.map((_,i)=>`<button type="button" data-rp-go="${i}" class="${i===idx?'on':''}" aria-label="Slide ${i+1}"></button>`).join('');try{history.replaceState(null,'',location.pathname+location.search+'#'+(idx+1));}catch{}
  root.querySelector('.rp-stage').scrollTop=0;}
 const go=i=>{const n=root.querySelectorAll('.rp-slide').length;idx=Math.max(0,Math.min(n-1,i));show();};
 function mount(){
  if(root)return;root=document.createElement('div');root.id='rapat-root';root.className='rp';
  root.innerHTML=`<style>${CSS}</style><header class="rp-top"><div class="rp-brand"><img src="logo-omaopa.webp" alt="">Oma Opa Cakery · Rapat manajemen</div><div class="rp-tools"><span class="rp-count"></span><button type="button" data-rp-full title="Layar penuh">⛶</button><button type="button" data-rp-exit>Keluar</button></div></header><main class="rp-stage"></main><nav class="rp-nav"><button type="button" data-rp-prev aria-label="Sebelumnya">‹</button><div class="rp-dots"></div><button type="button" data-rp-next aria-label="Berikutnya">›</button></nav>`;
  document.body.appendChild(root);document.documentElement.classList.add('rp-open');
  const h=+location.hash.slice(1);if(h>0)idx=h-1;
  root.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
   if(b.matches('[data-rp-prev]'))go(idx-1);else if(b.matches('[data-rp-next]'))go(idx+1);else if(b.dataset.rpGo)go(+b.dataset.rpGo);
   else if(b.matches('[data-rp-full]')){document.fullscreenElement?document.exitFullscreen():root.requestFullscreen?.();}
   else if(b.matches('[data-rp-exit]')){root.remove();root=null;document.documentElement.classList.remove('rp-open');history.replaceState(null,'',location.pathname);}});
  document.addEventListener('keydown',e=>{if(!root||e.target.closest?.('input,select,textarea'))return;if(['ArrowRight','PageDown',' '].includes(e.key)){e.preventDefault();go(idx+1);}else if(['ArrowLeft','PageUp'].includes(e.key)){e.preventDefault();go(idx-1);}});
  let sx=null;root.addEventListener('touchstart',e=>{sx=e.touches[0].clientX;},{passive:true});root.addEventListener('touchend',e=>{if(sx==null)return;const dx=e.changedTouches[0].clientX-sx;sx=null;if(Math.abs(dx)>70)go(idx+(dx<0?1:-1));},{passive:true});
  paint();
 }
 const later=()=>{clearTimeout(timer);timer=setTimeout(()=>{if(root)paint();},700);};
 for(const ev of ['forecast-transactions','forecast-lost-daily','forecast-data-refreshed','forecast-plans-changed'])window.addEventListener(ev,later);
 // Tunggu login + data selesai dimuat.
 let tries=0;(function wait(){if(window.ForecastAuth?.role&&window.PcsPanels?.data?.()?.sales&&window.ForecastDashboard?.grossSeries){mount();setTimeout(later,4000);setTimeout(later,12000);return;}if(++tries<240)setTimeout(wait,500);})();
 const CSS=`
html.rp-open,html.rp-open body{overflow:hidden}
.rp{position:fixed;inset:0;z-index:9000;display:flex;flex-direction:column;background:#f4f6f8;color:#1d2b38;font-family:inherit}
.rp-top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 22px;background:${NAVY};color:#fff}
.rp-brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:14px;letter-spacing:.2px}.rp-brand img{width:30px;height:30px;border-radius:50%;background:#fff;object-fit:contain}
.rp-tools{display:flex;align-items:center;gap:10px}.rp-count{font-size:13px;opacity:.8;font-variant-numeric:tabular-nums}
.rp-tools button{height:32px;padding:0 12px;border:1px solid rgba(255,255,255,.3);border-radius:8px;background:transparent;color:#fff;font:600 13px inherit;font-family:inherit;cursor:pointer}
.rp-tools button:hover{background:rgba(255,255,255,.12)}
.rp-stage{flex:1;min-width:0;overflow-y:auto;overflow-x:hidden;padding:20px 34px 10px}.rp>*{min-width:0;max-width:100vw}.rp-slide,.rp-grid2>*,.rp-side{min-width:0}.rp-card{min-width:0;max-width:100%;overflow-x:auto}.rp-slide h1{overflow-wrap:anywhere}
.rp-slide{display:none;max-width:1280px;margin:0 auto;animation:rpIn .25s ease}.rp-slide.on{display:block}
@keyframes rpIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.rp-kick{font-size:12px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;color:${TEAL};margin-bottom:6px}
.rp-slide h1{margin:0 0 14px;font-size:clamp(22px,2.6vw,34px);line-height:1.2;font-weight:800;color:${NAVY};letter-spacing:-.3px}
.rp-slide h1 u{text-decoration:none;background:linear-gradient(transparent 62%,rgba(31,138,132,.22) 0)}
.rp-lead{font-size:clamp(16px,1.6vw,21px);line-height:1.55;color:#3c4d5c;max-width:860px}
.rp-cover{text-align:left;padding-top:6vh}.rp-cover h1{font-size:clamp(34px,5vw,60px)}.rp-logo{width:84px;height:84px;border-radius:50%;background:#fff;box-shadow:0 6px 24px rgba(23,43,66,.12);margin-bottom:22px;object-fit:contain}
.rp-meta{margin-top:26px;font-size:14px;color:#6b7b8a}
.rp-grid2{display:grid;grid-template-columns:minmax(0,2.1fr) minmax(250px,1fr);gap:18px;align-items:start}
.rp-card{background:#fff;border:1px solid #e1e7ed;border-radius:14px;padding:16px 18px;box-shadow:0 1px 2px rgba(23,43,66,.04)}
.rp-scroll{max-height:56vh;overflow:auto}
.rp-side{display:grid;gap:10px}.rp-kpi .rp-hb{gap:2px}.rp-kpi .rp-hb-r{grid-template-columns:62px 1fr 30px;font-size:12px;padding:0}
.rp-kpi{background:#fff;border:1px solid #e1e7ed;border-left:4px solid ${NAVY};border-radius:12px;padding:10px 14px}
.rp-kpi.warn{border-left-color:${RED}}.rp-kpi.hl{border-left-color:${TEAL};background:#f1f8f7}
.rp-kpi span{display:block;font-size:12px;color:#6b7b8a;font-weight:600}.rp-kpi b{display:block;font-size:18px;line-height:1.35;margin-top:3px;color:${NAVY}}.rp-kpi small{display:block;font-size:12px;color:#6b7b8a;margin-top:4px}
.rp-chip{display:inline-block;padding:1px 7px;border-radius:999px;font-size:12px;font-weight:700;background:#eef1f4;color:#5b6b79;white-space:nowrap}.rp-chip.up{background:#e3f3ef;color:#17766f}.rp-chip.down{background:#fbe9e5;color:#a8412f}
.rp-take{margin-top:18px;display:flex;gap:14px;align-items:flex-start;background:${NAVY};color:#fff;border-radius:14px;padding:14px 18px;font-size:15px;line-height:1.55}
.rp-take>b{flex:none;font-size:11px;letter-spacing:1.2px;text-transform:uppercase;background:${TEAL};padding:4px 9px;border-radius:6px;margin-top:2px}
.rp-src{margin-top:10px;font-size:12px;color:#7d8b98;line-height:1.5}
.rp-note{margin-top:14px;font-size:14px;color:#3c4d5c;line-height:1.55;background:#fff;border:1px dashed #cdd6df;border-radius:12px;padding:12px 14px}
.rp-svg{width:100%;height:auto;max-height:46vh;display:block}.rp-two .rp-svg{max-height:27vh}.rp-grid{stroke:#e8edf1}.rp-ax{font-size:12px;fill:#7d8b98}.rp-ax.up{fill:#17766f;font-weight:700}.rp-ax.down{fill:#a8412f;font-weight:700}
.rp-legend{display:flex;gap:16px;flex-wrap:wrap;font-size:12px;color:#5b6b79;margin-top:4px}.rp-legend i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.rp-cap{font-size:12px;color:#7d8b98;margin-top:2px}
.rp-mini{margin-top:12px;border-top:1px solid #eef1f4;padding-top:10px}.rp-mini>b{font-size:13px;color:#3c4d5c}
.rp-hb{display:grid;gap:6px;margin-top:8px}.rp-hb-r{display:grid;grid-template-columns:minmax(110px,180px) 1fr auto;gap:10px;align-items:center;font-size:13px;padding:2px 0}
.rp-hb-l{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rp-hb-t{height:12px;background:#eef1f4;border-radius:6px;overflow:hidden}.rp-hb-t i{display:block;height:100%;border-radius:6px}.rp-hb-v{font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}
.rp-th{display:flex;justify-content:space-between;font-size:12px;color:#7d8b98;font-weight:600;margin-bottom:4px}
.rp-stack{display:flex;height:22px;border-radius:8px;overflow:hidden;margin-bottom:12px}.rp-stack i{display:block;height:100%}
.rp-dot{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:8px}
.rp-tbl{width:100%;border-collapse:collapse;font-size:13.5px}.rp-tbl th{text-align:left;font-size:12px;color:#6b7b8a;font-weight:600;padding:8px 8px;border-bottom:1px solid #e1e7ed;white-space:nowrap}.rp-tbl td{padding:8px;border-bottom:1px solid #f0f3f6;font-variant-numeric:tabular-nums;white-space:nowrap}.rp-tbl small{color:#7d8b98}
.rp-steps{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}.rp-step{background:#fff;border:1px solid #e1e7ed;border-radius:14px;padding:18px}.rp-step em{display:inline-grid;place-items:center;width:30px;height:30px;border-radius:50%;background:${NAVY};color:#fff;font-style:normal;font-weight:700}.rp-step b{display:block;margin:10px 0 6px;font-size:18px;color:${NAVY}}.rp-step p{margin:0;font-size:14px;line-height:1.55;color:#3c4d5c}
.rp-list{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}.rp-list>div{background:#fff;border:1px solid #e1e7ed;border-radius:14px;padding:16px 18px 16px 62px;position:relative}.rp-list em{position:absolute;left:16px;top:16px;width:32px;height:32px;border-radius:50%;background:${TEAL};color:#fff;display:grid;place-items:center;font-style:normal;font-weight:700}.rp-list b{font-size:17px;color:${NAVY}}.rp-list p{margin:4px 0 0;font-size:14px;line-height:1.55;color:#3c4d5c}
.rp-vs{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:10px}.rp-vs>div{background:#f4f6f8;border-radius:12px;padding:14px}.rp-vs span{font-size:12px;color:#6b7b8a;font-weight:600}.rp-vs b{display:block;font-size:34px;color:${NAVY}}.rp-vs small{color:#6b7b8a}
.rp-wait,.rp-deny{padding:40px;text-align:center;color:#6b7b8a;font-size:15px}.rp-deny{margin:12vh auto;max-width:480px;background:#fff;border-radius:14px}
.rp-nav{display:flex;align-items:center;justify-content:center;gap:14px;padding:10px;background:#fff;border-top:1px solid #e1e7ed}
.rp-nav>button{width:40px;height:36px;border:1px solid #d5dde5;border-radius:9px;background:#fff;font-size:22px;line-height:1;color:${NAVY};cursor:pointer}.rp-nav>button:hover{background:#f1f4f7}
.rp-dots{display:flex;gap:6px;flex-wrap:wrap;justify-content:center}.rp-dots button{width:9px;height:9px;padding:0;border:0;border-radius:50%;background:#cdd6df;cursor:pointer}.rp-dots button.on{background:${NAVY};width:22px;border-radius:5px}
.rp:fullscreen .rp-stage{padding-top:34px}
@media (max-width:900px){.rp-grid2{grid-template-columns:1fr}.rp-steps{grid-template-columns:1fr 1fr}.rp-list{grid-template-columns:1fr}.rp-stage{padding:18px 16px 8px}.rp-top{padding:8px 14px}.rp-brand{font-size:12px}.rp-scroll{max-height:none}}
@media (max-width:560px){.rp-steps{grid-template-columns:1fr}.rp-take{flex-direction:column;gap:8px;font-size:14px}.rp-hb-r{grid-template-columns:96px 1fr auto;font-size:12px}.rp-tbl{font-size:12px}.rp-card{padding:12px;overflow-x:auto}.rp-kpi b{font-size:17px}.rp-vs b{font-size:26px}.rp-brand span{display:none}}
`;
 return {paint};
})();
