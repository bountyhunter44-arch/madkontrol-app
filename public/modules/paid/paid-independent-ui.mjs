import {quotePaidRecipe} from '/modules/kalkulation/paid-stock-pricing.mjs';
export function renderIndependentList({mode,state,body,button,el,editor,quote,demo}){
 const section=el('section','paid-independent');section.append(el('h3','','Egne '+(mode==='menuplaner'?'menuplaner':'kalkulationer')),el('p','',demo?'Fiktive egne planer og lagerpriser.':'Selvstændigt arbejdsområde. Manuelle priser dokumenteres af dig. Opskrifter og Lager kan tilknyttes, hvis de er købt.'));
 if(state.data.canEdit)section.append(button(mode==='menuplaner'?'Opret egen menu':'Opret egen kalkulation',()=>editor(),true));
 const cards=el('div','paid-record-grid');for(const r of state.data.independent||[]){const c=el('article','paid-record-card');c.append(el('h3','',r.name),button('Beregn egen plan',()=>quote(r),true));if(state.data.canEdit)c.append(button('Rediger egen plan',()=>editor(r)));cards.append(c);}
 if(!cards.children.length)cards.append(el('p','paid-empty','Ingen egne planer endnu.'));section.append(cards);body.append(section);
}
export function renderIndependentEditor(c,row=null){
 const {mode,state,button,el,node,field,input,id,clear,formFrame,save,catalog,note,message}=c,menu=mode==='menuplaner';
 if(!state.data.canEdit)return;
 state.requestSerial++;state.pending=null;const form=formFrame(row?'Rediger egen plan':menu?'Opret egen menu':'Opret egen kalkulation'),name=input('text',row?.name||'');name.required=true;
 form.append(field('Planens navn',name));const lines=el('div','paid-lines');form.append(lines);const rows=[];
 const fillSelect=(select,selected)=>{clear(select);select.append(node('option',{value:'',text:'Ingen binding'}));const options=menu?state.data.recipes:state.items;const key=menu?'id':'itemId';if(selected&&!options.some(r=>r[key]===selected))select.append(node('option',{value:selected,text:'Gemt binding – ikke tilgængelig'}));for(const r of options)select.append(node('option',{value:r[key],text:r.name}));select.value=selected||'';};
 function add(line={}){
  const wrap=el('div','paid-line'),title=input('text',line.name||''),quantity=input('number',line.quantity||1),unit=node('select',{className:'field'}),source=node('select',{className:'field'}),price=input('number',line.manualPriceMinor==null?'':(line.manualPriceMinor/100).toFixed(2)),evidence=input('text',line.manualEvidence||''),link=node('select',{className:'field'});
  title.required=quantity.required=true;quantity.min='1';quantity.step='1';quantity.max='1000000';price.min='0';price.step='0.01';price.max='1000000';evidence.maxLength=200;
  for(const u of menu?['portion']:['g','ml','pcs'])unit.append(node('option',{value:u,text:u==='pcs'?'stk':u}));unit.value=line.unit||(menu?'portion':'g');
  const linkType=menu?'recipe':'inventory',connected=menu?state.data.recipesConnected:state.data.inventoryConnected;source.append(node('option',{value:'manual',text:'Manuel pris'}));if(connected||line.source===linkType)source.append(node('option',{value:linkType,text:menu?'Tilknyttet opskrift':'Tilknyttet lagerpris'}));source.value=line.source||'manual';fillSelect(link,line.recipeId||line.inventoryItemId);
  const update=()=>{link.disabled=source.value==='manual';link.required=source.value!== 'manual';};source.addEventListener('change',update);update();
  if(!menu)link.addEventListener('change',()=>{const r=state.items.find(i=>i.itemId===link.value);if(r){unit.value=r.unit;}});
  const rec={lineId:line.lineId||id(),title,quantity,unit,price,evidence,source,link};rows.push(rec);wrap.append(field(menu?'Ret':'Råvare',title),field('Mængde',quantity),field('Enhed',unit),field('Priskilde',source),field(menu?'Opskriftsbinding':'Lagerbinding',link),field(menu?'Manuel pris DKK pr. portion ekskl. moms':'Manuel pris DKK pr. kg/l/stk ekskl. moms',price),field('Manuel prisreference (bilag/dato)',evidence),button('Fjern linje',()=>{rows.splice(rows.indexOf(rec),1);wrap.remove();}));lines.append(wrap);
 }
 for(const l of row?.lines||[{}])add(l);
 form.append(button('+ Tilføj linje',()=>add()));
 if(!menu&&state.data.inventoryConnected){const load=button('Indlæs lager til egen plan',async()=>{try{await catalog(!state.items.length||!state.cursor);for(const r of rows)fillSelect(r.link,r.link.value);load.textContent=state.cursor?'Flere lagerartikler':'Opdater lager til egen plan';}catch(e){note(message(e),true);}});form.append(load);load.click();}
 form.append(node('button',{type:'submit',className:'btn btn-primary',text:'Gem egen plan'}));form.addEventListener('submit',e=>{e.preventDefault();const value={id:row?.id||id(),name:name.value,lines:rows.map(r=>({lineId:r.lineId,name:r.title.value,quantity:Number(r.quantity.value),unit:r.unit.value,manualPriceMinor:r.price.value===''?null:Math.round(Number(r.price.value)*100),manualEvidence:r.evidence.value,source:r.source.value,recipeId:r.source.value==='recipe'?r.link.value:null,inventoryItemId:r.source.value==='inventory'?r.link.value:null}))};save(form,menu?'saveManualMenu':'saveCostPlan',value,row?.version||0);});
}
function ratio(n,d){const v=(2n*n+d)/(2n*d);if(v>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Beløb for stort');return Number(v);}
export async function renderIndependentQuote(c,row){
 const {demo,mode,state,body,call,alive,button,el,clear,money,renderList,scope,message}=c,menu=mode==='menuplaner';const token=++state.requestSerial;clear(body);body.append(button('Tilbage',renderList),el('h3','',row.name));const target=el('div','paid-quote');body.append(target);
 try{
  const fresh=await call('load');if(!alive(token))return;if(fresh.companyId!==scope.companyId||fresh.locationId!==scope.locationId||fresh.consumer!==mode)throw Error('Forkert scope');const r=fresh.independent.find(x=>x.id===row.id&&x.version===row.version);if(!r)throw Error('Genindlæs planen.');
  const recipes=new Map(fresh.recipes.map(x=>[x.id,x])),itemIds=[...new Set(r.lines.flatMap(l=>l.source==='inventory'?[l.inventoryItemId]:l.source==='recipe'?(recipes.get(l.recipeId)?.ingredients||[]).map(x=>x.inventoryItemId).filter(Boolean):[]))];
  const scoped={...scope,consumer:mode};let projection={...scoped,items:[]};if(fresh.inventoryConnected&&itemIds.length)projection=await call('projection',{itemIds});if(!alive(token))return;
  let sum=0,complete=true;const details=[];
  for(const l of r.lines){let cost=null,proof='Pris mangler';if(l.source==='manual'){
    if(l.manualPriceMinor!==null){cost=ratio(BigInt(l.manualPriceMinor)*BigInt(l.quantity),BigInt(menu||l.unit==='pcs'?1:1000));proof='Manuelt dokumenteret: '+l.manualEvidence+' (ikke lagerverificeret)';}
   }else if(l.source==='recipe'&&fresh.recipesConnected&&recipes.has(l.recipeId)){const q=quotePaidRecipe(recipes.get(l.recipeId),projection,scoped,l.quantity);cost=q.costMinor;proof=q.complete?(demo?'Fiktiv opskrift – lagerpris':'Opskrift '+l.recipeId+' · Bilag: '+[...new Set(q.lines.map(x=>x.sourceReceiptId))].join(', ')):'Forbundet pris mangler';}
   else if(l.source==='inventory'&&fresh.inventoryConnected){const q=quotePaidRecipe({id:r.id,yieldPortions:1,ingredients:[{ingredientId:l.lineId,inventoryItemId:l.inventoryItemId,quantity:l.quantity,unit:l.unit}]},projection,scoped,1);cost=q.costMinor;proof=q.complete?(demo?'Fiktiv vægtet lagerpris':'Attesteret lagerbilag: '+q.lines[0].sourceReceiptId):'Forbundet lagerpris mangler';}
   else proof='Forbindelse ikke aktiv – manuel pris bruges ikke automatisk';
   if(cost===null)complete=false;else{sum+=cost;if(!Number.isSafeInteger(sum))throw Error('Beløb for stort');}details.push({name:l.name,cost,proof});}
  clear(target);target.append(el('h4','',complete?'Egen kostpris '+money(sum):'Egen kostpris mangler'));for(const d of details){const line=el('div','paid-quote-line');line.append(el('strong','',d.name),el('span','',money(d.cost)),el('span','',d.proof));target.append(line);}
 }catch(e){if(alive(token)){clear(target);target.append(el('p','paid-warning',message(e)));}}
}
