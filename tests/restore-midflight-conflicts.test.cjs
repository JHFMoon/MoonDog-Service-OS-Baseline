"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

// Actual production restore entry point, per-file source check and history
// validation, driven by synthetic files only. No installed Workspace accessed.
const app=fs.readFileSync(path.join(__dirname,"..","assets/app.js"),"utf8");
const start=app.indexOf("  function sameRestoreValue(");
const end=app.indexOf("  async function replaceHistoryFromBackup(",start);
const identityStart=app.indexOf("  function hasExistingOperationalStateForRestore(",end);
const restoreStart=app.indexOf("  async function restoreSelectedBackup()",end);
const restoreEnd=app.indexOf("  function latestImportSummary()",restoreStart);
const catalogueStart=app.indexOf("  async function scanRecoveryBackups()");
const catalogueEnd=app.indexOf("  function showRecoveryBackupMessage(",catalogueStart);
const catalogueMessageEnd=app.indexOf("\n  document.addEventListener(\"moondog-workspace-changing\"",catalogueEnd);
const selectionStart=app.indexOf("  async function refreshRecoveryBackupSelection()",catalogueMessageEnd);
const selectionEnd=app.indexOf("  // A validated backup can become stale",selectionStart);
assert.ok(start>=0&&end>start&&identityStart>=end&&restoreStart>identityStart&&restoreEnd>restoreStart,
  "production restore/preflight functions must be available");
assert.ok(catalogueStart>=0&&catalogueEnd>catalogueStart&&catalogueMessageEnd>catalogueEnd&&selectionStart>catalogueMessageEnd&&selectionEnd>selectionStart,
  "production backup catalogue and selection path must be available");
const production=app.slice(catalogueStart,catalogueEnd)+"\n"+app.slice(catalogueEnd,catalogueMessageEnd)+"\n"+app.slice(selectionStart,selectionEnd)+"\n"+
  app.slice(start,end)+"\n"+app.slice(identityStart,restoreStart)+"\n"+app.slice(restoreStart,restoreEnd);
const mergeStart=app.indexOf("  function defaultManagementFor(");
const mergeEnd=app.indexOf("  async function importCdkRepairOrdersDocx(",mergeStart);
assert.ok(mergeStart>=0&&mergeEnd>mergeStart,"production complete-source Open RO merge must exist");
function mergeOpenRo(state,incoming){
  const context={model:{state},CLOSED_RO_RETENTION_DAYS:730,
    canonicalCdkStatus:value=>value==="Review"?"Ready for Review":value==="Working"?"Being Repaired":""};
  const merge=vm.runInNewContext(app.slice(mergeStart,mergeEnd)+"\nmergeCompleteOpenRoRecords",context);
  return JSON.parse(JSON.stringify(merge(incoming,"2026-10-26T12:00:00.000Z","open-ro-xlsx")));
}
const encode=s=>new TextEncoder().encode(s);
const decode=b=>new TextDecoder().decode(b);
const digest=b=>crypto.createHash("sha256").update(b).digest("hex");
const json=v=>encode(JSON.stringify(v)+"\n");
const keys=["data/current-state.json","data/settings.json"];
const history="data/history/2026-01.json";
const sourceName="MoonDog Full Backup synthetic.zip";
const missing=()=>Object.assign(Error("synthetic missing"),{name:"NotFoundError"});

