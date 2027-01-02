'use strict';
// Pure Time demo adapter. Scheduling uses the original TimeappSchedule library.
// Shared server authorizes and deduplicates events before this reducer is called.
const S=require('./timeapp-schedule.js');
const Handover=require('./time-handover-demo.cjs');
const Z='Europe/Copenhagen', H=3600000, STEPS=[['details','Medarbejderoplysninger'],['letter','Ansættelsesbrev'],['contract','Kontrakt'],['signature','Underskrift'],['start','Opstart']];
const fail=(msg,code='invalid-argument')=>{const e=Error(msg);e.code=code;throw e;};
const check=(x,msg,code)=>{if(!x)fail(msg,code);};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(x);
const str=(x,max=2000,required=false)=>{check(typeof x==='string'&&x.length<=max&&(!required||x.trim()),'Ugyldigt tekstfelt');return x.trim();};
const int=(x,min=0,max=1e12)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const exact=(x,required,optional=[])=>check(x&&typeof x==='object'&&!Array.isArray(x)&&required.every(k=>Object.hasOwn(x,k))&&Object.keys(x).every(k=>required.includes(k)||optional.includes(k)),'Ugyldige eller ukendte felter');
const clone=x=>JSON.parse(JSON.stringify(x));
const lookup=(arr,key)=>{check(id(key),'Ugyldigt id');const row=arr.find(x=>x.id===key);check(row,'Data findes ikke i denne demo','not-found');return row;};
const own=s=>s.employees[0]?.id;
const timeProject='time-demo-kitchen';
const safeId=(prefix,eventId,n='')=>{const r=prefix+eventId+(n?'_'+n:'');check(id(r),'For langt id');return r;};
const profile=()=>({id:'demo-adult',name:'Demo · voksne',agreement:'none',staffGroup:'adult',reference:'Kun fiktive data',combination:'add',restHours:11,rules:[]});
function seedTime(s){
 if(s.time){Handover.seedDemoHandover(s);return s.time;}
 check(s.scope&&Array.isArray(s.employees)&&Array.isArray(s.shifts),'Manglende demoramme');
 s.time={projects:[{id:timeProject,name:'Køkken · fiktiv demo',customerName:'Demo virksomhed',hourlyRateOre:18000,roundingMinutes:1,billable:true,active:true}],entries:[],active:null,
 policy:{version:1,effectiveFromMs:s.scope.expiresAtMs-3600000,collectiveCoverage:'none',individualAgreements:false,hasMinors:false,restExceptions:false,holidayYears:[],holidayDates:[],profiles:[profile()],assignments:Object.fromEntries(s.employees.map(e=>[e.id,'demo-adult']))},
 appearance:{kind:'initials'},contacts:{},updates:[],messages:[],employment:{},smsBillingMode:'none'};
 Handover.seedDemoHandover(s);return s.time;
}
const normalizeShift=(s,sh)=>{const key=sh.assigneeKey??sh.employeeKey??null;return {...sh,assigneeKey:key,employeeKey:key,uid:key?(key===own(s)?s.scope.uid:key):null,employeeName:s.employees.find(e=>e.id===key)?.name||'',title:sh.title||'Køkkenvagt',duties:sh.duties||'',status:sh.status||'planned',version:sh.version||1,part:sh.part||1,parts:sh.parts||1,groupId:sh.groupId||sh.id,request:sh.request||null};};
const shifts=s=>s.shifts.map(sh=>normalizeShift(s,sh));
const assign=(s,k)=>{if(k===null||k==='')return null;return lookup(s.employees,k).id;};
const actor=(s,key)=>key===own(s)?s.scope.uid:key;
const ms=n=>check(int(n,0,9e15),'Ugyldigt tidspunkt');
function overlap(a,b){return a.startMs<b.endMs&&b.startMs<a.endMs;}
function restHours(s,k){const t=seedTime(s);return (t.policy.profiles.find(p=>p.id===t.policy.assignments[k])?.restHours)||11;}
function checkSchedule(s,candidates,excluding=[],now=0){
  const existing=shifts(s).filter(q=>q.status!=='cancelled'&&!excluding.includes(q.id)), issues=[];
  for(const item of candidates){
    if(item.startMs<now||item.endMs<=item.startMs||item.endMs-item.startMs>24*H){issues.push({kind:'incomplete',name:'Ugyldig eller afviklet vagt'});continue;}
    const same=existing.concat(candidates.filter(c=>c!==item)).filter(x=>x.assigneeKey&&x.assigneeKey===item.assigneeKey);
    for(const x of same){
      if(x.groupId&&item.groupId&&x.groupId===item.groupId){if(overlap(x,item))issues.push({kind:'incomplete',name:'Delte vagter må ikke overlappe'});continue;}
      const gap=(x.endMs<=item.startMs?item.startMs-x.endMs:x.startMs>=item.endMs?x.startMs-item.endMs:0)/H;
      if(gap<restHours(s,item.assigneeKey))issues.push({kind:'daily-rest',name:s.employees.find(e=>e.id===item.assigneeKey)?.name||'Medarbejder',availableHours:gap,requiredHours:restHours(s,item.assigneeKey),atMs:item.startMs});
    }
  }
  return issues;
}
function previewShifts(s,lines,now=Date.now()){
 check(Array.isArray(lines)&&lines.length>0&&lines.length<=4,'Vælg en til fire vagtlinjer');
 const slots=[];
 for(const [li,line] of lines.entries()){
  exact(line,['from','to','weekdays','uids','title','blocks','timeZone'],['duties']);
  check(line.timeZone===Z,'Kun lokal dansk demotid');check(Array.isArray(line.uids),'Vælg medarbejdere');
  line.uids.forEach(k=>assign(s,k));
  const duties=str(line.duties??'',2000);
  for(const q of S.generate(line))slots.push({...q,groupId:'preview-'+li+'-'+q.date,assigneeKey:q.uid,employeeKey:q.uid,uid:actor(s,q.uid),duties,employeeName:s.employees.find(e=>e.id===q.uid)?.name||'',status:'planned',version:1});
 }
 check(slots.length<=50,'Højst 50 vagter i én demohandling');
 return {slots,restIssues:checkSchedule(s,slots,[],now)};
}
function amount(entry,project){const end=entry.endMs??entry.startMs;const seconds=Math.max(0,Math.floor((end-entry.startMs-(entry.pauses||[]).reduce((a,p)=>a+Math.max(0,(p.endMs??end)-p.startMs),0))/1000));const step=(project.roundingMinutes||0)*60;const billable=project.billable?(step?Math.ceil(seconds/step)*step:seconds):0;return {...entry,actualSeconds:seconds,payrollSeconds:seconds,billableSeconds:billable,amountOre:Math.round(billable*project.hourlyRateOre/3600),allowanceOre:null,allowanceState:'unresolved',rateSnapshot:{billable:project.billable,hourlyRateOre:project.hourlyRateOre}};}
function entry(s,t,args,stamp,startMs,endMs,pauses=[]){
 const p=lookup(t.projects,args.projectId);check(p.active,'Aktivt projekt påkrævet','failed-precondition');const employee=s.employees[0];
 return amount({id:safeId('time_',stamp.eventId),uid:s.scope.uid,employeeName:employee.name,projectId:p.id,projectName:p.name,customerName:p.customerName,startMs,endMs,description:str(args.description??'',2000),tags:str(args.tags??'',500).split(',').map(x=>x.trim()).filter(Boolean),pauses},p);
}
function viewTime(s,args={},now=Date.now()){
 const t=seedTime(s),from=args.fromMs??0,to=args.toMs??9e15;ms(from);ms(to);check(to>from,'Ugyldig periode');
 const roster=s.employees.map(e=>({key:e.id,uid:actor(s,e.id),name:e.name,appearance:e.id===own(s)?t.appearance:{kind:'initials'},contact:t.contacts[e.id]||{}}));
 const self=t.policy.profiles.find(p=>p.id===t.policy.assignments[own(s)]);
 const selected=shifts(s).filter(q=>q.startMs<to&&from<q.endMs&&q.status!=='cancelled');
 const employmentProcesses=s.employees.map(e=>({employeeId:e.id,uid:actor(s,e.id),name:e.name,status:'active',jobTitle:e.role||'',process:t.employment[e.id]||{version:0,state:'in-progress',steps:Object.fromEntries(STEPS.map(([k])=>[k,{status:'pending',note:'',documentUrl:''}]))}}));
 const list=t.entries.concat(t.active?[amount({...t.active,endMs:now},lookup(t.projects,t.active.projectId))]:[]).filter(e=>e.startMs<to&&from<(e.endMs??now));
 if(t.active){const i=list.findIndex(e=>e.id===t.active.id);if(i>=0)list[i].endMs=null;}
 return {uid:s.scope.uid,manager:true,needsOnboarding:false,roster,staffSync:{state:'ready',count:roster.length},rosterTruncated:false,projects:t.projects,projectsTruncated:false,entries:list,active:t.active,hasMore:false,shifts:selected,shiftsTruncated:false,restChecks:roster.map(p=>({name:p.name,profileKnown:true,issues:checkSchedule(s,selected.filter(q=>q.assigneeKey===p.key),selected.map(q=>q.id),0),youthRulesNeedReview:false})),policy:t.policy,ownPolicy:self?{state:'ready',profile:self}:{state:'unresolved'},ownAppearance:t.appearance,appearanceOptions:['🍅','🥕','🍲','🌿'],ownContact:t.contacts[own(s)]||{},dashboard:{companyName:'Fiktiv EWCP demovirksomhed',smsBillingMode:t.smsBillingMode,categories:[{id:'company',label:'Firmaet',modules:[]}],updates:t.updates},employmentProcesses,employmentSteps:STEPS,demoHandover:s.time.demoHandover?{enabled:s.time.demoHandover.enabled,currentEmployeeId:s.time.demoHandover.currentEmployeeId,activeShiftId:s.time.demoHandover.activeShiftId,pinHints:s.time.demoHandover.pinHints,audit:s.time.demoHandover.audit}:null,workCases:s.workCases||[]};
}
const allow=['start','pause','resume','stop','manual','project-create','shift-create','shift-update','shift-request','shift-review','shift-swap-request','shift-swap-respond','shift-swap-review','employee-create','employment-save','policy-save','appearance-save','contact-save','update-publish','sms-preference-save','room-send','message-send'];
function applyTimeCommand(s,p,stamp){
 exact(p,['operation','args']);const {operation:o,args:a}=p;if(['pin-switch','handover','pin-reset','entitlement-set'].includes(o))return Handover.applyDemoHandover(s,p,stamp);check(allow.includes(o),'Handling er ikke tilgængelig i demo','failed-precondition');const t=seedTime(s);const now=stamp.atMs;
 check(int(now,0,9e15)&&id(stamp.eventId)&&stamp.actorUid===s.scope.uid,'Ugyldig serverramme','permission-denied');
 const limit=(rows,max=100)=>check(rows.length<max,'Demogrænse nået','resource-exhausted');
 switch(o){
 case 'start':{exact(a,['projectId','description']);check(!t.active,'Stop den aktive timer først','failed-precondition');limit(t.entries);t.active=entry(s,t,a,stamp,now,null);return t.active.id;}
 case 'pause':case 'resume':case 'stop':{
  exact(a,['projectId','description']);const e=t.active;check(e,'Ingen aktiv timer','failed-precondition');const last=e.pauses.at(-1);
  if(o==='pause'){check(last?.endMs!==null,'Timeren er allerede på pause','failed-precondition');limit(e.pauses,20);e.pauses.push({startMs:now,endMs:null});}
  if(o==='resume'){check(last?.endMs===null,'Timeren er ikke på pause','failed-precondition');last.endMs=now;}
  if(o==='stop'){if(last?.endMs===null)last.endMs=now;e.endMs=now;t.entries.push(amount(e,lookup(t.projects,e.projectId)));t.active=null;}
  return e.id;
 }
 case 'manual':{exact(a,['projectId','startMs','endMs','description','tags','pauses']);ms(a.startMs);ms(a.endMs);check(a.startMs<a.endMs&&a.endMs<=now&&a.endMs-a.startMs<=24*H,'Ugyldig registreringsperiode');check(Array.isArray(a.pauses)&&a.pauses.length<=10,'Ugyldige pauser');for(const q of a.pauses){exact(q,['startMs','endMs']);ms(q.startMs);ms(q.endMs);check(a.startMs<=q.startMs&&q.startMs<q.endMs&&q.endMs<=a.endMs&&!a.pauses.some(x=>x!==q&&overlap(x,q)),'Ugyldig pause');}check(!t.entries.some(q=>overlap(q,a))&&(!t.active||!overlap({...t.active,endMs:now},a)),'Tidsregistrering overlapper','failed-precondition');limit(t.entries);const e=entry(s,t,a,stamp,a.startMs,a.endMs,clone(a.pauses));t.entries.push(e);return e.id;}
 case 'project-create':{exact(a,['project']);exact(a.project,['name','customerName','hourlyRateOre','roundingMinutes','billable']);const p=a.project;check(int(p.hourlyRateOre,0,1e8)&&[0,1,5,10,15,30,60].includes(p.roundingMinutes)&&typeof p.billable==='boolean','Ugyldige projektdata');limit(t.projects,20);const id=safeId('project_',stamp.eventId);t.projects.push({id,name:str(p.name,160,true),customerName:str(p.customerName,160),hourlyRateOre:p.hourlyRateOre,roundingMinutes:p.roundingMinutes,billable:p.billable,active:true});return id;}
 case 'shift-create':{exact(a,[],['lines','line']);check(!!a.line!==!!a.lines,'Vælg én eller flere vagtlinjer');const result=previewShifts(s,a.lines||[a.line],now);check(!result.restIssues.length,'Vagten har konflikter','failed-precondition');check(s.shifts.length+result.slots.length<=100,'Demogrænse nået','resource-exhausted');for(const [i,q] of result.slots.entries()){s.shifts.push({...q,id:safeId('shift_',stamp.eventId,i+1),groupId:safeId('group_',stamp.eventId,result.slots.findIndex(x=>x.groupId===q.groupId)+1),companyId:s.scope.companyId,locationId:s.scope.locationId,attendance:'scheduled'});}return s.shifts.at(-1).id;}
 case 'shift-update':{
  exact(a,['shiftId','version','shift']);const q=normalizeShift(s,lookup(s.shifts,a.shiftId));check(a.version===q.version&&q.startMs>now&&q.status==='planned'&&!q.request,'Vagten er låst eller ændret','failed-precondition');const p=a.shift;exact(p,['title','assigneeKey','startMs','endMs'],['duties','blocks']);const group=shifts(s).filter(x=>x.groupId===q.groupId), key=assign(s,p.assigneeKey);
  const blocks=p.blocks||[{id:q.id,version:q.version,startMs:p.startMs,endMs:p.endMs}];check(Array.isArray(blocks)&&blocks.length===group.length,'Alle vagtdelene skal med');const replacements=[];
  for(const b of blocks){exact(b,['id','version','startMs','endMs']);ms(b.startMs);ms(b.endMs);const old=lookup(group,b.id);check(b.version===old.version&&old.startMs>now,'Vagten er ændret','failed-precondition');replacements.push({...old,title:str(p.title,160,true),duties:str(p.duties??old.duties,2000),assigneeKey:key,employeeKey:key,uid:actor(s,key),employeeName:s.employees.find(e=>e.id===key)?.name||'',startMs:b.startMs,endMs:b.endMs,version:old.version+1});}
  check(new Set(replacements.map(x=>x.id)).size===group.length&&!checkSchedule(s,replacements,group.map(x=>x.id),now).length,'Vagten har konflikter','failed-precondition');for(const n of replacements)s.shifts[s.shifts.findIndex(x=>x.id===n.id)]=n;return q.id;
 }
 case 'employee-create':{exact(a,['employee']);const e=a.employee;exact(e,['name','email','phone','jobTitle','department','startDate']);check(!e.email&&!e.phone,'Brug kun fiktive medarbejdere uden kontaktoplysninger');limit(s.employees,20);const key=safeId('employee_',stamp.eventId);s.employees.push({id:key,name:str(e.name,160,true),role:str(e.jobTitle,160),department:str(e.department,160),startDate:str(e.startDate,10)});t.policy.assignments[key]='demo-adult';Handover.ensureDemoPins(s);return key;}
 case 'appearance-save':{exact(a,['appearance']);const p=a.appearance;exact(p,['kind'],['avatar']);check(p.kind==='initials'||(p.kind==='avatar'&&['🍅','🥕','🍲','🌿'].includes(p.avatar)),'Kun demo-avatarer. Upload af foto er slået fra.');t.appearance=clone(p);return own(s);}
 case 'contact-save':{exact(a,['contact']);exact(a.contact,['email','phone']);check(!a.contact.email&&!a.contact.phone,'Demo gemmer ikke faktiske kontaktoplysninger');t.contacts[own(s)]={};return own(s);}
 case 'update-publish':{exact(a,['category','text']);check(a.category==='company','Ukendt kategori');limit(t.updates,20);const id=safeId('update_',stamp.eventId);t.updates.unshift({id,category:'company',text:str(a.text,2000,true),authorName:s.employees[0].name,createdMs:now});return id;}
 case 'sms-preference-save':{exact(a,['billingMode']);check(a.billingMode==='none','SMS-udsendelse og betaling er slået fra i demo');t.smsBillingMode='none';return 'time-sms';}
 case 'room-send':case 'message-send':{const room=o==='room-send';exact(a,room?['scope','category','text']:['otherUid','text']);check(!room||a.scope==='company','Kun denne fiktive virksomhed','permission-denied');if(!room){const target=s.employees.find(e=>e.id!==own(s)&&actor(s,e.id)===a.otherUid);check(target,'Ukendt medarbejder','permission-denied');}limit(t.messages,50);const id=safeId('message_',stamp.eventId);t.messages.push({id,senderUid:s.scope.uid,senderName:s.employees[0].name,companyName:'Demo virksomhed',createdMs:now,text:str(a.text,2000,true),channel:room?'company:'+str(a.category,100):a.otherUid});return id;}
 case 'employment-save':{exact(a,['employeeId','version','process']);lookup(s.employees,a.employeeId);const old=t.employment[a.employeeId];check(a.version===(old?.version||0),'Ansættelsesforløbet er ændret','failed-precondition');const p=a.process;exact(p,['state','steps']);check(['in-progress','completed','cancelled'].includes(p.state),'Ugyldigt ansættelsesforløb');exact(p.steps,STEPS.map(([k])=>k));const steps={};for(const [k] of STEPS){const q=p.steps[k];exact(q,['status','note','documentUrl']);check(['pending','in-progress','done','not-required'].includes(q.status)&&!q.documentUrl,'Kun fiktive noter; eksterne bilag er slået fra');steps[k]={status:q.status,note:str(q.note,1000),documentUrl:''};}t.employment[a.employeeId]={version:a.version+1,state:p.state,steps};return a.employeeId;}
 case 'policy-save':{exact(a,['version','policy']);check(a.version===t.policy.version,'Regelversionen er ændret','failed-precondition');const p=a.policy;exact(p,['collectiveCoverage','individualAgreements','hasMinors','restExceptions','confirmed','holidayYears','holidayDates','assignments','profiles']);check(p.confirmed===true&&typeof p.individualAgreements==='boolean'&&typeof p.hasMinors==='boolean'&&typeof p.restExceptions==='boolean'&&Array.isArray(p.holidayYears)&&p.holidayYears.length<=2&&p.holidayYears.every(y=>int(y,2026,2035))&&Array.isArray(p.holidayDates)&&p.holidayDates.length<=30&&p.holidayDates.every(x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)),'Ugyldige demoregler');check(Array.isArray(p.profiles)&&p.profiles.length>=1&&p.profiles.length<=8,'Ugyldige profiler');const profiles=p.profiles.map(q=>{exact(q,['id','name','agreement','staffGroup','reference','combination','rules']);check(id(q.id)&&['unresolved','none','collective','individual'].includes(q.agreement)&&['adult','youthAfterSchool','youthInSchool'].includes(q.staffGroup)&&['add','highest'].includes(q.combination)&&Array.isArray(q.rules)&&q.rules.length===0,'Kun demo-profiler uden løntillægsberegning');return {...q,name:str(q.name,160,true),reference:str(q.reference,1000),restHours:q.staffGroup==='adult'?11:q.staffGroup==='youthAfterSchool'?12:14};});exact(p.assignments,s.employees.map(e=>e.id));check(Object.values(p.assignments).every(k=>profiles.some(q=>q.id===k)),'Alle medarbejdere skal have profil');t.policy={...clone(p),collectiveCoverage:str(p.collectiveCoverage,30),profiles,version:a.version+1,effectiveFromMs:now};return 'time-policy';}
 default:fail('Vagtanmodninger og bytte mellem flere autentificerede medarbejdere er endnu ikke tilkoblet den fælles gæstedemo.','failed-precondition');
 }
}
module.exports={seedTime,viewTime,previewShifts,applyTimeCommand,normalizeShift};
