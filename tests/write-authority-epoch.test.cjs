"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const source=fs.readFileSync(path.join(__dirname,"..","assets/moondog-write-authority.js"),"utf8");
const app=fs.readFileSync(path.join(__dirname,"..","assets/app.js"),"utf8");

test("production write authority exposes a monotonic epoch across revoke and revalidation",()=>{
  const context=vm.createContext({
    location:{protocol:"test:"},
    __MOONDOG_TEST_WRITE_AUTHORITY__:true,
    TextEncoder,
    TextDecoder
  });
  vm.runInContext(source,context);
  const authority=context.MoonDogWriteAuthority;
  const initial=authority.authorityEpoch;
  assert.equal(authority.canWrite,false);

  authority.enableForTest();
  const firstGrant=authority.authorityEpoch;
  assert.equal(authority.canWrite,true);
  assert.ok(firstGrant>initial,"grant advances the epoch");

  authority.disable();
  const revoked=authority.authorityEpoch;
  assert.equal(authority.canWrite,false);
  assert.ok(revoked>firstGrant,"revocation advances the epoch");

  authority.enableForTest();
  assert.equal(authority.canWrite,true);
  assert.ok(authority.authorityEpoch>revoked,"a later verified grant cannot restore an older operation's epoch");
});

test("production foreground import gates advance the shared intake epoch on each edge",()=>{
  const start=app.indexOf("  const dailyPickedSources = new Map(); let dailyImportBusy = false, appointmentImportBusy = false;");
  const end=app.indexOf("  async function sourceFileHandle",start);
  assert.ok(start>=0&&end>start,"production foreground import epoch helpers exist");
  const context=vm.createContext({Map});
  vm.runInContext(app.slice(start,end)+
    "globalThis.setDaily=setDailyImportBusy;globalThis.setAppointments=setAppointmentImportBusy;"+
    "globalThis.epoch=()=>intakeOperationEpoch;",context);
  assert.equal(context.epoch(),0);
  context.setDaily(true);
  const started=context.epoch();
  assert.equal(started,1);
  context.setDaily(true);
  assert.equal(context.epoch(),started,"repeated busy state does not invent a boundary");
  context.setAppointments(true);
  const secondStarted=context.epoch();
  assert.ok(secondStarted>started);
  context.setDaily(false);
  const dailyFinished=context.epoch();
  assert.ok(dailyFinished>secondStarted);
  context.setAppointments(false);
  assert.ok(context.epoch()>dailyFinished);
});
