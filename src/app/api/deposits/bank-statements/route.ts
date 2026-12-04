import { NextResponse } from 'next/server';
import { prisma, ensureDatabaseSchema } from '@/lib/prisma';
import { createAuditLog } from '@/lib/audit';
import { computeTransactionFingerprint } from '@/lib/bankStatementParser';
import { getEATISODate, getEATCurrentYear, parseDateToMonthYear } from '@/lib/dateUtils';
import { SESSION_COOKIE_NAME, verifySessionToken, isUserAdmin, SessionPayload } from '@/lib/session';

export const dynamic = 'force-dynamic';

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

function toUTCDate(dateStr: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return new Date(`${dateStr}T00:00:00.000Z`);
  }
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? new Date() : d;
}

function normalizeRef(ref?: string | null): string {
  return (ref || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function daysBetween(dateStrA: string, dateStrB: string): number {
  const a = new Date(`${dateStrA.slice(0, 10)}T00:00:00.000Z`).getTime();
  const b = new Date(`${dateStrB.slice(0, 10)}T00:00:00.000Z`).getTime();
  if (isNaN(a) || isNaN(b)) return 9999;
  return Math.abs(Math.round((a - b) / (1000 * 60 * 60 * 24)));
}

async function recalculateImportSummary(importId: string) {
  const txns = await prisma.bankStatementTransaction.findMany({
    where: { importId, status: 'Approved' },
  });
  let debitCount = 0;
  let creditCount = 0;
  let totalDebitAmount = 0;
  let totalCreditAmount = 0;

  for (const t of txns) {
    if (t.transactionType === 'DEBIT') {
      debitCount++;
      totalDebitAmount += Number(t.debitAmount) || 0;
    } else {
      creditCount++;
      totalCreditAmount += Number(t.creditAmount) || 0;
    }
  }

  await prisma.bankStatementImport.update({
    where: { id: importId },
    data: {
      approvedCount: txns.length,
      debitCount,
      creditCount,
      totalDebitAmount: Math.round(totalDebitAmount * 100) / 100,
      totalCreditAmount: Math.round(totalCreditAmount * 100) / 100,
    },
  });
}

// GET /api/deposits/bank-statements
export async function GET(request: Request) {
  try {
    const user = getSessionUser(request);
    if (!user || !isUserAdmin(user)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Administrator privileges required to access Bank Statement & Debit Records.' },
        { status: 403 }
      );
    }

    await ensureDatabaseSchema();

    const { searchParams } = new URL(request.url);
    const sortOrder: 'asc' | 'desc' = searchParams.get('sortOrder') === 'desc' ? 'desc' : 'asc';

    const [imports, transactions, activeDeposits] = await Promise.all([
      prisma.bankStatementImport.findMany({
        orderBy: { createdAt: 'desc' },
      }),
      prisma.bankStatementTransaction.findMany({
        include: {
          statementImport: {
            select: {
              id: true,
              fileName: true,
              fileType: true,
              fileUrl: true,
              importedBy: true,
              createdAt: true,
            },
          },
        },
        orderBy: [
          { transactionDate: sortOrder },
          { statementOrder: sortOrder },
          { id: sortOrder },
        ],
      }),
      prisma.deposit.findMany({
        where: { isReversed: false },
        include: {
          member: {
            select: { id: true, fullName: true, nationalId: true },
          },
        },
        orderBy: { date: 'desc' },
      }),
    ]);

    const todayISO = getEATISODate();
    const currentYear = getEATCurrentYear();
    const currentMonthYear = parseDateToMonthYear(todayISO);

    let totalBankDebits = 0;
    let totalBankCredits = 0;
    let dailyDebits = 0;
    let monthlyDebits = 0;
    let yearlyDebits = 0;
    let debitCount = 0;
    let creditCount = 0;
    let reconciledCreditsCount = 0;
    let unmatchedCreditsCount = 0;

    const dailyBreakdownMap = new Map<string, { date: string; debitTotal: number; debitCount: number; creditTotal: number }>();
    const monthlyBreakdownMap = new Map<string, { monthKey: string; debitTotal: number; debitCount: number; creditTotal: number }>();
    const yearlyBreakdownMap = new Map<number, { year: number; debitTotal: number; debitCount: number; creditTotal: number }>();

    for (const tx of transactions) {
      if (tx.status !== 'Approved') continue;
      const dateStr = tx.transactionDateStr || new Date(tx.transactionDate).toISOString().slice(0, 10);
      const yearNum = Number(dateStr.slice(0, 4)) || currentYear;
      const monthKey = dateStr.slice(0, 7); // YYYY-MM

      const dayEntry = dailyBreakdownMap.get(dateStr) || { date: dateStr, debitTotal: 0, debitCount: 0, creditTotal: 0 };
      const monthEntry = monthlyBreakdownMap.get(monthKey) || { monthKey, debitTotal: 0, debitCount: 0, creditTotal: 0 };
      const yearEntry = yearlyBreakdownMap.get(yearNum) || { year: yearNum, debitTotal: 0, debitCount: 0, creditTotal: 0 };

      if (tx.transactionType === 'DEBIT') {
        const amt = Number(tx.debitAmount) || 0;
        debitCount++;
        totalBankDebits += amt;

        if (dateStr === todayISO) dailyDebits += amt;
        const parsedMY = parseDateToMonthYear(dateStr);
        if (currentMonthYear && parsedMY && parsedMY.monthIdx === currentMonthYear.monthIdx && parsedMY.year === currentMonthYear.year) {
          monthlyDebits += amt;
        }
        if (yearNum === currentYear) yearlyDebits += amt;

        dayEntry.debitTotal += amt;
        dayEntry.debitCount += 1;
        monthEntry.debitTotal += amt;
        monthEntry.debitCount += 1;
        yearEntry.debitTotal += amt;
        yearEntry.debitCount += 1;
      } else if (tx.transactionType === 'CREDIT') {
        const amt = Number(tx.creditAmount) || 0;
        creditCount++;
        totalBankCredits += amt;

        if (tx.reconciliationStatus === 'Reconciled' && tx.matchedDepositId) {
          reconciledCreditsCount++;
        } else {
          unmatchedCreditsCount++;
        }

        dayEntry.creditTotal += amt;
        monthEntry.creditTotal += amt;
        yearEntry.creditTotal += amt;
      }

      dailyBreakdownMap.set(dateStr, dayEntry);
      monthlyBreakdownMap.set(monthKey, monthEntry);
      yearlyBreakdownMap.set(yearNum, yearEntry);
    }

    // Build non-mutating reconciliation suggestions for unmatched CREDIT bank transactions
    const alreadyMatchedDepositIds = new Set(
      transactions
        .filter(t => t.transactionType === 'CREDIT' && t.reconciliationStatus === 'Reconciled' && t.matchedDepositId)
        .map(t => t.matchedDepositId as number)
    );

    const unmatchedCredits = transactions.filter(
      t => t.status === 'Approved' && t.transactionType === 'CREDIT' && !(t.reconciliationStatus === 'Reconciled' && t.matchedDepositId)
    );

    const reconciliationSuggestions: Array<{
      bankTransactionId: string;
      depositId: number;
      depositCustomId: string;
      depositorName: string;
      depositDate: string;
      depositAmount: number;
      depositReference: string | null;
      confidence: 'High' | 'Medium';
      matchReason: string;
    }> = [];

    for (const credit of unmatchedCredits) {
      const creditRef = normalizeRef(credit.reference);
      const creditDescNorm = (credit.description || '').toUpperCase();
      const creditAmt = Number(credit.creditAmount) || 0;
      const creditDate = credit.transactionDateStr;

      let bestMatch: {
        deposit: (typeof activeDeposits)[number];
        confidence: 'High' | 'Medium';
        reason: string;
        score: number;
      } | null = null;

      for (const dep of activeDeposits) {
        if (alreadyMatchedDepositIds.has(dep.id)) continue;
        const depAmt = Number(dep.amount) || 0;
        if (Math.abs(depAmt - creditAmt) > 0.01) continue; // Exact amount required

        const depDate = new Date(dep.date).toISOString().slice(0, 10);
        const depRef = normalizeRef(dep.reference);
        const dayDiff = daysBetween(creditDate, depDate);

        // Priority 1: Exact reference + exact amount
        if (creditRef.length >= 4 && depRef.length >= 4 && (creditRef === depRef || creditDescNorm.includes(depRef))) {
          bestMatch = {
            deposit: dep,
            confidence: 'High',
            reason: `Exact Reference (${dep.reference}) + Exact Amount (KES ${depAmt.toLocaleString()})`,
            score: 100,
          };
          break;
        }

        // Priority 2: Exact date (or within 2 days) + exact amount + name keyword present in description
        const nameParts = (dep.depositorName || '').toUpperCase().split(/\s+/).filter(p => p.length >= 3);
        const hasNameMatch = nameParts.some(p => creditDescNorm.includes(p));

        if (dayDiff <= 2 && hasNameMatch) {
          if (!bestMatch || bestMatch.score < 85) {
            bestMatch = {
              deposit: dep,
              confidence: 'High',
              reason: `Amount + Depositor Name + Date match (${dayDiff === 0 ? 'same day' : `${dayDiff}d apart`})`,
              score: 85,
            };
          }
        } else if (dayDiff <= 3) {
          if (!bestMatch || bestMatch.score < 60) {
            bestMatch = {
              deposit: dep,
              confidence: 'Medium',
              reason: `Exact Amount (KES ${depAmt.toLocaleString()}) + Date within ${dayDiff} day(s) — verify reference`,
              score: 60,
            };
          }
        }
      }

      if (bestMatch) {
        reconciliationSuggestions.push({
          bankTransactionId: credit.id,
          depositId: bestMatch.deposit.id,
          depositCustomId: bestMatch.deposit.customId,
          depositorName: bestMatch.deposit.depositorName,
          depositDate: new Date(bestMatch.deposit.date).toISOString().slice(0, 10),
          depositAmount: Number(bestMatch.deposit.amount) || 0,
          depositReference: bestMatch.deposit.reference,
          confidence: bestMatch.confidence,
          matchReason: bestMatch.reason,
        });
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        imports,
        transactions,
        reconciliationSuggestions,
        metrics: {
          totalBankDebits: Math.round(totalBankDebits * 100) / 100,
          totalBankCredits: Math.round(totalBankCredits * 100) / 100,
          dailyDebits: Math.round(dailyDebits * 100) / 100,
          monthlyDebits: Math.round(monthlyDebits * 100) / 100,
          yearlyDebits: Math.round(yearlyDebits * 100) / 100,
          debitCount,
          creditCount,
          reconciledCreditsCount,
          unmatchedCreditsCount,
          importCount: imports.length,
        },
        breakdowns: {
          daily: Array.from(dailyBreakdownMap.values()).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 31),
          monthly: Array.from(monthlyBreakdownMap.values()).sort((a, b) => b.monthKey.localeCompare(a.monthKey)),
          yearly: Array.from(yearlyBreakdownMap.values()).sort((a, b) => b.year - a.year),
        },
      },
    });
  } catch (error) {
    console.error('Error fetching bank statements:', error);
    return NextResponse.json({ success: false, error: (error as Error).message }, { status: 500 });
  }
}

