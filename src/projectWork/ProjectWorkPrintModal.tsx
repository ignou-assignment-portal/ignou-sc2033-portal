import React from 'react';
import { Printer, X } from 'lucide-react';
import { ProjectWorkRecord } from './projectWorkTypes';
import { toIndianDate } from './projectWorkUtils';

interface ProjectWorkPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  records: ProjectWorkRecord[];
  institutionName?: string;
  centreCode?: string;
  regionalCentreCode?: string;
  coordinatorName?: string;
  filterDescription?: string;
}

export const ProjectWorkPrintModal: React.FC<ProjectWorkPrintModalProps> = ({
  isOpen,
  onClose,
  records,
  institutionName = 'IGNOU Study Centre SC-2033',
  centreCode = 'SC-2033',
  regionalCentreCode = '',
  coordinatorName = '',
  filterDescription = 'All Records',
}) => {
  if (!isOpen) return null;

  const printDate = toIndianDate(new Date().toISOString());
  const synopsisApprovals = records.filter((r) => Boolean(r.synopsisApprovalDate)).length;
  const finalSubmitted = records.filter((r) => r.finalProjectSubmission === 'Submitted').length;
  const resultsDeclared = records.filter(
    (r) => r.result === 'Passed' || r.result === 'Completed'
  ).length;
  const remunerationPaid = records.filter((r) => r.supervisorRemuneration === 'Paid').length;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3 sm:p-6 print:static print:inset-auto print:bg-white print:p-0 print:block"
      role="dialog"
      aria-modal="true"
      aria-label="Printable Project Work Register"
    >
      <style>{`@media print { @page { size: landscape; margin: 10mm; } body * { visibility: hidden; } #project-work-print-area, #project-work-print-area * { visibility: visible; } #project-work-print-area { position: fixed; inset: 0; width: 100%; background: #ffffff; z-index: 99999; padding: 0; margin: 0; box-shadow: none; border: none; overflow: visible; } }`}</style>

      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden print:max-w-none print:max-h-none print:border-0 print:rounded-none">
        {/* Non-print toolbar */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50 print:hidden">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              Printable Project Work Register
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {records.length} record{records.length === 1 ? '' : 's'} · Scope: {filterDescription} · Date: {printDate}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 bg-indigo-950 hover:bg-indigo-900 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Register</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-600 hover:text-slate-950 hover:bg-slate-200/70 rounded-lg cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
              aria-label="Close print preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Document Content */}
        <div
          id="project-work-print-area"
          className="p-6 overflow-auto bg-white text-slate-900 space-y-5"
        >
          {/* Institutional Header */}
          <div className="border-b border-slate-900 pb-3 flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-slate-600 tracking-wide">
                Indira Gandhi National Open University
              </p>
              <h2 className="text-lg font-bold text-slate-950 mt-0.5">
                {institutionName} ({centreCode}) — Project Work Records Register
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {regionalCentreCode ? `Regional Centre: ${regionalCentreCode} · ` : ''}
                Filter Scope: {filterDescription}
              </p>
            </div>
            <div className="text-right text-xs text-slate-600 font-mono tabular-nums shrink-0">
              <div>Report Date: {printDate}</div>
              <div>Tab: Project_Records</div>
            </div>
          </div>

          {/* Inline Print Summary Row */}
          <div className="grid grid-cols-5 gap-3 py-2.5 border-b border-slate-200 text-xs">
            <div>
              <span className="text-slate-500 block">Total Records</span>
              <span className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                {records.length}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Synopsis Approved</span>
              <span className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                {synopsisApprovals}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Final Submitted</span>
              <span className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                {finalSubmitted}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Results Declared</span>
              <span className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                {resultsDeclared}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Remuneration Paid</span>
              <span className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                {remunerationPaid}
              </span>
            </div>
          </div>

          {/* Table */}
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="border-b-2 border-slate-900 bg-slate-50 text-left">
                <th className="py-2 px-1.5 font-semibold text-slate-800 whitespace-nowrap">Sl.</th>
                <th className="py-2 px-1.5 font-semibold text-slate-800">Enrollment No.</th>
                <th className="py-2 px-1.5 font-semibold text-slate-800">Name</th>
                <th className="py-2 px-1.5 font-semibold text-slate-800">Title of the Project</th>
                <th className="py-2 px-1.5 font-semibold text-slate-800">Supervisor</th>
                <th className="py-2 px-1.5 font-semibold text-slate-800 whitespace-nowrap">
                  Synopsis Appr. Date
                </th>
                <th className="py-2 px-1.5 font-semibold text-slate-800 whitespace-nowrap">
                  Synopsis Given
                </th>
                <th className="py-2 px-1.5 font-semibold text-slate-800 whitespace-nowrap">
                  Final Sub.
                </th>
                <th className="py-2 px-1.5 font-semibold text-slate-800 whitespace-nowrap">
                  Result
                </th>
                <th className="py-2 px-1.5 font-semibold text-slate-800 whitespace-nowrap">
                  Remuneration
                </th>
                <th className="py-2 px-1.5 font-semibold text-slate-800">Remarks</th>
              </tr>
            </thead>
            <tbody>
              {records.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-8 text-center text-slate-500">
                    No project records match the selected filter criteria.
                  </td>
                </tr>
              ) : (
                records.map((rec) => (
                  <tr
                    key={`${rec.enrollmentNumber}-${rec.slNo}`}
                    className="border-b border-slate-200 align-top"
                  >
                    <td className="py-1.5 px-1.5 font-mono tabular-nums text-slate-700">
                      {rec.slNo}
                    </td>
                    <td className="py-1.5 px-1.5 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {rec.enrollmentNumber}
                    </td>
                    <td className="py-1.5 px-1.5 font-medium text-slate-900">{rec.name}</td>
                    <td className="py-1.5 px-1.5 text-slate-700">{rec.projectTitle || '—'}</td>
                    <td className="py-1.5 px-1.5 text-slate-700">{rec.supervisorName || '—'}</td>
                    <td className="py-1.5 px-1.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {rec.synopsisApprovalDate || '—'}
                    </td>
                    <td className="py-1.5 px-1.5 text-slate-700 whitespace-nowrap">
                      {rec.synopsisGiven}
                    </td>
                    <td className="py-1.5 px-1.5 text-slate-700 whitespace-nowrap">
                      {rec.finalProjectSubmission}
                    </td>
                    <td className="py-1.5 px-1.5 text-slate-700 whitespace-nowrap">
                      {rec.result}
                    </td>
                    <td className="py-1.5 px-1.5 text-slate-700 whitespace-nowrap">
                      {rec.supervisorRemuneration}
                    </td>
                    <td className="py-1.5 px-1.5 text-slate-600">{rec.remarks || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {/* Signature Footer */}
          <div className="pt-10 flex items-end justify-between text-xs text-slate-700">
            <div>
              <div className="border-t border-slate-400 pt-1.5 w-48">
                Prepared By (Desk Official)
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                Date: {printDate}
              </div>
            </div>
            <div className="text-right">
              <div className="border-t border-slate-400 pt-1.5 w-56 ml-auto">
                Coordinator / Seal ({centreCode})
              </div>
              {coordinatorName && (
                <div className="text-[11px] text-slate-600 mt-0.5">{coordinatorName}</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
