(function(root,factory){
 const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;else root.ServiceLaneStoreFeed=api;
})(globalThis,function(){
 "use strict";
 function createReader(fetchApi=fetch){
  return async function read({site,storeId,sourceId,signal}){
   const url=new URL(site);
   if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash)throw Error("Invalid feed address");
   url.searchParams.set("view",storeId?"store":"directory");
   if(storeId)url.searchParams.set("store",storeId);
   const res=await fetchApi(url.href,{method:"GET",mode:"cors",credentials:"omit",redirect:"error",
    cache:"no-store",referrerPolicy:"no-referrer",headers:{Accept:"application/json"},signal});
   if(!res.ok||!/^application\/(?:json|[a-z0-9.+-]+\+json)(?:\s*;|$)/i.test(res.headers.get("Content-Type")??"")||!res.body?.getReader)throw Error("Approved JSON feed required");
   const stream=res.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
   let raw="",length=0;
   try{
    while(true){
     signal?.throwIfAborted();
     const {value,done}=await stream.read();if(done)break;
     length+=value.byteLength;if(length>2_000_000)throw Error("Feed response too large");
     raw+=decoder.decode(value,{stream:true});
    }
    raw+=decoder.decode();
   }finally{try{await stream.cancel();}catch{}stream.releaseLock();}
   signal?.throwIfAborted();
   const packet=JSON.parse(raw);
   if(storeId){
    if(packet?.sourceId!==sourceId||!Array.isArray(packet.stores)||packet.stores.length!==1||
       packet.stores[0]?.storeId!==storeId||!Array.isArray(packet.rows)||packet.rows.some(r=>r?.storeId!==storeId))throw Error("Unexpected feed scope");
   }else if(Object.hasOwn(packet??{},"rows"))throw Error("Directory must not contain metrics");
   return packet;
  };
 }
 return {createReader};
});
