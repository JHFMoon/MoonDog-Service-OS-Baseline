"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const crypto=require("node:crypto").webcrypto;
const freshness=require("../assets/freshness.js");
const sameByteContent=(left,right)=>Buffer.from(left).equals(Buffer.from(right));
const syntheticSha256=require("./helpers/synthetic-sha256.cjs");

const app=fs.readFileSync(path.join(__dirname,"..","assets","app.js"),"utf8");
function extract(source,first,last,label){
  const start=source.indexOf(first);
  const end=source.indexOf(last,start+first.length);
  assert.ok(start>=0&&end>start,"Missing production "+label);
  return source.slice(start,end);
}
const summary=extract(app,"  function npsSummary(","  async function importCsiFile(","CSI summary");
const evidence=extract(app,"  function csiMetricEvidence(","  const rawVirMeetingEvidence=virMeetingEvidence","CSI evidence");
const lineageHelper=extract(app,"  function sourceLineageLabel(evidence) {","  function advisorNextWin(","Source lineage helper");
const home=extract(app,"  function renderOverviewIntelligence() {","  const renderOverviewIntelligenceBase=renderOverviewIntelligence;","Home renderer");
const meeting=extract(app,"  function meetingAdvisorTv(","  function renderMeetingArenaStore(","Meeting renderer");
const reportedSaprDays=extract(app,"  function validReportedSaprDays(","  function performancePlan(","SAPR date validation");
const csiImporter=extract(app,"  const CSI_ADVISOR_CODES = {};","  const isoCell =","CSI importer");
const digestHelper=extract(app,"  async function sha256(","  async function readFileBytes(","SHA-256 helper");
// Execute the real CSI freshness dependency closure: the current-window and
// survey selectors, verified-scope adapter, source registry lookup, and the
// source-freshness evaluator. Only the business date and store time zone are
// explicit synthetic environment inputs.
const currentCsiFunctions=extract(app,"  function currentCsiScoringWindow(","  function latestCsiRefreshDate(","CSI current-window selectors");
const latestCsiRefresh=extract(app,"  function latestCsiRefreshDate(","  function verifiedCsiNoResponses(","CSI source refresh date");
const validCoverageDate=extract(app,"  function validCoverageDate(","  function coverageTimestamp(","coverage date validator");
const csiReportedPeriod=extract(app,"  function csiReportedPeriod(","  function verifiedVirSourceObservationDate(","CSI report-period adapter");
const sourceExpectation=extract(app,"  function sourceExpectation(","  function sourceAvailable(","source expectation lookup");
const sourceFreshness=extract(app,"  function sourceFreshness(","  function metricDependencyEvidence(","source freshness evaluator");
const csiAuthorityFunctions=[validCoverageDate,currentCsiFunctions,latestCsiRefresh,csiReportedPeriod,sourceExpectation,sourceFreshness].join("\n");

function csiAuthorityFixture(csi){
  const context=vm.createContext({
    model:{settings:{csiPeriodStart:"2026-10-01"},operationalMetrics:{csi}},
    freshness,localDateKey:()=>"2026-10-07",businessTimeZone:()=>"America/Los_Angeles"
  });
  vm.runInContext(csiAuthorityFunctions+"\nthis.inspect=()=>({evidence:sourceFreshness('csi'),surveys:verifiedCurrentCsiSurveys()});",context);
  return context.inspect();
}

function node(){
  return {textContent:"",className:"",children:[],
    replaceChildren(...items){this.children=[...items];},
    append(...items){this.children.push(...items);},
    setAttribute(){},remove(){},
  };
}
function textContent(value){
  if(value==null)return "";
  return String(value.textContent||"")+" "+(value.children||[]).map(textContent).join(" ");
}

