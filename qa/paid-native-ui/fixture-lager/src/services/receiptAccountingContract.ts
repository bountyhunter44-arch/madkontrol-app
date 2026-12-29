// Authoritative receipt bridge contract shared between Inventory and Accounting.
// Original invoice money is explicit minor units; line cost is source evidence only.
import { createHash } from "node:crypto";

export const SOURCE_PROJECT = "madkontrollen-inventory";
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
export const MIME_EXTENSIONS: Record<string,string> = {
  "application/pdf":"pdf", "image/png":"png", "image/jpeg":"jpg", "image/webp":"webp",
};
export type ReceiptLineFact = { lineId:string; itemId:string; quantity:number; unit:string; unitCost:number|null };
export type InvoiceFact = {
  documentId:string; invoiceNumber:string; invoiceDate:string; supplierName:string;
  originalFilename:string; currency:"DKK"; netMinor:number; taxMinor:number; grossMinor:number;
  contentType:string; byteLength:number; sha256:string; storageGeneration:string;
};
export type ReceiptEvent = {
  schemaVersion:1; sourceProject:typeof SOURCE_PROJECT; eventId:string;
  sourceCompanyId:string; sourceLocationId:string; targetCompanyId:string; targetLocationId:string;
  receiptId:string; supplierId:string; receivedAtMs:number|null; lines:ReceiptLineFact[]; invoice:InvoiceFact;
};

