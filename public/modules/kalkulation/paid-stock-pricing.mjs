// Private paid pricing adapter. A price may be used only from the scoped native Lager projection.
// Price basis: latest attested purchase net excluding VAT, not stock-weighted valuation.
function fail(message) { throw new Error(message); }
const isCount=n=>Number.isSafeInteger(n)&&n>=0;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(x);
function roundedRatio(numerator,denominator){
  if(numerator<0n||denominator<=0n)fail('Invalid rational cost');
  const q=(2n*numerator+denominator)/(2n*denominator);
  if(q>BigInt(Number.MAX_SAFE_INTEGER))fail('Cost outside safe integer range');
  return Number(q);
}
function mul(a,b){if(!isCount(a)||!isCount(b))fail('Invalid quantity or cost');return BigInt(a)*BigInt(b);}
function normalize(quantity,unit){
  if(typeof quantity!=='number'||!Number.isFinite(quantity)||quantity<=0)fail('Invalid recipe quantity');
  const baseUnit=unit==='kg'?'g':unit==='l'?'ml':unit==='stk'?'pcs':unit;
  if(!['g','ml','pcs'].includes(baseUnit))fail('Unsupported recipe unit');
  const x=quantity*((unit==='kg'||unit==='l')?1000:1),q=Math.round(x);
  if(!isCount(q)||q<=0||Math.abs(x-q)>1e-6)fail('Recipe quantity cannot be represented in native base units');
  return {quantityBase:q,unit:baseUnit};
}
function scopedProjection(p,scope){
  if(!p||(p.demo===true)!==(scope.demo===true)||p.companyId!==scope.companyId||p.locationId!==scope.locationId||p.consumer!==scope.consumer||!id(scope.companyId)||!id(scope.locationId)||!['opskrifter','menuplaner','kalkulation'].includes(scope.consumer)||!Array.isArray(p.items))fail('Unexpected paid stock projection scope');
  const items=new Map();
  for(const item of p.items){
    if(!id(item.itemId)||items.has(item.itemId))fail('Invalid projected inventory identity');items.set(item.itemId,item);
  }
  return items;
}
function verifiedPrice(item,unit,scope){
  const p=item?.price;
  if(scope.demo===true){
    if(p?.kind==='demo_weighted_stock_net'&&item.unit===unit&&p.unit===unit&&p.currency==='DKK'&&isCount(p.netMinor)&&isCount(p.quantityBase)&&p.quantityBase>0)return p;
    return null;
  }
  if(!p||item.unit!==unit||p.unit!==unit||p.kind!=='latest_attested_purchase_net'||p.currency!=='DKK'||!isCount(p.netMinor)||!isCount(p.quantityBase)||p.quantityBase<1||!id(p.receiptId)||!Array.isArray(p.proofIds)||!p.proofIds.length||!p.proofIds.every(id)||typeof p.postedAt!=='string'||!Number.isFinite(Date.parse(p.postedAt)))return null;
  return p;
}
export function quotePaidRecipe(recipe,projection,scope,desiredPortions=recipe?.yieldPortions){
  const inventory=scopedProjection(projection,scope);
  if(!recipe||!id(recipe.id)||!Number.isSafeInteger(recipe.yieldPortions)||recipe.yieldPortions<=0||!Number.isSafeInteger(desiredPortions)||desiredPortions<=0||desiredPortions>100000||!Array.isArray(recipe.ingredients)||!recipe.ingredients.length)fail('Invalid recipe');
  let cost=0,complete=true,stockComplete=true;const lines=[];
  const need=new Map();
  for(const line of recipe.ingredients){
    // There is deliberately no fuzzy ingredient name→stock ID matching. Saved canonical binding required.
    const itemId=line.inventoryItemId;
    if(!id(itemId)){complete=false;stockComplete=false;lines.push({ingredientId:line.ingredientId??null,itemId:null,status:'requires_inventory_binding',lineCostMinor:null});continue;}
    const amount=normalize(line.quantity,line.unit);
    const item=inventory.get(itemId),targetNumerator=mul(amount.quantityBase,desiredPortions),targetDenominator=BigInt(recipe.yieldPortions);
    // Procurement quantities round up only where fractional native base units are unavoidable.
    const roundedNeed=(targetNumerator+targetDenominator-1n)/targetDenominator;
    if(roundedNeed>BigInt(Number.MAX_SAFE_INTEGER))fail('Required quantity outside safe integer range');
    const requiredBase=Number(roundedNeed),p=verifiedPrice(item,amount.unit,scope);
    if(!p)complete=false;
    const lineCostMinor=p?roundedRatio(mul(p.netMinor,amount.quantityBase)*BigInt(desiredPortions),BigInt(p.quantityBase)*targetDenominator):null;
    if(lineCostMinor!==null){cost+=lineCostMinor;if(!isCount(cost))fail('Recipe cost outside safe integer range');}
    if(!item||item.unit!==amount.unit||!isCount(item.availableBase)){stockComplete=false;}
    else {
      const prior=need.get(itemId)||{itemId,unit:amount.unit,requiredBase:0,availableBase:item.availableBase};
      if(prior.unit!==amount.unit)fail('Incompatible ingredient binding unit');
      prior.requiredBase+=requiredBase;if(!isCount(prior.requiredBase))fail('Required quantity outside safe integer range');need.set(itemId,prior);
    }
    lines.push({ingredientId:line.ingredientId??null,itemId,unit:amount.unit,requiredBase,lineCostMinor,status:p?(scope.demo===true?'demo_weighted_stock':'verified_purchase'):'requires_price_attestation',sourceReceiptId:p?.receiptId??null,proofIds:p?.proofIds??[]});
  }
  return {recipeId:recipe.id,desiredPortions,priceBasis:scope.demo===true?'demo_weighted_stock_net':'latest_attested_purchase_net',currency:'DKK',costMinor:complete?cost:null,portionCostMinor:complete?roundedRatio(BigInt(cost),BigInt(desiredPortions)):null,complete,stockComplete,lines,stock:[...need.values()].map(x=>({...x,shortageBase:Math.max(0,x.requiredBase-x.availableBase)}))};
}
export function quotePaidMenu(menu,recipes,projection,scope){
  if(!menu||!id(menu.id)||!Array.isArray(menu.dishes)||!menu.dishes.length)fail('Invalid menu');
  const map=new Map(recipes.map(r=>[r.id,r]));let total=0,complete=true,stockComplete=true;const items=new Map(),dishes=[];
  for(const dish of menu.dishes){const recipe=map.get(dish.recipeId);if(!recipe)fail('Menu references an unavailable canonical recipe');const q=quotePaidRecipe(recipe,projection,scope,dish.portions);dishes.push(q);if(!q.complete)complete=false;else{total+=q.costMinor;if(!isCount(total))fail('Menu cost outside safe integer range');}if(!q.stockComplete)stockComplete=false;
    for(const line of q.stock){const old=items.get(line.itemId)||{...line,requiredBase:0};old.requiredBase+=line.requiredBase;if(!isCount(old.requiredBase))fail('Menu quantity outside safe integer range');items.set(line.itemId,old);}
  }
  return {menuId:menu.id,priceBasis:scope.demo===true?'demo_weighted_stock_net':'latest_attested_purchase_net',currency:'DKK',costMinor:complete?total:null,complete,stockComplete,dishes,stock:[...items.values()].map(x=>({...x,shortageBase:Math.max(0,x.requiredBase-x.availableBase)}))};
}
