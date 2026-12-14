'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const readSource=require('./helpers/read-source.cjs');
const path=require('node:path');
const vm=require('node:vm');
const app=readSource(path.join(__dirname,'..','assets/app.js'));
const begin=app.indexOf('    const connectedRoot=model.root;');
const end=app.indexOf('\n  }\n  async function postConnectReconciliation',begin);
assert.ok(begin>=0&&end>begin);

test('a completed same-root reconnect invalidates an older idle post-connect queue',{timeout:5000},async()=>{
  const original={seen:{synthetic:'preserved'}};
  const current={seen:{synthetic:'new authoritative ledger'}};
  const model={root:{name:'Synthetic installation'},autoImport:original};
  let scheduled,releaseIdle,startedIdle,idleCount=0;
  const waiting=new Promise(resolve=>{startedIdle=resolve;});
  const calls=[];
  const context=vm.createContext({manualWorkspacePickerOpen:false,manualWorkspaceChoiceGeneration:0,
    model,writeAuthority:{canWrite:true},workspaceConnectionBusy:false,
    workspaceRecoveryBusy:false,postConnectionScanBusy:false,
    folderWatch:{busy:false},dailyImportBusy:false,appointmentImportBusy:false,
    permissionWasPending:false,
    setTimeout:(callback,delay)=>{
      if(delay===1200){scheduled=callback;return 1;}
      if(delay===350){if(++idleCount===1){releaseIdle=callback;startedIdle();}else setImmediate(callback);return 2;}
      throw Error('unexpected delay');
    },
    folderWatchScan:async()=>{calls.push('stale source scan');throw Error('stop obsolete queue');},
    ensurePreviousMonthSummary:()=>{},ensureDailyFocus:()=>{},
    scanAppointmentAndPerformanceFiles:()=>{},ensureMeetingCycleBaseline:()=>{},
    scanRecoveryBackups:()=>{},runVerifiedUpdateFollowup:()=>{},
    renderRecovery:()=>calls.push('stale render'),recordDiagnostic:()=>calls.push('stale diagnostic'),
    Promise,console
  });
  vm.runInContext(app.slice(begin,end),context);
  const pending=scheduled();await waiting;
  // A reconnect may complete during the idle slice using the same native root,
  // but its reloaded authoritative records are a new connection snapshot.
  model.autoImport=current;
  releaseIdle();
  await pending;
  assert.deepEqual(calls,[]);
  assert.strictEqual(model.autoImport,current);
  assert.deepEqual(original,{seen:{synthetic:'preserved'}});
  assert.equal(context.postConnectionScanBusy,false);
});

test('write authority loss and recovery invalidates an older post-connect queue on the same Workspace',{timeout:5000},async()=>{
  const root={name:'Synthetic installation'};
  const ledger={seen:{synthetic:'same snapshot'}};
  const model={root,autoImport:ledger};
  const writeAuthority={canWrite:true,authorityEpoch:4};
  let scheduled,releaseScan,scanStarted;
  const started=new Promise(resolve=>{scanStarted=resolve;});
  const blocked=new Promise(resolve=>{releaseScan=resolve;});
  const calls=[];
  const context=vm.createContext({manualWorkspacePickerOpen:false,manualWorkspaceChoiceGeneration:0,
    model,writeAuthority,workspaceConnectionBusy:false,workspaceRecoveryBusy:false,
    postConnectionScanBusy:false,folderWatch:{busy:false},dailyImportBusy:false,
    appointmentImportBusy:false,permissionWasPending:false,
    setTimeout:(callback,delay)=>{
      if(delay===1200){scheduled=callback;return 1;}
      if(delay===350){setImmediate(callback);return 2;}
      throw Error('unexpected delay');
    },
    folderWatchScan:async()=>{calls.push('Report inbox');scanStarted();await blocked;},
    ensurePreviousMonthSummary:async()=>calls.push('Month-end summary'),
    ensureDailyFocus:async()=>calls.push('Daily focus'),
    scanAppointmentAndPerformanceFiles:async()=>calls.push('Appointment and performance sources'),
    ensureMeetingCycleBaseline:async()=>calls.push('Meeting baseline'),
    scanRecoveryBackups:async()=>calls.push('Recovery backups'),
    runVerifiedUpdateFollowup:async()=>calls.push('Verified update follow-up'),
    renderRecovery:()=>calls.push('Recovery rendered'),recordDiagnostic:()=>{},
    Promise,setImmediate,console
  });

  vm.runInContext(app.slice(begin,end),context);
  const queue=scheduled();
  await started;
  writeAuthority.canWrite=false;
  writeAuthority.authorityEpoch++;
  writeAuthority.canWrite=true;
  writeAuthority.authorityEpoch++;
  releaseScan();
  await queue;

  assert.deepEqual(calls,['Report inbox'],
    'a new authority epoch must cancel queued maintenance even when the root and loaded ledger are unchanged');
  assert.equal(context.postConnectionScanBusy,false,'the invalidated queue releases its exclusion');
});

