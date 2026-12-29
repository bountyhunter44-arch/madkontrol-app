const connected=new URLSearchParams(location.search).get('forbundet')==='1';
if(connected){
 const mode=document.documentElement.dataset.paidConsumer;
 let dispose=null,epoch=0;
 const {mountPaidWorkspace}=await import('/modules/paid/paid-module-ui.mjs');
 const {openPaidModuleSession}=await import('/modules/paid/paid-module-session.mjs');
 await openPaidModuleSession({mode,onScope:async(scope,api)=>{
   const n=++epoch;if(dispose)dispose();
   const next=mountPaidWorkspace({mode,scope,api});
   if(n===epoch)dispose=next;else next();
 },onSignOut:()=>{epoch++;if(dispose)dispose();}});
}
