const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../assets/daily-engine.js");

const validDate = value => /^20\d\d-\d\d-\d\d$/.test(value);
const addDays = (date, days) => {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const dayEvent = (action, serviceDate, details = {}) => ({
  type: "daily-task",
  details: { taskType: "tomorrow-prep", action, serviceDate, ...details }
});
let prepFixtureId = 0;
function prepFixtureDay(serviceDate, entries) {
  const appointments = entries.map((entry, index) => ({
    id: `appt_123e4567-e89b-42d3-a456-${String(++prepFixtureId).padStart(12, "0")}`,
    time: `${String(8 + Math.floor(index / 4)).padStart(2, "0")}:${String((index % 4) * 15).padStart(2, "0")}`,
    advisorCode: entry.advisorCode
  }));
  return [
    dayEvent("service-date-selected", serviceDate),
    dayEvent("morning-batch-confirmed", serviceDate, { appointments }),
    ...entries.flatMap((entry, index) => entry.status ? [dayEvent("eod-outcome-recorded", serviceDate, {
      appointmentId: appointments[index].id, status: entry.status, reasons: entry.reasons || []
    })] : [])
  ];
}

test("explicit service date survives reload and midnight; absent choice defaults to tomorrow", () => {
  const events = [dayEvent("service-date-selected", "2026-12-20")];
  assert.equal(engine.tomorrowPrepSelectedDate(events, "2026-12-19", addDays, validDate), "2026-12-20");
  // Replaying the persisted Workspace event after a restart and day rollover
  // must retain the operator's explicit choice instead of following the clock.
  assert.equal(engine.tomorrowPrepSelectedDate(events.slice(), "2026-12-21", addDays, validDate), "2026-12-20");
  assert.equal(engine.tomorrowPrepSelectedDate([], "2026-12-19", addDays, validDate), "2026-12-20");
  assert.equal(engine.tomorrowPrepSelectedDate([], "2026-12-20", addDays, validDate), "2026-12-21");
  assert.equal(engine.tomorrowPrepSelectedDate([dayEvent("service-date-selected", "not-a-date")],
    "2026-12-19", addDays, validDate), "2026-12-20");
});

test("local appointment reuse copies only review fields and omits duplicate, reassigned, or invalid rows", () => {
  let nextId = 0;
  const reused = engine.tomorrowPrepPrefillAppointments([
    { id: "src-1", time: "8:15 AM", advisorCode: "101", customerNumber: "SYN-001", guest: "Synthetic One" },
    { id: "src-2", time: "08:15 AM", advisorCode: "101", customerNumber: "SYN-001", guest: "Synthetic One" },
    { id: "src-3", time: "09:00", advisorCode: "101", customerNumber: "SYN-002" },
    { id: "src-4", time: "09:00", advisorCode: "102", customerNumber: "SYN-002" },
    { id: "src-5", time: "25:00", advisorCode: "101", customerNumber: "SYN-003" },
    { id: "src-6", time: "10:00 AM", advisorCode: "999", customerNumber: "SYN-004" },
    { id: "src-7", time: "10:30 AM", advisorCode: "102", guest: "Synthetic Guest" }
  ], ["101", "102"], () => `appt_123e4567-e89b-42d3-a456-${String(++nextId).padStart(12, "0")}`);

  assert.deepEqual(reused.appointments, [
    { id: "appt_123e4567-e89b-42d3-a456-000000000001", time: "08:15", advisorCode: "101" },
    { id: "appt_123e4567-e89b-42d3-a456-000000000002", time: "10:30", advisorCode: "102" }
  ]);
  assert.equal(reused.omitted, 5);
  assert.deepEqual(engine.validateTomorrowPrepBatch(reused.appointments, ["101", "102"]), reused.appointments);
});

test("prep day replays only its own batch and exposes unreviewed as unscored", () => {
  const events = [
    dayEvent("morning-batch-confirmed", "2026-12-20", { appointments: [
      { id: "appt_123e4567-e89b-42d3-a456-426614174000", time: "08:15", advisorCode: "SYNTH-A1" }
    ] }),
    dayEvent("morning-batch-confirmed", "2026-12-21", { appointments: [
      { id: "appt_123e4567-e89b-42d3-a456-426614174001", time: "09:00", advisorCode: "SYNTH-B2" }
    ] })
  ];
  assert.deepEqual(engine.tomorrowPrepDay(events, "2026-12-20"), {
    serviceDate: "2026-12-20",
    batch: [{ id: "appt_123e4567-e89b-42d3-a456-426614174000", time: "08:15", advisorCode: "SYNTH-A1" }],
    outcomes: {}, outcome: { status: "not-reviewed", reasons: [], miss: false }, reviewed: 0, incomplete: 0
  });
});

test("EOD outcomes are per appointment; No pack prepared is one date-level miss only when no batch exists", () => {
  const first = "appt_123e4567-e89b-42d3-a456-426614174000";
  const second = "appt_123e4567-e89b-42d3-a456-426614174001";
  const events = [
    dayEvent("morning-batch-confirmed", "2026-12-20", { appointments: [
      { id: first, time: "08:15", advisorCode: "SYNTH-A1" },
      { id: second, time: "09:00", advisorCode: "SYNTH-A1" }
    ] }),
    dayEvent("eod-outcome-recorded", "2026-12-20", { appointmentId: first, status: "incomplete", reasons: ["menu", "arbitrary"] }),
    dayEvent("eod-outcome-recorded", "2026-12-20", { appointmentId: second, status: "complete", reasons: [] }),
    dayEvent("eod-outcome-recorded", "2026-12-20", { appointmentId: first, status: "complete", reasons: [] }),
    dayEvent("no-pack-prepared", "2026-12-21")
  ];
  const day = engine.tomorrowPrepDay(events, "2026-12-20");
  assert.deepEqual(day.outcomes, {
    [first]: { status: "incomplete", reasons: ["menu"] },
    [second]: { status: "complete", reasons: [] }
  });
  assert.equal(day.outcome.status, "incomplete");
  assert.equal(day.reviewed, 2);
  assert.equal(day.incomplete, 1);
  assert.deepEqual(engine.tomorrowPrepDay(events, "2026-12-21").outcome,
    { status: "no-pack-prepared", reasons: [], miss: true });
});

test("one recorded outcome is authoritative and another Workspace starts without the old date or batch", () => {
  const events = [
    dayEvent("service-date-selected", "2026-12-20"),
    dayEvent("morning-batch-confirmed", "2026-12-20", { appointments: [
      { id: "appt_123e4567-e89b-42d3-a456-426614174000", time: "08:15", advisorCode: "SYNTH-A1" }
    ] }),
    dayEvent("eod-outcome-recorded", "2026-12-20", { appointmentId: "appt_123e4567-e89b-42d3-a456-426614174000", status: "complete", reasons: [] }),
    dayEvent("eod-outcome-recorded", "2026-12-20", { appointmentId: "appt_123e4567-e89b-42d3-a456-426614174000", status: "incomplete", reasons: ["menu"] }),
    dayEvent("no-pack-prepared", "2026-12-20")
  ];
  assert.equal(engine.tomorrowPrepDay(events, "2026-12-20").outcome.status, "complete");
  assert.equal(engine.tomorrowPrepSelectedDate([], "2026-12-19", addDays, validDate), "2026-12-20");
  assert.deepEqual(engine.tomorrowPrepDay([], "2026-12-20"), {
    serviceDate: "2026-12-20", batch: null,
    outcomes: {}, outcome: { status: "not-reviewed", reasons: [], miss: false }, reviewed: 0, incomplete: 0
  });
});

test("batch validation preserves stable local IDs and persists only time and reconciled advisor code", () => {
  const rows = engine.validateTomorrowPrepBatch([{
    id: "appt_123e4567-e89b-42d3-a456-426614174000", time: "08:15", advisorCode: "SYNTH-A1",
    customerName: "synthetic ignored field"
  }], ["SYNTH-A1"]);
  assert.deepEqual(rows, [{ id: "appt_123e4567-e89b-42d3-a456-426614174000", time: "08:15", advisorCode: "SYNTH-A1" }]);
  assert.throws(() => engine.validateTomorrowPrepBatch([
    { id: "appt_123e4567-e89b-42d3-a456-426614174000", time: "08:15", advisorCode: "UNKNOWN" }
  ], ["SYNTH-A1"]), /advisor/);
  assert.throws(() => engine.validateTomorrowPrepBatch([
    { id: "appt_123e4567-e89b-42d3-a456-426614174000", time: "08:15", advisorCode: "SYNTH-A1" },
    { id: "appt_123e4567-e89b-42d3-a456-426614174000", time: "08:30", advisorCode: "SYNTH-A1" }
  ], ["SYNTH-A1"]), /unique/);
});

test("Power Pack patterns require repeat dates and adequate advisor and team samples", () => {
  const events = [
    ...prepFixtureDay("2026-12-01", [
      { advisorCode: "101", status: "incomplete", reasons: ["menu", "not-applicable"] },
      { advisorCode: "101", status: "complete" }, { advisorCode: "101", status: "complete" },
      { advisorCode: "202", status: "incomplete", reasons: ["menu"] },
      { advisorCode: "202", status: "complete" }, { advisorCode: "202", status: "complete" }
    ]),
    ...prepFixtureDay("2026-12-02", [
      { advisorCode: "101", status: "incomplete", reasons: ["menu"] }, { advisorCode: "101", status: "complete" },
      { advisorCode: "202", status: "incomplete", reasons: ["menu"] }, { advisorCode: "202", status: "complete" },
      { advisorCode: "101" }
    ]),
    dayEvent("service-date-selected", "2026-12-03"), dayEvent("no-pack-prepared", "2026-12-03"),
    dayEvent("service-date-selected", "2026-12-04"),
    ...prepFixtureDay("2026-11-02", [{ advisorCode: "999", status: "incomplete", reasons: ["menu"] }])
  ];
  const summary = engine.tomorrowPrepPatternSummary(events, "2026-12-04");
  assert.equal(summary.startDate, "2026-11-05");
  assert.equal(summary.team.appointments, 11);
  assert.equal(summary.team.reviewed, 10);
  assert.equal(summary.team.unreviewed, 1);
  assert.equal(summary.noPackDates, 1);
  assert.equal(summary.missingBatchDates, 1);
  assert.equal(summary.advisors.some(advisor => advisor.advisorCode === "999"), false,
    "out-of-window records do not enter coaching counts");
  assert.deepEqual(summary.team.reasons.menu, { misses: 4, missDates: 2, pattern: "systemic" });
  for (const code of ["101", "202"]) {
    const advisor = summary.advisors.find(item => item.advisorCode === code);
    assert.equal(advisor.reviewed, 5);
    assert.deepEqual(advisor.reasons.menu, { misses: 2, missDates: 2, pattern: "recurring" });
  }
  assert.equal(summary.team.reasons["history-review"].pattern, "none-observed");
  assert.equal(summary.unattributedReviewed, 0);
  assert.equal(summary.unattributedUnreviewed, 0);
});

test("small and single-date samples stay unclassified; unreviewed and date-level outcomes are not scored", () => {
  const small = [
    ...prepFixtureDay("2026-12-01", [
      { advisorCode: "101", status: "incomplete", reasons: ["menu"] },
      { advisorCode: "101", status: "complete" }
    ]),
    ...prepFixtureDay("2026-12-02", [
      { advisorCode: "101", status: "incomplete", reasons: ["menu"] },
      { advisorCode: "101", status: "complete" }
    ])
  ];
  const sample = engine.tomorrowPrepPatternSummary(small, "2026-12-02");
  assert.equal(sample.team.reasons.menu.pattern, "sample-limited");
  assert.equal(sample.advisors[0].reasons.menu.pattern, "sample-limited");
  assert.equal(sample.team.reasons.menu.misses, 2);
  assert.equal(sample.team.reviewed, 4);

  const oneDay = engine.tomorrowPrepPatternSummary(prepFixtureDay("2026-12-02", [
    { advisorCode: "101", status: "incomplete", reasons: ["menu"] },
    { advisorCode: "101", status: "incomplete", reasons: ["menu"] },
    { advisorCode: "101", status: "complete" }, { advisorCode: "101", status: "complete" },
    { advisorCode: "101", status: "complete" }
  ]), "2026-12-02");
  assert.equal(oneDay.advisors[0].reasons.menu.pattern, "single-date-only");

  const untouched = engine.tomorrowPrepPatternSummary(prepFixtureDay("2026-12-02", [
    { advisorCode: "101" }, { advisorCode: "202" }
  ]), "2026-12-02");
  assert.equal(untouched.team.reviewed, 0);
  assert.equal(untouched.team.unreviewed, 2);
  assert.equal(untouched.team.reasons.menu.pattern, "unscored");
  assert.equal(untouched.advisors.every(advisor => advisor.reasons.menu.pattern === "unscored"), true);
  assert.equal(JSON.stringify(untouched).includes("rate"), false);
});
