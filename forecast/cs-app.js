// POS pesanan CS (owner 2026-12-01). Halaman terpisah dari Forecast (cs.html) dengan login yang sama.
// Menu & harga mengikuti ESB (katalog cs-menu-catalog.json hasil workflow "Katalog menu ESB"); struktur
// topping Malmil/Ogura (full, setengah-setengah, setengah saja) disusun dari nama komponen paket ESB.
// Pesanan disimpan di Firestore csOrders dan dibaca web Forecast: kue inti (12 produk) masuk ke kolom
// Pesanan rencana kirim per outlet & tanggal; outlet "Pabrik" masuk pesanan pabrik.
import {initializeApp,getApps,getApp} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,signOut} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-auth.js';
import {getFirestore,doc,getDoc,collection,query,where,onSnapshot,addDoc,updateDoc,serverTimestamp} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js';

const app=getApps().length?getApp():initializeApp({apiKey:'AIzaSyAJ8gae4YgP8FOk1VAA6EC2dFlwhzhV9wg',authDomain:'oma-opa-game.firebaseapp.com',projectId:'oma-opa-game',appId:'1:737187594894:web:07e8fdd4dbb2e5fa903fdf'});
const auth=getAuth(app),db=getFirestore(app),DOMAIN='forecast.omaopa.fun';
const $=id=>document.getElementById(id),root=$('cs-root');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf=v=>Math.round(v||0).toLocaleString('id-ID'),rp=v=>'Rp'+nf(v);
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
const addD=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
const dLabel=d=>{const t=today();if(d===t)return 'Hari ini';if(d===addD(t,1))return 'Besok';if(d===addD(t,2))return 'Lusa';return new Date(d+'T00:00:00Z').toLocaleDateString('id-ID',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});};

// ---------- Outlet ----------
const OUTLETS=[['ambarawa','Ambarawa'],['boyolali','Boyolali'],['gajah-raya','Chiffon Gajah Raya'],['godean','Godean'],['jakal-uii','Jakal UII'],['uns','Jebres'],['karanganyar','Karanganyar'],['laweyan','Laweyan'],['pemuda-magelang','Magelang'],['makamhaji','Makam Haji'],['merbabu','Merbabu Klaten'],['ums','UMS'],['muntilann','Muntilan'],['ngaliyan','Ngaliyan'],['nusa-indah','Nusa Indah'],['nusukan','Nusukan'],['rajawali','Rajawali Klaten'],['sampangan','Sampangan'],['sragen','Sragen'],['sukoharjo','Sukoharjo'],['tajem','Tajem'],['temanggung','Temanggung'],['udinus','UDINUS'],['uksw','UKSW'],['umy','UMY'],['undip','UNDIP'],['unimus','UNIMUS'],['unnes','UNNES']].sort((a,b)=>a[1].localeCompare(b[1]));
const FACTORY='pabrik',outletName=id=>id===FACTORY?'Pabrik':(OUTLETS.find(o=>o[0]===id)||[,id])[1];

