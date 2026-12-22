import { ProjectWorkRecord } from './projectWorkTypes';
import {
  formatIndianTimestamp,
  normalizeProjectEnrollment,
  normalizeProjectRecord,
} from './projectWorkUtils';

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
      return {
        records: localCache,
        remoteSynced: false,
        handlerMissing: false,
        message: 'Could not load from server proxy. Showing locally saved records.',
      };
    }

    const json = await res.json();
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

    // Merge server fallback with browser localStorage safely by Enrollment Number
    let merged = [...serverRecords];
    for (const loc of localCache) {
      const exists = merged.some(
        (m) => normalizeProjectEnrollment(m.enrollmentNumber) === normalizeProjectEnrollment(loc.enrollmentNumber)
      );
      if (!exists) {
        merged = upsertLocalArray(merged, loc).records;
      }
    }
    saveLocalProjectRecords(merged);

    return {
      records: merged,
      remoteSynced: false,
      handlerMissing: Boolean(json?.handlerMissing),
      message: json?.message,
    };
  } catch (err: any) {
    return {
      records: localCache,
      remoteSynced: false,
      handlerMissing: false,
      message: err?.message || 'Offline — displaying locally saved records.',
    };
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
      const errBody = await res.json().catch(() => ({}));
      if (res.status === 400) {
        throw new Error(errBody?.message || 'Invalid project record data.');
      }
      return {
        record: optimistic.saved,
        records: optimistic.records,
        operation: optimistic.operation,
        remoteSynced: false,
        handlerMissing: false,
        message: 'Saved locally. Remote sync will resume once server is reachable.',
      };
    }

    const json = await res.json();
    const returnedList: ProjectWorkRecord[] = Array.isArray(json?.records)
      ? json.records.map((r: any, idx: number) => normalizeProjectRecord(r, idx))
      : optimistic.records;
    const returnedRecord: ProjectWorkRecord = json?.record
      ? normalizeProjectRecord(json.record, optimistic.saved.slNo - 1)
      : optimistic.saved;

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
    if (err?.message === 'Invalid project record data.') {
      throw err;
    }
    return {
      record: optimistic.saved,
      records: optimistic.records,
      operation: optimistic.operation,
      remoteSynced: false,
      handlerMissing: false,
      message: `Saved locally (${err?.message || 'network unavailable'}).`,
    };
  }
};
