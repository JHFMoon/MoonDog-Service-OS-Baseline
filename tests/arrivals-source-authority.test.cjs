const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const freshness = require('../assets/freshness.js');
const tomorrowPrep = require('../assets/daily-engine.js');
const syntheticSha256 = require('./helpers/synthetic-sha256.cjs');
const { hydrateWorkspace, backupFunctions } = require('./helpers/workspace-source-roundtrip.cjs');

const app = readFileSync(path.join(__dirname, '../assets/app.js'), 'utf8');
function extract(first, last) {
  const start = app.indexOf(first);
  const end = app.indexOf(last, start);
  assert.ok(start >= 0 && end > start);
  return app.slice(start, end);
}
const source = extract('  function isAppointmentPdf(signature)', '\n') +
  '\n' + extract('  function internalObservationDate(rows) {', '  function strictReportDate(value)') +
  extract('  function strictReportDate(value)', '  function validCoverageDate(value)') +
  extract('  function validCoverageDate(value)', '  function coverageTimestamp(value)') +
  '\n' + extract('  function comparableAppointmentSource(', '\n  async function scanAppointmentFiles(') +
  '\n' + extract('  async function importAppointmentFile(', '\n  let arrivalStatusWriteBusy');

const sdlParser = extract('  function parseAppointments(bytes, date)', '  async function importAppointmentFile(');
const selector = extract('  function sourceFreshness(', '  function metricDependencyEvidence(');
const date = '2026-11-04';
const sdlRows = [
  ['Report Date', date],
  ['Time', 'Customer', 'SA', 'Customer #', 'Year', 'Model', 'Service Request'],
  ['08:00', 'Synthetic Guest', 'SHARED', 'SYN-CUSTOMER', '2025', 'Synthetic', 'Synthetic visit'],
];

function fixture({ approved, picked = false, format = 'pdf', realParser = false, storeCode = 'SYN-B',
  sourceRows = sdlRows, advisorNames = { SHARED: 'Synthetic Advisor' },
  existing = null, incoming = [{ id: 'synthetic-id', advisorCode: 'SHARED' }], replacementApproved = false,
  failSnapshot = false, mutateSourceDuringParse = false, switchRootDuringParse = false,
  switchStoreDuringParse = false, switchRootAfterSnapshot = false, switchRootDuringHash = false } = {}) {
  const payload = new TextEncoder().encode(format === 'pdf' ? '%PDF-SYNTHETIC' : 'SYNTHETIC-XLSX');
  let currentSourceBytes = payload;
  const original = { days: existing ? { [date]: structuredClone(existing) } : {} };
  const model = {
    root: {},
    settings: { store: { code: storeCode, name: storeCode === 'SYN-B' ? 'Synthetic BMW' : 'Synthetic Dodge' } },
    appointments: original,
  };
  const name = 'synthetic.' + format;
  const calls = [];
  const prompts = [];
  const history = [];
  let durable = structuredClone(original);
  const context = vm.createContext({
    model, ui: { status: { textContent: '' } },
    dailyPickedSources: new Map(picked ? [[name, {}]] : []),
    folderWatch: { busy: false }, dailyImportBusy: false,
    appointmentImportBusy: false, arrivalStatusWriteBusy: false,
    syncArrivalDate: () => {}, status: () => {}, boundedPdfRead: action => action(),
    sourceFileHandle: async () => {
      calls.push('read');
      return { getFile: async () => ({ size: currentSourceBytes.length, lastModified: Date.parse('2026-11-04T12:00:00.000Z'),
        arrayBuffer: async () => Uint8Array.from(currentSourceBytes).buffer }) };
    },
    sameByteContent: (left, right) => {
      const a = new Uint8Array(left), b = new Uint8Array(right);
      return a.length === b.length && a.every((value, index) => value === b[index]);
    },
    sha256: async bytes => {
      if (switchRootDuringHash) model.root = {};
      return syntheticSha256(bytes);
    },
    pdfSignatureText: async () => 'PRE-WORKORDER SERVICE ADVISOR: SYNTHETIC 11/04/2026 08:00 AM',
    localDateKey: () => date,
    workbookGrid: () => ({ rows: sourceRows }),
    XLSX: {
      read: () => ({ Sheets: { 'Service Daily Log': {} } }),
      utils: { sheet_to_json: () => sourceRows },
    },
    text: value => String(value ?? ''), ARRIVAL_ADVISOR_NAMES: advisorNames,
    visitSummary: value => value, timeMinutes: () => 480,
    parseAppointmentSource: async () => {
      if (mutateSourceDuringParse) currentSourceBytes = new TextEncoder().encode('REPLACED-SYNTHETIC-SOURCE');
      if (switchRootDuringParse) model.root = {};
      if (switchStoreDuringParse) model.settings.store = { code: 'SYN-A', name: 'Synthetic Dodge' };
      return structuredClone(incoming);
    },
    window: { confirm: message => {
      prompts.push(message);
      return prompts.length === 1 ? Boolean(approved) : Boolean(replacementApproved);
    } },
    structuredClone, stamp: () => 'synthetic', slug: value => value, now: () => '2026-11-04T16:00:00Z',
    APPOINTMENTS_PATH: ['data', 'appointments.json'],
    writeBytes: async (_target, _bytes, _restoreId, writeOptions = {}) => {
      if (typeof writeOptions.beforeTargetWrite === 'function') await writeOptions.beforeTargetWrite();
      calls.push('audit copy');
    },
    writeJson: async (target, value, _restoreId, writeOptions = {}) => {
      if (typeof writeOptions.beforeTargetWrite === 'function') await writeOptions.beforeTargetWrite();
      if (target.at(-1) === 'appointments.json') {
        calls.push('snapshot');
        if (failSnapshot) throw new Error('Synthetic replacement write failure');
        durable = structuredClone(value);
        if (switchRootAfterSnapshot) model.root = {};
      } else calls.push('backup');
    },
    readJson: async () => durable,
    addHistory: async (type, message, details) => { calls.push(type); history.push({ type, message, details }); },
    completeExactReviewedInboxSource: async () => calls.push('ledger'),
    renderArrivals: () => {},
    setAppointmentImportBusy: () => {},
    recordDiagnostic: () => {},
    removeSourceEntry: async () => calls.push('delete'),
  });
  if (realParser) context.parseAppointmentSource = vm.runInContext(sdlParser + '\nparseAppointments', context);
  const importFile = vm.runInContext(source + '\nimportAppointmentFile', context);
  return { model, original, calls, prompts, history, payload, durable: () => durable, run: automatic => importFile(name, automatic, payload) };
}

