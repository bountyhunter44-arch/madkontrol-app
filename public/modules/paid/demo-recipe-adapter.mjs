// The only transport used on the demo route is the authenticated Madkontrollen demo gateway.
const modes=['opskrifter','menuplaner','kalkulation'];
function fail(message,code='failed-precondition'){let e=Error(message);e.code=code;throw e;}
const positive=n=>Number.isSafeInteger(n)&&n>=0;
const unit=u=>u==='stk'?'pcs':u;
const itemRow=i=>({itemId:i.id,name:i.name,unit:unit(i.unit),availableBase:i.quantityBase});
export function demoStockPrice(i){
 if(!positive(i.quantityBase)||!positive(i.stockValueMinor)||!positive(i.unitCostMinorPer1000))return null;
 if(i.quantityBase>0&&i.stockValueMinor>0)return {kind:'demo_weighted_stock_net',currency:'DKK',unit:unit(i.unit),netMinor:i.stockValueMinor,quantityBase:i.quantityBase};
 // A freshly created empty item has no known price, never interpret initial zero as confirmed.
 if(i.quantityBase===0&&i.unitCostMinorPer1000>0)return {kind:'demo_weighted_stock_net',currency:'DKK',unit:unit(i.unit),netMinor:i.unitCostMinorPer1000,quantityBase:1000};
 return null;
}
export async function openDemoRecipeSession({mode,client,onScope,onInvalid}){
 if(!modes.includes(mode))throw Error('Ugyldigt demomodul');
 let dead=false;
 const first=await client.snapshot(),scope=first.scope,pin=[scope.uid,scope.companyId,scope.locationId,scope.expiresAtMs].join('|');
 if(!scope.uid||!scope.companyId||!scope.locationId||scope.scenarioVersion!==1||!Number.isSafeInteger(scope.expiresAtMs)||Date.now()>=scope.expiresAtMs)fail('Demo er udløbet','permission-denied');
 const validate=s=>{
  const x=s?.scope;
  if(dead||!x||[x.uid,x.companyId,x.locationId,x.expiresAtMs].join('|')!==pin||Date.now()>=x.expiresAtMs)fail('Demo er udløbet eller scope er ændret','permission-denied');
  if(!s.recipeFamily||!Array.isArray(s.recipeFamily.recipes)||!Array.isArray(s.ingredients))fail('Opskriftsdemoens serverudvidelse mangler; intet er gemt');
  return s;
 };
 validate(first);
 const scoped={companyId:scope.companyId,locationId:scope.locationId,consumer:mode,demo:true};
 const cleanup=client.watchScope(reason=>{dead=true;onInvalid(reason);});
 try{
 await onScope({companyId:scope.companyId,locationId:scope.locationId,demo:true},async request=>{
  if(dead||Date.now()>=scope.expiresAtMs||request.companyId!==scope.companyId||request.locationId!==scope.locationId||request.consumer!==mode||request.demo!==true)fail('Forkert eller udløbet demoscope','permission-denied');
  const op=request.operation;
  if(op==='load'){
   const s=validate(await client.snapshot()),f=s.recipeFamily;
   return {...scoped,canEdit:true,inventoryConnected:true,recipesConnected:true,recipes:f.recipes,menus:mode==='menuplaner'?f.menus:[],independent:f.independent[mode]||[],specifications:f.specifications};
  }
  if(op==='catalog'){
   const s=validate(await client.snapshot());
   if(request.cursor!==null)fail('Ukendt demokatalogfortsættelse');
   return {...scoped,items:s.ingredients.map(itemRow),nextCursor:null};
  }
  if(op==='projection'){
   const s=validate(await client.snapshot());const ids=request.itemIds;
   if(!Array.isArray(ids)||new Set(ids).size!==ids.length||ids.some(x=>!s.ingredients.some(i=>i.id===x)))fail('Ugyldig demolagerreference');
   return {...scoped,items:s.ingredients.filter(i=>ids.includes(i.id)).map(i=>({...itemRow(i),price:demoStockPrice(i)}))};
  }
  if(['saveRecipe','saveMenu','saveManualMenu','saveCostPlan','reviewAllergens','changeSpecification'].includes(op)){
   const res=await client.apply({eventId:request.eventId,type:'recipe.family.command',payload:{operation:op,consumer:mode,value:request.value,expectedVersion:request.expectedVersion}});
   const s=validate(res.snapshot),r=res.receipt,v=request.value;
   if(r?.type!=='recipe.family.command'||r.eventId!==request.eventId||r.entityId!==v.id)fail('Demokvitteringen kunne ikke bekræftes');
   // Exact retries must acknowledge the original event, not assert a later record version.
   return {saved:true,recordId:v.id,version:request.expectedVersion+1,replayed:res.replayed===true};
  }
  fail('Ukendt demooperation','invalid-argument');
 });
 }catch(e){dead=true;cleanup();throw e;}
 return ()=>{dead=true;cleanup();};
}
