import crypto from 'crypto';
import * as XLSX from 'xlsx';

export interface ExtractedBankTransaction {
  tempId: string;
  statementOrder: number; // Original 1-based position on bank statement (preserves same-day order)
  transactionDateStr: string; // YYYY-MM-DD
  valueDateStr?: string | null; // Optional YYYY-MM-DD when statement has separate Value Date column
  description: string;
  reference: string | null;
  transactionType: 'DEBIT' | 'CREDIT';
  debitAmount: number;
  creditAmount: number;
  balanceAfter: number | null;
  bankAccount: string | null;
  statementPeriod: string | null;
  dedupFingerprint: string;
  isDuplicateInDb?: boolean;
  isDuplicateInFile?: boolean;
  duplicateReason?: string | null;
  needsManualReview?: boolean;
  reviewNote?: string | null;
  approved: boolean;
  rawRow?: string;
}

export interface ParsedStatementResult {
  fileName: string;
  fileType: 'PDF' | 'XLSX' | 'XLS' | 'CSV';
  fileHash: string;
  fileSize: number;
  bankAccount: string | null;
  statementPeriod: string | null;
  openingBalance: number | null;
  closingBalance: number | null;
  statementReportedDebits: number | null;
  statementReportedCredits: number | null;
  transactions: ExtractedBankTransaction[];
  warnings: string[];
  summary: {
    totalExtracted: number;
    debitCount: number;
    creditCount: number;
    totalDebitAmount: number;
    totalCreditAmount: number;
  };
}

const MONTH_MAP: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