for (const format of ['pdf', 'xlsx']) {
  test('unsigned unattended Arrivals ' + format + ' is refused before source I/O', async () => {
    const f = fixture({ format });
    await assert.rejects(f.run(true), /unsigned Arrivals sources require explicit/);
    assert.deepEqual(f.calls, []);
    assert.equal(f.model.appointments, f.original);
  });
}

test('declined dealership confirmation preserves the previous Arrivals data', async () => {
  const f = fixture({ approved: false, picked: true });
  await assert.rejects(f.run(false), /were not confirmed/);
  assert.equal(f.model.appointments, f.original);
  assert.deepEqual(f.calls, ['read', 'appointments-import-failed']);
});

test('failed Arrivals history identifies reviewed source bytes without copying report rows', async () => {
  const f = fixture({ approved: false, picked: true });
  const expectedSourceSha256 = await syntheticSha256(f.payload);
  await assert.rejects(f.run(false), /were not confirmed/);
  const details = f.history[0].details;
  assert.equal(details.sourceSha256, expectedSourceSha256);
  assert.equal(details.reportDate, date);
  assert.equal(details.sourceModifiedAt, '2026-11-04T12:00:00.000Z');
  assert.equal(Object.hasOwn(details, 'appointments'), false, 'failed-attempt history must not copy parsed rows');
});

test('explicit review saves destination-only provenance before reconciling the Inbox marker', async () => {
  const f = fixture({ approved: true });
  const expectedSourceSha256 = await syntheticSha256(f.payload);
  const outcome = await f.run(false);
  assert.equal(outcome.saved, true);
  assert.equal(outcome.deleted, false);
  assert.match(f.prompts[0], /Synthetic BMW \(SYN-B\)/);
  assert.equal(f.model.appointments.days['2026-11-04'].sourceStoreConfidence, 'configured-destination-only');
  assert.equal(f.model.appointments.days['2026-11-04'].sourceModifiedAt, '2026-11-04T12:00:00.000Z');
  assert.equal(f.history[0].details.sourceModifiedAt, '2026-11-04T12:00:00.000Z',
    'history preserves file provenance separately from the user-verified report date');
  assert.equal(f.durable().days[date].sourceSha256, expectedSourceSha256);
  assert.equal(f.history[0].details.sourceSha256, expectedSourceSha256);
  assert.equal(f.history[0].details.date, '2026-11-04');
  assert.deepEqual(f.calls, ['read', 'backup', 'audit copy', 'snapshot', 'appointments-import', 'ledger']);
});

