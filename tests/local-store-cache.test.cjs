"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {createStoreCache,viewSnapshot}=require("../assets/local-store-cache.js");
const key={sourceId:"test",storeId:"A"},stamp="2026-12-18T22:00:00.000Z";
const record={metric:"count",kind:"actual",periodEnd:"2026-12-18",value:0};
const data={...key,records:[record]};
function disk(){let stored=null,active=true;
 const io={readJson:async()=>structuredClone(stored),writeJson:async(_,v,{isCurrent})=>{if(!isCurrent())throw Error("lost");stored=structuredClone(v);},isCurrent:()=>active,now:()=>stamp};
 return {io,read:()=>structuredClone(stored),close:()=>{active=false;}};
}
test("last successful write survives reopen and has a separately labeled data date",async()=>{
 const d=disk();await createStoreCache(d.io).save(key,data);
 const saved=await createStoreCache(d.io).load(key);assert.equal(saved.records[0].value,0);
 assert.deepEqual(viewSnapshot(saved,"sync-unavailable"),{state:"saved-copy",asOf:"2026-12-18",lastSuccessfulSync:stamp});
 assert.equal(await createStoreCache(d.io).load({...key,storeId:"B"}),null);
 assert.deepEqual(Object.keys(d.read()).sort(),["records","sourceId","storeId","syncedAt","version"]);
});
test("wrong store, stale period and invalid or partial snapshots preserve saved data",async()=>{
 const d=disk(),f=createStoreCache(d.io);await f.save(key,data);
 await assert.rejects(f.save(key,{...data,storeId:"B"}),/Wrong store/);
 for(const records of [[],[{...record,value:null}],[{...record,periodEnd:"2026-12-17"}],[{...record,metric:"unexpected"}]]){
  await assert.rejects(f.save(key,{...data,records}));
 }
 assert.equal((await f.load(key)).records[0].periodEnd,"2026-12-18");
});
test("queued write cannot commit after Workspace changes",async()=>{
 const d=disk(),f=createStoreCache(d.io),promise=f.save(key,data);d.close();
 await assert.rejects(promise,/Workspace changed/);assert.equal(d.read(),null);
});
