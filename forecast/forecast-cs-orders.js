// Pesanan CS -> Forecast (owner 2026-12-01). Pesanan yang dicatat CS di POS (cs.html, koleksi csOrders)
// ditambahkan ke rekap pesanan (pcs-orders) untuk 12 produk inti: per outlet & tanggal ambil, atau ke
// pesanan pabrik bila outlet = 'pabrik'. Pesanan berstatus 'batal' tidak dihitung. Rekap sheet PESANAN
// tetap dipakai; mulai 1 Des 2026 per kue diambil yang terbesar (web vs sheet), sebelumnya dijumlah.
window.ForecastCsOrders=(()=>{
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
 const addD=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 let list=[],version=0,stop=null,memo=null,err=false;
 function start(){
  if(stop||!window.ForecastCsAPI||!window.ForecastAuth)return;
  if(!window.ForecastRolePolicy?.planner?.(window.ForecastAuth.role))return;
  stop=window.ForecastCsAPI.listen(addD(today(),-60),l=>{if(!l){err=true;return;}err=false;list=l.filter(o=>o&&o.status!=='batal'&&Array.isArray(o.items));version++;memo=null;window.dispatchEvent(new Event('forecast-cs-orders'));});
 }
 const timer=setInterval(()=>{start();if(stop)clearInterval(timer);},2000);
 // Jumlah per tanggal|outlet -> qty[12] untuk produk inti.
 function sums(){const m=new Map();for(const o of list)for(const it of o.items){const p=Number(it.p);if(!(p>=0&&p<12))continue;const k=o.date+'|'+o.outlet,a=m.get(k)||Array(12).fill(0);a[p]+=Math.max(0,Math.round(Number(it.q)||0));m.set(k,a);}return m;}
 // Sweet Layer (owner 2026-12-18: "perlakukan seperti kue lainnya"): pesanan CS masuk rekap pesanan Forecast
 // sebagai sl[3] = [150 ml, 300 ml, Tiramisu] per tanggal|outlet.
 const low=s=>String(s||'').trim().toLowerCase();
 function slIdx(it){if(Number(it?.p)>=0)return -1;const t=low(`${it?.n||''} ${it?.label||''}`);if(/tiramisu/.test(t))return 2;
  if(!/sweet\s*layer|(^|\s)choco(late)?(\s|$)/.test(t))return -1;return /150|kecil/.test(t)?0:/300/.test(t)?1:-1;}
 function slSums(){const m=new Map();for(const o of list)for(const it of o.items){const i=slIdx(it);if(i<0)continue;const k=o.date+'|'+o.outlet,a=m.get(k)||[0,0,0];a[i]+=Math.max(0,Math.round(Number(it.q)||0));m.set(k,a);}return m;}
 // Nama produk (Forecast / label stok) -> indeks Sweet Layer, atau null.
 function slIndex(name){const i=slIdx({n:name,p:-1});return i<0?null:i;}
 // Owner 2026-12-01: mulai 1 Des 2026 web = alat input, sheet hanya pencocok. Supaya tidak dobel, per kue dipakai
 // angka TERBESAR antara web dan sheet (selisihnya ditandai di halaman CS › Cocokkan sheet). Sebelumnya dijumlah.
 const WEB_FROM='2026-12-01';
 const add=(e,a)=>{const mx=e.date>=WEB_FROM,f=(v,p)=>mx?Math.max(v,a[p]):v+a[p];const qty=(e.qty||Array(12).fill(0)).map((v,p)=>f(Number.isInteger(v)?v:(e.knownQty?.[p]||0),p));return {...e,qty,knownQty:e.knownQty?e.knownQty.map((v,p)=>f(v||0,p)):undefined,cs:a};};
 function merge(orders){
  if(!orders||!list.length)return orders;if(memo&&memo.src===orders&&memo.v===version)return memo.out;
  const S=sums(),days=(orders.days||[]).slice(),fac=(orders.factoryDays||[]).slice(),cov=new Set(orders.coveredDates||[]);
  for(const [k,a] of S){const [date,id]=k.split('|');cov.add(date);
   if(id==='pabrik'){const i=fac.findIndex(r=>r.date===date);if(i>=0)fac[i]=add(fac[i],a);else fac.push({date,qty:a.slice(),cs:a});continue;}
   const i=days.findIndex(r=>r.date===date&&r.id===id);if(i>=0)days[i]=add(days[i],a);else days.push({date,id,qty:a.slice(),cs:a});}
  for(const [k,a] of slSums()){const [date,id]=k.split('|');cov.add(date);
   if(id==='pabrik'){const i=fac.findIndex(r=>r.date===date);if(i>=0)fac[i]={...fac[i],sl:a};else fac.push({date,qty:Array(12).fill(0),cs:Array(12).fill(0),sl:a});continue;}
   const i=days.findIndex(r=>r.date===date&&r.id===id);if(i>=0)days[i]={...days[i],sl:a};else days.push({date,id,qty:Array(12).fill(0),cs:Array(12).fill(0),sl:a});}
  const out={...orders,days,factoryDays:fac,coveredDates:[...cov].sort(),csVersion:version};memo={src:orders,v:version,out};return out;
 }
 return {merge,start,slIndex,list:()=>list,get version(){return version},get error(){return err}};
})();
