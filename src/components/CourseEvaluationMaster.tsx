import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useApp, norm } from '../context/AppContext';
import { CourseEvaluationRecord, Evaluator } from '../types';
import { calculateIGNOUGrade, formatDate, areCourseCodesEqual } from '../utils/helpers';
import { SCRIPT_URL } from '../services/sheetsService';
import { CoordinatorPinChallengeModal } from './CoordinatorPinChallengeModal';
import { StatusHistoryModal } from './StatusHistoryModal';
import { ReallotEvaluatorModal, ReallotModalMode } from './ReallotEvaluatorModal';
import {
  Layers,
  Award,
  CheckCircle2,
  Lock,
  Unlock,
  UserCheck,
  Search,
  Filter,
  ShieldCheck,
  ShieldAlert,
  AlertCircle,
  FileCheck2,
  Printer,
  ChevronDown,
  ChevronRight,
  ArrowRight,
  UserX,
  Sparkles,
  Info,
  Clock,
  Stamp,
  ArrowUpDown,
  BookOpen,
  RefreshCw,
  History,
  Wrench,
  AlertTriangle,
  Check,
  X,
  Download,
  Upload,
  GraduationCap,
  RotateCcw,
} from 'lucide-react';

interface CourseEvaluationMasterProps {
  onNavigateToSedAwardSheets?: () => void;
}

