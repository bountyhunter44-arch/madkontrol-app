// Shared event contract: no Firebase, browser globals, or demo entitlement assumptions.
// Production adapters may reuse this reducer only after authoritative scope and entitlement checks.
'use strict';
const {createHash}=require('node:crypto');
const {seedTime,applyTimeCommand}=require('./time-domain.cjs');
const {seedSeo,applySeoCommand}=require('./seo-domain.cjs');
const {seedInventoryAccounting,applyInventoryAccountingExtension}=require('./accounting-extension.cjs');
const {seedInventoryLifecycle,applyInventoryLifecycle,inventoryLifecycleSnapshot}=require('./inventory-lifecycle-extension.cjs');
const {salePricing,applyPosExtension}=require('./pos-domain-extension.cjs');
const VERSION=1, MAX_EVENTS=250, MAX_LINES=30, MAX_AMOUNT=1e9, MAX_STOCK=1e8;
const fail=(msg,code='invalid-argument')=>{const e=Error(msg);e.code=code;throw e;};
const check=(x,msg,code)=>{if(!x)fail(msg,code);};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,140}$/.test(x);
const text=(x,len)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=len;
const int=(x,min=0,max=MAX_AMOUNT)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const exact=(x,keys)=>{check(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(','),'Unexpected payload fields');};
const hash=x=>createHash('sha256').update(stable(x)).digest('hex');
function stable(x){if(Array.isArray(x))return '['+x.map(stable).join(',')+']';if(x!==null&&typeof x==='object')return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+stable(x[k])).join(',')+'}';return JSON.stringify(x);}
const money=n=>{check(int(n),'Amount out of range');return n;};
// Round positive rational money without floating-point multiplication drift.
const proportion=(amount,numerator,denominator)=>{check(Number.isSafeInteger(amount)&&amount>=0&&int(numerator,0,MAX_STOCK)&&int(denominator,1,MAX_STOCK),'Invalid money ratio');return Number((2n*BigInt(amount)*BigInt(numerator)+BigInt(denominator))/(2n*BigInt(denominator)));};
const baseCost=i=>i.quantityBase?Math.round(i.stockValueMinor*1000/i.quantityBase):i.unitCostMinorPer1000;
const lookup=(list,k)=>{check(id(k),'Invalid identifier');const v=list.find(x=>x.id===k);check(v,'Unknown product or related record','not-found');return v;};
const distinct=(list,key)=>check(new Set(list.map(x=>x[key])).size===list.length,'Duplicate lines');
const shapeLines=x=>check(Array.isArray(x)&&x.length>0&&x.length<=MAX_LINES,'Invalid line count');
const scoped=(s,k)=>s.companyId+'_'+s.locationId+'_'+k;
function fromProjection(scope,projection,uid){
  check(id(scope.companyId)&&id(scope.locationId)&&id(uid)&&scope.projectionEnabled===true,'Verified demo owner required','permission-denied');
  check(projection.companyId===scope.companyId&&projection.locationId===scope.locationId&&projection.expiresAtMs===scope.expiresAtMs,'Invalid projection scope','permission-denied');
  const ex=projection.demoExamples, source=ex.recipes[0];
  const ingredients=ex.inventory.map(i=>{const qty=Math.round(i.quantity*1000);return {id:i.id,name:i.name,unit:i.unit==='kg'?'g':'ml',quantityBase:qty,stockValueMinor:Math.round(i.quantity*i.costOrePerUnit),unitCostMinorPer1000:i.costOrePerUnit};});
  const recipe={id:source.id,name:source.name,yieldPortions:source.portions,ingredients:source.ingredients.map(i=>({ingredientId:i.inventoryId,quantityBase:Math.round(i.amount*1000)})),allergens:source.allergens.slice()};
  const state={version:VERSION,scope:{companyId:scope.companyId,locationId:scope.locationId,uid,expiresAtMs:scope.expiresAtMs,scenarioVersion:VERSION},seq:0,
    products:[{id:scoped(scope,'product_tomato_soup'),name:source.name,priceMinor:ex.costing[0].salePriceOre,recipeId:recipe.id,category:'Supper',active:true}],categories:[{id:scoped(scope,'category_soup'),name:'Supper',active:true}],tables:[{id:scoped(scope,'table_1'),number:1,seats:4},{id:scoped(scope,'table_2'),number:2,seats:6}],reservations:[],refunds:[],parkedCarts:[],posDocuments:[],
    suppliers:[{id:scoped(scope,'supplier_fiktiv'),name:'Demo Grossist (fiktiv)'}],
    ingredients,recipes:[recipe],menus:ex.menuPlans.map(m=>({id:m.id,name:m.title,recipeId:m.recipeId,portions:m.portions})),
    workCases:[],sales:[],orders:[],purchaseOrders:[],purchases:[],ledger:[],movements:[],employees:ex.employees,shifts:[...projection.current,...projection.next,
      {companyId:scope.companyId,locationId:scope.locationId,id:scoped(scope,'shift_nina'),employeeKey:ex.employees[2].id,employeeName:ex.employees[2].name,startMs:scope.createdMs+165*60000,endMs:scope.createdMs+345*60000,attendance:'scheduled'}],events:[]};
  seedTime(state);seedSeo(state);seedInventoryAccounting(state);seedInventoryLifecycle(state);return state;
}
function ensureExtensions(state){
  const before=JSON.stringify([state.time?.demoHandover,!!state.seo,!!state.documents,!!state.bankTransactions,!!state.workCases,!!state.purchaseOrders]);
  seedTime(state);seedSeo(state);seedInventoryAccounting(state);state.workCases??=[];state.purchaseOrders??=[];
  const inventoryChanged=seedInventoryLifecycle(state);
  return inventoryChanged||before!==JSON.stringify([state.time?.demoHandover,!!state.seo,!!state.documents,!!state.bankTransactions,!!state.workCases,!!state.purchaseOrders]);
}
function requireScope(state,scope,uid,now){
  const s=state?.scope;
  check(s&&s.companyId===scope.companyId&&s.locationId===scope.locationId&&s.uid===uid&&s.expiresAtMs===scope.expiresAtMs&&scope.projectionEnabled===true&&now>=scope.createdMs&&now<s.expiresAtMs,'Expired or foreign scope','permission-denied');
}
function costing(state){
  return state.recipes.map(r=>{let total=0;const lines=[];for(const line of r.ingredients){const i=lookup(state.ingredients,line.ingredientId);const lineCostMinor=Math.round(line.quantityBase*(i.quantityBase?i.stockValueMinor/i.quantityBase:i.unitCostMinorPer1000/1000));total+=lineCostMinor;lines.push({ingredientId:i.id,quantityBase:line.quantityBase,lineCostMinor});}return {recipeId:r.id,recipeCostMinor:money(total),portionCostMinor:Math.round(total/r.yieldPortions),lines};});
}
function snapshot(state){const {events,...body}=state;const time=body.time&&body.time.demoHandover?{...body.time,demoHandover:Object.fromEntries(Object.entries(body.time.demoHandover).filter(([k])=>k!=='pinHashes'))}:body.time;return {...body,time,inventoryLifecycle:inventoryLifecycleSnapshot(state),costing:costing(state)};}
function recordLedger(state,data){check(data.lines.reduce((a,l)=>a+l.debitMinor,0)===data.lines.reduce((a,l)=>a+l.creditMinor,0),'Unbalanced entry');state.ledger.push(data);}
function applyEvent(state,event,now){
  exact(event,['eventId','type','payload']);check(id(event.eventId)&&text(event.type,60),'Invalid event');
  check(Buffer.byteLength(JSON.stringify(event))<=20000,'Event too large','resource-exhausted');const digest=hash(event),prior=state.events.find(x=>x.id===event.eventId);
  if(prior){check(prior.digest===digest,'Event identifier reused with different payload','already-exists');return {state,receipt:prior.receipt,replayed:true};}
  check(state.events.length<MAX_EVENTS,'Session event limit reached','resource-exhausted');
  const s=JSON.parse(JSON.stringify(state)), p=event.payload, stamp={eventId:event.eventId,atMs:now,actorUid:s.scope.uid};
  let entityId;
  switch(event.type){
  case 'pos.sale.recorded':{
    const keys=['saleId','lines'];if(Object.hasOwn(p,'discountPercent'))keys.push('discountPercent');exact(p,keys);check(id(p.saleId)&&!s.sales.some(x=>x.id===p.saleId),'Duplicate sale','already-exists');shapeLines(p.lines);distinct(p.lines,'productId');
    const lines=p.lines.map(l=>{exact(l,['productId','quantity']);check(int(l.quantity,1,100),'Invalid quantity');const pr=lookup(s.products,l.productId);check(pr.active!==false,'Inactive POS product','failed-precondition');const r=lookup(s.recipes,pr.recipeId);return {productId:pr.id,name:pr.name,quantity:l.quantity,unitPriceMinor:pr.priceMinor,recipeId:r.id,recipe:{yieldPortions:r.yieldPortions,ingredients:r.ingredients.map(i=>({...i}))}};});
    const priced=salePricing(lines,p.discountPercent??0),gross=priced.grossMinor,net=priced.netMinor,orderId='order_'+p.saleId;
    check(id(orderId)&&!s.orders.some(o=>o.id===orderId),'Invalid order ID');s.sales.push({id:p.saleId,orderId,...priced,...stamp});
    s.orders.push({id:orderId,saleId:p.saleId,status:'queued',lines:priced.lines,...stamp});
    recordLedger(s,{id:'sale_'+p.saleId,sourceType:'pos.sale.recorded',sourceId:p.saleId,status:'demo-draft',...stamp,lines:[{account:'55040',debitMinor:gross,creditMinor:0},{account:'1000',debitMinor:0,creditMinor:net},{account:'64000',debitMinor:0,creditMinor:gross-net}]});
    entityId=p.saleId;break;
  }
  case 'kitchen.order.completed':{
    exact(p,['orderId']);const o=lookup(s.orders,p.orderId);check(o.status==='queued','Order already completed','failed-precondition');const consumed=new Map();
    for(const l of o.lines)for(const i of l.recipe.ingredients){const q=Math.ceil(i.quantityBase*l.quantity/l.recipe.yieldPortions);consumed.set(i.ingredientId,(consumed.get(i.ingredientId)||0)+q);}
    let consumedCostMinor=0;for(const [ingredientId,quantityBase] of consumed){const i=lookup(s.ingredients,ingredientId);check(i.quantityBase>=quantityBase,'Insufficient inventory','failed-precondition');const decrement=Math.round(i.stockValueMinor*quantityBase/i.quantityBase);consumedCostMinor=money(consumedCostMinor+decrement);i.quantityBase-=quantityBase;i.stockValueMinor-=decrement;i.unitCostMinorPer1000=baseCost(i);s.movements.push({ingredientId,direction:'out',quantityBase,amountMinor:decrement,type:'kitchen',sourceId:o.id,...stamp});}
    o.status='completed';o.queueStatus='ready';o.consumedCostMinor=consumedCostMinor;recordLedger(s,{id:'consumption_'+o.id,sourceType:'kitchen.order.completed',sourceId:o.id,status:'demo-draft',...stamp,lines:[{account:'2000',debitMinor:consumedCostMinor,creditMinor:0},{account:'52000',debitMinor:0,creditMinor:consumedCostMinor}]});o.completedAtMs=now;o.completionEventId=event.eventId;o.consumed=Array.from(consumed,([ingredientId,quantityBase])=>({ingredientId,quantityBase}));entityId=o.id;break;
  }
  case 'inventory.purchase.ordered':{
    exact(p,['orderId','supplierId','lines']);check(id(p.orderId)&&!s.purchaseOrders.some(x=>x.id===p.orderId),'Duplicate purchase order','already-exists');lookup(s.suppliers,p.supplierId);
    shapeLines(p.lines);distinct(p.lines,'ingredientId');let net=0,tax=0;
    for(const l of p.lines){exact(l,['ingredientId','quantityBase','netMinor','taxMinor']);lookup(s.ingredients,l.ingredientId);check(int(l.quantityBase,1,MAX_STOCK)&&int(l.netMinor,1)&&int(l.taxMinor)&&l.taxMinor===Math.round(l.netMinor/4),'Invalid order line');net=money(net+l.netMinor);tax=money(tax+l.taxMinor);}
    s.purchaseOrders.push({id:p.orderId,supplierId:p.supplierId,status:'ordered',lines:p.lines.map(x=>({...x})),netMinor:net,taxMinor:tax,grossMinor:money(net+tax),...stamp});entityId=p.orderId;break;
  }
  case 'inventory.purchase.received':{
    const fields=['purchaseId','supplierId','invoiceNumber','lines'];if(Object.hasOwn(p,'documentRef'))fields.push('documentRef');if(Object.hasOwn(p,'orderId'))fields.push('orderId');exact(p,fields);
    check(id(p.purchaseId)&&!s.purchases.some(x=>x.id===p.purchaseId),'Duplicate purchase','already-exists');lookup(s.suppliers,p.supplierId);
    check(text(p.invoiceNumber,80)&&(!Object.hasOwn(p,'documentRef')||id(p.documentRef)),'Invalid invoice reference');
    check(!s.purchases.some(x=>x.supplierId===p.supplierId&&x.invoiceNumber===p.invoiceNumber),'Duplicate supplier invoice','already-exists');
    shapeLines(p.lines);distinct(p.lines,'ingredientId');let net=0,tax=0;
    const linkedOrder=Object.hasOwn(p,'orderId')?lookup(s.purchaseOrders,p.orderId):null;
    let orderProgress=null;
    if(linkedOrder){
      check(['ordered','partially_received'].includes(linkedOrder.status)&&linkedOrder.supplierId===p.supplierId,'Order already received or supplier differs','failed-precondition');
      const priorReceipts=s.purchases.filter(x=>x.orderId===linkedOrder.id);
      const received=new Map();for(const r of priorReceipts)for(const l of r.lines)received.set(l.ingredientId,(received.get(l.ingredientId)||0)+l.quantityBase);
      for(const row of p.lines){const ordered=linkedOrder.lines.find(x=>x.ingredientId===row.ingredientId);check(ordered&&int(row.quantityBase,1,MAX_STOCK)&&row.quantityBase+(received.get(row.ingredientId)||0)<=ordered.quantityBase,'Receipt exceeds remaining ordered quantity','failed-precondition');}
      const expectedNetMinor=p.lines.reduce((a,row)=>{const ordered=linkedOrder.lines.find(x=>x.ingredientId===row.ingredientId),before=received.get(row.ingredientId)||0;return a+proportion(ordered.netMinor,before+row.quantityBase,ordered.quantityBase)-proportion(ordered.netMinor,before,ordered.quantityBase)},0);
      for(const row of p.lines)received.set(row.ingredientId,(received.get(row.ingredientId)||0)+row.quantityBase);
      orderProgress={remaining:linkedOrder.lines.map(row=>({ingredientId:row.ingredientId,quantityBase:row.quantityBase-(received.get(row.ingredientId)||0)})),expectedNetMinor};
    }
    const lines=p.lines.map(l=>{exact(l,['ingredientId','quantityBase','netMinor','taxMinor']);check(int(l.quantityBase,1,MAX_STOCK)&&int(l.netMinor,1)&&int(l.taxMinor),'Invalid purchase line');check(l.taxMinor===Math.round(l.netMinor/4),'Demo purchase VAT must equal 25%');
      const i=lookup(s.ingredients,l.ingredientId);check(int(i.quantityBase+l.quantityBase,1,MAX_STOCK),'Stock limit');i.quantityBase+=l.quantityBase;i.stockValueMinor=money(i.stockValueMinor+l.netMinor);i.unitCostMinorPer1000=baseCost(i);net=money(net+l.netMinor);tax=money(tax+l.taxMinor);s.movements.push({ingredientId:i.id,direction:'in',quantityBase:l.quantityBase,amountMinor:l.netMinor,type:'purchase',sourceId:p.purchaseId,...stamp});return {...l};});
    const gross=money(net+tax),record={id:p.purchaseId,supplierId:p.supplierId,invoiceNumber:p.invoiceNumber,documentRef:p.documentRef||'demo-invoice_'+p.purchaseId,status:'received',lines,netMinor:net,taxMinor:tax,grossMinor:gross,...stamp};
    if(linkedOrder){record.orderId=linkedOrder.id;record.orderPriceVarianceMinor=net-orderProgress.expectedNetMinor;record.orderExpectedNetMinor=orderProgress.expectedNetMinor;linkedOrder.remainingLines=orderProgress.remaining;linkedOrder.status=orderProgress.remaining.some(l=>l.quantityBase>0)?'partially_received':'received';linkedOrder.receivedPurchaseIds=[...s.purchases.filter(x=>x.orderId===linkedOrder.id).map(x=>x.id),p.purchaseId];if(linkedOrder.status==='received'){linkedOrder.receivedPurchaseId=p.purchaseId;linkedOrder.receivedAtMs=now;}}s.purchases.push(record);recordLedger(s,{id:'purchase_'+p.purchaseId,sourceType:'inventory.purchase.received',sourceId:p.purchaseId,documentRef:record.documentRef,status:'demo-draft',...stamp,lines:[{account:'52000',debitMinor:net,creditMinor:0},{account:'64060',debitMinor:tax,creditMinor:0},{account:'63000',debitMinor:0,creditMinor:gross}]});entityId=p.purchaseId;break;
  }
  case 'accounting.entry.posted':{
    exact(p,['ledgerId']);const row=lookup(s.ledger,p.ledgerId);check(row.status==='demo-draft','Entry already posted','failed-precondition');row.status='demo-posted';row.postedEventId=event.eventId;row.postedAtMs=now;entityId=row.id;break;
  }
  case 'inventory.item.saved':{
    exact(p,['ingredientId','name','unit']);check(id(p.ingredientId)&&text(p.name,100)&&['g','ml','stk'].includes(p.unit),'Invalid inventory item');
    const i=s.ingredients.find(x=>x.id===p.ingredientId);
    if(i){check(i.unit===p.unit,'Cannot change stock base unit','failed-precondition');i.name=p.name;}
    else s.ingredients.push({id:p.ingredientId,name:p.name,unit:p.unit,quantityBase:0,stockValueMinor:0,unitCostMinorPer1000:0});
    entityId=p.ingredientId;break;
  }
  case 'inventory.count.recorded':{
    exact(p,['ingredientId','quantityBase']);check(int(p.quantityBase,0,MAX_STOCK),'Invalid count');const i=lookup(s.ingredients,p.ingredientId);const before=i.quantityBase,oldValue=i.stockValueMinor;i.lastCount={before,quantityBase:p.quantityBase,...stamp};if(p.quantityBase!==before){i.quantityBase=p.quantityBase;i.stockValueMinor=money(before?proportion(oldValue,p.quantityBase,before):proportion(i.unitCostMinorPer1000,p.quantityBase,1000));i.unitCostMinorPer1000=baseCost(i);s.movements.push({ingredientId:i.id,direction:p.quantityBase>=before?'in':'out',quantityBase:Math.abs(p.quantityBase-before),amountMinor:Math.abs(i.stockValueMinor-oldValue),type:'count',sourceId:event.eventId,...stamp});}entityId=i.id;break;
  }
  case 'inventory.waste.recorded':{
    exact(p,['ingredientId','quantityBase','reason']);check(int(p.quantityBase,1,MAX_STOCK)&&text(p.reason,100),'Invalid waste');const i=lookup(s.ingredients,p.ingredientId);check(i.quantityBase>=p.quantityBase,'Insufficient inventory','failed-precondition');const decrease=Math.round(i.stockValueMinor*p.quantityBase/i.quantityBase);i.stockValueMinor-=decrease;i.quantityBase-=p.quantityBase;i.unitCostMinorPer1000=baseCost(i);i.lastWaste={quantityBase:p.quantityBase,reason:p.reason,...stamp};s.movements.push({ingredientId:i.id,direction:'out',quantityBase:p.quantityBase,amountMinor:decrease,type:'waste',sourceId:event.eventId,reason:p.reason,...stamp});entityId=i.id;break;
  }
  case 'recipe.saved':{
    exact(p,['id','name','yieldPortions','ingredients','allergens']);check(id(p.id)&&text(p.name,100)&&int(p.yieldPortions,1,1000)&&Array.isArray(p.allergens)&&p.allergens.length<=14&&p.allergens.every(x=>text(x,60)),'Invalid recipe');shapeLines(p.ingredients);distinct(p.ingredients,'ingredientId');
    for(const l of p.ingredients){exact(l,['ingredientId','quantityBase']);lookup(s.ingredients,l.ingredientId);check(int(l.quantityBase,1,MAX_STOCK),'Invalid recipe quantity');}
    const ix=s.recipes.findIndex(x=>x.id===p.id);const r={...p,...stamp};if(ix<0)s.recipes.push(r);else s.recipes[ix]=r;entityId=p.id;break;
  }
  case 'menu.saved':{
    exact(p,['id','name','recipeId','portions']);check(id(p.id)&&text(p.name,100)&&int(p.portions,1,10000),'Invalid menu');lookup(s.recipes,p.recipeId);const ix=s.menus.findIndex(x=>x.id===p.id),m={...p,...stamp};if(ix<0)s.menus.push(m);else s.menus[ix]=m;entityId=p.id;break;
  }
  case 'time.command':entityId=applyTimeCommand(s,p,stamp);break;
  case 'seo.command':entityId=applySeoCommand(s,p,stamp);break;
  case 'accounting.journal.created':case 'accounting.bank.reconciled':case 'accounting.document.recorded':entityId=applyInventoryAccountingExtension(s,event,stamp);break;
  default:entityId=applyInventoryLifecycle(s,event,stamp);if(entityId===null)entityId=applyPosExtension(s,event,stamp);if(entityId===null)fail('Unknown event type');
  }
  s.seq++;const receipt={eventId:event.eventId,type:event.type,entityId,seq:s.seq,atMs:now};s.events.push({id:event.eventId,digest,receipt});
  check(Buffer.byteLength(JSON.stringify(s))<700000,'Session storage limit reached','resource-exhausted');return {state:s,receipt,replayed:false};
}
module.exports={VERSION,fromProjection,requireScope,snapshot,applyEvent,costing,ensureExtensions};
