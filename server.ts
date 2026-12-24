import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { resolveCourse, resolveProgramme } from "./src/services/ignouLookupServer";
import {
  validateIntakeRecord,
  applyCascadingUpdate,
  applyCascadingDeletion,
} from "./src/services/intakeValidationEngine";

const app = express();

const argv = process.argv.slice(2);
function getArg(name: string, fallback?: string): string | undefined {
  const index = argv.indexOf(`--${name}`);
  if (index !== -1 && argv[index + 1]) {
    return argv[index + 1];
  }
  const prefix = `--${name}=`;
  const match = argv.find((a) => a.startsWith(prefix));
  if (match) return match.slice(prefix.length);
  return fallback;
}

const PORT = Number(process.env.PORT) || Number(getArg("port")) || 3000;
const HOST = process.env.HOST || getArg("host") || "0.0.0.0";

const STORE_PATH = path.join(process.cwd(), "data", "sheets_store.json");

function loadStore() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      return JSON.parse(fs.readFileSync(STORE_PATH, "utf-8"));
    }
  } catch (e) {
    console.error("Error reading sheets_store.json:", e);
  }
  return { intakes: [], courseLedger: [], registrationReceipts: [], assignmentSubmissions: [] };
}

function saveStore(data: any) {
  try {
    fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), "utf-8");
  } catch (e) {
    console.error("Error writing sheets_store.json:", e);
  }
}

// Configured Google Apps Script Backend URL / ID
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbwb-LmuQ2TiUQEGmdWKZAKd9jB9hxeIESL4i-F0h-NwSba8BEbdTaqhato_9aWeXlxy/exec";

const getTargetAppsScriptUrl = (input?: string) => {
  const urlOrId = String(input || SCRIPT_URL).trim();
  if (!urlOrId) return SCRIPT_URL;
  if (urlOrId.startsWith("http://") || urlOrId.startsWith("https://")) {
    try {
      const parsed = new URL(urlOrId);
      const allowedHosts = ["script.google.com", "script.googleusercontent.com"];
      if (parsed.protocol === "https:" && allowedHosts.includes(parsed.hostname.toLowerCase())) {
        return parsed.toString();
      }
      console.warn(`[Proxy] Rejected non-Apps-Script URL host: ${parsed.hostname}`);
      return SCRIPT_URL;
    } catch {
      return SCRIPT_URL;
    }
  }
  const safeId = urlOrId.replace(/[^A-Za-z0-9_-]/g, "");
  return safeId ? `https://script.google.com/macros/s/${safeId}/exec` : SCRIPT_URL;
};

function extractAppsScriptErrorMessage(rawText: string, httpStatus: number): string {
  const stripped = String(rawText || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

  if (httpStatus === 404) {
    return "Apps Script Web App returned 404 (deployment not found). Deploy a New version in Google Apps Script.";
  }

  const refMatch = stripped.match(/(ReferenceError|TypeError|SyntaxError|Exception|Error)[^.\n]{0,200}/i);
  if (refMatch && refMatch[0]) {
    return refMatch[0].trim().slice(0, 260);
  }
  if (stripped) {
    return stripped.slice(0, 240);
  }
  return `Google Apps Script returned HTTP ${httpStatus} non-JSON response.`;
}

function normalizeMarkComparable(val: any): string {
  if (val === undefined || val === null) return "";
  const s = String(val).trim();
  if (s === "" || s === "—" || s === "-") return "";
  const n = Number(s);
  return Number.isNaN(n) ? s : String(n);
}

app.use(express.json({ limit: "10mb" }));

// 1. Health check API
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    backend: "Express+GoogleSheets",
    scriptUrl: SCRIPT_URL,
    timestamp: new Date().toISOString(),
  });
});

// Clear Operational Data Endpoint (purges Intakes, Ledger, and Registrations while preserving Evaluators)
app.post("/api/sheets/clear-operational-data", (req, res) => {
  try {
    const store = loadStore();
    const purgedCounts = {
      intakes: (store.intakes || []).length,
      courseLedger: (store.courseLedger || []).length,
      studentRegistrations: (store.studentRegistrations || []).length,
    };
    store.intakes = [];
    store.courseLedger = [];
    store.registrationReceipts = [];
    store.assignmentSubmissions = [];
    store.studentRegistrations = [];
    // Evaluators, dateOverrides, and system configurations are strictly preserved
    saveStore(store);
    console.log("[Store] Operational data cleared. Intakes, Ledger, Registrations reset to 0.");
    return res.json({
      status: "success",
      message: "Operational data purged successfully. Evaluators Master directory preserved.",
      purged: purgedCounts,
    });
  } catch (err: any) {
    console.error("Failed to clear operational data:", err);
    return res.status(500).json({ status: "error", message: err.message });
  }
});

// 1a. Backend Validation & Data Management Engine Endpoints
app.post("/api/intake/validate", (req, res) => {
  const { enrollmentNo, programmeCode, courseCodes, session, currentIntakeId } = req.body || {};
  const store = loadStore();
  const cleanCourses = (Array.isArray(courseCodes) ? courseCodes : String(courseCodes || "").split(","))
    .map((c) => String(c).trim().toUpperCase())
    .filter(Boolean);

  const validation = validateIntakeRecord({
    enrollmentNo: String(enrollmentNo || ""),
    programmeCode: String(programmeCode || ""),
    courseCodes: cleanCourses,
    session: session || "July 2026",
    currentIntakeId: currentIntakeId ? String(currentIntakeId) : undefined,
    existingIntakes: store.intakes || [],
    existingEvaluations: store.courseLedger || [],
  });

  if (!validation.valid) {
    return res.status(400).json({
      Status: "Rejected",
      Reason: validation.reason,
      Rule: validation.rule,
    });
  }

  return res.json({
    Status: "Success",
    Action: "Validate",
    Data: { valid: true },
  });
});

