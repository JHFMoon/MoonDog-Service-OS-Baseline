/* Pure selection rules. All record/source facts are supplied by authoritative app helpers. */
(function(root) {
  'use strict';
  const minutes=60000;
  const freshness=root.MoonDogFreshness;
  const businessTimeZone=()=>root.__moondogSettingsModel?.settings?.store?.timeZone||freshness?.DEFAULT_TIME_ZONE||Intl.DateTimeFormat().resolvedOptions().timeZone;
  const businessHour=at=>freshness?.timeParts(new Date(at),businessTimeZone())?.hour??new Date(at).getHours();
  const businessMinute=at=>{const parts=freshness?.timeParts(new Date(at),businessTimeZone());return parts?parts.hour*60+parts.minute:new Date(at).getHours()*60+new Date(at).getMinutes();};
  const businessDate=at=>freshness?.dateKey(new Date(at),businessTimeZone())||new Date(at).toLocaleDateString('en-CA');
  const phase=at=>{const hour=businessHour(at);return hour<11?'morning':hour<15?'midday':'late';};
  const lastEvent=(events,id,action)=>events.filter(e=>e.details?.taskId===id&&(!action||e.details.action===action)).at(-1);
  function preference(events,type) {
    const times=events.filter(e=>e.details?.action==='completed'&&e.details.taskType===type).slice(-30).map(e=>Number(e.details.hour)).filter(Number.isFinite);
    return times.length>=3?times.sort((a,b)=>a-b)[Math.floor(times.length/2)]:null;
  }
  // Local RO review deadlines belong to the configured dealership timezone,
  // never the operating computer's timezone. Explicit-offset dates stay absolute.
  function storeDeadlineEpoch(deadline) {
    const civil=/^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d+)?$/.exec(String(deadline||''));
    if(!civil || !freshness?.validDateKey || !freshness?.timeParts)
      return Date.parse(deadline);
    if(!freshness.validDateKey(civil[1]))return NaN;
    const [year,month,day]=civil[1].split('-').map(Number);
    const target=Date.UTC(year,month-1,day,Number(civil[2]),Number(civil[3]),Number(civil[4]));
    const zone=businessTimeZone();
    let instant=target;
    for(let attempt=0;attempt<5;attempt++){
      const parts=freshness.timeParts(new Date(instant),zone);
      if(!parts?.date)return NaN;
      const observed=Date.parse(parts.date+'T'+String(parts.hour).padStart(2,'0')+':'+
        String(parts.minute).padStart(2,'0')+':'+String(parts.second).padStart(2,'0')+'Z');
      if(!Number.isFinite(observed))return NaN;
      const correction=target-observed;
      instant+=correction;
      if(correction===0)break;
    }
    const verified=freshness.timeParts(new Date(instant),zone);
    return verified?.date===civil[1]&&verified.hour===Number(civil[2])&&
      verified.minute===Number(civil[3])&&verified.second===Number(civil[4])?instant:NaN;
  }
  function deferUntil(task,events,at) {
    const count=events.filter(e=>e.details?.taskId===task.id&&e.details.action==='deferred').length;
    let delay=task.hard?Math.max(2,10-count*2):Math.max(10,60-count*10);
    const learned=preference(events,task.type),hour=businessHour(at);
    if(!task.hard&&learned!==null&&learned>hour)delay=Math.min(180,(learned-hour)*60);
    if(task.deadline){const remaining=(storeDeadlineEpoch(task.deadline)-at)/minutes;if(remaining>0)delay=Math.min(delay,Math.max(1,remaining/2));}
    return new Date(at+delay*minutes).toISOString();
  }
  function followUpAt(at,days=3,scheduledDays) {
    // Follow-up dates belong to the configured business calendar, not the
    // browser host's timezone. A manager using a different timezone must not
    // see acknowledged coaching resurface hours early or late.
    const configuredDays = Array.isArray(scheduledDays)
      ? scheduledDays.filter(day => Number.isInteger(day) && day >= 0 && day <= 6)
      : [];
    const working = configuredDays.length ? configuredDays : [2,3,4,5,6];
    const start = businessDate(at);
    const targetDays = Number.isFinite(Number(days))
      ? Math.max(0, Math.min(366, Math.floor(Number(days))))
      : 3;
    if (!start || !freshness?.addDays || !freshness?.dayOfWeek || !freshness?.timeParts) return at;
    let date = start;
    let count = 0;
    let steps = 0;
    const maxSteps = Math.max(1, targetDays * 7);
    while (count < targetDays && steps < maxSteps) {
      date = freshness.addDays(date, 1);
      if (!date) return at;
      if (working.includes(freshness.dayOfWeek(date))) count++;
      steps++;
    }
    if (count < targetDays) return at;
    const zone = businessTimeZone();
    const [year, month, day] = date.split("-").map(Number);
    const desired = Date.UTC(year, month - 1, day, 12, 0, 0);
    let instant = desired;
    // Resolve business-zone noon to an instant. Noon avoids DST gaps/folds;
    // iterate the zone offset so the result remains correct across DST changes.
    for (let attempt = 0; attempt < 3; attempt++) {
      const parts = freshness.timeParts(new Date(instant), zone);
      if (!parts?.date) return at;
      const observed = Date.parse(parts.date + "T" +
        String(parts.hour).padStart(2, "0") + ":" +
        String(parts.minute).padStart(2, "0") + ":" +
        String(parts.second).padStart(2, "0") + "Z");
      if (!Number.isFinite(observed)) return at;
      const correction = desired - observed;
      instant += correction;
      if (correction === 0) break;
    }
    return Number.isFinite(instant) ? instant : at;
  }
  function eligible(task,events,at,latestActionByTask=null) {
    // The Home selector supplies the last actionable event by ID once per ranking.
    // Other callers still accept the original ordered event history.
    const event=latestActionByTask instanceof Map
      ? latestActionByTask.get(task.id)
      : events.filter(e=>e.details?.taskId===task.id&&['completed','deferred','not-an-issue'].includes(e.details.action)).at(-1);
    if(!event)return true;
    const d=event.details;
    if(task.type==='coaching' && ['completed','not-an-issue'].includes(d.action)) {
      const decline=Number.isFinite(task.actual)&&Number.isFinite(d.actual)&&task.actual<d.actual-(task.key==='cpElr'?5:3);
      if(decline)return true; // Substantial deterioration overrides a prior acknowledgment.
      if(d.action==='not-an-issue'&&d.fingerprint===task.fingerprint)return false;
      const configured=root.__moondogSettingsModel?.settings?.future?.managerSchedule?.days;
      const next=followUpAt(Date.parse(event.at||''),d.action==='not-an-issue'?7:3,configured);
      if(at<next)return false;
      return d.fingerprint!==task.fingerprint; // Requires new evidence before resurfacing.
    }
    // A saved RO action plan is authoritative until its next review date.
    // Reimporting Open ROs or refreshing source timestamps must not cause
    // the same planned work to reappear merely because it is aged.
    if(task.type==='ro' && d.action==='completed'){
      const record=task.record||{};
      const management=record.management||{};
      const reviewDate=String(management.reviewDate||'');
      const currentDay=businessDate(at);
      const planned=validDate(reviewDate);
      const reviewed=String(management.managerReviewedOn||'');
      const newEscalation=Number.isFinite(Number(d.rank))&&Number(task.rank)<Number(d.rank);
      if(planned && reviewDate>currentDay && !newEscalation)return false;
      if(reviewed===currentDay && !newEscalation && Date.parse(d.until)>at)return false;
    }
    // A changed source or commitment is new work; a deferral never hides escalation.
    if(d.fingerprint!==task.fingerprint||Number(d.rank)>task.rank)return true;
    if(d.action==='deferred'&&Date.parse(d.until)>at)return false;
    if(d.action==='completed'&&task.source)return true; // Current source freshness owns refresh status.
    if(d.action==='completed'&&task.once)return false;
    if(d.action==='completed'&&Date.parse(d.until)>at)return false;
    return true;
  }
  function verifiedCoachingPeriods(history,current,isSampleEligible) {
    const validDate=value=>typeof value==='string'&&freshness?.validDateKey?.(value), validStamp=value=>{
      if(typeof value!=='string')return false;const parsed=Date.parse(value);
      return Number.isFinite(parsed)&&new Date(parsed).toISOString()===value;
    };
    const byEnd=new Map();
    for(const item of [...(Array.isArray(history)?history:[]),current]){
      const start=item?.periodStart,end=item?.periodEnd,stamp=item?.importedAt,validation=item?.validation;
      if(!item||!isSampleEligible(item)||item.sourceStoreConfidence!=='configured-destination-only'||!validDate(start)||!validDate(end)||start>end||end.slice(0,7)!==current?.periodEnd?.slice(0,7)||start!==current?.periodStart||!validStamp(stamp)||stamp.slice(0,10)<end||validation?.saprDaysVerified!==true||validation?.finalTotalsVerified!==true||!Number.isFinite(validation?.advisorDetailSheets)||validation.advisorDetailSheets<1)continue;
      const prior=byEnd.get(end);
      if(!prior||item===current||Date.parse(stamp)>Date.parse(prior.importedAt))byEnd.set(end,item);
    }
    const candidates=[...byEnd.values()].sort((a,b)=>a.periodEnd.localeCompare(b.periodEnd));
    if(!candidates.length||candidates.at(-1).periodEnd!==current?.periodEnd)return [];
    const dayNumber=date=>Date.parse(`${date}T12:00:00Z`)/86400000,selected=[candidates.at(-1)];
    for(let index=candidates.length-2;index>=0;index--){
      const gap=dayNumber(selected.at(-1).periodEnd)-dayNumber(candidates[index].periodEnd);
      if(gap<5)continue;
      if(gap>14)break;
      selected.push(candidates[index]);
      const span=dayNumber(selected[0].periodEnd)-dayNumber(selected.at(-1).periodEnd);
      if(selected.length>=3&&span>=14)break;
      if(span>28)break;
    }
    selected.reverse();
    if(selected.length<3)return [];
    const span=dayNumber(selected.at(-1).periodEnd)-dayNumber(selected[0].periodEnd),gaps=selected.slice(1).map((item,index)=>dayNumber(item.periodEnd)-dayNumber(selected[index].periodEnd));
    return span>=14&&span<=28&&gaps.every(gap=>gap>=5&&gap<=14)?selected:[];
  }
  function sustainedCoachingTrend(periods,advisorCode,read,{minimumDecline,noise=0.1,stableBenchmark=false}) {
    if(!Array.isArray(periods)||periods.length<3)return null;
    const points=[];
    for(const period of periods){
      const row=period.advisors?.[advisorCode];
      if(!row||!Number.isFinite(row.cpRO)||row.cpRO<20)return null;
      const item=read(period,row);
      if(!item||!Number.isFinite(item.value)||!Number.isFinite(item.benchmark)||!Number.isFinite(item.sample)||item.sample<20)return null;
      points.push({date:period.periodEnd,value:item.value,benchmark:item.benchmark,sample:item.sample});
    }
    if(stableBenchmark&&Math.max(...points.map(point=>point.benchmark))-Math.min(...points.map(point=>point.benchmark))>0.1)return null;
    let downSteps=0;
    for(let index=1;index<points.length;index++){
      const change=points[index-1].value-points[index].value;
      if(change>noise)downSteps++;
      else if(change< -noise)return null;
    }
    const decline=points[0].value-points.at(-1).value;
    if(decline<minimumDecline||downSteps<Math.ceil((points.length-1)*0.67))return null;
    return{points,decline,minimumDecline,noise,benchmark:points.at(-1).benchmark};
  }
  // SAPR is the only evidence here: a verified current snapshot and its own
  // report benchmarks, or a saved store standard. No advisor comparison.
  function coachingTasks(snapshot,advisors,standards,current,day,history=[]) {
    if(!current||!snapshot?.validation?.saprDaysVerified||!snapshot.validation.finalTotalsVerified||!snapshot.validation.advisorDetailSheets)return [];
    const definitions=[
      ['tires','tire recommendations','review tire recommendations supported by inspection findings'],
      ['alignments','alignment recommendations','review alignment recommendations supported by inspection findings'],
      ['batteries','battery recommendations','review battery recommendations supported by test results'],
      ['chemicals','chemical recommendations','review chemical recommendations supported by service needs'],
      ['wipers','wiper recommendations','review wiper recommendations supported by inspection findings'],
      ['filters','filter recommendations','review filter recommendations supported by inspection findings'],
      ['brakes','brake recommendations','review brake recommendations supported by inspection findings']
    ];
    return advisors.flatMap(advisor=>{
      const code=String(advisor.number),row=snapshot.advisors?.[code];
      if(!row||!Number.isFinite(row.cpRO)||row.cpRO<8)return []; // Avoid tiny daily samples.
      const periods=verifiedCoachingPeriods(history,snapshot,period=>Number.isFinite(period.advisors?.[code]?.cpRO)&&period.advisors[code].cpRO>=20),
        metrics=snapshot.validation.controllables===7&&snapshot.validation.controllableVinDenominator==='cp-ro'?snapshot.controllables?.advisors?.[code]:null;
      const findTrend=(read,options)=>sustainedCoachingTrend(periods,code,read,options);
      let opportunity;
      const elrTarget=standards?.cpElr;
      if(Number.isFinite(row.cpElr)&&Number.isFinite(elrTarget)&&elrTarget>0&&row.cpElr<elrTarget-8){
        const trend=findTrend((period,item)=>({value:item.cpElr,benchmark:elrTarget,sample:item.cpRO}),{minimumDecline:Math.max(8,elrTarget*0.05),noise:1});
        opportunity={key:'cpElr',label:'CP ELR',action:'review labor discounts, labor pricing, hours sold and repair mix; inspect two or three verified low-ELR ROs in the source system',benchmark:'configured CP ELR target',actual:row.cpElr,target:elrTarget,sample:row.cpRO,trend};
      }
      for(const [key,label,action] of definitions){
        if(opportunity)break;
        const metric=metrics?.[key];
        // A below-average percentage alone is not a coaching exception. Require a
        // material absolute and relative gap, plus at least one projected missed
        // opportunity at this advisor's verified CP RO volume.
        const gapHundredths=metric?Math.round((metric.brandAverage-metric.actual)*100):NaN;
        const benchmarkHundredths=metric?Math.round(metric.brandAverage*100):NaN;
        const material=metric&&Number.isFinite(metric.actual)&&Number.isFinite(metric.brandAverage)&&metric.actual>=0&&metric.actual<=100&&metric.brandAverage>0&&metric.brandAverage<=100&&metric.eligibleVins===row.cpRO&&gapHundredths>=100&&gapHundredths*10>=benchmarkHundredths;
        const trend=material?findTrend((period,item)=>{
          if(period.validation?.controllables!==7||period.validation?.controllableVinDenominator!=='cp-ro')return null;
          const point=period.controllables?.advisors?.[code]?.[key];
          if(!point||point.eligibleVins!==item.cpRO||!Number.isFinite(point.actual)||!Number.isFinite(point.brandAverage)||point.actual<0||point.actual>100||point.brandAverage<=0||point.brandAverage>100)return null;
          return{value:point.actual,benchmark:point.brandAverage,sample:point.eligibleVins};
        },{minimumDecline:Math.max(1,metric.brandAverage*0.1),noise:0.1,stableBenchmark:true}):null;
        const urgent=material&&row.cpRO*gapHundredths>=10000;
        if(urgent||trend){opportunity={key,label,action,benchmark:'SAPR Brand Average',actual:metric.actual,target:metric.brandAverage,sample:row.cpRO,trend};break;}
      }
      const standard=standards?.mediaViewed;
      if(!opportunity&&Number.isFinite(row.mediaViewed)&&row.mediaViewed>=0&&row.mediaViewed<=100&&Number.isFinite(standard)&&standard>0&&standard<=100){
        // CP RO count is not a verified denominator for the Media Viewed rate.
        const gap=standard-row.mediaViewed,urgent=gap>=10&&row.cpRO>=20;
        if(urgent)opportunity={key:'mediaViewed',label:'Media Viewed',action:'review media sharing and reinforce asking customers to view what was sent',benchmark:'current store standard',actual:row.mediaViewed,target:standard,sample:row.cpRO};
      }
      if(!opportunity)return [];
      const format=value=>value.toFixed(opportunity.key==='cpElr'?2:1),trail=opportunity.trend?` Sustained decline across ${opportunity.trend.points.length} verified comparable SAPR periods (${opportunity.trend.points[0].date}–${opportunity.trend.points.at(-1).date}): ${opportunity.trend.points.map(point=>`${format(point.value)} [${point.sample} CP ROs]`).join(' → ')}; decline ${format(opportunity.trend.decline)}.`:'';
      const fingerprint=opportunity.trend?JSON.stringify([opportunity.key,'sustained',Math.floor((opportunity.target-opportunity.actual)/opportunity.trend.minimumDecline),Math.floor(opportunity.trend.decline/opportunity.trend.minimumDecline),Math.floor(opportunity.trend.benchmark/opportunity.trend.minimumDecline)]):JSON.stringify([snapshot.periodEnd,snapshot.importedAt,opportunity.key,opportunity.actual,opportunity.target]);
      return [{id:`coaching:${code}:${opportunity.key}`,type:'coaching',title:`${advisor.name} · ${opportunity.label} needs attention`,description:`${opportunity.label}: ${format(opportunity.actual)} vs ${format(opportunity.target)} (${opportunity.benchmark})${opportunity.sample?`; ${opportunity.sample} CP ROs`:''}.${trail}`,next:`With ${advisor.name}, ${opportunity.action}.`,view:'performance',rank:6,once:false,advisor:code,key:opportunity.key,actual:opportunity.actual,target:opportunity.target,fingerprint,trendEvidence:opportunity.trend?{periods:opportunity.trend.points.map(({date,value,sample})=>({date,value,sample})),decline:opportunity.trend.decline,reason:'sustained decline across comparable verified SAPR periods'}:null}];
    });
  }
  function coachingTurn(tasks,events,at) {
    const available=tasks.filter(task=>eligible(task,events,at));
    if(!available.length)return null;
    const day=businessDate(at),counts=new Map();
    for(const event of events){const d=event.details;if(d?.taskType==='coaching'&&d.day===day&&['completed','deferred'].includes(d.action))counts.set(String(d.advisor),(counts.get(String(d.advisor))||0)+1);}
    return available.sort((a,b)=>(counts.get(a.advisor)||0)-(counts.get(b.advisor)||0)||String(a.advisor).localeCompare(String(b.advisor),undefined,{numeric:true}))[0];
  }
  const compare=(a,b)=>a.rank-b.rank||String(a.deadline||'9999').localeCompare(String(b.deadline||'9999'))||(b.age||0)-(a.age||0)||a.id.localeCompare(b.id);
  function phaseWeight(task,at) {
    if(task.hard||task.rank<=3)return 0;
    const current=phase(at);
    if(current==='morning'&&task.type==='arrival')return 1.5;
    if(current==='late'&&task.type==='tomorrow')return 1.5;
    if(task.type!=='ro'||!task.record||hasFuturePlan(task.record,businessDate(at)))return 0;
    const status=String(task.record.management?.status||'').toLowerCase();
    const blocker=/waiting on (parts|customer|approval|authorization|dispatch|diagnosis)|in diagnostic/.test(status);
    if(current==='morning'&&/waiter|comeback|parts|approv|authoriz|diagnos/.test(status))return 0.75;
    if(current==='midday'&&/parts|approv|authoriz|dispatch|diagnos|waiting on customer/.test(status))return 1;
    if(current==='late'&&blocker)return 0.75;
    return 0;
  }
  function selectionCompare(a,b,events,at){
    if(a.hard||b.hard)return compare(a,b);
    const hour=businessHour(at),pa=preference(events,a.type),pb=preference(events,b.type);
    const ar=a.rank+(pa!==null&&hour<pa?1:0)-phaseWeight(a,at),br=b.rank+(pb!==null&&hour<pb?1:0)-phaseWeight(b,at);
    return ar-br||compare(a,b);
  }
  function choose(tasks,events,at) {
    const available=tasks.filter(t=>eligible(t,events,at));
    const ros=available.filter(t=>t.type==='ro'), others=available.filter(t=>t.type!=='ro');
    if(ros.length){
      const codes=new Set(ros.map(t=>t.advisor));
      const day=businessDate(at);
      let visited=new Set();
      for(const e of events){const d=e.details;if(d?.taskType!=='ro'||!['completed','deferred'].includes(d.action)||d.day!==day)continue;
        if([...codes].every(c=>visited.has(c)))visited.clear();
        if(codes.has(d.advisor))visited.add(d.advisor);
      }
      let unvisited=ros.filter(t=>!visited.has(t.advisor));if(!unvisited.length)unvisited=ros;
      // Preserve turns for routine work; a verified hard risk can go first.
      const rotated=unvisited.sort((a,b)=>selectionCompare(a,b,events,at))[0],urgent=ros.filter(t=>t.hard&&t.rank<=3).sort(compare)[0];
      others.push(rotated.rank>=4&&urgent&&urgent.rank<rotated.rank?urgent:rotated);
    }
    return others.sort((a,b)=>selectionCompare(a,b,events,at))[0]||null;
  }
  const validDate=value=>typeof value==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
  function hasFuturePlan(record,day){const m=record.management||{},action=String(m.nextAction||'').trim();return Boolean(action&&!/^(?:tbd|to be determined|unknown|n\/a|none|pending)$/i.test(action)&&validDate(m.reviewDate)&&m.reviewDate>day);}
  function stuckWork(record,day) {
    const m=record.management||{},date=m.reviewDate,action=String(m.nextAction||'').trim(),usableAction=Boolean(action&&!/^(?:tbd|to be determined|unknown|n\/a|none|pending)$/i.test(action));
    const age=Number(record.daysOpen),aged=Number.isFinite(age)&&age>=2;
    const noPlan=!usableAction||!validDate(date);
    const owner=String(m.owner||'').trim(),communication=String(m.communication||'').trim();
    if(aged&&age>=5&&(noPlan||!owner||!communication))
      return {kind:'missing-plan',rank:3,title:'Complete the 5+ day RO action plan'};
    if(hasFuturePlan(record,day))return null;
    const blocked=/waiting on (parts|customer|approval|authorization|dispatch|diagnosis)|in diagnostic/i.test(String(m.status||''));
    const updated=String(m.updatedAt||''),stamp=Date.parse(updated),verified=Number.isFinite(stamp)&&/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(updated);
    const lastManagementDay=verified?businessDate(stamp):'',daysSinceUpdate=lastManagementDay?Math.floor((Date.parse(day+'T12:00:00Z')-Date.parse(lastManagementDay+'T12:00:00Z'))/86400000):0;
    if(blocked&&aged&&daysSinceUpdate>=2&&noPlan)return {kind:'blocked',rank:3,title:'Unblock this RO'};
    if(aged&&noPlan)return {kind:'aged-review',rank:4,title:'Review this 2+ day RO and assign a next step'};
    return null;
  }
  function reviewTimeDetails(record,day,at=Date.now()) {
    const m=record?.management||{},match=/^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(m.reviewTime||'').trim()),
      minutes=match?Number(match[1])*60+Number(match[2]):null;
    return {overdue:m.reviewDate===day&&minutes!==null&&minutes<=businessMinute(at),
      sortKey:match?`${match[1].padStart(2,'0')}:${match[2]}`:'23:59'};
  }
  function roUrgency(record,core,day,at,statusText=null,reviewTime=reviewTimeDetails(record,day,at)) {
    const m=record?.management||{},text=String(statusText??[m.status,record?.sourceStatus,m.nextAction].join(' ')).toLowerCase(),
      overdueTime=reviewTime.overdue,needsCustomerUpdate=m.communication==='Needs update',
      comeback=/comeback/.test(text),waiter=/waiter/.test(text),promisedToday=/promised today/.test(text),
      stuck=stuckWork(record,day),risk=needsCustomerUpdate||comeback||waiter||promisedToday,
      meaningful=core<4||risk||Number(record?.daysOpen)>=2||/parts|authoriz|approv|dispatch|diagnos|waiting/.test(text),
      rank=core===0?0:core===1||overdueTime?1:core===2?2:needsCustomerUpdate?2.25:comeback?2.5:(waiter||promisedToday)?3:stuck?.rank??(core===3?4:5);
    return {rank,overdueTime,needsCustomerUpdate,comeback,waiter,promisedToday,stuck,meaningful};
  }
  function roTask(record,api,day,at) {
    const m=record.management||{};
    if(api.closed(m))return null;
    const core=api.priority(record,day), text=[api.status(record),record.sourceStatus,m.nextAction].join(' ').toLowerCase();
    const reviewTime=reviewTimeDetails(record,day,at),urgency=roUrgency(record,core,day,at,text,reviewTime),
      {overdueTime,needsCustomerUpdate,comeback,waiter,promisedToday,stuck,meaningful,rank}=urgency;
    const verifiedReviewTime=reviewTime.sortKey;
    if(!meaningful&&m.managerReviewedOn===day)return null;
    let title='Review this RO';
    if(core===0)title='Resolve this RO question';else if(core===1||overdueTime||promisedToday)title='Follow up on this commitment';else if(core===2)title='Keep this commitment today';else if(m.communication==='Needs update')title='Update this customer';else if(/waiter/.test(text))title='Check this waiter';else if(/comeback/.test(text))title='Review this comeback';else if(stuck)title=stuck.title;else if(/parts/.test(text))title='Follow up on parts';else if(/authoriz|approv/.test(text))title='Follow up on approval';else if(/dispatch/.test(text))title='Check dispatch';else if(/diagnos/.test(text))title='Follow up on diagnosis';
    const assignedAdvisor=String(record.advisorCode||record.advisor||'').trim(),coveringAdvisor=String(m.coveringAdvisor||'').trim();
    return {id:`ro:${record.id}`,type:'ro',title,recordId:record.id,advisor:assignedAdvisor||'unassigned',assignedAdvisor,coveringAdvisor,
      needsCoverage:m.needsCoverage===true,lastConfirmedContact:m.lastConfirmedContact||null,partsEta:Object.hasOwn(m,'partsEta')?m.partsEta:null,
      rank,hard:rank<=3,age:Number(record.daysOpen)||0,deadline:validDate(m.reviewDate)?`${m.reviewDate}T${verifiedReviewTime}:00`:null,fingerprint:JSON.stringify(record),record};
  }
  const TOMORROW_PREP_REASONS=new Set(['history-review','warranty-printout','menu','deferred-notes','presentation-plan']);
  const TOMORROW_PREP_REASON_ORDER=['history-review','warranty-printout','menu','deferred-notes','presentation-plan'];
  function tomorrowPrepSelectedDate(events,today,addDays,isValidDate){
    const valid=value=>typeof value==='string'&&/^20\d\d-\d\d-\d\d$/.test(value)&&
      (typeof isValidDate!=='function'||isValidDate(value));
    const selected=(Array.isArray(events)?events:[]).filter(event=>event?.type==='daily-task'&&
      event.details?.taskType==='tomorrow-prep'&&event.details?.action==='service-date-selected'&&
      valid(event.details.serviceDate)).at(-1)?.details.serviceDate;
    if(selected)return selected;
    const next=typeof addDays==='function'?addDays(today,1):'';
    return valid(next)?next:today;
  }
  function tomorrowPrepPrefillAppointments(sourceAppointments,advisorCodes,createLocalId){
    const allowed=new Set((Array.isArray(advisorCodes)?advisorCodes:[]).map(code=>String(code)));
    const groups=new Map();let omitted=0;
    const clock=value=>{
      const match=String(value||'').trim().match(/^(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\.?)?$/i);
      if(!match)return null;
      let hour=Number(match[1]);const minute=Number(match[2]),period=match[3]?.toLowerCase();
      if(minute>59)return null;
      if(period){if(hour<1||hour>12)return null;hour=(hour%12)+(period==='p'?12:0);}
      else if(hour>23)return null;
      return`${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}`;
    };
    for(const item of Array.isArray(sourceAppointments)?sourceAppointments:[]){
      const sourceId=String(item?.id||'').trim(),time=clock(item?.time),advisorCode=String(item?.advisorCode||'').trim();
      const identity=String(item?.customerNumber||item?.guest||sourceId).trim().normalize('NFKC').toLocaleLowerCase();
      if(!sourceId||!identity||!time){omitted++;continue;}
      const key=`${identity}\u0000${time}`,group=groups.get(key);
      if(group){group.count++;if(group.advisorCode!==advisorCode)group.conflict=true;continue;}
      groups.set(key,{time,advisorCode,count:1,conflict:false});
    }
    const candidates=[];
    for(const group of groups.values()){
      if(group.conflict||!allowed.has(group.advisorCode)){omitted+=group.count;continue;}
      omitted+=group.count-1;candidates.push({time:group.time,advisorCode:group.advisorCode});
    }
    candidates.sort((a,b)=>a.time.localeCompare(b.time));
    if(candidates.length>40)omitted+=candidates.length-40;
    const appointments=candidates.slice(0,40).map(item=>({
      id:String(createLocalId?.()||''),time:item.time,advisorCode:item.advisorCode
    }));
    return{appointments,omitted};
  }
  function validateTomorrowPrepBatch(appointments,advisorCodes){
    if(!Array.isArray(appointments)||appointments.length<1||appointments.length>40)
      throw new Error('Enter 1 to 40 appointments from the issued batch.');
    const allowed=new Set((Array.isArray(advisorCodes)?advisorCodes:[]).map(code=>String(code)));
    const seen=new Set();
    return appointments.map(item=>{
      const id=String(item?.id||''),time=String(item?.time||''),advisorCode=String(item?.advisorCode||'');
      if(!/^appt_[0-9a-f-]{36}$/i.test(id)||seen.has(id))throw new Error('Appointment IDs must be stable and unique.');
      if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw new Error('Enter a valid appointment time.');
      if(!allowed.has(advisorCode))throw new Error('Choose a configured advisor for every appointment.');
      seen.add(id);
      return{id,time,advisorCode};
    });
  }
  function tomorrowPrepDay(events,serviceDate){
    let batch=null,noPack=false;const outcomes={};
    const matching=(Array.isArray(events)?events:[]).filter(event=>event?.type==='daily-task'&&
      event.details?.taskType==='tomorrow-prep'&&event.details?.serviceDate===serviceDate);
    for(const event of matching){
      const detail=event.details||{};
      if(detail.action==='morning-batch-confirmed'&&!batch&&!noPack){
        try{
          const codes=Array.isArray(detail.appointments)?detail.appointments.map(item=>String(item?.advisorCode||'')):[];
          batch=validateTomorrowPrepBatch(detail.appointments,codes);
        }catch(_){batch=null;}
      }else if(detail.action==='eod-outcome-recorded'&&batch&&typeof detail.appointmentId==='string'&&
          batch.some(item=>item.id===detail.appointmentId)&&!outcomes[detail.appointmentId]&&
          ['complete','incomplete'].includes(detail.status)){
        const reasons=Array.isArray(detail.reasons)?[...new Set(detail.reasons.filter(reason=>TOMORROW_PREP_REASONS.has(reason)))]:[];
        if(detail.status==='complete'||reasons.length)outcomes[detail.appointmentId]={status:detail.status,reasons:detail.status==='incomplete'?reasons:[]};
      }else if(detail.action==='no-pack-prepared'&&!batch&&!noPack){
        noPack=true;
      }
    }
    const reviewed=batch?batch.filter(item=>Boolean(outcomes[item.id])).length:0;
    const incomplete=batch?batch.filter(item=>outcomes[item.id]?.status==='incomplete').length:0;
    const outcome=noPack?{status:'no-pack-prepared',reasons:[],miss:true}:
      !batch?{status:'not-reviewed',reasons:[],miss:false}:
      reviewed<batch.length?{status:'not-reviewed',reasons:[],miss:false}:
      incomplete?{status:'incomplete',reasons:[],miss:false}:{status:'complete',reasons:[],miss:false};
    return{serviceDate,batch,outcomes,outcome,reviewed,incomplete};
  }
  function validPrepDate(value){
    if(typeof value!=='string'||!/^20\d\d-\d\d-\d\d$/.test(value))return false;
    const date=new Date(value+'T00:00:00Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
  }
  function emptyPrepPatternStats(){
    return{appointments:0,reviewed:0,unreviewed:0,reasons:Object.fromEntries(TOMORROW_PREP_REASON_ORDER.map(reason=>[reason,{misses:0,missDates:new Set()}]))};
  }
  function advisorPattern(reviewed,reason){
    if(!reviewed)return'unscored';
    if(reviewed<5)return'sample-limited';
    if(!reason.misses)return'none-observed';
    const missedDates=reason.missDates instanceof Set?reason.missDates.size:Number(reason.missDates)||0;
    if(missedDates<2)return'single-date-only';
    return'recurring';
  }
  function teamPattern(reviewed,reason,advisors,reasonKey){
    if(!reviewed)return'unscored';
    if(reviewed<10)return'sample-limited';
    if(!reason.misses)return'none-observed';
    if(reason.missDates.size<2)return'single-date-only';
    const contributors=advisors.filter(advisor=>advisor.reasons[reasonKey].misses>0&&advisor.reviewed>=5);
    if(reason.misses>=3&&contributors.length>=2)return'systemic';
    if(contributors.length===1&&advisorPattern(contributors[0].reviewed,contributors[0].reasons[reasonKey])==='recurring')
      return'repeated-under-one-advisor';
    return'not-systemic';
  }
  function publicPrepReason(reason){return{misses:reason.misses,missDates:reason.missDates.size};}
  function tomorrowPrepPatternSummary(events,endDate,windowDays=30){
    if(!validPrepDate(endDate))throw new Error('A valid service date is required for Power Pack history.');
    if(!Number.isInteger(windowDays)||windowDays<1||windowDays>366)throw new Error('Power Pack history window must be 1 to 366 days.');
    const end=new Date(endDate+'T00:00:00Z'),start=new Date(end.getTime()-(windowDays-1)*86400000),startDate=start.toISOString().slice(0,10);
    const matching=(Array.isArray(events)?events:[]).filter(event=>event?.type==='daily-task'&&
      event.details?.taskType==='tomorrow-prep'&&validPrepDate(event.details?.serviceDate)&&
      event.details.serviceDate>=startDate&&event.details.serviceDate<=endDate);
    const dates=[...new Set(matching.map(event=>event.details.serviceDate))].sort();
    const team=emptyPrepPatternStats(),advisors=new Map();let noPackDates=0,missingBatchDates=0,unattributedReviewed=0,unattributedUnreviewed=0;
    const advisorStats=code=>{
      if(!advisors.has(code))advisors.set(code,{advisorCode:code,...emptyPrepPatternStats()});
      return advisors.get(code);
    };
    for(const serviceDate of dates){
      const day=tomorrowPrepDay(matching,serviceDate);
      if(day.outcome.status==='no-pack-prepared'){noPackDates++;continue;}
      if(!day.batch){if(day.outcome.status==='not-reviewed')missingBatchDates++;continue;}
      for(const appointment of day.batch){
        team.appointments++;
        const code=String(appointment.advisorCode||'').trim(),advisor=code?advisorStats(code):null;
        if(advisor)advisor.appointments++;
        const outcome=day.outcomes[appointment.id];
        if(!outcome){team.unreviewed++;if(advisor)advisor.unreviewed++;else unattributedUnreviewed++;continue;}
        team.reviewed++;if(advisor)advisor.reviewed++;else unattributedReviewed++;
        if(outcome.status!=='incomplete')continue;
        for(const reason of outcome.reasons){
          if(!TOMORROW_PREP_REASONS.has(reason))continue;
          const teamReason=team.reasons[reason];teamReason.misses++;teamReason.missDates.add(serviceDate);
          if(advisor){const advisorReason=advisor.reasons[reason];advisorReason.misses++;advisorReason.missDates.add(serviceDate);}
        }
      }
    }
    const advisorRows=[...advisors.values()].sort((a,b)=>a.advisorCode.localeCompare(b.advisorCode)).map(advisor=>({
      advisorCode:advisor.advisorCode,appointments:advisor.appointments,reviewed:advisor.reviewed,unreviewed:advisor.unreviewed,
      reasons:Object.fromEntries(TOMORROW_PREP_REASON_ORDER.map(reason=>[reason,{...publicPrepReason(advisor.reasons[reason]),
        pattern:advisorPattern(advisor.reviewed,advisor.reasons[reason])}]))
    }));
    const teamReasons=Object.fromEntries(TOMORROW_PREP_REASON_ORDER.map(reason=>[reason,{...publicPrepReason(team.reasons[reason]),
      pattern:teamPattern(team.reviewed,team.reasons[reason],advisorRows,reason)}]));
    return{startDate,endDate,windowDays,datesWithRecords:dates.length,appointments:team.appointments,reviewed:team.reviewed,
      unreviewed:team.unreviewed,noPackDates,missingBatchDates,unattributedReviewed,unattributedUnreviewed,
      team:{appointments:team.appointments,reviewed:team.reviewed,unreviewed:team.unreviewed,reasons:teamReasons},advisors:advisorRows};
  }
  const api=Object.freeze({choose,eligible,preference,deferUntil,roTask,roUrgency,reviewTimeDetails,stuckWork,hasFuturePlan,phase,phaseWeight,compare,lastEvent,coachingTasks,coachingTurn,tomorrowPrepSelectedDate,tomorrowPrepPrefillAppointments,tomorrowPrepDay,tomorrowPrepPatternSummary,validateTomorrowPrepBatch});
  root.MoonDogDailyEngine=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);

