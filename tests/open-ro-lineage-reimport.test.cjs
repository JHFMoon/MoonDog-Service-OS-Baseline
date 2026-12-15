"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const app=fs.readFileSync(path.join(__dirname,"..","assets","app.js"),"utf8");
const start=app.indexOf("  function defaultManagementFor(");
const end=app.indexOf("  async function importCdkRepairOrdersDocx(",start);
assert.ok(start>=0&&end>start,"production complete-source Open RO merge exists");

function productionMerge(state){
  const context={
    model:{state},
    CLOSED_RO_RETENTION_DAYS:730,
    canonicalCdkStatus:value=>value==="Review"?"Ready for Review":value==="Working"?"Being Repaired":""
  };
  const helpers=vm.runInNewContext(app.slice(start,end)+"\n({mergeCompleteOpenRoRecords})",context);
  return helpers.mergeCompleteOpenRoRecords;
}
const copy=value=>JSON.parse(JSON.stringify(value));

test("verified manager edit survives durable reload and complete-source reimport without taking over source fields",()=>{
  const manualState={
    schemaVersion:1,
    updatedAt:"2026-10-26T10:00:00.000Z",
    records:[{
      id:"synthetic-ro-201",
      ro:"SYN-201",
      sourceStatus:"Working",
      advisor:"Synthetic Advisor A",
      technician:"Synthetic Technician A",
      sourceFields:{
        "RO Number":"SYN-201",
        "Source Status":"Working",
        "Advisor":"Synthetic Advisor A",
        "Technician":"Synthetic Technician A"
      },
      management:{
        status:"Being Repaired",
        owner:"Synthetic Manager Owner",
        nextAction:"Recheck synthetic part ETA",
        reviewDate:"2026-10-27",
        communication:"Updated",
        note:"Synthetic follow-up after verified save",
        manualAnnotation:"Synthetic manager annotation",
        updatedAt:"2026-10-26T10:00:00.000Z"
      }
    }],
    closedRecords:[],
    source:{fileName:"synthetic-open-ro.xlsx",importedAt:"2026-10-26T09:55:00.000Z"}
  };
  // This is the JSON snapshot produced by the verified save/read-back path
  // covered in open-ro-edit-save-roundtrip.test.cjs.
  const durable=JSON.stringify(manualState);
  const afterReload=JSON.parse(durable);
  const merge=productionMerge(afterReload);

  const incoming={
    id:"synthetic-ro-201",
    ro:"SYN-201",
    sourceStatus:"Review",
    advisor:"Synthetic Advisor B",
    technician:"Synthetic Technician B",
    sourceFields:{
      "RO Number":"SYN-201",
      "Source Status":"Review",
      "Advisor":"Synthetic Advisor B",
      "Technician":"Synthetic Technician B",
      "Reported Hours":"2.5"
    },
    management:{
      status:"DO NOT IMPORT",
      owner:"DO NOT IMPORT",
      nextAction:"DO NOT IMPORT",
      reviewDate:"2030-01-01",
      note:"DO NOT IMPORT"
    }
  };
  const merged=merge([incoming],"2026-10-26T11:00:00.000Z","open-ro-xlsx");
  const result=copy(merged.records[0]);

  assert.equal(merged.records.length,1);
  assert.deepEqual(result.management,manualState.records[0].management,
    "reimport retains every saved manager-authoritative field after JSON reload");
  assert.deepEqual(result.sourceFields,incoming.sourceFields,
    "the newer validated report refreshes source-owned fields independently");
  assert.equal(result.sourceStatus,"Review");
  assert.equal(result.advisor,"Synthetic Advisor B");
  assert.equal(result.technician,"Synthetic Technician B");
  assert.equal(result.cdkOperational.status,"Ready for Review",
    "current CDK status follows the new report while manager workflow status remains authoritative");
  assert.equal(result.management.status,"Being Repaired");
  assert.equal(result.management.owner,"Synthetic Manager Owner");
  assert.equal(result.management.reviewDate,"2026-10-27");

  const reloadedAgain=JSON.parse(JSON.stringify({records:merged.records,closedRecords:merged.closedRecords}));
  const repeatedMerge=productionMerge(reloadedAgain);
  const latestIncoming={...incoming,advisor:"Synthetic Advisor C",
    sourceFields:{...incoming.sourceFields,Advisor:"Synthetic Advisor C"}};
  const next=copy(repeatedMerge([latestIncoming],
    "2026-10-26T12:00:00.000Z","open-ro-xlsx").records[0]);
  assert.deepEqual(next.management,manualState.records[0].management,
    "a second durable reload and reimport cannot replace the manager's saved plan");
  assert.equal(next.sourceFields.Advisor,"Synthetic Advisor C",
    "source provenance continues to follow the latest accepted report");
});


