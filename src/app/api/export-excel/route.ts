import { NextRequest, NextResponse } from 'next/server';
import { prisma, ensureDatabaseSchema } from '@/lib/prisma';
import { SESSION_COOKIE_NAME, verifySessionToken, isUserAdmin, SessionPayload } from '@/lib/session';
import { generateDreamloomProjectExcel } from '@/lib/excelGenerator';
import { calculateLoanProfile } from '@/lib/loanCalculator';
import { createAuditLog } from '@/lib/audit';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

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

/**
 * Generates an authoritative EAT (Africa/Nairobi) timestamped filename:
 * DREAMLOOM_COMPLETE_BACKUP_YYYY-MM-DD_HH-MM.xlsx
 */
function buildBackupFileName(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (t: string) => parts.find(p => p.type === t)?.value || '00';
  return `DREAMLOOM_COMPLETE_BACKUP_${get('year')}-${get('month')}-${get('day')}_${get('hour')}-${get('minute')}.xlsx`;
}

function getSafeDatabaseEnvironmentLabel(): string {
  const isVercelProd = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
  return isVercelProd ? 'Production PostgreSQL (Live)' : 'Development PostgreSQL (Live)';
}

export async function GET(request: NextRequest) {
  try {
    const user = getSessionUser(request);
    if (!user || !isUserAdmin(user)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only authorised administrators can access or download the Complete Project Master Excel Backup.',
        },
        { status: 403 }
      );
    }

    await ensureDatabaseSchema();

    // -------------------------------------------------------------------------
    // METADATA MODE (?meta=1): Return persistent Last Exported timestamp & info
    // -------------------------------------------------------------------------
    const { searchParams } = new URL(request.url);
    if (searchParams.get('meta') === '1') {
      const latestLog = await prisma.editLog.findFirst({
        where: { model: 'MasterExcelBackup' },
        orderBy: { createdAt: 'desc' },
        include: { user: { select: { fullName: true, username: true } } },
      });

      if (!latestLog) {
        return NextResponse.json(
          {
            success: true,
            data: {
              lastExportedAt: null,
              lastExportedBy: null,
              lastFileName: null,
              lastTotalRecords: null,
              lastWorksheetCount: 24,
            },
          },
          { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
        );
      }

      let parsedMeta: any = {};
      try {
        const parsed = JSON.parse(latestLog.changes || '{}');
        parsedMeta = parsed.newValues || parsed;
      } catch {
        parsedMeta = {};
      }

      return NextResponse.json(
        {
          success: true,
          data: {
            lastExportedAt: parsedMeta.exportedAt || latestLog.createdAt.toISOString(),
            lastExportedBy:
              parsedMeta.exportedBy ||
              latestLog.user?.fullName ||
              'Simon Memia Wanjiru',
            lastFileName: parsedMeta.fileName || null,
            lastTotalRecords: parsedMeta.totalRecords ?? null,
            lastWorksheetCount: parsedMeta.worksheetCount ?? 24,
          },
        },
        { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
      );
    }

    // -------------------------------------------------------------------------
    // LIVE FULL SNAPSHOT EXPORT (Single Consistent PostgreSQL Read Transaction)
    // Zero hardcoded sample fallbacks • Zero record truncation • Fail loudly on error
    // -------------------------------------------------------------------------
    const exportTimestamp = new Date();
    const backupFileName = buildBackupFileName(exportTimestamp);
    const exporterName = user.fullName || user.name || 'Simon Memia Wanjiru';
    const exporterEmail = user.email || 'simon@dreamloom.co.ke';

    const [
      members,
      contributions,
      contributionPayments,
      rawLoans,
      loanRepayments,
      penalties,
      deposits,
      bankStatementImports,
      bankStatementTransactions,
      emergencyFundSettings,
      emergencyFundAllocations,
      emergencyLoanApplications,
      emergencyLoans,
      emergencyLoanRepayments,
      emergencyFundTransactions,
      expenses,
      investments,
      projects,
      suppliers,
      inventory,
      assets,
      documents,
      loginLogs,
      editLogs,
    ] = await prisma.$transaction([
      prisma.member.findMany({ orderBy: { id: 'asc' } }),
      prisma.contribution.findMany({
        include: { member: { select: { id: true, fullName: true, nationalId: true } } },
        orderBy: [{ year: 'desc' }, { id: 'desc' }],
      }),
      prisma.contributionPayment.findMany({
        include: {
          member: { select: { id: true, fullName: true, nationalId: true } },
          contribution: { select: { id: true, customId: true, monthYear: true } },
        },
        orderBy: { id: 'desc' },
      }),
      prisma.loan.findMany({
        include: {
          member: { select: { id: true, fullName: true, nationalId: true } },
          repayments: { orderBy: [{ paymentDate: 'asc' }, { id: 'asc' }] },
        },
        orderBy: { issueDate: 'desc' },
      }),
      prisma.loanRepayment.findMany({
        include: {
          member: { select: { id: true, fullName: true, nationalId: true } },
          loan: { select: { id: true } },
        },
        orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }],
      }),
      prisma.penalty.findMany({
        include: { member: { select: { id: true, fullName: true, nationalId: true } } },
        orderBy: { id: 'desc' },
      }),
      prisma.deposit.findMany({
        include: { member: { select: { id: true, fullName: true, nationalId: true } } },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
      }),
      prisma.bankStatementImport.findMany({
        orderBy: { createdAt: 'desc' },
      }),
      prisma.bankStatementTransaction.findMany({
        orderBy: [{ transactionDate: 'asc' }, { statementOrder: 'asc' }, { id: 'asc' }],
      }),
      prisma.emergencyFundSettings.findFirst({ orderBy: { id: 'desc' } }),
      prisma.emergencyFundAllocation.findMany({
        include: { member: { select: { id: true, fullName: true, nationalId: true } } },
        orderBy: [{ year: 'desc' }, { month: 'desc' }, { id: 'asc' }],
      }),
      prisma.emergencyLoanApplication.findMany({
        include: { member: { select: { id: true, fullName: true, nationalId: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.emergencyLoan.findMany({
        include: { member: { select: { id: true, fullName: true, nationalId: true } } },
        orderBy: { disbursementDate: 'desc' },
      }),
      prisma.emergencyLoanRepayment.findMany({
        include: { member: { select: { id: true, fullName: true, nationalId: true } } },
        orderBy: { repaymentDate: 'desc' },
      }),
      prisma.emergencyFundTransaction.findMany({
        orderBy: { transactionDate: 'desc' },
      }),
      prisma.expense.findMany({
        orderBy: [{ expenseDate: 'desc' }, { id: 'desc' }],
      }),
      prisma.investment.findMany({
        orderBy: { createdAt: 'desc' },
      }),
      prisma.project.findMany({
        orderBy: { createdAt: 'desc' },
      }),
      prisma.supplier.findMany({
        orderBy: { createdAt: 'desc' },
      }),
      prisma.inventory.findMany({
        orderBy: { sku: 'asc' },
      }),
      prisma.asset.findMany({
        orderBy: { id: 'asc' },
      }),
      prisma.document.findMany({
        orderBy: { id: 'asc' },
      }),
      prisma.loginLog.findMany({
        select: {
          id: true,
          email: true,
          fullName: true,
          action: true,
          sessionRef: true,
          success: true,
          ipAddress: true,
          createdAt: true,
          user: { select: { fullName: true, username: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.editLog.findMany({
        select: {
          id: true,
          model: true,
          action: true,
          recordId: true,
          changes: true,
          createdAt: true,
          user: { select: { fullName: true, username: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    // Enrich live DB loans identically to /api/loans so balances match Loan Portfolio 100%
    const enrichedLoans = rawLoans.map(loan => {
      const memberName = loan.member?.fullName || 'Member';
      const profile = calculateLoanProfile({
        ...loan,
        memberName,
        repayments: loan.repayments || [],
      });
      return {
        ...loan,
        memberName,
        borrower: memberName,
        issueDate: profile.issueDate,
        originalPrincipal: profile.originalPrincipal,
        monthlyInterestRate: profile.monthlyInterestRate,
        interestMethod: profile.interestMethod,
        compoundingFrequency: profile.compoundingFrequency,
        loanDuration: profile.loanDuration,
        completedPeriods: profile.completedPeriods,
        totalInterestAccrued: profile.totalInterestAccrued,
        totalLoanAmount: profile.totalLoanAmount,
        principalPaid: profile.principalRepaid,
        interestPaid: profile.interestPaid,
        totalAmountPaid: profile.totalAmountPaid,
        remainingPrincipal: profile.remainingPrincipal,
        unpaidInterest: profile.unpaidInterest,
        totalOutstandingBalance: profile.totalOutstandingBalance,
        status: profile.status,
        repaymentTerms: profile.repaymentTerms,
        settlementDate: profile.settlementDate,
      };
    });

    const { workbook, summary } = await generateDreamloomProjectExcel({
      members,
      contributions,
      contributionPayments,
      loans: enrichedLoans,
      loanRepayments,
      penalties,
      deposits,
      bankStatementImports,
      bankStatementTransactions,
      emergencyFundSettings,
      emergencyFundAllocations,
      emergencyLoanApplications,
      emergencyLoans,
      emergencyLoanRepayments,
      emergencyFundTransactions,
      expenses,
      investments,
      projects,
      suppliers,
      inventory,
      assets,
      documents,
      loginLogs,
      editLogs,
      generatedAt: exportTimestamp.toISOString(),
      exportedByName: exporterName,
      exportedByEmail: exporterEmail,
      backupFileName,
      databaseEnvironment: getSafeDatabaseEnvironmentLabel(),
    });

    const buffer = await workbook.xlsx.writeBuffer();
    if (!buffer || buffer.byteLength < 1000) {
      throw new Error('Generated Excel workbook buffer is unexpectedly empty or corrupted.');
    }

    // Persist authoritative Last Exported record in EditLog (Audit Trail)
    await createAuditLog({
      model: 'MasterExcelBackup',
      action: 'Exported',
      recordRef: backupFileName,
      userEmail: exporterEmail,
      userName: exporterName,
      member: 'Complete BMS Snapshot',
      oldValues: {},
      newValues: {
        exportedAt: exportTimestamp.toISOString(),
        exportedBy: exporterName,
        fileName: backupFileName,
        worksheetCount: summary.worksheetCount,
        totalRecords: summary.totalRecords,
      },
      remarks: `Downloaded Complete Project Master Excel Backup '${backupFileName}' (${summary.worksheetCount} worksheets, ${summary.totalRecords} live records).`,
    });

    return new Response(Buffer.from(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${backupFileName}"`,
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
        'X-Export-Timestamp': exportTimestamp.toISOString(),
        'X-Export-Filename': backupFileName,
        'X-Export-By': exporterName,
        'X-Export-Total-Records': String(summary.totalRecords),
        'X-Export-Worksheet-Count': String(summary.worksheetCount),
        'Access-Control-Expose-Headers':
          'Content-Disposition, X-Export-Timestamp, X-Export-Filename, X-Export-By, X-Export-Total-Records, X-Export-Worksheet-Count',
      },
    });
  } catch (error: any) {
    console.error('Error generating complete project Excel export:', error);
    return NextResponse.json(
      {
        success: false,
        error: `Failed to generate Complete Project Master Excel Backup: ${error?.message || 'Unexpected server error'}. No incomplete file was downloaded.`,
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
