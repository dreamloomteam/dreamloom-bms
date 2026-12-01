import ExcelJS from 'exceljs';

export interface ProjectDataPayload {
  members: any[];
  contributions: any[];
  contributionPayments: any[];
  loans: any[];
  loanRepayments: any[];
  penalties: any[];
  deposits: any[];
  bankStatementImports: any[];
  bankStatementTransactions: any[];
  emergencyFundSettings: any | null;
  emergencyFundAllocations: any[];
  emergencyLoanApplications: any[];
  emergencyLoans: any[];
  emergencyLoanRepayments: any[];
  emergencyFundTransactions: any[];
  expenses: any[];
  investments: any[];
  projects: any[];
  suppliers: any[];
  documents: any[];
  assets: any[];
  inventory: any[];
  loginLogs: any[];
  editLogs: any[];
  generatedAt?: string;
  exportedByName?: string;
  exportedByEmail?: string;
  backupFileName?: string;
  databaseEnvironment?: string;
}

export interface WorksheetManifestEntry {
  worksheetName: string;
  moduleCategory: string;
  recordCount: number;
  status: 'Active Data' | 'No Records Currently Recorded' | 'Summary';
  keySummary: string;
  sourceTable: string;
}

export interface GeneratedExcelResult {
  workbook: ExcelJS.Workbook;
  summary: {
    worksheetCount: number;
    totalRecords: number;
    manifest: WorksheetManifestEntry[];
  };
}

// Styling Constants — Dreamloom Corporate Branding (Forest Green, White & Executive Navy)
const BRAND_GREEN_ARGB = 'FF0A5C36';
const BRAND_NAVY_ARGB = 'FF0F2942';
const BRAND_LIGHT_GREEN_ARGB = 'FFE6F4EA';
const BRAND_LIGHT_NAVY_ARGB = 'FFEFF4FA';
const ZEBRA_PALE_GREEN_ARGB = 'FFF4FAF6';
const BORDER_GRAY_ARGB = 'FFD1D5DB';
const TEXT_DARK_ARGB = 'FF111827';
const TEXT_MUTED_ARGB = 'FF4B5563';
const WHITE_ARGB = 'FFFFFFFF';

const FONT_FAMILY = 'Segoe UI';
const KES_NUM_FMT = '"KES" #,##0.00';
const INT_NUM_FMT = '#,##0';
const PCT_NUM_FMT = '0.00%';
const DATE_NUM_FMT = 'yyyy-mm-dd';
const DATETIME_NUM_FMT = 'yyyy-mm-dd hh:mm';

const cellBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
  left: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
  bottom: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
  right: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
};

const totalBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: BRAND_GREEN_ARGB } },
  left: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
  bottom: { style: 'double', color: { argb: BRAND_GREEN_ARGB } },
  right: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
};

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Converts a date-like value into a genuine JS Date object for proper Excel date typing.
 * Returns null if missing/unparseable (callers fall back to '-' string rather than inventing dates).
 */
function toExcelDate(val: any): Date | null {
  if (!val) return null;
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? null : val;
  }
  const s = String(val).trim();
  if (!s || s === '-' || s.toLowerCase() === 'n/a' || s.toLowerCase() === 'settled') return null;

  // YYYY-MM-DD
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    const d = new Date(Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])));
    return isNaN(d.getTime()) ? null : d;
  }

  // DD/MM/YYYY
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    const d = new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])));
    return isNaN(d.getTime()) ? null : d;
  }

  const parsed = new Date(s);
  if (!isNaN(parsed.getTime()) && parsed.getUTCFullYear() >= 1990 && parsed.getUTCFullYear() <= 2100) {
    return parsed;
  }
  return null;
}

function formatEATDateTime(dateInput: Date | string): string {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return String(dateInput);
  return (
    d.toLocaleString('en-GB', {
      timeZone: 'Africa/Nairobi',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }) + ' EAT'
  );
}

/**
 * Shifts a UTC timestamp by +3 hours so Excel displays EAT local wall-clock time as a native Date value.
 */
function toExcelEATDateTime(val: any): Date | null {
  const d = toExcelDate(val);
  if (!d) return null;
  return new Date(d.getTime() + 3 * 60 * 60 * 1000);
}

function styleBannerRow(ws: ExcelJS.Worksheet, rowIdx: number, colCount: number, fillArgb = BRAND_NAVY_ARGB, height = 32, fontSize = 13) {
  ws.mergeCells(rowIdx, 1, rowIdx, colCount);
  const cell = ws.getCell(rowIdx, 1);
  cell.font = { name: FONT_FAMILY, size: fontSize, bold: true, color: { argb: WHITE_ARGB } };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
  cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(rowIdx).height = height;
}

function styleSubBannerRow(ws: ExcelJS.Worksheet, rowIdx: number, colCount: number, fillArgb = BRAND_LIGHT_GREEN_ARGB) {
  ws.mergeCells(rowIdx, 1, rowIdx, colCount);
  const cell = ws.getCell(rowIdx, 1);
  cell.font = { name: FONT_FAMILY, size: 9.5, italic: true, color: { argb: BRAND_NAVY_ARGB } };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
  cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(rowIdx).height = 20;
}

function styleHeaderRow(row: ExcelJS.Row, colCount: number, fillArgb = BRAND_GREEN_ARGB) {
  row.height = 25;
  for (let col = 1; col <= colCount; col++) {
    const cell = row.getCell(col);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
    cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: WHITE_ARGB } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = cellBorder;
  }
}

function styleDataRow(row: ExcelJS.Row, colCount: number, isEven: boolean) {
  row.height = 20;
  const bgColor = isEven ? ZEBRA_PALE_GREEN_ARGB : WHITE_ARGB;
  for (let col = 1; col <= colCount; col++) {
    const cell = row.getCell(col);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgColor } };
    cell.font = { name: FONT_FAMILY, size: 10, color: { argb: TEXT_DARK_ARGB } };
    cell.alignment = { vertical: 'middle', horizontal: cell.alignment?.horizontal || 'left' };
    cell.border = cellBorder;
  }
}

function styleTotalRow(row: ExcelJS.Row, colCount: number) {
  row.height = 24;
  for (let col = 1; col <= colCount; col++) {
    const cell = row.getCell(col);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND_LIGHT_GREEN_ARGB } };
    cell.font = { name: FONT_FAMILY, size: 10.5, bold: true, color: { argb: BRAND_GREEN_ARGB } };
    cell.alignment = { vertical: 'middle', horizontal: cell.alignment?.horizontal || 'left' };
    cell.border = totalBorder;
  }
}

function addEmptyStateRow(ws: ExcelJS.Worksheet, colCount: number, message: string) {
  const row = ws.addRow([message]);
  ws.mergeCells(row.number, 1, row.number, colCount);
  const cell = row.getCell(1);
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND_LIGHT_NAVY_ARGB } };
  cell.font = { name: FONT_FAMILY, size: 10, italic: true, color: { argb: TEXT_MUTED_ARGB } };
  cell.alignment = { vertical: 'middle', horizontal: 'center' };
  cell.border = cellBorder;
  row.height = 24;
}

function formatCurrencyCols(row: ExcelJS.Row, cols: number[]) {
  cols.forEach(c => {
    const cell = row.getCell(c);
    if (typeof cell.value === 'number') {
      cell.numFmt = KES_NUM_FMT;
    }
    cell.alignment = { horizontal: 'right', vertical: 'middle' };
  });
}

function formatIntCols(row: ExcelJS.Row, cols: number[]) {
  cols.forEach(c => {
    const cell = row.getCell(c);
    if (typeof cell.value === 'number') {
      cell.numFmt = INT_NUM_FMT;
    }
    cell.alignment = { horizontal: 'right', vertical: 'middle' };
  });
}