// ---------- Menu (nama persis ESB) ----------
// p = indeks 12 produk inti Forecast (0 Ogura Cheese … 11 Chiffon Lite Keju); -1 = bukan produk inti.
const CATS=[['ogura','Ogura'],['malmil','Malmil'],['chiffon','Chiffon'],['mini','Mini Ogura'],['roti','Roti'],['lain','Sweet Layer & Biskuit'],['paket','Paket'],['minum','Minuman'],['aks','Lilin, Topper & Hadiah']];
const M=(cat,name,price,p=-1,top=null,label=null)=>({id:name,cat,name,price,p,top,label:label||name});
const MENU=[
 M('ogura','Ogura Cheese',37000,0,'ogura'),M('ogura','Ogura Chocolate',37000,1,'ogura'),
 M('malmil','Malmil Cheese',13000,2,'malmil'),M('malmil','Malmil Chocolate',13000,3,'malmil'),M('malmil','Malmil Cheese Less Sugar',13000,-1,'malmil'),M('malmil','Malmil Chocolate Less Sugar',13000,-1,'malmil'),
 M('chiffon','Chiffon Classic Keju',34000,7),M('chiffon','Chiffon Classic Ekstra Keju',35000,8),M('chiffon','Chiffon Classic Buttermilk',34000,9),M('chiffon','Chiffon Lite Ekstra Keju',19000,10),M('chiffon','Chiffon Lite Keju',17000,11),
 M('mini','Mini Satuan - Cheese',6300,4,null,'Mini Cheese'),M('mini','Mini Satuan - Coklat',6300,5,null,'Mini Coklat'),M('mini','Mini Satuan - Durian',6300,6,null,'Mini Durian'),M('mini','Box Mini',300),
 M('roti','Roti Sosis',6500),M('roti','Roti Abon',7000),M('roti','Roti Coklat',5500),M('roti','Roti Coklat Keju',6000),M('roti','Roti Pisang Coklat',6000),M('roti','Roti Vanilla',6000),
 M('lain','Sweet Layer Chocolate 150 ml',14000),M('lain','Sweet Layer Chocolate 300 ml',25000),M('lain','Oma Opa Biscuits Original',36000),
 M('paket','Paket Oleh-Oleh Ogura Cheese',33500,0),M('paket','Paket Oleh-Oleh Ogura Choco',33500,1),M('paket','Paket Cemal-Cemil Malmil Cheese',11500,2),M('paket','Paket Cemal-Cemil Malmil Choco',11500,3),M('paket','Bundling Malmil Cheese',12000,2),M('paket','Bundling Malmil Choco',12000,3),M('paket','Box Oleh-Oleh',10000),
 M('minum','Air Mineral 600 ml',4000),M('minum','Cimory',7500),M('minum','Cimory Yogurt',4500),M('minum','Teh Pucuk',4000),M('minum','Golda Kopi',4000),
 M('aks','Lilin',2000),M('aks','Topper',2500),M('aks','Korek',1000),M('aks','Kartu Ucapan',3000),M('aks','Stiker Birthday',2000),M('aks','Stiker Graduation',2000),M('aks','Stiker Love',2000),M('aks','Stiker Tulisan',1000),M('aks','Stiker Karakter',1000),M('aks','Bunga Kecil',5000),M('aks','Bunga Sedang',8000),M('aks','Bunga Besar',10000),M('aks','Pita Peniti',2000),M('aks','Charge Pisah Topping',1000),
];
const T=(name,price,label)=>({name,price,label});
const TOPS={
 malmil:{full:[T('Topping Malmil Full Cheese',5000,'Full Cheese'),T('Topping Malmil Crispy Choco',7000,'Full Crispy Choco'),T('Topping Full Greentea Malmil',7000,'Full Greentea'),T('Topping Full Tiramisu Malmil',7000,'Full Tiramisu')],
  half:[T('1/2 Chesee 1/2 Choco',6000,'½ Cheese · ½ Choco'),T('1/2 Cheese 1/2 Greentea',6000,'½ Cheese · ½ Greentea'),T('1/2 Cheese 1/2 Tiramisu',6000,'½ Cheese · ½ Tiramisu'),T('1/2 Choco 1/2 Greentea',7000,'½ Choco · ½ Greentea'),T('1/2 Choco 1/2 Tiramisu',7000,'½ Choco · ½ Tiramisu'),T('1/2 Greentea 1/2 Tiramisu',7000,'½ Greentea · ½ Tiramisu')],
  one:[T('Topping Malmil 1/2 Cheese',2500,'½ Cheese saja'),T('Topping Malmil 1/2 Crispy Choco',3500,'½ Crispy Choco saja'),T('Topping 1/2 Greentea Malmil',3500,'½ Greentea saja'),T('Topping 1/2 Tiramisu Malmil',3500,'½ Tiramisu saja')]},
 ogura:{full:[T('Topping Full Cheese Ogura',12000,'Full Cheese'),T('Topping Full Crispy Choco Ogura',19000,'Full Crispy Choco'),T('Topping Full Greentea Ogura',19000,'Full Greentea'),T('Topping Full Tiramisu Ogura',19000,'Full Tiramisu')],
  half:[T('1/2 Cheese 1/2 Choco Ogura',19000,'½ Cheese · ½ Choco'),T('1/2 Cheese 1/2 Greentea Ogura',19000,'½ Cheese · ½ Greentea'),T('1/2 Cheese 1/2 Tiramisu Ogura',19000,'½ Cheese · ½ Tiramisu'),T('1/2 Choco 1/2 Greentea Ogura',19000,'½ Choco · ½ Greentea'),T('1/2 Choco 1/2 Tiramisu Ogura',19000,'½ Choco · ½ Tiramisu'),T('1/2 Greentea 1/2 Tiramisu Ogura',19000,'½ Greentea · ½ Tiramisu')],
  one:[T('Topping 1/2 Crispy Choco Ogura',9500,'½ Crispy Choco saja'),T('Topping 1/2 Greentea Ogura',9500,'½ Greentea saja')]},
};
const TOP_MODES=[['none','Tanpa topping'],['full','Full'],['half','Setengah-setengah'],['one','Setengah saja']];
const allTops=()=>Object.values(TOPS).flatMap(g=>Object.values(g).flat());
const topByName=n=>allTops().find(t=>t.name===n)||null;
const FAM={ogura:'#b98a4e',malmil:'#d6a72b',chiffon:'#e0b9a6',mini:'#8a6bb3',roti:'#c47d4a',lain:'#6b4a3a',paket:'#2f7d63',minum:'#3f7cc0',aks:'#c0587a'};

