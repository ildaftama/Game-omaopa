'use strict';
// Peran Forecast. Akun lama (nomor HP + PIN) memakai flag di staff/{uid}. Akun baru (ID + password,
// owner 2026-11-24) memakai forecastUsers/{uid} dan dipetakan ke flag yang sama lewat fromUser().
(function(root){
 const ROLE_LABEL={master:'Master',factory:'Factory Manager',spv:'SPV Logistik',forecaster:'Forecaster',analyst:'Data Analis',esbadmin:'Admin ESB',guest:'Tamu',cs:'Admin CS',marketing:'Marketing',accounting:'Accounting'};
 const api={
  allowed:r=>!!r&&(r.admin===true||r.super===true||r.master===true),
  manager:r=>!!r&&(r.super===true||r.master===true),
  planner:r=>!!r&&(r.admin===true||r.super===true||r.master===true||r.forecaster===true),
  forecasterOnly:r=>!!r&&r.forecaster===true&&r.admin!==true&&r.super!==true&&r.master!==true,
  // Boleh membuka web Forecast. Data Analis hanya melihat.
  // Data Analis, Admin ESB, dan Tamu (pihak outlet, owner 2026-11-24) melihat semua data tanpa mengubah.
  viewer:r=>api.planner(r)||(!!r&&(r.analyst===true||r.esbadmin===true||r.guest===true||r.accounting===true)),
  // Owner 2026-12-23: Accounting melihat semua tab & halaman CS, kecuali Performa Forecaster dan Catatan (auditView). Tidak bisa mengubah apa pun.
  // Owner 2026-12-01: CS hanya membuka tab Pesanan CS (POS). Master/Factory/SPV/Forecaster ikut bisa membuka & mengisi.
  csUser:r=>!!r&&(r.cs===true||r.accounting===true||api.planner(r)),
  // Hanya Admin CS & Master yang mengisi pesanan; peran lain melihat saja.
  csEditor:r=>!!r&&(r.cs===true||r.master===true),
  csOnly:r=>!!r&&r.cs===true,
  member:r=>api.viewer(r)||(!!r&&r.cs===true),
  guestOnly:()=>false,
  // Boleh mengubah pengaturan (ambang batas, produk, tampilan, sumber data).
  settingsEditor:r=>api.planner(r)&&r.noSettings!==true,
  // Boleh membuka bagian yang dulu khusus Master (Data pendukung, Eksperimen).
  fullSettings:r=>!!r&&(r.master===true||r.factory===true||r.spv===true),
  // Hanya Master yang mengelola akun.
  accountAdmin:r=>!!r&&r.master===true,
  // Boleh mengubah rencana setelah hari H (tercatat di log) dan melihat log perubahan.
  lateEditor:r=>!!r&&(r.master===true||r.factory===true||r.spv===true),
  logViewer:r=>!!r&&(r.master===true||r.factory===true||r.audit===true||r.accounting===true),
  // Owner 2026-12-01: akun Tamu umum (karakter kacamata hitam, tanpa karakter bagian) = pelihat penuh: semua tab
  // termasuk Performa Forecaster, Data pendukung dan Log perubahan, tanpa bisa mengubah apa pun.
  auditView:r=>!!r&&(r.master===true||r.factory===true||r.spv===true||r.audit===true),
  // Data pendukung (lihat saja).
  supportViewer:r=>api.auditView(r)||(!!r&&r.accounting===true),
  fromUser:d=>{
   if(!d||d.status!=='active')return null;
   const base={name:String(d.name||d.id||'').slice(0,60),fu:d.role,loginId:String(d.id||''),char:d.char||''};
   if(d.role==='master')return {...base,master:true,super:true};
   if(d.role==='factory')return {...base,super:true,factory:true};
   if(d.role==='spv')return {...base,super:true,spv:true};
   if(d.role==='forecaster')return {...base,forecaster:true,noSettings:true};
   if(d.role==='analyst')return {...base,analyst:true,noSettings:true};
   if(d.role==='esbadmin')return {...base,esbadmin:true,noSettings:true};
   if(d.role==='cs')return {...base,cs:true,noSettings:true};
   // Owner 2026-12-15: akun Marketing hanya membuka omaopa.fun/marketing.
   if(d.role==='marketing')return {...base,marketing:true,noSettings:true};
   if(d.role==='accounting')return {...base,accounting:true,noSettings:true};
   if(d.role==='guest')return {...base,guest:true,noSettings:true,...(!d.char||d.char==='guest'?{audit:true}:{})};
   return null;
  },
  ROLE_LABEL,
  DOMAIN:'forecast.omaopa.fun',
 };
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ForecastRolePolicy=api;
})(typeof window!=='undefined'?window:this);
