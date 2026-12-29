// Real provider transport. No credentials in source or browser. Unconfigured -> fail closed.
import { getStorage } from "firebase-admin/storage";
import { GoogleAuth } from "google-auth-library";
import { HttpsError } from "firebase-functions/v2/https";
import { MAX_DOCUMENT_BYTES, type ReceiptEvent } from "./receiptAccountingContract";
import type { ReadSourceDocument, SendReceipt } from "./receiptAccounting.service";

export const readScopedInvoiceDocument:ReadSourceDocument=async ({storagePath,generation})=>{
  const bucket=getStorage().bucket();
  const first=bucket.file(storagePath,generation?{generation}:undefined);
  const [metadata]=await first.getMetadata();
  const actual=String(metadata.generation||"");
  if(!/^[1-9]\d{0,15}$/.test(actual)||!Number.isSafeInteger(Number(actual))||
    (generation!==undefined&&actual!==generation)||Number(metadata.size)>MAX_DOCUMENT_BYTES||
    !Number.isSafeInteger(Number(metadata.size))||Number(metadata.size)<1)
    throw new HttpsError("failed-precondition","Original document generation or size is invalid.");
  const pinned=bucket.file(storagePath,{generation:actual});
  const [bytes]=await pinned.download();
  if(bytes.length!==Number(metadata.size))throw new HttpsError("failed-precondition","Original document size changed.");
  return {bytes,contentType:String(metadata.contentType||""),generation:actual};
};
export function ingestUrl():string|null {
  const raw=process.env.INVENTORY_ACCOUNTING_INGEST_URL;
  if(!raw)return null;
  try{const u=new URL(raw);if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash||
    !(/\.cloudfunctions\.net$/.test(u.hostname)||/\.run\.app$/.test(u.hostname)))return null;return u.href;}
  catch{return null;}
}
export const sendReceiptToAccounting:SendReceipt=async (event:ReceiptEvent,bytes:Buffer)=>{
  const url=ingestUrl();if(!url)throw new HttpsError("failed-precondition","Accounting delivery is not configured.");
  const client=await new GoogleAuth().getIdTokenClient(url);
  const headers=await client.getRequestHeaders(url) as unknown as {get?:(k:string)=>string|null;Authorization?:string;authorization?:string};
  const bearer=typeof headers.get==="function"?headers.get("authorization"):headers.Authorization||headers.authorization;
  if(!bearer||!bearer.startsWith("Bearer "))throw new HttpsError("unauthenticated","Service identity unavailable.");
  const response=await fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(60000),
    headers:{"Content-Type":"application/json","Authorization":bearer,"X-Serverless-Authorization":bearer},
    body:JSON.stringify({event,documentBase64:bytes.toString("base64")})});
  if(!response.ok)throw new HttpsError(response.status===403?"permission-denied":"unavailable","Accounting did not accept the event.");
  const ack=await response.json() as {accepted:boolean;eventId:string;payloadHash:string;draftId:string};
  return ack;
};
