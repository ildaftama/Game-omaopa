// Kartu bulanan di bawah grafik tren omzet: angka utama bulan berjalan harus mengikuti omzet real.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const dir=path.join(__dirname,'..','forecast'),planner=require('../forecast/forecast-planner-model.js');
const PRICE=20000;
// Penjualan 100 pcs/hari sejak 2025; Desember 2026 hanya decQty pcs/hari.
function html(now,decQty,intraday,lost){
 const today=now.slice(0,10),days=[],coveredDates=[];
 for(let d='2025-01-01';d<today;d=planner.shift(d,1)){const q=Array(12).fill(0);q[2]=d>='2026-12-01'?decQty:100;days.push({date:d,id:'a',complete:true,mappingVersion:2,qty:q});coveredDates.push(d);}
 class FakeDate extends Date{constructor(...a){super(...(a.length?a:[now]));}static now(){return Date.parse(now);}}
 const el=()=>({addEventListener(){},style:{},classList:{add(){},remove(){}}});
 const w={addEventListener(){},dispatchEvent(){},innerWidth:1120};
 const ctx=vm.createContext({window:w,Date:FakeDate,Intl,console,performance,setTimeout(){},setInterval(){},clearTimeout(){},clearInterval(){},localStorage:{getItem:()=>null,setItem(){}},document:{getElementById:()=>null,querySelectorAll:()=>[],addEventListener(){},createElement:el},Event:class{}});
 vm.runInContext(fs.readFileSync(path.join(dir,'pcs-math.js'),'utf8'),ctx);if(!w.PcsMath)throw Error('PcsMath tidak termuat');
 w.ForecastPlanner=planner;w.FORECAST_REALIZED_PRICES={outlets:{a:{'Malmil Cheese':{price:PRICE}}}};
 w.PcsPanels={data:()=>({sales:{days,outletIds:['a'],intraday},orders:{days:[],coveredDates,blockedDates:[]}})};
 if(lost)w.ForecastWasteLost={lostRpDay:()=>lost};
 w.ForecastSettings={get:()=>({thresholds:{trendWindow:3,omzetHighlight:5,wasteLostHighlight:5,waste:3.5,lostSales:4.5,openHours:14},weather:{highRiskProb:60},display:{trend:false,wasteLost:false,accuracy:false,weather:false,events:false,operations:false}})};
 vm.runInContext(fs.readFileSync(path.join(dir,'forecast-dashboard.js'),'utf8'),ctx);
 return w.ForecastDashboard.render('__all__');
}
const lines=h=>h.split('fd-month-card').slice(1).map(c=>Object.fromEntries([...c.matchAll(/<span>([^<]*)<\/span><b title="Rp([\d.]+)">[^<]*<\/b>(?:<small>([^<]*)<\/small>)?/g)].map(m=>[m[1],{v:Number(m[2].replace(/\./g,'')),sub:m[3]}])));
test('31 Desember: prediksi akhir bulan = real 30 hari + prediksi 1 hari, bukan jumlah prediksi beku',()=>{
 const [dec,jan]=lines(html('2026-12-31T02:40:00Z',70)),real=30*70*PRICE;
 assert.equal(dec['Real s.d. 30 Des'].v,real);
 assert.match(dec['Real s.d. 30 Des'].sub,/^30 hari · real [\d,]+% di bawah prediksi$/);
 const P=dec['Prediksi akhir bulan'];assert.equal(P.sub,'real 30 hari + prediksi 1 hari sisa');
 assert.ok(P.v>real&&P.v<=real+110*PRICE,String(P.v));
 assert.ok(dec['Jumlah prediksi harian'].v>P.v*1.05);
 assert.deepEqual(Object.keys(jan),['Prediksi sebulan']);
});
test('hari ini memakai estimasi sampai tutup, bukan prediksi H-1 yang terkunci',()=>{
 // Pola jam rata 08-20: pukul 14.00 = 50% sehari. Real 700 rb jauh di bawah prediksi.
 const now='2026-12-31T07:00:00Z',rows=[{id:'a',qty:Array(12).fill(0),netVersion:2,netSales:700000}],it={date:'2026-12-31',asOf:now,rows};
 const plain=lines(html(now,70))[0]['Prediksi akhir bulan'].v,P=lines(html(now,70,it))[0]['Prediksi akhir bulan'],real=30*70*PRICE;
 assert.match(P.sub,/^real 30 hari \+ estimasi hari ini Rp1,\d jt$/);
 assert.ok(P.v<plain,`${P.v} < ${plain}`);assert.ok(P.v-real>=700000);
 // Tarikan yang tidak mencakup semua outlet tidak dipakai.
 assert.equal(lines(html(now,70,{...it,rows:[]}))[0]['Prediksi akhir bulan'].v,plain);
});
test('real di atas prediksi menaikkan prediksi akhir bulan',()=>{
 const [dec]=lines(html('2026-12-20T02:40:00Z',130));
 assert.match(dec['Real s.d. 19 Des'].sub,/di atas prediksi/);assert.ok(dec['Prediksi akhir bulan'].v>dec['Jumlah prediksi harian'].v);
});
test('prediksi bulan depan = titik tengah pola penjualan dan prediksi permintaan',()=>{
 const J=lines(html('2026-12-31T02:40:00Z',100,null,600000))[1]['Prediksi sebulan'],sales=31*100*PRICE,demand=31*(100*PRICE+300000);
 assert.ok(Math.abs(J.v/((sales+demand)/2)-1)<.01,`${J.v} vs ${(sales+demand)/2}`);assert.match(J.sub,/^titik tengah Rp62 jt \(pola penjualan\) dan Rp71,3 jt/);
});
test('hari pertama bulan, belum ada real: satu angka prediksi sebulan',()=>{
 const [dec]=lines(html('2026-12-01T02:40:00Z',70));assert.deepEqual(Object.keys(dec),['Prediksi sebulan']);
});
if(process.env.DUMP)fs.writeFileSync(process.env.DUMP,html('2026-12-31T02:40:00Z',70));
