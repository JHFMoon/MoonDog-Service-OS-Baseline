"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const readSource = require("./helpers/read-source.cjs");
const path = require("node:path");
const vm = require("node:vm");

const app = readSource(path.join(__dirname, "..", "assets", "app.js"));
const start = app.indexOf("    const connectedRoot=model.root;");
const end = app.indexOf("\n  }\n  async function postConnectReconciliation", start);
assert.ok(start >= 0 && end > start, "production post-connection scheduler is present");
const postConnectJobs = app.slice(start, end);
const runPostConnect=context=>vm.runInContext(
  "(function(){let connectedNativeRoot=model.root;let manualWorkspacePickerOpen=false;"+postConnectJobs+"}).call(this)",context);

test("post-connection jobs cancel before starting when the Workspace changes during an idle yield", async () => {
  const connectedRoot = { name: "Synthetic Workspace A" };
  const model = { root: connectedRoot };
  const calls = [];
  let schedule;
  let releaseIdle;
  let idleStarted;
  const idle = new Promise(resolve => { idleStarted = resolve; });

  const context = vm.createContext({
    model,
    writeAuthority: { canWrite: true },
    workspaceConnectionBusy: false,
    workspaceRecoveryBusy: false,
    postConnectionScanBusy: false,
    permissionWasPending: false,
    folderWatchScan: async () => calls.push("Report inbox"),
    ensurePreviousMonthSummary: async () => calls.push("Month-end summary"),
    ensureDailyFocus: async () => calls.push("Daily focus"),
    scanAppointmentAndPerformanceFiles: async () => calls.push("Appointment and performance sources"),
    ensureMeetingCycleBaseline: async () => calls.push("Meeting baseline"),
    scanRecoveryBackups: async () => calls.push("Recovery backups"),
    runVerifiedUpdateFollowup: async () => calls.push("Verified update follow-up"),
    recordDiagnostic: () => {},
    renderRecovery: () => {},
    setTimeout: (callback, delay) => {
      if (delay === 1200) {
        schedule = callback;
        return 1;
      }
      if (delay === 350) {
        releaseIdle = callback;
        idleStarted();
        return 2;
      }
      throw new Error("Unexpected scheduler delay: " + delay);
    },
    Promise, setImmediate, console
  });

  runPostConnect(context);
  assert.equal(typeof schedule, "function", "the deferred post-connection queue is scheduled");
  const work = schedule();
  await idle;
  model.root = { name: "Synthetic Workspace B" };
  releaseIdle();
  await work;

  assert.deepEqual(calls, [],
    "no queued task may run against a different Workspace after the idle yield");
});

test("duplicate same-Workspace completions share one active post-connection scan queue", async () => {
  const connectedRoot = { name: "Synthetic Workspace A" };
  const connectedAutoImport = { ledger: "synthetic-ledger" };
  const model = { root: connectedRoot, autoImport: connectedAutoImport };
  const callbacks = [];
  let firstScanStarted;
  const started = new Promise(resolve => { firstScanStarted = resolve; });
  let releaseFirstScan;
  const blockedScan = new Promise(resolve => { releaseFirstScan = resolve; });
  const calls = [];

  const context = vm.createContext({
    model,
    writeAuthority: { canWrite: true },
    workspaceConnectionBusy: false,
    workspaceRecoveryBusy: false,
    folderWatch: { busy: false },
    dailyImportBusy: false,
    appointmentImportBusy: false,
    postConnectionScanBusy: false,
    permissionWasPending: false,
    folderWatchScan: async () => {
      calls.push("Report inbox");
      if (calls.length === 1) firstScanStarted();
      await blockedScan;
    },
    ensurePreviousMonthSummary: async () => calls.push("Month-end summary"),
    ensureDailyFocus: async () => calls.push("Daily focus"),
    scanAppointmentAndPerformanceFiles: async () => calls.push("Appointment and performance sources"),
    ensureMeetingCycleBaseline: async () => calls.push("Meeting baseline"),
    scanRecoveryBackups: async () => calls.push("Recovery backups"),
    runVerifiedUpdateFollowup: async () => calls.push("Verified update follow-up"),
    recordDiagnostic: () => {},
    renderRecovery: () => {},
    setTimeout: (callback, delay) => {
      if (delay === 1200) {
        callbacks.push(callback);
        return callbacks.length;
      }
      if (delay === 350) {
        setImmediate(callback);
        return 99;
      }
      throw new Error("Unexpected scheduler delay: " + delay);
    },
    Promise, setImmediate, console
  });

  // Each invocation gets its own function scope, as separate connection completions do.
  runPostConnect(context);
  runPostConnect(context);
  assert.equal(callbacks.length, 2, "both completion callbacks are pending initially");

  const firstQueue = callbacks[0]();
  await started;
  const duplicateQueue = callbacks[1]();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(calls, ["Report inbox"],
    "a duplicate completion must not start a second queue while the first owns this Workspace snapshot");
  releaseFirstScan();
  await Promise.all([firstQueue, duplicateQueue]);
  assert.deepEqual(calls, [
    "Report inbox", "Month-end summary", "Daily focus", "Appointment and performance sources",
    "Meeting baseline", "Recovery backups", "Verified update follow-up"
  ], "the single active queue still completes every ordered maintenance task");
});

