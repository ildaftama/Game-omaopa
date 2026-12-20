// POS pesanan CS (owner 2026-12-01). Halaman terpisah dari Forecast (cs.html) dengan login yang sama.
// Alur kasir: pilih menu (topping lewat jendela) -> keranjang -> "Lanjut" isi data pelanggan & bayar -> simpan.
// Menu & harga mengikuti ESB (cs-menu-catalog.json dari workflow "Katalog menu ESB"). Pesanan disimpan di
// Firestore csOrders dan dibaca web Forecast. Sejak Desember 2026 web = alat input; sheet PESANAN hanya
// dicocokkan (csSheet/{YYYY-MM}, dikirim sinkron per jam) dan selisihnya diberi tanda.
import {initializeApp,getApps,getApp} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,signOut} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-auth.js';
import {getFirestore,initializeFirestore,persistentLocalCache,persistentMultipleTabManager,doc,getDoc,getDocs,setDoc,collection,query,where,orderBy,limit,onSnapshot,addDoc,updateDoc,deleteDoc,deleteField,serverTimestamp,Timestamp} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js';

const app=getApps().length?getApp():initializeApp({apiKey:'AIzaSyAJ8gae4YgP8FOk1VAA6EC2dFlwhzhV9wg',authDomain:'oma-opa-game.firebaseapp.com',projectId:'oma-opa-game',appId:'1:737187594894:web:07e8fdd4dbb2e5fa903fdf'});
const auth=getAuth(app),db=(()=>{try{return initializeFirestore(app,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});}catch{return getFirestore(app);}})(),DOMAIN='forecast.omaopa.fun',SHEET_FROM='2026-12-01';
const $=id=>document.getElementById(id),root=$('cs-root');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf=v=>Math.round(v||0).toLocaleString('id-ID'),rp=v=>'Rp'+nf(v);
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
const addD=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
const dLabel=d=>{const t=today();if(d===t)return 'Hari ini';if(d===addD(t,1))return 'Besok';if(d===addD(t,2))return 'Lusa';if(d===addD(t,-1))return 'Kemarin';return new Date(d+'T00:00:00Z').toLocaleDateString('id-ID',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});};
const nowWib=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date()).replace(' ','T');
const recvLabel=r=>{if(!r)return '';const [d,t]=String(r).split('T');return `${dLabel(d)}${t?' '+t.slice(0,5).replace(':','.'):''}`;};
// Owner 2026-12-19: daftar pesanan diurutkan dari yang terbaru masuk (jam "masuk" yang diisi CS, bila kosong waktu dicatat).
const atMs=o=>o?.at?.toMillis?.()??(o?.at?.seconds?o.at.seconds*1000:0);
const inMs=o=>{const r=String(o?.recv||'');if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(r)){const v=Date.parse(r.slice(0,16)+':00+07:00');if(v)return v;}return atMs(o);};
const when=t=>{const ms=t?.toMillis?.()??(t?.seconds?t.seconds*1000:0);if(!ms)return '';return new Date(ms).toLocaleString('id-ID',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Jakarta'}).replace(',','');};

// ---------- Loading (gaya pemuat Forecast) ----------
const STEPS=['Memeriksa akun','Memuat menu ESB','Memuat pesanan','Mencocokkan sheet'];
function loader(step,done=false){
 let el=$('cs-loader');if(!el){el=document.createElement('div');el.id='cs-loader';el.className='cs-loader';document.body.appendChild(el);}
 if(done){el.classList.add('out');setTimeout(()=>el.remove(),350);return;}
 const pct=Math.round((step+1)/STEPS.length*100);
 el.innerHTML=`<div class="cs-lbox"><img src="logo-omaopa.webp?v=20261105-desktop-1" alt="" width="56" height="56"><b>Membuka Pesanan CS</b><div class="cs-lbar"><i style="width:${pct}%"></i></div><ol>${STEPS.map((s,i)=>`<li class="${i<step?'done':i===step?'on':''}">${s}</li>`).join('')}</ol></div>`;
}
loader(0);

// ---------- Outlet ----------
const OUTLETS=[['ambarawa','Ambarawa'],['boyolali','Boyolali'],['gajah-raya','Chiffon Gajah Raya'],['godean','Godean'],['jakal-uii','Jakal UII'],['uns','Jebres'],['karanganyar','Karanganyar'],['laweyan','Laweyan'],['pemuda-magelang','Magelang'],['makamhaji','Makam Haji'],['merbabu','Merbabu Klaten'],['ums','UMS'],['muntilann','Muntilan'],['ngaliyan','Ngaliyan'],['nusa-indah','Nusa Indah'],['nusukan','Nusukan'],['rajawali','Rajawali Klaten'],['sampangan','Sampangan'],['sragen','Sragen'],['sukoharjo','Sukoharjo'],['tajem','Tajem'],['temanggung','Temanggung'],['udinus','UDINUS'],['uksw','UKSW'],['umy','UMY'],['undip','UNDIP'],['unimus','UNIMUS'],['unnes','UNNES']].sort((a,b)=>a[1].localeCompare(b[1]));
// Pembagian 3 area operasional (sama dengan Dashboard Forecast) + Pabrik.
const AREAS=[['Area 1','Jogja · Klaten · Magelang',['godean','umy','jakal-uii','nusa-indah','tajem','merbabu','rajawali','pemuda-magelang','muntilann','temanggung']],['Area 2','Solo · Sukoharjo · Sragen',['uns','ums','makamhaji','nusukan','laweyan','sukoharjo','sragen','karanganyar','boyolali']],['Area 3','Semarang · Salatiga · Ambarawa',['gajah-raya','udinus','unnes','undip','sampangan','unimus','ngaliyan','uksw','ambarawa']]];
const areaOfOutlet=id=>id==='pabrik'?'Pabrik':(AREAS.find(a=>a[2].includes(id))||[''])[0];
const FACTORY='pabrik',outletName=id=>id===FACTORY?'Pabrik':!id?'Outlet belum jelas':(OUTLETS.find(o=>o[0]===id)||[,id])[1];

// ---------- Menu (nama persis ESB) ----------
const CORE=['Ogura Cheese','Ogura Chocolate','Malmil Cheese','Malmil Chocolate','Mini Cheese','Mini Coklat','Mini Durian','Chiffon Keju','Chiffon Ekstra Keju','Chiffon Butter','Chiffon Lite Ekstra Keju','Chiffon Lite Keju'];
const CATS=[['all','Semua'],['ogura','Ogura'],['malmil','Malmil'],['chiffon','Chiffon'],['mini','Mini Ogura'],['roti','Roti'],['sweet','Sweet Layer'],['lain','Biskuit'],['paket','Paket'],['minum','Minuman'],['aks','Lilin & Hadiah'],['tambahan','Menu tambahan (ESB)']];
// Owner 2026-12-02: CS bisa mengatur menu sendiri (harga, nama tampil, kategori). Nilai ESB = base; timpaan CS
// disimpan di csConfig/pos (prices/names/move, kunci = nama ESB huruf kecil) dan menang atas harga ESB.
// Owner 2026-12-02: kategori TOPPING (Topping Ogura, Topping Malmil, atau buatan CS "untuk" kategori menu tertentu).
// Isinya tidak tampil sebagai tile, tapi muncul di jendela topping saat memilih menu kategori yang dilayani.
const TOP_CATS=[['top-ogura','Topping Ogura','ogura'],['top-malmil','Topping Malmil','malmil']];
const catExists=k=>CATS.some(c=>c[0]===k&&k!=='all')||TOP_CATS.some(c=>c[0]===k)||(cfg().cats||[]).some(c=>c?.key===k);
function topCats(all){const c=cfg(),hid=new Set(c.hiddenCats||[]),nm=c.catNames||{};
 return [...TOP_CATS.map(([k,l,f])=>[k,String(nm[k]||'').trim()||l,f]),...(c.cats||[]).filter(x=>x&&x.key&&x.label&&x.for).map(x=>[x.key,String(x.label),x.for])].filter(([k])=>all||!hid.has(k));}
const serveOf=k=>topCats(true).find(c=>c[0]===k)?.[2]||null,isTopCat=k=>!!serveOf(k);
// all=true: termasuk kategori yang disembunyikan (untuk layar Atur menu).
function cats(all){const c=cfg(),hid=new Set(c.hiddenCats||[]),nm=c.catNames||{};
 const base=CATS.slice(1).map(([k,l])=>[k,String(nm[k]||'').trim()||l]),extra=(c.cats||[]).filter(x=>x&&x.key&&x.label&&!x.for).map(x=>[x.key,String(x.label)]);
 return [CATS[0],...[...base,...extra].filter(([k])=>all||!hid.has(k))];}
const famOf=k=>{const c=(cfg().cats||[]).find(x=>x?.key===k)?.color||cfg().catColors?.[k]||FAM[k]||'#8592a0';return /^#[0-9a-f]{3,8}$/i.test(String(c))?c:'#8592a0';};
const M=(cat,name,price,p=-1,top=null,label=null)=>{const key=name.toLowerCase();return {id:name,key,name,p,top,base:price,baseLabel:label||name,baseCat:cat,
 get price(){const v=Number(cfg().prices?.[key]);return v>0?v:this.base;},set price(v){this.base=v;},
 get label(){return String(cfg().names?.[key]||'').trim()||this.baseLabel;},get cat(){const c=cfg().move?.[key];return c&&catExists(c)?c:this.baseCat;}};};
const MENU=[
 M('ogura','Ogura Cheese',37000,0,'ogura'),M('ogura','Ogura Chocolate',37000,1,'ogura'),
 M('malmil','Malmil Cheese',13000,2,'malmil'),M('malmil','Malmil Chocolate',13000,3,'malmil'),M('malmil','Malmil Cheese Less Sugar',13000,-1,'malmil','Malmil Cheese LS'),M('malmil','Malmil Chocolate Less Sugar',13000,-1,'malmil','Malmil Choco LS'),
 M('chiffon','Chiffon Classic Keju',34000,7,null,'Chiffon Keju'),M('chiffon','Chiffon Classic Ekstra Keju',35000,8,null,'Chiffon Ekstra Keju'),M('chiffon','Chiffon Classic Buttermilk',34000,9,null,'Chiffon Butter'),M('chiffon','Chiffon Lite Ekstra Keju',19000,10),M('chiffon','Chiffon Lite Keju',17000,11),
 M('mini','Mini Satuan - Cheese',6300,4,null,'Mini Cheese'),M('mini','Mini Satuan - Coklat',6300,5,null,'Mini Coklat'),M('mini','Mini Satuan - Durian',6300,6,null,'Mini Durian'),M('mini','Box Mini',300),
 M('roti','Roti Sosis',6500),M('roti','Roti Abon',7000),M('roti','Roti Coklat',5500),M('roti','Roti Coklat Keju',6000),M('roti','Roti Pisang Coklat',6000),M('roti','Roti Vanilla',6000),
 M('tambahan','Sweet Layer Chocolate 150 ml',14000,-1,null,'Sweet Layer Chocolate 150 ml (ESB)'),M('tambahan','Sweet Layer Chocolate 300 ml',25000,-1,null,'Sweet Layer Chocolate 300 ml (ESB)'),M('lain','Oma Opa Biscuits Original',36000,-1,null,'Biscuits Original'),
 M('paket','Paket Oleh-Oleh Ogura Cheese',33500,0),M('paket','Paket Oleh-Oleh Ogura Choco',33500,1),M('paket','Paket Cemal-Cemil Malmil Cheese',11500,2),M('paket','Paket Cemal-Cemil Malmil Choco',11500,3),M('paket','Bundling Malmil Cheese',12000,2),M('paket','Bundling Malmil Choco',12000,3),M('paket','Box Oleh-Oleh',10000),
 M('minum','Air Mineral 600 ml',4000),M('minum','Cimory',7500),M('minum','Cimory Yogurt',4500),M('minum','Teh Pucuk',4000),M('minum','Golda Kopi',4000),
 M('aks','Lilin',2000),M('aks','Topper',2500),M('aks','Korek',1000),M('aks','Kartu Ucapan',3000),M('aks','Stiker Birthday',2000),M('aks','Stiker Graduation',2000),M('aks','Stiker Love',2000),M('aks','Stiker Tulisan',1000),M('aks','Stiker Karakter',1000),M('aks','Bunga Kecil',5000),M('aks','Bunga Sedang',8000),M('aks','Bunga Besar',10000),M('aks','Pita Peniti',2000),M('aks','Charge Pisah Topping',1000),
];
const T=(name,price,label)=>{const key=name.toLowerCase();return {name,key,baseLabel:label,get label(){return String(cfg().names?.[key]||'').trim()||this.baseLabel;},base:price,get price(){const v=Number(cfg().prices?.[key]);return v>0?v:this.base;},set price(v){this.base=v;}};};
const TOPS={
 malmil:{full:[T('Topping Malmil Full Cheese',5000,'Full Cheese'),T('Topping Malmil Crispy Choco',7000,'Full Crispy Choco'),T('Topping Full Greentea Malmil',7000,'Full Greentea'),T('Topping Full Tiramisu Malmil',7000,'Full Tiramisu')],
  half:[T('1/2 Chesee 1/2 Choco',6000,'½ Cheese · ½ Choco'),T('1/2 Cheese 1/2 Greentea',6000,'½ Cheese · ½ Greentea'),T('1/2 Cheese 1/2 Tiramisu',6000,'½ Cheese · ½ Tiramisu'),T('1/2 Choco 1/2 Greentea',7000,'½ Choco · ½ Greentea'),T('1/2 Choco 1/2 Tiramisu',7000,'½ Choco · ½ Tiramisu'),T('1/2 Greentea 1/2 Tiramisu',7000,'½ Greentea · ½ Tiramisu')],
  one:[T('Topping Malmil 1/2 Cheese',2500,'½ Cheese saja'),T('Topping Malmil 1/2 Crispy Choco',3500,'½ Crispy Choco saja'),T('Topping 1/2 Greentea Malmil',3500,'½ Greentea saja'),T('Topping 1/2 Tiramisu Malmil',3500,'½ Tiramisu saja')]},
 ogura:{full:[T('Topping Full Cheese Ogura',12000,'Full Cheese'),T('Topping Full Crispy Choco Ogura',19000,'Full Crispy Choco'),T('Topping Full Greentea Ogura',19000,'Full Greentea'),T('Topping Full Tiramisu Ogura',19000,'Full Tiramisu')],
  half:[T('1/2 Cheese 1/2 Choco Ogura',19000,'½ Cheese · ½ Choco'),T('1/2 Cheese 1/2 Greentea Ogura',19000,'½ Cheese · ½ Greentea'),T('1/2 Cheese 1/2 Tiramisu Ogura',19000,'½ Cheese · ½ Tiramisu'),T('1/2 Choco 1/2 Greentea Ogura',19000,'½ Choco · ½ Greentea'),T('1/2 Choco 1/2 Tiramisu Ogura',19000,'½ Choco · ½ Tiramisu'),T('1/2 Greentea 1/2 Tiramisu Ogura',19000,'½ Greentea · ½ Tiramisu')],
  one:[T('Topping 1/2 Crispy Choco Ogura',9500,'½ Crispy Choco saja'),T('Topping 1/2 Greentea Ogura',9500,'½ Greentea saja')]},
};
const TOP_MODES=[['none','Polos'],['full','Full'],['half','Setengah-setengah'],['one','Setengah saja'],['lain','Topping lain']];
const allTops=()=>Object.values(TOPS).flatMap(g=>Object.values(g).flat());
const customTops=()=>customItems().filter(m=>isTopCat(m.cat));
const topByName=n=>allTops().find(t=>t.name===n)||customTops().find(t=>t.name===n)||null;
// Topping yang tersedia untuk satu menu: topping ESB bawaan (Ogura/Malmil) + topping dari kategori topping yang melayani
// kategori menu itu. Topping/kategori yang disembunyikan tidak ikut. null = menu tanpa topping.
function toppingsFor(m){if(!m)return null;const c=cfg(),hid=new Set((c.hidden||[]).map(low)),hc=new Set(c.hiddenCats||[]),out={};
 const tk=m.top?'top-'+m.top:null;if(m.top&&TOPS[m.top]&&!hc.has(tk))for(const k of ['full','half','one']){const l=TOPS[m.top][k].filter(t=>!hid.has(t.key));if(l.length)out[k]=l;}
 const serve=new Set([m.top,m.cat].filter(Boolean)),lain=customTops().filter(t=>serve.has(serveOf(t.cat))&&!hid.has(t.key)&&!hc.has(t.cat));for(const t of lain)(out[t.tmode]=out[t.tmode]||[]).push(t);
 return Object.keys(out).length?out:null;}
const hasTops=m=>!!toppingsFor(m);
// Owner 2026-12-02: Full bisa 2 topping (full + full, mis. full coklat + full greentea). Disimpan sebagai "A + B".
const TSEP=' + ',FULL_MAX=2;
const topsOf=s=>String(s||'').split(TSEP).map(topByName).filter(Boolean);
const topsPrice=s=>topsOf(s).reduce((a,t)=>a+(t.price||0),0);
// Owner 2026-12-01: menu POS bisa diatur CS (tampil/sembunyi, tambah produk baru dari Forecast yang belum ada
// di ESB). Disimpan bersama di Firestore csConfig/pos. Produk Forecast dibaca dari Pengaturan › Produk.
const CAT_OF_FC=['ogura','mini','chiffon','roti'];
const low=s=>String(s||'').trim().toLowerCase();
const cfg=()=>S.cfg||{};
// Owner 2026-12-01: menu yang namanya beda antara Forecast & ESB (forecaster menambah produk tanpa tersambung ESB).
// Tampilan POS mengikuti nama Forecast, harga tetap dari ESB lewat tautan nama di bawah; versi ESB-nya
// dipindah ke "Menu tambahan (ESB)". Saat ini: kategori Sweet Layer.
const FC_LINK={'choco':['Sweet Layer Chocolate 300 ml','Chocolate 300 ML'],'choco kecil':['Sweet Layer Chocolate 150 ml','Chocolate 150 ML'],'tiramisu':['Sweet Layer Tiramisu 300 ml','Tiramisu 300 ML']};
function esbPrice(names){for(const n of names||[]){const m=MENU.find(x=>low(x.name)===low(n));if(m&&m.price>0&&S.catalogNames.has(low(n)))return {price:m.price,esb:n};const v=S.catalogPrice?.get(low(n));if(v)return {price:v,esb:n};}
 const rows=S.fcProd?.priceList?.rows||[];for(const n of names||[]){const r=rows.find(x=>low(x.name)===low(n));if(r&&r.end>0)return {price:r.end,esb:n,fromList:true};}
 for(const n of names||[]){const m=MENU.find(x=>low(x.name)===low(n));if(m)return {price:m.price,esb:n};}return null;}
function fcSweet(){const P=S.fcProd;if(!P)return [];const cats=Array.isArray(P.categories)?P.categories:[],idx=cats.findIndex(c=>/sweet\s*layer/i.test(String(c||'')));if(idx<0)return [];
 return (Array.isArray(P.extra)?P.extra:[]).filter(x=>Number(x?.cat)===idx&&String(x?.name||'').trim()).map(x=>{const name=String(x.name).trim(),link=FC_LINK[low(name)],pr=link?esbPrice(link):null,cust=(cfg().custom||[]).find(c=>low(c.name)===low(name));
  return ovr({id:'fc:'+name,cat:'sweet',name:pr?.esb||name,label:name,price:pr?.price||Number(cust?.price)||0,p:-1,top:null,fc:true,noPrice:!pr&&!cust},low(name));});}
// Terapkan timpaan CS ke item yang dibuat ulang tiap kali (produk Forecast & menu tambahan CS).
function ovr(m,key){const c=cfg(),v=Number(c.prices?.[key]),mv=c.move?.[key],nm=String(c.names?.[key]||'').trim();
 return {...m,key,base:m.price,baseLabel:m.label,baseCat:m.cat,price:v>0?v:m.price,noPrice:v>0?false:m.noPrice,label:nm||m.label,cat:mv&&catExists(mv)?mv:catExists(m.cat)?m.cat:'lain'};}
const customItems=()=>(cfg().custom||[]).filter(c=>c&&c.name).map(c=>ovr({id:c.name,cat:c.cat||'lain',name:c.name,price:Math.max(0,Number(c.price)||0),p:Number.isInteger(c.p)&&c.p>=0&&c.p<12?c.p:-1,top:null,label:c.name,custom:true,tmode:['full','half','one'].includes(c.mode)?c.mode:'full'},low(c.name)));
const allItems=()=>[...MENU,...fcSweet(),...customItems()];
function menu(){const hid=new Set((cfg().hidden||[]).map(low));return allItems().filter(m=>!hid.has(m.key)&&!isTopCat(m.cat));}
const findMenu=n=>allItems().find(m=>m.name===n)||null;
// Produk Forecast: 12 inti (nama tampil) + produk lain.
function fcProducts(){const P=S.fcProd;if(!P)return null;
 const core=Array.from({length:12},(_,i)=>String(P.core?.[i]?.label||'').trim()).map((l,i)=>l||CORE[i]);
 const extra=(Array.isArray(P.extra)?P.extra:[]).map(x=>({name:String(x?.name||'').trim(),cat:Number(x?.cat)||3})).filter(x=>x.name);
 return {core,extra};}
// Nama disamakan dulu (choco/chocolate/coklat, LS/less sugar, spasi & tanda) supaya beda ejaan tidak dianggap produk baru.
const norm=n=>low(n).replace(/(chocolate|cokelat|coklat)/g,'choco').replace(/ls/g,'less sugar').replace(/(classic|satuan)/g,'').replace(/[^a-z0-9]+/g,'');
const inEsb=n=>{if(FC_LINK[low(n)])return true;const k=norm(n);return MENU.some(m=>norm(m.name)===k||norm(m.label)===k)||[...S.catalogNames].some(c=>norm(c)===k);};
function productChanges(){
 const F=fcProducts();if(!F)return [];const seen=cfg().seen;if(!seen)return [];const out=[];
 F.core.forEach((l,i)=>{const was=seen.core?.[i];if(was&&was!==l)out.push({kind:'rename',text:`Nama "${was}" diganti menjadi "${l}" di Forecast`});});
 const prev=new Set((seen.extra||[]).map(low));
 for(const x of F.extra)if(!prev.has(low(x.name)))out.push({kind:'new',name:x.name,cat:x.cat,esb:inEsb(x.name),text:`Produk baru di Forecast: ${x.name}${inEsb(x.name)?'':' (belum ada di ESB)'}`});
 const now=new Set(F.extra.map(x=>low(x.name)));for(const n of seen.extra||[])if(!now.has(low(n)))out.push({kind:'gone',text:`Produk "${n}" dihapus dari Forecast`});
 return out;}
async function saveCfg(patch,msg){
 const next={...cfg(),...patch,updatedBy:S.user.uid,updatedByName:String(S.name||'').slice(0,60),updatedAt:serverTimestamp()};
 try{await setDoc(doc(db,'csConfig','pos'),next);S.cfgMsg=msg||'Tersimpan.';}catch(e){S.cfgMsg='Belum tersimpan. '+(/permission/i.test(e?.message||'')?'Aturan Firestore csConfig belum dipublikasikan.':'Periksa koneksi.');}
 paintView();
}
const FAM={sweet:'#6b4a3a',tambahan:'#8592a0',ogura:'#b98a4e',malmil:'#d6a72b',chiffon:'#d9a48f',mini:'#8a6bb3',roti:'#c47d4a',lain:'#6b4a3a',paket:'#2f7d63',minum:'#3f7cc0',aks:'#c0587a'};

async function loadCatalog(){
 try{const r=await fetch('cs-menu-catalog.json?v='+Math.floor(Date.now()/36e5),{cache:'no-store'});if(!r.ok)return;const c=await r.json(),by=new Map();
  // Harga dari baris dengan penjualan terbanyak (baris ALACARTE yang jarang bisa memuat harga gabungan).
  const best=new Map();for(const m of c.menus||[])if(m.price>0){const k=m.name.toLowerCase().replace(/\s+/g,' ').trim(),b=best.get(k);if(!b||m.qty>b.qty)best.set(k,m);}for(const [k,m] of best)by.set(k,m.price);
  const pick=n=>by.get(n.toLowerCase().replace(/\s+/g,' ').trim());for(const it of MENU){const v=pick(it.name);if(v)it.price=v;}for(const t of allTops()){const v=pick(t.name);if(v)t.price=v;}
  S.catalogAt=c.generatedAt||null;S.catalogNames=new Set((c.menus||[]).map(m=>low(m.name)));S.catalogPrice=by;
 }catch{}
}

// ---------- State ----------
const blankOrder=()=>({recv:'',sheetKey:'',src:'',customer:'',phone:'',date:addD(today(),1),time:'',mode:'ambil',outlet:'',note:'',pay:'lunas',dp:0,items:[],disc:{t:'pct',v:0},adj:false});
const S={catalogNames:new Set(),cfg:null,fcProd:null,cfgMsg:'',listMissing:false,user:null,role:null,name:'',view:'kasir',cat:'all',q:'',order:blankOrder(),editId:null,orders:[],sheet:new Map(),listDate:'',listMode:'up',listDay:'',listMonth:'',listFrom:'',listTo:'',listOpen:false,old:null,listOutlet:'',listQ:'',topSheet:null,checkout:false,msg:'',busy:false,catalogAt:null,listErr:'',sheetErr:''};
// Kelengkapan pesanan (owner 2026-12-01): pesanan dari sheet sering belum punya nama / No. HP.
function missing(o){const m=[];if(!String(o.customer||'').trim())m.push('Nama');if(!String(o.phone||'').trim())m.push('No. HP');if(!o.outlet)m.push('Outlet');if(!(o.items||[]).length)m.push('Menu');if(o.qtyUnknown||(o.items||[]).some(it=>it.n==='Perlu dicek'))m.push('Jumlah kue');return m;}
const lineKey=it=>[it.n,it.top||'',it.note||''].join('|');
const linePrice=it=>(it.price||0)+(it.tp||0);
const orderGross=o=>o.items.reduce((s,it)=>s+linePrice(it)*it.q,0);
// Diskon (owner 2026-12-18): persen atau nominal, dipotong dari subtotal.
const discRp=o=>{const g=orderGross(o),v=Math.max(0,Number(o.disc?.v)||0);return Math.round(Math.min(g,o.disc?.t==='rp'?v:g*Math.min(v,100)/100));};
const orderTotal=o=>orderGross(o)-discRp(o);
// Pesanan adjust (HPP pabrik): tetap masuk Forecast sebagai pesanan, tapi tidak dihitung ke omzet/total nilai.
const isAdj=o=>o?.adj===true;
const itemCount=o=>o.items.reduce((s,it)=>s+it.q,0);

// ---------- Auth ----------
const PLANNER=['master','factory','spv','forecaster'];
// Owner 2026-12-01: hanya Admin CS (peran 'cs') dan Master yang boleh mengisi/mengubah/menghapus pesanan & mengatur produk POS.
// Factory/SPV/Forecaster hanya melihat Daftar pesanan & Cocokkan sheet.
const canEdit=()=>S.role==='cs'||S.role==='master';
async function roleOf(u){
 try{const s=await getDoc(doc(db,'forecastUsers',u.uid));if(s.exists()){const d=s.data();if(d.status!=='active')return null;return {role:d.role,name:d.name||d.id||''};}}catch{}
 try{const s=await getDoc(doc(db,'staff',u.uid));if(s.exists()){const d=s.data();if(d.master||d.super)return {role:'master',name:'Master'};}}catch{}
 return null;
}
function loginView(msg=''){
 loader(0,true);$('cs-signout').hidden=true;$('cs-apps').hidden=true;$('cs-who').textContent='';
 root.innerHTML=`<section class="cs-login"><h1>Pesanan CS</h1><p>Masuk dengan ID & password akun Forecast.</p><form id="cs-login"><label>ID<input name="id" autocomplete="username" autocapitalize="none" spellcheck="false" required></label><label>Password<input name="pw" type="password" autocomplete="current-password" required></label><button class="button fp-primary" type="submit">Masuk</button><p class="cs-msg" role="status">${esc(msg)}</p></form></section>`;
 $('cs-login').addEventListener('submit',async e=>{e.preventDefault();const f=e.target,id=f.elements.id.value.trim().toLowerCase(),pw=f.elements.pw.value;f.querySelector('button').disabled=true;f.querySelector('.cs-msg').textContent='Memeriksa akun…';
  try{await signInWithEmailAndPassword(auth,id+'@'+DOMAIN,pw);}catch{f.querySelector('.cs-msg').textContent='ID atau password tidak cocok.';f.querySelector('button').disabled=false;}});
}
const stops=[];
onAuthStateChanged(auth,async u=>{
 while(stops.length)stops.pop()();
 if(!u){loginView();return;}
 loader(0);const r=await roleOf(u);
 if(!r||!(r.role==='cs'||PLANNER.includes(r.role))){loginView('Akun ini belum punya akses Pesanan CS. Minta Master mengatur peran CS.');try{await signOut(auth);}catch{}return;}
 S.user=u;S.role=r.role;S.name=r.name;$('cs-who').textContent=`${r.name||'Akun'} · ${r.role==='cs'?'Admin CS':r.role==='master'?'Master':'Tim Forecast · lihat saja'}`;$('cs-signout').hidden=false;$('cs-apps').hidden=r.role==='cs';
 {const h=location.hash.slice(1);if(['kasir','list','cek','produk'].includes(h))S.view=h;}
 if(!canEdit()&&['kasir','produk'].includes(S.view))S.view='list';
 chatSetup(r);
 loader(1);await loadCatalog();loader(2);await listen();loader(3);await new Promise(res=>setTimeout(res,250));paint();loader(3,true);
});
$('cs-signout').addEventListener('click',async()=>{try{if(auth.currentUser)await setDoc(doc(db,'forecastPresence',auth.currentUser.uid),{online:false,at:serverTimestamp()},{merge:true});}catch{}signOut(auth);});

// ---------- Chat tim (owner 2026-12-01): chat yang sama dengan web Forecast ----------
// forecast-chat.js memakai window.ForecastAuth & window.ForecastChatAPI; di halaman CS keduanya disiapkan di sini.
const DAY=864e5,chatCol=collection(db,'forecastChat');
let beatT=null;
function chatSetup(r){
 window.ForecastAuth={uid:auth.currentUser.uid,role:{fu:r.role,name:r.name,char:'',cs:r.role==='cs',master:r.role==='master'},source:'cs'};
 const myName=()=>String(r.name||'Admin CS').slice(0,60),presRef=()=>doc(db,'forecastPresence',auth.currentUser.uid);
 const beat=(extra)=>auth.currentUser?setDoc(presRef(),{name:myName(),role:String(r.role||'').slice(0,20),char:'',at:serverTimestamp(),online:true,...(extra||{})},{merge:true}).catch(()=>{}):Promise.resolve();
 window.ForecastChatAPI={
  uid:()=>auth.currentUser?.uid||null,
  isMaster:()=>r.role==='master',
  listen(cb){return onSnapshot(query(chatCol,where('at','>=',Timestamp.fromMillis(Math.floor(Date.now()/DAY)*DAY-30*DAY)),orderBy('at','desc'),limit(300)),s=>cb(s.docs.map(d=>({id:d.id,...d.data({serverTimestamps:'estimate'})})).reverse()),()=>cb(null));},
  send(text){const t=String(text).trim().slice(0,1000);if(!t||!auth.currentUser)return Promise.resolve();return setDoc(doc(chatCol),{uid:auth.currentUser.uid,name:myName(),text:t,at:serverTimestamp(),expireAt:Timestamp.fromMillis(Date.now()+30*DAY)});},
  remove(id){return deleteDoc(doc(db,'forecastChat',id));},
  edit(id,text){const t=String(text).trim().slice(0,1000);if(!t)return Promise.reject(Error('kosong'));return updateDoc(doc(db,'forecastChat',id),{text:t,editedAt:serverTimestamp()});},
  async cleanup(){const s=await getDocs(query(chatCol,where('expireAt','<',Timestamp.now()),limit(100)));await Promise.all(s.docs.map(d=>deleteDoc(d.ref).catch(()=>{})));},
  listenPresence(cb){return onSnapshot(collection(db,'forecastPresence'),s=>cb(s.docs.map(d=>({uid:d.id,...d.data({serverTimestamps:'estimate'})}))),()=>cb(null));},
 };
 // Pengumuman System & lonceng (forecast-notice.js) — sama dengan web Forecast.
 const noticeCol=collection(db,'forecastNotice');
 window.ForecastNoticeAPI={
  uid:()=>auth.currentUser?.uid||null,isMaster:()=>r.role==='master',
  listen(cb){return onSnapshot(query(noticeCol,where('at','>=',Timestamp.fromMillis(Math.floor(Date.now()/DAY)*DAY-30*DAY)),orderBy('at','desc'),limit(100)),s=>cb(s.docs.map(d=>({id:d.id,...d.data({serverTimestamps:'estimate'})})).reverse()),()=>cb(null));},
  send(n){const text=String(n.text||'').trim().slice(0,1000);if(!text||!auth.currentUser)return Promise.reject(Error('kosong'));return setDoc(doc(noticeCol),{title:String(n.title||'').trim().slice(0,80),text,link:String(n.link||'').slice(0,30),chat:!!n.chat,notif:!!n.notif,at:serverTimestamp(),by:auth.currentUser.uid,expireAt:Timestamp.fromMillis(Date.now()+30*DAY)});},
  remove(id){return deleteDoc(doc(db,'forecastNotice',id));},
  async cleanup(){},
 };
 // Pop-up urgent (owner 2026-12-16): di halaman CS hanya pemberitahuan bertautan Web CS (cs, cs:...) yang muncul -- lihat forecast-urgent.js.
 const urgCol=collection(db,'forecastUrgent');
 window.ForecastUrgentAPI={
  uid:()=>auth.currentUser?.uid||null,isMaster:()=>r.role==='master',
  listen(cb){return onSnapshot(query(urgCol,where('expireAt','>',Timestamp.now())),s=>cb(s.docs.map(d=>({id:d.id,...d.data({serverTimestamps:'estimate'})}))),()=>cb(null));},
  post(){return Promise.reject(Error('Pasang pemberitahuan urgent dari web Forecast.'));},
  remove(id){return deleteDoc(doc(db,'forecastUrgent',id));},
  listenReads(id,cb){return onSnapshot(collection(db,'forecastUrgent',id,'reads'),s=>cb(s.docs.map(d=>({uid:d.id,...d.data({serverTimestamps:'estimate'})}))),()=>cb(null));},
  myRead(id){const u=auth.currentUser;if(!u)return Promise.resolve(false);return getDoc(doc(db,'forecastUrgent',id,'reads',u.uid)).then(x=>x.exists(),()=>false);},
  markRead(id){const u=auth.currentUser;if(!u)return Promise.reject(Error('belum masuk'));return setDoc(doc(db,'forecastUrgent',id,'reads',u.uid),{name:myName(),role:String(r.role||'').slice(0,20),at:serverTimestamp()});},
 };
 // Tautan pengumuman ke tab Forecast: dari halaman CS dibuka di web Forecast (akun Admin CS tidak punya tab itu).
 // Tautan ke web CS (cs, cs:list, cs:cek, cs:produk) langsung pindah tab di halaman ini.
 const fixGo=setInterval(()=>{const N=window.ForecastNotice;if(!N)return;clearInterval(fixGo);N.goTo=link=>{const [f,sub]=String(link||'').split(':');if(!f)return false;
  if(f==='cs'){let v=sub||'kasir';if(!canEdit()&&['kasir','produk'].includes(v))v='list';S.view=v;paintTabs();paintView();window.scrollTo({top:0});return true;}
  if(r.role==='cs'){alert('Tautan ini mengarah ke tab di web Forecast.');return false;}try{sessionStorage.setItem('fn-go',link);}catch{}location.href='./index.html';return true;};},500);
 // Tanda baca + JAM baca (owner 2026-12-16: "Cantik sudah baca tapi tidak ada jamnya"): sama dengan web Forecast,
 // simpan 30 catatan terakhir {m: waktu pesan terakhir yang dilihat, s: jam baca menurut server} di chatReads/noticeReads.
 const seenSent={},seenLog={},LOGK={chatRead:'chatReads',noticeRead:'noticeReads'};let clockOff=null,clockP=null;
 const serverClock=()=>{if(clockOff!=null)return Promise.resolve(clockOff);if(clockP)return clockP;
  clockP=(async()=>{try{const t0=Date.now();await setDoc(presRef(),{at:serverTimestamp(),online:true},{merge:true});const t1=Date.now(),d=await getDoc(presRef()),at=d.data()?.at?.toMillis?.();
   clockOff=at?Math.round(at-(t0+t1)/2):0;if(Math.abs(clockOff)<30e3)clockOff=0;}catch{clockOff=0;}return clockOff;})();return clockP;};
 window.ForecastPresenceAct=act=>beat({act:{pg:'cs',tab:String(act.tab||'').slice(0,24),idle:!!act.idle,hid:!!act.hid,t:Math.floor(+act.t||0)}});
 window.ForecastCsView=()=>S.view;
 window.ForecastMarkSeen=async(field,t)=>{if(!['chatRead','noticeRead'].includes(field)||!(t>0)||t<=(seenSent[field]||0)||!auth.currentUser)return;seenSent[field]=t;const k=LOGK[field];
  if(!seenLog[k]){try{const d=await getDoc(presRef());seenLog[k]=(d.data()?.[k]||[]).filter(x=>x&&x.m>0).slice(-30);}catch{seenLog[k]=[];}}
  if((seenLog[k].at(-1)?.m||0)>=Math.floor(t))return beat({[field]:Timestamp.fromMillis(Math.floor(t))});
  const off=await serverClock();seenLog[k]=[...seenLog[k],{m:Math.floor(t),s:Date.now()+off}].slice(-30);
  return beat({[field]:Timestamp.fromMillis(Math.floor(t)),[k]:seenLog[k]});};
 clearInterval(beatT);beat();beatT=setInterval(()=>{if(!document.hidden)beat();},120e3);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)beat();});
 window.addEventListener('pagehide',()=>{try{setDoc(presRef(),{online:false,at:serverTimestamp()},{merge:true});}catch{}});
}

