(function(root,factory){
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;else root.ServiceLaneLocalStoreIntake=api;
})(globalThis,function(){
  "use strict";
  const id=value=>typeof value==="string"&&/^[A-Za-z0-9_-]{1,64}$/.test(value);
  const label=value=>typeof value==="string"&&value.trim().length>0&&value.length<=120&&!/[\x00-\x1f\x7f]/.test(value);
  const date=value=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
  const reject=()=>{throw Error("Invalid local store source");};
  function catalog(packet){
    if(packet?.version!==1||!id(packet?.sourceId)||!Array.isArray(packet.stores)||!packet.stores.length||packet.stores.length>2000)reject();
    const seen=new Set(), stores=[];
    for(const item of packet.stores){
      if(!id(item?.storeId)||seen.has(item.storeId)||!label(item.name)||!label(item.market)||/^all(?: stores| markets)?$|^total$/i.test(item.name.trim()))reject();
      seen.add(item.storeId);
      stores.push({storeId:item.storeId,name:item.name.trim(),market:item.market.trim()});
    }
    return {sourceId:packet.sourceId,stores:stores.sort((a,b)=>a.market.localeCompare(b.market)||a.name.localeCompare(b.name)||a.storeId.localeCompare(b.storeId))};
  }
  function chooseStore(packet,storeId){
    const directory=catalog(packet);
    const selected=directory.stores.find(x=>x.storeId===storeId);
    if(!selected)reject();
    return {sourceId:directory.sourceId,...selected};
  }
  function prepareImport(packet,identity,{today,allowedMetrics}={}){
    if(!id(identity?.sourceId)||!id(identity.storeId)||identity.sourceId!==packet?.sourceId||!date(today)||
       !Array.isArray(allowedMetrics)||!allowedMetrics.length||!allowedMetrics.every(id))reject();
    chooseStore(packet,identity.storeId);
    if(!Array.isArray(packet.rows)||packet.rows.length>100000)reject();
    const allowed=new Set(allowedMetrics),seen=new Set(),records=[];
    for(const row of packet.rows){
      if(row?.storeId!==identity.storeId)continue;
      if(!allowed.has(row.metric)||!date(row.periodEnd)||row.periodEnd>today||typeof row.value!=="number"||!Number.isFinite(row.value)||
         !["actual","forecast","plan"].includes(row.kind))reject();
      const key=[row.metric,row.periodEnd,row.kind].join(":");
      if(seen.has(key))reject();seen.add(key);
      records.push({metric:row.metric,periodEnd:row.periodEnd,kind:row.kind,value:row.value});
    }
    if(!records.length)reject();
    return {sourceId:identity.sourceId,storeId:identity.storeId,records};
  }
  return {catalog,chooseStore,prepareImport};
});
