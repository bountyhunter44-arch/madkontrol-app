'use strict';
// Deliberately fictitious roster/PIN exercise. Not employee authentication.
// Server derives scope/actor and canonical workCases; no live alerts or memberships are written.
const {createHash,timingSafeEqual}=require('node:crypto');
const fail=(msg,code='invalid-argument')=>{const e=Error(msg);e.code=code;throw e;};
const check=(x,msg,code)=>{if(!x)fail(msg,code);};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(x);
const pin=x=>typeof x==='string'&&/^\d{4}$/.test(x);
const exact=(x,keys)=>check(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(','),'Ugyldige eller ukendte felter');
const scopedHash=(s,k,p)=>createHash('sha256').update(JSON.stringify(['time-demo-only',s.scope.uid,s.scope.companyId,s.scope.locationId,k,p])).digest('hex');
const matchPin=(s,k,p,h)=>pin(p)&&typeof h==='string'&&/^[a-f0-9]{64}$/.test(h)&&timingSafeEqual(Buffer.from(scopedHash(s,k,p),'hex'),Buffer.from(h,'hex'));
const employee=(s,k)=>{check(id(k),'Ugyldigt medarbejder-id');const e=s.employees.find(x=>x.id===k);check(e,'Medarbejderen er ikke i denne demovirksomhed','not-found');return e;};
const rosterKey=q=>q.assigneeKey??q.employeeKey??null;
const validShifts=s=>s.shifts.filter(q=>id(q.id)&&q.status!=='cancelled'&&rosterKey(q)&&Number.isSafeInteger(q.startMs)&&Number.isSafeInteger(q.endMs)&&q.startMs<q.endMs&&s.employees.some(e=>e.id===rosterKey(q))&&(!q.companyId||q.companyId===s.scope.companyId)&&(!q.locationId||q.locationId===s.scope.locationId));
function saltedInitial(s,e,index){const fixtures=['1122','3344','5566'];if(index<fixtures.length)return fixtures[index];let n=(parseInt(createHash('sha256').update(s.scope.uid+'|'+e.id).digest('hex').slice(0,8),16)%9000)+1000;return String(n);}
function ensureDemoPins(s){const h=s.time.demoHandover;for(const [i,e] of s.employees.entries()){
 if(!Object.hasOwn(h.pinHashes,e.id)){const p=saltedInitial(s,e,i);h.pinHints[e.id]=p;h.pinHashes[e.id]=scopedHash(s,e.id,p);}
}}
function seedDemoHandover(s){
 check(s.scope&&s.time&&Array.isArray(s.employees)&&s.employees.length>0&&Array.isArray(s.shifts),'Manglende fiktiv roster');
 if(!s.time.demoHandover){
   const initial=s.employees[0].id, created=s.scope.expiresAtMs-3600000, rows=validShifts(s).filter(q=>rosterKey(q)===initial), active=rows.filter(q=>q.startMs<=created&&created<q.endMs);
   s.time.demoHandover={enabled:true,currentEmployeeId:initial,activeShiftId:active.length===1?active[0].id:null,pinHints:{},pinHashes:{},audit:[]};
 }
 ensureDemoPins(s);return s.time.demoHandover;
}
function activeShift(s,employeeId,now){
 const rows=validShifts(s).filter(q=>rosterKey(q)===employeeId), current=rows.filter(q=>q.startMs<=now&&now<q.endMs);
 if(current.length===1)return current[0];if(current.length>1)return null;
 const next=rows.filter(q=>q.startMs>now).sort((a,b)=>a.startMs-b.startMs);
 return next.length&&next.filter(q=>q.startMs===next[0].startMs).length===1?next[0]:null;
}
// Explicit demo preview of roster's next non-overlapping shift; no clock override.
// Ambiguous, foreign, cancelled, unassigned or missing shift => identity only, manual handover.
function nextRoster(s,h){
 const rows=validShifts(s),out=rows.find(q=>q.id===h.activeShiftId&&rosterKey(q)===h.currentEmployeeId);
 if(!out)return null;
 // A second assigned shift overlapping the outgoing boundary makes responsibility ambiguous.
 const boundary=rows.filter(q=>q.id!==out.id&&q.startMs<out.endMs&&out.endMs<q.endMs);
 if(boundary.length)return null;
 const list=rows.filter(q=>q.id!==out.id&&q.startMs>=out.endMs).sort((a,b)=>a.startMs-b.startMs);
 if(!list.length||list.filter(q=>q.startMs===list[0].startMs).length!==1)return null;
 const next=list[0];if(rosterKey(next)===h.currentEmployeeId)return null;
 return next;
}
function appendAudit(h,record){check(h.audit.length<100,'Demohistorik er fuld','resource-exhausted');h.audit.push(record);}
function moveCase(c,from,to,stamp,mode,shiftId=null){
 check(c.status==='open'&&c.ownerEmployeeId===from&&id(to)&&from!==to,'Afvigelsen er ikke tilgængelig til overdragelse','failed-precondition');
 check(Array.isArray(c.history)&&c.history.length<100,'Demohistorik er fuld','resource-exhausted');
 c.history.push({eventId:stamp.eventId,atMs:stamp.atMs,actorUid:stamp.actorUid,fromEmployeeId:from,toEmployeeId:to,sourceCaseId:c.id,mode,shiftId});
 c.ownerEmployeeId=to;
}
const ops=new Set(['pin-switch','handover','pin-reset','entitlement-set']);
function applyDemoHandover(s,p,stamp){
 exact(p,['operation','args']);const {operation:o,args:a}=p;check(ops.has(o),'Ukendt demooperation');
 check(stamp.actorUid===s.scope.uid&&id(stamp.eventId)&&Number.isSafeInteger(stamp.atMs),'Ugyldig serverramme','permission-denied');
 const h=seedDemoHandover(s), base={eventId:stamp.eventId,atMs:stamp.atMs,actorUid:stamp.actorUid};
 if(o==='entitlement-set'){exact(a,['enabled']);check(typeof a.enabled==='boolean','Vælg demo Time-tilstand');h.enabled=a.enabled;appendAudit(h,{...base,kind:o,enabled:h.enabled});return 'time-demo-entitlement';}
 if(o==='pin-reset'){exact(a,['employeeId','pin']);employee(s,a.employeeId);check(pin(a.pin),'Vælg en fiktiv firecifret PIN');h.pinHashes[a.employeeId]=scopedHash(s,a.employeeId,a.pin);h.pinHints[a.employeeId]=null;appendAudit(h,{...base,kind:o,employeeId:a.employeeId});return a.employeeId;}
 if(o==='pin-switch'){
  exact(a,['employeeId','pin']);employee(s,a.employeeId);
  check(matchPin(s,a.employeeId,a.pin,h.pinHashes[a.employeeId]),'Forkert fiktiv PIN','permission-denied');
  const from=h.currentEmployeeId,to=a.employeeId;check(to!==from,'Medarbejderen er allerede ansvarlig','failed-precondition');
  const next=nextRoster(s,h),automatic=h.enabled&&next&&rosterKey(next)===to;
  const shift=automatic?next:activeShift(s,to,stamp.atMs),caseIds=[];
  if(automatic){
   for(const c of s.workCases||[])if(c.status==='open'&&c.ownerEmployeeId===from){moveCase(c,from,to,stamp,'automatic',shift.id);caseIds.push(c.id);}
  }
  h.currentEmployeeId=to;h.activeShiftId=shift?.id??null;
  appendAudit(h,{...base,kind:o,mode:automatic?'automatic':'manual',fromEmployeeId:from,toEmployeeId:to,shiftId:h.activeShiftId,caseIds,reason:automatic?'verified-demo-next-shift':!h.enabled?'time-demo-disabled':'roster-not-unique-or-not-next'});
  return to;
 }
 exact(a,['caseId']);check(id(a.caseId),'Ugyldigt afvigelses-id');
 const c=(s.workCases||[]).find(x=>x.id===a.caseId);check(c,'Afvigelsen er ikke verificeret i denne demo','not-found');
 const from=c.ownerEmployeeId,to=h.currentEmployeeId;
 employee(s,from);employee(s,to);moveCase(c,from,to,stamp,'manual',h.activeShiftId);
 appendAudit(h,{...base,kind:o,mode:'manual',fromEmployeeId:from,toEmployeeId:to,shiftId:h.activeShiftId,caseIds:[c.id]});
 return c.id;
}
module.exports={seedDemoHandover,ensureDemoPins,applyDemoHandover,nextRoster};
