"use strict";

// #59-01: test the production SAPR workbook parser and importer, not a copy of date rules.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const freshness = require("../assets/freshness.js");
const syntheticSha256 = require("./helpers/synthetic-sha256.cjs");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
function extract(begin, end, name) {
  const start = app.indexOf(begin), stop = app.indexOf(end, start + begin.length);
  assert.ok(start >= 0 && stop > start, "Missing production " + name);
  return app.slice(start, stop);
}
const dateAdapter = extract("  function usDateToIso(", "  const CONTROLLABLES =", "SAPR date adapter");
const parser = extract("  function parsePerformanceWorkbook(", "  function prunePerformanceSnapshots(", "SAPR workbook parser");
const sameBytes = extract("  function sameByteContent(", "  function stopXlsxWorker(", "exact-byte comparator");
const importer = extract("  async function importPerformanceFile(", "  function performanceFormat(", "SAPR persistence importer");

function harness(period, includeImporter = false, { existingSnapshot = null, confirmationResponses = [], picked = true, changeBeforeWrite = false, switchDuringConfirmation = false } = {}) {
  const store = { rows: [
    ["Service Advisor Performance From " + period],
    ["Synthetic store summary"]
  ] };
  const advisor = { rows: [["Synthetic advisor detail"]] };
  const book = { SheetNames: ["Store", "Advisor"], Sheets: { Store: store, Advisor: advisor } };
  const writes = [], confirmations = [];
  const model = { root: {}, settings: {store: {code: "SYN"}}, performance: { snapshots: existingSnapshot ? { [existingSnapshot.date]: existingSnapshot } : {}, updatedAt: "" } };
  let durable = structuredClone(model.performance);
  let readCount=0;
  const ctx = vm.createContext({
    freshness,
    XLSX: { read: () => book },
    text: value => String(value ?? ""),
    performanceRows: sheet => sheet.rows,
    performanceDays: () => ({ completed: 5, total: 24 }),
    performanceDetailCode: () => "SYN",
    performanceMetrics: () => ({ totalGross: 900, cpRO: 5, cpHours: 10 }),
    validateAdvisorPerformance: () => {},
    parseControllableBenchmarks: () => ({ store: {}, advisors: {} }),
    validAdvisorIdentity: (code, name) => /^\d+$/.test(code) && Boolean(name),
    ADVISOR_NAMES: { SYN: "Synthetic Advisor" },
    CONTROLLABLES: new Array(7),
    now: () => "2026-11-01T13:00:00.000Z",
    model,
    ui: { performanceSourceSelect: { value: "synthetic-sapr.xlsx" } },
    sha256: syntheticSha256,
    window: { confirm: message => { confirmations.push(message); if(switchDuringConfirmation)model.root={}; return confirmationResponses.length ? confirmationResponses.shift() : true; } },
    sourceLocations: new Map(),
    status: () => {},
    stamp: () => "synthetic",
    writeJson: async (path, value, _restoreId, opts={}) => { await opts.beforeTargetWrite?.(); if(path[0]==="backups"){writes.push("backup");return;} writes.push("write"); durable = structuredClone(value); },
    readJson: async () => { writes.push("read"); return structuredClone(durable); },
    addHistory: async () => { writes.push("history"); },
    sourceFileHandle: async () => {
      if(picked)throw new Error("Unexpected source handle access");
      return {getFile:async()=>({arrayBuffer:async()=>new Uint8Array([changeBeforeWrite&&++readCount>2?7:0]).buffer})};
    },
    PERFORMANCE_PATH: ["data", "performance.json"],
    structuredClone,
    prunePerformanceSnapshots: snapshots => snapshots,
    renderPerformance: () => {},
    dailyPickedSources: new Set(picked?["synthetic-sapr.xlsx"]:[])
  });
  vm.runInContext(dateAdapter + "\n" + sameBytes + "\n" + parser +
    (includeImporter ? "\n" + importer : "") +
    "\nthis.sapRParser = parsePerformanceWorkbook;" +
    (includeImporter ? "\nthis.sapRImporter = importPerformanceFile;" : ""), ctx);
  return { ctx, model, writes, confirmations, parse: () => ctx.sapRParser(new ArrayBuffer(1), "synthetic-sapr.xlsx") };
}

test("production SAPR parser retains exact valid month-to-date and leap-day scope", () => {
  for (const [period, start, end] of [
    ["10/01/2026 to 10/21/2026", "2026-10-01", "2026-10-21"],
    ["02/01/2028 to 02/29/2028", "2028-02-01", "2028-02-29"],
    ["02/28/2026 to 02/28/2026", "2026-02-28", "2026-02-28"]
  ]) {
    const result = harness(period).parse();
    assert.equal(result.periodStart, start, period);
    assert.equal(result.periodEnd, end, period);
    assert.equal(result.date, end, period);
    assert.equal(result.saprDaysCompleted, 5, period);
  }
});

test("production SAPR parser fails closed on impossible, reversed and cross-month report scope", () => {
  for (const period of [
    "02/01/2026 to 02/29/2026",
    "04/01/2026 to 04/31/2026",
    "13/01/2026 to 13/02/2026",
    "10/25/2026 to 10/01/2026",
    "09/30/2026 to 10/01/2026",
    "01/00/2026 to 01/01/2026"
  ]) {
    assert.throws(() => harness(period).parse(), /valid, ordered month-to-date dates/, period);
  }
});

