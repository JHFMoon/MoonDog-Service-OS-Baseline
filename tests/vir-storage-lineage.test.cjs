"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const freshness = require("../assets/freshness.js");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const parserStart = app.indexOf("  const VIR_NAME_CODES = {};");
const parserEnd = app.indexOf("  function virObservationDate(", parserStart);
const lineageEnd = app.indexOf("  function normalizeOperationalCoverage()", parserEnd);
const verifiedStart = app.indexOf("  function verifiedVirSourceObservationDate(");
const verifiedEnd = app.indexOf("  function sourceFreshness(", verifiedStart);
const evidenceStart = app.indexOf("  function virCompletenessEvidence(", lineageEnd);
const evidenceEnd = app.indexOf("  function virMeetingEvidence(", evidenceStart);
const meetingStart = evidenceEnd;
const meetingEnd = app.indexOf("  function virMeetingWindowComparison(", meetingStart);
const byteCompareStart = app.indexOf("  function sameByteContent(");
const byteCompareEnd = app.indexOf("  function stopXlsxWorker(", byteCompareStart);
const sourceDeleteStart = app.indexOf("  async function removeSourceEntryWithByteGuard(");
const sourceDeleteEnd = app.indexOf("  async function finishReadOnlyConnection(", sourceDeleteStart);
assert.ok(parserStart >= 0 && parserEnd > parserStart, "Missing production VIR parser");
assert.ok(verifiedStart > lineageEnd && verifiedEnd > verifiedStart, "Missing independent VIR source date validator");
assert.ok(lineageEnd > parserEnd && evidenceEnd > evidenceStart && meetingEnd > meetingStart,
  "Missing production VIR storage or Meeting evidence path");
assert.ok(byteCompareStart >= 0 && byteCompareEnd > byteCompareStart && sourceDeleteEnd > sourceDeleteStart,
  "Missing production byte-guarded source cleanup path");
const parser = app.slice(parserStart, parserEnd);
const lineage = app.slice(parserEnd, lineageEnd);
const verification = app.slice(verifiedStart, verifiedEnd);
const evidence = app.slice(evidenceStart, evidenceEnd);
const meetingEvidence = app.slice(meetingStart, meetingEnd);
const byteCompare = app.slice(byteCompareStart, byteCompareEnd);
const sourceDelete = app.slice(sourceDeleteStart, sourceDeleteEnd);
const homeStart = app.indexOf("  function renderOverviewIntelligence() {");
const homeEnd = app.indexOf("  const renderOverviewIntelligenceBase=renderOverviewIntelligence;", homeStart);
assert.ok(homeStart >= 0 && homeEnd > homeStart, "Missing production Home VIR renderer");
const home = app.slice(homeStart, homeEnd);
const csiHelpersStart = app.indexOf("  function currentCsiScoringWindow(");
const csiHelpersEnd = app.indexOf("  function latestCsiRefreshDate(", csiHelpersStart);
assert.ok(csiHelpersStart >= 0 && csiHelpersEnd > csiHelpersStart, "Missing production verified current CSI selector");
const csiHelpers = app.slice(csiHelpersStart, csiHelpersEnd);

function viewNode() {
  return { textContent: "", className: "", children: [],
    replaceChildren(...values) { this.children = [...values]; },
    append(...values) { this.children.push(...values); }
  };
}
function viewText(value) {
  return String(value?.textContent || "") + " " + (value?.children || []).map(viewText).join(" ");
}

