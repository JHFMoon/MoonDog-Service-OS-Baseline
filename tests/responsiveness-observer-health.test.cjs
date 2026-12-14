"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const start = app.indexOf("  // Privacy-safe performance evidence: no source files or business identifiers.");
const end = app.indexOf("  const BUILD_DATE =", start);
assert.ok(start >= 0 && end > start, "production startup responsiveness probe exists");
const productionProbe = app.slice(start, end);

function capture(observer) {
  const context = vm.createContext({ Date, ...(observer ? { PerformanceObserver: observer } : {}) });
  vm.runInContext(productionProbe, context);
  return { snapshot: () => context.__moondogResponsiveness.snapshot() };
}

test("unsupported long-task observation is unknown, never reported as zero", () => {
  const evidence = capture(null).snapshot();
  assert.equal(evidence.status, "unsupported");
  assert.equal(evidence.longTasks, null);
  assert.equal(evidence.maxLongTaskMs, null);
  assert.equal(evidence.lastLongTaskAt, "");
});

test("observer setup failure is non-fatal and reports unavailable measurements", () => {
  class ThrowingConstructor {
    static supportedEntryTypes = ["longtask"];
    constructor() { throw new Error("Synthetic observer failure"); }
  }
  class ThrowingObserve {
    static supportedEntryTypes = ["longtask"];
    observe() { throw new Error("Synthetic observe failure"); }
  }
  for (const observer of [ThrowingConstructor, ThrowingObserve]) {
    const evidence = capture(observer).snapshot();
    assert.equal(evidence.status, "unavailable");
    assert.equal(evidence.longTasks, null);
    assert.equal(evidence.maxLongTaskMs, null);
  }
});

test("supported observer reports an explicit measurement state and aggregate timings only", () => {
  let deliver;
  class SyntheticObserver {
    static supportedEntryTypes = ["longtask"];
    constructor(callback) { deliver = callback; }
    observe(options) { assert.equal(options.entryTypes[0], "longtask"); }
  }
  const probe = capture(SyntheticObserver);
  const evidence = probe.snapshot();
  assert.equal(evidence.status, "observing");
  assert.equal(evidence.longTasks, 0);
  assert.equal(evidence.maxLongTaskMs, 0);
  deliver({ getEntries: () => [{ duration: 12.4 }, { duration: 28.7 }] });
  const measured = probe.snapshot();
  assert.equal(measured.longTasks, 2);
  assert.equal(measured.maxLongTaskMs, 29);
  assert.match(measured.lastLongTaskAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(measured.status, "observing");
  assert.deepEqual(Object.keys(measured).sort(), ["lastLongTaskAt", "longTasks", "maxLongTaskMs", "status"]);
});
