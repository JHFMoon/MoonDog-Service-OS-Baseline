/* Website installation and app settings for the canonical MoonDog runtime.
 * Verified software and explicitly confirmed Workspace identity stay local. */
import {initializeFreshBrowserWorkspace} from './modules/initialize_fresh_browser_workspace.mjs';
import {createOperationalEnrollment,inspectBrowserWorkspaceEnrollment} from './modules/browser_workspace_enrollment.mjs';
import {fetchVerifiedPinnedBeta} from './modules/verified_beta_transport.mjs';
import {stageVerifiedBetaBrowserSoftware} from './modules/browser_software_candidates.mjs';
import {activateStagedBrowserSoftware} from './modules/browser_software_selection.mjs';
import {createEmptyStore} from './modules/opfs-store.mjs';
import {installVerifiedBrowserStore} from './modules/install_verified_browser_store.mjs';
import {probeSitePackage,fetchVerifiedSitePackage} from './modules/verified_site_package.mjs';

const $=id=>document.getElementById(id);
const result=$('result'),open=$('openApp');let busy=false;
const manage=new URL(location.href).searchParams.get('manage')==='1';
$('appSettings').hidden=!manage;
if(manage&&location.hash==='#recovery')$('recovery').open=true;
let installPrompt=null;
window.addEventListener('beforeinstallprompt',event=>{
 event.preventDefault();installPrompt=event;$('installEdge').hidden=false;
});
$('installEdge').addEventListener('click',async()=>{
 if(!installPrompt)return;
 const prompt=installPrompt;installPrompt=null;
 await prompt.prompt();await prompt.userChoice;$('installEdge').hidden=true;
});
window.addEventListener('appinstalled',()=>{$('installEdge').hidden=true;installPrompt=null;});
function enterApplication(){if(!manage)location.assign(open.href);}
function status(text,error=false){result.textContent=text;result.className=error?'status error':'status';}
const sha=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',value)),b=>b.toString(16).padStart(2,'0')).join('');
const requireMetadata=value=>{
 if(typeof value?.version!=='string'||!/^\d+\.\d+\.\d+$/.test(value.version)||
    !/^[a-f0-9]{64}$/.test(value.sha256||'')||typeof value.asset!=='string'||
    !value.asset.startsWith('https://github.com/JHFMoon/MoonDog-Service-OS-Baseline/'))
    throw Error('Trusted Stable release details could not be verified.');
 return value;
};
const PREVIOUS='moondog-pwa-synthetic-preview-pointer-v1';
const SITE_URL=new URL('./',import.meta.url).href;
let websiteAvailable=false;
let activePreview=null,backupUrl=null,verifiedBetaOffer=null;
function selectedWorkspaceMode(){return $('workspaceMode').value==='operational'?'operational':'synthetic';}
function renderWorkspaceMode(){
 const operational=selectedWorkspaceMode()==='operational';
 $('storeEnrollment').hidden=!operational;$('syntheticWarning').hidden=operational;
 $('consentText').textContent=operational?
  'I confirm this is the intended dealership, accept Beta software, and will keep an external backup and separate receipt.':
  'I will use synthetic testing only, with no actual dealership data.';
}
$('workspaceMode').addEventListener('change',()=>{$('consent').checked=false;renderWorkspaceMode();});
function enrollmentFromForm(){
 return createOperationalEnrollment({confirmed:$('consent').checked,store:{
  name:$('enrollmentName').value,code:$('enrollmentCode').value,
  brand:$('enrollmentBrand').value,timeZone:$('enrollmentTimeZone').value}});
}
function displaySavedEnrollment(identity){
 const scope=inspectBrowserWorkspaceEnrollment(identity);$('workspaceMode').value=scope.mode;
 if(scope.mode==='operational')for(const [key,id] of Object.entries({name:'enrollmentName',code:'enrollmentCode',brand:'enrollmentBrand',timeZone:'enrollmentTimeZone'}))
  $(id).value=scope.store[key];
 renderWorkspaceMode();return scope;
}

