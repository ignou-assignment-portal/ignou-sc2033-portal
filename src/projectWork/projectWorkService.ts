import { ProjectWorkRecord } from './projectWorkTypes';
import {
  formatIndianTimestamp,
  normalizeProjectEnrollment,
  normalizeProjectRecord,
} from './projectWorkUtils';
import { SCRIPT_URL } from '../services/sheetsService';

const STORAGE_KEY = 'ignou_sc2033_project_records_v1';

export const loadLocalProjectRecords = (): ProjectWorkRecord[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item, idx) => normalizeProjectRecord(item, idx));
  } catch {
    return [];
  }
};

export const saveLocalProjectRecords = (records: ProjectWorkRecord[]): void => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors safely
  }
};

export interface FetchProjectsResult {
  records: ProjectWorkRecord[];
  remoteSynced: boolean;
  handlerMissing: boolean;
  message?: string;
}

export interface SaveProjectResult {
  record: ProjectWorkRecord;
  records: ProjectWorkRecord[];
  operation: 'created' | 'updated';
  remoteSynced: boolean;
  handlerMissing: boolean;
  message: string;
}

/** Upsert a record into an array by normalized Enrollment Number */
const upsertLocalArray = (
  list: ProjectWorkRecord[],
  incoming: ProjectWorkRecord
): { records: ProjectWorkRecord[]; saved: ProjectWorkRecord; operation: 'created' | 'updated' } => {
  const enr = normalizeProjectEnrollment(incoming.enrollmentNumber);
  const idx = list.findIndex((r) => normalizeProjectEnrollment(r.enrollmentNumber) === enr);
  const nextList = [...list];
  const nowTs = formatIndianTimestamp();

  if (idx >= 0) {
    const saved: ProjectWorkRecord = {
      ...incoming,
      slNo: nextList[idx].slNo || idx + 1,
      enrollmentNumber: enr,
      lastUpdated: incoming.lastUpdated || nowTs,
    };
    nextList[idx] = saved;
    return { records: nextList, saved, operation: 'updated' };
  }

  const nextSl = list.reduce((max, r) => Math.max(max, Number(r.slNo) || 0), 0) + 1;
  const saved: ProjectWorkRecord = {
    ...incoming,
    slNo: nextSl,
    enrollmentNumber: enr,
    lastUpdated: incoming.lastUpdated || nowTs,
  };
  nextList.push(saved);
  return { records: nextList, saved, operation: 'created' };
};

/**
 * Safely parse a fetch Response body as JSON.
 * Never throws SyntaxError on HTML SPA fallbacks (e.g. "<!doctype html>...").
 */
const safeParseJsonResponse = async (
  res: Response
): Promise<{ ok: true; data: any } | { ok: false; isHtml: boolean }> => {
  let text = '';
  try {
    text = await res.text();
  } catch {
    return { ok: false, isHtml: false };
  }

  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, isHtml: false };
  }

  const looksHtml =
    /^<!doctype\s+html/i.test(trimmed) ||
    /^<html[\s>]/i.test(trimmed) ||
    trimmed.startsWith('<');

  if (looksHtml) {
    return { ok: false, isHtml: true };
  }

  try {
    return { ok: true, data: JSON.parse(trimmed) };
  } catch {
    return { ok: false, isHtml: false };
  }
};

const resolveDirectScriptUrl = (scriptUrl?: string): string => {
  const candidate = (scriptUrl || '').trim();
  if (/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec/.test(candidate)) {
    return candidate;
  }
  if (/^[A-Za-z0-9_-]{20,}$/.test(candidate)) {
    return `https://script.google.com/macros/s/${candidate}/exec`;
  }
  return SCRIPT_URL;
};

const extractRemoteRows = (json: any): any[] | null => {
  if (Array.isArray(json?.records)) return json.records;
  if (Array.isArray(json?.projects)) return json.projects;
  if (Array.isArray(json?.projectRecords)) return json.projectRecords;
  if (Array.isArray(json?.Project_Records)) return json.Project_Records;
  return null;
};

