"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto").webcrypto;
const sameByteContent = (left, right) => Buffer.from(left).equals(Buffer.from(right));
const syntheticSha256 = require("./helpers/synthetic-sha256.cjs");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const first = app.indexOf("  async function importCsiFile(");
const last = app.indexOf("  const isoCell =", first);
assert.ok(first >= 0 && last > first, "Production CSI importer must exist");
const importer = app.slice(first, last);
const digestStart = app.indexOf("  async function sha256(");
const digestEnd = app.indexOf("  async function readFileBytes(", digestStart);
assert.ok(digestStart >= 0 && digestEnd > digestStart, "Production SHA-256 helper must exist");
const digestHelper = app.slice(digestStart, digestEnd);
const fingerprintStart = app.indexOf("  function csiMetricSnapshotPayload(");
const fingerprintEnd = app.indexOf("\n  function parseCsiRows(", fingerprintStart);
assert.ok(fingerprintStart >= 0 && fingerprintEnd > fingerprintStart, "Production CSI metric fingerprint helper must exist");
const fingerprintHelper = app.slice(fingerprintStart, fingerprintEnd);

function fixture(mode = "verified", options = {}) {
  let currentMode = mode;
  const previous = {
    csi: {
      surveys: {"prior-01": {id: "prior-01", surveyDate: "2026-10-19", score: 10, lastSeenAt: "earlier", extensionRecordIds: ["ex-1"]}},
      imports: [{sourceFile: "old-synthetic.csv"}],
      lastSuccessfulRefreshAt: "old-time",
      lastSuccessfulRefreshDate: "2026-10-19"
    },
    anotherFamily: {snapshots: {"2026-10-20": {count: 3}}},
    updatedAt: "old-time"
  };
  const parsed = {
    surveys: {
      "new-02": {id: "new-02", surveyDate: "2026-10-21", score: 9, extensionRecordIds: ["ex-2"]},
      "prior-01": {id: "prior-01", surveyDate: "2026-10-19", score: 7, extensionRecordIds: ["ex-3"]}
    },
    coverageStart: "2026-10-19", coverageEnd: "2026-10-21",
    scopeStart: "2026-10-19", scopeEnd: "2026-10-21",
    scopeVerified: true, unresolvedAdvisorCount: 0
  };
  const model = {operationalMetrics: structuredClone(previous)};
  const events = [];
  const history = [], correctionPrompts = [];
  let persisted = structuredClone(previous);
  let sourceContent = "synthetic CSV";
  const ctx = {
    model, structuredClone, crypto, TextEncoder, TextDecoder, sameByteContent, now: () => "2026-10-21T15:00:00Z",
    localDateKey: () => "2026-10-21",
    OPERATIONAL_METRICS_PATH: ["data", "operational-metrics.json"],
    sourceFileHandle: async () => ({getFile: async () => ({arrayBuffer: async () => {
      if(options.onReadFile)options.onReadFile(model);
      return new TextEncoder().encode(sourceContent).buffer;
    }})}),
    parseCsiCsv: () => structuredClone(parsed),
    npsSummary: surveys => ({responseCount: Object.keys(surveys).length}),
    freshness: {validDateKey: require("../assets/freshness.js").validDateKey, addDays: (_date, days) => days === -730 ? "2024-10-21" : "unexpected"},
    writeJson: async (_path, data) => {
      events.push("write");
      if (currentMode === "write-denied") throw Error("synthetic write denied");
      persisted = structuredClone(data);
      if (options.replaceSourceAfterWrite) sourceContent = "synthetic TSV";
      if (options.afterPersist) await options.afterPersist(model);
    },
    readJson: async () => {
      events.push("read");
      if (currentMode === "read-denied") throw Error("synthetic read denied");
      if (currentMode === "stale") return structuredClone(previous);
      const data = structuredClone(persisted);
      if (currentMode === "survey-mismatch") data.csi.surveys["new-02"].score = 4;
      if (currentMode === "prior-survey-lost") delete data.csi.surveys["prior-01"];
      if (currentMode === "refresh-mismatch") data.csi.lastSuccessfulRefreshDate = "2026-10-20";
      if (currentMode === "lineage-mismatch") data.csi.imports = [];
      if (currentMode === "other-family-lost") delete data.anotherFamily;
      return data;
    },
    addHistory: async (kind, summary, details) => {
      events.push("history:" + kind);
      history.push({ kind, summary, details: structuredClone(details) });
    },
    removeSourceEntry: async () => events.push("source-deleted"),
    window:{confirm:message=>{correctionPrompts.push(String(message));return currentMode!=="correction-declined";}},
    removeSourceEntryWithByteGuard: async (_name, expected) => {
      if (!Buffer.from(expected).equals(Buffer.from(new TextEncoder().encode(sourceContent))))
        throw Error("synthetic source changed during cleanup");
      events.push("source-deleted");
    },
    status: (_message, kind) => events.push("status:" + kind),
    renderAll: () => events.push("render-all"),
    renderMeeting: () => events.push("render-meeting")
  };
  vm.runInNewContext(digestHelper + "\n" + fingerprintHelper + "\n" + importer + "\nthis.importCsiForTest = importCsiFile;", ctx);
  return {run: deleteSource => ctx.importCsiForTest("synthetic-csi.csv", deleteSource),
    events, history, model, previous, parsed, correctionPrompts, persisted: () => persisted, setMode: next => { currentMode = next; }};
}

