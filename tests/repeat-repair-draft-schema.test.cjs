"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const readSource = require("./helpers/read-source.cjs");

const source = fs.readFileSync(path.join(__dirname, "..", "assets", "repeat-repair-review.js"), "utf8");
const app = readSource(path.join(__dirname, "..", "assets", "app.js"));
function service() {
  let id = 0;
  const context = vm.createContext({
    Date, Math, String, Object, Array, Set, Error,
    crypto: { randomUUID: () => `synthetic-case-${++id}` }
  });
  vm.runInContext(source, context);
  return context.MoonDogRepeatRepairReview;
}
function intake(concernDiscriminator, fields = {}) {
  return {
    intakeDate: "2026-12-16", currentRo: "SYN-RO-100", currentLine: "1",
    concernDiscriminator, advisorCode: "SYN-ADV-1", currentTechnicianCode: "",
    previousRo: "", previousTechnicianCode: "", previousRepairDate: "",
    priorLinkStatus: "unknown", visitCount: "unknown", concern: "Synthetic concern",
    previousConcern: "", ...fields
  };
}

test("repeat-repair drafts keep same-RO concerns separate and duplicate saves idempotent", async () => {
  const review = service();
  let durable = { schemaVersion: 1, records: [] };
  async function save(input) {
    const result = await review.saveDraft(input, {
      state: durable, storeCode: "SYN-STORE-A", now: "2026-12-16T18:00:00.000Z",
      persist: async next => { durable = JSON.parse(JSON.stringify(next)); }
    });
    return result.record;
  }

  const first = await save({ intake: intake("concern-a", {
    customer: "Synthetic Customer A", vinOrStock: "SYN-STOCK-A"
  }) });
  const second = await save({ intake: intake("concern-b", { concern: "Different synthetic concern" }) });
  assert.equal(durable.repeatRepairReviews.cases.length, 2);
  assert.notEqual(first.caseId, second.caseId);
  assert.equal(first.intake.customerLocalOnly, "Synthetic Customer A");
  assert.equal(first.intake.vinOrStockLocalOnly, "SYN-STOCK-A");
  assert.equal(first.intake.priorLinkStatus, "unknown");
  assert.equal(first.intake.currentTechnicianCode, "");
  assert.equal(first.technician.verification, "unknown");
  assert.equal(first.manager.classification, "pending");
  assert.equal(first.manager.cause, "unknown");

  const repeated = await save({
    intake: intake("concern-a", { concern: "Updated synthetic concern" }),
    manager: { cause: "part-failure", correctiveAction: "Synthetic corrective step" },
    storeCode: "UNTRUSTED-INPUT-STORE"
  });
  assert.equal(durable.repeatRepairReviews.cases.length, 2, "saving the same store/RO/concern updates the draft");
  assert.equal(repeated.caseId, first.caseId);
  assert.equal(repeated.createdAt, first.createdAt);
  assert.equal(repeated.manager.cause, "part-failure");
  assert.equal(repeated.intake.concern, "Updated synthetic concern");
  assert.equal(repeated.storeCode, "SYN-STORE-A", "scope comes from the connected Workspace, not draft input");
  assert.equal(repeated.customerCopyToTrends, undefined, "local intake fields are not copied into trend fields");

  const afterRestart = JSON.parse(JSON.stringify(durable));
  assert.equal(review.listDrafts(afterRestart, "SYN-STORE-A").length, 2);
  assert.equal(review.listDrafts(afterRestart, "SYN-STORE-B").length, 0);
  assert.equal(review.safeCollection(afterRestart.repeatRepairReviews).cases.length, 2);
});

