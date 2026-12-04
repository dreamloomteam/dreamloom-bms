import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { prisma, ensureDatabaseSchema } from '@/lib/prisma';
import { getEATISODate, matchesMonthAndYear } from '@/lib/dateUtils';
import { SESSION_COOKIE_NAME, verifySessionToken, isUserAdmin, SessionPayload } from '@/lib/session';

export const dynamic = 'force-dynamic';

const BRAND_GREEN_ARGB = 'FF0A5C36';
const BRAND_ROSE_ARGB = 'FF9F1239';
const LIGHT_GREEN_ARGB = 'FFE6F4EA';
const LIGHT_SLATE_ARGB = 'FFF8FAFC';
const BORDER_GRAY_ARGB = 'FFD1D5DB';
const FONT_FAMILY = 'Segoe UI';

const cellBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
  left: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
  bottom: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
  right: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
};

function styleHeaderRow(row: ExcelJS.Row, colCount: number, fillArgb = BRAND_GREEN_ARGB) {
  row.height = 25;
  for (let col = 1; col <= colCount; col++) {
    const cell = row.getCell(col);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
    cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = cellBorder;
  }
}

function styleDataRow(row: ExcelJS.Row, colCount: number, isEven: boolean, currencyCols: number[] = []) {
  row.height = 21;
  for (let col = 1; col <= colCount; col++) {
    const cell = row.getCell(col);
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: isEven ? 'FFFFFFFF' : LIGHT_SLATE_ARGB },
    };
    cell.font = { name: FONT_FAMILY, size: 10, color: { argb: 'FF1E293B' } };
    cell.border = cellBorder;
    if (currencyCols.includes(col)) {
      cell.numFmt = '#,##0.00';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else {
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    }
  }
}

