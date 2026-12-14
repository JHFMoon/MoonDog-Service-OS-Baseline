const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { hydrateWorkspace, backupFunctions } = require('./helpers/workspace-source-roundtrip.cjs');

const app = readFileSync(path.join(__dirname, '../assets/app.js'), 'utf8');
function section(first, last) {
  const start = app.indexOf(first), end = app.indexOf(last, start + first.length);
  assert.ok(start >= 0 && end > start, first);
  return app.slice(start, end);
}

const day = '2026-10-31';
const csv = [
  'Next Appointments Scheduled Summary,,From:,10/01/2026',
  ',,To:,10/31/2026',
  'Opportunities:,10',
  'Vehicles Serviced:,10',
  'Scheduled:,0',
  'Not Scheduled:,10',
  'Existing Appointments:,0',
  'Success:,0%',
  'Service Advisors,ID,Opportunities,Scheduled,Not Scheduled,Existing Appointments,Success',
  'Synthetic Advisor,9901,10,0,10,0,0%',
].join('\n');

function fixture(source, { onRead = () => {}, onWrite = () => {} } = {}) {
  const model = {
    root: {}, state: { records: [{ id: 'shared-ro' }], closedRecords: [] },
    settings: { schemaVersion: 4, store: { code: '9001', name: 'Synthetic Dodge' } },
    appointments: { days: {} }, performance: { snapshots: {} }, assignNext: { days: {} },
    autoImport: { seen: {} }, operationalMetrics: { csi: {}, nextAppointments: { snapshots: {} } },
    meetingCycle: { metrics: {} },
  };
  let durable;
  const events = [], history = [];
  const context = vm.createContext({
    model, structuredClone, ADVISOR_NAMES: { 9901: 'Synthetic Advisor' },
    text: value => String(value ?? ''), norm: value => String(value ?? '').trim().toLowerCase(),
    now: () => '2026-11-02T18:00:00Z', localDateKey: () => '2026-11-02',
    previousOperatingDateKey: () => day, isSunday: () => false,
    OPERATIONAL_METRICS_PATH: ['data', 'operational-metrics.json'],
    sourceFileHandle: async () => ({ getFile: async () => ({ text: async () => { events.push('source-read'); onRead(model); return source; }, arrayBuffer: async () => { events.push('source-read'); onRead(model); return new TextEncoder().encode(source).buffer; } }) }),
    writeJson: async (_path, value, _restoreId, writeOptions = {}) => { events.push('write'); if (typeof writeOptions.beforeTargetWrite === 'function') await writeOptions.beforeTargetWrite(); durable = JSON.stringify(value); onWrite(model); },
    readJson: async () => { events.push('readback'); return JSON.parse(durable); },
    addHistory: async (type, message, details) => { events.push('history'); history.push({ type, message, details: JSON.parse(JSON.stringify(details)) }); },
    sha256: async bytes => createHash('sha256').update(Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes)).digest('hex'), TextEncoder, TextDecoder, ArrayBuffer, Uint8Array,
    renderOverviewIntelligence: () => {},
  });
  const importer = vm.runInContext(
    section('  function sameByteContent(', '  function stopXlsxWorker') +
    section('  function usDateToIso(', '  const CONTROLLABLES') +
    section('  function parseCsv(', '  function appointmentSummaryAdvisor(') +
    section('  function parseAppointmentsCreatedSummaryCsv(', '  function parseCashClearingWorkbook(') +
    section('  function latestNextAppointmentsSnapshot(', '  const VIR_NAME_CODES =') +
    '\nNEXT_APPOINTMENT_NAMES["9901"]="synthetic advisor"; importNextAppointmentsFile', context);
  return { model, durable: () => durable, history, events, run: () => importer('synthetic-next-appointments.csv') };
}

test('Next Appointments preserves a verified zero through archive and hydration', async () => {
  const local = fixture(csv);
  await local.run();
  const archive = backupFunctions(app, local.model, day);
  const { bytes } = await archive.createBackupBytes('Synthetic Next Appointments');
  const { values } = await archive.validateBackupBytes(bytes);
  assert.equal(JSON.stringify(values['data/operational-metrics.json']), local.durable());
  assert.throws(() => archive.verifyBackupStoreOwnership(
    { store: { code: '1002', name: 'Synthetic BMW' } }, values['data/settings.json'], true
  ), /does not match Guided Setup/);
  const files = new Map(Object.entries(values).map(([name, value]) => [name, JSON.stringify(value)]));
  const restored = await hydrateWorkspace(app, files, {});
  const latest = vm.runInNewContext(
    section('  function latestNextAppointmentsSnapshot(', '  function effectiveOperationalCoverageDate(') +
    '\nlatestNextAppointmentsSnapshot', { model: restored });
  const snapshot = latest();
  assert.equal(snapshot.periodEnd, day);
  assert.equal(snapshot.sourceStoreConfidence, 'configured-destination-only');
  assert.equal(snapshot.summary.opportunities, 10);
  assert.equal(snapshot.summary.successRate, 0);
  assert.equal(snapshot.advisors['9901'].successRate, 0);
});

test('Next Appointments history is bound to the exact durable snapshot after read-back', async () => {
  const local = fixture(csv);
  await local.run();
  const durable = JSON.parse(local.durable());
  const snapshot = durable.nextAppointments.snapshots[day];
  const event = local.history.find(item => item.type === 'next-appointments-import');
  assert.ok(event, 'the verified import publishes its production history event');
  const sourceSha256 = createHash('sha256').update(new TextEncoder().encode(csv)).digest('hex');
  assert.equal(snapshot.sourceSha256, sourceSha256);
  assert.equal(event.details.sourceSha256, sourceSha256);
  assert.equal(event.details.periodStart, snapshot.periodStart);
  assert.equal(event.details.periodEnd, snapshot.periodEnd);
  assert.equal(event.details.sourceStoreConfidence, snapshot.sourceStoreConfidence);
  assert.equal(event.details.sourceSnapshotSha256,
    createHash('sha256').update(new TextEncoder().encode(JSON.stringify(snapshot))).digest('hex'));
  assert.ok(local.events.indexOf('history') > local.events.indexOf('readback'),
    'source lineage is recorded only after durable metrics read-back');
});

test('Next Appointments refuses a missing success value before persistence', async () => {
  const local = fixture(csv.replace('Success:,0%', 'Success:,'));
  await assert.rejects(local.run(), /store summary is incomplete/);
  assert.equal(local.durable(), undefined);
});

test('Next Appointments cannot use a source read from a superseded Workspace', async () => {
  const local = fixture(csv, { onRead: model => { model.root = {}; } });
  await assert.rejects(local.run(), /changed during Next Appointments preparation/);
  assert.equal(local.durable(), undefined);
});

test('Next Appointments does not expose candidate data while the durable write is pending', async () => {
  const local = fixture(csv, { onWrite: model => {
    assert.deepEqual(model.operationalMetrics.nextAppointments.snapshots, {});
  } });
  await local.run();
});

test('Next Appointments preserves a newer live revision while verification is pending', async () => {
  const local = fixture(csv, { onWrite: model => { model.operationalMetrics.updatedAt = 'newer live revision'; } });
  await assert.rejects(local.run(), /changed during Next Appointments verification/);
  assert.equal(local.model.operationalMetrics.updatedAt, 'newer live revision');
  assert.deepEqual(local.model.operationalMetrics.nextAppointments.snapshots, {});
});