test("invalid production SAPR scope aborts import before any durable write or history mutation", async () => {
  const { ctx, model, writes } = harness("02/01/2026 to 02/30/2026", true);
  await assert.rejects(
    ctx.sapRImporter("synthetic-sapr.xlsx", false, new ArrayBuffer(1)),
    /reporting period must have valid, ordered month-to-date dates/
  );
  assert.deepEqual(writes, [], "invalid source must not reach durable persistence");
  assert.deepEqual(model.performance.snapshots, {}, "invalid source must not enter runtime authority");
  assert.equal(model.performance.updatedAt, "");
});

test("same-date SAPR replacement needs explicit authorization and preserves the existing snapshot when declined",async()=>{
  const existing={date:"2026-10-21",periodStart:"2026-10-01",periodEnd:"2026-10-21",sourceFile:"prior-synthetic-sapr.xlsx",store:{totalGross:700},advisors:{"SYN-01":{totalGross:700}}};
  const f=harness("10/01/2026 to 10/21/2026",true,{existingSnapshot:existing,confirmationResponses:[true,false]});
  await assert.rejects(f.ctx.sapRImporter("synthetic-sapr.xlsx",false,new ArrayBuffer(1)),/existing same-day SAPR snapshot was retained/i);
  assert.equal(f.confirmations.length,2,"source identity confirmation does not imply replacement authorization");
  assert.match(f.confirmations[1],/already exists.*replace/i);
  assert.strictEqual(f.model.performance.snapshots[existing.date],existing);
  assert.deepEqual(f.writes,[],"declined replacement must not alter durable state or history");
});

test("explicitly approved SAPR replacement preserves the existing same-date update workflow",async()=>{
  const existing={date:"2026-10-21",periodStart:"2026-10-01",periodEnd:"2026-10-21",sourceFile:"prior-synthetic-sapr.xlsx",store:{totalGross:700},advisors:{"SYN-01":{totalGross:700}}};
  const f=harness("10/01/2026 to 10/21/2026",true,{existingSnapshot:existing,confirmationResponses:[true,true]});
  await f.ctx.sapRImporter("synthetic-sapr.xlsx",false,new ArrayBuffer(1));
  assert.equal(f.confirmations.length,2);
  assert.match(f.confirmations[1],/already exists.*replace/i);
  assert.equal(f.model.performance.snapshots[existing.date].sourceFile,"synthetic-sapr.xlsx");
  assert.deepEqual(f.writes,["backup","write","read","history"]);
});


test("an equivalent SAPR reimport does not ask to replace or rewrite durable metrics",async()=>{
 const period="10/01/2026 to 10/21/2026";
 const existing=harness(period).parse();
 existing.sourceFile="older-copy.xlsx";existing.importedAt="2026-11-01T12:00:00Z";
 existing.sourceStoreConfidence="configured-destination-only";
 existing.sourceSha256=await syntheticSha256(new Uint8Array([1]));
 const f=harness(period,true,{existingSnapshot:existing,confirmationResponses:[true]});
 await f.ctx.sapRImporter("synthetic-sapr.xlsx",false,new ArrayBuffer(1));
 assert.equal(f.confirmations.length,1,"only the existing source review is needed");
 assert.strictEqual(f.model.performance.snapshots[existing.date],existing);
 assert.deepEqual(f.writes,["read","history"]);
});


test("SAPR byte changes after verification cannot reach the durable target",async()=>{
 const f=harness("10/01/2026 to 10/21/2026",true,{picked:false,changeBeforeWrite:true});
 await assert.rejects(f.ctx.sapRImporter("synthetic-sapr.xlsx",false,new Uint8Array([0])),/source changed during import/);
 assert.deepEqual(f.writes,[]);
 assert.deepEqual(f.model.performance.snapshots,{});
});

test("switching Workspace in SAPR confirmation cannot write to either store",async()=>{
 const f=harness("10/01/2026 to 10/21/2026",true,{switchDuringConfirmation:true});
 await assert.rejects(f.ctx.sapRImporter("synthetic-sapr.xlsx",false,new Uint8Array([0])),/Workspace changed during SAPR import/);
 assert.deepEqual(f.writes,[]);
 assert.deepEqual(f.model.performance.snapshots,{});
});

test("source review shows exact dates and identifies first-seen advisors for this store", async () => {
  const f=harness("10/01/2026 to 10/21/2026",true,{confirmationResponses:[false]});
  f.ctx.parsePerformanceWorkbook=()=>({periodStart:"2026-10-01",periodEnd:"2026-10-21",advisors:{"101":{name:"Synthetic First"},"102":{name:"Synthetic Existing"}}});
  f.model.settings.advisors={"102":{name:"Synthetic Existing"}};
  await assert.rejects(f.ctx.sapRImporter("synthetic-sapr.xlsx",false,new ArrayBuffer(1)),/source retained/);
  assert.match(f.confirmations[0],/2026-10-01 through 2026-10-21/);
  assert.match(f.confirmations[0],/Synthetic First \(101\)/);
  assert.doesNotMatch(f.confirmations[0],/Synthetic Existing/);
  assert.deepEqual(f.writes,[]);
});
