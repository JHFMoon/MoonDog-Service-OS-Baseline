/* Optional, export-only mobile snapshot. Never edits Workspace, sends data, or embeds identifiers. */
(function (root) {
  "use strict";

  function finite(value) { return typeof value === "number" && Number.isFinite(value) ? value : null; }
  function whole(value) { return finite(value) === null ? "--" : Math.round(value).toLocaleString("en-US"); }
  function money(value) { return finite(value) === null ? "--" : "$" + Math.round(value).toLocaleString("en-US"); }
  function fixed(value, places) { return finite(value) === null ? "--" : value.toFixed(places); }
  function civilDate(value) {
    return typeof value === "string" && /^20\d\d-\d\d-\d\d$/.test(value.slice(0,10)) ? value.slice(0,10) : "Not verified";
  }
  function validSnapshot(item) {
    return Boolean(item && item.validation?.saprDaysVerified === true &&
      item.validation?.finalTotalsVerified === true &&
      Number(item.validation?.advisorDetailSheets) > 0 && civilDate(item.periodEnd) !== "Not verified");
  }

  // Deliberate allowlist: never clone, serialize, or interpolate private source objects.
  function summarize(model, api, at = new Date()) {
    if (!model?.root || model.connectionState !== "CONNECTED") {
      throw new Error("Connect the desktop working folder before saving a mobile report.");
    }
    const today = typeof api?.date === "function" ? api.date() : at.toISOString().slice(0, 10);
    const knownOpenSource = Boolean(model.state?.source?.importedAt || model.state?.source?.fileName ||
      model.state?.source?.file || model.state?.source?.sourceFile || model.state?.source?.name);
    const records = Array.isArray(model.state?.records) ? model.state.records : [];
    const isClosed = record => typeof api?.closed === "function" ? api.closed(record.management || {}) :
      String(record.management?.status || "").toLowerCase() === "closed";
    const open = knownOpenSource ? records.filter(record => !isClosed(record)) : null;
    const snapshots = Object.values(model.performance?.snapshots || {}).filter(validSnapshot)
      .sort((a, b) => String(a.periodEnd).localeCompare(String(b.periodEnd)) ||
        String(a.importedAt || "").localeCompare(String(b.importedAt || "")));
    const sapr = snapshots.at(-1) || null;
    const advisors = sapr ? Object.entries(sapr.advisors || {}).filter(([code]) => {
      const configured = model.settings?.advisors?.[code];
      return configured && !configured.removed && configured.active !== false &&
        configured.participation?.advisorMeeting === true;
    }).map(([, row]) => ({
      gross: finite(row.totalGross), hours: finite(row.cpHours),
      elr: finite(row.cpElr), cpRO: finite(row.cpRO)
    })).sort((a,b) => (b.gross ?? -Infinity) - (a.gross ?? -Infinity)).slice(0,8) : [];

    return {
      generated: at.toISOString(), operatingDate: civilDate(today),
      openSource: knownOpenSource ? civilDate(model.state?.source?.importedAt || model.state?.source?.date ||
        model.state?.source?.snapshotDate || model.state?.updatedAt) : "Not imported",
      saprDate: sapr ? civilDate(sapr.periodEnd) : "Not verified",
      open: open && open.length, due: open && open.filter(r => r.management?.reviewDate === today).length,
      overdue: open && open.filter(r => r.management?.reviewDate && r.management.reviewDate < today).length,
      needsUpdate: open && open.filter(r => r.management?.communication === "Needs update").length,
      noPlan: open && open.filter(r => !String(r.management?.nextAction || "").trim() ||
        !String(r.management?.reviewDate || "").trim()).length,
      gross: finite(sapr?.store?.totalGross), elr: finite(sapr?.store?.cpElr),
      cpHours: finite(sapr?.store?.cpHours), closedROs: finite(sapr?.store?.totalRO),
      advisors
    };
  }

  function ascii(value) {
    return String(value).normalize("NFKD").replace(/[^\x20-\x7e]/g, "?")
      .replace(/[\\()]/g, "\\$&").slice(0, 100);
  }
  function makePdf(summary) {
    const cmds = [];
    const rect = (x,y,w,h,r,g,b) => cmds.push(
      [r,g,b].map(n=>n.toFixed(3)).join(" ") + " rg " + [x,y,w,h].join(" ") + " re f");
    const line = (x1,y1,x2,y2,r=.85,g=.88,b=.91) => {
      cmds.push([r,g,b].map(n=>n.toFixed(3)).join(" ") + " RG 1 w " +
        x1+" "+y1+" m "+x2+" "+y2+" l S");
    };
    const label = (x,y,size,str,bold=false,r=.12,g=.18,b=.23) => {
      cmds.push([r,g,b].map(n=>n.toFixed(3)).join(" ")+" rg BT /"+
        (bold?"F2":"F1")+" "+size+" Tf 1 0 0 1 "+x+" "+y+" Tm ("+ascii(str)+") Tj ET");
    };
    // A4 portrait: native iPhone OneDrive/Edge PDF preview works without scripts or stylesheets.
    rect(0,0,595,842,1,1,1);
    rect(0,706,595,136,.070,.200,.245);
    label(34,805,12,"MOONDOG  /  MOBILE SNAPSHOT",true,1,1,1);
    label(34,764,27,"Service drive at a glance",true,1,1,1);
    label(34,738,11,"READ ONLY   -   GENERATED " + summary.generated.slice(0,16).replace("T"," "),false,.79,.91,.93);
    label(34,718,10,"Not live. Refresh from desktop after importing new reports.",false,.78,.89,.92);

    label(34,682,13,"SERVICE WORK IN PROGRESS",true);
    label(34,663,9,"Open RO source: " + summary.openSource + "   |   Working date: " + summary.operatingDate,
      false,.34,.42,.49);
    const cards = [
      ["Open ROs",whole(summary.open)],["Overdue",whole(summary.overdue)],
      ["Due today",whole(summary.due)],["Need update",whole(summary.needsUpdate)]
    ];
    cards.forEach(([name,val],i) => {
      const x=34+(i%2)*268,y=565-Math.floor(i/2)*89;
      rect(x,y,255,77,.945,.966,.973);
      label(x+14,y+49,11,name,false,.32,.42,.47);
      label(x+14,y+14,28,val,true);
    });
    label(35,385,11,"Missing next-action / review plans: " + whole(summary.noPlan),true);

    line(34,365,561,365);
    label(34,340,13,"PERFORMANCE  /  VERIFIED SAPR ONLY",true);
    label(34,320,9,"Last verified SAPR report period end: " + summary.saprDate,false,.34,.42,.49);
    [
      ["MTD gross",money(summary.gross)],["CP ELR",money(summary.elr)],
      ["CP hours / RO",fixed(summary.cpHours,2)],["Closed ROs",whole(summary.closedROs)]
    ].forEach(([name,val],i)=>{
      const x=34+(i%2)*268,y=231-Math.floor(i/2)*65;
      rect(x,y,255,56,.960,.971,.979);
      label(x+12,y+34,10,name,false,.34,.42,.49);
      label(x+12,y+8,19,val,true);
    });
    label(34,130,12,"Advisor production",true);
    if(summary.advisors.length) {
      label(34,112,9,"Anonymized ranking by reported total gross; no employee identities.",false,.34,.42,.49);
      const top=summary.advisors.slice(0,3);
      top.forEach((row,index)=>label(34,96-index*17,10,
        "Rank "+(index+1)+"   Gross "+money(row.gross)+"   CP ELR "+money(row.elr)+
        "   CP ROs "+whole(row.cpRO),false,.16,.27,.33));
    } else {
      label(34,107,10,"No verified, configured advisor breakdown available.",false,.34,.42,.49);
    }
    line(34,39,561,39);
    label(34,26,9,"Aggregate figures only. No names, VINs, RO numbers or narratives.",false,.38,.46,.52);
    label(34,13,9,"Keep in approved company storage. Never a live dashboard.",false,.38,.46,.52);

    const content=cmds.join("\n")+"\n";
    const objects=[
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
      "<< /Length "+content.length+" >>\nstream\n"+content+"endstream"
    ];
    let result="%PDF-1.4\n",offsets=[0];
    objects.forEach((obj,i)=>{offsets.push(result.length);result+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";});
    const crossRefStart=result.length;
    result+="xref\n0 "+(objects.length+1)+"\n0000000000 65535 f \n";
    for(const offset of offsets.slice(1))result+=String(offset).padStart(10,"0")+" 00000 n \n";
    result+="trailer\n<< /Size "+(objects.length+1)+" /Root 1 0 R >>\nstartxref\n"+
      crossRefStart+"\n%%EOF\n";
    const bytes=new Uint8Array(result.length);
    for(let i=0;i<result.length;i++)bytes[i]=result.charCodeAt(i);
    return bytes;
  }

  async function save(model, api, environment=root) {
    const summary=summarize(model,api);
    const bytes=makePdf(summary);
    const blob=new Blob([bytes],{type:"application/pdf"});
    const filename="MoonDog-Read-Only-"+summary.generated.slice(0,10)+".pdf";
    if(typeof environment.showSaveFilePicker==="function") {
      try {
        const handle=await environment.showSaveFilePicker({
          suggestedName:filename,
          types:[{description:"PDF document",accept:{"application/pdf":[".pdf"]}}]
        });
        const writable=await handle.createWritable();
        try { await writable.write(blob); await writable.close(); }
        catch(error) { try { await writable.abort?.(); } catch(_) {} throw error; }
        return {status:"saved",mode:"picked",filename};
      } catch(error) {
        if(error?.name==="AbortError")return {status:"cancelled",filename};
        throw error;
      }
    }
    const url=environment.URL.createObjectURL(blob),anchor=environment.document.createElement("a");
    anchor.href=url;anchor.download=filename;
    environment.document.body.append(anchor);
    try { anchor.click(); } finally {
      anchor.remove();
      environment.setTimeout(()=>environment.URL.revokeObjectURL(url),60000);
    }
    return {status:"downloaded",mode:"download",filename};
  }


  function htmlEscape(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
    })[char]);
  }
  function displayDate(value) {
    if (!value) return "—";
    const text=String(value);
    if (/^20\d\d-\d\d-\d\d$/.test(text.slice(0,10))) return text.slice(0,10);
    const date=new Date(value);
    return Number.isNaN(date.valueOf()) ? text : date.toLocaleString();
  }
  function latestVerifiedSapr(model) {
    return Object.values(model.performance?.snapshots || {}).filter(validSnapshot)
      .sort((a,b)=>String(a.periodEnd).localeCompare(String(b.periodEnd)) ||
        String(a.importedAt||"").localeCompare(String(b.importedAt||""))).at(-1) || null;
  }
  function mobilePageData(model, api, priorities=[], at=new Date()) {
    if (!model?.root || model.connectionState !== "CONNECTED")
      throw new Error("Connect the desktop working folder before publishing the mobile page.");
    const today=typeof api?.date==="function"?api.date():at.toISOString().slice(0,10);
    const statusFor=record=>{
      try { return typeof api?.status==="function" ? api.status(record) : record.management?.status||record.sourceStatus||""; }
      catch(_) { return record.management?.status||record.sourceStatus||""; }
    };
    const closed=record=>{
      try { return typeof api?.closed==="function" ? api.closed(record.management||{}) :
        String(record.management?.status||"").toLowerCase()==="closed"; }
      catch(_) { return false; }
    };
    const records=(model.state?.records||[]).filter(record=>!closed(record)).sort((a,b)=>{
      const pa=a.management?.reviewDate&&a.management.reviewDate<today?0:a.management?.reviewDate===today?1:!a.management?.nextAction?2:3;
      const pb=b.management?.reviewDate&&b.management.reviewDate<today?0:b.management?.reviewDate===today?1:!b.management?.nextAction?2:3;
      return pa-pb||String(a.management?.reviewDate||"9999").localeCompare(String(b.management?.reviewDate||"9999"))||
        Number(b.daysOpen||0)-Number(a.daysOpen||0)||String(a.ro||"").localeCompare(String(b.ro||""),undefined,{numeric:true});
    });
    const sapr=latestVerifiedSapr(model);
    const advisors=sapr?Object.entries(sapr.advisors||{}).map(([code,row])=>{
      const configured=model.settings?.advisors?.[code];
      if(!configured||configured.removed||configured.active===false)return null;
      return {code,name:configured.name||configured.displayName||row.name||code,gross:finite(row.totalGross),
        cpRO:finite(row.cpRO),elr:finite(row.cpElr),hours:finite(row.cpHours)};
    }).filter(Boolean).sort((a,b)=>(b.gross??-Infinity)-(a.gross??-Infinity)):[];

    const reportRows=typeof api?.imports==="function" ? api.imports().map(item=>({
      source:item.source||item.label||"Report",status:item.status||item.state||"",
      period:item.period||item.coverage||item.date||"",updated:item.importedAt||item.updatedAt||item.lastSuccessfulRefreshAt||""
    })) : [];
    return {
      generated:at.toISOString(),today,store:model.settings?.store?.name||"Service Operations",
      openSource:model.state?.source?.sourceModifiedAt||model.state?.source?.importedAt||model.state?.updatedAt||"",
      saprDate:sapr?.periodEnd||"", priorities:(priorities||[]).slice(0,3).map(item=>({
        title:item.title||"Management attention",description:item.description||"",
        next:item.next||item.record?.management?.nextAction||"",ro:item.record?.ro||""
      })),
      counts:{open:records.length,overdue:records.filter(r=>r.management?.reviewDate&&r.management.reviewDate<today).length,
        due:records.filter(r=>r.management?.reviewDate===today).length,
        needsUpdate:records.filter(r=>r.management?.communication==="Needs update").length,
        noPlan:records.filter(r=>!String(r.management?.nextAction||"").trim()||!String(r.management?.reviewDate||"").trim()).length},
      storePerformance:{gross:finite(sapr?.store?.totalGross),elr:finite(sapr?.store?.cpElr),
        hours:finite(sapr?.store?.cpHours),ros:finite(sapr?.store?.totalRO)},
      standards:{gross:finite(model.settings?.performanceStandards?.storeGrossTarget),
        elr:finite(model.settings?.performanceStandards?.cpElr),
        hours:finite(model.settings?.performanceStandards?.cpHoursPerRo)},
      advisors,reportRows,
      records:records.map(record=>({
        ro:record.ro||"",customer:record.customer||"",vehicle:record.vehicle||record.tagNumber||"",
        vin:record.vin||"",advisor:record.advisor||record.advisorCode||"",
        technician:record.management?.currentTechnician||record.technician||record.technicianCode||"",
        sourceStatus:record.sourceStatus||"",status:statusFor(record),
        next:record.management?.nextAction||"",reviewDate:record.management?.reviewDate||"",
        reviewTime:record.management?.reviewTime||"",communication:record.management?.communication||"",
        owner:record.management?.owner||"",note:record.management?.note||"",
        opened:record.opened||record.openedDate||"",daysOpen:record.daysOpen??""
      }))
    };
  }
  function metric(label,value,target,format="whole") {
    const render=format==="money"?money:format==="fixed"?v=>fixed(v,2):whole;
    const targetText=target===null?"":'<small>Target '+htmlEscape(render(target))+'</small>';
    return '<article class="metric"><span>'+htmlEscape(label)+'</span><strong>'+htmlEscape(render(value))+
      '</strong>'+targetText+'</article>';
  }
  function makeHtml(model, api, priorities=[], at=new Date()) {
    const data=mobilePageData(model,api,priorities,at);
    const priorityHtml=data.priorities.length?data.priorities.map((item,index)=>
      '<article class="priority"><span class="rank">'+(index+1)+'</span><div><h3>'+htmlEscape(item.title)+'</h3>'+
      (item.ro?'<p class="muted">RO '+htmlEscape(item.ro)+'</p>':'')+
      (item.description?'<p>'+htmlEscape(item.description)+'</p>':'')+
      (item.next?'<p class="next"><b>Next:</b> '+htmlEscape(item.next)+'</p>':'')+'</div></article>').join(""):
      '<p class="empty">No management priority is currently ready.</p>';
    const advisorHtml=data.advisors.length?data.advisors.map(row=>
      '<tr><td><b>'+htmlEscape(row.name)+'</b><small>'+htmlEscape(row.code)+'</small></td>'+
      '<td>'+htmlEscape(money(row.gross))+'</td><td>'+htmlEscape(whole(row.cpRO))+'</td>'+
      '<td>'+htmlEscape(money(row.elr))+'</td><td>'+htmlEscape(fixed(row.hours,2))+'</td></tr>').join(""):
      '<tr><td colspan="5">No verified advisor SAPR rows available.</td></tr>';
    const reportHtml=data.reportRows.length?data.reportRows.map(row=>
      '<tr><td><b>'+htmlEscape(row.source)+'</b></td><td>'+htmlEscape(row.status||"—")+'</td>'+
      '<td>'+htmlEscape(row.period||"—")+'</td><td>'+htmlEscape(displayDate(row.updated))+'</td></tr>').join(""):
      '<tr><td colspan="4">No report coverage rows available.</td></tr>';
    const roHtml=data.records.length?data.records.map(record=>{
      const due=record.reviewDate&&record.reviewDate<data.today?' overdue':record.reviewDate===data.today?' due':'';
      return '<details class="ro'+due+'"><summary><span><b>RO '+htmlEscape(record.ro)+'</b> · '+htmlEscape(record.customer||"Customer")+
        '</span><span>'+htmlEscape(record.advisor||"Unassigned")+'</span></summary><div class="robody">'+
        '<div><span>Vehicle</span><b>'+htmlEscape(record.vehicle||"—")+'</b>'+(record.vin?'<small>'+htmlEscape(record.vin)+'</small>':'')+'</div>'+
        '<div><span>Status</span><b>'+htmlEscape(record.status||"—")+'</b><small>'+htmlEscape(record.sourceStatus||"")+'</small></div>'+
        '<div><span>Technician</span><b>'+htmlEscape(record.technician||"—")+'</b></div>'+
        '<div><span>Owner</span><b>'+htmlEscape(record.owner||record.advisor||"—")+'</b></div>'+
        '<div class="wide"><span>Next action</span><b>'+htmlEscape(record.next||"No next action")+'</b></div>'+
        '<div><span>Follow-up</span><b>'+htmlEscape(record.reviewDate||"Not set")+(record.reviewTime?' · '+htmlEscape(record.reviewTime):'')+'</b></div>'+
        '<div><span>Customer update</span><b>'+htmlEscape(record.communication||"—")+'</b></div>'+
        '<div><span>Opened / age</span><b>'+htmlEscape(record.opened||"—")+(record.daysOpen!==""?' · '+htmlEscape(record.daysOpen)+' days':'')+'</b></div>'+
        (record.note?'<div class="wide"><span>Manager note</span><p>'+htmlEscape(record.note)+'</p></div>':'')+
        '</div></details>';
    }).join(""):'<p class="empty">No current open ROs.</p>';
    const generated=new Date(data.generated);
    return '<!doctype html><html lang="en"><head><meta charset="utf-8">'+
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'+
      '<meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer">'+
      '<meta http-equiv="refresh" content="300"><title>MoonDog Mobile · Read Only</title><style>'+
      ':root{color-scheme:light dark;--bg:#f2f6f7;--card:#fff;--text:#17252d;--muted:#60737c;--line:#d5e0e4;--accent:#0e5e71;--warn:#a04f12;--bad:#a22727}'+
      '@media(prefers-color-scheme:dark){:root{--bg:#0d1519;--card:#152126;--text:#eef6f8;--muted:#a7bbc2;--line:#2d424a;--accent:#63bdd0;--warn:#e4a25f;--bad:#f08585}}'+
      '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}'+
      'header{padding:24px 18px 18px;background:#102f39;color:#fff}header h1{font-size:26px;margin:3px 0 5px}.eyebrow{font-size:11px;letter-spacing:.14em;text-transform:uppercase;opacity:.78}.stamp{font-size:12px;opacity:.8}.readonly{margin-top:12px;padding:8px 10px;border:1px solid #5b8996;border-radius:8px;font-size:12px}'+
      'main{max-width:900px;margin:auto;padding:16px}.section{margin:0 0 22px}.section>h2{font-size:16px;letter-spacing:.06em;text-transform:uppercase;margin:0 0 10px}.muted,small{color:var(--muted)}'+
      '.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.metric{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px}.metric span,.metric small{display:block;font-size:11px}.metric strong{display:block;font-size:24px;margin:3px 0}'+
      '.priority{display:grid;grid-template-columns:34px 1fr;gap:10px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;margin:8px 0}.priority h3{font-size:16px;margin:0 0 4px}.priority p{margin:4px 0}.rank{display:grid;place-items:center;width:30px;height:30px;border-radius:50%;background:var(--accent);color:#fff;font-weight:700}.next{border-top:1px solid var(--line);padding-top:7px}'+
      '.tablewrap{overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:12px}table{border-collapse:collapse;width:100%;min-width:560px}th,td{text-align:left;padding:10px;border-bottom:1px solid var(--line);font-size:13px}th{font-size:11px;text-transform:uppercase;color:var(--muted)}td small{display:block}'+
      '.ro{background:var(--card);border:1px solid var(--line);border-radius:12px;margin:8px 0;overflow:hidden}.ro.overdue{border-left:4px solid var(--bad)}.ro.due{border-left:4px solid var(--warn)}summary{display:flex;justify-content:space-between;gap:12px;padding:12px;cursor:pointer}.robody{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:0 12px 14px;border-top:1px solid var(--line)}.robody>div{padding-top:10px}.robody span,.robody small{display:block;font-size:11px;color:var(--muted)}.robody b{display:block}.wide{grid-column:1/-1}.wide p{margin:3px 0}.empty{padding:14px;background:var(--card);border:1px solid var(--line);border-radius:12px}footer{padding:14px 18px 26px;text-align:center;color:var(--muted);font-size:11px}'+
      '@media(max-width:520px){main{padding:12px}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.metric strong{font-size:21px}.robody{grid-template-columns:1fr}.wide{grid-column:auto}summary{display:block}summary>span{display:block}table{min-width:520px}}'+
      '</style></head><body><header><div class="eyebrow">MOONDOG · PRIVATE MOBILE VIEW</div><h1>'+htmlEscape(data.store)+'</h1>'+
      '<div class="stamp">Updated '+htmlEscape(generated.toLocaleString())+' · Open RO source '+htmlEscape(displayDate(data.openSource))+
      ' · SAPR '+htmlEscape(data.saprDate||"Not verified")+'</div><div class="readonly"><b>READ ONLY</b> · This page is a snapshot generated by the desktop dashboard. It cannot change MoonDog data. Refreshes every 5 minutes while open.</div></header><main>'+
      '<section class="section"><h2>Manager attention</h2>'+priorityHtml+'</section>'+
      '<section class="section"><h2>Service drive now</h2><div class="grid">'+
      metric("Open ROs",data.counts.open,null)+metric("Overdue",data.counts.overdue,null)+
      metric("Due today",data.counts.due,null)+metric("Need customer update",data.counts.needsUpdate,null)+
      metric("Missing plan",data.counts.noPlan,null)+'</div></section>'+
      '<section class="section"><h2>Store performance</h2><p class="muted">Verified SAPR through '+htmlEscape(data.saprDate||"Not verified")+'</p><div class="grid">'+
      metric("MTD gross",data.storePerformance.gross,data.standards.gross,"money")+
      metric("CP ELR",data.storePerformance.elr,data.standards.elr,"money")+
      metric("CP hours / RO",data.storePerformance.hours,data.standards.hours,"fixed")+
      metric("Closed ROs",data.storePerformance.ros,null)+'</div></section>'+
      '<section class="section"><h2>Advisor performance</h2><div class="tablewrap"><table><thead><tr><th>Advisor</th><th>Gross</th><th>CP ROs</th><th>CP ELR</th><th>CP Hrs/RO</th></tr></thead><tbody>'+advisorHtml+'</tbody></table></div></section>'+
      '<section class="section"><h2>Open RO detail</h2><p class="muted">Tap an RO to expand. Current dashboard information only; no editing controls are included.</p>'+roHtml+'</section>'+
      '<section class="section"><h2>Report coverage</h2><div class="tablewrap"><table><thead><tr><th>Source</th><th>Status</th><th>Period</th><th>Updated</th></tr></thead><tbody>'+reportHtml+'</tbody></table></div></section>'+
      '</main><footer>Private operational information. Access is controlled by the SharePoint / Microsoft 365 permissions on the page location.</footer></body></html>';
  }

  const MOBILE_DB="moondog-operations-local", MOBILE_HANDLE_KEY="sharepoint-mobile-page-folder",
    MOBILE_FILENAME="MoonDog-Mobile.html";
  function publisherDb(environment=root) {
    return new Promise((resolve,reject)=>{
      if(!environment.indexedDB){reject(new Error("This browser cannot remember the SharePoint mobile folder."));return;}
      const request=environment.indexedDB.open(MOBILE_DB,1);
      request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains("handles"))request.result.createObjectStore("handles");};
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
  }
  async function rememberPublisher(handle,environment=root) {
    const db=await publisherDb(environment);
    await new Promise((resolve,reject)=>{const tx=db.transaction("handles","readwrite");
      tx.objectStore("handles").put(handle,MOBILE_HANDLE_KEY);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
    db.close();
  }
  async function recallPublisher(environment=root) {
    const db=await publisherDb(environment);
    const handle=await new Promise((resolve,reject)=>{const tx=db.transaction("handles","readonly");
      const request=tx.objectStore("handles").get(MOBILE_HANDLE_KEY);
      request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error);});
    db.close();return handle;
  }
  async function permission(handle,interactive=false) {
    if(!handle)return "missing";
    if(typeof handle.queryPermission!=="function")return "granted";
    let state=await handle.queryPermission({mode:"readwrite"});
    if(state==="prompt"&&interactive&&typeof handle.requestPermission==="function")
      state=await handle.requestPermission({mode:"readwrite"});
    return state;
  }
  async function publishToHandle(handle,html,stillAuthorized=()=>true) {
    if(!stillAuthorized())return {status:"workspace-changed"};
    if(await permission(handle,false)!=="granted")return {status:"permission-needed"};
    if(!stillAuthorized())return {status:"workspace-changed"};
    const fileHandle=await handle.getFileHandle(MOBILE_FILENAME,{create:true});
    if(!stillAuthorized())return {status:"workspace-changed"};
    const bytes=new TextEncoder().encode(html);
    // Skip identical OneDrive writes but retain read-back after changed writes.
    try{
      const prior=new Uint8Array(await(await fileHandle.getFile()).arrayBuffer());
      if(!stillAuthorized())return {status:"workspace-changed"};
      if(prior.length===bytes.length&&prior.every((value,index)=>value===bytes[index]))
        return {status:'published',unchanged:true,fileName:MOBILE_FILENAME,bytes:bytes.length,folder:handle.name||''};
    }catch(error){if(error.name!=='NotFoundError')throw error;}
    if(!stillAuthorized())return {status:"workspace-changed"};
    let writable;
    try{
      writable=await fileHandle.createWritable();
      if(!stillAuthorized()){await writable.abort();return {status:"workspace-changed"};}
      await writable.write(bytes);
      if(!stillAuthorized()){await writable.abort();return {status:"workspace-changed"};}
      await writable.close();
    }catch(error){try{await writable?.abort?.();}catch(_){}throw error;}
    const actual=new Uint8Array(await(await fileHandle.getFile()).arrayBuffer());
    if(!stillAuthorized())return {status:"workspace-changed"};
    if(actual.length!==bytes.length||actual.some((value,index)=>value!==bytes[index]))
      throw new Error("The mobile HTML page did not verify after saving.");
    return {status:"published",fileName:MOBILE_FILENAME,bytes:bytes.length,folder:handle.name||''};
  }
  async function connectPublisher(model,api,priorities=[],environment=root,stillAuthorized=()=>true) {
    if(!stillAuthorized())return {status:"workspace-changed"};
    if(typeof environment.showDirectoryPicker!=="function")
      throw new Error("Use desktop Microsoft Edge to connect the SharePoint mobile page folder.");
    let handle;
    try{handle=await environment.showDirectoryPicker({mode:"readwrite",id:"moondog-sharepoint-mobile"});}
    catch(error){if(error?.name==="AbortError")return {status:"cancelled"};throw error;}
    if(!stillAuthorized())return {status:"workspace-changed"};
    if(await permission(handle,true)!=="granted")return {status:"permission-needed"};
    if(!stillAuthorized())return {status:"workspace-changed"};
    await rememberPublisher(handle,environment);
    if(!stillAuthorized())return {status:"workspace-changed"};
    const html=makeHtml(model,api,priorities);
    if(!stillAuthorized())return {status:"workspace-changed"};
    const result=await publishToHandle(handle,html,stillAuthorized);
    return {...result,connected:true};
  }
  async function autoPublish(model,api,priorities=[],environment=root,stillAuthorized=()=>true) {
    if(!stillAuthorized())return {status:"workspace-changed"};
    let handle;
    try{handle=await recallPublisher(environment);}catch(_){return {status:"not-configured"};}
    if(!handle)return {status:"not-configured"};
    if(!stillAuthorized())return {status:"workspace-changed"};
    const access=await permission(handle,false);
    if(!stillAuthorized())return {status:"workspace-changed"};
    if(access!=="granted")return {status:"permission-needed",folder:handle.name||""};
    const html=makeHtml(model,api,priorities);
    if(!stillAuthorized())return {status:"workspace-changed"};
    return publishToHandle(handle,html,stillAuthorized);
  }

  const api=Object.freeze({summarize,makePdf,save,mobilePageData,makeHtml,publishToHandle,connectPublisher,autoPublish});
  root.MoonDogMobileSnapshot=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(globalThis);

(function () {
  'use strict';
  const api=globalThis.__moondogDaily,engine=globalThis.MoonDogDailyEngine;
  if(!api||!engine)return;
  const $=id=>document.getElementById(id), model=api.model;
  const state={current:null,events:[],loadedRoot:null,loading:false,busy:false,editing:false,launched:null,searchToken:0,searchResults:[],history:[],error:'',pending:false,selectedPhase:'',mobile:{timer:null,busy:false,pending:false,workspaceEpoch:0,status:'',folder:'',updatedAt:''}};
  const names={performance:'SAPR','open-ro':'Open RO',appointments:'Appointments / pre-RO','next-appointments':'Next Appointments',vir:'VIR','menu-sales':'Menu Sales',csi:'CSI',sor:'SOR','appointment-activity':'Appointment Activity',efficiency:'Efficiency','media-asr':'Media ASR — Advisor','media-asr-tech':'Media ASR — Technician','open-ro-summary':'Aggregate WIP','ro-update':'Returned supervisor workbook'};
  const toolNames={home:'Home','assign-next':'Assign Next','open-ro':'Open RO Control','repeat-repair':'Repeat Repair Review',performance:'Advisor Performance',meeting:'Advisor Meeting',tools:'Tools',overview:'Store overview',arrivals:"Today's Arrivals",imports:'Supervisor workbook and detailed imports',settings:'Change how Service Operations Dashboard works',setup:'Reports and setup'};
  const settingsFeatures=Object.freeze([
    {key:'advisors',label:'Advisors',targets:['advisorSettingsList']},
    {key:'meeting',label:'Meeting',targets:['meetingDay','meetingVoiceSurvey','csiPeriodStart']},
    {key:'targets',label:'Performance targets',targets:['virTarget']},
    {key:'workflow',label:'Open RO workflow and workbook',targets:['managementStatusSettings','worksheetOrderSettings']},
    {key:'routine',label:'Daily routine',targets:['dailyWalkCount']},
    {key:'store',label:'Store',targets:['storeName']},
    {key:'reports',label:'Reports / Data',view:'setup'},
    {key:'updates',label:'System Updates',targets:['settings-update']},
    {key:'advanced',label:'Advanced',targets:['advancedDiagnosticsSection','newStoreSection']},
    {key:'recovery',label:'Recovery',targets:['backupRecoverySection']}
  ]);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const button=(text,fn,cls='secondary')=>{const el=document.createElement('button');el.type='button';el.className=cls;el.textContent=text;el.addEventListener('click',fn);return el;};
  function installThemeToggle(){
    const storageKey='service-operations-hub-theme-v1';
    const systemTheme=globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    let savedTheme='';
    try { const saved=globalThis.localStorage.getItem(storageKey); if(saved==='dark'||saved==='light') savedTheme=saved; } catch(_) {}
    let theme=savedTheme||(systemTheme?.matches?'dark':'light');
    const control=document.createElement('button');
    control.type='button';control.className='theme-toggle';
    function paint(){
      document.documentElement.dataset.theme=theme;
      document.querySelector('meta[name="color-scheme"]')?.setAttribute('content',theme);
      control.textContent=theme==='dark'?'☀ Light mode':'☾ Dark mode';
      control.setAttribute('aria-pressed',String(theme==='dark'));
      control.setAttribute('aria-label',theme==='dark'?'Switch to light mode':'Switch to dark mode');
    }
    control.addEventListener('click',()=>{theme=theme==='dark'?'light':'dark';savedTheme=theme;try{globalThis.localStorage.setItem(storageKey,theme);}catch(_){}paint();});
    systemTheme?.addEventListener?.('change',event=>{if(savedTheme)return;theme=event.matches?'dark':'light';paint();});
    document.querySelector('.top-actions')?.append(control);
    paint();
  }
  const active=()=>document.querySelector('.view.active')?.id.replace('view-','');
  const today=()=>api.date();
  const now=()=>Date.now();
  const businessTimeZone=()=>globalThis.__moondogFreshness?.timeZone?.()||'America/Los_Angeles';
  const businessHour=()=>globalThis.MoonDogFreshness?.timeParts?.(new Date(),businessTimeZone())?.hour??19;
  function say(message){state.error=message;let target=active()==='home'?$('dailyError'):$('dailyToolError');if(!target&&message&&active()!=='home'){target=document.createElement('p');target.id='dailyToolError';target.setAttribute('role','alert');document.querySelector('.view.active')?.prepend(target);}if(target){target.hidden=!message;target.textContent=message;}}
  function discardDraftOk(){return !state.editing||globalThis.confirm('You have an unsaved Home update. Leave this task and discard the draft?');}
  function suspendForWorkspaceChange(){
    // Folder roots are assigned before asynchronous data loading completes.
    // Drop A's actionable task and historical/search data immediately, not at
    // the later connection-ready notification, so A cannot write into B.
    state.searchToken++;state.searchResults=[];
    state.current=null;state.loadedRoot=null;state.editing=false;state.pending=false;
    state.launched=null;state.selectedPhase='';state.operatingDate='';
    state.mobile.workspaceEpoch++;state.mobile.pending=true;
    state.history=[];state.events=[];
    if(state.mobile.timer){clearTimeout(state.mobile.timer);state.mobile.timer=null;}
    const host=$('dailyTask');
    if(host){host.replaceChildren();host.textContent='Connecting working folder…';}
    const results=$('findResults');
    if(results){results.replaceChildren();results.hidden=true;}
  }
  function go(view,anchor=''){if(active()==='home'&&!discardDraftOk())return;api.navigate(view,anchor);}
  function wrap(el,label){if(!el||el.closest('.daily-disclosure'))return;const detail=document.createElement('details');detail.className='daily-disclosure';const summary=document.createElement('summary');summary.textContent=label;el.before(detail);detail.append(summary,el);}

  function installShell(){
    document.body.classList.add('daily-operating');
    const storeName=$('hubStoreName');if(storeName)storeName.textContent=model.settings.store?.code&&model.settings.store?.name?.trim()?model.settings.store.name.trim():'Offline operations';
    const nav=document.querySelector('nav[aria-label="Main navigation"]');
    for(const [key,label] of Object.entries(toolNames)){const el=nav.querySelector(`[data-view="${key}"]`);if(el&&key!=='home')el.textContent=label;}
    const primary=['home','open-ro','repeat-repair','assign-next','performance','meeting','tools'];
    primary.forEach(key=>{const el=nav.querySelector(`[data-view="${key}"]`);if(el)nav.append(el);});
    nav.querySelectorAll('[data-view]').forEach(el=>el.classList.toggle('secondary-destination',!primary.includes(el.dataset.view)));
    const search=document.createElement('div');search.className='daily-search';search.innerHTML='<label for="findAnything">Find Anything</label><input id="findAnything" type="search" placeholder="RO, customer, task, report, or setting" autocomplete="off"><div id="findResults" class="find-results" hidden></div>';
    document.querySelector('.topbar').insertBefore(search,document.querySelector('.top-actions'));
    let timer; $('findAnything').addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(searchAll,220);});
    $('findAnything').addEventListener('keydown',e=>{if(e.key==='Escape')$('findResults').hidden=true;});
    document.addEventListener('click',e=>{if(!e.target.closest('.daily-search'))$('findResults').hidden=true;});
    const detail=document.createElement('dialog');detail.id='dailyReadOnly';detail.innerHTML='<div class="dialog-head"><h2 id="dailyReadTitle">Details</h2><button type="button" aria-label="Close">×</button></div><div id="dailyReadBody"></div>';detail.querySelector('button').onclick=()=>detail.close();document.body.append(detail);
    const assign=$('view-assign-next');assign.querySelector('h2').textContent='Who should get the next RO?';assign.querySelector('.assign-hero p:not(.eyebrow)').textContent='';wrap($('assignAdvisorGrid').parentElement,'Workload and advisor availability');wrap(assign.querySelector('.assign-source'),'Report details');
    wrap($('view-open-ro').querySelector('.daily-focus'),'Manager’s Daily Walk');wrap($('view-open-ro').querySelector('.filter-bar'),'More filters');wrap($('view-open-ro').querySelector('.queue-keyboard'),'Keyboard shortcuts');
    wrap($('view-arrivals').querySelector('.arrival-import'),'Import appointments');wrap($('view-arrivals').querySelector('.arrival-metrics'),'Arrival summary');wrap($('view-arrivals').querySelector('.advisor-load'),'Appointments by advisor');
    const performance=$('view-performance');
    [...performance.children].forEach(el=>{if(el.matches('.performance-import,.performance-controls'))return;if(/trend|comparison|controllable|source|kpi|detail/i.test(el.className)&&!el.matches('.performance-executive'))wrap(el,el.querySelector('h2,h3')?.textContent||'Performance detail');});
    const note=$('editNote').closest('label');wrap(note,'Add note');
    wrap(performance.querySelector('.performance-import'),'Import SAPR');
    wrap($('performanceAdvisorTable')?.closest('section'),'Advisor comparison');
    wrap($('performanceChanges')?.closest('.performance-grid'),'Trends and daily changes');
    $('view-overview').querySelector('.manager-attention')?.classList.add('secondary-attention');
    const navGuard=event=>{if(active()!=='home'||!state.editing)return;if(!discardDraftOk()){event.preventDefault();event.stopImmediatePropagation();}};
    nav.addEventListener('click',navGuard,true);
    globalThis.addEventListener('beforeunload',event=>{if(!state.editing)return;event.preventDefault();event.returnValue='';});
    renderTools();
  }
  function sourceTasks(){
    const day=today(),tasks=api.reportRefreshRequests(day).map(r=>({...r,id:`import:${r.source}:${day}`,type:`import:${r.source}`,title:`${names[r.source]} update needed`,once:false}));
    if(Object.values(model.settings.advisors||{}).some(a=>a.setupRequired&&!a.removed))tasks.push({id:'settings:advisors',type:'settings',title:'Review new advisors',description:'Choose how each new advisor participates.',view:'settings',anchor:'settings-advisors',rank:6,fingerprint:JSON.stringify(model.settings.advisors)});
    return tasks;
  }
  function candidates(){
    if(!model.root)return[];
    const day=today(),at=now(),hour=businessHour(),items=(model.state.records||[]).map(r=>engine.roTask(r,api,day,at)).filter(Boolean);
    // Refresh requests live in the compact Data Needed strip, never as duplicate Home work cards.
    if(model.state.reviewQueue?.length)items.push({id:'unmatched:questions',type:'questions',title:'Resolve the returned workbook questions',description:'Review unmatched advisor updates before applying them to an RO.',view:'open-ro',rank:3,fingerprint:String(model.state.reviewQueue.length)});
    if(model.assignNext.currentOpenRo)items.push({id:'availability:'+day+':'+hour,type:'availability',title:'Check advisor availability',description:'Confirm who is available before assigning the next RO.',view:'assign-next',rank:12,once:true,fingerprint:day+':'+hour});
    const open=model.state.records.filter(r=>!api.closed(r.management||{})),parts=open.filter(r=>api.statusDetail(r)==='Approved — Waiting Parts'&&!engine.hasFuturePlan(r,day));
    if(parts.length>=3)items.push({id:`parts:${day}`,type:'parts',title:'Review the parts delays',description:`${parts.length} current ROs are waiting on parts. Confirm the next action and customer update with Parts.`,view:'open-ro',rank:8,once:true,fingerprint:day});
    const unresolved=open.filter(r=>r.management?.reviewDate===day||r.management?.communication==='Needs update'||Boolean(engine.stuckWork(r,day)));
    if(hour>=15&&unresolved.length){
      const unconfirmedOwners=unresolved.filter(r=>r.management?.ownerAssignmentSource!=='manager-confirmed'||!String(r.management?.owner||'').trim()).length;
      const ownerReminder=unconfirmedOwners?` ${unconfirmedOwners} follow-up owner${unconfirmedOwners===1?'':'s'} need${unconfirmedOwners===1?'s':''} manager confirmation.`:'';
      items.push({id:`tomorrow:${day}`,type:'tomorrow',title:'Make tomorrow ready',description:`Review ${unresolved.length} unresolved follow-up${unresolved.length===1?'':'s'}, customer update${unresolved.length===1?'':'s'}, or finish plan${unresolved.length===1?'':'s'} before closing.${ownerReminder}`,view:'open-ro',rank:5.5,once:true,fingerprint:JSON.stringify([day,unresolved.map(r=>[r.id,r.management?.updatedAt,r.management?.reviewDate,r.management?.ownerAssignmentSource==='manager-confirmed',r.management?.communication,r.management?.nextAction])])});
    }
    // All verified coaching opportunities compete with operational tasks; do not hide advisors in a separate rotation.
    items.push(...engine.coachingTasks(api.latestSapr(),api.advisors(),model.settings.performanceStandards,globalThis.__moondogFreshness.sourceFreshness('sapr',{today:day}).safeForCurrent,day,Object.values(model.performance?.snapshots||{})));
    return items;
  }
  const historyFileCache=new Map();
  let fullHistoryCache=null,fullHistoryCacheNames=null;
  let historyCacheRoot=null,historyCacheGeneration=0;
  async function loadHistory(includeAll=false,searchToken=null){
    const originRoot=model.root;
    // A shared cache is cleared on root changes. Generation and root guards
    // prevent stale reads from contaminating the connected Workspace.
    if(historyCacheRoot!==originRoot){historyFileCache.clear();fullHistoryCache=null;fullHistoryCacheNames=null;historyCacheRoot=originRoot;historyCacheGeneration++;}
    const generation=historyCacheGeneration,cache=historyFileCache;
    const current=()=>generation===historyCacheGeneration&&originRoot===model.root&&(searchToken===null||searchToken===state.searchToken);
    const entries=await api.readEntries('data/history'),events=[];
    if(!current())return false;
    // Daily priorities need only daily-task events; full history is loaded on
    // demand for search, not during every workspace connection.
    const relevant=entries.filter(({name})=>name.endsWith('.json')&&(includeAll||name.startsWith('daily-')));
    if(includeAll&&fullHistoryCache&&fullHistoryCacheNames?.length===relevant.length&&
        relevant.every(({name})=>cache.has(name))&&
        relevant.every(({name},index)=>name===fullHistoryCacheNames[index])){
      if(!current())return false;
      state.history=fullHistoryCache;state.events=fullHistoryCache.filter(e=>e.type==='daily-task');
      return true;
    }
    for(let i=0;i<relevant.length;i+=12){
      if(!current())return false;
      const batchEntries=relevant.slice(i,i+12),needsRead=batchEntries.some(({name})=>!cache.has(name));
      const batch=await Promise.all(batchEntries.map(async({name,handle})=>{
        if(cache.has(name))return cache.get(name);
        try{
          const event=JSON.parse(await(await handle.getFile()).text());
          if(generation===historyCacheGeneration){
            cache.set(name,event);
            if(cache.size>4000)cache.delete(cache.keys().next().value);
          }
          return event;
        }catch(error){if(error.name==='SyntaxError')return null;throw error;}
      }));
      if(!current())return false;
      events.push(...batch.filter(Boolean));
      if(needsRead&&i+12<relevant.length)await new Promise(resolve=>setTimeout(resolve,0));
    }
    if(!current())return false;
    events.sort((a,b)=>String(a.at).localeCompare(String(b.at))||String(a.id).localeCompare(String(b.id)));
    state.history=events;state.events=events.filter(e=>e.type==='daily-task');
    if(includeAll&&relevant.length<=4000&&relevant.every(({name})=>cache.has(name))){fullHistoryCache=events;fullHistoryCacheNames=relevant.map(({name})=>name);}
    else{fullHistoryCache=null;fullHistoryCacheNames=null;}
    return true;
  }
  async function log(action,task,extra={}){
    const event=await api.event({action,taskId:task.id,taskType:task.type,advisor:task.advisor||'',recordId:task.recordId||'',day:today(),hour:businessHour(),rank:task.rank,fingerprint:task.fingerprint,...extra});
    state.history.push(event);state.events.push(event);
    return event;
  }
  // Fingerprints in history are compact source/revision evidence, never customer text.
  function compactTask(task){if(task?.type==='ro')task.fingerprint=JSON.stringify([task.record.id,task.record.management?.updatedAt,task.record.sourceStatus,task.record.management?.reviewDate,task.record.management?.reviewTime,task.record.management?.nextAction?true:false,task.rank,model.state.source?.importedAt]);if(task?.type==='settings')task.fingerprint=Object.values(model.settings.advisors||{}).filter(a=>a.setupRequired).map(a=>a.number).sort().join(',');return task;}
  function managerPulseRows(){
    const day=today(),open=(model.state.records||[]).filter(r=>!api.closed(r.management||{}));
    const missing=open.filter(r=>!String(r.management?.nextAction||'').trim()||!String(r.management?.reviewDate||'').trim());
    const rows=[
      {key:'open',label:'Open ROs',value:open.length,filter:''},
      {key:'overdue',label:'Overdue',value:open.filter(r=>r.management?.reviewDate&&r.management.reviewDate<day).length,filter:'overdue',urgent:true},
      {key:'due-today',label:'Due today',value:open.filter(r=>r.management?.reviewDate===day).length,filter:'due-today'},
      {key:'missing-action',label:'Missing plan',value:missing.length,filter:'missing-action',urgent:missing.length>0},
      {key:'long-2',label:'2+ days',value:open.filter(r=>Number(r.daysOpen)>=2).length,filter:'long-2'},
      {key:'long-5',label:'5+ days',value:open.filter(r=>Number(r.daysOpen)>=5).length,filter:'long-5',urgent:open.some(r=>Number(r.daysOpen)>=5)},
      {key:'needs-update',label:'Customer update',value:open.filter(r=>r.management?.communication==='Needs update').length,filter:'needs-update',urgent:open.some(r=>r.management?.communication==='Needs update')},
      {key:'comeback',label:'Comebacks',value:open.filter(r=>/comeback/i.test([api.status(r),r.sourceStatus,r.management?.statusDetail].join(' '))).length,filter:'comeback',urgent:open.some(r=>/comeback/i.test([api.status(r),r.sourceStatus,r.management?.statusDetail].join(' ')))}
    ];
    return rows;
  }
  function openPulseFilter(filter){
    go('open-ro');
    queueMicrotask(()=>{
      const control=$('attentionFilter');
      if(control){control.value=filter||'';control.dispatchEvent(new Event('change',{bubbles:true}));}
    });
  }
  function renderManagerPulse(host){
    if(!model.root)return;
    const section=document.createElement('section');section.className='manager-control-pulse';section.setAttribute('aria-label','Manager control pulse');
    const head=document.createElement('div');head.className='manager-control-pulse-head';head.innerHTML='<div><p class="eyebrow">CONTROL PULSE · AT RISK</p><strong>Finish work before starting more · RO risks from loaded source</strong></div>';
    head.append(button('Open RO Control',()=>openPulseFilter(''),'link-button'));
    section.append(head);
    const grid=document.createElement('div');grid.className='manager-control-pulse-grid';
    for(const row of managerPulseRows()){
      const card=button('',()=>openPulseFilter(row.filter),'manager-pulse-card'+(row.urgent&&row.value?' urgent':''));
      card.setAttribute('aria-label',row.label+': '+row.value);
      card.innerHTML='<span>'+esc(row.label)+'</span><strong>'+esc(row.value)+'</strong>';
      grid.append(card);
    }
    section.append(grid);host.append(section);
  }
  // A positive comparison is displayed only for two verified SAPR reports
  // covering successive completed days of the SAME operating month.
  // This is informational store pace, never trend-aware advisor coaching.
  function verifiedGrossPaceDirection(){
    const health=globalThis.__moondogFreshness?.sourceFreshness?.('sapr',{today:today()});
    if(!health?.safeForCurrent)return 'Improvement not verified: current SAPR source is missing or stale.';
    const workingProgress=globalThis.ServiceRefreshIntelligence?.workingProgress;
    if(typeof workingProgress!=='function')return 'Improvement not verified: SAPR working-day calculation is unavailable.';
    const progressFor=item=>workingProgress(item,{today:today(),hour:businessHour(),closeHour:18});
    const snapshots=Object.values(model.performance?.snapshots||{}).filter(item=>
      item?.validation?.saprDaysVerified===true&&
      item?.validation?.finalTotalsVerified===true&&
      Number.isFinite(item.saprDaysCompleted)&&item.saprDaysCompleted>0&&
      Number.isFinite(item.store?.cpGross)&&
      /^20\d{2}-\d{2}-\d{2}$/.test(String(item.periodEnd||''))&&
      /^20\d{2}-\d{2}-01$/.test(String(item.periodStart||''))
    ).map(item=>({item,progress:progressFor(item)}))
      .filter(entry=>Number.isFinite(entry.progress?.daysWorked)&&entry.progress.daysWorked>0)
      .sort((a,b)=>String(a.item.periodEnd).localeCompare(String(b.item.periodEnd))||
      String(a.item.importedAt||'').localeCompare(String(b.item.importedAt||'')));
    const latestEntry=snapshots.at(-1),latest=latestEntry?.item;
    if(!latest||latest.periodEnd!==health.periodEnd)
      return 'Improvement not verified: comparable current SAPR periods are unavailable.';
    const previous=snapshots.filter(entry=>entry.item.periodStart===latest.periodStart&&
      entry.item.periodEnd<latest.periodEnd&&entry.progress.daysWorked<latestEntry.progress.daysWorked).at(-1);
    if(!previous)return 'Improvement not verified: another comparable SAPR operating day is needed.';
    const earlier=previous.item.store.cpGross/previous.progress.daysWorked;
    const current=latest.store.cpGross/latestEntry.progress.daysWorked;
    if(!Number.isFinite(earlier)||!Number.isFinite(current))
      return 'Improvement not verified: comparable SAPR totals are unavailable.';
    const money=value=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(value);
    return current>earlier
      ?'CP gross per completed SAPR day improved: '+money(earlier)+' to '+money(current)+
        ' ('+previous.item.periodEnd+' → '+latest.periodEnd+').'
      :'No verified improvement in CP gross per completed SAPR day ('+
        previous.item.periodEnd+' through '+latest.periodEnd+').';
  }
  function managerDeferredCount(){
    const decisions=new Map();
    for(const event of state.events||[]){
      const details=event?.details||{};
      if(!details.taskId||!['deferred','completed','not-an-issue'].includes(details.action))continue;
      decisions.set(String(details.taskId),details);
    }
    // Deferred work is valid only while the SAME live task is suppressed by
    // the canonical eligibility engine. Source changes or urgency escalation
    // must move it back into Action now instead of labeling it safe to wait.
    const at=now();
    const pending=[...decisions].filter(([,item])=>{
      const until=Date.parse(item.until);
      return item.action==='deferred'&&Number.isFinite(until)&&until>at;
    });
    if(!pending.length)return 0; // Avoid a second 2,100-RO scan on ordinary Home renders.
    const currentTasks=new Map(allTasks().map(task=>[String(task.id),task]));
    return pending.filter(([id])=>{
      const task=currentTasks.get(id);
      return task&&!engine.eligible(task,state.events,at);
    }).length;
  }
  function renderManagerEvidence(host){
    const section=document.createElement('section');section.className='daily-manager-evidence';
    section.setAttribute('aria-label','Manager improvement and deferred work');
    const deferred=managerDeferredCount();
    for(const item of [
      {label:'Improving',detail:verifiedGrossPaceDirection(),view:'performance',action:'View verified performance'},
      {label:'Can wait',detail:deferred
        ?deferred+' manager-deferred task'+(deferred===1?'':'s')+' awaiting their recorded review time.'
        :'No active manager-deferred tasks recorded. Unreviewed work is not automatically safe to postpone.',
        view:'open-ro',action:'Review Open RO workload'}
    ]){
      const card=document.createElement('article');card.className='daily-manager-evidence-card';
      const heading=document.createElement('h3');heading.textContent=item.label;
      const detail=document.createElement('p');detail.textContent=item.detail;
      card.append(heading,detail,button(item.action,()=>go(item.view),'link-button'));
      section.append(card);
    }
    host.append(section);
  }
  function skippedAdvisorsToday(){
    const skipped=new Map();
    for(const event of state.events){
      const detail=event.details||{};
      if(detail.day!==today()||!['advisor-skip','advisor-unskip'].includes(detail.action))continue;
      const code=String(detail.advisorCode||'').trim();
      if(code)skipped.set(code,detail.action==='advisor-skip');
    }
    return new Set([...skipped].filter(([,value])=>value).map(([code])=>code));
  }
  function advisorCodeFor(task){
    const record=task?.record||model.state.records.find(item=>item.id===task?.recordId);
    return String(record?.advisorCode||record?.advisor||task?.advisor||'').trim();
  }
  async function changeAdvisorRotation(task,skipped){
    const code=advisorCodeFor(task);
    if(!code)throw Error('This RO does not have a recognized advisor.');
    const event=await api.event({action:skipped?'advisor-skip':'advisor-unskip',taskId:'advisor:'+code,
      taskType:'advisor-rotation',advisorCode:code,day:today(),hour:businessHour()});
    state.history.push(event);state.events.push(event);
    await selectNext();
  }
  function allTasks(){
    // Skip decisions depend on today's history, not on each individual RO.
    const skipped=skippedAdvisorsToday();
    return candidates().map(compactTask).filter(task=>
      task.type!=='ro'||!skipped.has(advisorCodeFor(task)));
  }
  function attentionTopThree(){
    if(!model.root)return [];
    const planner=globalThis.ServiceRefreshIntelligence;
    const operational=planner?.topFive(allTasks(),state.events,engine,now()) || allTasks().filter(task=>engine.eligible(task,state.events,now()));
    const needed=planner?.plan(api.reportRefreshRequests(today()),api.refreshHistory(),{at:new Date().toISOString(),today:today(),limit:8,timeZone:businessTimeZone()})||[];
    const reports=needed.map(item=>({id:'report:'+item.source,type:'report',source:item.source,
      title:'Gather '+item.label+' report',description:[item.range,item.instruction].filter(Boolean).join(' · '),
      next:[item.location,item.instruction].filter(Boolean).join(' · '),view:'tools',rank:item.rank||7,
      fingerprint:JSON.stringify([item.source,item.range,item.instruction])}));
    // One request per source, one current RO per task. Source needs compete with operational risk.
    return [...operational,...reports].sort((a,b)=>(a.rank||7)-(b.rank||7)||
      String(a.deadline||'9999').localeCompare(String(b.deadline||'9999'))||String(a.id).localeCompare(String(b.id)))
      .filter((item,index,items)=>items.findIndex(other=>other.id===item.id)===index).slice(0,3);
  }
  function localAdvisorHandoffText(items){
    const tasks=(Array.isArray(items)?items:[]).filter(item=>item?.type==='ro'&&item.record).slice(0,3);
    if(!tasks.length)return '';
    const validDate=value=>typeof value==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(value)&&
      globalThis.MoonDogFreshness?.validDateKey?.(value)===true;
    const validTime=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
    const allowedActions=new Set(['Resolve this RO question','Follow up on this commitment',
      'Keep this commitment today','Update this customer','Check this waiter','Review this comeback',
      'Unblock this RO','Review this 2+ day RO and assign a next step',
      'Complete the 5+ day RO action plan','Follow up on parts','Follow up on approval',
      'Check dispatch','Follow up on diagnosis','Review this RO']);
    const lines=['LOCAL ADVISOR HANDOFF','No customer names, RO numbers, VINs, or external message included.'];
    tasks.forEach((task,index)=>{
      const management=task.record.management||{};
      // Owner text is editable operational data, not a safe display label. Until
      // it is reconciled to the canonical advisor roster, never copy it out.
      const owner='';
      const date=validDate(management.reviewDate)?management.reviewDate:'';
      const time=validTime(management.reviewTime)?management.reviewTime:'';
      const next=allowedActions.has(task.title)?task.title:'Review assigned Open RO work';
      lines.push('',`Action ${index+1}`,`Next action: ${next}`,
        `Owner: ${owner||'Owner not shown'}`,
        `Follow-up: ${date?(time?`${date} ${time}`:`${date} (time not recorded)`):'Not recorded'}`);
      if(management.communication==='Needs update')lines.push('Customer update: Needs update');
    });
    return lines.join('\n');
  }
  async function publishMobilePage(interactive=false){
    if(!model.root||model.connectionState!=='CONNECTED'||model.workspaceConnectionCommittedRoot!==model.root)return {status:'not-connected'};
    if(state.mobile.busy){state.mobile.pending=true;return {status:'busy'};}
    const workspaceRoot=model.root,workspaceEpoch=state.mobile.workspaceEpoch,
      stillAuthorized=()=>model.root===workspaceRoot&&model.workspaceConnectionCommittedRoot===workspaceRoot&&state.mobile.workspaceEpoch===workspaceEpoch;
    state.mobile.busy=true;
    try{
      const mobile=globalThis.MoonDogMobileSnapshot;
      if(!mobile)return {status:'unavailable'};
      const priorities=attentionTopThree();
      const result=interactive?
        await mobile.connectPublisher(model,api,priorities,undefined,stillAuthorized):
        await mobile.autoPublish(model,api,priorities,undefined,stillAuthorized);
      if(!stillAuthorized()){state.mobile.pending=true;return {status:'workspace-changed'};}
      state.mobile.status=result.status||'';
      state.mobile.folder=result.folder||state.mobile.folder||'';
      if(result.status==='published')state.mobile.updatedAt=new Date().toISOString();
      return result;
    }catch(error){
      if(stillAuthorized()){
        state.mobile.status='error';
        console.warn('Read-only mobile page publish failed:',error?.message||error);
      }else state.mobile.pending=true;
      return {status:'error',error};
    }finally{
      state.mobile.busy=false;
      if(state.mobile.pending&&model.root&&model.connectionState==='CONNECTED'&&model.workspaceConnectionCommittedRoot===model.root){
        state.mobile.pending=false;queueMobilePublish(0);
      }
    }
  }
  function queueMobilePublish(delay=2500){
    if(state.mobile.timer)clearTimeout(state.mobile.timer);
    state.mobile.timer=null;
    if(state.mobile.busy){state.mobile.pending=true;return;}
    state.mobile.pending=false;
    state.mobile.timer=setTimeout(()=>{state.mobile.timer=null;void publishMobilePage(false).then(()=>{
      if(active()==='tools'&&$('dailyTools')?.dataset.category==='more')renderTools('more');
    });},delay);
    state.mobile.timer?.unref?.();
  }
  function mobileStatusText(){
    if(state.mobile.status==='published')return 'Auto-updating · last written '+new Date(state.mobile.updatedAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+(state.mobile.folder?' · '+state.mobile.folder:'');
    if(state.mobile.status==='permission-needed')return 'Folder remembered · reopen desktop Edge and allow folder access to resume updates.';
    if(state.mobile.status==='not-configured'||!state.mobile.status)return 'Not connected yet.';
    if(state.mobile.status==='error')return 'Last mobile-page update failed. Reconnect the SharePoint page folder.';
    return state.mobile.status.replace(/-/g,' ');
  }
  function openAttention(item){
    if(item.type==='report'){goTools('imports');return;}
    if(item.recordId){state.launched={id:item.id,recordId:item.recordId};api.openEdit(item.recordId);return;}
    go(item.view,item.anchor);
  }
  async function acknowledge(item,kind){
    await log(kind,item,{fingerprint:item.fingerprint,actual:item.actual,
      until:new Date(now()+120*60000).toISOString()});
    state.launched=null;await selectNext();
  }
  function refreshAttentionCount(items){
    const node=document.querySelector('[data-view="home"]');if(!node)return;
    let badge=node.querySelector('.manager-attention-count');
    if(!badge){badge=document.createElement('span');badge.className='manager-attention-count';node.append(badge);}
    badge.hidden=!items.length;badge.textContent=String(items.length);
    node.title=items.length?items.length+' management priorit'+(items.length===1?'y':'ies')+' ready':'Home';
  }
  async function selectNext(){
    state.operatingDate=today();
    state.selectedPhase=engine.phase(now());
    const ranked=rankedHomeSnapshot(),top=ranked.top,task=top[0]||null;
    state.current=task;state.editing=false;state.pending=false;state.error='';
    refreshAttentionCount(top);
    // Keep current priorities ready in the background without rebuilding hidden Home controls.
    if(active()==='home')renderHome(top,ranked);
    // Rendering the next task must not block controls on an ancillary
    // "surfaced" history write. User actions are persisted separately.
    // Do not write a surfaced entry during a navigation action.
  }
  async function ready(){
    // A new root is assigned before its records and settings finish loading.
    // CONNECTED may still describe the previous root until that work completes.
    if(!model.root||model.connectionState!=='CONNECTED'||model.workspaceConnectionCommittedRoot!==model.root){
      if(!state.current&&active()==='home')renderHome();
      return;
    }
    // Do not keep a Home task object from the prior Workspace while B loads.
    if(state.loadedRoot!==model.root&&state.current){
      state.current=null;state.editing=false;
      if(active()==='home')renderHome();
    }
    if(state.loadedRoot===model.root){await checkOperatingDate();refreshCurrent();return;}
    if(state.loading)return;
    const originRoot=model.root;
    state.loading=true;
    try{
      if(!await loadHistory()||model.root!==originRoot||model.workspaceConnectionCommittedRoot!==originRoot)return;
      state.loadedRoot=originRoot;
      await selectNext();
    }catch(error){say('Service Operations Dashboard could not read its task history. Check folder access and reconnect.');}
    finally{
      state.loading=false;
      // Retry an old-root read only after the new root's connection is complete.
      // The normal moondog-data event then also handles transitions after this
      // old read already settled; persistent same-root failures never self-retry.
      if(model.root&&model.root!==originRoot&&model.connectionState==='CONNECTED'&&
          model.workspaceConnectionCommittedRoot===model.root)
        queueMicrotask(()=>{void ready();});
    }
  }
  async function checkOperatingDate(){
    if(!model.root||model.connectionState!=='CONNECTED'||state.loading||state.busy)return;
    const day=today(),currentPhase=engine.phase(now());if(state.operatingDate===day&&state.selectedPhase===currentPhase)return;
    if(state.operatingDate===day&&state.editing)return;
    state.operatingDate=day;
    queueMobilePublish(1000);
    if(state.editing){state.pending=true;const target=$('dailyChanged');if(target)target.hidden=false;return;}
    await action(selectNext);
  }
  function refreshCurrent(){
    if(typeof model!=='undefined'&&model.workspaceConnectionCommittedRoot&&model.root&&model.workspaceConnectionCommittedRoot!==model.root)return;
    if(state.busy||state.loading)return;
    if(!state.editing){
      const ranked=rankedHomeSnapshot(),top=ranked.top,next=top[0];
      if(next?.id!==state.current?.id||next?.fingerprint!==state.current?.fingerprint){
        if(active()==='home')void action(selectNext);else void selectNext();
        return;
      }
      if(active()==='home')renderHome(top,ranked);else refreshAttentionCount(top);
      return;
    }
    const fresh=allTasks().find(t=>t.id===state.current?.id);
    if(!fresh||fresh.fingerprint!==state.current?.fingerprint){state.pending=true;const target=$('dailyChanged');if(target)target.hidden=false;}
  }
  async function action(fn){
    if(state.busy){say('Finishing the previous action. Please wait a moment, then try again.');return;}
    state.busy=true;say('');
    const controls=$('dailyTask')?.querySelectorAll('button');
    controls?.forEach(control=>{control.disabled=true;});
    $('dailyTask')?.setAttribute('aria-busy','true');
    try{await fn();}
    catch(error){say(error?.message||'This could not be saved. Check folder access and try again.');}
    finally{
      state.busy=false;
      $('dailyTask')?.removeAttribute('aria-busy');
      // The task may have changed while the action ran. Re-enable only
      // currently rendered controls, not detached prior task elements.
      $('dailyTask')?.querySelectorAll('button').forEach(control=>{control.disabled=false;});
    }
  }
  function compactField(form,label,key,value,control,needs){
    const item=document.createElement('div');item.className='daily-field';
    const heading=document.createElement('label');heading.textContent=label;control.name=key;control.id=`daily-${key}`;heading.htmlFor=control.id;
    control.value=value||'';
    const context=document.createElement('div');context.className='daily-field-context';const text=document.createElement('span');text.textContent=value||'Not recorded';
    const change=button('Change',()=>{context.hidden=true;control.hidden=false;control.focus();state.editing=true;},'link-button');context.append(text,change);
    control.hidden=!needs;context.hidden=needs;item.append(heading,context,control);form.append(item);
  }
  function roForm(task,host){
    const r=model.state.records.find(x=>x.id===task.recordId);if(!r)return;
    const original=JSON.stringify(r),m=r.management||{},indicator=api.cdkIndicator(r);
    const writtenBy=r.advisor||r.advisorCode||"Not identified",sourceTech=r.technician||r.technicianCode||m.currentTechnician||"Not identified";
    host.insertAdjacentHTML('beforeend',`<div class="daily-ro-context"><strong>RO ${esc(r.ro)}</strong><span>${esc(r.customer)}</span><span>${esc(r.vehicle||r.tagNumber)}</span><small><b>Written by:</b> ${esc(writtenBy)}${r.advisorCode&&r.advisor!==r.advisorCode?' · '+esc(r.advisorCode):''} &nbsp;·&nbsp; <b>Source technician:</b> ${esc(sourceTech)}</small>${indicator?`<em class="daily-cdk-indicator ${esc(indicator.kind)}">${esc(indicator.text)}</em>`:''}</div>`);
    const form=document.createElement('form');form.id='dailyRoForm';form.className='daily-ro-form';
    const autoNote=document.createElement('p');autoNote.className='daily-hint';autoNote.textContent='Known RO details are prefilled from saved commitments and available CDK source fields. Check unverified or outdated information before saving; missing customer updates and follow-up times are never guessed.';form.append(autoNote);
    const status=document.createElement('select');api.statuses(r).forEach(v=>status.add(new Option(v,v)));
    compactField(form,'Current condition','status',api.status(r),status,Boolean(api.clarification(r))||!m.updatedAt);
    const detail=document.createElement('select'),currentDetail=api.statusDetail(r);
    compactField(form,'Status detail','statusDetail',currentDetail,detail,false);const detailField=detail.closest('.daily-field');
    const other=document.createElement('input');other.maxLength=120;
    compactField(form,'Other status detail','statusDetailOther',m.statusDetailOther||'',other,false);const otherField=other.closest('.daily-field');
    function syncDetailFields(force=false){
      const options=api.statusDetails(status.value);detail.replaceChildren(new Option(options.length?'Choose detail':'No detail needed',''));options.forEach(v=>detail.add(new Option(v,v)));
      if(options.includes(currentDetail)&&!force)detail.value=currentDetail;detailField.hidden=!options.length;
      if(options.length&&(force||!currentDetail)){detail.hidden=false;detailField.querySelector('.daily-field-context').hidden=true;}
      const needsOther=detail.value==='Other';otherField.hidden=!needsOther;
      if(needsOther&&(force||!m.statusDetailOther)){other.hidden=false;otherField.querySelector('.daily-field-context').hidden=true;}
    }
    syncDetailFields(false);status.addEventListener('change',()=>syncDetailFields(true));detail.addEventListener('change',()=>{const needsOther=detail.value==='Other';otherField.hidden=!needsOther;if(needsOther){other.hidden=false;otherField.querySelector('.daily-field-context').hidden=true;}});
    const next=document.createElement('textarea');next.rows=2;next.required=true;compactField(form,'Next action','nextAction',m.nextAction,next,!m.nextAction||task.hard);
    const date=document.createElement('input');date.type='date';date.required=true;compactField(form,'Follow-up date','reviewDate',m.reviewDate,date,!m.reviewDate||m.reviewDate<=today());
    const time=document.createElement('input');time.type='time';compactField(form,'Follow-up time (optional)','reviewTime',m.reviewTime,time,false);
    const comm=document.createElement('select');api.communication.forEach(v=>comm.add(new Option(v||'Not recorded',v)));compactField(form,'Customer communication','communication',m.communication,comm,!m.communication||m.communication==='Needs update');
    const tech=document.createElement('input');tech.maxLength=120;compactField(form,'Current technician','currentTechnician',m.currentTechnician||r.technician||r.technicianCode||'',tech,false);
    if(!m.currentTechnician&&(r.technician||r.technicianCode)){
      const hint=document.createElement('small');hint.textContent='Prefilled from CDK technician'+(r.technician?'':' code')+' — verify current assignment.';tech.closest('.daily-field').append(hint);
    }
    const owner=document.createElement('input');compactField(form,'Follow-up owner','owner',m.owner||r.advisor||r.advisorCode||'',owner,false);
    const ownerAssignmentExplicit=document.createElement('input');ownerAssignmentExplicit.type='hidden';ownerAssignmentExplicit.name='ownerAssignmentExplicit';ownerAssignmentExplicit.value='false';form.append(ownerAssignmentExplicit);
    owner.addEventListener('input',()=>ownerAssignmentExplicit.value='true');
    if(m.ownerAssignmentSource!=="manager-confirmed"){
      const hint=document.createElement('small');hint.textContent=m.ownerAssignmentSource==="source-writer"||(!m.owner&&(r.advisor||r.advisorCode))?'Prefilled from RO writer, not a confirmed follow-up assignment. Verify ownership.':'Follow-up owner is not confirmed. Verify ownership.';owner.closest('.daily-field').append(hint);
    }
    const note=document.createElement('details');note.className='daily-note';note.innerHTML='<summary>Add note</summary><label for="daily-note">Update note</label><textarea id="daily-note" name="note" rows="2"></textarea>';note.querySelector('textarea').value=m.note||'';form.append(note);
    const actions=document.createElement('div');actions.className='daily-ro-actions';
    const close=button('This RO is closed',()=>action(async()=>{const saved=await api.closeRo(r.id);if(saved===true)await selectNext();}),'secondary daily-close-ro');
    const save=document.createElement('button');save.type='submit';save.className='primary daily-primary';save.textContent='Save and continue';actions.append(close,save);form.append(actions);
    form.addEventListener('input',()=>state.editing=true);form.addEventListener('change',()=>state.editing=true);
    form.addEventListener('submit',e=>{e.preventDefault();action(async()=>{const values=Object.fromEntries(new FormData(form));try{await api.saveHome(r.id,original,values);}catch(error){if(JSON.stringify(model.state.records.find(x=>x.id===r.id))!==original){state.pending=true;$("dailyChanged").hidden=false;}throw error;}const updated=compactTask(engine.roTask(model.state.records.find(x=>x.id===r.id),api,today(),now()));const savedTask=updated||task;await log('completed',savedTask,{fingerprint:savedTask.fingerprint,until:new Date(now()+(task.hard?30:120)*60000).toISOString()});await selectNext();});});
    host.append(form);
  }
  function importer(host,task=null){
    const input=document.createElement('input');input.type='file';input.accept='.xlsx,.csv,.pdf';input.hidden=true;
    const choose=button(task?`Import ${names[task.source]}`:'Choose a report',()=>input.click(),'primary daily-primary');
    input.addEventListener('change',()=>{const file=input.files[0];if(!file)return;input.value='';action(async()=>{const imported=await api.importFile(file);if(task&&imported===task.source)await log('completed',task,{until:new Date(now()+60000).toISOString()});await selectNext();if(active()==='tools')renderTools('imports');});});
    host.append(input,choose);
    const hint=document.createElement('p');hint.className='daily-hint';hint.textContent='Or place reports in “01 - DROP REPORTS HERE”. Service Operations Dashboard checks them automatically.';host.append(hint);
  }
  function renderRefreshStrip(host) {
    const planner=globalThis.ServiceRefreshIntelligence;
    if(!planner||!model.root)return;
    const at=new Date().toISOString(),items=planner.plan(api.reportRefreshRequests(today()),api.refreshHistory(),{
      at,today:today(),limit:3,timeZone:businessTimeZone()
    });
    const yoy=api.priorYearSapr?.();
    const sourceCurrent=globalThis.__moondogFreshness?.sourceFreshness?.('sapr',{today:today()});
    const hasSaprRequest=api.reportRefreshRequests(today()).some(item=>item.source==='performance');
    const usefulYoy=sourceCurrent?.safeForCurrent&&yoy?.status==='needs-history'&&
      yoy.estimatedEnd&&yoy.current?.daysWorked>0;
    if(!items.length&&!usefulYoy)return;
    const section=document.createElement('section');section.className='daily-data-needed';
    const title=document.createElement('h3');title.textContent='Data needed';section.append(title);
    const sources=api.sourceLocations?.()||{};
    for(const item of items){
      const row=document.createElement('div');row.className='daily-needed-row';
      const copy=document.createElement('div'),header=document.createElement('strong'),detail=document.createElement('small');
      header.textContent=item.range?`${item.label} · ${item.range}`:item.label;
      detail.textContent=[sources[item.source]||item.location,item.instruction].filter(Boolean).join(' · ');
      copy.append(header,detail);
      const action=button('Update',()=>{const picker=host.querySelector('#dailyRefreshPicker');picker.dataset.source=item.source;picker.click();},'secondary');
      const later=button('Not now',()=>actionWrap(async()=>{
        await api.recordRefresh(item.source,'not-now');renderHome();
      }),'link-button');
      row.append(copy,action,later);section.append(row);
    }
    if(usefulYoy&&!items.some(item=>item.source==='performance')){
      const record=planner.sourceRecord(api.refreshHistory(),'performance'),until=Date.parse(record.notNowUntil||'');
      if(!Number.isFinite(until)||until<=Date.now()){
        const row=document.createElement('div');row.className='daily-needed-row daily-yoy-hint';
        const detail=document.createElement('div');
        const title=document.createElement('strong');title.textContent='SAPR · Year-over-year comparison';
        const copy=document.createElement('small');
        copy.textContent=`DealerCentral → SAPR · ${yoy.periodStart} to about ${yoy.estimatedEnd} · Match ${yoy.current.daysWorked} working days. Confirm the prior SAPR days-worked count.`;
        detail.append(title,copy);row.append(detail,
          button('Update',()=>{const picker=host.querySelector('#dailyRefreshPicker');picker.dataset.source='performance';picker.click();},'secondary'),
          button('Not now',()=>actionWrap(async()=>{await api.recordRefresh('performance','not-now');renderHome();}),'link-button'));
        section.append(row);
      }
    }
    if(!section.querySelector('.daily-needed-row'))return;
    const input=document.createElement('input');input.type='file';input.id='dailyRefreshPicker';
    input.accept='.xlsx,.xls,.csv,.pdf,.docx';input.hidden=true;
    input.addEventListener('change',()=>{const file=input.files?.[0];if(!file)return;input.value='';
      actionWrap(async()=>{if(input.dataset.source)await api.recordRefresh(input.dataset.source,'requested');await api.importFile(file);await selectNext();});
    });
    host.append(section,input);
  }
  async function actionWrap(fn){await action(fn);}
  function attentionSecondaryDetail(item){
    if(item.type!=='ro')return item.next||item.description||'Review the source';
    const record=item.record||model.state.records.find(value=>value.id===item.recordId)||{};
    const management=record.management||{};
    const owner=management.ownerAssignmentSource==='manager-confirmed'?String(management.owner||'').trim():'';
    const status=api.status(record)||'Not confirmed';
    const detail=String(api.statusDetailLabel?.(record)||management.statusDetail||'').trim();
    const blocker=detail&&detail!==status?status+' — '+detail:detail||status;
    const operational=record.cdkOperational||{};
    const indicator=api.cdkIndicator(record);
    const sourceConfidence=indicator?.text||
      (operational.status&&!operational.stale?'Current source confirms '+operational.status:
        'Source status not confirmed by latest import');
    const source=model.state.source||{};
    const sourceName=source.fileName||source.sourceFile||'Current Open RO snapshot';
    const sourceDate=source.reportDate||source.coverageDate
      ?'Report period '+String(source.reportDate||source.coverageDate).slice(0,10)
      :'Report date not verified';
    const sourceModified=source.sourceModifiedAt?'File modified '+String(source.sourceModifiedAt).slice(0,10):'';
    const importTime=typeof source.importedAt==='string'&&
      /^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}/.test(source.importedAt)&&
      Number.isFinite(Date.parse(source.importedAt))
      ?'Imported '+new Date(source.importedAt).toISOString().slice(0,16).replace('T',' ')+' UTC'
      :'Import time not verified';
    const sourceContext=[sourceDate,sourceModified,importTime].filter(Boolean).join(' · ');
    return [
      'RO '+String(record.ro||''),
      'Follow-up owner: '+(owner||'Not confirmed'),
      'Follow-up date: '+(String(management.reviewDate||'').trim()||'Not set'),
      'Status / blocker: '+blocker,
      'Next step: '+(String(management.nextAction||'').trim()||'Confirm next action'),
      'Source confidence: '+sourceName+' · '+sourceContext+' · '+sourceConfidence
    ].join(' · ');
  }

  function renderOtherPriorities(task,host){
    const extra=attentionTopThree().filter(item=>item.id!==task?.id).slice(0,2);
    if(!extra.length)return;
    const section=document.createElement('section');section.className='daily-next-priorities';
    const heading=document.createElement('h3');heading.textContent='Up next';section.append(heading);
    for(const item of extra){
      const row=document.createElement('div');row.className='daily-priority-row';
      const copy=document.createElement('div'),title=document.createElement('strong'),detail=document.createElement('small');
      title.textContent=item.title;
      detail.className='daily-priority-context';detail.textContent=attentionSecondaryDetail(item);
      copy.append(title,detail);row.append(copy);
      if(item.type==='coaching')row.append(button('Advisor Notified',()=>action(()=>acknowledge(item,'completed')),'secondary'));
      else row.append(button(item.type==='report'?'Gather':'Open',()=>openAttention(item),'secondary'));
      row.append(button('Not Now',()=>action(async()=>{
        if(item.type==='report')await api.recordRefresh(item.source,'not-now');
        else await log('deferred',item,{until:engine.deferUntil(item,state.events,now()),fingerprint:item.fingerprint});
        await selectNext();
      }),'link-button'));
      section.append(row);
    }
    host.append(section);
  }

  const TOMORROW_PREP_TYPE='tomorrow-prep';
  const TOMORROW_PREP_REASONS=Object.freeze([
    ['history-review','History review'],['warranty-printout','Warranty printout'],
    ['menu','Menu'],['deferred-notes','Applicable deferred notes'],['presentation-plan','Presentation plan']
  ]);
  const validServiceDate=value=>typeof value==='string'&&globalThis.MoonDogFreshness?.validDateKey?.(value)===true;
  function tomorrowPrepEvents(){return state.history.filter(event=>event?.type==='daily-task'&&event.details?.taskType===TOMORROW_PREP_TYPE);}
  function tomorrowPrepNextAction(day){
    if(!day.batch)return'Enter and confirm the morning-issued appointment batch.';
    if(day.outcome.status==='not-reviewed'&&day.reviewed<day.batch.length)return'Complete the end-of-day review for each remaining appointment.';
    if(day.outcome.status==='incomplete')return'Resolve the recorded exceptions.';
    if(day.outcome.status==='no-pack-prepared')return'No pack was prepared for this service day.';
    return'No further action recorded.';
  }
  const TOMORROW_PREP_PATTERN_LABELS=Object.freeze({
    unscored:'Not scored · 0 reviewed',
    'sample-limited':'Sample limited · not classified',
    'none-observed':'No missed items recorded in this sample',
    'single-date-only':'Misses on one service date only · not recurring',
    recurring:'Repeated on multiple service dates · review context before coaching',
    systemic:'Systemic pattern · minimum thresholds met across advisor codes',
    'repeated-under-one-advisor':'Repeated under one advisor code · systemic threshold not met',
    'not-systemic':'Repeat observed · systemic threshold not met'
  });
  function renderTomorrowPrepPatterns(host,events,endDate){
    const summary=engine.tomorrowPrepPatternSummary(events,endDate),section=document.createElement('section');
    section.className='tomorrow-prep-patterns';section.setAttribute('aria-label','Power Pack coaching patterns');
    const heading=document.createElement('h3');heading.textContent='Power Pack coaching patterns';section.append(heading);
    const period=document.createElement('p');period.className='tomorrow-prep-pattern-note';
    period.textContent=`Confirmed end-of-day results from ${summary.startDate} through ${summary.endDate} · existing Workspace history only.`;section.append(period);
    const coverage=document.createElement('p');coverage.className='tomorrow-prep-pattern-coverage';
    coverage.textContent=`Reviewed outcomes: ${summary.team.reviewed} · Unreviewed appointments: ${summary.team.unreviewed} (unscored) · No pack prepared: ${summary.noPackDates} date${summary.noPackDates===1?'':'s'} · Selected dates without a confirmed batch: ${summary.missingBatchDates} (unscored; not assigned to advisors).`;
    if(summary.unattributedReviewed||summary.unattributedUnreviewed)
      coverage.textContent+=` Advisor code unavailable: ${summary.unattributedReviewed} reviewed, ${summary.unattributedUnreviewed} unreviewed; excluded from advisor detail.`;
    section.append(coverage);
    const thresholds=document.createElement('p');thresholds.className='tomorrow-prep-pattern-note';
    thresholds.textContent='Counts are reviewed misses, not fault findings. Repeated requires at least 2 service dates and 5 reviewed appointments for an advisor. Systemic requires at least 10 team reviews, 3 misses across 2 service dates, and 2 advisor codes with at least 5 reviews each. Smaller samples remain unclassified.';
    section.append(thresholds);
    if(!summary.datesWithRecords){
      const empty=document.createElement('p');empty.className='tomorrow-prep-pattern-empty';empty.textContent='No confirmed Power Pack results in this window. Nothing is scored.';section.append(empty);
    }else{
      const grid=document.createElement('div');grid.className='tomorrow-prep-pattern-grid';
      for(const [reason,label] of TOMORROW_PREP_REASONS){
        const team=summary.team.reasons[reason],card=document.createElement('article');
        card.className='tomorrow-prep-pattern-card';card.dataset.reason=reason;
        const title=document.createElement('h4');title.textContent=label;card.append(title);
        const teamLine=document.createElement('p');teamLine.className='tomorrow-prep-pattern-team';teamLine.textContent=summary.team.reviewed
          ?`Team: ${team.misses} miss${team.misses===1?'':'es'} / ${summary.team.reviewed} reviewed outcomes · ${TOMORROW_PREP_PATTERN_LABELS[team.pattern]}`
          :'Team: Not scored · 0 reviewed outcomes.';
        card.append(teamLine);
        const advisorList=document.createElement('ul');advisorList.className='tomorrow-prep-pattern-advisors';
        for(const advisor of summary.advisors){
          const metric=advisor.reasons[reason],item=document.createElement('li');item.dataset.advisorCode=advisor.advisorCode;
          item.textContent=advisor.reviewed
            ?`Advisor ${advisor.advisorCode}: ${metric.misses} miss${metric.misses===1?'':'es'} / ${advisor.reviewed} reviewed · ${TOMORROW_PREP_PATTERN_LABELS[metric.pattern]}`
            :`Advisor ${advisor.advisorCode}: Not scored · 0 reviewed; ${advisor.unreviewed} unreviewed.`;
          advisorList.append(item);
        }
        if(!summary.advisors.length){const item=document.createElement('li');item.textContent='No advisor-scoped reviewed outcomes.';advisorList.append(item);}
        card.append(advisorList);grid.append(card);
      }
      section.append(grid);
    }
    host.append(section);
  }
  async function recordTomorrowPrep(details){
    const root=model.root;
    if(!root||model.connectionState!=='CONNECTED'||model.workspaceConnectionCommittedRoot!==root)
      throw Error('Connect the intended Workspace before saving Tomorrow Prep.');
    const event=await api.event({taskType:TOMORROW_PREP_TYPE,...details});
    if(model.root!==root||model.workspaceConnectionCommittedRoot!==root)
      throw Error('Workspace changed while saving. Reconnect and verify the selected Workspace before continuing.');
    state.history.push(event);state.events.push(event);
    return event;
  }
  function renderTomorrowPrep(host){
    const section=document.createElement('section');section.className='tomorrow-prep';
    section.setAttribute('aria-label','Tomorrow Prep manager record');
    const heading=document.createElement('div');heading.className='tomorrow-prep-heading';
    const title=document.createElement('div'),eyebrow=document.createElement('p'),h=document.createElement('h2'),badge=document.createElement('span');
    eyebrow.className='eyebrow';eyebrow.textContent='Manager only · Morning-issued batch';
    h.textContent='Tomorrow Prep';badge.className='badge muted';badge.textContent='Workspace history';
    title.append(eyebrow,h);heading.append(title,badge);section.append(heading);
    const events=tomorrowPrepEvents(),selectedDate=engine.tomorrowPrepSelectedDate(events,today(),
      (date,days)=>globalThis.MoonDogFreshness.addDays(date,days),validServiceDate),
      day=engine.tomorrowPrepDay(events,selectedDate),advisors=api.advisors();
    const dateLabel=document.createElement('label');dateLabel.className='tomorrow-prep-date';dateLabel.append(document.createTextNode('Selected service date'));
    const date=document.createElement('input');date.type='date';date.value=selectedDate;date.required=true;date.setAttribute('aria-label','Selected service date');dateLabel.append(date);section.append(dateLabel);
    const next=document.createElement('p');next.className='tomorrow-prep-next';next.innerHTML='<strong>Next action</strong> '+esc(tomorrowPrepNextAction(day));section.append(next);
    const exceptions=document.createElement('p');exceptions.className='tomorrow-prep-exceptions';
    if(day.outcome.status==='incomplete')exceptions.textContent='Exceptions: '+day.incomplete+' appointment'+(day.incomplete===1?'':'s')+' incomplete; see each appointment outcome.';
    else if(day.outcome.status==='no-pack-prepared')exceptions.textContent='Exception: No pack prepared · one miss recorded.';
    else if(day.outcome.status==='complete')exceptions.textContent='Exceptions: none recorded.';
    else if(day.batch?.length&&day.reviewed)exceptions.textContent='Exceptions: remaining appointment outcomes are not recorded; each remains unscored.';
    else exceptions.textContent='Exceptions: end-of-day review not recorded; outcome remains unscored.';
    section.append(exceptions);
    const status=document.createElement('p');status.className='tomorrow-prep-status';
    status.textContent=day.batch?`End of day: ${day.reviewed}/${day.batch.length} appointments reviewed · ${day.incomplete} incomplete`:
      'End of day: '+({ 'not-reviewed':'Not reviewed · unscored','no-pack-prepared':'No pack prepared · one miss'}[day.outcome.status]||'Not reviewed · unscored');
    section.append(status);
    if(!model.root||model.connectionState!=='CONNECTED'||model.workspaceConnectionCommittedRoot!==model.root){
      const disconnected=document.createElement('p');disconnected.className='tomorrow-prep-hint';disconnected.textContent='Connect the intended Workspace to enter or review a pack.';section.append(disconnected);host.append(section);return;
    }
    renderTomorrowPrepPatterns(section,events,selectedDate);
    const sourceRoot=model.root,sourceAppointments=model.appointments?.days?.[selectedDate]?.appointments||[];
    date.addEventListener('change',()=>{
      const value=date.value;
      if(!validServiceDate(value)){date.value=selectedDate;return;}
      if(value===selectedDate)return;
      date.disabled=true;
      void recordTomorrowPrep({action:'service-date-selected',serviceDate:value}).then(()=>renderHome())
        .catch(error=>{date.disabled=false;date.value=selectedDate;status.textContent='Not saved: '+(error?.message||'Workspace write failed.');});
    });
    const batchTitle=document.createElement('h3');batchTitle.textContent='Morning-issued appointments';section.append(batchTitle);
    const batchNote=document.createElement('p');batchNote.className='tomorrow-prep-hint';
    batchNote.textContent=sourceAppointments.length
      ?'Enter only the batch issued this morning. Use local IDs and advisor assignment; customer names and external report aggregates are not used.'
      :'No verified local Arrivals rows are saved for this service date. Arrivals stay keyed to their verified report date; future service dates and visit types are not inferred. Enter the batch issued for this date and confirm it before saving.';
    section.append(batchNote);
    const rows=document.createElement('div');rows.className='tomorrow-prep-rows';section.append(rows);
    const batchLocked=Boolean(day.batch)||day.outcome.status!=='not-reviewed';
    const addAppointmentRow=(item={id:'appt_'+crypto.randomUUID(),time:'',advisorCode:''})=>{
      const row=document.createElement('div');row.className='tomorrow-prep-row';row.dataset.localId=item.id;
      const idLabel=document.createElement('span');idLabel.className='tomorrow-prep-local-id';idLabel.textContent=item.id;
      const time=document.createElement('input');time.type='time';time.value=item.time||'';time.required=true;time.setAttribute('aria-label','Appointment time');
      const advisor=document.createElement('select');advisor.required=true;advisor.setAttribute('aria-label','Assigned advisor');
      const choose=document.createElement('option');choose.value='';choose.textContent='Choose advisor';advisor.append(choose);
      advisors.forEach(person=>{const option=document.createElement('option');option.value=String(person.number);option.textContent=String(person.name||person.number);advisor.append(option);});
      advisor.value=String(item.advisorCode||'');
      const remove=button('Remove',()=>row.remove(),'link-button');remove.setAttribute('aria-label','Remove appointment '+item.id);
      if(batchLocked){time.disabled=true;advisor.disabled=true;remove.hidden=true;}
      row.append(idLabel,time,advisor,remove);rows.append(row);
    };
    const reuse=button('Reuse local appointments for this date',()=>{
      if(!sourceRoot||model.root!==sourceRoot||model.connectionState!=='CONNECTED'||model.workspaceConnectionCommittedRoot!==sourceRoot){
        status.textContent='Not loaded: reconnect the intended Workspace before reusing its local appointments.';return;
      }
      const currentAppointments=model.appointments?.days?.[selectedDate]?.appointments||[];
      const prepared=engine.tomorrowPrepPrefillAppointments(currentAppointments,advisors.map(person=>String(person.number)),
        ()=>`appt_${crypto.randomUUID()}`);
      if(!prepared.appointments.length){status.textContent='Not loaded: no local appointments have both a valid time and configured advisor.';return;}
      const hasDraft=[...rows.children].some(row=>row.querySelector('input[type=time]').value||row.querySelector('select').value);
      if(hasDraft&&!globalThis.confirm('Replace the current unsaved rows with local appointments for this date?'))return;
      rows.replaceChildren();prepared.appointments.forEach(addAppointmentRow);
      status.textContent=`Draft loaded: ${prepared.appointments.length} local appointments; ${prepared.omitted} omitted as duplicate, reassigned, or unusable. Save the issued batch to keep it in this Workspace.`;
    },'secondary');
    if(batchLocked||!sourceAppointments.length)reuse.hidden=true;
    section.append(reuse);
    (day.batch||[]).forEach(addAppointmentRow);
    if(!batchLocked)addAppointmentRow();
    const batchActions=document.createElement('div');batchActions.className='tomorrow-prep-actions';
    const add=button('Add appointment',()=>{if(rows.children.length<40)addAppointmentRow();},'secondary');
    const confirmLabel=document.createElement('label');confirmLabel.className='tomorrow-prep-confirm';
    const confirm=document.createElement('input');confirm.type='checkbox';confirmLabel.append(confirm,document.createTextNode(' I confirm this is the batch issued this morning.'));
    const saveBatch=button('Save issued batch',()=>{},'primary');
    if(batchLocked){add.hidden=true;confirmLabel.hidden=true;saveBatch.hidden=true;}
    if(day.outcome.status==='no-pack-prepared'){
      const closed=document.createElement('p');closed.className='tomorrow-prep-hint';closed.textContent='This date is closed: a pack was not prepared, and late appointments are not added here.';section.append(closed);
      rows.replaceChildren();batchActions.hidden=true;
    }
    batchActions.append(add,confirmLabel,saveBatch);section.append(batchActions);
    saveBatch.addEventListener('click',()=>{
      let appointments;
      try{appointments=engine.validateTomorrowPrepBatch([...rows.children].map(row=>({id:row.dataset.localId,
        time:row.querySelector('input[type=time]').value,advisorCode:row.querySelector('select').value})),advisors.map(person=>String(person.number)));}
      catch(error){status.textContent='Not saved: '+error.message;return;}
      if(!confirm.checked){status.textContent='Not saved: confirm this is the batch issued this morning.';return;}
      saveBatch.disabled=true;
      void recordTomorrowPrep({action:'morning-batch-confirmed',serviceDate:selectedDate,appointments}).then(()=>renderHome())
        .catch(error=>{saveBatch.disabled=false;status.textContent='Not saved: '+(error?.message||'Workspace write failed.');});
    });
    const outcomeTitle=document.createElement('h3');outcomeTitle.textContent='End-of-day outcomes · per appointment';section.append(outcomeTitle);
    const appointmentOutcomes=document.createElement('div');appointmentOutcomes.className='tomorrow-prep-outcomes';section.append(appointmentOutcomes);
    for(const appointment of day.batch||[]){
      const recorded=day.outcomes[appointment.id],card=document.createElement('article');card.className='tomorrow-prep-outcome';card.dataset.appointmentId=appointment.id;
      const appointmentHeading=document.createElement('strong');appointmentHeading.textContent=`${appointment.id} · ${appointment.time} · advisor ${appointment.advisorCode}`;card.append(appointmentHeading);
      const appointmentStatus=document.createElement('p');appointmentStatus.className='tomorrow-prep-outcome-status';
      appointmentStatus.textContent=recorded?`Outcome: ${recorded.status==='complete'?'Complete':'Incomplete'}`:'Outcome: Not reviewed · unscored';card.append(appointmentStatus);
      const outcomeReasons=document.createElement('div');outcomeReasons.className='tomorrow-prep-reasons';const reasonInputs=[];
      TOMORROW_PREP_REASONS.forEach(([key,label])=>{
        const wrapper=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.value=key;input.checked=recorded?.reasons.includes(key)||false;reasonInputs.push(input);wrapper.append(input,document.createTextNode(' '+label));outcomeReasons.append(wrapper);
        input.disabled=Boolean(recorded);
      });
      card.append(outcomeReasons);
      const outcomeActions=document.createElement('div');outcomeActions.className='tomorrow-prep-actions';
      const complete=button('Complete appointment',()=>saveOutcome(appointment.id,'complete',[]),'secondary');
      const incomplete=button('Save appointment incomplete',()=>saveOutcome(appointment.id,'incomplete',reasonInputs.filter(input=>input.checked).map(input=>input.value)),'secondary');
      complete.disabled=Boolean(recorded);incomplete.disabled=Boolean(recorded);outcomeActions.append(complete,incomplete);card.append(outcomeActions);appointmentOutcomes.append(card);
    }
    const noPack=button('No pack prepared · record one miss',()=>{
      if(day.batch){status.textContent='Not saved: a confirmed batch exists for this service date.';return;}
      noPack.disabled=true;
      void recordTomorrowPrep({action:'no-pack-prepared',serviceDate:selectedDate}).then(()=>renderHome())
        .catch(error=>{noPack.disabled=false;status.textContent='Not saved: '+(error?.message||'Workspace write failed.');});
    },'danger');
    function saveOutcome(appointmentId,result,reasons){
      if(day.outcomes[appointmentId]){status.textContent='Not saved: an end-of-day outcome is already recorded for this appointment.';return;}
      if(!day.batch){status.textContent='Not saved: confirm the morning-issued batch before recording this outcome. Use No pack prepared if no batch was issued.';return;}
      if(result==='incomplete'&&!reasons.length){status.textContent='Not saved: select at least one missing part for an incomplete outcome.';return;}
      const card=[...appointmentOutcomes.children].find(item=>item.dataset.appointmentId===appointmentId),buttons=card?.querySelectorAll('button')||[];
      buttons.forEach(item=>item.disabled=true);
      void recordTomorrowPrep({action:'eod-outcome-recorded',serviceDate:selectedDate,appointmentId,status:result,reasons}).then(()=>renderHome())
        .catch(error=>{buttons.forEach(item=>item.disabled=false);status.textContent='Not saved: '+(error?.message||'Workspace write failed.');});
    }
    noPack.disabled=Boolean(day.batch)||day.outcome.status==='no-pack-prepared';
    const noPackActions=document.createElement('div');noPackActions.className='tomorrow-prep-actions';noPackActions.append(noPack);section.append(noPackActions);
    host.append(section);
  }

  function renderHome(prioritizedTop=null){
    if(typeof model!=='undefined'&&model.workspaceConnectionCommittedRoot&&model.root&&model.workspaceConnectionCommittedRoot!==model.root){
      const host=$('dailyTask');
      if(host){host.replaceChildren();host.textContent='Connecting working folder…';}
      return;
    }
    // Automatic inbox ingestion can change the ranked tasks without a navigation.
    // Never let a completed report request remain the visible primary action.
    // Preserve any in-progress RO draft: only reconcile outside edit mode.
    let top=prioritizedTop;
    if(model.root&&state.loadedRoot&&!state.editing){
      top ||= attentionTopThree();
      const leading=top[0]||null;
      if(leading?.id!==state.current?.id||leading?.fingerprint!==state.current?.fingerprint)
        state.current=leading;
    }
    const host=$('dailyTask');host.replaceChildren();
    if(typeof renderTomorrowPrep==='function')renderTomorrowPrep(host);
    if(model.root){renderRefreshStrip(host);renderManagerPulse(host);}
    const skipped=skippedAdvisorsToday();
    if(skipped.size){
      const skipBar=document.createElement('div');skipBar.className='daily-advisor-skip-summary';
      skipBar.style.cssText='display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:12px 0';
      const label=document.createElement('span');
      label.textContent=skipped.size+' advisor'+(skipped.size===1?'':'s')+' skipped today';
      skipBar.append(label);
      for(const code of skipped){
        skipBar.append(button('Undo '+code,()=>action(async()=>{
          await changeAdvisorRotation({advisor:code},false);
        }),'link-button'));
      }
      host.append(skipBar);
    }
    // The legacy pulse and data strip remain available in detailed tools, never compete with Top 3.
    host.querySelector('.daily-data-needed')?.remove();
    const pulse=host.querySelector('.manager-control-pulse');
    if(pulse){
      pulse.querySelectorAll('.manager-pulse-card:not(.urgent)').forEach(card=>card.remove());
      if(!pulse.querySelector('.manager-pulse-card')){
        const note=document.createElement('p');note.className='daily-hint';
        note.textContent='No flagged RO risks in the loaded source. Confirm source freshness before treating this as clear.';
        pulse.append(note);
      }
    }
    if(!model.root){host.innerHTML='<p class="eyebrow">Your daily workspace</p><h2>Connect Service Operations Dashboard to begin</h2><p>Your saved work stays in the connected working folder.</p>';host.append(button('Connect working folder',()=>api.connect(),'primary'));return;}
    if(!state.loadedRoot&&!state.current){host.innerHTML='<h2>Loading your saved work…</h2>';return;}
    top ||= attentionTopThree();refreshAttentionCount(top);
    const task=state.current;
    if(!task){
      const empty=document.createElement('section');empty.className='daily-main-priority';
      empty.innerHTML='<p class="eyebrow">Action now</p><h2>No confirmed immediate priority selected</h2><p>Check source readiness and the complete Open RO workload; missing reports do not mean all work is finished.</p>';
      host.append(empty);
      if(pulse)host.append(pulse);
      renderManagerEvidence(host);
      return;
    }
    const focus=document.createElement('div');focus.className='daily-main-priority';focus.innerHTML=`<p class="eyebrow">Action now · Manager attention 1 of ${top.length}</p><h2>${esc(task.title)}</h2><p id="dailyError" role="alert" hidden></p><div id="dailyChanged" hidden>New information is available. Your draft is still here. <button type="button">Refresh this task</button></div>`;host.append(focus);
    $('dailyChanged').querySelector('button').onclick=()=>{if(discardDraftOk())action(selectNext);};
    if(task.type==='ro'){
      const code=advisorCodeFor(task);
      if(code){
        const control=document.createElement('div');control.className='daily-advisor-rotation';
        control.style.cssText='display:flex;justify-content:flex-end;gap:8px;margin:6px 0 14px';
        control.append(button("Skip advisor in today's rotation",()=>action(async()=>{
          if(state.editing&&!discardDraftOk())return;
          await changeAdvisorRotation(task,true);
        }),'secondary'));
        focus.append(control);
      }
      roForm(task,focus);
    }
    else{
      if(task.description){const p=document.createElement('p');p.className='daily-description';p.textContent=task.description.replace(/TREND DATA NEEDED · SAPR · /,'').replace(/historical snapshot/g,'historical report');focus.append(p);}
      if(task.type==='coaching'){const p=document.createElement('p');p.className='daily-description';p.textContent=`NEXT · ${task.next}`;focus.append(p);
        focus.append(button('View performance',()=>openAttention(task),'secondary'));}
      if(task.source)importer(focus,task);
      else{
        if(task.type==='questions')focus.append(button('View saved questions',()=>showReadOnly('Returned workbook questions',{questions:model.state.reviewQueue})));
        if(task.type!=='coaching')focus.append(button('Open '+(task.type==='settings'?'advisor settings':task.view==='open-ro'?'Open RO Control':task.view==='imports'?'workbook tools':task.view==='assign-next'?'Assign Next':'Advisor Performance'),()=>go(task.view,task.anchor),'primary'));
        focus.append(button(task.type==='coaching'?'Advisor Notified':'Addressed',()=>action(()=>acknowledge(task,'completed'))));
        if(task.type==='coaching')focus.append(button('Not an Issue',()=>action(()=>acknowledge(task,'not-an-issue')),'link-button'));
      }
    }
    const footer=document.createElement('div');footer.className='daily-task-footer';footer.append(button('Not Now',()=>action(async()=>{
      if(task.type==='report')await api.recordRefresh(task.source,'not-now');
      else await log('deferred',task,{until:engine.deferUntil(task,state.events,now()),fingerprint:task.fingerprint});
      await selectNext();})));focus.append(footer);
    const handoffText=localAdvisorHandoffText(top);
    if(handoffText){
      const handoff=document.createElement('section');handoff.className='daily-handoff card';
      handoff.setAttribute('aria-labelledby','dailyHandoffTitle');
      const title=document.createElement('h3');title.id='dailyHandoffTitle';title.textContent='Advisor handoff · local copy';
      const note=document.createElement('p');note.textContent='Copies the selected Open RO actions only. Customer and RO identifiers stay out; nothing is sent.';
      const copy=button('Copy advisor handoff',async()=>{
        try{if(!navigator.clipboard?.writeText)throw new Error('Clipboard unavailable');await navigator.clipboard.writeText(handoffText);say('Advisor handoff copied locally. No message was sent.');}
        catch(_){say('Could not copy the advisor handoff in this browser. Nothing was sent.');}
      },'secondary');
      handoff.append(title,note,copy);host.append(handoff);
    }
    renderOtherPriorities(task,host);
    if(pulse)host.append(pulse);
    renderManagerEvidence(host);
    say(state.error);
  }

  // #58-03: Reuse a fully painted Home on a verified, unchanged return.
  // A source/permission update, new task event, date/minute boundary, or
  // Workspace switch invalidates the receipt before Home becomes actionable.
  let homePaintReceipt=null;
  function homePaintSignature(){
    const lastEvent=state.events?.at(-1);
    return JSON.stringify([
      today(),businessHour(),Math.floor(now()/60000),
      model.state?.updatedAt,model.state?.records?.length,model.state?.source?.importedAt,
      model.appointments?.updatedAt,model.performance?.updatedAt,
      model.operationalMetrics?.updatedAt,model.assignNext?.updatedAt,
      model.settings?.updatedAt,model.recovery?.updatedAt,
      state.events?.length||0,lastEvent?.id,lastEvent?.at,
      state.current?.id,state.current?.fingerprint
    ]);
  }
  // The ranking engine releases deferred/completed suppressions at an exact
  // timestamp, not just a minute boundary. Capture the next such boundary
  // when painting so a same-minute Home return never displays stale tasks.
  function nextHomeEligibilityBoundary(at){
    let next=Infinity;
    for(const event of state.events||[]){
      const details=event?.details;
      if(!['deferred','completed'].includes(details?.action))continue;
      const until=Date.parse(details?.until||'');
      if(Number.isFinite(until)&&until>at&&until<next)next=until;
    }
    // Report refresh snoozes use the same exact-time semantics but live in
    // private Settings, outside the operational task-event history.
    for(const source of Object.values(api.refreshHistory()?.sources||{})){
      const until=Date.parse(source?.notNowUntil||'');
      if(Number.isFinite(until)&&until>at&&until<next)next=until;
    }
    return next;
  }
  // Preserve the exact ranking window when a caller hands priorities into
  // Home. A task/report deadline can cross while ranking itself, before any
  // DOM paint begins. Retry once rather than certifying that stale snapshot.
  function homeTimeWindowValid(start,finish,deadline){
    return finish>=start&&Math.floor(start/60000)===Math.floor(finish/60000)&&
      finish<deadline;
  }
  function rankedHomeSnapshot(){
    let result=null;
    for(let attempt=0;attempt<2;attempt++){
      const startedAt=now(),nextEligibilityBoundary=nextHomeEligibilityBoundary(startedAt);
      const top=attentionTopThree(),finishedAt=now();
      result={top,startedAt,nextEligibilityBoundary,
        stable:homeTimeWindowValid(startedAt,finishedAt,nextEligibilityBoundary)};
      if(result.stable)break;
    }
    return result;
  }
  const renderHomeWithFullRefresh=renderHome;
  renderHome=function(prioritizedTop=null,ranked=null){
    // Never leave a prior receipt actionable through a failed or interrupted
    // repaint. A supplied ranking without a matching verified time window
    // must be recomputed before the visible task gets rendered.
    homePaintReceipt=null;
    const needsRanking=model.root&&state.loadedRoot&&!state.editing;
    if(needsRanking&&(!ranked||ranked.top!==prioritizedTop||!ranked.stable||
      !homeTimeWindowValid(ranked.startedAt,now(),ranked.nextEligibilityBoundary))){
      ranked=rankedHomeSnapshot();
      prioritizedTop=ranked.top;
    }
    const paintStartedAt=now(),paintBoundary=nextHomeEligibilityBoundary(paintStartedAt);
    const result=renderHomeWithFullRefresh(prioritizedTop);
    const signature=homePaintSignature(),paintFinishedAt=now();
    const timeStable=homeTimeWindowValid(paintStartedAt,paintFinishedAt,paintBoundary)&&
      (!needsRanking||(ranked?.stable&&homeTimeWindowValid(
        ranked.startedAt,paintFinishedAt,ranked.nextEligibilityBoundary)));
    homePaintReceipt=timeStable&&model.root&&state.loadedRoot===model.root&&
      model.workspaceConnectionCommittedRoot===model.root?
      {root:model.root,signature,nextEligibilityBoundary:Math.min(
        paintBoundary,ranked?.nextEligibilityBoundary??Infinity)}:null;
    return result;
  };
  function canReuseHomeOnReturn(){
    return Boolean(
      homePaintReceipt&&model.root===homePaintReceipt.root&&
      state.loadedRoot===model.root&&model.workspaceConnectionCommittedRoot===model.root&&
      model.connectionState==="CONNECTED"&&!model.pendingRoot&&
      !state.busy&&!state.loading&&!state.editing&&!state.pending&&
      now()<homePaintReceipt.nextEligibilityBoundary&&
      homePaintReceipt.signature===homePaintSignature()&&
      $('dailyTask')&&$('view-home')?.contains($('dailyTask'))
    );
  }

  function settingsCategory(category){
    const feature=settingsFeatures.find(item=>item.key===category);
    if(!feature)return;
    if(feature.view){go(feature.view);return;}
    const host=$('view-settings');
    const targets=feature.targets.map(id=>$(id)).filter(el=>el&&host.contains(el));
    if(!targets.length){goTools('settings');say(`${feature.label} is unavailable in this application copy.`);return;}
    go('settings');
    host.querySelectorAll('.daily-settings-back').forEach(e=>e.remove());
    const back=button('‹ Change how Service Operations Dashboard works',()=>goTools('settings'));back.classList.add('daily-settings-back');host.prepend(back);
    const selected=new Set(targets.map(el=>el.closest('.card')).filter(Boolean));
    const cards=host.querySelectorAll('.card');cards.forEach(card=>card.classList.toggle('daily-settings-hidden',!selected.has(card)));
    if(category==='advanced')cards.forEach(card=>{if(/diagnostic|new.store|handoff/i.test(card.id+' '+card.className))card.classList.remove('daily-settings-hidden');});
    if(category==='recovery')$('backupRecoverySection')?.classList.remove('daily-settings-hidden');
    if(category==='updates')targets[0].scrollIntoView({block:'start'});
  }
  function goTools(category){go('tools');renderTools(category);}

  // Report action planning is separate from rendering. Every source retains its
  // verified evidence; optional missing dates never imply an urgent import.
  function reportPresentationPlan(rows,asOf){
    const result={now:[],soon:[],historical:[],optional:[],reference:[]};
    const valid=date=>/^20\d{2}-\d{2}-\d{2}$/.test(String(date||""))&&date<=asOf;
    for(const row of rows){
      const state=row.need?.state||"OPTIONAL";
      // The current Monday release may not be published yet; keep it
      // in Awaiting Release rather than calling it a historical gap.
      const dates=[...new Set((row.trend?.missing||[]).filter(date=>
        valid(date)&&!(row.key==='menu'&&
          row.need?.state==='AWAITING RELEASE'&&
          date===globalThis.MoonDogFreshness?.mondayFor(asOf))
      ))].sort();
      if(['ON DEMAND','REFERENCE'].includes(state)){result.reference.push({row,dates});continue;}
      if(state==='NEED NOW')result.now.push({row,dates});
      else if(state==='NEED SOON'||state==='AWAITING RELEASE')result.soon.push({row,dates});
      else result.optional.push({row,dates});
      if(row.trend?.kind==='required'&&dates.length)
        result.historical.push({row,dates});
    }
    return result;
  }
  function reportDateLabel(date){
    return /^20\d{2}-\d{2}-\d{2}$/.test(date||'')
      ?new Date(date+'T12:00:00Z').toLocaleDateString(undefined,{timeZone:'UTC',weekday:'short',month:'short',day:'numeric',year:'numeric'})
      :(date||'Not established');
  }
  function reportPeriodInstruction(row,dates,mode,asOf){
    const key=row.key;
    if(mode==='historical'){
      if(key==='sapr')
        return dates.map(day=>'SAPR: '+reportDateLabel(day.slice(0,7)+'-01')+' through '+reportDateLabel(day));
      if(key==='menu')return dates.map(day=>'Menu Sales: actual weekly release '+reportDateLabel(day));
      return dates.map(day=>row.source+': verified observation '+reportDateLabel(day));
    }
    if(key==='openRo')return ['Current Open RO snapshot for '+reportDateLabel(asOf)];
    if(key==='csi')return ['Latest validated cumulative CSI Store / Responses export'];
    if(key==='sapr')return [row.need?.actions?.[0]||'Current verified month-to-date SAPR'];
    if(key==='menu')return [row.need?.actions?.[0]||'Current Monday Menu Sales release'];
    if(key==='nextAppointments')return ['One current verified upcoming-appointments report or approved substitute'];
    const message=row.need?.actions?.[0];
    return [message||('Latest available '+row.source+' report')];
  }
  function renderReportImportCard(row,{mode='now',dates=[],asOf,options,detailOnly=false}){
    const entry=document.createElement('article');
    entry.className='daily-source-row';
    entry.dataset.source=row.key;
    entry.dataset.reportMode=mode;
    const header=document.createElement('div');header.className='daily-report-head';
    const name=document.createElement('strong');name.textContent=row.source;
    const state=document.createElement('span');state.className='daily-report-state';
    state.textContent=mode==='historical'?'Required history — '+dates.length+' missing'
      :mode==='now'?'Needed now':mode==='soon'?(row.need?.state==='AWAITING RELEASE'?'Awaiting release':'Needed soon')
      :mode==='reference'?(row.need?.state==='ON DEMAND'?'On demand':'Reference')
      :(row.need?.state==='CURRENT'?'Current / optional history':'Optional');
    header.append(name,state);entry.append(header);
    if(detailOnly&&row.need?.state==='ON DEMAND'){
      entry.append(button('Generate / workbook tools',()=>go('imports'),'daily-report-import'));
    }
    if(!detailOnly){
      const primary=document.createElement('div');primary.className='daily-report-primary';
      const explanation=document.createElement('div');
      const period=document.createElement('span');period.className='daily-report-period';
      period.textContent=reportPeriodInstruction(row,dates,mode,asOf)[0];
      const reason=document.createElement('p');reason.className='daily-report-explanation';
      reason.textContent=mode==='historical'
        ?'Each missing point requires its own verified report; later cumulative exports cannot recreate it.'
        :row.need?.reason||row.trend?.status||'Retained report evidence.';
      explanation.append(period,reason);primary.append(explanation);
      if(mode==='now'||mode==='historical'||(mode==='soon'&&row.need?.state!=='AWAITING RELEASE')){
        primary.append(button('Import '+row.source,()=>options.querySelector('input[type="file"]')?.click(),'daily-report-import'));
      }
      entry.append(primary);
    }
    const sourceInfoKey=({openRo:'open-ro',sapr:'performance',menu:'menu-sales',nextAppointments:'next-appointments',
      mediaAsr:'media-asr',mediaAsrTech:'media-asr-tech'})[row.key]||row.key.replace(/[A-Z]/g,letter=>'-'+letter.toLowerCase());
    const sourceInfo=globalThis.ServiceRefreshIntelligence?.catalog?.[sourceInfoKey];
    if(sourceInfo&&mode!=='reference'){
      const where=document.createElement('div');where.className='daily-report-source';
      const current=api.sourceLocations?.()?.[sourceInfoKey]||sourceInfo.location;
      const caption=document.createElement('small');caption.textContent='Source: '+current;
      where.append(caption);entry.append(where);
    }
    const evidence=document.createElement('details');evidence.className='daily-report-details';
    const summary=document.createElement('summary');summary.textContent='Coverage and verification details';
    evidence.append(summary);
    const lines=[
      'Status: '+(row.status||'Unverified'),
      'Last validated import: '+(row.lastSuccessfulImport||'Not loaded'),
      ...(row.key==='openRo'
        ? ['Coverage: current verified snapshot only; no historical date range or trend is required.']
        : ['Represented period: '+(row.period||'Not established'),'Evidence: '+(row.trend?.status||'Not established')]),
      row.coverage?.summary||'',
      row.trend?.recovery||'',
      row.trend?.note||''
    ].filter(Boolean);
    for(const line of lines){const p=document.createElement('p');p.textContent=line;evidence.append(p);}
    if(mode==='historical'&&dates.length){
      const list=document.createElement('ol');
      for(const instruction of reportPeriodInstruction(row,dates,mode,asOf)){
        const li=document.createElement('li');li.textContent=instruction;list.append(li);
      }
      evidence.append(list);
    }else if(mode==='optional'&&dates.length){
      const info=document.createElement('p');info.textContent=dates.length+' optional historical observations: '+dates.map(reportDateLabel).join(', ');
      evidence.append(info);
    }
    if(row.coverage?.details?.length){
      const more=document.createElement('details'),moreSummary=document.createElement('summary');moreSummary.textContent='Additional source evidence';
      more.append(moreSummary);
      for(const line of row.coverage.details){const p=document.createElement('p');p.textContent=line;more.append(p);}
      evidence.append(more);
    }
    entry.append(evidence);
    return entry;
  }
  function renderReportAvailability(options,rows){
    const section=document.createElement('details');section.className='daily-report-optional';section.dataset.reportSection='availability';
    const heading=document.createElement('summary');heading.textContent='Report schedule & availability';section.append(heading);
    const p=document.createElement('p');p.className='daily-hint';p.textContent='Observed import intervals are not proof of a publication schedule. Changing availability does not change verified data or erase gaps.';section.append(p);
    for(const row of rows.filter(r=>['sapr','nextAppointments','vir','menu','sor','efficiency','mediaAsr','mediaAsrTech'].includes(r.key))){
      const box=document.createElement('div');box.className='daily-source-row';box.dataset.source=row.key;
      const head=document.createElement('strong');head.textContent=row.source;box.append(head);
      const control=document.createElement('div');control.className='daily-report-cadence-control';
      const label=document.createElement('label');label.textContent='Availability';label.htmlFor='daily-cadence-'+row.key;
      const picker=document.createElement('select');picker.id='daily-cadence-'+row.key;
      for(const [value,name] of [['auto','Auto — keep learning'],['daily','Daily'],['weekly','Weekly'],['monthly','Monthly'],['irregular','Irregular'],['on-demand','On demand'],['unavailable','Not available']])picker.add(new Option(name,value));
      const saved=api.reportCadenceOverrides?.()?.[row.key]||{};
      picker.value=saved.value||'auto';
      const release=document.createElement('select');release.setAttribute('aria-label','Release day for '+row.source);
      const populate=()=>{
        release.replaceChildren();
        release.hidden=!['weekly','monthly'].includes(picker.value);
        if(picker.value==='weekly'){
          for(const [i,d] of ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].entries())
            release.add(new Option(d,String(i)));
          release.value=String(Number.isInteger(saved.releaseDay)?saved.releaseDay:1);
        }else if(picker.value==='monthly'){
          for(let i=1;i<=31;i++)release.add(new Option('Day '+i,String(i)));
          release.value=String(Number.isInteger(saved.releaseDay)?saved.releaseDay:1);
        }
      };
      populate();
      const save=()=>action(async()=>{
        await api.saveReportCadence(row.key,picker.value,release.hidden?null:Number(release.value));
        renderTools('imports');
        $('dailyTools').querySelector('[data-report-section="availability"]').open=true;
      });
      picker.addEventListener('change',()=>{populate();save();});
      release.addEventListener('change',save);
      const evidence=api.reportCadenceEvidence?.(row.key)||{};
      const confidence=document.createElement('small');confidence.textContent=
        'Observed '+(evidence.samples||0)+' imports'+(evidence.learned?' · Pattern: '+evidence.learned:' · Pattern not established')+
        ' · Official release schedule not independently confirmed.';
      control.append(label,picker,release,confidence);box.append(control);
      const key=({sapr:'performance',menu:'menu-sales',nextAppointments:'next-appointments',mediaAsr:'media-asr',mediaAsrTech:'media-asr-tech'})[row.key]||row.key;
      const source=globalThis.ServiceRefreshIntelligence?.catalog?.[key];
      if(source){
        const location=document.createElement('div');location.className='daily-report-source';
        const label=document.createElement('small');
        const current=api.sourceLocations?.()?.[key]||source.location;
        label.textContent='Get it from: '+current;
        location.append(label,button('Change location',()=>action(async()=>{
          const next=prompt('Where do you get '+source.label+'?',current);
          if(next===null||!next.trim()||next.length>200)return;
          await api.saveSourceLocation(key,next);
          renderTools('imports');
          $('dailyTools').querySelector('[data-report-section="availability"]').open=true;
        }),'link-button'));
        box.append(location);
      }
      section.append(box);
    }
    options.append(section);
  }
  // Universal, local-only Paste & Learn view. Parsing and preview cannot write;
  // only the separate confirmed Import action calls the guarded destination.
  function renderPasteLearn(host){
    const engine=globalThis.MoonDogPasteLearn,bridge=api.pasteLearn;
    const intro=document.createElement('p');intro.className='daily-hint';
    intro.textContent='Paste text or a copied table from a work system. CDK Repair Orders can be imported after review; other learned layouts remain read-only until approved for an operational destination.';
    host.append(intro);
    const label=document.createElement('label');label.htmlFor='dailyPasteInput';label.textContent='Paste copied information';
    const input=document.createElement('textarea');input.id='dailyPasteInput';input.rows=10;
    input.placeholder='Press Ctrl+V here. No report file is needed.';
    input.autocomplete='off';input.spellcheck=false;input.maxLength=engine?.MAX_TEXT||1600000;
    let html="",controller=null,activeNonce="",working=false,lastResult=null;
    input.addEventListener('paste',event=>{
      html=(event.clipboardData?.getData('text/html')||'').slice(0,engine?.MAX_TEXT||1600000);
      // Native paste inserts plain text. No permission prompt or HTML injection.
      bridge.clear();activeNonce="";lastResult=null;
    });
    input.addEventListener('input',()=>{bridge.clear();activeNonce="";lastResult=null;result.replaceChildren();});
    host.append(label,input);
    const controls=document.createElement('div');controls.className='daily-paste-controls';
    const analyze=button('Understand Text',()=>void begin(),'daily-primary');
    const cancel=button('Cancel analysis',()=>{controller?.abort();},'link-button');cancel.disabled=true;
    const clear=button('Clear',()=>{
      controller?.abort();input.value="";html="";bridge.clear();activeNonce="";lastResult=null;
      result.replaceChildren();progress.hidden=true;status.textContent='Ready for pasted text.';
      input.focus();
    },'link-button');
    const teach=button('Teach MoonDog',()=>renderTeachingForm(),'link-button');
    controls.append(analyze,cancel,teach,clear);host.append(controls);
    const progressWrap=document.createElement('div');progressWrap.className='daily-paste-progress';progressWrap.hidden=true;
    const progressLabel=document.createElement('label');progressLabel.textContent='Understanding pasted information';
    progressLabel.htmlFor='dailyPasteProgress';
    const progress=document.createElement('progress');progress.id='dailyPasteProgress';progress.max=1;
    progress.setAttribute('aria-label','Text analysis progress');
    const status=document.createElement('p');status.className='daily-paste-status';status.setAttribute('role','status');
    status.setAttribute('aria-live','polite');status.textContent='Ready for pasted text.';
    progressWrap.append(progressLabel,progress);host.append(progressWrap,status);
    const result=document.createElement('section');result.className='daily-paste-preview';host.append(result);
    const lessons=document.createElement('section');lessons.className='daily-paste-lessons';host.append(lessons);
    function line(parent,text,tag='p',cls=''){
      const el=document.createElement(tag);if(cls)el.className=cls;el.textContent=text;parent.append(el);return el;
    }
    function setWorking(next){
      working=next;analyze.disabled=next;clear.disabled=next;teach.disabled=next;cancel.disabled=!next;
      input.disabled=next;progressWrap.hidden=!next;
    }
    function updateProgress(info){
      if(!working)return;
      const message=info?.stage||'Analyzing text';
      if(Number.isFinite(info?.total)&&info.total>0&&Number.isFinite(info.completed)){
        progress.max=info.total;progress.value=Math.min(info.completed,info.total);
        status.textContent=message+' — '+info.completed+' of '+info.total+(info.elapsedMs!==undefined?' · '+info.elapsedMs+' ms':'');
      }else{progress.removeAttribute('value');status.textContent=message+'…';}
    }
    async function begin(){
      if(working)return;
      controller=new AbortController();const current=controller;
      setWorking(true);result.replaceChildren();lessons.replaceChildren();activeNonce="";lastResult=null;
      progress.removeAttribute('value');status.textContent='Identifying source…';
      try{
        const outcome=await bridge.analyze({text:input.value,html},updateProgress,current.signal);
        if(current.signal.aborted)return;
        progress.max=1;progress.value=1;lastResult=outcome;activeNonce=outcome.nonce||"";
        status.textContent='Analysis complete'+(outcome.canCommit?' — ready for verified import':' — review or teaching required')+'.';
        renderResult(outcome);
      }catch(error){
        if(error.name==='AbortError')status.textContent='Analysis canceled — no operational data changed.';
        else status.textContent=error.message||'The text could not be analyzed.';
      }finally{if(current===controller){setWorking(false);progressWrap.hidden=false;}}
    }
    function renderResult(outcome){
      result.replaceChildren();
      line(result,(outcome.kind?.name||'Unknown format')+' — '+(outcome.kind?.status||'unknown'),'h3');
      line(result,'Records detected: '+(outcome.detected||0)+' · verified: '+(outcome.valid||0));
      if(outcome.counts)line(result,'New: '+outcome.counts.new+' · Updated: '+outcome.counts.updated+
        ' · Unchanged: '+outcome.counts.unchanged+' · Issues: '+outcome.counts.invalid);
      line(result,'Scope: '+(outcome.scope||'Not established'));
      if(outcome.warnings?.length){
        const list=document.createElement('ul');
        for(const item of outcome.warnings.slice(0,15))line(list,item,'li');
        result.append(list);
      }
      if(outcome.issues?.length){
        const exceptions=document.createElement('details');
        const heading=document.createElement('summary');
        heading.textContent='Review '+outcome.issues.length+' exceptions';exceptions.append(heading);
        line(exceptions,'Verify incomplete or conflicting records against CDK before correcting the source. These records are excluded from the approved partial import.');
        const list=document.createElement('ol');
        for(const issue of outcome.issues.slice(0,100))line(list,String(issue),'li');
        exceptions.append(list);result.append(exceptions);
      }
      if(outcome.changes?.length){
        const details=document.createElement('details');
        const summary=document.createElement('summary');summary.textContent='Proposed source changes ('+outcome.changes.length+' shown)';details.append(summary);
        // The details list is collapsed by default. Defer potentially
        // thousands of nested DOM nodes until a user actually expands it.
        // Preserve full source change detail and keyboard/summary semantics.
        let materialized=false;
        details.addEventListener('toggle',()=>{
          if(!details.open||materialized)return;
          materialized=true;
          const ul=document.createElement('ul');
          for(const item of outcome.changes){
            const entry=line(ul,'RO '+item.ro+': '+item.kind,'li');
            if(item.fields?.length){
              const fields=document.createElement('ul');
              for(const change of item.fields)line(fields,change.field+': '+String(change.before||'(blank)')+' → '+String(change.after||'(blank)'),'li');
              entry.append(fields);
            }
          }
          details.append(ul);
        });
        result.append(details);
      }
      if(outcome.canCommit&&activeNonce){
        const save=button('Import Verified Data',async()=>{
          if(!confirm('Import verified source fields for '+outcome.valid+' ROs? Missing vehicles will NOT be closed. Management notes are preserved.'))return;
          save.disabled=true;
          try{
            const committed=await bridge.commit(activeNonce);activeNonce="";
            line(result,committed.status==='unchanged'?'Already current — nothing new was written':
              'Saved and verified: '+committed.added+' new, '+committed.updated+' updated. Missing ROs closed: 0.','p','daily-paste-success');
            status.textContent=committed.warning||'Import complete. Original pasted text was not retained.';
          }catch(error){line(result,error.message||'Commit failed. Review your workspace.','p','daily-paste-error');}
          finally{save.disabled=false;}
        },'daily-primary');
        result.append(save);
      }else if(!outcome.kind?.sourceId){
        const hint=button('Teach this layout',()=>renderTeachingForm(),'link-button');result.append(hint);
      }
    }
    function renderTeachingForm(){
      lessons.replaceChildren();
      line(lessons,'Teach a source layout','h3');
      line(lessons,'Learning saves approved headers and field mappings locally. New sources stay review-only; teaching does not authorize changes to Open RO Control.');
      const structure=engine?.suggestedStructure(input.value)||{kind:'unknown',headers:[]},headers=structure.headers;
      if(headers.length<2){
        line(lessons,'This text has no recognizable table or labeled fields. Free-form text needs an approved source adapter before it can be taught reliably.','p','daily-paste-error');return;
      }
      line(lessons,'Detected '+(structure.kind==='table'?'tabular columns':'labeled key/value fields')+'. Map only fields you can verify.');
      const name=document.createElement('input');name.placeholder='Source name (for example: Parts Order Status)';
      name.maxLength=90;name.setAttribute('aria-label','Name this source');lessons.append(name);
      const mappings=document.createElement('div');mappings.className='daily-paste-mappings';
      const selects={};
      for(const field of engine.FIELDS){
        const row=document.createElement('label');row.textContent=field+' ';
        const select=document.createElement('select');select.add(new Option('Not mapped',''));
        for(const header of headers)select.add(new Option(header,header));
        row.append(select);mappings.append(row);selects[field]=select;
      }
      lessons.append(mappings);
      const save=button('Save approved layout',()=>void (async()=>{
        const fields={};for(const [field,select] of Object.entries(selects))if(select.value)fields[field]=select.value;
        try{
          const rule=await bridge.teach({name:name.value,kind:structure.kind,headers,fields});
          status.textContent='Saved layout '+rule.name+' v'+rule.version+'. Future matching tables will be recognized without import permission.';
          renderLessons();
        }catch(error){status.textContent=error.message||'Could not save the layout.';}
      })(),'daily-primary');lessons.append(save);
    }
    function renderLessons(){
      const rules=bridge.rules();
      const holder=document.createElement('details');holder.className='daily-paste-rule-manager';
      const title=document.createElement('summary');title.textContent='Saved teaching rules ('+rules.length+')';holder.append(title);
      for(const rule of rules){
        const row=document.createElement('div');row.className='daily-paste-rule';
        line(row,rule.name+' · v'+rule.version+(rule.enabled?' · active':' · disabled'));
        row.append(button(rule.enabled?'Disable':'Enable',()=>void (async()=>{
          try{await bridge.manage(rule.id,rule.enabled?'disable':'enable');renderLessons();}
          catch(error){status.textContent=error.message;}
        })(),'link-button'));
        if(rule.previous)row.append(button('Revert',()=>void (async()=>{
          try{await bridge.manage(rule.id,'revert');renderLessons();}
          catch(error){status.textContent=error.message;}
        })(),'link-button'));
        holder.append(row);
      }
      lessons.replaceChildren(holder);
    }
    renderLessons();
  }
  function renderTools(category=''){
    const host=$('dailyTools');host.dataset.category=category;host.replaceChildren();
    const title=document.createElement('h2');title.textContent=category?({imports:'Import or refresh data',settings:'Change how Service Operations Dashboard works',recovery:'Back up or recover Service Operations Dashboard',more:'More tools',paste:'Paste & Learn'})[category]:'What are you trying to do?';host.append(title);
    if(category)host.append(button('‹ Tools',()=>renderTools()));
    const options=document.createElement('div');options.className='daily-tool-choices';host.append(options);
    if(!category){[['Paste & Learn','paste'],['Import or refresh data','imports'],['Change how Service Operations Dashboard works','settings'],['Back up or recover Service Operations Dashboard','recovery']].forEach(([label,key])=>options.append(button(label,()=>renderTools(key))));host.append(button('More',()=>renderTools('more'),'link-button'));}
    if(category==='paste')renderPasteLearn(options);
    if(category==='imports'){
      // One source of evidence feeds all report actions, counts, and details.
      const toolbar=document.createElement('div');toolbar.className='daily-report-toolbar';
      importer(toolbar);options.append(toolbar);
      const rows=api.imports(),asOf=today(),plan=reportPresentationPlan(rows,asOf);
      const summary=document.createElement('p');summary.className='daily-report-summary';
      summary.textContent=plan.now.length+' needed now · '+plan.soon.length+
        ' needed soon / awaiting release · '+plan.historical.reduce((n,item)=>n+item.dates.length,0)+
        ' required historical gaps';
      options.append(summary);
      const dashboard=document.createElement('div');dashboard.className='daily-report-dashboard';options.append(dashboard);
      const section=(title,items,mode,empty,collapsed=false)=>{
        const group=document.createElement(collapsed?'details':'section');
        group.className='daily-report-needs'+(collapsed?' daily-report-optional':'');
        group.dataset.reportGroup=mode;
        const label=document.createElement(collapsed?'summary':'h3');label.textContent=title+' ('+items.length+')';group.append(label);
        if(!items.length){
          const p=document.createElement('p');p.className='daily-report-empty';p.textContent=empty;group.append(p);
        }
        for(const item of items)group.append(renderReportImportCard(item.row,{mode,dates:item.dates,asOf,options,detailOnly:mode==='reference'}));
        dashboard.append(group);
      };
      section('Needed now',plan.now,'now','No report imports currently require immediate action.');
      section('Needed soon / awaiting release',plan.soon,'soon','No reports awaiting release or needed soon.');
      section('Required historical coverage',plan.historical,'historical','No required historical report gaps.');
      section('Optional reporting and current sources',plan.optional,'optional','No optional sources.',true);
      section('Reference / on demand',plan.reference,'reference','No reference sources.',true);
      renderReportAvailability(dashboard,rows);
      const footer=document.createElement('div');footer.className='daily-report-footer';
      footer.append(button('Supervisor workbook and detailed imports',()=>go('imports')),
        button("Today's Arrivals",()=>go('arrivals')),
        button('Report availability and setup',()=>go('setup')));
      dashboard.append(footer);
    }
    if(category==='settings')for(const feature of settingsFeatures.filter(item=>item.key!=='recovery'))options.append(button(feature.label,()=>settingsCategory(feature.key)));
    if(category==='recovery'){options.append(button('Create backup / Restore from backup',()=>settingsCategory('recovery')),button('Create support / recovery copy',()=>settingsCategory('recovery')),button('Show recovery status',()=>settingsCategory('recovery')),button('Advanced recovery and new-store preparation',()=>settingsCategory('advanced')));}
    if(category==='more'){
      const report=document.createElement('section');report.className='daily-mobile-snapshot';
      const title=document.createElement('h3');title.textContent='Phone view (SharePoint · read only)';
      const explanation=document.createElement('p');
      explanation.textContent='One-time setup: choose the local OneDrive-synced folder that holds your private SharePoint HTML page. MoonDog writes only “MoonDog-Mobile.html” there and refreshes it automatically when dashboard data changes. The phone page has no edit controls and cannot write back to MoonDog.';
      const requirement=document.createElement('p');requirement.className='daily-hint';
      requirement.textContent='SharePoint must allow HTML Pages in the Site Pages library. Access is controlled by your Microsoft 365 / SharePoint permissions, not by MoonDog.';
      const feedback=document.createElement('p');feedback.setAttribute('role','status');feedback.textContent=mobileStatusText();
      const connect=button(state.mobile.status==='published'?'Change SharePoint page folder':'Connect SharePoint page folder',async()=>{
        if(!model.root){feedback.textContent='Connect the desktop working folder first.';return;}
        connect.disabled=true;feedback.textContent='Choose the OneDrive-synced SharePoint page folder…';
        const result=await publishMobilePage(true);
        connect.disabled=false;
        feedback.textContent=result.status==='published'?
          'Connected and written. In SharePoint, copy the link to MoonDog-Mobile.html and bookmark that page in mobile Edge.':
          result.status==='cancelled'?'Setup cancelled. Nothing changed.':
          result.status==='permission-needed'?'Folder selected, but write permission was not granted.':
          result.status==='error'?'Could not publish the mobile page. '+(result.error?.message||'Try again.'):mobileStatusText();
      },'primary');
      const refresh=button('Refresh mobile HTML now',async()=>{
        refresh.disabled=true;const result=await publishMobilePage(false);refresh.disabled=false;
        feedback.textContent=result.status==='published'?'Mobile HTML refreshed.':mobileStatusText();
      },'secondary');
      const pdf=button('Save PDF instead',async()=>{
        pdf.disabled=true;feedback.textContent='Preparing PDF…';
        try{const result=await globalThis.MoonDogMobileSnapshot.save(model,api);
          feedback.textContent=result.status==='cancelled'?'PDF save cancelled.':'PDF ready.';}
        catch(error){feedback.textContent='Unable to save PDF. '+(error?.message||'Try again.');}
        finally{pdf.disabled=false;}
      },'link-button');
      report.append(title,explanation,requirement,connect,refresh,pdf,feedback);options.append(report);
      for(const key of ['arrivals','overview','imports','setup'])options.append(button(toolNames[key],()=>go(key)));
    }
  }
  function showReadOnly(title,data){$('dailyReadTitle').textContent=title;const host=$('dailyReadBody');host.replaceChildren();const list=document.createElement('dl');
    function fields(object,prefix=''){for(const [key,value] of Object.entries(object||{})){if(value===null||value===undefined||value==='')continue;if(typeof value==='object'){fields(value,prefix+key+' / ');continue;}const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=(prefix+key).replace(/([a-z])([A-Z])/g,'$1 $2');dd.textContent=String(value);list.append(dt,dd);}}
    fields(data);host.append(list);$('dailyReadOnly').showModal();
  }
  const matches=(value,q)=>{const content=JSON.stringify(value).toLowerCase();return q.split(/\s+/).every(word=>content.includes(word));};
  async function searchAll(){
    const token=++state.searchToken,q=$('findAnything').value.trim().toLowerCase(),host=$('findResults');host.replaceChildren();host.hidden=!q;if(!q)return;
    if(model.root&&model.workspaceConnectionCommittedRoot!==model.root){host.hidden=true;return;}
    const searchRoot=model.root;
    const results=[],seen=new Set();
    const add=(key,label,detail,open)=>{if(seen.has(key))return;seen.add(key);results.push({key,label,detail,open});};
    const addRo=(r,historical=false,path='')=>{if(!matches(r,q))return;add(`${historical?'past':'ro'}:${r.id}:${historical?path:''}`,`${historical?'Historical ':''}RO ${r.ro} · ${r.customer||''}`,`${r.advisor||''} · ${r.vehicle||''} · ${r.management?.nextAction||''}`,()=>historical?showReadOnly(`Historical RO ${r.ro}`,r):api.openEdit(r.id));};
    model.state.records.forEach(r=>addRo(r));
    for(const [day,value] of Object.entries(model.appointments.days||{}))for(const a of value.appointments||[])if(matches(a,q))add(`arrival:${day}:${a.id}`,`${a.guest||a.customer||'Arrival'} · ${day}`,`${a.time||''} · ${a.vehicle||''}`,()=>showReadOnly('Appointment',a));
    for(const [view,label] of Object.entries(toolNames))if(matches([view,label],q))add(`page:${view}`,label,'Open this area',()=>go(view));
    for(const [key,label,terms] of [["imports","Import or refresh data","reports import upload"],["settings","Change how Service Operations Dashboard works","settings configuration"],["recovery","Back up or recover Service Operations Dashboard","backup restore recovery support"],["updates","System Updates","stable beta update release"]])if(matches([label,terms],q))add(`tool:${key}`,label,"Tools",()=>key==="updates"?settingsCategory("updates"):goTools(key));
    for(const a of Object.values(model.settings.advisors||{}))if(matches(a,q))add(`advisor:${a.number}`,`${a.name} · Advisor ${a.number}`,'Advisor settings',()=>settingsCategory('advisors'));
    for(const [key,value] of Object.entries(model.settings))if(matches({[key]:value},q))add(`setting:${key}`,`Setting: ${key.replace(/([a-z])([A-Z])/g,'$1 $2')}`,'Saved configuration',()=>showReadOnly('Saved setting',{[key]:value}));
    for(const row of api.imports())if(matches(row,q))add(`source:${row.source}`,`${row.source} report`,row.status,()=>goTools('imports'));
    for(const task of allTasks()){const event=engine.lastEvent(state.events,task.id);if(matches([task.title,task.description,event?.details?.action,task.recordId],q))add(`task:${task.id}`,`${task.title}${event?' · '+event.details.action:''}`,task.description||'Current task',()=>task.recordId?api.openEdit(task.recordId):showReadOnly(task.title,{status:event?.details?.action||'available',description:task.description||'',until:event?.details?.until||''}));}
    for(const event of state.history)if(matches(event,q))add(`history:${event.id}`,`${event.summary||event.type} · ${String(event.at).slice(0,10)}`,'Saved activity',()=>showReadOnly('Saved activity',event));
    for(const [family,value] of Object.entries({...model.operationalMetrics,advisorPerformance:model.performance,assignNext:model.assignNext,unmatchedQuestions:model.state.reviewQueue}))if(value&&typeof value==='object'&&matches({[family]:value},q))add(`metrics:${family}`,family.replace(/([a-z])([A-Z])/g,'$1 $2'),'Saved report information',()=>showReadOnly('Report information',{[family]:value}));
    function paint(loading=false){if(token!==state.searchToken||model.root!==searchRoot||(searchRoot&&model.workspaceConnectionCommittedRoot!==searchRoot))return;host.replaceChildren();const count=document.createElement('p');count.textContent=`${results.length} result${results.length===1?'':'s'}${loading?' · Searching saved history…':''}`;host.append(count);for(const item of results){const row=button(item.label,()=>{host.hidden=true;item.open();},'find-result');const detail=document.createElement('small');detail.textContent=item.detail;row.append(detail);host.append(row);}state.searchResults=results;}
    paint(Boolean(model.root));if(!model.root)return;
    try{
      if(!await loadHistory(true,token))return;
      for(const event of state.history)if(matches(event,q))add(`history:${event.id}`,`${event.summary||event.type} · ${String(event.at).slice(0,10)}`,'Saved activity',()=>showReadOnly('Saved activity',event));
      for(const {name,handle} of await api.readEntries('backups')){if(token!==state.searchToken)return;if(!name.endsWith('.json'))continue;let value;try{value=JSON.parse(await(await handle.getFile()).text());}catch(_){continue;}for(const r of value.records||[])addRo(r,true,name);}
      paint();
    }catch(error){if(token!==state.searchToken||model.root!==searchRoot)return;paint();const p=document.createElement('p');p.textContent='Some saved files could not be searched. Check folder access and try again.';host.append(p);}
  }
  document.addEventListener('moondog-recovered',async()=>{historyFileCache.clear();fullHistoryCache=null;fullHistoryCacheNames=null;historyCacheRoot=null;state.current=null;state.editing=false;state.loadedRoot=null;await ready();});
  document.addEventListener('moondog-workspace-changing',suspendForWorkspaceChange);
  document.addEventListener('moondog-data',ready);
  document.addEventListener('moondog-data',()=>queueMobilePublish());
  document.addEventListener('moondog-data',()=>{const name=$('hubStoreName');if(name)name.textContent=model.settings.store?.code&&model.settings.store?.name?.trim()?model.settings.store.name.trim():'Offline operations';});
  function refreshImportCoverage(){if(active()==='tools'&&$('dailyTools').dataset.category==='imports')renderTools('imports');}
  document.addEventListener('moondog-data',refreshImportCoverage);
  document.addEventListener('moondog-imported',refreshImportCoverage);
  // Folder-watch updates publish moondog-data (not always moondog-imported).
  // Re-select immediately when the authoritative source model changes.
  // The 'ready' listener already reconciles changed data; avoid a duplicate selection pass.
  document.addEventListener('moondog-imported',()=>queueMobilePublish(1200));
  document.addEventListener('moondog-navigation',e=>{if(e.detail.view==='tools')renderTools();if(e.detail.view==='settings')$('view-settings').querySelectorAll('.daily-settings-hidden').forEach(el=>el.classList.remove('daily-settings-hidden'));if(e.detail.view==='home'&&!state.editing){if(state.busy||state.loading)renderHome();else if(!canReuseHomeOnReturn())refreshCurrent();}if(e.detail.anchor){const el=$(e.detail.anchor);for(let parent=el;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;}});
  document.addEventListener('moondog-imported',()=>{if(!state.busy&&!state.editing)action(async()=>{await loadHistory();await selectNext();});else state.pending=true;});
  document.addEventListener('moondog-saved',e=>{
    queueMobilePublish(1200);
    if(state.launched?.recordId===e.detail.id && e.detail.origin!=='home'){
      const launched=state.launched;state.launched=null;
      void action(async()=>{const updated=allTasks().find(item=>item.id===launched.id)||launched;
        await log('completed',updated,{fingerprint:updated.fingerprint,until:new Date(now()+120*60000).toISOString()});
        go('home');await selectNext();});return;
    }
    if(e.detail.origin!=='home'&&!state.busy){state.pending=true;if(!state.editing)action(selectNext);}
  });
  // Automatic intake completion is an allowed boundary, but never replaces a draft.
  let statusRefreshQueued=false;
  const observer=new MutationObserver(()=>{
    if(statusRefreshQueued||!$('status').classList.contains('success'))return;
    statusRefreshQueued=true;
    queueMicrotask(()=>{statusRefreshQueued=false;refreshCurrent();});
  });
  observer.observe($('status'),{childList:true,attributes:true,attributeFilter:['class']});
  setInterval(checkOperatingDate,30000);
  // Publish only on data changes and date rollover; the old five-minute
  // heartbeat rewrote timestamp-only mobile pages to OneDrive.
  window.addEventListener('focus',checkOperatingDate);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkOperatingDate();});
  // Invalidate synchronously before asynchronous source/restore listeners
  // complete; an old Home task must never be reused during a source change.
  for(const eventName of ['moondog-data','moondog-imported','moondog-saved',
    'moondog-workspace-changing','moondog-recovered']){
    document.addEventListener(eventName,()=>{homePaintReceipt=null;},true);
  }
  installThemeToggle();installShell();renderHome();ready();queueMobilePublish(3500);
  globalThis.__moondogDailyUI=Object.freeze({state,candidates:allTasks,selectNext,renderHome,renderTools,searchAll,settingsCategory,ready,confirmWorkspaceChange:discardDraftOk});
})();
/* Service Operations Dashboard theme Beta 0.10.7-beta.2. */
// BEGIN GENERATED MEETING PRESENTER (see src/meeting-presenter.js)
/* Responsive one-card-at-a-time Advisor Meeting presentation. No copied KPIs. */
(function(root){
  "use strict";
  const api=root.__moondogDaily,model=api?.model;
  if(!api||!model)return;
  const state={enabled:false,paused:false,index:0,timer:null,view:null,controls:null,seconds:30,cardHost:null,cardNodes:[],presentationMode:false,presentationTransition:null};
  const $=id=>document.getElementById(id);
  function setting(){const prefs=api.presentationSettings?.()||{};return {
    seconds:Number.isInteger(prefs.seconds)&&prefs.seconds>=10&&prefs.seconds<=120?prefs.seconds:30,
    orientation:["auto","landscape","portrait"].includes(prefs.orientation)?prefs.orientation:"auto"
  };}
  function cards(){
    const parent=$("meetingV3Advisors");
    if(!parent){state.cardHost=null;state.cardNodes=[];return [];}
    const nodes=[...parent.querySelectorAll(".meeting-v3-advisor")];
    // Reorder only when the data renderer replaces card nodes. Re-appending on
    // every Next/Pause used to invalidate layout for the entire TV stage.
    const changed=state.cardHost!==parent||nodes.length!==state.cardNodes.length||
      nodes.some(node=>!state.cardNodes.includes(node));
    if(changed){
      const ordered=nodes.sort((a,b)=>
        (a.querySelector("h3")?.textContent||"").localeCompare(b.querySelector("h3")?.textContent||"",undefined,{sensitivity:"base",numeric:true}));
      ordered.forEach((node,i)=>{if(parent.children[i]!==node)parent.insertBefore(node,parent.children[i]||null);});
      state.cardHost=parent;state.cardNodes=ordered;
    }
    return state.cardNodes;
  }
  function viewReady(){const view=$("view-meeting");return view?.classList.contains("meeting-scoreboard")?view:null;}
  function stopTimer(){if(state.timer){clearInterval(state.timer);state.timer=null;}}
  function restartTimer(){stopTimer();if(!state.enabled||state.paused||!state.view?.classList.contains("active"))return;
    state.timer=setInterval(()=>{if(document.hidden||!state.view?.classList.contains("active"))return;next();},state.seconds*1000);
  }
  function paint(){
    const view=viewReady();if(!view)return;
    state.view=view;
    const list=cards(),count=1+list.length;
    state.index=Math.max(0,Math.min(state.index,count-1));
    const selected=state.index===0?null:list[state.index-1];
    const visible=state.enabled&&view.classList.contains("active");
    view.classList.toggle("presentation-active",visible);
    const slide=selected?"advisor":"store",orientation=setting().orientation;
    if(view.dataset.presenterSlide!==slide)view.dataset.presenterSlide=slide;
    if(view.dataset.presenterOrientation!==orientation)view.dataset.presenterOrientation=orientation;
    for(const card of list){
      const active=String(Boolean(visible&&card===selected));
      if(card.dataset.slideActive!==active)card.dataset.slideActive=active;
    }
    if(state.controls){
      const label=state.controls.querySelector("[data-slide-label]");
      if(label)label.textContent=`${selected?selected.querySelector("h3")?.textContent||"Advisor":"Store"} · ${state.index+1} of ${count}`;
      const paused=state.controls.querySelector("[data-pause]");
      if(paused)paused.textContent=state.paused?"Resume":"Pause";
      const overview=state.controls.querySelector("[data-overview]");
      if(overview)overview.textContent=state.enabled?"Show overview":"Start cards";
    }
  }
  function next(){const count=1+cards().length;if(!count)return;
    state.index=(state.index+1)%count;paint();
  }
  function toggle(){if(state.presentationMode)setPresentationMode(false);state.enabled=!state.enabled;state.paused=false;state.index=0;paint();restartTimer();}
  function pause(){if(!state.enabled)return;state.paused=!state.paused;paint();restartTimer();}
  function activate(){
    const view=viewReady();if(!view)return;
    ensureControls();
    if(!state.enabled){state.enabled=true;state.paused=false;state.index=0;}
    state.seconds=setting().seconds;paint();restartTimer();
  }
  // Safe presentation mode uses ordinary CSS, never the browser Fullscreen API.
  // Unlike native fullscreen, toggling this mode does not dispatch fullscreenchange
  // or promote a large layout container into the browser's top layer.
  function setPresentationMode(enabled){
    const view=viewReady();if(!view)return;
    if(enabled&&!state.enabled)activate();
    if(state.presentationMode===enabled)return;
    const transition={kind:enabled?"enter":"exit",startedAt:performance.now(),frameMs:null};
    state.presentationTransition=transition;
    state.presentationMode=enabled;
    view.classList.toggle("presentation-overlay",enabled);
    // Inline priority isolates the full viewport from older TV/embedded height rules.
    // These overrides are temporary and removed completely when presentation exits.
    // With fixed inset:0, auto height stretches between the viewport edges.
    // This avoids the legacy embedded 98px offset and any vh/dvh calculation.
    for(const [property,value] of [["height","auto"],["min-height","0"],["max-height","none"]]){
      if(enabled)view.style.setProperty(property,value,"important");
      else view.style.removeProperty(property);
    }
    document.body.classList.toggle("moondog-presentation-mode",enabled);
    syncPresentationLabel();
    requestAnimationFrame(()=>{
      if(state.presentationTransition===transition)
        transition.frameMs=Math.round(performance.now()-transition.startedAt);
    });
  }
  function syncPresentationLabel(){
    const button=state.controls?.querySelector("[data-presentation]");
    if(!button)return;
    button.textContent=state.presentationMode?"Exit Presentation":"Present";
    button.setAttribute("aria-pressed",String(state.presentationMode));
    button.title=state.presentationMode?"Exit the in-app presentation (Esc also works)":"Use F11 in Edge if you also want to hide the browser toolbar";
  }
  function ensureControls(){
    const view=viewReady();if(!view)return;
    const host=view.querySelector(".meeting-scoreboard-actions");
    if(!host)return;
    // The original Meeting page also carries a legacy fullscreen button.
    // Retain its JS reference but expose ONE canonical control to users.
    const legacy=$("meetingFullscreen");
    if(legacy){legacy.hidden=true;legacy.tabIndex=-1;legacy.setAttribute("aria-hidden","true");}
    let controls=host.querySelector(".meeting-presenter-controls");
    if(!controls){
      controls=document.createElement("div");controls.className="meeting-presenter-controls";
      controls.innerHTML=`<strong data-slide-label>Store · 1 of 1</strong>
        <button type="button" data-pause>Pause</button><button type="button" data-next>Next</button>
        <button type="button" data-presentation>Present</button>
        <button type="button" data-overview>Show overview</button><small role="status" aria-live="polite" data-presentation-help hidden></small>`;
      controls.querySelector("[data-pause]").addEventListener("click",pause);
      controls.querySelector("[data-next]").addEventListener("click",()=>{if(!state.enabled)state.enabled=true;next();restartTimer();});
      controls.querySelector("[data-overview]").addEventListener("click",toggle);
      controls.querySelector("[data-presentation]").addEventListener("click",()=>{
        setPresentationMode(!state.presentationMode);
      });
      host.prepend(controls);
    }
    state.controls=controls;
    syncPresentationLabel();
  }
  function installPreferences(){
    const area=[...document.querySelectorAll("#view-settings .settings-card")].find(card=>
      card.querySelector("h2")?.textContent?.trim()==="Advisor Meeting");
    if(!area||area.querySelector(".meeting-presentation-settings"))return;
    const prefs=setting(),wrap=document.createElement("div");
    wrap.className="meeting-presentation-settings";
    wrap.innerHTML=`<h3>TV meeting cards</h3><p>One Store card, then each advisor by name. The cards repeat.</p>
      <div class="settings-grid">
      <label>Seconds per card<input type="number" min="10" max="120" step="1" data-presenter-seconds></label>
      <label>Screen layout<select data-presenter-orientation>
        <option value="auto">Auto</option><option value="landscape">16:9 (wide)</option>
        <option value="portrait">9:16 (tall)</option></select></label></div>
      <small aria-live="polite" data-presenter-save></small>`;
    const duration=wrap.querySelector("[data-presenter-seconds]"),orientation=wrap.querySelector("[data-presenter-orientation]"),message=wrap.querySelector("[data-presenter-save]");
    duration.value=String(prefs.seconds);orientation.value=prefs.orientation;
    const persist=async()=>{
      const seconds=Number(duration.value);
      if(!Number.isInteger(seconds)||seconds<10||seconds>120){message.textContent="Choose between 10 and 120 seconds.";return;}
      const previous=setting();
      try{
        await api.savePresentationSettings({seconds,orientation:orientation.value});
        state.seconds=seconds;message.textContent="Saved to this working folder.";paint();restartTimer();
      }catch(error){duration.value=String(previous.seconds);orientation.value=previous.orientation;
        message.textContent=error?.message||"Preferences could not be saved in this working folder.";}
    };
    duration.addEventListener("change",persist);orientation.addEventListener("change",persist);
    area.append(wrap);
  }
  document.addEventListener("moondog-navigation",event=>{
    if(event.detail?.view==="meeting")queueMicrotask(activate);
    else if(event.detail?.view){setPresentationMode(false);stopTimer();paint();}
  });
  document.addEventListener("moondog-data",()=>{installPreferences();ensureControls();paint();});
  document.addEventListener("moondog-recovered",()=>{setPresentationMode(false);stopTimer();state.index=0;state.enabled=false;paint();});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stopTimer();else restartTimer();});
  document.addEventListener("keydown",event=>{if(event.key==="Escape"&&state.presentationMode){event.preventDefault();setPresentationMode(false);}},true);
  window.addEventListener("beforeunload",stopTimer);
  installPreferences();ensureControls();
  if(viewReady()?.classList.contains("active"))activate();
  root.__serviceMeetingPresenter=Object.freeze({next,paint,setting,cards,activate,togglePresentation:()=>setPresentationMode(!state.presentationMode),presentationActive:()=>state.presentationMode,presentationTiming:()=>{const t=state.presentationTransition;return t?{kind:t.kind,frameMs:t.frameMs}:null;}});
})(globalThis);
// END GENERATED MEETING PRESENTER