function listen(){
 return new Promise(resolve=>{let n=0;const ready=()=>{if(++n===2)resolve();};let first1=true,first2=true;setTimeout(resolve,6000);
  stops.push(onSnapshot(doc(db,'settings','forecastSources'),s=>{S.fcProd=s.exists()?(s.data().config?.preferences?.products||null):null;repaintData();},()=>{}));
  stops.push(onSnapshot(doc(db,'csConfig','pos'),s=>{S.cfg=s.exists()?s.data():{};repaintData();if(S.view==='kasir'&&!S.checkout&&!S.topSheet){paintGrid();}},()=>{S.cfg=S.cfg||{};}));
  stops.push(onSnapshot(query(collection(db,'csOrders'),where('date','>=',addD(today(),-30))),s=>{S.orders=s.docs.map(d=>({id:d.id,...d.data()}));S.listErr='';if(first1){first1=false;ready();}else repaintData();},()=>{S.listErr='Daftar pesanan belum bisa dibaca. Aturan Firestore Pesanan CS mungkin belum dipublikasikan.';if(first1){first1=false;ready();}else repaintData();}));
  // Rincian sheet per bulan (sejak Desember 2026): bulan lalu, bulan ini, bulan depan.
  const m0=today().slice(0,7),mon=[-1,0,1].map(k=>{const [y,m]=m0.split('-').map(Number),t=y*12+m-1+k;return `${Math.floor(t/12)}-${String(t%12+1).padStart(2,'0')}`;}).filter(m=>m>=SHEET_FROM.slice(0,7));
  let pending=mon.length;if(!pending){first2=false;ready();}
  for(const m of mon)stops.push(onSnapshot(doc(db,'csSheet',m),s=>{try{S.sheet.set(m,s.exists()?{list:JSON.parse(s.data().json||'[]'),at:s.data().updatedAt}:{list:[],at:null});}catch{S.sheet.set(m,{list:[],at:null});}S.sheetErr='';if(first2){if(--pending<=0){first2=false;ready();}}else repaintData();},()=>{S.sheetErr='Data sheet belum bisa dibaca (aturan Firestore csSheet mungkin belum dipublikasikan).';if(first2&&--pending<=0){first2=false;ready();}}));
 });
}
function repaintData(){paintTabs();if(S.view==='list'||S.view==='cek'||S.view==='produk')paintView();else paintBanner();}

