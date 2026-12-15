"use strict";

// #59-04 conflict checks and #59-01 source-lineage coverage for Efficiency and
// Media ASR. All report values and labels are synthetic fixtures.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const freshness = require("../assets/freshness.js");
const syntheticSha256 = require("./helpers/synthetic-sha256.cjs");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const syntheticManagerSourceBytes = Uint8Array.from([0x4d, 0x44, 0x53, 0x02, 0x11]);
function renderedText(node) { return [node.textContent, ...(node.children || []).map(renderedText)].filter(Boolean).join(" "); }
const start = app.indexOf("  function comparableManagerSnapshot(");
const end = app.indexOf("  async function classifyImportFile(", start);
assert.ok(start >= 0 && end > start, "Production manager snapshot comparison and import path must be present");
const managerImport = app.slice(start, end);
const mediaScopeStart = app.indexOf("  function mediaScope(");
const mediaScopeEnd = app.indexOf("  function mediaTechReports(", mediaScopeStart);
const trendSourcesStart = app.indexOf("const TREND_SOURCES=");
const lineBreak = String.fromCharCode(10);
const trendSourcesEnd = app.indexOf(lineBreak, trendSourcesStart);
const trendObservationStart = app.indexOf("  function sourceTrendObservations(");
const trendMeasuresStart = app.indexOf("  function trendMeasures(", trendObservationStart);
const trendPointsStart = app.indexOf("  function trendPoints(", trendMeasuresStart);
const trendAvailableEnd = app.indexOf("  function availableTrendMeasures(", trendPointsStart);
assert.ok([mediaScopeStart, mediaScopeEnd, trendSourcesStart, trendSourcesEnd, trendObservationStart, trendMeasuresStart, trendPointsStart, trendAvailableEnd].every(index => index >= 0),
  "production Media ASR Performance lineage selectors are present");
const mediaScopeProductionSource = app.slice(mediaScopeStart, mediaScopeEnd);
const sourceFreshnessStart = app.indexOf("  function sourceFreshness(");
const sourceFreshnessEnd = app.indexOf("  function metricDependencyEvidence(", sourceFreshnessStart);
assert.ok(sourceFreshnessStart >= 0 && sourceFreshnessEnd > sourceFreshnessStart,
  "canonical production source-confidence adapter exists for Performance history");
const sourceFreshnessProduction = app.slice(sourceFreshnessStart, sourceFreshnessEnd);
const coverageStart = app.indexOf("  function validCoverageDate(");
const coverageEnd = app.indexOf("  function dailyEvidenceDate(", coverageStart);
assert.ok(coverageStart >= 0 && coverageEnd > coverageStart, "production report coverage validation exists");
const coverageProduction = app.slice(coverageStart, coverageEnd);
const trendSourcesProductionDeclaration = app.slice(trendSourcesStart, trendSourcesEnd);
const mediaAsrPerformanceLineageSource = app.slice(trendObservationStart, trendMeasuresStart) + lineBreak +
  app.slice(trendPointsStart, trendAvailableEnd);

const saved = {
  period: "2026-10",
  periodStart: "2026-10-01",
  periodEnd: "2026-10-21",
  sourceFile: "synthetic-efficiency.xlsx",
  importedAt: "2026-10-21T18:00:00.000Z",
  sourceModifiedAt: "2026-10-21T00:00:00.000Z",
  coverageDate: "2026-10-21",
  generatedAt: "2026-10-21T17:00:00.000Z",
  store: { clockHours: 120, efficiency: 0.9 },
  advisors: { SYN01: { code: "SYN01", name: "Prior Synthetic Label", gross: 2400 } },
  technicians: [{ name: "Synthetic Technician", number: "TECH-OLD", clockHours: 40 }],
  unresolved: ["Synthetic Technician"]
};
const equivalent = {
  unresolved: [],
  technicians: [{ clockHours: 40, number: "TECH-NEW", name: "Synthetic Technician" }],
  advisors: { SYN01: { gross: 2400, name: "Current Synthetic Label", code: "SYN01" } },
  store: { efficiency: 0.9, clockHours: 120 },
  generatedAt: "2026-10-22T16:00:00.000Z",
  coverageDate: "2026-10-22",
  sourceModifiedAt: "2026-10-22T00:00:00.000Z",
  importedAt: "2026-10-22T18:00:00.000Z",
  sourceFile: "synthetic-efficiency (1).xlsx",
  periodEnd: "2026-10-21",
  periodStart: "2026-10-01",
  period: "2026-10"
};

