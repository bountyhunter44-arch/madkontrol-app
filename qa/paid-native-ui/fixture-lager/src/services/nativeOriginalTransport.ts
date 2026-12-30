import { getStorage } from "firebase-admin/storage";
import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
export async function writeNativeOriginal(path:string,bytes:Buffer,contentType:string,sha256:string):Promise<void>{
 const file=getStorage().bucket().file(path);
 try{await file.save(bytes,{resumable:false,validation:"crc32c",metadata:{contentType,cacheControl:"private, no-store"},preconditionOpts:{ifGenerationMatch:0}});}
 catch(e){if((e as {code?:number|string}).code!==412&&(e as {code?:number|string}).code!=="412")throw e;}
 const [m]=await file.getMetadata();if(m.contentType!==contentType||Number(m.size)!==bytes.length)throw new HttpsError("already-exists","Original invoice differs.");
 const [stored]=await file.download();if(createHash("sha256").update(stored).digest("hex")!==sha256)throw new HttpsError("already-exists","Original invoice differs.");
}
