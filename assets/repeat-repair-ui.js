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
