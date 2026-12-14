"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const syntheticSha256 = require("./helpers/synthetic-sha256.cjs");

const app = readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const byteCheckStart = app.indexOf("  function sameByteContent(");
const byteCheckEnd = app.indexOf("\n  function stopXlsxWorker(", byteCheckStart);
const comparatorStart = app.indexOf("  function comparableManagerSnapshot(");
const comparatorEnd = app.indexOf("  function managerConflictObservationDate(", comparatorStart);
const supplementalComparatorStart = app.indexOf("  function comparableSupplementalSnapshot(");
const supplementalComparatorEnd = app.indexOf("\n  function pruneSupplementalSnapshots(", supplementalComparatorStart);
const importerStart = app.indexOf("  async function importSupplementalSource(");
const importerEnd = app.indexOf("  async function processClassifiedCandidate(", importerStart);
assert.ok(byteCheckStart >= 0 && byteCheckEnd > byteCheckStart, "production byte comparator exists");
assert.ok(comparatorStart >= 0 && comparatorEnd > comparatorStart, "production snapshot comparator exists");
assert.ok(supplementalComparatorStart >= 0 && supplementalComparatorEnd > supplementalComparatorStart, "production supplemental comparator exists");
assert.ok(importerStart >= 0 && importerEnd > importerStart, "production supplemental importer exists");

const comparator = app.slice(comparatorStart, comparatorEnd);
const byteCheck = app.slice(byteCheckStart, byteCheckEnd);
const supplementalComparator = app.slice(supplementalComparatorStart, supplementalComparatorEnd);
const importer = app.slice(importerStart, importerEnd);

function fixture({ location = "inbox", confirmReplacement = false, failWrite = false, replaceBeforeWrite = false,
  equivalent = false, workspaceChangeDuringHash = false } = {}) {
  const previous = {
    family: "synthetic-reference",
    coverageDate: "2026-11-04",
    variant: "store-summary",
    sourceFile: "synthetic-original.xlsx",
    importedAt: "2026-11-04T16:00:00.000Z",
    sourceSha256: "b".repeat(64),
    metrics: { count: 4, total: 250 },
  };
  const incoming = {
    ...structuredClone(previous),
    sourceFile: "synthetic-conflicting.xlsx",
    importedAt: "2026-11-05T16:00:00.000Z",
    metrics: equivalent ? { count: 4, total: 250 } : { count: 5, total: 310 },
  };
  delete incoming.sourceSha256;
  const model = {
    settings: { store: { code: "SYN-9001", name: "Synthetic Store" } },
    operationalMetrics: {
      supplementalReports: { snapshots: { "synthetic-reference|2026-11-04|store-summary": previous } },
      updatedAt: "before-import",
    },
  };
  const before = structuredClone(model.operationalMetrics);
  const events = [];
  const history = [];
  let sourceReads = 0;
  const prompts = [];
  let durable = structuredClone(model.operationalMetrics);
  const context = {
    model,
    structuredClone,
    window: { confirm: message => { prompts.push(message); return confirmReplacement; } },
    sourceLocations: new Map(),
    sourceFileHandle: async () => ({
      getFile: async () => ({ lastModified: Date.parse("2026-11-05T16:00:00.000Z"), arrayBuffer: async () => vm.runInNewContext(replaceBeforeWrite && ++sourceReads > 1 ? "new Uint8Array([4,5,6]).buffer" : "new Uint8Array([1,2,3]).buffer") }),
    }),
    parseSupplementalWorkbook: () => structuredClone(incoming),
    supplementalSnapshotKey: snapshot => [snapshot.family, snapshot.coverageDate, snapshot.variant].join("|"),
    pruneSupplementalSnapshots: snapshots => snapshots,
    OPERATIONAL_METRICS_PATH: ["data", "operational-metrics.json"],
    now: () => "2026-11-05T17:00:00.000Z",
    sha256: async bytes => {
      if (workspaceChangeDuringHash) model.root = "/synthetic/replaced-workspace";
      return syntheticSha256(bytes);
    },
    writeJson: async (_path, value, _restoreId, writeOptions = {}) => { await writeOptions.beforeTargetWrite?.(); events.push("write"); if (failWrite) throw Error("synthetic durable write failure"); durable = structuredClone(value); },
    readJson: async () => { events.push("readback"); return structuredClone(durable); },
    addHistory: async (type, _summary, details) => { events.push(type); history.push({ type, details }); },
    removeSourceEntryWithByteGuard: async () => { events.push("delete-source"); },
    ui: {},
  };
  vm.runInNewContext(byteCheck + "\n" + comparator + "\n" + supplementalComparator + "\n" + importer + "\nthis.runImport = importSupplementalSource;", context);
  return {
    model,
    before,
    events,
    history,
    prompts,
    incoming,
    run: ({ allowInteractiveReplacement = false, deleteAfterSuccess = true } = {}) => context.runImport(
      { name: incoming.sourceFile, location }, "supplemental-workbook", new Uint8Array([1, 2, 3]), deleteAfterSuccess, null, allowInteractiveReplacement
    ),
  };
}

