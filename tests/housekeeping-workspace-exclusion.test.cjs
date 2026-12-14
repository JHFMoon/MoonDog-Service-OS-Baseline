const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const app = readFileSync(path.join(__dirname, '../assets/app.js'), 'utf8');
function extract(first, last) {
  const start = app.indexOf(first);
  const end = app.indexOf(last, start);
  assert.ok(start >= 0 && end > start);
  return app.slice(start, end);
}
const reconnect = extract('  function workspaceConnectionBlockReason()', '  async function finishConnection(');
const recovery = extract('  async function withWorkspaceRecoveryHold(', '  async function createBackupNow(');
const maintenance = extract('      busy:()=>!writeAuthority.canWrite', '\n      references:').trim();

function fixture() {
  const context = vm.createContext({
    model: { root: {}, connectionState: 'CONNECTED', recovery: { status: 'Ready' } },
    writeAuthority: { canWrite: true },
    workspaceConnectionBusy: false,
    workspaceRecoveryBusy: false,
    maintenanceEngine: { running: false },
    maintenanceOperations: 0,
    folderWatch: { busy: false },
    dailyImportBusy: false,
    appointmentImportBusy: false,
    postConnectionScanBusy: false,
    supervisorWorkbookInFlight: 0,
    document: { fullscreenElement: null },
  });
  const reconnectReason = vm.runInContext(reconnect + '\nworkspaceConnectionBlockReason', context);
  const maintenanceBusy = vm.runInContext('({' + maintenance + '}).busy', context);
  const recoveryHold = vm.runInContext(recovery + '\nwithWorkspaceRecoveryHold', context);
  return { context, reconnectReason, maintenanceBusy, recoveryHold };
}

test('running housekeeping excludes Workspace replacement and releases it once finished', () => {
  const { context, reconnectReason } = fixture();
  context.maintenanceEngine.running = true;
  assert.match(reconnectReason(), /another workspace operation/);
  context.maintenanceEngine.running = false;
  assert.equal(reconnectReason(), '');
});

test('housekeeping defers while Workspace reconnection is active', () => {
  const { context, maintenanceBusy } = fixture();
  assert.equal(maintenanceBusy(), false);
  context.workspaceConnectionBusy = true;
  assert.equal(maintenanceBusy(), true);
  context.workspaceConnectionBusy = false;
  assert.equal(maintenanceBusy(), false);
});

test('recovery and housekeeping exclude one another before writes', async () => {
  const { context, maintenanceBusy, recoveryHold } = fixture();
  context.maintenanceEngine.running = true;
  let calls = 0;
  await assert.rejects(recoveryHold(() => { calls++; }), /housekeeping is in progress/);
  assert.equal(calls, 0);
  context.maintenanceEngine.running = false;
  await recoveryHold(() => {
    calls++;
    assert.equal(maintenanceBusy(), true);
  });
  assert.equal(calls, 1);
  assert.equal(maintenanceBusy(), false);
});

function scopedMaintenance() {
  const maintenance = require("../assets/maintenance.js");
  const storeA = {}, storeB = {};
  let selected = storeA;
  const findings = new Map([[storeA, {}], [storeB, {}]]);
  const attempts = [];
  const engine = maintenance.create({
    list: async () => [], exists: async () => false
  }, {
    workspace: () => selected,
    recovery: () => ({housekeeping: findings.get(selected)}),
    day: () => "2026-10-19", now: () => Date.parse("2026-10-19T12:00:00Z"),
    references: () => [], validateCurrent: async () => {},
    ensureFolders: async () => { attempts.push(selected); },
    finish: async value => { findings.set(selected, value); },
    diagnostic: async () => {}
  });
  return {engine, storeA, storeB, findings, attempts, select: value => { selected = value; }};
}

test("a verified housekeeping run does not throttle another Workspace", async () => {
  const f = scopedMaintenance();
  assert.equal((await f.engine.run()).deep, true);
  assert.deepEqual(await f.engine.run(), {throttled: true});
  f.select(f.storeB);
  const second = await f.engine.run();
  assert.equal(second.deep, true);
  assert.equal(second.failed, undefined);
  assert.deepEqual(f.attempts, [f.storeA, f.storeB]);
  assert.equal(f.findings.get(f.storeB).lastDeepHousekeepingDate, "2026-10-19");
});

