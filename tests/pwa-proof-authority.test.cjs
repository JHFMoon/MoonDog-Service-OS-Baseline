"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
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

test("the PR workflow builds an isolated preview while publication proof stays on Pages",()=>{
 const workflow=fs.readFileSync(path.join(__dirname,"../.github/workflows/pwa-acceptance.yml"),"utf8");
 assert.match(workflow,/mode=isolated-pr/);
 assert.match(workflow,/cp -R distribution\/site \.pwa-pr-preview/);
 assert.match(workflow,/http:\/\/127\.0\.0\.1:4173\//);
 assert.match(workflow,/https:\/\/jhfmoon\.github\.io\/MoonDog-Service-OS-Baseline\//);
 assert.match(workflow,/github\.event_name != 'pull_request'/);
});
