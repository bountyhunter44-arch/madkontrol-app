const fs=require('node:fs');
const path=require('node:path');
const dir=path.join(__dirname,'..','public','modules','egenkontrol');
function run(routine,report){
const pick=(s,n)=>{let r=new RegExp('^([ \\t]*)((?:async )?function '+n+'\\([^\\n]*\\) \\{[\\s\\S]*?)^\\1\\}','m').exec(s);if(!r)throw Error(n);return r[2]+'\n}';};
const from=(s,ns,stub)=>new Function(stub+'\n'+ns.map(n=>pick(s,n)).join('\n')+'\nreturn {'+ns.join()+'}')();
const r=from(routine,['parseDateValue','normalizeDateKey','getDateKeyFormatter','getDateKey','getRoutineDeadlineAudit','getEntryActionText'],'const isPermanentRoutinePocTask=t=>!!t.periodic,getRoutineFrequencyDays=t=>t.onDemand?null:1,getTaskStatus=t=>t.status,getEntryActionDetail=e=>e.note;');
const p=from(report,['formatStatusLabel','getStatusClass','getEntryStatusLabel','getEntryStatusClass','isCompletedReportEntry','isEntryDocumentedAsOverdue','formatDeadlineMeta'],'const getReportEntryStatus=e=>e.status,formatDateTime=s=>s;');
let n=0;const eq=(a,b)=>{if(a!==b)throw Error('check '+(n+1)+': '+JSON.stringify([a,b]));n++;};
const t=new Date('2026-12-12T10:00:00Z'), past='2026-12-12T09:00:00Z', d=(task,s='completed',at=t)=>r.getRoutineDeadlineAudit(task,at,s);
eq(d({deadlineAt:past,status:'active'}).completedLate,true);
eq(d({deadlineAt:past}).deadlineAt,'2026-12-12T09:00:00.000Z');
eq(d({deadlineAt:t.toISOString(),status:'overdue'}).deadlineMissed,false);
eq(d({dueAt:past}).completedLate,true);
eq(d({deadlineAt:{toDate:()=>new Date(past)}}).completedLate,true);
eq(d({dateKey:'2026-12-01'}).deadlineMissed,false);
eq(d({periodic:true,nextDueDateKey:'2026-12-11',deadlineAt:t.toISOString()}).deadlineAt,'2026-12-11');
eq(d({periodic:true,nextDueDateKey:'2026-12-12'}).deadlineMissed,false);
eq(d({periodic:true,nextDueDateKey:'2026-12-12'},'completed',new Date('2026-12-12T23:01:00Z')).completedLate,true);
eq(d({periodic:true,onDemand:true,status:'overdue'}).completedLate,false);
for(const status of ['failed','not_relevant_today','not_in_use','cleaning_required']){const a=d({status:'overdue'},status);eq(a.deadlineMissed,true);eq(a.completedLate,false);eq(p.getEntryStatusLabel({...a,status}).includes('korrigeret'),false);}
eq(r.getEntryActionText({status:'completed',completedLate:true,note:'3,8 °C'}),'Gået over tid · korrigeret: 3,8 °C');
eq(p.getEntryStatusLabel({actionType:'auto_overdue',status:'failed'}),'Gået over tid');
eq(p.getEntryStatusLabel({completedLate:true,status:'documented'}),'Gået over tid · korrigeret');
eq(p.isEntryDocumentedAsOverdue({deadlineMissed:true,status:'completed'}),true);
eq(p.getEntryStatusClass({completedLate:true,status:'completed'}),'status-warning');
eq(p.getEntryStatusClass({deadlineMissed:true,status:'failed'}),'status-critical');
eq(p.formatDeadlineMeta({deadlineMissed:true,deadlineAt:'2026-12-11'}),'Overskredet frist: 11.12.2026');
const save=pick(routine,'saveTask');
eq(save.indexOf('const deadlineAudit')<save.indexOf('const dueUpdate'),true);
eq(save.includes('...deadlineAudit,\n                overdueLogged'),true);
return n;}
console.log(run(fs.readFileSync(path.join(dir,'rutiner.html'),'utf8'),fs.readFileSync(path.join(dir,'rapporter.html'),'utf8'))+' checks passed');
