"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs");
const {createReader}=require("../assets/local-store-feed.js");
const site="https://fake.invalid/report";
const row={storeId:"A",name:"Hills",market:"North"};
const packet={version:1,sourceId:"fixture",stores:[row]};
const res=(body,mime="application/json")=>new Response(JSON.stringify(body),{headers:{"Content-Type":mime}});
test("only directed requests, no cookies, credentials, referrer, redirect, or preselection metrics",async()=>{
 const calls=[];
 const read=createReader(async(url,opts)=>{calls.push([url,opts]);return url.includes("directory")?res(packet):res({...packet,rows:[{storeId:"A"}]});});
 assert.deepEqual(await read({site}),packet);
 await read({site,storeId:"A",sourceId:"fixture"});
 assert.deepEqual(calls.map(a=>a[0]),[site+"?view=directory",site+"?view=store&store=A"]);
 assert.ok(calls.every(([_,opts])=>opts.credentials==="omit"&&opts.referrerPolicy==="no-referrer"&&opts.redirect==="error"));
 await assert.rejects(createReader(async()=>res({...packet,rows:[]}))({site}),/Directory must not/);
});
test("arbitrary HTML pages and server responses with another store are rejected",async()=>{
 await assert.rejects(createReader(async()=>res({},"text/html"))({site}),/JSON feed/);
 await assert.rejects(createReader(async()=>res({...packet,rows:[{storeId:"B"}]}))({site,storeId:"A",sourceId:"fixture"}),/scope/);
 await assert.rejects(createReader(async()=>{throw Error("not called")})({site:site+"?token=sample"}),/Invalid feed address/);
});
test("app loads Store reporting assets and uses the existing journal guard on writes",()=>{
 const html=fs.readFileSync("index.html","utf8"),app=fs.readFileSync("assets/app.js","utf8");
 for(const file of ["local-store-feed","local-store-setup","local-store-intake","local-store-cache","local-store-sync"]){
  assert.ok(html.indexOf("assets/"+file+".js")>=0&&html.indexOf("assets/"+file+".js")<html.indexOf("assets/app.js"));
  assert.ok(app.match(/const HANDOFF_RUNTIME_PATHS=\[[^;]+;/)[0].includes("assets/"+file+".js"));
 }
 assert.match(html,/id="localStoreSetup"/);assert.match(app,/beforeTargetWrite:safe/);
 assert.match(app,/typeof renderLocalStorePanel==="function"\)renderLocalStorePanel\(\)/);
});
