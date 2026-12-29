import type { Firestore } from "firebase-admin/firestore";
import { FieldPath } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { createHash } from "node:crypto";
import { inventoryDocumentId } from "./inventoryMovement.service";
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const id=(v:unknown)=>{if(typeof v!=="string"||!/^[A-Za-z0-9_-]{1,160}$/.test(v))throw new HttpsError("invalid-argument","Invalid inventory projection identity");return v;};
type Consumer="opskrifter"|"menuplaner"|"kalkulation";type Unit="pcs"|"g"|"ml";
const consumerIds:Consumer[]=["opskrifter","menuplaner","kalkulation"];
const validInt=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0;
export const readGrantId=(companyId:string,consumer:Consumer)=>hash(["madkontrollen",companyId,consumer]);
export const currentPriceId=(companyId:string,locationId:string,itemId:string)=>hash([companyId,locationId,itemId]);
export interface PriceEvidence {kind:"latest_attested_purchase_net";currency:"DKK";netMinor:number;quantityBase:number;unit:Unit;receiptId:string;lineIds:string[];postedAt:string;proofIds:string[]}
export interface InventoryProjection { companyId:string;locationId:string;consumer:Consumer;items:{itemId:string;name:string;unit:Unit|null;availableBase:number|null;quantityOnHandBase:number|null;price:PriceEvidence|null;priceStatus:"verified_purchase"|"requires_price_attestation"|"unsupported_unit"|"inventory_unverified"}[] }
function validPointer(scope:{companyId:string;locationId:string;itemId:string},p:Record<string,unknown>|undefined):p is Record<string,unknown>&{proofIds:string[];receiptId:string}{
  if(!p||p.status!=="verified_invoice_attestation"||p.sourceCompanyId!==scope.companyId||p.sourceLocationId!==scope.locationId||p.itemId!==scope.itemId||typeof p.receiptId!=="string"||!/^[A-Za-z0-9_-]{1,160}$/.test(p.receiptId)||!Array.isArray(p.proofIds)||!p.proofIds.length||p.proofIds.length>80||p.proofIds.some((x,i)=>typeof x!=="string"||!/^[A-Za-z0-9_-]{1,160}$/.test(x)||(i>0&&p.proofIds instanceof Array&&p.proofIds[i-1]>=x)))return false;
  return true;
}
function milliseconds(v:unknown):number|null{
  const x=v as {toMillis?:()=>number}|undefined;
  if(!x||typeof x.toMillis!=="function")return null;
  const n=x.toMillis();return Number.isSafeInteger(n)&&n>0?n:null;
}
function validPrice(scope:{companyId:string;locationId:string;itemId:string},unit:Unit,docs:(Record<string,unknown>|undefined)[],pointer:Record<string,unknown>|undefined):PriceEvidence|null{
  // Only immutable protected invoice attestation from actual native posted receipt; legacy raw unitCost has unknown currency/VAT basis.
  if(!validPointer(scope,pointer)||docs.length!==pointer.proofIds.length)return null;
  const at=milliseconds(pointer.postedAt);if(at===null)return null;
  let netMinor=0,quantityBase=0;const lineIds:string[]=[];
  for(const doc of docs){
    if(!doc||doc.status!=="verified_invoice_attestation"||doc.sourceCompanyId!==scope.companyId||doc.sourceLocationId!==scope.locationId||doc.itemId!==scope.itemId||doc.receiptId!==pointer.receiptId||doc.currency!=="DKK"||doc.baseUnit!==unit||!validInt(doc.netMinor)||!validInt(doc.quantityBase)||doc.quantityBase<=0||typeof doc.lineId!=="string"||typeof doc.sourceDocumentId!=="string"||typeof doc.sourceFileSha256!=="string"||!/^[a-f0-9]{64}$/.test(doc.sourceFileSha256)||milliseconds(doc.postedAt)!==at||typeof doc.postedBy!=="string"||!doc.postedBy)return null;
    try{id(doc.lineId);id(doc.sourceDocumentId)}catch{return null}
    if(lineIds.includes(doc.lineId))return null;
    lineIds.push(doc.lineId);netMinor+=doc.netMinor;quantityBase+=doc.quantityBase;
    if(!Number.isSafeInteger(netMinor)||!Number.isSafeInteger(quantityBase))return null;
  }
  return {kind:"latest_attested_purchase_net",currency:"DKK",netMinor,quantityBase,unit,receiptId:pointer.receiptId,lineIds,postedAt:new Date(at).toISOString(),proofIds:pointer.proofIds};
}
const base=(native:unknown):{unit:Unit;factor:number}|null=>native==="kg"?{unit:"g",factor:1000}:native==="l"?{unit:"ml",factor:1000}:["pcs","g","ml"].includes(String(native))?{unit:native as Unit,factor:1}:null;
function qty(n:unknown,k:number):number|null{
  if(typeof n!=="number"||!Number.isFinite(n)||n<0)return null;
  const x=n*k,r=Math.round(x);return Number.isSafeInteger(r)&&Math.abs(x-r)<=1e-6?r:null;
}
export async function getPaidInventoryCostProjection(db:Firestore,ctx:{sourceProject:string;serviceAccount:string},payload:unknown):Promise<InventoryProjection>{
  if(ctx.sourceProject!=="madkontrollen"||!ctx.serviceAccount)throw new HttpsError("permission-denied","Invalid inventory consumer identity");
  if(!payload||typeof payload!=="object"||Array.isArray(payload))throw new HttpsError("invalid-argument","Invalid inventory projection request");
  const p=payload as Record<string,unknown>;
  if(Object.keys(p).length!==4||!["companyId","locationId","consumer","itemIds"].every(k=>Object.prototype.hasOwnProperty.call(p,k))||!consumerIds.includes(p.consumer as Consumer)||!Array.isArray(p.itemIds)||p.itemIds.length<1||p.itemIds.length>100)throw new HttpsError("invalid-argument","Invalid inventory projection request");
  const companyId=id(p.companyId),locationId=id(p.locationId),consumer=p.consumer as Consumer,itemIds=p.itemIds.map(id);
  if(new Set(itemIds).size!==itemIds.length)throw new HttpsError("invalid-argument","Duplicate item identity");
  const co=db.collection("companies").doc(companyId);
  const grantRef=db.collection("paidInventoryReadGrantsV1").doc(readGrantId(companyId,consumer)),loc=co.collection("locations").doc(locationId);
  const itemRefs=itemIds.map(i=>co.collection("items").doc(i)),stockRefs=itemIds.map(i=>co.collection("inventory").doc(inventoryDocumentId(locationId,i))),ptrs=itemIds.map(i=>db.collection("paidInventoryCurrentPriceV1").doc(currentPriceId(companyId,locationId,i)));
  return db.runTransaction(async tx=>{
    const docs=await tx.getAll(grantRef,loc,...itemRefs,...stockRefs,...ptrs),n=itemIds.length,g=docs[0].data();
    if(!g||g.status!=="active"||g.paid!==true||g.companyId!==companyId||g.consumer!==consumer||g.sourceProject!==ctx.sourceProject||g.serviceAccount!==ctx.serviceAccount||!Array.isArray(g.allowedLocations)||!g.allowedLocations.includes(locationId)||!docs[1].exists||docs[1].data()?.active===false)throw new HttpsError("permission-denied","Paid inventory projection not active for this exact location and consumer");
    const pointers=docs.slice(2+2*n).map(d=>d.data());
    const refs=pointers.flatMap((ptr,i)=>validPointer({companyId,locationId,itemId:itemIds[i]},ptr)?ptr.proofIds.map(proofId=>({i,ref:db.collection("paidInventoryPriceEvidenceV1").doc(proofId)})):[]);
    if(refs.length>200)throw new HttpsError("failed-precondition","Too many invoice proof records for one projection; request fewer items");
    const priceDocs=refs.length?await tx.getAll(...refs.map(x=>x.ref)):[],byIndex=new Map<number,(Record<string,unknown>|undefined)[]>();
    refs.forEach((v,i)=>{const a=byIndex.get(v.i)??[];a.push(priceDocs[i].data());byIndex.set(v.i,a)});
    const items=itemIds.map((itemId,i)=>{
      const item=docs[2+i].data(),inv=docs[2+n+i].data();
      if(!item||item.active!==true)throw new HttpsError("not-found","Requested inventory item is unavailable");
      const b=base(item.unit),name=typeof item.name==="string"?item.name:itemId;
      if(!b)return {itemId,name,unit:null,availableBase:null,quantityOnHandBase:null,price:null,priceStatus:"unsupported_unit" as const};
      const q=inv&&inv.locationId===locationId&&inv.itemId===itemId?qty(inv.quantityOnHand,b.factor):null;
      const r=inv?qty(inv.reservedQuantity??0,b.factor):null;
      const ok=q!==null&&r!==null&&r<=q,price=validPrice({companyId,locationId,itemId},b.unit,byIndex.get(i)??[],pointers[i]);
      return {itemId,name,unit:b.unit,availableBase:ok?q!-r!:null,quantityOnHandBase:ok?q:null,price,priceStatus:!ok?"inventory_unverified" as const:price?"verified_purchase" as const:"requires_price_attestation" as const};
    });
    return {companyId,locationId,consumer,items};
  });
}

