#!/usr/bin/env node
// Synthetic isolated-profile proof. Never uses a person's browser profile.
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {acceptSyntheticSaprReview} from './helpers/synthetic_sapr_review.mjs';
const secondary=process.env.PWA_SECOND_STORE==='1';
const STORE_NAME=secondary?'SYNTHETIC Bravo Motors':'SYNTHETIC Alpha Motors';
const STORE_CODE=secondary?'9002':'9001';
const STORE_GROSS=secondary?0:500;
const proofNow=new Date();
const storeClock=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(proofNow).map(part=>[part.type,part.value]));
const storeToday=`${storeClock.year}-${storeClock.month}-${storeClock.day}`,storeHour=Number(storeClock.hour);
const [proofYear,proofMonthNumber,proofDay]=storeToday.split('-').map(Number),proofMonth=proofMonthNumber-1;
const SAPR_PERIOD_START=new Date(Date.UTC(proofYear,proofMonth,1)).toISOString().slice(0,10);
const SAPR_PERIOD_END=new Date(Date.UTC(proofYear,proofMonth,proofDay)).toISOString().slice(0,10);
function weekdaysInRange(start,end){let total=0;for(let d=new Date(start+'T00:00:00Z');d<=new Date(end+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1))if(d.getUTCDay()!==0&&d.getUTCDay()!==6)total++;return total;}
const SAPR_DAYS_COMPLETED=weekdaysInRange(SAPR_PERIOD_START,SAPR_PERIOD_END);
const SAPR_MONTH_END=new Date(Date.UTC(proofYear,proofMonth+1,0)).toISOString().slice(0,10);
const SAPR_DAYS_TOTAL=weekdaysInRange(SAPR_PERIOD_START,SAPR_MONTH_END);
const saprInProgress=storeToday===SAPR_PERIOD_END&&storeHour<18&&storeHour>=0&&new Date(SAPR_PERIOD_END+'T00:00:00Z').getUTCDay()!==0&&new Date(SAPR_PERIOD_END+'T00:00:00Z').getUTCDay()!==6;
const SAPR_DAYS_WORKED=SAPR_DAYS_COMPLETED-(saprInProgress?0.5:0);
const STORE_PACE=STORE_GROSS/SAPR_DAYS_WORKED*SAPR_DAYS_TOTAL;
function matchesMonthPace(text,expected){
 const match=String(text).match(/Month pace:\s*\$([\d,]+(?:\.\d+)?)/);
 return !!match&&Number.isFinite(expected)&&Math.abs(Number(match[1].replaceAll(',',''))-expected)<0.01;
}
const [base,sha]=process.argv.slice(2);
assert.match(sha||'',/^[a-f0-9]{40}$/);
const proofMode=process.env.PROOF_MODE||'exact-main';
function isObservedUpdateUrl(value,siteBase,mode){
 try{
  const target=new URL(value),site=new URL(siteBase),receipt=new URL('site-version.json',site);
  if(target.origin===site.origin&&target.pathname===receipt.pathname){
   if(mode==='isolated-pr')return site.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(site.hostname);
   if(mode==='exact-main')return site.protocol==='https:'&&site.hostname==='jhfmoon.github.io'&&site.pathname==='/MoonDog-Service-OS-Baseline/';
   return false;
  }
  if(mode!=='isolated-pr'&&mode!=='exact-main')return false;
  if(target.origin!=='https://raw.githubusercontent.com')return false;
  const parts=target.pathname.split('/').filter(Boolean);
  if(parts.length<5||parts[0]!=='JHFMoon'||parts[1]!=='MoonDog-Service-OS-Baseline')return false;
  const resource=parts.slice(3).join('/');
  return (parts[2]==='main'||/^v\d+\.\d+\.\d+$/.test(parts[2]))&&resource.startsWith('updates/');
 }catch{return false;}
}
const url=new URL('web-preview/',base).href;
let management=url;
let profile=await mkdtemp(join(tmpdir(),'moondog-synthetic-restart-'));
const profiles=[profile];
const external=await mkdtemp(join(tmpdir(),'moondog-synthetic-external-backup-'));
let context;
let manualRoReady=false;
let tomorrowPrepExpectedDate=null;
let expectedRestartRoCount=null;
let expectedRestartCoverageCount=null;
let nativeManifestId=null;
let nativeStartUrl=null;
const advancedRecovery=process.env.PWA_ADVANCED_RECOVERY==='1';
let saprWorkbookBytes=null;
async function waitForAsyncCondition(page,predicate,arg,{timeout=30000,polling=100}={}){
 const deadline=Date.now()+timeout;
 for(;;){
  // waitForFunction tests the Promise object's truthiness before resolving it.
  // Await the browser result in Node before deciding whether to poll again.
  if(await page.evaluate(predicate,arg))return;
  if(Date.now()>=deadline)throw Error('Async browser condition timed out after '+timeout+'ms');
  await page.waitForTimeout(polling);
 }
}
async function openReviewStage(page,id){
 const stage=page.locator(`#${id}`);
 if(await stage.evaluate(element=>element.open))return;
 await page.locator(`#${id} > summary`).click();
 await page.waitForFunction(stageId=>document.getElementById(stageId)?.open===true,id,{timeout:5000});
}
async function waitForRepeatReviewStatus(page,caseId,status){
 try{
  await page.waitForFunction(([id,target])=>globalThis.__moondogDaily.repeatRepairDrafts()
   .find(record=>record.caseId===id)?.status===target,[caseId,status]);
 }catch(error){
  const proof=await page.evaluate(async([id,target])=>{
   const memory=globalThis.__moondogDaily.repeatRepairDrafts();
   const durable=await globalThis.__moondogDaily.readJson('data/current-state.json');
   const durableCases=durable?.repeatRepairReviews?.cases||[];
   const memoryCase=memory.find(record=>record.caseId===id);
   const durableCase=durableCases.find(record=>record.caseId===id);
   const form=document.querySelector('#repeatRepairForm');
   return{expectedStatus:target,memoryCaseFound:Boolean(memoryCase),memoryStatus:memoryCase?.status||'missing',
    durableCaseFound:Boolean(durableCase),durableStatus:durableCase?.status||'missing',
    selectedCaseMatches:document.querySelector('#repeatRepairExisting')?.value===id,
    formValid:Boolean(form?.checkValidity()),invalidFields:[...form.querySelectorAll(':invalid')].map(field=>field.id).filter(Boolean),
    formStatus:document.querySelector('#rrStatus')?.value||'missing',
    submitEvents:window.__repeatRepairSubmitEvents||0,
    statusAtInstrumentation:window.__repeatRepairStatusAtInstrumentation||'missing',
    statusAtClick:window.__repeatRepairStatusAtClick||'missing',
    submitStatus:window.__repeatRepairSubmitStatus||'missing',
    immediateMemoryStatus:window.__repeatRepairImmediateMemoryStatus||'missing',
    statusEvents:window.__repeatRepairStatusEvents||[],
    statusAssignments:window.__repeatRepairStatusAssignments||[],
    reviewSavedBefore:Boolean(window.__repeatRepairFeedbackBefore?.startsWith('Review saved')),
    reviewSavedAfter:document.querySelector('#repeatRepairFeedback')?.textContent.startsWith('Review saved')||false,
    feedbackChanged:window.__repeatRepairFeedbackBefore!==document.querySelector('#repeatRepairFeedback')?.textContent};
  },[caseId,status]);
  console.log(JSON.stringify({repeatRepairStatusWaitReadback:proof}));
  throw error;
 }
}
async function waitForRepeatReviewHistoryCount(page,expected){
 const deadline=Date.now()+30000;let count=0;
 while(Date.now()<deadline){
  count=await page.evaluate(async()=>{
   try{
    const pointer=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
    let directory=await navigator.storage.getDirectory();
    for(const part of ['MoonDog-PWA-v1','stores',pointer.storeId,'System Files','Workspace','data','history'])
     directory=await directory.getDirectoryHandle(part);
    let total=0, pendingFile=false;
    for await(const[name,handle]of directory.entries())if(name.endsWith('.json')){
     const contents=await(await handle.getFile()).text();
     // OPFS can expose a new history entry before its writer closes.
     // Require the entire history to be readable on a later poll.
     if(contents===''){pendingFile=true;continue;}
     const event=JSON.parse(contents);if(event.type==='repeat-repair-review')total+=1;
    }
    return pendingFile ? 0 : total;
   }catch(error){if(error?.name==='NotFoundError')return 0;throw error;}
  });
  if(count>=expected)return;
  await page.waitForTimeout(100);
 }
 const feedback=await page.locator('#repeatRepairFeedback').textContent();
 console.log(JSON.stringify({repeatRepairHistoryWaitReadback:{expected,count,
  activityLogReportedFailure:feedback?.includes('local activity log did not update')||false}}));
 throw Error('Repeat Repair activity log did not reach the expected event count.');
}
async function shellProof(page){
 return page.evaluate(()=>new Promise((resolve,reject)=>{
  const channel=new MessageChannel();
  const timeout=setTimeout(()=>{channel.port1.close();reject(Error('Offline shell proof timed out'));},5000);
  channel.port1.onmessage=event=>{clearTimeout(timeout);channel.port1.close();resolve(event.data);};
  navigator.serviceWorker.controller.postMessage({type:'MOONDOG_PREVIEW_SHELL_PROBE'},[channel.port2]);
 }));
}
const runtimeErrors=[];
const launch=async()=>{
 const instance=await chromium.launchPersistentContext(profile,{headless:process.env.PWA_HEADLESS==='1',...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{}),...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const observe=page=>{
  const updateUrl=value=>isObservedUpdateUrl(value,base,proofMode);
  page.on('response',response=>{if(updateUrl(response.url()))console.log(JSON.stringify({publicUpdateResponse:true,url:response.url(),status:response.status(),serviceWorker:response.fromServiceWorker()}));});
  page.on('requestfailed',request=>{if(updateUrl(request.url()))console.log(JSON.stringify({publicUpdateRequestFailed:true,url:request.url(),failure:request.failure()}));});
  page.on('pageerror',error=>{runtimeErrors.push(error.message);console.error(JSON.stringify({publicRuntimeError:true,url:page.url(),message:error.message.slice(0,2000)}));});
  page.on('console',message=>{if(message.type()==='error')console.error(JSON.stringify({publicConsoleError:true,url:page.url(),message:message.text().slice(0,2000)}));});
  page.on('requestfailed',request=>{if(request.url().startsWith(new URL('web-preview/store/',base).href))console.error(JSON.stringify({publicAssetFailure:true,url:request.url(),failure:request.failure()}));});
 };
 for(const page of instance.pages())observe(page);instance.on('page',observe);
 return instance;
};
const snapshot=async page=>page.evaluate(async()=>{
 const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
 const root=await navigator.storage.getDirectory();
 const bucket=await root.getDirectoryHandle('MoonDog-PWA-v1');
 const stores=await bucket.getDirectoryHandle('stores');
 const store=await stores.getDirectoryHandle(p.storeId);
 const system=await store.getDirectoryHandle('System Files');
 const ws=await system.getDirectoryHandle('Workspace');
 const files=[],lifecycle={dailyHistory:{}};
 async function walk(dir,prefix=''){
  for await(const [name,h] of dir.entries()){
   if(h.kind==='directory')await walk(h,prefix+name+'/');
   else {const bytes=await(await h.getFile()).arrayBuffer();const hash=await crypto.subtle.digest('SHA-256',bytes),path=prefix+name;
    files.push([path,Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')]);
    if(path==='MOONDOG_DIAGNOSTICS.md')lifecycle.diagnostics=new TextDecoder().decode(bytes);
    if(path==='data/recovery.json')lifecycle.recovery=JSON.parse(new TextDecoder().decode(bytes));
    if(path==='data/store-revision.json')lifecycle.revision=JSON.parse(new TextDecoder().decode(bytes));
    if(/^data\/history\/daily-/.test(path))lifecycle.dailyHistory[path]=JSON.parse(new TextDecoder().decode(bytes));
   }
  }
 }
 await walk(ws);return {pointer:p,files:files.sort(),lifecycle:{recovery:lifecycle.recovery,revision:lifecycle.revision,diagnostics:lifecycle.diagnostics,dailyHistory:Object.fromEntries(Object.entries(lifecycle.dailyHistory).sort())}};
});
const browserSoftwareSelection=async page=>page.evaluate(async()=>{
 const pointer=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
 const {inspectActiveBrowserSoftware}=await import('./modules/browser_software_selection.mjs');
 return await inspectActiveBrowserSoftware({storage:navigator.storage,crypto,storeId:pointer.storeId});
});
const readOperational=async page=>page.evaluate(async({requireManualRo,periodEnd})=>{
 const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
 let d=await navigator.storage.getDirectory();
 for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data'])d=await d.getDirectoryHandle(n);
 const json=async n=>{try{return JSON.parse(await(await(await d.getFileHandle(n)).getFile()).text());}catch(error){throw Error('Durable '+n+': '+error);}};
 const performance=await json('advisor-performance.json'),settings=await json('settings.json');
 // A clean installation does not create an RO snapshot until its first RO import.
 const state=requireManualRo?await json('current-state.json'):null;
 const history=await d.getDirectoryHandle('history').catch(error=>{throw Error('History directory: '+error);});let imports=0;
 for await(const [name,h] of history.entries())if(h.kind==='file'&&name.endsWith('.json')&&!name.startsWith('.moondog-txn-')){
  let event;try{event=JSON.parse(await(await h.getFile()).text());}catch(error){throw Error('History event '+name+': '+error);}if(event.type==='performance-import')imports++;
 }
 return {store:settings.store,setup:settings.setup,snapshot:performance.snapshots[periodEnd],imports,
  record:state?.records?.find(row=>row.ro==='900001')||null,recordCount:state?.records?.length??null,
  coverageCount:state?.records?.filter(row=>row.management?.needsCoverage===true).length??null};
},{requireManualRo:manualRoReady,periodEnd:SAPR_PERIOD_END});
function assertOperational(value){
 assert.equal(value.store.name,STORE_NAME);assert.equal(value.store.code,STORE_CODE);
 assert.equal(value.snapshot.store.cpGross,STORE_GROSS);assert.equal(value.snapshot.store.cpRO,5);
 assert.equal(value.snapshot.saprDaysCompleted,SAPR_DAYS_COMPLETED);assert.equal(value.snapshot.saprTotalDays,SAPR_DAYS_TOTAL);
 assert.ok(value.imports>=1,'Durable import history required');
 if(manualRoReady){
  assert.equal(value.record?.management?.owner,STORE_NAME+' manual owner',
   'Durable synthetic RO owner mismatch; management='+JSON.stringify(value.record?.management));
  assert.equal(value.record?.management?.nextAction,'Preserve synthetic '+STORE_CODE);
 }
}
async function assertPublishedViews(page){
 await page.getByRole('button',{name:'Home',exact:true}).click();
 await page.locator('#view-home.active').waitFor({state:'visible'});
 assert.equal(await page.evaluate(periodEnd=>globalThis.__moondogSettingsModel?.performance?.snapshots[periodEnd]?.store?.cpGross,SAPR_PERIOD_END),STORE_GROSS,'Home must use the rehydrated canonical SAPR');
 await page.getByRole('button',{name:/^Advisor meeting$/i}).click();
 await page.locator('#view-meeting.active').waitFor({state:'visible'});
 const meeting=await page.evaluate(()=>{const value=globalThis.__moondogSapr?.latestVerifiedMeetingSnapshot();return value?{gross:value.store.cpGross,days:value.saprDaysCompleted,totalDays:value.saprTotalDays}:null;});
 assert.deepEqual(meeting,{gross:STORE_GROSS,days:SAPR_DAYS_COMPLETED,totalDays:SAPR_DAYS_TOTAL},'Rendered meeting must use the same verified source/days');
 assert.ok((await page.locator('#view-meeting').innerText()).trim().length>50,'Real meeting UI must render');
 await page.getByRole('button',{name:/^Advisor performance$/i}).click();
 // The canonical Home and meeting share a verified SAPR source, but the
 // performance panel renders asynchronously after a navigation. Require the
 // correct real UI text within a strict deadline; never accept merely saved
 // report data or a blank/stale performance panel.
 try{
  await page.waitForFunction(({gross,pace})=>{
   const view=document.querySelector('#view-performance.active');
   const match=view?.innerText.match(/Month pace:\s*\$([\d,]+(?:\.\d+)?)/);
   const displayed=match?Number(match[1].replaceAll(',','')):NaN;
   return !!view&&view.innerText.includes('Current MTD: $'+gross)&&
    Number.isFinite(displayed)&&Math.abs(displayed-pace)<0.01;
  },{gross:STORE_GROSS.toLocaleString('en-US'),pace:STORE_PACE},{timeout:15000});
 }catch(error){
  const evidence=await page.evaluate(periodEnd=>({
   performanceText:(document.querySelector('#view-performance')?.innerText||'').slice(0,800),
   homeGross:globalThis.__moondogSettingsModel?.performance?.snapshots[periodEnd]?.store?.cpGross??null,
   meetingGross:globalThis.__moondogSapr?.latestVerifiedMeetingSnapshot()?.store?.cpGross??null
  }),SAPR_PERIOD_END);
  console.error(JSON.stringify({publishedPerformanceReadinessFailure:true,...evidence}));
  throw error;
 }
 assert.ok((await page.locator('#view-performance').innerText()).includes('Current MTD: $'+STORE_GROSS.toLocaleString('en-US')));
 assert.ok(matchesMonthPace(await page.locator('#view-performance').innerText(),STORE_PACE));
 console.log(JSON.stringify({publishedHomeMeetingPerformance:true,cpGross:STORE_GROSS,reportedDays:SAPR_DAYS_COMPLETED,totalDays:SAPR_DAYS_TOTAL,monthPace:STORE_PACE}));
}
// After app launch, validate normal connection bookkeeping separately from
// immutable data. Software stage/select/rollback still use full byte equality.
function assertLifecyclePreservation(before,after,label){
 assert.deepEqual(after.pointer,before.pointer,label+': original store/software authority');
 const prior=new Map(before.files),current=new Map(after.files);
 const metadata=new Set(['MOONDOG_DIAGNOSTICS.md','data/recovery.json','data/store-revision.json']);
 for(const [path,hash] of prior){
  assert.ok(current.has(path),label+': missing original '+path);
  if(!metadata.has(path))assert.equal(current.get(path),hash,label+': original bytes changed '+path);
 }
 const a=before.lifecycle,b=after.lifecycle;
 assert.equal(b.recovery.status,'Ready',label+': recovery must be healthy');
 assert.ok(Number.isFinite(Date.parse(b.recovery.lastSuccessfulConnectionAt)),label+': valid connection time');
 assert.ok(Date.parse(b.recovery.lastSuccessfulConnectionAt)>=Date.parse(a.recovery.lastSuccessfulConnectionAt),label+': connection time cannot regress');
 const withoutTime=value=>{const copy={...value};delete copy.lastSuccessfulConnectionAt;return copy;};
 assert.deepEqual(withoutTime(b.recovery),withoutTime(a.recovery),label+': recovery authority/backup fields unchanged');
 assert.deepEqual(Object.keys(b.revision).sort(),['revision','schemaVersion']);
 assert.equal(b.revision.schemaVersion,1);assert.ok(Number.isSafeInteger(b.revision.revision)&&b.revision.revision>=a.revision.revision,label+': monotonic durable revision');
 if(a.diagnostics!==undefined){
  assert.match(b.diagnostics,/^# Service Operations Dashboard Diagnostics/);
  for(const line of a.diagnostics.split(/\r?\n/).filter(line=>line.startsWith('- ')))
   assert.ok(b.diagnostics.split(/\r?\n/).includes(line),label+': diagnostic history cannot disappear');
 }
 for(const [path] of current)if(!prior.has(path)){
  assert.match(path,/^data\/history\/daily-[0-9]+-[0-9a-f-]+\.json$/,label+': unexpected new Workspace file');
  const event=b.dailyHistory[path];
  assert.equal(event?.schemaVersion,1);assert.equal(event?.type,'daily-task');
  assert.equal('data/history/'+event.id+'.json',path);
  assert.ok(Number.isFinite(Date.parse(event.at))&&Date.parse(event.at)>=Date.parse(a.recovery.lastSuccessfulConnectionAt));
  assert.equal(typeof event.details?.action,'string');assert.ok(event.details.action.length>0);
 }
}
async function settledSnapshot(page){
 // Snapshot while the application still holds its lock; do not interrupt pending writes by navigating away.
 let prior=null,stableSamples=0;
 for(let attempt=0;attempt<120;attempt++){
  let current;try{current=await snapshot(page);}catch(error){if(!/NotFoundError|NotReadableError/.test(String(error)))throw error;stableSamples=0;await page.waitForTimeout(500);continue;}
  const settled=!current.files.some(([name])=>name.includes('.moondog-txn-'));
  stableSamples=settled&&JSON.stringify(current)===JSON.stringify(prior)?stableSamples+1:0;
  if(stableSamples>=4){return current;}
  prior=current;await page.waitForTimeout(500);
 }
 throw Error('Workspace writes must settle before restart');
}
async function waitForDurableMeetingBaseline(page){
 await waitForAsyncCondition(page,async()=>{
  try{
   const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
   let d=await navigator.storage.getDirectory();
   for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data'])d=await d.getDirectoryHandle(n);
   const baselineText=await(await d.getFileHandle('meeting-cycle.json')).getFile().then(file=>file.text());
   let baseline;
   try{baseline=JSON.parse(baselineText);}catch(error){if(error instanceof SyntaxError)return false;throw error;}
   const count=Object.values(baseline.metrics||{}).filter(metric=>Number.isFinite(metric?.value)).length;
   if(!baseline.cycleStart||count<1)return false;
   const history=await d.getDirectoryHandle('history');
   for await(const [name,handle] of history.entries()){
    if(handle.kind!=='file'||!name.endsWith('.json')||name.startsWith('.moondog-txn-'))continue;
    let event;try{event=JSON.parse(await(await handle.getFile()).text());}catch(_){continue;}
    if(event.type==='meeting-cycle-baseline'&&event.details?.cycleStart===baseline.cycleStart&&event.details?.availableMetrics===count)return true;
   }
   return false;
  }catch(error){if(error?.name==='NotFoundError')return false;throw error;}
 },null,{timeout:90000,polling:250});
}
try{
 context=await launch();let page=await context.newPage();
 const waitMs=Number(process.env.PWA_PUBLICATION_WAIT_MS||0);
 assert.ok(Number.isInteger(waitMs)&&waitMs>=0&&waitMs<=480000);
 const deadline=Date.now()+waitMs;let metadata,attempt=0;
 do{
  await page.goto(new URL('site-version.json?verify='+sha+'-'+attempt++,base).href);
  metadata=await page.evaluate(async()=>await(await fetch(location.href,{cache:'no-store'})).json());
  if(metadata.mainSha===sha||Date.now()>=deadline)break;
  if(attempt===1)console.log(JSON.stringify({waitingForPublication:sha,observed:metadata.mainSha}));
  await page.waitForTimeout(10000);
 }while(Date.now()<deadline);
 assert.equal(metadata.mainSha,sha,'Published SHA must match requested main');
 await page.goto(url);
 const fullJourney=await page.locator('#appSettings').count()>0;
 if(fullJourney)management=new URL('index.html?manage=1',url).href;
 // Enforce full entry at the end as well, so an old published page can still
 // expose a deeper runtime defect during a diagnostic exact-main run.
 let nativePwaInstalled=false;
 if(fullJourney){
  assert.equal(await page.locator('#appSettings').isHidden(),true,'Engineering controls must not appear during normal installation');
  assert.equal(await page.locator('input[type=file]:visible').count(),0,'No ZIP or folder selection in normal setup');
 }
 await page.locator('#consent').check();
 await page.locator('#installFromWeb').click({timeout:60000});
 if(fullJourney)await page.waitForURL(/\/store\/.*\/index\.html$/,{timeout:120000});
 else await page.locator('#openApp').waitFor({state:'visible',timeout:120000});
 const candidateInitializer=false; // Published runtime only: no PR-only code injection.
 let before;
 const appUrl=fullJourney?page.url():new URL(await page.locator('#openApp').getAttribute('href'),url).href;
 {
  // Native installation is verified even on a published-baseline PR run.
  // Use the production-installed offline worker and release the app's lock
  // before launching a separate native app window.
  const control=await context.newPage();
  await page.close();page=control;
  await page.goto(management);
  await page.evaluate(()=>navigator.serviceWorker.ready);
  const browser=await context.newCDPSession(page);
  const manifest=await browser.send('Page.getAppManifest');
  const installability=await browser.send('Page.getInstallabilityErrors');
  console.log(JSON.stringify({nativeInstallability:installability}));
  assert.deepEqual(installability.installabilityErrors,[],'Published PWA must satisfy browser installation checks');
  assert.equal(manifest.errors.length,0,'Native app manifest must be valid');
  const manifestData=JSON.parse(manifest.data);
  assert.match(manifestData.name,/MoonDog/);
  const startUrl=new URL(manifestData.start_url,manifest.url);
  nativeStartUrl=startUrl.href;
  // Manifest id resolves against start_url's ORIGIN, not its directory.
  const nativeId=new URL(manifestData.id,new URL(startUrl.origin+'/')).href;
  nativeManifestId=nativeId;
  if(fullJourney){
   assert.equal(manifestData.name,'MoonDog Service OS');
   assert.equal(nativeId,url,'MoonDog identity must be scoped to its published app');
  }
  // Install the currently loaded, independently checked website manifest.
  // The URL-only CDP path creates a separate background fetch/renderer.
  await browser.send('PWA.install',{manifestId:nativeId});
  await browser.send('PWA.getOsAppState',{manifestId:nativeId});
  await browser.send('PWA.changeAppUserSettings',{manifestId:nativeId,displayMode:'standalone'});
  const opened=context.waitForEvent('page');
  const launched=await browser.send('PWA.launch',{manifestId:nativeId});
  console.log(JSON.stringify({nativeInstalled:true,nativeLaunchTarget:launched.targetId,visiblePages:context.pages().map(p=>p.url())}));
  const installed=await opened;await page.close();page=installed;
  await page.waitForURL(u=>u.href===nativeStartUrl||u.href.startsWith(new URL('store/',url).href),{timeout:60000});
  nativePwaInstalled=true;
 }
 if(fullJourney)await page.waitForURL(/\/store\/.*\/index\.html$/,{timeout:60000});
 else await page.goto(appUrl);await page.waitForLoadState('load');
 assert.equal(await page.evaluate(()=>matchMedia('(display-mode: standalone)').matches),true,'Installed MoonDog must launch as an app');
 assert.match(await page.title(),/dashboard|MoonDog|service/i);
 if(!fullJourney)await page.locator('#connectButton').click();
 await page.waitForFunction(()=>!document.body.innerText.includes('Connect Service Operations Dashboard to begin')).catch(async error=>{console.error('CONNECT FAILURE',await page.locator('body').innerText());throw error;});
 await page.waitForFunction(()=>document.querySelector('#folderWatchStatus')?.textContent.startsWith('REPORT INBOX WATCHING'));
 await settledSnapshot(page);
 if(process.env.PWA_SAPR==='1'){
  await page.locator('#setupStoreName').fill(STORE_NAME);
  await page.locator('#setupStoreCode').fill(STORE_CODE);
  await page.locator('#setupStoreTimeZone').selectOption('America/Los_Angeles');
  await page.locator('#setupStoreSave').click();
  await page.waitForFunction(()=>document.querySelector('#setupStoreFeedback')?.textContent==='Dealership saved and verified.');
  assert.equal(await page.locator('#setupStoreName').inputValue(),STORE_NAME,'guided setup store name must survive its durable save');
  assert.equal(await page.locator('#setupStoreCode').inputValue(),STORE_CODE,'guided setup store code must survive its durable save');
  await page.evaluate(async({name,code,gross,periodStart,periodEnd,daysCompleted,daysTotal})=>{
   const pointer=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
   const root=await navigator.storage.getDirectory();
   const bucket=await root.getDirectoryHandle('MoonDog-PWA-v1');const stores=await bucket.getDirectoryHandle('stores');
   const store=await stores.getDirectoryHandle(pointer.storeId);const sys=await store.getDirectoryHandle('System Files');
   const ws=await sys.getDirectoryHandle('Workspace');const inbox=await ws.getDirectoryHandle('01 - DROP REPORTS HERE',{create:true});
   const titleDate=iso=>{const [year,month,day]=iso.split('-');return `${Number(month)}/${Number(day)}/${year}`;};
   const metrics=[[`Days Completed ${daysCompleted} out of ${daysTotal}`],['Total Gross',gross,null,null,null,null,gross+200],['Total Revenue',1000,null,null,null,null,1400],['RO Count',5,null,null,null,null,7],['Hours per RO',2],['ELR',100]];
   const book=XLSX.utils.book_new();
   const benchmark=label=>[label,...Array.from({length:7},()=>[25,30,40,null,null]).flat()];
   XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([[`Service Advisor Performance From ${titleDate(periodStart)} to ${titleDate(periodEnd)}`],...metrics]),'Store');
   XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Synthetic Advisor [101]'],...metrics]),'Advisor');
   XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([[],['Tires','Brakes'],[],[],[],benchmark(code+' - '+name),benchmark('Synthetic Advisor [101]')]),'Controllables');

   const bytes=XLSX.write(book,{type:'array',bookType:'xlsx'});
   const f=await inbox.getFileHandle('synthetic-sapr.xlsx',{create:true});const writer=await f.createWritable();await writer.write(bytes);await writer.close();
  },{name:STORE_NAME,code:STORE_CODE,gross:STORE_GROSS,periodStart:SAPR_PERIOD_START,periodEnd:SAPR_PERIOD_END,daysCompleted:SAPR_DAYS_COMPLETED,daysTotal:SAPR_DAYS_TOTAL});
  await page.getByRole('button',{name:'Tools',exact:true}).click();
  await page.getByRole('button',{name:'Import or refresh data',exact:true}).click();
  const sourceBytes=await page.evaluate(async()=>{
   const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
   let d=await navigator.storage.getDirectory();for(const name of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','01 - DROP REPORTS HERE'])d=await d.getDirectoryHandle(name);
   return Array.from(new Uint8Array(await(await(await d.getFileHandle('synthetic-sapr.xlsx')).getFile()).arrayBuffer()));
  });
  saprWorkbookBytes=Buffer.from(sourceBytes);
  let finishReview;
  let failReview;
  const reviewCompleted=new Promise((resolve,reject)=>{finishReview=resolve;failReview=reject;});
  const reviewTimeout=setTimeout(()=>failReview(new Error('Expected explicit synthetic SAPR source review did not appear.')),10000);
  page.once('dialog',dialog=>{
   acceptSyntheticSaprReview(dialog,{fileName:'synthetic-sapr.xlsx',storeName:STORE_NAME,storeCode:STORE_CODE,periodStart:SAPR_PERIOD_START,periodEnd:SAPR_PERIOD_END})
    .then(finishReview,failReview);
  });
  try{
   await page.locator('#dailyTools input[type=file]').setInputFiles({name:'synthetic-sapr.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:saprWorkbookBytes});
   await reviewCompleted;
  }finally{clearTimeout(reviewTimeout);}
  await page.getByRole('button',{name:'Advisor Performance',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#performancePeriod').textContent.includes('2026'),{},{timeout:30000});
  await settledSnapshot(page);assertOperational(await readOperational(page));
  await page.getByRole('button',{name:'Tools',exact:true}).click();
  await page.getByRole('button',{name:'Import or refresh data',exact:true}).click();
  await page.getByRole('button',{name:/report.*setup/i}).click();
  await page.locator('#completeSetup').click();
  // Completion writes settings/history before the canonical Home transition.
  // Wait for that acknowledgement before issuing another navigation command.
  await page.locator('#view-home.active').waitFor({state:'visible',timeout:30000});
  const completedSetup=await readOperational(page);
  assert.ok(completedSetup.setup?.completedAt);assert.equal(completedSetup.setup.reopened,false);
  await page.getByRole('button',{name:'Advisor Performance',exact:true}).click();
  assert.ok((await page.locator('#view-performance').innerText()).includes('Current MTD: $'+STORE_GROSS.toLocaleString('en-US')));
  assert.ok(matchesMonthPace(await page.locator('#view-performance').innerText(),STORE_PACE));
 }
 if(process.env.PWA_SAPR==='1'){
  const review=async dialog=>{
   if(/^Review complete RO replacement: synthetic-open-ro/.test(dialog.message()))await dialog.accept();
   else{await dialog.dismiss();throw Error('Unexpected synthetic import confirmation: '+dialog.message());}
  };
  page.on('dialog',review);
  async function importRo(revision){
   await page.getByRole('button',{name:'Tools',exact:true}).click();
   await page.getByRole('button',{name:'Import or refresh data',exact:true}).click();
   const data=await page.evaluate(({name,code,revision,openDate})=>{
    const book=XLSX.utils.book_new();
    const rows=[['SYNTHETIC source for '+name+' '+code],
     ['RO Number','Advisor','Advisor Number','Customer','Vehicle','Status','Opened','Total'],
     ['900001','Synthetic Advisor','101','SYNTHETIC Customer','SYNTHETIC Vehicle','Working',`${Number(openDate.slice(5,7))}/${Number(openDate.slice(8,10))}/${openDate.slice(0,4)}`,100+revision]];
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'Open ROs');
    return Array.from(new Uint8Array(XLSX.write(book,{type:'array',bookType:'xlsx'})));
   },{name:STORE_NAME,code:STORE_CODE,revision,openDate:SAPR_PERIOD_END});
   const name='synthetic-open-ro-'+revision+'.xlsx';
   await page.locator('#dailyTools input[type=file]').setInputFiles({name,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(data)});
   await waitForAsyncCondition(page,async name=>navigator.locks.request('moondog-workspace-write-v1',{mode:'shared'},async()=>{
    const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
    let d=await navigator.storage.getDirectory();for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data'])d=await d.getDirectoryHandle(n);
    let state;
    try{state=JSON.parse(await(await(await d.getFileHandle('current-state.json')).getFile()).text());}
    catch(error){if(error.name==='NotFoundError')return false;throw error;}
    return state.source?.fileName===name&&state.records?.some(row=>row.ro==='900001');
   }),name,{timeout:60000});
   await settledSnapshot(page);
  }
  await importRo(0);
  await page.getByRole('button',{name:'Open RO Control',exact:true}).click();
  // Record the real control events before opening the editor. The initial
  // application autofocus is deferred to a frame; typing before that frame
  // can race focus in Playwright's insertText operation. Do not refill/retry
  // a failed assignment or relax the pre-submit/durable assertions below.
  await page.evaluate(()=>{
   window.__syntheticEditorTrace=[];
   const record=event=>{
    if(!event.target.closest?.('#editDialog'))return;
    window.__syntheticEditorTrace.push({type:event.type,field:event.target.id,
     focus:document.activeElement?.id,value:event.target.value,at:performance.now()});
   };
   window.__syntheticEditorObserver=record;
   for(const type of ['focusin','input','change'])document.addEventListener(type,record,true);
  });
  await page.locator('#roTable tr[data-id] button[data-id]').first().click();
  await page.locator('#editDialog').waitFor({state:'visible'});
  const editorReady=await page.evaluate(()=>new Promise(resolve=>{
   requestAnimationFrame(()=>requestAnimationFrame(()=>resolve({
    open:document.querySelector('#editDialog').open,focus:document.activeElement?.id,
    at:performance.now()
   })));
  }));
  assert.equal(editorReady.open,true,'RO editor must remain open after its initialization frame');
  assert.ok(['editNextAction','editStatus'].includes(editorReady.focus),
   'Canonical editor autofocus must complete before manager input');
  await page.locator('#editStatus').selectOption({label:'Being Repaired'});
  await page.locator('#editOwner').fill(STORE_NAME+' manual owner');
  assert.equal(await page.locator('#editOwner').inputValue(),STORE_NAME+' manual owner',
   'Owner control must receive manager input on the first attempt');
  await page.locator('#editNextAction').fill('Preserve synthetic '+STORE_CODE);
  await page.locator('#editReviewDate').fill('2026-11-23');
  // A successful editor close proves a durable save, not that an earlier
  // async re-render preserved what the manager actually submitted.
  const draft=await page.locator('#editOwner').evaluate(field=>({owner:field.value,explicit:field.dataset.ownerAssignmentExplicit}));
  assert.equal(draft.owner,STORE_NAME+' manual owner',
   'Editor must retain the manager-entered follow-up owner before submit');
  // Published Stable predates the explicit-owner provenance field. Verify it
  // when available, but do not mistake an older verified runtime for lost data.
  if(draft.explicit!==undefined)assert.equal(draft.explicit,'true',
   'Newer runtime must mark the manual owner assignment as explicit');
  console.log(JSON.stringify({editorReadiness:editorReady,editorEvents:await page.evaluate(()=>{
   for(const type of ['focusin','input','change'])document.removeEventListener(type,window.__syntheticEditorObserver,true);
   return window.__syntheticEditorTrace;
  }),manualOwnerRetainedBeforeSubmit:true}));
  await page.locator('#saveRecordClose').click();await page.locator('#editDialog').waitFor({state:'hidden'});
  await settledSnapshot(page);manualRoReady=true;
  assertOperational(await readOperational(page));
  await importRo(1);assertOperational(await readOperational(page));
  const coverageEditorPresent=await page.locator('#editCoveringAdvisor').count()===1;
  if(coverageEditorPresent){
  // Exercise the full Open RO Worklist across the weekend handoff, not only
  // the single current Home task. All records and identifiers are synthetic.
  await page.getByRole('button',{name:'Tools',exact:true}).click();
  await page.getByRole('button',{name:'Import or refresh data',exact:true}).click();
  const weekendWorkbook=await page.evaluate(({storeName,storeCode,openDate})=>{
   const book=XLSX.utils.book_new(),rows=[['SYNTHETIC Saturday-to-Monday handoff '+storeName+' '+storeCode],
    ['RO Number','Advisor','Advisor Number','Customer','Vehicle','Status','Opened','Total']];
   for(let i=0;i<7;i++)rows.push([i===0?'900001':String(900010+i),'Synthetic Advisor','101','SYNTHETIC Customer '+(i+1),'SYNTHETIC Vehicle','Working',`${Number(openDate.slice(5,7))}/${Number(openDate.slice(8,10))}/${openDate.slice(0,4)}`,100+i]);
   XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'Open ROs');
   return Array.from(new Uint8Array(XLSX.write(book,{type:'array',bookType:'xlsx'})));
  },{storeName:STORE_NAME,storeCode:STORE_CODE,openDate:SAPR_PERIOD_END});
  const weekendFile='synthetic-open-ro-weekend.xlsx';
  await page.locator('#dailyTools input[type=file]').setInputFiles({name:weekendFile,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(weekendWorkbook)});
  await waitForAsyncCondition(page,async name=>navigator.locks.request('moondog-workspace-write-v1',{mode:'shared'},async()=>{
   const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
   let d=await navigator.storage.getDirectory();for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data'])d=await d.getDirectoryHandle(n);
   const state=JSON.parse(await(await(await d.getFileHandle('current-state.json')).getFile()).text());
   return state.source?.fileName===name&&state.records?.length===7;
  }),weekendFile,{timeout:60000});
  await page.getByRole('button',{name:'Open RO Control',exact:true}).click();
  await page.locator('#clearFilters').click();
  const worklistRows=page.locator('#roTable tr[data-id]');
  await worklistRows.first().waitFor({state:'visible'});
  assert.equal(await worklistRows.count(),7,'the complete Worklist shows all seven due follow-ups');
  const worklistRecords=await worklistRows.evaluateAll(rows=>rows.map(row=>({id:row.dataset.id,ro:row.querySelector('td')?.textContent?.trim()})));
  const mondayDate=new Date(SAPR_PERIOD_END+'T12:00:00Z'),mondayOffset=(8-mondayDate.getUTCDay())%7||7;
  mondayDate.setUTCDate(mondayDate.getUTCDate()+mondayOffset);
  const monday=mondayDate.toISOString().slice(0,10);
  for(const {id,ro} of worklistRecords){
   await page.locator(`#roTable button[data-id="${id}"]`).click();
   await page.locator('#editDialog').waitFor({state:'visible'});
   await page.locator('#editCoveringAdvisor').selectOption('needs-coverage');
   if(ro!=='900001')await page.locator('#editNextAction').fill('Confirm synthetic Monday callback '+id);
   await page.locator('#editReviewDate').fill(monday);
   await page.locator('#saveRecordClose').click();
   await page.locator('#editDialog').waitFor({state:'hidden'});
  }
  const coverageReadback=await page.evaluate(async()=>navigator.locks.request('moondog-workspace-write-v1',{mode:'shared'},async()=>{
   const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
   let d=await navigator.storage.getDirectory();for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data'])d=await d.getDirectoryHandle(n);
   const state=JSON.parse(await(await(await d.getFileHandle('current-state.json')).getFile()).text());
   return {count:state.records.length,needsCoverage:state.records.filter(row=>row.management?.needsCoverage===true).length,reviewDates:state.records.map(row=>row.management?.reviewDate)};
  }));
  assert.equal(coverageReadback.count,7);assert.equal(coverageReadback.needsCoverage,7);
  assert.ok(coverageReadback.reviewDates.every(date=>date===monday),'all Monday promises remain saved across the full Worklist');
  assert.equal(await page.locator('#roTable').getByText('Needs coverage',{exact:true}).count(),7,
   'coverage state is visible on every Open RO Worklist row');
  console.log(JSON.stringify({overlappingRo:'900001',manualOwnerAndActionSaved:true,manualOverridesSurviveSourceRefresh:true,
   weekendWorklistRows:coverageReadback.count,weekendWorklistCoveragePersisted:true}));
  await page.setViewportSize({width:390,height:844});
  const repeatRepairNavProbe=await page.evaluate(()=>{
   const nav=document.querySelector('nav[aria-label="Main navigation"] [data-view="repeat-repair"]');
   const route=location.pathname.match(/\/store\/[^/]+\/[a-f0-9]{64}\/(\d+\.\d+\.\d+(?:-beta\.\d+)?)\//);
   return {routeVersion:route?.[1]||'unknown',navPresent:!!nav,navVisible:!!nav&&nav.getClientRects().length>0,
    schemaLoaded:!!globalThis.MoonDogRepeatRepairReview,uiLoaded:!!globalThis.MoonDogRepeatRepairUI};
  });
  console.log(JSON.stringify({repeatRepairInstallProbe:repeatRepairNavProbe}));
  assert.equal(repeatRepairNavProbe.navPresent,true,'Installed application package must include Repeat Repair navigation');
  assert.equal(repeatRepairNavProbe.schemaLoaded,true,'Installed application package must load the Repeat Repair schema');
  assert.equal(repeatRepairNavProbe.uiLoaded,true,'Installed application package must load the Repeat Repair UI');
  await page.locator('nav[aria-label="Main navigation"] [data-view="repeat-repair"]').click();
  await page.locator('#view-repeat-repair.active').waitFor({state:'visible'});
  const repeatReviewDate=await page.evaluate(()=>globalThis.__moondogDaily.date());
  const repeatRoId=await page.evaluate(()=>globalThis.__moondogDaily.model.state.records.find(record=>record.ro==='900001')?.id||'');
  assert.ok(repeatRoId,'Repeat Repair must choose from a current local Open RO');
  await page.locator('#repeatRepairOpenRo').selectOption(repeatRoId);
  assert.equal(await page.locator('#rrCurrentRo').inputValue(),'900001','same-Workspace RO prefill must be exact');
  assert.equal(await page.locator('#rrPriorLink').inputValue(),'unknown','missing prior linkage stays explicitly unknown');
  await page.locator('#rrConcernId').fill('synthetic-brake-concern');
  await page.locator('#rrConcern').fill('Synthetic first concern on this RO');
  await page.locator('#rrCurrentTech').fill('SYN-TECH-CURRENT');
  await page.locator('#rrPreviousTech').fill('SYN-TECH-PRIOR');
  await openReviewStage(page,'rrTechStage');
  await page.locator('#rrTechVerification').selectOption('yes');
  await page.locator('#rrTechRelation').selectOption('same');
  await page.locator('#rrTechReviewer').fill('Synthetic Technician Reviewer');
  await page.locator('#rrTechDate').fill(repeatReviewDate);
  await page.locator('#rrTechFindings').fill('Synthetic technician-verified finding');
  await page.locator('#rrTechCause').fill('Synthetic technician opinion');
  await page.locator('#rrTechAction').fill('Synthetic repair action');
  await page.locator('#repeatRepairSaveDraft').click();
  await page.waitForFunction(()=>document.querySelector('#repeatRepairFeedback')?.textContent.startsWith('Draft saved'));
  const firstRepeatCase=(await page.evaluate(()=>globalThis.__moondogDaily.repeatRepairDrafts()))
   .find(record=>record.intake.concernDiscriminator==='synthetic-brake-concern');
  assert.ok(firstRepeatCase,'local intake draft is saved');
  await page.getByRole('button',{name:'New case',exact:true}).click();
  await page.locator('#repeatRepairOpenRo').selectOption(repeatRoId);
  await page.locator('#rrConcernId').fill('synthetic-noise-concern');
  await page.locator('#rrConcern').fill('Synthetic second, distinct concern on the same RO');
  await page.locator('#repeatRepairSaveDraft').click();
  await page.waitForFunction(()=>document.querySelector('#repeatRepairFeedback')?.textContent.startsWith('Draft saved'));
  let repeatCases=await page.evaluate(()=>globalThis.__moondogDaily.repeatRepairDrafts());
  assert.equal(repeatCases.filter(record=>record.intake.currentRo==='900001').length,2,
   'distinct concerns on one RO remain separate cases');
  const secondRepeatCase=repeatCases.find(record=>record.intake.concernDiscriminator==='synthetic-noise-concern');
  assert.ok(secondRepeatCase&&secondRepeatCase.caseId!==firstRepeatCase.caseId);
  await page.locator('#repeatRepairExisting').selectOption(firstRepeatCase.caseId);
  await page.locator('#rrConcern').fill('Synthetic first concern, edited without duplicating its case');
  await page.locator('#repeatRepairSaveDraft').click();
  await page.waitForFunction(()=>document.querySelector('#repeatRepairFeedback')?.textContent.startsWith('Draft saved'));
  repeatCases=await page.evaluate(()=>globalThis.__moondogDaily.repeatRepairDrafts());
  assert.equal(repeatCases.length,2,'saving the same RO and concern again updates one case');
  await page.locator('#repeatRepairExisting').selectOption(firstRepeatCase.caseId);
  await openReviewStage(page,'rrManagerStage');
  await page.locator('#rrClassification').selectOption('confirmed-repeat');
  await page.locator('#rrCause').selectOption('parts-process');
  await page.locator('#rrManagerReviewer').fill('Synthetic Manager');
  await page.locator('#rrManagerDate').fill(repeatReviewDate);
  await page.locator('#rrRootCause').fill('Synthetic manager-verified process finding');
  await page.locator('#rrCorrectiveAction').fill('Synthetic parts workflow correction');
  await page.locator('#rrFollowUpOwner').fill('Synthetic Follow-up Owner');
  await page.locator('#rrFollowUpDue').fill(monday);
  await page.locator('#rrStatus').selectOption('awaiting-action');
  const managerReviewFormProbe=await page.evaluate(caseId=>({
   selectedCaseMatches:document.querySelector('#repeatRepairExisting')?.value===caseId,
   formValid:Boolean(document.querySelector('#repeatRepairForm')?.checkValidity()),
   invalidFields:[...document.querySelector('#repeatRepairForm').querySelectorAll(':invalid')].map(field=>field.id).filter(Boolean),
   status:document.querySelector('#rrStatus')?.value||'missing',
   classification:document.querySelector('#rrClassification')?.value||'missing',
   cause:document.querySelector('#rrCause')?.value||'missing',
   reviewerRecorded:Boolean(document.querySelector('#rrManagerReviewer')?.value),
   reviewDateRecorded:Boolean(document.querySelector('#rrManagerDate')?.value),
   managerStageOpen:Boolean(document.querySelector('#rrManagerStage')?.open)
  }),firstRepeatCase.caseId);
  console.log(JSON.stringify({repeatRepairManagerReviewForm:managerReviewFormProbe}));
  await page.evaluate(caseId=>{
   const form=document.querySelector('#repeatRepairForm');
   window.__repeatRepairSubmitEvents=0;
   window.__repeatRepairStatusEvents=[];
   window.__repeatRepairStatusAssignments=[];
   window.__repeatRepairSubmitStatus='';
   window.__repeatRepairStatusAtInstrumentation=document.querySelector('#rrStatus')?.value||'';
   window.__repeatRepairStatusAtClick='';
   window.__repeatRepairImmediateMemoryStatus='';
   window.__repeatRepairFeedbackBefore=document.querySelector('#repeatRepairFeedback')?.textContent||'';
   const status=document.querySelector('#rrStatus');
   const descriptor=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value');
   Object.defineProperty(status,'value',{configurable:true,get(){return descriptor.get.call(this);},set(next){
    const frames=(new Error().stack||'').split('\n').filter(line=>line.includes('daily-ops.js')||line.includes('app.js')).map(line=>line.trim());
    const location=frames.find(line=>line.includes('daily-ops.js'))?.match(/daily-ops\.js:(\d+):\d+/);
    window.__repeatRepairStatusAssignments.push({status:String(next),source:location?`daily-ops.js:${location[1]}`:'unknown',callers:frames.slice(0,4)});
    return descriptor.set.call(this,next);
   }});
   status?.addEventListener('input',()=>window.__repeatRepairStatusEvents.push('input:'+status.value),true);
   status?.addEventListener('change',()=>window.__repeatRepairStatusEvents.push('change:'+status.value),true);
   form?.addEventListener('reset',()=>window.__repeatRepairStatusEvents.push('reset'),true);
   form?.querySelector('button[type="submit"]')?.addEventListener('click',()=>{
    window.__repeatRepairStatusAtClick=status?.value||'';
   },true);
   form?.addEventListener('submit',()=>{
    window.__repeatRepairSubmitEvents+=1;
    window.__repeatRepairSubmitStatus=document.querySelector('#rrStatus')?.value||'';
   },true);
   form?.addEventListener('submit',()=>{
    window.__repeatRepairImmediateMemoryStatus=globalThis.__moondogDaily.repeatRepairDrafts()
     .find(record=>record.caseId===caseId)?.status||'missing';
   });
  },firstRepeatCase.caseId);
  await page.locator('#rrStatus').selectOption('awaiting-action');
  await page.locator('#repeatRepairForm button[type=submit]').click();
  await waitForRepeatReviewStatus(page,firstRepeatCase.caseId,'awaiting-action');
  await waitForRepeatReviewHistoryCount(page,4);
  const managerReviewReadback=await page.evaluate(caseId=>{
   const record=globalThis.__moondogDaily.repeatRepairDrafts().find(item=>item.caseId===caseId);
   return {status:record?.status||'missing',classification:record?.manager?.classification||'missing',
    reviewerRecorded:Boolean(record?.manager?.reviewer),reviewDateRecorded:Boolean(record?.manager?.reviewedAt),
    confirmedCount:globalThis.__moondogDaily.repeatRepairSummary().confirmedRepeatCases};
  },firstRepeatCase.caseId);
  console.log(JSON.stringify({repeatRepairManagerReviewReadback:managerReviewReadback}));
  assert.equal(managerReviewReadback.status,'awaiting-action','manager workflow stage is durably saved');
  assert.equal(managerReviewReadback.classification,'confirmed-repeat','manager classification is durably saved');
  assert.equal(managerReviewReadback.reviewerRecorded,true,'manager reviewer attribution is durable');
  assert.equal(managerReviewReadback.reviewDateRecorded,true,'manager review date attribution is durable');
  assert.equal(managerReviewReadback.confirmedCount,1,'confirmed case appears in the store-scoped manager summary');
  await page.waitForFunction(()=>document.querySelectorAll('#repeatRepairSummary .repeat-review-metric')[1]?.querySelector('strong')?.textContent==='1');
  const processGroup=page.locator('#repeatRepairConfirmedGroups .repeat-review-group-period').nth(0)
   .getByRole('button',{name:/Prior technician: SYN-TECH-PRIOR · Manager cause: Parts process · 1 case/});
  await processGroup.click();
  await page.waitForFunction(()=>document.querySelectorAll('#repeatRepairCases .repeat-review-case').length===1);
  const filteredProcessCase=await page.locator('#repeatRepairCases').innerText();
  assert.match(filteredProcessCase,/Synthetic manager-verified process finding/,
   'selecting the prior-tech/manager-cause count opens the matching case findings');
  assert.match(await page.locator('#repeatRepairGroupFilter').innerText(),/manager-confirmed repeat case/);
  await page.getByRole('button',{name:'Show all cases',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('#repeatRepairCases .repeat-review-case').length===2);
  await page.locator('#repeatRepairExisting').selectOption(secondRepeatCase.caseId);
  await openReviewStage(page,'rrManagerStage');
  await page.locator('#rrCurrentTech').fill('SYN-TECH-UNRELATED');
  await page.locator('#rrClassification').selectOption('unrelated');
  await page.locator('#rrCause').selectOption('unknown');
  await page.locator('#rrManagerReviewer').fill('Synthetic Manager');
  await page.locator('#rrManagerDate').fill(repeatReviewDate);
  await page.locator('#rrClosedDate').fill(repeatReviewDate);
  await page.locator('#rrStatus').selectOption('closed');
  await page.locator('#repeatRepairForm button[type=submit]').click();
  await waitForRepeatReviewStatus(page,secondRepeatCase.caseId,'closed');
  await waitForRepeatReviewHistoryCount(page,5);
  await page.waitForFunction(()=>[...document.querySelectorAll('#repeatRepairSummary li')].some(item=>item.textContent==='Unknown / pending: 1'));
  const repeatSummary=await page.locator('#repeatRepairSummary').innerText();
  assert.match(repeatSummary,/Confirmed repeat cases\s+1/);
  assert.match(repeatSummary,/Cases · last 30 intake days\s+2/);
  assert.match(repeatSummary,/Cases · last 90 intake days\s+2/);
  const repeatReadback=await page.evaluate(async()=>navigator.locks.request('moondog-workspace-write-v1',{mode:'shared'},async()=>{
   const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
   let d=await navigator.storage.getDirectory();for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data'])d=await d.getDirectoryHandle(n);
   const state=JSON.parse(await(await(await d.getFileHandle('current-state.json')).getFile()).text());
   return state.repeatRepairReviews;
  }));
  const repeatReviewLog=await page.evaluate(async()=>{
   const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
   let d=await navigator.storage.getDirectory();for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data','history'])d=await d.getDirectoryHandle(n);
   const events=[];for await(const [name,handle] of d.entries())if(name.endsWith('.json')){
    const event=JSON.parse(await(await handle.getFile()).text());if(event.type==='repeat-repair-review')events.push(event);
   }
   return events;
  });
  assert.equal(repeatReadback.cases.length,2,'both case drafts read back from durable Workspace state');
  assert.equal(repeatReviewLog.length,5,'every save adds a local activity-log entry');
  assert.ok(repeatReviewLog.every(event=>event.details?.caseId&&event.details?.workflowStatus),
   'activity log stores only the local case id and workflow stage');
  assert.doesNotMatch(JSON.stringify(repeatReviewLog),/900001|SYN-TECH|Synthetic Customer|SYN-ADV/,
   'repeat-review history never copies RO, technician, customer, or advisor data');
  const persistedProcess=repeatReadback.cases.find(record=>record.caseId===firstRepeatCase.caseId);
  const persistedUnrelated=repeatReadback.cases.find(record=>record.caseId===secondRepeatCase.caseId);
  assert.equal(persistedProcess.manager.classification,'confirmed-repeat');
  assert.equal(persistedProcess.manager.cause,'parts-process');
  assert.equal(persistedProcess.intake.currentTechnicianCode,'SYN-TECH-CURRENT');
  assert.equal(persistedProcess.intake.previousTechnicianCode,'SYN-TECH-PRIOR');
  assert.equal(persistedProcess.technician.reviewer,'Synthetic Technician Reviewer');
  assert.equal(persistedProcess.technician.probableCause,'Synthetic technician opinion');
  assert.equal(persistedProcess.manager.rootCauseFinding,'Synthetic manager-verified process finding');
  assert.equal(persistedUnrelated.manager.classification,'unrelated');
  assert.equal(persistedUnrelated.intake.priorLinkStatus,'unknown');
  assert.equal(persistedUnrelated.intake.previousTechnicianCode,'');
  assert.ok(persistedProcess.manager.reviewer&&persistedProcess.manager.reviewedAt);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,
   'Repeat Repair fits the portrait Worklist viewport');
  await page.setViewportSize({width:1280,height:900});
  console.log(JSON.stringify({repeatRepairReview:{sameRoDistinctConcerns:true,duplicateCaseUpdated:true,
   sameStorePrefill:true,unknownPriorLinkPreserved:true,unrelatedReturnVisible:true,processRepeatAttributed:true,
   currentAndPriorTechnicianSeparated:true,managerAttribution:true,workspaceReadback:true,portraitNoOverflow:true}}));
  await page.getByRole('button',{name:'Home',exact:true}).click();
  const prep=page.locator('.tomorrow-prep'),serviceDate=prep.locator('input[type=date]');
  await prep.waitFor({state:'visible'});
  assert.match(await prep.locator('.tomorrow-prep-heading').innerText(),/Manager only/i);
  const nextDate=new Date(monday+'T12:00:00Z');nextDate.setUTCDate(nextDate.getUTCDate()+1);
  const noPackDate=tomorrowPrepExpectedDate=nextDate.toISOString().slice(0,10);
  await serviceDate.fill(monday);
  await page.waitForFunction(date=>{const input=document.querySelector('.tomorrow-prep-date input');return input?.value===date&&!input.disabled;},monday);
  assert.match(await prep.locator('.tomorrow-prep-hint').innerText(),/No verified local Arrivals rows are saved for this service date.*verified report date.*visit types are not inferred/,
   'an empty service-date bucket explains that Arrivals remain report-dated and keeps manual confirmation available');
  assert.equal(await prep.getByRole('button',{name:'Reuse local appointments for this date'}).isVisible(),false,
   'Tomorrow Prep does not offer reuse without rows in the selected service-date bucket');
  await page.getByRole('button',{name:'Advisor Meeting',exact:true}).click();
  await page.getByRole('button',{name:'Home',exact:true}).click();
  await page.waitForFunction(date=>document.querySelector('.tomorrow-prep-date input')?.value===date,monday);
  const missingBatchDate=new Date(monday+'T12:00:00Z');missingBatchDate.setUTCDate(missingBatchDate.getUTCDate()-1);
  const missingBatchDateKey=missingBatchDate.toISOString().slice(0,10);
  await serviceDate.fill(missingBatchDateKey);
  await page.waitForFunction(date=>document.querySelector('.tomorrow-prep-date input')?.value===date&&!document.querySelector('.tomorrow-prep-date input')?.disabled,missingBatchDateKey);
  assert.match(await prep.locator('.tomorrow-prep-pattern-coverage').innerText(),/Selected dates without a confirmed batch: 1/,
   'a date without a confirmed batch is shown separately and is not assigned to an advisor');
  await serviceDate.fill(monday);
  await page.waitForFunction(date=>document.querySelector('.tomorrow-prep-date input')?.value===date&&!document.querySelector('.tomorrow-prep-date input')?.disabled,monday);
  await page.evaluate(date=>{
   const model=window.__moondogDaily?.model;if(!model)throw Error('Synthetic daily model is unavailable.');
   model.appointments ||= {days:{}};model.appointments.days ||= {};
   model.appointments.days[date]={appointments:[
    {id:'synthetic-src-1',time:'8:15 AM',advisorCode:'101',customerNumber:'SYN-001',guest:'Synthetic One'},
    {id:'synthetic-src-2',time:'09:00 AM',advisorCode:'101',customerNumber:'SYN-002',guest:'Synthetic Two'},
    {id:'synthetic-src-3',time:'09:00 AM',advisorCode:'101',customerNumber:'SYN-003',guest:'Synthetic Three'},
    {id:'synthetic-src-4',time:'09:00 AM',advisorCode:'102',customerNumber:'SYN-003',guest:'Synthetic Three'},
    {id:'synthetic-src-5',time:'09:00 AM',advisorCode:'102',customerNumber:'SYN-003',guest:'Synthetic Three'},
    {id:'synthetic-src-6',time:'invalid',advisorCode:'101',customerNumber:'SYN-005',guest:'Synthetic Five'}
   ]};
  },monday);
  await prep.getByRole('button',{name:'Reuse local appointments for this date'}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.tomorrow-prep-row').length===2);
  assert.match(await prep.locator('.tomorrow-prep-status').innerText(),/2 local appointments; 4 omitted/,
   'local reuse excludes a duplicate, reassigned slot, and invalid row without exposing source identifiers');
  const appointment=prep.locator('.tomorrow-prep-row').first();
  assert.equal(await appointment.locator('input[type=time]').inputValue(),'08:15');
  await appointment.locator('select').selectOption('101');
  const secondAppointment=prep.locator('.tomorrow-prep-row').nth(1);
  assert.equal(await secondAppointment.locator('input[type=time]').inputValue(),'09:00');
  await secondAppointment.locator('select').selectOption('101');
  await prep.locator('.tomorrow-prep-confirm input').check();
  await prep.getByRole('button',{name:'Save issued batch',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.tomorrow-prep-status')?.textContent.includes('0/2 appointments reviewed'));
  const menuPattern=prep.locator('.tomorrow-prep-pattern-card[data-reason="menu"]');
  assert.match(await prep.locator('.tomorrow-prep-pattern-coverage').innerText(),/Reviewed outcomes: 0 · Unreviewed appointments: 2 \(unscored\)/,
   'unreviewed appointments remain explicitly unscored and outside the denominator');
  assert.match(await menuPattern.locator('.tomorrow-prep-pattern-team').innerText(),/Not scored · 0 reviewed outcomes/);
  assert.match(await menuPattern.locator('li[data-advisor-code="101"]').innerText(),/Not scored · 0 reviewed; 2 unreviewed/);
  assert.match(await prep.locator('.tomorrow-prep-row').first().locator('.tomorrow-prep-local-id').innerText(),/^appt_[0-9a-f-]{36}$/i,
   'issued appointments receive stable local IDs without customer identifiers');
  const readPrepEvents=async()=>page.evaluate(async()=>{
   const pointer=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
   let folder=await navigator.storage.getDirectory();
   for(const part of ['MoonDog-PWA-v1','stores',pointer.storeId,'System Files','Workspace','data','history'])folder=await folder.getDirectoryHandle(part);
   const events=[];for await(const [name,handle] of folder.entries())if(name.startsWith('daily-')&&name.endsWith('.json')){
    const event=JSON.parse(await(await handle.getFile()).text());if(event.details?.taskType==='tomorrow-prep')events.push(event);
   }
   return events.map(event=>({action:event.details.action,serviceDate:event.details.serviceDate,
   appointments:event.details.appointments?.map(item=>({id:item.id,time:item.time,advisorCode:item.advisorCode})),
   appointmentId:event.details.appointmentId,status:event.details.status,reasons:event.details.reasons}));
  });
  let prepEvents=await readPrepEvents();
  assert.ok(prepEvents.some(event=>event.action==='service-date-selected'&&event.serviceDate===monday));
  assert.ok(prepEvents.some(event=>event.action==='morning-batch-confirmed'&&event.appointments?.length===2&&
   event.appointments[0].advisorCode==='101'),'the manually confirmed batch is Workspace history, independent of report aggregates');
  await importRo(2);
  prepEvents=await readPrepEvents();
  assert.ok(prepEvents.some(event=>event.action==='morning-batch-confirmed'&&event.serviceDate===monday),
   'Open RO report refresh does not replace Tomorrow Prep history');
  await page.getByRole('button',{name:'Home',exact:true}).click();
  await prep.waitFor({state:'visible'});
  const outcomeCards=prep.locator('.tomorrow-prep-outcome');
  assert.equal(await outcomeCards.count(),2,'every morning-issued appointment has its own end-of-day outcome');
  await outcomeCards.nth(0).getByRole('button',{name:'Save appointment incomplete',exact:true}).click();
  assert.match(await prep.locator('.tomorrow-prep-status').innerText(),/^Not saved:/,
   'an invalid incomplete outcome is not shown as saved');
  assert.match(await outcomeCards.nth(0).locator('.tomorrow-prep-outcome-status').innerText(),/Not reviewed · unscored/,
   'a failed validation leaves that appointment unscored');
  await outcomeCards.nth(0).locator('input[type=checkbox][value=menu]').check();
  await outcomeCards.nth(0).getByRole('button',{name:'Save appointment incomplete',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.tomorrow-prep-outcome-status')[0]?.textContent==='Outcome: Incomplete');
  await outcomeCards.nth(1).getByRole('button',{name:'Complete appointment',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.tomorrow-prep-outcome-status')[1]?.textContent==='Outcome: Complete');
  assert.match(await prep.locator('.tomorrow-prep-status').innerText(),/2\/2 appointments reviewed · 1 incomplete/);
  assert.match(await prep.locator('.tomorrow-prep-pattern-coverage').innerText(),/Reviewed outcomes: 2 · Unreviewed appointments: 0/);
  assert.match(await menuPattern.locator('.tomorrow-prep-pattern-team').innerText(),/1 miss \/ 2 reviewed outcomes · Sample limited · not classified/);
  assert.match(await menuPattern.locator('li[data-advisor-code="101"]').innerText(),/1 miss \/ 2 reviewed · Sample limited · not classified/);
  assert.equal(await outcomeCards.nth(0).getByRole('button',{name:'Complete appointment',exact:true}).isDisabled(),true,
   'a recorded appointment outcome cannot be scored a second time');
  await serviceDate.fill(noPackDate);
  await page.waitForFunction(date=>{const input=document.querySelector('.tomorrow-prep-date input');const noPack=[...document.querySelectorAll('.tomorrow-prep button')].find(button=>button.textContent.includes('No pack prepared'));return input?.value===date&&!input.disabled&&noPack&&!noPack.disabled;},noPackDate);
  await prep.getByRole('button',{name:/No pack prepared/}).click();
  await page.waitForFunction(()=>document.querySelector('.tomorrow-prep-status')?.textContent.includes('No pack prepared · one miss'));
  assert.equal(await prep.getByRole('button',{name:/No pack prepared/}).isDisabled(),true,
   'No pack prepared records one miss only once');
  assert.match(await prep.locator('.tomorrow-prep-pattern-coverage').innerText(),/No pack prepared: 1 date/);
  assert.match(await prep.locator('.tomorrow-prep-pattern-coverage').innerText(),/Selected dates without a confirmed batch: 1/,
   'date-level missing batch remains separate from the no-pack event and advisor outcomes');
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,
   'Tomorrow Prep fits a portrait viewport without horizontal scrolling');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#folderWatchStatus')?.textContent.startsWith('REPORT INBOX WATCHING'));
  await page.getByRole('button',{name:'Repeat Repair Review',exact:true}).click();
  await page.locator('#view-repeat-repair.active').waitFor({state:'visible'});
  await page.waitForFunction(()=>globalThis.__moondogDaily?.repeatRepairDrafts()?.length===2);
  const repeatRestartReadback=await page.evaluate(()=>globalThis.__moondogDaily.repeatRepairDrafts().map(record=>({
   classification:record.manager.classification,cause:record.manager.cause
  })));
  assert.ok(repeatRestartReadback.some(record=>record.classification==='confirmed-repeat'&&record.cause==='parts-process'),
   'confirmed process classification and cause survive a fresh browser runtime');
  assert.ok(repeatRestartReadback.some(record=>record.classification==='unrelated'&&record.cause==='unknown'),
   'unrelated return with unknown cause remains explicit after restart');
  assert.match(await page.locator('#repeatRepairSummary').innerText(),/Confirmed repeat cases\s+1/,
   'manager repeat-review cases reload from the same durable Workspace after browser restart');
  await page.getByRole('button',{name:'Home',exact:true}).click();
  assert.equal(await prep.locator('input[type=date]').inputValue(),noPackDate,'explicit service date survives a page refresh');
  assert.match(await prep.locator('.tomorrow-prep-exceptions').innerText(),/one miss/);
  assert.match(await prep.locator('.tomorrow-prep-pattern-coverage').innerText(),/No pack prepared: 1 date/,
   'Workspace readback retains the separate date-level no-pack count');
  assert.match(await prep.locator('.tomorrow-prep-pattern-coverage').innerText(),/Selected dates without a confirmed batch: 1/,
   'Workspace readback retains the unassigned date-level missing batch');
  console.log(JSON.stringify({tomorrowPrep:{explicitDatePersists:true,issuedBatchReadback:true,eodReasons:true,
   noPackSingleMiss:true,reportImportPreservesHistory:true,portraitNoHorizontalScroll:true}}));
  }else console.log(JSON.stringify({weekendWorklistCoverageDeferred:true,reason:'installed Stable predates this feature; Beta update proof follows'}));
  page.off('dialog',review);
  await assertPublishedViews(page);
 }
 if(process.env.PWA_SAPR==='1')await waitForDurableMeetingBaseline(page);
 if(fullJourney){
  const preserved=await settledSnapshot(page);
  const otherTab=await context.newPage();await otherTab.goto(appUrl);
  await otherTab.waitForFunction(()=>document.body.innerText.includes('Another MoonDog tab is already using this browser store.'));
  assert.equal(await otherTab.locator('#folderWatchStatus').innerText().then(value=>value.startsWith('REPORT INBOX WATCHING')),false,
   'A second tab must not acquire write authority');
  assert.deepEqual(await snapshot(page),preserved,'Refused second-tab connection must preserve every Workspace byte');
  await otherTab.close();
  console.log(JSON.stringify({multiTabRefused:true,workspaceUnchanged:true}));
 }
 before=await settledSnapshot(page);
 if(process.env.PWA_SAPR==='1'){
  const operational=await readOperational(page);assertOperational(operational);
  expectedRestartRoCount=operational.recordCount;expectedRestartCoverageCount=operational.coverageCount;
 }
 await context.close();context=null; // Actual Chromium process termination, same disk profile.
 context=await launch();await context.setOffline(true);
 const restartControl=await context.newPage();
 const restartedBrowser=await context.newCDPSession(restartControl);
 await restartedBrowser.send('PWA.getOsAppState',{manifestId:nativeManifestId});
 const reopened=context.waitForEvent('page');
 await restartedBrowser.send('PWA.launch',{manifestId:nativeManifestId});
 page=await reopened;await restartControl.close();
 await page.waitForURL(u=>u.href===nativeStartUrl||u.href.startsWith(new URL('store/',url).href),{timeout:60000});
 if(fullJourney){
  await page.waitForURL(/\/store\/.*\/index\.html$/,{timeout:30000});
 }else{
  await page.locator('#openApp').waitFor({state:'visible',timeout:30000});
  const response=await page.goto(appUrl);assert.equal(response.status(),200);
 }

 assert.match(await page.title(),/dashboard|MoonDog|service/i);
 assert.equal(await page.evaluate(()=>matchMedia('(display-mode: standalone)').matches),true,'Restarted offline app must remain installed and standalone');
 // Ensure real application HTML, not setup or worker failure page.
 if(!fullJourney)await page.locator('#connectButton').click();
 await page.waitForFunction(()=>!document.body.innerText.includes('Connect Service Operations Dashboard to begin')).catch(async error=>{console.error('CONNECT FAILURE',await page.locator('body').innerText());throw error;});
 await page.waitForFunction(()=>document.querySelector('#folderWatchStatus')?.textContent.startsWith('REPORT INBOX WATCHING'));
 await settledSnapshot(page);
 assertLifecyclePreservation(before,await snapshot(page),'Offline process restart');
 assert.match(await page.locator('body').innerText(),/Guided Setup|Home|Advisor/i);
 if(process.env.PWA_SAPR==='1'){
  await page.locator('nav[aria-label="Main navigation"] [data-view="open-ro"]').click();
  await page.locator('#clearFilters').click();
  const expectedRows=expectedRestartRoCount??7,expectedCoverage=expectedRestartCoverageCount??expectedRows;
  await page.waitForFunction(count=>document.querySelectorAll('#roTable tr[data-id]').length===count,expectedRows,{timeout:30000});
  assert.equal(await page.locator('#roTable tr[data-id]').count(),expectedRows,'all rows from the final verified source return after app process restart');
  assert.equal(await page.locator('#roTable').getByText('Needs coverage',{exact:true}).count(),expectedCoverage,
   'all durable coverage labels return after app process restart');
  await page.getByRole('button',{name:'Home',exact:true}).click();
  if(tomorrowPrepExpectedDate){
   assert.equal(await page.locator('.tomorrow-prep-date input').inputValue(),tomorrowPrepExpectedDate,
    'explicit Tomorrow Prep date survives Chromium process restart');
   assert.match(await page.locator('.tomorrow-prep-exceptions').innerText(),/one miss/,
    'No pack prepared outcome survives Chromium process restart');
  }
  await page.getByRole('button',{name:'Advisor Performance',exact:true}).click();
  await page.waitForFunction(({gross,pace})=>{
   const view=document.querySelector('#view-performance.active');
   const match=view?.innerText.match(/Month pace:\s*\$([\d,]+(?:\.\d+)?)/);
   const displayed=match?Number(match[1].replaceAll(',','')):NaN;
   return !!view&&view.innerText.includes('Current MTD: $'+gross)&&
    Number.isFinite(displayed)&&Math.abs(displayed-pace)<0.01;
  },{gross:STORE_GROSS.toLocaleString('en-US'),pace:STORE_PACE},{timeout:15000});
  assert.ok((await page.locator('#view-performance').innerText()).includes('Current MTD: $'+STORE_GROSS.toLocaleString('en-US')));
  assert.ok(matchesMonthPace(await page.locator('#view-performance').innerText(),STORE_PACE));
  await settledSnapshot(page);assertOperational(await readOperational(page));
  await assertPublishedViews(page);
  console.log(JSON.stringify({saprRestart:true,cpGross:STORE_GROSS,monthPace:STORE_PACE,guidedSetup:true}));
 }

 if(process.env.PWA_RECOVERY==='1'){
  await settledSnapshot(page);
  await context.setOffline(false);await page.goto(management);await page.locator('#consent').check();
  if(advancedRecovery){
   // Finish the online startup handshake before evicting anything. Otherwise
   // that same startup may legitimately begin its repair before we go offline.
   await page.locator('#openApp').waitFor({state:'visible',timeout:60000});
   const proof=await shellProof(page),preserved=await snapshot(page);
   assert.equal(proof.complete,true,'Current published shell must prove every public cache entry');
   assert.match(proof.cache,/shell-v(?:1[6-9]|[2-9][0-9])$/);
   const deleted=await page.evaluate(async cache=>{
    return(await caches.open(cache)).delete(new URL('modules/verified_beta_transport.mjs',location.href).href);
   },proof.cache);
   assert.equal(deleted,true,'Evict an actual required public module');
   assert.equal((await shellProof(page)).complete,false,'An evicted shell must lose readiness');
   await context.setOffline(true);await page.reload();
   assert.equal(await page.evaluate(()=>navigator.onLine),false,'Browser must report offline during incomplete-shell refusal');
   console.log(JSON.stringify({offlineEvictionReload:await shellProof(page)}));
   await page.waitForFunction(()=>/could not prepare its offline files/i.test(document.querySelector('#result').textContent),null,{timeout:45000});
   assert.equal(await page.locator('#openApp').isHidden(),true,'Incomplete offline shell must not claim app readiness');
   assert.deepEqual(await snapshot(page),preserved,'Offline cache loss must preserve every Workspace byte');
   await context.setOffline(false);await page.reload();
   await page.locator('#openApp').waitFor({state:'visible',timeout:60000});
   const rebuilt=await shellProof(page);assert.equal(rebuilt.complete,true);
   const urls=await page.evaluate(async name=>(await(await caches.open(name)).keys()).map(r=>r.url),rebuilt.cache);
   assert.ok(urls.every(value=>!value.includes('/store/')&&!value.includes('/Workspace/')&&!/\.(?:xlsx|csv|pdf|json)(?:\?|$)/i.test(value)),
    'Only public code may be rebuilt into the offline cache');
   assert.deepEqual(await snapshot(page),preserved,'Online public-shell repair must preserve all private bytes');
   await page.locator('#consent').check();
   console.log(JSON.stringify({offlineCacheEvictionRefused:true,onlineShellRebuilt:true,workspaceByteExact:true,cache:rebuilt.cache}));
  }
  await page.locator('#prepareBackup').click();await page.locator('#saveBackup').waitFor({state:'visible'});
  const receipt=await page.locator('#backupReceipt').inputValue();
  const receiptPath=join(external,'external-receipt.txt'),backupPath=join(external,'external-backup.json');
  await writeFile(receiptPath,receipt);
  const downloadEvent=page.waitForEvent('download');await page.locator('#saveBackup').click();
  await(await downloadEvent).saveAs(backupPath);
  const backup=JSON.parse(await readFile(backupPath,'utf8'));
  const expectedFiles=backup.files.map(f=>[f.path,f.sha256]).sort();
  assert.ok(expectedFiles.length>1,'Recovery must preserve initialized Workspace files');
  const cdp=await context.newCDPSession(page);
  if(advancedRecovery){
   const preserved=await snapshot(page),href=await page.locator('#openApp').getAttribute('href');
   await page.locator('#backupFile').evaluate(el=>{el.closest('details').open=true;});
   await page.locator('#backupFile').setInputFiles(backupPath);await page.locator('#restoreReceipt').fill(receipt);
   await cdp.send('Storage.overrideQuotaForOrigin',{origin:new URL(url).origin,quotaSize:1});
   try{
    // Edge may expose a privacy-padded web estimate. Validate the actual
    // override through the browser quota authority, then retain real writes.
    const authority=await cdp.send('Storage.getUsageAndQuota',{origin:new URL(url).origin});
    assert.equal(authority.overrideActive,true,'Browser quota override must actually be active');
    assert.equal(authority.quota,1,'Browser quota authority must enforce the one-byte override');
    const limited=await page.evaluate(()=>navigator.storage.estimate());
    console.log(JSON.stringify({quotaFaultApplied:true,quota:authority.quota,usage:authority.usage,webEstimateQuota:limited.quota}));
    await page.locator('#restoreBackup').click();
    await page.waitForFunction(()=>/(?:Preview|Installation) was not completed/i.test(document.querySelector('#result').textContent),null,{timeout:120000});
    assert.match(await page.locator('#result').innerText(),/quota|storage|space/i,'Quota refusal must be explicit');
    assert.equal(await page.locator('#openApp').getAttribute('href'),href,'Failed recovery must keep the working software pointer');
    assert.deepEqual(await snapshot(page),preserved,'Real browser quota refusal must preserve every original Workspace byte');
   }finally{await cdp.send('Storage.overrideQuotaForOrigin',{origin:new URL(url).origin});}
   console.log(JSON.stringify({browserQuotaRefused:true,originalWorkspaceByteExact:true,workingPointerPreserved:true}));
  }
  await cdp.send('Storage.clearDataForOrigin',{origin:new URL(url).origin,storageTypes:'all'});
  await page.close();page=await context.newPage();await page.goto(management);
  assert.equal(await page.evaluate(()=>localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1')),null);
  assert.equal(await page.evaluate(async()=>{const root=await navigator.storage.getDirectory();let n=0;for await(const _ of root.entries())n++;return n;}),0);
  assert.equal(await page.locator('#openApp').isHidden(),true);
  if(advancedRecovery){
   // A previously installed PWA may already have durable storage. Prove
   // denial in a new profile before installing any native PWA there.
   await context.close();context=null;
   profile=await mkdtemp(join(tmpdir(),'moondog-synthetic-recovered-profile-'));profiles.push(profile);
   context=await launch();page=await context.newPage();
   await(await context.newCDPSession(page)).send('Browser.setPermission',{
    permission:{name:'persistent-storage'},setting:'denied',origin:new URL(url).origin});
   await page.goto(management);
   assert.equal(await page.evaluate(()=>localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1')),null);
   assert.equal(await page.evaluate(async()=>{const root=await navigator.storage.getDirectory();let n=0;for await(const _ of root.entries())n++;return n;}),0);
   assert.equal(await page.evaluate(async()=>(await navigator.permissions.query({name:'persistent-storage'})).state),'denied');
   assert.deepEqual(await page.evaluate(async()=>({granted:await navigator.storage.persist(),persistent:await navigator.storage.persisted()})),
    {granted:false,persistent:false},'Denied durable-storage permission must not be represented as a permanent backup');
   console.log(JSON.stringify({persistentStorageDenied:true,externalBackupRequired:true,freshRecoveryProfile:true,originalOriginCompletelyErased:true}));
  }
  await page.locator('#consent').check();await page.locator('#backupFile').evaluate(el=>{el.closest('details').open=true;});
  // Missing external file must refuse before creating any replacement store.
  await page.locator('#restoreReceipt').fill(receipt);await page.locator('#restoreBackup').click();
  await page.waitForFunction(()=>document.querySelector('#backupStatus').textContent.includes('provide the backup file'));
  await page.locator('#backupFile').setInputFiles(backupPath);
  const wrongReceipt=receipt.slice(0,-1)+(receipt.endsWith('0')?'1':'0');
  await page.locator('#restoreReceipt').fill(wrongReceipt);await page.locator('#restoreBackup').click();
  await page.waitForFunction(()=>document.querySelector('#backupStatus').textContent.includes('does not match'));
  await page.locator('#restoreReceipt').fill('00000000-0000-4000-8000-000000000000:'+receipt.split(':')[1]);
  await page.locator('#restoreBackup').click();
  await page.waitForFunction(()=>document.querySelector('#backupStatus').textContent.includes('does not match'));
  assert.equal(await page.locator('#openApp').isHidden(),true);
  const tampered=structuredClone(backup);tampered.files[0].sha256='0'.repeat(64);
  const tamperedPath=join(external,'tampered-backup.json');await writeFile(tamperedPath,JSON.stringify(tampered));
  await page.locator('#backupFile').setInputFiles(tamperedPath);
  await page.locator('#restoreReceipt').fill(receipt);await page.locator('#restoreBackup').click();
  await page.waitForFunction(()=>/(?:Preview|Installation) was not completed/.test(document.querySelector('#result').textContent));
  assert.equal(await page.locator('#openApp').isHidden(),true);
  await page.locator('#backupFile').setInputFiles(backupPath);
  await page.locator('#restoreReceipt').fill(await readFile(receiptPath,'utf8'));
  await page.locator('#restoreBackup').click();await page.locator('#openApp').waitFor({state:'visible',timeout:120000});
  let restored=await snapshot(page);
  assert.notEqual(restored.pointer.storeId,before.pointer.storeId,'Recovery uses a fresh isolated identity');
  assert.deepEqual(restored.files,expectedFiles,'All externally backed-up Workspace bytes must restore');
  if(advancedRecovery){
   await page.waitForFunction(()=>document.querySelector('#result').textContent.includes('Keep an external backup; clearing Edge site data removes this copy.'));
   assert.doesNotMatch(await page.locator('#result').innerText(),/persistence is enabled/i,'Denied persistence must never be presented as enabled');
   assert.equal(await page.evaluate(()=>navigator.storage.persisted()),false,'Recovered Workspace must still report denied durability');
   await(await context.newCDPSession(page)).send('Browser.resetPermissions');
   assert.match(backup.workspaceId,/^[0-9a-f-]{36}$/);
   assert.equal(restored.pointer.workspaceId,backup.workspaceId,'Logical Workspace identity must survive complete origin loss');
   const firstPhysicalId=restored.pointer.storeId;
   await page.locator('#backupFile').setInputFiles(backupPath);await page.locator('#restoreReceipt').fill(receipt);
   await page.locator('#restoreBackup').click();
   await page.waitForFunction(id=>JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1')).storeId!==id,firstPhysicalId,{timeout:120000});
   restored=await snapshot(page);
   assert.equal(restored.pointer.workspaceId,backup.workspaceId,'An older matching receipt must still identify the same recovered Workspace');
   assert.deepEqual(restored.files,expectedFiles,'Repeated verified recovery must preserve every imported/manual byte');
   console.log(JSON.stringify({logicalWorkspaceIdentityPreserved:true,matchingOriginalReceiptReusable:true,freshPhysicalIdentity:true}));
  }
  if(advancedRecovery){
   const native=await context.newCDPSession(page);
   const manifest=await native.send('Page.getAppManifest');
   assert.deepEqual(manifest.errors,[]);
   const value=JSON.parse(manifest.data),start=new URL(value.start_url,manifest.url);
   assert.equal(new URL(value.id,start.origin+'/').href,nativeManifestId,'Fresh-profile PWA must retain canonical installed app identity');
   await native.send('PWA.install',{manifestId:nativeManifestId});
   await native.send('PWA.getOsAppState',{manifestId:nativeManifestId});
   await native.send('PWA.changeAppUserSettings',{manifestId:nativeManifestId,displayMode:'standalone'});
  }
  const restoredApp=new URL(await page.locator('#openApp').getAttribute('href'),url).href;
  await page.goto(restoredApp);if(!fullJourney)await page.locator('#connectButton').click();
  await page.waitForFunction(()=>!document.body.innerText.includes('Connect Service Operations Dashboard to begin')).catch(async error=>{console.error('CONNECT FAILURE',await page.locator('body').innerText());throw error;});
 await page.waitForFunction(()=>document.querySelector('#folderWatchStatus')?.textContent.startsWith('REPORT INBOX WATCHING'));
 await settledSnapshot(page);
  if(process.env.PWA_SAPR==='1'){
   assertOperational(await readOperational(page));
   await page.getByRole('button',{name:'Advisor Performance',exact:true}).click();
   await page.waitForFunction(({gross,pace})=>{
    const view=document.querySelector('#view-performance.active');
     const match=view?.innerText.match(/Month pace:\s*\$([\d,]+(?:\.\d+)?)/);
     const displayed=match?Number(match[1].replaceAll(',','')):NaN;
    return !!view&&view.innerText.includes('Current MTD: $'+gross)&&
      Number.isFinite(displayed)&&Math.abs(displayed-pace)<0.01;
    },{gross:STORE_GROSS.toLocaleString('en-US'),pace:STORE_PACE},{timeout:15000});
   assert.ok((await page.locator('#view-performance').innerText()).includes('Current MTD: $'+STORE_GROSS.toLocaleString('en-US')));
   assert.ok(matchesMonthPace(await page.locator('#view-performance').innerText(),STORE_PACE));
  }
  await assertPublishedViews(page);
  console.log(JSON.stringify({storageLossRecovery:true,externalBackup:true,separateReceipt:true,missingBackupRefused:true,tamperedReceiptRefused:true,tamperedBackupRefused:true,wrongStoreReceiptRefused:true,restoredFiles:expectedFiles.length}));
 }
 if(process.env.PWA_BETA==='1'){
  // Test public Beta update and rollback in the same isolated SYNTHETIC origin.
  await context.setOffline(false);
  const beforeBeta=await settledSnapshot(page);
  if(process.env.PWA_SAPR==='1')assertOperational(await readOperational(page));
  await page.goto(management);await page.locator('#consent').check();
  await page.locator('#checkBeta').click();
  await page.waitForFunction(()=>{
   const value=document.querySelector('#betaStatus')?.textContent||'';
   return !document.querySelector('#installBeta')?.disabled||/refused/i.test(value);
  },null,{timeout:120000});
  assert.equal(await page.locator('#installBeta').isEnabled(),true,
   'Pinned official Beta must be authenticated before update is offered.');
  if(advancedRecovery){
   // Inject only the package request the PWA transport actually makes: it pins
   // the package JSON to the main SHA already verified against site-version.json.
   // BrowserContext routing does not intercept fetches handled by a service
   // worker, so inject at the page fetch boundary instead.
   const originalHref=await page.locator('#openApp').getAttribute('href');
   const originalSelection=await browserSoftwareSelection(page);
   assert.equal(originalSelection,null,'The original Stable software must be selected before Beta fault injection.');
   const offerText=await page.locator('#betaStatus').innerText();
   const offer=offerText.match(/Verified Beta (\d+\.\d+\.\d+-beta\.\d+) available from published main ([a-f0-9]{12})/);
   assert.ok(offer,'A verified Beta offer from the expected published main must be visible before fault injection.');
   assert.equal(offer[2],sha.slice(0,12),'Beta offer must come from the exact published main SHA.');
   const packageUrl=`https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/${sha}/updates/packages/moondog-${offer[1]}.json`;
   for(const fault of ['download','checksum']){
    const expectedFailure=fault==='download'?'Untrusted Beta release response or redirect.':'Pinned Beta package SHA-256 mismatch.';
    await page.evaluate(({fault,packageUrl})=>{
     const originalFetch=globalThis.fetch;
     const probe={originalFetch,expectedPackageUrl:packageUrl,intercepted:0,interceptedUrl:null,responseStatus:null};
     globalThis.__moondogPackageFaultProbe=probe;
     globalThis.fetch=async function(input,init){
      const value=typeof input==='string'?input:input?.url||'';
      let target;try{target=new URL(value);}catch{}
      if(target?.href===packageUrl){
       probe.intercepted++;
       probe.interceptedUrl=target.href;
       const response=fault==='download'?new Response('',{status:503}):
        new Response('{}',{status:200,headers:{'content-type':'application/json'}});
       // Production transport rejects responses whose URL differs from the
       // pinned request. Preserve the fetch response URL so the checksum case
       // reaches the actual package hash verifier.
       Object.defineProperty(response,'url',{value:target.href});
       probe.responseStatus=response.status;
       return response;
      }
      return originalFetch.call(this,input,init);
     };
    },{fault,packageUrl});
    try{
     await page.locator('#installBeta').click();
     try{
      await page.waitForFunction(({expectedFailure})=>{
       const text=document.querySelector('#betaStatus')?.textContent||'';
       return text.includes('Beta installation was refused or incomplete')&&text.includes(expectedFailure);
      },{expectedFailure},{timeout:30000});
     }catch(error){
      const evidence=await page.evaluate(()=>{
       const probe=globalThis.__moondogPackageFaultProbe;
       return {intercepted:probe?.intercepted||0,interceptedUrl:probe?.interceptedUrl||null,
        responseStatus:probe?.responseStatus??null,status:document.querySelector('#betaStatus')?.innerText||''};
      });
      console.error(JSON.stringify({updateFaultFailure:fault,expectedPackageUrl:packageUrl,expectedFailure,...evidence}));
      throw error;
     }
     const evidence=await page.evaluate(()=>{
      const probe=globalThis.__moondogPackageFaultProbe;
      return {intercepted:probe?.intercepted||0,interceptedUrl:probe?.interceptedUrl||null,
       responseStatus:probe?.responseStatus??null,status:document.querySelector('#betaStatus')?.innerText||''};
     });
     console.log(JSON.stringify({updateFaultObserved:fault,expectedPackageUrl:packageUrl,...evidence}));
     assert.equal(evidence.intercepted,1,'Fault must affect exactly the pinned public package request.');
     assert.equal(evidence.interceptedUrl,packageUrl,'Fault must match the exact package authority.');
     assert.equal(evidence.responseStatus,fault==='download'?503:200,'Synthetic fault response status mismatch.');
     assert.ok(evidence.status.includes('Beta installation was refused or incomplete'));
     assert.ok(evidence.status.includes(expectedFailure),'The production refusal reason must match the injected fault.');
     assert.equal(await page.locator('#openApp').getAttribute('href'),originalHref,'Refused update must retain original software authority');
     assert.deepEqual(await browserSoftwareSelection(page),originalSelection,'Refused update must preserve the active software selector.');
     assert.deepEqual(await snapshot(page),beforeBeta,'Refused update must preserve every original Workspace byte');
    }finally{
     await page.evaluate(()=>{const probe=globalThis.__moondogPackageFaultProbe;if(probe){globalThis.fetch=probe.originalFetch;delete globalThis.__moondogPackageFaultProbe;}});
    }
   }
   console.log(JSON.stringify({failedUpdateDownloadRefused:true,corruptUpdateChecksumRefused:true,originalSoftwareSelected:true,workspaceByteExact:true}));
  }
  if(fullJourney){
   // A genuine public-module stage writes the verified package first. Model
   // an interruption before activation, then use the ordinary Install UI to
   // complete its authenticated missing-file subset without overwriting it.
   const originalHref=await page.locator('#openApp').getAttribute('href');
   const interrupted=await page.evaluate(async()=>{
    const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
    const {stageVerifiedBetaBrowserSoftware}=await import('./modules/browser_software_candidates.mjs');
    const staged=await stageVerifiedBetaBrowserSoftware({storage:navigator.storage,crypto,locks:navigator.locks,
     storeId:p.storeId,installedVersion:p.version,installedManifestHash:p.manifestHash,fetchImpl:fetch});
    let d=await navigator.storage.getDirectory();
    for(const name of ['MoonDog-PWA-v1','software-candidates-v2',p.storeId,staged.version+'-'+staged.zipHash])d=await d.getDirectoryHandle(name);
    const marker=await d.getFileHandle('STAGING-INCOMPLETE.json',{create:true});const writer=await marker.createWritable();
    await writer.write('INCOMPLETE');await writer.close();
    const assets=await d.getDirectoryHandle('System Files').then(folder=>folder.getDirectoryHandle('assets'));
    await assets.removeEntry('app.js');
    return {version:staged.version,zipHash:staged.zipHash};
   });
   assert.deepEqual(await snapshot(page),beforeBeta,'Interrupted software staging must not alter the Workspace');
   if(advancedRecovery){
    await context.close();context=null;context=await launch();page=await context.newPage();
    await page.goto(management);await page.locator('#openApp').waitFor({state:'visible',timeout:60000});
    assert.equal(await page.locator('#openApp').getAttribute('href'),originalHref,'Restart during staging must retain the verified original selection');
    assert.deepEqual(await snapshot(page),beforeBeta,'Restart during staging must preserve every Workspace byte');
    await page.evaluate(async staged=>{
     const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
     let d=await navigator.storage.getDirectory();
     for(const name of ['MoonDog-PWA-v1','software-candidates-v2',p.storeId,staged.version+'-'+staged.zipHash])d=await d.getDirectoryHandle(name);
     if(await(await(await d.getFileHandle('STAGING-INCOMPLETE.json')).getFile()).text()!=='INCOMPLETE')throw Error('Interrupted staging marker must survive real process restart');
     const assets=await d.getDirectoryHandle('System Files').then(folder=>folder.getDirectoryHandle('assets'));
     try{await assets.getFileHandle('app.js');throw Error('Interrupted runtime must remain incomplete until explicit retry');}
     catch(error){if(error.name!=='NotFoundError')throw error;}
    },interrupted);
    await page.locator('#consent').check();await page.locator('#checkBeta').click();
    await page.waitForFunction(()=>!document.querySelector('#installBeta').disabled,null,{timeout:120000});
    console.log(JSON.stringify({interruptedUpdateProcessRestart:true,incompleteCandidateRetained:true,originalSoftwareSelected:true,workspaceByteExact:true}));
   }
  }
  await page.locator('#installBeta').click();
  await page.waitForFunction(()=>{
   const value=document.querySelector('#betaStatus')?.textContent||'';
   return /selected\.|refused|incomplete/i.test(value);
  },null,{timeout:120000});
  assert.match(await page.locator('#betaStatus').innerText(),/Beta .* selected\./);
  assert.deepEqual(await snapshot(page),beforeBeta,'Software staging/selection must not change any Workspace byte');
  const betaUrl=new URL(await page.locator('#openApp').getAttribute('href'),url).href;
  assert.match(betaUrl,/\/0\.10\.18-beta\.\d+\/index\.html$/);
  assert.equal(await page.locator('#rollbackBeta').isEnabled(),true);
  await page.goto(betaUrl);if(!fullJourney)await page.locator('#connectButton').click();
  await page.waitForFunction(()=>!document.body.innerText.includes('Connect Service Operations Dashboard to begin'));
  await page.waitForFunction(()=>document.querySelector('#folderWatchStatus')?.textContent.startsWith('REPORT INBOX WATCHING'));
  assertLifecyclePreservation(beforeBeta,await settledSnapshot(page),'Beta app launch');
  if(process.env.PWA_SAPR==='1'){
   assertOperational(await readOperational(page));
   assert.equal(await page.locator('#editCoveringAdvisor').count(),1,'published Beta runtime must include the Worklist coverage editor');
   await assertPublishedViews(page);
  }
  if(advancedRecovery){
   assert.ok(saprWorkbookBytes,'Actual SAPR workbook required for scheduled intake proof');
   await settledSnapshot(page);await context.close();context=null;
   context=await launch();await context.setOffline(true);page=await context.newPage();
   await page.goto(new URL('icon.svg',url).href);
   assert.equal(await page.evaluate(async()=>
    (await navigator.locks.query()).held.some(lock=>lock.name?.startsWith('moondog-pwa-operational-'))),false,
    'Deliver queued fixture only while no application owns a Workspace');
   const scheduledName='synthetic-scheduled-sapr.xlsx';
   const signature=await page.evaluate(async({name,bytes})=>{
    const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
    let d=await navigator.storage.getDirectory();
    for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','01 - DROP REPORTS HERE'])d=await d.getDirectoryHandle(n);
    const h=await d.getFileHandle(name,{create:true}),w=await h.createWritable();await w.write(new Uint8Array(bytes));await w.close();
    const f=await h.getFile();return '01 - DROP REPORTS HERE/'+name+'|'+f.size+'|'+f.lastModified;
   },{name:scheduledName,bytes:Array.from(saprWorkbookBytes)});
   const inboxState=async target=>target.evaluate(async signature=>{
    const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
    let d=await navigator.storage.getDirectory();for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data'])d=await d.getDirectoryHandle(n);
    const ledger=JSON.parse(await(await(await d.getFileHandle('auto-import.json')).getFile()).text());return ledger.seen?.[signature]||null;
   },signature);
   assert.equal(await inboxState(page),null,'New queued source must not have been processed before shutdown');
   const queued=await snapshot(page),originalImports=(await readOperational(page)).imports;
   const relaunchBeta=async verifyClosed=>{
    await context.close();context=null;
    if(verifyClosed)await new Promise(resolve=>setTimeout(resolve,17000));
    context=await launch();await context.setOffline(true);
    const control=await context.newPage();
    // A cached inert SVG establishes the origin without executing the app.
    // Read durable state before any dashboard or scheduler is launched.
    await control.goto(new URL('icon.svg',url).href);
    if(verifyClosed){
     assert.deepEqual(await snapshot(control),queued,'Browser-closed interval must not execute imports or mutate Workspace bytes');
     assert.equal(await inboxState(control),null);
    }
    const native=await context.newCDPSession(control),opened=context.waitForEvent('page');
    await native.send('PWA.launch',{manifestId:nativeManifestId});page=await opened;await control.close();
    await page.waitForURL(betaUrl,{timeout:60000});await page.bringToFront();
    assert.equal(await page.evaluate(()=>matchMedia('(display-mode: standalone)').matches),true);
    await page.waitForFunction(()=>document.querySelector('#folderWatchStatus')?.textContent.startsWith('REPORT INBOX WATCHING'));
   };
   await relaunchBeta(true);
   await waitForAsyncCondition(page,async signature=>{
    const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
    let d=await navigator.storage.getDirectory();for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data'])d=await d.getDirectoryHandle(n);
    const value=JSON.parse(await(await(await d.getFileHandle('auto-import.json')).getFile()).text());
    return value.seen?.[signature]?.manualImportRequired===true;
   },signature,{polling:1000,timeout:60000});
   await page.waitForFunction(()=>globalThis.__moondogFolderWatch?.state?.busy===false);
   assert.equal((await readOperational(page)).imports,originalImports,'Unsigned SAPR cannot gain import authority from a watcher poll');
   assertOperational(await readOperational(page));
   await context.setOffline(false);
   await page.getByRole('button',{name:'Tools',exact:true}).click();
   await page.getByRole('button',{name:'Import or refresh data',exact:true}).click();
   let reviewedDialogs=0;
   const sourceReview=async dialog=>{
    if(dialog.type()==='confirm'&&dialog.message().startsWith('Review SAPR import: '+scheduledName+'\n')&&
       dialog.message().includes(STORE_NAME)&&dialog.message().includes('('+STORE_CODE+')')){
     reviewedDialogs++;await dialog.accept();
    }else{await dialog.dismiss();throw Error('Unexpected scheduled source review: '+dialog.message());}
   };
   page.on('dialog',sourceReview);
   try{
    await page.locator('#dailyTools input[type=file]').setInputFiles({name:scheduledName,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:saprWorkbookBytes});
    await waitForAsyncCondition(page,async signature=>{
     const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
     let d=await navigator.storage.getDirectory();for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data'])d=await d.getDirectoryHandle(n);
     const value=JSON.parse(await(await(await d.getFileHandle('auto-import.json')).getFile()).text());
     return value.seen?.[signature]?.manualImportRequired===false;
    },signature,{polling:1000,timeout:60000});
   }finally{page.off('dialog',sourceReview);}
   assert.equal(reviewedDialogs,1,'Exactly one explicit SAPR source-store confirmation must authorize this import');
   await settledSnapshot(page);
   const accepted=await inboxState(page);
   if(!accepted)console.error(JSON.stringify({missingReviewedInboxEntry:true,signature,ledger:await page.evaluate(async()=>{
    const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
    let d=await navigator.storage.getDirectory();for(const n of ['MoonDog-PWA-v1','stores',p.storeId,'System Files','Workspace','data'])d=await d.getDirectoryHandle(n);
    return JSON.parse(await(await(await d.getFileHandle('auto-import.json')).getFile()).text());
   })}));
   assert.ok(accepted,'The reviewed original Inbox source must retain its durable authority record');
   assert.equal(accepted.sourceStoreConfidence,'configured-destination-only');
   const acceptedImports=(await readOperational(page)).imports;
   assert.equal(acceptedImports,originalImports+1,'Only explicit review may create the one durable SAPR import');
   await relaunchBeta(false);
   await page.waitForTimeout(32000); // Two real 15-second scheduler intervals.
   assert.equal((await readOperational(page)).imports,acceptedImports,'Restarted polling must not replay the reviewed SAPR');
   assert.deepEqual(await inboxState(page),accepted,'Durable source authority must survive browser restart unchanged');
   assertOperational(await readOperational(page));await assertPublishedViews(page);
   await context.setOffline(false);
   console.log(JSON.stringify({scheduledSaprAfterRestart:true,browserClosedNoExecution:true,unsignedSourceHeld:true,explicitSourceReviewRequired:true,exactSourceLedgerPreserved:true,duplicateImportPrevented:true,cpGross:STORE_GROSS}));
  }
  const beforeRollback=await settledSnapshot(page);
  await page.goto(management);await page.locator('#consent').check();
  await waitForAsyncCondition(page,async()=>{
   const state=await navigator.locks.query();
   return !state.held.some(item=>item.name?.startsWith('moondog-pwa-operational-'));
  },null,{timeout:15000});
  await page.locator('#rollbackBeta').click();
  await page.waitForFunction(()=>/restored|refused/i.test(document.querySelector('#betaStatus')?.textContent||''),null,{timeout:30000});
  assert.match(await page.locator('#betaStatus').innerText(),/original Stable .* restored/);
  assert.deepEqual(await snapshot(page),beforeRollback,'Software rollback must not change any Workspace byte');
  const stableUrl=new URL(await page.locator('#openApp').getAttribute('href'),url).href;
  assert.notEqual(stableUrl,betaUrl,'Rollback must restore original version-bound URL');
  await page.goto(stableUrl);if(!fullJourney)await page.locator('#connectButton').click();
  await page.waitForFunction(()=>!document.body.innerText.includes('Connect Service Operations Dashboard to begin'));
  await page.waitForFunction(()=>document.querySelector('#folderWatchStatus')?.textContent.startsWith('REPORT INBOX WATCHING'));
  assertLifecyclePreservation(beforeRollback,await settledSnapshot(page),'Original app after rollback');
  if(process.env.PWA_SAPR==='1'){assertOperational(await readOperational(page));await assertPublishedViews(page);}
  if(fullJourney){
   const preserved=await settledSnapshot(page);
   await page.goto(management);
   await waitForAsyncCondition(page,async()=>!(await navigator.locks.query()).held.some(lock=>lock.name?.startsWith('moondog-pwa-operational-')));
   // Simulate an interrupted selector commit in this disposable profile only.
   // Exercise the published refusal and explicit recovery UI, not a helper mock.
   await page.evaluate(async()=>{
    const p=JSON.parse(localStorage.getItem('moondog-pwa-synthetic-preview-pointer-v1'));
    let d=await navigator.storage.getDirectory();
    for(const name of ['MoonDog-PWA-v1','software-selections',p.storeId])d=await d.getDirectoryHandle(name,{create:true});
    const f=await d.getFileHandle('ACTIVE.json',{create:true});const writer=await f.createWritable();
    await writer.write('{');await writer.close();
   });
   await page.reload();
   await page.waitForFunction(()=>!document.querySelector('#recoverOriginal').disabled);
   assert.equal(await page.locator('#openApp').isHidden(),true,'Damaged software authority must not silently open a generation');
   await page.locator('#consent').check();
   await page.locator('#recoverOriginal').evaluate(el=>{el.closest('details').open=true;});
   await page.locator('#recoverOriginal').click();
   await page.waitForFunction(()=>/original Stable .* recovered/.test(document.querySelector('#betaStatus').textContent));
   assert.deepEqual(await snapshot(page),preserved,'Interrupted selection recovery must preserve all Workspace bytes');
   console.log(JSON.stringify({interruptedSelectionRefused:true,explicitOriginalRecovery:true,workspaceUnchanged:true}));
  }
  console.log(JSON.stringify({betaUiVerified:true,pinnedBetaSelected:true,betaDashboardLaunched:true,
   rollbackVerified:true,interruptedCandidateCompleted:fullJourney,softwareOperationsPreserveEveryWorkspaceByte:true,operationalDataAndHistoryPreserved:true,storeIdentityUnchanged:true}));
 }
 assert.deepEqual(runtimeErrors,[],'Published application must not have unhandled runtime errors');
 if(process.env.PROOF_MODE==='exact-main')assert.equal(fullJourney,true,'Published website must use the application entry, not the developer harness');
 console.log(JSON.stringify({mainSha:sha,browser:process.env.BROWSER_CHANNEL||'Chromium',candidateInitializer,fullJourney,syntheticStore:STORE_CODE,overlappingAdvisor:'101',nativePwaInstalled,nativeOfflineRelaunch:true,automaticWorkspaceConnection:fullJourney,processRestart:true,offlineDashboard:true,workspaceFiles:before.files.length,operationalDataAndHistoryPreserved:true,lifecycleBookkeepingVerified:true}));
}catch(error){console.error('Primary synthetic acceptance failure:',error);const p=context?.pages().at(-1);if(p){console.error('Synthetic acceptance failure state:',(await p.locator('body').innerText({timeout:3000}).catch(()=>'<body unavailable>')).slice(0,10000));console.error('Synthetic editor event trace:',JSON.stringify(await p.evaluate(()=>({focus:document.activeElement?.id,events:window.__syntheticEditorTrace||[]})).catch(()=>({diagnosticsUnavailable:true}))));}throw error;}finally{await context?.close();await Promise.all([...profiles,external].map(path=>rm(path,{recursive:true,force:true})));}

// A SECOND clean browser profile runs the same production setup/import/restart
// journey with the same advisor ID and different dealership identity/totals.
// No fixture bytes or initialized Workspace are copied between installations.
if(!secondary&&process.env.PWA_SAPR==='1'){
 await new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[fileURLToPath(import.meta.url),base,sha],{
   env:{...process.env,PWA_SECOND_STORE:'1',PWA_BETA:'0',PWA_RECOVERY:'0'},stdio:'inherit'});
  child.on('error',reject);
  child.on('exit',code=>code===0?resolve():reject(Error('Second independent synthetic store acceptance failed: '+code)));
 });
 console.log(JSON.stringify({twoIndependentStores:true,cleanProfiles:true,overlappingAdvisorIdentifiers:true,distinctStoreTotals:true}));
}

// Published advanced proof additionally exercises the explicitly enrolled path.
// PR baselines continue to test their actual previously published software.
if(!secondary&&advancedRecovery&&process.env.PWA_SAPR==='1'){
 const {runEnrolledPublicProof}=await import('../tests/helpers/pwa_enrolled_public_proof.mjs');
 await runEnrolledPublicProof({base,sha});
}