// POST /api/deposits/bank-statements
export async function POST(request: Request) {
  try {
    const user = getSessionUser(request);
    if (!user || !isUserAdmin(user)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only authorised administrators can save or reconcile bank statement records.' },
        { status: 403 }
      );
    }

    await ensureDatabaseSchema();

    const body = await request.json();
    const { action } = body;
    const author = user.fullName || user.name || 'Administrator';
    const effectiveEmail = user.email || 'simon@dreamloom.co.ke';

    // -------------------------------------------------------------------------
    // ACTION 1: APPROVE AND SAVE IMPORTED STATEMENT TRANSACTIONS
    // IMPORTANT: Does NOT create expenses, loans, withdrawals, or deposit entries!
    // -------------------------------------------------------------------------
    if (action === 'approve_import') {
      const {
        fileName,
        fileType,
        fileHash,
        fileSize,
        fileUrl,
        bankAccount,
        statementPeriod,
        openingBalance,
        closingBalance,
        transactions,
        notes,
      } = body;

      if (!fileName || !fileHash || !Array.isArray(transactions)) {
        return NextResponse.json(
          { success: false, error: 'Invalid import payload: fileName, fileHash, and transactions array are required.' },
          { status: 400 }
        );
      }

      // Check duplicate file import
      const duplicateImport = await prisma.bankStatementImport.findUnique({
        where: { fileHash },
      });
      if (duplicateImport) {
        return NextResponse.json(
          {
            success: false,
            isDuplicateFile: true,
            error: `Duplicate Statement Blocked: '${duplicateImport.fileName}' was already imported on ${new Date(duplicateImport.createdAt).toLocaleString()} (Batch ${duplicateImport.id}).`,
          },
          { status: 409 }
        );
      }

      const approvedRows = transactions.filter((t: any) => t && t.approved !== false);
      const excludedCount = transactions.length - approvedRows.length;

      if (approvedRows.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Please approve at least one transaction before saving.' },
          { status: 400 }
        );
      }

      // Prepare rows and recompute deterministic dedupFingerprint after any admin edits
      const prepared: Array<{
        id: string;
        statementOrder: number;
        transactionDate: Date;
        transactionDateStr: string;
        valueDateStr: string | null;
        description: string;
        reference: string | null;
        transactionType: 'DEBIT' | 'CREDIT';
        debitAmount: number;
        creditAmount: number;
        balanceAfter: number | null;
        bankAccount: string | null;
        statementPeriod: string | null;
        notes: string | null;
        dedupFingerprint: string;
      }> = [];

      const inBatchFingerprints = new Set<string>();
      let skippedDuplicates = 0;

      const batchPrefix = `BSI-${Date.now().toString().slice(-6)}`;
      const idStamp = Date.now().toString().slice(-6);

      for (let idx = 0; idx < approvedRows.length; idx++) {
        const row = approvedRows[idx];
        const txType: 'DEBIT' | 'CREDIT' = String(row.transactionType || 'DEBIT').toUpperCase() === 'CREDIT' ? 'CREDIT' : 'DEBIT';
        const debitAmt = txType === 'DEBIT' ? Math.round((Number(row.debitAmount) || 0) * 100) / 100 : 0;
        const creditAmt = txType === 'CREDIT' ? Math.round((Number(row.creditAmount) || 0) * 100) / 100 : 0;
        const primaryAmt = txType === 'DEBIT' ? debitAmt : creditAmt;

        if (primaryAmt <= 0) continue;

        const dateStr = String(row.transactionDateStr || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
          return NextResponse.json(
            { success: false, error: `Invalid transaction date '${dateStr}'. Dates must be in YYYY-MM-DD format.` },
            { status: 400 }
          );
        }

        const valDateRaw = row.valueDateStr ? String(row.valueDateStr).trim() : '';
        const valueDateStr = /^\d{4}-\d{2}-\d{2}$/.test(valDateRaw) ? valDateRaw : null;

        const desc = String(row.description || '').trim() || 'Bank Statement Transaction';
        const ref = row.reference ? String(row.reference).trim() : null;
        const bal = row.balanceAfter !== null && row.balanceAfter !== undefined && row.balanceAfter !== ''
          ? Math.round(Number(row.balanceAfter) * 100) / 100
          : null;
        const origOrder = Number(row.statementOrder) > 0 ? Number(row.statementOrder) : idx + 1;
        const rowNotes = row.notes ? String(row.notes).trim() : null;

        const fp = computeTransactionFingerprint({
          transactionDateStr: dateStr,
          transactionType: txType,
          amount: primaryAmt,
          reference: ref,
          description: desc,
          bankAccount: row.bankAccount || bankAccount || null,
          balanceAfter: bal !== null && !isNaN(bal) ? bal : null,
        });

        if (inBatchFingerprints.has(fp)) {
          skippedDuplicates++;
          continue;
        }
        inBatchFingerprints.add(fp);

        prepared.push({
          id: '',
          statementOrder: origOrder,
          transactionDate: toUTCDate(dateStr),
          transactionDateStr: dateStr,
          valueDateStr,
          description: desc,
          reference: ref,
          transactionType: txType,
          debitAmount: debitAmt,
          creditAmount: creditAmt,
          balanceAfter: bal !== null && !isNaN(bal) ? bal : null,
          bankAccount: row.bankAccount || bankAccount || null,
          statementPeriod: row.statementPeriod || statementPeriod || null,
          notes: rowNotes,
          dedupFingerprint: fp,
        });
      }

      // Automatically sort chronologically (Oldest to Newest) by actual transactionDate,
      // preserving original same-day statement order via statementOrder
      prepared.sort((a, b) => {
        const diff = a.transactionDate.getTime() - b.transactionDate.getTime();
        if (diff !== 0) return diff;
        return a.statementOrder - b.statementOrder;
      });
      prepared.forEach((item, i) => {
        item.statementOrder = i + 1;
        item.id = `BST-${idStamp}-${String(i + 1).padStart(3, '0')}`;
      });

      // Filter out any rows already present in DB by dedupFingerprint OR semantic match (date + direction + amount + ref/balance)
      const uniqueDates = Array.from(new Set(prepared.map(p => p.transactionDateStr)));
      const existingInDb = await prisma.bankStatementTransaction.findMany({
        where: {
          OR: [
            { dedupFingerprint: { in: prepared.map(p => p.dedupFingerprint) } },
            { transactionDateStr: { in: uniqueDates } },
          ],
        },
        select: {
          dedupFingerprint: true,
          transactionDateStr: true,
          transactionType: true,
          debitAmount: true,
          creditAmount: true,
          reference: true,
          balanceAfter: true,
        },
      });
      const existingDbSet = new Set(existingInDb.map(e => e.dedupFingerprint));

      const isSemanticDuplicate = (p: (typeof prepared)[number]) => {
        const pAmt = p.transactionType === 'DEBIT' ? p.debitAmount : p.creditAmount;
        const pRef = normalizeRef(p.reference);
        return existingInDb.some(e => {
          if (e.transactionDateStr !== p.transactionDateStr) return false;
          if (e.transactionType !== p.transactionType) return false;
          const eAmt = e.transactionType === 'DEBIT' ? Number(e.debitAmount) : Number(e.creditAmount);
          if (Math.abs(eAmt - pAmt) > 0.01) return false;
          const eRef = normalizeRef(e.reference);
          if (pRef.length >= 4 && eRef.length >= 4 && pRef === eRef) return true;
          if (p.balanceAfter !== null && e.balanceAfter !== null && Math.abs(Number(e.balanceAfter) - p.balanceAfter) <= 0.01) return true;
          return false;
        });
      };

      const uniqueToInsert = prepared.filter(p => {
        if (existingDbSet.has(p.dedupFingerprint) || isSemanticDuplicate(p)) {
          skippedDuplicates++;
          return false;
        }
        return true;
      });

      if (uniqueToInsert.length === 0) {
        return NextResponse.json(
          {
            success: false,
            isDuplicateTransaction: true,
            error: 'All selected transactions already exist in the database. Duplicate transactions were blocked.',
          },
          { status: 409 }
        );
      }

      let debitCount = 0;
      let creditCount = 0;
      let totalDebitAmount = 0;
      let totalCreditAmount = 0;
      for (const item of uniqueToInsert) {
        if (item.transactionType === 'DEBIT') {
          debitCount++;
          totalDebitAmount += item.debitAmount;
        } else {
          creditCount++;
          totalCreditAmount += item.creditAmount;
        }
      }

      const parsedOpeningBal =
        openingBalance !== null && openingBalance !== undefined && openingBalance !== '' && !isNaN(Number(openingBalance))
          ? Math.round(Number(openingBalance) * 100) / 100
          : null;
      const parsedClosingBal =
        closingBalance !== null && closingBalance !== undefined && closingBalance !== '' && !isNaN(Number(closingBalance))
          ? Math.round(Number(closingBalance) * 100) / 100
          : uniqueToInsert[uniqueToInsert.length - 1]?.balanceAfter ?? null;

      const importId = batchPrefix;

      const savedImport = await prisma.$transaction(async (tx) => {
        const createdImport = await tx.bankStatementImport.create({
          data: {
            id: importId,
            fileName: String(fileName),
            fileType: String(fileType || 'CSV').toUpperCase(),
            fileHash: String(fileHash),
            fileSize: Number(fileSize) || 0,
            fileUrl: fileUrl || null,
            bankAccount: bankAccount || null,
            statementPeriod: statementPeriod || null,
            openingBalance: parsedOpeningBal,
            closingBalance: parsedClosingBal,
            totalRowsExtracted: transactions.length,
            approvedCount: uniqueToInsert.length,
            excludedCount: excludedCount + skippedDuplicates,
            debitCount,
            creditCount,
            totalDebitAmount: Math.round(totalDebitAmount * 100) / 100,
            totalCreditAmount: Math.round(totalCreditAmount * 100) / 100,
            status: 'Completed',
            importedBy: author,
            importedByEmail: effectiveEmail,
            notes: notes || null,
          },
        });

        await tx.bankStatementTransaction.createMany({
          data: uniqueToInsert.map(item => ({
            id: item.id,
            importId: createdImport.id,
            statementOrder: item.statementOrder,
            transactionDate: item.transactionDate,
            transactionDateStr: item.transactionDateStr,
            valueDateStr: item.valueDateStr,
            description: item.description,
            reference: item.reference,
            transactionType: item.transactionType,
            debitAmount: item.debitAmount,
            creditAmount: item.creditAmount,
            balanceAfter: item.balanceAfter,
            bankAccount: item.bankAccount,
            statementPeriod: item.statementPeriod,
            notes: item.notes,
            dedupFingerprint: item.dedupFingerprint,
            status: 'Approved',
            reconciliationStatus: 'Unreconciled',
            createdBy: author,
          })),
        });

        return createdImport;
      });

      await createAuditLog({
        model: 'BankStatementImport',
        action: 'Added',
        recordRef: savedImport.id,
        userEmail: effectiveEmail,
        userName: author,
        member: 'Company Bank Account',
        oldValues: {},
        newValues: {
          importId: savedImport.id,
          fileName: savedImport.fileName,
          fileType: savedImport.fileType,
          bankAccount: savedImport.bankAccount || '-',
          statementPeriod: savedImport.statementPeriod || '-',
          openingBalance: savedImport.openingBalance,
          closingBalance: savedImport.closingBalance,
          approvedCount: uniqueToInsert.length,
          debitCount,
          creditCount,
          totalDebitAmount: savedImport.totalDebitAmount,
          totalCreditAmount: savedImport.totalCreditAmount,
          skippedDuplicates,
        },
        remarks: `Imported bank statement '${savedImport.fileName}' (${debitCount} debits totaling KES ${savedImport.totalDebitAmount.toLocaleString()}, ${creditCount} credits totaling KES ${savedImport.totalCreditAmount.toLocaleString()}). Sorted chronologically Oldest to Newest.`,
      });

      return NextResponse.json(
        {
          success: true,
          message: `Successfully saved ${uniqueToInsert.length} approved statement transactions (${debitCount} debits, ${creditCount} credits) sorted chronologically${skippedDuplicates > 0 ? `. Skipped ${skippedDuplicates} duplicate row(s).` : '.'}`,
          data: {
            importRecord: savedImport,
            savedCount: uniqueToInsert.length,
            skippedDuplicates,
          },
        },
        { status: 201 }
      );
    }

    // -------------------------------------------------------------------------
    // ACTION 1B: CORRECT & RECONCILE AN EXISTING IMPORT BATCH FROM AUTHORITATIVE STATEMENT
    // Preserves batch ID, existing deposit reconciliation links, and logs complete audit trail.
    // -------------------------------------------------------------------------
    if (action === 'correct_import_batch') {
      const {
        importId,
        fileName,
        fileUrl,
        bankAccount,
        statementPeriod,
        openingBalance,
        closingBalance,
        notes,
        transactions,
      } = body;

      if (!importId || !Array.isArray(transactions) || transactions.length === 0) {
        return NextResponse.json(
          { success: false, error: 'importId and a non-empty verified transactions array are required.' },
          { status: 400 }
        );
      }

      const existingImport = await prisma.bankStatementImport.findUnique({
        where: { id: String(importId) },
        include: { transactions: true },
      });

      if (!existingImport) {
        return NextResponse.json(
          { success: false, error: `Bank statement import batch '${importId}' not found.` },
          { status: 404 }
        );
      }

      // Preserve any existing reconciled deposit links by (date + type + amount + ref)
      const preservedMatches = new Map<
        string,
        {
          matchedDepositId: number;
          matchedDepositRef: string | null;
          reconciledAt: Date | null;
          reconciledBy: string | null;
          reconciliationNotes: string | null;
        }
      >();
      for (const oldTx of existingImport.transactions) {
        if (oldTx.reconciliationStatus === 'Reconciled' && oldTx.matchedDepositId) {
          const matchKey = `${oldTx.transactionDateStr}|${oldTx.transactionType}|${Number(oldTx.creditAmount || oldTx.debitAmount).toFixed(2)}|${normalizeRef(oldTx.reference)}`;
          preservedMatches.set(matchKey, {
            matchedDepositId: oldTx.matchedDepositId,
            matchedDepositRef: oldTx.matchedDepositRef,
            reconciledAt: oldTx.reconciledAt,
            reconciledBy: oldTx.reconciledBy,
            reconciliationNotes: oldTx.reconciliationNotes,
          });
        }
      }

      const batchNumSuffix = String(importId).replace(/[^0-9]/g, '').slice(-6) || Date.now().toString().slice(-6);

      const prepared: Array<{
        id: string;
        statementOrder: number;
        transactionDate: Date;
        transactionDateStr: string;
        description: string;
        reference: string | null;
        transactionType: 'DEBIT' | 'CREDIT';
        debitAmount: number;
        creditAmount: number;
        balanceAfter: number | null;
        bankAccount: string | null;
        statementPeriod: string | null;
        dedupFingerprint: string;
        reconciliationStatus: string;
        matchedDepositId: number | null;
        matchedDepositRef: string | null;
        reconciledAt: Date | null;
        reconciledBy: string | null;
        reconciliationNotes: string | null;
      }> = [];

      const seenFps = new Set<string>();
      for (let idx = 0; idx < transactions.length; idx++) {
        const row = transactions[idx];
        const txType: 'DEBIT' | 'CREDIT' = String(row.transactionType || 'DEBIT').toUpperCase() === 'CREDIT' ? 'CREDIT' : 'DEBIT';
        const debitAmt = txType === 'DEBIT' ? Math.round((Number(row.debitAmount) || 0) * 100) / 100 : 0;
        const creditAmt = txType === 'CREDIT' ? Math.round((Number(row.creditAmount) || 0) * 100) / 100 : 0;
        const primaryAmt = txType === 'DEBIT' ? debitAmt : creditAmt;
        if (primaryAmt <= 0) continue;

        const dateStr = String(row.transactionDateStr || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
          return NextResponse.json(
            { success: false, error: `Invalid transaction date '${dateStr}' at row ${idx + 1}.` },
            { status: 400 }
          );
        }

        const desc = String(row.description || '').trim() || 'Bank Statement Transaction';
        const ref = row.reference ? String(row.reference).trim() : null;
        const bal =
          row.balanceAfter !== null && row.balanceAfter !== undefined && row.balanceAfter !== ''
            ? Math.round(Number(row.balanceAfter) * 100) / 100
            : null;
        const origOrder = Number(row.statementOrder) > 0 ? Number(row.statementOrder) : idx + 1;

        const fp = computeTransactionFingerprint({
          transactionDateStr: dateStr,
          transactionType: txType,
          amount: primaryAmt,
          reference: ref,
          description: desc,
          bankAccount: row.bankAccount || bankAccount || existingImport.bankAccount || null,
          balanceAfter: bal,
        });

        if (seenFps.has(fp)) continue;
        seenFps.add(fp);

        const matchKey = `${dateStr}|${txType}|${primaryAmt.toFixed(2)}|${normalizeRef(ref)}`;
        const preserved = preservedMatches.get(matchKey);

        prepared.push({
          id: '',
          statementOrder: origOrder,
          transactionDate: toUTCDate(dateStr),
          transactionDateStr: dateStr,
          description: desc,
          reference: ref,
          transactionType: txType,
          debitAmount: debitAmt,
          creditAmount: creditAmt,
          balanceAfter: bal,
          bankAccount: row.bankAccount || bankAccount || existingImport.bankAccount || null,
          statementPeriod: row.statementPeriod || statementPeriod || existingImport.statementPeriod || null,
          dedupFingerprint: fp,
          reconciliationStatus: preserved ? 'Reconciled' : 'Unreconciled',
          matchedDepositId: preserved ? preserved.matchedDepositId : null,
          matchedDepositRef: preserved ? preserved.matchedDepositRef : null,
          reconciledAt: preserved ? preserved.reconciledAt : null,
          reconciledBy: preserved ? preserved.reconciledBy : null,
          reconciliationNotes: preserved ? preserved.reconciliationNotes : null,
        });
      }

      // Enforce chronological Oldest-to-Newest ordering with original same-day statementOrder tie-breaker
      prepared.sort((a, b) => {
        const diff = a.transactionDate.getTime() - b.transactionDate.getTime();
        if (diff !== 0) return diff;
        return a.statementOrder - b.statementOrder;
      });
      prepared.forEach((item, i) => {
        item.statementOrder = i + 1;
        item.id = `BST-${batchNumSuffix}-${String(i + 1).padStart(3, '0')}`;
      });

      let debitCount = 0;
      let creditCount = 0;
      let totalDebitAmount = 0;
      let totalCreditAmount = 0;
      for (const item of prepared) {
        if (item.transactionType === 'DEBIT') {
          debitCount++;
          totalDebitAmount += item.debitAmount;
        } else {
          creditCount++;
          totalCreditAmount += item.creditAmount;
        }
      }
      totalDebitAmount = Math.round(totalDebitAmount * 100) / 100;
      totalCreditAmount = Math.round(totalCreditAmount * 100) / 100;

      const parsedOpeningBal =
        openingBalance !== null && openingBalance !== undefined && openingBalance !== '' && !isNaN(Number(openingBalance))
          ? Math.round(Number(openingBalance) * 100) / 100
          : existingImport.openingBalance;
      const parsedClosingBal =
        closingBalance !== null && closingBalance !== undefined && closingBalance !== '' && !isNaN(Number(closingBalance))
          ? Math.round(Number(closingBalance) * 100) / 100
          : prepared[prepared.length - 1]?.balanceAfter ?? existingImport.closingBalance;

      const updatedImport = await prisma.$transaction(async (tx) => {
        await tx.bankStatementTransaction.deleteMany({
          where: { importId: existingImport.id },
        });

        await tx.bankStatementTransaction.createMany({
          data: prepared.map(item => ({
            id: item.id,
            importId: existingImport.id,
            statementOrder: item.statementOrder,
            transactionDate: item.transactionDate,
            transactionDateStr: item.transactionDateStr,
            description: item.description,
            reference: item.reference,
            transactionType: item.transactionType,
            debitAmount: item.debitAmount,
            creditAmount: item.creditAmount,
            balanceAfter: item.balanceAfter,
            bankAccount: item.bankAccount,
            statementPeriod: item.statementPeriod,
            dedupFingerprint: item.dedupFingerprint,
            status: 'Approved',
            reconciliationStatus: item.reconciliationStatus,
            matchedDepositId: item.matchedDepositId,
            matchedDepositRef: item.matchedDepositRef,
            reconciledAt: item.reconciledAt,
            reconciledBy: item.reconciledBy,
            reconciliationNotes: item.reconciliationNotes,
            createdBy: author,
          })),
        });

        return tx.bankStatementImport.update({
          where: { id: existingImport.id },
          data: {
            fileName: fileName ? String(fileName) : existingImport.fileName,
            fileUrl: fileUrl !== undefined ? (fileUrl || null) : existingImport.fileUrl,
            bankAccount: bankAccount !== undefined ? (bankAccount || null) : existingImport.bankAccount,
            statementPeriod: statementPeriod !== undefined ? (statementPeriod || null) : existingImport.statementPeriod,
            openingBalance: parsedOpeningBal,
            closingBalance: parsedClosingBal,
            totalRowsExtracted: prepared.length,
            approvedCount: prepared.length,
            excludedCount: 0,
            debitCount,
            creditCount,
            totalDebitAmount,
            totalCreditAmount,
            status: 'Corrected & Reconciled',
            notes:
              notes ||
              `Line-by-line audited and reconciled against original bank statement by ${author} on ${getEATISODate()}.`,
          },
        });
      });

      await createAuditLog({
        model: 'BankStatementImport',
        action: 'Updated',
        recordRef: existingImport.id,
        userEmail: effectiveEmail,
        userName: author,
        member: 'Company Bank Account',
        oldValues: {
          approvedCount: existingImport.approvedCount,
          debitCount: existingImport.debitCount,
          creditCount: existingImport.creditCount,
          totalDebitAmount: existingImport.totalDebitAmount,
          totalCreditAmount: existingImport.totalCreditAmount,
          statementPeriod: existingImport.statementPeriod,
          fileUrl: existingImport.fileUrl,
        },
        newValues: {
          approvedCount: updatedImport.approvedCount,
          debitCount: updatedImport.debitCount,
          creditCount: updatedImport.creditCount,
          totalDebitAmount: updatedImport.totalDebitAmount,
          totalCreditAmount: updatedImport.totalCreditAmount,
          openingBalance: updatedImport.openingBalance,
          closingBalance: updatedImport.closingBalance,
          statementPeriod: updatedImport.statementPeriod,
          fileUrl: updatedImport.fileUrl,
          status: updatedImport.status,
        },
        remarks: `Reconciled & corrected Bank Statement batch ${existingImport.id} against original statement: ${existingImport.approvedCount} -> ${updatedImport.approvedCount} txns, Debits KES ${existingImport.totalDebitAmount.toLocaleString()} -> KES ${updatedImport.totalDebitAmount.toLocaleString()}, Credits KES ${updatedImport.totalCreditAmount.toLocaleString()}, Closing Balance KES ${(updatedImport.closingBalance ?? 0).toLocaleString()}.`,
      });

      return NextResponse.json({
        success: true,
        message: `Batch ${existingImport.id} reconciled and corrected with ${prepared.length} verified transactions (${debitCount} debits = KES ${totalDebitAmount.toLocaleString()}, ${creditCount} credits = KES ${totalCreditAmount.toLocaleString()}).`,
        data: {
          importRecord: updatedImport,
          previousCount: existingImport.approvedCount,
          correctedCount: prepared.length,
          debitCount,
          creditCount,
          totalDebitAmount,
          totalCreditAmount,
          openingBalance: parsedOpeningBal,
          closingBalance: parsedClosingBal,
        },
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 2: RECONCILE BANK STATEMENT CREDIT WITH MEMBER DEPOSIT (NO DOUBLE COUNT!)
    // -------------------------------------------------------------------------
    if (action === 'reconcile_credit') {
      const { bankTransactionId, depositId, reconciliationNotes } = body;
      if (!bankTransactionId || !depositId) {
        return NextResponse.json(
          { success: false, error: 'Both bankTransactionId and depositId are required to reconcile.' },
          { status: 400 }
        );
      }

      const [bankTx, deposit] = await Promise.all([
        prisma.bankStatementTransaction.findUnique({ where: { id: String(bankTransactionId) } }),
        prisma.deposit.findUnique({ where: { id: Number(depositId) } }),
      ]);

      if (!bankTx) {
        return NextResponse.json({ success: false, error: 'Bank statement transaction not found.' }, { status: 404 });
      }
      if (bankTx.transactionType !== 'CREDIT') {
        return NextResponse.json(
          { success: false, error: 'Only CREDIT bank statement transactions can be reconciled with member deposits. Debits are money leaving the account.' },
          { status: 400 }
        );
      }
      if (!deposit || deposit.isReversed) {
        return NextResponse.json({ success: false, error: 'Active deposit record not found.' }, { status: 404 });
      }

      // Prevent matching the same deposit to two different bank credits
      const existingMatch = await prisma.bankStatementTransaction.findFirst({
        where: {
          matchedDepositId: deposit.id,
          id: { not: bankTx.id },
          reconciliationStatus: 'Reconciled',
        },
      });
      if (existingMatch) {
        return NextResponse.json(
          {
            success: false,
            error: `Deposit ${deposit.customId} is already matched to bank credit ${existingMatch.id}. Unmatch it first to prevent double-matching.`,
          },
          { status: 409 }
        );
      }

      const notesText =
        reconciliationNotes?.trim() ||
        `Matched with Bank Statement Credit ${bankTx.id} (${bankTx.reference || bankTx.transactionDateStr}, KES ${bankTx.creditAmount.toLocaleString()}) — verified without double-counting.`;

      const [updatedBankTx, updatedDeposit] = await prisma.$transaction([
        prisma.bankStatementTransaction.update({
          where: { id: bankTx.id },
          data: {
            reconciliationStatus: 'Reconciled',
            matchedDepositId: deposit.id,
            matchedDepositRef: deposit.customId,
            reconciledAt: new Date(),
            reconciledBy: author,
            reconciliationNotes: notesText,
          },
        }),
        prisma.deposit.update({
          where: { id: deposit.id },
          data: {
            reconciliationStatus: 'Reconciled',
            reconciledAt: new Date(),
            reconciledBy: author,
            reconciliationNotes: notesText,
          },
        }),
      ]);

      await createAuditLog({
        model: 'BankStatementReconciliation',
        action: 'Updated',
        recordId: deposit.id,
        recordRef: `${bankTx.id} <-> ${deposit.customId}`,
        userEmail: effectiveEmail,
        userName: author,
        member: deposit.depositorName,
        oldValues: {
          bankTxStatus: bankTx.reconciliationStatus,
          depositStatus: deposit.reconciliationStatus,
        },
        newValues: {
          bankTxId: bankTx.id,
          bankTxStatus: 'Reconciled',
          depositCustomId: deposit.customId,
          depositStatus: 'Reconciled',
          amount: deposit.amount,
        },
        remarks: `Reconciled Bank Credit ${bankTx.id} (KES ${bankTx.creditAmount.toLocaleString()}) with Deposit ${deposit.customId} (${deposit.depositorName}).`,
      });

      return NextResponse.json({
        success: true,
        message: `Bank credit ${bankTx.id} successfully reconciled with ${deposit.customId} (${deposit.depositorName}).`,
        data: { bankTransaction: updatedBankTx, deposit: updatedDeposit },
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 3: UNRECONCILE / UNLINK BANK CREDIT & DEPOSIT
    // -------------------------------------------------------------------------
    if (action === 'unreconcile_credit') {
      const { bankTransactionId, reason } = body;
      const bankTx = await prisma.bankStatementTransaction.findUnique({ where: { id: String(bankTransactionId) } });
      if (!bankTx) {
        return NextResponse.json({ success: false, error: 'Bank statement transaction not found.' }, { status: 404 });
      }

      const prevDepositId = bankTx.matchedDepositId;
      const prevDepositRef = bankTx.matchedDepositRef;

      await prisma.$transaction(async (tx) => {
        await tx.bankStatementTransaction.update({
          where: { id: bankTx.id },
          data: {
            reconciliationStatus: 'Unreconciled',
            matchedDepositId: null,
            matchedDepositRef: null,
            reconciledAt: null,
            reconciledBy: null,
            reconciliationNotes: reason || 'Unlinked by administrator',
          },
        });

        if (prevDepositId) {
          await tx.deposit.update({
            where: { id: prevDepositId },
            data: {
              reconciliationStatus: 'Unreconciled',
              reconciledAt: null,
              reconciledBy: null,
              reconciliationNotes: reason || 'Bank statement match unlinked by administrator',
            },
          });
        }
      });

      await createAuditLog({
        model: 'BankStatementReconciliation',
        action: 'Updated',
        recordId: prevDepositId,
        recordRef: bankTx.id,
        userEmail: effectiveEmail,
        userName: author,
        member: 'Company Bank Account',
        oldValues: { matchedDepositRef: prevDepositRef, reconciliationStatus: 'Reconciled' },
        newValues: { matchedDepositRef: null, reconciliationStatus: 'Unreconciled' },
        reason: reason || 'Administrator unlinked reconciliation match',
        remarks: `Unlinked Bank Credit ${bankTx.id} from Deposit ${prevDepositRef || '-'}.`,
      });

      return NextResponse.json({ success: true, message: 'Reconciliation match unlinked.' });
    }

    // -------------------------------------------------------------------------
    // ACTION 4: MARK FOR MANUAL REVIEW
    // -------------------------------------------------------------------------
    if (action === 'mark_manual_review') {
      const { bankTransactionId, reconciliationNotes } = body;
      const bankTx = await prisma.bankStatementTransaction.findUnique({ where: { id: String(bankTransactionId) } });
      if (!bankTx) {
        return NextResponse.json({ success: false, error: 'Bank statement transaction not found.' }, { status: 404 });
      }

      const updated = await prisma.bankStatementTransaction.update({
        where: { id: bankTx.id },
        data: {
          reconciliationStatus: 'Manual Review',
          reconciliationNotes: reconciliationNotes?.trim() || 'Flagged for manual review',
          reconciledBy: author,
          reconciledAt: new Date(),
        },
      });

      await createAuditLog({
        model: 'BankStatementTransaction',
        action: 'Updated',
        recordRef: bankTx.id,
        userEmail: effectiveEmail,
        userName: author,
        member: 'Company Bank Account',
        oldValues: { reconciliationStatus: bankTx.reconciliationStatus },
        newValues: { reconciliationStatus: 'Manual Review', reconciliationNotes: updated.reconciliationNotes },
        remarks: `Flagged Bank Transaction ${bankTx.id} for manual review.`,
      });

      return NextResponse.json({ success: true, data: updated, message: 'Marked for manual review.' });
    }

    return NextResponse.json({ success: false, error: `Unsupported action: ${action}` }, { status: 400 });
  } catch (error) {
    console.error('Error in POST /api/deposits/bank-statements:', error);
    return NextResponse.json({ success: false, error: (error as Error).message }, { status: 500 });
  }
}

// PUT /api/deposits/bank-statements — Edit a saved bank statement transaction
export async function PUT(request: Request) {
  try {
    const user = getSessionUser(request);
    if (!user || !isUserAdmin(user)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only authorised administrators can edit bank statement transactions.' },
        { status: 403 }
      );
    }

    await ensureDatabaseSchema();

    const body = await request.json();
    const {
      id,
      transactionDateStr,
      valueDateStr,
      description,
      reference,
      transactionType,
      debitAmount,
      creditAmount,
      balanceAfter,
      bankAccount,
      statementPeriod,
      notes,
    } = body;

    if (!id) {
      return NextResponse.json({ success: false, error: 'Transaction ID is required.' }, { status: 400 });
    }

    const existing = await prisma.bankStatementTransaction.findUnique({ where: { id: String(id) } });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Bank statement transaction not found.' }, { status: 404 });
    }

    const nextDateStr = (transactionDateStr || existing.transactionDateStr).trim();
    const nextValueDateStr =
      valueDateStr !== undefined
        ? (valueDateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(valueDateStr).trim()) ? String(valueDateStr).trim() : null)
        : existing.valueDateStr;
    const nextType: 'DEBIT' | 'CREDIT' =
      String(transactionType || existing.transactionType).toUpperCase() === 'CREDIT' ? 'CREDIT' : 'DEBIT';
    const nextDebit = nextType === 'DEBIT' ? Math.round((Number(debitAmount ?? existing.debitAmount) || 0) * 100) / 100 : 0;
    const nextCredit = nextType === 'CREDIT' ? Math.round((Number(creditAmount ?? existing.creditAmount) || 0) * 100) / 100 : 0;
    const nextAmt = nextType === 'DEBIT' ? nextDebit : nextCredit;

    if (nextAmt <= 0) {
      return NextResponse.json({ success: false, error: 'Amount must be greater than zero.' }, { status: 400 });
    }

    const nextDesc = (description !== undefined ? String(description).trim() : existing.description) || existing.description;
    const nextRef = reference !== undefined ? (String(reference).trim() || null) : existing.reference;
    const nextBal =
      balanceAfter !== undefined
        ? balanceAfter === null || balanceAfter === ''
          ? null
          : Math.round(Number(balanceAfter) * 100) / 100
        : existing.balanceAfter;

    const nextFp = computeTransactionFingerprint({
      transactionDateStr: nextDateStr,
      transactionType: nextType,
      amount: nextAmt,
      reference: nextRef,
      description: nextDesc,
      bankAccount: bankAccount !== undefined ? bankAccount : existing.bankAccount,
      balanceAfter: nextBal,
    });

    // Ensure edited row doesn't collide with another existing transaction
    if (nextFp !== existing.dedupFingerprint) {
      const collision = await prisma.bankStatementTransaction.findUnique({ where: { dedupFingerprint: nextFp } });
      if (collision && collision.id !== existing.id) {
        return NextResponse.json(
          { success: false, error: `Duplicate Transaction Detected: Matches existing transaction ${collision.id}.` },
          { status: 409 }
        );
      }
    }

    const author = user.fullName || user.name || 'Administrator';
    const updated = await prisma.bankStatementTransaction.update({
      where: { id: existing.id },
      data: {
        transactionDate: toUTCDate(nextDateStr),
        transactionDateStr: nextDateStr,
        valueDateStr: nextValueDateStr,
        description: nextDesc,
        reference: nextRef,
        transactionType: nextType,
        debitAmount: nextDebit,
        creditAmount: nextCredit,
        balanceAfter: nextBal,
        bankAccount: bankAccount !== undefined ? (bankAccount ? String(bankAccount).trim() : null) : existing.bankAccount,
        statementPeriod: statementPeriod !== undefined ? (statementPeriod ? String(statementPeriod).trim() : null) : existing.statementPeriod,
        notes: notes !== undefined ? (notes ? String(notes).trim() : null) : existing.notes,
        dedupFingerprint: nextFp,
      },
    });

    await recalculateImportSummary(existing.importId);

    await createAuditLog({
      model: 'BankStatementTransaction',
      action: 'Updated',
      recordRef: existing.id,
      userEmail: user.email,
      userName: author,
      member: 'Company Bank Account',
      oldValues: {
        date: existing.transactionDateStr,
        valueDate: existing.valueDateStr,
        description: existing.description,
        reference: existing.reference,
        type: existing.transactionType,
        debitAmount: existing.debitAmount,
        creditAmount: existing.creditAmount,
        balanceAfter: existing.balanceAfter,
      },
      newValues: {
        date: updated.transactionDateStr,
        valueDate: updated.valueDateStr,
        description: updated.description,
        reference: updated.reference,
        type: updated.transactionType,
        debitAmount: updated.debitAmount,
        creditAmount: updated.creditAmount,
        balanceAfter: updated.balanceAfter,
      },
      remarks: `Edited Bank Statement Transaction ${existing.id}.`,
    });

    return NextResponse.json({ success: true, data: updated, message: 'Transaction updated successfully.' });
  } catch (error) {
    console.error('Error in PUT /api/deposits/bank-statements:', error);
    return NextResponse.json({ success: false, error: (error as Error).message }, { status: 500 });
  }
}

// DELETE /api/deposits/bank-statements?id=... or ?importId=...
export async function DELETE(request: Request) {
  try {
    const user = getSessionUser(request);
    if (!user || !isUserAdmin(user)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only authorised administrators can delete bank statement records.' },
        { status: 403 }
      );
    }

    await ensureDatabaseSchema();

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const importId = searchParams.get('importId');
    const reason = searchParams.get('reason') || 'Administrative removal of bank statement record';
    const author = user.fullName || user.name || 'Administrator';

    if (importId) {
      const existingImport = await prisma.bankStatementImport.findUnique({
        where: { id: importId },
        include: { transactions: true },
      });
      if (!existingImport) {
        return NextResponse.json({ success: false, error: 'Statement import batch not found.' }, { status: 404 });
      }

      // Unlink any deposits matched to credits in this batch before deleting
      const matchedDepositIds = existingImport.transactions
        .filter(t => t.matchedDepositId)
        .map(t => t.matchedDepositId as number);

      await prisma.$transaction(async (tx) => {
        if (matchedDepositIds.length > 0) {
          await tx.deposit.updateMany({
            where: { id: { in: matchedDepositIds } },
            data: {
              reconciliationStatus: 'Unreconciled',
              reconciledAt: null,
              reconciledBy: null,
              reconciliationNotes: `Bank statement batch ${importId} removed`,
            },
          });
        }
        await tx.bankStatementImport.delete({ where: { id: importId } });
      });

      await createAuditLog({
        model: 'BankStatementImport',
        action: 'Deleted',
        recordRef: importId,
        userEmail: user.email,
        userName: author,
        member: 'Company Bank Account',
        oldValues: {
          importId: existingImport.id,
          fileName: existingImport.fileName,
          transactionCount: existingImport.transactions.length,
          totalDebitAmount: existingImport.totalDebitAmount,
        },
        newValues: {},
        reason,
        remarks: `Deleted Bank Statement Import batch ${importId} (${existingImport.fileName}, ${existingImport.transactions.length} transactions).`,
      });

      return NextResponse.json({ success: true, message: `Import batch ${importId} deleted successfully.` });
    }

    if (!id) {
      return NextResponse.json({ success: false, error: 'Either id or importId query parameter is required.' }, { status: 400 });
    }

    const existing = await prisma.bankStatementTransaction.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Bank statement transaction not found.' }, { status: 404 });
    }

    await prisma.$transaction(async (tx) => {
      if (existing.matchedDepositId) {
        await tx.deposit.update({
          where: { id: existing.matchedDepositId },
          data: {
            reconciliationStatus: 'Unreconciled',
            reconciledAt: null,
            reconciledBy: null,
            reconciliationNotes: `Linked bank credit ${existing.id} deleted`,
          },
        });
      }
      await tx.bankStatementTransaction.delete({ where: { id } });
    });

    await recalculateImportSummary(existing.importId);

    await createAuditLog({
      model: 'BankStatementTransaction',
      action: 'Deleted',
      recordRef: existing.id,
      userEmail: user.email,
      userName: author,
      member: 'Company Bank Account',
      oldValues: {
        id: existing.id,
        date: existing.transactionDateStr,
        description: existing.description,
        reference: existing.reference,
        type: existing.transactionType,
        debitAmount: existing.debitAmount,
        creditAmount: existing.creditAmount,
      },
      newValues: {},
      reason,
      remarks: `Deleted Bank Statement Transaction ${existing.id} (${existing.description}).`,
    });

    return NextResponse.json({ success: true, message: 'Bank statement transaction deleted.' });
  } catch (error) {
    console.error('Error in DELETE /api/deposits/bank-statements:', error);
    return NextResponse.json({ success: false, error: (error as Error).message }, { status: 500 });
  }
}
