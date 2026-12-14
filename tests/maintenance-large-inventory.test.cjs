"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const {performance}=require("node:perf_hooks");
const maintenance=require("../assets/maintenance.js");

// All files are in a disposable in-memory representation. This executes the
// production maintenance.create(...).run(...) and its real retention engine,
// not a transcription of the cleanup algorithm or a connected Workspace.
const DAY=86400000,now=Date.parse("2026-10-19T12:00:00Z");
const encoder=new TextEncoder(),decoder=new TextDecoder();
const enc=value=>encoder.encode(JSON.stringify(value));
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
function fixture({corruptCurrent=false,contended=false}={}){
  const files=new Map(),removed=[],finished=[],events=[],readCounts=new Map();
  function put(path,bytes,daysAgo){
    files.set(path,{bytes:new Uint8Array(bytes),modified:now-daysAgo*DAY});
  }
  // 76 distinct full backups (one day apart) stress the actual deep inventory.
  for(let i=0;i<76;i++){
    put("backups/MoonDog Full Backup - synthetic-"+String(i).padStart(3,"0")+".zip",
      enc({manifest:{createdAt:new Date(now-(i+1)*DAY).toISOString()},index:i}),i+1);
  }
  const invalid="backups/MoonDog Full Backup - malformed-old.zip";
  put(invalid,encoder.encode("not a valid synthetic backup"),90);
  // Two verified restore-point directories plus one interrupted and one
  // structurally invalid directory. Incomplete and damaged entries are pinned.
  function updateDir(suffix,status,days,valid=true){
    const root="backups/system-updates/MoonDog-Update-Backup-2026-08-01T00-00-00-000Z-00000000-0000-0000-0000-"+suffix;
    const payload=encoder.encode("synthetic JS backup "+suffix);
    put(root+"/assets/app.js",payload,days);
    const journal=valid?{
      status,inventory:[{path:"assets/app.js",existed:true,sha256:sha(payload)}]
    }:{status,inventory:[{path:"assets/app.js",existed:true,sha256:"wrong"}]};
    put(root+"/journal.json",enc(journal),days);
    return root;
  }
  const resolvedA=updateDir("000000000001","verified",47),
    resolvedB=updateDir("000000000002","restored",47),
    pending=updateDir("000000000003","applying",47),
    damaged=updateDir("000000000004","verified",47,false);
  let injected=false;
  const io={
    async list(prefix,deep){
      const selected=[...files.keys()].filter(p=>prefix?
        p.startsWith(prefix+"/")&&(deep||!p.slice(prefix.length+1).includes("/")):
        !p.includes("/"));
      return selected;
    },
    async stat(path){
      const item=files.get(path);if(!item)throw Object.assign(Error("missing"),{name:"NotFoundError"});
      return{size:item.bytes.length,modified:item.modified};
    },
    async read(path){
      let item=files.get(path);if(!item)throw Object.assign(Error("missing"),{name:"NotFoundError"});
      const n=readCounts.get(path)||0;readCounts.set(path,n+1);
      if(contended&&!injected&&path.includes("synthetic-040.zip")&&n>=2){
        injected=true;
        files.set(path,{bytes:encoder.encode("externally modified"),modified:item.modified+20});
        item=files.get(path);
      }
      return new Uint8Array(item.bytes);
    },
    hash:async bytes=>sha(bytes),
    remove:async path=>{removed.push(path);files.delete(path);},
    exists:async path=>files.has(path),
    removeTree:async path=>{
      for(const key of [...files.keys()])if(key.startsWith(path+"/")){files.delete(key);removed.push(key);}
    }
  };
  const recovery={housekeeping:{}};
  const api={
    now:()=>now,day:()=>"2026-10-19",recovery:()=>recovery,
    busy:()=>false,references:()=>[],ensureFolders:async()=>{},
    validateCurrent:async()=>{if(corruptCurrent)throw Error("synthetic current Workspace validation failed");return true;},
    validateBackup:async bytes=>{
      const doc=JSON.parse(decoder.decode(bytes));
      if(!doc?.manifest?.createdAt)throw Error("Invalid test backup");
      return doc;
    },
    createRetentionBackup:async()=>null,
    currentWorkbook:()=>"exports/current.xlsx",
    validateWorkbook:async()=>false,
    checkpoint:async data=>{events.push(...data);},
    finish:async data=>{recovery.housekeeping=data;finished.push(data);},
    diagnostic:async()=>{},changed:()=>{}
  };
  const engine=maintenance.create(io,api);
  return{files,removed,finished,events,readCounts,engine,invalid,
    resolvedA,resolvedB,pending,damaged,api};
}
function percentile(sorted,q){return sorted[Math.min(sorted.length-1,Math.max(0,Math.ceil(q*sorted.length)-1))];}
test("76+ validated full backups remain bounded, and incomplete update journals are protected",async()=>{
  const f=fixture(),originalCount=f.files.size;
  const start=performance.now(),r=await f.engine.run({force:true,reason:"synthetic large inventory"}),duration=performance.now()-start;
  assert.equal(r.failed,undefined,"deep inspection must complete without a hidden failure");
  assert.equal(r.deep,true);
  assert.ok(r.filesRemoved>0,"obsolete verified recovery points can be retired");
  assert.ok(f.files.has(f.invalid),"malformed backup is kept for review");
  assert.ok([...f.files.keys()].some(p=>p.startsWith(f.pending+"/")),"interrupted update journal is protected");
  assert.ok([...f.files.keys()].some(p=>p.startsWith(f.damaged+"/")),"damaged update journal is protected");
  assert.ok(f.finished.at(-1).issues.some(x=>x.path===f.pending),"unresolved update surfaced as actionable warning");
  assert.ok(f.finished.at(-1).issues.some(x=>x.path===f.damaged),"damaged update surfaced as actionable warning");
  assert.ok(f.files.size<originalCount,"safe retention reduces inventory size");
  assert.ok(duration<30000,"synthetic 80+ item scan should not hang CI");
});
test("completed update directories may retire; applying and invalid directories never do",async()=>{
  const f=fixture();
  const r=await f.engine.run({force:true});
  assert.equal(r.failed,undefined);
  for(const dir of [f.resolvedA,f.resolvedB])
    assert.equal([...f.files.keys()].some(p=>p.startsWith(dir+"/")),false,"verified old rollback may be retired");
  for(const dir of [f.pending,f.damaged])
    assert.equal([...f.files.keys()].some(p=>p.startsWith(dir+"/")),true,"unresolved rollback is pinned");
  assert.equal(f.finished.at(-1).lastHousekeepingStatus,"Needs attention","manager sees retained risks");
});
test("source file changed mid-cleanup is not deleted as if it were verified",async()=>{
  const f=fixture({contended:true});
  await f.engine.run({force:true});
  const key="backups/MoonDog Full Backup - synthetic-040.zip";
  assert.equal(f.files.has(key),true,"externally changed backup retained");
  assert.equal(f.removed.includes(key),false,"unverified bytes must never be removed");
});
test("actual maintenance engine never prunes verified full backups when current Workspace validation fails",async()=>{
  const f=fixture({corruptCurrent:true});
  const fullBefore=[...f.files.keys()].filter(p=>p.startsWith("backups/MoonDog Full Backup -")).sort();
  const run=await f.engine.run({force:true});
  assert.equal(run.failed,undefined,"validation failure is handled explicitly, not a hidden scan crash");
  assert.ok(run.issues.some(x=>x.path==="data"&&x.reason.includes("validation failed")),"manager is alerted to unverified current state");
  assert.deepEqual([...f.files.keys()].filter(p=>p.startsWith("backups/MoonDog Full Backup -")).sort(),
    fullBefore,"retention must not remove any full backup without current-state validation");
  assert.equal(f.removed.some(p=>p.startsWith("backups/MoonDog Full Backup -")),false);
});
test("repeated large inventory runs report measured synthetic p50/p95, without real field claims",async()=>{
  const durations=[];
  for(let i=0;i<5;i++){
    const f=fixture();const start=performance.now();
    const run=await f.engine.run({force:true});assert.equal(run.failed,undefined);
    durations.push(performance.now()-start);
  }
  const sorted=durations.sort((a,b)=>a-b),p50=percentile(sorted,0.50),p95=percentile(sorted,0.95);
  assert.ok(Number.isFinite(p50)&&Number.isFinite(p95)&&p50<=p95);
  assert.ok(p95<30000,"bounded synthetic-only measurement, not a Windows performance guarantee");
  console.log("SYNTHETIC 80+ backup deep scan p50="+p50.toFixed(1)+"ms p95="+p95.toFixed(1)+"ms; no Windows field evidence");
});

