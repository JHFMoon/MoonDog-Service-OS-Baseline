"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const labelsStart = app.indexOf("  function sourceStatusLabel(evidence)");
const labelsEnd = app.indexOf("  function advisorNextWin(", labelsStart);
const renderStart = app.indexOf("const meetingSourceStates=", labelsEnd);
const renderEnd = app.indexOf("; view.querySelector(\"#meetingV3Gross\")", renderStart);
assert.ok(labelsStart >= 0 && labelsEnd > labelsStart, "production source status labels exist");
assert.ok(renderStart > labelsEnd && renderEnd > renderStart, "production Meeting health summary exists");

function renderMeetingHealth(evidenceByKey) {
  const healthNode = { textContent: "" };
  const context = vm.createContext({
    Date,
    Intl,
    freshness: require("../assets/freshness.js"),
    latest: { periodEnd: "2026-12-07" },
    shortCoverage: value => value,
    sourceFreshness: key => evidenceByKey[key],
    view: { querySelector: () => healthNode },
  });
  const productionLabels = app.slice(labelsStart, labelsEnd);
  const productionRender = app.slice(renderStart, renderEnd);
  vm.runInContext(productionLabels + "\n" + productionRender, context);
  return healthNode.textContent;
}

test("Meeting exposes conflict, unsupported, stale, and missing source states in its displayed health summary", () => {
  const summary = renderMeetingHealth({
    sapr: { label: "SAPR", status: "current", loaded: true, safeForCurrent: true, periodEnd: "2026-12-07" },
    csi: { label: "CSI", status: "conflicting", loaded: true, reason: "Synthetic source conflict", periodEnd: "2026-12-06" },
    menu: { label: "Menu Sales", status: "invalid", loaded: true, reason: "Unsupported synthetic report layout", periodEnd: "2026-12-05" },
    vir: { label: "VIR", status: "stale", loaded: true, periodEnd: "2026-11-01" },
  });

  assert.match(summary, /SAPR CURRENT/);
  assert.match(summary, /CSI CONFLICT · REVIEW REQUIRED/);
  assert.match(summary, /MENU SALES UNSUPPORTED FORMAT · REVIEW REQUIRED/);
  assert.match(summary, /VIR LOADED BUT STALE · NEEDS UPDATING/);
  assert.doesNotMatch(summary, /LOADED · NEEDS UPDATING/);

  const missingSummary = renderMeetingHealth({
    sapr: { label: "SAPR", status: "current", loaded: true, safeForCurrent: true, periodEnd: "2026-12-07" },
    csi: { label: "CSI", status: "current", loaded: true, safeForCurrent: true, periodEnd: "2026-12-06" },
    menu: { label: "Menu Sales", status: "current", loaded: true, safeForCurrent: true, periodEnd: "2026-12-05" },
    vir: { label: "VIR", status: "missing", loaded: false },
  });
  assert.match(missingSummary, /VIR MISSING/);
});