// ---------- Pencocokan web vs sheet ----------
function compare(){
 const sheetAll=[...S.sheet.values()].flatMap(x=>x.list||[]).filter(o=>o.date>=SHEET_FROM),web=S.orders.filter(o=>o.status!=='batal'&&o.date>=SHEET_FROM);
 const key=(d,o)=>d+'|'+o,W=new Map(),Sh=new Map(),unk=new Map();
 for(const o of web)for(const it of o.items||[]){const p=Number(it.p);if(!(p>=0&&p<12))continue;const k=key(o.date,o.outlet),a=W.get(k)||Array(12).fill(0);a[p]+=it.q;W.set(k,a);}
 for(const o of sheetAll){if(o.channel==='external')continue;const k=key(o.date,o.outlet||''),a=Sh.get(k)||Array(12).fill(0);(o.qty||[]).forEach((v,p)=>{if(Number.isInteger(v))a[p]+=v;else unk.set(k,true);});Sh.set(k,a);}
 const rows=[];for(const k of new Set([...W.keys(),...Sh.keys()])){const [date,outlet]=k.split('|'),w=W.get(k)||Array(12).fill(0),s=Sh.get(k)||Array(12).fill(0);
  for(let p=0;p<12;p++){if(!w[p]&&!s[p])continue;rows.push({date,outlet,p,web:w[p],sheet:s[p],ok:w[p]===s[p],unknown:!!unk.get(k),onlySheet:!W.has(k),onlyWeb:!Sh.has(k)});}}
 rows.sort((a,b)=>(a.date+a.outlet).localeCompare(b.date+b.outlet)||a.p-b.p);
 return {rows,bad:rows.filter(r=>!r.ok),sheetAll,web};
}