// Harga dari katalog ESB (median), menimpa harga bawaan bila tersedia.
async function loadCatalog(){
 try{const r=await fetch('cs-menu-catalog.json?v='+Date.now().toString().slice(0,-5),{cache:'no-store'});if(!r.ok)return;const c=await r.json(),by=new Map();
  // Harga dari baris dengan penjualan terbanyak (baris ALACARTE yang jarang bisa memuat harga gabungan).
  const best=new Map();for(const m of c.menus||[])if(m.price>0){const k=m.name.toLowerCase().replace(/\s+/g,' ').trim(),b=best.get(k);if(!b||m.qty>b.qty)best.set(k,m);}for(const [k,m] of best)by.set(k,m.price);
  const pick=n=>by.get(n.toLowerCase().replace(/\s+/g,' ').trim());for(const it of MENU){const v=pick(it.name);if(v)it.price=v;}for(const t of allTops()){const v=pick(t.name);if(v)t.price=v;}
  S.catalogAt=c.generatedAt||null;
 }catch{}
}

// ---------- State ----------
const blankOrder=()=>({customer:'',phone:'',date:addD(today(),1),time:'',mode:'ambil',outlet:'',note:'',pay:'lunas',dp:0,items:[]});
const S={user:null,role:null,name:'',cat:'ogura',q:'',order:blankOrder(),editId:null,orders:[],listDate:'',listOutlet:'',sheet:null,msg:'',busy:false,catalogAt:null};
const lineKey=it=>[it.n,it.top||'',it.note||''].join('|');
const linePrice=it=>(it.price||0)+(it.tp||0);
const orderTotal=o=>o.items.reduce((s,it)=>s+linePrice(it)*it.q,0);

// ---------- Auth ----------
const PLANNER=['master','factory','spv','forecaster'];
async function roleOf(u){
 try{const s=await getDoc(doc(db,'forecastUsers',u.uid));if(s.exists()){const d=s.data();if(d.status!=='active')return null;return {role:d.role,name:d.name||d.id||''};}}catch{}
 try{const s=await getDoc(doc(db,'staff',u.uid));if(s.exists()){const d=s.data();if(d.master||d.super)return {role:'master',name:'Master'};}}catch{}
 return null;
}
function loginView(msg=''){
 $('cs-signout').hidden=true;$('cs-apps').hidden=true;$('cs-who').textContent='';
 root.innerHTML=`<section class="cs-login"><h1>Pesanan CS</h1><p>Masuk dengan ID & password akun Forecast.</p><form id="cs-login"><label>ID<input name="id" autocomplete="username" autocapitalize="none" spellcheck="false" required></label><label>Password<input name="pw" type="password" autocomplete="current-password" required></label><button class="button fp-primary" type="submit">Masuk</button><p class="cs-msg" role="status">${esc(msg)}</p></form></section>`;
 $('cs-login').addEventListener('submit',async e=>{e.preventDefault();const f=e.target,id=f.elements.id.value.trim().toLowerCase(),pw=f.elements.pw.value;f.querySelector('button').disabled=true;f.querySelector('.cs-msg').textContent='Memeriksa akun…';
  try{await signInWithEmailAndPassword(auth,id+'@'+DOMAIN,pw);}catch{f.querySelector('.cs-msg').textContent='ID atau password tidak cocok.';f.querySelector('button').disabled=false;}});
}
let stopOrders=null;
onAuthStateChanged(auth,async u=>{
 if(stopOrders){stopOrders();stopOrders=null;}
 if(!u){loginView();return;}
 const r=await roleOf(u);
 if(!r||!(r.role==='cs'||PLANNER.includes(r.role))){loginView('Akun ini belum punya akses Pesanan CS. Minta Master mengatur peran CS.');try{await signOut(auth);}catch{}return;}
 S.user=u;S.role=r.role;S.name=r.name;$('cs-who').textContent=`${r.name||'Akun'} · ${r.role==='cs'?'CS':r.role==='master'?'Master':'Tim Forecast'}`;$('cs-signout').hidden=false;$('cs-apps').hidden=r.role==='cs';
 await loadCatalog();listen();paint();
});
$('cs-signout').addEventListener('click',()=>signOut(auth));

