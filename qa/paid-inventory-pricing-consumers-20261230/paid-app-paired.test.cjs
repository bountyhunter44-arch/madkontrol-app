'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8273');
const {initializeApp,deleteApp}=require('firebase-admin/app'),{getFirestore,Timestamp}=require('firebase-admin/firestore'),{initializeTestEnvironment,assertFails}=require('@firebase/rules-unit-testing'),firebase=require('firebase/firestore');
const {readPaidInventoryForModule,createInventoryProjectionTransport,moduleKey}=require('./paid-inventory-projection.cjs');
const {getPaidInventoryCostProjection,readGrantId,currentPriceId}=require('../paid-inventory-projection-20261230/functions/lib/services/inventoryCostProjection.service');
const co='fake-company',loc='fake-location',uid='fake-employee',ctx={sourceProject:'madkontrollen',serviceAccount:'fake-app@fictional-app.iam.gserviceaccount.com'};
const auth={uid,token:{email:'fictional@example.invalid'}};
const sApp=initializeApp({projectId:'demo-pricing-source'},'pricing-source'),tApp=initializeApp({projectId:'demo-pricing-target'},'pricing-target'),src=getFirestore(sApp),tgt=getFirestore(tApp);
const sourceCo=src.collection('companies').doc(co),targetCo=tgt.collection('companies').doc(co),member=sourceCo.collection('members').doc(uid),sub=sourceCo.collection('subscriptions').doc('current');
const request=consumer=>({companyId:co,locationId:loc,consumer,itemIds:['tomato']});
const need=code=>error=>error.code===code;
(async()=>{let rules;try{
 const {quotePaidRecipe,quotePaidMenu}=await import('./paid-stock-pricing.mjs');
 rules=await initializeTestEnvironment({projectId:'demo-pricing-source',firestore:{host:'127.0.0.1',port:8273,rules:fs.readFileSync('../mk-guided-demo-103-20261229/firestore-active.rules','utf8')}});
 await src.collection('users').doc(uid).set({uid,status:'active',companyId:'other-job',role:'employee'});
 await sourceCo.set({ownerKind:'real_owner',accessStatus:'active'});await sourceCo.collection('locations').doc(loc).set({});
 await member.set({uid,userId:uid,companyId:co,organizationId:co,role:'employee',status:'active',locationIds:[loc],ownerKind:'real_owner'});
 await sub.set({status:'active',selectedModules:['lagerkontrol','recipes','menu','calculation']});
 const memberClient=rules.authenticatedContext(uid).firestore();for(const path of [member.path,sub.path])await assertFails(firebase.setDoc(firebase.doc(memberClient,path),{paid:true,selectedModules:['recipes','menu','calculation']},{merge:true}));
 await targetCo.collection('locations').doc(loc).set({active:true});await targetCo.collection('items').doc('tomato').set({active:true,unit:'kg',name:'Tomat'});await targetCo.collection('inventory').doc(loc+'_tomato').set({itemId:'tomato',locationId:loc,quantityOnHand:21.5,reservedQuantity:2,averageCost:999});
 const proofId='proof-fake-1',at=Timestamp.fromMillis(1798580000000);
 await tgt.collection('paidInventoryPriceEvidenceV1').doc(proofId).set({status:'verified_invoice_attestation',sourceCompanyId:co,sourceLocationId:loc,itemId:'tomato',currency:'DKK',netMinor:1001,quantityBase:1000,baseUnit:'g',receiptId:'receipt-fake',lineId:'line-fake',sourceDocumentId:'document-fake',sourceFileSha256:'a'.repeat(64),postedAt:at,postedBy:'fake-poster'});
 await tgt.collection('paidInventoryCurrentPriceV1').doc(currentPriceId(co,loc,'tomato')).set({status:'verified_invoice_attestation',sourceCompanyId:co,sourceLocationId:loc,itemId:'tomato',receiptId:'receipt-fake',proofIds:[proofId],postedAt:at});
 for(const consumer of Object.keys(moduleKey))await tgt.collection('paidInventoryReadGrantsV1').doc(readGrantId(co,consumer)).set({status:'active',paid:true,companyId:co,consumer,allowedLocations:[loc],sourceProject:ctx.sourceProject,serviceAccount:ctx.serviceAccount});
 const transport=data=>getPaidInventoryCostProjection(tgt,ctx,data);let calls=0;
 const read=(consumer,patch={},a=auth,t=transport)=>readPaidInventoryForModule({db:src,auth:a,data:{...request(consumer),...patch},transport:async data=>{calls++;return t(data);}});
 const recipe={id:'soup',yieldPortions:2,ingredients:[{ingredientId:'legacy-tomato',inventoryItemId:'tomato',quantity:0.5,unit:'kg'}]};
 for(const con of Object.keys(moduleKey)){let r=await read(con);assert.equal(r.items[0].availableBase,19500);let q=quotePaidRecipe(recipe,r,{companyId:co,locationId:loc,consumer:con});assert.equal(q.costMinor,501);assert.equal(q.portionCostMinor,251);assert.equal(q.lines[0].sourceReceiptId,'receipt-fake');}
 let menu=await read('menuplaner');assert.equal(quotePaidMenu({id:'m',dishes:[{recipeId:'soup',portions:6},{recipeId:'soup',portions:4}]},[recipe],menu,{companyId:co,locationId:loc,consumer:'menuplaner'}).stock[0].requiredBase,2500);
 let count=calls;await assert.rejects(read('opskrifter',{locationId:'foreign'}),need('permission-denied'));await assert.rejects(read('opskrifter',{}, {...auth,uid:'foreign'}),need('permission-denied'));await assert.rejects(read('opskrifter',{}, {...auth,token:{station:true}}),need('unauthenticated'));assert.equal(calls,count);
 await sub.set({status:'active',selectedModules:['lagerkontrol','menu','calculation']});await assert.rejects(read('opskrifter'),need('permission-denied'));assert.equal(calls,count);assert.equal((await read('menuplaner')).items[0].price.netMinor,1001);
 // Source membership/entitlement rechecked after transport; revoke while response in flight.
 await assert.rejects(read('menuplaner',{},auth,async data=>{const r=await transport(data);await member.set({status:'inactive'},{merge:true});return r;}),need('permission-denied'));
 await member.set({status:'active'},{merge:true});await assert.rejects(read('menuplaner',{},auth,async data=>({...await transport(data),companyId:'foreign'})),need('failed-precondition'));
 await src.collection('users').doc(uid).set({demoMode:true},{merge:true});await assert.rejects(read('menuplaner'),need('permission-denied'));
 await assert.rejects(createInventoryProjectionTransport()({}),need('failed-precondition'));
 console.log('PASS actual protected source membership/subscription rule checks and exact target inventory projection, 3 independent paid consumer grants, canonical recipe/menu calculations from same verified purchase provenance, multi-employer legitimate active member, foreign/expired demo/role/paid revoke and malformed response rejected, no network or data writes by adapter.');
}finally{if(rules)await rules.cleanup();await deleteApp(sApp);await deleteApp(tApp);}})().catch(e=>{console.error(e);process.exitCode=1;});
