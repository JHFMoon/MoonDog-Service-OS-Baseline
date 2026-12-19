(function(root,factory){ const api=factory(typeof module==="object"&&module.exports?require("../assets/local-store-intake.js"):root.ServiceLaneLocalStoreIntake);if(typeof module==="object"&&module.exports)module.exports=api;else root.ServiceLaneStoreSync=api;})(globalThis,function(intake){"use strict";
const {catalog,chooseStore,prepareImport}=intake;
const HOUR=3600000;
function normalizeSite(input){
 if(typeof input!=="string"||input.length>2048)throw Error("Enter an HTTPS site");
 const url=new URL(input.trim());
 if(url.protocol!=="https:"||url.username||url.password||url.hash)throw Error("Enter an HTTPS site");
 return url.href;
}
// Source adapter is provisioned for an approved site and chooses extraction;
// the configured website itself is not a script or a trusted permission grant.
function makeStoreSync({loadDirectory,readStore,saveIdentity,saveRecords,policy,onStatus=()=>{},setTimer=setTimeout,clearTimer=clearTimeout}){
 let current=null;
 const active=s=>s===current&&!s.abort.signal.aborted;
 function close(){
  const s=current;current=null;
  s?.abort.abort();if(s?.timer!==undefined)clearTimer(s.timer);
 }
 function schedule(s,run){if(active(s))s.timer=setTimer(()=>{s.timer=undefined;void run();},HOUR);}
 function report(s,status){void Promise.resolve().then(()=>{if(active(s))return onStatus(status);}).catch(()=>{});}
 async function refresh(s){
  if(!active(s))return {status:"closed"};
  try {
   const packet=await readStore({site:s.site,sourceId:s.identity.sourceId,storeId:s.identity.storeId,signal:s.abort.signal});
   if(!active(s))return {status:"closed"};
   const result=prepareImport(packet,s.identity,policy());
   await saveRecords(result,{signal:s.abort.signal,isCurrent:()=>active(s)});
   if(active(s))report(s,"synced"); return {status:active(s)?"synced":"closed"};
  } catch {if(active(s))report(s,"sync-unavailable");return {status:active(s)?"sync-unavailable":"closed"};}
  finally {schedule(s,()=>refresh(s));}
 }
 async function open({site,remembered}){
  close();
  const s={site:normalizeSite(site),abort:new AbortController(),timer:undefined,phase:"loading"};
  current=s;
  return load(s,remembered);
 }
 async function load(s,remembered){
  if(!active(s))return {status:"closed"};
  if(remembered&&remembered.site!==s.site){close();return {status:"identity-mismatch"};}
  try{
   const directory=await loadDirectory({site:s.site,signal:s.abort.signal});
   if(!active(s))return {status:"closed"};
   const choices=catalog(directory);
   if(remembered){
    if(remembered.sourceId!==choices.sourceId||!choices.stores.some(store=>store.storeId===remembered.storeId)){
     close();return {status:"identity-mismatch"};
    }
    s.identity=chooseStore(directory,remembered.storeId);s.phase="set";
    return { ...await refresh(s), configured:true };
   }
   s.directory={version:1,...choices};s.phase="choose";
   return {status:"choose-store",stores:choices.stores.map(x=>({...x}))};
  }catch{
   if(!active(s))return {status:"closed"};
   if(!remembered){close();return {status:"source-unavailable"};}
   report(s,"sync-unavailable");schedule(s,()=>load(s,remembered));
   return {status:"sync-unavailable",configured:true};
  }
 }
 async function select(storeId){
  const s=current;if(!active(s??{})||s.phase!=="choose")return {status:"not-choosing"};
  let identity;
  try{identity=chooseStore(s.directory,storeId);}catch{return {status:"unknown-store"};}
  s.phase="saving";
  try{await saveIdentity({site:s.site,...identity},{signal:s.abort.signal,isCurrent:()=>active(s)});}
  catch{if(active(s))s.phase="choose";return {status:active(s)?"not-saved":"closed"};}
  if(!active(s))return {status:"closed"};
  s.directory=null;s.identity=identity;s.phase="set";
  return {...await refresh(s),configured:true};
 }
 return {open,select,close};
}
return {makeStoreSync,HOUR}; });
