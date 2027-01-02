// Optional isolated accounting demo domain extension; imported by the shared demo gateway.
'use strict';
const POSTABLE=Object.freeze(['1000','1050','2000','5010','5025','5030','7320','52000','55010','55040','60120','63000','64000','64060']);
const allowed=new Set(POSTABLE);
const fail=(m,code='invalid-argument')=>{const e=Error(m);e.code=code;throw e;};
const check=(x,m,c)=>{if(!x)fail(m,c);};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,110}$/.test(x);
const text=(x,len)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=len;
const int=(x,min=0,max=1e9)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const exact=(x,keys)=>check(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(','),'Unexpected payload fields');
const isDemo=s=>check(s?.scope?.scenarioVersion===1&&s.scope.companyId&&s.scope.locationId&&s.scope.uid,'Demo scope required','permission-denied');
function seedInventoryAccounting(s){
 isDemo(s);
 if(!s.bankTransactions)s.bankTransactions=[
  {id:'demo-bank-rent',description:'DEMO: fiktiv husleje',amountMinor:-10000,status:'unmatched'},
  {id:'demo-bank-owner',description:'DEMO: fiktivt privat indskud',amountMinor:50000,status:'unmatched'}
 ];
 if(!s.documents)s.documents=[];
 return s;
}
function applyInventoryAccountingExtension(s,event,stamp){
 isDemo(s);check(stamp&&stamp.actorUid===s.scope.uid&&stamp.eventId===event.eventId&&Number.isFinite(stamp.atMs),'Invalid demo event authority','permission-denied');
 seedInventoryAccounting(s);const p=event.payload;
 switch(event.type){
 case 'accounting.journal.created':{
  const keys=['journalId','description','lines'];if(Object.hasOwn(p||{},'documentId'))keys.push('documentId');exact(p,keys);
  check(id(p.journalId)&&text(p.description,120),'Invalid journal identity');
  const ledgerId='manual_'+p.journalId;check(!s.ledger.some(r=>r.id===ledgerId),'Journal already exists','already-exists');
  check(Array.isArray(p.lines)&&p.lines.length>=2&&p.lines.length<=30,'Use at least two journal lines');
  const lines=p.lines.map(l=>{exact(l,['account','debitMinor','creditMinor']);check(allowed.has(l.account)&&int(l.debitMinor)&&int(l.creditMinor)&&((l.debitMinor===0)!==(l.creditMinor===0)),'Invalid account or amount');return {...l};});
  const debit=lines.reduce((n,l)=>n+l.debitMinor,0),credit=lines.reduce((n,l)=>n+l.creditMinor,0);
  check(int(debit,1)&&debit===credit,'Manual journal must balance');
  let document;
  if(Object.hasOwn(p,'documentId')){check(id(p.documentId),'Invalid document ID');document=s.documents.find(d=>d.id===p.documentId);check(document&&!document.ledgerId,'Unknown/already linked demo document','failed-precondition');}
  const row={id:ledgerId,sourceType:event.type,sourceId:p.journalId,description:p.description,status:'demo-draft',...stamp,lines,...(document?{documentRef:document.id}:{})};
  s.ledger.push(row);if(document)document.ledgerId=ledgerId;
  return ledgerId;
 }
 case 'accounting.bank.reconciled':{
  exact(p,['transactionId','ledgerId']);check(id(p.transactionId)&&id(p.ledgerId),'Invalid bank match');
  const tx=s.bankTransactions.find(t=>t.id===p.transactionId),ledger=s.ledger.find(r=>r.id===p.ledgerId);
  check(tx&&tx.status==='unmatched'&&ledger?.status==='demo-posted','Only unmatched demo bank entries and posted journal rows may match','failed-precondition');
  check(!s.bankTransactions.some(t=>t.ledgerId===ledger.id),'Ledger already matched','already-exists');
  const amount=ledger.lines.filter(l=>l.account==='55010').reduce((n,l)=>n+l.debitMinor-l.creditMinor,0);
  check(amount!==0&&amount===tx.amountMinor,'Bank amount does not match exactly','failed-precondition');
  tx.status='matched';tx.ledgerId=ledger.id;tx.matchEventId=event.eventId;tx.matchedAtMs=stamp.atMs;return tx.id;
 }
 case 'accounting.document.recorded':{
  // Metadata for a generated fictional sample only. No binary or filenames from real local files.
  exact(p,['documentId','filename','contentType','byteLength','sha256']);check(id(p.documentId)&&!s.documents.some(d=>d.id===p.documentId),'Document identity already exists','already-exists');
  check(typeof p.filename==='string'&&/^DEMO-[A-Za-z0-9_-]{1,60}\.(pdf|txt|png)$/.test(p.filename)&&['application/pdf','text/plain','image/png'].includes(p.contentType)&&int(p.byteLength,1,1e6)&&/^[a-f0-9]{64}$/.test(p.sha256),'Only a synthetic demo document reference is permitted');
  s.documents.push({id:p.documentId,filename:p.filename,contentType:p.contentType,byteLength:p.byteLength,sha256:p.sha256,source:'generated-fictional-demo',...stamp});return p.documentId;
 }
 default: fail('Unknown accounting extension event');
 }
}
module.exports={POSTABLE,seedInventoryAccounting,applyInventoryAccountingExtension};