// ---------- Tampilan ----------
function paint(){
 root.innerHTML=`<nav class="cs-tabs" id="cs-tabs" aria-label="Menu CS"></nav><div id="cs-banner"></div><div id="cs-view"></div><div id="cs-modal"></div>`;
 paintTabs();paintView();
}
// Pcs kue masuk Forecast per pesanan (12 kue inti + Sweet Layer) -- sama dengan yang dihitung Buat forecast.
const pcsOf=o=>(o.items||[]).filter(it=>it.p>=0||slOf(it)).reduce((s2,it)=>s2+(Number(it.q)||0),0);
function paintTabs(){
 const el=$('cs-tabs');if(!el)return;const t=today(),up=S.orders.filter(o=>o.status!=='batal'&&o.date>=t).length,bad=compare().bad.length;
 const tabsAll=canEdit()?null:['list','cek'];const inc=S.orders.filter(o=>o.status!=='batal'&&o.date>=addD(t,-1)&&missing(o).length).length,chg=productChanges().length;
 el.innerHTML=[['kasir','Input pesanan'],['list',`Daftar pesanan${up?` <em>${up}</em>`:''}${inc?` <em class="bad" title="belum lengkap">${inc} belum lengkap</em>`:''}`],['cek',`Cocokkan sheet${bad?` <em class="bad">${bad}</em>`:''}`],['produk',`Atur menu${chg?` <em class="bad">${chg}</em>`:''}`]].filter(([k])=>!tabsAll||tabsAll.includes(k)).map(([k,l])=>`<button type="button" data-view="${k}" class="${S.view===k?'on':''}" aria-pressed="${S.view===k}">${l}</button>`).join('')+(!canEdit()?'<span class="cs-editing view">Lihat saja · pesanan diisi oleh Admin CS</span>':'')+(S.editId?`<span class="cs-editing">Sedang mengubah pesanan ${esc(S.order.customer||'')}</span>`:'');
}
function paintBanner(){
 const el=$('cs-banner');if(!el)return;const bad=compare().bad,chg=productChanges();
 el.innerHTML=(chg.length&&canEdit()&&S.view!=='produk'?`<div class="cs-alert info" role="status"><b>Ada ${nf(chg.length)} perubahan produk di Forecast</b><span>${chg.slice(0,3).map(c=>esc(c.text)).join(' — ')}${chg.length>3?' …':''}</span><button type="button" class="cs-link" data-view="produk">Atur produk POS →</button></div>`:'')+(bad.length&&S.view!=='cek'?`<div class="cs-alert" role="status"><b>${nf(bad.length)} selisih antara web dan sheet PESANAN</b><span>${bad.slice(0,3).map(r=>`${esc(dLabel(r.date))} · ${esc(outletName(r.outlet))} · ${esc(CORE[r.p])}: web ${nf(r.web)}, sheet ${nf(r.sheet)}`).join(' — ')}${bad.length>3?' …':''}</span><button type="button" class="cs-link" data-view="cek">Lihat semua →</button></div>`:'');
}
function paintView(){
 paintBanner();const el=$('cs-view');if(!el)return;
 if(S.view==='list'){el.innerHTML=listView();return;}
 if(S.view==='cek'){el.innerHTML=checkView();return;}
 if(S.view==='produk'){el.innerHTML=productView();return;}
 el.innerHTML=`<div class="cs-pos"><section class="cs-menu" aria-label="Menu"><div class="cs-menu-head"><div class="cs-cats" role="tablist">${cats().map(([k,l])=>`<button type="button" role="tab" data-cat="${esc(k)}" aria-selected="${S.cat===k}" class="${S.cat===k?'on':''}">${k!=='all'?`<i style="background:${famOf(k)}"></i>`:''}${esc(l)}</button>`).join('')}</div><input id="cs-q" class="cs-search" type="search" placeholder="Cari menu…" value="${esc(S.q)}" aria-label="Cari menu"></div><div id="cs-grid" class="cs-grid-wrap"></div><p class="cs-src">Menu & harga dari ESB${S.catalogAt?` · diperbarui ${new Date(S.catalogAt).toLocaleDateString('id-ID',{day:'numeric',month:'short'})}`:''}</p></section><aside class="cs-cart" id="cs-cart" aria-label="Keranjang"></aside></div>`;
 paintGrid();paintCart();
}
function tile(m){
 const inCart=S.order.items.filter(it=>it.n===m.name).reduce((s,it)=>s+it.q,0),mini=m.cat==='mini'&&m.p>=0;
 return `<div class="cs-tile" style="--fam:${famOf(m.cat)}"><button type="button" class="cs-tile-main" data-add="${esc(m.id)}"><b>${esc(m.label)}</b><span>${m.noPrice?'harga belum ada':rp(m.price)}</span>${m.fc&&m.name!==m.label?`<small class="esb">ESB: ${esc(m.name)}</small>`:''}${hasTops(m)?'<small>pilih topping</small>':''}${inCart?`<em>${nf(inCart)}</em>`:''}</button>${mini?`<button type="button" class="cs-box" data-box="${esc(m.id)}">+ Box isi 9</button>`:''}</div>`;
}
function paintGrid(){
 const el=$('cs-grid');if(!el)return;const q=S.q.trim().toLowerCase();
 if(q){const list=menu().filter(m=>m.label.toLowerCase().includes(q)||m.name.toLowerCase().includes(q));el.innerHTML=list.length?`<div class="cs-grid">${list.map(tile).join('')}</div>`:'<p class="cs-empty">Menu tidak ditemukan.</p>';return;}
 const cs=cats(),list=S.cat==='all'?cs.slice(1):cs.filter(c=>c[0]===S.cat);
 el.innerHTML=list.map(([k,l])=>`<section class="cs-sec">${S.cat==='all'?`<h3><i style="background:${famOf(k)}"></i>${esc(l)}</h3>`:''}<div class="cs-grid">${menu().filter(m=>m.cat===k).map(tile).join('')||'<p class="cs-empty">Semua menu kategori ini disembunyikan.</p>'}</div></section>`).join('');
}
function paintCart(){
 const el=$('cs-cart');if(!el)return;const o=S.order,tot=orderTotal(o),cores=o.items.filter(it=>it.p>=0||slOf(it)).reduce((s,it)=>s+it.q,0);
 const lines=o.items.map((it,i)=>`<li class="cs-line"><button type="button" class="cs-line-main" data-edit-line="${i}" ${it.topable?'':'tabindex="-1"'}><b>${esc(it.label||it.n)}</b>${it.topLabel?`<small>+ ${esc(it.topLabel)}</small>`:it.topable?'<small class="pl">polos · klik untuk topping</small>':''}${it.note?`<small class="nt">“${esc(it.note)}”</small>`:''}<span>${rp(linePrice(it))} / pcs</span></button>
   <div class="cs-step"><button type="button" data-dec="${i}" aria-label="Kurangi">−</button><input data-qty="${i}" inputmode="numeric" value="${it.q}" aria-label="Jumlah"><button type="button" data-inc="${i}" aria-label="Tambah">+</button></div><b class="cs-lt">${rp(linePrice(it)*it.q)}</b><button type="button" class="cs-x" data-del="${i}" aria-label="Hapus baris">×</button></li>`).join('');
 el.innerHTML=`<header><div><h2>${S.editId?'Ubah pesanan':'Keranjang'}</h2>${S.editId?`<small>${esc(o.customer)} · ${esc(dLabel(o.date))} · ${esc(outletName(o.outlet))}</small>`:''}</div>${o.items.length||S.editId?`<button type="button" class="cs-link" data-clear>${S.editId?'Batal ubah':'Kosongkan'}</button>`:''}</header>
  <ul class="cs-lines">${lines||'<li class="cs-empty cs-cart-empty"><b>Keranjang kosong</b>Klik menu di kiri. Ogura & Malmil akan menanyakan topping.</li>'}</ul>
  <footer><div class="cs-total"><span>${nf(itemCount(o))} item${cores?` · ${nf(cores)} kue masuk Forecast`:''}</span><strong>${rp(tot)}</strong></div>
  <button type="button" class="button fp-primary cs-next" data-checkout ${o.items.length?'':'disabled'}>${S.editId?'Lanjut ubah data pesanan →':'Lanjut isi data pelanggan →'}</button><p class="cs-msg ok" role="status">${esc(S.msg)}</p></footer>`;
}
// Sweet Layer di daftar pesanan (owner 2026-12-18): masuk rekap pesanan Forecast seperti kue lain (forecast-cs-orders.js).
const SL_ORDER=['Sweet Layer 150 ml','Sweet Layer 300 ml','Sweet Layer Tiramisu'];
function slOf(it){if(it.p>=0)return null;const t=low(`${it.n||''} ${it.label||''}`);if(/tiramisu/.test(t))return SL_ORDER[2];
 if(!/sweet\s*layer|(^|\s)choco(late)?(\s|$)/.test(t))return null;return /150|kecil/.test(t)?SL_ORDER[0]:/300/.test(t)?SL_ORDER[1]:null;}
function slTotals(list){const m={};for(const o of list)for(const it of o.items||[]){const l=slOf(it);if(l)m[l]=(m[l]||0)+(it.q||0);}return SL_ORDER.filter(l=>m[l]).map(l=>[l,m[l]]);}
function orderLine(it){return `<li><b>${nf(it.q)}×</b> ${esc(it.label||it.n)}${it.topLabel?` <small>+ ${esc(it.topLabel)}</small>`:''}${it.note?` <small class="nt">“${esc(it.note)}”</small>`:''}</li>`;}
// Owner 2026-12-04: daftar pesanan bisa difilter mendatang / per hari / per bulan / rentang tanggal; daftar
// pesanannya disembunyikan dulu -- yang tampil ringkasan + rekap per tanggal, daftar dibuka lewat tombol.
const LIVE_FROM=()=>addD(today(),-30);
const allOrd=()=>{const m=new Map();for(const o of S.old?.list||[])m.set(o.id,o);for(const o of S.orders)m.set(o.id,o);return [...m.values()];};
const monthEnd=m=>{const [y,mo]=m.split('-').map(Number);return new Date(Date.UTC(y,mo,0)).toISOString().slice(0,10);};
const mName=m=>new Date(m+'-01T00:00:00Z').toLocaleDateString('id-ID',{month:'long',year:'numeric',timeZone:'UTC'});
function listRange(){const t=today(),M=S.listMode||'up';
 if(M==='day'){const d=S.listDay||t;return [d,d];}
 if(M==='month'){const m=S.listMonth||t.slice(0,7);return [m+'-01',monthEnd(m)];}
 if(M==='range'){let a=S.listFrom||addD(t,-6),b=S.listTo||t;if(a>b)[a,b]=[b,a];return [a,b];}
 return [t,'9999-12-31'];}
// Pesanan lebih lama dari 30 hari tidak ikut didengar real time -- diambil sekali saat periodenya dipilih.
function needOld(from,to){if(from>=LIVE_FROM())return;const key=from+'|'+to;if(S.old?.key===key)return;S.old={key,list:[],busy:true};
 getDocs(query(collection(db,'csOrders'),where('date','>=',from),where('date','<=',to<LIVE_FROM()?to:LIVE_FROM()))).then(q=>{if(S.old?.key!==key)return;S.old={key,list:q.docs.map(d=>({id:d.id,...d.data()})),busy:false};if(S.view==='list')paintView();},()=>{if(S.old?.key===key)S.old={key,list:[],busy:false,err:true};if(S.view==='list')paintView();});}
