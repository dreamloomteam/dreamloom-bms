import crypto from 'crypto';
import * as XLSX from 'xlsx';

export interface ExtractedBankTransaction {
  tempId: string;
  transactionDateStr: string; // YYYY-MM-DD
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
  const keyIdentity = normRef.length >= 3 ? `REF:${normRef}` : `DESC:${normDesc}`;
  const raw = `${normDate}|${normType}|${normAmount}|${keyIdentity}`;
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * Parses flexible date formats into YYYY-MM-DD (returns null if invalid).
 * Handles Excel serial dates, ISO YYYY-MM-DD, DD/MM/YYYY, DD-MMM-YYYY, DD MMM YYYY, etc.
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
  let match = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (Kenyan / UK standard DD/MM/YYYY first)
  match = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (match) {
    let p1 = Number(match[1]);
    let p2 = Number(match[2]);
    let y = Number(match[3]);
    if (y < 100) y += 2000;
    let d = p1;
    let m = p2;
    // If second part > 12, swap (MM/DD/YYYY)
    if (m > 12 && d <= 12) {
      const tmp = d;
      d = m;
      m = tmp;
    }
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD-MMM-YYYY or DD MMM YYYY (e.g. 05-Oct-2026 or 5 Oct 2026 or 05-Oct-26)
  match = s.match(/^(\d{1,2})[-\s/]+([A-Za-z]{3,9})[-\s/,]+(\d{2,4})/);
  if (match) {
    const d = Number(match[1]);
    const mStr = MONTH_MAP[match[2].toLowerCase()];
    let y = Number(match[3]);
    if (y < 100) y += 2000;
    if (mStr && y >= 1990 && y <= 2100 && d >= 1 && d <= 31) {
      return `${y}-${mStr}-${String(d).padStart(2, '0')}`;
    }
  }

  // MMM DD, YYYY (e.g. Oct 05, 2026)
  match = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/);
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
 * Parses formatted currency values like "KES 4,500.00", "(4,500.00)", "4,500.00 DR", "-1250.50".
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