test("CSI importer verifies the entire saved payload before success and source deletion", async () => {
  const f = fixture();
  await f.run(true);
  assert.deepEqual(f.events, ["write", "read", "history:csi-import", "source-deleted",
    "history:source-deleted", "status:success", "render-all", "render-meeting"]);
  assert.equal(f.persisted().csi.surveys["prior-01"].score, 7);
  assert.deepEqual(f.persisted().csi.surveys["prior-01"].extensionRecordIds, ["ex-1", "ex-3"]);
});

test("CSI import persists the exact source-file digest in durable lineage and history", async () => {
  const f = fixture();
  const expected = await syntheticSha256(new TextEncoder().encode("synthetic CSV"));
  await f.run(false);
  assert.equal(f.persisted().csi.imports.at(-1).sourceSha256, expected);
  assert.equal(f.history.find(item => item.kind === "csi-import").details.sourceSha256, expected);
});

test("CSI cleanup retains a same-size replacement made after the verified write", async () => {
  const f = fixture("verified", {replaceSourceAfterWrite:true});
  await assert.rejects(f.run(true), /synthetic source changed during cleanup/);
  assert.equal(f.persisted().csi.surveys["new-02"].score, 9, "the imported snapshot had already passed full durable readback");
  assert.ok(f.events.includes("history:csi-import"), "the verified import remains recorded");
  assert.ok(!f.events.includes("source-deleted"), "a replacement source is never deleted by name");
  assert.ok(!f.events.includes("history:source-deleted"), "cleanup history is absent for retained replacement bytes");
});

for (const [mode, pattern] of [
  ["write-denied", /synthetic write denied/],
  ["read-denied", /synthetic read denied/],
  ["stale", /could not be verified/],
  ["survey-mismatch", /could not be verified/],
  ["prior-survey-lost", /could not be verified/],
  ["refresh-mismatch", /could not be verified/],
  ["lineage-mismatch", /could not be verified/],
  ["other-family-lost", /could not be verified/]
]) {
  test("CSI import fails closed for " + mode, async () => {
    const f = fixture(mode);
    await assert.rejects(f.run(true), pattern);
    assert.deepEqual(f.model.operationalMetrics, f.previous, "Trusted metrics restored in runtime");
    assert.equal(f.events.filter(e => e.startsWith("history:")).length, 0);
    assert.ok(!f.events.includes("source-deleted"), "Original CSI source retained");
    assert.ok(!f.events.includes("status:success"), "No false saved status");
    assert.ok(!f.events.includes("render-all"), "No unverified metric refresh");
  });
}

test("reimporting the same CSI source keeps survey state idempotent", async () => {
  const f = fixture();
  await f.run(false);
  await f.run(false);
  const saved = f.persisted();
  assert.deepEqual(Object.keys(saved.csi.surveys).sort(), ["new-02", "prior-01"]);
  assert.deepEqual(saved.csi.surveys["prior-01"].extensionRecordIds, ["ex-1", "ex-3"]);
  assert.deepEqual(saved.csi.surveys["new-02"].extensionRecordIds, ["ex-2"]);
  assert.equal(saved.csi.imports.length, 3, "each verified import keeps its audit event");
  assert.equal(f.events.filter(event => event === "history:csi-import").length, 2);
});

test("a failed CSI reimport preserves the prior verified state and leaves its source undeleted", async () => {
  const f = fixture();
  await f.run(false);
  const firstVerified = structuredClone(f.model.operationalMetrics);
  const firstDurable = structuredClone(f.persisted());
  f.setMode("write-denied");
  await assert.rejects(f.run(true), /synthetic write denied/);
  assert.deepEqual(structuredClone(f.model.operationalMetrics), firstVerified);
  assert.deepEqual(f.persisted(), firstDurable);
  assert.equal(f.events.filter(event => event === "history:csi-import").length, 1,
    "failed reimport must not create a success history event");
  assert.ok(!f.events.includes("source-deleted"), "failed reimport retains the source report");
  assert.equal(f.events.filter(event => event === "status:success").length, 1,
    "failed reimport adds no second success status");
});

test("actual CSI importer is syntax-valid and uses full readback comparison", () => {
  new vm.Script(app);
  assert.match(importer, /candidate = structuredClone\(priorMetrics\)/);
  assert.match(importer, /JSON\.stringify\(check\) !== JSON\.stringify\(candidate\)/);
  assert.match(importer, /Object\.assign\(priorMetrics\.csi, candidate\.csi\)/);
});


