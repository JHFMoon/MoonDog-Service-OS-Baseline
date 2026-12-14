"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const freshness = require("../assets/freshness.js");
const { hydrateWorkspace, backupFunctions } = require("./helpers/workspace-source-roundtrip.cjs");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
function extract(startToken, endToken, label) {
  const start = app.indexOf(startToken);
  const end = app.indexOf(endToken, start + startToken.length);
  assert.ok(start >= 0 && end > start, "Missing production " + label);
  return app.slice(start, end);
}

const dateHelpers = extract("  function internalObservationDate(", "  function dailyEvidenceDate(", "source observation date helpers");
const dailyEvidence = extract("  function dailyEvidenceDate(", "  function dailySourceCoverage(", "daily evidence selector");
const comparison = extract("  function comparableManagerSnapshot(", "  async function importManagerSource(", "report comparison");
const byteComparison = extract("  function sameByteContent(", "  function stopXlsxWorker(", "source byte comparison");
const importer = extract("  async function importManagerSource(", "  async function classifyImportFile(", "manager source import");
const homeRenderer = extract("  function latestFamily(", "  function renderAll()", "Home source summary renderer");


function fixture(snapshot, { sourceModifiedAt, rows, initialMetrics = {} }) {
  const sourceBytes = new Uint8Array(Buffer.from("synthetic SOR source payload", "utf8"));
  const managerGrid = { children: [], replaceChildren(...items) { this.children = items; }, append(item) { this.children.push(item); } };
  const model = { operationalMetrics: structuredClone(initialMetrics), settings: {}, state: { records: [] } };
  let durable = structuredClone(initialMetrics);
  const history = [];
  const context = vm.createContext({
    text: value => String(value ?? ""),
    performanceFormat: (value, style) => style === "money" ? "$" + Number(value).toFixed(0) : String(value ?? ""),
    ui: { managerSourceGrid: managerGrid },
    document: { createElement: () => ({ className: "", textContent: "", children: [], append(...items) { this.children.push(...items); } }) },
    model,
    structuredClone,
    freshness,
    ArrayBuffer,
    Uint8Array,
    sha256: async bytes => crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex"),
    OPERATIONAL_METRICS_PATH: ["data", "operational-metrics.json"],
    localDateKey: value => value && typeof value.toISOString === "function" ? value.toISOString().slice(0, 10) : "2026-10-24",
    now: () => "2026-10-24T18:00:00.000Z",
    workbookGrid: () => ({ rows }),
    sourceFileHandle: async () => ({
      getFile: async () => ({
        lastModified: Date.parse(sourceModifiedAt),
        arrayBuffer: async () => sourceBytes.buffer.slice(sourceBytes.byteOffset, sourceBytes.byteOffset + sourceBytes.byteLength)
      })
    }),
    parseSorWorkbook: () => structuredClone(snapshot),
    parseAppointmentActivityWorkbook: () => { throw new Error("Unexpected appointment-activity parse."); },
    parseEfficiencyWorkbook: () => { throw new Error("Unexpected Efficiency parse."); },
    parseMediaAsrAdvisorWorkbook: () => { throw new Error("Unexpected Media ASR parse."); },
    parseMediaAsrTechWorkbook: () => { throw new Error("Unexpected Media ASR technician parse."); },
    parseOpenRoSummaryWorkbook: () => { throw new Error("Unexpected Open RO summary parse."); },
    pruneDatedSnapshots: value => value,
    writeJson: async (_path, value) => { durable = structuredClone(value); },
    readJson: async () => structuredClone(durable),
    addHistory: async (type, message, details) => { history.push({ type, message, details }); },
    removeSourceEntry: async () => { throw new Error("This regression never deletes its synthetic source."); },
    sourceFreshness: () => ({ status: "historical-valid", loaded: true,
      reportPeriodVerified: true, periodStart: "2026-10-01", periodEnd: "2026-10-31",
      importTimestamp: "2026-10-24T18:00:00.000Z" }),
    sourceLineageLabel: () => "Historical · valid for stated period · Report period: 2026-10-01 through 2026-10-31 · Last imported: 2026-10-24 18:00 UTC"
  });
  vm.runInContext(
    dateHelpers + "\n" + dailyEvidence + "\n" + comparison + "\n" + byteComparison + "\n" + importer + "\n" + homeRenderer +
      "\nthis.api = { importManagerSource, dailyEvidenceDate }; this.renderManagerIntelligence = renderManagerIntelligence;",
    context
  );
  return { context, model, sourceBytes, durable: () => durable, history, managerGrid };
}

function renderedText(node) {
  return [node.textContent, ...(node.children || []).map(renderedText)].filter(Boolean).join(" ");
}

