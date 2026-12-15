const test = require('node:test');
const assert = require('node:assert/strict');

let acceptSyntheticSaprReview;
test.before(async () => {
  ({ acceptSyntheticSaprReview } = await import('../scripts/helpers/synthetic_sapr_review.mjs'));
});

function dialogFor(message, type = 'confirm') {
  return {
    accepted: false,
    dismissed: false,
    type: () => type,
    message: () => message,
    async accept() { this.accepted = true; },
    async dismiss() { this.dismissed = true; }
  };
}

function expectedMessage(storeName, storeCode) {
  return `Review SAPR import: synthetic-sapr.xlsx\n\nConfirm the original workbook is for ${storeName} (${storeCode}), and verify its complete date range (2026-11-01 through 2026-11-19) and advisor detail before saving.\n\nFirst-seen advisors: Synthetic Advisor (101). This unsigned report cannot prove source dealership automatically. Continue?`;
}

test('accepts only the exact synthetic SAPR review for either isolated store', async () => {
  for (const [storeName, storeCode] of [
    ['SYNTHETIC Alpha Motors', '9001'],
    ['SYNTHETIC Bravo Motors', '9002']
  ]) {
    const dialog = dialogFor(expectedMessage(storeName, storeCode));
    assert.deepEqual(await acceptSyntheticSaprReview(dialog, {
      fileName: 'synthetic-sapr.xlsx', storeName, storeCode
    }), { fileName: 'synthetic-sapr.xlsx', storeName, storeCode, reviewed: true });
    assert.equal(dialog.accepted, true);
    assert.equal(dialog.dismissed, false);
  }
});

test('dismisses and refuses a mismatched workbook or store identity', async () => {
  for (const [fileName, storeName, storeCode] of [
    ['real-report.xlsx', 'SYNTHETIC Alpha Motors', '9001'],
    ['synthetic-sapr.xlsx', 'SYNTHETIC Alpha Motors', '9002'],
    ['synthetic-sapr.xlsx', 'SYNTHETIC Other Motors', '9001']
  ]) {
    const dialog = dialogFor(expectedMessage('SYNTHETIC Alpha Motors', '9001'));
    await assert.rejects(acceptSyntheticSaprReview(dialog, { fileName, storeName, storeCode }), /synthetic import was refused/);
    assert.equal(dialog.accepted, false);
    assert.equal(dialog.dismissed, true);
  }
});

test('dismisses unexpected prompt types and altered review text', async () => {
  for (const dialog of [
    dialogFor(expectedMessage('SYNTHETIC Alpha Motors', '9001'), 'prompt'),
    dialogFor(expectedMessage('SYNTHETIC Bravo Motors', '9002'))
  ]) {
    await assert.rejects(acceptSyntheticSaprReview(dialog, {
      fileName: 'synthetic-sapr.xlsx', storeName: 'SYNTHETIC Alpha Motors', storeCode: '9001'
    }), /synthetic import was refused/);
    assert.equal(dialog.accepted, false);
    assert.equal(dialog.dismissed, true);
  }
});
