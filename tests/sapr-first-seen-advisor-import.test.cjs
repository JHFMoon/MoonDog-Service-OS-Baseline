"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const freshness = require("../assets/freshness.js");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
function extract(startToken, endToken) {
  const start = app.indexOf(startToken);
  const end = app.indexOf(endToken, start + startToken.length);
  assert.ok(start >= 0 && end > start, "production parser boundary exists: " + startToken);
  return app.slice(start, end);
}

const controllableParser = extract(
  "  function parseControllableBenchmarks(",
  "  function additionalVinsNeeded("
);
const productizedParser = extract(
  "  function installProductizedParser()",
  "  function installProductizedImport()"
);

function syntheticWorkbook() {
  const detail = [
    ["SYNTHETIC New Advisor [101]"], ["Days Completed 8 out of 22"],
    ["Total Gross", 500], ["Total Revenue", 1000], ["RO Count", 5],
    ["Hours per RO", 2], ["ELR", 100]
  ];
  const store = [
    ["Service Advisor Performance From 11/01/2026 to 11/19/2026"],
    ["Days Completed 8 out of 22"], ["Total Gross", 500],
    ["Total Revenue", 1000], ["RO Count", 5], ["Hours per RO", 2], ["ELR", 100]
  ];
  const controllables = [
    [], ["", "Tires", "Brand Average", "BIC", "", "", "Brakes"], [], [], [],
    ["9001 - SYNTHETIC Alpha Motors", 50, 40, 30],
    ["SYNTHETIC New Advisor [101]", 50, 40, 30],
    ["Unlisted row [999]", 50, 40, 30]
  ];
  return {
    SheetNames: ["Store", "Advisor 101", "Controllables"],
    Sheets: { Store: store, "Advisor 101": detail, Controllables: controllables }
  };
}

function parser(mutate = () => {}) {
  const book = syntheticWorkbook();
  mutate(book);
  const context = vm.createContext({
    freshness,
    XLSX: { read: () => book },
    parsePerformanceWorkbook: () => { throw new Error("legacy parser should not run"); },
    performanceRows: rows => rows,
    text: value => String(value ?? ""),
    norm: value => String(value ?? "").trim().toLowerCase(),
    performanceDays: rows => rows.some(row => /Days Completed 8 out of 22/.test(String(row[0] || "")))
      ? { completed: 8, total: 22 } : null,
    performanceDetailCode: rows => {
      const code = rows.slice(0, 12).flat().map(value => String(value ?? "").trim())
        .map(value => value.match(/^.+\[([^\]]+)\]$/)?.[1]?.trim()).find(Boolean);
      const labels = new Set(rows.map(row => String(row[0] ?? "").trim().toLowerCase()));
      return code && labels.has("total gross") && labels.has("ro count") && labels.has("hours per ro") ? code : null;
    },
    performanceDetailName: (rows, code) => String(rows[0][0]).replace(` [${code}]`, ""),
    performanceMetrics: () => ({
      totalGross: 500, totalRevenue: 1000, cpGross: 300, cpRevenue: 600,
      totalRO: 5, cpRO: 4, cpHours: 2, cpElr: null
    }),
    validateAdvisorPerformance: () => {},
    ADVISOR_NAMES: {},
    CONTROLLABLES: [{ key: "tires", label: "Tires", actual: 1, brand: 2, bic: 3 }],
    storeRowPattern: () => /^9001 - SYNTHETIC Alpha Motors$/,
    performanceNumber: value => Number.isFinite(Number(value)) ? Number(value) : null,
    controllableVinCounts: () => ({ soldVins: 2, eligibleVins: 4 }),
    usDateToIso: value => {
      const [, month, day, year] = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    },
    now: () => "2026-11-20T12:00:00.000Z"
  });
  vm.runInContext(extract("  function validAdvisorIdentity(", "\n") + "\n" + controllableParser, context);
  vm.runInContext(productizedParser + "\ninstallProductizedParser(); this.parse = parsePerformanceWorkbook;", context);
  return context.parse(new ArrayBuffer(1), "synthetic-sapr.xlsx");
}

test("fresh-store SAPR classification keeps validated first-seen advisor details", () => {
  const report = parser();
  assert.deepEqual(Object.keys(report.advisors), ["101"]);
  assert.equal(report.advisors["101"].name, "SYNTHETIC New Advisor");
  assert.deepEqual(Object.keys(report.controllables.advisors), ["101"]);
  assert.equal(report.controllables.advisors["101"].tires.actual, 50);
  assert.equal(report.controllables.advisors["999"], undefined,
    "a controllable row without a validated advisor detail sheet is ignored");
});

test("runtime parser rejects invalid dates before they become saved snapshot keys", () => {
  for (const period of ["11/01/2026 to 11/31/2026", "11/20/2026 to 11/19/2026", "10/31/2026 to 11/19/2026"]) {
    assert.throws(() => parser(book => { book.Sheets.Store[0][0] = "Service Advisor Performance From " + period; }), /valid, ordered month-to-date dates/, period);
  }
});

test("runtime parser rejects a report detail with an invalid advisor identity", () => {
  assert.throws(() => parser(book => { book.Sheets["Advisor 101"][0][0] = "Store total [101]"; }), /no readable SAPR identity/);
});