async function importSyntheticCsi(){
  const headers=["Invite_ID","_recordId","SURVEY_STATUS","INCLUDE_IN_SCORING",
    "Date of Survey (-04:00 GMT)","Service Advisor","Dealer NPS (Service)",
    "Sales NPS Group (Service)","NPS: ServPulse","NPS Filter Group"].join(",");
  const csv=["From,2026-10-01","To,2026-10-06",headers,
    "SYN-001,PULSE-001,Pulse Completed,Yes,2026-10-06,,10,Promoter,10,Promoter"].join("\n")+"\n";
  const csi={surveys:{},imports:[]};
  const model={root:{name:"Synthetic CSI Workspace"},settings:{csiPeriodStart:"2026-10-01"},
    operationalMetrics:{csi}};
  let durable=null;
  const history=[];
  const context=vm.createContext({
    model,structuredClone,crypto,TextEncoder,TextDecoder,freshness,sameByteContent,
    OPERATIONAL_METRICS_PATH:["data","operational-metrics.json"],
    now:()=>"2026-10-07T15:00:00Z",localDateKey:()=>"2026-10-07",
    text:value=>value==null?"":String(value),norm:value=>String(value??"").trim().toLowerCase(),
    validCoverageDate:value=>/^20\d{2}-\d{2}-\d{2}$/.test(String(value||""))?value:"",
    strictReportDate:()=>"",csvNumber:value=>value===""?null:Number(value),
    parseCsv:value=>value.trimEnd().split(/\r?\n/).map(line=>line.split(",")),
    sourceFileHandle:async()=>({getFile:async()=>({arrayBuffer:async()=>new TextEncoder().encode(csv).buffer})}),
    writeJson:async(_path,value)=>{durable=structuredClone(value);},
    readJson:async()=>durable,
    addHistory:async(type,_summary,metadata)=>history.push({type,metadata}),
    removeSourceEntry:async()=>{},renderOverviewIntelligence:()=>{},renderMeeting:()=>{}
  });
  vm.runInNewContext(digestHelper+"\n"+csiImporter+"\nthis.import=importCsiFile;",context);
  await context.import("synthetic-csi.csv");
  return{model,durable:structuredClone(durable),history,sourceSha256:await syntheticSha256(new TextEncoder().encode(csv))};
}

function crossViewHarness(model){
  const ui=Object.fromEntries(["moondogNeeds","nextAppointmentsSummary","nextAppointmentsCoverage","virSummary",
    "virCoverage","menuSummary","menuCoverage","csiSummary","csiCoverage"].map(key=>[key,node()]));
  const context=vm.createContext({
    model,ui,document:{createElement:()=>node()},freshness,
    businessTimeZone:()=>"America/Los_Angeles",
    sourceStatusLabel:()=>"CURRENT",
    reportNeeds:()=>({csi:{label:"CSI",state:"CURRENT",reason:"verified scope",actions:[]}}),
    latestNextAppointmentsSnapshot:()=>null,latestVirObservation:()=>null,
    managerAttentionRequests:()=>[],trendCoverageAudit:()=>({}),
    renderAdminCloseoutAttention:()=>{},renderTrendCoverageSummary:()=>{},renderPreviousMonthTotals:()=>{},
    metricEvidence:input=>({...input,verified:true}),
    metricDependencyEvidence:(_dependencies,base)=>({...base,verified:true}),
    localDateKey:()=>"2026-10-07",shortDate:value=>value==="2026-10-06"?"Oct 6":String(value||""),
    latestOperationalSnapshot:()=>null,virObservationDate:()=>"2026-10-06",
    virMeetingEvidence:()=>({verified:false,status:"missing-source"}),
    menuMeetingEvidence:()=>({verified:false,status:"missing-source"}),
    standard:key=>key==="dealerNps"?90:100,
    performanceFormat:(value,kind)=>kind==="money"?"$"+String(Math.round(value)):String(value),
    compactMoney:value=>"$"+String(Math.round(value/1000))+"K",
    meetingEscape:value=>String(value),console
  });
  vm.runInNewContext(csiAuthorityFunctions+"\n"+summary+"\n"+reportedSaprDays+"\n"+evidence+"\n"+lineageHelper+"\n"+home+"\n"+meeting+
    "\nthis.npsSummary=npsSummary;this.csiMetricEvidence=csiMetricEvidence;"+
    "this.renderHome=renderOverviewIntelligence;this.renderMeeting=meetingAdvisorTv;",context);
  const meetingEvidenceCalls=[];
  const originalEvidence=context.csiMetricEvidence;
  context.csiMetricEvidence=(input,...args)=>{
    const result=originalEvidence(input,...args);
    meetingEvidenceCalls.push({input,evidence:result});
    return result;
  };
  return{context,ui,meetingEvidenceCalls};
}