test("synthetic VIR observation keeps its source date through durable storage and Meeting evidence", async () => {
  let durable = null;
  const events = [];
  const history = [];
  const model = { settings: { csiPeriodStart: "2026-10-01" }, operationalMetrics: { vir: { snapshots: {}, pending: {} } } };
  const ui = Object.fromEntries([
    "moondogNeeds", "nextAppointmentsSummary", "nextAppointmentsCoverage",
    "virSummary", "virCoverage", "menuSummary", "menuCoverage", "csiSummary", "csiCoverage"
  ].map(key => [key, viewNode()]));
  const context = vm.createContext({
    ADVISOR_NAMES: { A1: "Demo Advisor" },
    structuredClone, freshness,
    sha256: async bytes => crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex"),
    validCoverageDate: value => freshness.validDateKey(value) ? value : "",
    model, ui,
    document: { createElement: () => viewNode() },
    OPERATIONAL_METRICS_PATH: ["data", "operational-metrics.json"],
    text: value => String(value ?? ""),
    norm: value => String(value ?? "").trim().toLowerCase(),
    csvNumber: value => value === "" || value == null ? null : Number(value),
    parseCsv: value => value.trimEnd().split(/\r?\n/).map(line => line.split(",")),
    internalObservationDate: () => "2026-10-22",
    now: () => "2026-10-22T19:00:00.000Z",
    localDateKey: date => date ? date.toISOString().slice(0, 10) : "2026-10-23",
    previousOperatingDateKey: () => "2026-10-22",
    meetingVirRosterCodes: () => ["A1"],
    sourceExpectation: () => "required",
    metricEvidence: evidence => ({ ...evidence, verified: ["verified", "known-zero"].includes(evidence.status) }),
    pruneDatedSnapshots: snapshots => snapshots,
    writeJson: async (_path, value) => { events.push("write"); durable = structuredClone(value); },
    readJson: async () => { events.push("readback"); return structuredClone(durable); },
    addHistory: async (...entry) => { events.push("history"); history.push(entry); },
    recordDiagnostic: () => {},
    renderOverviewIntelligence: () => { if (context.renderHome) context.renderHome(); },
    renderAdminCloseoutAttention: () => {},
    renderTrendCoverageSummary: () => {},
    renderPreviousMonthTotals: () => {},
    managerAttentionRequests: () => [],
    trendCoverageAudit: () => ({}),
    reportNeeds: () => ({}),
    sourceFreshness: () => ({ status: "current" }),
    sourceStatusLabel: () => "CURRENT",
    latestNextAppointmentsSnapshot: () => null,
    currentCsiSurveys: () => ({}),
    latestCsiRefreshDate: () => "",
    npsSummary: () => ({ responses: 0, nps: null, promoters: 0, detractors: 0 }),
    standard: () => 90,
    performanceFormat: value => String(value),
    shortDate: value => value === "2026-10-22" ? "Oct 22" : String(value || "—")
  });
  vm.runInContext(parser + "\n" + verification + "\n" + lineage + "\n" + evidence + "\n" + meetingEvidence + "\n" + csiHelpers + "\n" + home + "\n" +
    'VIR_NAME_CODES["demo advisor"] = "A1"; this.parseVirCsv = parseVirCsv; this.saveVirSnapshot = saveVirSnapshot; this.latestVirObservation = latestVirObservation; this.virMeetingEvidence = virMeetingEvidence; this.virCompletenessEvidence = virCompletenessEvidence; this.renderHome = renderOverviewIntelligence;',
    context);

  const csv = [
    "Report Date,2026-10-22",
    "Advisor Name,Total ROs,VIR Printed/Emailed/Texted,VIR Use %",
    "Demo Advisor,4,3,75"
  ].join("\n") + "\n";
  const snapshot = context.parseVirCsv(csv, "synthetic-vir.csv");
  snapshot.sourceModifiedAt = "2026-10-22T19:00:00.000Z";
  snapshot.observationTimestamp = "2026-10-22T12:00:00-07:00";
  await context.saveVirSnapshot(snapshot);

  const [key, stored] = Object.entries(durable.vir.snapshots)[0];
  assert.ok(key.startsWith("observation-"));
  assert.equal(stored.reportDate, "2026-10-22");
  assert.equal(stored.observationTimestamp, "2026-10-22T12:00:00-07:00");
  assert.equal(stored.coverageMethod, "vir-point-in-time");
  assert.equal(stored.validation.coverageBasis, "VIR source observation provenance");
  assert.deepEqual(events.slice(0, 3), ["write", "readback", "history"],
    "VIR source history must follow verified durable read-back");
  assert.deepEqual(history.map(([type, message, metadata]) => [type, message, { ...metadata }]), [[
    "vir-import",
    "Added independent VIR point-in-time observation",
    { fileName: "synthetic-vir.csv", observationDate: "2026-10-22", totalROs: 4, sourceStoreConfidence: "unknown", sourceSha256: null, sourceModifiedAt: "2026-10-22T19:00:00.000Z" }
  ]], "VIR history must retain the source, observation date, calculation input, and explicit unknown store confidence");

  assert.equal(Object.hasOwn(stored, "effectiveDataThrough"), false);
  assert.equal(context.latestVirObservation().reportDate, "2026-10-22");

  const meeting = context.virMeetingEvidence();
  assert.equal(meeting.source, "VIR");
  assert.equal(meeting.period, "Observed 2026-10-22");
  assert.equal(meeting.value, 75);
  assert.equal(meeting.status, "verified");

  context.renderHome();
  assert.match(viewText(ui.virSummary), /75\.0%/,
    "Home VIR summary must use the durably imported observation");
  assert.match(viewText(ui.virSummary), /VIR used\s+3/,
    "Home must retain the imported numerator");
  assert.match(viewText(ui.virSummary), /Eligible ROs\s+4/,
    "Home must retain the imported denominator");
  assert.match(ui.virCoverage.textContent, /Oct 22/,
    "Home coverage must display the same VIR observation date used by Meeting");
  assert.match(ui.virCoverage.textContent, /VIR Printed\/Emailed\/Texted/,
    "Home must retain the source's delivery measure");
  assert.equal(meeting.period, "Observed 2026-10-22");
  assert.equal(meeting.value, stored.store.utilization);
  assert.equal(meeting.source, "VIR");

  const future = structuredClone(stored);
  future.reportDate = "2026-10-24";
  future.observationTimestamp = "2026-10-24T12:00:00-07:00";
  const futureEvidence = context.virCompletenessEvidence(future, "2026-10-23", { expectedCodes: ["A1"] });
  assert.equal(futureEvidence.status, "stale", "future-dated VIR evidence must not be promoted as current");
  assert.equal(futureEvidence.verified, false);
  assert.equal(futureEvidence.period, "Observed 2026-10-24");
  assert.match(futureEvidence.reason, /future-dated/);

  model.operationalMetrics.vir.snapshots.future = future;
  assert.equal(context.virMeetingEvidence().status, "verified");
  assert.equal(context.virMeetingEvidence().period, "Observed 2026-10-22");
  context.renderHome();
  assert.match(ui.virCoverage.textContent, /Oct 22/);
  delete model.operationalMetrics.vir.snapshots[key];
  assert.equal(context.virMeetingEvidence().status, "stale",
    "Retain the future-dated diagnostic when there is no eligible observation");
  assert.equal(model.operationalMetrics.vir.snapshots.future, future);
});


