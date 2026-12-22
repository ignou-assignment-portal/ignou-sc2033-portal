export type SynopsisGivenOption = 'Yes' | 'No' | 'Pending';

export type FinalProjectSubmissionOption = 'Submitted' | 'Pending' | 'Not Submitted';

export type ProjectResultOption = 'Pending' | 'Passed' | 'Failed' | 'Completed';

export type SupervisorRemunerationOption =
  | 'Paid'
  | 'Pending'
  | 'Claim Submitted'
  | 'Not Applicable';

export const SYNOPSIS_GIVEN_OPTIONS: SynopsisGivenOption[] = ['Yes', 'No', 'Pending'];

export const FINAL_PROJECT_SUBMISSION_OPTIONS: FinalProjectSubmissionOption[] = [
  'Submitted',
  'Pending',
  'Not Submitted',
];

export const PROJECT_RESULT_OPTIONS: ProjectResultOption[] = [
  'Pending',
  'Passed',
  'Failed',
  'Completed',
];

export const SUPERVISOR_REMUNERATION_OPTIONS: SupervisorRemunerationOption[] = [
  'Paid',
  'Pending',
  'Claim Submitted',
  'Not Applicable',
];

/** Exact Google Sheet tab name and Row 1 headers (strict order) */
export const PROJECT_RECORDS_SHEET_NAME = 'Project_Records';

export const PROJECT_RECORDS_HEADERS = [
  'Sl. No.',
  'Name',
  'Enrollment Number',
  'Title of the Project',
  'Supervisor Name',
  'Date of Synopsis Approval Received (DD/MM/YYYY)',
  'Synopsis Given to Learner',
  'Final Project Submission',
  'Result',
  'Supervisor Remuneration',
  'Remarks',
  'Last Updated',
] as const;

export interface ProjectWorkRecord {
  slNo: number;
  name: string;
  enrollmentNumber: string;
  projectTitle: string;
  supervisorName: string;
  /** Always formatted DD/MM/YYYY (empty string if not yet received) */
  synopsisApprovalDate: string;
  synopsisGiven: SynopsisGivenOption;
  finalProjectSubmission: FinalProjectSubmissionOption;
  result: ProjectResultOption;
  supervisorRemuneration: SupervisorRemunerationOption;
  remarks: string;
  /** Indian timestamp formatted DD/MM/YYYY HH:mm:ss */
  lastUpdated: string;
  /** Optional read-only display metadata populated from lookup */
  programmeCode?: string;
  session?: string;
}

export interface ProjectWorkFormState {
  name: string;
  enrollmentNumber: string;
  projectTitle: string;
  supervisorName: string;
  /** Bound to native <input type="date"> as YYYY-MM-DD, converted to DD/MM/YYYY on save/display */
  synopsisApprovalDateIso: string;
  synopsisGiven: SynopsisGivenOption;
  finalProjectSubmission: FinalProjectSubmissionOption;
  result: ProjectResultOption;
  supervisorRemuneration: SupervisorRemunerationOption;
  remarks: string;
  programmeCode?: string;
  session?: string;
}

export interface ReadOnlyLearnerMatch {
  enrollmentNumber: string;
  name: string;
  programmeCode?: string;
  session?: string;
  sourceLabel: 'Registered Students' | 'Assignment Intake' | 'Evaluation Master';
}

export interface ProjectWorkSummaryStats {
  total: number;
  synopsisApprovalsReceived: number;
  synopsisGiven: number;
  finalSubmitted: number;
  resultsDeclared: number;
  remunerationPaid: number;
}