test("SOR report observation date survives production import, durable readback, and daily coverage selection", async () => {
  const snapshot = {
    period: "2026-10",
    periodStart: "2026-10-01",
    periodEnd: "2026-10-31",
    sourceFile: "synthetic-sor.xlsx",
    financialMonth: "2026-10",
    store: { totalGross: 1200, totalRO: 5 },
    advisors: { SYN01: { totalGross: 1200, totalRO: 5 } },
    metrics: { "CP Labor Gross": { currentActual: 1200 }, "CP ELR": { currentActual: 150 } },
    validation: { totalsVerified: true }
  };
  const f = fixture(snapshot, {
    sourceModifiedAt: "2026-10-24T18:00:00.000Z",
    rows: [["Report Date", "2026-10-20"], ["Financial Month", "2026-10"]]
  });

  await f.context.api.importManagerSource("synthetic-sor.xlsx", "sor", f.sourceBytes, false);

  const saved = f.durable().sor.snapshots["2026-10"];
  const expectedSourceSha256 = crypto.createHash("sha256").update(f.sourceBytes).digest("hex");
  assert.ok(saved, "The production importer must durably retain the SOR snapshot.");
  assert.equal(saved.sourceSha256, expectedSourceSha256, "the durable snapshot must identify the exact imported source bytes");
  assert.equal(f.durable().sor.dailySnapshots["2026-10-20"].sourceSha256, expectedSourceSha256,
    "daily projections must retain the same source digest as the parent report");
  assert.equal(saved.coverageDate, "2026-10-20", "the explicit report date, not file modification time, is the observation");
  assert.equal(saved.sourceModifiedAt, "2026-10-24T18:00:00.000Z", "file time remains separate source metadata");
  assert.equal(f.durable().sor.dailySnapshots["2026-10-20"].coverageDate, "2026-10-20");
  assert.equal(f.context.api.dailyEvidenceDate("sor", saved), "2026-10-20");
  assert.deepEqual(f.history.map(item => item.type), ["sor-import"]);
  assert.equal(f.history[0].details.sourceModifiedAt,"2026-10-24T18:00:00.000Z",
    "history retains source file time as provenance, independently of report observation");
  assert.equal(f.history[0].details.observationDate,"2026-10-20");
  assert.equal(f.history[0].details.coverageDate,"2026-10-20");
  assert.equal(f.history[0].details.sourceSha256, expectedSourceSha256,
    "history must point to the exact bytes whose verified snapshot was saved");
  f.context.renderManagerIntelligence();
  assert.equal(f.managerGrid.children.length, 5, "Home renders its source summaries from durable operational metrics");
  assert.match(renderedText(f.managerGrid.children[0]), /2026-10/,
    "Home reports the imported financial period from the retained source snapshot");
  assert.match(renderedText(f.managerGrid.children[0]), /1200 CP labor gross/,
    "Home derives SOR financial output from the same imported source values");
});

test("late SOR backfill retains the newest monthly source while adding its historical daily observation", async () => {
  const newer = {
    period: "2026-10", periodStart: "2026-10-01", periodEnd: "2026-10-31",
    coverageDate: "2026-10-20", sourceFile: "synthetic-sor-newer.xlsx",
    sourceModifiedAt: "2026-10-20T18:00:00.000Z", sourceSha256: "a".repeat(64),
    store: { totalGross: 1200, totalRO: 5 }, advisors: { SYN01: { totalGross: 1200, totalRO: 5 } },
    metrics: { "CP Labor Gross": { currentActual: 1200 } }, validation: { totalsVerified: true }
  };
  const older = {
    period: "2026-10", periodStart: "2026-10-01", periodEnd: "2026-10-31",
    sourceFile: "synthetic-sor-older.xlsx", financialMonth: "2026-10",
    store: { totalGross: 900, totalRO: 4 }, advisors: { SYN01: { totalGross: 900, totalRO: 4 } },
    metrics: { "CP Labor Gross": { currentActual: 900 } }, validation: { totalsVerified: true }
  };
  const f = fixture(older, {
    sourceModifiedAt: "2026-10-24T18:00:00.000Z",
    rows: [["Report Date", "2026-10-18"], ["Financial Month", "2026-10"]],
    initialMetrics: { sor: { snapshots: { "2026-10": newer }, dailySnapshots: { "2026-10-20": newer } } }
  });

  await f.context.api.importManagerSource("synthetic-sor-older.xlsx", "sor", f.sourceBytes, false);

  const saved = f.durable().sor;
  assert.equal(saved.snapshots["2026-10"].coverageDate, "2026-10-20",
    "a late older report must not roll the monthly source back from the newer observation");
  assert.equal(saved.snapshots["2026-10"].store.totalGross, 1200);
  assert.equal(saved.dailySnapshots["2026-10-18"].store.totalGross, 900,
    "the older report remains available under its own verified observation date");
  assert.equal(saved.dailySnapshots["2026-10-20"].store.totalGross, 1200);
  assert.equal(f.history.at(-1).details.observationDate, "2026-10-18");
});