export function safeId(x:unknown): x is string { return typeof x==="string" && /^[A-Za-z0-9_-]{1,140}$/.test(x); }
function fail(): never { throw new Error("INVALID_LAGER_ACCOUNTING_CONTRACT"); }
function object(x:unknown,keys:string[]): Record<string,unknown> {
  if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).sort().join(",")!==keys.slice().sort().join(",")) fail();
  return x as Record<string,unknown>;
}
function validText(x:unknown,max:number): x is string {
  return typeof x==="string"&&x.trim()===x&&x.length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
}
function minor(x:unknown,min=0): x is number { return Number.isSafeInteger(x)&&Number(x)>=min&&Number(x)<=1e12; }
function isoDate(x:unknown): boolean {
  if(typeof x!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;
  const d=new Date(x+"T00:00:00Z");
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===x;
}
export function stableJson(x:unknown):string {
  if(Array.isArray(x))return "["+x.map(stableJson).join(",")+"]";
  if(x!==null&&typeof x==="object")return "{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+stableJson((x as Record<string,unknown>)[k])).join(",")+"}";
  const json=JSON.stringify(x);if(json===undefined)fail();return json;
}
export function hashValue(x:unknown):string { return createHash("sha256").update(stableJson(x)).digest("hex"); }
export const grantKey=(companyId:string,locationId:string):string=>"g_"+hashValue([companyId,locationId]);
export const receiptKey=(companyId:string,locationId:string,receiptId:string):string=>"r_"+hashValue([companyId,locationId,receiptId]);
export const eventIdentity=(p:Pick<ReceiptEvent,"sourceCompanyId"|"sourceLocationId"|"receiptId">,documentId:string):string=>"lager-"+hashValue([SOURCE_PROJECT,p.sourceCompanyId,p.sourceLocationId,p.receiptId,documentId]);
export function validateInvoice(raw:unknown):InvoiceFact {
  const x=object(raw,["documentId","invoiceNumber","invoiceDate","supplierName","originalFilename","currency","netMinor","taxMinor","grossMinor","contentType","byteLength","sha256","storageGeneration"]);
  if(!safeId(x.documentId)||!validText(x.invoiceNumber,100)||!validText(x.supplierName,200)||!validText(x.originalFilename,180)||/[\\\/]/.test(x.originalFilename)||!isoDate(x.invoiceDate)||x.currency!=="DKK"||!minor(x.netMinor,1)||!minor(x.taxMinor)||!minor(x.grossMinor,1)||Number(x.netMinor)+Number(x.taxMinor)!==x.grossMinor||typeof x.contentType!=="string"||!Object.hasOwn(MIME_EXTENSIONS,x.contentType)||!Number.isSafeInteger(x.byteLength)||Number(x.byteLength)<1||Number(x.byteLength)>MAX_DOCUMENT_BYTES||typeof x.sha256!=="string"||!/^[a-f0-9]{64}$/.test(x.sha256)||typeof x.storageGeneration!=="string"||!/^[1-9]\d{0,15}$/.test(x.storageGeneration)||!Number.isSafeInteger(Number(x.storageGeneration)))fail();
  return x as unknown as InvoiceFact;
}
export function validateReceiptEvent(raw:unknown):ReceiptEvent {
  const x=object(raw,["schemaVersion","sourceProject","eventId","sourceCompanyId","sourceLocationId","targetCompanyId","targetLocationId","receiptId","supplierId","receivedAtMs","lines","invoice"]);
  if(x.schemaVersion!==1||x.sourceProject!==SOURCE_PROJECT||![x.sourceCompanyId,x.sourceLocationId,x.targetCompanyId,x.targetLocationId,x.receiptId,x.supplierId].every(safeId)||(x.receivedAtMs!==null&&(!Number.isSafeInteger(x.receivedAtMs)||Number(x.receivedAtMs)<0))||!Array.isArray(x.lines)||x.lines.length<1||x.lines.length>100)fail();
  const ids=new Set<string>();
  for(const rawLine of x.lines){
    const l=object(rawLine,["lineId","itemId","quantity","unit","unitCost"]);
    if(!safeId(l.lineId)||ids.has(l.lineId)||!safeId(l.itemId)||typeof l.quantity!=="number"||!Number.isFinite(l.quantity)||l.quantity<=0||l.quantity>1e9||typeof l.unit!=="string"||!["pcs","kg","g","l","ml","box","case"].includes(l.unit)||(l.unitCost!==null&&(typeof l.unitCost!=="number"||!Number.isFinite(l.unitCost)||l.unitCost<0||l.unitCost>1e9)))fail();
    ids.add(l.lineId);
  }
  const invoice=validateInvoice(x.invoice);
  const event=x as unknown as ReceiptEvent;
  if(event.eventId!==eventIdentity(event,invoice.documentId)||Buffer.byteLength(stableJson(event))>100000)fail();
  return event;
}
export function buildReceiptEvent(input:Omit<ReceiptEvent,"schemaVersion"|"sourceProject"|"eventId">):ReceiptEvent {
  const base={...input,schemaVersion:1 as const,sourceProject:SOURCE_PROJECT,eventId:eventIdentity(input,input.invoice.documentId)};
  return validateReceiptEvent(base);
}
export function verifyDocument(bytes:Buffer,invoice:InvoiceFact):void {
  validateInvoice(invoice);
  if(!Buffer.isBuffer(bytes)||bytes.length!==invoice.byteLength||bytes.length>MAX_DOCUMENT_BYTES||createHash("sha256").update(bytes).digest("hex")!==invoice.sha256)fail();
  const mime=invoice.contentType;
  const valid=mime==="application/pdf"?bytes.subarray(0,5).toString()==="%PDF-":
    mime==="image/png"?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
    mime==="image/jpeg"?bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255:
    mime==="image/webp"?bytes.subarray(0,4).toString()==="RIFF"&&bytes.subarray(8,12).toString()==="WEBP":false;
  if(!valid)fail();
}
export function decodeDocumentBase64(input:unknown,invoice:InvoiceFact):Buffer {
  if(typeof input!=="string"||input.length>Math.ceil(MAX_DOCUMENT_BYTES/3)*4||!/^[A-Za-z0-9+/]*={0,2}$/.test(input)||input.length%4!==0)fail();
  const bytes=Buffer.from(input,"base64");
  if(bytes.toString("base64")!==input)fail();
  verifyDocument(bytes,invoice);return bytes;
}
