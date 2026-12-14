const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "assets/moondog-update-settings.js"), "utf8");
function harness({health={add:[],replace:[],delete:[],unchanged:[],rejected:[]},authority="verified",permission="granted",confirm=true,repairStatus="installed",rootSwap=false}={}) {
  const listeners=new Map(), fields=new Map(), events=[];
  const missing=()=>Object.assign(new Error("missing"),{name:"NotFoundError"});
  const workspace={kind:"directory",getDirectoryHandle:async()=>{throw missing();}};
  const app={kind:"directory",isSameEntry:async other=>other===app,
    getDirectoryHandle:async name=>name==="Workspace"?workspace:Promise.reject(missing()),
    getFileHandle:async name=>name==="index.html"?{kind:"file"}:Promise.reject(missing())};
  const root={name:"Synthetic Store",kind:"directory",resolve:async target=>target===app?["System Files"]:null,
    getDirectoryHandle:async name=>name==="System Files"?app:Promise.reject(missing()),getFileHandle:async()=>{throw missing();}};
  let plans=0;
  const field=id=>{if(!fields.has(id))fields.set(id,{textContent:"",disabled:false,hidden:false,value:"",style:{},setAttribute(){},removeAttribute(){},addEventListener:(type,fn)=>listeners.set(id+":"+type,fn)});return fields.get(id);};
  const card={innerHTML:"",querySelector:s=>field(s.slice(1))};
  const context=vm.createContext({
    MoonDogInstalledVersion:"0.10.17", __moondogSettingsModel:{applicationRoot:root},
    __moondogMaintenance:{runtimePaths:["assets/app.js"]},
    MoonDogPackageVerification:{verify:async options=>{events.push(["authority",options.version]);return authority==="verified"?{status:"verified",version:options.version,channel:"stable",sha256:"a".repeat(64),minimumCompatibleVersion:"0.10.9",migrationRequired:false}:{status:authority};}},
    MoonDogPackagePlan:{dryRun:async options=>{events.push(["inspect",options.appDirectoryHandle]);plans++;if(rootSwap&&plans===1)context.__moondogSettingsModel.applicationRoot={name:"Other Store"};return plans===1?health:{add:[],replace:[],delete:[],unchanged:[],rejected:[]};}},
    MoonDogUpdateInstall:{listBackups:async()=>[],apply:async options=>{events.push(["repair",options]);return{status:repairStatus,version:"0.10.17"};}},
    MoonDogUpdateCheck:{check:async()=>{events.push(["newer-check"]);return{status:"up-to-date",version:"0.10.17",channel:"stable"};}},
    document:{getElementById:id=>id==="view-settings"?{querySelector:()=>({append(){}})}:null,createElement:()=>card,addEventListener(){}},
    localStorage:{getItem:()=>JSON.stringify({channel:"beta",lastCheck:new Date().toISOString()}),setItem(){}},
    confirm:()=>confirm,Date,setTimeout(){},setInterval(){},addEventListener(){},requestAnimationFrame:fn=>fn()
  });
  context.__moondogSettingsModel={applicationRoot:root};
  vm.runInContext(source,context);
  return {events,fields,listeners,root,app,async check(){await listeners.get("checkMoonDogUpdate:click")();}};
}

test("healthy installation is checked before newer-version lookup",async()=>{
  const h=harness();await h.check();
  assert.deepEqual(h.events.map(e=>e[0]),["authority","inspect","newer-check"]);
});
test("damaged and missing software require consent, repair, byte recheck, then update lookup",async()=>{
  for(const health of [{add:["assets/missing.js"],replace:[],delete:[],unchanged:[],rejected:[]},
    {add:[],replace:["assets/app.js"],delete:[],unchanged:[],rejected:[]}]){
    const h=harness({health});await h.check();
    assert.deepEqual(h.events.map(e=>e[0]),["authority","inspect","repair","inspect","newer-check"]);
    const repair=h.events.find(e=>e[0]==="repair")[1];
    assert.equal(repair.confirmed,true);assert.equal(repair.appDirectoryHandle,h.app);
    assert.equal(repair.workspaceDirectoryHandle,h.root);
  }
});
test("unknown installed version authority fails closed before version lookup",async()=>{
  const h=harness({authority:"rejected"});await h.check();
  assert.deepEqual(h.events.map(e=>e[0]),["authority"]);
  assert.match(h.fields.get("updateStatus").textContent,/no trusted software inventory/);
});
test("denied read permission fails health inspection before version lookup",async()=>{
  const h=harness({permission:"denied",health:{add:[],replace:[],delete:[],unchanged:[],rejected:[{reason:"permission-required"}]}});await h.check();
  assert.deepEqual(h.events.map(e=>e[0]),["authority","inspect"]);
  assert.equal(h.events.some(e=>e[0]==="newer-check"),false);
});
test("wrong-store repair refusal stops before update lookup",async()=>{
  const h=harness({health:{add:["assets/app.js"],replace:[],delete:[],unchanged:[],rejected:[]},repairStatus:"recovery-required"});await h.check();
  assert.deepEqual(h.events.map(e=>e[0]),["authority","inspect","repair"]);
  assert.equal(h.events.some(e=>e[0]==="newer-check"),false);
});
test("selected-store swap during inspection cannot redirect or trigger an update",async()=>{
  const h=harness({health:{add:["assets/app.js"],replace:[],delete:[],unchanged:[],rejected:[]},rootSwap:true});await h.check();
  assert.deepEqual(h.events.map(e=>e[0]),["authority","inspect"]);
  assert.equal(h.events.some(e=>e[0]==="newer-check"),false);
});
