/**
 * Additive Google Apps Script handlers for the standalone `Project_Records` tab.
 * Leaves ALL existing tabs, actions, and read/write functions untouched.
 */
export const PROJECT_RECORDS_APPS_SCRIPT_SNIPPET = `// =========================================================================
// PROJECT WORK RECORDS MODULE (ADDITIVE — DO NOT MODIFY EXISTING HANDLERS)
// Tab: Project_Records (auto-created with Row 1 headers if missing)
// =========================================================================
var PROJECT_RECORDS_TAB = 'Project_Records';
var PROJECT_RECORDS_HEADERS = [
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
  'Last Updated'
];

function ensureProjectRecordsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(PROJECT_RECORDS_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(PROJECT_RECORDS_TAB);
    sheet.appendRow(PROJECT_RECORDS_HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, PROJECT_RECORDS_HEADERS.length)
      .setFontWeight('bold')
      .setBackground('#f1f5f9');
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(PROJECT_RECORDS_HEADERS);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function normProjectEnr_(val) {
  return String(val || '').trim().toUpperCase().replace(/\\s+/g, '');
}

function formatIndianTs_() {
  return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd/MM/yyyy HH:mm:ss');
}

function formatIndianCellDate_(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, 'Asia/Kolkata', 'dd/MM/yyyy');
  }
  return String(val).trim();
}

function handleGetProjects_() {
  var sheet = ensureProjectRecordsSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return ContentService
      .createTextOutput(JSON.stringify({
        status: 'success',
        sheetTab: PROJECT_RECORDS_TAB,
        records: []
      }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  var values = sheet.getRange(2, 1, lastRow - 1, PROJECT_RECORDS_HEADERS.length).getValues();
  var records = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    if (!row[1] && !row[2]) continue;
    records.push({
      slNo: Number(row[0]) || (i + 1),
      name: String(row[1] || '').trim(),
      enrollmentNumber: normProjectEnr_(row[2]),
      projectTitle: String(row[3] || '').trim(),
      supervisorName: String(row[4] || '').trim(),
      synopsisApprovalDate: formatIndianCellDate_(row[5]),
      synopsisGiven: String(row[6] || 'Pending').trim() || 'Pending',
      finalProjectSubmission: String(row[7] || 'Pending').trim() || 'Pending',
      result: String(row[8] || 'Pending').trim() || 'Pending',
      supervisorRemuneration: String(row[9] || 'Pending').trim() || 'Pending',
      remarks: String(row[10] || '').trim(),
      lastUpdated: row[11] instanceof Date
        ? Utilities.formatDate(row[11], 'Asia/Kolkata', 'dd/MM/yyyy HH:mm:ss')
        : String(row[11] || '').trim()
    });
  }

  return ContentService
    .createTextOutput(JSON.stringify({
      status: 'success',
      sheetTab: PROJECT_RECORDS_TAB,
      records: records
    }))
    .setMimeType(ContentService.MimeType.JSON);
}

function handleSaveProject_(data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = ensureProjectRecordsSheet_();
    var rec = data.record || data;
    var enr = normProjectEnr_(rec.enrollmentNumber || rec['Enrollment Number']);
    var name = String(rec.name || rec['Name'] || '').trim();

    if (!enr || !name) {
      return ContentService
        .createTextOutput(JSON.stringify({
          status: 'error',
          message: 'Enrollment Number and Name are required.'
        }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var lastRow = sheet.getLastRow();
    var existingRowIndex = -1;
    var existingSlNo = 0;

    if (lastRow > 1) {
      var colData = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
      for (var i = 0; i < colData.length; i++) {
        if (normProjectEnr_(colData[i][2]) === enr) {
          existingRowIndex = i + 2; // 1-based sheet row
          existingSlNo = Number(colData[i][0]) || (i + 1);
          break;
        }
      }
    }

    var nextSlNo = existingRowIndex > 0 ? existingSlNo : Math.max(0, lastRow - 1) + 1;
    var ts = formatIndianTs_();
    var rowValues = [
      nextSlNo,
      name,
      enr,
      String(rec.projectTitle || rec['Title of the Project'] || '').trim(),
      String(rec.supervisorName || rec['Supervisor Name'] || '').trim(),
      "'" + formatIndianCellDate_(rec.synopsisApprovalDate || rec['Date of Synopsis Approval Received (DD/MM/YYYY)']),
      String(rec.synopsisGiven || 'Pending').trim(),
      String(rec.finalProjectSubmission || 'Pending').trim(),
      String(rec.result || 'Pending').trim(),
      String(rec.supervisorRemuneration || 'Pending').trim(),
      String(rec.remarks || '').trim(),
      "'" + ts
    ];

    if (existingRowIndex > 0) {
      sheet.getRange(existingRowIndex, 1, 1, PROJECT_RECORDS_HEADERS.length).setValues([rowValues]);
    } else {
      sheet.appendRow(rowValues);
    }

    var saved = {
      slNo: nextSlNo,
      name: name,
      enrollmentNumber: enr,
      projectTitle: rowValues[3],
      supervisorName: rowValues[4],
      synopsisApprovalDate: String(rowValues[5]).replace(/^'/, ''),
      synopsisGiven: rowValues[6],
      finalProjectSubmission: rowValues[7],
      result: rowValues[8],
      supervisorRemuneration: rowValues[9],
      remarks: rowValues[10],
      lastUpdated: ts
    };

    return ContentService
      .createTextOutput(JSON.stringify({
        status: 'success',
        action: 'saveProject',
        sheetTab: PROJECT_RECORDS_TAB,
        operation: existingRowIndex > 0 ? 'updated' : 'created',
        record: saved
      }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

// -------------------------------------------------------------------------
// ADD THESE 2 LINES AT THE VERY TOP OF YOUR EXISTING doGet(e):
//   if (e && e.parameter && e.parameter.action === 'getProjects') {
//     return handleGetProjects_();
//   }
//
// ADD THESE LINES AT THE VERY TOP OF YOUR EXISTING doPost(e):
//   try {
//     if (e && e.postData && e.postData.contents) {
//       var _projBody = JSON.parse(e.postData.contents);
//       if (_projBody && _projBody.action === 'saveProject') {
//         return handleSaveProject_(_projBody);
//       }
//     }
//   } catch (_projErr) {}
// -------------------------------------------------------------------------`;
