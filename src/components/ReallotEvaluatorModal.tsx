import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import {
  CourseEvaluationRecord,
  CoursePacket,
  Evaluator,
  REALLOTMENT_REASONS,
  ReallotmentReason,
} from '../types';
import { areCourseCodesEqual } from '../utils/helpers';
import {
  RefreshCw,
  X,
  UserCheck,
  ArrowRight,
  Lock,
  ShieldAlert,
  AlertCircle,
  PackageCheck,
  Printer,
  CheckSquare,
  Square,
} from 'lucide-react';

export type ReallotModalMode = 'scripts' | 'counsellor-bulk' | 'packet';

export interface ReallotEvaluatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: ReallotModalMode;
  source: 'Evaluation Master' | 'Course Packets Ledger';
  targetRecords?: CourseEvaluationRecord[];
  initialTargetEvaluatorId?: string;
  initialSourceEvaluatorKey?: string;
  targetPacket?: CoursePacket | null;
  onSuccess?: (result: {
    updatedCount: number;
    targetEvaluator: Evaluator;
    openDispatchSlip?: boolean;
    updatedPacket?: CoursePacket;
  }) => void;
}

const normalizeEnr = (val: any): string =>
  String(val || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');

export const ReallotEvaluatorModal: React.FC<ReallotEvaluatorModalProps> = ({
  isOpen,
  onClose,
  mode,
  source,
  targetRecords = [],
  initialTargetEvaluatorId = '',
  initialSourceEvaluatorKey = '',
  targetPacket = null,
  onSuccess,
}) => {
  const {
    currentSession,
    sessionCourseEvaluations,
    allCourseEvaluations,
    evaluators,
    isAdmin,
    allotEvaluatorToEvaluations,
    updatePacket,
    requireEditingAuth,
    showToast,
  } = useApp();

  // Shared form state
  const [replacementEvaluatorId, setReplacementEvaluatorId] = useState<string>('');
  const [reason, setReason] = useState<ReallotmentReason>('Academic Counsellor Unavailable');
  const [customNote, setCustomNote] = useState<string>('');
  const [confirmLockedOverride, setConfirmLockedOverride] = useState<boolean>(false);

  // Counsellor-bulk mode state
  const [sourceCounsellorKey, setSourceCounsellorKey] = useState<string>('');
  const [bulkProgramme, setBulkProgramme] = useState<string>('ALL');
  const [bulkCourse, setBulkCourse] = useState<string>('ALL');
  const [includeAllotted, setIncludeAllotted] = useState<boolean>(true);
  const [includeEvaluated, setIncludeEvaluated] = useState<boolean>(true);

  // Packet mode state
  const [packetTransferScope, setPacketTransferScope] = useState<'full' | 'partial'>('full');
  const [selectedPacketEnrollments, setSelectedPacketEnrollments] = useState<string[]>([]);
  const [openSlipAfterTransfer, setOpenSlipAfterTransfer] = useState<boolean>(true);

  // Helper resolvers
  const getRecordId = useCallback(
    (rec: any): string => rec?.id || rec?.Sub_ID || rec?.subId || rec?.submissionKey || '',
    []
  );

  const getRecordProg = useCallback(
    (rec: any): string =>
      String(rec?.Programme_Code || rec?.programmeCode || rec?.Programme || rec?.programme || '')
        .trim()
        .toUpperCase(),
    []
  );

  const getRecordCourse = useCallback(
    (rec: any): string =>
      String(rec?.Course_Code || rec?.courseCode || rec?.['Course Code'] || '')
        .trim()
        .toUpperCase(),
    []
  );

  const getRecordIsLocked = useCallback(
    (rec: any): boolean =>
      Boolean(
        rec?.isLocked ||
          rec?.Status === 'Locked' ||
          rec?.status === 'Locked' ||
          rec?.Status === 'Marks Locked' ||
          rec?.status === 'Marks Locked'
      ),
    []
  );

  const getRecordHasMarks = useCallback((rec: any): boolean => {
    const raw =
      rec?.Marks !== undefined && rec?.Marks !== '' && rec?.Marks !== null
        ? rec.Marks
        : rec?.marks;
    return raw !== null && raw !== undefined && raw !== '' && !isNaN(Number(raw));
  }, []);

  const resolveRecordEvaluator = useCallback(
    (rec: any): { key: string; label: string; evaluatorId: string | null; isUnallotted: boolean } => {
      const rawAllotted = String(rec?.Allotted_Evaluator || rec?.allottedEvaluator || '').trim();
      const rawName = String(rec?.evaluatorName || '').trim();
      const rawCode = String(rec?.evaluatorCode || '').trim();
      const rawId = String(rec?.evaluatorId || '').trim();

      const matchedEv = evaluators.find((e) => {
        if (rawId && (e.id === rawId || e.evaluatorCode === rawId)) return true;
        if (rawCode && e.evaluatorCode && rawCode.toUpperCase() === e.evaluatorCode.toUpperCase()) {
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
        const label = matchedEv.evaluatorCode
          ? `${displayName} (${matchedEv.evaluatorCode})`
          : displayName;
        return {
          key: `EV::${matchedEv.id || matchedEv.evaluatorCode || displayName.toLowerCase()}`,
          label,
          evaluatorId: matchedEv.id,
          isUnallotted: false,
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
          evaluatorId: null,
          isUnallotted: false,
        };
      }

      return {
        key: 'UNALLOTTED',
        label: 'Unallotted',
        evaluatorId: null,
        isUnallotted: true,
      };
    },
    [evaluators]
  );

  // Active counsellors sorted alphabetically with current session workload count
  const activeEvaluatorsWithLoad = useMemo(() => {
    const loadMap = new Map<string, number>();
    sessionCourseEvaluations.forEach((rec) => {
      const resolved = resolveRecordEvaluator(rec);
      if (!resolved.isUnallotted && resolved.evaluatorId) {
        loadMap.set(resolved.evaluatorId, (loadMap.get(resolved.evaluatorId) || 0) + 1);
      }
    });

    return evaluators
      .filter((ev) => (ev.status || (ev as any).Status || 'Active').toLowerCase() === 'active')
      .map((ev) => ({
        evaluator: ev,
        displayName: ev.evaluatorName || ev.name,
        department: ev.department || ev.designation || 'Academic Counsellor',
        currentLoad: loadMap.get(ev.id) || 0,
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [evaluators, sessionCourseEvaluations, resolveRecordEvaluator]);

  // Distinct counsellors who currently hold scripts in active session (for Bulk Transfer mode)
  const counsellorsWithScripts = useMemo(() => {
    const map = new Map<
      string,
      { key: string; label: string; evaluatorId: string | null; count: number }
    >();
    sessionCourseEvaluations.forEach((rec) => {
      const resolved = resolveRecordEvaluator(rec);
      if (resolved.isUnallotted) return;
      const existing = map.get(resolved.key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(resolved.key, {
          key: resolved.key,
          label: resolved.label,
          evaluatorId: resolved.evaluatorId,
          count: 1,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [sessionCourseEvaluations, resolveRecordEvaluator]);

  // Records associated with the target packet (for Packet mode)
  const packetMappedRecords = useMemo(() => {
    if (mode !== 'packet' || !targetPacket) return [];
    const pool =
      allCourseEvaluations.length > 0 ? allCourseEvaluations : sessionCourseEvaluations;
    const enrSet = new Set((targetPacket.assignedEnrollments || []).map(normalizeEnr));

    return pool.filter((rec: any) => {
      const recCourse = getRecordCourse(rec);
      if (!areCourseCodesEqual(recCourse, targetPacket.courseCode)) return false;
      const recSess = String(rec.session || rec.Session || '').trim().toLowerCase();
      const pktSess = String(targetPacket.session || currentSession).trim().toLowerCase();
      if (recSess && pktSess && recSess !== pktSess) return false;
      if (enrSet.size > 0) {
        return enrSet.has(normalizeEnr(rec.enrollmentNo || rec.Enrollment_No));
      }
      return targetPacket.evaluatorId ? rec.evaluatorId === targetPacket.evaluatorId : false;
    });
  }, [
    mode,
    targetPacket,
    allCourseEvaluations,
    sessionCourseEvaluations,
    currentSession,
    getRecordCourse,
  ]);

  // Reset form state whenever modal opens
  useEffect(() => {
    if (!isOpen) return;

    setReason('Academic Counsellor Unavailable');
    setCustomNote('');
    setConfirmLockedOverride(false);
    setBulkProgramme('ALL');
    setBulkCourse('ALL');
    setIncludeAllotted(true);
    setIncludeEvaluated(true);
    setPacketTransferScope('full');
    setOpenSlipAfterTransfer(true);

    if (initialTargetEvaluatorId) {
      const matched = evaluators.find(
        (e) =>
          e.id === initialTargetEvaluatorId ||
          e.evaluatorCode === initialTargetEvaluatorId ||
          `${e.evaluatorName || e.name} (${e.evaluatorCode})` === initialTargetEvaluatorId
      );
      setReplacementEvaluatorId(matched ? matched.id : '');
    } else {
      setReplacementEvaluatorId('');
    }

    if (mode === 'counsellor-bulk') {
      const validInitial =
        initialSourceEvaluatorKey &&
        counsellorsWithScripts.some((c) => c.key === initialSourceEvaluatorKey)
          ? initialSourceEvaluatorKey
          : counsellorsWithScripts[0]?.key || '';
      setSourceCounsellorKey(validInitial);
    }

    if (mode === 'packet' && targetPacket) {
      const initialEnrs =
        targetPacket.assignedEnrollments && targetPacket.assignedEnrollments.length > 0
          ? targetPacket.assignedEnrollments.map(normalizeEnr)
          : packetMappedRecords.map((r) => normalizeEnr(r.enrollmentNo || r.Enrollment_No));
      setSelectedPacketEnrollments(Array.from(new Set(initialEnrs)));
    }
  }, [
    isOpen,
    mode,
    initialTargetEvaluatorId,
    initialSourceEvaluatorKey,
    targetPacket,
    evaluators,
    counsellorsWithScripts,
    packetMappedRecords,
  ]);

  // Bulk mode cascading Programme & Course options for chosen source counsellor
  const bulkCounsellorRecords = useMemo(() => {
    if (mode !== 'counsellor-bulk' || !sourceCounsellorKey) return [];
    return sessionCourseEvaluations.filter(
      (rec) => resolveRecordEvaluator(rec).key === sourceCounsellorKey
    );
  }, [mode, sourceCounsellorKey, sessionCourseEvaluations, resolveRecordEvaluator]);

  const bulkProgrammes = useMemo(() => {
    const set = new Set<string>();
    bulkCounsellorRecords.forEach((r) => {
      const p = getRecordProg(r);
      if (p) set.add(p);
    });
    return Array.from(set).sort();
  }, [bulkCounsellorRecords, getRecordProg]);

  const bulkCourses = useMemo(() => {
    const set = new Set<string>();
    bulkCounsellorRecords.forEach((r) => {
      if (bulkProgramme !== 'ALL' && getRecordProg(r) !== bulkProgramme) return;
      const c = getRecordCourse(r);
      if (c) set.add(c);
    });
    return Array.from(set).sort();
  }, [bulkCounsellorRecords, bulkProgramme, getRecordProg, getRecordCourse]);

  useEffect(() => {
    if (bulkProgramme !== 'ALL' && !bulkProgrammes.includes(bulkProgramme)) {
      setBulkProgramme('ALL');
    }
  }, [bulkProgramme, bulkProgrammes]);

  useEffect(() => {
    if (bulkCourse !== 'ALL' && !bulkCourses.some((c) => areCourseCodesEqual(c, bulkCourse))) {
      setBulkCourse('ALL');
    }
  }, [bulkCourse, bulkCourses]);

  const bulkScopedPool = useMemo(() => {
    return bulkCounsellorRecords.filter((r) => {
      if (bulkProgramme !== 'ALL' && getRecordProg(r) !== bulkProgramme) return false;
      if (bulkCourse !== 'ALL' && !areCourseCodesEqual(getRecordCourse(r), bulkCourse)) return false;
      return true;
    });
  }, [bulkCounsellorRecords, bulkProgramme, bulkCourse, getRecordProg, getRecordCourse]);

  const bulkCounts = useMemo(() => {
    let allotted = 0;
    let evaluated = 0;
    let locked = 0;
    bulkScopedPool.forEach((r) => {
      if (getRecordIsLocked(r)) locked++;
      else if (getRecordHasMarks(r)) evaluated++;
      else allotted++;
    });
    return { allotted, evaluated, locked, total: bulkScopedPool.length };
  }, [bulkScopedPool, getRecordIsLocked, getRecordHasMarks]);

  // Compute the exact candidate scripts targeted by the current mode & selections
  const resolvedTargetRecords = useMemo(() => {
    if (mode === 'scripts') {
      return targetRecords;
    }
    if (mode === 'counsellor-bulk') {
      return bulkScopedPool.filter((r) => {
        const locked = getRecordIsLocked(r);
        if (locked) return isAdmin && confirmLockedOverride;
        const hasMarks = getRecordHasMarks(r);
        if (hasMarks) return includeEvaluated;
        return includeAllotted;
      });
    }
    if (mode === 'packet') {
      if (packetTransferScope === 'full') return packetMappedRecords;
      const picked = new Set(selectedPacketEnrollments.map(normalizeEnr));
      return packetMappedRecords.filter((r) =>
        picked.has(normalizeEnr(r.enrollmentNo || r.Enrollment_No))
      );
    }
    return [];
  }, [
    mode,
    targetRecords,
    bulkScopedPool,
    isAdmin,
    confirmLockedOverride,
    includeEvaluated,
    includeAllotted,
    packetTransferScope,
    packetMappedRecords,
    selectedPacketEnrollments,
    getRecordIsLocked,
    getRecordHasMarks,
  ]);

  // Analyze locked vs unlocked scripts in the target set
  const targetStats = useMemo(() => {
    const lockedRecords = resolvedTargetRecords.filter(getRecordIsLocked);
    const unlockedRecords = resolvedTargetRecords.filter((r) => !getRecordIsLocked(r));
    const prevLabels = new Set<string>();
    const prevIds = new Set<string>();

    if (mode === 'packet' && targetPacket?.evaluatorId) {
      const pktEv = evaluators.find(
        (e) => e.id === targetPacket.evaluatorId || e.evaluatorCode === targetPacket.evaluatorId
      );
      if (pktEv) {
        prevLabels.add(`${pktEv.evaluatorName || pktEv.name} (${pktEv.evaluatorCode})`);
        prevIds.add(pktEv.id);
      } else {
        prevLabels.add(targetPacket.evaluatorId);
      }
    } else if (mode === 'counsellor-bulk' && sourceCounsellorKey) {
      const src = counsellorsWithScripts.find((c) => c.key === sourceCounsellorKey);
      if (src) {
        prevLabels.add(src.label);
        if (src.evaluatorId) prevIds.add(src.evaluatorId);
      }
    } else {
      resolvedTargetRecords.forEach((r) => {
        const resolved = resolveRecordEvaluator(r);
        if (!resolved.isUnallotted) {
          prevLabels.add(resolved.label);
          if (resolved.evaluatorId) prevIds.add(resolved.evaluatorId);
        }
      });
    }

    // In bulk mode, total locked scripts in the scoped pool (for showing Coordinator override option)
    const poolLockedCount =
      mode === 'counsellor-bulk' ? bulkCounts.locked : lockedRecords.length;

    const effectiveCount =
      mode === 'packet' && packetTransferScope === 'full'
        ? Math.max(targetPacket?.scriptCount || 0, resolvedTargetRecords.length)
        : mode === 'scripts' || mode === 'packet'
        ? unlockedRecords.length + (isAdmin && confirmLockedOverride ? lockedRecords.length : 0)
        : resolvedTargetRecords.length;

    return {
      totalSelected: resolvedTargetRecords.length,
      unlockedCount: unlockedRecords.length,
      lockedCount: lockedRecords.length,
      poolLockedCount,
      effectiveCount,
      prevLabels: Array.from(prevLabels),
      singleSourceEvaluatorId: prevIds.size === 1 ? Array.from(prevIds)[0] : null,
    };
  }, [
    resolvedTargetRecords,
    mode,
    targetPacket,
    evaluators,
    sourceCounsellorKey,
    counsellorsWithScripts,
    resolveRecordEvaluator,
    bulkCounts.locked,
    packetTransferScope,
    isAdmin,
    confirmLockedOverride,
    getRecordIsLocked,
  ]);

  const selectedReplacementObj = useMemo(
    () => evaluators.find((e) => e.id === replacementEvaluatorId) || null,
    [evaluators, replacementEvaluatorId]
  );

  // Validation
  const validationError = useMemo(() => {
    if (mode === 'counsellor-bulk' && !sourceCounsellorKey) {
      return 'Select the unavailable Academic Counsellor whose scripts should be transferred.';
    }
    if (mode === 'packet' && packetTransferScope === 'partial' && selectedPacketEnrollments.length === 0) {
      return 'Select at least one script from the packet to transfer.';
    }
    if (targetStats.effectiveCount === 0) {
      if (targetStats.poolLockedCount > 0 && !isAdmin) {
        return 'Selected script(s) are marks-locked and require Coordinator privilege to re-allot.';
      }
      if (targetStats.poolLockedCount > 0 && isAdmin && !confirmLockedOverride) {
        return 'Enable Coordinator Override below to re-allot marks-locked scripts.';
      }
      return 'No eligible scripts selected for re-allotment.';
    }
    if (!replacementEvaluatorId || !selectedReplacementObj) {
      return 'Select a replacement Academic Counsellor.';
    }
    if (
      targetStats.singleSourceEvaluatorId &&
      targetStats.singleSourceEvaluatorId === replacementEvaluatorId
    ) {
      return 'Replacement Academic Counsellor must differ from the currently allotted counsellor.';
    }
    if (reason === 'Other' && !customNote.trim()) {
      return 'Please enter a brief explanation when selecting "Other" as the reason.';
    }
    if (
      (mode === 'scripts' || mode === 'packet') &&
      targetStats.lockedCount > 0 &&
      targetStats.unlockedCount === 0 &&
      (!isAdmin || !confirmLockedOverride)
    ) {
      return isAdmin
        ? 'Confirm Coordinator Override to re-allot marks-locked script(s).'
        : 'Locked scripts cannot be re-allotted by Desk Officials.';
    }
    return null;
  }, [
    mode,
    sourceCounsellorKey,
    packetTransferScope,
    selectedPacketEnrollments.length,
    targetStats,
    isAdmin,
    confirmLockedOverride,
    replacementEvaluatorId,
    selectedReplacementObj,
    reason,
    customNote,
  ]);

  if (!isOpen) return null;

  const togglePacketEnrollment = (enr: string) => {
    const clean = normalizeEnr(enr);
    setSelectedPacketEnrollments((prev) =>
      prev.includes(clean) ? prev.filter((item) => item !== clean) : [...prev, clean]
    );
  };

  const handleConfirmSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (validationError || !selectedReplacementObj) return;

    const replacementLabel = `${selectedReplacementObj.evaluatorName || selectedReplacementObj.name} (${selectedReplacementObj.evaluatorCode})`;
    const allowLockedOverride = Boolean(isAdmin && confirmLockedOverride);
    const reallotOptions = {
      reason,
      customNote: customNote.trim() || undefined,
      allowLockedOverride,
      source,
      packetNumber: targetPacket?.packetNumber,
      isReallotment: true,
    };

    const actionTitle =
      mode === 'packet' && targetPacket
        ? `Re-allot Packet ${targetPacket.packetNumber}`
        : `Re-allot ${targetStats.effectiveCount} Script(s) to ${replacementLabel}`;

    const actionDescription = `Confirm transferring ${targetStats.effectiveCount} script(s) to ${replacementLabel} (Reason: ${reason}). Operational PIN verification is required.`;

    requireEditingAuth(
      actionTitle,
      () => {
        if (mode === 'packet' && targetPacket) {
          const allPacketEnrs =
            targetPacket.assignedEnrollments && targetPacket.assignedEnrollments.length > 0
              ? targetPacket.assignedEnrollments
              : packetMappedRecords.map((r) => r.enrollmentNo || r.Enrollment_No || '');

          const isFullPacketTransfer =
            packetTransferScope === 'full' ||
            selectedPacketEnrollments.length >= allPacketEnrs.length;

          if (isFullPacketTransfer) {
            const today = new Date().toISOString().split('T')[0];
            const updatedFields: Partial<CoursePacket> = {
              evaluatorId: selectedReplacementObj.id,
              assignedDate: today,
              status: targetPacket.status === 'Evaluated' ? 'Evaluated' : 'Dispatched',
              assignedEnrollments: allPacketEnrs,
              scriptCount: allPacketEnrs.length || targetPacket.scriptCount,
            };
            updatePacket(targetPacket.id, updatedFields, reallotOptions);

            const reasonDetail = customNote.trim() ? `${reason} (${customNote.trim()})` : reason;
            const transferNote = `Re-allotted on ${today} to ${replacementLabel} (${reasonDetail})`;
            const nextNotes =
              targetPacket.notes && targetPacket.notes.trim()
                ? `${targetPacket.notes} | ${transferNote}`
                : transferNote;
            const updatedPacketSnapshot: CoursePacket = {
              ...targetPacket,
              ...updatedFields,
              notes: nextNotes,
            };

            showToast(
              `Packet ${targetPacket.packetNumber} re-allotted to ${replacementLabel} & synced.`,
              'success'
            );
            onClose();
            onSuccess?.({
              updatedCount: updatedPacketSnapshot.scriptCount,
              targetEvaluator: selectedReplacementObj,
              openDispatchSlip: openSlipAfterTransfer,
              updatedPacket: updatedPacketSnapshot,
            });
            return;
          }

          // Partial packet transfer: split chosen scripts to replacement counsellor via allotEvaluatorToEvaluations
          const pickedSet = new Set(selectedPacketEnrollments.map(normalizeEnr));
          const idsToTransfer = packetMappedRecords
            .filter((r) => pickedSet.has(normalizeEnr(r.enrollmentNo || r.Enrollment_No)))
            .map(getRecordId)
            .filter(Boolean);

          if (idsToTransfer.length > 0) {
            const result = allotEvaluatorToEvaluations(
              idsToTransfer,
              selectedReplacementObj.id,
              reallotOptions
            );
            onClose();
            onSuccess?.({
              updatedCount: result.updatedCount,
              targetEvaluator: selectedReplacementObj,
              openDispatchSlip: false,
            });
          } else {
            // Fallback if scripts are not unpacked in courseEvaluations yet: update packet enrollment split directly
            const remainingEnrs = allPacketEnrs.filter((enr) => !pickedSet.has(normalizeEnr(enr)));
            updatePacket(
              targetPacket.id,
              {
                assignedEnrollments: remainingEnrs,
                scriptCount: remainingEnrs.length,
              },
              reallotOptions
            );
            showToast(
              `Transferred ${selectedPacketEnrollments.length} script(s) out of ${targetPacket.packetNumber}.`,
              'success'
            );
            onClose();
            onSuccess?.({
              updatedCount: selectedPacketEnrollments.length,
              targetEvaluator: selectedReplacementObj,
              openDispatchSlip: false,
            });
          }
          return;
        }

        // Modes 'scripts' & 'counsellor-bulk'
        const targetIds = resolvedTargetRecords.map(getRecordId).filter(Boolean);
        const result = allotEvaluatorToEvaluations(
          targetIds,
          selectedReplacementObj.id,
          reallotOptions
        );

        onClose();
        onSuccess?.({
          updatedCount: result.updatedCount,
          targetEvaluator: selectedReplacementObj,
        });
      },
      actionDescription
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl border border-zinc-200 shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Sticky Header */}
        <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 bg-indigo-50 border border-indigo-200 rounded-xl text-indigo-700 shrink-0">
              <RefreshCw className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-zinc-900 truncate">
                {mode === 'packet' && targetPacket
                  ? `Re-allot Evaluation Packet · ${targetPacket.packetNumber}`
                  : mode === 'counsellor-bulk'
                  ? 'Re-allot Scripts from Unavailable Academic Counsellor'
                  : 'Re-allot Academic Counsellor'}
              </h3>
              <p className="text-xs text-zinc-500 truncate">
                {source} · Cycle: {currentSession}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100 rounded-xl transition-colors cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <form onSubmit={handleConfirmSubmit} className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Mode-Specific Source Selection */}
          {mode === 'counsellor-bulk' && (
            <div className="space-y-3 pb-4 border-b border-zinc-100">
              <div>
                <label
                  htmlFor="reallot-source-counsellor"
                  className="block font-semibold text-zinc-800 mb-1.5"
                >
                  Unavailable Academic Counsellor <span className="text-rose-600">*</span>
                </label>
                {counsellorsWithScripts.length === 0 ? (
                  <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-xl text-zinc-500">
                    No allotted Academic Counsellors found in {currentSession}.
                  </div>
                ) : (
                  <select
                    id="reallot-source-counsellor"
                    value={sourceCounsellorKey}
                    onChange={(e) => setSourceCounsellorKey(e.target.value)}
                    className="w-full px-3 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-xs font-semibold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[40px]"
                  >
                    {counsellorsWithScripts.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label} — {c.count} script{c.count === 1 ? '' : 's'}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {sourceCounsellorKey && (
                <>
                  {/* Optional Programme & Course Narrowing */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-zinc-600 mb-1">
                        Filter by Programme (Optional)
                      </label>
                      <select
                        value={bulkProgramme}
                        onChange={(e) => setBulkProgramme(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-xl text-xs font-semibold text-zinc-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[38px]"
                      >
                        <option value="ALL">All Programmes ({bulkProgrammes.length})</option>
                        {bulkProgrammes.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-zinc-600 mb-1">
                        Filter by Course (Optional)
                      </label>
                      <select
                        value={bulkCourse}
                        onChange={(e) => setBulkCourse(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-xl text-xs font-semibold text-zinc-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[38px]"
                      >
                        <option value="ALL">All Courses ({bulkCourses.length})</option>
                        {bulkCourses.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Scope Breakdown Checkboxes */}
                  <div className="space-y-2 pt-1">
                    <span className="block font-semibold text-zinc-700">
                      Scripts to Transfer ({bulkCounts.total} total under selected counsellor)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <label className="flex items-center justify-between gap-2 p-2.5 bg-zinc-50 border border-zinc-200 rounded-xl cursor-pointer hover:bg-zinc-100/80 transition-colors">
                        <span className="flex items-center gap-2 font-medium text-zinc-800">
                          <input
                            type="checkbox"
                            checked={includeAllotted}
                            onChange={(e) => setIncludeAllotted(e.target.checked)}
                            className="rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>Allotted (Unevaluated)</span>
                        </span>
                        <span className="font-mono tabular-nums font-bold text-blue-800">
                          {bulkCounts.allotted}
                        </span>
                      </label>

                      <label className="flex items-center justify-between gap-2 p-2.5 bg-zinc-50 border border-zinc-200 rounded-xl cursor-pointer hover:bg-zinc-100/80 transition-colors">
                        <span className="flex items-center gap-2 font-medium text-zinc-800">
                          <input
                            type="checkbox"
                            checked={includeEvaluated}
                            onChange={(e) => setIncludeEvaluated(e.target.checked)}
                            className="rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>Evaluated (Unlocked)</span>
                        </span>
                        <span className="font-mono tabular-nums font-bold text-emerald-800">
                          {bulkCounts.evaluated}
                        </span>
                      </label>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {mode === 'packet' && targetPacket && (
            <div className="space-y-3 pb-4 border-b border-zinc-100">
              <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-xl space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-bold text-zinc-900 text-sm">
                    {targetPacket.packetNumber}
                  </span>
                  <span className="font-mono tabular-nums text-xs text-zinc-600">
                    {targetPacket.programmeCode} · <strong>{targetPacket.courseCode}</strong> ·{' '}
                    {targetPacket.scriptCount} scripts
                  </span>
                </div>
                <div className="text-zinc-600">
                  Current Counsellor:{' '}
                  <strong className="text-zinc-900">
                    {targetStats.prevLabels[0] || 'Unassigned'}
                  </strong>
                </div>
              </div>

              {/* Full Packet vs Partial Split Toggle */}
              {packetMappedRecords.length > 1 && (
                <div className="space-y-2">
                  <span className="block font-semibold text-zinc-800">Transfer Scope</span>
                  <div className="grid grid-cols-2 gap-2 p-1 bg-zinc-100 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setPacketTransferScope('full')}
                      className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        packetTransferScope === 'full'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Entire Packet ({targetPacket.scriptCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPacketTransferScope('partial')}
                      className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        packetTransferScope === 'partial'
                          ? 'bg-white text-zinc-900 shadow-2xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Split Specific Scripts ({selectedPacketEnrollments.length})
                    </button>
                  </div>

                  {packetTransferScope === 'partial' && (
                    <div className="border border-zinc-200 rounded-xl overflow-hidden">
                      <div className="px-3 py-2 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-zinc-700">
                          Select scripts to detach into replacement counsellor&apos;s packet
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedPacketEnrollments(
                                packetMappedRecords.map((r) =>
                                  normalizeEnr(r.enrollmentNo || r.Enrollment_No)
                                )
                              )
                            }
                            className="text-indigo-700 hover:underline font-semibold cursor-pointer"
                          >
                            All
                          </button>
                          <span className="text-zinc-300">·</span>
                          <button
                            type="button"
                            onClick={() => setSelectedPacketEnrollments([])}
                            className="text-zinc-600 hover:underline font-semibold cursor-pointer"
                          >
                            None
                          </button>
                        </div>
                      </div>
                      <div className="max-h-40 overflow-y-auto divide-y divide-zinc-100">
                        {packetMappedRecords.map((rec) => {
                          const enr = normalizeEnr(rec.enrollmentNo || rec.Enrollment_No);
                          const isChecked = selectedPacketEnrollments.includes(enr);
                          const locked = getRecordIsLocked(rec);
                          return (
                            <label
                              key={getRecordId(rec) || enr}
                              className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-zinc-50 cursor-pointer"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                {isChecked ? (
                                  <CheckSquare className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                ) : (
                                  <Square className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                )}
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => togglePacketEnrollment(enr)}
                                  className="sr-only"
                                />
                                <span className="font-mono font-bold text-zinc-800 tabular-nums">
                                  {enr}
                                </span>
                                <span className="text-zinc-600 truncate">
                                  {rec.studentName || rec.Candidate_Name || 'Candidate'}
                                </span>
                              </span>
                              <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                                {locked ? 'Locked' : getRecordHasMarks(rec) ? 'Evaluated' : 'Allotted'}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* From -> To Transfer Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-3 p-3.5 bg-zinc-50 border border-zinc-200 rounded-xl">
            <div className="min-w-0">
              <span className="text-[11px] font-medium text-zinc-500 block">
                Current Allotment
              </span>
              <span className="font-semibold text-zinc-900 block truncate mt-0.5">
                {targetStats.prevLabels.length === 0
                  ? 'Unallotted'
                  : targetStats.prevLabels.length === 1
                  ? targetStats.prevLabels[0]
                  : `${targetStats.prevLabels.length} Counsellors`}
              </span>
              <span className="text-[11px] font-mono tabular-nums text-zinc-500">
                {targetStats.effectiveCount} script{targetStats.effectiveCount === 1 ? '' : 's'} to
                transfer
              </span>
            </div>

            <div className="hidden sm:flex items-center justify-center text-zinc-400">
              <ArrowRight className="w-4 h-4" />
            </div>

            <div className="min-w-0">
              <span className="text-[11px] font-medium text-zinc-500 block">
                Replacement Counsellor
              </span>
              <span className="font-semibold text-indigo-900 block truncate mt-0.5">
                {selectedReplacementObj
                  ? `${selectedReplacementObj.evaluatorName || selectedReplacementObj.name} (${selectedReplacementObj.evaluatorCode})`
                  : 'Select below...'}
              </span>
              <span className="text-[11px] text-zinc-500">
                {selectedReplacementObj
                  ? selectedReplacementObj.department ||
                    selectedReplacementObj.designation ||
                    'Academic Counsellor'
                  : 'Active faculty directory'}
              </span>
            </div>
          </div>

          {/* Script Preview for 'scripts' Mode */}
          {mode === 'scripts' && targetRecords.length > 0 && (
            <div className="border border-zinc-200 rounded-xl overflow-hidden">
              <div className="px-3 py-2 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between text-[11px]">
                <span className="font-semibold text-zinc-700">
                  Selected Script{targetRecords.length === 1 ? '' : 's'}
                </span>
                <span className="font-mono tabular-nums text-zinc-500">
                  {targetStats.unlockedCount} unlocked · {targetStats.lockedCount} locked
                </span>
              </div>
              <div className="divide-y divide-zinc-100 max-h-36 overflow-y-auto">
                {targetRecords.slice(0, 6).map((rec) => {
                  const locked = getRecordIsLocked(rec);
                  return (
                    <div
                      key={getRecordId(rec)}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-bold text-zinc-900 tabular-nums">
                          {rec.enrollmentNo || rec.Enrollment_No}
                        </span>
                        <span className="text-zinc-400 mx-1.5">·</span>
                        <span className="text-zinc-800 font-medium">
                          {rec.studentName || rec.Candidate_Name}
                        </span>
                        <span className="text-zinc-400 mx-1.5">·</span>
                        <span className="font-mono text-zinc-600">{getRecordCourse(rec)}</span>
                      </div>
                      <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                        {locked ? 'Locked' : getRecordHasMarks(rec) ? 'Evaluated' : 'Allotted'}
                      </span>
                    </div>
                  );
                })}
                {targetRecords.length > 6 && (
                  <div className="px-3 py-1.5 text-[11px] text-zinc-500 bg-zinc-50/70 font-mono tabular-nums">
                    + {targetRecords.length - 6} more script(s) included
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Replacement Academic Counsellor Selector */}
          <div>
            <label
              htmlFor="reallot-replacement-counsellor"
              className="block font-semibold text-zinc-800 mb-1.5"
            >
              Replacement Academic Counsellor <span className="text-rose-600">*</span>
            </label>
            <select
              id="reallot-replacement-counsellor"
              value={replacementEvaluatorId}
              onChange={(e) => setReplacementEvaluatorId(e.target.value)}
              className="w-full px-3 py-2.5 bg-white border border-zinc-300 rounded-xl text-xs font-semibold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[40px]"
              required
            >
              <option value="">-- Choose Replacement Academic Counsellor --</option>
              {activeEvaluatorsWithLoad.map(({ evaluator, displayName, department, currentLoad }) => {
                const isSameAsSource = targetStats.singleSourceEvaluatorId === evaluator.id;
                return (
                  <option
                    key={evaluator.id}
                    value={evaluator.id}
                    disabled={isSameAsSource}
                  >
                    {displayName} ({evaluator.evaluatorCode}) — {department} · {currentLoad}{' '}
                    script{currentLoad === 1 ? '' : 's'}
                    {isSameAsSource ? ' (Current)' : ''}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Preset Reason & Optional Custom Note */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="reallot-reason" className="block font-semibold text-zinc-800 mb-1.5">
                Reason for Re-allotment <span className="text-rose-600">*</span>
              </label>
              <select
                id="reallot-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value as ReallotmentReason)}
                className="w-full px-3 py-2.5 bg-white border border-zinc-300 rounded-xl text-xs font-semibold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[40px]"
              >
                {REALLOTMENT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="reallot-custom-note"
                className="block font-semibold text-zinc-800 mb-1.5"
              >
                Additional Note {reason === 'Other' ? <span className="text-rose-600">*</span> : '(Optional)'}
              </label>
              <input
                id="reallot-custom-note"
                type="text"
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="e.g., On medical leave until 18th; Coordinator approved"
                className="w-full px-3 py-2.5 bg-white border border-zinc-300 rounded-xl text-xs text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[40px]"
              />
            </div>
          </div>

          {/* Coordinator Override Notice for Marks-Locked Scripts */}
          {targetStats.poolLockedCount > 0 && (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
              <div className="flex items-start gap-2 text-amber-950">
                {isAdmin ? (
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                ) : (
                  <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1">
                  <div className="font-bold text-xs">
                    {targetStats.poolLockedCount} Marks-Locked Script
                    {targetStats.poolLockedCount === 1 ? '' : 's'} Detected
                  </div>
                  <p className="text-[11px] text-amber-900 leading-relaxed">
                    {isAdmin
                      ? 'Verified marks, IGNOU grades, and Coordinator lock seals remain intact during override. Only the attributed Academic Counsellor is updated and recorded in the Forensic Audit Trail.'
                      : 'Marks-locked scripts are protected under Coordinator governance and will be skipped automatically.'}
                  </p>
                </div>
              </div>

              {isAdmin && (
                <label className="flex items-center gap-2 pt-1 text-xs font-semibold text-amber-950 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={confirmLockedOverride}
                    onChange={(e) => setConfirmLockedOverride(e.target.checked)}
                    className="rounded border-amber-400 text-indigo-700 focus:ring-indigo-500"
                  />
                  <span>
                    Apply Coordinator Override to include {targetStats.poolLockedCount} marks-locked
                    script{targetStats.poolLockedCount === 1 ? '' : 's'}
                  </span>
                </label>
              )}
            </div>
          )}

          {/* Optional Print Updated Dispatch Slip Toggle (Packet Full Transfer Mode) */}
          {mode === 'packet' && packetTransferScope === 'full' && (
            <label className="flex items-center gap-2 p-3 bg-zinc-50 border border-zinc-200 rounded-xl cursor-pointer select-none">
              <input
                type="checkbox"
                checked={openSlipAfterTransfer}
                onChange={(e) => setOpenSlipAfterTransfer(e.target.checked)}
                className="rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
              />
              <Printer className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <span className="font-medium text-zinc-800">
                Open updated Packet Dispatch Slip immediately for printing
              </span>
            </label>
          )}

          {/* Inline Validation Hint */}
          {validationError && (
            <div className="flex items-center gap-2 text-[11px] text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2 rounded-xl">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="pt-3 border-t border-zinc-200 flex items-center justify-between gap-3">
            <span className="text-[11px] text-zinc-500 hidden sm:inline">
              Logged to Status History, Audit Trail &amp; Google Sheets
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-300 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[38px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={Boolean(validationError)}
                className="px-4 py-2 bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 min-h-[38px]"
              >
                {mode === 'packet' ? (
                  <PackageCheck className="w-3.5 h-3.5" />
                ) : (
                  <UserCheck className="w-3.5 h-3.5" />
                )}
                <span>
                  Confirm Re-allotment ({targetStats.effectiveCount})
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