const mergeLocalWithFallback = (
  serverRecords: ProjectWorkRecord[],
  localCache: ProjectWorkRecord[]
): ProjectWorkRecord[] => {
  let merged = [...serverRecords];
  for (const loc of localCache) {
    const exists = merged.some(
      (m) =>
        normalizeProjectEnrollment(m.enrollmentNumber) ===
        normalizeProjectEnrollment(loc.enrollmentNumber)
    );
    if (!exists) {
      merged = upsertLocalArray(merged, loc).records;
    }
  }
  return merged;
};

/** Direct Apps Script GET fallback when /api/projects proxy is unavailable or serves SPA HTML */
const fetchProjectsDirectFromAppsScript = async (
  localCache: ProjectWorkRecord[],
  scriptUrl?: string
): Promise<FetchProjectsResult> => {
  const baseUrl = resolveDirectScriptUrl(scriptUrl);
  const sep = baseUrl.includes('?') ? '&' : '?';
  const targetUrl = `${baseUrl}${sep}action=getProjects&_t=${Date.now()}`;

  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });

    const parsed = await safeParseJsonResponse(res);
    if (!parsed.ok) {
      return {
        records: localCache,
        remoteSynced: false,
        handlerMissing: true,
        message:
          'Connected Apps Script does not expose action=getProjects yet. Entries are saved locally — deploy the Project_Records snippet to sync with Google Sheets.',
      };
    }

    const rows = extractRemoteRows(parsed.data);
    if (rows !== null) {
      const normalized = rows
        .map((r: any, idx: number) => normalizeProjectRecord(r, idx))
        .filter((r) => r.enrollmentNumber || r.name);
      saveLocalProjectRecords(normalized);
      return {
        records: normalized,
        remoteSynced: true,
        handlerMissing: false,
      };
    }

    return {
      records: localCache,
      remoteSynced: false,
      handlerMissing: true,
      message:
        'Connected Apps Script does not expose action=getProjects yet. Deploy the Project_Records snippet to enable live Google Sheets sync.',
    };
  } catch {
    return {
      records: localCache,
      remoteSynced: false,
      handlerMissing: false,
      message:
        'Live Google Sheets sync is currently unavailable. Showing locally saved Project_Records.',
    };
  }
};

/** Direct Apps Script POST fallback when /api/projects proxy is unavailable or serves SPA HTML */
const saveProjectDirectToAppsScript = async (
  optimistic: { records: ProjectWorkRecord[]; saved: ProjectWorkRecord; operation: 'created' | 'updated' },
  scriptUrl?: string
): Promise<SaveProjectResult> => {
  const targetUrl = resolveDirectScriptUrl(scriptUrl);
  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'saveProject',
        sheetTab: 'Project_Records',
        record: optimistic.saved,
      }),
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });

    const parsed = await safeParseJsonResponse(res);
    if (!parsed.ok) {
      return {
        record: optimistic.saved,
        records: optimistic.records,
        operation: optimistic.operation,
        remoteSynced: false,
        handlerMissing: true,
        message:
          'Saved locally. Add the action=saveProject handler to Apps Script to sync to Project_Records.',
      };
    }

    const json = parsed.data;
    const ok =
      json?.status === 'success' &&
      (json?.sheetTab === 'Project_Records' ||
        json?.action === 'saveProject' ||
        Boolean(json?.record));

    if (ok) {
      const returnedRecord = json?.record
        ? normalizeProjectRecord(json.record, optimistic.saved.slNo - 1)
        : optimistic.saved;
      const mergedList = upsertLocalArray(optimistic.records, returnedRecord).records;
      saveLocalProjectRecords(mergedList);
      return {
        record: returnedRecord,
        records: mergedList,
        operation: json?.operation === 'updated' ? 'updated' : optimistic.operation,
        remoteSynced: true,
        handlerMissing: false,
        message: `Project record ${optimistic.operation === 'updated' ? 'updated' : 'saved'} in Project_Records.`,
      };
    }

    return {
      record: optimistic.saved,
      records: optimistic.records,
      operation: optimistic.operation,
      remoteSynced: false,
      handlerMissing: true,
      message:
        json?.message ||
        'Saved locally. Add the action=saveProject handler to Apps Script to sync to Project_Records.',
    };
  } catch {
    return {
      record: optimistic.saved,
      records: optimistic.records,
      operation: optimistic.operation,
      remoteSynced: false,
      handlerMissing: false,
      message:
        'Saved locally. Remote Google Sheets sync will resume once Apps Script is reachable.',
    };
  }
};

