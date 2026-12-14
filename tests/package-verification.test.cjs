const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createHash, webcrypto } = require("node:crypto");

const source = fs.readFileSync(path.join(__dirname, "..", "updates", "verify.js"), "utf8");
const context = vm.createContext({ URL });
vm.runInContext(source, context);
const verify = context.MoonDogPackageVerification.verify;
const manifestUrl = "https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/main/updates/manifest.json";
const packageUrl = "https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/main/updates/packages/example.bundle";
const payload = Buffer.from("synthetic package bytes");
const sha256 = createHash("sha256").update(payload).digest("hex");
const metadata = {
  stable: { version: "1.0.0", minimumCompatibleVersion: "0.9.0",
    migrationRequired: false, packageUrl, sha256, releaseNotes: "Synthetic Stable package" },
  beta: { version: "1.1.0-beta.1", minimumCompatibleVersion: "1.0.0",
    migrationRequired: false, packageUrl, sha256, releaseNotes: "Synthetic Beta package" }
};

function packageResponse(bytes = payload, declaredLength = bytes.length) {
  return {
    ok: true,
    headers: { get: (name) => name === "content-length" ? String(declaredLength) : null },
    body: new ReadableStream({
      start(controller) { controller.enqueue(bytes); controller.close(); }
    })
  };
}

function fetcherFor(manifest, response = packageResponse()) {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    if (url === manifestUrl) return { ok: true, json: async () => manifest };
    if (url === packageUrl) return response;
    throw new Error("Unexpected URL");
  };
  return { fetcher, calls };
}

test("Current manifest verifies independent Stable and Beta packages in memory", async () => {
  const current = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "updates", "manifest.json"), "utf8"));
  const contract = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "updates", "manifest.schema.json"), "utf8"));
  assert.deepEqual(Object.keys(current).sort(), contract.required.slice().sort());
  const betaBytes = fs.readFileSync(path.join(__dirname, "..", "updates", "packages", `moondog-${current.beta.version}.json`));
  const stableBytes = fs.readFileSync(path.join(__dirname, "..", "updates", "packages", `moondog-${current.stable.version}.json`));
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    if (url === manifestUrl) return { ok: true, json: async () => current };
    if (url === current.beta.packageUrl) return packageResponse(betaBytes);
    if (url === current.stable.packageUrl) return packageResponse(stableBytes);
    throw new Error("Unexpected URL");
  };
  const stable = await verify({ fetcher, subtle: webcrypto.subtle });
  assert.equal(stable.status, "verified");
  assert.equal(stable.version, current.stable.version);
  assert.deepEqual(Buffer.from(stable.bytes), stableBytes);
  const result = await verify({ channel: "beta", fetcher, subtle: webcrypto.subtle });
  assert.equal(result.status, "verified");
  assert.equal(result.version, current.beta.version);
  assert.equal(result.sha256, current.beta.sha256);
  assert.deepEqual(Buffer.from(result.bytes), betaBytes);
  assert.deepEqual(calls.map(call => call.url), [manifestUrl, current.stable.packageUrl, manifestUrl, current.beta.packageUrl]);
});

test("Local-file browser can verify Stable through the release-tag CORS-safe mirror", async () => {
  const current = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "updates", "manifest.json"), "utf8"));
  const stable = current.stable, version = stable.version;
  const expectedTagMirror = `https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/v${version}/updates/packages/moondog-${version}.json`;
  assert.equal(stable.packageUrl, expectedTagMirror);
  const bytes = fs.readFileSync(path.join(__dirname, "..", "updates", "packages", `moondog-${version}.json`));
  const called = [];
  const fetcher = async (url, options) => {
    called.push(url);
    assert.equal(options.credentials, "omit");
    assert.equal(options.cache, "no-store");
    if (url === manifestUrl) return {ok:true,json:async()=>current};
    // GitHub Releases assets are not browser-CORS readable from file://.
    // Fail closed in this simulation unless the package uses tagged raw GitHub.
    if (url === expectedTagMirror) return packageResponse(bytes);
    throw new Error("Cross-origin package endpoint blocked");
  };
  const result = await verify({channel:"stable",fetcher,subtle:webcrypto.subtle});
  assert.equal(result.status, "verified");
  assert.equal(result.sha256, stable.sha256);
  assert.deepEqual(called, [manifestUrl,expectedTagMirror]);
  assert.deepEqual(Buffer.from(result.bytes), bytes);
});

