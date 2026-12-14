"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const {createHash}=require("node:crypto");
const hashBytes=bytes=>Buffer.from(bytes instanceof ArrayBuffer?new Uint8Array(bytes):bytes);

const app=fs.readFileSync(path.join(__dirname,"..","assets","app.js"),"utf8");
const deleteGuardStart=app.indexOf("  async function removeSourceEntryWithByteGuard(");
const deleteGuardEnd=app.indexOf("\n  async function removeSourceEntry(",deleteGuardStart);
const deleteGuard=app.slice(deleteGuardStart,deleteGuardEnd);
const byteGuardStart=app.indexOf("  function sameByteContent(");
const byteGuardEnd=app.indexOf("\n  function stopXlsxWorker",byteGuardStart);
const byteGuard=app.slice(byteGuardStart,byteGuardEnd);
const helperStart=app.indexOf("  function supplementalSnapshotKey(");
const helperEnd=app.indexOf("\n  function pruneSupplementalSnapshots",helperStart);
const helper=app.slice(helperStart,helperEnd);
const start=app.indexOf("  async function importNextAppointmentsFile(");
const end=app.indexOf("  const VIR_NAME_CODES =",start);
assert.ok(helperStart>=0&&helperEnd>helperStart,"production supplemental snapshot key function must exist");
assert.ok(deleteGuardStart>=0&&deleteGuardEnd>deleteGuardStart,"production byte-guarded source cleanup wrapper must exist");
assert.ok(byteGuardStart>=0&&byteGuardEnd>byteGuardStart,"production exact-byte comparison helper must exist");
assert.ok(start>=0&&end>start,"production Next Appointments importer must exist");
const importer=app.slice(start,end);

