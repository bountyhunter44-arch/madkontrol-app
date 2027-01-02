// Pure POS demo events; the shared gateway owns scope authentication, transaction, event digest and idempotency.
// No production calls, fiscal records, external booking, real refunds or hardware.
'use strict';
const {createHash}=require('node:crypto');
const MAX=1e9;
const err=(message,code="invalid-argument")=>{const e=new Error(message);e.code=code;throw e;};
const check=(x,message,code)=>{if(!x)err(message,code);};
const id=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,140}$/.test(x);
const text=(x,max=100)=>typeof x==="string"&&x.trim()===x&&x.length>0&&x.length<=max;
const int=(x,min=0,max=MAX)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const exact=(x,keys)=>check(x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).sort().join(",")===keys.slice().sort().join(","),"Unexpected POS event fields");
const find=(rows,key)=>{check(id(key),"Invalid POS entity ID");const row=rows.find(x=>x.id===key);check(row,"POS entity not found","not-found");return row;};
const list=(s,key)=>{if(!Array.isArray(s[key]))s[key]=[];return s[key];};
const fresh=(rows,key)=>{check(id(key)&&!rows.some(x=>x.id===key),"POS ID already exists","already-exists");};
const sum=arr=>{const amount=arr.reduce((a,b)=>a+b,0);check(int(amount),"POS amount out of range");return amount;};
const proportional=(amount,n,d)=>{check(int(amount)&&int(n)&&int(d,1)&&n<=d,"Invalid proportional amount");return Number((BigInt(amount)*BigInt(n)*2n+BigInt(d))/(2n*BigInt(d)));};
// Canonical 25% Danish VAT, integer DKK minor units, deterministic allocation.
function salePricing(lines,discountPercent=0){
  check(Array.isArray(lines)&&lines.length>0&&lines.length<=30&&int(discountPercent,0,100),"Invalid POS pricing input");
  const raw=lines.map(l=>{check(int(l.quantity,1,100)&&int(l.unitPriceMinor),"Invalid POS line price");return sum([l.quantity*l.unitPriceMinor]);});
  const subtotalMinor=sum(raw),grossMinor=proportional(subtotalMinor,100-discountPercent,100),netMinor=proportional(grossMinor,4,5),taxMinor=grossMinor-netMinor;
  let previousRaw=0,previousGross=0,previousNet=0;
  const priced=lines.map((l,i)=>{const cumulativeRaw=previousRaw+raw[i];const cumulativeGross=subtotalMinor?proportional(grossMinor,cumulativeRaw,subtotalMinor):0;const cumulativeNet=grossMinor?proportional(netMinor,cumulativeGross,grossMinor):0;
    previousRaw=cumulativeRaw;const lineGrossMinor=cumulativeGross-previousGross,lineNetMinor=cumulativeNet-previousNet;previousGross=cumulativeGross;previousNet=cumulativeNet;
    return {...l,lineGrossMinor,lineNetMinor,lineTaxMinor:lineGrossMinor-lineNetMinor};
  });
  return {lines:priced,subtotalMinor,discountPercent,discountMinor:subtotalMinor-grossMinor,grossMinor,netMinor,taxMinor};
}
function ledger(s,row){
 const debits=sum(row.lines.map(l=>l.debitMinor)),credits=sum(row.lines.map(l=>l.creditMinor));check(debits===credits,"Unbalanced POS demo ledger");
 fresh(s.ledger,row.id);s.ledger.push(row);
}
function saleQuantities(lines){check(Array.isArray(lines)&&lines.length>0&&lines.length<=30&&new Set(lines.map(l=>l.productId)).size===lines.length,"Invalid or duplicate POS lines");for(const l of lines){exact(l,["productId","quantity"]);check(id(l.productId)&&int(l.quantity,1,100),"Invalid POS quantity");}}
function dateValue(date,time){check(typeof date==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&typeof time==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time),"Invalid reservation date/time");
 const iso=date+"T"+time+":00Z",value=Date.parse(iso);check(Number.isFinite(value)&&new Date(value).toISOString().slice(0,16)===iso.slice(0,16),"Invalid reservation date");return value/60000;
}
function applyPosExtension(s,event,stamp){
 const p=event.payload;
 switch(event.type){
 case "pos.queue.progress":{
   exact(p,["orderId","status"]);const o=find(s.orders,p.orderId);
   if(p.status==="preparing")check(o.status==="queued"&&(o.queueStatus??"waiting")==="waiting","Invalid queue transition","failed-precondition");
   else if(p.status==="collected")check(o.status==="completed"&&(o.queueStatus??"ready")==="ready","Invalid queue transition","failed-precondition");
   else err("Invalid queue status");
   o.queueStatus=p.status;o.queueStatusEventId=event.eventId;o.queueStatusAtMs=stamp.atMs;return o.id;
 }
 case "pos.product.saved":{
   exact(p,["productId","name","priceMinor","recipeId","category","active"]);
   check(id(p.productId)&&text(p.name)&&int(p.priceMinor)&&text(p.category,60)&&typeof p.active==="boolean","Invalid POS product");
   find(s.recipes,p.recipeId);
   const existing=s.products.find(x=>x.id===p.productId),row={id:p.productId,name:p.name,priceMinor:p.priceMinor,recipeId:p.recipeId,category:p.category,active:p.active,...stamp};
   if(existing)Object.assign(existing,row);else s.products.push(row);return p.productId;
 }
 case "pos.category.saved":{
   exact(p,["categoryId","name","active"]);check(id(p.categoryId)&&text(p.name,60)&&typeof p.active==="boolean","Invalid POS category");
   const rows=list(s,"categories"),old=rows.find(x=>x.id===p.categoryId);
   check(!rows.some(x=>x.id!==p.categoryId&&x.name.toLowerCase()===p.name.toLowerCase()),"POS category already exists","already-exists");
   const row={id:p.categoryId,name:p.name,active:p.active,...stamp};
   if(old){for(const pr of s.products)if(pr.category===old.name)pr.category=p.name;Object.assign(old,row);}else rows.push(row);
   return p.categoryId;
 }
 case "pos.cart.parked":{
   exact(p,["cartId","lines","discountPercent"]);saleQuantities(p.lines);check(int(p.discountPercent,0,100),"Invalid POS discount");
   for(const l of p.lines)check(find(s.products,l.productId).active!==false,"Inactive POS product","failed-precondition");
   const rows=list(s,"parkedCarts");fresh(rows,p.cartId);rows.push({id:p.cartId,lines:p.lines,discountPercent:p.discountPercent,status:"parked",...stamp});return p.cartId;
 }
 case "pos.cart.removed":{
   exact(p,["cartId"]);const row=find(list(s,"parkedCarts"),p.cartId);check(row.status==="parked","POS cart already resumed","failed-precondition");row.status="removed";row.removedEventId=event.eventId;row.removedAtMs=stamp.atMs;return p.cartId;
 }
 case "pos.sale.refunded":{
   exact(p,["refundId","saleId","lines","reason"]);saleQuantities(p.lines);check(text(p.reason,120),"Invalid POS refund reason");
   const sale=find(s.sales,p.saleId),rows=list(s,"refunds");fresh(rows,p.refundId);
   const pricing=salePricing(sale.lines,sale.discountPercent||0);
   check(pricing.grossMinor===sale.grossMinor&&pricing.netMinor===sale.netMinor&&pricing.taxMinor===sale.taxMinor,"Original POS sale totals are inconsistent","failed-precondition");
   const refundLines=p.lines.map(l=>{
     const sold=pricing.lines.find(x=>x.productId===l.productId);check(sold,"Product not on original sale","not-found");
     const previous=rows.filter(r=>r.saleId===p.saleId).flatMap(r=>r.lines).filter(x=>x.productId===l.productId).reduce((a,x)=>a+x.quantity,0);
     const after=previous+l.quantity;check(after<=sold.quantity,"Refund exceeds original sale","failed-precondition");
     const grossBefore=proportional(sold.lineGrossMinor,previous,sold.quantity),grossAfter=proportional(sold.lineGrossMinor,after,sold.quantity);
     const taxBefore=sold.lineGrossMinor?proportional(sold.lineTaxMinor,grossBefore,sold.lineGrossMinor):0,taxAfter=sold.lineGrossMinor?proportional(sold.lineTaxMinor,grossAfter,sold.lineGrossMinor):0;
     const grossMinor=grossAfter-grossBefore,taxMinor=taxAfter-taxBefore;
     check(int(grossMinor)&&int(taxMinor,0,grossMinor),"Invalid POS refund allocation");
     return {productId:l.productId,name:sold.name,quantity:l.quantity,grossMinor,netMinor:grossMinor-taxMinor,taxMinor};
   });
   const grossMinor=sum(refundLines.map(l=>l.grossMinor)),netMinor=sum(refundLines.map(l=>l.netMinor)),taxMinor=sum(refundLines.map(l=>l.taxMinor));
   const order=find(s.orders,sale.orderId);
   // No reverse stock movements. Before preparation, reduce only remaining queued items.
   // After preparation, refund is financial only; wasted/returned stock requires a distinct event.
   if(order.status==="queued"){
     for(const l of refundLines){const q=order.lines.find(x=>x.productId===l.productId);check(q&&q.quantity>=l.quantity,"Queued order does not match refund","failed-precondition");q.quantity-=l.quantity;}
     order.lines=order.lines.filter(x=>x.quantity>0);
     if(!order.lines.length){order.status="cancelled";order.cancelledAtMs=stamp.atMs;order.cancelledEventId=event.eventId;}
   }
   const record={id:p.refundId,saleId:p.saleId,reason:p.reason,lines:refundLines,grossMinor,netMinor,taxMinor,status:"demo-refunded",...stamp};rows.push(record);
   ledger(s,{id:"refund_"+p.refundId,sourceType:"pos.sale.refunded",sourceId:p.refundId,status:"demo-draft",...stamp,lines:[{account:"1000",debitMinor:netMinor,creditMinor:0},{account:"64000",debitMinor:taxMinor,creditMinor:0},{account:"55040",debitMinor:0,creditMinor:grossMinor}]});
   return p.refundId;
 }
 case "pos.table.saved":{
   exact(p,["tableId","number","seats"]);check(id(p.tableId)&&int(p.number,1,9999)&&int(p.seats,1,100),"Invalid POS table");
   const rows=list(s,"tables"),old=rows.find(x=>x.id===p.tableId);
   check(!rows.some(x=>x.id!==p.tableId&&x.number===p.number),"POS table number already exists","already-exists");
   check(!list(s,"reservations").some(r=>r.tableId===p.tableId&&["booked","arrived"].includes(r.status)&&r.partySize>p.seats),"Seats below existing demo reservation","failed-precondition");
   const row={id:p.tableId,number:p.number,seats:p.seats,...stamp};if(old)Object.assign(old,row);else rows.push(row);return p.tableId;
 }
 case "pos.reservation.saved":{
   exact(p,["reservationId","name","partySize","date","time","durationMinutes","tableId"]);check(id(p.reservationId)&&text(p.name)&&/^Demo\b|^Fiktiv\b/i.test(p.name)&&int(p.partySize,1,100)&&int(p.durationMinutes,30,360),"Use an explicitly fictional guest name and valid reservation");
   const table=find(list(s,"tables"),p.tableId);check(table.seats>=p.partySize,"Not enough seats at demo table","failed-precondition");
   const start=dateValue(p.date,p.time),end=start+p.durationMinutes,rows=list(s,"reservations");
   const old=rows.find(x=>x.id===p.reservationId);
   check(!old||old.status==="booked","Only a booked demo reservation can be edited","failed-precondition");
   check(!rows.some(r=>r.id!==p.reservationId&&r.tableId===p.tableId&&["booked","arrived"].includes(r.status)&&start<r.endMinute&&end>r.startMinute),"Demo table already reserved","already-exists");
   const row={id:p.reservationId,name:p.name,partySize:p.partySize,date:p.date,time:p.time,durationMinutes:p.durationMinutes,tableId:p.tableId,startMinute:start,endMinute:end,status:"booked",...stamp};
   if(old)Object.assign(old,row);else rows.push(row);return p.reservationId;
 }
 case "pos.reservation.status":{
   exact(p,["reservationId","status"]);const row=find(list(s,"reservations"),p.reservationId),allowed={booked:["arrived","cancelled"],arrived:["completed","cancelled"]};
   check(allowed[row.status]?.includes(p.status),"Invalid demo reservation transition","failed-precondition");row.status=p.status;row.statusEventId=event.eventId;row.statusAtMs=stamp.atMs;return p.reservationId;
 }
 case "pos.document.recorded":{
   exact(p,["documentId","kind","totalMinor"]);
   check(id(p.documentId)&&["kvittering","leverandørbilag","andet"].includes(p.kind)&&int(p.totalMinor),"Invalid fictional POS document");
   const rows=list(s,"posDocuments"),docs=list(s,"documents");fresh(rows,p.documentId);fresh(docs,p.documentId);
   const syntheticText="DEMO POS BILAG – IKKE GYLDIGT\nType: "+p.kind+"\nFiktivt beløb (øre): "+p.totalMinor+"\nReference: "+p.documentId+"\n";
   const sha256=createHash("sha256").update(syntheticText,"utf8").digest("hex"),filename="DEMO-POS-"+sha256.slice(0,20)+".txt";
   rows.push({id:p.documentId,kind:p.kind,totalMinor:p.totalMinor,documentRef:filename,status:"demo-manual-review",...stamp});
   docs.push({id:p.documentId,filename,contentType:"text/plain",byteLength:Buffer.byteLength(syntheticText,"utf8"),sha256,source:"generated-fictional-demo",sourceType:"pos.document.recorded",sourceId:p.documentId,kind:p.kind,totalMinor:p.totalMinor,status:"demo-manual-review",...stamp});
   return p.documentId;
 }
 default:return null;
 }
}
module.exports={salePricing,applyPosExtension};
