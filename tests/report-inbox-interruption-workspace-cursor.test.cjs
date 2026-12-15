"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const app=fs.readFileSync(path.join(__dirname,"..","assets","app.js"),"utf8");
const resetStart=app.indexOf("  function resetFolderWatchWorkspace(");
const resetEnd=app.indexOf("  function folderWatchEnabled()",resetStart);
const watchStart=app.indexOf("  const folderWatch={timer:null,busy:false,pending:new Map(),lastChecked:\"\",state:\"OFF\",message:\"\"};");
const watchEnd=app.indexOf("  function watchedInboxFile(",watchStart);
const scanStart=app.indexOf("  async function folderWatchScan(");
const scanEnd=app.indexOf("  async function autoSurveyFolder(",scanStart);
assert.ok(resetStart>=0&&resetEnd>resetStart&&watchStart>=0&&watchEnd>watchStart&&scanStart>=0&&scanEnd>scanStart,
  "production Report Inbox reset, watcher, and scan boundaries exist");
const resetSource=app.slice(resetStart,resetEnd);
const watchSource=app.slice(watchStart,watchEnd);
const scanSource=app.slice(scanStart,scanEnd);

function scanContext(model,folderWatch,runImport){
  const candidate={name:"synthetic-interrupted-report.xlsx",relativePath:"Report Inbox/synthetic-interrupted-report.xlsx",
    signature:"synthetic-interrupted-signature",location:"inbox"};
  const context=vm.createContext({manualWorkspacePickerOpen:false,manualWorkspaceChoiceGeneration:0,
    model,folderWatch,writeAuthority:{canWrite:true,authorityEpoch:1},workspaceConnectionBusy:false,
    workspaceRecoveryBusy:false,postConnectionScanBusy:false,dailyImportBusy:false,appointmentImportBusy:false,
    folderWatchEnabled:()=>true,permission:async()=>"granted",watchStatus(){},watchCandidates:async()=>[candidate],
    candidateNeedsImport:()=>true,autoSurveyFolder:runImport,writeJson:async()=>{},recordDiagnostic(){},
    now:()=>"2026-12-07T12:00:00.000Z",AUTO_IMPORT_PATH:["data","auto-import.json"],
    renderAll(){},renderSetup(){},renderRecovery(){},window:{scrollX:0,scrollY:0,scrollTo(){}},
    Promise,Map,Set,Object,String,Array,Boolean,JSON,Error,console
  });
  vm.runInContext(resetSource+scanSource+"\nthis.scan=folderWatchScan;",context);
  return{scan:()=>context.scan("retry"),candidate};
}

test("interrupted Report Inbox intake restarts from a fresh stability observation",async()=>{
  const store={name:"SYNTHETIC Store A"};
  const model={root:store,autoImport:{inboxVersion:1,initializedAt:"2026-12-07T11:00:00.000Z",seen:{}}};
  let imports=0;
  const importer=async signatures=>{imports++;return{imported:[...signatures],retained:[],learned:[]};};
  const beforeInterruption={busy:false,pending:new Map(),lastChecked:"",workspaceRoot:store};
  const first=scanContext(model,beforeInterruption,importer);
  await first.scan();
  assert.equal(beforeInterruption.pending.get(first.candidate.relativePath).confirmations,1);
  assert.equal(imports,0,"one pre-interruption observation is not enough to import");

  // A reload loses only the in-memory confirmation queue; durable source and
  // auto-import ledger remain available to the next production scan.
  const afterRestart={busy:false,pending:new Map(),lastChecked:"",workspaceRoot:store};
  const resumed=scanContext(model,afterRestart,importer);
  await resumed.scan();
  assert.equal(afterRestart.pending.get(resumed.candidate.relativePath).confirmations,1,
    "resume must reconfirm the retained source instead of trusting a lost cursor");
  assert.equal(imports,0,"resume cannot import from a single fresh observation");
  await resumed.scan();
  assert.equal(imports,1,"the stable retained source is eventually imported once");
  assert.equal(afterRestart.pending.has(resumed.candidate.relativePath),false,
    "successful import clears the resumed marker");
});

test("switching the watched Workspace clears its queue and leaves no stale check cursor",()=>{
  const storeA={name:"SYNTHETIC Store A"},storeB={name:"SYNTHETIC Store B"};
  const context=vm.createContext({manualWorkspacePickerOpen:false,manualWorkspaceChoiceGeneration:0,
    model:{root:storeB},REPORT_INBOX:"Report Inbox",now:()=>"2026-12-07T12:00:00.000Z",
    folderWatchEnabled:()=>true,recordDiagnostic(){},ui:{folderWatchStatus:{},folderWatchDetail:{}},
    document:{hidden:false},setInterval:()=>1,clearInterval(){},
    Promise,Map,Set,Object,String,Array,Boolean,JSON,Error,console
  });
  vm.runInContext(watchSource+"\nthis.watch=folderWatch;this.start=startFolderWatch;this.stop=stopFolderWatch;",context);
  context.watch.workspaceRoot=storeA;
  context.watch.pending.set("Report Inbox/synthetic-old-store.xlsx",{signature:"synthetic-old",confirmations:1});
  context.watch.lastChecked="2026-12-06T23:59:00.000Z";

  context.start();
  assert.equal(context.watch.pending.size,0,"the previous Workspace stability queue must be discarded");
  assert.equal(context.watch.lastChecked,"","starting a watch is not a completed scan of the new Workspace");
  assert.doesNotMatch(context.ui.folderWatchStatus.textContent,/Last checked/,
    "the previous Workspace's scan cursor must not appear in the new Workspace UI");
  context.stop("WATCH OFF");
  assert.equal(context.watch.lastChecked,"","stopping the watcher also must not invent a scan cursor");
});
