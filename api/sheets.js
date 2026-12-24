/**
 * Vercel Serverless Function Proxy for Google Apps Script Web App
 * Avoids CORS limitations, smoothly follows 302 redirects from script.google.com,
 * and strictly disables caching so all newly added rows in Google Sheets appear immediately.
 */

const DEFAULT_SCRIPT_URL =
  process.env.GOOGLE_APPS_SCRIPT_URL ||
  process.env.VITE_GOOGLE_APPS_SCRIPT_URL ||
  "https://script.google.com/macros/s/AKfycbwb-LmuQ2TiUQEGmdWKZAKd9jB9hxeIESL4i-F0h-NwSba8BEbdTaqhato_9aWeXlxy/exec";

function validateAppsScriptUrl(rawUrl) {
  if (!rawUrl) return DEFAULT_SCRIPT_URL;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return DEFAULT_SCRIPT_URL;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const parsed = new URL(trimmed);
      const allowedHosts = ["script.google.com", "script.googleusercontent.com"];
      if (parsed.protocol === "https:" && allowedHosts.includes(parsed.hostname.toLowerCase())) {
        return parsed.toString();
      }
      return DEFAULT_SCRIPT_URL;
    } catch {
      return DEFAULT_SCRIPT_URL;
    }
  }
  const safeId = trimmed.replace(/[^A-Za-z0-9_-]/g, "");
  return safeId ? `https://script.google.com/macros/s/${safeId}/exec` : DEFAULT_SCRIPT_URL;
}

function extractAppsScriptErrorMessage(rawText, httpStatus) {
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
  return stripped ? stripped.slice(0, 240) : `Google Apps Script returned HTTP ${httpStatus} non-JSON response.`;
}

export default async function handler(req, res) {
  // Set CORS headers
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS,PATCH,DELETE,POST,PUT");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version"
  );

  // Disable caching entirely across all proxies, CDNs, and browsers
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0, s-maxage=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Surrogate-Control", "no-store");

  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    const customUrl = req.query.scriptUrl
      ? String(req.query.scriptUrl)
      : (req.body && typeof req.body === "object" && req.body.scriptUrl ? String(req.body.scriptUrl) : null);
    const targetScriptUrl = validateAppsScriptUrl(customUrl);

    if (req.method === "GET") {
      // Forward all search query parameters with unique cache buster
      const urlObj = new URL(targetScriptUrl);
      Object.keys(req.query).forEach((key) => {
        if (key !== "scriptUrl") {
          urlObj.searchParams.set(key, String(req.query[key]));
        }
      });
      urlObj.searchParams.set("_cb", `${Date.now()}_${Math.random().toString(36).substring(2, 9)}`);

      const response = await fetch(urlObj.toString(), {
        method: "GET",
        headers: {
          Accept: "application/json",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
        },
        cache: "no-store",
        redirect: "follow",
        signal: AbortSignal.timeout(30000),
      });

      const responseText = await response.text();
      try {
        const json = JSON.parse(responseText);
        res.setHeader("Content-Type", "application/json");
        return res.status(200).json(json);
      } catch {
        return res.status(200).json({
          status: "error",
          saved: false,
          httpStatus: response.status,
          message: extractAppsScriptErrorMessage(responseText, response.status),
        });
      }
    }

    if (req.method === "POST") {
      const actionParam = req.query.action ? `?action=${encodeURIComponent(String(req.query.action))}` : "";
      const targetUrl = `${targetScriptUrl}${actionParam}`;

      const payload = typeof req.body === "string" ? req.body : JSON.stringify(req.body || {});
      let actionName = "UNKNOWN";
      try {
        const parsedBody = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
        actionName = parsedBody.action || "UNKNOWN";
      } catch {}

      const response = await fetch(targetUrl, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain;charset=utf-8",
          Accept: "application/json",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
        },
        body: payload,
        cache: "no-store",
        redirect: "follow",
        signal: AbortSignal.timeout(30000),
      });

      const responseText = await response.text();
      try {
        const json = JSON.parse(responseText);
        res.setHeader("Content-Type", "application/json");
        return res.status(200).json(json);
      } catch {
        return res.status(200).json({
          status: "error",
          action: actionName,
          saved: false,
          httpStatus: response.status,
          message: extractAppsScriptErrorMessage(responseText, response.status),
        });
      }
    }

    return res.status(405).json({ error: `Method ${req.method} not allowed` });
  } catch (error) {
    console.error("Vercel Serverless Sheets Proxy Error:", error);
    return res.status(500).json({
      status: "error",
      saved: false,
      error: "Failed to communicate with Google Apps Script backend",
      message: error.message || String(error),
    });
  }
}