/** Protected scope catalog: actual location inventory IDs only; no global or cross-tenant browser list. */
export async function listPaidInventoryCatalog(db:Firestore,ctx:{sourceProject:string;serviceAccount:string},payload:unknown){
  if(ctx.sourceProject!=="madkontrollen"||!ctx.serviceAccount)throw new HttpsError("permission-denied","Invalid inventory consumer identity");
  if(!payload||typeof payload!=="object"||Array.isArray(payload))throw new HttpsError("invalid-argument","Invalid catalog request");
  const p=payload as Record<string,unknown>;
  if(Object.keys(p).sort().join(",")!=="companyId,consumer,cursor,locationId,mode"||p.mode!=="catalog"||!consumerIds.includes(p.consumer as Consumer)||p.cursor!==null&&(typeof p.cursor!=="string"||!/^[A-Za-z0-9_-]{1,321}$/.test(p.cursor)))throw new HttpsError("invalid-argument","Invalid catalog request");
  const companyId=id(p.companyId),locationId=id(p.locationId),consumer=p.consumer as Consumer,co=db.collection("companies").doc(companyId);
  const grantRef=db.collection("paidInventoryReadGrantsV1").doc(readGrantId(companyId,consumer));
  return db.runTransaction(async tx=>{
    const [grant,loc]=await tx.getAll(grantRef,co.collection("locations").doc(locationId));const g=grant.data();
    if(!g||g.status!=="active"||g.paid!==true||g.companyId!==companyId||g.consumer!==consumer||g.sourceProject!==ctx.sourceProject||g.serviceAccount!==ctx.serviceAccount||!Array.isArray(g.allowedLocations)||!g.allowedLocations.includes(locationId)||!loc.exists||loc.data()?.active===false)throw new HttpsError("permission-denied","Paid inventory catalog not active for this exact location and consumer");
    let q=co.collection("inventory").where("locationId","==",locationId).orderBy(FieldPath.documentId()).limit(101);if(p.cursor!==null)q=q.startAfter(p.cursor);
    const snap=await tx.get(q),page=snap.docs.slice(0,100);
    const valid=page.filter(d=>{const x=d.data();return typeof x.itemId==="string"&&/^[A-Za-z0-9_-]{1,160}$/.test(x.itemId)&&d.id===inventoryDocumentId(locationId,x.itemId)&&x.locationId===locationId;});
    const items=valid.length?await tx.getAll(...valid.map(d=>co.collection("items").doc(d.data().itemId))):[];
    return {companyId,locationId,consumer,items:items.flatMap((d,i)=>{const x=d.data(),b=base(x?.unit);if(!x||x.active!==true||!b)return [];const st=valid[i].data(),on=qty(st.quantityOnHand,b.factor),reserved=qty(st.reservedQuantity??0,b.factor);return [{itemId:d.id,name:typeof x.name==="string"?x.name:d.id,unit:b.unit,availableBase:on!==null&&reserved!==null&&reserved<=on?on-reserved:null}]}),nextCursor:snap.docs.length>100?page.at(-1)?.id??null:null};
  });
}