function fixture(options={}){
  const files=new Map([
    [keys[0],json({records:[{id:"old"}]})],
    [keys[1],json({schemaVersion:4,store:{name:"Synthetic Store",code:"9001"}})],
    [history,json({records:[{id:"historic"}]})]
  ]);
  const before=Object.fromEntries(keys.map(p=>[p,JSON.parse(decode(files.get(p)))]));
  const safety={values:before,manifest:{entries:[{path:history,size:files.get(history).length,sha256:digest(files.get(history))}]}};
  const incoming=new Map([
    [keys[0],json(options.restoredState||{records:[{id:"restored"}]})],
    [keys[1],json({schemaVersion:4,store:{name:"Synthetic Store",code:"9001"}})],
    [history,json({records:[{id:"restored-history"}]})]
  ]);
  const selected={
    manifest:{createdAt:"2026-01-01T00:00:00Z",appVersion:"synthetic",label:"Synthetic backup",recordCounts:{openRos:1},
      entries:[...incoming].map(([p,b])=>({path:p,size:b.length,sha256:digest(b)}))},
    values:{"data/settings.json":{schemaVersion:4,store:{name:"Synthetic Store",code:"9001"}}},
    zip:{file:p=>({async:async()=>new Uint8Array(incoming.get(p.slice("payload/".length)))})}
  };
  const actions=[],diagnostics=[],model={root:{name:"Synthetic Workspace"},settings:{store:{name:"Synthetic Store",code:"9001"}},recovery:{status:"Ready",lastRestore:{sourceFile:"previous.zip"}}};
  let disabled=0,historyStarted=0,safetyExists=false,tamperSafety=false;
  const context=vm.createContext({
    BACKUP_FILES:Object.fromEntries(keys.map(p=>[p,()=>null])),Date,crypto:{randomUUID:()=> "123e4567-e89b-42d3-a456-426614174000"},RECOVERY_PATH:["data","recovery.json"],
    model,ui:{restoreBackupSelect:{value:"",options:[],append(option){this.options.push(option);},
      replaceChildren(...items){this.options=[...items];this.value=items[0]?.value||"";}},
      restoreBackupDetails:{textContent:""},restoreBackup:{disabled:false}},
    Option:function Option(text,value){this.text=text;this.value=value;this.disabled=false;},
    directory:async parts=>{
      assert.deepEqual(parts,["backups"],"production catalogue scans the synthetic Workspace backup folder");
      return {async *entries(){yield[sourceName,{kind:"file",getFile:async()=>({arrayBuffer:async()=>encode("source").buffer})}];}};
    },
    readFileBytes:async parts=>{
      const p=parts.join("/");
      if(p===`backups/${sourceName}`)return encode("source");
      if(p==="backups/safety.zip"){
        if(options.denySafetyRead)throw Object.assign(Error("synthetic safety archive read denied"),{name:"NotAllowedError"});
        return encode(tamperSafety?"synthetic-tampered-safety":"safety");
      }
      if(!files.has(p))throw missing();
      return new Uint8Array(files.get(p));
    },
    validateBackupBytes:async bytes=>{
      const name=decode(bytes);
      if(name==="source")return selected;
      if(name==="safety")return safety;
      throw Error("unexpected synthetic backup: "+name);
    },
    writeValidatedBackup:async()=>{
      actions.push(["safety-created"]);safetyExists=true;
      options.afterSafety?.(files);
      return{name:"safety.zip",path:"backups/safety.zip",manifest:safety.manifest};
    },
    directoryFiles:async parts=>{
      const prefix=parts.join("/")+"/";
      return [...files].filter(([p])=>p.startsWith(prefix)).map(([p,b])=>({name:p.slice(prefix.length),bytes:new Uint8Array(b)}));
    },
    writeBytes:async(parts,bytes,restoreId)=>{
      assert.equal(restoreId,"123e4567-e89b-42d3-a456-426614174000","restore writes require explicit owner capability");
      const p=parts.join("/");actions.push(["write",p]);
      await options.beforeWrite?.(p,files);
      files.set(p,new Uint8Array(bytes));
      options.afterWrite?.(p,files);
      if(options.throwAfterWrite===p)throw Error("synthetic interrupted writable");
    },
    replaceHistoryFromBackup:async(_zip,_entries,restoreId)=>{
      assert.equal(restoreId,"123e4567-e89b-42d3-a456-426614174000","history replacement requires restore scope");
      historyStarted++;
      actions.push(["history-replacement"]);
      if(options.throwDuringHistory){
        files.delete(history);
        files.set("data/history/independent.json",json({records:[{id:"independent"}]}));
        throw Error("synthetic partial history failure");
      }
      files.set(history,new Uint8Array(incoming.get(history)));
    },
    sha256:async bytes=>digest(bytes),decodeUtf8:decode,
    renderRecovery:()=>actions.push(["render"]),
    readJson:async parts=>JSON.parse(decode(files.get(parts.join("/")))),
    writeJson:async(parts,value,restoreId)=>{
      assert.equal(restoreId,"123e4567-e89b-42d3-a456-426614174000","restoration metadata must carry owner capability");
      const p=parts.join("/");
      if(p==="data/restore-in-progress.json"){
        actions.push(["restore-marker-created"]);
        files.set(p,json(value));
      }else{
        actions.push(["persist-recovery"]);
        if(p==="data/recovery.json"&&options.failControlledRecoveryStatusWrite&&
          value.status==="Restore interrupted; safety backup retained; controlled recovery required")
          throw Object.assign(Error("synthetic controlled recovery status write denied"),{name:"NotAllowedError"});
        if(p==="data/recovery.json")files.set(p,json(value));
      }
    },
    maintenanceIO:{remove:async(p,_token,_restore,restoreId)=>{
      assert.equal(restoreId,"123e4567-e89b-42d3-a456-426614174000","restore marker deletion must be scoped");
      actions.push([options.failMarkerRemoval?"restore-marker-remove-denied":"restore-marker-removed"]);
      if(options.failMarkerRemoval)throw Object.assign(Error("synthetic restore marker removal denied"),{name:"NotAllowedError"});
      files.delete(p);
    }},
    writeAuthority:{
      beginRestore:async restoreId=>{actions.push(["restore-begun",restoreId]);tamperSafety=Boolean(options.afterBeginRestore);},
      endRestore:()=>actions.push(["restore-ended"]),
      disable:()=>{disabled++;actions.push(["read-only"]);}
    },
    recordDiagnostic:(kind,message)=>diagnostics.push({kind,message}),
    now:()=>"2026-10-20T00:00:00Z",
    addHistory:async(_type,_summary,_details,restoreId)=>{
      assert.equal(restoreId,"123e4567-e89b-42d3-a456-426614174000","restore audit history must use same owner");
      actions.push(["add-history"]);
    },
    renderAll:()=>{},renderSettings:()=>{},
    status:()=>{},
    confirm:()=>true
  });
  vm.runInContext(production+"\nglobalThis.scanBackups=scanRecoveryBackups;globalThis.refreshSelection=refreshRecoveryBackupSelection;"+
    "globalThis.runRestore=restoreSelectedBackup;globalThis.check=preflightRestoreState;",context);
  const restore=async()=>{
    await context.scanBackups();
    context.ui.restoreBackupSelect.value=sourceName;
    await context.refreshSelection();
    return context.runRestore();
  };
  return{
    files,model,actions,diagnostics,
    restore,check:()=>context.check(safety),
    get disabled(){return disabled;},get historyStarted(){return historyStarted;},get safetyExists(){return safetyExists;},
    incoming
  };
}