app.post("/api/intake/create", (req, res) => {
  const {
    enrollmentNo,
    studentName,
    studentPhone,
    studentEmail,
    programmeCode,
    courseCodes,
    session,
    submissionDate,
    submissionMode,
    consignmentNo,
    remarks,
  } = req.body || {};
  const store = loadStore();
  const cleanCourses = (Array.isArray(courseCodes) ? courseCodes : String(courseCodes || "").split(","))
    .map((c) => String(c).trim().toUpperCase())
    .filter(Boolean);

  const validation = validateIntakeRecord({
    enrollmentNo: String(enrollmentNo || ""),
    programmeCode: String(programmeCode || ""),
    courseCodes: cleanCourses,
    session: session || "July 2026",
    existingIntakes: store.intakes || [],
    existingEvaluations: store.courseLedger || [],
  });

  if (!validation.valid) {
    return res.status(400).json({
      Status: "Rejected",
      Reason: validation.reason,
      Rule: validation.rule,
    });
  }

  const targetSession = session || "July 2026";
  const cleanEnrollment = String(enrollmentNo || "").trim();
  const cleanProgramme = String(programmeCode || "").trim().toUpperCase();
  const cleanName = String(studentName || "").trim();
  const resolvedDate = submissionDate ? String(submissionDate).trim() : new Date().toISOString().split("T")[0];

  const sessionDigits = targetSession.replace(/\D/g, "").slice(-2);
  const sessionCode = sessionDigits ? `JUL${sessionDigits}` : "JUL26";
  const seq = (store.intakes || []).filter((i: any) => i.session === targetSession).length + 1;
  const tokenNo = `SC2033-${sessionCode}-${String(seq).padStart(4, "0")}`;

    const practicalCourses = req.body?.practicalCourses || [];
    const assignmentCourses = req.body?.assignmentCourses || [];
    const practicalList = (Array.isArray(practicalCourses) ? practicalCourses : String(practicalCourses || '').split(','))
      .map((c: string) => c.replace(/\s*[\(\[](Practical|TMA)[\)\]]\s*/gi, '').trim().toUpperCase())
      .filter(Boolean);
    const assignmentList = (Array.isArray(assignmentCourses) ? assignmentCourses : String(assignmentCourses || '').split(','))
      .map((c: string) => c.replace(/\s*[\(\[](Practical|TMA)[\)\]]\s*/gi, '').trim().toUpperCase())
      .filter(Boolean);

    const isPurePractical = practicalList.length > 0 && assignmentList.length === 0;
    const isPureAssignment = assignmentList.length > 0 && practicalList.length === 0;
    const categoryLabel = isPurePractical ? 'Practical' : isPureAssignment ? 'Assignment (TMA)' : 'TMA + Practical';

    const newRecord = {
      id: `intake-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      session: targetSession,
      tokenNo,
      enrollmentNo: cleanEnrollment,
      studentName: cleanName,
      studentPhone: studentPhone ? String(studentPhone).trim() : "",
      studentEmail: studentEmail ? String(studentEmail).trim() : "",
      programmeCode: cleanProgramme,
      courseCodes: cleanCourses,
      practicalCourses: practicalList,
      assignmentCourses: assignmentList,
      componentType: categoryLabel,
      isPractical: isPurePractical,
      submissionDate: resolvedDate,
      receiptDate: resolvedDate,
      Submission_Date: resolvedDate,
      submissionMode: submissionMode || "In-Person (Desk)",
      consignmentNo: consignmentNo || null,
      remarks: remarks || null,
      status: "Received",
      marks: cleanCourses.reduce((acc: any, c: string) => ({ ...acc, [c]: null }), {}),
      createdAt: `${resolvedDate}T10:00:00.000Z`,
      timestamp: `${resolvedDate}T10:00:00.000Z`,
    };

    const newEvals: any[] = [];
    cleanCourses.forEach((c: string) => {
      const isPrac = practicalList.includes(c) || (practicalList.length > 0 && assignmentList.length === 0);
      const isAsgn = assignmentList.includes(c) || (assignmentList.length > 0 && practicalList.length === 0) || !isPrac;

      const createEvalRow = (comp: 'Assignment' | 'Practical') => {
        const isPracRow = comp === 'Practical';
        const subId = `SUB_${cleanEnrollment}_${c}${isPracRow ? '_PRAC' : ''}_${targetSession.replace(/\s+/g, "").toUpperCase()}`;
        return {
          Sub_ID: subId,
          subId,
          submissionKey: subId,
          Session: targetSession,
          session: targetSession,
          Enrollment_No: cleanEnrollment,
          enrollmentNo: cleanEnrollment,
          Candidate_Name: cleanName,
          studentName: cleanName,
          Contact_No: studentPhone || "",
          studentPhone: studentPhone || "",
          Email_ID: studentEmail || "",
          studentEmail: studentEmail || "",
          Programme_Code: cleanProgramme,
          programmeCode: cleanProgramme,
          Programme: cleanProgramme,
          Course_Code: isPracRow ? `${c} (Practical)` : c,
          courseCode: c,
          Course_Title: `${cleanProgramme} Course ${c}${isPracRow ? ' [Practical]' : ''}`,
          courseTitle: `${cleanProgramme} Course ${c}${isPracRow ? ' [Practical]' : ''}`,
          Allotted_Evaluator: "",
          Marks: null,
          Grade: "—",
          Status: "Pending Allotment",
          id: subId,
          intakeId: newRecord.id,
          tokenNo,
          submissionDate: resolvedDate,
          receiptDate: resolvedDate,
          Submission_Date: resolvedDate,
          submissionMode: submissionMode || "In-Person (Desk)",
          isLocked: false,
          status: "Pending Allotment",
          componentType: comp,
          isPractical: isPracRow,
          updatedAt: new Date().toISOString(),
        };
      };

      if (isPrac && isAsgn) {
        newEvals.push(createEvalRow('Assignment'));
        newEvals.push(createEvalRow('Practical'));
      } else if (isPrac) {
        newEvals.push(createEvalRow('Practical'));
      } else {
        newEvals.push(createEvalRow('Assignment'));
      }
    });

    store.intakes = [newRecord, ...(store.intakes || [])];
    store.courseLedger = [...(store.courseLedger || []), ...newEvals];
    saveStore(store);

  return res.json({
    Status: "Success",
    Action: "Create",
    Data: newRecord,
  });
});

app.post("/api/intake/update-date", (req, res) => {
  const { id, tokenNo, enrollmentNo, session, newDate } = req.body || {};
  if (!newDate) {
    return res.status(400).json({ Status: "Rejected", Reason: "New date is required." });
  }

  const cleanDate = String(newDate).trim();
  const cleanId = id ? String(id).trim() : "";
  const cleanToken = tokenNo ? String(tokenNo).trim() : "";
  const cleanEnr = enrollmentNo ? String(enrollmentNo).replace(/\D/g, "").trim() : "";
  const cleanSession = session ? String(session).trim().toLowerCase() : "";

  const store = loadStore();
  store.dateOverrides = store.dateOverrides || {};
  if (cleanEnr) {
    store.dateOverrides[`enr_${cleanEnr}`] = cleanDate;
    store.dateOverrides[`enrollment_${cleanEnr}`] = cleanDate;
  }
  if (cleanToken) {
    store.dateOverrides[`token_${cleanToken}`] = cleanDate;
    store.dateOverrides[`tok_${cleanToken}`] = cleanDate;
  }
  if (cleanId) store.dateOverrides[`id_${cleanId}`] = cleanDate;

  const isMatch = (item: any) => {
    if (cleanId && (item.id === cleanId || item.intakeId === cleanId)) return true;
    if (cleanToken && (item.tokenNo === cleanToken || item.receiptNumber === cleanToken)) return true;
    if (cleanEnr) {
      const itemEnr = String(item.enrollmentNo || item.Enrollment_No || item.studentId || "").replace(/\D/g, "").trim();
      const itemSess = String(item.session || item.Session || "").trim().toLowerCase();
      if (itemEnr === cleanEnr && (!cleanSession || itemSess === cleanSession)) return true;
    }
    return false;
  };

  let matchedAny = false;
  store.intakes = (store.intakes || []).map((it: any) => {
    if (isMatch(it)) {
      matchedAny = true;
      return {
        ...it,
        submissionDate: cleanDate,
        receiptDate: cleanDate,
        Submission_Date: cleanDate,
        Date: cleanDate,
        date: cleanDate,
        Timestamp: `${cleanDate}T10:00:00.000Z`,
        timestamp: `${cleanDate}T10:00:00.000Z`,
        createdAt: `${cleanDate}T10:00:00.000Z`,
      };
    }
    return it;
  });

  store.courseLedger = (store.courseLedger || []).map((ce: any) => {
    if (isMatch(ce)) {
      return {
        ...ce,
        submissionDate: cleanDate,
        receiptDate: cleanDate,
        Submission_Date: cleanDate,
        receivedDate: cleanDate,
        intakeDate: cleanDate,
        Date: cleanDate,
        date: cleanDate,
        updatedAt: new Date().toISOString(),
      };
    }
    return ce;
  });

  store.registrationReceipts = (store.registrationReceipts || []).map((rcpt: any) => {
    if (isMatch(rcpt)) {
      return {
        ...rcpt,
        submissionDate: cleanDate,
        receiptDate: cleanDate,
        Submission_Date: cleanDate,
        issuedAt: `${cleanDate}T10:00:00.000Z`,
      };
    }
    return rcpt;
  });

  store.assignmentSubmissions = (store.assignmentSubmissions || []).map((sub: any) => {
    if (isMatch(sub)) {
      return {
        ...sub,
        submissionDate: cleanDate,
        updatedAt: new Date().toISOString(),
      };
    }
    return sub;
  });

  saveStore(store);

  return res.json({
    Status: "Success",
    Action: "UpdateDate",
    Data: { date: cleanDate, matched: matchedAny },
  });
});

app.post("/api/intake/update", (req, res) => {
  const {
    id,
    originalEnrollmentNo,
    enrollmentNo,
    studentName,
    studentPhone,
    studentEmail,
    programmeCode,
    courseCodes,
    session,
    submissionDate,
    submissionMode,
    consignmentNo,
    remarks,
  } = req.body || {};
  const store = loadStore();

  let resolvedId = id ? String(id).trim() : "";
  if (!resolvedId) {
    const cleanEnr = String(enrollmentNo || originalEnrollmentNo || "").trim();
    const cleanSess = String(session || "July 2026").trim().toLowerCase();
    const match = (store.intakes || []).find(
      (it: any) =>
        String(it.enrollmentNo || it.Enrollment_No || "").trim() === cleanEnr &&
        String(it.session || it.Session || "").trim().toLowerCase() === cleanSess
    );
    if (match) {
      resolvedId = match.id || match.tokenNo;
    }
  }

  if (!resolvedId) {
    return res.status(400).json({ Status: "Rejected", Reason: "Intake record ID or matching Enrollment No is required for update." });
  }

  const cleanCourses = (Array.isArray(courseCodes) ? courseCodes : String(courseCodes || "").split(","))
    .map((c) => String(c).trim().toUpperCase())
    .filter(Boolean);

  const validation = validateIntakeRecord({
    enrollmentNo: String(enrollmentNo || ""),
    programmeCode: String(programmeCode || ""),
    courseCodes: cleanCourses,
    session: session || "July 2026",
    currentIntakeId: resolvedId,
    existingIntakes: store.intakes || [],
    existingEvaluations: store.courseLedger || [],
  });

  if (!validation.valid) {
    return res.status(400).json({
      Status: "Rejected",
      Reason: validation.reason,
      Rule: validation.rule,
    });
  }

  const cascade = applyCascadingUpdate(
    {
      targetId: String(id),
      originalEnrollmentNo: originalEnrollmentNo || enrollmentNo,
      enrollmentNo: String(enrollmentNo),
      studentName: String(studentName),
      studentPhone,
      studentEmail,
      programmeCode: String(programmeCode),
      courseCodes: cleanCourses,
      session: session || "July 2026",
      submissionDate,
      submissionMode,
      consignmentNo,
      remarks,
    },
    {
      intakes: store.intakes || [],
      courseEvaluations: store.courseLedger || [],
      registrationReceipts: store.registrationReceipts || [],
      assignmentSubmissions: store.assignmentSubmissions || [],
    }
  );

  if (submissionDate) {
    const cleanDate = String(submissionDate).trim();
    store.dateOverrides = store.dateOverrides || {};
    const cleanEnr = String(enrollmentNo || originalEnrollmentNo || "").replace(/\D/g, "").trim();
    if (cleanEnr) {
      store.dateOverrides[`enr_${cleanEnr}`] = cleanDate;
      store.dateOverrides[`enrollment_${cleanEnr}`] = cleanDate;
    }
    if (cascade.updatedIntake?.tokenNo) {
      store.dateOverrides[`token_${cascade.updatedIntake.tokenNo}`] = cleanDate;
      store.dateOverrides[`tok_${cascade.updatedIntake.tokenNo}`] = cleanDate;
    }
    if (resolvedId) store.dateOverrides[`id_${resolvedId}`] = cleanDate;
    if (id) store.dateOverrides[`id_${id}`] = cleanDate;
  }

  store.intakes = (store.intakes || []).map((it: any) => (it.id === id ? cascade.updatedIntake : it));
  store.courseLedger = cascade.updatedEvaluations;
  store.registrationReceipts = cascade.updatedReceipts;
  store.assignmentSubmissions = cascade.updatedSubmissions;
  saveStore(store);

  return res.json({
    Status: "Success",
    Action: "Update",
    Data: cascade.updatedIntake,
  });
});

app.post("/api/intake/delete", (req, res) => {
  const { id } = req.body || {};
  if (!id) {
    return res.status(400).json({ Status: "Rejected", Reason: "Intake record ID is required for deletion." });
  }
  const store = loadStore();
  const target = (store.intakes || []).find((i: any) => i.id === id);
  if (!target) {
    return res.status(404).json({ Status: "Rejected", Reason: "Intake record not found in system." });
  }

  // Check locked courses
  const isLocked = (store.courseLedger || []).some((ce: any) => {
    const isTied = ce.intakeId === id || ce.tokenNo === target.tokenNo;
    return isTied && (ce.isLocked || ce.status === "Locked" || ce.status === "Marks Locked");
  });

  if (isLocked) {
    return res.status(400).json({
      Status: "Rejected",
      Reason: "Cannot delete intake. Marks have already been locked for one or more courses.",
    });
  }

  const cascade = applyCascadingDeletion(id, {
    intakes: store.intakes || [],
    courseEvaluations: store.courseLedger || [],
    registrationReceipts: store.registrationReceipts || [],
    assignmentSubmissions: store.assignmentSubmissions || [],
  });

  store.intakes = cascade.updatedIntakes;
  store.courseLedger = cascade.updatedEvaluations;
  store.registrationReceipts = cascade.updatedReceipts;
  store.assignmentSubmissions = cascade.updatedSubmissions;
  saveStore(store);

  return res.json({
    Status: "Success",
    Action: "Delete",
    Data: {
      id: target.id,
      tokenNo: target.tokenNo,
      enrollmentNo: target.enrollmentNo,
      programmeCode: target.programmeCode,
      deleted: true,
    },
  });
});

// 1b. IGNOU Course Lookup API (GET and POST)
app.get("/api/ignou/course-lookup", async (req, res) => {
  const code = (req.query.code as string) || "";
  const programme = (req.query.programme as string) || "";
  const forceLive = req.query.live === "true";

  if (!code.trim()) {
    return res.status(400).json({ status: "error", message: "Course code is required" });
  }

  try {
    const result = await resolveCourse(code, programme, forceLive);
    return res.json({ status: "success", data: result });
  } catch (err: any) {
    return res.status(500).json({ status: "error", message: err.message });
  }
});

app.post("/api/ignou/course-lookup", async (req, res) => {
  const { code, codes, programme, live } = req.body || {};
  const forceLive = live === true;

  try {
    if (Array.isArray(codes) && codes.length > 0) {
      const results = await Promise.all(
        codes.map((c: string) => resolveCourse(String(c), programme, forceLive))
      );
      return res.json({ status: "success", data: results });
    }

    if (code) {
      const result = await resolveCourse(String(code), programme, forceLive);
      return res.json({ status: "success", data: result });
    }

    return res.status(400).json({ status: "error", message: "Code or codes array is required" });
  } catch (err: any) {
    return res.status(500).json({ status: "error", message: err.message });
  }
});

app.get("/api/ignou/programme-lookup", (req, res) => {
  const code = (req.query.code as string) || "";
  if (!code.trim()) {
    return res.status(400).json({ status: "error", message: "Programme code is required" });
  }
  const result = resolveProgramme(code);
  return res.json({ status: "success", data: result });
});

// 2. Google Sheets doGet() Proxy
// Call doGet() to hydrate IntakeRegister and CourseLedger state from Google Sheets
app.get("/api/sheets", async (req, res) => {
  const baseTargetUrl = getTargetAppsScriptUrl(req.query.scriptUrl as string);
  const cacheBuster = `_t=${Date.now()}`;
  const targetUrl = baseTargetUrl.includes("?")
    ? `${baseTargetUrl}&${cacheBuster}`
    : `${baseTargetUrl}?${cacheBuster}`;

  console.log(`[Proxy GET] Forwarding doGet to Google Apps Script: ${targetUrl}`);

  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");

  try {
    const remoteResponse = await fetch(targetUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Pragma: "no-cache",
      },
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(35000),
    });

    console.log(`[Proxy GET] Apps Script status: ${remoteResponse.status}`);

    const text = await remoteResponse.text();
    try {
      const json = JSON.parse(text);
      const store = loadStore();
      if (store.dateOverrides && typeof json === 'object' && json !== null) {
        json.dateOverrides = { ...(json.dateOverrides || {}), ...store.dateOverrides };
      }

      // Optimistically merge any store.intakes not yet appended to remote Google Sheet
      if (typeof json === 'object' && json !== null) {
        // Cache sheet users if received from Google Sheets
        const incomingUsers = json.users || json.Users || json.staffAccounts || json.sheetUsers;
        if (Array.isArray(incomingUsers) && incomingUsers.length > 0) {
          store.sheetUsers = incomingUsers;
          saveStore(store);
        } else if (store.sheetUsers && (!json.users || json.users.length === 0)) {
          json.users = store.sheetUsers;
          json.Users = store.sheetUsers;
          json.sheetUsers = store.sheetUsers;
        }

        const remoteIntakeList = json.intakeRegister || json.Intake_Register || json.intakes || [];
        const remoteTokenSet = new Set(remoteIntakeList.map((r: any) => String(r.Token_No || r.tokenNo || r.id || '').trim()));
        const remoteEnrSet = new Set(remoteIntakeList.map((r: any) => `${String(r.Enrollment_No || r.enrollmentNo || '').trim()}_${String(r.Session || r.session || '').trim()}`));

        const pendingIntakes = (store.intakes || []).filter((loc: any) => {
          const locToken = String(loc.tokenNo || loc.id || '').trim();
          if (locToken && remoteTokenSet.has(locToken)) return false;
          const locEnrKey = `${String(loc.enrollmentNo || '').trim()}_${String(loc.session || '').trim()}`;
          if (remoteEnrSet.has(locEnrKey)) return false;
          return true;
        });

        if (pendingIntakes.length > 0) {
          const merged = [...remoteIntakeList, ...pendingIntakes];
          json.intakeRegister = merged;
          json.Intake_Register = merged;
          json.intakes = merged;
        }

        // Optimistically merge courseLedger with any local updates from store.courseLedger
        const remoteLedgerList = json.courseLedger || json.Course_Ledger || [];
        const localLedgerMap = new Map((store.courseLedger || []).map((l: any) => [String(l.Sub_ID || l.subId || l.id || '').trim(), l]));
        
        const enhancedLedgerList = remoteLedgerList.map((r: any) => {
          const sId = String(r.Sub_ID || r.subId || r.id || '').trim();
          const local: any = localLedgerMap.get(sId);
          if (local) {
            const hasRemoteEval = r.Allotted_Evaluator && r.Allotted_Evaluator !== 'Unallotted' && String(r.Allotted_Evaluator).trim() !== '';
            const hasLocalEval = local.Allotted_Evaluator && local.Allotted_Evaluator !== 'Unallotted' && String(local.Allotted_Evaluator).trim() !== '';
            const remoteMarkNorm = normalizeMarkComparable(r.Marks);
            const localMarkNorm = normalizeMarkComparable(local.Marks);
            const hasRemoteMarks = remoteMarkNorm !== '';
            const hasLocalMarks = localMarkNorm !== '';

            // Preserve intentional local marks edits/clears until Google Sheets confirms the exact value
            let keepLocalMarks = false;
            if (local.pendingMarksSync === true) {
              const pendingNorm = normalizeMarkComparable(local.pendingMarksValue);
              if (remoteMarkNorm === pendingNorm) {
                // Google Sheets caught up — clear pending marker
                local.pendingMarksSync = false;
                delete local.pendingMarksValue;
                delete local.pendingMarksCleared;
              } else {
                keepLocalMarks = true;
              }
            } else if (!hasRemoteMarks && hasLocalMarks) {
              keepLocalMarks = true;
            }

            return {
              ...r,
              Allotted_Evaluator: (!hasRemoteEval && hasLocalEval) ? local.Allotted_Evaluator : r.Allotted_Evaluator,
              Evaluator_Code: (!hasRemoteEval && hasLocalEval) ? (local.Evaluator_Code || '') : r.Evaluator_Code,
              Marks: keepLocalMarks ? local.Marks : r.Marks,
              Grade: keepLocalMarks ? local.Grade : r.Grade,
              Status: keepLocalMarks ? local.Status : ((!hasRemoteEval && hasLocalEval) ? 'Allotted' : r.Status),
              Is_Locked: keepLocalMarks ? (local.Is_Locked || r.Is_Locked) : r.Is_Locked,
              pendingMarksSync: keepLocalMarks && local.pendingMarksSync === true ? true : undefined,
            };
          }
          return r;
        });

        const remoteSubIdSet = new Set(enhancedLedgerList.map((l: any) => String(l.Sub_ID || l.subId || l.id || '').trim()));
        const pendingLedgers = (store.courseLedger || []).filter((loc: any) => {
          const locSubId = String(loc.Sub_ID || loc.subId || loc.id || '').trim();
          return locSubId && !remoteSubIdSet.has(locSubId);
        });

        const mergedLedger = [...enhancedLedgerList, ...pendingLedgers];
        json.courseLedger = mergedLedger;
        json.Course_Ledger = mergedLedger;

        // Optimistically merge studentRegistrations
        const remoteRegistrations = json.studentRegistrations || json.student_registrations || [];
        const remoteRegKeys = new Set(
          remoteRegistrations.map((r: any) => `${String(r.enrollmentNo || '').trim()}_${String(r.session || '').trim()}`)
        );
        const pendingRegistrations = (store.studentRegistrations || []).filter((loc: any) => {
          const key = `${String(loc.enrollmentNo || '').trim()}_${String(loc.session || '').trim()}`;
          return !remoteRegKeys.has(key);
        });
        json.studentRegistrations = [...remoteRegistrations, ...pendingRegistrations];
      }

      return res.json(json);
    } catch {
      // If remote returned HTML or non-JSON (e.g. 404 landing or auth page)
      const store = loadStore();
      return res.status(200).json({
        status: "fallback",
        reachable: false,
        remoteStatus: remoteResponse.status,
        message: "Google Apps Script returned non-JSON response. Local storage fallback active.",
        intakes: store.intakes || [],
        courseLedger: store.courseLedger || [],
        studentRegistrations: store.studentRegistrations || [],
        users: store.sheetUsers || [],
      });
    }
  } catch (error: any) {
    console.warn("[Proxy GET Fallback]:", error.message);
    const store = loadStore();
    return res.status(200).json({
      status: "fallback",
      reachable: false,
      error: error.message,
      message: error.name === 'TimeoutError' ? 'Google Apps Script timed out (35s exceeded). Using cached data.' : error.message,
      intakes: store.intakes || [],
      courseLedger: store.courseLedger || [],
      studentRegistrations: store.studentRegistrations || [],
      users: store.sheetUsers || [],
    });
  }
});

// 3. Google Sheets doPost() Proxy
// Handles PING, ADD_INTAKE, UPDATE_MARKS, GENERATE_SED_PDF, GENERATE_CLAIM_PDF
app.post("/api/sheets", async (req, res) => {
  const targetUrl = getTargetAppsScriptUrl(req.body.scriptUrl as string);
  const action = req.body?.action || "UNKNOWN";
  console.log(`[Proxy POST] Action: ${action} -> ${targetUrl}`);

  // Diagnostic Ping Handler with 12s timeout & reachability evaluation
  if (action === "PING" || action === "TEST_CONNECTION") {
    const startTime = Date.now();
    try {
      const pingResponse = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "PING" }),
        redirect: "follow",
        signal: AbortSignal.timeout(12000),
      });

      const latencyMs = Date.now() - startTime;
      const text = await pingResponse.text();

      try {
        const json = JSON.parse(text);
        if (json && (json.status === "success" || json.message)) {
          return res.json({
            status: "success",
            action: "PING",
            reachable: true,
            latencyMs,
            message: json.message || "Google Apps Script connection active and ready.",
            intakeTab: json.intakeTab || "Intake_Register",
            ledgerTab: json.ledgerTab || "Course_Ledger",
            totalIntakes: json.totalIntakes !== undefined ? json.totalIntakes : null,
            totalCourseRows: json.totalCourseRows !== undefined ? json.totalCourseRows : null,
            sheets: json.sheets || [],
            timestamp: new Date().toISOString(),
          });
        }
      } catch {
        // Non-JSON response (e.g., Apps Script ReferenceError HTML page or 404 landing)
        const extractedError = extractAppsScriptErrorMessage(text, pingResponse.status);
        return res.json({
          status: "error",
          action: "PING",
          reachable: false,
          latencyMs,
          httpStatus: pingResponse.status,
          message: extractedError,
          localMode: false,
          sheets: ["Intake_Register", "Course_Ledger", "Evaluators_Master"],
        });
      }
    } catch (pingErr: any) {
      const latencyMs = Date.now() - startTime;
      const isTimeout = pingErr.name === "TimeoutError" || String(pingErr.message).includes("timeout");
      return res.json({
        status: "fallback",
        action: "PING",
        reachable: false,
        latencyMs,
        message: isTimeout
          ? "Google Apps Script connection timed out (exceeded 12s). System is operating with zero data loss in local study centre database mode."
          : `Could not connect to Google Apps Script (${pingErr.message}). Local storage active with zero data loss.`,
        localMode: true,
        sheets: ["Intake_Register", "Course_Ledger", "Evaluators_Master"],
      });
    }
  }

  // Persist ADD_INTAKE in local store immediately for zero-loss guarantee
  if (action === "ADD_INTAKE" || action === "SUBMIT_INTAKE") {
    try {
      const payload = req.body.payload || req.body;
      const store = loadStore();
      const enrollmentNo = String(payload.enrollmentNo || payload.intake?.enrollmentNo || "").trim();
      const studentName = String(payload.candidateName || payload.studentName || payload.intake?.candidateName || "").trim();
      const programmeCode = String(payload.programme || payload.programmeCode || payload.intake?.programme || "").trim().toUpperCase();
      const session = payload.session || payload.intake?.session || "July 2026";
      const studentPhone = String(payload.contact || payload.studentPhone || payload.intake?.contact || "").trim();
      const submissionDate = payload.submissionDate || payload.date || (payload.timestamp ? String(payload.timestamp).split(' ')[0] : new Date().toISOString().split('T')[0]);
      const rawCourses = payload.courses || payload.rawCourses || payload.intake?.courses || [];
      const coursesArray: string[] = (Array.isArray(rawCourses) ? rawCourses : String(rawCourses).split(','))
        .map((c: string) => String(c).trim().toUpperCase())
        .filter(Boolean);

      const tokenNo = payload.tokenNo || payload.token || `SC2033-JUL26-${Date.now().toString().slice(-4)}`;

      const intakeRecord = {
        id: `intake-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        tokenNo,
        enrollmentNo,
        studentName,
        studentPhone,
        programmeCode,
        courseCodes: coursesArray,
        session,
        submissionDate,
        receiptDate: submissionDate,
        submissionMode: payload.submissionMode || "In-Person (Desk)",
        status: "Received",
        createdAt: new Date().toISOString(),
        ...payload,
      };

      const newLedgerRows: any[] = [];
      coursesArray.forEach((c) => {
        const subId = `SUB_${enrollmentNo}_${c}_${session.replace(/\s+/g, "").toUpperCase()}`;
        newLedgerRows.push({
          Sub_ID: subId,
          subId,
          submissionKey: subId,
          Session: session,
          session,
          Enrollment_No: enrollmentNo,
          enrollmentNo,
          Candidate_Name: studentName,
          studentName,
          Contact_No: studentPhone,
          studentPhone,
          Programme_Code: programmeCode,
          programmeCode,
          Programme: programmeCode,
          Course_Code: c,
          courseCode: c,
          Allotted_Evaluator: "Unallotted",
          Marks: null,
          Grade: "—",
          Status: "Pending Allotment",
          id: subId,
          tokenNo,
          submissionDate,
          receiptDate: submissionDate,
          submissionMode: payload.submissionMode || "In-Person (Desk)",
          isLocked: false,
          status: "Pending Allotment",
          componentType: "Assignment",
        });
      });

      store.intakes = [intakeRecord, ...(store.intakes || []).filter((it: any) => it.tokenNo !== tokenNo)];
      const existingSubIds = new Set((store.courseLedger || []).map((l: any) => l.subId || l.Sub_ID));
      const filteredLedgers = newLedgerRows.filter((nl) => !existingSubIds.has(nl.subId));
      store.courseLedger = [...(store.courseLedger || []), ...filteredLedgers];
      saveStore(store);
      console.log(`[Store] ADD_INTAKE persisted locally: ${tokenNo} (${enrollmentNo} - ${coursesArray.join(', ')})`);
    } catch (saveErr) {
      console.warn("Failed to persist ADD_INTAKE to store:", saveErr);
    }
  }

  // Persist ADD_REGISTRATION in local store immediately for zero-loss guarantee
  if (action === "ADD_REGISTRATION" || action === "REGISTER_STUDENT") {
    try {
      const payload = req.body.payload || req.body;
      const store = loadStore();
      const enrollmentNo = String(payload.enrollmentNo || "").trim();
      if (enrollmentNo) {
        store.studentRegistrations = store.studentRegistrations || [];
        const regRecord = {
          id: payload.id || `reg-${Date.now()}-${enrollmentNo}`,
          enrollmentNo,
          studentName: String(payload.studentName || payload.name || "").trim(),
          studentPhone: String(payload.studentPhone || payload.phone || payload.contact || "").trim(),
          studentEmail: String(payload.studentEmail || payload.email || "").trim(),
          programmeCode: String(payload.programmeCode || payload.programme || "").trim().toUpperCase(),
          academicYear: payload.academicYear || (payload.cadre === "FRESH" ? "1st Year" : "2nd Year"),
          cadre: payload.cadre || "FRESH",
          session: payload.session || "July 2026",
          courseCodes: payload.courseCodes || [],
          registrationDate: payload.registrationDate || new Date().toISOString().split("T")[0],
          feeReference: payload.feeReference || "",
          status: payload.status || "CONFIRMED",
        };
        store.studentRegistrations = [
          regRecord,
          ...store.studentRegistrations.filter(
            (r: any) =>
              !(
                String(r.enrollmentNo || "").trim() === enrollmentNo &&
                String(r.session || "") === String(regRecord.session)
              )
          ),
        ];
        saveStore(store);
        console.log(`[Store] ADD_REGISTRATION persisted locally: ${enrollmentNo} (${regRecord.programmeCode} - ${regRecord.cadre})`);
      }
    } catch (regErr) {
      console.warn("Failed to persist ADD_REGISTRATION to store:", regErr);
    }
  }

  function courseCodesMatch(c1?: string | null, c2?: string | null): boolean {
  if (!c1 || !c2) return String(c1 || "").trim().toUpperCase() === String(c2 || "").trim().toUpperCase();
  const str1 = String(c1).trim().toUpperCase();
  const str2 = String(c2).trim().toUpperCase();
  if (str1 === str2) return true;
  const clean1 = str1.replace(/[^A-Z0-9]/g, '');
  const clean2 = str2.replace(/[^A-Z0-9]/g, '');
  const norm1 = clean1.replace(/^([A-Z]+)0*(\d+)$/, '$1$2');
  const norm2 = clean2.replace(/^([A-Z]+)0*(\d+)$/, '$1$2');
  return norm1 === norm2 || clean1 === clean2;
}

