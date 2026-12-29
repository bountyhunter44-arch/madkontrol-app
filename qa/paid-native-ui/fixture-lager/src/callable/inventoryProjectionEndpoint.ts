import type { Firestore } from "firebase-admin/firestore";
import { HttpsError, onRequest } from "firebase-functions/v2/https";
import { OAuth2Client } from "google-auth-library";
import { getPaidInventoryCostProjection, listPaidInventoryCatalog } from "../services/inventoryCostProjection.service";

interface Identity {sourceProject:"madkontrollen";serviceAccount:string}
interface Config {audience:string;allowedServiceAccounts:string[]}
type VerifiedPayload={iss?:string;aud?:string;email?:string;email_verified?:boolean;sub?:string};
export function readInventoryProjectionAuthConfig(env:NodeJS.ProcessEnv):Config|null{
  const audience=(env.EWCP_INVENTORY_PROJECTION_AUDIENCE??"").trim(),allowedServiceAccounts=(env.EWCP_INVENTORY_PROJECTION_SERVICE_ACCOUNTS??"").split(",").map(x=>x.trim()).filter(Boolean);
  if(!audience.startsWith("https://")||!allowedServiceAccounts.length||allowedServiceAccounts.some(x=>!/^[-a-zA-Z0-9._]+@[-a-zA-Z0-9.]+\.gserviceaccount\.com$/.test(x)))return null;
  return {audience,allowedServiceAccounts};
}
export async function authenticateInventoryProjection(authorization:string|undefined,config:Config|null,verify:(token:string,audience:string)=>Promise<VerifiedPayload|undefined>):Promise<Identity>{
  if(!config)throw new HttpsError("failed-precondition","Inventory projection service is not configured");
  const token=authorization?.match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1];if(!token)throw new HttpsError("unauthenticated","Service credential required");
  let p:VerifiedPayload|undefined;try{p=await verify(token,config.audience)}catch{throw new HttpsError("unauthenticated","Invalid service credential")}
  if(!p||!["https://accounts.google.com","accounts.google.com"].includes(p.iss??"")||p.aud!==config.audience||p.email_verified!==true||!p.sub||!p.email||!config.allowedServiceAccounts.includes(p.email))throw new HttpsError("permission-denied","Service credential is not authorized");
  return {sourceProject:"madkontrollen",serviceAccount:p.email};
}
const status:Record<string,number>={"invalid-argument":400,"unauthenticated":401,"permission-denied":403,"failed-precondition":409,"already-exists":409};
export function createInventoryProjectionEndpoint(db:Firestore){
  const google=new OAuth2Client();
  return onRequest({region:"us-central1",invoker:"private",timeoutSeconds:30,maxInstances:5,cors:false},async(req,res)=>{
    if(req.method!=="POST"){res.status(405).json({accepted:false,code:"METHOD_NOT_ALLOWED"});return;}
    try{
      const ctx=await authenticateInventoryProjection(req.headers.authorization,readInventoryProjectionAuthConfig(process.env),async(token,audience)=>(await google.verifyIdToken({idToken:token,audience})).getPayload());
      const projection=req.body?.mode==='catalog'?await listPaidInventoryCatalog(db,ctx,req.body):await getPaidInventoryCostProjection(db,ctx,req.body);res.status(200).json(projection);
    }catch(error){
      if(error instanceof HttpsError){res.status(status[error.code]??500).json({accepted:false,code:error.code});return;}
      res.status(500).json({accepted:false,code:"INVENTORY_PROJECTION_FAILED"});
    }
  });
}