function fixture(candidate) {
  const model = { operationalMetrics: { efficiency: { snapshots: { "2026-10": structuredClone(saved) } } } };
  let durable = structuredClone(model.operationalMetrics);
  let parsed = structuredClone(candidate);
  const events = [];
  const removed = [];
  const history = [];
  const context = vm.createContext({
    model,
    structuredClone,
    sha256: syntheticSha256,
    OPERATIONAL_METRICS_PATH: ["data", "operational-metrics.json"],
    now: () => "2026-10-23T12:00:00.000Z",
    localDateKey: () => "2026-10-23",
    freshness,
    text: value => String(value ?? ""),
    validCoverageDate: value => freshness.validDateKey(value) ? value : "",
    sourceExpectation: () => "recommended",
    businessTimeZone: () => "UTC",
    lastDayOfMonth: freshness.lastDayOfMonth,
    sourceFileHandle: async () => ({ getFile: async () => ({ lastModified: Date.UTC(2026, 9, 22), arrayBuffer: async () => syntheticManagerSourceBytes.slice().buffer }) }),
    sameByteContent: (left, right) => { const a = new Uint8Array(left), b = new Uint8Array(right); return a.length === b.length && a.every((value, index) => value === b[index]); },
    parseSorWorkbook: () => { throw new Error("Unexpected SOR parse"); },
    parseAppointmentActivityWorkbook: () => { throw new Error("Unexpected appointment parse"); },
    parseEfficiencyWorkbook: () => structuredClone(parsed),
    parseMediaAsrAdvisorWorkbook: () => { throw new Error("Unexpected Media ASR parse"); },
    parseMediaAsrTechWorkbook: () => { throw new Error("Unexpected technician parse"); },
    parseOpenRoSummaryWorkbook: () => { throw new Error("Unexpected Open RO summary parse"); },
    workbookGrid: () => ({ rows: [] }),
    dailyEvidenceDate: () => "2026-10-21",
    internalObservationDate: () => "",
    pruneDatedSnapshots: value => value,
    writeJson: async (_path, value, _restoreId, writeOptions = {}) => { events.push("write"); if (typeof writeOptions.beforeTargetWrite === "function") await writeOptions.beforeTargetWrite(); durable = structuredClone(value); },
    readJson: async () => { events.push("readback"); return structuredClone(durable); },
    addHistory: async (type, message, details) => { events.push("history"); history.push({ type, message, details }); },
    removeSourceEntry: async name => { events.push("delete"); removed.push(name); },
    removeSourceEntryWithByteGuard: async name => { events.push("delete"); removed.push(name); }
  });
  vm.runInContext(
    managerImport + "\n" + mediaScopeProductionSource + "\n" + coverageProduction + "\n" + sourceFreshnessProduction + "\n" +
      trendSourcesProductionDeclaration + "\n" + mediaAsrPerformanceLineageSource +
      "\nthis.importManagerSource = importManagerSource; this.mediaAsrTrendPoints = trendPoints;",
    context
  );
  return {
    model, events, removed, history, durable: () => durable,
    trendPoints: (measure, role, id, today) => context.mediaAsrTrendPoints(measure, role, id, today),
    run: (name = "synthetic-efficiency (1).xlsx") => context.importManagerSource(name, "efficiency", syntheticManagerSourceBytes, true)
  };
}

