"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
if(!globalThis.crypto)globalThis.crypto=crypto.webcrypto;
const {safeWrite}=require("../assets/maintenance.js");

test("separate same-origin Workspace writers serialize and reject a stale revision",async()=>{
  const path="data/operational-metrics.json";
  const encode=value=>new TextEncoder().encode(JSON.stringify(value));
  const decode=bytes=>JSON.parse(new TextDecoder().decode(bytes));
  const missing=()=>Object.assign(Error("Synthetic file missing"),{name:"NotFoundError"});
  const files=new Map([[path,encode({schemaVersion:1,revision:0,writer:"synthetic-prior"})]]);
  const targetWrites=[];
  let revision=0,signalPreflight,releasePreflight,signalSecondLockRequest,signalStaleComplete,lockRequests=0;
  const atPreflight=new Promise(resolve=>{signalPreflight=resolve;});
  const preflightHold=new Promise(resolve=>{releasePreflight=resolve;});
  const secondLockRequest=new Promise(resolve=>{signalSecondLockRequest=resolve;});
  const staleComplete=new Promise(resolve=>{signalStaleComplete=resolve;});
  const lockTails=new Map();
  const locks={request(name,options,callback){
    if(++lockRequests===2)signalSecondLockRequest();
    const prior=lockTails.get(name)||Promise.resolve();
    let release;
    const hold=new Promise(resolve=>{release=resolve;});
    const tail=prior.catch(()=>{}).then(()=>hold);
    lockTails.set(name,tail);
    return prior.catch(()=>{}).then(()=>callback({name,mode:options.mode})).finally(()=>{
      release();
      if(lockTails.get(name)===tail)lockTails.delete(name);
    });
  }};
  const priorNavigator=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{locks,storage:{getDirectory:async()=>({})}}});

  function adapter(name,{pauseAtPreflight=false,loadedRevision=0}={}){
    let targetReads=0;
    return{
      journalTarget:filePath=>"System Files/Workspace/"+filePath,
      async read(filePath){
        if(filePath===path&&++targetReads===2&&pauseAtPreflight){
          signalPreflight();
          await preflightHold;
        }
        const bytes=files.get(filePath);
        if(!bytes)throw missing();
        return new Uint8Array(bytes);
      },
      async beginMutation(){
        if(revision!==loadedRevision)throw Error("Synthetic stale Workspace revision");
        return{expected:loadedRevision};
      },
      async rawWrite(filePath,bytes){
        if(filePath===path)targetWrites.push(name);
        files.set(filePath,new Uint8Array(bytes));
      },
      async completeMutation(token){
        if(revision!==token.expected)throw Error("Synthetic stale Workspace revision");
        revision++;
        if(name==="stale")signalStaleComplete();
      },
      cancelMutation(){},
      async cleanupJournal(filePath){files.delete(filePath);},
      async remove(filePath){files.delete(filePath);},
      failure(){}
    };
  }

  try{
    const current=encode({schemaVersion:1,revision:1,writer:"synthetic-current"});
    const stale=encode({schemaVersion:1,revision:1,writer:"synthetic-stale"});
    const currentSave=safeWrite(adapter("current",{pauseAtPreflight:true}),path,current);
    await atPreflight;
    const staleSave=safeWrite(adapter("stale"),path,stale);
    await Promise.race([secondLockRequest,staleComplete]);
    releasePreflight();

    const [currentResult,staleResult]=await Promise.allSettled([currentSave,staleSave]);
    assert.equal(currentResult.status,"fulfilled",currentResult.reason?.message||"the lock owner completes its verified write");
    assert.equal(staleResult.status,"rejected","a second tab loaded against the old revision must fail closed");
    assert.match(staleResult.reason.message,/stale Workspace revision/i);
    assert.deepEqual(targetWrites,["current"],"the stale writer must stop before touching the target");
    assert.deepEqual(decode(files.get(path)),decode(current));
    assert.equal(revision,1);
    assert.equal([...files.keys()].some(filePath=>filePath.includes(".moondog-txn-")),false);
  }finally{
    releasePreflight();
    if(priorNavigator)Object.defineProperty(globalThis,"navigator",priorNavigator);
    else delete globalThis.navigator;
  }
});

test("served Workspace browsers fail closed when Web Locks are unavailable",async()=>{
  const path="data/current-state.json";
  const previous=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  const previousLocation=Object.getOwnPropertyDescriptor(globalThis,"location");
  let writes=0;
  Object.defineProperty(globalThis,"location",{configurable:true,value:{protocol:"https:"}});
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{storage:{getDirectory:async()=>({})}}});
  const io={
    async read(){return new TextEncoder().encode("{}");},
    async beginMutation(){return{expected:1};},
    async rawWrite(){writes++;},
    async completeMutation(){},
    async remove(){},
  };
  try{
    await assert.rejects(
      safeWrite(io,path,new TextEncoder().encode("{}")),
      /cannot safely serialize Workspace writes/i,
    );
    assert.equal(writes,0,"unsupported browsers must fail before creating a journal or changing Workspace data");
  }finally{
    if(previous)Object.defineProperty(globalThis,"navigator",previous);
    else delete globalThis.navigator;
    if(previousLocation)Object.defineProperty(globalThis,"location",previousLocation);
    else delete globalThis.location;
  }
});

test("Workspace lock denial explains that no write began",async()=>{
  const path="data/current-state.json";
  const previous=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  const operations=[];
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{
    storage:{getDirectory:async()=>({})},
    locks:{request:async()=>{throw Object.assign(Error("opaque browser lock denial"),{name:"NotAllowedError"});}}
  }});
  const io={
    async read(){operations.push("read");return new TextEncoder().encode("{}");},
    async beginMutation(){operations.push("beginMutation");return{expected:1};},
    async rawWrite(){operations.push("rawWrite");},
    async completeMutation(){operations.push("completeMutation");},
    async remove(){operations.push("remove");}
  };
  try{
    await assert.rejects(
      safeWrite(io,path,new TextEncoder().encode("{}")),
      /could not acquire the safe Workspace write lock.*no Workspace data was changed/i,
    );
    assert.deepEqual(operations,[],"a denied lock must stop before reading or mutating Workspace data");
  }finally{
    if(previous)Object.defineProperty(globalThis,"navigator",previous);
    else delete globalThis.navigator;
  }
});