  let s = String(val).trim();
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

function isLikelyAmountString(str: string): boolean {
  const s = str.trim();
  if (!s) return false;
  // Must have digits and either comma/decimal or currency/DR/CR or plain number (not a date)
  if (parseStatementDate(s)) return false;
  const cleaned = s
    .replace(/KES|KSH|USD|EUR|GBP|DR|CR/gi, '')
    .replace(/[(),\s+-]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return false;
  // Avoid treating pure 4-digit years or long account numbers (>12 digits) as amounts unless formatted with decimals/commas
  if (!/[.,]/.test(s) && cleaned.length >= 9) return false;
  return true;
}

function extractMetadataFromLines(lines: string[]): { bankAccount: string | null; statementPeriod: string | null } {
  let bankAccount: string | null = null;
  let statementPeriod: string | null = null;

  for (const rawLine of lines.slice(0, 40)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (!bankAccount) {
      // Match patterns like "Account No: 1760287177880", "A/C 1760287177880", "Equity Bank Kenya A/C 1760287177880"
      const accMatch =
        line.match(/(?:Equity|NCBA|KCB|Co-?operative|Absa|Stanbic|I&M|DTB|Family|Bank)[^,\n]{0,40}?(?:A\/C|Acc(?:ount)?\s*(?:No|Number|#)?[:.\s-]*[A-Z0-9-]{6,24})/i) ||
        line.match(/(?:A\/C|Account\s*(?:No|Number|#)?)\s*[:.-]?\s*([A-Z0-9-]{6,24})/i);
      if (accMatch) {
        bankAccount = accMatch[0].replace(/\s+/g, ' ').trim();
      }
    }

    if (!statementPeriod) {
      const periodMatch =
        line.match(/(?:Statement\s*Period|Period|Date\s*Range)\s*[:.-]?\s*(.{6,60})/i) ||
        line.match(/From\s+(\d{1,2}[/-]\w+[/-]\d{2,4}|\d{4}-\d{2}-\d{2})\s+(?:to|-)\s+(\d{1,2}[/-]\w+[/-]\d{2,4}|\d{4}-\d{2}-\d{2})/i);
      if (periodMatch) {
        statementPeriod = (periodMatch[1] && periodMatch[2] ? `${periodMatch[1]} to ${periodMatch[2]}` : periodMatch[1] || periodMatch[0])
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80);
      }
    }
  }

  return { bankAccount, statementPeriod };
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

  // Require at least a date column and either debit/credit or amount
  if (map.date !== -1 && (map.debit !== -1 || map.credit !== -1 || map.amount !== -1)) {
    return map;
  }
  if (matches >= 3 && (map.debit !== -1 || map.credit !== -1 || map.amount !== -1)) {
    return map;
  }
  return null;
}

/**
 * Extracts a reference token from a bank description if no explicit reference column was present.
 * Only extracts genuine reference patterns (never invents data).
 */
function extractReferenceFromText(text: string): string | null {
  const m =
    text.match(/\b(?:REF|TXN|TRN|CHQ|MPESA|EFT|RTGS|FT|EQ)[-:\s#]*([A-Z0-9]{5,20})\b/i) ||
    text.match(/\b([A-Z]{2,4}[0-9]{5,12})\b/) ||
    text.match(/\b([A-Z0-9]{10})\b/); // Standard M-Pesa 10-char code e.g. QK89123456
  if (!m) return null;
  const candidate = (m[0] || m[1] || '').replace(/^(REF|TXN|TRN)[:\s#]+/i, '').trim();
  // Avoid matching pure numbers that are amounts or phone numbers starting with 07/2547
  if (/^(07|01|254)\d{7,9}$/.test(candidate)) return null;
  if (/^\d+$/.test(candidate) && candidate.length < 6) return null;
  return candidate.length >= 4 ? candidate : null;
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
      transactions: [],
      warnings,
      summary: { totalExtracted: 0, debitCount: 0, creditCount: 0, totalDebitAmount: 0, totalCreditAmount: 0 },
    };
  }

  const transactions: ExtractedBankTransaction[] = [];
  let rowCounter = 0;
  let minDate: string | null = null;
  let maxDate: string | null = null;

  for (let i = headerRowIdx + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const rowText = row.map(c => String(c || '').trim()).filter(Boolean).join(' | ');
    if (!rowText) continue;

    // Skip summary/total footer rows
    if (/^(opening\s+balance|closing\s+balance|total|totals|grand\s+total|balance\s+brought\s+forward|balance\s+carried\s+forward)/i.test(rowText)) {
      continue;
    }

    const dateStr = colMap.date >= 0 ? parseStatementDate(row[colMap.date]) : null;
    if (!dateStr) {
      // Skip non-transaction lines
      continue;
    }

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

        if (isCredit && !isDebit) {
          creditVal = aParsed.value;
        } else {
          debitVal = aParsed.value;
        }
      }
    }

    if (debitVal <= 0 && creditVal <= 0) {
      continue;
    }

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
    });

    transactions.push({
      tempId: `ROW-${rowCounter}`,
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

  const finalPeriod = resolvedPeriod || (minDate && maxDate ? `${minDate} to ${maxDate}` : null);
  if (finalPeriod) {
    transactions.forEach(t => {
      if (!t.statementPeriod) t.statementPeriod = finalPeriod;
    });
  }

  flagInFileDuplicates(transactions);

  if (transactions.length === 0) {
    warnings.push('Header row was detected, but no valid dated transactions with debit or credit amounts were extracted.');
  }

  return {
    fileName,
    fileType,
    fileHash,
    fileSize: buffer.length,
    bankAccount: resolvedAccount,
    statementPeriod: finalPeriod,
    transactions,
    warnings,
    summary: finalizeSummary(transactions),
  };
}

interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

interface PdfColumnBounds {
  date?: number;
  reference?: number;
  description?: number;
  debit?: number;
  credit?: number;
  amount?: number;
  balance?: number;
}

function classifyPdfColumnHeader(text: string): keyof PdfColumnBounds | null {
  const h = text.toLowerCase().replace(/[^a-z0-9/ ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!h) return null;
  if (h === 'date' || h.includes('trans date') || h.includes('transaction date') || h.includes('posting date') || h.includes('value date') || h === 'txn date') return 'date';
  if (h.includes('reference') || h === 'ref' || h.includes('ref no') || h.includes('cheque') || h.includes('doc no') || h.includes('txn id') || h.includes('trans id')) return 'reference';
  if (h.includes('description') || h.includes('particulars') || h.includes('narration') || h.includes('details') || h.includes('memo') || h === 'transaction') return 'description';
  if (h.includes('debit') || h === 'dr' || h.includes('money out') || h.includes('paid out') || h.includes('withdrawal') || h.includes('outflow')) return 'debit';
  if (h.includes('credit') || h === 'cr' || h.includes('money in') || h.includes('paid in') || h.includes('deposit') || h.includes('inflow')) return 'credit';
  if (h.includes('balance') || h === 'bal') return 'balance';
  if (h === 'amount' || h.includes('amount kes') || h.includes('amount ksh')) return 'amount';
  return null;
}

/**
 * Parses PDF bank statements using coordinate-aware extraction via unpdf.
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

  const allRows: PdfTextItem[][] = [];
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
      const width = Number(rawItem.width) || 0;
      items.push({ str: text, x, y, width });
    }

    // Group items by Y coordinate (top-to-bottom descending Y in PDF coordinates)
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
      allRows.push(row);
      allRawLines.push(row.map(i => i.str).join(' '));
    }
  }

  const meta = extractMetadataFromLines(allRawLines);
  const resolvedAccount = overrideAccount?.trim() || meta.bankAccount || null;
  const resolvedPeriod = overridePeriod?.trim() || meta.statementPeriod || null;

  // Detect column header row
  let colBounds: PdfColumnBounds = {};
  let headerRowIdx = -1;

  for (let i = 0; i < Math.min(allRows.length, 40); i++) {
    const row = allRows[i];
    const candidate: PdfColumnBounds = {};
    let matchedCols = 0;

    for (const item of row) {
      const col = classifyPdfColumnHeader(item.str);
      if (col && candidate[col] === undefined) {
        candidate[col] = item.x;
        matchedCols++;
      }
    }

    if (matchedCols >= 3 && (candidate.debit !== undefined || candidate.credit !== undefined || candidate.amount !== undefined)) {
      colBounds = candidate;
      headerRowIdx = i;
      break;
    }
  }

  const transactions: ExtractedBankTransaction[] = [];
  let rowCounter = 0;
  let minDate: string | null = null;
  let maxDate: string | null = null;
  let previousBalance: number | null = null;

  const startIdx = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;

  for (let i = startIdx; i < allRows.length; i++) {
    const row = allRows[i];
    const fullLine = row.map(it => it.str).join(' ').trim();
    if (!fullLine) continue;

    // Skip repeated headers on subsequent pages or summary/total lines
    if (/^(date|trans\s*date|transaction\s*date|opening\s+balance|closing\s+balance|total|totals|grand\s+total|page\s+\d+|statement\s+of\s+account|balance\s+b\/f|balance\s+c\/f)/i.test(fullLine)) {
      // Check if opening balance gives us initial previousBalance
      if (/opening\s+balance|balance\s+b\/f|brought\s+forward/i.test(fullLine)) {
        const lastNumItem = [...row].reverse().find(it => isLikelyAmountString(it.str));
        if (lastNumItem) {
          const parsed = parseAmountCell(lastNumItem.str);
          if (parsed.value !== null) previousBalance = parsed.value;
        }
      }
      continue;
    }

    // Look for date at start of row
    let dateStr: string | null = null;
    let dateItemIdx = -1;
    for (let k = 0; k < Math.min(row.length, 3); k++) {
      const parsedDate = parseStatementDate(row[k].str);
      if (parsedDate) {
        dateStr = parsedDate;
        dateItemIdx = k;
        break;
      }
    }

    if (!dateStr) {
      // Continuation line of previous transaction description (if no numeric amounts and close to previous row)
      const hasAmounts = row.some(it => isLikelyAmountString(it.str));
      if (!hasAmounts && transactions.length > 0 && fullLine.length <= 120 && !/^page\s+\d/i.test(fullLine)) {
        const prev = transactions[transactions.length - 1];
        prev.description = `${prev.description} ${fullLine}`.replace(/\s+/g, ' ').trim();
        if (!prev.reference) {
          prev.reference = extractReferenceFromText(prev.description);
        }
      }
      continue;
    }

    let debitVal = 0;
    let creditVal = 0;
    let balanceAfter: number | null = null;
    let referenceParts: string[] = [];
    let descParts: string[] = [];

    const hasNumericColumns = colBounds.debit !== undefined || colBounds.credit !== undefined || colBounds.balance !== undefined;
    const numericCols: Array<{ key: 'debit' | 'credit' | 'balance' | 'amount'; x: number }> = [];
    if (colBounds.debit !== undefined) numericCols.push({ key: 'debit', x: colBounds.debit });
    if (colBounds.credit !== undefined) numericCols.push({ key: 'credit', x: colBounds.credit });
    if (colBounds.amount !== undefined) numericCols.push({ key: 'amount', x: colBounds.amount });
    if (colBounds.balance !== undefined) numericCols.push({ key: 'balance', x: colBounds.balance });
    numericCols.sort((a, b) => a.x - b.x);

    const minNumericX = numericCols.length > 0 ? numericCols[0].x - 32 : Infinity;

    const amountItems: PdfTextItem[] = [];

    for (let k = 0; k < row.length; k++) {
      if (k === dateItemIdx) continue;
      const item = row[k];

      if (hasNumericColumns && item.x >= minNumericX && isLikelyAmountString(item.str)) {
        // Assign to nearest numeric column by X coordinate
        let bestCol = numericCols[0];
        let bestDist = Math.abs(item.x - bestCol.x);
        for (const nc of numericCols) {
          const dist = Math.abs(item.x - nc.x);
          if (dist < bestDist) {
            bestDist = dist;
            bestCol = nc;
          }
        }
        const parsed = parseAmountCell(item.str);
        if (parsed.value !== null) {
          if (bestCol.key === 'debit') {
            debitVal = parsed.value;
          } else if (bestCol.key === 'credit') {
            creditVal = parsed.value;
          } else if (bestCol.key === 'balance') {
            balanceAfter = parsed.value;
          } else if (bestCol.key === 'amount') {
            if (parsed.drCrHint === 'CREDIT') creditVal = parsed.value;
            else debitVal = parsed.value;
          }
        }
      } else if (!hasNumericColumns && isLikelyAmountString(item.str)) {
        amountItems.push(item);
      } else {
        // Text column: Reference vs Description
        if (
          colBounds.reference !== undefined &&
          colBounds.description !== undefined &&
          Math.abs(item.x - colBounds.reference) < Math.abs(item.x - colBounds.description)
        ) {
          referenceParts.push(item.str);
        } else {
          descParts.push(item.str);
        }
      }
    }

    // Fallback parsing if header columns were not detected
    if (!hasNumericColumns && amountItems.length > 0) {
      if (amountItems.length >= 2) {
        const lastAmt = parseAmountCell(amountItems[amountItems.length - 1].str);
        const txnAmt = parseAmountCell(amountItems[amountItems.length - 2].str);
        balanceAfter = lastAmt.value;
        const val = txnAmt.value || 0;
        if (txnAmt.drCrHint === 'CREDIT') {
          creditVal = val;
        } else if (txnAmt.drCrHint === 'DEBIT') {
          debitVal = val;
        } else if (previousBalance !== null && balanceAfter !== null) {
          // Determine debit vs credit using running balance change!
          const diff = Math.round((balanceAfter - previousBalance) * 100) / 100;
          if (Math.abs(diff - val) < 0.05) {
            creditVal = val;
          } else {
            debitVal = val;
          }
        } else {
          // Conservative keyword fallback only when running balance is absent
          const lineUpper = fullLine.toUpperCase();
          if (/\b(DEPOSIT|CREDIT|INWARD|RECEIVED|MPESA\s*C2B)\b/.test(lineUpper) && !/\b(CHARGE|FEE|DEBIT|WITHDRAWAL)\b/.test(lineUpper)) {
            creditVal = val;
          } else {
            debitVal = val;
          }
        }
      } else {
        const txnAmt = parseAmountCell(amountItems[0].str);
        if (txnAmt.value && txnAmt.value > 0) {
          if (txnAmt.drCrHint === 'CREDIT') creditVal = txnAmt.value;
          else debitVal = txnAmt.value;
        }
      }
    }

    // Cross-verify debit vs credit with running balance when available and amount column was ambiguous
    if (previousBalance !== null && balanceAfter !== null && (debitVal > 0 || creditVal > 0)) {
      const amt = debitVal > 0 ? debitVal : creditVal;
      const diff = Math.round((balanceAfter - previousBalance) * 100) / 100;
      if (debitVal > 0 && creditVal === 0 && Math.abs(diff - amt) < 0.05 && Math.abs(diff + amt) > 0.05) {
        // Balance actually increased by exact amount -> CREDIT
        creditVal = amt;
        debitVal = 0;
      } else if (creditVal > 0 && debitVal === 0 && Math.abs(diff + amt) < 0.05 && Math.abs(diff - amt) > 0.05) {
        // Balance actually decreased by exact amount -> DEBIT
        debitVal = amt;
        creditVal = 0;
      }
    }

    if (balanceAfter !== null) {
      previousBalance = balanceAfter;
    }

    if (debitVal <= 0 && creditVal <= 0) {
      continue;
    }

    let description = descParts.join(' ').replace(/\s+/g, ' ').trim();
    let reference = referenceParts.join(' ').replace(/\s+/g, ' ').trim() || null;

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
      bankAccount: resolvedAccount,
    });

    transactions.push({
      tempId: `ROW-${rowCounter}`,
      transactionDateStr: dateStr,
      description,
      reference,
      transactionType,
      debitAmount: transactionType === 'DEBIT' ? amount : 0,
      creditAmount: transactionType === 'CREDIT' ? amount : 0,
      balanceAfter,
      bankAccount: resolvedAccount,
      statementPeriod: resolvedPeriod,
      dedupFingerprint: fingerprint,
      approved: true,
      rawRow: fullLine,
    });
  }

  const finalPeriod = resolvedPeriod || (minDate && maxDate ? `${minDate} to ${maxDate}` : null);
  if (finalPeriod) {
    transactions.forEach(t => {
      if (!t.statementPeriod) t.statementPeriod = finalPeriod;
    });
  }

  flagInFileDuplicates(transactions);

  if (transactions.length === 0) {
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
    transactions,
    warnings,
    summary: finalizeSummary(transactions),
  };
}

/**
 * Main entrypoint: parses PDF, XLSX, XLS, or CSV bank statement buffers into reviewable transactions.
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
