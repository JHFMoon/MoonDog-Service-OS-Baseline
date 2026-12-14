const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const syntheticSha256 = require('./helpers/synthetic-sha256.cjs');

const app = readFileSync(path.join(__dirname, '../assets/app.js'), 'utf8');
const byteGuardStart = app.indexOf('  function sameByteContent(');
const byteGuardEnd = app.indexOf('\n  function stopXlsxWorker', byteGuardStart);
const byteGuard = app.slice(byteGuardStart, byteGuardEnd);
const deleteGuardStart = app.indexOf('  async function removeSourceEntryWithByteGuard(');
const deleteGuardEnd = app.indexOf('\n  async function removeSourceEntry(', deleteGuardStart);
const deleteGuard = app.slice(deleteGuardStart, deleteGuardEnd);
const start = app.indexOf('  async function importManagerSource(');
const end = app.indexOf('  async function classifyImportFile(', start);
assert.ok(start >= 0 && end > start);

function fixture({ onWrite = async () => {}, onOpen = async () => {}, corrupt = false, replaceBeforeTargetWrite = false, replaceAfterTargetWrite = false } = {}) {
  const period = '2026-10-31';
  const original = { mediaAsrTech: { directory: { 9001: { sourceAliases: ['Original'] } } } };
  const model = { root: {}, operationalMetrics: original };
  const events = [];
  const sourceBytes = new TextEncoder().encode('synthetic manager report');
  let currentBytes = new Uint8Array(sourceBytes);
  let replacementInstalled = false;
  const sourceHandle = { getFile: async () => { await onOpen(model); return { lastModified: 1, arrayBuffer: async () => currentBytes.slice().buffer }; } };
  const deleteGuards = new Map();
  let durable;
  const context = vm.createContext({
    model, structuredClone, TextEncoder, ArrayBuffer, Uint8Array, sha256: syntheticSha256,
    parseSorWorkbook: () => {}, parseAppointmentActivityWorkbook: () => {},
    parseMediaAsrAdvisorWorkbook: () => {}, parseMediaAsrTechWorkbook: () => {}, parseOpenRoSummaryWorkbook: () => {},
    parseEfficiencyWorkbook: () => ({
      periodStart: '2026-10-01', periodEnd: period, store: { clockHours: 100 },
      technicians: [{ number: '9001', name: 'Synthetic Alias' }],
    }),
    workbookGrid: () => ({ rows: [] }),
    sourceFileHandle: async () => sourceHandle,
    dailyEvidenceDate: (_family, source) => source.periodEnd,
    managerConflictObservationDate: (_family, source) => source.periodEnd,
    pruneDatedSnapshots: snapshots => snapshots,
    localDateKey: () => period, now: () => '2026-11-04T12:00:00Z',
    OPERATIONAL_METRICS_PATH: ['data', 'operational-metrics.json'],
    xlsxSourceDeleteGuards: deleteGuards,
    writeJson: async (_path, next, _restoreId, writeOptions = {}) => {
      events.push('write');
      if (replaceBeforeTargetWrite) currentBytes = new TextEncoder().encode('synthetic replacement report');
      if (typeof writeOptions.beforeTargetWrite === 'function') await writeOptions.beforeTargetWrite();
      durable = structuredClone(next);
      await onWrite(model);
    },
    readJson: async () => {
      if (replaceAfterTargetWrite && !replacementInstalled) {
        currentBytes = new TextEncoder().encode('synthetic replacement report');
        replacementInstalled = true;
      }
      if (corrupt) durable.mediaAsrTech.directory['9001'].sourceAliases = ['Wrong'];
      return durable;
    },
    addHistory: async () => events.push('history'),
    removeSourceEntry: async name => {
      const expected = deleteGuards.get(name);
      if (expected && !Buffer.from(currentBytes).equals(Buffer.from(expected)))
        throw new Error(`${name} changed while it was being checked and was left in place.`);
      events.push('cleanup');
    },
  });
  const run = vm.runInContext(byteGuard + '\n' + deleteGuard + '\n' + app.slice(start, end) + '\nimportManagerSource', context);
  return { model, original, events, run: () => run('synthetic-efficiency.xlsx', 'efficiency', sourceBytes, true) };
}

test('manager report exposes its values and alias only after durable verification', async () => {
  const f = fixture({ onWrite: async model => {
    assert.equal(model.operationalMetrics, f.original);
    assert.equal(model.operationalMetrics.efficiency, undefined);
    assert.deepEqual(model.operationalMetrics.mediaAsrTech.directory['9001'].sourceAliases, ['Original']);
  }});
  await f.run();
  assert.equal(f.model.operationalMetrics.efficiency.snapshots['2026-10-31'].store.clockHours, 100);
  assert.deepEqual(Array.from(f.model.operationalMetrics.mediaAsrTech.directory['9001'].sourceAliases),
    ['Original', 'Synthetic Alias']);
  assert.deepEqual(f.events, ['write', 'history', 'cleanup']);
});

test('manager report refuses stale preparation and full-payload readback mismatch', async () => {
  const stale = fixture({ onOpen: async model => { model.root = {}; } });
  await assert.rejects(stale.run(), /changed during report preparation/);
  assert.deepEqual(stale.events, []);
  assert.equal(stale.model.operationalMetrics, stale.original);

  const corrupt = fixture({ corrupt: true });
  await assert.rejects(corrupt.run(), /could not be verified/);
  assert.equal(corrupt.model.operationalMetrics, corrupt.original);
  assert.deepEqual(corrupt.events, ['write']);
});

test('shared manager importer refuses a changed source at the durable target-write boundary', async () => {
  const f = fixture({ replaceBeforeTargetWrite: true });
  await assert.rejects(f.run(), /efficiency source changed before durable write; no durable update occurred/);
  assert.equal(f.model.operationalMetrics, f.original);
  assert.deepEqual(f.events, ['write']);
});

test('shared manager importer retains a replacement source that appears before cleanup', async () => {
  const f = fixture({ replaceAfterTargetWrite: true });
  await assert.rejects(f.run(), /synthetic-efficiency\.xlsx changed while it was being checked and was left in place/);
  assert.equal(f.model.operationalMetrics.efficiency.snapshots['2026-10-31'].store.clockHours, 100);
  assert.equal(f.events.includes('cleanup'), false);
});