function listView(){
 const t=today(),M=S.listMode||'up',[from,to]=listRange(),q=S.listQ.trim().toLowerCase();needOld(from,to);
 const missN=S.orders.filter(o=>o.status!=='batal'&&o.date>=addD(t,-1)&&missing(o).length).length;
 const adjAll=allOrd().filter(o=>isAdj(o)&&o.status!=='batal'&&(S.listMissing||(o.date>=from&&o.date<=to))).length;
 // Owner 2026-12-20: Adjust ikut tampil di daftar utama (supaya forecaster tidak terlewat); tombol Adjust = saring Adjust saja.
 const shown=allOrd().filter(o=>(!S.listAdj||isAdj(o))&&(S.listMissing?missing(o).length&&o.status!=='batal'&&o.date>=addD(t,-1):o.date>=from&&o.date<=to)&&(!S.listOutlet||o.outlet===S.listOutlet)&&(!q||String(o.customer||'').toLowerCase().includes(q)||String(o.phone||'').includes(q))).sort((a,b)=>inMs(b)-inMs(a)||atMs(b)-atMs(a));
 const act=shown.filter(o=>o.status!=='batal'),core=Array(12).fill(0);for(const o of act)for(const it of o.items||[])if(it.p>=0)core[it.p]+=it.q;const sl=slTotals(act);
 // Owner 2026-12-19: total pcs kue masuk Forecast, supaya forecaster bisa cek sekilas dengan Buat forecast › Ringkasan.
 const pcsT=act.reduce((a,o)=>a+pcsOf(o),0),pcsF=act.filter(o=>o.outlet===FACTORY).reduce((a,o)=>a+pcsOf(o),0);
 const adjPcs=S.listAdj?0:act.filter(isAdj).reduce((a,o)=>a+pcsOf(o),0),adjN=S.listAdj?0:act.filter(isAdj).length,valOf=o=>S.listAdj||!isAdj(o)?o.total||0:0;
 const twin=!S.listAdj||S.listMissing||q?0:allOrd().filter(o=>!isAdj(o)&&o.status!=='batal'&&o.date>=from&&o.date<=to&&(!S.listOutlet||o.outlet===S.listOutlet)).reduce((a,o)=>a+pcsOf(o),0);
 const byDate=new Map();for(const o of act){const g=byDate.get(o.date)||{n:0,rp:0,pcs:0,lunas:0,out:new Set()};g.n++;g.rp+=valOf(o);g.pcs+=(o.items||[]).filter(it=>it.p>=0||slOf(it)).reduce((s,it)=>s+it.q,0);if(o.pay==='lunas')g.lunas++;g.out.add(o.outlet);byDate.set(o.date,g);}
 const open=S.listOpen||S.listMissing||!!q;
 const months=[];{let [y,m]=t.slice(0,7).split('-').map(Number);m+=2;if(m>12){m-=12;y++;}for(let k=0;k<14;k++){const v=`${y}-${String(m).padStart(2,'0')}`;if(v<'2026-10')break;months.push(v);m--;if(!m){m=12;y--;}}}
 const modes=[['up','Mendatang'],['day','Per hari'],['month','Per bulan'],['range','Rentang tanggal']].map(([k,l])=>`<button type="button" data-lmode="${k}" class="${!S.listMissing&&M===k?'on':''}" aria-pressed="${!S.listMissing&&M===k}">${l}</button>`).join('');
 const pick=M==='day'?`<div class="cs-dnav"><button type="button" data-lstep="-1" aria-label="Hari sebelumnya">‹</button><input type="date" data-lday value="${from}" aria-label="Tanggal"><button type="button" data-lstep="1" aria-label="Hari berikutnya">›</button>${from!==t?'<button type="button" class="cs-link" data-ltoday>Hari ini</button>':''}</div>`
  :M==='month'?`<select data-lmonth aria-label="Bulan">${months.map(m=>`<option value="${m}" ${from.slice(0,7)===m?'selected':''}>${esc(mName(m))}</option>`).join('')}</select>`
  :M==='range'?`<div class="cs-dnav"><input type="date" data-lfrom value="${from}" aria-label="Dari tanggal"><span>–</span><input type="date" data-lto value="${to}" aria-label="Sampai tanggal"></div>`:'';
 const label=S.listMissing?'Belum lengkap (kemarin & mendatang)':M==='up'?'Mendatang (hari ini dan seterusnya)':M==='day'?dLabel(from)+(dLabel(from).includes(' ')?'':' · '+new Date(from+'T00:00:00Z').toLocaleDateString('id-ID',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})):M==='month'?mName(from.slice(0,7)):`${new Date(from+'T00:00:00Z').toLocaleDateString('id-ID',{day:'numeric',month:'short',timeZone:'UTC'})} – ${new Date(to+'T00:00:00Z').toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})}`;
 const outSel=`<select data-lo aria-label="Outlet"><option value="">Semua outlet</option>${AREAS.map(a=>`<optgroup label="${a[0]} · ${esc(a[1])}">${a[2].map(id=>[id,outletName(id)]).sort((x,y)=>x[1].localeCompare(y[1])).map(([k,l])=>`<option value="${k}" ${S.listOutlet===k?'selected':''}>${esc(l)}</option>`).join('')}</optgroup>`).join('')}<option value="${FACTORY}" ${S.listOutlet===FACTORY?'selected':''}>Pabrik</option></select>`;
 const days=[...byDate.entries()].sort((a,b)=>M==='up'?a[0].localeCompare(b[0]):b[0].localeCompare(a[0]));
 const recap=days.length>1||(days.length===1&&M!=='day')?`<div class="cs-recap"><table><thead><tr><th>Tanggal</th><th>Pesanan</th><th>Kue Forecast</th><th>Nilai</th><th>Lunas</th></tr></thead><tbody>${days.slice(0,62).map(([d,g])=>`<tr data-lgo="${esc(d)}" tabindex="0" title="Lihat pesanan tanggal ini"><th scope="row">${esc(dLabel(d))}</th><td>${nf(g.n)}<small>${nf(g.out.size)} outlet</small></td><td>${nf(g.pcs)}</td><td>${rp(g.rp)}</td><td>${nf(g.lunas)}/${nf(g.n)}</td></tr>`).join('')}</tbody></table></div>`:'';
 const list=shown.map(o=>`<article class="cs-o ${o.status==='batal'?'off':''}${isAdj(o)?' adj':''}"><div class="cs-o-h"><div><b>${esc(o.customer||'-')}</b>${o.phone?`<small>${esc(o.phone)}</small>`:''}</div><span class="cs-o-d">${esc(dLabel(o.date))}${o.time?` · ${esc(o.time)}`:''}</span></div>
   <p class="cs-o-where">${o.mode==='kirim'?'Diantar dari':'Ambil di'} <b>${esc(outletName(o.outlet))}</b>${o.recv?` · <span class="cs-recv">masuk ${esc(recvLabel(o.recv))}</span>`:''}${o.src==='sheet'?' · <span class="cs-src-tag">dari sheet</span>':''}</p>${missing(o).length?`<p class="cs-miss">Belum lengkap: <b>${missing(o).map(esc).join(', ')}</b> — klik Ubah untuk melengkapi</p>`:''}
   <ul class="cs-o-items">${(o.items||[]).map(orderLine).join('')}</ul>${o.note?`<p class="cs-o-note">${esc(o.note)}</p>`:''}
   <div class="cs-o-f">${o.disc?.rp?`<small class="cs-o-disc">${rp(o.sub||0)} · diskon ${o.disc.t==='pct'?nf(o.disc.v)+'% ':''}−${rp(o.disc.rp)}</small>`:''}${isAdj(o)?'<em class="cs-adjtag">Adjust</em>':''}<strong>${rp(o.total)}</strong><span class="pay ${esc(o.pay)}">${o.pay==='lunas'?'Lunas':o.pay==='dp'?`DP ${rp(o.dp)}`:'Belum bayar'}</span>${canEdit()?`<button type="button" class="cs-link" data-oedit="${esc(o.id)}">Ubah</button><button type="button" class="cs-link danger" data-odel="${esc(o.id)}">Hapus</button>`:''}</div>
   <p class="cs-o-by">Dicatat <b>${esc(o.byName||'—')}</b>${o.at?` · ${esc(when(o.at))}`:''}${o.editedByName?` · diubah <b>${esc(o.editedByName)}</b>${o.editedAt?` · ${esc(when(o.editedAt))}`:''}`:''}</p></article>`).join('');
 return `<section class="cs-panel cs-listp"><div class="cs-lper"><div class="cs-seg" role="group" aria-label="Periode">${modes}</div>${pick}</div>
  <div class="cs-filt"><button type="button" data-lmiss class="cs-missbtn ${S.listMissing?'on':''}">Belum lengkap <b>${nf(missN)}</b></button><button type="button" data-ladj class="cs-adjbtn ${S.listAdj?'on':''}" title="Saring: tampilkan pesanan Adjust saja (harga HPP pabrik, tidak dihitung ke omzet)">Adjust <b>${nf(adjAll)}</b></button>${outSel}<input data-lq type="search" placeholder="Cari nama / HP" value="${esc(S.listQ)}"></div>
  ${S.listErr?`<p class="cs-warn">${esc(S.listErr)}</p>`:''}${S.old?.busy?'<p class="cs-note">Memuat pesanan lama…</p>':S.old?.err?'<p class="cs-warn">Pesanan lama belum bisa dibaca.</p>':''}
  <h3 class="cs-lttl">${S.listAdj?'Adjust (HPP pabrik) · ':''}${esc(label)}${S.listOutlet?` · ${esc(S.listOutlet===FACTORY?'Pabrik':outletName(S.listOutlet))}`:''}</h3>
  <div class="cs-kpis"><div><span>Pesanan</span><b>${nf(act.length)}</b>${adjN?`<small>termasuk ${nf(adjN)} Adjust</small>`:''}${shown.length>act.length?`<small>${nf(shown.length-act.length)} batal</small>`:''}</div><div><span>${S.listAdj?'Nilai HPP (bukan omzet)':'Total nilai'}</span><b>${rp(act.reduce((s,o)=>s+valOf(o),0))}</b>${adjN?'<small>tanpa Adjust (harga HPP)</small>':''}</div><div class="wide"><span>Kue masuk Forecast</span>${pcsT||twin?`<div class="cs-pcsbar"><span>Total</span><b>${nf(pcsT-pcsF)}</b>${pcsF?`<em>+ pabrik ${nf(pcsF)}</em>`:''}<em>pcs</em>${adjPcs?`<i>termasuk <strong>${nf(adjPcs)} pcs</strong> Adjust</i>`:''}${twin?`<i>+ ${nf(twin)} pcs non-Adjust → <strong>${nf(pcsT+twin)} pcs</strong> di Forecast</i>`:''}</div>`:''}<p>${core.map((v,p)=>v?`<em>${esc(CORE[p])} <b>${nf(v)}</b></em>`:'').join('')}${sl.map(([l,v])=>`<em class="sl">${esc(l)} <b>${nf(v)}</b></em>`).join('')}${core.some(v=>v)||sl.length?'':'—'}</p></div></div>
  ${recap}
  ${shown.length?`<button type="button" class="cs-toggle" data-ltoggle aria-expanded="${open}">${open?'Sembunyikan daftar pesanan ▴':`Tampilkan daftar pesanan (${nf(shown.length)}) ▾`}</button>`:'<p class="cs-empty">Belum ada pesanan untuk pilihan ini.</p>'}
  ${open&&shown.length?`<div class="cs-orders">${list}</div>`:''}</section>`;
}
function checkView(){
 // Owner 2026-12-02: rincian disembunyikan dulu -- pilih tanggal (dan status) baru tabel & isi sheet tampil.
 // Tombol "Input semua ke web" dipindah ke paling atas supaya jelas.
 const C=compare(),byDate=new Map();for(const r of C.rows){if(!byDate.has(r.date))byDate.set(r.date,[]);byDate.get(r.date).push(r);}
 const sheetAt=[...S.sheet.values()].map(x=>x.at).filter(Boolean).sort((a,b)=>(b.seconds||0)-(a.seconds||0))[0];
 const st=r=>r.ok?'<span class="st ok">Sama</span>':r.onlySheet?'<span class="st warn">Belum diinput di web</span>':r.onlyWeb?'<span class="st info">Belum ada di sheet</span>':`<span class="st bad">Selisih ${r.web>r.sheet?'+':''}${nf(r.web-r.sheet)}</span>`;
 const sheetList=C.sheetAll.filter(o=>o.date>=addD(today(),-1)).sort((a,b)=>(a.date+a.outlet).localeCompare(b.date+b.outlet));
 const done=new Set(S.orders.map(x=>x.sheetKey).filter(Boolean)),todo=sheetList.filter(o=>!done.has(o.k));
 const dates=[...new Set([...byDate.keys(),...sheetList.map(o=>o.date)])].sort();
 if(S.cekDate&&!dates.includes(S.cekDate))S.cekDate='';
 const f=S.cekF||'bad',sel=S.cekDate;
 const top=`<div class="cs-cek-top">${todo.length?(canEdit()?`<button type="button" class="button fp-primary cs-big" data-simport-all>Input semua pesanan sheet ke web (${nf(todo.length)})</button><span>Pesanan sheet kemarin &amp; seterusnya yang belum ada di web. Setelah masuk, lengkapi yang bertanda <b>Belum lengkap</b> di Daftar pesanan.</span>`:`<span class="st warn">${nf(todo.length)} pesanan sheet belum diinput ke web</span>`):(sheetList.length?'<span class="st ok">Semua pesanan sheet sudah ada di web</span>':'')}</div>`;
 // Tanggal bermasalah (selisih / belum di web) + kemarin s.d. lusa jadi tombol; tanggal lain lewat pilihan "Tanggal lain".
 const near=new Set([-1,0,1,2].map(n=>addD(today(),n))),issue=d=>(byDate.get(d)||[]).some(r=>!r.ok)||sheetList.some(o=>o.date===d&&!done.has(o.k));
 const chipDates=dates.filter(d=>near.has(d)||issue(d)||d===sel),otherDates=dates.filter(d=>!chipDates.includes(d));
 const chips=chipDates.map(d=>{const rs=byDate.get(d)||[],b=rs.filter(r=>!r.ok).length,t=sheetList.filter(o=>o.date===d&&!done.has(o.k)).length;return `<button type="button" class="cs-dchip ${sel===d?'on':''} ${b?'bad':''}" data-cek-date="${esc(d)}"><b>${esc(dLabel(d))}</b><small>${b?nf(b)+' selisih':'cocok'}${t?' · '+nf(t)+' belum di web':''}</small></button>`;}).join('')+(otherDates.length?`<select class="cs-dother" data-cek-other aria-label="Tanggal lain"><option value="">Tanggal lain (${nf(otherDates.length)}, semua cocok)</option>${otherDates.map(d=>`<option value="${esc(d)}">${esc(dLabel(d))} · ${esc(d)}</option>`).join('')}</select>`:'');
 let body='';
 if(!sel)body=`<p class="cs-cek-hint">Pilih tanggal di atas untuk melihat rincian pencocokan dan isi sheet.</p>`;
 else{
  const rs=(byDate.get(sel)||[]).filter(r=>f==='all'||(f==='bad'?!r.ok:r.ok));
  const sl=sheetList.filter(o=>o.date===sel);
  const fb=(k,l,n)=>`<button type="button" class="cs-fchip ${f===k?'on':''}" data-cek-f="${k}">${l} <em>${nf(n)}</em></button>`;
  const all=byDate.get(sel)||[];
  body=`<div class="cs-cek-day"><div class="cs-cek-dh"><h3>${esc(dLabel(sel))} <small>${esc(sel)}</small></h3><div class="cs-fchips">${fb('bad','Selisih',all.filter(r=>!r.ok).length)}${fb('ok','Cocok',all.filter(r=>r.ok).length)}${fb('all','Semua',all.length)}</div></div>
   ${rs.length?`<table class="cs-cek"><thead><tr><th>Outlet</th><th>Kue</th><th>Web</th><th>Sheet</th><th>Status</th></tr></thead><tbody>${rs.map(r=>`<tr class="${r.ok?'':'bad'}"><td>${esc(outletName(r.outlet))}</td><td>${esc(CORE[r.p])}</td><td>${nf(r.web)}</td><td>${nf(r.sheet)}${r.unknown?' <small title="sebagian jumlah di sheet belum terbaca">?</small>':''}</td><td>${st(r)}</td></tr>`).join('')}</tbody></table>`:`<p class="cs-cek-hint">${f==='bad'?'Tidak ada selisih di tanggal ini.':'Tidak ada baris.'}</p>`}
   ${sl.length?`<details class="cs-sheet-det" ${S.cekSheetOpen?'open':''} data-cek-sheet><summary>Isi sheet PESANAN tanggal ini <em>${nf(sl.length)} pesanan${sl.some(o=>!done.has(o.k))?' · '+nf(sl.filter(o=>!done.has(o.k)).length)+' belum di web':''}</em></summary>
    <div class="cs-orders">${sl.map(o=>`<article class="cs-o sheet"><div class="cs-o-h"><div><b>${esc(outletName(o.outlet))}</b></div><span class="cs-o-d">${esc(dLabel(o.date))}</span></div><p class="cs-o-txt">${esc(o.text||'').replace(/\n/g,'<br>')}</p><div class="cs-o-f">${o.total?`<strong>${rp(o.total)}</strong>`:''}${o.status?`<span class="pay">${esc(o.status)}</span>`:''}${done.has(o.k)?'<span class="st ok">Sudah di web</span>':canEdit()?`<button type="button" class="button" data-simport="${esc(o.k)}">Input ke web</button>`:'<span class="st warn">Belum di web</span>'}</div></article>`).join('')}</div></details>`:''}
  </div>`;
 }
 return `<section class="cs-panel"><div class="cs-cek-head"><div><h2>Cocokkan dengan sheet PESANAN</h2><p>Mulai 1 Desember 2026 pesanan diinput di web. Sheet PESANAN hanya dicocokkan per outlet, tanggal, dan kue. Sheet tersinkron otomatis tiap 15 menit (08.30–23.00)${sheetAt?` · terakhir ${esc(when(sheetAt))}`:''}.</p></div><div class="cs-kpis small"><div class="${C.bad.length?'bad':''}"><span>Selisih</span><b>${nf(C.bad.length)}</b></div><div><span>Cocok</span><b>${nf(C.rows.length-C.bad.length)}</b></div></div></div>
  ${top}
  ${S.sheetErr?`<p class="cs-warn">${esc(S.sheetErr)}</p>`:!C.sheetAll.length?'<p class="cs-warn">Belum ada data sheet sejak 1 Desember 2026 yang tersinkron. Sinkron berjalan otomatis tiap 15 menit.</p>':''}
  ${dates.length?`<div class="cs-dchips">${chips}</div>`:''}
  ${body}
 </section>`;
}

