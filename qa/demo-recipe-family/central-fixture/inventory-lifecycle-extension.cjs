'use strict';
// Integration seam: existing verified guest gateway owns auth, transaction and event receipt.
const {createHash}=require('node:crypto');
const fail=(msg,code='invalid-argument')=>{const e=Error(msg);e.code=code;throw e;};
const check=(x,m,c)=>{if(!x)fail(m,c);};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,140}$/.test(x);
const exact=(x,keys)=>check(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(','),'Unexpected payload fields');
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fixtureRows=Object.freeze([
  Object.freeze({normalizedKey:'demo-ris-1',supplierItemNumber:'DEMO-RIS-1',name:'Demo ris',unit:'kg',currentPurchasePrice:25.5,vatRate:25,currency:'DKK'}),
  Object.freeze({normalizedKey:'demo-bonne-2',supplierItemNumber:'DEMO-BONNE-2',name:'Demo bønner',unit:'kg',currentPurchasePrice:18,vatRate:25,currency:'DKK'})
]);
const library=Object.freeze([
  Object.freeze({id:'demo-library-rice',name:'Demo ris',category:'colonial',unit:'g',baseUnit:'g',defaultVatRate:25}),
  Object.freeze({id:'demo-library-cream',name:'Demo fløde',category:'cold',unit:'ml',baseUnit:'ml',defaultVatRate:25,allergens:['Mælk']})
]);
const sampleText='FIKTIVT DEMOBILAG – IKKE EN FAKTURA\nDemo Grossist (fiktiv)\nDemo ris 1000 g, pris 25,50 DKK ekskl. moms\nBatch: DEMO-BATCH\n';
const indexKeys=['rawMaterialIndex','energyIndex','transportIndex','fuelIndex','laborIndex'];
function seedInventoryLifecycle(s){
 check(s?.scope?.scenarioVersion===1&&id(s.scope.uid)&&id(s.scope.companyId)&&id(s.scope.locationId),'Demo scope required','permission-denied');
 const changed=!s.inventoryLifecycle;
 if(changed)s.inventoryLifecycle={version:1,supplierItems:[],imports:[],scanDocuments:[],indexes:Object.fromEntries(indexKeys.map(k=>[k,100]))};
 check(s.inventoryLifecycle.version===1,'Unknown inventory lifecycle version','failed-precondition');return changed;
}
function applyInventoryLifecycle(s,event,stamp){
 seedInventoryLifecycle(s);check(stamp?.actorUid===s.scope.uid&&stamp.eventId===event.eventId&&integer(stamp.atMs,0,s.scope.expiresAtMs-1),'Demo expired or foreign actor','permission-denied');
 const l=s.inventoryLifecycle,p=event.payload;
 switch(event.type){
 case 'inventory.catalog.imported':{
  exact(p,['supplierId','source','rows']);check(p.source==='demo-grossist-v1.csv'&&s.suppliers.some(x=>x.id===p.supplierId),'Only fictional fixture is permitted');
  check(Array.isArray(p.rows)&&p.rows.length===fixtureRows.length,'Map all synthetic sample rows');
  const seen=new Set(),mapped=p.rows.map(row=>{
   exact(row,Object.keys(fixtureRows[0]));
   const ref=fixtureRows.find(x=>x.normalizedKey===row.normalizedKey);
   check(ref&&Object.keys(ref).every(k=>ref[k]===row[k])&&!seen.has(row.normalizedKey),'Check original supplier column mapping; only fixed demo sample rows are accepted');seen.add(row.normalizedKey);return ref;
  });
  let rowsImported=0,rowsUpdated=0;
  for(const row of mapped){const key=p.supplierId+'_'+row.normalizedKey;const target=l.supplierItems.find(x=>x.id===key);if(target){Object.assign(target,row,{updatedAtMs:stamp.atMs});rowsUpdated++;}else{l.supplierItems.push({id:key,supplierId:p.supplierId,...row,updatedAtMs:stamp.atMs});rowsImported++;}}
  const importId='import-'+createHash('sha256').update(event.eventId).digest('hex').slice(0,40);
  l.imports.unshift({id:importId,supplierId:p.supplierId,supplierName:s.suppliers.find(x=>x.id===p.supplierId).name,sourceFileName:p.source,sourceFileType:'csv',status:'completed',rowsRead:p.rows.length,rowsImported,rowsUpdated,rowsFailed:0,...stamp});return importId;
 }
 case 'inventory.catalog.copied':{
  exact(p,['catalogItemId']);const source=library.find(x=>x.id===p.catalogItemId);check(source,'Unknown demo catalog item','not-found');
  check(!s.ingredients.some(x=>x.catalogItemId===source.id),'Already added','already-exists');
  const ingredientId='catalog-'+source.id;check(!s.ingredients.some(x=>x.id===ingredientId),'Already added','already-exists');
  s.ingredients.push({id:ingredientId,name:source.name,unit:source.unit,category:source.category,catalogItemId:source.id,quantityBase:0,stockValueMinor:0,unitCostMinorPer1000:0});return ingredientId;
 }
 case 'inventory.purchase.cancel_remaining':{
  exact(p,['orderId']);const order=s.purchaseOrders.find(x=>x.id===p.orderId);
  check(order&&['ordered','partially_received'].includes(order.status),'No open order remaining','failed-precondition');
  const received=new Map();for(const receipt of s.purchases.filter(x=>x.orderId===order.id))for(const line of receipt.lines)received.set(line.ingredientId,(received.get(line.ingredientId)||0)+line.quantityBase);
  const remaining=order.lines.map(line=>({ingredientId:line.ingredientId,quantityBase:line.quantityBase-(received.get(line.ingredientId)||0)}));
  check(remaining.every(x=>integer(x.quantityBase,0,1e8))&&remaining.some(x=>x.quantityBase>0),'Invalid remaining order','failed-precondition');
  order.cancelledLines=remaining.filter(l=>l.quantityBase>0);order.remainingLines=remaining.map(l=>({...l,quantityBase:0}));
  order.status=received.size?'partially_received_cancelled':'cancelled';order.cancelledAtMs=stamp.atMs;order.cancellationEventId=event.eventId;return order.id;
 }
 case 'inventory.settings.saved':{
  exact(p,indexKeys);for(const k of indexKeys)check(integer(p[k],70,160),'Invalid index');l.indexes={...p};return 'inventory-settings';
 }
 case 'inventory.document.staged':{
  exact(p,['documentId','sampleId','purpose']);check(id(p.documentId)&&p.sampleId==='demo-invoice-v1'&&['inventory_only','accounting'].includes(p.purpose),'Only fictional demo invoice may be staged');
  check(!l.scanDocuments.some(x=>x.id===p.documentId)&&!s.documents.some(x=>x.id===p.documentId),'Duplicate document','already-exists');
  const doc={id:p.documentId,sampleId:p.sampleId,originalFileName:'DEMO-LEVERANDOER.txt',documentType:p.purpose==='accounting'?'supplier_invoice':'supplier_document',status:'uploaded',ocrStatus:'pending',bookingStatus:p.purpose==='accounting'?'needs_booking':'not_required',accountantAccess:p.purpose==='accounting',source:'fictional-demo-sample',...stamp};
  l.scanDocuments.push(doc);
  // A metadata-only demo document, not a financial entry, is also visible in accounting.
  if(p.purpose==='accounting')s.documents.push({id:doc.id,filename:doc.originalFileName,contentType:'text/plain',byteLength:Buffer.byteLength(sampleText),sha256:createHash('sha256').update(sampleText).digest('hex'),source:'fictional-demo-sample',...stamp});
  return doc.id;
 }
 case 'inventory.document.scanned':{
  exact(p,['documentId']);const doc=l.scanDocuments.find(x=>x.id===p.documentId);check(doc&&doc.status==='uploaded','No unprocessed fictional document','failed-precondition');
  Object.assign(doc,{status:'demo_simulated',ocrStatus:'demo_simulated',extractedFields:{productName:'Demo ris',supplier:'Demo Grossist (fiktiv)',weight:1000,unit:'g',price:25.5,batch:'DEMO-BATCH',date:new Date(stamp.atMs).toISOString().slice(0,10)},scannedAtMs:stamp.atMs});return doc.id;
 }
 default:return null;
 }
}
function inventoryLifecycleSnapshot(s){seedInventoryLifecycle(s);return {...s.inventoryLifecycle,library:library.map(x=>({...x}))};}
module.exports={seedInventoryLifecycle,applyInventoryLifecycle,inventoryLifecycleSnapshot};