test("equivalent Efficiency reimport ignores learned labels and derived metadata but verifies durable values", async () => {
  const f = fixture(equivalent);
  await f.run();
  const stored = f.durable().efficiency.snapshots["2026-10"];
  assert.equal(stored.store.clockHours, 120);
  assert.equal(stored.store.efficiency, 0.9);
  assert.equal(stored.coverageDate, "2026-10-21", "coverage is recomputed from the verified report evidence");
  assert.equal(stored.sourceModifiedAt, "2026-10-22T00:00:00.000Z");
  const expectedSourceSha256 = await syntheticSha256(syntheticManagerSourceBytes);
  assert.equal(stored.sourceSha256, expectedSourceSha256, "durable Efficiency lineage retains the exact selected source bytes");
  assert.equal(f.history[0].details.sourceSha256, expectedSourceSha256, "Efficiency import history records the same verified source digest");
  assert.deepEqual(f.events, ["write", "readback", "history", "delete"]);
  assert.deepEqual(f.removed, ["synthetic-efficiency (1).xlsx"]);
});

test("verified Efficiency import projects its durable report period and source into Performance trends", async () => {
  const f = fixture(equivalent);
  await f.run();
  const saved = f.durable().efficiency.snapshots["2026-10"];
  assert.equal(saved.sourceFile, "synthetic-efficiency (1).xlsx");
  const measure = { family: "efficiency", key: "clockHours", unit: "count", roles: ["store"] };
  const points = f.trendPoints(measure, "store", "", "2026-10-23");
  assert.equal(points.length, 1, "one verified Efficiency report produces one dated store trend point");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(points[0])), {
    date: "2026-10-21",
    value: 120,
    source: "Efficiency Tracking",
    sourceFile: "synthetic-efficiency (1).xlsx",
    entity: "Store Total",
    periodStart: "2026-10-01",
    periodEnd: "2026-10-21",
    periodVerified: true,
    benchmark: null,
    bic: null
  });
  assert.deepEqual(f.events, ["write", "readback", "history", "delete"],
    "the source is eligible for trends only after durable verification and audit");
});


const savedMedia = {
  periodStart: "2026-10-01",
  periodEnd: "2026-10-21",
  sourceScope: "advisor",
  sourceFile: "synthetic-media-asr.xlsx",
  importedAt: "2026-10-21T18:00:00.000Z",
  sourceModifiedAt: "2026-10-21T00:00:00.000Z",
  coverageDate: "2026-10-21",
  store: { roCount: 12, mediaCreated: 4, viewedByCustomer: 0.5 },
  advisors: { SYN01: { code: "SYN01", name: "Prior Synthetic Label", sourceName: "SYN01 - Synthetic Advisor", mediaCreated: 3 } },
  validation: { parser: "synthetic-media-asr-v1" }
};
const equivalentMedia = {
  validation: { parser: "synthetic-media-asr-v1" },
  advisors: { SYN01: { mediaCreated: 3, sourceName: "SYN01 - Synthetic Advisor", name: "Current Synthetic Label", code: "SYN01" } },
  store: { viewedByCustomer: 0.5, mediaCreated: 4, roCount: 12 },
  coverageDate: "2026-10-22",
  sourceModifiedAt: "2026-10-22T00:00:00.000Z",
  importedAt: "2026-10-22T18:00:00.000Z",
  sourceFile: "synthetic-media-asr (1).xlsx",
  periodEnd: "2026-10-21",
  periodStart: "2026-10-01",
  sourceScope: "advisor"
};

const savedMediaTech = {
  periodStart: "2026-10-01",
  periodEnd: "2026-10-21",
  sourceScope: "technician",
  sourceFile: "synthetic-media-asr-technician.xlsx",
  importedAt: "2026-10-21T18:00:00.000Z",
  sourceModifiedAt: "2026-10-21T00:00:00.000Z",
  coverageDate: "2026-10-21",
  storeCode: "9001",
  technicians: [{ id: "SYN-T01", number: "SYN-T01", name: "Synthetic Technician T01", mediaCreated: 3 }],
  validation: { parser: "synthetic-media-asr-tech-v1" }
};
const equivalentMediaTech = {
  ...savedMediaTech,
  sourceFile: "synthetic-media-asr-technician (1).xlsx",
  importedAt: "2026-10-22T18:00:00.000Z",
  sourceModifiedAt: "2026-10-22T00:00:00.000Z",
  coverageDate: "2026-10-22",
  technicians: [{ ...savedMediaTech.technicians[0] }]
};