test('a queued refreshed snapshot cancels while waiting after same-Workspace authority changes',{timeout:5000},async()=>{
  const root={name:'Synthetic installation'};
  const original={seen:{synthetic:'original snapshot'}};
  const refreshed={seen:{synthetic:'refreshed snapshot'}};
  const model={root,autoImport:original};
  const writeAuthority={canWrite:true,authorityEpoch:8};
  const callbacks=[],calls=[];
  let releaseScan,scanStarted,signalWaiting;
  const started=new Promise(resolve=>{scanStarted=resolve;});
  const waiting=new Promise(resolve=>{signalWaiting=resolve;});
  const blocked=new Promise(resolve=>{releaseScan=resolve;});
  let waitObserved=false;
  const context=vm.createContext({manualWorkspacePickerOpen:false,manualWorkspaceChoiceGeneration:0,
    model,writeAuthority,workspaceConnectionBusy:false,workspaceRecoveryBusy:false,
    postConnectionScanBusy:false,folderWatch:{busy:false},dailyImportBusy:false,
    appointmentImportBusy:false,permissionWasPending:false,
    setTimeout:(callback,delay)=>{
      if(delay===1200){callbacks.push(callback);return callbacks.length;}
      if(delay===350){if(!waitObserved){waitObserved=true;signalWaiting();}setImmediate(callback);return 99;}
      throw Error('unexpected delay');
    },
    folderWatchScan:async()=>{calls.push('Report inbox');if(calls.length===1){scanStarted();await blocked;}},
    ensurePreviousMonthSummary:async()=>calls.push('Month-end summary'),
    ensureDailyFocus:async()=>calls.push('Daily focus'),
    scanAppointmentAndPerformanceFiles:async()=>calls.push('Appointment and performance sources'),
    ensureMeetingCycleBaseline:async()=>calls.push('Meeting baseline'),
    scanRecoveryBackups:async()=>calls.push('Recovery backups'),
    runVerifiedUpdateFollowup:async()=>calls.push('Verified update follow-up'),
    renderRecovery:()=>calls.push('Recovery rendered'),recordDiagnostic:()=>{},
    Promise,setImmediate,console
  });
  const source=app.slice(begin,end);

  vm.runInContext('(function(){'+source+'}).call(this);',context);
  const first=callbacks[0]();
  await started;
  model.autoImport=refreshed;
  vm.runInContext('(function(){'+source+'}).call(this);',context);
  const second=callbacks[1]();
  await waiting;
  writeAuthority.canWrite=false;
  writeAuthority.authorityEpoch++;
  writeAuthority.canWrite=true;
  writeAuthority.authorityEpoch++;
  releaseScan();
  await Promise.all([first,second]);

  assert.deepEqual(calls,['Report inbox'],
    'a refreshed queue waiting behind old work must not start after its captured authority epoch changes');
  assert.equal(context.postConnectionScanBusy,false);
});
