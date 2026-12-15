const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("connected workspace resolves System Files without a second app-folder picker", async () => {
  const css = "/* baseline */\n/* MoonDog controlled Beta update test 0.10.7-beta.1; no style changes. */\n";
  const fields = new Map(), listeners = new Map(), checks = [];
  const field = id => {
    if (!fields.has(id)) fields.set(id, { textContent: "", disabled: false, value: "", hidden: false,
      style: {}, setAttribute: () => {}, addEventListener: (type, handler) => listeners.set(id + ":" + type, handler) });
    return fields.get(id);
  };
  const card = { className: "", id: "", innerHTML: "", querySelector: selector => field(selector.slice(1)) };
  let mountedInSettings = false;
  const host = { querySelector: selector => selector === ".settings-sections" ?
    { append: value => { assert.equal(value, card); mountedInSettings = true; } } : null };
  const events = new Map();
  const system = {
    isSameEntry: async handle => handle === system,
    getFileHandle: async (file, options) => {
      assert.equal(file, "index.html"); assert.equal(options.create, false);
      return { kind: "file" };
    },
    getDirectoryHandle: async (child, childOptions) => {
      assert.equal(childOptions.create, false);
      if (child === "Workspace") return { kind: "directory" };
      assert.equal(child, "assets"); assert.equal(childOptions.create, false);
      return { getFileHandle: async (file, fileOptions) => {
        assert.equal(file, "product-settings.css"); assert.equal(fileOptions.create, false);
        return { getFile: async () => ({ text: async () => css }) };
      } };
    }
  };
  const root = {
    name: "Test-Workspace",
    resolve: async handle => handle === system ? ["System Files"] : null,
    getDirectoryHandle: async (name, options) => {
      assert.equal(name, "System Files"); assert.equal(options.create, false);
      return system;
    }
  };
  const context = vm.createContext({
    document: { getElementById: id => id === "view-settings" ? host : null,
      createElement: () => card, addEventListener: (name, handler) => events.set(name, handler) },
    MoonDogInstalledVersion: "0.10.6-freshness",
    __moondogSettingsModel: { applicationRoot: root },
    __moondogMaintenance:{runtimePaths:["index.html","assets/app.js"]},
    MoonDogUpdateCheck: { check: async options => { checks.push(options); return { status: "up-to-date", version: "0.10.7-beta.1" }; } },
    MoonDogPackageVerification:{verify:async options=>({status:"verified",version:options.version,channel:"beta",
      sha256:"a".repeat(64),minimumCompatibleVersion:"0.10.9",migrationRequired:false})},
    MoonDogPackagePlan:{dryRun:async()=>({add:[],replace:[],delete:[],unchanged:[],rejected:[]})},
    MoonDogUpdateInstall: { listBackups: async () => [] },
    localStorage: { getItem: () => '{"channel":"beta","lastCheck":"2099-01-01T00:00:00Z"}', setItem: () => {} },
    showDirectoryPicker: () => { throw new Error("Application root must not be reselected"); },
    Date, setTimeout, requestAnimationFrame: fn => fn()
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "assets", "moondog-update-settings.js"), "utf8");
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(field("updateInstalledVersion").textContent, "0.10.7-beta.1");
  assert.equal(mountedInSettings, true);
  assert.equal(field("updateInstalledChannel").textContent, "Beta");
  assert.equal(card.innerHTML.includes("selectUpdateApp"), false);
  assert.equal(card.innerHTML.includes("selectUpdateBackup"), false);
  // Fresh reuses the saved connection, asking only for Edge write permission.
  assert.doesNotMatch(source, /showDirectoryPicker\(\{id:"moondog-fresh-selected-copy"/);
  assert.equal(source.includes("backupDirectoryHandle"), false);
  assert.match(field("updateFolders").textContent, /Connected MoonDog copy: Test-Workspace/);
  assert.match(field("updateFolders").textContent, /no separate backup destination is needed/);
  await listeners.get("checkMoonDogUpdate:click")();
  assert.ok(checks.at(-1), field("updateStatus").textContent);
  assert.equal(checks.at(-1).currentVersion, "0.10.7-beta.1");
  assert.equal(checks.at(-1).channel, "beta");
});

test("update offer and preview expire on channel/check changes; recovery reflects workspace backups", async () => {
  const fields = new Map(), listeners = new Map(), documentListeners = new Map();
  const field = id => {
    if (!fields.has(id)) fields.set(id, { textContent: "", disabled: false, hidden: false, value: "", style: {},
      setAttribute: () => {}, addEventListener: (type, handler) => listeners.set(id + ":" + type, handler) });
    return fields.get(id);
  };
  const card = { innerHTML: "", querySelector: selector => field(selector.slice(1)) };
  const system = {
    isSameEntry: async other => other === system,
    getFileHandle: async name => name === "index.html" ? { kind: "file" } : null,
    getDirectoryHandle: async name => name === "Workspace" ? { kind: "directory" } : null
  };
  const root = { name: "Test-Workspace", resolve: async handle => handle === system ? ["System Files"] : null,
    getDirectoryHandle: async name => name === "System Files" ? system :
      Promise.reject(Object.assign(new Error("missing"), { name: "NotFoundError" })) };
  let offered = { status: "newer-version", channel: "beta", version: "0.10.7-beta.2",
    packageUrl: "https://example.test/beta.json", sha256: "a".repeat(64) };
  let recoverable = [];
  const context = vm.createContext({
    document: { getElementById: id => id === "view-settings" ? {
      querySelector: () => ({ append: () => {} }) } : null,
      createElement: () => card, addEventListener: (name, handler) => documentListeners.set(name, handler) },
    MoonDogInstalledVersion: "0.10.6-freshness", __moondogSettingsModel: { applicationRoot: root },
    __moondogMaintenance:{runtimePaths:["index.html","assets/app.js"]},
    MoonDogUpdateCheck: { check: async () => offered },
    MoonDogPackageVerification:{verify:async options=>({status:"verified",version:options.version,
      channel:options.version.includes("-beta.")?"beta":"stable",sha256:"a".repeat(64),
      minimumCompatibleVersion:"0.10.9",migrationRequired:false})},
    MoonDogPackagePlan:{dryRun:async()=>({add:[],replace:[],delete:[],unchanged:[],rejected:[]})},
    MoonDogUpdateInstall: { listBackups: async () => recoverable },
    localStorage: { getItem: () => '{"channel":"beta","lastCheck":"2099-01-01T00:00:00Z"}', setItem: () => {} },
    Date, setTimeout, requestAnimationFrame: fn => fn()
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "assets", "moondog-update-settings.js"), "utf8"), context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(field("recoverMoonDogUpdate").hidden, true);
  await listeners.get("checkMoonDogUpdate:click")();
  assert.equal(field("installMoonDogUpdate").disabled, false);
  field("updatePlan").textContent = "stale preview"; field("updatePlan").hidden = false;
  field("updateChannel").value = "stable"; listeners.get("updateChannel:change")();
  assert.equal(field("installMoonDogUpdate").disabled, true);
  assert.equal(field("updatePlan").textContent, "");
  assert.equal(field("updatePlan").hidden, true);
  offered = { status: "up-to-date", channel: "stable", version: "0.10.6" };
  await listeners.get("checkMoonDogUpdate:click")();
  assert.equal(field("installMoonDogUpdate").disabled, true);
  recoverable = ["MoonDog-Update-Backup-test"];
  documentListeners.get("moondog-data")();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(field("recoverMoonDogUpdate").hidden, false);
});

test("System Updates exposes a live progress bar, percentage, detail text, and awaited progress callback", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "assets", "moondog-update-settings.js"), "utf8");
  const install = fs.readFileSync(path.join(__dirname, "..", "updates", "install.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "assets", "product-settings.css"), "utf8");
  assert.match(source, /id="updateProgress"/);
  assert.match(source, /role="progressbar"/);
  assert.match(source, /id="updateProgressPercent"/);
  assert.match(source, /id="updateProgressDetail"/);
  assert.match(source, /aria-valuenow/);
  assert.match(source, /onProgress:\s*event\s*=>\s*selectedRoot\s*===\s*appRoot\(\)\s*\?\s*setProgress\(/);
  assert.match(install, /async function progress\(callback, value\)\s*\{[\s\S]*?await callback\(value\)/);
  assert.match(source, /requestAnimationFrame/);
  assert.match(css, /\.update-progress-track/);
  assert.match(css, /\.update-progress\.warning/);
  assert.match(css, /\.update-progress\.error/);
});

test("a delayed legacy version marker cannot change the version after reconnect", async () => {
  const fields = new Map();
  const documentListeners = new Map();
  const field = id => {
    if (!fields.has(id)) fields.set(id, {textContent: "", disabled: false, hidden: false, style: {},
      setAttribute() {}, addEventListener() {}});
    return fields.get(id);
  };
  let signalRead, finishRead;
  const reading = new Promise(resolve => { signalRead = resolve; });
  const contents = new Promise(resolve => { finishRead = resolve; });
  const oldRoot = {name: "Old synthetic copy", getDirectoryHandle: async () => ({
    getDirectoryHandle: async () => ({getFileHandle: async name => {
      assert.equal(name, "product-settings.css");
      return {getFile: async () => ({text: () => { signalRead(); return contents; }})};
    }})
  })};
  const newRoot = {name: "New synthetic copy", getDirectoryHandle: async () => {
    throw Object.assign(new Error("No legacy assets"), {name: "NotFoundError"});
  }};
  const model = {applicationRoot: oldRoot};
  const context = vm.createContext({
    document: {
      getElementById: id => id === "view-settings" ? {querySelector: () => ({append() {}})} : null,
      createElement: () => ({querySelector: selector => field(selector.slice(1))}),
      addEventListener: (name, handler) => documentListeners.set(name, handler)
    },
    MoonDogInstalledVersion: "0.10.6-freshness", __moondogSettingsModel: model,
    MoonDogUpdateInstall: {listBackups: async () => []},
    localStorage: {getItem: () => null, setItem() {}},
    setTimeout() {}, requestAnimationFrame: callback => callback()
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "assets", "moondog-update-settings.js"), "utf8"), context);
  await reading;
  model.applicationRoot = newRoot;
  documentListeners.get("moondog-data")();
  await new Promise(resolve => setImmediate(resolve));
  finishRead("/* Synthetic legacy CSS */\n/* MoonDog controlled Beta update test 0.10.7-beta.1; no style changes. */\n");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(field("updateInstalledVersion").textContent, "0.10.6");
  assert.equal(field("updateInstalledChannel").textContent, "Stable");
});
