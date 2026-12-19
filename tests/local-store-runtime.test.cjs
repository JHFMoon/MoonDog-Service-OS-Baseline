"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),{test}=require("node:test");
const read=p=>fs.readFileSync(path.resolve(__dirname,"..",p),"utf8").replace(/\r\n/g,"\n");
const modules=["intake","cache","sync","setup","feed"].map(x=>"assets/local-store-"+x+".js");

test("installed store reporting runs from an existing rollback-covered app asset",()=>{
 const app=read("assets/app.js");
 const start=app.indexOf("/* BEGIN STORE REPORTING RUNTIME");
 const end=app.indexOf("/* END STORE REPORTING RUNTIME */");
 assert.ok(start>=0&&end>start);
 const bundle=app.slice(start,end);
 for(const p of modules)assert.ok(bundle.includes(read(p).trimEnd()),p+" authoring source drifted from installed runtime");
 const context=vm.createContext({window:{}});
 vm.runInContext(bundle,context);
 assert.equal(typeof context.ServiceLaneLocalStoreIntake.prepareImport,"function");
 assert.equal(typeof context.ServiceLaneStoreCache.createStoreCache,"function");
 assert.equal(typeof context.ServiceLaneStoreSync.makeStoreSync,"function");
 assert.equal(typeof context.ServiceLaneStoreSetup.mount,"function");
 assert.equal(typeof context.ServiceLaneStoreFeed.createReader,"function");
 const catalog=JSON.parse(app.match(/const HANDOFF_RUNTIME_PATHS=(\[[^;]+\]);/)[1]);
 const stableVersion=JSON.parse(read("updates/manifest.json")).stable.version;
 const stable=JSON.parse(read("updates/packages/moondog-"+stableVersion+".json"));
 assert.ok(stable.approvedFiles.includes("assets/app.js"));
 const updatePaths=catalog.filter(p=>p==="index.html"||/^assets\/.+\.(?:css|js|html|json)$/i.test(p));
 assert.deepEqual(updatePaths.sort(),stable.approvedFiles.slice().sort(),"the immutable Stable package can replace every candidate runtime path");
 assert.deepEqual(catalog.filter(p=>modules.includes(p)),[]);
 for(const p of modules)assert.ok(!read("index.html").includes('src="'+p+'"'));
});