test("an active queue for another Workspace cannot hide a duplicate queue owner", async () => {
  const roots = { A: { name: "Synthetic Workspace A" }, B: { name: "Synthetic Workspace B" } };
  const autoImports = { A: { store: "A" }, B: { store: "B" } };
  const model = { root: roots.A, autoImport: autoImports.A };
  const callbacks = [];
  const calls = [];
  let signalA, signalB, signalDuplicateA, releaseA, releaseB;
  const startedA = new Promise(resolve => { signalA = resolve; });
  const startedB = new Promise(resolve => { signalB = resolve; });
  const duplicateStarted = new Promise(resolve => { signalDuplicateA = resolve; });
  const blockedA = new Promise(resolve => { releaseA = resolve; });
  const blockedB = new Promise(resolve => { releaseB = resolve; });
  let aVisits = 0;

  const context = vm.createContext({
    model,
    writeAuthority: { canWrite: true },
    workspaceConnectionBusy: false,
    workspaceRecoveryBusy: false,
    folderWatch: { busy: false },
    dailyImportBusy: false,
    appointmentImportBusy: false,
    postConnectionScanBusy: false,
    permissionWasPending: false,
    folderWatchScan: async () => {
      const workspace = model.root.name.endsWith("A") ? "A" : "B";
      calls.push(workspace);
      if (workspace === "A") {
        if (++aVisits === 1) signalA();
        else signalDuplicateA();
        await blockedA;
      } else {
        signalB();
        await blockedB;
      }
    },
    ensurePreviousMonthSummary: async () => {},
    ensureDailyFocus: async () => {},
    scanAppointmentAndPerformanceFiles: async () => {},
    ensureMeetingCycleBaseline: async () => {},
    scanRecoveryBackups: async () => {},
    runVerifiedUpdateFollowup: async () => {},
    recordDiagnostic: () => {},
    renderRecovery: () => {},
    setTimeout: (callback, delay) => {
      if (delay === 1200) {
        callbacks.push(callback);
        return callbacks.length;
      }
      if (delay === 350) {
        setImmediate(callback);
        return 99;
      }
      throw new Error("Unexpected scheduler delay: " + delay);
    },
    Promise, setImmediate, console
  });

  function scheduleFor(workspace) {
    model.root = roots[workspace];
    model.autoImport = autoImports[workspace];
    runPostConnect(context);
  }
  scheduleFor("A");
  scheduleFor("B");
  scheduleFor("A");

  const workA = callbacks[0]();
  await startedA;
  model.root = roots.B;
  model.autoImport = autoImports.B;
  const workB = callbacks[1]();
  await startedB;
  model.root = roots.A;
  model.autoImport = autoImports.A;
  const duplicateA = callbacks[2]();
  await new Promise(resolve => setImmediate(resolve));

  try {
    assert.deepEqual(calls, ["A", "B"],
      "per-Workspace queue ownership must remain visible while another Workspace reconciles");
  } finally {
    releaseA();
    releaseB();
  }
  await Promise.all([workA, workB, duplicateA]);
  assert.equal((await Promise.race([
    duplicateStarted.then(() => true),
    new Promise(resolve => setImmediate(() => resolve(false)))
  ])), false, "a second queue for Workspace A must never start");
});


