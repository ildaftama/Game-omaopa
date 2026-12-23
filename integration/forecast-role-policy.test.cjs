const {test}=require('node:test'),assert=require('node:assert/strict'),policy=require('../forecast/forecast-role-policy.js');
test('only explicit Admin / Admin Utama / Master roles can enter; a staff grant is not an entrance role',()=>{for(const r of [null,{}, {hrd:true},{enabled:true},{admin:'true'},{master:1}])assert.equal(policy.allowed(r),false);for(const r of [{admin:true},{super:true},{master:true}])assert.equal(policy.allowed(r),true);assert.equal(policy.manager({admin:true}),false);assert.equal(policy.manager({master:true}),true);});
test('Accounting melihat semua tab & CS kecuali Performa Forecaster dan Catatan, tanpa hak ubah',()=>{
 const r=policy.fromUser({role:'accounting',status:'active',id:'acc',name:'Acc'});
 for(const k of ['viewer','member','csUser','logViewer','supportViewer'])assert.equal(policy[k](r),true,k);
 for(const k of ['allowed','manager','planner','forecasterOnly','csEditor','csOnly','settingsEditor','fullSettings','accountAdmin','lateEditor','auditView'])assert.equal(policy[k](r),false,k);
 assert.equal(policy.fromUser({role:'accounting',status:'disabled'}),null);
 // Peran lain tidak berubah.
 for(const role of ['analyst','esbadmin','guest'])assert.equal(policy.csUser(policy.fromUser({role,status:'active'})),false,role);
 assert.equal(policy.supportViewer(policy.fromUser({role:'analyst',status:'active'})),false);
 assert.equal(policy.supportViewer(policy.fromUser({role:'guest',status:'active'})),true);
});
