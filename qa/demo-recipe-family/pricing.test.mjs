import test from 'node:test';
import assert from 'node:assert/strict';
import {demoStockPrice} from '../../public/modules/paid/demo-recipe-adapter.mjs';
import {quotePaidRecipe,quotePaidMenu} from '../../public/modules/kalkulation/paid-stock-pricing.mjs';
const scope={companyId:'demo-fixture-company',locationId:'demo-fixture-location',consumer:'kalkulation'};
const demo={...scope,demo:true};
const recipe={id:'demo-soup',yieldPortions:20,ingredients:[{ingredientId:'line1',inventoryItemId:'tomato',quantity:5,unit:'kg'}]};
const proj=(scope,price)=>({...scope,items:[{itemId:'tomato',name:'Tomater',unit:'g',availableBase:23000,price}]});
const realPrice={kind:'latest_attested_purchase_net',currency:'DKK',unit:'g',netMinor:4000,quantityBase:1000,receiptId:'real-attested',proofIds:['real-proof'],postedAt:'2026-12-29T22:00:00.000Z'};
const demoPrice={kind:'demo_weighted_stock_net',currency:'DKK',unit:'g',netMinor:43600,quantityBase:23000};
test('real and demo provenance are distinct and never cross scope',()=>{
 const real=quotePaidRecipe(recipe,proj(scope,realPrice),scope);
 assert.equal(real.costMinor,20000);assert.equal(real.lines[0].sourceReceiptId,'real-attested');assert.equal(real.priceBasis,'latest_attested_purchase_net');
 const d=quotePaidRecipe(recipe,proj(demo,demoPrice),demo);
 assert.equal(d.costMinor,9478);assert.equal(d.priceBasis,'demo_weighted_stock_net');assert.equal(d.lines[0].sourceReceiptId,null);assert.equal(d.lines[0].status,'demo_weighted_stock');
 assert.equal(quotePaidRecipe(recipe,proj(scope,demoPrice),scope).costMinor,null);
 assert.equal(quotePaidRecipe(recipe,proj(demo,realPrice),demo).costMinor,null);
 assert.throws(()=>quotePaidRecipe(recipe,proj(demo,demoPrice),scope),/scope/);
 assert.throws(()=>quotePaidRecipe(recipe,proj(scope,realPrice),demo),/scope/);
 assert.equal(quotePaidRecipe(recipe,proj(demo,null),demo).costMinor,null);
 const m=quotePaidMenu({id:'m',dishes:[{recipeId:recipe.id,portions:10}]},[recipe],proj(demo,demoPrice),demo);
 assert.equal(m.costMinor,4739);assert.equal(m.priceBasis,'demo_weighted_stock_net');
});

test('new or counted unpriced inventory never becomes confirmed zero cost',()=>{
 const unknown={id:'new',unit:'g',quantityBase:0,stockValueMinor:0,unitCostMinorPer1000:0};
 assert.equal(demoStockPrice(unknown),null);assert.equal(demoStockPrice({...unknown,quantityBase:500}),null);
 const paid={...unknown,quantityBase:1000,stockValueMinor:2500,unitCostMinorPer1000:2500};
 assert.equal(demoStockPrice(paid).netMinor,2500);
 assert.equal(demoStockPrice({...paid,quantityBase:0,stockValueMinor:0}).netMinor,2500);
});
