'use strict';
const { toMillis, DEMO_DURATION_MS } = require('./demo-expiry');
const { randomBytes } = require('node:crypto');
const MIN=60_000;
const scoped=(scope,id)=>`${scope.companyId}_${scope.locationId}_${id}`;
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(x);
function sessionCredential(now=Date.now()){
  return {email:`demo_${now}_${randomBytes(12).toString('hex')}@madkontrollen.dk`,password:randomBytes(24).toString('hex')};
}
function allowedDemoOrigin(raw){
  const origin=String(raw||'https://madkontrollen.dk').replace(/\/+$/,'');
  return ['https://madkontrollen.dk','https://www.madkontrollen.dk','https://madkontrollen.web.app','https://madkontrollen.firebaseapp.com'].includes(origin)?origin:'https://madkontrollen.dk';
}
function localDateKey(now=Date.now()){
  const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Copenhagen',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));
  const parts=Object.fromEntries(p.map(({type,value})=>[type,value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function namespaceEquipment(scope, units){
  if(!validId(scope.companyId)||!validId(scope.locationId)) throw Error('Invalid demo scope');
  return units.map(unit=>({...unit,id:scoped(scope,unit.id)}));
}
function seedMetadata(createdMs,expiresAtMs){
  if(!Number.isSafeInteger(createdMs)||expiresAtMs-createdMs!==DEMO_DURATION_MS)throw Error('Invalid demo time');
  return {version:1,createdMs,expiresAtMs};
}
const demoEmail=/^demo_[0-9]{10,16}_[a-f0-9]{24}@madkontrollen\.dk$/;
const legacyDemoEmail=/^demo_[0-9]{10,16}@madkontrollen\.dk$/;
function demoMarker(doc,expiresAtMs){
  return doc?.isDemo===true && doc.demoMode===true && doc.isDemoScope===true &&
    doc.ownerKind==='demo_owner' && doc.scopeType==='demo' && doc.status==='active' &&
    !doc.archived && toMillis(doc.demoExpiresAt)===expiresAtMs;
}
function verifiedCoreScope({uid,email,companyId,locationId,profile,company,location,member,authority,now}){
  if(!validId(companyId)||!validId(locationId)||!validId(uid)||!demoEmail.test(email||''))return null;
  const t=toMillis(profile?.demoExpiresAt), createdMs=t-DEMO_DURATION_MS;
  if(!Number.isSafeInteger(t)||!Number.isSafeInteger(createdMs)||now<createdMs||now>=t)return null;
  if(![profile,company,location,member].every(d=>demoMarker(d,t)))return null;
  if(profile.uid!==uid||profile.email!==email||profile.role!=='owner'||profile.subscriptionStatus!=='demo'||
      profile.companyId!==companyId||profile.organizationId!==companyId||profile.locationId!==locationId||profile.primaryLocationId!==locationId||
      member.userId!==uid||member.uid!==uid||member.companyId!==companyId||member.organizationId!==companyId||member.locationId!==locationId||
      company.id!==companyId||company.companyId!==companyId||company.organizationId!==companyId||company.createdBy!==uid||company.demoCreatedBy!==uid||
      location.id!==locationId||location.companyId!==companyId||location.organizationId!==companyId||location.locationId!==locationId||
      location.createdBy!==uid||location.demoCreatedBy!==uid)return null;
  // The new core .106 seeds this server-owned membership; the guest cannot extend expiry or spoof another location.
  if(authority?.uid!==uid||authority.companyId!==companyId||authority.organizationId!==companyId||authority.locationId!==locationId||
      authority.status!=='active'||authority.role!=='owner'||authority.enabled!==true||authority.canControl!==true||authority.revokedAt!=null||
      authority.isDemo!==true||authority.ownerKind!=='demo_owner'||toMillis(authority.demoExpiresAt)!==t)return null;
  const validSeed=seed=>seed?.version===1&&seed.createdMs===createdMs&&seed.expiresAtMs===t;
  // Only the server-owned authority marker grants a new expanded projection. Company metadata alone is client-editable.
  // Genuine .106 sessions remain readable even if their own harmless company metadata changed.
  const projectionEnabled=validSeed(authority.demoScenario)&&validSeed(company?.demoScenario);
  return {companyId,locationId,createdMs,expiresAtMs:t,projectionEnabled};
}
function verifiedScope(args){const scope=verifiedCoreScope(args);return scope?.projectionEnabled?scope:null;}
function buildDemoProjection(scope,now){
  const {companyId,locationId,createdMs,expiresAtMs}=scope;
  const ids=x=>scoped(scope,x), at=n=>createdMs+n*MIN;
  if(now<createdMs||now>=expiresAtMs) return null;
  const employee=(id,name,role)=>({id:ids(id),name,role});
  const employees=[employee('lea','Lea Holm','Køkkenmedarbejder'),employee('omar','Omar Mikkelsen','Aftenvagt'),employee('nina','Nina Larsen','Køkkenleder')];
  const shift=(key,emp,start,end,attendance)=>({companyId,locationId,id:ids(key),employeeKey:emp.id,employeeName:emp.name,startMs:at(start),endMs:at(end),attendance});
  const shifts=[shift('shift_lea',employees[0],-90,15,'clocked-in'),
    shift('shift_omar',employees[1],15,255,'scheduled'),shift('shift_nina',employees[2],165,345,'scheduled')];
  const current=shifts.filter(s=>s.startMs<=now&&now<s.endMs);
  const next=shifts.filter(s=>s.startMs>now).slice(0,1);
  const work=(id,kind,title,status,deadlineMs)=>({companyId,locationId,id:ids(id),kind,title,status,deadlineMs});
  const inventory=[
    {id:ids('tomato'),name:'Tomater',quantity:22,unit:'kg',costOrePerUnit:1800},
    {id:ids('onion'),name:'Løg',quantity:9,unit:'kg',costOrePerUnit:1100},
    {id:ids('cream'),name:'Fløde',quantity:5,unit:'l',costOrePerUnit:2500},
    {id:ids('oil'),name:'Olie',quantity:3,unit:'l',costOrePerUnit:4200}
  ];
  const portions=20;
  const ingredients=[5,2,1,.1].map((amount,i)=>({inventoryId:inventory[i].id,name:inventory[i].name,amount,unit:inventory[i].unit}));
  const costOre=ingredients.reduce((sum,item,i)=>sum+Math.round(item.amount*inventory[i].costOrePerUnit),0);
  const recipe={id:ids('tomato_soup'),name:'Tomatsuppe',portions,ingredients,allergens:['Mælk'],costOre};
  const posPriceOre=6900,soldPortions=2,totalOre=soldPortions*posPriceOre,netOre=Math.round(totalOre/1.25);
  return {version:1,source:'demo-example',demo:true,companyId,locationId,generatedAtMs:now,expiresAtMs,current,next,
    responsibleShiftId:current.some(s=>s.id===shifts[0].id)?shifts[0].id:null,
    work:[work('routine_clean','routine','Rengøring – arbejdsbord','pending',at(35)),
      {...work('deviation_fridge','deviation','Køleskab 1 – kontrol af afvigelse','open',at(25)),action:'Varer flyttet; ny måling og opfølgning afventer.'},
      {...work('cooling_soup','timed-control','Nedkøling – tomatsuppe','in-progress',at(100)),startedAtMs:at(-20),originalResponsibleShiftId:shifts[0].id}],
    demoExamples:{label:'Fiktive demodata – ingen rigtige betalinger, bogføringer eller personaledata',employees,
      recipes:[recipe],menuPlans:[{id:ids('menu_lunch'),title:'Dagens frokost',meal:'Tomatsuppe',recipeId:recipe.id,portions}],
      inventory,costing:[{recipeId:recipe.id,portionCostOre:Math.round(costOre/portions),salePriceOre:posPriceOre}],
      pos:[{id:ids('sale_preview'),label:'2 × tomatsuppe',totalOre,status:'demo-preview'}],
      accounting:[{id:ids('sales_preview'),label:'Salgsindtægt (forslag)',amountOre:netOre,status:'demo-preview'},
        {id:ids('vat_preview'),label:'Moms (forslag)',amountOre:totalOre-netOre,status:'demo-preview'}]
    }
  };
}
async function loadAuthorizedDemoScope(db,{uid,email,companyId,locationId},now=Date.now()){
  if(!demoEmail.test(email||'')||![uid,companyId,locationId].every(validId))return null;
  const c=db.collection('companies').doc(companyId),loc=c.collection('locations').doc(locationId);
  const [profile,company,location,member,authority]=await Promise.all([
    db.collection('users').doc(uid).get(), c.get(),loc.get(),c.collection('members').doc(uid).get(),
    loc.collection('routine_control_memberships_by_uid').doc(uid).get()
  ]);
  if(![profile,company,location,member,authority].every(s=>s.exists))return null;
  return verifiedCoreScope({uid,email,companyId,locationId,profile:profile.data(),company:company.data(),location:location.data(),member:member.data(),authority:authority.data(),now});
}
async function loadAuthorizedDemoProjection(db,args,now=Date.now()){
  const scope=await loadAuthorizedDemoScope(db,args,now);
  return scope?.projectionEnabled?buildDemoProjection(scope,now):null;
}
// The existing assertStartDayAccess now returns the profile it already read and authorized.
// An expired or email-changed demo identity is denied before expensive base snapshot reads.
async function verifyDashboardDemo(db,{uid,email,companyId,locationId,accessProfile},now=Date.now()){
  const demoLike=demoEmail.test(email||'')||legacyDemoEmail.test(email||'')||
    accessProfile?.isDemo===true||accessProfile?.demoMode===true||accessProfile?.ownerKind==='demo_owner';
  if(!demoLike)return {allowed:true,projection:null,demoScope:false};
  // Legacy guest sessions created before the permanent fixture remain functional until their original expiry.
  if(legacyDemoEmail.test(email||'')){
    const p=accessProfile;
    const valid=p?.uid===uid&&p.email===email&&p.companyId===companyId&&p.locationId===locationId&&
      p.primaryLocationId===locationId&&p.isDemo===true&&p.demoMode===true&&p.status==='active'&&
      p.subscriptionStatus==='demo'&&!p.archived&&toMillis(p.demoExpiresAt)>now;
    return {allowed:valid===true,projection:null,demoScope:valid===true};
  }
  const scope=await loadAuthorizedDemoScope(db,{uid,email,companyId,locationId},now);
  return {allowed:scope!==null,projection:scope?.projectionEnabled?buildDemoProjection(scope,now):null,demoScope:scope!==null};
}
module.exports={sessionCredential,allowedDemoOrigin,localDateKey,namespaceEquipment,seedMetadata,verifiedCoreScope,verifiedScope,buildDemoProjection,loadAuthorizedDemoScope,loadAuthorizedDemoProjection,verifyDashboardDemo};