function fixture({failWrite=false,mismatchReadback=false,confirmReplacement=true,equivalent=false,unreadableDuplicate=false,incomingPeriodEnd="2026-10-20",previousPeriodEnd=incomingPeriodEnd,supplementalMode=false,legacySupplemental=false,onHash=async bytes=>createHash("sha256").update(hashBytes(bytes)).digest("hex"),replaceSourceBeforeTargetWrite=false,replaceSourceAfterTargetWrite=false}={}){
  const key=incomingPeriodEnd,previousKey=previousPeriodEnd;
  const previous={sourceFile:"older.csv",importedAt:"2026-10-21T00:00:00.000Z",periodStart:"2026-10-20",periodEnd:previousKey,observationDate:"2026-10-21",appointmentCount:1,appointments:[{id:"synthetic-old"}],validation:{parser:"v1"}};
  const incoming=equivalent
    ?{sourceFile:"new-name.csv",importedAt:"2026-10-24T00:00:00.000Z",periodStart:"2026-10-20",periodEnd:key,observationDate:"2026-10-24",appointmentCount:1,appointments:[{id:"synthetic-old"}],validation:{parser:"v2"}}
    :{sourceFile:"synthetic-next-appointments.csv",importedAt:"2026-10-24T00:00:00.000Z",periodStart:"2026-10-20",periodEnd:key,observationDate:"2026-10-24",appointmentCount:2,appointments:[{id:"synthetic-a"},{id:"synthetic-b"}],identityConflicts:[],validation:{parser:"v2"}};
  const supplementalSnapshots={};
  const previousSupplementalKey=`appointments-created-summary|${legacySupplemental?"2026-10-31":previousKey}|service-department`;
  if(supplementalMode){const saved={family:"appointments-created-summary",sourceFile:"older-summary.csv",importedAt:"2026-10-22T00:00:00.000Z",periodStart:"2026-10-01",periodEnd:"2026-10-31",variant:"service-department",metrics:{appointmentCount:1}};if(!legacySupplemental)saved.coverageDate=previousKey;supplementalSnapshots[previousSupplementalKey]=saved;}
  const model={operationalMetrics:{nextAppointments:{snapshots:{[previousKey]:previous}},supplementalReports:{snapshots:supplementalSnapshots},updatedAt:"prior-update"}};
  const before=structuredClone(model.operationalMetrics),events=[];
  let currentCsv="synthetic report";
  let replacementInstalled=false;
  const sourceHandle=async()=>({getFile:async()=>({text:async()=>currentCsv,arrayBuffer:async()=>new TextEncoder().encode(currentCsv).buffer,lastModified:Date.parse("2026-10-24T16:30:00.000Z")})});
  const deleteGuards=new Map();
  let durable=unreadableDuplicate?null:structuredClone(model.operationalMetrics);
  const context={
    model,structuredClone,window:{confirm:()=>confirmReplacement},slug:value=>String(value).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,""),
    sourceFileHandle:sourceHandle,
    parseNextAppointmentsCsv:()=>structuredClone(incoming),
    parseAppointmentsCreatedSummaryCsv:()=>{if(!supplementalMode)throw Error("not a supplemental source");return{family:"appointments-created-summary",sourceFile:"synthetic-summary.csv",importedAt:"2026-10-24T00:00:00.000Z",periodStart:"2026-10-01",periodEnd:"2026-10-31",variant:"service-department",metrics:{appointmentCount:equivalent?1:2},validation:{parser:"synthetic"}};},
    supplementalSnapshotKey:undefined,
    pruneDatedSnapshots:snapshots=>snapshots,
    pruneSupplementalSnapshots:snapshots=>snapshots,
    OPERATIONAL_METRICS_PATH:["data","operational-metrics.json"],
    now:()=>"2026-10-24T00:00:00.000Z",
    sha256:async bytes=>onHash(bytes,model),TextEncoder,TextDecoder,ArrayBuffer,Uint8Array,
    xlsxSourceDeleteGuards:deleteGuards,
    writeJson:async(_path,value,_restoreId,writeOptions={})=>{events.push("write");if(failWrite)throw Error("synthetic durable write failure");if(replaceSourceBeforeTargetWrite)currentCsv="synthetic replacement report";if(typeof writeOptions.beforeTargetWrite==="function")await writeOptions.beforeTargetWrite();durable=structuredClone(value);},
    readJson:async()=>{events.push("read");if(replaceSourceAfterTargetWrite&&!replacementInstalled){currentCsv="synthetic replacement report";replacementInstalled=true;}const value=structuredClone(durable);if(mismatchReadback&&value)value.nextAppointments.snapshots[key].appointmentCount+=1;return value;},
    addHistory:async(type,message,details)=>events.push({type,message,details}),
    removeSourceEntry:async name=>{const expected=deleteGuards.get(name);if(expected){const latest=await(await sourceHandle()).getFile(),latestBytes=await latest.arrayBuffer();if(!Buffer.from(latestBytes).equals(Buffer.from(expected)))throw new Error(`${name} changed while it was being checked and was left in place.`);}events.push({type:"remove",name});},
    renderOverviewIntelligence:()=>events.push("render")
  };
  vm.runInNewContext(byteGuard+"\n"+deleteGuard+"\n"+helper+"\n"+importer+"\nglobalThis.runImport=importNextAppointmentsFile;",context);
  return{run:(deleteAfterSuccess=false,allowInteractiveReplacement=false)=>context.runImport("synthetic-next-appointments.csv",deleteAfterSuccess,allowInteractiveReplacement),model,before,events,key,previousKey,durable:()=>durable,incoming,previous,currentSource:()=>currentCsv,replaceCurrentSource:value=>{currentCsv=value;}};
}

test("automatic same-period conflict fails closed before mutation or source cleanup",async()=>{
  const f=fixture();
  await assert.rejects(f.run(true),/different Next Appointments report.*source was retained/);
  assert.deepEqual(JSON.parse(JSON.stringify(f.model.operationalMetrics)),JSON.parse(JSON.stringify(f.before)));
  assert.deepEqual(f.events,[]);
});