test("cumulative CSI metric corrections retain period provenance in durable import history", async () => {
  const f = fixture();
  await f.run(false);
  const first = f.history[0];
  assert.equal(first.kind, "csi-import");
  assert.match(first.summary, /revised 1 previously imported metric response/);
  assert.equal(first.details.fileName, "synthetic-csi.csv");
  assert.equal(first.details.sourcePeriodStart, "2026-10-19");
  assert.equal(first.details.sourcePeriodEnd, "2026-10-21");
  assert.equal(first.details.sourceScopeVerified, true);
  assert.equal(first.details.revisedMetricSurveyCount, 1);
  assert.equal(JSON.stringify(first.details).includes("prior-01"), false,
    "audit provenance must not copy survey identifiers");
  assert.equal(JSON.stringify(first.details).includes('"score"'), false,
    "audit provenance records a correction count, not response values");

  await f.run(false);
  assert.deepEqual(f.history.map(entry => entry.details.revisedMetricSurveyCount), [1, 0],
    "the repeated same cumulative export is idempotent and creates no false correction");
  assert.equal(f.history[1].details.sourcePeriodEnd, "2026-10-21");
});


test("CSI source period and survey metrics stay unchanged throughout a delayed verified write", async () => {
  let release;
  let beganWrite;
  const entered = new Promise(resolve => { beganWrite = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  const f = fixture("verified", {afterPersist: async () => { beganWrite(); await hold; }});
  const original = f.model.operationalMetrics;
  const csi = original.csi;
  const before = structuredClone(original);
  const pending = f.run(true);
  await entered;
  assert.strictEqual(f.model.operationalMetrics, original);
  assert.strictEqual(f.model.operationalMetrics.csi, csi);
  assert.deepEqual(f.model.operationalMetrics, before, "unverified source values are not visible to Home or Meeting");
  assert.equal(f.events.some(x => x.startsWith("history:")), false);
  assert.equal(f.events.includes("source-deleted"), false);
  release();
  await pending;
  assert.strictEqual(f.model.operationalMetrics, original);
  assert.strictEqual(f.model.operationalMetrics.csi, csi);
  assert.deepEqual(structuredClone(f.model.operationalMetrics), f.persisted());
  assert.equal(csi.imports.length, 2);
  assert.equal(f.events.includes("source-deleted"), true);
});

test("CSI write/readback cannot publish a snapshot from a superseded Workspace", async () => {
  const f=fixture("verified",{afterPersist: async model => {model.root={name:"replacement synthetic Workspace"};}});
  const original=f.model.operationalMetrics,prior=structuredClone(original);
  await assert.rejects(f.run(true), /CSI source authority changed during durable verification/);
  assert.strictEqual(f.model.operationalMetrics, original);
  assert.deepEqual(f.model.operationalMetrics,prior);
  assert.equal(f.events.some(x => x.startsWith("history:")),false);
  assert.equal(f.events.includes("source-deleted"),false);
});

test("CSI import does not erase a newer live source update while its disk write waits", async () => {
  const f=fixture("verified",{afterPersist: async model => {
    model.operationalMetrics.anotherFamily.snapshots["2026-10-22"]={count:9};
  }});
  const original=f.model.operationalMetrics;
  await assert.rejects(f.run(true), /CSI source authority changed during durable verification/);
  assert.strictEqual(f.model.operationalMetrics,original);
  assert.equal(f.model.operationalMetrics.anotherFamily.snapshots["2026-10-22"].count,9);
  assert.equal(f.model.operationalMetrics.csi.imports.length,1);
  assert.equal(f.events.some(x => x.startsWith("history:")),false);
  assert.equal(f.events.includes("source-deleted"),false);
});

test("CSI source file read cannot import into a replacement Workspace", async () => {
  const f=fixture("verified",{onReadFile:model=>{model.root={name:"another synthetic Workspace"};}});
  const previous=structuredClone(f.model.operationalMetrics);
  await assert.rejects(f.run(true),/CSI source authority changed during report preparation/);
  assert.deepEqual(f.model.operationalMetrics,previous);
  assert.deepEqual(f.events.filter(x=>x==="write"),[]);
  assert.equal(f.events.some(x=>x.startsWith("history:")),false);
  assert.equal(f.events.includes("source-deleted"),false);
});

test("declined CSI metric correction performs no write, history, source deletion, or state mutation",async()=>{
  const f=fixture("correction-declined");
  await assert.rejects(f.run(true),/CSI metric corrections were not approved/);
  assert.equal(f.correctionPrompts.length,1);
  assert.match(f.correctionPrompts[0],/1 previously imported scoring response/);
  assert.doesNotMatch(f.correctionPrompts[0],/prior-01|new-02|score/i);
  assert.deepEqual(f.model.operationalMetrics,f.previous);
  assert.deepEqual(f.persisted(),f.previous);
  assert.deepEqual(f.events,[],"decline stops before durable write or history creation");
  assert.deepEqual(f.history,[]);
});
