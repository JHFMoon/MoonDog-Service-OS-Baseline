(function(root,factory){
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;else root.ServiceLaneStoreCache=api;
})(globalThis,function(){
  "use strict";
  const path=["data","local-store-snapshot.json"];
  const key=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,64}$/.test(v);
  const civil=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const instant=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
  function validate(identity,records){
    if(!key(identity?.sourceId)||!key(identity.storeId)||!Array.isArray(records)||!records.length||records.length>100000)throw Error("Invalid store snapshot");
    const seen=new Set();
    return records.map(row=>{
      if(!key(row?.metric)||!civil(row.periodEnd)||!["actual","plan","forecast"].includes(row.kind)||
         typeof row.value!=="number"||!Number.isFinite(row.value))throw Error("Invalid store snapshot");
      const k=[row.metric,row.periodEnd,row.kind].join(":");
      if(seen.has(k))throw Error("Invalid store snapshot");
      seen.add(k);return {metric:row.metric,periodEnd:row.periodEnd,kind:row.kind,value:row.value};
    });
  }
  function createStoreCache({readJson,writeJson,isCurrent,now=()=>new Date().toISOString()}){
    let tail=Promise.resolve();
    async function load(identity){
      if(!isCurrent())throw Error("Workspace changed");
      const stored=await readJson(path,null);
      if(!isCurrent())throw Error("Workspace changed");
      if(!stored||stored.version!==1||stored.sourceId!==identity?.sourceId||stored.storeId!==identity?.storeId||!instant(stored.syncedAt))return null;
      try{
        return {sourceId:stored.sourceId,storeId:stored.storeId,syncedAt:stored.syncedAt,records:validate(identity,stored.records)};
      }catch{return null;}
    }
    function save(identity,candidate,{signal,isCurrent:owns=()=>true}={}){
      const guard=()=>isCurrent()&&owns()&&!signal?.aborted;
      const run=async()=>{
        if(!guard())throw Error("Workspace changed");
        if(identity?.sourceId!==candidate?.sourceId||identity?.storeId!==candidate?.storeId)throw Error("Wrong store snapshot");
        const records=validate(identity,candidate.records),syncedAt=now();
        if(!instant(syncedAt))throw Error("Invalid sync timestamp");
        const previous=await load(identity);if(!guard())throw Error("Workspace changed");
        if(previous){
          const periods=new Map();
          for(const row of previous.records){
            const k=row.metric+":"+row.kind;
            const value=periods.get(k);if(!value||row.periodEnd>value)periods.set(k,row.periodEnd);
          }
          const fresh=new Map();
          for(const row of records){
            const k=row.metric+":"+row.kind;
            const value=fresh.get(k);if(!value||row.periodEnd>value)fresh.set(k,row.periodEnd);
          }
          for(const [k,latest] of periods)if(!fresh.has(k)||fresh.get(k)<latest)throw Error("Incomplete or older snapshot");
        }
        // The existing durable write adapter must re-check guard at its commit point.
        await writeJson(path,{version:1,sourceId:identity.sourceId,storeId:identity.storeId,syncedAt,records},{signal,isCurrent:guard});
        if(!guard())throw Error("Workspace changed");
        return {sourceId:identity.sourceId,storeId:identity.storeId,syncedAt,records};
      };
      const work=tail.then(run);tail=work.catch(()=>{});return work;
    }
    return {load,save};
  }
  function viewSnapshot(snapshot,syncStatus){
    if(!snapshot)return {state:"no-saved-data",asOf:null,lastSuccessfulSync:null};
    const dates=snapshot.records.map(row=>row.periodEnd).sort();
    return {state:syncStatus==="synced"?"current":"saved-copy",asOf:dates.at(-1)??null,lastSuccessfulSync:snapshot.syncedAt};
  }
  return {createStoreCache,viewSnapshot};
});
