'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const f=require('./helpers/pwa_install_fixture.cjs');
const source=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/setup.mjs'),'utf8');
const app=fs.readFileSync(path.join(__dirname,'../assets/app.js'),'utf8');
const PROFILE={name:'Example Motors (SYNTHETIC TEST ONLY)',code:'0001',brand:'',timeZone:'America/Los_Angeles'};
const VERSION='0.10.18-beta.456',COMMIT='a'.repeat(40),SITE='https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/';
const mergeStart=app.indexOf('  function defaultManagementFor('),mergeEnd=app.indexOf('  async function importCdkRepairOrdersDocx(',mergeStart);
const ownershipStart=app.indexOf('  function verifyBackupStoreOwnership('),ownershipEnd=app.indexOf('  async function restoreSelectedBackup()',ownershipStart);
assert.ok(mergeStart>=0&&mergeEnd>mergeStart&&ownershipStart>=0&&ownershipEnd>ownershipStart);
const parserStart=app.indexOf('  function cdkDateTime(');
assert.ok(parserStart>=0&&mergeStart>parserStart,'production CDK Repair Orders parser must exist');
function productionParseCdkReport(sourceText){
 const context={
  norm:value=>String(value??'').trim().toLowerCase(),
  usDateToIso:value=>{const m=String(value??'').match(/^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/);return m?`${m[3]}-${m[1].padStart(2,'0')}-${m[2].padStart(2,'0')}`:'';},
  workloadDate:value=>value,reconcileRecordSourceIdentity:()=>{},
  stableId:record=>`synthetic-open-ro-${record.ro}`
 };
 const parse=vm.runInNewContext(app.slice(parserStart,mergeStart)+'\nparseCdkRepairOrdersDocx',context);
 return parse(sourceText,'synthetic-two-store-open-ro.docx');
}
function productionMerge(state){
 const context={model:{state},CLOSED_RO_RETENTION_DAYS:730,
  canonicalCdkStatus:value=>value==='Review'?'Ready for Review':value==='Working'?'Being Repaired':''};
 return vm.runInNewContext(app.slice(mergeStart,mergeEnd)+'\n({mergeCompleteOpenRoRecords})',context).mergeCompleteOpenRoRecords;
}
const backupOwnerCheck=vm.runInNewContext(app.slice(ownershipStart,ownershipEnd)+'\nverifyBackupStoreOwnership',{});
async function stablePlan(){
 const plan=await f.plan();
 for(const name of ['jszip.min.js','pdf.min.js','pdf.worker.min.js'])plan.files.push({path:'System Files/vendor/'+name,bytes:f.bytes('SYNTHETIC vendor '+name)});
 const manifest=plan.files.find(x=>x.path==='INSTALLATION-MANIFEST.json'),value=JSON.parse(new TextDecoder().decode(manifest.bytes));
 value.files=[];for(const file of plan.files)if(file!==manifest)value.files.push({path:file.path,size:file.bytes.length,sha256:await f.hash(file.bytes)});
 manifest.bytes=f.bytes(JSON.stringify(value));return plan;
}
async function transport(wrongHash=false,version=VERSION){
 const names=['index.html','assets/app.js','assets/styles.css','assets/freshness.js','vendor/xlsx.full.min.js'],files=[];
 for(const name of names){const bytes=f.bytes('SYNTHETIC verified Beta '+name);files.push({path:name,action:'put',sha256:await f.hash(bytes),contentBase64:Buffer.from(bytes).toString('base64')});}
 const pkg=f.bytes(JSON.stringify({formatVersion:1,version:version,approvedFiles:names,files})),prefix='https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/'+COMMIT+'/';
 const manifest=f.bytes(JSON.stringify({stable:{version:'0.10.17'},beta:{version:version,sha256:wrongHash?'0'.repeat(64):await f.hash(pkg),migrationRequired:false,minimumCompatibleVersion:'0.10.9',packageUrl:'https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/main/updates/packages/moondog-'+version+'.json'}}));
 const responses=new Map([[SITE+'site-version.json',f.bytes(JSON.stringify({mainSha:COMMIT}))],[prefix+'updates/manifest.json',manifest],[prefix+'updates/packages/moondog-'+version+'.json',pkg]]),calls=[];
 return {calls,async fetch(url,options){
  assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');calls.push(url);
  const bytes=responses.get(url);if(!bytes)throw Error('Unexpected synthetic transport request');
  return {ok:true,url,type:'cors',redirected:false,headers:{get:()=>String(bytes.length)},body:{getReader(){let sent=false;return {async read(){if(sent)return {done:true};sent=true;return {done:false,value:bytes};},async cancel(){}};}}};
 }};
}
async function harness({profile=PROFILE,consent=true,quota=10**9,wrongHash=false,version=VERSION,storage=f.storage(),saved=new Map()}={}){
 const plan=await stablePlan(),network=await transport(wrongHash,version),nodes=new Map(),messages=[];
 storage.estimate=async()=>({quota,usage:0});storage.persist=async()=>false;
 const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',checked:false,handlers:{},addEventListener(type,fn){this.handlers[type]=fn;}});return nodes.get(id);};
 $('workspaceMode').value='operational';$('consent').checked=consent;
 for(const[key,id]of Object.entries({name:'enrollmentName',code:'enrollmentCode',brand:'enrollmentBrand',timeZone:'enrollmentTimeZone'}))$(id).value=profile[key];
 const context=vm.createContext({$,busy:false,activePreview:null,verifiedBetaOffer:null,open:$('openApp'),offlineShellError:null,websiteAvailable:true,
  navigator:{storage,locks:f.locks,serviceWorker:{}},crypto:f.webcrypto,release:{version:'0.10.17',sha256:await f.hash(f.zip)},
  MoonDogFreshInstall:{inspectVerifiedZip:async()=>plan},localStorage:{getItem:key=>saved.get(key)||null,setItem:(key,value)=>saved.set(key,value)},PREVIOUS:'pointer',
  shellReady:Promise.resolve(),fetch:network.fetch,sha:f.hash,status:message=>messages.push(message),enterApplication(){},
  ...await import('../src/pwa/browser_workspace_enrollment.mjs'),...await import('../src/pwa/opfs-store.mjs'),
  ...await import('../src/pwa/install_verified_browser_store.mjs'),...await import('../src/pwa/initialize_fresh_browser_workspace.mjs'),
  ...await import('../src/pwa/verified_beta_transport.mjs'),...await import('../src/pwa/browser_software_candidates.mjs'),...await import('../src/pwa/browser_software_selection.mjs')});
 vm.runInContext(source.slice(source.indexOf('function selectedWorkspaceMode('),source.indexOf('async function registerPreviewWorker(')),context);
 vm.runInContext(source.slice(source.indexOf('async function requireBrowserCapacity('),source.indexOf('async function readSiteBytes('))+';globalThis.runInstall=installPreview;',context);
 return {$,context,storage,network,saved,messages,plan,async install(recovery){await context.runInstall(async()=>f.zip,recovery);},pointer(){return JSON.parse(saved.get('pointer')||'null');}};
}
test('explicit dealership confirmation installs verified Beta, retains original authority and seeds no invented reports',async()=>{
 const h=await harness();await h.install();const pointer=h.pointer();assert.ok(pointer,h.messages.at(-1));assert.equal(pointer.version,'0.10.17');assert.equal(pointer.mode,'operational');
 assert.match(h.$('openApp').href,/0\.10\.18-beta\.456/);
 const {openExistingStore}=await import('../src/pwa/opfs-store.mjs'),{identity,store}=await openExistingStore({storage:h.storage,storeId:pointer.storeId});
 assert.deepEqual(identity.enrollment.store,PROFILE);
 const data=await(await store.getDirectoryHandle('System Files')).getDirectoryHandle('Workspace').then(x=>x.getDirectoryHandle('data'));
 assert.deepEqual([...data.map.keys()],['settings.json']);assert.equal(JSON.parse(await(await(await data.getFileHandle('settings.json')).getFile()).text()).store.code,'0001');
 const selection=await(await import('../src/pwa/browser_software_selection.mjs')).inspectActiveBrowserSoftware({storage:h.storage,crypto:f.webcrypto,storeId:pointer.storeId});assert.equal(selection.version,VERSION);
});
test('missing confirmation, incomplete store configuration and failed Beta hash never create a saved pointer',async()=>{
 for(const options of [{consent:false},{profile:{...PROFILE,code:''}},{wrongHash:true}]){
  const h=await harness(options);await h.install();assert.equal(h.pointer(),null);assert.equal(h.storage.root.map.size,0);
  if(!options.wrongHash)assert.equal(h.network.calls.length,0);
  else assert.match(h.messages.at(-1),/SHA-256 mismatch/);
 }
});
test('changing Workspace type clears prior synthetic consent',async()=>{
 const h=await harness();h.$('workspaceMode').handlers.change();assert.equal(h.$('consent').checked,false);await h.install();assert.equal(h.network.calls.length,0);assert.equal(h.pointer(),null);
});
test('enrolled external recovery confirms the matching profile and restores into a fresh verified Beta Workspace',async()=>{
 const a=await harness();await a.install();const original=a.pointer(),api=await import('../src/pwa/synthetic_external_backup.mjs');
 const backup=await api.createBrowserExternalBackup({storage:a.storage,crypto:f.webcrypto,locks:f.locks,storeId:original.storeId,version:original.version,expectedManifestHash:original.manifestHash});
 const recovery={api,backup,sourceStoreId:backup.storeId,checksum:backup.sha256},b=await harness();await b.install(recovery);const restored=b.pointer();assert.ok(restored,b.messages.at(-1));
 assert.notEqual(restored.storeId,original.storeId);assert.equal(restored.workspaceId,original.workspaceId);assert.match(b.$('openApp').href,/0\.10\.18-beta\.456/);
 const wrong=await harness({profile:{...PROFILE,code:'0002'}});await wrong.install(recovery);assert.equal(wrong.pointer(),null);assert.equal(wrong.storage.root.map.size,0);assert.equal(wrong.network.calls.length,0);assert.match(wrong.messages.at(-1),/different dealership/);
});

