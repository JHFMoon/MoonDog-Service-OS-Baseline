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