function failedReadbackFixture(mode) {
  const csv = [
    "Report Date,2026-10-22",
    "Advisor Name,Total ROs,VIR Printed/Emailed/Texted,VIR Use %",
    "Demo Advisor,4,3,75"
  ].join("\n") + "\n";
  let currentCsv = csv;
  const replacementCsv = [
    "Report Date,2026-10-23",
    "Advisor Name,Total ROs,VIR Printed/Emailed/Texted,VIR Use %",
    "Demo Advisor,5,4,80"
  ].join("\n") + "\n";
  const existing = {
    vir: {
      snapshots: { "prior-observation": { sourceFile: "synthetic-prior-vir.csv", store: { totalROs: 2, used: 1 } } },
      pending: {}
    },
    updatedAt: "2026-10-21T18:00:00.000Z"
  };
  const events = [];
  const root = {
    getFileHandle: async () => ({ getFile: async () => ({
      lastModified: Date.parse("2026-10-22T19:00:00.000Z"),
      text: async () => currentCsv,
      arrayBuffer: async () => new TextEncoder().encode(currentCsv).buffer
    }) }),
    removeEntry: async () => { events.push("delete-source"); }
  };
  const model = { root, operationalMetrics: structuredClone(existing) };
  let durable = structuredClone({ operationalMetrics: existing });
  const history = [];
  const context = vm.createContext({
    ADVISOR_NAMES: { A1: "Demo Advisor" },
    structuredClone, freshness, ArrayBuffer, TextDecoder, TextEncoder, DOMException,
    sha256: async bytes => crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex"),
    validCoverageDate: value => freshness.validDateKey(value) ? value : "",
    model,
    sourceLocations: new Map([["synthetic-vir.csv", "root"]]),
    dailyPickedSources: new Map(), xlsxSourceDeleteGuards: new Map(),
    reportInbox: async () => { throw new DOMException("Synthetic Inbox is absent", "NotFoundError"); },
    OPERATIONAL_METRICS_PATH: ["data", "operational-metrics.json"],
    text: value => String(value ?? ""),
    norm: value => String(value ?? "").trim().toLowerCase(),
    csvNumber: value => value === "" || value == null ? null : Number(value),
    parseCsv: value => value.trimEnd().split(/\r?\n/).map(line => line.split(",")),
    internalObservationDate: () => "2026-10-22",
    now: () => "2026-10-22T19:00:00.000Z",
    localDateKey: date => date ? date.toISOString().slice(0, 10) : "2026-10-23",
    previousOperatingDateKey: () => "2026-10-22",
    meetingVirRosterCodes: () => ["A1"],
    sourceExpectation: () => "required",
    metricEvidence: value => ({ ...value, verified: ["verified", "known-zero"].includes(value.status) }),
    pruneDatedSnapshots: snapshots => snapshots,
    sourceFileHandle: async name => root.getFileHandle(name),
    writeJson: async (_path, value, _restoreId, writeOptions = {}) => {
      events.push("write");
      if (mode === "write-error") throw new Error("synthetic write denied");
      if (mode === "source-replaced-before-target-write") currentCsv = replacementCsv;
      if (typeof writeOptions.beforeTargetWrite === "function") await writeOptions.beforeTargetWrite();
      durable = structuredClone(value);
    },
    readJson: async () => {
      events.push("readback");
      const result = structuredClone(durable);
      if (mode === "source-replaced-during-readback") currentCsv = replacementCsv;
      if (mode === "readback-mismatch") {
        const key = Object.keys(result.vir.snapshots).find(item => item.startsWith("observation-"));
        result.vir.snapshots[key].store.used = 2;
      }
      return result;
    },
    addHistory: async (...entry) => { events.push("history"); history.push(entry); },
    recordDiagnostic: () => {},
    renderOverviewIntelligence: () => {}
  });
  vm.runInContext(byteCompare + "\n" + sourceDelete + "\n" + parser + "\n" + verification + "\n" + lineage + '\nVIR_NAME_CODES["demo advisor"] = "A1"; this.importVirFile = importVirFile; this.parseVirCsv = parseVirCsv; this.saveVirSnapshot = saveVirSnapshot;',
    context);
  return { context, events, history, model, existing, durable: () => durable, currentSource: () => currentCsv, setCsv(value) { currentCsv = value; } };
}

