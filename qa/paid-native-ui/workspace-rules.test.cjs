'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {initializeTestEnvironment,assertFails}=require('@firebase/rules-unit-testing'),web=require('firebase/firestore');
const {api,seed,scope,auth,release}=require('./fixture-server.cjs');
const host=process.env.FIRESTORE_EMULATOR_HOST;if(!/^127\.0\.0\.1:\d+$/.test(host||'')||!process.env.MADKONTROLLEN_RULES_FILE)throw Error('Explicit local emulator and active rule fixture required');
(async()=>{let rules;try{
 const expected='a21d9000e9f9c507b2251cd35708e025a59058039958363c8571f757a4a20d68',raw=fs.readFileSync(process.env.MADKONTROLLEN_RULES_FILE);assert.equal(crypto.createHash('sha256').update(raw).digest('hex'),expected);
 await seed();const value={id:'recipe-test',name:'Tomatsuppe',category:'Suppe',description:'Enkel opskrift',yieldPortions:2,ingredients:[{ingredientId:'ingredient-test',name:'Tomat',inventoryItemId:'tomato',quantity:50,unit:'g'}]};await api({operation:'saveRecipe',...scope,consumer:'opskrifter',eventId:'write-event',expectedVersion:0,value});
 const [h,port]=host.split(':');rules=await initializeTestEnvironment({projectId:'demo-paid-ui-source',firestore:{host:h,port:Number(port),rules:raw.toString('utf8')}});
 const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex'),doc='paidRecipeWorkspacesV1/'+hash([scope.companyId,scope.locationId]),event=doc+'/events/'+hash([auth.uid,'write-event']);
 for(const uid of [auth.uid,'employee-ui','foreign-ui']){const client=rules.authenticatedContext(uid).firestore();for(const p of [doc,event]){await assertFails(web.getDoc(web.doc(client,p)));await assertFails(web.setDoc(web.doc(client,p),{forged:true},{merge:true}));await assertFails(web.deleteDoc(web.doc(client,p)));}}
 const read=await api({operation:'load',...scope,consumer:'opskrifter'});assert.equal(read.recipes[0].name,'Tomatsuppe');
 console.log('PASS exact previous active source rules hash a21d9000 deny all client direct paid workspace and immutable events, while actual scoped native callable read/write succeeds.');
 }finally{if(rules)await rules.cleanup();await release();}})().catch(e=>{console.error(e);process.exitCode=1;});