test("safety backup changed after validation stops before restore marker or operational writes",async()=>{
  const f=fixture({afterBeginRestore:true});
  await assert.rejects(f.restore(),/safety backup changed after validation.*before changing operational files/i);
  assert.equal(JSON.parse(decode(f.files.get(keys[0]))).records[0].id,"old");
  assert.equal(JSON.parse(decode(f.files.get(keys[1]))).store.name,"Synthetic Store");
  assert.equal(f.files.has("data/restore-in-progress.json"),false);
  assert.equal(f.actions.filter(([action])=>action==="write").length,0);
  assert.equal(f.disabled,0);
  assert.equal(f.model.recovery.status,"Restore stopped before changing operational files");
});

test("denied safety archive read resets restore status before any operational mutation",async()=>{
  const f=fixture({denySafetyRead:true});
  await assert.rejects(f.restore(),/synthetic safety archive read denied/);
  assert.equal(f.model.recovery.status,"Restore stopped before changing operational files",
    "a failed safety proof must not leave the recovery view claiming the restore is still in progress");
  assert.equal(f.files.has("data/restore-in-progress.json"),false);
  assert.equal(f.actions.filter(([action])=>action==="write").length,0);
  assert.equal(f.disabled,0,"no operational mutation means normal write authority remains available");
  assert.equal(f.safetyExists,true,"the generated safety archive remains available for review");
});