const guardStart=app.indexOf("  let workspaceConnectionBusy=false;");
const finishStart=app.indexOf("  async function finishConnection(",guardStart);
const completeStart=app.indexOf("  async function completeWorkspaceConnection(",finishStart);
const gateEnd=app.indexOf("    const permissionWasPending=model.pendingRoot===handle;",completeStart);
const connectStart=app.indexOf("  async function connect() {",completeStart);
const connectEnd=app.indexOf("  async function restoreConnection()",connectStart);
assert.ok(guardStart>=0&&finishStart>guardStart&&completeStart>finishStart&&gateEnd>completeStart);
assert.ok(connectStart>gateEnd&&connectEnd>connectStart,"production connection wrapper is present");
const connectionGuards=app.slice(guardStart,finishStart);
const finishFunction=app.slice(finishStart,completeStart);
const productionGate=app.slice(completeStart,gateEnd)+
  "    return \"synthetic connected\";\n  }\n";
const productionConnect=app.slice(connectStart,connectEnd);
assert.match(productionGate,/workspaceConnectionBlockReason\(\)/,
  "production Workspace switch must use the background-operation exclusion gate");
assert.match(productionGate,/WORKSPACE_CONNECTION_BUSY/,
  "a scan-busy rejection must be classified as non-destructive");

test("post-connection scans and Workspace switches exclude each other without revoking writes",async()=>{
  const connectedRoot={name:"Synthetic Workspace A"};
  const model={root:connectedRoot,pendingRoot:null,workspaceConnectionCommittedRoot:connectedRoot};
  const callbacks=[];
  const calls=[];
  const connectionStates=[];
  let pickerCalls=0;
  let releaseSummary;
  let summaryStarted;
  const started=new Promise(resolve=>{summaryStarted=resolve;});
  const pendingSummary=new Promise(resolve=>{releaseSummary=resolve;});
  const writeAuthority={canWrite:true,disableCount:0,disable(){this.disableCount++;this.canWrite=false;}};
  const context=vm.createContext({
    model,writeAuthority,folderWatch:{busy:false},
    dailyImportBusy:false,appointmentImportBusy:false,permissionWasPending:false,
    __moondogDailyUI:{confirmWorkspaceChange:()=>true},
    window:{showDirectoryPicker:async()=>{pickerCalls++;return {name:"Synthetic Workspace B"};}},
    setConnectionState:(state,message)=>connectionStates.push({state,message}),
    folderWatchScan:async()=>{calls.push("Report inbox");},
    ensurePreviousMonthSummary:async()=>{calls.push("Month-end summary");summaryStarted();await pendingSummary;},
    ensureDailyFocus:async()=>calls.push("Daily focus"),scanAppointmentAndPerformanceFiles:async()=>calls.push("Appointment and performance sources"),ensureMeetingCycleBaseline:async()=>calls.push("Meeting baseline"),
    scanRecoveryBackups:async()=>calls.push("Recovery backups"),runVerifiedUpdateFollowup:async()=>calls.push("Verified update follow-up"),
    recordDiagnostic:()=>{},renderRecovery:()=>{},
    setTimeout:(callback,delay)=>{
      if(delay===1200){callbacks.push(callback);return callbacks.length;}
      if(delay===350){setImmediate(callback);return 99;}
      throw new Error("Unexpected scheduler delay: "+delay);
    },
    Promise,setImmediate,console
  });
  vm.runInContext(
    "let connectedNativeRoot=model.root,authorityRevalidationTimer=null;function scheduleAuthorityRevalidation(){};"+
    connectionGuards+finishFunction+productionGate+productionConnect+
    "\nthis.connectWorkspace=connect;"+
    "\nthis.setConnectionBusy=value=>{workspaceConnectionBusy=value;};"+
    "\nthis.isConnectionBusy=()=>workspaceConnectionBusy;",
    context
  );
  const start=s=>{if(s===postConnectJobs)return runPostConnect(context);return vm.runInContext("(function(){"+s+"}).call(this);",context);};

  // A connection already in progress prevents the next background task from starting.
  context.setConnectionBusy(true);
  start(postConnectJobs);
  assert.equal(callbacks.length,1);
  await callbacks.shift()();
  assert.deepEqual(calls,[]);

  // If maintenance starts first, the real connect wrapper rejects the switch harmlessly.
  context.setConnectionBusy(false);
  start(postConnectJobs);
  const inFlight=callbacks.shift()();
  await started;
  assert.deepEqual(calls,["Report inbox","Month-end summary"]);
  const originalRoot=model.root;
  await assert.rejects(context.connectWorkspace(),
    error=>error?.code==="WORKSPACE_CONNECTION_BUSY",
    "the production wrapper must identify a scan-busy reconnect as retryable");
  assert.equal(writeAuthority.canWrite,true,"a rejected switch must preserve current Workspace write authority");
  assert.equal(writeAuthority.disableCount,0);
  assert.equal(model.root,originalRoot,"a rejected switch must not replace the current root");
  assert.equal(connectionStates.length,0,"a transient busy rejection must not publish a connection failure");
  assert.equal(context.isConnectionBusy(),false,"the connection mutex releases after the rejection");

  releaseSummary();
  await inFlight;
  assert.equal(context.isConnectionBusy(),false);
  assert.equal(await context.connectWorkspace(),"synthetic connected","retry succeeds after the scan settles");
  assert.equal(pickerCalls,2);
  assert.equal(writeAuthority.canWrite,true);
  assert.deepEqual(calls,[
    "Report inbox","Month-end summary","Daily focus","Appointment and performance sources",
    "Meeting baseline","Recovery backups","Verified update follow-up"
  ]);
});