function listen(){
 const from=addD(today(),-7);
 stopOrders=onSnapshot(query(collection(db,'csOrders'),where('date','>=',from)),s=>{S.orders=s.docs.map(d=>({id:d.id,...d.data()}));S.listErr='';paintList();},e=>{S.listErr='Daftar pesanan belum bisa dibaca. Aturan Firestore untuk Pesanan CS mungkin belum dipublikasikan.';paintList();});
}

// ---------- Tampilan ----------
function paint(){
 root.innerHTML=`<div class="cs-pos">
  <section class="cs-menu" aria-label="Menu">
   <div class="cs-menu-head"><div class="cs-cats" role="tablist">${CATS.map(([k,l])=>`<button type="button" role="tab" data-cat="${k}" aria-selected="${S.cat===k}" class="${S.cat===k?'on':''}"><i style="background:${FAM[k]}"></i>${esc(l)}</button>`).join('')}</div>
    <input id="cs-q" class="cs-search" type="search" placeholder="Cari menu…" value="${esc(S.q)}" aria-label="Cari menu"></div>
   <div id="cs-grid" class="cs-grid"></div>
   <p class="cs-src">Menu & harga dari ESB${S.catalogAt?` (diperbarui ${new Date(S.catalogAt).toLocaleDateString('id-ID',{day:'numeric',month:'short'})})`:''}. Harga bisa diubah per baris pesanan bila outlet memakai harga berbeda.</p>
  </section>
  <aside class="cs-cart" id="cs-cart" aria-label="Pesanan"></aside>
 </div>
 <section class="cs-list" id="cs-list"></section><div id="cs-sheet"></div>`;
 paintGrid();paintCart();paintList();
}
function paintGrid(){
 const q=S.q.trim().toLowerCase(),list=MENU.filter(m=>q?m.label.toLowerCase().includes(q)||m.name.toLowerCase().includes(q):m.cat===S.cat);
 $('cs-grid').innerHTML=list.length?list.map(m=>{const inCart=S.order.items.filter(it=>it.n===m.name).reduce((s,it)=>s+it.q,0);
  const mini=m.cat==='mini'&&m.p>=0;
  return `<div class="cs-card" style="--fam:${FAM[m.cat]}"><button type="button" class="cs-card-main" data-add="${esc(m.id)}"><b>${esc(m.label)}</b><span>${rp(m.price)}${m.top?' · bisa topping':''}</span>${inCart?`<em>${nf(inCart)} di pesanan</em>`:''}</button>${mini?`<button type="button" class="cs-box" data-box="${esc(m.id)}" title="Tambah 1 box isi 9">+ Box 9</button>`:''}</div>`;}).join(''):`<p class="cs-empty">Menu tidak ditemukan.</p>`;
}
function paintCart(){
 const o=S.order,tot=orderTotal(o),cores=o.items.filter(it=>it.p>=0).reduce((s,it)=>s+it.q,0);
 const lines=o.items.map((it,i)=>`<li class="cs-line"><button type="button" class="cs-line-main" data-edit-line="${i}" ${it.topable?'':'disabled'}><b>${esc(it.label||it.n)}</b>${it.topLabel?`<small>Topping ${esc(it.topLabel)}</small>`:''}${it.note?`<small class="nt">“${esc(it.note)}”</small>`:''}<span>${rp(linePrice(it))}</span></button>
   <div class="cs-step"><button type="button" data-dec="${i}" aria-label="Kurangi">−</button><input data-qty="${i}" inputmode="numeric" value="${it.q}" aria-label="Jumlah"><button type="button" data-inc="${i}" aria-label="Tambah">+</button></div><b class="cs-lt">${rp(linePrice(it)*it.q)}</b><button type="button" class="cs-x" data-del="${i}" aria-label="Hapus">×</button></li>`).join('');
 $('cs-cart').innerHTML=`<header><h2>${S.editId?'Ubah pesanan':'Pesanan baru'}</h2>${o.items.length||S.editId?`<button type="button" class="cs-link" data-clear>${S.editId?'Batal ubah':'Kosongkan'}</button>`:''}</header>
  <div class="cs-form">
   <label class="w2">Nama pelanggan<input data-f="customer" value="${esc(o.customer)}" maxlength="60" placeholder="wajib"></label>
   <label class="w2">No. HP<input data-f="phone" value="${esc(o.phone)}" inputmode="tel" maxlength="20" placeholder="opsional"></label>
   <label>Tanggal ${o.mode==='kirim'?'kirim':'ambil'}<input type="date" data-f="date" value="${esc(o.date)}" min="${addD(today(),-1)}"></label>
   <label>Jam<input type="time" data-f="time" value="${esc(o.time)}"></label>
   <div class="cs-seg w2" role="group" aria-label="Cara">${[['ambil','Ambil di outlet'],['kirim','Diantar']].map(([k,l])=>`<button type="button" data-mode="${k}" class="${o.mode===k?'on':''}">${l}</button>`).join('')}</div>
   <label class="w2">${o.mode==='kirim'?'Dikirim dari outlet':'Outlet pengambilan'}<select data-f="outlet"><option value="">Pilih outlet…</option>${OUTLETS.map(([k,l])=>`<option value="${k}" ${o.outlet===k?'selected':''}>${esc(l)}</option>`).join('')}<option value="${FACTORY}" ${o.outlet===FACTORY?'selected':''}>Pabrik (bukan outlet)</option></select></label>
  </div>
  <ul class="cs-lines">${lines||'<li class="cs-empty">Belum ada menu. Klik menu di kiri untuk menambah.</li>'}</ul>
  <label class="cs-note">Catatan pesanan<textarea data-f="note" maxlength="400" rows="2" placeholder="mis. tulisan di kue, alamat antar, packing">${esc(o.note)}</textarea></label>
  <div class="cs-pay"><div class="cs-seg" role="group" aria-label="Pembayaran">${[['lunas','Lunas'],['dp','DP'],['belum','Belum bayar']].map(([k,l])=>`<button type="button" data-pay="${k}" class="${o.pay===k?'on':''}">${l}</button>`).join('')}</div>${o.pay==='dp'?`<label>DP<input data-f="dp" inputmode="numeric" value="${o.dp||''}" placeholder="nominal"></label>`:''}</div>
  <div class="cs-total"><span>${nf(o.items.reduce((s,it)=>s+it.q,0))} item${cores?` · ${nf(cores)} kue masuk Forecast`:''}</span><strong>${rp(tot)}</strong>${o.pay==='dp'&&o.dp?`<small>sisa bayar ${rp(Math.max(0,tot-o.dp))}</small>`:''}</div>
  <button type="button" class="button fp-primary cs-save" data-save ${S.busy?'disabled':''}>${S.busy?'Menyimpan…':S.editId?'Simpan perubahan':'Simpan pesanan'}</button><p class="cs-msg" role="status">${esc(S.msg)}</p>`;
}
function orderLine(it){return `${nf(it.q)}× ${esc(it.label||it.n)}${it.topLabel?` <small>(${esc(it.topLabel)})</small>`:''}`;}
function paintList(){
 const el=$('cs-list');if(!el)return;const t=today();
 const dates=[...new Set(S.orders.filter(o=>o.date>=t).map(o=>o.date))].sort();const sel=S.listDate||'';
 const shown=S.orders.filter(o=>(sel?o.date===sel:o.date>=t)&&(!S.listOutlet||o.outlet===S.listOutlet)).sort((a,b)=>(a.date+(a.time||'99')).localeCompare(b.date+(b.time||'99')));
 const act=shown.filter(o=>o.status!=='batal'),core=new Map();for(const o of act)for(const it of o.items||[])if(it.p>=0){const k=it.label||it.n;core.set(k,(core.get(k)||0)+it.q);}
 el.innerHTML=`<header><h2>Daftar pesanan</h2><div class="cs-filt"><div class="cs-chips"><button type="button" data-ld="" class="${!sel?'on':''}">Semua mendatang</button>${dates.map(d=>`<button type="button" data-ld="${d}" class="${sel===d?'on':''}">${esc(dLabel(d))}</button>`).join('')}</div><select data-lo aria-label="Outlet"><option value="">Semua outlet</option>${[...OUTLETS,[FACTORY,'Pabrik']].map(([k,l])=>`<option value="${k}" ${S.listOutlet===k?'selected':''}>${esc(l)}</option>`).join('')}</select></div></header>
  ${S.listErr?`<p class="cs-warn">${esc(S.listErr)}</p>`:''}
  ${core.size?`<div class="cs-sum"><span>Kue masuk Forecast:</span>${[...core].map(([k,v])=>`<b>${esc(k)} ${nf(v)}</b>`).join('')}</div>`:''}
  <div class="cs-orders">${shown.length?shown.map(o=>`<article class="cs-o ${o.status==='batal'?'off':''}"><div class="cs-o-h"><b>${esc(o.customer||'-')}</b><span>${esc(dLabel(o.date))}${o.time?` · ${esc(o.time)}`:''} · ${o.mode==='kirim'?'Diantar dari':'Ambil di'} ${esc(outletName(o.outlet))}</span></div>
   <div class="cs-o-items">${(o.items||[]).map(orderLine).join('<br>')}</div>${o.note?`<p class="cs-o-note">${esc(o.note)}</p>`:''}
   <div class="cs-o-f"><span class="pay ${esc(o.pay)}">${o.status==='batal'?'Dibatalkan':o.pay==='lunas'?'Lunas':o.pay==='dp'?`DP ${rp(o.dp)}`:'Belum bayar'}</span><strong>${rp(o.total)}</strong>${o.status!=='batal'?`<button type="button" class="cs-link" data-oedit="${esc(o.id)}">Ubah</button><button type="button" class="cs-link danger" data-ocancel="${esc(o.id)}">Batalkan</button>`:''}</div><small class="cs-o-by">dicatat ${esc(o.byName||'')}</small></article>`).join(''):'<p class="cs-empty">Belum ada pesanan untuk pilihan ini.</p>'}</div>`;
}

