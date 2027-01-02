'use strict';
const assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path'),cp=require('child_process');
const root=path.resolve(__dirname,'../..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'recipe-domain-'));
fs.cpSync(path.join(__dirname,'central-fixture'),dir,{recursive:true});
cp.execFileSync(process.execPath,[path.join(root,'demo-integration/recipe-family/apply-central-extension.cjs'),dir,root]);
const D=require(path.join(dir,'multimodule-domain.cjs')),S=require(path.join(dir,'demo-scenario.js'));
const now=Date.now(),scope={companyId:'demo-fixture-company',locationId:'demo-fixture-location',uid:'demo-fixture-actor',createdMs:now,expiresAtMs:now+3600000,projectionEnabled:true},seed=()=>D.fromProjection(scope,S.buildDemoProjection(scope,now),scope.uid);
let state=seed(),n=0;const cmd=(operation,consumer,value,expectedVersion)=>({type:'recipe.family.command',eventId:'ev_'+(++n),payload:{operation,consumer,value,expectedVersion}});
function run(e){D.requireScope(state,scope,scope.uid,now+1);const r=D.applyEvent(state,e,now+1);state=r.state;return r;}
const get=()=>D.snapshot(state),first=()=>get().recipeFamily.recipes[0];
function clean(r){const {id,name,category,description,yieldPortions,ingredients}=r;return {id,name,category,description,yieldPortions,ingredients};}
try{
 assert.equal(first().reviewInfo.reviewed,false);assert.deepEqual(first().reviewInfo.allergens,['mælk']);const id=first().id,original=first();
 const confirm=cmd('reviewAllergens','opskrifter',{id,signature:original.reviewInfo.signature},original.version);
 run(confirm);assert.equal(first().reviewInfo.reviewed,true);assert.equal(run(confirm).replayed,true);assert.equal(first().version,2);
 const cream=state.ingredients.find(x=>x.name==='Fløde');
 run(cmd('changeSpecification','opskrifter',{id:cream.id,allergens:['mælk','soja']},1));
 assert.equal(first().reviewInfo.reviewed,false);assert.deepEqual(first().reviewInfo.allergens,['mælk','soja']);assert.equal(state.recipes[0].allergenStatus,'requires_review');
 assert.throws(()=>run(cmd('reviewAllergens','opskrifter',{id,signature:original.reviewInfo.signature},first().version)),/ændret/);
 const reviewed=first();run(cmd('reviewAllergens','opskrifter',{id,signature:reviewed.reviewInfo.signature},reviewed.version));assert(first().reviewInfo.reviewed);
 const edit=clean(first());edit.description='Fiktiv ændring';run(cmd('saveRecipe','opskrifter',edit,first().version));assert(!first().reviewInfo.reviewed);assert.equal(first().description,'Fiktiv ændring');
 const copy={...clean(first()),id:'demo-recipe-2',name:'Fiktiv kopi'};run(cmd('saveRecipe','opskrifter',copy,0));assert.equal(get().recipeFamily.recipes.length,2);
 const unknown={...copy,id:'demo-unknown',ingredients:[{...copy.ingredients[0],inventoryItemId:null}]};run(cmd('saveRecipe','opskrifter',unknown,0));assert(!get().recipeFamily.recipes.find(x=>x.id===unknown.id).reviewInfo.complete);assert(!state.recipes.some(x=>x.id===unknown.id));
 assert.throws(()=>run(cmd('saveRecipe','opskrifter',{...edit,ingredients:unknown.ingredients},first().version)),/POS-opskrift/);
 assert.throws(()=>run(cmd('saveRecipe','opskrifter',{...copy,id:'__proto__'},0)),/Ugyldig/);assert.throws(()=>run(cmd('saveRecipe','opskrifter',{...copy,id:'foreign',ingredients:[{...copy.ingredients[0],inventoryItemId:'other-tenant'}]},0)),/lagerbinding/);
 const menu={id:'demo-menu-many',name:'Demo flere retter',dishes:[{recipeId:id,portions:10},{recipeId:copy.id,portions:5}]};run(cmd('saveMenu','menuplaner',menu,0));assert.deepEqual(get().recipeFamily.menus.find(x=>x.id===menu.id).dishes,menu.dishes);
 const plan={id:'demo-manual',name:'Fiktiv egen kalkulation',lines:[{lineId:'line1',name:'Tomater',quantity:500,unit:'g',manualPriceMinor:3000,manualEvidence:'Fiktiv pris',source:'manual',recipeId:null,inventoryItemId:null}]};
 run(cmd('saveCostPlan','kalkulation',plan,0));assert.deepEqual(get().recipeFamily.independent.kalkulation[0],{...plan,version:1});
 assert.throws(()=>run(cmd('saveCostPlan','menuplaner',plan,0)),/Forkert/);
 const before=state.ingredients[0].stockValueMinor,qty=state.ingredients[0].quantityBase;
 run({type:'inventory.purchase.received',eventId:'stock-receipt',payload:{purchaseId:'demo-receipt',supplierId:state.suppliers[0].id,invoiceNumber:'FIKTIV-001',lines:[{ingredientId:state.ingredients[0].id,quantityBase:1000,netMinor:4000,taxMinor:1000}]}});
 assert.equal(state.ingredients[0].stockValueMinor,before+4000);assert.equal(state.ingredients[0].quantityBase,qty+1000);assert.equal(state.ledger[0].status,'demo-draft');
 assert.throws(()=>D.requireScope(state,scope,'other-uid',now+1),/foreign/);assert.throws(()=>D.requireScope(state,scope,scope.uid,scope.expiresAtMs),/Expired/);
 assert.throws(()=>D.applyEvent(state,cmd('saveMenu','menuplaner',{...menu,name:'late'},1),scope.expiresAtMs),/udløb/);
 const twice=seed();assert.equal(D.snapshot(twice).recipeFamily.independent.kalkulation.length,0);assert.equal(D.snapshot(twice).recipeFamily.recipes.length,1);
 console.log('PASS central actual reducer: seeded review, duplicate, spec-change invalidation, stale rejection, review again, edits, duplicate recipe, no price, POS protection, prototype/foreign refs, true multi-dish menu, standalone plan, live demo inventory/ledger, scope/expiry, new session isolation');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
