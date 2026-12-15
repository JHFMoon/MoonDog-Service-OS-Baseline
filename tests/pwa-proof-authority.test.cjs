"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const net=require("node:net");
const {spawn}=require("node:child_process");
const {once}=require("node:events");
const vm=require("node:vm");

const source=fs.readFileSync(path.join(__dirname,"../scripts/smoke_pwa_restart.mjs"),"utf8");
const start=source.indexOf("function isObservedUpdateUrl(");
const end=source.indexOf("const url=new URL('web-preview/'",start);
assert.ok(start>=0&&end>start,"production proof authority parser exists");
const context=vm.createContext({URL});
vm.runInContext(source.slice(start,end)+";this.check=isObservedUpdateUrl;",context);

test("PWA proof observes only its mode-specific site receipt and Baseline package authorities",()=>{
 const check=context.check;
 assert.equal(check("http://127.0.0.1:4173/site-version.json","http://127.0.0.1:4173/","isolated-pr"),true);
 assert.equal(check("https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/site-version.json","https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/","exact-main"),true);
 assert.equal(check("http://example.test/site-version.json","http://example.test/","isolated-pr"),false);
 assert.equal(check("https://jhfmoon.github.io/MoonDog-Service-OS/site-version.json","https://jhfmoon.github.io/MoonDog-Service-OS/","exact-main"),false);
 assert.equal(check("https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS-Baseline/main/updates/manifest.json","http://127.0.0.1:4173/","isolated-pr"),true);
 assert.equal(check("https://raw.githubusercontent.com/JHFMoon/MoonDog-Service-OS/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/updates/manifest.json","http://127.0.0.1:4173/","isolated-pr"),false);
 assert.equal(check("https://raw.githubusercontent.com/other/MoonDog-Service-OS-Baseline/main/updates/manifest.json","https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/","exact-main"),false);
 assert.equal(check("https://evil.example/JHFMoon/MoonDog-Service-OS-Baseline/main/updates/manifest.json","https://jhfmoon.github.io/MoonDog-Service-OS-Baseline/","exact-main"),false);
});

test("fresh PWA proof configures the store through the existing guided setup form",()=>{
 assert.match(source,/locator\('#setupStoreName'\)/);
 assert.match(source,/locator\('#setupStoreCode'\)/);
 assert.match(source,/locator\('#setupStoreSave'\)\.click\(\)/);
 assert.match(source,/getByRole\('button',\{name:'Advisor Performance',exact:true\}\)\.click\(\)/);
 assert.match(source,/SAPR_PERIOD_START/);
 assert.match(source,/SAPR_PERIOD_END/);
 const app=fs.readFileSync(path.join(__dirname,"../assets/app.js"),"utf8");
 assert.match(app,/setupStoreSave/);
 assert.match(app,/setupStoreSave\.addEventListener\("click",\(\)=>run\(saveSetupStoreIdentity\)\)/);
});

test("the PR workflow builds an isolated preview while publication proof stays on Pages",()=>{
 const workflow=fs.readFileSync(path.join(__dirname,"../.github/workflows/pwa-acceptance.yml"),"utf8");
 assert.match(workflow,/mode=isolated-pr/);
 assert.match(workflow,/cp -R distribution\/site \.pwa-pr-preview/);
 assert.match(workflow,/prepare_distribution_vendor\.sh/);
 assert.match(workflow,/verify_distribution_vendor\.py/);
 assert.match(workflow,/build_distribution\.py --vendor-dir/);
 assert.match(workflow,/web-preview\/packages\/moondog-0\.10\.17\.zip/);
 assert.match(workflow,/app\['id'\]='\/web-preview\//,'only the staged loopback fixture gets a loopback install identity');
 assert.match(workflow,/http:\/\/127\.0\.0\.1:4173\//);
 assert.match(workflow,/https:\/\/jhfmoon\.github\.io\/MoonDog-Service-OS-Baseline\//);
 assert.match(workflow,/github\.event_name != 'pull_request'/);
});

test("loopback staging serves the exact SHA receipt, PWA entry, and JavaScript module",async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"moondog-pwa-preview-"));
 const web=path.join(root,"web-preview");fs.mkdirSync(web);
 fs.writeFileSync(path.join(root,"site-version.json"),JSON.stringify({mainSha:"a".repeat(40)}));
 fs.writeFileSync(path.join(web,"index.html"),"<!doctype html><script type=module src=setup.mjs></script>");
 fs.writeFileSync(path.join(web,"setup.mjs"),"export const synthetic=true;");
 const probe=net.createServer();probe.listen(0,"127.0.0.1");await once(probe,"listening");const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 const child=spawn("python3",[path.join(__dirname,"../scripts/serve_pwa_preview.py"),root,"--port",String(port)],{stdio:"ignore"});
 try{
  let response;
  for(let i=0;i<30;i++){try{response=await fetch(`http://127.0.0.1:${port}/site-version.json`);if(response.ok)break;}catch{} await new Promise(resolve=>setTimeout(resolve,100));}
  assert.ok(response?.ok,"loopback preview server starts");
  assert.deepEqual(await response.json(),{mainSha:"a".repeat(40)});
  const entry=await fetch(`http://127.0.0.1:${port}/web-preview/`);assert.equal(entry.status,200);assert.match(entry.headers.get("content-type"),/text\/html/);assert.match(await entry.text(),/setup\.mjs/);
  const module=await fetch(`http://127.0.0.1:${port}/web-preview/setup.mjs`);assert.equal(module.status,200);assert.match(module.headers.get("content-type"),/javascript/);assert.match(await module.text(),/synthetic=true/);
 }finally{child.kill();await once(child,"exit").catch(()=>{});fs.rmSync(root,{recursive:true,force:true});}
});
