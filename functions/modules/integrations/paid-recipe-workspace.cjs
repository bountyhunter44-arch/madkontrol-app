'use strict';
const crypto=require('node:crypto');
const {moduleKey,authorizePaidScopeInTransaction,readPaidInventoryForModule}=require('./paid-inventory-projection.cjs');
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(x);
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.trim().length<=max;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const fail=(code,message)=>{let e=new Error(message);e.code=code;throw e;};
const canon=v=>Array.isArray(v)?v.map(canon):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canon(v[k])])):v;
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(canon(v))).digest('hex');
const scopeOf=d=>{if(!d||!id(d.companyId)||!id(d.locationId)||!Object.hasOwn(moduleKey,d.consumer))fail('invalid-argument','Ugyldigt modul eller arbejdsområde.');return {companyId:d.companyId,locationId:d.locationId,consumer:d.consumer};};
const editRoles=new Set(['owner','hq_admin','location_manager','admin','manager']);
const empty=()=>({recipes:[],menus:[],manualMenus:[],costPlans:[]});
const {parseIndependentPlan}=require('./paid-independent-plan.cjs');
function parseRecipe(r){
 if(!exact(r,['id','name','category','description','yieldPortions','ingredients'])||!id(r.id)||!text(r.name,100)||!text(r.category,80)||typeof r.description!=='string'||r.description.length>1000||!Number.isSafeInteger(r.yieldPortions)||r.yieldPortions<1||r.yieldPortions>100000||!Array.isArray(r.ingredients)||!r.ingredients.length||r.ingredients.length>50)fail('invalid-argument','Ugyldig opskrift.');
 const seen=new Set();const ingredients=r.ingredients.map(x=>{
  if(!exact(x,['ingredientId','name','inventoryItemId','quantity','unit'])||!id(x.ingredientId)||seen.has(x.ingredientId)||!text(x.name,100)||x.inventoryItemId!==null&&!id(x.inventoryItemId)||typeof x.quantity!=='number'||!Number.isFinite(x.quantity)||x.quantity<=0||x.quantity>1e8||!['g','kg','ml','l','pcs','stk'].includes(x.unit))fail('invalid-argument','Ugyldig råvare.');
  seen.add(x.ingredientId);const amount=x.quantity*(['kg','l'].includes(x.unit)?1000:1),q=Math.round(amount);if(!Number.isSafeInteger(q)||q<1||Math.abs(q-amount)>1e-6)fail('invalid-argument','Råvare skal angives i hele gr/ml/stk.');
  return {...x,name:x.name.trim()};
 });
 return {...r,name:r.name.trim(),category:r.category.trim(),description:r.description.trim(),ingredients};
}
function parseMenu(m){
 if(!exact(m,['id','name','dishes'])||!id(m.id)||!text(m.name,100)||!Array.isArray(m.dishes)||!m.dishes.length||m.dishes.length>50)fail('invalid-argument','Ugyldig menuplan.');
 const seen=new Set();const dishes=m.dishes.map(x=>{if(!exact(x,['recipeId','portions'])||!id(x.recipeId)||seen.has(x.recipeId)||!Number.isSafeInteger(x.portions)||x.portions<1||x.portions>100000)fail('invalid-argument','Ugyldig menuret.');seen.add(x.recipeId);return {...x};});
 return {...m,name:m.name.trim(),dishes};
}
const baseUnit=x=>x==='kg'?'g':x==='l'?'ml':x==='stk'?'pcs':x;
function workspace(db,scope){return db.collection('paidRecipeWorkspacesV1').doc(hash([scope.companyId,scope.locationId]));}
function validateWorkspace(d,s){if(!d)return empty();if(d.companyId!==s.companyId||d.locationId!==s.locationId||!Array.isArray(d.recipes)||!Array.isArray(d.menus)||d.manualMenus!==undefined&&!Array.isArray(d.manualMenus)||d.costPlans!==undefined&&!Array.isArray(d.costPlans))fail('failed-precondition','Arbejdsområdet kan ikke bekræftes.');return {...d,manualMenus:d.manualMenus??[],costPlans:d.costPlans??[]};}
async function scopeRead(db,auth,scope){return db.runTransaction(async tx=>authorizePaidScopeInTransaction(db,tx,auth,scope,{requireInventory:false,requireRecipes:false}));}
async function loadWorkspace(db,auth,scope){
 return db.runTransaction(async tx=>{
  const authz=await authorizePaidScopeInTransaction(db,tx,auth,scope,{requireInventory:false,requireRecipes:false});
  const data=validateWorkspace((await tx.get(workspace(db,scope))).data(),scope);
  return {...scope,recipes:authz.modules.includes('recipes')?data.recipes:[],menus:scope.consumer==='menuplaner'?data.menus:[],independent:scope.consumer==='menuplaner'?data.manualMenus:scope.consumer==='kalkulation'?data.costPlans:[],recipesConnected:authz.modules.includes('recipes'),canEdit:editRoles.has(authz.role),inventoryConnected:authz.modules.includes('lagerkontrol'),legacyImported:false};
 });
}
async function readCatalog({db,auth,scope,cursor,transport}){
 if(cursor!==null&&(typeof cursor!=='string'||!/^[A-Za-z0-9_-]{1,321}$/.test(cursor)))fail('invalid-argument','Ugyldig lagerliste.');
 await db.runTransaction(tx=>authorizePaidScopeInTransaction(db,tx,auth,scope,{requireInventory:true,requireRecipes:false}));
 const r=await transport({...scope,mode:'catalog',cursor});
 if(!r||r.companyId!==scope.companyId||r.locationId!==scope.locationId||r.consumer!==scope.consumer||!Array.isArray(r.items)||r.items.length>100||r.items.some(x=>!id(x.itemId)||!['g','ml','pcs'].includes(x.unit))||r.nextCursor!==null&&(typeof r.nextCursor!=='string'||!/^[A-Za-z0-9_-]{1,321}$/.test(r.nextCursor)))fail('failed-precondition','Lagerliste kunne ikke bekræftes.');
 await db.runTransaction(tx=>authorizePaidScopeInTransaction(db,tx,auth,scope,{requireInventory:true,requireRecipes:false}));return r;
}
async function saveRecord({db,auth,scope,data,transport,FieldValue}){
 if(!editRoles.size)throw Error('Missing edit roles');
 if(!id(data.eventId)||!Number.isSafeInteger(data.expectedVersion)||data.expectedVersion<0)fail('invalid-argument','Ugyldig versionsreference.');
 const recipeMode=data.operation==='saveRecipe',menuMode=data.operation==='saveMenu',independent=!recipeMode&&!menuMode;
 if(recipeMode&&scope.consumer!=='opskrifter'||menuMode&&scope.consumer!=='menuplaner'||independent&&data.operation!==(scope.consumer==='menuplaner'?'saveManualMenu':scope.consumer==='kalkulation'?'saveCostPlan':'none'))fail('permission-denied','Forkert modul for ændringen.');
 const value=recipeMode?parseRecipe(data.value):menuMode?parseMenu(data.value):parseIndependentPlan(data.value,scope.consumer),key=recipeMode?'recipes':menuMode?'menus':scope.consumer==='menuplaner'?'manualMenus':'costPlans';
 const payloadHash=hash({scope,operation:data.operation,value,expectedVersion:data.expectedVersion});
 const authz=await scopeRead(db,auth,scope);if(!editRoles.has(authz.role))fail('permission-denied','Kun ansvarlig medarbejder må ændre opskrifter og menuplaner.');
 // Every NEW or changed binding is validated via actual protected inventory read endpoint, no browser trust.
 const bound=recipeMode?value.ingredients:independent&&scope.consumer==='kalkulation'?value.lines:[];
 const itemIds=[...new Set(bound.map(x=>x.inventoryItemId).filter(Boolean))];
 const requiresRecipes=menuMode||independent&&scope.consumer==='menuplaner'&&value.lines.some(x=>x.recipeId);
 const replay=await db.runTransaction(async tx=>{const a=await authorizePaidScopeInTransaction(db,tx,auth,scope,{requireInventory:itemIds.length>0,requireRecipes:requiresRecipes});if(!editRoles.has(a.role))fail('permission-denied','Ændringsadgang mangler.');const prior=(await tx.get(workspace(db,scope).collection('events').doc(hash([auth.uid,data.eventId])))).data();if(!prior)return null;if(prior.payloadHash!==payloadHash||prior.uid!==auth.uid||prior.companyId!==scope.companyId||prior.locationId!==scope.locationId)fail('already-exists','Registreringen er allerede brugt med andet indhold.');return {saved:true,duplicate:true,recordId:prior.recordId,version:prior.version};});if(replay)return replay;
 if(itemIds.length){
  const proj=await readPaidInventoryForModule({db,auth,data:{...scope,itemIds},transport});
  for(const x of bound.filter(x=>x.inventoryItemId)){
   const item=proj.items.find(i=>i.itemId===x.inventoryItemId);
   if(!item||item.unit!==baseUnit(x.unit))fail('failed-precondition','Råvaren passer ikke til den valgte lagerenhed.');
  }
 }
 return db.runTransaction(async tx=>{
  const a=await authorizePaidScopeInTransaction(db,tx,auth,scope,{requireInventory:itemIds.length>0,requireRecipes:requiresRecipes});if(!editRoles.has(a.role))fail('permission-denied','Ændringsadgang mangler.');
  const ref=workspace(db,scope),eventRef=ref.collection('events').doc(hash([auth.uid,data.eventId]));
  const [w,e]=await tx.getAll(ref,eventRef);const old=validateWorkspace(w.data(),scope),prior=e.data();
  if(prior){if(prior.payloadHash!==payloadHash||prior.uid!==auth.uid||prior.companyId!==scope.companyId||prior.locationId!==scope.locationId)fail('already-exists','Registreringen er allerede brugt med andet indhold.');return {saved:true,duplicate:true,recordId:prior.recordId,version:prior.version};}
  const index=old[key].findIndex(x=>x.id===value.id),existing=index<0?null:old[key][index];
  if((existing?.version??0)!==data.expectedVersion)fail('aborted','Arbejdsområdet er opdateret. Genindlæs før du gemmer.');
  if(!existing&&old[key].length>=50)fail('resource-exhausted','Arbejdsområdets første version understøtter 50 poster.');
  if(requiresRecipes&&(menuMode?value.dishes:value.lines.filter(x=>x.recipeId)).some(x=>!old.recipes.some(r=>r.id===x.recipeId)))fail('failed-precondition','Menuen henviser til en ukendt opskrift.');
  const record={...value,version:data.expectedVersion+1},nextList=[...old[key]];if(index<0)nextList.push(record);else nextList[index]=record;
  const next={companyId:scope.companyId,locationId:scope.locationId,recipes:old.recipes,menus:old.menus,manualMenus:old.manualMenus,costPlans:old.costPlans,[key]:nextList};
  if(Buffer.byteLength(JSON.stringify(next),'utf8')>500000)fail('resource-exhausted','Arbejdsområdet er for stort.');
  tx.set(ref,{...next,updatedAt:FieldValue.serverTimestamp()});tx.create(eventRef,{companyId:scope.companyId,locationId:scope.locationId,uid:auth.uid,eventId:data.eventId,payloadHash,recordId:record.id,version:record.version,kind:key,record,at:FieldValue.serverTimestamp()});
  return {saved:true,duplicate:false,recordId:record.id,version:record.version};
 });
}
async function handlePaidRecipeWorkspace({db,auth,data,transport,FieldValue}){
 const scope=scopeOf(data);
 if(data.operation==='load'&&exact(data,['operation','companyId','locationId','consumer']))return loadWorkspace(db,auth,scope);
 if(data.operation==='catalog'&&exact(data,['operation','companyId','locationId','consumer','cursor']))return readCatalog({db,auth,scope,cursor:data.cursor,transport});
 if(data.operation==='projection'&&exact(data,['operation','companyId','locationId','consumer','itemIds'])){
  await scopeRead(db,auth,scope);
  const r=await readPaidInventoryForModule({db,auth,data:{...scope,itemIds:data.itemIds},transport});await scopeRead(db,auth,scope);return r;
 }
 if(['saveRecipe','saveMenu','saveManualMenu','saveCostPlan'].includes(data.operation)&&exact(data,['operation','companyId','locationId','consumer','eventId','expectedVersion','value']))return saveRecord({db,auth,scope,data,transport,FieldValue});
 fail('invalid-argument','Ukendt handling i arbejdsområdet.');
}
module.exports={handlePaidRecipeWorkspace};