test("different supplemental report for the same scope preserves the saved snapshot for review", async () => {
  const local = fixture();
  await assert.rejects(local.run(), /conflicting supplemental report.*saved snapshot was retained/i);
  assert.deepEqual(local.model.operationalMetrics, local.before, "conflicting reports must not replace durable or live metrics");
  assert.deepEqual(local.events, [], "conflict detection must happen before persistence, success history, or source cleanup");
});

test("a selected supplemental conflict needs confirmation before replacement", async () => {
  const local = fixture({ location: "picked", confirmReplacement: false });
  await assert.rejects(local.run({ allowInteractiveReplacement: true }), /replacement canceled.*saved snapshot.*original report/i);
  assert.deepEqual(local.model.operationalMetrics, local.before);
  assert.deepEqual(local.events, []);
  assert.match(local.prompts[0], /conflicting supplemental report/i);
});

test("confirmed supplemental replacement verifies durable read-back before source cleanup", async () => {
  const local = fixture({ location: "picked", confirmReplacement: true });
  const expectedSourceSha256 = await syntheticSha256(new Uint8Array([1, 2, 3]));
  await local.run({ allowInteractiveReplacement: true });
  const saved = local.model.operationalMetrics.supplementalReports.snapshots["synthetic-reference|2026-11-04|store-summary"];
  assert.equal(saved.metrics.total, 310);
  assert.equal(saved.sourceFile, "synthetic-conflicting.xlsx");
  assert.equal(saved.sourceSha256, expectedSourceSha256);
  assert.equal(local.history[0].details.sourceSha256, expectedSourceSha256);
  assert.deepEqual(local.events, ["write", "readback", "supplemental-report-import", "delete-source"]);
});

test("equivalent supplemental bytes with changed source digest remain a duplicate", async () => {
  const local = fixture({ equivalent: true });
  const expectedSourceSha256 = await syntheticSha256(new Uint8Array([1, 2, 3]));
  await local.run({ deleteAfterSuccess: false });
  assert.deepEqual(local.model.operationalMetrics, local.before);
  assert.deepEqual(local.events, ["readback", "supplemental-report-duplicate"]);
  assert.equal(local.history[0].details.sourceSha256, expectedSourceSha256);
});

test("supplemental source hashing stops when Workspace authority changes", async () => {
  const local = fixture({ location: "picked", confirmReplacement: true, workspaceChangeDuringHash: true });
  await assert.rejects(local.run({ allowInteractiveReplacement: true, deleteAfterSuccess: false }),
    /Workspace changed during supplemental report import/);
  assert.deepEqual(local.model.operationalMetrics, local.before);
  assert.deepEqual(local.events, []);
  assert.deepEqual(local.history, []);
});

test("failed supplemental durable write restores every in-memory metric field", async () => {
  const local = fixture({ location: "picked", confirmReplacement: true, failWrite: true });

  await assert.rejects(local.run({ allowInteractiveReplacement: true }), /synthetic durable write failure/);

  assert.deepEqual(local.model.operationalMetrics, local.before,
    "failed persistence must restore updatedAt as well as the prior snapshot");
  assert.deepEqual(local.events, ["write"], "failed persistence cannot create success history or delete its source");
});

test("same-size supplemental replacement at the durable boundary is retained without saving", async () => {
  const local = fixture({ location: "picked", confirmReplacement: true, replaceBeforeWrite: true });
  await assert.rejects(local.run({allowInteractiveReplacement: true}), /source changed before durable write/);
  assert.deepEqual(local.model.operationalMetrics, local.before);
  assert.deepEqual(local.events, [], "no save, success history or cleanup");
});
