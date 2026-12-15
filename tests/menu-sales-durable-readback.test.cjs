"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const syntheticSha256 = require("./helpers/synthetic-sha256.cjs");
const withoutSourceSha256 = value => {
  const copy = structuredClone(value);
  delete copy.sourceSha256;
  return copy;
};

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const comparisonStart = app.indexOf("  function comparableManagerSnapshot(");
const comparisonEnd = app.indexOf("  function managerConflictObservationDate(", comparisonStart);
assert.ok(comparisonStart >= 0 && comparisonEnd > comparisonStart, "Shared report comparator exists");
const comparator = app.slice(comparisonStart, comparisonEnd);
const start = app.indexOf("  async function importMenuSalesFile(");
const end = app.indexOf("  const CSI_ADVISOR_CODES =", start);
assert.ok(start >= 0 && end > start, "Actual Menu Sales importer section changed; review test");
const importer = app.slice(start, end);

function fixture(mode = "verified") {
  const snapshot = {
    releaseWeek: "2026-10-19", periodStart: "2026-10-01", periodEnd: "2026-10-18",
    store: { roCount: 10 }, advisors: { "9001": { roCount: 10 } },
    validation: { parser: "synthetic-only" }, importedAt: "synthetic-current-import",
    sourceStoreConfidence: "configured-destination-only"
  };
  const priorSnapshot = { ...structuredClone(snapshot), importedAt: "synthetic-prior-import" };
  const old = { menu: { snapshots: { "2026-10-19": priorSnapshot } }, updatedAt: "prior-time" };
  const model = { root: {}, operationalMetrics: structuredClone(old) };
  const events = [];
  const history = [];
  let persisted = null;
  const sourceBytes = new Uint8Array([1, 2, 3, 4]);
  let currentSourceBytes = sourceBytes.slice();
  const sourceHandle = { getFile: async () => {
    if (mode === "stale-root") model.root = {};
    return { arrayBuffer: async () => currentSourceBytes.slice().buffer, lastModified: ["verified-source-timestamp","parse-failed"].includes(mode) ? Date.parse("2026-10-20T09:00:00Z") : undefined };
  } };
  const sameByteContent = (left, right) => left?.byteLength === right?.byteLength &&
    new Uint8Array(left).every((byte, index) => byte === new Uint8Array(right)[index]);
  const ctx = {
    model, structuredClone,
    OPERATIONAL_METRICS_PATH: ["data", "operational-metrics.json"],
    sourceFileHandle: async () => sourceHandle,
    sameByteContent,
    sha256: async bytes => {
      if (mode === "workspace-change-during-hash") model.root = {};
      return syntheticSha256(bytes);
    },
    parseMenuSalesWorkbook: () => {
      if (mode === "parse-failed") throw new Error("synthetic Menu Sales validation failure");
      return structuredClone(snapshot);
    },
    pruneDatedSnapshots: value => value,
    now: () => "2026-10-21T12:00:00Z",
    writeJson: async (file, value, _restoreId, writeOptions = {}) => {
      events.push("write");
      if (mode === "publication-order") assert.deepEqual(model.operationalMetrics, old);
      if (mode === "write-denied") throw new Error("synthetic write denied");
      if (mode === "replacement-before-write") currentSourceBytes = new Uint8Array([9, 8, 7, 6]);
      if (typeof writeOptions.beforeTargetWrite === "function") await writeOptions.beforeTargetWrite();
      persisted = structuredClone(value);
    },
    readJson: async () => {
      events.push("readback");
      if (mode === "replacement-before-cleanup") currentSourceBytes = new Uint8Array([9, 8, 7, 6]);
      if (mode === "read-denied") throw new Error("synthetic read denied");
      if (mode === "stale") return structuredClone(old);
      if (mode === "mismatched") {
        const incorrect = structuredClone(persisted);
        incorrect.menu.snapshots["2026-10-19"].store.roCount = 999;
        return incorrect;
      }
      return structuredClone(persisted);
    },
    addHistory: async (type, message, details) => { history.push({ type, message, details }); events.push("history"); },
    removeSourceEntry: async () => { events.push("delete-source"); },
    removeSourceEntryWithByteGuard: async (name, expectedBytes) => {
      if (!sameByteContent(currentSourceBytes, expectedBytes))
        throw new Error(`${name} changed while it was being checked and was left in place.`);
      events.push("delete-source");
    },
    renderOverviewIntelligence: () => { events.push("render"); }
  };
  vm.runInNewContext(comparator + "\n" + importer, ctx);
  return { run: () => ctx.importMenuSalesFile("synthetic-menu-sales.xlsx", true), model, old, snapshot, events, history, sourceBytes, saved: () => persisted };
}

