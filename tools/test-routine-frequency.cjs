const fs=require("node:fs"),path=require("node:path");
function run(source) {
 const pick=(n)=>{let r=new RegExp('^([ \\t]*)((?:async )?function '+n+'\\([^\\n]*\\) \\{[\\s\\S]*?)^\\1\\}','m').exec(source); if (!r) throw Error(n); return r[2]+'\n}';};
 const declarations=source.slice(source.indexOf('        let activeFilters'),source.indexOf('        function getPeriodicRoutineDueKind'));
 const names=['normalizeFrequencyValue','getTaskEffectiveFrequency','getTaskStatus','parseDateValue','normalizeDateKey','getDateKey','getDateKeyFormatter','getPeriodicRoutineDueKind','getPeriodicReminderCounts','matchesFilter','getPeriodNoticeKey','updatePeriodNotice','syncRoutineFilterUi','bindFilterControls'];
 const stub=String.raw`
 const storage=new Map(),sessionStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
 const SETTINGS={companyId:"synthetic",locationId:"kitchen"},window={currentUser:{uid:"tester"}};
 const operatingState={isClosed:false,isVacation:false},CSS={escape:s=>s};
 const dk="2026-12-13";let day=dk,items=[],paints=0,focused="";
 const getTodayKey=()=>day,getTodayKeyDK=()=>dk,getVisibleDailyTasks=()=>items,renderTasks=()=>paints++;
 const create=()=>({dataset:{},hidden:true,textContent:"",value:"",attrs:{},events:{},children:[],
 setAttribute(k,v){this.attrs[k]=v},addEventListener(k,v){this.events[k]=v},replaceChildren(...e){this.children=e},
 focus(){focused=this.dataset.routineFrequency||"focused"}});
 const ids=Object.fromEntries(["routinePeriodNotice","routinePeriodSummary","routinePeriodActions","routinePeriodDismiss","taskCategoryFilter","taskStatusFilter","routineFrequencyFilters","routineFrequencyScope","clearFiltersBtn"].map(x=>[x,create()]));
 const chips=["all","daily","weekly","monthly","yearly","every_14_days","on_demand"].map(x=>Object.assign(create(),{dataset:{routineFrequency:x}}));
 const document={getElementById:x=>ids[x],querySelectorAll:()=>chips,createElement:create,querySelector(q){return chips.find(c=>q.includes('="'+c.dataset.routineFrequency+'"'))||chips.find(c=>c.attrs["aria-pressed"]==="true");}};
 `;
 const bridge=new Function(stub+declarations+names.map(pick).join('\n')+'\nreturn {getPeriodicRoutineDueKind,getTaskEffectiveFrequency,getPeriodicReminderCounts,matchesFilter,updatePeriodNotice,bindFilterControls,ids,chips,operatingState,window,SETTINGS,setDay:x=>day=x,setItems:x=>items=x,focus:()=>focused};')();
 const {ids,chips}=bridge, date="2026-12-13", old="2026-12-12", tomorrow="2026-12-14";
 const due=(extra={})=>({frequency:"weekly",status:"active",nextDueDateKey:date,...extra});
 const d=t=>bridge.getPeriodicRoutineDueKind(t,date);
 let count=0; const eq=(a,b)=>{if(a!==b)throw Error('check '+(count+1)+': '+JSON.stringify([a,b]));count++;};
 eq(d(due()),"today"); eq(d(due({nextDueDateKey:old})),"overdue"); eq(d(due({nextDueDateKey:tomorrow,status:"overdue"})),"");
 eq(d(due({frequency:"daily"})),"");eq(d(due({frequency:"on_demand"})),"");
 for(const status of ["completed","documented","failed","not_relevant_today","not_in_use"])eq(d(due({status})),"");
 eq(d(due({nextDueDateKey:null,dateKey:old})),"");eq(d(due({nextDueDateKey:null,dateKey:date})),"today");
 eq(d(due({nextDueDateKey:null,dateKey:date,entryCount:1})),"");
 eq(d(due({nextDueDateKey:null,deadlineAt:"2026-12-12T23:30:00Z"})),"today");
 eq(d(due({nextDueDateKey:null,deadlineAt:"2026-12-12T23:30:00Z",lastEntryAt:"2026-12-13T04:30:00Z"})),"");
 eq(bridge.getTaskEffectiveFrequency({frequency:" Annual "}),"yearly");eq(bridge.getTaskEffectiveFrequency({frequency:"biweekly"}),"every_14_days");eq(bridge.getTaskEffectiveFrequency({frequencyDays:"30"}),"monthly");eq(bridge.getTaskEffectiveFrequency({scheduleConfig:{recurrenceMode:"every_n_days",recurrenceValue:"7"}}),"weekly");
 const list=[due(),due({frequency:"monthly",nextDueDateKey:old}),due({frequency:"yearly",nextDueDateKey:tomorrow})];
 const buckets=bridge.getPeriodicReminderCounts(list,date);eq(buckets.weekly.today,1);eq(buckets.monthly.overdue,1);eq(buckets.yearly,undefined);
 bridge.setItems(list);bridge.bindFilterControls();bridge.updatePeriodNotice();
 eq(ids.routinePeriodNotice.hidden,false);eq(ids.routinePeriodSummary.textContent,"1 med frist i dag · 1 gået over tid");eq(ids.routinePeriodActions.children[0].textContent,"Vis ugentlige (1)");
 ids.routinePeriodActions.events.click({target:{closest:()=>ids.routinePeriodActions.children[0]}});
 eq(bridge.matchesFilter(list[0]),true);eq(bridge.matchesFilter(list[1]),false);eq(bridge.matchesFilter(due({nextDueDateKey:tomorrow})),false);eq(chips[2].attrs["aria-pressed"],"true");eq(bridge.focus(),"weekly");
 ids.routineFrequencyFilters.events.click({target:{closest:()=>chips[2]}});eq(bridge.matchesFilter(due({nextDueDateKey:tomorrow})),true);eq(ids.routineFrequencyScope.hidden,true);
 ids.taskCategoryFilter.events.change({target:{value:"rengøring"}});eq(bridge.matchesFilter(due({category:"temperatur"})),false);eq(bridge.matchesFilter(due({category:"rengøring"})),true);
 ids.clearFiltersBtn.events.click();eq(chips[0].attrs["aria-pressed"],"true");eq(bridge.matchesFilter(list[1]),true);
 bridge.operatingState.isClosed=true;bridge.updatePeriodNotice();eq(ids.routinePeriodNotice.hidden,true);bridge.operatingState.isClosed=false;
 bridge.operatingState.isVacation=true;bridge.updatePeriodNotice();eq(ids.routinePeriodNotice.hidden,true);bridge.operatingState.isVacation=false;
 bridge.setDay(old);bridge.updatePeriodNotice();eq(ids.routinePeriodNotice.hidden,true);bridge.setDay(date);
 bridge.window.currentUser=null;bridge.updatePeriodNotice();eq(ids.routinePeriodNotice.hidden,true);bridge.window.currentUser={uid:"tester"};
 bridge.updatePeriodNotice();ids.routinePeriodDismiss.events.click();eq(ids.routinePeriodNotice.hidden,true);bridge.updatePeriodNotice();eq(ids.routinePeriodNotice.hidden,true);
 bridge.SETTINGS.locationId="other kitchen";bridge.updatePeriodNotice();eq(ids.routinePeriodNotice.hidden,false);
 eq(source.includes('getPeriodicReminderCounts(getVisibleDailyTasks(), today)'),true);eq(source.includes('id="taskFrequencyFilter"'),false);
 return count;
}
console.log(run(fs.readFileSync(path.join(__dirname,"..","public","modules","egenkontrol","rutiner.html"),"utf8"))+" checks passed");