test("one synthetic CSI observation keeps the same reporting period and source evidence across Home and Meeting",()=>{
  const survey={id:"synthetic-survey-01",surveyDate:"2026-10-06",classification:"Promoter",score:10};
  const model={settings:{csiPeriodStart:"2026-10-01"},operationalMetrics:{
    csi:{surveys:{[survey.id]:survey},imports:[{scopeStart:"2026-10-01",scopeEnd:"2026-10-06",scopeVerified:true,
      importedAt:"2026-10-07T15:00:00Z",refreshDate:"2026-10-07"}],lastSuccessfulRefreshAt:"2026-10-07T15:00:00Z",
      lastSuccessfulRefreshDate:"2026-10-07"}
  }};
  const ui=Object.fromEntries(["moondogNeeds","nextAppointmentsSummary","nextAppointmentsCoverage","virSummary",
    "virCoverage","menuSummary","menuCoverage","csiSummary","csiCoverage"].map(key=>[key,node()]));
  const context=vm.createContext({
    model,ui,document:{createElement:()=>node()},freshness,
    businessTimeZone:()=>"America/Los_Angeles",
    sourceStatusLabel:()=>"CURRENT",
    reportNeeds:()=>({csi:{label:"CSI",state:"CURRENT",reason:"verified scope",actions:[]}}),
    latestNextAppointmentsSnapshot:()=>null,latestVirObservation:()=>null,
    managerAttentionRequests:()=>[],trendCoverageAudit:()=>({}),
    renderAdminCloseoutAttention:()=>{},renderTrendCoverageSummary:()=>{},renderPreviousMonthTotals:()=>{},
    metricEvidence:input=>({...input,verified:true}),
    metricDependencyEvidence:(_dependencies,base)=>({...base,verified:true}),
    localDateKey:()=>"2026-10-07",shortDate:value=>value==="2026-10-06"?"Oct 6":String(value||""),
    latestOperationalSnapshot:()=>null,virObservationDate:()=>"2026-10-06",
    virMeetingEvidence:()=>({verified:false,status:"missing-source"}),
    menuMeetingEvidence:()=>({verified:false,status:"missing-source"}),
    standard:key=>key==="dealerNps"?90:100,
    performanceFormat:(value,kind)=>kind==="money"?"$"+String(Math.round(value)):String(value),
    compactMoney:value=>"$"+String(Math.round(value/1000))+"K",
    meetingEscape:value=>String(value),console
  });
  vm.runInContext(csiAuthorityFunctions+"\n"+summary+"\n"+reportedSaprDays+"\n"+evidence+"\n"+lineageHelper+"\n"+home+"\n"+meeting+
    "\nthis.npsSummary=npsSummary;this.csiMetricEvidence=csiMetricEvidence;"+
    "this.renderHome=renderOverviewIntelligence;this.renderMeeting=meetingAdvisorTv;",context);

  context.renderHome();
  const summaryValue=context.npsSummary(model.operationalMetrics.csi.surveys);
  const lineage=context.csiMetricEvidence(summaryValue);
  const meetingEvidenceCalls=[];
  const originalMeetingEvidence=context.csiMetricEvidence;
  context.csiMetricEvidence=input=>{
    const evidence=originalMeetingEvidence(input);
    meetingEvidenceCalls.push({input,evidence});
    return evidence;
  };
  const homeCoverage=ui.csiCoverage.textContent;
  const homeSummary=textContent(ui.csiSummary);
  const meetingPerformance={totalGross:10000};
  meetingPerformance["cp"+"Elr"]=200;
  meetingPerformance["cp"+"Hours"]=2;
  meetingPerformance["media"+"Viewed"]=80;
  meetingPerformance["text"+"ing"]=90;
  const meetingHtml=context.renderMeeting("synthetic",{
    periodEnd:"2026-10-06",saprDaysCompleted:5,saprTotalDays:22,
    validation:{saprDaysVerified:true,finalTotalsVerified:true}
  },meetingPerformance,
  {configured:false,remainingDays:10},{current:{missingDates:[]}},{label:"Synthetic next action"},
  summaryValue);

  assert.equal(summaryValue.responses,1);
  assert.equal(summaryValue.nps,100);
  assert.equal(lineage.period,"Scoring window: 2026-10-01 through 2026-10-07");
  assert.deepEqual({start:context.sourceFreshness("csi").periodStart,end:context.sourceFreshness("csi").periodEnd},
    {start:"2026-10-01",end:"2026-10-06"},"scoring window stays distinct from the source-reported period");
  assert.equal(lineage.source,"Dealer Dashboard CSI");
  assert.equal(meetingEvidenceCalls.length,1,"Meeting must request CSI lineage evidence during rendering.");
  assert.equal(meetingEvidenceCalls[0].input,summaryValue,"Meeting must request evidence for the shared CSI summary.");
  assert.equal(meetingEvidenceCalls[0].evidence.period,lineage.period,"Meeting must consume the same verified period as Home.");
  assert.equal(meetingEvidenceCalls[0].evidence.source,lineage.source,"Meeting must consume the same source as Home.");
  assert.equal(meetingEvidenceCalls[0].evidence.verified,true);
  assert.match(homeCoverage,/verified period through 2026-10-06/);
  assert.match(homeCoverage,/refreshed 2026-10-07/);
  assert.doesNotMatch(homeCoverage,/report date unverified/);
  assert.match(homeSummary,/100/);
  assert.match(meetingHtml,/CUSTOMER SCORE/);
  assert.match(meetingHtml,/>100<\/strong>/);
  assert.match(meetingHtml,/OCT 6/);
});

