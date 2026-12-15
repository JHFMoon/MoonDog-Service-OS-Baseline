"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");

test("Saturday carryover retains seven Monday deadlines, unknown ETA, and explicit coverage state",()=>{
  const context=vm.createContext({Date,Intl});
  vm.runInContext(fs.readFileSync(require.resolve("../assets/daily-engine.js"),"utf8"),context);
  const engine=context.MoonDogDailyEngine;
  const due=["09:00","10:00","10:00","11:30","13:00","14:00","15:00"];
  const records=due.map((time,index)=>({
    id:`synthetic-weekend-${index+1}`,ro:`SYN-${index+1}`,advisorCode:index===6?"":"advisor-synthetic-1",
    daysOpen:4,sourceStatus:"Waiting Parts",management:{status:"Waiting Parts",nextAction:"Confirm part status",
      reviewDate:"2026-10-26",reviewTime:time,partsEta:null,lastConfirmedContact:"2026-10-24T16:00:00Z",
      owner:"Synthetic DMS Owner",coveringAdvisor:index===0?"advisor-synthetic-cover":"",needsCoverage:index!==0}
  }));
  const api={closed:()=>false,priority:()=>3,status:record=>record.management.status};
  const saturday=Date.parse("2026-10-24T18:00:00Z");
  const monday=Date.parse("2026-10-26T08:00:00Z");
  const saturdayTasks=records.map(record=>engine.roTask(record,api,"2026-10-24",saturday));
  const mondayTasks=records.map(record=>engine.roTask(record,api,"2026-10-26",monday));

  assert.equal(saturdayTasks.length,7,"all seven handoff items survive task construction");
  assert.deepEqual(saturdayTasks.map(task=>task.deadline),due.map(time=>`2026-10-26T${time}:00`),
    "the Monday deadlines, including the duplicate 10:00 deadline, remain unchanged");
  assert.deepEqual(mondayTasks.map(task=>task.deadline),saturdayTasks.map(task=>task.deadline),
    "crossing the weekend does not rewrite the saved deadlines");
  assert.equal(saturdayTasks[0].coveringAdvisor,"advisor-synthetic-cover",
    "an explicit covering advisor remains attached to the whole Worklist task");
  assert.ok(saturdayTasks.slice(1).every(task=>task.needsCoverage&&task.coveringAdvisor===""),
    "missing coverage is explicit, without inventing a covering advisor");
  assert.ok(saturdayTasks.every(task=>task.record.management.owner==="Synthetic DMS Owner"),
    "coverage does not replace the source DMS owner");
  assert.ok(saturdayTasks.every(task=>task.partsEta===null),
    "unknown parts ETA remains unknown");
  assert.equal(saturdayTasks[6].assignedAdvisor,"",
    "an unassigned item stays distinct from its explicit coverage status");
  assert.ok(saturdayTasks.every(task=>task.lastConfirmedContact==="2026-10-24T16:00:00Z"),
    "last confirmed contact is carried as its own evidence field");
});
