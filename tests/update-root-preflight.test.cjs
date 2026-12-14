"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "assets", "moondog-update-settings.js"), "utf8");
const missing = () => Object.assign(new Error("Missing synthetic file"), { name: "NotFoundError" });
const manifest = {
  format: "service-operations-dashboard-clean-install", formatVersion: 1, version: "0.10.17",
  applicationRoot: "System Files", workspaceRoot: "System Files/Workspace",
  launcher: "00 - OPEN DASHBOARD.html", workspaceProtectedFromUpdates: true,
  files: [{ path: "System Files/index.html", sha256: "a".repeat(64) }]
};

function folder({ name = "Outer Dashboard", systemPresent = true, index = true,
                  workspace = true, cleanManifest = null, denied = false } = {}) {
  const calls = [];
  const system = {
    kind: "directory",
    isSameEntry: async other => other === system,
    getDirectoryHandle: async (child, options) => {
      calls.push("system/directory:" + child);
      assert.equal(options.create, false);
      if (child !== "Workspace" || !workspace) throw missing();
      return { kind: "directory" };
    },
    getFileHandle: async (child, options) => {
      calls.push("system/file:" + child);
      assert.equal(options.create, false);
      if (child !== "index.html" || !index) throw missing();
      return { kind: "file" };
    }
  };
  const root = {
    name, kind: "directory",
    resolve: async target => target === system ? ["System Files"] : null,
    getDirectoryHandle: async (child, options) => {
      calls.push("root/directory:" + child);
      assert.equal(options.create, false);
      if (denied) throw Object.assign(new Error("Access denied"), { name: "NotAllowedError" });
      if (child !== "System Files" || !systemPresent) throw missing();
      return system;
    },
    getFileHandle: async (child, options) => {
      calls.push("root/file:" + child);
      assert.equal(options.create, false);
      if (child !== "INSTALLATION-MANIFEST.json" || !cleanManifest) throw missing();
      return { kind: "file", getFile: async () => ({
        size: JSON.stringify(cleanManifest).length,
        text: async () => JSON.stringify(cleanManifest)
      }) };
    }
  };
  return { root, system, calls };
}

function harness(selected, updateStatus = "newer-version") {
  const fields = new Map(), listeners = new Map(), events = [];
  const model = { applicationRoot: selected.root };
  let folderActions = 0;
  const timers = new Map();
  function field(id) {
    if (!fields.has(id)) fields.set(id, {
      textContent: "", value: "", disabled: false, hidden: false, style: {},
      setAttribute() {}, removeAttribute() {}, addEventListener(type, callback) {
        listeners.set(id + ":" + type, callback);
      }
    });
    return fields.get(id);
  }
  const card = { innerHTML: "", querySelector: selector => field(selector.slice(1)) };
  const document = {
    getElementById: id => id === "view-settings" ?
      { querySelector: () => ({ append() {} }) } : null,
    createElement: () => card, querySelector: () => null, addEventListener() {}
  };
  const context = vm.createContext({
    document, MoonDogInstalledVersion: "0.10.17",
    __moondogSettingsModel: model,
    __moondogChooseDashboardFolder: () => { folderActions++; },
    __moondogMaintenance: { runtimePaths: ["index.html", "assets/app.js"] },
    MoonDogUpdateCheck: { check: async () => ({
      status: updateStatus, channel: "beta", version: "0.10.18-beta.425",
      packageUrl: "https://example.test/software-only.json", sha256: "b".repeat(64)
    }) },
    MoonDogUpdateInstall: { listBackups: async () => [],
      apply: async () => { events.push("apply"); throw Error("unexpected write"); } },
    MoonDogPackageVerification: { verify: async options => {
      if (options?.version) return {status:"verified",version:options.version,channel:options.version.includes("-beta.")?"beta":"stable",
        sha256:"a".repeat(64),minimumCompatibleVersion:"0.10.9",migrationRequired:false};
      events.push("package"); throw Error("unexpected network");
    } },
    MoonDogPackagePlan: { dryRun: async () => ({add:[],replace:[],delete:[],unchanged:[],rejected:[]}) },
    localStorage: { getItem: () => JSON.stringify({ channel: "beta" }), setItem() {} },
    setTimeout(callback, delay) { timers.set(delay, callback); }, Date, requestAnimationFrame: fn => fn()
  });
  vm.runInContext(source, context);
  return {
    model, events, field, context, timers, folderActions: () => folderActions,
    async settle() { for (let i = 0; i < 30; i++) await Promise.resolve(); },
    async check() { await listeners.get("checkMoonDogUpdate:click")(); },
    async install() { await listeners.get("installMoonDogUpdate:click")(); },
    choose() { listeners.get("chooseUpdateFolder:click")(); }
  };
}