// ---------- Impor pesanan sheet ke web ----------
const CORE_MENU=['Ogura Cheese','Ogura Chocolate','Malmil Cheese','Malmil Chocolate','Mini Satuan - Cheese','Mini Satuan - Coklat','Mini Satuan - Durian','Chiffon Classic Keju','Chiffon Classic Ekstra Keju','Chiffon Classic Buttermilk','Chiffon Lite Ekstra Keju','Chiffon Lite Keju'];
function sheetToOrder(o){
 const items=[];let unknown=false;(o.qty||[]).forEach((v,p)=>{if(v===null||v===undefined){unknown=true;return;}if(!(v>0))return;const m=MENU.find(x=>x.name===CORE_MENU[p]);items.push({n:m.name,label:m.label,p,q:v,price:m.price,top:'',topLabel:'',tp:0,note:''});});
 const total=Number.isInteger(o.total)&&o.total>0?o.total:items.reduce((s,it)=>s+it.price*it.q,0);
 return {recv:'',sheetKey:o.k,src:'sheet',date:o.date,time:'',outlet:o.outlet&&o.outlet!==''?o.outlet:'',mode:'ambil',customer:'',phone:'',note:('Dari sheet: '+String(o.text||'')).slice(0,400),items,total,pay:/lunas/i.test(o.status||'')?'lunas':/dp/i.test(o.status||'')?'dp':'belum',dp:0,status:'aktif',qtyUnknown:unknown||!items.length};
}
async function importSheet(list){
 const done=new Set(S.orders.map(x=>x.sheetKey).filter(Boolean)),todo=list.filter(o=>!done.has(o.k));let ok=0,fail=0;
 for(const o of todo){const d=sheetToOrder(o);delete d.qtyUnknown;if(!d.items.length)d.items=[{n:'Perlu dicek',label:'Jumlah kue belum terbaca dari sheet',p:-1,q:1,price:0,top:'',topLabel:'',tp:0,note:''}];
  try{await addDoc(collection(db,'csOrders'),{...d,by:S.user.uid,byName:String(S.name||'').slice(0,60),at:serverTimestamp()});ok++;}catch{fail++;}}
 alert(fail?`${ok} pesanan masuk ke web, ${fail} gagal (aturan Firestore mungkin belum diperbarui).`:`${ok} pesanan dari sheet masuk ke web. Lengkapi yang bertanda "Belum lengkap" di Daftar pesanan.`);
}
// ---------- Atur produk POS ----------
function productView(){
 const F=fcProducts(),chg=productChanges(),hid=new Set((cfg().hidden||[]).map(low)),custom=cfg().custom||[],C=cfg();
 const fcNew=F?F.extra.filter(x=>!inEsb(x.name)):[],menuCats=cats(true).slice(1),tcs=topCats(true),all=[...menuCats,...tcs.map(([k,l])=>[k,l])],hidC=new Set(C.hiddenCats||[]),items=allItems(),ro=canEdit()?'':'disabled';
 const tmSel=(v,attr)=>`<select ${attr} ${ro}>${[['full','Full'],['half','Setengah-setengah'],['one','Setengah saja']].map(([k,l])=>`<option value="${k}" ${v===k?'selected':''}>${l}</option>`).join('')}</select>`;
 const catSel=(v,attr,withTop=true)=>`<select ${attr} ${ro}>${(withTop?all:menuCats).map(([k,l])=>`<option value="${esc(k)}" ${v===k?'selected':''}>${esc(l)}${hidC.has(k)?' (disembunyikan)':''}</option>`).join('')}</select>`;
 const pSel=(v,attr)=>`<select ${attr} ${ro}><option value="">Tidak dihitung</option>${(F?.core||CORE).map((l,i)=>`<option value="${i}" ${v===i?'selected':''}>${esc(l)}</option>`).join('')}</select>`;
 const row=m=>{const ovP=Number(C.prices?.[m.key])>0,isNew=m.custom;return `<div class="cs-me-row${hid.has(m.key)?' off':''}">
   <label class="cs-me-show" title="Tampil di Input pesanan"><input type="checkbox" data-pshow="${esc(m.key)}" ${hid.has(m.key)?'':'checked'} ${ro}></label>
   <div class="cs-me-name"><input class="cs-in" data-mname="${esc(m.key)}" value="${esc(m.label)}" placeholder="${esc(m.baseLabel)}" aria-label="Nama tampil ${esc(m.baseLabel)}" ${ro}>
    <small>${isNew?'Menu tambahan CS':m.fc?'Produk Forecast':'ESB: '+esc(m.name)}${m.p>=0?` · dihitung ke Forecast: ${esc((F?.core||CORE)[m.p])}`:''}</small></div>
   <div class="cs-me-price"><input class="cs-in" data-mprice="${esc(m.key)}" inputmode="numeric" value="${m.noPrice?'':nf(m.price)}" placeholder="Harga" aria-label="Harga ${esc(m.label)}" ${ro}>
    <small>${ovP?`diubah CS · ${isNew?'awal':'ESB'} ${rp(m.base)} <button type="button" class="cs-link" data-mreset="${esc(m.key)}" ${ro}>kembalikan</button>`:isNew?'':'harga ESB'}</small></div>
   ${catSel(m.cat,`data-mcat="${esc(m.key)}" aria-label="Kategori ${esc(m.label)}"`,!!isNew)}
   ${isNew?`${isTopCat(m.cat)?tmSel(m.tmode,`data-mtm="${esc(m.name)}" aria-label="Jenis topping"`):pSel(m.p,`data-mp="${esc(m.name)}" aria-label="Dihitung ke Forecast"`)}<button type="button" class="cs-link danger" data-cdel="${esc(m.name)}" ${ro}>Hapus</button>`:'<span></span><span></span>'}</div>`;};
 const MODE_L={full:'Full',half:'Setengah-setengah',one:'Setengah saja'};
 const topRow=(t,g,mode,cl)=>{const ovP=Number(C.prices?.[t.key])>0;return `<div class="cs-me-row${hid.has(t.key)?' off':''}">
   <label class="cs-me-show" title="Tampil di jendela topping"><input type="checkbox" data-pshow="${esc(t.key)}" ${hid.has(t.key)?'':'checked'} ${ro}></label>
   <div class="cs-me-name"><input class="cs-in" data-mname="${esc(t.key)}" value="${esc(t.label)}" placeholder="${esc(t.baseLabel)}" aria-label="Nama topping ${esc(t.baseLabel)}" ${ro}><small>ESB: ${esc(t.name)} · ${MODE_L[mode]}</small></div>
   <div class="cs-me-price"><input class="cs-in" data-mprice="${esc(t.key)}" inputmode="numeric" value="${nf(t.price)}" aria-label="Harga topping ${esc(t.label)}" ${ro}><small>${ovP?`diubah CS · ESB ${rp(t.base)} <button type="button" class="cs-link" data-mreset="${esc(t.key)}" ${ro}>kembalikan</button>`:'harga ESB'}</small></div>
   <span class="cs-me-fixed">${esc(cl)}</span><span></span><span></span></div>`;};
 const builtinTops=k=>{const g=TOP_CATS.find(c=>c[0]===k)?.[2];if(!g||!TOPS[g])return [];return Object.entries(TOPS[g]).flatMap(([mode,l])=>l.map(t=>[t,g,mode]));};
 const topRows=Object.entries(TOPS).map(([g,grp])=>`<div class="cs-pcat"><h4><i style="background:${famOf(g)}"></i>Topping ${g==='malmil'?'Malmil':'Ogura'}</h4>${Object.values(grp).flat().map(t=>{const ov=Number(C.prices?.[t.key])>0;return `<div class="cs-me-top"><span>${esc(t.label)}</span><input class="cs-in" data-mprice="${esc(t.key)}" inputmode="numeric" value="${nf(t.price)}" aria-label="Harga topping ${esc(t.label)}" ${ro}>${ov?`<button type="button" class="cs-link" data-mreset="${esc(t.key)}" title="Harga ESB ${rp(t.base)}" ${ro}>ESB ${rp(t.base)}</button>`:'<small>ESB</small>'}</div>`;}).join('')}</div>`).join('');
 return `<section class="cs-panel"><div class="cs-cek-head"><div><h2>Atur menu POS</h2><p>Ubah harga, nama tampil, kategori, tambah menu & kategori baru. Harga dari ESB dipakai sampai diubah di sini; perubahan langsung berlaku untuk semua akun CS dan pesanan baru (pesanan lama tetap memakai harga saat dicatat).${C.updatedByName?` Terakhir diatur ${esc(C.updatedByName)}${C.updatedAt?' · '+esc(when(C.updatedAt)):''}.`:''}</p></div></div>
  ${S.cfgMsg?`<p class="cs-msg ok" role="status">${esc(S.cfgMsg)}</p>`:''}
  ${chg.length?`<div class="cs-alert info"><b>Perubahan produk di Forecast</b><span>${chg.map(c=>esc(c.text)).join('<br>')}</span><button type="button" class="button" data-seen>Tandai sudah dilihat</button></div>`:!C.seen&&F?`<div class="cs-alert info"><b>Mulai pantau perubahan produk</b><span>Simpan daftar produk Forecast sekarang sebagai patokan. Setelah itu web CS memberi tanda bila Forecast mengganti nama atau menambah produk.</span><button type="button" class="button" data-seen>Mulai pantau</button></div>`:''}
  ${canEdit()?`<div class="cs-me-add"><h3 class="cs-sub">Tambah menu baru</h3><div class="cs-me-form"><input class="cs-in" data-new="name" placeholder="Nama menu" maxlength="60"><input class="cs-in" data-new="price" inputmode="numeric" placeholder="Harga jual">${catSel(S.cat&&S.cat!=='all'&&catExists(S.cat)?S.cat:'lain','data-new="cat" aria-label="Kategori"')}${pSel(-1,'data-new="p" aria-label="Dihitung ke Forecast sebagai"')}${tmSel('full','data-new="mode" aria-label="Jenis topping" hidden')}<button type="button" class="button fp-primary" data-madd>Tambah menu</button></div>
   <p class="cs-hint">"Dihitung ke Forecast" dipilih hanya kalau menu ini sebenarnya kue produksi pabrik (mis. paket berisi Ogura Cheese), supaya pesanannya ikut masuk perencanaan.</p></div>`:''}
  ${fcNew.filter(x=>!custom.some(c=>low(c.name)===low(x.name))).length&&canEdit()?`<h3 class="cs-sub">Produk Forecast yang belum ada di ESB</h3><div class="cs-prodnew">${fcNew.filter(x=>!custom.some(c=>low(c.name)===low(x.name))).map(x=>`<div class="cs-pn"><b>${esc(x.name)}</b><input class="cs-in" data-cprice="${esc(x.name)}" inputmode="numeric" placeholder="Harga jual">${catSel(CAT_OF_FC[x.cat]||'lain',`data-ccat="${esc(x.name)}"`)}<button type="button" class="button fp-primary" data-cadd="${esc(x.name)}">Tambah ke POS</button></div>`).join('')}</div>`:''}
  <h3 class="cs-sub">Kategori</h3><div class="cs-me-cats">${all.map(([k,l])=>{const own=(C.cats||[]).some(x=>x?.key===k),n=items.filter(m=>m.cat===k).length;const sv=serveOf(k),nn=n+(sv?builtinTops(k).length:0);return `<div class="cs-me-cat${hidC.has(k)?' off':''}"><input type="color" data-catcolor="${esc(k)}" value="${esc(famOf(k))}" aria-label="Warna ${esc(l)}" ${ro}><input class="cs-in" data-catname="${esc(k)}" value="${esc(l)}" aria-label="Nama kategori" ${ro}><small>${nf(nn)} ${sv?`topping · untuk ${esc(cats(true).find(c=>c[0]===sv)?.[1]||sv)}`:'menu'}</small><label class="cs-me-tg"><input type="checkbox" data-catshow="${esc(k)}" ${hidC.has(k)?'':'checked'} ${ro}>Tampil</label>${own?`<button type="button" class="cs-link danger" data-catdel="${esc(k)}" ${ro}>Hapus</button>`:''}</div>`;}).join('')}
   ${canEdit()?`<div class="cs-me-cat add"><input type="color" data-newcat="color" value="#2f7d63" aria-label="Warna kategori baru"><input class="cs-in" data-newcat="name" placeholder="Nama kategori baru" maxlength="30"><select data-newcat="for" aria-label="Jenis kategori"><option value="">Kategori menu</option>${menuCats.map(([k,l])=>`<option value="${esc(k)}">Topping untuk ${esc(l)}</option>`).join('')}</select><button type="button" class="button" data-catadd>Tambah kategori</button></div>`:''}</div>
  <h3 class="cs-sub">Menu per kategori</h3><div class="cs-me-list">${all.map(([k,l])=>{const list=items.filter(m=>m.cat===k),bt=builtinTops(k),sv=serveOf(k),n=list.length+bt.length;return `<div class="cs-me-group${sv?' top':''}"><h4><i style="background:${famOf(k)}"></i>${esc(l)}${sv?` <small>· muncul saat memilih menu ${esc(cats(true).find(c=>c[0]===sv)?.[1]||sv)}</small>`:''}${hidC.has(k)?' <small>· kategori disembunyikan</small>':''}<span>${nf(n)}</span></h4>${n?`<div class="cs-me-head"><span>Tampil</span><span>Nama tampil</span><span>Harga</span><span>Kategori</span><span></span><span></span></div>${bt.map(([t,g,mode])=>topRow(t,g,mode,l)).join('')}${list.map(row).join('')}`:`<p class="cs-empty">${sv?'Belum ada topping. Tambahkan lewat "Tambah menu baru" dengan kategori ini.':'Belum ada menu.'}</p>`}</div>`;}).join('')}</div></section>`;
}
const numIn=v=>Math.max(0,Math.round(Number(String(v||'').replace(/\D/g,''))||0));
function setMap(field,key,val){const m={...(cfg()[field]||{})};if(val===undefined||val===''||val===null)delete m[key];else m[key]=val;return {[field]:m};}