function showPreview(pointer,launchPointer=pointer){
 // Keep the original Stable identity for backup/restore; launch a verified
 // newer generation only when its independent selection is active.
 activePreview=pointer;
 $('workspaceMode').value=pointer.mode||'synthetic';$('workspaceMode').disabled=true;renderWorkspaceMode();
 for(const id of ['enrollmentName','enrollmentCode','enrollmentBrand'])$(id).readOnly=true;
 $('enrollmentTimeZone').disabled=true;
 open.href='./store/'+launchPointer.storeId+'/'+launchPointer.manifestHash+'/'+launchPointer.version+'/index.html';
 open.hidden=false;
 $('prepareBackup').disabled=false;
 $('loadReports').disabled=false;
 $('checkBeta').disabled=false;
 const selected=launchPointer.version!==pointer.version||launchPointer.manifestHash!==pointer.manifestHash;
 $('rollbackBeta').disabled=!selected;
 $('installBeta').disabled=true;
 $('recoverOriginal').disabled=true;
 verifiedBetaOffer=null;
}
async function registerPreviewWorker(){
 async function waitForControl(script,requireExactScript=false){
  const registration=await navigator.serviceWorker.register(script,{scope:'./',type:'module',updateViaCache:'none'});
  const expected=requireExactScript?new URL(script,location.href).href:null;
  const selectWorker=()=>[registration.installing,registration.waiting,registration.active]
   .find(worker=>worker&&(!expected||worker.scriptURL===expected));
  let worker=selectWorker();
  if(!worker&&expected)worker=await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>finish(Error('The offline shell repair did not start.')),30000);
   function finish(error,match){
    clearTimeout(timeout);registration.removeEventListener('updatefound',check);
    if(error)reject(error);else resolve(match);
   }
   function check(){const match=selectWorker();if(match)finish(null,match);}
   registration.addEventListener('updatefound',check);check();
  });
  if(!worker)throw Error('The preview service worker did not start.');
  await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>finish(Error('The preview service worker did not activate in time.')),30000);
   function finish(error){
    clearTimeout(timeout);
    worker.removeEventListener('statechange',check);
    if(error)reject(error);else resolve();
   }
   function check(){
    if(worker.state==='activated')finish();
    if(worker.state==='redundant')finish(Error('The preview service worker could not install its offline files.'));
   }
   worker.addEventListener('statechange',check);
   check();
  });
  // Activation and control are distinct: never use modules from an older
  // controlling worker merely because another worker has activated.
  if(navigator.serviceWorker.controller!==worker)await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>finish(Error('The verified offline shell did not take control in time.')),30000);
   function finish(error){clearTimeout(timeout);navigator.serviceWorker.removeEventListener('controllerchange',check);if(error)reject(error);else resolve();}
   function check(){if(navigator.serviceWorker.controller===worker)finish();}
   navigator.serviceWorker.addEventListener('controllerchange',check);check();
  });
 }
 await waitForControl('./sw.js');
 try{await verifyActiveBetaShell();}
 catch(error){
  if(error?.code!=='MOONDOG_OFFLINE_SHELL_INCOMPLETE')throw error;
  // Offline readiness cannot depend on a repair fetch succeeding through a
  // worker-owned connection or HTTP cache while this page reports offline.
  if(navigator.onLine===false)throw error;
  // A distinct worker script URL reruns the install event even when the
  // deployed bytes are identical. The install event stages the public shell.
  await waitForControl('./sw.js?restore='+encodeURIComponent(crypto.randomUUID()),true);
  await verifyActiveBetaShell();
 }
}
async function offerExistingPreview(){
 try{
  const prior=JSON.parse(localStorage.getItem(PREVIOUS)||'null');
  if(!prior||!navigator.storage?.getDirectory||!navigator.serviceWorker?.controller||
     !/^[a-f0-9]{64}$/.test(prior.manifestHash||'')||
     !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(prior.storeId||'')||
     !/^\d+\.\d+\.\d+$/.test(prior.version||''))return;
  const {inspectVerifiedBrowserInstallation}=await import('./modules/install_verified_browser_store.mjs');
  const {inspectActiveBrowserSoftware}=await import('./modules/browser_software_selection.mjs');
  const check=await inspectVerifiedBrowserInstallation({storage:navigator.storage,crypto,
   storeId:prior.storeId,version:prior.version,expectedManifestHash:prior.manifestHash});
  if(!check.applicationVerified||check.identity.workspaceId!==(prior.workspaceId??prior.storeId))return;
  const scope=displaySavedEnrollment(check.identity);prior.mode=scope.mode;
  // An invalid selector must not silently launch an original or a candidate.
  // Only an explicit user recovery action may clear a damaged selector.
  let selection;
  try{selection=await inspectActiveBrowserSoftware({storage:navigator.storage,crypto,storeId:prior.storeId});}
  catch(_){
   activePreview=prior;open.hidden=true;
   $('prepareBackup').disabled=true;$('checkBeta').disabled=true;
   $('rollbackBeta').disabled=true;$('installBeta').disabled=true;
   $('recoverOriginal').disabled=false;
   $('appSettings').hidden=false;
   $('recoverOriginal').closest('details').open=true;
   status('MoonDog needs software recovery. Your Workspace is preserved. Close other MoonDog windows, then recover the verified original software below.',true);
   $('betaStatus').textContent='Software-selection verification failed. The original installation is still intact; close any dashboard tabs and explicitly recover the original verified software.';
   return;
  }
  if(selection&&(selection.originalVersion!==prior.version||selection.originalManifestHash!==prior.manifestHash))return;
  const launch=selection?{storeId:prior.storeId,version:selection.version,
   manifestHash:selection.manifestHash}:prior;
  showPreview(prior,launch);
  status('Your saved Workspace and software are verified. Opening MoonDog…');
  $('installFromWeb').hidden=true;
  enterApplication();
  if(selection)$('betaStatus').textContent='Verified selected Beta '+selection.version+' active. Close the dashboard to roll back to original Stable.';
 }catch(_){/* Missing/corrupt/cleared store must not appear as a usable saved app. */}
}
// Register only public offline code; no Workspace is created on a page visit.
let offlineShellError=null;
const shellReady=registerPreviewWorker();
shellReady.catch(error=>{
 offlineShellError=error;
 $('installFromWeb').disabled=$('restoreBackup').disabled=true;
 status('MoonDog could not prepare its offline files. Reconnect and reopen MoonDog to rebuild them.',true);
});
const existingPreview=shellReady.then(offerExistingPreview,()=>false);
let release=null;
(async()=>{
 try{const response=await fetch('../latest.json',{cache:'no-store'});
  if(!response.ok)throw Error('Release metadata unavailable.');
  release=requireMetadata(await response.json());
  $('version').textContent='Verified official Stable '+release.version;

  websiteAvailable=await probeSitePackage({siteUrl:SITE_URL,version:release.version,
   sha256:release.sha256,fetchImpl:fetch,crypto});
  $('installFromWeb').disabled=!websiteAvailable||Boolean(offlineShellError);
  $('restoreBackup').disabled=!websiteAvailable||Boolean(offlineShellError);
  $('packageStatus').textContent=websiteAvailable?
   'Ready to install. MoonDog will verify its software and open the full application.':
   'Verified installation is currently unavailable. Please try again after publication completes.';
 }catch(e){
  $('version').textContent='Official release metadata unavailable.';
  await existingPreview;
  if(open.hidden&&!offlineShellError)status('Connect to the internet to start a new preview installation.',true);
 }
})();
async function requireBrowserCapacity(storage,requiredBytes){
 if(typeof storage.estimate!=='function')return;
 const estimate=await storage.estimate();
 if(Number.isFinite(estimate.quota)&&estimate.quota>=0&&
    Number.isFinite(estimate.usage)&&estimate.usage>=0&&
    estimate.quota-estimate.usage<requiredBytes)
  throw Error('Browser storage quota has insufficient space. Keep your external backup, free browser storage, then try again. The saved Workspace is unchanged.');
}
async function installPreview(readBytes, recovery){
 if(busy)return;
 if(!$('consent').checked){status('Confirm the selected Workspace type and backup requirements.',true);return;}
 if(!release||!navigator.storage?.getDirectory||!navigator.locks?.request||!navigator.serviceWorker){
  status('A required secure Edge feature is unavailable. Nothing was installed.',true);return;
 }
 busy=true;$('installFromWeb').disabled=true;
 $('prepareBackup').disabled=true;$('restoreBackup').disabled=true;
 try{
  const mode=selectedWorkspaceMode(),requestedEnrollment=mode==='operational'?enrollmentFromForm():null;
  await shellReady;
  await navigator.locks.request('moondog-pwa-browser-setup',{mode:'exclusive',ifAvailable:true},async lock=>{
   if(!lock)throw Error('Another MoonDog window is installing or restoring this browser profile. Try again after it finishes.');
   const saved=JSON.parse(localStorage.getItem(PREVIOUS)||'null');
   const recoveryWorkspaceId=recovery?.backup?.workspaceId??recovery?.sourceStoreId;
   if(saved&&recovery&&(saved.workspaceId??saved.storeId)!==recoveryWorkspaceId)
    throw Error('This backup belongs to a different store than the saved Workspace in this browser profile.');
   if(saved&&!recovery)
    throw Error('A Workspace is already saved in this browser profile. Open it or use its matching recovery backup.');
   status('Verifying official software before installation…');
   const buffer=await readBytes();
   const inspect=globalThis.MoonDogFreshInstall?.inspectVerifiedZip;
   if(typeof inspect!=='function')throw Error('The official ZIP verifier did not load.');
   const verified=await inspect(buffer,release.sha256,release.version);
   const manifest=verified.files.find(item=>item.path==='INSTALLATION-MANIFEST.json');
   if(!manifest)throw Error('Official installation inventory missing.');
   const manifestHash=await sha(manifest.bytes);
   const recoveryArgs={crypto,version:release.version,expectedManifestHash:manifestHash};
   const verifiedBackup=recovery?await recovery.api.inspectBrowserExternalBackup({...recoveryArgs,
    backup:recovery.backup,expectedStoreId:recovery.sourceStoreId}):null;
   if(verifiedBackup&&verifiedBackup.mode!==mode)throw Error('The backup belongs to a different Workspace type. Select its matching type before recovery.');
   if(verifiedBackup?.enrollment&&JSON.stringify(verifiedBackup.enrollment.store)!==JSON.stringify(requestedEnrollment.store))
    throw Error('The backup belongs to a different dealership than the confirmed configuration.');
   const enrollment=verifiedBackup?.enrollment??requestedEnrollment;
   const beta=mode==='operational'?await fetchVerifiedPinnedBeta({fetchImpl:fetch,crypto}):null;
   const betaBytes=beta?beta.files.reduce((total,entry)=>total+entry.bytes.byteLength,0):0;
   const softwareBytes=verified.files.reduce((total,entry)=>total+(entry.bytes?.byteLength||0),0);
   await requireBrowserCapacity(navigator.storage,softwareBytes+betaBytes+(verifiedBackup?.bytes||0)+65536);
   status('Creating an isolated, empty browser Workspace…');
   const {identity}=await createEmptyStore({storage:navigator.storage,crypto,
    label:enrollment?.store.name??'SYNTHETIC MoonDog Web Preview',workspaceId:verifiedBackup?.workspaceId,...(enrollment?{enrollment}:{})});
   await installVerifiedBrowserStore({storage:navigator.storage,crypto,locks:navigator.locks,
    storeId:identity.storeId,zipBytes:buffer,version:release.version,expectedZipHash:release.sha256,inspectVerifiedZip:inspect});
   if(!recovery)await initializeFreshBrowserWorkspace({...recoveryArgs,storage:navigator.storage,locks:navigator.locks,storeId:identity.storeId});
   if(recovery){
    status('Restoring and verifying the Workspace…');
    await recovery.api.restoreBrowserExternalBackup({...recoveryArgs,storage:navigator.storage,
     locks:navigator.locks,storeId:identity.storeId,backup:recovery.backup,
     sourceStoreId:recovery.sourceStoreId,checksum:recovery.checksum});
   }
   let launch=null;
   if(beta){
    status('Staging the verified Beta application without changing Workspace files…');
    const staged=await stageVerifiedBetaBrowserSoftware({storage:navigator.storage,crypto,locks:navigator.locks,
     storeId:identity.storeId,installedVersion:release.version,installedManifestHash:manifestHash,fetchImpl:fetch});
    if(staged.version!==beta.version||staged.zipHash!==beta.packageHash)
     throw Error('Beta authority changed during installation. No saved Workspace pointer was replaced.');
    await activateStagedBrowserSoftware({storage:navigator.storage,crypto,locks:navigator.locks,
     storeId:identity.storeId,originalVersion:release.version,originalManifestHash:manifestHash,
     version:staged.version,zipHash:staged.zipHash,manifestHash:staged.manifestHash});
    launch={storeId:identity.storeId,version:staged.version,manifestHash:staged.manifestHash};
   }
   status('Registering the browser app service worker…');
   await shellReady;
   const pointer={storeId:identity.storeId,workspaceId:identity.workspaceId,manifestHash,version:release.version,mode};
   localStorage.setItem(PREVIOUS,JSON.stringify(pointer));
   showPreview(pointer,launch??pointer);
   const persistent=await navigator.storage.persist?.().catch(()=>false);
   status((recovery?'Workspace restored and verified. ':mode==='operational'?'Your dealership Workspace and verified Beta are installed. ':'Verified SYNTHETIC preview is installed in browser-private storage. ')+
    'Click Open dashboard to inspect the real MoonDog interface. '+
    (persistent?'Browser persistence is enabled.':'Browser persistence is NOT guaranteed. Keep an external backup; clearing Edge site data removes this copy.'));
   enterApplication();
  });
 }catch(e){status('Installation was not completed. Do not use an incomplete store. '+String(e?.message||e),true);}
 finally{busy=false;$('installFromWeb').disabled=!websiteAvailable||Boolean(offlineShellError);
  $('prepareBackup').disabled=!activePreview;$('restoreBackup').disabled=!websiteAvailable||Boolean(offlineShellError);}
}
async function readSiteBytes(){
 const bytes=await fetchVerifiedSitePackage({siteUrl:SITE_URL,version:release.version,
  sha256:release.sha256,fetchImpl:fetch,crypto});
 return bytes.buffer;
}
// Verified MoonDog installation must never wait for Edge's optional native
// app prompt. Users can install the PWA shortcut separately with installEdge.
$('installFromWeb').addEventListener('click',()=>installPreview(readSiteBytes));
$('prepareBackup').addEventListener('click',async()=>{
 if(busy||!activePreview||!$('consent').checked){
  $('backupStatus').textContent='Confirm the selected Workspace and backup requirements before preparing a backup.';return;
 }
 $('prepareBackup').disabled=true;
 $('saveBackup').hidden=$('backupReceipt').hidden=$('backupReceiptLabel').hidden=true;
 if(backupUrl){URL.revokeObjectURL(backupUrl);backupUrl=null;}
 try{
  const {createBrowserExternalBackup}=await import('./modules/synthetic_external_backup.mjs');
  const {storeId,manifestHash,version}=activePreview;
  const backup=await createBrowserExternalBackup({storage:navigator.storage,locks:navigator.locks,
   crypto,storeId,version,expectedManifestHash:manifestHash});
  backupUrl=URL.createObjectURL(new Blob([JSON.stringify(backup)],{type:'application/json'}));
  $('saveBackup').href=backupUrl;
  $('saveBackup').download='MoonDog-'+(activePreview.mode||'synthetic')+'-'+storeId+'.json';
  $('backupReceipt').value=storeId+':'+backup.sha256;
  $('saveBackup').hidden=$('backupReceipt').hidden=$('backupReceiptLabel').hidden=false;
  $('backupStatus').textContent='Snapshot verified. Download it and save the receipt separately.';
 }catch(error){$('backupStatus').textContent=error.message;}
 finally{$('prepareBackup').disabled=false;}
});
$('restoreBackup').addEventListener('click',async()=>{
 if(busy||!websiteAvailable)return;
 const file=$('backupFile').files?.[0];
 const receipt=/^([0-9a-f-]{36}):([0-9a-f]{64})$/.exec($('restoreReceipt').value.trim());
 if(!$('consent').checked||!file||!file.size||file.size>288*1024*1024||!receipt){
  $('backupStatus').textContent='Confirm the selected Workspace and provide the backup file and its separate receipt.';return;
 }
 $('restoreBackup').disabled=true;
 try{
  const backup=JSON.parse(await file.text());
  const [,sourceStoreId,checksum]=receipt;
  if(backup?.storeId!==sourceStoreId||backup?.sha256!==checksum)
   throw Error('The separate receipt does not match this backup.');
  const api=await import('./modules/synthetic_external_backup.mjs');
  await installPreview(readSiteBytes,{api,backup,sourceStoreId,checksum});
  $('backupStatus').textContent=result.textContent;
 }catch(error){$('backupStatus').textContent=error.message;}
 finally{$('restoreBackup').disabled=!websiteAvailable||Boolean(offlineShellError);}
});