test('two independently enrolled synthetic stores keep overlapping Open RO identifiers and manager edits isolated',async()=>{
 const storageA=f.storage(),storageB=f.storage(),savedA=new Map(),savedB=new Map();
 const profileA={...PROFILE,code:'9001',brand:'Dodge'},profileB={...PROFILE,code:'9001',brand:'BMW'};
 const a=await harness({profile:profileA,storage:storageA,saved:savedA});await a.install();const pointerA=a.pointer();
 const b=await harness({profile:profileB,storage:storageB,saved:savedB});await b.install();const pointerB=b.pointer();
 assert.notEqual(pointerA.storeId,pointerB.storeId,'each confirmed Guided Setup must get its own physical OPFS store');
 assert.notEqual(pointerA.workspaceId,pointerB.workspaceId,'independent operational stores must not share a Workspace identity');
 const {openExistingStore}=await import('../src/pwa/opfs-store.mjs');
 const openedA=await openExistingStore({storage:storageA,storeId:pointerA.storeId}),openedB=await openExistingStore({storage:storageB,storeId:pointerB.storeId});
 assert.deepEqual(openedA.identity.enrollment.store,profileA);
 assert.deepEqual(openedB.identity.enrollment.store,profileB);
 const dataFor=async opened=>{
  const system=await opened.store.getDirectoryHandle('System Files');
  return (await system.getDirectoryHandle('Workspace')).getDirectoryHandle('data');
 };
 const dataA=await dataFor(openedA),dataB=await dataFor(openedB);
 const settingsA=JSON.parse(await f.saved(dataA,'settings.json')),settingsB=JSON.parse(await f.saved(dataB,'settings.json'));
 assert.throws(()=>backupOwnerCheck(settingsA,settingsB,true),/Needs Review/,
  'the production restore authority rejects a same-name/code backup from the other brand');
 const previous=brand=>({schemaVersion:1,updatedAt:'2026-11-19T09:00:00.000Z',
  records:[{id:'synthetic-open-ro-90001',ro:'90001',sourceStatus:'Working',advisor:'Synthetic Advisor 101',
   sourceFields:{'RO Number':'90001','Source Status':'Working','Advisor':'Synthetic Advisor 101'},
   management:{status:'Being Repaired',owner:`Synthetic ${brand} Manager`,nextAction:`Review ${brand} follow-up`,
    reviewDate:'2026-11-20',updatedAt:'2026-11-19T08:55:00.000Z'}}],closedRecords:[],
  source:{fileName:`synthetic-open-ro-${brand}.csv`,importedAt:'2026-11-19T08:50:00.000Z'}});
 const report=(status,brand)=>[
  'CDK','Repair Orders','RO#:','All: 1 Open: 1 Working: 0 On Hold: 0 Closed: 0',
  '90001',status,`Synthetic ${brand} Account`,'SYNTHET1C00000001','2026 SYNTHETIC SEDAN',
  'SYN-TAG-1','101','11/19/2026 8:50 am','11/19/2026 5:00 pm','[A]'
 ].join('\n');
 const parsedA=productionParseCdkReport(report('Open','Dodge'));
 const parsedB=productionParseCdkReport(report('Review','BMW'));
 assert.equal(parsedA.validation.scope,'verified-full');assert.equal(parsedA.records.length,1);
 assert.equal(parsedB.validation.scope,'verified-full');assert.equal(parsedB.records.length,1);
 assert.equal(parsedA.records[0].ro,'90001');assert.equal(parsedB.records[0].ro,'90001',
  'the production parser must accept the same synthetic RO identifier independently in both stores');
 const resultA=productionMerge(previous('Dodge'))(parsedA.records,'2026-11-19T10:00:00.000Z','synthetic-open-ro-Dodge.docx');
 const resultB=productionMerge(previous('BMW'))(parsedB.records,'2026-11-19T10:00:00.000Z','synthetic-open-ro-BMW.docx');
 const saveState=async(data,value)=>{
  const file=await data.getFileHandle('current-state.json',{create:true}),writer=await file.createWritable({keepExistingData:false});
  await writer.write(JSON.stringify(value));await writer.close();
  return JSON.parse(await f.saved(data,'current-state.json'));
 };
 const readA=await saveState(dataA,resultA),readB=await saveState(dataB,resultB);
 assert.equal(readA.records[0].management.owner,'Synthetic Dodge Manager');
 assert.equal(readB.records[0].management.owner,'Synthetic BMW Manager');
 assert.equal(readA.records[0].sourceStatus,'Open');
 assert.equal(readB.records[0].sourceStatus,'Review');
 assert.equal(readA.records[0].sourceFields.Status,'Open');
 assert.equal(readB.records[0].sourceFields.Status,'Review');
 assert.equal(readA.records[0].advisorCode,'101');
 assert.equal(readB.records[0].advisorCode,'101');
 assert.equal(JSON.parse(await f.saved(dataA,'current-state.json')).records[0].management.owner,'Synthetic Dodge Manager',
  'writing and reading Store B cannot replace Store A manual history');
});

