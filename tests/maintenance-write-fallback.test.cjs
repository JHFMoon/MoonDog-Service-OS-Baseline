"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {readFileSync}=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {webcrypto}=require("node:crypto");
const code=readFileSync(path.join(__dirname,"../assets/maintenance.js"),"utf8");
const target="data/settings.json";
const bytes=value=>new TextEncoder().encode(JSON.stringify(value));
function fixture(){
  const context=vm.createContext({window:{},navigator:{},location:{protocol:"file:"},TextEncoder,TextDecoder,crypto:webcrypto});
  vm.runInContext(code,context);
  const files=new Map([[target,bytes({current:1})]]),writes=[];
  const io={
    async read(name){if(!files.has(name))throw Object.assign(new Error("missing"),{name:"NotFoundError"});return files.get(name);},
    async rawWrite(name,value){writes.push(name);files.set(name,value);},
    async remove(name){files.delete(name);}
  };
  return {io,files,writes,write:value=>context.MoonDogMaintenance.safeWrite(io,target,bytes(value)),
    guarded:(value,beforeTargetWrite)=>context.MoonDogMaintenance.safeWrite(io,target,bytes(value),{beforeTargetWrite}),
    current:()=>JSON.parse(new TextDecoder().decode(files.get(target))),
    journals:()=>[...files.keys()].filter(name=>name.includes(".moondog-txn-"))};
}
test("file:// Workspace writes still serialize within one runtime without navigator.locks",async()=>{
  const f=fixture();
  await Promise.all([f.write({current:2}),f.write({current:3})]);
  assert.deepEqual(f.current(),{current:3});
  assert.equal(f.writes.filter(name=>name===target).length,2);
  assert.deepEqual(f.journals(),[]);
});
test("a file replaced during a source authority check is never overwritten",async()=>{
  const f=fixture();
  await assert.rejects(f.guarded({current:2},async()=>{await Promise.resolve();f.files.set(target,bytes({current:3}));}),/File changed during write/);
  assert.deepEqual(f.current(),{current:3});
  assert.equal(f.writes.includes(target),false);
  assert.deepEqual(f.journals(),[]);
});