function mediaFixture(candidate, role = "advisor") {
  const family = role === "advisor" ? "mediaAsr" : "mediaAsrTech";
  const prior = role === "advisor" ? savedMedia : savedMediaTech;
  const snapshotKey = "2026-10-21";
  const model = { settings: { advisors: { SYN01: { name: "Configured Synthetic Label" } } },
    operationalMetrics: { [family]: { snapshots: { [snapshotKey]: structuredClone(prior) } } } };
  let durable = structuredClone(model.operationalMetrics);
  const parsed = structuredClone(candidate);
  const events = [];
  const removed = [];
  const history = [];
  const context = vm.createContext({
    model, structuredClone, sha256: syntheticSha256,
    OPERATIONAL_METRICS_PATH: ["data", "operational-metrics.json"],
    now: () => "2026-10-23T12:00:00.000Z",
    localDateKey: () => "2026-10-23",
    text: value => String(value ?? ""),
    freshness,
    validCoverageDate: value => freshness.validDateKey(value) ? value : "",
    sourceExpectation: () => "recommended",
    businessTimeZone: () => "UTC",
    lastDayOfMonth: freshness.lastDayOfMonth,
    advisorDisplayName: id => "Synthetic Advisor " + id,
    technicianDirectory: () => ({ "SYN-T01": { displayName: "Synthetic Technician T01" } }),
    learnTechnicians: () => {},
    sourceFileHandle: async () => ({ getFile: async () => ({ lastModified: Date.UTC(2026, 9, 22), arrayBuffer: async () => syntheticManagerSourceBytes.slice().buffer }) }),
    sameByteContent: (left, right) => { const a = new Uint8Array(left), b = new Uint8Array(right); return a.length === b.length && a.every((value, index) => value === b[index]); },
    parseSorWorkbook: () => { throw new Error("Unexpected SOR parse"); },
    parseAppointmentActivityWorkbook: () => { throw new Error("Unexpected appointment parse"); },
    parseEfficiencyWorkbook: () => { throw new Error("Unexpected Efficiency parse"); },
    parseMediaAsrAdvisorWorkbook: () => role === "advisor" ? structuredClone(parsed) : (() => { throw new Error("Unexpected advisor parse"); })(),
    parseMediaAsrTechWorkbook: () => role === "technician" ? structuredClone(parsed) : (() => { throw new Error("Unexpected technician parse"); })(),
    parseOpenRoSummaryWorkbook: () => { throw new Error("Unexpected Open RO summary parse"); },
    workbookGrid: () => ({ rows: [] }),
    dailyEvidenceDate: () => "2026-10-21",
    internalObservationDate: () => "",
    pruneDatedSnapshots: value => value,
    writeJson: async (_path, value, _restoreId, writeOptions = {}) => { events.push("write"); if (typeof writeOptions.beforeTargetWrite === "function") await writeOptions.beforeTargetWrite(); durable = structuredClone(value); },
    readJson: async () => { events.push("readback"); return structuredClone(durable); },
    addHistory: async (type, message, details) => { events.push("history"); history.push({ type, message, details }); },
    removeSourceEntry: async name => { events.push("delete"); removed.push(name); },
    removeSourceEntryWithByteGuard: async name => { events.push("delete"); removed.push(name); }
  });
  vm.runInContext(
    managerImport + "\n" + mediaScopeProductionSource + "\n" + coverageProduction + "\n" + sourceFreshnessProduction + "\n" +
      trendSourcesProductionDeclaration + "\n" + mediaAsrPerformanceLineageSource +
      "\nthis.importManagerSource = importManagerSource; this.mediaAsrTrendPoints = trendPoints;",
    context
  );
  return {
    model, events, removed, history, context, durable: () => durable,
    trendPoints: (measure, role, id, today) => context.mediaAsrTrendPoints(measure, role, id, today),
    run: (name = role === "advisor" ? "synthetic-media-asr (1).xlsx" : "synthetic-media-asr-technician (1).xlsx") =>
      context.importManagerSource(name, role === "advisor" ? "media-asr" : "media-asr-tech", syntheticManagerSourceBytes, true)
  };
}