test("repeat-repair draft rejects missing store/RO/concern and leaves state intact on save failure", async () => {
  const review = service();
  const original = { schemaVersion: 1, records: [{ id: "synthetic-existing" }] };
  await assert.rejects(review.saveDraft({ intake: intake("concern-a") }, {
    state: original, storeCode: "", persist: async () => {}
  }), /store's identity/);
  await assert.rejects(review.saveDraft({ intake: { concernDiscriminator: "concern-a" } }, {
    state: original, storeCode: "SYN-STORE-A", persist: async () => {}
  }), /current RO/);
  await assert.rejects(review.saveDraft({ intake: { currentRo: "SYN-RO-100" } }, {
    state: original, storeCode: "SYN-STORE-A", persist: async () => {}
  }), /short identifier/);
  await assert.rejects(review.saveDraft({ intake: intake("concern-a") }, {
    state: original, storeCode: "SYN-STORE-A", persist: async () => { throw new Error("Synthetic write denied"); }
  }), /Synthetic write denied/);
  assert.deepEqual(original, { schemaVersion: 1, records: [{ id: "synthetic-existing" }] });
});

test("Open RO prefill and saved link must match a record in the current store Workspace", async () => {
  const review = service();
  const localState = {
    records: [{ id: "synthetic-open-ro-1", ro: "SYN-RO-200", lineNumber: "3",
      advisorCode: "SYN-ADV-2", customer: "Synthetic Customer B", vinOrStock: "SYN-STOCK-B" }]
  };
  const prefill = review.prefillFromOpenRo(localState, "synthetic-open-ro-1", {
    storeCode: "SYN-STORE-A", intakeDate: "2026-12-16", concernDiscriminator: "concern-brake"
  });
  assert.equal(prefill.link.sourceRecordId, "synthetic-open-ro-1");
  assert.equal(prefill.intake.currentRo, "SYN-RO-200");
  assert.equal(prefill.intake.currentLine, "3");
  assert.equal(prefill.intake.advisorCode, "SYN-ADV-2");
  assert.equal(prefill.intake.customer, "Synthetic Customer B");
  assert.equal(prefill.intake.vinOrStock, "SYN-STOCK-B");

  let durable;
  const result = await review.saveDraft(prefill, {
    state: localState, storeCode: "SYN-STORE-A", openRoRecords: localState.records,
    now: "2026-12-16T18:00:00.000Z", persist: async value => { durable = JSON.parse(JSON.stringify(value)); }
  });
  assert.equal(result.record.link.kind, "open-ro");
  assert.equal(result.record.link.sourceStoreCode, "SYN-STORE-A");
  assert.throws(() => review.prefillFromOpenRo({ records: [] }, "synthetic-open-ro-1", {
    storeCode: "SYN-STORE-B", concernDiscriminator: "concern-brake"
  }), /existing RO from this connected Workspace/);
  await assert.rejects(review.saveDraft({ ...prefill, link: { kind: "open-ro", sourceRecordId: "foreign-ro" } }, {
    state: localState, storeCode: "SYN-STORE-A", openRoRecords: localState.records, persist: async () => {}
  }), /existing RO from this connected Workspace/);
  assert.equal(durable.repeatRepairReviews.cases[0].link.sourceRecordId, "synthetic-open-ro-1");
});

test("manager summary uses case counts, keeps cause unknown separate, and leaves unresolved cases visible", async () => {
  const review = service();
  let state = { records: [] };
  const save = async (ro, discriminator, status, classification, cause, intakeDate, currentTech, previousTech) => {
    const input = {
      status,
      intake: { currentRo: ro, concernDiscriminator: discriminator, intakeDate,
        currentTechnicianCode: currentTech, previousTechnicianCode: previousTech, priorLinkStatus: "unknown" },
      manager: { classification, cause, reviewer: "Synthetic Manager", reviewedAt: intakeDate }
    };
    const result = await review.saveCase(input, {
      state, storeCode: "SYN-STORE-A", now: `${intakeDate}T12:00:00.000Z`, persist: async next => { state = next; }
    });
    return result.record;
  };
  await save("SYN-RO-301", "brakes", "awaiting-manager", "confirmed-repeat", "part-failure", "2026-12-16", "SYN-TECH-1", "");
  await save("SYN-RO-302", "noise", "awaiting-action", "confirmed-repeat", "parts-process", "2026-12-01", "", "SYN-TECH-2");
  await save("SYN-RO-303", "unrelated", "awaiting-manager", "unrelated", "unknown", "2026-11-20", "SYN-TECH-3", "");
  await save("SYN-RO-304", "pending", "draft", "pending", "unknown", "2026-10-01", "", "");
  const result = review.summary(state, "SYN-STORE-A", "2026-12-16");
  assert.equal(result.awaitingReviewOrAction, 4);
  assert.equal(result.confirmedRepeatCases, 2);
  assert.equal(result.causeMix["part-failure"], 1);
  assert.equal(result.causeMix["parts-process"], 1);
  assert.equal(result.causeMix.unknown, 2, "unknown/unclassified causes stay visible as their own category");
  assert.equal(result.caseCounts30Days, 3);
  assert.equal(result.caseCounts90Days, 4);
  assert.equal(result.trendBasis, "Case counts by intake date; no rate or closed-job denominator.");
  assert.equal(result.comebackRate, undefined);
  assert.ok(result.cases.some(item => item.manager.classification === "pending"), "pending cases remain in the drilldown queue");
  assert.equal(result.cases.find(item => item.intake.currentRo === "SYN-RO-301").intake.previousTechnicianCode, "");
  assert.equal(result.cases.find(item => item.intake.currentRo === "SYN-RO-302").intake.currentTechnicianCode, "");
  assert.throws(() => review.upsertDraft(state.repeatRepairReviews, {
    status: "closed", intake: { currentRo: "SYN-RO-305", concernDiscriminator: "pending" }, manager: { classification: "pending" }
  }, { storeCode: "SYN-STORE-A" }), /Resolve manager classification/);
  assert.throws(() => review.upsertDraft(state.repeatRepairReviews, {
    status: "closed", intake: { currentRo: "SYN-RO-305", concernDiscriminator: "unattributed" },
    manager: { classification: "unrelated", reviewer: "", reviewedAt: "" }
  }, { storeCode: "SYN-STORE-A" }), /manager reviewer and review date/);
  assert.throws(() => review.upsertDraft(state.repeatRepairReviews, {
    status: "awaiting-manager", intake: { currentRo: "SYN-RO-306", concernDiscriminator: "unreviewed" },
    manager: { classification: "confirmed-repeat" }
  }, { storeCode: "SYN-STORE-A" }), /manager reviewer and review date/);
  assert.throws(() => review.upsertDraft(state.repeatRepairReviews, {
    status: "awaiting-manager", intake: { currentRo: "SYN-RO-307", concernDiscriminator: "unattributed-tech" },
    technician: { verification: "yes" }, manager: { classification: "pending" }
  }, { storeCode: "SYN-STORE-A" }), /technician reviewer and review date/);
  assert.throws(() => review.upsertDraft(state.repeatRepairReviews, {
    status: "closed", intake: { currentRo: "SYN-RO-308", concernDiscriminator: "missing-close-date" },
    manager: { classification: "unrelated", reviewer: "Synthetic Manager", reviewedAt: "2026-12-16" }
  }, { storeCode: "SYN-STORE-A" }), /closeout date/);
});

test("a draft classification is not counted as a manager-confirmed repeat or attributed cause", () => {
  const review = service();
  const draft = review.upsertDraft(null, {
    status: "draft",
    intake: { currentRo: "SYN-RO-308", concernDiscriminator: "unreviewed-draft", intakeDate: "2026-02-30" },
    manager: { classification: "confirmed-repeat", cause: "workmanship" }
  }, { storeCode: "SYN-STORE-A", now: "2026-12-16T12:00:00.000Z" });
  const result = review.summary({ repeatRepairReviews: draft.collection }, "SYN-STORE-A", "2026-12-16");
  assert.equal(draft.record.intake.intakeDate, "", "invalid dates remain unknown rather than entering 30/90-day counts");
  assert.equal(result.caseCounts30Days, 0);
  assert.equal(result.caseCounts90Days, 0);
  assert.equal(result.confirmedRepeatCases, 0);
  assert.equal(result.causeMix.workmanship, 0);
  assert.equal(result.causeMix.unknown, 1, "an unreviewed draft remains unknown until manager attribution is recorded");
});

test("confirmed-repeat coaching groups 30/90-day counts by prior tech and manager cause within one store", async () => {
  const review = service();
  let state = { records: [] };
  const save = async (storeCode, ro, date, classification, cause, priorTech, currentTech) => {
    const result = await review.saveCase({
      status: classification === "pending" ? "awaiting-manager" : "awaiting-action",
      intake: { currentRo: ro, concernDiscriminator: "synthetic-concern", intakeDate: date,
        previousTechnicianCode: priorTech, currentTechnicianCode: currentTech },
      manager: { classification, cause, reviewer: classification === "pending" ? "" : "Synthetic Manager",
        reviewedAt: classification === "pending" ? "" : date }
    }, { state, storeCode, now: `${date}T12:00:00.000Z`, persist: async next => { state = next; } });
    return result.record;
  };
  const recentOne = await save("SYN-STORE-A", "SYN-RO-501", "2026-12-16", "confirmed-repeat", "workmanship", "SYN-TECH-P1", "SYN-TECH-C1");
  const recentTwo = await save("SYN-STORE-A", "SYN-RO-502", "2026-12-01", "confirmed-repeat", "workmanship", "SYN-TECH-P1", "SYN-TECH-C2");
  const unknownPrior = await save("SYN-STORE-A", "SYN-RO-503", "2026-12-10", "confirmed-repeat", "parts-process", "", "SYN-TECH-P1");
  const older = await save("SYN-STORE-A", "SYN-RO-504", "2026-11-10", "confirmed-repeat", "diagnosis", "SYN-TECH-P2", "SYN-TECH-C3");
  await save("SYN-STORE-A", "SYN-RO-505", "2026-12-14", "pending", "unknown", "SYN-TECH-P1", "SYN-TECH-C1");
  await save("SYN-STORE-A", "SYN-RO-506", "2026-12-13", "unrelated", "other", "SYN-TECH-P1", "SYN-TECH-C1");
  await save("SYN-STORE-B", "SYN-RO-507", "2026-12-12", "confirmed-repeat", "workmanship", "SYN-TECH-P1", "SYN-TECH-C1");

  const result = review.summary(state, "SYN-STORE-A", "2026-12-16");
  const recent = result.confirmedRepeatByPriorTechnicianAndCause.last30Days;
  const ninety = result.confirmedRepeatByPriorTechnicianAndCause.last90Days;
  const lookup = (groups, tech, cause) => groups.find(group => group.priorTechnicianCode === tech && group.cause === cause);
  const p1Workmanship = lookup(recent, "SYN-TECH-P1", "workmanship");
  assert.equal(p1Workmanship.count, 2, "different current technicians do not split prior-tech counts");
  assert.deepEqual([...p1Workmanship.caseIds], [recentOne.caseId, recentTwo.caseId]);
  assert.equal(lookup(recent, "", "parts-process").count, 1, "unknown prior technician and parts/process stay explicit");
  assert.equal(lookup(recent, "SYN-TECH-P2", "diagnosis"), undefined, "36-day-old confirmed repeats are outside 30 days");
  assert.equal(lookup(ninety, "SYN-TECH-P2", "diagnosis").caseIds[0], older.caseId);
  assert.equal(ninety.reduce((sum, group) => sum + group.count, 0), 4,
    "pending, unrelated, and another Workspace's cases do not enter confirmed-repeat counts");
  assert.equal(result.caseCounts30Days, 5, "all recent intake counts remain separate from confirmed repeats");
  assert.equal(result.confirmedRepeatCases, 4, "overall confirmed repeat count is separate from rolling counts");
  assert.ok(!JSON.stringify(result.confirmedRepeatByPriorTechnicianAndCause).includes("SYN-TECH-C1"),
    "groups never attribute counts to the current technician");
});

test("dashboard binds draft saves to the connected Workspace and durable state writer", () => {
  assert.match(app, /saveRepeatRepairDraft:\s*async input/);
  assert.match(app, /MoonDogRepeatRepairReview\.saveDraft\(input/);
  assert.match(app, /MoonDogRepeatRepairReview\.prefillFromOpenRo\(/);
  assert.match(app, /openRoRecords: priorState\.records/);
  assert.match(app, /storeCode, now: now\(\)/);
  assert.match(app, /await saveState\("Saved repeat-repair review draft", priorState\)/);
  assert.match(app, /addHistory\("repeat-repair-review", "Saved repeat-repair review"/);
  assert.match(app, /caseId: saved\.record\.caseId, workflowStatus: saved\.record\.status/);
  assert.match(app, /if \(!model\.root\) throw new Error\("Connect this store's Workspace/);
  assert.match(app, /MoonDogRepeatRepairUI\?\.render\?\.\(\)/);
  const ui = fs.readFileSync(path.join(__dirname, "..", "assets", "repeat-repair-ui.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "assets", "repeat-repair-review.css"), "utf8");
  assert.match(ui, /caseId: \$\("repeatRepairExisting"\)\.value \|\| currentId/);
  assert.match(html, /data-view="repeat-repair"/);
  assert.match(html, /id="repeatRepairConfirmedGroups"/);
  assert.match(ui, /selectedBreakdown/);
  assert.match(ui, /renderCases\(fresh\)/, "selecting a summary group narrows the manager case list");
  assert.match(html, /<details id="rrTechStage"/);
  assert.match(html, /<details id="rrManagerStage"/);
  assert.match(html, /Customer · local only/);
  assert.match(html, /External technician filing needed · manual only/);
  assert.match(css, /@media\(max-width:560px\)/, "the intake collapses to a single-column portrait layout");
  assert.doesNotMatch(ui, /\bfetch\s*\(|XMLHttpRequest|sendBeacon/, "the review UI has no outbound transport");
});

test("Repeat Repair runtime stays inside the updater-authorized file catalog", () => {
  const catalog = JSON.parse(app.match(/const HANDOFF_RUNTIME_PATHS=(\[[^;]+\]);/s)[1]);
  const engine = fs.readFileSync(path.join(__dirname, "..", "assets", "daily-engine.js"), "utf8");
  const dailyOps = fs.readFileSync(path.join(__dirname, "..", "assets", "daily-ops.js"), "utf8");
  const dailyOpsCss = fs.readFileSync(path.join(__dirname, "..", "assets", "daily-ops.css"), "utf8");
  const reviewSource = fs.readFileSync(path.join(__dirname, "..", "assets", "repeat-repair-review.js"), "utf8").trim();
  const uiSource = fs.readFileSync(path.join(__dirname, "..", "assets", "repeat-repair-ui.js"), "utf8").trim();
  const cssSource = fs.readFileSync(path.join(__dirname, "..", "assets", "repeat-repair-review.css"), "utf8").trim();
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const repairCatalog = fs.readFileSync(path.join(__dirname, "..", "repair-moondog.html"), "utf8");
  for (const newPath of ["assets/repeat-repair-review.js", "assets/repeat-repair-ui.js", "assets/repeat-repair-review.css"]) {
    assert.equal(catalog.includes(newPath), false, `${newPath} must not become a new updater path`);
    assert.equal(html.includes(`<script src="${newPath}">`), false);
    assert.equal(html.includes(`<link rel="stylesheet" href="${newPath}">`), false);
    assert.equal(repairCatalog.includes(`"${newPath}"`), false);
  }
  assert.ok(catalog.includes("assets/daily-engine.js") && catalog.includes("assets/daily-ops.js") &&
    catalog.includes("assets/daily-ops.css"), "the existing approved runtime files carry the feature");
  assert.ok(engine.includes(reviewSource), "review service source is mirrored into the approved runtime engine");
  assert.ok(dailyOps.includes(uiSource), "review UI source is mirrored into the approved runtime UI");
  assert.ok(dailyOpsCss.includes(cssSource), "review styles are mirrored into the approved runtime stylesheet");
});