// ---------- Lembar topping ----------
function openSheet(m,lineIdx=null){
 const it=lineIdx!=null?S.order.items[lineIdx]:null,cur=it?topByName(it.top):null;
 let mode='none';if(cur)for(const k of ['full','half','one'])if(TOPS[m.top][k].includes(cur))mode=k;
 S.sheet={m,lineIdx,mode,top:cur?.name||'',q:it?.q||1,note:it?.note||''};paintSheet();
}
function paintSheet(){
 const el=$('cs-sheet'),sh=S.sheet;if(!sh){el.innerHTML='';return;}const m=sh.m,g=TOPS[m.top],t=topByName(sh.top),unit=m.price+(t?.price||0);
 el.innerHTML=`<div class="cs-modal" role="dialog" aria-modal="true" aria-label="Atur ${esc(m.label)}"><div class="cs-mbox">
  <header><div><b>${esc(m.label)}</b><span>${rp(m.price)} per kue</span></div><button type="button" class="cs-x" data-sclose aria-label="Tutup">×</button></header>
  <div class="cs-seg cs-tmodes" role="tablist">${TOP_MODES.filter(([k])=>k==='none'||g[k]?.length).map(([k,l])=>`<button type="button" data-tmode="${k}" class="${sh.mode===k?'on':''}">${l}</button>`).join('')}</div>
  ${sh.mode==='none'?'<p class="cs-hint">Kue polos tanpa topping.</p>':`<div class="cs-tops">${g[sh.mode].map(x=>`<button type="button" data-top="${esc(x.name)}" class="${sh.top===x.name?'on':''}"><b>${esc(x.label)}</b><span>+${rp(x.price)}</span></button>`).join('')}</div>`}
  <label class="cs-note">Tulisan / catatan untuk kue ini<input data-snote value="${esc(sh.note)}" maxlength="80" placeholder="mis. Happy Birthday Ani"></label>
  <footer><div class="cs-step big"><button type="button" data-sdec>−</button><input data-sq inputmode="numeric" value="${sh.q}" aria-label="Jumlah"><button type="button" data-sinc>+</button></div><button type="button" class="button fp-primary" data-sok ${sh.mode!=='none'&&!sh.top?'disabled':''}>${sh.lineIdx!=null?'Simpan':'Tambah'} · ${rp(unit*sh.q)}</button></footer>
 </div></div>`;
}
function addLine(m,{q=1,top='',note=''}={}){
 const t=top?topByName(top):null,line={n:m.name,label:m.label,p:m.p,q,price:m.price,top:t?.name||'',topLabel:t?.label||'',tp:t?.price||0,note,topable:!!m.top};
 const ex=S.order.items.find(it=>lineKey(it)===lineKey(line));if(ex)ex.q+=q;else S.order.items.push(line);
}