test("equivalent Media ASR reimport ignores derived metadata and display labels while verifying durable values", async () => {
  const f = mediaFixture(equivalentMedia);
  await f.run();
  const stored = f.durable().mediaAsr.snapshots["2026-10-21"];
  assert.equal(stored.store.roCount, 12);
  assert.equal(stored.store.mediaCreated, 4);
  assert.equal(stored.coverageDate, "2026-10-21");
  const expectedSourceSha256 = await syntheticSha256(syntheticManagerSourceBytes);
  assert.equal(stored.sourceSha256, expectedSourceSha256, "durable Media ASR lineage retains the exact selected source bytes");
  assert.equal(f.history[0].details.sourceSha256, expectedSourceSha256, "Media ASR import history records the same verified source digest");
  assert.deepEqual(f.events, ["write", "readback", "history", "delete"]);
  assert.deepEqual(f.removed, ["synthetic-media-asr (1).xlsx"]);
});

test("conflicting Media ASR measurement is rejected before mutation and source deletion", async () => {
  const conflict = structuredClone(equivalentMedia);
  conflict.store.roCount = 13;
  const f = mediaFixture(conflict);
  const modelBefore = JSON.stringify(f.model.operationalMetrics);
  const diskBefore = JSON.stringify(f.durable());
  await assert.rejects(f.run("synthetic-conflicting-media-asr.xlsx"),
    /Conflicting media-asr report for period 2026-10-21 is already saved/);
  assert.equal(JSON.stringify(f.model.operationalMetrics), modelBefore, "saved Media ASR report remains unchanged");
  assert.equal(JSON.stringify(f.durable()), diskBefore, "no conflicting Media ASR snapshot is written");
  assert.deepEqual(f.events, [], "conflict fails before write, read-back, history, and deletion");
  assert.deepEqual(f.removed, [], "conflicting source remains available for review");
});

test("conflicting Efficiency measurements are rejected before mutation and source deletion", async () => {
  const conflict = structuredClone(equivalent);
  conflict.store.clockHours = 121;
  const f = fixture(conflict);
  const modelBefore = JSON.stringify(f.model.operationalMetrics);
  const diskBefore = JSON.stringify(f.durable());
  await assert.rejects(f.run("synthetic-conflicting-efficiency.xlsx"),
    /Conflicting efficiency report for period 2026-10 is already saved/);
  assert.equal(JSON.stringify(f.model.operationalMetrics), modelBefore, "previous verified Efficiency snapshot remains unchanged");
  assert.equal(JSON.stringify(f.durable()), diskBefore, "no conflicting snapshot is written");
  assert.deepEqual(f.events, [], "no durable write, success history, or deletion occurs");
  assert.deepEqual(f.removed, [], "conflicting source remains available for review");
});