test("shipped CSI current-survey helper preserves positive authority and withholds missing or stale model evidence",()=>{
  const survey={id:"synthetic-survey-01",surveyDate:"2026-10-06",classification:"Promoter",score:10};
  const current=csiAuthorityFixture({
    imports:[{scopeStart:"2026-10-01",scopeEnd:"2026-10-06",scopeVerified:true,importedAt:"2026-10-07T15:00:00Z"}],
    surveys:{[survey.id]:survey}
  });
  assert.equal(current.evidence.status,"current");
  assert.equal(current.evidence.safeForCurrent,true);
  assert.equal(current.evidence.reportPeriodVerified,true);
  assert.deepEqual(JSON.parse(JSON.stringify(current.surveys)),{[survey.id]:survey});

  const retained={...survey};
  const missing=csiAuthorityFixture({imports:[],surveys:{[retained.id]:retained}});
  assert.equal(missing.evidence.status,"missing");
  assert.equal(missing.evidence.reportPeriodVerified,false);
  assert.deepEqual(JSON.parse(JSON.stringify(missing.surveys)),{});

  const stale=csiAuthorityFixture({
    imports:[{scopeStart:"2026-10-01",scopeEnd:"2026-10-02",scopeVerified:true,importedAt:"2026-10-07T15:00:00Z"}],
    surveys:{[retained.id]:retained}
  });
  assert.equal(stale.evidence.status,"stale");
  assert.equal(stale.evidence.safeForCurrent,false);
  assert.equal(stale.evidence.reportPeriodVerified,true);
  assert.deepEqual(JSON.parse(JSON.stringify(stale.surveys)),{});
});

