import React, { useState, useRef, useMemo } from 'react';
import {
  Search,
  RefreshCw,
  Download,
  Printer,
  Plus,
  Edit3,
  X,
  Copy,
  Check,
  Code2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  SYNOPSIS_GIVEN_OPTIONS,
  FINAL_PROJECT_SUBMISSION_OPTIONS,
  PROJECT_RESULT_OPTIONS,
  SUPERVISOR_REMUNERATION_OPTIONS,
  ProjectWorkFormState,
  ProjectWorkRecord,
  SynopsisGivenOption,
  FinalProjectSubmissionOption,
  ProjectResultOption,
  SupervisorRemunerationOption,
  ReadOnlyLearnerMatch,
  PROJECT_RECORDS_SHEET_NAME,
} from './projectWorkTypes';
import {
  normalizeProjectEnrollment,
  lookupLearnerReadOnly,
  toIndianDate,
  indianDateToIso,
  formatIndianTimestamp,
  exportProjectRecordsToCsv,
} from './projectWorkUtils';
import { useProjectWork } from './useProjectWork';
import { ProjectWorkPrintModal } from './ProjectWorkPrintModal';
import { PROJECT_RECORDS_APPS_SCRIPT_SNIPPET } from './projectWorkAppsScript';

const createEmptyFormState = (): ProjectWorkFormState => ({
  name: '',
  enrollmentNumber: '',
  projectTitle: '',
  supervisorName: '',
  synopsisApprovalDateIso: '',
  synopsisGiven: 'Pending',
  finalProjectSubmission: 'Pending',
  result: 'Pending',
  supervisorRemuneration: 'Pending',
  remarks: '',
  programmeCode: undefined,
  session: undefined,
});

const getSubmissionColorClass = (status: FinalProjectSubmissionOption): string => {
  switch (status) {
    case 'Submitted':
      return 'text-emerald-700 font-semibold';
    case 'Not Submitted':
      return 'text-rose-700 font-semibold';
    default:
      return 'text-amber-700 font-medium';
  }
};

const getResultColorClass = (status: ProjectResultOption): string => {
  switch (status) {
    case 'Passed':
    case 'Completed':
      return 'text-emerald-700 font-semibold';
    case 'Failed':
      return 'text-rose-700 font-semibold';
    default:
      return 'text-amber-700 font-medium';
  }
};

const getRemunerationColorClass = (status: SupervisorRemunerationOption): string => {
  switch (status) {
    case 'Paid':
      return 'text-emerald-700 font-semibold';
    case 'Claim Submitted':
      return 'text-indigo-700 font-medium';
    case 'Not Applicable':
      return 'text-slate-500 font-normal';
    default:
      return 'text-amber-700 font-medium';
  }
};

const getSynopsisGivenColorClass = (status: SynopsisGivenOption): string => {
  switch (status) {
    case 'Yes':
      return 'text-emerald-700 font-semibold';
    case 'No':
      return 'text-slate-600 font-medium';
    default:
      return 'text-amber-700 font-medium';
  }
};

