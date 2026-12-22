/**
 * Standalone Vercel Serverless Function Proxy for Project Work Records (Tab: Project_Records)
 * Completely isolated from /api/sheets.js and /api/health.js.
 * Always returns JSON (never raw HTML) for GET (action=getProjects) and POST (action=saveProject).
 */

const DEFAULT_SCRIPT_URL =
  process.env.GOOGLE_APPS_SCRIPT_URL ||
  process.env.VITE_GOOGLE_APPS_SCRIPT_URL ||
  "https://script.google.com/macros/s/AKfycbwb-LmuQ2TiUQEGmdWKZAKd9jB9hxeIESL4i-F0h-NwSba8BEbdTaqhato_9aWeXlxy/exec";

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

function resolveSafeScriptUrl(input) {
  if (!input || !String(input).trim()) return DEFAULT_SCRIPT_URL;
  const trimmed = String(input).trim();
  if (/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec/.test(trimmed)) {
    return trimmed;
  }
  if (/^[A-Za-z0-9_-]{20,}$/.test(trimmed)) {
    return `https://script.google.com/macros/s/${trimmed}/exec`;
  }
  return DEFAULT_SCRIPT_URL;
}

function normalizeEnr(val) {
  return String(val || "").trim().toUpperCase().replace(/\s+/g, "");
}

function formatIndianTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function mapRawProjectRow(row, fallbackIndex) {
  const slNum = Number(row?.slNo ?? row?.["Sl. No."] ?? fallbackIndex + 1);
  return {
    slNo: Number.isFinite(slNum) && slNum > 0 ? slNum : fallbackIndex + 1,
    name: String(row?.name ?? row?.["Name"] ?? "").trim(),
    enrollmentNumber: normalizeEnr(
      row?.enrollmentNumber ?? row?.["Enrollment Number"] ?? row?.enrollmentNo ?? ""
    ),
    projectTitle: String(row?.projectTitle ?? row?.["Title of the Project"] ?? "").trim(),
    supervisorName: String(row?.supervisorName ?? row?.["Supervisor Name"] ?? "").trim(),
    synopsisApprovalDate: String(
      row?.synopsisApprovalDate ??
        row?.["Date of Synopsis Approval Received (DD/MM/YYYY)"] ??
        ""
    ).trim(),
    synopsisGiven:
      String(row?.synopsisGiven ?? row?.["Synopsis Given to Learner"] ?? "Pending").trim() ||
      "Pending",
    finalProjectSubmission:
      String(row?.finalProjectSubmission ?? row?.["Final Project Submission"] ?? "Pending").trim() ||
      "Pending",
    result: String(row?.result ?? row?.["Result"] ?? "Pending").trim() || "Pending",
    supervisorRemuneration:
      String(row?.supervisorRemuneration ?? row?.["Supervisor Remuneration"] ?? "Pending").trim() ||
      "Pending",
    remarks: String(row?.remarks ?? row?.["Remarks"] ?? "").trim(),
    lastUpdated: String(row?.lastUpdated ?? row?.["Last Updated"] ?? "").trim(),
    programmeCode: row?.programmeCode ? String(row.programmeCode).trim() : undefined,
    session: row?.session ? String(row.session).trim() : undefined,
  };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS,POST");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version"
  );
  res.setHeader(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0, s-maxage=0"
  );
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    if (req.method === "GET") {
      const baseUrl = resolveSafeScriptUrl(req.query?.scriptUrl);
      const sep = baseUrl.includes("?") ? "&" : "?";
      const targetUrl = `${baseUrl}${sep}action=getProjects&_t=${Date.now()}`;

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
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        return res.status(200).json({
          status: "fallback",
          remoteSynced: false,
          handlerMissing: true,
          sheetTab: "Project_Records",
          headers: PROJECT_RECORDS_HEADERS,
          message:
            "Apps Script returned a non-JSON response for action=getProjects. Using locally saved Project_Records.",
          records: [],
        });
      }

      const remoteRows = Array.isArray(json?.records)
        ? json.records
        : Array.isArray(json?.projects)
        ? json.projects
        : Array.isArray(json?.projectRecords)
        ? json.projectRecords
        : Array.isArray(json?.Project_Records)
        ? json.Project_Records
        : null;

      if (remoteRows !== null) {
        const normalized = remoteRows
          .map((r, idx) => mapRawProjectRow(r, idx))
          .filter((r) => r.enrollmentNumber || r.name);

        return res.status(200).json({
          status: "success",
          remoteSynced: true,
          handlerMissing: false,
          sheetTab: "Project_Records",
          headers: PROJECT_RECORDS_HEADERS,
          records: normalized,
        });
      }

      return res.status(200).json({
        status: "fallback",
        remoteSynced: false,
        handlerMissing: true,
        sheetTab: "Project_Records",
        headers: PROJECT_RECORDS_HEADERS,
        message:
          "Connected Apps Script does not expose action=getProjects yet. Deploy the Project_Records snippet to enable live Google Sheets sync.",
        records: [],
      });
    }

    if (req.method === "POST") {
      const body =
        typeof req.body === "string"
          ? JSON.parse(req.body || "{}")
          : req.body || {};
      const payloadRecord = body.record || body;
      const enrollmentNumber = normalizeEnr(
        payloadRecord.enrollmentNumber ?? payloadRecord["Enrollment Number"]
      );
      const name = String(payloadRecord.name ?? payloadRecord["Name"] ?? "").trim();

      if (!enrollmentNumber || !name) {
        return res.status(400).json({
          status: "error",
          message: "Enrollment Number and Name are required.",
        });
      }

      const savedRecord = mapRawProjectRow(
        {
          ...payloadRecord,
          enrollmentNumber,
          name,
          lastUpdated: formatIndianTimestamp(),
        },
        0
      );

      const targetUrl = resolveSafeScriptUrl(body.scriptUrl || req.query?.scriptUrl);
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
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        return res.status(200).json({
          status: "saved_local",
          remoteSynced: false,
          handlerMissing: true,
          message:
            "Saved locally. Apps Script did not confirm action=saveProject yet.",
          record: savedRecord,
        });
      }

      const ok =
        json?.status === "success" &&
        (json?.sheetTab === "Project_Records" ||
          json?.action === "saveProject" ||
          Boolean(json?.record));

      if (ok) {
        const mergedRecord = json?.record
          ? mapRawProjectRow(json.record, savedRecord.slNo - 1)
          : savedRecord;
        return res.status(200).json({
          status: "success",
          remoteSynced: true,
          handlerMissing: false,
          operation: json?.operation === "updated" ? "updated" : "created",
          message: "Project record saved to Project_Records.",
          record: mergedRecord,
        });
      }

      return res.status(200).json({
        status: "saved_local",
        remoteSynced: false,
        handlerMissing: true,
        message:
          json?.message ||
          "Saved locally. Add action=saveProject handler to Apps Script to sync to Project_Records.",
        record: savedRecord,
      });
    }

    return res.status(405).json({
      status: "error",
      message: `Method ${req.method} not allowed`,
    });
  } catch (err) {
    return res.status(200).json({
      status: "fallback",
      remoteSynced: false,
      handlerMissing: false,
      sheetTab: "Project_Records",
      message:
        err?.message ||
        "Could not reach Google Apps Script. Using locally saved Project_Records.",
      records: [],
    });
  }
}
