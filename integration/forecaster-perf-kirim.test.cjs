const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
// Total kirim -> omzet real (owner 2026-12-25): data contoh, bukan data asli.
function load(){
 const N=12,arr=v=>Array(N).fill(v),shift=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date()),d1=shift(today,-1),d2=shift(today,-2);
 const active=arr(false);active[0]=true;active[1]=true;
 const plan=(a,b,o)=>({active,regular:[a,b,...Array(10).fill(0)],orders:[o,0,...Array(10).fill(0)],prices:arr(null).map((_,p)=>({value:p===0?50000:20000})),recommendations:arr({central:10})});
 const rec=(date,outlet,by,pl)=>({key:date+'_'+outlet,date,outlet,revision:1,savedBy:by,savedAt:new Date(date+'T00:00:00+07:00'),baseline:pl,plan:pl});
 const window={addEventListener(){},dispatchEvent(){},ForecastAuth:{uid:'m',role:{master:true}},ForecastRolePolicy:require('../forecast/forecast-role-policy.js'),
  ForecastPlanCloud:{state:'ready',watch(){},allRecords:[rec(d1,'a','u1',plan(10,5,2)),rec(d1,'b','u2',plan(20,0,0)),rec(d2,'a','u1',plan(8,5,0))]},
  ForecastPlanner:{shift,compare:r=>({eligible:true,complete:true,planned:r.baseline.regular[0]+r.baseline.regular[1],actual:12,absolute:3,rows:[{p:0,planned:r.baseline.regular[0],actual:8},{p:1,planned:r.baseline.regular[1],actual:4}]})},
  PcsPanels:{data:()=>({sales:{updatedAt:'x',days:[{date:d1,id:'a',complete:true,netVersion:2,netSales:600000},{date:d1,id:'b',complete:true,netSales:999999},{date:d2,id:'a',complete:true,netVersion:2,netSales:450000}]},orders:{updatedAt:'x',days:[]}})},
  ForecastAccountsAPI:{listen(cb){cb([{uid:'u1',name:'Satu',role:'forecaster'},{uid:'u2',name:'Dua',role:'forecaster'}]);return ()=>{};}},OUTLET_INTELLIGENCE:{outlets:{a:{name:'Outlet A'},b:{name:'Outlet B'}}}};
 const h={};const document={addEventListener(t,f){(h[t]||(h[t]=[])).push(f);},getElementById:()=>null};
 vm.runInNewContext(fs.readFileSync('forecast/forecast-forecaster-perf.js','utf8'),{window,document,localStorage:{getItem:()=>null,setItem(){}},setTimeout:()=>0,Event:class{},Intl,Date,Map,Set,console});
 const click=ds=>{const el={dataset:ds,hasAttribute:()=>false};for(const f of h.click)f({target:{closest:q=>q.includes('data-fpf-period')?el:null},preventDefault(){}});};
 return {P:window.ForecastForecasterPerf,click};
}
const teks=s=>s.replace(/<[^>]+>/g,'|').replace(/\|+/g,'|');
test('total kirim (stok + pesanan) x harga vs Net Sales, hanya outlet-hari yang Net Sales-nya ada',()=>{
 const {P}=load(),t=teks(P.render());
 // u1: d1 = 12x50rb + 5x20rb = 700rb (17 pcs); d2 = 8x50rb + 5x20rb = 500rb (13 pcs); net 1.050.000 = 87,5%
 assert.ok(t.includes('Rp1,2 jt → Rp1,1 jt|30 pcs · omzet 87,5% dari kirim|'),t.slice(0,1500));
 // u2: Net Sales versi lama tidak dipakai.
 assert.match(t,/Dua\|[^]*?—\|Net Sales belum ada/);
 // Tim: 2 dari 3 outlet-hari.
 assert.ok(t.includes('omzet 87,5% dari kirim · 2 dari 3 outlet-hari'));
});
test('jumlah kolom tabel sama antara kepala & isi, di semua rincian',()=>{
 const {P,click}=load();click({fpfOpen:'u1'});
 for(const v of ['outlet','prod','area','day']){click({fpfView:v});const h=P.render();
  for(const tb of h.match(/<table[^]*?<\/table>/g)){const n=(tb.match(/<thead>[^]*?<\/thead>/)[0].match(/<th[ >]/g)||[]).length;for(const tr of tb.match(/<tbody>[^]*<\/tbody>/)[0].match(/<tr[^]*?<\/tr>/g)){let k=0;for(const c of tr.match(/<t[hd][^>]*>/g))k+=+(c.match(/colspan="(\d+)"/)?.[1]||1);assert.equal(k,n,v+': '+tr.slice(0,120));}}
  assert.equal(h.split('Total kirim → omzet real').length-1,v==='prod'?4:5,v);}
});
module.exports={load};