/* BEGIN bundled repeat-repair-review service */
(function (global) {
  "use strict";

  const SCHEMA_VERSION = 1;
  const VISIT_COUNTS = Object.freeze(["unknown", "1", "2", "3", "4", "5+"]);
  const TECH_VERIFICATION = Object.freeze(["unknown", "yes", "no", "intermittent"]);
  const TECH_RELATION = Object.freeze(["unknown", "same", "related", "unrelated", "further-diagnosis"]);
  const MANAGER_CLASSIFICATION = Object.freeze([
    "pending", "confirmed-repeat", "related", "unrelated", "unable-to-duplicate",
    "intermittent", "further-diagnosis"
  ]);
  const MANAGER_CAUSES = Object.freeze([
    "unknown", "diagnosis", "workmanship", "part-failure", "parts-process",
    "write-up-communication", "dispatch", "other"
  ]);
  const CASE_STATUSES = Object.freeze(["draft", "awaiting-technician", "awaiting-manager", "awaiting-action", "closed"]);

  function text(value, max = 500) {
    return String(value ?? "").trim().slice(0, max);
  }
  function enumValue(value, allowed, fallback = "unknown") {
    const candidate = text(value, 40);
    return allowed.includes(candidate) ? candidate : fallback;
  }
  function dateKey(value) {
    const candidate = text(value, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return "";
    const parsed = new Date(`${candidate}T12:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate ? candidate : "";
  }
  function storeKey(value) {
    return text(value, 120).toLocaleLowerCase();
  }
  function caseKey(record) {
    return [record.storeCode, record.intake.currentRo, record.intake.concernDiscriminator]
      .map(value => text(value, 160).toLocaleLowerCase()).join("\u0000");
  }
  function validateStage(record) {
    if (record.status === "draft") return;
    const managerReviewed = record.manager.classification !== "pending" || record.manager.cause !== "unknown" ||
      Boolean(record.manager.rootCauseFinding || record.manager.correctiveAction || record.manager.coachingOrProcessFollowUp);
    if (managerReviewed && (!record.manager.reviewer || !record.manager.reviewedAt))
      throw new Error("Record the manager reviewer and review date for this classification.");
    const technicianReviewed = record.technician.verification !== "unknown" || record.technician.relationship !== "unknown" ||
      Boolean(record.technician.findings || record.technician.probableCause || record.technician.repairAction);
    if (technicianReviewed && (!record.technician.reviewer || !record.technician.reviewedAt))
      throw new Error("Record the technician reviewer and review date for these findings.");
    if (record.status !== "closed") return;
    if (["pending", "further-diagnosis"].includes(record.manager.classification))
      throw new Error("Resolve manager classification before closing this case.");
    if (!record.manager.closedAt) throw new Error("Enter the closeout date before closing this case.");
  }
  function safeCollection(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return { schemaVersion: SCHEMA_VERSION, cases: [] };
    const cases = Array.isArray(value.cases) ? value.cases.filter(item =>
      item && typeof item === "object" && CASE_STATUSES.includes(item.status) &&
      item.schemaVersion === SCHEMA_VERSION && item.storeCode && item.caseId &&
      item.intake?.currentRo && item.intake?.concernDiscriminator
    ) : [];
    return { schemaVersion: SCHEMA_VERSION, cases: cases.map(item => ({ ...item })) };
  }
  function draftId() {
    if (typeof global.crypto?.randomUUID === "function") return `rr-${global.crypto.randomUUID()}`;
    return `rr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
  function normalizeDraft(input, storeCode, timestamp, prior = null, openRoRecords = []) {
    const raw = input && typeof input === "object" ? input : {};
    const intake = raw.intake && typeof raw.intake === "object" ? raw.intake : {};
    const technician = raw.technician && typeof raw.technician === "object" ? raw.technician : {};
    const manager = raw.manager && typeof raw.manager === "object" ? raw.manager : {};
    const currentRo = text(intake.currentRo, 80);
    const concernDiscriminator = text(intake.concernDiscriminator, 100);
    if (!currentRo) throw new Error("Enter the current RO before saving this draft.");
    if (!concernDiscriminator) throw new Error("Give this concern a short identifier so separate concerns on one RO stay distinct.");
    if (!storeKey(storeCode)) throw new Error("Complete this store's identity before saving a repeat-repair draft.");

    const linked = raw.link && typeof raw.link === "object" ? raw.link : {};
    const linkedRecord = linked.kind === "open-ro"
      ? openRoRecords.find(record => String(record?.id ?? "") === text(linked.sourceRecordId, 160) &&
        String(record?.ro ?? "").trim() === currentRo)
      : null;
    if (linked.kind === "open-ro" && !linkedRecord)
      throw new Error("Choose an existing RO from this connected Workspace before linking a draft.");
    const priorLinkStatus = ["verified", "unknown", "none"].includes(text(intake.priorLinkStatus, 20))
      ? text(intake.priorLinkStatus, 20) : "unknown";
    const localOnly = {
      customer: text(intake.customer, 160),
      vinOrStock: text(intake.vinOrStock, 80)
    };
    const draft = {
      schemaVersion: SCHEMA_VERSION,
      caseId: prior?.caseId || text(raw.caseId, 160) || draftId(),
      storeCode: text(storeCode, 120),
      status: CASE_STATUSES.includes(text(raw.status, 40)) ? text(raw.status, 40) : "draft",
      createdAt: prior?.createdAt || timestamp,
      updatedAt: timestamp,
      link: {
        kind: linked.kind === "open-ro" ? "open-ro" : "manual",
        sourceRecordId: linked.kind === "open-ro" ? text(linkedRecord.id, 160) : "",
        sourceStoreCode: linked.kind === "open-ro" ? text(storeCode, 120) : ""
      },
      intake: {
        customerLocalOnly: localOnly.customer,
        intakeDate: dateKey(intake.intakeDate),
        vinOrStockLocalOnly: localOnly.vinOrStock,
        currentRo,
        currentLine: text(intake.currentLine, 80),
        concernDiscriminator,
        advisorCode: text(intake.advisorCode, 80),
        currentTechnicianCode: text(intake.currentTechnicianCode, 80),
        previousRo: text(intake.previousRo, 80),
        previousTechnicianCode: text(intake.previousTechnicianCode, 80),
        previousRepairDate: dateKey(intake.previousRepairDate),
        priorLinkStatus,
        visitCount: enumValue(intake.visitCount, VISIT_COUNTS),
        concern: text(intake.concern, 1000),
        previousConcern: text(intake.previousConcern, 1000)
      },
      technician: {
        verification: enumValue(technician.verification, TECH_VERIFICATION),
        findings: text(technician.findings, 1500),
        probableCause: text(technician.probableCause, 1000),
        repairAction: text(technician.repairAction, 1500),
        relationship: enumValue(technician.relationship, TECH_RELATION),
        reviewer: text(technician.reviewer, 120),
        reviewedAt: dateKey(technician.reviewedAt)
      },
      manager: {
        classification: enumValue(manager.classification, MANAGER_CLASSIFICATION, "pending"),
        cause: enumValue(manager.cause, MANAGER_CAUSES),
        rootCauseFinding: text(manager.rootCauseFinding, 1500),
        correctiveAction: text(manager.correctiveAction, 1500),
        coachingOrProcessFollowUp: text(manager.coachingOrProcessFollowUp, 1500),
        reviewedWithRoles: Array.isArray(manager.reviewedWithRoles)
          ? [...new Set(manager.reviewedWithRoles.map(value => text(value, 40).toLowerCase()).filter(value =>
            ["advisor", "technician", "parts", "dispatcher", "manager", "other"].includes(value)))].slice(0, 6)
          : [],
        reviewer: text(manager.reviewer, 120),
        reviewedAt: dateKey(manager.reviewedAt),
        followUpOwner: text(manager.followUpOwner, 120),
        followUpDueDate: dateKey(manager.followUpDueDate),
        closedAt: dateKey(manager.closedAt),
        externalTechnicianFiling: manager.externalTechnicianFiling === true
      }
    };
    return draft;
  }
  function prefillFromOpenRo(state, recordId, { storeCode, intakeDate = "", concernDiscriminator = "" } = {}) {
    if (!storeKey(storeCode)) throw new Error("Complete this store's identity before starting a repeat-repair review.");
    const record = (Array.isArray(state?.records) ? state.records : []).find(item =>
      String(item?.id ?? "") === text(recordId, 160) && String(item?.ro ?? "").trim()
    );
    if (!record) throw new Error("Choose an existing RO from this connected Workspace before starting a linked review.");
    return {
      link: { kind: "open-ro", sourceRecordId: String(record.id) },
      intake: {
        intakeDate: text(intakeDate, 10), currentRo: text(record.ro, 80),
        currentLine: text(record.lineNumber ?? record.line ?? "", 80),
        concernDiscriminator: text(concernDiscriminator, 100),
        advisorCode: text(record.advisorCode, 80),
        customer: text(record.customer ?? record.customerName ?? "", 160),
        vinOrStock: text(record.vinOrStock ?? record.vin ?? "", 80),
        currentTechnicianCode: "", previousRo: "", previousTechnicianCode: "",
        previousRepairDate: "", priorLinkStatus: "unknown", visitCount: "unknown",
        concern: "", previousConcern: ""
      }
    };
  }
  function upsertDraft(collection, input, { storeCode, now = new Date().toISOString(), openRoRecords = [] } = {}) {
    const next = safeCollection(collection);
    const candidate = normalizeDraft(input, storeCode, now, null, openRoRecords);
    const key = caseKey(candidate);
    const requestedId = text(input?.caseId, 160);
    const idIndex = requestedId ? next.cases.findIndex(existing =>
      storeKey(existing.storeCode) === storeKey(candidate.storeCode) && existing.caseId === requestedId
    ) : -1;
    const keyIndex = next.cases.findIndex(existing =>
      storeKey(existing.storeCode) === storeKey(candidate.storeCode) && caseKey(existing) === key
    );
    if (idIndex >= 0 && keyIndex >= 0 && idIndex !== keyIndex)
      throw new Error("This RO and concern identifier already belong to a different saved case.");
    const index = idIndex >= 0 ? idIndex : keyIndex;
    if (index >= 0) {
      const prior = next.cases[index];
      const updated = normalizeDraft(input, storeCode, now, prior, openRoRecords);
      validateStage(updated);
      next.cases[index] = updated;
      return { collection: next, record: next.cases[index], created: false };
    }
    validateStage(candidate);
    next.cases.push(candidate);
    return { collection: next, record: candidate, created: true };
  }
  async function persistCase(input, { state, storeCode, now = new Date().toISOString(), persist, openRoRecords = [] } = {}, forceDraft = false) {
    if (typeof persist !== "function") throw new Error("A connected Workspace save function is required.");
    const priorState = state && typeof state === "object" ? state : {};
    const saveInput = forceDraft ? { ...input, status: "draft" } : input;
    const saved = upsertDraft(priorState.repeatRepairReviews, saveInput, { storeCode, now, openRoRecords });
    const nextState = { ...priorState, repeatRepairReviews: saved.collection };
    await persist(nextState);
    return { ...saved, state: nextState };
  }
  const saveDraft = (input, options = {}) => persistCase(input, options, true);
  const saveCase = (input, options = {}) => persistCase(input, options, false);
  function listDrafts(state, storeCode) {
    const scopedStore = storeKey(storeCode);
    if (!scopedStore) return [];
    return safeCollection(state?.repeatRepairReviews).cases.filter(item => storeKey(item.storeCode) === scopedStore);
  }
  function summary(state, storeCode, today) {
    const cases = listDrafts(state, storeCode);
    const cutoff = days => {
      const date = new Date(`${today}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() - (days - 1));
      return date.toISOString().slice(0, 10);
    };
    const countSince = from => cases.filter(item => item.intake.intakeDate >= from && item.intake.intakeDate <= today).length;
    const managerReviewed = item => item.status !== "draft" && item.manager.classification !== "pending" &&
      Boolean(item.manager.reviewer && item.manager.reviewedAt);
    const confirmed = cases.filter(item => managerReviewed(item) && item.manager.classification === "confirmed-repeat");
    const confirmedRepeatGroups = days => {
      const from = cutoff(days);
      const groups = new Map();
      for (const item of confirmed) {
        const intakeDate = item.intake.intakeDate;
        if (!intakeDate || intakeDate < from || intakeDate > today) continue;
        const priorTechnicianCode = text(item.intake.previousTechnicianCode, 80);
        const technicianKey = priorTechnicianCode || "\u0000unknown";
        const cause = MANAGER_CAUSES.includes(item.manager.cause) ? item.manager.cause : "unknown";
        const key = JSON.stringify([technicianKey, cause]);
        let group = groups.get(key);
        if (!group) {
          group = { priorTechnicianCode, cause, count: 0, caseIds: [] };
          groups.set(key, group);
        }
        group.count += 1;
        group.caseIds.push(item.caseId);
      }
      return [...groups.values()].sort((a, b) =>
        a.priorTechnicianCode.localeCompare(b.priorTechnicianCode) || a.cause.localeCompare(b.cause));
    };
    const causeMix = Object.fromEntries(MANAGER_CAUSES.map(cause => [cause,
      cases.filter(item => (managerReviewed(item) ? item.manager.cause : "unknown") === cause).length
    ]));
    const awaitingReviewOrAction = cases.filter(item => item.status !== "closed").length;
    return {
      totalCases: cases.length,
      awaitingReviewOrAction,
      confirmedRepeatCases: confirmed.length,
      confirmedRepeatByPriorTechnicianAndCause: {
        last30Days: confirmedRepeatGroups(30),
        last90Days: confirmedRepeatGroups(90)
      },
      causeMix,
      caseCounts30Days: countSince(cutoff(30)),
      caseCounts90Days: countSince(cutoff(90)),
      trendBasis: "Case counts by intake date; no rate or closed-job denominator.",
      cases: [...cases].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    };
  }

  global.MoonDogRepeatRepairReview = Object.freeze({
    SCHEMA_VERSION, VISIT_COUNTS, TECH_VERIFICATION, TECH_RELATION,
    MANAGER_CLASSIFICATION, MANAGER_CAUSES, CASE_STATUSES, safeCollection,
    prefillFromOpenRo, upsertDraft, saveDraft, saveCase, listDrafts, summary
  });
})(globalThis);
/* END bundled repeat-repair-review service */