// ---------- Simpan ----------
async function save(){
 const o=S.order;S.msg='';
 if(!o.customer.trim()){S.msg='Isi nama pelanggan.';return paintCart();}
 if(!o.outlet){S.msg='Pilih outlet.';return paintCart();}
 if(!/^\d{4}-\d{2}-\d{2}$/.test(o.date)){S.msg='Isi tanggal.';return paintCart();}
 if(!o.items.length){S.msg='Tambahkan minimal satu menu.';return paintCart();}
 const items=o.items.map(it=>({n:it.n,label:it.label||it.n,p:it.p,q:Math.max(1,Math.round(it.q)),price:Math.round(it.price),top:it.top||'',topLabel:it.topLabel||'',tp:Math.round(it.tp||0),note:String(it.note||'').slice(0,80)}));
 const data={date:o.date,time:o.time||'',outlet:o.outlet,mode:o.mode,customer:o.customer.trim().slice(0,60),phone:o.phone.trim().slice(0,20),note:o.note.trim().slice(0,400),items,total:Math.round(orderTotal(o)),pay:o.pay,dp:o.pay==='dp'?Math.round(Number(o.dp)||0):0,status:'aktif'};
 S.busy=true;paintCart();
 try{if(S.editId)await updateDoc(doc(db,'csOrders',S.editId),{...data,editedBy:S.user.uid,editedAt:serverTimestamp()});
  else await addDoc(collection(db,'csOrders'),{...data,by:S.user.uid,byName:String(S.name||'').slice(0,60),at:serverTimestamp()});
  const was=S.editId;S.order=blankOrder();S.editId=null;S.msg=was?'Perubahan tersimpan.':'Pesanan tersimpan dan masuk ke Forecast.';
 }catch(e){S.msg='Belum tersimpan. '+(/permission/i.test(e?.message||'')?'Aturan Firestore Pesanan CS belum dipublikasikan.':'Periksa koneksi lalu coba lagi.');}
 S.busy=false;paintCart();paintGrid();
}