test("denied restore marker cleanup durably records controlled recovery after verified file writes",async()=>{
  const f=fixture({failMarkerRemoval:true});
  await assert.rejects(f.restore(),/synthetic restore marker removal denied/);
  assert.equal(JSON.parse(decode(f.files.get(keys[0]))).records[0].id,"restored",
    "verified restored bytes remain in place; cleanup failure must not trigger a blind rollback");
  assert.equal(f.files.has("data/restore-in-progress.json"),true,"the durable editing hold remains");
  assert.equal(f.model.recovery.status,"Restore interrupted; safety backup retained; controlled recovery required");
  assert.deepEqual(f.model.recovery.lastRestore,{sourceFile:"previous.zip"},
    "in-memory status must not claim a completed restore after its durable hold could not be removed");
  assert.equal(f.disabled,1,"a failed marker cleanup keeps the Workspace read-only");
  assert.equal(f.safetyExists,true);
  const durable=JSON.parse(decode(f.files.get("data/recovery.json")));
  assert.equal(durable.status,"Restore interrupted; safety backup retained; controlled recovery required",
    "the persisted recovery status must match the retained interrupted-restore marker");
  assert.deepEqual(durable.lastRestore,{sourceFile:"previous.zip"});
});

test("denied recovery-status persistence keeps the restore marker and read-only hold",async()=>{
  const f=fixture({failMarkerRemoval:true,failControlledRecoveryStatusWrite:true});
  await assert.rejects(f.restore(),/synthetic restore marker removal denied/);
  assert.equal(f.files.has("data/restore-in-progress.json"),true,
    "the interrupted-restore marker remains authoritative when status persistence is denied");
  assert.equal(f.disabled,1,"failed marker cleanup remains read-only despite a second denied write");
  assert.equal(JSON.parse(decode(f.files.get(keys[0]))).records[0].id,"restored",
    "verified restored state is retained without blind rollback");
  assert.equal(f.model.recovery.status,"Restore interrupted; safety backup retained; controlled recovery required");
  assert.equal(JSON.parse(decode(f.files.get("data/recovery.json"))).status,"Restore verified",
    "the controlled status write was denied after the verified status had already persisted");
});

test("an external writer changing a later file after preflight is never overwritten or blindly rolled back",async()=>{
  const f=fixture({afterWrite:(p,files)=>{
    if(p===keys[0])files.set(keys[1],json({schemaVersion:4,store:{name:"independent-writer"}}));
  }});
  await assert.rejects(f.restore(),/current state changed after the safety snapshot/);
  assert.equal(JSON.parse(decode(f.files.get(keys[1]))).store.name,"independent-writer");
  assert.equal(JSON.parse(decode(f.files.get(keys[0]))).records[0].id,"restored");
  assert.deepEqual(f.actions.filter(([a])=>a==="write").map(([,p])=>p),[keys[0]]);
  assert.equal(f.historyStarted,0);
  assert.equal(f.disabled,1);
  assert.equal(f.safetyExists,true);
  assert.equal(f.files.has("data/restore-in-progress.json"),true,"crash recovery hold must persist");
  assert.match(f.model.recovery.status,/controlled recovery required/);
  assert.deepEqual(f.model.recovery.lastRestore,{sourceFile:"previous.zip"});
  assert.equal(f.actions.some(([a])=>a==="persist-recovery"),false);
});