test("same-date VIR reimports are idempotent and conflicting snapshots fail closed", async () => {
  const f = failedReadbackFixture("success");
  await f.context.importVirFile("synthetic-vir.csv");
  const firstDurable = JSON.stringify(f.durable());
  const firstRuntime = JSON.stringify(f.model.operationalMetrics);
  const writesBeforeConflict = f.events.filter(event => event === "write").length;
  const conflictCsv = [
    "Report Date,2026-10-22",
    "Advisor Name,Total ROs,VIR Printed/Emailed/Texted,VIR Use %",
    "Demo Advisor,3,2,66.67",
    "Synthetic Unknown,1,1,100"
  ].join("\n") + "\n";
  f.setCsv(conflictCsv);
  await assert.rejects(
    f.context.importVirFile("synthetic-conflicting-vir.csv", true),
    /Conflicting VIR report for observation date 2026-10-22/
  );
  assert.equal(JSON.stringify(f.durable()), firstDurable, "a same-store-total advisor conflict must preserve durable authority");
  assert.equal(JSON.stringify(f.model.operationalMetrics), firstRuntime, "a rejected conflict must preserve runtime authority");
  assert.equal(f.events.filter(event => event === "write").length, writesBeforeConflict, "conflict detection must happen before storage mutation");
  assert.equal(f.events.includes("delete-source"), false, "conflicting source must remain available for review");

  f.setCsv([
    "Report Date,2026-10-22",
    "Advisor Name,Total ROs,VIR Printed/Emailed/Texted,VIR Use %",
    "Demo Advisor,4,3,75"
  ].join("\n") + "\n");
  const snapshotCountBeforeEquivalent = Object.keys(f.durable().vir.snapshots).length;
  await f.context.importVirFile("synthetic-equivalent-vir.csv", true);
  assert.equal(Object.keys(f.durable().vir.snapshots).length, snapshotCountBeforeEquivalent, "equivalent reimport must not add another dated snapshot");
  const datedSnapshots = Object.values(f.durable().vir.snapshots).filter(snapshot => snapshot.reportDate === "2026-10-22");
  assert.equal(datedSnapshots.length, 1, "same-date reimports must retain one dated source snapshot");
  assert.equal(datedSnapshots[0].sourceFile, "synthetic-vir.csv", "equivalent reimport must preserve original source lineage");
  assert.equal(f.events.filter(event => event === "write").length, writesBeforeConflict, "equivalent reimport must not rewrite durable data");
  assert.equal(f.events.at(-2), "delete-source", "the equivalent source may be removed only after its retained snapshot is confirmed");
});

