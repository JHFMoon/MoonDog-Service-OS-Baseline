"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const app=fs.readFileSync(path.join(__dirname,"..","assets","app.js"),"utf8");
const begin=app.indexOf("  function validReportedSaprDays(");
const end=app.indexOf("  function currentCsiSurveys(",begin);
assert.ok(begin>=0&&end>begin,"production Performance plan selector exists");
const production=app.slice(begin,end);
const meetingStart=app.indexOf("  const gross=verified&&Number.isFinite(entity?.totalGross)?entity.totalGross:null;");
const meetingEnd=app.indexOf("  const missing=Array.isArray(week?.current?.missingDates)?week.current.missingDates:[];",meetingStart);
assert.ok(meetingStart>=0&&meetingEnd>meetingStart,"production Meeting SAPR forecast selector exists");
const meetingProduction=app.slice(meetingStart,meetingEnd);
const sharedValidation=app.slice(begin,app.indexOf("\n  function performancePlan(",begin));
const trendStart=app.indexOf("  function trendSummary(");
const trendEnd=app.indexOf("  function trendScale(",trendStart);
assert.ok(trendStart>=0&&trendEnd>trendStart,"production Performance trend summary exists");
const trendSummaryProduction=app.slice(trendStart,trendEnd);
const freshness=fs.readFileSync(path.join(__dirname,"..","assets","freshness.js"),"utf8");
const freshnessApi=require("../assets/freshness.js");
const entity={totalGross:2400,cpGross:1600,totalRevenue:9000};

function plan(snapshot,{helper=true}={}){
  const context=vm.createContext({
    Date,Intl,
    localDateKey:()=>"2026-10-06",
    businessTimeZone:()=>"UTC",
    freshness:{...freshnessApi,timeParts:()=>({hour:19})},
    lastDayOfMonth:month=>month+"-31",
    configuredNumber:target=>Number.isFinite(target)?target:null
  });
  if(helper)vm.runInContext(freshness,context);
  vm.runInContext(production+"\nthis.makePlan=performancePlan;",context);
  return context.makePlan(snapshot,entity,10000);
}
function meetingFallback(snapshot){
  const context=vm.createContext({
    Date,Intl,Number,
    latest:snapshot,verified:true,entity:{totalGross:entity.totalGross},
    goal:{configured:true,target:10000,roundedDaily:100},week:{current:{}},
    localDateKey:()=>"2026-10-06",businessTimeZone:()=>"UTC",
    freshness:{...freshnessApi,timeParts:()=>({hour:19})},
    compactMoney:value=>String(value),performanceFormat:value=>String(value),
    meetingEscape:value=>String(value),shortDate:value=>String(value)
  });
  vm.runInContext("this.ServiceRefreshIntelligence=undefined;\n"+sharedValidation+"\n"+meetingProduction+"\nthis.result={meetingRawDaysValid,reportedDays,operatingDaysTotal,forecast};",context);
  return context.result;
}
const sample=(days,end="2026-10-06")=>({
  periodEnd:end,saprDaysCompleted:days,saprTotalDays:22,
  validation:{saprDaysVerified:true,finalTotalsVerified:true}
});

test("Performance/Meeting SAPR projection remains unknown for impossible reported working days",()=>{
  for(const days of [-2,-0.5,23]){
    const result=plan(sample(days));
    assert.equal(result.completed,null,"invalid days cannot be a denominator: "+days);
    assert.equal(result.totalDays,null);
    assert.equal(result.pace,null);
    assert.equal(result.cpPace,null);
    assert.equal(result.grossPerDay,null);
  }
  const missing=plan(sample(null));
  assert.equal(missing.completed,null);
  const invalidDate=plan(sample(8,"2026-02-30"));
  assert.equal(invalidDate.completed,null,
    "a rejected report date must not silently restore raw source counts");
  assert.equal(invalidDate.pace,null);
});

test("verified zero SAPR days stay valid but cannot be used as a divisor",()=>{
  const result=plan(sample(0));
  assert.equal(result.completed,0);
  assert.equal(result.totalDays,22);
  assert.equal(result.pace,null);
  assert.equal(result.cpPace,null);
  assert.equal(result.remainingDays,22);
  assert.ok(Number.isFinite(result.grossPerDay));
});

test("verified current SAPR days calculate the same gross pacing across views",()=>{
  const result=plan(sample(8));
  assert.equal(result.completed,8);
  assert.equal(result.totalDays,22);
  assert.equal(result.pace,6600);
  assert.equal(result.cpPace,4400);
});

test("current SAPR trend pace uses the same in-progress half-day basis as Performance and Meeting",()=>{
  const context=vm.createContext({
    Date,Intl,
    localDateKey:()=>"2026-10-06",
    businessTimeZone:()=>"UTC",
    freshness:{...freshnessApi,timeParts:()=>({hour:12})},
    lastDayOfMonth:month=>month+"-31",
    configuredNumber:target=>Number.isFinite(target)?target:null
  });
  vm.runInContext(freshness,context);
  vm.runInContext(production+"\n"+trendSummaryProduction+
    "\nthis.plan=performancePlan;this.summary=trendSummary;",context);
  const snapshot=sample(8),entity={totalGross:2400,cpGross:1600,totalRevenue:9000};
  const performance=context.plan(snapshot,entity,null);
  const trend=context.summary({family:"sapr",volume:true},[{
    date:snapshot.periodEnd,value:entity.totalGross,completed:snapshot.saprDaysCompleted,
    totalDays:snapshot.saprTotalDays,periodStart:"2026-10-01",periodVerified:true
  }]);
  assert.equal(trend.pace,performance.pace,
    "the active-day half credit must be shared by the Performance trend summary and primary plan");
});

test("legacy no-helper fallback rejects impossible day counts while preserving verified ones",()=>{
  assert.equal(plan(sample(-1),{helper:false}).completed,null);
  const healthy=plan(sample(8),{helper:false});
  assert.equal(healthy.completed,8);
  assert.equal(healthy.totalDays,22);
  assert.equal(healthy.pace,6600);
  const healthyMeeting=meetingFallback(sample(8));
  assert.equal(healthyMeeting.reportedDays,8);
  assert.equal(healthyMeeting.operatingDaysTotal,22);
  assert.equal(healthyMeeting.forecast,6600);
  const invalid=sample(8,"2026-02-30");
  assert.equal(meetingFallback(invalid).reportedDays,null,
    "Meeting fallback must not calculate from an impossible SAPR report date");
  assert.equal(meetingFallback(invalid).forecast,null);
  assert.equal(plan(invalid,{helper:false}).completed,null,
    "Performance fallback must reject unverified period dates just like the shared helper");
});
