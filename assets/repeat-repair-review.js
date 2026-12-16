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