test("manual same-period replacement requires confirmation and verifies durable read-back before cleanup",async()=>{
  const f=fixture();
  const expectedSourceSha256=createHash("sha256").update(new TextEncoder().encode(f.currentSource())).digest("hex");
  await f.run(true,true);
  const saved=f.model.operationalMetrics.nextAppointments.snapshots[f.key];
  assert.deepEqual(JSON.parse(JSON.stringify(saved)),JSON.parse(JSON.stringify({...f.incoming,sourceModifiedAt:"2026-10-24T16:30:00.000Z",sourceSha256:expectedSourceSha256,sourceStoreConfidence:"configured-destination-only"})));
  assert.equal(f.durable().nextAppointments.snapshots[f.key].sourceStoreConfidence,"configured-destination-only");
  assert.deepEqual(JSON.parse(JSON.stringify(f.durable().nextAppointments.snapshots[f.key])),JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(f.events.slice(0,2),["write","read"],"read-back must follow the durable write");
  assert.equal(f.events[2].type,"next-appointments-import");
  assert.match(f.events[2].message,/^Replaced Next Appointments snapshot through 2026-10-20$/);
  assert.equal(f.events[2].details.fileName,"synthetic-next-appointments.csv");
  assert.equal(f.events[2].details.sourceModifiedAt,"2026-10-24T16:30:00.000Z",
    "source file time is retained as provenance alongside the report's independent period");
  assert.equal(f.events[2].details.sourceStoreConfidence,"configured-destination-only");
  assert.equal(f.events[2].details.sourceSha256,expectedSourceSha256);
  assert.equal(f.events[3].type,"remove");
  assert.equal(f.events[3].name,"synthetic-next-appointments.csv");
  assert.equal(f.events[4].type,"source-deleted");
  assert.equal(f.events[4].details.sourceSha256,expectedSourceSha256);
  assert.deepEqual(f.events.slice(-2).map(item=>typeof item==="string"?item:item.type),["source-deleted","render"]);
});

test("Next Appointments source hashing fails closed when Workspace authority changes",async()=>{
  const f=fixture({equivalent:true,onHash:(bytes,model)=>{
    if(Buffer.from(bytes).toString()==="synthetic report")model.root={};
    return createHash("sha256").update(hashBytes(bytes)).digest("hex");
  }});
  await assert.rejects(f.run(false),/Workspace source data changed during Next Appointments source hashing/);
  assert.deepEqual(JSON.parse(JSON.stringify(f.model.operationalMetrics)),JSON.parse(JSON.stringify(f.before)));
  assert.deepEqual(f.events,[]);
});

test("declined replacement retains the saved snapshot and original source",async()=>{
  const f=fixture({confirmReplacement:false});
  await assert.rejects(f.run(true,true),/Replacement canceled.*source were retained/);
  assert.deepEqual(JSON.parse(JSON.stringify(f.model.operationalMetrics)),JSON.parse(JSON.stringify(f.before)));
  assert.deepEqual(f.events,[]);
});

test("failed durable replacement restores the prior snapshot and retains the source",async()=>{
  const f=fixture({failWrite:true});
  await assert.rejects(f.run(true,true),/synthetic durable write failure/);
  assert.deepEqual(JSON.parse(JSON.stringify(f.model.operationalMetrics)),JSON.parse(JSON.stringify(f.before)));
  assert.deepEqual(f.events,["write"]);
});

test("mismatched durable read-back rolls back replacement and retains the source",async()=>{
  const f=fixture({mismatchReadback:true});
  await assert.rejects(f.run(true,true),/could not be verified after saving/);
  assert.deepEqual(JSON.parse(JSON.stringify(f.model.operationalMetrics)),JSON.parse(JSON.stringify(f.before)));
  assert.deepEqual(f.events,["write","read"]);
});

test("source replaced before the durable target write leaves the prior snapshot and replacement file intact",async()=>{
  const f=fixture({replaceSourceBeforeTargetWrite:true});
  await assert.rejects(f.run(true,true),/Next Appointments source changed before durable write; no durable Workspace update occurred/);
  assert.equal(f.currentSource(),"synthetic replacement report","the unreviewed replacement source remains available");
  assert.deepEqual(JSON.parse(JSON.stringify(f.model.operationalMetrics)),JSON.parse(JSON.stringify(f.before)));
  assert.deepEqual(JSON.parse(JSON.stringify(f.durable())),JSON.parse(JSON.stringify(f.before)),"the stale candidate must not become durable");
  assert.deepEqual(f.events,["write"],"history, read-back, and cleanup stop before the durable write");
});

test("source replaced after durable write is retained instead of being deleted by import cleanup",async()=>{
  const f=fixture({replaceSourceAfterTargetWrite:true});
  await assert.rejects(f.run(true,true),/synthetic-next-appointments\.csv changed while it was being checked and was left in place/);
  assert.equal(f.currentSource(),"synthetic replacement report","cleanup must retain bytes that were not imported");
  assert.equal(f.durable().nextAppointments.snapshots[f.key].appointmentCount,2,"the already verified original report remains durably imported");
  assert.equal(f.events.some(item=>item?.type==="remove"),false,"the replacement file is not removed");
  assert.equal(f.events.some(item=>item?.type==="source-deleted"),false,"no deletion history is recorded for retained replacement bytes");
});

test("equivalent reimport ignores changing observation and provenance metadata after verified period",async()=>{
  const f=fixture({equivalent:true});
  const expectedSourceSha256=createHash("sha256").update(new TextEncoder().encode(f.currentSource())).digest("hex");
  await f.run(true);
  assert.equal(f.events[0],"read");
  assert.equal(f.events[1].type,"next-appointments-duplicate");
  assert.equal(f.events[1].details.sourceModifiedAt,"2026-10-24T16:30:00.000Z",
    "duplicate intake history retains the current source file's provenance without rewriting saved metrics");
  assert.equal(f.events[1].details.sourceSha256,expectedSourceSha256,
    "duplicate history identifies the exact selected report bytes");
  assert.equal(f.events[1].details.sourceSnapshotSha256,
    createHash("sha256").update(new TextEncoder().encode(JSON.stringify(f.before.nextAppointments.snapshots[f.key]))).digest("hex"),
    "duplicate history points to the previously verified durable snapshot");
  assert.equal(f.events.some(item=>item==="write"),false,"equivalent report must not rewrite saved metrics");
  assert.equal(f.events[2].type,"remove","source cleanup follows durable duplicate verification");
  assert.equal(f.events[3].type,"source-deleted");
  assert.equal(f.events[3].details.sourceSha256,expectedSourceSha256);
  assert.equal(f.events[4],"render");
  assert.deepEqual(JSON.parse(JSON.stringify(f.model.operationalMetrics)),JSON.parse(JSON.stringify(f.before)));
});

test("equivalent reimport treats changed source bytes as lineage metadata without rewriting report values",async()=>{
  const f=fixture();
  await f.run(false,true);
  const prior=structuredClone(f.durable().nextAppointments.snapshots[f.key]);
  f.replaceCurrentSource("synthetic report with different export metadata");
  const expectedSourceSha256=createHash("sha256").update(new TextEncoder().encode(f.currentSource())).digest("hex");
  await f.run(false);
  assert.deepEqual(JSON.parse(JSON.stringify(f.durable().nextAppointments.snapshots[f.key])),JSON.parse(JSON.stringify(prior)));
  assert.equal(f.events.filter(item=>item==="write").length,1,"the equivalent byte-different report does not rewrite its snapshot");
  const duplicate=f.events.findLast(item=>item&&item.type==="next-appointments-duplicate");
  assert.equal(duplicate.details.sourceSha256,expectedSourceSha256);
});

test("equivalent reimport is retained when durable saved data cannot be verified",async()=>{
  const f=fixture({equivalent:true,unreadableDuplicate:true});
  await assert.rejects(f.run(true),/could not be verified from durable storage.*source was retained/);
  assert.deepEqual(JSON.parse(JSON.stringify(f.model.operationalMetrics)),JSON.parse(JSON.stringify(f.before)));
  assert.deepEqual(f.events,["read"]);
});

test("paired daily summaries use advancing verified coverage instead of colliding month filter ends",async()=>{
  const f=fixture({incomingPeriodEnd:"2026-10-23",previousPeriodEnd:"2026-10-22",supplementalMode:true,legacySupplemental:true});
  await f.run(false);
  const saved=f.durable();
  const expectedSourceSha256=createHash("sha256").update(hashBytes(new TextEncoder().encode(f.currentSource()))).digest("hex");
  const oldKey="appointments-created-summary|2026-10-31|service-department";
  const newKey="appointments-created-summary|2026-10-23|service-department";
  assert.ok(saved.supplementalReports.snapshots[oldKey],"prior verified daily summary remains preserved");
  assert.ok(saved.supplementalReports.snapshots[newKey],"new daily coverage is stored under its effective date");
  assert.equal(saved.supplementalReports.snapshots[newKey].periodEnd,"2026-10-31","source report filter end remains unchanged");
  assert.equal(saved.supplementalReports.snapshots[newKey].coverageDate,"2026-10-23","effective paired coverage is explicit");
  assert.equal(saved.supplementalReports.snapshots[newKey].sourceModifiedAt,"2026-10-24T16:30:00.000Z");
  assert.equal(saved.supplementalReports.snapshots[newKey].sourceStoreConfidence,"configured-destination-only");
  assert.equal(saved.nextAppointments.snapshots["2026-10-23"].sourceStoreConfidence,"configured-destination-only");
  assert.equal(saved.nextAppointments.snapshots["2026-10-23"].sourceSha256,expectedSourceSha256);
  assert.equal(saved.supplementalReports.snapshots[newKey].sourceSha256,expectedSourceSha256);
  assert.equal(f.events[2].details.sourceStoreConfidence,"configured-destination-only");
  assert.equal(f.events[3].details.sourceStoreConfidence,"configured-destination-only");
  assert.equal(f.events[3].details.sourceModifiedAt,"2026-10-24T16:30:00.000Z");
  assert.equal(f.events[2].details.sourceSha256,expectedSourceSha256);
  assert.equal(f.events[3].details.sourceSha256,expectedSourceSha256);
  assert.equal(f.events[2].details.sourceSnapshotSha256,
    createHash("sha256").update(new TextEncoder().encode(JSON.stringify(saved.nextAppointments.snapshots["2026-10-23"]))).digest("hex"));
  assert.equal(f.events[3].details.sourceSnapshotSha256,
    createHash("sha256").update(new TextEncoder().encode(JSON.stringify(saved.supplementalReports.snapshots[newKey]))).digest("hex"));
  assert.deepEqual(f.events.slice(0,2),["write","read"]);
});

test("paired snapshot hashing stops when Workspace authority changes after the main snapshot digest",async()=>{
  let hashCalls=0,markStarted,releaseHash;
  const started=new Promise(resolve=>{markStarted=resolve;});
  const pendingHash=new Promise(resolve=>{releaseHash=resolve;});
  const f=fixture({supplementalMode:true,onHash:bytes=>{
    hashCalls+=1;
    if(hashCalls===2){markStarted();return pendingHash;}
    return createHash("sha256").update(hashBytes(bytes)).digest("hex");
  }});
  const importing=f.run(false,true);
  await started;
  f.model.root={};
  releaseHash("synthetic-digest");
  await assert.rejects(importing,/Workspace source data changed during Next Appointments history preparation/);
  assert.equal(hashCalls,2,"the supplemental snapshot must not be hashed after authority is revoked");
  assert.equal(f.events.some(item=>item&&item.type==="next-appointments-import"||item&&item.type==="supplemental-report-import"),false,
    "stale Workspace data cannot publish source history");
  assert.equal(f.events.some(item=>item&&item.type==="remove"),false,"source cleanup must remain blocked");
});

test("legacy paired summary without coverageDate remains an idempotent duplicate at period end",async()=>{
  const f=fixture({equivalent:true,incomingPeriodEnd:"2026-10-31",previousPeriodEnd:"2026-10-31",supplementalMode:true,legacySupplemental:true});
  await f.run(true);
  assert.equal(f.events[0],"read");
  assert.equal(f.events[1].type,"next-appointments-duplicate");
  assert.equal(f.events.some(item=>item==="write"),false,"legacy equivalent reimport must not rewrite saved metrics");
  assert.equal(f.durable().supplementalReports.snapshots["appointments-created-summary|2026-10-31|service-department"].coverageDate,undefined);
  assert.equal(f.events[2].type,"remove","cleanup follows durable verification");
});
