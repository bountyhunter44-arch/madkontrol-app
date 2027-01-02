'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),http=require('http'),cp=require('child_process');
const root=path.resolve(__dirname,'../..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'recipe-browser-')),runtime=path.join(dir,'runtime'),output=path.join(dir,'public');
fs.cpSync(path.join(__dirname,'central-fixture'),runtime,{recursive:true});
cp.execFileSync(process.execPath,[path.join(root,'demo-integration/recipe-family/apply-central-extension.cjs'),runtime,root]);
cp.execFileSync(process.execPath,[path.join(root,'demo-integration/recipe-family/build-native-demo.cjs'),root,output]);
const D=require(path.join(runtime,'multimodule-domain.cjs')),S=require(path.join(runtime,'demo-scenario.js'));
const now=Date.now(),scope={companyId:'demo-fixture-company',locationId:'demo-fixture-location',uid:'demo-fixture-actor',createdMs:now,expiresAtMs:now+3600000,projectionEnabled:true};
let state=D.fromProjection(scope,S.buildDemoProjection(scope,now),scope.uid),tick=now,actor=scope.uid;
const adapter=`const endpoint=async data=>{const r=await fetch('/qa/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const d=await r.json();if(!r.ok){const e=Error(d.error);e.code=d.code;throw e;}return d;};export const demoClient={snapshot:async()=> (await endpoint({operation:'snapshot'})).snapshot,apply:event=>endpoint({operation:'apply',event}),watchScope:onInvalid=>{const f=()=>onInvalid('Demoidentiteten er skiftet');window.addEventListener('qa-invalid',f);return ()=>window.removeEventListener('qa-invalid',f);}};`;
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');const json=(data,status=200)=>{res.statusCode=status;res.setHeader('content-type','application/json');res.end(JSON.stringify(data));};
 try{
  if(url.pathname==='/qa/api'){
   const data=JSON.parse(await new Promise(resolve=>{let b='';req.on('data',x=>b+=x);req.on('end',()=>resolve(b));}));
   if(data.operation==='qa-expire'){tick=scope.expiresAtMs;return json({ok:true});}
   if(data.operation==='qa-receive'){const e={type:'inventory.purchase.received',eventId:'browser-receipt',payload:{purchaseId:'demo-receipt',supplierId:state.suppliers[0].id,invoiceNumber:'FIKTIV-001',lines:[{ingredientId:state.ingredients[0].id,quantityBase:1000,netMinor:4000,taxMinor:1000}]}};state=D.applyEvent(state,e,tick).state;return json({ok:true});}
   D.requireScope(state,scope,actor,tick);
   if(data.operation==='snapshot')return json({snapshot:D.snapshot(state)});
   if(data.operation==='apply'){const out=D.applyEvent(state,data.event,tick);state=out.state;return json({snapshot:D.snapshot(state),receipt:out.receipt,replayed:out.replayed});}
   return json({error:'Unknown fixture operation'},400);
  }
  if(url.pathname==='/core/multimodule-demo-client.mjs'){res.setHeader('content-type','text/javascript');return res.end(adapter);}
  const rel=decodeURIComponent(url.pathname).replace(/^\//,'')+(url.pathname.endsWith('/')?'index.html':'');
  if(rel.includes('..'))throw Error('invalid path');
  const a=path.join(output,rel),b=path.join(root,'public',rel),f=fs.existsSync(a)?a:b;
  if(!fs.existsSync(f)||!fs.statSync(f).isFile()){res.statusCode=404;return res.end('not found');}
  res.setHeader('content-type',f.endsWith('.html')?'text/html; charset=utf-8':/\.m?js$/.test(f)?'text/javascript; charset=utf-8':f.endsWith('.css')?'text/css':'application/octet-stream');
  fs.createReadStream(f).pipe(res);
 }catch(e){return json({error:e.message,code:e.code||'internal'},400);}
});
server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port));
process.on('SIGTERM',()=>{server.close(()=>{fs.rmSync(dir,{recursive:true,force:true});process.exit(0);});});
