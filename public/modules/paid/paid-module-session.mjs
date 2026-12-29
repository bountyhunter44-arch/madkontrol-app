import {setupAuthGate} from '/core/auth.js';
import {loadLayout} from '/core/layout.js';
import app from '/core/firebase-config.js';
import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js';
export async function openPaidModuleSession({mode,onScope,onSignOut}){
 await loadLayout();
 const call=httpsCallable(getFunctions(app,'us-central1'),'paidRecipeWorkspaceV1');
 await setupAuthGate({appName:'Madkontrollen – '+mode,onSignedOut,onAuthenticated:async({user,profile})=>{
  const companyId=String(profile.companyId||profile.organizationId||'').trim();
  const ids=new Set([...(Array.isArray(profile.locationIds)?profile.locationIds:[]),profile.locationId,profile.primaryLocationId].filter(Boolean));
  const selected=sessionStorage.getItem('mkp_selected_locationId'),locationId=selected&&ids.has(selected)?selected:String(profile.primaryLocationId||profile.locationId||'').trim();
  if(!user?.uid||!companyId||!locationId){onSignOut();return;}
  await onScope({companyId,locationId},async request=>(await call(request)).data);
 }});
}
