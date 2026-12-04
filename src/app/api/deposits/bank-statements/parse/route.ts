import { NextResponse } from 'next/server';
import { prisma, ensureDatabaseSchema } from '@/lib/prisma';
import { parseBankStatementFile } from '@/lib/bankStatementParser';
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

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_EXTENSIONS = new Set(['pdf', 'xlsx', 'xls', 'csv']);

/**
 * POST /api/deposits/bank-statements/parse
 * Parses an uploaded bank statement (PDF, Excel, CSV) for administrator review BEFORE saving.
 * Does NOT insert transactions into the database and NEVER creates expenses, loans, or deposits.
 */
export async function POST(request: Request) {
  try {
    const user = getSessionUser(request);
    if (!user || !isUserAdmin(user)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only authorised administrators can upload bank statements.' },
        { status: 403 }
      );
    }

    await ensureDatabaseSchema();

    const formData = await request.formData();
    const file = formData.get('file');
    const overrideAccount = (formData.get('bankAccount') as string | null) || null;
    const overridePeriod = (formData.get('statementPeriod') as string | null) || null;

    if (!file || typeof file === 'string') {
      return NextResponse.json(
        { success: false, error: 'Please select a bank statement file (PDF, Excel .xlsx/.xls, or CSV).' },
        { status: 400 }
      );
    }

    const fileObj = file as File;
    const fileName = fileObj.name || 'bank_statement';
    const ext = (fileName.split('.').pop() || '').toLowerCase();

    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return NextResponse.json(
        { success: false, error: `Unsupported file format '.${ext}'. Accepted formats: PDF, Excel (.xlsx, .xls), and CSV.` },
        { status: 400 }
      );
    }

    if (fileObj.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { success: false, error: 'File exceeds the maximum allowed size of 10 MB.' },
        { status: 400 }
      );
    }

    const arrayBuffer = await fileObj.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // 1. Parse file contents
    const parsed = await parseBankStatementFile({
      buffer,
      fileName,
      bankAccount: overrideAccount,
      statementPeriod: overridePeriod,
    });

    // 2. Check for duplicate statement file import by SHA-256 hash
    const existingImport = await prisma.bankStatementImport.findUnique({
      where: { fileHash: parsed.fileHash },
      select: {
        id: true,
        fileName: true,
        importedBy: true,
        createdAt: true,
        approvedCount: true,
      },
    });

    // 3. Check each extracted transaction against already-saved transactions by dedupFingerprint OR semantic match
    const fingerprints = Array.from(new Set(parsed.transactions.map(t => t.dedupFingerprint)));
    const txnDates = Array.from(new Set(parsed.transactions.map(t => t.transactionDateStr)));
    const existingTxns = fingerprints.length > 0
      ? await prisma.bankStatementTransaction.findMany({
          where: {
            OR: [
              { dedupFingerprint: { in: fingerprints } },
              { transactionDateStr: { in: txnDates } },
            ],
          },
          select: {
            id: true,
            dedupFingerprint: true,
            transactionDateStr: true,
            transactionType: true,
            reference: true,
            debitAmount: true,
            creditAmount: true,
            balanceAfter: true,
          },
        })
      : [];

    const existingFpMap = new Map(existingTxns.map(t => [t.dedupFingerprint, t]));
    const normRef = (r?: string | null) => (r || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    let dbDuplicateCount = 0;

    const enrichedTransactions = parsed.transactions.map(tx => {
      let existingMatch = existingFpMap.get(tx.dedupFingerprint);
      if (!existingMatch) {
        const txAmt = tx.transactionType === 'DEBIT' ? tx.debitAmount : tx.creditAmount;
        const txRef = normRef(tx.reference);
        existingMatch = existingTxns.find(e => {
          if (e.transactionDateStr !== tx.transactionDateStr) return false;
          if (e.transactionType !== tx.transactionType) return false;
          const eAmt = e.transactionType === 'DEBIT' ? Number(e.debitAmount) : Number(e.creditAmount);
          if (Math.abs(eAmt - txAmt) > 0.01) return false;
          const eRef = normRef(e.reference);
          if (txRef.length >= 4 && eRef.length >= 4 && txRef === eRef) return true;
          if (tx.balanceAfter !== null && e.balanceAfter !== null && Math.abs(Number(e.balanceAfter) - tx.balanceAfter) <= 0.01) return true;
          return false;
        });
      }
      if (existingMatch) {
        dbDuplicateCount++;
        return {
          ...tx,
          isDuplicateInDb: true,
          approved: false, // Pre-exclude DB duplicates to prevent duplicate transactions
          duplicateReason: `Already imported in database (ID: ${existingMatch.id})`,
        };
      }
      return {
        ...tx,
        isDuplicateInDb: false,
      };
    });

    // 4. Preserve original uploaded file in Vercel Blob storage when configured (zero local FS writes)
    let preservedFileUrl: string | null = null;
    if (process.env.BLOB_READ_WRITE_TOKEN && !existingImport) {
      try {
        const { put } = await import('@vercel/blob');
        const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
        const blobPath = `bank-statements/${Date.now()}_${safeName}`;
        const blob = await put(blobPath, buffer, {
          access: 'public',
          contentType: fileObj.type || 'application/octet-stream',
        });
        preservedFileUrl = blob.url;
      } catch (blobErr) {
        console.warn('Optional Vercel Blob archival notice:', blobErr);
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        ...parsed,
        fileUrl: preservedFileUrl,
        isDuplicateFile: Boolean(existingImport),
        existingImport: existingImport || null,
        dbDuplicateCount,
        transactions: enrichedTransactions,
      },
    });
  } catch (error) {
    console.error('Error parsing bank statement:', error);
    return NextResponse.json(
      { success: false, error: (error as Error).message || 'Failed to parse bank statement file.' },
      { status: 500 }
    );
  }
}
