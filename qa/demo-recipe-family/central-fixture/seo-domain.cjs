'use strict';
// SEOAutomatic native workflow adapter: no filesystem, network, external API,
// publisher, scheduler, payments or production readiness side effects.
const G=require('./growth-core-demo.cjs'), catalog=require('./products-demo.json');
const fail=(msg,code='invalid-argument')=>{const e=Error(msg);e.code=code;throw e;};
const check=(x,msg,code)=>{if(!x)fail(msg,code);};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(x);
const text=(x,max,required=true)=>{check(typeof x==='string'&&x.length<=max&&(!required||x.trim()),'Ugyldigt tekstfelt');return x.trim();};
const exact=(x,required,optional=[])=>check(x&&typeof x==='object'&&!Array.isArray(x)&&required.every(k=>Object.hasOwn(x,k))&&Object.keys(x).every(k=>required.includes(k)||optional.includes(k)),'Ugyldige eller ukendte felter');
const iso=n=>new Date(n).toISOString();
const fixture='https://demo-restaurant.invalid/';
const fixtureHtml='<!doctype html><html lang="da"><head><title>Demorestaurant</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><h1>Fiktiv restaurant</h1><p>Dette HTML-eksempel er ikke en offentlig hjemmeside.</p><img src="tomatsuppe.jpg"></body></html>';
const eventId=(p,stamp,n='')=>{const i=p+'_'+stamp.eventId+(n?'_'+n:'');check(id(i),'For langt id');return i;};
function seedSeo(s){
 if(s.seo)return s.seo;
 const cloned=JSON.parse(JSON.stringify(catalog));
 s.seo={version:1,settings:{website:fixture,city:'København',industry:'restaurant',automatic:false},leads:[],campaigns:[],audits:[],runs:[],events:[],readiness:{},nextRunAt:null,lastResearchAt:null,products:cloned,cities:Object.keys(G.cities),industries:Object.entries(G.industries).map(([id,v])=>({id,name:v.label})),connections:{discovery:'demo_fixture',seo:'demo_html',publishing:false,checkoutEvents:false,crmApi:false},demo:true};
 return s.seo;
}
const keep=(a,max=25)=>{if(a.length>max)a.length=max;};
function note(t,message,stamp,n=''){t.events.unshift({id:eventId('activity',stamp,n),message,at:iso(stamp.atMs)});keep(t.events,30);}
function market(city,industry){check(Object.hasOwn(G.cities,city)&&Object.hasOwn(G.industries,industry),'Vælg en understøttet by og branche');}
function url(x){const u=G.publicUrl(text(x,500));check(u.protocol==='https:'&&u.hostname.endsWith('.invalid')&&u.pathname==='/'&&!u.search&&!u.hash,'Brug en fiktiv demo-adresse, fx https://demo-restaurant.invalid/');return u.href;}
function leadFixture(item,stamp,n=1){
 const city=item.city,industry=item.industry;market(city,industry);
 const name=item.name?text(item.name,160):'Fiktivt kundeemne '+n+' · '+G.industries[industry].label;
 const key='demo-'+industry+'-'+Object.keys(G.cities).indexOf(city)+'-'+n;
 return {id:key,name,city,industry,website:item.url?url(item.url):'https://'+key+'.invalid/',address:'Fiktiv adresse',source:'Fiktiv demo-fixture (ikke internetopslag)',sourceType:'demo',observedAt:iso(stamp.atMs),modules:G.industries[industry].modules,score:65,reasons:['Fiktivt kundeemne til afprøvning. Intet internetopslag eller samtykke.','Produktbehov og interesse er ikke bekræftet.'],stage:'research',note:'',interestConfirmed:false};
}
function discover(t,item,stamp,n=''){
 const city=item.city||t.settings.city,industry=item.industry||t.settings.industry;market(city,industry);
 const before=t.leads.length;t.leads=G.mergeProspects(t.leads,[1,2,3].map(i=>leadFixture({city,industry},stamp,i)));check(t.leads.length<=60,'Demogrænse nået','resource-exhausted');
 const out={id:eventId('research',stamp,n),type:'research',key:city+':'+industry,at:iso(stamp.atMs),status:'completed',found:3,added:t.leads.length-before,source:'demo_fixture'};
 t.lastResearchAt=out.at;t.runs.unshift(out);keep(t.runs);note(t,'Demo-research: '+out.added+' nye fiktive kundeemner. Intet internetopslag.',stamp,'research'+n);return out;
}
function audit(t,address,stamp,n=''){
 const u=url(address||t.settings.website),r=G.analyzeHtml(fixtureHtml,u,{'content-type':'text/html'});
 r.checks.push({id:'robots',name:'robots.txt i demo-fixture',ok:true,fix:'Kontrollér crawlerreglerne.'},{id:'sitemap',name:'Sitemap i demo-fixture',ok:false,fix:'Opret sitemap i testeksemplet.'});
 r.score=Math.round(r.checks.filter(c=>c.ok).length/r.checks.length*100);
 r.id=eventId('audit',stamp,n);r.at=iso(stamp.atMs);r.limitation='Fiktivt HTML-testdokument, ikke en faktisk hjemmeside eller Google-placering. Ingen netværksanmodning.';
 t.audits.unshift(r);keep(t.audits,10);note(t,'SEO-demo: det tekniske HTML-testdokument blev analyseret.',stamp,'audit'+n);return r.id;
}
function createDraft(t,item,stamp,n=''){
 const p=t.products.find(x=>x.id===item.productId);check(p&&p.readiness!=='pilot','Ukendt eller ikke tilgængeligt demomodul');check(t.campaigns.length<20,'Demogrænse nået','resource-exhausted');
 const draft=G.createCampaign(p,item.channel,text(item.audience??'',200,false),{id:eventId('draft',stamp,n),at:iso(stamp.atMs)});
 draft.title='[DEMO] '+draft.title;draft.body='FIKTIVT DEMOUDKAST – ikke godkendelse af salg eller publicering.\n\n'+draft.body;draft.method='Produktskabelon · isoleret demo · ingen betalt AI';draft.sources=['Fiktivt demokatalog',p.purchaseUrl];
 t.campaigns.unshift(draft);return draft.id;
}
function applySeoCommand(s,p,stamp){
 exact(p,['action','data']);const a=p.data,t=seedSeo(s),now=stamp.atMs;
 check(id(stamp.eventId)&&Number.isSafeInteger(now)&&stamp.actorUid===s.scope.uid,'Ugyldig serverramme','permission-denied');
 switch(p.action){
 case 'research':exact(a,['city','industry']);return discover(t,a,stamp).id;
 case 'website-research':{exact(a,['url','name','city','industry']);const u=url(a.url);market(a.city,a.industry);const row=leadFixture({...a,url:u},stamp,4);row.id=eventId('lead',stamp);row.sourceType='demo';t.leads=G.mergeProspects(t.leads,[row]);check(t.leads.length<=60,'Demogrænse nået','resource-exhausted');note(t,'Fiktiv virksomhedsprofil gemt i demoen.',stamp);return row.id;}
 case 'audit':exact(a,['url']);return audit(t,a.url,stamp);
 case 'settings':{exact(a,['website','city','industry','automatic']);const website=url(a.website);market(a.city,a.industry);check(typeof a.automatic==='boolean','Ugyldig indstilling');t.settings={website,city:a.city,industry:a.industry,automatic:a.automatic};t.nextRunAt=null;note(t,'Demoindstillinger gemt. Ingen ekstern automatisering.',stamp);return 'seo-settings';}
 case 'lead':{exact(a,['id','stage','note']);const l=t.leads.find(x=>x.id===a.id);check(l&&['research','qualified','interested','lost'].includes(a.stage),'Ukendt kundeemne eller trin','not-found');l.stage=a.stage;l.note=text(a.note,1000,false);l.interestConfirmed=a.stage==='interested';l.updatedAt=iso(now);note(t,'Fiktivt salgsstadie gemt.',stamp);return l.id;}
 case 'campaign':{exact(a,['productId','channel','audience']);const k=createDraft(t,a,stamp);note(t,'Demoindhold gemt som udkast. Intet publiceret.',stamp);return k;}
 case 'campaign-update':{exact(a,['id','title','body','status']);const d=t.campaigns.find(x=>x.id===a.id),product=t.products.find(x=>x.id===d?.productId);check(d&&['draft','approved','rejected'].includes(a.status),'Ukendt indhold');check(a.status!=='approved'||product?.salesReady===true,'Demomodul er ikke frigivet i denne session','failed-precondition');const title=text(a.title,180),body=text(a.body,3500);d.title=title.startsWith('[DEMO]')?title:'[DEMO] '+title;d.body=body.startsWith('FIKTIVT DEMOUDKAST')?body:'FIKTIVT DEMOUDKAST – ikke til publicering.\n\n'+body;d.status=a.status;d.reviewedAt=iso(now);note(t,'Fiktiv indholdsgennemgang gemt. Intet publiceret.',stamp);return d.id;}
 case 'readiness':{exact(a,['id','evidence','salesReady','checkoutTested','deliveryTested','coreTested']);const product=t.products.find(x=>x.id===a.id);check(product&&typeof a.salesReady==='boolean','Ukendt demomodul');check(!a.salesReady||(a.checkoutTested===true&&a.deliveryTested===true&&a.coreTested===true&&product.readiness!=='pilot'),'Udfyld alle demotestpunkter. Ingen virkelig frigivelse.');const evidence='FIKTIV DEMOSTATUS: '+text(a.evidence,1000);Object.assign(product,{salesReady:a.salesReady,readiness:a.salesReady?'verified':'awaiting_verification',evidence,verifiedAt:iso(now)});t.readiness[product.id]={salesReady:product.salesReady,evidence,verifiedAt:product.verifiedAt};note(t,'Fiktiv sluttest registreret. Ingen produktionsstatus ændret.',stamp);return product.id;}
 case 'cycle':{exact(a,[]);const result=discover(t,{},stamp,'cycle'),steps=[{name:'Find fiktive kundeemner',ok:true,result}];let count=0;if(t.campaigns.length<17)for(const product of t.products.filter(p=>p.salesReady).slice(0,3))for(const channel of ['social','landing','article']){if(t.campaigns.length<20&&!t.campaigns.some(c=>c.productId===product.id&&c.channel===channel&&c.createdAt.slice(0,10)===iso(now).slice(0,10))){createDraft(t,{productId:product.id,channel,audience:''},stamp,++count);}}steps.push({name:'Klargør demoindhold',ok:true,message:count+' fiktive udkast. Intet publiceret.'});audit(t,t.settings.website,stamp,'cycle');steps.push({name:'Analyse af fiktivt HTML',ok:true});const k=eventId('cycle',stamp);t.runs.unshift({id:k,type:'cycle',at:iso(now),finishedAt:iso(now),status:'completed',steps});keep(t.runs);t.nextRunAt=null;note(t,'Fiktiv arbejdscyklus afsluttet. Ingen ekstern aktivitet.',stamp,'cycle');return k;}
 default:fail('Handlingen er ikke tilgængelig i demo. Ingen ekstern publicering eller kontakt.','failed-precondition');
 }
}
module.exports={seedSeo,applySeoCommand};
