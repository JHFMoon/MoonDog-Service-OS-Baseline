"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const start = app.indexOf("  let manualWorkspaceChoiceGeneration=0, manualWorkspacePickerOpen=false;");
const end = app.indexOf("  let savedConnectionRetryTimer=null", start);
assert.ok(start >= 0 && end > start, "production Workspace picker controller exists");
const controller = app.slice(start, end);

test("a busy replacement choice restores permission revalidation for the still-active Workspace", async () => {
  const rootA = {name: "Synthetic Workspace A"};
  const rootB = {name: "Synthetic Workspace B"};
  const events = [];
  const context = vm.createContext({
    __moondogDailyUI: {confirmWorkspaceChange: () => true},
    window: {showDirectoryPicker: async () => rootB},
    model: {pendingRoot: null, root: rootA, workspaceConnectionCommittedRoot: rootA},
    connectedNativeRoot: rootA,
    clearTimeout: id => events.push(`cleared:${id}`),
    scheduleAuthorityRevalidation: root => events.push(`revalidate:${root.name}`),
    finishConnection: async () => {
      throw Object.assign(new Error("Synthetic operation is active"), {code: "WORKSPACE_CONNECTION_BUSY"});
    },
    writeAuthority: {disable: () => events.push("disabled")}
  });
  vm.runInContext(
    "let authorityRevalidationTimer=17; let savedConnectionRetryTimer=null; " +
    "let savedConnectionRetryAttempts=0;\n" + controller +
    "\nthis.connect=connectWithFolderChoice;", context);

  await assert.rejects(context.connect(), {code: "WORKSPACE_CONNECTION_BUSY"});
  assert.equal(context.connectedNativeRoot, rootA, "busy replacement leaves the original Workspace active");
  assert.deepEqual(events, ["cleared:17", "revalidate:Synthetic Workspace A"],
    "canceling the timer for the picker must restore revalidation when the candidate cannot connect");
});