test("selected private Workspace and System Files paths cannot offer a misleading installation", async () => {
  for (const name of ["Workspace subfolder", "System Files"]) {
    const f = folder({ name, systemPresent: false });
    const h = harness(f); await h.check();
    assert.equal(h.field("installMoonDogUpdate").disabled, true);
    assert.equal(h.field("chooseUpdateFolder").hidden, false);
    assert.match(h.field("updateStatus").textContent, /Can't verify the installation folder/);
    await h.install();
    assert.deepEqual(h.events, [], "no package download or install for invalid root");
    assert.ok(f.calls.every(c => c === "root/directory:System Files"), "never read private records");
    h.choose();
    assert.equal(h.folderActions(), 1, "ask for the right folder through the dashboard folder action");
  }
});

test("valid outer installation named Workspace is accepted based on structure, not name", async () => {
  const f = folder({ name: "Workspace" });
  const h = harness(f); await h.check();
  assert.equal(h.field("installMoonDogUpdate").disabled, false);
  assert.equal(h.field("chooseUpdateFolder").hidden, true);
  assert.equal(h.field("updateFolders").textContent.includes("Workspace"), true);
  assert.equal(f.calls.includes("system/directory:Workspace"), true);
  assert.equal(f.calls.some(c => c.includes("report") || c.includes("backups")), false);
});

test("missing application entry without a recognized manifest is blocked before a package", async () => {
  const f = folder({ index: false }); const h = harness(f); await h.check();
  assert.equal(h.field("installMoonDogUpdate").disabled, true);
  assert.match(h.field("updateStatus").textContent, /no recognized clean-install identity/);
  await h.install(); assert.deepEqual(h.events, []);
});

test("recognized clean-install manifest permits later software-only entry repair", async () => {
  const f = folder({ index: false, cleanManifest: manifest });
  const h = harness(f); await h.check();
  assert.equal(h.field("installMoonDogUpdate").disabled, false);
  assert.equal(h.field("chooseUpdateFolder").hidden, true);
});

test("invalid manifest version and missing private Workspace both fail closed", async () => {
  for (const f of [
    folder({ index: false, cleanManifest: { ...manifest, version: "broken" } }),
    folder({ workspace: false })
  ]) {
    const h = harness(f); await h.check();
    assert.equal(h.field("installMoonDogUpdate").disabled, true);
    await h.install(); assert.deepEqual(h.events, []);
  }
});

test("denied Edge folder permission does not download or modify software", async () => {
  const f = folder({ denied: true }); const h = harness(f); await h.check();
  assert.equal(h.field("installMoonDogUpdate").disabled, true);
  assert.match(h.field("updateStatus").textContent, /permission/);
  await h.install(); assert.deepEqual(h.events, []);
});

test("a new explicit reconnect and update check clears an old invalid root", async () => {
  const bad = folder({ systemPresent: false });
  const good = folder({ name: "Renamed-valid-copy" });
  const h = harness(bad);
  await h.check(); assert.equal(h.field("installMoonDogUpdate").disabled, true);
  h.model.applicationRoot = good.root;
  await h.check();
  assert.equal(h.field("installMoonDogUpdate").disabled, false);
  assert.equal(h.field("chooseUpdateFolder").hidden, true);
  assert.deepEqual(h.events, []);
});

test("late folder permission loss disables an already offered update before package download", async () => {
  const f = folder(), h = harness(f);
  await h.check();
  assert.equal(h.field("installMoonDogUpdate").disabled, false);
  const previous = f.root.getDirectoryHandle;
  f.root.getDirectoryHandle = async (...args) => {
    if (args[0] === "System Files")
      throw Object.assign(new Error("Access revoked after offer"), { name: "NotAllowedError" });
    return previous(...args);
  };
  await h.install();
  assert.deepEqual(h.events, [], "late permission loss cannot start a download or write");
  assert.equal(h.field("installMoonDogUpdate").disabled, true);
  assert.equal(h.field("chooseUpdateFolder").hidden, false);
  assert.match(h.field("updateStatus").textContent, /permission/i);
});

test("missing entry after update offer refuses execution without trusted identity", async () => {
  const f = folder(), h = harness(f);
  await h.check();
  assert.equal(h.field("installMoonDogUpdate").disabled, false);
  f.system.getFileHandle = async () => { throw missing(); };
  await h.install();
  assert.deepEqual(h.events, [], "no preview or verified package download after entry vanishes");
  assert.equal(h.field("installMoonDogUpdate").disabled, true);
  assert.equal(h.field("chooseUpdateFolder").hidden, false);
  assert.match(h.field("updateStatus").textContent, /no recognized clean-install identity/);
});

test("manual already-current manifest diagnoses the wrong folder without offering an update", async () => {
  const bad = folder({ name: "Wrong private subfolder", systemPresent: false });
  const h = harness(bad, "up-to-date");
  await h.check();
  assert.equal(h.field("installMoonDogUpdate").disabled, true);
  assert.equal(h.field("chooseUpdateFolder").hidden, false);
  assert.match(h.field("updateStatus").textContent, /Can't verify the installation folder/);
  assert.equal(h.field("updateProgressLabel").textContent, "Choose Dashboard Folder");
  await h.install();
  assert.deepEqual(h.events, [], "current manifest cannot excuse an unverified installation");
  assert.ok(bad.calls.length > 0 && bad.calls.every(call => call === "root/directory:System Files"),
    "diagnostic must inspect only the public software layout, not private data");
});

test("manual already-current manifest clears folder warning after explicit valid reconnect", async () => {
  const bad = folder({ systemPresent: false });
  const good = folder({ name: "Approved outer installation" });
  const h = harness(bad, "up-to-date");
  await h.check();
  assert.equal(h.field("chooseUpdateFolder").hidden, false);
  h.choose();
  assert.equal(h.folderActions(), 1);
  h.model.applicationRoot = good.root;
  await h.check();
  assert.equal(h.field("chooseUpdateFolder").hidden, true);
  assert.equal(h.field("updateStatus").textContent, "Update check complete.");
  assert.equal(h.field("installMoonDogUpdate").disabled, true,
    "already-current software must not offer unnecessary installation");
  assert.deepEqual(h.events, []);
});

test("manual update check diagnoses an invalid folder before using the network", async () => {
  const bad = folder({ systemPresent: false });
  const h = harness(bad, "unavailable");
  let manifestChecks = 0;
  h.context.MoonDogUpdateCheck.check = async () => {
    manifestChecks++;
    return { status: "unavailable" };
  };
  await h.check();
  assert.equal(h.field("chooseUpdateFolder").hidden, false);
  assert.match(h.field("updateStatus").textContent, /Can't verify the installation folder/);
  assert.equal(h.field("updateProgressLabel").textContent, "Choose Dashboard Folder");
  assert.equal(manifestChecks, 0);
  await h.install();
  assert.deepEqual(h.events, []);
});

test("manual update check reports GitHub unavailable after validating a good folder", async () => {
  const good = folder();
  const h = harness(good, "unavailable");
  const checkManifest = h.context.MoonDogUpdateCheck.check;
  h.context.MoonDogUpdateCheck.check = async () => {
    assert.ok(good.calls.includes("system/file:index.html"));
    return checkManifest();
  };
  await h.check();
  assert.equal(h.field("chooseUpdateFolder").hidden, true);
  assert.equal(h.field("updateStatus").textContent, "Could not reach GitHub. Try again later.");
  assert.equal(h.field("installMoonDogUpdate").disabled, true);
  assert.deepEqual(h.events, []);
});

function connectActions(pendingRoot, replacement) {
  const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
  const start = app.indexOf("  async function connect() {");
  const end = app.indexOf("  async function restoreConnection()", start);
  assert.ok(start >= 0 && end > start);
  const exposed = app.match(/globalThis\.__moondogChooseDashboardFolder = chooseDashboardFolder;/);
  assert.ok(exposed);
  const events = [];
  const context = vm.createContext({
    model: {pendingRoot},
    connectedNativeRoot: null,
    authorityRevalidationTimer: null,
    workspaceConnectionBusy: false,
    scheduleAuthorityRevalidation() {},
    window: {showDirectoryPicker: async () => { events.push("picker"); return replacement; }},
    __moondogDailyUI: {confirmWorkspaceChange: () => true},
    writeAuthority: {reason: "NO_WORKSPACE"},
    finishConnection: async (handle, ask) => { events.push({handle, ask}); },
    setConnectionState() {},
    run: async action => { try { await action(); } catch (error) { events.push(error.message); } }
  });
  vm.runInContext(app.slice(start, end) + exposed[0] + "\nthis.retrySavedFolder = connect;", context);
  return {context, events};
}

test("Settings folder chooser opens the native picker instead of retrying a rejected saved folder", async () => {
  const rejected = folder({systemPresent: false});
  const replacement = folder();
  const h = harness(rejected);
  const connection = connectActions(rejected.root, replacement.root);
  h.context.__moondogChooseDashboardFolder = connection.context.__moondogChooseDashboardFolder;
  await h.check();
  h.choose();
  await h.settle();
  assert.deepEqual(connection.events, ["picker", {handle: replacement.root, ask: true}]);
  await connection.context.retrySavedFolder();
  assert.deepEqual(connection.events.at(-1), {handle: rejected.root, ask: true});
});

test("Settings folder chooser cannot invoke or sidestep an unresolved recovery action", async () => {
  const rejected = folder({systemPresent: false});
  const replacement = folder();
  const h = harness(rejected);
  const connection = connectActions(rejected.root, replacement.root);
  h.context.__moondogChooseDashboardFolder = connection.context.__moondogChooseDashboardFolder;
  await h.check();
  connection.context.model.freshResetRecoveryRoot = rejected.root;
  h.choose();
  await h.settle();
  connection.context.model.freshResetRecoveryRoot = null;
  connection.context.writeAuthority.reason = "PENDING_TRANSACTION";
  h.choose();
  await h.settle();
  assert.deepEqual(connection.events, Array(2).fill(
    "Review the existing Workspace recovery before choosing another dashboard folder."));
});

test("Settings folder chooser waits for an in-progress Workspace connection", async () => {
  const rejected = folder({systemPresent: false});
  const replacement = folder();
  const h = harness(rejected);
  const connection = connectActions(rejected.root, replacement.root);
  h.context.__moondogChooseDashboardFolder = connection.context.__moondogChooseDashboardFolder;
  await h.check();
  connection.context.workspaceConnectionBusy = true;
  h.choose();
  await h.settle();
  assert.deepEqual(connection.events, [
    "Wait for the current Workspace connection check to finish before choosing a folder."
  ]);
});

test("background offline check preserves the current folder diagnosis", async () => {
  const bad = folder({systemPresent: false});
  const h = harness(bad);
  await h.check();
  assert.equal(h.field("chooseUpdateFolder").hidden, false);
  h.context.MoonDogUpdateCheck.check = async ({manual}) => {
    assert.equal(manual, false);
    return {status: "silent"};
  };
  h.timers.get(2000)();
  await h.settle();
  assert.equal(h.field("checkMoonDogUpdate").disabled, false);
  assert.equal(h.field("chooseUpdateFolder").hidden, false);
  assert.match(h.field("updateChoiceNote").textContent, /Can't verify the installation folder/);
  assert.deepEqual(h.events, []);
});

test("background check discards a folder diagnosis after the selected handle changes", async () => {
  const bad = folder({systemPresent: false});
  const good = folder();
  const h = harness(bad);
  await h.check();
  assert.equal(h.field("chooseUpdateFolder").hidden, false);
  h.model.applicationRoot = good.root;
  h.context.MoonDogUpdateCheck.check = async () => ({status: "silent"});
  h.timers.get(2000)();
  await h.settle();
  assert.equal(h.field("chooseUpdateFolder").hidden, true);
  assert.equal(h.field("installMoonDogUpdate").disabled, true);
  assert.deepEqual(h.events, []);
});

test("an invalid replacement folder does not persist over the previous connection", async () => {
  const previous = folder();
  const rejected = folder({systemPresent: false});
  const connection = connectActions(null, rejected.root);
  const context = connection.context;
  context.model.root = previous.root;
  context.model.workspaceConnectionCommittedRoot = previous.root;
  context.model.applicationRoot = previous.root;
  context.connectedNativeRoot = previous.root;
  context.finishConnection = async () => {
    throw Object.assign(new Error("Can't verify this Dashboard folder."), {code: "WORKSPACE_LAYOUT_UNVERIFIED"});
  };
  context.writeAuthority.disable = () => { connection.events.push("disable"); };
  context.rememberRoot = async handle => { connection.events.push({saved: handle}); };
  context.transientWorkspaceState = () => false;

  await context.__moondogChooseDashboardFolder();
  assert.deepEqual(connection.events, ["picker", "Can't verify this Dashboard folder."]);
  assert.equal(context.model.pendingRoot, null);
  assert.equal(context.model.applicationRoot, previous.root);
  assert.equal(context.model.workspaceConnectionCommittedRoot, previous.root);
});
