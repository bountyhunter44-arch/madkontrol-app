'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8275');
const {initializeApp,deleteApp}=require('firebase-admin/app'),{getFirestore}=require('firebase-admin/firestore');
const receiptRoot=process.env.LAGER_RECEIPT_LIB;if(!receiptRoot)throw Error('Explicit paired typed receipt source build required');
const receipt=require(path.resolve(receiptRoot,'callable/receipts.js')),bridge=require(path.resolve(receiptRoot,'services/receiptAccounting.service.js')),contract=require(path.resolve(receiptRoot,'services/receiptAccountingContract.js'));
const projectionRoot=process.env.LAGER_PROJECTION_LIB;if(!projectionRoot)throw Error('Explicit paired native projection source build required');
const {getPaidInventoryCostProjection,readGrantId,currentPriceId}=require(require('node:path').resolve(projectionRoot,'services/inventoryCostProjection.service'));
const {readPaidInventoryForModule,moduleKey}=require('./paid-inventory-projection.cjs');
const co='fake-company',loc='fake-location',uid='fake-employee',poster='fake-lager-owner',ctx={sourceProject:'madkontrollen',serviceAccount:'fake-app@fictional-app.iam.gserviceaccount.com'},auth={uid,token:{email:'fictional@example.invalid'}};
const sApp=initializeApp({projectId:'demo-actual-pricing-source'},'actual-pricing-source'),tApp=initializeApp({projectId:'demo-actual-pricing-lager'},'actual-pricing-lager'),src=getFirestore(sApp),tgt=getFirestore(tApp);
const sourceCo=src.collection('companies').doc(co),targetCo=tgt.collection('companies').doc(co),member=sourceCo.collection('members').doc(uid),sub=sourceCo.collection('subscriptions').doc('current');
const request=consumer=>({companyId:co,locationId:loc,consumer,itemIds:['tomato']});
const req=data=>({auth:{uid:poster,token:{}},data});
const objects=new Map(),readDocument=async p=>{const f=objects.get(p.storagePath);if(!f||p.generation&&p.generation!==f.generation)throw Error('missing generation');return f;};
async function createReceipt(docId,quantities,price=2){
 const sourcePath='companies/'+co+'/lagerkontrol/'+loc+'/supplier-document/'+docId+'.pdf',bytes=Buffer.from('%PDF-1.4\n% fictional invoice '+docId+'\n%%EOF\n');
 objects.set(sourcePath,{bytes,contentType:'application/pdf',generation:'1234567890123456'});
 await targetCo.collection('supplier_documents').doc(docId).set({locationId:loc,storagePath:sourcePath});
 const r=await receipt.createReceiptDraftHandler(tgt,req({companyId:co,locationId:loc,supplierId:'fakeSupplier',receivedAt:'2026-12-29',documentIds:[docId]}));
 const lines=[];for(const quantity of quantities){const x=await receipt.addReceiptLineHandler(tgt,req({companyId:co,receiptId:r.receiptId,itemId:'tomato',quantity,unit:'g',unitCost:999}));lines.push({lineId:x.lineId,quantityBase:quantity,baseUnit:'g',netMinor:quantity*price});}
 const netMinor=lines.reduce((n,x)=>n+x.netMinor,0),taxMinor=Math.round(netMinor/4);
 return {receiptId:r.receiptId,evidence:{companyId:co,receiptId:r.receiptId,documentId:docId,invoiceNumber:'INV-'+docId,invoiceDate:'2026-12-29',supplierName:'Fictional supplier',originalFilename:docId+'.pdf',currency:'DKK',netMinor,taxMinor,grossMinor:netMinor+taxMinor,linePrices:lines}};
}
(async()=>{try{
 const {quotePaidRecipe,quotePaidMenu}=await import('./paid-stock-pricing.mjs');
 await src.collection('users').doc(uid).set({uid,status:'active',role:'employee'});await sourceCo.set({ownerKind:'real_owner',accessStatus:'active'});await sourceCo.collection('locations').doc(loc).set({});
 await member.set({uid,userId:uid,companyId:co,organizationId:co,role:'employee',status:'active',locationIds:[loc],ownerKind:'real_owner'});await sub.set({status:'active',selectedModules:['lagerkontrol','recipes','menu','calculation']});
 await targetCo.set({name:'Fictional inventory'});await targetCo.collection('locations').doc(loc).set({active:true});await targetCo.collection('members').doc(poster).set({active:true,role:'owner',locationIds:[loc]});await targetCo.collection('items').doc('tomato').set({active:true,unit:'g',name:'Tomat'});
 // Explicit independent paid pricing grant; no accounting grant or actual provider.
 await tgt.collection('inventoryPricingGrants').doc(contract.grantKey(co,loc)).set({status:'active',sourceCompanyId:co,sourceLocationId:loc,entitlements:{inventory:true,pricing:true},posterUids:[poster]});
 for(const consumer of Object.keys(moduleKey))await tgt.collection('paidInventoryReadGrantsV1').doc(readGrantId(co,consumer)).set({status:'active',paid:true,companyId:co,consumer,allowedLocations:[loc],sourceProject:ctx.sourceProject,serviceAccount:ctx.serviceAccount});
 const transport=data=>getPaidInventoryCostProjection(tgt,ctx,data);const read=consumer=>readPaidInventoryForModule({db:src,auth,data:request(consumer),transport});
 const recipe={id:'soup',yieldPortions:2,ingredients:[{ingredientId:'legacy-tomato',inventoryItemId:'tomato',quantity:50,unit:'g'}]};
 // No manual price proof: actual native draft+lines+original-byte attestation+post writes immutable proof/pointer atomically.
 const first=await createReceipt('docA',[500,250]);await bridge.attestReceiptInvoiceHandler(tgt,req(first.evidence),readDocument);await receipt.postReceiptHandler(tgt,req({companyId:co,receiptId:first.receiptId}));
 const pointer=(await tgt.collection('paidInventoryCurrentPriceV1').doc(currentPriceId(co,loc,'tomato')).get()).data();assert.equal(pointer.status,'verified_invoice_attestation');assert.equal(pointer.proofIds.length,2);
 for(const con of Object.keys(moduleKey)){
   const r=await read(con);assert.equal(r.items[0].availableBase,750);assert.equal(r.items[0].price.receiptId,first.receiptId);assert.equal(r.items[0].price.netMinor,1500);assert.equal(r.items[0].price.quantityBase,750);
   const q=quotePaidRecipe(recipe,r,{companyId:co,locationId:loc,consumer:con});assert.equal(q.costMinor,100);assert.equal(q.portionCostMinor,50);assert.equal(q.lines[0].sourceReceiptId,first.receiptId);
 }
 const menu=await read('menuplaner');assert.equal(quotePaidMenu({id:'m',dishes:[{recipeId:'soup',portions:6},{recipeId:'soup',portions:4}]},[recipe],menu,{companyId:co,locationId:loc,consumer:'menuplaner'}).stock[0].requiredBase,250);
 assert.equal((await tgt.collection('inventoryAccountingOutbox').get()).size,0);
 // A later unpriced actual receipt must clear the latest attested price, not silently retain stale price.
 const second=await createReceipt('docB',[100]);await receipt.postReceiptHandler(tgt,req({companyId:co,receiptId:second.receiptId}));
 const r=await read('kalkulation');assert.equal(r.items[0].availableBase,850);assert.equal(r.items[0].price,null);assert.equal(r.items[0].priceStatus,'requires_price_attestation');assert.equal(quotePaidRecipe(recipe,r,{companyId:co,locationId:loc,consumer:'kalkulation'}).costMinor,null);
 console.log('PASS actual typed posted native Lager receipt with original supplier invoice attestation (provider storage test double), immutable 2 same-item proof docs → exact native stock/attested-price projection → actual source paid scope + recipe/menu/costing calculation, independent pricing-only grant without accounting outbox; later unpriced native receipt invalidates quote. Two isolated Firestore emulator projects; no production traffic.');
}finally{await deleteApp(sApp);await deleteApp(tApp);}})().catch(e=>{console.error(e);process.exitCode=1;});