// ---------- Jendela topping & checkout ----------
function openTop(m,lineIdx=null){
 const it=lineIdx!=null?S.order.items[lineIdx]:null,cur=it?topsOf(it.top)[0]:null;let mode='none';const g0=toppingsFor(m)||{};if(cur)for(const k of ['full','half','one','lain'])if(g0[k]?.some(x=>x.name===cur.name))mode=k;
 S.topSheet={m,lineIdx,mode,top:cur?(mode==='full'?topsOf(it.top).map(x=>x.name).join(TSEP):cur.name):'',q:it?.q||1,note:it?.note||''};paintModal();
}
function paintModal(){
 const el=$('cs-modal');if(!el)return;
 if(S.topSheet){const sh=S.topSheet,m=sh.m,g=toppingsFor(m)||{},sel=String(sh.top||'').split(TSEP).filter(Boolean),unit=m.price+topsPrice(sh.top);
  el.innerHTML=`<div class="cs-modal" role="dialog" aria-modal="true" aria-label="Atur ${esc(m.label)}"><div class="cs-mbox"><header><div><b>${esc(m.label)}</b><span>${rp(m.price)} per kue</span></div><button type="button" class="cs-x" data-mclose aria-label="Tutup">×</button></header>
   <p class="cs-step-h">1. Pilih topping</p><div class="cs-seg cs-tmodes">${TOP_MODES.filter(([k])=>k==='none'||g[k]?.length).map(([k,l])=>`<button type="button" data-tmode="${k}" class="${sh.mode===k?'on':''}">${k==='lain'&&!g.full&&!g.half&&!g.one?'Topping':l}</button>`).join('')}</div>
   ${sh.mode==='none'?'<p class="cs-hint">Kue polos tanpa topping.</p>':`${sh.mode==='full'?`<p class="cs-hint">Bisa pilih sampai ${FULL_MAX} topping (full + full)${sel.length?` · terpilih ${sel.length}`:''}. Klik lagi untuk batal.</p>`:''}<div class="cs-tops">${(g[sh.mode]||[]).map(x=>`<button type="button" data-top="${esc(x.name)}" class="${sel.includes(x.name)?'on':''}"><b>${esc(x.label)}</b><span>+${rp(x.price)}</span></button>`).join('')}</div>`}
   <p class="cs-step-h">2. Jumlah & tulisan</p><div class="cs-mrow"><div class="cs-step big"><button type="button" data-sdec>−</button><input data-sq inputmode="numeric" value="${sh.q}" aria-label="Jumlah"><button type="button" data-sinc>+</button></div><input class="cs-in" data-snote value="${esc(sh.note)}" maxlength="80" placeholder="Tulisan di kue (opsional)"></div>
   <footer><button type="button" class="button quiet" data-mclose>Batal</button><button type="button" class="button fp-primary" data-sok ${sh.mode!=='none'&&!sh.top?'disabled':''}>${sh.lineIdx!=null?'Simpan':'Masukkan keranjang'} · ${rp(unit*sh.q)}</button></footer></div></div>`;return;}
 if(S.checkout){const o=S.order,tot=orderTotal(o);
  el.innerHTML=`<div class="cs-modal" role="dialog" aria-modal="true" aria-label="Data pesanan"><div class="cs-mbox wide"><header><div><b>${S.editId?'Ubah data pesanan':'Data pelanggan & pembayaran'}</b><span>${nf(itemCount(o))} item · ${rp(tot)}</span></div><button type="button" class="cs-x" data-mclose aria-label="Tutup">×</button></header>
   <div class="cs-form">
    <label class="w2">Pesanan masuk (tanggal & jam)<input type="datetime-local" data-f="recv" value="${esc(o.recv)}"></label>
    <div class="w2 cs-recvhint">Waktu pelanggan memesan ke CS. Otomatis terisi sekarang; ubah bila pesanan diterima lebih awal.</div>
    <label class="w2">Nama pelanggan *<input data-f="customer" value="${esc(o.customer)}" maxlength="60" autocomplete="off"></label>
    <label class="w2">No. HP *<input data-f="phone" value="${esc(o.phone)}" inputmode="tel" maxlength="20" autocomplete="off"></label>
    <div class="cs-seg w4" role="group" aria-label="Cara">${[['ambil','Ambil di outlet'],['kirim','Diantar']].map(([k,l])=>`<button type="button" data-mode="${k}" class="${o.mode===k?'on':''}">${l}</button>`).join('')}</div>
    <div class="w4 cs-opick"><span>${o.mode==='kirim'?'Dikirim dari outlet *':'Outlet pengambilan *'}</span>${(()=>{const ar=S.pickArea||areaOfOutlet(o.outlet);return `<div class="cs-seg cs-areas">${[...AREAS.map(a=>[a[0],a[1]]),['Pabrik','bukan outlet']].map(([k,sub])=>`<button type="button" data-parea="${k}" class="${ar===k?'on':''}"><b>${k}</b><small>${sub}</small></button>`).join('')}</div>${ar&&ar!=='Pabrik'?`<div class="cs-ochips">${(AREAS.find(a=>a[0]===ar)?.[2]||[]).map(id=>[id,outletName(id)]).sort((a,b)=>a[1].localeCompare(b[1])).map(([id,l])=>`<button type="button" data-pout="${id}" class="${o.outlet===id?'on':''}">${esc(l)}</button>`).join('')}</div>`:ar==='Pabrik'?'<p class="cs-hint">Pesanan diambil / diproduksi di pabrik.</p>':'<p class="cs-hint">Pilih area dulu.</p>'}`;})()}</div>
    <label>Tanggal ${o.mode==='kirim'?'kirim':'ambil'} *<input type="date" data-f="date" value="${esc(o.date)}"></label>
    <label>Jam<input type="time" data-f="time" value="${esc(o.time)}"></label>
    <label class="w4">Catatan<textarea data-f="note" maxlength="400" rows="2" placeholder="alamat antar, packing, dll.">${esc(o.note)}</textarea></label>
    <div class="w4 cs-payrow"><span>Pembayaran</span><div class="cs-seg">${[['lunas','Lunas'],['dp','DP'],['belum','Belum bayar']].map(([k,l])=>`<button type="button" data-pay="${k}" class="${o.pay===k?'on':''}">${l}</button>`).join('')}</div>${o.pay==='dp'?`<input class="cs-in" data-f="dp" inputmode="numeric" value="${esc(o.dp||'')}" placeholder="Nominal DP">`:''}</div>
    <div class="w4 cs-payrow"><span>Diskon</span><div class="cs-seg">${[['pct','%'],['rp','Rp']].map(([k,l])=>`<button type="button" data-disct="${k}" class="${(o.disc?.t||'pct')===k?'on':''}">${l}</button>`).join('')}</div><input class="cs-in" data-disc inputmode="numeric" value="${esc(o.disc?.v||'')}" placeholder="${o.disc?.t==='rp'?'Nominal potongan':'Persen, mis. 10'}"><small class="cs-dischint">${discRp(o)?`potongan ${rp(discRp(o))}`:''}</small></div>
    <label class="w4 cs-adjrow"><input type="checkbox" data-adj ${isAdj(o)?'checked':''}><span><b>Adjust · harga HPP pabrik</b><small>Tetap masuk Forecast sebagai pesanan (stok disiapkan), tapi tidak dihitung ke omzet / total nilai. Tampil di daftar pesanan dengan tanda Adjust.</small></span></label>
   </div>
   <div class="cs-sumbox"><ul>${o.items.map(orderLine).join('')}</ul><div><span class="cs-subl">${discRp(o)?`Subtotal ${rp(orderGross(o))} · diskon ${o.disc.t==='pct'?`${nf(Number(o.disc.v))}% `:''}−${rp(discRp(o))}`:''}</span><span>Total${isAdj(o)?' <em class="cs-adjtag">Adjust</em>':''}</span><strong>${rp(tot)}</strong>${o.pay==='dp'&&o.dp?`<small>sisa bayar ${rp(Math.max(0,tot-o.dp))}</small>`:''}</div></div>
   <footer><p class="cs-msg" role="status">${esc(S.msg)}</p><button type="button" class="button quiet" data-mclose>Kembali ke keranjang</button><button type="button" class="button fp-primary" data-save ${S.busy?'disabled':''}>${S.busy?'Menyimpan…':S.editId?'Simpan perubahan':'Simpan pesanan'}</button></footer></div></div>`;
  return;}
 el.innerHTML='';
}
function addLine(m,{q=1,top='',note=''}={}){
 const ts=topsOf(top),line={n:m.name,label:m.label,p:m.p,q,price:m.price,top:ts.map(t=>t.name).join(TSEP),topLabel:ts.map(t=>t.label).join(TSEP),tp:ts.reduce((a,t)=>a+(t.price||0),0),note,topable:hasTops(m)};
 const ex=S.order.items.find(it=>lineKey(it)===lineKey(line));if(ex)ex.q+=q;else S.order.items.push(line);
}

// ---------- Simpan / hapus ----------
async function save(){
 const o=S.order;S.msg='';
 if(!o.customer.trim()){S.msg='Isi nama pelanggan.';return paintModal();}
 if(!o.phone.trim()){S.msg='Isi No. HP pelanggan.';return paintModal();}
 if(!o.outlet){S.msg='Pilih outlet.';return paintModal();}
 if(!/^\d{4}-\d{2}-\d{2}$/.test(o.date)){S.msg='Isi tanggal.';return paintModal();}
 if(!o.items.length){S.msg='Keranjang masih kosong.';return paintModal();}
 const items=o.items.map(it=>({n:it.n,label:it.label||it.n,p:it.p,q:Math.max(1,Math.round(it.q)),price:Math.round(it.price),top:it.top||'',topLabel:it.topLabel||'',tp:Math.round(it.tp||0),note:String(it.note||'').slice(0,80)}));
 const data={recv:String(o.recv||'').slice(0,16),sheetKey:String(o.sheetKey||'').slice(0,20),src:o.src||'web',date:o.date,time:o.time||'',outlet:o.outlet,mode:o.mode,customer:o.customer.trim().slice(0,60),phone:o.phone.trim().slice(0,20),note:o.note.trim().slice(0,400),items,total:Math.round(orderTotal(o)),pay:o.pay,dp:o.pay==='dp'?Math.round(Number(o.dp)||0):0,status:'aktif'};
 const dr=discRp(o);if(dr>0){data.sub=Math.round(orderGross(o));data.disc={t:o.disc.t==='rp'?'rp':'pct',v:Math.round(Number(o.disc.v)||0),rp:dr};}
 if(isAdj(o))data.adj=true;
 S.busy=true;paintModal();const who=String(S.name||'').slice(0,60);
 try{if(S.editId)await updateDoc(doc(db,'csOrders',S.editId),{...data,...(data.disc?{}:{sub:deleteField(),disc:deleteField()}),...(data.adj?{}:{adj:deleteField()}),editedBy:S.user.uid,editedByName:who,editedAt:serverTimestamp()});
  else await addDoc(collection(db,'csOrders'),{...data,by:S.user.uid,byName:who,at:serverTimestamp()});
  const was=S.editId;S.order=blankOrder();S.editId=null;S.checkout=false;S.msg=was?'Perubahan tersimpan.':`Pesanan ${data.customer} tersimpan dan masuk ke Forecast.`;
 }catch(e){S.msg='Belum tersimpan. '+(/permission/i.test(e?.message||'')?'Aturan Firestore Pesanan CS belum diperbarui.':'Periksa koneksi lalu coba lagi.');}
 S.busy=false;paintModal();paintTabs();if(S.view==='kasir'){paintCart();paintGrid();}
}