/* BEGIN bundled repeat-repair review UI */
(function () {
  "use strict";

  const api = globalThis.__moondogDaily;
  const service = globalThis.MoonDogRepeatRepairReview;
  const form = typeof document === "undefined" ? null : document.getElementById("repeatRepairForm");
  if (!api || !service || !form) return;
  const $ = id => document.getElementById(id);
  const controls = [
    "repeatRepairExisting", "repeatRepairOpenRo", "rrIntakeDate", "rrCurrentRo", "rrCurrentLine",
    "rrConcernId", "rrAdvisor", "rrCurrentTech", "rrCustomer", "rrVinStock", "rrPreviousRo",
    "rrPreviousTech", "rrPreviousDate", "rrPriorLink", "rrVisitCount", "rrConcern", "rrPreviousConcern",
    "rrTechVerification", "rrTechRelation", "rrTechReviewer", "rrTechDate", "rrTechFindings",
    "rrTechCause", "rrTechAction", "rrClassification", "rrCause", "rrManagerReviewer", "rrManagerDate",
    "rrRootCause", "rrCorrectiveAction", "rrFollowUp", "rrFollowUpOwner", "rrFollowUpDue", "rrClosedDate",
    "rrExternalFiling", "rrStatus", "repeatRepairSaveDraft"
  ];
  let currentId = "";
  let openRoSource = null;
  let formRevision = 0;
  let selectedBreakdown = null;
  const value = id => $(id).value;
  const setValue = (id, data, field, fallback = "") => { $(id).value = data?.[field] ?? fallback; };
  const text = value => String(value ?? "").trim();
  const dateToday = () => api.date();
  function setAvailable(available) {
    for (const id of controls) if ($(id)) $(id).disabled = !available;
    form.querySelector('button[type="submit"]').disabled = !available;
    $("repeatRepairNew").disabled = !available;
  }
  function statusLabel(status) {
    return ({ draft: "Draft", "awaiting-technician": "Awaiting technician", "awaiting-manager": "Awaiting manager",
      "awaiting-action": "Awaiting corrective action", closed: "Closed" })[status] || "Draft";
  }
  function causeLabel(cause) {
    return ({ unknown: "Unknown / pending", diagnosis: "Diagnosis", workmanship: "Workmanship",
      "part-failure": "Part failure", "parts-process": "Parts process",
      "write-up-communication": "Write-up / communication", dispatch: "Dispatch", other: "Other" })[cause] || "Unknown / pending";
  }
  function managerLabel(value) {
    return ({ pending: "Unknown / pending", "confirmed-repeat": "Confirmed repeat", related: "Related",
      unrelated: "Unrelated", "unable-to-duplicate": "Unable to duplicate", intermittent: "Intermittent",
      "further-diagnosis": "Further diagnosis" })[value] || "Unknown / pending";
  }
  function setStatus(message, kind = "") {
    const node = $("repeatRepairFeedback");
    node.textContent = message;
    node.className = kind ? `repeat-review-feedback ${kind}` : "repeat-review-feedback";
  }
  function buildOpenRoOptions() {
    if (openRoSource === api.model.state) return;
    openRoSource = api.model.state;
    const select = $("repeatRepairOpenRo");
    const selected = select.value;
    select.replaceChildren(new Option("Manual RO entry", ""));
    const records = [...(api.model.state.records || [])].sort((a, b) => String(a.ro).localeCompare(String(b.ro), undefined, { numeric: true }));
    for (const record of records) {
      const option = new Option(`${record.ro || "RO"}${record.advisorCode ? ` · Advisor ${record.advisorCode}` : ""}`, record.id);
      select.add(option);
    }
    if (records.some(record => record.id === selected)) select.value = selected;
  }
  function setCase(record) {
    currentId = record?.caseId || "";
    $("repeatRepairExisting").value = currentId;
    const intake = record?.intake || {};
    const technician = record?.technician || {};
    const manager = record?.manager || {};
    $("rrTechStage").open = Boolean(technician.verification !== "unknown" || technician.relationship !== "unknown" ||
      technician.findings || technician.probableCause || technician.repairAction || technician.reviewer);
    $("rrManagerStage").open = Boolean(manager.classification !== "pending" || manager.cause !== "unknown" ||
      manager.rootCauseFinding || manager.correctiveAction || manager.coachingOrProcessFollowUp || manager.reviewer);
    $("repeatRepairFormTitle").textContent = currentId ? `RO ${intake.currentRo} · ${intake.concernDiscriminator}` : "New case";
    $("repeatRepairOpenRo").value = record?.link?.kind === "open-ro" ? record.link.sourceRecordId : "";
    for (const [id, field, fallback] of [
      ["rrIntakeDate", "intakeDate", dateToday()], ["rrCurrentRo", "currentRo"], ["rrCurrentLine", "currentLine"],
      ["rrConcernId", "concernDiscriminator"], ["rrAdvisor", "advisorCode"], ["rrCurrentTech", "currentTechnicianCode"],
      ["rrCustomer", "customerLocalOnly"], ["rrVinStock", "vinOrStockLocalOnly"], ["rrPreviousRo", "previousRo"],
      ["rrPreviousTech", "previousTechnicianCode"], ["rrPreviousDate", "previousRepairDate"],
      ["rrPriorLink", "priorLinkStatus", "unknown"], ["rrVisitCount", "visitCount", "unknown"],
      ["rrConcern", "concern"], ["rrPreviousConcern", "previousConcern"]
    ]) setValue(id, intake, field, fallback);
    for (const [id, field, fallback] of [
      ["rrTechVerification", "verification", "unknown"], ["rrTechRelation", "relationship", "unknown"],
      ["rrTechReviewer", "reviewer"], ["rrTechDate", "reviewedAt"], ["rrTechFindings", "findings"],
      ["rrTechCause", "probableCause"], ["rrTechAction", "repairAction"]
    ]) setValue(id, technician, field, fallback);
    for (const [id, field, fallback] of [
      ["rrClassification", "classification", "pending"], ["rrCause", "cause", "unknown"],
      ["rrManagerReviewer", "reviewer"], ["rrManagerDate", "reviewedAt"], ["rrRootCause", "rootCauseFinding"],
      ["rrCorrectiveAction", "correctiveAction"], ["rrFollowUp", "coachingOrProcessFollowUp"],
      ["rrFollowUpOwner", "followUpOwner"], ["rrFollowUpDue", "followUpDueDate"], ["rrClosedDate", "closedAt"]
    ]) setValue(id, manager, field, fallback);
    $("rrExternalFiling").checked = manager.externalTechnicianFiling === true;
    $("rrStatus").value = record?.status || "draft";
    const roles = new Set(manager.reviewedWithRoles || []);
    form.querySelectorAll('input[name="rrReviewedRole"]').forEach(input => { input.checked = roles.has(input.value); });
  }
  function readCase() {
    const linked = $("repeatRepairOpenRo").selectedOptions[0]?.value;
    const priorLinkStatus = value("rrPriorLink");
    return {
      caseId: $("repeatRepairExisting").value || currentId,
      status: value("rrStatus"),
      link: linked ? { kind: "open-ro", sourceRecordId: linked } : { kind: "manual" },
      intake: {
        intakeDate: value("rrIntakeDate"), currentRo: value("rrCurrentRo"), currentLine: value("rrCurrentLine"),
        concernDiscriminator: value("rrConcernId"), advisorCode: value("rrAdvisor"),
        currentTechnicianCode: value("rrCurrentTech"), customer: value("rrCustomer"), vinOrStock: value("rrVinStock"),
        previousRo: value("rrPreviousRo"), previousTechnicianCode: value("rrPreviousTech"),
        previousRepairDate: value("rrPreviousDate"), priorLinkStatus, visitCount: value("rrVisitCount"),
        concern: value("rrConcern"), previousConcern: value("rrPreviousConcern")
      },
      technician: {
        verification: value("rrTechVerification"), findings: value("rrTechFindings"), probableCause: value("rrTechCause"),
        repairAction: value("rrTechAction"), relationship: value("rrTechRelation"), reviewer: value("rrTechReviewer"),
        reviewedAt: value("rrTechDate")
      },
      manager: {
        classification: value("rrClassification"), cause: value("rrCause"), rootCauseFinding: value("rrRootCause"),
        correctiveAction: value("rrCorrectiveAction"), coachingOrProcessFollowUp: value("rrFollowUp"),
        reviewedWithRoles: [...form.querySelectorAll('input[name="rrReviewedRole"]:checked')].map(input => input.value),
        reviewer: value("rrManagerReviewer"), reviewedAt: value("rrManagerDate"), followUpOwner: value("rrFollowUpOwner"),
        followUpDueDate: value("rrFollowUpDue"), closedAt: value("rrClosedDate"),
        externalTechnicianFiling: $("rrExternalFiling").checked
      }
    };
  }
  function renderSummary() {
    const summary = api.repeatRepairSummary();
    renderSummaryData(summary);
  }
  function renderSummaryData(summary) {
    const container = $("repeatRepairSummary");
    container.replaceChildren();
    const metrics = [
      ["Awaiting review or action", summary.awaitingReviewOrAction],
      ["Confirmed repeat cases", summary.confirmedRepeatCases],
      ["Cases · last 30 intake days", summary.caseCounts30Days],
      ["Cases · last 90 intake days", summary.caseCounts90Days]
    ];
    for (const [label, count] of metrics) {
      const card = document.createElement("article"); card.className = "repeat-review-metric";
      const title = document.createElement("span"); title.textContent = label;
      const value = document.createElement("strong"); value.textContent = String(count);
      card.append(title, value); container.append(card);
    }
    const cause = document.createElement("article"); cause.className = "repeat-review-cause-mix";
    const heading = document.createElement("strong"); heading.textContent = "Manager cause mix · all cases"; cause.append(heading);
    const list = document.createElement("ul");
    for (const key of service.MANAGER_CAUSES) {
      const item = document.createElement("li"); item.textContent = `${causeLabel(key)}: ${summary.causeMix[key] || 0}`; list.append(item);
    }
    cause.append(list); container.append(cause);
    const note = document.createElement("p"); note.className = "repeat-review-note repeat-review-date-basis";
    note.textContent = summary.trendBasis; container.append(note);
  }
  function breakdownGroups(summary, days) {
    const key = days === 30 ? "last30Days" : "last90Days";
    return summary.confirmedRepeatByPriorTechnicianAndCause?.[key] || [];
  }
  function renderConfirmedRepeatGroups(summary) {
    const container = $("repeatRepairConfirmedGroups");
    container.replaceChildren();
    for (const [days, label] of [[30, "Last 30 intake days"], [90, "Last 90 intake days"]]) {
      const section = document.createElement("section"); section.className = "repeat-review-group-period";
      const heading = document.createElement("h3"); heading.textContent = label; section.append(heading);
      const groups = breakdownGroups(summary, days);
      if (!groups.length) {
        const empty = document.createElement("p"); empty.className = "repeat-review-group-empty";
        empty.textContent = "No manager-confirmed repeats in this period."; section.append(empty);
      } else {
        const list = document.createElement("div"); list.className = "repeat-review-group-list";
        for (const group of groups) {
          const active = selectedBreakdown?.days === days &&
            selectedBreakdown.priorTechnicianCode === group.priorTechnicianCode && selectedBreakdown.cause === group.cause;
          const button = document.createElement("button"); button.type = "button";
          button.className = "repeat-review-group"; button.setAttribute("aria-pressed", String(Boolean(active)));
          const label = group.priorTechnicianCode || "Unknown prior technician";
          button.textContent = `Prior technician: ${label} · Manager cause: ${causeLabel(group.cause)} · ${group.count} ${group.count === 1 ? "case" : "cases"}`;
          button.addEventListener("click", () => {
            selectedBreakdown = { days, priorTechnicianCode: group.priorTechnicianCode, cause: group.cause };
            const fresh = api.repeatRepairSummary();
            renderConfirmedRepeatGroups(fresh); renderCases(fresh);
            $("repeatRepairGroupFilter").textContent = `Showing ${group.count} manager-confirmed repeat case${group.count === 1 ? "" : "s"} from the ${days}-day intake window. Current technician and all/pending intake counts are not used for this grouping.`;
            $("repeatRepairClearGroup").hidden = false;
            document.querySelector(".repeat-review-cases")?.scrollIntoView({ behavior: "smooth", block: "start" });
          });
          list.append(button);
        }
        section.append(list);
      }
      container.append(section);
    }
    const active = Boolean(selectedBreakdown);
    $("repeatRepairClearGroup").hidden = !active;
    $("repeatRepairGroupFilter").textContent = active
      ? `Filtered by last ${selectedBreakdown.days} intake days · prior technician ${selectedBreakdown.priorTechnicianCode || "Unknown"} · cause ${causeLabel(selectedBreakdown.cause)}.`
      : "Counts include only manager-reviewed confirmed repeats. Select a group to review its findings; pending and unrelated intakes remain in the manager queue below.";
  }
  function renderCases(summary = api.repeatRepairSummary()) {
    const list = $("repeatRepairCases");
    const existing = $("repeatRepairExisting");
    const selectedCaseId = currentId || existing.value;
    list.replaceChildren();
    existing.replaceChildren(new Option("New case", ""));
    if (!summary.cases.length) {
      const empty = document.createElement("p"); empty.className = "empty"; empty.textContent = "No repeat-repair cases in this Workspace."; list.append(empty); return;
    }
    const fragment = document.createDocumentFragment();
    let displayedCases = summary.cases;
    if (selectedBreakdown) {
      const group = breakdownGroups(summary, selectedBreakdown.days).find(item =>
        item.priorTechnicianCode === selectedBreakdown.priorTechnicianCode && item.cause === selectedBreakdown.cause);
      const caseIds = new Set(group?.caseIds || []);
      displayedCases = summary.cases.filter(record => caseIds.has(record.caseId));
    }
    if (!displayedCases.length) {
      const empty = document.createElement("p"); empty.className = "empty";
      empty.textContent = selectedBreakdown ? "No cases match this confirmed-repeat group now." : "No repeat-repair cases in this Workspace.";
      list.append(empty); return;
    }
    for (const record of displayedCases) {
      const intake = record.intake || {}, manager = record.manager || {}, tech = record.technician || {};
      const option = new Option(`RO ${intake.currentRo} · ${intake.concernDiscriminator} · ${statusLabel(record.status)}`, record.caseId);
      existing.add(option);
      const card = document.createElement("article"); card.className = "repeat-review-case";
      const head = document.createElement("div"); head.className = "repeat-review-case-head";
      const title = document.createElement("strong"); title.textContent = `RO ${intake.currentRo} · ${intake.concernDiscriminator}`;
      const badge = document.createElement("span"); badge.className = "badge muted"; badge.textContent = statusLabel(record.status);
      head.append(title, badge);
      const classification = document.createElement("p"); classification.className = "repeat-review-classification";
      classification.textContent = `${managerLabel(manager.classification)} · ${causeLabel(manager.cause)}`;
      const technicians = document.createElement("p"); technicians.className = "repeat-review-technicians";
      technicians.textContent = `Current technician: ${intake.currentTechnicianCode || "Unknown"} · Previous technician: ${intake.previousTechnicianCode || "Unknown"}`;
      const attribution = document.createElement("p"); attribution.className = "repeat-review-technicians";
      attribution.textContent = `Technician review: ${tech.reviewer || "Not attributed"} · Manager review: ${manager.reviewer || "Not attributed"}`;
      const evidence = document.createElement("p"); evidence.className = "repeat-review-evidence";
      evidence.textContent = manager.rootCauseFinding || tech.findings || "No findings recorded yet.";
      const action = document.createElement("p"); action.className = "repeat-review-evidence";
      action.textContent = manager.correctiveAction || manager.coachingOrProcessFollowUp || "No corrective action recorded yet.";
      const open = document.createElement("button"); open.type = "button"; open.className = "secondary"; open.textContent = "Review case";
      open.addEventListener("click", () => { $("repeatRepairExisting").value = record.caseId; setCase(record); form.scrollIntoView({ behavior: "smooth", block: "start" }); });
      card.append(head, classification, technicians, attribution, evidence, action, open); fragment.append(card);
    }
    list.append(fragment);
    if (summary.cases.some(record => record.caseId === selectedCaseId)) existing.value = selectedCaseId;
  }
  function render() {
    const connected = Boolean(api.model.root);
    setAvailable(connected);
    buildOpenRoOptions();
    const summary = api.repeatRepairSummary();
    renderSummaryData(summary); renderConfirmedRepeatGroups(summary); renderCases(summary);
    if (!connected) setStatus("Connect the store Workspace to create or review local cases.");
  }
  async function save(draftOnly) {
    if (!form.reportValidity()) return;
    if (!api.model.root) { setStatus("Connect the store Workspace before saving.", "error"); return; }
    const revisionAtSave = formRevision;
    const caseIdAtSave = currentId;
    const input = readCase();
    try {
      const result = draftOnly ? await api.saveRepeatRepairDraft(input) : await api.saveRepeatRepairCase(input);
      const formUnchanged = formRevision === revisionAtSave && currentId === caseIdAtSave;
      if (formUnchanged) currentId = result.record.caseId;
      setStatus(result.historyLogged === false
        ? "Saved and verified in this Workspace, but the local activity log did not update."
        : draftOnly ? "Draft saved and verified in this Workspace." : "Review saved and verified in this Workspace.",
      result.historyLogged === false ? "error" : "success");
      render();
      const saved = api.repeatRepairDrafts().find(item => item.caseId === currentId);
      if (formUnchanged && saved) setCase(saved);
    } catch (error) {
      setStatus(error?.message || "The local save could not be verified. Your entered fields remain on screen.", "error");
    }
  }
  function newCase() {
    currentId = ""; form.reset();
    $("rrIntakeDate").value = dateToday();
    $("repeatRepairExisting").value = "";
    $("repeatRepairOpenRo").value = "";
    $("repeatRepairFormTitle").textContent = "New case";
    $("rrPriorLink").value = "unknown"; $("rrVisitCount").value = "unknown";
    $("rrTechVerification").value = "unknown"; $("rrTechRelation").value = "unknown";
    $("rrClassification").value = "pending"; $("rrCause").value = "unknown"; $("rrStatus").value = "draft";
    $("rrTechStage").open = false; $("rrManagerStage").open = false;
    setStatus("");
  }
  function fillFromOpenRo() {
    const recordId = $("repeatRepairOpenRo").value;
    if (!recordId) return;
    const record = (api.model.state.records || []).find(item => item.id === recordId);
    if (!record) { setStatus("That RO is no longer in the current Workspace. Refresh the local list and choose again.", "error"); return; }
    const existing = api.repeatRepairDrafts().filter(item => item.intake.currentRo === record.ro).length;
    const prefill = api.repeatRepairPrefillFromOpenRo(recordId, `concern-${existing + 1}`);
    $("repeatRepairExisting").value = "";
    setCase({ status: "draft", ...prefill, manager: {}, technician: {} });
    setStatus("Prefilled from the selected local Open RO. Review and edit every field before saving.");
  }
  $("repeatRepairNew").addEventListener("click", newCase);
  $("repeatRepairExisting").addEventListener("change", event => {
    const record = api.repeatRepairDrafts().find(item => item.caseId === event.target.value);
    if (record) { setCase(record); $("repeatRepairOpenRo").value = record.link?.sourceRecordId || ""; }
    else newCase();
  });
  $("repeatRepairOpenRo").addEventListener("change", fillFromOpenRo);
  $("repeatRepairSaveDraft").addEventListener("click", () => save(true));
  $("repeatRepairClearGroup").addEventListener("click", () => { selectedBreakdown = null; render(); });
  form.addEventListener("submit", event => { event.preventDefault(); save(false); });
  document.querySelector('[data-view="repeat-repair"]')?.addEventListener("click", () => queueMicrotask(render));
  $("rrClassification").addEventListener("change", () => {
    if (["pending", "further-diagnosis"].includes(value("rrClassification")) && value("rrStatus") === "closed")
      $("rrStatus").value = "awaiting-manager";
  });
  form.addEventListener("input", () => { formRevision += 1; }, true);
  form.addEventListener("change", () => { formRevision += 1; }, true);
  render();
  globalThis.MoonDogRepeatRepairUI = Object.freeze({ render });
})();
/* END bundled repeat-repair review UI */
