import {
  PROJECT_RECORDS_HEADERS,
  ProjectWorkRecord,
  ProjectWorkSummaryStats,
  ReadOnlyLearnerMatch,
  SynopsisGivenOption,
  FinalProjectSubmissionOption,
  ProjectResultOption,
  SupervisorRemunerationOption,
  SYNOPSIS_GIVEN_OPTIONS,
  FINAL_PROJECT_SUBMISSION_OPTIONS,
  PROJECT_RESULT_OPTIONS,
  SUPERVISOR_REMUNERATION_OPTIONS,
} from './projectWorkTypes';

export const normalizeProjectEnrollment = (val: unknown): string =>
  String(val ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** Convert ISO YYYY-MM-DD or Date-like string to Indian DD/MM/YYYY */
export const toIndianDate = (raw: unknown): string => {
  if (!raw) return '';
  const str = String(raw).trim();
  if (!str) return '';

  // Already DD/MM/YYYY
  const ddmmyyyy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (ddmmyyyy) {
    return `${pad2(Number(ddmmyyyy[1]))}/${pad2(Number(ddmmyyyy[2]))}/${ddmmyyyy[3]}`;
  }

  // ISO YYYY-MM-DD (optionally with time)
  const iso = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${pad2(Number(iso[3]))}/${pad2(Number(iso[2]))}/${iso[1]}`;
  }

  // DD-MM-YYYY
  const dashed = str.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dashed) {
    return `${pad2(Number(dashed[1]))}/${pad2(Number(dashed[2]))}/${dashed[3]}`;
  }

  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return `${pad2(parsed.getDate())}/${pad2(parsed.getMonth() + 1)}/${parsed.getFullYear()}`;
  }

  return str;
};

/** Convert Indian DD/MM/YYYY to HTML date input YYYY-MM-DD */
export const indianDateToIso = (raw: unknown): string => {
  if (!raw) return '';
  const str = String(raw).trim();
  if (!str) return '';

  const iso = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${pad2(Number(iso[2]))}-${pad2(Number(iso[3]))}`;
  }

  const ddmmyyyy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (ddmmyyyy) {
    return `${ddmmyyyy[3]}-${pad2(Number(ddmmyyyy[2]))}-${pad2(Number(ddmmyyyy[1]))}`;
  }

  const dashed = str.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dashed) {
    return `${dashed[3]}-${pad2(Number(dashed[2]))}-${pad2(Number(dashed[1]))}`;
  }

  return '';
};

