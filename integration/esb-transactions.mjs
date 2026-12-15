// Jumlah transaksi per outlet per hari (owner 2026-12-02, bahan /rapat: basket size). Jalan otomatis saat file ini di-push,
// dan tiap pagi lewat workflow marketing-daily (kunjungan outlet di /marketing, 2026-12-15).
// Sumber: ESB sales-payment-summary (paymentCount = jumlah pembayaran, mendekati jumlah nota;
// nota dengan dua cara bayar terhitung dua). Disimpan di SATU dokumen privat kecil; hanya tanggal yang
// belum ada yang ditarik, 3 hari terakhir selalu ditarik ulang.
// Repo publik: log hanya berisi jumlah hari/outlet, tidak pernah angka penjualan.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createEsbClient} from './esb-client.mjs';
import {signIn,readSmallDoc,writeSmallDoc} from './pack-forecast-reference.mjs';

export const TX_KEY='reference_0000000000000007_0';
const START='2025-01-01';
const addDays=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);

export function summarize(rows,date,codeToId){
 if(!Array.isArray(rows))throw Error('Format laporan ESB tidak sesuai.');
 const out={},names={};
 for(const r of rows){
  if(!r||typeof r.branchCode!=='string'||r.salesDate!==date||!Array.isArray(r.payments))continue;
  let c=0,a=0;for(const p of r.payments){const pc=Number(p.paymentCount),pa=Number(p.paymentAmount);if(Number.isFinite(pc))c+=pc;if(Number.isFinite(pa))a+=pa;}
  const key=codeToId.get(r.branchCode)||('x:'+r.branchCode);if(key.startsWith('x:'))names[key]=String(r.branchName||r.branchCode);
  const prev=out[key]||[0,0];out[key]=[prev[0]+c,Math.round(prev[1]+a)];
 }
 return {day:out,names};
}

async function main(){
 const config=JSON.parse(fs.readFileSync('integration/pcs-branches.json','utf8'));
 const codeToId=new Map(config.branches.map(b=>[b.branchCode,b.id]));
 const yesterday=addDays(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date()),-1);
 const {idToken,uid}=await signIn(process.env);
 const doc=(await readSmallDoc(TX_KEY,idToken))||{schemaVersion:1,kind:'transactions',names:{},days:{}};
 doc.names||={};doc.days||={};
 const todo=[];for(let d=START;d<=yesterday;d=addDays(d,1))if(!doc.days[d]||d>=addDays(yesterday,-2))todo.push(d);
 console.log('Tanggal yang perlu ditarik: '+todo.length+'.');
 const client=createEsbClient({username:process.env.ESB_USERNAME,password:process.env.ESB_PASSWORD});
 let done=0,failed=0,sinceSave=0;const errs=new Set();
 const save=async()=>{doc.updatedAt=new Date().toISOString();await writeSmallDoc(TX_KEY,doc,idToken,uid);sinceSave=0;};
 try{
  let i=0;
  const worker=async()=>{while(i<todo.length){const d=todo[i++];
   try{const rows=await client.report('sales-payment-summary',{salesDate:d});const {day,names}=summarize(rows,d,codeToId);
    if(Object.keys(day).length){doc.days[d]=day;Object.assign(doc.names,names);done++;sinceSave++;}else{failed++;const m='laporan kosong ('+(Array.isArray(rows)?rows.length+' baris, tanggal '+String(rows[0]?.salesDate).slice(0,19):typeof rows)+')';if(!errs.has(m)){errs.add(m);console.log('Gagal '+d+': '+m);}}}
   catch(e){failed++;const m=String(e?.message||e).replace(/\d{4,}/g,'#').slice(0,120);if(!errs.has(m)){errs.add(m);console.log('Gagal '+d+': '+m);}}
   if(sinceSave>=60)await save();
  }};
  // Satu per satu (owner 2026-12-15): tarikan paralel dengan login bersamaan gagal semua sejak awal Des.
  await (todo.length>60?Promise.all([worker(),worker(),worker()]):worker());
 }finally{client.close();}
 await save();
 console.log('Selesai: '+done+' hari tersimpan, '+failed+' gagal, total '+Object.keys(doc.days).length+' hari.');
 if(failed>todo.length/2)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error('Gagal: '+String(e.message).replace(/\d{4,}/g,'#'));process.exitCode=1;});