test("overlapping maintenance runs coalesce and release the single-flight guard",async()=>{
  const f=fixture();
  let signalEntered,releaseRun;
  const entered=new Promise(resolve=>{signalEntered=resolve;});
  const gate=new Promise(resolve=>{releaseRun=resolve;});
  let ensureCalls=0;
  f.api.ensureFolders=async()=>{
    ensureCalls++;
    signalEntered();
    await gate;
  };
  const first=f.engine.run({force:true,reason:"synthetic concurrent maintenance"});
  const second=f.engine.run({force:true,reason:"synthetic overlapping maintenance"});
  await entered.promise;
  assert.equal(f.engine.running,true,"the first maintenance pass owns the single-flight guard");
  assert.equal(ensureCalls,1,"the overlapping pass must reuse the existing run");
  releaseRun();
  const [a,b]=await Promise.all([first,second]);
  assert.strictEqual(a,b,"overlapping callers must receive the same active result");
  assert.equal(a.failed,undefined);
  assert.equal(b.failed,undefined);
  assert.equal(ensureCalls,1,"coalesced callers must not start a second inventory");
  assert.equal(f.finished.length,1,"one shared run persists housekeeping state once");
  assert.equal(f.engine.running,false,"the single-flight guard releases after completion");
});

test("a full retention request is queued behind an active repair-only pass",async()=>{
  const f=fixture();
  let signalEntered,releaseRun,ensureCalls=0,validationCalls=0;
  const entered=new Promise(resolve=>{signalEntered=resolve;});
  const gate=new Promise(resolve=>{releaseRun=resolve;});
  const validateCurrent=f.api.validateCurrent;
  f.api.ensureFolders=async()=>{ensureCalls++;if(ensureCalls===1){signalEntered();await gate;}};
  f.api.validateCurrent=async()=>{validationCalls++;return validateCurrent();};

  const repair=f.engine.run({force:true,repairOnly:true,reason:"synthetic focused repair"});
  await entered;
  const full=f.engine.run({force:true,reason:"synthetic full retention requested"});
  assert.equal(f.engine.running,true);
  releaseRun();
  const [repairResult,fullResult]=await Promise.all([repair,full]);

  assert.equal(ensureCalls,2,"the queued full pass must start after the focused repair settles");
  assert.equal(validationCalls,1,"the follow-up performs full current-Workspace validation");
  assert.equal(f.finished.length,2,"both authorized passes persist their own completion evidence");
  assert.equal(repairResult.deep,true,"overlapping callers settle after the requested full pass");
  assert.equal(fullResult.deep,true);
  assert.equal(f.engine.running,false);
});

