'use strict';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(x);
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.trim().length<=max;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const fail=()=>{const e=new Error('Ugyldig selvstændig plan eller prisdokumentation.');e.code='invalid-argument';throw e;};
function parseIndependentPlan(p,consumer){
 if(!exact(p,['id','name','lines'])||!id(p.id)||!text(p.name,100)||!Array.isArray(p.lines)||!p.lines.length||p.lines.length>50)fail();
 const menu=consumer==='menuplaner';if(!menu&&consumer!=='kalkulation')fail();
 const seen=new Set(),lines=p.lines.map(l=>{
  if(!exact(l,['lineId','name','quantity','unit','manualPriceMinor','manualEvidence','recipeId','inventoryItemId','source'])||!id(l.lineId)||seen.has(l.lineId)||!text(l.name,100)||!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>(menu?100000:1000000)||!(menu?['portion']:['g','ml','pcs']).includes(l.unit)||l.manualPriceMinor!==null&&(!Number.isSafeInteger(l.manualPriceMinor)||l.manualPriceMinor<0||l.manualPriceMinor>100000000)||typeof l.manualEvidence!=='string'||l.manualEvidence.length>200||l.manualPriceMinor!==null&&!text(l.manualEvidence,200)||l.recipeId!==null&&(!menu||!id(l.recipeId))||l.inventoryItemId!==null&&(menu||!id(l.inventoryItemId))||!['manual',menu?'recipe':'inventory'].includes(l.source)||l.source==='recipe'&&!l.recipeId||l.source==='inventory'&&!l.inventoryItemId||l.source==='manual'&&(l.recipeId!==null||l.inventoryItemId!==null))fail();
  seen.add(l.lineId);return {...l,name:l.name.trim(),manualEvidence:l.manualEvidence.trim()};
 });return {...p,name:p.name.trim(),lines};
}
module.exports={parseIndependentPlan};
