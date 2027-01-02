'use strict';
// To be installed ONLY in the authenticated central demo reducer.
// Does not import Firebase, paid functions, consumer entitlements or payment.
const crypto=require('node:crypto');
const {parseIndependentPlan}=require('./paid-independent-plan.cjs');
const allowed=['gluten','krebsdyr','æg','fisk','jordnødder','soja','mælk','nødder','selleri','sennep','sesamfrø','svovldioxid og sulfitter','lupin','bløddyr'];
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,140}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.trim().length<=max;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const fail=(code,message)=>{let e=Error(message);e.code=code;throw e;};
const check=(x,message,code='invalid-argument')=>{if(!x)fail(code,message);};
const version=x=>Number.isSafeInteger(x)&&x>=0;
const positive=(x,max)=>Number.isSafeInteger(x)&&x>0&&x<=max;
const baseUnit=x=>x==='kg'?'g':x==='l'?'ml':x==='stk'?'pcs':x;
const unit=x=>x==='stk'?'pcs':x;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const specList=x=>Array.isArray(x)&&x.length<=14&&new Set(x).size===x.length&&x.every(a=>allowed.includes(a));
function ensureRecipeFamily(s){
 check(s?.scope?.scenarioVersion===1&&s.scope.uid&&s.scope.companyId&&s.scope.locationId,'Kun aktivt fiktivt demoscope','permission-denied');
 if(s.recipeFamily)return false;
 const prefix=s.scope.companyId+'_'+s.scope.locationId+'_';
 const initial={tomato:[],onion:[],cream:['mælk'],oil:[]};
 s.recipeFamily={recipes:{},menus:{},independent:{menuplaner:[],kalkulation:[]},specifications:s.ingredients.filter(i=>i.id.startsWith(prefix)&&Object.hasOwn(initial,i.id.slice(prefix.length))).map(i=>({itemId:i.id,revision:1,allergens:initial[i.id.slice(prefix.length)],source:'fiktiv-demo-specifikation'}))};
 return true;
}
function item(s,id){return s.ingredients.find(i=>i.id===id);}
function spec(s,id){return s.recipeFamily.specifications.find(i=>i.itemId===id);}
function canonicalSignature(r){return hash({id:r.id,name:r.name,yieldPortions:r.yieldPortions,ingredients:r.ingredients,allergens:r.allergens});}
function stateRecipe(s,recipeId){return s.recipes.find(r=>r.id===recipeId);}
function mapRecipe(s,r){
 const rec=Object.hasOwn(s.recipeFamily.recipes,r.id)?s.recipeFamily.recipes[r.id]:null;
 if(rec&&rec.canonicalSignature===canonicalSignature(r))return rec;
 return {id:r.id,name:r.name,category:'Demo',description:'Fiktiv opskrift',yieldPortions:r.yieldPortions,ingredients:r.ingredients.map((l,i)=>({ingredientId:'line_'+i,inventoryItemId:l.ingredientId,name:item(s,l.ingredientId)?.name||'Ukendt råvare',quantity:l.quantityBase,unit:unit(item(s,l.ingredientId)?.unit)})),version:rec?rec.version+1:1,review:null,canonicalSignature:canonicalSignature(r)};
}
function recipeRows(s){
 const rows=s.recipes.map(r=>mapRecipe(s,r));
 for(const r of Object.values(s.recipeFamily.recipes))if(!stateRecipe(s,r.id)&&r.canonicalSignature===null)rows.push(r);
 return rows;
}
function menuRows(s){
 return s.menus.map(m=>{const r=Object.hasOwn(s.recipeFamily.menus,m.id)?s.recipeFamily.menus[m.id]:null;return r&&r.canonicalSignature===hash({id:m.id,name:m.name,recipeId:m.recipeId,portions:m.portions})?r:{id:m.id,name:m.name,dishes:[{recipeId:m.recipeId,portions:m.portions}],version:r?r.version+1:1};});
}
function reviewSignature(s,r){return hash({name:r.name,description:r.description,category:r.category,yieldPortions:r.yieldPortions,ingredients:r.ingredients.map(l=>({...l,spec:spec(s,l.inventoryItemId)||null}))});}
function reviewInfo(s,r){
 const specs=r.ingredients.map(l=>spec(s,l.inventoryItemId)),known=specs.every(Boolean);
 const allergens=[...new Set(specs.flatMap(x=>x?.allergens||[]))].sort();
 return {reviewed:known&&r.review?.signature===reviewSignature(s,r),complete:known,allergens,specifications:r.ingredients.map((l,i)=>({name:l.name,revision:specs[i]?.revision??null,allergens:specs[i]?.allergens??null}))};
}
function projectRecipeFamily(s){
 ensureRecipeFamily(s);
 return {recipes:recipeRows(s).map(r=>({...r,reviewInfo:{...reviewInfo(s,r),signature:reviewSignature(s,r)}})),menus:menuRows(s),independent:s.recipeFamily.independent,specifications:s.recipeFamily.specifications};
}
function cleanRecipe(s,v){
 check(exact(v,['id','name','category','description','yieldPortions','ingredients'])&&id(v.id)&&text(v.name,100)&&text(v.category,80)&&typeof v.description==='string'&&v.description.length<=1000&&positive(v.yieldPortions,1000)&&Array.isArray(v.ingredients)&&v.ingredients.length>0&&v.ingredients.length<=30,'Ugyldig demoopskrift');
 const seen=new Set(),bindings=new Set();
 const ingredients=v.ingredients.map(l=>{
  check(exact(l,['ingredientId','name','inventoryItemId','quantity','unit'])&&id(l.ingredientId)&&!seen.has(l.ingredientId)&&text(l.name,100)&&['g','kg','ml','l','pcs','stk'].includes(l.unit)&&Number.isFinite(l.quantity)&&l.quantity>0,'Ugyldig demoråvare');seen.add(l.ingredientId);
  const base=l.quantity*(['kg','l'].includes(l.unit)?1000:1),q=Math.round(base);check(positive(q,1e8)&&Math.abs(q-base)<1e-6,'Ugyldig grundmængde');
  if(l.inventoryItemId!==null){const i=item(s,l.inventoryItemId);check(id(l.inventoryItemId)&&i&&unit(i.unit)===baseUnit(l.unit)&&!bindings.has(i.id),'Ugyldig eller dobbelt lagerbinding');bindings.add(i.id);}
  return {...l,name:l.name.trim()};
 });
 return {...v,name:v.name.trim(),category:v.category.trim(),description:v.description.trim(),ingredients};
}
function put(list,value){const idx=list.findIndex(x=>x.id===value.id);if(idx<0){check(list.length<50,'Demoens antal poster er nået','resource-exhausted');list.push(value);}else list[idx]=value;}
function applyRecipeFamilyCommand(s,p,stamp){
 ensureRecipeFamily(s);
 check(stamp?.actorUid===s.scope.uid&&Number.isFinite(stamp.atMs)&&stamp.atMs<s.scope.expiresAtMs,'Demoidentitet eller udløb er ugyldigt','permission-denied');
 check(exact(p,['operation','consumer','expectedVersion','value'])&&['opskrifter','menuplaner','kalkulation'].includes(p.consumer)&&version(p.expectedVersion),'Ugyldig demo-kommando');
 const v=p.value,op=p.operation;
 if(op==='saveRecipe'){
  check(p.consumer==='opskrifter','Forkert demomodul','permission-denied');
  const clean=cleanRecipe(s,v),old=recipeRows(s).find(x=>x.id===v.id);
  check((old?.version??0)===p.expectedVersion,'Demoopskriften er ændret; genindlæs','aborted');check(old||recipeRows(s).length<50,'Demoen har nået grænsen','resource-exhausted');
  const bound=clean.ingredients.every(l=>l.inventoryItemId!==null);
  const linked=s.products.some(x=>x.recipeId===v.id);
  check(bound||!linked,'En POS-opskrift må ikke mangle lagerbinding','failed-precondition');
  let signature=null;
  if(bound){const r={id:v.id,name:clean.name,yieldPortions:clean.yieldPortions,ingredients:clean.ingredients.map(l=>({ingredientId:l.inventoryItemId,quantityBase:Math.round(l.quantity*(['kg','l'].includes(l.unit)?1000:1))})),allergens:[...new Set(clean.ingredients.flatMap(l=>spec(s,l.inventoryItemId)?.allergens||[]))],allergenStatus:'requires_review',...stamp};put(s.recipes,r);signature=canonicalSignature(r);}
  else {const ix=s.recipes.findIndex(x=>x.id===v.id);if(ix>=0)s.recipes.splice(ix,1);}
  // An edit invalidates the review even when the previous label was reviewed.
  s.recipeFamily.recipes[v.id]={...clean,version:p.expectedVersion+1,review:null,canonicalSignature:signature};
  return v.id;
 }
 if(op==='saveMenu'){
  check(p.consumer==='menuplaner','Forkert demomodul','permission-denied');
  check(exact(v,['id','name','dishes'])&&id(v.id)&&text(v.name,100)&&Array.isArray(v.dishes)&&v.dishes.length>0&&v.dishes.length<=30,'Ugyldig demomenu');
  const ids=new Set(),recipeIds=new Set(recipeRows(s).map(r=>r.id));for(const d of v.dishes){check(exact(d,['recipeId','portions'])&&recipeIds.has(d.recipeId)&&!ids.has(d.recipeId)&&positive(d.portions,10000),'Ugyldig menuret');ids.add(d.recipeId);}
  const old=menuRows(s).find(m=>m.id===v.id);check((old?.version??0)===p.expectedVersion,'Demomenuen er ændret; genindlæs','aborted');
  const first=v.dishes[0],m={id:v.id,name:v.name.trim(),recipeId:first.recipeId,portions:first.portions,...stamp};put(s.menus,m);s.recipeFamily.menus[v.id]={...v,name:m.name,version:p.expectedVersion+1,canonicalSignature:hash({id:m.id,name:m.name,recipeId:m.recipeId,portions:m.portions})};return v.id;
 }
 if(op==='saveManualMenu'||op==='saveCostPlan'){
  check((op==='saveManualMenu'&&p.consumer==='menuplaner')||(op==='saveCostPlan'&&p.consumer==='kalkulation'),'Forkert demomodul','permission-denied');
  const value=parseIndependentPlan(v,p.consumer),rows=s.recipeFamily.independent[p.consumer],old=rows.find(x=>x.id===value.id);
  check((old?.version??0)===p.expectedVersion,'Demoplanen er ændret; genindlæs','aborted');
  for(const l of value.lines){if(l.source==='recipe')check(recipeRows(s).some(r=>r.id===l.recipeId),'Ukendt demoopskrift');if(l.source==='inventory')check(item(s,l.inventoryItemId)&&unit(item(s,l.inventoryItemId).unit)===l.unit,'Ugyldig demolagerbinding');}
  put(rows,{...value,version:p.expectedVersion+1});return value.id;
 }
 if(op==='reviewAllergens'){
  check(p.consumer==='opskrifter'&&exact(v,['id','signature'])&&id(v.id)&&typeof v.signature==='string','Ugyldig gennemgang');
  const r=recipeRows(s).find(x=>x.id===v.id);check(r&&r.version===p.expectedVersion,'Demoopskriften er ændret; genindlæs','aborted');
  check(reviewInfo(s,r).complete&&reviewSignature(s,r)===v.signature,'Specifikation er mangelfuld eller ændret; genindlæs','failed-precondition');
  const c=stateRecipe(s,r.id);
  if(c){c.allergens=reviewInfo(s,r).allergens;c.allergenStatus='fictitious_review_only';r.canonicalSignature=canonicalSignature(c);}
  const next={...r,version:r.version+1,review:{signature:v.signature,atMs:stamp.atMs,actorUid:stamp.actorUid,source:'fiktiv-gennemgang'}};
  s.recipeFamily.recipes[r.id]=next;return r.id;
 }
 if(op==='changeSpecification'){
  check(p.consumer==='opskrifter'&&exact(v,['id','allergens'])&&id(v.id)&&item(s,v.id)&&specList(v.allergens),'Ugyldig fiktiv specifikation');
  const old=spec(s,v.id);check((old?.revision??0)===p.expectedVersion,'Specifikationen er ændret; genindlæs','aborted');
  const next={itemId:v.id,revision:p.expectedVersion+1,allergens:v.allergens.slice().sort(),source:'fiktiv-demo-specifikation'};
  if(old)s.recipeFamily.specifications[s.recipeFamily.specifications.indexOf(old)]=next;else s.recipeFamily.specifications.push(next);
  // Never preserve obsolete allergens in the shared POS recipe projection.
  for(const r of recipeRows(s).filter(r=>r.ingredients.some(l=>l.inventoryItemId===v.id))){const c=stateRecipe(s,r.id);if(c){c.allergens=reviewInfo(s,r).allergens;c.allergenStatus='requires_review';r.canonicalSignature=canonicalSignature(c);}s.recipeFamily.recipes[r.id]={...r,version:r.version+1,review:null};}
  return v.id;
 }
 fail('invalid-argument','Ukendt opskriftshandling');
}
module.exports={ensureRecipeFamily,projectRecipeFamily,applyRecipeFamilyCommand,reviewSignature};
