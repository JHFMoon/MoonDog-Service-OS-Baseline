#!/usr/bin/env node
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import { createHash, webcrypto } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { pathToFileURL, fileURLToPath } from "node:url";

const launcher = process.argv[2];
const manifestPath = process.argv[3];
const packagePath = process.argv[4];
if (!launcher || !manifestPath || !packagePath) throw new Error("usage: smoke_beta_package.mjs <clean-install-launcher.html> <synthetic-manifest.json> <synthetic-package.json>");

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const installRoot = path.dirname(path.resolve(launcher));
const appRoot = path.join(installRoot, "System Files");
const manifest = JSON.parse(fs.readFileSync(path.resolve(manifestPath), "utf8"));
const beta = manifest.beta;
const expectedPackageUrl = beta.packageUrl;
const packageBytes = fs.readFileSync(path.resolve(packagePath));
const packageHash = createHash("sha256").update(packageBytes).digest("hex");
if (beta.packageUrl !== expectedPackageUrl || beta.sha256 !== packageHash) {
  throw new Error("The Beta manifest does not identify the exact local package bytes.");
}
if (manifest.stable.version !== "0.10.17" || beta.migrationRequired !== false) {
  throw new Error("Beta smoke requires the unchanged Stable channel and a no-migration Beta.");
}

const runtimeSource = fs.readFileSync(path.join(repository, "assets/app.js"), "utf8");
const runtimeCatalog = runtimeSource.match(/const HANDOFF_RUNTIME_PATHS=(\[[^;]+\]);/s);
if (!runtimeCatalog) throw new Error("The reviewed runtime path catalog is unavailable.");
const trustedAllowlist = JSON.parse(runtimeCatalog[1]).filter(file => file === "index.html" || file.startsWith("assets/"));