// ---------- Event ----------
const EDIT_SEL='[data-add],[data-box],[data-checkout],[data-save],[data-oedit],[data-odel],[data-simport],[data-simport-all],[data-seen],[data-cadd],[data-cdel]';
document.addEventListener('click',async e=>{
 if(!canEdit()&&e.target.closest(EDIT_SEL)){e.stopImmediatePropagation();alert('Hanya Admin CS yang bisa mengisi atau mengubah pesanan.');return;}
 const ckd=e.target.closest('[data-cek-date]');if(ckd){S.cekDate=S.cekDate===ckd.dataset.cekDate?'':ckd.dataset.cekDate;paintView();return;}
 const ckf=e.target.closest('[data-cek-f]');if(ckf){S.cekF=ckf.dataset.cekF;paintView();return;}
 const cks=e.target.closest('[data-cek-sheet] > summary');if(cks){S.cekSheetOpen=!cks.parentElement.open;}
 const v=e.target.closest('[data-view]');if(v&&!canEdit()&&['kasir','produk'].includes(v.dataset.view))return;if(v){S.view=v.dataset.view;paintTabs();paintView();window.scrollTo({top:0});return;}
 const c=e.target.closest('[data-cat]');if(c){S.cat=c.dataset.cat;S.q='';paintView();return;}
 const a=e.target.closest('[data-add]');if(a){const m=menu().find(x=>x.id===a.dataset.add);if(!m)return;S.msg='';if(hasTops(m))openTop(m);else{addLine(m);paintCart();paintGrid();}return;}
 const bx=e.target.closest('[data-box]');if(bx){const m=MENU.find(x=>x.id===bx.dataset.box);addLine(m,{q:9});addLine(MENU.find(x=>x.name==='Box Mini'));paintCart();paintGrid();return;}
 const el=e.target.closest('[data-edit-line]');if(el){const it=S.order.items[+el.dataset.editLine],m=findMenu(it?.n);if(hasTops(m))openTop(m,+el.dataset.editLine);return;}
 const inc=e.target.closest('[data-inc]'),dec=e.target.closest('[data-dec]'),del=e.target.closest('[data-del]');
 if(inc||dec){const i=+(inc||dec).dataset[inc?'inc':'dec'],it=S.order.items[i];if(dec&&it.q<=1){S.order.items.splice(i,1);}else it.q+=inc?1:-1;paintCart();paintGrid();return;}
 if(del){S.order.items.splice(+del.dataset.del,1);paintCart();paintGrid();return;}
 if(e.target.closest('[data-clear]')){if(S.order.items.length&&!S.editId&&!confirm('Kosongkan keranjang?'))return;S.order=blankOrder();S.editId=null;S.msg='';paintTabs();paintCart();paintGrid();return;}
 if(e.target.closest('[data-checkout]')){if(!S.order.recv)S.order.recv=nowWib();S.pickArea=areaOfOutlet(S.order.outlet);S.checkout=true;S.msg='';paintModal();setTimeout(()=>document.querySelector('[data-f="customer"]')?.focus(),30);return;}
 if(e.target.closest('[data-mclose]')||e.target.classList?.contains('cs-modal')){S.topSheet=null;S.checkout=false;paintModal();return;}
 const pa=e.target.closest('[data-parea]');if(pa){S.pickArea=pa.dataset.parea;if(S.pickArea==='Pabrik')S.order.outlet=FACTORY;else if(areaOfOutlet(S.order.outlet)!==S.pickArea)S.order.outlet='';paintModal();return;}
 const po=e.target.closest('[data-pout]');if(po){S.order.outlet=po.dataset.pout;paintModal();return;}
 const md=e.target.closest('[data-mode]');if(md){S.order.mode=md.dataset.mode;paintModal();return;}
 const py=e.target.closest('[data-pay]');if(py){S.order.pay=py.dataset.pay;paintModal();return;}
 if(e.target.closest('[data-save]')){save();return;}
 const sh=S.topSheet;
 if(sh){
  const tm=e.target.closest('[data-tmode]');if(tm){sh.mode=tm.dataset.tmode;sh.top='';paintModal();return;}
  const tp=e.target.closest('[data-top]');if(tp){const n=tp.dataset.top;if(sh.mode==='full'){let l=String(sh.top||'').split(TSEP).filter(Boolean);l=l.includes(n)?l.filter(x=>x!==n):[...l,n].slice(-FULL_MAX);sh.top=l.join(TSEP);}else sh.top=n;paintModal();return;}
  if(e.target.closest('[data-sinc]')){sh.q++;paintModal();return;}
  if(e.target.closest('[data-sdec]')){sh.q=Math.max(1,sh.q-1);paintModal();return;}
  if(e.target.closest('[data-sok]')){if(sh.lineIdx!=null)S.order.items.splice(sh.lineIdx,1);addLine(sh.m,{q:sh.q,top:sh.mode==='none'?'':sh.top,note:sh.note.trim()});S.topSheet=null;paintModal();paintCart();paintGrid();return;}
 }
 const lm=e.target.closest('[data-lmode]');if(lm){S.listMode=lm.dataset.lmode;S.listMissing=false;S.listOpen=false;paintView();return;}
 const lsx=e.target.closest('[data-lstep]');if(lsx){S.listDay=addD(S.listDay||today(),+lsx.dataset.lstep);paintView();return;}
 if(e.target.closest('[data-ltoday]')){S.listDay=today();paintView();return;}
 if(e.target.closest('[data-ltoggle]')){S.listOpen=!(S.listOpen||S.listMissing||S.listQ.trim());if(!S.listOpen){S.listMissing=false;}paintView();return;}
 const lg=e.target.closest('[data-lgo]');if(lg){S.listMode='day';S.listDay=lg.dataset.lgo;S.listMissing=false;S.listOpen=true;paintView();return;}
 if(e.target.closest('[data-ladj]')){S.listAdj=!S.listAdj;paintView();return;}
 const dt=e.target.closest('[data-disct]');if(dt){S.order.disc={t:dt.dataset.disct,v:0};paintModal();return;}
 if(e.target.closest('[data-lmiss]')){S.listMissing=!S.listMissing;paintView();return;}
 const si=e.target.closest('[data-simport]');if(si){const o=compare().sheetAll.find(x=>x.k===si.dataset.simport);if(o){si.disabled=true;si.textContent='Menyimpan…';await importSheet([o]);}return;}
 const sa=e.target.closest('[data-simport-all]');if(sa){const all=compare().sheetAll.filter(o=>o.date>=addD(today(),-1));if(!confirm(`Masukkan ${all.length} pesanan sheet yang belum ada di web? Nama & No. HP perlu dilengkapi setelahnya.`))return;sa.disabled=true;sa.textContent='Menyimpan…';await importSheet(all);return;}
 if(e.target.closest('[data-seen]')){const F=fcProducts();if(F)await saveCfg({seen:{core:F.core,extra:F.extra.map(x=>x.name)}},'Perubahan produk ditandai sudah dilihat.');return;}
 if(e.target.closest('[data-madd]')){const q=k=>document.querySelector(`[data-new="${k}"]`),name=String(q('name')?.value||'').trim().replace(/\s+/g,' '),price=numIn(q('price')?.value),cat=q('cat')?.value||'lain',tm=isTopCat(cat)?(q('mode')?.value||'full'):'',pv=tm?'':q('p')?.value,p=pv===''||pv==null?-1:+pv;
  if(!name){alert('Isi nama menu dulu.');return;}if(!price){alert('Isi harga jual dulu.');return;}
  if(allItems().some(m=>low(m.name)===low(name)||low(m.label)===low(name))){alert(`Menu "${name}" sudah ada. Ubah harganya di daftar di bawah.`);return;}
  await saveCfg({custom:[...(cfg().custom||[]),{name,price,cat,...(p>=0?{p}:{}),...(tm?{mode:tm}:{})}]},`${name} ditambahkan ke ${[...cats(true),...topCats(true)].find(c=>c[0]===cat)?.[1]||'menu'}.`);return;}
 const mr=e.target.closest('[data-mreset]');if(mr){const k=mr.dataset.mreset;await saveCfg(setMap('prices',k),'Harga dikembalikan ke harga ESB.');return;}
 if(e.target.closest('[data-catadd]')){const name=String(document.querySelector('[data-newcat="name"]')?.value||'').trim(),color=document.querySelector('[data-newcat="color"]')?.value||'#2f7d63';if(!name){alert('Isi nama kategori dulu.');return;}
  if([...cats(true),...topCats(true)].some(c=>low(c[1])===low(name))){alert('Kategori dengan nama itu sudah ada.');return;}
  const key='c'+Date.now().toString(36);const fr=document.querySelector('[data-newcat="for"]')?.value||'';await saveCfg({cats:[...(cfg().cats||[]),{key,label:name.slice(0,30),color,...(fr?{for:fr}:{})}]},fr?`Kategori ${name} ditambahkan. Tambah topping lewat "Tambah menu baru" dengan kategori ini.`:`Kategori ${name} ditambahkan. Pindahkan menu ke kategori ini lewat kolom Kategori.`);return;}
 const cdl=e.target.closest('[data-catdel]');if(cdl){const k=cdl.dataset.catdel,l=cats(true).find(c=>c[0]===k)?.[1]||k,n=allItems().filter(m=>m.cat===k).length;if(!confirm(`Hapus kategori ${l}?${n?` ${n} menu di dalamnya dipindah ke Biskuit/lainnya.`:''}`))return;
  const mv={...(cfg().move||{})};for(const [x,v] of Object.entries(mv))if(v===k)delete mv[x];
  await saveCfg({cats:(cfg().cats||[]).filter(c=>c?.key!==k),move:mv,custom:(cfg().custom||[]).map(c=>c.cat===k?{...c,cat:'lain'}:c),hiddenCats:(cfg().hiddenCats||[]).filter(x=>x!==k)},`Kategori ${l} dihapus.`);if(S.cat===k)S.cat='all';return;}
 const ca=e.target.closest('[data-cadd]');if(ca){const n=ca.dataset.cadd,pr=Number(String(document.querySelector(`[data-cprice="${CSS.escape(n)}"]`)?.value||'').replace(/\D/g,''))||0,cat=document.querySelector(`[data-ccat="${CSS.escape(n)}"]`)?.value||'lain';if(!pr){alert('Isi harga jual dulu.');return;}await saveCfg({custom:[...(cfg().custom||[]).filter(c=>low(c.name)!==low(n)),{name:n,price:pr,cat}]},`${n} ditambahkan ke POS.`);return;}
 const cd=e.target.closest('[data-cdel]');if(cd){const n=cd.dataset.cdel;if(!confirm(`Hapus ${n} dari POS? Pesanan lama yang memakai menu ini tidak berubah.`))return;const k=low(n),P={...(cfg().prices||{})},N={...(cfg().names||{})},V={...(cfg().move||{})};delete P[k];delete N[k];delete V[k];await saveCfg({custom:(cfg().custom||[]).filter(c=>low(c.name)!==k),prices:P,names:N,move:V},`${n} dihapus dari POS.`);return;}
 const oe=e.target.closest('[data-oedit]');if(oe){const o=allOrd().find(x=>x.id===oe.dataset.oedit);if(!o)return;S.editId=o.id;S.order={recv:o.recv||'',sheetKey:o.sheetKey||'',src:o.src||'web',customer:o.customer||'',phone:o.phone||'',date:o.date,time:o.time||'',mode:o.mode||'ambil',outlet:o.outlet||'',note:o.note||'',pay:o.pay||'lunas',dp:o.dp||0,disc:o.disc?{t:o.disc.t,v:o.disc.v}:{t:'pct',v:0},adj:o.adj===true,items:(o.items||[]).map(it=>({...it,topable:hasTops(findMenu(it.n))}))};S.msg='';S.view='kasir';paintTabs();paintView();return;}
 const od=e.target.closest('[data-odel]');if(od){const o=allOrd().find(x=>x.id===od.dataset.odel);if(!o||!confirm(`Hapus pesanan ${o.customer} (${dLabel(o.date)}, ${outletName(o.outlet)})?\nPesanan hilang dari daftar dan tidak lagi dihitung di Forecast.`))return;try{await deleteDoc(doc(db,'csOrders',o.id));if(S.editId===o.id){S.editId=null;S.order=blankOrder();}}catch{alert('Belum bisa dihapus. Aturan Firestore Pesanan CS mungkin belum diperbarui, atau koneksi bermasalah.');}return;}
});
document.addEventListener('input',e=>{
 const di=e.target.closest('[data-disc]');if(di){const v=Number(String(di.value).replace(/[^\d]/g,''))||0;S.order.disc={t:S.order.disc?.t||'pct',v:S.order.disc?.t==='rp'?v:Math.min(100,v)};const h=document.querySelector('.cs-dischint');if(h)h.textContent=discRp(S.order)?'potongan '+rp(discRp(S.order)):'';const st=document.querySelector('.cs-sumbox>div strong');const sb=document.querySelector('.cs-subl');if(sb)sb.textContent=discRp(S.order)?`Subtotal ${rp(orderGross(S.order))} · diskon ${S.order.disc.t==='pct'?nf(S.order.disc.v)+'% ':''}−${rp(discRp(S.order))}`:'';if(st)st.textContent=rp(orderTotal(S.order));paintCart();return;}
 const aj=e.target.closest('[data-adj]');if(aj){S.order.adj=aj.checked;paintModal();return;}
 const f=e.target.closest('[data-f]');if(f){const k=f.dataset.f;S.order[k]=k==='dp'?Number(String(f.value).replace(/\D/g,''))||0:f.value;if(k==='dp'){const t=document.querySelector('.cs-sumbox small');if(t)t.textContent='sisa bayar '+rp(Math.max(0,orderTotal(S.order)-S.order.dp));}return;}
 if(e.target.id==='cs-q'){S.q=e.target.value;paintGrid();return;}
 if(e.target.matches('[data-lq]')){S.listQ=e.target.value;const pos=e.target.selectionStart;paintView();const n=document.querySelector('[data-lq]');if(n){n.focus();n.setSelectionRange(pos,pos);}return;}
 const qi=e.target.closest('[data-qty]');if(qi){const it=S.order.items[+qi.dataset.qty],v=parseInt(qi.value,10);if(v>0){it.q=v;const lt=qi.closest('.cs-line')?.querySelector('.cs-lt');if(lt)lt.textContent=rp(linePrice(it)*it.q);const tt=document.querySelector('.cs-total strong');if(tt)tt.textContent=rp(orderTotal(S.order));}return;}
 if(S.topSheet&&e.target.matches('[data-snote]')){S.topSheet.note=e.target.value;return;}
 if(S.topSheet&&e.target.matches('[data-sq]')){const v=parseInt(e.target.value,10);if(v>0){S.topSheet.q=v;const b=document.querySelector('[data-sok]');if(b)b.textContent=`${S.topSheet.lineIdx!=null?'Simpan':'Masukkan keranjang'} · ${rp((S.topSheet.m.price+topsPrice(S.topSheet.top))*v)}`;}return;}
});
document.addEventListener('change',e=>{
 const cko=e.target.closest('[data-cek-other]');if(cko){if(cko.value){S.cekDate=cko.value;paintView();}return;}
 const ps=e.target.closest?.('[data-pshow]');if(ps&&!canEdit()){ps.checked=!ps.checked;return;}if(ps){const n=ps.dataset.pshow,h=new Set((cfg().hidden||[]).map(String));if(ps.checked){for(const x of [...h])if(low(x)===low(n))h.delete(x);}else h.add(n);const lb=(allItems().find(m=>m.key===low(n))||allTops().find(x=>x.key===low(n)))?.label||n;saveCfg({hidden:[...h]},ps.checked?`${lb} tampil di POS.`:`${lb} disembunyikan dari POS.`);return;}
 if(canEdit()){const t=e.target,d=t.dataset;
  if(d.mprice!=null){const v=numIn(t.value),k=d.mprice,it=allItems().find(m=>m.key===k)||allTops().find(x=>x.key===k);if(!v){alert('Harga harus lebih dari 0.');paintView();return;}
   if(it?.custom&&!(Number(cfg().prices?.[k])>0)){saveCfg({custom:(cfg().custom||[]).map(c=>low(c.name)===k?{...c,price:v}:c)},`Harga ${it.label} jadi ${rp(v)}.`);return;}
   saveCfg(setMap('prices',k,it&&v===it.base?undefined:v),`Harga ${it?.label||k} jadi ${rp(v)}.`);return;}
  if(d.mname!=null){const k=d.mname,it=allItems().find(m=>m.key===k)||allTops().find(x=>x.key===k),v=String(t.value||'').trim().slice(0,60);saveCfg(setMap('names',k,!v||v===it?.baseLabel?undefined:v),v?`Nama tampil diganti: ${v}.`:'Nama tampil dikembalikan.');return;}
  if(d.mcat!=null){const k=d.mcat,it=allItems().find(m=>m.key===k),v=t.value;const l=[...cats(true),...topCats(true)].find(c=>c[0]===v)?.[1]||v;
   if(it?.custom){saveCfg({...setMap('move',k),custom:(cfg().custom||[]).map(c=>low(c.name)===k?{...c,cat:v}:c)},`${it.label} dipindah ke ${l}.`);return;}
   saveCfg(setMap('move',k,v===it?.baseCat?undefined:v),`${it?.label||k} dipindah ke ${l}.`);return;}
  if(d.mtm!=null){const n=d.mtm,v=t.value;saveCfg({custom:(cfg().custom||[]).map(c=>c.name===n?{...c,mode:v}:c)},`${n} masuk topping ${v==='full'?'Full':v==='half'?'Setengah-setengah':'Setengah saja'}.`);return;}
  if(d.new==='cat'){const tc=isTopCat(t.value),a=document.querySelector('[data-new="mode"]'),b=document.querySelector('[data-new="p"]');if(a)a.hidden=!tc;if(b)b.hidden=tc;return;}
  if(d.mp!=null){const n=d.mp,v=t.value===''?-1:+t.value;saveCfg({custom:(cfg().custom||[]).map(c=>c.name===n?(()=>{const x={...c};if(v>=0)x.p=v;else delete x.p;return x;})():c)},v>=0?`${n} dihitung ke Forecast sebagai ${(fcProducts()?.core||CORE)[v]}.`:`${n} tidak dihitung ke Forecast.`);return;}
  if(d.catname!=null){const k=d.catname,v=String(t.value||'').trim().slice(0,30);if(!v){paintView();return;}
   if((cfg().cats||[]).some(c=>c?.key===k))saveCfg({cats:(cfg().cats||[]).map(c=>c.key===k?{...c,label:v}:c)},`Kategori diganti: ${v}.`);
   else{const base=(CATS.find(c=>c[0]===k)||TOP_CATS.find(c=>c[0]===k))?.[1];saveCfg(setMap('catNames',k,v===base?undefined:v),`Kategori diganti: ${v}.`);}return;}
  if(d.catcolor!=null){const k=d.catcolor,v=t.value;if((cfg().cats||[]).some(c=>c?.key===k))saveCfg({cats:(cfg().cats||[]).map(c=>c.key===k?{...c,color:v}:c)},'Warna kategori diganti.');else saveCfg(setMap('catColors',k,v),'Warna kategori diganti.');return;}
  if(d.catshow!=null){const k=d.catshow,h=new Set(cfg().hiddenCats||[]);if(t.checked)h.delete(k);else h.add(k);if(!t.checked&&S.cat===k)S.cat='all';saveCfg({hiddenCats:[...h]},t.checked?'Kategori tampil di POS.':'Kategori disembunyikan dari POS.');return;}
 }
 if(e.target.matches('[data-f="outlet"],[data-f="date"]')&&S.checkout)paintModal();
 if(e.target.matches('[data-qty]'))paintCart();
 if(e.target.matches('[data-lo]')){S.listOutlet=e.target.value;paintView();}
 if(e.target.matches('[data-lday]')&&e.target.value){S.listDay=e.target.value;paintView();}
 if(e.target.matches('[data-lmonth]')){S.listMonth=e.target.value;S.listOpen=false;paintView();}
 if(e.target.matches('[data-lfrom],[data-lto]')){const r=e.target.closest('.cs-dnav'),a=r?.querySelector('[data-lfrom]')?.value,b=r?.querySelector('[data-lto]')?.value;if(a&&b){S.listFrom=a;S.listTo=b;S.listOpen=false;paintView();}}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&(S.topSheet||S.checkout)){S.topSheet=null;S.checkout=false;paintModal();}});
