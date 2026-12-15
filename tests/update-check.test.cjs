const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "updates", "check.js"), "utf8");
const context = vm.createContext({});
vm.runInContext(source, context);
const check = context.MoonDogUpdateCheck.check;

const manifest = {
  stable: { version: "1.2.0", minimumCompatibleVersion: "1.0.0",
    migrationRequired: false, packageUrl: null, sha256: null, releaseNotes: "Stable test" },
  beta: { version: "1.3.0-beta.2", minimumCompatibleVersion: "1.2.0",
    migrationRequired: false, packageUrl: null, sha256: null, releaseNotes: "Beta test" }
};

function fetchManifest(value = manifest) {
  return async () => ({ ok: true, json: async () => value });
}

test("Stable is the default; Beta requires opt-in", async () => {
  const stable = await check({ currentVersion: "1.1.0", fetcher: fetchManifest() });
  assert.equal(stable.status, "newer-version");
  assert.equal(stable.channel, "stable");
  assert.equal(stable.version, "1.2.0");

  const beta = await check({ currentVersion: "1.2.0", channel: "beta", fetcher: fetchManifest() });
  assert.equal(beta.status, "newer-version");
  assert.equal(beta.channel, "beta");
  assert.equal(beta.version, "1.3.0-beta.2");

  const noBeta = await check({ currentVersion: "1.2.0", channel: "beta",
    fetcher: fetchManifest({ ...manifest, beta: { ...manifest.beta, version: "1.1.0-beta.1" } }) });
  assert.equal(noBeta.status, "up-to-date");
});

test("Compares versions and reports incompatibility without applying", async () => {
  const current = await check({ currentVersion: "1.2.0", fetcher: fetchManifest() });
  assert.equal(current.status, "up-to-date");

  const incompatible = await check({ currentVersion: "0.9.0", fetcher: fetchManifest() });
  assert.equal(incompatible.status, "incompatible");
  assert.equal(incompatible.minimumCompatibleVersion, "1.0.0");

  const incompatibleBeta = await check({ currentVersion: "1.1.0", channel: "beta",
    fetcher: fetchManifest() });
  assert.equal(incompatibleBeta.status, "incompatible");
  assert.equal(incompatibleBeta.minimumCompatibleVersion, "1.2.0");

  const prerelease = await check({ currentVersion: "1.3.0-beta.1", channel: "beta",
    fetcher: fetchManifest() });
  assert.equal(prerelease.status, "newer-version");
});

test("Beta channel selects the current newer Beta when it is ahead of Stable", async () => {
  const activeManifest=JSON.parse(fs.readFileSync(path.join(__dirname, "..", "updates", "manifest.json"), "utf8"));
  assert.equal(activeManifest.stable.migrationRequired, false);
  assert.equal(activeManifest.beta.migrationRequired, false);
  const fromLocal=await check({currentVersion:"0.10.17",channel:"beta",manual:true,
    fetcher:fetchManifest(activeManifest)});
  assert.equal(fromLocal.status,"newer-version");
  assert.equal(fromLocal.channel,"beta");
  assert.equal(fromLocal.version,activeManifest.beta.version);
  assert.equal(fromLocal.packageUrl,activeManifest.beta.packageUrl);

  const unsupported=await check({currentVersion:"0.10.8",channel:"beta",manual:true,
    fetcher:fetchManifest(activeManifest)});
  assert.equal(unsupported.status,"incompatible");
  assert.equal(unsupported.minimumCompatibleVersion,"0.10.17");
});

test("current Beta can select the verified Stable package as a channel downgrade", async () => {
  const ready = { ...manifest, stable: { ...manifest.stable, packageUrl: "https://example.test/stable.json", sha256: "a".repeat(64) } };
  const result = await check({ currentVersion: "1.3.0-beta.2", channel: "stable", fetcher: fetchManifest(ready) });
  assert.equal(result.status, "channel-switch");
  assert.equal(result.channel, "stable");
  assert.equal(result.version, "1.2.0");
  assert.equal(result.sha256, "a".repeat(64));
  assert.equal(result.packageUrl, "https://example.test/stable.json");
  assert.equal((await check({ currentVersion: "1.3.0-beta.1", channel: "stable",
    fetcher: fetchManifest(ready) })).status, "channel-switch");
  assert.equal((await check({ currentVersion: "1.3.0-beta.2", channel: "stable", fetcher: fetchManifest() })).status, "silent");
  assert.equal((await check({ currentVersion: "1.3.0-beta.2", channel: "stable", manual: true,
    fetcher: fetchManifest({ ...ready, beta: { ...ready.beta, migrationRequired: true } }) })).status, "unavailable");
});