async function verifyActiveBetaShell(){
 const controller=navigator.serviceWorker?.controller;
 if(!controller||typeof MessageChannel!=='function')
  throw Error('Verified offline browser shell is not controlling this page. Reload the website before applying Beta software.');
 const channel=new MessageChannel();
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{
   channel.port1.close();
   reject(Error('The active browser shell cannot prove its Beta-update version. Reload before changing software.'));
  },4000);
  channel.port1.onmessage=event=>{
   clearTimeout(timer);channel.port1.close();
   if(event.data?.type!=='MOONDOG_PREVIEW_SHELL_PROOF'||
      event.data.cache!=='moondog-synthetic-preview-shell-v20'){
    reject(Error('The active offline browser shell is outdated. Reload before changing software.'));
    return;
   }
   if(event.data.complete===true){resolve();return;}
   reject(Object.assign(Error('Some offline browser files are missing. Reconnect and reload MoonDog.'),{
    code:'MOONDOG_OFFLINE_SHELL_INCOMPLETE'
   }));
  };
  try{controller.postMessage({type:'MOONDOG_PREVIEW_SHELL_PROBE'},[channel.port2]);}
  catch(error){clearTimeout(timer);channel.port1.close();reject(error);}
 });
}
function softwareStatus(message,error=false){
 const el=$('betaStatus');el.textContent=message;el.className=error?'status error':'status';
}
function requireWorkspaceUpdate(){
 if(busy||!activePreview||!$('consent').checked||!navigator.storage?.getDirectory||!navigator.locks?.request)
  throw Error('Install a verified Workspace, confirm its use and close the dashboard before changing software.');
}
$('checkBeta').addEventListener('click',async()=>{
 if(busy)return;
 try{
  requireWorkspaceUpdate();
  busy=true;$('checkBeta').disabled=true;$('installBeta').disabled=true;
  await verifyActiveBetaShell();
  softwareStatus('Checking the immutable published Beta package and every public runtime file…');
  const {fetchVerifiedPinnedBeta}=await import('./modules/verified_beta_transport.mjs');
  const beta=await fetchVerifiedPinnedBeta({fetchImpl:fetch,crypto});
  const {inspectActiveBrowserSoftware}=await import('./modules/browser_software_selection.mjs');
  const selection=await inspectActiveBrowserSoftware({storage:navigator.storage,crypto,storeId:activePreview.storeId});
  if(selection)throw Error('A verified Beta is already selected. Roll back before installing another generation.');
  verifiedBetaOffer={version:beta.version,mainSha:beta.mainSha,sha256:beta.packageHash};
  $('installBeta').disabled=false;
  softwareStatus('Verified Beta '+beta.version+' available from published main '+beta.mainSha.slice(0,12)+'. Close the dashboard and select Install verified Beta to stage it safely.');
 }catch(error){verifiedBetaOffer=null;softwareStatus('Beta check refused: '+String(error?.message||error),true);}
 finally{busy=false;$('checkBeta').disabled=!activePreview;}
});
$('installBeta').addEventListener('click',async()=>{
 if(busy)return;
 try{
  requireWorkspaceUpdate();
  if(!verifiedBetaOffer)throw Error('Check the verified Beta first.');
  busy=true;$('installBeta').disabled=true;$('checkBeta').disabled=true;
  await verifyActiveBetaShell();
  softwareStatus('Verifying and staging the published Beta outside your Workspace…');
  const {stageVerifiedBetaBrowserSoftware,completeVerifiedBetaBrowserSoftware}=await import('./modules/browser_software_candidates.mjs');
  const {activateStagedBrowserSoftware}=await import('./modules/browser_software_selection.mjs');
  const {storeId,version,manifestHash}=activePreview;
  const params={storage:navigator.storage,crypto,locks:navigator.locks,
   storeId,installedVersion:version,installedManifestHash:manifestHash,fetchImpl:fetch};
  let staged;
  try{staged=await stageVerifiedBetaBrowserSoftware(params);}
  catch(error){
   // Explicit retry is allowed only when the exact pinned candidate already
   // exists. Reverify all existing bytes before filling any missing public files;
   // corrupt or unexpected bytes stay quarantined without an overwrite.
   if(!/Candidate generation already exists/.test(String(error?.message||error)))throw error;
   staged=await completeVerifiedBetaBrowserSoftware(params);
  }
  if(staged.version!==verifiedBetaOffer.version||staged.zipHash!==verifiedBetaOffer.sha256)
   throw Error('Beta authority changed between check and staging. No selector was changed.');
  softwareStatus('Beta files verified. Committing the selection without changing any Workspace file…');
  await activateStagedBrowserSoftware({storage:navigator.storage,crypto,locks:navigator.locks,
   storeId,originalVersion:version,originalManifestHash:manifestHash,
   version:staged.version,zipHash:staged.zipHash,manifestHash:staged.manifestHash});
  showPreview(activePreview,{storeId,version:staged.version,manifestHash:staged.manifestHash});
  softwareStatus('Verified Beta '+staged.version+' selected. Open dashboard to test. Your original Stable application and Workspace are unchanged.');
 }catch(error){softwareStatus('Beta installation was refused or incomplete: '+String(error?.message||error)+'. Original software and Workspace are preserved. Do not delete partial candidate storage.',true);}
 finally{busy=false;$('checkBeta').disabled=!activePreview;$('installBeta').disabled=!verifiedBetaOffer;}
});
$('rollbackBeta').addEventListener('click',async()=>{
 if(busy)return;
 try{
  requireWorkspaceUpdate();busy=true;$('rollbackBeta').disabled=true;
  const {rollbackBrowserSoftware}=await import('./modules/browser_software_selection.mjs');
  const {storeId,version,manifestHash}=activePreview;
  await rollbackBrowserSoftware({storage:navigator.storage,crypto,locks:navigator.locks,storeId,
   originalVersion:version,originalManifestHash:manifestHash});
  showPreview(activePreview);
  softwareStatus('Verified original Stable '+version+' restored. The same browser-private Workspace and all manual files were preserved.');
 }catch(error){softwareStatus('Rollback refused: '+String(error?.message||error),true);$('rollbackBeta').disabled=false;}
 finally{busy=false;}
});
$('recoverOriginal').addEventListener('click',async()=>{
 if(busy)return;
 try{
  requireWorkspaceUpdate();busy=true;$('recoverOriginal').disabled=true;
  const {recoverOriginalBrowserSoftware}=await import('./modules/browser_software_selection.mjs');
  const {storeId,version,manifestHash}=activePreview;
  await recoverOriginalBrowserSoftware({storage:navigator.storage,crypto,locks:navigator.locks,storeId,
   originalVersion:version,originalManifestHash:manifestHash});
  showPreview(activePreview);
  softwareStatus('Verified original Stable '+version+' recovered by explicit request. Original Workspace files were not modified.');
 }catch(error){softwareStatus('Original software recovery refused: '+String(error?.message||error),true);$('recoverOriginal').disabled=false;}
 finally{busy=false;}
});