test("a failed target handle retaining unrelated replacement must not trigger automatic old-state rollback",async()=>{
  const f=fixture({afterWrite:(p,files)=>{
    if(p===keys[0])files.set(p,json({records:[{id:"external-after-write"}]}));
  },throwAfterWrite:keys[0]});
  await assert.rejects(f.restore(),/synthetic interrupted writable/);
  assert.equal(JSON.parse(decode(f.files.get(keys[0]))).records[0].id,"external-after-write");
  assert.equal(f.actions.filter(([a])=>a==="write").length,1);
  assert.equal(f.disabled,1);
  assert.equal(f.safetyExists,true);
  assert.match(f.diagnostics[0].message,/without automatic rollback/);
});

test("new history after canonical writes but before history replacement blocks the destructive history phase",async()=>{
  const f=fixture({afterWrite:(p,files)=>{
    if(p===keys[1])files.set("data/history/external.json",json({records:[{id:"external-history"}]}));
  }});
  await assert.rejects(f.restore(),/history inventory changed/);
  assert.equal(f.files.has("data/history/external.json"),true);
  assert.equal(f.historyStarted,0);
  assert.equal(f.disabled,1);
  assert.equal(f.safetyExists,true);
});

test("an interrupted history replacement retains the safety package and disables edits rather than replaying rollback",async()=>{
  const f=fixture({throwDuringHistory:true});
  await assert.rejects(f.restore(),/synthetic partial history failure/);
  assert.equal(f.files.has("data/history/independent.json"),true);
  assert.equal(f.historyStarted,1);
  assert.equal(f.disabled,1);
  assert.equal(f.safetyExists,true);
  assert.equal(f.actions.filter(([a])=>a==="write").length,2,"do not write canonical files again as rollback");
});

test("recovered Open RO manager fields remain authoritative through the next complete-source reimport",async()=>{
  const management={
    status:"Waiting Parts",
    owner:"Synthetic Recovery Owner",
    nextAction:"Recheck synthetic part ETA",
    reviewDate:"2026-10-27",
    communication:"Updated",
    note:"Synthetic manager follow-up",
    manualAnnotation:"Synthetic recovery annotation",
    updatedAt:"2026-10-26T10:00:00.000Z"
  };
  const restoredState={
    schemaVersion:1,
    updatedAt:"2026-10-26T10:00:00.000Z",
    records:[{
      id:"synthetic-ro-recovery-201",
      ro:"SYN-201",
      sourceStatus:"Working",
      advisor:"Synthetic Advisor A",
      technician:"Synthetic Technician A",
      sourceFields:{"RO Number":"SYN-201","Source Status":"Working","Advisor":"Synthetic Advisor A","Technician":"Synthetic Technician A"},
      management
    }],
    closedRecords:[],
    source:{fileName:"synthetic-open-ro.xlsx",importedAt:"2026-10-26T09:55:00.000Z"}
  };
  const f=fixture({restoredState});
  await f.restore();
  const recovered=JSON.parse(decode(f.files.get(keys[0])));
  assert.deepEqual(recovered,restoredState,
    "the actual verified restore writes back the saved manager plan and its source provenance");
  assert.equal(f.model.recovery.status,"Restore verified");
  assert.equal(f.files.has("data/restore-in-progress.json"),false);

  const incoming={
    id:"synthetic-ro-recovery-201",
    ro:"SYN-201",
    sourceStatus:"Review",
    advisor:"Synthetic Advisor B",
    technician:"Synthetic Technician B",
    sourceFields:{
      "RO Number":"SYN-201","Source Status":"Review",
      "Advisor":"Synthetic Advisor B","Technician":"Synthetic Technician B",
      "Reported Hours":"2.5"
    },
    management:{owner:"UNTRUSTED SOURCE OWNER",nextAction:"UNTRUSTED SOURCE PLAN"}
  };
  const merged=mergeOpenRo(recovered,[incoming]);
  const result=merged.records[0];
  assert.deepEqual(result.management,management,
    "restored manager-authoritative fields survive the production complete-source merge");
  assert.deepEqual(result.sourceFields,incoming.sourceFields,
    "the newly accepted report refreshes source-owned fields after recovery");
  assert.equal(result.sourceStatus,"Review");
  assert.equal(result.advisor,"Synthetic Advisor B");
  assert.equal(result.technician,"Synthetic Technician B");
});

