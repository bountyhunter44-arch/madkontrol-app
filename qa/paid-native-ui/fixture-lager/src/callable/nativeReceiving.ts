// Opt-in native receipt path. Default legacy sites are untouched; no implicit
// migration or copying between legacy and authoritative stock ledgers.
import { FieldValue, type DocumentData, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { createHash } from "node:crypto";
import { assertLocationAccess, requireCompanyMember, requireCompanyRole } from "../services/permissions.service";
import { grantKey, hashValue, safeId, receiptKey, validateInvoice, verifyDocument, MIME_EXTENSIONS, MAX_DOCUMENT_BYTES } from "../services/receiptAccountingContract";
import { attestReceiptInvoiceHandler, type ReadSourceDocument } from "../services/receiptAccounting.service";
import { inventoryDocumentId } from "../services/inventoryMovement.service";
type Req=Pick<CallableRequest,"auth"|"data">;
const roles=["owner","admin","manager"] as ("owner"|"admin"|"manager")[];
const LEGACY=["inventory_items","inventory_batches","inventory_counts","inventory_movements","inventory_spillage","goods_receipts"];
const typedUnits=["pcs","g","kg","ml","l"] as const;
type Unit=typeof typedUnits[number];
const fail=(code:"invalid-argument"|"failed-precondition"|"permission-denied"|"already-exists",message:string):never=>{throw new HttpsError(code,message)};
function scope(data:unknown){const x=data as DocumentData;if(!x||!safeId(x.companyId)||!safeId(x.locationId))return fail("invalid-argument","Firma og lager skal vælges.");return {c:String(x.companyId),l:String(x.locationId)}}
const modeRef=(db:Firestore,c:string,l:string)=>db.collection("companies").doc(c).collection("locations").doc(l).collection("private").doc("paidReceivingV1");
const ready=(d:DocumentData|undefined,c:string,l:string)=>!!d&&d.status==="active"&&d.companyId===c&&d.locationId===l&&d.ledger==="typed-only"&&d.migrationStatus==="verified-empty-legacy"&&d.schemaVersion===1;
function grant(d:DocumentData|undefined,c:string,l:string,uid:string,kind:"accounting"|"pricing"){return !!d&&d.status==="active"&&d.sourceCompanyId===c&&d.sourceLocationId===l&&d.entitlements?.inventory===true&&d.entitlements?.[kind]===true&&Array.isArray(d.posterUids)&&d.posterUids.every(safeId)&&d.posterUids.includes(uid)&&(kind!=="accounting"||safeId(d.targetCompanyId)&&safeId(d.targetLocationId))}
const refs=(db:Firestore,c:string,l:string)=>[modeRef(db,c,l),db.collection("inventoryAccountingGrants").doc(grantKey(c,l)),db.collection("inventoryPricingGrants").doc(grantKey(c,l))];
const legacyQueries=(db:Firestore,c:string,l:string)=>LEGACY.map(n=>db.collection("companies").doc(c).collection(n).where("locationId","==",l).limit(1));
function normalized(q:number,u:Unit){let quantity=u==="kg"||u==="l"?q*1000:q;if(!Number.isSafeInteger(quantity)||quantity<=0||quantity>1e12)return fail("invalid-argument","Varemængden skal kunne angives i hele g, ml eller stk.");return {quantityBase:quantity,baseUnit:u==="kg"?"g":u==="l"?"ml":u};}
function parse(raw:DocumentData){const {c,l}=scope(raw);if(Object.keys(raw).sort().join(",")!=="companyId,confirmedOriginal,contentType,currency,documentBase64,grossMinor,invoiceDate,invoiceNumber,lines,locationId,netMinor,originalFilename,receivedDate,supplierId,taxMinor")return fail("invalid-argument","Ugyldige fakturaoplysninger.");if(!safeId(raw.supplierId)||!Array.isArray(raw.lines)||raw.lines.length<1||raw.lines.length>50||raw.confirmedOriginal!==true||typeof raw.documentBase64!=="string"||raw.documentBase64.length>Math.ceil(MAX_DOCUMENT_BYTES/3)*4||typeof raw.contentType!=="string"||!Object.hasOwn(MIME_EXTENSIONS,raw.contentType))return fail("invalid-argument","Leverandør, varelinjer og original faktura skal bekræftes.");
 const bytes=Buffer.from(raw.documentBase64,"base64"),sha256=createHash("sha256").update(bytes).digest("hex");if(!bytes.length||bytes.toString("base64")!==raw.documentBase64||bytes.length>MAX_DOCUMENT_BYTES)return fail("invalid-argument","Ugyldig originalfil.");
 const draftId="native_"+hashValue([c,l,raw.supplierId,String(raw.invoiceNumber||"").trim().toLowerCase()]);
 const docId="paid_"+hashValue([c,l,draftId]),lineIds=raw.lines.map((_:unknown,i:number)=>"line_"+String(i).padStart(3,"0"));
 const lines=(raw.lines as DocumentData[]).map((x,i)=>{if(!x||Object.keys(x).sort().join(",")!=="batchNo,itemId,netMinor,quantity,unit"||!safeId(x.itemId)||typeof x.unit!=="string"||!typedUnits.includes(x.unit as Unit)||typeof x.quantity!=="number"||!Number.isFinite(x.quantity)||x.quantity<=0||typeof x.batchNo!=="string"||x.batchNo.length>120)return fail("invalid-argument","Vælg en gyldig vare, enhed og mængde.");
 const price=x.netMinor;if(price!==null&&(!Number.isSafeInteger(price)||price<0||price>1e12))return fail("invalid-argument","Nettopris skal være et helt ørebeløb.");return {lineId:lineIds[i],itemId:String(x.itemId),quantity:Number(x.quantity),unit:x.unit as Unit,batchNo:x.batchNo.trim(),netMinor:price as number|null,...normalized(x.quantity,x.unit as Unit)}});
 if(typeof raw.receivedDate!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(raw.receivedDate)||!Number.isFinite(Date.parse(raw.receivedDate+"T00:00:00Z"))||new Date(raw.receivedDate+"T00:00:00Z").toISOString().slice(0,10)!==raw.receivedDate)return fail("invalid-argument","Ugyldig modtagelsesdato.");
 const invoiceInput={documentId:docId,invoiceNumber:raw.invoiceNumber,invoiceDate:raw.invoiceDate,supplierName:"placeholder",originalFilename:raw.originalFilename,currency:raw.currency,netMinor:raw.netMinor,taxMinor:raw.taxMinor,grossMinor:raw.grossMinor,contentType:raw.contentType,byteLength:bytes.length,sha256,storageGeneration:"1"};
 try{verifyDocument(bytes,validateInvoice(invoiceInput))}catch{return fail("invalid-argument","Originalfilen eller fakturabeløbene er ugyldige. Brug PDF/JPEG/PNG/WebP og DKK.")};
 return {c,l,draftId,docId,lines,bytes,sha256,invoiceInput,supplierId:String(raw.supplierId),receivedDate:raw.receivedDate};
}
type WriteOriginal=(path:string,bytes:Buffer,contentType:string,sha256:string)=>Promise<void>;
export type NativeReceivingDeps={writeOriginal:WriteOriginal;readDocument:ReadSourceDocument};
async function assertModeAndGrants(db:Firestore,tx:Transaction,c:string,l:string,uid:string){
 const member=db.collection("companies").doc(c).collection("members").doc(uid);
 const loc=db.collection("companies").doc(c).collection("locations").doc(l);
 const [mode,account,price]=refs(db,c,l);
 const [m,a,p,u,locDoc,legacy]=await Promise.all([tx.get(mode),tx.get(account),tx.get(price),tx.get(member),tx.get(loc),Promise.all(legacyQueries(db,c,l).map(q=>tx.get(q)))]);
 const md=u.data();if(!md||md.active!==true||!roles.includes(md.role)||!(md.locationIds==="all"||Array.isArray(md.locationIds)&&md.locationIds.includes(l)))return fail("permission-denied","Adgang til lageret er ikke længere gyldig.");
 if(!ready(m.data(),c,l)||locDoc.data()?.active!==true||legacy.some(q=>q.empty!==true))return fail("failed-precondition","Lageret er ikke godkendt til den kanoniske varemodtagelse.");
 const accounting=grant(a.data(),c,l,uid,"accounting"),pricing=grant(p.data(),c,l,uid,"pricing");if(!accounting&&!pricing)return fail("permission-denied","Integration er ikke aktiv for brugeren og lageret.");return {accounting,pricing};
}
export async function nativeReceivingContextHandler(db:Firestore,request:Req){
 const {c,l}=scope(request.data);const actor=await requireCompanyMember(db,request.auth,c);assertLocationAccess(actor,l);
 const [m,a,p]=await Promise.all(refs(db,c,l).map(r=>r.get()));if(!m.exists)return {mode:"legacy",...(a.data()?.status==="active"||p.data()?.status==="active"?{reason:"Integration er endnu ikke aktiveret for det eksisterende lager. Registreringer gemmes kun i det eksisterende lager."}:{})};
 if(!ready(m.data(),c,l))return {mode:"blocked",reason:"Kanonisk lager er ikke klargjort."};
 const company=db.collection("companies").doc(c);const [loc,legacy]=await Promise.all([company.collection("locations").doc(l).get(),Promise.all(legacyQueries(db,c,l).map(q=>q.get()))]);
 if(loc.data()?.active!==true||legacy.some(q=>!q.empty))return {mode:"blocked",reason:"Eksisterende lagerdata skal afstemmes før skift."};
 const accounting=grant(a.data(),c,l,actor.uid,"accounting"),pricing=grant(p.data(),c,l,actor.uid,"pricing");
 const [items,suppliers,stock,receipts]=await Promise.all([company.collection("items").where("active","==",true).limit(501).get(),company.collection("suppliers").where("active","==",true).limit(501).get(),company.collection("inventory").where("locationId","==",l).limit(501).get(),company.collection("receipts").where("locationId","==",l).limit(101).get()]);
 if(items.size>500||suppliers.size>500||stock.size>500||receipts.size>100)return {mode:"blocked",reason:"Lagerdata kræver pagineret visning før denne kandidat kan anvendes."};
 return {mode:"canonical",accounting,pricing,canPost:roles.some(role=>role===actor.role)&&(accounting||pricing),
 items:items.docs.filter(d=>typedUnits.includes(d.get("unit"))&&safeId(d.id)).map(d=>({id:d.id,name:String(d.get("name")||d.id),unit:d.get("unit")})),
 suppliers:suppliers.docs.filter(d=>safeId(d.id)).map(d=>({id:d.id,name:String(d.get("name")||d.id)})),stock:stock.docs.map(d=>({itemId:d.get("itemId"),quantityOnHand:d.get("quantityOnHand")})),
 receipts:receipts.docs.filter(d=>d.get("nativeReceivingIntent")).map(d=>({receiptId:d.id,status:d.get("status"),receivedDate:d.get("nativeReceivingDate"),invoiceNumber:d.get("nativeReceivingInvoice"),supplierId:d.get("supplierId")}))};
}
// Called inside actual native postReceipt transaction, not just at HTTP boundary.
export async function assertNativeReceiptPosting(db:Firestore,tx:Transaction,c:string,receiptId:string,r:DocumentData,uid:string){
 if(!r.nativeReceivingIntent)return;
 const l=String(r.locationId);const caps=await assertModeAndGrants(db,tx,c,l,uid);
 const intent=await tx.get(db.collection("nativeReceivingIntents").doc(r.nativeReceivingIntent));
 const evidence=await tx.get(db.collection("inventoryAccountingEvidence").doc(receiptKey(c,l,receiptId)));
 const i=intent.data(),e=evidence.data();
 const claim=i&&typeof i.sha256==="string"?(await tx.get(db.collection("nativeReceivingDocumentClaims").doc("d_"+hashValue([c,i.sha256])))).data():undefined;if(!i||!claim||claim.receiptId!==receiptId||claim.requestHash!==i.requestHash||i.companyId!==c||i.locationId!==l||i.receiptId!==receiptId||i.actorUid!==uid||i.requestHash!==r.nativeReceivingHash||!e||e.invoice?.sha256!==i.sha256||hashValue({invoice:{...e.invoice,storageGeneration:'1'},linePrices:e.linePrices??null})!==i.attestationHash||caps.pricing&&!Array.isArray(e.linePrices))return fail("failed-precondition","Bekræftet faktura og uændret modtagelse kræves før lageret opdateres.");
}
export async function nativeReceiveInvoiceHandler(db:Firestore,request:Req,deps:NativeReceivingDeps){
 const {c,l}=scope(request.data);const actor=await requireCompanyRole(db,request.auth,c,roles);assertLocationAccess(actor,l);
 const v=parse(request.data as DocumentData),company=db.collection("companies").doc(c),r=company.collection("receipts").doc(v.draftId),document=company.collection("supplier_documents").doc(v.docId),intent=db.collection("nativeReceivingIntents").doc(v.draftId),documentClaim=db.collection("nativeReceivingDocumentClaims").doc("d_"+hashValue([c,v.sha256]));
 const sourcePath="companies/"+c+"/lagerkontrol/"+l+"/paid-original/"+v.docId+"."+MIME_EXTENSIONS[v.invoiceInput.contentType];
 const requestHash=hashValue({supplierId:v.supplierId,receivedDate:v.receivedDate,invoice:v.invoiceInput,lines:v.lines});
 const allPrices=v.lines.every(x=>x.netMinor!==null),somePrices=v.lines.some(x=>x.netMinor!==null);
 if(somePrices&&(!allPrices||v.lines.reduce((a,x)=>a+Number(x.netMinor),0)!==v.invoiceInput.netMinor))return fail("invalid-argument","Alle linjers ekskl. moms skal samlet svare til fakturaens netto.");
 const checked=await db.runTransaction(async tx=>{
 const caps=await assertModeAndGrants(db,tx,c,l,actor.uid);
 if(caps.pricing&&!allPrices)return fail("invalid-argument","Alle fakturalinjers nettopriser kræves ved prisintegration.");
 if(!caps.pricing&&somePrices)return fail("permission-denied","Prisintegration er ikke aktiv.");
 const [i,rs,ds,claim,supplier,...items]=await Promise.all([tx.get(intent),tx.get(r),tx.get(document),tx.get(documentClaim),tx.get(company.collection("suppliers").doc(v.supplierId)),...v.lines.map(x=>tx.get(company.collection("items").doc(x.itemId)))]);
 if(claim.exists&&(claim.get("receiptId")!==v.draftId||claim.get("requestHash")!==requestHash))return fail("already-exists","Den samme originalfaktura er allerede registreret. Afstem første modtagelse.");
 const prior=i.data(),rr=rs.data(),sup=supplier.data();if(!sup||sup.active!==true||typeof sup.name!=="string"||!sup.name.trim()||sup.name.length>200)return fail("failed-precondition","Leverandøren er ikke aktiv i dette lager.");
 if(items.some((item,n)=>item.data()?.active!==true||item.data()?.unit!==v.lines[n].unit))return fail("failed-precondition","Vare eller lagerenhed er ændret.");
 if(i.exists){if(prior?.requestHash!==requestHash||prior.actorUid!==actor.uid||prior.companyId!==c||prior.locationId!==l||rr?.nativeReceivingHash!==requestHash||!ds.exists||!claim.exists)return fail("already-exists","Fakturaen er allerede registreret med andre oplysninger eller kræver manuel afstemning.");return {posted:rr.status==="posted",supplierName:sup.name,caps};}
 if(rs.exists||ds.exists||claim.exists)return fail("already-exists","Eksisterende fakturareference kræver afstemning.");
 return {posted:false,supplierName:sup.name,caps};
 });
 const linePrices=checked.caps.pricing?v.lines.map(x=>({lineId:x.lineId,quantityBase:x.quantityBase,baseUnit:x.baseUnit,netMinor:x.netMinor})):null;
 const attestationHash=hashValue({invoice:{...v.invoiceInput,supplierName:checked.supplierName},linePrices});
 const confirmedResult=async(replayed:boolean)=>{
   const f=(await db.collection("inventoryAccountingPostedFacts").doc(receiptKey(c,l,v.draftId)).get()).data();
   if(!f||f.facts?.receiptId!==v.draftId||hashValue(f.facts)!==f.originalHash)return fail("failed-precondition","Registreringens serverkvittering mangler; manuel afstemning kræves.");
   const o=f.eventId?(await db.collection("inventoryAccountingOutbox").doc(String(f.eventId)).get()).data():undefined;
   const ev=(await db.collection("inventoryAccountingEvidence").doc(receiptKey(c,l,v.draftId)).get()).data();
   if(!ev||hashValue({invoice:{...ev.invoice,storageGeneration:'1'},linePrices:ev.linePrices??null})!==attestationHash)return fail("failed-precondition","Originalbeviset er ikke identisk.");
   const original=await deps.readDocument({storagePath:sourcePath,generation:ev.invoice.storageGeneration});
   try{verifyDocument(original.bytes,ev.invoice)}catch{return fail("failed-precondition","Originalfakturaen kunne ikke verificeres.")}
   return {receiptId:v.draftId,status:"posted",replayed,accounting:!f.eventId?(f.status==="requires_document_review"?"review-required":"not-connected"):o?.status==="accepted"?"imported":o?.status==="pending"?"queued":o?.status||"unconfirmed",pricing:Array.isArray(ev.linePrices)?"attested":"not-connected"};
 };
 if(checked.posted)return confirmedResult(true);
 await deps.writeOriginal(sourcePath,v.bytes,v.invoiceInput.contentType,v.sha256);
 await db.runTransaction(async tx=>{
 const caps=await assertModeAndGrants(db,tx,c,l,actor.uid);
 if(caps.pricing!==checked.caps.pricing||caps.accounting!==checked.caps.accounting)return fail("permission-denied","Integrationsadgang ændret under registrering.");
 const [i,rs,ds,claim,supplier,...items]=await Promise.all([tx.get(intent),tx.get(r),tx.get(document),tx.get(documentClaim),tx.get(company.collection("suppliers").doc(v.supplierId)),...v.lines.map(x=>tx.get(company.collection("items").doc(x.itemId)))]);
 if(claim.exists&&(claim.get("receiptId")!==v.draftId||claim.get("requestHash")!==requestHash))return fail("already-exists","Den samme originalfaktura er allerede registreret. Afstem første modtagelse.");
 if(supplier.data()?.active!==true||supplier.data()?.name!==checked.supplierName||items.some((item,n)=>item.data()?.active!==true||item.data()?.unit!==v.lines[n].unit))return fail("failed-precondition","Leverandør eller varer ændret under registrering.");
 if(i.exists){if(i.get("requestHash")!==requestHash||i.get("actorUid")!==actor.uid||rs.get("nativeReceivingHash")!==requestHash||!ds.exists||!claim.exists)return fail("already-exists","Fakturaen afviger fra en eksisterende registrering.");return;}
 if(rs.exists||ds.exists)return fail("already-exists","Eksisterende fakturareference kræver afstemning.");
 const stamp=FieldValue.serverTimestamp();
 tx.create(intent,{companyId:c,locationId:l,actorUid:actor.uid,receiptId:v.draftId,requestHash,sha256:v.sha256,attestationHash,createdAt:stamp});
 tx.create(documentClaim,{companyId:c,locationId:l,receiptId:v.draftId,requestHash,sha256:v.sha256,createdAt:stamp});
 tx.create(document,{companyId:c,locationId:l,storagePath:sourcePath,documentType:"supplier_invoice",status:"verified_original_pending_attestation",supplierId:v.supplierId,originalFilename:v.invoiceInput.originalFilename,sha256:v.sha256,createdBy:actor.uid,createdAt:stamp});
 tx.create(r,{locationId:l,supplierId:v.supplierId,status:"draft",receivedAt:new Date(v.receivedDate+"T00:00:00Z"),documentIds:[v.docId],nativeReceivingIntent:v.draftId,nativeReceivingHash:requestHash,nativeReceivingDate:v.receivedDate,nativeReceivingInvoice:v.invoiceInput.invoiceNumber,createdBy:actor.uid,updatedBy:actor.uid,createdAt:stamp,updatedAt:stamp});
 for(const line of v.lines)tx.create(r.collection("lines").doc(line.lineId),{itemId:line.itemId,quantity:line.quantity,unit:line.unit,unitCost:null,batchNo:line.batchNo||null,active:true,createdBy:actor.uid,updatedBy:actor.uid,createdAt:stamp,updatedAt:stamp});
 });
 const attestation={companyId:c,receiptId:v.draftId,documentId:v.docId,invoiceNumber:v.invoiceInput.invoiceNumber,invoiceDate:v.invoiceInput.invoiceDate,supplierName:checked.supplierName,originalFilename:v.invoiceInput.originalFilename,currency:"DKK",netMinor:v.invoiceInput.netMinor,taxMinor:v.invoiceInput.taxMinor,grossMinor:v.invoiceInput.grossMinor,...(linePrices?{linePrices}:{})};
 await attestReceiptInvoiceHandler(db,{auth:request.auth,data:attestation},deps.readDocument);
 const {postReceiptHandler}=await import("./receipts");
 try{await postReceiptHandler(db,{auth:request.auth,data:{companyId:c,receiptId:v.draftId}})}catch(e){const after=await r.get();if(after.get("status")!=="posted"||after.get("nativeReceivingHash")!==requestHash)throw e;}
 return confirmedResult(false);
}

export async function nativeReceiptOriginalHandler(db:Firestore,request:Req,readDocument:ReadSourceDocument){
 const {c,l}=scope(request.data);const actor=await requireCompanyMember(db,request.auth,c);assertLocationAccess(actor,l);
 const raw=request.data as DocumentData;if(Object.keys(raw).sort().join(",")!=="companyId,locationId,receiptId"||!safeId(raw.receiptId))return fail("invalid-argument","Ugyldig modtagelse.");
 const receipt=(await db.collection("companies").doc(c).collection("receipts").doc(raw.receiptId).get()).data();
 if(!receipt||receipt.locationId!==l||receipt.status!=="posted"||!receipt.nativeReceivingIntent)return fail("permission-denied","Originalen er ikke tilgængelig på dette lager.");
 const [proof,intent]=await Promise.all([db.collection("inventoryAccountingEvidence").doc(receiptKey(c,l,raw.receiptId)).get(),db.collection("nativeReceivingIntents").doc(receipt.nativeReceivingIntent).get()]);
 const e=proof.data(),i=intent.data();
 if(!e||!i||i.companyId!==c||i.locationId!==l||i.receiptId!==raw.receiptId||e.sourceCompanyId!==c||e.sourceLocationId!==l||e.receiptId!==raw.receiptId||e.invoice?.sha256!==i.sha256||hashValue({invoice:{...e.invoice,storageGeneration:"1"},linePrices:e.linePrices??null})!==i.attestationHash||typeof e.storagePath!=="string"||!e.storagePath.startsWith("companies/"+c+"/lagerkontrol/"+l+"/paid-original/"))return fail("failed-precondition","Originalbeviset er ikke identisk.");
 const original=await readDocument({storagePath:e.storagePath,generation:e.invoice.storageGeneration});
 try{verifyDocument(original.bytes,validateInvoice(e.invoice));if(original.contentType!==e.invoice.contentType||original.generation!==e.invoice.storageGeneration)throw Error()}catch{return fail("failed-precondition","Originalfakturaen kunne ikke verificeres.")}
 // Revocation check after provider read, before returning original bytes.
 const now=await requireCompanyMember(db,request.auth,c);assertLocationAccess(now,l);
 return {receiptId:raw.receiptId,filename:e.invoice.originalFilename,contentType:e.invoice.contentType,documentBase64:original.bytes.toString("base64"),sha256:e.invoice.sha256};
}
