import {renderIndependentList,renderIndependentEditor,renderIndependentQuote} from '/modules/paid/paid-independent-ui.mjs';
import {quotePaidRecipe,quotePaidMenu} from '/modules/kalkulation/paid-stock-pricing.mjs';
const $=(s,r=document)=>r.querySelector(s),el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=String(text);return e;};
const money=n=>n===null||n===undefined?'Pris mangler':(n/100).toLocaleString('da-DK',{style:'currency',currency:'DKK'});
function node(tag,props={},children=[]){const e=el(tag,props.className);for(const [k,v] of Object.entries(props)){if(k!=='className'){if(k==='text')e.textContent=v;else e[k]=v;}}for(const c of children)e.append(c);return e;}
function field(label,input){input.setAttribute('aria-label',label);const box=el('label','paid-field');box.append(el('span','',label),input);return box;}
function button(text,fn,primary=false){const b=node('button',{type:'button',className:'btn '+(primary?'btn-primary':'btn-secondary'),text});b.addEventListener('click',fn);return b;}
function input(type,value='',cls='field'){return node('input',{type,value,className:cls});}
const id=()=>crypto.randomUUID().replaceAll('-','');
function clear(node){while(node?.firstChild)node.firstChild.remove();}
function baseUnit(x){return x==='kg'?'g':x==='l'?'ml':x==='stk'?'pcs':x;}
function message(error){const code=String(error?.code||'').replace('functions/','');return ['permission-denied','unauthenticated','failed-precondition','invalid-argument','aborted','already-exists','resource-exhausted','not-found'].includes(code)?error.message:'Forbindelsen kunne ikke bekræftes. Data vises ikke som gemt.';}
export function mountPaidWorkspace({mode,scope,api}){
 const demo=scope.demo===true;
 const root=mode==='opskrifter'?$('.recipes-page'):mode==='menuplaner'?$('.menu-page'):$('.page-content');
 if(!root)throw Error('Native module page layout is missing');
 const state={data:null,items:[],cursor:null,selected:null,disposed:false,requestSerial:0,pending:null};const cleanup=[];
 const nativeSearch=mode==='opskrifter'?$('.toolbar-card input',root):mode==='menuplaner'?($('#dishSearch',root)||$('#searchInput',root)):$('#recipeSearch',root),nativeList=mode==='menuplaner'?($('#dishGrid',root)||$('#menuList',root)):mode==='kalkulation'?$('#recipeList',root):$('.recipe-list',root);
 const searchParent=nativeSearch?.parentElement,listParent=nativeList?.parentElement;
 if(nativeSearch)nativeSearch.remove();if(nativeList){nativeList.remove();clear(nativeList);}
 const status=el('p','paid-status','Indlæser afgrænset arbejdsområde…');status.setAttribute('role','status');
 const panel=el('section','paid-module-panel');panel.dataset.paidWorkspace='true';panel.append(status);
 const body=el('div','paid-module-body');panel.append(body);
 const heading=el('h2','',mode==='opskrifter'?'Forbundne opskrifter':mode==='menuplaner'?'Menuplaner':'Kalkulation');panel.prepend(heading);
 // Retain original native hero/layout and navigation, hide only placeholder/sample content in connected mode.
 if(mode==='opskrifter'){
   for(const c of [...root.children])if(!c.classList.contains('hero-recipes'))c.hidden=true;
   const hero=$('.hero-recipes',root);const create=$('.hero-recipes-actions .btn-primary',hero);
   if(create){create.textContent='+ Opret opskrift';const click=e=>{e.preventDefault();if(!state.disposed&&!state.pending&&state.data?.canEdit)renderRecipeEditor();};create.addEventListener('click',click);cleanup.push(()=>create.removeEventListener('click',click));create.dataset.paidNativeCreate='true';}
   const links=$('.hero-recipes-actions',hero);if(links)for(const a of links.querySelectorAll('a:not(.btn-primary)'))a.hidden=true;
 } else if(mode==='menuplaner'){
   for(const c of [...root.children])if(!c.classList.contains('menu-header')&&!c.classList.contains('hero-menu'))c.hidden=true;
   const create=$('#createDishBtn',root)||$('#fillDemoBtn',root);if(create){create.textContent='Opret menuplan';const click=()=>{if(!state.disposed&&!state.pending&&state.data?.canEdit)(state.data.recipesConnected?renderMenuEditor():ownEditor());};create.addEventListener('click',click);cleanup.push(()=>create.removeEventListener('click',click));create.dataset.paidNativeCreate='true';}
   for(const a of root.querySelectorAll('.menu-actions a,.hero-actions a'))a.hidden=true;const heroSide=$('.hero-side-card',root);if(heroSide)heroSide.hidden=true;const reset=$('#refreshBtn',root);if(reset){reset.textContent='Opdater';const refreshClick=()=>{if(!state.disposed)refresh();};reset.addEventListener('click',refreshClick);cleanup.push(()=>reset.removeEventListener('click',refreshClick));}
 } else {
   for(const c of [...root.children])if(!c.classList.contains('hero'))c.hidden=true;
   const title=$('.hero-title',root);if(title)title.textContent='Opskriftskalkulation';const copy=$('.hero-text',root);if(copy)copy.textContent='Beregn kostpris fra egne dokumenterede priser eller virksomhedens tilkøbte lager og indkøbsbilag.';const side=$('.hero-saas-side',root);if(side)side.hidden=true;
 }
 root.append(panel);
 const navigation=el('nav','paid-actions');navigation.append(...(demo?[['Opskrifter','/demo/modules/opskrifter/'],['Menu / retter','/demo/modules/menu/'],['Kalkulation','/demo/modules/kalkulation/'],['Lager','/demo/modules/lager/'],['Demooversigt','/dashboard.html']]:[['Opskrifter','/modules/drift/recipes.html?forbundet=1'],['Menu / retter','/modules/drift/menu.html?forbundet=1'],['Kalkulation','/modules/kalkulation/index.html?forbundet=1']]).map(([label,href])=>node('a',{className:'btn btn-secondary',href,text:label})));panel.insertBefore(navigation,status);
 const call=(operation,extra={})=>api({operation,...scope,consumer:mode,...extra});
 const alive=token=>!state.disposed&&state.requestSerial===token;
 function note(text,error=false){status.textContent=text;status.dataset.error=error?'true':'false';}
 function deny(text){clear(body);note(text,true);for(const b of root.querySelectorAll('[data-paid-native-create]'))b.setAttribute('aria-disabled','true');}
 async function refresh(){
  const token=++state.requestSerial;try{const d=await call('load');if(!alive(token))return;if(d.companyId!==scope.companyId||d.locationId!==scope.locationId||d.consumer!==mode||!Array.isArray(d.recipes)||!Array.isArray(d.menus))throw Error('Forkert scope i svar');state.data=d;state.pending=null;note(demo?'Demo · fiktive varer og priser. Ingen rigtige produktmærkninger eller bogføring.':'Forbundet arbejdsområde. Gamle, lokale opskrifter er ikke importeret.'+(d.inventoryConnected?' Lager er tilkøbt.':' Lager er ikke tilkøbt; forbundne lagerpriser vises ikke.'));renderList();
   for(const b of root.querySelectorAll('[data-paid-native-create]'))b.setAttribute('aria-disabled',d.canEdit?'false':'true');return true;
  }catch(e){if(alive(token))deny(message(e));return false;}
 }
 async function catalog(reset=false){
  if(!state.data?.inventoryConnected)return;
  if(reset){state.items=[];state.cursor=null;}
  const token=state.requestSerial, r=await call('catalog',{cursor:state.cursor});if(!alive(token))return;
  if(r.companyId!==scope.companyId||r.locationId!==scope.locationId||r.consumer!==mode)throw Error('Forkert lagerscope');
  const existing=new Map(state.items.map(x=>[x.itemId,x]));for(const x of r.items)existing.set(x.itemId,x);state.items=[...existing.values()];state.cursor=r.nextCursor;
 }
 function renderList(){
   state.requestSerial++;clear(body);const search=nativeSearch||node('input',{type:'search',className:'field'});search.type='search';search.placeholder=mode==='menuplaner'?'Søg menuplan':'Søg opskrift';search.dataset.paidSearch='true';
   const toolbar=el('div','paid-actions');toolbar.append(field('Søg',search));
   if(state.data.canEdit&&(mode==='opskrifter'||mode==='menuplaner'&&state.data.recipesConnected))toolbar.append(button(mode==='opskrifter'?'+ Opret opskrift':'Opret menuplan',()=>mode==='opskrifter'?renderRecipeEditor():renderMenuEditor(),true));
   toolbar.append(button('Opdater',refresh));body.append(toolbar);
   const list=nativeList||el('div','');list.className='paid-record-grid';body.append(list);
   const show=()=>{clear(list);const term=search.value.toLowerCase(),rows=(mode==='menuplaner'?state.data.menus:state.data.recipes).filter(x=>x.name.toLowerCase().includes(term));
      if(!rows.length)list.append(el('p','paid-empty',mode==='menuplaner'?'Ingen menuplaner i dette arbejdsområde.':'Ingen opskrifter i dette arbejdsområde.'));
      for(const row of rows){const card=el('article','recipe-card paid-record-card');card.append(el('h3','recipe-title',row.name),el('p','recipe-desc',mode==='menuplaner'?row.dishes.length+' retter':row.category+' · '+row.yieldPortions+' portioner'));
       const actions=el('div','paid-actions');actions.append(button(mode==='kalkulation'?'Beregn':'Se kostpris',()=>showQuote(row),true));
       if(state.data.canEdit&&(mode==='opskrifter'||mode==='menuplaner'&&state.data.recipesConnected))actions.append(button('Rediger',()=>mode==='opskrifter'?renderRecipeEditor(row):renderMenuEditor(row)));
       if(demo&&mode==='opskrifter'){card.append(el('p',row.reviewInfo?.reviewed?'':'paid-warning',row.reviewInfo?.reviewed?'Fiktiv allergengennemgang udført':'Allergener: gennemgang nødvendig'));actions.append(button('Se fiktiv allergengennemgang',()=>showAllergenReview(row)));}
       if(state.data.canEdit&&mode==='opskrifter')actions.append(button('Dupliker',()=>renderRecipeEditor({...row,id:id(),version:0,name:row.name+' (kopi)'})));
       card.append(actions);list.append(card);}
   };search.oninput=show;show();
   if(mode!=='opskrifter')renderIndependentList({mode,state,body,button,el,editor:ownEditor,quote:ownQuote,demo});
   if(demo&&mode==='opskrifter')body.append(button('Fiktive leverandørspecifikationer',showSpecifications));
 }
 function formFrame(title){clear(body);const top=el('div','paid-actions');top.append(button('Tilbage',()=>{if(state.pending){note('Genprøv eller genindlæs den samme registrering først.',true);return;}renderList();}),button('Genindlæs',refresh));body.append(top,el('h3','',title));const form=el('form','paid-editor');body.append(form);return form;}
 async function save(form,operation,value,version){
  if(state.pending){note('Genprøv den samme registrering eller genindlæs før en ny ændring.',true);return;}
  const request={operation,eventId:id(),expectedVersion:version,value};state.pending=request;
  const send=async()=>{const token=++state.requestSerial;for(const e of form.querySelectorAll('input,textarea,select,button'))e.disabled=true;
    try{const r=await call(request.operation,{eventId:request.eventId,expectedVersion:request.expectedVersion,value:request.value});if(!alive(token))return;if(!r?.saved||r.recordId!==request.value.id||r.version!==request.expectedVersion+1)throw Error('Kvitteringen kunne ikke bekræftes.');state.pending=null;if(await refresh())note(demo?'Gemt i demoen og bekræftet af serveren.':'Gemt og bekræftet af serveren.');
    }catch(e){if(!alive(token))return;note(message(e),true);const retry=$('[data-paid-retry]',form)||button('Prøv samme registrering igen',send,true);retry.dataset.paidRetry='true';retry.disabled=false;if(!retry.isConnected)form.append(retry);}};
  await send();
 }
 function renderRecipeEditor(row=null){
  if(!state.data.canEdit)return;
  state.requestSerial++;state.pending=null;const recipeId=row?.id||id(),version=row?.version||0,form=formFrame(row?.version?'Rediger opskrift':'Opret opskrift'),name=input('text',row?.name||''),category=input('text',row?.category||''),desc=node('textarea',{className:'field',value:row?.description||''}),yieldInput=input('number',row?.yieldPortions||1);
  name.required=category.required=true;yieldInput.min='1';yieldInput.required=true;
  form.append(field('Navn',name),field('Kategori',category),field('Beskrivelse',desc),field('Portioner',yieldInput));
  const grid=el('div','paid-lines');form.append(el('h4','','Råvarer'),grid);
  const rows=[];
  const updateSelect=(select,selected)=>{clear(select);select.append(node('option',{value:'',text:'Ikke tilknyttet lager'}));if(selected&&!state.items.some(i=>i.itemId===selected))select.append(node('option',{value:selected,text:'Tidligere lagerbinding – opdater lagerliste'}));for(const item of state.items)select.append(node('option',{value:item.itemId,text:item.name+' · '+item.unit+(item.availableBase===null?' · beholdning ukendt':' · '+item.availableBase)}));select.value=selected||'';};
  const add=(line={})=>{
   const wrap=el('div','paid-line'),ingredient=input('text',line.name||''),qty=input('number',line.quantity||1),unit=node('select',{className:'field'}),item=node('select',{className:'field'});ingredient.required=true;qty.min='0.001';qty.step='any';qty.required=true;
   for(const v of ['g','kg','ml','l','pcs','stk'])unit.append(node('option',{value:v,text:v==='pcs'?'stk':v}));unit.value=line.unit||'g';updateSelect(item,line.inventoryItemId);
   item.disabled=!state.data.inventoryConnected&&!line.inventoryItemId;
   item.addEventListener('change',()=>{const c=state.items.find(i=>i.itemId===item.value);if(c){ingredient.value=c.name;unit.value=c.unit;}});
   const entry={ingredientId:line.ingredientId||id(),wrap,ingredient,qty,unit,item};rows.push(entry);wrap.append(field('Råvare',ingredient),field('Mængde',qty),field('Enhed',unit),field('Lagerbinding',item),button('Fjern',()=>{rows.splice(rows.indexOf(entry),1);wrap.remove();}));grid.append(wrap);
  };
  for(const x of row?.ingredients||[{}])add(x);form.append(button('+ Tilføj råvare',()=>add()));
  if(state.data.inventoryConnected){const loadMore=button('Indlæs lagerets varer',async()=>{try{await catalog(!state.items.length||!state.cursor);for(const x of rows)updateSelect(x.item,x.item.value);loadMore.textContent=state.cursor?'Flere varer':'Opdater lagerliste';note('Lagerliste bekræftet.');}catch(e){note(message(e),true);}},true);form.append(loadMore);loadMore.click();}
  const saveBtn=node('button',{type:'submit',className:'btn btn-primary',text:'Gem opskrift'});form.append(saveBtn);
  form.addEventListener('submit',e=>{e.preventDefault();const value={id:recipeId,name:name.value,category:category.value,description:desc.value,yieldPortions:Number(yieldInput.value),ingredients:rows.map(x=>({ingredientId:x.ingredientId,name:x.ingredient.value,inventoryItemId:x.item.value||null,quantity:Number(x.qty.value),unit:x.unit.value}))};save(form,'saveRecipe',value,version);});
 }
 const demoAllergens=['gluten','krebsdyr','æg','fisk','jordnødder','soja','mælk','nødder','selleri','sennep','sesamfrø','svovldioxid og sulfitter','lupin','bløddyr'];
 function showAllergenReview(row){
  state.requestSerial++;state.pending=null;const form=formFrame('Fiktiv allergengennemgang – '+row.name),info=row.reviewInfo;
  form.append(el('p','paid-warning','Kun simulerede leverandørspecifikationer. Dette er ikke dokumentation eller en godkendelse af en rigtig vareetiket.'));
  for(const s of info?.specifications||[])form.append(el('p','',s.name+': '+(s.revision===null?'Specifikation mangler':'Fiktiv version '+s.revision+' · '+(s.allergens.length?s.allergens.join(', '):'Ingen angivet i demo-specifikation'))));
  form.append(el('p','',info?.complete?'Fiktive angivne allergener: '+(info.allergens.join(', ')||'ingen angivet'):'Gennemgang afventer manglende specifikation'));
  if(info?.complete&&!info.reviewed){const checkBox=input('checkbox');checkBox.required=true;form.append(field('Jeg har gennemgået de fiktive specifikationer',checkBox),node('button',{type:'submit',className:'btn btn-primary',text:'Bekræft fiktiv gennemgang'}));form.addEventListener('submit',e=>{e.preventDefault();if(checkBox.checked)save(form,'reviewAllergens',{id:row.id,signature:info.signature},row.version);});}
 }
 async function showSpecifications(){
  state.pending=null;state.requestSerial++;const form=formFrame('Fiktive leverandørspecifikationer');form.append(el('p','paid-warning','Redigér kun fiktive specifikationer. Ændringer kræver ny allergengennemgang af berørte opskrifter.'));
  try{await catalog(true);}catch(e){note(message(e),true);return;}if(!form.isConnected)return;
  const item=node('select',{className:'field',required:true});item.append(node('option',{value:'',text:'Vælg råvare'}));for(const i of state.items)item.append(node('option',{value:i.itemId,text:i.name}));form.append(field('Fiktiv råvare',item));
  const box=el('div','paid-lines');form.append(box);let selected=null,checks=[];const update=()=>{clear(box);checks=[];selected=(state.data.specifications||[]).find(x=>x.itemId===item.value);if(!item.value)return;box.append(el('p','','Fiktiv version: '+(selected?.revision??'mangler')));for(const allergen of demoAllergens){const c=input('checkbox');c.checked=selected?.allergens.includes(allergen)||false;checks.push({allergen,c});box.append(field(allergen,c));}};
  item.addEventListener('change',update);form.append(node('button',{type:'submit',className:'btn btn-primary',text:'Gem fiktiv specifikation'}));form.addEventListener('submit',e=>{e.preventDefault();if(item.value)save(form,'changeSpecification',{id:item.value,allergens:checks.filter(x=>x.c.checked).map(x=>x.allergen)},selected?.revision??0);});
 }
 function independentContext(){return {demo,mode,state,body,call,alive,button,el,node,field,input,id,clear,formFrame,save,catalog,note,message,money,renderList,scope};}
 function ownEditor(row=null){renderIndependentEditor(independentContext(),row);}
 function ownQuote(row){void renderIndependentQuote(independentContext(),row);}
 function renderMenuEditor(row=null){
  if(!state.data.canEdit)return;state.requestSerial++;state.pending=null;const menuId=row?.id||id(),version=row?.version||0,form=formFrame(row?'Rediger menuplan':'Opret menuplan'),name=input('text',row?.name||'');name.required=true;form.append(field('Menunavn',name));const grid=el('div','paid-lines');form.append(grid);const rows=[];
  const add=(line={})=>{const wrap=el('div','paid-line'),recipe=node('select',{className:'field',required:true}),portions=input('number',line.portions||1);portions.min='1';portions.required=true;recipe.append(node('option',{value:'',text:'Vælg opskrift'}));for(const r of state.data.recipes)recipe.append(node('option',{value:r.id,text:r.name}));recipe.value=line.recipeId||'';const x={wrap,recipe,portions};rows.push(x);wrap.append(field('Opskrift',recipe),field('Portioner',portions),button('Fjern',()=>{rows.splice(rows.indexOf(x),1);wrap.remove();}));grid.append(wrap);};
  for(const x of row?.dishes||[{}])add(x);form.append(button('+ Tilføj ret',()=>add()),node('button',{type:'submit',className:'btn btn-primary',text:'Gem menuplan'}));
  form.addEventListener('submit',e=>{e.preventDefault();save(form,'saveMenu',{id:menuId,name:name.value,dishes:rows.map(x=>({recipeId:x.recipe.value,portions:Number(x.portions.value)}))},version);});
 }
 async function showQuote(row){
  state.requestSerial++;clear(body);body.append(button('Tilbage',renderList),el('h3','',row.name));const target=el('div','paid-quote');body.append(target);
  const portion=mode==='menuplaner'?null:input('number',row.yieldPortions);if(portion){portion.min='1';body.insertBefore(field('Portioner',portion),target);}
  const compute=async()=>{const token=++state.requestSerial;clear(target);target.append(el('p','','Beregner…'));try{
   if(mode==='menuplaner'&&!state.data.recipesConnected){clear(target);target.append(el('p','paid-warning','Opskrifter er ikke tilkøbt. Den gemte menuplan er bevaret, men forbundne kostpriser vises ikke.'));return;}
   let record=row,allRecipes=state.data.recipes;
   if(demo){const fresh=await call('load');if(!alive(token))return;if(fresh.companyId!==scope.companyId||fresh.locationId!==scope.locationId||fresh.consumer!==mode||fresh.demo!==true)throw Error('Forkert demoscope i svar');allRecipes=fresh.recipes;record=(mode==='menuplaner'?fresh.menus:fresh.recipes).find(r=>r.id===row.id&&r.version===row.version);if(!record){const e=Error('Demoopskriften eller menuen er ændret. Opdater listen.');e.code='aborted';throw e;}}
   const recipes=mode==='menuplaner'?allRecipes.filter(r=>record.dishes.some(d=>d.recipeId===r.id)):[record],itemIds=[...new Set(recipes.flatMap(r=>r.ingredients.map(i=>i.inventoryItemId).filter(Boolean)))];
   let projection={...scope,consumer:mode,items:[]};if(state.data.inventoryConnected&&itemIds.length)projection=await call('projection',{itemIds});if(!alive(token))return;
   const scoped={...scope,consumer:mode},q=mode==='menuplaner'?quotePaidMenu(record,allRecipes,projection,scoped):quotePaidRecipe(record,projection,scoped,Number(portion.value));
   clear(target);target.append(el('h4','',q.costMinor===null?'Kostpris mangler':'Kostpris '+money(q.costMinor)),el('p','',demo?'Fiktiv vægtet lagerpris (ekskl. moms). Ikke et verificeret rigtigt indkøbsbilag.':'Seneste attesterede indkøbspris (ekskl. moms), ikke vægtet lagerpris.'));
   if(mode!=='menuplaner')target.append(el('p','',q.portionCostMinor===null?'Pris pr. portion mangler':'Pris pr. portion '+money(q.portionCostMinor)));
   if(!q.complete)target.append(el('p','paid-warning',demo?'Mindst én råvare mangler fiktiv lagerbinding eller pris. Intet beløb er sat til nul.':'Mindst én råvare mangler lagerbinding eller attesteret pris. Intet beløb er sat til nul.'));
   const lines=mode==='menuplaner'?q.dishes.flatMap(d=>d.lines):q.lines;
   for(const x of lines){const r=el('div','paid-quote-line');r.append(el('strong','',x.itemId||'Ikke tilknyttet'),el('span','',money(x.lineCostMinor)),el('span','',x.sourceReceiptId?'Bilag: '+x.sourceReceiptId:demo&&x.status==='demo_weighted_stock'?'Fiktiv lagerpris':'Pris mangler'));target.append(r);}
   for(const x of q.stock){const l=el('p','',x.itemId+': '+x.requiredBase+' '+x.unit+' · beholdning '+x.availableBase+' · mangler '+x.shortageBase);target.append(l);}
  }catch(e){if(alive(token)){clear(target);target.append(el('p','paid-warning',message(e)));}}};
  if(portion)body.insertBefore(button('Beregn',compute,true),target);await compute();
 }
 void refresh();
 return ()=>{state.disposed=true;state.requestSerial++;for(const f of cleanup)f();if(nativeSearch&&searchParent){nativeSearch.oninput=null;searchParent.append(nativeSearch);}if(nativeList&&listParent){clear(nativeList);listParent.append(nativeList);}clear(body);panel.remove();};
}
