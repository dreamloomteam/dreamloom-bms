'use client';

import { getEATISODate } from '@/lib/dateUtils';

export interface BankDebitPdfRow {
  id: string;
  transactionDateStr: string;
  transactionType: string;
  description: string;
  reference?: string | null;
  debitAmount: number;
  creditAmount: number;
  balanceAfter?: number | null;
  bankAccount?: string | null;
  statementPeriod?: string | null;
}

export interface MemberDepositSummaryPdfRow {
  memberCode: string;
  fullName: string;
  nationalId: string;
  transactionCount: number;
  totalDeposited: number;
  latestDate: string;
  reconciledCount: number;
}

export interface MemberDepositDetailPdfRow {
  customId: string;
  dateStr: string;
  transactionType: string;
  amount: number;
  paymentMethod: string;
  reference: string;
  reason: string;
  reconciliationStatus: string;
}

function fmtMoney(n: number): string {
  return `KES ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export async function exportBankDebitsPDF(params: {
  rows: BankDebitPdfRow[];
  filterLabel: string;
  sortLabel?: string;
  totalDebits: number;
  totalCredits: number;
  dailyDebits: number;
  monthlyDebits: number;
  yearlyDebits: number;
}) {
  const { jsPDF } = await import('jspdf');
  const autoTableMod = await import('jspdf-autotable');
  const autoTable = autoTableMod.default || (autoTableMod as any);

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const generated = new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';

  // Header Band
  doc.setFillColor(6, 78, 59); // Dreamloom Dark Green #064E3B
  doc.rect(0, 0, 297, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text('DREAMLOOM HOLDING LIMITED — BANK STATEMENT & DEBIT RECORDS', 14, 12);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Official Bank Account Outflow Register | Sort: ${params.sortLabel || 'Oldest to Newest'} | Filter: ${params.filterLabel} | Generated: ${generated}`,
    14,
    19
  );

  // KPI Summary Strip
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text(`Filtered Debits: ${fmtMoney(params.totalDebits)}`, 14, 34);
  doc.text(`Daily Debits: ${fmtMoney(params.dailyDebits)}`, 92, 34);
  doc.text(`Monthly Debits: ${fmtMoney(params.monthlyDebits)}`, 162, 34);
  doc.text(`Yearly Debits: ${fmtMoney(params.yearlyDebits)}`, 230, 34);

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    'Accounting Policy: Bank debits represent money deducted from the company bank account and are strictly isolated from Member Deposits and Credits.',
    14,
    40
  );

  autoTable(doc, {
    startY: 44,
    head: [['Date', 'Type', 'Description / Details', 'Reference', 'Debit (KES)', 'Credit (KES)', 'Balance After', 'Bank Account / Period']],
    body: params.rows.map(r => [
      r.transactionDateStr,
      r.transactionType,
      r.description,
      r.reference || '-',
      r.debitAmount > 0 ? Number(r.debitAmount).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '-',
      r.creditAmount > 0 ? Number(r.creditAmount).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '-',
      r.balanceAfter !== null && r.balanceAfter !== undefined
        ? Number(r.balanceAfter).toLocaleString('en-US', { minimumFractionDigits: 2 })
        : '-',
      [r.bankAccount, r.statementPeriod].filter(Boolean).join(' • ') || '-',
    ]),
    foot: [[
      'TOTAL',
      `${params.rows.length} rows`,
      '',
      '',
      Number(params.totalDebits).toLocaleString('en-US', { minimumFractionDigits: 2 }),
      Number(params.totalCredits).toLocaleString('en-US', { minimumFractionDigits: 2 }),
      '',
      '',
    ]],
    theme: 'grid',
    headStyles: { fillColor: [159, 18, 57], textColor: 255, fontSize: 8, fontStyle: 'bold' },
    footStyles: { fillColor: [230, 244, 234], textColor: [6, 78, 59], fontSize: 8, fontStyle: 'bold' },
    styles: { fontSize: 7.5, cellPadding: 2.2, overflow: 'linebreak' },
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 16 },
      2: { cellWidth: 78 },
      3: { cellWidth: 32 },
      4: { halign: 'right', cellWidth: 26 },
      5: { halign: 'right', cellWidth: 26 },
      6: { halign: 'right', cellWidth: 26 },
      7: { cellWidth: 43 },
    },
    didDrawPage: (data: any) => {
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `Dreamloom Financial BMS • Confidential Treasury Document • Page ${data.pageNumber}`,
        14,
        204
      );
    },
  });

  doc.save(`Dreamloom_Bank_Debits_${getEATISODate()}.pdf`);
}