test("Matching SHA-256 returns only verified in-memory bytes", async () => {
  const { fetcher, calls } = fetcherFor(metadata);
  const result = await verify({ fetcher, subtle: webcrypto.subtle });
  assert.equal(result.status, "verified");
  assert.equal(result.sha256, sha256);
  assert.deepEqual(Buffer.from(result.bytes), payload);
  assert.equal(result.version, "1.0.0");
  assert.deepEqual(calls.map(call => call.url), [manifestUrl, packageUrl]);
  for (const call of calls) {
    assert.equal(call.options.credentials, "omit");
    assert.equal(call.options.referrerPolicy, "no-referrer");
    assert.equal(call.options.cache, "no-store");
  }
});

test("Beta package metadata identifies the beta version", async () => {
  const { fetcher } = fetcherFor(metadata);
  const result = await verify({ channel: "beta", fetcher, subtle: webcrypto.subtle });
  assert.equal(result.status, "verified");
  assert.equal(result.channel, "beta");
  assert.equal(result.version, "1.1.0-beta.1");
});

test("historical Beta packages require an exact version and repository-pinned digest authority", async () => {
  const version = "0.10.18-beta.458";
  const historyUrl = "https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/main/updates/package-history.json";
  const bytes = fs.readFileSync(path.join(__dirname, "..", "updates", "packages", `moondog-${version}.json`));
  const hash = createHash("sha256").update(bytes).digest("hex");
  const history = { format: "moondog-package-history", formatVersion: 1, versions: {
    [version]: { version, channel: "beta", minimumCompatibleVersion: "0.10.9",
      migrationRequired: false, packageUrl, sha256: hash }
  } };
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    if (url === manifestUrl) return { ok: true, json: async () => metadata };
    if (url === historyUrl) return { ok: true, json: async () => history };
    if (url === packageUrl) return packageResponse(bytes);
    throw new Error("Unexpected URL");
  };
  const result = await verify({ version, fetcher, subtle: webcrypto.subtle });
  assert.equal(result.status, "verified");
  assert.equal(result.version, version);
  assert.equal(result.channel, "beta");
  assert.equal(result.sha256, hash);
  assert.deepEqual(calls, [manifestUrl, historyUrl, packageUrl]);
});

test("published historical authority is complete and its hashes match every retained archive", () => {
  const history = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "updates", "package-history.json")));
  const directory = path.join(__dirname, "..", "updates", "packages");
  const names = fs.readdirSync(directory).filter(name => /^moondog-\d+\.\d+\.\d+(?:-beta\.\d+)?\.json$/.test(name));
  assert.equal(history.format, "moondog-package-history");
  assert.equal(history.formatVersion, 1);
  assert.equal(Object.keys(history.versions).length, names.length);
  for (const name of names) {
    const version = name.slice("moondog-".length, -".json".length);
    const bytes = fs.readFileSync(path.join(directory, name));
    const entry = history.versions[version];
    assert.ok(entry, `missing authority for ${version}`);
    assert.equal(entry.version, version);
    assert.equal(entry.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(JSON.parse(bytes).version, version);
  }
});

