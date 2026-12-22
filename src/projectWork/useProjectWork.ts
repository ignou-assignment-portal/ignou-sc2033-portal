import { useState, useEffect, useMemo, useCallback } from 'react';
import { ProjectWorkRecord } from './projectWorkTypes';
import {
  fetchProjectRecords,
  loadLocalProjectRecords,
  saveProjectRecord,
} from './projectWorkService';
import { computeProjectWorkStats } from './projectWorkUtils';

export interface ProjectWorkFilters {
  search: string;
  submission: string; // 'ALL' | FinalProjectSubmissionOption
  result: string; // 'ALL' | ProjectResultOption
  remuneration: string; // 'ALL' | SupervisorRemunerationOption
}

export const useProjectWork = (scriptUrl?: string) => {
  const [records, setRecords] = useState<ProjectWorkRecord[]>(() => loadLocalProjectRecords());
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [remoteSynced, setRemoteSynced] = useState<boolean>(false);
  const [handlerMissing, setHandlerMissing] = useState<boolean>(false);
  const [syncMessage, setSyncMessage] = useState<string>('');

  const [filters, setFilters] = useState<ProjectWorkFilters>({
    search: '',
    submission: 'ALL',
    result: 'ALL',
    remuneration: 'ALL',
  });

  const refreshRecords = useCallback(
    async (silent = false) => {
      if (silent) {
        setIsLoading(true);
      } else {
        setIsSyncing(true);
      }
      try {
        const res = await fetchProjectRecords(scriptUrl);
        setRecords(res.records);
        setRemoteSynced(res.remoteSynced);
        setHandlerMissing(res.handlerMissing);
        setSyncMessage(res.message || '');
      } finally {
        setIsLoading(false);
        setIsSyncing(false);
      }
    },
    [scriptUrl]
  );

  useEffect(() => {
    refreshRecords(true);
  }, [refreshRecords]);

  const upsertRecord = useCallback(
    async (record: ProjectWorkRecord) => {
      setIsSaving(true);
      try {
        const res = await saveProjectRecord(record, records, scriptUrl);
        setRecords(res.records);
        setRemoteSynced(res.remoteSynced);
        setHandlerMissing(res.handlerMissing);
        setSyncMessage(res.remoteSynced ? '' : res.message);
        return res;
      } finally {
        setIsSaving(false);
      }
    },
    [records, scriptUrl]
  );

  const summaryStats = useMemo(() => computeProjectWorkStats(records), [records]);

  const filteredRecords = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return records.filter((rec) => {
      if (filters.submission !== 'ALL' && rec.finalProjectSubmission !== filters.submission) {
        return false;
      }
      if (filters.result !== 'ALL' && rec.result !== filters.result) {
        return false;
      }
      if (filters.remuneration !== 'ALL' && rec.supervisorRemuneration !== filters.remuneration) {
        return false;
      }
      if (q) {
        const haystack = [
          rec.enrollmentNumber,
          rec.name,
          rec.projectTitle,
          rec.supervisorName,
          rec.remarks,
          rec.programmeCode || '',
          rec.session || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [records, filters]);

  const hasActiveFilters = Boolean(
    filters.search.trim() ||
      filters.submission !== 'ALL' ||
      filters.result !== 'ALL' ||
      filters.remuneration !== 'ALL'
  );

  const resetFilters = useCallback(() => {
    setFilters({
      search: '',
      submission: 'ALL',
      result: 'ALL',
      remuneration: 'ALL',
    });
  }, []);

  return {
    records,
    filteredRecords,
    summaryStats,
    filters,
    setFilters,
    hasActiveFilters,
    resetFilters,
    isLoading,
    isSyncing,
    isSaving,
    remoteSynced,
    handlerMissing,
    syncMessage,
    refreshRecords,
    upsertRecord,
  };
};
