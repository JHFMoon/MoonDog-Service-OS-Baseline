"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {mount}=require("../assets/local-store-setup.js");
function node(tag,doc){
 return {tag,ownerDocument:doc,children:[],events:{},attrs:{},value:"",textContent:"",disabled:false,append(...x){this.children.push(...x);},replaceChildren(...x){this.children=x;},addEventListener(e,fn){this.events[e]=fn;},setAttribute(k,v){this.attrs[k]=v;},focus(){}};
}
function fixture(){
 const doc={createElement:tag=>node(tag,doc)},host=node("div",doc),call=[];
 const controller={open:async r=>{call.push(r);return r.remembered?{status:"sync-unavailable",configured:true}:{status:"choose-store",stores:[{storeId:"A",market:"North",name:"Hills"}]};},select:async id=>{call.push(id);return {status:"synced",configured:true};},close:()=>call.push("closed")};
 return {host,controller,call};
}
test("setup asks for URL, then hides picker after explicit store selection",async()=>{
 const f=fixture(),view=mount(f);
 const [label,load]=f.host.children;assert.equal(label.children[0].attrs["aria-label"],"Reporting site");label.children[0].value="https://example.invalid/report";
 await load.events.click();assert.equal(f.call.length,1);
 const [store,confirm]=f.host.children;const select=store.children[0];assert.equal(select.attrs["aria-label"],"Choose your store");
 assert.ok(confirm.disabled);select.value="A";select.events.change();await confirm.events.click();
 assert.equal(f.call[1],"A");assert.equal(f.host.children.length,1);
 assert.equal(f.host.children[0].textContent,"Store data synced.");
 view.dispose();assert.equal(f.call[2],"closed");
});
test("reopen skips URL and store picker and preserves offline explanation",async()=>{
 const f=fixture(),savedIdentity={site:"https://example.invalid/report",sourceId:"sample",storeId:"A"};
 const view=mount({...f,savedIdentity});await new Promise(setImmediate);
 assert.deepEqual(f.call,[{site:savedIdentity.site,remembered:savedIdentity}]);
 assert.equal(f.host.children.length,1);assert.match(f.host.children[0].textContent,/last saved data/);
 view.showStatus("synced");assert.equal(f.host.children.length,1);assert.equal(f.host.children[0].textContent,"Store data synced.");
 view.dispose();
});
