'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const host=process.env.FIRESTORE_EMULATOR_HOST;if(!/^127\.0\.0\.1:\d+$/.test(host||''))throw Error('Local Firestore emulator required');
const lagerLib=process.env.LAGER_UI_TEST_LIB;if(!lagerLib)throw Error('Exact typed Lager fixture build required');
const {initializeApp,deleteApp}=require('firebase-admin/app'),{getFirestore,FieldValue}=require('firebase-admin/firestore');
const root=process.env.PAID_UI_ROOT||path.resolve(__dirname,'../..');
const {handlePaidRecipeWorkspace}=require(path.join(root,'functions/modules/integrations/paid-recipe-workspace.cjs'));
const {getPaidInventoryCostProjection,listPaidInventoryCatalog,readGrantId}=require(path.resolve(lagerLib,'services/inventoryCostProjection.service'));
const {nativeReceiveInvoiceHandler}=require(path.resolve(lagerLib,'callable/nativeReceiving'));
const receipt=require(path.resolve(lagerLib,'callable/receipts')),bridge=require(path.resolve(lagerLib,'services/receiptAccounting.service')),contract=require(path.resolve(lagerLib,'services/receiptAccountingContract'));
const C='company-ui',L='location-ui',UID='owner-ui',POSTER='lager-owner-ui',ctx={sourceProject:'madkontrollen',serviceAccount:'fake-app@invalid.example'};
const apps=[initializeApp({projectId:'demo-paid-ui-source'},'paid-ui-source'),initializeApp({projectId:'demo-paid-ui-lager'},'paid-ui-lager')],source=getFirestore(apps[0]),target=getFirestore(apps[1]),co=source.collection('companies').doc(C),tco=target.collection('companies').doc(C);
const scope={companyId:C,locationId:L},auth={uid:UID,token:{}},transport=r=>r.mode==='catalog'?listPaidInventoryCatalog(target,ctx,r):getPaidInventoryCostProjection(target,ctx,r);
const api=(data,actor=auth,t=transport)=>handlePaidRecipeWorkspace({db:source,auth:actor,data,transport:t,FieldValue});
const req=data=>({auth:{uid:POSTER,token:{}},data});
const objects=new Map();
async function purchase(documentId,quantity,netMinor,attest=true){
 const storagePath='companies/'+C+'/lagerkontrol/'+L+'/supplier-document/'+documentId+'.pdf',bytes=Buffer.from('%PDF-1.4\n% synthetic invoice '+documentId+'\n%%EOF\n');
 objects.set(storagePath,{bytes,contentType:'application/pdf',generation:'1234567890123456'});
 await tco.collection('supplier_documents').doc(documentId).set({locationId:L,storagePath});
 const r=await receipt.createReceiptDraftHandler(target,req({companyId:C,locationId:L,supplierId:'fakeSupplier',receivedAt:'2026-12-29',documentIds:[documentId]}));
 const line=await receipt.addReceiptLineHandler(target,req({companyId:C,receiptId:r.receiptId,itemId:'tomato',quantity,unit:'g',unitCost:999}));
 const taxMinor=Math.round(netMinor/4);
 if(attest)await bridge.attestReceiptInvoiceHandler(target,req({companyId:C,receiptId:r.receiptId,documentId,invoiceNumber:'INV-'+documentId,invoiceDate:'2026-12-29',supplierName:'Fictional supplier',originalFilename:documentId+'.pdf',currency:'DKK',netMinor,taxMinor,grossMinor:netMinor+taxMinor,linePrices:[{lineId:line.lineId,quantityBase:quantity,baseUnit:'g',netMinor}]}),async p=>{const f=objects.get(p.storagePath);if(!f||p.generation&&p.generation!==f.generation)throw Error('missing generation');return f;});
 await receipt.postReceiptHandler(target,req({companyId:C,receiptId:r.receiptId}));return r.receiptId;
}
async function seed({canonical=false}={}){
 await source.collection('users').doc(UID).set({uid:UID,status:'active',role:'owner'});await source.collection('users').doc('employee-ui').set({uid:'employee-ui',status:'active',role:'employee'});await co.set({ownerKind:'real_owner',accessStatus:'active'});await co.collection('locations').doc(L).set({});
 for(const [uid,role] of [[UID,'owner'],['employee-ui','employee']])await co.collection('members').doc(uid).set({uid,userId:uid,companyId:C,organizationId:C,role,status:'active',locationIds:[L],ownerKind:'real_owner'});
 await co.collection('subscriptions').doc('current').set({status:'active',selectedModules:['lagerkontrol','recipes','menu','calculation']});
 await tco.set({name:'Fictional inventory'});await tco.collection('locations').doc(L).set({active:true});await tco.collection('members').doc(POSTER).set({active:true,role:'owner',locationIds:[L]});await tco.collection('items').doc('tomato').set({active:true,unit:'g',name:'Tomat'});
 await target.collection('inventoryPricingGrants').doc(contract.grantKey(C,L)).set({status:'active',sourceCompanyId:C,sourceLocationId:L,entitlements:{inventory:true,pricing:true},posterUids:[POSTER]});
 for(const consumer of ['opskrifter','menuplaner','kalkulation'])await target.collection('paidInventoryReadGrantsV1').doc(readGrantId(C,consumer)).set({status:'active',paid:true,companyId:C,consumer,allowedLocations:[L],sourceProject:ctx.sourceProject,serviceAccount:ctx.serviceAccount});
 if(!canonical)return purchase('doc-first',1000,2000);
 await tco.collection('locations').doc(L).collection('private').doc('paidReceivingV1').set({status:'active',companyId:C,locationId:L,ledger:'typed-only',migrationStatus:'verified-empty-legacy',schemaVersion:1});
 await tco.collection('suppliers').doc('fakeSupplier').set({name:'Fictional supplier',active:true});
 const nativeBytes=Buffer.from('%PDF-1.4\\n% synthetic invoice native receiving\\n%%EOF\\n');
 const deps={writeOriginal:async(storagePath,bytes,contentType,sha)=>{const a=objects.get(storagePath);if(a){assert.deepEqual(a.bytes,bytes);return;}assert.equal(require('node:crypto').createHash('sha256').update(bytes).digest('hex'),sha);objects.set(storagePath,{bytes:Buffer.from(bytes),contentType,generation:'10'});},readDocument:async({storagePath,generation})=>{const a=objects.get(storagePath);if(!a||generation&&a.generation!==generation)throw Error('missing');return a;}};
 const native=await nativeReceiveInvoiceHandler(target,req({...scope,supplierId:'fakeSupplier',receivedDate:'2026-12-29',invoiceDate:'2026-12-29',invoiceNumber:'QA-NATIVE-FIRST',currency:'DKK',netMinor:2000,taxMinor:500,grossMinor:2500,originalFilename:'fixture.pdf',contentType:'application/pdf',documentBase64:nativeBytes.toString('base64'),confirmedOriginal:true,lines:[{itemId:'tomato',unit:'g',quantity:1000,batchNo:'A',netMinor:2000}]}),deps);assert.equal(native.status,'posted');assert.equal(native.pricing,'attested');return native.receiptId;
}
const subscription=selectedModules=>co.collection('subscriptions').doc('current').set({status:'active',selectedModules});
const release=async()=>{for(const a of apps)await deleteApp(a);};
async function serve(){
 const firstReceipt=await seed({canonical:true});
 const session=`export async function openPaidModuleSession({mode,onScope,onSignOut}){const who=sessionStorage.getItem('fixtureActor')||'owner-ui';await onScope({companyId:'company-ui',locationId:'location-ui'},async data=>{const r=await fetch('/qa-api',{method:'POST',headers:{'Content-Type':'application/json','x-fixture-actor':who},body:JSON.stringify(data)});const out=await r.json();if(!r.ok){const e=new Error(out.message);e.code=out.code;throw e;}return out;});window.fixtureSignOut=onSignOut;}`;
 const content={'html':'text/html; charset=utf-8','js':'text/javascript; charset=utf-8','mjs':'text/javascript; charset=utf-8','css':'text/css; charset=utf-8','json':'application/json'};
 const server=http.createServer(async(req,res)=>{
  try{const u=new URL(req.url,'http://127.0.0.1');if(req.method==='POST'&&u.pathname==='/qa-api'){
    const parts=[];for await(const p of req)parts.push(p);const data=JSON.parse(Buffer.concat(parts).toString());const actor={uid:String(req.headers['x-fixture-actor']||''),token:{}};
    const out=await api(data,actor);res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(out));return;
   }
   if(req.method==='POST'&&u.pathname==='/qa-subscriptions'){const chunks=[];for await(const p of req)chunks.push(p);const modules=JSON.parse(Buffer.concat(chunks).toString());await subscription(modules);res.end('ok');return;}
   if(req.method==='POST'&&u.pathname==='/qa-revoke'){await subscription(['lagerkontrol','recipes','menu']);res.end('ok');return;}
   if(u.pathname==='/modules/paid/paid-module-session.mjs'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(session);return;}
   if(u.pathname==='/core/layout.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end('export async function loadLayout(){}');return;}
   const filename=path.resolve(root,'public','.'+u.pathname);if(!filename.startsWith(path.resolve(root,'public')+path.sep)||!fs.existsSync(filename)||!fs.statSync(filename).isFile()){res.writeHead(404);res.end('Not found');return;}
   res.writeHead(200,{'Content-Type':content[path.extname(filename).slice(1)]||'application/octet-stream'});fs.createReadStream(filename).pipe(res);
  }catch(e){res.writeHead(409,{'Content-Type':'application/json'});res.end(JSON.stringify({code:e.code||'internal',message:e.message}));}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return{server,base:'http://127.0.0.1:'+server.address().port,firstReceipt,close:async()=>{await new Promise(r=>server.close(r));await release();}};
}
module.exports={api,seed,scope,auth,source,target,transport,subscription,purchase,release,serve};