const notFound = () => Object.assign(new Error("File or directory not found."), { name: "NotFoundError" });
function directoryHandle(folderPath) {
  return {
    name: path.basename(folderPath),
    kind: "directory",
    _path: folderPath,
    isSameEntry: async other => other?._path === folderPath,
    queryPermission: async () => "granted",
    requestPermission: async () => "granted",
    getDirectoryHandle: async (name, options = {}) => {
      if (!name || name !== path.basename(name) || name === "." || name === "..") throw new Error("Invalid directory name.");
      const child = path.join(folderPath, name);
      if (!fs.existsSync(child)) {
        if (!options.create) throw notFound();
        fs.mkdirSync(child);
      }
      if (!fs.statSync(child).isDirectory()) throw new Error("Expected a directory.");
      return directoryHandle(child);
    },
    getFileHandle: async (name, options = {}) => {
      if (!name || name !== path.basename(name) || name === "." || name === "..") throw new Error("Invalid file name.");
      const filePath = path.join(folderPath, name);
      if (!fs.existsSync(filePath) && !options.create) throw notFound();
      if (fs.existsSync(filePath) && !fs.statSync(filePath).isFile()) throw new Error("Expected a file.");
      return {
        getFile: async () => {
          if (!fs.existsSync(filePath)) throw notFound();
          const bytes = fs.readFileSync(filePath);
          return { size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
        },
        createWritable: async () => {
          let bytes;
          return {
            write: async value => { bytes = Buffer.from(value); },
            close: async () => { fs.writeFileSync(filePath, bytes); },
            abort: async () => {}
          };
        }
      };
    },
    removeEntry: async name => {
      if (!name || name !== path.basename(name) || name === "." || name === "..") throw new Error("Invalid entry name.");
      const entry = path.join(folderPath, name);
      if (!fs.existsSync(entry)) throw notFound();
      fs.rmSync(entry, { recursive: false });
    },
    entries: async function* () {
      for (const name of fs.readdirSync(folderPath)) {
        const entry = path.join(folderPath, name);
        yield [name, fs.statSync(entry).isDirectory() ? directoryHandle(entry) : null];
      }
    }
  };
}

// This is an untouched extracted clean-install layout. The smoke test must
// never fabricate the compatibility page that the installed updater requires.
const compatibilityIndex = path.join(installRoot, "index.html");
const stableHtml = fs.readFileSync(path.join(appRoot, "index.html"), "utf8");
if (!/<!doctype html>\s*<html\s+lang="en"><head>/i.test(stableHtml) ||
    stableHtml.toLowerCase().split("<head>").length !== 2 || /<base\b/i.test(stableHtml)) {
  throw new Error("Clean-install HTML cannot produce a safe origin compatibility page.");
}
const expectedCompatibility = stableHtml.replace("<head>", '<head><base href="System Files/">');
if (!fs.existsSync(compatibilityIndex)) {
  throw new Error("Unmodified clean-install ZIP has no root index.html; fresh-install update is not safe.");
}
if (fs.readFileSync(compatibilityIndex, "utf8") !== expectedCompatibility) {
  throw new Error("Clean-install root index.html does not match the bundled application.");
}
const syntheticState = path.join(appRoot, "Workspace", "data", "current-state.json");
fs.mkdirSync(path.dirname(syntheticState), { recursive: true });
fs.writeFileSync(syntheticState, '{"synthetic":true}\n');
const originalStateHash = createHash("sha256").update(fs.readFileSync(syntheticState)).digest("hex");
const protectedWorkspaceFiles = [
  ["data/settings.json", Buffer.from('{"store":"SYNTHETIC-A","theme":"dark","manual":true}\n')],
  ["imports/synthetic-source.csv", Buffer.from("ro,advisor,value\nOVERLAP-001,TEST-01,0\n")],
  ["data/open-ro-manual-edits.json", Buffer.from('{"ro":"OVERLAP-001","override":"preserve"}\n')],
  ["reports/original-source.txt", Buffer.from("Synthetic original report bytes; preserve exactly.\n")]
];
for (const [relative, bytes] of protectedWorkspaceFiles) {
  const file = path.join(appRoot, "Workspace", ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, bytes);
}
const protectedWorkspaceHashes = protectedWorkspaceFiles.map(([relative]) => [
  relative, createHash("sha256").update(fs.readFileSync(path.join(appRoot, "Workspace", ...relative.split("/")))).digest("hex")
]);
function assertProtectedWorkspace(label) {
  for (const [relative, expected] of protectedWorkspaceHashes) {
    assert.equal(createHash("sha256").update(fs.readFileSync(path.join(appRoot, "Workspace", ...relative.split("/")))).digest("hex"),
      expected, `${label} changed protected synthetic Workspace file: ${relative}`);
  }
}

const context = vm.createContext({ URL, TextDecoder, TextEncoder, Uint8Array, atob, crypto: webcrypto });
for (const file of ["verify", "package-plan", "apply-design-model", "install"]) {
  vm.runInContext(fs.readFileSync(path.join(repository, "updates", `${file}.js`), "utf8"), context);
}
const manifestUrl = "https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/main/updates/manifest.json";
const fetcher = async url => {
  if (url === manifestUrl) return { ok: true, json: async () => manifest };
  if (url === beta.packageUrl) {
    let sent = false;
    return {
      ok: true,
      headers: { get: () => String(packageBytes.length) },
      body: { getReader: () => ({
        read: async () => sent ? { done: true } : (sent = true, { done: false, value: packageBytes }),
        cancel: async () => {}
      }) }
    };
  }
  throw new Error("Unexpected package verification URL.");
};

const verifiedPackage = await context.MoonDogPackageVerification.verify({
  channel: "beta", fetcher, subtle: webcrypto.subtle
});
if (verifiedPackage.status !== "verified" || verifiedPackage.version !== beta.version) {
  throw new Error(`Beta package verification failed: ${verifiedPackage.status} ${verifiedPackage.reason || ""}`);
}
const installation = JSON.parse(fs.readFileSync(path.join(installRoot, "INSTALLATION-MANIFEST.json"), "utf8"));
if (installation.version !== manifest.stable.version || installation.updateChannel !== "stable") {
  throw new Error("The Beta update did not start from the current Stable clean-install layout.");
}
const appDirectoryHandle = directoryHandle(appRoot);
const workspaceDirectoryHandle = directoryHandle(installRoot);
const expectedPlan = await context.MoonDogPackagePlan.dryRun({
  verifiedPackage, appDirectoryHandle, trustedAllowlist, subtle: webcrypto.subtle
});
if (expectedPlan.rejected.length || expectedPlan.add.length || expectedPlan.delete.length) {
  throw new Error(`Beta package plan was not a valid in-place runtime update: ${JSON.stringify(expectedPlan)}`);
}
const ordinaryStarted = performance.now();
const result = await context.MoonDogUpdateInstall.apply({
  verifiedPackage, appDirectoryHandle, workspaceDirectoryHandle,
  trustedAllowlist, expectedPlan, confirmed: true, subtle: webcrypto.subtle
});
if (result.status !== "installed" || result.version !== beta.version) {
  throw new Error(`Beta package installation failed: ${JSON.stringify(result)}`);
}
if (createHash("sha256").update(fs.readFileSync(syntheticState)).digest("hex") !== originalStateHash) {
  throw new Error("The Beta update changed protected synthetic Workspace state.");
}
console.log("Verified Stable-to-Beta installation and protected synthetic Workspace invariance", beta.version);
const ordinaryUpdateMs = performance.now() - ordinaryStarted;

// Damage only this clean-install smoke fixture, after its synthetic state was
// created and verified above. Use the real verified package and installer;
// never manufacture repaired runtime bytes or invoke Fresh.
const repairedPaths = ["index.html", "assets/app.js"];
for (const relative of repairedPaths) fs.unlinkSync(path.join(appRoot, relative));
const repairPlan = await context.MoonDogPackagePlan.dryRun({
  verifiedPackage, appDirectoryHandle, trustedAllowlist, subtle: webcrypto.subtle
});
assert.equal(repairPlan.rejected.length, 0);
const repairEvents = [];
const repairStarted = performance.now();
const repaired = await context.MoonDogUpdateInstall.apply({
  verifiedPackage, appDirectoryHandle, workspaceDirectoryHandle, trustedAllowlist,
  expectedPlan: repairPlan, confirmed: true, subtle: webcrypto.subtle,
  onProgress: event => repairEvents.push({phase: event.phase, label: event.label})
});
const repairMs = performance.now() - repairStarted;
assert.equal(repaired.status, "installed", repaired.reason);
for (const label of ["Checking", "Repairing", "Verifying"])
  assert.ok(repairEvents.some(event => event.label === label), `Missing installer phase: ${label}`);
const installedHashes = () => repairedPaths.map(relative =>
  createHash("sha256").update(fs.readFileSync(path.join(appRoot, relative))).digest("hex"));
const repairedHashes = installedHashes();
for (const [index, relative] of repairedPaths.entries()) {
  const entry = JSON.parse(packageBytes).files.find(file => file.path === relative && file.action === "put");
  assert.ok(entry, `Verified package must carry repair bytes: ${relative}`);
  assert.equal(repairedHashes[index], entry.sha256, `Repaired bytes differ from verified package: ${relative}`);
}
const repeatPlan = await context.MoonDogPackagePlan.dryRun({
  verifiedPackage, appDirectoryHandle, trustedAllowlist, subtle: webcrypto.subtle
});
const repeatStarted = performance.now();
const repeated = await context.MoonDogUpdateInstall.apply({
  verifiedPackage, appDirectoryHandle, workspaceDirectoryHandle, trustedAllowlist,
  expectedPlan: repeatPlan, confirmed: true, subtle: webcrypto.subtle
});
const repeatUpdateMs = performance.now() - repeatStarted;
assert.equal(repeated.status, "installed", repeated.reason);
assert.deepEqual(installedHashes(), repairedHashes);
assert.equal(createHash("sha256").update(fs.readFileSync(syntheticState)).digest("hex"), originalStateHash);
// Explicit denied native-folder write authority must fail closed before any
// application write, synthetic Workspace mutation, or rollback journal change.
const pristineAppHashes = installedHashes();
const deniedAppHandle = {
  ...appDirectoryHandle,
  queryPermission: async () => "denied",
  requestPermission: async () => "denied"
};
const backupFolder = path.join(appRoot, "Workspace", "backups", "system-updates");
const beforeDeniedBackups = fs.readdirSync(backupFolder).sort();
const denied = await context.MoonDogUpdateInstall.apply({
  verifiedPackage, appDirectoryHandle: deniedAppHandle, workspaceDirectoryHandle,
  trustedAllowlist, expectedPlan: repeatPlan, confirmed: true, subtle: webcrypto.subtle
});
assert.equal(denied.status, "stopped", denied.reason);
assert.match(denied.reason, /Folder write permission was not granted/);
assert.deepEqual(installedHashes(), pristineAppHashes);
assert.equal(createHash("sha256").update(fs.readFileSync(syntheticState)).digest("hex"), originalStateHash);
assert.deepEqual(fs.readdirSync(backupFolder).sort(), beforeDeniedBackups);

// Two synthetic installations may use overlapping record IDs. An updater
// selected for Store A must reject Store B's root, leaving both untouched.
const secondRootPath = fs.mkdtempSync(path.join(path.dirname(installRoot), "moondog-foreign-update-"));
try {
  const secondData = path.join(secondRootPath, "System Files", "Workspace", "data");
  fs.mkdirSync(secondData, {recursive:true});
  const secondState = path.join(secondData, "current-state.json");
  fs.writeFileSync(secondState, '{"synthetic":true,"record":"overlapping-id","store":"B"}\n');
  const secondOriginal = fs.readFileSync(secondState);
  const firstOriginal = fs.readFileSync(syntheticState);
  const wrongStore = await context.MoonDogUpdateInstall.apply({
    verifiedPackage, appDirectoryHandle,
    workspaceDirectoryHandle: directoryHandle(secondRootPath),
    trustedAllowlist, expectedPlan: repeatPlan, confirmed: true, subtle: webcrypto.subtle
  });
  assert.equal(wrongStore.status, "stopped", wrongStore.reason);
  assert.match(wrongStore.reason, /does not belong to the selected installation/);
  assert.deepEqual(fs.readFileSync(secondState), secondOriginal);
  assert.deepEqual(fs.readFileSync(syntheticState), firstOriginal);
  assert.deepEqual(installedHashes(), pristineAppHashes);
  assert.equal(fs.existsSync(path.join(secondRootPath,"System Files","Workspace","backups")), false);
} finally {
  const parent = fs.realpathSync(path.dirname(installRoot));
  const target = fs.realpathSync(secondRootPath);
  if (!target.startsWith(parent + path.sep) || !path.basename(target).startsWith("moondog-foreign-update-"))
    throw Error("Unsafe synthetic test-directory cleanup target");
  fs.rmSync(target, {recursive:true, force:true});
}
console.log("Verified synthetic denied-write and foreign-store root refusal; app bytes, private synthetic state, and journals unchanged.");
// The ordinary Stable-to-Beta path has one clean baseline. Repeated safe
// repair/idempotent cycles provide descriptive p50/p95 observations without
// pretending that synthetic filesystem timings predict OneDrive or Edge.
const repairSamples=[repairMs], repeatSamples=[repeatUpdateMs];
for(let cycle=1;cycle<5;cycle++){
  for(const relative of repairedPaths)fs.unlinkSync(path.join(appRoot,relative));
  const cyclePlan=await context.MoonDogPackagePlan.dryRun({
    verifiedPackage,appDirectoryHandle,trustedAllowlist,subtle:webcrypto.subtle
  });
  assert.equal(cyclePlan.rejected.length,0);
  const repairStart=performance.now();
  const result=await context.MoonDogUpdateInstall.apply({
    verifiedPackage,appDirectoryHandle,workspaceDirectoryHandle,trustedAllowlist,
    expectedPlan:cyclePlan,confirmed:true,subtle:webcrypto.subtle
  });
  repairSamples.push(performance.now()-repairStart);
  assert.equal(result.status,"installed",result.reason);
  assert.deepEqual(installedHashes(),repairedHashes);
  assert.equal(createHash("sha256").update(fs.readFileSync(syntheticState)).digest("hex"),originalStateHash);
  const idempotentPlan=await context.MoonDogPackagePlan.dryRun({
    verifiedPackage,appDirectoryHandle,trustedAllowlist,subtle:webcrypto.subtle
  });
  const repeatStart=performance.now();
  const again=await context.MoonDogUpdateInstall.apply({
    verifiedPackage,appDirectoryHandle,workspaceDirectoryHandle,trustedAllowlist,
    expectedPlan:idempotentPlan,confirmed:true,subtle:webcrypto.subtle
  });
  repeatSamples.push(performance.now()-repeatStart);
  assert.equal(again.status,"installed",again.reason);
  assert.deepEqual(installedHashes(),repairedHashes);
  assert.equal(createHash("sha256").update(fs.readFileSync(syntheticState)).digest("hex"),originalStateHash);
}
// Use a production-generated backup to construct a synthetic interrupted
// apply state. Run production inspection/recovery against disk-backed handles
// before the actual installed file:// launcher is restarted.
const recoveryBackupName = repeated.backupName;
assert.match(recoveryBackupName, /^MoonDog-Update-Backup-[A-Za-z0-9-]+$/);
const recoveryBackup = path.join(appRoot, "Workspace", "backups", "system-updates", recoveryBackupName);
const recoveryJournalPath = path.join(recoveryBackup, "journal.json");
const verifiedJournalBytes = fs.readFileSync(recoveryJournalPath);
const recoveryJournal = JSON.parse(verifiedJournalBytes.toString("utf8"));
assert.equal(recoveryJournal.status, "verified");
assert.ok(recoveryJournal.inventory.some(item => item.path === "assets/app.js" && item.existed));
assert.equal(recoveryJournal.installationId,
  JSON.parse(fs.readFileSync(path.join(appRoot, "MOONDOG_UPDATE_IDENTITY.json"), "utf8")).installationId);
recoveryJournal.status = "applying";
fs.writeFileSync(recoveryJournalPath, JSON.stringify(recoveryJournal));
const damagedApplicationBytes = Buffer.from("synthetic interrupted application write");
fs.writeFileSync(path.join(appRoot, "assets/app.js"), damagedApplicationBytes);
assert.equal(createHash("sha256").update(fs.readFileSync(path.join(appRoot, "assets/app.js"))).digest("hex"),
  createHash("sha256").update(damagedApplicationBytes).digest("hex"));
const inspectedRecovery = await context.MoonDogUpdateInstall.inspectRecovery({
  appDirectoryHandle, workspaceDirectoryHandle, backupName: recoveryBackupName,
  trustedAllowlist, subtle: webcrypto.subtle
});
assert.equal(inspectedRecovery.status, "recoverable", inspectedRecovery.reason);
assert.equal(fs.readFileSync(recoveryJournalPath, "utf8").includes('"status":"applying"'), true);
const applyingJournalBytes = fs.readFileSync(recoveryJournalPath);
const damagedAppBytes = fs.readFileSync(path.join(appRoot, "assets/app.js"));
const deniedRecoveryRoot = {
  ...workspaceDirectoryHandle,
  queryPermission: async () => "denied",
  requestPermission: async () => "denied"
};
const deniedRecovery = await context.MoonDogUpdateInstall.inspectRecovery({
  appDirectoryHandle, workspaceDirectoryHandle: deniedRecoveryRoot, backupName: recoveryBackupName,
  trustedAllowlist, subtle: webcrypto.subtle
});
assert.equal(deniedRecovery.status, "recovery-required");
assert.deepEqual(fs.readFileSync(path.join(appRoot, "assets/app.js")), damagedAppBytes);
assertProtectedWorkspace("permission-denied recovery");
const foreignRecoveryRootPath = fs.mkdtempSync(path.join(path.dirname(installRoot), "moondog-recovery-foreign-"));
try {
  const wrongStoreRecovery = await context.MoonDogUpdateInstall.inspectRecovery({
    appDirectoryHandle, workspaceDirectoryHandle: directoryHandle(foreignRecoveryRootPath),
    backupName: recoveryBackupName, trustedAllowlist, subtle: webcrypto.subtle
  });
  assert.equal(wrongStoreRecovery.status, "recovery-required");
  assert.deepEqual(fs.readFileSync(path.join(appRoot, "assets/app.js")), damagedAppBytes);
  assertProtectedWorkspace("wrong-store recovery");
} finally {
  const parent = fs.realpathSync(path.dirname(installRoot));
  const target = fs.realpathSync(foreignRecoveryRootPath);
  if (!target.startsWith(parent + path.sep) || !path.basename(target).startsWith("moondog-recovery-foreign-"))
    throw Error("Unsafe synthetic recovery test-directory cleanup target");
  fs.rmSync(target, {recursive:true, force:true});
}
fs.writeFileSync(recoveryJournalPath, Buffer.from("{invalid synthetic journal"));
const invalidRecovery = await context.MoonDogUpdateInstall.inspectRecovery({
  appDirectoryHandle, workspaceDirectoryHandle, backupName: recoveryBackupName,
  trustedAllowlist, subtle: webcrypto.subtle
});
assert.equal(invalidRecovery.status, "recovery-required");
assert.deepEqual(fs.readFileSync(path.join(appRoot, "assets/app.js")), damagedAppBytes);
assertProtectedWorkspace("invalid-journal recovery");
fs.writeFileSync(recoveryJournalPath, applyingJournalBytes);
const recoveryResult = await context.MoonDogUpdateInstall.recover({
  appDirectoryHandle, workspaceDirectoryHandle, backupName: recoveryBackupName,
  trustedAllowlist, confirmed: true, subtle: webcrypto.subtle
});
assert.equal(recoveryResult.status, "restored", recoveryResult.reason);
const restoredAppJs = fs.readFileSync(path.join(appRoot, "assets/app.js"));
const expectedAppJs = JSON.parse(packageBytes).files.find(file => file.path === "assets/app.js");
assert.equal(createHash("sha256").update(restoredAppJs).digest("hex"), expectedAppJs.sha256,
  "recovery must read back exact trusted installed application bytes");
assert.equal(JSON.parse(fs.readFileSync(recoveryJournalPath, "utf8")).status, "restored",
  "recovery journal must durably read back as restored");
assert.deepEqual(installedHashes(), repairedHashes);
assert.equal(createHash("sha256").update(fs.readFileSync(syntheticState)).digest("hex"), originalStateHash);
assertProtectedWorkspace("interrupted-update recovery");
const repeatedRecovery = await context.MoonDogUpdateInstall.recover({
  appDirectoryHandle, workspaceDirectoryHandle, backupName: recoveryBackupName,
  trustedAllowlist, confirmed: true, subtle: webcrypto.subtle
});
assert.equal(repeatedRecovery.status, "restored", repeatedRecovery.reason);
assert.deepEqual(fs.readFileSync(path.join(appRoot, "assets/app.js")), restoredAppJs);
assert.equal(JSON.parse(fs.readFileSync(recoveryJournalPath, "utf8")).status, "restored");
assertProtectedWorkspace("idempotent recovery");
console.log("Verified production interrupted-update journal inspection, rollback, durable readback and idempotent replay; Workspace originals and overrides preserved.");
const distribution=values=>{
  const sorted=[...values].sort((a,b)=>a-b);
  return {samples:sorted.length,p50Ms:sorted[Math.ceil(sorted.length*.5)-1],
    p95Ms:sorted[Math.ceil(sorted.length*.95)-1]};
};
console.log("Synthetic production updater repair timing", JSON.stringify({
  scope: "one Stable-to-Beta sample, five repair and five idempotent-repeat samples; production installer in synthetic local filesystem VM; no OneDrive, native Edge permission, or physical-device latency claim",
  ordinaryUpdateMs, repairMs, repeatUpdateMs, repairDistribution:distribution(repairSamples),
  repeatDistribution:distribution(repeatSamples), repairedPaths
}));

const browser = await chromium.launch({ headless: true, channel: process.env.MOONDOG_BROWSER_CHANNEL || undefined });
const page = await browser.newPage();
const pageErrors = [];
page.on("pageerror", error => pageErrors.push(String(error?.stack || error)));
try {
  await page.goto(pathToFileURL(path.resolve(launcher)).href, { waitUntil: "load", timeout: 30000 });
  await page.waitForURL(url => url.protocol === "file:" && url.pathname.endsWith("/index.html"), { timeout: 10000 });
  await page.waitForFunction(expected => globalThis.MoonDogInstalledVersion === expected, beta.version, { timeout: 15000 });
  const runtime = await page.evaluate(() => ({
    version: globalThis.MoonDogInstalledVersion,
    title: document.title,
    ready: document.readyState
  }));
  if (runtime.version !== beta.version || runtime.ready !== "complete" ||
      !/Service Operations Dashboard/i.test(runtime.title) || pageErrors.length) {
    throw new Error(`Installed Beta runtime did not launch cleanly: ${JSON.stringify({ runtime, pageErrors })}`);
  }
  const workbookSource = new TextDecoder().decode(
    Buffer.from(JSON.parse(packageBytes).files.find(file => file.path === "assets/app.js")?.contentBase64 || "", "base64")
  );
  // Exercise the actual packaged generator with the browser's pinned XLSX,
  // ZIP and XML implementations. No connected Workspace or real identities.
  const sourceText = workbookSource || runtimeSource;
  function section(start, end) {
    const a = sourceText.indexOf(start), b = sourceText.indexOf(end, a + start.length);
    if (a < 0 || b <= a) throw new Error(`Workbook smoke extraction failed: ${start}`);
    return sourceText.slice(a, b);
  }
  const workbookHarness = [
    section("  async function protectEditableWorkbook(", "  function workbookSheetName("),
    section("  function workbookSheetName(", "  function validateReturnedWorkbookFreshness("),
    section("  function workbookIssuanceId(", "  async function validateReturnedWorkbookIssuance("),
    section("  async function workbookBytes(", "  async function generateWorkbook("),
    section("  function selectableHandoffAdvisors()", "  const selectedHandoffCodes"),
    section("  const selectedHandoffCodes", "  async function generateAdvisorHandoffWorkbook(")
  ].join("\n");
  const workbookResult = await page.evaluate(async source => {
    const model = {settings: {storeName: "Synthetic", advisors: {}}, state: {records: []}};
    const names = {};
    for (let i = 1; i <= 9; i++) {
      const code = String(100 + i), name = i === 9 ? "Synthetic / long advisor name exceeding Excel limits" : `Synthetic Advisor ${i}`;
      names[code] = name;
      model.settings.advisors[code] = {number: code, name, active: i !== 8};
      model.state.records.push({id: `synthetic-${i}`, ro: `DEMO-${i}`, advisorCode: code, advisor: name, management: {}});
    }
    const make = new Function("model", "ADVISOR_NAMES", `
      const text = value => String(value ?? ""), norm = value => text(value).trim().toLowerCase();
      const RETURN_ID_HEADER="__MoonDog RO ID", RETURN_BASELINE_HEADER="__MoonDog Last Update", RETURN_STATUS_ID_HEADER="__MoonDog Status ID", RETURN_ISSUANCE_CELL="Q1";
      const supervisorAdvisorCodes=()=>Object.keys(ADVISOR_NAMES), statusForRecord=()=>"Open", normalizeCommunication=value=>value||"", resolveStatusId=()=>"open", managementStatuses=()=>["Open"], COMMUNICATION_STATUSES=["", "Contacted"], validAdvisorIdentity=(code,name)=>Boolean(code&&name);
      const ui={"view-open-ro":document.querySelector("#view-open-ro")}, run=operation=>operation();
      const generateAdvisorHandoffWorkbook=()=>{throw Error("Selection smoke must not write a Workspace");};
      ${source}
      return {workbookBytes,validateWorkbookBytes,selectableHandoffAdvisors,ensureAdvisorHandoffUi,renderAdvisorHandoff};
    `);
    const api = make(model, names), all = Object.keys(names);
    model.root = {};
    document.getElementById("handoffTools")?.remove();
    api.ensureAdvisorHandoffUi();
    document.getElementById("handoffToggle").click();
    if (!document.getElementById("handoffGenerate").disabled) throw Error("Zero-selection export is enabled");
    const boxes=[...document.querySelectorAll("#handoffList input")];
    if(boxes.length!==9)throw Error("Handoff UI has a fixed advisor limit");
    for(const count of [1,3]) {
      document.getElementById("handoffClear").click();
      for(let i=0;i<count;i++) { const box=document.querySelectorAll("#handoffList input")[i]; box.checked=true; box.dispatchEvent(new Event("change",{bubbles:true})); }
      if(!document.getElementById("handoffCount").textContent.startsWith(count+" of 9")||document.getElementById("handoffGenerate").disabled)throw Error("Handoff subset selection failed");
    }
    document.getElementById("handoffSelectAll").click();
    if(!document.getElementById("handoffCount").textContent.startsWith("9 of 9"))throw Error("Select all failed");
    document.getElementById("handoffClear").click();
    if(!document.getElementById("handoffGenerate").disabled)throw Error("Clear left export enabled");
    if (api.selectableHandoffAdvisors().length !== 9) throw Error("Handoff roster lost an advisor");
    let emptyRejected = false;
    try { await api.workbookBytes("", [], true); } catch (_) { emptyRejected = true; }
    if (!emptyRejected) throw Error("Empty handoff was accepted");
    for (const codes of [[all[0]], all.slice(0, 3), all]) {
      const bytes = await api.workbookBytes("", codes, true);
      const validation = await api.validateWorkbookBytes(bytes, "", codes, true);
      if (validation.recordCount !== codes.length || validation.expectedSheets.length !== codes.length) throw Error("Handoff count mismatch");
    }
    const id = "123e4567-e89b-42d3-a456-426614174000";
    const official = await api.workbookBytes(id);
    const validation = await api.validateWorkbookBytes(official, id);
    if (validation.issuanceId !== id || validation.recordCount !== 9) throw Error("Official issuance did not round-trip");
    return {advisors: 9, subsets: [1, 3, 9], uiSelections: [0,1,3,9], emptyRejected, officialIssuance: "verified"};
  }, workbookHarness);
  console.log("Verified packaged Supervisor Workbook and outbound handoff XLSX round trips", workbookResult);

  // Render the installed Settings update UI in the real file:// browser.
  // The earlier smoke uses the production verified-package installer and real
  // synthetic filesystem. This second UI-only probe substitutes explicit
  // callbacks and never writes a local Workspace or application file.
  const syntheticNextVersion = beta.version.replace(/beta\.(\d+)$/,
    (_whole, number) => "beta." + (Number(number) + 1));
  assert.notEqual(syntheticNextVersion, beta.version);
  // First-run clean installs may collapse the Settings sidebar destination.
  // Exercise the actual navigation handler without treating menu visibility
  // as part of this repair-progress regression.
  await page.evaluate(() => {
    const settings = document.querySelector('.nav-item[data-view="settings"]');
    if (!settings) throw Error("Installed Settings navigation is missing");
    settings.click();
  });
  await page.locator("#settings-update").waitFor({state:"visible", timeout:8000});
  await page.evaluate(nextVersion => {
    const missing = () => Object.assign(new Error("Synthetic missing entry"), {name:"NotFoundError"});
    const system = {
      name:"System Files",kind:"directory",isSameEntry:async other=>other===system,
      getFileHandle:async (name,options)=>{
        if(name==="index.html" && options?.create===false)return {kind:"file"};
        throw missing();
      },
      getDirectoryHandle:async (name,options)=>{
        if(name==="Workspace" && options?.create===false)return {kind:"directory"};
        throw missing();
      }
    };
    const root = {
      name:"Synthetic repair UX installation",kind:"directory",
      resolve:async target=>target===system?["System Files"]:null,
      getDirectoryHandle:async (name, options) => {
        if(name==="System Files" && options?.create===false)return system;
        throw missing();
      }
    };
    globalThis.__moondogSettingsModel = {
      ...(globalThis.__moondogSettingsModel || {}), applicationRoot:root
    };
    globalThis.MoonDogUpdateInstall.listBackups = async () => [];
    globalThis.MoonDogUpdateCheck.check = async () =>
      new Promise(resolve => {
        globalThis.__moondogResolveCheck = () => resolve({
          status:"newer-version", version:nextVersion, channel:"beta",
          packageUrl:"https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/main/synthetic",
          sha256:"a".repeat(64)
        });
      });
    globalThis.MoonDogPackageVerification.verify = async options => ({
      status:"verified", version:options?.version||nextVersion,
      channel:(options?.version||nextVersion).includes("-beta.")?"beta":"stable",
      sha256:"a".repeat(64), migrationRequired:false,
      minimumCompatibleVersion:"0.10.17"
    });
    globalThis.MoonDogPackagePlan.dryRun = async ({verifiedPackage}) => ({
      add:[], replace:verifiedPackage.version===nextVersion?["assets/app.js"]:[],
      delete:[], unchanged:[], rejected:[]
    });
    // Retain the real production installer for a separate denied-permission
    // browser proof; the phase-rendering fixture below is deliberately mocked.
    globalThis.__moondogProductionInstallApply = globalThis.MoonDogUpdateInstall.apply;
    globalThis.MoonDogUpdateInstall.apply = async ({onProgress}) =>
      new Promise(resolve => {
        globalThis.__moondogEmitRepairPhase = event => onProgress(event);
        globalThis.__moondogFinishRepair = () => resolve({
          status:"stopped",reason:"Synthetic permission denied; no files changed."
        });
      });
    globalThis.confirm = () => true;
    const channel = document.getElementById("updateChannel");
    channel.value = "beta";
    channel.dispatchEvent(new Event("change", {bubbles:true}));
    document.dispatchEvent(new Event("moondog-data"));
  }, syntheticNextVersion);
  await page.locator("#checkMoonDogUpdate").click();
  await page.waitForFunction(() =>
    document.getElementById("updateProgressLabel")?.textContent==="Checking for updates");
  assert.equal(await page.locator("#updateProgress").isVisible(), true);
  await page.waitForFunction(() => typeof globalThis.__moondogResolveCheck==="function");
  await page.evaluate(() => globalThis.__moondogResolveCheck());
  await page.waitForFunction(() =>
    document.getElementById("installMoonDogUpdate")?.disabled===false);
  await page.evaluate(() => document.getElementById("installMoonDogUpdate").click());
  await page.waitForFunction(() =>
    typeof globalThis.__moondogEmitRepairPhase==="function");
  for (const event of [
    {phase:"check",label:"Checking",percent:10,detail:"Inspecting synthetic application files"},
    {phase:"repair",label:"Repairing",percent:55,detail:"Restoring synthetic verified software"},
    {phase:"verify",label:"Verifying",percent:85,detail:"Checking synthetic repaired hashes"}
  ]) {
    await page.evaluate(value => globalThis.__moondogEmitRepairPhase(value), event);
    await page.waitForFunction(label =>
      document.getElementById("updateProgressLabel")?.textContent===label, event.label);
    assert.equal(await page.locator("#updateProgress").isVisible(), true);
    assert.match(await page.locator("#updateProgressState").textContent(), /WORKING/);
  }
  await page.evaluate(() => globalThis.__moondogFinishRepair());
  await page.waitForFunction(() =>
    document.getElementById("updateProgressState")?.textContent.includes("STOPPED"));
  assert.match(await page.locator("#updateStatus").textContent(),
    /Synthetic permission denied; no files changed/);
  assert.equal(pageErrors.length, 0);
  console.log("Verified browser-rendered update progression and stopped-error UX using synthetic callback driver; not browser permission or real file repair proof.");
  // STOPPED is painted before setProgress finishes yielding and the controller
  // finally releases busy. Wait for the real Check control before replacing
  // the fixture root; a click on its disabled predecessor is silently ignored.
  await page.waitForFunction(() =>
    document.getElementById("checkMoonDogUpdate")?.disabled===false);
  // Unlike the phase-only callback driver above, exercise the actual shipped
  // installer through the installed Settings controller. Synthetic native
  // handles deny read/write authority before any application bytes can move.
  await page.evaluate(async nextVersion => {
    const bytes = new TextEncoder().encode("MoonDog synthetic denied-folder proof");
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const sha256 = [...hash].map(value => value.toString(16).padStart(2, "0")).join("");
    const missing = () => Object.assign(new Error("Missing synthetic folder"), {name:"NotFoundError"});
    let forbiddenOperations = 0;
    const deniedSystem = {
      name:"System Files", kind:"directory",
      queryPermission:async () => "denied", requestPermission:async () => "denied",
      isSameEntry:async other => other===deniedSystem,
      // Read-only path existence is allowed for root preflight; actual app
      // byte access and every write remain forbidden in this synthetic store.
      getFileHandle:async (name,options) => {
        if(name==="index.html" && options?.create===false)return {
          kind:"file",getFile:async()=>{forbiddenOperations++;throw Error("Application content read after denial");}
        };
        forbiddenOperations++;throw Error("Application file access after denial");
      },
      getDirectoryHandle:async (name,options) => {
        if(name==="Workspace" && options?.create===false)return {kind:"directory"};
        throw missing();
      }
    };
    const deniedRoot = {
      name:"Synthetic read-only installation",kind:"directory",
      queryPermission:async () => "denied",requestPermission:async () => "denied",
      resolve:async target=>target===deniedSystem?["System Files"]:null,
      getDirectoryHandle:async (name, options) => {
        if(name==="System Files" && options?.create===false)return deniedSystem;
        throw missing();
      }
    };
    globalThis.__moondogDeniedFileOperations = () => forbiddenOperations;
    globalThis.__moondogSettingsModel = {
      ...(globalThis.__moondogSettingsModel || {}), applicationRoot:deniedRoot
    };
    let productionInstallCalls = 0;
    globalThis.__moondogProductionInstallCalls = () => productionInstallCalls;
    globalThis.MoonDogUpdateInstall.apply = async options => {
      productionInstallCalls++;
      return globalThis.__moondogProductionInstallApply(options);
    };
    globalThis.MoonDogUpdateInstall.listBackups = async () => [];
    globalThis.MoonDogUpdateCheck.check = async () => ({
      status:"newer-version",version:nextVersion,channel:"beta",
      sha256,packageUrl:"https://example.test/synthetic-denied-folder"
    });
    globalThis.MoonDogPackageVerification.verify = async options => ({
      status:"verified",version:options?.version||nextVersion,
      channel:(options?.version||nextVersion).includes("-beta.")?"beta":"stable",sha256,bytes,
      minimumCompatibleVersion:"0.10.17",migrationRequired:false
    });
    globalThis.MoonDogPackagePlan.dryRun = async ({verifiedPackage}) => ({
      add:[],replace:verifiedPackage.version===nextVersion?["assets/app.js"]:[],
      delete:[],unchanged:[],rejected:[]
    });
    document.dispatchEvent(new Event("moondog-data"));
  }, syntheticNextVersion);
  await page.locator("#checkMoonDogUpdate").click();
  await page.waitForFunction(() =>
    document.getElementById("installMoonDogUpdate")?.disabled===false);
  await page.evaluate(() => document.getElementById("installMoonDogUpdate").click());
  await page.waitForFunction(() =>
    document.getElementById("updateProgressState")?.textContent.includes("STOPPED"));
  assert.match(await page.locator("#updateStatus").textContent(),
    /Folder write permission was not granted|Folder write permission was lost/);
  assert.equal(await page.evaluate(() => globalThis.__moondogProductionInstallCalls()),1);
  assert.equal(await page.evaluate(() => globalThis.__moondogDeniedFileOperations()),0);
  assert.deepEqual(installedHashes(),repairedHashes);
  assert.equal(createHash("sha256").update(fs.readFileSync(syntheticState)).digest("hex"),originalStateHash);
  assert.equal(pageErrors.length,0);
  console.log("Verified installed file:// Settings invokes actual production installer and refuses denied native folder permission without application file reads; synthetic handles only.");
  // A denied update must not survive a real installed file:// browser restart
  // as a falsely promoted runtime version or silently start another repair.
  await page.reload({waitUntil:"load",timeout:30000});
  await page.waitForURL(url=>url.protocol==="file:"&&url.pathname.endsWith("/index.html"),{timeout:10000});
  await page.waitForFunction(expected=>globalThis.MoonDogInstalledVersion===expected,
    beta.version,{timeout:15000});
  assert.equal(await page.evaluate(()=>globalThis.MoonDogInstalledVersion),beta.version,
    "restart after denied update must boot the original verified installed Beta");
  assert.deepEqual(installedHashes(),repairedHashes,
    "browser restart must not trigger a silent application repair or replacement");
  assert.equal(createHash("sha256").update(fs.readFileSync(syntheticState)).digest("hex"),
    originalStateHash,"browser restart must not change synthetic private Workspace");
  assert.equal(pageErrors.length,0);
  console.log("Verified file:// browser restart after production interrupted-update recovery and denied-update refusal preserves trusted Beta and synthetic Workspace bytes.");
  console.log("Verified repaired Beta installation and repeat update launched through file://", runtime);
} finally {
  await browser.close();
}