export async function exportMembersDepositSummaryPDF(params: {
  rows: MemberDepositSummaryPdfRow[];
  periodLabel: string;
  grandTotal: number;
  totalTransactions: number;
  externalTotal?: number;
  externalCount?: number;
}) {
  const { jsPDF } = await import('jspdf');
  const autoTableMod = await import('jspdf-autotable');
  const autoTable = autoTableMod.default || (autoTableMod as any);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const generated = new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';

  // Header Band
  doc.setFillColor(10, 92, 54); // Dreamloom Green #0A5C36
  doc.rect(0, 0, 210, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text("DREAMLOOM HOLDING LIMITED — MEMBERS' DEPOSIT SUMMARY", 14, 12);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Reporting Period: ${params.periodLabel} | Generated: ${generated}`, 14, 20);

  // Grand Total Summary Box
  doc.setFillColor(230, 244, 234);
  doc.roundedRect(14, 33, 182, 16, 2, 2, 'F');
  doc.setTextColor(6, 78, 59);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text(`Grand Total Deposited by Members: ${fmtMoney(params.grandTotal)}`, 18, 40);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Total Transactions: ${params.totalTransactions} | Registered Members: ${params.rows.length}${
      params.externalCount ? ` | Non-Member/External Deposits (Separate): ${fmtMoney(params.externalTotal || 0)} (${params.externalCount})` : ''
    }`,
    18,
    46
  );

  autoTable(doc, {
    startY: 54,
    head: [['Member ID', 'Member Name', 'National ID', 'Txns', 'Total Deposited (KES)', 'Latest Deposit', 'Period']],
    body: params.rows.map(r => [
      r.memberCode,
      r.fullName,
      r.nationalId || '-',
      String(r.transactionCount),
      Number(r.totalDeposited).toLocaleString('en-US', { minimumFractionDigits: 2 }),
      r.latestDate,
      params.periodLabel,
    ]),
    foot: [[
      'GRAND TOTAL',
      `${params.rows.length} Members`,
      '',
      String(params.totalTransactions),
      Number(params.grandTotal).toLocaleString('en-US', { minimumFractionDigits: 2 }),
      '',
      params.periodLabel,
    ]],
    theme: 'grid',
    headStyles: { fillColor: [10, 92, 54], textColor: 255, fontSize: 8.5, fontStyle: 'bold' },
    footStyles: { fillColor: [230, 244, 234], textColor: [6, 78, 59], fontSize: 8.5, fontStyle: 'bold' },
    styles: { fontSize: 8, cellPadding: 2.5 },
    columnStyles: {
      0: { cellWidth: 20 },
      1: { cellWidth: 44 },
      2: { cellWidth: 22 },
      3: { halign: 'center', cellWidth: 14 },
      4: { halign: 'right', cellWidth: 34 },
      5: { cellWidth: 24 },
      6: { cellWidth: 24 },
    },
    didDrawPage: (data: any) => {
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `Dreamloom Financial BMS • Members Deposit Summary • Page ${data.pageNumber}`,
        14,
        290
      );
    },
  });

  doc.save(`Dreamloom_Members_Deposit_Summary_${getEATISODate()}.pdf`);
}

export async function exportSingleMemberDepositsPDF(params: {
  memberName: string;
  memberCode: string;
  periodLabel: string;
  totalDeposited: number;
  rows: MemberDepositDetailPdfRow[];
}) {
  const { jsPDF } = await import('jspdf');
  const autoTableMod = await import('jspdf-autotable');
  const autoTable = autoTableMod.default || (autoTableMod as any);

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const generated = new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';

  doc.setFillColor(10, 92, 54);
  doc.rect(0, 0, 297, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`DREAMLOOM HOLDING LIMITED — MEMBER DEPOSIT STATEMENT: ${params.memberName.toUpperCase()}`, 14, 12);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Member ID: ${params.memberCode} | Period: ${params.periodLabel} | Total Deposited: ${fmtMoney(params.totalDeposited)} | Generated: ${generated}`, 14, 19);

  autoTable(doc, {
    startY: 32,
    head: [['Deposit ID', 'Date', 'Type', 'Amount (KES)', 'Method', 'Reference', 'Reason / Description', 'Reconciliation']],
    body: params.rows.map(r => [
      r.customId,
      r.dateStr,
      r.transactionType,
      Number(r.amount).toLocaleString('en-US', { minimumFractionDigits: 2 }),
      r.paymentMethod,
      r.reference || '-',
      r.reason,
      r.reconciliationStatus,
    ]),
    foot: [[
      'TOTAL',
      `${params.rows.length} deposits`,
      '',
      Number(params.totalDeposited).toLocaleString('en-US', { minimumFractionDigits: 2 }),
      '',
      '',
      '',
      '',
    ]],
    theme: 'grid',
    headStyles: { fillColor: [10, 92, 54], textColor: 255, fontSize: 8.5, fontStyle: 'bold' },
    footStyles: { fillColor: [230, 244, 234], textColor: [6, 78, 59], fontSize: 8.5, fontStyle: 'bold' },
    styles: { fontSize: 8, cellPadding: 2.3 },
    columnStyles: { 3: { halign: 'right' } },
  });

  const safeName = params.memberName.replace(/[^a-zA-Z0-9]+/g, '_');
  doc.save(`Dreamloom_Member_Deposits_${safeName}_${getEATISODate()}.pdf`);
}
