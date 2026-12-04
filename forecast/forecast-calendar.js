// Tab Kalender Event (owner 2026-12-04): menggantikan daftar "Kegiatan 7 hari ke depan" di bawah Dashboard.
// Sumber: INSIGHT_DATA.events (insights.js) + libur nasional bertanggal tetap + musim Natal-Tahun Baru
// (18 Des - 4 Jan, sama dengan aturan lonjakan di Dashboard). Libur bertanggal bergerak (Idul Fitri, dll)
// TIDAK ditebak di sini -- hanya yang pasti.
window.ForecastCalendar=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
 const addD=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const fmt=(d,o)=>new Date(d+'T00:00:00Z').toLocaleDateString('id-ID',{timeZone:'UTC',...o});
 const FIXED={'01-01':'Tahun Baru Masehi','05-01':'Hari Buruh','06-01':'Hari Lahir Pancasila','08-17':'HUT Kemerdekaan RI','12-25':'Hari Natal'};
 const CATS=[['akademik','Akademik',/akademik|wisuda/i],['event','Event & festival',/festival|event/i],['budaya','Budaya',/budaya/i],['olahraga','Olahraga',/olahraga/i],['hari-jadi','Hari jadi daerah',/hari jadi/i],['libur','Libur & musim',/libur/i]];
 const catOf=e=>CATS.find(c=>c[2].test(e.category||''))?.[0]||'event';
 const state={month:null,cat:'all',day:null};
 const outletName=id=>window.OUTLET_INTELLIGENCE?.outlets?.[id]?.name||'';
 let selected='__all__';
 function events(){
  const out=(window.INSIGHT_DATA?.events||[]).map(e=>({...e,cat:catOf(e)}));
  const y0=+today().slice(0,4)-1;
  for(let y=y0;y<=y0+2;y++){for(const [md,t] of Object.entries(FIXED))out.push({id:`lib-${y}-${md}`,title:t,start:`${y}-${md}`,end:`${y}-${md}`,cat:'libur',category:'Libur nasional',fixed:true});
   out.push({id:`nataru-${y}`,title:'Musim libur Natal – Tahun Baru',start:`${y}-12-18`,end:`${y+1}-01-04`,cat:'libur',category:'Musim ramai',season:true,venue:'Semua outlet',note:'Dari data 2025: penjualan mulai naik 18 Des, puncak 24–25 Des, reda setelah 4 Jan.'});}
  return out.sort((a,b)=>a.start.localeCompare(b.start)||a.title.localeCompare(b.title));
 }
 const hints=e=>[...(e.outletHints||[]),...(e.outletHint?[e.outletHint]:[])].filter(Boolean);
 const forOutlet=e=>{if(selected==='__all__')return true;const n=outletName(selected);return e.season||e.fixed||hints(e).includes(n);};
 const okCat=e=>state.cat==='all'||e.cat===state.cat;
 const on=(e,d)=>e.start<=d&&e.end>=d;
 function chip(e,short){return `<button type="button" class="cal-chip ${e.cat}" data-cal-ev="${esc(e.id)}" title="${esc(e.title)}">${esc(short&&e.title.length>26?e.title.slice(0,24)+'…':e.title)}</button>`;}
 function card(e){
  const h=hints(e),when=e.start===e.end?fmt(e.start,{weekday:'short',day:'numeric',month:'short',year:'numeric'}):`${fmt(e.start,{day:'numeric',month:'short'})} – ${fmt(e.end,{day:'numeric',month:'short',year:'numeric'})}`;
  const src=e.sourceUrl||e.source;
  return `<article class="cal-card ${e.cat}" id="cal-${esc(e.id)}"><div class="cal-when"><b>${esc(when)}</b><span class="cal-tag ${e.cat}">${esc(e.category||'')}</span></div><h4>${esc(e.title)}</h4><p>${[e.city,e.venue].filter(Boolean).map(esc).join(' · ')}</p>${h.length?`<p class="cal-out">Outlet terdampak: <b>${h.map(esc).join(', ')}</b></p>`:''}${e.note?`<p class="cal-out">${esc(e.note)}</p>`:''}${e.status||src?`<p class="cal-src">${e.status?esc(e.status):''}${src&&/^https?:/.test(src)?` · <a href="${esc(src)}" target="_blank" rel="noopener noreferrer">${esc(e.sourceName||'sumber')} ↗</a>`:''}</p>`:''}</article>`;
 }
 function view(){
  const t=today(),m=state.month||t.slice(0,7),all=events().filter(e=>forOutlet(e)),list=all.filter(okCat);
  const [y,mo]=m.split('-').map(Number),first=`${m}-01`,n=new Date(Date.UTC(y,mo,0)).getUTCDate(),lead=(new Date(first+'T00:00:00Z').getUTCDay()+6)%7;
  const cells=[];for(let i=0;i<lead;i++)cells.push(null);for(let i=1;i<=n;i++)cells.push(`${m}-${String(i).padStart(2,'0')}`);while(cells.length%7)cells.push(null);
  const grid=cells.map(d=>{if(!d)return '<div class="cal-d out"></div>';const es=list.filter(e=>on(e,d)),wd=new Date(d+'T00:00:00Z').getUTCDay(),lib=es.some(e=>e.fixed),sea=es.some(e=>e.season),evs=es.filter(e=>!e.season);
   return `<div class="cal-d${wd===0||wd===6?' we':''}${d===t?' now':''}${lib?' lib':''}${sea?' sea':''}${state.day===d?' sel':''}" data-cal-day="${d}" role="button" tabindex="0" aria-label="${esc(fmt(d,{weekday:'long',day:'numeric',month:'long'}))}${es.length?`, ${es.length} kegiatan`:''}"><span class="cal-n">${+d.slice(8)}</span><div class="cal-evs">${evs.slice(0,3).map(e=>chip(e,true)).join('')}${evs.length>3?`<small>+${evs.length-3} lagi</small>`:''}</div><i class="cal-dots">${evs.map(e=>`<em class="${e.cat}"></em>`).join('')}</i></div>`;}).join('');
  const inMonth=list.filter(e=>e.start<=`${m}-31`&&e.end>=first),dayList=state.day?list.filter(e=>on(e,state.day)):null;
  const soon=all.filter(e=>!e.season&&e.end>=t&&e.start<=addD(t,7));
  const seasonNow=all.find(e=>e.season&&on(e,t));
  const cats=`<div class="cal-cats" role="group" aria-label="Kategori"><button type="button" data-cal-cat="all" class="${state.cat==='all'?'on':''}">Semua</button>${CATS.map(([k,l])=>`<button type="button" data-cal-cat="${k}" class="${k}${state.cat===k?' on':''}"><i></i>${l}</button>`).join('')}</div>`;
  const prev=`${mo===1?y-1:y}-${String(mo===1?12:mo-1).padStart(2,'0')}`,next=`${mo===12?y+1:y}-${String(mo===12?1:mo+1).padStart(2,'0')}`;
  return `<div class="cal-top"><article class="cal-soon"><span class="micro-label">7 HARI KE DEPAN${selected!=='__all__'?' · '+esc(outletName(selected).toUpperCase()):''}</span>${seasonNow?`<p class="cal-season">🎄 ${esc(seasonNow.title)} sedang berjalan (s.d. ${esc(fmt(seasonNow.end,{day:'numeric',month:'short'}))}).</p>`:''}${soon.length?`<div class="cal-soonlist">${soon.map(e=>`<button type="button" class="cal-soonrow" data-cal-go="${esc(e.id)}" data-cal-month="${e.start.slice(0,7)}"><b>${esc(fmt(e.start<t?t:e.start,{weekday:'short',day:'numeric',month:'short'}))}</b><span><i class="cal-tag ${e.cat}">${esc(e.category||'')}</i>${esc(e.title)}</span><small>${esc([e.city,hints(e).join(', ')].filter(Boolean).join(' · '))}</small></button>`).join('')}</div>`:'<p class="cal-empty">Tidak ada kegiatan terjadwal 7 hari ke depan.</p>'}</article></div>
  <div class="cal-bar"><div class="cal-nav"><button type="button" data-cal-m="${prev}" aria-label="Bulan sebelumnya">‹</button><h3>${esc(fmt(first,{month:'long',year:'numeric'}))}</h3><button type="button" data-cal-m="${next}" aria-label="Bulan berikutnya">›</button>${m!==t.slice(0,7)?`<button type="button" class="cal-today" data-cal-m="${t.slice(0,7)}">Bulan ini</button>`:''}</div>${cats}</div>
  <div class="cal-grid" role="grid"><div class="cal-h">Sen</div><div class="cal-h">Sel</div><div class="cal-h">Rab</div><div class="cal-h">Kam</div><div class="cal-h">Jum</div><div class="cal-h we">Sab</div><div class="cal-h we">Min</div>${grid}</div>
  <p class="cal-legend"><span class="lib">Libur nasional</span><span class="sea">Musim libur Natal–Tahun Baru</span><span class="we">Akhir pekan</span><span class="now">Hari ini</span>Klik tanggal untuk melihat kegiatannya.</p>
  <section class="cal-list"><div class="cal-lhead"><h3>${dayList?esc(fmt(state.day,{weekday:'long',day:'numeric',month:'long',year:'numeric'})):`Kegiatan ${esc(fmt(first,{month:'long',year:'numeric'}))}`}</h3>${dayList?'<button type="button" class="cal-today" data-cal-day-clear>Lihat sebulan</button>':`<span>${inMonth.length} kegiatan</span>`}</div>${(dayList||inMonth).map(card).join('')||'<p class="cal-empty">Belum ada kegiatan tercatat.</p>'}</section>
  <p class="wl-foot">Kegiatan dari riset jadwal kampus, pemda, dan kalender event resmi (bisa berubah; cek sumbernya). Libur yang tanggalnya bergeser tiap tahun (Idul Fitri, Idul Adha, Imlek, dll) belum dimasukkan otomatis. ${selected!=='__all__'?'Filter outlet: hanya kegiatan yang menyebut outlet ini, ditambah libur & musim ramai.':'Pilih outlet di kanan atas untuk melihat kegiatan yang memengaruhi outlet itu saja.'}</p>`;
 }
 function paint(){const el=document.getElementById('cal-root');if(el)el.innerHTML=view();}
 document.addEventListener('click',e=>{if(!e.target.closest?.('#cal-root'))return;
  const mb=e.target.closest('[data-cal-m]'),cb=e.target.closest('[data-cal-cat]'),ev=e.target.closest('[data-cal-ev],[data-cal-go]'),dy=e.target.closest('[data-cal-day]');
  if(mb){state.month=mb.dataset.calM;state.day=null;paint();return;}
  if(cb){state.cat=cb.dataset.calCat;paint();return;}
  if(e.target.closest('[data-cal-day-clear]')){state.day=null;paint();return;}
  if(ev){const id=ev.dataset.calEv||ev.dataset.calGo;if(ev.dataset.calMonth)state.month=ev.dataset.calMonth;const x=events().find(q=>q.id===id);if(x&&!state.month)state.month=x.start.slice(0,7);state.day=null;paint();setTimeout(()=>{const c=document.getElementById('cal-'+id);if(c){c.scrollIntoView({behavior:'smooth',block:'center'});c.classList.add('flash');setTimeout(()=>c.classList.remove('flash'),1600);}},40);return;}
  if(dy){state.day=state.day===dy.dataset.calDay?null:dy.dataset.calDay;paint();if(state.day&&window.innerWidth<720)setTimeout(()=>document.querySelector('#cal-root .cal-list')?.scrollIntoView({behavior:'smooth',block:'start'}),40);}});
 document.addEventListener('keydown',e=>{const d=e.target.closest?.('#cal-root [data-cal-day]');if(d&&(e.key==='Enter'||e.key===' ')){e.preventDefault();d.click();}});
 return {events,render(id){selected=id||'__all__';return `<div class="focus-intro"><h2>Kalender Event</h2><span>Kegiatan, libur, dan musim ramai yang memengaruhi penjualan</span></div><div id="cal-root">${view()}</div>`;}};
})();