test('Arrivals source digest is computed only under the connected Workspace authority', async () => {
  const f = fixture({ approved: true, picked: true, switchRootDuringHash: true });
  await assert.rejects(f.run(false), /Arrivals Workspace or store authority changed during source hashing/i);
  assert.deepEqual(f.durable(), f.original);
  assert.deepEqual(f.model.appointments, f.original);
  assert.deepEqual(f.calls, ['read', 'appointments-import-failed']);
});

test('Arrivals source replacement during parsing is rejected before the durable snapshot write', async () => {
  const f = fixture({ approved: true, picked: true, mutateSourceDuringParse: true });
  await assert.rejects(f.run(false), /source changed before durable write/i);
  assert.deepEqual(f.durable(), f.original, 'the parsed stale source must not replace the saved snapshot');
  assert.deepEqual(f.model.appointments, f.original, 'the stale parse must not become the in-memory authority');
  assert.deepEqual(f.calls, ['read', 'appointments-import-failed'], 'changed source is rejected before creating import artifacts');
});

test('Arrivals import fails closed if the active Workspace changes during parsing', async () => {
  const f = fixture({ approved: true, picked: true, switchRootDuringParse: true });
  await assert.rejects(f.run(false), /Workspace or store authority changed/i);
  assert.deepEqual(f.durable(), f.original);
  assert.deepEqual(f.calls, ['read', 'appointments-import-failed']);
});

test('Arrivals import fails closed if configured dealership identity changes during parsing', async () => {
  const f = fixture({ approved: true, picked: true, switchStoreDuringParse: true });
  await assert.rejects(f.run(false), /Workspace or store authority changed/i);
  assert.deepEqual(f.durable(), f.original);
  assert.deepEqual(f.calls, ['read', 'appointments-import-failed']);
});

test('Arrivals import does not publish an original-Workspace commit into a newly connected Workspace', async () => {
  const f = fixture({ approved: true, picked: true, switchRootAfterSnapshot: true });
  await assert.rejects(f.run(false), /Workspace or store authority changed after the durable write/i);
  assert.deepEqual(f.model.appointments, f.original, 'the committed snapshot must not become memory state for the replacement Workspace');
  assert.equal(f.durable().days[date].sourceFile, 'synthetic.pdf', 'the original Workspace write remains durable');
  assert.deepEqual(f.calls, ['read', 'backup', 'audit copy', 'snapshot', 'appointments-import-failed']);
});

test('different same-date Arrivals report requires an explicit replacement decision before writes', async () => {
  const existing = { date, sourceFile: 'synthetic-saved-arrivals.xlsx', importedAt: '2026-11-04T15:00:00Z',
    appointments: [{ id: 'synthetic-prior', arrivalStatus: 'Arrived', statusUpdatedAt: '2026-11-04T15:10:00Z' }] };
  const f = fixture({ approved: true, picked: true, existing,
    incoming: [{ id: 'synthetic-replacement', arrivalStatus: 'Scheduled' }], replacementApproved: false });
  await assert.rejects(f.run(false), /Replacement canceled.*source were retained/);
  assert.equal(f.prompts.length, 2, 'replacement requires a distinct confirmation after source/store/date review');
  assert.match(f.prompts[1], /different Arrivals report/i);
  assert.deepEqual(f.model.appointments, f.original, 'the saved report and manual arrival status remain authoritative');
  assert.deepEqual(f.durable(), f.original, 'declining replacement performs no durable write');
  assert.deepEqual(f.calls, ['read', 'appointments-import-failed']);
});

test('equivalent same-date Arrivals reimport verifies the saved snapshot without rewriting it', async () => {
  const existing = { date, sourceFile: 'synthetic-saved-arrivals.xlsx', importedAt: '2026-11-04T15:00:00Z',
    appointments: [{ id: 'synthetic-id', advisorCode: 'SHARED', guest: 'Synthetic Guest', request: 'Synthetic visit',
      arrivalStatus: 'Arrived', statusUpdatedAt: '2026-11-04T15:10:00Z' }] };
  const f = fixture({ approved: true, picked: true, existing,
    incoming: [{ id: 'synthetic-id', advisorCode: 'SHARED', guest: 'Synthetic Guest', request: 'Synthetic visit',
      arrivalStatus: 'Scheduled' }] });
  const result = await f.run(false);
  const expectedSourceSha256 = await syntheticSha256(f.payload);
  assert.equal(result.duplicate, true);
  assert.deepEqual(f.model.appointments, f.original, 'duplicate import retains the manager-entered arrival state and original lineage');
  assert.deepEqual(f.durable(), f.original);
  assert.deepEqual(f.calls, ['read', 'appointments-duplicate'], 'equivalent source performs no backup or rewrite');
  assert.equal(f.history[0].details.sourceModifiedAt, '2026-11-04T12:00:00.000Z',
    'duplicate intake history records source time without rewriting the saved snapshot');
  assert.equal(f.history[0].details.sourceSha256, expectedSourceSha256,
    'duplicate intake history identifies the exact verified source bytes');
});

