"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const app=fs.readFileSync(path.join(__dirname,"..","assets","app.js"),"utf8");
const start=app.indexOf('    const fullChecks=document.createElement("details"),checksTitle=document.createElement("summary"),checksList=document.createElement("ul");');
const marker="    ui.moondogNeeds.append(fullChecks);";
const markerAt=app.indexOf(marker,start);
assert.ok(start>=0&&markerAt>start,"production Home health disclosure exists");
const production=app.slice(start,markerAt+marker.length);

test("Home's full data health disclosure does no duplicate source lookups while closed",()=>{
  let checks=0,sourceLookups=0;
  const element=()=>({children:[],handlers:{},textContent:"",open:false,
    append(...items){this.children.push(...items);},
    replaceChildren(...items){this.children=[...items];},
    addEventListener(name,handler){this.handlers[name]=handler;}
  });
  const context=vm.createContext({
    document:{createElement:element},
    sourceFreshness:key=>{sourceLookups++;return{key};},
    sourceLineageLabel:()=>"Synthetic source verified",
    ui:{moondogNeeds:element()}
  });
  context.reportNeeds=()=>{checks++;return{
    syntheticA:{label:"Synthetic source A",state:"ready",reason:"Synthetic evidence",actions:[],sourceEvidence:context.sourceFreshness("syntheticA")},
    syntheticB:{label:"Synthetic source B",state:"pending",reason:"Synthetic source needed",actions:["Provide synthetic report"],sourceEvidence:context.sourceFreshness("syntheticB")}
  };};
  vm.runInContext(production,context);
  const disclosure=context.ui.moondogNeeds.children[0];
  assert.equal(checks,0,"closed on-demand health details should not calculate every source during Home render");
  assert.equal(sourceLookups,0,"source health should run only after an explicit open");
  assert.match(disclosure.children[0].textContent,/Open to check sources/);
  disclosure.open=true;
  disclosure.handlers.toggle();
  assert.equal(checks,1);
  assert.equal(sourceLookups,2,"each configured source is checked once when opened");
  assert.match(disclosure.children[0].textContent,/2 source checks/);
  assert.match(disclosure.children[1].children[1].textContent,/Synthetic source B: pending/);
  disclosure.open=false;
  disclosure.handlers.toggle();
  assert.equal(checks,1,"closing does not trigger another health scan");
  disclosure.open=true;
  disclosure.handlers.toggle();
  assert.equal(checks,2,"reopening refreshes the on-demand evidence");
  assert.equal(sourceLookups,4);
});