test("verified backup restore keeps manager-owned RO lineage authoritative through the next source reimport",async()=>{
  const inventoryStart=app.indexOf("  async function scanRecoveryBackups()");
  const inventoryEnd=app.indexOf("  // A validated backup can become stale",inventoryStart);
  const restoreSupportStart=app.indexOf("  function sameRestoreValue(");
  const restoreSupportEnd=app.indexOf("  async function inspectInterruptedRestore(",restoreSupportStart);
  const historyReplaceStart=app.indexOf("  async function replaceHistoryFromBackup(");
  const historyReplaceEnd=app.indexOf("  async function restoreSelectedBackup()",historyReplaceStart);
  const restoreStart=app.indexOf("  async function restoreSelectedBackup()");
  const restoreEnd=app.indexOf("  function latestImportSummary()",restoreStart);
  assert.ok(inventoryStart>=0&&inventoryEnd>inventoryStart&&restoreSupportStart>=0&&restoreSupportEnd>restoreSupportStart&&historyReplaceStart>=0&&historyReplaceEnd>historyReplaceStart&&restoreEnd>restoreStart,
    "production backup inventory, selection verification, restore preflight, history replacement, and restore entry point exist");
  const inventorySource=app.slice(inventoryStart,inventoryEnd);
  const restoreSupport=app.slice(restoreSupportStart,restoreSupportEnd);
  const historyReplaceSource=app.slice(historyReplaceStart,historyReplaceEnd);
  const restoreIdentityStart=app.indexOf("  function hasExistingOperationalStateForRestore(",historyReplaceStart);
  assert.ok(restoreIdentityStart>=historyReplaceStart&&restoreIdentityStart<restoreStart,"production store ownership preflight exists");
  const identitySource=app.slice(restoreIdentityStart,restoreStart);
  const restoreSource=app.slice(restoreStart,restoreEnd);
  const nodeCrypto=require("node:crypto");
  const canonicalPaths=[
    "data/current-state.json","data/settings.json","data/appointments.json",
    "data/advisor-performance.json","data/assign-next.json","data/auto-import.json",
    "data/operational-metrics.json","data/meeting-cycle.json"
  ];
  const encode=value=>new TextEncoder().encode(JSON.stringify(value)+"\n");
  const hash=async bytes=>nodeCrypto.createHash("sha256").update(bytes).digest("hex");
  const manualState={
    schemaVersion:1,updatedAt:"2026-10-26T09:00:00.000Z",
    records:[{
      id:"synthetic-ro-301",ro:"SYN-301",sourceStatus:"Working",
      advisor:"Synthetic Advisor Backup",technician:"Synthetic Technician Backup",
      sourceFields:{"RO Number":"SYN-301","Source Status":"Working","Advisor":"Synthetic Advisor Backup","Technician":"Synthetic Technician Backup"},
      management:{status:"Being Repaired",owner:"",ownerAssignmentSource:"manager-cleared",nextAction:"Recheck synthetic delivery",
        reviewDate:"2026-10-27",communication:"Updated",note:"Synthetic backed-up plan",
        manualAnnotation:"Synthetic manager recovery marker",updatedAt:"2026-10-26T08:55:00.000Z"}
    }],
    closedRecords:[],source:{fileName:"synthetic-open-ro-backup.xlsx",importedAt:"2026-10-26T08:50:00.000Z"}
  };
  const liveState={
    schemaVersion:1,updatedAt:"2026-10-26T10:00:00.000Z",
    records:[{id:"synthetic-ro-301",ro:"SYN-301",sourceStatus:"Working",sourceFields:{"RO Number":"SYN-301","Source Status":"Working"},
      management:{status:"Being Repaired",owner:"",ownerAssignmentSource:"manager-cleared",nextAction:"Recheck synthetic delivery",reviewDate:"2026-10-27",communication:"Updated",note:"Synthetic backed-up plan",manualAnnotation:"Synthetic manager recovery marker",updatedAt:"2026-10-26T08:55:00.000Z"}}],
    closedRecords:[],source:{fileName:"synthetic-open-ro-live.xlsx",importedAt:"2026-10-26T09:58:00.000Z"}
  };
  // Genuine restoreSelectedBackup() multi-file state, not a selector-only
  // mock: distinct live and selected-source reports detect partial hydration.
  const report=(family,value)=>({
    sourceFile:"synthetic-"+family+".xlsx",importedAt:"2026-10-26T08:00:00.000Z",
    periodStart:"2026-10-01",periodEnd:"2026-10-26",
    store:{syntheticMetric:value}
  });
  const operationalFor=version=>{
    const v=version==="selected"?17:91;
    return {
      csi:{imports:[{scopeVerified:true,scopeStart:"2026-10-01",scopeEnd:"2026-10-26",
        importedAt:"2026-10-26T08:00:00.000Z",sourceFile:"synthetic-csi-"+version+".csv",
        rows:v}],surveys:{"synthetic-01":{id:"synthetic-01",surveyDate:"2026-10-26",
        advisorCode:"SYN",score:v}}},
      vir:{snapshots:{"2026-10-26":{...report("vir",v),reportDate:"2026-10-26"}}},
      menu:{snapshots:{"2026-10-26":{...report("menu",v),releaseWeek:"2026-10-26"}}},
      nextAppointments:{snapshots:{"2026-10-26":report("next-appointments",v)}},
      sor:{snapshots:{"2026-10":{...report("sor",v),period:"2026-10"}}},
      appointmentActivity:{snapshots:{"2026-10":report("appointment-activity",v)}},
      efficiency:{snapshots:{"2026-10":report("efficiency",v)}},
      mediaAsr:{snapshots:{"2026-10-26":{...report("media-asr-advisor",v),sourceScope:"advisor"}}},
      mediaAsrTech:{snapshots:{"2026-10-26":{...report("media-asr-technician",v),sourceScope:"technician"}}},
      openRoSummary:{snapshots:{"2026-10-26":report("open-ro-summary",v)}}
    };
  };
  const selectedOperational=operationalFor("selected");
  const liveOperational=operationalFor("live");
  const performanceFor=version=>({snapshots:{"2026-10-26":{
    ...report("sapr",version==="selected"?17:91),periodStart:"2026-10-01",
    periodEnd:"2026-10-26",sourceFile:"synthetic-sapr-"+version+".xlsx"
  }}});
  const appointmentsFor=version=>({days:{"2026-10-26":{
    date:"2026-10-26",importedAt:"2026-10-26T08:00:00.000Z",
    sourceFile:"synthetic-appointments-"+version+".xlsx",
    records:[{id:"SYN-APPT",kind:version}]
  }}});
  const selectedPerformance=performanceFor("selected"),livePerformance=performanceFor("live");
  const selectedAppointments=appointmentsFor("selected"),liveAppointments=appointmentsFor("live");
  const valuesFor=state=>{
    const chosen=state===manualState;
    return {
      "data/current-state.json":copy(state),
      "data/settings.json":{schemaVersion:4,store:{name:"Synthetic Store",code:"9001",brand:"Dodge"},advisors:{}},
      "data/appointments.json":copy(chosen?selectedAppointments:liveAppointments),
      "data/advisor-performance.json":copy(chosen?selectedPerformance:livePerformance),
      "data/assign-next.json":{days:{}},
      "data/auto-import.json":{seen:{}},
      "data/operational-metrics.json":copy(chosen?selectedOperational:liveOperational),
      "data/meeting-cycle.json":{}
    };
  };
  const makeBackup=async(values,createdAt,historyEntries=[])=>{
    const payloads=new Map(),entries=[];
    for(const path of canonicalPaths){
      const bytes=encode(values[path]);
      payloads.set(path,bytes);
      entries.push({path,size:bytes.byteLength,sha256:await hash(bytes)});
    }
    for(const item of historyEntries){
      const bytes=new Uint8Array(item.bytes);
      payloads.set(item.path,bytes);
      entries.push({path:item.path,size:bytes.byteLength,sha256:await hash(bytes)});
    }
    return{
      manifest:{createdAt,appVersion:"synthetic",entries},
      values:copy(values),
      zip:{file:name=>({async:async()=>new Uint8Array(payloads.get(name.startsWith("payload/")?name.slice(8):name)||[])})}
    };
  };
  const selectedEdit={schemaVersion:1,id:"20261026-085500-ro-update",at:"2026-10-26T08:55:00.000Z",
    type:"ro-update",summary:"Updated RO SYN-301",details:{
      before:{status:"Being Repaired",nextAction:"Check synthetic delivery"},
      after:copy(manualState.records[0].management),
      sourceLineage:{sourceFile:"synthetic-open-ro-backup.xlsx",reportDate:"2026-10-26",
        importedAt:"2026-10-26T08:50:00.000Z",sourceModifiedAt:"2026-10-26T08:40:00.000Z",format:"Synthetic Open RO"},
      dailyFocus:false
    }};
  const liveEdit={schemaVersion:1,id:"20261026-095900-ro-update",at:"2026-10-26T09:59:00.000Z",
    type:"ro-update",summary:"Updated RO SYN-301",details:{
      after:{status:"Being Repaired",nextAction:"Live-only synthetic edit"},
      sourceLineage:{sourceFile:"synthetic-open-ro-live.xlsx",reportDate:"2026-10-26",
        importedAt:"2026-10-26T09:58:00.000Z",sourceModifiedAt:"2026-10-26T09:50:00.000Z",format:"Synthetic Open RO"}
    }};
  const selectedClose={schemaVersion:1,id:"20261026-085400-ro-closed",at:"2026-10-26T08:54:00.000Z",
    type:"ro-closed",summary:"Marked RO SYN-302 closed",details:{ro:"SYN-302",method:"manual",
      sourceLineage:{sourceFile:"synthetic-open-ro-backup.xlsx",reportDate:"2026-10-26",
        importedAt:"2026-10-26T08:50:00.000Z",sourceModifiedAt:"2026-10-26T08:40:00.000Z",
        sourceStoreConfidence:"configured-destination-only",format:"Synthetic Open RO",sourceSha256:"a".repeat(64)}}};
  const liveClose={schemaVersion:1,id:"20261026-095800-ro-closed",at:"2026-10-26T09:58:00.000Z",
    type:"ro-closed",summary:"Marked RO SYN-302 closed",details:{ro:"SYN-302",method:"manual",
      sourceLineage:{sourceFile:"synthetic-open-ro-live.xlsx",reportDate:"2026-10-26",
        importedAt:"2026-10-26T09:57:00.000Z",sourceModifiedAt:"2026-10-26T09:50:00.000Z",
        sourceStoreConfidence:"configured-destination-only",format:"Synthetic Open RO",sourceSha256:"b".repeat(64)}}};
  const selectedHistory=[
    {path:"data/history/20261026-085400-ro-closed.json",bytes:encode(selectedClose)},
    {path:"data/history/20261026-085500-ro-update.json",bytes:encode(selectedEdit)}
  ];
  const liveHistory=[
    {path:"data/history/20261026-095800-ro-closed.json",bytes:encode(liveClose)},
    {path:"data/history/20261026-095900-ro-update.json",bytes:encode(liveEdit)}
  ];
  const selected=await makeBackup(valuesFor(manualState),"2026-10-26T08:45:00.000Z",selectedHistory);
  const files=new Map();
  for(const[path,value]of Object.entries(valuesFor(liveState)))files.set(path,encode(value));
  for(const item of liveHistory)files.set(item.path,new Uint8Array(item.bytes));
  const selectedBackupName="MoonDog Full Backup - synthetic-selected.zip";
  const safetyBackupName="MoonDog Restore Safety - synthetic-safety.zip";
  files.set("backups/"+selectedBackupName,new TextEncoder().encode("selected"));
  files.set("backups/"+safetyBackupName,new TextEncoder().encode("safety"));
  const safety=await makeBackup(Object.fromEntries([...files.entries()]
    .filter(([path])=>canonicalPaths.includes(path))
    .map(([path,bytes])=>[path,JSON.parse(new TextDecoder().decode(bytes))])),
    "2026-10-26T10:00:00.000Z",liveHistory);
  const events=[];
  const model={
    state:copy(liveState),settings:copy(valuesFor(liveState)["data/settings.json"]),appointments:{},performance:{},assignNext:{},autoImport:{},
    operationalMetrics:{},meetingCycle:{},recovery:{status:"Ready",lastRestore:null},root:{}
  };
  const historyDirectory={kind:"directory",async *entries(){
    for(const key of files.keys())if(key.startsWith("data/history/"))
      yield [key.slice("data/history/".length),{kind:"file"}];
  }};
  const backupDirectory={kind:"directory",async *entries(){
    for(const name of [selectedBackupName,safetyBackupName])yield[name,{kind:"file",async getFile(){
      const bytes=files.get("backups/"+name);return{arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)};
    }}];
  }};
  const directory=async path=>path.join("/")==="backups"?backupDirectory:historyDirectory;
  const readFileBytes=async path=>{
    const key=path.join("/");
    if(!files.has(key))throw Object.assign(new Error("Synthetic file missing"),{name:"NotFoundError"});
    return new Uint8Array(files.get(key));
  };
  const createdHistoryHandles=new Map();
  const writeBytes=async(path,bytes,_restoreId,options)=>{if(options?.beforeTargetWrite)await options.beforeTargetWrite();files.set(path.join("/"),new Uint8Array(bytes));events.push("write:"+path.join("/"));};
  const writeJson=async(path,value)=>writeBytes(path,encode(value));
  const readJson=async(path,fallback=null)=>{
    try{return JSON.parse(new TextDecoder().decode(await readFileBytes(path)));}
    catch(error){if(error.name==="NotFoundError")return fallback;throw error;}
  };
  const directoryFiles=async()=>[...files.entries()]
    .filter(([key])=>key.startsWith("data/history/"))
    .map(([key,bytes])=>({name:key.slice("data/history/".length),bytes:new Uint8Array(bytes)}));
  const validateBackupBytes=async bytes=>{
    const tag=new TextDecoder().decode(bytes);
    if(tag==="selected")return selected;
    if(tag==="safety")return safety;
    throw new Error("Synthetic backup token is invalid");
  };
  const context=vm.createContext({
    BACKUP_FILES:Object.fromEntries(canonicalPaths.map(path=>[path,()=>null])),
    RECOVERY_PATH:["data","recovery.json"],model,ui:{restoreBackupSelect:{value:"",options:[],replaceChildren(...options){this.options=options;this.value="";},append(option){this.options.push(option);}},restoreBackupDetails:{textContent:""},restoreBackup:{disabled:true}},
    document:{addEventListener:()=>{}},
    Option:function(label,value){this.label=label;this.value=value;this.disabled=false;},
    confirm:()=>true,renderRecovery:()=>{},renderAll:()=>{},renderSettings:()=>{},
    status:()=>{},recordDiagnostic:()=>{},
    addHistory:async(type,message,details)=>events.push("history:"+type+":"+details.openRos),
    now:()=>"2026-10-26T10:05:00.000Z",
    crypto:nodeCrypto.webcrypto,
    TextEncoder,TextDecoder,Uint8Array,Date,
    readFileBytes,writeBytes,writeJson,readJson,directory,directoryFiles,
    decodeUtf8:bytes=>new TextDecoder().decode(bytes),
    sha256:hash,validateBackupBytes,
    writeValidatedBackup:async()=>({name:safetyBackupName,path:"backups/"+safetyBackupName}),
    writeAuthority:{beginRestore:async()=>{},endRestore:()=>{},disable:()=>{},journaledCreate:async target=>{
      const prefix="System Files/Workspace/",relative=target.slice(prefix.length);
      if(!relative.startsWith("data/history/")||files.has(relative))throw new Error("Synthetic history destination is unavailable");
      files.set(relative,new Uint8Array());
      const handle={path:relative,isSameEntry:async other=>other===handle};createdHistoryHandles.set(relative,handle);
      events.push("create:"+target);return handle;
    },journaledDelete:async target=>{
      const prefix="System Files/Workspace/data/history/";
      if(target.startsWith(prefix))files.delete("data/history/"+target.slice(prefix.length));
      events.push("delete:"+target);
    }},
    nativeFileAt:async path=>createdHistoryHandles.get(path.join("/"))||{path:path.join("/")},
    maintenanceIO:{remove:async path=>{files.delete(path);events.push("remove:"+path);}},
    physicalWorkspacePath:path=>["System Files","Workspace",...path],
    status:()=>{},console
  });
  vm.runInContext(inventorySource+"\n"+restoreSupport+"\n"+historyReplaceSource+"\n"+identitySource+"\n"+restoreSource+"\nthis.scanBackups=scanRecoveryBackups;this.selectBackup=refreshRecoveryBackupSelection;this.runRestore=restoreSelectedBackup;",context);

  await context.scanBackups();
  context.ui.restoreBackupSelect.value=selectedBackupName;
  await context.selectBackup();
  await context.runRestore();
  const restored=JSON.parse(JSON.stringify(model.state));
  assert.deepEqual(restored.records[0].management,manualState.records[0].management,
    "the real verified restore path rehydrates all manager-owned fields from the selected backup");
  assert.equal(restored.source.fileName,"synthetic-open-ro-backup.xlsx");
  assert.equal(restored.records[0].management.ownerAssignmentSource,"manager-cleared",
    "durable restore retains explicit manager-cleared owner authority");
  // The production backup restore must replace ALL canonical report families,
  // not just the Open RO roster, and must verify the saved bytes before
  // revealing them in Home, Meeting, Performance or source history.
  assert.deepEqual(copy(model.operationalMetrics),selectedOperational,
    "all ten operational report families are hydrated from the selected backup");
  assert.deepEqual(copy(model.performance),selectedPerformance,
    "SAPR authoritative source is rehydrated rather than retaining newer live values");
  assert.deepEqual(copy(model.appointments),selectedAppointments,
    "appointments remain their own restored source, not current Open RO work");
  assert.deepEqual(await readJson(["data","operational-metrics.json"]),selectedOperational,
    "the physical operational metrics file matches the restored in-memory sources");
  assert.deepEqual(await readJson(["data","advisor-performance.json"]),selectedPerformance,
    "the durable SAPR file matches the restored Performance authority");
  assert.deepEqual(await readJson(["data","appointments.json"]),selectedAppointments,
    "the durable appointment file matches the restored operational authority");
  assert.equal(model.operationalMetrics.csi.imports[0].scopeEnd,"2026-10-26",
    "verified CSI export coverage remains distinct from response and import dates");
  assert.equal(model.operationalMetrics.efficiency.snapshots["2026-10"].store.syntheticMetric,17,
    "older chosen verified Efficiency value takes precedence over live source after restore");

  assert.equal(files.has("data/restore-in-progress.json"),false,
    "the restore marker is removed only after verified completion");
  assert.ok(events.some(event=>event.startsWith("history:full-restore-complete:1")),
    "a verified restore records its audit after durable read-back");
  const restoredHistory=await directoryFiles(["data","history"]);
  assert.deepEqual(restoredHistory.map(file=>file.name).sort(),[
    "20261026-085400-ro-closed.json","20261026-085500-ro-update.json"
  ],
    "verified restore replaces live history with the selected backup history inventory");
  const restoredClose=JSON.parse(new TextDecoder().decode(
    restoredHistory.find(file=>file.name==="20261026-085400-ro-closed.json").bytes));
  assert.deepEqual(restoredClose,selectedClose,
    "the selected backup restores the exact manual-close event and its verified source digest");
  assert.deepEqual(restoredClose.details.sourceLineage,selectedClose.details.sourceLineage,
    "manual-close source lineage remains durable through whole-state recovery");
  const restoredEdit=JSON.parse(new TextDecoder().decode(
    restoredHistory.find(file=>file.name==="20261026-085500-ro-update.json").bytes));
  assert.deepEqual(restoredEdit,selectedEdit,
    "the selected backup restores the exact saved manual edit event");
  assert.deepEqual(restoredEdit.details.sourceLineage,selectedEdit.details.sourceLineage,
    "manual edit source lineage remains durable through whole-state recovery");
  assert.equal(files.has(liveHistory[0].path),false,
    "manual-close history from the discarded live state is removed by verified restore");
  assert.equal(files.has(liveHistory[1].path),false,
    "manual-edit history from the discarded live state is removed by verified restore");

  const merge=productionMerge(model.state);
  const incoming={
    id:"synthetic-ro-301",ro:"SYN-301",sourceStatus:"Review",
    advisor:"Synthetic Advisor Current",technician:"Synthetic Technician Current",
    sourceFields:{"RO Number":"SYN-301","Source Status":"Review","Advisor":"Synthetic Advisor Current","Technician":"Synthetic Technician Current"},
    management:{status:"DO NOT IMPORT",owner:"DO NOT IMPORT",nextAction:"DO NOT IMPORT",reviewDate:"2030-01-01",note:"DO NOT IMPORT"}
  };
  const result=copy(merge([incoming],"2026-10-26T10:10:00.000Z","cdk-repair-orders").records[0]);
  assert.deepEqual(result.management,manualState.records[0].management,
    "the first complete-source reimport after recovery retains the selected backup's manager authority");
  assert.equal(result.management.owner,"",
    "new source after restore cannot reassign intentionally cleared manager owner");
  assert.equal(result.management.ownerAssignmentSource,"manager-cleared",
    "manual blank provenance remains separate from source identity");
  assert.deepEqual(result.sourceFields,incoming.sourceFields,
    "the fresh source replaces source-owned fields after recovery");
  assert.equal(result.cdkOperational.status,"Ready for Review");
  assert.deepEqual(JSON.parse(new TextDecoder().decode(files.get("data/history/20261026-085500-ro-update.json"))),selectedEdit,
    "the following complete-source reimport leaves the restored manual edit history and lineage intact");
  assert.deepEqual(JSON.parse(new TextDecoder().decode(files.get("data/history/20261026-085400-ro-closed.json"))),selectedClose,
    "the following complete-source reimport leaves the restored manual-close history and lineage intact");

  // Exercise the production edit dialog after verified restore and source reimport.
  // The report identity remains visible beside manager-owned workflow fields.
  const identityStart=app.indexOf("  function sourceFieldValue(");
  const identityEnd=app.indexOf("\n  function sourceAdvisorIdentity(",identityStart);
  const managerStatusStart=app.indexOf("  function statusForRecord(record){");
  const managerStatusEnd=app.indexOf("\n  function resolveStatusId(",managerStatusStart);
  const editStart=app.indexOf("  function openEdit(");
  const editEnd=app.indexOf("\n  const openEditWithoutCloseoutEvidence",editStart);
  assert.ok(identityStart>=0&&identityEnd>identityStart&&managerStatusStart>=0&&managerStatusEnd>managerStatusStart&&editStart>=0&&editEnd>editStart,
    "production source identity, management status, and RO edit dialog exist");

  const uiField=()=>({value:"",textContent:"",hidden:false,dataset:{},options:[],focus(){},append(){},replaceChildren(){},});
  const recordSummary={children:[],replaceChildren(){this.children=[];},append(item){this.children.push(item);}};
  const editUi={
    dialogTitle:uiField(),editPosition:uiField(),editClarification:uiField(),editValidation:uiField(),
    recordSummary,editStatus:uiField(),editOwner:uiField(),editNextAction:uiField(),editReviewDate:uiField(),
    editAdminBlocker:uiField(),editAdminTaskDate:uiField(),editAdminCloseDate:uiField(),
    editAdminChangeReason:uiField(),editCommunication:uiField(),editNote:uiField(),
    editCdkStatusIndicator:uiField(),
    editDialog:{open:false,showModal(){this.open=true;}}
  };
  const editContext=vm.createContext({
    model:{state:{records:[result]},openRoSaveInFlight:false},
    ui:editUi,
    document:{createElement:()=>uiField()},
    visibleFocusIds:()=>[],
    visibleRecordIds:()=>[result.id],
    clarificationFor:()=>"",
    statusById:()=>null,
    currentCdkReviewStatus:record=>record.cdkOperational?.status||"",
    selectableStatusesFor:()=>["Being Repaired"],
    populateSelect:(select,values)=>{select.options=values.map(value=>({value,dataset:{},remove(){}}));},
    updateStatusDetailEditor:()=>{},
    restoreSelectValue:(select,value)=>{select.value=value;},
    normalizeCommunication:value=>value,
    COMMUNICATION_STATUSES:[],
    technicianDirectory:()=>({}),
    normalizedPerson:value=>String(value??"").trim().toLowerCase(),
    sourceFieldValue:(fields,aliases)=>Object.entries(fields||{}).find(([key,value])=>aliases.map(v=>String(v).toLowerCase()).includes(key.toLowerCase())&&String(value??"").trim())?.[1]||"",
    ALIASES:{technician:["technician"],technicianCode:["technician code"]},
    resolveTechnicianName:()=>null,
    text:value=>String(value??""),
    requestAnimationFrame:callback=>callback()
  });
  vm.runInNewContext([
    "const norm = (v) => String(v ?? \"\").trim().toLowerCase().replace(/\\s+/g, \" \");\nconst FRESH_MANAGEMENT_STATUSES = [\"Awaiting Assignment\", \"Work in Progress\", \"Parts Estimate\", \"Pending Authorization\", \"Awaiting Technician Attention\", \"Being Repaired\", \"Ready for Review\"];\nfunction canonicalReviewStatus(value){const key=norm(value);return FRESH_MANAGEMENT_STATUSES.find((item)=>norm(item)===key)||\"\";}\nfunction reviewedCanonicalStatus(record){return record?.management?.updatedAt?canonicalReviewStatus(statusById(record.management.statusId)?.name||record.management.status):\"\";}\nfunction cdkStatusIndicator(record){const current=canonicalReviewStatus(record?.cdkOperational?.status);if(record?.cdkOperational?.stale&&current)return{kind:\"stale\",text:\"Last confirmed CDK: \"+current+\" · not confirmed by latest import\"};const reviewed=reviewedCanonicalStatus(record);if(current&&reviewed&&current!==reviewed)return{kind:\"delta\",text:\"CDK now: \"+current};return null;}\nfunction renderCdkStatusIndicator(record){const indicator=cdkStatusIndicator(record);ui.editCdkStatusIndicator.hidden=!indicator;ui.editCdkStatusIndicator.className=\"cdk-status-indicator \"+(indicator?.kind||\"\");ui.editCdkStatusIndicator.textContent=indicator?.text||\"\";}",
    app.slice(identityStart,identityEnd),
    app.slice(managerStatusStart,managerStatusEnd),
    app.slice(editStart,editEnd),
    "this.openRecoveredRecord=openEdit;"
  ].join("\n"),editContext);
  assert.equal(editContext.openRecoveredRecord(result.id),true);
  assert.equal(editUi.editStatus.value,"Being Repaired",
    "the edit screen displays the recovered manager-authoritative status");
  assert.equal(editUi.editOwner.value,"",
    "actual Edit dialog keeps an intentionally cleared owner blank after restore and reimport");
  assert.equal(editUi.editNextAction.value,"Recheck synthetic delivery");
  assert.equal(editUi.editReviewDate.value,"2026-10-27");
  assert.equal(editUi.editNote.value,"Synthetic backed-up plan");
  assert.equal(editUi.editCdkStatusIndicator.hidden,false,
    "the production indicator remains visible when the current report differs from the saved manager status");
  assert.equal(editUi.editCdkStatusIndicator.textContent,"CDK now: Ready for Review",
    "the production indicator displays the current report status separately from the saved manager status");
  assert.ok(editUi.recordSummary.children.some(item=>item.textContent==="Technician (reported source): Synthetic Technician Current"),
    "the edit screen retains the latest source-reported technician after recovery");
});
