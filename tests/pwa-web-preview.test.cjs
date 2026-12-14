'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {webcrypto,randomUUID}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const lib=()=>import('../src/pwa/serve_browser_app.mjs');
const stores=()=>import('../src/pwa/opfs-store.mjs');
const b=value=>new TextEncoder().encode(value);
const missing=()=>Object.assign(new Error('missing'),{name:'NotFoundError'});
class File{constructor(name,bytes=new Uint8Array()){this.kind='file';this.name=name;this.bytes=bytes;}
 async getFile(){const bytes=this.bytes.slice();return {arrayBuffer:async()=>bytes.buffer,text:async()=>new TextDecoder().decode(bytes)};}
 async createWritable(){let bytes=new Uint8Array();return {write:async x=>{bytes=typeof x==='string'?b(x):new Uint8Array(x)},close:async()=>{this.bytes=bytes},abort:async()=>{}};}}
class Dir{constructor(name){this.kind='directory';this.name=name;this.map=new Map();}
 async getDirectoryHandle(name,{create=false}={}){let value=this.map.get(name);if(!value&&create){value=new Dir(name);this.map.set(name,value)}if(!value)throw missing();if(value.kind!=='directory')throw Error('wrong type');return value;}
 async getFileHandle(name,{create=false}={}){let value=this.map.get(name);if(!value&&create){value=new File(name);this.map.set(name,value)}if(!value)throw missing();if(value.kind!=='file')throw Error('wrong type');return value;}
 async *entries(){yield* this.map.entries();}async removeEntry(name){if(!this.map.delete(name))throw missing();}}