test("verified Media ASR import projects the same report date, source and advisor value into Performance trends", async () => {
  const f = mediaFixture(equivalentMedia);
  await f.run();

  const measure = { family: "mediaAsr", key: "mediaCreated", unit: "count", roles: ["advisor"] };
  const points = f.trendPoints(measure, "advisor", "SYN01", "2026-10-23");
  assert.equal(points.length, 1, "one verified report observation produces one advisor trend point");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(points[0])), {
    date: "2026-10-21",
    value: 3,
    source: "Media ASR — Advisor",
    sourceFile: "synthetic-media-asr (1).xlsx",
    entity: "Synthetic Advisor SYN01",
    periodStart: "2026-10-01",
    periodEnd: "2026-10-21",
    periodVerified: true,
    benchmark: null,
    bic: null
  });
  assert.equal(f.durable().mediaAsr.snapshots["2026-10-21"].sourceModifiedAt, "2026-10-22T00:00:00.000Z",
    "local file modification time remains distinct from the verified report observation date");
  assert.deepEqual(f.events, ["write", "readback", "history", "delete"],
    "the displayed trend follows successful durable verification and source audit");
});



test("verified Media ASR technician import projects source and report period into Performance trends", async () => {
  const f = mediaFixture(equivalentMediaTech, "technician");
  await f.run();
  const saved = f.durable().mediaAsrTech.snapshots["2026-10-21"];
  assert.equal(saved.sourceFile, "synthetic-media-asr-technician (1).xlsx");
  const expectedSourceSha256 = await syntheticSha256(syntheticManagerSourceBytes);
  assert.equal(saved.sourceSha256, expectedSourceSha256, "durable technician lineage retains the exact selected source bytes");
  assert.equal(f.history[0].details.sourceSha256, expectedSourceSha256, "technician import history records the same verified source digest");
  assert.equal(saved.periodStart, "2026-10-01");
  assert.equal(saved.periodEnd, "2026-10-21");
  const sourceHealth = f.context.sourceFreshness("mediaAsrTech", {
    item: saved, today: "2026-10-23", purpose: "historical", targetStart: "2026-10-21", targetEnd: "2026-10-21"
  });
  assert.equal(sourceHealth.safeForPurpose, true, JSON.stringify(sourceHealth));

  const measure = { family: "mediaAsrTech", key: "mediaCreated", unit: "count", roles: ["technician"] };
  const points = f.trendPoints(measure, "technician", "SYN-T01", "2026-10-23");
  assert.equal(points.length, 1, "one verified technician report produces one dated trend point");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(points[0])), {
    date: "2026-10-21",
    value: 3,
    source: "Media ASR — Technician",
    sourceFile: "synthetic-media-asr-technician (1).xlsx",
    entity: "Synthetic Technician T01",
    periodStart: "2026-10-01",
    periodEnd: "2026-10-21",
    periodVerified: true,
    benchmark: null,
    bic: null
  });
  assert.deepEqual(f.events, ["write", "readback", "history", "delete"],
    "technician trend lineage is displayed only after verified durable import");
});

test("Manager Home carries the verified Efficiency report period with its displayed source values", () => {
  const start = app.indexOf("  function latestFamily(");
  const end = app.indexOf("  function renderAll()", start);
  assert.ok(start >= 0 && end > start, "production Manager Home source summary exists");
  const snapshot = {
    periodStart: "2026-10-01",
    periodEnd: "2026-10-21",
    store: { efficiency: 0.9, flagHours: 120, clockHours: 100, efficiencyBic: 0.95 }
  };
  const managerSourceGrid = { children: [], replaceChildren() { this.children = []; }, append(item) { this.children.push(item); } };
  const context = vm.createContext({
    model: {
      state: { records: [] },
      operationalMetrics: { efficiency: { snapshots: { "2026-10": snapshot } } }
    },
    ui: { managerSourceGrid },
    document: { createElement: () => ({ className: "", textContent: "", children: [], append(...items) { this.children.push(...items); } }) },
    sourceFreshness: () => ({ status: "historical-valid", loaded: true, reportPeriodVerified: true,
      periodStart: "2026-10-01", periodEnd: "2026-10-21", importTimestamp: "2026-10-22T00:00:00.000Z" }),
    sourceLineageLabel: () => "Historical · valid for stated period · Report period: 2026-10-01 through 2026-10-21 · Last imported: 2026-10-22 00:00 UTC",
    performanceFormat: (value, style) => style === "percent" ? Math.round(Number(value) * 100) + "%" : String(value ?? "—")
  });
  vm.runInContext(app.slice(start, end) + "\nthis.renderManagerIntelligence = renderManagerIntelligence;", context);
  context.renderManagerIntelligence();
  const shopCard = renderedText(managerSourceGrid.children[2]);
  assert.match(shopCard, /2026-10-01 through 2026-10-21/);
  assert.match(shopCard, /90%/);
  assert.match(shopCard, /120 flag \/ 100 clock hours/);
});