export const CourseEvaluationMaster: React.FC<CourseEvaluationMasterProps> = ({
  onNavigateToSedAwardSheets,
}) => {
  const {
    currentSession,
    courseLedger,
    setCourseLedger,
    sessionCourseEvaluations,
    allCourseEvaluations,
    evaluators,
    allotEvaluatorToEvaluations,
    updateEvaluationMarks,
    toggleLockMarks,
    batchLockMarks,
    getStatusHistoryForEvaluation,
    isAdmin,
    currentRole,
    settings,
    isSyncingSheets,
    syncGoogleSheets,
    isSyncingEvaluators,
    syncEvaluatorsDirectory,
    showToast,
    canPerformOperation,
    requireEditingAuth,
    resyncAllAllottedEvaluatorsToSheets,
    repairAndRealignCourseLedger,
    pullFromSheets,
    isPullingSheets,
    pushToSheets,
    isPushingSheets,
    lastSheetSync,
  } = useApp();

  const [isResyncingLedger, setIsResyncingLedger] = useState(false);
  const [isRepairModalOpen, setIsRepairModalOpen] = useState(false);
  const [isRepairingLedger, setIsRepairingLedger] = useState(false);
  const [repairResult, setRepairResult] = useState<{
    repairedCount: number;
    totalCount: number;
    message: string;
  } | null>(null);

  // Status History Modal State
  const [historyTargetRecord, setHistoryTargetRecord] = useState<CourseEvaluationRecord | null>(null);

  // Per-script Google Sheets marks save confirmation state & debounce timers
  const [marksSaveState, setMarksSaveState] = useState<
    Record<string, { status: 'saving' | 'saved' | 'error'; message?: string }>
  >({});
  const marksTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const latestMarksRef = useRef<Record<string, number | null>>({});

  useEffect(() => {
    return () => {
      Object.values(marksTimersRef.current).forEach((t) => clearTimeout(t));
    };
  }, []);

  // Re-allot / Transfer Academic Counsellor Modal State
  const [reallotModal, setReallotModal] = useState<{
    isOpen: boolean;
    mode: ReallotModalMode;
    targetRecords: CourseEvaluationRecord[];
    initialTargetEvaluatorId?: string;
    initialSourceEvaluatorKey?: string;
  }>({
    isOpen: false,
    mode: 'scripts',
    targetRecords: [],
  });

  // Coordinator PIN Challenge Modal State for RBAC
  const [pinChallenge, setPinChallenge] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    action: () => void;
  }>({
    isOpen: false,
    title: '',
    description: '',
    action: () => {},
  });

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProgrammeFilter, setSelectedProgrammeFilter] = useState<string>('ALL');
  const [selectedEvaluatorFilter, setSelectedEvaluatorFilter] = useState<string>('ALL');
  const [selectedCourseFilter, setSelectedCourseFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [lockFilter, setLockFilter] = useState<string>('ALL');
  const [bypassCourseFilter, setBypassCourseFilter] = useState<boolean>(false);

  // Batch Selection State
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchEvaluatorId, setBatchEvaluatorId] = useState<string>('');
  const [batchMessage, setBatchMessage] = useState<string | null>(null);

  // Print Award Sheet Modal (scoped to Programme, Academic Counsellor, and Course)
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [printProgrammeFilter, setPrintProgrammeFilter] = useState<string>('ALL');
  const [printEvaluatorFilter, setPrintEvaluatorFilter] = useState<string>('ALL');
  const [printCourseCode, setPrintCourseCode] = useState<string>('ALL');

  const normalizeSession = (s: any) => norm(s);

  const filteredLedger = useMemo(() => {
    return sessionCourseEvaluations;
  }, [sessionCourseEvaluations]);

  // Helper resolvers for consistent Programme, Course, Counsellor, and Status normalization
  const getRecordProgramme = useCallback((rec: any): string => {
    return String(
      rec?.Programme_Code || rec?.programmeCode || rec?.Programme || rec?.programme || ''
    )
      .trim()
      .toUpperCase();
  }, []);

  const getRecordCourseCode = useCallback((rec: any): string => {
    return String(rec?.Course_Code || rec?.courseCode || rec?.['Course Code'] || '')
      .trim()
      .toUpperCase();
  }, []);

  const getRecordNumericMarks = useCallback((rec: any): number | null => {
    const rawMarks =
      rec?.Marks !== undefined && rec?.Marks !== '' && rec?.Marks !== null
        ? rec.Marks
        : rec?.marks !== undefined && rec?.marks !== '' && rec?.marks !== null
        ? rec.marks
        : null;
    if (rawMarks === null || rawMarks === undefined || rawMarks === '') return null;
    const n = Number(rawMarks);
    return isNaN(n) ? null : n;
  }, []);

  const getRecordIsLocked = useCallback((rec: any): boolean => {
    return Boolean(
      rec?.isLocked ||
        rec?.Status === 'Locked' ||
        rec?.status === 'Locked' ||
        rec?.Status === 'Marks Locked' ||
        rec?.status === 'Marks Locked'
    );
  }, []);

  const resolveRecordEvaluator = useCallback(
    (
      rec: any
    ): { key: string; label: string; isUnallotted: boolean; evaluatorObj: Evaluator | null } => {
      const rawAllotted = String(
        rec?.Allotted_Evaluator || rec?.allottedEvaluator || ''
      ).trim();
      const rawName = String(rec?.evaluatorName || '').trim();
      const rawCode = String(rec?.evaluatorCode || '').trim();
      const rawId = String(rec?.evaluatorId || '').trim();

      const matchedEv = evaluators.find((e) => {
        if (rawId && (e.id === rawId || e.evaluatorCode === rawId)) return true;
        if (
          rawCode &&
          e.evaluatorCode &&
          rawCode.toUpperCase() === String(e.evaluatorCode).toUpperCase()
        ) {
          return true;
        }
        const eName = String(e.evaluatorName || e.name || '').trim().toLowerCase();
        const eCode = String(e.evaluatorCode || '').trim().toLowerCase();
        if (rawName && eName) {
          const rName = rawName.toLowerCase();
          if (rName === eName || rName.includes(eName) || eName.includes(rName)) return true;
        }
        if (rawAllotted && rawAllotted.toLowerCase() !== 'unallotted') {
          const rAllot = rawAllotted.toLowerCase();
          if (eCode && rAllot.includes(eCode)) return true;
          if (eName && rAllot.includes(eName)) return true;
        }
        return false;
      });

      if (matchedEv) {
        const displayName = matchedEv.evaluatorName || matchedEv.name;
        const displayLabel = matchedEv.evaluatorCode
          ? `${displayName} (${matchedEv.evaluatorCode})`
          : displayName;
        return {
          key: `EV::${matchedEv.id || matchedEv.evaluatorCode || displayName.toLowerCase()}`,
          label: displayLabel,
          isUnallotted: false,
          evaluatorObj: matchedEv,
        };
      }

      const fallbackRaw =
        rawAllotted && rawAllotted.toLowerCase() !== 'unallotted'
          ? rawAllotted
          : rawName && rawName.toLowerCase() !== 'unallotted'
          ? rawCode
            ? `${rawName} (${rawCode})`
            : rawName
          : '';

      if (fallbackRaw) {
        return {
          key: `RAW::${fallbackRaw.toLowerCase()}`,
          label: fallbackRaw,
          isUnallotted: false,
          evaluatorObj: null,
        };
      }

      return {
        key: 'UNALLOTTED',
        label: 'Unallotted',
        isUnallotted: true,
        evaluatorObj: null,
      };
    },
    [evaluators]
  );

  const getRecordLifecycleStatus = useCallback(
    (rec: any): 'Pending Allotment' | 'Allotted' | 'Evaluated' | 'Marks Locked' => {
      if (getRecordIsLocked(rec)) return 'Marks Locked';
      const marks = getRecordNumericMarks(rec);
      if (marks !== null) return 'Evaluated';
      const ev = resolveRecordEvaluator(rec);
      if (!ev.isUnallotted) return 'Allotted';
      return 'Pending Allotment';
    },
    [getRecordIsLocked, getRecordNumericMarks, resolveRecordEvaluator]
  );

  // Active academic counsellors sorted alphabetically
  const activeEvaluatorsSorted = useMemo(() => {
    return evaluators
      .filter((ev) => (ev.status || (ev as any).Status || 'Active').toLowerCase() === 'active')
      .sort((a, b) => {
        const nameA = (a.evaluatorName || a.name || '').toLowerCase();
        const nameB = (b.evaluatorName || b.name || '').toLowerCase();
        return nameA.localeCompare(nameB);
      });
  }, [evaluators]);

  // Distinct Programmes in active session with script counts
  const distinctProgrammes = useMemo(() => {
    const counts = new Map<string, number>();
    filteredLedger.forEach((rec: any) => {
      const prog = getRecordProgramme(rec);
      if (!prog) return;
      counts.set(prog, (counts.get(prog) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [filteredLedger, getRecordProgramme]);

  // Reset Programme filter if session changes and Programme no longer exists
  useEffect(() => {
    if (
      selectedProgrammeFilter !== 'ALL' &&
      !distinctProgrammes.some((p) => p.code === selectedProgrammeFilter)
    ) {
      setSelectedProgrammeFilter('ALL');
    }
  }, [distinctProgrammes, selectedProgrammeFilter]);

  // Records scoped to selected Programme (used to compute Counsellor dropdown counts)
  const programmeScopedLedger = useMemo(() => {
    if (selectedProgrammeFilter === 'ALL') return filteredLedger;
    return filteredLedger.filter((rec: any) => getRecordProgramme(rec) === selectedProgrammeFilter);
  }, [filteredLedger, selectedProgrammeFilter, getRecordProgramme]);

  // Distinct Academic Counsellor options: All active directory counsellors + any legacy assigned counsellors in ledger
  const counsellorFilterOptions = useMemo(() => {
    const map = new Map<
      string,
      { key: string; label: string; department: string; count: number }
    >();

    activeEvaluatorsSorted.forEach((ev) => {
      const displayName = ev.evaluatorName || ev.name;
      const key = `EV::${ev.id || ev.evaluatorCode || displayName.toLowerCase()}`;
      const label = ev.evaluatorCode ? `${displayName} (${ev.evaluatorCode})` : displayName;
      map.set(key, {
        key,
        label,
        department: ev.department || ev.designation || 'Academic Counsellor',
        count: 0,
      });
    });

    let unallottedCount = 0;

    programmeScopedLedger.forEach((rec: any) => {
      const resolved = resolveRecordEvaluator(rec);
      if (resolved.isUnallotted) {
        unallottedCount += 1;
        return;
      }
      const existing = map.get(resolved.key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(resolved.key, {
          key: resolved.key,
          label: resolved.label,
          department:
            resolved.evaluatorObj?.department ||
            resolved.evaluatorObj?.designation ||
            'Assigned Counsellor',
          count: 1,
        });
      }
    });

    const items = Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
    return { items, unallottedCount };
  }, [activeEvaluatorsSorted, programmeScopedLedger, resolveRecordEvaluator]);

  // Reset Counsellor filter if session/programme changes and a legacy RAW counsellor no longer exists
  useEffect(() => {
    if (
      selectedEvaluatorFilter !== 'ALL' &&
      selectedEvaluatorFilter !== 'UNALLOTTED' &&
      !counsellorFilterOptions.items.some((c) => c.key === selectedEvaluatorFilter)
    ) {
      setSelectedEvaluatorFilter('ALL');
    }
  }, [counsellorFilterOptions, selectedEvaluatorFilter]);

  // Records scoped by Programme + Academic Counsellor (used to cascade Course list)
  const programmeAndEvaluatorLedger = useMemo(() => {
    return programmeScopedLedger.filter((rec: any) => {
      if (selectedEvaluatorFilter === 'ALL') return true;
      const resolved = resolveRecordEvaluator(rec);
      if (selectedEvaluatorFilter === 'UNALLOTTED') return resolved.isUnallotted;
      return resolved.key === selectedEvaluatorFilter;
    });
  }, [programmeScopedLedger, selectedEvaluatorFilter, resolveRecordEvaluator]);

  // Helper to deduplicate canonical course codes (e.g. IBO-1 vs IBO001 -> prefers hyphenated)
  const buildCanonicalCourseList = useCallback(
    (records: any[]) => {
      const canonicalDisplay = new Map<string, string>();
      records.forEach((rec: any) => {
        const clean = getRecordCourseCode(rec);
        if (!clean) return;
        const key = clean.replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]+)0*(\d+)$/, '$1$2');
        const existing = canonicalDisplay.get(key);
        if (!existing) {
          canonicalDisplay.set(key, clean);
        } else if (!existing.includes('-') && clean.includes('-')) {
          canonicalDisplay.set(key, clean);
        }
      });
      return Array.from(canonicalDisplay.values()).sort((a, b) => a.localeCompare(b));
    },
    [getRecordCourseCode]
  );

  // Extract cascading distinct course codes in current Programme + Counsellor scope
  const distinctCourses = useMemo(() => {
    return buildCanonicalCourseList(programmeAndEvaluatorLedger);
  }, [programmeAndEvaluatorLedger, buildCanonicalCourseList]);

  // Auto-reset Course filter to ALL if selected course is no longer in the cascading scope
  useEffect(() => {
    if (
      selectedCourseFilter !== 'ALL' &&
      !distinctCourses.some((c) => areCourseCodesEqual(c, selectedCourseFilter))
    ) {
      setSelectedCourseFilter('ALL');
    }
  }, [distinctCourses, selectedCourseFilter]);

  // KPI & Workflow Stepper Scope: Programme + specific Academic Counsellor + Course
  // Keeps all 4 workflow step counts live when clicking Step 1 (UNALLOTTED) to filter the table
  const kpiScopeLedger = useMemo(() => {
    return programmeScopedLedger.filter((rec: any) => {
      if (selectedEvaluatorFilter !== 'ALL' && selectedEvaluatorFilter !== 'UNALLOTTED') {
        const resolved = resolveRecordEvaluator(rec);
        if (resolved.key !== selectedEvaluatorFilter) return false;
      }
      if (selectedCourseFilter !== 'ALL') {
        const course = getRecordCourseCode(rec);
        if (!areCourseCodesEqual(course, selectedCourseFilter)) return false;
      }
      return true;
    });
  }, [
    programmeScopedLedger,
    selectedEvaluatorFilter,
    selectedCourseFilter,
    resolveRecordEvaluator,
    getRecordCourseCode,
  ]);

  // Filtered rows for Desktop Table & Mobile Cards
  const filteredRecords = useMemo(() => {
    return programmeAndEvaluatorLedger.filter((rec: any) => {
      const course = getRecordCourseCode(rec);
      const lifecycleStatus = getRecordLifecycleStatus(rec);
      const isLocked = getRecordIsLocked(rec);
      const enr = String(rec.Enrollment_No || rec.enrollmentNo || rec['Enrollment No'] || '');
      const name = String(
        rec.Candidate_Name || rec.candidateName || rec['Candidate Name'] || rec.studentName || ''
      );
      const subKey = String(rec.Sub_ID || rec.subId || rec.submissionKey || rec.id || '');
      const evaluator = resolveRecordEvaluator(rec).label;
      const token = String(rec.Token_No || rec.tokenNo || '');
      const prog = getRecordProgramme(rec);

      // Course code filter (tolerant match for hyphenated vs padded codes)
      if (selectedCourseFilter !== 'ALL' && !areCourseCodesEqual(course, selectedCourseFilter)) {
        return false;
      }
      // Status filter
      if (statusFilter !== 'ALL' && lifecycleStatus !== statusFilter) {
        return false;
      }
      // Lock filter
      if (lockFilter === 'LOCKED' && !isLocked) return false;
      if (lockFilter === 'UNLOCKED' && isLocked) return false;

      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchEnr = enr.toLowerCase().includes(q);
        const matchName = name.toLowerCase().includes(q);
        const matchKey = subKey.toLowerCase().includes(q);
        const matchCourse = course.toLowerCase().includes(q);
        const matchEvaluator = evaluator.toLowerCase().includes(q);
        const matchToken = token.toLowerCase().includes(q);
        const matchProg = prog.toLowerCase().includes(q);
        if (
          !matchEnr &&
          !matchName &&
          !matchKey &&
          !matchCourse &&
          !matchEvaluator &&
          !matchToken &&
          !matchProg
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    programmeAndEvaluatorLedger,
    selectedCourseFilter,
    statusFilter,
    lockFilter,
    searchQuery,
    getRecordCourseCode,
    getRecordLifecycleStatus,
    getRecordIsLocked,
    resolveRecordEvaluator,
    getRecordProgramme,
  ]);

  // Automatically prune checked selectedIds that are no longer visible after filter narrowing
  useEffect(() => {
    const visibleIds = new Set(
      filteredRecords.map((r: any) => r.id || r.Sub_ID || r.subId || r.submissionKey)
    );
    setSelectedIds((prev) => {
      const next = prev.filter((id) => visibleIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [filteredRecords]);

  const hasActiveFilters =
    selectedProgrammeFilter !== 'ALL' ||
    selectedEvaluatorFilter !== 'ALL' ||
    selectedCourseFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    lockFilter !== 'ALL' ||
    searchQuery.trim() !== '';

  const resetAllFilters = () => {
    setSelectedProgrammeFilter('ALL');
    setSelectedEvaluatorFilter('ALL');
    setSelectedCourseFilter('ALL');
    setStatusFilter('ALL');
    setLockFilter('ALL');
    setSearchQuery('');
  };

  const selectedCounsellorLabel = useMemo(() => {
    if (selectedEvaluatorFilter === 'ALL') return 'All Counsellors';
    if (selectedEvaluatorFilter === 'UNALLOTTED') return 'Unallotted Only';
    return (
      counsellorFilterOptions.items.find((c) => c.key === selectedEvaluatorFilter)?.label ||
      'Selected Counsellor'
    );
  }, [selectedEvaluatorFilter, counsellorFilterOptions]);

  // Open Print Award Sheet Modal pre-scoped to current Programme, Counsellor, and Course
  const openScopedPrintModal = () => {
    setPrintProgrammeFilter(selectedProgrammeFilter);
    setPrintEvaluatorFilter(selectedEvaluatorFilter);
    setPrintCourseCode(selectedCourseFilter);
    setIsPrintModalOpen(true);
  };

  // Cascading course options inside the Print Award Sheet Modal
  const printModalCounsellorOptions = useMemo(() => {
    const map = new Map<string, string>();
    activeEvaluatorsSorted.forEach((ev) => {
      const displayName = ev.evaluatorName || ev.name;
      const key = `EV::${ev.id || ev.evaluatorCode || displayName.toLowerCase()}`;
      map.set(key, ev.evaluatorCode ? `${displayName} (${ev.evaluatorCode})` : displayName);
    });
    filteredLedger.forEach((rec: any) => {
      if (printProgrammeFilter !== 'ALL' && getRecordProgramme(rec) !== printProgrammeFilter) {
        return;
      }
      const resolved = resolveRecordEvaluator(rec);
      if (!resolved.isUnallotted && !map.has(resolved.key)) {
        map.set(resolved.key, resolved.label);
      }
    });
    return Array.from(map.entries())
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [
    activeEvaluatorsSorted,
    filteredLedger,
    printProgrammeFilter,
    getRecordProgramme,
    resolveRecordEvaluator,
  ]);

  const printModalCourses = useMemo(() => {
    const scoped = filteredLedger.filter((rec: any) => {
      if (printProgrammeFilter !== 'ALL' && getRecordProgramme(rec) !== printProgrammeFilter) {
        return false;
      }
      if (printEvaluatorFilter !== 'ALL') {
        const resolved = resolveRecordEvaluator(rec);
        if (printEvaluatorFilter === 'UNALLOTTED') {
          if (!resolved.isUnallotted) return false;
        } else if (resolved.key !== printEvaluatorFilter) {
          return false;
        }
      }
      return true;
    });
    return buildCanonicalCourseList(scoped);
  }, [
    filteredLedger,
    printProgrammeFilter,
    printEvaluatorFilter,
    getRecordProgramme,
    resolveRecordEvaluator,
    buildCanonicalCourseList,
  ]);

  useEffect(() => {
    if (
      printCourseCode !== 'ALL' &&
      !printModalCourses.some((c) => areCourseCodesEqual(c, printCourseCode))
    ) {
      setPrintCourseCode('ALL');
    }
  }, [printModalCourses, printCourseCode]);

  const printModalRecords = useMemo(() => {
    return filteredLedger.filter((rec: any) => {
      if (printProgrammeFilter !== 'ALL' && getRecordProgramme(rec) !== printProgrammeFilter) {
        return false;
      }
      if (printEvaluatorFilter !== 'ALL') {
        const resolved = resolveRecordEvaluator(rec);
        if (printEvaluatorFilter === 'UNALLOTTED') {
          if (!resolved.isUnallotted) return false;
        } else if (resolved.key !== printEvaluatorFilter) {
          return false;
        }
      }
      if (printCourseCode !== 'ALL') {
        if (!areCourseCodesEqual(getRecordCourseCode(rec), printCourseCode)) return false;
      }
      return true;
    });
  }, [
    filteredLedger,
    printProgrammeFilter,
    printEvaluatorFilter,
    printCourseCode,
    getRecordProgramme,
    resolveRecordEvaluator,
    getRecordCourseCode,
  ]);

  const printModalCounsellorDisplay = useMemo(() => {
    if (printEvaluatorFilter === 'ALL') return 'ALL COUNSELLORS';
    if (printEvaluatorFilter === 'UNALLOTTED') return 'UNALLOTTED SCRIPTS';
    return (
      printModalCounsellorOptions.find((c) => c.key === printEvaluatorFilter)?.label ||
      'SELECTED COUNSELLOR'
    );
  }, [printEvaluatorFilter, printModalCounsellorOptions]);

  // Interactive 4-Step Workflow Bar state & click handlers
  const activeWorkflowStep = useMemo<1 | 2 | 3 | 4 | null>(() => {
    if (isPrintModalOpen) return 4;
    if (selectedEvaluatorFilter === 'UNALLOTTED' || statusFilter === 'Pending Allotment') return 1;
    if (statusFilter === 'Allotted') return 2;
    if (statusFilter === 'Evaluated') return 3;
    if (statusFilter === 'Marks Locked' || lockFilter === 'LOCKED') return 4;
    return null;
  }, [isPrintModalOpen, selectedEvaluatorFilter, statusFilter, lockFilter]);

  const handleWorkflowStepClick = (step: 1 | 2 | 3 | 4) => {
    if (step === 1) {
      if (activeWorkflowStep === 1) {
        setSelectedEvaluatorFilter('ALL');
        setStatusFilter('ALL');
      } else {
        setSelectedEvaluatorFilter('UNALLOTTED');
        setStatusFilter('ALL');
        setLockFilter('ALL');
      }
      return;
    }
    if (step === 2) {
      if (activeWorkflowStep === 2) {
        setStatusFilter('ALL');
        setLockFilter('ALL');
      } else {
        if (selectedEvaluatorFilter === 'UNALLOTTED') {
          setSelectedEvaluatorFilter('ALL');
        }
        setStatusFilter('Allotted');
        setLockFilter('UNLOCKED');
      }
      return;
    }
    if (step === 3) {
      if (activeWorkflowStep === 3) {
        setStatusFilter('ALL');
        setLockFilter('ALL');
      } else {
        if (selectedEvaluatorFilter === 'UNALLOTTED') {
          setSelectedEvaluatorFilter('ALL');
        }
        setStatusFilter('Evaluated');
        setLockFilter('UNLOCKED');
      }
      return;
    }
    if (step === 4) {
      openScopedPrintModal();
    }
  };

  // Evaluator lookup
  const getEvaluator = (id: string | null | undefined) => {
    if (!id) return null;
    return evaluators.find((e) => e.id === id || e.evaluatorCode === id);
  };

  // Helper to check if an evaluator is eligible (any active counsellor is eligible for any course script based on faculty availability)
  const isEvaluatorEligible = (
    ev: Evaluator,
    _courseCode?: string,
    _programmeCode?: string,
    _bypass: boolean = true
  ): boolean => {
    return (ev.status || (ev as any).Status || 'Active').toLowerCase() === 'active';
  };

  // Get evaluators eligible for allotment (all active academic counsellors)
  const getEligibleEvaluators = (_courseCode?: string, _programmeCode?: string, _currentEvaluatorId?: string | null) => {
    return evaluators.filter((ev) => (ev.status || (ev as any).Status || 'Active').toLowerCase() === 'active');
  };

  // Checkbox selection handlers
  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      setSelectedIds(
        filteredRecords.map((r: any) => r.id || r.Sub_ID || r.subId || r.submissionKey)
      );
    } else {
      setSelectedIds([]);
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  // Helper to execute allotment once operational editing auth is verified
  const executeAllotEvaluator = (row: any, selectedEvaluator: string) => {
    const isUnallotted = !selectedEvaluator || selectedEvaluator === "Unallotted";

    const matchedEv = isUnallotted
      ? null
      : evaluators.find((ev) =>
          ev.id === selectedEvaluator ||
          ev.evaluatorCode === selectedEvaluator ||
          `${ev.evaluatorName || ev.name} (${ev.evaluatorCode})` === selectedEvaluator ||
          (selectedEvaluator && (
            selectedEvaluator.toLowerCase().includes((ev.name || ev.evaluatorName || '').toLowerCase()) ||
            (ev.evaluatorCode && selectedEvaluator.toLowerCase().includes(ev.evaluatorCode.toLowerCase()))
          ))
        );

    const evalDisplayName = isUnallotted
      ? 'Unallotted'
      : matchedEv
      ? `${matchedEv.evaluatorName || matchedEv.name} (${matchedEv.evaluatorCode})`
      : selectedEvaluator;

    // Optimistically update local state in `courseLedger`:
    setCourseLedger((prev) =>
      prev.map((r) => {
        const isCurrent = (r.Sub_ID || r.subId || r.id) === (row.Sub_ID || row.subId || row.id);
        if (isCurrent) {
          return {
            ...r,
            Allotted_Evaluator: evalDisplayName,
            allottedEvaluator: evalDisplayName,
            evaluatorName: matchedEv ? (matchedEv.evaluatorName || matchedEv.name) : isUnallotted ? null : selectedEvaluator,
            evaluatorCode: matchedEv ? matchedEv.evaluatorCode : null,
            evaluatorId: matchedEv ? matchedEv.id : isUnallotted ? null : selectedEvaluator,
            Status: (r.Status === "Pending" || !r.Status || r.Status === "Pending Allotment") && !isUnallotted ? "Allotted" : r.Status,
          };
        }
        return r;
      })
    );

    // Keep courseEvaluations (sessionCourseEvaluations), Course Packets, and Google Sheets in sync:
    const targetRowId = row.id || row.Sub_ID || row.subId || row.submissionKey;
    if (targetRowId) {
      allotEvaluatorToEvaluations([targetRowId], matchedEv ? matchedEv.id : isUnallotted ? null : selectedEvaluator);
    }

    const courseCodeDisplay = row.Course_Code || row.courseCode || '';
    showToast(isUnallotted ? `Unallotted ${courseCodeDisplay}` : `Allotted ${courseCodeDisplay} to ${evalDisplayName}`);
  };

  // Evaluator allotment handler protected by operational PIN
  // Intercepts re-allotment of already-allotted scripts so unavailability reason is captured in audit history
  const handleAllotEvaluator = (
    row: any,
    e: React.ChangeEvent<HTMLSelectElement>
  ) => {
    const selectedEvaluator = e.target.value;
    const currentResolved = resolveRecordEvaluator(row);

    if (
      !currentResolved.isUnallotted &&
      selectedEvaluator &&
      selectedEvaluator !== 'Unallotted' &&
      selectedEvaluator !== currentResolved.label
    ) {
      setReallotModal({
        isOpen: true,
        mode: 'scripts',
        targetRecords: [row as CourseEvaluationRecord],
        initialTargetEvaluatorId: selectedEvaluator,
      });
      return;
    }

    requireEditingAuth(
      'Allot Academic Counsellor',
      () => executeAllotEvaluator(row, selectedEvaluator),
      'Assigning or updating academic counsellor requires operational PIN verification.'
    );
  };

  // Flush a debounced marks edit to Google Sheets immediately (called on pause, blur, Enter, or Retry)
  const flushMarksSave = useCallback(
    async (recordId: string, explicitValue?: number | null) => {
      if (marksTimersRef.current[recordId]) {
        clearTimeout(marksTimersRef.current[recordId]);
        delete marksTimersRef.current[recordId];
      }
      const valueToSave =
        explicitValue !== undefined ? explicitValue : latestMarksRef.current[recordId];
      if (valueToSave === undefined) return;

      setMarksSaveState((prev) => ({
        ...prev,
        [recordId]: { status: 'saving' },
      }));

      const res = await updateEvaluationMarks(recordId, valueToSave, { syncToSheets: true });
      setMarksSaveState((prev) => ({
        ...prev,
        [recordId]: res.ok
          ? { status: 'saved', message: res.message }
          : { status: 'error', message: res.message || 'Sync failed' },
      }));
    },
    [updateEvaluationMarks]
  );

  // Helper for marks inputs protected by operational PIN with instant local update + debounced Sheet save
  const onMarksInputChange = (recordId: string, valStr: string) => {
    requireEditingAuth(
      'Update Assignment Marks',
      () => {
        let parsedVal: number | null = null;
        if (valStr !== '') {
          const n = parseInt(valStr, 10);
          if (isNaN(n) || n < 0 || n > 100) return;
          parsedVal = n;
        }

        // Immediate optimistic local update so score, grade badge, and lifecycle status refresh instantly
        latestMarksRef.current[recordId] = parsedVal;
        updateEvaluationMarks(recordId, parsedVal, { syncToSheets: false });

        // Debounce Google Sheets write so typing "78" sends one clean write instead of "7" + "78"
        if (marksTimersRef.current[recordId]) {
          clearTimeout(marksTimersRef.current[recordId]);
        }
        setMarksSaveState((prev) => ({
          ...prev,
          [recordId]: { status: 'saving' },
        }));
        marksTimersRef.current[recordId] = setTimeout(() => {
          flushMarksSave(recordId, parsedVal);
        }, 700);
      },
      'Entering or modifying marks requires operational PIN verification.'
    );
  };

  // Inline per-script save status micro-copy (unboxed, clean, accessible)
  const renderMarksSaveIndicator = (recordId: string, fallbackValue: number | null) => {
    const entry = marksSaveState[recordId];
    if (!entry) return null;
    if (entry.status === 'saving') {
      return (
        <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-slate-500">
          <RefreshCw className="w-2.5 h-2.5 animate-spin shrink-0" />
          <span>Saving…</span>
        </span>
      );
    }
    if (entry.status === 'saved') {
      return (
        <span
          className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700"
          title={entry.message || 'Recorded in Google Sheets'}
        >
          <Check className="w-2.5 h-2.5 shrink-0" />
          <span>Saved</span>
        </span>
      );
    }
    return (
      <div className="mt-1 flex flex-col items-start gap-0.5">
        <button
          type="button"
          onClick={() => {
            const retryVal =
              recordId in latestMarksRef.current ? latestMarksRef.current[recordId] : fallbackValue;
            flushMarksSave(recordId, retryVal);
          }}
          className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700 hover:underline cursor-pointer"
          title={entry.message || 'Failed to sync — click to retry'}
        >
          <AlertCircle className="w-2.5 h-2.5 shrink-0" />
          <span>Failed · Retry</span>
        </button>
        {entry.message && (
          <span
            className="text-[9px] leading-tight text-rose-600 max-w-[160px] truncate"
            title={entry.message}
          >
            {entry.message}
          </span>
        )}
      </div>
    );
  };

  // Lock marks handler (Protected by Coordinator PIN for Desk Role)
  const handleLockMarks = (evaluationId: string, shouldLock: boolean) => {
    const perm = canPerformOperation('marks_locking');
    if (!perm.allowed) {
      showToast('Permission Denied: Marks locking is disabled for your role.', 'error');
      return;
    }

    requireEditingAuth(
      shouldLock ? 'Lock Marks' : 'Unlock Marks',
      () => toggleLockMarks(evaluationId, shouldLock),
      `Finalizing marks is coordinator-protected under SC-2033 governance. Enter operational PIN to ${shouldLock ? 'lock' : 'unlock'} this script.`
    );
  };

  // Batch Allotment Action (Unrestricted for all active academic counsellors)
  const executeBatchAllot = () => {
    if (selectedIds.length === 0) {
      setBatchMessage('Please select at least one script to allot.');
      setTimeout(() => setBatchMessage(null), 3500);
      return;
    }
    if (!batchEvaluatorId || batchEvaluatorId === 'Unallotted') {
      setBatchMessage('Please choose an academic counsellor for allotment.');
      setTimeout(() => setBatchMessage(null), 3500);
      return;
    }

    const targetEvaluator = evaluators.find(
      (e) =>
        e.id === batchEvaluatorId ||
        e.evaluatorCode === batchEvaluatorId ||
        `${e.evaluatorName || e.name} (${e.evaluatorCode})` === batchEvaluatorId
    );
    if (!targetEvaluator) return;
    const selectedEvaluator = `${targetEvaluator.evaluatorName || targetEvaluator.name} (${targetEvaluator.evaluatorCode})`;

    setCourseLedger((prev) =>
      prev.map((r) => {
        const isCurrent = selectedIds.includes((r.Sub_ID || r.subId || r.id) as string);
        if (isCurrent) {
          return {
            ...r,
            Allotted_Evaluator: selectedEvaluator,
            allottedEvaluator: selectedEvaluator,
            evaluatorName: targetEvaluator.evaluatorName || targetEvaluator.name,
            evaluatorCode: targetEvaluator.evaluatorCode,
            evaluatorId: targetEvaluator.id,
            Status: (r.Status === "Pending" || !r.Status || r.Status === "Pending Allotment") ? "Allotted" : r.Status
          };
        }
        return r;
      })
    );

    allotEvaluatorToEvaluations(selectedIds, targetEvaluator.id);

    setBatchMessage(`Successfully allotted ${selectedIds.length} script(s) to ${selectedEvaluator}.`);
    showToast(`Allotted ${selectedIds.length} script(s) to ${selectedEvaluator}`);
    setSelectedIds([]);
    setTimeout(() => setBatchMessage(null), 4000);
  };

  const handleBatchAllot = () => {
    requireEditingAuth(
      'Batch Allot Academic Counsellor',
      () => executeBatchAllot(),
      `Batch allotting ${selectedIds.length} script(s) requires operational PIN verification.`
    );
  };

  // Batch Lock / Unlock (Coordinator Protected)
  const handleBatchLock = (shouldLock: boolean) => {
    if (selectedIds.length === 0) return;

    const perm = canPerformOperation('marks_locking');
    if (!perm.allowed) {
      showToast('Permission Denied: Batch marks locking is disabled for your role.', 'error');
      return;
    }

    requireEditingAuth(
      shouldLock ? `Batch Lock ${selectedIds.length} Scripts` : `Batch Unlock ${selectedIds.length} Scripts`,
      () => {
        batchLockMarks(selectedIds, shouldLock);
        setSelectedIds([]);
      },
      `Batch marks finalization requires operational PIN verification.`
    );
  };

  // Statistics calculation scoped to active Programme, Counsellor, and Course
  const summaryStats = useMemo(() => {
    const total = kpiScopeLedger.length;
    let pendingAllotment = 0;
    let allotted = 0;
    let evaluated = 0;
    let locked = 0;

    // Grades tally
    let gradeA = 0;
    let gradeB = 0;
    let gradeC = 0;
    let gradeD = 0;
    let gradeE = 0;
    let totalMarksSum = 0;
    let marksCount = 0;

    kpiScopeLedger.forEach((r: any) => {
      const stage = getRecordLifecycleStatus(r);
      if (stage === 'Marks Locked') locked++;
      else if (stage === 'Evaluated') evaluated++;
      else if (stage === 'Allotted') allotted++;
      else pendingAllotment++;

      const numM = getRecordNumericMarks(r);
      if (numM !== null) {
        marksCount++;
        totalMarksSum += numM;
        const g = calculateIGNOUGrade(numM).grade;
        if (g === 'A') gradeA++;
        else if (g === 'B') gradeB++;
        else if (g === 'C') gradeC++;
        else if (g === 'D') gradeD++;
        else if (g === 'E') gradeE++;
      }
    });

    const averageMark = marksCount > 0 ? (totalMarksSum / marksCount).toFixed(1) : '—';
    const passCount = gradeA + gradeB + gradeC + gradeD;
    const passRate = marksCount > 0 ? Math.round((passCount / marksCount) * 100) : 0;

    return {
      total,
      pendingAllotment,
      allotted,
      evaluated,
      locked,
      gradeA,
      gradeB,
      gradeC,
      gradeD,
      gradeE,
      marksCount,
      averageMark,
      passRate,
    };
  }, [kpiScopeLedger, getRecordLifecycleStatus, getRecordNumericMarks]);

  return (
    <div className="space-y-6">
      {/* Module B Header Card */}
      <div className="bg-white border border-zinc-200 rounded-2xl p-6 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="bg-indigo-100 text-indigo-800 text-[11px] font-bold px-2 py-0.5 rounded uppercase tracking-wider">
                Module B
              </span>
              <span className="text-xs text-zinc-500 font-mono">2_Course_Evaluation_Master</span>
              <span className="text-zinc-300">•</span>
              <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                Cycle: {currentSession}
              </span>
            </div>
            <h2 className="text-xl font-black text-zinc-900 tracking-tight">
              Course Evaluation Ledger & Marks Engine
            </h2>
            <p className="text-xs text-zinc-600 mt-1 max-w-2xl">
              Deterministic 1-to-N registration unpacking, academic counsellor allotment with course eligibility validation, real-time IGNOU 5-point scale calculation, and administrative marks locking.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Pull from Sheets (Google Sheets -> Web App) */}
            <button
              onClick={() => pullFromSheets(false)}
              disabled={isPullingSheets || isPushingSheets}
              id="pull-sheets-stage2-btn"
              className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs disabled:opacity-50 pointer-events-auto min-h-[38px]"
              title={`Pull latest records from Google Sheets\nLast synced: ${lastSheetSync || 'Never'}`}
            >
              <Download className={`w-3.5 h-3.5 ${isPullingSheets ? 'animate-bounce text-emerald-600' : 'text-emerald-700'}`} />
              <span>{isPullingSheets ? 'Pulling from Sheets...' : 'Pull from Sheets'}</span>
            </button>

            {/* Push to Sheets (Web App -> Google Sheets) */}
            <button
              onClick={() => pushToSheets(false)}
              disabled={isPullingSheets || isPushingSheets}
              id="push-sheets-stage2-btn"
              className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs disabled:opacity-50 pointer-events-auto min-h-[38px]"
              title="Save all local evaluator allotments, packets, and marks to Google Sheets (Course_Ledger)"
            >
              <Upload className={`w-3.5 h-3.5 ${isPushingSheets ? 'animate-pulse text-indigo-600' : 'text-indigo-700'}`} />
              <span>{isPushingSheets ? 'Pushing to Sheets...' : 'Push to Sheets'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setReallotModal({
                  isOpen: true,
                  mode: 'counsellor-bulk',
                  targetRecords: [],
                  initialSourceEvaluatorKey:
                    selectedEvaluatorFilter !== 'ALL' && selectedEvaluatorFilter !== 'UNALLOTTED'
                      ? selectedEvaluatorFilter
                      : '',
                })
              }
              className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap shrink-0 min-h-[38px]"
              title="Re-allot scripts from an unavailable Academic Counsellor to a replacement counsellor"
            >
              <RefreshCw className="w-3.5 h-3.5 text-amber-700" />
              <span>Re-allot / Transfer Counsellor</span>
            </button>

            <button
              onClick={openScopedPrintModal}
              className="px-3.5 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap shrink-0 min-h-[38px]"
            >
              <Printer className="w-3.5 h-3.5 text-zinc-600" />
              <span>Print Official Award Sheet</span>
            </button>

            {isAdmin ? (
              <div className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 border border-indigo-200 rounded-xl text-xs font-medium text-indigo-900 whitespace-nowrap shrink-0">
                <ShieldCheck className="w-4 h-4 text-indigo-600" />
                <span>Coordinator Mode: Unlock Enabled</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-xl text-xs font-medium text-amber-900 whitespace-nowrap shrink-0">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <span>Desk Official: Read-Only for Locked Scripts</span>
              </div>
            )}
          </div>
        </div>

        {/* Active Scope Metadata Strip (unboxed, typographic separators) */}
        <div className="mt-5 pt-4 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-zinc-700">Active Scope</span>
            <span aria-hidden="true">·</span>
            <span>
              Programme:{' '}
              <strong className="text-zinc-900 font-mono">
                {selectedProgrammeFilter === 'ALL' ? 'All Programmes' : selectedProgrammeFilter}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Counsellor:{' '}
              <strong className="text-zinc-900">{selectedCounsellorLabel}</strong>
            </span>
            {selectedCourseFilter !== 'ALL' && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Course:{' '}
                  <strong className="text-zinc-900 font-mono">{selectedCourseFilter}</strong>
                </span>
              </>
            )}
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          )}
        </div>

        {/* Real-Time Metrics Strip (Scoped to Programme, Counsellor, and Course) */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-3">
          <div className="bg-zinc-50 border border-zinc-200/80 rounded-xl p-3">
            <span className="text-[11px] font-semibold text-zinc-600 block">
              Total Unpacked Scripts
            </span>
            <span className="text-2xl font-black text-zinc-900 mt-0.5 block font-mono tabular-nums">
              {summaryStats.total}
            </span>
            <span className="text-[11px] text-zinc-500">1:N split from Intakes</span>
          </div>

          <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3">
            <span className="text-[11px] font-semibold text-amber-800 block">
              Pending Allotment
            </span>
            <span className="text-2xl font-black text-amber-900 mt-0.5 block font-mono tabular-nums">
              {summaryStats.pendingAllotment}
            </span>
            <span className="text-[11px] text-amber-700">Awaiting Counsellor</span>
          </div>

          <div className="bg-blue-50/70 border border-blue-200/80 rounded-xl p-3">
            <span className="text-[11px] font-semibold text-blue-800 block">
              Under Evaluation
            </span>
            <span className="text-2xl font-black text-blue-900 mt-0.5 block font-mono tabular-nums">
              {summaryStats.allotted}
            </span>
            <span className="text-[11px] text-blue-700">Allotted to Counsellors</span>
          </div>

          <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-3">
            <span className="text-[11px] font-semibold text-emerald-800 block">
              Marks Entered
            </span>
            <span className="text-2xl font-black text-emerald-900 mt-0.5 block font-mono tabular-nums">
              {summaryStats.evaluated}
            </span>
            <span className="text-[11px] text-emerald-700">Ready for Verification</span>
          </div>

          <div className="bg-purple-50/70 border border-purple-200/80 rounded-xl p-3 col-span-2 sm:col-span-1">
            <span className="text-[11px] font-semibold text-purple-800 block">
              Locked & Verified
            </span>
            <span className="text-2xl font-black text-purple-900 mt-0.5 block font-mono tabular-nums">
              {summaryStats.locked}
            </span>
            <span className="text-[11px] text-purple-700">Sealed by Coordinator</span>
          </div>
        </div>

        {/* IGNOU 5-Point Scale Reference Line */}
        <div className="mt-4 pt-3 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600">
          <span className="font-semibold text-zinc-800">IGNOU 5-Point Grading Master</span>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono tabular-nums">
            <span className="text-emerald-800">
              <strong>A</strong> 80–100% Excellent
            </span>
            <span className="text-zinc-300" aria-hidden="true">·</span>
            <span className="text-blue-800">
              <strong>B</strong> 60–79.9% Very Good
            </span>
            <span className="text-zinc-300" aria-hidden="true">·</span>
            <span className="text-amber-800">
              <strong>C</strong> 50–59.9% Good
            </span>
            <span className="text-zinc-300" aria-hidden="true">·</span>
            <span className="text-orange-800">
              <strong>D</strong> 40–49.9% Satisfactory
            </span>
            <span className="text-zinc-300" aria-hidden="true">·</span>
            <span className="text-rose-800">
              <strong>E</strong> 0–39.9% Unsatisfactory
            </span>
          </div>
        </div>
      </div>

      {/* Interactive 4-Step Evaluation Process Bar */}
      <div className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3.5 border-b border-zinc-100">
          <div>
            <h3 className="text-sm font-bold text-zinc-900">
              Evaluation Process Workflow
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Select a stage below to filter the ledger and move scripts from allotment through marks entry and official award sheets.
            </p>
          </div>
          {onNavigateToSedAwardSheets && (
            <button
              type="button"
              onClick={onNavigateToSedAwardSheets}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[38px]"
            >
              <Award className="w-3.5 h-3.5 text-amber-300" />
              <span>Open Stage 3: SED Award Sheets</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-3.5">
          {/* Step 1: Allot Scripts */}
          <button
            type="button"
            onClick={() => handleWorkflowStepClick(1)}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
              activeWorkflowStep === 1
                ? 'bg-indigo-950 text-white border-indigo-950'
                : 'bg-zinc-50/80 hover:bg-zinc-100/90 text-zinc-900 border-zinc-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-bold ${
                  activeWorkflowStep === 1 ? 'text-amber-300' : 'text-indigo-700'
                }`}
              >
                01. Allot Scripts
              </span>
              <span
                className={`font-mono tabular-nums text-xs font-bold ${
                  activeWorkflowStep === 1 ? 'text-white' : 'text-amber-700'
                }`}
              >
                {summaryStats.pendingAllotment} pending
              </span>
            </div>
            <p
              className={`text-[11px] mt-1.5 leading-relaxed ${
                activeWorkflowStep === 1 ? 'text-indigo-100' : 'text-zinc-600'
              }`}
            >
              Filter unallotted scripts and assign an Academic Counsellor per row or in batch.
            </p>
          </button>

          {/* Step 2: Enter Marks */}
          <button
            type="button"
            onClick={() => handleWorkflowStepClick(2)}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
              activeWorkflowStep === 2
                ? 'bg-indigo-950 text-white border-indigo-950'
                : 'bg-zinc-50/80 hover:bg-zinc-100/90 text-zinc-900 border-zinc-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-bold ${
                  activeWorkflowStep === 2 ? 'text-amber-300' : 'text-indigo-700'
                }`}
              >
                02. Enter Marks
              </span>
              <span
                className={`font-mono tabular-nums text-xs font-bold ${
                  activeWorkflowStep === 2 ? 'text-white' : 'text-blue-700'
                }`}
              >
                {summaryStats.allotted} allotted
              </span>
            </div>
            <p
              className={`text-[11px] mt-1.5 leading-relaxed ${
                activeWorkflowStep === 2 ? 'text-indigo-100' : 'text-zinc-600'
              }`}
            >
              Record 0–100 marks for allotted scripts; IGNOU grades A–E calculate automatically.
            </p>
          </button>

          {/* Step 3: Lock & Verify */}
          <button
            type="button"
            onClick={() => handleWorkflowStepClick(3)}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
              activeWorkflowStep === 3
                ? 'bg-indigo-950 text-white border-indigo-950'
                : 'bg-zinc-50/80 hover:bg-zinc-100/90 text-zinc-900 border-zinc-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-bold ${
                  activeWorkflowStep === 3 ? 'text-amber-300' : 'text-indigo-700'
                }`}
              >
                03. Lock & Verify
              </span>
              <span
                className={`font-mono tabular-nums text-xs font-bold ${
                  activeWorkflowStep === 3 ? 'text-white' : 'text-emerald-700'
                }`}
              >
                {summaryStats.evaluated} ready
              </span>
            </div>
            <p
              className={`text-[11px] mt-1.5 leading-relaxed ${
                activeWorkflowStep === 3 ? 'text-indigo-100' : 'text-zinc-600'
              }`}
            >
              Review evaluated scripts, seal marks with Coordinator PIN, and push updates to Sheets.
            </p>
          </button>

          {/* Step 4: Official Award Sheets */}
          <button
            type="button"
            onClick={() => handleWorkflowStepClick(4)}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
              activeWorkflowStep === 4
                ? 'bg-indigo-950 text-white border-indigo-950'
                : 'bg-zinc-50/80 hover:bg-zinc-100/90 text-zinc-900 border-zinc-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-bold ${
                  activeWorkflowStep === 4 ? 'text-amber-300' : 'text-indigo-700'
                }`}
              >
                04. Award Sheets
              </span>
              <span
                className={`font-mono tabular-nums text-xs font-bold ${
                  activeWorkflowStep === 4 ? 'text-white' : 'text-purple-700'
                }`}
              >
                {summaryStats.locked} locked
              </span>
            </div>
            <p
              className={`text-[11px] mt-1.5 leading-relaxed ${
                activeWorkflowStep === 4 ? 'text-indigo-100' : 'text-zinc-600'
              }`}
            >
              Print the scoped Course Award List here or generate 3-Part SED Gazette Sheets.
            </p>
          </button>
        </div>
      </div>

      {/* Batch Allotment & Action Bar (when rows are selected) */}
      {selectedIds.length > 0 && (
        <div className="bg-indigo-900 text-white rounded-2xl p-4 shadow-md flex flex-wrap items-center justify-between gap-3 animate-in fade-in duration-200">
          <div className="flex items-center gap-3">
            <span className="px-2.5 py-1 bg-indigo-800 rounded-lg text-xs font-mono font-bold">
              {selectedIds.length} script(s) selected
            </span>
            <span className="text-xs text-indigo-200 hidden sm:inline">
              Batch action on evaluation ledger rows
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Batch Allotment Dropdown */}
            <div className="flex items-center gap-1.5 bg-indigo-950/80 px-2.5 py-1.5 rounded-xl border border-indigo-700">
              <UserCheck className="w-3.5 h-3.5 text-indigo-300" />
              <select
                value={batchEvaluatorId}
                onChange={(e) => setBatchEvaluatorId(e.target.value)}
                className="bg-transparent text-white text-xs font-medium focus:outline-none cursor-pointer max-w-[220px]"
              >
                <option value="" className="text-zinc-800">
                  -- Select Academic Counsellor --
                </option>
                {activeEvaluatorsSorted.map((ev) => {
                  const evalName = ev.evaluatorName || ev.name;
                  const evalDept = ev.department ? ev.department : ev.designation || 'Academic Counsellor';
                  return (
                    <option key={ev.evaluatorCode || ev.id} value={ev.id} className="text-zinc-800">
                      {evalName} ({evalDept})
                    </option>
                  );
                })}
              </select>
              <button
                onClick={handleBatchAllot}
                className="px-2.5 py-1 bg-indigo-500 hover:bg-indigo-400 text-white rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0"
              >
                Allot
              </button>
            </div>

            {/* Batch Re-allot Selected (with unavailability reason & audit trail) */}
            <button
              type="button"
              onClick={() => {
                const selectedSet = new Set(selectedIds);
                const matchedRows = filteredLedger.filter((r: any) =>
                  selectedSet.has((r.Sub_ID || r.subId || r.id) as string)
                ) as CourseEvaluationRecord[];
                if (matchedRows.length === 0) return;
                setReallotModal({
                  isOpen: true,
                  mode: 'scripts',
                  targetRecords: matchedRows,
                  initialTargetEvaluatorId: batchEvaluatorId || '',
                });
              }}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="Re-allot selected scripts to a replacement Academic Counsellor with reason logging"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Re-allot Selected</span>
            </button>

            {/* Batch Lock */}
            <button
              onClick={() => handleBatchLock(true)}
              className="px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer"
              title="Lock marks for selected evaluated scripts"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Lock Marks</span>
            </button>

            {/* Batch Unlock (Admin Only) */}
            {isAdmin && (
              <button
                onClick={() => handleBatchLock(false)}
                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                title="Admin Override: Unlock marks"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Unlock (Admin)</span>
              </button>
            )}

            <button
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1.5 bg-indigo-800 hover:bg-indigo-700 text-indigo-200 rounded-xl text-xs font-medium transition cursor-pointer"
            >
              Deselect
            </button>
          </div>
        </div>
      )}

      {/* Batch Feedback Banner */}
      {batchMessage && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-2.5 rounded-xl text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{batchMessage}</span>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Search */}
          <div className="relative flex-1 min-w-[210px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              placeholder="Search Enrollment, Name, SUB Key, Token..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs text-zinc-800 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[40px]"
            />
          </div>

          {/* Programme Filter */}
          <div className="flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 px-3 py-2 rounded-xl text-xs min-h-[40px]">
            <GraduationCap className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span className="text-zinc-500 font-medium whitespace-nowrap">Programme:</span>
            <select
              id="eval-master-programme-filter"
              value={selectedProgrammeFilter}
              onChange={(e) => setSelectedProgrammeFilter(e.target.value)}
              className="bg-transparent font-bold text-zinc-800 focus:outline-none cursor-pointer max-w-[190px]"
            >
              <option value="ALL">All Programmes ({distinctProgrammes.length})</option>
              {distinctProgrammes.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.code} ({p.count})
                </option>
              ))}
            </select>
          </div>

          {/* Academic Counsellor Allotment Filter */}
          <div className="flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 px-3 py-2 rounded-xl text-xs min-h-[40px]">
            <UserCheck className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span className="text-zinc-500 font-medium whitespace-nowrap">Counsellor:</span>
            <select
              id="eval-master-counsellor-filter"
              value={selectedEvaluatorFilter}
              onChange={(e) => setSelectedEvaluatorFilter(e.target.value)}
              className="bg-transparent font-bold text-zinc-800 focus:outline-none cursor-pointer max-w-[230px]"
            >
              <option value="ALL">All Counsellors</option>
              <option value="UNALLOTTED">
                Unallotted Scripts ({counsellorFilterOptions.unallottedCount})
              </option>
              {counsellorFilterOptions.items.map((ev) => (
                <option key={ev.key} value={ev.key}>
                  {ev.label} ({ev.count})
                </option>
              ))}
            </select>
          </div>

          {/* Cascading Course Filter */}
          <div className="flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 px-3 py-2 rounded-xl text-xs min-h-[40px]">
            <span className="text-zinc-500 font-medium whitespace-nowrap">Course:</span>
            <select
              id="eval-master-course-filter"
              value={selectedCourseFilter}
              onChange={(e) => setSelectedCourseFilter(e.target.value)}
              className="bg-transparent font-bold text-zinc-800 focus:outline-none cursor-pointer max-w-[170px]"
            >
              <option value="ALL">All Courses ({distinctCourses.length})</option>
              {distinctCourses.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {/* Status Filter */}
          <div className="flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 px-3 py-2 rounded-xl text-xs min-h-[40px]">
            <span className="text-zinc-500 font-medium whitespace-nowrap">Status:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-transparent font-bold text-zinc-800 focus:outline-none cursor-pointer"
            >
              <option value="ALL">All Statuses</option>
              <option value="Pending Allotment">Pending Allotment</option>
              <option value="Allotted">Allotted</option>
              <option value="Evaluated">Evaluated</option>
              <option value="Marks Locked">Marks Locked</option>
            </select>
          </div>

          {/* Lock Filter */}
          <div className="flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 px-3 py-2 rounded-xl text-xs min-h-[40px]">
            <span className="text-zinc-500 font-medium whitespace-nowrap">Seal:</span>
            <select
              value={lockFilter}
              onChange={(e) => setLockFilter(e.target.value)}
              className="bg-transparent font-bold text-zinc-800 focus:outline-none cursor-pointer"
            >
              <option value="ALL">All (Locked & Unlocked)</option>
              <option value="LOCKED">Locked / Verified Only</option>
              <option value="UNLOCKED">Editable / Unlocked Only</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-zinc-100 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            {/* Admin Override: Bypass course eligibility filter */}
            {isAdmin && (
              <label className="flex items-center gap-1.5 text-xs text-zinc-600 font-medium cursor-pointer select-none hover:text-zinc-900 transition">
                <input
                  type="checkbox"
                  checked={bypassCourseFilter}
                  onChange={(e) => setBypassCourseFilter(e.target.checked)}
                  className="rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                />
                <span>Show All Evaluators (Bypass course filter)</span>
              </label>
            )}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Clear All Filters</span>
              </button>
            )}
          </div>

          <div className="text-xs text-zinc-500 font-mono tabular-nums">
            Showing <strong className="text-zinc-900">{filteredRecords.length}</strong> of{' '}
            {filteredLedger.length} ledger rows
          </div>
        </div>
      </div>

      {/* Mobile Card View (screens < 768px) */}
      <div className="block md:hidden space-y-3">
        {filteredRecords.length === 0 ? (
          <div className="p-8 text-center bg-white rounded-xl border border-zinc-200 text-zinc-500 text-xs space-y-2.5">
            <p className="font-semibold text-zinc-800">
              No evaluation ledger records match your current selection in {currentSession}.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear All Filters</span>
              </button>
            )}
          </div>
        ) : (
          filteredRecords.map((record: any) => {
            const recordId = record.id || record.Sub_ID || record.subId || record.submissionKey;
            const enr = record.Enrollment_No || record.enrollmentNo || record["Enrollment No"] || "-";
            const studentName = record.Candidate_Name || record.candidateName || record["Candidate Name"] || record.studentName || "-";
            const programmeCode = record.Programme || record.programme || record.programmeCode || "-";
            const courseCode = record.Course_Code || record.courseCode || record["Course Code"] || "-";
            const evaluator = record.Allotted_Evaluator || record.allottedEvaluator || (record.evaluatorName && record.evaluatorCode ? `${record.evaluatorName} (${record.evaluatorCode})` : record.evaluatorName) || "Unallotted";
            const matchedEvObj = evaluators.find((e) =>
              e.id === record.evaluatorId ||
              e.evaluatorCode === record.evaluatorCode ||
              (record.Allotted_Evaluator && (
                record.Allotted_Evaluator === `${e.evaluatorName || e.name} (${e.evaluatorCode})` ||
                record.Allotted_Evaluator.includes(e.evaluatorCode) ||
                record.Allotted_Evaluator.toLowerCase().includes((e.name || e.evaluatorName || '').toLowerCase())
              )) ||
              (record.evaluatorName && (e.evaluatorName === record.evaluatorName || e.name === record.evaluatorName))
            );
            const activeEvaluatorDisplay = matchedEvObj
              ? `${matchedEvObj.evaluatorName || matchedEvObj.name} (${matchedEvObj.evaluatorCode})`
              : (evaluator && evaluator !== 'Unallotted' ? evaluator : 'Unallotted');
            const rawMarks = record.Marks !== undefined && record.Marks !== "" && record.Marks !== null ? record.Marks : (record.marks !== undefined && record.marks !== null ? record.marks : null);
            const numericMarks = rawMarks !== null && rawMarks !== undefined && rawMarks !== "" && !isNaN(Number(rawMarks)) ? Number(rawMarks) : null;
            const gradeInfo = calculateIGNOUGrade(numericMarks);
            const isLocked = Boolean(record.isLocked || record.Status === 'Locked' || record.status === 'Locked' || record.status === 'Marks Locked');
            const submissionKey = record.Sub_ID || record.subId || record.submissionKey || record.id || `SUB-${enr}-${courseCode}`;
            const tokenNo = record.Token_No || record.tokenNo || `TOK-${enr.slice(-4)}`;
            const isSelected = selectedIds.includes(recordId);
            const status = record.Status || record.status || (isLocked ? 'Marks Locked' : numericMarks !== null ? 'Evaluated' : (activeEvaluatorDisplay && activeEvaluatorDisplay !== 'Unallotted') ? 'Allotted' : 'Pending');

            return (
              <div
                key={recordId}
                className={`bg-white border rounded-xl p-4 space-y-3 transition shadow-xs ${
                  isLocked ? 'border-purple-200 bg-purple-50/20' : isSelected ? 'border-indigo-300 bg-indigo-50/20' : 'border-zinc-200'
                }`}
              >
                {/* Header: Course Code, Checkbox & Primary Key */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => handleToggleSelect(recordId)}
                      className="rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                    <span className="px-2.5 py-1 bg-zinc-900 text-white font-mono font-bold rounded-md text-xs">
                      {courseCode}
                    </span>
                    <span className="px-2 py-0.5 bg-zinc-100 text-zinc-800 font-mono text-[11px] rounded font-semibold">
                      {programmeCode}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-indigo-950 font-bold bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
                    {submissionKey}
                  </span>
                </div>

                {/* Candidate Info */}
                <div>
                  <div className="font-bold text-zinc-900 text-sm">{studentName}</div>
                  <div className="text-zinc-500 font-mono text-xs flex items-center gap-2 mt-0.5">
                    <span>Enr: {enr}</span>
                    <span>•</span>
                    <span>{tokenNo}</span>
                  </div>
                </div>

                {/* Evaluator Allotment */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-zinc-600 block">
                      Academic Counsellor Allotment:
                    </label>
                    {((!isLocked && activeEvaluatorDisplay && activeEvaluatorDisplay !== 'Unallotted') ||
                      (isLocked && isAdmin)) && (
                      <button
                        type="button"
                        onClick={() =>
                          setReallotModal({
                            isOpen: true,
                            mode: 'scripts',
                            targetRecords: [record as CourseEvaluationRecord],
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md transition cursor-pointer whitespace-nowrap shrink-0"
                        title={
                          isLocked
                            ? 'Coordinator Override: Re-allot locked script to another counsellor'
                            : 'Re-allot script to a replacement Academic Counsellor'
                        }
                      >
                        <RefreshCw className="w-2.5 h-2.5" />
                        <span>{isLocked ? 'Re-allot (Override)' : 'Re-allot'}</span>
                      </button>
                    )}
                  </div>
                  {isLocked ? (
                    <div className="text-xs font-medium text-zinc-800 bg-zinc-100 px-2.5 py-1.5 rounded-lg border border-zinc-200">
                      {activeEvaluatorDisplay}
                    </div>
                  ) : (
                    <select
                      id={`mobile-allot-eval-${recordId}`}
                      value={activeEvaluatorDisplay}
                      onChange={(e) => handleAllotEvaluator(record, e)}
                      className="w-full text-xs py-2 px-2.5 rounded-lg border border-zinc-300 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                    >
                      <option value="Unallotted">-- Select Academic Counsellor --</option>
                      {activeEvaluatorsSorted.map((ev) => {
                        const evalName = ev.evaluatorName || ev.name;
                        const evalDept = ev.department ? ev.department : ev.designation || 'Academic Counsellor';
                        return (
                          <option key={ev.evaluatorCode || ev.id} value={`${evalName} (${ev.evaluatorCode})`}>
                            {evalName} ({evalDept})
                          </option>
                        );
                      })}
                    </select>
                  )}
                </div>

                {/* Marks & IGNOU Grade */}
                <div className="pt-2 border-t border-zinc-100 flex items-center justify-between gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block mb-1">
                      Marks (0-100)
                    </label>
                    {isLocked ? (
                      <span className="font-mono font-black text-sm text-zinc-900 bg-zinc-100 px-3 py-1 rounded-lg border border-zinc-200">
                        {numericMarks !== null ? `${numericMarks} / 100` : '—'}
                      </span>
                    ) : (
                      <div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            value={numericMarks !== null ? numericMarks : ''}
                            placeholder="0-100"
                            onChange={(e) => onMarksInputChange(recordId, e.target.value)}
                            onBlur={() => {
                              if (marksTimersRef.current[recordId]) {
                                flushMarksSave(recordId);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                                if (marksTimersRef.current[recordId] || latestMarksRef.current[recordId] !== undefined) {
                                  flushMarksSave(recordId);
                                }
                              }
                            }}
                            className="w-20 px-2.5 py-1 text-xs font-mono font-bold border border-zinc-300 rounded-lg text-zinc-900 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          <span className="text-xs text-zinc-400 font-mono">/100</span>
                        </div>
                        {renderMarksSaveIndicator(recordId, numericMarks)}
                      </div>
                    )}
                  </div>

                  <div className="text-right">
                    <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block mb-1">
                      IGNOU Grade
                    </label>
                    <span className={`px-2 py-0.5 text-xs font-bold rounded border ${gradeInfo.badgeClass}`}>
                      Grade {gradeInfo.grade}
                    </span>
                    <span className="text-[10px] text-zinc-500 block mt-0.5 font-medium">
                      {gradeInfo.label}
                    </span>
                  </div>
                </div>

                {/* Lock Status & Action */}
                <div className="pt-2 border-t border-zinc-100 flex items-center justify-between">
                  <div>
                    {isLocked ? (
                      <button
                        onClick={() => setHistoryTargetRecord(record)}
                        className="flex items-center gap-1.5 text-[11px] font-bold text-purple-900 bg-purple-50 hover:bg-purple-100 px-2.5 py-1 rounded-lg border border-purple-200 transition cursor-pointer hover:ring-2 hover:ring-purple-300"
                        title="Click to view complete lifecycle Status History"
                      >
                        <Stamp className="w-3.5 h-3.5 text-purple-700" />
                        <span>LOCKED & SEALED</span>
                        <History className="w-3 h-3 text-purple-500 ml-0.5" />
                      </button>
                    ) : (
                      <button
                        onClick={() => setHistoryTargetRecord(record)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer hover:ring-2 hover:ring-indigo-300 ${
                          status === 'Evaluated'
                            ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200/80 border-emerald-200'
                            : status === 'Allotted'
                            ? 'bg-blue-100 text-blue-800 hover:bg-blue-200/80 border-blue-200'
                            : 'bg-amber-100 text-amber-800 hover:bg-amber-200/80 border-amber-200'
                        }`}
                        title="Click to view complete lifecycle Status History"
                      >
                        <Clock className="w-3 h-3" />
                        <span>{status}</span>
                        <History className="w-3 h-3 text-zinc-500 opacity-70 ml-0.5" />
                      </button>
                    )}
                  </div>

                  <div>
                    {isLocked ? (
                      isAdmin ? (
                        <button
                          onClick={() => handleLockMarks(recordId, false)}
                          className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs"
                        >
                          <Unlock className="w-3 h-3 text-rose-600" />
                          <span>Unlock</span>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] text-zinc-400 bg-zinc-100 px-2 py-1 rounded border border-zinc-200">
                          <Lock className="w-3 h-3" />
                          <span>Sealed</span>
                        </span>
                      )
                    ) : (
                      <button
                        onClick={() => handleLockMarks(recordId, true)}
                        disabled={numericMarks === null}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs ${
                          numericMarks !== null
                            ? 'bg-purple-100 hover:bg-purple-200 text-purple-900 border border-purple-300'
                            : 'bg-zinc-100 text-zinc-400 border border-zinc-200 cursor-not-allowed opacity-60'
                        }`}
                      >
                        <Lock className="w-3 h-3" />
                        <span>Lock</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Primary Unpacked Ledger Table (Desktop >= 768px) */}
      <div className="hidden md:block bg-white border border-zinc-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
          <table className="w-full text-left border-collapse text-xs min-w-[950px]">
            <thead>
              <tr className="bg-zinc-50/80 border-b border-zinc-200 text-zinc-600 font-bold uppercase tracking-wider text-[10px]">
                <th className="p-3.5 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={
                      filteredRecords.length > 0 &&
                      filteredRecords.every((r: any) => selectedIds.includes(r.id || r.Sub_ID || r.subId || r.submissionKey))
                    }
                    onChange={handleSelectAll}
                    className="rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                  />
                </th>
                <th className="p-3.5">Deterministic Key (SUB_ENR_COURSE_TERM)</th>
                <th className="p-3.5">Candidate & Token</th>
                <th className="p-3.5">Course Code</th>
                <th className="p-3.5">Academic Counsellor Allotment</th>
                <th className="p-3.5 w-32">Marks (0-100)</th>
                <th className="p-3.5 w-28">IGNOU Grade</th>
                <th className="p-3.5">Status & Verification Seal</th>
                <th className="p-3.5 text-center w-28">Lock Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-zinc-500">
                    <div className="max-w-sm mx-auto space-y-2.5">
                      <Layers className="w-8 h-8 text-zinc-300 mx-auto" />
                      <p className="font-semibold text-zinc-700">No evaluation ledger records found</p>
                      <p className="text-[11px] text-zinc-500">
                        {hasActiveFilters
                          ? 'No scripts match the active Programme, Academic Counsellor, Course, or Status filters.'
                          : 'Register students via Stage 1 Intake Desk to automatically unpack course scripts.'}
                      </p>
                      {hasActiveFilters && (
                        <button
                          type="button"
                          onClick={resetAllFilters}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Clear All Filters</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRecords.map((record: any) => {
                  const recordId = record.id || record.Sub_ID || record.subId || record.submissionKey;
                  const enr = record.Enrollment_No || record.enrollmentNo || record["Enrollment No"] || "-";
                  const studentName = record.Candidate_Name || record.candidateName || record["Candidate Name"] || record.studentName || "-";
                  const programmeCode = record.Programme || record.programme || record.programmeCode || "-";
                  const courseCode = record.Course_Code || record.courseCode || record["Course Code"] || "-";
                  const evaluator = record.Allotted_Evaluator || record.allottedEvaluator || (record.evaluatorName && record.evaluatorCode ? `${record.evaluatorName} (${record.evaluatorCode})` : record.evaluatorName) || "Unallotted";
                  const matchedEvObj = evaluators.find((e) => {
                    if (record.evaluatorId && (e.id === record.evaluatorId || e.evaluatorCode === record.evaluatorId)) return true;
                    if (record.evaluatorCode && e.evaluatorCode && String(record.evaluatorCode).toUpperCase() === String(e.evaluatorCode).toUpperCase()) return true;
                    if (record.evaluatorName) {
                      const rName = String(record.evaluatorName).trim().toLowerCase();
                      const eName = String(e.evaluatorName || e.name || '').trim().toLowerCase();
                      if (rName && eName && (rName === eName || rName.includes(eName) || eName.includes(rName))) return true;
                    }
                    if (record.Allotted_Evaluator && record.Allotted_Evaluator !== 'Unallotted') {
                      const rawAllot = String(record.Allotted_Evaluator).trim().toLowerCase();
                      const eName = String(e.evaluatorName || e.name || '').trim().toLowerCase();
                      const eCode = String(e.evaluatorCode || '').trim().toLowerCase();
                      if (eCode && rawAllot.includes(eCode)) return true;
                      if (eName && rawAllot.includes(eName)) return true;
                    }
                    return false;
                  });
                  const activeEvaluatorDisplay = matchedEvObj
                    ? `${matchedEvObj.evaluatorName || matchedEvObj.name} (${matchedEvObj.evaluatorCode})`
                    : (evaluator && evaluator !== 'Unallotted' ? evaluator : 'Unallotted');
                  const rawMarks = record.Marks !== undefined && record.Marks !== "" && record.Marks !== null ? record.Marks : (record.marks !== undefined && record.marks !== null ? record.marks : null);
                  const numericMarks = rawMarks !== null && rawMarks !== undefined && rawMarks !== "" && !isNaN(Number(rawMarks)) ? Number(rawMarks) : null;
                  const gradeInfo = calculateIGNOUGrade(numericMarks);
                  const isLocked = Boolean(record.isLocked || record.Status === 'Locked' || record.status === 'Locked' || record.status === 'Marks Locked');
                  const submissionKey = record.Sub_ID || record.subId || record.submissionKey || record.id || `SUB-${enr}-${courseCode}`;
                  const tokenNo = record.Token_No || record.tokenNo || `TOK-${enr.slice(-4)}`;
                  const submissionMode = record.submissionMode || record.mode || "In-Person (Desk)";
                  const isSelected = selectedIds.includes(recordId);

                  return (
                    <tr
                      key={recordId}
                      className={`hover:bg-zinc-50/70 transition ${
                        isLocked
                          ? 'bg-purple-50/15'
                          : isSelected
                          ? 'bg-indigo-50/40'
                          : ''
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="p-3.5 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSelect(recordId)}
                          className="rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        />
                      </td>

                      {/* Primary Key */}
                      <td className="p-3.5 font-mono">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-indigo-950 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100 text-[11px]">
                            {submissionKey}
                          </span>
                        </div>
                        <div className="text-[10px] text-zinc-400 mt-1 flex items-center gap-1">
                          <span>Mode: {submissionMode}</span>
                          {record.consignmentNo && (
                            <span className="text-zinc-600 font-mono font-medium">
                              ({record.consignmentNo})
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Candidate */}
                      <td className="p-3.5">
                        <div className="font-bold text-zinc-900 text-xs">
                          {studentName}
                        </div>
                        <div className="text-zinc-500 font-mono text-[11px]">
                          Enr: {enr}
                        </div>
                        <div className="text-[10px] text-zinc-400 mt-0.5 font-mono">
                          {tokenNo} • {programmeCode}
                        </div>
                      </td>

                      {/* Course Code */}
                      <td className="p-3.5">
                        <span className="inline-block px-2.5 py-1 bg-zinc-100 text-zinc-800 font-mono font-bold rounded-lg border border-zinc-200 text-xs">
                          {courseCode}
                        </span>
                      </td>

                      {/* Academic Counsellor Allotment */}
                      <td className="p-3.5">
                        {isLocked ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-zinc-800">
                                {activeEvaluatorDisplay || 'Unallotted'}
                              </span>
                            </div>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() =>
                                  setReallotModal({
                                    isOpen: true,
                                    mode: 'scripts',
                                    targetRecords: [record as CourseEvaluationRecord],
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md transition cursor-pointer whitespace-nowrap shrink-0"
                                title="Coordinator Override: Re-allot locked script while preserving verified marks"
                              >
                                <RefreshCw className="w-2.5 h-2.5" />
                                <span>Re-allot (Override)</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <select
                              id={`allot-evaluator-select-${recordId}`}
                              value={activeEvaluatorDisplay}
                              onChange={(e) => handleAllotEvaluator(record, e)}
                              className={`w-full max-w-[240px] text-xs py-1.5 px-2 rounded-lg border focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer ${
                                activeEvaluatorDisplay && activeEvaluatorDisplay !== 'Unallotted'
                                  ? 'bg-blue-50/50 border-blue-200 text-blue-950 font-medium'
                                  : 'bg-zinc-50 border-zinc-200 text-zinc-600'
                              }`}
                            >
                              <option value="Unallotted">-- Select Academic Counsellor --</option>
                              {activeEvaluatorDisplay &&
                                activeEvaluatorDisplay !== 'Unallotted' &&
                                !activeEvaluatorsSorted.some(
                                  (ev) => `${ev.evaluatorName || ev.name} (${ev.evaluatorCode})` === activeEvaluatorDisplay
                                ) && (
                                  <option value={activeEvaluatorDisplay}>
                                    {activeEvaluatorDisplay} (Assigned)
                                  </option>
                                )}
                              {activeEvaluatorsSorted.map((ev) => {
                                const evalName = ev.evaluatorName || ev.name;
                                const evalDept = ev.department ? ev.department : ev.designation || 'Academic Counsellor';
                                return (
                                  <option key={ev.evaluatorCode || ev.id} value={`${evalName} (${ev.evaluatorCode})`}>
                                    {evalName} ({evalDept})
                                  </option>
                                );
                              })}
                            </select>

                            <div className="flex items-center justify-between gap-2 max-w-[240px]">
                              {record.allottedDate ? (
                                <p className="text-[10px] text-zinc-400">
                                  Allotted: {formatDate(record.allottedDate)}
                                </p>
                              ) : (
                                <span />
                              )}
                              {activeEvaluatorDisplay && activeEvaluatorDisplay !== 'Unallotted' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReallotModal({
                                      isOpen: true,
                                      mode: 'scripts',
                                      targetRecords: [record as CourseEvaluationRecord],
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-50 border border-amber-200/80 rounded transition cursor-pointer whitespace-nowrap shrink-0"
                                  title="Re-allot script to a replacement Academic Counsellor with unavailability reason"
                                >
                                  <RefreshCw className="w-2.5 h-2.5" />
                                  <span>Re-allot</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Numeric Marks Input (0 - 100) */}
                      <td className="p-3.5">
                        {isLocked ? (
                          <span className="font-mono font-black text-sm text-zinc-900 bg-zinc-100 px-3 py-1 rounded-lg border border-zinc-200">
                            {numericMarks !== null ? `${numericMarks} / 100` : '—'}
                          </span>
                        ) : (
                          <div>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min="0"
                                max="100"
                                value={numericMarks !== null ? numericMarks : ''}
                                placeholder="0-100"
                                onChange={(e) => onMarksInputChange(recordId, e.target.value)}
                                onBlur={() => {
                                  if (marksTimersRef.current[recordId]) {
                                    flushMarksSave(recordId);
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.currentTarget.blur();
                                    if (marksTimersRef.current[recordId] || latestMarksRef.current[recordId] !== undefined) {
                                      flushMarksSave(recordId);
                                    }
                                  }
                                }}
                                className="w-20 px-2.5 py-1 text-xs font-mono font-bold border border-zinc-300 rounded-lg text-zinc-900 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                              />
                              <span className="text-[11px] text-zinc-400 font-mono">/100</span>
                            </div>
                            {renderMarksSaveIndicator(recordId, numericMarks)}
                          </div>
                        )}
                      </td>

                      {/* Real-time IGNOU Grade Badge */}
                      <td className="p-3.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 text-xs font-bold rounded border ${gradeInfo.badgeClass}`}
                          >
                            Grade {gradeInfo.grade}
                          </span>
                        </div>
                        <span className="text-[10px] text-zinc-500 block mt-0.5 font-medium">
                          {gradeInfo.label}
                        </span>
                      </td>

                      {/* Status & Official Verification Seal */}
                      <td className="p-3.5">
                        {isLocked ? (
                          <button
                            onClick={() => setHistoryTargetRecord(record)}
                            className="w-full text-left bg-purple-50 hover:bg-purple-100/90 border border-purple-200 p-2 rounded-xl text-[11px] space-y-0.5 transition cursor-pointer hover:ring-2 hover:ring-purple-300 group"
                            title="Click to view complete lifecycle Status History"
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-1.5 text-purple-900 font-bold tracking-tight">
                                <Stamp className="w-3.5 h-3.5 text-purple-700" />
                                <span>LOCKED & VERIFIED</span>
                              </div>
                              <History className="w-3 h-3 text-purple-400 group-hover:text-purple-700 transition" />
                            </div>
                            <div className="text-[10px] text-purple-800 font-mono font-medium">
                              By:{settings.coordinatorName || 'Dr. Sant K. Gupta'} (Coordinator)
                            </div>
                            <div className="text-[10px] text-purple-600 font-mono">
                              {formatDate(record.lockedAt || new Date().toISOString())}
                            </div>
                          </button>
                        ) : (
                          <div>
                            <button
                              onClick={() => setHistoryTargetRecord(record)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer hover:ring-2 hover:ring-indigo-300 group ${
                                record.status === 'Evaluated' || numericMarks !== null
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200 hover:bg-emerald-200/80'
                                  : record.status === 'Allotted' || (evaluator && evaluator !== 'Unallotted')
                                  ? 'bg-blue-100 text-blue-800 border-blue-200 hover:bg-blue-200/80'
                                  : 'bg-amber-100 text-amber-800 border-amber-200 hover:bg-amber-200/80'
                              }`}
                              title="Click to view complete lifecycle Status History"
                            >
                              <Clock className="w-3 h-3 text-current opacity-80" />
                              <span>
                                {record.status || (numericMarks !== null ? 'Evaluated' : evaluator && evaluator !== 'Unallotted' ? 'Allotted' : 'Pending')}
                              </span>
                              <History className="w-2.5 h-2.5 text-current opacity-60 group-hover:opacity-100 ml-0.5" />
                            </button>
                            <div className="text-[10px] text-zinc-400 mt-1">
                              {numericMarks !== null ? 'Ready to Lock' : 'Pending Entry'}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Lock / Unlock Toggle Button */}
                      <td className="p-3.5 text-center">
                        {isLocked ? (
                          isAdmin ? (
                            <button
                              onClick={() => handleLockMarks(recordId, false)}
                              className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold transition flex items-center justify-center gap-1 cursor-pointer mx-auto shadow-2xs"
                              title="Administrator Override: Click to Unlock"
                            >
                              <Unlock className="w-3 h-3 text-rose-600" />
                              <span>Unlock</span>
                            </button>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-[10px] text-zinc-400 bg-zinc-100 px-2 py-1 rounded border border-zinc-200 cursor-not-allowed"
                              title="Locked by Coordinator. Administrative privilege required to unlock."
                            >
                              <Lock className="w-3 h-3 text-zinc-400" />
                              <span>Sealed</span>
                            </span>
                          )
                        ) : (
                          <button
                            onClick={() => handleLockMarks(recordId, true)}
                            disabled={numericMarks === null}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition flex items-center justify-center gap-1 cursor-pointer mx-auto shadow-2xs ${
                              numericMarks !== null
                                ? 'bg-purple-100 hover:bg-purple-200 text-purple-900 border border-purple-300'
                                : 'bg-zinc-100 text-zinc-400 border border-zinc-200 cursor-not-allowed opacity-60'
                            }`}
                            title={
                              numericMarks !== null
                                ? 'Lock and verify marks'
                                : 'Enter marks before locking'
                            }
                          >
                            <Lock className="w-3 h-3" />
                            <span>Lock</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Printable Award Sheet Modal (Scoped by Programme, Academic Counsellor, and Course) */}
      {isPrintModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-5xl w-full p-6 shadow-2xl space-y-6 my-8 print:m-0 print:p-0 print:shadow-none">
            {/* Modal Controls (Hidden in Print) */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-zinc-200 pb-4 print:hidden">
              <div className="flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-indigo-600 shrink-0" />
                <div>
                  <h3 className="text-base font-bold text-zinc-900">
                    Print Official IGNOU Course Award List
                  </h3>
                  <p className="text-[11px] text-zinc-500 font-mono tabular-nums">
                    {printModalRecords.length} script(s) matching selected scope
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Modal Programme Selector */}
                <select
                  value={printProgrammeFilter}
                  onChange={(e) => setPrintProgrammeFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-zinc-100 border border-zinc-300 rounded-lg text-xs font-bold text-zinc-800 cursor-pointer"
                  title="Filter Award Sheet by Programme"
                >
                  <option value="ALL">All Programmes</option>
                  {distinctProgrammes.map((p) => (
                    <option key={p.code} value={p.code}>
                      Prog: {p.code}
                    </option>
                  ))}
                </select>

                {/* Modal Academic Counsellor Selector */}
                <select
                  value={printEvaluatorFilter}
                  onChange={(e) => setPrintEvaluatorFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-zinc-100 border border-zinc-300 rounded-lg text-xs font-bold text-zinc-800 cursor-pointer max-w-[200px]"
                  title="Filter Award Sheet by Academic Counsellor"
                >
                  <option value="ALL">All Counsellors</option>
                  <option value="UNALLOTTED">Unallotted Only</option>
                  {printModalCounsellorOptions.map((ev) => (
                    <option key={ev.key} value={ev.key}>
                      {ev.label}
                    </option>
                  ))}
                </select>

                {/* Modal Course Selector */}
                <select
                  value={printCourseCode}
                  onChange={(e) => setPrintCourseCode(e.target.value)}
                  className="px-2.5 py-1.5 bg-zinc-100 border border-zinc-300 rounded-lg text-xs font-bold text-zinc-800 cursor-pointer"
                  title="Filter Award Sheet by Course"
                >
                  <option value="ALL">All Courses ({printModalCourses.length})</option>
                  {printModalCourses.map((c) => (
                    <option key={c} value={c}>
                      Course: {c}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => window.print()}
                  disabled={printModalRecords.length === 0}
                  className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Sheet</span>
                </button>

                {onNavigateToSedAwardSheets && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsPrintModalOpen(false);
                      onNavigateToSedAwardSheets();
                    }}
                    className="px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Award className="w-3.5 h-3.5 text-amber-300" />
                    <span>3-Part SED Sheet</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsPrintModalOpen(false)}
                  className="px-3 py-1.5 bg-zinc-200 hover:bg-zinc-300 text-zinc-700 rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  Close
                </button>
              </div>
            </div>

            {/* Printable Formal Award Sheet Content */}
            <div className="p-6 border-2 border-zinc-800 rounded-lg space-y-6 print:border-none print:p-0">
              {/* Institutional Header */}
              <div className="text-center border-b-2 border-zinc-800 pb-4 space-y-1">
                <h1 className="text-lg font-black tracking-wide uppercase text-zinc-950">
                  INDIRA GANDHI NATIONAL OPEN UNIVERSITY
                </h1>
                <p className="text-xs font-bold text-zinc-800">
                  STUDY CENTRE SC-2033 · EVALUATION & EXAMINATION CELL
                </p>
                <p className="text-[11px] text-zinc-600">
                  OFFICIAL ASSIGNMENT EVALUATION MASTER & MARKS AWARD SHEET
                </p>
                <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs font-mono font-bold text-zinc-900 mt-2">
                  <span>SESSION: {currentSession.toUpperCase()}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    PROGRAMME: {printProgrammeFilter === 'ALL' ? 'ALL PROGRAMMES' : printProgrammeFilter}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    COURSE: {printCourseCode === 'ALL' ? 'ALL COURSES' : printCourseCode}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>COUNSELLOR: {printModalCounsellorDisplay}</span>
                  <span aria-hidden="true">·</span>
                  <span>CENTRE: SC-2033</span>
                </div>
              </div>

              {/* Award Table */}
              <table className="w-full text-left border-collapse border border-zinc-800 text-xs">
                <thead>
                  <tr className="bg-zinc-100 border-b border-zinc-800 text-[10px] font-bold uppercase">
                    <th className="border border-zinc-800 p-2 w-10 text-center">S.No</th>
                    <th className="border border-zinc-800 p-2">Enrollment No</th>
                    <th className="border border-zinc-800 p-2">Candidate Name</th>
                    <th className="border border-zinc-800 p-2">Programme / Course</th>
                    <th className="border border-zinc-800 p-2 text-center w-24">Marks (100)</th>
                    <th className="border border-zinc-800 p-2 text-center w-16">Grade</th>
                    <th className="border border-zinc-800 p-2">Academic Counsellor</th>
                    <th className="border border-zinc-800 p-2 text-center w-24">Lock Status</th>
                  </tr>
                </thead>
                <tbody>
                  {printModalRecords.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="border border-zinc-400 p-6 text-center text-zinc-500">
                        No evaluation scripts match the selected Programme, Academic Counsellor, and Course scope.
                      </td>
                    </tr>
                  ) : (
                    printModalRecords.map((row: any, idx: number) => {
                      const rowMarks = getRecordNumericMarks(row);
                      const rowGrade = calculateIGNOUGrade(rowMarks).grade;
                      const rowProg = getRecordProgramme(row) || '—';
                      const rowCourse = getRecordCourseCode(row) || '—';
                      const rowEval = resolveRecordEvaluator(row).label;
                      const rowLocked = getRecordIsLocked(row);
                      const rowEnr = row.Enrollment_No || row.enrollmentNo || row['Enrollment No'] || '—';
                      const rowName = row.Candidate_Name || row.candidateName || row.studentName || '—';

                      return (
                        <tr key={`${row.id || row.Sub_ID || idx}-${idx}`} className="border-b border-zinc-300">
                          <td className="border border-zinc-400 p-2 text-center font-mono tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="border border-zinc-400 p-2 font-mono font-bold tabular-nums">
                            {rowEnr}
                          </td>
                          <td className="border border-zinc-400 p-2 font-semibold">{rowName}</td>
                          <td className="border border-zinc-400 p-2 font-mono text-[11px]">
                            {rowProg} · <strong>{rowCourse}</strong>
                          </td>
                          <td className="border border-zinc-400 p-2 text-center font-mono font-bold text-sm tabular-nums">
                            {rowMarks !== null ? rowMarks : 'AB'}
                          </td>
                          <td className="border border-zinc-400 p-2 text-center font-bold">
                            {rowMarks !== null ? rowGrade : '—'}
                          </td>
                          <td className="border border-zinc-400 p-2 text-[11px]">
                            {rowEval}
                          </td>
                          <td className="border border-zinc-400 p-2 text-center text-[10px] font-bold">
                            {rowLocked ? 'VERIFIED' : 'DRAFT'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>

              {/* Institutional Sign-off Block */}
              <div className="grid grid-cols-2 gap-8 pt-8 text-xs">
                <div className="text-center space-y-8">
                  <div className="h-10 flex items-center justify-center">
                    {printEvaluatorFilter !== 'ALL' && printEvaluatorFilter !== 'UNALLOTTED' && (
                      <span className="font-medium text-zinc-700 text-xs">
                        {printModalCounsellorDisplay}
                      </span>
                    )}
                  </div>
                  <div className="border-t border-zinc-700 pt-1 font-bold">
                    Signature & Seal of Academic Counsellor
                  </div>
                </div>
                <div className="text-center space-y-8">
                  <div className="h-10 flex items-center justify-center">
                    <span className="font-serif italic font-bold text-indigo-900">
                      {settings.coordinatorName || 'Dr. Sant K. Gupta'}
                    </span>
                  </div>
                  <div className="border-t border-zinc-700 pt-1 font-bold">
                    Coordinator Signature & Centre Stamp (SC-2033)
                  </div>
                  <div className="text-[10px] text-zinc-500 font-medium">
                    {settings.coordinatorDesignation || 'Coordinator, IGNOU SC-2033'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Coordinator PIN Challenge Modal for Marks Locking Protection */}
      <CoordinatorPinChallengeModal
        isOpen={pinChallenge.isOpen}
        onClose={() => setPinChallenge((prev) => ({ ...prev, isOpen: false }))}
        onSuccess={pinChallenge.action}
        actionTitle={pinChallenge.title}
        actionDescription={pinChallenge.description}
      />

      {/* Script Status History Audit Trail Modal */}
      <StatusHistoryModal
        isOpen={!!historyTargetRecord}
        onClose={() => setHistoryTargetRecord(null)}
        record={historyTargetRecord}
        history={historyTargetRecord ? getStatusHistoryForEvaluation(historyTargetRecord.id) : []}
      />

      {/* Course_Ledger Column Alignment & Repair Modal */}
      {isRepairModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="bg-slate-900 px-6 py-4 flex items-center justify-between text-white border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-emerald-500/20 rounded-xl text-emerald-400 border border-emerald-500/30">
                  <Wrench className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-white">Course_Ledger Column Alignment & Parity Repair</h3>
                  <p className="text-xs text-slate-400">Realign shifted columns to match your verified 17-column layout in Google Sheets</p>
                </div>
              </div>
              <button
                onClick={() => setIsRepairModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4 overflow-y-auto text-xs text-slate-700">
              {/* Sheet Verification Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-1">
                  <div className="flex items-center justify-between font-bold text-emerald-950 text-xs">
                    <span>Intake_Register Layout</span>
                    <span className="text-[10px] font-mono bg-emerald-200 text-emerald-800 px-1.5 py-0.5 rounded">8 Columns</span>
                  </div>
                  <p className="text-[11px] text-emerald-800">
                    Timestamp · Session · Enrollment_No · Candidate_Name · Contact · Programme · Courses · Official
                  </p>
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700 pt-1">
                    <Check className="w-3.5 h-3.5" />
                    <span>Verified & Aligned (No changes needed)</span>
                  </div>
                </div>

                <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-xl space-y-1">
                  <div className="flex items-center justify-between font-bold text-amber-950 text-xs">
                    <span>Course_Ledger Layout</span>
                    <span className="text-[10px] font-mono bg-amber-200 text-amber-900 px-1.5 py-0.5 rounded">17 Columns</span>
                  </div>
                  <p className="text-[11px] text-amber-800 leading-tight">
                    Sub_ID · Session · Enrollment_No · Candidate_Name · Contact_No · Email_ID · Programme_Code · Course_Code · Component_Type · Allotted_Evaluator · Evaluator_Code · Marks · Grade · Status · Is_Locked · Submission_Date · Submission_Mode
                  </p>
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-800 pt-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    <span>Shift Detected in Col 9 & 12 (Ready for Repair)</span>
                  </div>
                </div>
              </div>

              {/* Diagnosis Details */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                  <Info className="w-4 h-4 text-indigo-600" />
                  <span>Why did Course_Ledger columns get shifted?</span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Your Google Sheet has <strong>17 columns</strong> with <code>Component_Type</code> at Column 9 and <code>Allotted_Evaluator</code> at Column 10. Previous script versions wrote a 12-item array without <code>Component_Type</code> or <code>Evaluator_Code</code>, causing values to shift left:
                </p>
                <div className="bg-white p-2.5 rounded-lg border border-slate-200 space-y-1 font-mono text-[10px] text-slate-700">
                  <div className="flex items-center gap-2">
                    <span className="text-rose-600 font-bold">Col 9 (Component_Type):</span>
                    <span>Received evaluator names or "Unallotted"</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-rose-600 font-bold">Col 10 (Allotted_Evaluator):</span>
                    <span>Left blank</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-rose-600 font-bold">Col 12 (Marks):</span>
                    <span>Received status text like "Pending Allotment" or "Allotted"</span>
                  </div>
                </div>
              </div>

              {/* What This Repair Does */}
              <div className="p-3.5 bg-indigo-50/60 border border-indigo-200 rounded-xl space-y-2">
                <div className="font-bold text-indigo-950 text-xs">
                  Automated Repair Actions Performed:
                </div>
                <ul className="space-y-1 text-[11px] text-indigo-900 list-disc list-inside">
                  <li>Restores <code>Component_Type</code> (Col 9) to <strong>"Theory (TMA)"</strong> or <strong>"Practical"</strong>.</li>
                  <li>Moves counsellors into <code>Allotted_Evaluator</code> (Col 10) and sets <code>Evaluator_Code</code> (Col 11).</li>
                  <li>Cleans non-numeric status text from <code>Marks</code> (Col 12), preserving valid marks.</li>
                  <li>Calculates IGNOU letter grades (Col 13) and sets <code>Status</code> (Col 14) to "Allotted", "Evaluated", or "Marks Locked".</li>
                  <li>Writes <code>Is_Locked</code> (Col 15), <code>Submission_Date</code> (Col 16), and <code>Submission_Mode</code> (Col 17).</li>
                  <li>Commits changes both to local state and directly to your live Google Sheets tab in an atomic batch.</li>
                </ul>
              </div>

              {/* Success summary if completed */}
              {repairResult && (
                <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl flex items-start gap-2.5 text-emerald-950">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold text-xs">Repair Completed Successfully!</div>
                    <p className="text-[11px] text-emerald-800">{repairResult.message}</p>
                    <div className="text-[10px] font-mono text-emerald-700">
                      Total records processed: {repairResult.repairedCount} / {repairResult.totalCount}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="bg-slate-50 px-6 py-4 flex items-center justify-between border-t border-slate-200">
              <span className="text-[11px] text-slate-500 font-mono">
                {courseLedger.length} records in active Course Ledger
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsRepairModalOpen(false)}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-semibold transition cursor-pointer"
                >
                  {repairResult ? 'Close' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    requireEditingAuth('Repair & Realign Course_Ledger Columns', async () => {
                      setIsRepairingLedger(true);
                      try {
                        const res = await repairAndRealignCourseLedger();
                        setRepairResult(res);
                      } finally {
                        setIsRepairingLedger(false);
                      }
                    }, 'Executing automated Course_Ledger column realignment requires operational PIN authorization.');
                  }}
                  disabled={isRepairingLedger}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRepairingLedger ? 'animate-spin' : ''}`} />
                  <span>{isRepairingLedger ? 'Executing Repair...' : 'Execute One-Click Column Repair'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Unified Academic Counsellor Re-allotment / Transfer Modal */}
      <ReallotEvaluatorModal
        isOpen={reallotModal.isOpen}
        onClose={() =>
          setReallotModal({
            isOpen: false,
            mode: 'scripts',
            targetRecords: [],
          })
        }
        mode={reallotModal.mode}
        source="Evaluation Master"
        targetRecords={reallotModal.targetRecords}
        initialTargetEvaluatorId={reallotModal.initialTargetEvaluatorId}
        initialSourceEvaluatorKey={reallotModal.initialSourceEvaluatorKey}
        onSuccess={({ updatedCount, targetEvaluator }) => {
          setSelectedIds([]);
          setBatchMessage(
            `Re-allotted ${updatedCount} script(s) to ${targetEvaluator.evaluatorName || targetEvaluator.name} (${targetEvaluator.evaluatorCode}).`
          );
          setTimeout(() => setBatchMessage(null), 4500);
        }}
      />
    </div>
  );
};