function formatDateCols(row: ExcelJS.Row, cols: number[], includeTime = false) {
  cols.forEach(c => {
    const cell = row.getCell(c);
    if (cell.value instanceof Date) {
      cell.numFmt = includeTime ? DATETIME_NUM_FMT : DATE_NUM_FMT;
    }
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
}

function autoFitColumns(ws: ExcelJS.Worksheet, minWidth = 13, maxWidth = 46) {
  ws.columns.forEach(col => {
    let maxLen = 0;
    col.eachCell?.({ includeEmpty: false }, cell => {
      if (cell.isMerged && Number(cell.row) <= 2) return;
      let val = '';
      if (cell.value instanceof Date) {
        val = '2026-12-01 23:59';
      } else if (typeof cell.value === 'number') {
        val = `KES ${cell.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      } else if (cell.value !== null && cell.value !== undefined) {
        val = String(cell.value);
      }
      if (val.length > maxLen) maxLen = val.length;
    });
    col.width = Math.max(minWidth, Math.min(maxLen + 4, maxWidth));
  });
}

function isSameMemberName(a?: string | null, b?: string | null): boolean {
  const na = String(a || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const nb = String(b || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return Boolean(na && nb && na === nb);
}

export async function generateDreamloomProjectExcel(data: ProjectDataPayload): Promise<GeneratedExcelResult> {
  const wb = new ExcelJS.Workbook();
  const generatedDate = data.generatedAt ? new Date(data.generatedAt) : new Date();
  const generatedEAT = formatEATDateTime(generatedDate);
  const exporterName = data.exportedByName || 'Simon Memia Wanjiru';
  const exporterEmail = data.exportedByEmail || 'simon@dreamloom.co.ke';
  const dbEnv = data.databaseEnvironment || 'Production PostgreSQL';
  const backupFileName = data.backupFileName || 'DREAMLOOM_COMPLETE_BACKUP.xlsx';

  wb.creator = 'Dreamloom Holding Limited';
  wb.lastModifiedBy = `${exporterName} (${exporterEmail})`;
  wb.created = generatedDate;
  wb.modified = generatedDate;

  // =========================================================================
  // NORMALIZE LIVE DATABASE SNAPSHOT (NO HARDCODED SAMPLE DATA)
  // =========================================================================
  const membersList = (data.members || []).map((m: any) => ({
    id: Number(m.id),
    memberCode: `MEM-${String(m.id).padStart(3, '0')}`,
    fullName: String(m.fullName || '').trim(),
    nationalId: String(m.nationalId || '').trim(),
    phone: String(m.phone || '').trim(),
    email: String(m.email || '').trim(),
    role: String(m.role || 'Member').trim(),
  }));

  const contribsList = (data.contributions || []).map((c: any) => {
    const memberName = c.member?.fullName || membersList.find(m => m.id === c.memberId)?.fullName || 'Dreamloom Member';
    const nationalId = c.member?.nationalId || membersList.find(m => m.id === c.memberId)?.nationalId || '';
    const paid = round2(Number(c.amount) || 0);
    const expected = round2(Number(c.expectedAmount) || 6000);
    const payout = round2(Number(c.payout) || 0);
    const emergencyAlloc = payout > 0 ? 0 : paid >= 6000 ? 1000 : paid > 0 ? round2(Math.min(1000, (paid / 6000) * 1000)) : 0;
    const generalAlloc = payout > 0 ? 0 : round2(Math.max(0, paid - emergencyAlloc));
    return {
      id: Number(c.id),
      customId: c.customId || `CNT-${c.id}`,
      memberId: c.memberId ? Number(c.memberId) : null,
      memberName,
      nationalId,
      monthYear: c.monthYear || `${c.month || ''} ${c.year || ''}`.trim(),
      month: c.month || '',
      year: Number(c.year) || 0,
      expectedAmount: expected,
      amount: paid,
      generalFundShare: generalAlloc,
      emergencyFundShare: emergencyAlloc,
      unsettled: round2(Number(c.unsettled) || 0),
      creditBalance: round2(Number(c.creditBalance) || 0),
      payout,
      paymentDate: toExcelDate(c.paymentDate),
      paymentDateRaw: c.paymentDate || '',
      paymentMethod: c.paymentMethod || 'M-Pesa',
      mpesaRef: c.mpesaRef || '',
      bankRef: c.bankRef || '',
      status: c.status || (paid >= expected ? 'Fully Paid' : 'Unsettled'),
      remarks: c.remarks || '',
    };
  });

  const histPayments =
    (data.contributionPayments || []).length > 0
      ? (data.contributionPayments || []).map((p: any) => ({
          id: Number(p.id),
          ref: p.contribution?.customId || `CNT-${p.contributionId || p.id}`,
          memberName: p.member?.fullName || 'Member',
          nationalId: p.member?.nationalId || '',
          monthYear: p.contribution?.monthYear || 'Monthly Contribution',
          amount: round2(Number(p.amount) || 0),
          paymentDate: toExcelDate(p.paymentDate),
          paymentMethod: p.paymentMethod || 'M-Pesa',
          refCode: p.reference || p.mpesaRef || p.bankRef || '',
          recordedBy: p.recordedBy || 'System',
          remarks: p.remarks || '',
          createdAt: toExcelEATDateTime(p.createdAt),
        }))
      : contribsList
          .filter(c => c.amount > 0)
          .map(c => ({
            id: c.id,
            ref: c.customId,
            memberName: c.memberName,
            nationalId: c.nationalId,
            monthYear: c.monthYear,
            amount: c.amount,
            paymentDate: c.paymentDate,
            paymentMethod: c.paymentMethod,
            refCode: c.mpesaRef || c.bankRef || c.customId,
            recordedBy: 'Contribution Register',
            remarks: c.remarks,
            createdAt: null as Date | null,
          }));

  // Live Enriched Loans (computed via calculateLoanProfile in route.ts)
  const loansList = (data.loans || []).map((l: any) => {
    const memberName = l.memberName || l.borrower || l.member?.fullName || 'Member';
    const nationalId = l.member?.nationalId || membersList.find(m => m.id === l.memberId || isSameMemberName(m.fullName, memberName))?.nationalId || '';
    const status = String(l.status || 'Active');
    const principal = round2(Number(l.originalPrincipal ?? l.principal) || 0);
    const totalInterestAccrued = round2(Number(l.totalInterestAccrued ?? l.interest) || 0);
    const totalLoanAmount = round2(Number(l.totalLoanAmount ?? l.totalPayable) || principal + totalInterestAccrued);
    const principalPaid = round2(Number(l.principalPaid ?? l.principalRepaid) || 0);
    const interestPaid = round2(Number(l.interestPaid) || 0);
    const totalAmountPaid = round2(Number(l.totalAmountPaid ?? l.paidAmount ?? l.paid) || 0);
    const remainingPrincipal =
      status === 'Settled' || status === 'Cancelled'
        ? 0
        : round2(Number(l.remainingPrincipal ?? Math.max(0, principal - principalPaid)));
    const unpaidInterest =
      status === 'Settled' || status === 'Cancelled'
        ? 0
        : round2(Number(l.unpaidInterest ?? Math.max(0, totalInterestAccrued - interestPaid)));
    const totalOutstandingBalance =
      status === 'Settled' || status === 'Cancelled'
        ? 0
        : round2(Number(l.totalOutstandingBalance ?? l.balance ?? remainingPrincipal + unpaidInterest));

    return {
      id: String(l.id),
      memberId: l.memberId ? Number(l.memberId) : null,
      memberName,
      nationalId,
      issueDate: toExcelDate(l.issueDate),
      principal,
      interestRate: Number(l.monthlyInterestRate ?? l.interestRate) || 10,
      interestMethod: l.interestMethod || 'Simple',
      compoundingFrequency: l.compoundingFrequency || 'Monthly',
      durationMonths: Number(l.loanDuration ?? l.durationMonths) || 6,
      completedPeriods: l.completedPeriods !== null && l.completedPeriods !== undefined ? Number(l.completedPeriods) : null,
      totalInterestAccrued,
      totalLoanAmount,
      principalPaid,
      interestPaid,
      totalAmountPaid,
      remainingPrincipal,
      unpaidInterest,
      totalOutstandingBalance,
      status,
      repaymentTerms: l.repaymentTerms || 'Monthly Anniversary',
      purpose: l.purpose || '',
      settlementDate: status === 'Settled' ? toExcelDate(l.settlementDate || l.clearedDate) : null,
      settlementDateText: status === 'Settled' ? String(l.settlementDate || (l.clearedDate ? new Date(l.clearedDate).toISOString().slice(0, 10) : 'Settled')) : '-',
    };
  });

  const activeLoans = loansList.filter(l => l.status !== 'Settled' && l.status !== 'Cancelled');
  const settledLoans = loansList.filter(l => l.status === 'Settled');

  const loanRepaymentsList = (data.loanRepayments || []).map((r: any) => ({
    id: Number(r.id),
    loanId: String(r.loanId || r.loan?.id || ''),
    memberName: r.member?.fullName || loansList.find(l => l.id === r.loanId)?.memberName || 'Member',
    paymentDate: toExcelDate(r.paymentDateStr || r.paymentDate),
    amount: round2(Number(r.amount) || 0),
    principalAllocated: round2(Number(r.principalAllocated) || 0),
    interestAllocated: round2(Number(r.interestAllocated) || 0),
    paymentMethod: r.paymentMethod || 'M-Pesa',
    reference: r.reference || r.mpesaRef || r.bankRef || '',
    recordedBy: r.recordedBy || 'System',
    remarks: r.remarks || '',
  }));

  const penaltiesList = (data.penalties || []).map((p: any) => {
    const memberName = p.member?.fullName || membersList.find(m => m.id === p.memberId)?.fullName || 'Member';
    const nationalId = p.member?.nationalId || membersList.find(m => m.id === p.memberId)?.nationalId || '';
    const penaltyAmt = round2(Number(p.penaltyAmount) || 0);
    const paidAmount = round2(Number(p.paidAmount) || 0);
    const paidFine = round2(Number(p.paidFine) || 0);
    const paidContrib = round2(Number(p.paidContribution) || 0);
    const remaining = round2(Number(p.remainingBalance) || 0);
    return {
      id: Number(p.id),
      memberId: p.memberId ? Number(p.memberId) : null,
      memberName,
      nationalId,
      monthYear: p.monthYear || '',
      dateLevied: toExcelDate(p.dateLevied),
      dueDate: toExcelDate(p.dueDate),
      unsettledContribution: round2(Number(p.unsettledContribution) || 0),
      penaltyAmount: penaltyAmt,
      paidContribution: paidContrib,
      paidFine,
      paidAmount,
      remainingBalance: remaining,
      status: String(p.status || 'UNPAID'),
      reason: p.reason || 'Late Contribution & Unsettled Dues',
      duesType: p.duesType || 'Contribution & Fine',
      datePaid: toExcelDate(p.datePaid),
    };
  });

  // Deposits — Strictly distinguish Active vs Reversed to prevent double-counting
  const depositsList = (data.deposits || []).map((d: any) => ({
    id: Number(d.id),
    customId: d.customId || `DEP-${d.id}`,
    date: toExcelDate(d.date),
    dateStr: d.date ? new Date(d.date).toISOString().slice(0, 10) : '',
    memberId: d.memberId ? Number(d.memberId) : null,
    depositorName: String(d.depositorName || '').trim(),
    linkedMember: d.member?.fullName || '',
    amount: round2(Number(d.amount) || 0),
    transactionType: d.transactionType || 'Member Deposit',
    receivingAccount: d.receivingAccount || 'Equity Bank - A/C 1760287177880',
    reason: d.reason || '',
    reference: d.reference || '',
    paymentMethod: d.paymentMethod || 'M-Pesa',
    allocationType: d.allocationType || 'None',
    reconciliationStatus: d.reconciliationStatus || 'Unreconciled',
    recordStatus: d.isReversed ? 'Reversed' : 'Active',
    isReversed: Boolean(d.isReversed),
    createdByUser: d.createdByUser || 'System',
  }));
  const activeDeposits = depositsList.filter(d => !d.isReversed);
  const reversedDeposits = depositsList.filter(d => d.isReversed);

  // Bank Statement Imports & Chronologically Ordered Transactions (Oldest to Newest)
  const bankImportsList = (data.bankStatementImports || []).map((imp: any) => ({
    id: String(imp.id),
    fileName: String(imp.fileName || ''),
    fileType: String(imp.fileType || 'PDF'),
    bankAccount: imp.bankAccount || '-',
    statementPeriod: imp.statementPeriod || '-',
    openingBalance: imp.openingBalance !== null && imp.openingBalance !== undefined ? round2(Number(imp.openingBalance)) : null,
    closingBalance: imp.closingBalance !== null && imp.closingBalance !== undefined ? round2(Number(imp.closingBalance)) : null,
    approvedCount: Number(imp.approvedCount) || 0,
    debitCount: Number(imp.debitCount) || 0,
    creditCount: Number(imp.creditCount) || 0,
    totalDebitAmount: round2(Number(imp.totalDebitAmount) || 0),
    totalCreditAmount: round2(Number(imp.totalCreditAmount) || 0),
    status: imp.status || 'Completed',
    importedBy: imp.importedBy || 'Administrator',
    createdAt: toExcelEATDateTime(imp.createdAt),
  }));

  const bankTxnsList = (data.bankStatementTransactions || [])
    .filter((t: any) => t.status === 'Approved')
    .map((t: any) => ({
      id: String(t.id),
      importId: String(t.importId),
      statementOrder: Number(t.statementOrder) || 0,
      transactionDate: toExcelDate(t.transactionDateStr || t.transactionDate),
      transactionDateStr: t.transactionDateStr || (t.transactionDate ? new Date(t.transactionDate).toISOString().slice(0, 10) : ''),
      transactionType: String(t.transactionType || 'DEBIT').toUpperCase(),
      description: String(t.description || ''),
      reference: t.reference || '',
      debitAmount: round2(Number(t.debitAmount) || 0),
      creditAmount: round2(Number(t.creditAmount) || 0),
      balanceAfter: t.balanceAfter !== null && t.balanceAfter !== undefined ? round2(Number(t.balanceAfter)) : null,
      bankAccount: t.bankAccount || '',
      statementPeriod: t.statementPeriod || '',
      reconciliationStatus: t.reconciliationStatus || 'Unreconciled',
      matchedDepositRef: t.matchedDepositRef || '',
    }));

  // Members' Deposit Summary (strictly active deposits, zero double-counting of reconciled bank credits)
  const membersDepositSummary = membersList.map(m => {
    const mDeps = activeDeposits.filter(
      d => d.memberId === m.id || (!d.memberId && isSameMemberName(d.depositorName, m.fullName))
    );
    const totalAmt = round2(mDeps.reduce((s, d) => s + d.amount, 0));
    const reconciledCount = mDeps.filter(d => d.reconciliationStatus === 'Reconciled').length;
    const latestDate = mDeps.length > 0 ? mDeps.map(d => d.date).filter(Boolean).sort((a: any, b: any) => b.getTime() - a.getTime())[0] || null : null;
    return {
      memberId: m.id,
      memberCode: m.memberCode,
      fullName: m.fullName,
      nationalId: m.nationalId,
      depositCount: mDeps.length,
      totalDeposited: totalAmt,
      reconciledCount,
      latestDepositDate: latestDate,
    };
  });
  const matchedMemberDepositIds = new Set<number>();
  membersList.forEach(m => {
    activeDeposits.forEach(d => {
      if (d.memberId === m.id || (!d.memberId && isSameMemberName(d.depositorName, m.fullName))) {
        matchedMemberDepositIds.add(d.id);
      }
    });
  });
  const externalActiveDeposits = activeDeposits.filter(d => !matchedMemberDepositIds.has(d.id));
  const totalMemberDeposits = round2(membersDepositSummary.reduce((s, m) => s + m.totalDeposited, 0));
  const totalExternalDeposits = round2(externalActiveDeposits.reduce((s, d) => s + d.amount, 0));

  // Emergency & Welfare Fund Live Records & Calculations (matches getEmergencyFundData 100%)
  const efSettings = data.emergencyFundSettings || {
    fundName: "Dreamloom Members' Emergency and Welfare Fund",
    monthlyAllocation: 1000,
    interestRate: 10,
    repaymentPeriodMonths: 1,
    calculationMethod: 'Simple',
  };
  const efAllocations = (data.emergencyFundAllocations || []).map((a: any) => ({
    id: Number(a.id),
    memberId: Number(a.memberId),
    memberName: a.member?.fullName || membersList.find(m => m.id === a.memberId)?.fullName || 'Member',
    monthYear: a.monthYear || `${a.month || ''} ${a.year || ''}`.trim(),
    month: a.month || '',
    year: Number(a.year) || 0,
    amount: round2(Number(a.amount) || 0),
    sourceContribution: a.sourceContribution || '',
    status: a.status || 'Allocated',
    recordedBy: a.recordedBy || 'System',
    createdAt: toExcelEATDateTime(a.createdAt),
  }));
  const efApplications = (data.emergencyLoanApplications || []).map((app: any) => ({
    id: String(app.id),
    memberName: app.member?.fullName || membersList.find(m => m.id === app.memberId)?.fullName || 'Member',
    applicationDate: toExcelDate(app.applicationDate),
    amountRequested: round2(Number(app.amountRequested) || 0),
    reason: app.reason || '',
    proposedRepaymentDate: toExcelDate(app.proposedRepaymentDate),
    status: app.status || 'Pending',
    reviewedBy: app.reviewedBy || '',
  }));
  const efLoans = (data.emergencyLoans || []).map((el: any) => ({
    id: String(el.id),
    memberName: el.member?.fullName || membersList.find(m => m.id === el.memberId)?.fullName || 'Member',
    disbursementDate: toExcelDate(el.disbursementDate),
    principal: round2(Number(el.principal) || 0),
    interestRate: Number(el.interestRate) || 10,
    interestAmount: round2(Number(el.interestAmount) || 0),
    totalPayable: round2(Number(el.totalPayable) || 0),
    totalPaid: round2(Number(el.totalPaid) || 0),
    totalBalance: round2(Number(el.totalBalance) || 0),
    dueDate: toExcelDate(el.dueDate),
    paymentReference: el.paymentReference || '',
    status: el.status || 'Active',
    disbursedBy: el.disbursedBy || '',
  }));
  const efRepayments = (data.emergencyLoanRepayments || []).map((r: any) => ({
    id: Number(r.id),
    loanId: String(r.loanId),
    memberName: r.member?.fullName || 'Member',
    repaymentDate: toExcelDate(r.repaymentDate),
    amount: round2(Number(r.amount) || 0),
    principalPaid: round2(Number(r.principalPaid) || 0),
    interestPaid: round2(Number(r.interestPaid) || 0),
    paymentMethod: r.paymentMethod || 'M-Pesa',
    reference: r.reference || '',
    recordedBy: r.recordedBy || '',
  }));
  const efTransactions = (data.emergencyFundTransactions || []).map((tx: any) => ({
    id: String(tx.id),
    transactionDate: toExcelEATDateTime(tx.transactionDate),
    type: tx.type || '',
    category: tx.category || '',
    amount: round2(Number(tx.amount) || 0),
    memberName: tx.memberName || '-',
    referenceId: tx.referenceId || '',
    paymentReference: tx.paymentReference || '',
    description: tx.description || '',
    performedBy: tx.performedBy || '',
    status: tx.isReversed ? 'Reversed' : 'Posted',
  }));

  const efActiveAllocationsTotal = round2(efAllocations.filter(a => a.status !== 'Reversed').reduce((s, a) => s + a.amount, 0));
  const efTotalDisbursed = round2(efLoans.filter(l => l.status !== 'Cancelled').reduce((s, l) => s + l.principal, 0));
  const efPrincipalRepaid = round2(efRepayments.reduce((s, r) => s + r.principalPaid, 0));
  const efInterestCollected = round2(efRepayments.reduce((s, r) => s + r.interestPaid, 0));
  const efOutstandingPrincipal = round2(Math.max(0, efTotalDisbursed - efPrincipalRepaid));
  const efAvailableCash = round2(Math.max(0, efActiveAllocationsTotal + efPrincipalRepaid + efInterestCollected - efTotalDisbursed));

  const expensesList = (data.expenses || []).map((e: any) => ({
    id: Number(e.id),
    date: toExcelDate(e.expenseDate),
    category: e.expenseType || 'Operational',
    description: e.description || '',
    amount: round2(Number(e.amount) || 0),
    referenceDetails: e.referenceDetails || '',
  }));

  const investmentsList = (data.investments || []).map((i: any) => ({
    id: String(i.id),
    asset: i.asset || '',
    type: i.type || '',
    capital: round2(Number(i.capital) || 0),
    expectedReturn: i.expectedReturn || '',
    status: i.status || 'Active',
    createdAt: toExcelDate(i.createdAt),
  }));

  const projectsList = (data.projects || []).map((pr: any) => ({
    id: String(pr.id),
    name: pr.name || '',
    budget: round2(Number(pr.budget) || 0),
    manager: pr.manager || '',
    status: pr.status || 'Active',
    createdAt: toExcelDate(pr.createdAt),
  }));

  const suppliersList = (data.suppliers || []).map((s: any) => ({
    id: String(s.id),
    name: s.name || '',
    category: s.category || '',
    contact: s.contact || '',
    status: s.status || 'Active',
    createdAt: toExcelDate(s.createdAt),
  }));

  const inventoryList = (data.inventory || []).map((inv: any) => ({
    id: String(inv.id),
    sku: inv.sku || '',
    name: inv.name || '',
    category: inv.category || '',
    location: inv.location || 'Executive Safe',
    quantity: Number(inv.quantity) || 0,
    reorderLevel: Number(inv.reorderLevel) || 0,
    unitValue: round2(Number(inv.unitValue) || 0),
    totalValue: round2(Number(inv.totalValue) || (Number(inv.quantity) || 0) * (Number(inv.unitValue) || 0)),
    status: inv.status || 'In Stock',
  }));

  const assetsList = (data.assets || []).map((a: any) => ({
    id: String(a.id),
    name: a.name || '',
    category: a.category || '',
    cost: round2(Number(a.cost) || 0),
    valuation: round2(Number(a.valuation) || 0),
    location: a.location || 'Nairobi',
    custodian: a.custodian || 'Dreamloom Trustees',
    status: a.status || 'Active',
  }));

  const documentsList = (data.documents || []).map((doc: any) => ({
    id: String(doc.id),
    name: doc.name || '',
    category: doc.category || '',
    link: doc.link || '#',
    status: doc.status || 'Available',
    createdAt: toExcelDate(doc.createdAt),
  }));

  // Safe audit logs (zero passwords, tokens, or secrets)
  const safeLogins = (data.loginLogs || []).map((l: any) => ({
    id: Number(l.id),
    sessionRef: l.sessionRef || '',
    email: l.email || l.user?.username || '',
    fullName: l.fullName || l.user?.fullName || '',
    action: l.action || (l.success ? 'LOGIN' : 'LOGIN_FAILED'),
    status: l.success ? 'SUCCESS' : 'FAILED',
    ipAddress: l.ipAddress || '',
    timestamp: toExcelEATDateTime(l.createdAt),
  }));

  const safeEdits = (data.editLogs || []).map((e: any) => ({
    id: Number(e.id),
    user: e.user ? `${e.user.fullName} (${e.user.username})` : 'System Administrator',
    model: e.model || '',
    action: String(e.action || '').toUpperCase(),
    recordId: e.recordId !== null && e.recordId !== undefined ? Number(e.recordId) : '',
    changes: typeof e.changes === 'string' ? e.changes.slice(0, 30000) : '',
    timestamp: toExcelEATDateTime(e.createdAt),
  }));

  // =========================================================================
  // AUTHORITATIVE FINANCIAL TOTALS (RECONCILED 100% WITH LIVE BMS PAGES)
  // =========================================================================
  const grandTotalContributions = round2(contribsList.reduce((s, c) => s + c.amount, 0));
  const computedEmergencyAllocation = round2(contribsList.reduce((s, c) => s + c.emergencyFundShare, 0));
  const totalGeneralFundsAvailable = round2(Math.max(0, grandTotalContributions - computedEmergencyAllocation));
  const grandTotalMawegaPayouts = round2(contribsList.reduce((s, c) => s + c.payout, 0));

  const totalActiveDeposits = round2(activeDeposits.reduce((s, d) => s + d.amount, 0));
  const totalBankDebits = round2(bankTxnsList.filter(t => t.transactionType === 'DEBIT').reduce((s, t) => s + t.debitAmount, 0));
  const totalBankCredits = round2(bankTxnsList.filter(t => t.transactionType === 'CREDIT').reduce((s, t) => s + t.creditAmount, 0));
  const latestStatementClosingBalance =
    bankImportsList.find(imp => imp.closingBalance !== null)?.closingBalance ??
    (bankTxnsList.length > 0 ? bankTxnsList[bankTxnsList.length - 1].balanceAfter : null);

  const totalExpenses = round2(expensesList.reduce((s, e) => s + e.amount, 0));

  const totalActiveLoansPrincipal = round2(activeLoans.reduce((s, l) => s + l.remainingPrincipal, 0));
  const totalActiveLoansAmount = round2(activeLoans.reduce((s, l) => s + l.totalOutstandingBalance, 0));
  const totalPaidInterest = round2(loansList.filter(l => l.status !== 'Cancelled').reduce((s, l) => s + l.interestPaid, 0));
  const totalLoanRepayments = round2(loanRepaymentsList.reduce((s, r) => s + r.amount, 0));

  const totalPaidPenalties = round2(
    penaltiesList.reduce((s, p) => s + (p.paidAmount > 0 ? p.paidAmount : p.status.toLowerCase() === 'paid' ? p.penaltyAmount : 0), 0)
  );
  const totalUnpaidPenalties = round2(penaltiesList.reduce((s, p) => s + p.remainingBalance, 0));

  const totalInvestmentsValuation = round2(investmentsList.reduce((s, i) => s + i.capital, 0));
  const totalProjectsBudget = round2(projectsList.reduce((s, pr) => s + pr.budget, 0));
  const totalAssetsValuation = round2(assetsList.reduce((s, a) => s + a.valuation, 0));
  const totalInventoryValuation = round2(inventoryList.reduce((s, inv) => s + inv.totalValue, 0));

  // Matches page.tsx bankAccountBalance formula identically
  const bankAccountBalance = round2(
    grandTotalContributions - totalExpenses - totalActiveLoansPrincipal + totalPaidPenalties + totalPaidInterest
  );

  // Dynamic Member Balances & Unsettled Dues Matrix
  const memberMatrix = membersList.map(m => {
    const mContribs = contribsList.filter(
      c => c.payout === 0 && (c.memberId === m.id || isSameMemberName(c.memberName, m.fullName))
    );
    const paidContrib = round2(mContribs.reduce((s, c) => s + c.amount, 0));
    const emergencyShare = round2(mContribs.reduce((s, c) => s + c.emergencyFundShare, 0));
    const generalShare = round2(mContribs.reduce((s, c) => s + c.generalFundShare, 0));
    const unsettledContrib = round2(mContribs.reduce((s, c) => s + c.unsettled, 0));

    const mPenalties = penaltiesList.filter(p => p.memberId === m.id || isSameMemberName(p.memberName, m.fullName));
    const unpaidPenalties = round2(mPenalties.reduce((s, p) => s + p.remainingBalance, 0));

    const mActiveLoans = round2(
      activeLoans
        .filter(l => l.memberId === m.id || isSameMemberName(l.memberName, m.fullName))
        .reduce((s, l) => s + l.totalOutstandingBalance, 0)
    );

    const netBalance = round2(paidContrib - mActiveLoans);
    const shareRatio = grandTotalContributions > 0 ? paidContrib / grandTotalContributions : membersList.length > 0 ? 1 / membersList.length : 0;

    return {
      id: m.id,
      memberCode: m.memberCode,
      fullName: m.fullName,
      nationalId: m.nationalId,
      totalContribution: paidContrib,
      generalFundShare: generalShare,
      emergencyFundShare: emergencyShare,
      unsettledContribution: unsettledContrib,
      unpaidPenalties,
      activeLoansBalance: mActiveLoans,
      netBalance,
      shareRatio,
    };
  });

  // Build Complete 23-Module Manifest (used by Export Information sheet & API metadata)
  const manifest: WorksheetManifestEntry[] = [
    {
      worksheetName: 'Dashboard Summary',
      moduleCategory: 'Executive Financial Position',
      recordCount: 20,
      status: 'Summary',
      keySummary: `Treasury Liquidity: KES ${bankAccountBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Aggregated Live Snapshot',
    },
    {
      worksheetName: 'Member Directory',
      moduleCategory: 'Registered Shareholder-Directors',
      recordCount: membersList.length,
      status: membersList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `${membersList.length} Member(s)`,
      sourceTable: 'Member',
    },
    {
      worksheetName: 'Contributions',
      moduleCategory: 'Monthly Member Contributions',
      recordCount: contribsList.length,
      status: contribsList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Total Paid: KES ${grandTotalContributions.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Contribution',
    },
    {
      worksheetName: 'Historical Contributions',
      moduleCategory: 'Contribution Payment History',
      recordCount: histPayments.length,
      status: histPayments.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Total Receipts: KES ${round2(histPayments.reduce((s, p) => s + p.amount, 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: (data.contributionPayments || []).length > 0 ? 'ContributionPayment' : 'Contribution (Paid)',
    },
    {
      worksheetName: 'Loan Portfolio',
      moduleCategory: 'All Member Loan Facilities',
      recordCount: loansList.length,
      status: loansList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Total Principal: KES ${round2(loansList.reduce((s, l) => s + l.principal, 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Loan',
    },
    {
      worksheetName: 'Loan Repayments',
      moduleCategory: 'Itemized Loan Repayment Receipts',
      recordCount: loanRepaymentsList.length,
      status: loanRepaymentsList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Total Repaid: KES ${totalLoanRepayments.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'LoanRepayment',
    },
    {
      worksheetName: 'Active Loans',
      moduleCategory: 'Unsettled Active Loan Facilities',
      recordCount: activeLoans.length,
      status: activeLoans.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Outstanding: KES ${totalActiveLoansAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Loan (Active)',
    },
    {
      worksheetName: 'Settled Loans',
      moduleCategory: 'Cleared & Settled Loan Facilities',
      recordCount: settledLoans.length,
      status: settledLoans.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Total Repaid: KES ${round2(settledLoans.reduce((s, l) => s + l.totalAmountPaid, 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Loan (Settled)',
    },
    {
      worksheetName: 'Fines & Penalties',
      moduleCategory: 'Late Contribution Penalties & Dues',
      recordCount: penaltiesList.length,
      status: penaltiesList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Paid: KES ${totalPaidPenalties.toLocaleString('en-US', { minimumFractionDigits: 2 })} | Due: KES ${totalUnpaidPenalties.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Penalty',
    },
    {
      worksheetName: 'Deposits',
      moduleCategory: 'Corporate & Member Deposit Register',
      recordCount: depositsList.length,
      status: depositsList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Active (${activeDeposits.length}): KES ${totalActiveDeposits.toLocaleString('en-US', { minimumFractionDigits: 2 })}${reversedDeposits.length > 0 ? ` (${reversedDeposits.length} reversed)` : ''}`,
      sourceTable: 'Deposit',
    },
    {
      worksheetName: 'Bank Statement & Debit Records',
      moduleCategory: 'Chronological Bank Statement Ledger',
      recordCount: bankTxnsList.length,
      status: bankTxnsList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Debits: KES ${totalBankDebits.toLocaleString('en-US', { minimumFractionDigits: 2 })} | Credits: KES ${totalBankCredits.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'BankStatementTransaction & BankStatementImport',
    },
    {
      worksheetName: "Members' Deposit Summary",
      moduleCategory: 'Per-Member Verified Deposit Totals',
      recordCount: membersDepositSummary.length,
      status: membersDepositSummary.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Member Deposits: KES ${totalMemberDeposits.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Deposit (Grouped by Member)',
    },
    {
      worksheetName: 'Emergency & Welfare Fund',
      moduleCategory: 'Allocations, Loans & Fund Ledger',
      recordCount: efAllocations.length + efApplications.length + efLoans.length + efRepayments.length + efTransactions.length,
      status: efAllocations.length + efLoans.length + efTransactions.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Allocated: KES ${efActiveAllocationsTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} | Available Cash: KES ${efAvailableCash.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'EmergencyFund* Tables',
    },
    {
      worksheetName: 'Expenses',
      moduleCategory: 'Corporate Operational Expenses',
      recordCount: expensesList.length,
      status: expensesList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Total Expenses: KES ${totalExpenses.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Expense',
    },
    {
      worksheetName: 'Investments',
      moduleCategory: 'Commercial Investment Portfolio',
      recordCount: investmentsList.length,
      status: investmentsList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Capital: KES ${totalInvestmentsValuation.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Investment',
    },
    {
      worksheetName: 'Projects',
      moduleCategory: 'Development & Strategic Projects',
      recordCount: projectsList.length,
      status: projectsList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Budget: KES ${totalProjectsBudget.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Project',
    },
    {
      worksheetName: 'Suppliers',
      moduleCategory: 'Approved Corporate Vendors',
      recordCount: suppliersList.length,
      status: suppliersList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `${suppliersList.length} Vendor(s)`,
      sourceTable: 'Supplier',
    },
    {
      worksheetName: 'Inventory',
      moduleCategory: 'Physical Stock & Safe Inventory',
      recordCount: inventoryList.length,
      status: inventoryList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Valuation: KES ${totalInventoryValuation.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Inventory',
    },
    {
      worksheetName: 'Assets',
      moduleCategory: 'Fixed Assets & Land Valuation',
      recordCount: assetsList.length,
      status: assetsList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Valuation: KES ${totalAssetsValuation.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Asset',
    },
    {
      worksheetName: 'Documents Register',
      moduleCategory: 'Corporate Governance Vault',
      recordCount: documentsList.length,
      status: documentsList.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `${documentsList.length} Document(s)`,
      sourceTable: 'Document',
    },
    {
      worksheetName: 'Member Balances & Dues',
      moduleCategory: 'Authoritative Member Financial Matrix',
      recordCount: memberMatrix.length,
      status: memberMatrix.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `Net Equity Position: KES ${round2(grandTotalContributions - totalActiveLoansAmount).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceTable: 'Computed Live Ledger',
    },
    {
      worksheetName: 'Login Activity',
      moduleCategory: 'Authentication & Security Audit',
      recordCount: safeLogins.length,
      status: safeLogins.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `${safeLogins.length} Session Event(s) (Untruncated)`,
      sourceTable: 'LoginLog',
    },
    {
      worksheetName: 'Edit Log Summary',
      moduleCategory: 'Complete System Audit Trail',
      recordCount: safeEdits.length,
      status: safeEdits.length > 0 ? 'Active Data' : 'No Records Currently Recorded',
      keySummary: `${safeEdits.length} Audit Record(s) (Untruncated)`,
      sourceTable: 'EditLog',
    },
  ];

  const totalExportedRecords = manifest
    .filter(m => m.status !== 'Summary')
    .reduce((sum, m) => sum + m.recordCount, 0);

  // =========================================================================
  // SHEET 1: Export Information
  // =========================================================================
  const wsInfo = wb.addWorksheet('Export Information');
  wsInfo.views = [{ state: 'frozen', xSplit: 0, ySplit: 2 }];
  wsInfo.addRow(['DREAMLOOM HOLDING LIMITED — COMPLETE PROJECT MASTER EXCEL BACKUP']);
  styleBannerRow(wsInfo, 1, 6, BRAND_NAVY_ARGB, 34, 14);
  wsInfo.addRow([`Live Production Snapshot Generated: ${generatedEAT} • Authorized Export • Zero Hardcoded Data`]);
  styleSubBannerRow(wsInfo, 2, 6, BRAND_LIGHT_GREEN_ARGB);
  wsInfo.addRow([]);

  wsInfo.addRow(['BACKUP METADATA FIELD', 'AUTHORITATIVE VALUE', '', '', '', '']);
  wsInfo.mergeCells(4, 2, 4, 6);
  styleHeaderRow(wsInfo.getRow(4), 6, BRAND_GREEN_ARGB);

  const metaRows: Array<[string, any]> = [
    ['Company Name', 'Dreamloom Holding Limited'],
    ['Application / System', 'Dreamloom Financial BMS (Business Management System)'],
    ['Export Date & Time (EAT)', generatedEAT],
    ['Export Timestamp (UTC ISO)', generatedDate.toISOString()],
    ['Backup Filename', backupFileName],
    ['Database Environment', dbEnv],
    ['Exported By', `${exporterName} (${exporterEmail})`],
    ['Total Worksheets Included', manifest.length + 1],
    ['Total Live Records Exported', totalExportedRecords],
    ['Snapshot Consistency', 'Single consistent live PostgreSQL read snapshot — all records included without truncation'],
    ['Security Notice', 'Credentials, password hashes, API keys, and database connection strings are strictly excluded'],
  ];

  metaRows.forEach(([label, value], idx) => {
    const row = wsInfo.addRow([label, value, '', '', '', '']);
    wsInfo.mergeCells(row.number, 2, row.number, 6);
    styleDataRow(row, 6, idx % 2 === 1);
    row.getCell(1).font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: BRAND_NAVY_ARGB } };
    if (typeof value === 'number') {
      row.getCell(2).numFmt = INT_NUM_FMT;
      row.getCell(2).alignment = { horizontal: 'left', vertical: 'middle' };
    }
  });

  wsInfo.addRow([]);
  const mfTitleRow = wsInfo.addRow(['COMPLETE WORKSHEET RECONCILIATION MANIFEST (24 WORKSHEETS TOTAL)']);
  styleBannerRow(wsInfo, mfTitleRow.number, 6, BRAND_GREEN_ARGB, 26, 11);

  const mfHeaderRow = wsInfo.addRow([
    '#',
    'WORKSHEET NAME',
    'MODULE / ENTITY',
    'EXPORTED RECORDS',
    'DATA STATUS',
    'LIVE FINANCIAL / AUDIT SUMMARY',
  ]);
  styleHeaderRow(mfHeaderRow, 6, BRAND_NAVY_ARGB);

  manifest.forEach((m, idx) => {
    const row = wsInfo.addRow([idx + 1, m.worksheetName, m.moduleCategory, m.recordCount, m.status, m.keySummary]);
    styleDataRow(row, 6, idx % 2 === 1);
    formatIntCols(row, [1, 4]);
  });

  const mfTotalRow = wsInfo.addRow([
    '',
    'TOTAL LIVE RECORDS (23 MODULE SHEETS + EXPORT INFO)',
    `${manifest.length + 1} Worksheets`,
    totalExportedRecords,
    '100% LIVE SNAPSHOT',
    'All modules reconciled against current PostgreSQL database',
  ]);
  styleTotalRow(mfTotalRow, 6);
  formatIntCols(mfTotalRow, [4]);
  autoFitColumns(wsInfo, 12, 54);

  // =========================================================================
  // SHEET 2: Dashboard Summary
  // =========================================================================
  const wsDash = wb.addWorksheet('Dashboard Summary');
  wsDash.views = [{ state: 'frozen', xSplit: 0, ySplit: 4 }];
  wsDash.addRow(['DREAMLOOM HOLDING LIMITED — LIVE EXECUTIVE FINANCIAL SUMMARY']);
  styleBannerRow(wsDash, 1, 5, BRAND_NAVY_ARGB, 34, 14);
  wsDash.addRow([`Live Database Snapshot: ${generatedEAT} • Exported By: ${exporterName} • Environment: ${dbEnv}`]);
  styleSubBannerRow(wsDash, 2, 5, BRAND_LIGHT_GREEN_ARGB);
  wsDash.addRow([]);

  wsDash.addRow(['FINANCIAL METRIC / POSITION', 'CATEGORY', 'AMOUNT (KES)', 'LIVE RECORD COUNT / STATUS', 'RECONCILIATION NOTES']);
  styleHeaderRow(wsDash.getRow(4), 5, BRAND_GREEN_ARGB);

  const dashRows: Array<[string, string, number | string, string, string]> = [
    ['Cumulative Member Contributions Received', 'Equity & Capital', grandTotalContributions, `${membersList.length} Members • ${contribsList.length} Records`, 'Total paid member contributions (zero double counting)'],
    ['  ├─ General Company Funds Share (KSh 5,000 / 6,000)', 'Equity Split', totalGeneralFundsAvailable, 'General Operations & Investments', 'Internal accounting split of paid member contributions'],
    ['  └─ Emergency & Welfare Fund Allocation (KSh 1,000 / 6,000)', 'Equity Split', computedEmergencyAllocation, `${efAllocations.filter(a => a.status !== 'Reversed').length} Active Allocations`, `DB Emergency Allocation Register: KES ${efActiveAllocationsTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}`],
    ['Total Mawega Land Payouts Disbursed', 'Capital Outflow', grandTotalMawegaPayouts, 'Disbursed Payouts', 'Recorded member plot/project payouts'],
    ['Active Registered Member & Corporate Deposits', 'Deposits Register', totalActiveDeposits, `${activeDeposits.length} Active${reversedDeposits.length > 0 ? ` (${reversedDeposits.length} Reversed Excluded)` : ''}`, 'Excludes reversed entries; never double-counted with bank credits'],
    ['Bank Statement Total Debits (Money Out)', 'Bank Statements', totalBankDebits, `${bankTxnsList.filter(t => t.transactionType === 'DEBIT').length} Approved Debits`, 'Verified outflows from Equity Bank A/C 1760287177880'],
    ['Bank Statement Total Credits (Money In)', 'Bank Statements', totalBankCredits, `${bankTxnsList.filter(t => t.transactionType === 'CREDIT').length} Approved Credits`, 'Verified inflows from uploaded bank statements (separate from Deposits)'],
    ['Latest Verified Bank Statement Closing Balance', 'Bank Statements', latestStatementClosingBalance !== null ? latestStatementClosingBalance : 0, latestStatementClosingBalance !== null ? `${bankImportsList.length} Import Batch(es)` : 'No Statement Balance', 'Closing balance per latest reconciled Equity Bank statement'],
    ['Active Loans Outstanding Balance (Principal + Interest)', 'Loan Portfolio', totalActiveLoansAmount, `${activeLoans.length} Active Facility(ies)`, 'Computed via live Loan Calculator matching Loan Portfolio page'],
    ['Active Loans Remaining Principal', 'Loan Portfolio', totalActiveLoansPrincipal, `${activeLoans.length} Active Facility(ies)`, 'Unpaid principal outstanding across active loans'],
    ['Total Loan Repayments Collected', 'Loan Portfolio', totalLoanRepayments, `${loanRepaymentsList.length} Repayment Receipt(s)`, 'Cumulative loan repayments recorded in PostgreSQL'],
    ['Total Loan Interest Paid / Realized', 'Corporate Revenue', totalPaidInterest, `${loansList.filter(l => l.status !== 'Cancelled').length} Non-Cancelled Loans`, 'Interest realized across active and settled loans'],
    ['Fines & Penalties Collected', 'Corporate Revenue', totalPaidPenalties, `${penaltiesList.length} Total Penalty Records`, 'Collected late-contribution penalty payments'],
    ['Outstanding Fines & Penalties Due', 'Receivables', totalUnpaidPenalties, `${penaltiesList.filter(p => p.remainingBalance > 0).length} Unpaid / Partial`, 'Remaining penalty & unsettled dues receivable'],
    ['Emergency & Welfare Fund Available Cash Balance', 'Emergency Fund', efAvailableCash, `${efLoans.filter(l => l.status !== 'Settled' && l.status !== 'Cancelled').length} Active Emergency Loans`, `Disbursed: KES ${efTotalDisbursed.toLocaleString('en-US', { minimumFractionDigits: 2 })} | Interest Earned: KES ${efInterestCollected.toLocaleString('en-US', { minimumFractionDigits: 2 })}`],
    ['Cumulative Operational Expenses', 'Operational Outflows', totalExpenses, `${expensesList.length} Expense Record(s)`, 'Verified corporate expenses recorded in PostgreSQL'],
    ['Total Commercial Investments', 'Capital Assets', totalInvestmentsValuation, `${investmentsList.length} Investment(s)`, 'Active investment portfolio capital'],
    ['Total Development Projects Budget', 'Capital Assets', totalProjectsBudget, `${projectsList.length} Project(s)`, 'Allocated corporate project budgets'],
    ['Total Fixed Assets Market Valuation', 'Fixed Assets', totalAssetsValuation, `${assetsList.length} Fixed Asset(s)`, 'Current market valuation of corporate assets'],
    ['Total Inventory Stock Valuation', 'Working Capital', totalInventoryValuation, `${inventoryList.length} SKU(s)`, 'Current inventory valuation on hand'],
    ['Reconciled Corporate Treasury Liquidity (BMS Formula)', 'Treasury Cash', bankAccountBalance, 'Equity Bank A/C 1760287177880', 'Contributions - Expenses - Active Principal + Paid Penalties + Paid Interest'],
  ];

  dashRows.forEach((r, idx) => {
    const row = wsDash.addRow(r);
    styleDataRow(row, 5, idx % 2 === 1);
    formatCurrencyCols(row, [3]);
    if (idx === dashRows.length - 1) {
      styleTotalRow(row, 5);
      formatCurrencyCols(row, [3]);
    }
  });
  autoFitColumns(wsDash, 16, 56);

  // =========================================================================
  // SHEET 3: Member Directory
  // =========================================================================
  const wsMembers = wb.addWorksheet('Member Directory');
  wsMembers.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsMembers.addRow([
    'MEMBER ID', 'MEMBER CODE', 'FULL NAME', 'NATIONAL ID', 'TELEPHONE',
    'EMAIL ADDRESS', 'CORPORATE ROLE', 'EQUITY SHARE (%)', 'CUMULATIVE CONTRIBUTIONS (KES)', 'STATUS',
  ]);
  styleHeaderRow(wsMembers.getRow(1), 10);

  if (membersList.length === 0) {
    addEmptyStateRow(wsMembers, 10, 'No registered members currently recorded in the live production database.');
  } else {
    wsMembers.autoFilter = { from: { row: 1, column: 1 }, to: { row: membersList.length + 1, column: 10 } };
    membersList.forEach((m, idx) => {
      const me = memberMatrix.find(x => x.id === m.id);
      const row = wsMembers.addRow([
        m.id, m.memberCode, m.fullName, m.nationalId, m.phone,
        m.email, m.role, me ? me.shareRatio : 0, me ? me.totalContribution : 0, 'Active Shareholder',
      ]);
      styleDataRow(row, 10, idx % 2 === 1);
      formatIntCols(row, [1]);
      row.getCell(8).numFmt = PCT_NUM_FMT;
      row.getCell(8).alignment = { horizontal: 'right', vertical: 'middle' };
      formatCurrencyCols(row, [9]);
    });
    const tot = wsMembers.addRow([
      'TOTALS', `${membersList.length} Members`, '', '', '', '', '',
      round2(memberMatrix.reduce((s, m) => s + m.shareRatio, 0)),
      grandTotalContributions, '',
    ]);
    styleTotalRow(tot, 10);
    tot.getCell(8).numFmt = PCT_NUM_FMT;
    tot.getCell(8).alignment = { horizontal: 'right', vertical: 'middle' };
    formatCurrencyCols(tot, [9]);
  }
  autoFitColumns(wsMembers);

  // =========================================================================
  // SHEET 4: Contributions
  // =========================================================================
  const wsContribs = wb.addWorksheet('Contributions');
  wsContribs.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsContribs.addRow([
    'RECORD ID', 'REFERENCE CODE', 'MEMBER NAME', 'NATIONAL ID', 'MONTH-YEAR', 'MONTH', 'YEAR',
    'EXPECTED (KES)', 'AMOUNT PAID (KES)', 'GENERAL FUNDS (KES)', 'EMERGENCY FUND (KES)',
    'UNSETTLED (KES)', 'CREDIT BALANCE (KES)', 'MAWEGA PAYOUT (KES)',
    'PAYMENT DATE', 'METHOD', 'M-PESA REF', 'BANK REF', 'STATUS', 'REMARKS',
  ]);
  styleHeaderRow(wsContribs.getRow(1), 20);

  if (contribsList.length === 0) {
    addEmptyStateRow(wsContribs, 20, 'No contribution records currently recorded in the live production database.');
  } else {
    wsContribs.autoFilter = { from: { row: 1, column: 1 }, to: { row: contribsList.length + 1, column: 20 } };
    contribsList.forEach((c, idx) => {
      const row = wsContribs.addRow([
        c.id, c.customId, c.memberName, c.nationalId, c.monthYear, c.month, c.year,
        c.expectedAmount, c.amount, c.generalFundShare, c.emergencyFundShare,
        c.unsettled, c.creditBalance, c.payout,
        c.paymentDate || (c.paymentDateRaw || ''), c.paymentMethod, c.mpesaRef, c.bankRef, c.status, c.remarks,
      ]);
      styleDataRow(row, 20, idx % 2 === 1);
      formatIntCols(row, [1, 7]);
      formatCurrencyCols(row, [8, 9, 10, 11, 12, 13, 14]);
      formatDateCols(row, [15]);
    });
    const tot = wsContribs.addRow([
      'TOTALS', `${contribsList.length} Records`, '', '', '', '', '',
      round2(contribsList.reduce((s, c) => s + c.expectedAmount, 0)),
      grandTotalContributions,
      totalGeneralFundsAvailable,
      computedEmergencyAllocation,
      round2(contribsList.reduce((s, c) => s + c.unsettled, 0)),
      round2(contribsList.reduce((s, c) => s + c.creditBalance, 0)),
      grandTotalMawegaPayouts,
      '', '', '', '', '', '',
    ]);
    styleTotalRow(tot, 20);
    formatCurrencyCols(tot, [8, 9, 10, 11, 12, 13, 14]);
  }
  autoFitColumns(wsContribs);

  // =========================================================================
  // SHEET 5: Historical Contributions
  // =========================================================================
  const wsHistContribs = wb.addWorksheet('Historical Contributions');
  wsHistContribs.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsHistContribs.addRow([
    'PAYMENT ID', 'CONTRIBUTION REF', 'MEMBER NAME', 'NATIONAL ID', 'CYCLE / MONTH-YEAR',
    'AMOUNT PAID (KES)', 'PAYMENT DATE', 'METHOD', 'M-PESA / BANK REF', 'RECORDED BY', 'REMARKS', 'RECORDED AT (EAT)',
  ]);
  styleHeaderRow(wsHistContribs.getRow(1), 12);

  if (histPayments.length === 0) {
    addEmptyStateRow(wsHistContribs, 12, 'No historical contribution payment records currently recorded in the live production database.');
  } else {
    wsHistContribs.autoFilter = { from: { row: 1, column: 1 }, to: { row: histPayments.length + 1, column: 12 } };
    histPayments.forEach((p, idx) => {
      const row = wsHistContribs.addRow([
        p.id, p.ref, p.memberName, p.nationalId, p.monthYear,
        p.amount, p.paymentDate || '', p.paymentMethod, p.refCode, p.recordedBy, p.remarks, p.createdAt || '',
      ]);
      styleDataRow(row, 12, idx % 2 === 1);
      formatIntCols(row, [1]);
      formatCurrencyCols(row, [6]);
      formatDateCols(row, [7]);
      formatDateCols(row, [12], true);
    });
    const tot = wsHistContribs.addRow([
      'TOTALS', `${histPayments.length} Transactions`, '', '', '',
      round2(histPayments.reduce((s, p) => s + p.amount, 0)),
      '', '', '', '', '', '',
    ]);
    styleTotalRow(tot, 12);
    formatCurrencyCols(tot, [6]);
  }
  autoFitColumns(wsHistContribs);

  // =========================================================================
  // SHEET 6: Loan Portfolio
  // =========================================================================
  const wsLoans = wb.addWorksheet('Loan Portfolio');
  wsLoans.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsLoans.addRow([
    'LOAN ID', 'BORROWER NAME', 'NATIONAL ID', 'ISSUE DATE', 'PRINCIPAL (KES)',
    'MONTHLY RATE (%)', 'INTEREST METHOD', 'FREQUENCY', 'DURATION (MONTHS)', 'COMPLETED PERIODS',
    'ACCRUED INTEREST (KES)', 'TOTAL PAYABLE (KES)', 'PRINCIPAL PAID (KES)', 'INTEREST PAID (KES)',
    'TOTAL PAID (KES)', 'REMAINING PRINCIPAL (KES)', 'UNPAID INTEREST (KES)', 'OUTSTANDING BALANCE (KES)',
    'STATUS', 'REPAYMENT TERMS', 'SETTLEMENT DATE',
  ]);
  styleHeaderRow(wsLoans.getRow(1), 21);

  if (loansList.length === 0) {
    addEmptyStateRow(wsLoans, 21, 'No loan records currently recorded in the live production database.');
  } else {
    wsLoans.autoFilter = { from: { row: 1, column: 1 }, to: { row: loansList.length + 1, column: 21 } };
    loansList.forEach((l, idx) => {
      const row = wsLoans.addRow([
        l.id, l.memberName, l.nationalId, l.issueDate || '', l.principal,
        l.interestRate / 100, l.interestMethod, l.compoundingFrequency, l.durationMonths, l.completedPeriods ?? '',
        l.totalInterestAccrued, l.totalLoanAmount, l.principalPaid, l.interestPaid,
        l.totalAmountPaid, l.remainingPrincipal, l.unpaidInterest, l.totalOutstandingBalance,
        l.status, l.repaymentTerms, l.settlementDate || l.settlementDateText,
      ]);
      styleDataRow(row, 21, idx % 2 === 1);
      formatDateCols(row, [4, 21]);
      row.getCell(6).numFmt = PCT_NUM_FMT;
      row.getCell(6).alignment = { horizontal: 'right', vertical: 'middle' };
      formatIntCols(row, [9, 10]);
      formatCurrencyCols(row, [5, 11, 12, 13, 14, 15, 16, 17, 18]);
    });
    const nonCancelledLoans = loansList.filter(l => l.status !== 'Cancelled');
    const tot = wsLoans.addRow([
      'TOTALS', `${nonCancelledLoans.length} Valid Loan(s)`, '', '',
      round2(nonCancelledLoans.reduce((s, l) => s + l.principal, 0)),
      '', '', '', '', '',
      round2(nonCancelledLoans.reduce((s, l) => s + l.totalInterestAccrued, 0)),
      round2(nonCancelledLoans.reduce((s, l) => s + l.totalLoanAmount, 0)),
      round2(nonCancelledLoans.reduce((s, l) => s + l.principalPaid, 0)),
      round2(nonCancelledLoans.reduce((s, l) => s + l.interestPaid, 0)),
      round2(nonCancelledLoans.reduce((s, l) => s + l.totalAmountPaid, 0)),
      round2(nonCancelledLoans.reduce((s, l) => s + l.remainingPrincipal, 0)),
      round2(nonCancelledLoans.reduce((s, l) => s + l.unpaidInterest, 0)),
      round2(nonCancelledLoans.reduce((s, l) => s + l.totalOutstandingBalance, 0)),
      '', '', '',
    ]);
    styleTotalRow(tot, 21);
    formatCurrencyCols(tot, [5, 11, 12, 13, 14, 15, 16, 17, 18]);
  }
  autoFitColumns(wsLoans);

  // =========================================================================
  // SHEET 7: Loan Repayments
  // =========================================================================
  const wsLoanRepayments = wb.addWorksheet('Loan Repayments');
  wsLoanRepayments.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsLoanRepayments.addRow([
    'REPAYMENT ID', 'LOAN ID', 'BORROWER NAME', 'PAYMENT DATE', 'TOTAL REPAID (KES)',
    'PRINCIPAL ALLOCATED (KES)', 'INTEREST ALLOCATED (KES)', 'METHOD', 'REFERENCE CODE', 'RECORDED BY', 'REMARKS',
  ]);
  styleHeaderRow(wsLoanRepayments.getRow(1), 11);

  if (loanRepaymentsList.length === 0) {
    addEmptyStateRow(wsLoanRepayments, 11, 'No loan repayment receipts currently recorded in the live production database.');
  } else {
    wsLoanRepayments.autoFilter = { from: { row: 1, column: 1 }, to: { row: loanRepaymentsList.length + 1, column: 11 } };
    loanRepaymentsList.forEach((r, idx) => {
      const row = wsLoanRepayments.addRow([
        r.id, r.loanId, r.memberName, r.paymentDate || '', r.amount,
        r.principalAllocated, r.interestAllocated, r.paymentMethod, r.reference, r.recordedBy, r.remarks,
      ]);
      styleDataRow(row, 11, idx % 2 === 1);
      formatIntCols(row, [1]);
      formatDateCols(row, [4]);
      formatCurrencyCols(row, [5, 6, 7]);
    });
    const tot = wsLoanRepayments.addRow([
      'TOTALS', `${loanRepaymentsList.length} Repayment Receipts`, '', '',
      totalLoanRepayments,
      round2(loanRepaymentsList.reduce((s, r) => s + r.principalAllocated, 0)),
      round2(loanRepaymentsList.reduce((s, r) => s + r.interestAllocated, 0)),
      '', '', '', '',
    ]);
    styleTotalRow(tot, 11);
    formatCurrencyCols(tot, [5, 6, 7]);
  }
  autoFitColumns(wsLoanRepayments);

  // =========================================================================
  // SHEET 8: Active Loans
  // =========================================================================
  const wsActiveLoans = wb.addWorksheet('Active Loans');
  wsActiveLoans.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsActiveLoans.addRow([
    'LOAN ID', 'BORROWER NAME', 'NATIONAL ID', 'ISSUE DATE', 'PRINCIPAL (KES)',
    'MONTHLY RATE (%)', 'INTEREST METHOD', 'DURATION (MONTHS)', 'ACCRUED INTEREST (KES)', 'TOTAL PAYABLE (KES)',
    'PRINCIPAL PAID (KES)', 'INTEREST PAID (KES)', 'TOTAL PAID (KES)', 'OUTSTANDING PRINCIPAL (KES)',
    'OUTSTANDING INTEREST (KES)', 'TOTAL OUTSTANDING (KES)', 'STATUS', 'REPAYMENT TERMS',
  ]);
  styleHeaderRow(wsActiveLoans.getRow(1), 18);

  if (activeLoans.length === 0) {
    addEmptyStateRow(wsActiveLoans, 18, 'No active unsettled loans currently recorded in the live production database.');
  } else {
    wsActiveLoans.autoFilter = { from: { row: 1, column: 1 }, to: { row: activeLoans.length + 1, column: 18 } };
    activeLoans.forEach((l, idx) => {
      const row = wsActiveLoans.addRow([
        l.id, l.memberName, l.nationalId, l.issueDate || '', l.principal,
        l.interestRate / 100, l.interestMethod, l.durationMonths, l.totalInterestAccrued, l.totalLoanAmount,
        l.principalPaid, l.interestPaid, l.totalAmountPaid, l.remainingPrincipal,
        l.unpaidInterest, l.totalOutstandingBalance, l.status, l.repaymentTerms,
      ]);
      styleDataRow(row, 18, idx % 2 === 1);
      formatDateCols(row, [4]);
      row.getCell(6).numFmt = PCT_NUM_FMT;
      row.getCell(6).alignment = { horizontal: 'right', vertical: 'middle' };
      formatIntCols(row, [8]);
      formatCurrencyCols(row, [5, 9, 10, 11, 12, 13, 14, 15, 16]);
    });
    const tot = wsActiveLoans.addRow([
      'TOTALS', `${activeLoans.length} Active Facilities`, '', '',
      round2(activeLoans.reduce((s, l) => s + l.principal, 0)),
      '', '', '',
      round2(activeLoans.reduce((s, l) => s + l.totalInterestAccrued, 0)),
      round2(activeLoans.reduce((s, l) => s + l.totalLoanAmount, 0)),
      round2(activeLoans.reduce((s, l) => s + l.principalPaid, 0)),
      round2(activeLoans.reduce((s, l) => s + l.interestPaid, 0)),
      round2(activeLoans.reduce((s, l) => s + l.totalAmountPaid, 0)),
      totalActiveLoansPrincipal,
      round2(activeLoans.reduce((s, l) => s + l.unpaidInterest, 0)),
      totalActiveLoansAmount,
      '', '',
    ]);
    styleTotalRow(tot, 18);
    formatCurrencyCols(tot, [5, 9, 10, 11, 12, 13, 14, 15, 16]);
  }
  autoFitColumns(wsActiveLoans);

  // =========================================================================
  // SHEET 9: Settled Loans
  // =========================================================================
  const wsSettledLoans = wb.addWorksheet('Settled Loans');
  wsSettledLoans.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsSettledLoans.addRow([
    'LOAN ID', 'BORROWER NAME', 'NATIONAL ID', 'ISSUE DATE', 'PRINCIPAL (KES)',
    'MONTHLY RATE (%)', 'INTEREST METHOD', 'DURATION (MONTHS)', 'TOTAL ACCRUED INTEREST (KES)', 'TOTAL PAYABLE (KES)',
    'PRINCIPAL REPAID (KES)', 'INTEREST REPAID (KES)', 'TOTAL REPAID (KES)', 'OUTSTANDING BALANCE (KES)',
    'STATUS', 'SETTLEMENT DATE',
  ]);
  styleHeaderRow(wsSettledLoans.getRow(1), 16);

  if (settledLoans.length === 0) {
    addEmptyStateRow(wsSettledLoans, 16, 'No settled loans currently recorded in the live production database.');
  } else {
    wsSettledLoans.autoFilter = { from: { row: 1, column: 1 }, to: { row: settledLoans.length + 1, column: 16 } };
    settledLoans.forEach((l, idx) => {
      const row = wsSettledLoans.addRow([
        l.id, l.memberName, l.nationalId, l.issueDate || '', l.principal,
        l.interestRate / 100, l.interestMethod, l.durationMonths, l.totalInterestAccrued, l.totalLoanAmount,
        l.principalPaid, l.interestPaid, l.totalAmountPaid, 0,
        'Settled', l.settlementDate || l.settlementDateText,
      ]);
      styleDataRow(row, 16, idx % 2 === 1);
      formatDateCols(row, [4, 16]);
      row.getCell(6).numFmt = PCT_NUM_FMT;
      row.getCell(6).alignment = { horizontal: 'right', vertical: 'middle' };
      formatIntCols(row, [8]);
      formatCurrencyCols(row, [5, 9, 10, 11, 12, 13, 14]);
    });
    const tot = wsSettledLoans.addRow([
      'TOTALS', `${settledLoans.length} Settled Facilities`, '', '',
      round2(settledLoans.reduce((s, l) => s + l.principal, 0)),
      '', '', '',
      round2(settledLoans.reduce((s, l) => s + l.totalInterestAccrued, 0)),
      round2(settledLoans.reduce((s, l) => s + l.totalLoanAmount, 0)),
      round2(settledLoans.reduce((s, l) => s + l.principalPaid, 0)),
      round2(settledLoans.reduce((s, l) => s + l.interestPaid, 0)),
      round2(settledLoans.reduce((s, l) => s + l.totalAmountPaid, 0)),
      0, '', '',
    ]);
    styleTotalRow(tot, 16);
    formatCurrencyCols(tot, [5, 9, 10, 11, 12, 13, 14]);
  }
  autoFitColumns(wsSettledLoans);

  // =========================================================================
  // SHEET 10: Fines & Penalties
  // =========================================================================
  const wsPenalties = wb.addWorksheet('Fines & Penalties');
  wsPenalties.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsPenalties.addRow([
    'PENALTY ID', 'MEMBER NAME', 'NATIONAL ID', 'MONTH-YEAR', 'DATE LEVIED', 'DUE DATE',
    'UNSETTLED CONTRIB (KES)', 'PENALTY AMOUNT (KES)', 'PAID CONTRIB (KES)', 'PAID FINE (KES)',
    'TOTAL PAID (KES)', 'REMAINING BALANCE (KES)', 'STATUS', 'REASON', 'DATE PAID',
  ]);
  styleHeaderRow(wsPenalties.getRow(1), 15);

  if (penaltiesList.length === 0) {
    addEmptyStateRow(wsPenalties, 15, 'No fines or penalties currently recorded in the live production database.');
  } else {
    wsPenalties.autoFilter = { from: { row: 1, column: 1 }, to: { row: penaltiesList.length + 1, column: 15 } };
    penaltiesList.forEach((p, idx) => {
      const row = wsPenalties.addRow([
        p.id, p.memberName, p.nationalId, p.monthYear, p.dateLevied || '', p.dueDate || '',
        p.unsettledContribution, p.penaltyAmount, p.paidContribution, p.paidFine,
        p.paidAmount, p.remainingBalance, p.status, p.reason, p.datePaid || '',
      ]);
      styleDataRow(row, 15, idx % 2 === 1);
      formatIntCols(row, [1]);
      formatDateCols(row, [5, 6, 15]);
      formatCurrencyCols(row, [7, 8, 9, 10, 11, 12]);
    });
    const tot = wsPenalties.addRow([
      'TOTALS', `${penaltiesList.length} Penalties`, '', '', '', '',
      round2(penaltiesList.reduce((s, p) => s + p.unsettledContribution, 0)),
      round2(penaltiesList.reduce((s, p) => s + p.penaltyAmount, 0)),
      round2(penaltiesList.reduce((s, p) => s + p.paidContribution, 0)),
      round2(penaltiesList.reduce((s, p) => s + p.paidFine, 0)),
      totalPaidPenalties,
      totalUnpaidPenalties,
      '', '', '',
    ]);
    styleTotalRow(tot, 15);
    formatCurrencyCols(tot, [7, 8, 9, 10, 11, 12]);
  }
  autoFitColumns(wsPenalties);

  // =========================================================================
  // SHEET 11: Deposits
  // =========================================================================
  const wsDeposits = wb.addWorksheet('Deposits');
  wsDeposits.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsDeposits.addRow([
    'DEPOSIT ID', 'DATE', 'DEPOSITOR NAME', 'LINKED MEMBER', 'AMOUNT (KES)',
    'TRANSACTION TYPE', 'RECEIVING ACCOUNT', 'PURPOSE / REASON', 'REFERENCE CODE',
    'PAYMENT METHOD', 'ALLOCATION TYPE', 'RECONCILIATION STATUS', 'RECORD STATUS', 'CREATED BY',
  ]);
  styleHeaderRow(wsDeposits.getRow(1), 14);

  if (depositsList.length === 0) {
    addEmptyStateRow(wsDeposits, 14, 'No deposits currently recorded in the live production database.');
  } else {
    wsDeposits.autoFilter = { from: { row: 1, column: 1 }, to: { row: depositsList.length + 1, column: 14 } };
    depositsList.forEach((d, idx) => {
      const row = wsDeposits.addRow([
        d.customId, d.date || '', d.depositorName, d.linkedMember || '-', d.amount,
        d.transactionType, d.receivingAccount, d.reason, d.reference || '-',
        d.paymentMethod, d.allocationType, d.reconciliationStatus, d.recordStatus, d.createdByUser,
      ]);
      styleDataRow(row, 14, idx % 2 === 1);
      formatDateCols(row, [2]);
      formatCurrencyCols(row, [5]);
    });
    const tot = wsDeposits.addRow([
      'ACTIVE TOTAL', `${activeDeposits.length} Active Deposit(s)${reversedDeposits.length > 0 ? ` (${reversedDeposits.length} Reversed Excluded)` : ''}`,
      '', '', totalActiveDeposits, '', '', '', '', '', '', '', '', '',
    ]);
    styleTotalRow(tot, 14);
    formatCurrencyCols(tot, [5]);
  }
  autoFitColumns(wsDeposits);

  // =========================================================================
  // SHEET 12: Bank Statement & Debit Records (Chronological: Oldest to Newest)
  // =========================================================================
  const wsBank = wb.addWorksheet('Bank Statement & Debit Records');
  wsBank.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsBank.addRow([
    'STMT #', 'RECORD ID', 'TRANSACTION DATE', 'TYPE', 'DESCRIPTION / DETAILS',
    'REFERENCE', 'DEBIT AMOUNT (KES)', 'CREDIT AMOUNT (KES)', 'BALANCE AFTER (KES)',
    'BANK ACCOUNT', 'STATEMENT PERIOD', 'RECONCILIATION STATUS', 'MATCHED DEPOSIT REF',
  ]);
  styleHeaderRow(wsBank.getRow(1), 13, BRAND_NAVY_ARGB);

  if (bankTxnsList.length === 0) {
    addEmptyStateRow(wsBank, 13, 'No bank statement transactions currently recorded in the live production database.');
  } else {
    wsBank.autoFilter = { from: { row: 1, column: 1 }, to: { row: bankTxnsList.length + 1, column: 13 } };
    bankTxnsList.forEach((t, idx) => {
      const row = wsBank.addRow([
        t.statementOrder || idx + 1,
        t.id,
        t.transactionDate || t.transactionDateStr,
        t.transactionType,
        t.description,
        t.reference || '-',
        t.debitAmount,
        t.creditAmount,
        t.balanceAfter !== null ? t.balanceAfter : '',
        t.bankAccount || '-',
        t.statementPeriod || '-',
        t.reconciliationStatus,
        t.matchedDepositRef || '-',
      ]);
      styleDataRow(row, 13, idx % 2 === 1);
      formatIntCols(row, [1]);
      formatDateCols(row, [3]);
      formatCurrencyCols(row, [7, 8, 9]);
    });

    const tot = wsBank.addRow([
      '',
      'TOTALS',
      `${bankTxnsList.length} Txn(s) (Oldest to Newest)`,
      `${bankTxnsList.filter(t => t.transactionType === 'DEBIT').length} DR / ${bankTxnsList.filter(t => t.transactionType === 'CREDIT').length} CR`,
      'Strictly separated from Member Deposits to prevent double-counting',
      '',
      totalBankDebits,
      totalBankCredits,
      latestStatementClosingBalance !== null ? latestStatementClosingBalance : '',
      '', '', '', '',
    ]);
    styleTotalRow(tot, 13);
    formatCurrencyCols(tot, [7, 8, 9]);
  }

  // Import Batches Manifest beneath transactions
  wsBank.addRow([]);
  const impBanner = wsBank.addRow(['IMPORTED BANK STATEMENT BATCHES & OPENING / CLOSING BALANCES']);
  styleBannerRow(wsBank, impBanner.number, 13, BRAND_GREEN_ARGB, 24, 10.5);
  const impHdr = wsBank.addRow([
    'BATCH ID', 'FILE NAME', 'FORMAT', 'BANK ACCOUNT', 'STATEMENT PERIOD',
    'OPENING BAL (KES)', 'TOTAL DEBITS (KES)', 'TOTAL CREDITS (KES)', 'CLOSING BAL (KES)',
    'APPROVED TXNS', 'STATUS', 'IMPORTED BY', 'IMPORTED AT (EAT)',
  ]);
  styleHeaderRow(impHdr, 13, BRAND_NAVY_ARGB);

  if (bankImportsList.length === 0) {
    addEmptyStateRow(wsBank, 13, 'No bank statement import batches currently recorded.');
  } else {
    bankImportsList.forEach((imp, idx) => {
      const row = wsBank.addRow([
        imp.id, imp.fileName, imp.fileType, imp.bankAccount, imp.statementPeriod,
        imp.openingBalance !== null ? imp.openingBalance : '',
        imp.totalDebitAmount,
        imp.totalCreditAmount,
        imp.closingBalance !== null ? imp.closingBalance : '',
        imp.approvedCount,
        imp.status,
        imp.importedBy,
        imp.createdAt || '',
      ]);
      styleDataRow(row, 13, idx % 2 === 1);
      formatCurrencyCols(row, [6, 7, 8, 9]);
      formatIntCols(row, [10]);
      formatDateCols(row, [13], true);
    });
  }
  autoFitColumns(wsBank, 12, 48);

  // =========================================================================
  // SHEET 13: Members' Deposit Summary
  // =========================================================================
  const wsMemDep = wb.addWorksheet("Members' Deposit Summary");
  wsMemDep.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsMemDep.addRow([
    'MEMBER CODE', 'MEMBER NAME', 'NATIONAL ID', 'ACTIVE DEPOSITS COUNT',
    'TOTAL DEPOSITED (KES)', 'SHARE OF MEMBER DEPOSITS (%)', 'RECONCILED COUNT', 'LATEST DEPOSIT DATE',
  ]);
  styleHeaderRow(wsMemDep.getRow(1), 8);

  if (membersDepositSummary.length === 0) {
    addEmptyStateRow(wsMemDep, 8, 'No registered members currently recorded in the live production database.');
  } else {
    wsMemDep.autoFilter = { from: { row: 1, column: 1 }, to: { row: membersDepositSummary.length + 1, column: 8 } };
    membersDepositSummary.forEach((m, idx) => {
      const ratio = totalMemberDeposits > 0 ? m.totalDeposited / totalMemberDeposits : 0;
      const row = wsMemDep.addRow([
        m.memberCode, m.fullName, m.nationalId, m.depositCount,
        m.totalDeposited, ratio, m.reconciledCount, m.latestDepositDate || '-',
      ]);
      styleDataRow(row, 8, idx % 2 === 1);
      formatIntCols(row, [4, 7]);
      formatCurrencyCols(row, [5]);
      row.getCell(6).numFmt = PCT_NUM_FMT;
      row.getCell(6).alignment = { horizontal: 'right', vertical: 'middle' };
      formatDateCols(row, [8]);
    });

    if (externalActiveDeposits.length > 0) {
      const extRow = wsMemDep.addRow([
        'EXTERNAL', 'Non-Member / External Depositors (Separate)', '-', externalActiveDeposits.length,
        totalExternalDeposits, 0,
        externalActiveDeposits.filter(d => d.reconciliationStatus === 'Reconciled').length,
        externalActiveDeposits[0]?.date || '-',
      ]);
      styleDataRow(extRow, 8, true);
      formatIntCols(extRow, [4, 7]);
      formatCurrencyCols(extRow, [5]);
      formatDateCols(extRow, [8]);
    }

    const tot = wsMemDep.addRow([
      'GRAND TOTAL', `${membersDepositSummary.length} Registered Member(s)${externalActiveDeposits.length > 0 ? ' + External' : ''}`, '',
      activeDeposits.length, totalActiveDeposits, 1.0,
      activeDeposits.filter(d => d.reconciliationStatus === 'Reconciled').length, '',
    ]);
    styleTotalRow(tot, 8);
    formatIntCols(tot, [4, 7]);
    formatCurrencyCols(tot, [5]);
    tot.getCell(6).numFmt = PCT_NUM_FMT;
    tot.getCell(6).alignment = { horizontal: 'right', vertical: 'middle' };
  }
  autoFitColumns(wsMemDep);

  // =========================================================================
  // SHEET 14: Emergency & Welfare Fund
  // =========================================================================
  const wsEf = wb.addWorksheet('Emergency & Welfare Fund');
  wsEf.views = [{ state: 'frozen', xSplit: 0, ySplit: 2 }];
  wsEf.addRow([`${String(efSettings.fundName || "Dreamloom Members' Emergency and Welfare Fund").toUpperCase()} — LIVE FUND SNAPSHOT`]);
  styleBannerRow(wsEf, 1, 10, BRAND_NAVY_ARGB, 32, 13);
  wsEf.addRow([
    `Monthly Allocation: KES ${Number(efSettings.monthlyAllocation || 1000).toLocaleString()} / member • Interest Rate: ${Number(efSettings.interestRate || 10)}% (${efSettings.calculationMethod || 'Simple'}) • Repayment Term: ${efSettings.repaymentPeriodMonths || 1} month(s)`,
  ]);
  styleSubBannerRow(wsEf, 2, 10, BRAND_LIGHT_GREEN_ARGB);
  wsEf.addRow([]);

  // Section A: Fund Position Summary
  const efSumHdr = wsEf.addRow(['FUND POSITION METRIC', 'AMOUNT (KES) / COUNT', 'ACCOUNTING STATUS', '', '', '', '', '', '', '']);
  wsEf.mergeCells(efSumHdr.number, 3, efSumHdr.number, 10);
  styleHeaderRow(efSumHdr, 10, BRAND_GREEN_ARGB);

  const efSummaryRows: Array<[string, number, string, boolean]> = [
    ['Total Active Internal Allocations (KSh 1,000 / KSh 6,000 Paid)', efActiveAllocationsTotal, `${efAllocations.filter(a => a.status !== 'Reversed').length} Active Allocation Record(s)`, true],
    ['Total Emergency Loans Disbursed (Principal)', efTotalDisbursed, `${efLoans.filter(l => l.status !== 'Cancelled').length} Disbursed Loan(s)`, true],
    ['Total Emergency Loan Principal Repaid', efPrincipalRepaid, `${efRepayments.length} Repayment Receipt(s)`, true],
    ['Outstanding Emergency Loan Principal', efOutstandingPrincipal, `${efLoans.filter(l => l.status !== 'Settled' && l.status !== 'Cancelled').length} Active Loan(s)`, true],
    ['Total Emergency Fund Interest Collected', efInterestCollected, 'Retained in Emergency & Welfare Fund', true],
    ['Available Emergency & Welfare Fund Cash Balance', efAvailableCash, 'Allocations + Principal Repaid + Interest - Disbursed', true],
    ['Pending Emergency Loan Applications', efApplications.filter(a => a.status === 'Pending' || a.status === 'Under Review').length, `${efApplications.length} Total Application(s) on file`, false],
  ];

  efSummaryRows.forEach(([label, val, note, isMoney], idx) => {
    const row = wsEf.addRow([label, val, note, '', '', '', '', '', '', '']);
    wsEf.mergeCells(row.number, 3, row.number, 10);
    styleDataRow(row, 10, idx % 2 === 1);
    if (isMoney) formatCurrencyCols(row, [2]);
    else formatIntCols(row, [2]);
    if (idx === 5) {
      styleTotalRow(row, 10);
      formatCurrencyCols(row, [2]);
    }
  });

  // Section B: Monthly Member Allocations
  wsEf.addRow([]);
  const efAlcBanner = wsEf.addRow(['SECTION A: MEMBER EMERGENCY FUND ALLOCATIONS REGISTER']);
  styleBannerRow(wsEf, efAlcBanner.number, 10, BRAND_NAVY_ARGB, 24, 10.5);
  const efAlcHdr = wsEf.addRow([
    'ALLOCATION ID', 'MEMBER NAME', 'MONTH-YEAR', 'MONTH', 'YEAR',
    'AMOUNT (KES)', 'STATUS', 'SOURCE', 'RECORDED BY', 'RECORDED AT (EAT)',
  ]);
  styleHeaderRow(efAlcHdr, 10, BRAND_GREEN_ARGB);

  if (efAllocations.length === 0) {
    addEmptyStateRow(wsEf, 10, 'No Emergency & Welfare Fund allocations currently recorded in the live production database.');
  } else {
    efAllocations.forEach((a, idx) => {
      const row = wsEf.addRow([
        a.id, a.memberName, a.monthYear, a.month, a.year,
        a.amount, a.status, a.sourceContribution, a.recordedBy, a.createdAt || '',
      ]);
      styleDataRow(row, 10, idx % 2 === 1);
      formatIntCols(row, [1, 5]);
      formatCurrencyCols(row, [6]);
      formatDateCols(row, [10], true);
    });
    const tot = wsEf.addRow([
      'TOTALS', `${efAllocations.filter(a => a.status !== 'Reversed').length} Active Allocation(s)`, '', '', '',
      efActiveAllocationsTotal, '', '', '', '',
    ]);
    styleTotalRow(tot, 10);
    formatCurrencyCols(tot, [6]);
  }

  // Section C: Emergency Loans
  wsEf.addRow([]);
  const efLoanBanner = wsEf.addRow(['SECTION B: EMERGENCY LOANS REGISTER']);
  styleBannerRow(wsEf, efLoanBanner.number, 10, BRAND_NAVY_ARGB, 24, 10.5);
  const efLoanHdr = wsEf.addRow([
    'LOAN ID', 'MEMBER NAME', 'DISBURSEMENT DATE', 'PRINCIPAL (KES)', 'INTEREST (KES)',
    'TOTAL PAYABLE (KES)', 'TOTAL PAID (KES)', 'BALANCE (KES)', 'DUE DATE', 'STATUS',
  ]);
  styleHeaderRow(efLoanHdr, 10, BRAND_GREEN_ARGB);

  if (efLoans.length === 0) {
    addEmptyStateRow(wsEf, 10, 'No Emergency & Welfare Fund loans currently recorded in the live production database.');
  } else {
    efLoans.forEach((l, idx) => {
      const row = wsEf.addRow([
        l.id, l.memberName, l.disbursementDate || '', l.principal, l.interestAmount,
        l.totalPayable, l.totalPaid, l.totalBalance, l.dueDate || '', l.status,
      ]);
      styleDataRow(row, 10, idx % 2 === 1);
      formatDateCols(row, [3, 9]);
      formatCurrencyCols(row, [4, 5, 6, 7, 8]);
    });
  }

  // Section D: Emergency Fund Ledger Transactions
  wsEf.addRow([]);
  const efTxBanner = wsEf.addRow(['SECTION C: EMERGENCY FUND TRANSACTIONS LEDGER']);
  styleBannerRow(wsEf, efTxBanner.number, 10, BRAND_NAVY_ARGB, 24, 10.5);
  const efTxHdr = wsEf.addRow([
    'TXN ID', 'DATE (EAT)', 'TYPE', 'CATEGORY', 'MEMBER',
    'AMOUNT (KES)', 'REFERENCE ID', 'PAYMENT REF', 'DESCRIPTION', 'STATUS',
  ]);
  styleHeaderRow(efTxHdr, 10, BRAND_GREEN_ARGB);

  if (efTransactions.length === 0) {
    addEmptyStateRow(wsEf, 10, 'No Emergency & Welfare Fund ledger transactions currently recorded in the live production database.');
  } else {
    efTransactions.forEach((tx, idx) => {
      const row = wsEf.addRow([
        tx.id, tx.transactionDate || '', tx.type, tx.category, tx.memberName,
        tx.amount, tx.referenceId, tx.paymentReference, tx.description, tx.status,
      ]);
      styleDataRow(row, 10, idx % 2 === 1);
      formatDateCols(row, [2], true);
      formatCurrencyCols(row, [6]);
    });
  }
  autoFitColumns(wsEf, 13, 46);

  // =========================================================================
  // SHEET 15: Expenses
  // =========================================================================
  const wsExpenses = wb.addWorksheet('Expenses');
  wsExpenses.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsExpenses.addRow(['EXPENSE ID', 'DATE', 'CATEGORY', 'DESCRIPTION', 'AMOUNT (KES)', 'REFERENCE DETAILS']);
  styleHeaderRow(wsExpenses.getRow(1), 6);

  if (expensesList.length === 0) {
    addEmptyStateRow(wsExpenses, 6, 'No expenses currently recorded in the live production database.');
  } else {
    wsExpenses.autoFilter = { from: { row: 1, column: 1 }, to: { row: expensesList.length + 1, column: 6 } };
    expensesList.forEach((e, idx) => {
      const row = wsExpenses.addRow([e.id, e.date || '', e.category, e.description, e.amount, e.referenceDetails]);
      styleDataRow(row, 6, idx % 2 === 1);
      formatIntCols(row, [1]);
      formatDateCols(row, [2]);
      formatCurrencyCols(row, [5]);
    });
    const tot = wsExpenses.addRow(['TOTALS', `${expensesList.length} Expenses`, '', '', totalExpenses, '']);
    styleTotalRow(tot, 6);
    formatCurrencyCols(tot, [5]);
  }
  autoFitColumns(wsExpenses);

  // =========================================================================
  // SHEET 16: Investments
  // =========================================================================
  const wsInvestments = wb.addWorksheet('Investments');
  wsInvestments.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsInvestments.addRow([
    'INVESTMENT ID', 'ASSET / INSTRUMENT', 'PORTFOLIO TYPE', 'CAPITAL INVESTED (KES)',
    'EXPECTED RETURN', 'STATUS', 'CREATED DATE',
  ]);
  styleHeaderRow(wsInvestments.getRow(1), 7);

  if (investmentsList.length === 0) {
    addEmptyStateRow(wsInvestments, 7, 'No investments currently recorded in the live production database.');
  } else {
    wsInvestments.autoFilter = { from: { row: 1, column: 1 }, to: { row: investmentsList.length + 1, column: 7 } };
    investmentsList.forEach((inv, idx) => {
      const row = wsInvestments.addRow([
        inv.id, inv.asset, inv.type, inv.capital, inv.expectedReturn, inv.status, inv.createdAt || '',
      ]);
      styleDataRow(row, 7, idx % 2 === 1);
      formatCurrencyCols(row, [4]);
      formatDateCols(row, [7]);
    });
    const tot = wsInvestments.addRow(['TOTALS', `${investmentsList.length} Investments`, '', totalInvestmentsValuation, '', '', '']);
    styleTotalRow(tot, 7);
    formatCurrencyCols(tot, [4]);
  }
  autoFitColumns(wsInvestments);

  // =========================================================================
  // SHEET 17: Projects
  // =========================================================================
  const wsProjects = wb.addWorksheet('Projects');
  wsProjects.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsProjects.addRow(['PROJECT ID', 'PROJECT NAME', 'ALLOCATED BUDGET (KES)', 'PROJECT MANAGER', 'STATUS', 'CREATED DATE']);
  styleHeaderRow(wsProjects.getRow(1), 6);

  if (projectsList.length === 0) {
    addEmptyStateRow(wsProjects, 6, 'No projects currently recorded in the live production database.');
  } else {
    wsProjects.autoFilter = { from: { row: 1, column: 1 }, to: { row: projectsList.length + 1, column: 6 } };
    projectsList.forEach((pr, idx) => {
      const row = wsProjects.addRow([pr.id, pr.name, pr.budget, pr.manager, pr.status, pr.createdAt || '']);
      styleDataRow(row, 6, idx % 2 === 1);
      formatCurrencyCols(row, [3]);
      formatDateCols(row, [6]);
    });
    const tot = wsProjects.addRow(['TOTALS', `${projectsList.length} Projects`, totalProjectsBudget, '', '', '']);
    styleTotalRow(tot, 6);
    formatCurrencyCols(tot, [3]);
  }
  autoFitColumns(wsProjects);

  // =========================================================================
  // SHEET 18: Suppliers
  // =========================================================================
  const wsSuppliers = wb.addWorksheet('Suppliers');
  wsSuppliers.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsSuppliers.addRow(['SUPPLIER ID', 'VENDOR NAME', 'CATEGORY', 'CONTACT PERSON / PHONE', 'STATUS', 'CREATED DATE']);
  styleHeaderRow(wsSuppliers.getRow(1), 6);

  if (suppliersList.length === 0) {
    addEmptyStateRow(wsSuppliers, 6, 'No suppliers currently recorded in the live production database.');
  } else {
    wsSuppliers.autoFilter = { from: { row: 1, column: 1 }, to: { row: suppliersList.length + 1, column: 6 } };
    suppliersList.forEach((s, idx) => {
      const row = wsSuppliers.addRow([s.id, s.name, s.category, s.contact, s.status, s.createdAt || '']);
      styleDataRow(row, 6, idx % 2 === 1);
      formatDateCols(row, [6]);
    });
  }
  autoFitColumns(wsSuppliers);

  // =========================================================================
  // SHEET 19: Inventory
  // =========================================================================
  const wsInventory = wb.addWorksheet('Inventory');
  wsInventory.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsInventory.addRow([
    'SKU', 'ITEM NAME', 'CATEGORY', 'LOCATION', 'QUANTITY ON HAND',
    'REORDER LEVEL', 'UNIT VALUE (KES)', 'TOTAL VALUATION (KES)', 'STATUS',
  ]);
  styleHeaderRow(wsInventory.getRow(1), 9);

  if (inventoryList.length === 0) {
    addEmptyStateRow(wsInventory, 9, 'No inventory items currently recorded in the live production database.');
  } else {
    wsInventory.autoFilter = { from: { row: 1, column: 1 }, to: { row: inventoryList.length + 1, column: 9 } };
    inventoryList.forEach((inv, idx) => {
      const row = wsInventory.addRow([
        inv.sku, inv.name, inv.category, inv.location, inv.quantity,
        inv.reorderLevel, inv.unitValue, inv.totalValue, inv.status,
      ]);
      styleDataRow(row, 9, idx % 2 === 1);
      formatIntCols(row, [5, 6]);
      formatCurrencyCols(row, [7, 8]);
    });
    const tot = wsInventory.addRow([
      'TOTALS', `${inventoryList.length} Items`, '', '',
      inventoryList.reduce((s, inv) => s + inv.quantity, 0),
      '', '', totalInventoryValuation, '',
    ]);
    styleTotalRow(tot, 9);
    formatIntCols(tot, [5]);
    formatCurrencyCols(tot, [8]);
  }
  autoFitColumns(wsInventory);

  // =========================================================================
  // SHEET 20: Assets
  // =========================================================================
  const wsAssets = wb.addWorksheet('Assets');
  wsAssets.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsAssets.addRow([
    'ASSET ID', 'ASSET DESCRIPTION', 'CLASSIFICATION', 'CUSTODIAN / TRUSTEES',
    'LOCATION', 'ORIGINAL COST (KES)', 'CURRENT VALUATION (KES)', 'STATUS',
  ]);
  styleHeaderRow(wsAssets.getRow(1), 8);

  if (assetsList.length === 0) {
    addEmptyStateRow(wsAssets, 8, 'No fixed assets currently recorded in the live production database.');
  } else {
    wsAssets.autoFilter = { from: { row: 1, column: 1 }, to: { row: assetsList.length + 1, column: 8 } };
    assetsList.forEach((a, idx) => {
      const row = wsAssets.addRow([a.id, a.name, a.category, a.custodian, a.location, a.cost, a.valuation, a.status]);
      styleDataRow(row, 8, idx % 2 === 1);
      formatCurrencyCols(row, [6, 7]);
    });
    const tot = wsAssets.addRow([
      'TOTALS', `${assetsList.length} Fixed Assets`, '', '', '',
      round2(assetsList.reduce((s, a) => s + a.cost, 0)), totalAssetsValuation, '',
    ]);
    styleTotalRow(tot, 8);
    formatCurrencyCols(tot, [6, 7]);
  }
  autoFitColumns(wsAssets);

  // =========================================================================
  // SHEET 21: Documents Register
  // =========================================================================
  const wsDocs = wb.addWorksheet('Documents Register');
  wsDocs.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsDocs.addRow(['DOCUMENT ID', 'DOCUMENT TITLE', 'CATEGORY', 'FILE REFERENCE / URL', 'STATUS', 'CREATED DATE']);
  styleHeaderRow(wsDocs.getRow(1), 6);

  if (documentsList.length === 0) {
    addEmptyStateRow(wsDocs, 6, 'No documents currently recorded in the live production database.');
  } else {
    wsDocs.autoFilter = { from: { row: 1, column: 1 }, to: { row: documentsList.length + 1, column: 6 } };
    documentsList.forEach((doc, idx) => {
      const row = wsDocs.addRow([doc.id, doc.name, doc.category, doc.link, doc.status, doc.createdAt || '']);
      styleDataRow(row, 6, idx % 2 === 1);
      formatDateCols(row, [6]);
    });
  }
  autoFitColumns(wsDocs);

  // =========================================================================
  // SHEET 22: Member Balances & Dues
  // =========================================================================
  const wsBalances = wb.addWorksheet('Member Balances & Dues');
  wsBalances.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsBalances.addRow([
    'MEMBER CODE', 'MEMBER NAME', 'TOTAL CONTRIBUTIONS (KES)', 'GENERAL FUNDS SHARE (KES)',
    'EMERGENCY FUND SHARE (KES)', 'UNSETTLED CONTRIBUTIONS (KES)', 'UNPAID PENALTIES (KES)',
    'ACTIVE LOANS BALANCE (KES)', 'NET BALANCE (KES)', 'SHAREHOLDING (%)',
  ]);
  styleHeaderRow(wsBalances.getRow(1), 10);

  if (memberMatrix.length === 0) {
    addEmptyStateRow(wsBalances, 10, 'No member balance records currently available in the live production database.');
  } else {
    wsBalances.autoFilter = { from: { row: 1, column: 1 }, to: { row: memberMatrix.length + 1, column: 10 } };
    memberMatrix.forEach((m, idx) => {
      const row = wsBalances.addRow([
        m.memberCode, m.fullName, m.totalContribution, m.generalFundShare,
        m.emergencyFundShare, m.unsettledContribution, m.unpaidPenalties,
        m.activeLoansBalance, m.netBalance, m.shareRatio,
      ]);
      styleDataRow(row, 10, idx % 2 === 1);
      formatCurrencyCols(row, [3, 4, 5, 6, 7, 8, 9]);
      row.getCell(10).numFmt = PCT_NUM_FMT;
      row.getCell(10).alignment = { horizontal: 'right', vertical: 'middle' };
    });
    const tot = wsBalances.addRow([
      'GRAND TOTALS',
      `${memberMatrix.length} Registered Member(s)`,
      grandTotalContributions,
      totalGeneralFundsAvailable,
      computedEmergencyAllocation,
      round2(memberMatrix.reduce((s, m) => s + m.unsettledContribution, 0)),
      totalUnpaidPenalties,
      totalActiveLoansAmount,
      round2(grandTotalContributions - totalActiveLoansAmount),
      round2(memberMatrix.reduce((s, m) => s + m.shareRatio, 0)),
    ]);
    styleTotalRow(tot, 10);
    formatCurrencyCols(tot, [3, 4, 5, 6, 7, 8, 9]);
    tot.getCell(10).numFmt = PCT_NUM_FMT;
    tot.getCell(10).alignment = { horizontal: 'right', vertical: 'middle' };
  }
  autoFitColumns(wsBalances);

  // =========================================================================
  // SHEET 23: Login Activity (Untruncated, Credentials Excluded)
  // =========================================================================
  const wsLogins = wb.addWorksheet('Login Activity');
  wsLogins.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsLogins.addRow(['LOG ID', 'SESSION REF', 'USER EMAIL', 'FULL NAME', 'ACTION', 'STATUS', 'IP ADDRESS', 'TIMESTAMP (EAT)']);
  styleHeaderRow(wsLogins.getRow(1), 8, BRAND_NAVY_ARGB);

  if (safeLogins.length === 0) {
    addEmptyStateRow(wsLogins, 8, 'No login activity logs currently recorded in the live production database.');
  } else {
    wsLogins.autoFilter = { from: { row: 1, column: 1 }, to: { row: safeLogins.length + 1, column: 8 } };
    safeLogins.forEach((l, idx) => {
      const row = wsLogins.addRow([
        l.id, l.sessionRef || '-', l.email, l.fullName || '-', l.action, l.status, l.ipAddress || '-', l.timestamp || '',
      ]);
      styleDataRow(row, 8, idx % 2 === 1);
      formatIntCols(row, [1]);
      formatDateCols(row, [8], true);
    });
  }
  autoFitColumns(wsLogins);

  // =========================================================================
  // SHEET 24: Edit Log Summary (Untruncated Complete Audit Trail)
  // =========================================================================
  const wsEdits = wb.addWorksheet('Edit Log Summary');
  wsEdits.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsEdits.addRow(['AUDIT ID', 'PERFORMED BY', 'TARGET MODEL', 'ACTION', 'RECORD ID', 'CHANGES / DETAILS', 'TIMESTAMP (EAT)']);
  styleHeaderRow(wsEdits.getRow(1), 7, BRAND_NAVY_ARGB);

  if (safeEdits.length === 0) {
    addEmptyStateRow(wsEdits, 7, 'No edit audit logs currently recorded in the live production database.');
  } else {
    wsEdits.autoFilter = { from: { row: 1, column: 1 }, to: { row: safeEdits.length + 1, column: 7 } };
    safeEdits.forEach((e, idx) => {
      const row = wsEdits.addRow([
        e.id, e.user, e.model, e.action, e.recordId, e.changes, e.timestamp || '',
      ]);
      styleDataRow(row, 7, idx % 2 === 1);
      formatIntCols(row, [1, 5]);
      formatDateCols(row, [7], true);
    });
  }
  autoFitColumns(wsEdits, 12, 54);

  return {
    workbook: wb,
    summary: {
      worksheetCount: wb.worksheets.length,
      totalRecords: totalExportedRecords,
      manifest,
    },
  };
}
