// Tambahan permintaan per outlet x produk (owner 2026-12-11: "prediksi belajar dari permintaan, bukan omzet real
// saja"). Omzet real tertahan stok (lost ±20-27% permintaan), tapi menaikkan total secara rata ikut menambah produk
// yang masalahnya penempatan, bukan kekurangan. Aturan per produk, diuji mundur 13 Nov-10 Des (stok + lost harian,
// sisa produk yang bisa dijual besok ikut dihitung):
//  - tambah = beta x rata-rata lost murni/hari 14 hari terakhir (data s.d. D-2, sama dengan kunci prediksi);
//  - hanya outlet x produk yang sisanya (waste) <= 10% stok tersedia di 14 hari itu, min. 7 hari terdata;
//  - beta per produk dipilih dari uji: Chiffon 0,75 | Malmil Choco & Ogura Choco 0,5 | Ogura Cheese 0,25.
//    Malmil Cheese TIDAK ikut (untung ±0 dan negatif di Desember), Mini punya logika angkatan sendiri.
//  - Analisa salah penempatan: memindah kiriman antar outlet berdasar pola sisa/habis 14-28 hari (juga per hari
//    dalam seminggu) TIDAK memperbaiki apa pun -- habis & sisa di outlet yang sama berganti-ganti hari secara acak.
//    Yang bisa dipindah di hari yang sama dalam satu area kecil (Ogura ±7 pcs/hari) = urusan transfer, bukan rencana.
// Dipakai Buat forecast (OTOMATIS di pembagian, owner: "prediksi naik = kue ikut naik", tanpa tombol) dan Dashboard
// (prediksi + perkiraan tambahan jual). Berlaku mulai FROM -- rencana yang sudah dibagi sebelum itu tidak berubah.
window.ForecastDemandAdd=(()=>{
 // indeks rencana (12 produk inti) -> indeks label stok/lost harian
 const PLAN_LAB=[0,1,2,3,6,6,6,7,8,9,11,12];
 // Owner 2026-12-15: "chiffon langsung naikkan saja, fokus cover lost di Chiffon" -> Chiffon tutup lost penuh (1,0).
 const BETA={0:.25,1:.5,3:.5,7:1,8:1,10:1,11:1};
 const CHIF_P=new Set([7,8,10,11]);
 // bagian tambahan yang diperkirakan terjual (uji mundur, lost dianggap 30% lebih kecil supaya tidak optimis)
 const CONV={0:.45,1:.45,3:.45,7:.75,8:.75,10:.75,11:.75};
 const REF={0:56000,1:56000,3:18800,7:33000,8:34000,10:19000,11:18000};
 const FROM='2026-12-12',WMAX=.10,LOOK=14,MIN_N=7;
 const sh=(d,k)=>new Date(Date.parse(d+'T00:00:00Z')+k*864e5).toISOString().slice(0,10);
 let cache=null;
 function forDate(date){
  const S=window.STOCK_DAILY,L=window.ForecastLostDaily,labels=S?.labels||[];
  if(!S?.days||!L?.days||!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return null;
  if(date<FROM)return {date,list:[],pcs:0};
  const recap=window.DAILY_RECAP_SUMMARY?.wasteItems||{};
  const key=date+'|'+(S.updatedAt||'')+'|'+(L.updatedAt||'')+'|'+Object.keys(L.days).length+'|'+Object.keys(recap).length;
  if(cache?.key===key)return capChiffon(cache.v);
  const last=sh(date,-2),first=sh(date,-(LOOK+1)),days=[];for(let d=first;d<=last;d=sh(d,1))days.push(d);
  const ids=new Set();for(const d of days)for(const id of Object.keys(L.days[d]||{}))ids.add(id);
  const list=[];
  for(const id of ids)for(const [ps,beta] of Object.entries(BETA)){const p=+ps,lab=PLAN_LAB[p],name=labels[lab];
   let n=0,sup=0,lost=0,waste=0;
   for(const d of days){const x=S.days[d]?.[id]?.[lab],lo=L.days[d]?.[id]?.[lab];if(!x||!lo)continue;
    const w=Math.max(S.days[sh(d,1)]?.[id]?.[lab]?.[6]||0,recap[d]?.[id]?.[name]?.[0]||0);
    n++;sup+=x[0]||0;lost+=lo[1]||0;waste+=w;}
   if(n<MIN_N||sup<=0||waste/sup>WMAX)continue;
   const add=Math.min(Math.round(beta*lost/n),Math.max(2,Math.ceil((CHIF_P.has(p)?1:.6)*sup/n)));
   if(add>0)list.push({id,p,add,lostPerDay:lost/n,wastePct:waste/sup*100,n});
  }
  const v={date,list,pcs:list.reduce((s,x)=>s+x.add,0)};cache={key,v};return capChiffon(v);
 }
 // Batas Chiffon dari stok pabrik nyata (owner 2026-12-11). Chiffon untuk kiriman D dibuat shift pagi/Middle D-1 dan
 // menginap di pabrik sampai dikirim malam D-1, jadi saat rencana D disusun jumlahnya SUDAH TETAP. Tambahan Chiffon
 // hanya boleh memakai sisa stok: hasil berhasil (Rekap Produksi tab D) - pesanan pabrik - pembagian dasar (termasuk
 // pesanan outlet). Sisa dibagi dulu ke outlet dengan lost Chiffon terbesar. Tanpa data Rekap Produksi: tanpa batas.
 // Pembagian dasar yang pasti dikirim Buat forecast lewat setBase(); tanpa itu (mis. Dashboard) dipakai perkiraan
 // rata-rata kiriman 7 hari terakhir.
 const CHIFFON=[7,8,10,11],bases={};
 function setBase(date,base){bases[date]=base;}
 function factoryOrders(date){const C=window.ForecastPlanCloud;let best=null;
  for(const r of (C?.allRecords||C?.records||[]))if(!r.deleted&&r.date===date&&r.outlet==='pabrik'&&(!best||(r.revision||0)>(best.revision||0)))best=r;
  return (best?.plan?.orders||[]).map(Number);}
 // pesanan outlet per tanggal (sheet PESANAN); perkiraan dasar = rata-rata kiriman reguler 7 hari + pesanan hari itu
 function outletOrders(d,p){let t=0;try{for(const r of (window.PcsPanels?.data?.()?.orders?.days||[]))if(r.date===d){const v=r.qty?.[p];t+=Number.isInteger(v)?v:(r.knownQty?.[p]||0);}}catch{}return t;}
 function baseEstimate(date,p){const S=window.STOCK_DAILY,lab=PLAN_LAB[p];let n=0,t=0;
  for(let k=2;k<=15&&n<7;k++){const d=sh(date,-k),day=S?.days?.[d];if(!day)continue;let s=0;for(const c of Object.values(day))s+=c?.[lab]?.[1]||0;if(s>0){n++;t+=Math.max(0,s-outletOrders(d,p));}}
  return n?Math.round(t/n)+outletOrders(date,p):null;}
 // Owner 2026-12-15 ("chiffon langsung naikkan saja"): mulai CHIF_FREE tambahan Chiffon TIDAK dibatasi stok pabrik
 // saat ini -- angka Chiffon di rencana menjadi acuan produksi berikutnya (opsi B), jadi batas stok mengunci produksi tetap rendah.
 const CHIF_FREE='2026-12-16';
 function capChiffon(v){if(v.date>=CHIF_FREE)return v;const F=window.ForecastFactoryProd?.days?.[v.date];if(!F)return v;
  const fac=factoryOrders(v.date),exact=bases[v.date],info={};let list=v.list;
  for(const p of CHIFFON){const stock=F[p]?.pcs;if(!(stock>0))continue;
   // base = pembagian dasar outlet (+ pesanan outlet); pesanan pabrik dikurangkan terpisah
   const base=exact?(exact[p]||0):(baseEstimate(v.date,p)??0);
   // Buat forecast mengirim dasar yang SUDAH termasuk pesanan pabrik di draf (bisa belum tersimpan)
   const facP=exact?(exact.fac?.[p]||0):(fac[p]||0);
   let left=Math.max(0,Math.floor(stock-facP-base)),want=0,used=0;const cap=left;
   const mine=list.filter(x=>x.p===p).sort((a,b)=>b.lostPerDay-a.lostPerDay),keep=new Map();
   for(const x of mine){want+=x.add;const a=Math.min(x.add,left);left-=a;used+=a;if(a>0)keep.set(x,{...x,add:a});}
   list=list.flatMap(x=>x.p!==p?[x]:keep.has(x)?[keep.get(x)]:[]);
   info[p]={stock,base,fac:facP,cap,want,used,exact:!!exact};}
  return {...v,list,pcs:list.reduce((s,x)=>s+x.add,0),chiffon:info};}
 // Perkiraan tambahan omzet (bukan nilai kirim): pcs x harga x bagian yang diperkirakan terjual.
 function expectRevenue(date,outletId,priceOf){const r=forDate(date);if(!r)return 0;let s=0;
  for(const x of r.list){if(outletId&&outletId!=='__all__'&&x.id!==outletId)continue;const pr=(priceOf&&priceOf(x.id,x.p))||REF[x.p]||0;s+=x.add*pr*(CONV[x.p]||0);}
  return s;}
 return {forDate,expectRevenue,setBase,BETA,CONV,FROM,CHIF_FREE};
})();