test("a failed retention checkpoint preserves an explicitly requested deep retry", async t => {
  t.mock.method(globalThis, "setTimeout", () => null);
  const today = "2026-10-19";
  let metadata = {
    lastDeepHousekeepingDate: today,
    issues: [{path: "backups", reason: "Retention waits for a validated full recovery backup"}]
  };
  let failedCompletion = false;
  const io = {
    list: async () => [], exists: async () => false
  };
  const api = {
    now: () => now, day: () => today, recovery: () => ({housekeeping: metadata}),
    references: () => [], ensureFolders: async () => {}, validateCurrent: async () => {},
    diagnostic: async () => {},
    finish: async next => {
      if (next.lastDeepHousekeepingAt && !failedCompletion) {
        failedCompletion = true;
        throw new Error("Synthetic backup retention completion read-back failed");
      }
      metadata = next;
    }
  };
  const engine = maintenance.create(io, api);
  engine.backupReady();
  const first = await engine.run();
  assert.equal(first.deep, true);
  assert.equal(first.failed, true);
  assert.equal(metadata.lastHousekeepingStatus, "Retry needed");

  assert.equal(metadata.deepRetryPending, true);
  const retry = await maintenance.create(io, api).run();
  assert.equal(retry.deep, true, "a failed forced retention pass must remain pending");
  assert.equal(retry.failed, undefined);
  assert.equal(metadata.lastDeepHousekeepingDate, today);
  assert.equal(metadata.deepRetryPending, false);
});

test("a validated-backup deep retry waits behind an active light housekeeping pass", async t => {
  let scheduled;
  t.mock.method(globalThis, "setTimeout", callback => { scheduled = callback; return null; });
  const day = "2026-10-19";
  const recovery = {housekeeping: {
    lastDeepHousekeepingDate: day,
    issues: [{path: "backups", reason: "Retention waits for a validated full recovery backup"}]
  }};
  let enter, release;
  const entered = new Promise(resolve => { enter = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  let ensureCalls = 0, validationCalls = 0, finishes = 0;
  const engine = maintenance.create({list: async () => [], exists: async () => false}, {
    now: () => now, day: () => day, recovery: () => recovery,
    references: () => [], ensureFolders: async () => {
      ensureCalls++;
      if (ensureCalls === 1) { enter(); await blocked; }
    },
    validateCurrent: async () => { validationCalls++; },
    finish: async value => { finishes++; recovery.housekeeping = value; },
    diagnostic: async () => {}
  });

  const lightPass = engine.run({force: true, reason: "synthetic ordinary housekeeping"});
  await entered;
  engine.backupReady();
  assert.equal(typeof scheduled, "function", "a newly validated backup schedules retention retry");
  scheduled(); // Fire while the ordinary same-Workspace pass still owns the engine.
  await new Promise(resolve => setImmediate(resolve));
  release();
  await lightPass;

  assert.equal(validationCalls, 1,
    "the explicit deep retention retry must run after the active light pass instead of being coalesced away");
  assert.equal(finishes, 2, "both the light pass and required deep retry persist completion evidence");
  assert.equal(engine.running, false);
});
