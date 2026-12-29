import type { Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { createHash } from "node:crypto";
import type { InventoryMovementInput, InventoryUnit } from "../schemas/inventory.schema";
import { inventoryDocumentId, readInventorySnapshot, writeInventoryMovementInTransaction } from "./inventoryMovement.service";
import { writeAuditLogInTransaction } from "./auditLog.service";

const hash=(v:string)=>createHash("sha256").update(v,"utf8").digest("hex");
function canonical(v:unknown):string {
  if(v===null||typeof v!=="object")return JSON.stringify(v);
  if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";
  const o=v as Record<string,unknown>;return "{"+Object.keys(o).sort().map(k=>JSON.stringify(k)+":"+canonical(o[k])).join(",")+"}";
}
const fail=(code:"invalid-argument"|"permission-denied"|"failed-precondition"|"already-exists",message:string):never=>{throw new HttpsError(code,message)};
const obj=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=="object"||Array.isArray(v))return fail("invalid-argument","Invalid POS consumption payload");return v as Record<string,unknown>};
const id=(v:unknown):string=>{if(typeof v!=="string"||!/^[A-Za-z0-9_-]{1,160}$/.test(v))return fail("invalid-argument","Invalid source identity");return v};
const exact=(o:Record<string,unknown>,keys:string[])=>{if(Object.keys(o).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(o,k)))fail("invalid-argument","Unexpected or missing POS consumption fields")};
const safeQuantity=(v:unknown):number=>{if(typeof v!=="number"||!Number.isSafeInteger(v)||v<=0||v>1000000000)return fail("invalid-argument","Invalid base quantity");return v};
export function posReadyEventId(companyId:string,locationId:string,queueEntryId:string):string{return "pos-ready-v1-"+hash(JSON.stringify([companyId,locationId,queueEntryId]));}
export function posInventoryGrantId(companyId:string):string{return hash(JSON.stringify(["madkontrollen-pos",companyId]));}
type BaseUnit="g"|"ml"|"pcs";
interface Line { itemId:string;quantityBase:number;unit:BaseUnit }
interface Binding { productId:string;recipeId:string;recipeRevision:string;quantity:number }
function compareBinding(a:Binding,b:Binding):number{for(const k of ["productId","recipeId","recipeRevision"] as const){if(a[k]<b[k])return -1;if(a[k]>b[k])return 1;}return 0;}
interface Event {schemaVersion:1;sourceSystem:"madkontrollen-pos";companyId:string;locationId:string;eventId:string;queueEntryId:string;saleId:string;readyAt:string;lines:Line[];bindings:Binding[]}
export function parsePosConsumption(v:unknown):Event{
  const o=obj(v);exact(o,["schemaVersion","sourceSystem","companyId","locationId","eventId","queueEntryId","saleId","readyAt","lines","bindings"]);
  if(o.schemaVersion!==1||o.sourceSystem!=="madkontrollen-pos")return fail("invalid-argument","Unsupported POS consumption contract");
  const companyId=id(o.companyId),locationId=id(o.locationId),queueEntryId=id(o.queueEntryId),saleId=id(o.saleId),eventId=id(o.eventId);
  if(eventId!==posReadyEventId(companyId,locationId,queueEntryId))return fail("invalid-argument","Incorrect event identity");
  if(typeof o.readyAt!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(o.readyAt)||!Number.isFinite(Date.parse(o.readyAt))||new Date(o.readyAt).toISOString()!==o.readyAt)return fail("invalid-argument","Invalid immutable ready timestamp");
  if(!Array.isArray(o.lines)||!o.lines.length||o.lines.length>80||!Array.isArray(o.bindings)||!o.bindings.length||o.bindings.length>80)return fail("invalid-argument","Invalid consumption line count");
  const lines=o.lines.map(v=>{const x=obj(v);exact(x,["itemId","quantityBase","unit"]);if(!["g","ml","pcs"].includes(String(x.unit)))return fail("invalid-argument","Invalid base unit");return {itemId:id(x.itemId),quantityBase:safeQuantity(x.quantityBase),unit:x.unit as BaseUnit}});
  const bindings=o.bindings.map(v=>{const x=obj(v);exact(x,["productId","recipeId","recipeRevision","quantity"]);return {productId:id(x.productId),recipeId:id(x.recipeId),recipeRevision:id(x.recipeRevision),quantity:safeQuantity(x.quantity)}});
  if(lines.some((line,i)=>i>0&&lines[i-1].itemId>=line.itemId)||bindings.some((b,i)=>i>0&&compareBinding(bindings[i-1],b)>=0))return fail("invalid-argument","Lines and recipe bindings must be sorted and unique");
  return {schemaVersion:1,sourceSystem:"madkontrollen-pos",companyId,locationId,eventId,queueEntryId,saleId,readyAt:o.readyAt,lines,bindings};
}
function factor(unit:unknown,base:BaseUnit):number{
  if(unit===base)return 1;if((unit==="kg"&&base==="g")||(unit==="l"&&base==="ml"))return 1000;
  return fail("failed-precondition","Inventory item unit does not match approved recipe base unit");
}
function exactBase(quantity:unknown,k:number):number{
  if(typeof quantity!=="number"||!Number.isFinite(quantity)||quantity<0)return fail("failed-precondition","Inventory quantity invalid");
  const scaled=quantity*k,rounded=Math.round(scaled);
  if(!Number.isSafeInteger(rounded)||Math.abs(scaled-rounded)>0.000001)return fail("failed-precondition","Inventory quantity cannot be represented in base units");return rounded;
}
export interface PosReceipt {accepted:true;status:"applied";eventId:string;payloadHash:string;movementIds:string[];duplicate:boolean}
export async function ingestPosKitchenConsumption(db:Firestore,ctx:{sourceProject:string;serviceAccount:string},payload:unknown):Promise<PosReceipt>{
  const event=parsePosConsumption(payload);if(ctx.sourceProject!=="madkontrollen-pos"||typeof ctx.serviceAccount!=="string"||!ctx.serviceAccount)fail("permission-denied","Invalid POS service identity");
  const {companyId,locationId,eventId,lines}=event,payloadHash=hash(canonical(event));
  // These top-level collections are default-denied in existing Lager rules; never place service grants under its broad company-member wildcard.
  const grantRef=db.collection("paidPosInventoryGrantsV1").doc(posInventoryGrantId(companyId));
  const receiptRef=db.collection("paidPosInventoryReceiptsV1").doc(eventId);
  const company=db.collection("companies").doc(companyId);
  const locationRef=company.collection("locations").doc(locationId);
  const items=lines.map(l=>company.collection("items").doc(l.itemId));
  const stock=lines.map(l=>company.collection("inventory").doc(inventoryDocumentId(locationId,l.itemId)));
  const movementIds=lines.map(l=>"pos-consumption-v1-"+hash(JSON.stringify([eventId,l.itemId])));
  const movementRefs=movementIds.map(m=>company.collection("inventoryMovements").doc(m));
  return db.runTransaction(async tx=>{
    const docs=await tx.getAll(grantRef,receiptRef,locationRef,...items,...stock,...movementRefs);
    const grant=docs[0].data();
    if(!grant||grant.status!=="active"||grant.paid!==true||grant.companyId!==companyId||grant.sourceProject!==ctx.sourceProject||grant.serviceAccount!==ctx.serviceAccount||!Array.isArray(grant.allowedLocations)||!grant.allowedLocations.includes(locationId)||!docs[2].exists||docs[2].data()?.active===false)fail("permission-denied","Paid POS inventory integration not active for this exact location");
    const ready=(duplicate:boolean):PosReceipt=>({accepted:true,status:"applied",eventId,payloadHash,movementIds,duplicate});
    const receipt=docs[1].data();
    if(receipt){
      if(receipt.status!=="applied"||receipt.companyId!==companyId||receipt.locationId!==locationId||receipt.eventId!==eventId||receipt.payloadHash!==payloadHash||canonical(receipt.movementIds)!==canonical(movementIds))fail("already-exists","Conflicting immutable POS inventory receipt");
      // A receipt cannot claim success when a source movement was removed or altered.
      for(let i=0;i<lines.length;i++){
        const d=docs[3+2*lines.length+i].data();const l=lines[i];const proof=d?.posConsumptionProof;
        if(!d||d.locationId!==locationId||d.itemId!==l.itemId||d.sourceId!==eventId||d.type!=="productionConsumption"||d.sourceType!=="posKitchen"||proof?.payloadHash!==payloadHash||proof?.quantityBase!==l.quantityBase||proof?.unit!==l.unit||exactBase(-d.quantityDelta,factor(d.unit,l.unit))!==l.quantityBase)fail("failed-precondition","Previously recorded inventory movement cannot be verified");
      }
      return ready(true);
    }
    const prepared=lines.map((l,i)=>{
      const item=docs[3+i].data(),inv=docs[3+lines.length+i].data();
      if(!item||item.active!==true||!inv||inv.locationId!==locationId||inv.itemId!==l.itemId||docs[3+2*lines.length+i].exists)return fail("failed-precondition","Item, inventory or immutable movement identity invalid");
      const k=factor(item.unit,l.unit),before=exactBase(inv.quantityOnHand,k),reserved=exactBase(inv.reservedQuantity??0,k);
      if(before-l.quantityBase<reserved)return fail("failed-precondition","Insufficient available inventory");
      const input:InventoryMovementInput={companyId,locationId,itemId:l.itemId,type:"productionConsumption",sourceType:"posKitchen",sourceId:eventId,unit:item.unit as InventoryUnit,quantityDelta:-(l.quantityBase/k),createdBy:ctx.serviceAccount,reason:"POS kitchen ready"};
      const snapshot=readInventorySnapshot(input,inv);snapshot.quantityOnHand=before/k;snapshot.reservedQuantity=reserved/k;
      return {input,snapshot,before,k,after:(before-l.quantityBase)/k,line:l,i};
    });
    // All reads complete before any write. Actual native Lager movement helper handles inventory and before/after fields.
    for(const p of prepared){
      writeInventoryMovementInTransaction(db,tx,p.input,p.snapshot,movementIds[p.i]);
      // Keep native quantities exact at the approved integer base precision; proof is immutable server-only receipt provenance.
      tx.set(stock[p.i],{quantityOnHand:p.after},{merge:true});
      tx.set(movementRefs[p.i],{quantityAfter:p.after,posConsumptionProof:{payloadHash,eventId,quantityBase:p.line.quantityBase,unit:p.line.unit,queueEntryId:event.queueEntryId,saleId:event.saleId}},{merge:true});
    }
    tx.create(receiptRef,{status:"applied",...event,payloadHash,movementIds,serviceAccount:ctx.serviceAccount,appliedAt:FieldValue.serverTimestamp()});
    writeAuditLogInTransaction(db,tx,{companyId,actorUid:ctx.serviceAccount,action:"inventory.posKitchenConsumption",entityType:"inventoryMovement",entityId:eventId,metadata:{locationId,payloadHash,queueEntryId:event.queueEntryId,saleId:event.saleId,movementIds}});
    return ready(false);
  });
}
