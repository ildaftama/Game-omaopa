// Tab Kalender Event (owner 2026-12-04): menggantikan daftar "Kegiatan 7 hari ke depan" di bawah Dashboard.
// Sumber: INSIGHT_DATA.events (insights.js) + libur nasional bertanggal tetap + musim Natal-Tahun Baru
// (18 Des - 4 Jan, sama dengan aturan lonjakan di Dashboard). Libur bertanggal bergerak (Idul Fitri, dll)
// TIDAK ditebak di sini -- hanya yang pasti.
// Owner 2026-12-04: + event dari sheet tim (sumber 'events' di Pengaturan > Sumber data, dibaca langsung via gviz CSV)
// + event yang diinput forecaster (forecastTransfer to 'kalender-event', isi JSON ringkas di note).
window.ForecastCalendar=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
 const addD=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const fmt=(d,o)=>new Date(d+'T00:00:00Z').toLocaleDateString('id-ID',{timeZone:'UTC',...o});
 const FIXED={'01-01':'Tahun Baru Masehi','05-01':'Hari Buruh','06-01':'Hari Lahir Pancasila','08-17':'HUT Kemerdekaan RI','12-25':'Hari Natal'};
 const CATS=[['akademik','Akademik',/akademik|wisuda/i],['event','Event & festival',/festival|event/i],['budaya','Budaya',/budaya/i],['olahraga','Olahraga',/olahraga/i],['hari-jadi','Hari jadi daerah',/hari jadi/i],['libur','Libur & musim',/libur/i],['internal','Promo & catatan',/promo|catatan/i]];
 const catOf=e=>CATS.find(c=>c[2].test(e.category||''))?.[0]||'event';
 const state={month:null,cat:'all',day:null,form:null,msg:''};
 const outletName=id=>window.OUTLET_INTELLIGENCE?.outlets?.[id]?.name||'';
 let selected='__all__';
 const A=()=>window.ForecastTransferAPI;
 const OUTLET_IDS=()=>Object.entries(window.OUTLET_INTELLIGENCE?.outlets||{}).filter(([k])=>!['pasar-kliwon','banyumanik'].includes(k)).map(([k,v])=>[k,v.name]).sort((a,b)=>a[1].localeCompare(b[1]));
 // ---- Event dari sheet tim ----
 const MON=['januari','februari','maret','april','mei','juni','juli','agustus','september','oktober','november','desember'];
 const KW=[[/undip|pimnas/i,['UNDIP']],[/unnes/i,['UNNES']],[/\buns\b/i,['UNS']],[/\bums\b/i,['UMS']],[/\bumy\b/i,['UMY']],[/\buii\b/i,['Jakal UII','Nusa Indah']],[/uksw|salatiga/i,['UKSW']],[/udinus|\bdinus/i,['UDINUS']],[/walisongo/i,['Ngaliyan']],[/laweyan/i,['Laweyan']],[/upgris/i,['Gajah Raya']],[/unimus/i,['Unimus']],[/nusukan|unisri/i,['Nusukan']],[/nusin|nusa indah|upnv?\b/i,['Nusa Indah']],[/jebres/i,['UNS']],[/ngaliyan/i,['Ngaliyan']],[/sampangan/i,['Sampangan']],[/tajem/i,['Tajem']],[/godean/i,['Godean']],[/magelang/i,['Pemuda, Magelang']],[/makam ?haji/i,['Makamhaji']],[/muntilan/i,['Muntilann']],[/gajah|upgris/i,['Gajah Raya']]];
 const catText=t=>/libur|natal|imlek|idul|isra|mikraj|wafat|nyepi|waisak|kenaikan|cuti bersama|long weekend|tahun baru|maulid|kemerdekaan|lebaran|ramadh?an|puasa/i.test(t)?'libur':/wisuda|wisdua|sidang|sempro|kuliah|semester|\buts\b|\buas\b|pimnas|raport|rapor|ujian|pkkmb|ospek|daring|akademik/i.test(t)?'akademik':/promo|program|bundling|payday|opening|ngasih|diskon|tetangga|\d+\s?k\b/i.test(t)?'internal':'event';
 const CAT_LABEL={akademik:'Akademik',event:'Event',budaya:'Budaya',olahraga:'Olahraga','hari-jadi':'Hari jadi daerah',libur:'Libur',internal:'Promo & catatan'};
 function csv(text){const rows=[];let row=[],f='',q=false;for(let i=0;i<text.length;i++){const c=text[i];if(q){if(c==='"'){if(text[i+1]==='"'){f+='"';i++;}else q=false;}else f+=c;}else if(c==='"')q=true;else if(c===','){row.push(f);f='';}else if(c==='\n'){row.push(f);rows.push(row);row=[];f='';}else if(c!=='\r')f+=c;}if(f||row.length){row.push(f);rows.push(row);}return rows;}
 const dateOf=v=>{const m=String(v||'').match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);if(!m)return null;const mo=MON.indexOf(m[2].toLowerCase());return mo<0?null:`${m[3]}-${String(mo+1).padStart(2,'0')}-${m[1].padStart(2,'0')}`;};
 const keyOf=t=>t.toLowerCase().replace(/[^a-z0-9]+/g,'');
 function parseSheet(rows){
  const raw=[];
  for(const r of rows){const i=r.findIndex((c,k)=>k<2&&dateOf(c));if(i<0)continue;const d=dateOf(r[i]);
   for(const c of [r[i+1],r[i+2]]){let t=String(c||'').replace(/\s+/g,' ').trim();if(!t||/^(-|–)?\s*$/.test(t))continue;let src='';const u=t.match(/https?:\/\/\S+/);if(u){src=u[0];t=t.replace(/(dari:?\s*)?https?:\/\/\S+/i,'').trim();}if(!t||t.length<3||/^dari\b/i.test(t))continue;
    t=t.replace(/^wisuda/i,'Wisuda').replace(/^./,x=>x.toUpperCase());
    let end=d;const sp=t.match(/sampai\s+(?:tgl\.?\s*|tanggal\s*)?(\d{1,2})(?:\s+([A-Za-z]+))?/i);if(sp){const mo=sp[2]?MON.indexOf(sp[2].toLowerCase()):-1;const e=`${d.slice(0,4)}-${mo>=0?String(mo+1).padStart(2,'0'):d.slice(5,7)}-${sp[1].padStart(2,'0')}`;if(e>d&&e<=addD(d,40))end=e;}
    raw.push({d,end,t,src});}}
  const seen=new Set(),uniq=raw.filter(x=>{const k=x.d+'|'+keyOf(x.t);if(seen.has(k))return false;seen.add(k);return true;}).sort((a,b)=>a.d.localeCompare(b.d));
  // Hari berurutan dengan judul sama digabung jadi satu rentang (mis. Wisuda UNDIP 4-7 Nov).
  const out=[],open=new Map();
  for(const x of uniq){const k=keyOf(x.t),o=open.get(k);if(o&&addD(o.end,1)>=x.d){if(x.end>o.end)o.end=x.end;continue;}
   const cat=catText(x.t),h=cat==='libur'?[]:[...new Set(KW.filter(([re])=>re.test(x.t)).flatMap(([,n])=>n))];
   const e={id:'sh-'+x.d+'-'+k.slice(0,24),title:x.t,start:x.d,end:x.end,cat,category:CAT_LABEL[cat],outletHints:h,origin:'sheet',sourceName:'sumber',source:x.src||''};out.push(e);open.set(k,e);}
  return out;
 }
 let sheetEv=[],sheetInfo={state:'idle'},fcEv=null,fcUnsub=null;
 // Bundle privat lama belum memuat sumber 'events' -- pakai bawaan ini sampai Master menyimpan link lain di Pengaturan.
 const EV_DEFAULT={key:'events',label:'Kalender event',url:'https://docs.google.com/spreadsheets/d/184zGYiEuVrUWWO8A-7t4DRbJ2fttv8XMjIaemf3CFTQ/edit',tab:'Data Kalender',tab2:'Kalender Event'};
 function ensureSource(){const D=window.DATA_SOURCES;if(D&&Array.isArray(D.sources)&&!D.sources.some(s=>s.key==='events'))D.sources.push({...EV_DEFAULT});}
 function evSource(){ensureSource();return (window.DATA_SOURCES?.sources||[]).find(s=>s.key==='events')||EV_DEFAULT;}
 async function loadSheet(){
  const s=evSource(),id=s?.url?.match(/\/d\/([a-zA-Z0-9_-]{20,})/)?.[1];if(!id){sheetInfo={state:'none'};return;}
  sheetInfo={state:'loading'};
  try{const tabs=[s.tab||'Data Kalender',s.tab2||''].filter(Boolean);
   const res=await Promise.all(tabs.map(t=>fetch(`https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(t)}`).then(r=>{if(!r.ok)throw Error(r.status);return r.text();}).catch(()=>null)));
   if(res.every(x=>x==null))throw Error('gagal');
   sheetEv=parseSheet(res.filter(Boolean).flatMap(csv));sheetInfo={state:'ok',n:sheetEv.length,at:Date.now(),miss:res.filter(x=>x==null).length};
  }catch{sheetInfo={state:'err'};}
  changed();
 }
 // ---- Event dari forecaster ----
 const decode=d=>{try{const j=JSON.parse(d.note||'{}');if(!j.t||!/^\d{4}-\d{2}-\d{2}$/.test(j.s||''))return null;const names=Object.fromEntries(OUTLET_IDS());const cat=CAT_LABEL[j.c]?j.c:'event';
  return {id:'fc-'+d.id,docId:d.id,title:String(j.t),start:j.s,end:j.e&&j.e>=j.s?j.e:j.s,cat,category:CAT_LABEL[cat],outletIds:(j.o||[]).filter(x=>names[x]),outletHints:(j.o||[]).map(x=>names[x]).filter(Boolean),note:j.n||'',origin:'forecaster',by:d.by,byName:d.name||'',raw:d};}catch{return null;}};
 function startFc(){if(fcUnsub||!A()?.listenEvents||!window.ForecastAuth)return;fcUnsub=A().listenEvents(list=>{fcEv=list?list.map(decode).filter(Boolean):fcEv||[];changed();});}
 const canAdd=()=>!!A()?.canWrite?.();
 const canEditEv=e=>e.origin==='forecaster'&&(A()?.isMaster?.()||(e.by&&e.by===A()?.uid?.()&&canAdd()));
 function packNote(f){const o={t:f.t.slice(0,70),s:f.s,e:f.e>f.s?f.e:undefined,c:f.c,o:f.o.length?f.o.slice(0,6):undefined,n:f.n||undefined};let j=JSON.stringify(o);while(j.length>200&&o.n){o.n=o.n.slice(0,Math.max(0,o.n.length-(j.length-200)-1))||undefined;j=JSON.stringify(o);}while(j.length>200&&o.o?.length){o.o.pop();if(!o.o.length)o.o=undefined;j=JSON.stringify(o);}return j;}
 const nowHM=()=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());
 function formHtml(){const f=state.form,ids=OUTLET_IDS();
  return `<form class="cal-form" data-cal-form><div class="cal-fhead"><h3>${f.docId?'Ubah event':'Tambah event'}</h3><button type="button" class="cal-x" data-cal-cancel aria-label="Tutup">×</button></div>
  <label class="cal-ft">Nama event<input name="t" maxlength="70" required value="${esc(f.t)}" placeholder="mis. Wisuda UNDIP, Penutupan jalan Laweyan"></label>
  <div class="cal-frow"><label>Mulai<input type="date" name="s" required value="${esc(f.s)}"></label><label>Selesai<input type="date" name="e" value="${esc(f.e||f.s)}"></label><label>Kategori<select name="c">${Object.entries(CAT_LABEL).map(([k,l])=>`<option value="${k}" ${f.c===k?'selected':''}>${esc(l)}</option>`).join('')}</select></label></div>
  <fieldset class="cal-fo"><legend>Outlet terdampak <small>(kosongkan bila semua outlet, maks. 6)</small></legend><div>${ids.map(([k,n])=>`<label class="${f.o.includes(k)?'on':''}"><input type="checkbox" name="o" value="${k}" ${f.o.includes(k)?'checked':''}>${esc(n)}</label>`).join('')}</div></fieldset>
  <label class="cal-ft">Catatan <small>(opsional)</small><input name="n" maxlength="80" value="${esc(f.n||'')}" placeholder="mis. sumber info, jam, perkiraan dampak"></label>
  <div class="cal-fact"><button type="submit" class="button fp-primary" ${f.busy?'disabled':''}>${f.busy?'Menyimpan…':'Simpan event'}</button><button type="button" class="button quiet" data-cal-cancel>Batal</button><span role="status">${esc(f.err||'')}</span></div></form>`;}
 function events(){
  const base=(window.INSIGHT_DATA?.events||[]).map(e=>({...e,cat:catOf(e),origin:'riset'}));
  const dup=x=>x.cat==='akademik'&&base.some(b=>b.start<=x.start&&b.end>=x.start&&hints(b).some(h=>x.outletHints.includes(h)));
  const out=[...base,...sheetEv.filter(x=>!dup(x)),...(fcEv||[])];
  const libDays=new Set(out.filter(e=>e.cat==='libur').map(e=>e.start));
  const y0=+today().slice(0,4)-1;
  for(let y=y0;y<=y0+2;y++){for(const [md,t] of Object.entries(FIXED))if(!libDays.has(`${y}-${md}`))out.push({id:`lib-${y}-${md}`,title:t,start:`${y}-${md}`,end:`${y}-${md}`,cat:'libur',category:'Libur nasional',fixed:true});
   out.push({id:`nataru-${y}`,title:'Musim libur Natal – Tahun Baru',start:`${y}-12-18`,end:`${y+1}-01-04`,cat:'libur',category:'Musim ramai',season:true,venue:'Semua outlet',note:'Dari data 2025: penjualan mulai naik 18 Des, puncak 24–25 Des, reda setelah 4 Jan.'});}
  return out.sort((a,b)=>a.start.localeCompare(b.start)||a.title.localeCompare(b.title));
 }
 const hints=e=>[...(e.outletHints||[]),...(e.outletHint?[e.outletHint]:[])].filter(Boolean);
 const slug=x=>String(x).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 let nameIx=null;
 function hintIds(e){if(e.outletIds)return e.outletIds;if(!nameIx){nameIx={};for(const [k,v] of Object.entries(window.OUTLET_INTELLIGENCE?.outlets||{})){nameIx[slug(v.name)]=k;nameIx[k]=k;}}return [...new Set(hints(e).map(h=>nameIx[slug(h)]).filter(Boolean))];}
 // Cakupan event: daftar id outlet, 'all' (libur / tanpa outlet = semua outlet), atau null (outlet tidak dikenal).
 const scope=e=>{const ids=hintIds(e);if(ids.length)return ids;return e.season||e.fixed||e.cat==='libur'||!hints(e).length?'all':null;};
 const forOutlet=e=>{if(selected==='__all__')return true;const sc=scope(e);return sc==='all'||(Array.isArray(sc)&&sc.includes(selected));};
 // ---- Efek event ke penjualan (owner 2026-12-04) ----
 // Hari event dibandingkan "hari biasa": hari yang sama (mis. Sabtu) 1-10 minggu sebelumnya yang tidak
 // ada event untuk outlet itu, diambil 4 terdekat, pakai median. Penjualan = pcs organik ESB (semua produk,
 // dikurangi pesanan). Stok habis menahan angka, jadi kenaikan sebenarnya bisa lebih besar.
 const sumA=a=>(a||[]).reduce((x,y)=>x+(+y||0),0);
 const med=a=>{const b=[...a].sort((x,y)=>x-y),n=b.length;return n?(n%2?b[(n-1)/2]:(b[n/2-1]+b[n/2])/2):null;};
 let IX=null,IXk='',BUSY=null,BUSYk='',FX=new Map();
 function index(){const d=window.PcsPanels?.data?.(),S=d?.sales,O=d?.orders;if(!S?.days?.length)return null;const k=S.updatedAt+'|'+S.days.length+'|'+(O?.updatedAt||'')+'|'+(O?.days?.length||0);if(IX&&IXk===k)return IX;
  const ord=new Map();for(const x of O?.days||[]){const q=x.id+'|'+x.date;ord.set(q,(ord.get(q)||0)+sumA(x.qty));}
  const m=new Map(),tot=new Map();let last='';for(const x of S.days){if(x.complete===false)continue;const v=Math.max(0,sumA(x.qty)-(ord.get(x.id+'|'+x.date)||0));m.set(x.id+'|'+x.date,v);tot.set(x.date,(tot.get(x.date)||0)+v);if(x.date>last)last=x.date;}
  IX={m,tot,last};IXk=k;FX=new Map();BUSY=null;return IX;}
 function busy(){const ev=events(),k=ev.length+'|'+IXk;if(BUSY&&BUSYk===k)return BUSY;BUSY=new Map();const put=(o,d)=>{if(!BUSY.has(o))BUSY.set(o,new Set());BUSY.get(o).add(d);};
  for(const e of ev){if(e.season)continue;const sc=scope(e);if(!sc)continue;for(let d=e.start,i=0;d<=e.end&&i<62;d=addD(d,1),i++){if(sc==='all')put('all',d);else for(const o of sc)put(o,d);}}BUSYk=k;FX=new Map();return BUSY;}
 const val=(o,d)=>o==='all'?IX.tot.get(d):IX.m.get(o+'|'+d);
 function base(o,d){const B=busy(),bo=B.get(o),ba=B.get('all'),xs=[];for(let k=1;k<=10&&xs.length<4;k++){const dd=addD(d,-7*k);if(dd>IX.last||bo?.has(dd)||ba?.has(dd))continue;const v=val(o,dd);if(v!=null&&v>0)xs.push(v);}return xs.length>=2?med(xs):null;}
 // Efek tercatat untuk hari event yang sudah ada datanya.
 function measure(e){if(!index())return null;if(FX.has(e.id))return FX.get(e.id);const sc=scope(e);let r=null;
  if(sc&&e.start<=IX.last){const outs=sc==='all'?['all']:sc,rows=[];let A=0,B=0;
   for(const o of outs){let a=0,b=0,n=0;for(let d=e.start,i=0;d<=e.end&&d<=IX.last&&i<14;d=addD(d,1),i++){const v=val(o,d),bs=base(o,d);if(v==null||bs==null)continue;a+=v;b+=bs;n++;}if(n){rows.push({o,act:a/n,base:b/n,pct:b?a/b-1:0,n});A+=a;B+=b;}}
   if(rows.length&&B>0)r={rows,pct:A/B-1,days:Math.max(...rows.map(x=>x.n))};}
  FX.set(e.id,r);return r;}
 const STOP=new Set(['dan','di','ke','tp','yang','hari','periode','tahap','gelombang','the','gedung','sampai','tgl','kemungkinan','libur','nasional']);
 const simKey=t=>String(t).toLowerCase().replace(/\(.*?\)/g,' ').replace(/[^a-z ]+/g,' ').split(' ').filter(w=>w.length>1&&!STOP.has(w)&&!/^(i|ii|iii|iv|v|vi)$/.test(w)).slice(0,2).join(' ');
 function similar(e){const t=today(),k=simKey(e.title),sc=scope(e),ids=Array.isArray(sc)?sc:[];
  const past=events().filter(x=>x.id!==e.id&&!x.season&&x.end<t&&x.start<e.start);
  let L=past.filter(x=>k&&simKey(x.title)===k),basis='same';
  if(!L.length){L=past.filter(x=>x.cat===e.cat&&(sc==='all'?scope(x)==='all':Array.isArray(scope(x))&&scope(x).some(o=>ids.includes(o))));basis='cat';}
  return {list:L.map(x=>({e:x,m:measure(x)})).filter(x=>x.m).sort((a,b)=>b.e.start.localeCompare(a.e.start)).slice(0,8),basis};}
 // Estimasi untuk event yang belum terjadi: median efek event serupa (per outlet bila ada).
 function estimate(e){if(!index())return null;const sc=scope(e);if(!sc)return null;const {list,basis}=similar(e);if(!list.length)return null;
  const outs=sc==='all'?['all']:sc,day=e.start,rows=[];
  for(const o of outs){const ps=list.map(x=>x.m.rows.find(r=>r.o===o)?.pct).filter(v=>v!=null);const pct=ps.length?med(ps):med(list.map(x=>x.m.pct));const bs=base(o,day);rows.push({o,pct,base:bs,est:bs!=null?bs*(1+pct):null,n:ps.length||list.length});}
  return {rows,pct:med(rows.map(r=>r.pct)),n:list.length,basis,list};}
 const pctTxt=p=>p==null?'—':(p>=0?'+':'−')+Math.abs(Math.round(p*100))+'%';
 const nf=v=>Math.round(v||0).toLocaleString('id-ID');
 const oName=o=>o==='all'?'Semua outlet':outletName(o)||o;
 const okCat=e=>state.cat==='all'||e.cat===state.cat;
 const on=(e,d)=>e.start<=d&&e.end>=d;
 function chip(e,short){return `<button type="button" class="cal-chip ${e.cat}" data-cal-ev="${esc(e.id)}" title="${esc(e.title)}">${esc(short&&e.title.length>26?e.title.slice(0,24)+'…':e.title)}</button>`;}
 function view(){
  const t=today(),m=state.month||t.slice(0,7),all=events().filter(e=>forOutlet(e)),list=all.filter(okCat);
  const [y,mo]=m.split('-').map(Number),first=`${m}-01`,n=new Date(Date.UTC(y,mo,0)).getUTCDate(),lead=(new Date(first+'T00:00:00Z').getUTCDay()+6)%7;
  const cells=[];for(let i=0;i<lead;i++)cells.push(null);for(let i=1;i<=n;i++)cells.push(`${m}-${String(i).padStart(2,'0')}`);while(cells.length%7)cells.push(null);
  const grid=cells.map(d=>{if(!d)return '<div class="cal-d out"></div>';const es=list.filter(e=>on(e,d)),wd=new Date(d+'T00:00:00Z').getUTCDay(),lib=es.some(e=>e.cat==='libur'&&!e.season),sea=es.some(e=>e.season),evs=es.filter(e=>!e.season);
   return `<div class="cal-d${wd===0||wd===6?' we':''}${d===t?' now':''}${lib?' lib':''}${sea?' sea':''}${state.day===d?' sel':''}" data-cal-day="${d}" role="button" tabindex="0" aria-label="${esc(fmt(d,{weekday:'long',day:'numeric',month:'long'}))}${es.length?`, ${es.length} kegiatan`:''}"><span class="cal-n">${+d.slice(8)}</span><div class="cal-evs">${evs.slice(0,3).map(e=>chip(e,true)).join('')}${evs.length>3?`<small>+${evs.length-3} lagi</small>`:''}</div><i class="cal-dots">${evs.map(e=>`<em class="${e.cat}"></em>`).join('')}</i></div>`;}).join('');
  const soon=all.filter(e=>!e.season&&e.end>=t&&e.start<=addD(t,7));
  const seasonNow=all.find(e=>e.season&&on(e,t));
  const cats=`<div class="cal-cats" role="group" aria-label="Kategori"><button type="button" data-cal-cat="all" class="${state.cat==='all'?'on':''}">Semua</button>${CATS.map(([k,l])=>`<button type="button" data-cal-cat="${k}" class="${k}${state.cat===k?' on':''}"><i></i>${l}</button>`).join('')}</div>`;
  const prev=`${mo===1?y-1:y}-${String(mo===1?12:mo-1).padStart(2,'0')}`,next=`${mo===12?y+1:y}-${String(mo===12?1:mo+1).padStart(2,'0')}`;
  return `<div class="cal-top"><article class="cal-soon"><span class="micro-label">7 HARI KE DEPAN${selected!=='__all__'?' · '+esc(outletName(selected).toUpperCase()):''}</span>${seasonNow?`<p class="cal-season">🎄 ${esc(seasonNow.title)} sedang berjalan (s.d. ${esc(fmt(seasonNow.end,{day:'numeric',month:'short'}))}).</p>`:''}${soon.length?`<div class="cal-soonlist">${soon.map(e=>`<button type="button" class="cal-soonrow" data-cal-go="${esc(e.id)}" data-cal-month="${e.start.slice(0,7)}"><b>${esc(fmt(e.start<t?t:e.start,{weekday:'short',day:'numeric',month:'short'}))}</b><span><i class="cal-tag ${e.cat}">${esc(e.category||'')}</i>${esc(e.title)}</span><small>${esc([e.city,hints(e).join(', ')].filter(Boolean).join(' · '))}</small></button>`).join('')}</div>`:'<p class="cal-empty">Tidak ada kegiatan terjadwal 7 hari ke depan.</p>'}</article></div>
  <div class="cal-bar"><div class="cal-nav"><button type="button" data-cal-m="${prev}" aria-label="Bulan sebelumnya">‹</button><h3>${esc(fmt(first,{month:'long',year:'numeric'}))}</h3><button type="button" data-cal-m="${next}" aria-label="Bulan berikutnya">›</button>${m!==t.slice(0,7)?`<button type="button" class="cal-today" data-cal-m="${t.slice(0,7)}">Bulan ini</button>`:''}${canAdd()?`<button type="button" class="cal-add" data-cal-add>+ Tambah event</button>`:''}</div>${cats}</div>${state.msg?`<p class="cal-msg">${esc(state.msg)}</p>`:''}${state.form?formHtml():''}
  <div class="cal-grid" role="grid"><div class="cal-h">Sen</div><div class="cal-h">Sel</div><div class="cal-h">Rab</div><div class="cal-h">Kam</div><div class="cal-h">Jum</div><div class="cal-h we">Sab</div><div class="cal-h we">Min</div>${grid}</div>
  <p class="cal-legend"><span class="lib">Libur nasional</span><span class="sea">Musim libur Natal–Tahun Baru</span><span class="we">Akhir pekan</span><span class="now">Hari ini</span>Klik event atau tanggal untuk melihat rincian & efeknya ke penjualan.</p>
  <p class="wl-foot">${sheetInfo.state==='ok'?`Sheet kalender tim: ${sheetInfo.n} event dimuat${sheetInfo.miss?' (1 tab tidak terbaca)':''}. `:sheetInfo.state==='loading'?'Memuat sheet kalender tim… ':sheetInfo.state==='err'?'Sheet kalender tim belum bisa dibaca (cek link di Pengaturan › Data › Sumber data dan akses "siapa saja yang punya link"). ':''}${fcEv?`${fcEv.length} event diinput forecaster. `:''}Kegiatan lain dari riset jadwal kampus, pemda, dan kalender event resmi (bisa berubah; cek sumbernya). Libur bergeser (Idul Fitri, Imlek, dll) hanya tampil bila ada di sheet atau diinput forecaster. ${selected!=='__all__'?'Filter outlet: hanya kegiatan yang menyebut outlet ini, ditambah libur & musim ramai.':'Pilih outlet di kanan atas untuk melihat kegiatan yang memengaruhi outlet itu saja.'}</p>`;
 }
 function paint(){const el=document.getElementById('cal-root');if(el)el.innerHTML=view();}
 document.addEventListener('click',e=>{if(!e.target.closest?.('#cal-root'))return;
  const mb=e.target.closest('[data-cal-m]'),cb=e.target.closest('[data-cal-cat]'),ev=e.target.closest('[data-cal-ev],[data-cal-go]'),dy=e.target.closest('[data-cal-day]');
  if(e.target.closest('[data-cal-add]')){state.form={t:'',s:state.day||today(),e:'',c:'event',o:selected!=='__all__'?[selected]:[],n:''};state.msg='';paint();setTimeout(()=>document.querySelector('#cal-root [data-cal-form] input[name=t]')?.focus(),30);return;}
  if(e.target.closest('[data-cal-cancel]')){state.form=null;paint();return;}
  const ed=e.target.closest('[data-cal-edit]'),dl=e.target.closest('[data-cal-del]');
  if(ed){const x=(fcEv||[]).find(q=>q.docId===ed.dataset.calEdit);if(x){state.form={docId:x.docId,raw:x.raw,t:x.title,s:x.start,e:x.end,c:x.cat,o:[...x.outletIds],n:x.note};state.msg='';paint();document.querySelector('#cal-root [data-cal-form]')?.scrollIntoView({behavior:'smooth',block:'center'});}return;}
  if(dl){const x=(fcEv||[]).find(q=>q.docId===dl.dataset.calDel);if(x&&confirm(`Hapus event "${x.title}"?`)){A().remove(x.docId).then(()=>{state.msg='Event dihapus.';paint();}).catch(()=>{state.msg='Event belum terhapus. Coba lagi atau minta Master.';paint();});}return;}
  if(mb){state.month=mb.dataset.calM;state.day=null;paint();return;}
  if(cb){state.cat=cb.dataset.calCat;paint();return;}
  if(ev){openEv(ev.dataset.calEv||ev.dataset.calGo);return;}
  if(dy){state.day=dy.dataset.calDay;paint();openDay(dy.dataset.calDay);}});
 document.addEventListener('change',e=>{const c=e.target.closest?.('#cal-root [data-cal-form] input[name=o]');if(c)c.closest('label').classList.toggle('on',c.checked);const s=e.target.closest?.('#cal-root [data-cal-form] input[name=s]');if(s){const en=s.form.elements.e;if(!en.value||en.value<s.value)en.value=s.value;}});
 document.addEventListener('submit',async e=>{const f=e.target.closest?.('#cal-root [data-cal-form]');if(!f)return;e.preventDefault();const F=state.form;if(!F||F.busy)return;
  const v={t:f.elements.t.value.replace(/\s+/g,' ').trim(),s:f.elements.s.value,e:f.elements.e.value||f.elements.s.value,c:f.elements.c.value,o:[...f.querySelectorAll('input[name=o]:checked')].map(x=>x.value),n:f.elements.n.value.replace(/\s+/g,' ').trim()};
  Object.assign(F,v);const bad=!v.t?'Nama event wajib diisi.':!/^\d{4}-\d{2}-\d{2}$/.test(v.s)?'Tanggal mulai wajib diisi.':v.e<v.s?'Tanggal selesai tidak boleh sebelum mulai.':v.e>addD(v.s,60)?'Rentang maksimal 60 hari.':v.o.length>6?'Pilih maksimal 6 outlet (kosongkan bila semua outlet).':'';
  if(bad){F.err=bad;paint();return;}
  F.busy=true;F.err='';paint();
  const rec={date:F.raw?.date||today(),time:F.raw?.time||nowHM(),from:'forecaster',to:'kalender-event',items:{0:1},note:packNote(v)};
  try{if(F.docId)await A().update(F.docId,rec);else await A().add(rec);state.form=null;state.month=v.s.slice(0,7);state.day=null;state.msg=F.docId?'Event diperbarui.':'Event tersimpan dan langsung terlihat oleh seluruh tim.';}
  catch{F.busy=false;F.err='Belum tersimpan — akun ini mungkin belum punya akses menulis. Coba lagi.';}
  paint();});
 // ---- Popup rincian event ----
 function closeModal(){document.querySelector('.cal-modal')?.remove();document.removeEventListener('keydown',escClose);}
 function escClose(e){if(e.key==='Escape')closeModal();}
 function modal(html){closeModal();const w=document.createElement('div');w.className='cal-modal';w.innerHTML=`<div class="cal-mbox" role="dialog" aria-modal="true">${html}</div>`;document.body.appendChild(w);document.addEventListener('keydown',escClose);w.querySelector('.cal-mx')?.focus();}
 const rangeTxt=e=>e.start===e.end?fmt(e.start,{weekday:'long',day:'numeric',month:'long',year:'numeric'}):`${fmt(e.start,{weekday:'short',day:'numeric',month:'short'})} – ${fmt(e.end,{weekday:'short',day:'numeric',month:'short',year:'numeric'})}`;
 function whenTag(e){const t=today();if(e.end<t)return ['past','Sudah lewat'];if(e.start<=t)return ['now','Sedang berlangsung'];const n=Math.round((Date.parse(e.start)-Date.parse(t))/864e5);return ['soon',n===1?'Besok':n+' hari lagi'];}
 function effectHtml(e){
  if(!window.PcsPanels?.data?.()?.sales)return '<p class="cal-empty">Data penjualan sedang dimuat…</p>';
  const sc=scope(e);if(!sc)return '<p class="cal-empty">Outlet terdampak belum dikenali, jadi efeknya belum bisa dihitung.</p>';
  const m=measure(e),est=e.end>=IX.last||!m?estimate(e):null;let h='';
  if(m){h+=`<div class="cal-fx-head"><b class="${m.pct>=0?'up':'dn'}">${pctTxt(m.pct)}</b><span>tercatat ${m.days} hari event dibanding hari biasa</span></div><table class="cal-fx"><thead><tr><th>Outlet</th><th>Hari biasa</th><th>Saat event</th><th>Selisih</th></tr></thead><tbody>${m.rows.sort((a,b)=>b.pct-a.pct).map(r=>`<tr><td>${esc(oName(r.o))}</td><td>${nf(r.base)} pcs</td><td>${nf(r.act)} pcs</td><td class="${r.pct>=0?'up':'dn'}">${r.act-r.base>=0?'+':'−'}${nf(Math.abs(r.act-r.base))} <small>${pctTxt(r.pct)}</small></td></tr>`).join('')}</tbody></table>`;}
  if(est){h+=`<div class="cal-fx-head est"><b class="${est.pct>=0?'up':'dn'}">${pctTxt(est.pct)}</b><span>estimasi${m?' untuk hari berikutnya':''} · dari ${est.n} event ${est.basis==='same'?'serupa':'sekategori di outlet yang sama'} sebelumnya</span></div><table class="cal-fx"><thead><tr><th>Outlet</th><th>Hari biasa</th><th>Estimasi</th><th>Naik</th></tr></thead><tbody>${est.rows.map(r=>`<tr><td>${esc(oName(r.o))}</td><td>${r.base!=null?nf(r.base)+' pcs':'—'}</td><td>${r.est!=null?nf(r.est)+' pcs':'—'}</td><td class="${r.pct>=0?'up':'dn'}">${r.est!=null?(r.est-r.base>=0?'+':'−')+nf(Math.abs(r.est-r.base)):''} <small>${pctTxt(r.pct)}</small></td></tr>`).join('')}</tbody></table>`;}
  if(!m&&!est)h='<p class="cal-empty">Belum ada event serupa yang tercatat. Efeknya akan tercatat otomatis setelah event ini lewat.</p>';
  const sim=(est||{list:similar(e).list}).list;
  if(sim?.length)h+=`<div class="cal-sim"><span>Event serupa sebelumnya</span>${sim.slice(0,5).map(x=>`<button type="button" data-cal-ev="${esc(x.e.id)}"><em>${esc(fmt(x.e.start,{day:'numeric',month:'short',year:'numeric'}))}</em>${esc(x.e.title)}<b class="${x.m.pct>=0?'up':'dn'}">${pctTxt(x.m.pct)}</b></button>`).join('')}</div>`;
  return h+'<p class="cal-fxnote">Hari biasa = rata-rata hari yang sama (mis. Sabtu) di 4 minggu terdekat sebelumnya tanpa event. Angka = pcs terjual semua produk tanpa pesanan; kalau stok habis, kenaikan sebenarnya bisa lebih besar.</p>';}
 function openEv(id){const e=events().find(x=>x.id===id);if(!e)return;const sc=scope(e),[wk,wl]=whenTag(e),src=e.sourceUrl||e.source,days=Math.round((Date.parse(e.end)-Date.parse(e.start))/864e5)+1;
  modal(`<div class="cal-mhead ${e.cat}"><div><span class="cal-tag ${e.cat}">${esc(e.category||'')}</span><span class="cal-when-tag ${wk}">${wl}</span><h3>${esc(e.title)}</h3><p>${esc(rangeTxt(e))}${days>1?` · ${days} hari`:''}</p></div><button type="button" class="cal-mx" data-cal-close aria-label="Tutup">×</button></div>
  <dl class="cal-dl">${e.city||e.venue?`<dt>Tempat</dt><dd>${[e.city,e.venue].filter(Boolean).map(esc).join(' · ')}</dd>`:''}<dt>Outlet terdampak</dt><dd>${sc==='all'?'Semua outlet':Array.isArray(sc)?sc.map(o=>`<b>${esc(oName(o))}</b>`).join(', '):esc(hints(e).join(', '))}</dd>${e.note?`<dt>Catatan</dt><dd>${esc(e.note)}</dd>`:''}${e.evidence?`<dt>Keterangan</dt><dd>${esc(e.evidence)}</dd>`:''}<dt>Sumber</dt><dd><span class="cal-orig ${e.origin||''}">${e.origin==='forecaster'?'Diinput '+esc(e.byName||'forecaster'):e.origin==='sheet'?'Sheet kalender tim':e.fixed?'Libur nasional':e.season?'Pola penjualan':'Riset web'}</span>${e.status?' · '+esc(e.status):''}${src&&/^https?:/.test(src)?` · <a href="${esc(src)}" target="_blank" rel="noopener noreferrer">${esc(e.sourceName||'buka sumber')} ↗</a>`:''}</dd></dl>
  <section class="cal-fxbox"><h4>Efek ke penjualan</h4>${e.season?`<p class="cal-empty">${esc(e.note||'')}</p>`:effectHtml(e)}</section>
  ${canEditEv(e)&&document.getElementById('cal-root')?`<div class="cal-acts"><button type="button" data-cal-edit="${esc(e.docId)}">Ubah</button><button type="button" data-cal-del="${esc(e.docId)}">Hapus</button></div>`:''}`);}
 function openDay(d){const L=events().filter(e=>on(e,d)&&forOutlet(e));
  modal(`<div class="cal-mhead"><div><h3>${esc(fmt(d,{weekday:'long',day:'numeric',month:'long',year:'numeric'}))}</h3><p>${L.length?L.length+' kegiatan':'Tidak ada kegiatan'}</p></div><button type="button" class="cal-mx" data-cal-close aria-label="Tutup">×</button></div>
  <div class="cal-daylist">${L.map(e=>{const sc=scope(e),m=e.season?null:measure(e),est=!m&&!e.season?estimate(e):null,fx=m?`<b class="${m.pct>=0?'up':'dn'}">${pctTxt(m.pct)}</b><small>tercatat</small>`:est?`<b class="${est.pct>=0?'up':'dn'}">${pctTxt(est.pct)}</b><small>estimasi</small>`:'';
   return `<button type="button" class="cal-dayrow ${e.cat}" data-cal-ev="${esc(e.id)}"><span><i class="cal-tag ${e.cat}">${esc(e.category||'')}</i>${esc(e.title)}<small>${esc(sc==='all'?'Semua outlet':Array.isArray(sc)?sc.map(oName).join(', '):hints(e).join(', '))}</small></span><span class="cal-dfx">${fx}</span></button>`;}).join('')||'<p class="cal-empty">Tidak ada event di tanggal ini.</p>'}</div>
  ${canAdd()&&document.getElementById('cal-root')?`<div class="cal-acts"><button type="button" data-cal-add-day="${d}">+ Tambah event di tanggal ini</button></div>`:''}`);}
 document.addEventListener('click',e=>{const box=e.target.closest?.('.cal-modal');if(!box)return;
  if(e.target===box||e.target.closest('[data-cal-close]')){closeModal();return;}
  const ev=e.target.closest('[data-cal-ev]');if(ev){openEv(ev.dataset.calEv);return;}
  const ad=e.target.closest('[data-cal-add-day]');if(ad){closeModal();state.form={t:'',s:ad.dataset.calAddDay,e:'',c:'event',o:selected!=='__all__'?[selected]:[],n:''};state.msg='';paint();document.querySelector('#cal-root [data-cal-form]')?.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>document.querySelector('#cal-root [data-cal-form] input[name=t]')?.focus({preventScroll:true}),300);return;}
  const ed=e.target.closest('[data-cal-edit]'),dl=e.target.closest('[data-cal-del]');
  if(ed){closeModal();const x=(fcEv||[]).find(q=>q.docId===ed.dataset.calEdit);if(x){state.form={docId:x.docId,raw:x.raw,t:x.title,s:x.start,e:x.end,c:x.cat,o:[...x.outletIds],n:x.note};state.msg='';paint();document.querySelector('#cal-root [data-cal-form]')?.scrollIntoView({behavior:'smooth',block:'center'});}return;}
  if(dl){const x=(fcEv||[]).find(q=>q.docId===dl.dataset.calDel);if(x&&confirm(`Hapus event "${x.title}"?`)){closeModal();A().remove(x.docId).then(()=>{state.msg='Event dihapus.';paint();}).catch(()=>{state.msg='Event belum terhapus. Coba lagi atau minta Master.';paint();});}}});
 // ---- Untuk rencana Forecast: event pada tanggal kiriman ----
 let lastSig='';
 function changed(){paint();const sig=(sheetInfo.n||0)+'|'+(fcEv?fcEv.map(x=>x.docId+x.raw?.note).join():'');if(sig!==lastSig){lastSig=sig;window.dispatchEvent(new Event('forecast-calendar-changed'));}}
 function warm(){if(sheetInfo.state==='idle')loadSheet();startFc();}
 function forDate(d){warm();const L=events().filter(e=>!e.season&&on(e,d)&&scope(e));return L.map(e=>{const sc=scope(e),est=estimate(e),m=d<=IX?.last?measure(e):null;return {e,scope:sc,est,m,pct:est?.pct??m?.pct??null};});}
 function outletMarks(d){const out=new Map();for(const x of forDate(d)){const ids=x.scope==='all'?['all']:x.scope;for(const o of ids){const r=x.est?.rows.find(q=>q.o===o)||x.m?.rows.find(q=>q.o===o);if(!out.has(o))out.set(o,[]);out.get(o).push({e:x.e,pct:r?.pct??x.pct,base:r?.base??null,est:r?.est??null});}}return out;}
 window.addEventListener('forecast-data-refreshed',()=>{if(sheetInfo.state==='ok'&&Date.now()-sheetInfo.at>30*60e3)loadSheet();});
 document.addEventListener('keydown',e=>{const d=e.target.closest?.('#cal-root [data-cal-day]');if(d&&(e.key==='Enter'||e.key===' ')){e.preventDefault();d.click();}});
 
 return {events,ensureSource,forDate,outletMarks,open:openEv,openDay,pctTxt,render(id){selected=id||'__all__';if(sheetInfo.state==='idle')setTimeout(loadSheet,0);startFc();return `<div class="focus-intro"><h2>Kalender Event</h2><span>Kegiatan, libur, dan musim ramai yang memengaruhi penjualan</span></div><div id="cal-root">${view()}</div>`;}};
})();
