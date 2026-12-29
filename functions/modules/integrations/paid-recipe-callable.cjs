'use strict';
const {handlePaidRecipeWorkspace}=require('./paid-recipe-workspace.cjs');
const {createInventoryProjectionTransport}=require('./paid-inventory-projection.cjs');
function makePaidRecipeWorkspaceCallable({db,FieldValue,onCall,HttpsError}){
 return onCall({region:'us-central1',memory:'256MiB',timeoutSeconds:60,maxInstances:5},async request=>{
  try{
   const transport=createInventoryProjectionTransport({enabled:process.env.EWCP_PAID_INVENTORY_PROJECTION_ENABLED==='true',endpoint:process.env.EWCP_PAID_INVENTORY_PROJECTION_ENDPOINT,audience:process.env.EWCP_PAID_INVENTORY_PROJECTION_AUDIENCE});
   return await handlePaidRecipeWorkspace({db,FieldValue,auth:request.auth,data:request.data,transport});
  }catch(e){if(['invalid-argument','permission-denied','unauthenticated','failed-precondition','not-found','already-exists','aborted','resource-exhausted'].includes(e?.code))throw new HttpsError(e.code,e.message);throw new HttpsError('internal','Arbejdsområdet kunne ikke bekræftes.');}
 });
}
module.exports={makePaidRecipeWorkspaceCallable};