test("Menu parser upgrades do not make an identical previously saved report conflict",async()=>{
  const f=fixture();
  f.model.operationalMetrics.menu.snapshots["2026-10-19"].validation.parser="menu-sales-v2-store-identity";
  f.snapshot.validation.parser="menu-sales-v3-local-layout-store-identity";
  await f.run();
  assert.equal(f.saved().menu.snapshots["2026-10-19"].validation.parser,"menu-sales-v3-local-layout-store-identity");
  assert.deepEqual(withoutSourceSha256(f.model.operationalMetrics.menu.snapshots["2026-10-19"]),f.snapshot);
  assert.deepEqual(f.events,["write","readback","history","delete-source","history","render"]);
});
test("actual Menu Sales importer deletes source only after exact durable read-back", async () => {
  const f = fixture();
  await f.run();
  assert.deepEqual(withoutSourceSha256(f.saved().menu.snapshots["2026-10-19"]), f.snapshot);
  assert.deepEqual(withoutSourceSha256(f.model.operationalMetrics.menu.snapshots["2026-10-19"]), f.snapshot);
  assert.deepEqual(f.events, ["write", "readback", "history", "delete-source", "history", "render"]);
});

test("actual Menu Sales importer stores the exact source digest in the snapshot and history", async () => {
  const f = fixture();
  const expected = await syntheticSha256(f.sourceBytes);
  await f.run();
  assert.equal(f.saved().menu.snapshots["2026-10-19"].sourceSha256, expected);
  assert.equal(f.history[0].details.sourceSha256, expected);
});

test("failed Menu Sales validation retains exact source lineage without publishing metrics",async()=>{
  const f=fixture("parse-failed");
  const expected=await syntheticSha256(f.sourceBytes);
  await assert.rejects(f.run(),/synthetic Menu Sales validation failure/);
  assert.deepEqual(f.model.operationalMetrics,f.old,"failed validation must preserve the prior metric snapshot");
  assert.deepEqual(f.events,["history"],"only a source-lineage failure event is written");
  assert.equal(f.history.length,1);
  assert.equal(f.history[0].type,"menu-sales-import-failed");
  assert.deepEqual(JSON.parse(JSON.stringify(f.history[0].details)),{
    fileName:"synthetic-menu-sales.xlsx",
    sourceModifiedAt:"2026-10-20T09:00:00.000Z",
    sourceSha256:expected,
    periodStart:null,
    periodEnd:null,
    releaseWeek:null,
    errorName:"Error"
  });
});

for (const [mode, message] of [
  ["stale", /snapshot could not be verified/],
  ["mismatched", /snapshot could not be verified/],
  ["write-denied", /synthetic write denied/],
  ["read-denied", /synthetic read denied/]
]) {
  test("actual Menu Sales importer fails closed for " + mode + " persistence", async () => {
    const f = fixture(mode);
    await assert.rejects(f.run(), message);
    assert.deepEqual(f.model.operationalMetrics, f.old, "In-memory state must be restored after failure");
    assert.ok(!f.events.includes("history"), "No false success audit");
    assert.ok(!f.events.includes("delete-source"), "Unverified source retained");
    assert.ok(!f.events.includes("render"), "No unverified display refresh");
  });
}

test("Menu Sales does not expose unverified values during the durable write", async () => {
  const f = fixture("publication-order");
  await f.run();
  assert.deepEqual(withoutSourceSha256(f.model.operationalMetrics.menu.snapshots["2026-10-19"]), f.snapshot);
});

test("Menu Sales refuses a changed root before writing or deleting the original", async () => {
  const f = fixture("stale-root");
  await assert.rejects(f.run(), /changed during Menu Sales preparation/);
  assert.deepEqual(f.model.operationalMetrics, f.old);
  assert.deepEqual(f.events, []);
});

test("Menu Sales fails closed when Workspace authority changes during source hashing", async () => {
  const f = fixture("workspace-change-during-hash");
  await assert.rejects(f.run(), /Workspace source data changed during Menu Sales preparation/);
  assert.deepEqual(f.model.operationalMetrics, f.old);
  assert.deepEqual(f.events, []);
});

test("Menu Sales revalidates source bytes immediately before the durable target write", async () => {
  const f = fixture("replacement-before-write");
  await assert.rejects(f.run(), /Menu Sales source changed before durable write; no durable update occurred and the source was retained/);
  assert.deepEqual(f.model.operationalMetrics, f.old);
  assert.deepEqual(f.events, ["write"]);
});

test("Menu Sales cleanup retains a replacement that appears after durable read-back", async () => {
  const f = fixture("replacement-before-cleanup");
  await assert.rejects(f.run(), /synthetic-menu-sales\.xlsx changed while it was being checked and was left in place/);
  assert.deepEqual(withoutSourceSha256(f.model.operationalMetrics.menu.snapshots["2026-10-19"]), f.snapshot);
  assert.ok(!f.events.includes("delete-source"));
  assert.deepEqual(f.events, ["write", "readback", "history"]);
});

test("Menu Sales persistence safety change stays localized and syntax-valid", () => {
  new vm.Script(app);
  const verified = importer.indexOf("JSON.stringify(check) !== JSON.stringify(candidate)");
  const published = importer.indexOf("model.operationalMetrics = candidate");
  assert.ok(verified >= 0 && published > verified);
});

test("Menu Sales persists the file timestamp without changing the verified report period",async()=>{
  const f=fixture("verified-source-timestamp");
  await f.run();
  const saved=f.saved().menu.snapshots["2026-10-19"];
  assert.equal(saved.sourceModifiedAt,"2026-10-20T09:00:00.000Z");
  assert.equal(saved.periodEnd,"2026-10-18");
});
