import test from 'node:test';
import assert from 'node:assert/strict';
import {quotePaidRecipe,quotePaidMenu} from './paid-stock-pricing.mjs';
const scope={companyId:'fake-company',locationId:'fake-location',consumer:'kalkulation'};
const price=(netMinor,quantityBase,unit)=>({kind:'latest_attested_purchase_net',currency:'DKK',netMinor,quantityBase,unit,receiptId:'posted-receipt',lineIds:['posted-line'],proofIds:['p-proof'],postedAt:'2026-12-29T22:00:00.000Z'});
const projection={...scope,items:[{itemId:'tomato',unit:'g',availableBase:19500,price:price(1001,1000,'g')},{itemId:'cream',unit:'ml',availableBase:3900,price:price(2000,1000,'ml')},{itemId:'piece',unit:'pcs',availableBase:5,price:price(301,2,'pcs')}]};
const recipe={id:'soup',yieldPortions:2,ingredients:[{ingredientId:'legacy-tomato',inventoryItemId:'tomato',quantity:.5,unit:'kg'},{ingredientId:'legacy-cream',inventoryItemId:'cream',quantity:.1,unit:'l'},{ingredientId:'legacy-piece',inventoryItemId:'piece',quantity:1,unit:'stk'}]};
test('same canonical purchase price ratio and kg/l/stk → base with exact line/portion øre',()=>{
 const q=quotePaidRecipe(recipe,projection,scope);assert.equal(q.costMinor,852);assert.equal(q.portionCostMinor,426);assert.deepEqual(q.lines.map(x=>x.lineCostMinor),[501,200,151]);assert.deepEqual(q.stock.map(x=>x.requiredBase),[500,100,1]);assert.equal(q.priceBasis,'latest_attested_purchase_net');assert.equal(q.complete,true);assert.equal(q.stockComplete,true);
 const half=quotePaidRecipe(recipe,projection,scope,1);assert.deepEqual(half.lines.map(x=>x.lineCostMinor),[250,100,75]);assert.equal(half.costMinor,425);
});
test('menu aggregation, exact shortage and no stock mutation',()=>{
 let input=JSON.stringify(projection);const q=quotePaidMenu({id:'menu',dishes:[{recipeId:'soup',portions:8},{recipeId:'soup',portions:6}]},[recipe],projection,scope);assert(q.complete);assert.equal(q.stock.find(x=>x.itemId==='piece').requiredBase,7);assert.equal(q.stock.find(x=>x.itemId==='piece').shortageBase,2);assert.equal(JSON.stringify(projection),input);
});
test('no binding and unknown/foreign-VAT price never silently becomes zero',()=>{
 const missing=structuredClone(recipe);delete missing.ingredients[0].inventoryItemId;
 assert.equal(quotePaidRecipe(missing,projection,scope).costMinor,null);
 const p=structuredClone(projection);p.items[0].price=null;
 let q=quotePaidRecipe(recipe,p,scope);assert.equal(q.costMinor,null);assert.equal(q.portionCostMinor,null);assert.equal(q.lines[0].lineCostMinor,null);assert.equal(q.complete,false);
 p.items[0].price={...price(1001,1000,'g'),currency:'EUR'};assert.equal(quotePaidRecipe(recipe,p,scope).costMinor,null);
 assert.equal(quotePaidMenu({id:'m',dishes:[{recipeId:'soup',portions:2}]},[recipe],p,scope).costMinor,null);
});
test('wrong company/location/paid consumer rejected, unit mismatches unknown, fractional native input denied',()=>{
 for(const patch of [{companyId:'foreign'},{locationId:'foreign'},{consumer:'menuplaner'}])assert.throws(()=>quotePaidRecipe(recipe,{...projection,...patch},scope),/scope/);
 const p=structuredClone(projection);p.items[0].unit='pcs';assert.equal(quotePaidRecipe(recipe,p,scope).costMinor,null);
 const bad=structuredClone(recipe);bad.ingredients[0].quantity=.000001;assert.throws(()=>quotePaidRecipe(bad,projection,scope),/base/);
});