test('confirmed same-date replacement retains manual arrival status for matching appointment identity', async () => {
  const id = `appt-${date}-08:00-SYN-CUSTOMER-SHARED`;
  const existing = { date, sourceFile: 'synthetic-old-arrivals.xlsx', importedAt: '2026-11-04T15:00:00Z',
    appointments: [{ id, time: '08:00', customerNumber: 'SYN-CUSTOMER', guest: 'Synthetic Guest',
      advisorCode: 'SHARED', advisor: 'Synthetic Advisor', vehicle: '2025 Synthetic', created: '',
      request: 'Prior synthetic visit', summary: 'Prior synthetic visit', arrivalStatus: 'Arrived',
      statusUpdatedAt: '2026-11-04T15:10:00Z' }] };
  const f = fixture({ approved: true, replacementApproved: true, picked: true, format: 'xlsx', realParser: true, existing });
  const result = await f.run(false);
  assert.equal(result.saved, true);
  assert.equal(f.prompts.length, 2);
  assert.deepEqual(f.calls.slice(0, 4), ['read', 'backup', 'audit copy', 'snapshot']);
  const replacement = f.durable().days[date].appointments[0];
  assert.equal(replacement.id, id);
  assert.equal(replacement.request, 'Synthetic visit', 'the confirmed source replacement refreshes report-owned facts');
  assert.equal(replacement.arrivalStatus, 'Arrived', 'manual state is retained for the same appointment identity');
  assert.equal(replacement.statusUpdatedAt, '2026-11-04T15:10:00Z');
});

test('failed confirmed replacement leaves the previous durable Arrivals snapshot authoritative', async () => {
  const existing = { date, sourceFile: 'synthetic-saved-arrivals.xlsx', importedAt: '2026-11-04T15:00:00Z',
    appointments: [{ id: 'synthetic-prior', arrivalStatus: 'Arrived', statusUpdatedAt: '2026-11-04T15:10:00Z' }] };
  const f = fixture({ approved: true, replacementApproved: true, picked: true, existing, failSnapshot: true,
    incoming: [{ id: 'synthetic-replacement', arrivalStatus: 'Scheduled' }] });
  await assert.rejects(f.run(false), /Synthetic replacement write failure/);
  assert.deepEqual(f.model.appointments, f.original, 'failed replacement restores the trusted in-memory snapshot');
  assert.deepEqual(f.durable(), f.original, 'write rejection leaves the prior durable snapshot intact');
  assert.deepEqual(f.calls, ['read', 'backup', 'audit copy', 'snapshot', 'appointments-import-failed']);
});

test('reviewed SDL rows survive durable reload while the same advisor ID cannot authorize another store', async () => {
  const local = fixture({ approved: true, picked: true, format: 'xlsx', realParser: true });
  const other = fixture({ approved: false, picked: true, format: 'xlsx', realParser: true, storeCode: 'SYN-A' });
  await local.run(false);
  await assert.rejects(other.run(false), /were not confirmed/);
  assert.deepEqual(other.durable(), other.original);
  assert.deepEqual(other.model.appointments.days, {});

  const appointments = JSON.parse(JSON.stringify(local.durable()));
  const retained = appointments.days[date];
  assert.equal(retained.appointments[0].advisorCode, 'SHARED');
  assert.equal(retained.sourceStoreConfidence, 'configured-destination-only');
  const context = vm.createContext({
    model: { appointments }, freshness,
    sourceExpectation: () => 'recommended', businessTimeZone: () => 'America/Los_Angeles',
  });
  const selected = vm.runInContext(selector + '\nsourceFreshness', context)('appointments', { today: date });
  assert.equal(selected.reportPeriodVerified, true);
  assert.equal(selected.periodEnd, date);
  assert.equal(selected.safeForCurrent, true);
});