function productionSlice(startToken,endToken,label){
 const start=app.indexOf(startToken),end=app.indexOf(endToken,start+startToken.length);
 assert.ok(start>=0&&end>start,'Missing production '+label);return app.slice(start,end);
}
function testNode(){return{textContent:'',value:'',innerHTML:'',children:[],className:'',replaceChildren(...items){this.children=[...items];},append(...items){this.children.push(...items);},add(item){this.children.push(item);}};}
function syntheticSapr(gross,day){
 const metrics=[['Days Completed 8 out of 22'],['Total Gross',1600,null,null,null,null,gross],['Total Revenue',4000,null,null,null,null,6000],['RO Count',8,null,null,null,null,10],['Hours per RO',2],['ELR',200]];
 const benchmark=label=>[label,...Array.from({length:7},()=>[25,30,40,null,null]).flat()];
 return{SheetNames:['Store','Advisor','Controllables'],Sheets:{Store:[[`Service Advisor Performance From 10/01/2026 to 10/${day}/2026`],...metrics],Advisor:[['Synthetic Advisor [SYN-01]'],...metrics],Controllables:[[],['Tires','Brakes'],[],[],[],benchmark('Synthetic Store'),benchmark('Synthetic Advisor [SYN-01]')]}};
}
async function importSaprIntoInstalledStore(data,profile,gross,day){
 const filename=`synthetic-sapr-${profile.brand.toLowerCase()}.xlsx`,periodEnd=`2026-10-${day}`,events=[],history=[],chartPoints=[],confirmed=[];
 const settings=JSON.parse(await f.saved(data,'settings.json'));
 const model={root:{},state:{records:[],closedRecords:[]},settings:{...settings,setup:{sourceExpectations:{sapr:'recommended'}},advisors:{'SYN-01':{number:'SYN-01',name:'Synthetic Advisor',active:true}}},appointments:{days:{}},performance:{snapshots:{},updatedAt:null},assignNext:{days:{}},autoImport:{seen:{}},operationalMetrics:{csi:{}},meetingCycle:{metrics:{}}};
 const ui=Object.fromEntries(['performanceSourceSelect','performanceAdvisor','performanceMetric','performancePeriod','performanceSource','performanceKpis','performanceTrendTitle','performanceTrendNote','performanceTrendCount','performanceChanges','performanceAdvisorNote','performanceAdvisorTable'].map(key=>[key,testNode()]));
 ui.performanceAdvisor.value='store';ui.performanceMetric.value='totalGross';
 const performancePath=productionSlice('  function performanceNumber(','  function prunePerformanceSnapshots(','SAPR parser');
 const prune=productionSlice('  function prunePerformanceSnapshots(','  function performanceFormat(','SAPR retention');
 const historyWriter=productionSlice('  async function addHistory(','  function migrateOpenRoFieldIdentity(','history writer');
 const importer=productionSlice('  async function importPerformanceFile(','  function performanceFormat(','SAPR importer');
 const format=productionSlice('  function performanceFormat(','  function performanceEntity(','Performance formatting');
 const entity=productionSlice('  function performanceEntity(','  function performanceDelta(','Performance entity');
 const delta=productionSlice('  function performanceDelta(','  function trackerOpenCount(','Performance delta');
 const saprSelector=productionSlice('  function saprImportRank(','  function verifiedSaprSnapshot(','SAPR selector');
 const performanceView=productionSlice('  function renderPerformance() {','  const renderPerformanceBase = renderPerformance;','Performance renderer');
 const meeting=productionSlice('  function meetingAdvisorTv(','  function renderMeetingArenaStore(','Meeting renderer');
 const sourceExpectation=productionSlice('  function sourceExpectation(','  function sourceAvailable(','Home SAPR expectation');
 const sourceFreshness=productionSlice('  function sourceFreshness(','  function sourceStatusLabel(','Home source freshness');
 const sourceStatus=productionSlice('  function sourceStatusLabel(','  function advisorNextWin(','Home status label');
 const sourceLineage=productionSlice('  function sourceLineageLabel(','  function advisorNextWin(','Home lineage label');
 const csiReportedPeriod=productionSlice('  function csiReportedPeriod(','  function verifiedVirSourceObservationDate(','CSI report-period authority');
 const reportedSaprDays=productionSlice('  function validReportedSaprDays(','  function performancePlan(','verified SAPR workday basis');
 const freshness={...require('../assets/freshness.js'),timeParts:()=>({hour:12})};
 const context=vm.createContext({model,ui,structuredClone,sourceLocations:new Map(),PERFORMANCE_PATH:['data','advisor-performance.json'],dailyPickedSources:new Set([filename]),
  now:()=> '2026-10-22T12:00:00Z',stamp:()=> '2026-10-22T12-00-00Z',slug:value=>String(value).toLowerCase().replace(/[^a-z0-9]+/g,'-'),
  XLSX:{read:()=>syntheticSapr(gross,day),utils:{sheet_to_json:rows=>rows}},ADVISOR_NAMES:{'SYN-01':'Synthetic Advisor'},
  text:value=>String(value??''),norm:value=>String(value??'').trim().toLowerCase(),storeRowPattern:()=>/^Synthetic Store$/,PERFORMANCE_RETENTION_DAYS:400,
  window:{confirm:message=>{confirmed.push(message);return true;}},status:()=>{},recordDiagnostic:()=>{},sha256:f.hash,freshness,localDateKey:()=> '2026-10-22',businessTimeZone:()=> 'UTC',
  writeJson:async(target,value)=>{const parts=target.slice(1);let dir=data;for(const part of parts.slice(0,-1))dir=await dir.getDirectoryHandle(part,{create:true});const file=await dir.getFileHandle(parts.at(-1),{create:true}),writer=await file.createWritable({keepExistingData:false});await writer.write(JSON.stringify(value));await writer.close();events.push(target.join('/'));if(target[1]==='history')history.push(structuredClone(value));},
  readJson:async target=>JSON.parse(await f.saved(data,target.slice(1).join('/'))),
  renderPerformanceChart:points=>chartPoints.push(...points),performanceMetricMeta:{totalGross:['Total gross','money']},
  performanceFormat:(value,kind)=>!Number.isFinite(value)?'—':kind==='money'?'$'+Math.round(value):kind==='number'?value.toFixed(2):String(Math.round(value)),
  advisorShownInSection:()=>true,document:{createElement:()=>testNode()},Option:function Option(label,value){this.label=label;this.value=value;},
  performanceSetting:()=>30000,meetingSetting:()=>30000,configuredNumber:value=>Number(value),lastDayOfMonth:month=>month+'-31',
  standard:key=>key==='cpElr'?150:key==='cpHoursPerRo'?1.8:key==='mediaViewed'?80:key==='texting'?90:0,shortDate:value=>value==='2026-10-21'?'Oct 21':String(value||''),compactMoney:value=>'$'+Math.round(value/1000)+'K',
  virMeetingEvidence:()=>({verified:false,status:'missing-source'}),csiMetricEvidence:()=>({verified:false,status:'missing-source'}),latestOperationalSnapshot:()=>null,virObservationDate:()=>'',menuMeetingEvidence:()=>({verified:false,status:'missing-source'}),npsSummary:()=>({responses:0,nps:null}),currentCsiSurveys:()=>({}),meetingEscape:value=>String(value),
  console});
 vm.runInContext([performancePath,prune,historyWriter,importer,format,entity,delta,saprSelector,reportedSaprDays,performanceView,meeting,csiReportedPeriod,sourceExpectation,sourceFreshness,sourceStatus,sourceLineage,
  'this.api={importPerformanceFile,performanceEntity,renderPerformance,meetingAdvisorTv,sourceFreshness,sourceLineageLabel};'].join('\n'),context);
 const settingsBefore=await f.saved(data,'settings.json');
 await context.api.importPerformanceFile(filename,false,new ArrayBuffer(8));
 const saved=JSON.parse(await f.saved(data,'advisor-performance.json'));
 assert.deepEqual(events,['data/advisor-performance.json','data/history/2026-10-22T12-00-00Z-performance-import.json'],'production history must follow each store-local durable readback');
 assert.equal(history.length,1);assert.equal(confirmed.length,1,'the unsigned synthetic SAPR report must receive explicit store confirmation');
 assert.equal(await f.saved(data,'settings.json'),settingsBefore,'SAPR import must preserve installed store identity');
 assert.equal(saved.snapshots[periodEnd].store.totalGross,gross);
 assert.equal(model.settings.store.brand,profile.brand);
 assert.match(context.api.sourceLineageLabel(context.api.sourceFreshness('sapr')),new RegExp(`Report period: 2026-10-01 through ${periodEnd}`));
 assert.equal(ui.performancePeriod.textContent,`2026-10-01 through ${periodEnd}`);
 assert.deepEqual(JSON.parse(JSON.stringify(chartPoints)),[{date:periodEnd,value:gross}]);
 const latest=saved.snapshots[periodEnd],html=context.api.meetingAdvisorTv('store',latest,context.api.performanceEntity(latest,'store'),
  {configured:true,target:4500,roundedDaily:100,remainingDays:5,achieved:false},{current:{missingDates:[]}},
  {label:'Synthetic next win',measure:'Synthetic measure'},{responses:0,nps:null});
 assert.match(html,new RegExp('\\$'+Math.round(gross/1000)+'K'));
 return{saved,home:context.api.sourceLineageLabel(context.api.sourceFreshness('sapr')),performanceGross:chartPoints[0].value,meeting:html};
}
test('two installed synthetic stores keep production SAPR import, Home lineage, Performance, and Meeting outputs isolated',async()=>{
 const storageA=f.storage(),storageB=f.storage(),savedA=new Map(),savedB=new Map(),profileA={...PROFILE,code:'9001',brand:'Dodge'},profileB={...PROFILE,code:'9001',brand:'BMW'};
 const a=await harness({profile:profileA,storage:storageA,saved:savedA});await a.install();const pointerA=a.pointer();
 const b=await harness({profile:profileB,storage:storageB,saved:savedB});await b.install();const pointerB=b.pointer();
 const {openExistingStore}=await import('../src/pwa/opfs-store.mjs');
 const openedA=await openExistingStore({storage:storageA,storeId:pointerA.storeId}),openedB=await openExistingStore({storage:storageB,storeId:pointerB.storeId});
 const dataFor=async opened=>{const system=await opened.store.getDirectoryHandle('System Files');return(await system.getDirectoryHandle('Workspace')).getDirectoryHandle('data');};
 const dataA=await dataFor(openedA),dataB=await dataFor(openedB),settingsA=await f.saved(dataA,'settings.json'),settingsB=await f.saved(dataB,'settings.json');
 assert.equal(JSON.parse(settingsA).store.brand,'Dodge');assert.equal(JSON.parse(settingsB).store.brand,'BMW');
 const resultA=await importSaprIntoInstalledStore(dataA,profileA,2437,'21');
 assert.deepEqual(JSON.parse(await f.saved(dataB,'settings.json')),JSON.parse(settingsB));
 await assert.rejects(()=>f.saved(dataB,'advisor-performance.json'),/Not found/,'Store A SAPR must not create bytes in Store B');
 const resultB=await importSaprIntoInstalledStore(dataB,profileB,4901,'20');
 assert.equal(JSON.parse(await f.saved(dataA,'advisor-performance.json')).snapshots['2026-10-21'].store.totalGross,2437);
 assert.equal(JSON.parse(await f.saved(dataB,'advisor-performance.json')).snapshots['2026-10-20'].store.totalGross,4901);
 assert.match(resultA.home,/Report period: 2026-10-01 through 2026-10-21/);
 assert.match(resultB.home,/Report period: 2026-10-01 through 2026-10-20/);
 assert.equal(resultA.performanceGross,2437);assert.equal(resultB.performanceGross,4901);
 assert.match(resultA.meeting,/<div class="aa-money">\$2K<\/div>/);assert.match(resultB.meeting,/<div class="aa-money">\$5K<\/div>/);
 assert.equal(JSON.parse(await f.saved(dataA,'settings.json')).store.brand,'Dodge');assert.equal(JSON.parse(await f.saved(dataB,'settings.json')).store.brand,'BMW');

 const backups=await import('../src/pwa/synthetic_external_backup.mjs');
 const backupArgs=(storage,pointer)=>({storage,crypto:f.webcrypto,locks:f.locks,storeId:pointer.storeId,
  version:pointer.version,expectedManifestHash:pointer.manifestHash});
 const backupA=await backups.createBrowserExternalBackup(backupArgs(storageA,pointerA));
 const backupB=await backups.createBrowserExternalBackup(backupArgs(storageB,pointerB));
 assert.notEqual(backupA.storeId,backupB.storeId);
 assert.notEqual(backupA.sha256,backupB.sha256,'overlapping identifiers must remain in distinct authenticated backups');
 for(const [backup,pointer,profile] of [[backupA,pointerA,profileA],[backupB,pointerB,profileB]]){
  const inspected=await backups.inspectBrowserExternalBackup({backup,crypto:f.webcrypto,expectedStoreId:pointer.storeId,
   version:pointer.version,expectedManifestHash:pointer.manifestHash});
  assert.equal(inspected.mode,'operational');assert.deepEqual(inspected.enrollment.store,profile);
 }
 const recovery=backup=>({api:backups,backup,sourceStoreId:backup.storeId,checksum:backup.sha256});
 const restoredA=await harness({profile:profileA});await restoredA.install(recovery(backupA));
 const restoredB=await harness({profile:profileB});await restoredB.install(recovery(backupB));
 const restoredPointerA=restoredA.pointer(),restoredPointerB=restoredB.pointer();
 assert.ok(restoredPointerA);assert.ok(restoredPointerB);
 assert.notEqual(restoredPointerA.storeId,pointerA.storeId,'restore creates a fresh physical store');
 assert.equal(restoredPointerA.workspaceId,pointerA.workspaceId,'restore keeps Store A logical identity');
 assert.equal(restoredPointerB.workspaceId,pointerB.workspaceId,'restore keeps Store B logical identity');
 const restoredData=async(h,storeId)=>{
  const reopened=await openExistingStore({storage:h.storage,storeId});return dataFor(reopened);
 };
 const restoredDataA=await restoredData(restoredA,restoredPointerA.storeId),restoredDataB=await restoredData(restoredB,restoredPointerB.storeId);
 assert.equal(JSON.parse(await f.saved(restoredDataA,'settings.json')).store.brand,'Dodge');
 assert.equal(JSON.parse(await f.saved(restoredDataB,'settings.json')).store.brand,'BMW');
 assert.equal(JSON.parse(await f.saved(restoredDataA,'advisor-performance.json')).snapshots['2026-10-21'].store.totalGross,2437);
 assert.equal(JSON.parse(await f.saved(restoredDataB,'advisor-performance.json')).snapshots['2026-10-20'].store.totalGross,4901);
 assert.match(await f.saved(restoredDataA,'history/2026-10-22T12-00-00Z-performance-import.json'),/2026-10-21/);
 assert.match(await f.saved(restoredDataB,'history/2026-10-22T12-00-00Z-performance-import.json'),/2026-10-20/);
 const rejected=await harness({profile:profileB});await rejected.install(recovery(backupA));
 assert.equal(rejected.pointer(),null,'Store B must not accept Store A operational backup bytes');
 assert.equal(rejected.storage.root.map.size,0,'wrong-store refusal leaves the replacement store untouched');
 assert.match(rejected.messages.at(-1),/different dealership/);
 assert.equal(JSON.parse(await f.saved(dataA,'advisor-performance.json')).snapshots['2026-10-21'].store.totalGross,2437);
 assert.equal(JSON.parse(await f.saved(dataB,'advisor-performance.json')).snapshots['2026-10-20'].store.totalGross,4901);
});

