"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const source=fs.readFileSync(path.join(__dirname,"../assets/app.js"),"utf8");
const start=source.indexOf("  function installProductizedImport()");
const end=source.indexOf("  async function saveSettings()",start);
assert.ok(start>=0&&end>start);
const today="2026-12-06",a={id:"synthetic-a"},b={id:"synthetic-b"};
function fixture(){
  const model={root:a,settings:{store:{code:"A"}},performance:{snapshots:{[today]:{store:"synthetic-a"}}}};
  const actions=[];
  let resolveImport,resolveReconcile;
  const ctx=vm.createContext({model,
    importPerformanceFile:async()=>new Promise(resolve=>{resolveImport=resolve;}),
    reconcileSaprAdvisors:async snapshot=>{actions.push(["reconcile",model.root.id,snapshot.store]);return new Promise(resolve=>{resolveReconcile=resolve;});},
    ensurePreviousMonthSummary:async()=>actions.push(["month",model.root.id]),
    renderAll:()=>actions.push(["render",model.root.id])});
  vm.runInContext(source.slice(start,end)+"\ninstallProductizedImport();globalThis.run=importPerformanceFile;",ctx);
  return {run:ctx.run,model,actions,finishImport:()=>resolveImport("synthetic result"),finishReconcile:()=>resolveReconcile(),pendingReconcile:()=>Boolean(resolveReconcile),
    switchStore(){model.root=b;model.settings.store.code="B";model.performance.snapshots={[today]:{store:"synthetic-b"}};}};
}
test("switching stores before SAPR returns cannot reconcile advisors in the new Workspace",async()=>{
  const f=fixture(),run=f.run();f.switchStore();f.finishImport();
  await new Promise(resolve=>setImmediate(resolve));if(f.pendingReconcile())f.finishReconcile();await run;
  assert.deepEqual(f.actions,[]);
});
test("switching stores during SAPR reconciliation prevents later month summary and render on the new Workspace",async()=>{
  const f=fixture(),run=f.run();f.finishImport();await new Promise(resolve=>setImmediate(resolve));
  f.switchStore();f.finishReconcile();await run;
  assert.deepEqual(f.actions,[["reconcile","synthetic-a","synthetic-a"]]);
});
test("stable SAPR Workspace still completes all follow-up",async()=>{
  const f=fixture(),run=f.run();f.finishImport();await new Promise(resolve=>setImmediate(resolve));f.finishReconcile();await run;
  assert.deepEqual(f.actions,[["reconcile","synthetic-a","synthetic-a"],["month","synthetic-a"],["render","synthetic-a"]]);
});