function getSessionUser(request: Request): SessionPayload | null {
  const authHeader = request.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7).trim();
    const payload = verifySessionToken(token);
    if (payload) return payload;
  }
  const cookieHeader = request.headers.get('cookie') || '';
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE_NAME}=([^;]+)`));
  if (match) {
    const token = decodeURIComponent(match[1]);
    const payload = verifySessionToken(token);
    if (payload) return payload;
  }
  return null;
}

export async function GET(request: NextRequest) {
  try {
    const user = getSessionUser(request);
    if (!user || !isUserAdmin(user)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Administrator privileges required to export financial reports.' },
        { status: 403 }
      );
    }

    await ensureDatabaseSchema();

    const { searchParams } = new URL(request.url);
    const reportType = searchParams.get('reportType') || 'bank-debits';
    const month = searchParams.get('month') || 'All';
    const year = searchParams.get('year') || 'All';
    const exactDate = searchParams.get('date') || '';
    const startDate = searchParams.get('startDate') || '';
    const endDate = searchParams.get('endDate') || '';
    const search = (searchParams.get('search') || '').toLowerCase().trim();
    const txType = searchParams.get('txType') || 'ALL';
    const memberIdParam = searchParams.get('memberId') || 'All';
    const sortOrder: 'asc' | 'desc' = searchParams.get('sortOrder') === 'desc' ? 'desc' : 'asc';
    const sortOrderLabel = sortOrder === 'desc' ? 'Newest to Oldest' : 'Oldest to Newest';

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Dreamloom Financial BMS';
    workbook.created = new Date();
    const generatedAt = new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';

    if (reportType === 'bank-debits') {
      const [imports, allTxns] = await Promise.all([
        prisma.bankStatementImport.findMany({ orderBy: { createdAt: 'desc' } }),
        prisma.bankStatementTransaction.findMany({
          where: { status: 'Approved' },
          include: { statementImport: { select: { fileName: true, fileType: true } } },
          orderBy: [
            { transactionDate: sortOrder },
            { statementOrder: sortOrder },
            { id: sortOrder },
          ],
        }),
      ]);

      const filtered = allTxns.filter(t => {
        if (txType !== 'ALL' && t.transactionType !== txType) return false;
        if (exactDate && t.transactionDateStr !== exactDate) return false;
        if (month !== 'All' || year !== 'All') {
          if (!matchesMonthAndYear(t.transactionDateStr, month, year === 'All' ? 'All' : Number(year))) return false;
        }
        if (search) {
          const hay = `${t.description} ${t.reference || ''} ${t.bankAccount || ''} ${t.id}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

      // Sheet 1: Transactions Ledger
      const ws = workbook.addWorksheet('Bank Statement & Debits');
      ws.addRow(['DREAMLOOM HOLDING LIMITED — BANK STATEMENT & DEBIT RECORDS']);
      ws.mergeCells('A1:J1');
      ws.getCell('A1').font = { name: FONT_FAMILY, size: 14, bold: true, color: { argb: BRAND_GREEN_ARGB } };
      ws.getRow(1).height = 28;
      ws.addRow([`Generated: ${generatedAt} | Sort: ${sortOrderLabel} | Filter: Type=${txType}, Month=${month}, Year=${year}${exactDate ? `, Date=${exactDate}` : ''}`]);
      ws.addRow(['Accounting Note: Bank debits represent money leaving the company bank account and are strictly separated from member deposits and credits.']);
      ws.addRow([]);

      ws.addRow([
        'Record ID',
        'Transaction Date',
        'Value Date',
        'Type',
        'Description / Details',
        'Reference Number',
        'Debit Amount (KES)',
        'Credit Amount (KES)',
        'Balance After (KES)',
        'Bank Account / Period',
      ]);
      styleHeaderRow(ws.getRow(5), 10, BRAND_ROSE_ARGB);

      let totalDebit = 0;
      let totalCredit = 0;

      filtered.forEach((t, idx) => {
        totalDebit += Number(t.debitAmount) || 0;
        totalCredit += Number(t.creditAmount) || 0;
        const row = ws.addRow([
          t.id,
          t.transactionDateStr,
          t.valueDateStr || t.transactionDateStr,
          t.transactionType,
          t.description,
          t.reference || '-',
          t.debitAmount || 0,
          t.creditAmount || 0,
          t.balanceAfter !== null && t.balanceAfter !== undefined ? t.balanceAfter : '-',
          [t.bankAccount, t.statementPeriod].filter(Boolean).join(' | ') || '-',
        ]);
        styleDataRow(row, 10, idx % 2 === 0, [7, 8, 9]);
      });

      const totalRow = ws.addRow([
        'TOTAL',
        `${filtered.length} record(s)`,
        '',
        '',
        '',
        '',
        Math.round(totalDebit * 100) / 100,
        Math.round(totalCredit * 100) / 100,
        '',
        '',
      ]);
      for (let c = 1; c <= 10; c++) {
        const cell = totalRow.getCell(c);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LIGHT_GREEN_ARGB } };
        cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: BRAND_GREEN_ARGB } };
        cell.border = cellBorder;
        if (c === 7 || c === 8) {
          cell.numFmt = '#,##0.00';
          cell.alignment = { horizontal: 'right' };
        }
      }

      ws.columns = [
        { width: 20 },
        { width: 16 },
        { width: 14 },
        { width: 10 },
        { width: 42 },
        { width: 22 },
        { width: 18 },
        { width: 18 },
        { width: 18 },
        { width: 32 },
      ];

      // Sheet 2: Monthly & Yearly Debit Summary
      const wsSum = workbook.addWorksheet('Debit Totals Summary');
      wsSum.addRow(['DREAMLOOM HOLDING LIMITED — DAILY, MONTHLY & YEARLY DEBIT TOTALS']);
      wsSum.mergeCells('A1:D1');
      wsSum.getCell('A1').font = { name: FONT_FAMILY, size: 13, bold: true, color: { argb: BRAND_GREEN_ARGB } };
      wsSum.addRow([`Generated: ${generatedAt}`]);
      wsSum.addRow([]);

      wsSum.addRow(['Period Type', 'Period', 'Debit Transactions', 'Total Debits (KES)']);
      styleHeaderRow(wsSum.getRow(4), 4, BRAND_GREEN_ARGB);

      const debitsOnly = filtered.filter(t => t.transactionType === 'DEBIT');
      const byYear = new Map<string, { count: number; total: number }>();
      const byMonth = new Map<string, { count: number; total: number }>();
      const byDay = new Map<string, { count: number; total: number }>();

      for (const d of debitsOnly) {
        const yKey = d.transactionDateStr.slice(0, 4);
        const mKey = d.transactionDateStr.slice(0, 7);
        const dKey = d.transactionDateStr;
        const amt = Number(d.debitAmount) || 0;

        const ye = byYear.get(yKey) || { count: 0, total: 0 };
        ye.count++; ye.total += amt; byYear.set(yKey, ye);

        const me = byMonth.get(mKey) || { count: 0, total: 0 };
        me.count++; me.total += amt; byMonth.set(mKey, me);

        const de = byDay.get(dKey) || { count: 0, total: 0 };
        de.count++; de.total += amt; byDay.set(dKey, de);
      }

      let rIdx = 0;
      Array.from(byYear.entries()).sort((a, b) => b[0].localeCompare(a[0])).forEach(([k, v]) => {
        const row = wsSum.addRow(['Yearly', k, v.count, Math.round(v.total * 100) / 100]);
        styleDataRow(row, 4, rIdx++ % 2 === 0, [4]);
      });
      Array.from(byMonth.entries()).sort((a, b) => b[0].localeCompare(a[0])).forEach(([k, v]) => {
        const row = wsSum.addRow(['Monthly', k, v.count, Math.round(v.total * 100) / 100]);
        styleDataRow(row, 4, rIdx++ % 2 === 0, [4]);
      });
      Array.from(byDay.entries()).sort((a, b) => b[0].localeCompare(a[0])).forEach(([k, v]) => {
        const row = wsSum.addRow(['Daily', k, v.count, Math.round(v.total * 100) / 100]);
        styleDataRow(row, 4, rIdx++ % 2 === 0, [4]);
      });
      wsSum.columns = [{ width: 16 }, { width: 18 }, { width: 20 }, { width: 22 }];

      // Sheet 3: Import History
      const wsImp = workbook.addWorksheet('Import History');
      wsImp.addRow(['Batch ID', 'File Name', 'Format', 'Bank Account', 'Statement Period', 'Approved Rows', 'Debits (KES)', 'Credits (KES)', 'Imported By', 'Imported At']);
      styleHeaderRow(wsImp.getRow(1), 10, BRAND_GREEN_ARGB);
      imports.forEach((imp, idx) => {
        const row = wsImp.addRow([
          imp.id,
          imp.fileName,
          imp.fileType,
          imp.bankAccount || '-',
          imp.statementPeriod || '-',
          imp.approvedCount,
          imp.totalDebitAmount,
          imp.totalCreditAmount,
          imp.importedBy,
          new Date(imp.createdAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }),
        ]);
        styleDataRow(row, 10, idx % 2 === 0, [7, 8]);
      });
      wsImp.columns = [
        { width: 16 }, { width: 32 }, { width: 10 }, { width: 28 }, { width: 24 },
        { width: 14 }, { width: 16 }, { width: 16 }, { width: 22 }, { width: 22 },
      ];

      const buffer = await workbook.xlsx.writeBuffer();
      return new NextResponse(Buffer.from(buffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="Dreamloom_Bank_Debits_Report_${getEATISODate()}.xlsx"`,
        },
      });
    }

    // -------------------------------------------------------------------------
    // REPORT TYPE 2: MEMBERS' DEPOSIT SUMMARY & RECONCILIATION
    // -------------------------------------------------------------------------
    const [members, allDeposits, bankCredits] = await Promise.all([
      prisma.member.findMany({ orderBy: { id: 'asc' } }),
      prisma.deposit.findMany({
        where: { isReversed: false },
        include: { member: { select: { id: true, fullName: true, nationalId: true } } },
        orderBy: { date: 'desc' },
      }),
      prisma.bankStatementTransaction.findMany({
        where: { status: 'Approved', transactionType: 'CREDIT' },
        orderBy: { transactionDate: 'desc' },
      }),
    ]);

    const periodLabel =
      startDate || endDate
        ? `${startDate || 'Start'} to ${endDate || 'Present'}`
        : month !== 'All' || year !== 'All'
        ? `${month === 'All' ? 'All Months' : month} ${year === 'All' ? '' : year}`.trim()
        : 'All Time';

    const filteredDeposits = allDeposits.filter(dep => {
      const depDateStr = new Date(dep.date).toISOString().slice(0, 10);
      if (startDate && depDateStr < startDate) return false;
      if (endDate && depDateStr > endDate) return false;
      if (!startDate && !endDate && (month !== 'All' || year !== 'All')) {
        if (!matchesMonthAndYear(depDateStr, month, year === 'All' ? 'All' : Number(year))) return false;
      }
      return true;
    });

    const selectedMembers =
      memberIdParam !== 'All' ? members.filter(m => String(m.id) === String(memberIdParam)) : members;

    // Sheet 1: Members' Deposit Summary
    const wsMem = workbook.addWorksheet('Members Deposit Summary');
    wsMem.addRow(["DREAMLOOM HOLDING LIMITED — MEMBERS' DEPOSIT SUMMARY REPORT"]);
    wsMem.mergeCells('A1:G1');
    wsMem.getCell('A1').font = { name: FONT_FAMILY, size: 14, bold: true, color: { argb: BRAND_GREEN_ARGB } };
    wsMem.getRow(1).height = 28;
    wsMem.addRow([`Reporting Period: ${periodLabel} | Generated: ${generatedAt}`]);
    wsMem.addRow(['Accounting Rule: Includes only verified active member deposits. Bank debits are strictly excluded and reconciled bank credits are never double-counted.']);
    wsMem.addRow([]);

    wsMem.addRow([
      'Member ID',
      'Member Name',
      'National ID',
      'Deposit Transactions',
      'Total Amount Deposited (KES)',
      'Latest Deposit Date',
      'Reporting Period',
    ]);
    styleHeaderRow(wsMem.getRow(5), 7, BRAND_GREEN_ARGB);

    let grandTotal = 0;
    let grandCount = 0;

    selectedMembers.forEach((m, idx) => {
      const mDeposits = filteredDeposits.filter(
        d => d.memberId === m.id || (!d.memberId && d.depositorName.trim().toLowerCase() === m.fullName.trim().toLowerCase())
      );
      const sum = mDeposits.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
      const latest = mDeposits.length > 0 ? new Date(mDeposits[0].date).toISOString().slice(0, 10) : 'No deposits';
      grandTotal += sum;
      grandCount += mDeposits.length;

      const row = wsMem.addRow([
        `MEM-${String(m.id).padStart(3, '0')}`,
        m.fullName,
        m.nationalId || '-',
        mDeposits.length,
        Math.round(sum * 100) / 100,
        latest,
        periodLabel,
      ]);
      styleDataRow(row, 7, idx % 2 === 0, [5]);
    });

    const grandRow = wsMem.addRow([
      'GRAND TOTAL',
      `${selectedMembers.length} Registered Member(s)`,
      '',
      grandCount,
      Math.round(grandTotal * 100) / 100,
      '',
      periodLabel,
    ]);
    for (let c = 1; c <= 7; c++) {
      const cell = grandRow.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LIGHT_GREEN_ARGB } };
      cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: BRAND_GREEN_ARGB } };
      cell.border = cellBorder;
      if (c === 5) {
        cell.numFmt = '#,##0.00';
        cell.alignment = { horizontal: 'right' };
      }
    }
    wsMem.columns = [
      { width: 14 }, { width: 28 }, { width: 15 }, { width: 20 }, { width: 26 }, { width: 18 }, { width: 24 },
    ];

    // Sheet 2: Individual Member Deposit History
    const wsHist = workbook.addWorksheet('Member Deposit History');
    wsHist.addRow(['Deposit ID', 'Date', 'Member Name', 'Type', 'Amount (KES)', 'Method', 'Reference', 'Reason / Description', 'Reconciliation Status']);
    styleHeaderRow(wsHist.getRow(1), 9, BRAND_GREEN_ARGB);
    const memberIdsSet = new Set(selectedMembers.map(m => m.id));
    const memberNameSet = new Set(selectedMembers.map(m => m.fullName.trim().toLowerCase()));
    const memberFilteredHistory = filteredDeposits.filter(
      d => (d.memberId && memberIdsSet.has(d.memberId)) || (!d.memberId && memberNameSet.has(d.depositorName.trim().toLowerCase()))
    );
    memberFilteredHistory.forEach((d, idx) => {
      const row = wsHist.addRow([
        d.customId,
        new Date(d.date).toISOString().slice(0, 10),
        d.depositorName,
        d.transactionType,
        Number(d.amount) || 0,
        d.paymentMethod,
        d.reference || '-',
        d.reason,
        d.reconciliationStatus,
      ]);
      styleDataRow(row, 9, idx % 2 === 0, [5]);
    });
    wsHist.columns = [
      { width: 16 }, { width: 14 }, { width: 26 }, { width: 20 }, { width: 16 },
      { width: 14 }, { width: 20 }, { width: 34 }, { width: 18 },
    ];

    // Sheet 3: Bank Statement Credit Reconciliation
    const wsRec = workbook.addWorksheet('Bank Credit Reconciliation');
    wsRec.addRow(['Bank Txn ID', 'Statement Date', 'Description', 'Reference', 'Credit Amount (KES)', 'Reconciliation Status', 'Matched Deposit ID', 'Notes']);
    styleHeaderRow(wsRec.getRow(1), 8, BRAND_GREEN_ARGB);
    bankCredits.forEach((c, idx) => {
      const row = wsRec.addRow([
        c.id,
        c.transactionDateStr,
        c.description,
        c.reference || '-',
        c.creditAmount,
        c.reconciliationStatus,
        c.matchedDepositRef || 'Unmatched (Manual Review)',
        c.reconciliationNotes || '-',
      ]);
      styleDataRow(row, 8, idx % 2 === 0, [5]);
    });
    wsRec.columns = [
      { width: 18 }, { width: 15 }, { width: 36 }, { width: 20 }, { width: 18 }, { width: 18 }, { width: 24 }, { width: 34 },
    ];

    const buffer = await workbook.xlsx.writeBuffer();
    return new NextResponse(Buffer.from(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="Dreamloom_Members_Deposit_Summary_${getEATISODate()}.xlsx"`,
      },
    });
  } catch (error) {
    console.error('Error generating deposit report:', error);
    return NextResponse.json({ success: false, error: (error as Error).message }, { status: 500 });
  }
}