test("an unchanged synthetic restore still succeeds without disabling write authority",async()=>{
  const f=fixture();
  await f.restore();
  assert.equal(f.disabled,0);
  assert.equal(f.historyStarted,1);
  assert.equal(JSON.parse(decode(f.files.get(keys[0]))).records[0].id,"restored");
  assert.equal(JSON.parse(decode(f.files.get(history))).records[0].id,"restored-history");
  assert.equal(f.model.recovery.lastRestore.validationStatus,"Verified");
  assert.equal(f.model.recovery.status,"Restore verified");
  assert.equal(f.files.has("data/restore-in-progress.json"),false,"successful restore must remove hold");
  assert.equal(f.actions.some(([a])=>a==="persist-recovery"),true);
});

test("preflight conflict before first mutation does not disable an otherwise healthy workspace",async()=>{
  const f=fixture({afterSafety:files=>files.set(keys[0],json({records:[{id:"external-prior"}]}))});
  await assert.rejects(f.restore(),/Restore preflight stopped before changes/);
  assert.equal(f.disabled,0);
  assert.equal(f.actions.some(([a])=>a==="write"),false);
  assert.equal(JSON.parse(decode(f.files.get(keys[0]))).records[0].id,"external-prior");
});

test("restore marker carries a unique owner for later write-authority validation",async()=>{
  const f=fixture({throwAfterWrite:keys[0]});
  await assert.rejects(f.restore(),/synthetic interrupted writable/);
  const marker=JSON.parse(decode(f.files.get("data/restore-in-progress.json")));
  assert.equal(marker.restoreId,"123e4567-e89b-42d3-a456-426614174000");
  assert.equal(f.actions.find(([event])=>event==="restore-begun")[1],marker.restoreId);
});

test("foreign modification of an already-restored file is caught by final hash verification",async()=>{
  const f=fixture({afterWrite:(p,files)=>{
    if(p===keys[1])files.set(keys[0],json({records:[{id:"foreign-late-edit"}]}));
  }});
  await assert.rejects(f.restore(),/Restore post-write verification failed/);
  assert.equal(JSON.parse(decode(f.files.get(keys[0]))).records[0].id,"foreign-late-edit");
  assert.equal(f.files.has("data/restore-in-progress.json"),true);
  assert.equal(f.disabled,1);
  assert.equal(f.model.recovery.lastRestore.sourceFile,"previous.zip");
  assert.equal(f.actions.some(([action])=>action==="restore-marker-removed"),false);
});


test("permission revoked between canonical restore writes keeps later bytes and recovery hold",async()=>{
  const f=fixture({beforeWrite:async p=>{
    if(p===keys[1])throw Object.assign(Error("synthetic permission revoked between writes"),{name:"NotAllowedError"});
  }});
  await assert.rejects(f.restore(),/synthetic permission revoked between writes/);
  assert.deepEqual(f.actions.filter(([action])=>action==="write").map(([,p])=>p),[keys[0],keys[1]],"the second write attempt must fail before replacing its target");
  assert.equal(JSON.parse(decode(f.files.get(keys[0]))).records[0].id,"restored","the first verified write remains recorded for controlled recovery");
  assert.equal(JSON.parse(decode(f.files.get(keys[1]))).store.name,"Synthetic Store","permission loss must preserve the untouched later file");
  assert.equal(f.files.has("data/restore-in-progress.json"),true,"the persistent recovery hold stays in place");
  assert.equal(f.safetyExists,true,"the original-state safety package remains available");
  assert.equal(f.disabled,1,"the interrupted restore disables further editing");
  assert.equal(f.historyStarted,0,"history replacement must not begin after access is revoked");
  assert.deepEqual(f.model.recovery.lastRestore,{sourceFile:"previous.zip"},"failed restore must not record completion");
});