test('updating and rolling back one synthetic store preserves the other store software and both Workspaces',async()=>{
 const storageA=f.storage(),storageB=f.storage(),savedA=new Map(),savedB=new Map();
 const profileA={...PROFILE,code:'9001',brand:'Dodge'},profileB={...PROFILE,code:'9001',brand:'BMW'};
 const a=await harness({profile:profileA,storage:storageA,saved:savedA}),b=await harness({profile:profileB,storage:storageB,saved:savedB});
 await a.install();await b.install();const pointerA=a.pointer(),pointerB=b.pointer();
 assert.notEqual(pointerA.storeId,pointerB.storeId);
 assert.notEqual(pointerA.workspaceId,pointerB.workspaceId);
 const {openExistingStore}=await import('../src/pwa/opfs-store.mjs');
 const dataFor=async(storage,pointer)=>{
  const opened=await openExistingStore({storage,storeId:pointer.storeId});
  const system=await opened.store.getDirectoryHandle('System Files');
  return (await system.getDirectoryHandle('Workspace')).getDirectoryHandle('data');
 };
 const workspaceFor=async(storage,pointer)=>{
  const opened=await openExistingStore({storage,storeId:pointer.storeId});
  return (await opened.store.getDirectoryHandle('System Files')).getDirectoryHandle('Workspace');
 };
 const dataA=await dataFor(storageA,pointerA),dataB=await dataFor(storageB,pointerB);
 await importSaprIntoInstalledStore(dataA,profileA,2437,'21');
 await importSaprIntoInstalledStore(dataB,profileB,4901,'20');
 const saveSyntheticManualEdit=async(data,brand)=>{
  const handle=await data.getFileHandle('current-state.json',{create:true});
  const writer=await handle.createWritable({keepExistingData:false});
  await writer.write(JSON.stringify({schemaVersion:1,records:[{id:'synthetic-overlap',ro:'SYN-301',management:{owner:`Synthetic ${brand} Manager`,nextAction:`Preserve ${brand}`}}],closedRecords:[]}));
  await writer.close();
 };
 await saveSyntheticManualEdit(dataA,'Dodge');await saveSyntheticManualEdit(dataB,'BMW');
 const workspaceA=await workspaceFor(storageA,pointerA),workspaceB=await workspaceFor(storageB,pointerB);
 const digestWorkspace=async root=>{
  const files=[];
  async function walk(dir,prefix=''){
   for await(const [name,handle] of dir.entries()){
    const full=prefix+name;
    if(handle.kind==='directory')await walk(handle,full+'/');
    else files.push([full,await f.hash(new Uint8Array(await(await handle.getFile()).arrayBuffer()))]);
   }
  }
  await walk(root);return files.sort((x,y)=>x[0].localeCompare(y[0]));
 };
 const beforeA=await digestWorkspace(workspaceA),beforeB=await digestWorkspace(workspaceB);
 const {stageVerifiedBetaBrowserSoftware}=await import('../src/pwa/browser_software_candidates.mjs');
 const {activateStagedBrowserSoftware,rollbackBrowserSoftware,inspectActiveBrowserSoftware}=await import('../src/pwa/browser_software_selection.mjs');
 const badNetwork=await transport(true,'0.10.18-beta.457');
 await assert.rejects(()=>stageVerifiedBetaBrowserSoftware({storage:storageA,crypto:f.webcrypto,locks:f.locks,
  storeId:pointerA.storeId,installedVersion:pointerA.version,installedManifestHash:pointerA.manifestHash,
  fetchImpl:badNetwork.fetch,siteUrl:SITE}),/SHA-256 mismatch/);
 assert.equal((await inspectActiveBrowserSoftware({storage:storageA,crypto:f.webcrypto,storeId:pointerA.storeId})).version,VERSION);
 assert.equal((await inspectActiveBrowserSoftware({storage:storageB,crypto:f.webcrypto,storeId:pointerB.storeId})).version,VERSION);
 assert.deepEqual(await digestWorkspace(workspaceA),beforeA);
 assert.deepEqual(await digestWorkspace(workspaceB),beforeB);
 const updateNetwork=await transport(false,'0.10.18-beta.457');
 await rollbackBrowserSoftware({storage:storageA,crypto:f.webcrypto,locks:f.locks,
  storeId:pointerA.storeId,originalVersion:pointerA.version,originalManifestHash:pointerA.manifestHash});
 assert.equal(await inspectActiveBrowserSoftware({storage:storageA,crypto:f.webcrypto,storeId:pointerA.storeId}),null);
 assert.equal((await inspectActiveBrowserSoftware({storage:storageB,crypto:f.webcrypto,storeId:pointerB.storeId})).version,VERSION,
  'preparing Store A for a newer Beta must leave Store B on its selected Beta');
 assert.deepEqual(await digestWorkspace(workspaceA),beforeA);
 assert.deepEqual(await digestWorkspace(workspaceB),beforeB);
 const candidate=await stageVerifiedBetaBrowserSoftware({storage:storageA,crypto:f.webcrypto,locks:f.locks,
  storeId:pointerA.storeId,installedVersion:pointerA.version,installedManifestHash:pointerA.manifestHash,
  fetchImpl:updateNetwork.fetch,siteUrl:SITE});
 assert.equal(candidate.version,'0.10.18-beta.457');
 const authority={storage:storageA,crypto:f.webcrypto,locks:f.locks,storeId:pointerA.storeId,
  originalVersion:pointerA.version,originalManifestHash:pointerA.manifestHash,
  version:candidate.version,zipHash:candidate.zipHash,manifestHash:candidate.manifestHash};
 const activated=await activateStagedBrowserSoftware(authority);
 assert.equal(activated.active,true);
 assert.equal((await inspectActiveBrowserSoftware({storage:storageA,crypto:f.webcrypto,storeId:pointerA.storeId})).version,'0.10.18-beta.457');
 assert.equal((await inspectActiveBrowserSoftware({storage:storageB,crypto:f.webcrypto,storeId:pointerB.storeId})).version,VERSION,
  'updating Store A must leave Store B on its previously selected Beta');
 assert.deepEqual(await digestWorkspace(workspaceA),beforeA,'software update preserves every Store A Workspace byte');
 assert.deepEqual(await digestWorkspace(workspaceB),beforeB,'software update preserves every Store B Workspace byte');
 const rolledBack=await rollbackBrowserSoftware({storage:storageA,crypto:f.webcrypto,locks:f.locks,
  storeId:pointerA.storeId,originalVersion:pointerA.version,originalManifestHash:pointerA.manifestHash});
 assert.equal(rolledBack.rolledBack,true);
 assert.equal(await inspectActiveBrowserSoftware({storage:storageA,crypto:f.webcrypto,storeId:pointerA.storeId}),null);
 assert.equal((await inspectActiveBrowserSoftware({storage:storageB,crypto:f.webcrypto,storeId:pointerB.storeId})).version,VERSION,
  'rolling Store A back must leave Store B software selection unchanged');
 assert.deepEqual(await digestWorkspace(workspaceA),beforeA,'rollback preserves every Store A Workspace byte');
 assert.deepEqual(await digestWorkspace(workspaceB),beforeB,'rollback preserves every Store B Workspace byte');
 assert.equal(JSON.parse(await f.saved(dataA,'current-state.json')).records[0].management.owner,'Synthetic Dodge Manager');
 assert.equal(JSON.parse(await f.saved(dataB,'current-state.json')).records[0].management.owner,'Synthetic BMW Manager');
});
