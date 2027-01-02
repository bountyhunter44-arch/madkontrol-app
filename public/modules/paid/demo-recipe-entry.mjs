import {mountPaidWorkspace} from '/modules/paid/paid-module-ui.mjs';
import {openDemoRecipeSession} from '/modules/paid/demo-recipe-adapter.mjs';
import {demoClient} from '/core/multimodule-demo-client.mjs';
const mode=document.documentElement.dataset.paidConsumer;
const page=document.querySelector(mode==='opskrifter'?'.recipes-page':mode==='menuplaner'?'.menu-page':'.page-content');
let dispose=null,stop=null,invalidated=false;
const status=document.createElement('p');status.className='paid-status';status.setAttribute('role','status');status.textContent='Kontrollerer aktiv demo…';
const mount=document.querySelector('#headerMount')||document.body;mount.prepend(status);
const links=document.createElement('nav');links.className='paid-actions';
for(const [title,href] of [['Madkontrollen – demooversigt','/dashboard.html'],['Start demo','/demo/start.html']]){const a=document.createElement('a');a.textContent=title;a.href=href;a.className='btn btn-secondary';links.append(a);}
mount.append(links);
function invalidate(reason){if(invalidated)return;invalidated=true;dispose?.();stop?.();if(page){page.inert=true;page.hidden=true;}status.dataset.error='true';status.textContent='Demoen er ikke tilgængelig: '+String(reason||'Start en aktiv demo fra forsiden.');}
if(page)page.inert=true;
try{
 stop=await openDemoRecipeSession({mode,client:demoClient,onInvalid:invalidate,onScope:async(scope,api)=>{
   if(invalidated)return;
   for(const a of page.querySelectorAll('a[href]')){const href=a.getAttribute('href');if(href!=='#')a.hidden=true;}
   dispose=mountPaidWorkspace({mode,scope,api});
   page.inert=false;status.textContent='DEMO · fiktive data · ingen rigtig bogføring eller produktmærkning';
 }});
}catch(e){invalidate(e.message);}
