"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const app=fs.readFileSync(path.join(__dirname,"..","assets","app.js"),"utf8");
const start=app.indexOf("  const MAX_HANDOFF_RUNTIME_FILE_BYTES=");
const end=app.indexOf("  async function validatePreparedCopy(",start);
assert.ok(start>=0&&end>start,"production runtime integrity helpers are present");
const production=app.slice(start,end);
function harness(file){
  const root={async getDirectoryHandle(){return this;},async getFileHandle(){return{getFile:async()=>file};}};
  const context=vm.createContext({
    connectedNativeRoot:root,HANDOFF_RUNTIME_PATHS:["assets/app.js"],
    sha256:async bytes=>crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex")
  });
  vm.runInContext(production+"\nthis.runtimeIntegrity=runtimeIntegrity;",context);
  return{root,integrity:()=>context.runtimeIntegrity(root)};
}

test("runtime integrity refuses oversized application bytes before allocating them",async()=>{
  let reads=0;
  const h=harness({size:16*1024*1024+1,arrayBuffer:async()=>{reads++;return new ArrayBuffer(1);}});
  await assert.rejects(h.integrity(),/too large to verify safely/);
  assert.equal(reads,0,"the oversized file must be rejected before arrayBuffer allocates its contents");
});

test("bounded runtime integrity still hashes ordinary application files",async()=>{
  const bytes=Uint8Array.of(1,2,3);
  const h=harness({size:bytes.byteLength,arrayBuffer:async()=>bytes.slice().buffer});
  assert.equal((await h.integrity())["assets/app.js"],crypto.createHash("sha256").update(bytes).digest("hex"));
});

test("runtime integrity rejects bytes that do not match the reported file size",async()=>{
  const h=harness({size:4,arrayBuffer:async()=>Uint8Array.of(1,2,3).buffer});
  await assert.rejects(h.integrity(),/changed while verifying its size/);
});