// Persist ALLOT_EVALUATOR and BATCH_ALLOT_EVALUATOR in local store
  if (action === "ALLOT_EVALUATOR" || action === "BATCH_ALLOT_EVALUATOR") {
    try {
      const payload = req.body.payload || req.body;
      const store = loadStore();
      const itemsToProcess: any[] = [];
      if (action === "BATCH_ALLOT_EVALUATOR" && Array.isArray(payload.assignments)) {
        itemsToProcess.push(...payload.assignments);
      } else if (Array.isArray(payload.subIds) && payload.subIds.length > 1) {
        for (const sId of payload.subIds) {
          itemsToProcess.push({
            subId: sId,
            evaluator: payload.evaluator || payload.Allotted_Evaluator || "",
            evaluatorCode: payload.evaluatorCode || "",
            enrollmentNo: payload.enrollmentNo || "",
            courseCode: payload.courseCode || "",
            status: "Allotted",
          });
        }
      } else {
        itemsToProcess.push(payload);
      }

      store.courseLedger = (store.courseLedger || []).map((row: any) => {
        const rowSubId = String(row.Sub_ID || row.subId || "").trim().toUpperCase();
        const rowEnr = String(row.Enrollment_No || row.enrollmentNo || "").replace(/^'/, '').trim();
        const rowCourse = String(row.Course_Code || row.courseCode || "").trim();

        const match = itemsToProcess.find((item: any) => {
          const tSubId = String(item.subId || item.assignmentId || "").trim().toUpperCase();
          if (tSubId && (rowSubId === tSubId || rowSubId.includes(tSubId) || tSubId.includes(rowSubId))) return true;
          const tEnr = String(item.enrollmentNo || "").replace(/^'/, '').trim();
          const tCourse = String(item.courseCode || "").trim();
          if (tEnr && tCourse && rowEnr === tEnr && courseCodesMatch(rowCourse, tCourse)) return true;
          return false;
        });

        if (match) {
          const evalName = match.evaluator || match.Allotted_Evaluator || match.evaluatorName || "Unallotted";
          const evalCode = match.evaluatorCode || "";
          const isUnallot = !evalName || evalName === "Unallotted";
          return {
            ...row,
            Allotted_Evaluator: evalName,
            allottedEvaluator: evalName,
            Evaluator_Code: evalCode,
            evaluatorCode: evalCode,
            Status: isUnallot ? "Pending Allotment" : "Allotted",
            status: isUnallot ? "Pending Allotment" : "Allotted",
            updatedAt: new Date().toISOString(),
          };
        }
        return row;
      });
      saveStore(store);
      console.log(`[Store] ${action} mirrored locally for ${itemsToProcess.length} items`);
    } catch (allotErr) {
      console.warn("Failed to mirror ALLOT_EVALUATOR to store:", allotErr);
    }
  }

  // Persist UPDATE_MARKS in local store with pending sync marker (protects clears/edits until Sheets confirms)
  let marksMatchKey: { tSubId: string; tEnr: string; tCourse: string } | null = null;
  if (action === "UPDATE_MARKS" || action === "UPDATE_PRACTICAL_MARKS") {
    try {
      const payload = req.body.payload || req.body;
      const store = loadStore();
      const tSubId = String(payload.subId || payload.assignmentId || "").trim().toUpperCase();
      const tEnr = String(payload.enrollmentNo || "").replace(/^'/, '').trim();
      const tCourse = String(payload.courseCode || "").trim();
      const marksVal = payload.marks !== undefined && payload.marks !== null ? payload.marks : "";
      const isBlankMark = String(marksVal).trim() === "";
      const gradeVal = isBlankMark ? "—" : (payload.grade || "");
      const isLocked = Boolean(payload.isLocked);
      marksMatchKey = { tSubId, tEnr, tCourse };

      store.courseLedger = (store.courseLedger || []).map((row: any) => {
        const rowSubId = String(row.Sub_ID || row.subId || "").trim().toUpperCase();
        const rowEnr = String(row.Enrollment_No || row.enrollmentNo || "").replace(/^'/, '').trim();
        const rowCourse = String(row.Course_Code || row.courseCode || "").trim();

        const isMatch = (tSubId && (rowSubId === tSubId || rowSubId.includes(tSubId) || tSubId.includes(rowSubId))) ||
                        (tEnr && tCourse && rowEnr === tEnr && courseCodesMatch(rowCourse, tCourse));

        if (isMatch) {
          const fallbackStatus = (row.Allotted_Evaluator && String(row.Allotted_Evaluator).trim().toLowerCase() !== "unallotted")
            ? "Allotted"
            : "Pending Allotment";
          const nextStatus = isLocked ? "Marks Locked" : (isBlankMark ? fallbackStatus : "Evaluated");
          return {
            ...row,
            Marks: isBlankMark ? "" : marksVal,
            marks: isBlankMark ? "" : marksVal,
            Grade: gradeVal,
            grade: gradeVal,
            Status: nextStatus,
            status: nextStatus,
            Is_Locked: isLocked ? "YES" : "NO",
            isLocked: isLocked,
            pendingMarksSync: true,
            pendingMarksValue: isBlankMark ? "" : marksVal,
            pendingMarksCleared: isBlankMark,
            updatedAt: new Date().toISOString(),
          };
        }
        return row;
      });
      saveStore(store);
      console.log(`[Store] UPDATE_MARKS mirrored locally for ${tSubId || `${tEnr}_${tCourse}`}`);
    } catch (marksErr) {
      console.warn("Failed to mirror UPDATE_MARKS to store:", marksErr);
    }
  }

  try {
    const bodyPayload = req.body?.payload || {};
    const assignments = req.body?.assignments || bodyPayload?.assignments || [];
    const subIds = req.body?.subIds || bodyPayload?.subIds || [];
    const outgoingBody: any = {
      ...req.body,
      action,
      ...(assignments.length ? { assignments } : {}),
      ...(subIds.length ? { subIds } : {}),
      payload: {
        ...bodyPayload,
        ...(assignments.length ? { assignments } : {}),
        ...(subIds.length ? { subIds } : {}),
      },
    };

    const timeoutMs = action === "REPAIR_COURSE_LEDGER" || action === "BATCH_ALLOT_EVALUATOR" || action === "ALLOT_EVALUATOR" ? 45000 : 25000;
    const remoteResponse = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=utf-8",
      },
      body: JSON.stringify(outgoingBody),
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });

    console.log(`[Proxy POST] Apps Script response status: ${remoteResponse.status}`);

    const text = await remoteResponse.text();
    try {
      const json = JSON.parse(text);
      // Clear pendingMarksSync flag only after verified remote Apps Script success JSON
      if (marksMatchKey && json && json.status === "success") {
        try {
          const store = loadStore();
          const { tSubId, tEnr, tCourse } = marksMatchKey;
          store.courseLedger = (store.courseLedger || []).map((row: any) => {
            const rowSubId = String(row.Sub_ID || row.subId || "").trim().toUpperCase();
            const rowEnr = String(row.Enrollment_No || row.enrollmentNo || "").replace(/^'/, '').trim();
            const rowCourse = String(row.Course_Code || row.courseCode || "").trim();
            const isMatch = (tSubId && (rowSubId === tSubId || rowSubId.includes(tSubId) || tSubId.includes(rowSubId))) ||
                            (tEnr && tCourse && rowEnr === tEnr && courseCodesMatch(rowCourse, tCourse));
            if (isMatch && row.pendingMarksSync) {
              const { pendingMarksSync, pendingMarksValue, pendingMarksCleared, ...clean } = row;
              return clean;
            }
            return row;
          });
          saveStore(store);
        } catch {}
      }
      return res.json(json);
    } catch {
      // Never mask Apps Script HTML errors (e.g. ReferenceError) as fake success
      const extractedError = extractAppsScriptErrorMessage(text, remoteResponse.status);
      console.error(`[Proxy POST Non-JSON Error for ${action}]: ${extractedError}`);
      return res.json({
        status: "error",
        action,
        saved: false,
        httpStatus: remoteResponse.status,
        message: extractedError,
      });
    }
  } catch (error: any) {
    console.error(`[Proxy POST Error for ${action}]:`, error.message);
    return res.json({
      status: "error",
      action,
      saved: false,
      error: error.message,
      message: error.message || "Could not reach Google Apps Script.",
    });
  }
});