const storage=()=>({root:new Dir('OPFS'),getDirectory(){return Promise.resolve(this.root)}});
const sha=async bytes=>Array.from(new Uint8Array(await webcrypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
async function write(root,name,data){const parts=name.split('/');let dir=root;for(const part of parts.slice(0,-1))dir=await dir.getDirectoryHandle(part,{create:true});const file=await dir.getFileHandle(parts.at(-1),{create:true});file.bytes=data;return file;}
const HTML='<!doctype html><html lang="en"><head><title>MoonDog synthetic app</title></head><body>Real layout loaded<script src="assets/app.js"></script></body></html>';
async function create(label='SYNTHETIC PREVIEW'){
 const s=storage(),{identity,store}=await (await stores()).createEmptyStore({storage:s,crypto:{randomUUID},label});
 const files=[['System Files/index.html',HTML],['System Files/assets/app.js','var sample=1;'],['System Files/assets/styles.css','body{color:black}'],['System Files/vendor/jszip.min.js','/* synthetic vendor */'],['00 - OPEN DASHBOARD.html','launcher']];
 const entries=[];for(const [name,contents] of files){const raw=b(contents);await write(store,name,raw);entries.push({path:name,size:raw.byteLength,sha256:await sha(raw)});}
 const manifest={format:'service-operations-dashboard-clean-install',formatVersion:1,version:'0.10.17',applicationRoot:'System Files',workspaceRoot:'System Files/Workspace',workspaceProtectedFromUpdates:true,files:entries};
 const raw=b(JSON.stringify(manifest));await write(store,'INSTALLATION-MANIFEST.json',raw);
 const args={storage:s,crypto:webcrypto,storeId:identity.storeId,expectedManifestHash:await sha(raw),version:'0.10.17'};
 return {args,store};
}
test('preview URL parses exact store id/hash/version and only public asset routes',async()=>{
 const {args}=await create(),{parseBrowserAssetRoute}=await lib();const base='/MoonDog-Service-OS/web-preview/';
 for(const name of ['index.html','assets/app.js','assets/styles.css','vendor/jszip.min.js']){
  const parsed=parseBrowserAssetRoute(base+'store/'+args.storeId+'/'+args.expectedManifestHash+'/0.10.17/'+name,base);
  assert.equal(parsed.relativePath,name);assert.equal(parsed.storeId,args.storeId);
 }
 for(const path of ['System Files/Workspace/data/report.json','assets/../evil.js','Workspace/a.json','unknown.js','assets/a%2fb.js']){
  assert.equal(parseBrowserAssetRoute(base+'store/'+args.storeId+'/'+args.expectedManifestHash+'/0.10.17/'+path,base),null);
 }
 assert.equal(parseBrowserAssetRoute('/other/store/'+args.storeId+'/'+args.expectedManifestHash+'/0.10.17/index.html',base),null);
});
test('verified app files are served from OPFS without entering the private Workspace',async()=>{
 const {args,store}=await create();const {loadVerifiedPublicAsset}=await lib();
 const out=await loadVerifiedPublicAsset({...args,relativePath:'index.html'});
 assert.equal(new TextDecoder().decode(out.bytes),HTML);assert.match(out.mime,/text\/html/);
 const data=await store.getDirectoryHandle('System Files').then(d=>d.getDirectoryHandle('Workspace')).then(d=>d.getDirectoryHandle('data'));
 const privateReport=await data.getFileHandle('customer-report.json',{create:true});privateReport.bytes=b('PRIVATE ORIGINAL — never read');
 const reloaded=await loadVerifiedPublicAsset({...args,relativePath:'assets/app.js'});
 assert.equal(new TextDecoder().decode(reloaded.bytes),'var sample=1;');
});
test('application-file tampering or wrong manifest hash never reaches the response',async()=>{
 const {args,store}=await create();const {loadVerifiedPublicAsset}=await lib();
 await assert.rejects(loadVerifiedPublicAsset({...args,expectedManifestHash:'0'.repeat(64),relativePath:'index.html'}),/does not match/);
 const system=await store.getDirectoryHandle('System Files');(await system.getFileHandle('index.html')).bytes=b('tampered');
 await assert.rejects(loadVerifiedPublicAsset({...args,relativePath:'index.html'}),/no longer matches/);
});
test('unlisted path and incomplete marker are refused before serving any public app file',async()=>{
 const {args,store}=await create();const {loadVerifiedPublicAsset}=await lib();
 await assert.rejects(loadVerifiedPublicAsset({...args,relativePath:'System Files/Workspace/data/report.json'}),/Unverified/);
 await write(store,'MOONDOG-PWA-INSTALL-INCOMPLETE.json',b('incomplete'));
 await assert.rejects(loadVerifiedPublicAsset({...args,relativePath:'assets/app.js'}),/Incomplete installation/);
});
test('HTML bootstrap is reviewed insertion only; there is no unverified asset rewrite',async()=>{
 const {addPreviewBootstrap}=await lib(),out=addPreviewBootstrap(HTML);
 assert.equal(out.includes('src="../../../../bridge.js"'),true);
 assert.equal(out.replace('<script src="../../../../bridge.js"></script>',''),HTML);
 assert.throws(()=>addPreviewBootstrap('<head><base href="elsewhere"></head>'),/cannot safely/);
});
test('bridge routes the Stable and newer Workspace picker modes, and refuses unrelated pickers',async()=>{
 const filename=path.join(__dirname,'../distribution/site/web-preview/bridge.js');
 const src=pathToFileURL(filename);
 const storePath=new URL(`./store/${randomUUID()}/${'0'.repeat(64)}/0.10.17/index.html`,src);
 const window={addEventListener(){}};
 const document={currentScript:{src},addEventListener(){}};
 const runBridge=new Function('window','document','location','navigator',fs.readFileSync(filename,'utf8'));
 runBridge(window,document,storePath,{});
 for(const mode of ['read','readwrite']){
  await assert.rejects(window.showDirectoryPicker({id:'moondog-operations',mode}),/browser-private storage or per-store locking is unavailable/);
  await assert.rejects(window.showDirectoryPicker({id:'moondog-new-store',mode}),/No Windows folder was selected/);
 }
 await assert.rejects(window.showDirectoryPicker({id:'moondog-operations'}),/No Windows folder was selected/);
});
test('static PWA source mirrors reviewed canonical modules byte-for-byte',()=>{
 const root=path.join(__dirname,'..');for(const name of ['browser_workspace_enrollment.mjs','browser_workspace_exports.mjs','opfs-store.mjs','install_verified_browser_store.mjs','connect_operational_workspace.mjs','serve_browser_app.mjs','verified_site_package.mjs','browser_software_candidates.mjs','browser_software_selection.mjs','verified_beta_transport.mjs']){
  const canonical=fs.readFileSync(path.join(root,'src/pwa',name));
  const published=fs.readFileSync(path.join(root,'distribution/site/web-preview/modules',name));
  assert.deepEqual(published,canonical,`${name} must not silently fork public installer authority`);
 }
});
test('preview is separate from production site and refuses real data at the entrypoint',()=>{
 const root=path.join(__dirname,'..','distribution/site/web-preview');
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'setup.mjs'),'utf8');
 const sw=fs.readFileSync(path.join(root,'sw.js'),'utf8');
 assert.match(html,/synthetic testing only/i);assert.match(html,/do not import any real dealership files/i);
 assert.match(js,/createEmptyStore/);assert.match(js,/inspectVerifiedZip/);assert.match(js,/MOONDOG|SYNTHETIC/);
 assert.match(js,/updateViaCache:'none'/);
 assert.match(js,/fetchVerifiedSitePackage/);assert.match(js,/probeSitePackage/);
 assert.match(html,/id="installFromWeb"[^>]*disabled/);
 assert.match(sw,/verified_site_package\.mjs/);
 assert.match(sw,/['"]\.\/modules\/synthetic_external_backup\.mjs['"]/);
 assert.match(sw,/const CACHE=CACHE_PREFIX\+'v20'/);
 assert.doesNotMatch(sw,/PUBLIC_SHELL[\s\S]*?moondog-0\.10\.17\.zip/);
 assert.match(sw,/parseBrowserAssetRoute/);
 assert.match(sw,/browser_software_candidates\.mjs/);
 assert.match(sw,/browser_software_selection\.mjs/);
 assert.match(sw,/verified_beta_transport\.mjs/);assert.match(sw,/const PUBLIC_SHELL/);
 assert.doesNotMatch(sw,/cache\.put\(|PUBLIC_SHELL[\s\S]*?Workspace\/data/);
 assert.doesNotMatch(js,/showDirectoryPicker|showSaveFilePicker/);
 const m=JSON.parse(fs.readFileSync(path.join(root,'app.webmanifest'),'utf8'));
 assert.equal(m.id,'/MoonDog-Service-OS-Baseline/web-preview/','Native app identity must match the deployed Baseline Pages path');
 assert.equal(m.display,'standalone');assert.match(m.start_url,/index\.html/);
});


test('public preview refuses non-synthetic store even with valid official app hash',async()=>{
 const {args,store}=await create('Actual dealership');
 const {loadVerifiedPublicAsset}=await lib();
 await assert.rejects(loadVerifiedPublicAsset({...args,relativePath:'index.html'}),/explicit dealership enrollment/);
 const system=await store.getDirectoryHandle('System Files');
 const workspace=await system.getDirectoryHandle('Workspace');
 const data=await workspace.getDirectoryHandle('data');
 await write(data,'original.txt',b('ORIGINAL TEST ONLY'));
 assert.equal(new TextDecoder().decode((await data.getFileHandle('original.txt')).bytes),'ORIGINAL TEST ONLY');
 const setup=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/setup.mjs'),'utf8');
 assert.match(setup,/displaySavedEnrollment\(check\.identity\)/);
 assert.match(setup,/SYNTHETIC/);
});


test('installing an updated preview shell leaves the current offline cache untouched until activation', async () => {
 const vm = require('node:vm');
 const worker = fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/sw.js'),'utf8');
 const currentCache = 'moondog-synthetic-preview-shell-v5';
 const cacheNames = new Set([currentCache]);
 let failStaging = true;
 let staged;
 let waiting = false;
 const handlers = {};
 const self = {
  registration:{scope:'https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/web-preview/'},
  addEventListener(type, handler){handlers[type]=handler;},
  skipWaiting(){waiting=true;},
  clients:{claim(){}}
 };
 const caches = {
  async open(name){
   cacheNames.add(name);
   return {async addAll(requests){
    if(failStaging)throw new Error('Offline shell asset unavailable');
    staged={name, requests};
   }};
  },
  async keys(){return Array.from(cacheNames);},
  async delete(name){return cacheNames.delete(name);}
 };
 // The worker's route imports are irrelevant to its install and activate events.
 vm.runInNewContext(worker.replace(/^import .*;$/m,''), {self, caches, URL, Request});
 async function dispatch(type){
  let work;
  handlers[type]({waitUntil(promise){work=promise;}});
  await work;
 }
 await assert.rejects(dispatch('install'),/Offline shell asset unavailable/);
 assert.equal(cacheNames.has(currentCache),true);
 assert.equal(waiting,false);
 failStaging=false;
 await dispatch('install');
 assert.notEqual(staged.name,currentCache,'installation must never rewrite the currently active shell');
 assert.equal(cacheNames.has(currentCache),true);
 assert.equal(waiting,true);
 assert.ok(staged.requests.every(request=>request.cache==='reload' && request.redirect==='error'));
 await dispatch('activate');
 assert.deepEqual(Array.from(cacheNames),[staged.name]);
});


test('synthetic Beta update UI requires explicit verified stage, rollback and interrupted-selection recovery',()=>{
 const root=path.join(__dirname,'../distribution/site/web-preview');
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const setup=fs.readFileSync(path.join(root,'setup.mjs'),'utf8');
 const sw=fs.readFileSync(path.join(root,'sw.js'),'utf8');
 for(const id of ['checkBeta','installBeta','rollbackBeta','recoverOriginal']){
  assert.match(html,new RegExp('id="'+id+'"[^>]*disabled'));
  assert.match(setup,new RegExp("\\$\\('"+id+"'\\)\\.addEventListener"));
 }
 assert.match(html,/Dealership Workspace.*Beta/);
 assert.match(setup,/requireWorkspaceUpdate/);
 assert.match(setup,/fetchVerifiedPinnedBeta/);
 assert.match(setup,/stageVerifiedBetaBrowserSoftware/);
 assert.match(setup,/activateStagedBrowserSoftware/);
 assert.match(setup,/rollbackBrowserSoftware/);
 assert.match(setup,/recoverOriginalBrowserSoftware/);
 assert.match(setup,/verifyActiveBetaShell/);
 assert.match(setup,/MOONDOG_PREVIEW_SHELL_PROBE/);
 assert.match(sw,/MOONDOG_PREVIEW_SHELL_PROOF/);
 assert.match(setup,/selection=await inspectActiveBrowserSoftware/);
 assert.match(setup,/if\(selection\&\&\(selection.originalVersion/);
 assert.match(sw,/const CACHE=CACHE_PREFIX\+'v20'/);
 assert.match(sw,/verified_beta_transport\.mjs/);
 assert.doesNotMatch(sw,/cache\.put\(|Workspace\/data/);
 assert.doesNotMatch(setup,/showDirectoryPicker|showSaveFilePicker|cache\.put/);
});



test('active worker refuses to attest an evicted or partially missing shell',async()=>{
 const vm=require('node:vm');
 const worker=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/sw.js'),'utf8');
 const source=worker.replace(/^import .*;$/m,'');
 const listeners={};
 const cached=new Set();
 const scope='https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/web-preview/';
 const env={
  URL,
  self:{registration:{scope},addEventListener(name,fn){listeners[name]=fn;}},
  caches:{open:async()=>({keys:async()=>[...cached].map(url=>({url}))})}
 };
 vm.runInNewContext(source+';globalThis.expected=shellUrls',env);
 const probe=async()=>{
  let reply,pending;
  listeners.message({data:{type:'MOONDOG_PREVIEW_SHELL_PROBE'},
   ports:[{postMessage:value=>{reply=value;}}],waitUntil(work){pending=work;}});
  await pending;return reply;
 };
 assert.equal((await probe()).complete,false,'A version string alone cannot attest an empty cache');
 assert.equal((await probe()).type,'MOONDOG_PREVIEW_SHELL_PROOF');
 assert.equal((await probe()).cache,'moondog-synthetic-preview-shell-v20');
 let unrelatedWork=false;
 listeners.message({data:{type:'UNRELATED'},ports:[{postMessage:()=>{throw Error('Unexpected reply');}}],
  waitUntil(){unrelatedWork=true;}});
 assert.equal(unrelatedWork,false,'Unrelated messages must not advertise update authority');
 for(const url of env.expected)cached.add(url);
 assert.equal((await probe()).complete,true,'Every executable shell resource is present');
 cached.delete(env.expected[2]);
 assert.equal((await probe()).complete,false,'One missing module makes the shell incomplete');
});

test('setup rebuilds a missing shell once and requires new completeness evidence',async()=>{
 const vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/setup.mjs'),'utf8');
 const start=source.indexOf('async function registerPreviewWorker(){'),end=source.indexOf('async function offerExistingPreview(){',start);
 const calls=[];
 const pageUrl='https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/web-preview/index.html';
 const worker={state:'activated',addEventListener(){},removeEventListener(){}};
 const serviceWorker={controller:worker,async register(script){
  calls.push(script);worker.scriptURL=new URL(script,pageUrl).href;return {active:worker};
 }};
 let checks=0;
 const register=vm.runInNewContext(source.slice(start,end)+';registerPreviewWorker',{
  navigator:{serviceWorker},location:{href:pageUrl},URL,crypto:{randomUUID:()=>randomUUID()},
  setTimeout:()=>1,clearTimeout(){},
  verifyActiveBetaShell:async()=>{
   if(++checks===1)throw Object.assign(Error('missing files'),{code:'MOONDOG_OFFLINE_SHELL_INCOMPLETE'});
  }
 });
 await register();
 assert.equal(calls.length,2);
 assert.equal(calls[0],'./sw.js');
 assert.match(calls[1],/^\.\/sw\.js\?restore=[0-9a-f-]+$/);
 assert.equal(checks,2,'A repaired worker must prove the reinstalled shell before setup resumes');
});

test('offline incomplete shell refuses readiness without starting a network repair',async()=>{
 const vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/setup.mjs'),'utf8');
 const start=source.indexOf('async function registerPreviewWorker(){'),end=source.indexOf('async function offerExistingPreview(){',start);
 const worker={state:'activated',addEventListener(){},removeEventListener(){}};
 const calls=[];
 const missing=Object.assign(Error('missing cached public module'),{code:'MOONDOG_OFFLINE_SHELL_INCOMPLETE'});
 const register=vm.runInNewContext(source.slice(start,end)+';registerPreviewWorker',{
  navigator:{onLine:false,serviceWorker:{controller:worker,async register(script){calls.push(script);return {active:worker};}}},
  setTimeout:()=>1,clearTimeout(){},verifyActiveBetaShell:async()=>{throw missing;}
 });
 await assert.rejects(register(),error=>error===missing);
 assert.deepEqual(calls,['./sw.js'],'Offline cache loss must never start a replacement worker or claim repaired readiness');
});

test('browser startup waits for canonical readiness, connects once, and leaves refusals under user control',()=>{
 const vm=require('node:vm');
 const handlers={};let observe,disconnected=false,clicks=0;
 const button={disabled:true,hidden:false,click(){clicks++;}};
 const watch={textContent:''};
 const setupNote={textContent:'Open Service Operations Dashboard: 00 - OPEN DASHBOARD.html · Add reports: 01 - DROP REPORTS HERE'};
 const inboxNote={textContent:'Or place reports in “01 - DROP REPORTS HERE”. Service Operations Dashboard checks them automatically.'};
 const setupRoot={querySelectorAll(){return [setupNote];}};
 const dailyRoot={querySelectorAll(){return [inboxNote];}};
 const status={textContent:'No reusable saved folder was found. Choose the Service Operations Dashboard working folder.'};
 const make=()=>({style:{},setAttribute(){},append(){}});
 const document={currentScript:{src:'https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/web-preview/bridge.js'},
  addEventListener(name,fn){handlers[name]=fn;},createElement:make,head:{append(){}},body:{style:{},append(){}},
  getElementById(id){return id==='connectButton'?button:id==='folderWatchStatus'?watch:id==='status'?status:id==='view-setup'?setupRoot:id==='dailyTools'?dailyRoot:null;}};
 const route=`https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/web-preview/store/${randomUUID()}/${'0'.repeat(64)}/0.10.17/index.html`;
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/bridge.js'),'utf8'),{
  document,window:{addEventListener(){}},location:new URL(route),navigator:{},URL,AbortController,
  MutationObserver:class{constructor(fn){observe=fn;}observe(){}disconnect(){disconnected=true;}}
 });
 handlers.DOMContentLoaded();assert.match(setupNote.textContent,/Complete setup below/);assert.doesNotMatch(setupNote.textContent,/00 - OPEN/);
 assert.match(inboxNote.textContent,/while MoonDog is open and resume when you reopen it/);
 assert.equal(clicks,0,'Never connect before the canonical handler is ready');
 button.disabled=false;observe();assert.equal(clicks,1);
 observe();observe();assert.equal(clicks,1,'A refused lock or failed connect must not trigger automatic retries');
 assert.equal(button.hidden,false,'Keep recovery available until the real Workspace is watching');
 watch.textContent='REPORT INBOX WATCHING · verified';observe();
 assert.equal(button.hidden,true);assert.equal(disconnected,true);
 assert.equal(status.textContent,'Browser-private Workspace connected and verified.');
});

test('new entry waits for replacement worker control and shell proof before accepting a saved Workspace',async()=>{
 const vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/setup.mjs'),'utf8');
 const start=source.indexOf('async function registerPreviewWorker(){'),end=source.indexOf('async function offerExistingPreview(){',start);
 const old={state:'activated'},listeners={},controlListeners={};
 const next={state:'installing',addEventListener(type,fn){listeners[type]=fn;},removeEventListener(type){delete listeners[type];}};
 const workers={controller:old,register:async()=>({active:old,installing:next}),
  addEventListener(type,fn){controlListeners[type]=fn;},removeEventListener(type){delete controlListeners[type];}};
 let proof=0,finished=false;
 const register=vm.runInNewContext(source.slice(start,end)+';registerPreviewWorker',{
  navigator:{serviceWorker:workers},setTimeout:()=>1,clearTimeout(){},
  verifyActiveBetaShell:async()=>{assert.equal(workers.controller,next);proof++;}
 });
 const pending=register().then(()=>{finished=true;});
 await new Promise(setImmediate);assert.equal(finished,false,'An old active worker must not satisfy new shell readiness');
 next.state='activated';listeners.statechange();
 await new Promise(setImmediate);assert.equal(finished,false,'Activation alone must not authorize the new app');
 workers.controller=next;controlListeners.controllerchange();await pending;
 assert.equal(proof,1);assert.equal(finished,true);
});

test('versioned entry script and native manifest bypass old shell URLs and remain available offline',()=>{
 const vm=require('node:vm'),root=path.join(__dirname,'../distribution/site/web-preview');
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),sw=fs.readFileSync(path.join(root,'sw.js'),'utf8');
 const context={self:{registration:{scope:'https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/web-preview/'},addEventListener(){}},URL};
 vm.runInNewContext(sw.replace(/^import .*;$/m,'')+';globalThis.shell=PUBLIC_SHELL',context);
 const version=sw.match(/const CACHE=CACHE_PREFIX\+'v([0-9]+)'/)[1];
 const bridge=fs.readFileSync(path.join(root,'bridge.js'),'utf8'),landing=fs.readFileSync(path.join(root,'../index.html'),'utf8');
 assert.ok(bridge.includes('./app.webmanifest?v='+version),'Dashboard manifest must use the current offline URL');
 assert.ok(landing.includes('href="./local-install.html"'),'Landing must use the local-folder installer');
 assert.ok(sw.includes("'./setup.mjs?v="+version+"'"),'The legacy PWA shell still has its matching immutable version');
 const refs=[html.match(/<script type="module" src="([^"]+)"/)[1],html.match(/rel="manifest" href="([^"]+)"/)[1]];
 for(const ref of refs){assert.equal(new URL(ref,context.self.registration.scope).searchParams.get('v'),version);assert.ok(context.shell.includes(ref),'Exact entry URL must be staged for offline launch: '+ref);}
});


test('primary website install is never blocked by an unanswered native PWA prompt',async()=>{
 const vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/setup.mjs'),'utf8');
 const start=source.indexOf("$('installFromWeb').addEventListener('click',");
 const end=source.indexOf("$('prepareBackup').addEventListener(",start);
 assert.ok(start>0&&end>start,'Production website install handler must be present');
 assert.match(source,/\$\('installEdge'\)\.addEventListener\('click',async\(\)=>\{/,
  'Native Edge install must remain a separate, opt-in action');
 let handler=null,installCalls=0,nativePromptCalls=0;
 const never=new Promise(()=>{});
 const installPrompt={prompt(){nativePromptCalls++;return never;},userChoice:never};
 const readSiteBytes=()=>new Uint8Array([1]);
 const installPreview=async reader=>{
  assert.strictEqual(reader,readSiteBytes);
  installCalls++;
 };
 const $=id=>({addEventListener(type,fn){if(id==='installFromWeb'&&type==='click')handler=fn;}});
 vm.runInNewContext(source.slice(start,end),{$,installPrompt,readSiteBytes,installPreview,websiteAvailable:true});
 assert.equal(typeof handler,'function');
 const completed=await Promise.race([
  Promise.resolve(handler()).then(()=>true),
  new Promise(resolve=>setImmediate(()=>resolve(false)))
 ]);
 assert.equal(completed,true,'Primary install must not wait for an unanswered browser installation prompt');
 assert.equal(installCalls,1,'The production verified installation must start immediately');
 assert.equal(nativePromptCalls,0,'The main installation must not open the separate OS prompt');
});

test('website restore refuses a different saved store before downloading software',async()=>{
 const {install,readCount,messages}=browserSetupFixture({storeId:'saved-store'});
 await install({sourceStoreId:'other-store'});
 assert.equal(readCount(),0,'Foreign recovery must stop before downloading software');
 assert.match(messages.at(-1),/belongs to a different store/i);
 await install({sourceStoreId:'saved-store'});
 assert.equal(readCount(),1,'A matching recovery should reach the verified software download');
 const restored=browserSetupFixture({storeId:'replacement',workspaceId:'original-store'});
 await restored.install({sourceStoreId:'original-store'});
 assert.equal(restored.readCount(),1,'The original receipt remains usable after restoring the same Workspace');
 await restored.install({sourceStoreId:'other-store',backup:{workspaceId:'other-store'}});
 assert.equal(restored.readCount(),1,'A foreign backup still cannot begin recovery');
});

test('website setup uses one lock across tabs before creating a store',async()=>{
 const held=new Set();
 const locks={async request(name,options,run){
  assert.equal(options.mode,'exclusive');
  assert.equal(options.ifAvailable,true);
  if(held.has(name))return run(null);
  held.add(name);
  try{return await run({name});}finally{held.delete(name);}
 }};
 const first=browserSetupFixture(null,locks),second=browserSetupFixture(null,locks);
 let unblock,signalStarted;
 const started=new Promise(resolve=>{signalStarted=resolve;});
 const pending=first.install(undefined,()=>new Promise((_,reject)=>{
  unblock=()=>reject(new Error('controlled end'));
  signalStarted();
 }));
 await started;
 try{
  await second.install();
  assert.equal(second.readCount(),0,'The second tab must not stage another store');
  assert.match(second.messages.at(-1),/another MoonDog window/i);
 }finally{
  unblock();
  await pending;
 }
 await second.install();
 assert.equal(second.readCount(),1,'An interrupted attempt must release the lock for a retry');
});

function browserSetupFixture(saved,locks={request:async(name,opts,run)=>run({name})},readiness=Promise.resolve()){
 const vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/setup.mjs'),'utf8');
 const start=source.indexOf('async function installPreview(');
 const end=source.indexOf('async function readSiteBytes(',start);
 assert.ok(start>0&&end>start,'Production install and recovery handler must be present');
 const messages=[],elements=new Map();
 let reads=0;
 const $=id=>{
  if(!elements.has(id))elements.set(id,{checked:true});
  return elements.get(id);
 };
 const install=vm.runInNewContext(source.slice(start,end)+';installPreview',{
  selectedWorkspaceMode:()=>"synthetic",$,busy:false,release:{version:'0.10.17'},websiteAvailable:true,activePreview:null,PREVIOUS:'saved',shellReady:readiness,offlineShellError:null,
  localStorage:{getItem:()=>JSON.stringify(saved)},
  navigator:{storage:{getDirectory(){}},locks,serviceWorker:{}},
  status:message=>messages.push(message)
 });
 return {messages,readCount:()=>reads,install:(recovery,run)=>{
  return install(async()=>{
   reads++;
   if(run)return run();
   throw new Error('controlled end');
  },recovery);
 }};
}

test('browser capacity preflight refuses known insufficient quota before staging',async()=>{
 const vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/setup.mjs'),'utf8');
 const start=source.indexOf('async function requireBrowserCapacity('),end=source.indexOf('async function installPreview(',start);
 const check=vm.runInNewContext(source.slice(start,end)+';requireBrowserCapacity');
 await assert.rejects(check({estimate:async()=>({usage:1200,quota:1201})},65536),/storage quota.*insufficient space/);
 await assert.rejects(check({estimate:async()=>({usage:0,quota:0})},1),/storage quota.*insufficient space/);
 await check({estimate:async()=>({usage:1200,quota:1000000})},65536);
 await check({estimate:async()=>({usage:1200})},65536);
 await check({},65536);
 assert.ok(source.indexOf('await requireBrowserCapacity(navigator.storage')<source.indexOf('const {identity}=await createEmptyStore'),
  'Quota refusal must precede any replacement store allocation');
});

test('failed offline shell prevents software download or Workspace creation',async()=>{
 const readiness=Promise.reject(Error('Offline shell incomplete'));
 const fixture=browserSetupFixture(null,undefined,readiness);
 await fixture.install();
 assert.equal(fixture.readCount(),0,'Readiness must precede all installation/recovery staging');
 assert.match(fixture.messages.at(-1),/Offline shell incomplete/);
});

test('offline shell failure settles existing-preview discovery without an unhandled rejection',async()=>{
 const vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/setup.mjs'),'utf8');
 const start=source.indexOf('let offlineShellError=null;'),end=source.indexOf('let release=null;',start);
 assert.ok(start>0&&end>start);
 const elements=new Map(),messages=[];let offered=0;
 const $=id=>{if(!elements.has(id))elements.set(id,{disabled:false});return elements.get(id);};
 const result=vm.runInNewContext(source.slice(start,end)+';({existingPreview,getError:()=>offlineShellError})',{
  $,registerPreviewWorker:async()=>{throw Error('Missing cached module');},
  offerExistingPreview:async()=>{offered++;},status:(...args)=>messages.push(args)
 });
 assert.equal(await result.existingPreview,false);
 assert.equal(offered,0,'Incomplete shell cannot offer a saved app as ready');
 assert.match(result.getError().message,/Missing cached module/);
 assert.equal($('installFromWeb').disabled,true);assert.equal($('restoreBackup').disabled,true);
 assert.match(messages.at(-1)[0],/Reconnect and reopen/);
});
test('browser Guided Setup uses the canonical file chooser once without parsing or writing reports',()=>{
 const vm=require('node:vm'),source=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/bridge.js'),'utf8');
 const start=source.indexOf('    function browserInstructions(){'),end=source.indexOf('    browserInstructions();',start);
 const created=[],note={textContent:'Copy your Service Advisor Performance Report (.xlsx) into 01 - DROP REPORTS HERE, then click Find report.'};
 let renderCalls=0,chooserCalls=0,ready=false;
 const picker={click(){chooserCalls++;}},refresh={closest:()=>({querySelectorAll:()=>[note]}),before(button){assert.equal(button.id,'browserChooseSapr');}};
 const document={getElementById(id){return id==='setupSaprRefresh'?refresh:created.find(e=>e.id===id)||null;},
  createElement(tag){assert.equal(tag,'button');const element={handlers:{},addEventListener(type,handler){this.handlers[type]=handler;}};created.push(element);return element;},
  querySelector(selector){assert.equal(selector,'#dailyTools input[type=file]');return ready?picker:null;}};
 const window={__moondogDailyUI:{renderTools(category){assert.equal(category,'imports');renderCalls++;ready=true;}}};
 const run=vm.runInNewContext(source.slice(start,end)+';browserInstructions',{document,window,active:{workspaceMode:'synthetic'},copyRoots:new WeakSet(),copyObserver:{observe(){}}});
 run();run();assert.equal(created.length,1,'Repeated render must not duplicate the chooser');assert.equal(renderCalls,0);assert.equal(chooserCalls,0);
 assert.doesNotMatch(note.textContent,/01 - DROP REPORTS HERE/);created[0].handlers.click();assert.equal(renderCalls,1);assert.equal(chooserCalls,1);assert.equal(picker.accept,'.xlsx');
});
test('restored history pages re-enter current software authority and disposed pages reject connection',async()=>{
 const vm=require('node:vm'),handlers={};let destination=null;
 const route=new URL(`https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/web-preview/store/${randomUUID()}/${'0'.repeat(64)}/0.10.17/index.html`);
 const window={addEventListener(type,handler){handlers[type]=handler;}},document={currentScript:{src:'https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/web-preview/bridge.js'},addEventListener(){}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/bridge.js'),'utf8'),{window,document,navigator:{},URL,AbortController,location:{pathname:route.pathname,replace(url){destination=url;}}});
 handlers.pageshow({persisted:false});assert.equal(destination,null);handlers.pageshow({persisted:true});assert.equal(destination,'https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/web-preview/index.html');
 handlers.pagehide();await assert.rejects(window.showDirectoryPicker({id:'moondog-operations',mode:'readwrite'}),/session is closed/);
});
test('saved-report settings dispose private URLs and reload cached history before reusing a closed session',()=>{
 const vm=require('node:vm'),source=fs.readFileSync(path.join(__dirname,'../distribution/site/web-preview/setup.mjs'),'utf8'),handlers={},revoked=[];let reloads=0;
 const start=source.indexOf('const reportLifecycle='),end=source.indexOf("$('loadReports').addEventListener",start);assert.ok(start>0&&end>start);
 const context=vm.createContext({AbortController,window:{addEventListener(type,handler){handlers[type]=handler;}},URL:{revokeObjectURL(url){revoked.push(url);}},location:{reload(){reloads++;}}});
 vm.runInContext(source.slice(start,end)+';globalThis.lifecycle=reportLifecycle;reportUrls.add("blob:synthetic-private-report");',context);
 handlers.pageshow({persisted:false});assert.equal(reloads,0);handlers.pagehide();assert.equal(context.lifecycle.signal.aborted,true);assert.deepEqual(revoked,['blob:synthetic-private-report']);handlers.pageshow({persisted:true});assert.equal(reloads,1);
});
