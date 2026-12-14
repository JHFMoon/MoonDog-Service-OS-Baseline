"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const app=fs.readFileSync(path.join(__dirname,"..","assets","app.js"),"utf8");
const resetStart=app.indexOf("  function resetFolderWatchWorkspace(");
const resetEnd=app.indexOf("  function folderWatchEnabled()",resetStart);
const start=app.indexOf("  async function folderWatchScan(");
const end=app.indexOf("  async function autoSurveyFolder(",start);
assert.ok(resetStart>=0&&resetEnd>resetStart&&start>=0&&end>start,"production Report Inbox reset and scan are present");
const reset=app.slice(resetStart,resetEnd);
const source=app.slice(start,end);

function harness({holdPermission=false}={}){
  const storeA={name:"synthetic Store A"},storeB={name:"synthetic Store B"};
  const model={root:storeA,autoImport:{inboxVersion:1,initializedAt:"2026-10-31T11:00:00.000Z",seen:{}}};
  const candidate={name:"synthetic-report.xlsx",relativePath:"Report Inbox/synthetic-report.xlsx",
    signature:"Report Inbox/synthetic-report.xlsx|128|1793444400000",location:"inbox"};
  const folderWatch={busy:false,pending:new Map()};
  let imports=0;
  let resolvePermission,notifyPermission;
  const permissionGate=new Promise(resolve=>{resolvePermission=resolve;});
  const permissionStarted=new Promise(resolve=>{notifyPermission=resolve;});
  const context=vm.createContext({manualWorkspacePickerOpen:false,manualWorkspaceChoiceGeneration:0,
    model,folderWatch,writeAuthority:{canWrite:true},workspaceConnectionBusy:false,
    workspaceRecoveryBusy:false,postConnectionScanBusy:false,dailyImportBusy:false,
    appointmentImportBusy:false,folderWatchEnabled:()=>true,REPORT_INBOX:"Report Inbox",
    permission:async()=>{notifyPermission();if(holdPermission)await permissionGate;return"granted";},watchStatus(){},watchCandidates:async()=>[candidate],
    candidateNeedsImport:()=>true,autoSurveyFolder:async()=>{imports++;return{imported:[candidate.name],retained:[],learned:[]};},
    now:()=>"2026-10-31T11:00:01.000Z",recordDiagnostic(){},writeJson:async()=>{},
    renderAll(){},renderSetup(){},renderRecovery(){},window:{scrollX:0,scrollY:0,scrollTo(){}},
    Map,Set,Promise,Object,String,Array,Boolean,JSON,Error,console
  });
  vm.runInContext(reset+source+"\nthis.folderWatchScan=folderWatchScan;",context);
  return{model,folderWatch,candidate,scan:()=>context.folderWatchScan("poll"),setRoot:r=>{model.root=r;},permissionStarted,releasePermission:()=>resolvePermission(),get imports(){return imports;}};
}

test("Report Inbox stability confirmation cannot transfer between Workspaces",async()=>{
  const h=harness();
  await h.scan();
  assert.equal(h.folderWatch.pending.get(h.candidate.relativePath).confirmations,1,
    "Store A has only the first observation");

  h.setRoot({name:"synthetic Store B"});
  await h.scan();
  assert.equal(h.imports,0,"Store B must not inherit Store A's first stability observation");
  assert.equal(h.folderWatch.pending.get(h.candidate.relativePath).confirmations,1,
    "Store B must begin its own confirmation sequence");
  await h.scan();
  assert.equal(h.imports,1,"Store B may import after its own second stable observation");
});

test("an in-flight Report Inbox permission check cannot promote a stale candidate after a Workspace switch",async()=>{
  const h=harness({holdPermission:true});
  const storeAScan=h.scan();
  await h.permissionStarted;

  h.setRoot({name:"synthetic Store B"});
  h.releasePermission();
  await storeAScan;
  assert.equal(h.folderWatch.pending.size,0,
    "Store A's in-flight scan cannot leave a pending candidate after authority changes");
  assert.equal(h.imports,0,"the in-flight Store A scan cannot import into the replacement Workspace");

  await h.scan();
  assert.equal(h.folderWatch.pending.get(h.candidate.relativePath).confirmations,1,
    "Store B starts with its own first observation");
  assert.equal(h.imports,0,"one stable observation is insufficient");
  await h.scan();
  assert.equal(h.imports,1,"Store B imports only after its own second stable observation");
});
