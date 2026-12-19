"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const code = fs.readFileSync(path.join(__dirname, "../updates/install.js"), "utf8");
const missing = () => Object.assign(new Error("File temporarily unavailable"), { name: "NotFoundError" });
const run = async (write) => {
  const start = code.indexOf("  async function writeBackup(");
  const end = code.indexOf("\n  async function remove(", start);
  assert.ok(start !== -1 && end > start, "backup writer exists");
  return vm.runInNewContext("(" + code.slice(start, end).trim() + ")", {
    write, global: { setTimeout: callback => callback() }
  })({}, "assets/arrivals.css", new Uint8Array([1, 2]), async () => {});
};
test("backup write retries temporary loss of the file using a fresh write", async () => {
  const calls = [];
  await run(async (root, file, bytes, create) => {
    calls.push([root, file, ...bytes, create]);
    if (calls.length === 1) throw missing();
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
});
test("a permanently missing backup target still stops before apply", async () => {
  let attempts = 0;
  await assert.rejects(run(async () => { attempts++; throw missing(); }), { name: "NotFoundError" });
  assert.equal(attempts, 3);
});
test("permission and failed verification are not retried", async () => {
  for (const e of [Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }), new Error("File read-back verification failed")]) {
    let attempts = 0;
    await assert.rejects(run(async () => { attempts++; throw e; }), e);
    assert.equal(attempts, 1);
  }
});
