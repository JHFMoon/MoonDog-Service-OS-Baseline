"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const syntheticSha256 = require("./helpers/synthetic-sha256.cjs");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const byteCheckStart = app.indexOf("  function sameByteContent(");
const byteCheckEnd = app.indexOf("\n  function stopXlsxWorker(", byteCheckStart);
const comparatorStart = app.indexOf("  function comparableManagerSnapshot(");
const comparatorEnd = app.indexOf("\n  function managerConflictObservationDate(", comparatorStart);
const start = app.indexOf("  function supplementalSnapshotKey(");
const end = app.indexOf("  async function processClassifiedCandidate(", start);
assert.ok(byteCheckStart >= 0 && byteCheckEnd > byteCheckStart, "production source byte comparator exists");
assert.ok(comparatorStart >= 0 && comparatorEnd > comparatorStart, "supplemental production comparator exists");
assert.ok(start >= 0 && end > start, "supplemental production import boundary exists");
const comparator = app.slice(comparatorStart, comparatorEnd);
const byteCheck = app.slice(byteCheckStart, byteCheckEnd);
const supplementalImport = app.slice(start, end);

function snapshot(count, overrides = {}) {
  return {
    family: "parts-quality-alert",
    asOfDate: "2026-12-01",
    variant: "default",
    sourceFile: "synthetic-source.xlsx",
    sourceStoreConfidence: "configured-destination-only",
    importedAt: "2026-12-01T10:00:00.000Z",
    sourceModifiedAt: "2026-12-01T09:00:00.000Z",
    validation: { parser: "synthetic-v1" },
    syntheticData: { alertCount: count },
    ...overrides,
  };
}

function fixture(existing, next, confirmed = false, switchWorkspaceDuringPrepare = false, replaceSourceDuringPrepare = false) {
  const key = "parts-quality-alert|2026-12-01|default";
  const operationalMetrics = {
    updatedAt: "2026-12-01T10:00:00.000Z",
    supplementalReports: { snapshots: { [key]: structuredClone(existing) } },
  };
  const replacementMetrics = {
    updatedAt: "2026-12-02T10:00:00.000Z",
    supplementalReports: { snapshots: {} },
  };
  let durable = structuredClone(operationalMetrics);
  let writeCount = 0;
  let deleteCount = 0;
  let confirmationCount = 0;
  let sourceBytes = new Uint8Array([1]);
  const history = [];
  const ctx = {
    model: { root: "/synthetic/store-a", operationalMetrics },
    structuredClone,
    slug: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    OPERATIONAL_METRICS_PATH: "data/operational-metrics.json",
    sourceLocations: new Map(),
    now: () => "2026-12-02T10:00:00.000Z",
    sha256: syntheticSha256,
    prepareXlsxWorkbook: async () => {
      if (switchWorkspaceDuringPrepare) {
        ctx.model.root = "/synthetic/store-b";
        ctx.model.operationalMetrics = replacementMetrics;
      }
      if (replaceSourceDuringPrepare) sourceBytes = new Uint8Array([2]);
    },
    parseSupplementalWorkbook: () => structuredClone(next),
    sourceFileHandle: async () => ({ getFile: async () => ({
      lastModified: 1796200000000,
      arrayBuffer: async () => vm.runInNewContext(`new Uint8Array(${JSON.stringify(Array.from(sourceBytes))}).buffer`),
    }) }),
    writeJson: async (_path, value, _restoreId, writeOptions = {}) => { await writeOptions.beforeTargetWrite?.(); writeCount += 1; durable = structuredClone(value); },
    readJson: async () => structuredClone(durable),
    addHistory: async (type, summary, detail) => history.push({ type, summary, detail }),
    removeSourceEntryWithByteGuard: async () => { deleteCount += 1; },
    window: { confirm: () => { confirmationCount += 1; return confirmed; } },
  };
  vm.runInNewContext(byteCheck + "\n" + comparator + "\n" + supplementalImport, ctx);
  return {
    import: (location = "inbox", deleteAfterSuccess = true, allowInteractiveReplacement = false) => ctx.importSupplementalSource(
      { name: "synthetic-parts-alert.xlsx", location },
      "supplemental-workbook",
      new Uint8Array([1]),
      deleteAfterSuccess,
      null,
      allowInteractiveReplacement,
    ),
    metrics: () => ctx.model.operationalMetrics,
    originalMetrics: () => operationalMetrics,
    replacementMetrics: () => replacementMetrics,
    durable: () => durable,
    history,
    counts: () => ({ writeCount, deleteCount, confirmationCount }),
  };
}

test("conflicting same-period supplemental inbox import is refused without replacing saved data", async () => {
  const old = snapshot(2, { sourceFile: "synthetic-old.xlsx" });
  const next = snapshot(3, { sourceFile: "synthetic-new.xlsx" });
  const f = fixture(old, next, true);
  const before = JSON.stringify(f.metrics());

  await assert.rejects(f.import("inbox", true), /conflicting supplemental report.*saved snapshot was retained/i);

  assert.equal(JSON.stringify(f.metrics()), before);
  assert.equal(JSON.stringify(f.durable()), before);
  assert.deepEqual(f.counts(), { writeCount: 0, deleteCount: 0, confirmationCount: 0 });
});

test("workspace switch during supplemental parsing cannot import the old store report into the new store", async () => {
  const f = fixture(null, snapshot(3), false, true);
  const originalBefore = JSON.stringify(f.originalMetrics());
  const before = JSON.stringify(f.replacementMetrics());
  const durableBefore = JSON.stringify(f.durable());

  await assert.rejects(f.import("picked", true, true), /Workspace changed during supplemental report import/i);

  assert.equal(JSON.stringify(f.metrics()), before, "new store data must remain untouched");
  assert.equal(JSON.stringify(f.originalMetrics()), originalBefore, "disconnected source store state must remain untouched");
  assert.equal(JSON.stringify(f.durable()), durableBefore, "neither store may be written after the authority changes");
  assert.deepEqual(f.counts(), { writeCount: 0, deleteCount: 0, confirmationCount: 0 });
  assert.deepEqual(f.history, []);
});

test("source replacement during workbook preparation is rejected before saving or cleanup", async () => {
  const f = fixture(null, snapshot(3), false, false, true);
  const before = JSON.stringify(f.metrics());
  const durableBefore = JSON.stringify(f.durable());

  await assert.rejects(f.import("picked", true, true), /supplemental source changed after parsing/i);

  assert.equal(JSON.stringify(f.metrics()), before, "a replaced source must not create a stale snapshot");
  assert.equal(JSON.stringify(f.durable()), durableBefore, "durable metrics must remain unchanged");
  assert.deepEqual(f.counts(), { writeCount: 0, deleteCount: 0, confirmationCount: 0 });
  assert.deepEqual(f.history, [], "no import history may be written for an unverified source");
});

test("equivalent supplemental reimport verifies durable data without rewriting it", async () => {
  const old = snapshot(2, { sourceFile: "synthetic-old.xlsx" });
  const duplicate = snapshot(2, {
    sourceFile: "synthetic-renamed.xlsx",
    importedAt: "2026-12-02T10:00:00.000Z",
    sourceModifiedAt: "2026-12-02T09:00:00.000Z",
    validation: { parser: "synthetic-v2" },
  });
  const f = fixture(old, duplicate);
  const before = JSON.stringify(f.metrics());

  await f.import("inbox", true);

  assert.equal(JSON.stringify(f.metrics()), before);
  assert.deepEqual(f.counts(), { writeCount: 0, deleteCount: 1, confirmationCount: 0 });
  assert.equal(f.history[0]?.type, "supplemental-report-duplicate");
});

test("picked supplemental conflict requires confirmation before replacement", async () => {
  const old = snapshot(2, { sourceFile: "synthetic-old.xlsx" });
  const next = snapshot(3, { sourceFile: "synthetic-new.xlsx" });
  const canceled = fixture(old, next, false);
  const before = JSON.stringify(canceled.metrics());

  await assert.rejects(canceled.import("picked", false, true), /replacement canceled/i);
  assert.equal(JSON.stringify(canceled.metrics()), before);
  assert.deepEqual(canceled.counts(), { writeCount: 0, deleteCount: 0, confirmationCount: 1 });

  const accepted = fixture(old, next, true);
  await accepted.import("picked", false, true);
  const key = "parts-quality-alert|2026-12-01|default";
  assert.equal(accepted.metrics().supplementalReports.snapshots[key].syntheticData.alertCount, 3);
  assert.deepEqual(accepted.counts(), { writeCount: 1, deleteCount: 0, confirmationCount: 1 });
  assert.match(accepted.history[0]?.summary || "", /^Replaced /);
});