test("month-only SOR with an out-of-period file timestamp does not fabricate daily coverage", async () => {
  const snapshot = {
    period: "2026-10",
    periodStart: "2026-10-01",
    periodEnd: "2026-10-31",
    sourceFile: "synthetic-sor-month-only.xlsx",
    financialMonth: "2026-10",
    importedAt: "2026-10-24T18:00:00.000Z",
    store: { totalGross: 1200, totalRO: 5 },
    advisors: { SYN01: { totalGross: 1200, totalRO: 5 } },
    validation: { totalsVerified: true }
  };
  const f = fixture(snapshot, {
    sourceModifiedAt: "2026-11-02T18:00:00.000Z",
    rows: [["Financial Month", "2026-10"]]
  });

  await f.context.api.importManagerSource("synthetic-sor-month-only.xlsx", "sor", f.sourceBytes, false);

  const saved = f.durable().sor.snapshots["2026-10"];
  assert.ok(saved, "The monthly SOR snapshot remains available for period reporting.");
  assert.equal(saved.coverageDate, "", "a financial-month label and importedAt cannot replace an in-period observation date");
  assert.deepEqual(Object.keys(f.durable().sor.dailySnapshots || {}), []);
  assert.equal(f.context.api.dailyEvidenceDate("sor", saved), "");
  assert.equal(f.history.length, 1);
});

test("SOR coverage outside its declared financial month is not selected as daily evidence", () => {
  const snapshot = {
    period: "2026-09",
    periodStart: "2026-09-01",
    periodEnd: "2026-09-30",
    coverageDate: "2026-10-01",
    sourceFile: "synthetic-sor-misaligned-coverage.xlsx"
  };
  const f = fixture(snapshot, {
    sourceModifiedAt: "2026-10-02T18:00:00.000Z",
    rows: [["Financial Month", "2026-09"]]
  });

  assert.equal(f.context.api.dailyEvidenceDate("sor", snapshot), "",
    "a syntactically valid date outside the SOR financial month must not create daily coverage");
});

test("actual SOR parser rejects a foreign store and preserves known zero through backup and hydration", async () => {
  const labels = ["CP Labor Rev", "CP Labor Gross", "CP GM %", "CP RO Count", "CP ELR", "CP Hours p/RO"];
  const rows = [
    ["After-Sales SOR - October 2026 / 9001 - Synthetic Dodge"],
    ["Report Date", "2026-10-23"],
    ["Metric", "", "Actual", "Prior Year", "", "Actual"],
    ...labels.map((label, index) => [label, "", 100, 99, "", index === 3 ? 0 : 20, 10]),
  ];
  const run = code => {
    const f = fixture(null, { rows, sourceModifiedAt: "2026-10-24T18:00:00Z" });
    Object.assign(f.context, {
      norm: value => String(value ?? "").trim().toLowerCase(),
      performanceNumber: value => typeof value === "number" ? value : null,
      reportStoreCode: () => code,
    });
    f.context.parseSorWorkbook = vm.runInContext(
      extract("  function parseSorWorkbook(", "  function parseAppointmentActivityWorkbook(", "SOR parser") +
      "\nparseSorWorkbook", f.context);
    return f;
  };
  const local = run("9001");
  const foreign = run("1002");
  await assert.rejects(foreign.context.api.importManagerSource("synthetic-sor.xlsx", "sor", foreign.sourceBytes, false),
    /not the configured store/);
  assert.deepEqual(foreign.durable(), {});
  await local.context.api.importManagerSource("synthetic-sor.xlsx", "sor", local.sourceBytes, false);

  const model = {
    state: { records: [{ id: "shared-ro" }], closedRecords: [] },
    settings: { schemaVersion: 4, store: { code: "9001", name: "Synthetic Dodge" } },
    appointments: { days: {} }, performance: { snapshots: {} }, assignNext: { days: {} },
    autoImport: { seen: {} }, operationalMetrics: { csi: {}, ...local.durable() }, meetingCycle: { metrics: {} },
  };
  const archive = backupFunctions(app, model, "2026-10-24");
  const { bytes } = await archive.createBackupBytes("Synthetic SOR");
  const { values } = await archive.validateBackupBytes(bytes);
  const files = new Map(Object.entries(values).map(([name, value]) => [name, JSON.stringify(value)]));
  const restored = await hydrateWorkspace(app, files, {});
  const retained = restored.operationalMetrics.sor.dailySnapshots["2026-10-23"];
  assert.equal(retained.storeCode, "9001");
  assert.equal(retained.period, "2026-10");
  assert.equal(retained.coverageDate, "2026-10-23");
  assert.equal(retained.metrics["CP RO Count"].currentActual, 0);
  assert.equal(retained.metrics["CP RO Count"].priorMonthActual, null);
});