export function computeFileHash(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function computeTransactionFingerprint(params: {
  transactionDateStr: string;
  transactionType: 'DEBIT' | 'CREDIT';
  amount: number;
  reference?: string | null;
  description: string;
  bankAccount?: string | null;
  balanceAfter?: number | null;
}): string {
  const normDate = (params.transactionDateStr || '').trim();
  const normType = params.transactionType.toUpperCase();
  const normAmount = Number(params.amount || 0).toFixed(2);
  const normRef = (params.reference || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  const normDesc = (params.description || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .slice(0, 120);
  const balPart =
    params.balanceAfter !== null && params.balanceAfter !== undefined && !isNaN(Number(params.balanceAfter))
      ? `|BAL:${Number(params.balanceAfter).toFixed(2)}`
      : '';
  const keyIdentity = normRef.length >= 3 ? `REF:${normRef}` : `DESC:${normDesc}`;
  const raw = `${normDate}|${normType}|${normAmount}|${keyIdentity}${balPart}`;
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * Parses flexible date formats into YYYY-MM-DD (returns null if invalid).
 * Prioritizes Kenyan/UK DD/MM/YYYY format on slash/hyphen dates.
 */
export function parseStatementDate(val: any): string | null {
  if (val === null || val === undefined || val === '') return null;

  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    if (y >= 1990 && y <= 2100) return `${y}-${m}-${d}`;
    return null;
  }

  // Excel serial number
  if (typeof val === 'number' && val > 25000 && val < 75000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y >= 1990 && parsed.y <= 2100) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }

  const s = String(val).trim().replace(/\s+/g, ' ');
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let match = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (Kenyan / UK standard DD/MM/YYYY)
  match = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (match) {
    const p1 = Number(match[1]);
    const p2 = Number(match[2]);
    let y = Number(match[3]);
    if (y < 100) y += 2000;
    let d = p1;
    let m = p2;
    if (m > 12 && d <= 12) {
      const tmp = d;
      d = m;
      m = tmp;
    }
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD-MMM-YYYY or DD MMM YYYY
  match = s.match(/^(\d{1,2})[-\s/]+([A-Za-z]{3,9})[-\s/,]+(\d{2,4})$/);
  if (match) {
    const d = Number(match[1]);
    const mStr = MONTH_MAP[match[2].toLowerCase()];
    let y = Number(match[3]);
    if (y < 100) y += 2000;
    if (mStr && y >= 1990 && y <= 2100 && d >= 1 && d <= 31) {
      return `${y}-${mStr}-${String(d).padStart(2, '0')}`;
    }
  }

  // MMM DD, YYYY
  match = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  if (match) {
    const mStr = MONTH_MAP[match[1].toLowerCase()];
    const d = Number(match[2]);
    const y = Number(match[3]);
    if (mStr && y >= 1990 && y <= 2100 && d >= 1 && d <= 31) {
      return `${y}-${mStr}-${String(d).padStart(2, '0')}`;
    }
  }

  return null;
}

/**
 * Parses formatted currency values like "KES 4,500.00", "02.26", "(4,500.00)", "4,500.00 DR".
 */
export function parseAmountCell(val: any): { value: number | null; drCrHint?: 'DEBIT' | 'CREDIT' } {
  if (val === null || val === undefined || val === '') return { value: null };
  if (typeof val === 'number') {
    if (isNaN(val)) return { value: null };
    return {
      value: Math.round(Math.abs(val) * 100) / 100,
      drCrHint: val < 0 ? 'DEBIT' : undefined,
    };
  }

  const s = String(val).trim();
  if (!s || s === '-' || s === '--' || s.toLowerCase() === 'nil' || s.toLowerCase() === 'n/a') {
    return { value: null };
  }

  let drCrHint: 'DEBIT' | 'CREDIT' | undefined;
  if (/\bDR\b/i.test(s) || /DEBIT/i.test(s)) {
    drCrHint = 'DEBIT';
  } else if (/\bCR\b/i.test(s) || /CREDIT/i.test(s)) {
    drCrHint = 'CREDIT';
  }

  const isParenNegative = /^\(.*\)$/.test(s);
  const isLeadingMinus = /^-/.test(s.replace(/^(KES|KSH|USD|EUR|GBP)\s*/i, ''));
  if (isParenNegative || isLeadingMinus) {
    drCrHint = 'DEBIT';
  }

  const cleaned = s
    .replace(/KES|KSH|USD|EUR|GBP|DR|CR|DEBIT|CREDIT/gi, '')
    .replace(/[(),\s]/g, '')
    .replace(/^[+-]/, '');

  if (!cleaned || !/^\d+(\.\d+)?$/.test(cleaned)) {
    return { value: null };
  }

  const num = parseFloat(cleaned);
  if (isNaN(num)) return { value: null };
  return { value: Math.round(num * 100) / 100, drCrHint };
}

function isLikelyMonetaryAmount(str: string): boolean {
  const s = str.trim();
  if (!s) return false;
  if (parseStatementDate(s)) return false;
  const cleaned = s
    .replace(/KES|KSH|USD|EUR|GBP|DR|CR/gi, '')
    .replace(/[(),\s+-]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return false;
  // Require decimal point or comma for monetary amounts on PDFs (or short numbers with decimals like 02.26)
  // Avoid mistaking 7-13 digit Equity payment references (e.g. 54426267, 542702) for amounts!
  if (!/[.]/.test(cleaned) && cleaned.length >= 6) return false;
  return true;
}

function isFooterOrBoilerplateLine(line: string): boolean {
  const s = line.trim();
  if (!s) return true;
  if (/^disclaimer\s*:/i.test(s)) return true;
  if (/info@equitybank\.co\.ke/i.test(s)) return true;
  if (/computer\s+generated\s+statement/i.test(s)) return true;
  if (/produced\s+for\s+your\s+personal\s+use/i.test(s)) return true;
  if (/contact\s+us\s+for\s+24\s+hours/i.test(s)) return true;
  if (/do\s+you\s+need\s+foreign\s+exchange\s+services/i.test(s)) return true;
  if (/^uncleared\s+cheques\s*:/i.test(s)) return true;
  if (/^page\s+\d+\s*(\/|of)\s*\d+$/i.test(s)) return true;
  if (/^\d{1,2}\/\d{1,2}\/\d{4}\s+page\s+\d+\s*(\/|of)\s*\d+$/i.test(s)) return true;
  return false;
}

function parseShortValueDate(val: string, fallbackYear: number): string | null {
  const full = parseStatementDate(val);
  if (full) return full;
  const s = String(val || '').trim();
  const shortMatch = s.match(/^(\d{1,2})[/.-](\d{1,2})$/);
  if (shortMatch) {
    const d = Number(shortMatch[1]);
    const m = Number(shortMatch[2]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31 && fallbackYear >= 1990 && fallbackYear <= 2100) {
      return `${fallbackYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
}

function extractMetadataFromLines(lines: string[]): { bankAccount: string | null; statementPeriod: string | null } {
  let bankAccount: string | null = null;
  let statementPeriod: string | null = null;

  for (let i = 0; i < Math.min(lines.length, 45); i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (!bankAccount) {
      const accMatch =
        line.match(/(?:Equity|NCBA|KCB|Co-?operative|Absa|Stanbic|I&M|DTB|Family|Bank)[^,\n]{0,40}?(?:A\/C(?:\s*No\.?)?|Acc(?:ount)?\s*(?:No\.?|Number|#)?[:.\s-]*[A-Z0-9-]{6,24})/i) ||
        line.match(/(?:A\/C(?:\s*No\.?)?|Account\s*(?:No\.?|Number|#)?)\s*[:.-]?\s*([A-Z0-9-]{6,24})/i);
      if (accMatch) {
        bankAccount = accMatch[0].replace(/\s+/g, ' ').trim();
      }
    }

    if (!statementPeriod) {
      const periodMatch =
        line.match(/From\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}[/-]\w+[/-]\d{2,4}|\d{4}-\d{2}-\d{2})\s+(?:to\s*:?|-)\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}[/-]\w+[/-]\d{2,4}|\d{4}-\d{2}-\d{2})/i) ||
        line.match(/(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\s*(?:-|to)\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i) ||
        line.match(/(?:Statement\s*Period|Period|Date\s*Range)\s*[:.-]?\s*(.{6,60})/i);
      if (periodMatch) {
        statementPeriod = (periodMatch[1] && periodMatch[2] ? `${periodMatch[1]} - ${periodMatch[2]}` : periodMatch[1] || periodMatch[0])
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80);
      }
    }
  }

  return { bankAccount, statementPeriod };
}

/**
 * Sorts transactions chronologically by actual transactionDate (Oldest to Newest),
 * preserving original statementOrder for transactions sharing the same date.
 */
export function sortTransactionsChronologically<T extends { transactionDateStr: string; statementOrder?: number }>(
  list: T[],
  direction: 'asc' | 'desc' = 'asc'
): T[] {
  return [...list].sort((a, b) => {
    const tA = new Date(`${a.transactionDateStr}T00:00:00.000Z`).getTime();
    const tB = new Date(`${b.transactionDateStr}T00:00:00.000Z`).getTime();
    const safeA = isNaN(tA) ? 0 : tA;
    const safeB = isNaN(tB) ? 0 : tB;
    if (safeA !== safeB) {
      return direction === 'asc' ? safeA - safeB : safeB - safeA;
    }
    const oA = a.statementOrder ?? 0;
    const oB = b.statementOrder ?? 0;
    return direction === 'asc' ? oA - oB : oB - oA;
  });
}

function finalizeSummary(transactions: ExtractedBankTransaction[]) {
  let debitCount = 0;
  let creditCount = 0;
  let totalDebitAmount = 0;
  let totalCreditAmount = 0;

  for (const t of transactions) {
    if (t.transactionType === 'DEBIT') {
      debitCount++;
      totalDebitAmount += t.debitAmount;
    } else {
      creditCount++;
      totalCreditAmount += t.creditAmount;
    }
  }

  return {
    totalExtracted: transactions.length,
    debitCount,
    creditCount,
    totalDebitAmount: Math.round(totalDebitAmount * 100) / 100,
    totalCreditAmount: Math.round(totalCreditAmount * 100) / 100,
  };
}

function flagInFileDuplicates(transactions: ExtractedBankTransaction[]) {
  const seen = new Map<string, number>();
  for (const tx of transactions) {
    const count = seen.get(tx.dedupFingerprint) || 0;
    if (count > 0) {
      tx.isDuplicateInFile = true;
      tx.approved = false;
      tx.duplicateReason = 'Duplicate row within uploaded statement file';
    }
    seen.set(tx.dedupFingerprint, count + 1);
  }
}

interface ColumnMap {
  date: number;
  description: number;
  reference: number;
  debit: number;
  credit: number;
  amount: number;
  type: number;
  balance: number;
  bankAccount: number;
  statementPeriod: number;
}

function detectSpreadsheetColumns(row: any[]): ColumnMap | null {
  const map: ColumnMap = {
    date: -1,
    description: -1,
    reference: -1,
    debit: -1,
    credit: -1,
    amount: -1,
    type: -1,
    balance: -1,
    bankAccount: -1,
    statementPeriod: -1,
  };

  let matches = 0;

  row.forEach((cell, idx) => {
    const h = String(cell || '')
      .toLowerCase()
      .replace(/[^a-z0-9/ ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!h) return;

    if (map.date === -1 && (h === 'date' || h.includes('trans date') || h.includes('transaction date') || h.includes('posting date') || h.includes('value date') || h === 'txn date')) {
      map.date = idx;
      matches++;
    } else if (
      map.description === -1 &&
      (h.includes('description') || h.includes('particulars') || h.includes('narration') || h.includes('details') || h.includes('memo') || h.includes('remarks') || h === 'transaction')
    ) {
      map.description = idx;
      matches++;
    } else if (
      map.reference === -1 &&
      (h.includes('reference') || h === 'ref' || h.includes('ref no') || h.includes('ref #') || h.includes('cheque') || h.includes('doc no') || h.includes('receipt') || h.includes('trans id') || h.includes('txn id') || h.includes('transaction id'))
    ) {
      map.reference = idx;
      matches++;
    } else if (
      map.debit === -1 &&
      (h.includes('debit') || h === 'dr' || h.includes('money out') || h.includes('paid out') || h.includes('withdrawal') || h.includes('withdrawals') || h.includes('outflow'))
    ) {
      map.debit = idx;
      matches++;
    } else if (
      map.credit === -1 &&
      (h.includes('credit') || h === 'cr' || h.includes('money in') || h.includes('paid in') || h.includes('deposit') || h.includes('deposits') || h.includes('inflow'))
    ) {
      map.credit = idx;
      matches++;
    } else if (map.balance === -1 && (h.includes('balance') || h === 'bal')) {
      map.balance = idx;
      matches++;
    } else if (map.amount === -1 && (h === 'amount' || h.includes('amount kes') || h.includes('amount ksh') || h.includes('txn amount') || h.includes('transaction amount'))) {
      map.amount = idx;
      matches++;
    } else if (map.type === -1 && (h === 'type' || h === 'dr/cr' || h === 'dr cr' || h.includes('trans type') || h.includes('transaction type'))) {
      map.type = idx;
      matches++;
    } else if (map.bankAccount === -1 && (h.includes('bank account') || h.includes('account no') || h === 'account')) {
      map.bankAccount = idx;
    } else if (map.statementPeriod === -1 && (h.includes('statement period') || h === 'period')) {
      map.statementPeriod = idx;
    }
  });

  if (map.date !== -1 && (map.debit !== -1 || map.credit !== -1 || map.amount !== -1)) {
    return map;
  }
  if (matches >= 3 && (map.debit !== -1 || map.credit !== -1 || map.amount !== -1)) {
    return map;
  }
  return null;
}

function extractReferenceFromText(text: string): string | null {
  // 1. Equity Bank App / M-Pesa 13-char hex references (e.g. A86E63ACCAE6B, A48BC7F94B2CF, A6F8EE24F7395)
  const eqHex = text.match(/(?:^|[\s/:-])(A[0-9A-F]{12})(?:$|[\s/:-])/);
  if (eqHex && /[0-9]/.test(eqHex[1]) && /[A-F]/.test(eqHex[1])) {
    return eqHex[1];
  }

  // 2. M-Pesa 10-char alphanumeric receipt codes (e.g. UK5GM132XY, UKAC51SF69, UKDLY1UXP2)
  const mpesaTokens = text.match(/\b([A-Z][A-Z0-9]{9})\b/g);
  if (mpesaTokens) {
    for (const tok of mpesaTokens) {
      if (/[A-Z]/.test(tok) && /[0-9]/.test(tok) && !/^(07|01|254)\d{7,9}$/.test(tok)) {
        return tok;
      }
    }
  }

  // 3. Explicit prefixed references or standard alphanumeric bank references
  const m =
    text.match(/\b(?:REF|TXN|TRN|CHQ|EFT|RTGS|FT|EQ)[-:\s#]+([A-Z0-9]{5,20})\b/i) ||
    text.match(/\b([A-Z]{2,4}[0-9]{5,12})\b/);
  if (!m) return null;
  const candidate = (m[1] || m[0] || '').replace(/^(REF|TXN|TRN)[:\s#]+/i, '').trim();
  if (/^(07|01|254)\d{7,9}$/.test(candidate)) return null;
  if (/^\d+$/.test(candidate) && candidate.length < 6) return null;
  return candidate.length >= 4 ? candidate : null;
}

/**
 * Parses Excel (.xlsx, .xls) and CSV (.csv) bank statements.
 */
function parseSpreadsheetBuffer(
  buffer: Buffer,
  fileName: string,
  fileType: 'XLSX' | 'XLS' | 'CSV',
  fileHash: string,
  overrideAccount?: string | null,
  overridePeriod?: string | null
): ParsedStatementResult {
  const warnings: string[] = [];
  const workbook =
    fileType === 'CSV'
      ? XLSX.read(buffer, { type: 'buffer', raw: true })
      : XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return {
      fileName,
      fileType,
      fileHash,
      fileSize: buffer.length,
      bankAccount: overrideAccount || null,
      statementPeriod: overridePeriod || null,
      openingBalance: null,
      closingBalance: null,
      statementReportedDebits: null,
      statementReportedCredits: null,
      transactions: [],
      warnings: ['No readable worksheet found in uploaded file.'],
      summary: { totalExtracted: 0, debitCount: 0, creditCount: 0, totalDebitAmount: 0, totalCreditAmount: 0 },
    };
  }

  const sheet = workbook.Sheets[sheetName];
  const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false });

  const preambleLines: string[] = [];
  let headerRowIdx = -1;
  let colMap: ColumnMap | null = null;

  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const row = rows[i] || [];
    const joined = row.map(c => String(c || '').trim()).filter(Boolean).join(' ');
    if (joined) preambleLines.push(joined);

    const detected = detectSpreadsheetColumns(row);
    if (detected) {
      headerRowIdx = i;
      colMap = detected;
      break;
    }
  }

  const meta = extractMetadataFromLines(preambleLines);
  const resolvedAccount = overrideAccount?.trim() || meta.bankAccount || null;
  const resolvedPeriod = overridePeriod?.trim() || meta.statementPeriod || null;

  if (headerRowIdx === -1 || !colMap) {
    warnings.push(
      'Could not automatically detect standard Bank Statement header columns (Date, Description, Debit, Credit, Balance). Please ensure the file has column headers.'
    );
    return {
      fileName,
      fileType,
      fileHash,
      fileSize: buffer.length,
      bankAccount: resolvedAccount,
      statementPeriod: resolvedPeriod,
      openingBalance: null,
      closingBalance: null,
      statementReportedDebits: null,
      statementReportedCredits: null,
      transactions: [],
      warnings,
      summary: { totalExtracted: 0, debitCount: 0, creditCount: 0, totalDebitAmount: 0, totalCreditAmount: 0 },
    };
  }

  const transactions: ExtractedBankTransaction[] = [];
  let rowCounter = 0;
  let minDate: string | null = null;
  let maxDate: string | null = null;
  let openingBalance: number | null = null;
  let closingBalance: number | null = null;
  let statementReportedDebits: number | null = null;
  let statementReportedCredits: number | null = null;

  for (let i = headerRowIdx + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const rowText = row.map(c => String(c || '').trim()).filter(Boolean).join(' | ');
    if (!rowText) continue;

    if (/^(opening\s+balance|balance\s+brought\s+forward|balance\s+b\/f)/i.test(rowText)) {
      if (colMap.balance >= 0) {
        const b = parseAmountCell(row[colMap.balance]).value;
        if (b !== null) openingBalance = b;
      }
      continue;
    }
    if (/^(closing\s+balance|total|totals|grand\s+total|balance\s+carried\s+forward)/i.test(rowText)) {
      if (colMap.debit >= 0) {
        const d = parseAmountCell(row[colMap.debit]).value;
        if (d !== null) statementReportedDebits = d;
      }
      if (colMap.credit >= 0) {
        const c = parseAmountCell(row[colMap.credit]).value;
        if (c !== null) statementReportedCredits = c;
      }
      if (colMap.balance >= 0) {
        const b = parseAmountCell(row[colMap.balance]).value;
        if (b !== null) closingBalance = b;
      }
      continue;
    }

    const dateStr = colMap.date >= 0 ? parseStatementDate(row[colMap.date]) : null;
    if (!dateStr) continue;

    let description = colMap.description >= 0 ? String(row[colMap.description] || '').trim() : '';
    let reference = colMap.reference >= 0 ? String(row[colMap.reference] || '').trim() || null : null;
    const rowAccount = colMap.bankAccount >= 0 ? String(row[colMap.bankAccount] || '').trim() || resolvedAccount : resolvedAccount;
    const rowPeriod = colMap.statementPeriod >= 0 ? String(row[colMap.statementPeriod] || '').trim() || resolvedPeriod : resolvedPeriod;

    const balanceParsed = colMap.balance >= 0 ? parseAmountCell(row[colMap.balance]) : { value: null };
    const balanceAfter = balanceParsed.value;

    let debitVal = 0;
    let creditVal = 0;

    if (colMap.debit >= 0 || colMap.credit >= 0) {
      const dParsed = colMap.debit >= 0 ? parseAmountCell(row[colMap.debit]) : { value: null };
      const cParsed = colMap.credit >= 0 ? parseAmountCell(row[colMap.credit]) : { value: null };
      debitVal = dParsed.value && dParsed.value > 0 ? dParsed.value : 0;
      creditVal = cParsed.value && cParsed.value > 0 ? cParsed.value : 0;
    } else if (colMap.amount >= 0) {
      const aParsed = parseAmountCell(row[colMap.amount]);
      const typeStr = colMap.type >= 0 ? String(row[colMap.type] || '').trim().toUpperCase() : '';
      if (aParsed.value && aParsed.value > 0) {
        const isCredit =
          typeStr === 'CR' ||
          typeStr === 'CREDIT' ||
          typeStr === 'IN' ||
          typeStr === 'DEPOSIT' ||
          aParsed.drCrHint === 'CREDIT';
        const isDebit =
          typeStr === 'DR' ||
          typeStr === 'DEBIT' ||
          typeStr === 'OUT' ||
          typeStr === 'WITHDRAWAL' ||
          aParsed.drCrHint === 'DEBIT';

        if (isCredit && !isDebit) creditVal = aParsed.value;
        else debitVal = aParsed.value;
      }
    }

    if (debitVal <= 0 && creditVal <= 0) continue;

    if (!description) {
      description = reference ? `Bank Transaction (${reference})` : 'Bank Statement Transaction';
    }
    if (!reference) {
      reference = extractReferenceFromText(description);
    }

    const transactionType: 'DEBIT' | 'CREDIT' = debitVal > 0 ? 'DEBIT' : 'CREDIT';
    const amount = transactionType === 'DEBIT' ? debitVal : creditVal;

    if (!minDate || dateStr < minDate) minDate = dateStr;
    if (!maxDate || dateStr > maxDate) maxDate = dateStr;

    rowCounter++;
    const fingerprint = computeTransactionFingerprint({
      transactionDateStr: dateStr,
      transactionType,
      amount,
      reference,
      description,
      bankAccount: rowAccount,
      balanceAfter,
    });

    transactions.push({
      tempId: `ROW-${rowCounter}`,
      statementOrder: rowCounter,
      transactionDateStr: dateStr,
      description,
      reference,
      transactionType,
      debitAmount: transactionType === 'DEBIT' ? amount : 0,
      creditAmount: transactionType === 'CREDIT' ? amount : 0,
      balanceAfter,
      bankAccount: rowAccount,
      statementPeriod: rowPeriod,
      dedupFingerprint: fingerprint,
      approved: true,
      rawRow: rowText,
    });
  }

  const ordered = sortTransactionsChronologically(transactions, 'asc');
  const finalPeriod = resolvedPeriod || (minDate && maxDate ? `${minDate} to ${maxDate}` : null);
  if (finalPeriod) {
    ordered.forEach(t => {
      if (!t.statementPeriod) t.statementPeriod = finalPeriod;
    });
  }

  if (closingBalance === null && ordered.length > 0 && ordered[ordered.length - 1].balanceAfter !== null) {
    closingBalance = ordered[ordered.length - 1].balanceAfter;
  }

  flagInFileDuplicates(ordered);

  if (ordered.length === 0) {
    warnings.push('Header row was detected, but no valid dated transactions with debit or credit amounts were extracted.');
  }

  return {
    fileName,
    fileType,
    fileHash,
    fileSize: buffer.length,
    bankAccount: resolvedAccount,
    statementPeriod: finalPeriod,
    openingBalance,
    closingBalance,
    statementReportedDebits,
    statementReportedCredits,
    transactions: ordered,
    warnings,
    summary: finalizeSummary(ordered),
  };
}

interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  right: number;
}

interface PdfColumnSpan {
  key: 'description' | 'reference' | 'date' | 'valueDate' | 'credit' | 'debit' | 'amount' | 'balance';
  x: number;
  right: number;
  minX: number;
  maxX: number;
}

function classifyPdfColumnHeader(text: string): PdfColumnSpan['key'] | null {
  const h = text.toLowerCase().replace(/[^a-z0-9/() ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!h) return null;
  if (h === 'value' || h === 'value date' || h === 'val date') return 'valueDate';
  if (h === 'date' || h.includes('trans date') || h.includes('transaction date') || h.includes('posting date') || h === 'txn date') return 'date';
  if (h.includes('reference') || h === 'ref' || h === 'payment' || h.includes('payment ref') || h.includes('ref no') || h.includes('cheque') || h.includes('doc no') || h.includes('txn id') || h.includes('trans id')) return 'reference';
  if (h.includes('transaction details') || h.includes('description') || h.includes('particulars') || h.includes('narration') || h.includes('details') || h.includes('memo') || h === 'transaction') return 'description';
  if (h.includes('debit') || h === 'dr' || h.includes('money out') || h.includes('paid out') || h.includes('withdrawal') || h.includes('outflow')) return 'debit';
  if (h.includes('credit') || h === 'cr' || h.includes('money in') || h.includes('paid in') || h.includes('deposit') || h.includes('inflow')) return 'credit';
  if (h.includes('balance') || h === 'bal') return 'balance';
  if (h === 'amount' || h.includes('amount kes') || h.includes('amount ksh')) return 'amount';
  return null;
}

/**
 * Multi-page coordinate-aware PDF bank statement parser.
 * Handles:
 * - Vertically centered Value Dates with wrapped multi-line descriptions ABOVE and BELOW the anchor row (Equity Bank layout)
 * - Separate Date + Value columns (preserving original Value Date while sorting by actual Transaction Date)
 * - Right-aligned small amounts (e.g. 02.26, 14.16, 59.76, 76.51) using column right-edge bands + exact running-balance cross-checks
 * - Multi-page headers & footer disclaimer stripping
 * - Exact original statementOrder preservation + chronological sorting (Oldest to Newest)
 */
async function parsePdfBuffer(
  buffer: Buffer,
  fileName: string,
  fileHash: string,
  overrideAccount?: string | null,
  overridePeriod?: string | null
): Promise<ParsedStatementResult> {
  const warnings: string[] = [];
  const { getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer));

  const pageGroupedRows: Array<{ pageNum: number; rows: PdfTextItem[][] }> = [];
  const allRawLines: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const items: PdfTextItem[] = [];

    for (const rawItem of content.items as any[]) {
      if (!rawItem || typeof rawItem.str !== 'string') continue;
      const text = rawItem.str.trim();
      if (!text) continue;
      const x = Array.isArray(rawItem.transform) ? Number(rawItem.transform[4]) || 0 : 0;
      const y = Array.isArray(rawItem.transform) ? Number(rawItem.transform[5]) || 0 : 0;
      const width = Number(rawItem.width) || text.length * 4.5;
      items.push({ str: text, x, y, width, right: x + width });
    }

    // Group items by Y coordinate (top-to-bottom descending Y)
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const pageRows: PdfTextItem[][] = [];
    for (const item of items) {
      const lastRow = pageRows[pageRows.length - 1];
      if (lastRow && Math.abs(lastRow[0].y - item.y) <= 3.5) {
        lastRow.push(item);
      } else {
        pageRows.push([item]);
      }
    }

    for (const row of pageRows) {
      row.sort((a, b) => a.x - b.x);
      allRawLines.push(row.map(i => i.str).join(' '));
    }

    pageGroupedRows.push({ pageNum, rows: pageRows });
  }

  const meta = extractMetadataFromLines(allRawLines);
  const resolvedAccount = overrideAccount?.trim() || meta.bankAccount || null;
  const resolvedPeriod = overridePeriod?.trim() || meta.statementPeriod || null;

  // Detect column header spans from Page 1 (or first page containing headers)
  let colSpans: PdfColumnSpan[] = [];
  let firstHeaderRowY = Infinity;

  for (const pg of pageGroupedRows) {
    for (const row of pg.rows) {
      // Combine adjacent header words that belong to one header (e.g. "Credit" + "(Money In)")
      const mergedHeaderItems: PdfTextItem[] = [];
      for (const it of row) {
        const prev = mergedHeaderItems[mergedHeaderItems.length - 1];
        if (prev && it.x - prev.right <= 8) {
          prev.str = `${prev.str} ${it.str}`;
          prev.right = it.right;
          prev.width = prev.right - prev.x;
        } else {
          mergedHeaderItems.push({ ...it });
        }
      }

      const detected: Array<{ key: PdfColumnSpan['key']; x: number; right: number }> = [];
      const seenKeys = new Set<string>();
      for (const item of mergedHeaderItems) {
        const key = classifyPdfColumnHeader(item.str);
        if (key && !seenKeys.has(key)) {
          seenKeys.add(key);
          detected.push({ key, x: item.x, right: item.right });
        }
      }

      if (detected.length >= 3 && (seenKeys.has('debit') || seenKeys.has('credit') || seenKeys.has('amount'))) {
        detected.sort((a, b) => a.x - b.x);
        colSpans = detected.map((col, idx) => {
          const next = idx < detected.length - 1 ? detected[idx + 1] : null;
          // Each table column cell spans from its header's left edge (col.x) up to the next column's left edge (next.x)
          // This accurately captures right-aligned values (e.g. 02.26, 59.76, 12,000.00) even when header labels are short or wrapped!
          const minX = idx === 0 ? 0 : col.x - 6;
          const maxX = next ? next.x - 6 : 9999;
          return { key: col.key, x: col.x, right: next ? next.x - 4 : col.right + 40, minX, maxX };
        });
        firstHeaderRowY = row[0].y;
        break;
      }
    }
    if (colSpans.length > 0) break;
  }

  const getCol = (key: PdfColumnSpan['key']) => colSpans.find(c => c.key === key);
  const explicitDateCol = getCol('date');
  const explicitValueDateCol = getCol('valueDate');
  // When a statement only has "Value Date" (e.g. Statement 1), treat it as the primary transaction date column.
  // When both "Date" and "Value" exist (e.g. Equity Statement of Account), keep them separate so Value Date is preserved intact!
  const dateCol = explicitDateCol || explicitValueDateCol;
  const valueDateCol = explicitDateCol ? explicitValueDateCol : undefined;
  const refCol = getCol('reference');
  const descCol = getCol('description');
  const creditCol = getCol('credit');
  const debitCol = getCol('debit');
  const balanceCol = getCol('balance');
  const amountCol = getCol('amount');

  const transactions: ExtractedBankTransaction[] = [];
  let rowCounter = 0;
  let minDate: string | null = null;
  let maxDate: string | null = null;
  let previousBalance: number | null = null;
  let openingBalance: number | null = null;
  let closingBalance: number | null = null;
  let statementReportedDebits: number | null = null;
  let statementReportedCredits: number | null = null;

  // Process page-by-page using Anchor-Row + Nearest-Y Multi-Line Description clustering!
  for (const pg of pageGroupedRows) {
    // 1. Find table header row index on this page (every page repeats column headers in Equity Bank)
    let pageHeaderIdx = -1;
    let pageHeaderY = -1;
    let pageFooterY = -1;

    for (let i = 0; i < pg.rows.length; i++) {
      const line = pg.rows[i].map(it => it.str).join(' ').trim();
      if (isFooterOrBoilerplateLine(line)) {
        if (pageFooterY === -1 || pg.rows[i][0].y > pageFooterY) {
          pageFooterY = pg.rows[i][0].y;
        }
        continue;
      }
      if (pageHeaderIdx === -1) {
        const lower = line.toLowerCase();
        if (
          (lower.includes('date') || lower.includes('value date')) &&
          (lower.includes('debit') || lower.includes('credit') || lower.includes('balance') || lower.includes('money out'))
        ) {
          pageHeaderIdx = i;
          pageHeaderY = pg.rows[i][0].y;
        }
      }
    }

    // Skip any 2nd line of a wrapped multi-line column header (e.g. "reference  In)  Out)") right below pageHeaderIdx
    let startRowIdx = pageHeaderIdx >= 0 ? pageHeaderIdx + 1 : 0;
    while (
      pageHeaderIdx >= 0 &&
      startRowIdx < pg.rows.length &&
      Math.abs(pageHeaderY - pg.rows[startRowIdx][0].y) <= 16
    ) {
      const nextLine = pg.rows[startRowIdx].map(it => it.str).join(' ').trim();
      const hasDate = pg.rows[startRowIdx].some(it => parseStatementDate(it.str) !== null);
      const looksLikeHeaderContinuation =
        !hasDate &&
        /^[\s()/-]*(reference|details|date|in|out|money|kes|ksh|dr|cr|amount|balance|no\.?)[\s()/-]*$/i.test(
          nextLine.replace(/\b(reference|details|date|in|out|money|kes|ksh|dr|cr|amount|balance|no\.?)\b/gi, 'reference')
        );
      if (looksLikeHeaderContinuation) {
        startRowIdx++;
      } else {
        break;
      }
    }

    // 2. Collect candidate table rows below header & above footer
    const tableRows: Array<{ y: number; items: PdfTextItem[]; line: string }> = [];
    for (let i = startRowIdx; i < pg.rows.length; i++) {
      const items = pg.rows[i];
      const y = items[0].y;
      const line = items.map(it => it.str).join(' ').trim();

      // Skip boilerplate footers / disclaimers / page numbers
      if (isFooterOrBoilerplateLine(line)) continue;
      if (pageFooterY > 0 && y <= pageFooterY + 2) continue;

      // Capture Opening Balance line (either explicit label or standalone balance-only row at top of table)
      const isBalanceOnlyOpeningRow =
        openingBalance === null &&
        tableRows.length === 0 &&
        items.length <= 2 &&
        balanceCol &&
        items.every(it => it.x >= balanceCol.minX - 6) &&
        items.some(it => isLikelyMonetaryAmount(it.str));

      if (/^(opening\s+balance|balance\s+b\/f|balance\s+brought\s+forward)/i.test(line) || isBalanceOnlyOpeningRow) {
        const lastNum = [...items].reverse().find(it => isLikelyMonetaryAmount(it.str));
        if (lastNum) {
          const val = parseAmountCell(lastNum.str).value;
          if (val !== null) {
            openingBalance = val;
            previousBalance = val;
          }
        }
        continue;
      }

      // Capture Statement Total / Page Total / Grand Total / Closing Balance footer row
      if (/^(total|totals|page\s+total|grand\s+total|closing\s+balance|balance\s+c\/f)/i.test(line)) {
        const nums = items.filter(it => isLikelyMonetaryAmount(it.str)).sort((a, b) => a.x - b.x);
        if (nums.length === 3 && creditCol && debitCol && balanceCol) {
          if (creditCol.x < debitCol.x) {
            statementReportedCredits = parseAmountCell(nums[0].str).value;
            statementReportedDebits = parseAmountCell(nums[1].str).value;
            closingBalance = parseAmountCell(nums[2].str).value;
          } else {
            statementReportedDebits = parseAmountCell(nums[0].str).value;
            statementReportedCredits = parseAmountCell(nums[1].str).value;
            closingBalance = parseAmountCell(nums[2].str).value;
          }
        } else if (nums.length >= 2) {
          for (const it of nums) {
            const val = parseAmountCell(it.str).value;
            if (val === null) continue;
            const midX = (it.x + it.right) / 2;
            if (balanceCol && midX >= balanceCol.minX) {
              closingBalance = val;
            } else if (debitCol && midX >= debitCol.minX && midX <= debitCol.maxX) {
              statementReportedDebits = val;
            } else if (creditCol && midX >= creditCol.minX && midX <= creditCol.maxX) {
              statementReportedCredits = val;
            }
          }
        }
        continue;
      }

      tableRows.push({ y, items, line });
    }

    // 3. Identify Dated Anchor Rows (each actual transaction row has a Transaction Date)
    interface AnchorTx {
      y: number;
      dateStr: string;
      valueDateStr: string | null;
      reference: string | null;
      debitAmount: number;
      creditAmount: number;
      balanceAfter: number | null;
      descLines: Array<{ y: number; text: string }>;
      rawLine: string;
    }

    const anchors: AnchorTx[] = [];
    const undatedDescLines: Array<{ y: number; text: string }> = [];

    for (const tr of tableRows) {
      // Find date token (prefer item inside dateCol band if known)
      let dateItem: PdfTextItem | null = null;
      if (dateCol) {
        dateItem =
          tr.items.find(
            it =>
              it.x >= dateCol.minX - 12 &&
              it.x <= dateCol.maxX + 12 &&
              parseStatementDate(it.str) !== null
          ) || null;
      }
      if (!dateItem) {
        dateItem = tr.items.find(it => parseStatementDate(it.str) !== null) || null;
      }

      if (!dateItem) {
        // Undated line — belongs to the Transaction Details of the vertically closest anchor row!
        // Only collect items in the description region (left of reference/date columns when description is leftmost)
        const maxDescX = refCol ? refCol.x - 4 : dateCol && (!descCol || descCol.x < dateCol.x) ? dateCol.x - 4 : Math.min(debitCol?.minX ?? 9999, creditCol?.minX ?? 9999);
        const minDescX = descCol && dateCol && descCol.x > dateCol.x ? descCol.minX - 4 : 0;
        const descText = tr.items
          .filter(it => it.x >= minDescX && it.x < maxDescX && !isFooterOrBoilerplateLine(it.str))
          .map(it => it.str)
          .join(' ')
          .trim();
        if (descText) {
          undatedDescLines.push({ y: tr.y, text: descText });
        }
        continue;
      }

      const dateStr = parseStatementDate(dateItem.str)!;
      const txnYear = Number(dateStr.slice(0, 4)) || new Date().getFullYear();

      // Extract optional Value Date, Reference, Description on anchor Y, and Numeric Amount items
      let valueDateStr: string | null = null;
      const refParts: string[] = [];
      const inlineDescParts: string[] = [];
      const numericItems: PdfTextItem[] = [];

      const numericRegionStartX = Math.min(
        creditCol?.minX ?? Infinity,
        debitCol?.minX ?? Infinity,
        amountCol?.minX ?? Infinity,
        balanceCol?.minX ?? Infinity
      );

      for (const it of tr.items) {
        if (it === dateItem) continue;

        if (valueDateCol && it.x >= valueDateCol.minX - 4 && it.x <= valueDateCol.maxX + 4) {
          const parsedValDate = parseShortValueDate(it.str, txnYear);
          if (parsedValDate) {
            valueDateStr = parsedValDate;
            continue;
          }
        }

        const inNumericRegion =
          numericRegionStartX < Infinity
            ? it.right >= numericRegionStartX - 4
            : it.x > dateItem.right + 10;

        if (inNumericRegion && isLikelyMonetaryAmount(it.str)) {
          numericItems.push(it);
        } else if (refCol && it.x >= refCol.x - 4 && it.x <= refCol.maxX) {
          refParts.push(it.str);
        } else {
          inlineDescParts.push(it.str);
        }
      }

      // Assign numeric amounts cleanly using RIGHT-EDGE alignment + Running Balance verification!
      numericItems.sort((a, b) => a.x - b.x);
      let debitVal = 0;
      let creditVal = 0;
      let balanceAfter: number | null = null;

      if (numericItems.length >= 2) {
        // Rightmost numeric token is Balance, second-to-rightmost is Transaction Amount (Credit or Debit)
        const balItem = numericItems[numericItems.length - 1];
        const amtItem = numericItems[numericItems.length - 2];
        balanceAfter = parseAmountCell(balItem.str).value;
        const parsedAmt = parseAmountCell(amtItem.str);
        const amtVal = parsedAmt.value || 0;

        if (amtVal > 0) {
          // Priority 1: Exact Running Balance equation check!
          let decidedByBalance = false;
          if (previousBalance !== null && balanceAfter !== null) {
            const diff = Math.round((balanceAfter - previousBalance) * 100) / 100;
            if (Math.abs(diff - amtVal) <= 0.02 && Math.abs(diff + amtVal) > 0.02) {
              creditVal = amtVal;
              decidedByBalance = true;
            } else if (Math.abs(diff + amtVal) <= 0.02 && Math.abs(diff - amtVal) > 0.02) {
              debitVal = amtVal;
              decidedByBalance = true;
            }
          }

          // Priority 2: Right-edge column coordinate check (handles right-aligned numbers like 02.26 or 59.76!)
          if (!decidedByBalance) {
            if (parsedAmt.drCrHint === 'CREDIT') {
              creditVal = amtVal;
            } else if (parsedAmt.drCrHint === 'DEBIT') {
              debitVal = amtVal;
            } else if (creditCol && debitCol) {
              const distToCredit = Math.min(
                Math.abs(amtItem.right - creditCol.right),
                Math.abs((amtItem.x + amtItem.right) / 2 - (creditCol.x + creditCol.right) / 2)
              );
              const distToDebit = Math.min(
                Math.abs(amtItem.right - debitCol.right),
                Math.abs((amtItem.x + amtItem.right) / 2 - (debitCol.x + debitCol.right) / 2)
              );
              if (distToCredit < distToDebit) creditVal = amtVal;
              else debitVal = amtVal;
            } else if (creditCol && !debitCol) {
              creditVal = amtVal;
            } else {
              debitVal = amtVal;
            }
          }
        }
      } else if (numericItems.length === 1) {
        const onlyItem = numericItems[0];
        const parsed = parseAmountCell(onlyItem.str);
        const val = parsed.value || 0;
        if (val > 0) {
          if (parsed.drCrHint === 'CREDIT') creditVal = val;
          else if (parsed.drCrHint === 'DEBIT') debitVal = val;
          else if (creditCol && debitCol) {
            const distC = Math.abs(onlyItem.right - creditCol.right);
            const distD = Math.abs(onlyItem.right - debitCol.right);
            if (distC < distD) creditVal = val;
            else debitVal = val;
          } else {
            debitVal = val;
          }
        }
      }

      if (debitVal <= 0 && creditVal <= 0) continue;

      if (balanceAfter !== null) {
        if (openingBalance === null && previousBalance === null) {
          openingBalance = Math.round((balanceAfter - creditVal + debitVal) * 100) / 100;
        }
        previousBalance = balanceAfter;
      }

      const inlineDesc = inlineDescParts.join(' ').trim();
      anchors.push({
        y: tr.y,
        dateStr,
        valueDateStr,
        reference: refParts.join(' ').trim() || null,
        debitAmount: debitVal,
        creditAmount: creditVal,
        balanceAfter,
        descLines: inlineDesc ? [{ y: tr.y, text: inlineDesc }] : [],
        rawLine: tr.line,
      });
    }

    // 4. Assign EVERY undated description line on this page to its VERTICALLY CLOSEST anchor row!
    // (Fixes Equity Bank's vertically centered Value Date layout with ZERO cross-row bleeding!)
    if (anchors.length > 0) {
      for (const dl of undatedDescLines) {
        let bestAnchor = anchors[0];
        let bestDist = Math.abs(dl.y - anchors[0].y);
        for (let a = 1; a < anchors.length; a++) {
          const dist = Math.abs(dl.y - anchors[a].y);
          if (dist < bestDist) {
            bestDist = dist;
            bestAnchor = anchors[a];
          }
        }
        // Only attach lines reasonably close vertically to the anchor row (within 42pt)
        if (bestDist <= 42) {
          bestAnchor.descLines.push(dl);
        }
      }
    }

    // 5. Materialize transactions for this page in exact top-to-bottom statement order
    for (const anc of anchors) {
      // Order description lines top-to-bottom (descending Y in PDF coordinates)
      anc.descLines.sort((a, b) => b.y - a.y);
      let description = anc.descLines
        .map(d => d.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      let reference = anc.reference;
      if (!description) {
        description = reference ? `Bank Transaction (${reference})` : 'Bank Statement Transaction';
      }
      if (!reference) {
        reference = extractReferenceFromText(description);
      }

      const transactionType: 'DEBIT' | 'CREDIT' = anc.debitAmount > 0 ? 'DEBIT' : 'CREDIT';
      const amount = transactionType === 'DEBIT' ? anc.debitAmount : anc.creditAmount;

      if (!minDate || anc.dateStr < minDate) minDate = anc.dateStr;
      if (!maxDate || anc.dateStr > maxDate) maxDate = anc.dateStr;

      rowCounter++;
      const fingerprint = computeTransactionFingerprint({
        transactionDateStr: anc.dateStr,
        transactionType,
        amount,
        reference,
        description,
        bankAccount: resolvedAccount,
        balanceAfter: anc.balanceAfter,
      });

      transactions.push({
        tempId: `ROW-${rowCounter}`,
        statementOrder: rowCounter,
        transactionDateStr: anc.dateStr,
        valueDateStr: anc.valueDateStr,
        description,
        reference,
        transactionType,
        debitAmount: transactionType === 'DEBIT' ? amount : 0,
        creditAmount: transactionType === 'CREDIT' ? amount : 0,
        balanceAfter: anc.balanceAfter,
        bankAccount: resolvedAccount,
        statementPeriod: resolvedPeriod,
        dedupFingerprint: fingerprint,
        approved: true,
        rawRow: anc.rawLine,
      });
    }
  }

  // Sort chronologically (Oldest to Newest) by actual date, preserving same-day statementOrder
  const ordered = sortTransactionsChronologically(transactions, 'asc');
  const finalPeriod = resolvedPeriod || (minDate && maxDate ? `${minDate} to ${maxDate}` : null);
  if (finalPeriod) {
    ordered.forEach(t => {
      if (!t.statementPeriod) t.statementPeriod = finalPeriod;
    });
  }

  if (closingBalance === null && ordered.length > 0 && ordered[ordered.length - 1].balanceAfter !== null) {
    closingBalance = ordered[ordered.length - 1].balanceAfter;
  }

  flagInFileDuplicates(ordered);

  const summary = finalizeSummary(ordered);
  if (statementReportedDebits !== null && Math.abs(summary.totalDebitAmount - statementReportedDebits) > 0.02) {
    warnings.push(
      `Extracted Debits (KES ${summary.totalDebitAmount.toLocaleString()}) differ from statement total debits (KES ${statementReportedDebits.toLocaleString()}). Please review flagged rows before approving.`
    );
  }
  if (statementReportedCredits !== null && Math.abs(summary.totalCreditAmount - statementReportedCredits) > 0.02) {
    warnings.push(
      `Extracted Credits (KES ${summary.totalCreditAmount.toLocaleString()}) differ from statement total credits (KES ${statementReportedCredits.toLocaleString()}). Please review flagged rows before approving.`
    );
  }
  if (ordered.length === 0) {
    warnings.push(
      'No machine-readable transactions were extracted from this PDF. If this is a scanned image PDF, please download the digital PDF, Excel (.xlsx), or CSV statement from your bank portal.'
    );
  }

  return {
    fileName,
    fileType: 'PDF',
    fileHash,
    fileSize: buffer.length,
    bankAccount: resolvedAccount,
    statementPeriod: finalPeriod,
    openingBalance,
    closingBalance,
    statementReportedDebits,
    statementReportedCredits,
    transactions: ordered,
    warnings,
    summary,
  };
}

/**
 * Main entrypoint: parses PDF, XLSX, XLS, or CSV bank statement buffers into chronologically ordered reviewable transactions.
 */
export async function parseBankStatementFile(params: {
  buffer: Buffer;
  fileName: string;
  bankAccount?: string | null;
  statementPeriod?: string | null;
}): Promise<ParsedStatementResult> {
  const { buffer, fileName, bankAccount, statementPeriod } = params;
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  const fileHash = computeFileHash(buffer);

  if (ext === 'pdf') {
    return parsePdfBuffer(buffer, fileName, fileHash, bankAccount, statementPeriod);
  }
  if (ext === 'xlsx') {
    return parseSpreadsheetBuffer(buffer, fileName, 'XLSX', fileHash, bankAccount, statementPeriod);
  }
  if (ext === 'xls') {
    return parseSpreadsheetBuffer(buffer, fileName, 'XLS', fileHash, bankAccount, statementPeriod);
  }
  if (ext === 'csv') {
    return parseSpreadsheetBuffer(buffer, fileName, 'CSV', fileHash, bankAccount, statementPeriod);
  }

  throw new Error(`Unsupported file format '.${ext}'. Please upload a PDF, Excel (.xlsx/.xls), or CSV bank statement.`);
}