test('reviewed Arrivals import survives backup validation and production Workspace hydration', async () => {
  const local = fixture({ approved: true, picked: true, format: 'xlsx', realParser: true });
  await local.run(false);
  const durable = {
    ...local.model, state: { records: [{ id: 'shared-ro' }], closedRecords: [] },
    settings: { ...local.model.settings, schemaVersion: 4 },
    appointments: local.durable(), performance: { snapshots: {} },
    assignNext: { days: {} }, autoImport: { seen: {} },
    operationalMetrics: { csi: {} }, meetingCycle: { metrics: {} },
  };
  const backup = backupFunctions(app, durable, date);
  const { bytes } = await backup.createBackupBytes('Synthetic reviewed Arrivals');
  const { values } = await backup.validateBackupBytes(bytes);
  assert.equal(backup.verifyBackupStoreOwnership(durable.settings, values['data/settings.json'], true), true);
  assert.throws(() => backup.verifyBackupStoreOwnership(
    { store: { code: 'SYN-A', name: 'Synthetic Dodge' } }, values['data/settings.json'], true
  ), /does not match Guided Setup/);

  const files = new Map(Object.entries(values).map(([path, value]) => [path, JSON.stringify(value)]));
  const model = await hydrateWorkspace(app, files, { appointments: { days: {} } });
  assert.deepEqual(model.appointments, local.durable());
  assert.equal(model.appointments.days[date].sourceStoreConfidence, 'configured-destination-only');
  const context = vm.createContext({
    model, freshness, sourceExpectation: () => 'recommended', businessTimeZone: () => 'America/Los_Angeles',
  });
  const selected = vm.runInContext(selector + '\nsourceFreshness', context)('appointments', { today: date });
  assert.equal(selected.safeForCurrent, true);
  assert.equal(selected.periodEnd, date);

  const prior = model.appointments;
  files.set('data/meeting-cycle.json', '{');
  await assert.rejects(hydrateWorkspace(app, files, model), /JSON/);
  assert.equal(model.appointments, prior, 'a corrupt companion file cannot publish partial hydration');
});

test('normal Arrivals import keeps the observed date key; Tomorrow Prep does not infer a future service date or visit type', async () => {
  const tomorrow = '2026-11-05';
  const rows = [
    ['Report Date', date],
    ['Time', 'Customer', 'SA', 'Customer #', 'Year', 'Model', 'Service Request', 'Original SA', 'Scheduled Service Date', 'Appointment Type'],
    ['08:00', 'Synthetic Drop-off', '102', 'SYN-DROP', '2025', 'Synthetic', 'Synthetic maintenance', '101', tomorrow, 'Drop-off'],
    ['09:00', 'Synthetic Waiter', '101', 'SYN-WAIT', '2025', 'Synthetic', 'Synthetic maintenance', '101', tomorrow, 'Waiter'],
  ];
  const local = fixture({
    approved: true, picked: true, format: 'xlsx', realParser: true, sourceRows: rows,
    advisorNames: { '101': 'Synthetic Advisor One', '102': 'Synthetic Advisor Two' },
  });

  const imported = await local.run(false);
  assert.equal(imported.date, date, 'the verified report observation date remains the import date');
  assert.deepEqual(Object.keys(local.model.appointments.days), [date]);
  const observedToday = local.model.appointments.days[date].appointments;
  assert.equal(observedToday.length, 2);
  assert.equal(observedToday.find(item => item.customerNumber === 'SYN-DROP').advisorCode, '102',
    'the corrected SA value in the report is retained');
  assert.equal(observedToday.find(item => item.customerNumber === 'SYN-DROP').advisor, 'Synthetic Advisor Two');
  assert.equal(Object.hasOwn(observedToday[0], 'scheduledServiceDate'), false,
    'the current SDL parser does not preserve its extra future-date column');
  assert.equal(Object.hasOwn(observedToday[0], 'appointmentType'), false,
    'the current SDL parser does not preserve Drop-off or Waiter type');

  const tomorrowKey = tomorrowPrep.tomorrowPrepSelectedDate([], date,
    (day, count) => { const value = new Date(`${day}T12:00:00Z`); value.setUTCDate(value.getUTCDate() + count); return value.toISOString().slice(0, 10); },
    value => /^20\d{2}-\d{2}-\d{2}$/.test(value));
  assert.equal(tomorrowKey, tomorrow);
  const tomorrowSource = local.model.appointments.days[tomorrowKey]?.appointments || [];
  const prefill = tomorrowPrep.tomorrowPrepPrefillAppointments(tomorrowSource, ['101', '102'],
    () => 'appt_123e4567-e89b-42d3-a456-426614174999');
  assert.deepEqual(tomorrowSource, [], 'Tomorrow Prep reads only the selected service-date bucket');
  assert.deepEqual(prefill, { appointments: [], omitted: 0 });
});