// 4. Source File Exporter & 1-Click GitHub Push Endpoint for Live Web App Deployment
const SYNCABLE_WORKSPACE_FILES = [
  "package.json",
  "src/context/AppContext.tsx",
  "src/components/IntegrityDebuggerPanel.tsx",
  "src/components/SystemSettingsView.tsx",
  "src/components/RecentActivity.tsx",
  "src/components/Header.tsx",
  "src/App.tsx",
  "src/services/sheetsService.ts",
  "api/sheets.js",
  "api/health.js",
  "vercel.json",
  "server.ts",
];

app.get("/api/export-source-file", (req, res) => {
  const requestedFile = String(req.query.file || "src/context/AppContext.tsx").trim();
  if (!SYNCABLE_WORKSPACE_FILES.includes(requestedFile)) {
    return res.status(400).json({ error: "File not in allowed export list." });
  }
  const fullPath = path.join(process.cwd(), requestedFile);
  if (!fs.existsSync(fullPath)) {
    return res.status(404).json({ error: `File ${requestedFile} not found.` });
  }
  const content = fs.readFileSync(fullPath, "utf-8");
  if (req.query.download === "1") {
    const fileName = path.basename(requestedFile);
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.send(content);
  }
  return res.json({ file: requestedFile, content });
});

app.post("/api/github-push", async (req, res) => {
  try {
    const token = String(req.body?.token || process.env.GITHUB_TOKEN || "").trim();
    const repo = String(req.body?.repo || "ignou-assignment-portal/ignou-sc2033-portal")
      .replace(/^https?:\/\/github\.com\//i, "")
      .replace(/\.git$/i, "")
      .trim();
    const branch = String(req.body?.branch || "main").trim();
    const commitMessage = String(
      req.body?.commitMessage ||
        "fix: restore all 46 intake entries and 208 course ledger rows + add Integrity Debugger"
    ).trim();

    if (!token) {
      return res.status(400).json({
        success: false,
        error: "Please provide a GitHub Personal Access Token (with 'repo' or 'contents:write' permission).",
      });
    }

    const ghHeaders = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "IGNOU-SC2033-Portal-Sync",
    };

    // Step 1: Get current branch reference
    const refRes = await fetch(`https://api.github.com/repos/${repo}/git/ref/heads/${branch}`, {
      headers: ghHeaders,
    });
    if (!refRes.ok) {
      const errText = await refRes.text();
      return res.status(refRes.status).json({
        success: false,
        error: `GitHub API could not read branch '${branch}' on '${repo}' (${refRes.status}): ${errText}`,
      });
    }
    const refData: any = await refRes.json();
    const latestCommitSha = refData?.object?.sha;

    // Step 2: Get base tree SHA from latest commit
    const commitRes = await fetch(
      `https://api.github.com/repos/${repo}/git/commits/${latestCommitSha}`,
      { headers: ghHeaders }
    );
    if (!commitRes.ok) {
      const errText = await commitRes.text();
      return res.status(commitRes.status).json({
        success: false,
        error: `Failed to fetch latest commit details: ${errText}`,
      });
    }
    const commitData: any = await commitRes.json();
    const baseTreeSha = commitData?.tree?.sha;

    // Step 3: Build tree items for all updated workspace files
    const treeItems: Array<{ path: string; mode: string; type: string; content: string }> = [];
    for (const relPath of SYNCABLE_WORKSPACE_FILES) {
      const absPath = path.join(process.cwd(), relPath);
      if (fs.existsSync(absPath)) {
        treeItems.push({
          path: relPath,
          mode: "100644",
          type: "blob",
          content: fs.readFileSync(absPath, "utf-8"),
        });
      }
    }

    const treeRes = await fetch(`https://api.github.com/repos/${repo}/git/trees`, {
      method: "POST",
      headers: ghHeaders,
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeItems,
      }),
    });
    if (!treeRes.ok) {
      const errText = await treeRes.text();
      return res.status(treeRes.status).json({
        success: false,
        error: `Failed to create Git tree on GitHub: ${errText}`,
      });
    }
    const treeData: any = await treeRes.json();

    // Step 4: Create commit
    const newCommitRes = await fetch(`https://api.github.com/repos/${repo}/git/commits`, {
      method: "POST",
      headers: ghHeaders,
      body: JSON.stringify({
        message: commitMessage,
        tree: treeData.sha,
        parents: [latestCommitSha],
      }),
    });
    if (!newCommitRes.ok) {
      const errText = await newCommitRes.text();
      return res.status(newCommitRes.status).json({
        success: false,
        error: `Failed to create commit on GitHub: ${errText}`,
      });
    }
    const newCommitData: any = await newCommitRes.json();

    // Step 5: Update branch ref to point to new commit
    const updateRefRes = await fetch(
      `https://api.github.com/repos/${repo}/git/refs/heads/${branch}`,
      {
        method: "PATCH",
        headers: ghHeaders,
        body: JSON.stringify({
          sha: newCommitData.sha,
          force: false,
        }),
      }
    );
    if (!updateRefRes.ok) {
      const errText = await updateRefRes.text();
      return res.status(updateRefRes.status).json({
        success: false,
        error: `Failed to update branch ref '${branch}': ${errText}`,
      });
    }

    return res.json({
      success: true,
      repo,
      branch,
      commitSha: newCommitData.sha,
      commitUrl: newCommitData.html_url || `https://github.com/${repo}/commit/${newCommitData.sha}`,
      filesPushed: treeItems.map((t) => t.path),
    });
  } catch (err: any) {
    console.error("[GitHub Push Error]:", err);
    return res.status(500).json({
      success: false,
      error: err?.message || "Unexpected error while pushing to GitHub.",
    });
  }
});

