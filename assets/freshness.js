// Trusted hands-off pipeline proof; no operational behavior change.\n/* Canonical MoonDog business-date, source-freshness, and metric-dependency rules. */
(function (root) {
  "use strict";

  const DEFAULT_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
  const SOURCE_DEFINITIONS = Object.freeze({
    openRo: Object.freeze({ label: "Open RO", cadence: "same-business-day" }),
    sapr: Object.freeze({ label: "SAPR", cadence: "prior-operating-day" }),
    csi: Object.freeze({ label: "CSI", cadence: "cumulative-observation" }),
    nextAppointments: Object.freeze({ label: "Next Appointments", cadence: "prior-operating-day" }),
    vir: Object.freeze({ label: "VIR", cadence: "prior-operating-day" }),
    menu: Object.freeze({ label: "Menu Sales", cadence: "weekly-monday" }),
    appointments: Object.freeze({ label: "Today's Arrivals", cadence: "same-business-day-period" }),
    sor: Object.freeze({ label: "SOR", cadence: "period-bound" }),
    appointmentActivity: Object.freeze({ label: "Appointment Activity", cadence: "period-bound" }),
    efficiency: Object.freeze({ label: "Efficiency", cadence: "period-bound" }),
    mediaAsr: Object.freeze({ label: "Media ASR — Advisor", cadence: "period-bound" }),
    mediaAsrTech: Object.freeze({ label: "Media ASR — Technician", cadence: "period-bound" }),
    openRoSummary: Object.freeze({ label: "Aggregate WIP", cadence: "period-bound" }),
    supervisorWorkbook: Object.freeze({ label: "Supervisor Workbook", cadence: "state-current" })
  });

  function validDateKey(value) {
    if (typeof value !== "string" || !DATE_KEY.test(value)) return false;
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(5, 7));
    const day = Number(value.slice(8, 10));
    // JavaScript Date.UTC remaps 00–99 to 1900–1999; reject that ambiguous
    // range rather than silently changing the stated source/reporting year.
    if (year < 100 || month < 1 || month > 12 || day < 1) return false;
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const lastDay = month === 2 ? (leap ? 29 : 28)
      : (month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31);
    return day <= lastDay;
  }
  function dateKey(value = new Date(), timeZone = DEFAULT_TIME_ZONE) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.valueOf())) return "";
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date).map((part) => [part.type, part.value]));
      return `${parts.year}-${parts.month}-${parts.day}`;
    } catch (_) {
      return dateKey(date, DEFAULT_TIME_ZONE);
    }
  }
  function timeParts(value = new Date(), timeZone = DEFAULT_TIME_ZONE) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.valueOf())) return null;
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(date).map((part) => [part.type, part.value]));
      return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second), weekday: parts.weekday };
    } catch (_) { return timeParts(date, DEFAULT_TIME_ZONE); }
  }
  function civilDate(date) { const [year, month, day] = String(date).split("-").map(Number); return validDateKey(date) ? new Date(Date.UTC(year, month - 1, day, 12)) : null; }
  function fromCivilDate(date) { return Number.isNaN(date?.valueOf()) ? "" : date.toISOString().slice(0, 10); }
  function addDays(date, amount) { const value = civilDate(date); if (!value) return ""; value.setUTCDate(value.getUTCDate() + Number(amount || 0)); return fromCivilDate(value); }
  function dayOfWeek(date) { return civilDate(date)?.getUTCDay(); }
  function isSunday(date) { return dayOfWeek(date) === 0; }
  function previousOperatingDay(date) { let value = addDays(date, -1); while (isSunday(value)) value = addDays(value, -1); return value; }
  function operatingDays(start, end) { const output = []; if (!validDateKey(start) || !validDateKey(end) || end < start) return output; for (let value = start; value <= end; value = addDays(value, 1)) if (!isSunday(value)) output.push(value); return output; }
  function trendMaintenance(input) {
    const {key,today,coverage={}}=input, unavailable=['not-used','temporarily-unavailable'].includes(coverage.state),
      validPoint=date=>validDateKey(date)&&date<=today,
      validTrendPoint=date=>validPoint(date)&&(key!=='sapr'||!isSunday(date)),
      last=validTrendPoint(coverage.lastPoint)?coverage.lastPoint:
        (Array.isArray(coverage.presentDates)?coverage.presentDates:[])
          .filter(validTrendPoint).sort().at(-1)||'',
      // Never turn future, invalid, duplicate or Sunday SAPR gaps into pull instructions.
      missing=[...new Set((Array.isArray(coverage.missingDates)?coverage.missingDates:[])
        .filter(date=>validPoint(date) && (key!=='sapr'||(date<today&&!isSunday(date)))))].sort(),
      required=key==='sapr'||key==='menu',optional=['nextAppointments','vir','mediaAsr','mediaAsrTech','efficiency','sor'].includes(key),
      format=input.formatDate||((date)=>date),operatingFrom=date=>{while(isSunday(date))date=addDays(date,1);return date;},
      result={kind:required?'required':optional?'optional':key==='csi'?'recoverable':'none',cadence:'',last:'',next:'',missing:[],status:'',recovery:'',note:''};
    if(key==='supervisorWorkbook')return{...result,cadence:'On demand',status:'NOT APPLICABLE',lastActivityDate:validPoint(input.lastActivityDate)?input.lastActivityDate:'',note:'Generate when needed.'};
    if(['openRo','appointments','appointmentActivity','openRoSummary'].includes(key))return{...result,cadence:key==='openRo'||key==='appointments'?'Current operational snapshot':'Reference only',status:'NONE REQUIRED',importDate:validPoint(input.currentImportDate)?input.currentImportDate:'',snapshotDate:validPoint(input.sourceSnapshotDate)?input.sourceSnapshotDate:'',lastActivityDate:validPoint(input.lastActivityDate)?input.lastActivityDate:'',note:key==='openRo'||key==='appointments'?'Historical daily trend: Not required.':'No historical trend maintenance required.'};
    if(unavailable)return{...result,status:coverage.state==='not-used'?'NOT USED':'UNAVAILABLE',note:coverage.state==='not-used'?'No report action for this store.':'Trend evidence remains pending until the source is available.'};
    if(key==='menu'){
      const validRelease=date=>validPoint(date)&&dayOfWeek(date)===1,
        latest=validRelease(coverage.lastPoint)?coverage.lastPoint:
          (Array.isArray(coverage.presentReleases)?coverage.presentReleases:[])
            .filter(validRelease).sort().at(-1)||'',
        currentMonday=mondayFor(today),nextRelease=addDays(currentMonday,7),
        gaps=[...new Set((Array.isArray(coverage.missingReleases)?coverage.missingReleases:[])
          .filter(date=>validDateKey(date)&&date<=currentMonday&&dayOfWeek(date)===1))].sort();
      return{...result,cadence:'Weekly — Monday release',last:latest,next:gaps.includes(currentMonday)?currentMonday:nextRelease,missing:gaps,status:gaps.length?'Missing required releases':latest?`Current through ${format(latest)}`:'No verified release yet',recovery:'Each missing release needs its actual retained Menu Sales report; a current release does not rebuild prior weeks.'};
    }
    if(key==='csi'){
      const start=input.cumulativeStart&&input.cumulativeStart<input.monthStart?input.cumulativeStart:input.monthStart,
        scope=input.verifiedScope,next=`${format(start)}–${format(today)}`,
        responses=input.responsesRange?.start&&input.responsesRange?.end?`${format(input.responsesRange.start)}–${format(input.responsesRange.end)}`:'';
      return{...result,cadence:'Cumulative export',last:scope?(scope.start?`${format(scope.start)}–${format(scope.end)}`:format(scope.end)):'',scopeStartVerified:Boolean(scope?.start),responses,next,missing,lastReportObservation:input.lastReportObservation||'',lastImportDate:input.lastImportDate||'',recovery:missing.length?`One verified Dealer Dashboard CSI export covering ${next} can recover missing response history; no daily files needed.`:'Response event dates and report observation dates are distinct; a day without a response is not a missing report.',status:missing.length?'Recoverable':scope?(scope.start?`Verified export scope through ${format(scope.end)}`:`Verified end-only CSI observation ${format(scope.end)}; cumulative start unknown`):'Verified export scope not established'};
    }
    let next=operatingFrom(today);if(last>=next)next=operatingFrom(addDays(last,1));
    result.cadence=key==='sapr'?'Daily — operating days':key==='sor'?'Optional dated financial observation':'Optional daily — operating days';
    result.last=last;result.next=next;result.missing=missing;result.financialMonth=key==='sor'?input.financialMonth||'':'';
    // An expected due date is not a source observation and cannot certify
    // a completed SAPR report when no verified point exists.
    const expected=validPoint(coverage.expectedEnd)?coverage.expectedEnd:'';
    result.status=required?(
      missing.length?'Missing required dates':
      !last?(expected?`No verified report day; expected through ${format(expected)}`:'No verified report day'):
      expected&&last<expected?`Last verified ${format(last)}; expected through ${format(expected)}`:
      `Current through ${format(last)}`
    ):(last?`Current through ${format(last)}`:'No verified trend point');
    result.recovery=key==='sapr'?'Each missing day needs a separate month-to-date SAPR ending on that date; a current cumulative SAPR cannot rebuild prior points.':key==='nextAppointments'?'Each dated report supplies one point. A verified substitute can fill only its matching period; cumulative totals do not rebuild prior daily points.':key==='sor'?'The report month is a financial label, not an observation date. Only a verified source or file observation date in that month supplies a point.':'Each missing date needs an actual dated report; a current report cannot reconstruct past observations.';
    return result;
  }
  function trendMaintenanceSummary(key,plan,format=(value)=>value) {
    const date=value=>value?format(value):'None',missing=plan.missing||[];
    if(plan.status==='NOT USED'||plan.status==='UNAVAILABLE')return `${plan.status} · ${plan.note}`;
    if(plan.kind==='none'){
      if(key==='supervisorWorkbook')return `On demand · Last generated: ${plan.lastActivityDate?date(plan.lastActivityDate):'not recorded'} · Generate when needed`;
      if(key==='appointmentActivity'||key==='openRoSummary')return `Reference data · Last received: ${plan.lastActivityDate?date(plan.lastActivityDate):'not recorded'}`;
      return key==='openRo'||key==='appointments'?`${plan.importDate?`Current verified import: ${date(plan.importDate)}`:'Current verified import: not available'} · Source snapshot date: ${plan.snapshotDate?date(plan.snapshotDate):'not provided'} · Historical daily trend: not required`:plan.note;
    }
    if(plan.kind==='recoverable')return `${plan.status} · Responses present: ${plan.responses||'not established'} · Last verified report observation: ${date(plan.lastReportObservation)} · Last imported: ${date(plan.lastImportDate)} · ${plan.last&&plan.scopeStartVerified===false?'Verified end-only observation':'Verified export scope'}: ${plan.last||'not established'}${missing.length?` · Next useful export: ${plan.next} cumulative`:''}`;
    if(plan.kind==='required'){
      if(key==='sapr')return missing.length?`Missing required ${missing.length===1?'date':'dates'}: ${missing.map(date).join(', ')}`:plan.status;
      return `${plan.status} · Next required release: ${date(plan.next)}${missing.length?` · Missing required releases: ${missing.map(date).join(', ')}`:''}`;
    }
    if(key==='sor'){
      const month=lastDayOfMonth(plan.financialMonth||'')?new Date(`${plan.financialMonth}-01T12:00:00Z`).toLocaleDateString(undefined,{timeZone:'UTC',month:'long'}):'not established';
      return `Current observation: ${date(plan.last)} · Financial month: ${month} · Next optional observation: ${date(plan.next)}`;
    }
    return `${plan.status} · Next optional: ${date(plan.next)}`;
  }
  function csiTrendEvidence({imports=[],surveys={},today}={}) {
    // Local refreshDate/importedAt records import activity, not a report-supplied
    // observation. A verified export scope is separate coverage evidence.
    // Never manufacture report observation dates from a recent local import.
    const saved=imports.filter(item=>item && typeof item==="object"),
      validReportDate=date=>validDateKey(date)&&(!today||date<=today),
      declaredStart=item=>item.scopeStart!==undefined&&item.scopeStart!==null&&item.scopeStart!=='',
      // Reject contradictory claims together, as source freshness does. Import
      // activity is separate and a legacy end-only scope still proves one day.
      eligible=saved.filter(item=>
        (item.reportObservationVerified!==true||validReportDate(item.reportObservationDate))&&
        (item.scopeVerified!==true||(validReportDate(item.scopeEnd)&&
          (!declaredStart(item)||(validDateKey(item.scopeStart)&&item.scopeStart<=item.scopeEnd))))),
      verifiedImportDate=item=>{
        if(item.refreshDate)return validDateKey(item.refreshDate)?item.refreshDate:"";
        const stamp=item.importedAt;
        // Date.parse may normalize an impossible ISO civil day; do not turn
        // corrupted local import metadata into a real observed import day.
        return typeof stamp==="string"&&validDateKey(stamp.slice(0,10))?dateKey(stamp):"";
      },
      importDates=[...new Set(saved.map(verifiedImportDate).filter(date=>validDateKey(date)&&(!today||date<=today)))].sort(),
      reportDates=[...new Set(eligible.filter(item=>item.reportObservationVerified===true).map(item=>item.reportObservationDate))].sort();
    // Persisted survey maps can contain malformed rows after an interrupted or
    // partial read. Ignore only those rows; never lose valid dated responses.
    const surveyRows=surveys&&typeof surveys==="object"
      ? Object.values(surveys).filter(item=>item&&typeof item==="object"&&!Array.isArray(item))
      : [];
    const responseDates=[...new Set(surveyRows.map(item=>item.surveyDate).filter(date=>validDateKey(date)&&(!today||date<=today)))].sort();
    const advisorResponseDates=[...new Set(surveyRows.filter(item=>item.advisorCode).map(item=>item.surveyDate).filter(date=>validDateKey(date)&&(!today||date<=today)))].sort();
    const unmappedAdvisorResponses=surveyRows.filter(item=>validDateKey(item.surveyDate)&&(!today||item.surveyDate<=today)&&!item.advisorCode).length;
    const scopes=eligible.filter(item=>item.scopeVerified===true)
      .sort((a,b)=>a.scopeEnd.localeCompare(b.scopeEnd));
    return {reportDates,importDates,responseDates,advisorResponseDates,unmappedAdvisorResponses,lastReportObservation:reportDates.at(-1)||'',lastImportDate:importDates.at(-1)||'',lastResponseEvent:responseDates.at(-1)||'',verifiedScope:scopes.at(-1)||null,missingDates:[]};
  }
  function trendMaintenanceAction(row,format=(value)=>value) {
    const {key,trend={},need={}}=row,missing=trend.missing||[],date=value=>value?format(value):'not established';
    if(['REFERENCE','ON DEMAND'].includes(need.state)||['NOT USED','UNAVAILABLE'].includes(trend.status))return null;
    if(key==='sapr'){
      if(missing.length)return {label:'SAPR',summary:`Missing report${missing.length===1?'':'s'}: ${missing.map(date).join(', ')}`,instruction:missing.map(value=>`Import SAPR ending ${date(value)}`).join('; ')};
      if(need.state!=='NEED NOW'&&need.state!=='NEED SOON')return null;
      return {label:'SAPR',summary:'Need current report',instruction:need.actions?.[0]||''};
    }
    if(key==='menu'){
      if(missing.length)return {label:'Menu Sales',summary:`Missing release${missing.length===1?'':'s'}: ${missing.map(date).join(', ')}`,instruction:'Import the actual missing Monday release report.'};
      if(need.state!=='NEED NOW'&&need.state!=='NEED SOON')return null;
      return {label:'Menu Sales',summary:'Need current Monday release',instruction:need.actions?.[0]||''};
    }
    if(key==='csi'){
      if(need.state!=='NEED NOW'&&need.state!=='NEED SOON')return null;
      return {label:'CSI — Store / Responses',summary:`Need current report · Last verified report: ${date(trend.lastReportObservation)}`,instruction:need.actions?.[0]||''};
    }
    if(need.state!=='NEED NOW'&&need.state!=='NEED SOON')return null;
    if(trend.kind==='optional')return {label:row.source||need.label||key,summary:need.reason||'A newer verified observation is needed for the active trend.',instruction:need.actions?.[0]||''};
    if(key==='openRo'||key==='appointments')return {label:row.source||need.label||key,summary:need.reason||'Current operational evidence is needed.',instruction:need.actions?.[0]||''};
    return null;
  }
  function trendMaintenanceActions(rows,format=(value)=>value) { return rows.map(row=>trendMaintenanceAction(row,format)).filter(Boolean); }
  function mondayFor(date) { const weekday = dayOfWeek(date); return weekday === undefined ? "" : addDays(date, -((weekday + 6) % 7)); }
  function lastDayOfMonth(month) { const match = String(month || "").match(/^(\d{4})-(\d{2})$/); if (!match || !validDateKey(`${match[1]}-${match[2]}-01`)) return ""; return new Date(Date.UTC(Number(match[1]), Number(match[2]), 0, 12)).toISOString().slice(0, 10); }
  function previousMonth(date) { const match = String(date || "").match(/^(\d{4})-(\d{2})/); if (!match || !validDateKey(`${match[1]}-${match[2]}-01`)) return ""; return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 2, 1, 12)).toISOString().slice(0, 7); }
  function finalOperatingDay(month) { let value = lastDayOfMonth(month); while (isSunday(value)) value = addDays(value, -1); return value; }
  function adjacentWindows(end, length = 7) { const currentStart = addDays(end, -(length - 1)), priorEnd = addDays(currentStart, -1), priorStart = addDays(priorEnd, -(length - 1)); return { current: { start: currentStart, end }, previous: { start: priorStart, end: priorEnd } }; }

  function result(input, status, details = {}) {
    const definition = Object.hasOwn(SOURCE_DEFINITIONS, input.key) ? SOURCE_DEFINITIONS[input.key] : { label: input.key, cadence: input.cadence || "period-bound" };
    const loaded = Boolean(input.exists);
    const safeForCurrent = status === "current";
    const safeForPurpose = safeForCurrent || status === "historical-valid";
    return Object.freeze({ key: input.key, label: definition.label, cadence: input.cadence || definition.cadence, loaded, status, safeForCurrent, safeForPurpose, sourceTimestamp: input.sourceTimestamp || "", periodStart: input.periodStart || "", periodEnd: input.periodEnd || "", expectedPeriod: details.expectedPeriod || "", reason: details.reason || "", requiredAction: details.requiredAction || "", ...details });
  }
  function evaluateSource(input) {
    if (typeof input.key !== "string" || !Object.hasOwn(SOURCE_DEFINITIONS, input.key)) {
      return result(input, "unsupported", {
        reason: "The source family is not in the validated source registry.",
        requiredAction: "Review and register the source family before using its evidence."
      });
    }
    const definition = SOURCE_DEFINITIONS[input.key], cadence = input.cadence || definition.cadence, today = input.today || dateKey(input.at, input.timeZone || DEFAULT_TIME_ZONE), expectation = input.expectation || "recommended";
    if (expectation === "not-used") return result(input, "not-used", { reason: "This source is configured as not used." });
    if (expectation === "temporarily-unavailable" && !input.exists) return result(input, "temporarily-unavailable", { reason: "This source is configured as temporarily unavailable." });
    if (!input.exists) return result(input, "missing", { reason: "No validated source is loaded.", requiredAction: `Load ${definition.label}.` });
    if (input.invalid) return result(input, "invalid", { reason: input.invalid, requiredAction: input.requiredAction || `Load a corrected ${definition.label} source.` });
    const hasPeriodValue = value => value !== undefined && value !== null && value !== "";
    const invalidPeriodBounds = [input.periodStart, input.periodEnd]
      .some(value => hasPeriodValue(value) && !validDateKey(value));
    const reversedPeriodBounds = hasPeriodValue(input.periodStart) && hasPeriodValue(input.periodEnd) &&
      !invalidPeriodBounds && input.periodStart > input.periodEnd;
    if (invalidPeriodBounds || reversedPeriodBounds) return result(input, "invalid", {
      reason: "The report coverage period is invalid or internally inconsistent.",
      requiredAction: input.requiredAction || `Review ${definition.label} report coverage before using its values.`
    });
    // A verified cumulative CSI scope cannot have an impossible or reversed
    // explicit range. Do not grant current-source confidence from its end date
    // when the accompanying start date contradicts that evidence.
    const verifiedScopeEnd = input.scopeEnd || input.periodEnd;
    const invalidVerifiedScope = input.scopeVerified === true && (
      !validDateKey(verifiedScopeEnd) ||
      (hasPeriodValue(input.scopeStart) && !validDateKey(input.scopeStart)) ||
      (hasPeriodValue(input.scopeEnd) && !validDateKey(input.scopeEnd)) ||
      (hasPeriodValue(input.scopeStart) && validDateKey(verifiedScopeEnd) &&
        input.scopeStart > verifiedScopeEnd)
    );
    if (invalidVerifiedScope) return result(input, "invalid", {
      reason: "The verified CSI report scope is invalid or reversed.",
      requiredAction: "Review the CSI export's verified coverage dates before using its values."
    });
    if (input.purpose === "historical") {
      const targetStart = input.targetStart || input.targetEnd, targetEnd = input.targetEnd || input.targetStart;
      const sourceStartMissing = input.periodStart === undefined || input.periodStart === null || input.periodStart === "";
      const sourceStartValid = sourceStartMissing || validDateKey(input.periodStart);
      // History cannot certify a future target even if a retained report
      // falsely declares future source coverage. Keep the source untouched.
      const periodValid = validDateKey(today) && validDateKey(targetStart) && validDateKey(targetEnd) &&
        targetStart <= targetEnd && targetEnd <= today &&
        validDateKey(input.periodEnd) && input.periodEnd >= targetEnd &&
        // SAPR reports cannot certify past coverage with a future reported end.
        // Forward-looking report families retain their own period semantics.
        // Historical Menu Sales is a completed Monday-release snapshot, not
        // forward-looking appointment coverage. Never certify a future release
        // or future-ended Menu period as already verified history.
        (!["sapr","csi","vir","menu"].includes(input.key) || input.periodEnd <= today) &&
        (input.key !== "menu" || !hasPeriodValue(input.releaseWeek) ||
          (validDateKey(input.releaseWeek) && dayOfWeek(input.releaseWeek) === 1 &&
            input.releaseWeek <= today)) &&
        sourceStartValid && (sourceStartMissing
          // An undated start cannot prove historical coverage before its only
          // verified observation day. Preserve legacy end-day lookup only.
          ? (targetStart === input.periodEnd && targetEnd === input.periodEnd)
          : input.periodStart <= targetStart);
      return periodValid ? result(input, "historical-valid", { expectedPeriod: [targetStart, targetEnd].filter(Boolean).join(" through "), reason: "The source covers its requested historical period." }) : result(input, "stale", { expectedPeriod: [targetStart, targetEnd].filter(Boolean).join(" through "), reason: "The loaded source does not cover the requested historical period.", requiredAction: `Load ${definition.label} covering the requested historical period.` });
    }
    let current = false, expectedPeriod = "", reason = "", requiredAction = "";
    if (cadence === "same-business-day") {
      const sourceDate = input.sourceDate || (input.sourceTimestamp ? dateKey(input.sourceTimestamp, input.timeZone || DEFAULT_TIME_ZONE) : "");
      expectedPeriod = today; current = sourceDate === today;
      reason = current ? "Imported during the current store business date." : `Last source date is ${sourceDate || "unknown"}; expected ${today}.`;
    } else if (cadence === "cumulative-observation") {
      // CSI can legitimately contain no new surveys. Freshness is about a validated
      // report observation or verified report scope, never its response count.
      const expected = previousOperatingDay(today);
      const scopeVerified = input.scopeVerified === true;
      const observed = input.observationVerified === true
        ? (input.sourceDate || (input.sourceTimestamp ? dateKey(input.sourceTimestamp, input.timeZone || DEFAULT_TIME_ZONE) : ""))
        : "";
      const covered = scopeVerified ? (input.scopeEnd || input.periodEnd || "") : "";
      expectedPeriod = expected;
      // A verified cumulative scope is authoritative. Re-importing an old report today
      // must never make that old scope current. Without verified scope, only a report-
      // supplied/validated observation date may establish currentness.
      current = scopeVerified
        ? (validDateKey(covered) && covered >= expected && covered <= today)
        : (validDateKey(observed) && observed >= expected && observed <= today);
      reason = current
        ? "A recent validated CSI report is available; zero new responses is valid."
        : `Last verified CSI observation ${observed || "unknown"}; expected a report observed since ${expected}. Survey event dates do not determine freshness.`;
    } else if (cadence === "same-business-day-period") {
      expectedPeriod = today; current = input.periodStart === today || input.periodEnd === today;
      reason = current ? "The source represents the current store business date." : `Loaded period does not represent ${today}.`;
    } else if (cadence === "prior-operating-day") {
      const expected = previousOperatingDay(today);
      expectedPeriod = expected;
      // A recent end date does not prove that a daily/cumulative report
      // actually covers the required completed operating day.
      const start = input.periodStart;
      const startKnown = start !== undefined && start !== null && start !== "";
      // SAPR and Next Appointments need actual prior-operating-day coverage.
      // VIR is a point-in-time trend and may legitimately be observed today.
      // Keep that existing VIR freshness contract while preventing end-only
      // production reports from manufacturing an unstated prior-day interval.
      const requiresPriorDayCoverage = input.key === "sapr" || input.key === "nextAppointments";
      const coversExpected = startKnown
        ? validDateKey(start) && start <= expected && input.periodEnd >= expected
        : requiresPriorDayCoverage ? input.periodEnd === expected : input.periodEnd >= expected;
      current = validDateKey(expected) && validDateKey(input.periodEnd) &&
        input.periodEnd <= today && coversExpected;
      reason = current
        ? startKnown || !requiresPriorDayCoverage
          ? `Reporting period covers the prior completed operating day (${expected}).`
          : `The report observation is dated for the prior completed operating day (${expected}).`
        : startKnown && (!validDateKey(start) || start > expected)
          ? `Report starts ${String(start)} and does not establish coverage of ${expected}.`
          : requiresPriorDayCoverage && !startKnown && validDateKey(input.periodEnd) && input.periodEnd > expected
            ? `Report has no verified start date; the observation on ${input.periodEnd} cannot establish coverage of ${expected}.`
            : `Report ends ${input.periodEnd || "on an unknown date"}; expected coverage through ${expected}.`;
    } else if (cadence === "weekly-monday") {
      const expected = mondayFor(today), represented = input.releaseWeek || input.periodEnd; expectedPeriod = expected; current = validDateKey(represented) && represented === expected;
      reason = current ? `Current Monday release (${expected}) is loaded.` : `Loaded release is ${represented || "unknown"}; expected Monday ${expected}.`;
    } else if (cadence === "state-current") {
      expectedPeriod = today; current = input.stale !== true;
      reason = current ? "The durable artifact matches current state." : "The durable artifact predates current state changes.";
    } else {
      // A loaded reference report with no validated period is not historical evidence.
      // Import time is provenance, never a substitute for report coverage.
      if (cadence === "period-bound" && !validDateKey(input.periodEnd))
        return result(input, "invalid", {
          // A start date alone has no verified end or observation date. End-only
          // evidence remains valid for one observation day, not an interval.
          reason: validDateKey(input.periodStart)
            ? "The loaded reference report has a start date but no verified end or observation date."
            : "The loaded source has no verified reporting period.",
          requiredAction: `Review ${definition.label} and load a report with validated coverage.`
        });
      return result(input, "historical-valid", { expectedPeriod: input.periodStart && input.periodEnd ? `${input.periodStart} through ${input.periodEnd}` : input.periodEnd || input.periodStart || "source-defined period", reason: "No current-day cadence is established; this source is valid only for its stated reporting period." });
    }
    if (!current) requiredAction = input.requiredAction || `Load ${definition.label} for ${expectedPeriod}.`;
    return result(input, current ? "current" : "stale", { expectedPeriod, reason, requiredAction });
  }
  // Report completeness is evidence, not an automatic obligation to pull files.
  const REPORT_PURPOSES = Object.freeze({
    openRo: 'CURRENT OPERATIONAL', appointments: 'CURRENT OPERATIONAL',
    sapr: 'REQUIRED TREND', csi: 'CUMULATIVE / RECOVERABLE', menu: 'WEEKLY',
    nextAppointments: 'OPTIONAL TREND', vir: 'OPTIONAL TREND',
    mediaAsr: 'OPTIONAL TREND', mediaAsrTech: 'OPTIONAL TREND',
    efficiency: 'OPTIONAL TREND', sor: 'OPTIONAL TREND / FINANCIAL REFERENCE',
    appointmentActivity: 'REFERENCE / ARCHIVAL', openRoSummary: 'REFERENCE / ARCHIVAL',
    supervisorWorkbook: 'GENERATED ON DEMAND'
  });
  function evaluateReportNeed(input) {
    const {key, evidence = {}} = input, today = input.today || dateKey(),
      purpose = REPORT_PURPOSES[key], label = SOURCE_DEFINITIONS[key]?.label || key;
    const finish = (state, reason, actions = []) => Object.freeze({key, label, purpose,
      state, reason, actions: Object.freeze(actions), actionable: state === 'NEED NOW'});
    if (purpose === 'GENERATED ON DEMAND') return finish('ON DEMAND', 'Generate from current Open RO only when requested.');
    if (purpose === 'REFERENCE / ARCHIVAL') return finish('REFERENCE', 'Retain if supplied. No recurring report or historical backfill required.');
    if (input.expectation === 'not-used' || evidence.status === 'not-used') return finish('OPTIONAL', 'Not used at this store. No action needed.');
    if (input.expectation === 'temporarily-unavailable' || evidence.status === 'temporarily-unavailable') return finish('OPTIONAL', 'Temporarily unavailable. Evidence remains unknown; no pull request until available.');
    const trustedDate = value => validDateKey(value) && fromCivilDate(civilDate(value)) === value;
    const optional = purpose?.startsWith('OPTIONAL'), prior = previousOperatingDay(today),
      observation = input.observationDate || '',
      datedCurrent = trustedDate(observation) && observation >= prior && observation <= today,
      // Only the independently verified Open RO workload can fill a missing
      // or stale Open RO report; no other report family borrows that authority.
      // Explicit integrity contradictions and unverified states always veto.
      // Do not accept unrecognized, blank, or pending source authority merely
      // because an independent current workload exists. Explicit not-used and
      // unavailable policies are handled above; only canonical usable or
      // genuinely missing/stale records may enter the currentness decision.
      recognizedSourceState = ['current', 'historical-valid', 'missing', 'stale'].includes(evidence.status),
      // A safeForCurrent flag cannot override its contradictory status or
      // absent loaded-source authority. Only canonical loaded/current evidence
      // or a validated recent historical observation is usable here.
      authoritativeCurrent = evidence.status === 'current' && evidence.loaded === true &&
        evidence.safeForCurrent === true && evidence.safeForPurpose === true,
      authoritativeHistorical = evidence.status === 'historical-valid' && evidence.loaded === true &&
        evidence.safeForPurpose === true && evidence.safeForCurrent === false && datedCurrent,
      authoritative = authoritativeCurrent || authoritativeHistorical,
      // Only coherent missing/stale source records may use independent
      // verified workload; contradictory loaded/safe flags are integrity holds.
      openRoMissing = evidence.status === 'missing' && evidence.loaded === false &&
        evidence.safeForCurrent !== true && evidence.safeForPurpose !== true,
      openRoStale = evidence.status === 'stale' && evidence.loaded === true &&
        evidence.safeForCurrent !== true && evidence.safeForPurpose !== true,
      independentOpenRo = key === 'openRo' && input.currentSnapshot === true &&
        (authoritative || openRoMissing || openRoStale),
      current = recognizedSourceState && (independentOpenRo || (!input.legacyUnsafe && authoritative)),
      missing = (input.missingDates || []).filter(date => trustedDate(date) && date.slice(0,7) === today.slice(0,7) && date < today && !isSunday(date)),
      active = Boolean(input.activeFeature), soon = Boolean(input.soonFeature);
    if (optional && !active && !soon) return finish(current ? 'CURRENT' : 'OPTIONAL', current ? 'Current trend is usable; additional dated observations are optional.' : 'Optional trend depth. No historical backfill required.');
    if (key === 'appointments' && !input.arrivalPlanning) return finish(current ? 'CURRENT' : 'OPTIONAL', 'Today’s arrival planning does not currently require a report. Historical arrivals are not requested.');
    if (isSunday(today)) return finish(current ? 'CURRENT' : 'OPTIONAL', 'Sunday: no report pull required. Retained evidence and unknowns remain unchanged.');
    let action = evidence.requiredAction || `Import one current valid ${label} report.`;
    if (key === 'csi') action = 'Import the latest available validated Dealer Dashboard CSI Store / Responses report (zero responses is valid).';
    if (key === 'openRo') action = `Pull a fresh Open RO report for ${today}.`;
    if (key === 'appointments') action = `Load today's appointments or pre-RO packet for ${today}.`;
    if (key === 'nextAppointments') action = 'Import one current valid Next Appointments report or the approved service-only substitute; either satisfies the same NSA authority.';
    if (!current) {
      const reason = optional ? `${input.legacyUnsafe ? 'Legacy percentage evidence needs verification. ' : ''}${input.activeFeature || input.soonFeature} needs a current verified ${label} report.` : key === 'menu' ? `The Monday release ${mondayFor(today)} is due.` : `Current ${label} evidence is missing, invalid or stale for its operational purpose.`;
      return finish(optional && soon && !active ? 'NEED SOON' : 'NEED NOW', reason, [action]);
    }
    if (key === 'sapr' && missing.length) return finish('NEED SOON', 'Current SAPR is usable; missing completed operating-day snapshots limit the required month trend.', missing.map(date => `Run SAPR ${today.slice(0,7)}-01 through ${date}.`));
    // CSI has no required daily response events. Empty survey days are not gaps.
    return finish('CURRENT', key === 'menu' ? 'Weekly report current. Historical release gaps are evidence details, not daily tasks.' : 'Evidence is sufficient for the current purpose.');
  }
  function evaluateMetric(dependencies = []) {
    // A claimed safe flag never overrides a contradictory source status or
    // absent loaded evidence. Canonical evidence is current or historical-valid.
    const reliable = item => item?.loaded === true && item.safeForPurpose === true &&
      ((item.status === "current" && item.safeForCurrent === true) ||
       (item.status === "historical-valid" && item.safeForCurrent === false));
    const blocking = dependencies.filter(item => !reliable(item) &&
      !(item?.safeForPurpose !== true && ["not-used", "temporarily-unavailable"].includes(item?.status)));
    // Optional dependencies may be excluded alongside a valid source, but an
    // entirely unavailable input set is never proof of a current metric.
    if (dependencies.length && !blocking.length && !dependencies.some(reliable)) {
      blocking.push(...dependencies);
    }
    // No declared dependencies is missing authority, not a verified KPI.
    const verified = dependencies.length > 0 && blocking.length === 0;
    const status = verified ? "verified" : (blocking[0]?.status || (dependencies.length ? "unverified" : "missing"));
    return Object.freeze({ verified, status, blocking, dependencies });
  }

  root.MoonDogFreshness = Object.freeze({ DEFAULT_TIME_ZONE, SOURCE_DEFINITIONS, REPORT_PURPOSES, evaluateReportNeed, trendMaintenance, trendMaintenanceSummary, trendMaintenanceAction, trendMaintenanceActions, csiTrendEvidence, validDateKey, dateKey, timeParts, addDays, dayOfWeek, isSunday, previousOperatingDay, operatingDays, mondayFor, lastDayOfMonth, previousMonth, finalOperatingDay, adjacentWindows, evaluateSource, evaluateMetric });
  if (typeof module !== "undefined") module.exports = root.MoonDogFreshness;
})(globalThis);
// BEGIN GENERATED REFRESH INTELLIGENCE (see src/refresh-intelligence.js)
/* Offline, source-aware refresh planning. Never substitutes unverified values. */
(function (root) {
  "use strict";

  const catalog = Object.freeze({
    "performance": { label:"SAPR", location:"DealerCentral → SAPR", facts:["gross","ELR","RO counts","advisor production","working days"] },
    "open-ro": { label:"Open RO", location:"CDK → current Open RO report", facts:["open ROs","advisor workload","repair status"] },
    "csi": { label:"CSI", location:"Dealer Dashboard → CSI Store / Responses", facts:["Dealer NPS","customer responses"] },
    "vir": { label:"VIR", location:"VIR Use Utilization report", facts:["VIR utilization"] },
    "menu-sales": { label:"Menu Sales", location:"Menu Sales workbook", facts:["menu presentation","menu penetration"] },
    "appointments": { label:"Appointments", location:"Appointment / pre-RO report", facts:["today's arrivals"] },
    "next-appointments": { label:"Next Appointments", location:"Next Appointments report or approved substitute", facts:["upcoming appointments"] },
    "media-asr": { label:"Media ASR", location:"Media ASR advisor export", facts:["advisor media activity"] },
    "media-asr-tech": { label:"Technician Media ASR", location:"Media ASR technician export", facts:["technician media activity"] },
    "efficiency": { label:"Efficiency", location:"Efficiency tracking report", facts:["technician efficiency"] },
    "sor": { label:"SOR", location:"SOR report", facts:["financial reference"] }
  });
  const empty = () => ({ schemaVersion:1, sources:{} });
  const dateValid = s => /^20\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(String(s||"")) &&
    !Number.isNaN(Date.parse(s+"T12:00:00Z")) && new Date(s+"T12:00:00Z").toISOString().slice(0,10)===s;
  const day = s => typeof s==="string" ? s.slice(0,10) : "";
  // Only an exact report day or a complete ISO timestamp can certify a report
  // observation. Truncating arbitrary text to 10 characters made malformed
  // source dates appear valid and silently cleared user snoozes.
  const sourceDay = value => {
    if(typeof value!=="string") return "";
    if(dateValid(value)) return value;
    const iso=/^20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
    if(!iso.test(value) || !Number.isFinite(Date.parse(value))) return "";
    const date=value.slice(0,10);
    return dateValid(date)?date:"";
  };
  const finite = n => typeof n==="number" && Number.isFinite(n) && n>=0;
  const timeStamp = v => { const n=Date.parse(v||"");return Number.isFinite(n)?n:0; };
  const timeHour = v => new Date(v).getHours();
  // Recovered legacy source history can be out of delivery order and contain
  // malformed entries. Preserve the latest *dated* evidence without treating
  // invalid records as observations or mutating the stored original arrays.
  const recentEvents = values => Array.isArray(values)
    ? values.filter(item=>item&&typeof item==="object"&&!Array.isArray(item))
        .sort((a,b)=>timeStamp(a?.at)-timeStamp(b?.at)).slice(-24)
    : [];
  function sourceRecord(history,source) {
    const item=history?.sources?.[source]||{};
    return { observations:recentEvents(item.observations),
      deferrals:recentEvents(item.deferrals),
      notNowUntil:typeof item.notNowUntil==="string"?item.notNowUntil:"",
      // Retain the last verified request across imports and deferrals.
      ...(typeof item.lastRequested==="string" && Number.isFinite(Date.parse(item.lastRequested))
        ? {lastRequested:item.lastRequested} : {}) };
  }
  function learn(history,source,kind,options={}) {
    if(!catalog[source]) return history||empty();
    if(!["imported","not-now","requested"].includes(kind)) return history||empty();
    const at=options.at||new Date().toISOString(), timestamp=timeStamp(at);
    if(!timestamp) return history||empty();
    const original=history&&typeof history==="object"?history:empty();
    const sources={...(original.sources||{})},entry=sourceRecord(original,source);
    if(kind==="imported") {
      const reported=options.periodEnd||options.observedDate||"";
      const date=reported?sourceDay(reported):day(at);
      // An explicitly supplied invalid report date is not an import observation.
      // Do not replace it with today's upload date or clear a pending snooze.
      if(!dateValid(date))return history||empty();
      const observation={at,day:date,hour:Number.isInteger(options.hour)?options.hour:timeHour(at)};
      // A late asynchronous import cannot replace a newer observation or
      // clear a reminder the user snoozed after the older import started.
      const existing=entry.observations.findIndex(item=>item.day===observation.day);
      if(existing<0 || timeStamp(entry.observations[existing].at)<=timestamp) {
        if(existing>=0) entry.observations.splice(existing,1);
        entry.observations.push(observation);
        entry.observations.sort((a,b)=>timeStamp(a.at)-timeStamp(b.at)||String(a.day).localeCompare(String(b.day)));
        entry.observations=entry.observations.slice(-24);
      }
      const latestDeferral=entry.deferrals.reduce((latest,item)=>Math.max(latest,timeStamp(item?.at)),0);
      if(timestamp>=latestDeferral) entry.notNowUntil="";
    }
    if(kind==="not-now") {
      entry.deferrals.push({at,hour:Number.isInteger(options.hour)?options.hour:timeHour(at)});
      // Keep the newest event times, not the last asynchronously delivered ones.
      entry.deferrals.sort((a,b)=>timeStamp(a?.at)-timeStamp(b?.at));
      entry.deferrals=entry.deferrals.slice(-24);
      // Late asynchronous deferrals must never reduce a newer user snooze.
      // Count only observations at or before this event, not future events.
      const prior=entry.deferrals.filter(item=>{
        const age=timestamp-timeStamp(item.at);
        return age>=0&&age<7*86400000;
      }).length;
      const minutes=Math.min(180,prior>=3?120:prior===2?60:30);
      entry.notNowUntil=new Date(Math.max(timeStamp(entry.notNowUntil),
        timestamp+minutes*60000)).toISOString();
    }
    // A delayed request event must not roll back a newer manager request.
    if(kind==="requested" && timestamp>=timeStamp(entry.lastRequested)) entry.lastRequested=at;
    sources[source]=entry;
    return {schemaVersion:1,sources};
  }
  function typicalHour(record) {
    // Recovered history without valid event and report dates is not verified
    // evidence for learning a report arrival schedule.
    const verified=Array.isArray(record?.observations)
      ? record.observations.filter(item=>item&&dateValid(item.day)&&
          typeof item.at==="string"&&item.at.includes("T")&&Boolean(sourceDay(item.at)))
      : [];
    const samples=verified.slice(-12).map(item=>item.hour).filter(hour=>Number.isInteger(hour)&&hour>=0&&hour<=23).sort((a,b)=>a-b);
    return samples.length>=4?samples[Math.floor(samples.length/2)]:null;
  }
  // Report reminder schedules are learned in dealership-local hours. A remote
  // browser's clock or UTC date must never decide whether a report is due.
  function planClock(at,timeZone) {
    const value=new Date(at);
    if(!Number.isFinite(value.valueOf()))return null;
    if(!timeZone)return {date:day(at),hour:value.getHours()};
    try{
      const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{
        timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"
      }).formatToParts(value).map(part=>[part.type,part.value]));
      const date=`${parts.year}-${parts.month}-${parts.day}`,hour=Number(parts.hour);
      return dateValid(date)&&Number.isInteger(hour)&&hour>=0&&hour<=23?{date,hour}:null;
    }catch(_){return null;} // Untrusted zone: never suppress a real request.
  }
  function plan(requests,history,{at=new Date().toISOString(),today="",limit=4,timeZone=""}={}) {
    const current=timeStamp(at)||Date.now(),seen=new Set(),result=[],clock=planClock(at,timeZone);
    const sourceRequests=Array.isArray(requests)?requests:[];
    for(const request of [...sourceRequests].sort((a,b)=>(a?.rank??7)-(b?.rank??7))) {
      const source=String(request?.source||""),def=catalog[source];
      if(!def||seen.has(source)) continue;
      seen.add(source);
      const entry=sourceRecord(history,source),snoozeUntil=timeStamp(entry.notNowUntil);
      const safetyCritical=source==="open-ro";
      if(!safetyCritical&&snoozeUntil>current) continue;
      const median=typicalHour(entry);
      if(!safetyCritical&&median!==null && dateValid(today) && clock &&
          clock.date===today && clock.hour<Math.max(7,median-1) &&
          (request.rank??7)>4) continue;
      result.push({
        source,label:def.label,location:def.location,facts:[...def.facts],
        range:request.period||request.expectedPeriod||"",
        instruction:String(request.description||"").trim(),
        rank:request.rank??7,
        learnedHour:median
      });
      if(result.length>=Math.max(1,Math.min(8,limit))) break;
    }
    return result;
  }
  const civil = s => new Date(s+"T12:00:00Z");
  function operatingDayAt(year,month,nth) {
    if(!Number.isInteger(nth)||nth<1||nth>31||!Number.isInteger(year)||year<2000||year>2100) return "";
    const dates=[];
    for(let d=1;d<=31;d++) {
      const value=`${year}-${String(month).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
      if(!dateValid(value)||value.slice(5,7)!==String(month).padStart(2,"0")) break;
      if(civil(value).getUTCDay()!==0) dates.push(value);
    }
    return dates[nth-1]||dates.at(-1)||"";
  }
  function workingProgress(snapshot,{today="",hour=19,closeHour=18}={}) {
    const days=snapshot?.saprDaysCompleted,total=snapshot?.saprTotalDays,end=snapshot?.periodEnd;
    if(!finite(days)||!finite(total)||days<0||total<=0||days>total||!dateValid(end)) return null;
    const open=Boolean(end===today&&civil(today).getUTCDay()!==0&&hour<closeHour&&hour>=0);
    const complete=open?Math.max(0,days-0.5):days;
    return {daysWorked:complete,workingDays:total,inProgress:open,reportedDays:days,
      progress:complete/total,asOf:end};
  }
  function matchPriorYear(current,history,options={}) {
    const active=workingProgress(current,options);
    if(!active) return {status:"unavailable",reason:"SAPR working-day counts are not verified."};
    const month=current.periodEnd.slice(5,7),year=Number(current.periodEnd.slice(0,4))-1;
    const candidates=(Array.isArray(history)?history:Object.values(history||{}))
      .filter(item=>item&&typeof item==="object"&&dateValid(item.periodEnd)&&
        item.periodEnd.startsWith(`${year}-${month}-`)&&finite(item.saprDaysCompleted)&&
        finite(item.saprTotalDays)&&item.saprTotalDays>0&&item.saprDaysCompleted>=0&&item.saprDaysCompleted<=item.saprTotalDays);
    const sorted=candidates.map(snapshot=>({snapshot,gap:Math.abs(snapshot.saprDaysCompleted-active.daysWorked)}))
      .sort((a,b)=>a.gap-b.gap||String(b.snapshot.periodEnd).localeCompare(String(a.snapshot.periodEnd)));
    if(sorted.length&&sorted[0].gap<=1) return {
      status:"comparable",current:active,prior:sorted[0].snapshot,workingDayGap:sorted[0].gap,
      note:sorted[0].gap===0?"Same working-day count":"Closest verified SAPR working-day count"
    };
    const target=operatingDayAt(year,Number(month),Math.ceil(active.daysWorked));
    return {status:"needs-history",current:active,estimatedEnd:target,
      periodStart:`${year}-${month}-01`,
      reason:"No prior-year SAPR with a close working-day match. The suggested date is approximate; verify days worked on the report."};
  }
  function topFive(tasks,events,engine,at=Date.now()) {
    // Index task acknowledgments once; engine.eligible otherwise scans all events
    // for every candidate, causing quadratic work as RO history grows.
    const latestActionByTask=new Map();
    if(engine?.eligible)for(const entry of (Array.isArray(events)?events:[])){
      const details=entry?.details;
      if(details&&['completed','deferred','not-an-issue'].includes(details.action))
        latestActionByTask.set(details.taskId,entry);
    }
    const ranked=(Array.isArray(tasks)?tasks:[])
      .filter(item=>item&&item.type!=="import"&&!String(item.type||"").startsWith("import:")&&
        (!engine?.eligible||engine.eligible(item,events||[],at,latestActionByTask)))
      .map(item=>({item,weight:(Number(item.rank)||7)-
        (item.type==="ro"&&Number(item.age)>0?Math.min(0.75,Number(item.age)/14):0)}))
      .sort((a,b)=>a.weight-b.weight||String(a.item.deadline||"9999").localeCompare(String(b.item.deadline||"9999"))||String(a.item.id).localeCompare(String(b.item.id)));
    const keys=new Set(),picked=[];
    for(const {item} of ranked) {
      const key=item.recordId?`ro:${item.recordId}`:item.type==="parts"?"parts":item.type==="tomorrow"?"tomorrow":item.type+":"+String(item.advisor||item.id);
      if(keys.has(key))continue;
      keys.add(key);picked.push(item);
      if(picked.length===5)break;
    }
    return picked;
  }
  const api=Object.freeze({catalog,empty,learn,plan,typicalHour,sourceRecord,workingProgress,matchPriorYear,operatingDayAt,topFive});
  root.ServiceRefreshIntelligence=api;
})(globalThis);
// END GENERATED REFRESH INTELLIGENCE
