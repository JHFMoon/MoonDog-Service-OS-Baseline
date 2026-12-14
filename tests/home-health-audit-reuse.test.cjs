"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const freshness=require("../assets/freshness.js");

const app=fs.readFileSync(path.join(__dirname,"..","assets","app.js"),"utf8");
function slice(start,end,label){
  const a=app.indexOf(start),b=app.indexOf(end,a+start.length);
  assert.ok(a>=0&&b>a,`production ${label} boundary exists`);
  return app.slice(a,b);
}
const reportNeeds=slice("  function reportNeeds(","  function latestSupplementalFamily(","report readiness");
const verifiedCsi=slice("  function verifiedCurrentCsiSurveys(","  function verifiedCsiNoResponses(","verified CSI survey guard");
const managerAttention=slice("  function managerAttentionRequests(","  function priorMonthKey(","manager actions");
const renderStart="  function renderOverviewIntelligence() {";
const renderEnd="    renderTrendCoverageSummary(coverageAudit);renderPreviousMonthTotals();";
const renderAt=app.indexOf(renderStart),renderEndAt=app.indexOf(renderEnd,renderAt);
assert.ok(renderAt>=0&&renderEndAt>renderAt,"production Home health render boundary exists");
const renderHome=app.slice(renderAt,renderEndAt+renderEnd.length)+"\n  }";

function node(){return{children:[],handlers:{},textContent:"",open:false,
  append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[...items];},
  addEventListener(name,handler){this.handlers[name]=handler;}};}

test("Home evaluates one shared source-health audit and raises no actions for unused sources",()=>{
  let auditCalls=0,renderedAudit=null;
  const root={operationalMetrics:{},settings:{meeting:{dayOfWeek:2,startTime:"06:30"},advisors:{}}};
  const context=vm.createContext({
    model:root,ui:{moondogNeeds:node(),nextAppointmentsSummary:node(),performanceMetric:{value:""}},
    document:{createElement:node,querySelector:()=>({id:"view-overview"})},
    freshness,reportReviewView:"overview",businessTimeZone:()=>"UTC",localDateKey:()=>"2026-12-07",
    trendCoverageAudit:()=>{auditCalls++;return{syntheticAuditGeneration:auditCalls};},
    sourceFreshness:key=>({key,label:key,status:"not-used",loaded:false,safeForCurrent:false,safeForPurpose:false}),
    sourceExpectation:()=>"not-used",latestOperationalSnapshot:()=>null,dailyEvidenceDate:()=>"",
    activeWorkloadSnapshot:()=>null,validCoverageDate:()=>"",reportCadenceDue:()=>false,
    supplementalManagerAttention:()=>[],renderAdminCloseoutAttention(){},latestNextAppointmentsSnapshot:()=>null,
    latestVirObservation:()=>null,currentCsiSurveys:()=>({}),latestCsiRefreshDate:()=>"",
    renderTrendCoverageSummary:audit=>{renderedAudit=audit;},renderPreviousMonthTotals(){},
    sourceLineageLabel:()=>"Synthetic source unused",Date,Array,Object,String,Boolean,JSON,console
  });
  context.currentCsiScoringWindow=()=>({start:"2026-12-01",end:"2026-12-07"});
  vm.runInContext(verifiedCsi+"\n"+reportNeeds+"\n"+managerAttention+"\n"+renderHome+
    "\nthis.renderHome=renderOverviewIntelligence;",context);

  context.renderHome();
  assert.equal(auditCalls,1,"one Home render should run the trend-coverage audit once");
  assert.deepEqual(JSON.parse(JSON.stringify(renderedAudit)),{syntheticAuditGeneration:1},
    "the trend summary should consume the same audit result as report readiness");
  assert.match(context.ui.moondogNeeds.children[0].textContent,/NO REPORT UPDATES CURRENTLY REQUIRED/,
    "not-used source expectations must not create false Home actions");
});
