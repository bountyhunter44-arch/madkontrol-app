'use strict';
// Private source-side service adapter. Do not expose a callable before exact live membership/entitlement/entrypoint review.
const moduleKey=Object.freeze({opskrifter:'recipes',menuplaner:'menu',kalkulation:'calculation'});
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(v);
function fail(code,message){const e=new Error(message);e.code=code;throw e;}
function parse(data){
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!=='companyId,consumer,itemIds,locationId'||!id(data.companyId)||!id(data.locationId)||!Object.hasOwn(moduleKey,data.consumer)||!Array.isArray(data.itemIds)||!data.itemIds.length||data.itemIds.length>100||!data.itemIds.every(id)||new Set(data.itemIds).size!==data.itemIds.length)fail('invalid-argument','Ugyldig lagertilgang.');
 return {companyId:data.companyId,locationId:data.locationId,consumer:data.consumer,itemIds:[...data.itemIds]};
}
function nonDemo(d){return d&&d.isDemo!==true&&d.demoMode!==true&&d.isDemoScope!==true&&d.ownerKind!=='demo_owner'&&d.subscriptionStatus!=='demo';}
async function authorizePaidScopeInTransaction(db,tx,auth,request,{requireInventory=true,requireRecipes=false}={}){
 // Canonical existing UID membership (server-only company members); no email lookup or trusted client profile scope.
 if(!auth?.uid||!id(auth.uid)||auth.token?.station===true||auth.token?.stationMode===true||auth.token?.stationSessionId||auth.token?.actorType==='station'||auth.token?.demo===true||typeof auth.token?.email==='string'&&/^demo_/i.test(auth.token.email))fail('unauthenticated','Personlig login kræves.');
 const {companyId,locationId,consumer}=request,company=db.collection('companies').doc(companyId);
  const [profile,companySnap,location,member,subscription]=await tx.getAll(db.collection('users').doc(auth.uid),company,company.collection('locations').doc(locationId),company.collection('members').doc(auth.uid),company.collection('subscriptions').doc('current'));
  const p=profile.data(),c=companySnap.data(),l=location.data(),m=member.data(),sub=subscription.data();
  if(!nonDemo(p)||p.status!=='active'||!nonDemo(c)||c.archived===true||c.registrationWriteLocked===true||['locked','archived'].includes(c.accessStatus)||!nonDemo(l)||l.archived===true||!nonDemo(m)||m.status!=='active'||(m.uid||m.userId)!==auth.uid||m.uid!==undefined&&m.uid!==auth.uid||m.userId!==undefined&&m.userId!==auth.uid||m.companyId!==companyId||typeof m.organizationId==='string'&&m.organizationId!==companyId||!['owner','hq_admin','location_manager','admin','manager','employee'].includes(m.role))fail('permission-denied','Ingen aktiv medlemsadgang til virksomhed/lokation.');
  const ids=new Set([...(Array.isArray(m.locationIds)?m.locationIds:[]),m.locationId,m.primaryLocationId].filter(id));if(!ids.has(locationId))fail('permission-denied','Lokationsadgang mangler.');
  // Existing subscriptions/current is server controlled, unlike legacy company quick list; no demo/trial/admin override treated as paid.
  if(!sub||!['active','paid'].includes(sub.status)||!Array.isArray(sub.selectedModules)||(requireInventory&&!sub.selectedModules.includes('lagerkontrol'))||!sub.selectedModules.includes(moduleKey[consumer])||(requireRecipes&&!sub.selectedModules.includes('recipes')))fail('permission-denied','Begge købte moduler skal være aktive.');
  return {role:m.role,modules:[...sub.selectedModules]};
}
async function authorizePaidScope(db,auth,request){await db.runTransaction(tx=>authorizePaidScopeInTransaction(db,tx,auth,request));return true;}
function verifyResponse(request,response){
 if(!response||response.companyId!==request.companyId||response.locationId!==request.locationId||response.consumer!==request.consumer||!Array.isArray(response.items)||response.items.length!==request.itemIds.length||response.items.some((x,i)=>x.itemId!==request.itemIds[i]))fail('failed-precondition','Lagerets svar matcher ikke den godkendte virksomhed/lokation.');
 return response;
}
async function readPaidInventoryForModule({db,auth,data,transport}){
 if(typeof transport!=='function')fail('failed-precondition','Lagerforbindelsen er ikke konfigureret.');
 const request=parse(data);await authorizePaidScope(db,auth,request);
 const response=verifyResponse(request,await transport(request));
 // Recheck local membership and paid subscription after I/O to avoid exposing revoked scope.
 await authorizePaidScope(db,auth,request);return response;
}
const expectedRoute='https://us-central1-madkontrollen-inventory.cloudfunctions.net/getPaidInventoryCostProjectionV1'; // planned route shape only; not verified live.
function createInventoryProjectionTransport({enabled=false,endpoint,audience,authFactory}={}){
 if(!enabled)return async()=>fail('failed-precondition','Lagerforbindelsen er slået fra.');
 if(endpoint!==expectedRoute||audience!==endpoint)fail('failed-precondition','Ugyldig konfigureret lagerforbindelse.');
 const getAuth=authFactory||(()=>new (require('google-auth-library').GoogleAuth)());
 return async(request)=>{const auth=getAuth(),client=await auth.getIdTokenClient(audience);const r=await client.request({url:endpoint,method:'POST',data:request,headers:{'Content-Type':'application/json'},timeout:20000,retry:false,maxRedirects:0});return r.data;};
}
module.exports={moduleKey,authorizePaidScope,authorizePaidScopeInTransaction,readPaidInventoryForModule,createInventoryProjectionTransport};