test("scheduled housekeeping cannot follow a different Workspace selection", t => {
  let callback;
  t.mock.method(globalThis, "setTimeout", fn => { callback = fn; });
  const f = scopedMaintenance();
  f.engine.schedule("synthetic operation in A");
  assert.equal(typeof callback, "function");
  f.select(f.storeB);
  callback();
  assert.deepEqual(f.attempts, []);
});

function deferredHousekeeping(){
  const maintenance=require("../assets/maintenance.js");
  const a={},b={};let workspace=a;
  let unblock;
  const pause=new Promise(resolve=>{unblock=resolve;});
  const calls=[];
  let paused=false;
  const danger=label=>calls.push([label,workspace]);
  const e=maintenance.create({
    list:async()=>{danger("read");return [];},
    exists:async()=>false
  },{
    workspace:()=>workspace,
    now:()=>Date.parse("2026-10-19T12:00:00Z"),
    day:()=>"2026-10-19",recovery:()=>({}),references:()=>[],
    ensureFolders:async()=>{danger("initialize");if(!paused){paused=true;await pause;}},
    validateCurrent:async()=>{},
    finish:async()=>danger("persist"),diagnostic:async()=>danger("diagnostic")
  });
  return {e,a,b,calls,unblock,selectB:()=>{workspace=b;}};
}

test("stale repair and coalesced full maintenance never touch the new Workspace",async()=>{
  const f=deferredHousekeeping();
  const repair=f.e.run({repairOnly:true,force:true});
  const queued=f.e.run({force:true,reason:"queued from A"});
  f.selectB();f.unblock();
  assert.deepEqual(await repair,{staleWorkspace:true});
  assert.deepEqual(await queued,{staleWorkspace:true});
  assert.deepEqual(f.calls,[["initialize",f.a]]);
  assert.equal(f.e.running,false);
  const next=await f.e.run({force:true});
  assert.equal(next.deep,true);
  assert.ok(f.calls.some(([operation,workspace])=>operation==="persist"&&workspace===f.b));
});

test("a new Workspace cannot attach its request to an old repair",async()=>{
  const f=deferredHousekeeping();
  const old=f.e.run({repairOnly:true,force:true});
  f.selectB();
  const cross=f.e.run({force:true});
  f.unblock();
  assert.deepEqual(await cross,{busy:true});
  assert.deepEqual(await old,{staleWorkspace:true});
  assert.deepEqual(f.calls,[["initialize",f.a]]);
});

test("a full pass deferred by a new foreground operation is retried on the next request",async()=>{
  const maintenance=require("../assets/maintenance.js");
  const root={};let busy=false,first=true,unblock;
  const pause=new Promise(resolve=>{unblock=resolve;});
  const day="2026-10-19",attempts=[];
  let metadata={lastDeepHousekeepingDate:day};
  const engine=maintenance.create({list:async()=>[],exists:async()=>false},{
    workspace:()=>root,busy:()=>busy,recovery:()=>({housekeeping:metadata}),
    day:()=>day,now:()=>Date.parse(day+"T12:00:00Z"),references:()=>[],
    ensureFolders:async()=>{attempts.push("run");if(first){first=false;await pause;}},
    validateCurrent:async()=>{},finish:async value=>{metadata=value;},diagnostic:async()=>{}
  });
  const repair=engine.run({force:true,repairOnly:true});
  const queued=engine.run({force:true,reason:"confirmed full pass"});
  busy=true;unblock();
  assert.deepEqual(await repair,{busy:true});
  assert.deepEqual(await queued,{busy:true});
  assert.deepEqual(attempts,["run"]);
  busy=false;
  assert.equal((await engine.run({reason:"foreground complete"})).failed,undefined);
  assert.deepEqual(attempts,["run","run"],"queued force survives the 5-minute ordinary throttle");
});