test("a new-version offer carries the checked package identity", async () => {
  const ready = { ...manifest, beta: { ...manifest.beta,
    packageUrl: "https://example.test/beta.json", sha256: "b".repeat(64) } };
  const result = await check({ currentVersion: "1.2.0", channel: "beta", fetcher: fetchManifest(ready) });
  assert.equal(result.status, "newer-version");
  assert.equal(result.packageUrl, ready.beta.packageUrl);
  assert.equal(result.sha256, ready.beta.sha256);
});

test("Uses only the fixed public manifest URL and sends no credentials", async () => {
  let calls = 0;
  const fetcher = async (url, options) => {
    calls += 1;
    const parsed = new URL(url);
    assert.equal(parsed.origin, "https://raw.githubusercontent.com");
    assert.equal(parsed.pathname, "/JHFMoon/MoonDog-Service-OS-Baseline/main/updates/manifest.json");
    assert.equal(parsed.searchParams.size, 1);
    assert.equal(Number(parsed.searchParams.get("check")) > 0, true);
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.equal(options.cache, "no-store");
    return { ok: true, json: async () => manifest };
  };
  await check({ currentVersion: "1.0.0", fetcher });
  assert.equal(calls, 1);
});

test("Automatic failures are silent; manual failures are visible", async () => {
  const offline = async () => { throw new Error("offline"); };
  const automatic = await check({ currentVersion: "1.0.0", fetcher: offline });
  const manual = await check({ currentVersion: "1.0.0", manual: true, fetcher: offline });
  assert.equal(automatic.status, "silent");
  assert.equal(manual.status, "unavailable");

  const invalid = await check({ currentVersion: "bad", manual: true, fetcher: offline });
  assert.equal(invalid.status, "invalid-input");
});

test("A stale raw CDN response can be bypassed without changing verified package identity", async () => {
  const published = { ...manifest,
    stable: { ...manifest.stable, version: "0.10.17", minimumCompatibleVersion: "0.10.9" },
    beta: { ...manifest.beta,
    version: "0.10.18-beta.48", minimumCompatibleVersion: "0.10.9",
    packageUrl: "https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/main/updates/packages/moondog-0.10.18-beta.48.json",
    sha256: "a".repeat(64) } };
  const stale = { ...published, beta: { ...published.beta, version: "0.10.18-beta.46" } };
  const requested = [];
  const result = await check({ currentVersion: "0.10.18-beta.46", channel: "beta", manual: true,
    fetcher: async url => {
      requested.push(url);
      return { ok: true, json: async () => url.includes("?check=") ? published : stale };
    } });
  assert.equal(requested.length, 1);
  assert.equal(result.status, "newer-version");
  assert.equal(result.version, published.beta.version);
  assert.equal(result.sha256, published.beta.sha256);
  assert.equal(result.packageUrl, published.beta.packageUrl);
});

test("a stalled manifest connection or response body releases the check deadline", {timeout: 5000}, async () => {
  const runtime = fs.readFileSync(path.join(__dirname, "..", "assets", "moondog-update-check.js"), "utf8");
  for (const implementation of [source, runtime]) {
    for (const stage of ["connection", "body"]) {
      const controller = new AbortController();
      const deadlines = [];
      const local = vm.createContext({AbortSignal: {timeout(ms) {
        deadlines.push(ms);
        return controller.signal;
      }}});
      vm.runInContext(implementation, local);
      let attachedSignal;
      let markWaiting;
      const waiting = new Promise(resolve => { markWaiting = resolve; });
      const abortable = () => new Promise((_, reject) => {
        attachedSignal?.addEventListener("abort", () => reject(attachedSignal.reason), {once: true});
        markWaiting();
      });
      const manual = stage === "connection";
      const pending = local.MoonDogUpdateCheck.check({
        currentVersion: "1.0.0", manual,
        fetcher: async (_, options) => {
          attachedSignal = options.signal;
          return stage === "connection" ? abortable() : {ok: true, json: abortable};
        }
      });
      assert.deepEqual(deadlines, [15000], stage);
      assert.equal(attachedSignal, controller.signal, stage);
      await waiting;
      controller.abort();
      assert.equal((await pending).status, manual ? "unavailable" : "silent", stage);
    }
  }
});