/** Indian timestamp DD/MM/YYYY HH:mm:ss */
export const formatIndianTimestamp = (date: Date = new Date()): string =>
  `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()} ${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;

const ensureOption = <T extends string>(val: unknown, allowed: T[], fallback: T): T => {
  const s = String(val ?? '').trim();
  const matched = allowed.find((opt) => opt.toLowerCase() === s.toLowerCase());
  return matched ?? fallback;
};

export const normalizeProjectRecord = (raw: any, index = 0): ProjectWorkRecord => {
  const rawSl = Number(raw?.slNo ?? raw?.['Sl. No.'] ?? index + 1);
  const lastUpdatedRaw = raw?.lastUpdated ?? raw?.['Last Updated'] ?? '';
  return {
    slNo: Number.isFinite(rawSl) && rawSl > 0 ? rawSl : index + 1,
    name: String(raw?.name ?? raw?.['Name'] ?? '').trim(),
    enrollmentNumber: normalizeProjectEnrollment(
      raw?.enrollmentNumber ?? raw?.['Enrollment Number'] ?? raw?.enrollmentNo
    ),
    projectTitle: String(raw?.projectTitle ?? raw?.['Title of the Project'] ?? '').trim(),
    supervisorName: String(raw?.supervisorName ?? raw?.['Supervisor Name'] ?? '').trim(),
    synopsisApprovalDate: toIndianDate(
      raw?.synopsisApprovalDate ?? raw?.['Date of Synopsis Approval Received (DD/MM/YYYY)']
    ),
    synopsisGiven: ensureOption<SynopsisGivenOption>(
      raw?.synopsisGiven ?? raw?.['Synopsis Given to Learner'],
      SYNOPSIS_GIVEN_OPTIONS,
      'Pending'
    ),
    finalProjectSubmission: ensureOption<FinalProjectSubmissionOption>(
      raw?.finalProjectSubmission ?? raw?.['Final Project Submission'],
      FINAL_PROJECT_SUBMISSION_OPTIONS,
      'Pending'
    ),
    result: ensureOption<ProjectResultOption>(
      raw?.result ?? raw?.['Result'],
      PROJECT_RESULT_OPTIONS,
      'Pending'
    ),
    supervisorRemuneration: ensureOption<SupervisorRemunerationOption>(
      raw?.supervisorRemuneration ?? raw?.['Supervisor Remuneration'],
      SUPERVISOR_REMUNERATION_OPTIONS,
      'Pending'
    ),
    remarks: String(raw?.remarks ?? raw?.['Remarks'] ?? '').trim(),
    lastUpdated: lastUpdatedRaw ? String(lastUpdatedRaw).trim() : '',
    programmeCode: raw?.programmeCode ? String(raw.programmeCode).trim() : undefined,
    session: raw?.session ? String(raw.session).trim() : undefined,
  };
};

/**
 * Strictly READ-ONLY cross-session learner lookup.
 * Searches across ALL loaded sessions in priority order:
 *   1. studentRegistrations
 *   2. allIntakes
 *   3. allCourseEvaluations
 */
export const lookupLearnerReadOnly = (
  enrollmentInput: string,
  sources: {
    studentRegistrations?: readonly any[];
    allIntakes?: readonly any[];
    allCourseEvaluations?: readonly any[];
  }
): ReadOnlyLearnerMatch | null => {
  const target = normalizeProjectEnrollment(enrollmentInput);
  if (!target) return null;

  const regs = sources.studentRegistrations || [];
  for (let i = regs.length - 1; i >= 0; i--) {
    const rec = regs[i];
    const enr = normalizeProjectEnrollment(rec?.enrollmentNo ?? rec?.Enrollment_No ?? rec?.studentId);
    if (enr === target) {
      const name = String(rec?.studentName ?? rec?.Candidate_Name ?? rec?.name ?? '').trim();
      if (name) {
        return {
          enrollmentNumber: target,
          name,
          programmeCode: String(rec?.programmeCode ?? rec?.Programme_Code ?? rec?.programme ?? '').trim() || undefined,
          session: String(rec?.session ?? rec?.Session ?? '').trim() || undefined,
          sourceLabel: 'Registered Students',
        };
      }
    }
  }

  const intakes = sources.allIntakes || [];
  for (let i = intakes.length - 1; i >= 0; i--) {
    const rec = intakes[i];
    const enr = normalizeProjectEnrollment(rec?.enrollmentNo ?? rec?.Enrollment_No);
    if (enr === target) {
      const name = String(rec?.studentName ?? rec?.Candidate_Name ?? '').trim();
      if (name) {
        return {
          enrollmentNumber: target,
          name,
          programmeCode: String(rec?.programmeCode ?? rec?.Programme_Code ?? '').trim() || undefined,
          session: String(rec?.session ?? rec?.Session ?? '').trim() || undefined,
          sourceLabel: 'Assignment Intake',
        };
      }
    }
  }

  const evals = sources.allCourseEvaluations || [];
  for (let i = evals.length - 1; i >= 0; i--) {
    const rec = evals[i];
    const enr = normalizeProjectEnrollment(rec?.enrollmentNo ?? rec?.Enrollment_No);
    if (enr === target) {
      const name = String(rec?.studentName ?? rec?.Candidate_Name ?? '').trim();
      if (name) {
        return {
          enrollmentNumber: target,
          name,
          programmeCode: String(rec?.programmeCode ?? rec?.Programme_Code ?? '').trim() || undefined,
          session: String(rec?.session ?? rec?.Session ?? '').trim() || undefined,
          sourceLabel: 'Evaluation Master',
        };
      }
    }
  }

  return null;
};

export const computeProjectWorkStats = (
  records: readonly ProjectWorkRecord[]
): ProjectWorkSummaryStats => {
  let synopsisApprovalsReceived = 0;
  let synopsisGiven = 0;
  let finalSubmitted = 0;
  let resultsDeclared = 0;
  let remunerationPaid = 0;

  for (const r of records) {
    if (r.synopsisApprovalDate && r.synopsisApprovalDate.trim() !== '') {
      synopsisApprovalsReceived += 1;
    }
    if (r.synopsisGiven === 'Yes') synopsisGiven += 1;
    if (r.finalProjectSubmission === 'Submitted') finalSubmitted += 1;
    if (r.result === 'Passed' || r.result === 'Completed') resultsDeclared += 1;
    if (r.supervisorRemuneration === 'Paid') remunerationPaid += 1;
  }

  return {
    total: records.length,
    synopsisApprovalsReceived,
    synopsisGiven,
    finalSubmitted,
    resultsDeclared,
    remunerationPaid,
  };
};

/** Neutralize spreadsheet formula injection and escape RFC-4180 CSV cells */
const escapeCsvCell = (value: unknown): string => {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

export const exportProjectRecordsToCsv = (
  records: readonly ProjectWorkRecord[],
  filenamePrefix = 'IGNOU_SC2033_Project_Records'
): void => {
  const headerRow = PROJECT_RECORDS_HEADERS.map(escapeCsvCell).join(',');
  const dataRows = records.map((r) =>
    [
      r.slNo,
      r.name,
      r.enrollmentNumber,
      r.projectTitle,
      r.supervisorName,
      r.synopsisApprovalDate,
      r.synopsisGiven,
      r.finalProjectSubmission,
      r.result,
      r.supervisorRemuneration,
      r.remarks,
      r.lastUpdated,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  // UTF-8 BOM for clean Excel rendering of Indian dates and characters
  const csvContent = '\uFEFF' + [headerRow, ...dataRows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const stamp = toIndianDate(new Date().toISOString()).replace(/\//g, '-');
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}_${stamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