test("a changed auto-import snapshot waits for its same-Workspace queue to release", async () => {
  const root = { name: "Synthetic Workspace A" };
  const model = { root, autoImport: { generation: "synthetic-A" } };
  const callbacks = [];
  const calls = [];
  let summaryCount = 0;
  let reportCount = 0;
  let signalFirstSummary;
  let releaseFirstSummary;
  const firstSummaryStarted = new Promise(resolve => { signalFirstSummary = resolve; });
  const firstSummaryBlocked = new Promise(resolve => { releaseFirstSummary = resolve; });

  const context = vm.createContext({
    model,
    writeAuthority: { canWrite: true },
    workspaceConnectionBusy: false,
    workspaceRecoveryBusy: false,
    postConnectionScanBusy: false,
    folderWatch: { busy: false },
    dailyImportBusy: false,
    appointmentImportBusy: false,
    permissionWasPending: false,
    folderWatchScan: async () => {
      reportCount += 1;
      calls.push("Report inbox");
    },
    ensurePreviousMonthSummary: async () => {
      summaryCount += 1;
      calls.push("Month-end summary");
      if (summaryCount === 1) {
        signalFirstSummary();
        await firstSummaryBlocked;
      }
    },
    ensureDailyFocus: async () => calls.push("Daily focus"),
    scanAppointmentAndPerformanceFiles: async () => calls.push("Appointment and performance sources"),
    ensureMeetingCycleBaseline: async () => calls.push("Meeting baseline"),
    scanRecoveryBackups: async () => calls.push("Recovery backups"),
    runVerifiedUpdateFollowup: async () => calls.push("Verified update follow-up"),
    recordDiagnostic: () => {},
    renderRecovery: () => {},
    setTimeout: (callback, delay) => {
      if (delay === 1200) {
        callbacks.push(callback);
        return callbacks.length;
      }
      if (delay === 350) {
        setImmediate(callback);
        return 99;
      }
      throw new Error("Unexpected scheduler delay: " + delay);
    },
    Promise, setImmediate, console
  });
  const enqueue = () => {
  runPostConnect(context);
    return callbacks.shift()();
  };

  const firstQueue = enqueue();
  await firstSummaryStarted;
  model.autoImport = { generation: "synthetic-B" };
  const nextQueue = enqueue();
  try {
    for (let turn = 0; turn < 8; turn += 1) await new Promise(resolve => setImmediate(resolve));
    assert.equal(reportCount, 1,
      "a different snapshot on the same Workspace must not start while prior maintenance is active");
  } finally {
    releaseFirstSummary();
    await Promise.all([firstQueue, nextQueue]);
  }
  assert.equal(reportCount, 2, "the current snapshot runs after the prior queue releases");
  assert.equal(calls.filter(call => call === "Month-end summary").length, 2);
});