test("unknown or digest-tampered historical versions fail closed before package acceptance", async () => {
  const version = "0.10.18-beta.458";
  const historyUrl = "https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/main/updates/package-history.json";
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    if (url === manifestUrl) return { ok: true, json: async () => metadata };
    if (url === historyUrl) return { ok: true, json: async () => ({
      format: "moondog-package-history", formatVersion: 1, versions: {
      [version]: { version, channel: "beta", minimumCompatibleVersion: "0.10.9",
        migrationRequired: false, packageUrl, sha256: "0".repeat(64) }
    } }) };
    if (url === packageUrl) return packageResponse(payload);
    throw new Error("Unexpected URL");
  };
  const unknown = await verify({ version: "0.10.18-beta.999", fetcher, subtle: webcrypto.subtle });
  assert.equal(unknown.reason, "unknown-version");
  assert.deepEqual(calls, [manifestUrl, historyUrl]);
  calls.length = 0;
  const tampered = await verify({ version, fetcher, subtle: webcrypto.subtle });
  assert.equal(tampered.reason, "hash-mismatch");
  assert.equal(tampered.bytes, undefined);
});

test("Hash mismatch rejects bytes", async () => {
  const { fetcher } = fetcherFor({ ...metadata, stable: { ...metadata.stable, sha256: "0".repeat(64) } });
  const result = await verify({ fetcher, subtle: webcrypto.subtle });
  assert.equal(result.status, "rejected");
  assert.equal(result.reason, "hash-mismatch");
  assert.equal(result.bytes, undefined);
});

test("Invalid source or hash is rejected before package fetch", async () => {
  for (const changed of [
    { packageUrl: "https://example.com/package.bundle" },
    { packageUrl: "http://github.com/JHFMoon/MoonDog-Service-OS-Baseline/releases/download/test/a" },
    { sha256: "not-a-hash" },
    { sha256: null }
  ]) {
    const { fetcher, calls } = fetcherFor({ ...metadata, stable: { ...metadata.stable, ...changed } });
    const result = await verify({ fetcher, subtle: webcrypto.subtle });
    assert.equal(result.status, "rejected");
    assert.equal(result.reason, "invalid-metadata");
    assert.equal(calls.length, 1);
  }
});

test("Oversized package and network errors fail closed", async () => {
  const tooLarge = fetcherFor(metadata, packageResponse(payload, 64 * 1024 * 1024 + 1));
  const sizeResult = await verify({ fetcher: tooLarge.fetcher, subtle: webcrypto.subtle });
  assert.equal(sizeResult.status, "rejected");
  assert.equal(sizeResult.reason, "package-too-large");
  assert.equal(sizeResult.bytes, undefined);

  const offline = await verify({ fetcher: async () => { throw new Error("offline"); }, subtle: webcrypto.subtle });
  assert.equal(offline.status, "unavailable");
});

test("a changed Beta offer is refused before downloading package bytes", async () => {
  const {fetcher, calls} = fetcherFor(metadata);
  const rejected = await verify({channel: "beta", expectedVersion: "1.1.0-beta.2", fetcher, subtle: webcrypto.subtle});
  assert.equal(rejected.reason, "exact-version-unavailable");
  assert.equal(calls.length, 1);
  const matched = await verify({channel: "beta", expectedVersion: "1.1.0-beta.1", fetcher, subtle: webcrypto.subtle});
  assert.equal(matched.status, "verified");
  assert.equal(calls.length, 3);
});

test("an invalid exact Beta version fails before any network request", async () => {
  const {fetcher, calls} = fetcherFor(metadata);
  const rejected = await verify({channel: "beta", expectedVersion: "1.1.0", fetcher, subtle: webcrypto.subtle});
  assert.equal(rejected.reason, "invalid-expected-version");
  assert.equal(calls.length, 0);
});

test("a matching displayed Beta version still requires its trusted digest", async () => {
  const {fetcher, calls} = fetcherFor(metadata, packageResponse(Buffer.from("modified synthetic package")));
  const rejected = await verify({channel: "beta", expectedVersion: "1.1.0-beta.1", fetcher, subtle: webcrypto.subtle});
  assert.equal(rejected.reason, "hash-mismatch");
  assert.equal(calls.length, 2);
});