test("failed VIR write restores runtime and keeps the source available", async () => {
  const f = failedReadbackFixture("write-error");
  await assert.rejects(f.context.importVirFile("synthetic-vir.csv", true), /synthetic write denied/);
  assert.equal(JSON.stringify(f.model.operationalMetrics), JSON.stringify(f.existing));
  assert.deepEqual(f.events, ["write"]);
  assert.deepEqual(f.history, []);
});

test("mismatched VIR read-back is rejected before history or source deletion", async () => {
  const f = failedReadbackFixture("readback-mismatch");
  await assert.rejects(f.context.importVirFile("synthetic-vir.csv", true), /could not be verified after saving/);
  assert.equal(JSON.stringify(f.model.operationalMetrics), JSON.stringify(f.existing));
  assert.deepEqual(f.events, ["write", "readback"]);
  assert.deepEqual(f.history, []);
  assert.ok(f.durable().vir.snapshots["prior-observation"]);
  assert.ok(Object.keys(f.durable().vir.snapshots).some(key => key.startsWith("observation-")),
    "uncertain candidate bytes remain available for controlled recovery");
});

test("VIR cleanup retains a same-named source whose bytes changed during durable read-back", async () => {
  const f = failedReadbackFixture("source-replaced-during-readback");
  await assert.rejects(
    f.context.importVirFile("synthetic-vir.csv", true),
    /synthetic-vir\.csv changed while it was being checked and was left in place/
  );
  assert.match(f.currentSource(), /Report Date,2026-10-23/,
    "the newer source remains available for its own import");
  assert.ok(Object.values(f.durable().vir.snapshots).some(snapshot => snapshot.reportDate === "2026-10-22"),
    "the verified imported observation remains durably saved");
  assert.equal(f.events.includes("delete-source"), false,
    "cleanup must not remove a replacement file that was not imported");
  assert.equal(f.history.some(([type]) => type === "source-deleted"), false,
    "no deletion history is recorded for the retained replacement");
});

test("VIR replacement before the durable target write preserves old snapshot and leaves new source for review", async () => {
  const f = failedReadbackFixture("source-replaced-before-target-write");
  await assert.rejects(
    f.context.importVirFile("synthetic-vir.csv", true),
    /VIR source changed before durable write; no durable Workspace update occurred/
  );
  assert.match(f.currentSource(), /Report Date,2026-10-23/,
    "the replacement source remains available for its own import");
  assert.deepEqual(f.durable().operationalMetrics, f.existing,
    "the uncommitted candidate must not replace the previously authoritative Workspace snapshot");
  assert.deepEqual(f.events, ["write"], "read-back, history, and cleanup stop before target write");
  assert.deepEqual(f.history, [], "no history is recorded for an uncommitted VIR candidate");
});