// ============================================================================
// STANDALONE MODULE: Project Work Records (Isolated Tab: Project_Records)
// Does NOT modify /api/sheets or any existing store keys / sheet tabs.
// ============================================================================
const PROJECT_RECORDS_HEADERS = [
  "Sl. No.",
  "Name",
  "Enrollment Number",
  "Title of the Project",
  "Supervisor Name",
  "Date of Synopsis Approval Received (DD/MM/YYYY)",
  "Synopsis Given to Learner",
  "Final Project Submission",
  "Result",
  "Supervisor Remuneration",
  "Remarks",
  "Last Updated",
];

function resolveSafeProjectsScriptUrl(input?: string): string {
  if (!input || !String(input).trim()) return SCRIPT_URL;
  const trimmed = String(input).trim();
  if (/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec/.test(trimmed)) {
    return trimmed;
  }
  if (/^[A-Za-z0-9_-]{20,}$/.test(trimmed)) {
    return `https://script.google.com/macros/s/${trimmed}/exec`;
  }
  return SCRIPT_URL;
}

function normalizeProjectEnr(val: any): string {
  return String(val || "").trim().toUpperCase().replace(/\s+/g, "");
}

function formatServerIndianTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function mapRawProjectRow(row: any, fallbackIndex: number) {
  const slRaw = row?.slNo ?? row?.["Sl. No."] ?? fallbackIndex + 1;
  const slNum = Number(slRaw);
  return {
    slNo: Number.isFinite(slNum) && slNum > 0 ? slNum : fallbackIndex + 1,
    name: String(row?.name ?? row?.["Name"] ?? "").trim(),
    enrollmentNumber: normalizeProjectEnr(
      row?.enrollmentNumber ?? row?.["Enrollment Number"] ?? row?.enrollmentNo ?? ""
    ),
    projectTitle: String(row?.projectTitle ?? row?.["Title of the Project"] ?? "").trim(),
    supervisorName: String(row?.supervisorName ?? row?.["Supervisor Name"] ?? "").trim(),
    synopsisApprovalDate: String(
      row?.synopsisApprovalDate ??
        row?.["Date of Synopsis Approval Received (DD/MM/YYYY)"] ??
        ""
    ).trim(),
    synopsisGiven: String(
      row?.synopsisGiven ?? row?.["Synopsis Given to Learner"] ?? "Pending"
    ).trim() || "Pending",
    finalProjectSubmission: String(
      row?.finalProjectSubmission ?? row?.["Final Project Submission"] ?? "Pending"
    ).trim() || "Pending",
    result: String(row?.result ?? row?.["Result"] ?? "Pending").trim() || "Pending",
    supervisorRemuneration: String(
      row?.supervisorRemuneration ?? row?.["Supervisor Remuneration"] ?? "Pending"
    ).trim() || "Pending",
    remarks: String(row?.remarks ?? row?.["Remarks"] ?? "").trim(),
    lastUpdated: String(row?.lastUpdated ?? row?.["Last Updated"] ?? "").trim(),
    programmeCode: row?.programmeCode ? String(row.programmeCode).trim() : undefined,
    session: row?.session ? String(row.session).trim() : undefined,
  };
}