export const fetchProjectRecords = async (scriptUrl?: string): Promise<FetchProjectsResult> => {
  const localCache = loadLocalProjectRecords();
  const qs = new URLSearchParams({ action: 'getProjects', _t: String(Date.now()) });
  if (scriptUrl && scriptUrl.trim()) {
    qs.set('scriptUrl', scriptUrl.trim());
  }

  try {
    const res = await fetch(`/api/projects?${qs.toString()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      return await fetchProjectsDirectFromAppsScript(localCache, scriptUrl);
    }

    const parsed = await safeParseJsonResponse(res);
    if (!parsed.ok) {
      // Proxy route returned HTML (e.g., SPA fallback on static hosting) — fall back directly to Apps Script
      return await fetchProjectsDirectFromAppsScript(localCache, scriptUrl);
    }

    const json = parsed.data;
    const serverRecords: ProjectWorkRecord[] = Array.isArray(json?.records)
      ? json.records.map((r: any, idx: number) => normalizeProjectRecord(r, idx))
      : [];

    if (json?.remoteSynced) {
      saveLocalProjectRecords(serverRecords);
      return {
        records: serverRecords,
        remoteSynced: true,
        handlerMissing: false,
      };
    }

    const merged = mergeLocalWithFallback(serverRecords, localCache);
    saveLocalProjectRecords(merged);

    return {
      records: merged,
      remoteSynced: false,
      handlerMissing: Boolean(json?.handlerMissing),
      message: json?.message,
    };
  } catch {
    return await fetchProjectsDirectFromAppsScript(localCache, scriptUrl);
  }
};

export const saveProjectRecord = async (
  record: ProjectWorkRecord,
  currentRecords: ProjectWorkRecord[],
  scriptUrl?: string
): Promise<SaveProjectResult> => {
  const optimistic = upsertLocalArray(currentRecords, {
    ...record,
    lastUpdated: formatIndianTimestamp(),
  });
  saveLocalProjectRecords(optimistic.records);

  try {
    const res = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'saveProject',
        scriptUrl: scriptUrl && scriptUrl.trim() ? scriptUrl.trim() : undefined,
        record: optimistic.saved,
      }),
    });

    if (!res.ok) {
      if (res.status === 400) {
        const errParsed = await safeParseJsonResponse(res);
        throw new Error(
          errParsed.ok && errParsed.data?.message
            ? errParsed.data.message
            : 'Invalid project record data.'
        );
      }
      return await saveProjectDirectToAppsScript(optimistic, scriptUrl);
    }

    const parsed = await safeParseJsonResponse(res);
    if (!parsed.ok) {
      // Proxy route returned HTML (e.g., SPA fallback) — fall back directly to Apps Script
      return await saveProjectDirectToAppsScript(optimistic, scriptUrl);
    }

    const json = parsed.data;
    const returnedRecord: ProjectWorkRecord = json?.record
      ? normalizeProjectRecord(json.record, optimistic.saved.slNo - 1)
      : optimistic.saved;
    const returnedList: ProjectWorkRecord[] = Array.isArray(json?.records)
      ? json.records.map((r: any, idx: number) => normalizeProjectRecord(r, idx))
      : upsertLocalArray(optimistic.records, returnedRecord).records;

    saveLocalProjectRecords(returnedList);

    return {
      record: returnedRecord,
      records: returnedList,
      operation: json?.operation === 'updated' ? 'updated' : optimistic.operation,
      remoteSynced: Boolean(json?.remoteSynced),
      handlerMissing: Boolean(json?.handlerMissing),
      message:
        json?.message ||
        `Project record ${optimistic.operation === 'updated' ? 'updated' : 'saved'}.`,
    };
  } catch (err: any) {
    if (err?.message && /required|invalid/i.test(err.message)) {
      throw err;
    }
    return await saveProjectDirectToAppsScript(optimistic, scriptUrl);
  }
};