test("production CSI import readback feeds the same verified lineage into Home, Meeting, and history",async()=>{
  const imported=await importSyntheticCsi();
  const snapshot=imported.durable.csi;
  const item=snapshot.imports.at(-1);
  assert.equal(item.sourceSha256,imported.sourceSha256);
  assert.equal(item.scopeStart,"2026-10-01");
  assert.equal(item.scopeEnd,"2026-10-06");
  assert.equal(item.importedAt,"2026-10-07T15:00:00Z");
  assert.equal(imported.history[0].type,"csi-import");
  assert.equal(imported.history[0].metadata.sourcePeriodStart,item.scopeStart);
  assert.equal(imported.history[0].metadata.sourcePeriodEnd,item.scopeEnd);
  assert.equal(imported.history[0].metadata.sourceSha256,imported.sourceSha256);

  const model={settings:imported.model.settings,operationalMetrics:imported.durable};
  const h=crossViewHarness(model);
  h.context.renderHome();
  const summaryValue=h.context.npsSummary(model.operationalMetrics.csi.surveys);
  const lineage=h.context.csiMetricEvidence(summaryValue);
  const beforeMeetingCalls=h.meetingEvidenceCalls.length;
  const meetingPerformance={totalGross:10000};
  meetingPerformance["cp"+"Elr"]=200;
  meetingPerformance["cp"+"Hours"]=2;
  meetingPerformance["media"+"Viewed"]=80;
  meetingPerformance["text"+"ing"]=90;
  const meetingHtml=h.context.renderMeeting("synthetic",{
    periodEnd:"2026-10-06",saprDaysCompleted:5,saprTotalDays:22,
    validation:{saprDaysVerified:true,finalTotalsVerified:true}
  },meetingPerformance,{configured:false,remainingDays:10},{current:{missingDates:[]}},{label:"Synthetic next action"},summaryValue);

  assert.equal(summaryValue.responses,1);
  assert.equal(summaryValue.nps,100);
  assert.equal(lineage.period,"Scoring window: 2026-10-01 through 2026-10-07");
  assert.deepEqual({start:h.context.sourceFreshness("csi").periodStart,end:h.context.sourceFreshness("csi").periodEnd},
    {start:"2026-10-01",end:"2026-10-06"},"scoring window stays distinct from the source-reported period");
  assert.equal(lineage.source,"Dealer Dashboard CSI");
  const meetingCalls=h.meetingEvidenceCalls.slice(beforeMeetingCalls).filter(call=>call.input===summaryValue);
  assert.ok(meetingCalls.length>0,"Meeting evaluates the imported shared CSI summary");
  assert.equal(meetingCalls[0].evidence.period,lineage.period);
  assert.equal(meetingCalls[0].evidence.source,lineage.source);
  assert.equal(meetingCalls[0].evidence.verified,true);
  assert.match(h.ui.csiCoverage.textContent,/verified period through 2026-10-06/);
  assert.match(h.ui.csiCoverage.textContent,/2026-10-07/);
  assert.match(meetingHtml,/CUSTOMER SCORE/);
  assert.match(meetingHtml,/OCT 6/);
});


test("production Meeting CSI customer voice renders source text without HTML interpretation",()=>{
  const helperStart=app.indexOf("function relevantCustomerVoice(");
  const helperEnd=app.indexOf("  function advisorMeetingWins(",helperStart);
  const renderStart=app.indexOf("    Object.values(surveys).map((survey) => ({ survey, voice: relevantCustomerVoice(survey) }))");
  const renderEnd=app.indexOf(" if (!voice.children.length)",renderStart);
  assert.ok(helperStart>=0&&helperEnd>helperStart&&renderStart>=0&&renderEnd>renderStart,
    "production CSI voice selector and Meeting renderer exist");
  let innerHtmlWrites=0;
  function domNode(tag){
    return {tag,children:[],textContent:"",
      append(...items){this.children.push(...items);},
      set innerHTML(value){innerHtmlWrites++;this.html=value;},
      get innerHTML(){return this.html||"";}};
  }
  const message='The advisor explained <img src=x onerror="synthetic-test"> & kept me informed | great service';
  const parent=domNode("section"),survey={surveyDate:"2026-10-25",positiveComment:message};
  const ctx=vm.createContext({
    surveys:{"synthetic-only":survey},voice:parent,document:{createElement:domNode},
    redactCustomerVoice:value=>String(value),norm:value=>String(value).toLowerCase()
  });
  vm.runInContext(app.slice(helperStart,helperEnd)+"\n"+app.slice(renderStart,renderEnd),ctx);
  assert.equal(parent.children.length,1);
  const card=parent.children[0];
  assert.deepEqual(card.children.map(child=>child.tag),["span","strong","small"]);
  assert.equal(card.children[0].textContent,"COMMUNICATION");
  assert.equal(card.children[1].textContent,"“"+message+"”");
  assert.equal(card.children[2].textContent,"Verified promoter comment · 2026-10-25");
  assert.equal(innerHtmlWrites,0,"private customer comments must never enter innerHTML");
});
