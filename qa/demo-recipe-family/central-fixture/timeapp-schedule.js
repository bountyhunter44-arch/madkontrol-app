(function(root){'use strict';
  function error(message){throw new Error(message);}
  function dateKey(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))error('Vælg gyldige datoer.');const d=new Date(value+'T12:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==value)error('Datoen findes ikke.');return value;}
  function addDays(date,n){const d=new Date(dateKey(date)+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
  const formats=new Map();
  function formatter(zone){try{if(!formats.has(zone)){if(formats.size>100)formats.clear();formats.set(zone,new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}));}return formats.get(zone);}catch{error('Vælg en gyldig tidszone.');}}
  function wall(ms,zone){const p=Object.fromEntries(formatter(zone).formatToParts(new Date(ms)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;}
  function timestamp(date,time,zone){dateKey(date);if(typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))error('Vælg en gyldig vagttid.');const target=date+'T'+time,base=Date.parse(target+'Z');let ms=base;
    for(let i=0;i<3;i++){const represented=Date.parse(wall(ms,zone)+':00Z');ms+=base-represented;}
    if(wall(ms,zone)!==target)error('Tidspunktet findes ikke på grund af sommertid. Vælg en anden tid.');
    if(wall(ms-3600000,zone)===target||wall(ms+3600000,zone)===target)error('Tidspunktet forekommer to gange ved skift til vintertid. Vælg en entydig tid.');return ms;
  }
  function generate(line){const from=dateKey(line.from),to=dateKey(line.to);if(to<from||Date.parse(to)-Date.parse(from)>92*86400000)error('Vælg højst 93 kalenderdage.');
    if(!Array.isArray(line.weekdays)||!line.weekdays.length||line.weekdays.some(d=>!Number.isInteger(d)||d<1||d>7))error('Vælg mindst én ugedag.');
    if(!Array.isArray(line.uids)||line.uids.length>100||line.uids.some(u=>typeof u!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(u))||new Set(line.uids).size!==line.uids.length)error('Vælg forskellige medarbejdere.');
    if(typeof line.title!=='string'||!line.title.trim()||line.title.length>160)error('Angiv navnet på vagtlinjen.');const zone=line.timeZone||'Europe/Copenhagen';formatter(zone);
    const blocks=Array.isArray(line.blocks)?line.blocks:[{start:line.start,end:line.end}];if(blocks.length<1||blocks.length>2)error('En vagt skal have én eller to arbejdsperioder.');
    const slots=[];let dayIndex=0;for(let date=from;date<=to;date=addDays(date,1)){
      const weekday=new Date(date+'T12:00:00Z').getUTCDay()||7;if(!line.weekdays.includes(weekday))continue;
      const uid=line.uids.length?line.uids[dayIndex%line.uids.length]:null;const daily=[];
      for(const [blockIndex,block] of blocks.entries()){
        const startMs=timestamp(date,block.start,zone),endMs=timestamp(block.end<=block.start?addDays(date,1):date,block.end,zone);
        if(daily.some(s=>s.startMs<endMs&&startMs<s.endMs))error('De to dele af vagten må ikke overlappe.');
        const slot={title:line.title.trim(),uid,startMs,endMs,date,timeZone:zone,part:blockIndex+1,parts:blocks.length};daily.push(slot);slots.push(slot);
      }dayIndex++;
    }if(!slots.length)error('Perioden indeholder ingen af de valgte ugedage.');return slots;
  }
  const api={dateKey,addDays,wall,timestamp,generate};if(typeof module!=='undefined'&&module.exports)module.exports=api;else {root.WFO=root.WFO||{};root.WFO.TimeappSchedule=api;}
})(typeof window!=='undefined'?window:globalThis);
