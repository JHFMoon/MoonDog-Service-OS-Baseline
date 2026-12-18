"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {catalog,chooseStore,prepareImport}=require("../assets/local-store-intake.js");
const packet=()=>({version:1,sourceId:"test-source",url:"https://report.invalid/",stores:[
 {storeId:"A",name:"Hills",market:"North",private:"discard"},
 {storeId:"B",name:"Hills",market:"South"}
],rows:[
 {storeId:"A",metric:"open_wip",periodEnd:"2026-12-18",kind:"actual",value:0,name:"discard"},
 {storeId:"A",metric:"open_wip",periodEnd:"2026-12-18",kind:"forecast",value:9},
 {storeId:"B",metric:"open_wip",periodEnd:"2026-12-18",kind:"actual",value:300}
]});
const policy={today:"2026-12-18",allowedMetrics:["open_wip"]};
test("catalog only supplies identity; same names in two markets remain distinct",()=>{
 const f=packet();assert.deepEqual(catalog(f),{sourceId:"test-source",stores:[{storeId:"A",name:"Hills",market:"North"},{storeId:"B",name:"Hills",market:"South"}]});
 assert.deepEqual(chooseStore(f,"A"),{sourceId:"test-source",storeId:"A",name:"Hills",market:"North"});
 assert.throws(()=>chooseStore(f,"Hills"));
});
test("only selected store and allowed fields go to candidate; zero and data types are preserved",()=>{
 const f=packet(),c=prepareImport(f,chooseStore(f,"A"),policy);
 assert.deepEqual(c,{sourceId:"test-source",storeId:"A",records:[
  {metric:"open_wip",periodEnd:"2026-12-18",kind:"actual",value:0},
  {metric:"open_wip",periodEnd:"2026-12-18",kind:"forecast",value:9}
 ]});
});
test("future, missing, duplicated, and wrong-source inputs fail without a candidate",()=>{
 const original=packet(),identity=chooseStore(original,"A");
 assert.throws(()=>prepareImport({...original,sourceId:"other"},identity,policy));
 for(const patch of [{periodEnd:"2026-12-19"},{periodEnd:"2026-02-30"},{value:null},{metric:"unknown"},{kind:"other"}]){
  const f=packet();Object.assign(f.rows[0],patch);assert.throws(()=>prepareImport(f,identity,policy));
 }
 assert.throws(()=>prepareImport({...original,rows:[original.rows[0],original.rows[0]]},identity,policy));
 assert.throws(()=>prepareImport({...original,rows:[original.rows[2]]},identity,policy));
 assert.throws(()=>catalog({...original,stores:[original.stores[0],original.stores[0]]}));
});
