// Paid Inventory -> Regnskab: backend-only evidence, receipt facts, immutable outbox.
import type { Firestore, Transaction, DocumentData } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { createHash, randomUUID } from "node:crypto";
import { buildReceiptEvent, validateReceiptEvent, validateInvoice, verifyDocument, hashValue, safeId,
  grantKey, receiptKey, MAX_DOCUMENT_BYTES, type ReceiptLineFact, type ReceiptEvent, type InvoiceFact } from "./receiptAccountingContract";
import { requireCompanyRole, assertLocationAccess } from "./permissions.service";

const GRANTS="inventoryAccountingGrants", EVIDENCE="inventoryAccountingEvidence",
  FACTS="inventoryAccountingPostedFacts", OUTBOX="inventoryAccountingOutbox", PRICING_GRANTS="inventoryPricingGrants";
type AuthRequest=Pick<CallableRequest,"auth"|"data">;
type Grant={status:"active"; sourceCompanyId:string;sourceLocationId:string;targetCompanyId:string;targetLocationId:string;entitlements:{inventory:boolean;accounting:boolean};posterUids:string[]};
type ReceiptFacts={sourceCompanyId:string;sourceLocationId:string;receiptId:string;supplierId:string|null;receivedAtMs:number|null;documentIds:string[];lines:ReceiptLineFact[];postedBy:string};
type PriceAttestation={lineId:string;quantityBase:number;baseUnit:'g'|'ml'|'pcs';netMinor:number};
type Evidence={sourceCompanyId:string;sourceLocationId:string;receiptId:string;supplierId:string;storagePath:string;invoice:InvoiceFact;attestedBy:string;linePrices?:PriceAttestation[]};
export type ReadSourceDocument=(p:{storagePath:string;generation?:string})=>Promise<{bytes:Buffer;contentType:string;generation:string}>;
export type SendReceipt=(event:ReceiptEvent,bytes:Buffer)=>Promise<{accepted:boolean;eventId:string;payloadHash:string;draftId:string}>;
const roles=["owner","admin","manager"];
function invalid(message:string):never {throw new HttpsError("failed-precondition",message);}
function grantFor(raw:DocumentData|undefined,c:string,l:string,uid?:string):Grant|null {
  if(!raw||raw.status!=="active"||raw.sourceCompanyId!==c||raw.sourceLocationId!==l||
     !safeId(raw.targetCompanyId)||!safeId(raw.targetLocationId)||raw.entitlements?.inventory!==true||
     raw.entitlements?.accounting!==true||!Array.isArray(raw.posterUids)||!raw.posterUids.every(safeId)||
     (uid!==undefined&&!raw.posterUids.includes(uid)))return null;
  return raw as Grant;
}
function pricingConfigured(raw:DocumentData|undefined,c:string,l:string):boolean {
  return !!raw&&raw.status==="active"&&raw.sourceCompanyId===c&&raw.sourceLocationId===l&&
    raw.entitlements?.inventory===true&&raw.entitlements?.pricing===true&&Array.isArray(raw.posterUids)&&raw.posterUids.every(safeId);
}
function pricingAllowed(raw:DocumentData|undefined,c:string,l:string,uid:string):boolean {
  return pricingConfigured(raw,c,l)&&raw!.posterUids.includes(uid);
}
function scopedStoragePath(x:unknown,c:string,l:string):x is string {
  const prefix="companies/"+c+"/lagerkontrol/"+l+"/";
  return typeof x==="string"&&x.startsWith(prefix)&&x.length<=400&&x.length>prefix.length&&
    x.split("/").every(p=>p&&p!=="."&&p!=="..")&&!/[?#\\\x00-\x1f]/.test(x);
}
function millis(x:unknown):number|null {
  if(x===null||x===undefined)return null;
  const n=x instanceof Date?x.getTime():typeof (x as {toMillis?:unknown}).toMillis==="function"?(x as {toMillis:()=>number}).toMillis():null;
  return Number.isSafeInteger(n)&&Number(n)>=0?n:null;
}
export function collectReceiptFacts(input:{companyId:string;receiptId:string;receipt:DocumentData;lines:{id:string;data:DocumentData}[];actorUid:string}):ReceiptFacts {
  const d=input.receipt;
  return {sourceCompanyId:input.companyId,sourceLocationId:String(d.locationId),receiptId:input.receiptId,
    supplierId:safeId(d.supplierId)?d.supplierId:null,receivedAtMs:millis(d.receivedAt),
    documentIds:Array.isArray(d.documentIds)?d.documentIds.filter(safeId):[],
    lines:input.lines.map(l=>({lineId:l.id,itemId:l.data.itemId,quantity:l.data.quantity,unit:l.data.unit,
      unitCost:l.data.unitCost===undefined?null:l.data.unitCost})),postedBy:input.actorUid};
}
function buildQueuedEvent(facts:ReceiptFacts,g:Grant,e:DocumentData|undefined):{event:ReceiptEvent;storagePath:string}|null {
  if(!e||!facts.supplierId||e.sourceCompanyId!==facts.sourceCompanyId||e.sourceLocationId!==facts.sourceLocationId||
     e.receiptId!==facts.receiptId||e.supplierId!==facts.supplierId||!scopedStoragePath(e.storagePath,facts.sourceCompanyId,facts.sourceLocationId))return null;
  try {
    const invoice=validateInvoice(e.invoice);
    if(!facts.documentIds.includes(invoice.documentId))return null;
    const event=buildReceiptEvent({sourceCompanyId:facts.sourceCompanyId,sourceLocationId:facts.sourceLocationId,
      targetCompanyId:g.targetCompanyId,targetLocationId:g.targetLocationId,receiptId:facts.receiptId,
      supplierId:facts.supplierId,receivedAtMs:facts.receivedAtMs,lines:facts.lines,invoice});
    return {event,storagePath:e.storagePath};
  }catch{return null;}
}

function normalizeBase(line:ReceiptLineFact):{quantityBase:number;baseUnit:'g'|'ml'|'pcs'}|null {
  const scale=line.unit==="kg"||line.unit==="l"?1000:1;
  const unit=line.unit==="kg"||line.unit==="g"?"g":line.unit==="l"||line.unit==="ml"?"ml":line.unit==="pcs"?"pcs":null;
  const amount=line.quantity*scale;
  return unit&&Number.isSafeInteger(amount)&&amount>0?{quantityBase:amount,baseUnit:unit}:null;
}
/** Explicit invoice net per line, never inferred from ambiguous native unitCost. */
export function validatePriceAttestation(raw:unknown,lines:ReceiptLineFact[],invoice:InvoiceFact):PriceAttestation[]|undefined {
  if(raw===undefined)return undefined;
  if(!Array.isArray(raw)||raw.length!==lines.length||!raw.length||raw.length>100)invalid("Explicit invoice line prices must cover every receipt line.");
  const seen=new Set<string>();
  const prices=(raw as DocumentData[]).map(p=>{
    if(!p||Object.keys(p).sort().join(",")!=="baseUnit,lineId,netMinor,quantityBase"||!safeId(p.lineId)||seen.has(p.lineId)||
       !Number.isSafeInteger(p.netMinor)||p.netMinor<0||p.netMinor>1e12)invalid("Invalid invoice line price.");
    const line=lines.find(l=>l.lineId===p.lineId), base=line&&normalizeBase(line);
    if(!base||base.quantityBase!==p.quantityBase||base.baseUnit!==p.baseUnit)invalid("Invoice line unit/quantity does not match receipt.");
    seen.add(p.lineId);return {lineId:String(p.lineId),quantityBase:Number(p.quantityBase),baseUnit:p.baseUnit,netMinor:Number(p.netMinor)} as PriceAttestation;
  });
  const sum=prices.reduce((n,p)=>n+p.netMinor,0);
  if(!Number.isSafeInteger(sum)||sum!==invoice.netMinor)invalid("Invoice line prices do not equal explicit net total.");
  return prices;
}
type VerifiedPrices={invoice:InvoiceFact;prices:PriceAttestation[]};
function verifiedPrices(f:ReceiptFacts,e:DocumentData|undefined):VerifiedPrices|null {
  try{const inv=validateInvoice(e?.invoice),prices=validatePriceAttestation(e?.linePrices,f.lines,inv);return prices?{invoice:inv,prices}:null;}
  catch{return null;}
}

const pointerId=(f:ReceiptFacts,itemId:string)=>hashValue([f.sourceCompanyId,f.sourceLocationId,itemId]);
function writePriceEvidence(db:Firestore,tx:Transaction,f:ReceiptFacts,verified:VerifiedPrices|null,postedAt:unknown,updateOnly?:Set<string>):void {
  const groups=new Map<string,ReceiptLineFact[]>();
  for(const l of f.lines){const group=groups.get(l.itemId)||[];group.push(l);groups.set(l.itemId,group);}
  for(const [itemId,group] of groups){
    const prices=verified?group.map(l=>verified.prices.find(p=>p.lineId===l.lineId)):[];const proofIds:string[]=[];
    const ok=prices.length===group.length&&prices.every(Boolean)&&new Set(prices.map(p=>p?.baseUnit)).size===1;
    if(ok&&verified)for(let i=0;i<group.length;i++){const line=group[i],p=prices[i]!;
      const evidenceId="p_"+hashValue([f.sourceCompanyId,f.sourceLocationId,f.receiptId,line.lineId]);proofIds.push(evidenceId);
      tx.create(db.collection("paidInventoryPriceEvidenceV1").doc(evidenceId),{
       sourceCompanyId:f.sourceCompanyId,sourceLocationId:f.sourceLocationId,itemId,receiptId:f.receiptId,
       lineId:line.lineId,sourceDocumentId:verified.invoice.documentId,sourceFileSha256:verified.invoice.sha256,
       originalUnitCost:line.unitCost,originalQuantity:line.quantity,originalUnit:line.unit,
       quantityBase:p.quantityBase,baseUnit:p.baseUnit,currency:"DKK",netMinor:p.netMinor,
       unitCostMinorPer1000:Math.round(p.netMinor/p.quantityBase*1000),
       status:"verified_invoice_attestation",postedAt,postedBy:f.postedBy,
      });
    }
    // A later unverified receipt supersedes any older pointer, but preserves immutable proofs.
    // Delayed attestation may update only a pointer still representing this exact receipt.
    if(!updateOnly||updateOnly.has(itemId))tx.set(db.collection("paidInventoryCurrentPriceV1").doc(pointerId(f,itemId)),{
      status:ok?"verified_invoice_attestation":"requires_price_attestation",
      sourceCompanyId:f.sourceCompanyId,sourceLocationId:f.sourceLocationId,itemId,receiptId:f.receiptId,
      proofIds:proofIds.sort(),postedAt,
    });
  }
}
type QueuePlan={facts:ReceiptFacts;factsId:string;queued:{event:ReceiptEvent;storagePath:string}|null;prices:VerifiedPrices|null;allowAccounting:boolean;allowPricing:boolean};
/** Read only before existing inventory transaction writes. Missing bridge NEVER blocks normal receipt posting. */
export async function planReceiptAccounting(db:Firestore,tx:Transaction,facts:ReceiptFacts):Promise<QueuePlan|null> {
  const key=receiptKey(facts.sourceCompanyId,facts.sourceLocationId,facts.receiptId);
  const gKey=grantKey(facts.sourceCompanyId,facts.sourceLocationId);
  const [agd,pgd]=await Promise.all([tx.get(db.collection(GRANTS).doc(gKey)),tx.get(db.collection(PRICING_GRANTS).doc(gKey))]);
  const g=grantFor(agd.data(),facts.sourceCompanyId,facts.sourceLocationId,facts.postedBy);
  const priceConfig=pricingConfigured(pgd.data(),facts.sourceCompanyId,facts.sourceLocationId);
  const price=pricingAllowed(pgd.data(),facts.sourceCompanyId,facts.sourceLocationId,facts.postedBy);
  if(!g&&!priceConfig)return null;
  const evidence=(await tx.get(db.collection(EVIDENCE).doc(key))).data();
  const queued=g?buildQueuedEvent(facts,g,evidence):null;
  // Pricing is independently entitled. Never infer price from unscoped/mismatched evidence.
  const evidenceMatches=!!evidence&&facts.supplierId&&evidence.sourceCompanyId===facts.sourceCompanyId&&evidence.sourceLocationId===facts.sourceLocationId&&evidence.receiptId===facts.receiptId&&evidence.supplierId===facts.supplierId&&facts.documentIds.includes(evidence.invoice?.documentId)&&scopedStoragePath(evidence.storagePath,facts.sourceCompanyId,facts.sourceLocationId);
  return {facts,factsId:key,queued,prices:price&&evidenceMatches?verifiedPrices(facts,evidence):null,allowAccounting:!!g,allowPricing:priceConfig};
}
function outboxRow(q:{event:ReceiptEvent;storagePath:string}) {
  return {event:q.event,payloadHash:hashValue(q.event),sourceStoragePath:q.storagePath,status:"pending",
    attempts:0,createdAt:FieldValue.serverTimestamp()};
}
/** Atomic with existing inventory post: immutable original fact + optional outbox. */
export function writeReceiptAccountingPlan(db:Firestore,tx:Transaction,plan:QueuePlan|null):void {
  if(!plan)return;
  tx.create(db.collection(FACTS).doc(plan.factsId),{facts:plan.facts,originalHash:hashValue(plan.facts),
    status:plan.queued?"queued":plan.allowAccounting?"requires_document_review":"pricing_only",eventId:plan.queued?.event.eventId??null,createdAt:FieldValue.serverTimestamp()});
  if(plan.queued)tx.create(db.collection(OUTBOX).doc(plan.queued.event.eventId),outboxRow(plan.queued));
  if(plan.allowPricing)writePriceEvidence(db,tx,plan.facts,plan.prices,FieldValue.serverTimestamp());
}
function receiptInput(x:unknown):{companyId:string;receiptId:string}{
  if(!x||typeof x!=="object")invalid("Receipt identity is required.");
  const r=x as DocumentData;
  if(!safeId(r.companyId)||!safeId(r.receiptId))invalid("Receipt identity is invalid.");
  return {companyId:r.companyId,receiptId:r.receiptId};
}
function sameInvoice(e:DocumentData|undefined,next:Evidence):boolean {
  return !!e&&hashValue(e.invoice)===hashValue(next.invoice)&&e.storagePath===next.storagePath&&
    e.sourceCompanyId===next.sourceCompanyId&&e.sourceLocationId===next.sourceLocationId&&e.receiptId===next.receiptId&&e.supplierId===next.supplierId;
}
/** User confirms original invoice fields; bytes/hash/generation derived from scoped Storage by server.
 * Never interprets VAT or chooses accounts. Legacy URL-only documents must be re-attested, not fetched via URL.
 */
export async function attestReceiptInvoiceHandler(db:Firestore,request:AuthRequest,readDocument:ReadSourceDocument) {
  const {companyId,receiptId}=receiptInput(request.data);
  const raw=request.data as DocumentData;
  const actor=await requireCompanyRole(db,request.auth,companyId,roles as ("owner"|"admin"|"manager")[]);
  if(!safeId(raw.documentId))invalid("Invoice document ID is required.");
  const companyRef=db.collection("companies").doc(companyId),receiptRef=companyRef.collection("receipts").doc(receiptId),
    documentRef=companyRef.collection("supplier_documents").doc(raw.documentId);
  const rs=await receiptRef.get(),r=rs.data(),d=(await documentRef.get()).data();
  if(!r||!safeId(r.locationId)||!safeId(r.supplierId)||!["draft","posted"].includes(r.status))invalid("Receipt does not have valid supplier and location.");
  const locationId=String(r!.locationId);assertLocationAccess(actor,locationId);
  const grantRef=db.collection(GRANTS).doc(grantKey(companyId,locationId)),pricingRef=db.collection(PRICING_GRANTS).doc(grantKey(companyId,locationId));
  const [ag,pg]=await Promise.all([grantRef.get(),pricingRef.get()]);const pricing=pricingAllowed(pg.data(),companyId,locationId,actor.uid);
  if(!grantFor(ag.data(),companyId,locationId,actor.uid)&&!pricing)throw new HttpsError("permission-denied","No authorized accounting or pricing bridge for this location.");
  if(raw.linePrices!==undefined&&!pricing)throw new HttpsError("permission-denied","Explicit paid pricing grant is required.");
  if(!d||d.locationId!==locationId||!Array.isArray(r!.documentIds)||!r!.documentIds.includes(raw.documentId)||
     !scopedStoragePath(d.storagePath,companyId,locationId))invalid("Receipt must reference an original scoped Storage document (not a legacy URL).");
  const file=await readDocument({storagePath:d!.storagePath});
  const invoice=validateInvoice({documentId:raw.documentId,invoiceNumber:raw.invoiceNumber,invoiceDate:raw.invoiceDate,
    supplierName:raw.supplierName,originalFilename:raw.originalFilename,currency:raw.currency,
    netMinor:raw.netMinor,taxMinor:raw.taxMinor,grossMinor:raw.grossMinor,contentType:file.contentType,
    byteLength:file.bytes.length,sha256:createHash("sha256").update(file.bytes).digest("hex"),storageGeneration:file.generation});
  verifyDocument(file.bytes,invoice);
  const e:Evidence={sourceCompanyId:companyId,sourceLocationId:locationId,receiptId,supplierId:r!.supplierId,
    storagePath:d!.storagePath,invoice,attestedBy:actor.uid};
  const key=receiptKey(companyId,locationId,receiptId),eRef=db.collection(EVIDENCE).doc(key),fRef=db.collection(FACTS).doc(key);
  return db.runTransaction(async tx=>{
    const [rg,rd,gr,pr,ev,fs,ls]=await Promise.all([tx.get(receiptRef),tx.get(documentRef),tx.get(grantRef),tx.get(pricingRef),tx.get(eRef),tx.get(fRef),tx.get(receiptRef.collection('lines').where('active','==',true))]);
    const rr=rg.data(),dd=rd.data();
    const pricingNow=pricingAllowed(pr.data(),companyId,locationId,actor.uid);
    if(!grantFor(gr.data(),companyId,locationId,actor.uid)&&!pricingNow)throw new HttpsError("permission-denied","Integration was revoked.");
    if(raw.linePrices!==undefined&&!pricingNow)throw new HttpsError("permission-denied","Pricing grant was revoked.");
    if(!rr||rr.locationId!==locationId||rr.supplierId!==e.supplierId||!["draft","posted"].includes(rr.status)||!Array.isArray(rr.documentIds)||
       !rr.documentIds.includes(invoice.documentId)||!dd||dd.locationId!==locationId||dd.storagePath!==e.storagePath)invalid("Receipt or original document changed during verification.");
    if(rr.status==="posted"&&!fs.exists)invalid("Posted receipt has no trusted accounting facts. Manual review required.");
    const trustedLines:ReceiptLineFact[]=rr.status==='posted'?fs.data()!.facts.lines:collectReceiptFacts({companyId,receiptId,receipt:rr,actorUid:actor.uid,lines:ls.docs.map(x=>({id:x.id,data:x.data()}))}).lines;
    const prices=validatePriceAttestation(raw.linePrices,trustedLines,invoice);if(prices)e.linePrices=prices;
    // Native receipt drafts are reserved to an exact invoice intent. A direct
    // legacy callable must not poison its otherwise-valid original evidence.
    if(rr.nativeReceivingIntent) {
      const intent=(await tx.get(db.collection("nativeReceivingIntents").doc(String(rr.nativeReceivingIntent)))).data();
      if(!intent||intent.companyId!==companyId||intent.locationId!==locationId||intent.receiptId!==receiptId||
         intent.actorUid!==actor.uid||intent.requestHash!==rr.nativeReceivingHash||
         intent.attestationHash!==hashValue({invoice:{...invoice,storageGeneration:"1"},linePrices:prices??null}))
        invalid("Invoice does not match the reserved native receipt.");
    }
    const existing=ev.data();
    if(ev.exists&&!sameInvoice(existing,e))invalid("Original invoice evidence already exists with different content. Manual review required.");
    if(existing?.linePrices&&prices&&hashValue(existing.linePrices)!==hashValue(prices))invalid("Existing price attestation differs.");
    const newPrices=!!prices&&!existing?.linePrices;
    // Read the latest pointer before delayed historical price evidence writes.
    const currentItems=new Set<string>();
    const originalFacts=fs.data()?.facts as ReceiptFacts|undefined;
    if(rr.status==='posted'&&newPrices&&originalFacts){
      const ids=[...new Set(originalFacts.lines.map(l=>l.itemId))];
      const pointers=await Promise.all(ids.map(itemId=>tx.get(db.collection("paidInventoryCurrentPriceV1").doc(pointerId(originalFacts,itemId)))));
      for(let i=0;i<ids.length;i++){const pointer=pointers[i].data();if(pointer?.receiptId===receiptId&&pointer.sourceCompanyId===companyId&&pointer.sourceLocationId===locationId)currentItems.add(ids[i]);}
    }
    if(!ev.exists)tx.create(eRef,{...e,verifiedAt:FieldValue.serverTimestamp()});
    else if(newPrices)tx.update(eRef,{linePrices:prices,priceAttestedBy:actor.uid,priceAttestedAt:FieldValue.serverTimestamp()});
    if(rr.status==='posted'&&newPrices&&originalFacts)writePriceEvidence(db,tx,originalFacts,{invoice,prices:prices!},fs.data()!.createdAt,currentItems);
    return {receiptId,documentId:invoice.documentId,sha256:invoice.sha256,duplicate:ev.exists&&!newPrices};
  });
}
export async function queuePostedReceiptHandler(db:Firestore,request:AuthRequest) {
  const {companyId,receiptId}=receiptInput(request.data);
  const actor=await requireCompanyRole(db,request.auth,companyId,roles as ("owner"|"admin"|"manager")[]);
  const receiptRef=db.collection("companies").doc(companyId).collection("receipts").doc(receiptId);
  return db.runTransaction(async tx=>{
    const r=(await tx.get(receiptRef)).data();
    if(!r||r.status!=="posted"||!safeId(r.locationId))invalid("Only posted receipts can be queued.");
    const loc=String(r!.locationId);assertLocationAccess(actor,loc);
    const key=receiptKey(companyId,loc,receiptId),fRef=db.collection(FACTS).doc(key);
    const [gDoc,fDoc,eDoc]=await Promise.all([tx.get(db.collection(GRANTS).doc(grantKey(companyId,loc))),tx.get(fRef),tx.get(db.collection(EVIDENCE).doc(key))]);
    const g=grantFor(gDoc.data(),companyId,loc,actor.uid);
    if(!g)throw new HttpsError("permission-denied","Accounting integration is not active for this location.");
    const f=fDoc.data();if(!f||hashValue(f.facts)!==f.originalHash)invalid("Trusted receipt facts are missing.");
    const q=buildQueuedEvent(f!.facts,g!,eDoc.data());if(!q)invalid("Original invoice evidence required.");
    const oRef=db.collection(OUTBOX).doc(q!.event.eventId),existing=(await tx.get(oRef)).data();
    if(existing){if(existing.payloadHash!==hashValue(q!.event))invalid("Existing receipt event conflicts. Manual review required.");return {eventId:q!.event.eventId,status:existing.status,duplicate:true};}
    tx.create(oRef,outboxRow(q!));tx.update(fRef,{status:"queued",eventId:q!.event.eventId,queuedBy:actor.uid});
    return {eventId:q!.event.eventId,status:"pending",duplicate:false};
  });
}
/** Private delivery worker. Lease only limits duplicate transport; target idempotency is authoritative.
 * No payload or source file is logged. Grant rechecked before network I/O; no client scope.
 */
export async function dispatchReceiptAccounting(db:Firestore,eventId:string,deps:{readDocument:ReadSourceDocument;send:SendReceipt;now?:()=>number}) {
  if(!safeId(eventId))invalid("Invalid event identity.");
  const now=deps.now||Date.now,oRef=db.collection(OUTBOX).doc(eventId),token=randomUUID();
  const claimed=await db.runTransaction(async tx=>{
    const s=(await tx.get(oRef)).data();if(!s)invalid("Outbox event not found.");
    const event=validateReceiptEvent(s!.event);
    if(event.eventId!==eventId||hashValue(event)!==s!.payloadHash||!scopedStoragePath(s!.sourceStoragePath,event.sourceCompanyId,event.sourceLocationId))invalid("Outbox integrity check failed.");
    if(s!.status==="accepted")return null;
    if(s!.status==="sending"&&Number(s!.leaseUntilMs)>now())throw new HttpsError("aborted","Outbox delivery is already in progress.");
    const g=grantFor((await tx.get(db.collection(GRANTS).doc(grantKey(event.sourceCompanyId,event.sourceLocationId)))).data(),event.sourceCompanyId,event.sourceLocationId);
    if(!g||g.targetCompanyId!==event.targetCompanyId||g.targetLocationId!==event.targetLocationId)throw new HttpsError("permission-denied","Accounting integration was revoked or remapped.");
    tx.update(oRef,{status:"sending",leaseToken:token,leaseUntilMs:now()+120000,attempts:FieldValue.increment(1),lastAttemptAt:FieldValue.serverTimestamp()});
    return {event,storagePath:String(s!.sourceStoragePath),payloadHash:String(s!.payloadHash)};
  });
  if(!claimed)return {accepted:true,eventId,duplicate:true};
  try {
    const file=await deps.readDocument({storagePath:claimed.storagePath,generation:claimed.event.invoice.storageGeneration});
    if(file.contentType!==claimed.event.invoice.contentType||file.generation!==claimed.event.invoice.storageGeneration)invalid("Original document generation changed.");
    verifyDocument(file.bytes,claimed.event.invoice);
    // Re-check the active protected grant immediately before the cross-project call.
    const g=grantFor((await db.collection(GRANTS).doc(grantKey(claimed.event.sourceCompanyId,claimed.event.sourceLocationId)).get()).data(),claimed.event.sourceCompanyId,claimed.event.sourceLocationId);
    if(!g||g.targetCompanyId!==claimed.event.targetCompanyId||g.targetLocationId!==claimed.event.targetLocationId)throw new HttpsError("permission-denied","Accounting integration was revoked.");
    const ack=await deps.send(claimed.event,file.bytes);
    if(ack.accepted!==true||ack.eventId!==eventId||ack.payloadHash!==claimed.payloadHash||!safeId(ack.draftId))invalid("Target did not return the exact receipt.");
    await db.runTransaction(async tx=>{const s=(await tx.get(oRef)).data();if(s?.leaseToken!==token)throw new HttpsError("aborted","Outbox lease changed.");tx.update(oRef,{status:"accepted",targetDraftId:ack.draftId,acceptedAt:FieldValue.serverTimestamp(),leaseToken:FieldValue.delete(),leaseUntilMs:FieldValue.delete(),lastError:FieldValue.delete()});});
    return {accepted:true,eventId,duplicate:false,draftId:ack.draftId};
  }catch(e){
    await db.runTransaction(async tx=>{const s=(await tx.get(oRef)).data();if(s?.leaseToken===token)tx.update(oRef,{status:"pending",leaseToken:FieldValue.delete(),leaseUntilMs:FieldValue.delete(),lastError:"DELIVERY_NOT_CONFIRMED",updatedAt:FieldValue.serverTimestamp()});});
    throw e;
  }
}
