const SYNTHETIC_STORES = new Set([
  "SYNTHETIC Alpha Motors\u00009001",
  "SYNTHETIC Bravo Motors\u00009002"
]);

export async function acceptSyntheticSaprReview(dialog, { fileName, storeName, storeCode, periodStart='2026-11-01', periodEnd='2026-11-19' }) {
  const expected =
    `Review SAPR import: ${fileName}\n\n` +
    `Confirm the original workbook is for ${storeName} (${storeCode}), and verify its complete date range (${periodStart} through ${periodEnd}) and advisor detail before saving.\n\nFirst-seen advisors: Synthetic Advisor (101). ` +
    "This unsigned report cannot prove source dealership automatically. Continue?";
  const authorized = fileName === "synthetic-sapr.xlsx" &&
    SYNTHETIC_STORES.has(`${storeName}\u0000${storeCode}`);

  if (!authorized || dialog.type() !== "confirm" || dialog.message() !== expected) {
    await dialog.dismiss();
    throw new Error("Unexpected SAPR review prompt; synthetic import was refused.");
  }

  await dialog.accept();
  return { fileName, storeName, storeCode, reviewed: true };
}