app.get("/api/projects", async (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  const baseUrl = resolveSafeProjectsScriptUrl(req.query.scriptUrl as string | undefined);
  const sep = baseUrl.includes("?") ? "&" : "?";
  const targetUrl = `${baseUrl}${sep}action=getProjects&_t=${Date.now()}`;

  const store = loadStore();
  const localRecords: any[] = Array.isArray(store.projectRecords) ? store.projectRecords : [];

  try {
    const remoteRes = await fetch(targetUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-cache, no-store, must-revalidate",
      },
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });

    const text = await remoteRes.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      return res.status(200).json({
        status: "fallback",
        remoteSynced: false,
        handlerMissing: true,
        sheetTab: "Project_Records",
        headers: PROJECT_RECORDS_HEADERS,
        message: "Apps Script returned non-JSON for action=getProjects. Using local Project_Records cache.",
        records: localRecords,
      });
    }

    const remoteRows =
      Array.isArray(json?.records)
        ? json.records
        : Array.isArray(json?.projects)
        ? json.projects
        : Array.isArray(json?.projectRecords)
        ? json.projectRecords
        : Array.isArray(json?.Project_Records)
        ? json.Project_Records
        : null;

    if (remoteRows !== null) {
      const normalizedRemote = remoteRows
        .map((r: any, idx: number) => mapRawProjectRow(r, idx))
        .filter((r: any) => r.enrollmentNumber || r.name);

      // Persist latest mirror in isolated store.projectRecords
      const freshStore = loadStore();
      freshStore.projectRecords = normalizedRemote;
      saveStore(freshStore);

      return res.json({
        status: "success",
        remoteSynced: true,
        handlerMissing: false,
        sheetTab: "Project_Records",
        headers: PROJECT_RECORDS_HEADERS,
        records: normalizedRemote,
      });
    }

    // Apps Script responded with JSON from default doGet (no getProjects handler yet)
    return res.status(200).json({
      status: "fallback",
      remoteSynced: false,
      handlerMissing: true,
      sheetTab: "Project_Records",
      headers: PROJECT_RECORDS_HEADERS,
      message:
        "Connected Apps Script does not expose action=getProjects yet. Deploy the Project_Records snippet to enable live Google Sheets sync.",
      records: localRecords,
    });
  } catch (err: any) {
    return res.status(200).json({
      status: "fallback",
      remoteSynced: false,
      handlerMissing: false,
      sheetTab: "Project_Records",
      headers: PROJECT_RECORDS_HEADERS,
      message: err?.message || "Could not reach Google Apps Script. Using local Project_Records cache.",
      records: localRecords,
    });
  }
});