// Reports are copied to explicit user downloads, never served by the worker.
const reportLifecycle=new AbortController(),reportUrls=new Set();
window.addEventListener('pagehide',()=>{reportLifecycle.abort();for(const url of reportUrls)URL.revokeObjectURL(url);reportUrls.clear();},{once:true});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
$('loadReports').addEventListener('click',async()=>{
 if(busy||!activePreview)return;
 busy=true;$('loadReports').disabled=true;$('reportDownloads').replaceChildren();$('reportStatus').textContent='Reading saved reports…';
 try{
  const api=await import('./modules/browser_workspace_exports.mjs');
  const {storeId,version,manifestHash}=activePreview;
  const args={storage:navigator.storage,crypto,locks:navigator.locks,storeId,version,expectedManifestHash:manifestHash,signal:reportLifecycle.signal};
  const reports=await api.listBrowserWorkspaceExports(args);
  for(const report of reports){
   const row=document.createElement('li'),button=document.createElement('button');button.type='button';button.textContent='Download '+report.name;
   button.addEventListener('click',async()=>{
    if(busy)return;busy=true;button.disabled=true;
    try{
     const out=await api.readBrowserWorkspaceExport({...args,report}),url=URL.createObjectURL(new Blob([out.bytes],{type:out.mime}));reportUrls.add(url);
     const anchor=document.createElement('a');anchor.href=url;anchor.download=out.name;document.body.append(anchor);
     try{anchor.click();}finally{anchor.remove();setTimeout(()=>{URL.revokeObjectURL(url);reportUrls.delete(url);},60000);}
     $('reportStatus').textContent='Download prepared: '+out.name;
    }catch(error){$('reportStatus').textContent=error.message;}
    finally{busy=false;button.disabled=false;}
   });
   row.append(button);$('reportDownloads').append(row);
  }
  $('reportStatus').textContent=reports.length?'Choose a saved file to download.':'No saved reports yet. Generate a workbook in MoonDog first.';
 }catch(error){$('reportStatus').textContent=error.message;}
 finally{busy=false;$('loadReports').disabled=!activePreview;}
});