// ---------- Event ----------
document.addEventListener('click',async e=>{
 const c=e.target.closest('[data-cat]');if(c){S.cat=c.dataset.cat;S.q='';paint();return;}
 const a=e.target.closest('[data-add]');if(a){const m=MENU.find(x=>x.id===a.dataset.add);if(!m)return;if(m.top)openSheet(m);else{addLine(m);paintCart();paintGrid();}return;}
 const bx=e.target.closest('[data-box]');if(bx){const m=MENU.find(x=>x.id===bx.dataset.box);addLine(m,{q:9});addLine(MENU.find(x=>x.name==='Box Mini'));paintCart();paintGrid();return;}
 const el=e.target.closest('[data-edit-line]');if(el){const it=S.order.items[+el.dataset.editLine],m=MENU.find(x=>x.name===it?.n);if(m?.top)openSheet(m,+el.dataset.editLine);return;}
 const inc=e.target.closest('[data-inc]'),dec=e.target.closest('[data-dec]'),del=e.target.closest('[data-del]');
 if(inc||dec){const i=+(inc||dec).dataset[inc?'inc':'dec'],it=S.order.items[i];it.q=Math.max(1,it.q+(inc?1:-1));paintCart();paintGrid();return;}
 if(del){S.order.items.splice(+del.dataset.del,1);paintCart();paintGrid();return;}
 const md=e.target.closest('[data-mode]');if(md){S.order.mode=md.dataset.mode;paintCart();return;}
 const py=e.target.closest('[data-pay]');if(py){S.order.pay=py.dataset.pay;paintCart();return;}
 if(e.target.closest('[data-clear]')){if(S.order.items.length&&!S.editId&&!confirm('Kosongkan pesanan ini?'))return;S.order=blankOrder();S.editId=null;S.msg='';paintCart();paintGrid();return;}
 if(e.target.closest('[data-save]')){save();return;}
 // lembar topping
 const sh=S.sheet;
 if(sh){
  if(e.target.closest('[data-sclose]')||e.target.classList.contains('cs-modal')){S.sheet=null;paintSheet();return;}
  const tm=e.target.closest('[data-tmode]');if(tm){sh.mode=tm.dataset.tmode;sh.top='';paintSheet();return;}
  const tp=e.target.closest('[data-top]');if(tp){sh.top=tp.dataset.top;paintSheet();return;}
  if(e.target.closest('[data-sinc]')){sh.q++;paintSheet();return;}
  if(e.target.closest('[data-sdec]')){sh.q=Math.max(1,sh.q-1);paintSheet();return;}
  if(e.target.closest('[data-sok]')){if(sh.lineIdx!=null)S.order.items.splice(sh.lineIdx,1);addLine(sh.m,{q:sh.q,top:sh.mode==='none'?'':sh.top,note:sh.note.trim()});S.sheet=null;paintSheet();paintCart();paintGrid();return;}
 }
 // daftar
 const ld=e.target.closest('[data-ld]');if(ld){S.listDate=ld.dataset.ld;paintList();return;}
 const oe=e.target.closest('[data-oedit]');if(oe){const o=S.orders.find(x=>x.id===oe.dataset.oedit);if(!o)return;S.editId=o.id;S.order={customer:o.customer||'',phone:o.phone||'',date:o.date,time:o.time||'',mode:o.mode||'ambil',outlet:o.outlet||'',note:o.note||'',pay:o.pay||'lunas',dp:o.dp||0,items:(o.items||[]).map(it=>({...it,topable:!!MENU.find(m=>m.name===it.n)?.top}))};S.msg='';paintCart();paintGrid();$('cs-cart').scrollIntoView({behavior:'smooth',block:'start'});return;}
 const oc=e.target.closest('[data-ocancel]');if(oc){const o=S.orders.find(x=>x.id===oc.dataset.ocancel);if(!o||!confirm(`Batalkan pesanan ${o.customer}? Pesanan ini tidak lagi dihitung di Forecast.`))return;try{await updateDoc(doc(db,'csOrders',o.id),{status:'batal',editedBy:S.user.uid,editedAt:serverTimestamp()});}catch{alert('Belum bisa dibatalkan. Periksa koneksi.');}return;}
});
document.addEventListener('input',e=>{
 const f=e.target.closest('[data-f]');if(f){const k=f.dataset.f;S.order[k]=k==='dp'?Number(String(f.value).replace(/\D/g,''))||0:f.value;if(k==='dp'){const t=document.querySelector('.cs-total small');if(t)t.textContent='sisa bayar '+rp(Math.max(0,orderTotal(S.order)-S.order.dp));}return;}
 if(e.target.id==='cs-q'){S.q=e.target.value;paintGrid();return;}
 const qi=e.target.closest('[data-qty]');if(qi){const it=S.order.items[+qi.dataset.qty],v=parseInt(qi.value,10);if(v>0){it.q=v;const lt=qi.closest('.cs-line')?.querySelector('.cs-lt');if(lt)lt.textContent=rp(linePrice(it)*it.q);const tt=document.querySelector('.cs-total strong');if(tt)tt.textContent=rp(orderTotal(S.order));}return;}
 if(S.sheet&&e.target.matches('[data-snote]')){S.sheet.note=e.target.value;return;}
 if(S.sheet&&e.target.matches('[data-sq]')){const v=parseInt(e.target.value,10);if(v>0){S.sheet.q=v;const b=document.querySelector('[data-sok]');const t=topByName(S.sheet.top);if(b)b.textContent=`${S.sheet.lineIdx!=null?'Simpan':'Tambah'} · ${rp((S.sheet.m.price+(t?.price||0))*v)}`;}return;}
});
document.addEventListener('change',e=>{
 if(e.target.matches('[data-f="outlet"],[data-f="date"]'))paintCart();
 if(e.target.matches('[data-qty]'))paintCart();
 if(e.target.matches('[data-lo]')){S.listOutlet=e.target.value;paintList();}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&S.sheet){S.sheet=null;paintSheet();}});
