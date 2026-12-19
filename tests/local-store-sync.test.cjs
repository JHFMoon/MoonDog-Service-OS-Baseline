"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {makeStoreSync,HOUR}=require("../assets/local-store-sync.js");
const site="https://source.invalid/report";
const a={storeId:"A",name:"Hills",market:"North"},b={storeId:"B",name:"Hills",market:"South"};
const catalog={version:1,sourceId:"sample",stores:[a,b]};
const packet={...catalog,rows:[{storeId:"A",metric:"open_wip",periodEnd:"2026-12-18",kind:"actual",value:4}]};
const pending=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise};};
function harness(extra={}){
 const calls=[],timers=new Set(),tick=async()=>{const t=[...timers][0];timers.delete(t);t.fn();await new Promise(setImmediate);};
 return {...makeStoreSync({
  loadDirectory:async r=>{calls.push(["directory",r.site]);return catalog;},
  readStore:async r=>{calls.push(["read",r.site,r.storeId]);return packet;},
  saveIdentity:async (v,g)=>{assert.ok(g.isCurrent());calls.push(["identity",v]);},
  saveRecords:async (v,g)=>{assert.ok(g.isCurrent());calls.push(["save",v]);},
  policy:()=>({today:"2026-12-18",allowedMetrics:["open_wip"]}),
  setTimer:(fn,ms)=>{assert.equal(ms,HOUR);const t={fn};timers.add(t);return t;},
  clearTimer:t=>timers.delete(t),...extra
 }),calls,timers,tick};
}
test("directory first, pick once, then store-only sync now and hourly until close",async()=>{
 const f=harness();
 const state=await f.open({site});assert.equal(state.status,"choose-store");assert.equal(state.stores.length,2);
 assert.deepEqual(f.calls,[["directory",site]]);
 assert.equal((await f.select("unknown")).status,"unknown-store");
 assert.deepEqual(await f.select("A"),{status:"synced",configured:true});
 assert.deepEqual(f.calls[1],["identity",{site,sourceId:"sample",...a}]);
 assert.deepEqual(f.calls[2],["read",site,"A"]);
 assert.equal(f.timers.size,1);
 await f.tick();assert.deepEqual(f.calls[4],["read",site,"A"]);
 f.close();assert.equal(f.timers.size,0);
});
test("reopen syncs remembered identity without showing a picker; mismatched identity doesn't sync",async()=>{
 const f=harness(), remembered={site,sourceId:"sample",...a};
 assert.deepEqual(await f.open({site,remembered}),{status:"synced",configured:true});
 assert.equal(f.calls.some(c=>c[0]==="identity"),false);
 f.close();
 assert.equal((await f.open({site,remembered:{...remembered,storeId:"unknown"}})).status,"identity-mismatch");
 assert.equal(f.timers.size,0);
});
test("never save or schedule after close during a pending read",async()=>{
 const waiting=pending(),begin=pending();
 const f=harness({readStore:r=>{begin.resolve(r.signal);return waiting.promise;}});
 await f.open({site});const selected=f.select("A"),signal=await begin.promise;
 f.close(); assert.ok(signal.aborted);
 waiting.resolve(packet);assert.equal((await selected).status,"closed");
 assert.equal(f.timers.size,0);assert.equal(f.calls.some(c=>c[0]==="save"),false);
});

test("cold offline reopen keeps verified copy and rechecks the remembered store at the next hour",async()=>{
 const remembered={site,sourceId:"sample",...a},events=[];
 let available=false, displayed={mode:"saved-copy",value:2};
 const f=harness({
  loadDirectory:async()=>{events.push("directory");if(!available)throw Error("offline");return catalog;},
  readStore:async request=>{assert.equal(request.storeId,"A");assert.equal(request.sourceId,"sample");events.push("read-A");return packet;},
  saveRecords:async result=>{assert.equal(result.storeId,"A");displayed={mode:"synced",value:result.records[0].value};},
  onStatus:status=>events.push(status)
 });
 assert.deepEqual(await f.open({site,remembered}),{status:"sync-unavailable",configured:true});
 assert.deepEqual(displayed,{mode:"saved-copy",value:2});assert.equal(f.timers.size,1);
 available=true;await f.tick();
 assert.deepEqual(events,["directory","sync-unavailable","directory","read-A","synced"]);
 assert.deepEqual(displayed,{mode:"synced",value:4});assert.equal(f.timers.size,1);
 assert.equal(f.calls.some(c=>c[0]==="identity"),false);f.close();assert.equal(f.timers.size,0);
});
test("offline retry stops on a changed source without requesting rows",async()=>{
 const remembered={site,sourceId:"sample",...a};let available=false,reads=0;
 const f=harness({loadDirectory:async()=>{if(!available)throw Error("offline");return {...catalog,sourceId:"other"};},readStore:async()=>{reads++;return packet;}});
 await f.open({site,remembered});assert.equal(f.timers.size,1);available=true;await f.tick();
 assert.equal(reads,0);assert.equal(f.timers.size,0);
});