app.post("/api/projects", async (req, res) => {
  const { scriptUrl, record } = req.body || {};
  const payloadRecord = record || req.body || {};

  const enrollmentNumber = normalizeProjectEnr(
    payloadRecord.enrollmentNumber ?? payloadRecord["Enrollment Number"]
  );
  const name = String(payloadRecord.name ?? payloadRecord["Name"] ?? "").trim();

  if (!enrollmentNumber || !name) {
    return res.status(400).json({
      status: "error",
      message: "Enrollment Number and Name are required.",
    });
  }

  const nowTs = formatServerIndianTimestamp();
  const store = loadStore();
  const existingList: any[] = Array.isArray(store.projectRecords) ? [...store.projectRecords] : [];
  const existingIdx = existingList.findIndex(
    (r) => normalizeProjectEnr(r.enrollmentNumber) === enrollmentNumber
  );

  const nextSlNo =
    existingIdx >= 0
      ? Number(existingList[existingIdx].slNo) || existingIdx + 1
      : existingList.reduce((max, r) => Math.max(max, Number(r.slNo) || 0), 0) + 1;

  const savedRecord = {
    slNo: nextSlNo,
    name,
    enrollmentNumber,
    projectTitle: String(payloadRecord.projectTitle ?? payloadRecord["Title of the Project"] ?? "").trim(),
    supervisorName: String(payloadRecord.supervisorName ?? payloadRecord["Supervisor Name"] ?? "").trim(),
    synopsisApprovalDate: String(
      payloadRecord.synopsisApprovalDate ??
        payloadRecord["Date of Synopsis Approval Received (DD/MM/YYYY)"] ??
        ""
    ).trim(),
    synopsisGiven: String(payloadRecord.synopsisGiven ?? "Pending").trim() || "Pending",
    finalProjectSubmission:
      String(payloadRecord.finalProjectSubmission ?? "Pending").trim() || "Pending",
    result: String(payloadRecord.result ?? "Pending").trim() || "Pending",
    supervisorRemuneration:
      String(payloadRecord.supervisorRemuneration ?? "Pending").trim() || "Pending",
    remarks: String(payloadRecord.remarks ?? "").trim(),
    lastUpdated: nowTs,
    programmeCode: payloadRecord.programmeCode ? String(payloadRecord.programmeCode).trim() : undefined,
    session: payloadRecord.session ? String(payloadRecord.session).trim() : undefined,
  };

  if (existingIdx >= 0) {
    existingList[existingIdx] = savedRecord;
  } else {
    existingList.push(savedRecord);
  }

  store.projectRecords = existingList;
  saveStore(store);

  const targetUrl = resolveSafeProjectsScriptUrl(scriptUrl);
  try {
    const remoteRes = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "saveProject",
        sheetTab: "Project_Records",
        record: savedRecord,
      }),
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });

    const text = await remoteRes.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      return res.status(200).json({
        status: "saved_local",
        remoteSynced: false,
        handlerMissing: true,
        operation: existingIdx >= 0 ? "updated" : "created",
        message: "Saved locally. Apps Script did not confirm action=saveProject yet.",
        record: savedRecord,
        records: existingList,
      });
    }

    const ok =
      json?.status === "success" &&
      (json?.sheetTab === "Project_Records" ||
        json?.action === "saveProject" ||
        Boolean(json?.record));

    if (ok) {
      const mergedRemoteRecord = json?.record
        ? mapRawProjectRow(json.record, savedRecord.slNo - 1)
        : savedRecord;
      if (existingIdx >= 0) {
        existingList[existingIdx] = mergedRemoteRecord;
      } else {
        existingList[existingList.length - 1] = mergedRemoteRecord;
      }
      store.projectRecords = existingList;
      saveStore(store);

      return res.json({
        status: "success",
        remoteSynced: true,
        handlerMissing: false,
        operation: existingIdx >= 0 ? "updated" : "created",
        message: `Project record ${existingIdx >= 0 ? "updated" : "saved"} in Project_Records.`,
        record: mergedRemoteRecord,
        records: existingList,
      });
    }

    return res.status(200).json({
      status: "saved_local",
      remoteSynced: false,
      handlerMissing: true,
      operation: existingIdx >= 0 ? "updated" : "created",
      message:
        json?.message ||
        "Saved locally. Add action=saveProject handler to Apps Script to sync to Project_Records.",
      record: savedRecord,
      records: existingList,
    });
  } catch (err: any) {
    return res.status(200).json({
      status: "saved_local",
      remoteSynced: false,
      handlerMissing: false,
      operation: existingIdx >= 0 ? "updated" : "created",
      message: `Saved locally (${err?.message || "network timeout"}). Will sync once Apps Script is reachable.`,
      record: savedRecord,
      records: existingList,
    });
  }
});

async function startServer() {
  // Vite development middleware or static production serving
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === "true" ? false : undefined,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`Server running at http://${HOST}:${PORT}`);
  });

  server.on("error", (err: any) => {
    if (err.code === "EADDRINUSE") {
      console.error(`[Server] Port ${PORT} is already in use.`);
    } else {
      console.error("[Server Error]", err);
    }
  });

  const shutdown = () => {
    console.log("[Server] Gracefully shutting down...");
    server.close(() => {
      process.exit(0);
    });
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  process.on("SIGUSR2", shutdown);
}

startServer();