test("Manager Home marks missing Efficiency period as unverified rather than inferring coverage", () => {
  const start = app.indexOf("  function latestFamily(");
  const end = app.indexOf("  function renderAll()", start);
  const labelStart = app.indexOf("  function sourceStatusLabel(");
  const labelEnd = app.indexOf("  function sourceLineageLabel(", labelStart);
  assert.ok(labelStart >= 0 && labelEnd > labelStart, "production source status label must exist");
  const sourceLabel = app.slice(labelStart, labelEnd);
  const managerSourceGrid = { children: [], replaceChildren() { this.children = []; }, append(item) { this.children.push(item); } };
  const context = vm.createContext({
    model: {
      state: { records: [] },
      operationalMetrics: { efficiency: { snapshots: { "2026-10": {
        store: { efficiency: 0.9, flagHours: 120, clockHours: 100, efficiencyBic: 0.95 }
      } } } }
    },
    ui: { managerSourceGrid },
    document: { createElement: () => ({ className: "", textContent: "", children: [], append(...items) { this.children.push(...items); } }) },
    sourceFreshness: () => ({ status: "invalid", loaded: true, reportPeriodVerified: false, reason: "The synthetic report has no verified reporting period." }),
    sourceLineageLabel: () => "Loaded · validation needed · Report period: Not verified · Last imported: Not verified",
    performanceFormat: (value, style) => style === "percent" ? Math.round(Number(value) * 100) + "%" : String(value ?? "—")
  });
  vm.runInContext(sourceLabel + "\n" + app.slice(start, end) + "\nthis.renderManagerIntelligence = renderManagerIntelligence;", context);
  context.renderManagerIntelligence();
  const card = renderedText(managerSourceGrid.children[2]);
  assert.match(card, /Invalid period · Review required/);
  assert.match(card, /Report period: Not verified/);
  assert.doesNotMatch(card, /2026-10-26/);
});

test("Performance trends never verify inconsistent retained Media ASR source periods", () => {
  const measure = { family: "mediaAsr", key: "mediaCreated", unit: "count", roles: ["advisor"] };
  const fixtureData = mediaFixture(equivalentMedia);
  const source = fixtureData.model.operationalMetrics.mediaAsr.snapshots["2026-10-21"];
  const initial = JSON.stringify(source);
  // Reset by replacing all keys, not Object.assign alone: a synthetic
  // conflicting month label adds a property absent from the original.
  const restore = () => {
    for (const key of Object.keys(source)) delete source[key];
    Object.assign(source, JSON.parse(initial));
  };
  const valid = fixtureData.trendPoints(measure, "advisor", "SYN01", "2026-10-23");
  assert.equal(valid.length, 1, "valid retained report remains visible in Performance history");
  for (const change of [
    { period: "2026-09" },
    { periodStart: "2026-10-01", periodEnd: "" },
    { periodEnd: "2026-10-24" }
  ]) {
    restore();
    Object.assign(source, change);
    const before = JSON.stringify(source);
    const points = fixtureData.trendPoints(measure, "advisor", "SYN01", "2026-10-23");
    assert.equal(points.length, 0, "unverified source must not supply a verified Performance trend point: " + JSON.stringify(change));
    assert.equal(JSON.stringify(source), before, "source authority check must not mutate retained records");
  }
  restore();
  assert.equal(fixtureData.trendPoints(measure, "advisor", "SYN01", "2026-10-23").length, 1,
    "a restored validated observation remains visible");
});