export const ProjectWorkView: React.FC = () => {
  // Strictly READ-ONLY reads from existing AppContext + existing PIN gate & toast
  const {
    studentRegistrations,
    allIntakes,
    allCourseEvaluations,
    customAppsScriptUrl,
    requireEditingAuth,
    settings,
    showToast,
  } = useApp();

  const {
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
  } = useProjectWork(customAppsScriptUrl);

  const [isFormOpen, setIsFormOpen] = useState<boolean>(true);
  const [form, setForm] = useState<ProjectWorkFormState>(createEmptyFormState);
  const [editingEnrollment, setEditingEnrollment] = useState<string | null>(null);
  const [lookupStatus, setLookupStatus] = useState<'idle' | 'found' | 'not-found'>('idle');
  const [lookupMatch, setLookupMatch] = useState<ReadOnlyLearnerMatch | null>(null);
  const [formError, setFormError] = useState<string>('');
  const [isPrintOpen, setIsPrintOpen] = useState<boolean>(false);
  const [isScriptModalOpen, setIsScriptModalOpen] = useState<boolean>(false);
  const [copiedSnippet, setCopiedSnippet] = useState<boolean>(false);

  const formSectionRef = useRef<HTMLDivElement | null>(null);
  const projectTitleInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const existingRecordForInput = useMemo(() => {
    const enr = normalizeProjectEnrollment(form.enrollmentNumber);
    if (!enr) return null;
    return records.find((r) => normalizeProjectEnrollment(r.enrollmentNumber) === enr) || null;
  }, [form.enrollmentNumber, records]);

  const filterDescription = useMemo(() => {
    const parts: string[] = [];
    if (filters.submission !== 'ALL') parts.push(`Submission: ${filters.submission}`);
    if (filters.result !== 'ALL') parts.push(`Result: ${filters.result}`);
    if (filters.remuneration !== 'ALL') parts.push(`Remuneration: ${filters.remuneration}`);
    if (filters.search.trim()) parts.push(`Search: "${filters.search.trim()}"`);
    return parts.length > 0 ? parts.join(' · ') : 'All Records';
  }, [filters]);

  const resetForm = () => {
    setForm(createEmptyFormState());
    setEditingEnrollment(null);
    setLookupStatus('idle');
    setLookupMatch(null);
    setFormError('');
  };

  /** Perform strictly READ-ONLY lookup across ALL loaded sessions */
  const handleFetchLearner = (rawValue?: string, silentIfEmpty = false) => {
    const enr = normalizeProjectEnrollment(rawValue ?? form.enrollmentNumber);
    if (!enr) {
      if (!silentIfEmpty) {
        setFormError('Enter an Enrollment Number to look up the learner.');
      }
      setLookupStatus('idle');
      setLookupMatch(null);
      return;
    }

    setFormError('');

    // Check if this Enrollment Number already exists in Project_Records (avoid duplicates)
    const existing = records.find(
      (r) => normalizeProjectEnrollment(r.enrollmentNumber) === enr
    );

    const match = lookupLearnerReadOnly(enr, {
      studentRegistrations,
      allIntakes,
      allCourseEvaluations,
    });

    if (match) {
      setLookupStatus('found');
      setLookupMatch(match);
    } else {
      setLookupStatus('not-found');
      setLookupMatch(null);
    }

    if (existing) {
      setEditingEnrollment(existing.enrollmentNumber);
      setForm({
        name: existing.name || match?.name || '',
        enrollmentNumber: existing.enrollmentNumber,
        projectTitle: existing.projectTitle,
        supervisorName: existing.supervisorName,
        synopsisApprovalDateIso: indianDateToIso(existing.synopsisApprovalDate),
        synopsisGiven: existing.synopsisGiven,
        finalProjectSubmission: existing.finalProjectSubmission,
        result: existing.result,
        supervisorRemuneration: existing.supervisorRemuneration,
        remarks: existing.remarks,
        programmeCode: existing.programmeCode || match?.programmeCode,
        session: existing.session || match?.session,
      });
      return;
    }

    setEditingEnrollment(null);
    setForm((prev) => ({
      ...prev,
      enrollmentNumber: enr,
      name: match ? match.name : prev.name,
      programmeCode: match?.programmeCode,
      session: match?.session,
    }));

    if (!match && !silentIfEmpty) {
      setTimeout(() => nameInputRef.current?.focus(), 0);
    }
  };

  const handleLoadRecordForEdit = (rec: ProjectWorkRecord) => {
    setIsFormOpen(true);
    setEditingEnrollment(rec.enrollmentNumber);
    setFormError('');

    const match = lookupLearnerReadOnly(rec.enrollmentNumber, {
      studentRegistrations,
      allIntakes,
      allCourseEvaluations,
    });
    if (match) {
      setLookupStatus('found');
      setLookupMatch(match);
    } else {
      setLookupStatus('idle');
      setLookupMatch(null);
    }

    setForm({
      name: rec.name,
      enrollmentNumber: rec.enrollmentNumber,
      projectTitle: rec.projectTitle,
      supervisorName: rec.supervisorName,
      synopsisApprovalDateIso: indianDateToIso(rec.synopsisApprovalDate),
      synopsisGiven: rec.synopsisGiven,
      finalProjectSubmission: rec.finalProjectSubmission,
      result: rec.result,
      supervisorRemuneration: rec.supervisorRemuneration,
      remarks: rec.remarks,
      programmeCode: rec.programmeCode || match?.programmeCode,
      session: rec.session || match?.session,
    });

    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => projectTitleInputRef.current?.focus(), 180);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEnr = normalizeProjectEnrollment(form.enrollmentNumber);
    const cleanName = form.name.trim();

    if (!cleanEnr) {
      setFormError('Enrollment Number is required.');
      return;
    }
    if (!cleanName) {
      setFormError('Learner Name is required. Fetch from records or enter manually.');
      return;
    }

    setFormError('');
    const isUpdate = Boolean(editingEnrollment || existingRecordForInput);
    const actionLabel = isUpdate
      ? `Update Project Record (${cleanEnr})`
      : `Add Project Record (${cleanEnr})`;

    // Confirmed choice: require existing operational PIN on save
    requireEditingAuth(
      actionLabel,
      async () => {
        const recordPayload: ProjectWorkRecord = {
          slNo: existingRecordForInput?.slNo || records.length + 1,
          name: cleanName,
          enrollmentNumber: cleanEnr,
          projectTitle: form.projectTitle.trim(),
          supervisorName: form.supervisorName.trim(),
          synopsisApprovalDate: form.synopsisApprovalDateIso
            ? toIndianDate(form.synopsisApprovalDateIso)
            : '',
          synopsisGiven: form.synopsisGiven,
          finalProjectSubmission: form.finalProjectSubmission,
          result: form.result,
          supervisorRemuneration: form.supervisorRemuneration,
          remarks: form.remarks.trim(),
          lastUpdated: formatIndianTimestamp(),
          programmeCode: form.programmeCode,
          session: form.session,
        };

        try {
          const res = await upsertRecord(recordPayload);
          showToast(
            res.remoteSynced
              ? `${res.operation === 'updated' ? 'Updated' : 'Saved'} ${cleanEnr} in ${PROJECT_RECORDS_SHEET_NAME}.`
              : `${res.operation === 'updated' ? 'Updated' : 'Saved'} ${cleanEnr} locally. ${res.handlerMissing ? 'Deploy Apps Script snippet to sync with Google Sheets.' : ''}`,
            res.remoteSynced ? 'success' : 'info'
          );
          resetForm();
        } catch (err: any) {
          setFormError(err?.message || 'Unable to save project record.');
          showToast(err?.message || 'Unable to save project record.', 'error');
        }
      },
      'Saving or updating a Project Work record requires operational PIN verification.'
    );
  };

  const handleExportCsv = () => {
    if (filteredRecords.length === 0) {
      showToast('No project records available to export.', 'warning');
      return;
    }
    exportProjectRecordsToCsv(filteredRecords);
    showToast(
      `Exported ${filteredRecords.length} project record${filteredRecords.length === 1 ? '' : 's'} to CSV.`,
      'success'
    );
  };

  const handleCopyScriptSnippet = async () => {
    try {
      await navigator.clipboard.writeText(PROJECT_RECORDS_APPS_SCRIPT_SNIPPET);
      setCopiedSnippet(true);
      showToast('Copied Project_Records Apps Script handlers.', 'success');
      setTimeout(() => setCopiedSnippet(false), 2500);
    } catch {
      showToast('Unable to copy automatically. Select and copy from the box below.', 'error');
    }
  };

  const kpiItems = [
    { label: 'Total Records', value: summaryStats.total, tone: 'text-slate-900' },
    {
      label: 'Synopsis Approvals',
      value: summaryStats.synopsisApprovalsReceived,
      tone: 'text-indigo-900',
    },
    { label: 'Synopsis Given', value: summaryStats.synopsisGiven, tone: 'text-slate-900' },
    {
      label: 'Final Submitted',
      value: summaryStats.finalSubmitted,
      tone: 'text-emerald-700',
    },
    {
      label: 'Results Declared',
      value: summaryStats.resultsDeclared,
      tone: 'text-emerald-700',
    },
    {
      label: 'Remuneration Paid',
      value: summaryStats.remunerationPaid,
      tone: 'text-slate-900',
    },
  ];

  const isUpdateMode = Boolean(editingEnrollment || existingRecordForInput);

  return (
    <div className="space-y-5">
      {/* Page Header (Single elevation, zero pill clusters) */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-medium text-slate-700">Standalone Module</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{PROJECT_RECORDS_SHEET_NAME}</span>
            <span aria-hidden="true">·</span>
            <span className={remoteSynced ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
              {remoteSynced ? 'Synced with Google Sheet' : 'Local Cache Mode'}
            </span>
          </div>
          <h2 className="text-xl font-bold text-slate-950 tracking-tight mt-1">
            Project Work Records
          </h2>
          <p className="text-xs text-slate-600 mt-0.5 max-w-2xl">
            Track synopsis approvals, final submissions, results, and supervisor remuneration in a dedicated tab without altering existing student or assignment records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => refreshRecords(false)}
            disabled={isSyncing}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Sync Sheet'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsScriptModalOpen(true)}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <Code2 className="w-3.5 h-3.5 text-slate-600" />
            <span>Apps Script</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRecords.length === 0}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => setIsPrintOpen(true)}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <Printer className="w-3.5 h-3.5 text-slate-600" />
            <span>Print Register</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsFormOpen((prev) => !prev);
            }}
            className="px-4 py-2 bg-indigo-950 hover:bg-indigo-900 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            {isFormOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{isFormOpen ? 'Hide Form' : 'Add Record'}</span>
          </button>
        </div>
      </div>

      {/* Non-blocking Google Sheets Handler Setup Notice */}
      {!remoteSynced && !isLoading && (handlerMissing || syncMessage) && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              {syncMessage ||
                'Entries are saved safely in this browser and local server cache. To sync live to the Project_Records Google Sheet tab, paste the additive Apps Script handlers.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsScriptModalOpen(true)}
            className="px-3 py-1.5 bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 rounded-lg font-semibold whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
          >
            View Setup Snippet
          </button>
        </div>
      )}

      {/* Compact 6-Metric Summary Strip (Flat hairline-divided strip, tabular figures) */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
        {kpiItems.map((item) => (
          <div key={item.label} className="px-4 py-3.5">
            <div className="text-[11px] font-medium text-slate-500">{item.label}</div>
            <div className={`text-2xl font-bold font-mono tabular-nums mt-0.5 ${item.tone}`}>
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {/* Collapsible Add / Edit Project Work Form */}
      {isFormOpen && (
        <div
          ref={formSectionRef}
          className="bg-white border border-slate-200 rounded-xl overflow-hidden scroll-mt-24"
        >
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {isUpdateMode ? 'Update Existing Project Record' : 'Add Project Work Record'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isUpdateMode
                  ? `Updating existing entry for Enrollment ${editingEnrollment || normalizeProjectEnrollment(form.enrollmentNumber)} (no duplicate row will be created).`
                  : 'Enter Enrollment Number to auto-fetch learner name from existing registered records (read-only across all loaded sessions).'}
              </p>
            </div>
            {isUpdateMode && (
              <button
                type="button"
                onClick={resetForm}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel Edit</span>
              </button>
            )}
          </div>

          <form onSubmit={handleFormSubmit} className="p-5 space-y-4">
            {formError && (
              <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{formError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              {/* Enrollment Number + Fetch Learner */}
              <div className="md:col-span-5">
                <label
                  htmlFor="pw-enrollment"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Enrollment Number <span className="text-rose-600">*</span>
                </label>
                <div className="flex items-stretch gap-2">
                  <input
                    id="pw-enrollment"
                    type="text"
                    value={form.enrollmentNumber}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm((prev) => ({ ...prev, enrollmentNumber: val }));
                      if (lookupStatus !== 'idle') {
                        setLookupStatus('idle');
                        setLookupMatch(null);
                      }
                    }}
                    onBlur={(e) => {
                      if (e.target.value.trim()) {
                        handleFetchLearner(e.target.value, true);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleFetchLearner();
                      }
                    }}
                    placeholder="e.g. 2350198421"
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 min-h-[40px]"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => handleFetchLearner()}
                    className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    Fetch Learner
                  </button>
                </div>

                {/* Lookup feedback (clean unboxed text with typographic separators) */}
                {lookupStatus === 'found' && lookupMatch && (
                  <div className="mt-1.5 text-[11px] text-emerald-700 flex flex-wrap items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Found in {lookupMatch.sourceLabel}</span>
                    {lookupMatch.programmeCode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-700">{lookupMatch.programmeCode}</span>
                      </>
                    )}
                    {lookupMatch.session && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-700">{lookupMatch.session}</span>
                      </>
                    )}
                  </div>
                )}
                {lookupStatus === 'not-found' && (
                  <div className="mt-1.5 text-[11px] text-amber-800 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                    <span>Not found in registered list — enter manually</span>
                  </div>
                )}
              </div>

              {/* Learner Name */}
              <div className="md:col-span-4">
                <label
                  htmlFor="pw-name"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Name <span className="text-rose-600">*</span>
                </label>
                <input
                  id="pw-name"
                  ref={nameInputRef}
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="Auto-filled or enter learner name"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 min-h-[40px]"
                  required
                />
                {(form.programmeCode || form.session) && (
                  <div className="mt-1.5 text-[11px] text-slate-500">
                    {form.programmeCode && <span className="font-mono">{form.programmeCode}</span>}
                    {form.programmeCode && form.session && <span className="mx-1.5" aria-hidden="true">·</span>}
                    {form.session && <span>{form.session}</span>}
                  </div>
                )}
              </div>

              {/* Date of Synopsis Approval Received (DD/MM/YYYY) */}
              <div className="md:col-span-3">
                <label
                  htmlFor="pw-synopsis-date"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Synopsis Approval Date
                </label>
                <input
                  id="pw-synopsis-date"
                  type="date"
                  value={form.synopsisApprovalDateIso}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, synopsisApprovalDateIso: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 min-h-[40px]"
                />
                <div className="mt-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
                  {form.synopsisApprovalDateIso
                    ? `Stored as: ${toIndianDate(form.synopsisApprovalDateIso)}`
                    : 'Format: DD/MM/YYYY'}
                </div>
              </div>

              {/* Title of the Project */}
              <div className="md:col-span-8">
                <label
                  htmlFor="pw-title"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Title of the Project
                </label>
                <input
                  id="pw-title"
                  ref={projectTitleInputRef}
                  type="text"
                  value={form.projectTitle}
                  onChange={(e) => setForm((prev) => ({ ...prev, projectTitle: e.target.value }))}
                  placeholder="Enter full approved project / dissertation title"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 min-h-[40px]"
                />
              </div>

              {/* Supervisor Name */}
              <div className="md:col-span-4">
                <label
                  htmlFor="pw-supervisor"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Supervisor Name
                </label>
                <input
                  id="pw-supervisor"
                  type="text"
                  value={form.supervisorName}
                  onChange={(e) => setForm((prev) => ({ ...prev, supervisorName: e.target.value }))}
                  placeholder="Approved guide / supervisor name"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 min-h-[40px]"
                />
              </div>

              {/* Dropdown: Synopsis Given to Learner */}
              <div className="md:col-span-3">
                <label
                  htmlFor="pw-synopsis-given"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Synopsis Given to Learner
                </label>
                <select
                  id="pw-synopsis-given"
                  value={form.synopsisGiven}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      synopsisGiven: e.target.value as SynopsisGivenOption,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 min-h-[40px] cursor-pointer"
                >
                  {SYNOPSIS_GIVEN_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              {/* Dropdown: Final Project Submission */}
              <div className="md:col-span-3">
                <label
                  htmlFor="pw-submission"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Final Project Submission
                </label>
                <select
                  id="pw-submission"
                  value={form.finalProjectSubmission}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      finalProjectSubmission: e.target.value as FinalProjectSubmissionOption,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 min-h-[40px] cursor-pointer"
                >
                  {FINAL_PROJECT_SUBMISSION_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              {/* Dropdown: Result */}
              <div className="md:col-span-3">
                <label
                  htmlFor="pw-result"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Result
                </label>
                <select
                  id="pw-result"
                  value={form.result}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      result: e.target.value as ProjectResultOption,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 min-h-[40px] cursor-pointer"
                >
                  {PROJECT_RESULT_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              {/* Dropdown: Supervisor Remuneration */}
              <div className="md:col-span-3">
                <label
                  htmlFor="pw-remuneration"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Supervisor Remuneration
                </label>
                <select
                  id="pw-remuneration"
                  value={form.supervisorRemuneration}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      supervisorRemuneration: e.target.value as SupervisorRemunerationOption,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 min-h-[40px] cursor-pointer"
                >
                  {SUPERVISOR_REMUNERATION_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              {/* Remarks */}
              <div className="md:col-span-12">
                <label
                  htmlFor="pw-remarks"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Remarks
                </label>
                <input
                  id="pw-remarks"
                  type="text"
                  value={form.remarks}
                  onChange={(e) => setForm((prev) => ({ ...prev, remarks: e.target.value }))}
                  placeholder="Optional remarks, viva notes, dispatch reference, or claim details"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 min-h-[40px]"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500">
                Operational PIN verification is required when saving or updating records.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 min-h-[40px]"
                >
                  Clear
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-indigo-950 hover:bg-indigo-900 text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  {isSaving
                    ? 'Saving...'
                    : isUpdateMode
                    ? 'Update Record'
                    : 'Save Record'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Search, Filter & Project Records Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Toolbar */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/50">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
              placeholder="Search enrollment, learner, project title, supervisor..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[40px]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by Final Project Submission"
              value={filters.submission}
              onChange={(e) => setFilters((prev) => ({ ...prev, submission: e.target.value }))}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[40px] cursor-pointer"
            >
              <option value="ALL">Submission: All</option>
              {FINAL_PROJECT_SUBMISSION_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by Result"
              value={filters.result}
              onChange={(e) => setFilters((prev) => ({ ...prev, result: e.target.value }))}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[40px] cursor-pointer"
            >
              <option value="ALL">Result: All</option>
              {PROJECT_RESULT_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by Supervisor Remuneration"
              value={filters.remuneration}
              onChange={(e) => setFilters((prev) => ({ ...prev, remuneration: e.target.value }))}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[40px] cursor-pointer"
            >
              <option value="ALL">Remuneration: All</option>
              {SUPERVISOR_REMUNERATION_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 min-h-[40px]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Table Body */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Sl. No.</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Enrollment No.</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Name</th>
                <th className="py-2.5 px-3 font-semibold min-w-[200px]">Title of the Project</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Supervisor Name</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">
                  Synopsis Approval (DD/MM/YYYY)
                </th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Synopsis Given</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Final Submission</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Result</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Remuneration</th>
                <th className="py-2.5 px-3 font-semibold min-w-[140px]">Remarks</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Last Updated</th>
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={`skeleton-${idx}`} className="h-[44px]">
                    {Array.from({ length: 13 }).map((__, colIdx) => (
                      <td key={colIdx} className="px-3 py-2.5">
                        <div className="h-3.5 bg-slate-100 rounded animate-pulse w-full max-w-[110px]" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={13} className="px-5 py-12 text-center">
                    <div className="max-w-md mx-auto space-y-2">
                      <p className="text-sm font-semibold text-slate-900">
                        {records.length === 0
                          ? 'No project work records yet'
                          : 'No records match your current filters'}
                      </p>
                      <p className="text-xs text-slate-500">
                        {records.length === 0
                          ? 'Enter an Enrollment Number above to fetch learner details and log the first entry into Project_Records.'
                          : 'Try clearing the search query or resetting one of the status dropdown filters.'}
                      </p>
                      <div className="pt-2">
                        {records.length === 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setIsFormOpen(true);
                              formSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="px-4 py-2 bg-indigo-950 hover:bg-indigo-900 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer min-h-[40px]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Log First Entry</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={resetFilters}
                            className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer min-h-[40px]"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Reset Filters</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => {
                  const isBeingEdited = editingEnrollment === rec.enrollmentNumber;
                  return (
                    <tr
                      key={`${rec.enrollmentNumber}-${rec.slNo}`}
                      className={`transition-colors ${
                        isBeingEdited ? 'bg-indigo-50/50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                        {rec.slNo}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {rec.enrollmentNumber}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-medium text-slate-900">{rec.name}</div>
                        {(rec.programmeCode || rec.session) && (
                          <div className="text-[11px] text-slate-500">
                            {rec.programmeCode && <span className="font-mono">{rec.programmeCode}</span>}
                            {rec.programmeCode && rec.session && <span className="mx-1" aria-hidden="true">·</span>}
                            {rec.session && <span>{rec.session}</span>}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 leading-snug">
                        {rec.projectTitle || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {rec.supervisorName || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {rec.synopsisApprovalDate || '—'}
                      </td>
                      <td className={`py-2.5 px-3 whitespace-nowrap ${getSynopsisGivenColorClass(rec.synopsisGiven)}`}>
                        {rec.synopsisGiven}
                      </td>
                      <td className={`py-2.5 px-3 whitespace-nowrap ${getSubmissionColorClass(rec.finalProjectSubmission)}`}>
                        {rec.finalProjectSubmission}
                      </td>
                      <td className={`py-2.5 px-3 whitespace-nowrap ${getResultColorClass(rec.result)}`}>
                        {rec.result}
                      </td>
                      <td className={`py-2.5 px-3 whitespace-nowrap ${getRemunerationColorClass(rec.supervisorRemuneration)}`}>
                        {rec.supervisorRemuneration}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 leading-snug">
                        {rec.remarks || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                        {rec.lastUpdated || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleLoadRecordForEdit(rec)}
                          className="px-2.5 py-1.5 bg-white hover:bg-indigo-50 text-indigo-900 border border-slate-300 hover:border-indigo-300 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Quiet Table Footer */}
        <div className="px-5 py-2.5 border-t border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="font-mono tabular-nums">
            Showing {filteredRecords.length} of {records.length} record{records.length === 1 ? '' : 's'}
          </span>
          <span>Target Google Sheet Tab: {PROJECT_RECORDS_SHEET_NAME} · Read-only learner lookup</span>
        </div>
      </div>

      {/* Apps Script Setup Drawer / Modal */}
      {isScriptModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Apps Script Setup for Project_Records"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-950">
                  Apps Script Handlers for Project_Records
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Paste these additive functions into your existing Google Apps Script without altering any existing tabs or handlers. Supports <span className="font-mono">action=getProjects</span> and <span className="font-mono">action=saveProject</span>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsScriptModalOpen(false)}
                className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
                aria-label="Close setup snippet"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
              <span>
                1. Paste snippet · 2. Add the 2 routing lines at the top of <span className="font-mono">doGet</span> and <span className="font-mono">doPost</span> · 3. Deploy new version
              </span>
              <button
                type="button"
                onClick={handleCopyScriptSnippet}
                className="px-3.5 py-1.5 bg-indigo-950 hover:bg-indigo-900 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedSnippet ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedSnippet ? 'Copied' : 'Copy Code'}</span>
              </button>
            </div>

            <div className="p-5 overflow-auto bg-slate-950 text-slate-100">
              <pre className="text-[11px] font-mono leading-relaxed whitespace-pre">
                {PROJECT_RECORDS_APPS_SCRIPT_SNIPPET}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* Printable Register Modal */}
      <ProjectWorkPrintModal
        isOpen={isPrintOpen}
        onClose={() => setIsPrintOpen(false)}
        records={filteredRecords}
        institutionName={settings?.institutionName || 'IGNOU Study Centre SC-2033'}
        centreCode={settings?.centreCode || 'SC-2033'}
        regionalCentreCode={settings?.regionalCentreCode || ''}
        coordinatorName={settings?.coordinatorName || ''}
        filterDescription={filterDescription}
      />
    </div>
  );
};
