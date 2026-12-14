"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const start = app.indexOf("  async function removeTreeContents(");
const end = app.indexOf("\n  function portableContext", start);
assert.ok(start >= 0 && end > start, "production recursive cleanup helper must exist");
const production = app.slice(start, end);
const context = vm.createContext({ Error });
vm.runInContext(production + "\nglobalThis.removeTreeContents = removeTreeContents;", context);

function missing() {
  return Object.assign(new Error("Synthetic entry disappeared"), { name: "NotFoundError" });
}

test("recursive cleanup is idempotent when an enumerated file disappears before removal", async () => {
  const file = { kind: "file" };
  let enumerations = 0;
  const root = {
    async *entries() { if (enumerations++ === 0) yield ["vanished.json", file]; },
    async removeEntry() { throw missing(); }
  };

  await assert.doesNotReject(context.removeTreeContents(root));
});

test("recursive cleanup is idempotent when an enumerated directory disappears", async () => {
  const child = { kind: "directory", async *entries() { throw missing(); } };
  let enumerations = 0;
  const root = {
    async *entries() { if (enumerations++ === 0) yield ["vanished", child]; },
    async removeEntry() { assert.fail("cleanup must not remove a replacement by name"); }
  };

  await assert.doesNotReject(context.removeTreeContents(root));
});

test("recursive cleanup preserves a same-name directory replacement after NotFound", async () => {
  const original = { kind: "directory", async *entries() { throw missing(); } };
  const replacement = { kind: "directory", async *entries() {} };
  let enumerations = 0;
  let attemptedDelete = false;
  const root = {
    async *entries() {
      yield ["same-name", enumerations++ === 0 ? original : replacement];
    },
    async removeEntry() { attemptedDelete = true; }
  };

  await assert.rejects(context.removeTreeContents(root), { name: "NotFoundError" });
  assert.equal(attemptedDelete, false, "a replacement directory is never deleted using a stale handle");
});

test("recursive cleanup does not treat NotFound as success while the named file remains", async () => {
  const file = { kind: "file" };
  const root = {
    async *entries() { yield ["still-present.json", file]; },
    async removeEntry() { throw missing(); }
  };

  await assert.rejects(context.removeTreeContents(root), { name: "NotFoundError" });
});

test("recursive cleanup propagates denied directory removal instead of claiming success", async () => {
  const child = { kind: "directory", async *entries() {} };
  const root = {
    async *entries() { yield ["protected", child]; },
    async removeEntry() {
      throw Object.assign(new Error("Synthetic permission denied"), { name: "NotAllowedError" });
    }
  };

  await assert.rejects(context.removeTreeContents(root), { name: "NotAllowedError" });
});
