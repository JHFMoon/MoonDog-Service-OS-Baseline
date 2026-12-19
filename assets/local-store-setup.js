(function(root,factory){
 const api=factory();
 if(typeof module==="object"&&module.exports)module.exports=api;else root.ServiceLaneStoreSetup=api;
})(globalThis,function(){
 "use strict";
 function mount({host,controller,savedIdentity}){
  const d=host.ownerDocument,status=d.createElement("p");status.setAttribute("role","status");
  let destroyed=false;
  const unavailable=()=>{status.textContent="Source unavailable. Your last saved data has not changed.";};
  function showStatus(value){
   if(destroyed)return;
   if(value==="synced")status.textContent="Store data synced.";
   else if(value==="identity-mismatch")status.textContent="The saved store is not available from this source. No new data was imported.";
   else unavailable();
  }
  function configured(result){host.replaceChildren(status);showStatus(result.status);}
  function form(){
   const label=d.createElement("label"),url=d.createElement("input"),connect=d.createElement("button");
   label.textContent="Reporting site";url.type="url";url.autocomplete="off";url.setAttribute("aria-label",label.textContent);label.append(url);
   connect.type="button";connect.textContent="Load stores";
   host.replaceChildren(label,connect,status);
   connect.addEventListener("click",async()=>{
    connect.disabled=true;status.textContent="Loading store list…";
    try{
     const result=await controller.open({site:url.value});
     if(destroyed)return;
     if(result.status!=="choose-store"){unavailable();return;}
     picker(result.stores);
    }catch{if(!destroyed)status.textContent="Enter a valid HTTPS reporting site.";}
    finally{connect.disabled=false;}
   });
  }
  function picker(stores){
   const label=d.createElement("label"),select=d.createElement("select"),confirm=d.createElement("button");
   label.textContent="Choose your store";select.setAttribute("aria-label",label.textContent);label.append(select);
   const empty=d.createElement("option");empty.value="";empty.textContent="Select a store";select.append(empty);select.value="";
   for(const store of stores){
    const option=d.createElement("option");option.value=store.storeId;option.textContent=store.market+" / "+store.name+" ("+store.storeId+")";select.append(option);
   }
   confirm.type="button";confirm.textContent="Use this store";confirm.disabled=true;
   select.addEventListener("change",()=>{confirm.disabled=!stores.some(s=>s.storeId===select.value);});
   confirm.addEventListener("click",async()=>{
    if(confirm.disabled)return;
    confirm.disabled=true;select.disabled=true;status.textContent="Saving store and syncing…";
    try{
     const result=await controller.select(select.value);
     if(destroyed)return;
     if(result.configured){configured(result);return;}
     unavailable();select.disabled=false;confirm.disabled=false;
    }catch{if(!destroyed){unavailable();select.disabled=false;confirm.disabled=false;}}
   });
   host.replaceChildren(label,confirm,status);status.textContent="";
   select.focus();
  }
  if(savedIdentity){
   host.replaceChildren(status);status.textContent="Syncing your store…";
   void Promise.resolve().then(()=>destroyed?null:controller.open({site:savedIdentity.site,remembered:savedIdentity}))
     .then(result=>{if(!destroyed&&result)configured(result);},()=>{if(!destroyed)unavailable();});
  }else form();
  return {showStatus,dispose(){if(destroyed)return;destroyed=true;controller.close();host.replaceChildren();}};
 }
 return {mount};
});
